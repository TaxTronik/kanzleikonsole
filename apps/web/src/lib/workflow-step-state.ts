// =============================================================================
// Ausführungsstand eines Workflow-Schritts (WORKFLOW-LIFECYCLE-001).
//
// Eine Quelle für die Server-Grenze (Abhaken, Ohne Ausführung erledigen) und
// die Ansichten (Workflow, Arbeitskorb, „Mein Tag“): Ein Schritt mit
// Außenwirkung lässt sich erst abhaken, wenn er ausgeführt wurde. Ohne Zod und
// ohne Server-Importe, damit Client-Komponenten das Modul nutzen können.
// =============================================================================

import type { Prisma } from '@prisma/client';

/**
 * Solange gilt ein beanspruchter Versand oder n8n-Handoff als laufend; danach
 * ist er durch einen Absturz verwaist und darf neu beansprucht werden.
 */
export const STEP_CLAIM_STALE_MS = 30 * 60 * 1000;
/** Claim-Frist des Worker-Jobs workflow-n8n-dispatch. */
const N8N_WORKER_CLAIM_STALE_MS = 5 * 60 * 1000;

/**
 * NOT_EXECUTED: nicht angestoßen oder belegt gescheitert.
 * RUNNING: Versand oder Handoff läuft.
 * UNCERTAIN: Versand mit unklarem Ausgang (MAIL-OUTBOX-001).
 * EXECUTED: Wirkung eingetreten; Abschluss von Hand zulässig.
 */
export type WorkflowStepState = 'NOT_EXECUTED' | 'RUNNING' | 'UNCERTAIN' | 'EXECUTED';

/** Felder, aus denen sich der Stand ergibt. */
export const WORKFLOW_STEP_STATE_SELECT = {
  kind: true,
  startedAt: true,
  documents: { where: { deletedAt: null }, select: { id: true }, take: 1 },
  emailRecipients: { select: { claimedAt: true, sentAt: true } },
  n8nDispatch: { select: { claimedAt: true, enqueuedAt: true } },
} satisfies Prisma.WorkflowItemSelect;

export interface WorkflowStepStateInput {
  kind: string;
  startedAt: Date | null;
  documents: readonly unknown[];
  emailRecipients: ReadonlyArray<{ claimedAt: Date | null; sentAt: Date | null }>;
  n8nDispatch: { claimedAt: Date | null; enqueuedAt: Date | null } | null;
}

function innerhalb(zeitpunkt: Date | null, fristMs: number, now: Date): boolean {
  return zeitpunkt !== null && zeitpunkt.getTime() > now.getTime() - fristMs;
}

function emailState(item: WorkflowStepStateInput, now: Date): WorkflowStepState {
  const offen = item.emailRecipients.filter((recipient) => recipient.sentAt === null);
  if (item.emailRecipients.length > 0 && offen.length === 0) return 'EXECUTED';
  if (innerhalb(item.startedAt, STEP_CLAIM_STALE_MS, now)) return 'RUNNING';
  // Vor den dauerhaften Empfängerreihen versendete Schritte haben keine.
  if (item.startedAt && item.emailRecipients.length === 0) return 'EXECUTED';
  return offen.some((recipient) => recipient.claimedAt !== null) ? 'UNCERTAIN' : 'NOT_EXECUTED';
}

function n8nState(item: WorkflowStepStateInput, now: Date): WorkflowStepState {
  const dispatch = item.n8nDispatch;
  if (dispatch?.enqueuedAt) return 'EXECUTED';
  const laeuft =
    innerhalb(item.startedAt, STEP_CLAIM_STALE_MS, now) ||
    innerhalb(dispatch?.claimedAt ?? null, N8N_WORKER_CLAIM_STALE_MS, now);
  if (laeuft) return 'RUNNING';
  // Vor den dauerhaften Handoffs ausgeführte Schritte haben keinen Dispatch.
  return item.startedAt && !dispatch ? 'EXECUTED' : 'NOT_EXECUTED';
}

export function workflowStepState(
  item: WorkflowStepStateInput,
  now: Date = new Date(),
): WorkflowStepState {
  switch (item.kind) {
    case 'DOCUMENT_UPLOAD':
      return item.documents.length > 0 ? 'EXECUTED' : 'NOT_EXECUTED';
    case 'CLIENT_EMAIL':
      return emailState(item, now);
    case 'N8N_TRIGGER':
      return n8nState(item, now);
    default:
      return item.startedAt ? 'EXECUTED' : 'NOT_EXECUTED';
  }
}

/** Eine manuelle Aufgabe ist selbst die Ausführung; alles andere braucht sie vorher. */
export function stepCompletable(kind: string, state: WorkflowStepState): boolean {
  return kind === 'TASK' || state === 'EXECUTED';
}

/**
 * Aufgabe und Dokument kennen kein Anstoßen: Ihr n8n-Ereignis geht mit dem
 * Abhaken hinaus, das aller anderen Schrittarten beim Anstoßen.
 */
export function firesN8nEventOnCompletion(kind: string): boolean {
  return kind === 'TASK' || kind === 'DOCUMENT_UPLOAD';
}

/** Wann das n8n-Ereignis einer Schrittart hinausgeht, für die Schritteditoren. */
export function n8nEventTiming(kind: string): string {
  return firesN8nEventOnCompletion(kind)
    ? 'Gesendet wird beim Abhaken, höchstens einmal je Schritt.'
    : 'Gesendet wird beim Anstoßen, höchstens einmal je Schritt.';
}
