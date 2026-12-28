// =============================================================================
// DATEV-BWA im begrenzten Worker-Thread lesen
//
// Fachkatalog: BWA-IMPORT-MAPPING-001. Entpacken, XML-Lesen und Auswerten einer
// zulässigen Mappe rechnen mehrere Sekunden am Stück. Im Hauptthread antwortete
// der Webprozess so lange niemandem. Der Thread (datev-worker.ts) führt deshalb
// den ganzen Parser aus und gibt nur die BWA zurück; schon alle Zellen zu
// übergeben hielte den Hauptthread wieder an.
// =============================================================================

import { Worker, type WorkerOptions } from 'node:worker_threads';
import { runBoundedWorker, type BoundedWorkerLimits } from '@taxtronik/mail/bounded-worker';
import { XlsxReadError } from '@/lib/xlsx/read-xlsx';
import { ActionError } from '@/server/actions/action-error';
import { createSlotPool } from '@/server/util/slot-pool';
import type { ParsedBwa } from './addison-parser';
import type { DatevWorkerAntwort } from './datev-worker';

/**
 * BWA am Rand der Budgets des Lesers (read-xlsx.ts) gehen durch: Erzeugte Mappen
 * brauchten mehr als 256 MiB Heap, bis 725 MiB Prozessspeicher und bis 13 s. Nur
 * entartete Dateien, etwa mit einem einzigen Text von 55 MB, enden hier.
 */
export const DATEV_THREAD_LIMITS: Readonly<BoundedWorkerLimits> = Object.freeze({
  timeoutMs: 30_000,
  rssBudgetBytes: 768 * 1024 * 1024,
  maxOldGenerationSizeMb: 512,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
});

/**
 * Eine Mappe nach der anderen: Der Speicherwächter misst den ganzen Prozess, und
 * zwei große Mappen zugleich brächten den Container (2 GiB) an seine Grenze.
 */
const belegePlatz = createSlotPool(
  1,
  () => new ActionError('Gerade wird eine andere BWA gelesen. Bitte gleich erneut versuchen.'),
);

/**
 * Wie `parseDatevBwaXlsx`, aber im Thread: gleiches Ergebnis, gleiche
 * `XlsxReadError`. Zeit- und Speichergrenze werden zu einem `ActionError`.
 */
export async function parseDatevBwaImThread(
  bytes: Uint8Array,
  limits: BoundedWorkerLimits = DATEV_THREAD_LIMITS,
): Promise<ParsedBwa> {
  const gibFrei = await belegePlatz();
  try {
    let fehlerart: string | undefined;
    const starte = (options: WorkerOptions) => {
      // Turbopack bündelt den Einstieg nur, wenn die Optionen hier als
      // Objektliteral stehen. Mit einer Variablen läge die TypeScript-Quelle
      // unübersetzt im Paket (Probe: scripts/verify-standalone-trace.mjs).
      const worker = new Worker(new URL('./datev-worker.ts', import.meta.url), { ...options });
      worker.once('error', (e: NodeJS.ErrnoException) => {
        fehlerart = e.code ?? e.name;
      });
      return worker;
    };
    const ergebnis = await runBoundedWorker<DatevWorkerAntwort>(starte, { bytes }, limits);
    if (ergebnis.ok) {
      if ('lesefehler' in ergebnis.value) throw new XlsxReadError(ergebnis.value.lesefehler);
      return ergebnis.value.bwa;
    }
    if (ergebnis.reason === 'timeout') {
      throw new ActionError('Die Datei ist zu umfangreich. Das Lesen dauerte zu lange.');
    }
    if (ergebnis.reason === 'memory' || fehlerart === 'ERR_WORKER_OUT_OF_MEMORY') {
      throw new ActionError('Die Datei ist zu umfangreich. Das Lesen braucht zu viel Speicher.');
    }
    // Nur die Art des Fehlers: Seine Meldung kann Inhalte der Datei enthalten.
    throw new Error(`DATEV-BWA: Worker-Thread ohne Ergebnis (${fehlerart ?? ergebnis.reason})`);
  } finally {
    gibFrei();
  }
}
