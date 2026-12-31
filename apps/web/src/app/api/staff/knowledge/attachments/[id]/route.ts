import { NextResponse, type NextRequest } from 'next/server';
import { withTenantContext } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { streamVerifiedObject } from '@taxtronik/storage';
import { staffActionGuard } from '@/server/actions/staff-action';
import { evidenceService } from '@/server/container';
import { isUuid } from '@/lib/uuid';
import { mitDateiCsp } from '@/lib/datei-csp';
import { isDocumentVersionReady } from '@/server/documents/delivery-readiness';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import {
  attachmentDisposition,
  downloadNameMime,
  effectiveDocumentMime,
  filenameWithExtension,
  previewDisposition,
  previewSecurityHeaders,
} from '@/server/storage/preview-mime';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  return mitDateiCsp(await anlage(req, context));
}

async function anlage(req: NextRequest, { params }: RouteContext): Promise<Response> {
  const guard = await staffActionGuard({ module: 'knowledge' });
  if (!guard.ok) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const attachment = await withTenantContext(guard.ctx, async (tx) => {
    const entry = await tx.kbAttachment.findFirst({
      where: { id, tenantId: guard.tenantId },
      include: {
        document: {
          select: {
            title: true,
            mimeType: true,
            classification: true,
            deletedAt: true,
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
      },
    });
    if (
      !entry ||
      entry.document.deletedAt !== null ||
      !isDocumentVersionReady(entry.document.versions[0]) ||
      (entry.articleId === null && entry.uploadedBy !== guard.staffId)
    ) {
      return null;
    }
    await evidenceService.record(tx, {
      tenantId: guard.tenantId,
      actorType: 'STAFF',
      actorId: guard.staffId,
      action:
        req.nextUrl.searchParams.get('download') === '1'
          ? 'kb.attachment.download'
          : 'kb.attachment.view',
      resourceType: 'kb_attachment',
      resourceId: entry.id,
    });
    return entry;
  });
  const version = attachment?.document.versions[0];
  if (!attachment || !version) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // R-05: Größe und SHA-256 der Fassung werden beim Streamen geprüft; eine
  // Abweichung bricht die Antwort ab (wie beim Dokument-Download).
  let object: Awaited<ReturnType<typeof streamVerifiedObject>>;
  try {
    object = await streamVerifiedObject(
      {
        bucket: version.storageBucket,
        key: version.storageKey,
        versionId: version.storageVersionId,
      },
      { sizeBytes: version.sizeBytes, sha256: version.sha256 },
    );
  } catch (error) {
    return storageFailureResponse(error, { component: 'kb-attachment', attachmentId: id });
  }
  const stored = {
    ...attachment.document,
    mimeType: documentVersionMime(attachment.document, version),
  };
  const mimeType = effectiveDocumentMime(stored);
  const nameMime = downloadNameMime(stored);
  const filename = filenameWithExtension(attachment.displayName, nameMime);
  const download = req.nextUrl.searchParams.get('download') === '1';
  const headers: Record<string, string> = {
    'content-type': mimeType,
    'content-disposition': download
      ? attachmentDisposition(attachment.displayName, nameMime)
      : previewDisposition(mimeType, filename),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    ...previewSecurityHeaders(mimeType, filename),
  };
  if (object.contentLength !== null) headers['content-length'] = String(object.contentLength);
  return new NextResponse(object.body, { status: 200, headers });
}
