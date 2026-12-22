// Rücksprungziel nach der Anmeldung (V-4), eine Regel für Kanzlei und Portal.
// Eigenes Modul ohne Abhängigkeiten: Proxy, Anmeldeseiten, Actions, Routen und
// geschützte Seiten prüfen das Ziel hier.

export type LoginSurface = 'staff' | 'portal';

export const DEFAULT_RETURN_TO: Record<LoginSurface, string> = {
  staff: '/staff/dashboard',
  portal: '/portal/dashboard',
};

/** Längstes Rücksprungziel, das die Portal-Anmeldung annimmt. */
export const PORTAL_RETURN_TO_MAX = 500;

// Reservierte Adresse (RFC 2606), nur zum Auflösen relativer Pfade.
const RESOLVE_BASE = 'https://return-to.invalid';

/**
 * Nur Seiten der eigenen Oberfläche samt Query, sonst deren Dashboard. Geprüft
 * und zurückgegeben wird der Pfad, den der Browser aus der Angabe macht: Er
 * löst Punktsegmente auf und entfernt Zeilenumbrüche, sodass
 * `/staff/..//host` sonst die Oberfläche verließe.
 */
export function safeReturnTo(surface: LoginSurface, raw: unknown): string {
  const prefix = `/${surface}/`;
  if (typeof raw !== 'string' || !raw.startsWith(prefix) || raw.includes('\\')) {
    return DEFAULT_RETURN_TO[surface];
  }
  // Ein Pfad mit führendem Schrägstrich lässt sich immer auflösen.
  const url = new URL(raw, RESOLVE_BASE);
  if (url.origin !== RESOLVE_BASE || !url.pathname.startsWith(prefix)) {
    return DEFAULT_RETURN_TO[surface];
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
