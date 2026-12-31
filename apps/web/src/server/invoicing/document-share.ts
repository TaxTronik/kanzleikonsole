import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';

/**
 * Gibt einen Rechnungsbeleg für den Mandanten frei; ein bereits freigegebener bleibt
 * unverändert. Trifft die Änderung keine Zeile, weil die Person den Beleg selbst nicht
 * sehen darf, bricht der Vorgang ab: Sonst gälte die Rechnung als versendet, ohne dass
 * der Mandant sie im Portal findet.
 */
export async function shareInvoiceDocumentTx(
  tx: TxClient,
  documentId: string,
  staffId: string,
): Promise<void> {
  const { count } = await tx.document.updateMany({
    where: { id: documentId, sharedWithClientAt: null },
    data: { sharedWithClientAt: new Date(), sharedByStaff: staffId },
  });
  if (count === 1) return;
  const shared = await tx.document.count({
    where: { id: documentId, sharedWithClientAt: { not: null } },
  });
  if (shared !== 1) {
    throw new ActionError(
      'Der Rechnungsbeleg konnte nicht für den Mandanten freigegeben werden. Bitte an die Kanzleileitung wenden.',
    );
  }
}
