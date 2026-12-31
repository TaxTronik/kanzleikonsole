/**
 * DOC-VERSION-IMMUTABILITY-001: Reicht der Verweis auf das Speicherobjekt, um
 * genau diese Fassung zu lesen? Geschützte Fassungen brauchen eine konkrete
 * Objektversion. Ältere ungeschützte haben keine: `general` war nicht versioniert.
 * Ihr Schlüssel wird nur einmal beschrieben, und jeder Abruf prüft Größe und
 * SHA-256. Eine leere Kennung ist keine Version.
 */
export function storageObjectBound(version: {
  immutable: boolean;
  storageVersionId: string | null;
}): boolean {
  if (version.storageVersionId === null) return !version.immutable;
  return version.storageVersionId.trim() !== '';
}
