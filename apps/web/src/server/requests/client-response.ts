// =============================================================================
// Antwort des Mandanten auf eine Anforderung (REQ-LIFECYCLE-001).
//
// Portalantwort, eingehende Mail und Formularabgabe teilen sich den
// Statuswechsel und den Hinweis an die Kanzlei.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import {
  BETREUENDE_ROLLEN,
  resolveClientEventRecipientsTx,
} from '@/server/notifications/client-recipients';
import { notifyMany } from '@/server/notifications/service';
import { readModulesTx } from '@/server/settings/modules';

export type ClientResponseOutcome =
  /** Die Antwort erledigt den Teil des Mandanten: RESPONDED. */
  | 'ANSWERED'
  /** Das verknüpfte Formular fehlt noch: Die Anforderung bleibt offen. */
  | 'WAITING_FOR_FORM'
  /** Die Anforderung nimmt keine Antwort mehr an. */
  | 'CLOSED';

/**
 * Übernimmt den Statuswechsel zu einer Antwort des Mandanten. Muss vor dem
 * Insert der Antwort laufen: Die Zeilensperre hält Kanzlei-Abschluss,
 * Formularabgabe und einen zweiten Antwortkanal bis zum Commit auf.
 *
 * Eine Nachricht ersetzt das verknüpfte Formular nicht. Solange es nicht
 * abgegeben ist, sperrt RESPONDED es für das Portal; die Anforderung bleibt
 * deshalb offen, bis `submitSubmissionAction` sie beantwortet. Ist das Modul
 * Formulare abgeschaltet, lässt es sich nicht abgeben; dann zählt die Nachricht.
 */
export async function acceptClientResponseTx(
  tx: TxClient,
  input: { tenantId: string; clientId: string; requestId: string },
): Promise<ClientResponseOutcome> {
  const { tenantId, clientId, requestId } = input;
  const open = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
      FROM "request"
     WHERE id = ${requestId}::uuid
       AND tenant_id = ${tenantId}::uuid
       AND client_id = ${clientId}::uuid
       AND status IN ('OPEN', 'IN_PROGRESS')
     FOR UPDATE
  `;
  if (open.length === 0) return 'CLOSED';

  const missingForm = await tx.formSubmission.findFirst({
    where: {
      tenantId,
      clientId,
      status: { in: ['PENDING', 'DRAFT'] },
      OR: [{ requestId }, { requests: { some: { id: requestId } } }],
    },
    select: { id: true },
  });
  if (missingForm && (await readModulesTx(tx, tenantId)).forms) return 'WAITING_FOR_FORM';

  const responded = await tx.request.updateMany({
    where: { id: requestId, tenantId, clientId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
    data: { status: 'RESPONDED' },
  });
  return responded.count === 1 ? 'ANSWERED' : 'CLOSED';
}

/** Meldet der Kanzlei, dass der Mandant zu einer Anforderung etwas eingereicht hat. */
export async function notifyClientResponseTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    requestId: string;
    /** Steht im Hinweis hinter dem Titel der Anforderung. */
    event: string;
    body: string;
    /**
     * Abgegebenes Formular. Der Hinweis hängt dann daran (response-hints.ts): An
     * der Anforderung verdrängte ihn eine noch ungelesene Rückfrage.
     */
    formSubmissionId?: string;
  },
): Promise<void> {
  const { tenantId, clientId, requestId, event, body, formSubmissionId } = input;
  const request = await tx.request.findFirstOrThrow({
    where: { id: requestId, tenantId, clientId },
    select: {
      title: true,
      createdByStaff: true,
      taxDeadlineId: true,
      linkedGwgIdDocumentId: true,
    },
  });
  // Automatisch erzeugte Anforderungen tragen als Anlegende nur irgendeine Person
  // der Leitung. Dort sind die Zuständigen die richtigen Empfänger.
  const automatic = request.taxDeadlineId !== null || request.linkedGwgIdDocumentId !== null;
  const recipients = await resolveClientEventRecipientsTx(tx, {
    tenantId,
    clientId,
    preferredStaffId: automatic ? null : request.createdByStaff,
    roles: BETREUENDE_ROLLEN,
  });
  await notifyMany(tx, recipients, {
    tenantId,
    kind: 'REQUEST_RESPONDED',
    title: `${request.title} — ${event}`,
    body: body.slice(0, 200) + (body.length > 200 ? '…' : ''),
    href: `/staff/requests/${requestId}`,
    resourceType: formSubmissionId ? 'form_submission' : 'request',
    resourceId: formSubmissionId ?? requestId,
  });
}
