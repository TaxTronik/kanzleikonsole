// =============================================================================
// fibu-stammdaten — Worker-Verdrahtung des Stammdatenabgleichs mit fibu
// (fibu-Anbindung F5, F3b-Nachzug; Kern in ./fibu-stammdaten.ts; Fachkatalog:
// FIBU-DIENST-001, ungeprüfter Entwurf).
//
// Alle 15 Minuten; kein BullMQ-Retry: fibu ist idempotent, der nächste Lauf
// setzt fort. Owner-Client für Tenantliste und Lease des Systemakteurs (die
// App-Rolle hat auf fibu_systemakteur bewusst keine Rechte); gelesen werden
// Mandanten, Steuerverbindungen und die Einstellung der GbR in einer
// Tenant-Transaktion (withWorkerTenantContext, SYSTEM).
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { isWorkerFibuActive } from '../module-gate';
import { prismaOwner } from '../prisma-owner';
import { fibuStammdatendienst } from '../fibu/dienst';
import { withWorkerTenantContext } from '../tenant-context';
import { gleicheFibuStammdatenAb, type FibuStammdatenDeps } from './fibu-stammdaten';

/** Zuletzt angenommener Stand je Mandant, für die Lebensdauer des Prozesses. */
const gesendet = new Map<string, string>();
/** Fortsetzung je Tenant über die Grenze je Lauf hinaus, für die Lebensdauer des Prozesses. */
const fortsetzung = new Map<string, string>();

export function fibuStammdatenDeps(): FibuStammdatenDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
    istAktiv: isWorkerFibuActive,
    stammdatendienst: fibuStammdatendienst,
    gesendet,
    fortsetzung,
    log,
  };
}

export const fibuStammdatenWorker = createWorker(
  JOB_QUEUES.fibuStammdaten.name,
  async () => {
    const ergebnis = await gleicheFibuStammdatenAb(fibuStammdatenDeps());
    if (ergebnis.gesendet > 0 || ergebnis.fehler > 0) {
      log.info({ ...ergebnis }, 'fibu-stammdaten: done');
    }
    // Nur Zähler: Job-Ergebnisse liegen in Redis.
    return ergebnis;
  },
  { connection, concurrency: 1 },
);
