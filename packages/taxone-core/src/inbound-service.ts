// =============================================================================
// Anwendungsfälle für Eingangsrechnungen. Teil des Service aus ./service.ts.
//
// Zwei Wege führen herein, beide über `receiveInbound`: die weitergeleitete
// E-Mail (die Host-Anwendung holt sie ab und übergibt Anhänge und Text) und das
// Hochladen einer Datei oder eines Fotos.
//
// Ins Protokoll gehen nur Kennungen, Daten, Beträge und Datei-Hashes, keine
// Namen von Lieferanten und keine Texte: Beides kann Personen nennen.
// =============================================================================

import { z } from 'zod';
import { looksLikeBankStatement } from './bank';
import { fmtDate, isIsoDate, type IsoDate } from './dates';
import { decodeXml, eInvoiceTooLarge, readEInvoiceXml, type ReadInvoice } from './einvoice/read';
import { TaxoneError } from './errors';
import { sha256Hex } from './hash';
import {
  INBOUND_HEIC_REASON,
  INBOUND_MIME,
  MAX_INBOUND_FILE_BYTES,
  MAX_INBOUND_FILES,
  MAX_READ_ATTEMPTS,
  checkInbound,
  inboundBeingRead,
  inboundCanHandOver,
  inboundForeign,
  inboundInUnit,
  inboundIndex,
  inboundIsOpen,
  inboundMissing,
  inboundNameIsOwn,
  inboundNeedsAccount,
  inboundOverdue,
  inboundSignedCents,
  inboundToPay,
  inboundWaiting,
  safeFileName,
  settleHandOver,
  sniffHeif,
  sniffInboundFile,
  type DocumentReading,
  type InboundDroppedFile,
  type InboundFileInfo,
  type InboundFileType,
  type InboundFormat,
  type InboundInvoice,
  type InboundMail,
  type InboundSkipped,
  type InboundSource,
  type InboundStatus,
  type InboundStoredFile,
  type InboundSupplement,
} from './inbound';
import { suggestedAccountId, type LedgerAccount } from './ledger';
import type { Cents } from './money';
import type { DocumentRenderer } from './service';
import type { Store, StoreTx } from './store';
import type { BusinessUnit, Finding, Seller, Settings } from './types';
import { newId, parse } from './util';

// ----- Eingaben ---------------------------------------------------------------

export interface InboundUpload {
  fileName: string;
  bytes: Uint8Array;
  /** Bild aus dem Text einer E-Mail (Logo, Signatur); wird nicht abgelegt. */
  inline?: boolean;
}

export interface InboundDelivery {
  source: InboundSource;
  mail?: InboundMail;
  /** Text der E-Mail. Abgelegt wird er nur, wenn kein Anhang eine Rechnung ist. */
  text?: string;
  files: InboundUpload[];
  /** Betrieb, in dem gerade gearbeitet wird (beim Hochladen). */
  businessUnitId?: string | null;
}

export interface InboundReceipt {
  created: InboundInvoice[];
  /** Dateinamen, die schon im Eingang liegen. */
  duplicates: string[];
  /**
   * Doppelte, deren Beleg aussortiert ist: wohl versehentlich. taxone holt ihn
   * nicht von selbst zurück (das träfe auch E-Mails und noch einmal hochgeladene
   * Ordner); die Oberfläche verweist auf ihn, dort steht „Zurückholen". Nur
   * gesetzt, wenn es solche gibt.
   */
  setAside?: { fileName: string; id: string }[];
  /**
   * Was nicht angekommen ist. Zu viele Dateien auf einmal stehen als erster
   * Eintrag mit `count`, damit eine gekürzte Meldung sie nie weglässt; den Text
   * dazu baut `inboundSkippedText`.
   */
  skipped: InboundSkipped[];
}

const isoDate = z.string().refine(isIsoDate, 'Bitte ein gültiges Datum angeben.');
const amountCents = z
  .number()
  .int()
  .min(0, 'Bitte einen Betrag ohne Minuszeichen eingeben.')
  .max(9_999_999_999, 'Dieser Betrag ist zu groß.');

const inboundSchema = z.object({
  id: z.string().min(1),
  businessUnitId: z.string().nullable(),
  /** Konto der Rechnung; `null` nimmt sie heraus, ohne Angabe bleibt es. */
  accountId: z.string().nullable().optional(),
  supplierName: z.string().trim().max(200),
  invoiceNumber: z.string().trim().max(80),
  invoiceDate: isoDate.nullable(),
  dueDate: isoDate.nullable(),
  docType: z.enum(['invoice', 'credit']),
  grossCents: amountCents.nullable(),
  /** Im Betrag enthaltene Umsatzsteuer; `null`, wenn nicht angegeben. */
  vatCents: amountCents.nullable(),
  iban: z.string().trim().max(42).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type InboundInput = z.input<typeof inboundSchema>;

/** Das Nötigste zu einem Beleg, den taxone nicht lesen konnte: von wem, wann, wie viel. */
const basicsSchema = z.object({
  supplierName: z.string().trim().min(1, 'Bitte eintragen, von wem der Beleg ist.').max(200),
  invoiceDate: isoDate,
  grossCents: amountCents,
});
export type InboundBasics = z.input<typeof basicsSchema>;

// ----- Sichten ----------------------------------------------------------------

export interface InboundSummary {
  id: string;
  status: InboundStatus;
  format: InboundFormat;
  source: InboundSource;
  docType: InboundInvoice['docType'];
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: IsoDate | null;
  dueDate: IsoDate | null;
  grossCents: Cents | null;
  /**
   * Zahlbetrag der E-Rechnung, wenn er vom Rechnungsbetrag abweicht (etwa nach
   * einer Anzahlung). Was zu bezahlen ist, nennt dann er, nicht `grossCents`.
   */
  payableCents?: Cents;
  /** Währung von `grossCents`; nur „EUR" zählt ohne Weiteres (TX1-EIN-015). */
  currency: string;
  /** Bei fremder Währung: der eingetragene Betrag in Euro. */
  euroCents?: Cents;
  businessUnitId: string | null;
  receivedAt: string;
  overdue: boolean;
  /** Wird per Lastschrift abgebucht. */
  directDebit: boolean;
  /** Gutschrift an den Betrieb: Das Geld kommt herein. */
  selfBilled: boolean;
  /** Zahl der Warnungen (doppelt, andere Bankverbindung, unbekannter Absender …). */
  warnings: number;
  /** Name der Rechnungsdatei, solange noch kein Lieferant eingetragen ist. */
  fileName: string;
  mailFrom?: string;
  mailSubject?: string;
  /** Der betreuenden Stelle überlassen. */
  handedOver: boolean;
  /** Die Angaben hat taxone gelesen. */
  machineRead: boolean;
  /** Wartet in der Zuordnung auf Antworten der Nutzerin. */
  waiting: boolean;
  /** taxone liest den Beleg gerade. */
  reading: boolean;
}

export interface InboundOverview {
  today: IsoDate;
  businessUnits: BusinessUnit[];
  /** Neueste zuerst. */
  items: InboundSummary[];
  counts: Record<InboundStatus, number>;
  /**
   * Geprüft und noch nicht bezahlt; Gutschriften mindern die Summe. Lastschriften
   * und Gutschriften an den Betrieb zählen nicht: Sie muss dafür nichts überweisen.
   * Fremde Währung zählt erst mit ihrem Betrag in Euro.
   */
  toPayCents: Cents;
  overdueCount: number;
  /** Belege, die die Nutzerin der betreuenden Stelle überlassen hat. */
  handedOverCount: number;
}

export interface InboundView {
  invoice: InboundInvoice;
  businessUnits: BusinessUnit[];
  findings: Finding[];
  overdue: boolean;
  /** Was vor „Geprüft" noch fehlt. */
  missing: string[];
  /** Wählbare Konten; ein entferntes nur, wenn die Rechnung darin liegt. */
  accounts: LedgerAccount[];
  /**
   * Konto der jüngsten Rechnung desselben Lieferanten, solange diese hier keines
   * hat. Bei einer Gutschrift an den Betrieb keines: Sie braucht kein Konto.
   */
  suggestedAccountId: string | null;
  /** Konten legt nur die betreuende Stelle an. */
  lockAccounts: boolean;
  /** Buchungstag der Buchung vom Konto, deren resolution {kind:'inbound', refId} auf diesen Beleg zeigt; sonst null. */
  bankBookingDate: IsoDate | null;
  today: IsoDate;
}

// ----- Hilfen -----------------------------------------------------------------

/**
 * Liest einen Beleg, der keine E-Rechnung ist (Foto, einfache PDF). Die
 * Host-Anwendung stellt den Dienst; ohne ihn trägt jemand die Angaben ein.
 * `null` heißt: nichts Brauchbares darauf. Ein Fehler heißt: Der Dienst war
 * nicht erreichbar; taxone versucht es später noch einmal. Aufgerufen wird er
 * nach dem Empfang (`readWaitingInbound`), nie währenddessen.
 */
export type DocumentReader = (file: {
  fileName: string;
  type: 'pdf' | 'jpeg' | 'png' | 'webp';
  bytes: Uint8Array;
}) => Promise<DocumentReading | null>;

/**
 * Ein Name von außen (Lesedienst, E-Rechnung) auf einer Zeile: Umbrüche und
 * andere Leerräume werden zu einem Leerzeichen. Er erscheint in Listen, Fragen
 * und im Lagebild des Assistenten; eine eigene Zeile darin sähe aus wie Programmtext.
 */
const oneLine = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
const MAX_NAME_CHARS = 200;

/** Gelesenes ist fremde Eingabe: Was nicht passt, fällt weg, statt den Empfang zu stören. */
const readingSchema = z.object({
  supplierName: z
    .string()
    .transform(oneLine)
    .pipe(z.string().min(1).max(MAX_NAME_CHARS))
    .optional()
    .catch(undefined),
  invoiceNumber: z.string().trim().min(1).max(80).optional().catch(undefined),
  invoiceDate: z.string().refine(isIsoDate).optional().catch(undefined),
  dueDate: z.string().refine(isIsoDate).optional().catch(undefined),
  grossCents: z.number().int().min(0).max(9_999_999_999).optional().catch(undefined),
  vatCents: z.number().int().min(0).max(9_999_999_999).optional().catch(undefined),
  iban: z.string().trim().min(15).max(42).optional().catch(undefined),
  docType: z.enum(['invoice', 'credit']).optional().catch(undefined),
  directDebit: z.boolean().optional().catch(undefined),
});

interface InboundContext {
  store: Store;
  renderer?: DocumentRenderer;
  documentReader?: DocumentReader;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
  stamp(): string;
}

/** Lässt nicht gesetzte Felder weg. Leere Texte bleiben: Lieferant und Nummer dürfen noch fehlen. */
function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/** Gleicher Absender, Betreff und Datum der E-Mail; eine fehlende Angabe zählt als leer. */
function sameMail(a: InboundMail | undefined, b: InboundMail | undefined): boolean {
  return (
    (a?.from ?? '') === (b?.from ?? '') &&
    (a?.subject ?? '') === (b?.subject ?? '') &&
    (a?.date ?? '') === (b?.date ?? '')
  );
}

/** Kleinere Bilder in einer E-Mail sind Logos und Signaturen, keine Belege. */
const MIN_MAIL_IMAGE_BYTES = 30 * 1024;
const MAX_TEXT_CHARS = 200_000;

/**
 * Was an vielen E-Mails hängt und keine Meldung wert ist: Kalendereinträge,
 * Visitenkarten, Signaturen und die Textteile, die manche Mailprogramme beim
 * Weiterleiten anhängen („ATT00001.htm").
 */
const QUIET_MAIL_FILE = /\.(ics|ical|vcs|vcf|p7s|asc|sig)$|^att\d+\.(html?|txt)$/i;
/** Bilder in Formaten, die taxone nicht annimmt; klein sind auch sie Logos. */
const OTHER_PICTURE = /\.(gif|bmp|ico|svg|tiff?|hei[cf]|avif)$/i;
/** So viele nicht abgelegte Anhänge merkt sich ein Eingang. */
const MAX_DROPPED = 10;

/**
 * Gibt den Prozess für einen Augenblick frei. Eine fremde XML an den Grenzen
 * einzulesen (E-Rechnung, Kontoauszug) kann eine Sekunde und länger dauern.
 * Davor kommen andere Anfragen an die Reihe, statt dass eine E-Mail mit vielen
 * davon den Server am Stück anhält.
 */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Analysed {
  fileName: string;
  type: InboundFileType;
  bytes: Uint8Array;
  sha256: string;
  read: ReadInvoice | null;
}

interface Prepared {
  format: InboundFormat;
  read: ReadInvoice | null;
  files: { info: InboundFileInfo; bytes: Uint8Array }[];
}

/** Was der Lesedienst lesen kann. */
const READABLE: ReadonlySet<InboundFileType> = new Set(['pdf', 'jpeg', 'png', 'webp']);
/** So viele Belege liest taxone gleichzeitig. */
const READ_PARALLEL = 3;

const FORMAT_OF: Record<InboundFileType, InboundFormat> = {
  pdf: 'pdf',
  xml: 'einvoice',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  text: 'text',
};

function fileOf(file: Analysed, role: InboundFileInfo['role']): Prepared['files'][number] {
  return {
    info: {
      id: newId(),
      fileName: file.fileName,
      type: file.type,
      size: file.bytes.length,
      sha256: file.sha256,
      role,
    },
    bytes: file.bytes,
  };
}

const stemOf = (fileName: string) =>
  fileName
    .replace(/\.[^.]*$/, '')
    .trim()
    .toLowerCase();

/** Sichtkopie einer hochgeladenen XML: genau eine PDF mit demselben Namen, nie ein Foto. */
function viewCopyOf(xml: Analysed, plain: readonly Analysed[]): Analysed[] {
  const stem = stemOf(xml.fileName);
  const copies = plain.filter((file) => file.type === 'pdf' && stemOf(file.fileName) === stem);
  return copies.length === 1 ? copies : [];
}

/** Typen nach UNTDID 1001 für Abrechnungen im Gutschriftverfahren. */
const SELF_BILLED_TYPES: ReadonlySet<string> = new Set(['389', '261']);

const idOf = (value: string | undefined) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const nameOf = (value: string | undefined) =>
  (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Ob ein Name der des Betriebs oder seines Inhabers ist (ohne Groß- und Kleinschreibung und Zeichen). */
function ownName(value: string | undefined, seller: Seller): boolean {
  const name = nameOf(value);
  return name !== '' && [seller.name, seller.ownerName].some((own) => nameOf(own) === name);
}

/**
 * Gutschrift an den Betrieb: Gutschriftverfahren laut Rechnungsart, oder der
 * Betrieb steht selbst als Verkäufer darin (Steuernummer, USt-IdNr. oder Name).
 * Steht er im Gutschriftverfahren als Käufer darin und nicht als Verkäufer, hat
 * er selbst abgerechnet (etwa bei einem Lieferanten): Bei einer 389 geht das Geld
 * hinaus, es ist eine gewöhnliche Rechnung; eine 261 korrigiert sie nach unten,
 * Geld kommt zurück (siehe `invoiceOf`). Die E-Rechnung nennt vom Käufer nur den
 * Namen; er zählt auch mit Rechtsform, umgestellt oder mit Anrede.
 */
function selfBilledOf(read: ReadInvoice, seller: Seller | undefined): boolean {
  if (!seller) return SELF_BILLED_TYPES.has(read.typeCode);
  const vatId = idOf(read.sellerVatId);
  const taxNumber = idOf(read.sellerTaxNumber);
  const sellerOwn =
    (vatId !== '' && vatId === idOf(seller.vatId)) ||
    (taxNumber !== '' && taxNumber === idOf(seller.taxNumber)) ||
    ownName(read.sellerName, seller);
  if (sellerOwn) return true;
  return SELF_BILLED_TYPES.has(read.typeCode) && !inboundNameIsOwn(read.buyerName, seller);
}

/**
 * Lastschrift laut E-Rechnung (Zahlungsart 49 oder 59). Das Feld liefert
 * einvoice/read.ts; bis dahin bleibt es leer.
 */
function directDebitOf(read: ReadInvoice | null): boolean {
  return !!read && 'directDebit' in read && read.directDebit === true;
}

/**
 * Trägt bei einer E-Rechnung nach, was darin fehlt oder nicht lesbar war: von
 * wem, von wann, wie viel. Was darin steht, bleibt; Nachgetragenes ist vermerkt
 * und bleibt änderbar. Leere Angaben ändern nichts. Die Umsatzsteuer der
 * E-Rechnung gilt nur zum passenden Betrag (netto plus Steuer), sonst entfällt
 * sie wie bei jedem geänderten Betrag. `null`, wenn es nichts nachzutragen gibt.
 */
function supplementEInvoice(
  invoice: InboundInvoice,
  given: { supplierName?: string; invoiceDate?: IsoDate | null; grossCents?: Cents | null },
): InboundInvoice | null {
  const open = new Set<InboundSupplement>(invoice.supplemented ?? []);
  if (!invoice.supplierName.trim()) open.add('supplierName');
  if (invoice.invoiceDate === null) open.add('invoiceDate');
  if (invoice.grossCents === null) open.add('grossCents');
  if (open.size === 0) return null;
  const next = { ...invoice };
  const done = new Set<InboundSupplement>(invoice.supplemented ?? []);
  const name = given.supplierName?.trim();
  if (open.has('supplierName') && name) {
    next.supplierName = name;
    done.add('supplierName');
  }
  if (open.has('invoiceDate') && given.invoiceDate) {
    next.invoiceDate = given.invoiceDate;
    done.add('invoiceDate');
  }
  if (open.has('grossCents') && given.grossCents !== undefined && given.grossCents !== null) {
    const gross = given.grossCents;
    const vat = invoice.vatCents;
    const fits =
      vat === null ||
      (invoice.netCents !== null
        ? invoice.netCents + vat === gross
        : Math.abs(vat) <= Math.abs(gross));
    next.grossCents = gross;
    if (!fits) {
      next.vatCents = null;
      next.netCents = null;
    }
    done.add('grossCents');
  }
  return done.size > 0 ? { ...next, supplemented: [...done] } : next;
}

function summaryOf(invoice: InboundInvoice, warnings: number, today: IsoDate): InboundSummary {
  return compact({
    id: invoice.id,
    status: invoice.status,
    format: invoice.format,
    source: invoice.source,
    docType: invoice.docType,
    supplierName: invoice.supplierName,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    grossCents: invoice.grossCents,
    payableCents: invoice.payableCents,
    currency: invoice.currency,
    euroCents: inboundForeign(invoice) ? invoice.euroCents : undefined,
    businessUnitId: invoice.businessUnitId,
    receivedAt: invoice.receivedAt,
    overdue: inboundOverdue(invoice, today),
    directDebit: !!invoice.directDebit,
    selfBilled: !!invoice.selfBilled,
    warnings,
    fileName: invoice.files[0]?.fileName ?? '',
    mailFrom: invoice.mail?.from,
    mailSubject: invoice.mail?.subject || undefined,
    handedOver: !!invoice.handedOver,
    machineRead: !!invoice.machineRead,
    waiting: inboundWaiting(invoice),
    reading: inboundBeingRead(invoice),
  }) as InboundSummary;
}

export function createInboundService(ctx: InboundContext) {
  const { store, renderer } = ctx;

  /** Gelesenes prüfen: Was nicht passt, fällt weg. `null`, wenn nichts Brauchbares bleibt. */
  function usableReading(raw: unknown): DocumentReading | null {
    const parsed = readingSchema.safeParse(raw ?? {});
    if (!parsed.success) return null;
    const reading = parsed.data;
    // Ein Beleg von morgen oder mehr Steuer als Betrag: verlesen, also weglassen.
    if (reading.invoiceDate && reading.invoiceDate > ctx.today()) delete reading.invoiceDate;
    if (
      reading.vatCents !== undefined &&
      (reading.grossCents === undefined || reading.vatCents > reading.grossCents)
    ) {
      delete reading.vatCents;
    }
    // Ohne Absender und ohne Betrag ist nichts Brauchbares gelesen.
    return reading.supplierName || reading.grossCents !== undefined ? reading : null;
  }

  /** Trägt Gelesenes ein, wo noch nichts steht. Was schon eingetragen ist, bleibt. */
  function applyReading(
    invoice: InboundInvoice,
    reading: DocumentReading,
    at: string,
  ): InboundInvoice {
    const next = { ...invoice };
    let used = false;
    if (!next.supplierName.trim() && reading.supplierName) {
      next.supplierName = reading.supplierName;
      used = true;
    }
    if (!next.invoiceNumber.trim() && reading.invoiceNumber) {
      next.invoiceNumber = reading.invoiceNumber;
      used = true;
    }
    if (!next.invoiceDate && reading.invoiceDate) {
      next.invoiceDate = reading.invoiceDate;
      used = true;
    }
    if (!next.dueDate && reading.dueDate) {
      next.dueDate = reading.dueDate;
      used = true;
    }
    if (next.grossCents === null && reading.grossCents !== undefined) {
      next.grossCents = reading.grossCents;
      if (reading.docType) next.docType = reading.docType;
      used = true;
    }
    // Die gelesene Steuer gilt nur zum gelesenen Betrag. Hat die Nutzerin einen
    // anderen Betrag eingetragen, passt sie nicht dazu und bleibt weg.
    if (
      next.vatCents === null &&
      reading.vatCents !== undefined &&
      next.grossCents !== null &&
      next.grossCents === reading.grossCents
    ) {
      next.vatCents = reading.vatCents;
      next.netCents = next.grossCents - reading.vatCents;
      used = true;
    }
    if (!next.iban && reading.iban) {
      next.iban = reading.iban.replace(/\s+/g, '').toUpperCase();
      used = true;
    }
    if (!next.directDebit && reading.directDebit && next.docType === 'invoice') {
      next.directDebit = true;
      used = true;
    }
    return used ? { ...next, machineRead: { at } } : next;
  }

  /** Liest einen vorgemerkten Beleg. Der Dienst läuft außerhalb jeder Transaktion. */
  async function readOne(id: string): Promise<'read' | 'empty' | 'failed' | 'skipped'> {
    const invoice = await store.transaction((tx) => tx.getInbound(id));
    const main = invoice?.files[0];
    if (!invoice?.awaitsReading || !main || !ctx.documentReader) return 'skipped';
    // Gelesenes gilt nur für einen neuen Beleg. Was aussortiert, schon geprüft oder
    // eine E-Rechnung ist, geht nicht an den Dienst; die Vormerkung entfällt.
    const wanted = (entry: InboundInvoice) => entry.status === 'new' && !entry.extracted;
    let reading: DocumentReading | null = null;
    let failed = false;
    if (wanted(invoice) && READABLE.has(main.type)) {
      try {
        const file = await store.readInboundFile(invoice.id, main.id);
        if (file) {
          reading = usableReading(
            await ctx.documentReader({
              fileName: main.fileName,
              type: main.type as Parameters<DocumentReader>[0]['type'],
              bytes: file.bytes,
            }),
          );
        }
      } catch {
        failed = true;
      }
    }
    return store.transaction(async (tx) => {
      const current = await tx.getInbound(id);
      if (!current?.awaitsReading) return 'skipped';
      if (!wanted(invoice) || !wanted(current)) {
        const { awaitsReading: _awaitsReading, ...rest } = current;
        await tx.updateInbound(rest);
        return 'skipped';
      }
      const attempts = current.awaitsReading.attempts + 1;
      if (failed && attempts < MAX_READ_ATTEMPTS) {
        await tx.updateInbound({ ...current, awaitsReading: { attempts } });
        return 'failed';
      }
      const { awaitsReading: _awaitsReading, ...rest } = current;
      const at = ctx.stamp();
      // Gelesenes ist ein Vorschlag für einen neuen Beleg; Geprüftes fasst taxone nicht mehr an.
      const next = reading ? applyReading(rest, reading, at) : rest;
      await tx.updateInbound({ ...next, updatedAt: at });
      if (next.machineRead && !current.machineRead) {
        await ctx.audit(tx, 'inbound:read', id, {
          invoiceDate: next.invoiceDate,
          grossCents: next.grossCents,
        });
        return 'read';
      }
      return failed ? 'failed' : 'empty';
    });
  }

  // Ein Durchlauf zur Zeit: Zwei gleichzeitige läsen dieselben Belege doppelt.
  let readQueue: Promise<unknown> = Promise.resolve();

  /**
   * Dateien erkennen und lesen. Läuft vor der Transaktion, weil es rechnet und
   * keine Daten braucht. Zuerst geht es über alle Dateien, was nichts kostet:
   * Leeres, zu Großes, Unbekanntes und Bilder aus dem Text einer E-Mail zählen
   * nicht zur Grenze von `MAX_INBOUND_FILES`. Erst für die übrigen wird gelesen.
   */
  async function analyse(delivery: InboundDelivery): Promise<{
    usable: Analysed[];
    skipped: InboundSkipped[];
    /** Anhänge einer E-Mail, die kein Beleg geworden sind. */
    dropped: InboundDroppedFile[];
  }> {
    const mail = delivery.source === 'mail';
    const skipped: InboundSkipped[] = [];
    const dropped: InboundDroppedFile[] = [];
    /**
     * Ein Anhang einer E-Mail, den die Nutzerin kennen sollte; was an vielen
     * E-Mails hängt, bleibt still. Ohne `reason`: vielleicht ein Kontoauszug,
     * sonst ließ er sich nicht öffnen.
     */
    const drop = (file: InboundUpload, fileName: string, reason?: InboundDroppedFile['reason']) => {
      if (dropped.length >= MAX_DROPPED || file.inline || QUIET_MAIL_FILE.test(fileName)) return;
      const heic = !reason && sniffHeif(file.bytes);
      if ((heic || OTHER_PICTURE.test(fileName)) && file.bytes.length < MIN_MAIL_IMAGE_BYTES)
        return;
      // Ob es ein Kontoauszug ist, zeigt sein Anfang; übernommen wird er ohnehin nicht.
      dropped.push({
        fileName,
        reason: reason ?? (heic ? 'heic' : looksLikeBankStatement(file.bytes) ? 'bank' : 'format'),
      });
    };

    const candidates: {
      file: InboundUpload;
      fileName: string;
      type: Exclude<InboundFileType, 'text'>;
    }[] = [];
    for (const file of delivery.files) {
      const fileName = safeFileName(file.fileName);
      const { bytes } = file;
      if (bytes.length === 0) {
        skipped.push({ fileName, reason: 'Die Datei ist leer.' });
        continue;
      }
      if (bytes.length > MAX_INBOUND_FILE_BYTES) {
        skipped.push({ fileName, reason: 'Die Datei ist größer als 15 MB.' });
        if (mail) drop(file, fileName, 'size');
        continue;
      }
      const type = sniffInboundFile(bytes);
      if (!type) {
        if (mail) {
          drop(file, fileName);
        } else {
          skipped.push({
            fileName,
            // Ein Foto im Format HEIC hält sie für ein Foto: Dann sagt der Grund, was zu tun ist.
            reason: sniffHeif(bytes)
              ? INBOUND_HEIC_REASON
              : 'Dieses Format geht nicht. Möglich sind PDF, E-Rechnung (XML) und Fotos (JPEG, PNG, WebP).',
          });
        }
        continue;
      }
      if (
        mail &&
        FORMAT_OF[type] === 'image' &&
        (file.inline || bytes.length < MIN_MAIL_IMAGE_BYTES)
      ) {
        continue;
      }
      candidates.push({ file, fileName, type });
    }

    // Die Grenze gilt für das, was übrig ist. In einer E-Mail gehen PDF und XML
    // den Fotos vor; die Reihenfolge der Dateien bleibt.
    let chosen = candidates;
    let over: typeof candidates = [];
    if (candidates.length > MAX_INBOUND_FILES) {
      const ranked = mail
        ? [...candidates].sort(
            (a, b) => Number(FORMAT_OF[a.type] === 'image') - Number(FORMAT_OF[b.type] === 'image'),
          )
        : candidates;
      const kept = new Set(ranked.slice(0, MAX_INBOUND_FILES));
      chosen = candidates.filter((candidate) => kept.has(candidate));
      over = candidates.filter((candidate) => !kept.has(candidate));
    }

    const usable: Analysed[] = [];
    const seen = new Set<string>();
    for (const { file, fileName, type } of chosen) {
      const { bytes } = file;
      let read: ReadInvoice | null = null;
      if (type === 'xml') {
        await pause();
        const xmlText = decodeXml(bytes);
        read = readEInvoiceXml(xmlText);
        if (!read) {
          if (eInvoiceTooLarge(xmlText)) {
            // Eine E-Rechnung, auch ohne ihre Anlagen zu groß oder mit mehr
            // Elementen, als gelesen werden (eInvoiceTooLarge): Das sagt
            // taxone, statt sie „keine E-Rechnung" zu nennen. Aus einer E-Mail
            // steht sie zudem wie bisher bei den nicht abgelegten Anhängen, damit
            // sie nicht still verschwindet.
            skipped.push({ fileName, reason: 'Diese E-Rechnung ist zu groß zum Lesen.' });
            if (mail) drop(file, fileName, 'format');
          } else if (mail) {
            drop(file, fileName);
          } else {
            skipped.push({ fileName, reason: 'Diese XML-Datei ist keine E-Rechnung.' });
          }
          continue;
        }
      } else if (type === 'pdf' && renderer?.readEmbeddedInvoice) {
        // Der Worker der Host-Anwendung liest die E-Rechnung gleich mit, unter seinem Zeitlimit.
        read = await renderer.readEmbeddedInvoice(bytes);
      } else if (type === 'pdf' && renderer?.readEmbeddedXml) {
        // Nur die Bytes der eingebetteten XML: gelesen wird hier, je Datei für sich.
        for (const embedded of await renderer.readEmbeddedXml(bytes)) {
          await pause();
          read = readEInvoiceXml(decodeXml(embedded.bytes));
          if (read) break;
        }
      }
      const sha256 = await sha256Hex(bytes);
      if (seen.has(sha256)) continue;
      seen.add(sha256);
      usable.push({ fileName, type, bytes, sha256, read });
    }

    // Zu viele auf einmal: vorn, damit eine gekürzte Meldung es nie weglässt.
    if (over.length > 0) {
      const names = over.map((candidate) => candidate.fileName);
      const fileName =
        names.length <= 2
          ? names.join(', ')
          : `${names.slice(0, 2).join(', ')} und ${names.length - 2} weitere`;
      skipped.unshift({
        fileName,
        reason: mail
          ? `Mehr als ${MAX_INBOUND_FILES} Dateien in einer E-Mail gehen nicht. Bitte diese noch einmal einzeln schicken.`
          : `Mehr als ${MAX_INBOUND_FILES} Dateien auf einmal gehen nicht. Bitte laden Sie diese noch einmal hoch.`,
        count: over.length,
      });
      // Bei einer E-Mail zeigt niemand die Rückmeldung an: Dann steht es an jedem
      // Beleg daraus (TX1-EIN-008), auch über `MAX_DROPPED` hinaus, als ein Eintrag mit der Zahl.
      if (mail) dropped.unshift({ fileName, reason: 'limit', count: over.length });
    }
    return { usable, skipped, dropped };
  }

  /** Aus den Dateien einer Lieferung werden Eingänge: in der Regel einer je Rechnung. */
  async function group(
    delivery: InboundDelivery,
    usable: Analysed[],
    dropped: readonly InboundDroppedFile[],
  ): Promise<Prepared[]> {
    const einvoices = usable.filter((file) => file.read);
    const plain = usable.filter((file) => !file.read);
    const entries: Prepared[] = [];
    const single =
      einvoices.length === 1 && einvoices[0]!.type === 'xml' ? einvoices[0] : undefined;
    // Reine XML-Rechnung in einer E-Mail: Was sonst dabei ist, sind ihre Sichtkopie
    // und ihre Anlagen. Beim Hochladen wirft die Nutzerin oft mehrere Belege auf
    // einmal hinein; dort gehört nur eine PDF mit demselben Namen zur XML, jede
    // andere Datei wird ein eigener Beleg.
    const attached = !single ? [] : delivery.source === 'mail' ? plain : viewCopyOf(single, plain);
    for (const file of einvoices) {
      entries.push({
        format: 'einvoice',
        read: file.read,
        files: [
          fileOf(file, 'invoice'),
          ...(file === single ? attached.map((extra) => fileOf(extra, 'attachment')) : []),
        ],
      });
    }
    for (const file of plain) {
      if (attached.includes(file)) continue;
      entries.push({
        format: FORMAT_OF[file.type],
        read: null,
        files: [fileOf(file, 'invoice')],
      });
    }
    const text = (delivery.text ?? '').trim().slice(0, MAX_TEXT_CHARS);
    if (entries.length === 0 && delivery.source === 'mail' && (text || dropped.length > 0)) {
      // Nichts geht verloren: Eine E-Mail ohne Rechnung im Anhang erscheint mit
      // ihrem Text, auch ohne Text, wenn ein Anhang kein Beleg werden konnte.
      const bytes = new TextEncoder().encode(
        text ||
          `Die E-Mail hatte keinen Text.\n\nNicht abgelegte Anhänge:\n${dropped
            .map((file) => file.fileName)
            .join('\n')}\n`,
      );
      entries.push({
        format: 'text',
        read: null,
        files: [
          fileOf(
            {
              fileName: 'nachricht.txt',
              type: 'text',
              bytes,
              sha256: await sha256Hex(bytes),
              read: null,
            },
            'invoice',
          ),
        ],
      });
    }
    return entries;
  }

  function invoiceOf(
    entry: Prepared,
    delivery: InboundDelivery,
    businessUnitId: string | null,
    at: string,
    seller?: Seller,
    dropped: readonly InboundDroppedFile[] = [],
  ): InboundInvoice {
    const { read } = entry;
    const payable = read?.payableCents ?? null;
    const main = entry.files[0]?.info.type;
    // Was keine E-Rechnung ist, liest der Lesedienst nach dem Empfang (readWaitingInbound).
    const toRead = !!ctx.documentReader && !read && !!main && READABLE.has(main);
    // In einer Gutschrift an den Betrieb ist der Käufer das Gegenüber, und die
    // Richtung kehrt sich um: Aus ihrer Sicht kommt das Geld herein. Steuerkennungen
    // und IBAN darin sind die eigenen.
    const selfBilled = !!read && selfBilledOf(read, seller);
    // Namen aus der XML auf einer Zeile und gekürzt, wie beim Lesedienst.
    const cleanName = (value: string | undefined) =>
      oneLine(value).slice(0, MAX_NAME_CHARS).trimEnd();
    // Eine 261, die keine Gutschrift an den Betrieb ist, hat er als Käufer selbst
    // ausgestellt: Er korrigiert seine Abrechnung beim Lieferanten nach unten.
    const docType: InboundInvoice['docType'] = !read
      ? 'invoice'
      : !selfBilled
        ? read.typeCode === '261'
          ? 'credit'
          : read.docType
        : read.docType === 'credit' || read.typeCode === '261'
          ? 'invoice'
          : 'credit';
    return compact({
      id: newId(),
      status: 'new' as const,
      source: delivery.source,
      format: entry.format,
      receivedAt: at,
      mail: delivery.mail
        ? compact({ ...delivery.mail, dropped: dropped.length > 0 ? [...dropped] : undefined })
        : undefined,
      businessUnitId,
      supplierName: selfBilled
        ? cleanName(read?.buyerName) || cleanName(read?.sellerName)
        : cleanName(read?.sellerName),
      supplierVatId: selfBilled ? undefined : read?.sellerVatId,
      supplierTaxNumber: selfBilled ? undefined : read?.sellerTaxNumber,
      invoiceNumber: read?.number ?? '',
      invoiceDate: read?.issueDate ?? null,
      dueDate: read?.dueDate ?? null,
      docType,
      currency: read?.currency ?? 'EUR',
      netCents: read?.netCents ?? null,
      vatCents: read?.vatCents ?? null,
      grossCents: read?.grossCents ?? null,
      payableCents:
        payable !== null && read?.grossCents !== null && payable !== read?.grossCents
          ? payable
          : undefined,
      selfBilled: selfBilled || undefined,
      directDebit: directDebitOf(read) && docType === 'invoice' && !selfBilled ? true : undefined,
      vatGroups: read && read.vatGroups.length > 0 ? read.vatGroups : undefined,
      iban: selfBilled ? undefined : read?.iban?.replace(/\s+/g, '').toUpperCase() || undefined,
      buyerName: selfBilled ? undefined : cleanName(read?.buyerName) || undefined,
      extracted: !!read,
      awaitsReading: toRead ? { attempts: 0 } : undefined,
      files: entry.files.map((file) => file.info),
      createdAt: at,
      updatedAt: at,
    }) as InboundInvoice;
  }

  type Mutate = (invoice: InboundInvoice, tx: StoreTx) => Promise<InboundInvoice> | InboundInvoice;

  /**
   * Statuswechsel und Änderungen laufen alle über denselben Rahmen. Gibt `mutate`
   * den Beleg unverändert zurück (dasselbe Objekt), gilt schon, was gewünscht ist:
   * Dann wird nichts geschrieben und nichts protokolliert. Läuft in der
   * Transaktion des Aufrufers.
   */
  async function changeWithin(
    tx: StoreTx,
    id: string,
    action: string,
    mutate: Mutate,
  ): Promise<InboundInvoice> {
    const current = await tx.getInbound(id);
    if (!current) throw new TaxoneError('Diesen Beleg gibt es nicht mehr.');
    const mutated = await mutate(current, tx);
    if (mutated === current) return current;
    const next = settleHandOver({ ...mutated, updatedAt: ctx.stamp() });
    await tx.updateInbound(next);
    await ctx.audit(tx, action, id, {
      status: next.status,
      invoiceDate: next.invoiceDate,
      grossCents: next.grossCents,
      paidAt: next.paidAt ?? null,
    });
    return next;
  }

  /** Wie `changeWithin`, in eigener Transaktion. */
  function change(id: string, action: string, mutate: Mutate): Promise<InboundInvoice> {
    return store.transaction((tx) => changeWithin(tx, id, action, mutate));
  }

  async function requireComplete(invoice: InboundInvoice, tx: StoreTx): Promise<void> {
    const units = await tx.listBusinessUnits();
    const missing = inboundMissing(invoice, units.length);
    if (missing.length > 0) {
      throw new TaxoneError(`Bitte erst eintragen: ${missing.join(', ')}.`);
    }
  }

  /**
   * „Bezahlt" in der Transaktion des Aufrufers, mit denselben Prüfungen wie
   * `markInboundPaid`. Der Kontoauszug vermerkt so Zahlung und Zuordnung in
   * einem Schritt (TX1-BNK-001); in den öffentlichen Service gehört das nicht.
   */
  async function payInboundWithin(
    tx: StoreTx,
    id: string,
    paidAt: string,
  ): Promise<InboundInvoice> {
    if (!isIsoDate(paidAt)) throw new TaxoneError('Bitte ein gültiges Datum angeben.');
    if (paidAt > ctx.today()) {
      throw new TaxoneError('Das Zahlungsdatum kann nicht in der Zukunft liegen.');
    }
    return changeWithin(tx, id, 'inbound:pay', async (current, inner) => {
      if (!inboundIsOpen(current)) {
        throw new TaxoneError('Dieser Beleg ist schon bezahlt oder aussortiert.');
      }
      await requireComplete(current, inner);
      return {
        ...current,
        status: 'paid',
        checkedAt: current.checkedAt ?? ctx.stamp(),
        paidAt,
      };
    });
  }

  /** Die Zahlung zurücknehmen, in der Transaktion des Aufrufers. */
  function unpayInboundWithin(tx: StoreTx, id: string): Promise<InboundInvoice> {
    return changeWithin(tx, id, 'inbound:unpay', (current) => {
      if (current.status !== 'paid')
        throw new TaxoneError('Diese Rechnung ist nicht als bezahlt vermerkt.');
      const { paidAt: _paidAt, ...rest } = current;
      return { ...rest, status: 'checked' };
    });
  }

  return {
    /** Nimmt Dateien oder eine weitergeleitete E-Mail in den Eingang auf. */
    async receiveInbound(delivery: InboundDelivery): Promise<InboundReceipt> {
      const { usable, skipped, dropped } = await analyse(delivery);
      const entries = await group(delivery, usable, dropped);
      return store.transaction(async (tx) => {
        const existing = await tx.listInbound();
        const receipt: InboundReceipt = { created: [], duplicates: [], skipped };

        // Dieselbe E-Mail zweimal abgeholt (etwa nach einem Abbruch): nichts tun.
        const messageId = delivery.mail?.messageId;
        if (messageId && existing.some((entry) => entry.mail?.messageId === messageId)) {
          receipt.duplicates = entries.map((entry) => entry.files[0]!.info.fileName);
          return receipt;
        }

        // Wem eine Datei schon gehört; ein Beleg, der nicht aussortiert ist, geht vor.
        const owners = new Map<string, InboundInvoice>();
        const own = (sha256: string, invoice: InboundInvoice) => {
          const owner = owners.get(sha256);
          if (!owner || (owner.status === 'rejected' && invoice.status !== 'rejected')) {
            owners.set(sha256, invoice);
          }
        };
        for (const entry of existing) for (const file of entry.files) own(file.sha256, entry);
        const { seller } = await ctx.settingsOf(tx);
        const units = await tx.listBusinessUnits();
        const wanted = delivery.businessUnitId;
        const businessUnitId =
          wanted && units.some((unit) => unit.id === wanted)
            ? wanted
            : units.length === 1
              ? units[0]!.id
              : null;
        const at = ctx.stamp();

        for (const entry of entries) {
          const main = entry.files[0]!;
          // Der Text einer E-Mail ohne Anhang wiederholt sich (etwa jeden Monat „Ihre
          // Rechnung liegt im Portal"). Dieselbe ist sie nur, wenn auch Absender,
          // Betreff und Datum gleich sind; mit eigener Message-ID ist sie es nie.
          const owner = owners.get(main.info.sha256);
          const twins =
            entry.format === 'text'
              ? messageId
                ? []
                : existing.filter(
                    (other) =>
                      other.format === 'text' &&
                      other.files[0]?.sha256 === main.info.sha256 &&
                      sameMail(other.mail, delivery.mail),
                  )
              : owner
                ? [owner]
                : [];
          const twin = twins.find((other) => other.status !== 'rejected') ?? twins[0];
          if (twin) {
            receipt.duplicates.push(main.info.fileName);
            // Liegt er nur bei Aussortiertem, soll die Nutzerin ihn dort finden.
            if (twin.status === 'rejected') {
              (receipt.setAside ??= []).push({ fileName: main.info.fileName, id: twin.id });
            }
            continue;
          }
          const invoice = invoiceOf(entry, delivery, businessUnitId, at, seller, dropped);
          await tx.insertInbound(invoice);
          for (const file of entry.files) {
            own(file.info.sha256, invoice);
            await tx.putInboundFile({
              inboundId: invoice.id,
              fileId: file.info.id,
              fileName: file.info.fileName,
              mimeType: INBOUND_MIME[file.info.type],
              bytes: file.bytes,
              sha256: file.info.sha256,
            });
          }
          // Von nicht abgelegten Anhängen nur die Zahl: Dateinamen können Personen nennen.
          await ctx.audit(tx, 'inbound:receive', invoice.id, {
            source: invoice.source,
            format: invoice.format,
            files: invoice.files.map((file) => file.sha256),
            ...(dropped.length > 0
              ? { dropped: dropped.reduce((sum, file) => sum + Math.max(1, file.count ?? 1), 0) }
              : {}),
          });
          receipt.created.push(invoice);
        }
        return receipt;
      });
    },

    /**
     * Liest, was auf den Lesedienst wartet: alle Belege, die noch nie gescheitert
     * sind, danach höchstens `limit` mit Fehlversuchen, je die ältesten zuerst.
     * Jeder Beleg kommt je Durchlauf höchstens einmal dran. Scheitert ein ganzer
     * Block, ist der Dienst gestört: Dann endet der Durchlauf, statt bei jedem
     * Beleg auf ihn zu warten; die übrigen neuen zählen einen Fehlversuch und
     * bleiben vorgemerkt.
     * Die Host-Anwendung ruft das nach jedem Empfang und beim Start auf; ein
     * Durchlauf wartet auf den vorigen. Ohne Lesedienst entfällt die Vormerkung.
     */
    readWaitingInbound(limit = 20): Promise<{ read: number; left: number }> {
      const attemptsOf = (invoice: InboundInvoice) => invoice.awaitsReading?.attempts ?? 0;
      const pending = async () =>
        (await store.transaction((tx) => tx.listInbound()))
          .filter((invoice) => invoice.awaitsReading)
          .sort(
            (a, b) =>
              attemptsOf(a) - attemptsOf(b) ||
              (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0),
          );
      const run = readQueue.then(async () => {
        const waiting = await pending();
        if (!ctx.documentReader) {
          await store.transaction(async (tx) => {
            for (const invoice of waiting) {
              const { awaitsReading: _awaitsReading, ...rest } = invoice;
              await tx.updateInbound(rest);
            }
          });
          return { read: 0, left: 0 };
        }
        // Die Liste steht zu Beginn fest: Kein Beleg kommt zweimal dran, und der Durchlauf endet.
        const batch = [
          ...waiting.filter((invoice) => attemptsOf(invoice) === 0),
          ...waiting.filter((invoice) => attemptsOf(invoice) > 0).slice(0, Math.max(0, limit)),
        ];
        let read = 0;
        for (let index = 0; index < batch.length; index += READ_PARALLEL) {
          const results = await Promise.all(
            batch.slice(index, index + READ_PARALLEL).map((invoice) => readOne(invoice.id)),
          );
          read += results.filter((result) => result === 'read').length;
          const answered = results.some((result) => result === 'read' || result === 'empty');
          if (!answered && results.includes('failed')) {
            // Der Dienst ist gestört. Die übrigen neuen Belege gelten als einmal
            // gescheitert: So fragt die Zuordnung gleich, statt auf sie zu warten,
            // und ein späterer Durchlauf versucht es wieder.
            const rest = batch
              .slice(index + READ_PARALLEL)
              .filter((invoice) => attemptsOf(invoice) === 0)
              .map((invoice) => invoice.id);
            if (rest.length > 0) {
              await store.transaction(async (tx) => {
                for (const id of rest) {
                  const current = await tx.getInbound(id);
                  if (current?.awaitsReading?.attempts === 0) {
                    await tx.updateInbound({ ...current, awaitsReading: { attempts: 1 } });
                  }
                }
              });
            }
            break;
          }
        }
        return { read, left: (await pending()).length };
      });
      readQueue = run.catch(() => undefined);
      return run;
    },

    listInboundInvoices(filter: { businessUnitId?: string | null } = {}): Promise<InboundOverview> {
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const businessUnits = await tx.listBusinessUnits();
        const all = await tx.listInbound();
        const today = ctx.today();
        const visible = all.filter((invoice) => inboundInUnit(invoice, filter.businessUnitId));
        const counts: Record<InboundStatus, number> = { new: 0, checked: 0, paid: 0, rejected: 0 };
        let toPayCents = 0;
        let overdueCount = 0;
        // Einmal vorbereitet, statt jeden Beleg mit allen anderen zu vergleichen.
        const index = inboundIndex(all);
        const items = visible.map((invoice) => {
          counts[invoice.status] += 1;
          if (inboundToPay(invoice)) toPayCents += inboundSignedCents(invoice);
          if (inboundOverdue(invoice, today)) overdueCount += 1;
          const warnings = checkInbound(invoice, {
            others: all,
            index,
            seller: settings.seller,
            today,
            unitCount: businessUnits.length,
            fmtDate,
            advisorLabel: settings.advisorLabel,
          }).filter((finding) => finding.level === 'warning').length;
          return summaryOf(invoice, warnings, today);
        });
        items.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
        return {
          today,
          businessUnits,
          items,
          counts,
          toPayCents,
          overdueCount,
          handedOverCount: visible.filter(
            (invoice) => invoice.handedOver && invoice.status !== 'rejected',
          ).length,
        };
      });
    },

    getInboundInvoice(id: string): Promise<InboundView | null> {
      return store.transaction(async (tx) => {
        const invoice = await tx.getInbound(id);
        if (!invoice) return null;
        const settings = await ctx.settingsOf(tx);
        const businessUnits = await tx.listBusinessUnits();
        const today = ctx.today();
        const all = await tx.listInbound();
        const accounts = (await tx.listAccounts()).filter(
          (account) => !account.archived || account.id === invoice.accountId,
        );
        // Eine Gutschrift an den Betrieb gehört in kein Konto für Ausgaben (wie im Stapel).
        const suggestion =
          invoice.accountId || invoice.selfBilled ? null : suggestedAccountId(invoice, all);
        // Hat eine Buchung vom Konto die Zahlung vermerkt, nennt die Seite den Kontoauszug.
        // Ohne Zahlung zählt eine noch nicht gelöste Zuordnung nicht (wie `releaseStale`).
        const booking =
          invoice.status === 'paid'
            ? (await tx.listBankTransactions()).find(
                (entry) => entry.resolution?.kind === 'inbound' && entry.resolution.refId === id,
              )
            : undefined;
        return {
          invoice,
          businessUnits,
          accounts,
          lockAccounts: settings.lockAccounts,
          bankBookingDate: booking?.bookingDate ?? null,
          suggestedAccountId:
            suggestion && accounts.some((account) => account.id === suggestion && !account.archived)
              ? suggestion
              : null,
          findings: checkInbound(invoice, {
            others: all,
            seller: settings.seller,
            today,
            unitCount: businessUnits.length,
            fmtDate,
            advisorLabel: settings.advisorLabel,
          }),
          overdue: inboundOverdue(invoice, today),
          missing: inboundMissing(invoice, businessUnits.length),
          today,
        };
      });
    },

    /**
     * Ob taxone den Beleg noch liest; `null`, wenn es ihn nicht (mehr) gibt. Für
     * die Nachfrage des Stapels alle paar Sekunden: Liest nur diesen Beleg, ohne
     * die Prüfungen gegen alle übrigen wie `getInboundInvoice`.
     */
    getInboundReading(id: string): Promise<boolean | null> {
      return store.transaction(async (tx) => {
        const invoice = await tx.getInbound(id);
        return invoice ? inboundBeingRead(invoice) : null;
      });
    },

    /** Datei eines Eingangs mit Inhalt, unverändert wie empfangen. */
    getInboundFile(inboundId: string, fileId: string): Promise<InboundStoredFile | null> {
      return store.readInboundFile(inboundId, fileId);
    },

    /** Angaben zur Rechnung eintragen oder ändern. */
    async saveInboundInvoice(input: InboundInput): Promise<InboundInvoice> {
      const data = parse(inboundSchema, input);
      return change(data.id, 'inbound:save', async (current, tx) => {
        if (!inboundIsOpen(current)) {
          throw new TaxoneError(
            current.status === 'paid'
              ? 'Eine bezahlte Rechnung lässt sich nicht mehr ändern. Nehmen Sie zuerst die Zahlung zurück.'
              : 'Ein aussortierter Beleg lässt sich nicht ändern. Holen Sie ihn zuerst zurück.',
          );
        }
        const units = await tx.listBusinessUnits();
        if (data.businessUnitId && !units.some((unit) => unit.id === data.businessUnitId)) {
          throw new TaxoneError('Diesen Betrieb gibt es nicht.');
        }
        let accountId = current.accountId;
        if (data.accountId !== undefined) {
          if (data.accountId && data.accountId !== current.accountId) {
            const account = (await tx.listAccounts()).find((entry) => entry.id === data.accountId);
            if (!account || account.archived)
              throw new TaxoneError('Dieses Konto gibt es nicht mehr.');
          }
          accountId = data.accountId ?? undefined;
        }
        const common = {
          ...current,
          accountId,
          businessUnitId: data.businessUnitId,
          note: data.note || undefined,
        };
        if (current.extracted) {
          // Was in der E-Rechnung steht, gilt. Ergänzen lässt sich nur, was dort fehlt:
          // die Fälligkeit und, wenn nicht lesbar, Lieferant, Datum und Betrag.
          const supplemented = supplementEInvoice(common, data) ?? common;
          return compact({
            ...supplemented,
            dueDate: current.dueDate ?? data.dueDate,
          }) as InboundInvoice;
        }
        if (data.grossCents !== null && data.vatCents !== null && data.vatCents > data.grossCents) {
          throw new TaxoneError('Die Umsatzsteuer kann nicht höher sein als der Betrag.');
        }
        return compact({
          ...common,
          supplierName: data.supplierName,
          invoiceNumber: data.invoiceNumber,
          invoiceDate: data.invoiceDate,
          dueDate: data.dueDate,
          docType: data.docType,
          // Eine Gutschrift wird nicht abgebucht.
          directDebit: data.docType === 'invoice' ? current.directDebit : undefined,
          grossCents: data.grossCents,
          vatCents: data.vatCents,
          netCents:
            data.grossCents !== null && data.vatCents !== null
              ? data.grossCents - data.vatCents
              : null,
          iban: data.iban?.replace(/\s+/g, '').toUpperCase() || undefined,
        }) as InboundInvoice;
      });
    },

    /**
     * „Geprüft": Die Rechnung gehört zum Betrieb und stimmt. Ist sie es schon
     * (etwa aus einem zweiten Fenster), bleibt sie, wie sie ist.
     */
    checkInboundInvoice(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:check', async (current, tx) => {
        if (current.status === 'checked') return current;
        if (current.status !== 'new') {
          throw new TaxoneError(
            current.status === 'paid'
              ? 'Dieser Beleg ist schon bezahlt.'
              : 'Dieser Beleg ist aussortiert. Holen Sie ihn zuerst zurück.',
          );
        }
        await requireComplete(current, tx);
        return { ...current, status: 'checked', checkedAt: ctx.stamp() };
      });
    },

    uncheckInboundInvoice(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:uncheck', (current) => {
        if (current.status !== 'checked') {
          throw new TaxoneError(
            'Nur eine geprüfte, noch nicht bezahlte Rechnung lässt sich zurücksetzen.',
          );
        }
        const { checkedAt: _checkedAt, ...rest } = current;
        return { ...rest, status: 'new' };
      });
    },

    /** „Bezahlt". Eine noch nicht geprüfte Rechnung gilt damit zugleich als geprüft. */
    markInboundPaid(id: string, input: { paidAt?: string } = {}): Promise<InboundInvoice> {
      const paidAt = input.paidAt ?? ctx.today();
      return store.transaction((tx) => payInboundWithin(tx, id, paidAt));
    },

    unmarkInboundPaid(id: string): Promise<InboundInvoice> {
      return store.transaction((tx) => unpayInboundWithin(tx, id));
    },

    /** Für den Kontoauszug; service.ts nimmt beides vor dem öffentlichen Service heraus. */
    payInboundWithin,
    unpayInboundWithin,

    /** Aussortieren: keine Rechnung an den Betrieb. Die Datei bleibt erhalten. */
    rejectInboundInvoice(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:reject', (current) => {
        if (!inboundIsOpen(current)) {
          throw new TaxoneError(
            current.status === 'paid'
              ? 'Eine bezahlte Rechnung lässt sich nicht aussortieren.'
              : 'Dieser Beleg ist schon aussortiert.',
          );
        }
        // Was aussortiert ist, liest taxone nicht mehr (TX1-EIN-009); zurückgeholt fragt er nach den Angaben.
        const { checkedAt: _checkedAt, awaitsReading: _awaitsReading, ...rest } = current;
        return { ...rest, status: 'rejected', rejectedAt: ctx.stamp() };
      });
    },

    /** Nur den Betrieb setzen: eine der kleinen Fragen der Zuordnung. */
    assignInboundUnit(id: string, businessUnitId: string): Promise<InboundInvoice> {
      return change(id, 'inbound:unit', async (current, tx) => {
        if (current.status === 'rejected') {
          throw new TaxoneError('Ein aussortierter Beleg gehört zu keinem Betrieb.');
        }
        const units = await tx.listBusinessUnits();
        if (!units.some((unit) => unit.id === businessUnitId)) {
          throw new TaxoneError('Diesen Betrieb gibt es nicht.');
        }
        return { ...current, businessUnitId };
      });
    },

    /**
     * Das Nötigste nachtragen (von wem, wann, wie viel): die Frage der Zuordnung
     * zu einem Beleg, den taxone nicht lesen konnte. Alles Weitere bleibt, wie es
     * ist, bis auf die Umsatzsteuer: Sie gilt nur zum bisherigen Betrag und
     * entfällt, wenn sich der Betrag ändert. Bei einer E-Rechnung gilt nur, was
     * darin fehlt oder nicht lesbar war; der Rest der Angaben bleibt aus ihr.
     */
    async fillInboundBasics(id: string, input: InboundBasics): Promise<InboundInvoice> {
      const data = parse(basicsSchema, input);
      if (data.invoiceDate > ctx.today()) {
        throw new TaxoneError('Das Datum des Belegs kann nicht in der Zukunft liegen.');
      }
      return change(id, 'inbound:basics', (current) => {
        if (!inboundIsOpen(current)) {
          throw new TaxoneError('Dieser Beleg ist schon bezahlt oder aussortiert.');
        }
        if (current.extracted) {
          const supplemented = supplementEInvoice(current, data);
          if (!supplemented) {
            throw new TaxoneError(
              'Diese Angaben stehen in der E-Rechnung und lassen sich nicht ändern.',
            );
          }
          return supplemented;
        }
        const keepsVat = current.vatCents !== null && current.grossCents === data.grossCents;
        return {
          ...current,
          supplierName: data.supplierName,
          invoiceDate: data.invoiceDate,
          grossCents: data.grossCents,
          vatCents: keepsVat ? current.vatCents : null,
          netCents:
            keepsVat && current.vatCents !== null ? data.grossCents - current.vatCents : null,
        };
      });
    },

    /**
     * Der betreuenden Stelle überlassen: Die Nutzerin weiß nicht weiter. Der Beleg
     * bleibt, wie er ist, und taxone fragt sie dazu nichts mehr. Das geht zu jeder
     * Frage, auch zu der, ob er inzwischen bezahlt ist; dann bleibt er bei der
     * betreuenden Stelle, bis er bezahlt, aussortiert oder zurückgeholt ist.
     */
    handOverInbound(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:handover', (current) => {
        if (current.status === 'rejected') {
          throw new TaxoneError('Dieser Beleg ist aussortiert.');
        }
        // Schon abgegeben: Der Tag der Abgabe wird neu gesetzt.
        const { handedOver: _previous, ...rest } = current;
        if (!inboundCanHandOver(rest)) {
          throw new TaxoneError('Dieser Beleg ist schon fertig.');
        }
        // Geprüft und einsortiert: Offen ist nur noch, ob bezahlt ist.
        const payment = rest.status === 'checked' && !inboundNeedsAccount(rest);
        return {
          ...rest,
          handedOver: { at: ctx.stamp(), ...(payment ? { payment: true as const } : {}) },
        };
      });
    },

    /**
     * „Wird abgebucht": Der Lieferant zieht den Betrag per Lastschrift ein. taxone
     * fordert dann nicht zum Bezahlen auf, fragt aber nach dem Tag der Abbuchung,
     * ob sie geklappt hat. Ein neuer Beleg gilt damit als geprüft, wie bei „Noch
     * nicht bezahlt". `false` nimmt den Vermerk zurück.
     */
    setInboundDirectDebit(id: string, directDebit = true): Promise<InboundInvoice> {
      return change(id, directDebit ? 'inbound:debit' : 'inbound:nodebit', async (current, tx) => {
        if (!inboundIsOpen(current)) {
          throw new TaxoneError('Dieser Beleg ist schon bezahlt oder aussortiert.');
        }
        if (!directDebit) {
          const { directDebit: _directDebit, ...rest } = current;
          return rest;
        }
        if (current.docType !== 'invoice' || current.selfBilled) {
          throw new TaxoneError('Bei einer Gutschrift wird nichts abgebucht.');
        }
        if (current.status !== 'new') return { ...current, directDebit: true };
        await requireComplete(current, tx);
        return { ...current, directDebit: true, status: 'checked', checkedAt: ctx.stamp() };
      });
    },

    /**
     * Betrag in Euro zu einem Beleg in fremder Währung (TX1-EIN-015): wie viel
     * abgebucht oder überwiesen wurde. Erst damit zählt er in Summen und Konten;
     * die Beträge der E-Rechnung bleiben, wie sie sind. Das geht auch nach der
     * Zahlung, denn erst dann steht der Betrag auf dem Kontoauszug. `null` nimmt
     * ihn zurück. Ins Protokoll gehen nur Kennung und Betrag.
     */
    async setInboundEuroAmount(id: string, euroCents: number | null): Promise<InboundInvoice> {
      const cents = euroCents === null ? null : parse(amountCents, euroCents);
      return store.transaction(async (tx) => {
        const current = await tx.getInbound(id);
        if (!current) throw new TaxoneError('Diesen Beleg gibt es nicht mehr.');
        if (current.status === 'rejected') {
          throw new TaxoneError('Dieser Beleg ist aussortiert. Holen Sie ihn zuerst zurück.');
        }
        if (!inboundForeign(current)) throw new TaxoneError('Dieser Beleg lautet schon auf Euro.');
        const { euroCents: _previous, ...rest } = current;
        const next = settleHandOver({
          ...rest,
          ...(cents === null ? {} : { euroCents: cents }),
          updatedAt: ctx.stamp(),
        });
        await tx.updateInbound(next);
        await ctx.audit(tx, 'inbound:euro', id, { euroCents: cents });
        return next;
      });
    },

    /** Einen überlassenen Beleg zurückholen. */
    takeBackInbound(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:takeback', (current) => {
        const { handedOver: _handedOver, ...rest } = current;
        return rest;
      });
    },

    restoreInboundInvoice(id: string): Promise<InboundInvoice> {
      return change(id, 'inbound:restore', (current) => {
        if (current.status !== 'rejected')
          throw new TaxoneError('Dieser Beleg ist nicht aussortiert.');
        const { rejectedAt: _rejectedAt, ...rest } = current;
        return { ...rest, status: 'new' };
      });
    },

    /**
     * Endgültig löschen, samt Dateien. Nur für Aussortiertes; die Host-Anwendung
     * erlaubt es nur der betreuenden Stelle.
     */
    deleteInboundInvoice(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const current = await tx.getInbound(id);
        if (!current) return;
        if (current.status !== 'rejected') {
          throw new TaxoneError('Löschen lässt sich nur, was vorher aussortiert wurde.');
        }
        await tx.deleteInbound(id);
        await ctx.audit(tx, 'inbound:delete', id, {
          files: current.files.map((file) => file.sha256),
        });
      });
    },
  };
}
