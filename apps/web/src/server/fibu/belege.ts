// =============================================================================
// Belege an fibu übergeben lassen (fibu-Anbindung F6, ADR 0016 Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// `fibuBelegBindenTx` bindet eine eben abgelegte Datei in derselben Transaktion an
// fibu (Sperre des Dokuments). Sobald der Worker sie geprüft hat, reicht er sie als
// Systemakteur ein (apps/worker/src/jobs/upload-abschluss.ts, fibu-belege.ts). Die
// Web-App signiert den Systemakteur nie (ADR 0016, Entscheidung 3).
//
// - Die Bindung mit der Ablage hält den Beleg fest, auch wenn ein Auftrag
//   verloren geht: Der Worker reicht ihn von selbst nach
//   (jobs/fibu-belege-nachreichen.ts), und die Kanzlei sieht ihn unter
//   /staff/fibu (FP-A9-10).
// - Ohne fibu (FIBU_DEPLOYMENT=disabled) passiert nichts. Den Modulschalter des
//   Tenants prüft der Worker (und, wo nötig, der Aufrufer vorab mit `fibuAktivTx`).
// - „Erneut übergeben“ (`fibuBelegErneutEinreichenLassen`, nur Kanzlei) ersetzt den
//   fertigen, gescheiterten oder wartenden Auftrag derselben Version (Job-ID aus
//   Version und Zweck) und startet sofort. Läuft er gerade oder fehlt Redis,
//   geschieht nichts weiter: Der Vermerk an der Bindung steht, bis fibu den Beleg
//   annimmt oder ein danach begonnener Versuch ihn verbraucht; spätestens der
//   nächste Lauf des Workers sendet.
// - S-06: In Redis liegen nur IDs, der SHA-256 und feste Codes. Der Worker sendet
//   Titel und MIME-Typ der Dokumentzeile (Portal-Upload: Titel = Dateiname,
//   MIME-Typ = erkannter Typ).
// =============================================================================

import {
  FIBU_BELEG_JOB_OPTIONS,
  JOB_QUEUES,
  fibuBelegJobId,
  type FibuBelegJob,
} from '@taxtronik/config/job-queues';
import type { TxClient } from '@taxtronik/db';
import { withTimeout } from '@/lib/with-timeout';
import { audit, type AuditActor } from '@/server/actions/audit';
import { getWebQueue, WEB_QUEUE_TIMEOUT_MS } from '@/server/jobs/bullmq';
import { log } from '@/server/logger';
import { fibuKonfiguriert } from './dienst';

/**
 * Bindet die eben angelegte Version an fibu, in der Transaktion der Ablage und
 * mit Prüfeintrag. Ohne fibu (FIBU_DEPLOYMENT=disabled) geschieht nichts. Die
 * Bedingungen einer Bindung prüft die Datenbank
 * (app.guard_fibu_document_reference).
 */
export async function fibuBelegBindenTx(
  tx: TxClient,
  akteur: AuditActor,
  beleg: FibuBelegJob,
): Promise<void> {
  if (!fibuKonfiguriert()) return;
  await tx.fibuDocumentReference.create({
    data: {
      tenantId: beleg.tenantId,
      clientId: beleg.mandantId,
      documentId: beleg.dokumentId,
      documentVersionId: beleg.versionId,
      sha256: new Uint8Array(Buffer.from(beleg.sha256, 'hex')),
      fibuSubject: 'BELEG',
      fibuBelegZweck: beleg.zweck,
      vonArt: beleg.vonArt,
      vonId: beleg.vonId,
      createdBy: beleg.vonId,
    },
    select: { id: true },
  });
  await audit(tx, akteur, {
    action: 'fibu.beleg.einreichen',
    resourceType: 'document',
    resourceId: beleg.dokumentId,
    after: {
      versionId: beleg.versionId,
      zweck: beleg.zweck,
      sha256: beleg.sha256,
      von: beleg.vonArt,
    },
  });
}

/**
 * Startet die Übergabe eines Belegs sofort noch einmal, nachdem die Anforderung an
 * der Bindung steht (`uebergabeAnfordernTx`). Wirft nicht: Kommt der Auftrag nicht
 * zustande, sendet der nächste Lauf von fibu-belege-nachreichen.
 */
export async function fibuBelegErneutEinreichenLassen(job: FibuBelegJob): Promise<void> {
  try {
    const queue = getWebQueue(JOB_QUEUES.fibuBelege.name);
    // Ein bestehender Auftrag mit dieser ID ließe `add` ins Leere laufen. Einen
    // laufenden entfernt BullMQ nicht. Er hat vielleicht schon gesendet, bevor die
    // Ursache behoben war; scheitert er, bleibt die Anforderung für den nächsten Lauf.
    await withTimeout(queue.remove(fibuBelegJobId(job.versionId, job.zweck)), WEB_QUEUE_TIMEOUT_MS);
    await withTimeout(
      queue.add('einreichen', job, {
        jobId: fibuBelegJobId(job.versionId, job.zweck),
        ...FIBU_BELEG_JOB_OPTIONS,
      }),
      WEB_QUEUE_TIMEOUT_MS,
    );
  } catch (fehler) {
    log.warn(
      {
        component: 'fibu-belege',
        tenantId: job.tenantId,
        errName: fehler instanceof Error ? fehler.name : typeof fehler,
      },
      'fibu-belege: erneute Übergabe nicht sofort gestartet, sie folgt mit dem nächsten Lauf',
    );
  }
}
