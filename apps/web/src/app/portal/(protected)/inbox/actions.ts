'use server';

import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import {
  portalAction,
  parseFormData,
  type ActionFailure,
  type ActionResult,
} from '@/server/actions/portal-action';
import { checkPortalInboxThreadLimit, checkPortalWriteLimit } from '@/server/rate-limit';
import { compensateStorageCommit } from '@/server/documents/storage-compensation';
import {
  addPortalInboxMessageTx,
  createPortalInboxThreadTx,
  createPortalInboxUploadBatchTx,
  discardPortalInboxUploadBatchTx,
  markPortalInboxThreadReadTx,
} from '@/server/inbox/portal-mutations';
import { shownClientOf } from '@/lib/shown-client';
import {
  INBOX_MESSAGE_MAX_LENGTH,
  INBOX_SUBJECT_MAX_LENGTH,
  INBOX_TOPICS,
} from '@/server/inbox/constants';

// Fachkatalog: PORTAL-INBOX-SUBMISSION-001 (ungepruefter Entwurf),
// ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001,
// DOC-UPLOAD-JOURNAL-001, AUDIT-HASH-CHAIN-001, REQ-LIFECYCLE-001.

type BatchActionResult = ActionResult & { batchId?: string; expiresAt?: string };
type MessageActionResult = ActionResult & {
  threadId?: string;
  messageId?: string;
  idempotent?: boolean;
};

const optionalUuid = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .transform((value) => value || undefined);

const BatchSchema = z
  .object({
    purpose: z.enum(['NEW_THREAD', 'REPLY']),
    targetThreadId: optionalUuid,
  })
  .superRefine((value, ctx) => {
    if (value.purpose === 'REPLY' && !value.targetThreadId) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetThreadId'],
        message: 'Zielverlauf fehlt.',
      });
    }
    if (value.purpose === 'NEW_THREAD' && value.targetThreadId) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetThreadId'],
        message: 'Für ein neues Anliegen ist kein Zielverlauf zulässig.',
      });
    }
  });

const ThreadSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(2, 'Bitte geben Sie einen Betreff an.')
    .max(INBOX_SUBJECT_MAX_LENGTH, 'Der Betreff ist zu lang.'),
  topic: z.enum(INBOX_TOPICS),
  body: z
    .string()
    .trim()
    .min(1, 'Bitte schreiben Sie eine Nachricht.')
    .max(INBOX_MESSAGE_MAX_LENGTH, 'Die Nachricht ist zu lang.'),
  clientMutationId: z.uuid('Ungültige Wiederholungs-ID.'),
  batchId: optionalUuid,
});

const MessageSchema = z.object({
  threadId: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1, 'Bitte schreiben Sie eine Nachricht.')
    .max(INBOX_MESSAGE_MAX_LENGTH, 'Die Nachricht ist zu lang.'),
  clientMutationId: z.uuid('Ungültige Wiederholungs-ID.'),
  batchId: optionalUuid,
});

const IdSchema = z.object({ id: z.uuid() });
const ReadSchema = IdSchema.extend({
  lastMessageAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
});

/** Schreib-Backstop des Portals: erster Schritt jeder Posteingangs-Mutation nach dem Gate. */
async function writeLimitFailure(contactId: string): Promise<ActionFailure | null> {
  const limit = await checkPortalWriteLimit(contactId);
  if (limit.ok) return null;
  return {
    ok: false,
    error: 'Zu viele Aktionen. Bitte versuchen Sie es später erneut.',
    errorCode: 'RATE_LIMITED',
  };
}

function actorOf(guard: { tenantId: string; clientId: string; contactId: string }) {
  return {
    tenantId: guard.tenantId,
    clientId: guard.clientId,
    contactId: guard.contactId,
  };
}

/** Übergibt die Bytes eines verworfenen Entwurfs der nachweisbaren Löschung. */
async function releaseDiscardedAttachments(
  tenantId: string,
  attachments: Awaited<ReturnType<typeof discardPortalInboxUploadBatchTx>>['attachments'],
): Promise<void> {
  for (const attachment of attachments) {
    await compensateStorageCommit({
      tenantId,
      source: 'portal-inbox-draft-discarded',
      commit: {
        targetBucket: attachment.storageBucket,
        targetKey: attachment.storageKey,
        storageVersionId: attachment.storageVersionId,
        sha256: Buffer.from(attachment.sha256),
        sizeBytes: attachment.sizeBytes,
        immutable: false,
        retentionUntil: null,
        detectedMime: attachment.mimeType,
      },
      cause: new Error('PORTAL_INBOX_DRAFT_DISCARDED'),
    });
  }
}

export async function createInboxUploadBatchAction(formData: FormData): Promise<BatchActionResult> {
  const parsed = parseFormData(BatchSchema, formData);
  if (!parsed.ok) return parsed;
  return portalAction({
    guard: { shownClientId: shownClientOf(formData) },
    run: async (guard) => {
      const limited = await writeLimitFailure(guard.contactId);
      if (limited) return limited;
      const batch = await withTenantContext(guard.ctx, (tx) =>
        createPortalInboxUploadBatchTx(tx, actorOf(guard), parsed.data),
      );
      await releaseDiscardedAttachments(guard.tenantId, batch.discardedAttachments);
      return { batchId: batch.id, expiresAt: batch.expiresAt.toISOString() };
    },
    revalidate: '/portal/inbox',
  });
}

export async function discardInboxUploadBatchAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(IdSchema, formData);
  if (!parsed.ok) return parsed;
  return portalAction({
    run: async (guard) => {
      const limited = await writeLimitFailure(guard.contactId);
      if (limited) return limited;
      const discarded = await withTenantContext(guard.ctx, (tx) =>
        discardPortalInboxUploadBatchTx(tx, actorOf(guard), parsed.data.id),
      );
      await releaseDiscardedAttachments(guard.tenantId, discarded.attachments);
    },
    revalidate: '/portal/inbox',
  });
}

export async function createInboxThreadAction(formData: FormData): Promise<MessageActionResult> {
  const parsed = parseFormData(ThreadSchema, formData);
  if (!parsed.ok) return parsed;
  return portalAction({
    guard: { shownClientId: shownClientOf(formData) },
    run: async (guard) => {
      const limited = await writeLimitFailure(guard.contactId);
      if (limited) return limited;
      const threadLimit = await checkPortalInboxThreadLimit(guard.contactId);
      if (!threadLimit.ok) {
        return {
          ok: false,
          error: 'Zu viele neue Anliegen. Bitte versuchen Sie es später erneut.',
          errorCode: 'RATE_LIMITED',
        };
      }
      return withTenantContext(guard.ctx, (tx) =>
        createPortalInboxThreadTx(tx, actorOf(guard), parsed.data),
      );
    },
    revalidate: ['/portal', '/portal/inbox'],
  });
}

export async function addInboxMessageAction(formData: FormData): Promise<MessageActionResult> {
  const parsed = parseFormData(MessageSchema, formData);
  if (!parsed.ok) return parsed;
  return portalAction({
    run: async (guard) => {
      const limited = await writeLimitFailure(guard.contactId);
      if (limited) return limited;
      return withTenantContext(guard.ctx, (tx) =>
        addPortalInboxMessageTx(tx, actorOf(guard), parsed.data),
      );
    },
    revalidate: ['/portal', '/portal/inbox', `/portal/inbox/${parsed.data.threadId}`],
  });
}

export async function markInboxThreadReadAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(ReadSchema, formData);
  if (!parsed.ok) return parsed;
  return portalAction({
    run: async (guard) => {
      const limited = await writeLimitFailure(guard.contactId);
      if (limited) return limited;
      await withTenantContext(guard.ctx, (tx) =>
        markPortalInboxThreadReadTx(tx, actorOf(guard), parsed.data.id, parsed.data.lastMessageAt),
      );
    },
    revalidate: ['/portal', '/portal/inbox'],
  });
}
