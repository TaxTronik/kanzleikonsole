// =============================================================================
// Belege an fibu übergeben lassen (fibu-Anbindung F6, ADR 0016 Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Die Web-App hat eine Datei gespeichert und gescannt (Dokument, Version,
// SHA-256). Diese Funktion stellt nur einen Auftrag in die Queue
// `fibu-belege`; Prüfung, Bindung (Sperre des Dokuments) und die Übergabe an
// fibu als Systemakteur macht der Worker (apps/worker/src/jobs/fibu-belege.ts).
// Die Web-App signiert den Systemakteur nie (ADR 0016, Entscheidung 3).
//
// - Ohne fibu (FIBU_DEPLOYMENT=disabled) passiert nichts, auch kein Zugriff
//   auf Redis. Den Modulschalter des Tenants prüft der Worker (und, wo nötig,
//   der Aufrufer vorab mit `fibuAktivTx`).
// - Ein Auftrag je Version und Zweck (Job-ID aus beiden): Ein doppelter Aufruf
//   reiht nichts zusätzlich ein, solange der Job besteht (fertig 24 h).
// - S-06: In Redis liegen nur IDs, der SHA-256 und feste Codes. Dateiname und
//   MIME-Typ prüft die Funktion gegen den Vertrag, schreibt sie aber nicht in
//   den Job; der Worker sendet Titel und MIME-Typ der Dokumentzeile. Beide
//   müssen also dem gespeicherten Dokument entsprechen (Portal-Upload: Titel =
//   Dateiname, MIME-Typ = erkannter Typ).
// - Wirft bei ungültigen Angaben (Programmierfehler, Meldung nur mit den
//   Feldnamen) und wenn Redis nicht rechtzeitig antwortet; der Upload bleibt
//   davon unberührt, eine spätere Nachführung gibt es nicht.
// =============================================================================

import {
  FIBU_BELEG_JOB_OPTIONS,
  JOB_QUEUES,
  type FibuBelegJob,
} from '@taxtronik/config/job-queues';
import { BelegQuerySchema } from '@taxtronik/fibu-contract';
import { withTimeout } from '@/lib/with-timeout';
import { getWebQueue, WEB_QUEUE_TIMEOUT_MS } from '@/server/jobs/bullmq';
import { fibuKonfiguriert } from './dienst';

/** Auftrag: die Metadaten des Vertrags und der Tenant. */
const AuftragSchema = BelegQuerySchema.extend({
  tenantId: BelegQuerySchema.shape.mandantId,
}).strict();

/** Job-ID je Version und Zweck (BullMQ verbietet ':' in eigenen Job-IDs). */
export function fibuBelegJobId(versionId: string, zweck: FibuBelegJob['zweck']): string {
  return `fibu-beleg-${versionId}-${zweck}`;
}

export async function fibuBelegEinreichenLassen(auftrag: {
  tenantId: string;
  mandantId: string;
  dokumentId: string;
  versionId: string;
  sha256: string;
  dateiname: string;
  mime: string;
  zweck: 'FIBU_BELEG' | 'TAXONE_EINGANG' | 'KONTOAUSZUG';
  vonArt: 'KANZLEI' | 'MANDANT';
  vonId: string;
}): Promise<void> {
  if (!fibuKonfiguriert()) return;
  const geprueft = AuftragSchema.safeParse(auftrag);
  if (!geprueft.success) {
    // Nur Feldnamen, nie Werte (Dateiname, IDs) in der Meldung.
    const felder = [...new Set(geprueft.error.issues.map((i) => i.path.join('.') || '_'))];
    throw new Error(`fibu-belege: Auftrag ungültig (${felder.sort().join(', ')})`);
  }
  const a = geprueft.data;
  const job: FibuBelegJob = {
    tenantId: a.tenantId,
    mandantId: a.mandantId,
    dokumentId: a.dokumentId,
    versionId: a.versionId,
    sha256: a.sha256,
    zweck: a.zweck,
    vonArt: a.vonArt,
    vonId: a.vonId,
  };
  const queue = getWebQueue(JOB_QUEUES.fibuBelege.name);
  await withTimeout(
    queue.add('einreichen', job, {
      jobId: fibuBelegJobId(job.versionId, job.zweck),
      ...FIBU_BELEG_JOB_OPTIONS,
    }),
    WEB_QUEUE_TIMEOUT_MS,
  );
}
