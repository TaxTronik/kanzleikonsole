// App-proxied Upload (kein presigned-direct): Browser POSTet multipart,
// die App streamt intern zu SeaweedFS. Object-Store nie öffentlich.
//
// DOC-UPLOAD-JOURNAL-001: Feature-Freigabe vor dem Object-Write und erneut in
// der Commit-Transaktion. Das Dokument entsteht ungeprüft; Ablage, Virenprüfung und
// das Ereignis für n8n schließt der Worker ab (documents/portal-upload.ts).
import { NextResponse, type NextRequest } from 'next/server';
import { portalBaseUrl } from '@taxtronik/config';
import { getClientIp, checkPortalWriteLimit } from '@/server/rate-limit';
import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { portalAuth } from '@/server/auth/portal';
import { assertSameOrigin } from '@/server/http/assert-same-origin';
import {
  parseMultipartUpload,
  storageCommitErrorResponse,
} from '@/server/documents/upload-helpers';
import { JournaledUploadError } from '@/server/documents/journaled-upload';
import { createUncheckedDocumentTx, runPortalUpload } from '@/server/documents/portal-upload';
import { evidenceService } from '@/server/container';
import { readPortalFeaturesTx } from '@/server/settings/portal-features';
import { DOCUMENT_TITLE_LIMIT } from '@/lib/document-file-name';
import { PROFILE_SWITCHED, shownClientOf } from '@/lib/shown-client';
import { log } from '@/server/logger';

const Schema = z.object({
  title: z.string().min(1).max(DOCUMENT_TITLE_LIMIT),
  mimeType: z.string().min(1).max(255).default('application/octet-stream'),
});

class PortalUploadDisabledError extends Error {}

/** Gemeinsame Vor- und Nachprüfung (K-06): F2-Feature-Flag für Portal-Uploads. */
async function checkPortalUploadTx(tx: TxClient, tenantId: string): Promise<void> {
  const features = await readPortalFeaturesTx(tx, tenantId);
  if (!features.documentUpload) throw new PortalUploadDisabledError();
}

export async function POST(req: NextRequest) {
  // CSRF-Defense-in-Depth (zusätzlich zu SameSite=lax): Cross-Origin-POSTs
  // ablehnen, bevor irgendetwas gepuffert oder authentifiziert wird.
  // Portal-Surface → Mandanten-Domain (portalBaseUrl, Fallback NEXTAUTH_URL).
  const csrf = assertSameOrigin(req, portalBaseUrl);
  if (csrf) return csrf;

  const session = await portalAuth();
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // Befund 13: Rate-Limit analog zu den Portal-Write-Actions (S4-Backstop) —
  // Uploads sättigen sonst Storage + Virenprüfung ohne jede Begrenzung.
  const rl = await checkPortalWriteLimit(session.user.contactId);
  if (!rl.ok) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: rl.retryAfter }, { status: 429 });
  }

  // Multipart-Body wird zentral am echten Stream begrenzt; das greift auch
  // ohne Content-Length und bei chunked Transfer-Encoding.
  const upload = await parseMultipartUpload(req);
  if (!upload.ok) return upload.response;
  const { form, file } = upload;

  const { tenantId, contactId, clientId } = session.user;
  // Die Sitzung gilt für alle Tabs: Nach einem Profilwechsel in einem anderen Tab
  // gehört die Datei nicht in die Akte des neuen Mandanten.
  if (shownClientOf(form) !== clientId) {
    return NextResponse.json(
      { error: 'profile_switched', message: PROFILE_SWITCHED },
      { status: 409 },
    );
  }

  const parsed = Schema.safeParse({
    title: form.get('title'),
    mimeType: form.get('mimeType') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: 'validation', issues: parsed.error.issues }, { status: 400 });
  }

  const { title, mimeType } = parsed.data;

  const context = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  try {
    const documentId = await runPortalUpload({
      tenantId,
      runTx: (fn) => withTenantContext(context, fn),
      // F2: Feature-Flag-Guard für Portal-Document-Upload.
      check: (tx) => checkPortalUploadTx(tx, tenantId),
      readBytes: async () => Buffer.from(await file.arrayBuffer()),
      storage: { tier: 'NONE', classification: 'GENERAL' },
      eintragen: async (tx, { prepared }) => {
        const { documentId } = await createUncheckedDocumentTx(tx, {
          documentData: {
            tenantId,
            clientId,
            title,
            classification: 'GENERAL',
            // Vom Mandanten selbst hochgeladen (Portal-Upload / Anforderungs-
            // Antwort) → automatisch geteilt, sonst sähe er seinen eigenen
            // Upload nicht mehr. sharedByStaff bleibt null (client-originiert).
            sharedWithClientAt: new Date(),
            // E3 (K-T02): Eingangsweg, unveränderlich ab dem Anlegen.
            origin: 'PORTAL_UPLOAD',
          },
          prepared,
          // M-2: Ein erkanntes Format schlägt die Angabe des Browsers. Wer text/html
          // als image/jpeg meldet, bekommt den echten Typ gespeichert.
          mimeType: prepared.detectedMime ?? mimeType,
          createdById: contactId,
        });
        await evidenceService.record(tx, {
          tenantId,
          actorType: 'CLIENT_CONTACT',
          actorId: contactId,
          action: 'document.upload',
          resourceType: 'document',
          resourceId: documentId,
          after: {
            title,
            classification: 'GENERAL',
            clientId,
            sha256: prepared.sha256.toString('hex'),
            source: 'portal',
          },
          ip: getClientIp(req.headers),
          userAgent: req.headers.get('user-agent'),
        });
        return documentId;
      },
    });
    return NextResponse.json({ ok: true, documentId });
  } catch (error) {
    return uploadErrorResponse(error, tenantId);
  }
}

function uploadErrorResponse(error: unknown, tenantId: string): NextResponse {
  const phase = error instanceof JournaledUploadError ? error.phase : null;
  const cause = error instanceof JournaledUploadError ? error.cause : error;
  // Kein Roh-Message-Leak: ein deaktiviertes Feature (oder ein Fehler beim
  // Lesen der Freigabe) liefert eine generische, stabile Antwort.
  if (phase === 'check' || cause instanceof PortalUploadDisabledError) {
    return NextResponse.json({ error: 'feature_disabled' }, { status: 403 });
  }
  if (phase === 'prepare' || phase === 'store') {
    // Befund 12: Mapping zentral (war 3× wortgleich kopiert).
    return storageCommitErrorResponse(cause);
  }
  // Ohne Zeile räumt der Worker die Datei aus dem Eingang.
  log.error(
    {
      component: 'portal-documents-commit',
      tenantId,
      phase,
      err: (cause as Error)?.message ?? null,
    },
    'portal-documents-commit: Upload fehlgeschlagen',
  );
  return NextResponse.json({ error: 'database_commit_failed' }, { status: 500 });
}
