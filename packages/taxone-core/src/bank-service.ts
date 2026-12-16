// Anwendungsfälle zum Kontoauszug (./bank.ts). Teil des Service aus ./service.ts.
//
// Der Ablauf: Auszug hineinwerfen, taxone liest die Buchungen und ordnet zu, was
// eindeutig ist. Zum Rest stellt es je Buchung eine Frage. Eindeutig heißt:
// gleicher Betrag und dazu die Rechnungsnummer im Verwendungszweck oder die
// Bankverbindung des Belegs. Ein passender Name allein reicht nur für einen
// Vorschlag, den die Nutzerin bestätigt.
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
  mentionsNumber,
  namesMatch,
  numberFinder,
  purposeKey,
  sameIban,
  type BankLine,
  type BankResolution,
  type BankStatementRefusal,
  type BankTransaction,
  type PurposeKey,
} from './bank';
import { rewriteFamily, unclaimedPaymentOf } from './checks';
import { addDays, fmtDate, isIsoDate, type IsoDate } from './dates';
import { TaxoneError } from './errors';
import { canonicalJson, sha256Hex } from './hash';
import {
  fmtInboundAmount,
  inboundEuroCents,
  inboundIsOpen,
  inboundMissing,
  type InboundInvoice,
} from './inbound';
import { fmtEUR, type Cents } from './money';
import type { AdvisorQuestion } from './questions';
import type { Store, StoreTx } from './store';
import type { Document, Settings } from './types';
import { newId, parse } from './util';

/** Eine Zahlung kann ein paar Tage vor dem Rechnungsdatum liegen (Vorkasse, Kartenzahlung). */
const EARLY_DAYS = 3;
/** So weit dürfen ein von Hand vermerkter Zahlungstag und der Tag der Buchung auseinanderliegen. */
const NEAR_DAYS = 10;
const DONE_SHOWN = 30;

// ----- Was die Oberfläche bekommt ------------------------------------------------

export interface BankCandidate {
  kind: 'invoice' | 'inbound';
  id: string;
  title: string;
  sub: string;
  amountCents: Cents;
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
  candidates: BankCandidate[];
  /** Ein Hinweis, etwa wenn die Rechnungsnummer genannt ist, der Betrag aber nicht passt. */
  note?: string;
  /**
   * Belege, die die Nutzerin zu dieser Buchung abgelehnt oder von ihr gelöst hat
   * und die noch passen: eine zweitrangige Antwort „Doch: …" (`link` mit ihrer
   * Kennung). Von selbst ordnet taxone sie nicht wieder zu. Fehlt, wenn es keine gibt.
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
  /** Nicht übernommen: unlesbar, fremde Währung, nur vorgemerkt. */
  skipped: number;
  /** Von selbst zugeordnet. */
  matched: number;
  /** Offene Fragen danach. */
  questions: number;
}

/**
 * Ein Kontoauszug, den taxone erkennt, aber nicht übernimmt (zu groß). Die Datei
 * ist kein Beleg; `refused` ist der Satz für die Nutzerin.
 */
export interface BankRefusal {
  refused: string;
}

/** „5000" als „5.000". */
const thousands = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Was taxone sagt, wenn ein Auszug über den Grenzen liegt. */
export function bankRefusalText(reason: BankStatementRefusal['refused']): string {
  return reason === 'lines'
    ? `Der Kontoauszug hat mehr als ${thousands(MAX_STATEMENT_LINES)} Buchungen. Bitte laden Sie einen kürzeren Zeitraum herunter.`
    : `Der Kontoauszug ist größer als ${MAX_STATEMENT_BYTES / (1024 * 1024)} MB. Bitte laden Sie einen kürzeren Zeitraum herunter.`;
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
      }),
    )
    .max(MAX_STATEMENT_LINES, 'Das sind zu viele Buchungen auf einmal.'),
});
export type BankLinesInput = z.input<typeof linesSchema>;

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
  /** Noch nicht als bezahlt vermerkt. */
  open: boolean;
  /** Es fehlt nichts mehr, um die Zahlung zu vermerken. */
  complete: boolean;
  /** Rechnungsnummer im Verwendungszweck oder dieselbe Bankverbindung. */
  strong: boolean;
  named: boolean;
}

interface BankState {
  entries: BankTransaction[];
  documents: Map<string, Document>;
  inbound: Map<string, InboundInvoice>;
  /**
   * Je Betrag die Rechnungen und die Belege vom Stapel, in der Reihenfolge des
   * Speichers: Eine Buchung sieht so nur die Belege mit ihrem Betrag an.
   */
  invoicesByCents: Map<Cents, Document[]>;
  inboundByCents: Map<Cents, InboundInvoice[]>;
  /**
   * Belege, an denen schon eine Buchung hängt, und Rechnungen, die das Geld
   * einer stornierten mit Buchung tragen (`paidRewrites`).
   */
  linked: Set<string>;
  /** Je stornierte Rechnung mit Buchung die bezahlten neu geschriebenen. */
  rewrites: Map<string, Document[]>;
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

type Verdict =
  | { kind: 'auto' | 'confirm' | 'pending'; candidate: Candidate }
  | { kind: 'choose'; candidates: Candidate[] }
  | { kind: 'missing'; note?: string };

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
const BY_REFERENCE = 4;
const BY_RELEASE = 2;
const BY_COUNTERPART = 1;

/** Eine Buchung, die eine Rückbuchung zurückbuchen kann, einmal aufbereitet. */
interface Original {
  entry: BankTransaction;
  iban: string;
  /** Der Verwendungszweck, nur Großbuchstaben und Ziffern. */
  purpose: string;
  /** Die Nummer des Belegs, an dem die Buchung hängt. */
  number: string | null | undefined;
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
}

function addTo(map: Map<string, Original[]>, key: string, item: Original): void {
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
 * (`BY_COUNTERPART`). Spricht für zwei gelöste gleich viel, zählt eine, deren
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
      };
      buckets.set(entry.amountCents, bucket);
    }
    const item: Original = {
      entry,
      iban: ibanKey(entry.counterpartyIban),
      purpose: purposeKey(entry.purpose).compact,
      number: numberOf(entry),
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
  }
  const finders = new Map<string, ((purpose: PurposeKey) => boolean) | null>();
  const names = (purpose: PurposeKey, number: string) => {
    let finds = finders.get(number);
    if (finds === undefined) finders.set(number, (finds = numberFinder(number)));
    return finds?.(purpose) ?? false;
  };
  for (const reversal of reversals.filter((entry) => !pairs.has(entry.id)).sort(byBooking)) {
    const bucket = buckets.get(-reversal.amountCents);
    if (!bucket) continue;
    const iban = ibanKey(reversal.counterpartyIban);
    const purpose = purposeKey(reversal.purpose);
    const named = [...bucket.byNumber.keys()].filter((number) => names(purpose, number));
    const weightOf = (item: Original) => {
      const samePurpose = purpose.compact !== '' && item.purpose === purpose.compact;
      return (
        (samePurpose || (!!item.number && named.includes(item.number)) ? BY_REFERENCE : 0) |
        (item.releasedAt ? BY_RELEASE : 0) |
        ((iban && item.iban) || samePurpose ? BY_COUNTERPART : 0)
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
        BY_REFERENCE | (bucket.released.length > 0 ? BY_RELEASE : 0) | BY_COUNTERPART,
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

/** Was ein Aufrufer schon gelesen hat; `loadState` liest es nicht noch einmal. */
interface Loaded {
  entries?: BankTransaction[];
  documents?: Document[];
  inbound?: InboundInvoice[];
}

async function loadState(tx: StoreTx, settings: Settings, loaded: Loaded = {}): Promise<BankState> {
  const entries = loaded.entries ?? (await tx.listBankTransactions());
  const documents = loaded.documents ?? (await tx.listDocuments());
  const documentMap = new Map(documents.map((doc) => [doc.id, doc]));
  const linked = new Set<string>();
  const released = new Set<string>();
  const cancelled: string[] = [];
  for (const entry of entries) {
    const resolution = entry.resolution;
    if (resolution && (resolution.kind === 'invoice' || resolution.kind === 'inbound')) {
      linked.add(resolution.refId);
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
  const inbound = loaded.inbound ?? (await tx.listInbound());
  const inboundMap = new Map(inbound.map((invoice) => [invoice.id, invoice]));
  /** Die Nummer des Belegs, an dem eine Buchung hängt: Auf sie kann eine Rückbuchung verweisen. */
  const numberOf = ({ resolution }: BankTransaction) =>
    resolution?.kind === 'invoice'
      ? documentMap.get(resolution.refId)?.number
      : resolution?.kind === 'inbound'
        ? inboundMap.get(resolution.refId)?.invoiceNumber
        : undefined;
  const { pairs, loose } = reversalPairs(entries, numberOf);
  return {
    entries,
    documents: documentMap,
    inbound: inboundMap,
    invoicesByCents: byCents(documents, (doc) =>
      doc.kind === 'invoice' ? doc.totals?.grossCents : undefined,
    ),
    inboundByCents: byCents(inbound, inboundEuroCents),
    linked,
    rewrites,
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

/** Belege mit demselben Betrag, die zu der Buchung gehören könnten. */
function candidatesOf(
  entry: BankTransaction,
  state: BankState,
  taken: ReadonlySet<string>,
): Candidate[] {
  const skip = (id: string) =>
    state.linked.has(id) || taken.has(id) || (entry.declined ?? []).includes(id);
  const result: Candidate[] = [];
  if (entry.amountCents > 0) {
    // Geldeingang: eine eigene Rechnung, offen oder von Hand schon als bezahlt vermerkt.
    for (const doc of state.invoicesByCents.get(entry.amountCents) ?? []) {
      if (doc.kind !== 'invoice' || !doc.number || skip(doc.id)) continue;
      if (doc.status !== 'open' && doc.status !== 'paid') continue;
      if (doc.totals?.grossCents !== entry.amountCents) continue;
      const open = doc.status === 'open';
      if (
        open
          ? entry.bookingDate < addDays(doc.issueDate, -EARLY_DAYS)
          : !near(doc.paidAt, entry.bookingDate)
      ) {
        continue;
      }
      result.push({
        kind: 'invoice',
        id: doc.id,
        title: invoiceTitle(doc),
        sub: open
          ? `Rechnung vom ${fmtDate(doc.issueDate)}`
          : `Rechnung vom ${fmtDate(doc.issueDate)}, als bezahlt vermerkt am ${fmtDate(doc.paidAt!)}`,
        amountCents: entry.amountCents,
        open,
        complete: true,
        strong: mentionsNumber(entry.purpose, doc.number),
        named: namesMatch(entry.counterparty, doc.customerSnapshot?.name ?? ''),
      });
    }
    return result;
  }
  // Abbuchung: ein Beleg vom Stapel.
  for (const invoice of state.inboundByCents.get(-entry.amountCents) ?? []) {
    if (invoice.status === 'rejected' || invoice.docType !== 'invoice' || skip(invoice.id))
      continue;
    // In Euro: Ein Beleg in fremder Währung zählt erst mit seinem Betrag in Euro.
    const amount = inboundEuroCents(invoice);
    if (amount === null || amount !== -entry.amountCents) continue;
    const open = inboundIsOpen(invoice);
    if (
      open
        ? !!invoice.invoiceDate && entry.bookingDate < addDays(invoice.invoiceDate, -EARLY_DAYS)
        : !near(invoice.paidAt, entry.bookingDate)
    ) {
      continue;
    }
    result.push({
      kind: 'inbound',
      id: invoice.id,
      title: inboundTitle(invoice),
      sub: [
        invoice.invoiceDate ? `Beleg vom ${fmtDate(invoice.invoiceDate)}` : 'Beleg',
        invoice.invoiceNumber ? `Nr. ${invoice.invoiceNumber}` : '',
        !open && invoice.paidAt ? `als bezahlt vermerkt am ${fmtDate(invoice.paidAt)}` : '',
      ]
        .filter(Boolean)
        .join(', '),
      amountCents: amount,
      open,
      complete: inboundMissing(invoice, state.unitCount).length === 0,
      strong:
        sameIban(entry.counterpartyIban, invoice.iban) ||
        mentionsNumber(entry.purpose, invoice.invoiceNumber),
      named: namesMatch(entry.counterparty, invoice.supplierName),
    });
  }
  return result;
}

/**
 * Nummer oder Bankverbindung passen, der Betrag aber nicht: Das sagt taxone
 * dazu. Bei einem Beleg in fremder Währung ohne Betrag in Euro steht dort, was
 * einzutragen ist. Bereitet die offenen Rechnungen und Belege einmal auf, für alle
 * Buchungen einer Liste; es gilt der erste Treffer in der Reihenfolge des Speichers.
 */
function noteFinder(state: BankState): (entry: BankTransaction) => string | undefined {
  const invoices = [...state.documents.values()].flatMap((doc) => {
    if (doc.kind !== 'invoice' || doc.status !== 'open' || !doc.number || !doc.totals) return [];
    const finds = numberFinder(doc.number);
    return finds ? [{ number: doc.number, cents: doc.totals.grossCents, finds }] : [];
  });
  const inbound = [...state.inbound.values()].flatMap((invoice) => {
    const amount = invoice.payableCents ?? invoice.grossCents;
    // `null` bei fremder Währung ohne Betrag in Euro. Den nennt der Auszug; darauf
    // weist taxone auch hin, wenn der Beleg schon von Hand als bezahlt vermerkt ist.
    const cents = inboundEuroCents(invoice);
    const open = inboundIsOpen(invoice);
    const paidForeign =
      cents === null && invoice.status === 'paid' && !state.linked.has(invoice.id);
    if ((!open && !paidForeign) || amount === null) return [];
    const iban = ibanKey(invoice.iban);
    const finds = numberFinder(invoice.invoiceNumber);
    return iban || finds ? [{ invoice, amount, cents, open, iban, finds }] : [];
  });
  return (entry) => {
    if (entry.amountCents > 0) {
      if (invoices.length === 0) return undefined;
      const purpose = purposeKey(entry.purpose);
      const hit = invoices.find((item) => item.cents !== entry.amountCents && item.finds(purpose));
      return hit
        ? `Im Verwendungszweck steht ${hit.number}. Offen sind dort ${fmtEUR(hit.cents)}.`
        : undefined;
    }
    if (inbound.length === 0) return undefined;
    const purpose = purposeKey(entry.purpose);
    const iban = ibanKey(entry.counterpartyIban);
    const hit = inbound.find(
      (item) =>
        item.cents !== -entry.amountCents &&
        (item.open || near(item.invoice.paidAt, entry.bookingDate)) &&
        ((!!iban && item.iban === iban) || (item.finds?.(purpose) ?? false)),
    );
    if (!hit) return undefined;
    const title = inboundTitle(hit.invoice);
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
function paidByLink(
  entry: BankTransaction,
  state: BankState,
): { kind: 'invoice' | 'inbound'; refId: string } | null {
  const resolution = entry.resolution;
  if (
    !resolution ||
    (resolution.kind !== 'invoice' && resolution.kind !== 'inbound') ||
    !resolution.paid
  ) {
    return null;
  }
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
 * oder die Rückzahlung schon vermerkt ist.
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
    return refunds.length > 0
      ? `${cancelled}${own} Mit „Zurückgebucht" wird ${own ? 'das Geld der stornierten' : 'ihr Geld'} als zurückgezahlt vermerkt${there}.`
      : `${cancelled}${own}`;
  }
  const where = doc
    ? `zur Rechnung ${invoiceTitle(doc)}`
    : invoice
      ? `zum Beleg von ${inboundTitle(invoice)}`
      : 'zu einem Beleg';
  return paidByLink(partner, state)
    ? `${said} ${income ? 'Er' : 'Sie'} gehört ${where}. Mit „Zurückgebucht" wird die Zahlung dort zurückgenommen.`
    : `${said} ${income ? 'Er' : 'Sie'} gehört ${where}. Die Zahlung dort ist von Hand vermerkt; stimmt sie nicht mehr, nehmen Sie sie dort zurück.`;
}

function judge(
  entry: BankTransaction,
  state: BankState,
  taken: ReadonlySet<string> = new Set(),
): Verdict {
  // Eine Rückbuchung und die Buchung, die sie zurückbucht, sind keine Zahlung zu
  // einem Beleg: weder Vorschlag noch stilles Anhängen.
  if (entry.reversal || state.pairs.has(entry.id))
    return { kind: 'missing', note: reversalNote(entry, state) };
  const pool = candidatesOf(entry, state, taken);
  // Ein Beleg vom Stapel, zu dem noch Antworten fehlen, lässt sich nicht als bezahlt vermerken.
  const decide = (candidate: Candidate, sure: boolean): Verdict =>
    candidate.open && !candidate.complete
      ? { kind: 'pending', candidate }
      : { kind: sure ? 'auto' : 'confirm', candidate };
  // Einen Beleg, den die Nutzerin bei einer Buchung abgelehnt oder gelöst hat, schlägt taxone nur vor.
  const free = (candidate: Candidate) => !state.released.has(candidate.id);

  const strong = pool.filter((candidate) => candidate.strong);
  if (strong.length === 1) return decide(strong[0]!, free(strong[0]!));
  if (strong.length === 0) {
    const named = pool.filter((candidate) => candidate.named);
    const pick = named.length === 1 ? named[0] : pool.length === 1 ? pool[0] : undefined;
    // Schon von Hand als bezahlt vermerkt und der Name passt: Es ändert sich nichts, also ohne Frage.
    if (pick) return decide(pick, !pick.open && pick.named && free(pick));
  }
  const usable = pool.filter((candidate) => !candidate.open || candidate.complete);
  if (usable.length > 0) return { kind: 'choose', candidates: usable };
  if (pool[0]) return { kind: 'pending', candidate: pool[0] };
  // Den Hinweis zu Nummer oder Bankverbindung rechnet nur die Liste (`noteFinder`):
  // Abgleich, Antwort und Zahl der Fragen brauchen ihn nicht.
  return { kind: 'missing' };
}

/**
 * Belege, die die Nutzerin zu dieser Buchung abgelehnt oder gelöst hat und die
 * noch passen (Betrag, Tag, ohne andere Buchung, bereit zum Vermerk). Sie bietet
 * die Frage als „Doch: …" an: So nimmt die Nutzerin ein versehentliches Nein
 * oder Lösen selbst zurück. Eine Rückbuchung lässt sich nie zuordnen, die
 * Buchung, die sie zurückbucht, auch nicht: Das Geld ist nicht mehr da. Spricht
 * für dieses Gegenstück aber nur ihr Lösen (`loose`), nimmt sie es so zurück.
 */
function againOf(entry: BankTransaction, state: BankState): Candidate[] {
  const declined = entry.declined ?? [];
  if (
    entry.reversal ||
    (state.pairs.has(entry.id) && !state.loose.has(entry.id)) ||
    declined.length === 0
  )
    return [];
  return candidatesOf({ ...entry, declined: [] }, state, new Set()).filter(
    (candidate) => declined.includes(candidate.id) && (!candidate.open || candidate.complete),
  );
}

const byBooking = (a: BankTransaction, b: BankTransaction) =>
  a.bookingDate === b.bookingDate ? (a.id < b.id ? -1 : 1) : a.bookingDate < b.bookingDate ? -1 : 1;

const plain = ({ kind, id, title, sub, amountCents }: Candidate): BankCandidate => ({
  kind,
  id,
  title,
  sub,
  amountCents,
});

function listOf(state: BankState): BankList {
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
      pending.push({ ...base, inboundId: verdict.candidate.id, title: verdict.candidate.title });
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
      const note = verdict.note ?? (noteOf ??= noteFinder(state))(entry);
      questions.push({
        ...asked,
        kind: 'missing',
        candidates: [],
        ...(note ? { note } : {}),
      });
    } else if (verdict.kind === 'choose') {
      questions.push({ ...asked, kind: 'choose', candidates: verdict.candidates.map(plain) });
    } else {
      // Was beim nächsten Abgleich von selbst zugeordnet würde, zeigt die Liste bis dahin als Vorschlag.
      questions.push({ ...asked, kind: 'confirm', candidates: [plain(verdict.candidate)] });
    }
  }

  // Die neueste Antwort zuerst; zur selben Zeit die jüngere Buchung.
  const resolved = state.entries
    .filter((entry) => entry.resolution)
    .sort((a, b) => {
      const [at, other] = [a.resolution!.at, b.resolution!.at];
      return at === other ? byBooking(b, a) : at < other ? 1 : -1;
    });
  const done = resolved.slice(0, DONE_SHOWN).map((entry): BankDone => {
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
    if (resolution.kind === 'reversed') {
      const partner = state.pairs.get(entry.id);
      const label = entry.reversal
        ? partner
          ? `Rückbuchung der Zahlung vom ${fmtDate(partner.bookingDate)}`
          : 'Rückbuchung'
        : `Von der Bank zurückgebucht${partner ? ` am ${fmtDate(partner.bookingDate)}` : ''}`;
      return { ...base, label, auto: false };
    }
    const doc = resolution.kind === 'invoice' ? state.documents.get(resolution.refId) : undefined;
    const invoice = resolution.kind === 'inbound' ? state.inbound.get(resolution.refId) : undefined;
    return {
      ...base,
      label: doc
        ? invoiceLabel(doc, state)
        : invoice
          ? `Beleg von ${inboundTitle(invoice)}`
          : 'Beleg',
      auto: resolution.by === 'auto',
      refId: resolution.refId,
    };
  });

  return {
    questions,
    pending,
    done,
    doneCount: resolved.length,
    total: state.entries.length,
    lastImportAt: state.entries.reduce<string | null>(
      (latest, entry) => (latest === null || entry.importedAt > latest ? entry.importedAt : latest),
      null,
    ),
    latestBookingDate: state.entries.reduce<IsoDate | null>(
      (latest, entry) =>
        latest === null || entry.bookingDate > latest ? entry.bookingDate : latest,
      null,
    ),
    advisorLabel: state.advisorLabel,
  };
}

/** Ein Zeitraum nach Buchungstag, beide Tage eingeschlossen. */
type BookingRange = { start: IsoDate; end: IsoDate };

const inRange = (entry: BankTransaction, range: BookingRange | undefined) =>
  !range || (entry.bookingDate >= range.start && entry.bookingDate <= range.end);

/**
 * So viele Fragen zeigt die Liste (`listOf`), ohne sie samt Hinweisen
 * aufzubauen; mit `range` nur zu Buchungen mit Buchungstag darin.
 */
function questionCountOf(state: BankState, range?: BookingRange): number {
  return state.entries.filter(
    (entry) => !entry.resolution && inRange(entry, range) && judge(entry, state).kind !== 'pending',
  ).length;
}

/**
 * Wie viele Buchungen auf eine Antwort warten: für die Startseite und die
 * Gesamtprüfung; mit `range` nur Buchungen mit Buchungstag darin (Monatspaket).
 * Beurteilt wird dabei wie auf der Seite Konto immer mit dem ganzen Bestand.
 */
export async function bankQuestionCount(
  tx: StoreTx,
  settings: Settings,
  range?: BookingRange,
): Promise<number> {
  const entries = await tx.listBankTransactions();
  if (entries.every((entry) => entry.resolution || !inRange(entry, range))) return 0;
  return questionCountOf(await loadState(tx, settings, { entries }), range);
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

  const stateOf = async (tx: StoreTx) => loadState(tx, await ctx.settingsOf(tx));

  /**
   * Die Buchung, wie sie jetzt gespeichert ist, wenn sie und der Beleg noch
   * zueinander passen: Die Buchung ist offen, und der Beleg käme für sie infrage,
   * unverändert offen oder bezahlt. Ein früheres Nein zählt nur beim Abgleich,
   * nicht bei einer Antwort der Nutzerin. Das Gegenstück einer Rückbuchung passt
   * nicht, außer bei ihrer Antwort, wenn nur ihr Lösen dafür spricht (`loose`,
   * „Doch: …"). Sonst `null`. Liest den ganzen
   * Bestand: Das geschieht je Antwort einmal; der Abgleich mit `payWithin`
   * braucht es nicht, er plant und vermerkt in einer Transaktion.
   */
  async function fitting(
    tx: StoreTx,
    entry: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): Promise<BankTransaction | null> {
    const state = await stateOf(tx);
    const current = state.entries.find((item) => item.id === entry.id);
    if (!current || current.resolution || current.reversal) return null;
    if (state.pairs.has(current.id) && !(by === 'user' && state.loose.has(current.id))) return null;
    const pool = candidatesOf(
      by === 'user' ? { ...current, declined: [] } : current,
      state,
      new Set(),
    );
    return pool.some((item) => item.id === candidate.id && item.open === candidate.open)
      ? current
      : null;
  }

  /** Hängt den Beleg an die Buchung. Ein früheres Nein zu ihm ist damit erledigt. */
  async function attach(
    tx: StoreTx,
    current: BankTransaction,
    candidate: Candidate,
    by: 'auto' | 'user',
  ): Promise<void> {
    // Wieder zugeordnet: Das frühere Lösen spricht nicht mehr für eine Rückbuchung.
    const { declined, releasedAt: _releasedAt, releasedBy: _releasedBy, ...rest } = current;
    const still = (declined ?? []).filter((refId) => refId !== candidate.id);
    await tx.updateBankTransaction({
      ...rest,
      ...(still.length > 0 ? { declined: still } : {}),
      resolution: {
        kind: candidate.kind,
        refId: candidate.id,
        by,
        at: ctx.stamp(),
        paid: candidate.open,
      },
    });
    await ctx.audit(tx, 'bank:link', candidate.kind === 'invoice' ? candidate.id : null, {
      id: current.id,
      kind: candidate.kind,
      refId: candidate.id,
      by,
    });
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
        if (candidate.open) await pay(tx, candidate.kind, candidate.id, entry.bookingDate);
        await attach(tx, current, candidate, by);
        return true;
      });
    }
    // Ohne diese Wege vermerkt markPaid in eigener Transaktion. Unmittelbar
    // vorher prüft taxone, ob Buchung und Beleg noch zueinander passen; ein
    // Abgleich mit vielen Schritten vermerkt so nichts mehr zu einer Buchung,
    // die die Nutzerin seit seinem Beginn beantwortet hat.
    if (!(await store.transaction((tx) => fitting(tx, entry, candidate, by)))) return false;
    if (candidate.open) {
      if (candidate.kind === 'invoice') await ctx.markPaid(candidate.id, entry.bookingDate);
      else await ctx.markInboundPaid(candidate.id, { paidAt: entry.bookingDate });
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
   * dafür, dass eine Rückbuchung sie zurückbucht. Ins Protokoll geht `by`.
   */
  async function release(
    tx: StoreTx,
    current: BankTransaction,
    by: 'auto' | 'user',
    releasedBy: 'auto' | 'user' = by,
  ): Promise<BankTransaction> {
    const resolution = current.resolution;
    if (!resolution) return current;
    const { resolution: _resolution, ...rest } = current;
    const refused =
      resolution.kind === 'invoice' || resolution.kind === 'inbound' ? [resolution.refId] : [];
    const released: BankTransaction = {
      ...rest,
      ...(refused.length > 0 || rest.declined
        ? { declined: [...new Set([...(rest.declined ?? []), ...refused])] }
        : {}),
      ...(refused.length > 0 ? { releasedAt: ctx.stamp(), releasedBy } : {}),
    };
    await tx.updateBankTransaction(released);
    await ctx.audit(tx, 'bank:undo', null, { id: current.id, kind: resolution.kind, by });
    return released;
  }

  /**
   * Ob eine Rückbuchung über den Betrag der Buchung, nicht vor ihr und ohne
   * andere Bankverbindung, ihr Gegenstück noch sucht oder schon diese Buchung
   * hat (`reversalPairs`). Nur dann kann „Lösen" dem Hinweis folgen, die Zahlung
   * zurückzunehmen; sonst hat die Nutzerin bloß gelöst, etwa zum Umhängen.
   */
  async function hinted(tx: StoreTx, current: BankTransaction): Promise<boolean> {
    const entries = await tx.listBankTransactions();
    const iban = ibanKey(current.counterpartyIban);
    const reversals = entries.filter((other) => {
      const named = ibanKey(other.counterpartyIban);
      return (
        other.reversal &&
        other.amountCents === -current.amountCents &&
        other.bookingDate >= current.bookingDate &&
        !(iban && named && named !== iban)
      );
    });
    if (reversals.length === 0) return false;
    const { pairs } = await loadState(tx, await ctx.settingsOf(tx), { entries });
    return reversals.some((reversal) => (pairs.get(reversal.id)?.id ?? current.id) === current.id);
  }

  /**
   * Zuordnungen, die nicht mehr stimmen, löst taxone beim Abgleich: Die Zahlung
   * am Beleg ist von Hand zurückgenommen (der Beleg ist wieder offen, aussortiert
   * oder gelöscht), oder die Frage an die betreuende Stelle gibt es nicht mehr.
   * Sonst bliebe die Buchung erledigt, und niemand fragte mehr nach ihr.
   *
   * Rechnungen, Belege und Fragen liest es dazu je einmal und nur, wenn eine
   * Zuordnung sie braucht, nicht je Buchung. Gibt die Buchungen zurück, wie sie
   * danach gespeichert sind, mit dem Gelesenen für `loadState`.
   */
  async function releaseStale(tx: StoreTx): Promise<Loaded & { entries: BankTransaction[] }> {
    const loaded: Loaded & { entries: BankTransaction[] } = { entries: [] };
    let documents: Map<string, Document> | undefined;
    let inbound: Map<string, InboundInvoice> | undefined;
    let questions: Set<string> | undefined;
    for (const entry of await tx.listBankTransactions()) {
      const resolution = entry.resolution;
      let stale = false;
      if (resolution?.kind === 'invoice') {
        loaded.documents ??= await tx.listDocuments();
        documents ??= new Map(loaded.documents.map((doc) => [doc.id, doc]));
        const doc = documents.get(resolution.refId);
        stale = doc?.kind === 'invoice' && doc.status === 'open';
      } else if (resolution?.kind === 'inbound') {
        loaded.inbound ??= await tx.listInbound();
        inbound ??= new Map(loaded.inbound.map((invoice) => [invoice.id, invoice]));
        // Aussortieren und Löschen gehen nur bei einem unbezahlten Beleg.
        stale = inbound.get(resolution.refId)?.status !== 'paid';
      } else if (resolution?.kind === 'advisor') {
        questions ??= new Set((await tx.listQuestions()).map((question) => question.id));
        stale = !questions.has(resolution.questionId);
      }
      loaded.entries.push(stale ? await release(tx, entry, 'auto') : entry);
    }
    return loaded;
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
      taken.add(verdict.candidate.id);
      steps.push({ entry, candidate: verdict.candidate });
    }
    return steps;
  }

  /** Löst, was nicht mehr stimmt, und liest den Stand dazu; `null`, wenn keine Buchung offen ist. */
  async function settleState(tx: StoreTx): Promise<BankState | null> {
    const loaded = await releaseStale(tx);
    if (loaded.entries.every((entry) => entry.resolution)) return null;
    return loadState(tx, await ctx.settingsOf(tx), loaded);
  }

  /**
   * Die Bank hat zurückgebucht: Rückbuchung und Gegenstück (`pairs`) sind damit
   * erledigt. Hing das Gegenstück an einer Rechnung oder einem Beleg und hat erst
   * diese Zuordnung die Zahlung vermerkt (`paidByLink`), nimmt taxone die Zahlung
   * zurück: Das Geld ist nicht mehr da. Hing es an einer stornierten Rechnung,
   * vermerkt taxone ihr Geld am Tag der Rückbuchung als zurückgezahlt (`refundsOf`,
   * wie `markRefunded`), auch wenn eine neue Rechnung es übernommen hat oder es
   * einer anderen zugeordnet ist („Gehört zu …"); deren Zahlung bleibt, die Frage
   * nennt sie. Ist die andere storniert und trägt noch seinen Tag, vermerkt
   * taxone es dort mit. Geld mit anderem Zahlungstag bleibt. Hat die Nutzerin das
   * Gegenstück anders beantwortet (gehört nicht zum Betrieb, Frage an die
   * betreuende Stelle), bleibt ihre Antwort.
   */
  async function reverse(id: string): Promise<void> {
    const unmark = await store.transaction(async (tx) => {
      const state = await stateOf(tx);
      const current = state.entries.find((item) => item.id === id);
      if (!current) throw new TaxoneError('Diese Buchung gibt es nicht.');
      if (current.resolution) throw new TaxoneError('Diese Buchung ist schon erledigt.');
      const partner = state.pairs.get(id);
      if (!current.reversal && !partner)
        throw new TaxoneError('Diese Buchung hat die Bank nicht zurückgebucht.');
      const at = ctx.stamp();
      const before = partner?.resolution;
      let unmark: { kind: 'invoice' | 'inbound'; refId: string } | null = null;
      // Eine andere Antwort der Nutzerin zum Gegenstück bleibt stehen.
      const answered = before?.kind === 'private' || before?.kind === 'advisor';
      if (partner && !answered) {
        const paid = paidByLink(partner, state);
        const refunds = paid ? [] : refundsOf(partner, state);
        await tx.updateBankTransaction({
          ...partner,
          resolution: { kind: 'reversed', at, refId: id },
        });
        const unpay = ctx.unpayWithin;
        if (paid && unpay) await tolerate(() => unpay(tx, paid.kind, paid.refId));
        else unmark = paid;
        // Der Tag der Rückbuchung; vor der Zahlung liegt er nur, wenn sie von Hand später vermerkt ist.
        const day = (current.reversal ? current : partner).bookingDate;
        for (const { money: refund } of refunds) {
          if (!refund.paidAt || refund.refundedAt || day < refund.paidAt) continue;
          await tx.updateDocument({ ...refund, refundedAt: day, updatedAt: ctx.stamp() });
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

  /** Übernimmt die Buchungen, die taxone noch nicht kennt, und gleicht danach ab. */
  async function take(read: {
    format: BankImport['format'];
    lines: readonly BankLine[];
    skipped: number;
  }): Promise<BankImport> {
    const today = ctx.today();
    const counts = new Map<string, number>();
    const prepared: { fingerprint: string; line: BankLine }[] = [];
    let future = 0;
    for (const line of read.lines) {
      // Ein Tag in der Zukunft kann kein Zahlungstag sein.
      if (line.bookingDate > today) {
        future += 1;
        continue;
      }
      const base = await sha256Hex(
        canonicalJson({
          date: line.bookingDate,
          cents: line.amountCents,
          party: line.counterparty,
          iban: line.counterpartyIban ?? '',
          purpose: line.purpose,
        }),
      );
      // Zwei gleiche Buchungen am selben Tag sind zwei Buchungen.
      const nth = (counts.get(base) ?? 0) + 1;
      counts.set(base, nth);
      prepared.push({ fingerprint: `${base}#${nth}`, line });
    }
    const added = await store.transaction(async (tx) => {
      const known = new Set((await tx.listBankTransactions()).map((entry) => entry.fingerprint));
      let count = 0;
      for (const { fingerprint, line } of prepared) {
        if (known.has(fingerprint)) continue;
        await tx.insertBankTransaction({
          id: newId(),
          fingerprint,
          importedAt: ctx.stamp(),
          ...line,
        });
        count += 1;
      }
      await ctx.audit(tx, 'bank:import', null, {
        format: read.format,
        lines: prepared.length,
        added: count,
      });
      return count;
    });
    const { matched } = await api.settleBank();
    const questions = await api.getBankQuestionCount();
    return {
      format: read.format,
      lines: prepared.length,
      added,
      known: prepared.length - added,
      skipped: read.skipped + future,
      matched,
      questions,
    };
  }

  const api = {
    /**
     * Liest einen Kontoauszug und übernimmt die Buchungen, die taxone noch nicht
     * kennt. `null`, wenn die Datei kein Kontoauszug ist: Dann ist sie
     * vielleicht ein Beleg. Ein Auszug über den Grenzen (5 MB, 5.000 Buchungen)
     * kommt als `{ refused }` mit dem Satz für die Nutzerin zurück: Er ist kein
     * Beleg, und unlesbar ist er auch nicht.
     */
    async importBankFile(file: { bytes: Uint8Array }): Promise<BankImport | BankRefusal | null> {
      const read = inspectBankStatement(file.bytes);
      if (!read) return null;
      if ('refused' in read) return { refused: bankRefusalText(read.refused) };
      return take(read);
    },

    /** Wie `importBankFile`, aber ein Auszug über den Grenzen gibt `null`. */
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
          const iban = line.counterpartyIban?.replace(/\s/g, '').toUpperCase();
          return {
            bookingDate: line.bookingDate,
            ...(line.valueDate ? { valueDate: line.valueDate } : {}),
            amountCents: line.amountCents,
            counterparty: squeeze(line.counterparty),
            ...(iban ? { counterpartyIban: iban } : {}),
            purpose: squeeze(line.purpose),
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
        // kommt nichts, und der Bestand wird einmal gelesen, nicht je Zuordnung.
        return store.transaction(async (tx) => {
          const state = await settleState(tx);
          let matched = 0;
          for (const { entry, candidate } of state ? planOf(state) : []) {
            // Ein Weg, der den Vermerk ablehnt, prüft vor dem Schreiben: Dann bleibt die Buchung offen.
            await tolerate(async () => {
              if (candidate.open) await pay(tx, candidate.kind, candidate.id, entry.bookingDate);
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
      return store.transaction(async (tx) => listOf(await stateOf(tx)));
    },

    /** So viele Fragen wie in `getBankList`, ohne die Liste aufzubauen: für die Zahl am Menüpunkt. */
    getBankQuestionCount(): Promise<number> {
      return store.transaction(async (tx) => bankQuestionCount(tx, await ctx.settingsOf(tx)));
    },

    async answerBank(id: string, input: BankAnswer): Promise<BankList> {
      const answer = parse(answerSchema, input);
      const { entry, verdict, again } = await store.transaction(async (tx) => {
        const state = await stateOf(tx);
        const found = state.entries.find((item) => item.id === id);
        if (!found) throw new TaxoneError('Diese Buchung gibt es nicht.');
        if (found.resolution) throw new TaxoneError('Diese Buchung ist schon erledigt.');
        return { entry: found, verdict: judge(found, state), again: againOf(found, state) };
      });
      const offered =
        verdict.kind === 'choose'
          ? verdict.candidates
          : verdict.kind === 'missing'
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
      } else if (answer.type === 'decline') {
        if (offered.length === 0)
          throw new TaxoneError('Zu dieser Buchung gibt es keinen Vorschlag.');
        await patch(id, 'bank:decline', (current) => ({
          ...current,
          declined: [...(current.declined ?? []), ...offered.map((item) => item.id)],
        }));
      } else if (answer.type === 'private') {
        await patch(id, 'bank:private', (current) => ({
          ...current,
          resolution: { kind: 'private', at: ctx.stamp() },
        }));
      } else if (answer.type === 'reversed') {
        await reverse(id);
      } else {
        const question = await ctx.askAdvisor({ text: advisorText(entry) });
        await patch(id, 'bank:advisor', (current) => ({
          ...current,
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
        const paidBy =
          (found.kind === 'invoice' || found.kind === 'inbound') && found.paid ? found : null;
        if (paidBy) {
          // Den Vermerk nimmt taxone nur zurück, solange es noch der von dieser Buchung ist.
          // Hat die Nutzerin die Zahlung inzwischen mit anderem Tag neu vermerkt, bleibt ihr Vermerk.
          const paid =
            paidBy.kind === 'invoice'
              ? await tx.getDocument(paidBy.refId)
              : await tx.getInbound(paidBy.refId);
          unmark = paid?.status === 'paid' && paid.paidAt === current.bookingDate;
        }
        // Nimmt das Lösen die Zahlung zurück, solange eine Rückbuchung über den Betrag ihr Gegenstück
        // noch sucht oder schon diese Buchung hat, folgt es dem Hinweis dazu: Es zählt wie eine am Beleg zurückgenommene Zahlung
        // (`releasedBy`), gleich wer zugeordnet hat. Sonst hat die Nutzerin bloß gelöst, etwa zum Umhängen.
        const followed = unmark && (await hinted(tx, current));
        await release(tx, current, 'user', followed ? 'auto' : 'user');
        const unpay = ctx.unpayWithin;
        if (paidBy && unmark && unpay) {
          // Lösen und Rücknahme in einem Schritt.
          await tolerate(() => unpay(tx, paidBy.kind, paidBy.refId));
          unmark = false;
        } else if (found.kind === 'advisor') {
          // Zwei gleiche Buchungen teilen sich eine Frage. Sie bleibt, solange noch eine daran hängt.
          withdraw = !(await tx.listBankTransactions()).some(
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
