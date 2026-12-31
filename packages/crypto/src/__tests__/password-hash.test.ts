// Fachkatalog: ACCESS-TENANT-RLS-001
import { argon2Sync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ARGON2ID_PARAMETERS,
  decodeArgon2id,
  encodeArgon2id,
  hashPassword,
  isOutdatedPasswordHash,
  newArgon2idSettings,
} from '../password-hash';

function matches(password: string, hash: string): boolean {
  const { settings, tag } = decodeArgon2id(hash)!;
  return argon2Sync('argon2id', { ...settings, message: password }).equals(tag);
}

// Bekanntes Ergebnis der Referenzimplementierung (phc-winner-argon2, src/test.c):
// „password“, Salz „somesalt“, 64 MiB, zwei Durchläufe, eine Spur.
const REFERENZ_TAG = '09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7';
const REFERENZ = `$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$${Buffer.from(REFERENZ_TAG, 'hex')
  .toString('base64')
  .replace('=', '')}`;

describe('argon2id im PHC-Format', () => {
  it('liest und bestätigt einen Hash der Referenzimplementierung', () => {
    const { settings, tag } = decodeArgon2id(REFERENZ)!;
    expect(settings).toMatchObject({ memory: 65_536, passes: 2, parallelism: 1, tagLength: 32 });
    expect(matches('password', REFERENZ)).toBe(true);
    expect(matches('differentpassword', REFERENZ)).toBe(false);
    expect(encodeArgon2id(settings, tag)).toBe(REFERENZ);
  });

  it('hasht mit den aktuellen Parametern, 128 Bit Salz und 256 Bit Hash', async () => {
    const hash = await hashPassword('Grüße 🔐 Kanzlei');
    expect(hash).toMatch(
      /^\$argon2id\$v=19\$m=47104,t=1,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    expect(matches('Grüße 🔐 Kanzlei', hash)).toBe(true);
    expect(matches('Grüsse 🔐 Kanzlei', hash)).toBe(false);
    expect(newArgon2idSettings().nonce).not.toEqual(newArgon2idSettings().nonce);
  });

  it('unterschreitet die von OWASP genannten Mindestwerte nicht', () => {
    // Speicher in KiB je Zahl der Durchläufe bei einer Spur.
    const mindestens: Record<number, number> = { 1: 47_104, 2: 19_456, 3: 12_288 };
    expect(ARGON2ID_PARAMETERS.memory).toBeGreaterThanOrEqual(
      mindestens[ARGON2ID_PARAMETERS.passes]!,
    );
  });

  it('veraltet sind bcrypt und andere Parameter, nicht der eigene Hash', async () => {
    expect(isOutdatedPasswordHash(REFERENZ)).toBe(true);
    expect(isOutdatedPasswordHash(`$2b$12$${'a'.repeat(53)}`)).toBe(true);
    expect(isOutdatedPasswordHash('')).toBe(true);
    expect(isOutdatedPasswordHash(await hashPassword('passwort'))).toBe(false);
  });

  it.each([
    ['bcrypt', `$2b$12$${'a'.repeat(53)}`],
    ['argon2i', REFERENZ.replace('argon2id', 'argon2i')],
    ['ältere Fassung', REFERENZ.replace('v=19', 'v=16')],
    ['maßloser Speicher', REFERENZ.replace('m=65536', 'm=99999999')],
    ['abgeschnitten', REFERENZ.slice(0, 60)],
    ['angehängt', `${REFERENZ}\n`],
  ])('kein argon2id-Hash: %s', (_fall, hash) => {
    expect(decodeArgon2id(hash)).toBeNull();
  });
});
