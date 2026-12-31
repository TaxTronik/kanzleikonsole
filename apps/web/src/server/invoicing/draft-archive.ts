import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';

export interface DraftInvoiceArchiveRef {
  id: string;
  tenantId: string;
  clientId: string;
  number: string;
  status: string;
  format: string;
  sentAt: Date | null;
  documentId: string | null;
  xrechnungDocumentId: string | null;
}

/**
 * Löst App-generierte Kontrollarchive eines nie versendeten Entwurfs und
 * blendet sie nachvollziehbar aus. Die Object-Lock-Versionen bleiben physisch
 * erhalten. Hochgeladene EXTERNAL/PDF-Belege werden ausdrücklich nie berührt.
 */
export async function discardNeverSentDraftArchiveTx(
  tx: TxClient,
  invoice: DraftInvoiceArchiveRef,
  staffId: string,
  reason = 'Nie versendeter Rechnungsentwurf wurde storniert.',
): Promise<{ documentIds: string[]; discardedAt: Date } | null> {
  if (invoice.status !== 'DRAFT' || invoice.sentAt !== null || invoice.format === 'PDF') {
    return null;
  }

  const documentIds = new Set<string>();
  if (invoice.documentId) documentIds.add(invoice.documentId);
  if (invoice.xrechnungDocumentId) documentIds.add(invoice.xrechnungDocumentId);
  if (documentIds.size === 0) return null;

  const detached = await tx.invoice.updateMany({
    where: {
      id: invoice.id,
      status: 'DRAFT',
      documentId: invoice.documentId,
      xrechnungDocumentId: invoice.xrechnungDocumentId,
    },
    data: { documentId: null, xrechnungDocumentId: null },
  });
  if (detached.count !== 1) {
    throw new Error('Rechnungsentwurf wurde während der Archivbereinigung geändert.');
  }

  const discardedAt = new Date();
  const discarded = await tx.document.updateMany({
    where: { id: { in: [...documentIds] }, tenantId: invoice.tenantId, deletedAt: null },
    data: {
      deletedAt: discardedAt,
      deletedByStaff: staffId,
      deleteReason: reason,
      sharedWithClientAt: null,
      sharedByStaff: null,
    },
  });
  // Ein bereits ausgeblendeter Beleg zählt mit; einer, den die Person nicht sehen darf, nicht.
  // Er bliebe sonst ohne Rechnung in der Ablage stehen, obwohl das Protokoll ihn nennt.
  if (
    discarded.count !== documentIds.size &&
    (await tx.document.count({
      where: {
        id: { in: [...documentIds] },
        tenantId: invoice.tenantId,
        deletedAt: { not: null },
      },
    })) !== documentIds.size
  ) {
    throw new ActionError(
      'Ein Beleg des Entwurfs konnte nicht ausgeblendet werden. Bitte an die Kanzleileitung wenden.',
    );
  }
  return { documentIds: [...documentIds], discardedAt };
}
