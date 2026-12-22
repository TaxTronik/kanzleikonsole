// =============================================================================
// TOTP-Replay-Schutz (H5)
//
// verifyTotpCode (totp.ts) akzeptiert jeden Code innerhalb des laufenden
// 30-s-Fensters und je eines Fensters davor und danach. Ein per
// Shoulder-Surfing oder Mitm abgefangener Code könnte in dieser Zeit ein
// zweites Mal genutzt werden.
//
// Fix: jeder erfolgreich verifizierte Code wird pro (staffId, code) in Redis
// für 90 s als „spent" markiert. Zweiter Login-Versuch mit demselben
// Code → reject.
//
// Fail-Mode bei Redis-Ausfall: fail-CLOSED. TOTP-Replay-Schutz ist Security-
// kritisch — bei Redis-Downtime wird TOTP-Login blockiert. Akzeptabel, weil
// die meisten Compliance-Operationen Redis ohnehin brauchen (Rate-Limit,
// Nonce-Store, Revocation).
// =============================================================================

// L-5: Singleton-Redis.
import { log } from '@/server/logger';
import { getRedis } from '@/server/redis';

// So lange gilt ein Code höchstens: sein 30-s-Fenster und je ein Fenster davor
// und danach (TOTP_TOLERANCE_SEC in totp.ts).
const TOTP_REPLAY_TTL_SEC = 90;

/**
 * Markiert (staffId, code) als verwendet. Returnt:
 *  - true beim ersten Mal (Login darf passieren)
 *  - false beim Replay (Login muss abgewiesen werden)
 *  - null bei Redis-Ausfall (Caller entscheidet — empfohlen: fail-closed)
 */
export async function consumeTotpCode(staffId: string, code: string): Promise<boolean | null> {
  const r = getRedis();
  if (!r) return null;
  try {
    const result = await r.set(
      `totp-used:${staffId}:${code}`,
      '1',
      'EX',
      TOTP_REPLAY_TTL_SEC,
      'NX',
    );
    return result === 'OK';
  } catch (e) {
    log.warn({ component: 'totp-replay', err: (e as Error).message }, 'consume failed');
    return null;
  }
}
