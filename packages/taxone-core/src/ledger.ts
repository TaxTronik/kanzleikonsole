// =============================================================================
// Konten: Wofür Geld hereinkommt und wofür es hinausgeht.
//
// Ein Konto ist hier ein Ordner in einfacher Sprache („Futter", „Tierarzt"), in
// den die Nutzerin ihre Eingangsrechnungen legt. Das ist ihre Vorarbeit für die
// Buchhaltung, keine Buchhaltung: Die betreuende Stelle hinterlegt je Konto die
// Kontonummer ihres Kontenrahmens und bucht selbst.
//
// Eine Buchung entsteht nie von Hand, sondern immer aus einem Beleg, den taxone
// schon führt: einer Eingangsrechnung, einer eigenen Rechnung oder einer
// Fahrtkostenabrechnung. Einnahmen (je Betrieb) und Fahrten ordnet taxone
// selbst zu; nur die Ausgaben sortiert die Nutzerin.
//
// Gezählt wird nach dem Tag der Zahlung. Was noch nicht bezahlt ist, steht als
// „offen" daneben und geht in keine Summe ein.
//
// Fachregel TX1-KTO-001 (docs/fachregeln.md).
// =============================================================================

import { csvText } from './csv';
import { addDays, yearOf, type IsoDate } from './dates';
import {
  fmtInboundAmount,
  inboundForeign,
  sameSupplier,
  signedForDocType,
  type InboundIndex,
  type InboundInvoice,
} from './inbound';
import { roundHalfAway, type Cents } from './money';
import type { ReceivedMoney } from './payments';
import { vatCategory, vatRate } from './tax';
import type { TravelStatement } from './travel';
import type { Document } from './types';

export interface LedgerAccount {
  id: string;
  name: string;
  /**
   * Wer das Konto angelegt hat. Eigene Konten der Nutzerin ordnet die betreuende
   * Stelle später einer Kontonummer zu.
   */
  origin: 'advisor' | 'user';
  /** Kontonummer der Buchhaltung; setzt nur die betreuende Stelle. */
  ledgerNumber?: string;
  /** Hinweis der betreuenden Stelle: Was gehört hierher? */
  note?: string;
  archived?: boolean;
  sortOrder: number;
  createdAt: string;
}

/** Kennungen der Konten, die taxone selbst führt. Eigene Konten tragen eine UUID. */
export const UNASSIGNED_ACCOUNT = 'ohne-konto';
export const TRAVEL_ACCOUNT = 'fahrten';
const INCOME_PREFIX = 'einnahmen-';
export const incomeAccountId = (businessUnitId: string) => `${INCOME_PREFIX}${businessUnitId}`;
/** Betrieb eines Einnahmenkontos; `null`, wenn die Kennung kein Einnahmenkonto ist. */
export const incomeUnitOf = (accountId: string) =>
  accountId.startsWith(INCOME_PREFIX) ? accountId.slice(INCOME_PREFIX.length) : null;

// ----- Zeitraum ----------------------------------------------------------------

export interface LedgerPeriod {
  /** Jahr, in dem der Zeitraum beginnt. */
  year: number;
  /** „2027" oder bei abweichendem Wirtschaftsjahr „2026/27". */
  label: string;
  start: IsoDate;
  end: IsoDate;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Kalenderjahr oder Wirtschaftsjahr, das im Monat `startMonth` des Jahres `year` beginnt. */
export function ledgerPeriod(year: number, startMonth = 1): LedgerPeriod {
  const start = `${year}-${pad(startMonth)}-01`;
  return {
    year,
    label: startMonth === 1 ? String(year) : `${year}/${pad((year + 1) % 100)}`,
    start,
    end: addDays(`${year + 1}-${pad(startMonth)}-01`, -1),
  };
}

/** Beginnjahr des Zeitraums, in den ein Tag fällt. */
export function periodYearOf(date: IsoDate, startMonth = 1): number {
  const year = yearOf(date);
  return Number(date.slice(5, 7)) >= startMonth ? year : year - 1;
}

// ----- Buchungen ---------------------------------------------------------------

export type BookingSource = 'inbound' | 'invoice' | 'travel';

export interface Booking {
  /** Eindeutig je Beleg und Betrieb. */
  key: string;
  source: BookingSource;
  /** Kennung des Belegs, aus dem die Buchung stammt. */
  sourceId: string;
  side: 'income' | 'expense';
  accountId: string;
  businessUnitId: string | null;
  /** Tag der Zahlung; `null`, solange nicht bezahlt ist. */
  date: IsoDate | null;
  documentDate: IsoDate | null;
  /** Lieferant bzw. Kunde. */
  text: string;
  /** Belegnummer. */
  reference: string;
  /** Betrag mit Vorzeichen (eine Gutschrift ist negativ); `null`, solange er nicht eingetragen ist. */
  grossCents: Cents | null;
  /** Darin enthaltene Umsatzsteuer, soweit bekannt. */
  vatCents: Cents | null;
  paid: boolean;
  /**
   * Betrag laut Beleg, wenn er nicht auf Euro lautet („500,00 USD"). `grossCents`
   * ist dann der eingetragene Betrag in Euro, oder `null`, solange er fehlt.
   */
  foreignAmount?: string;
}

/**
 * Eingangsrechnungen als Ausgaben. Aussortiertes ist keine Buchung, eine
 * Gutschrift an den Betrieb auch nicht: Sie ist keine Ausgabe.
 *
 * Gebucht wird der Rechnungsbetrag mit der Umsatzsteuer darin, auch wenn laut
 * E-Rechnung weniger zu zahlen ist (schon bezahlt oder angerechnet); den Hinweis
 * dazu gibt TX1-EIN-013. Eine Gutschrift zählt negativ, eine Korrekturrechnung
 * behält ihr Vorzeichen.
 *
 * Lautet der Beleg nicht auf Euro, zählt der eingetragene Betrag in Euro
 * (TX1-EIN-015); bis dahin fehlt der Betrag. Die Umsatzsteuer in Euro ist dann
 * nicht bekannt, außer sie ist null.
 */
export function inboundBookings(invoices: readonly InboundInvoice[]): Booking[] {
  return invoices
    .filter((invoice) => invoice.status !== 'rejected' && !invoice.selfBilled)
    .flatMap((invoice) => {
      const foreign = inboundForeign(invoice);
      const original = invoice.grossCents;
      const gross = !foreign
        ? original
        : invoice.euroCents === undefined
          ? null
          : original !== null && original < 0
            ? -Math.abs(invoice.euroCents)
            : invoice.euroCents;
      const vat = !foreign || invoice.vatCents === 0 ? invoice.vatCents : null;
      const booking: Booking = {
        key: `inbound:${invoice.id}`,
        source: 'inbound' as const,
        sourceId: invoice.id,
        side: 'expense' as const,
        accountId: invoice.accountId ?? UNASSIGNED_ACCOUNT,
        businessUnitId: invoice.businessUnitId,
        date: invoice.status === 'paid' ? (invoice.paidAt ?? null) : null,
        documentDate: invoice.invoiceDate,
        text: invoice.supplierName,
        reference: invoice.invoiceNumber,
        grossCents: gross === null ? null : signedForDocType(invoice.docType, gross),
        vatCents: vat === null ? null : signedForDocType(invoice.docType, vat),
        paid: invoice.status === 'paid',
        ...(foreign && original !== null
          ? {
              foreignAmount: fmtInboundAmount(
                signedForDocType(invoice.docType, original),
                invoice.currency,
              ),
            }
          : {}),
      };
      return byPayment([booking], invoice);
    });
}

/**
 * Teilt die Buchungen einer Rechnung nach ihren Zahlungen (TX1-BNK-001): Jede
 * Teilzahlung ist an ihrem Tag gebucht, der Rest mit der letzten Zahlung oder
 * noch offen. Ein Skonto mindert Betrag und Umsatzsteuer im selben Verhältnis:
 * Gebucht wird, was bezahlt ist. Trägt eine Rechnung mehrere Betriebe, verteilt
 * sich jede Zahlung nach deren Anteil. Zusammen ergibt das auf den Cent den
 * Betrag und die Umsatzsteuer der Rechnung, ohne das Skonto.
 */
function byPayment(bookings: Booking[], money: ReceivedMoney): Booking[] {
  const parts = money.partPayments ?? [];
  const discount = money.discountCents ?? 0;
  const gross = new Map(bookings.map((booking) => [booking.key, booking.grossCents ?? 0]));
  const total = [...gross.values()].reduce((sum, cents) => sum + cents, 0);
  if ((parts.length === 0 && discount === 0) || total <= 0) return bookings;
  const all = shareOut(total - discount, gross);
  const shares = parts.map(({ cents }) => shareOut(cents, gross));
  return bookings.flatMap((booking) => {
    const own = gross.get(booking.key)!;
    /** Betrag und Umsatzsteuer eines Anteils dieser Buchung. */
    const slice = (cents: Cents) => ({
      grossCents: cents,
      vatCents:
        booking.vatCents === null || own === 0
          ? booking.vatCents
          : roundHalfAway((booking.vatCents * cents) / own),
    });
    const paid = parts.map(
      ({ date }, index): Booking => ({
        ...booking,
        ...slice(shares[index]!.get(booking.key) ?? 0),
        key: `${booking.key}:${index + 1}`,
        date,
        paid: true,
      }),
    );
    const whole = slice(all.get(booking.key) ?? 0);
    const rest: Booking = {
      ...booking,
      grossCents: whole.grossCents - paid.reduce((sum, { grossCents }) => sum + grossCents!, 0),
      vatCents:
        whole.vatCents === null
          ? null
          : whole.vatCents - paid.reduce((sum, { vatCents }) => sum + vatCents!, 0),
    };
    return rest.grossCents === 0 ? paid : [...paid, rest];
  });
}

/**
 * Verteilt einen Betrag nach Gewichten: jeder Anteil gerundet, der Rest von
 * wenigen Cent geht an das betragsmäßig größte Gewicht.
 */
function shareOut(total: Cents, weights: ReadonlyMap<string, Cents>): Map<string, Cents> {
  const entries = [...weights];
  const base = entries.reduce((sum, [, weight]) => sum + weight, 0);
  const shares = new Map<string, Cents>();
  if (entries.length === 0) return shares;
  for (const [key, weight] of entries) {
    shares.set(key, base === 0 ? 0 : roundHalfAway((total * weight) / base));
  }
  const largest = entries.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a))[0];
  const rest = total - [...shares.values()].reduce((sum, share) => sum + share, 0);
  shares.set(largest, (shares.get(largest) ?? 0) + rest);
  return shares;
}

/**
 * Eigene Rechnungen als Einnahmen, je Betrieb ihrer Positionen. Zusammen ergeben
 * die Buchungen einer Rechnung genau ihren Rechnungsbetrag: Bei Endpreisen
 * zählen die Positionen, wie sie sind; bei Nettopreisen steht die Steuer je
 * Steuersatz gerundet auf der Rechnung (tax.ts) und wird nach dem Netto der
 * Betriebe aufgeteilt. Mit Teilzahlungen oder Skonto sind es mehrere Buchungen
 * oder weniger Geld (`byPayment`).
 */
export function invoiceBookings(documents: readonly Document[]): Booking[] {
  const bookings: Booking[] = [];
  for (const doc of documents) {
    if (doc.kind !== 'invoice' || !doc.totals) continue;
    if (doc.status !== 'paid' && doc.status !== 'open') continue;
    const amounts = new Map(doc.totals.lines.map((line) => [line.lineId, line]));
    const byUnit = new Map<string, { gross: number; net: number; vat: number }>();
    // Netto je Steuersatz und Betrieb, für die Aufteilung der Steuer.
    const netByGroup = new Map<string, Map<string, Cents>>();
    for (const line of doc.lines) {
      const amount = amounts.get(line.id);
      if (!amount) continue;
      const sum = byUnit.get(line.businessUnitId) ?? { gross: 0, net: 0, vat: 0 };
      sum.gross += amount.grossCents;
      sum.net += amount.netCents;
      sum.vat = sum.gross - sum.net;
      byUnit.set(line.businessUnitId, sum);
      const key = `${vatCategory(line.vat)}:${vatRate(line.vat)}`;
      const nets = netByGroup.get(key) ?? new Map<string, Cents>();
      nets.set(line.businessUnitId, (nets.get(line.businessUnitId) ?? 0) + amount.netCents);
      netByGroup.set(key, nets);
    }
    const groups = doc.totals.groups;
    const matched = groups.every(
      (group) => group.vatCents === 0 || netByGroup.has(`${group.category}:${group.ratePercent}`),
    );
    if (doc.priceMode === 'net' && matched) {
      const vat = new Map<string, Cents>();
      for (const group of groups) {
        const nets = netByGroup.get(`${group.category}:${group.ratePercent}`);
        if (!nets) continue;
        for (const [unit, share] of shareOut(group.vatCents, nets)) {
          vat.set(unit, (vat.get(unit) ?? 0) + share);
        }
      }
      for (const [unit, sum] of byUnit) {
        sum.vat = vat.get(unit) ?? 0;
        sum.gross = sum.net + sum.vat;
      }
    }
    const own: Booking[] = [];
    for (const [businessUnitId, sum] of byUnit) {
      own.push({
        key: `invoice:${doc.id}:${businessUnitId}`,
        source: 'invoice',
        sourceId: doc.id,
        side: 'income',
        accountId: incomeAccountId(businessUnitId),
        businessUnitId,
        date: doc.status === 'paid' ? (doc.paidAt ?? doc.issueDate) : null,
        documentDate: doc.issueDate,
        text: doc.customerSnapshot?.name ?? '',
        reference: doc.number ?? '',
        grossCents: sum.gross,
        vatCents: sum.vat,
        paid: doc.status === 'paid',
      });
    }
    bookings.push(...byPayment(own, doc));
  }
  return bookings;
}

/** Fahrtkostenabrechnungen als Ausgaben, je Betrieb, am Tag der Abrechnung. */
export function travelBookings(statements: readonly TravelStatement[]): Booking[] {
  return statements.flatMap((statement) =>
    statement.groups.map((group) => ({
      key: `travel:${statement.id}:${group.businessUnitId}`,
      source: 'travel' as const,
      sourceId: statement.id,
      side: 'expense' as const,
      accountId: TRAVEL_ACCOUNT,
      businessUnitId: group.businessUnitId,
      date: statement.issueDate,
      documentDate: statement.issueDate,
      text: 'Fahrtkostenabrechnung',
      reference: statement.number,
      grossCents: group.amountCents,
      vatCents: null,
      paid: true,
    })),
  );
}

export function bookingInPeriod(
  booking: Booking,
  period: Pick<LedgerPeriod, 'start' | 'end'>,
): boolean {
  return (
    booking.paid && !!booking.date && booking.date >= period.start && booking.date <= period.end
  );
}

export function bookingInUnit(booking: Booking, businessUnitId?: string | null): boolean {
  return !businessUnitId || !booking.businessUnitId || booking.businessUnitId === businessUnitId;
}

export const sumCents = (bookings: readonly Booking[]): Cents =>
  bookings.reduce((sum, booking) => sum + (booking.grossCents ?? 0), 0);

/**
 * Konto, das zu einer Eingangsrechnung vorgeschlagen wird: dasselbe wie bei der
 * jüngsten Rechnung desselben Lieferanten (zuletzt eingegangen; bei gleichem
 * Zeitpunkt die spätere im Bestand). `index`: derselbe Bestand, vorbereitet mit
 * `inboundIndex(others)`, für Listen mit vielen Belegen: Dann kostet der
 * Vorschlag je Beleg nur einen Blick in den Index.
 */
export function suggestedAccountId(
  invoice: InboundInvoice,
  others: readonly InboundInvoice[],
  index?: InboundIndex,
): string | null {
  if (index) {
    const newest = index.newestWithAccountOf(invoice);
    // Liegt der Beleg selbst in einem Konto, zählt er nicht mit; dann wird gesucht.
    if (!newest || newest.id !== invoice.id) return newest?.accountId ?? null;
  }
  const supplier = index
    ? index.fromSupplierOf(invoice)
    : others.filter((other) => other.status !== 'rejected' && sameSupplier(invoice, other));
  let newest: InboundInvoice | undefined;
  for (const other of supplier) {
    if (other.id === invoice.id || !other.accountId) continue;
    if (!newest || other.receivedAt >= newest.receivedAt) newest = other;
  }
  return newest?.accountId ?? null;
}

// ----- Übergabe als Tabelle ----------------------------------------------------

export interface LedgerExportRow extends Booking {
  accountName: string;
  ledgerNumber: string;
  unitName: string;
}

const csvAmount = (cents: Cents | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

const csvDate = (date: IsoDate | null) => (date ? date.split('-').reverse().join('.') : '');

/** Buchungen als CSV (Semikolon, deutsche Zahlen), lesbar für Tabellenprogramme. */
export function ledgerCsv(rows: readonly LedgerExportRow[]): string {
  const header = [
    'Zahlung am',
    'Art',
    'Konto',
    'Kontonummer',
    'Betrieb',
    'Beleg',
    'Belegdatum',
    'Name',
    'Betrag',
    'darin Umsatzsteuer',
    'Betrag in fremder Währung',
  ];
  const lines = rows.map((row) =>
    [
      csvDate(row.date),
      row.side === 'income' ? 'Einnahme' : 'Ausgabe',
      csvText(row.accountName),
      csvText(row.ledgerNumber),
      csvText(row.unitName),
      csvText(row.reference),
      csvDate(row.documentDate),
      csvText(row.text),
      csvAmount(row.grossCents),
      csvAmount(row.vatCents),
      row.foreignAmount ? csvText(row.foreignAmount) : '',
    ].join(';'),
  );
  // BOM, damit Tabellenprogramme die Umlaute richtig lesen.
  return `\ufeff${[header.join(';'), ...lines].join('\r\n')}\r\n`;
}
