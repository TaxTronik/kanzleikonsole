// Rücksprungziel nach der Anmeldung (V-4), eine Regel für Kanzlei und Portal.
// Proxy, Anmeldeseiten, Actions, Routen und geschützte Seiten prüfen das Ziel hier.
import { istInterneAdresse, type Oberflaeche } from '@taxtronik/db/interne-adresse';

export type LoginSurface = Oberflaeche;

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
  if (typeof raw !== 'string' || !raw.startsWith(`/${surface}/`)) {
    return DEFAULT_RETURN_TO[surface];
  }
  // Ein Pfad mit führendem Schrägstrich lässt sich immer auflösen.
  const { pathname, search, hash } = new URL(raw, RESOLVE_BASE);
  const target = `${pathname}${search}${hash}`;
  return istInterneAdresse(surface, target) ? target : DEFAULT_RETURN_TO[surface];
}
