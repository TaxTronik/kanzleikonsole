import { createHash } from 'node:crypto';
import type { TxClient } from '@taxtronik/db';
import { prismaBytes } from '@/server/db/prisma-bytes';
import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import { assertActivePortalInboxIdentityTx } from './access';
import {
  INBOX_MAX_ATTACHMENTS,
  INBOX_MAX_OPEN_BATCHES,
  INBOX_MAX_TOTAL_BYTES,
  type InboxTopic,
} from './constants';
import { advancePortalInboxReadTx } from './read-state';

// Fachkatalog: PORTAL-INBOX-SUBMISSION-001 (Entwurf),
// ACCESS-NOTIFICATION-RECIPIENT-001, AUDIT-HASH-CHAIN-001,
// REQ-LIFECYCLE-001. Diese Domäne verändert bewusst keinen Request.

export interface PortalInboxActor {
  tenantId: string;
  clientId: string;
  contactId: string;
}

interface ConsumableAttachment {
  id: string;
  sha256: Uint8Array;
  sizeBytes: bigint;
  mimeType: string;
  originalName: string;
  position: number;
}

function manifestHash(attachments: readonly ConsumableAttachment[]): Buffer {
  // Exakt dieselbe kanonische Darstellung wie der DB-Consume-Trigger.
  // Der Name ist Teil des unveraenderlichen Manifests, erscheint aber nie in
  // Audit, Notification, E-Mail oder normalen Logs.
  const canonical = attachments
    .map(
      (item) =>
        `${item.position}:${Buffer.from(item.sha256).toString('hex')}:${item.sizeBytes.toString()}:` +
        `${Buffer.from(item.mimeType, 'utf8').toString('base64')}:` +
        Buffer.from(item.originalName, 'utf8').toString('base64'),
    )
    .join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest();
}

/** Verworfen, ersetzt oder abgelaufen. Die Portalseite überträgt bei CONFLICT neu. */
function batchUnavailable(): ActionError {
  return new ActionError(
    'Der Upload ist abgelaufen oder wurde ersetzt. Beim erneuten Senden werden die Dateien neu übertragen.',
    'CONFLICT',
  );
}

async function consumeUploadBatchTx(
  tx: TxClient,
  actor: PortalInboxActor,
  input: {
    batchId?: string | null;
    purpose: 'NEW_THREAD' | 'REPLY';
    targetThreadId?: string | null;
    messageId: string;
  },
): Promise<number> {
  if (!input.batchId) return 0;

  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
      FROM public.portal_inbox_upload_batch
     WHERE "id" = ${input.batchId}::uuid
       AND "tenant_id" = ${actor.tenantId}::uuid
       AND "client_id" = ${actor.clientId}::uuid
       AND "created_by_contact_id" = ${actor.contactId}::uuid
     FOR UPDATE
  `;
  if (!locked[0]) throw batchUnavailable();

  const batch = await tx.portalInboxUploadBatch.findFirst({
    where: {
      id: input.batchId,
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      createdByContactId: actor.contactId,
      purpose: input.purpose,
      targetThreadId: input.targetThreadId ?? null,
      status: 'OPEN',
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      attachments: {
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          sha256: true,
          sizeBytes: true,
          mimeType: true,
          originalName: true,
          position: true,
          scanStatus: true,
        },
      },
    },
  });
  if (!batch) throw batchUnavailable();
  if (batch.attachments.length > INBOX_MAX_ATTACHMENTS) {
    throw new ActionError('Der Uploadentwurf überschreitet die Dateigrenze.');
  }
  const total = batch.attachments.reduce((sum, item) => sum + item.sizeBytes, 0n);
  if (total > BigInt(INBOX_MAX_TOTAL_BYTES)) {
    throw new ActionError('Der Uploadentwurf überschreitet die Gesamtgröße.');
  }
  // Die Nachricht geht auch während der Virenprüfung ab; bis zum Ergebnis ist die Datei gesperrt.
  const blocked = batch.attachments.find((item) => item.scanStatus === 'BLOCKED');
  if (blocked) {
    throw new ActionError(
      `„${blocked.originalName}“ hat die Virenprüfung nicht bestanden. Bitte wählen Sie die Dateien ohne sie neu aus.`,
      'CONFLICT',
    );
  }

  const bound = await tx.portalInboxAttachment.updateMany({
    where: { id: { in: batch.attachments.map(({ id }) => id) }, messageId: null },
    data: { messageId: input.messageId },
  });
  if (bound.count !== batch.attachments.length) {
    throw new ActionError('Der Uploadentwurf wurde gleichzeitig geändert.');
  }

  await tx.portalInboxUploadBatch.update({
    where: { id: batch.id },
    data: {
      status: 'CONSUMED',
      consumedAt: new Date(),
      manifestSha256: prismaBytes(manifestHash(batch.attachments)),
    },
    select: { id: true },
  });
  return batch.attachments.length;
}

async function notifyStaffAboutClientMessageTx(
  tx: TxClient,
  actor: PortalInboxActor,
  threadId: string,
): Promise<void> {
  // Zugewiesene Person, sonst berechtigte Hauptbearbeiter, sonst die Leitung. Der Kontakt
  // erfährt nur die Kennung (ACCESS-NOTIFICATION-RECIPIENT-001).
  const recipients = await tx.$queryRaw<Array<{ staffId: string }>>`
    SELECT staff_id::text AS "staffId" FROM app.portal_inbox_recipients(${threadId}::uuid)`;
  for (const { staffId } of recipients) {
    // Dedizierter write-only DB-Pfad: Der Portal-Akteur kann weder Titel,
    // Body noch Link beeinflussen und erhaelt keine Notification-Daten zurueck.
    await tx.$queryRaw`
      SELECT app.notify_portal_inbox_activity(
        ${actor.tenantId}::uuid,
        ${threadId}::uuid,
        ${staffId}::uuid
      )
    `;
  }
}

async function findIdempotentClientMessageTx(
  tx: TxClient,
  actor: PortalInboxActor,
  clientMutationId: string,
) {
  const message = await tx.portalInboxMessage.findFirst({
    where: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      authorType: 'CLIENT_CONTACT',
      authorId: actor.contactId,
      clientMutationId,
    },
    select: {
      id: true,
      body: true,
      threadId: true,
      thread: { select: { subject: true, topic: true } },
    },
  });
  if (!message) return null;
  const binding = await tx.auditLog.findFirst({
    where: {
      tenantId: actor.tenantId,
      action: 'portal_inbox.submission_bound',
      resourceType: 'portal_inbox_message',
      resourceId: message.id,
    },
    orderBy: { id: 'desc' },
    select: { after: true },
  });
  const after = binding?.after;
  const storedBatchId =
    after !== null && typeof after === 'object' && !Array.isArray(after)
      ? (after as Record<string, unknown>)['batchId']
      : undefined;
  return {
    ...message,
    submissionBatchId:
      storedBatchId === null || typeof storedBatchId === 'string' ? storedBatchId : undefined,
  };
}

function idempotentBatchMatches(
  storedBatchId: string | null | undefined,
  batchId: string | null | undefined,
): boolean {
  if (storedBatchId === undefined) return false;
  return storedBatchId === (batchId ?? null);
}

async function recordSubmissionBindingTx(
  tx: TxClient,
  actor: PortalInboxActor,
  messageId: string,
  batchId: string | null | undefined,
  attachmentCount: number,
): Promise<void> {
  await evidenceService.record(tx, {
    tenantId: actor.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: actor.contactId,
    action: 'portal_inbox.submission_bound',
    resourceType: 'portal_inbox_message',
    resourceId: messageId,
    // Nur pseudonyme technische Bindung; keine Namen, Inhalte oder Hashes.
    after: { batchId: batchId ?? null, attachmentCount },
  });
}

/**
 * Führt Schreibvorgänge desselben Kontakts nacheinander aus. Bei einem parallelen Doppelklick
 * liefert der zweite Aufruf so den gespeicherten Erfolg, statt am eindeutigen Schlüssel zu
 * scheitern; ebenso zählt er die offenen Uploads richtig. Freie Sperren (pg_advisory_*) hat der
 * Portalprozess nicht: Mit ihnen hielte er die Prüfkette der Kanzlei an.
 */
async function lockContactTx(tx: TxClient, actor: PortalInboxActor): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM public.client_contact WHERE id = ${actor.contactId}::uuid FOR NO KEY UPDATE
  `;
}

/**
 * Macht bei erreichtem Limit Platz für den neuen Entwurf. Nach dem Neuladen
 * kennt die Seite ihren Entwurf nicht mehr; drei verlassene sperrten Anlagen
 * sonst bis zum Ablauf. Verworfen wird der älteste.
 */
async function discardAbandonedBatchTx(tx: TxClient, actor: PortalInboxActor): Promise<void> {
  const open = await tx.portalInboxUploadBatch.findMany({
    where: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      createdByContactId: actor.contactId,
      status: 'OPEN',
      expiresAt: { gt: new Date() },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (open.length < INBOX_MAX_OPEN_BATCHES) return;
  await discardPortalInboxUploadBatchTx(tx, actor, open[0]!.id);
}

export async function createPortalInboxUploadBatchTx(
  tx: TxClient,
  actor: PortalInboxActor,
  input: { purpose: 'NEW_THREAD' | 'REPLY'; targetThreadId?: string | null },
) {
  await assertActivePortalInboxIdentityTx(tx, { ...actor, requireUpload: true });
  await lockContactTx(tx, actor);
  await discardAbandonedBatchTx(tx, actor);

  const targetThreadId = input.targetThreadId ?? null;
  if (input.purpose === 'NEW_THREAD' && targetThreadId) {
    throw new ActionError('Für ein neues Anliegen ist kein Zielverlauf zulässig.');
  }
  if (input.purpose === 'REPLY') {
    if (!targetThreadId) throw new ActionError('Zielverlauf fehlt.');
    const thread = await tx.portalInboxThread.findFirst({
      where: {
        id: targetThreadId,
        tenantId: actor.tenantId,
        clientId: actor.clientId,
        status: 'OPEN',
      },
      select: { id: true },
    });
    if (!thread) throw new ActionError('Der Verlauf ist nicht beschreibbar.');
  }

  const batch = await tx.portalInboxUploadBatch.create({
    data: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      createdByContactId: actor.contactId,
      purpose: input.purpose,
      targetThreadId,
      // Die Frist (24 h) setzt die Datenbank ab Transaktionsbeginn. Eine in der
      // App berechnete läge immer etwas später und scheiterte am Trigger.
    },
    select: { id: true },
  });
  await evidenceService.record(tx, {
    tenantId: actor.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: actor.contactId,
    action: 'portal_inbox.upload_batch_created',
    resourceType: 'portal_inbox_upload_batch',
    resourceId: batch.id,
    after: { purpose: input.purpose, targetThreadId },
  });
  return tx.portalInboxUploadBatch.findUniqueOrThrow({
    where: { id: batch.id },
    select: { id: true, expiresAt: true },
  });
}

export async function discardPortalInboxUploadBatchTx(
  tx: TxClient,
  actor: PortalInboxActor,
  batchId: string,
): Promise<void> {
  await assertActivePortalInboxIdentityTx(tx, { ...actor, requireUpload: true });
  // Unter RLS liefert FOR UPDATE nur Zeilen, die der Kontakt noch ändern darf,
  // hier also nur offene Entwürfe. Kein Treffer heißt deshalb „nicht mehr offen
  // oder nicht vorhanden“; was davon gilt, entscheidet erst das Lesen danach.
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
      FROM public.portal_inbox_upload_batch
     WHERE "id" = ${batchId}::uuid
       AND "tenant_id" = ${actor.tenantId}::uuid
       AND "client_id" = ${actor.clientId}::uuid
       AND "created_by_contact_id" = ${actor.contactId}::uuid
     FOR UPDATE
  `;
  const batch = await tx.portalInboxUploadBatch.findFirst({
    where: {
      id: batchId,
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      createdByContactId: actor.contactId,
    },
    select: {
      status: true,
      attachments: { select: { id: true } },
    },
  });
  if (!batch) throw new ActionError('Uploadentwurf nicht verfügbar.');
  // Schon verworfen (Wiederholung) oder abgelaufen: Es bleibt nichts zu tun.
  if (batch.status === 'DISCARDED' || batch.status === 'EXPIRED') {
    return;
  }
  if (batch.status !== 'OPEN' || !locked[0]) {
    throw new ActionError('Der Uploadentwurf wurde bereits verwendet.');
  }

  await tx.portalInboxUploadBatch.update({
    where: { id: batchId },
    data: { status: 'DISCARDED', discardedAt: new Date() },
    select: { id: true },
  });
  // Die Dateien verworfener Entwürfe löscht der Worker (portal-inbox-cleanup).
  await evidenceService.record(tx, {
    tenantId: actor.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: actor.contactId,
    action: 'portal_inbox.upload_batch_discarded',
    resourceType: 'portal_inbox_upload_batch',
    resourceId: batchId,
    after: { attachmentCount: batch.attachments.length },
  });
}

export async function createPortalInboxThreadTx(
  tx: TxClient,
  actor: PortalInboxActor,
  input: {
    subject: string;
    topic: InboxTopic;
    body: string;
    clientMutationId: string;
    batchId?: string | null;
    /**
     * ID des neuen Threads, wenn sie vorher feststeht (E3: Rückfrage aus
     * taxone, deren ID fibu vergibt und als Thread-Referenz hält).
     */
    threadId?: string;
  },
) {
  await assertActivePortalInboxIdentityTx(tx, { ...actor, requireUpload: Boolean(input.batchId) });
  await lockContactTx(tx, actor);
  const existing = await findIdempotentClientMessageTx(tx, actor, input.clientMutationId);
  if (existing) {
    if (
      (input.threadId !== undefined && existing.threadId !== input.threadId) ||
      existing.body !== input.body ||
      existing.thread.subject !== input.subject ||
      existing.thread.topic !== input.topic ||
      !idempotentBatchMatches(existing.submissionBatchId, input.batchId)
    ) {
      throw new ActionError('Diese Wiederholungs-ID wurde bereits anders verwendet.');
    }
    return { threadId: existing.threadId, messageId: existing.id, idempotent: true };
  }

  const thread = await tx.portalInboxThread.create({
    data: {
      ...(input.threadId ? { id: input.threadId } : {}),
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      subject: input.subject,
      topic: input.topic,
      status: 'OPEN',
      attention: 'STAFF',
      createdByContactId: actor.contactId,
    },
    // Der BEFORE-Trigger bestimmt den eindeutigen berechtigten
    // Hauptbearbeiter. Ein Portal-Write kann keinen Staff auswählen.
    select: { id: true, assignedStaffId: true },
  });
  const message = await tx.portalInboxMessage.create({
    data: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      threadId: thread.id,
      authorType: 'CLIENT_CONTACT',
      authorId: actor.contactId,
      body: input.body,
      clientMutationId: input.clientMutationId,
    },
    select: { id: true },
  });
  const attachmentCount = await consumeUploadBatchTx(tx, actor, {
    batchId: input.batchId,
    purpose: 'NEW_THREAD',
    messageId: message.id,
  });
  await recordSubmissionBindingTx(tx, actor, message.id, input.batchId, attachmentCount);
  // Der AFTER-INSERT-Trigger projiziert Zeit und Aufmerksamkeit atomar aus
  // der unveränderlichen Nachricht. Portal-Kontakte erhalten bewusst keine
  // allgemeine UPDATE-Policy auf Thread-Metadaten.
  await readUpToOwnMessageTx(tx, actor, thread.id, message.id);
  await notifyStaffAboutClientMessageTx(tx, actor, thread.id);
  await evidenceService.record(tx, {
    tenantId: actor.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: actor.contactId,
    action: 'portal_inbox.thread_created',
    resourceType: 'portal_inbox_thread',
    resourceId: thread.id,
    after: {
      topic: input.topic,
      subjectLength: input.subject.length,
      messageLength: input.body.length,
      attachmentCount,
      assigned: thread.assignedStaffId !== null,
    },
  });
  return { threadId: thread.id, messageId: message.id, idempotent: false };
}

export async function addPortalInboxMessageTx(
  tx: TxClient,
  actor: PortalInboxActor,
  input: {
    threadId: string;
    body: string;
    clientMutationId: string;
    batchId?: string | null;
  },
) {
  await assertActivePortalInboxIdentityTx(tx, { ...actor, requireUpload: Boolean(input.batchId) });
  await lockContactTx(tx, actor);
  const existing = await findIdempotentClientMessageTx(tx, actor, input.clientMutationId);
  if (existing) {
    if (
      existing.threadId !== input.threadId ||
      existing.body !== input.body ||
      !idempotentBatchMatches(existing.submissionBatchId, input.batchId)
    ) {
      throw new ActionError('Diese Wiederholungs-ID wurde bereits anders verwendet.');
    }
    return { threadId: existing.threadId, messageId: existing.id, idempotent: true };
  }

  // Portal-Kontakte haben auf Verläufe bewusst keine UPDATE-Policy; ein eigenes
  // SELECT … FOR UPDATE fände deshalb unter RLS nie eine Zeile. Die Funktion
  // sperrt nur die eine Zeile des eigenen Mandanten, gegen die Kanzleiwege.
  const [lock] = await tx.$queryRaw<Array<{ found: boolean }>>`
    SELECT app.portal_inbox_lock_contact_thread(
      ${actor.tenantId}::uuid,
      ${actor.clientId}::uuid,
      ${input.threadId}::uuid
    ) AS found
  `;
  if (!lock?.found) throw new ActionError('Verlauf nicht gefunden.');
  const thread = await tx.portalInboxThread.findFirst({
    where: {
      id: input.threadId,
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      status: 'OPEN',
    },
    select: { id: true },
  });
  if (!thread) {
    throw new ActionError('Dieser Verlauf ist erledigt. Bitte beginnen Sie ein neues Anliegen.');
  }

  const message = await tx.portalInboxMessage.create({
    data: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      threadId: thread.id,
      authorType: 'CLIENT_CONTACT',
      authorId: actor.contactId,
      body: input.body,
      clientMutationId: input.clientMutationId,
    },
    select: { id: true },
  });
  const attachmentCount = await consumeUploadBatchTx(tx, actor, {
    batchId: input.batchId,
    purpose: 'REPLY',
    targetThreadId: thread.id,
    messageId: message.id,
  });
  await recordSubmissionBindingTx(tx, actor, message.id, input.batchId, attachmentCount);
  // Zeit und Aufmerksamkeit stammen atomar aus dem Message-Insert-Trigger.
  await readUpToOwnMessageTx(tx, actor, thread.id, message.id);
  await notifyStaffAboutClientMessageTx(tx, actor, thread.id);
  await evidenceService.record(tx, {
    tenantId: actor.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: actor.contactId,
    action: 'portal_inbox.message_created',
    resourceType: 'portal_inbox_message',
    resourceId: message.id,
    after: {
      threadId: thread.id,
      messageLength: input.body.length,
      attachmentCount,
    },
  });
  return { threadId: thread.id, messageId: message.id, idempotent: false };
}

/** Die eigene Nachricht gilt als gelesen; ihre Zeit setzt die Datenbank. */
async function readUpToOwnMessageTx(
  tx: TxClient,
  actor: PortalInboxActor,
  threadId: string,
  messageId: string,
): Promise<void> {
  const { createdAt } = await tx.portalInboxMessage.findUniqueOrThrow({
    where: { id: messageId },
    select: { createdAt: true },
  });
  await advancePortalInboxReadTx(tx, actor, threadId, createdAt);
}

export async function markPortalInboxThreadReadTx(
  tx: TxClient,
  actor: PortalInboxActor,
  threadId: string,
  displayedLastMessageAt: Date,
): Promise<void> {
  await assertActivePortalInboxIdentityTx(tx, actor);
  if (!Number.isFinite(displayedLastMessageAt.getTime())) {
    throw new ActionError('Ungültiger Lesestand.');
  }
  const thread = await tx.portalInboxThread.findFirst({
    where: { id: threadId, tenantId: actor.tenantId, clientId: actor.clientId },
    select: { lastMessageAt: true },
  });
  if (!thread) throw new ActionError('Verlauf nicht gefunden.');
  const readAt = new Date(
    Math.min(displayedLastMessageAt.getTime(), thread.lastMessageAt.getTime()),
  );
  await advancePortalInboxReadTx(tx, actor, threadId, readAt);
}
