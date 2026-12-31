'use server';

import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { withTenantContext } from '@taxtronik/db';
import { resolveClientContactNotificationsTx } from '@taxtronik/db/notification';
import {
  BETREUENDE_ROLLEN,
  resolveClientEventRecipientsTx,
} from '@/server/notifications/client-recipients';
import { notifyMany } from '@/server/notifications/service';
import { assertPortalFeature } from '@/server/settings/portal-features';
import { checkRateLimit } from '@/server/rate-limit';
import {
  portalAction,
  withPortalModule,
  ActionError,
  type ActionResult,
} from '@/server/actions/portal-action';
import { portalStaffOptionsTx } from '@/server/portal/staff';

const withAppointmentsPortal = withPortalModule('appointments');
import { berlinWallClockToUtc } from '@/lib/fmt';
import { shownClientOf } from '@/lib/shown-client';
import { audit } from '@/server/actions/audit';
import { formText } from '@/server/actions/form-data';

export type AppointmentRequestActionResult = ActionResult & {
  id?: string;
};

const SlotSchema = z.object({
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
});

const CreateSchema = z.object({
  subject: z.string().trim().min(1, 'Bitte geben Sie ein Anliegen an.').max(200),
  notes: z.string().max(2000, 'Die Notiz darf höchstens 2.000 Zeichen enthalten.').optional(),
  preferredStaffId: z.string().uuid().nullable().optional(),
  slots: z.array(SlotSchema).min(1).max(3),
});

function portalAppointmentFieldName(path: PropertyKey[]): string {
  const [root, index, slotField] = path;
  if (root !== 'slots') return typeof root === 'string' ? root : '_form';
  if (typeof index !== 'number') return 'slot0_starts';
  return slotField === 'endsAt' ? `slot${index}_ends` : `slot${index}_starts`;
}

function portalAppointmentValidationError(error: z.ZodError): AppointmentRequestActionResult {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = portalAppointmentFieldName(issue.path);
    (fieldErrors[field] ??= []).push(issue.message);
  }
  return {
    ok: false,
    error: 'Bitte prüfen Sie die markierten Angaben.',
    errorCode: 'VALIDATION_ERROR',
    fieldErrors,
  };
}

function portalAppointmentFieldError(
  field: string,
  message: string,
): AppointmentRequestActionResult {
  return {
    ok: false,
    error: 'Bitte prüfen Sie die markierten Angaben.',
    errorCode: 'VALIDATION_ERROR',
    fieldErrors: { [field]: [message] },
  };
}

function portalAppointmentSlotError(
  slots: Array<{ startsAt: string; endsAt: string }>,
): AppointmentRequestActionResult | null {
  for (const [index, slot] of slots.entries()) {
    const start = berlinWallClockToUtc(slot.startsAt) ?? new Date(NaN);
    const end = berlinWallClockToUtc(slot.endsAt) ?? new Date(NaN);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return portalAppointmentFieldError(
        `slot${index}_starts`,
        'Bitte wählen Sie einen gültigen Zeitpunkt.',
      );
    }
    if (end.getTime() <= start.getTime()) {
      return portalAppointmentFieldError(
        `slot${index}_ends`,
        'Das Ende muss nach dem Beginn liegen.',
      );
    }
    if (start.getTime() < Date.now()) {
      return portalAppointmentFieldError(
        `slot${index}_starts`,
        'Der Wunschtermin muss in der Zukunft liegen.',
      );
    }
  }
  return null;
}

export async function createAppointmentRequestAction(
  _prev: AppointmentRequestActionResult | null,
  formData: FormData,
): Promise<AppointmentRequestActionResult> {
  return portalAction({
    guard: { module: 'appointments', shownClientId: shownClientOf(formData) },
    run: async (g) => {
      const { tenantId, contactId, clientId, ctx } = g;

      await assertPortalFeature(ctx, 'appointmentRequests');

      // NEW4: Rate-Limit gegen Notification-Spam. resourceId pro Anfrage neu —
      // Idempotenz-Filter im Notification-Service greift nicht. Hier deshalb
      // pro contactId begrenzen (5 Anfragen/h).
      const rl = await checkRateLimit(`portal-appt:${contactId}`, {
        max: 5,
        windowSec: 60 * 60,
      });
      if (!rl.ok) {
        return {
          ok: false,
          error: `Zu viele Termin-Anfragen. Bitte ${Math.ceil(rl.retryAfter / 60)} Min. warten.`,
          errorCode: 'RATE_LIMITED',
        };
      }

      // 1–3 Slot-Paare aus den nummerierten Form-Feldern einsammeln
      const slots: Array<{ startsAt: string; endsAt: string }> = [];
      for (let i = 0; i < 3; i++) {
        const s = formData.get(`slot${i}_starts`);
        const e = formData.get(`slot${i}_ends`);
        if (typeof s === 'string' && typeof e === 'string' && s && e) {
          slots.push({ startsAt: s, endsAt: e });
        }
      }

      const parsed = CreateSchema.safeParse({
        subject: formData.get('subject'),
        notes: formText(formData, 'notes'),
        preferredStaffId: formData.get('preferredStaffId') || null,
        slots,
      });
      if (!parsed.success) return portalAppointmentValidationError(parsed.error);
      const slotError = portalAppointmentSlotError(parsed.data.slots);
      if (slotError) return slotError;

      let createdId = '';
      await withTenantContext(ctx, async (tx) => {
        // preferredStaffId ist Portal-User-kontrolliert und muss zur angebotenen
        // Auswahl gehören: aktive Personen mit Zugriff auf den Mandanten.
        const { preferredStaffId } = parsed.data;
        if (
          preferredStaffId &&
          !(await portalStaffOptionsTx(tx)).some((person) => person.id === preferredStaffId)
        ) {
          throw new ActionError('Die ausgewählte Person ist für diesen Mandanten nicht verfügbar.');
        }
        const req = await tx.appointmentRequest.create({
          data: {
            tenantId,
            clientId,
            createdByContact: contactId,
            preferredStaffId: parsed.data.preferredStaffId ?? null,
            subject: parsed.data.subject.trim(),
            notes: parsed.data.notes?.trim() || null,
            proposedSlots: parsed.data.slots as unknown as Prisma.InputJsonValue,
          },
        });
        createdId = req.id;

        await audit(tx, g, {
          action: 'appointment_request.create',
          resourceType: 'appointment_request',
          resourceId: req.id,
          after: {
            clientId,
            subject: parsed.data.subject,
            slots: parsed.data.slots.length,
            preferredStaffId: parsed.data.preferredStaffId ?? null,
          },
        });

        // An die gewünschte Person, sonst an die Zuständigen, sonst an die Leitung.
        const recipients = await resolveClientEventRecipientsTx(tx, {
          clientId,
          preferredStaffId: parsed.data.preferredStaffId,
          roles: BETREUENDE_ROLLEN,
        });
        await notifyMany(tx, recipients, {
          tenantId,
          kind: 'APPOINTMENT_REQUESTED',
          title: `Terminanfrage: ${parsed.data.subject}`,
          body: `${parsed.data.slots.length} Wunschtermin(e)`,
          href: '/staff/calendar',
          resourceType: 'appointment_request',
          resourceId: req.id,
        });
      });
      return { id: createdId };
    },
    revalidate: ['/portal/appointments', '/staff/calendar'],
  });
}

export async function cancelAppointmentRequestAction(input: {
  id: string;
}): Promise<AppointmentRequestActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error: 'Ungültige Terminanfrage.',
      errorCode: 'VALIDATION_ERROR',
    };

  return withAppointmentsPortal(
    async (tx, { tenantId, clientId, ctx }) => {
      const req = await tx.appointmentRequest.findUnique({
        where: { id: parsed.data.id },
        select: { clientId: true, status: true },
      });
      if (!req) throw new ActionError('Anfrage nicht gefunden.');
      if (req.clientId !== clientId) throw new ActionError('Keine Berechtigung.');
      if (req.status !== 'PENDING') throw new ActionError('Anfrage ist nicht mehr offen.');

      // Die Kanzlei kann die Anfrage seit dem Read entschieden haben. Wie bei
      // Annahme/Ablehnung darf nur ein weiterhin offener Zustand gewonnen werden.
      const cancelled = await tx.appointmentRequest.updateMany({
        where: { id: parsed.data.id, clientId, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (cancelled.count !== 1) throw new ActionError('Anfrage ist nicht mehr offen.');
      await resolveClientContactNotificationsTx(tx, {
        tenantId,
        resourceType: 'appointment_request',
        resourceId: parsed.data.id,
      });
      await audit(tx, ctx, {
        action: 'appointment_request.cancel',
        resourceType: 'appointment_request',
        resourceId: parsed.data.id,
      });
    },
    { revalidate: ['/portal/appointments', '/staff/calendar'] },
  );
}
