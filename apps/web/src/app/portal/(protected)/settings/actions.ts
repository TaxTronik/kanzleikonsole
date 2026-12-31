'use server';
import { log } from '@/server/logger';
import { withPortalContext, ActionError, type ActionResult } from '@/server/actions/portal-action';
import { readInstanzNameTx } from '@/server/settings/instanz-name';
import {
  countRevocableGranted,
  parseConsent,
  revokeVoluntaryConsent,
} from '@/server/privacy/consent';
import { shownClientOf, shownContactOf } from '@/lib/shown-client';
import { audit } from '@/server/actions/audit';

export async function saveNotificationSettingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const enabled = formData.get('enabled') === 'on';

  const r = await withPortalContext(
    async (tx, { contactId, ctx }) => {
      const before = await tx.clientContact.findUnique({
        where: { id: contactId },
        select: { notificationsEnabled: true },
      });
      if (!before) throw new ActionError('Kontakt nicht gefunden.');
      if (before.notificationsEnabled === enabled) return;

      await tx.clientContact.update({
        where: { id: contactId },
        data: { notificationsEnabled: enabled },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: 'portal.notifications.toggle',
        resourceType: 'client_contact',
        resourceId: contactId,
        before: { notificationsEnabled: before.notificationsEnabled },
        after: { notificationsEnabled: enabled },
      });
    },
    {
      revalidate: '/portal/settings',
      shownClientId: shownClientOf(formData),
      shownContactId: shownContactOf(formData),
    },
  );

  // Befund 9: das ActionResult von withPortalContext wurde vorher weggeworfen.
  // Review-Befund F-01: Das Formular zeigt den Fehler jetzt an; das
  // strukturierte Log bleibt für den Betrieb.
  if (!r.ok) {
    log.warn(
      { component: 'portal-settings', err: r.error },
      'saveNotificationSettingAction fehlgeschlagen',
    );
  }
  return r;
}

/** Art. 7 Abs. 3 DSGVO: vollständiger Widerruf im selben Self-Service-Kanal. */
export async function revokeOwnConsentAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const r = await withPortalContext(
    async (tx, { tenantId, contactId, clientId, ctx }) => {
      // Wie lockClientConsentTx der Kanzlei: „jüngster Stand“ übergeht keinen gleichzeitigen.
      await tx.$queryRaw`SELECT app.portal_lock_client()::text`;
      const [contact, previous] = await Promise.all([
        tx.clientContact.findFirst({
          where: { id: contactId, clientId },
          select: { fullName: true },
        }),
        tx.clientConsent.findFirst({
          where: { clientId },
          orderBy: { createdAt: 'desc' },
          select: {
            consents: true,
            signedByContact: true,
            noticeVersion: true,
            noticeSnapshot: true,
          },
        }),
      ]);
      if (!contact) throw new ActionError('Kontakt nicht gefunden.');
      if (!previous) return;
      const previousConsent = parseConsent(previous.consents);
      const revokedCount = countRevocableGranted(previousConsent);
      if (revokedCount === 0) return;
      if (previous.signedByContact !== contactId) {
        throw new ActionError(
          `Dieser Einwilligungsstand wurde nicht Ihrem Portal-Kontakt zugeordnet. Bitte wenden Sie sich für den Widerruf an ${await readInstanzNameTx(tx, tenantId)}.`,
        );
      }

      const row = await tx.clientConsent.create({
        data: {
          tenantId,
          clientId,
          noticeVersion: previous.noticeVersion,
          // Für einen Widerruf ist keine neue Annahme nötig. Der bisherige
          // Snapshot bleibt der richtige Kontext der zurückgezogenen Erklärung.
          noticeSnapshot: previous.noticeSnapshot,
          consents: revokeVoluntaryConsent(previousConsent) as object,
          source: 'PORTAL',
          signedByName: contact.fullName,
          signedByContact: contactId,
          isRevocation: true,
          note: 'Widerruf freiwilliger Einwilligungen im Mandantenportal',
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: 'privacy.consent.revoke',
        resourceType: 'client_consent',
        resourceId: row.id,
        after: {
          clientId,
          source: 'PORTAL',
          revokedCount,
        },
      });
    },
    {
      revalidate: '/portal/settings',
      shownClientId: shownClientOf(formData),
      shownContactId: shownContactOf(formData),
    },
  );

  if (!r.ok) {
    log.warn(
      { component: 'portal-settings', err: r.error },
      'revokeOwnConsentAction fehlgeschlagen',
    );
  }
  return r;
}
