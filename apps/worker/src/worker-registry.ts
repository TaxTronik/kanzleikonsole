// =============================================================================
// Worker-Registry: genau ein BullMQ-Worker je JOB_QUEUES-Eintrag.
//
// R-13: Ready-Log und Shutdown (index.ts) iterieren über JOB_QUEUES statt über
// eine handgepflegte Liste. `satisfies` erzwingt zur Compile-Zeit, dass jeder
// Queue-Schlüssel einen Worker hat (und kein unbekannter dazukommt);
// buildWorkerRegistry prüft beim Start, dass jeder Worker tatsächlich die Queue
// seines Schlüssels konsumiert.
// =============================================================================

import type { Worker } from 'bullmq';
import { JOB_QUEUES, JOB_QUEUE_KEYS, type JobQueueKey } from '@taxtronik/config/job-queues';
import { evidenceSealWorker } from './jobs/evidence-seal';
import { auditAnchorWorker } from './jobs/audit-anchor';
import { gwgExpiryWorker } from './jobs/gwg-expiry-check';
import { invoiceOverdueWorker } from './jobs/invoice-overdue-check';
import { auditVerifyWorker } from './jobs/audit-verify-check';
import { taxDeadlineMaterializeWorker } from './jobs/tax-deadline-materialize';
import { auditRotateWorker } from './jobs/audit-rotate';
import { taxNewsFetchWorker } from './jobs/tax-news-fetch';
import { remindersDailyWorker } from './jobs/reminders-daily';
import { n8nDeliverWorker, n8nOutboxReconcileWorker } from './jobs/n8n-deliver';
import { n8nConnectionProbeWorker } from './jobs/n8n-connection-probe';
import { n8nRetentionWorker } from './jobs/n8n-retention';
import { magicLinkCleanupWorker } from './jobs/magic-link-cleanup';
import { dsgvoRetentionWorker } from './jobs/dsgvo-retention';
import { poaExpiryWorker } from './jobs/poa-expiry-check';
import { riskAnalyseLlmWorker } from './jobs/risk-analyse-llm';
import { reminderDoneNotifyWorker } from './jobs/reminder-done-notify';
import { poaSigningCodeWorker } from './jobs/poa-signing-code';
import { mailOutboxDeliverWorker } from './jobs/mail-outbox-deliver';
import { loginLinkDeliverWorker } from './jobs/login-link-deliver';
import { uploadAbschlussWorker } from './jobs/upload-abschluss';
import { mailOutboxRetentionWorker } from './jobs/mail-outbox-retention';
import { dsgvoExportWorker } from './jobs/dsgvo-export';
import { tcmsNachrichtenZustellenWorker } from './jobs/tcms-nachrichten-zustellen';
import { fibuAbholungWorker } from './jobs/fibu-abholung-holen';
import { fibuStammdatenWorker } from './jobs/fibu-stammdaten-abgleichen';
import { fibuZeitstempelWorker } from './jobs/fibu-zeitstempel-stempeln';
import { fibuBelegeWorker } from './jobs/fibu-belege-einreichen';
import { fibuBelegeNachreichenWorker } from './jobs/fibu-belege-nachreichen-lauf';
import { backupDrillWorker } from './jobs/backup-drill';
import { backupRunWorker } from './jobs/backup-run';
import { healthAlertWorker } from './jobs/health-alert';
import { updateCheckWorker } from './jobs/update-check';
import { fidoMdsRefreshWorker } from './jobs/fido-mds-refresh';
import { workflowN8nDispatchWorker } from './jobs/workflow-n8n-dispatch';
import { workflowFeedbackWorker } from './jobs/workflow-feedback';
import { workflowAutoResumeWorker } from './jobs/workflow-auto-resume';
import { storageOrphanCleanupWorker } from './jobs/storage-orphan-cleanup';
import { portalInboxCleanupWorker } from './jobs/portal-inbox-cleanup';
import { documentVersionMimeBackfillWorker } from './jobs/document-version-mime-backfill';
import { interneAblageUmzugWorker } from './jobs/interne-ablage-umzug';
import { pdfPageCountBackfillWorker } from './jobs/pdf-page-count-backfill';
import { gwgObjectLockExtendWorker } from './jobs/gwg-object-lock-extend';
import { mailboxPollWorker, sanctionsRefreshWorker } from './jobs/expansion';

/** Minimal shape the registry needs; real entries are BullMQ workers. */
export interface RegisteredWorker {
  readonly name: string;
}

const WORKERS_BY_QUEUE = {
  mailboxPoll: mailboxPollWorker,
  sanctionsRefresh: sanctionsRefreshWorker,
  auditAnchor: auditAnchorWorker,
  evidenceSeal: evidenceSealWorker,
  auditVerify: auditVerifyWorker,
  auditRotate: auditRotateWorker,
  gwgExpiry: gwgExpiryWorker,
  invoiceOverdue: invoiceOverdueWorker,
  taxDeadlineMaterialize: taxDeadlineMaterializeWorker,
  taxNewsFetch: taxNewsFetchWorker,
  remindersDaily: remindersDailyWorker,
  magicLinkCleanup: magicLinkCleanupWorker,
  dsgvoRetention: dsgvoRetentionWorker,
  poaExpiry: poaExpiryWorker,
  backupRun: backupRunWorker,
  backupDrill: backupDrillWorker,
  healthAlert: healthAlertWorker,
  updateCheck: updateCheckWorker,
  fidoMdsRefresh: fidoMdsRefreshWorker,
  n8nDeliver: n8nDeliverWorker,
  n8nOutboxReconcile: n8nOutboxReconcileWorker,
  n8nConnectionProbe: n8nConnectionProbeWorker,
  workflowN8nDispatch: workflowN8nDispatchWorker,
  workflowFeedback: workflowFeedbackWorker,
  workflowAutoResume: workflowAutoResumeWorker,
  storageOrphanCleanup: storageOrphanCleanupWorker,
  portalInboxCleanup: portalInboxCleanupWorker,
  interneAblageUmzug: interneAblageUmzugWorker,
  documentVersionMimeBackfill: documentVersionMimeBackfillWorker,
  pdfPageCountBackfill: pdfPageCountBackfillWorker,
  gwgObjectLockExtend: gwgObjectLockExtendWorker,
  n8nRetention: n8nRetentionWorker,
  riskAnalyseLlm: riskAnalyseLlmWorker,
  reminderDoneNotify: reminderDoneNotifyWorker,
  poaSigningCode: poaSigningCodeWorker,
  mailOutboxDeliver: mailOutboxDeliverWorker,
  loginLinkDeliver: loginLinkDeliverWorker,
  uploadAbschluss: uploadAbschlussWorker,
  mailOutboxRetention: mailOutboxRetentionWorker,
  dsgvoExport: dsgvoExportWorker,
  tcmsNachrichtenZustellen: tcmsNachrichtenZustellenWorker,
  fibuAbholung: fibuAbholungWorker,
  fibuStammdaten: fibuStammdatenWorker,
  fibuZeitstempel: fibuZeitstempelWorker,
  fibuBelege: fibuBelegeWorker,
  fibuBelegeNachreichen: fibuBelegeNachreichenWorker,
} satisfies Record<JobQueueKey, Worker>;

/**
 * Ordnet die Worker in JOB_QUEUES-Reihenfolge und bricht ab, wenn ein Worker
 * nicht die Queue seines Schlüssels konsumiert.
 */
export function buildWorkerRegistry<W extends RegisteredWorker>(
  byQueue: Readonly<Record<JobQueueKey, W>>,
): readonly W[] {
  return Object.freeze(
    JOB_QUEUE_KEYS.map((key) => {
      const worker = byQueue[key];
      const expected = JOB_QUEUES[key].name;
      if (worker?.name !== expected) {
        throw new Error(
          `worker-registry: ${key} erwartet Queue "${expected}", registriert ist "${worker?.name}".`,
        );
      }
      return worker;
    }),
  );
}

/** Alle Worker des Prozesses; `.name` ist der Queue-Name. */
export const ALL_WORKERS: readonly Worker[] = buildWorkerRegistry<Worker>(WORKERS_BY_QUEUE);
