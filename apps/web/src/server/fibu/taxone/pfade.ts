// =============================================================================
// Basis-Pfade der taxone-Oberflächen (F6, ADR 0016). Eine Stelle für Layout,
// Seiten, Aktionen und Routen; `@taxone/ui` baut daraus alle Links
// (`taxonePaths(basePath, apiBasePath)`).
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

/** taxone der Mandantin im Portal. */
export const TAXONE_PORTAL_BASE = '/portal/taxone';

/**
 * Datei-Routen der Mandantin (Belegdateien, Eingang, Logo, Vorschau,
 * Kontenexport). Der Pfad nennt den Mandanten, den die Seite zeigt; die Route
 * vergleicht ihn mit der Sitzung (`fibuPortalRoute`, server/fibu/route.ts).
 */
export function taxonePortalApi(angezeigterMandant: string): string {
  return `/api/portal/taxone/${encodeURIComponent(angezeigterMandant)}`;
}

/** taxone-Bereich der Kanzlei in der Mandantenakte. */
export function taxoneKanzleiBasis(mandantId: string): string {
  return `/staff/clients/${encodeURIComponent(mandantId)}/taxone`;
}

/** Abschnitt „Bankkonten“ auf der ersten Seite dieses Bereichs. */
export const BANKKONTEN_ANKER = 'bankkonten';

/** Dort richtet die Kanzlei das Bankkonto für Kontoauszüge ein (FIBU-BANK-001). */
export function bankkontenHref(mandantId: string): string {
  return `${taxoneKanzleiBasis(mandantId)}#${BANKKONTEN_ANKER}`;
}

/** Betriebe und ihr Beginnmonat (FIBU-UNIT-001). */
export function betreuungHref(mandantId: string): string {
  return `${taxoneKanzleiBasis(mandantId)}/betreuung`;
}
