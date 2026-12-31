// =============================================================================
// Passwortprüfung der Staff-Anmeldung (S-09)
//
// Jeder Passwortversuch kostet dieselbe Rechenzeit — auch bei unbekannter
// Kanzlei, unbekanntem, deaktiviertem, gesperrtem oder Hardware-only-Konto und
// bei erschöpftem Passwortkontingent (S-03). Dann wird gegen einen Dummy-Hash
// derselben Kosten verglichen, und alle diese Fälle liefern dieselbe Meldung wie
// ein falsches Passwort. Kehrten sie vor dem Vergleich zurück, verrieten
// Antwortzeit und Meldung gültige E-Mail-Adressen.
//
// Neue Hashes sind argon2id. Solange sich noch ein Konto mit einem bcrypt-Hash
// anmelden kann, läuft zu jedem Versuch, gleich welches Konto, ein argon2id- und
// ein bcrypt-Vergleich: Ein einzelner Vergleich dauerte bei einem alten Hash
// länger als bei einem unbekannten Konto. Die Anmeldung erneuert den alten Hash
// (staff-login.ts); mit dem letzten entfällt der bcrypt-Vergleich.
//
// Vergleiche und neue Hashes laufen nicht im Haupt-Thread, sondern im begrenzten
// Worker-Thread-Pool (password-hash-pool.ts). Ist er ausgelastet oder gestört,
// werfen alle Funktionen hier dessen ActionError.
// =============================================================================

import { randomBytes } from 'node:crypto';
import {
  ARGON2ID_PARAMETERS,
  encodeArgon2id,
  newArgon2idSettings,
} from '@taxtronik/crypto/password-hash';
import { comparePasswordHash, hashPassword, hashPasswords } from './password-hash-pool';

/**
 * argon2id-Hash mit den aktuellen Parametern, zu dem niemand ein Passwort kennt:
 * Der Hashwert ist zufällig. Er dient nur dazu, ohne zulässiges Konto dieselbe
 * Rechenzeit aufzuwenden.
 */
export const DUMMY_PASSWORD_HASH = encodeArgon2id(
  newArgon2idSettings(),
  randomBytes(ARGON2ID_PARAMETERS.tagLength),
);

/** Dasselbe für bcrypt mit den früheren Kosten 12 (Hash eines verworfenen Zufallswerts). */
export const DUMMY_BCRYPT_HASH = '$2b$12$YqNAPis4moX.IRJiLSJlRO1PZtpLTI8WKhBeRBeD.xplBL1EUvNwO';

/** Alle bcrypt-Fassungen beginnen so (`$2a$`, `$2b$`, `$2y$`). */
export const BCRYPT_HASH_PREFIX = '$2';

interface PasswordLoginState {
  active: boolean;
  hardwareOnlyEnabledAt: Date | null;
  lockedUntil: Date | null;
}

/**
 * Hardware-only ist eine serverseitige Kontoeigenschaft; weder Passwort noch
 * TOTP, Backup-Code oder DEV_SKIP_TOTP sind dann ein Fallback. Eine aktive
 * Sperre läuft regulär aus.
 */
export function passwordAuthenticationBlocked(
  account: Pick<PasswordLoginState, 'hardwareOnlyEnabledAt' | 'lockedUntil'>,
): boolean {
  return (
    Boolean(account.hardwareOnlyEnabledAt) ||
    Boolean(account.lockedUntil && account.lockedUntil > new Date())
  );
}

/** Das Konto, wenn es sich per Passwort anmelden darf, sonst null. */
export function passwordLoginAccount<T extends PasswordLoginState>(account: T | null): T | null {
  return account && account.active && !passwordAuthenticationBlocked(account) ? account : null;
}

/** Hash eines neuen Staff-Passworts. */
export function hashStaffPassword(password: string): Promise<string> {
  return hashPassword(password);
}

/** Hashes neuer Backup-Codes in derselben Reihenfolge. */
export function hashStaffBackupCodes(codes: readonly string[]): Promise<string[]> {
  return hashPasswords(codes);
}

/** Passwortabfrage einer bereits angemeldeten Person (Profil, Wiederherstellung). */
export function compareStaffPassword(password: string, passwordHash: string): Promise<boolean> {
  return comparePasswordHash(password, passwordHash);
}

/**
 * Vergleicht mit dem Hash des zulässigen Kontos oder, ohne ein solches, mit
 * DUMMY_PASSWORD_HASH; bei `bcryptInUse` läuft zusätzlich ein bcrypt-Vergleich,
 * notfalls mit DUMMY_BCRYPT_HASH. true nur für ein zulässiges Konto mit passendem
 * Passwort. Ist der Pool ausgelastet oder gestört, wirft er
 * PasswordHashPoolSaturatedError bzw. PasswordHashPoolUnavailableError.
 */
export async function verifyStaffPassword(
  password: string,
  account: { passwordHash: string } | null,
  bcryptInUse: boolean,
): Promise<boolean> {
  const hash = account?.passwordHash ?? DUMMY_PASSWORD_HASH;
  const isBcrypt = hash.startsWith(BCRYPT_HASH_PREFIX);
  const [current, legacy] = await Promise.all([
    comparePasswordHash(password, isBcrypt ? DUMMY_PASSWORD_HASH : hash),
    (bcryptInUse || isBcrypt) && comparePasswordHash(password, isBcrypt ? hash : DUMMY_BCRYPT_HASH),
  ]);
  return account !== null && (isBcrypt ? legacy : current);
}
