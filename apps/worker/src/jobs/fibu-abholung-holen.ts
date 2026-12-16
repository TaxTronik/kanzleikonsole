// =============================================================================
// fibu-abholung — Worker-Verdrahtung der Abholung von Dateien aus fibu
// (fibu-Anbindung F5; Kern in ./fibu-abholung.ts; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Minütlich wie tcms-nachrichten-zustellen. Owner-Client für Tenantliste,
// Lease, Abholstand und Journal der Speicherabsichten (die App-Rolle hat auf
// fibu_systemakteur und fibu_abholung bewusst keine Rechte: Systemakteur und
// Koordination gehören allein dem Worker). Die Ablage selbst (Dokument,
// Version, Bindung, Abholstand, Prüfeintrag) läuft in EINER
// Tenant-Transaktion (withWorkerTenantContext, SYSTEM), weil der Abholstand
// Owner-only ist und mit dem Dokument atomar entstehen muss; die Datenbank
// prüft Tenant, Mandantenpaar, GwG-Schranke und Bindung trotzdem per Trigger.
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { isWorkerFibuActive } from '../module-gate';
import { prismaOwner } from '../prisma-owner';
import { konsolenSpeicher } from '../fibu/ablage';
import { fibuAbholdienst } from '../fibu/dienst';
import { withWorkerTenantContext } from '../tenant-context';
import { holeFibuAbholungenAb, type FibuAbholDeps } from './fibu-abholung';

const evidence = new EvidenceService(new LocalTimestampAdapter());

export function fibuAbholDeps(): FibuAbholDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
    istAktiv: isWorkerFibuActive,
    abholdienst: fibuAbholdienst,
    speicher: konsolenSpeicher(prismaOwner, log),
    audit: (tx, event) => evidence.record(tx, event),
    log,
  };
}

export const fibuAbholungWorker = createWorker(
  JOB_QUEUES.fibuAbholung.name,
  async () => {
    const ergebnis = await holeFibuAbholungenAb(fibuAbholDeps());
    if (ergebnis.abgerufen > 0 || ergebnis.fehler > 0) {
      log.info({ ...ergebnis }, 'fibu-abholung: done');
    }
    // Nur Zähler: Job-Ergebnisse liegen in Redis.
    return ergebnis;
  },
  { connection, concurrency: 1 },
);
