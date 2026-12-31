// Aufbau der PostgreSQL-Suiten (docs/development/testkonzept.md).
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  eingeschaltet,
  istProzessDatenbank,
  prozessDatenbank,
  verbindungenUmstellen,
} from '../testing/prozess-datenbank';

const OWNER = 'postgresql://taxtronik_owner:geheim@localhost:15433/taxtronik?schema=public';
const APP = 'postgresql://taxtronik_app:geheim@localhost:15433/taxtronik?schema=public';

describe('Datenbank je Testprozess', () => {
  it('stellt alle Verbindungen auf dieselbe Kopie um und lässt den Rest der Adresse stehen', () => {
    const env = { DATABASE_URL: OWNER, DATABASE_APP_URL: APP } as Record<string, string>;
    env['DB_TEST_LAUF'] = '0123abcd';
    env['VITEST_POOL_ID'] = '3';
    verbindungenUmstellen(env as NodeJS.ProcessEnv);
    const erwartet = (url: string) => url.replace('/taxtronik?', '/taxtronik_vitest_0123abcd_3?');
    expect(env['DATABASE_URL']).toBe(erwartet(OWNER));
    expect(env['DATABASE_APP_URL']).toBe(erwartet(APP));
    expect(istProzessDatenbank(env['DATABASE_URL']!)).toBe(true);
    // Ein zweiter Aufruf im selben Prozess bleibt auf derselben Kopie.
    verbindungenUmstellen(env as NodeJS.ProcessEnv);
    expect(env['DATABASE_URL']).toBe(erwartet(OWNER));
  });

  it('ändert ohne globalen Aufbau nichts und scheitert ohne Prozessnummer', () => {
    const env = { DATABASE_URL: OWNER } as unknown as NodeJS.ProcessEnv;
    verbindungenUmstellen(env);
    expect(env['DATABASE_URL']).toBe(OWNER);
    expect(istProzessDatenbank(OWNER)).toBe(false);
    expect(() =>
      verbindungenUmstellen({ ...env, DB_TEST_LAUF: '0123abcd', VITEST_POOL_ID: undefined }),
    ).toThrow(/VITEST_POOL_ID/);
  });

  it('lehnt Namen ab, die PostgreSQL still kürzen würde', () => {
    expect(prozessDatenbank('taxtronik', '0123abcd', 12)).toBe('taxtronik_vitest_0123abcd_12');
    expect(() => prozessDatenbank('x'.repeat(50), '0123abcd', 1)).toThrow(/zu lang/);
  });

  it('läuft selbst auf einer Kopie, sofern mehrere Prozesse arbeiten', async () => {
    const url = process.env['DATABASE_URL']!;
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      const { rows } = await db.query<{ name: string }>('SELECT current_database() AS name');
      expect(rows[0]!.name).toBe(new URL(url).pathname.slice(1));
      expect(istProzessDatenbank(url)).toBe(process.env['DB_TEST_LAUF'] !== undefined);
    } finally {
      await db.end();
    }
  });
});

describe('Einschaltung der DB-Suiten', () => {
  const env = (werte: Record<string, string>) => werte as unknown as NodeJS.ProcessEnv;

  it('verlangt DB_TESTS=1 und scheitert in CI ohne den Schalter', () => {
    expect(eingeschaltet(env({ DATABASE_URL: OWNER }))).toBe(false);
    expect(eingeschaltet(env({ DATABASE_URL: OWNER, DB_TESTS: '1' }))).toBe(true);
    expect(() => eingeschaltet(env({ CI: 'true', DATABASE_URL: OWNER }))).toThrow(/DB_TESTS=1/);
  });

  it.each([
    [{}, /DATABASE_URL/],
    [{ DATABASE_URL: 'keine Adresse' }, /DATABASE_URL/],
    [{ DATABASE_URL: 'mysql://localhost/taxtronik' }, /DATABASE_URL/],
    [{ DATABASE_URL: 'postgresql://localhost' }, /DATABASE_URL/],
    [{ DATABASE_URL: OWNER.replace('localhost', 'db.example.test') }, /lokalen Server/],
    [{ DATABASE_URL: OWNER, DATABASE_APP_URL: APP.replace('localhost', '192.0.2.1') }, /APP_URL/],
    [{ DATABASE_URL: OWNER, EVIDENCE_DB_ADMIN_URL: 'postgresql://192.0.2.1/x' }, /ADMIN_URL/],
  ])('lehnt %o ab', (werte, muster) => {
    expect(() => eingeschaltet(env({ ...werte, DB_TESTS: '1' }))).toThrow(muster);
  });
});
