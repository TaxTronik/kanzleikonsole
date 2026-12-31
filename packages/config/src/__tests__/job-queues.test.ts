import { describe, expect, it } from 'vitest';

import {
  FIBU_BELEG_JOB_OPTIONS,
  fibuBelegAuftrag,
  fibuBelegJobId,
  JOB_QUEUES,
  JOB_QUEUE_KEYS,
  QUEUE_HEALTH,
  MAIL_OUTBOX_KICK_JOB_OPTIONS,
  QUEUE_STATUS_HISTORY_RETENTION_SECONDS,
  REMINDER_DONE_NOTIFY_JOB_OPTIONS,
  RISK_ANALYSE_LLM_JOB_OPTIONS,
  SCHEDULE_LOG_LABELS,
  scheduleLogLabel,
  type QueueJobDataByName,
  type QueueScheduleDefinition,
} from '../job-queues';

describe('shared BullMQ metadata', () => {
  it('keeps queue names unique and includes every definition in health metadata', () => {
    const names = Object.values(JOB_QUEUES).map((queue) => queue.name);

    expect(new Set(names).size).toBe(names.length);
    expect(QUEUE_HEALTH.map((queue) => queue.name)).toEqual(names);
  });

  it('lists the queue keys in declaration order for generated queues and schedulers', () => {
    expect(JOB_QUEUE_KEYS).toEqual(Object.keys(JOB_QUEUES));
    expect(Object.isFrozen(JOB_QUEUE_KEYS)).toBe(true);
  });

  it('models the real tax-news daytime cadence and overnight health gap', () => {
    expect(JOB_QUEUES.taxNewsFetch.schedule).toMatchObject({
      schedulerId: 'daily-tax-news-fetch',
      repeat: { pattern: '30 6-20/2 * * *', tz: 'Europe/Berlin' },
      expectedMaxGapMs: 10 * 60 * 60 * 1_000,
    });
    expect(SCHEDULE_LOG_LABELS).toContain('tax-news-fetch @ every 2 h, 06:30-20:30 Berlin');
  });

  it('health-checks frequent scheduled queues while leaving event queues unstaled', () => {
    const health = new Map(QUEUE_HEALTH.map((queue) => [queue.name, queue]));

    expect(JOB_QUEUES.auditAnchor.schedule.repeat).toEqual({ every: 2_000 });
    expect(health.get(JOB_QUEUES.auditAnchor.name)?.staleAfterMs).toBe(30_000);
    expect(health.get(JOB_QUEUES.n8nOutboxReconcile.name)?.staleAfterMs).toBe(7.5 * 60 * 1_000);
    expect(health.get(JOB_QUEUES.workflowN8nDispatch.name)?.staleAfterMs).toBe(1.5 * 60 * 1_000);
    expect(health.get(JOB_QUEUES.n8nDeliver.name)?.staleAfterMs).toBeNull();
    expect(health.get(JOB_QUEUES.riskAnalyseLlm.name)?.staleAfterMs).toBeNull();
    expect(health.get(JOB_QUEUES.mailOutboxDeliver.name)?.staleAfterMs).toBe(1.5 * 60 * 1_000);
  });

  it('retains a success marker beyond the longest stale window', () => {
    const longestStaleWindowMs = Math.max(
      ...QUEUE_HEALTH.flatMap((queue) => (queue.staleAfterMs == null ? [] : [queue.staleAfterMs])),
    );

    expect(QUEUE_STATUS_HISTORY_RETENTION_SECONDS * 1_000).toBeGreaterThan(longestStaleWindowMs);
  });

  it('keys producer-consumer contracts by their canonical queue names', () => {
    const riskJob = {
      tenantId: 'tenant-1',
      analysisId: 'analysis-1',
      sourceHash: 'a'.repeat(64),
    } satisfies QueueJobDataByName[typeof JOB_QUEUES.riskAnalyseLlm.name];
    const reminderJob = {
      tenantId: 'tenant-1',
      reminderId: 'reminder-1',
      staffId: 'staff-1',
    } satisfies QueueJobDataByName[typeof JOB_QUEUES.reminderDoneNotify.name];

    expect(riskJob.analysisId).toBe('analysis-1');
    expect(reminderJob.reminderId).toBe('reminder-1');
  });

  it('F-17 names an explicit time zone for every cron schedule', () => {
    const zones = Object.values(JOB_QUEUES).flatMap((queue) => {
      const schedule: QueueScheduleDefinition | null = queue.schedule;
      return schedule != null && 'pattern' in schedule.repeat
        ? [[queue.name, schedule.repeat.tz]]
        : [];
    });
    expect(Object.fromEntries(zones)).toEqual({
      'sanctions-refresh': 'Europe/Berlin',
      'evidence-seal': 'UTC',
      'audit-verify-check': 'UTC',
      'audit-rotate': 'UTC',
      'gwg-expiry-check': 'Europe/Berlin',
      'invoice-overdue-check': 'Europe/Berlin',
      'tax-deadline-materialize': 'Europe/Berlin',
      'tax-news-fetch': 'Europe/Berlin',
      'reminders-daily': 'Europe/Berlin',
      'magic-link-cleanup': 'UTC',
      'dsgvo-retention': 'UTC',
      'poa-expiry-check': 'Europe/Berlin',
      'backup-run': 'UTC',
      'backup-drill': 'UTC',
      'document-version-mime-backfill': 'UTC',
      'pdf-page-count-backfill': 'UTC',
      'n8n-retention': 'UTC',
      'mail-outbox-retention': 'UTC',
    });
  });

  it('F-17 derives the log labels from the registered repeat options', () => {
    expect(SCHEDULE_LOG_LABELS).toEqual([
      'mailbox-poll @ every 5 min',
      'sanctions-refresh @ 05:15 Berlin daily',
      'audit-anchor @ every 2 sec, per tenant >= 60 sec unless invoice/gwg',
      'evidence-seal @ 02:30 UTC daily',
      'audit-verify-check @ 02:45 UTC daily',
      'audit-rotate @ 03:00 UTC sundays',
      'gwg-expiry-check @ 07:00 Berlin daily',
      'invoice-overdue-check @ 07:15 Berlin daily',
      'tax-deadline-materialize @ 07:30 Berlin daily',
      'tax-news-fetch @ every 2 h, 06:30-20:30 Berlin',
      'reminders-daily @ 07:45 Berlin daily',
      'magic-link-cleanup @ 03:30 UTC daily',
      'dsgvo-retention @ 04:00 UTC daily',
      'poa-expiry-check @ 07:20 Berlin daily',
      'backup-run @ 01:00 UTC daily',
      'backup-drill @ 05:00 UTC 1st of month',
      'health-alert @ every 5 min',
      'update-check @ every 6 h',
      'fido-mds-refresh @ every 20 min',
      'n8n-outbox-reconcile @ every 5 min',
      'n8n-connection-probe @ every 15 min',
      'workflow-n8n-dispatch @ every 1 min',
      'workflow-feedback @ every 1 min',
      'workflow-auto-resume @ every 5 min',
      'storage-orphan-cleanup @ every 6 h',
      'portal-inbox-cleanup @ every 6 h',
      'interne-ablage-umzug @ every 6 h',
      'document-version-mime-backfill @ 03:15 UTC daily',
      'pdf-page-count-backfill @ 04:30 UTC daily',
      'gwg-object-lock-extend @ every 1 h',
      'n8n-retention @ 03:45 UTC daily',
      'mail-outbox-deliver @ every 1 min',
      'login-link-deliver @ every 1 min',
      'upload-abschluss @ every 1 min',
      'mail-outbox-retention @ 04:15 UTC daily',
      'tcms-nachrichten-zustellen @ every 1 min',
      'fibu-abholung @ every 1 min',
      'fibu-stammdaten @ every 15 min',
      'fibu-zeitstempel @ every 15 min',
      'fibu-belege-nachreichen @ every 15 min',
    ]);

    const schedule = (repeat: QueueScheduleDefinition['repeat']): QueueScheduleDefinition => ({
      schedulerId: 'probe',
      repeat,
      expectedMaxGapMs: 1,
    });
    // A changed time zone or pattern changes the label with it.
    expect(
      scheduleLogLabel('probe', schedule({ pattern: '30 2 * * *', tz: 'Europe/Berlin' })),
    ).toBe('probe @ 02:30 Berlin daily');
    expect(scheduleLogLabel('probe', schedule({ pattern: '5 */4 * * 1-5', tz: 'UTC' }))).toBe(
      'probe @ cron "5 */4 * * 1-5" UTC',
    );
  });

  it('S-06 keeps LLM jobs without facts and bounds their history by age and count', () => {
    const riskJob: QueueJobDataByName[typeof JOB_QUEUES.riskAnalyseLlm.name] = {
      tenantId: 'tenant-1',
      analysisId: 'analysis-1',
      sourceHash: 'b'.repeat(64),
    };
    expect(Object.keys(riskJob).sort()).toEqual(['analysisId', 'sourceHash', 'tenantId']);
    expect(RISK_ANALYSE_LLM_JOB_OPTIONS).toEqual({
      attempts: 2,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 100 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 200 },
    });
  });

  it('F-08 nudges mail-outbox-deliver without data and without BullMQ retries', () => {
    const kick: QueueJobDataByName[typeof JOB_QUEUES.mailOutboxDeliver.name] = {};
    expect(kick).toEqual({});
    expect(JOB_QUEUES.mailOutboxDeliver.schedule).toEqual({
      schedulerId: 'mail-outbox-deliver',
      repeat: { every: 60_000 },
      expectedMaxGapMs: 60_000,
    });
    expect(MAIL_OUTBOX_KICK_JOB_OPTIONS).toEqual({
      attempts: 1,
      removeOnComplete: { age: 24 * 60 * 60, count: 100 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 100 },
    });
  });

  // Fachkatalog: FIBU-DIENST-001, FIBU-NACHWEIS-001
  it('FP-G2-N01: Abholung, Stammdaten und Zeitstempel starten nie im selben Moment', () => {
    const viertelstunde = 15 * 60_000;
    const starts = [JOB_QUEUES.fibuAbholung, JOB_QUEUES.fibuStammdaten, JOB_QUEUES.fibuZeitstempel]
      .flatMap(({ schedule }) => {
        const { every, offset }: { every: number; offset?: number } = schedule.repeat;
        return Array.from({ length: viertelstunde / every }, (_, i) => i * every + (offset ?? 0));
      })
      .sort((a, b) => a - b);
    const abstaende = starts.map((s, i) => (starts[i + 1] ?? starts[0]! + viertelstunde) - s);
    expect(Math.min(...abstaende)).toBeGreaterThanOrEqual(15_000);
  });

  // Fachkatalog: FIBU-NACHWEIS-001
  it('fibu-belege: ohne Zeitplan, nur IDs, Hash und Codes, Wiederholung für Ausfälle', () => {
    expect(JOB_QUEUES.fibuBelege).toEqual({ name: 'fibu-belege', schedule: null });
    const health = new Map(QUEUE_HEALTH.map((queue) => [queue.name, queue]));
    expect(health.get('fibu-belege')?.staleAfterMs).toBeNull();
    const job: QueueJobDataByName[typeof JOB_QUEUES.fibuBelege.name] = {
      tenantId: 'tenant-1',
      mandantId: 'mandant-1',
      dokumentId: 'dokument-1',
      versionId: 'version-1',
      sha256: 'c'.repeat(64),
      zweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: 'kontakt-1',
    };
    // S-06: weder Dateiname noch MIME-Typ noch Titel in Redis.
    expect(Object.keys(job).sort()).toEqual([
      'dokumentId',
      'mandantId',
      'sha256',
      'tenantId',
      'versionId',
      'vonArt',
      'vonId',
      'zweck',
    ]);
    expect(FIBU_BELEG_JOB_OPTIONS).toEqual({
      attempts: 8,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
    });
    // Dieselbe Job-ID in Web-App und Worker (FP-A9-10); BullMQ verbietet ':'.
    expect(fibuBelegJobId(job.versionId, job.zweck)).toBe('fibu-beleg-version-1-TAXONE_EINGANG');
  });

  it('D2: Web-App und Worker bilden den Auftrag gleich aus der Bindung, ohne Urheber gar nicht', () => {
    const bindung = {
      id: 'bindung-1',
      tenantId: 'tenant-1',
      clientId: 'mandant-1',
      documentId: 'dokument-1',
      documentVersionId: 'version-1',
      sha256: new Uint8Array([0, 10, 255]),
      fibuBelegZweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: 'kontakt-1',
    };
    expect(fibuBelegAuftrag(bindung)).toEqual({
      tenantId: 'tenant-1',
      mandantId: 'mandant-1',
      dokumentId: 'dokument-1',
      versionId: 'version-1',
      sha256: '000aff',
      zweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: 'kontakt-1',
    });
    expect(fibuBelegAuftrag({ ...bindung, vonArt: null, vonId: null })).toBeNull();
  });

  it('FP-A9-10: fibu-belege-nachreichen läuft alle 15 Minuten, ohne Wiederholung durch BullMQ', () => {
    const { schedule } = JOB_QUEUES.fibuBelegeNachreichen;
    expect(schedule.repeat.every).toBe(15 * 60_000);
    expect('jobOptions' in schedule).toBe(false);
  });

  it('S-06 keeps reminder-done jobs to ids and bounds their history by age and count', () => {
    const doneJob: QueueJobDataByName[typeof JOB_QUEUES.reminderDoneNotify.name] = {
      tenantId: 'tenant-1',
      reminderId: 'reminder-1',
      staffId: 'staff-1',
    };
    expect(Object.keys(doneJob).sort()).toEqual(['reminderId', 'staffId', 'tenantId']);
    expect(REMINDER_DONE_NOTIFY_JOB_OPTIONS).toEqual({
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 100 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 200 },
    });
  });
});
