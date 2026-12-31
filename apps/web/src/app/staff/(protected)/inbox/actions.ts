'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import {
  ActionError,
  staffAction,
  parseFormData,
  type ActionResult,
  type StaffGuardOptions,
} from '@/server/actions/staff-action';
import { toActionError } from '@/server/actions/to-action-error';
import { log } from '@/server/logger';
import { INBOX_MESSAGE_MAX_LENGTH, INBOX_SUBJECT_MAX_LENGTH } from '@/server/inbox/constants';
import {
  assignInboxThreadTx,
  claimInboxThreadTx,
  INBOX_REJECTION_REASONS,
  rejectInboxAttachmentTx,
  reopenInboxThreadTx,
  replyInboxThreadTx,
  resolveInboxThreadTx,
} from '@/server/inbox/staff-mutations';
import { acceptInboxAttachment } from '@/server/inbox/accept-attachment';
import { sendInboxClientActivityMail } from '@/server/inbox/client-notification';
import { compensateStorageCommit } from '@/server/documents/storage-compensation';
import {
  ResumableDocumentUploadError,
  ResumableDocumentUploadInvariantError,
} from '@/server/documents/resumable-upload';
import { assertStaffInboxClientTx } from '@/server/inbox/access';

// Fachkatalog: ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001,
// CLIENT-MANDATE-LIFECYCLE-001, PORTAL-INBOX-SUBMISSION-001 (Entwurf),
// DOC-RETENTION-CLASS-001, DOC-UPLOAD-JOURNAL-001, DOC-PORTAL-SHARING-001.

type InboxStaffActionResult = ActionResult & {
  messageId?: string;
  documentId?: string;
  pendingDocumentId?: string;
  idempotent?: boolean;
  mailWarning?: string;
  safeToRetryMail?: boolean;
};

const ThreadIdSchema = z.object({ threadId: z.uuid() });
const AssignSchema = z.object({
  threadId: z.uuid(),
  staffId: z.union([z.uuid(), z.literal(''), z.undefined()]).transform((value) => value || null),
});
const ReplySchema = z.object({
  threadId: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1, 'Bitte schreiben Sie eine Antwort.')
    .max(INBOX_MESSAGE_MAX_LENGTH, 'Die Antwort ist zu lang.'),
  clientMutationId: z.uuid('Ungültige Wiederholungs-ID.'),
});
const AcceptSchema = z.object({
  attachmentId: z.uuid(),
  title: z
    .string()
    .trim()
    .min(1, 'Bitte geben Sie einen Dokumenttitel an.')
    .max(INBOX_SUBJECT_MAX_LENGTH, 'Der Dokumenttitel ist zu lang.'),
  documentTypeId: z.uuid('Bitte wählen Sie einen Dokumenttyp.'),
});
const RejectSchema = z.object({
  attachmentId: z.uuid(),
  reason: z.enum(INBOX_REJECTION_REASONS),
});
const RetryMailSchema = z.object({ messageId: z.uuid() });

const INBOX_GATE: StaffGuardOptions = { requirePermission: 'PORTAL_INBOX_MANAGE' };

function revalidateThread(threadId: string): void {
  revalidatePath('/staff');
  revalidatePath('/staff/work');
  revalidatePath('/staff/inbox');
  revalidatePath(`/staff/inbox/${threadId}`);
}

export async function claimInboxThreadAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(ThreadIdSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      await withTenantContext(guard.ctx, (tx) =>
        claimInboxThreadTx(tx, guard.session, parsed.data.threadId),
      );
      revalidateThread(parsed.data.threadId);
    },
  });
}

export async function assignInboxThreadAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(AssignSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      await withTenantContext(guard.ctx, (tx) =>
        assignInboxThreadTx(tx, guard.session, parsed.data.threadId, parsed.data.staffId),
      );
      revalidateThread(parsed.data.threadId);
    },
  });
}

export async function replyInboxThreadAction(formData: FormData): Promise<InboxStaffActionResult> {
  const parsed = parseFormData(ReplySchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      const saved = await withTenantContext(guard.ctx, (tx) =>
        replyInboxThreadTx(tx, guard.session, parsed.data),
      );

      // Bewusst nach dem DB-Commit: ein SMTP-Fehler darf die unveraenderliche
      // Nachricht niemals zurueckrollen. Der Helper protokolliert den Ausgang
      // sichtbar und verhindert unsichere automatische Doppelzustellungen.
      let mail;
      try {
        mail = await sendInboxClientActivityMail({
          context: guard.ctx,
          tenantId: guard.tenantId,
          clientId: saved.clientId,
          staffId: guard.staffId,
          threadId: parsed.data.threadId,
          messageId: saved.messageId,
        });
      } catch (error) {
        log.error(
          {
            component: 'portal-inbox-reply-mail-journal',
            tenantId: guard.tenantId,
            threadId: parsed.data.threadId,
            messageId: saved.messageId,
            errorType: error instanceof Error ? error.name : typeof error,
          },
          'portal inbox reply saved but mail result could not be journaled',
        );
        mail = { delivered: false, safeToRetry: false };
      }
      revalidateThread(parsed.data.threadId);
      revalidatePath('/portal/inbox');
      return {
        messageId: saved.messageId,
        idempotent: saved.idempotent,
        ...(mail.delivered
          ? {}
          : {
              mailWarning:
                'Die Antwort wurde gespeichert, der E-Mail-Hinweis aber nicht vollständig zugestellt.',
              safeToRetryMail: mail.safeToRetry,
            }),
      };
    },
  });
}

export async function resolveInboxThreadAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(ThreadIdSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      await withTenantContext(guard.ctx, (tx) =>
        resolveInboxThreadTx(tx, guard.session, parsed.data.threadId),
      );
      revalidateThread(parsed.data.threadId);
    },
    revalidate: '/portal/inbox',
  });
}

export async function reopenInboxThreadAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(ThreadIdSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      await withTenantContext(guard.ctx, (tx) =>
        reopenInboxThreadTx(tx, guard.session, parsed.data.threadId),
      );
      revalidateThread(parsed.data.threadId);
    },
    revalidate: '/portal/inbox',
  });
}

/**
 * DOC-UPLOAD-JOURNAL-001: „kann fortgesetzt werden“ gilt nur, wenn ein begonnenes
 * Dokument vorgemerkt ist. Fachfehler nennen ihren eigenen Grund; Fehler vor dem
 * Vormerken (Lesen, Prüfen) laufen über das zentrale Mapping.
 */
function acceptanceFailure(error: ResumableDocumentUploadError) {
  const { cause, pendingDocumentId } = error;
  if (cause instanceof ActionError || !pendingDocumentId) {
    return { ...toActionError(cause), pendingDocumentId };
  }
  if (cause instanceof ResumableDocumentUploadInvariantError) {
    return {
      ok: false as const,
      error:
        'Die begonnene Übernahme lässt sich nicht fortsetzen. Bitte die Anlage ablehnen und neu anfordern.',
      errorCode: 'CONFLICT' as const,
      pendingDocumentId,
    };
  }
  return {
    ok: false as const,
    error: 'Die Übernahme wurde unterbrochen und kann sicher fortgesetzt werden.',
    errorCode: 'CONFLICT' as const,
    pendingDocumentId,
  };
}

export async function acceptInboxAttachmentAction(
  formData: FormData,
): Promise<InboxStaffActionResult> {
  const parsed = parseFormData(AcceptSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      const accepted = await acceptInboxAttachment({
        context: guard.ctx,
        session: guard.session,
        ...parsed.data,
      });
      if (!accepted.alreadyAccepted) {
        await compensateStorageCommit({
          tenantId: guard.tenantId,
          source: 'portal-inbox-staging-accepted',
          commit: {
            targetBucket: accepted.staging.storageBucket,
            targetKey: accepted.staging.storageKey,
            storageVersionId: accepted.staging.storageVersionId,
            sha256: accepted.staging.sha256,
            sizeBytes: accepted.staging.sizeBytes,
            immutable: false,
            retentionUntil: null,
            detectedMime: accepted.staging.mimeType,
          },
          cause: new Error('PORTAL_INBOX_STAGING_REPLACED_BY_DOCUMENT'),
          geplant: true,
        });
      }
      return { documentId: accepted.documentId };
    },
    revalidate: ['/staff/inbox', '/staff/work', '/portal/inbox'],
    onError: (error) =>
      error instanceof ResumableDocumentUploadError ? acceptanceFailure(error) : undefined,
  });
}

export async function rejectInboxAttachmentAction(formData: FormData): Promise<ActionResult> {
  const parsed = parseFormData(RejectSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      await withTenantContext(guard.ctx, (tx) =>
        rejectInboxAttachmentTx(tx, guard.session, parsed.data.attachmentId, parsed.data.reason),
      );
      // Bytes bleiben ab Entscheidung sieben Tage in technischer Quarantaene;
      // der Inbox-Cleanup-Worker journalisiert erst danach die nachweisbare Loeschung.
    },
    revalidate: ['/staff/inbox', '/staff/work', '/portal/inbox'],
  });
}

export async function retryInboxClientNotificationAction(
  formData: FormData,
): Promise<InboxStaffActionResult> {
  const parsed = parseFormData(RetryMailSchema, formData);
  if (!parsed.ok) return parsed;
  return staffAction({
    guard: INBOX_GATE,
    run: async (guard) => {
      const message = await withTenantContext(guard.ctx, async (tx) => {
        const row = await tx.portalInboxMessage.findFirst({
          where: {
            id: parsed.data.messageId,
            tenantId: guard.tenantId,
            authorType: 'STAFF',
          },
          select: { id: true, clientId: true, threadId: true },
        });
        if (!row) throw new ActionError('Nachricht nicht gefunden.');
        await assertStaffInboxClientTx(tx, guard.session, row.clientId);
        return row;
      });
      const result = await sendInboxClientActivityMail({
        context: guard.ctx,
        tenantId: guard.tenantId,
        clientId: message.clientId,
        staffId: guard.staffId,
        threadId: message.threadId,
        messageId: message.id,
      });
      revalidateThread(message.threadId);
      return result.delivered
        ? { messageId: message.id }
        : {
            ok: false as const,
            error: result.safeToRetry
              ? 'Der E-Mail-Hinweis konnte noch nicht zugestellt werden.'
              : 'Wegen möglicher Teilzustellung ist kein automatischer Neuversand zulässig.',
            errorCode: 'CONFLICT' as const,
            messageId: message.id,
            safeToRetryMail: result.safeToRetry,
          };
    },
  });
}
