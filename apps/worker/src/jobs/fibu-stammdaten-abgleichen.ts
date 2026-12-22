// =============================================================================
// fibu-stammdaten — Worker-Verdrahtung des Stammdatenabgleichs mit fibu
// (fibu-Anbindung F5, F3b-Nachzug; Kern in ./fibu-stammdaten.ts; Fachkatalog:
// FIBU-DIENST-001, ungeprüfter Entwurf).
//
// Alle 15 Minuten; kein BullMQ-Retry: fibu ist idempotent, der nächste Lauf
// setzt fort. Verdrahtung und Merker in ./fibu-stammdaten-deps.ts.
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { gleicheFibuStammdatenAb } from './fibu-stammdaten';
import { fibuStammdatenDeps } from './fibu-stammdaten-deps';

export const fibuStammdatenWorker = createWorker(
  JOB_QUEUES.fibuStammdaten.name,
  async () => {
    const ergebnis = await gleicheFibuStammdatenAb(fibuStammdatenDeps());
    if (ergebnis.gesendet > 0 || ergebnis.fehler > 0) {
      log.info({ ...ergebnis }, 'fibu-stammdaten: done');
    }
    // Nur Zähler: Job-Ergebnisse liegen in Redis; `backlog` zeigt /staff/admin/jobs.
    return { ...ergebnis, backlog: ergebnis.rueckstand };
  },
  { connection, concurrency: 1 },
);
