// =============================================================================
// Session-Revocation (S11)
//
// Hintergrund: JWT-Sessions sind stateless — ohne zusätzlichen Speicher gibt
// es keinen sofortigen Server-Revoke. Bei Compliance-Vorfällen (kompromittierter
// Account, Datenschutzfall, fristlose Kündigung) müssen Tokens trotzdem sofort
// ungültig werden — Warten bis 24h-Ablauf ist nicht akzeptabel.
//
// Portalsitzungen stehen in der Datenbank und enden dort (portal-session.ts).
//
// Ansatz: pro Person wird in Redis ein Timestamp gespeichert. Tokens,
// deren ursprünglicher Anmeldezeitpunkt (`sessionIssuedAt`) VOR diesem
// Timestamp liegt, gelten als revoked. Cookie-Erneuerungen
// dürfen diesen Vergleichszeitpunkt nicht verschieben.
// Granularität: "logout all sessions for user" — kein Per-Token-Revoke.
//
// Lese- und Schreibpfade sind fail-closed: Ist Redis nicht belastbar
// erreichbar, darf weder ein Widerruf als erfolgreich bestaetigt noch ein
// bestehendes Token als gueltig behandelt werden.
// =============================================================================

// L-5: Singleton-Redis.
import {
  advanceSessionRevocation,
  isIssuedBeforeRevocation,
  readSessionRevocationState,
  readSessionRevocationTimestamp,
  SessionRevocationUnavailableError,
} from '@taxtronik/crypto/session-revocation';
import { log } from '@/server/logger';
import { getRedis } from '@/server/redis';
import { SESSION_MAX_AGE_SECONDS } from './session-factory';

// Lua-Skript (monoton, ACCESS-TENANT-RLS-001), Key-Schema, TTL und Fehlerklasse
// liegen in @taxtronik/crypto. Hier bleiben nur der Redis-Singleton und das Logging.
export { SessionRevocationUnavailableError };

/**
 * Markiert alle bisher ausgestellten Sessions für userId als revoked.
 * Wird typischerweise aufgerufen bei:
 *  - Account-Deaktivierung
 *  - Rollen-Reduktion
 *  - Passwort-Reset
 *  - Admin-Aktion „alle Sessions ausloggen"
 */
export async function revokeAllSessions(userId: string): Promise<void> {
  try {
    await advanceSessionRevocation(getRedis(), userId);
  } catch (e) {
    const cause = (e as Error).cause;
    log.warn(
      { component: 'revocation', err: ((cause as Error | undefined) ?? (e as Error)).message },
      'revoke failed',
    );
    throw e;
  }
}

/**
 * Liefert den ms-Timestamp, ab dem Tokens für userId als revoked
 * gelten. 0 = keine Revocation aktiv. Bei Redis-Ausfall wird abgebrochen;
 * `isTokenRevoked` behandelt diesen Zustand als widerrufen (fail-closed).
 */
export async function getRevocationTimestamp(userId: string): Promise<number> {
  try {
    return await readSessionRevocationTimestamp(getRedis(), userId);
  } catch (e) {
    const cause = (e as Error).cause;
    log.warn(
      { component: 'revocation', err: ((cause as Error | undefined) ?? (e as Error)).message },
      'revocation timestamp read failed',
    );
    throw e;
  }
}

/**
 * Prüft den ursprünglichen, signierten Anmeldezeitpunkt gegen den Widerruf.
 * Ein nicht lesbarer Widerrufsstand wird als
 * `SessionRevocationUnavailableError` weitergereicht: für Aufrufer, die
 * „widerrufen“ und „Redis nicht erreichbar“ unterscheiden müssen (Logout: kein
 * erneuter Widerruf durch ein widerrufenes Token, aber 503 bei Ausfall).
 */
export async function isTokenRevokedOrThrow(
  userId: string,
  tokenIatSec: number | undefined,
  tokenIatMs?: number,
): Promise<boolean> {
  let revokedMs: number;
  if (tokenIatMs === undefined) {
    revokedMs = await getRevocationTimestamp(userId);
  } else {
    const state = await readSessionRevocationState(getRedis(), userId);
    if (
      tokenIatSec === undefined ||
      tokenIatMs > state.nowMs ||
      Math.floor(state.nowMs / 1000) - tokenIatSec >= SESSION_MAX_AGE_SECONDS
    )
      return true;
    revokedMs = state.cutoffMs;
  }
  return isIssuedBeforeRevocation(revokedMs, tokenIatSec, tokenIatMs);
}

/**
 * Wie `isTokenRevokedOrThrow`, aber fail-closed: Ein nicht lesbarer
 * Widerrufsstand gilt als widerrufen.
 */
export async function isTokenRevoked(
  userId: string,
  tokenIatSec: number | undefined,
  tokenIatMs?: number,
): Promise<boolean> {
  try {
    return await isTokenRevokedOrThrow(userId, tokenIatSec, tokenIatMs);
  } catch (error) {
    if (error instanceof SessionRevocationUnavailableError) return true;
    throw error;
  }
}
