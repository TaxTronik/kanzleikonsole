// =============================================================================
// Eingebettete Dateien einer fremden PDF lesen (ZUGFeRD / Factur-X).
//
// Eine ZUGFeRD-Rechnung ist eine PDF mit der Rechnung als XML im Anhang. Hier
// werden nur die eingebetteten XML-Dateien herausgelesen; ob eine davon eine
// E-Rechnung ist, entscheidet einvoice/read.ts.
//
// Die PDF kommt von Fremden: Vor dem Laden prüft ./guard.ts, was pdf-lib dabei
// entpacken würde. Im Namensbaum zählt jeder Knoten nur einmal, und die Zahl
// der Schritte ist begrenzt (Verweise im Kreis). Eingebettete Dateien werden
// nur ungepackt oder mit FlateDecode gelesen und nur bis zur Größe einer XML
// entpackt, jeder Strom einmal und alle aus demselben Budget. Jede
// Unstimmigkeit endet mit „nichts gefunden" statt mit einem Fehler.
// =============================================================================

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';
import { MAX_XML_BYTES } from '../einvoice/read';
import { foreignPdfWithinLimits, InflateBudget } from './guard';

export interface EmbeddedFile {
  fileName: string;
  bytes: Uint8Array;
}

const MAX_ENTRIES = 20;
const MAX_DEPTH = 8;
/** Höchstzahl der Knoten, die beim Gang durch den Namensbaum besucht werden. */
const MAX_NODES = 200;
/** Höchstens so viele XML-Dateien werden gelesen; die üblichen Namen zuerst. */
const MAX_XML_FILES = 5;
const KNOWN_NAMES = new Set(['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml']);

function nameOf(spec: PDFDict): string {
  for (const key of ['UF', 'F']) {
    const value = spec.lookup(PDFName.of(key));
    if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText();
  }
  return '';
}

function bytesOf(spec: PDFDict, budget: InflateBudget, read: Set<PDFRawStream>): Uint8Array | null {
  const files = spec.lookup(PDFName.of('EF'));
  if (!(files instanceof PDFDict)) return null;
  for (const key of ['F', 'UF']) {
    const stream = files.lookup(PDFName.of(key));
    if (!(stream instanceof PDFRawStream)) continue;
    // Zeigen mehrere Einträge auf denselben Strom, wird er nur einmal gelesen.
    if (read.has(stream)) return null;
    read.add(stream);
    const filter = stream.dict.lookup(PDFName.of('Filter'));
    const filters = filter instanceof PDFArray ? filter.asArray() : filter ? [filter] : [];
    if (filters.length === 0)
      return stream.contents.length <= MAX_XML_BYTES ? stream.contents : null;
    // Nur FlateDecode, entpackt bis zur Größe einer XML: Eine Zip-Bombe bleibt zu.
    if (filters.length !== 1 || filters[0] !== PDFName.of('FlateDecode')) return null;
    return budget.inflate(stream.contents, MAX_XML_BYTES);
  }
  return null;
}

interface Walk {
  specs: PDFDict[];
  seen: Set<PDFDict>;
  steps: number;
}

/** Sammelt die Dateibeschreibungen eines Namensbaums (Names-Paare und Kids). */
function collect(node: unknown, depth: number, walk: Walk): void {
  walk.steps += 1;
  if (walk.steps > MAX_NODES || walk.specs.length >= MAX_ENTRIES) return;
  if (!(node instanceof PDFDict) || depth > MAX_DEPTH || walk.seen.has(node)) return;
  walk.seen.add(node);
  const names = node.lookup(PDFName.of('Names'));
  if (names instanceof PDFArray) {
    for (let index = 1; index < names.size() && walk.specs.length < MAX_ENTRIES; index += 2) {
      const spec = names.lookup(index);
      if (spec instanceof PDFDict && !walk.specs.includes(spec)) walk.specs.push(spec);
    }
  }
  const kids = node.lookup(PDFName.of('Kids'));
  if (kids instanceof PDFArray) {
    for (let index = 0; index < kids.size() && walk.steps < MAX_NODES; index += 1) {
      collect(kids.lookup(index), depth + 1, walk);
    }
  }
}

/** Eingebettete XML-Dateien einer PDF; leer, wenn es keine gibt oder die PDF nicht lesbar ist. */
export async function readEmbeddedXml(pdf: Uint8Array): Promise<EmbeddedFile[]> {
  try {
    const budget = new InflateBudget();
    if (!foreignPdfWithinLimits(pdf, budget)) return [];
    const document = await PDFDocument.load(pdf, { updateMetadata: false });
    const walk: Walk = { specs: [], seen: new Set(), steps: 0 };
    const names = document.catalog.lookup(PDFName.of('Names'));
    if (names instanceof PDFDict) collect(names.lookup(PDFName.of('EmbeddedFiles')), 0, walk);
    const { specs } = walk;
    // Manche Programme hängen die XML nur als „zugehörige Datei" (AF) an.
    const associated = document.catalog.lookup(PDFName.of('AF'));
    if (associated instanceof PDFArray) {
      for (let index = 0; index < associated.size() && specs.length < MAX_ENTRIES; index += 1) {
        const spec = associated.lookup(index);
        if (spec instanceof PDFDict && !specs.includes(spec)) specs.push(spec);
      }
    }
    const xml = specs
      .map((spec) => ({ spec, fileName: nameOf(spec) }))
      .filter(({ fileName }) => /\.xml$/i.test(fileName))
      .sort(
        (a, b) =>
          Number(KNOWN_NAMES.has(b.fileName.toLowerCase())) -
          Number(KNOWN_NAMES.has(a.fileName.toLowerCase())),
      );
    const files: EmbeddedFile[] = [];
    const read = new Set<PDFRawStream>();
    for (const { spec, fileName } of xml) {
      if (files.length >= MAX_XML_FILES) break;
      const bytes = bytesOf(spec, budget, read);
      if (bytes) files.push({ fileName, bytes });
    }
    return files;
  } catch {
    // Verschlüsselt, beschädigt oder gar keine PDF: dann ist es eine Rechnung ohne XML.
    return [];
  }
}
