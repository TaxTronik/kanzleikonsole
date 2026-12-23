// =============================================================================
// fibu-zeitstempel — Worker-Verdrahtung der Zeitstempel für die Tagessiegel
// von fibu (E13; Kern in ./fibu-zeitstempel.ts; Fachkatalog: FIBU-DIENST-001,
// ungeprüfter Entwurf).
//
// Alle 15 Minuten; kein BullMQ-Retry: fibu ist idempotent und listet ein
// Siegel, bis es einen Zeitstempel hat, der nächste Lauf setzt fort.
// Owner-Client für Tenantliste und Lease des Systemakteurs (die App-Rolle hat
// auf fibu_systemakteur bewusst keine Rechte); die TSA wählt resolveTsa
// (tsa-port.ts) wie für die Siegel und Anker der Konsole. Das Ergebnis trägt
// `backlog`: gelesene Siegel, die der Lauf nicht gestempelt hat; /staff/admin/jobs
// zeigt ihn als Rückstand der Queue (readBacklog, P-17).
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { isWorkerFibuActive } from '../module-gate';
import { prismaOwner } from '../prisma-owner';
import { Gescheiterte } from '../fibu/ausfall';
import { fibuZeitstempeldienst } from '../fibu/dienst';
import { resolveTsa } from '../tsa-port';
import { rueckstandVon, stempleFibuSiegel, type FibuZeitstempelDeps } from './fibu-zeitstempel';

/** Siegel, deren Zeitstempel zuletzt gescheitert ist, für die Lebensdauer des Prozesses. */
const gescheitert = new Gescheiterte();

export function fibuZeitstempelDeps(): FibuZeitstempelDeps {
  return {
    db: prismaOwner,
    istAktiv: isWorkerFibuActive,
    zeitstempeldienst: fibuZeitstempeldienst,
    tsa: (tenantId) => resolveTsa(tenantId, 'stamp'),
    gescheitert,
    log,
  };
}

export const fibuZeitstempelWorker = createWorker(
  JOB_QUEUES.fibuZeitstempel.name,
  async () => {
    const ergebnis = await stempleFibuSiegel(fibuZeitstempelDeps());
    if (ergebnis.offen > 0 || ergebnis.fehler > 0) {
      log.info({ ...ergebnis }, 'fibu-zeitstempel: done');
    }
    // Nur Zähler: Job-Ergebnisse liegen in Redis.
    return { ...ergebnis, backlog: rueckstandVon(ergebnis) };
  },
  { connection, concurrency: 1 },
);
