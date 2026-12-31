// =============================================================================
// n8n-Ereignis eines Workflow-Schritts: dauerhaft vormerken, nach dem Commit an
// die Outbox übergeben, Ausgang verbuchen (WORKFLOW-LIFECYCLE-001).
//
// Anforderung, Formular, E-Mail und n8n-Webhook lösen ihr Ereignis beim Anstoßen
// aus (execute-step.ts), Aufgabe und Dokument-Upload beim Abhaken: Für sie gibt
// es kein Anstoßen. Scheitert die Übergabe technisch, holt sie der Worker nach
// (workflow-n8n-dispatch); gesendet wird je Schritt höchstens einmal.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import { emitN8nEvent, type N8nEventName } from '@/server/n8n/emit';
import type { N8nEnqueueResult } from '@/server/n8n/outbox';
import { log } from '@/server/logger';

export interface N8nDispatchJob {
  dispatchId: string;
  actorStaffId: string;
  event: N8nEventName;
  payload: Record<string, unknown>;
}

/** Merkt das Ereignis des Schritts vor bzw. öffnet einen Handoff ohne Zustellung wieder. */
export async function prepareN8nDispatchTx(
  tx: TxClient,
  opts: {
    tenantId: string;
    staffId: string;
    itemId: string;
    clientId: string;
    kind: string;
    title: string;
    n8nEvent: string | null;
    config: Record<string, unknown>;
    createdRequestId?: string | undefined;
    createdSubmissionId?: string | undefined;
  },
): Promise<N8nDispatchJob | null> {
  const { tenantId, staffId, itemId, clientId, kind, title, n8nEvent, config } = opts;
  if (!n8nEvent) return null;

  // M-N6: der beim N8N_TRIGGER validierte `payload` (step-config) wird
  // tatsächlich mitgegeben.
  const customPayload =
    kind === 'N8N_TRIGGER' && config['payload'] && typeof config['payload'] === 'object'
      ? (config['payload'] as Record<string, unknown>)
      : undefined;
  const existing = await tx.workflowN8nDispatch.findUnique({
    where: { itemId },
    select: { id: true, actorStaffId: true, event: true, payload: true },
  });
  if (existing) {
    // Bewusst erneut angestoßen: Ein ohne Zustellung verbuchter Handoff (nicht
    // abonniert, Route inaktiv, Schritt ohne Ausführung erledigt) wird wieder
    // offen und gehört der Person, die jetzt anstößt. Ein noch offener bleibt der
    // Auftrag der ersten Person, auch wenn ihn ein zweiter Klick beschleunigt.
    const reopened = await tx.workflowN8nDispatch.updateMany({
      where: { id: existing.id, enqueuedAt: null, settledAt: { not: null } },
      data: { actorStaffId: staffId, settledStatus: null, settledAt: null },
    });
    if (reopened.count === 1) existing.actorStaffId = staffId;
  }
  const dispatch =
    existing ??
    (await tx.workflowN8nDispatch.create({
      data: {
        itemId,
        tenantId,
        actorStaffId: staffId,
        event: `workflow.step.${n8nEvent}`,
        payload: {
          tenantId,
          itemId,
          clientId,
          kind,
          title,
          ...(opts.createdRequestId ? { createdRequestId: opts.createdRequestId } : {}),
          ...(opts.createdSubmissionId ? { createdSubmissionId: opts.createdSubmissionId } : {}),
          ...(customPayload ? { custom: customPayload } : {}),
        } as Prisma.InputJsonObject,
      },
      select: { id: true, actorStaffId: true, event: true, payload: true },
    }));
  return {
    dispatchId: dispatch.id,
    actorStaffId: dispatch.actorStaffId,
    event: dispatch.event as N8nEventName,
    payload: dispatch.payload as Record<string, unknown>,
  };
}

/** Liegt das Ereignis bei einer zustellbaren Route? Sonst bleibt der Handoff offen. */
export function n8nHandedOff(emitted: Pick<N8nEnqueueResult, 'status'>): boolean {
  return emitted.status === 'PENDING' || emitted.status === 'DUPLICATE';
}

/**
 * Übergibt das Ereignis an die Outbox; erst nach dem Commit der Vormerkung
 * aufrufen. Beide Aufrufer handeln für eine Person: Ein früherer Versuch ohne
 * Versand wird deshalb mit den heutigen Routen neu geplant.
 */
export async function emitN8nDispatch(
  job: N8nDispatchJob,
  tenantId: string,
): Promise<N8nEnqueueResult> {
  return await emitN8nEvent(job.event, job.payload, {
    tenantId,
    dedupeKey: `workflow-dispatch:${job.dispatchId}`,
    replanUnsent: true,
  });
}

/**
 * Verbucht den Ausgang am offenen Handoff; false, wenn der Worker schneller war.
 * Die Aufrufer verbuchen als Systemprozess wie der Worker: Über den Zugriff der Person
 * entschied die Vormerkung, und ein seither entzogener ließe sonst eine schon
 * übergebene Zeile offen.
 */
export async function recordN8nHandoffTx(
  tx: TxClient,
  job: N8nDispatchJob,
  tenantId: string,
  emitted: N8nEnqueueResult,
): Promise<boolean> {
  const recorded = await tx.workflowN8nDispatch.updateMany({
    where: { id: job.dispatchId, tenantId, enqueuedAt: null },
    data: n8nHandedOff(emitted)
      ? {
          claimedAt: null,
          enqueuedAt: new Date(),
          outboxId: emitted.eventId,
          attemptCount: { increment: 1 },
          lastError: null,
          // Der Worker kann einen früheren Ausgang inzwischen verbucht haben.
          nextAttemptAt: null,
          settledStatus: null,
          settledAt: null,
        }
      : {
          claimedAt: null,
          attemptCount: { increment: 1 },
          lastError: (emitted.error ?? emitted.status).slice(0, 2000),
        },
  });
  return recorded.count === 1;
}

/**
 * Übergabe samt Verbuchung für Schritte, deren Abschluss nicht am Ausgang
 * hängt. Scheitert die Verbuchung, bestätigt sie der Worker über denselben
 * Dedupe-Schlüssel; der Aufrufer hat seine Änderung bereits gespeichert.
 */
export async function handOffN8nDispatch(tenantId: string, job: N8nDispatchJob): Promise<void> {
  const emitted = await emitN8nDispatch(job, tenantId);
  try {
    await withSystemContext(tenantId, (tx) => recordN8nHandoffTx(tx, job, tenantId, emitted));
  } catch (error) {
    log.warn(
      { component: 'workflow-n8n-dispatch', dispatchId: job.dispatchId, err: String(error) },
      'n8n-Übergabe nicht verbucht, der Worker holt sie nach',
    );
  }
}
