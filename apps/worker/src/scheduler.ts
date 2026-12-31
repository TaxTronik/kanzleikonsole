// =============================================================================
// Repeat-Scheduler. Namen, Zeitpläne und Retry-Policies liegen in
// @taxtronik/config/job-queues, damit Worker, Logs und Ops-UI nicht driften.
//
// R-13: Für jeden JOB_QUEUES-Eintrag mit `schedule` wird genau ein Scheduler
// registriert — keine Einzelaufrufe mehr pro Queue.
//
// Idempotent: doppelte Ausführungen pro Tag sind no-ops (notify dedupliziert,
// evidence-seal skippt bereits versiegelte Tage).
//
// Zeitpläne mit `offset` (FP-G2-N01): BullMQ behält beim Aktualisieren den
// Startmoment der ersten Registrierung und übernimmt nur den Wert von `offset`.
// Weicht der gespeicherte Versatz ab (Bestand aus einer früheren Version), wird
// der Scheduler deshalb entfernt und neu angelegt.
// =============================================================================

import type { Queue } from 'bullmq';
import {
  JOB_QUEUES,
  JOB_QUEUE_KEYS,
  SCHEDULE_LOG_LABELS,
  type QueueScheduleDefinition,
} from '@taxtronik/config/job-queues';
import { queues } from './queues';
import { log } from './logger';

/** Entfernt einen Scheduler, dessen gespeicherter Versatz nicht dem Zeitplan entspricht. */
async function verwirfAbweichendenVersatz(
  queue: Queue,
  { schedulerId, repeat }: QueueScheduleDefinition,
): Promise<void> {
  if (!('offset' in repeat)) return;
  const vorhanden = await queue.getJobScheduler(schedulerId);
  if (!vorhanden || vorhanden.offset === repeat.offset) return;
  await queue.removeJobScheduler(schedulerId);
}

export async function setupSchedules(): Promise<void> {
  for (const key of JOB_QUEUE_KEYS) {
    const { name } = JOB_QUEUES[key];
    const schedule: QueueScheduleDefinition | null = JOB_QUEUES[key].schedule;
    if (schedule == null) continue;
    // Repeat-Templates tragen keine Nutzdaten ({}); die typisierte Queue des
    // Schlüssels wird dafür auf die gemeinsame Basis reduziert.
    const queue: Queue = queues[key];
    await verwirfAbweichendenVersatz(queue, schedule);
    await queue.upsertJobScheduler(schedule.schedulerId, schedule.repeat, {
      name,
      data: {},
      ...(schedule.jobOptions ? { opts: schedule.jobOptions } : {}),
    });
  }
  // Der Umzug läuft zusätzlich bei jedem Start: Eine eingespielte Sicherung kann interne Dateien
  // dort nennen, wo keine mehr liegen, und der Zeitplan in Redis weiß davon nichts.
  const { name, schedule } = JOB_QUEUES.interneAblageUmzug;
  await queues.interneAblageUmzug.add(
    name,
    {},
    { ...schedule.jobOptions, deduplication: { id: 'start' } },
  );

  log.info({ schedules: SCHEDULE_LOG_LABELS }, 'scheduler: registered');
}
