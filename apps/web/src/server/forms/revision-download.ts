import { withTenantContext } from '@taxtronik/db';
import { NextResponse } from 'next/server';
import {
  bytesResponseBody,
  fetchVerifiedObjectBytes,
  sanitizeFilenameForHeader,
  StoredObjectError,
} from '@taxtronik/storage';
import type { SurfaceAccess } from '@/server/actions/surface-access';
import { checkRateLimit } from '@/server/rate-limit';
import { evidenceService } from '@/server/container';
import { gespeicherteAntworten } from '@/server/forms/gespeicherte-antworten';
import { isDocumentVersionReady } from '@/server/documents/delivery-readiness';
import { storageObjectBound } from '@/server/documents/storage-binding';
import { ActionError, ForbiddenError } from '@/server/actions/action-error';
import { log } from '@/server/logger';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import { isUuid } from '@/lib/uuid';

/** Fassung fehlt, ist nicht freigegeben oder gehört einem anderen Mandanten (→ 404). */
class RevisionSourceUnavailableError extends Error {
  constructor() {
    super('Unavailable');
    this.name = 'RevisionSourceUnavailableError';
  }
}

async function loadSource(access: SurfaceAccess, id: string) {
  const g = await access.guard({ module: 'forms' });
  if (!g.ok) throw new RevisionSourceUnavailableError();
  return withTenantContext(g.ctx, async (tx) => {
    const file = await tx.formSubmissionRevisionFile.findUnique({
      where: { id },
      include: {
        revision: { select: { answers: true, submission: { select: { clientId: true } } } },
        documentVersion: {
          include: {
            document: {
              select: { id: true, clientId: true, deletedAt: true, sharedWithClientAt: true },
            },
          },
        },
      },
    });
    if (!file) throw new RevisionSourceUnavailableError();
    const clientId = file.revision.submission.clientId;
    await g.assertClientTx(tx, clientId);
    const version = file.documentVersion,
      document = version.document;
    if (
      document.deletedAt ||
      document.clientId !== clientId ||
      (access.surface === 'portal' && !document.sharedWithClientAt) ||
      !isDocumentVersionReady(version) ||
      !storageObjectBound(version) ||
      Buffer.from(version.sha256).toString('hex') !== file.sha256
    )
      throw new RevisionSourceUnavailableError();
    const answer = gespeicherteAntworten(file.revision.answers)[file.fieldKey];
    const fileName =
      answer && typeof answer === 'object' && !Array.isArray(answer)
        ? answer.fileName
        : 'Einreichung';
    return { file, version, document, fileName, g };
  });
}
// Fachkatalog: YEAR-END-CAMPAIGN-001, DOC-PORTAL-SHARING-001, DOC-VERSION-IMMUTABILITY-001.
export async function formRevisionDownload(access: SurfaceAccess, id: string) {
  if (!isUuid(id)) return new NextResponse(null, { status: 404 });
  try {
    const source = await loadSource(access, id);
    if (
      !(
        await checkRateLimit('form-revision-download:' + source.g.ctx.actorId, {
          max: 60,
          windowSec: 600,
        })
      ).ok
    )
      return new NextResponse(null, { status: 429 });
    // R-05: Größe und SHA-256 der gebundenen Fassung werden vor Audit und
    // Auslieferung geprüft (gemeinsamer Leseweg mit Größenlimit).
    let bytes: Buffer<ArrayBuffer>;
    try {
      bytes = await fetchVerifiedObjectBytes(
        {
          bucket: source.version.storageBucket,
          key: source.version.storageKey,
          versionId: source.version.storageVersionId,
        },
        { sizeBytes: source.version.sizeBytes, sha256: source.file.sha256 },
      );
    } catch (error) {
      // Abweichende Bytes sind keine bestätigte Fassung (404 unten); eine Störung schon.
      if (error instanceof StoredObjectError && error.integrityViolation) throw error;
      return storageFailureResponse(error, {
        component: 'form-revision-download',
        revisionFileId: id,
      });
    }
    await loadSource(access, id);
    await withTenantContext(source.g.ctx, (tx) =>
      evidenceService.record(tx, {
        tenantId: source.g.tenantId,
        actorType: source.g.ctx.actorType,
        actorId: source.g.ctx.actorId,
        action: 'document.download',
        resourceType: 'document',
        resourceId: source.document.id,
        after: {
          formSubmissionRevisionId: source.file.revisionId,
          documentVersionId: source.version.id,
        },
      }),
    );
    return new NextResponse(bytesResponseBody(bytes), {
      headers: {
        // Document metadata describes the latest version, not necessarily this
        // historical source. Never label old bytes with a later MIME/name.
        'content-type': 'application/octet-stream',
        'content-disposition':
          'attachment; filename="' + sanitizeFilenameForHeader(source.fileName) + '"',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    });
  } catch (error) {
    // Nicht verfügbare oder fremde Fassungen enden bewusst gleich (404).
    // F-05: Integritäts- und Datenbankfehler zusätzlich ins Log.
    if (!(
      error instanceof RevisionSourceUnavailableError ||
      error instanceof ForbiddenError ||
      error instanceof ActionError
    )) {
      log.warn(
        {
          component: 'form-revision-download',
          revisionFileId: id,
          errName: error instanceof Error ? error.name : typeof error,
          err: error instanceof Error ? error.message : String(error),
        },
        'form-revision-download: Fassung nicht lesbar',
      );
    }
    return new NextResponse(null, { status: 404 });
  }
}
