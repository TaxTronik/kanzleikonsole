// =============================================================================
// Fremde PDFs abgeschirmt prüfen und laden (TX1-EIN-001, TX1-KI-001).
//
// Vorprüfung (./guard.ts) und PDF-Leser halten Laufzeit und Speicher endlich,
// nicht klein: Eine angenommene PDF von 15 MB kann einige Sekunden und viel
// Speicher beschäftigen. Außerdem behält pdf-lib jeden Namen und jeden Verweis,
// den es je gelesen hat, in Vorräten auf Modulebene (PDFName, PDFRef) bis zum
// Ende des Prozesses, auch aus einer abgelehnten Datei. Deshalb liest die
// Host-Anwendung fremde PDFs in einem eigenen Worker-Thread, je Datei in einem
// neuen: mit Speichergrenze (`FOREIGN_PDF_RESOURCE_LIMITS`) und Zeitlimit
// (`FOREIGN_PDF_TIMEOUT_MS`). Danach wird er beendet, und mit ihm die Vorräte.
//
// Den Worker startet die Host-Anwendung, nicht der Kern: Ihr Bundler findet den
// Einstieg nur an `new Worker(new URL('…', import.meta.url))` in ihrem eigenen
// Quelltext (Vorlage apps/standalone/src/server/foreign-pdf.ts). Hier liegen
// der Auftrag im Worker (`serveForeignPdfJob`) und die Seite des Hauptprozesses
// (`isolateForeignPdf`).
//
// Zeitüberschreitung, Speicherfehler oder Absturz bei der Arbeit an der Datei:
// wie eine abgelehnte PDF (keine XML, keine E-Rechnung, nicht lesen). Startet
// der Worker gar nicht erst (etwa weil der Einstieg nicht gebündelt ist) oder
// meldet er sich nicht binnen `FOREIGN_PDF_START_TIMEOUT_MS` bereit, liest
// taxone wie bisher im Hauptprozess und meldet das der Host-Anwendung
// (`onFallback`); so geht keine E-Rechnung verloren.
// =============================================================================

import { isMainThread, parentPort, workerData, type Worker } from 'node:worker_threads';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFPageLeaf, PDFPageTree } from 'pdf-lib';
import { decodeXml, readEInvoiceXml, type ReadInvoice } from '../einvoice/read';
import { readEmbeddedXml, type EmbeddedFile } from './embedded';
import { foreignPdfWithinLimits } from './guard';

/** Speichergrenze des Workers für eine fremde PDF. */
export const FOREIGN_PDF_RESOURCE_LIMITS = { maxOldGenerationSizeMb: 512 } as const;
/** So lange darf ein Worker an einer Datei arbeiten, gezählt ab seiner Meldung „bereit". */
export const FOREIGN_PDF_TIMEOUT_MS = 15_000;
/** So lange darf ein Worker bis „bereit" brauchen; sonst gilt er als nicht in Gang gekommen. */
export const FOREIGN_PDF_START_TIMEOUT_MS = 15_000;
/** So viele Einträge im Seitenbaum hat kein Beleg; mehr zählt taxone gar nicht erst ab. */
const MAX_PAGE_TREE_ENTRIES = 1000;

/**
 * Ein Auftrag an den Worker: die eingebetteten XML-Dateien, die eingebettete
 * E-Rechnung gleich gelesen, oder die Prüfung für den Lesedienst.
 */
export type ForeignPdfJob =
  | { kind: 'embedded'; pdf: Uint8Array }
  | { kind: 'einvoice'; pdf: Uint8Array }
  | { kind: 'pages'; pdf: Uint8Array; maxPages: number };

type JobResult = EmbeddedFile[] | ReadInvoice | boolean | null;

/**
 * Ob die geladene PDF höchstens `maxPages` Seiten hat. Zählt selbst statt mit
 * `getPageCount`: pdf-lib geht dort jeden Pfad durch den Seitenbaum ab und
 * merkt sich keinen Knoten. Nennt jede Ebene die nächste zweimal, verdoppelt
 * sich die Arbeit mit jeder Ebene; schon 2 KB hielten den Server an. Ein Knoten
 * an zwei Stellen, zu viele Einträge oder ein Seitenbaum, an dem auch pdf-lib
 * scheiterte: nicht lesen.
 */
function pagesWithin(pdf: PDFDocument, maxPages: number): boolean {
  const root = pdf.catalog.lookup(PDFName.of('Pages'));
  if (!(root instanceof PDFPageTree)) return false;
  const seen = new Set<PDFDict>();
  const open: unknown[] = [root];
  let entries = 1;
  let pages = 0;
  while (open.length > 0) {
    const node = open.pop();
    if (!(node instanceof PDFDict)) continue;
    if (seen.has(node)) return false;
    seen.add(node);
    if (node instanceof PDFPageLeaf) {
      pages += 1;
      if (pages > maxPages) return false;
    } else if (node instanceof PDFPageTree) {
      const kids = node.lookup(PDFName.of('Kids'));
      if (!(kids instanceof PDFArray)) return false;
      entries += kids.size();
      if (entries > MAX_PAGE_TREE_ENTRIES) return false;
      for (let index = 0; index < kids.size(); index += 1) open.push(kids.lookup(index));
    }
  }
  return true;
}

/**
 * Ob der Lesedienst die fremde PDF hinausgeben darf (TX1-KI-001): Sie besteht
 * die Vorprüfung, lässt sich laden und hat höchstens `maxPages` Seiten.
 * Verschlüsselt oder beschädigt: nein.
 */
export async function foreignPdfPagesWithin(pdf: Uint8Array, maxPages: number): Promise<boolean> {
  try {
    if (!foreignPdfWithinLimits(pdf)) return false;
    const document = await PDFDocument.load(pdf, { updateMetadata: false });
    return pagesWithin(document, maxPages);
  } catch {
    return false;
  }
}

/**
 * Gibt den Prozess für einen Augenblick frei. Kommt der Worker nicht in Gang,
 * liest der Hauptprozess die eingebetteten XML selbst, und eine an den Grenzen
 * kann gut eine Sekunde kosten, auf einem langsamen Rechner bis rund drei
 * (MAX_XML_ELEMENTS): Vor jeder kommen andere Anfragen an die Reihe.
 * Im Worker kostet das nichts Nennenswertes; dort zählt das Lesen gegen sein
 * Zeitlimit.
 */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Die erste eingebettete XML, an der als E-Rechnung alles eindeutig ist; sonst die
 * erste, die sich überhaupt lesen lässt; sonst `null`.
 */
async function readEmbeddedInvoice(pdf: Uint8Array): Promise<ReadInvoice | null> {
  let first: ReadInvoice | null = null;
  for (const file of await readEmbeddedXml(pdf)) {
    await pause();
    const read = readEInvoiceXml(decodeXml(file.bytes));
    if (read && !read.unclear) return read;
    first ??= read;
  }
  return first;
}

function runJob(job: ForeignPdfJob): Promise<JobResult> {
  if (job.kind === 'embedded') return readEmbeddedXml(job.pdf);
  if (job.kind === 'einvoice') return readEmbeddedInvoice(job.pdf);
  return foreignPdfPagesWithin(job.pdf, job.maxPages);
}

/** Eine gelesene E-Rechnung, wie sie aus dem Worker kommt: ein schlichtes Objekt mit Syntax. */
function isReadInvoice(result: unknown): result is ReadInvoice {
  return (
    typeof result === 'object' &&
    result !== null &&
    !Array.isArray(result) &&
    typeof (result as ReadInvoice).syntax === 'string'
  );
}

/** Passt die Antwort des Workers zum Auftrag? Sonst gilt sie wie eine abgelehnte PDF. */
function fits(job: ForeignPdfJob, result: unknown): result is JobResult {
  if (job.kind === 'pages') return typeof result === 'boolean';
  if (job.kind === 'einvoice') return result === null || isReadInvoice(result);
  return (
    Array.isArray(result) &&
    result.every(
      (file: unknown) =>
        typeof file === 'object' &&
        file !== null &&
        typeof (file as EmbeddedFile).fileName === 'string' &&
        (file as EmbeddedFile).bytes instanceof Uint8Array,
    )
  );
}

/**
 * Im Einstieg des Workers aufrufen: meldet sich bereit, erledigt den einen
 * Auftrag aus `workerData.job` und schickt das Ergebnis. Im Hauptprozess tut
 * es nichts.
 */
export function serveForeignPdfJob(): void {
  const port = parentPort;
  if (isMainThread || !port) return;
  port.postMessage({ type: 'ready' });
  const job = (workerData as { job?: ForeignPdfJob } | null)?.job;
  if (!job) {
    port.postMessage({ type: 'result', result: null });
    return;
  }
  void runJob(job).then(
    (result) => port.postMessage({ type: 'result', result }),
    () => port.postMessage({ type: 'result', result: null }),
  );
}

export interface ForeignPdfReader {
  /** Wie `readEmbeddedXml`, im Worker; bei Zeitüberschreitung oder Speicherfehler leer. */
  readEmbeddedXml(pdf: Uint8Array): Promise<EmbeddedFile[]>;
  /**
   * Die eingebettete E-Rechnung, im Worker gelesen: Das Zeitlimit gilt auch für
   * das Lesen der XML. Bei Zeitüberschreitung oder Speicherfehler `null`.
   */
  readEmbeddedInvoice(pdf: Uint8Array): Promise<ReadInvoice | null>;
  /** Wie `foreignPdfPagesWithin`, im Worker; bei Zeitüberschreitung oder Speicherfehler `false`. */
  pagesWithin(pdf: Uint8Array, maxPages: number): Promise<boolean>;
}

/**
 * Die Seite des Hauptprozesses. `spawn` startet je Auftrag einen neuen Worker,
 * dessen Einstieg `serveForeignPdfJob()` aufruft, mit `workerData: { job }` und
 * `resourceLimits: FOREIGN_PDF_RESOURCE_LIMITS`. Nach dem Ergebnis, dem
 * Zeitlimit oder einem Fehler wird der Worker beendet. Start und Arbeit haben je
 * ihre Frist: `startTimeoutMs` bis „bereit", `timeoutMs` ab dann; ein langsamer
 * Start (etwa unter Last) kürzt nicht die Zeit für die Datei. `onFallback`: Der
 * Worker kam nicht in Gang, gelesen wurde im Hauptprozess (Grund ohne Inhalte der Datei).
 */
export function isolateForeignPdf(
  spawn: (job: ForeignPdfJob) => Worker,
  options: {
    timeoutMs?: number;
    startTimeoutMs?: number;
    onFallback?: (reason: string) => void;
  } = {},
): ForeignPdfReader {
  const timeoutMs = options.timeoutMs ?? FOREIGN_PDF_TIMEOUT_MS;
  const startTimeoutMs = options.startTimeoutMs ?? FOREIGN_PDF_START_TIMEOUT_MS;

  function inProcess(job: ForeignPdfJob, reason: string): Promise<JobResult> {
    options.onFallback?.(reason);
    return runJob(job);
  }

  function run(job: ForeignPdfJob, refused: JobResult): Promise<JobResult> {
    let worker: Worker;
    try {
      worker = spawn(job);
    } catch {
      return inProcess(job, 'Der Worker ließ sich nicht starten.');
    }
    return new Promise((resolve) => {
      // Erst wenn der Einstieg geladen ist, liegt ein Fehler an der Datei.
      let started = false;
      let settled = false;
      const finish = (result: JobResult | Promise<JobResult>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate().catch(() => undefined);
        resolve(result);
      };
      // Nach Ergebnis oder Zeitlimit endet der Worker noch: nur einmal entscheiden.
      const failed = (reason: string) => {
        if (!settled) finish(started ? refused : inProcess(job, reason));
      };
      let timer = setTimeout(
        () => failed('Der Worker kam nicht rechtzeitig in Gang.'),
        startTimeoutMs,
      );
      worker.on('message', (message: { type?: unknown; result?: unknown } | null) => {
        if (message?.type === 'ready') {
          if (started || settled) return;
          started = true;
          // Ab hier läuft die Frist für die Arbeit; überschritten heißt abgelehnt.
          clearTimeout(timer);
          timer = setTimeout(() => finish(refused), timeoutMs);
        } else if (message?.type === 'result')
          finish(fits(job, message.result) ? message.result : refused);
      });
      // Ein Fehler beendet den Worker. Entschieden wird erst an seinem Ende: Bis dahin
      // sind alle Nachrichten davor angekommen, auch „bereit"; der Fehler selbst kann
      // sie überholen. Der Zuhörer bleibt, denn ein Fehler ohne ihn brächte den Prozess zu Fall.
      worker.on('error', () => undefined);
      worker.on('exit', () => failed('Der Einstieg des Workers ließ sich nicht laden.'));
    });
  }

  return {
    async readEmbeddedXml(pdf) {
      const result = await run({ kind: 'embedded', pdf }, []);
      return Array.isArray(result) ? result : [];
    },
    async readEmbeddedInvoice(pdf) {
      const result = await run({ kind: 'einvoice', pdf }, null);
      return isReadInvoice(result) ? result : null;
    },
    async pagesWithin(pdf, maxPages) {
      return (await run({ kind: 'pages', pdf, maxPages }, false)) === true;
    },
  };
}
