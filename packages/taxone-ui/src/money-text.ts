// Beträge mit Teilzahlungen und Skonto vom Kontoauszug in Worten (TX1-BNK-001):
// Wo ein Betrag steht, steht auch, was davon noch offen ist.

import type { DocumentSummary, InboundSummary } from '@taxone/core';
import {
  fmtEUR,
  fmtInboundAmount,
  inboundDueCents,
  inboundIsOpen,
  invoiceDueCents,
  partPaidCents,
  type Document,
  type InboundInvoice,
} from '@taxone/core/client';

/** Unter dem Betrag einer Rechnung in der Liste; leer ohne Teilzahlung. */
export const openRestText = ({ dueCents }: Pick<DocumentSummary, 'dueCents'>): string =>
  dueCents === undefined ? '' : `noch ${fmtEUR(dueCents)} offen`;

/** Unter dem Betrag einer Rechnung, an der mehrere Betriebe hängen. */
export const unitShareText = (share: NonNullable<DocumentSummary['unitShare']>): string =>
  [`davon ${share.label} ${fmtEUR(share.grossCents)}`, openRestText(share)]
    .filter(Boolean)
    .join(', ');

/** Unter dem Betrag eines Belegs in der Liste; leer ohne Teilzahlung. */
export const inboundRestText = ({ dueCents }: Pick<InboundSummary, 'dueCents'>): string =>
  dueCents === undefined ? '' : `noch ${fmtEUR(dueCents)} zu zahlen`;

/** Die Zeilen einer Rechnung zu Teilzahlungen und Skonto. */
export function receivedFacts(doc: Document): Array<[string, string]> {
  if (doc.kind !== 'invoice') return [];
  if (doc.status === 'open' && doc.partPayments) {
    return [
      ['Schon eingegangen', fmtEUR(partPaidCents(doc))],
      ['Noch offen', fmtEUR(invoiceDueCents(doc))],
    ];
  }
  return doc.status === 'paid' && doc.discountCents ? [['Skonto', fmtEUR(doc.discountCents)]] : [];
}

/**
 * Was für einen offenen Beleg noch zu überweisen ist: nach Teilzahlungen der
 * Rest, immer in Euro, sonst der Betrag des Belegs. `null` ohne Betrag.
 */
export function transferText(invoice: InboundInvoice): string | null {
  const rest = invoice.partPayments && inboundIsOpen(invoice) ? inboundDueCents(invoice) : null;
  if (rest !== null) return fmtEUR(rest);
  const cents = invoice.payableCents ?? invoice.grossCents;
  return cents === null ? null : fmtInboundAmount(cents, invoice.currency);
}

/** Ein Satz über den Schritten eines offenen Belegs, von dem ein Teil bezahlt ist; sonst leer. */
export const partPaidText = (invoice: InboundInvoice): string =>
  invoice.partPayments && inboundIsOpen(invoice)
    ? `${fmtEUR(partPaidCents(invoice))} sind laut Kontoauszug schon bezahlt. Zu zahlen sind noch ${transferText(invoice)}.`
    : '';
