// =============================================================================
// Eingangsrechnungen: Rechnungen, die andere an den Betrieb stellen.
//
// Sie kommen als weitergeleitete E-Mail oder als hochgeladene Datei bzw. Foto
// herein. Der Eingang hält die Datei unverändert fest und daneben die wenigen
// Angaben, die zum Prüfen und Bezahlen nötig sind. Bei einer E-Rechnung liest
// taxone diese Angaben aus der XML; sonst trägt die Nutzerin sie ein.
//
// Ablauf: neu → geprüft → bezahlt. „Aussortiert" ist alles, was keine Rechnung
// an den Betrieb ist (Werbung, falsch weitergeleitete Post).
//
// Fachregel TX1-EIN-001 (docs/fachregeln.md).
// =============================================================================

import type { IsoDate } from './dates';
import { utf16Of } from './encoding';
import { fmtEUR, type Cents } from './money';
import { restCents, type PartPayment } from './payments';
import type { Finding, Seller } from './types';

export type InboundStatus = 'new' | 'checked' | 'paid' | 'rejected';
export type InboundSource = 'mail' | 'upload';
/** einvoice: E-Rechnung mit lesbarer XML (auch eingebettet in einer PDF). */
export type InboundFormat = 'einvoice' | 'pdf' | 'image' | 'text';
export type InboundFileType = 'pdf' | 'xml' | 'jpeg' | 'png' | 'webp' | 'text';

export const INBOUND_MIME: Record<InboundFileType, string> = {
  pdf: 'application/pdf',
  xml: 'application/xml',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  text: 'text/plain; charset=utf-8',
};

/** Größte einzelne Datei und größte Zahl von Dateien je Eingang. */
export const MAX_INBOUND_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_INBOUND_FILES = 20;

export interface InboundFileInfo {
  id: string;
  fileName: string;
  type: InboundFileType;
  size: number;
  sha256: string;
  /** Die Rechnung selbst oder eine Anlage dazu. */
  role: 'invoice' | 'attachment';
}

/** Datei eines Eingangs mit Inhalt, unverändert wie empfangen. */
export interface InboundStoredFile {
  inboundId: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  sha256: string;
}

export interface InboundVatGroup {
  /** Kategorie nach EN 16931 (S, E, AE, Z …). */
  category: string;
  ratePercent: number;
  netCents: Cents;
  vatCents: Cents;
}

/**
 * Anhang einer E-Mail, der kein Beleg geworden ist und den die Nutzerin kennen
 * sollte. `format`: ließ sich nicht öffnen (etwa Word); `heic`: ein Foto im
 * Format HEIC; `size`: größer als die Grenze je Datei; `bank`: ein Kontoauszug.
 * Den übernimmt taxone aus einer E-Mail nicht: Absender lassen sich fälschen,
 * und ein Auszug vermerkt Zahlungen, die sich nicht wieder löschen lassen.
 * `limit`: mehr Anhänge als `MAX_INBOUND_FILES` in einer E-Mail. Für sie steht
 * ein Eintrag; `count` sagt, für wie viele, und `fileName` nennt die ersten.
 */
export interface InboundDroppedFile {
  fileName: string;
  reason: 'format' | 'heic' | 'size' | 'bank' | 'limit';
  count?: number;
}

export interface InboundMail {
  /** Wer die E-Mail an das Postfach geschickt hat. */
  from: string;
  subject: string;
  date?: string;
  messageId?: string;
  /** `false`: Absender steht nicht auf der Liste der erlaubten Absender. */
  senderKnown?: boolean;
  /**
   * Anhänge, die kein Beleg geworden sind (höchstens zehn, dazu vorn ein Eintrag
   * für alle über der Grenze). Kalendereinträge, Visitenkarten, Signaturen und
   * Bilder aus dem Text stehen nicht darin.
   */
  dropped?: InboundDroppedFile[];
}

/**
 * Eine Datei, die beim Empfang nicht angekommen ist. `count`: Bei zu vielen
 * Dateien auf einmal steht ein Eintrag für alle übrigen; `fileName` nennt dann
 * die ersten davon.
 */
export interface InboundSkipped {
  fileName: string;
  reason: string;
  count?: number;
}

/** Angaben, die sich bei einer E-Rechnung nachtragen lassen, wenn sie darin fehlen. */
export type InboundSupplement = 'supplierName' | 'invoiceDate' | 'grossCents';

export interface InboundInvoice {
  id: string;
  status: InboundStatus;
  source: InboundSource;
  format: InboundFormat;
  receivedAt: string;
  mail?: InboundMail;
  businessUnitId: string | null;
  /** Konto, in das die Nutzerin die Rechnung gelegt hat (./ledger.ts). */
  accountId?: string;

  supplierName: string;
  supplierVatId?: string;
  supplierTaxNumber?: string;
  invoiceNumber: string;
  invoiceDate: IsoDate | null;
  dueDate: IsoDate | null;
  /** credit: Gutschrift oder Rechnungskorrektur zu unseren Gunsten. */
  docType: 'invoice' | 'credit';
  currency: string;
  netCents: Cents | null;
  vatCents: Cents | null;
  grossCents: Cents | null;
  /**
   * Zahlbetrag der E-Rechnung, wenn er vom Rechnungsbetrag abweicht (etwa nach einer Anzahlung).
   * Er gilt für „zu bezahlen", Fälligkeit und Kontoabgleich; gebucht wird der Rechnungsbetrag.
   */
  payableCents?: Cents;
  /**
   * Gutschrift an den Betrieb (Gutschriftverfahren, Typ 389 oder 261, oder der
   * Betrieb steht selbst als Verkäufer darin). Gegenüber ist dann der Käufer; er
   * steht in `supplierName`. Das ist keine Ausgabe und nichts zu bezahlen.
   */
  selfBilled?: boolean;
  /** Der Lieferant zieht den Betrag per Lastschrift ein; die Nutzerin überweist nicht. */
  directDebit?: boolean;
  vatGroups?: InboundVatGroup[];
  iban?: string;
  /** An wen die Rechnung laut E-Rechnung gerichtet ist. */
  buyerName?: string;
  /**
   * Bei fremder Währung: der Betrag in Euro, wie er abgebucht oder überwiesen
   * wurde. Erst damit zählt die Rechnung in Summen und Konten; die Beträge der
   * E-Rechnung bleiben, wie sie sind.
   */
  euroCents?: Cents;
  /**
   * Die Angaben zur Rechnung stammen aus der E-Rechnung und sind nicht änderbar.
   * `false` bei `format: 'einvoice'`: Etwas darin war nicht eindeutig zu lesen
   * (TX1-EIN-016). Was lesbar war, steht da und lässt sich ändern.
   */
  extracted: boolean;
  /**
   * Was in der E-Rechnung fehlte oder nicht lesbar war und nachgetragen ist.
   * Das bleibt änderbar, alles andere aus der E-Rechnung nicht.
   */
  supplemented?: InboundSupplement[];
  /**
   * taxone hat die Angaben aus einem Bild oder einer PDF gelesen (Lesedienst der
   * Host-Anwendung). Sie sind dann ein Vorschlag und bleiben änderbar.
   */
  machineRead?: { at: string };
  /**
   * Der Lesedienst soll diesen Beleg noch lesen. Das geschieht nach dem Empfang,
   * damit das Hineinwerfen nie auf ihn wartet. `attempts` zählt die Versuche und
   * steht schon vor dem Lesen da, damit auch einer zählt, bei dem der Prozess
   * stirbt. `running`: Ein Versuch hat begonnen und ist noch nicht zurück.
   */
  awaitsReading?: { attempts: number; running?: true };
  /**
   * Die Nutzerin hat den Beleg der betreuenden Stelle überlassen: Sie weiß nicht
   * weiter, und taxone fragt sie dazu nichts mehr. `payment`: abgegeben bei der
   * Frage, ob bezahlt ist; alles andere war schon beantwortet.
   */
  handedOver?: { at: string; payment?: true };
  note?: string;

  files: InboundFileInfo[];
  checkedAt?: string;
  paidAt?: IsoDate;
  /** Teilzahlungen und Skonto vom Kontoauszug (TX1-BNK-001); beides vermerkt nur der Abgleich. */
  partPayments?: PartPayment[];
  discountCents?: Cents;
  rejectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

// ----- Dateien erkennen --------------------------------------------------------

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

/**
 * Art einer Datei nach ihrem Inhalt, nicht nach Name oder gemeldetem Typ.
 * `null` für alles, was taxone nicht annimmt.
 */
export function sniffInboundFile(bytes: Uint8Array): Exclude<InboundFileType, 'text'> | null {
  if (bytes.length < 8) return null;
  // Manche Programme schreiben vor „%PDF-" noch ein paar Bytes.
  const head = bytes.subarray(0, 1024);
  const pdf = ascii('%PDF-');
  for (let index = 0; index + pdf.length <= head.length; index += 1) {
    if (startsWith(head, pdf, index)) return 'pdf';
    if (index > 16) break;
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'webp';

  // XML: optionales BOM (UTF-8 oder UTF-16), Leerraum, dann „<".
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return 'xml';
  const wide = utf16Of(head);
  if (wide) return /^\s*<[?A-Za-z]/.test(new TextDecoder(wide).decode(head)) ? 'xml' : null;
  let index = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  while (index < head.length && [0x20, 0x09, 0x0a, 0x0d].includes(head[index]!)) index += 1;
  if (
    head[index] === 0x3c &&
    (head[index + 1] === 0x3f || /[A-Za-z]/.test(String.fromCharCode(head[index + 1] ?? 0)))
  ) {
    return 'xml';
  }
  return null;
}

/** Marken eines HEIF-Bildes (HEIC); `mif1` und `msf1` tragen auch AVIF-Bilder. */
const HEIF_BRANDS: ReadonlySet<string> = new Set([
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'hevm',
  'hevs',
]);
const HEIF_GENERIC: ReadonlySet<string> = new Set(['mif1', 'msf1']);

/**
 * Ob die Datei ein Foto im Format HEIC (HEIF) ist, wie es viele Handys
 * speichern. taxone nimmt es nicht an, sagt dann aber, was zu tun ist. Erkannt
 * am Anfang der Datei: ab Byte 4 „ftyp", danach die Marke.
 */
export function sniffHeif(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || !startsWith(bytes, ascii('ftyp'), 4)) return false;
  const brand = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const major = brand(8);
  if (HEIF_BRANDS.has(major)) return true;
  if (!HEIF_GENERIC.has(major)) return false;
  // Allgemeine Marke: HEIC nur, wenn die übrigen Marken kein AVIF nennen.
  const size = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const end = Math.min(size, bytes.length, 64);
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (brand(offset).startsWith('avi')) return false;
  }
  return true;
}

/** Warum ein Foto im Format HEIC beim Hochladen nicht angekommen ist, und was zu tun ist. */
export const INBOUND_HEIC_REASON =
  'Fotos im Format HEIC gehen noch nicht. Bitte fotografieren Sie den Beleg direkt hier oder speichern Sie das Bild als JPEG.';

// ----- Meldungen zu nicht Angekommenem ------------------------------------------

/** „a" · „a" und „b" · „a", „b" und „c" · ab vier: „a", „b" und 2 weitere. */
function namesText(names: readonly string[]): string {
  const quoted = names.map((name) => `„${name}"`);
  if (quoted.length > 3) return `${quoted.slice(0, 2).join(', ')} und ${quoted.length - 2} weitere`;
  return quoted.length === 1
    ? quoted[0]!
    : `${quoted.slice(0, -1).join(', ')} und ${quoted[quoted.length - 1]}`;
}

const filesOf = (entry: InboundSkipped) => Math.max(1, entry.count ?? 1);

/**
 * Was beim Hineinwerfen nicht angekommen ist, als Sätze nach der guten
 * Nachricht: zuerst die Zahl der Dateien, dann je Grund die Dateien. Gleiche
 * Gründe stehen zusammen, zu viele auf einmal immer zuerst; was über `max`
 * Gründe hinausgeht, steht als „außerdem" mit seiner Zahl da. Leer, wenn alles
 * angekommen ist.
 */
export function inboundSkippedText(skipped: readonly InboundSkipped[], max = 2): string {
  const total = skipped.reduce((sum, entry) => sum + filesOf(entry), 0);
  if (total === 0) return '';
  const groups: { reason: string; entries: InboundSkipped[]; files: number; overflow: boolean }[] =
    [];
  for (const entry of skipped) {
    const group = groups.find((item) => item.reason === entry.reason);
    if (group) {
      group.entries.push(entry);
      group.files += filesOf(entry);
      group.overflow ||= entry.count !== undefined;
    } else {
      groups.push({
        reason: entry.reason,
        entries: [entry],
        files: filesOf(entry),
        overflow: entry.count !== undefined,
      });
    }
  }
  groups.sort((a, b) => Number(b.overflow) - Number(a.overflow));
  const parts = [
    total === 1 ? 'Eine Datei ist nicht angekommen.' : `${total} Dateien sind nicht angekommen.`,
  ];
  let told = 0;
  for (const group of groups.slice(0, Math.max(1, max))) {
    const shown = group.entries.slice(0, 2);
    const rest = group.files - shown.reduce((sum, entry) => sum + filesOf(entry), 0);
    const names = shown.map((entry) =>
      filesOf(entry) > 1 ? entry.fileName : `„${entry.fileName}"`,
    );
    const list =
      rest > 0
        ? `${names.join(', ')} und ${rest} weitere`
        : names.length === 2
          ? `${names[0]} und ${names[1]}`
          : names[0]!;
    parts.push(`${list}: ${group.reason}`);
    told += group.files;
  }
  if (told < total) {
    parts.push(
      `Außerdem ${total - told === 1 ? 'eine weitere Datei' : `${total - told} weitere Dateien`}.`,
    );
  }
  return parts.join(' ');
}

const MAX_FILE_MB = MAX_INBOUND_FILE_BYTES / 1024 / 1024;

/**
 * Was zu den Anhängen einer E-Mail zu sagen ist, die kein Beleg geworden sind
 * (TX1-EIN-008): welche, warum und was die Nutzerin tun kann. `null` ohne solche.
 */
export function inboundDroppedNote(
  dropped: readonly InboundDroppedFile[] | undefined,
): { message: string; hint: string } | null {
  if (!dropped || dropped.length === 0) return null;
  const named = (reason: InboundDroppedFile['reason']) =>
    dropped.filter((file) => file.reason === reason).map((file) => file.fileName);
  const unreadable = named('format');
  const heic = named('heic');
  const large = named('size');
  const bank = named('bank');
  const over = dropped.filter((file) => file.reason === 'limit');
  const overCount = over.reduce((sum, file) => sum + Math.max(1, file.count ?? 1), 0);
  const message: string[] = [];
  const hint: string[] = [];
  // Zu viele auf einmal zuerst: Sie fehlen ganz, nicht nur als Beleg.
  if (overCount > 0) {
    const overNames = over.map((file) => file.fileName).join(', ');
    message.push(
      `Mehr als ${MAX_INBOUND_FILES} Anhänge in einer E-Mail gehen nicht. ${
        overCount === 1
          ? `Übrig blieb „${overNames}".`
          : `Übrig blieben ${overCount}: ${overNames}.`
      }`,
    );
    hint.push(
      `Bitte ${overCount === 1 ? 'ihn' : 'sie'} für sich in einer neuen E-Mail schicken oder unter „Belege" hochladen.`,
    );
  }
  if (unreadable.length > 0) {
    message.push(
      unreadable.length === 1
        ? `Der Anhang ${namesText(unreadable)} ließ sich nicht öffnen.`
        : `Die Anhänge ${namesText(unreadable)} ließen sich nicht öffnen.`,
    );
    hint.push('Ist es ein Beleg, bitte als PDF oder Foto schicken lassen.');
  }
  if (heic.length > 0) {
    message.push(
      heic.length === 1
        ? `Das Foto ${namesText(heic)} ist im Format HEIC. Das geht noch nicht.`
        : `Die Fotos ${namesText(heic)} sind im Format HEIC. Das geht noch nicht.`,
    );
    hint.push(
      heic.length === 1
        ? 'Das Foto bitte als JPEG schicken oder den Beleg unter „Belege" fotografieren.'
        : 'Die Fotos bitte als JPEG schicken oder die Belege unter „Belege" fotografieren.',
    );
  }
  if (large.length > 0) {
    message.push(
      large.length === 1
        ? `Der Anhang ${namesText(large)} ist größer als ${MAX_FILE_MB} MB.`
        : `Die Anhänge ${namesText(large)} sind größer als ${MAX_FILE_MB} MB.`,
    );
    hint.push('Ist es ein Beleg, bitte kleiner schicken lassen oder ein Foto davon hochladen.');
  }
  if (bank.length > 0) {
    message.push(
      bank.length === 1
        ? `Im Anhang war ein Kontoauszug: ${namesText(bank)}.`
        : `Im Anhang waren Kontoauszüge: ${namesText(bank)}.`,
    );
    hint.push(
      `Aus einer E-Mail wird kein Kontoauszug übernommen. Bitte laden Sie ${
        bank.length === 1 ? 'ihn' : 'sie'
      } unter „Belege" selbst hoch.`,
    );
  }
  return { message: message.join(' '), hint: hint.join(' ') };
}

/** Dateiname ohne Pfad und Steuerzeichen, damit er gefahrlos angezeigt und ausgeliefert werden kann. */
export function safeFileName(name: string, fallback = 'datei'): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .trim();
  const cut = base.length > 120 ? `${base.slice(0, 100)}…${base.slice(-12)}` : base;
  return cut || fallback;
}

/**
 * Dateiname für ein Archiv wie das Monatspaket: nur Buchstaben, Ziffern, Punkt,
 * Unterstrich, Leerzeichen und Bindestrich, höchstens `max` Zeichen. Gekürzt
 * wird vor der Endung, damit sich die Datei weiter per Doppelklick öffnen lässt.
 * Als Endung zählt nur ein Punkt mit bis zu zehn Buchstaben oder Ziffern dahinter
 * („. KG" in einem Firmennamen ist keine).
 */
export function archiveFileName(name: string, fallback = 'datei', max = 90): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '_')
    .replace(/^[. ]+/, '')
    .trim();
  const ending = /\.[\p{L}\p{N}]{1,10}$/u.exec(cleaned)?.[0] ?? '';
  const stem = cleaned
    .slice(0, cleaned.length - ending.length)
    .slice(0, Math.max(1, max - ending.length))
    // Windows verträgt keinen Punkt und kein Leerzeichen am Ende eines Namens.
    .replace(/[. ]+$/, '');
  return stem ? `${stem}${ending}` : fallback;
}

// ----- Vergleiche --------------------------------------------------------------

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const normalizeId = (value: string | undefined) => (value ?? '').toUpperCase().replace(/\s+/g, '');

interface SupplierKey {
  vatId: string;
  name: string;
}

const supplierKey = (
  invoice: Pick<InboundInvoice, 'supplierVatId' | 'supplierName'>,
): SupplierKey => ({
  vatId: normalizeId(invoice.supplierVatId),
  name: normalize(invoice.supplierName),
});

/**
 * Woran taxone erkennt, dass zwei Eingänge zusammengehören, in Vergleichsform:
 * Nummer und Name ohne Leer- und Satzzeichen in Kleinbuchstaben, USt-IdNr. und
 * IBAN ohne Leerzeichen in Großbuchstaben. Leer, was nicht eingetragen ist.
 */
export interface InboundKeys extends SupplierKey {
  number: string;
  iban: string;
}

export const inboundKeys = (
  invoice: Pick<InboundInvoice, 'supplierVatId' | 'supplierName' | 'invoiceNumber' | 'iban'>,
): InboundKeys => ({
  ...supplierKey(invoice),
  number: normalize(invoice.invoiceNumber),
  iban: normalizeId(invoice.iban),
});

/** Wozu verwandte Eingänge gesucht sind (`relatedInbound`). */
export interface InboundTraits extends InboundKeys {
  invoiceDate: IsoDate | null;
  grossCents: Cents | null;
}

export const inboundTraits = (invoice: InboundInvoice): InboundTraits => ({
  ...inboundKeys(invoice),
  invoiceDate: invoice.invoiceDate,
  grossCents: invoice.grossCents,
});

function sameSupplierKey(a: SupplierKey, b: SupplierKey): boolean {
  if (a.vatId && b.vatId) return a.vatId === b.vatId;
  return a.name !== '' && a.name === b.name;
}

/** Ob zwei Eingänge vom selben Lieferanten stammen: gleiche USt-IdNr., sonst gleicher Name. */
export function sameSupplier(a: InboundInvoice, b: InboundInvoice): boolean {
  return sameSupplierKey(supplierKey(a), supplierKey(b));
}

/**
 * Der Bestand, vorbereitet für die Suche nach dem, was zu einem Beleg passen
 * kann: gleiche Rechnungsnummer, gleicher Tag mit gleichem Betrag, derselbe
 * Lieferant. Eine Liste bildet ihn einmal (`inboundIndex`), statt jeden Beleg
 * mit allen anderen zu vergleichen. Aussortiertes steht nicht darin; jede Suche
 * liefert in der Reihenfolge des Bestands, den Beleg selbst eingeschlossen.
 */
export interface InboundIndex {
  /** Mit dieser Rechnungsnummer, verglichen ohne Leer- und Satzzeichen; leer bei leerer Nummer. */
  withNumber(invoiceNumber: string): readonly InboundInvoice[];
  /** Vom selben Rechnungsdatum mit demselben Betrag. */
  withDayAndAmount(invoiceDate: IsoDate, grossCents: Cents): readonly InboundInvoice[];
  /** Vom selben Lieferanten wie `invoice`, genau nach `sameSupplier`. */
  fromSupplierOf(invoice: InboundInvoice): readonly InboundInvoice[];
  /**
   * Der zuletzt eingegangene Beleg desselben Lieferanten, der in einem Konto
   * liegt; bei gleichem Zeitpunkt der spätere im Bestand. Kann `invoice` selbst
   * sein, wenn er in einem Konto liegt. Für den Kontovorschlag, ohne für jeden
   * Beleg alle Belege des Lieferanten durchzugehen.
   */
  newestWithAccountOf(invoice: InboundInvoice): InboundInvoice | null;
}

/** Ein Beleg im Index: wann er eingegangen ist und wo er im Bestand steht. */
interface Newest {
  at: string;
  position: number;
}

/** Ob `a` jünger ist als `b`: später eingegangen, bei gleichem Zeitpunkt später im Bestand. */
const newer = (a: Newest, b: Newest) => (a.at === b.at ? a.position > b.position : a.at > b.at);

export function inboundIndex(invoices: readonly InboundInvoice[]): InboundIndex {
  const active = invoices.filter((invoice) => invoice.status !== 'rejected');
  const keys = active.map(supplierKey);
  const byNumber = new Map<string, InboundInvoice[]>();
  const byDayAmount = new Map<string, InboundInvoice[]>();
  // Positionen im Bestand: So bleibt die Reihenfolge, wenn USt-IdNr. und Name zusammenkommen.
  const byVatId = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  // Jüngster Beleg mit Konto: je USt-IdNr., je Name ohne USt-IdNr. und je Name überhaupt.
  // Zusammen ergeben sie genau `sameSupplier` (siehe `newestWithAccountOf`).
  const accountByVatId = new Map<string, Newest>();
  const accountByNameWithoutVatId = new Map<string, Newest>();
  const accountByName = new Map<string, Newest>();
  const add = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  const keep = (map: Map<string, Newest>, key: string, entry: Newest) => {
    const known = map.get(key);
    if (!known || newer(entry, known)) map.set(key, entry);
  };
  active.forEach((invoice, position) => {
    const number = normalize(invoice.invoiceNumber);
    if (number) add(byNumber, number, invoice);
    if (invoice.invoiceDate !== null && invoice.grossCents !== null) {
      add(byDayAmount, `${invoice.invoiceDate}|${invoice.grossCents}`, invoice);
    }
    const key = keys[position]!;
    if (key.vatId) add(byVatId, key.vatId, position);
    if (key.name) add(byName, key.name, position);
    if (invoice.accountId) {
      const entry = { at: invoice.receivedAt, position };
      if (key.vatId) keep(accountByVatId, key.vatId, entry);
      if (key.name) {
        keep(accountByName, key.name, entry);
        if (!key.vatId) keep(accountByNameWithoutVatId, key.name, entry);
      }
    }
  });
  const none: readonly InboundInvoice[] = [];
  return {
    withNumber: (invoiceNumber) => byNumber.get(normalize(invoiceNumber)) ?? none,
    withDayAndAmount: (invoiceDate, grossCents) =>
      byDayAmount.get(`${invoiceDate}|${grossCents}`) ?? none,
    fromSupplierOf(invoice) {
      const key = supplierKey(invoice);
      const positions = new Set([
        ...(key.vatId ? (byVatId.get(key.vatId) ?? []) : []),
        ...(key.name ? (byName.get(key.name) ?? []) : []),
      ]);
      return [...positions]
        .sort((a, b) => a - b)
        .filter((position) => sameSupplierKey(key, keys[position]!))
        .map((position) => active[position]!);
    },
    newestWithAccountOf(invoice) {
      const key = supplierKey(invoice);
      // Mit USt-IdNr.: dieselbe USt-IdNr. oder derselbe Name ohne USt-IdNr.; ohne: derselbe Name.
      const found = key.vatId
        ? [
            accountByVatId.get(key.vatId),
            key.name ? accountByNameWithoutVatId.get(key.name) : undefined,
          ]
        : [key.name ? accountByName.get(key.name) : undefined];
      let best: Newest | undefined;
      for (const entry of found) {
        if (entry && (!best || newer(entry, best))) best = entry;
      }
      return best ? active[best.position]! : null;
    },
  };
}

/**
 * Aus dem Bestand genau das, was Hinweise (`checkInbound`) und Kontovorschlag
 * (`suggestedAccountId`) zu den Eingängen `to` brauchen, in der Reihenfolge des
 * Bestands und ohne Aussortiertes:
 *   - jeder mit derselben Rechnungsnummer;
 *   - jeder vom selben Rechnungsdatum mit demselben Betrag;
 *   - von ihren Lieferanten (gleiche USt-IdNr. oder gleicher Name) je USt-IdNr.
 *     und Name die beiden jüngsten geprüften oder bezahlten zu jeder
 *     Bankverbindung und die beiden jüngsten in einem Konto. Zwei, weil einer
 *     davon der Beleg selbst sein kann.
 * So wächst die Antwort nicht mit der Zahl der Belege eines Stammlieferanten.
 */
export function relatedInbound(
  all: readonly InboundInvoice[],
  to: readonly InboundTraits[],
): InboundInvoice[] {
  const wanted = (of: (traits: InboundTraits) => string) => new Set(to.map(of).filter(Boolean));
  const dayAmount = (item: Pick<InboundTraits, 'invoiceDate' | 'grossCents'>) =>
    item.invoiceDate === null || item.grossCents === null
      ? ''
      : `${item.invoiceDate}|${item.grossCents}`;
  const [numbers, days] = [wanted((traits) => traits.number), wanted(dayAmount)];
  const [vatIds, names] = [wanted((traits) => traits.vatId), wanted((traits) => traits.name)];
  const active = all.filter((invoice) => invoice.status !== 'rejected');
  const found = new Set<InboundInvoice>();
  const seen = new Map<string, number>();
  const newest = active
    .map((invoice, position) => ({ invoice, at: invoice.receivedAt, position }))
    .sort((a, b) => (newer(a, b) ? -1 : 1));
  for (const { invoice } of newest) {
    const keys = inboundKeys(invoice);
    if (numbers.has(keys.number) || days.has(dayAmount(invoice))) found.add(invoice);
    if (!vatIds.has(keys.vatId) && !names.has(keys.name)) continue;
    const groups = [
      ...(keys.iban && (invoice.status === 'checked' || invoice.status === 'paid')
        ? [JSON.stringify([keys.vatId, keys.name, keys.iban])]
        : []),
      ...(invoice.accountId ? [JSON.stringify([keys.vatId, keys.name])] : []),
    ];
    for (const group of groups) {
      const count = seen.get(group) ?? 0;
      seen.set(group, count + 1);
      if (count < 2) found.add(invoice);
    }
  }
  return active.filter((invoice) => found.has(invoice));
}

/** Anreden, Titel und Rechtsformen: Sie unterscheiden keinen Namen. */
const NAME_NOISE: ReadonlySet<string> = new Set([
  'frau',
  'herr',
  'herrn',
  'familie',
  'fam',
  'dr',
  'prof',
  'inh',
  'inhaber',
  'inhaberin',
  'und',
  'gbr',
  'kg',
  'gmbh',
  'ug',
  'haftungsbeschraenkt',
  'ohg',
  'ek',
  'eg',
  'ag',
  'co',
]);

/**
 * Rechtsformen mit Punkten („e.K.", „e. Kfm.", „e.V."): Zerlegt bliebe das „e"
 * als Initiale stehen. Mit Leerzeichen kann „E. K." auch für zwei Vornamen stehen
 * („E. K. Beispiel"); als Rechtsform gilt es dann nur am Ende oder vor einem Komma.
 */
const DOTTED_FORM = /(^|[^\p{L}])e\.(?:\s*(?:kfm|kfr)|k|v|g)\.?(?!\p{L})/gu;
const DOTTED_FORM_SPACED = /(^|[^\p{L}])e\.\s+(?:k|v|g)\.?(?=\s*(?:[,;)]|$))/gu;

/** Wörter eines Namens: klein, Umlaute umschrieben, ohne Anrede und Rechtsform. */
function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(DOTTED_FORM, '$1 ')
    .replace(DOTTED_FORM_SPACED, '$1 ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '' && !NAME_NOISE.has(word));
}

/**
 * Ob ein Empfänger einen eigenen Namen nennt, Wort für Wort: Die Reihenfolge
 * zählt nicht („Beispiel, Erika"), und ein Vorname darf als Initiale stehen
 * („Frau E. Beispiel"). Jedes Wort des eigenen Namens muss vorkommen, mindestens
 * eines ausgeschrieben; „Erika Musterbürger" ist nicht „Erika Beispiel".
 */
function namesOwn(buyerName: string, ownName: string): boolean {
  const own = nameWords(ownName).filter((word) => word.length > 1);
  if (own.length === 0) return false;
  const buyer = nameWords(buyerName);
  const full = new Set(buyer.filter((word) => word.length > 1));
  const initials = new Set(buyer.filter((word) => word.length === 1));
  return (
    own.some((word) => full.has(word)) &&
    own.every((word) => full.has(word) || initials.has(word.charAt(0)))
  );
}

/**
 * Ob ein Name der des Betriebs oder seiner Inhaberin ist, auch mit Rechtsform
 * („Musterhof Beispiel GbR"), umgestellt („Beispiel, Erika") oder mit Anrede.
 * Für den Empfänger einer Rechnung (TX1-EIN-005) und den Käufer im
 * Gutschriftverfahren.
 */
export function inboundNameIsOwn(
  name: string | undefined,
  seller: Pick<Seller, 'name' | 'ownerName'>,
): boolean {
  const value = normalize(name ?? '');
  if (value === '') return false;
  return [seller.name, seller.ownerName ?? '']
    .filter((own) => normalize(own) !== '')
    .some((own) => value.includes(normalize(own)) || namesOwn(name ?? '', own));
}

export function inboundInUnit(invoice: InboundInvoice, businessUnitId?: string | null): boolean {
  return !businessUnitId || !invoice.businessUnitId || invoice.businessUnitId === businessUnitId;
}

/** Was ein Lesedienst aus einem Bild oder einer PDF gelesen hat; jedes Feld darf fehlen. */
export interface DocumentReading {
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: IsoDate;
  dueDate?: IsoDate;
  grossCents?: Cents;
  vatCents?: Cents;
  iban?: string;
  docType?: 'invoice' | 'credit';
  /** Auf dem Beleg steht, dass der Betrag abgebucht wird (Lastschrift). */
  directDebit?: boolean;
}

/** Nach so vielen Versuchen ohne Antwort gibt taxone das Lesen eines Belegs auf. */
export const MAX_READ_ATTEMPTS = 3;

/**
 * Ob taxone den Beleg gerade liest: vorgemerkt oder im ersten Versuch. Nach
 * einem Fehlversuch fragt die Zuordnung lieber gleich, statt warten zu lassen.
 */
export function inboundBeingRead(invoice: InboundInvoice): boolean {
  const waiting = invoice.awaitsReading;
  if (!waiting || invoice.status !== 'new') return false;
  return waiting.attempts === 0 || (waiting.attempts === 1 && !!waiting.running);
}

/**
 * Ob ein Beleg ein Konto braucht. Eine Gutschrift an den Betrieb ist keine
 * Ausgabe und gehört in keines der Konten für Ausgaben.
 */
export function inboundNeedsAccount(invoice: InboundInvoice): boolean {
  return !invoice.accountId && !invoice.selfBilled;
}

/**
 * Ob ein Beleg noch auf die Nutzerin wartet: nicht aussortiert, nicht überlassen,
 * und entweder noch neu (es fehlt ihr „bezahlt oder nicht") oder ohne Konto.
 */
export function inboundWaiting(invoice: InboundInvoice): boolean {
  return (
    invoice.status !== 'rejected' &&
    !invoice.handedOver &&
    (invoice.status === 'new' || inboundNeedsAccount(invoice))
  );
}

/**
 * Ob ein Beleg auf dem Stapel liegt: Er wartet (`inboundWaiting`), oder die
 * einzige offene Frage ist, ob er inzwischen bezahlt ist.
 */
export function inboundOnPile(invoice: InboundInvoice): boolean {
  return inboundWaiting(invoice) || (invoice.status === 'checked' && !invoice.handedOver);
}

/** Für die Nutzerin fertig: bezahlt und, wo eines nötig ist, in einem Konto. */
function inboundDone(invoice: InboundInvoice): boolean {
  return invoice.status === 'paid' && !inboundNeedsAccount(invoice);
}

/**
 * Ob die Nutzerin den Beleg der betreuenden Stelle überlassen kann: zu jeder
 * Frage, auch zu der, ob er inzwischen bezahlt ist. Nicht, was aussortiert,
 * fertig oder schon abgegeben ist.
 */
export function inboundCanHandOver(invoice: InboundInvoice): boolean {
  return invoice.status !== 'rejected' && !invoice.handedOver && !inboundDone(invoice);
}

/**
 * Ein überlassener Beleg liegt bei der betreuenden Stelle, bis er fertig ist
 * (nicht mehr neu und in einem Konto), aussortiert oder zurückgeholt wird.
 * Abgegeben bei der Frage nach der Zahlung, ist er erst mit der Zahlung fertig;
 * wird er wieder neu, gilt das nicht mehr, und „Noch nicht bezahlt" gibt ihn
 * der Nutzerin zurück. Jede Änderung läuft hier durch, damit der Vermerk von
 * selbst verschwindet.
 */
export function settleHandOver(invoice: InboundInvoice): InboundInvoice {
  const handed = invoice.handedOver;
  if (!handed) return invoice;
  const done =
    invoice.status === 'rejected' ||
    inboundDone(invoice) ||
    (!handed.payment && invoice.status !== 'new' && !inboundNeedsAccount(invoice));
  if (done) {
    const { handedOver: _handedOver, ...rest } = invoice;
    return rest;
  }
  if (handed.payment && invoice.status === 'new')
    return { ...invoice, handedOver: { at: handed.at } };
  return invoice;
}

/**
 * Eine E-Mail ohne Beleg, zu der noch nichts eingetragen ist. Nur dann fragt
 * die Zuordnung zuerst, ob sie gebraucht wird; ist etwas eingetragen oder ist
 * sie schon geprüft, gilt sie als Beleg wie jeder andere.
 */
export function inboundMailOnly(invoice: InboundInvoice): boolean {
  return (
    invoice.format === 'text' &&
    invoice.status === 'new' &&
    !invoice.supplierName.trim() &&
    !invoice.invoiceNumber.trim() &&
    invoice.invoiceDate === null &&
    invoice.dueDate === null &&
    invoice.grossCents === null &&
    !invoice.accountId
  );
}

/** Offen ist, was noch zu prüfen oder zu bezahlen ist. */
export function inboundIsOpen(invoice: InboundInvoice): boolean {
  return invoice.status === 'new' || invoice.status === 'checked';
}

/** Fällig und noch offen, gleich ob sie überweist oder abgebucht wird. */
function pastDue(invoice: InboundInvoice, today: IsoDate): boolean {
  // Fällig werden kann nur, was zu zahlen ist: keine Gutschrift, keine Gutschrift
  // an den Betrieb und keine Korrekturrechnung mit negativem Betrag.
  const amount = invoice.payableCents ?? invoice.grossCents;
  return (
    inboundIsOpen(invoice) &&
    invoice.docType === 'invoice' &&
    !invoice.selfBilled &&
    (amount === null || amount > 0) &&
    inboundDueCents(invoice) !== 0 &&
    !!invoice.dueDate &&
    invoice.dueDate < today
  );
}

/** Überfällig: Die Nutzerin hätte bezahlen müssen. Eine Lastschrift ist es nie. */
export function inboundOverdue(invoice: InboundInvoice, today: IsoDate): boolean {
  return pastDue(invoice, today) && !invoice.directDebit;
}

/**
 * Lastschrift, deren Tag vorbei ist, ohne dass sie als bezahlt vermerkt ist.
 * Dann fragt taxone, ob abgebucht wurde, damit eine geplatzte Lastschrift auffällt.
 */
export function inboundDebitDue(invoice: InboundInvoice, today: IsoDate): boolean {
  return pastDue(invoice, today) && !!invoice.directDebit;
}

/**
 * Was die Nutzerin selbst noch bezahlen muss: geprüft und offen, ohne
 * Lastschriften und ohne Gutschriften an den Betrieb.
 */
export function inboundToPay(invoice: InboundInvoice): boolean {
  return invoice.status === 'checked' && !invoice.directDebit && !invoice.selfBilled;
}

/**
 * Betrag mit Vorzeichen nach der Art des Belegs: Eine Gutschrift ist negativ,
 * eine Rechnung behält ihr Vorzeichen (eine Korrekturrechnung kann negativ sein).
 */
export function signedForDocType(docType: InboundInvoice['docType'], cents: Cents): Cents {
  return docType === 'credit' ? -Math.abs(cents) : cents;
}

/** Ob der Beleg auf eine andere Währung als Euro lautet. */
export function inboundForeign(invoice: Pick<InboundInvoice, 'currency'>): boolean {
  const code = invoice.currency.trim().toUpperCase();
  return code !== '' && code !== 'EUR';
}

const twoDecimals = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Betrag in der Währung des Belegs: „107,00 €", bei fremder Währung „500,00 USD".
 * Wie bei `fmtEUR` trennt ein geschütztes Leerzeichen Betrag und Währung.
 */
export function fmtInboundAmount(cents: Cents, currency: string): string {
  const code = currency.trim().toUpperCase();
  return code === '' || code === 'EUR'
    ? fmtEUR(cents)
    : `${twoDecimals.format(cents / 100)}\u00a0${code}`;
}

/** Woraus sich ergibt, was an einem Beleg zu zahlen ist. */
export type InboundAmount = Pick<
  InboundInvoice,
  'currency' | 'grossCents' | 'payableCents' | 'euroCents'
>;

/**
 * Was in Euro zu zahlen ist, mit dem Vorzeichen des Belegs, aber ohne das der
 * Gutschrift: in Euro der Zahlbetrag der E-Rechnung bzw. der Betrag, bei fremder
 * Währung der eingetragene Betrag in Euro. `null`, solange er fehlt.
 */
export function inboundEuroCents(invoice: InboundAmount): Cents | null {
  const amount = invoice.payableCents ?? invoice.grossCents;
  if (!inboundForeign(invoice)) return amount;
  if (invoice.euroCents === undefined) return null;
  return amount !== null && amount < 0 ? -Math.abs(invoice.euroCents) : invoice.euroCents;
}

/** Wie `inboundEuroCents`, ohne das, was mit Teilzahlungen schon bezahlt ist (TX1-BNK-001). */
export function inboundDueCents(
  invoice: InboundAmount & Pick<InboundInvoice, 'partPayments'>,
): Cents | null {
  const cents = inboundEuroCents(invoice);
  return cents === null ? null : restCents(cents, invoice);
}

/**
 * Was an einem offenen Beleg noch zu zahlen ist, mit Vorzeichen in Euro, für
 * Summen: Eine Gutschrift mindert sie, Teilzahlungen sind schon abgezogen.
 * Fremde Währung ohne Betrag in Euro zählt nicht.
 */
export function inboundSignedCents(invoice: InboundInvoice): Cents {
  return signedForDocType(invoice.docType, inboundDueCents(invoice) ?? 0);
}

/** Was vor „Geprüft" noch fehlt, in den Worten der Oberfläche. */
export function inboundMissing(invoice: InboundInvoice, unitCount: number): string[] {
  const missing: string[] = [];
  if (!invoice.supplierName.trim()) missing.push('von wem die Rechnung ist');
  if (!invoice.invoiceDate) missing.push('das Rechnungsdatum');
  if (invoice.grossCents === null) missing.push('der Betrag');
  if (unitCount > 1 && !invoice.businessUnitId) missing.push('der Betrieb');
  return missing;
}

// ----- Hinweise zu einem Eingang ----------------------------------------------

export interface InboundCheckContext {
  /** Alle anderen Eingänge des Bestands. */
  others: readonly InboundInvoice[];
  /**
   * Derselbe Bestand, vorbereitet mit `inboundIndex(others)`: Dann sucht
   * `checkInbound` nur, was dort passt. Für Listen, die viele Belege prüfen.
   */
  index?: InboundIndex;
  seller: Seller;
  today: IsoDate;
  unitCount: number;
  fmtDate(date: IsoDate): string;
  /** Wie die betreuende Stelle in der Oberfläche heißt; ohne Angabe „Ihre Betreuung". */
  advisorLabel?: string;
}

export function checkInbound(invoice: InboundInvoice, context: InboundCheckContext): Finding[] {
  const findings: Finding[] = [];
  if (invoice.status === 'rejected') return findings;
  // Mit Index sucht jede Prüfung nur unter dem, was er nennt; ohne unter allen anderen.
  const { index } = context;
  const others = index
    ? []
    : context.others.filter((other) => other.id !== invoice.id && other.status !== 'rejected');
  const candidates = (search: (found: InboundIndex) => readonly InboundInvoice[]) =>
    index ? search(index).filter((other) => other.id !== invoice.id) : others;

  // Dieselbe Rechnung zweimal: gleicher Lieferant und gleiche Rechnungsnummer.
  const number = normalize(invoice.invoiceNumber);
  const twin = number
    ? candidates((found) => found.withNumber(invoice.invoiceNumber)).find(
        (other) => normalize(other.invoiceNumber) === number && sameSupplier(invoice, other),
      )
    : undefined;
  if (twin) {
    findings.push({
      ruleId: 'TX1-EIN-002-DOPPELT',
      level: 'warning',
      message: `Diese Rechnungsnummer gibt es von diesem Lieferanten schon einmal${
        twin.status === 'paid' ? ', und sie ist bereits bezahlt' : ''
      }.`,
      hint: 'Bitte vergleichen und die doppelte aussortieren, damit nichts zweimal bezahlt wird.',
      target: 'inbound',
      refId: twin.id,
    });
  }

  // Derselbe Beleg zweimal, ohne Nummer zum Vergleichen (etwa zweimal fotografiert):
  // gleicher Lieferant, gleiches Datum, gleicher Betrag und gleiche Art.
  const day = invoice.invoiceDate;
  const gross = invoice.grossCents;
  const lookalike =
    twin || day === null || gross === null
      ? undefined
      : candidates((found) => found.withDayAndAmount(day, gross)).find((other) => {
          const otherNumber = normalize(other.invoiceNumber);
          return (
            !(number && otherNumber && number !== otherNumber) &&
            other.invoiceDate === day &&
            other.grossCents === gross &&
            other.docType === invoice.docType &&
            !other.selfBilled === !invoice.selfBilled &&
            sameSupplier(invoice, other)
          );
        });
  if (lookalike) {
    findings.push({
      ruleId: 'TX1-EIN-002-GLEICHER-BELEG',
      level: 'warning',
      message: `Ein Beleg von diesem Lieferanten mit gleichem Datum und Betrag liegt schon vor${
        lookalike.status === 'paid' ? ' und ist bereits bezahlt' : ''
      }.`,
      hint: 'Ist es derselbe Beleg, etwa zweimal fotografiert, bitte einen davon aussortieren, damit nichts doppelt zählt.',
      target: 'inbound',
      refId: lookalike.id,
    });
  }

  // Geänderte Bankverbindung ist das übliche Zeichen einer gefälschten Rechnung.
  const iban = normalizeId(invoice.iban);
  if (iban) {
    const supplier = index
      ? candidates((found) => found.fromSupplierOf(invoice))
      : others.filter((other) => sameSupplier(invoice, other));
    const known = supplier.filter(
      (other) => (other.status === 'checked' || other.status === 'paid') && !!other.iban,
    );
    if (known.length > 0 && known.every((other) => normalizeId(other.iban) !== iban)) {
      findings.push({
        ruleId: 'TX1-EIN-003-BANKVERBINDUNG',
        level: 'warning',
        message:
          'Die Bankverbindung ist eine andere als auf früheren Rechnungen dieses Lieferanten.',
        hint: 'Vor dem Bezahlen beim Lieferanten nachfragen, am besten am Telefon unter einer bekannten Nummer.',
        target: 'inbound',
      });
    }
  }

  if (invoice.mail?.senderKnown === false) {
    findings.push({
      ruleId: 'TX1-EIN-004-ABSENDER',
      level: 'warning',
      message: `Diese E-Mail kam von einer Adresse, die nicht als Absender eingetragen ist: ${invoice.mail.from}.`,
      hint: 'Nur prüfen und bezahlen, wenn Sie die Rechnung kennen.',
      target: 'inbound',
    });
  }

  // In einer Gutschrift an den Betrieb ist der Käufer das Gegenüber, nicht der Betrieb.
  if (invoice.buyerName && !invoice.selfBilled) {
    const buyerName = invoice.buyerName;
    const buyer = normalize(buyerName);
    const own = [context.seller.name, context.seller.ownerName ?? ''].filter(
      (name) => normalize(name) !== '',
    );
    const matches = inboundNameIsOwn(buyerName, context.seller);
    if (buyer && own.length > 0 && !matches) {
      findings.push({
        ruleId: 'TX1-EIN-005-EMPFAENGER',
        level: 'warning',
        message: `Die Rechnung ist an „${invoice.buyerName}" gerichtet, nicht an Sie.`,
        hint: 'Gehört sie nicht zu Ihrem Betrieb, bitte aussortieren.',
        target: 'inbound',
      });
    }
  }

  if (inboundOverdue(invoice, context.today) && invoice.dueDate) {
    findings.push({
      ruleId: 'TX1-EIN-006-FAELLIG',
      level: 'warning',
      message: `Diese Rechnung war am ${context.fmtDate(invoice.dueDate)} fällig.`,
      target: 'inbound',
    });
  }
  if (inboundDebitDue(invoice, context.today) && invoice.dueDate) {
    findings.push({
      ruleId: 'TX1-EIN-006-FAELLIG',
      level: 'warning',
      message: `Der Betrag sollte am ${context.fmtDate(invoice.dueDate)} abgebucht worden sein.`,
      hint: 'Auf dem Kontoauszug nachsehen. Ist nichts abgebucht, beim Lieferanten nachfragen.',
      target: 'inbound',
    });
  }

  // Schon (teilweise) bezahlt oder angerechnet: Gebucht wird der ganze Rechnungsbetrag.
  const payable = invoice.payableCents;
  const amount = (cents: Cents) => fmtInboundAmount(cents, invoice.currency);
  if (
    invoice.docType === 'invoice' &&
    !invoice.selfBilled &&
    gross !== null &&
    gross > 0 &&
    payable !== undefined &&
    payable < gross
  ) {
    findings.push({
      ruleId: 'TX1-EIN-013-ANGERECHNET',
      level: 'info',
      message:
        payable <= 0
          ? `Laut Rechnung ist nichts mehr zu zahlen. Die ${amount(gross)} sind schon bezahlt oder angerechnet.`
          : `Zu zahlen sind noch ${amount(payable)} von ${amount(gross)}. Der Rest ist schon bezahlt oder angerechnet.`,
      hint: `Als Ausgabe zählt der ganze Rechnungsbetrag. Gab es für den angerechneten Teil schon eine eigene Rechnung, etwa über eine Anzahlung, bitte ${context.advisorLabel ?? 'Ihre Betreuung'} fragen, damit nichts doppelt zählt.`,
      target: 'inbound',
    });
  }

  // Eine Korrektur dazu führt taxone mit umgekehrter Richtung (docType 'invoice'):
  // Dann geht Geld zurück, und der Hinweis sagt dasselbe wie Stapel und Kontoabgleich.
  if (invoice.selfBilled) {
    const correction = invoice.docType === 'invoice';
    findings.push({
      ruleId: 'TX1-EIN-014-GUTSCHRIFT',
      level: 'info',
      message: correction
        ? 'Das ist eine Korrektur zu einer Gutschrift an Sie: Darin sind Sie der Verkäufer, hier geht Geld von Ihnen zurück.'
        : 'Das ist eine Gutschrift an Sie: Darin sind Sie der Verkäufer, das Geld bekommen Sie.',
      hint: correction
        ? `Sie zählt nicht als Ausgabe. Ist es eine Kopie Ihrer eigenen Korrektur, bitte aussortieren. Ist unklar, ob Sie etwas zahlen müssen, bitte ${context.advisorLabel ?? 'Ihre Betreuung'} fragen.`
        : 'Sie zählt nicht als Ausgabe. Ist es eine Kopie Ihrer eigenen Rechnung, bitte aussortieren.',
      target: 'inbound',
    });
  }

  // Fremde Währung: In Summen und Konten zählt erst der Betrag in Euro.
  if (inboundForeign(invoice) && invoice.euroCents === undefined) {
    const shown = invoice.payableCents ?? gross;
    findings.push({
      ruleId: 'TX1-EIN-015-WAEHRUNG',
      level: 'info',
      message: `Der Betrag lautet nicht auf Euro${
        shown === null ? '' : `, sondern auf ${amount(shown)}`
      }. In Summen und Konten zählt er erst mit dem Betrag in Euro.`,
      hint: 'Bitte eintragen, wie viel Euro abgebucht oder überwiesen wurden. Das steht auf dem Kontoauszug.',
      target: 'inbound',
    });
  }

  if (invoice.status === 'new' && invoice.format === 'einvoice' && !invoice.extracted) {
    findings.push({
      ruleId: 'TX1-EIN-016-UNKLAR',
      level: 'warning',
      message: 'Diese E-Rechnung ließ sich nicht vollständig lesen.',
      hint: `Bitte die Angaben mit der Rechnung vergleichen und ergänzen, was fehlt. Im Zweifel beim Lieferanten nachfragen oder ${context.advisorLabel ?? 'Ihre Betreuung'} fragen.`,
      target: 'inbound',
    });
  }

  if (invoice.status === 'new') {
    const missing = inboundMissing(invoice, context.unitCount);
    if (missing.length > 0) {
      findings.push({
        ruleId: 'TX1-EIN-007-ANGABEN',
        level: 'info',
        message: `Es fehlt noch: ${missing.join(', ')}.`,
        target: 'inbound',
      });
    }
  }

  // Anhänge, die kein Beleg geworden sind, nennt der Hinweis beim Namen; den
  // Rat zum Kundenportal gibt es nur, wenn wirklich nichts anhing.
  const dropped = inboundDroppedNote(invoice.mail?.dropped);
  if (invoice.format === 'text') {
    findings.push({
      ruleId: 'TX1-EIN-008-OHNE-ANHANG',
      level: 'info',
      message: dropped
        ? `${dropped.message} Abgelegt ist der Text der E-Mail.`
        : 'Diese E-Mail hatte keine Rechnung im Anhang. Abgelegt ist ihr Text.',
      hint:
        dropped?.hint ??
        'Liegt die Rechnung in einem Kundenportal, dort herunterladen und hier hochladen.',
      target: 'inbound',
    });
  } else if (dropped) {
    findings.push({
      ruleId: 'TX1-EIN-008-ANHANG',
      level: 'info',
      message: `Nicht alles aus der E-Mail ist abgelegt. ${dropped.message}`,
      hint: dropped.hint,
      target: 'inbound',
    });
  }
  return findings;
}
