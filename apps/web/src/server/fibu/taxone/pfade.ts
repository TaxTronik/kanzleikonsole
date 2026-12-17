// =============================================================================
// Basis-Pfade der taxone-Oberflächen (F6, ADR 0016). Eine Stelle für Layout,
// Seiten, Aktionen und Routen; `@taxone/ui` baut daraus alle Links
// (`taxonePaths(basePath, apiBasePath)`).
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

/** taxone der Mandantin im Portal. */
export const TAXONE_PORTAL_BASE = '/portal/taxone';

/** Datei-Routen der Mandantin (Belegdateien, Eingang, Logo, Vorschau, Kontenexport). */
export const TAXONE_PORTAL_API = '/api/portal/taxone';

/** taxone-Bereich der Kanzlei in der Mandantenakte. */
export function taxoneKanzleiBasis(mandantId: string): string {
  return `/staff/clients/${encodeURIComponent(mandantId)}/taxone`;
}
