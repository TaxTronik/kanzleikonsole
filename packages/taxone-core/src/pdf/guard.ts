// =============================================================================
// Vorprüfung einer fremden PDF, bevor pdf-lib sie lädt.
//
// pdf-lib entpackt beim Laden jeden Objektstrom (/ObjStm) und jeden
// Querverweisstrom (/XRef) ganz und ohne Grenze. Eine PDF von wenigen KB kann
// sich so auf Hunderte MB aufblähen und den Server anhalten. Eine kaputte PDF
// kann pdf-lib außerdem dieselben Bytes immer wieder lesen lassen. Deshalb geht
// die Prüfung vorher denselben Weg durch die Datei wie pdf-lib, mit dessen
// eigenem Parser: Kommentare, Kauderwelsch und kaputte Objekte behandelt sie
// genau so. Nur entpackt sie nichts ohne Grenze und zählt den Aufwand:
//   - Objekt- und Querverweisströme dürfen nur ungepackt oder mit genau
//     /FlateDecode gepackt sein. Filterketten, LZW und andere Filter werden
//     abgelehnt.
//   - Gepackte werden zur Probe mit Grenze entpackt, alle Ströme einer PDF
//     zusammen höchstens 32 MB (InflateBudget; dasselbe Budget gilt danach für
//     eingebettete Dateien).
//   - Die Objekte eines Objektstroms werden zur Probe gelesen; bei einem
//     Querverweisstrom zählen Einträge und Feldbreiten (/W).
//   - Jedes gelesene Byte zählt, auch ein wiederholt gelesenes, dazu jedes
//     Byte eines Stroms, den pdf-lib am Stück übernimmt, und jeder
//     Fehlversuch, an dem pdf-lib eine Ausnahme wirft oder ins Protokoll
//     schreibt. Über einem Vielfachen der Dateigröße endet die Prüfung, ebenso
//     bei einem einzelnen Wert über 1 MB.
//   - Listen und Wörterbücher dürfen höchstens 100 Ebenen tief verschachtelt
//     sein. Sonst könnte der Stapel überlaufen, hier oder in pdf-lib, und die
//     beiden gingen verschiedene Wege durch die Datei.
//   - Begrenzt sind auch die Zahl der Listen und Wörterbücher (Speicher beim
//     Laden), die der verschiedenen Namen und, gemessen an der Dateigröße, die
//     der Objekte in Objekt- und Querverweisströmen. Namen und Verweise behält
//     pdf-lib bis zum Ende des Prozesses, auch aus einer abgelehnten Datei.
//   - Ein Strom mit negativer /Length wird abgelehnt: pdf-lib spränge zurück
//     und läse dieselben Objekte ohne Ende.
// Was die Prüfung nicht sicher einordnen kann, gilt als verdächtig, ebenso
// alles, woran pdf-lib beim Laden scheitern würde. Eine abgelehnte PDF wird
// nicht gelesen; sie bleibt eine Rechnung ohne XML.
//
// Nur serverseitig (node:zlib).
// =============================================================================

import { constants, inflateRawSync } from 'node:zlib';
import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObjectParser,
  PDFParser,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';

/** Höchstens so viele Bytes werden aus einer fremden PDF entpackt, alle Ströme zusammen. */
export const MAX_INFLATE_BYTES = 32 * 1024 * 1024;
/** Höchstzahl der Objekt- und Querverweisströme einer PDF. */
const MAX_PACKED_STREAMS = 10_000;
/** Höchstzahl der Objekte in Objektströmen und der Einträge in Querverweisströmen. */
const MAX_PACKED_OBJECTS = 500_000;
/**
 * Dazu höchstens eines davon je 8 Byte der Datei, über einem Sockel: pdf-lib
 * legt für jedes einen Verweis an und behält ihn bis zum Ende des Prozesses.
 * Gewöhnliche PDFs haben höchstens eines je 50 Byte.
 */
const BYTES_PER_PACKED_OBJECT = 8;
const BASE_PACKED_OBJECTS = 10_000;
// Arbeit wird in gelesenen Bytes gezählt. Eine Einheit kostet die Prüfung
// gemessen 25 bis 60 ns, pdf-lib beim Laden danach ähnlich viel: Eine Datei von
// 15 MB kann so beide zusammen einige Sekunden beschäftigen. Die Grenze hält
// das endlich, aber nicht kurz.
/** Arbeit je Byte der Datei; gewöhnliche PDFs brauchen weniger als 7. */
const WORK_PER_BYTE = 12;
/** Arbeit je entpacktem Byte eines Objektstroms. */
const WORK_PER_PACKED_BYTE = 4;
/** Sockel für kleine Dateien. */
const BASE_WORK = 16 * 1024 * 1024;
/** Diese Schritte bauen einen Wert (Text, Name, Zahl) Zeichen für Zeichen; dort kostet jedes Byte so viel mehr. */
const BUILDING_STEPS = [
  'parseString',
  'parseHexString',
  'parseName',
  'parseRawInt',
  'parseRawNumber',
];
const BUILDING_WORK = 4;
/**
 * Längster Wert. Je länger ein Wert, desto teurer wird für pdf-lib jedes
 * weitere Byte; was in einer PDF so groß ist, steht sonst in einem Strom.
 */
const MAX_VALUE_BYTES = 1024 * 1024;
/** Was ein gescheitertes Objekt gelesen hat, liest pdf-lib danach noch einmal. */
const FAILED_READ_WORK = 4;
/** Ein Fehlversuch, an dem pdf-lib eine Ausnahme wirft. */
const FAILURE_WORK = 1000;
/** Eine Warnung, die pdf-lib ins Protokoll schreibt. */
const WARNING_WORK = 10_000;
/** Größte Feldbreite eines Querverweisstroms in Byte; üblich sind 1 bis 4. */
const MAX_XREF_FIELD = 8;
/** Tiefste Verschachtelung von Listen und Wörterbüchern; gewöhnliche PDFs bleiben weit darunter. */
const MAX_NESTING = 100;
/** Diese Schritte öffnen eine Ebene der Verschachtelung. */
const NESTING_STEPS = ['parseArray', 'parseDict'];
/**
 * Höchstzahl der Listen und Wörterbücher einer PDF. Jedes belegt im Speicher
 * ein Vielfaches seiner Bytes; ein Handbuch von 10 MB hat rund 94.000.
 */
const MAX_CONTAINERS = 250_000;
/**
 * Höchstzahl und Gesamtlänge der verschiedenen Namen einer PDF. pdf-lib behält
 * jeden Namen bis zum Ende des Prozesses, auch aus einer abgelehnten Datei.
 * Gewöhnliche PDFs haben höchstens einige tausend, zusammen unter 30 KB.
 */
const MAX_NAMES = 20_000;
const MAX_NAME_BYTES = 256 * 1024;

/** Gemeinsames Budget für alles, was aus einer fremden PDF entpackt wird. */
export class InflateBudget {
  constructor(public remaining: number = MAX_INFLATE_BYTES) {}

  /**
   * Entpackt FlateDecode-Daten (zlib), höchstens `limit` Bytes und nie mehr,
   * als das Budget hergibt. `null`, wenn die Daten kaputt sind oder nicht
   * hineinpassen; die Arbeit bis dahin zählt trotzdem. Mit `whole` muss der
   * Strom vollständig sein, wie pdf-lib es beim Laden verlangt; sonst liefert
   * ein abgeschnittener Rest, was da ist.
   */
  inflate(data: Uint8Array, limit: number = this.remaining, whole = false): Uint8Array | null {
    const max = Math.min(limit, this.remaining);
    // Kopf wie bei pdf-lib: Deflate, stimmige Prüfzahl, kein Wörterbuch.
    const cmf = data[0] ?? -1;
    const flg = data[1] ?? -1;
    if (cmf < 0 || flg < 0 || (cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0 || flg & 0x20)
      return null;
    try {
      // Ohne Kopf und Prüfsumme wie pdf-lib.
      const bytes = inflateRawSync(data.subarray(2), {
        maxOutputLength: Math.max(1, max),
        finishFlush: whole ? constants.Z_FINISH : constants.Z_SYNC_FLUSH,
      });
      if (bytes.length > max) throw new RangeError('Budget');
      this.remaining -= bytes.length;
      return bytes;
    } catch {
      this.remaining -= max;
      return null;
    }
  }
}

/** Was die Prüfung vom Parser braucht; in pdf-lib ist das meiste davon privat. */
interface Bytes {
  next(): number;
  peek(): number | undefined;
  done(): boolean;
  offset(): number;
  moveTo(offset: number): void;
  slice(start: number, end: number): Uint8Array;
}

interface Steps {
  bytes: Bytes;
  parseHeader(): unknown;
  parseIndirectObjectHeader(): unknown;
  parseObject(): unknown;
  parseRawInt(): number;
  skipWhitespaceAndComments(): void;
  matchKeyword(keyword: number[]): boolean;
  maybeParseCrossRefSection(): unknown;
  maybeParseTrailerDict(): unknown;
  maybeParseTrailer(): unknown;
}

const keyword = (text: string) => [...text].map((char) => char.charCodeAt(0));
const OBJ = keyword('obj');
const ENDOBJ = keyword('endobj');
const XREF = keyword('xref');
const TRAILER = keyword('trailer');
const STARTXREF = keyword('startxref');
const FLATE = PDFName.of('FlateDecode');

const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

/** Zu viel gelesen: Die Prüfung bricht ab. */
class TooMuchWork extends Error {}

/**
 * Zählt jedes Byte, das ein Parser liest, auch ein wiederholt gelesenes, und
 * jedes, das er als Strom am Stück übernimmt. Über der Grenze wirft jedes
 * weitere Lesen, auch nachdem pdf-lib eine Ausnahme selbst abgefangen hat;
 * ebenso jede Liste und jedes Wörterbuch zu tief in der Verschachtelung oder
 * über der Höchstzahl, und jeder neue Name über der Grenze.
 */
class Work {
  count = 0;
  /** Wo der Wert beginnt, den der Parser gerade Zeichen für Zeichen baut; sonst -1. */
  private value = -1;
  /** Wie viele Listen und Wörterbücher der Parser gerade offen hat. */
  private nesting = 0;
  /** Listen und Wörterbücher bisher. */
  private containers = 0;
  /** Verschiedene Namen bisher und ihre Länge zusammen. */
  private names = new Set<unknown>();
  private nameBytes = 0;

  constructor(public limit: number) {}

  get exceeded(): boolean {
    return this.count > this.limit;
  }

  add(amount: number): void {
    this.count += amount;
    if (this.exceeded) throw new TooMuchWork();
  }

  /** Führt einen Schritt aus, der einen Wert ab `at` Zeichen für Zeichen baut. */
  building<T>(at: number, step: () => T): T {
    this.value = at;
    try {
      return step();
    } finally {
      this.value = -1;
    }
  }

  /** Lässt den Parser jedes gelesene Byte hier zählen. */
  watch(parser: Steps): void {
    const { bytes } = parser;
    const next = bytes.next.bind(bytes);
    bytes.next = () => {
      if (this.value < 0) {
        this.add(1);
      } else {
        if (bytes.offset() - this.value >= MAX_VALUE_BYTES) this.count = Infinity;
        this.add(1 + BUILDING_WORK);
      }
      return next();
    };
    // Einen Strom überspringt pdf-lib per /Length und kopiert ihn am Stück.
    const slice = bytes.slice.bind(bytes);
    bytes.slice = (start, end) => {
      this.add(Math.max(0, end - start));
      return slice(start, end);
    };
    const steps = parser as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of NESTING_STEPS) {
      const step = steps[name]!.bind(parser);
      steps[name] = (...args) => {
        this.containers += 1;
        if (this.nesting >= MAX_NESTING || this.containers > MAX_CONTAINERS) this.count = Infinity;
        this.add(0);
        this.nesting += 1;
        try {
          return step(...args);
        } finally {
          this.nesting -= 1;
        }
      };
    }
    for (const name of BUILDING_STEPS) {
      const step = steps[name]!.bind(parser);
      steps[name] = (...args) => {
        const start = bytes.offset();
        const result = this.building(start, () => step(...args));
        // Eine Zahl über 2^53 meldet pdf-lib im Protokoll.
        if (name === 'parseRawNumber' && (result as number) > Number.MAX_SAFE_INTEGER)
          this.add(WARNING_WORK);
        if (name === 'parseName' && !this.names.has(result)) {
          this.names.add(result);
          this.nameBytes += bytes.offset() - start;
          if (this.names.size > MAX_NAMES || this.nameBytes > MAX_NAME_BYTES) this.count = Infinity;
          this.add(0);
        }
        return result;
      };
    }
  }
}

interface Tally {
  streams: number;
  objects: number;
  /** Höchstzahl der Objekte in Objektströmen und Einträge in Querverweisströmen für diese Datei. */
  maxObjects: number;
}

/** Ganze Zahl wie parseRawInt in pdf-lib, aber ohne Ausnahme: ob es sie gelesen hätte. */
function rawInt(parser: Steps, work: Work): boolean {
  const { bytes } = parser;
  const digits = work.building(bytes.offset(), () => {
    let value = '';
    while (!bytes.done() && isDigit(bytes.peek())) value += String.fromCharCode(bytes.next());
    return value;
  });
  return digits !== '' && Number.isFinite(Number(digits));
}

/** Ob ab hier ein Objektkopf „N G obj" steht, wie matchIndirectObjectHeader in pdf-lib. */
function objectHeaderAhead(parser: Steps, work: Work): boolean {
  const start = parser.bytes.offset();
  parser.skipWhitespaceAndComments();
  let found = rawInt(parser, work);
  if (found) {
    parser.skipWhitespaceAndComments();
    found = rawInt(parser, work);
  }
  if (found) {
    parser.skipWhitespaceAndComments();
    found = parser.matchKeyword(OBJ);
  }
  // Ohne Kopf liest pdf-lib dasselbe am nächsten Byte noch einmal.
  if (!found) work.add(FAILED_READ_WORK * (parser.bytes.offset() - start));
  parser.bytes.moveTo(start);
  return found;
}

/**
 * Wie skipJibberish in pdf-lib: bis zum nächsten Objektkopf, zur Tabelle oder
 * zum Trailer. pdf-lib wirft dabei an jedem druckbaren Byte eine Ausnahme;
 * das zählt als Fehlversuch.
 */
function skipJibberish(parser: Steps, work: Work): void {
  const { bytes } = parser;
  parser.skipWhitespaceAndComments();
  while (!bytes.done()) {
    const start = bytes.offset();
    const byte = bytes.peek()!;
    if (byte >= 0x20 && byte <= 0x7e) {
      if (
        parser.matchKeyword(XREF) ||
        parser.matchKeyword(TRAILER) ||
        parser.matchKeyword(STARTXREF) ||
        objectHeaderAhead(parser, work)
      ) {
        bytes.moveTo(start);
        return;
      }
      work.add(FAILURE_WORK);
    }
    bytes.next();
  }
}

/** Wie tryToParseInvalidIndirectObject in pdf-lib: das kaputte Objekt bis „endobj" überspringen. */
function skipInvalidObject(parser: Steps, work: Work): void {
  // pdf-lib wirft beim Lesen und meldet das kaputte Objekt zweimal im Protokoll.
  work.add(FAILURE_WORK + 2 * WARNING_WORK);
  parser.parseIndirectObjectHeader();
  parser.skipWhitespaceAndComments();
  const { bytes } = parser;
  while (!bytes.done()) {
    if (parser.matchKeyword(ENDOBJ)) return;
    bytes.next();
  }
  // Ohne „endobj" gibt pdf-lib das Laden auf.
  throw new Error('endobj fehlt');
}

/**
 * Inhalt eines Objekt- oder Querverweisstroms, wie pdf-lib ihn beim Laden
 * entpackt; `null`, wenn das nicht sicher geht oder pdf-lib dabei scheiterte.
 */
function contentsOf(stream: PDFRawStream, budget: InflateBudget): Uint8Array | null {
  const filter = stream.dict.get(PDFName.of('Filter'));
  if (filter === undefined) return stream.contents;
  if (filter === FLATE) return budget.inflate(stream.contents, budget.remaining, true);
  if (!(filter instanceof PDFArray)) return null;
  if (filter.size() === 0) return stream.contents;
  if (filter.size() !== 1 || filter.get(0) !== FLATE) return null;
  // Bei einer Liste liest pdf-lib die Parameter je Filter; was es dort nicht versteht, lässt es scheitern.
  const params = stream.dict.get(PDFName.of('DecodeParms'));
  const own = params instanceof PDFArray ? params.get(0) : undefined;
  const readable =
    params === undefined ||
    params instanceof PDFDict ||
    (params instanceof PDFArray &&
      (own === undefined || own === PDFNull || own instanceof PDFDict));
  return readable ? budget.inflate(stream.contents, budget.remaining, true) : null;
}

/**
 * Ob pdf-lib einen Querverweisstrom ohne Fehler und mit begrenztem Aufwand
 * liest. Es liest je Eintrag so viele Bytes, wie /W angibt, ohne Grenze und
 * auch über das Ende hinaus.
 */
function xrefOk(decoded: Uint8Array, dict: PDFDict, tally: Tally): boolean {
  const size = dict.get(PDFName.of('Size'));
  const widths = dict.get(PDFName.of('W'));
  const index = dict.get(PDFName.of('Index'));
  if (!(size instanceof PDFNumber) || !(widths instanceof PDFArray) || index instanceof PDFRef)
    return false;
  let entries = 0;
  if (index instanceof PDFArray) {
    for (let at = 0; at < index.size(); at += 2) {
      const first = index.get(at);
      const length = index.get(at + 1);
      if (!(first instanceof PDFNumber) || !(length instanceof PDFNumber)) return false;
      entries += Math.max(0, Math.ceil(length.asNumber()));
    }
  } else {
    entries = Math.max(0, Math.ceil(size.asNumber()));
  }
  // Höchstens drei Felder, jedes eine ganze Zahl von 0 bis 8 Byte.
  if (widths.size() > 3) return false;
  let width = 0;
  for (let at = 0; at < widths.size(); at += 1) {
    const field = widths.get(at);
    if (!(field instanceof PDFNumber)) return false;
    const bytes = field.asNumber();
    if (!Number.isInteger(bytes) || bytes < 0 || bytes > MAX_XREF_FIELD) return false;
    width += bytes;
  }
  tally.objects += entries;
  return (
    entries <= decoded.length &&
    entries * width <= decoded.length &&
    tally.objects <= tally.maxObjects
  );
}

/**
 * Liest die Objekte eines Objektstroms zur Probe, wie PDFObjectStreamParser in
 * pdf-lib: erst alle Paare aus Nummer und Abstand, dann jedes Objekt an seiner
 * Stelle. Ein Abstand darf mehrfach vorkommen; die Arbeit zählt mit. Woran
 * pdf-lib scheitern würde, wirft hier ebenfalls.
 */
function objectStreamOk(
  decoded: Uint8Array,
  dict: PDFDict,
  context: PDFContext,
  work: Work,
  tally: Tally,
): boolean {
  const first = dict.get(PDFName.of('First'));
  const count = dict.get(PDFName.of('N'));
  if (!(first instanceof PDFNumber) || !(count instanceof PDFNumber)) return false;
  const parser = PDFObjectParser.forBytes(decoded, context) as unknown as Steps;
  work.watch(parser);
  const offsets: number[] = [];
  for (let index = 0; index < count.asNumber(); index += 1) {
    parser.skipWhitespaceAndComments();
    parser.parseRawInt();
    parser.skipWhitespaceAndComments();
    offsets.push(parser.parseRawInt());
    if (tally.objects + offsets.length > tally.maxObjects) return false;
  }
  tally.objects += offsets.length;
  for (const offset of offsets) {
    parser.bytes.moveTo(first.asNumber() + offset);
    parser.parseObject();
  }
  return true;
}

/** Ob pdf-lib einen Strom ohne Fehler und mit begrenztem Aufwand lädt. */
function streamOk(
  stream: PDFRawStream,
  budget: InflateBudget,
  context: PDFContext,
  work: Work,
  tally: Tally,
): boolean {
  // Mit negativer Länge spränge pdf-lib zurück und läse dieselben Objekte ohne Ende.
  const length = stream.dict.get(PDFName.of('Length'));
  if (length instanceof PDFNumber && length.asNumber() < 0) return false;
  const type = stream.dict.get(PDFName.of('Type'));
  // Einen Verweis kann die Prüfung nicht auflösen: Dann muss der Strom beides bestehen.
  const unknown = type instanceof PDFRef;
  const objectStream = unknown || type === PDFName.of('ObjStm');
  const xref = unknown || type === PDFName.of('XRef');
  if (!objectStream && !xref) return true;
  tally.streams += 1;
  if (tally.streams > MAX_PACKED_STREAMS) return false;
  const decoded = contentsOf(stream, budget);
  if (!decoded) return false;
  if (xref && !xrefOk(decoded, stream.dict, tally)) return false;
  if (!objectStream) return true;
  work.limit += WORK_PER_PACKED_BYTE * decoded.length;
  return objectStreamOk(decoded, stream.dict, context, work, tally);
}

/**
 * Ob pdf-lib die fremde PDF laden darf, ohne sich zu übernehmen. Geht Schritt
 * für Schritt wie PDFParser.parseDocument durch die Datei.
 * `budget` wird verbraucht und gilt danach weiter, etwa für eingebettete Dateien.
 */
export function foreignPdfWithinLimits(
  pdf: Uint8Array,
  budget: InflateBudget = new InflateBudget(),
): boolean {
  const parser = PDFParser.forBytesWithOptions(pdf) as unknown as Steps;
  const { bytes } = parser;
  const work = new Work(WORK_PER_BYTE * pdf.length + BASE_WORK);
  work.watch(parser);
  const context = PDFContext.create();
  const tally: Tally = {
    streams: 0,
    objects: 0,
    maxObjects: Math.min(
      MAX_PACKED_OBJECTS,
      BASE_PACKED_OBJECTS + Math.floor(pdf.length / BYTES_PER_PACKED_OBJECT),
    ),
  };
  try {
    parser.parseHeader();
    let previous = -1;
    while (!bytes.done()) {
      // Ein Abschnitt: Objekte, dann Querverweistabelle und Trailer.
      parser.skipWhitespaceAndComments();
      while (!bytes.done() && isDigit(bytes.peek())) {
        const start = bytes.offset();
        let object: unknown;
        try {
          parser.parseIndirectObjectHeader();
          parser.skipWhitespaceAndComments();
          object = parser.parseObject();
          parser.skipWhitespaceAndComments();
          parser.matchKeyword(ENDOBJ);
        } catch (error) {
          // Ein übergelaufener Stapel ist kein kaputtes Objekt: pdf-lib ginge dort womöglich einen anderen Weg.
          if (work.exceeded || error instanceof RangeError) return false;
          work.add(FAILED_READ_WORK * Math.max(0, bytes.offset() - start));
          bytes.moveTo(start);
          skipInvalidObject(parser, work);
          object = undefined;
        }
        if (object instanceof PDFRawStream && !streamOk(object, budget, context, work, tally))
          return false;
        parser.skipWhitespaceAndComments();
        skipJibberish(parser, work);
      }
      parser.maybeParseCrossRefSection();
      parser.maybeParseTrailerDict();
      parser.maybeParseTrailer();
      skipJibberish(parser, work);
      // Kommt pdf-lib nicht mehr voran, bricht es das Laden ab.
      if (bytes.offset() === previous) return false;
      previous = bytes.offset();
    }
    return true;
  } catch {
    // Zu viel Arbeit, oder pdf-lib scheiterte beim Laden (kein Kopf, kaputter Trailer, kein „endobj").
    return false;
  }
}
