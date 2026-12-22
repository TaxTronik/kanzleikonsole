// Dateiname eines Dokuments: Endung aus dem gespeicherten Dateityp.
//
// Der Titel eines Dokuments ist ein Anzeigename; der Objektschlüssel endet immer
// auf `.bin`. Beim Upload kürzt `titleFromFileName` die Endung nur, wenn der
// gespeicherte Typ sie beim Download wieder liefert. Beim Ausliefern ergänzt
// `filenameWithExtension` sie. Beide Richtungen stehen deshalb hier zusammen.
//
// Ohne Server-Importe: Uploadformulare und Auslieferung nutzen dieselbe Tabelle.

interface FileKind {
  /** Endung, die der Download ergänzt. */
  extension: string;
  /** Endungen, die zu diesem Typ passen und stehen bleiben. */
  accepted?: readonly string[];
}

const TEXT_EXTENSIONS = [
  'text',
  'log',
  'csv',
  'tsv',
  'md',
  'json',
  'xml',
  'ini',
  'cfg',
  'yaml',
  'yml',
  'sql',
  'sta',
  'eml',
];

// ZIP-basierte Formate, die die Typerkennung nur als ZIP erkennt.
const ZIP_BASED_EXTENSIONS = [
  'odt',
  'ods',
  'odp',
  'odg',
  'ott',
  'ots',
  'xlsb',
  'xlsx',
  'xlsm',
  'docx',
  'docm',
  'pptx',
  'pptm',
  'epub',
  'jar',
];

const FILE_KINDS: Readonly<Record<string, FileKind>> = {
  'application/pdf': { extension: 'pdf' },
  'image/png': { extension: 'png' },
  'image/jpeg': { extension: 'jpg', accepted: ['jpeg', 'jpe', 'jfif'] },
  'image/gif': { extension: 'gif' },
  'image/webp': { extension: 'webp' },
  'image/tiff': { extension: 'tiff', accepted: ['tif'] },
  'image/bmp': { extension: 'bmp' },
  'image/heic': { extension: 'heic' },
  'image/heif': { extension: 'heif' },
  'text/plain': { extension: 'txt', accepted: TEXT_EXTENSIONS },
  'text/csv': { extension: 'csv', accepted: ['tsv', 'txt'] },
  'text/markdown': { extension: 'md', accepted: ['markdown'] },
  'application/xml': { extension: 'xml', accepted: ['xsd', 'xsl', 'xslt', 'xbrl'] },
  'application/json': { extension: 'json' },
  'application/rtf': { extension: 'rtf', accepted: ['doc'] },
  'message/rfc822': { extension: 'eml' },
  'application/vnd.ms-outlook': { extension: 'msg' },
  'application/zip': { extension: 'zip', accepted: ZIP_BASED_EXTENSIONS },
  'application/msword': { extension: 'doc', accepted: ['dot', 'rtf'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extension: 'docx',
    accepted: ['docm', 'dotx', 'dotm'],
  },
  // Windows meldet CSV-Dateien mit installiertem Excel als vnd.ms-excel.
  'application/vnd.ms-excel': { extension: 'xls', accepted: ['csv', 'xlt'] },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    extension: 'xlsx',
    accepted: ['xlsm', 'xltx', 'xltm'],
  },
  'application/vnd.ms-powerpoint': { extension: 'ppt', accepted: ['pps', 'pot'] },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    extension: 'pptx',
    accepted: ['pptm', 'ppsx', 'potx'],
  },
};

const MIME_ALIASES: Readonly<Record<string, string>> = {
  'application/x-pdf': 'application/pdf',
  'application/acrobat': 'application/pdf',
  'applications/vnd.pdf': 'application/pdf',
  'application/vnd.pdf': 'application/pdf',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/tif': 'image/tiff',
  'image/x-tiff': 'image/tiff',
  'image/x-ms-bmp': 'image/bmp',
  'text/xml': 'application/xml',
  'text/rtf': 'application/rtf',
  'text/x-markdown': 'text/markdown',
  'application/csv': 'text/csv',
  'application/x-csv': 'text/csv',
  'text/x-csv': 'text/csv',
  'application/x-zip': 'application/zip',
  'application/x-zip-compressed': 'application/zip',
};

function fileKind(mimeType: string | null | undefined): FileKind | undefined {
  const mime = mimeType?.split(';')[0]?.trim().toLowerCase();
  if (!mime) return undefined;
  return FILE_KINDS[MIME_ALIASES[mime] ?? mime];
}

/** Endungen, die im Titel für ein Dateiformat stehen, nicht etwa für „v1.2“. */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  ...Object.values(FILE_KINDS).flatMap((kind) => [kind.extension, ...(kind.accepted ?? [])]),
]);

/** Ob der Download diese Endung aus dem Dateityp selbst ergänzt (`.jpeg` und `.tif` eingeschlossen). */
function restoresExtension(kind: FileKind | undefined, extension: string): boolean {
  return (
    extension === kind?.extension ||
    (kind?.extension === 'jpg' && extension === 'jpeg') ||
    (kind?.extension === 'tiff' && extension === 'tif')
  );
}

function extensionOf(name: string): string | null {
  const match = /[^.]\.([a-z0-9]{1,8})$/i.exec(name);
  return match?.[1]?.toLowerCase() ?? null;
}

/**
 * Ergänzt die Endung zum gespeicherten Dateityp. Trägt der Name bereits eine
 * dazu passende Endung, bleibt er unverändert; ebenso bei unbekanntem Typ (kein
 * erratenes `.bin`).
 */
export function filenameWithExtension(name: string, mimeType: string | null | undefined): string {
  const base = name.trim() || 'download';
  const kind = fileKind(mimeType);
  if (!kind) return base;
  const present = extensionOf(base);
  if (present && (present === kind.extension || kind.accepted?.includes(present))) return base;
  return `${base}.${kind.extension}`;
}

/**
 * Titelvorschlag zu einer gewählten Datei. Die Endung entfällt nur, wenn der
 * Download genau sie aus dem Dateityp wieder ergänzt (Schreibvarianten wie
 * `.jpeg` und `.tif` eingeschlossen). In allen anderen Fällen, etwa `.msg` ohne
 * gemeldeten Typ oder `.odt`, bleibt sie im Titel und damit im Dateinamen.
 */
export function titleFromFileName(file: { name: string; type: string }): string {
  const present = extensionOf(file.name);
  if (!present || !restoresExtension(fileKind(file.type), present)) return file.name;
  return file.name.slice(0, -(present.length + 1));
}

/** Höchstlänge eines Dokumenttitels; Eingabefeld und Uploadrouten prüfen dieselbe. */
export const DOCUMENT_TITLE_LIMIT = 500;

function withinTitleLimit(title: string, extension: string): string {
  return `${title.slice(0, DOCUMENT_TITLE_LIMIT - extension.length)}${extension}`;
}

/**
 * Eingegebener Titel zur gewählten Datei. Kann der Download die Endung nicht aus
 * dem Dateityp ergänzen (siehe titleFromFileName), kommt sie an den Titel, sonst
 * ließe sich die Datei später nicht mehr öffnen.
 */
export function titleKeepingFileType(title: string, file: { name: string; type: string }): string {
  const present = extensionOf(file.name);
  if (!present || titleFromFileName(file) !== file.name) return title;
  return extensionOf(title) === present ? title : withinTitleLimit(title, `.${present}`);
}

/**
 * Titel nach einer neuen Fassung. Trägt der Titel noch die Endung der vorigen
 * Fassung oder ergibt der Dateityp nicht die der neuen Datei (`.odt`, `.msg`,
 * `.xlsm`), folgt der Titel wie beim ersten Upload der neuen Datei. Eine Endung,
 * die dem erkannten Typ widerspricht, zählt nicht.
 */
export function titleForNewVersion(title: string, file: { name: string; type: string }): string {
  const present = extensionOf(file.name);
  const kind = fileKind(file.type);
  if (!present) return title;
  const restored = restoresExtension(kind, present);
  if (kind && !restored && !kind.accepted?.includes(present)) return title;
  const delivered = extensionOf(filenameWithExtension(title, file.type));
  if (delivered === present || (restored && restoresExtension(kind, delivered ?? ''))) return title;

  const previous = extensionOf(title);
  const base =
    previous && KNOWN_EXTENSIONS.has(previous) ? title.slice(0, -(previous.length + 1)) : title;
  return restored ? base : withinTitleLimit(base, `.${present}`);
}
