'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db';
import { LOGIN_LINK_MESSAGES, type LoginLinkDelivery } from '@/lib/login-link-delivery';
import { sendMagicLinkToContact } from '@/server/auth/magic-link';
import { revokeAllSessions } from '@/server/auth/revocation';
import { assertClientAccessTx } from '@/server/auth/rbac';
import {
  withStaff,
  staffAction,
  ActionError,
  parseFormData,
  type ActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { contactRevision, saveContactTx, type ExistingContact } from '@/server/clients/contacts';
import { lockClientRowTx } from '@/server/clients/row-lock';

const InviteSchema = z.object({
  clientId: z.string().uuid(),
  email: z.string().email().max(255),
  fullName: z.string().trim().min(2).max(200),
  phone: z.string().max(50).optional(),
  role: z.string().max(80).optional(),
  sendInvite: z.enum(['1', 'on', 'true']).optional(),
  /** Bestätigte Rückfrage: dieser vorhandene Ansprechpartner darf geändert werden. */
  confirmedContactId: z.string().uuid().optional(),
});

export interface InviteContactResult extends ActionResult {
  /** Ausgang des angeforderten Login-Links; fehlt, wenn keiner angefordert war. */
  loginLink?: LoginLinkDelivery;
  /** Rückfrage: Die E-Mail gehört schon zu diesem Ansprechpartner. */
  existingContact?: ExistingContact;
}

export async function inviteContactAction(
  _prev: InviteContactResult | null,
  formData: FormData,
): Promise<InviteContactResult> {
  // staffAction: Der Versand des Login-Links folgt erst auf den Commit.
  return staffAction({
    run: async (g) => {
      const parsed = parseFormData(InviteSchema, formData);
      if (!parsed.ok) return parsed;
      const { sendInvite, ...input } = parsed.data;

      const saved = await withTenantContext(g.ctx, async (tx) => {
        await assertClientAccessTx(tx, g.session, input.clientId);
        return saveContactTx(tx, g, input);
      });
      if (!saved.ok) return saved;

      revalidatePath(`/staff/clients/${input.clientId}`);
      if (!sendInvite) return {};
      return {
        loginLink: await sendMagicLinkToContact({
          tenantId: g.tenantId,
          contactId: saved.id,
          email: saved.email,
        }),
      };
    },
  });
}

const ContactRefSchema = z.object({
  contactId: z.string().uuid(),
  clientId: z.string().uuid(),
});

/** Login-Link an einen vorhandenen Ansprechpartner; Erfolg heißt: Mail versendet. */
export async function sendLoginLinkAction(
  input: z.infer<typeof ContactRefSchema>,
): Promise<ActionResult> {
  return staffAction({
    run: async ({ tenantId, ctx, session }) => {
      const parsed = ContactRefSchema.safeParse(input);
      if (!parsed.success)
        return { ok: false, error: 'Ungültiger Kontakt.', errorCode: 'VALIDATION_ERROR' };
      const { contactId, clientId } = parsed.data;

      const email = await withTenantContext(ctx, async (tx) => {
        const contact = await tx.clientContact.findUnique({
          where: { id: contactId },
          select: { clientId: true, email: true },
        });
        if (!contact) throw new ActionError('Ansprechpartner nicht gefunden.');
        if (contact.clientId !== clientId) throw new ActionError('Mandant stimmt nicht überein.');
        await assertClientAccessTx(tx, session, contact.clientId);
        return contact.email;
      });

      const delivery = await sendMagicLinkToContact({ tenantId, contactId, email });
      if (delivery !== 'sent') {
        throw new ActionError(
          LOGIN_LINK_MESSAGES[delivery],
          delivery === 'rate_limited' ? 'RATE_LIMITED' : undefined,
        );
      }
    },
  });
}

const UpdateSchema = z.object({
  contactId: z.string().uuid(),
  clientId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(200),
  email: z.string().email().max(255),
  phone: z.string().max(50).nullable().optional(),
  role: z.string().max(80).nullable().optional(),
  /** Angaben, aus denen die Zeile vorbelegt wurde. */
  loaded: z.object({
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    role: z.string().nullable(),
  }),
});

export async function updateContactAction(
  input: z.infer<typeof UpdateSchema>,
): Promise<ActionResult> {
  const parsed = UpdateSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.join('.') || '_form';
      (fieldErrors[field] ??= []).push(issue.message);
    }
    return {
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors,
    };
  }
  const { contactId, clientId, fullName, loaded } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const phone = parsed.data.phone?.trim() || null;
  const role = parsed.data.role?.trim() || null;

  const result = await withStaff(
    async (tx, { tenantId, session, ctx }) => {
      await lockClientRowTx(tx, clientId);
      const before = await tx.clientContact.findUnique({
        where: { id: contactId },
        select: { fullName: true, email: true, phone: true, role: true, clientId: true },
      });
      if (!before) throw new ActionError('Ansprechpartner nicht gefunden.');
      if (before.clientId !== clientId) throw new ActionError('Mandant stimmt nicht überein.');
      await assertClientAccessTx(tx, session, before.clientId);
      // ACCESS-TENANT-RLS-001: Sonst machte eine länger offene Zeile eine ersetzte
      // E-Mail wieder zur Anmeldeadresse.
      if (contactRevision(before) !== contactRevision(loaded)) {
        throw new ActionError(
          'Der Ansprechpartner wurde inzwischen geändert. Bitte die Seite neu laden und die eigene Änderung erneut eintragen.',
          'CONFLICT',
        );
      }
      // E-Mail ist die Portal-Login-Identität: bei Änderung dieselbe
      // Uniqueness-Regel wie bei der Einladung — keine Dublette innerhalb
      // des Tenants, nicht auf einen anderen Mandanten zeigend.
      const emailChanged = email !== before.email.trim().toLowerCase();
      if (emailChanged) {
        const clash = await tx.clientContact.findFirst({
          where: { tenantId, clientId, email, id: { not: contactId } },
          select: { clientId: true },
        });
        if (clash) {
          throw new ActionError(
            'E-Mail bereits einem anderen Ansprechpartner dieses Mandanten zugeordnet.',
          );
        }
        await revokeAllSessions('portal', contactId);
      }
      await tx.clientContact.update({
        where: { id: contactId },
        data: {
          fullName,
          email,
          phone,
          role,
          // lastLoginAt dient zugleich als Nachweis, dass genau diese
          // Login-Adresse bereits verwendet wurde. Nach einem Adresswechsel
          // darf dieser Nachweis nicht auf die neue E-Mail übergehen.
          // iCal URLs authenticate independently of session cookies and email.
          ...(emailChanged ? { lastLoginAt: null, icalTokenVersion: { increment: 1 } } : {}),
        },
      });
      await audit(tx, ctx, {
        action: 'client_contact.update',
        resourceType: 'client_contact',
        resourceId: contactId,
        before,
        after: { fullName, email, phone, role },
      });
      return { emailChanged };
    },
    { revalidate: `/staff/clients/${clientId}` },
  );

  if (!result.ok) return result;
  return { ok: true };
}

/**
 * Widerruft alle iCal-Feed-URLs eines Kontakts: icalTokenVersion geht in den
 * Feed-Token-HMAC ein (server/ical/feed.ts), die Route vergleicht die Version
 * gegen den DB-Stand — der Increment entwertet jede ausgegebene URL. Der
 * Mandant muss den Kalender im Portal neu abonnieren.
 */
export async function rotateIcalTokenAction(
  input: z.infer<typeof ContactRefSchema>,
): Promise<ActionResult> {
  return staffAction({
    run: async (g) => {
      const { ctx, session } = g;

      const parsed = ContactRefSchema.safeParse(input);
      if (!parsed.success)
        return { ok: false, error: 'Ungültiger Kontakt.', errorCode: 'VALIDATION_ERROR' };
      const { contactId, clientId } = parsed.data;

      await withTenantContext(ctx, async (tx) => {
        const contact = await tx.clientContact.findUnique({
          where: { id: contactId },
          select: { clientId: true },
        });
        if (!contact) throw new ActionError('Ansprechpartner nicht gefunden.');
        if (contact.clientId !== clientId) throw new ActionError('Mandant stimmt nicht überein.');
        await assertClientAccessTx(tx, session, contact.clientId);
        const updated = await tx.clientContact.update({
          where: { id: contactId },
          data: { icalTokenVersion: { increment: 1 } },
          select: { icalTokenVersion: true },
        });
        await audit(tx, g, {
          action: 'client_contact.ical_rotate',
          resourceType: 'client_contact',
          resourceId: contactId,
          after: { icalTokenVersion: updated.icalTokenVersion },
        });
      });

      revalidatePath(`/staff/clients/${clientId}`);
    },
  });
}

export async function deactivateContactAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    run: async (g) => {
      const { ctx, session } = g;

      // S2: UUID-Validation für beide IDs.
      const parsed = parseFormData(ContactRefSchema, formData);
      if (!parsed.ok) return parsed;
      const { contactId, clientId } = parsed.data;

      await withTenantContext(ctx, async (tx) => {
        const contact = await tx.clientContact.findUnique({
          where: { id: contactId },
          select: { clientId: true },
        });
        if (!contact) throw new ActionError('Ansprechpartner nicht gefunden.');
        if (contact.clientId !== clientId) throw new ActionError('Mandant stimmt nicht überein.');
        await assertClientAccessTx(tx, session, contact.clientId);
        await revokeAllSessions('portal', contactId);
        await tx.clientContact.update({
          where: { id: contactId },
          data: { active: false, icalTokenVersion: { increment: 1 } },
        });
        await audit(tx, g, {
          action: 'client_contact.deactivate',
          resourceType: 'client_contact',
          resourceId: contactId,
        });
      });

      revalidatePath(`/staff/clients/${clientId}`);
    },
  });
}
