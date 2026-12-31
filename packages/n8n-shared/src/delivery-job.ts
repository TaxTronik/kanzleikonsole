// BullMQ-Jobs der n8n-deliver-Queue, gemeinsam für Kanzlei, Portal und Worker. Ohne
// Umgebung und ohne Datenbank: Das Portal kennt weder Ziele noch Geheimnisse von n8n.

import type { N8nDeliverJob } from '@taxtronik/config/job-queues';

export const N8N_DELIVER_JOB_NAME = 'deliver';

export const DELIVERY_JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: 'exponential' as const, delay: 60_000 },
  removeOnComplete: { age: 24 * 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/**
 * Reconcile läuft alle fünf Minuten. Liegt unter der ursprünglichen Kennung
 * schon ein beendeter Job (abgelaufener PROCESSING-Lease oder PENDING ohne
 * lebenden Job), gilt ein zeitgebundener Job-Key: Neben dem beendeten Job nähme
 * BullMQ sonst nichts an. Er dedupliziert parallele Reconcile-Läufe desselben
 * Fensters. Wartende PENDING-Jobs behalten ihren Backoff.
 */
export const N8N_RECONCILE_JOB_BUCKET_MS = 5 * 60_000;

export type N8nDeliveryJobVariant =
  /** Erstplanung und Reconcile alter PENDING-Deliveries: `delivery-<id>` (dedupliziert). */
  | { kind: 'initial' }
  /** Admin-Retry: eigener Key je Klick, damit der alte failed-Tombstone nicht blockiert. */
  | { kind: 'manual-retry'; nonce: string }
  /** Reconcile neben einem beendeten Job: Key je Fünf-Minuten-Fenster. */
  | { kind: 'recovery'; now: Date };

export interface N8nDeliverQueueJob {
  name: typeof N8N_DELIVER_JOB_NAME;
  data: N8nDeliverJob;
  opts: typeof DELIVERY_JOB_OPTIONS & { jobId: string };
}

export function n8nDeliveryJobId(
  deliveryId: string,
  variant: N8nDeliveryJobVariant = { kind: 'initial' },
): string {
  switch (variant.kind) {
    case 'initial':
      return `delivery-${deliveryId}`;
    case 'manual-retry':
      return `manual-retry-${deliveryId}-${variant.nonce}`;
    case 'recovery':
      return recoveryJobId(n8nDeliveryJobId(deliveryId), variant.now);
  }
}

function recoveryJobId(jobId: string, now: Date): string {
  return `recovery-${jobId}-${Math.floor(now.getTime() / N8N_RECONCILE_JOB_BUCKET_MS)}`;
}

/** Job einer Delivery — Name, Daten und Optionen für `queue.add(name, data, opts)`. */
export function n8nDeliveryJob(
  deliveryId: string,
  variant: N8nDeliveryJobVariant = { kind: 'initial' },
): N8nDeliverQueueJob {
  return {
    name: N8N_DELIVER_JOB_NAME,
    data: { deliveryId },
    opts: { ...DELIVERY_JOB_OPTIONS, jobId: n8nDeliveryJobId(deliveryId, variant) },
  };
}

/**
 * Job eines Ereignisses ohne Zustellungen (`{ outboxId }`): Der Worker plant sie, siehe
 * planStoredN8nOutboxTx. So meldet das Portal, das die Routen der Kanzlei nicht lesen darf.
 */
export function n8nOutboxJob(
  outboxId: string,
  variant: Extract<N8nDeliveryJobVariant, { kind: 'initial' | 'recovery' }> = { kind: 'initial' },
): N8nDeliverQueueJob {
  const jobId = `outbox-${outboxId}`;
  return {
    name: N8N_DELIVER_JOB_NAME,
    data: { outboxId },
    opts: {
      ...DELIVERY_JOB_OPTIONS,
      jobId: variant.kind === 'recovery' ? recoveryJobId(jobId, variant.now) : jobId,
    },
  };
}
