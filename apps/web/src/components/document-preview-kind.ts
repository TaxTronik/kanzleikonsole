const UNTYPED = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

function baseType(mimeType: string | null): string {
  return mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
}

/**
 * Nur Formate zulassen, deren Viewer keine fremden aktiven Inhalte in den
 * authentifizierten App-DOM übernimmt. DOCX fällt deshalb immer auf den
 * Download-Pfad zurück. Die Endung zählt nur, wenn der Typ nichts Genaueres
 * sagt: Eine neue Fassung kann hinter demselben Titel ein anderes Format haben.
 */
export function detectInlineOfficeKind(mimeType: string | null, fileName: string): 'xlsx' | null {
  const m = baseType(mimeType);
  if (m.includes('spreadsheetml.sheet')) return 'xlsx';
  const undecided = UNTYPED.has(m) || m === 'application/zip';
  return undecided && fileName.trim().toLowerCase().endsWith('.xlsx') ? 'xlsx' : null;
}

export type PreviewKind = 'pdf' | 'image' | 'markdown' | 'text' | 'xlsx';

/** Bildtypen der Inline-Whitelist (server/storage/preview-mime.ts); TIFF, HEIC und SVG fehlen dort. */
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/**
 * Darstellung einer Datei im Vorschaudialog, `null` ohne eigene Darstellung.
 * Dieselbe Entscheidung wählt den Zweig im Dialog und das Auge in den Listen;
 * getrennt gepflegt bot die Liste Typen an, für die der Dialog keinen Zweig hatte.
 *
 * Bewusst NICHT enthalten: `application/xml`. XRechnung-Dateien blieben sonst
 * ohne Darstellung („Keine Inline-Vorschau"), denn `application/xml` steht aus
 * XSS-Gründen nicht in der Inline-Whitelist (server/storage/preview-mime.ts).
 * Menschenlesbar ist bei diesen Rechnungen das ZUGFeRD-PDF derselben Rechnung.
 */
export function previewKind(mimeType: string | null, fileName: string): PreviewKind | null {
  const m = baseType(mimeType);
  const name = fileName.trim();
  const untyped = UNTYPED.has(m);
  if (m === 'text/markdown' || m === 'text/x-markdown') return 'markdown';
  // Browser melden Markdown oft ohne Typ oder als reinen Text.
  if ((untyped || m === 'text/plain') && /\.(md|markdown)$/i.test(name)) return 'markdown';
  if (INLINE_IMAGE_TYPES.has(m)) return 'image';
  if (m.endsWith('pdf') || (untyped && /\.pdf$/i.test(name))) return 'pdf';
  if (m === 'text/plain') return 'text';
  return detectInlineOfficeKind(mimeType, fileName);
}

/**
 * Darstellung aus beiden Angaben der Vorschau-Antwort: Der Transporttyp ist außerhalb
 * der Inline-Whitelist neutral, dann entscheidet der gespeicherte Typ der Fassung.
 */
export function deliveredPreviewKind(
  deliveredMime: string | null,
  storedMime: string | null,
  fileName: string,
): PreviewKind | null {
  const undecided = UNTYPED.has(baseType(deliveredMime));
  return previewKind(undecided && storedMime ? storedMime : deliveredMime, fileName);
}

/** Ob neben dem Download auch ein Auge angeboten wird: nur, wenn der Dialog etwas zeigt. */
export function canPreviewInline(mimeType: string | null, fileName: string): boolean {
  return previewKind(mimeType, fileName) !== null;
}
