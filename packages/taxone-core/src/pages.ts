// =============================================================================
// Listen seitenweise (Fachregel TX1-LST-001). Rechnungen, Angebote, Kunden und
// Fragen zum Kontoauszug wachsen über Jahre. Eine Ansicht bekommt deshalb nur
// die Zeilen, die sie zeigt, dazu die Zahlen, die sie zum Blättern und Filtern
// braucht. Ohne Speicherzugriff; läuft auch im Browser.
//
// Übersicht, Monatslauf, Editor und Belegseite zeigen keine Liste zum Blättern,
// brauchen aber ebenso wenig den ganzen Bestand: Sie fragen gezielt nach den
// Belegen, mit denen sie rechnen (`DocumentQuery`), und nach fertigen Zahlen.
//
// Die Auswahl trifft der Speicher (`listDocumentPage`, `listCustomerPage`,
// `findDocuments` und so weiter in ./store.ts). Was sie bedeutet, steht hier:
// `documentPage`, `customerPage`, `documentMatches`, `documentOverview`,
// `invoiceSums` und `inboundWork` sind die Vergleichsfassung für jeden Adapter
// und genügen, wo der ganze Bestand ohnehin im Speicher liegt.
// =============================================================================

import type { BankTransaction } from './bank';
import type { IsoDate, Period } from './dates';
import {
  inboundInUnit,
  inboundIsOpen,
  inboundNeedsAccount,
  inboundOnPile,
  inboundWaiting,
  type InboundAmount,
  type InboundInvoice,
} from './inbound';
import type { Cents } from './money';
import { invoiceDueCents, paidWithin, paymentsOf } from './payments';
import type { TravelStatement, Trip } from './travel';
import type { Customer, Document, DocumentKind, DocumentStatus, Totals } from './types';

/** So viele Zeilen hat eine Seite. */
export const LIST_PAGE = 50;

/** So viele Belege bringt der Stapel höchstens auf einmal mit, auch mit „Weitere zeigen". */
export const PILE_MAX = 10 * LIST_PAGE;

/** So viele Belege zeigt die Übersicht je Liste; wie viele es zusammen sind, steht dabei. */
export const OVERVIEW_ROWS = 5;

/** So viele Fragen zum Kontoauszug kommen auf einmal; beantwortet wird eine nach der anderen. */
export const BANK_PAGE = 100;

/** Wo eine Liste steht. */
export interface PageInfo {
  /** Gezeigte Seite, ab 1. */
  page: number;
  /** Zahl der Seiten, mindestens 1. */
  pages: number;
  /** Zeilen auf allen Seiten zusammen. */
  total: number;
}

/** Die gewünschte Seite, auf die vorhandenen begrenzt: Hinter der letzten kommt die letzte. */
export function pageInfo(total: number, wanted: number | undefined, size = LIST_PAGE): PageInfo {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = wanted && Number.isInteger(wanted) ? Math.min(Math.max(wanted, 1), pages) : 1;
  return { page, pages, total };
}

/** Kommt die Suche vor, groß und klein gleich? Eine leere kommt überall vor. */
const containing = (text: string) => {
  const needle = text.trim().toLocaleLowerCase('de');
  return (value: string) => value.toLocaleLowerCase('de').includes(needle);
};

// ----- Rechnungen und Angebote --------------------------------------------------

/** Die Filter über der Liste. `done`: bezahlte Rechnungen und angenommene Angebote. */
export const DOCUMENT_STATES = ['open', 'overdue', 'done', 'draft'] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

type Listed = {
  id: string;
  number: string | null;
  kind: DocumentKind;
  status: DocumentStatus;
  /** Bei einem Entwurf ohne gewähltes Datum der Tag von heute (TX1-PFL-003). */
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  updatedAt: string;
};

/** Eine offene Rechnung nach ihrer Fälligkeit. */
export const isOverdue = (
  doc: Pick<Listed, 'kind' | 'status' | 'dueDate'>,
  today: IsoDate,
): boolean =>
  doc.kind === 'invoice' && doc.status === 'open' && !!doc.dueDate && doc.dueDate < today;

/**
 * Ob ein Beleg zu einem Betrieb gehört: sobald eine seiner Positionen dazugehört.
 * Ein Entwurf ohne Positionen gehört noch zu jedem Betrieb.
 */
export function documentInUnit(
  doc: Pick<Document, 'lines'>,
  businessUnitId?: string | null,
): boolean {
  if (!businessUnitId || doc.lines.length === 0) return true;
  return doc.lines.some((line) => line.businessUnitId === businessUnitId);
}

function inState(doc: Listed, state: DocumentState, today: IsoDate): boolean {
  switch (state) {
    case 'open':
      return doc.status === 'open';
    case 'overdue':
      return isOverdue(doc, today);
    case 'done':
      return doc.status === 'paid' || doc.status === 'accepted';
    case 'draft':
      return doc.status === 'draft';
  }
}

export interface DocumentSelection {
  /** Rechnungen samt Stornobelegen oder Angebote. */
  kinds: readonly DocumentKind[];
  /** Heute; danach richten sich „überfällig" und das Jahr eines Entwurfs ohne gewähltes Datum. */
  today: IsoDate;
  state?: DocumentState;
  /** Kalenderjahr des Belegdatums. */
  year?: number;
  /**
   * Teil des Kundennamens oder der Belegnummer; groß und klein gleich. Ein
   * Entwurf ohne Abschrift des Kunden heißt wie der Kunde heute.
   */
  text?: string;
  offset: number;
  limit: number;
}

export interface DocumentSlice<T> {
  /** Die zuletzt geänderten zuerst; zur selben Zeit nach Kennung. */
  documents: T[];
  /** Im gewählten Jahr: alle und je Filter. */
  counts: Record<'all' | DocumentState, number>;
  /** Jahre, zu denen es (zur Suche) Belege gibt, das neueste zuerst; unabhängig von Jahr und Filter. */
  years: number[];
}

/** Die zuletzt geänderten zuerst; zur selben Zeit nach Kennung. */
const newestFirst = (a: Listed, b: Listed) =>
  a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1;

/** Ein Ausschnitt aus der ganzen Liste. `nameOf`: der Kunde eines Belegs, für die Suche. */
export function documentPage<T extends Listed>(
  all: readonly T[],
  { kinds, today, state, year, text = '', offset, limit }: DocumentSelection,
  nameOf: (doc: T) => string,
): DocumentSlice<T> {
  const yearOf = (doc: T) => Number(doc.issueDate.slice(0, 4));
  const has = containing(text);
  const ours = all.filter(
    (doc) => kinds.includes(doc.kind) && (has(nameOf(doc)) || has(doc.number ?? '')),
  );
  const inYear = year === undefined ? ours : ours.filter((doc) => yearOf(doc) === year);
  const count = (wanted: DocumentState) =>
    inYear.filter((doc) => inState(doc, wanted, today)).length;
  return {
    documents: inYear
      .filter((doc) => !state || inState(doc, state, today))
      .sort(newestFirst)
      .slice(offset, offset + limit),
    counts: {
      all: inYear.length,
      open: count('open'),
      overdue: count('overdue'),
      done: count('done'),
      draft: count('draft'),
    },
    years: [...new Set(ours.map(yearOf))].sort((a, b) => b - a),
  };
}

// ----- Gezielte Fragen nach Belegen -----------------------------------------------

/**
 * Welche Belege gesucht sind (`findDocuments` in ./store.ts). Bis auf `ids`,
 * `issued` und `unsent` geht es immer um Rechnungen, gleich in welchem Stand.
 */
export type DocumentQuery =
  | { by: 'ids'; ids: readonly string[] }
  /** Angefangene Rechnungen. */
  | { by: 'drafts' }
  /** Zu diesen Projekten (`projectId`), für die Stunden eines Kontingents (TX1-PRJ-002). */
  | { by: 'projects'; projectIds: readonly string[] }
  | { by: 'customer'; customerId: string }
  /** Je Kunde und Projekt die `each` zuletzt geänderten; zur selben Zeit nach Kennung. */
  | { by: 'latest'; customerIds: readonly string[]; each: number }
  /** Offen, oder in einem der Zeiträume ganz oder teilweise bezahlt (`paidWithin`). */
  | { by: 'payable'; periods: readonly Period[] }
  /** Neuschriften dieser Rechnungen (`replacesDocumentId`, TX1-STO-001). */
  | { by: 'rewrites'; ids: readonly string[] }
  /** Deren Geld einer dieser Rechnungen zugeordnet ist (`paymentToDocumentId`, TX1-STO-001). */
  | { by: 'paymentTo'; ids: readonly string[] }
  /** Storniert und bezahlt, ohne Vermerk, was mit dem Geld ist (TX1-STO-001). */
  | { by: 'moneyOpen' }
  /** Mit Nummer und einem Belegdatum in diesem Zeitraum, beide Tage eingeschlossen; jede Art. */
  | { by: 'issued'; from: IsoDate; to: IsoDate }
  /**
   * Seit diesem Belegdatum ausgestellt und nicht verschickt: offene und bezahlte
   * Rechnungen, dazu Stornobelege.
   */
  | { by: 'unsent'; since: IsoDate };

/** Trifft die Frage auf den Beleg zu? `all`: der ganze Bestand. */
export function documentMatches(
  query: DocumentQuery,
  all: readonly Document[],
): (doc: Document) => boolean {
  const invoice = (test: (doc: Document) => boolean) => (doc: Document) =>
    doc.kind === 'invoice' && test(doc);
  const within = (ids: readonly string[]) => {
    const wanted = new Set(ids);
    return (id: string | null | undefined) => !!id && wanted.has(id);
  };
  switch (query.by) {
    case 'ids': {
      const wanted = within(query.ids);
      return (doc) => wanted(doc.id);
    }
    case 'drafts':
      return invoice((doc) => doc.status === 'draft');
    case 'projects': {
      const wanted = within(query.projectIds);
      return invoice((doc) => wanted(doc.projectId));
    }
    case 'customer':
      return invoice((doc) => doc.customerId === query.customerId);
    case 'latest': {
      const wanted = within(query.customerIds);
      const places = new Map<string, number>();
      const found = new Set<string>();
      for (const doc of all
        .filter(({ kind, customerId }) => kind === 'invoice' && wanted(customerId))
        .sort(newestFirst)) {
        const key = JSON.stringify([doc.customerId, doc.projectId ?? null]);
        const place = (places.get(key) ?? 0) + 1;
        places.set(key, place);
        if (place <= query.each) found.add(doc.id);
      }
      return (doc) => found.has(doc.id);
    }
    case 'payable':
      return invoice(
        (doc) => doc.status === 'open' || (doc.status === 'paid' && paidWithin(doc, query.periods)),
      );
    case 'rewrites': {
      const wanted = within(query.ids);
      return invoice((doc) => wanted(doc.replacesDocumentId));
    }
    case 'paymentTo': {
      const wanted = within(query.ids);
      return invoice((doc) => wanted(doc.paymentToDocumentId));
    }
    case 'moneyOpen':
      return invoice(
        (doc) =>
          doc.status === 'cancelled' && !!doc.paidAt && !doc.refundedAt && !doc.paymentToDocumentId,
      );
    case 'issued':
      return ({ number, issueDate }) =>
        !!number && issueDate >= query.from && issueDate <= query.to;
    case 'unsent':
      return (doc) =>
        !!doc.number &&
        !doc.sentAt &&
        doc.issueDate >= query.since &&
        (doc.kind === 'invoice'
          ? doc.status === 'open' || doc.status === 'paid'
          : doc.kind === 'cancellation' && doc.status === 'final');
  }
}

// ----- Zahlbare Belege zu einer Buchung ------------------------------------------------

/**
 * Woran eine Buchung vom Konto eine zahlbare Rechnung erkennt, ohne Positionen und
 * Parteien (`listPayableInvoices` in ./store.ts, TX1-BNK-001). Welche davon sie
 * meinen kann, entscheidet der Fachkern; nur diese liest er dann ganz.
 */
export type PayableInvoice = Pick<Document, 'id' | 'number'> &
  Pick<Partial<Document>, 'replacesDocumentId' | 'partPayments'> & {
    totals?: Pick<Totals, 'grossCents'>;
  };

/** Dasselbe zu einem zahlbaren Eingang (`listPayableInbound`). */
export type PayableInbound = Pick<
  InboundInvoice,
  'id' | 'invoiceNumber' | 'iban' | 'partPayments'
> &
  InboundAmount;

export const payableInvoice = (doc: Document): PayableInvoice => ({
  id: doc.id,
  number: doc.number,
  ...(doc.replacesDocumentId ? { replacesDocumentId: doc.replacesDocumentId } : {}),
  ...(doc.partPayments ? { partPayments: doc.partPayments } : {}),
  ...(doc.totals ? { totals: { grossCents: doc.totals.grossCents } } : {}),
});

export const payableInbound = (invoice: InboundInvoice): PayableInbound => ({
  id: invoice.id,
  invoiceNumber: invoice.invoiceNumber,
  currency: invoice.currency,
  grossCents: invoice.grossCents,
  ...(invoice.payableCents === undefined ? {} : { payableCents: invoice.payableCents }),
  ...(invoice.euroCents === undefined ? {} : { euroCents: invoice.euroCents }),
  ...(invoice.iban ? { iban: invoice.iban } : {}),
  ...(invoice.partPayments ? { partPayments: invoice.partPayments } : {}),
});

// ----- Zahlen der Übersicht ---------------------------------------------------------

export interface OverviewSelection {
  /** Heute; danach richtet sich, was überfällig ist. */
  today: IsoDate;
  /** Nur Belege dieses Betriebs (`documentInUnit`). */
  businessUnitId?: string;
  /** So viele Belege je Liste. */
  limit: number;
}

/** Der Anfang jeder Liste der Übersicht und wie viele es zusammen sind. */
export interface DocumentOverview {
  /** Offene Rechnungen, die zuerst fälligen zuerst, ohne Fälligkeit zuletzt; am selben Tag nach Kennung. */
  openInvoices: Document[];
  /** Offene Angebote, sortiert wie in `documentPage`. */
  openOffers: Document[];
  /** Angefangene Rechnungen und Angebote, sortiert wie in `documentPage`. */
  drafts: Document[];
  /** Der Entwurf, der am längsten liegt, auch wenn er in `drafts` nicht mehr vorkommt. */
  oldestDraft: Document | null;
  counts: {
    openInvoices: number;
    overdueInvoices: number;
    openOffers: number;
    drafts: number;
    /** Rechnungen mit Nummer, auch stornierte. */
    issuedInvoices: number;
  };
}

/** Ohne Fälligkeit ganz ans Ende. */
const dueFirst = (a: Listed, b: Listed) => {
  const [x, y] = [a.dueDate ?? '9999-99-99', b.dueDate ?? '9999-99-99'];
  return x === y ? (a.id < b.id ? -1 : 1) : x < y ? -1 : 1;
};

export function documentOverview(
  all: readonly Document[],
  { today, businessUnitId, limit }: OverviewSelection,
): DocumentOverview {
  const ours = all.filter((doc) => documentInUnit(doc, businessUnitId));
  const openInvoices = ours
    .filter((doc) => doc.kind === 'invoice' && doc.status === 'open')
    .sort(dueFirst);
  const openOffers = ours
    .filter((doc) => doc.kind === 'offer' && doc.status === 'open')
    .sort(newestFirst);
  const drafts = ours.filter((doc) => doc.status === 'draft').sort(newestFirst);
  return {
    openInvoices: openInvoices.slice(0, limit),
    openOffers: openOffers.slice(0, limit),
    drafts: drafts.slice(0, limit),
    oldestDraft: drafts.at(-1) ?? null,
    counts: {
      openInvoices: openInvoices.length,
      overdueInvoices: openInvoices.filter((doc) => isOverdue(doc, today)).length,
      openOffers: openOffers.length,
      drafts: drafts.length,
      issuedInvoices: ours.filter((doc) => doc.kind === 'invoice' && !!doc.number).length,
    },
  };
}

export interface InvoiceSumSelection {
  /** Zahlungen in diesem Zeitraum, beide Tage eingeschlossen. */
  paidFrom: IsoDate;
  paidTo: IsoDate;
  /** Nur Rechnungen dieses Betriebs (`documentInUnit`). */
  businessUnitId?: string;
}

/**
 * Summen über offene und bezahlte Rechnungen, wie die Konten sie buchen
 * (TX1-KTO-001). Trägt eine auch Positionen eines anderen Betriebs als des
 * gewählten, zählt sie hier nicht mit und kommt in `mixed` mit: Den Anteil des
 * Betriebs rechnet der Fachkern.
 */
export interface InvoiceSums {
  /** Was an offenen Rechnungen noch offen ist, ohne die Teilzahlungen; gleich aus welchem Jahr. */
  openCents: Cents;
  /**
   * Das Geld, das im Zeitraum kam (`paymentsOf` in ./payments.ts): jede
   * Teilzahlung an ihrem Tag, auch die einer noch offenen oder erst später ganz
   * bezahlten Rechnung; die letzte Zahlung am Tag `paidAt`, ohne das Skonto.
   */
  paidCents: Cents;
  /**
   * Rechnungen mehrerer Betriebe, die offen sind oder zu denen im Zeitraum Geld
   * kam, in der Reihenfolge von `listDocuments`; ohne `businessUnitId` keine.
   */
  mixed: Document[];
}

export function invoiceSums(
  all: readonly Document[],
  { paidFrom, paidTo, businessUnitId }: InvoiceSumSelection,
): InvoiceSums {
  const sums: InvoiceSums = { openCents: 0, paidCents: 0, mixed: [] };
  for (const doc of all) {
    if (doc.kind !== 'invoice' || !documentInUnit(doc, businessUnitId)) continue;
    const open = doc.status === 'open';
    if (!open && doc.status !== 'paid') continue;
    const paid = paymentsOf(doc).filter(({ date }) => date >= paidFrom && date <= paidTo);
    if (!open && paid.length === 0) continue;
    if (businessUnitId && doc.lines.some((line) => line.businessUnitId !== businessUnitId)) {
      sums.mixed.push(doc);
      continue;
    }
    if (open) sums.openCents += invoiceDueCents(doc);
    sums.paidCents += paid.reduce((sum, { cents }) => sum + cents, 0);
  }
  return sums;
}

// ----- Eingang --------------------------------------------------------------------

/** Was am Eingang noch jemanden braucht; Erledigtes kommt nur in den Zahlen vor. */
export interface InboundWork {
  /**
   * Neu oder zu bezahlen (`inboundIsOpen`) oder ohne Konto und nicht abgegeben
   * (`inboundWaiting`), in der Reihenfolge von `listInbound`.
   */
  invoices: InboundInvoice[];
  /**
   * Alles außer Aussortiertem; davon in einem Konto, davon bei der betreuenden
   * Stelle, und davon wiederum ohne das Konto, das der Beleg braucht (`inboundNeedsAccount`).
   */
  counts: { all: number; withAccount: number; handedOver: number; handedOverNoAccount: number };
}

export function inboundWork(
  all: readonly InboundInvoice[],
  businessUnitId?: string | null,
): InboundWork {
  const kept = all.filter(
    (invoice) => invoice.status !== 'rejected' && inboundInUnit(invoice, businessUnitId),
  );
  return {
    invoices: kept.filter((invoice) => inboundIsOpen(invoice) || inboundWaiting(invoice)),
    counts: {
      all: kept.length,
      withAccount: kept.filter((invoice) => invoice.accountId).length,
      handedOver: kept.filter((invoice) => invoice.handedOver).length,
      handedOverNoAccount: kept.filter(
        (invoice) => invoice.handedOver && inboundNeedsAccount(invoice),
      ).length,
    },
  };
}

/**
 * Die Reiter der Belege. `handedOver`: bei der betreuenden Stelle, gleich in
 * welchem Stand. `pile`: was auf dem Stapel liegt (`inboundOnPile`).
 */
export const INBOUND_STATES = ['open', 'paid', 'rejected', 'handedOver', 'pile'] as const;
export type InboundState = (typeof INBOUND_STATES)[number];

function inboundInState(invoice: InboundInvoice, state: InboundState): boolean {
  switch (state) {
    case 'open':
      return inboundIsOpen(invoice);
    case 'paid':
    case 'rejected':
      return invoice.status === state;
    case 'handedOver':
      return !!invoice.handedOver && invoice.status !== 'rejected';
    case 'pile':
      return inboundOnPile(invoice);
  }
}

export interface InboundSelection {
  /** Ohne Angabe alles außer Aussortiertem. */
  state?: InboundState;
  /** Teil des Lieferantennamens; groß und klein gleich. */
  text?: string;
  /** Nur Eingänge dieses Betriebs und die ohne Betrieb (`inboundInUnit`). */
  businessUnitId?: string | null;
  offset: number;
  limit: number;
}

export interface InboundSlice {
  /** Die zuletzt eingegangenen zuerst; zur selben Zeit nach Kennung. */
  invoices: InboundInvoice[];
  /** So viele sind es auf allen Seiten zusammen. */
  total: number;
}

/** Ein Ausschnitt aus allen Eingängen. */
export function inboundPage(
  all: readonly InboundInvoice[],
  { state, text = '', businessUnitId, offset, limit }: InboundSelection,
): InboundSlice {
  const has = containing(text);
  const found = all.filter(
    (invoice) =>
      (state ? inboundInState(invoice, state) : invoice.status !== 'rejected') &&
      inboundInUnit(invoice, businessUnitId) &&
      has(invoice.supplierName),
  );
  return {
    invoices: found
      .sort((a, b) =>
        a.receivedAt === b.receivedAt
          ? a.id < b.id
            ? -1
            : 1
          : a.receivedAt < b.receivedAt
            ? 1
            : -1,
      )
      .slice(offset, offset + limit),
    total: found.length,
  };
}

// ----- Konten -------------------------------------------------------------------

/**
 * Der früheste Tag, an dem Geld floss oder Fahrten abgerechnet wurden: So weit
 * zurück reichen die Zeiträume der Konten (TX1-KTO-001). Gezählt wird, was die
 * Konten buchen: jede Zahlung an offenen und bezahlten Rechnungen und an Belegen,
 * außer aussortierten und Gutschriften an den Betrieb. `null`: noch nichts.
 */
export function firstPaymentDay(
  all: {
    documents: readonly Document[];
    inbound: readonly InboundInvoice[];
    statements: readonly TravelStatement[];
  },
  businessUnitId?: string | null,
): IsoDate | null {
  const days = [
    ...all.documents
      .filter(
        (doc) =>
          doc.kind === 'invoice' &&
          (doc.status === 'open' || doc.status === 'paid') &&
          documentInUnit(doc, businessUnitId),
      )
      .flatMap(paymentDays),
    ...all.inbound
      .filter(
        (invoice) =>
          invoice.status !== 'rejected' &&
          !invoice.selfBilled &&
          inboundInUnit(invoice, businessUnitId),
      )
      .flatMap(paymentDays),
    ...travelStatementsOf(all.statements, businessUnitId).map(({ issueDate }) => issueDate),
  ];
  return days.reduce<IsoDate | null>((first, day) => (!first || day < first ? day : first), null);
}

/** Die Tage der Teilzahlungen und, wenn bezahlt ist, der letzten Zahlung. */
const paymentDays = ({
  status,
  paidAt,
  partPayments = [],
}: Pick<Document | InboundInvoice, 'status' | 'paidAt' | 'partPayments'>): IsoDate[] => [
  ...partPayments.map(({ date }) => date),
  ...(status === 'paid' && paidAt ? [paidAt] : []),
];

// ----- Fahrten ------------------------------------------------------------------

export interface TravelSelection {
  /** Nur Fahrten dieses Betriebs; eine Abrechnung zählt, wenn sie eine davon enthält. */
  businessUnitId?: string | null;
  offset: number;
  limit: number;
}

export interface TripSlice {
  /** Neueste zuerst; am selben Tag die zuletzt eingetragene, zur selben Zeit nach Kennung. */
  trips: Trip[];
  /** So viele sind es auf allen Seiten zusammen. */
  total: number;
}

export interface TravelStatementSlice {
  /** Höchste Nummer zuerst. */
  statements: TravelStatement[];
  total: number;
}

const tripFirst = (a: Trip, b: Trip) =>
  a.date !== b.date
    ? a.date < b.date
      ? 1
      : -1
    : a.createdAt !== b.createdAt
      ? a.createdAt < b.createdAt
        ? 1
        : -1
      : a.id < b.id
        ? -1
        : 1;

export function tripPage(
  all: readonly Trip[],
  { businessUnitId, offset, limit }: TravelSelection,
): TripSlice {
  const found = all.filter((trip) => !businessUnitId || trip.businessUnitId === businessUnitId);
  return { trips: found.sort(tripFirst).slice(offset, offset + limit), total: found.length };
}

/** Die Abrechnungen, die eine Fahrt dieses Betriebs enthalten. */
const travelStatementsOf = (all: readonly TravelStatement[], businessUnitId?: string | null) =>
  all.filter(
    ({ groups }) =>
      !businessUnitId || groups.some((group) => group.businessUnitId === businessUnitId),
  );

export function travelStatementPage(
  all: readonly TravelStatement[],
  { businessUnitId, offset, limit }: TravelSelection,
): TravelStatementSlice {
  const found = travelStatementsOf(all, businessUnitId);
  return {
    statements: found.sort((a, b) => (a.number < b.number ? 1 : -1)).slice(offset, offset + limit),
    total: found.length,
  };
}

/** Welche Abrechnungen gesucht sind (`findTravelStatements` in ./store.ts). */
export type TravelStatementQuery =
  | { by: 'ids'; ids: readonly string[] }
  /** Abgerechnet in diesem Zeitraum (`issueDate`), beide Tage eingeschlossen. */
  | { by: 'issued'; from: IsoDate; to: IsoDate };

export function travelStatementMatches(
  query: TravelStatementQuery,
): (statement: TravelStatement) => boolean {
  if (query.by === 'issued')
    return ({ issueDate }) => issueDate >= query.from && issueDate <= query.to;
  const wanted = new Set(query.ids);
  return ({ id }) => wanted.has(id);
}

// ----- Kunden -------------------------------------------------------------------

export interface CustomerSelection {
  /** Teil von Name, Ansprechperson, Projekt, Ort oder Kundennummer; groß und klein gleich. */
  text?: string;
  offset: number;
  limit: number;
}

export interface CustomerSlice {
  /** Nach Namen, deutsch sortiert wie `listCustomers`. */
  customers: Customer[];
  /** So viele passen zur Suche. */
  total: number;
  /** So viele gibt es ohne Suche. */
  all: number;
}

/** Ein Ausschnitt aus allen Kunden, ohne die stillgelegten. `sorted`: schon nach Namen sortiert. */
export function customerPage(
  sorted: readonly Customer[],
  { text = '', offset, limit }: CustomerSelection,
): CustomerSlice {
  const active = sorted.filter((customer) => !customer.archived);
  const has = containing(text);
  const found = active.filter(({ name, contactName = '', city, number, projects = [] }) =>
    [`${name} ${city} ${number}`, contactName, ...projects.map(({ label }) => label)].some(has),
  );
  return {
    customers: found.slice(offset, offset + limit),
    total: found.length,
    all: active.length,
  };
}

// ----- Kontoauszug --------------------------------------------------------------

/** Was der Kontoauszug über alle Buchungen sagt, und die zuletzt erledigten. */
export interface BankSummary {
  /** Alle Buchungen und die erledigten darunter. */
  total: number;
  resolved: number;
  /** Zeitpunkt der letzten Übernahme und jüngster Buchungstag. */
  lastImportAt: string | null;
  latestBookingDate: IsoDate | null;
  /** Die neueste Antwort zuerst; zur selben Zeit die jüngere Buchung, dann nach Kennung absteigend. */
  recent: BankTransaction[];
}

export function bankSummary(all: readonly BankTransaction[], limit: number): BankSummary {
  const latest = (values: readonly string[]) =>
    values.reduce<string | null>((max, value) => (max && max > value ? max : value), null);
  const resolved = all.filter((entry) => entry.resolution);
  const order = (entry: BankTransaction) => [entry.resolution!.at, entry.bookingDate, entry.id];
  return {
    total: all.length,
    resolved: resolved.length,
    lastImportAt: latest(all.map((entry) => entry.importedAt)),
    latestBookingDate: latest(all.map((entry) => entry.bookingDate)),
    recent: resolved
      .sort((a, b) => {
        const [mine, other] = [order(a), order(b)];
        const at = mine.findIndex((value, index) => value !== other[index]);
        return at < 0 ? 0 : mine[at]! < other[at]! ? 1 : -1;
      })
      .slice(0, limit),
  };
}
