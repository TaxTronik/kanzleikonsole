// =============================================================================
// fibu-belege-nachreichen — Worker-Verdrahtung (Kern in
// ./fibu-belege-nachreichen.ts; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter
// Entwurf).
//
// Alle 15 Minuten; kein BullMQ-Retry: Der Zustand liegt in
// fibu_document_reference, der nächste Lauf setzt fort. Jeder Lauf reiht
// zuerst Aufträge der Queue fibu-belege wieder ein, die vor der Bindung an
// einem Ausfall gescheitert sind, und reicht dann die gebundenen Belege nach.
// Das Ergebnis trägt `backlog` (nicht übergebene Belege); /staff/admin/jobs
// zeigt ihn als Rückstand der Queue (readBacklog, P-17), /staff/fibu die
// einzelnen Belege.
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { createWorker } from '../worker-factory';
import { connection, queues } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { Gescheiterte } from '../fibu/ausfall';
import { fibuBelegdienst } from '../fibu/dienst';
import { fibuBelegDeps } from './fibu-belege-einreichen';
import {
  reicheBelegeNach,
  reiheGescheiterteNeuEin,
  type FibuNachreichenDeps,
} from './fibu-belege-nachreichen';

/** Mandanten, deren Vergleich mit fibu zuletzt ausfiel, für die Lebensdauer des Prozesses. */
const gestoert = new Gescheiterte();

export function fibuNachreichenDeps(): FibuNachreichenDeps {
  return {
    ...fibuBelegDeps(),
    db: prismaOwner,
    entferneAuftrag: (jobId) => queues.fibuBelege.remove(jobId),
    gestoert,
  };
}

export const fibuBelegeNachreichenWorker = createWorker(
  JOB_QUEUES.fibuBelegeNachreichen.name,
  async () => {
    if (!fibuBelegdienst()) return { backlog: 0 };
    const neuEingereiht = await reiheGescheiterteNeuEin(await queues.fibuBelege.getFailed(), log);
    const ergebnis = await reicheBelegeNach(fibuNachreichenDeps());
    const { tenants: _tenants, ...zaehler } = ergebnis;
    if (neuEingereiht > 0 || Object.values(zaehler).some((n) => n > 0)) {
      log.info({ ...ergebnis, neuEingereiht }, 'fibu-belege-nachreichen: done');
    }
    // Nur Zähler: Job-Ergebnisse liegen in Redis.
    return { ...ergebnis, neuEingereiht, backlog: ergebnis.rueckstand };
  },
  { connection, concurrency: 1 },
);
