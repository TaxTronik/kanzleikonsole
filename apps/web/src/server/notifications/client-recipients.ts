// =============================================================================
// Empfänger von Hinweisen, die ein Mandant auslöst (Portal, GwG-Fragebogen,
// eingehende Mail).
//
// ACCESS-NOTIFICATION-RECIPIENT-001: Eine gewünschte oder anlegende Person kann
// ausgeschieden sein oder den Mandanten nicht mehr sehen, und nicht jeder Mandant
// hat eine Zuständigkeit. Ein Hinweis geht deshalb nacheinander an diese Person,
// an die aktiven Zuständigen, an ADMIN/PARTNER und zuletzt an alle Berechtigten.
// =============================================================================

import type { ClientResponsibilityRole } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveClientWarningRecipientsTx } from '@taxtronik/db/client-notification-recipients';
import { filterStaffAccessClientTx } from '@taxtronik/db/staff-client-access';

/** Wer den Mandanten laufend betreut. */
export const BETREUENDE_ROLLEN: readonly ClientResponsibilityRole[] = [
  'BERUFSTRAEGER',
  'HAUPTBEARBEITER',
];

/** Liefert mindestens einen Eintrag; `null` steht für alle Berechtigten der Kanzlei. */
export async function resolveClientEventRecipientsTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    /** Person, die allein benachrichtigt wird, solange sie aktiv und berechtigt ist. */
    preferredStaffId?: string | null;
    /** Zuständigkeiten, die als Nächste gefragt sind; ohne Angabe alle. */
    roles?: readonly ClientResponsibilityRole[];
  },
): Promise<Array<string | null>> {
  const { tenantId, clientId, preferredStaffId, roles } = input;
  if (preferredStaffId) {
    const allowed = await filterStaffAccessClientTx(tx, tenantId, [preferredStaffId], clientId);
    if (allowed.has(preferredStaffId)) return [preferredStaffId];
  }
  const responsibilities = await tx.clientResponsibility.findMany({
    where: { tenantId, clientId, ...(roles ? { role: { in: [...roles] } } : {}) },
    select: { staffId: true },
    orderBy: { createdAt: 'asc' },
  });
  const recipients = await resolveClientWarningRecipientsTx(tx, {
    tenantId,
    clientId,
    staffIds: responsibilities.map((responsibility) => responsibility.staffId),
  });
  return recipients.length > 0 ? recipients : [null];
}
