// =============================================================================
// Passwort-Hashes: argon2id (RFC 9106) aus node:crypto, gespeichert im
// PHC-Format `$argon2id$v=19$m=…,t=…,p=…$salz$hash`
//
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Hier liegen Parameter und Format. Gerechnet wird in der Web-Anwendung im
// Worker-Thread-Pool (apps/web: server/auth/password-hash-pool.ts); Skripte, die
// genau einen Hash brauchen (Seeds, Notfall-Reset), rufen hashPassword auf.
// =============================================================================

import { argon2, randomBytes } from 'node:crypto';

/**
 * 46 MiB, ein Durchlauf, eine Spur: die speicherstärkste der von OWASP als
 * gleichwertig genannten Einstellungen; Salz (128 Bit) und Hash (256 Bit) nach
 * RFC 9106 Abschnitt 4. Vorschlag, von der Kanzlei noch zu bestätigen; Messwerte
 * und was eine Änderung verlangt: docs/adr/0025-passwort-hashes-argon2id.md.
 */
export const ARGON2ID_PARAMETERS = {
  memory: 47_104,
  passes: 1,
  parallelism: 1,
  tagLength: 32,
} as const;

const SALT_BYTES = 16;
const VERSION = 19;
const PHC_ARGON2ID =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{22,86})$/;

/** Eingabe für `argon2id` aus node:crypto, ohne das Passwort. */
export interface Argon2idSettings {
  nonce: Uint8Array;
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
}

/** Aktuelle Parameter mit frischem Salz. */
export function newArgon2idSettings(): Argon2idSettings {
  return { ...ARGON2ID_PARAMETERS, nonce: randomBytes(SALT_BYTES) };
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replaceAll('=', '');
}

function phcPrefix(settings: Omit<Argon2idSettings, 'nonce' | 'tagLength'>): string {
  const { memory, passes, parallelism } = settings;
  return `$argon2id$v=${VERSION}$m=${memory},t=${passes},p=${parallelism}$`;
}

export function encodeArgon2id(settings: Argon2idSettings, tag: Uint8Array): string {
  return `${phcPrefix(settings)}${base64(settings.nonce)}$${base64(tag)}`;
}

/** null, wenn der gespeicherte Wert kein argon2id-Hash ist. */
export function decodeArgon2id(
  hash: string,
): { settings: Argon2idSettings; tag: Uint8Array } | null {
  const match = PHC_ARGON2ID.exec(hash);
  if (!match) return null;
  const tag = Buffer.from(match[5]!, 'base64');
  return {
    settings: {
      nonce: Buffer.from(match[4]!, 'base64'),
      memory: Number(match[1]),
      passes: Number(match[2]),
      parallelism: Number(match[3]),
      tagLength: tag.length,
    },
    tag,
  };
}

/** Anderes Verfahren oder andere Parameter als die aktuellen. */
export function isOutdatedPasswordHash(hash: string): boolean {
  return !hash.startsWith(phcPrefix(ARGON2ID_PARAMETERS));
}

/** Ein neuer Hash außerhalb der Web-Anwendung (Seeds, Notfall-Reset). */
export function hashPassword(password: string): Promise<string> {
  const settings = newArgon2idSettings();
  return new Promise((resolve, reject) => {
    argon2('argon2id', { ...settings, message: password }, (error, tag) => {
      if (error) reject(error);
      else resolve(encodeArgon2id(settings, tag));
    });
  });
}
