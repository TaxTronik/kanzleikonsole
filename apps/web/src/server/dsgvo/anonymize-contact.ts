// =============================================================================
// Geteilte Contact-Anonymisierung (DSGVO Art. 17) — innerhalb einer bestehenden
// Tenant-Tx. Zwei Aufrufer:
//   - Einzel-Anonymisierung auf Betroffenen-Antrag (admin/dsgvo)
//   - Mandanten-Anonymisierung nach Fristablauf (admin/dsgvo-retention) —
//     anonymisiert die verknüpften Kontakte mit.
// Die Session-Revocation (Redis) macht der Aufrufer VOR dieser Änderung: Scheitert
// SQL danach, war es höchstens ein vorzeitiger Logout.
//
// Teilschritt: Name und E-Mail in verknüpften Vorgängen (Vollmachten,
// Einwilligungen, Formulare, …) bleiben hier unverändert.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { evidenceService } from '@/server/container';

/** True, wenn die E-Mail bereits das Anonymisierungs-Schema trägt. */
export function isAnonymizedContactEmail(email: string): boolean {
  return email.startsWith('anonymized-') && email.endsWith('@taxtronik.local');
}

/**
 * Anonymisiert einen Client-Contact: E-Mail/Name überschreiben, Konto
 * deaktivieren, offene Magic-Links der Person verbrauchen, Audit-Event
 * (dsgvo.anonymize.contact). Liefert null, wenn der Kontakt nicht existiert.
 *
 * Das Ereignis nennt nur die Kontakt-ID. Die gerade entfernten Klardaten kommen
 * nicht in die unveränderliche Hash-Chain; auf wen sich ein Antrag bezog, belegt
 * der Antrag selbst (dsgvo_request).
 */
export async function anonymizeContactInTx(
  tx: TxClient,
  opts: { tenantId: string; staffId: string; contactId: string },
): Promise<{ contactId: string } | null> {
  const { tenantId, staffId, contactId } = opts;
  const before = await tx.clientContact.findUnique({ where: { id: contactId } });
  if (!before) return null;

  const anonymizedAt = new Date().toISOString();
  // randomUUID statt Date.now() — bei zwei Anonymisierungen in derselben
  // Millisekunde würde Unique-Constraint (tenant_id, email) sonst kollidieren.
  const anonymousEmail = `anonymized-${crypto.randomUUID()}@taxtronik.local`;

  await tx.clientContact.update({
    where: { id: contactId },
    data: {
      email: anonymousEmail,
      fullName: 'Anonymisiert',
      // phone/role sind ebenfalls personenbezogene Daten (Durchwahl,
      // Funktionsbezeichnung wie „Geschäftsführer") → mit-nullen.
      phone: null,
      role: null,
      active: false,
    },
  });
  // Offene Anforderungen löschen und Magic-Links der Person ungültig machen (consumed)
  await tx.loginLinkRequest.deleteMany({
    where: { tenantId, OR: [{ contactId }, { email: before.email }] },
  });
  await tx.magicLink.updateMany({
    where: {
      tenantId,
      consumedAt: null,
      OR: [{ contactId }, { contactId: null, email: before.email }],
    },
    data: { consumedAt: new Date() },
  });
  await evidenceService.record(tx, {
    tenantId,
    actorType: 'STAFF',
    actorId: staffId,
    action: 'dsgvo.anonymize.contact',
    resourceType: 'client_contact',
    resourceId: contactId,
    before: { anonymized: false },
    after: { anonymized: true, anonymizedAt },
  });
  return { contactId };
}
