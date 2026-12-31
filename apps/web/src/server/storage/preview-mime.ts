// =============================================================================
// MIME-Whitelist für `Content-Disposition: inline`.
//
// Hintergrund: Beim Upload validiert das Schema nur, dass `mimeType` ein
// beliebiger String ist. Ein böser Mandant könnte text/html hochladen und
// dann über die Preview-URL ausführen lassen — wenn S3-Endpoint und App
// dieselbe Origin teilen, ist das Stored-XSS. Selbst bei separater Origin
// ist es ein Phishing-Vektor.
//
// Strategie: nur PDF, Bilder und Plain-Text inline ausliefern. Alles andere
// erzwingt `attachment`, damit der Browser herunterlädt statt rendert.
// =============================================================================

import { sanitizeFilenameForHeader } from '@taxtronik/storage';
import { filenameWithExtension } from '@/lib/document-file-name';
import { deliveredPreviewKind } from '@/components/document-preview-kind';

export { filenameWithExtension };

/** Längengrenze aus sanitizeFilenameForHeader (@taxtronik/storage). */
const MAX_HEADER_FILE_NAME = 200;

// Bewusst NICHT enthalten:
//  - text/html, application/xhtml+xml — würden gerendert werden
//  - image/svg+xml — kann <script> ausführen
//  - application/javascript, application/xml mit Stylesheet — XSS-Risiko
const INLINE_MIME_WHITELIST = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/plain',
]);

/** Der Typ sagt nichts über den Inhalt; dann dürfen Titel und Herkunft entscheiden. */
const UNTYPED = new Set<string | null>([null, 'application/octet-stream', 'binary/octet-stream']);

function normalizedMimeType(
  mimeType: string | null | undefined,
  fileName?: string | null,
): string | null {
  const normalized = mimeType?.split(';')[0]?.trim().toLowerCase() || null;
  if (
    normalized === 'application/pdf' ||
    normalized === 'application/x-pdf' ||
    normalized === 'application/acrobat' ||
    normalized === 'applications/vnd.pdf' ||
    normalized === 'application/vnd.pdf'
  ) {
    return 'application/pdf';
  }
  if (UNTYPED.has(normalized) && fileName?.trim().toLowerCase().endsWith('.pdf')) {
    return 'application/pdf';
  }
  return normalized;
}

export function isInlineSafeMime(
  mimeType: string | null | undefined,
  fileName?: string | null,
): boolean {
  const normalized = normalizedMimeType(mimeType, fileName);
  if (!normalized) return false;
  return INLINE_MIME_WHITELIST.has(normalized);
}

export function isLikelyPoaPdf(input: {
  title?: string | null;
  classification?: string | null;
  isPoaDocument?: boolean | null;
}): boolean {
  if (input.isPoaDocument) return true;
  const title = input.title?.toLowerCase() ?? '';
  return input.classification === 'GOBD_CONTRACT' && title.includes('vollmacht');
}

export function effectiveDocumentMime(input: {
  mimeType: string | null | undefined;
  title?: string | null;
  classification?: string | null;
  isPoaDocument?: boolean | null;
}): string {
  // Nur wo der Typ fehlt: Eine neue Fassung als Word-Datei oder Scan ist kein PDF.
  if (UNTYPED.has(normalizedMimeType(input.mimeType)) && isLikelyPoaPdf(input)) {
    return 'application/pdf';
  }
  return previewContentType(input.mimeType ?? '', input.title);
}

/**
 * Typ, aus dem der Dateiname seine Endung erhält. Ausgeliefert wird alles
 * außerhalb der Inline-Whitelist als `application/octet-stream`; die Endung
 * richtet sich dann nach dem gespeicherten Typ, sonst verlören Office-, CSV-,
 * ZIP- und TIFF-Dateien sie. Vollmachten ohne gespeicherten Typ gelten als PDF.
 */
export function downloadNameMime(input: {
  mimeType: string | null | undefined;
  title?: string | null;
  classification?: string | null;
  isPoaDocument?: boolean | null;
}): string | null {
  const delivered = effectiveDocumentMime(input);
  return delivered === 'application/octet-stream' ? (input.mimeType ?? null) : delivered;
}

/**
 * Ob der Vorschaudialog die Datei darstellt; er wählt nach ausgeliefertem,
 * ersatzweise nach gespeichertem Typ. Ohne Darstellung bleibt nur der Download.
 */
export function hasInlinePreview(input: {
  mimeType: string;
  title: string;
  classification?: string | null;
}): boolean {
  return deliveredPreviewKind(effectiveDocumentMime(input), input.mimeType, input.title) !== null;
}

/** Sichere Fassung des Dateinamens; der Sanitizer kürzt lange Titel, die Endung bleibt. */
function headerFileName(fileName: string, mimeType: string | null | undefined): string {
  const complete = filenameWithExtension(fileName, mimeType);
  const safe = sanitizeFilenameForHeader(complete);
  const extension = /\.[a-z0-9]{1,8}$/i.exec(complete)?.[0];
  if (!extension || safe.endsWith(extension)) return safe;
  return `${safe.slice(0, MAX_HEADER_FILE_NAME - extension.length)}${extension}`;
}

/**
 * Header für einen Download, dessen Inhalt nicht im Browser gerendert werden darf.
 * `fileName` erhält die Endung zum gespeicherten Typ.
 */
export function attachmentDisposition(
  fileName: string,
  mimeType: string | null | undefined,
): string {
  return `attachment; filename="${headerFileName(fileName, mimeType)}"`;
}

/**
 * Liefert den Content-Disposition-Header für Preview-Responses. Wenn die
 * MIME-Type nicht in der Inline-Whitelist ist, wird `attachment` erzwungen,
 * sodass der Browser herunterlädt statt rendert.
 */
export function previewDisposition(mimeType: string, fileName: string): string {
  // N6: identische Sanitizer-Whitelist wie storage/service.ts
  // (sanitizeFilenameForHeader) — vorher strippte preview-mime nur \r\n",
  // service strippte zusätzlich Backslash + Control-Chars. Jetzt eine Quelle.
  const safeName = headerFileName(fileName, mimeType);
  const mode = isInlineSafeMime(mimeType, fileName) ? 'inline' : 'attachment';
  return `${mode}; filename="${safeName}"`;
}

/**
 * Wenn die MIME-Type unsicher ist, fällt der Content-Type auf
 * `application/octet-stream` zurück — verhindert, dass der Browser
 * trotz attachment beim Direkt-Aufruf der Signed-URL den Header
 * ignoriert und doch rendert.
 */
export function previewContentType(mimeType: string, fileName?: string | null): string {
  const normalized = normalizedMimeType(mimeType, fileName);
  return normalized && isInlineSafeMime(normalized, fileName)
    ? normalized
    : 'application/octet-stream';
}

/**
 * Zusätzliche Sicherheits-Header für die Stream-Response (Audit 2026-06
 * Befund 4): `text/plain` wird inline ausgeliefert und hängt sonst allein an
 * `X-Content-Type-Options: nosniff` — würde der Browser den Inhalt doch als
 * HTML interpretieren, wäre das Stored-XSS. `CSP: sandbox` nimmt dem Dokument
 * Skript-Ausführung und gibt ihm eine opaque Origin (keine Cookies/Storage
 * der App), egal wie der Browser den Inhalt deutet.
 *
 * Bewusst NUR für text/plain: PDFs brauchen den (teils geprivilegierten)
 * Browser-Viewer, den `sandbox` je nach Browser und Version blockieren kann;
 * Bilder sind magic-byte-validiert und führen nichts aus. Beide erhalten die
 * CSP aus lib/datei-csp.ts.
 */
export function previewSecurityHeaders(
  mimeType: string,
  fileName?: string | null,
): Record<string, string> {
  const normalized = normalizedMimeType(mimeType, fileName);
  if (normalized === 'text/plain') {
    return { 'content-security-policy': 'sandbox' };
  }
  return {};
}
