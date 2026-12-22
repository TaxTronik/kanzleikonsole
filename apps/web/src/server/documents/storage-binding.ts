/**
 * DOC-VERSION-IMMUTABILITY-001: Reicht der Verweis auf das Speicherobjekt, um
 * genau diese Fassung zu lesen? Geschützte Fassungen brauchen eine konkrete
 * Objektversion. Ungeschützte liegen im nicht versionierten Bucket `general`;
 * dort vergibt S3 keine. Ihr Schlüssel wird nur einmal beschrieben, und jeder
 * Abruf prüft Größe und SHA-256. Eine leere Kennung ist keine Version.
 */
export function storageObjectBound(version: {
  immutable: boolean;
  storageVersionId: string | null;
}): boolean {
  if (version.storageVersionId === null) return !version.immutable;
  return version.storageVersionId.trim() !== '';
}
