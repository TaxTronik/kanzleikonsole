// =============================================================================
// Gezieltes Lesen für Fragen, die sonst den ganzen Bestand bräuchten
// (Fachregel TX1-LST-001). Gerechnet wird mit dem Gelesenen wie bisher.
// =============================================================================

import type { BankTransaction } from './bank';
import { unclaimedPayments } from './checks';
import { inboundIndex, inboundTraits, type InboundIndex, type InboundInvoice } from './inbound';
import type { StoreTx } from './store';
import type { Customer, Document } from './types';

/** Die genannten Kunden; wen es nicht gibt, fehlt. */
export async function customersOf(
  tx: StoreTx,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, Customer>> {
  const wanted = [...new Set(ids)].filter((id): id is string => !!id);
  if (wanted.length === 0) return new Map();
  const found = await tx.findCustomers({ by: 'ids', ids: wanted });
  return new Map(found.map((customer) => [customer.id, customer]));
}

/**
 * Diese Rechnungen mit allen, die über Storno und Neuschreiben zu ihnen gehören:
 * erst hinauf zu den ersten Rechnungen, dann hinab zu jeder Neuschrift. Für
 * `rewriteFamily` und `unclaimedPayments` (./checks.ts) genügt das, und das
 * Ergebnis ist dasselbe wie mit allen Rechnungen. Die zuerst angelegte zuerst.
 */
export async function relatedInvoices(
  tx: StoreTx,
  invoices: readonly Document[],
): Promise<Document[]> {
  const known = new Map(invoices.map((doc) => [doc.id, doc]));
  const add = (found: readonly Document[]) => {
    const fresh = found.filter((doc) => doc.kind === 'invoice' && !known.has(doc.id));
    for (const doc of fresh) known.set(doc.id, doc);
    return fresh;
  };
  const originals = (docs: readonly Document[]) => [
    ...new Set(docs.flatMap(({ replacesDocumentId: id }) => (id && !known.has(id) ? [id] : []))),
  ];
  for (let ids = originals(invoices); ids.length > 0; )
    ids = originals(add(await tx.findDocuments({ by: 'ids', ids })));
  for (let ids = [...known.keys()]; ids.length > 0; )
    ids = add(await tx.findDocuments({ by: 'rewrites', ids })).map((doc) => doc.id);
  return [...known.values()].sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
  );
}

/**
 * Wie `relatedInvoices` für eine Rechnung, dazu die stornierten Rechnungen, deren
 * Geld ihr oder einer davon zugeordnet ist (`paymentToDocumentId`, TX1-STO-001).
 */
export async function moneyInvoices(tx: StoreTx, invoice: Document): Promise<Document[]> {
  const related = await relatedInvoices(tx, [invoice]);
  const ids = related.map((doc) => doc.id);
  const known = new Set(ids);
  const assigned = await tx.findDocuments({ by: 'paymentTo', ids });
  return [...related, ...assigned.filter((doc) => !known.has(doc.id))];
}

/**
 * Diese Rechnungen mit allen, zwischen denen ihr Geld gewandert sein kann, in
 * beide Richtungen und über mehrere Schritte: Storno und Neuschreiben
 * (`relatedInvoices`) und „Gehört zu …" (`paymentToDocumentId`, TX1-STO-001).
 */
export async function moneyFamilies(
  tx: StoreTx,
  invoices: readonly Document[],
): Promise<Document[]> {
  const known = new Map<string, Document>();
  for (let fresh = invoices; fresh.length > 0; ) {
    const family = await relatedInvoices(tx, fresh);
    for (const doc of family) known.set(doc.id, doc);
    const targets = family.flatMap(({ paymentToDocumentId: id }) =>
      id && !known.has(id) ? [id] : [],
    );
    const found = [
      ...(await tx.findDocuments({ by: 'paymentTo', ids: family.map((doc) => doc.id) })),
      ...(targets.length > 0 ? await tx.findDocuments({ by: 'ids', ids: targets }) : []),
    ];
    fresh = found.filter((doc) => doc.kind === 'invoice' && !known.has(doc.id));
  }
  return [...known.values()];
}

/** Geld zu stornierten Rechnungen, über das noch niemand entschieden hat (`unclaimedPayments`). */
export async function unclaimedMoney(tx: StoreTx): Promise<Document[]> {
  const candidates = await tx.findDocuments({ by: 'moneyOpen' });
  return candidates.length === 0 ? [] : unclaimedPayments(await relatedInvoices(tx, candidates));
}

/**
 * Die erste Buchung vom Konto, die einer dieser Rechnungen zugeordnet ist.
 * `closing`: nur eine, die sie ganz oder mit dem Rest bezahlt, keine Teilzahlung.
 */
export async function bookingOf(
  tx: StoreTx,
  invoices: readonly Document[],
  { closing = false } = {},
): Promise<BankTransaction | undefined> {
  if (invoices.length === 0) return undefined;
  const refIds = invoices.map((doc) => doc.id);
  // `refs` nennt auch Buchungen, zu denen eine der Rechnungen abgelehnt ist.
  return (await tx.findBankTransactions({ by: 'refs', refIds })).find(
    ({ resolution }) =>
      resolution?.kind === 'invoice' &&
      refIds.includes(resolution.refId) &&
      !(closing && resolution.part),
  );
}

/**
 * Die Eingänge, die zu diesen gehören können (`relatedInbound`), so wie
 * `checkInbound` und `suggestedAccountId` sie nehmen.
 */
export async function relatedTo(
  tx: StoreTx,
  invoices: readonly InboundInvoice[],
): Promise<{ others: InboundInvoice[]; index: InboundIndex }> {
  const others =
    invoices.length > 0
      ? await tx.findInbound({ by: 'related', to: invoices.map(inboundTraits) })
      : [];
  return { others, index: inboundIndex(others) };
}
