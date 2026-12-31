// Wer in der Kanzlei die Mandantenpost eines Mandanten lesen und beantworten darf.
// Fachkatalog: ACCESS-STAFF-PERMISSION-001, ACCESS-NOTIFICATION-RECIPIENT-001,
// PORTAL-INBOX-SUBMISSION-001

import { filterStaffAccessClientTx } from './staff-client-access';
import type { TxClient } from './tenant-context';

/**
 * Eine Zuweisung erweitert nie den Mandantenzugriff. Neben aktiver Identitaet
 * und Inbox-Recht gilt deshalb fuer den Zielmitarbeiter die aktuelle
 * OPEN/RESTRICTED-/Vertraulich-Policy des Mandanten.
 */
export async function eligibleInboxStaffIdsTx(
  tx: TxClient,
  tenantId: string,
  clientId: string,
  candidateIds: readonly string[],
): Promise<Set<string>> {
  const unique = [...new Set(candidateIds)].filter(Boolean);
  if (unique.length === 0) return new Set();

  const staff = await tx.staffUser.findMany({
    where: {
      tenantId,
      id: { in: unique },
      active: true,
      OR: [
        { permissions: { some: { permission: 'PORTAL_INBOX_MANAGE' } } },
        { roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } } },
      ],
    },
    select: { id: true },
  });
  return filterStaffAccessClientTx(
    tx,
    tenantId,
    staff.map((entry) => entry.id),
    clientId,
  );
}
