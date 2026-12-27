// Anwendungsfälle zum Monatslauf (./monthly.ts) und zum Versand. Teil des Service
// aus ./service.ts.
//
// Der Monatslauf legt nur Entwürfe an. Ausgestellt und verschickt wird, was die
// Nutzerin auswählt und bestätigt, über dieselben Wege wie einzeln (`finalize`).
// Ins Protokoll gehen Kennungen und Zahlen, keine Namen und keine Adressen.

import { z } from 'zod';
import { asIssuedOn, checkDocument, projectHours } from './checks';
import { addDays, dayInGermany, fmtDate, type IsoDate } from './dates';
import { linesAtCatalog } from './editor-lines';
import { TaxoneError } from './errors';
import { invoiceGiroCode } from './giro-payload';
import { fmtEUR, type Cents } from './money';
import {
  MAX_CATCH_UP,
  MAX_RUN_IDS,
  MAX_SERIES,
  RUN_BLOCK,
  addMonths,
  billedIn,
  isMonth,
  monthEnd,
  monthLabel,
  monthOf,
  monthSpanLabel,
  monthStart,
  oldestMissing,
  runMonthOf,
  seriesDue,
  seriesMonths,
  type InvoiceSeries,
  type Month,
} from './monthly';
import { invoiceDueCents, partPaidCents } from './payments';
import { customPriceInMode, defaultPriceMode } from './pricing';
import { customersOf } from './reads';
import type { Store, StoreTx } from './store';
import { computeTotals } from './tax';
import type { Customer, Document, PriceMode, Settings } from './types';
import { newId, parse } from './util';

/** So lange steht ein ausgestellter Beleg unter „noch nicht verschickt". */
const UNSENT_DAYS = 45;

/** Eine E-Mail mit Beleg, wie sie die Host-Anwendung verschickt. */
export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  attachments: { fileName: string; mimeType: string; bytes: Uint8Array }[];
}

/**
 * Versand per E-Mail. Die Host-Anwendung stellt ihn bereit; fehlt er, bietet
 * taxone keinen Versand an. Wirft der Versand, gilt der Beleg als nicht verschickt.
 */
export type DocumentMailer = (mail: OutgoingMail) => Promise<void>;

export interface MonthlySeries {
  id: string;
  customerName: string;
  projectLabel?: string;
  /** „1 × Pensionspferd, Monatspauschale" */
  summary: string;
  /** Für den Monat des Laufs gibt es schon einen Entwurf. */
  done: boolean;
  /** Monate bis zum Monat des Laufs, denen der Entwurf fehlt, in Worten; der älteste zuerst. */
  missing: string[];
}

export interface MonthlyDraft {
  id: string;
  customerName: string;
  projectLabel?: string;
  /** Tag oder Zeitraum der Leistung in Worten. */
  period: string;
  /**
   * Das Rechnungsdatum, das die Rechnung beim Ausstellen heute trägt: heute,
   * wenn die Nutzerin keines selbst gewählt hat (TX1-PFL-003).
   */
  issueDate: IsoDate;
  positions: number;
  /** Die Summe, wie sie heute ausgestellt würde: mit der Steuer des Katalogs (TX1-KAT-001). */
  grossCents: Cents;
  /** Lässt sich ausstellen. */
  ready: boolean;
  /** Was noch fehlt. */
  problems: string[];
  /**
   * Alle Hinweise der Prüfung, die das Ausstellen nicht sperren, etwa ein
   * zurückliegendes Rechnungsdatum (TX1-PFL-003), eine Leistung nach dem
   * Rechnungsdatum (TX1-PFL-002), eine geänderte Steuer im Katalog
   * (TX1-KAT-001), eine fehlende Leitweg-ID (TX1-ERE-004) oder das
   * überschrittene Kontingent eines Projekts (TX1-PRJ-002).
   */
  warnings: string[];
  /** Über dem bewilligten Kontingent des Projekts (TX1-PRJ-002-KONTINGENT); die Oberfläche hebt das hervor. */
  overBudget: boolean;
  /** Wortlaut der Kontingent-Meldung (TX1-PRJ-002-KONTINGENT), wenn der Entwurf darüber liegt; die Oberfläche zeigt ihn hervorgehoben und die übrigen Hinweise ruhig. */
  budgetWarning?: string;
  /**
   * Liegen geblieben: Die Leistung endete vor dem Monat, der gerade abzurechnen
   * ist, und seitdem hat niemand den Entwurf bearbeitet. Die Oberfläche wählt
   * ihn nicht von selbst zum Ausstellen vor. Maßgeblich ist der Lauf von heute,
   * nicht der gezeigte Monat.
   */
  older: boolean;
}

export interface MonthlyIssued {
  id: string;
  /**
   * Eine Rechnung oder ein Stornobeleg. Ein Stornobeleg steht nur hier, wenn
   * die Rechnung, die er zurücknimmt, schon verschickt ist: Dann soll die
   * Kundin auch das Storno bekommen.
   */
  kind: 'invoice' | 'cancellation';
  number: string;
  customerName: string;
  issueDate: IsoDate;
  /** Beim Stornobeleg negativ. */
  grossCents: Cents;
  /**
   * Die Adresse, an die der Versand geht: die am Beleg, wie sie beim
   * Ausstellen beim Kunden stand (TX1-MON-002). `null`, wenn damals keine
   * hinterlegt war; eine später eingetragene gilt erst für neue Belege.
   */
  email: string | null;
  /** Schon bezahlt: Die E-Mail fordert dann nicht zur Zahlung auf. */
  paid: boolean;
}

export interface MonthlyRun {
  month: Month;
  label: string;
  previous: Month;
  /** `null`: Weiter als der laufende Monat geht es nicht. */
  next: Month | null;
  series: MonthlySeries[];
  /** Serien, für die der Monat noch fehlt. */
  dueCount: number;
  /**
   * Was „Vorbereiten" anlegt, in Worten: „Oktober 2026" oder, wenn ein Monat
   * davor ausgelassen wurde, „September bis Oktober 2026".
   */
  dueLabel: string;
  drafts: MonthlyDraft[];
  /** Ausgestellt, aber noch nicht per E-Mail verschickt. */
  unsent: MonthlyIssued[];
  /** Die Host-Anwendung kann E-Mails verschicken. */
  mailReady: boolean;
}

export interface MonthlyOutcome {
  /**
   * Je Beleg, was geschehen ist, in der Reihenfolge der Auswahl. `note` ist ein
   * Hinweis zu einem erledigten Eintrag, kein Fehler: etwa ein Monat, den schon
   * eine Rechnung berechnet. `id` ist dann keine Kennung eines Belegs.
   */
  results: { id: string; label: string; ok: boolean; error?: string; note?: string }[];
  /** Erledigt, auch mit Hinweis. */
  done: number;
  /**
   * Was dieser Aufruf nicht mehr geschafft hat (höchstens `RUN_BLOCK` je
   * Aufruf). Die Oberfläche gibt diese Kennungen im nächsten Aufruf als `ids`
   * mit, bis das Feld fehlt.
   */
  remaining?: string[];
  /**
   * Der Lauf hat nach einem Fehler angehalten (nur beim Versand): Weitere
   * Belege jetzt nicht schicken.
   */
  halted?: true;
}

const idList = z.array(z.string().min(1).max(80));
const idsSchema = z.object({
  ids: idList
    .min(1, 'Bitte mindestens einen Beleg auswählen.')
    .max(MAX_RUN_IDS, `Bitte höchstens ${MAX_RUN_IDS} Belege auf einmal auswählen.`),
});
const prepareIdsSchema = idList.max(MAX_RUN_IDS).optional();

/** Der Anteil dieses Aufrufs und was danach noch offen ist. */
function blockOf<T>(all: readonly T[]): { block: T[]; rest: T[] } {
  return { block: all.slice(0, RUN_BLOCK), rest: all.slice(RUN_BLOCK) };
}

/** Kennung eines Monats einer Serie im Ergebnis und in `remaining`. */
const unitId = (seriesId: string, month: Month): string => `${seriesId}:${month}`;

/** Der Entwurf, den eine Serie für einen Monat anlegt. */
interface SeriesDraftInput {
  kind: 'invoice';
  customerId: string;
  projectId?: string;
  servicePeriod: { start: IsoDate; end: IsoDate };
  lines: { catalogItemId: string; quantity: number; unitPriceCents?: number }[];
}

interface MonthlyContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
  stamp(): string;
  saveDraft(input: SeriesDraftInput): Promise<Document>;
  /**
   * Wie `saveDraft`, aber in einer laufenden Transaktion. Gibt die
   * Host-Anwendung es mit, entstehen Entwurf und Vermerk an der Serie in einem
   * Zug: Zwei gleichzeitige Läufe legen dann nichts doppelt an.
   */
  saveDraftIn?(tx: StoreTx, input: SeriesDraftInput): Promise<Document>;
  finalize(id: string): Promise<Document>;
  /** Leistungsnachweis zu einer Rechnung, falls es einen gibt. */
  serviceRecord?(id: string): Promise<{ fileName: string; bytes: Uint8Array } | null>;
  mailer?: DocumentMailer;
  /** Ein unerwarteter Fehler, der nur als allgemeiner Satz im Ergebnis steht. */
  report?(step: 'mail-send' | 'monthly-run', error: unknown): void;
}

const NOUN: Record<Document['kind'], [string, string]> = {
  invoice: ['die Rechnung', 'Rechnung'],
  offer: ['das Angebot', 'Angebot'],
  cancellation: ['den Stornobeleg', 'Stornobeleg'],
};

const PRICE_WORD: Record<PriceMode, string> = { net: 'netto', gross: 'brutto' };

/** Die Leistungen einer Serie in Worten: „4 × Heu zu 40,00 € netto, 1 × Reitstunde". */
function summaryOf(series: InvoiceSeries, itemName: ReadonlyMap<string, string>): string {
  return series.lines
    .map(
      (line) =>
        `${String(line.quantity).replace('.', ',')} × ${itemName.get(line.catalogItemId) ?? 'Leistung fehlt'}${
          line.unitPriceCents === undefined
            ? ''
            : ` zu ${fmtEUR(line.unitPriceCents)}${series.priceMode ? ` ${PRICE_WORD[series.priceMode]}` : ''}`
        }`,
    )
    .join(', ');
}

/**
 * Was die E-Mail zu einer Rechnung über die Zahlung sagt. Zur Überweisung
 * fordert sie nur bei einer offenen Rechnung auf; wer schon bezahlt hat oder
 * eine stornierte Rechnung bekommt, soll nicht ein zweites Mal zahlen. Nach einer
 * Teilzahlung bittet sie nur um den Rest (NP-25). Die PDF bleibt, wie sie
 * ausgestellt wurde; dass sie den vollen Betrag nennt, steht dann dabei.
 */
function paymentNote(doc: Document): string[] {
  if (doc.status === 'paid') return ['Der Betrag ist bereits bezahlt. Vielen Dank.'];
  if (doc.status === 'cancelled')
    return ['Diese Rechnung ist storniert. Zu zahlen ist dafür nichts.'];
  if (doc.status !== 'open') return [];
  const paid = partPaidCents(doc);
  const rest = invoiceDueCents(doc);
  if (paid > 0) {
    const code = doc.sellerSnapshot
      ? invoiceGiroCode({
          seller: doc.sellerSnapshot,
          number: doc.number ?? '',
          grossCents: doc.totals?.grossCents ?? 0,
        })
      : null;
    return [
      `${fmtEUR(paid)} sind schon bezahlt. Vielen Dank.`,
      ...(rest > 0
        ? [
            doc.dueDate
              ? `Bitte überweisen Sie den Rest von ${fmtEUR(rest)} bis zum ${fmtDate(doc.dueDate)}.`
              : `Offen ist noch der Rest von ${fmtEUR(rest)}.`,
            code
              ? 'Die PDF und ihr GiroCode nennen noch den vollen Rechnungsbetrag.'
              : 'Die PDF nennt noch den vollen Rechnungsbetrag.',
          ]
        : []),
    ];
  }
  if (doc.dueDate) {
    return [`Bitte überweisen Sie den Betrag bis zum ${fmtDate(doc.dueDate)}.`];
  }
  return [];
}

/** Warum der Monatslauf einen Monat nicht anlegt: Ein Beleg berechnet ihn schon. Ein Hinweis, kein Fehler. */
const alreadyBilled = (doc: Document): string =>
  `${doc.number ? `Schon berechnet mit der Rechnung ${doc.number}` : 'Schon in einem Entwurf enthalten'}, daher nicht noch einmal angelegt. Fehlt der Monat doch, schreiben Sie die Rechnung selbst.`;

/** Die Serie, die ein Protokolleintrag „series:draft" nennt; sonst ''. */
function seriesIdIn(detail: string): string {
  try {
    const parsed: unknown = JSON.parse(detail);
    const id = parsed && typeof parsed === 'object' ? (parsed as { id?: unknown }).id : undefined;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/**
 * Der Versand geht an die Adresse am Beleg (TX1-MON-002). Eine Adresse, die
 * erst danach beim Kunden steht, ändert daran nichts; der Text sagt deshalb
 * nicht „beim Kunden fehlt" und nennt den Weg, der bleibt.
 */
const NO_ADDRESS =
  'Beim Ausstellen fehlte die E-Mail-Adresse des Kunden. Öffnen Sie die PDF und schicken Sie sie selbst.';
/** Die E-Mail ist hinaus, der Vermerk fehlt: Ein zweiter Versuch schickte sie noch einmal. */
const notNoted = (to?: string): string =>
  `Die E-Mail${to ? ` an ${to}` : ''} ist verschickt, ließ sich aber nicht am Beleg vermerken. Bitte nicht noch einmal schicken.`;
/**
 * So lange gilt ein begonnener Versand. Danach ist er abgebrochen, etwa weil der
 * Rechner ausging: Der Aufbau und jede Pause der Verbindung enden viel früher.
 */
const SENDING_MS = 10 * 60_000;
/** Ein anderer Aufruf schickt den Beleg gerade, oder sein Vermerk ist gescheitert. */
const UNDERWAY =
  'Dieser Beleg wird gerade verschickt oder ist eben hinausgegangen, vielleicht von einem anderen Gerät. Bitte in zehn Minuten noch einmal nachsehen.';
const HALTED = 'Noch nicht verschickt: Der Versand hat nach dem Fehler davor angehalten.';

/** Ein ausgestellter Beleg im Ergebnis: Nummer und Kunde. Nur fürs Ergebnis, nie fürs Protokoll. */
const issuedLabel = (doc: Document): string =>
  [doc.number, doc.customerSnapshot?.name].filter((part) => !!part).join(' · ');

/** Warum ein Beleg beim Sammelversand nicht noch einmal hinausgeht. */
const alreadySent = (sentAt: string, sentTo: string | undefined): string =>
  `Schon am ${fmtDate(dayInGermany(sentAt))}${sentTo ? ` an ${sentTo}` : ''} verschickt.`;

export function createMonthlyService(ctx: MonthlyContext) {
  const { store } = ctx;

  /** Der Satz fürs Ergebnis. Was kein fachlicher Fehler ist, erfährt die Host-Anwendung. */
  function messageOf(error: unknown): string {
    if (error instanceof TaxoneError) return error.message;
    ctx.report?.('monthly-run', error);
    return 'Das hat nicht geklappt. Bitte später noch einmal versuchen.';
  }

  const seriesOf = (settings: Settings): InvoiceSeries[] => settings.series ?? [];

  async function saveSeries(tx: StoreTx, series: InvoiceSeries[]): Promise<void> {
    const { series: _old, ...rest } = await ctx.settingsOf(tx);
    await tx.saveSettings(series.length > 0 ? { ...rest, series } : rest);
  }

  function projectLabelOf(
    customer: Customer | undefined,
    projectId: string | undefined,
  ): string | undefined {
    return projectId
      ? customer?.projects?.find((project) => project.id === projectId)?.label
      : undefined;
  }

  /**
   * Die Positionen einer Serie für den Entwurf. Eigene Preise stehen im
   * Preismodus der Rechnung, aus der die Serie entstand. Ist der Kunde
   * inzwischen anders eingeordnet (Betrieb statt Privatperson oder umgekehrt),
   * rechnet taxone sie mit der Steuer der Leistung in seinen Modus um, wie der
   * Entwurf ihn bekommt; sonst würden aus 50,00 € brutto 50,00 € netto.
   */
  async function linesNow(tx: StoreTx, series: InvoiceSeries): Promise<SeriesDraftInput['lines']> {
    const from = series.priceMode;
    if (!from || series.lines.every((line) => line.unitPriceCents === undefined))
      return series.lines;
    const to = defaultPriceMode(await tx.getCustomer(series.customerId));
    if (to === from) return series.lines;
    const catalog = new Map((await tx.listCatalog()).map((item) => [item.id, item]));
    return series.lines.map((line) => {
      const item = catalog.get(line.catalogItemId);
      return line.unitPriceCents === undefined || !item
        ? line
        : { ...line, unitPriceCents: customPriceInMode(line.unitPriceCents, item, from, to) };
    });
  }

  /**
   * Eine Rechnung oder ein Entwurf, der den Monat für die Serie schon berechnet
   * (`billedIn`), sonst `null`. Entwürfe, die eine andere laufende Serie
   * angelegt hat, gehören zu ihr: Hat ein Kunde zwei Serien mit derselben
   * Leistung (etwa zwei Pferde), hält die eine die andere nicht auf. Woher ein
   * Entwurf stammt, steht nur im Protokoll („series:draft"); gelesen wird es
   * nur, wenn es überhaupt einen Treffer und eine andere Serie gibt.
   */
  async function billedAlready(
    tx: StoreTx,
    series: InvoiceSeries,
    all: readonly InvoiceSeries[],
    month: Month,
  ): Promise<Document | null> {
    const invoices = await tx.findDocuments({ by: 'customer', customerId: series.customerId });
    const found = billedIn(series, month, invoices);
    if (found.length === 0) return null;
    const others = new Set(all.filter((entry) => entry.id !== series.id).map((entry) => entry.id));
    if (others.size === 0) return found[0]!;
    const fromOthers = new Set(
      (await tx.findAudit(found.map((doc) => doc.id)))
        .filter(
          (entry) =>
            entry.action === 'series:draft' &&
            !!entry.documentId &&
            others.has(seriesIdIn(entry.detail)),
        )
        .map((entry) => entry.documentId),
    );
    return found.find((doc) => !fromOthers.has(doc.id)) ?? null;
  }

  /**
   * Legt für eine Serie den Entwurf eines Monats an und vermerkt den Monat an
   * der Serie. Vorher sieht es noch einmal nach: `null`, wenn die Serie fehlt
   * oder `month` nicht der nächste fehlende Monat ist (etwa weil ein Lauf auf
   * einem anderen Gerät ihn eben angelegt hat). Berechnet eine Rechnung oder
   * ein Entwurf den Monat schon (`billedAlready`), etwa weil die Nutzerin ihn
   * selbst geschrieben hat, entsteht nichts; der Monat gilt als erledigt, und
   * `billed` nennt den Beleg. Mit `saveDraftIn` geschieht alles in EINER
   * Transaktion; ohne (ältere Host-Anwendung) in Schritten.
   */
  async function draftFor(
    id: string,
    month: Month,
  ): Promise<{ draft: Document } | { billed: Document } | null> {
    const pending = async (
      tx: StoreTx,
    ): Promise<{ input: SeriesDraftInput } | { billed: Document } | null> => {
      const all = seriesOf(await ctx.settingsOf(tx));
      const series = all.find((entry) => entry.id === id);
      if (!series || seriesMonths(series, month)[0] !== month) return null;
      const billed = await billedAlready(tx, series, all, month);
      if (billed) return { billed };
      return {
        input: {
          kind: 'invoice',
          customerId: series.customerId,
          ...(series.projectId ? { projectId: series.projectId } : {}),
          servicePeriod: { start: monthStart(month), end: monthEnd(month) },
          lines: await linesNow(tx, series),
        },
      };
    };
    const note = async (
      tx: StoreTx,
      action: 'series:draft' | 'series:skip',
      documentId: string,
    ) => {
      const all = seriesOf(await ctx.settingsOf(tx));
      await saveSeries(
        tx,
        all.map((entry) =>
          entry.id === id && seriesDue(entry, month) ? { ...entry, lastMonth: month } : entry,
        ),
      );
      await ctx.audit(tx, action, documentId, { id, month });
    };
    const saveIn = ctx.saveDraftIn;
    if (saveIn) {
      return store.transaction(async (tx) => {
        const next = await pending(tx);
        if (!next) return null;
        if ('billed' in next) {
          await note(tx, 'series:skip', next.billed.id);
          return next;
        }
        const draft = await saveIn(tx, next.input);
        await note(tx, 'series:draft', draft.id);
        return { draft };
      });
    }
    const next = await store.transaction(pending);
    if (!next) return null;
    if ('billed' in next) {
      await store.transaction((tx) => note(tx, 'series:skip', next.billed.id));
      return next;
    }
    const draft = await ctx.saveDraft(next.input);
    await store.transaction((tx) => note(tx, 'series:draft', draft.id));
    return { draft };
  }

  /**
   * Wie ein Beleg heißt, an dem etwas scheiterte, damit die Nutzerin weiß, wo
   * sie nacharbeiten muss: ausgestellt mit Nummer und Kunde, ein Entwurf als
   * „Entwurf · Projekt · Kunde". Lässt er sich nicht lesen, bleibt `fallback`.
   */
  async function labelOf(id: string, fallback: string): Promise<string> {
    try {
      return await store.transaction(async (tx) => {
        const doc = await tx.getDocument(id);
        if (!doc) return fallback;
        if (doc.number) return issuedLabel(doc);
        const customer = doc.customerId ? await tx.getCustomer(doc.customerId) : null;
        return [fallback, doc.project?.label, customer?.name].filter((part) => !!part).join(' · ');
      });
    } catch {
      return fallback;
    }
  }

  /**
   * Belegt den Beleg für diesen Versand, wenn er sich verschicken lässt. Lesen
   * und Belegen sind eine Transaktion: Von zwei Geräten zugleich schickt ihn nur
   * eines. `once`: Was schon verschickt ist, kommt ohne `sendingSince` zurück.
   */
  function claim(id: string, { once = false } = {}): Promise<Document> {
    if (!ctx.mailer) throw new TaxoneError('Der Versand per E-Mail ist nicht eingerichtet.');
    return store.transaction(async (tx) => {
      const doc = await tx.getDocument(id);
      if (!doc || !doc.number || doc.status === 'draft') {
        throw new TaxoneError('Verschicken lässt sich nur ein ausgestellter Beleg.');
      }
      const { sendingSince: before, ...free } = doc;
      if (once && doc.sentAt) return free;
      const at = ctx.stamp();
      if (before && Math.abs(Date.parse(at) - Date.parse(before)) < SENDING_MS) {
        throw new TaxoneError(UNDERWAY);
      }
      const claimed: Document = { ...free, sendingSince: at };
      await tx.updateDocument(claimed);
      return claimed;
    });
  }

  /** Schickt einen belegten Beleg. Ist keine E-Mail hinaus, wird er gleich wieder frei. */
  async function deliver(doc: Document): Promise<string> {
    try {
      return await mail(doc);
    } catch (error) {
      try {
        await store.transaction(async (tx) => {
          const current = await tx.getDocument(doc.id);
          if (current?.sendingSince !== doc.sendingSince) return;
          const { sendingSince: _since, ...free } = current!;
          await tx.updateDocument(free);
        });
      } catch (failure) {
        // Dann wird er nach `SENDING_MS` von selbst frei; gemeldet wird der erste Fehler.
        ctx.report?.('monthly-run', failure);
      }
      throw error;
    }
  }

  /**
   * Schickt die E-Mail mit der PDF an die Adresse am Beleg und gibt sie zurück.
   * Wirft es, ist keine E-Mail hinaus.
   */
  async function mail(doc: Document): Promise<string> {
    const mailer = ctx.mailer;
    if (!mailer) throw new TaxoneError('Der Versand per E-Mail ist nicht eingerichtet.');
    const to = doc.customerSnapshot?.email?.trim();
    if (!to) throw new TaxoneError(NO_ADDRESS);
    const file = await store.readFile(doc.id, 'pdf');
    if (!file) throw new TaxoneError('Zu diesem Beleg gibt es keine PDF.');
    const record = doc.kind === 'invoice' ? ((await ctx.serviceRecord?.(doc.id)) ?? null) : null;
    const seller = doc.sellerSnapshot;
    const from = seller?.ownerName || seller?.name || '';
    const [article, noun] = NOUN[doc.kind];
    const gross = doc.totals ? fmtEUR(Math.abs(doc.totals.grossCents)) : '';
    const text = [
      'Guten Tag,',
      '',
      `anbei erhalten Sie ${article} ${doc.number} vom ${fmtDate(doc.issueDate)}${gross ? ` über ${gross}` : ''}.`,
      ...(doc.kind === 'invoice' ? paymentNote(doc) : []),
      ...(doc.kind === 'invoice'
        ? ['Die PDF enthält die Rechnung auch als E-Rechnung, die sich maschinell einlesen lässt.']
        : []),
      ...(record ? ['Der Leistungsnachweis liegt als zweite Datei bei.'] : []),
      '',
      'Freundliche Grüße',
      from,
    ].join('\n');
    try {
      await mailer({
        to,
        subject: `${noun} ${doc.number}${from ? ` von ${from}` : ''}`,
        text,
        attachments: [
          { fileName: file.fileName, mimeType: file.mimeType, bytes: file.bytes },
          ...(record
            ? [{ fileName: record.fileName, mimeType: 'application/pdf', bytes: record.bytes }]
            : []),
        ],
      });
    } catch (error) {
      ctx.report?.('mail-send', error);
      throw new TaxoneError(
        'Die E-Mail ließ sich nicht verschicken. Bitte später noch einmal versuchen.',
      );
    }
    return to;
  }

  /** Vermerkt am Beleg, wann und wohin er verschickt wurde (nicht Teil des eingefrorenen Belegs). */
  function noteSent(doc: Document, to: string): Promise<Document> {
    return store.transaction(async (tx) => {
      const current = await tx.getDocument(doc.id);
      if (!current) throw new TaxoneError('Diesen Beleg gibt es nicht.');
      const { sendingSince: _since, ...free } = current;
      const sent: Document = {
        ...free,
        sentAt: ctx.stamp(),
        sentTo: to,
        updatedAt: ctx.stamp(),
      };
      await tx.updateDocument(sent);
      await ctx.audit(tx, 'document:sent', doc.id, { number: doc.number });
      return sent;
    });
  }

  const api = {
    /** Was im Monatslauf ansteht: Serien, Entwürfe und was noch nicht verschickt ist. */
    getMonthlyRun(input: { month?: string } = {}): Promise<MonthlyRun> {
      return store.transaction(async (tx) => {
        const today = ctx.today();
        const current = monthOf(today);
        const wanted =
          isMonth(input.month) && input.month <= current ? input.month : runMonthOf(today);
        const settings = await ctx.settingsOf(tx);
        const catalog = await tx.listCatalog();
        const itemName = new Map(catalog.map((item) => [item.id, item.name]));
        // Nur, womit der Lauf rechnet: Entwürfe, ihre Projekte und Unverschicktes (TX1-LST-001).
        const open = await tx.findDocuments({ by: 'drafts' });
        const customers = await customersOf(
          tx,
          [...seriesOf(settings), ...open].map((entry) => entry.customerId),
        );
        const projectIds = [...new Set(open.flatMap(({ projectId: id }) => (id ? [id] : [])))];
        const ofProjects =
          projectIds.length > 0 ? await tx.findDocuments({ by: 'projects', projectIds }) : [];

        const series = seriesOf(settings).map((entry): MonthlySeries => {
          const customer = customers.get(entry.customerId);
          const projectLabel = projectLabelOf(customer, entry.projectId);
          return {
            id: entry.id,
            customerName: customer?.name ?? 'Kunde fehlt',
            ...(projectLabel ? { projectLabel } : {}),
            summary: summaryOf(entry, itemName),
            done: !seriesDue(entry, wanted),
            missing: seriesMonths(entry, wanted).map(monthLabel),
          };
        });

        const runStart = monthStart(runMonthOf(today));
        const drafts = open
          .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
          .map((doc): MonthlyDraft => {
            const customer = doc.customerId ? (customers.get(doc.customerId) ?? null) : null;
            // Geprüft wird der Entwurf, wie ihn `finalize` heute ausstellt: ohne
            // gewähltes Datum mit dem Tag von heute (TX1-PFL-003). Die Positionen
            // bleiben die gespeicherten, damit der Hinweis auf eine geänderte
            // Steuer im Katalog (TX1-KAT-001) mitkommt.
            const asIssued = asIssuedOn(doc, today);
            const findings = checkDocument(asIssued, {
              settings,
              customer,
              catalog,
              today,
              ...(doc.projectId
                ? { projectHoursUsed: projectHours(ofProjects, doc.projectId, doc.id) }
                : {}),
            });
            const errors = findings.filter((finding) => finding.level === 'error');
            const budget = findings.find((finding) => finding.ruleId === 'TX1-PRJ-002-KONTINGENT');
            const end = doc.servicePeriod?.end ?? doc.serviceDate ?? doc.issueDate;
            return {
              id: doc.id,
              customerName: customer?.name ?? 'Noch kein Kunde',
              ...(doc.project ? { projectLabel: doc.project.label } : {}),
              period: doc.servicePeriod
                ? `${fmtDate(doc.servicePeriod.start)} bis ${fmtDate(doc.servicePeriod.end)}`
                : doc.serviceDate
                  ? fmtDate(doc.serviceDate)
                  : 'Tag der Leistung fehlt',
              issueDate: asIssued.issueDate,
              positions: doc.lines.length,
              // Dieselbe Summe, die das Ausstellen ergibt.
              grossCents: computeTotals(linesAtCatalog(doc.lines, catalog), doc.priceMode)
                .grossCents,
              ready: errors.length === 0,
              problems: errors.map((finding) => finding.message),
              warnings: [
                ...new Set(
                  findings
                    .filter((finding) => finding.level === 'warning')
                    .map((finding) => finding.message),
                ),
              ],
              overBudget: Boolean(budget),
              ...(budget ? { budgetWarning: budget.message } : {}),
              older: end < runStart && dayInGermany(doc.updatedAt) < runStart,
            };
          });

        const since = addDays(today, -UNSENT_DAYS);
        const waiting = await tx.findDocuments({ by: 'unsent', since });
        // Ein Stornobeleg nur zu einer Rechnung, die schon verschickt ist.
        const cancelled = waiting.flatMap((doc) =>
          doc.kind === 'cancellation' && doc.cancelsDocumentId ? [doc.cancelsDocumentId] : [],
        );
        const sent = new Set(
          (cancelled.length > 0 ? await tx.findDocuments({ by: 'ids', ids: cancelled }) : [])
            .filter((doc) => doc.sentAt)
            .map((doc) => doc.id),
        );
        const unsent = waiting
          .filter((doc) => doc.kind === 'invoice' || sent.has(doc.cancelsDocumentId ?? ''))
          .sort((a, b) => ((a.number ?? '') < (b.number ?? '') ? 1 : -1))
          .map(
            (doc): MonthlyIssued => ({
              id: doc.id,
              kind: doc.kind === 'cancellation' ? 'cancellation' : 'invoice',
              number: doc.number!,
              customerName: doc.customerSnapshot?.name ?? '',
              issueDate: doc.issueDate,
              grossCents: doc.totals?.grossCents ?? 0,
              email: doc.customerSnapshot?.email?.trim() || null,
              paid: doc.status === 'paid',
            }),
          );

        return {
          month: wanted,
          label: monthLabel(wanted),
          previous: addMonths(wanted, -1),
          next: wanted < current ? addMonths(wanted, 1) : null,
          series,
          dueCount: series.filter((entry) => !entry.done).length,
          dueLabel: monthSpanLabel(oldestMissing(seriesOf(settings), wanted), wanted),
          drafts,
          unsent,
          mailReady: !!ctx.mailer,
        };
      });
    },

    /**
     * „Jeden Monat so": Aus einer Rechnung wird eine Serie. Der Monat der
     * Rechnung gilt als erledigt; der nächste Entwurf entsteht für den Monat danach.
     * Die Serie gilt ab jetzt: Monate vor dem anstehenden legt sie nicht nach,
     * auch wenn die Rechnung älter ist.
     */
    saveSeriesFromDocument(documentId: string): Promise<InvoiceSeries> {
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(documentId);
        if (!doc || doc.kind !== 'invoice' || !doc.customerId) {
          throw new TaxoneError('Eine Serie entsteht aus einer Rechnung mit Kunde.');
        }
        const catalog = new Map((await tx.listCatalog()).map((item) => [item.id, item]));
        const lines = doc.lines
          .filter((line) => line.catalogItemId && line.quantity > 0)
          .map((line) => {
            const item = catalog.get(line.catalogItemId!);
            // Ein eigener Preis der Rechnung (TX1-KAT-003, Vermerk ownPrice) gilt auch
            // für die Serie; ein inzwischen geänderter Katalogpreis ist keiner.
            const own = !item || line.ownPrice === true;
            return {
              catalogItemId: line.catalogItemId!,
              quantity: line.quantity,
              ...(own ? { unitPriceCents: line.unitPriceCents } : {}),
            };
          });
        if (lines.length === 0)
          throw new TaxoneError('Diese Rechnung hat keine Leistung aus dem Katalog.');
        const settings = await ctx.settingsOf(tx);
        const all = seriesOf(settings);
        const same = (entry: InvoiceSeries) =>
          entry.customerId === doc.customerId &&
          (entry.projectId ?? '') === (doc.projectId ?? '') &&
          JSON.stringify(entry.lines) === JSON.stringify(lines);
        if (all.some(same)) throw new TaxoneError('Diese Serie gibt es schon.');
        if (all.length >= MAX_SERIES) throw new TaxoneError('Das sind zu viele Serien.');
        const covered = monthOf(doc.servicePeriod?.end ?? doc.serviceDate ?? doc.issueDate);
        const beforeRun = addMonths(runMonthOf(ctx.today()), -1);
        const series: InvoiceSeries = {
          id: newId(),
          customerId: doc.customerId,
          ...(doc.projectId ? { projectId: doc.projectId } : {}),
          lines,
          // Damit ein eigener Preis auch nach einem Wechsel der Kundenart derselbe Betrag bleibt.
          priceMode: doc.priceMode,
          lastMonth: covered > beforeRun ? covered : beforeRun,
          createdAt: ctx.stamp(),
        };
        await saveSeries(tx, [...all, series]);
        await ctx.audit(tx, 'series:create', documentId, { id: series.id, lines: lines.length });
        return series;
      });
    },

    /** Die Serie endet. Schon angelegte Entwürfe und Rechnungen bleiben. */
    stopSeries(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const all = seriesOf(await ctx.settingsOf(tx));
        if (!all.some((entry) => entry.id === id))
          throw new TaxoneError('Diese Serie gibt es nicht.');
        await saveSeries(
          tx,
          all.filter((entry) => entry.id !== id),
        );
        await ctx.audit(tx, 'series:stop', null, { id });
      });
    },

    /**
     * Legt für jede Serie jeden Monat bis `month` an, der ihr noch fehlt: je
     * Monat einen Entwurf über den ganzen Monat, den ältesten zuerst und
     * höchstens `MAX_CATCH_UP` auf einmal. Ein ausgelassener Monat geht so nicht
     * verloren. Zweimal aufgerufen entsteht nichts doppelt. Ein Aufruf legt
     * höchstens `RUN_BLOCK` Monate an; der nächste bekommt `remaining` als `ids`
     * und versucht dann nur, was in diesem Lauf noch offen ist. Einen Monat, den
     * schon eine Rechnung oder ein Entwurf berechnet (`billedIn`), legt es nicht
     * an; das Ergebnis nennt ihn als erledigt mit einem Hinweis (`note`) auf den
     * Beleg, damit die Nutzerin prüfen kann. Hat ein Kunde mehrere Serien, nennt
     * die Zeile auch Projekt und Leistungen.
     */
    async prepareMonth(input: { month: string; ids?: string[] }): Promise<MonthlyOutcome> {
      if (!isMonth(input.month) || input.month > monthOf(ctx.today())) {
        throw new TaxoneError('Dieser Monat lässt sich noch nicht vorbereiten.');
      }
      const month = input.month;
      const wanted = parse(prepareIdsSchema, input.ids);
      const { due, customers, itemName } = await store.transaction(async (tx) => {
        const due = seriesOf(await ctx.settingsOf(tx)).filter((entry) => seriesDue(entry, month));
        return {
          due,
          customers: await customersOf(
            tx,
            due.map((entry) => entry.customerId),
          ),
          itemName: new Map((await tx.listCatalog()).map((item) => [item.id, item.name])),
        };
      });
      const units = due.flatMap((series) =>
        seriesMonths(series, month)
          .slice(0, MAX_CATCH_UP)
          .map((missing) => ({ series, missing, id: unitId(series.id, missing) })),
      );
      const open = wanted ? units.filter((unit) => wanted.includes(unit.id)) : units;
      const { block, rest } = blockOf(open);
      const outcome: MonthlyOutcome = { results: [], done: 0 };
      /** Scheitert eine Serie, warten ihre späteren Monate, damit keine Lücke entsteht. */
      const stuck = new Set<string>();
      const nameOf = (series: InvoiceSeries): string => {
        const customer = customers.get(series.customerId);
        // Hat der Kunde mehrere Serien, nennt die Zeile auch Projekt und Leistungen; sonst stünden zwei gleich da.
        const twin = due.some(
          (other) => other.id !== series.id && other.customerId === series.customerId,
        );
        return [
          customer?.name ?? 'Kunde fehlt',
          ...(twin
            ? [projectLabelOf(customer, series.projectId), summaryOf(series, itemName)]
            : []),
        ]
          .filter((part) => !!part)
          .join(' · ');
      };
      for (const { series, missing, id } of block) {
        if (stuck.has(series.id)) continue;
        const label = `${nameOf(series)} · ${monthLabel(missing)}`;
        try {
          const made = await draftFor(series.id, missing);
          if (!made) continue;
          if ('billed' in made) {
            // Kein Fehler, aber ein Hinweis: Der Monat ist erledigt; sie soll sehen, welcher Beleg ihn schon hat.
            outcome.results.push({ id, label, ok: true, note: alreadyBilled(made.billed) });
            outcome.done += 1;
            continue;
          }
          outcome.results.push({ id: made.draft.id, label, ok: true });
          outcome.done += 1;
        } catch (error) {
          if (!(error instanceof TaxoneError)) throw error;
          // Etwa ein Kunde oder eine Leistung, die es nicht mehr gibt: Die Serie
          // bleibt ab diesem Monat offen.
          outcome.results.push({ id: series.id, label, ok: false, error: error.message });
          stuck.add(series.id);
        }
      }
      const remaining = rest.filter((unit) => !stuck.has(unit.series.id)).map((unit) => unit.id);
      return remaining.length > 0 ? { ...outcome, remaining } : outcome;
    },

    /**
     * Stellt die gewählten Entwürfe aus, einen nach dem anderen. Ein Fehler hält
     * die übrigen nicht auf. Ohne selbst gewähltes Datum trägt jede Rechnung den
     * Tag des Ausstellens (`finalize`, TX1-PFL-003), wie es der Lauf anzeigt.
     * Ein Aufruf stellt höchstens `RUN_BLOCK` aus und nennt die übrigen in
     * `remaining`. Was schon ausgestellt ist (die Antwort eines früheren Aufrufs
     * ging verloren, oder es geschah auf einem anderen Gerät), gilt als erledigt
     * und bekommt keine zweite Nummer.
     */
    async issueDrafts(input: { ids: string[] }): Promise<MonthlyOutcome> {
      const { ids } = parse(idsSchema, input);
      const { block, rest } = blockOf([...new Set(ids)]);
      const outcome: MonthlyOutcome = { results: [], done: 0 };
      for (const id of block) {
        try {
          const doc = await ctx.finalize(id);
          outcome.results.push({ id, label: issuedLabel(doc), ok: true });
          outcome.done += 1;
        } catch (error) {
          if (!(error instanceof TaxoneError)) throw error;
          const doc = await store.transaction((tx) => tx.getDocument(id));
          if (doc?.kind === 'invoice' && doc.number) {
            const label = issuedLabel(doc);
            outcome.results.push({ id, label, ok: true, note: 'War schon ausgestellt.' });
            outcome.done += 1;
            continue;
          }
          outcome.results.push({
            id,
            label: await labelOf(id, 'Entwurf'),
            ok: false,
            error: error.message,
          });
        }
      }
      return rest.length > 0 ? { ...outcome, remaining: rest } : outcome;
    },

    /**
     * Verschickt einen ausgestellten Beleg als PDF an die Adresse am Beleg und
     * vermerkt es. Auch ein schon verschickter geht so noch einmal hinaus.
     */
    async sendDocument(id: string): Promise<Document> {
      const doc = await claim(id);
      const to = await deliver(doc);
      try {
        return await noteSent(doc, to);
      } catch (error) {
        ctx.report?.('monthly-run', error);
        throw new TaxoneError(notNoted(to));
      }
    },

    /**
     * Verschickt mehrere Belege nacheinander und nennt im Ergebnis jeden mit
     * Nummer und Kunde. Ein Fehler vor oder beim Senden hält die übrigen nicht
     * auf, auch ein unerwarteter. Was schon verschickt ist oder gerade verschickt
     * wird (etwa auf einem anderen Gerät), geht nicht noch einmal hinaus. Lässt sich der Versand nach
     * der E-Mail nicht vermerken, hält der Lauf an: Sonst gingen die übrigen
     * ohne Vermerk hinaus und beim nächsten Versuch ein zweites Mal (`halted`).
     * Ein Aufruf verschickt höchstens `RUN_BLOCK` und nennt die übrigen in `remaining`.
     */
    async sendDocuments(input: { ids: string[] }): Promise<MonthlyOutcome> {
      const { ids } = parse(idsSchema, input);
      const outcome: MonthlyOutcome = { results: [], done: 0 };
      const queue = [...new Set(ids)];
      const { block, rest: later } = blockOf(queue);
      for (const [index, id] of block.entries()) {
        let doc: Document;
        try {
          doc = await claim(id, { once: true });
        } catch (error) {
          outcome.results.push({
            id,
            label: await labelOf(id, 'Beleg'),
            ok: false,
            error: messageOf(error),
          });
          continue;
        }
        const label = issuedLabel(doc);
        if (doc.sentAt && !doc.sendingSince) {
          outcome.results.push({
            id,
            label,
            ok: false,
            error: alreadySent(doc.sentAt, doc.sentTo),
          });
          continue;
        }
        let to: string;
        try {
          to = await deliver(doc);
        } catch (error) {
          outcome.results.push({ id, label, ok: false, error: messageOf(error) });
          continue;
        }
        try {
          const sent = await noteSent(doc, to);
          outcome.results.push({ id, label: `${doc.number} an ${sent.sentTo}`, ok: true });
          outcome.done += 1;
        } catch (error) {
          ctx.report?.('monthly-run', error);
          outcome.results.push({
            id,
            label: `${doc.number} an ${to}`,
            ok: false,
            error: notNoted(),
          });
          for (const rest of queue.slice(index + 1)) {
            outcome.results.push({
              id: rest,
              label: await labelOf(rest, 'Beleg'),
              ok: false,
              error: HALTED,
            });
          }
          return { ...outcome, halted: true };
        }
      }
      return later.length > 0 ? { ...outcome, remaining: later } : outcome;
    },
  };
  return api;
}

/**
 * Wie viele Serien für den anstehenden Monat noch keinen Entwurf haben: für den
 * nächsten Schritt. `from` ist der älteste Monat, der dabei fehlt; `label` nennt
 * alle in Worten („September bis Oktober 2026").
 */
export function seriesDueCount(
  settings: Settings,
  today: IsoDate,
): { month: Month; count: number; from: Month; label: string } {
  const month = runMonthOf(today);
  const due = (settings.series ?? []).filter((entry) => seriesDue(entry, month));
  const from = oldestMissing(due, month);
  return { month, count: due.length, from, label: monthSpanLabel(from, month) };
}
