// =============================================================================
// Teilzahlungen und Skonto (TX1-BNK-001): was an einer Rechnung oder einem Beleg
// schon bezahlt ist und was noch offen bleibt.
//
// Beides vermerkt allein der Abgleich mit dem Konto (`bank-service.ts`), immer
// aus den Buchungen, die daran hängen. Bezahlt ist der Beleg erst mit der
// letzten Zahlung (`status`, `paidAt`); sie steht nicht in `partPayments`.
// Übernimmt eine Rechnung das Geld einer stornierten (TX1-STO-001), behält jede
// Zahlung ihren Tag: Sonst wanderte sie in den Konten in ein anderes Jahr.
// =============================================================================

import { inPeriods, type IsoDate, type Period } from './dates';
import type { Cents } from './money';
import type { Document, Totals } from './types';

/** Eine Zahlung über einen Teil des Betrags: der Buchungstag und der Betrag, nie negativ. */
export interface PartPayment {
  date: IsoDate;
  cents: Cents;
  /**
   * Übernommen mit dem Geld einer stornierten Rechnung („Ja, am …", „Gehört zu …",
   * TX1-STO-001). Die Buchung dazu hängt dort, der Abgleich zählt sie hier nicht.
   */
  takenOver?: true;
}

export interface ReceivedMoney {
  /** Teilzahlungen vom Kontoauszug, die älteste zuerst. */
  partPayments?: PartPayment[];
  /** Skonto: So viel weniger ist mit der letzten Zahlung bezahlt, und nichts bleibt offen. */
  discountCents?: Cents;
}

/** Die Summe der Teilzahlungen. */
export const partPaidCents = (money: ReceivedMoney): Cents =>
  (money.partPayments ?? []).reduce((sum, { cents }) => sum + cents, 0);

/** Was nach den Teilzahlungen von `total` noch offen ist. */
export const restCents = (total: Cents, money: ReceivedMoney): Cents =>
  money.partPayments ? Math.max(0, total - partPaidCents(money)) : total;

/** Was an einer offenen Rechnung noch offen ist: der Rechnungsbetrag ohne die Teilzahlungen. */
export const invoiceDueCents = (
  doc: { totals?: Pick<Totals, 'grossCents'> } & ReceivedMoney,
): Cents => restCents(doc.totals?.grossCents ?? 0, doc);

/**
 * Das Geld zu einer bezahlten oder nach der Zahlung stornierten Rechnung: ihr
 * Betrag ohne das Skonto, und nach dem Storno ohne das, was die Bank davon schon
 * zurückgebucht hat (`keptCents`, TX1-STO-001).
 */
export const receivedCents = (
  doc: Pick<Document, 'totals' | 'keptCents' | 'discountCents'>,
): Cents => doc.keptCents ?? (doc.totals?.grossCents ?? 0) - (doc.discountCents ?? 0);

/**
 * Alle Zahlungen einer offenen oder bezahlten Rechnung, jede an ihrem Tag: die
 * Teilzahlungen und, wenn sie bezahlt ist, die letzte Zahlung ohne das Skonto.
 */
export const paymentsOf = (
  doc: Pick<Document, 'status' | 'paidAt' | 'totals' | 'discountCents' | 'partPayments'>,
): PartPayment[] => [
  ...(doc.partPayments ?? []),
  ...(doc.status === 'paid' && doc.paidAt
    ? [{ date: doc.paidAt, cents: receivedCents(doc) - partPaidCents(doc) }]
    : []),
];

/** Dieselbe Rechnung nur mit ihren eigenen Teilzahlungen, ohne übernommene (`takenOver`). */
export function withoutTaken<T extends ReceivedMoney>(money: T): T {
  if (!money.partPayments?.some(({ takenOver }) => takenOver)) return money;
  const { partPayments, ...rest } = money;
  const own = partPayments.filter(({ takenOver }) => !takenOver);
  return { ...rest, ...(own.length > 0 ? { partPayments: own } : {}) } as T;
}

/**
 * Die Teilzahlungen einer Rechnung, die sich mit anderem Geld zusammensetzt: ihre
 * eigenen (`own`) und die übernommenen aus `from`, jede an ihrem Tag. Von den
 * übernommenen zählen höchstens `cents`, die älteste zuerst. Was von `cents` dann
 * noch fehlt, ist die letzte Zahlung am Zahlungstag; sie steht nicht dabei.
 */
export function withTaken(
  own: readonly PartPayment[],
  from: readonly PartPayment[],
  cents: Cents,
): Pick<ReceivedMoney, 'partPayments'> {
  let left = cents;
  const taken = from.flatMap(({ date, cents: paid }): PartPayment[] => {
    const share = Math.min(paid, left);
    if (share <= 0) return [];
    left -= share;
    return [{ date, cents: share, takenOver: true }];
  });
  const all = [...own, ...taken].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return all.length > 0 ? { partPayments: all } : {};
}

/**
 * Ob zu einer Rechnung oder einem Beleg in einem der Zeiträume Geld floss: mit der
 * letzten Zahlung (`paidAt`) oder mit einer Teilzahlung.
 */
export const paidWithin = (
  { paidAt, partPayments }: { paidAt?: IsoDate | null } & ReceivedMoney,
  periods: readonly Period[],
): boolean =>
  inPeriods(paidAt, periods) || !!partPayments?.some(({ date }) => inPeriods(date, periods));
