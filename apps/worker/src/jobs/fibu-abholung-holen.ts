// =============================================================================
// fibu-abholung — Worker-Verdrahtung der Abholung von Dateien aus fibu
// (fibu-Anbindung F5; Kern in ./fibu-abholung.ts; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Minütlich wie tcms-nachrichten-zustellen. Owner-Client für Tenantliste,
// Lease und Abholstand (die App-Rolle hat auf fibu_systemakteur und
// fibu_abholung bewusst keine Rechte: Systemakteur und Koordination gehören
// allein dem Worker). Das Journal der Speicherabsichten schreibt die App-Rolle
// im Systemkontext der Kanzlei. Die Ablage selbst (Dokument,
// Version, Bindung, Abholstand, Prüfeintrag) läuft in EINER
// Tenant-Transaktion (withWorkerTenantContext, SYSTEM), weil der Abholstand
// Owner-only ist und mit dem Dokument atomar entstehen muss; die Datenbank
// prüft Tenant, GwG-Schranke und Bindung trotzdem per Trigger, das Mandantenpaar
// per Fremdschlüssel.
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db/tenant-context';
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
import { meldeZustaende } from './fibu-stammdaten';
import { fibuStammdatenDeps } from './fibu-stammdaten-deps';

const evidence = new EvidenceService(new LocalTimestampAdapter());
/** Fortsetzung je Tenant über das Zeitbudget hinaus, für die Lebensdauer des Prozesses. */
const fortsetzung = new Map<string, string>();

export function fibuAbholDeps(): FibuAbholDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
    istAktiv: isWorkerFibuActive,
    abholdienst: fibuAbholdienst,
    meldeZustand: (lauf) => meldeZustaende(fibuStammdatenDeps(), lauf),
    fortsetzung,
    speicher: konsolenSpeicher(withSystemContext, log),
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
    // Nur Zähler: Job-Ergebnisse liegen in Redis; `backlog` zeigt /staff/admin/jobs.
    return { ...ergebnis, backlog: ergebnis.rueckstand };
  },
  { connection, concurrency: 1 },
);
