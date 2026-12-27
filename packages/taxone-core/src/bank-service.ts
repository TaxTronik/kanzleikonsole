// Anwendungsfälle zum Kontoauszug (./bank.ts). Teil des Service aus ./service.ts.
//
// Der Ablauf: Auszug hineinwerfen, taxone liest die Buchungen und ordnet zu, was
// eindeutig ist. Zum Rest stellt es je Buchung eine Frage. Eindeutig heißt:
// gleicher Betrag und dazu die Rechnungsnummer im Verwendungszweck oder die
// Bankverbindung des Belegs. Ein passender Name allein reicht nur für einen
// Vorschlag, den die Nutzerin bestätigt. Ist die Zahlung kleiner als der offene
// Betrag, schlägt taxone sie als Teilzahlung vor, bei einem kleinen Unterschied
// auch als bezahlt mit Skonto; von selbst ordnet es sie nie zu.
//
// Vermerkt wird die Zahlung über dieselben Wege wie von Hand (`markPaid`,
// `markInboundPaid`), mit dem Tag der Buchung. Ins Protokoll gehen nur
// Kennungen, keine Namen, Beträge oder Verwendungszwecke.

import { z } from 'zod';
import {
  ibanKey,
  inspectBankStatement,
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_LINES,
  nameWords,
  numberIndex,
  purposeKey,
  type BankLine,
  type BankResolution,
  type BankStatementRead,
  type BankStatementRefusal,
  type BankTransaction,
  type PurposeKey,
} from './bank';
import { fingerprintBase, sortArrivals } from './bank-duplicates';
import { rewriteFamily, unclaimedPaymentOf } from './checks';
import {
  addDays,
  fmtDate,
  inPeriods,
  isIsoDate,
  isPlausibleDate,
  type IsoDate,
  type Period,
} from './dates';
import { TaxoneError } from './errors';
import { canonicalJson, sha256Hex } from './hash';
import {
  fmtInboundAmount,
  inboundDueCents,
  inboundEuroCents,
  inboundIsOpen,
  inboundMissing,
  type InboundInvoice,
} from './inbound';
import { fmtEUR, type Cents } from './money';
import {
  invoiceDueCents,
  partPaidCents,
  receivedCents,
  withTaken,
  withoutTaken,
  type PartPayment,
  type ReceivedMoney,
} from './payments';
import type { BankSummary } from './pages';
import type { AdvisorQuestion } from './questions';
import { moneyFamilies } from './reads';
import type { AuditDraft, PaidMark, Store, StoreTx } from './store';
import type { Document, Settings } from './types';
import { newId, parse } from './util';

/** Eine Zahlung kann ein paar Tage vor dem Rechnungsdatum liegen (Vorkasse, Kartenzahlung). */
const EARLY_DAYS = 3;
/** So weit dürfen ein von Hand vermerkter Zahlungstag und der Tag der Buchung auseinanderliegen. */
const NEAR_DAYS = 10;
/** So lange vor einem von Hand vermerkten Zahlungstag kann eine Teilzahlung liegen. */
const PART_DAYS = 90;
/** Bis zu diesem Anteil des Rechnungsbetrags kann ein fehlender Rest Skonto sein. */
const MAX_DISCOUNT = 0.05;
/** So viele Rechnungen oder Belege stehen in einer Frage zur Wahl; nach „Keine davon" die nächsten. */
const MAX_CHOICES = 10;
/**
 * So viele Zuordnungen mit weiteren Schritten (Rest nach Teilzahlungen, übernommene
 * Raten, abgegebene Belege) macht ein Abgleich; den Rest macht der nächste.
 */
const MAX_SINGLE_STEPS = 100;
/** Die Antwort „mit Skonto bezahlt" ist eine eigene: die Kennung des Belegs mit dieser Endung. */
const DISCOUNT_SUFFIX = ':skonto';
const DONE_SHOWN = 30;

// ----- Was die Oberfläche bekommt ------------------------------------------------

export interface BankCandidate {
  /** `booking`: eine Buchung aus einem anderen Auszug (`BankQuestion.duplicate`). */
  kind: 'invoice' | 'inbound' | 'booking';
  /** Womit `link` antwortet: die Kennung des Belegs, bei Skonto mit einer Endung. */
  id: string;
  title: string;
  sub: string;
  amountCents: Cents;
  /** Die Buchung bezahlt nur einen Teil; was danach offen ist, steht in `sub`. */
  part?: true;
  /** Die Buchung bezahlt den Beleg, um so viel Skonto weniger. */
  discountCents?: Cents;
}

export interface BankQuestion {
  id: string;
  bookingDate: IsoDate;
  /** Mit Vorzeichen: positiv ist ein Geldeingang. */
  amountCents: Cents;
  counterparty: string;
  purpose: string;
  /**
   * confirm: taxone hat einen Vorschlag. choose: mehrere kommen infrage.
   * missing: Es gibt nichts Passendes.
   */
  kind: 'confirm' | 'choose' | 'missing';
  /** Bei `choose` zu höchstens `MAX_CHOICES` Belegen; gibt es mehr, sagt es `note`. */
  candidates: BankCandidate[];
  /**
   * Ein Hinweis, etwa wenn die Rechnungsnummer genannt ist, der Betrag aber nicht
   * passt, oder wenn mehr infrage kommt, als zur Wahl steht.
   */
  note?: string;
  /**
   * Belege, die die Nutzerin zu dieser Buchung abgelehnt oder von ihr gelöst hat
   * und die noch passen: eine zweitrangige Antwort „Doch: …" (`link` mit ihrer
   * Kennung), höchstens zu den `MAX_CHOICES` zuletzt abgelehnten. Von selbst ordnet
   * taxone sie nicht wieder zu. Fehlt, wenn es keine gibt.
   */
  declined?: BankCandidate[];
  /**
   * Die Bank hat hiermit eine frühere Buchung zurückgebucht (CAMT: RvslInd).
   * Einen Beleg gibt es dazu nicht; die passende Antwort ist `reversed`.
   */
  reversal?: true;
  /**
   * Diese Buchung hat die Bank an dem Tag zurückgebucht; die Rückbuchung ist
   * ebenfalls eine Frage. Die passende Antwort ist `reversed`.
   */
  reversedOn?: IsoDate;
  /**
   * Vielleicht dieselbe Buchung wie eine aus einem anderen Auszug, die als
   * einziger Vorschlag dabeisteht (`kind: 'confirm'`, Kandidat `booking`). Ja
   * (`link` mit ihrer Kennung): Sie zählt nur einmal. Nein (`decline`): Es sind
   * zwei Buchungen, und taxone ordnet diese wie jede andere zu.
   */
  duplicate?: true;
}

/** Zu dieser Buchung liegt ein Beleg auf dem Stapel, zu dem noch Antworten fehlen. */
export interface BankPending {
  id: string;
  bookingDate: IsoDate;
  amountCents: Cents;
  counterparty: string;
  inboundId: string;
  title: string;
}

export interface BankDone {
  id: string;
  bookingDate: IsoDate;
  amountCents: Cents;
  counterparty: string;
  kind: BankResolution['kind'];
  /** Wozu die Buchung gehört, in Worten. */
  label: string;
  /** taxone hat selbst zugeordnet. */
  auto: boolean;
  /** Womit `link` dieselbe Antwort nach dem Lösen wiederholt: Rechnung, Beleg oder doppelte Buchung. */
  refId?: string;
}

export interface BankList {
  /** Die älteste Buchung zuerst. */
  questions: BankQuestion[];
  pending: BankPending[];
  /** Die zuletzt erledigten Buchungen, die neueste zuerst. */
  done: BankDone[];
  doneCount: number;
  total: number;
  lastImportAt: string | null;
  /**
   * Der jüngste Buchungstag, den taxone kennt, über alle Konten. Für den
   * Zeitraum eines Abrufs bei der Bank taugt er nicht: Eine Buchung kennt ihr
   * Konto nicht. Dafür gilt `bankFetchStart` mit dem letzten Abruf des Kontos.
   */
  latestBookingDate: IsoDate | null;
  advisorLabel: string;
}

export interface BankImport {
  /** `fetch`: Die Host-Anwendung hat die Buchungen selbst bei der Bank abgerufen. */
  format: 'csv' | 'camt' | 'fetch';
  /** Buchungen im Auszug. */
  lines: number;
  /** Davon neu. */
  added: number;
  /** Davon schon bekannt. */
  known: number;
  /**
   * Von den neuen vielleicht doppelt: Zu jeder steht eine Frage (`duplicate`).
   * Fehlt, wenn es keine gibt.
   */
  suspected?: number;
  /** Nicht übernommen: unlesbar, fremde Währung, nur vorgemerkt. */
  skipped: number;
  /** Von selbst zugeordnet. */
  matched: number;
  /** Offene Fragen danach. */
  questions: number;
}

/**
 * Ein Kontoauszug, den taxone erkennt, aber nicht übernimmt. Die Datei ist kein
 * Beleg; `refused` ist der Satz für die Nutzerin, `reason` der Grund für die
 * Host-Anwendung.
 */
export interface BankRefusal {
  refused: string;
  reason: BankStatementRefusal['refused'];
}

/** „5000" als „5.000". */
const thousands = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Was taxone sagt, wenn es einen Auszug nicht übernimmt. */
export function bankRefusalText(reason: BankStatementRefusal['refused']): string {
  switch (reason) {
    case 'lines':
      return `Der Kontoauszug hat mehr als ${thousands(MAX_STATEMENT_LINES)} Buchungen. Bitte laden Sie einen kürzeren Zeitraum herunter.`;
    case 'bytes':
      return `Der Kontoauszug ist größer als ${MAX_STATEMENT_BYTES / (1024 * 1024)} MB. Bitte laden Sie einen kürzeren Zeitraum herunter.`;
    case 'unreadable':
      return 'Der Kontoauszug lässt sich nicht lesen. Bitte laden Sie ihn im Online-Banking noch einmal herunter.';
    case 'format':
      return 'Der Aufbau dieser Umsatzliste ist noch nicht bekannt. Bitte laden Sie die Umsätze im Online-Banking als CAMT-Datei herunter.';
  }
}

// ----- Abruf bei der Bank (TX1-BNK-002) -------------------------------------------

/** So weit zurück fragt ein Abruf höchstens: Für ältere Umsätze verlangen Banken oft eine eigene Freigabe. */
export const BANK_FETCH_MAX_DAYS = 89;
/** So weit zurück fragt der erste Abruf eines Kontos. */
export const BANK_FETCH_FIRST_DAYS = 60;
/** Überschneidung mit dem letzten Abruf desselben Kontos: Nachträglich gebuchte Umsätze gehen so nicht verloren. */
export const BANK_FETCH_OVERLAP_DAYS = 10;

/**
 * Ab welchem Tag ein Abruf bei der Bank fragt, je Konto: zehn Tage vor dem
 * letzten erfolgreichen Abruf dieses Kontos, beim ersten Mal 60 Tage zurück,
 * nie weiter als 89 Tage. `lastFetched` ist der Tag des letzten Abrufs, nicht
 * die jüngste Buchung: Ein Konto ohne neue Buchungen bleibt sonst stehen, und
 * die Buchungen eines anderen Kontos verschieben den Zeitraum.
 */
export function bankFetchStart(today: IsoDate, lastFetched?: string | null): IsoDate {
  const earliest = addDays(today, -BANK_FETCH_MAX_DAYS);
  const wanted = isIsoDate(lastFetched)
    ? addDays(lastFetched < today ? lastFetched : today, -BANK_FETCH_OVERLAP_DAYS)
    : addDays(today, -BANK_FETCH_FIRST_DAYS);
  return wanted < earliest ? earliest : wanted;
}

const isoDate = z.string().refine(isIsoDate, 'Bitte ein gültiges Datum angeben.');

/** Buchungen von außerhalb des Kerns: Hier wird geprüft, was bei einer Datei der Leser prüft. */
const linesSchema = z.object({
  lines: z
    .array(
      z.object({
        bookingDate: isoDate,
        valueDate: isoDate.optional(),
        amountCents: z
          .number()
          .int()
          .refine((value) => value !== 0 && Number.isSafeInteger(value), 'Der Betrag fehlt.'),
        counterparty: z.string().max(200),
        counterpartyIban: z.string().max(42).optional(),
        purpose: z.string().max(1000),
        /** Das eigene Konto: Gleiche Buchungen zweier Konten sind zwei Buchungen. */
        accountIban: z.string().max(42).optional(),
        /** Die Kennung der Bank, wenn sie eine nennt. */
        bankRef: z.string().max(140).optional(),
      }),
    )
    .max(MAX_STATEMENT_LINES, 'Das sind zu viele Buchungen auf einmal.'),
});
export type BankLinesInput = z.input<typeof linesSchema>;

/** Ein Wertstellungstag mit unmöglichem Jahr („9999-12-31") ist ein Platzhalter der Bank und entfällt. */
function withRealValueDate(line: BankLine): BankLine {
  if (!line.valueDate || isPlausibleDate(line.valueDate)) return line;
  const { valueDate: _placeholder, ...rest } = line;
  return rest;
}

const answerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('link'), refId: z.string().min(1).max(80) }),
  /** Der Vorschlag passt nicht. */
  z.object({ type: z.literal('decline') }),
  /** Gehört nicht zum Betrieb. */
  z.object({ type: z.literal('private') }),
  /** Die betreuende Stelle fragen. */
  z.object({ type: z.literal('advisor') }),
  /** Die Bank hat zurückgebucht: erledigt die Rückbuchung und die Buchung dazu. */
  z.object({ type: z.literal('reversed') }),
]);
export type BankAnswer = z.input<typeof answerSchema>;

// ----- Beurteilen ----------------------------------------------------------------

interface Candidate extends BankCandidate {
  kind: 'invoice' | 'inbound';
  /** Der Beleg; bei Skonto ist `id` eine eigene Antwort dazu. */
  refId: string;
  /** Was vor dieser Buchung offen ist und was mit Teilzahlungen schon bezahlt ist. */
  dueCents: Cents;
  gotCents: Cents;
  /** Der Zahlungstag, wenn der Beleg damit bezahlt ist: der Tag der letzten Zahlung. */
  paidOn: IsoDate;
  /** Noch nicht als bezahlt vermerkt. */
  open: boolean;
  /** Es fehlt nichts mehr, um die Zahlung zu vermerken. */
  complete: boolean;
}

/** Ein Beleg, den eine Buchung bezahlen kann, einmal aufbereitet für alle Buchungen. */
interface Target {
  refId: string;
  /** Die Buchungstage, die passen; `null`, wo es keine Grenze gibt. */
  from: IsoDate | null;
  to: IsoDate | null;
  /** Noch nicht als bezahlt vermerkt. */
  open: boolean;
  /** Es fehlt nichts mehr, um die Zahlung zu vermerken. */
  complete: boolean;
  /**
   * Die Antworten dazu, mit ihren Texten. Gebaut nur für das, was gezeigt oder
   * zugeordnet wird: Bei tausend gleichen Beträgen wären es sonst Millionen.
   */
  candidates(entry: BankTransaction): Candidate[];
}

/** Ein Beleg, an dem genau der Betrag der Buchung offen ist. */
interface Offer extends Target {
  place: number;
  words: readonly string[];
}

/** Die Belege, an denen derselbe Betrag offen ist, in der Reihenfolge des Speichers. */
interface OfferPool {
  offers: readonly Offer[];
  /** Die mit der Rechnungsnummer im Verwendungszweck oder derselben Bankverbindung. */
  strong(entry: BankTransaction): Offer[];
  byWord: ReadonlyMap<string, Offer[]>;
}

interface BankState {
  entries: BankTransaction[];
  documents: Map<string, Document>;
  inbound: Map<string, InboundInvoice>;
  /**
   * Je offenem Betrag die Rechnungen und die Belege vom Stapel, in der Reihenfolge
   * des Speichers: Eine Buchung sieht so nur die Belege mit ihrem Betrag an.
   */
  invoicesByCents: Map<Cents, Document[]>;
  inboundByCents: Map<Cents, InboundInvoice[]>;
  /** Je Betrag mit Vorzeichen, was davon infrage kommt; aufbereitet erst, wenn es gebraucht wird. */
  pools: Map<Cents, OfferPool>;
  /**
   * Belege, an denen schon eine Buchung hängt, die nicht bloß eine Teilzahlung
   * ist, und Rechnungen, die das Geld einer stornierten mit Buchung tragen (`paidRewrites`).
   */
  linked: Set<string>;
  /** Wovon eine Buchung nur einen Teil bezahlen kann; aufbereitet erst, wenn es gebraucht wird. */
  partTargets?: PartTargets;
  /** Je stornierte Rechnung mit Buchung die bezahlten neu geschriebenen. */
  rewrites: Map<string, Document[]>;
  /** Rechnungen, die Raten einer stornierten übernommen haben (`takenOver`). */
  takers: ReadonlySet<string>;
  /** Je stornierte Rechnung mit Buchung die bezahlte, der die Nutzerin ihr Geld zugeordnet hat („Gehört zu …"). */
  assigned: Map<string, Document>;
  /**
   * Belege, die die Nutzerin bei irgendeiner Buchung abgelehnt oder von ihr
   * gelöst hat. Auch einer anderen Buchung ordnet taxone sie nicht still zu,
   * sondern schlägt sie nur vor: Sonst wäre ein Beleg, dessen Zahlung sie
   * gerade zurückgenommen hat, gleich wieder bezahlt.
   */
  released: Set<string>;
  /** Rückbuchung und die Buchung, die sie zurückbucht, je in beide Richtungen (`reversalPairs`). */
  pairs: Map<string, BankTransaction>;
  /**
   * Gegenstücke, für die nur spricht, dass die Nutzerin sie vor einer ebenso
   * gelösten Buchung gelöst hat (`reversalPairs`): Sie bieten weiter „Doch: …" an (`againOf`).
   */
  loose: Set<string>;
  unitCount: number;
  advisorLabel: string;
}

/** Eine Zuordnung zu einer Rechnung oder einem Beleg. */
type Link = Extract<BankResolution, { kind: 'invoice' | 'inbound' }>;
type LinkedDocument = Pick<Link, 'kind' | 'refId'>;

const linkOf = ({ resolution }: BankTransaction): Link | null =>
  resolution?.kind === 'invoice' || resolution?.kind === 'inbound' ? resolution : null;

type Verdict =
  | { kind: 'auto' | 'confirm' | 'pending'; candidate: Candidate }
  /** `more`: So viele Belege kommen außerdem infrage. */
  | { kind: 'choose'; candidates: Candidate[]; more: number }
  /** Vielleicht dieselbe wie `duplicateOf`: Erst nach der Antwort ordnet taxone zu. */
  | { kind: 'duplicate' }
  | { kind: 'missing' };

const dayNumber = (date: IsoDate) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
const near = (a: IsoDate | undefined, b: IsoDate) =>
  !!a && Math.abs(dayNumber(a) - dayNumber(b)) <= NEAR_DAYS;

/** Gruppiert nach Betrag und behält je Betrag die Reihenfolge. Ohne Betrag fällt ein Beleg weg. */
function byCents<T>(
  items: readonly T[],
  centsOf: (item: T) => Cents | null | undefined,
): Map<Cents, T[]> {
  const result = new Map<Cents, T[]>();
  for (const item of items) {
    const cents = centsOf(item);
    if (cents === null || cents === undefined) continue;
    const bucket = result.get(cents);
    if (bucket) bucket.push(item);
    else result.set(cents, [item]);
  }
  return result;
}

/**
 * Die bezahlten Rechnungen, die eine stornierte neu schreiben (TX1-STO-001),
 * je stornierte Rechnung aus `cancelled` (`rewrites`). Hat die Nutzerin eine
 * bezahlte Rechnung storniert und die neue als bezahlt vermerkt, trägt die neue
 * das Geld der alten, auch über mehrere Stornos hinweg. Ebenso die bezahlte
 * Rechnung, der die Nutzerin das Geld zugeordnet hat („Gehört zu …",
 * `paymentToDocumentId`, `assigned`). Ist die, der es zugeordnet ist, selbst
 * storniert und trägt noch den Tag des Geldes, ist es dort dasselbe Geld: Ihre
 * Neuschriften und Zuordnungen zählen mit. Eine weitere Buchung über denselben
 * Betrag gehört dann nicht zu ihr, sonst zählte das Geld doppelt.
 */
function paidRewrites(
  documents: ReadonlyMap<string, Document>,
  cancelled: readonly string[],
): { rewrites: Map<string, Document[]>; assigned: Map<string, Document> } {
  const result = new Map<string, Document[]>();
  const assigned = new Map<string, Document>();
  if (cancelled.length === 0) return { rewrites: result, assigned };
  const rewritesOf = new Map<string, Document[]>();
  for (const doc of documents.values()) {
    if (doc.kind !== 'invoice' || !doc.replacesDocumentId) continue;
    const bucket = rewritesOf.get(doc.replacesDocumentId);
    if (bucket) bucket.push(doc);
    else rewritesOf.set(doc.replacesDocumentId, [doc]);
  }
  for (const id of cancelled) {
    const day = documents.get(id)?.paidAt;
    const paid: Document[] = [];
    const seen = new Set([id]);
    const queue = [id];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      // „Gehört zu …": an der stornierten selbst oder an einer stornierten
      // Neuschrift, die das Geld übernommen hatte („Ja, am …", derselbe Tag). Eine
      // mit anderem Tag hatte eigenes Geld; dessen Zuordnung trägt dieses nicht.
      const node = documents.get(next);
      const to = day && node?.paidAt === day ? node.paymentToDocumentId : undefined;
      const target = to ? documents.get(to) : undefined;
      if (target?.kind === 'invoice' && target.status === 'paid' && !assigned.has(id))
        assigned.set(id, target);
      else if (
        target?.kind === 'invoice' &&
        target.status === 'cancelled' &&
        target.paidAt === day &&
        !seen.has(target.id)
      ) {
        // Storniert, mit dem Tag dieses Geldes: Eine Neuschrift oder Zuordnung von ihr kann es tragen.
        seen.add(target.id);
        queue.push(target.id);
      }
      for (const doc of rewritesOf.get(next) ?? []) {
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        if (doc.status === 'paid') paid.push(doc);
        // Auch die neue kann storniert sein, mit oder ohne das Geld übernommen zu
        // haben: Eine Neuschrift von ihr kann es tragen (`rewriteFamily`).
        else if (doc.status === 'cancelled') queue.push(doc.id);
      }
    }
    if (paid.length > 0) result.set(id, paid);
  }
  return { rewrites: result, assigned };
}

/** Was dafür spricht, dass eine Rückbuchung eine Buchung zurückbucht, als Bits: Das höhere zählt mehr. */
const BY_REFERENCE = 8;
const BY_RELEASE = 4;
const BY_COUNTERPART = 2;
const BY_PART = 1;

/** Eine Buchung, die eine Rückbuchung zurückbuchen kann, einmal aufbereitet. */
interface Original {
  entry: BankTransaction;
  iban: string;
  /** Der Verwendungszweck, nur Großbuchstaben und Ziffern. */
  purpose: string;
  /** Die Nummer des Belegs, an dem die Buchung hängt. */
  number: string | null | undefined;
  /** Eine Teilzahlung: Die anderen Raten hängen an derselben Nummer. */
  part: boolean;
  /**
   * Wieder offen, nachdem taxone die Zuordnung zu ihr gelöst hat (`releasedAt`):
   * wann, davor „0" bei zurückgenommener Zahlung (am Beleg oder mit „Lösen" auf
   * den Hinweis zu einer Rückbuchung hin) und „1", wenn die Nutzerin sonst
   * gelöst hat (`releasedBy`); sonst leer. Ein Nein zu einem
   * Vorschlag zählt nicht. Von zwei gelösten zählt die mit dem kleineren Wert.
   */
  releasedAt: string;
}

/** Die Buchungen mit einem Betrag, je Liste nach Tag geordnet. */
interface Originals {
  byPurpose: Map<string, Original[]>;
  /** Nach Bankverbindung und Zweck; ohne Bankverbindung unter „ Zweck" (`ibanKey` hat keinen Leerraum). */
  byIbanPurpose: Map<string, Original[]>;
  byNumber: Map<string, Original[]>;
  byIban: Map<string, Original[]>;
  released: Original[];
  hasParts: boolean;
  /** Welche der Nummern aus `byNumber` ein Verwendungszweck nennt. */
  named?: (purpose: PurposeKey) => string[];
}

function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

/**
 * Rückbuchung und die Buchung, die sie zurückbucht, als Paar, je in beide
 * Richtungen. Infrage kommt eine Buchung bis zum Tag der Rückbuchung mit
 * umgekehrtem Betrag, die selbst keine Rückbuchung ist, zu keiner anderen
 * gehört und keine andere Bankverbindung nennt. Dafür spricht, in dieser
 * Reihenfolge: Der Verwendungszweck der Rückbuchung nennt die Nummer des Belegs
 * an der Buchung oder gleicht ihrem (`BY_REFERENCE`); taxone hat die Zuordnung
 * der Buchung gelöst, weil die Nutzerin die Zahlung dort zurückgenommen oder die
 * Zuordnung gelöst hat, und die Buchung ist wieder offen (`BY_RELEASE`; ein Nein
 * zu einem Vorschlag zählt nicht); gleiche Gegenseite, also dieselbe
 * Bankverbindung oder, fehlt sie an einer, derselbe Verwendungszweck
 * (`BY_COUNTERPART`); von mehreren gleichen Raten einer Rechnung die mit
 * demselben Verwendungszweck (`BY_PART`). Spricht für zwei gelöste gleich viel, zählt eine, deren
 * Zahlung zurückgenommen ist (am Beleg oder mit „Lösen", solange eine
 * Rückbuchung über den Betrag ihr Gegenstück noch sucht oder schon diese
 * Buchung hat, `hinted`), vor einer, deren Zuordnung die Nutzerin sonst gelöst
 * hat (`releasedBy`), etwa zum Umhängen, und sonst die zuerst gelöste: So wird die
 * Buchung das Gegenstück, deren Zahlung die Nutzerin auf den Hinweis zur
 * Rückbuchung zurücknimmt. Eine später gelöste Buchung, etwa zum Umhängen oder
 * mit versehentlich zurückgenommener Zahlung, verschiebt das Paar nicht; nur
 * eine am Beleg zurückgenommene Zahlung verschiebt eines, dessen Buchung die
 * Nutzerin bloß gelöst hatte. Ein Paar entsteht nur, wenn genau
 * eine Buchung am meisten dafür hat. Sonst bleibt die Rückbuchung ohne
 * Gegenstück, und keine Buchung ist gesperrt: Bei gleichen Monatsbeträgen wäre
 * die jüngste oft die falsche. Ein mit „Zurückgebucht" beantwortetes Paar bleibt.
 * Spricht für das Gegenstück nur, dass die Nutzerin es vor einer ebenso
 * gelösten Buchung gelöst hat, für die sonst gleich viel spricht (auch dieselbe
 * Bankverbindung) und die zu keiner anderen Rückbuchung gehört
 * (`loose`), kann sie es mit „Doch: …" wieder zuordnen; dann geht das Paar auf
 * die andere über. So macht sie es rückgängig,
 * wenn sie zuerst die Zahlung an der falschen Rechnung zurückgenommen hat. Ist
 * es die einzige gelöste, bleibt es ohne „Doch: …": Sonst höbe die naheliegende
 * Antwort den Hinweis zur Rückbuchung gleich wieder auf.
 *
 * Gesucht wird in Stufen über die einmal aufbereiteten Buchungen mit dem
 * Betrag: erst die mit Verweis (bei einer Rückbuchung mit Bankverbindung nur die
 * mit derselben oder ohne), dann die gelösten, dann die mit derselben
 * Bankverbindung. Die nächste Stufe zählt nur, wenn in der vorigen keine
 * infrage kommt; in einer Stufe endet die Suche, sobald zwei so viel dafür
 * haben, wie dort möglich ist. Viele gleiche Beträge kosten so nicht je
 * Rückbuchung den ganzen Bestand.
 */
function reversalPairs(
  entries: readonly BankTransaction[],
  numberOf: (entry: BankTransaction) => string | null | undefined,
): { pairs: Map<string, BankTransaction>; loose: Set<string> } {
  const pairs = new Map<string, BankTransaction>();
  const loose = new Set<string>();
  /** Gegenstücke, für die nur sprach, wann die Nutzerin gelöst hat, mit den ebenso gelösten. */
  const ties: [string, Original[]][] = [];
  const reversals = entries.filter((entry) => entry.reversal);
  if (reversals.length === 0) return { pairs, loose };
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    const resolution = entry.resolution;
    const partner = resolution?.kind === 'reversed' ? byId.get(resolution.refId) : undefined;
    if (!partner) continue;
    pairs.set(entry.id, partner);
    pairs.set(partner.id, entry);
  }
  const wanted = new Set(reversals.map((reversal) => -reversal.amountCents));
  const buckets = new Map<Cents, Originals>();
  for (const entry of entries
    .filter((item) => !item.reversal && wanted.has(item.amountCents))
    .sort(byBooking)) {
    // Schon mit „Zurückgebucht" gepaart: kommt nie wieder infrage.
    if (pairs.has(entry.id)) continue;
    let bucket = buckets.get(entry.amountCents);
    if (!bucket) {
      bucket = {
        byPurpose: new Map(),
        byIbanPurpose: new Map(),
        byNumber: new Map(),
        byIban: new Map(),
        released: [],
        hasParts: false,
      };
      buckets.set(entry.amountCents, bucket);
    }
    const item: Original = {
      entry,
      iban: ibanKey(entry.counterpartyIban),
      purpose: purposeKey(entry.purpose).compact,
      number: numberOf(entry),
      part: !!linkOf(entry)?.part,
      releasedAt:
        !entry.resolution && entry.releasedAt
          ? `${entry.releasedBy === 'user' ? 1 : 0}${entry.releasedAt}`
          : '',
    };
    if (item.purpose) {
      addTo(bucket.byPurpose, item.purpose, item);
      addTo(bucket.byIbanPurpose, `${item.iban} ${item.purpose}`, item);
    }
    if (item.number) addTo(bucket.byNumber, item.number, item);
    if (item.iban) addTo(bucket.byIban, item.iban, item);
    if (item.releasedAt) bucket.released.push(item);
    bucket.hasParts ||= item.part;
  }
  for (const reversal of reversals.filter((entry) => !pairs.has(entry.id)).sort(byBooking)) {
    const bucket = buckets.get(-reversal.amountCents);
    if (!bucket) continue;
    const iban = ibanKey(reversal.counterpartyIban);
    const purpose = purposeKey(reversal.purpose);
    bucket.named ??= numberIndex([...bucket.byNumber.keys()], (number) => [number]);
    const named = bucket.named(purpose);
    const weightOf = (item: Original) => {
      const samePurpose = purpose.compact !== '' && item.purpose === purpose.compact;
      return (
        (samePurpose || (!!item.number && named.includes(item.number)) ? BY_REFERENCE : 0) |
        (item.releasedAt ? BY_RELEASE : 0) |
        ((iban && item.iban) || samePurpose ? BY_COUNTERPART : 0) |
        (item.part && samePurpose ? BY_PART : 0)
      );
    };
    /** Die eine Buchung mit dem meisten dafür; `null` bei mehreren, `undefined`, wenn keine infrage kommt. */
    const pick = (lists: readonly Original[][], ceiling: number): Original | null | undefined => {
      const seen = new Set<Original>();
      let best = 0;
      let count = 0;
      let found: Original | undefined;
      for (const list of lists) {
        for (const item of list) {
          // Nach Tag geordnet: Was danach kommt, liegt nach der Rückbuchung.
          if (item.entry.bookingDate > reversal.bookingDate) break;
          if (
            seen.has(item) ||
            pairs.has(item.entry.id) ||
            (iban && item.iban && item.iban !== iban)
          )
            continue;
          seen.add(item);
          const weight = weightOf(item);
          // Bei gleich viel zählt von zwei gelösten die mit zurückgenommener Zahlung, sonst
          // die zuerst gelöste: Ein späteres Lösen verschiebt das Paar nicht. Sonst sind es mehrere.
          const first = found?.releasedAt ?? '';
          if (weight > best || (weight === best && item.releasedAt < first))
            [best, count, found] = [weight, 1, item];
          else if (weight === best && item.releasedAt === first) count += 1;
          // Mehr geht nicht: Gelöste unterscheidet aber noch, wann.
          if (best === ceiling && count > 1 && !found?.releasedAt) return null;
        }
      }
      return seen.size === 0 ? undefined : count === 1 && found ? found : null;
    };
    const tiers: [readonly Original[][], number][] = [
      [
        [
          // Mit Bankverbindung kommen nur Buchungen mit derselben oder ohne infrage: nur ihre Listen.
          ...(iban
            ? [`${iban} ${purpose.compact}`, ` ${purpose.compact}`].map(
                (key) => bucket.byIbanPurpose.get(key) ?? [],
              )
            : [bucket.byPurpose.get(purpose.compact) ?? []]),
          ...named.map((number) => bucket.byNumber.get(number) ?? []),
        ],
        BY_REFERENCE |
          (bucket.released.length > 0 ? BY_RELEASE : 0) |
          BY_COUNTERPART |
          (bucket.hasParts ? BY_PART : 0),
      ],
      [[bucket.released], BY_RELEASE | BY_COUNTERPART],
      [[iban ? (bucket.byIban.get(iban) ?? []) : []], BY_COUNTERPART],
    ];
    let original: Original | null | undefined;
    for (const [lists, ceiling] of tiers) {
      original = pick(lists, ceiling);
      if (original !== undefined) break;
    }
    if (!original) continue;
    // Hat zwischen ihr und einer ebenso gelösten Buchung, für die gleich viel spricht (etwa
    // dieselbe Bankverbindung), nur entschieden, wann die Nutzerin gelöst hat, kann sie das
    // Paar mit „Doch: …" verschieben (`loose`).
    const picked = original;
    const how = picked.releasedAt.slice(0, 1);
    const weight = weightOf(picked);
    if (picked.releasedAt) {
      const others = bucket.released.filter(
        (other) =>
          other !== picked &&
          weightOf(other) === weight &&
          other.releasedAt.startsWith(how) &&
          other.entry.bookingDate <= reversal.bookingDate &&
          !pairs.has(other.entry.id) &&
          !(iban && other.iban && other.iban !== iban),
      );
      if (others.length > 0) ties.push([picked.entry.id, others]);
    }
    pairs.set(reversal.id, picked.entry);
    pairs.set(picked.entry.id, reversal);
  }
  // Übergehen kann das Paar nur auf eine, die keine andere Rückbuchung zurückbucht.
  for (const [id, others] of ties)
    if (others.some((other) => !pairs.has(other.entry.id))) loose.add(id);
  return { pairs, loose };
}

/** Womit `stateFrom` beurteilt; `openState` liest, was dazu nötig ist. */
interface Loaded {
  entries: BankTransaction[];
  documents: Document[];
  inbound: InboundInvoice[];
}

/**
 * Die Zeiträume, in denen ein von Hand vermerkter Zahlungstag zu einer der
 * Buchungen passt: `NEAR_DAYS` um sie, als Teilzahlung auch bis `PART_DAYS`
 * danach. Überschneidungen sind verbunden.
 */
function nearRanges(entries: readonly BankTransaction[]): Period[] {
  const ranges: Period[] = [];
  for (const day of [...new Set(entries.map((entry) => entry.bookingDate))].sort()) {
    const [start, end] = [addDays(day, -NEAR_DAYS), addDays(day, PART_DAYS)];
    const last = ranges.at(-1);
    if (last && start <= addDays(last.end, 1)) last.end = end;
    else ranges.push({ start, end });
  }
  return ranges;
}

/**
 * Die zahlbaren Rechnungen und Eingänge, die eine der Buchungen meinen kann: Der
 * offene Betrag ist ihrer, oder sie nennt die Nummer oder die Bankverbindung. Mehr
 * sieht die Beurteilung nicht an (`poolOf`, `partTargetsOf`, `noteFinder`). Eine
 * Neuschrift kommt immer dazu: Wer in Raten zahlt, nennt oft noch die alte Nummer.
 */
async function payableFor(
  tx: StoreTx,
  open: readonly BankTransaction[],
): Promise<{ payable: Document[]; inbound: InboundInvoice[] }> {
  if (open.length === 0) return { payable: [], inbound: [] };
  const periods = nearRanges(open);
  const amounts = new Set(open.map(({ amountCents }) => amountCents));
  const [invoices, received] = [
    await tx.listPayableInvoices(periods),
    await tx.listPayableInbound(periods),
  ];
  /** Was die Buchungen dieser Richtung nennen. */
  const named = <T>(items: readonly T[], numberOf: (item: T) => string | null, income: boolean) => {
    const find = numberIndex(items, (item) => [numberOf(item)]);
    const asked = open.filter(({ amountCents }) => amountCents > 0 === income);
    return new Set(asked.flatMap(({ purpose }) => find(purposeKey(purpose))));
  };
  const byNumber = named(invoices, ({ number }) => number, true);
  const byInvoiceNumber = named(received, ({ invoiceNumber }) => invoiceNumber, false);
  const ibans = new Set(open.map(({ counterpartyIban }) => ibanKey(counterpartyIban)));
  const ids = invoices.flatMap((doc) =>
    doc.replacesDocumentId || byNumber.has(doc) || amounts.has(invoiceDueCents(withoutTaken(doc)))
      ? [doc.id]
      : [],
  );
  const inboundIds = received.flatMap((invoice) => {
    const iban = ibanKey(invoice.iban);
    return byInvoiceNumber.has(invoice) ||
      (iban && ibans.has(iban)) ||
      amounts.has(-(inboundDueCents(invoice) ?? 0))
      ? [invoice.id]
      : [];
  });
  return {
    payable: ids.length > 0 ? await tx.findDocuments({ by: 'ids', ids }) : [],
    inbound: inboundIds.length > 0 ? await tx.findInbound({ by: 'ids', ids: inboundIds }) : [],
  };
}

/**
 * Was nötig ist, um die Buchungen `open` zu beurteilen und die erledigten `shown`
 * zu benennen, mit demselben Ergebnis wie aus dem ganzen Bestand:
 *   - Belege, die infrage kommen: offene und solche, die um den Tag einer der
 *     Buchungen als bezahlt vermerkt sind, soweit eine der Buchungen sie meinen
 *     kann (`payableFor`), dazu die an einer der Buchungen;
 *   - alle Rechnungen, zwischen denen deren Geld gewandert ist (`moneyFamilies`):
 *     Eine mit dem Geld einer stornierten ist nicht mehr frei;
 *   - die Buchungen, die an einem dieser Belege hängen oder zu denen die Nutzerin
 *     ihn abgelehnt hat;
 *   - Rückbuchungen über einen der Beträge und alle Buchungen, die diese
 *     zurückbuchen könnten, mit ihren Belegen (`reversalPairs`).
 * So hängen Auszug und Seite nicht davon ab, wie viele Buchungen und Belege sich
 * über die Jahre angesammelt haben.
 */
async function openState(
  tx: StoreTx,
  settings: Settings,
  open: readonly BankTransaction[],
  shown: readonly BankTransaction[] = [],
): Promise<BankState> {
  const asked = [...open, ...shown];
  const entries = new Map(asked.map((entry) => [entry.id, entry]));
  const add = (more: readonly BankTransaction[]) => {
    for (const entry of more) if (!entries.has(entry.id)) entries.set(entry.id, entry);
  };
  // Zu einer doppelt gemeldeten Buchung die erste.
  const firsts = asked.flatMap(({ duplicateOf }) => (duplicateOf ? [duplicateOf] : []));
  if (firsts.length > 0) add(await tx.findBankTransactions({ by: 'ids', ids: firsts }));
  const returned = new Set(
    asked.map((entry) => (entry.reversal ? entry.amountCents : -entry.amountCents)),
  );
  const reversals = (await tx.findBankTransactions({ by: 'reversals' })).filter((entry) =>
    returned.has(entry.amountCents),
  );
  if (reversals.length > 0) {
    add(reversals);
    const amounts = [...new Set(reversals.map((entry) => -entry.amountCents))];
    add(await tx.findBankTransactions({ by: 'amounts', amounts }));
  }

  /** Die Kennungen der Belege an den gelesenen Buchungen, die unter `known` fehlen. */
  const missingRefs = (kind: Link['kind'], known: readonly { id: string }[]) => {
    const have = new Set(known.map(({ id }) => id));
    const refs = [...entries.values()]
      .map(linkOf)
      .flatMap((link) => (link?.kind === kind && !have.has(link.refId) ? [link.refId] : []));
    return [...new Set(refs)];
  };
  const invoicesAt = async (known: readonly Document[]) => {
    const ids = missingRefs('invoice', known);
    return ids.length > 0 ? tx.findDocuments({ by: 'ids', ids }) : [];
  };
  const inboundAt = async (known: readonly InboundInvoice[]) => {
    const ids = missingRefs('inbound', known);
    return ids.length > 0 ? tx.findInbound({ by: 'ids', ids }) : [];
  };
  const { payable, inbound } = await payableFor(tx, open);
  let documents = await moneyFamilies(tx, [...payable, ...(await invoicesAt(payable))]);
  inbound.push(...(await inboundAt(inbound)));
  const refIds = [...documents, ...inbound].map(({ id }) => id);
  if (refIds.length > 0) add(await tx.findBankTransactions({ by: 'refs', refIds }));

  // Die Nummer des Belegs an einer Buchung, auf die eine Rückbuchung verweisen kann.
  documents.push(...(await invoicesAt(documents)));
  inbound.push(...(await inboundAt(inbound)));
  // Von mehreren Neuschriften und Vorschlägen gilt die Reihenfolge des Bestands.
  documents =
    documents.length > payable.length
      ? await tx.findDocuments({ by: 'ids', ids: documents.map(({ id }) => id) })
      : payable;
  return stateFrom(tx, settings, { entries: [...entries.values()], documents, inbound });
}

async function stateFrom(
  tx: StoreTx,
  settings: Settings,
  { entries, documents, inbound }: Loaded,
): Promise<BankState> {
  // Übernommene Raten (`takenOver`) zählen hier nicht: Ihre Buchungen hängen an der
  // stornierten Rechnung oder sind frei und dürfen dann an diese hier.
  const own = documents.map(withoutTaken);
  const documentMap = new Map(own.map((doc) => [doc.id, doc]));
  const linked = new Set<string>();
  const released = new Set<string>();
  const cancelled: string[] = [];
  for (const entry of entries) {
    const resolution = linkOf(entry);
    if (resolution) {
      if (!resolution.part) linked.add(resolution.refId);
      if (
        resolution.kind === 'invoice' &&
        documentMap.get(resolution.refId)?.status === 'cancelled'
      ) {
        cancelled.push(resolution.refId);
      }
    }
    for (const refId of entry.declined ?? []) released.add(refId);
  }
  const { rewrites, assigned } = paidRewrites(documentMap, cancelled);
  for (const paid of rewrites.values()) for (const doc of paid) linked.add(doc.id);
  for (const doc of assigned.values()) linked.add(doc.id);
  const inboundMap = new Map(inbound.map((invoice) => [invoice.id, invoice]));
  /** Die Nummer des Belegs, an dem eine Buchung hängt: Auf sie kann eine Rückbuchung verweisen. */
  const numberOf = ({ resolution }: BankTransaction) =>
    resolution?.kind === 'invoice'
      ? documentMap.get(resolution.refId)?.number
      : resolution?.kind === 'inbound'
        ? inboundMap.get(resolution.refId)?.invoiceNumber
        : undefined;
  // Eine doppelt gemeldete Buchung ist kein zweites Gegenstück einer Rückbuchung.
  const single = entries.filter((entry) => !entry.duplicateOf);
  const { pairs, loose } = reversalPairs(single, numberOf);
  return {
    entries,
    documents: documentMap,
    inbound: inboundMap,
    invoicesByCents: byCents(own, (doc) =>
      doc.kind === 'invoice' && doc.totals ? invoiceDueCents(doc) : undefined,
    ),
    inboundByCents: byCents(inbound, inboundDueCents),
    pools: new Map(),
    linked,
    rewrites,
    takers: new Set(documents.filter((doc) => doc.partPayments?.some(isTaken)).map(({ id }) => id)),
    assigned,
    released,
    pairs,
    loose,
    unitCount: (await tx.listBusinessUnits()).length,
    advisorLabel: settings.advisorLabel,
  };
}

const invoiceTitle = (doc: Document) =>
  [doc.number, doc.customerSnapshot?.name].filter(Boolean).join(' · ') || 'Rechnung';
const inboundTitle = (invoice: InboundInvoice) => invoice.supplierName.trim() || 'Beleg ohne Namen';

/**
 * Die Rechnung einer erledigten Buchung; eine stornierte mit der neuen, die ihr
 * Geld trägt. „Neu geschrieben als" steht nur bei einer eigenen Neuschrift; eine
 * über „Gehört zu …" erreichte ersetzt eine andere Rechnung und steht nur da,
 * wenn sie das Geld trägt (`carrierOf`).
 */
function invoiceLabel(doc: Document, state: BankState): string {
  const label = `Rechnung ${invoiceTitle(doc)}`;
  if (doc.status !== 'cancelled') return label;
  const rewrite = state.rewrites.get(doc.id)?.find((paid) => replaces(paid, doc, state.documents));
  if (rewrite?.number) return `${label}, storniert und neu geschrieben als ${rewrite.number}`;
  const assigned = state.assigned.get(doc.id);
  if (assigned?.number) return `${label}, storniert, das Geld gehört zu ${assigned.number}`;
  const carrier = carrierOf(doc, state);
  return carrier?.number
    ? `${label}, storniert, das Geld trägt jetzt ${carrier.number}`
    : `${label}, storniert`;
}

/** Ob `rewrite` eine Neuschrift von `doc` ist, auch über stornierte Neuschriften dazwischen. */
function replaces(
  rewrite: Document,
  doc: Document,
  documents: ReadonlyMap<string, Document>,
): boolean {
  const seen = new Set<string>();
  for (
    let at = rewrite.replacesDocumentId;
    at && !seen.has(at);
    at = documents.get(at)?.replacesDocumentId
  ) {
    if (at === doc.id) return true;
    seen.add(at);
  }
  return false;
}

/** Der Tag der letzten Zahlung, wenn diese Buchung den Beleg ganz bezahlt. */
const paidOnOf = (entry: BankTransaction, money: ReceivedMoney): IsoDate =>
  (money.partPayments ?? []).reduce(
    (latest, { date }) => (date > latest ? date : latest),
    entry.bookingDate,
  );

/** Die Tage um einen von Hand vermerkten Zahlungstag, an denen die Buchung dazu liegen kann. */
const nearTo = (paidAt: IsoDate) => ({
  from: addDays(paidAt, -NEAR_DAYS),
  to: addDays(paidAt, NEAR_DAYS),
});

/** Eine eigene Rechnung, offen oder von Hand schon als bezahlt vermerkt, für einen Geldeingang. */
function invoiceOffer(doc: Document): Omit<Offer, 'place'> | null {
  if (doc.kind !== 'invoice' || !doc.number) return null;
  const open = doc.status === 'open';
  if (!open && (doc.status !== 'paid' || !doc.paidAt)) return null;
  const cents = invoiceDueCents(doc);
  return {
    refId: doc.id,
    open,
    complete: true,
    ...(open ? { from: addDays(doc.issueDate, -EARLY_DAYS), to: null } : nearTo(doc.paidAt!)),
    words: nameWords(doc.customerSnapshot?.name ?? ''),
    candidates: (entry) => [
      {
        kind: 'invoice',
        id: doc.id,
        refId: doc.id,
        title: invoiceTitle(doc),
        sub: [
          `Rechnung vom ${fmtDate(doc.issueDate)}`,
          doc.partPayments ? 'der Rest nach den Teilzahlungen' : '',
          open ? '' : `als bezahlt vermerkt am ${fmtDate(doc.paidAt!)}`,
        ]
          .filter(Boolean)
          .join(', '),
        amountCents: cents,
        dueCents: cents,
        gotCents: partPaidCents(doc),
        paidOn: paidOnOf(entry, doc),
        open,
        complete: true,
      },
    ],
  };
}

/** Ein Beleg vom Stapel für eine Abbuchung; `cents` ist sein offener Betrag in Euro. */
function inboundOffer(
  invoice: InboundInvoice,
  cents: Cents,
  state: BankState,
): Omit<Offer, 'place'> | null {
  if (invoice.status === 'rejected' || invoice.docType !== 'invoice') return null;
  const open = inboundIsOpen(invoice);
  if (!open && !invoice.paidAt) return null;
  const from = invoice.invoiceDate ? addDays(invoice.invoiceDate, -EARLY_DAYS) : null;
  const complete = inboundMissing(invoice, state.unitCount).length === 0;
  return {
    refId: invoice.id,
    open,
    complete,
    ...(open ? { from, to: null } : nearTo(invoice.paidAt!)),
    words: nameWords(invoice.supplierName),
    candidates: (entry) => [
      {
        kind: 'inbound',
        id: invoice.id,
        refId: invoice.id,
        title: inboundTitle(invoice),
        sub: [
          ...inboundWords(invoice),
          invoice.partPayments ? 'der Rest nach den Teilzahlungen' : '',
          open ? '' : `als bezahlt vermerkt am ${fmtDate(invoice.paidAt!)}`,
        ]
          .filter(Boolean)
          .join(', '),
        amountCents: cents,
        dueCents: cents,
        gotCents: partPaidCents(invoice),
        paidOn: paidOnOf(entry, invoice),
        open,
        complete,
      },
    ],
  };
}

/**
 * Was für eine Buchung über diesen Betrag infrage kommt, ohne die Belege, an denen
 * schon eine andere hängt; je Betrag einmal aufbereitet.
 */
function poolOf({ amountCents }: BankTransaction, state: BankState): OfferPool {
  const known = state.pools.get(amountCents);
  if (known) return known;
  // In Euro: Ein Beleg in fremder Währung zählt erst mit seinem Betrag in Euro.
  const found =
    amountCents > 0
      ? (state.invoicesByCents.get(amountCents) ?? []).map((doc) => ({
          offer: invoiceOffer(doc),
          number: doc.number,
          iban: '',
        }))
      : (state.inboundByCents.get(-amountCents) ?? []).map((invoice) => ({
          offer: inboundOffer(invoice, -amountCents, state),
          number: invoice.invoiceNumber,
          iban: ibanKey(invoice.iban),
        }));
  const items = found.flatMap(({ offer, number, iban }) =>
    offer && !state.linked.has(offer.refId) ? [{ offer, number, iban }] : [],
  );
  const offers = items.map(({ offer }, place): Offer => ({ ...offer, place }));
  const byWord = new Map<string, Offer[]>();
  const byIban = new Map<string, Offer[]>();
  for (const offer of offers) {
    for (const word of new Set(offer.words)) addTo(byWord, word, offer);
    const { iban } = items[offer.place]!;
    if (iban) addTo(byIban, iban, offer);
  }
  const mentioned = numberIndex(offers, ({ place }) => [items[place]!.number]);
  const pool: OfferPool = {
    offers,
    byWord,
    strong(entry) {
      const named = mentioned(purposeKey(entry.purpose));
      const iban = ibanKey(entry.counterpartyIban);
      const same = iban ? (byIban.get(iban) ?? []) : [];
      return same.length === 0 ? named : inOrder([...named, ...same]);
    },
  };
  state.pools.set(amountCents, pool);
  return pool;
}

/** Jeden einmal, in der Reihenfolge des Speichers. */
const inOrder = <T extends { place: number }>(items: readonly T[]): T[] =>
  [...new Set(items)].sort((a, b) => a.place - b.place);

/** Ob der Beleg für die Buchung infrage kommt: Der Tag passt, und sie hat ihn nicht abgelehnt. */
function fits(
  entry: BankTransaction,
  taken: ReadonlySet<string>,
): (target: Pick<Target, 'refId' | 'from' | 'to'>) => boolean {
  const declined = new Set(entry.declined);
  return ({ refId, from, to }) =>
    !taken.has(refId) &&
    !declined.has(refId) &&
    !(from && entry.bookingDate < from) &&
    !(to && entry.bookingDate > to);
}

/** Die ersten `limit` passenden, deren Name zur Gegenseite passt: ein gemeinsames Wort genügt (`nameWords`). */
function namedIn(
  pool: OfferPool,
  entry: BankTransaction,
  fit: (offer: Offer) => boolean,
  limit: number,
): Offer[] {
  const found: Offer[] = [];
  for (const word of new Set(nameWords(entry.counterparty))) {
    let left = limit;
    for (const offer of pool.byWord.get(word) ?? []) {
      if (!fit(offer)) continue;
      found.push(offer);
      left -= 1;
      if (left === 0) break;
    }
  }
  return inOrder(found).slice(0, limit);
}

/** Eine Rechnung oder ein Beleg, wovon eine Buchung einen Teil bezahlen kann. */
interface PartTarget extends Pick<
  Candidate,
  'kind' | 'refId' | 'title' | 'dueCents' | 'gotCents' | 'open' | 'complete'
> {
  money: ReceivedMoney;
  /** „Rechnung vom 05.01.2027 über 1.190,00 €". */
  what: string;
  totalCents: Cents;
  /** Die Buchungstage, die passen; ohne Rechnungsdatum gibt es keinen frühesten. */
  from: IsoDate | null;
  to: IsoDate | null;
  /** Die Nummern, an denen eine Teilzahlung sie erkennen lässt. */
  numbers: readonly string[];
  iban: string;
}

/** Die `PartTarget` zu einer Buchung: Sie nennt die Nummer oder dieselbe Bankverbindung. */
type PartTargets = (entry: BankTransaction) => readonly (PartTarget & { place: number })[];

const inboundWords = (invoice: InboundInvoice): string[] => [
  invoice.invoiceDate ? `Beleg vom ${fmtDate(invoice.invoiceDate)}` : 'Beleg',
  ...(invoice.invoiceNumber ? [`Nr. ${invoice.invoiceNumber}`] : []),
];

function partTargetsOf(state: BankState): PartTargets {
  const targets: PartTarget[] = [];
  /** Von Hand bezahlt: Die Raten können lange davor gekommen sein. */
  const days = (from: IsoDate | null | undefined, open: boolean, paidAt: IsoDate | undefined) => {
    const earliest = from ? addDays(from, -EARLY_DAYS) : null;
    if (open || !paidAt) return { from: earliest, to: null };
    const reach = addDays(paidAt, -PART_DAYS);
    return {
      from: earliest && earliest > reach ? earliest : reach,
      to: addDays(paidAt, NEAR_DAYS),
    };
  };
  for (const doc of state.documents.values()) {
    if (doc.kind !== 'invoice' || !doc.number || !doc.totals || state.linked.has(doc.id)) continue;
    if (doc.status !== 'open' && doc.status !== 'paid') continue;
    // Wer in Raten zahlt, nennt nach einem Storno oft noch die Nummer der alten Rechnung.
    const numbers: string[] = [];
    const seen = new Set<string>();
    let first = doc.issueDate;
    for (
      let at: Document | undefined = doc;
      at && !seen.has(at.id);
      at = at.replacesDocumentId ? state.documents.get(at.replacesDocumentId) : undefined
    ) {
      seen.add(at.id);
      if (at.issueDate < first) first = at.issueDate;
      if (at.number) numbers.push(at.number);
    }
    const open = doc.status === 'open';
    const totalCents = doc.totals.grossCents;
    targets.push({
      kind: 'invoice',
      refId: doc.id,
      title: invoiceTitle(doc),
      what: `Rechnung vom ${fmtDate(doc.issueDate)} über ${fmtEUR(totalCents)}`,
      money: doc,
      totalCents,
      dueCents: invoiceDueCents(doc),
      gotCents: partPaidCents(doc),
      open,
      complete: true,
      ...days(first, open, doc.paidAt),
      numbers,
      iban: '',
    });
  }
  for (const invoice of state.inbound.values()) {
    if (invoice.status === 'rejected' || invoice.docType !== 'invoice') continue;
    const [totalCents, dueCents] = [inboundEuroCents(invoice), inboundDueCents(invoice)];
    if (totalCents === null || dueCents === null || state.linked.has(invoice.id)) continue;
    const open = inboundIsOpen(invoice);
    // Von derselben Bankverbindung kommt auch anderes, etwa der nächste Einkauf. Sie
    // zählt erst, wenn zu dem Beleg schon eine Teilzahlung da ist; sonst nur die Nummer.
    const iban = open && invoice.partPayments ? ibanKey(invoice.iban) : '';
    targets.push({
      kind: 'inbound',
      refId: invoice.id,
      title: inboundTitle(invoice),
      what: `${inboundWords(invoice).join(', ')} über ${fmtEUR(totalCents)}`,
      money: invoice,
      totalCents,
      dueCents,
      gotCents: partPaidCents(invoice),
      open,
      complete: inboundMissing(invoice, state.unitCount).length === 0,
      ...days(invoice.invoiceDate, open, invoice.paidAt),
      numbers: [invoice.invoiceNumber],
      iban,
    });
  }
  return finderOf(targets);
}

/** Findet zu einer Buchung die Einträge ihrer Richtung, deren Nummer oder Bankverbindung sie nennt. */
function finderOf<T extends { kind: Link['kind']; numbers: readonly string[]; iban: string }>(
  items: readonly T[],
): (entry: BankTransaction) => readonly (T & { place: number })[] {
  const of = (kind: Link['kind']) => {
    const own = items
      .filter((item) => item.kind === kind)
      .map((item, place) => ({ ...item, place }));
    const byIban = new Map<string, (T & { place: number })[]>();
    for (const item of own) if (item.iban) addTo(byIban, item.iban, item);
    return { byIban, named: numberIndex(own, (item) => item.numbers) };
  };
  const lists = { invoice: of('invoice'), inbound: of('inbound') };
  return (entry) => {
    const { byIban, named } = lists[entry.amountCents > 0 ? 'invoice' : 'inbound'];
    const same = byIban.get(ibanKey(entry.counterpartyIban)) ?? [];
    const found = named(purposeKey(entry.purpose));
    return same.length === 0 ? found : inOrder([...found, ...same]);
  };
}

/**
 * Belege, von denen die Buchung nur einen Teil bezahlt (TX1-BNK-001): Die Nummer
 * steht im Verwendungszweck, und offen ist mehr. Fehlt nur wenig, kann der Rest
 * auch Skonto sein; das ist eine zweite Antwort zu demselben Beleg. Es bleibt
 * immer ein Vorschlag: Ob etwas offen bleibt, weiß nur die Nutzerin.
 */
function partsOf(
  entry: BankTransaction,
  state: BankState,
  taken: ReadonlySet<string>,
): Pick<Target, 'refId' | 'candidates'>[] {
  const amountCents = Math.abs(entry.amountCents);
  const fit = fits(entry, taken);
  return (state.partTargets ??= partTargetsOf(state))(entry)
    .filter((target) => target.dueCents > amountCents && fit(target))
    .map((target) => ({
      refId: target.refId,
      candidates: () => partCandidates(entry, target),
    }));
}

/** Die Antworten zu einem Beleg, von dem die Buchung nur einen Teil bezahlt. */
function partCandidates(entry: BankTransaction, target: PartTarget): Candidate[] {
  const amountCents = Math.abs(entry.amountCents);
  const { kind, refId, title, what, dueCents, gotCents, open, complete } = target;
  const missing = dueCents - amountCents;
  const got = gotCents > 0 ? `, bisher ${fmtEUR(gotCents)} bezahlt` : '';
  const base = {
    kind,
    refId,
    amountCents,
    dueCents,
    gotCents,
    paidOn: paidOnOf(entry, target.money),
    open,
    complete,
  } as const;
  const result: Candidate[] = [];
  if (missing <= target.totalCents * MAX_DISCOUNT && (!open || complete)) {
    result.push({
      ...base,
      id: `${refId}${DISCOUNT_SUFFIX}`,
      title: `${title}, mit Skonto bezahlt`,
      sub: `${what}${got}, ${fmtEUR(missing)} Skonto, danach ist nichts mehr offen`,
      discountCents: missing,
    });
  }
  result.push({
    ...base,
    id: refId,
    title: `Teilzahlung zu ${title}`,
    sub: `${what}${got}, danach sind noch ${fmtEUR(missing)} ${open ? 'offen' : 'ohne Buchung'}`,
    part: true,
  });
  return result;
}

const NOTHING: ReadonlySet<string> = new Set();

/** Alles, was die Nutzerin dieser Buchung zuordnen kann. */
const offersOf = (
  entry: BankTransaction,
  state: BankState,
): Pick<Target, 'refId' | 'candidates'>[] => [
  ...poolOf(entry, state).offers.filter(fits(entry, NOTHING)),
  ...partsOf(entry, state, NOTHING),
];

/** Was sonst noch infrage kommt, wenn nicht alles zur Wahl steht. */
function moreNote(more: number, amountCents: Cents): string {
  const income = amountCents > 0;
  if (more === 1) {
    return income
      ? 'Es kommt noch eine weitere Rechnung infrage. Mit „Keine davon" sehen Sie sie.'
      : 'Es kommt noch ein weiterer Beleg infrage. Mit „Keine davon" sehen Sie ihn.';
  }
  const count = new Intl.NumberFormat('de-DE').format(more);
  return `Es kommen noch ${count} weitere ${income ? 'Rechnungen' : 'Belege'} infrage. Mit „Keine davon" sehen Sie die nächsten.`;
}

/**
 * Nummer oder Bankverbindung passen, der Betrag aber nicht: Das sagt taxone
 * dazu. Bei einem Beleg in fremder Währung ohne Betrag in Euro steht dort, was
 * einzutragen ist. Bereitet die offenen Rechnungen und Belege einmal auf, für alle
 * Buchungen einer Liste; es gilt der erste Treffer in der Reihenfolge des Speichers.
 */
function noteFinder(state: BankState): (entry: BankTransaction) => string | undefined {
  const invoices = finderOf(
    [...state.documents.values()].flatMap((doc) =>
      doc.kind === 'invoice' && doc.status === 'open' && doc.number && doc.totals
        ? [
            {
              kind: 'invoice' as const,
              numbers: [doc.number],
              iban: '',
              cents: invoiceDueCents(doc),
              got: partPaidCents(doc),
            },
          ]
        : [],
    ),
  );
  const inbound = finderOf(
    [...state.inbound.values()].flatMap((invoice) => {
      const amount = invoice.payableCents ?? invoice.grossCents;
      // `null` bei fremder Währung ohne Betrag in Euro. Den nennt der Auszug; darauf
      // weist taxone auch hin, wenn der Beleg schon von Hand als bezahlt vermerkt ist.
      const cents = inboundDueCents(invoice);
      const open = inboundIsOpen(invoice);
      const paidForeign =
        cents === null && invoice.status === 'paid' && !state.linked.has(invoice.id);
      if ((!open && !paidForeign) || amount === null) return [];
      const [numbers, iban] = [[invoice.invoiceNumber], ibanKey(invoice.iban)];
      return [{ kind: 'inbound' as const, numbers, iban, invoice, amount, cents, open }];
    }),
  );
  return (entry) => {
    if (entry.amountCents > 0) {
      const hit = invoices(entry).find((item) => item.cents !== entry.amountCents);
      if (!hit) return undefined;
      return hit.got > 0
        ? `Im Verwendungszweck steht ${hit.numbers[0]}. Offen sind dort noch ${fmtEUR(hit.cents)}, bisher sind ${fmtEUR(hit.got)} eingegangen.`
        : `Im Verwendungszweck steht ${hit.numbers[0]}. Offen sind dort ${fmtEUR(hit.cents)}.`;
    }
    const hit = inbound(entry).find(
      (item) =>
        item.cents !== -entry.amountCents &&
        (item.open || near(item.invoice.paidAt, entry.bookingDate)),
    );
    if (!hit) return undefined;
    const title = inboundTitle(hit.invoice);
    if (hit.cents !== null && hit.invoice.partPayments)
      return `Auf dem Stapel liegt ein Beleg von ${title}. Offen sind dort noch ${fmtEUR(hit.cents)}, bisher sind ${fmtEUR(partPaidCents(hit.invoice))} bezahlt. Der Betrag passt nicht.`;
    return hit.cents === null
      ? `Auf dem Stapel liegt ein Beleg von ${title} über ${fmtInboundAmount(hit.amount, hit.invoice.currency)}. Ist das die Zahlung dazu, tragen Sie dort ${fmtEUR(-entry.amountCents)} als Betrag in Euro ein.`
      : `Auf dem Stapel liegt ein Beleg von ${title} über ${fmtEUR(hit.cents)}. Der Betrag passt nicht.`;
  };
}

/**
 * Die Zahlung, die erst die Zuordnung dieser Buchung vermerkt hat und die noch
 * den Tag der Buchung trägt. `null`, wenn es keine gibt oder die Nutzerin sie
 * von Hand vermerkt oder berichtigt hat: Die nimmt taxone nicht zurück.
 */
function paidByLink(entry: BankTransaction, state: BankState): LinkedDocument | null {
  const resolution = linkOf(entry);
  if (!resolution?.paid) return null;
  const paid =
    resolution.kind === 'invoice'
      ? state.documents.get(resolution.refId)
      : state.inbound.get(resolution.refId);
  return paid?.status === 'paid' && paid.paidAt === entry.bookingDate
    ? { kind: resolution.kind, refId: resolution.refId }
    : null;
}

/**
 * Hing die Buchung an einer stornierten, bezahlten Rechnung, wo ihr Geld als
 * zurückgezahlt zu vermerken ist (TX1-STO-001): Bucht die Bank die Buchung
 * zurück, ist es zurückgegangen, auch wenn eine neue Rechnung es übernommen hat
 * oder mit eigenem Geld bezahlt ist, und auch wenn die Nutzerin es einer anderen
 * Rechnung zugeordnet hat („Gehört zu …"). Es ist nur das Geld dieser Buchung:
 * von den stornierten Rechnungen der Familie mit ihrem Zahlungstag, also der
 * Rechnung selbst und denen, die es mit „Ja, am …" übernommen haben, die zuletzt
 * angelegte (`unclaimedPaymentOf`). Eine Rechnung mit anderem Zahlungstag hat
 * eigenes Geld und bleibt. Ist es einer stornierten Rechnung zugeordnet, die
 * noch seinen Tag trägt, ist es dort dasselbe Geld: Auch dort (`at`) wird es
 * vermerkt. Als zurückgezahlt vermerkt, bietet keine neue Rechnung es danach
 * noch als „Ja, am …" an, und nimmt die Nutzerin die Zahlung an der anderen
 * Rechnung zurück, fragt taxone nicht wieder nach ihm. Leer, wenn es keins gibt
 * oder die Rückzahlung schon vermerkt ist. Kam das Geld mit mehreren Zahlungen,
 * ist diese nur ein Teil davon: Was bleibt, sagt `leftAfter`.
 */
function refundsOf(entry: BankTransaction, state: BankState): { at: Document; money: Document }[] {
  const resolution = entry.resolution;
  const doc = resolution?.kind === 'invoice' ? state.documents.get(resolution.refId) : undefined;
  if (doc?.status !== 'cancelled' || !doc.paidAt) return [];
  const day = doc.paidAt;
  const documents = [...state.documents.values()];
  const result: { at: Document; money: Document }[] = [];
  const seen = new Set<string>();
  for (let at: Document | undefined = doc; at && !seen.has(at.id); ) {
    const same: Document[] = rewriteFamily(documents, at).filter(
      (member) => member.status === 'cancelled' && member.paidAt === day,
    );
    for (const member of same) seen.add(member.id);
    // Eine Zuordnung zählt hier nicht: Zurückgegangen ist das Geld so oder so.
    const money = unclaimedPaymentOf(same.map(({ paymentToDocumentId: _to, ...member }) => member));
    // Vermerkt wird am gespeicherten Stand, samt Zuordnung.
    const stored = money ? state.documents.get(money.id) : undefined;
    if (stored) result.push({ at, money: stored });
    const to = same.find((member) => member.paymentToDocumentId)?.paymentToDocumentId;
    const target: Document | undefined = to ? state.documents.get(to) : undefined;
    at =
      target?.kind === 'invoice' && target.status === 'cancelled' && target.paidAt === day
        ? target
        : undefined;
  }
  return result;
}

/**
 * Was vom Geld der stornierten Rechnung `doc` bleibt, wenn die Bank diese
 * Buchung daran zurückbucht: die übrigen Teilzahlungen, sonst nichts. Ist die
 * Rückzahlung schon vermerkt, ist auch von ihnen nichts mehr da.
 */
const leftAfter = (doc: Document, entry: BankTransaction): Cents =>
  doc.paidAt && !doc.refundedAt ? Math.max(0, receivedCents(doc) - Math.abs(entry.amountCents)) : 0;

/**
 * Die bezahlte Rechnung, die das Geld der stornierten Rechnung `doc` trägt: die,
 * der die Nutzerin es zugeordnet hat („Gehört zu …"), oder eine Neuschrift, als
 * bezahlt vermerkt am Tag dieses Geldes („Ja, am …"). Hängt an ihr eine eigene
 * Buchung, ist sie mit eigenem Geld bezahlt. `undefined`, wenn keine es trägt.
 */
function carrierOf(doc: Document, state: BankState): Document | undefined {
  const own = (paid: Document) =>
    state.entries.some(
      (item) => item.resolution?.kind === 'invoice' && item.resolution.refId === paid.id,
    );
  const assigned = state.assigned.get(doc.id);
  if (assigned) return own(assigned) ? undefined : assigned;
  return state.rewrites
    .get(doc.id)
    ?.find((rewrite) => rewrite.paidAt === doc.paidAt && !own(rewrite));
}

/**
 * Was taxone zu einer Rückbuchung oder zu der Buchung sagt, die sie
 * zurückbucht (`pairs`). Zuordnen lässt sich keine von beiden; die Antwort
 * „Zurückgebucht" erledigt beide.
 */
function reversalNote(entry: BankTransaction, state: BankState): string {
  const partner = state.pairs.get(entry.id);
  if (!entry.reversal) {
    const what = entry.amountCents > 0 ? 'diesen Geldeingang' : 'diese Abbuchung';
    return `Die Bank hat ${what} am ${fmtDate(partner!.bookingDate)} zurückgebucht.`;
  }
  // Das Vorzeichen ist das der Rückbuchung: Ein zurückgerufener Geldeingang ist eine Abbuchung.
  const income = entry.amountCents < 0;
  if (!partner) {
    return income
      ? 'Die Bank hat einen Geldeingang zurückgebucht. Steht die Rechnung dazu als bezahlt da, nehmen Sie die Zahlung dort zurück.'
      : 'Die Bank hat eine Abbuchung zurückgebucht. Steht der Beleg dazu als bezahlt da, nehmen Sie die Zahlung dort zurück.';
  }
  const said = `Die Bank hat ${income ? 'den Geldeingang' : 'die Abbuchung'} vom ${fmtDate(partner.bookingDate)} zurückgebucht.`;
  const resolution = partner.resolution;
  if (resolution?.kind !== 'invoice' && resolution?.kind !== 'inbound') return said;
  const doc = resolution.kind === 'invoice' ? state.documents.get(resolution.refId) : undefined;
  const invoice = resolution.kind === 'inbound' ? state.inbound.get(resolution.refId) : undefined;
  if (doc?.status === 'cancelled') {
    // Die Zahlung einer stornierten Rechnung nimmt niemand zurück; ihr Geld ist zurückgegangen.
    const cancelled = `${said} Er gehört zur stornierten Rechnung ${invoiceTitle(doc)}.`;
    const carrier = carrierOf(doc, state);
    if (carrier?.number) {
      return `${cancelled} Ihr Geld trägt jetzt die Rechnung ${carrier.number}; stimmt die Zahlung dort nicht mehr, nehmen Sie sie dort zurück.`;
    }
    // Eine neue Rechnung mit eigener Zahlung trägt dieses Geld nicht; sie bleibt bezahlt.
    const other = state.assigned.get(doc.id) ?? state.rewrites.get(doc.id)?.[0];
    const own = other?.number
      ? ` Die neue Rechnung ${other.number} ist mit einer eigenen Zahlung bezahlt und bleibt es.`
      : '';
    const refunds = refundsOf(partner, state);
    // Einer stornierten Rechnung zugeordnet: Dort wird dasselbe Geld mit vermerkt.
    const also = refunds.flatMap(({ at }) => (at.id !== doc.id && at.number ? [at.number] : []));
    const there =
      also.length === 0
        ? ''
        : also.length === 1
          ? `, auch an der stornierten Rechnung ${also[0]}, der es zugeordnet ist`
          : `, auch an den stornierten Rechnungen ${also.join(', ')}, denen es zugeordnet ist`;
    const left = leftAfter(doc, partner);
    if (left > 0) {
      return `${cancelled}${own} Er ist nur ein Teil ihres Geldes. Mit „Zurückgebucht" zählt er dort nicht mehr${there}; es bleiben ${fmtEUR(left)}.`;
    }
    return refunds.length > 0
      ? `${cancelled}${own} Mit „Zurückgebucht" wird ${own ? 'das Geld der stornierten' : 'ihr Geld'} als zurückgezahlt vermerkt${there}.`
      : `${cancelled}${own}`;
  }
  const where = doc
    ? `zur Rechnung ${invoiceTitle(doc)}`
    : invoice
      ? `zum Beleg von ${inboundTitle(invoice)}`
      : 'zu einem Beleg';
  if (resolution.part) {
    const paid = (doc ?? invoice)?.status === 'paid';
    const closed = state.entries.some((other) => {
      const link = linkOf(other);
      return link?.refId === resolution.refId && !!paidByLink(other, state);
    });
    const after = !paid
      ? ''
      : closed
        ? ` ${doc ? 'Die Rechnung' : 'Der Beleg'} ist danach wieder offen.`
        : ' Bezahlt ist dort von Hand vermerkt; stimmt das nicht mehr, nehmen Sie die Zahlung dort zurück.';
    return `${said} ${income ? 'Er' : 'Sie'} gehört als Teilzahlung ${where}. Mit „Zurückgebucht" zählt sie dort nicht mehr.${after}`;
  }
  return paidByLink(partner, state)
    ? `${said} ${income ? 'Er' : 'Sie'} gehört ${where}. Mit „Zurückgebucht" wird die Zahlung dort zurückgenommen.`
    : `${said} ${income ? 'Er' : 'Sie'} gehört ${where}. Die Zahlung dort ist von Hand vermerkt; stimmt sie nicht mehr, nehmen Sie sie dort zurück.`;
}

function judge(
  entry: BankTransaction,
  state: BankState,
  taken: ReadonlySet<string> = new Set(),
): Verdict {
  if (entry.duplicateOf) return { kind: 'duplicate' };
  // Eine Rückbuchung und die Buchung, die sie zurückbucht, sind keine Zahlung zu
  // einem Beleg: weder Vorschlag noch stilles Anhängen.
  if (entry.reversal || state.pairs.has(entry.id)) return { kind: 'missing' };
  const pool = poolOf(entry, state);
  const fit = fits(entry, taken);
  // Ein Beleg vom Stapel, zu dem noch Antworten fehlen, lässt sich nicht als bezahlt vermerken.
  const ready = (offer: Offer) => !offer.open || offer.complete;
  const decide = (offer: Offer, sure: boolean): Verdict => {
    const candidate = offer.candidates(entry)[0]!;
    if (!ready(offer)) return { kind: 'pending', candidate };
    return { kind: sure ? 'auto' : 'confirm', candidate };
  };
  // Einen Beleg, den die Nutzerin bei einer Buchung abgelehnt oder gelöst hat, schlägt taxone nur vor.
  const free = (offer: Offer) => !state.released.has(offer.refId);

  const strong = pool.strong(entry).filter(fit);
  if (strong.length === 1) return decide(strong[0]!, free(strong[0]!));
  const all = pool.offers.filter(fit);
  const usable = all.filter(ready);
  // Die Buchung nennt einen Beleg, an dem mehr offen ist: eine Teilzahlung. Wartet
  // ein Beleg mit genau ihrem Betrag noch auf Angaben, wartet auch die Frage.
  const parts =
    strong.length > 0 || (all.length > 0 && usable.length === 0)
      ? []
      : partsOf(entry, state, taken);
  if (strong.length === 0 && parts.length === 0) {
    const named = namedIn(pool, entry, fit, 2);
    const pick = named.length === 1 ? named[0] : all.length === 1 ? all[0] : undefined;
    // Schon von Hand als bezahlt vermerkt und der Name passt: Es ändert sich nichts, also ohne Frage.
    if (pick) return decide(pick, !pick.open && named.length === 1 && free(pick));
  }
  const count = usable.length + parts.length;
  // Hinweise rechnet nur die Liste (`noteFinder`, `reversalNote`): Abgleich, Antwort
  // und Zahl der Fragen brauchen sie nicht.
  if (count === 0) return all[0] ? decide(all[0], false) : { kind: 'missing' };
  // Alle der Reihe nach. Sind es zu viele, zuerst, wofür am meisten spricht: die genannten,
  // dann die mit passendem Namen.
  const shown =
    count <= MAX_CHOICES
      ? [...usable, ...parts]
      : [
          ...new Set([
            ...strong.filter(ready),
            ...parts,
            ...namedIn(pool, entry, (offer) => fit(offer) && ready(offer), MAX_CHOICES),
            ...usable.slice(0, 2 * MAX_CHOICES),
          ]),
        ].slice(0, MAX_CHOICES);
  const candidates = shown.flatMap((target) => target.candidates(entry));
  return candidates.length === 1 && parts.length > 0
    ? { kind: 'confirm', candidate: candidates[0]! }
    : { kind: 'choose', candidates, more: count - shown.length };
}

/**
 * Belege, die die Nutzerin zu dieser Buchung abgelehnt oder gelöst hat und die
 * noch passen (Betrag, Tag, ohne andere Buchung, bereit zum Vermerk). Sie bietet
 * die Frage als „Doch: …" an: So nimmt die Nutzerin ein versehentliches Nein
 * oder Lösen selbst zurück. Eine Rückbuchung lässt sich nie zuordnen, die
 * Buchung, die sie zurückbucht, auch nicht: Das Geld ist nicht mehr da. Spricht
 * für dieses Gegenstück aber nur ihr Lösen (`loose`), nimmt sie es so zurück.
 * Hat sie viele abgelehnt, sind es die zuletzt abgelehnten: Zurück geht das letzte Nein.
 */
function againOf(entry: BankTransaction, state: BankState): Candidate[] {
  const declined = entry.declined ?? [];
  if (
    entry.duplicateOf ||
    entry.reversal ||
    (state.pairs.has(entry.id) && !state.loose.has(entry.id)) ||
    declined.length === 0
  )
    return [];
  const order = new Map(declined.map((refId, place) => [refId, place]));
  const passed = offersOf({ ...entry, declined: [] }, state).filter(({ refId }) =>
    order.has(refId),
  );
  const last = [...passed]
    .sort((a, b) => order.get(b.refId)! - order.get(a.refId)!)
    .slice(0, MAX_CHOICES);
  return passed
    .filter((target) => last.includes(target))
    .flatMap((target) => target.candidates(entry))
    .filter((candidate) => !candidate.open || candidate.complete || candidate.part);
}

const byBooking = (a: BankTransaction, b: BankTransaction) =>
  a.bookingDate === b.bookingDate ? (a.id < b.id ? -1 : 1) : a.bookingDate < b.bookingDate ? -1 : 1;

/** Was die Frage nach einer doppelten Buchung anbietet und dazu sagt. */
function duplicateQuestion(
  entry: BankTransaction,
  state: BankState,
): Pick<BankQuestion, 'candidates' | 'note'> {
  const first = state.entries.find(({ id }) => id === entry.duplicateOf);
  const what = [first?.counterparty, first?.purpose].filter(Boolean).join(', ');
  return {
    candidates: [
      {
        kind: 'booking',
        id: entry.duplicateOf!,
        title: 'Es ist dieselbe Buchung',
        sub: `Schon da: ${fmtDate(entry.bookingDate)}${what ? `, ${what}` : ''}`,
        amountCents: entry.amountCents,
      },
    ],
    note: `Eine Buchung über ${fmtEUR(Math.abs(entry.amountCents))} vom ${fmtDate(entry.bookingDate)} kam schon mit einem anderen Kontoauszug. Ist es dieselbe, zählt sie nur einmal. Sind es zwei Zahlungen, antworten Sie mit Nein.`,
  };
}

const plain = (candidate: Candidate): BankCandidate => {
  const { kind, id, title, sub, amountCents, part, discountCents } = candidate;
  return {
    kind,
    id,
    title,
    sub,
    amountCents,
    ...(part ? { part } : {}),
    ...(discountCents ? { discountCents } : {}),
  };
};

/** Wozu eine zugeordnete Buchung gehört, in Worten. */
function linkLabel(link: Link, state: BankState): string {
  const doc = link.kind === 'invoice' ? state.documents.get(link.refId) : undefined;
  const invoice = link.kind === 'inbound' ? state.inbound.get(link.refId) : undefined;
  const label = doc
    ? invoiceLabel(doc, state)
    : invoice
      ? `Beleg von ${inboundTitle(invoice)}`
      : 'Beleg';
  if (link.part) return `Teilzahlung zu ${label}`;
  return link.discountCents ? `${label}, mit ${fmtEUR(link.discountCents)} Skonto` : label;
}

function listOf(state: BankState, summary: BankSummary): BankList {
  const questions: BankQuestion[] = [];
  const pending: BankPending[] = [];
  let noteOf: ((entry: BankTransaction) => string | undefined) | undefined;
  for (const entry of state.entries.filter((item) => !item.resolution).sort(byBooking)) {
    const verdict = judge(entry, state);
    const base = {
      id: entry.id,
      bookingDate: entry.bookingDate,
      amountCents: entry.amountCents,
      counterparty: entry.counterparty,
    };
    if (verdict.kind === 'pending') {
      pending.push({ ...base, inboundId: verdict.candidate.refId, title: verdict.candidate.title });
      continue;
    }
    if (verdict.kind === 'duplicate') {
      const asked = { ...base, purpose: entry.purpose, kind: 'confirm' as const };
      questions.push({ ...asked, ...duplicateQuestion(entry, state), duplicate: true });
      continue;
    }
    const again = againOf(entry, state);
    const partner = state.pairs.get(entry.id);
    const asked = {
      ...base,
      purpose: entry.purpose,
      ...(again.length > 0 ? { declined: again.map(plain) } : {}),
      ...(entry.reversal
        ? { reversal: true as const }
        : partner
          ? { reversedOn: partner.bookingDate }
          : {}),
    };
    if (verdict.kind === 'missing') {
      const note =
        entry.reversal || partner
          ? reversalNote(entry, state)
          : (noteOf ??= noteFinder(state))(entry);
      questions.push({
        ...asked,
        kind: 'missing',
        candidates: [],
        ...(note ? { note } : {}),
      });
    } else {
      // Was beim nächsten Abgleich von selbst zugeordnet würde, zeigt die Liste bis dahin als Vorschlag.
      const kind = verdict.kind === 'choose' ? ('choose' as const) : ('confirm' as const);
      const candidates = verdict.kind === 'choose' ? verdict.candidates : [verdict.candidate];
      // Zu einer Teilzahlung sagt der Hinweis, was offen ist und was schon bezahlt ist.
      const part = candidates.some((candidate) => candidate.part);
      const more = verdict.kind === 'choose' ? verdict.more : 0;
      const note = [
        part ? (noteOf ??= noteFinder(state))(entry) : undefined,
        more > 0 ? moreNote(more, entry.amountCents) : undefined,
      ]
        .filter(Boolean)
        .join(' ');
      questions.push({
        ...asked,
        kind,
        candidates: candidates.map(plain),
        ...(note ? { note } : {}),
      });
    }
  }

  const done = summary.recent.map((entry): BankDone => {
    const resolution = entry.resolution!;
    const base = {
      id: entry.id,
      bookingDate: entry.bookingDate,
      amountCents: entry.amountCents,
      counterparty: entry.counterparty,
      kind: resolution.kind,
    };
    if (resolution.kind === 'private')
      return { ...base, label: 'Gehört nicht zum Betrieb', auto: false };
    if (resolution.kind === 'advisor')
      return { ...base, label: `Frage an ${state.advisorLabel}`, auto: false };
    if (resolution.kind === 'duplicate')
      return {
        ...base,
        label: 'Doppelt gemeldet, zählt nur einmal',
        auto: false,
        ...(entry.duplicateOf ? { refId: entry.duplicateOf } : {}),
      };
    if (resolution.kind === 'reversed') {
      const partner = state.pairs.get(entry.id);
      const label = entry.reversal
        ? partner
          ? `Rückbuchung der Zahlung vom ${fmtDate(partner.bookingDate)}`
          : 'Rückbuchung'
        : `Von der Bank zurückgebucht${partner ? ` am ${fmtDate(partner.bookingDate)}` : ''}`;
      return { ...base, label, auto: false };
    }
    return {
      ...base,
      label: linkLabel(resolution, state),
      auto: resolution.by === 'auto',
      refId: resolution.discountCents ? `${resolution.refId}${DISCOUNT_SUFFIX}` : resolution.refId,
    };
  });

  return {
    questions,
    pending,
    done,
    doneCount: summary.resolved,
    total: summary.total,
    lastImportAt: summary.lastImportAt,
    latestBookingDate: summary.latestBookingDate,
    advisorLabel: state.advisorLabel,
  };
}

/** Ob der Buchungstag im Zeitraum liegt; ohne Zeitraum jeder. */
const inRange = (entry: BankTransaction, range: Period | undefined) =>
  !range || inPeriods(entry.bookingDate, [range]);

/**
 * So viele Fragen zeigt die Liste (`listOf`), ohne sie samt Hinweisen
 * aufzubauen; mit `range` nur zu Buchungen mit Buchungstag darin.
 */
function questionCountOf(state: BankState, range?: Period): number {
  return state.entries.filter(
    (entry) => !entry.resolution && inRange(entry, range) && judge(entry, state).kind !== 'pending',
  ).length;
}

/**
 * Wie viele Buchungen auf eine Antwort warten: für die Startseite und die
 * Gesamtprüfung; mit `range` nur Buchungen mit Buchungstag darin (Monatspaket).
 * Das Ergebnis ist dasselbe wie auf der Seite Konto.
 */
export async function bankQuestionCount(
  tx: StoreTx,
  settings: Settings,
  range?: Period,
): Promise<number> {
  const open = (await tx.findBankTransactions({ by: 'open' })).filter((entry) =>
    inRange(entry, range),
  );
  return open.length === 0 ? 0 : questionCountOf(await openState(tx, settings, open), range);
}

// ----- Geld an einem Beleg -----------------------------------------------------------

/** Von diesen Buchungen die, die an dem Beleg hängen, die älteste zuerst. */
const linksIn = (entries: readonly BankTransaction[], { kind, refId }: LinkedDocument) =>
  entries
    .flatMap((entry) => {
      const link = linkOf(entry);
      return link?.kind === kind && link.refId === refId ? [{ entry, link }] : [];
    })
    .sort((a, b) => byBooking(a.entry, b.entry));

/** Teilzahlungen und Skonto, wie sie aus den Buchungen an einem Beleg folgen. */
function moneyOf(links: ReturnType<typeof linksIn>): ReceivedMoney {
  const parts = links
    .filter(({ link }) => link.part)
    .map(({ entry }) => ({ date: entry.bookingDate, cents: Math.abs(entry.amountCents) }));
  const discountCents = links.find(({ link }) => link.discountCents)?.link.discountCents;
  return {
    ...(parts.length > 0 ? { partPayments: parts } : {}),
    ...(discountCents ? { discountCents } : {}),
  };
}

/** Ob an beiden dieselben Teilzahlungen und dasselbe Skonto stehen. */
function sameReceived(a: ReceivedMoney, b: ReceivedMoney): boolean {
  const [own, others] = [a.partPayments ?? [], b.partPayments ?? []];
  return (
    a.discountCents === b.discountCents &&
    own.length === others.length &&
    own.every(({ date, cents }, at) => date === others[at]!.date && cents === others[at]!.cents)
  );
}

/** Die zugeordneten Buchungen je Beleg. */
function bookingsByRef(entries: readonly BankTransaction[]): Map<string, BankTransaction[]> {
  const byRef = new Map<string, BankTransaction[]>();
  for (const entry of entries) {
    const link = linkOf(entry);
    if (link) addTo(byRef, link.refId, entry);
  }
  return byRef;
}

// ----- Service -------------------------------------------------------------------

interface BankContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
  stamp(): string;
  // Die Zahlung vermerkt taxone über dieselben Wege wie die Oberfläche.
  markPaid(id: string, paidAt?: IsoDate): Promise<unknown>;
  markUnpaid(id: string): Promise<unknown>;
  markInboundPaid(id: string, input: { paidAt?: string }): Promise<unknown>;
  unmarkInboundPaid(id: string): Promise<unknown>;
  /**
   * Dieselben Wege innerhalb einer laufenden Transaktion: gleiche Prüfungen,
   * gleiches Protokoll wie `markPaid`/`markInboundPaid` und `markUnpaid`/
   * `unmarkInboundPaid`. Mit ihnen geschehen Vermerk und Zuordnung (und beim
   * Lösen Zuordnung und Rücknahme) in einem Schritt. Fehlen sie, gehen die Wege
   * oben in eigener Transaktion, und taxone prüft unmittelbar vorher, ob Buchung
   * und Beleg noch zueinander passen.
   */
  payWithin?(
    tx: StoreTx,
    kind: 'invoice' | 'inbound',
    id: string,
    paidAt: IsoDate,
  ): Promise<unknown>;
  unpayWithin?(tx: StoreTx, kind: 'invoice' | 'inbound', id: string): Promise<unknown>;
  /**
   * Dasselbe für viele auf einmal: Ein Auszug kann tausende Rechnungen bezahlen,
   * und einzeln kostet jede einen eigenen Weg durch den Speicher (FP-A5-03).
   * `paid` prüft wie `payWithin` und gibt den Eintrag im Protokoll dazu;
   * `auditAll` schreibt die Einträge verkettet wie `audit`.
   */
  bundle?: {
    paid(
      payment:
        | { kind: 'invoice'; doc: Document; paidAt: IsoDate }
        | { kind: 'inbound'; invoice: InboundInvoice; paidAt: IsoDate; unitCount: number },
    ): AuditDraft;
    auditAll(tx: StoreTx, drafts: readonly AuditDraft[]): Promise<void>;
  };
  askAdvisor(input: { text: string }): Promise<AdvisorQuestion>;
  withdrawQuestion(id: string): Promise<unknown>;
}

/** Die Frage an die betreuende Stelle zu einer Buchung, die die Nutzerin nicht einordnen kann. */
function advisorText(entry: BankTransaction): string {
  const purpose = entry.purpose.slice(0, 300);
  const what = entry.reversal
    ? entry.amountCents < 0
      ? 'Rückbuchung eines Geldeingangs'
      : 'Rückbuchung einer Abbuchung'
    : entry.amountCents > 0
      ? 'Geldeingang'
      : 'Abbuchung';
  return [
    `Vom Kontoauszug: ${what} am ${fmtDate(entry.bookingDate)}`,
    ` über ${fmtEUR(Math.abs(entry.amountCents))}`,
    entry.counterparty ? `, ${entry.counterparty}` : '',
    '.',
    purpose ? ` Verwendungszweck: ${purpose}.` : '',
    ' Wozu gehört das?',
  ].join('');
}

/**
 * Die Nutzerin sagt, was die Buchung ist: Der Verdacht, sie sei doppelt, ist damit
 * weg. Wovon sie verschieden ist, bleibt vermerkt (`sortArrivals`).
 */
function ownBooking({ duplicateOf, ...entry }: BankTransaction): BankTransaction {
  return duplicateOf ? { ...entry, distinctFrom: duplicateOf } : entry;
}

const isTaken = ({ takenOver }: PartPayment) => !!takenOver;

/** Das Ergebnis; `null`, wenn die Prüfung ablehnt. */
function allowed<T>(check: () => T): T | null {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof TaxoneError)) throw error;
    return null;
  }
}

/** Ein Fehler, den die Nutzerin lesen soll, darf den Abgleich nicht abbrechen. */
async function tolerate(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof TaxoneError)) throw error;
  }
}

export function createBankService(ctx: BankContext) {
  const { store } = ctx;

  /** Was nötig ist, um diese offene Buchung zu beurteilen. */
  const stateOf = async (tx: StoreTx, entry: BankTransaction) =>
    openState(tx, await ctx.settingsOf(tx), [entry]);

  /**
   * Die Buchung, wie sie jetzt gespeichert ist, wenn sie und der Beleg noch
   * zueinander passen: Die Buchung ist offen, und der Beleg käme für sie infrage,
   * unverändert offen oder bezahlt. Ein früheres Nein zählt nur beim Abgleich,
   * nicht bei einer Antwort der Nutzerin. Das Gegenstück einer Rückbuchung passt
   * nicht, außer bei ihrer Antwort, wenn nur ihr Lösen dafür spricht (`loose`,
   * „Doch: …"). Sonst `null`. Der Abgleich mit
   * `payWithin` braucht das nicht: Er plant und vermerkt in einer Transaktion.
   */
  async function fitting(
    tx: StoreTx,
    entry: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): Promise<BankTransaction | null> {
    const current = await tx.getBankTransaction(entry.id);
    if (!current || current.resolution || current.reversal || current.duplicateOf) return null;
    const state = await stateOf(tx, current);
    if (state.pairs.has(current.id) && !(by === 'user' && state.loose.has(current.id))) return null;
    // Offen ist noch dasselbe: Sonst wäre aus einer Teilzahlung inzwischen der Rest geworden.
    return offersOf(by === 'user' ? { ...current, declined: [] } : current, state)
      .filter(({ refId }) => refId === candidate.refId)
      .flatMap((target) => target.candidates(current))
      .some(
        (item) =>
          item.id === candidate.id &&
          item.open === candidate.open &&
          item.dueCents === candidate.dueCents,
      )
      ? current
      : null;
  }

  /** Übernommene Raten ohne die, zu denen es jetzt eine eigene Buchung gibt (`parts`). */
  function takenBeside(
    noted: readonly PartPayment[] | undefined,
    parts: readonly PartPayment[],
  ): PartPayment[] {
    const own = [...parts];
    return (noted ?? []).filter((payment) => {
      if (!payment.takenOver) return false;
      const same = own.findIndex(
        ({ date, cents }) => date === payment.date && cents === payment.cents,
      );
      if (same >= 0) own.splice(same, 1);
      return same < 0;
    });
  }

  /** Die Buchungen, die an dem Beleg hängen, die älteste zuerst. */
  const linksOf = async (tx: StoreTx, of: LinkedDocument) =>
    linksIn(await tx.findBankTransactions({ by: 'refs', refIds: [of.refId] }), of);

  /**
   * Schreibt Teilzahlungen und Skonto an den Beleg, immer aus den Buchungen, die
   * daran hängen: So stimmt der offene Betrag, was auch immer sich geändert hat.
   * Raten, die eine Rechnung mit dem Geld einer stornierten übernommen hat, bleiben
   * stehen, bis eine Buchung an ihr dieselbe Zahlung belegt.
   */
  async function noteMoney(tx: StoreTx, of: LinkedDocument): Promise<void> {
    const links = await linksOf(tx, of);
    const money = moneyOf(links);
    const { partPayments: parts = [], discountCents } = money;
    const updatedAt = ctx.stamp();
    if (of.kind === 'invoice') {
      const doc = await tx.getDocument(of.refId);
      if (!doc) return;
      const { partPayments, discountCents: _discount, ...rest } = doc;
      const booked = links.reduce((sum, { entry }) => sum + Math.abs(entry.amountCents), 0);
      const without = (doc.totals?.grossCents ?? 0) - (discountCents ?? 0) - booked;
      await tx.updateDocument({
        ...rest,
        ...money,
        ...withTaken(parts, takenBeside(partPayments, parts), without),
        updatedAt,
      });
    } else {
      const invoice = await tx.getInbound(of.refId);
      if (!invoice) return;
      const { partPayments: _parts, discountCents: _discount, ...rest } = invoice;
      await tx.updateInbound({ ...rest, ...money, updatedAt });
    }
  }

  /**
   * Zu einem Beleg mit Teilzahlungen ist eine Buchung dazugekommen. Bezahlt ist
   * er mit der letzten Zahlung: Hat die Nutzerin die Buchungen in anderer
   * Reihenfolge beantwortet, geht der Vermerk auf die jüngste über.
   */
  async function joined(tx: StoreTx, of: LinkedDocument): Promise<void> {
    const links = await linksOf(tx, of);
    const last = links.at(-1);
    const closing = links.find(({ link }) => !link.part);
    if (last && closing && closing.entry.bookingDate < last.entry.bookingDate) {
      const { discountCents, ...before } = closing.link;
      const { part: _part, ...after } = last.link;
      await tx.updateBankTransaction({
        ...closing.entry,
        resolution: { ...before, paid: false, part: true },
      });
      await tx.updateBankTransaction({
        ...last.entry,
        resolution: {
          ...after,
          paid: closing.link.paid,
          ...(discountCents ? { discountCents } : {}),
        },
      });
    }
    await noteMoney(tx, of);
  }

  /**
   * Von einem Beleg mit Teilzahlungen oder Skonto ist eine Buchung weggefallen.
   * War er mit den übrigen zusammen bezahlt, fehlt jetzt Geld: Die letzte Zahlung
   * ist nur noch eine Teilzahlung, und der Beleg ist wieder offen, wenn erst sie
   * ihn als bezahlt vermerkt hat. Gibt ihn zurück, wenn der Aufrufer die Zahlung
   * noch zurücknehmen muss (ohne `unpayWithin`).
   */
  async function parted(tx: StoreTx, of: LinkedDocument): Promise<LinkedDocument | null> {
    const closing = (await linksOf(tx, of)).find(({ link }) => !link.part);
    let unpaid: LinkedDocument | null = null;
    if (closing) {
      const { discountCents: _discount, ...link } = closing.link;
      await tx.updateBankTransaction({
        ...closing.entry,
        resolution: { ...link, paid: false, part: true },
      });
      const paid = await paidDocument(tx, of);
      if (closing.link.paid && paid?.paidAt === closing.entry.bookingDate) {
        const unpay = ctx.unpayWithin;
        if (unpay) await tolerate(() => unpay(tx, of.kind, of.refId));
        else unpaid = { kind: of.kind, refId: of.refId };
      }
    }
    await noteMoney(tx, of);
    return unpaid;
  }

  /** Die Rechnung oder der Beleg, wenn als bezahlt vermerkt. */
  async function paidDocument(tx: StoreTx, { kind, refId }: LinkedDocument) {
    const found = kind === 'invoice' ? await tx.getDocument(refId) : await tx.getInbound(refId);
    return found?.status === 'paid' ? found : null;
  }

  /** Ob diese Zuordnung den Beleg als bezahlt vermerkt: weder schon bezahlt noch nur ein Teil. */
  const closes = (candidate: Candidate) => candidate.open && !candidate.part;

  /** Ob die Rechnung Raten einer stornierten übernommen hat; das kann nur eine schon bezahlte. */
  async function hasTaken(tx: StoreTx, { kind, refId, open }: Candidate): Promise<boolean> {
    if (kind !== 'invoice' || open) return false;
    return !!(await tx.getDocument(refId))?.partPayments?.some(isTaken);
  }

  /** Die Buchung mit dem Beleg daran. Ein früheres Nein zu ihm ist damit erledigt. */
  function attached(
    current: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): BankTransaction {
    // Wieder zugeordnet: Das frühere Lösen spricht nicht mehr für eine Rückbuchung.
    const { declined, releasedAt: _releasedAt, releasedBy: _releasedBy, ...rest } = current;
    const { kind, refId, part, discountCents } = candidate;
    const still = (declined ?? []).filter((id) => id !== refId);
    return {
      ...rest,
      ...(still.length > 0 ? { declined: still } : {}),
      resolution: {
        kind,
        refId,
        by,
        at: ctx.stamp(),
        paid: closes(candidate),
        ...(part ? { part } : {}),
        ...(discountCents ? { discountCents } : {}),
      },
    };
  }

  /** Der Eintrag im Protokoll zu einer Zuordnung. */
  const linkDraft = (
    { id }: BankTransaction,
    { kind, refId, part, discountCents }: Candidate,
    by: 'auto' | 'user',
  ): AuditDraft => ({
    action: 'bank:link',
    documentId: kind === 'invoice' ? refId : null,
    payload: {
      id,
      kind,
      refId,
      by,
      ...(part ? { part } : {}),
      ...(discountCents ? { discount: true } : {}),
    },
  });

  /** Hängt den Beleg an die Buchung und schreibt Teilzahlungen und Skonto daran fort. */
  async function attach(
    tx: StoreTx,
    current: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): Promise<void> {
    await tx.updateBankTransaction(attached(current, candidate, by));
    const { kind, refId, part, discountCents } = candidate;
    if (part || discountCents || candidate.gotCents > 0 || (await hasTaken(tx, candidate)))
      await joined(tx, { kind, refId });
    const { action, documentId, payload } = linkDraft(current, candidate, by);
    await ctx.audit(tx, action, documentId, payload);
  }

  /**
   * Ob die Zuordnung nur Vermerk, Buchung und Protokoll ändert. Mit übernommenen
   * Raten oder einem abgegebenen Beleg gehört mehr dazu. Der Rest nach
   * Teilzahlungen ändert nicht mehr, wenn er die letzte Zahlung ist und am Beleg
   * schon steht, was `noteMoney` aus den Buchungen daran schriebe (`joined`).
   */
  function isPlain(
    entry: BankTransaction,
    { kind, refId, open, gotCents }: Candidate,
    state: BankState,
    bookings: ReadonlyMap<string, BankTransaction[]>,
  ): boolean {
    if (kind === 'inbound' && state.inbound.get(refId)?.handedOver) return false;
    if (kind === 'invoice' && state.takers.has(refId) && (gotCents > 0 || !open)) return false;
    if (gotCents === 0) return true;
    const links = linksIn(bookings.get(refId) ?? [], { kind, refId });
    const money: ReceivedMoney | undefined = (
      kind === 'invoice' ? state.documents : state.inbound
    ).get(refId);
    return (
      links.every((link) => link.entry.bookingDate <= entry.bookingDate) &&
      sameReceived(moneyOf(links), money ?? {})
    );
  }

  /**
   * Einfache Zuordnungen des Abgleichs auf einmal (`isPlain`), am Stand derselben
   * Transaktion: gleiche Prüfungen, gleicher Vermerk und gleiches Protokoll wie
   * einzeln. Was sich nicht vermerken lässt, bleibt offen. Gibt zurück, wie viele es sind.
   */
  async function attachAll(
    tx: StoreTx,
    bundle: NonNullable<BankContext['bundle']>,
    state: BankState,
    steps: readonly { entry: BankTransaction; candidate: Candidate }[],
  ): Promise<number> {
    const marks: PaidMark[] = [];
    const entries: BankTransaction[] = [];
    const drafts: AuditDraft[] = [];
    for (const { entry, candidate } of steps) {
      const { kind, refId: id, paidOn: paidAt } = candidate;
      if (closes(candidate)) {
        const draft = allowed(() =>
          bundle.paid(
            kind === 'invoice'
              ? { kind, doc: state.documents.get(id)!, paidAt }
              : { kind, invoice: state.inbound.get(id)!, paidAt, unitCount: state.unitCount },
          ),
        );
        if (!draft) continue;
        marks.push({ kind, id, paidAt, at: ctx.stamp() });
        drafts.push(draft);
      }
      entries.push(attached(entry, candidate, 'auto'));
      drafts.push(linkDraft(entry, candidate, 'auto'));
    }
    if (marks.length > 0) await tx.markPaid(marks);
    if (entries.length > 0) await tx.updateBankTransactions(entries);
    await bundle.auditAll(tx, drafts);
    return entries.length;
  }

  /**
   * Vermerkt die Zahlung, falls sie noch fehlt, und hängt den Beleg an die
   * Buchung. `false`, wenn beides nicht mehr zueinander passt, etwa weil die
   * Nutzerin die Buchung inzwischen anders beantwortet hat: Dann vermerkt
   * taxone nichts.
   */
  async function link(
    entry: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): Promise<boolean> {
    const pay = ctx.payWithin;
    if (pay) {
      // Prüfen, vermerken und zuordnen in einer Transaktion: Dazwischen kommt nichts.
      return store.transaction(async (tx) => {
        const current = await fitting(tx, entry, candidate, by);
        if (!current) return false;
        if (closes(candidate)) await pay(tx, candidate.kind, candidate.refId, candidate.paidOn);
        await attach(tx, current, candidate, by);
        return true;
      });
    }
    // Ohne diese Wege vermerkt markPaid in eigener Transaktion. Unmittelbar
    // vorher prüft taxone, ob Buchung und Beleg noch zueinander passen; ein
    // Abgleich mit vielen Schritten vermerkt so nichts mehr zu einer Buchung,
    // die die Nutzerin seit seinem Beginn beantwortet hat.
    if (!(await store.transaction((tx) => fitting(tx, entry, candidate, by)))) return false;
    if (closes(candidate)) {
      if (candidate.kind === 'invoice') await ctx.markPaid(candidate.refId, candidate.paidOn);
      else await ctx.markInboundPaid(candidate.refId, { paidAt: candidate.paidOn });
    }
    return store.transaction(async (tx) => {
      const current = await tx.getBankTransaction(entry.id);
      if (!current || current.resolution) return false;
      await attach(tx, current, candidate, by);
      return true;
    });
  }

  /**
   * Löst die Zuordnung einer Buchung und vermerkt es. Die Buchung steht danach
   * wieder als Frage da. Von selbst ordnet taxone ihr den Beleg nicht wieder zu,
   * sonst wäre er beim nächsten Abgleich gleich wieder bezahlt; die Frage bietet
   * ihn als „Doch: …" an (`againOf`). Hing sie an einem Beleg, vermerkt taxone,
   * wann und wie (`releasedAt`, `releasedBy`, ohne Angabe wie `by`): Das spricht
   * dafür, dass eine Rückbuchung sie zurückbucht. Ins Protokoll geht `by`. Gibt
   * wie `parted` den Beleg zurück, dessen Zahlung der Aufrufer noch zurücknehmen muss.
   */
  async function release(
    tx: StoreTx,
    current: BankTransaction,
    by: 'auto' | 'user',
    releasedBy: 'auto' | 'user' = by,
  ): Promise<LinkedDocument | null> {
    const resolution = current.resolution;
    if (!resolution) return null;
    const { resolution: _resolution, ...rest } = current;
    const link = linkOf(current);
    const refused = link ? [link.refId] : [];
    const released: BankTransaction = {
      ...rest,
      ...(refused.length > 0 || rest.declined
        ? { declined: [...new Set([...(rest.declined ?? []), ...refused])] }
        : {}),
      ...(refused.length > 0 ? { releasedAt: ctx.stamp(), releasedBy } : {}),
    };
    await tx.updateBankTransaction(released);
    await ctx.audit(tx, 'bank:undo', null, { id: current.id, kind: resolution.kind, by });
    return link && (link.part || link.discountCents) ? parted(tx, link) : null;
  }

  /**
   * Ob eine Rückbuchung über den Betrag der Buchung, nicht vor ihr und ohne
   * andere Bankverbindung, ihr Gegenstück noch sucht oder schon diese Buchung
   * hat (`reversalPairs`). Nur dann kann „Lösen" dem Hinweis folgen, die Zahlung
   * zurückzunehmen; sonst hat die Nutzerin bloß gelöst, etwa zum Umhängen.
   */
  async function hinted(tx: StoreTx, current: BankTransaction): Promise<boolean> {
    const iban = ibanKey(current.counterpartyIban);
    const reversals = (await tx.findBankTransactions({ by: 'reversals' })).filter((other) => {
      const named = ibanKey(other.counterpartyIban);
      return (
        other.amountCents === -current.amountCents &&
        other.bookingDate >= current.bookingDate &&
        !(iban && named && named !== iban)
      );
    });
    if (reversals.length === 0) return false;
    const { pairs } = await openState(tx, await ctx.settingsOf(tx), reversals);
    return reversals.some((reversal) => (pairs.get(reversal.id)?.id ?? current.id) === current.id);
  }

  /**
   * Zuordnungen, die nicht mehr stimmen, löst taxone beim Abgleich: Die Zahlung
   * am Beleg ist von Hand zurückgenommen (der Beleg ist wieder offen, aussortiert
   * oder gelöscht), oder die Frage an die betreuende Stelle gibt es nicht mehr.
   * Sonst bliebe die Buchung erledigt, und niemand fragte mehr nach ihr. Eine
   * Teilzahlung bleibt an einem offenen Beleg; ist er storniert, ohne je bezahlt
   * zu sein, oder aussortiert, fragt taxone neu nach dem Geld.
   *
   * Gelesen wird nur, was davon betroffen sein kann: Zuordnungen ohne Zahlung am
   * Beleg und Fragen an die betreuende Stelle.
   */
  async function releaseStale(tx: StoreTx): Promise<void> {
    const unpaid = await tx.findBankTransactions({ by: 'unpaid' });
    const ids = unpaid
      .map(linkOf)
      .flatMap((link) => (link?.kind === 'invoice' ? [link.refId] : []));
    const documents = ids.length > 0 ? await tx.findDocuments({ by: 'ids', ids }) : [];
    const byId = new Map(documents.map((doc) => [doc.id, doc]));
    const partly = unpaid.flatMap((entry) => {
      const link = linkOf(entry);
      return link?.kind === 'inbound' && link.part ? [link.refId] : [];
    });
    const inbound = partly.length > 0 ? await tx.findInbound({ by: 'ids', ids: partly }) : [];
    const stillOpen = new Set(inbound.filter(inboundIsOpen).map(({ id }) => id));
    for (const entry of unpaid) {
      const resolution = linkOf(entry);
      if (!resolution) continue;
      // Eine stornierte Rechnung behält ihre Buchung. Einen Beleg aussortieren oder
      // löschen geht nur, solange er unbezahlt ist: Dann gehört sie nicht mehr zu ihm.
      const doc = resolution.kind === 'invoice' ? byId.get(resolution.refId) : undefined;
      const stale = resolution.part
        ? resolution.kind === 'inbound'
          ? !stillOpen.has(resolution.refId)
          : doc?.status === 'cancelled' && !doc.paidAt
        : resolution.kind === 'inbound' || (doc?.kind === 'invoice' && doc.status === 'open');
      if (stale) await release(tx, entry, 'auto');
    }
    const asked = await tx.findBankTransactions({ by: 'advisor' });
    if (asked.length > 0) {
      const questions = new Set((await tx.listQuestions()).map((question) => question.id));
      for (const entry of asked) {
        if (entry.resolution?.kind === 'advisor' && !questions.has(entry.resolution.questionId))
          await release(tx, entry, 'auto');
      }
    }
  }

  /**
   * Was der Abgleich von selbst zuordnet: die älteste Buchung zuerst, jeden
   * Beleg höchstens einmal.
   */
  function planOf(state: BankState): { entry: BankTransaction; candidate: Candidate }[] {
    const taken = new Set<string>();
    const steps: { entry: BankTransaction; candidate: Candidate }[] = [];
    for (const entry of state.entries.filter((item) => !item.resolution).sort(byBooking)) {
      const verdict = judge(entry, state, taken);
      if (verdict.kind !== 'auto') continue;
      taken.add(verdict.candidate.refId);
      steps.push({ entry, candidate: verdict.candidate });
    }
    return steps;
  }

  /** Löst, was nicht mehr stimmt, und liest den Stand dazu; `null`, wenn keine Buchung offen ist. */
  async function settleState(tx: StoreTx): Promise<BankState | null> {
    await releaseStale(tx);
    const open = await tx.findBankTransactions({ by: 'open' });
    return open.length === 0 ? null : openState(tx, await ctx.settingsOf(tx), open);
  }

  /**
   * Die Bank hat zurückgebucht: Rückbuchung und Gegenstück (`pairs`) sind damit
   * erledigt. Hing das Gegenstück an einer Rechnung oder einem Beleg und hat erst
   * diese Zuordnung die Zahlung vermerkt (`paidByLink`), nimmt taxone die Zahlung
   * zurück: Das Geld ist nicht mehr da. Hing es an einer stornierten Rechnung,
   * vermerkt taxone ihr Geld am Tag der Rückbuchung als zurückgezahlt (`refundsOf`,
   * wie `markRefunded`); war es nur eine von mehreren Zahlungen, vermerkt es, wie
   * viel bleibt (`keptCents`). Das gilt auch, wenn eine neue Rechnung es übernommen hat oder es
   * einer anderen zugeordnet ist („Gehört zu …"); deren Zahlung bleibt, die Frage
   * nennt sie. Ist die andere storniert und trägt noch seinen Tag, vermerkt
   * taxone es dort mit. Geld mit anderem Zahlungstag bleibt. Hat die Nutzerin das
   * Gegenstück anders beantwortet (gehört nicht zum Betrieb, Frage an die
   * betreuende Stelle), bleibt ihre Antwort.
   */
  async function reverse(id: string): Promise<void> {
    const unmark = await store.transaction(async (tx) => {
      const current = await tx.getBankTransaction(id);
      if (!current) throw new TaxoneError('Diese Buchung gibt es nicht.');
      if (current.resolution) throw new TaxoneError('Diese Buchung ist schon erledigt.');
      const state = await stateOf(tx, current);
      const partner = state.pairs.get(id);
      if (!current.reversal && !partner)
        throw new TaxoneError('Diese Buchung hat die Bank nicht zurückgebucht.');
      const at = ctx.stamp();
      const before = partner?.resolution;
      let unmark: LinkedDocument | null = null;
      // Eine andere Antwort der Nutzerin zum Gegenstück bleibt stehen.
      const answered = before?.kind === 'private' || before?.kind === 'advisor';
      if (partner && !answered) {
        const paid = paidByLink(partner, state);
        const refunds = paid ? [] : refundsOf(partner, state);
        const link = linkOf(partner);
        const doc = link?.kind === 'invoice' ? state.documents.get(link.refId) : undefined;
        const left = doc?.status === 'cancelled' ? leftAfter(doc, partner) : 0;
        await tx.updateBankTransaction({
          ...partner,
          resolution: { kind: 'reversed', at, refId: id },
        });
        const unpay = ctx.unpayWithin;
        if (paid && unpay) await tolerate(() => unpay(tx, paid.kind, paid.refId));
        else unmark = paid;
        if (link?.part || link?.discountCents) unmark ??= await parted(tx, link);
        // Der Tag der Rückbuchung; vor der Zahlung liegt er nur, wenn sie von Hand später vermerkt ist.
        const day = (current.reversal ? current : partner).bookingDate;
        // Der Rest gehört weiter der Kundin: An der Rechnung und wo sonst dasselbe Geld vermerkt ist.
        const partly = left > 0 && doc ? [doc.id, ...refunds.map(({ money }) => money.id)] : [];
        // Dort zählen seine Raten, wie sie jetzt sind, und dazu die eigenen.
        const parts = partly.length > 1 ? (await tx.getDocument(partly[0]!))?.partPayments : [];
        for (const refId of new Set(partly)) {
          const refund = await tx.getDocument(refId);
          if (!refund) continue;
          const { partPayments: _parts, ...rest } = refund;
          const own = withoutTaken(refund);
          const kept: Document =
            refId === doc?.id
              ? { ...refund, keptCents: left }
              : {
                  ...rest,
                  ...withTaken(own.partPayments ?? [], parts ?? [], left),
                  keptCents: left + partPaidCents(own),
                };
          await tx.updateDocument({ ...kept, updatedAt: ctx.stamp() });
          await ctx.audit(tx, 'invoice:partly-refunded', refund.id, { number: refund.number });
        }
        for (const { money } of left > 0 ? [] : refunds) {
          // Neu gelesen: Eben ist vielleicht ein Skonto oder eine Teilzahlung weggefallen. So viel
          // Geld war trotzdem da, falls die Nutzerin den Vermerk zurücknimmt.
          const refund = await tx.getDocument(money.id);
          if (!refund?.paidAt || refund.refundedAt || day < refund.paidAt) continue;
          const got = receivedCents(money);
          await tx.updateDocument({
            ...refund,
            ...(got === receivedCents(refund) ? {} : { keptCents: got }),
            refundedAt: day,
            updatedAt: ctx.stamp(),
          });
          await ctx.audit(tx, 'invoice:refunded', refund.id, {
            number: refund.number,
            refundedAt: day,
          });
        }
      }
      await tx.updateBankTransaction({
        ...current,
        resolution: { kind: 'reversed', at, refId: partner?.id ?? '' },
      });
      await ctx.audit(tx, 'bank:reversed', null, {
        id,
        pairId: partner?.id ?? null,
        ...(before ? { pairKind: before.kind } : {}),
      });
      return unmark;
    });
    if (unmark?.kind === 'invoice') await tolerate(() => ctx.markUnpaid(unmark.refId));
    else if (unmark?.kind === 'inbound') await tolerate(() => ctx.unmarkInboundPaid(unmark.refId));
  }

  /** Ändert eine offene Buchung und vermerkt es. */
  function patch(
    id: string,
    action: string,
    change: (current: BankTransaction) => BankTransaction,
  ): Promise<void> {
    return store.transaction(async (tx) => {
      const current = await tx.getBankTransaction(id);
      if (!current) throw new TaxoneError('Diese Buchung gibt es nicht.');
      if (current.resolution) throw new TaxoneError('Diese Buchung ist schon erledigt.');
      await tx.updateBankTransaction(change(current));
      await ctx.audit(tx, action, null, { id });
    });
  }

  /**
   * Übernimmt die Buchungen, die taxone noch nicht kennt, und gleicht danach ab.
   * Was vielleicht schon da ist, kommt mit einer Frage dazu (`sortArrivals`).
   */
  async function take(read: {
    format: BankImport['format'];
    camt?: BankStatementRead['camt'];
    lines: readonly BankLine[];
    skipped: number;
  }): Promise<BankImport> {
    const today = ctx.today();
    const arrivals: { base: string; line: BankLine }[] = [];
    let future = 0;
    for (const line of read.lines.map(withRealValueDate)) {
      // Ein Tag in der Zukunft kann kein Zahlungstag sein, einer im Jahr 1 auch nicht (TX1-PFL-003).
      if (line.bookingDate > today || !isPlausibleDate(line.bookingDate)) {
        future += 1;
        continue;
      }
      // Ohne eigenes Konto und Kennung der Bank: Nicht jeder Auszug nennt sie.
      const base = await sha256Hex(
        canonicalJson({
          date: line.bookingDate,
          cents: line.amountCents,
          party: line.counterparty,
          iban: line.counterpartyIban ?? '',
          purpose: line.purpose,
        }),
      );
      arrivals.push({ base, line });
    }
    const { added, suspected } = await store.transaction(async (tx) => {
      // Nur Buchungen derselben Tage können dieselben sein. Ob der Auszug einen früheren
      // wiederholt, zeigen auch die Tage dazwischen (`sortArrivals`).
      const days = arrivals.map(({ line }) => line.bookingDate).sort();
      const [from, to] = [days[0], days.at(-1)];
      const stored = from && to ? await tx.findBankTransactions({ by: 'period', from, to }) : [];
      const counts = new Map<string, number>();
      for (const { fingerprint } of stored) {
        const base = fingerprintBase(fingerprint);
        const nth = Number(fingerprint.slice(base.length + 1)) || 0;
        counts.set(base, Math.max(counts.get(base) ?? 0, nth));
      }
      const importedAt = ctx.stamp();
      const wholeDays = !read.camt || read.camt === '053';
      const kind = read.camt
        ? (`camt.${read.camt}` as const)
        : read.format === 'fetch'
          ? 'fetch'
          : 'csv';
      const sorted = sortArrivals(arrivals, stored, { kind, wholeDays });
      const sourceId = sorted.sourceId ?? newId();
      const fresh = sorted.lines
        .filter(({ known }) => !known)
        .map(({ base, line, suspect }): BankTransaction => {
          // Zwei gleiche Buchungen am selben Tag sind zwei Buchungen.
          const nth = (counts.get(base) ?? 0) + 1;
          counts.set(base, nth);
          return {
            id: newId(),
            fingerprint: `${base}#${nth}`,
            importedAt,
            sourceId,
            statementKind: kind,
            ...line,
            ...(suspect ? { duplicateOf: suspect.duplicateOf ?? suspect.id } : {}),
          };
        });
      await tx.insertBankTransactions(fresh);
      const suspected = fresh.filter((entry) => entry.duplicateOf).length;
      await ctx.audit(tx, 'bank:import', null, {
        format: read.format,
        lines: arrivals.length,
        added: fresh.length,
        ...(suspected > 0 ? { suspected } : {}),
      });
      return { added: fresh.length, suspected };
    });
    const { matched } = await api.settleBank();
    const questions = await api.getBankQuestionCount();
    return {
      format: read.format,
      lines: arrivals.length,
      added,
      known: arrivals.length - added,
      ...(suspected > 0 ? { suspected } : {}),
      skipped: read.skipped + future,
      matched,
      questions,
    };
  }

  const api = {
    /**
     * Liest einen Kontoauszug und übernimmt die Buchungen, die taxone noch nicht
     * kennt. `null`, wenn die Datei kein Kontoauszug ist: Dann ist sie
     * vielleicht ein Beleg. Ein Auszug, den taxone nicht übernimmt (über 5 MB
     * oder 5.000 Buchungen, kaputt, unbekannter Aufbau), kommt als `{ refused }`
     * mit dem Satz für die Nutzerin zurück: Er ist kein Beleg.
     */
    async importBankFile(file: { bytes: Uint8Array }): Promise<BankImport | BankRefusal | null> {
      const read = inspectBankStatement(file.bytes);
      if (!read) return null;
      if ('refused' in read)
        return { refused: bankRefusalText(read.refused), reason: read.refused };
      return take(read);
    },

    /**
     * Übernimmt einen Auszug, den die Host-Anwendung schon gelesen hat
     * (`inspectBankStatement`), etwa um vorher Format und Konto zu prüfen.
     */
    importBankRead: (read: BankStatementRead): Promise<BankImport> => take(read),

    /** Wie `importBankFile`, aber ein Auszug, den taxone nicht übernimmt, gibt `null`. */
    async importBankStatement(file: { bytes: Uint8Array }): Promise<BankImport | null> {
      const result = await api.importBankFile(file);
      return result && 'refused' in result ? null : result;
    },

    /**
     * Buchungen, die die Host-Anwendung selbst bei der Bank abgerufen hat (etwa
     * über FinTS). Sie laufen durch dieselbe Prüfung und denselben Abgleich wie
     * ein hineingeworfener Auszug; Überschneidungen mit früheren Abrufen zählen
     * nur einmal.
     */
    async importBankLines(input: BankLinesInput): Promise<BankImport> {
      const data = parse(linesSchema, input);
      const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();
      return take({
        format: 'fetch',
        skipped: 0,
        lines: data.lines.map((line) => {
          const iban = ibanKey(line.counterpartyIban);
          const account = ibanKey(line.accountIban);
          const bankRef = squeeze(line.bankRef ?? '');
          return {
            bookingDate: line.bookingDate,
            ...(line.valueDate ? { valueDate: line.valueDate } : {}),
            amountCents: line.amountCents,
            counterparty: squeeze(line.counterparty),
            ...(iban ? { counterpartyIban: iban } : {}),
            purpose: squeeze(line.purpose),
            ...(account ? { accountIban: account } : {}),
            ...(bankRef ? { bankRef } : {}),
          };
        }),
      });
    },

    /**
     * Ordnet zu, was eindeutig ist. Läuft nach jedem Auszug und immer dann, wenn
     * sich an einem Beleg etwas geändert hat: Ein Beleg, der nach dem Auszug
     * hereinkommt, findet so seine Buchung. Zuordnungen, die nicht mehr
     * stimmen, löst er vorher.
     */
    async settleBank(): Promise<{ matched: number }> {
      const pay = ctx.payWithin;
      if (pay) {
        // Lösen, prüfen, vermerken und zuordnen in einer Transaktion: Dazwischen
        // kommt nichts, und gelesen wird einmal, nicht je Zuordnung.
        return store.transaction(async (tx) => {
          const state = await settleState(tx);
          if (!state) return { matched: 0 };
          const plan = planOf(state);
          const { bundle } = ctx;
          const bookings = bookingsByRef(state.entries);
          const plain = plan.filter(
            ({ entry, candidate }) => !!bundle && isPlain(entry, candidate, state, bookings),
          );
          let matched = bundle ? await attachAll(tx, bundle, state, plain) : 0;
          const bundled = new Set(plain);
          const single = plan.filter((step) => !bundled.has(step)).slice(0, MAX_SINGLE_STEPS);
          for (const { entry, candidate } of single) {
            // Ein Weg, der den Vermerk ablehnt, prüft vor dem Schreiben: Dann bleibt die Buchung offen.
            await tolerate(async () => {
              if (closes(candidate))
                await pay(tx, candidate.kind, candidate.refId, candidate.paidOn);
              await attach(tx, entry, candidate, 'auto');
              matched += 1;
            });
          }
          return { matched };
        });
      }
      const plan = await store.transaction(async (tx) => {
        const state = await settleState(tx);
        return state ? planOf(state) : [];
      });
      let matched = 0;
      for (const step of plan) {
        await tolerate(async () => {
          // Was die Nutzerin seit dem Plan anders beantwortet hat, zählt nicht.
          if (await link(step.entry, step.candidate, 'auto')) matched += 1;
        });
      }
      return { matched };
    },

    getBankList(): Promise<BankList> {
      return store.transaction(async (tx) => {
        const open = await tx.findBankTransactions({ by: 'open' });
        const summary = await tx.getBankSummary(DONE_SHOWN);
        return listOf(await openState(tx, await ctx.settingsOf(tx), open, summary.recent), summary);
      });
    },

    /** So viele Fragen wie in `getBankList`, ohne die Liste aufzubauen: für die Zahl am Menüpunkt. */
    getBankQuestionCount(): Promise<number> {
      return store.transaction(async (tx) => bankQuestionCount(tx, await ctx.settingsOf(tx)));
    },

    async answerBank(id: string, input: BankAnswer): Promise<BankList> {
      const answer = parse(answerSchema, input);
      const { entry, verdict, again } = await store.transaction(async (tx) => {
        const found = await tx.getBankTransaction(id);
        if (!found) throw new TaxoneError('Diese Buchung gibt es nicht.');
        if (found.resolution) throw new TaxoneError('Diese Buchung ist schon erledigt.');
        const state = await stateOf(tx, found);
        return { entry: found, verdict: judge(found, state), again: againOf(found, state) };
      });
      if (verdict.kind === 'duplicate' && (answer.type === 'link' || answer.type === 'decline')) {
        if (answer.type === 'link' && answer.refId !== entry.duplicateOf) {
          throw new TaxoneError(
            'Das passt nicht mehr zu dieser Buchung. Bitte laden Sie die Seite neu.',
          );
        }
        if (answer.type === 'link') {
          await patch(id, 'bank:duplicate', (current) => ({
            ...current,
            resolution: { kind: 'duplicate', at: ctx.stamp() },
          }));
        } else {
          // Zwei Buchungen: Ab jetzt gehört diese wie jede andere zu einem Beleg.
          await patch(id, 'bank:distinct', ownBooking);
          await api.settleBank();
        }
        return api.getBankList();
      }
      const offered =
        verdict.kind === 'choose'
          ? verdict.candidates
          : verdict.kind === 'missing' || verdict.kind === 'duplicate'
            ? []
            : [verdict.candidate];

      if (answer.type === 'link') {
        // Angeboten ist der Vorschlag oder, als „Doch: …", ein früher abgelehnter oder gelöster Beleg.
        const candidate =
          (verdict.kind === 'pending'
            ? undefined
            : offered.find((item) => item.id === answer.refId)) ??
          again.find((item) => item.id === answer.refId);
        if (!candidate || !(await link(entry, candidate, 'user'))) {
          throw new TaxoneError(
            'Das passt nicht mehr zu dieser Buchung. Bitte laden Sie die Seite neu.',
          );
        }
        // Mit der Teilzahlung ist weniger offen: Das kann genau der Betrag einer anderen Buchung sein.
        if (candidate.part) await api.settleBank();
      } else if (answer.type === 'decline') {
        if (offered.length === 0)
          throw new TaxoneError('Zu dieser Buchung gibt es keinen Vorschlag.');
        await patch(id, 'bank:decline', (current) => ({
          ...current,
          declined: [
            ...new Set([...(current.declined ?? []), ...offered.map((item) => item.refId)]),
          ],
        }));
      } else if (answer.type === 'private') {
        await patch(id, 'bank:private', (current) => ({
          ...ownBooking(current),
          resolution: { kind: 'private', at: ctx.stamp() },
        }));
      } else if (answer.type === 'reversed') {
        await reverse(id);
      } else {
        const question = await ctx.askAdvisor({ text: advisorText(entry) });
        await patch(id, 'bank:advisor', (current) => ({
          ...ownBooking(current),
          resolution: { kind: 'advisor', at: ctx.stamp(), questionId: question.id },
        }));
      }
      return api.getBankList();
    },

    /**
     * Nimmt eine Zuordnung zurück. Hat sie die Zahlung vermerkt, wird auch der
     * Vermerk zurückgenommen. Die Buchung steht danach wieder als Frage da; von
     * selbst ordnet taxone ihr denselben Beleg nicht wieder zu, die Frage bietet
     * ihn aber als „Doch: …" an.
     */
    async undoBank(id: string): Promise<BankList> {
      // Zuerst die Zuordnung lösen, dann den Vermerk oder die Frage zurücknehmen:
      // So sieht kein Abgleich dazwischen einen Beleg, der offen ist und doch eine Buchung hat.
      const { resolution, unmark, withdraw } = await store.transaction(async (tx) => {
        const current = await tx.getBankTransaction(id);
        const found = current?.resolution;
        if (!current || !found) throw new TaxoneError('Diese Buchung ist nicht zugeordnet.');
        let unmark = false;
        let withdraw = false;
        const link = linkOf(current);
        const paidBy = link?.paid ? link : null;
        if (paidBy) {
          // Den Vermerk nimmt taxone nur zurück, solange es noch der von dieser Buchung ist.
          // Hat die Nutzerin die Zahlung inzwischen mit anderem Tag neu vermerkt, bleibt ihr Vermerk.
          unmark = (await paidDocument(tx, paidBy))?.paidAt === current.bookingDate;
        }
        // Nimmt das Lösen die Zahlung zurück, solange eine Rückbuchung über den Betrag ihr Gegenstück
        // noch sucht oder schon diese Buchung hat, folgt es dem Hinweis dazu: Es zählt wie eine am Beleg zurückgenommene Zahlung
        // (`releasedBy`), gleich wer zugeordnet hat. Sonst hat die Nutzerin bloß gelöst, etwa zum Umhängen.
        const followed = unmark && (await hinted(tx, current));
        // Mit einer Teilzahlung fällt auch der Vermerk der letzten Zahlung weg.
        if (await release(tx, current, 'user', followed ? 'auto' : 'user')) unmark = true;
        const unpay = ctx.unpayWithin;
        if (paidBy && unmark && unpay) {
          // Lösen und Rücknahme in einem Schritt.
          await tolerate(() => unpay(tx, paidBy.kind, paidBy.refId));
          unmark = false;
        } else if (found.kind === 'advisor') {
          // Zwei gleiche Buchungen teilen sich eine Frage. Sie bleibt, solange noch eine daran hängt.
          withdraw = !(await tx.findBankTransactions({ by: 'advisor' })).some(
            (other) =>
              other.id !== id &&
              other.resolution?.kind === 'advisor' &&
              other.resolution.questionId === found.questionId,
          );
        } else if (found.kind === 'reversed' && found.refId) {
          // Mit „Zurückgebucht" erledigte Paare löst taxone zusammen; beide stehen wieder als Frage da.
          // Eine dabei zurückgenommene Zahlung bleibt zurückgenommen.
          const partner = await tx.getBankTransaction(found.refId);
          if (partner?.resolution?.kind === 'reversed' && partner.resolution.refId === id) {
            await release(tx, partner, 'user');
          }
        }
        return { resolution: found, unmark, withdraw };
      });
      if (unmark && resolution.kind === 'invoice') {
        await tolerate(() => ctx.markUnpaid(resolution.refId));
      } else if (unmark && resolution.kind === 'inbound') {
        await tolerate(() => ctx.unmarkInboundPaid(resolution.refId));
      } else if (withdraw && resolution.kind === 'advisor') {
        await tolerate(() => ctx.withdrawQuestion(resolution.questionId));
      }
      return api.getBankList();
    },
  };
  return api;
}
