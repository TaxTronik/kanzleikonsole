// Fachkatalog: MAIL-OUTBOX-001
// =============================================================================
// Mandanten-Mail „Anforderung eröffnet" im Anlage-Commit (F-08).
//
// Jeder Weg der Kanzlei zu einer Anforderung (Formular, Schnelldialog,
// Workflow-Schritt, Bescheid-Rückfrage) legt denselben Versandauftrag in der
// Transaktion der Anlage ab und stößt nach dem Commit kickMailOutboxDelivery an.
// Mail, Portal-URL und n8n-Payload stehen zentral in requestOpenedMail —
// identisch zum Auto-Anforderungs-Pfad des Workers (Steuertermine).
// =============================================================================

import type { Request } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { requestOpenedMail } from '@/server/mail/dispatch';
import { enqueueClientContactsMailTx } from '@/server/mail/outbox';

export async function enqueueRequestOpenedMailTx(
  tx: TxClient,
  request: Pick<
    Request,
    'id' | 'tenantId' | 'clientId' | 'title' | 'description' | 'priority' | 'dueAt'
  >,
): Promise<void> {
  const { id: requestId, tenantId, clientId, title, description, priority, dueAt } = request;
  await enqueueClientContactsMailTx(
    tx,
    {
      tenantId,
      clientId,
      purpose: 'request-opened',
      resource: { type: 'request', id: requestId },
      staffHref: `/staff/requests/${requestId}`,
    },
    requestOpenedMail({
      tenantId,
      clientId,
      requestId,
      title,
      description,
      priority,
      dueAtIso: dueAt?.toISOString() ?? null,
    }),
  );
}
