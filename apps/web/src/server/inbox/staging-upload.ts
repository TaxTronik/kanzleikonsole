import type { PreparedBytesCommit } from '@taxtronik/storage';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { prismaBytes } from '@/server/db/prisma-bytes';
import { runPortalUpload } from '@/server/documents/portal-upload';
import {
  INBOX_MAX_ATTACHMENTS,
  INBOX_MAX_FILE_BYTES,
  INBOX_MAX_TOTAL_BYTES,
  isAllowedInboxMime,
  sanitizeInboxOriginalName,
} from './constants';
import { assertActivePortalInboxIdentityTx } from './access';

// Fachkatalog: DOC-UPLOAD-JOURNAL-001, FORM-PRESUBMIT-UPLOAD-001,
// DOC-PORTAL-SHARING-001, PORTAL-INBOX-SUBMISSION-001 (Entwurf).

export class InboxUploadPolicyError extends Error {
  constructor(readonly code: 'TYPE_BLOCKED' | 'ENCRYPTED_PDF' | 'LIMIT' | 'BATCH_UNAVAILABLE') {
    super(code);
    this.name = 'InboxUploadPolicyError';
  }
}

export interface InboxUploadContext {
  context: TenantContext;
  tenantId: string;
  clientId: string;
  contactId: string;
}

export interface InboxStagedAttachment {
  attachmentId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: string;
}

function normalizedDetectedMime(value: string | null): string | null {
  if (!value) return null;
  return value.toLowerCase() === 'text/xml' ? 'application/xml' : value.toLowerCase();
}

function containsPdfEncryptionDictionary(bytes: Buffer): boolean {
  // Verschluesselte PDFs tragen im Trailer-Dictionary einen /Encrypt-Eintrag.
  // Konservativ blockieren: Der sichere Eingang fuehrt in 0.3.0 keine
  // Passwortdialoge oder Entschluesselung aus.
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') return false;
  return bytes.includes(Buffer.from('/Encrypt', 'ascii'));
}

function assertInboxContent(prepared: PreparedBytesCommit, bytes: Buffer): void {
  const mime = normalizedDetectedMime(prepared.detectedMime);
  if (!isAllowedInboxMime(mime)) throw new InboxUploadPolicyError('TYPE_BLOCKED');
  if (mime === 'application/pdf' && containsPdfEncryptionDictionary(bytes)) {
    throw new InboxUploadPolicyError('ENCRYPTED_PDF');
  }
}

/** Sperrt den eigenen offenen Entwurf und prüft, ob noch eine Datei hineinpasst. */
async function lockOpenBatchTx(
  tx: TxClient,
  actor: InboxUploadContext,
  batchId: string,
): Promise<{ position: number; freeBytes: bigint }> {
  await assertActivePortalInboxIdentityTx(tx, { ...actor, requireUpload: true });
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
      FROM public.portal_inbox_upload_batch
     WHERE "id" = ${batchId}::uuid
       AND "tenant_id" = ${actor.tenantId}::uuid
       AND "client_id" = ${actor.clientId}::uuid
       AND "created_by_contact_id" = ${actor.contactId}::uuid
     FOR UPDATE
  `;
  if (!locked[0]) throw new InboxUploadPolicyError('BATCH_UNAVAILABLE');

  const batch = await tx.portalInboxUploadBatch.findFirst({
    where: {
      id: batchId,
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      createdByContactId: actor.contactId,
      status: 'OPEN',
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      attachments: { select: { sizeBytes: true, position: true } },
    },
  });
  if (!batch) throw new InboxUploadPolicyError('BATCH_UNAVAILABLE');
  if (batch.attachments.length >= INBOX_MAX_ATTACHMENTS) throw new InboxUploadPolicyError('LIMIT');
  return {
    position: batch.attachments.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    freeBytes: batch.attachments.reduce(
      (free, item) => free - item.sizeBytes,
      BigInt(INBOX_MAX_TOTAL_BYTES),
    ),
  };
}

/** Prüft die Datei, legt sie ab und trägt sie ungeprüft im Entwurf ein (portal-upload.ts). */
export async function stageInboxAttachment(input: {
  actor: InboxUploadContext;
  batchId: string;
  fileData: Buffer;
  originalName: string;
}): Promise<InboxStagedAttachment> {
  const { actor, batchId, fileData } = input;
  const originalName = sanitizeInboxOriginalName(input.originalName);
  return runPortalUpload({
    tenantId: actor.tenantId,
    runTx: (fn) => withTenantContext(actor.context, fn),
    check: (tx) => lockOpenBatchTx(tx, actor, batchId),
    readBytes: async ({ freeBytes }) => {
      if (fileData.length > INBOX_MAX_FILE_BYTES || BigInt(fileData.length) > freeBytes) {
        throw new InboxUploadPolicyError('LIMIT');
      }
      return fileData;
    },
    storage: { tier: 'NONE' },
    afterPrepare: ({ prepared, bytes }) => assertInboxContent(prepared, bytes),
    eintragen: async (tx, { prepared, checked }) => {
      if (prepared.sizeBytes > checked.freeBytes) throw new InboxUploadPolicyError('LIMIT');
      const mimeType = normalizedDetectedMime(prepared.detectedMime)!;
      const attachment = await tx.portalInboxAttachment.create({
        data: {
          tenantId: actor.tenantId,
          clientId: actor.clientId,
          batchId,
          originalName,
          mimeType,
          storageBucket: prepared.targetBucket,
          storageKey: prepared.targetKey,
          sha256: prismaBytes(prepared.sha256),
          sizeBytes: prepared.sizeBytes,
          position: checked.position,
        },
        select: { id: true },
      });
      return {
        attachmentId: attachment.id,
        originalName,
        mimeType,
        sizeBytes: prepared.sizeBytes.toString(),
      };
    },
  });
}
