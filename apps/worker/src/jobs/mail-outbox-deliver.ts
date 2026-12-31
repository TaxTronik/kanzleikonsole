// =============================================================================
// mail-outbox-deliver — Worker-Verdrahtung der Mail-Outbox (Review-Befund F-08)
//
// Der Zustandsautomat lebt in ./mail-outbox.ts (abhängigkeitsfrei testbar).
// Hier: Owner-Client für den mandantenübergreifenden Scan, Tenant-
// Transaktionen für Statuswechsel und Kanzlei-Hinweis, Versand über die
// Worker-Adapter von @taxtronik/mail (registrieren Logger und n8n-Emitter) und
// Anhänge aus der gebundenen, SHA-256-geprüften Dokumentfassung.
//
// S-01: Bleibt beim Owner-Client: Die App-Rolle darf mail_outbox bewusst nur
// anlegen und lesen; Claims und Statuswechsel des Zustandsautomaten über alle
// Tenants gehören dem Worker.
// =============================================================================

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { documentVersionReadiness } from '@taxtronik/db/document-version-ready';
import { fetchVerifiedObjectBytes } from '@taxtronik/storage';
import type { MailAttachment } from '@taxtronik/mail';
import type { OutboxAttachmentRef } from '@taxtronik/mail/outbox';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { notifyClientContacts, sendTemplateMail } from '../mail';
import { notify } from '../notify';
import { prismaOwner } from '../prisma-owner';
import { TenantRun } from '../tenant-run';
import { withWorkerTenantContext } from '../tenant-context';
import {
  AnhangNichtFreigegeben,
  processMailOutbox,
  type MailOutboxDeliveryDeps,
} from './mail-outbox';
import { rueckfragenVerteilen } from './taxone-rueckfrage';

/** Höchstens so viele volle Batches je Lauf; der nächste Lauf setzt fort. */
const MAX_BATCHES_PER_RUN = 8;
const BATCH_SIZE = 25;

/**
 * Lädt einen Anhang aus genau der beim Auftrag gebundenen Dokumentfassung. Den Verweis hat
 * die Anwendungsrolle geschrieben, gelesen wird als Owner: Das Dokument muss zum Mandanten
 * des Auftrags gehören und für alle offen sein, die diesen Mandanten öffnen dürfen
 * (ACCESS-CLIENT-MODE-001). Wie jede Auslieferung verlangt der Versand eine abgeschlossene,
 * saubere Virenprüfung.
 */
async function loadDocumentVersionAttachment(input: {
  tenantId: string;
  clientId: string;
  ref: OutboxAttachmentRef;
}): Promise<MailAttachment> {
  const version = await prismaOwner.documentVersion.findFirst({
    where: {
      id: input.ref.documentVersionId,
      document: {
        tenantId: input.tenantId,
        clientId: input.clientId,
        deletedAt: null,
        requiresPayrollAccess: false,
        vertraulich: false,
        analysisId: null,
        hasMandateArtifact: false,
      },
    },
    select: {
      storageBucket: true,
      storageKey: true,
      storageVersionId: true,
      sha256: true,
      sizeBytes: true,
      scanStatus: true,
      scanCompletedAt: true,
    },
  });
  if (!version) throw new Error('Anhang des Versandauftrags nicht gefunden.');
  const pruefung = documentVersionReadiness(version);
  if (pruefung !== 'ready') throw new AnhangNichtFreigegeben(pruefung);
  const content = await fetchVerifiedObjectBytes(
    { bucket: version.storageBucket, key: version.storageKey, versionId: version.storageVersionId },
    { sizeBytes: version.sizeBytes, sha256: version.sha256 },
  );
  return {
    filename: input.ref.filename,
    content,
    ...(input.ref.contentType ? { contentType: input.ref.contentType } : {}),
  };
}

export function mailOutboxDeliveryDeps(): MailOutboxDeliveryDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
    sendTemplateMail,
    notifyClientContacts,
    loadAttachment: loadDocumentVersionAttachment,
    notifyStaff: (tx, input) => notify(tx, input),
    log,
  };
}

export const mailOutboxDeliverWorker = createWorker(
  JOB_QUEUES.mailOutboxDeliver.name,
  async () => {
    const deps = mailOutboxDeliveryDeps();
    const totals = {
      processed: 0,
      providerAccepted: 0,
      retryPending: 0,
      noRecipient: 0,
      escalated: 0,
      skipped: 0,
      resendContentCleared: 0,
    };
    const run = new TenantRun('mail-outbox-deliver');
    await rueckfragenVerteilen(run);
    const failedIds = new Set<string>();
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const failedBefore = failedIds.size;
      const stats = await processMailOutbox(deps, { batchSize: BATCH_SIZE, run, failedIds });
      totals.processed += stats.processed;
      totals.providerAccepted += stats.providerAccepted;
      totals.retryPending += stats.retryPending;
      totals.noRecipient += stats.noRecipient;
      totals.escalated += stats.escalated;
      totals.skipped += stats.skipped;
      totals.resendContentCleared += stats.resendContentCleared;
      // Verworfene, eskalierte und gescheiterte Aufträge zählen zum Batch: auch
      // dann können weitere anstehen. Gescheiterte lässt der nächste Batch aus.
      const handled =
        stats.processed + stats.skipped + stats.escalated + failedIds.size - failedBefore;
      if (handled < BATCH_SIZE) break;
    }
    if (
      totals.processed > 0 ||
      totals.escalated > 0 ||
      totals.skipped > 0 ||
      totals.resendContentCleared > 0
    ) {
      log.info(totals, 'mail-outbox-deliver: done');
    }
    run.throwIfFailed();
    return totals;
  },
  { connection, concurrency: 1 },
);
