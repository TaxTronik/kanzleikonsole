// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Wie bcrypt (bcrypt-main-thread.test.ts) rechnet auch argon2id nur im begrenzten
// Worker-Thread-Pool (server/auth/password-hash-pool.ts): argon2Sync hielte den
// Haupt-Thread an, das asynchrone argon2 belegte ohne Obergrenze den Threadpool
// von libuv, auf den Dateizugriffe und Namensauflösung warten.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walkProductSources } from './use-server-sources';

const SRC = join(process.cwd(), 'src');
const ARGON2 = /\bargon2(?:Sync)?\s*\(/;
const CRYPTO_HASH =
  /\bimport\s*\{[^}]*\bhashPassword\b[^}]*\}\s*from\s*['"]@taxtronik\/crypto\/password-hash['"]/;

describe('argon2id nur im Worker-Thread-Pool', () => {
  it('nur der Programmtext des Threads rechnet', () => {
    const treffer = walkProductSources(SRC)
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return ARGON2.test(source) || CRYPTO_HASH.test(source);
      })
      .map((file) => relative(SRC, file).replaceAll('\\', '/'));
    expect(treffer).toEqual(['server/auth/password-hash-pool.ts']);
  });

  it('erkennt die üblichen Formen', () => {
    expect("argon2Sync('argon2id', eingabe)").toMatch(ARGON2);
    expect("crypto.argon2('argon2id', eingabe, fertig)").toMatch(ARGON2);
    expect('decodeArgon2id(hash)').not.toMatch(ARGON2);
    const paket = "from '@taxtronik/crypto/password-hash';";
    expect(`import { hashPassword } ${paket}`).toMatch(CRYPTO_HASH);
    expect(`import {\n  decodeArgon2id,\n  hashPassword,\n} ${paket}`).toMatch(CRYPTO_HASH);
    expect(`import { isOutdatedPasswordHash } ${paket}`).not.toMatch(CRYPTO_HASH);
  });
});
