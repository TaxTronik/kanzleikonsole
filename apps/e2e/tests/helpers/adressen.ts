// Kanzlei und Mandantenportal sind im Betrieb und in CI zwei Prozesse unter zwei
// Adressen (docs/adr/0027). Relative Pfade gehen über `baseURL` an die Kanzlei, Wege
// des Portals brauchen `portalUrl`. Der Entwicklungsserver bedient beide unter einer
// Adresse; playwright.config.ts setzt beide Variablen.

export const KANZLEI_URL = process.env['E2E_BASE_URL'] ?? 'http://localhost:3000';
export const PORTAL_URL = process.env['E2E_PORTAL_BASE_URL'] ?? KANZLEI_URL;
export const GETRENNTE_PROZESSE = PORTAL_URL !== KANZLEI_URL;

/** Adresse eines Wegs, den der Portalprozess bedient. */
export const portalUrl = (pfad: string): string => `${PORTAL_URL}${pfad}`;
