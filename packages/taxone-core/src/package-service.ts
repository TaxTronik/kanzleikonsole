// Das Monatspaket für die betreuende Stelle (Fachregel TX1-MON-004). Teil des
// Service aus ./service.ts.
//
// Einmal im Monat braucht die betreuende Stelle alles zusammen: die
// ausgestellten Rechnungen, die Belege, die Fahrtkostenabrechnungen, die
// Buchungen nach Zahlungstag, die Umsätze vom Konto und eine Liste dessen, was
// noch fehlt. Das Paket ist eine
// Zusammenstellung des Bestands; es ändert nichts und bucht nichts.

import { bankQuestionCount } from './bank-service';
import type { BankTransaction } from './bank';
import { dayInGermany, fmtDate, type IsoDate } from './dates';
import {
  inboundInUnit,
  inboundNeedsAccount,
  inboundWaiting,
  signedForDocType,
  type InboundInvoice,
} from './inbound';
import type { LedgerExportRow } from './ledger';
import type { Cents } from './money';
import {
  isMonth,
  monthEnd,
  monthLabel,
  monthOf,
  monthStart,
  runMonthOf,
  seriesDue,
  type Month,
} from './monthly';
import { questionOpen } from './questions';
import type { Store, StoreTx } from './store';
import type { Document, Settings } from './types';

export interface PackageInvoice {
  id: string;
  number: string;
  kind: 'invoice' | 'cancellation';
  customerName: string;
  issueDate: IsoDate;
  netCents: Cents;
  vatCents: Cents;
  grossCents: Cents;
  /** offen, bezahlt oder storniert, in Worten. */
  state: string;
  paidAt: IsoDate | null;
}

export interface PackageReceipt {
  id: string;
  /** Rechnung, Gutschrift oder Gutschrift an den Betrieb, in Worten. */
  kind: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: IsoDate | null;
  /**
   * Betrag mit Vorzeichen wie in den Buchungen: Eine Gutschrift ist negativ.
   * `null`, solange er nicht eingetragen ist.
   */
  grossCents: Cents | null;
  vatCents: Cents | null;
  /** Währung laut Beleg, meist EUR. */
  currency: string;
  state: string;
  paidAt: IsoDate | null;
  accountName: string;
  unitName: string;
  files: { id: string; fileName: string }[];
}

export interface PackageBankLine {
  bookingDate: IsoDate;
  amountCents: Cents;
  counterparty: string;
  purpose: string;
  /** Wozu die Buchung gehört, in Worten; „offen", solange nichts feststeht. */
  state: string;
}

/** Eine Fahrtkostenabrechnung; sie steht am Tag der Abrechnung in den Buchungen. */
export interface PackageTravel {
  id: string;
  number: string;
  issueDate: IsoDate;
  amountCents: Cents;
}

export interface MonthPackage {
  month: Month;
  label: string;
  /**
   * Der laufende Monat (nach der Uhr des Service). Später lässt sich kein
   * Paket zusammenstellen; von hier gehen die Monate zur Auswahl aus.
   */
  latestMonth: Month;
  /** Im Monat ausgestellte Rechnungen und Stornobelege. */
  issued: PackageInvoice[];
  /** Belege mit Belegdatum oder Zahlungstag im Monat. */
  receipts: PackageReceipt[];
  /** Im Monat ausgestellte Fahrtkostenabrechnungen. */
  travel: PackageTravel[];
  /** Buchungen vom Konto mit Buchungstag im Monat. */
  bank: PackageBankLine[];
  /** Was im Monat bezahlt wurde, nach Zahlungstag: die Grundlage der Buchhaltung. */
  bookings: LedgerExportRow[];
  /** Was vor dem Abschluss des Monats noch fehlt, in ganzen Sätzen. */
  missing: string[];
}

interface PackageContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  today(): IsoDate;
  /** Die Buchungen eines Jahres, wie sie der Export der Konten liefert. */
  exportLedger(filter: { year: number }): Promise<{ rows: LedgerExportRow[] }>;
}

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

const DOC_STATE: Partial<Record<Document['status'], string>> = {
  open: 'offen',
  paid: 'bezahlt',
  cancelled: 'storniert',
};
const RECEIPT_STATE: Record<InboundInvoice['status'], string> = {
  new: 'noch nicht geprüft',
  checked: 'noch zu bezahlen',
  paid: 'bezahlt',
  rejected: 'aussortiert',
};
/** Bei einer Gutschrift kommt Geld herein, statt hinauszugehen. */
const CREDIT_STATE: Record<InboundInvoice['status'], string> = {
  ...RECEIPT_STATE,
  checked: 'Geld steht noch aus',
  paid: 'Geld erhalten',
};

/** Die Art eines Belegs in Worten. */
function receiptKind(invoice: InboundInvoice): string {
  if (invoice.selfBilled) {
    return invoice.docType === 'credit'
      ? 'Gutschrift an den Betrieb'
      : 'Korrektur einer Gutschrift an den Betrieb';
  }
  return invoice.docType === 'credit' ? 'Gutschrift' : 'Rechnung';
}

// Das Paket liest die betreuende Stelle selbst. Die Texte nennen sie deshalb
// nicht mit dem Namen, den die Nutzerin für sie sieht (`advisorLabel`).
function bankState(
  entry: BankTransaction,
  documents: Map<string, Document>,
  inbound: Map<string, InboundInvoice>,
): string {
  const resolution = entry.resolution;
  if (!resolution) return 'offen';
  if (resolution.kind === 'private') return 'gehört nicht zum Betrieb';
  if (resolution.kind === 'advisor') return 'Frage an die Betreuung';
  if (resolution.kind === 'reversed') return 'von der Bank zurückgebucht';
  if (resolution.kind === 'invoice')
    return `Rechnung ${documents.get(resolution.refId)?.number ?? ''}`.trim();
  const invoice = inbound.get(resolution.refId);
  return `Beleg ${[invoice?.supplierName, invoice?.invoiceNumber].filter(Boolean).join(' ')}`.trim();
}

export function createPackageService(ctx: PackageContext) {
  const { store } = ctx;
  return {
    /**
     * Wie viele Belege die Nutzerin abgegeben hat und die noch bei der
     * betreuenden Stelle liegen: im gewählten Betrieb (wie der Reiter
     * „Abgegeben" unter „Belege" sie zeigt) und daneben in anderen Betrieben.
     * Ohne Betrieb zählen alle unter `count`. Liest nur die Belege, ohne sie zu prüfen.
     */
    countHandedOver(
      filter: { businessUnitId?: string | null } = {},
    ): Promise<{ count: number; elsewhere: number }> {
      return store.transaction(async (tx) => {
        const handed = (await tx.listInbound()).filter(
          (invoice) => !!invoice.handedOver && invoice.status !== 'rejected',
        );
        const count = handed.filter((invoice) =>
          inboundInUnit(invoice, filter.businessUnitId),
        ).length;
        return { count, elsewhere: handed.length - count };
      });
    },

    /** Stellt zusammen, was die betreuende Stelle für einen Monat braucht. Ohne Angabe: der anstehende Monat. */
    async getMonthPackage(input: { month?: string } = {}): Promise<MonthPackage> {
      const today = ctx.today();
      const latestMonth = monthOf(today);
      const month =
        isMonth(input.month) && input.month <= latestMonth ? input.month : runMonthOf(today);
      const start = monthStart(month);
      const end = monthEnd(month);
      const inMonth = (date: IsoDate | null | undefined) => !!date && date >= start && date <= end;
      // Die Konten führen nach Zahlungstag. Der Zeitraum der Konten kann vom Kalenderjahr
      // abweichen; deshalb sieht taxone im Jahr des Monats und im Jahr davor nach.
      const year = Number(month.slice(0, 4));
      const seen = new Set<string>();
      const bookings: LedgerExportRow[] = [];
      for (const from of [year - 1, year]) {
        for (const row of (await ctx.exportLedger({ year: from })).rows) {
          if (!inMonth(row.date) || seen.has(row.key)) continue;
          seen.add(row.key);
          bookings.push(row);
        }
      }

      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const documents = await tx.listDocuments();
        const inbound = await tx.listInbound();
        const accounts = new Map(
          (await tx.listAccounts()).map((account) => [account.id, account.name]),
        );
        const units = new Map((await tx.listBusinessUnits()).map((unit) => [unit.id, unit.name]));
        const bankAll = await tx.listBankTransactions();
        const docMap = new Map(documents.map((doc) => [doc.id, doc]));
        const inboundMap = new Map(inbound.map((invoice) => [invoice.id, invoice]));

        const issued = documents
          .filter(
            (doc) =>
              (doc.kind === 'invoice' || doc.kind === 'cancellation') &&
              !!doc.number &&
              inMonth(doc.issueDate),
          )
          .sort((a, b) => ((a.number ?? '') < (b.number ?? '') ? -1 : 1))
          .map(
            (doc): PackageInvoice => ({
              id: doc.id,
              number: doc.number!,
              kind: doc.kind === 'cancellation' ? 'cancellation' : 'invoice',
              customerName: doc.customerSnapshot?.name ?? '',
              issueDate: doc.issueDate,
              netCents: doc.totals?.netCents ?? 0,
              vatCents: doc.totals?.vatCents ?? 0,
              grossCents: doc.totals?.grossCents ?? 0,
              state: doc.kind === 'cancellation' ? 'Storno' : (DOC_STATE[doc.status] ?? doc.status),
              paidAt: doc.paidAt ?? null,
            }),
          );

        const monthReceipts = inbound.filter(
          (invoice) =>
            invoice.status !== 'rejected' &&
            (inMonth(invoice.invoiceDate) || inMonth(invoice.paidAt)),
        );
        const receipts = monthReceipts
          .sort((a, b) =>
            (a.invoiceDate ?? a.receivedAt) < (b.invoiceDate ?? b.receivedAt) ? -1 : 1,
          )
          .map(
            (invoice): PackageReceipt => ({
              id: invoice.id,
              kind: receiptKind(invoice),
              supplierName: invoice.supplierName,
              invoiceNumber: invoice.invoiceNumber,
              invoiceDate: invoice.invoiceDate,
              grossCents:
                invoice.grossCents === null
                  ? null
                  : signedForDocType(invoice.docType, invoice.grossCents),
              vatCents:
                invoice.vatCents === null
                  ? null
                  : signedForDocType(invoice.docType, invoice.vatCents),
              currency: invoice.currency,
              state: invoice.handedOver
                ? 'abgegeben'
                : (invoice.docType === 'credit' ? CREDIT_STATE : RECEIPT_STATE)[invoice.status],
              paidAt: invoice.paidAt ?? null,
              accountName: invoice.accountId ? (accounts.get(invoice.accountId) ?? '') : '',
              unitName: invoice.businessUnitId ? (units.get(invoice.businessUnitId) ?? '') : '',
              files: invoice.files.map((file) => ({ id: file.id, fileName: file.fileName })),
            }),
          );

        const bankMonth = bankAll
          .filter((entry) => inMonth(entry.bookingDate))
          .sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : 1));
        const bank = bankMonth.map(
          (entry): PackageBankLine => ({
            bookingDate: entry.bookingDate,
            amountCents: entry.amountCents,
            counterparty: entry.counterparty,
            purpose: entry.purpose,
            state: bankState(entry, docMap, inboundMap),
          }),
        );

        // Je Abrechnung ein Eintrag, auch wenn sie in den Buchungen je Betrieb steht.
        const travel = (await tx.listTravelStatements())
          .filter((statement) => inMonth(statement.issueDate))
          .sort((a, b) => (a.number < b.number ? -1 : 1))
          .map(
            (statement): PackageTravel => ({
              id: statement.id,
              number: statement.number,
              issueDate: statement.issueDate,
              amountCents: statement.amountCents,
            }),
          );

        // ----- Was fehlt -----------------------------------------------------------
        const missing: string[] = [];
        if (bankMonth.length === 0) {
          missing.push(`Für ${monthLabel(month)} liegt kein Kontoauszug vor.`);
        }
        const bankOpen = bankMonth.filter((entry) => !entry.resolution).length;
        if (bankOpen > 0) {
          // Nur Fragen zu Buchungen dieses Monats, wie bei `bankOpen`.
          const questions = await bankQuestionCount(tx, settings, { start, end });
          missing.push(
            `${plural(bankOpen, 'Buchung vom Konto ist', 'Buchungen vom Konto sind')} noch nicht zugeordnet${
              questions > 0
                ? ` (${plural(questions, 'Frage', 'Fragen')} an die Nutzerin offen)`
                : ''
            }.`,
          );
        }
        const waiting = monthReceipts.filter((invoice) => inboundWaiting(invoice));
        if (waiting.length > 0) {
          missing.push(
            `${plural(waiting.length, 'Beleg wartet', 'Belege warten')} auf Antworten der Nutzerin.`,
          );
        }
        // Ohne Belegdatum und Zahlungstag gehört ein Beleg in keinen Monat (etwa ein
        // Foto, das sich nicht lesen ließ). Wie ein Entwurf steht er dann in jedem
        // Monat ab seinem Eingang unter „Was noch fehlt", bis er ein Datum hat.
        const undated = inbound.filter(
          (invoice) =>
            invoice.status !== 'rejected' &&
            !invoice.invoiceDate &&
            !invoice.paidAt &&
            dayInGermany(invoice.receivedAt) <= end,
        );
        const undatedWaiting = undated.filter((invoice) => inboundWaiting(invoice)).length;
        if (undatedWaiting > 0) {
          missing.push(
            `${plural(undatedWaiting, 'Beleg ohne Belegdatum wartet', 'Belege ohne Belegdatum warten')} auf Antworten der Nutzerin.`,
          );
        }
        const handed = [...monthReceipts, ...undated].filter((invoice) => invoice.handedOver);
        if (handed.length > 0) {
          missing.push(
            `${plural(handed.length, 'Beleg wurde', 'Belege wurden')} abgegeben und ${handed.length === 1 ? 'wartet' : 'warten'} auf Bearbeitung.`,
          );
        }
        // Eine Gutschrift an den Betrieb ist keine Ausgabe und braucht kein Konto.
        const noAccount = monthReceipts.filter(
          (invoice) =>
            invoice.status === 'paid' && inboundNeedsAccount(invoice) && !inboundWaiting(invoice),
        );
        if (noAccount.length > 0) {
          missing.push(
            `${plural(noAccount.length, 'bezahlter Beleg liegt', 'bezahlte Belege liegen')} in keinem Konto.`,
          );
        }
        const unpaid = issued.filter((doc) => doc.kind === 'invoice' && doc.state === 'offen');
        if (unpaid.length > 0) {
          missing.push(
            `${plural(unpaid.length, 'Rechnung des Monats ist', 'Rechnungen des Monats sind')} noch nicht bezahlt: ${unpaid
              .slice(0, 5)
              .map((doc) => doc.number)
              .join(', ')}.`,
          );
        }
        const drafts = documents.filter(
          (doc) =>
            doc.kind === 'invoice' &&
            doc.status === 'draft' &&
            (doc.servicePeriod?.start ?? doc.serviceDate ?? doc.issueDate) <= end,
        );
        if (drafts.length > 0) {
          missing.push(
            `${plural(drafts.length, 'Rechnung ist', 'Rechnungen sind')} noch ein Entwurf und nicht ausgestellt.`,
          );
        }
        const due = (settings.series ?? []).filter((series) => seriesDue(series, month)).length;
        if (due > 0) {
          missing.push(
            `Für ${plural(due, 'Serie', 'Serien')} ist die Rechnung des Monats noch nicht vorbereitet.`,
          );
        }
        const asked = (await tx.listQuestions()).filter(questionOpen).length;
        if (asked > 0) {
          missing.push(
            `${plural(asked, 'Frage der Nutzerin wartet', 'Fragen der Nutzerin warten')} auf eine Antwort.`,
          );
        }

        return {
          month,
          label: monthLabel(month),
          latestMonth,
          issued,
          receipts,
          travel,
          bank,
          bookings,
          missing,
        };
      });
    },
  };
}

// ----- Tabellen für das Paket ----------------------------------------------------

/** Textzelle einer CSV-Datei; Text, der wie eine Formel beginnt, wird entschärft. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
/** Betrag als Zahl mit Komma, ohne Anführungszeichen: So rechnet ein Tabellenprogramm damit. */
const amount = (cents: Cents | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');
const day = (date: IsoDate | null) => cell(date ? fmtDate(date) : '');
/** `rows` enthält fertige Zellen. Das Zeichen am Anfang sagt Tabellenprogrammen, dass es UTF-8 ist. */
const table = (header: string[], rows: string[][]) =>
  `\uFEFF${[header.map(cell), ...rows].map((row) => row.join(';')).join('\r\n')}\r\n`;

export function packageInvoicesCsv(pack: MonthPackage): string {
  return table(
    ['Nummer', 'Art', 'Datum', 'Kunde', 'Netto', 'Umsatzsteuer', 'Brutto', 'Stand', 'Bezahlt am'],
    pack.issued.map((doc) => [
      cell(doc.number),
      cell(doc.kind === 'cancellation' ? 'Stornobeleg' : 'Rechnung'),
      day(doc.issueDate),
      cell(doc.customerName),
      amount(doc.netCents),
      amount(doc.vatCents),
      amount(doc.grossCents),
      cell(doc.state),
      day(doc.paidAt),
    ]),
  );
}

/** Beträge mit Vorzeichen wie in buchungen.csv: Eine Gutschrift ist negativ. */
export function packageReceiptsCsv(pack: MonthPackage): string {
  return table(
    [
      'Belegdatum',
      'Art',
      'Von',
      'Belegnummer',
      'Betrag',
      'darin Umsatzsteuer',
      'Währung',
      'Stand',
      'Bezahlt am',
      'Konto',
      'Betrieb',
      'Dateien',
    ],
    pack.receipts.map((receipt) => [
      day(receipt.invoiceDate),
      cell(receipt.kind),
      cell(receipt.supplierName),
      cell(receipt.invoiceNumber),
      amount(receipt.grossCents),
      amount(receipt.vatCents),
      cell(receipt.currency),
      cell(receipt.state),
      day(receipt.paidAt),
      cell(receipt.accountName),
      cell(receipt.unitName),
      String(receipt.files.length),
    ]),
  );
}

export function packageBankCsv(pack: MonthPackage): string {
  return table(
    ['Buchungstag', 'Betrag', 'Gegenseite', 'Verwendungszweck', 'Zuordnung'],
    pack.bank.map((line) => [
      day(line.bookingDate),
      amount(line.amountCents),
      cell(line.counterparty),
      cell(line.purpose),
      cell(line.state),
    ]),
  );
}

/**
 * Die Übersicht als Text: Zahlen des Monats und was noch fehlt. `product`: der
 * Name, unter dem das Programm auftritt (`service.productName`); ohne ihn nennt
 * die Übersicht keinen.
 */
export function packageSummary(pack: MonthPackage, sellerName: string, product?: string): string {
  const nothing = product?.trim()
    ? `Es fehlt nichts, was ${product.trim()} erkennen kann.`
    : 'Es fehlt nichts, was sich aus dem Bestand erkennen lässt.';
  return [
    `Monatspaket ${pack.label}`,
    sellerName,
    '',
    `Ausgestellte Rechnungen und Stornobelege: ${pack.issued.length}`,
    `Belege: ${pack.receipts.length}`,
    `Fahrtkostenabrechnungen: ${pack.travel.length}`,
    `Buchungen vom Konto: ${pack.bank.length}`,
    `Buchungen nach Zahlungstag: ${pack.bookings.length}`,
    '',
    pack.missing.length > 0 ? 'Was noch fehlt:' : nothing,
    ...pack.missing.map((line) => `- ${line}`),
    '',
    'Zusammengestellt aus dem Bestand; nichts davon ist fachlich geprüft.',
    '',
  ].join('\r\n');
}
