// =============================================================================
// fibu-belege — Worker-Verdrahtung der Übergabe von Belegen an fibu
// (fibu-Anbindung F6; Kern in ./fibu-belege.ts; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Ein Job je Version und Zweck, eingestellt von der Web-App
// (fibuBelegEinreichenLassen). Prüfung, Bindung und Freigabe laufen über die
// App-Rolle im SYSTEM-Kontext des Tenants (withSystemContext, RLS); nur der
// Systemakteur (fibu_systemakteur, Owner-only) über den Owner-Client.
// Endgültige Ablehnungen beenden den Job als UnrecoverableError (kein Retry),
// Ausfälle wiederholt BullMQ nach FIBU_BELEG_JOB_OPTIONS.
// =============================================================================

import { UnrecoverableError } from 'bullmq';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { fetchVerifiedObjectBytes } from '@taxtronik/storage';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { isWorkerFibuActive } from '../module-gate';
import { prismaOwner } from '../prisma-owner';
import { fibuBelegdienst } from '../fibu/dienst';
import { BelegEndgueltig, reicheBelegEin, type FibuBelegDeps } from './fibu-belege';

const evidence = new EvidenceService(new LocalTimestampAdapter());

export function fibuBelegDeps(): FibuBelegDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withSystemContext(tenantId, fn),
    istAktiv: isWorkerFibuActive,
    belegdienst: fibuBelegdienst,
    leseBytes: (ref, erwartet) => fetchVerifiedObjectBytes(ref, erwartet),
    audit: (tx, event) => evidence.record(tx, event),
    log,
  };
}

export const fibuBelegeWorker = createWorker(
  JOB_QUEUES.fibuBelege.name,
  async (job) => {
    const versuche = job.opts.attempts ?? 1;
    const letzterVersuch = job.attemptsMade + 1 >= versuche;
    try {
      // Nur Codes und Zähler: Job-Ergebnisse liegen in Redis.
      return await reicheBelegEin(fibuBelegDeps(), job.data, { letzterVersuch });
    } catch (fehler) {
      // Feste Meldung ohne Inhalte; der Worker loggt sie beim Abschluss.
      if (fehler instanceof BelegEndgueltig) throw new UnrecoverableError(fehler.message);
      throw fehler;
    }
  },
  { connection, concurrency: 2 },
);
