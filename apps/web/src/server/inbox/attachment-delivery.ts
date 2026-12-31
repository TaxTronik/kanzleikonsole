import { NextResponse, type NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { streamVerifiedObject } from '@taxtronik/storage';
import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { evidenceService } from '@/server/container';
import { getClientIp } from '@/server/rate-limit';
import { isDocumentVersionReady } from '@/server/documents/delivery-readiness';
import { attachmentDisposition } from '@/server/storage/preview-mime';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import { assertActivePortalInboxIdentityTx, assertStaffInboxClientTx } from './access';

// Fachkatalog: ACCESS-TENANT-RLS-001, DOC-PORTAL-SHARING-001,
// AUDIT-HASH-CHAIN-001, PORTAL-INBOX-SUBMISSION-001 (Entwurf).

export interface InboxAttachmentObject {
  bucket: string;
  key: string;
  storageVersionId?: string | null;
  /** R-05: Größe und SHA-256 der ausgelieferten Fassung (Anlage bzw. übernommene Version). */
  sha256: Uint8Array;
  sizeBytes: bigint;
  mimeType: string;
  downloadName: string;
  audit: {
    context: TenantContext;
    actorType: 'CLIENT_CONTACT' | 'STAFF';
    actorId: string;
    attachmentId: string;
    acceptedDocument: boolean;
  };
}

const ATTACHMENT_SELECT = {
  id: true,
  clientId: true,
  originalName: true,
  mimeType: true,
  storageBucket: true,
  storageKey: true,
  storageVersionId: true,
  sha256: true,
  sizeBytes: true,
  decision: true,
  acceptedDocument: {
    select: {
      title: true,
      mimeType: true,
      deletedAt: true,
      sharedWithClientAt: true,
      versions: {
        orderBy: { versionNo: 'desc' },
        take: 1,
        select: {
          storageBucket: true,
          storageKey: true,
          storageVersionId: true,
          mimeType: true,
          sha256: true,
          sizeBytes: true,
          scanStatus: true,
          scanCompletedAt: true,
        },
      },
    },
  },
} as const satisfies Prisma.PortalInboxAttachmentSelect;

type DeliverableAttachment = Prisma.PortalInboxAttachmentGetPayload<{
  select: typeof ATTACHMENT_SELECT;
}>;

/**
 * Auszuliefernde Fassung: nach der Übernahme das aktuelle Dokument, vorher die
 * eingereichte Anlage. `null`, wenn das übernommene Dokument nicht (mehr)
 * auslieferbar ist; die ursprüngliche Anlage ersetzt es dann nicht.
 */
function deliveredObject(
  attachment: DeliverableAttachment,
  audit: Omit<InboxAttachmentObject['audit'], 'attachmentId' | 'acceptedDocument'>,
): InboxAttachmentObject | null {
  if (attachment.decision !== 'ACCEPTED') {
    return {
      bucket: attachment.storageBucket,
      key: attachment.storageKey,
      storageVersionId: attachment.storageVersionId,
      sha256: attachment.sha256,
      sizeBytes: attachment.sizeBytes,
      mimeType: attachment.mimeType,
      downloadName: attachment.originalName,
      audit: { ...audit, attachmentId: attachment.id, acceptedDocument: false },
    };
  }
  const document = attachment.acceptedDocument;
  const version = document?.versions[0];
  if (!document || document.deletedAt || !version || !isDocumentVersionReady(version)) return null;
  return {
    bucket: version.storageBucket,
    key: version.storageKey,
    storageVersionId: version.storageVersionId,
    sha256: version.sha256,
    sizeBytes: version.sizeBytes,
    mimeType: documentVersionMime(document, version),
    downloadName: document.title,
    audit: { ...audit, attachmentId: attachment.id, acceptedDocument: true },
  };
}

async function loadPortalAttachment(
  session: PortalSession,
  attachmentId: string,
): Promise<InboxAttachmentObject | null> {
  const { tenantId, clientId, contactId } = session.user;
  return withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      await assertActivePortalInboxIdentityTx(tx, { tenantId, clientId, contactId });
      const attachment = await tx.portalInboxAttachment.findFirst({
        where: {
          id: attachmentId,
          tenantId,
          clientId,
          messageId: { not: null },
          scanStatus: 'CLEAN',
          decision: { in: ['PENDING_REVIEW', 'ACCEPTED'] },
          // Dass der Upload abgesendet ist, verlangt schon die Policy der Anlage. Ein
          // Filter über `batch` träfe nur eigene Uploads: Den Upload eines Kollegen
          // sieht der Kontakt nicht, dessen Anlage im gemeinsamen Verlauf schon.
        },
        select: ATTACHMENT_SELECT,
      });
      if (!attachment) return null;
      // Im Portal nur, solange das übernommene Dokument freigegeben ist.
      if (attachment.decision === 'ACCEPTED' && !attachment.acceptedDocument?.sharedWithClientAt) {
        return null;
      }
      return deliveredObject(attachment, {
        context: { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
        actorType: 'CLIENT_CONTACT',
        actorId: contactId,
      });
    },
  );
}

async function loadStaffAttachment(
  session: StaffSession,
  attachmentId: string,
): Promise<InboxAttachmentObject | null> {
  const { tenantId, staffId } = session.user;
  return withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
    const attachment = await tx.portalInboxAttachment.findFirst({
      where: {
        id: attachmentId,
        tenantId,
        messageId: { not: null },
        scanStatus: 'CLEAN',
        decision: { in: ['PENDING_REVIEW', 'ACCEPTED'] },
      },
      select: ATTACHMENT_SELECT,
    });
    if (!attachment) return null;
    await assertStaffInboxClientTx(tx, session, attachment.clientId);
    return deliveredObject(attachment, {
      context: { tenantId, actorId: staffId, actorType: 'STAFF' },
      actorType: 'STAFF',
      actorId: staffId,
    });
  });
}

export async function portalInboxAttachmentDownloadResponse(
  request: NextRequest,
  session: PortalSession,
  attachmentId: string,
): Promise<NextResponse> {
  const source = await loadPortalAttachment(session, attachmentId);
  return source
    ? buildInboxAttachmentDownloadResponse(request, source)
    : NextResponse.json({ error: 'not_found' }, { status: 404 });
}

export async function staffInboxAttachmentDownloadResponse(
  request: NextRequest,
  session: StaffSession,
  attachmentId: string,
): Promise<NextResponse> {
  const source = await loadStaffAttachment(session, attachmentId);
  return source
    ? buildInboxAttachmentDownloadResponse(request, source)
    : NextResponse.json({ error: 'not_found' }, { status: 404 });
}

export async function buildInboxAttachmentDownloadResponse(
  request: NextRequest,
  source: InboxAttachmentObject,
): Promise<NextResponse> {
  // R-05: Größe und SHA-256 der Fassung werden beim Streamen geprüft; eine
  // Abweichung bricht die Antwort ab (wie beim Dokument-Download).
  let object: Awaited<ReturnType<typeof streamVerifiedObject>>;
  try {
    object = await streamVerifiedObject(
      { bucket: source.bucket, key: source.key, versionId: source.storageVersionId },
      { sizeBytes: source.sizeBytes, sha256: source.sha256 },
    );
  } catch (error) {
    return storageFailureResponse(error, {
      component: 'inbox-attachment',
      attachmentId: source.audit.attachmentId,
    });
  }
  // Erst ein erfolgreich geöffnetes Storage-Objekt wird protokolliert. Das
  // Ereignis behauptet bewusst keinen vollständig übertragenen Response-Body.
  try {
    await withTenantContext(source.audit.context, (tx) =>
      evidenceService.record(tx, {
        tenantId: source.audit.context.tenantId,
        actorType: source.audit.actorType,
        actorId: source.audit.actorId,
        action: 'portal_inbox.attachment_download_stream_opened',
        resourceType: 'portal_inbox_attachment',
        resourceId: source.audit.attachmentId,
        after: { acceptedDocument: source.audit.acceptedDocument },
        ip: getClientIp(request.headers),
        userAgent: request.headers.get('user-agent'),
      }),
    );
  } catch (error) {
    // Ohne Protokoll keine Auslieferung; die Verbindung zum Object Store nicht offen lassen.
    await object.body.cancel(error).catch(() => undefined);
    throw error;
  }
  const headers: Record<string, string> = {
    'content-type': source.mimeType || 'application/octet-stream',
    // Nach der Übernahme ist der Name der Dokumenttitel ohne Endung.
    'content-disposition': attachmentDisposition(source.downloadName, source.mimeType),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  };
  if (object.contentLength !== null) headers['content-length'] = String(object.contentLength);
  return new NextResponse(object.body, { status: 200, headers });
}
