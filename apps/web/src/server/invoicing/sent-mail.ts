// =============================================================================
// Mail und n8n-Ereignis zu einer ausgestellten Rechnung – gemeinsam für Versand,
// Storno und Fremdrechnung, damit Empfänger, Angaben und Ereignis auf allen Wegen
// gleich sind.
//
// Fachkatalog: INV-STORNO-REFERENCE-001, MAIL-OUTBOX-001
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { portalBaseUrl } from '@taxtronik/config';
import { RECHNUNG_ANHANG_HINWEIS, RECHNUNG_MAIL_VORLAGEN } from '@taxtronik/mail/rechnung-vorlagen';
import { fmtDateShort, fmtEUR } from '@/lib/fmt';
import {
  enqueueDirectMailTx,
  kickMailOutboxDelivery,
  type OutboxAttachmentRef,
} from '@/server/mail/outbox';
import { emitN8nEvent } from '@/server/n8n/emit';
import { invoiceMailRecipientsTx } from './mail-recipients';

/** Die ausgestellte Rechnung, wie sie in derselben Transaktion gespeichert ist. */
export interface IssuedInvoice {
  id: string;
  clientId: string;
  number: string;
  subject: string;
  issueDate: Date;
  dueDate: Date;
  totalAmount: Prisma.Decimal;
  categoryId: string | null;
  stornoOfId: string | null;
}

/** Vorlage des Rechnungstyps und Nummer des Originals, soweit vorhanden. */
async function mailContextTx(tx: TxClient, invoice: IssuedInvoice) {
  if (invoice.stornoOfId) {
    const original = await tx.invoice.findUnique({
      where: { id: invoice.stornoOfId },
      select: { number: true },
    });
    return { vorlage: RECHNUNG_MAIL_VORLAGEN['invoice-storno'], originalNumber: original?.number };
  }
  const category = invoice.categoryId
    ? await tx.invoiceCategory.findUnique({
        where: { id: invoice.categoryId },
        select: { emailTemplateId: true },
      })
    : null;
  return {
    vorlage: RECHNUNG_MAIL_VORLAGEN['invoice-sent'],
    templateId: category?.emailTemplateId ?? undefined,
  };
}

/**
 * F-08: ein Versandauftrag je Empfänger im selben Commit wie die Rechnung. Der
 * Worker stellt mit Retry zu; ein Mailfehler scheitert die Ausstellung nicht.
 */
export async function enqueueInvoiceMailsTx(
  tx: TxClient,
  tenantId: string,
  invoice: IssuedInvoice,
  attachment?: OutboxAttachmentRef,
): Promise<void> {
  const { clientName, recipients } = await invoiceMailRecipientsTx(tx, invoice.clientId);
  if (recipients.length === 0) return;
  const { vorlage, templateId, originalNumber } = await mailContextTx(tx, invoice);
  for (const recipient of recipients) {
    await enqueueDirectMailTx(
      tx,
      {
        tenantId,
        clientId: invoice.clientId,
        purpose: attachment ? 'invoice-external' : 'invoice-sent',
        resource: { type: 'invoice', id: invoice.id },
        staffHref: `/staff/invoices/${invoice.id}`,
      },
      {
        slug: vorlage.slug,
        templateId,
        to: recipient.email,
        // Platzhalter: RECHNUNG_VORLAGEN_PLATZHALTER.
        vars: {
          contact: { fullName: recipient.fullName, email: recipient.email },
          client: { name: clientName },
          invoice: {
            number: invoice.number,
            originalNumber,
            subject: invoice.subject,
            issueDate: fmtDateShort(invoice.issueDate),
            dueDate: fmtDateShort(invoice.dueDate),
            total: fmtEUR(invoice.totalAmount),
            anhang: attachment ? RECHNUNG_ANHANG_HINWEIS : '',
          },
          link: `${portalBaseUrl}/portal/invoices`,
        },
        fallback: { subject: vorlage.subject, bodyMd: vorlage.bodyMd },
        attachments: attachment ? [attachment] : undefined,
      },
    );
  }
}

/**
 * Nach dem Commit: Zustellung anstoßen und genau ein Ereignis je Rechnung.
 * Korrekturbelege starten nie den Fälligkeits- und Mahnworkflow.
 */
export async function announceIssuedInvoice(
  tenantId: string,
  invoice: Pick<IssuedInvoice, 'id' | 'stornoOfId'>,
): Promise<void> {
  kickMailOutboxDelivery();
  await emitN8nEvent(
    invoice.stornoOfId ? 'invoice.storno' : 'invoice.due',
    { tenantId, invoiceId: invoice.id },
    { tenantId },
  );
}
