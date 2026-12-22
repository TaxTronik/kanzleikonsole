// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
//
// Dateityp einer Dokumentversion. Jede Fassung trägt den beim Upload erkannten
// Typ ihrer eigenen Bytes (document_version.mime_type). Bestandsversionen ohne
// Wert fallen auf den Typ des Dokuments zurück; er stammt aus der ersten Fassung
// und ändert sich durch neue Fassungen nicht.
//
// Ohne Abhängigkeiten, damit Web, Worker und Client-Komponenten dieselbe Regel
// verwenden (Import über @taxtronik/db/document-version-mime).

export function documentVersionMime(
  document: { mimeType: string },
  version: { mimeType: string | null } | null | undefined,
): string {
  return version?.mimeType ?? document.mimeType;
}
