// =============================================================================
// Anwendungsfälle für Konten. Teil des Service aus ./service.ts.
//
// Zwei Rollen, wie bei den Einstellungen: Die Nutzerin legt eigene Konten an,
// benennt sie um und ordnet Eingangsrechnungen zu (`saveAccount`,
// `assignInboundAccount`). Kontonummer, Hinweis und fremde Konten pflegt die
// betreuende Stelle (`saveAdvisorAccount`); die Host-Anwendung lässt das nur
// ihr zu. Sperrt die betreuende Stelle das Anlegen (`lockAccounts`), ordnet die
// Nutzerin nur noch zu.
// =============================================================================

import { z } from 'zod';
import { dayInGermany, fmtDate, type IsoDate } from './dates';
import { TaxoneError } from './errors';
import {
  checkInbound,
  inboundDebitDue,
  inboundEuroCents,
  inboundForeign,
  inboundMailOnly,
  inboundMissing,
  inboundBeingRead,
  inboundNeedsAccount,
  inboundOnPile,
  inboundOverdue,
  inboundWaiting,
  settleHandOver,
  signedForDocType,
  type InboundDroppedFile,
  type InboundFormat,
  type InboundInvoice,
  type InboundStatus,
} from './inbound';
import {
  TRAVEL_ACCOUNT,
  UNASSIGNED_ACCOUNT,
  bookingInPeriod,
  bookingInUnit,
  inboundBookings,
  incomeAccountId,
  incomeUnitOf,
  invoiceBookings,
  ledgerPeriod,
  periodYearOf,
  suggestedAccountId,
  sumCents,
  travelBookings,
  type Booking,
  type LedgerAccount,
  type LedgerExportRow,
  type LedgerPeriod,
} from './ledger';
import type { Cents } from './money';
import { LIST_PAGE, PILE_MAX } from './pages';
import { relatedTo } from './reads';
import type { Store, StoreTx } from './store';
import type { BusinessUnit, Finding, Settings } from './types';
import { newId, parse } from './util';

// ----- Eingaben ---------------------------------------------------------------

const accountName = z
  .string()
  .trim()
  .min(1, 'Bitte einen Namen für das Konto eingeben.')
  .max(60, 'Der Name ist zu lang.');

const accountSchema = z.object({
  id: z.string().optional(),
  name: accountName,
  archived: z.boolean().optional(),
});
export type AccountInput = z.input<typeof accountSchema>;

const advisorAccountSchema = accountSchema.extend({
  /** Kontonummer der Buchhaltung; leer entfernt sie. */
  ledgerNumber: z
    .string()
    .trim()
    .max(12)
    .regex(
      /^[0-9A-Za-z ./-]*$/,
      'Die Kontonummer darf nur Ziffern, Buchstaben und . / - enthalten.',
    )
    .optional(),
  note: z.string().trim().max(300).optional(),
});
export type AdvisorAccountInput = z.input<typeof advisorAccountSchema>;

export interface LedgerFilter {
  businessUnitId?: string | null;
  /** Jahr, in dem der Zeitraum beginnt; ohne Angabe der laufende. */
  year?: number;
}

// ----- Sichten ----------------------------------------------------------------

export interface AccountSummary {
  id: string;
  name: string;
  /** system: von taxone geführt (Einnahmen je Betrieb, Fahrten, „Noch ohne Konto"). */
  origin: LedgerAccount['origin'] | 'system';
  side: 'income' | 'expense';
  ledgerNumber?: string;
  note?: string;
  archived: boolean;
  /** Im Zeitraum bezahlt. */
  paidCents: Cents;
  count: number;
  /** Noch nicht bezahlt, unabhängig vom Zeitraum. */
  openCents: Cents;
  openCount: number;
}

interface LedgerFrame {
  period: LedgerPeriod;
  /** Wählbare Zeiträume, neuester zuerst. */
  periods: LedgerPeriod[];
  today: IsoDate;
  businessUnits: BusinessUnit[];
  advisorLabel: string;
  /** Konten legt nur die betreuende Stelle an. */
  lockAccounts: boolean;
}

export interface LedgerOverview extends LedgerFrame {
  income: AccountSummary[];
  /** Eigene Konten, danach die Fahrten. */
  expense: AccountSummary[];
  /** Eingangsrechnungen ohne Konto; `null`, wenn es keine gibt. */
  unassigned: AccountSummary | null;
  /**
   * Belege ohne Konto, nach denen der Stapel die Nutzerin fragt (TX1-EIN-010),
   * unabhängig vom Zeitraum. Nur diese lassen sich dort einsortieren.
   */
  unassignedWaiting: number;
  /**
   * Belege ohne Konto, die sie der betreuenden Stelle überlassen hat
   * (TX1-EIN-011): Dazu fragt taxone sie nichts mehr.
   */
  unassignedHandedOver: number;
  incomeCents: Cents;
  expenseCents: Cents;
}

export interface LedgerAccountView extends LedgerFrame {
  account: AccountSummary;
  /** Im Zeitraum bezahlt, neueste zuerst. */
  bookings: Booking[];
  /** Noch nicht bezahlt. */
  open: Booking[];
  /** Die Nutzerin darf dieses Konto umbenennen und entfernen. */
  editable: boolean;
  /** Konten, in die sich eine Buchung umlegen lässt. */
  accounts: LedgerAccount[];
}

/** Warnung zu einem Beleg auf dem Stapel (doppelt, andere Bankverbindung, fremder Empfänger …). */
export type AssignmentWarning = Pick<Finding, 'ruleId' | 'message' | 'hint' | 'refId'>;

/** Ein Beleg, der noch auf die Nutzerin wartet, mit dem, was ihm fehlt. */
export interface AssignmentItem {
  id: string;
  status: InboundStatus;
  format: InboundFormat;
  docType: InboundInvoice['docType'];
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: IsoDate | null;
  receivedAt: string;
  /**
   * Betrag mit Vorzeichen (eine Gutschrift ist negativ); `null`, solange er fehlt.
   * Er steht in der Währung des Belegs, siehe `currency`.
   */
  grossCents: Cents | null;
  /** Nur bei fremder Währung („USD"): `grossCents` ist dann kein Euro-Betrag. */
  currency?: string;
  /** Bei fremder Währung der eingetragene Betrag in Euro, mit Vorzeichen wie `grossCents`. */
  euroCents?: Cents;
  businessUnitId: string | null;
  accountId: string | null;
  fileName: string;
  mailSubject?: string;
  /** Bild oder PDF zum Wiedererkennen. */
  preview: { fileId: string; kind: 'image' | 'pdf' } | null;
  /**
   * E-Mail ohne Beleg, zu der noch nichts eingetragen ist: Zuerst ist zu fragen,
   * ob sie gebraucht wird. Ist etwas eingetragen oder ist sie geprüft, folgen
   * die Fragen wie bei jedem Beleg.
   */
  mailOnly: boolean;
  /**
   * Anhänge der E-Mail, die kein Beleg geworden sind (nicht zu öffnen, zu groß,
   * ein Kontoauszug). Den Text dazu liefert `inboundDroppedNote`.
   */
  dropped?: InboundDroppedFile[];
  /** Es fehlt, was taxone nicht lesen konnte: von wem, wann oder wie viel. */
  needsData: boolean;
  needsUnit: boolean;
  /** Die Angaben hat taxone gelesen; sie sind ein Vorschlag. */
  machineRead: boolean;
  /** taxone liest den Beleg gerade; die Fragen warten einen Augenblick. */
  reading: boolean;
  dueDate: IsoDate | null;
  /** Fällig und noch nicht bezahlt. */
  overdue: boolean;
  /** Wird per Lastschrift abgebucht: keine Aufforderung zu bezahlen. */
  directDebit: boolean;
  /** Lastschrift, deren Tag vorbei ist: Gefragt wird, ob abgebucht wurde. */
  debitDue: boolean;
  /** Gutschrift an den Betrieb: Das Geld kommt herein, ein Konto braucht sie nicht. */
  selfBilled: boolean;
  /** Konto der jüngsten Rechnung desselben Lieferanten. */
  suggestedAccountId: string | null;
  /**
   * Warnungen zum Beleg, über der Frage zu zeigen; keine sperrt eine Antwort.
   * Die Fälligkeit steht nicht darin, die zeigt schon die Frage nach der Zahlung.
   */
  warnings: AssignmentWarning[];
}

/** Was `getAssignmentList` vom Stapel mitbringt. */
export interface AssignmentInput {
  businessUnitId?: string | null;
  /** So viele von oben, mindestens `LIST_PAGE` und höchstens `PILE_MAX`. */
  limit?: number;
  /** Dieser Beleg kommt mit, wo auch immer er im Stapel liegt, etwa der eben fotografierte. */
  topId?: string | null;
}

export interface AssignmentList {
  /**
   * Der obere Teil des Stapels, `limit` Belege in `items` und `toPay` zusammen
   * (TX1-LST-001). Hier, was noch wartet, nach Rechnungsdatum, die älteste zuerst;
   * ohne Rechnungsdatum zählt der Tag des Eingangs.
   */
  items: AssignmentItem[];
  /**
   * Darunter, was fertig einsortiert, aber noch nicht bezahlt ist: Die einzige
   * offene Frage ist, ob inzwischen bezahlt ist. Die früheste Fälligkeit zuerst.
   */
  toPay: AssignmentItem[];
  /** So viele liegen insgesamt auf dem Stapel. */
  total: number;
  limit: number;
  accounts: LedgerAccount[];
  businessUnits: BusinessUnit[];
  advisorLabel: string;
  lockAccounts: boolean;
  today: IsoDate;
  /** Belege, die bei der betreuenden Stelle liegen. */
  handedOverCount: number;
  /** Zuletzt vorgekommene Absender: zum Antippen, wo taxone nichts lesen konnte. */
  suppliers: string[];
}

// ----- Hilfen -----------------------------------------------------------------

interface LedgerContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
  stamp(): string;
}

const normalize = (name: string) => name.trim().toLowerCase();

/** Unter so vielen der zuletzt eingegangenen Belege sucht der Stapel nach Absendern zum Antippen. */
const LATEST = 200;

function summarize(
  base: Pick<AccountSummary, 'id' | 'name' | 'origin' | 'side'> &
    Partial<Pick<AccountSummary, 'ledgerNumber' | 'note' | 'archived'>>,
  bookings: readonly Booking[],
  period: LedgerPeriod,
): AccountSummary {
  const own = bookings.filter((booking) => booking.accountId === base.id);
  const paid = own.filter((booking) => bookingInPeriod(booking, period));
  const open = own.filter((booking) => !booking.paid);
  return {
    ...base,
    archived: base.archived ?? false,
    paidCents: sumCents(paid),
    count: paid.length,
    openCents: sumCents(open),
    openCount: open.length,
  };
}

/** Lässt nicht gesetzte und leere Felder weg. */
function tidy<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ''),
  ) as T;
}

export function createLedgerService(ctx: LedgerContext) {
  const { store } = ctx;

  /** Alles, was Übersicht und Kontoansicht gemeinsam brauchen. */
  async function load(tx: StoreTx, filter: LedgerFilter) {
    const settings = await ctx.settingsOf(tx);
    const businessUnits = await tx.listBusinessUnits();
    const accounts = await tx.listAccounts();
    const unit = businessUnits.find((entry) => entry.id === filter.businessUnitId) ?? null;
    // Ein einzelner Betrieb zählt in seinem Wirtschaftsjahr, alle zusammen im Kalenderjahr.
    const startMonth = unit?.fiscalYearStartMonth ?? 1;
    const today = ctx.today();
    // Von den Zeiträumen braucht es nur den Anfang, von den Belegen nur das Offene
    // und was im gewählten Zeitraum bezahlt ist (TX1-LST-001).
    const current = periodYearOf(today, startMonth);
    const earliest = await tx.getFirstPaymentDay(unit?.id);
    const first = Math.min(current, periodYearOf(earliest ?? today, startMonth));
    const periods: LedgerPeriod[] = [];
    for (let year = current; year >= Math.max(first, current - 12); year -= 1) {
      periods.push(ledgerPeriod(year, startMonth));
    }
    const wanted = filter.year;
    const period =
      periods.find((entry) => entry.year === wanted) ??
      (wanted && Number.isInteger(wanted) && wanted > 1990 && wanted < current
        ? ledgerPeriod(wanted, startMonth)
        : periods[0]!);
    const all = [
      ...inboundBookings(await tx.findInbound({ by: 'payable', periods: [period] })),
      ...invoiceBookings(await tx.findDocuments({ by: 'payable', periods: [period] })),
      ...travelBookings(
        await tx.findTravelStatements({ by: 'issued', from: period.start, to: period.end }),
      ),
    ].filter((booking) => bookingInUnit(booking, unit?.id));

    const frame: LedgerFrame = {
      period,
      periods,
      today,
      businessUnits,
      advisorLabel: settings.advisorLabel,
      lockAccounts: settings.lockAccounts,
    };
    const incomeUnits = unit ? [unit] : businessUnits;
    const summaries = {
      income: incomeUnits.map((entry) =>
        summarize(
          {
            id: incomeAccountId(entry.id),
            name: businessUnits.length > 1 ? `Einnahmen ${entry.name}` : 'Einnahmen',
            origin: 'system',
            side: 'income',
          },
          all,
          period,
        ),
      ),
      accounts: accounts.map((account) =>
        summarize(
          {
            id: account.id,
            name: account.name,
            origin: account.origin,
            side: 'expense',
            ...(account.ledgerNumber ? { ledgerNumber: account.ledgerNumber } : {}),
            ...(account.note ? { note: account.note } : {}),
            archived: account.archived ?? false,
          },
          all,
          period,
        ),
      ),
      travel: summarize(
        { id: TRAVEL_ACCOUNT, name: 'Fahrten', origin: 'system', side: 'expense' },
        all,
        period,
      ),
      unassigned: summarize(
        { id: UNASSIGNED_ACCOUNT, name: 'Noch ohne Konto', origin: 'system', side: 'expense' },
        all,
        period,
      ),
    };
    return { frame, accounts, all, summaries, settings, unit };
  }

  function requireUnlocked(settings: Settings): void {
    if (settings.lockAccounts) {
      throw new TaxoneError(`Konten legt ${settings.advisorLabel} an. Bitte dort nachfragen.`);
    }
  }

  async function write(
    tx: StoreTx,
    data: z.output<typeof advisorAccountSchema>,
    asAdvisor: boolean,
  ): Promise<LedgerAccount> {
    const accounts = await tx.listAccounts();
    const current = data.id ? accounts.find((account) => account.id === data.id) : undefined;
    if (data.id && !current) throw new TaxoneError('Dieses Konto gibt es nicht mehr.');
    if (!asAdvisor && current && current.origin !== 'user') {
      const settings = await ctx.settingsOf(tx);
      throw new TaxoneError(`Dieses Konto pflegt ${settings.advisorLabel}.`);
    }
    const archived = data.archived ?? current?.archived ?? false;
    const taken = accounts.some(
      (account) =>
        account.id !== current?.id &&
        !account.archived &&
        normalize(account.name) === normalize(data.name),
    );
    if (taken && !archived) throw new TaxoneError('Ein Konto mit diesem Namen gibt es schon.');

    const account: LedgerAccount = tidy({
      id: current?.id ?? newId(),
      name: data.name,
      origin: current?.origin ?? (asAdvisor ? 'advisor' : 'user'),
      ledgerNumber: asAdvisor
        ? (data.ledgerNumber ?? current?.ledgerNumber)
        : current?.ledgerNumber,
      note: asAdvisor ? (data.note ?? current?.note) : current?.note,
      archived: archived || undefined,
      sortOrder:
        current?.sortOrder ??
        accounts.reduce((max, entry) => Math.max(max, entry.sortOrder), 0) + 1,
      createdAt: current?.createdAt ?? ctx.stamp(),
    }) as LedgerAccount;
    await tx.upsertAccount(account);
    // Der Name eines Kontos kann frei gewählt sein; ins Protokoll geht nur die Kennung.
    await ctx.audit(tx, asAdvisor ? 'account:advisor' : 'account:save', null, {
      id: account.id,
      origin: account.origin,
      archived: !!account.archived,
      hasLedgerNumber: !!account.ledgerNumber,
    });
    return account;
  }

  return {
    /** Wählbare Konten in ihrer Reihenfolge, ohne entfernte. */
    listAccounts(): Promise<LedgerAccount[]> {
      return store.transaction(async (tx) =>
        (await tx.listAccounts()).filter((account) => !account.archived),
      );
    },

    /** Die Nutzerin legt ein eigenes Konto an, benennt es um oder entfernt es. */
    async saveAccount(input: AccountInput): Promise<LedgerAccount> {
      const data = parse(accountSchema, input);
      return store.transaction(async (tx) => {
        requireUnlocked(await ctx.settingsOf(tx));
        return write(tx, data, false);
      });
    },

    /** Die betreuende Stelle pflegt jedes Konto, samt Kontonummer und Hinweis. */
    async saveAdvisorAccount(input: AdvisorAccountInput): Promise<LedgerAccount> {
      const data = parse(advisorAccountSchema, input);
      return store.transaction((tx) => write(tx, data, true));
    },

    /** Legt eine Eingangsrechnung in ein Konto oder nimmt sie wieder heraus (`null`). */
    assignInboundAccount(inboundId: string, accountId: string | null): Promise<InboundInvoice> {
      return store.transaction(async (tx) => {
        const invoice = await tx.getInbound(inboundId);
        if (!invoice) throw new TaxoneError('Diesen Beleg gibt es nicht mehr.');
        if (invoice.status === 'rejected') {
          throw new TaxoneError('Ein aussortierter Beleg gehört in kein Konto.');
        }
        if (accountId) {
          const account = (await tx.listAccounts()).find((entry) => entry.id === accountId);
          if (!account || account.archived)
            throw new TaxoneError('Dieses Konto gibt es nicht mehr.');
        }
        const { accountId: _previous, ...rest } = invoice;
        const next: InboundInvoice = settleHandOver({
          ...rest,
          ...(accountId ? { accountId } : {}),
          updatedAt: ctx.stamp(),
        });
        await tx.updateInbound(next);
        await ctx.audit(tx, 'inbound:account', inboundId, { accountId });
        return next;
      });
    },

    /**
     * Die Arbeitsliste „Zuordnung": die Belege, die noch auf die Nutzerin warten,
     * nach Rechnungsdatum. Ein Beleg wartet, solange er neu ist oder in keinem
     * Konto liegt; Aussortiertes und der Betreuung Überlassenes wartet nicht.
     * Es kommt nur der obere Teil: Ist ein Beleg beantwortet, rückt der nächste nach.
     */
    getAssignmentList(input: AssignmentInput = {}): Promise<AssignmentList> {
      const limit = Number.isInteger(input.limit)
        ? Math.min(Math.max(input.limit!, LIST_PAGE), PILE_MAX)
        : LIST_PAGE;
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const accounts = (await tx.listAccounts()).filter((account) => !account.archived);
        const active = new Set(accounts.map((account) => account.id));
        const businessUnits = await tx.listBusinessUnits();
        const work = await tx.getInboundWork(input.businessUnitId);
        // Eingang ohne Rechnungsdatum: der Tag in Deutschland, nicht der UTC-Tag des Zeitstempels.
        const day = (invoice: InboundInvoice) =>
          invoice.invoiceDate ?? dayInGermany(invoice.receivedAt);
        const today = ctx.today();
        const onPile = work.invoices.filter(inboundOnPile);
        const pile = [
          ...onPile
            .filter(inboundWaiting)
            .sort((a, b) =>
              day(a) === day(b)
                ? a.receivedAt === b.receivedAt
                  ? a.id < b.id
                    ? -1
                    : 1
                  : a.receivedAt < b.receivedAt
                    ? -1
                    : 1
                : day(a) < day(b)
                  ? -1
                  : 1,
            ),
          ...onPile
            .filter((invoice) => !inboundWaiting(invoice))
            .sort((a, b) =>
              (a.dueDate ?? a.invoiceDate ?? a.receivedAt) <
              (b.dueDate ?? b.invoiceDate ?? b.receivedAt)
                ? -1
                : 1,
            ),
        ];
        const shown = pile.filter((invoice, index) => index < limit || invoice.id === input.topId);
        const related = await relatedTo(tx, shown);
        // Dieselben Warnungen wie im Beleg selbst: Den öffnet sie im Stapel nicht.
        const warningsOf = (invoice: InboundInvoice): AssignmentWarning[] =>
          checkInbound(invoice, {
            ...related,
            seller: settings.seller,
            today,
            unitCount: businessUnits.length,
            fmtDate,
            advisorLabel: settings.advisorLabel,
          })
            .filter(
              (finding) => finding.level === 'warning' && !finding.ruleId.startsWith('TX1-EIN-006'),
            )
            .map(({ ruleId, message, hint, refId }) => ({
              ruleId,
              message,
              ...(hint ? { hint } : {}),
              ...(refId ? { refId } : {}),
            }));
        const toItem = (invoice: InboundInvoice): AssignmentItem => {
          // Gezeigt wird, was zu zahlen ist; eine Gutschrift ist negativ.
          const gross = invoice.payableCents ?? invoice.grossCents;
          const suggestion = invoice.accountId
            ? null
            : suggestedAccountId(invoice, related.others, related.index);
          const foreign = inboundForeign(invoice);
          const picture = invoice.files.find((file) => ['jpeg', 'png', 'webp'].includes(file.type));
          const pdf = invoice.files.find((file) => file.type === 'pdf');
          return {
            id: invoice.id,
            status: invoice.status,
            format: invoice.format,
            docType: invoice.docType,
            supplierName: invoice.supplierName,
            invoiceNumber: invoice.invoiceNumber,
            invoiceDate: invoice.invoiceDate,
            receivedAt: invoice.receivedAt,
            grossCents: gross === null ? null : signedForDocType(invoice.docType, gross),
            ...(foreign ? { currency: invoice.currency.trim().toUpperCase() } : {}),
            ...(foreign && invoice.euroCents !== undefined
              ? { euroCents: signedForDocType(invoice.docType, inboundEuroCents(invoice) ?? 0) }
              : {}),
            businessUnitId: invoice.businessUnitId,
            accountId:
              invoice.accountId && active.has(invoice.accountId) ? invoice.accountId : null,
            fileName: invoice.files[0]?.fileName ?? '',
            ...(invoice.mail?.subject ? { mailSubject: invoice.mail.subject } : {}),
            preview: picture
              ? { fileId: picture.id, kind: 'image' }
              : pdf
                ? { fileId: pdf.id, kind: 'pdf' }
                : null,
            mailOnly: inboundMailOnly(invoice),
            ...(invoice.mail?.dropped?.length ? { dropped: invoice.mail.dropped } : {}),
            // Der Betrieb ist eine eigene Frage; hier zählt, was sich nicht antippen lässt.
            needsData: inboundMissing(invoice, 1).length > 0,
            needsUnit: businessUnits.length > 1 && !invoice.businessUnitId,
            machineRead: !!invoice.machineRead,
            reading: inboundBeingRead(invoice),
            dueDate: invoice.dueDate,
            overdue: inboundOverdue(invoice, today),
            directDebit: !!invoice.directDebit,
            debitDue: inboundDebitDue(invoice, today),
            selfBilled: !!invoice.selfBilled,
            // Eine Gutschrift an den Betrieb gehört in kein Konto für Ausgaben.
            suggestedAccountId:
              suggestion && active.has(suggestion) && !invoice.selfBilled ? suggestion : null,
            warnings: warningsOf(invoice),
          };
        };
        const suppliers: string[] = [];
        const { invoices: latest } = await tx.listInboundPage({ offset: 0, limit: LATEST });
        for (const invoice of latest) {
          const name = invoice.supplierName.trim();
          if (!name) continue;
          if (suppliers.some((known) => known.toLowerCase() === name.toLowerCase())) continue;
          suppliers.push(name);
          if (suppliers.length === 6) break;
        }
        return {
          items: shown.filter(inboundWaiting).map(toItem),
          toPay: shown.filter((invoice) => !inboundWaiting(invoice)).map(toItem),
          total: pile.length,
          limit,
          accounts,
          businessUnits,
          suppliers,
          advisorLabel: settings.advisorLabel,
          lockAccounts: settings.lockAccounts,
          today,
          handedOverCount: work.counts.handedOver,
        };
      });
    },

    /**
     * So viele Belege, wie auf dem Stapel liegen (`total` von `getAssignmentList`),
     * ohne einen zu lesen: für die Zahl am Menüpunkt, die jede Seite zeigt.
     */
    getAssignmentCount({
      businessUnitId,
    }: { businessUnitId?: string | null } = {}): Promise<number> {
      return store.transaction(
        async (tx) =>
          (await tx.listInboundPage({ state: 'pile', businessUnitId, offset: 0, limit: 0 })).total,
      );
    },

    getLedgerOverview(filter: LedgerFilter = {}): Promise<LedgerOverview> {
      return store.transaction(async (tx) => {
        const { frame, summaries, unit } = await load(tx, filter);
        // Ohne Konto ist mehr, als der Stapel fragt: Abgegebenes liegt bei der Betreuung.
        const work = await tx.getInboundWork(unit?.id);
        // Entfernte Konten erscheinen nur noch, solange im Zeitraum etwas darauf steht.
        const accounts = summaries.accounts.filter(
          (account) => !account.archived || account.count > 0 || account.openCount > 0,
        );
        const travel = summaries.travel.count > 0 ? [summaries.travel] : [];
        const unassigned =
          summaries.unassigned.count + summaries.unassigned.openCount > 0
            ? summaries.unassigned
            : null;
        const expense = [...accounts, ...travel];
        return {
          ...frame,
          income: summaries.income,
          expense,
          unassigned,
          unassignedWaiting: work.invoices.filter(
            (invoice) => inboundNeedsAccount(invoice) && !invoice.handedOver,
          ).length,
          unassignedHandedOver: work.counts.handedOverNoAccount,
          incomeCents: summaries.income.reduce((sum, account) => sum + account.paidCents, 0),
          expenseCents:
            expense.reduce((sum, account) => sum + account.paidCents, 0) +
            (unassigned?.paidCents ?? 0),
        };
      });
    },

    getLedgerAccount(
      accountId: string,
      filter: LedgerFilter = {},
    ): Promise<LedgerAccountView | null> {
      return store.transaction(async (tx) => {
        const { frame, summaries, accounts, all, settings } = await load(tx, filter);
        const account =
          accountId === UNASSIGNED_ACCOUNT
            ? summaries.unassigned
            : accountId === TRAVEL_ACCOUNT
              ? summaries.travel
              : incomeUnitOf(accountId)
                ? summaries.income.find((entry) => entry.id === accountId)
                : summaries.accounts.find((entry) => entry.id === accountId);
        if (!account) return null;
        const own = all.filter((booking) => booking.accountId === account.id);
        const newestFirst = (a: Booking, b: Booking) =>
          (a.date ?? a.documentDate ?? '') < (b.date ?? b.documentDate ?? '') ? 1 : -1;
        return {
          ...frame,
          account,
          bookings: own
            .filter((booking) => bookingInPeriod(booking, frame.period))
            .sort(newestFirst),
          open: own.filter((booking) => !booking.paid).sort(newestFirst),
          editable: account.origin === 'user' && !settings.lockAccounts,
          accounts: accounts.filter((entry) => !entry.archived),
        };
      });
    },

    /** Alle bezahlten Buchungen eines Zeitraums für die Übergabe an die Buchhaltung. */
    exportLedger(
      filter: LedgerFilter = {},
    ): Promise<{ period: LedgerPeriod; rows: LedgerExportRow[] }> {
      return store.transaction(async (tx) => {
        const { frame, summaries, all } = await load(tx, filter);
        const names = new Map(
          [...summaries.income, ...summaries.accounts, summaries.travel, summaries.unassigned].map(
            (account) => [account.id, account],
          ),
        );
        const units = new Map(frame.businessUnits.map((unit) => [unit.id, unit.name]));
        const rows = all
          .filter((booking) => bookingInPeriod(booking, frame.period))
          .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? -1 : 1))
          .map((booking) => ({
            ...booking,
            accountName: names.get(booking.accountId)?.name ?? '',
            ledgerNumber: names.get(booking.accountId)?.ledgerNumber ?? '',
            unitName: booking.businessUnitId ? (units.get(booking.businessUnitId) ?? '') : '',
          }));
        return { period: frame.period, rows };
      });
    },
  };
}
