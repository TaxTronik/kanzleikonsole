// =============================================================================
// Token-gestützte Auslieferung des zu unterzeichnenden PoA-PDFs an den externen
// Unterzeichner. Ausgeliefert wird ausschließlich der beim Versand gebundene
// Dokument-Snapshot.
//
// Zugriffsmodell = identisch zur Sign-Seite (loadPoaForSigning): nur der
// Signatur-Token (256-Bit-Secret in der Magic-Link-URL) autorisiert. Den
// Speicherort der versendeten Fassung nennt app.poa_signing_document allein zu
// diesem Token; eine Dokumentkennung nimmt die Route nicht entgegen. Alle
// Fehlerfälle → generische 404 (kein Token-Lebenszyklus-Leak).
//
// SICHERHEIT: Dieser Endpunkt liefert ein Dokument an einen NICHT
// eingeloggten Token-Inhaber aus. Vor Produktiv fachlich/security gegenlesen.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { getClientIp, checkIpOrGlobalLimit } from '@/server/rate-limit';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { streamVerifiedObject } from '@taxtronik/storage';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import {
  effectiveDocumentMime,
  previewContentType,
  previewDisposition,
  previewSecurityHeaders,
} from '@/server/storage/preview-mime';
import { signingLinkDocument } from '@/server/poa/signing-link';
import { mitDateiCsp } from '@/lib/datei-csp';

// Frische Response je Aufruf — eine NextResponse-Instanz ist nur EINMAL
// konsumierbar und darf nicht über Requests wiederverwendet werden.
const notFound = () => NextResponse.json({ error: 'not_found' }, { status: 404 });

export async function GET(req: NextRequest) {
  return mitDateiCsp(await dokument(req));
}

async function dokument(req: NextRequest): Promise<Response> {
  const token = req.nextUrl.searchParams.get('token') ?? '';
  if (!token) return notFound();

  // Rate-Limit wie der unauthentifizierte Token-Lookup in loadPoaForSigning.
  const rl = await checkIpOrGlobalLimit('poa-doc', getClientIp(req.headers), {
    max: 30,
    windowSec: 600,
  });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  // Eine Antwort für jeden Fall ohne Dokument (Link unbekannt, abgelaufen, widerrufen, Dokument
  // nicht freigegeben).
  const document = await signingLinkDocument(token);
  if (!document) return notFound();

  // Sichere Inline-Auslieferung: effectiveDocumentMime liefert für ein
  // PoA-Dokument ohne gespeicherten Typ application/pdf; previewDisposition und
  // previewContentType erzwingen die Inline-Whitelist (Nicht-PDF würde als
  // attachment heruntergeladen statt gerendert — kein Stored-XSS).
  const mime = effectiveDocumentMime({
    mimeType: documentVersionMime(
      { mimeType: document.documentMimeType },
      { mimeType: document.versionMimeType },
    ),
    title: document.title,
    classification: document.classification,
    isPoaDocument: true,
  });
  // R-05: Ausgeliefert werden nur Bytes, die Größe und SHA-256 der im
  // Signatur-Snapshot gebundenen Version entsprechen; eine Abweichung bricht
  // die Antwort ab (wie beim Dokument-Download).
  let obj: Awaited<ReturnType<typeof streamVerifiedObject>>;
  try {
    obj = await streamVerifiedObject(
      {
        bucket: document.storageBucket,
        key: document.storageKey,
        versionId: document.storageVersionId,
      },
      { sizeBytes: document.sizeBytes, sha256: document.sha256 },
    );
  } catch (error) {
    // Token und Snapshot sind hier bereits bestätigt; die Meldung verrät nichts darüber hinaus.
    return storageFailureResponse(error, { component: 'poa-sign-document', poaId: document.poaId });
  }
  const headers: Record<string, string> = {
    'content-type': previewContentType(mime, document.title),
    'content-disposition': previewDisposition(mime, document.title),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    ...previewSecurityHeaders(mime, document.title),
  };
  if (obj.contentLength !== null) headers['content-length'] = String(obj.contentLength);
  return new NextResponse(obj.body, { status: 200, headers });
}
