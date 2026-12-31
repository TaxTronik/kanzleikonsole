'use server';

import { z } from 'zod';
import { assertClientInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx } from '@/server/auth/rbac';
import {
  withStaffModule,
  ActionError,
  parseFormData,
  type ActionResult as BaseActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { formDefault, formOptional } from '@/server/actions/form-data';
import { stopRunningEntryTx } from './access';

const withTimeTrackingStaff = withStaffModule('timeTracking');

export type ActionResult = BaseActionResult;

const StartSchema = z.object({
  description: z.string().min(1).max(500),
  clientId: formDefault('', z.string().uuid().optional().or(z.literal(''))),
  billable: formOptional(z.enum(['1', 'on', 'true']).optional()),
});

export async function startTimerAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = parseFormData(StartSchema, formData, {
    absentAsNull: true,
    errorMessage: 'Validierungsfehler.',
  });
  if (!parsed.ok) return parsed;

  return withTimeTrackingStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      // R-2: clientId Tenant-Sanity + Vertraulich-/RESTRICTED-Ventil, falls gesetzt
      if (parsed.data.clientId) {
        await assertClientInTenant(tx, parsed.data.clientId);
        await assertClientAccessTx(tx, session, parsed.data.clientId);
      }
      // Wenn ein Timer läuft → erst stoppen (ohne Mandantenprüfung, siehe stopTimerAction).
      await stopRunningEntryTx(tx);

      const entry = await tx.timeEntry.create({
        data: {
          tenantId,
          staffId,
          clientId: parsed.data.clientId || null,
          description: parsed.data.description,
          startedAt: new Date(),
          billable: !!parsed.data.billable,
        },
      });
      await audit(tx, ctx, {
        action: 'time_entry.start',
        resourceType: 'time_entry',
        resourceId: entry.id,
        after: { description: parsed.data.description, clientId: parsed.data.clientId || null },
      });
    },
    {
      revalidate: '/staff/time',
      // time_entry_one_running_per_staff: ein gleichzeitiger Start (Doppelklick,
      // zweiter Tab) war schneller.
      uniqueError: 'Es läuft bereits ein Timer. Bitte die Seite neu laden.',
    },
  );
}

/**
 * Beendet den eigenen laufenden Eintrag und schreibt nur dessen Endzeit. Das
 * verlangt bewusst keinen Mandantenzugriff (ACCESS-CLIENT-MODE-001): Entfällt er
 * während des Laufs, liefe der Eintrag sonst unbegrenzt weiter und verhinderte
 * jeden neuen Timer.
 */
export async function stopTimerAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult> {
  return withTimeTrackingStaff(
    async (tx, { ctx }) => {
      const stopped = await stopRunningEntryTx(tx);
      // Bereits gestoppt (z. B. in einem anderen Tab): Zielzustand erreicht.
      if (!stopped) return;
      await audit(tx, ctx, {
        action: 'time_entry.stop',
        resourceType: 'time_entry',
        resourceId: stopped.id,
        after: {
          startedAt: stopped.startedAt.toISOString(),
          endedAt: stopped.endedAt.toISOString(),
        },
      });
    },
    { revalidate: '/staff/time' },
  );
}

export async function deleteTimeEntryAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  // F6: UUID-Validation.
  const parsed = parseFormData(z.object({ id: z.string().uuid() }), formData);
  if (!parsed.ok) return parsed;
  const { id } = parsed.data;

  return withTimeTrackingStaff(
    async (tx, { staffId, session, ctx }) => {
      const before = await tx.timeEntry.findFirst({ where: { id, staffId } });
      if (!before) throw new ActionError('Zeiteintrag nicht gefunden.');
      if (before.clientId) await assertClientAccessTx(tx, session, before.clientId);
      // iter85 (GoB, Befund 10): abgerechnete Stunden sind Abrechnungsgrundlage
      // einer Rechnung — Löschen würde den Beleg-Zusammenhang zerstören.
      if (before.invoiceId) {
        throw new ActionError(
          'Dieser Eintrag ist bereits abgerechnet und kann nicht gelöscht werden.',
        );
      }
      await tx.timeEntry.delete({ where: { id } });
      await audit(tx, ctx, {
        action: 'time_entry.delete',
        resourceType: 'time_entry',
        resourceId: id,
        before: { description: before.description },
      });
    },
    { revalidate: '/staff/time' },
  );
}
