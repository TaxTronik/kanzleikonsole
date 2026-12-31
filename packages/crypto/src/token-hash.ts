import { createHash } from 'node:crypto';

/**
 * SHA-256 (hex) eines zufälligen Zugangstokens. Gespeichert und gesucht wird
 * immer nur dieser Wert; der Klartext steht allein im Link. Für Passwörter
 * ungeeignet: Der schnelle Hash genügt nur bei zufälligen Werten.
 */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
