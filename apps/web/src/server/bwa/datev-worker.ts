// Einstieg des Worker-Threads für DATEV-BWA; gestartet von datev-thread.ts.
//
// Fachkatalog: BWA-IMPORT-MAPPING-001. Ein Lesefehler geht als Text zurück, weil
// eine Fehlerklasse die Übergabe zwischen Threads nicht übersteht. Jeder andere
// Fehler beendet den Thread.

import { parentPort, workerData } from 'node:worker_threads';
import { XlsxReadError } from '@/lib/xlsx/read-xlsx';
import type { ParsedBwa } from './addison-parser';
import { parseDatevBwaXlsx } from './datev-parser';

export type DatevWorkerAntwort = { bwa: ParsedBwa } | { lesefehler: string };

async function lies(bytes: Uint8Array): Promise<DatevWorkerAntwort> {
  try {
    return { bwa: await parseDatevBwaXlsx(bytes) };
  } catch (e) {
    if (e instanceof XlsxReadError) return { lesefehler: e.message };
    throw e;
  }
}

void lies((workerData as { bytes: Uint8Array }).bytes).then((antwort) =>
  parentPort!.postMessage(antwort),
);
