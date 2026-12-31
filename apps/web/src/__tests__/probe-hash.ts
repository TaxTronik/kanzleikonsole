import { encodeArgon2id, newArgon2idSettings } from '@taxtronik/crypto/password-hash';

/**
 * Gespeicherter Hash im aktuellen Format, an dem Vergleichsattrappen das Passwort
 * wiedererkennen. Gerechnet wird nichts; echte Hashes prüft password-hash-pool.test.ts.
 */
export function probeHash(password: string): string {
  const settings = { ...newArgon2idSettings(), nonce: new Uint8Array(16) };
  return encodeArgon2id(settings, Buffer.from(password));
}
