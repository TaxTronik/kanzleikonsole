import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  upserts: new Map<string, ReturnType<typeof vi.fn>>(),
  removals: new Map<string, ReturnType<typeof vi.fn>>(),
  adds: new Map<string, ReturnType<typeof vi.fn>>(),
  /** Schedulers already registered in Redis (previous version), by scheduler ID. */
  stored: new Map<string, { every?: number; offset?: number }>(),
  logInfo: vi.fn(),
}));

vi.mock('../queues', async () => {
  const { JOB_QUEUE_KEYS } = await import('@taxtronik/config/job-queues');
  const queues: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
  for (const key of JOB_QUEUE_KEYS) {
    const upsertJobScheduler = vi.fn().mockResolvedValue(undefined);
    const removeJobScheduler = vi.fn().mockResolvedValue(true);
    const getJobScheduler = vi.fn(async (id: string) => mocks.stored.get(id));
    mocks.upserts.set(key, upsertJobScheduler);
    const add = vi.fn().mockResolvedValue(undefined);
    mocks.removals.set(key, removeJobScheduler);
    mocks.adds.set(key, add);
    queues[key] = { upsertJobScheduler, getJobScheduler, removeJobScheduler, add };
  }
  return { queues };
});

vi.mock('../logger', () => ({
  log: { info: mocks.logInfo },
}));

import { JOB_QUEUES, JOB_QUEUE_KEYS, SCHEDULE_LOG_LABELS } from '@taxtronik/config/job-queues';
import { setupSchedules } from '../scheduler';

const MINUTE = 60_000;
const DAILY_RETRY = { attempts: 3, backoff: { type: 'exponential', delay: 5 * MINUTE } };
const BACKUP_RETRY = { attempts: 2, backoff: { type: 'exponential', delay: 30 * MINUTE } };
const BERLIN = 'Europe/Berlin';
// F-17: the eight nightly jobs that had no `tz` now name UTC explicitly.
const UTC = 'UTC';

/**
 * Frozen copy of the 23 hand-written upsertJobScheduler calls that existed before
 * R-13 (scheduler ID, repeat options, retry options). The generated scheduler
 * must register exactly these; changes since: explicit `tz` (F-17) and the new
 * workflow-auto-resume scheduler (F-13).
 */
const LEGACY_SCHEDULES: Record<string, [string, object, object | undefined]> = {
  mailboxPoll: ['periodic-mailbox-poll', { every: 5 * MINUTE }, undefined],
  sanctionsRefresh: ['daily-sanctions-refresh', { pattern: '15 5 * * *', tz: BERLIN }, DAILY_RETRY],
  auditAnchor: ['rolling-audit-anchor', { every: 2_000 }, undefined],
  evidenceSeal: ['daily-seal', { pattern: '30 2 * * *', tz: UTC }, DAILY_RETRY],
  auditVerify: ['daily-audit-verify', { pattern: '45 2 * * *', tz: UTC }, DAILY_RETRY],
  auditRotate: ['weekly-audit-rotate', { pattern: '0 3 * * 0', tz: UTC }, DAILY_RETRY],
  gwgExpiry: ['daily-gwg-expiry', { pattern: '0 7 * * *', tz: BERLIN }, DAILY_RETRY],
  invoiceOverdue: ['daily-invoice-overdue', { pattern: '15 7 * * *', tz: BERLIN }, DAILY_RETRY],
  taxDeadlineMaterialize: [
    'daily-tax-deadline-materialize',
    { pattern: '30 7 * * *', tz: BERLIN },
    DAILY_RETRY,
  ],
  taxNewsFetch: ['daily-tax-news-fetch', { pattern: '30 6-20/2 * * *', tz: BERLIN }, DAILY_RETRY],
  remindersDaily: ['daily-reminders', { pattern: '45 7 * * *', tz: BERLIN }, DAILY_RETRY],
  magicLinkCleanup: ['daily-magic-link-cleanup', { pattern: '30 3 * * *', tz: UTC }, DAILY_RETRY],
  dsgvoRetention: ['daily-dsgvo-retention', { pattern: '0 4 * * *', tz: UTC }, DAILY_RETRY],
  poaExpiry: ['daily-poa-expiry', { pattern: '20 7 * * *', tz: BERLIN }, DAILY_RETRY],
  backupRun: ['daily-backup-run', { pattern: '0 1 * * *', tz: UTC }, BACKUP_RETRY],
  backupDrill: ['monthly-backup-drill', { pattern: '0 5 1 * *', tz: UTC }, BACKUP_RETRY],
  healthAlert: ['health-alert', { every: 5 * MINUTE }, undefined],
  // P-21: new scheduler for the stored update check.
  updateCheck: ['update-check', { every: 6 * 60 * MINUTE }, DAILY_RETRY],
  // P-23: new scheduler, no retry (runs every 20 minutes; the app tolerates 1 h).
  fidoMdsRefresh: ['fido-mds-refresh', { every: 20 * MINUTE }, undefined],
  n8nOutboxReconcile: ['n8n-outbox-reconcile', { every: 5 * MINUTE }, undefined],
  // Ende-zu-Ende-Test der n8n-Anbindung; ein Fehlschlag wird im Job selbst einmal wiederholt.
  n8nConnectionProbe: ['n8n-connection-probe', { every: 15 * MINUTE }, undefined],
  workflowN8nDispatch: ['workflow-n8n-dispatch-reconcile', { every: MINUTE }, undefined],
  workflowFeedback: ['workflow-feedback', { every: MINUTE }, undefined],
  // F-13: new scheduler, no retry (runs every 5 minutes).
  workflowAutoResume: ['workflow-auto-resume', { every: 5 * MINUTE }, undefined],
  storageOrphanCleanup: ['storage-orphan-cleanup', { every: 6 * 60 * MINUTE }, DAILY_RETRY],
  portalInboxCleanup: ['portal-inbox-cleanup', { every: 6 * 60 * MINUTE }, DAILY_RETRY],
  interneAblageUmzug: ['interne-ablage-umzug', { every: 6 * 60 * MINUTE }, DAILY_RETRY],
  // DOC-VERSION-IMMUTABILITY-001: nightly, before pdfPageCountBackfill (it relies on this type).
  documentVersionMimeBackfill: [
    'daily-document-version-mime-backfill',
    { pattern: '15 3 * * *', tz: UTC },
    DAILY_RETRY,
  ],
  // P-13: new nightly scheduler (S3 reads and PDF parsing outside office hours).
  pdfPageCountBackfill: [
    'daily-pdf-page-count-backfill',
    { pattern: '30 4 * * *', tz: UTC },
    DAILY_RETRY,
  ],
  // RT3D-K-01: hourly, no retry (state lives in gwg_object_lock_extension).
  gwgObjectLockExtend: ['gwg-object-lock-extend', { every: 60 * MINUTE }, undefined],
  n8nRetention: ['daily-n8n-retention', { pattern: '45 3 * * *', tz: UTC }, DAILY_RETRY],
  // F-08: new scheduler, no retry (state lives in mail_outbox; runs every minute).
  mailOutboxDeliver: ['mail-outbox-deliver', { every: MINUTE }, undefined],
  loginLinkDeliver: ['login-link-deliver', { every: MINUTE }, undefined],
  uploadAbschluss: ['upload-abschluss', { every: MINUTE }, undefined],
  // Welle 15 (A8): new nightly retention scheduler for mail_outbox.
  mailOutboxRetention: [
    'daily-mail-outbox-retention',
    { pattern: '15 4 * * *', tz: UTC },
    DAILY_RETRY,
  ],
  // TCMS Stufe 4: new scheduler, no retry (state in tcms_nachricht_zustellung; every minute).
  tcmsNachrichtenZustellen: ['tcms-nachrichten-zustellen', { every: MINUTE }, undefined],
  // fibu-Anbindung F5: new scheduler, no retry (state in fibu_abholung; every minute).
  // FP-G2-N01: the three jobs share one lease per tenant and start at fixed, different moments.
  fibuAbholung: ['fibu-abholung', { every: MINUTE, offset: 5_000 }, undefined],
  // fibu-Anbindung F5, F3b-Nachzug: new scheduler, no retry (fibu idempotent; every 15 minutes).
  fibuStammdaten: ['fibu-stammdaten', { every: 15 * MINUTE, offset: 25_000 }, undefined],
  fibuZeitstempel: ['fibu-zeitstempel', { every: 15 * MINUTE, offset: 460_000 }, undefined],
  // FP-A9-10: new scheduler, no retry (state in fibu_document_reference; every 15 minutes).
  fibuBelegeNachreichen: [
    'fibu-belege-nachreichen',
    { every: 15 * MINUTE, offset: 710_000 },
    undefined,
  ],
};

describe('R-13 generated repeat schedulers', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.stored.clear();
    await setupSchedules();
  });

  it('registers one scheduler per scheduled JOB_QUEUES entry and none for event queues', () => {
    const scheduled = JOB_QUEUE_KEYS.filter((key) => JOB_QUEUES[key].schedule != null);
    expect(scheduled).toEqual(Object.keys(LEGACY_SCHEDULES));
    for (const key of JOB_QUEUE_KEYS) {
      expect(mocks.upserts.get(key)!).toHaveBeenCalledTimes(scheduled.includes(key) ? 1 : 0);
    }
  });

  it('keeps scheduler IDs, repeat options, job names and retry options unchanged', () => {
    for (const [key, [schedulerId, repeat, opts]] of Object.entries(LEGACY_SCHEDULES)) {
      const name = JOB_QUEUES[key as keyof typeof JOB_QUEUES].name;
      const [id, actualRepeat, template] = mocks.upserts.get(key)!.mock.calls[0]!;
      expect(id).toBe(schedulerId);
      expect(actualRepeat).toStrictEqual(repeat);
      expect(template).toStrictEqual(opts ? { name, data: {}, opts } : { name, data: {} });
    }
  });

  // BullMQ keeps the phase of the first registration on upsert and only stores the new offset.
  it('FP-G2-N01 re-registers a scheduler whose stored offset differs, and only that one', async () => {
    for (const removal of mocks.removals.values()) expect(removal).not.toHaveBeenCalled();
    mocks.stored.set('fibu-abholung', { every: MINUTE, offset: 31_417 });
    mocks.stored.set('fibu-stammdaten', { every: 15 * MINUTE, offset: 25_000 });
    mocks.stored.set('mail-outbox-deliver', { every: MINUTE, offset: 31_420 });
    await setupSchedules();
    const removed = [...mocks.removals].filter(([, removal]) => removal.mock.calls.length > 0);
    expect(removed.map(([key, removal]) => [key, removal.mock.calls])).toEqual([
      ['fibuAbholung', [['fibu-abholung']]],
    ]);
    const removal = mocks.removals.get('fibuAbholung')!.mock.invocationCallOrder[0]!;
    expect(mocks.upserts.get('fibuAbholung')!.mock.invocationCallOrder[1]).toBeGreaterThan(removal);
  });

  // DOC-OBJECT-LOCK-001: a restored database may name the old bucket again.
  it('starts interne-ablage-umzug once more on every start and no other job', () => {
    const added = [...mocks.adds].filter(([, add]) => add.mock.calls.length > 0);
    expect(added.map(([key, add]) => [key, add.mock.calls])).toEqual([
      [
        'interneAblageUmzug',
        [['interne-ablage-umzug', {}, { ...DAILY_RETRY, deduplication: { id: 'start' } }]],
      ],
    ]);
  });

  it('logs the shared schedule labels once all schedulers are registered', () => {
    expect(mocks.logInfo).toHaveBeenCalledWith(
      { schedules: SCHEDULE_LOG_LABELS },
      'scheduler: registered',
    );
  });
});
