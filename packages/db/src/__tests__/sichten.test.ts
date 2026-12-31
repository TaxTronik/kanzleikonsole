// =============================================================================
// Selbsttest des Vergleichs zweier Policy-Stände (docs/development/testkonzept.md):
// Meldet der Beobachter eine zu enge und eine zu weite Policy, und bleibt der Test
// dabei auf dem alten Stand? Eigene Datenbank mit zwei Tabellen, ohne das Schema der
// Anwendung.
// =============================================================================

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, escapeIdentifier, Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mitDatenbank, prozessDatenbank } from '../testing/prozess-datenbank';
import { auswerten, type Ausnahme } from '../testing/sichten/auswertung';
import {
  beobachten,
  normalisiert,
  type Ende,
  type Unterschied,
} from '../testing/sichten/beobachter';
import { umschalten, type Meldung } from '../testing/sichten/lauf';
import { sichten, standLesen, type Sichten } from '../testing/sichten/stand';

const hasDatabase = Boolean(process.env['DATABASE_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Selbsttest der Policy-Stände braucht DATABASE_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const KANZLEI = '00000000-0000-4000-8000-000000000001';
const LEITUNG = '00000000-0000-4000-8000-00000000000a';
const MITARBEITER = '00000000-0000-4000-8000-00000000000b';
const GESPERRT = '00000000-0000-4000-8000-00000000000c';
const OFFEN = '00000000-0000-4000-8000-0000000000c1';
const VERTRAULICH = '00000000-0000-4000-8000-0000000000c2';

const SCHEMA = `
  CREATE SCHEMA app;
  GRANT USAGE ON SCHEMA app TO taxtronik_app;
  CREATE TABLE staff_user (id uuid, active boolean, account_kind text);
  CREATE TABLE staff_role (staff_user_id uuid, role text);
  CREATE TABLE client (id uuid PRIMARY KEY, name text, vertraulich boolean);
  CREATE TABLE notiz (id int PRIMARY KEY, client_id uuid REFERENCES client, inhalt text);
  CREATE TABLE anhang (notiz_id int REFERENCES notiz);
  INSERT INTO staff_user VALUES ('${LEITUNG}', true, 'STAFF'), ('${MITARBEITER}', true, 'STAFF'),
    ('${GESPERRT}', false, 'STAFF');
  INSERT INTO staff_role VALUES ('${LEITUNG}', 'ADMIN'), ('${MITARBEITER}', 'EMPLOYEE'),
    ('${GESPERRT}', 'ADMIN');
  INSERT INTO client VALUES ('${OFFEN}', 'Muster GmbH', false), ('${VERTRAULICH}', 'Beispiel GmbH', true);
  INSERT INTO notiz VALUES (1, '${OFFEN}', 'a'), (2, '${VERTRAULICH}', 'b');
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO taxtronik_app;
  CREATE FUNCTION app.sichtbar(p_client uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp' AS 'SELECT true';
  CREATE FUNCTION app.notiz_pruefen() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.client WHERE id = NEW.client_id) THEN
      RAISE EXCEPTION 'Mandant fehlt' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END $f$;
  CREATE FUNCTION app.anhang_pruefen() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.notiz
                    WHERE id = NEW.notiz_id AND xmin = pg_current_xact_id()::xid) THEN
      RAISE EXCEPTION 'Notiz abgeschlossen';
    END IF;
    RETURN NEW;
  END $f$;
  CREATE TRIGGER anhang_pruefen BEFORE INSERT ON anhang
    FOR EACH ROW EXECUTE FUNCTION app.anhang_pruefen();
  CREATE CONSTRAINT TRIGGER notiz_pruefen AFTER UPDATE ON notiz DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION app.notiz_pruefen();
  ALTER TABLE client ENABLE ROW LEVEL SECURITY;
  ALTER TABLE notiz ENABLE ROW LEVEL SECURITY;
  CREATE POLICY kanzlei ON client USING (current_setting('app.current_tenant_id') = '${KANZLEI}');
  CREATE POLICY kanzlei ON notiz USING (current_setting('app.current_tenant_id') = '${KANZLEI}');
  CREATE POLICY sperre ON notiz AS RESTRICTIVE USING (app.sichtbar(client_id));`;

/** Vertrauliches sieht nur noch der Systemprozess, nicht einmal die Leitung. */
const ZU_ENG = `
  ALTER POLICY kanzlei ON client USING (current_setting('app.current_tenant_id') = '${KANZLEI}'
    AND (NOT vertraulich OR current_setting('app.current_actor_type') = 'SYSTEM'));
  CREATE OR REPLACE FUNCTION app.sichtbar(p_client uuid) RETURNS boolean LANGUAGE sql STABLE
    SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
    AS 'SELECT NOT vertraulich OR current_setting(''app.current_actor_type'') = ''SYSTEM''
          FROM public.client WHERE id = p_client';`;

const ZU_WEIT = `DROP POLICY kanzlei ON client; CREATE POLICY offen ON client USING (true);`;

describeWithDatabase('Vergleich zweier Policy-Stände', () => {
  const lauf = randomBytes(4).toString('hex');
  const quelle = new URL(process.env['DATABASE_URL']!).pathname
    .slice(1)
    .replace(/_vitest_.*$/u, '');
  const name = prozessDatenbank(quelle, lauf, 1);
  const url = mitDatenbank(process.env['DATABASE_URL']!, name);
  const appUrl = mitDatenbank(process.env['DATABASE_APP_URL']!, name);
  const ordner = mkdtempSync(join(tmpdir(), 'tt-sichten-'));
  // Mit diesem Namen hält ein anderer Lauf die Datenbank nicht für einen Rest.
  const server = new Client({
    connectionString: process.env['DATABASE_URL'],
    application_name: `db-suiten ${lauf}`,
  });
  const admin = new Client({ connectionString: url });
  let beenden: (() => void) | undefined;

  beforeAll(async () => {
    await server.connect();
    await server.query(`CREATE DATABASE ${escapeIdentifier(name)}`);
    await admin.connect();
    await admin.query(SCHEMA);
  });
  afterEach(() => beenden?.());
  afterAll(async () => {
    await admin.end();
    await server.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
    await server.end();
    rmSync(ordner, { recursive: true, force: true });
  });

  async function staende(aenderung: string): Promise<Sichten> {
    const datei = join(ordner, 'neu.sql');
    writeFileSync(datei, aenderung);
    await umschalten(admin, sichten(await standLesen(admin), await standLesen(admin)), 'alt');
    return sichten(await standLesen(admin), await standLesen(admin, datei));
  }

  /** Beobachtet die Anweisungen einer Transaktion je Akteur. */
  async function beobachte(
    aenderung: string,
    akteur: [art: string, person: string],
    befehle: (db: Client) => Promise<unknown>,
  ) {
    const stand = await staende(aenderung);
    await umschalten(admin, stand, 'vergleich');
    const gemeldet: Array<Unterschied & { ende: Ende }> = [];
    const beobachtung = beobachten(stand.tabellen, {
      unterschied: (u, ende) => gemeldet.push({ ...u, ende }),
      anweisung: () => {},
    });
    beenden = beobachtung.beenden;
    const db = new Client({ connectionString: appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(
        `SELECT set_config('app.current_tenant_id', $1, true),
                set_config('app.current_actor_type', $2, true),
                set_config('app.current_actor_id', $3, true)`,
        [KANZLEI, ...akteur],
      );
      const ergebnis = await befehle(db);
      return { ergebnis, gemeldet, ...beobachtung };
    } finally {
      await db.end();
      beenden();
      await umschalten(admin, stand, 'alt');
    }
  }

  const alleMandanten = (db: Client) => db.query('SELECT id, name FROM client ORDER BY id');

  it('zu eng: meldet verborgene Zeilen und gibt das alte Ergebnis zurück', async () => {
    const { ergebnis, gemeldet, abdeckung, zaehler } = await beobachte(
      ZU_ENG,
      ['STAFF', LEITUNG],
      async (db) => {
        const { rowCount } = await alleMandanten(db);
        await db.query('COMMIT');
        return rowCount;
      },
    );
    expect(ergebnis).toBe(2);
    expect(gemeldet).toEqual([
      expect.objectContaining({
        richtung: 'verborgen',
        akteursart: 'STAFF',
        person: LEITUNG,
        rollen: ['ADMIN'],
        tabellen: ['client'],
        alt: 2,
        neu: 1,
        kennungen: [VERTRAULICH],
        ende: 'commit',
      }),
    ]);
    expect([...abdeckung.values()]).toEqual([[1, 1]]);
    expect(zaehler).toEqual({ verglichen: 1, unbestaendig: 0, ohneKontext: 0 });
  });

  it('zu eng: erkennt Zählungen, Schreibbefehle, Fehler und verzögerte Trigger', async () => {
    const { ergebnis, gemeldet } = await beobachte(ZU_ENG, ['STAFF', MITARBEITER], async (db) => {
      const zahl = await db.query('SELECT count(*)::int AS n FROM notiz');
      const geaendert = await db.query(`UPDATE notiz SET inhalt = 'c' WHERE id = 2`);
      await db.query(`INSERT INTO client VALUES (gen_random_uuid(), 'Probe GmbH', true)`);
      await db.query('COMMIT');
      const danach = await admin.query('SELECT inhalt FROM notiz WHERE id = 2');
      return [zahl.rows[0].n, geaendert.rowCount, danach.rows[0].inhalt];
    });
    expect(ergebnis).toEqual([2, 1, 'c']);
    expect(gemeldet.map((u) => [u.richtung, u.alt, u.neu, u.fingerabdruck === 'COMMIT'])).toEqual([
      ['verändert', 1, 1, false],
      ['verborgen', 1, 0, false],
      ['fehler', 1, '42501', false],
      // Der Trigger der festgeschriebenen Änderung sucht den Mandanten beim COMMIT.
      ['fehler', 0, '23514', true],
    ]);
  });

  it('zu weit: meldet zusätzlich sichtbare Zeilen, ohne sie herauszugeben', async () => {
    const stand = await staende(ZU_WEIT);
    expect(stand.tabellen).toEqual(['client']);
    const { ergebnis, gemeldet } = await beobachte(ZU_WEIT, ['STAFF', MITARBEITER], async (db) => {
      await db.query(`SELECT set_config('app.current_tenant_id', gen_random_uuid()::text, true)`);
      const { rowCount } = await alleMandanten(db);
      await db.query('ROLLBACK');
      return rowCount;
    });
    expect(ergebnis).toBe(0);
    expect(gemeldet).toEqual([
      expect.objectContaining({
        richtung: 'zusätzlich',
        alt: 0,
        rollen: ['EMPLOYEE'],
        ende: 'rollback',
      }),
    ]);
  });

  it('gleiche Sicht: kein Unterschied, auch bei Fehlern, Zufall und gleichzeitigen Abfragen', async () => {
    const { ergebnis, gemeldet, zaehler } = await beobachte(ZU_ENG, ['SYSTEM', ''], async (db) => {
      const [mandanten, notizen] = await Promise.all([
        alleMandanten(db),
        db.query('SELECT id FROM notiz'),
      ]);
      await db.query('SELECT gen_random_uuid() AS id');
      await db.query('SAVEPOINT eigener');
      await expect(db.query(`INSERT INTO notiz VALUES (1, '${OFFEN}')`)).rejects.toMatchObject({
        code: '23505',
      });
      await db.query('ROLLBACK TO SAVEPOINT eigener');
      await db.query('COMMIT');
      return [mandanten.rowCount, notizen.rowCount];
    });
    expect(ergebnis).toEqual([3, 2]);
    expect(gemeldet).toEqual([]);
    expect(zaehler).toEqual({ verglichen: 4, unbestaendig: 1, ohneKontext: 0 });
  });

  it('schreibt unter der Transaktionsnummer der Anwendung, wie es Trigger auf xmin verlangen', async () => {
    const { gemeldet } = await beobachte(ZU_ENG, ['STAFF', LEITUNG], async (db) => {
      await db.query(`INSERT INTO notiz VALUES (3, '${OFFEN}', 'd')`);
      await db.query('INSERT INTO anhang VALUES (3)');
      await db.query('ROLLBACK');
    });
    expect(gemeldet).toEqual([]);
  });

  it('nennt die Rolle eines gesperrten Kontos nicht', async () => {
    const { gemeldet } = await beobachte(ZU_ENG, ['STAFF', GESPERRT], async (db) => {
      await alleMandanten(db);
      await db.query('COMMIT');
    });
    expect(gemeldet).toEqual([expect.objectContaining({ richtung: 'verborgen', rollen: [] })]);
  });

  it('meldet nichts, wenn eine andere Verbindung zwischen den Läufen schreibt', async () => {
    // Die Notiz erscheint mit dem zweiten von vier Läufen: ein Unterschied, aber kein bleibender.
    const { gemeldet, zaehler } = await beobachte(ZU_ENG, ['SYSTEM', ''], async (db) => {
      await admin.query(`CREATE SEQUENCE laeufe; GRANT USAGE ON SEQUENCE laeufe TO taxtronik_app`);
      const { rows } = await db.query(`SELECT (nextval('laeufe') = 2)::int AS treffer`);
      await db.query('COMMIT');
      return rows;
    });
    expect(gemeldet).toEqual([]);
    expect(zaehler.unbestaendig).toBe(1);
  });

  it('erfasst auch die Rückrufform und eine Verbindung, die die App-Rolle annimmt', async () => {
    const stand = await staende(ZU_ENG);
    await umschalten(admin, stand, 'vergleich');
    const gemeldet: Unterschied[] = [];
    ({ beenden } = beobachten(stand.tabellen, {
      unterschied: (u) => gemeldet.push(u),
      anweisung: () => {},
    }));
    const pool = new Pool({ connectionString: url, max: 1 });
    try {
      // pool.query ruft client.query mit Rückruf auf.
      expect((await pool.query('SELECT 1 AS eins')).rows).toEqual([{ eins: 1 }]);
      await expect(pool.query('SELECT 1 / 0')).rejects.toMatchObject({ code: '22012' });
      await pool.query('BEGIN');
      await pool.query(`SELECT set_config('app.current_tenant_id', '${KANZLEI}', true),
        set_config('app.current_actor_type', 'STAFF', true), set_config('role', 'taxtronik_app', true)`);
      expect((await pool.query('SELECT id FROM client WHERE vertraulich')).rowCount).toBe(2);
      await pool.query('ROLLBACK');
    } finally {
      await pool.end();
      await umschalten(admin, stand, 'alt');
    }
    expect(gemeldet.map((u) => [u.richtung, u.alt, u.neu])).toEqual([['verborgen', 2, 0]]);
  });

  it('DB_SICHTEN=neu und alt: nur ein Stand, danach ist die Datenbank wie zuvor', async () => {
    const vorher = await standLesen(admin);
    const stand = await staende(ZU_ENG);
    expect(stand.funktionen).toEqual(['app.sichtbar(uuid)']);
    const sichtbar = async () => {
      await admin.query(`BEGIN; SET LOCAL ROLE taxtronik_app; SET LOCAL app.current_actor_type = 'STAFF';
        SET LOCAL app.current_tenant_id = '${KANZLEI}'`);
      const { rows } = await admin.query('SELECT id FROM notiz ORDER BY id');
      await admin.query('ROLLBACK');
      return rows.map((zeile) => zeile.id);
    };
    await umschalten(admin, stand, 'neu');
    expect(await sichtbar()).toEqual([1]);
    await umschalten(admin, stand, 'vergleich');
    expect(await sichtbar()).toEqual([1, 2]);
    await umschalten(admin, stand, 'alt');
    expect(await standLesen(admin)).toEqual(vorher);
  });

  it('liest einen Stand aus einer anderen Datenbank und verlangt eine Datei ohne COMMIT', async () => {
    const stand = sichten(await standLesen(admin), await standLesen(admin, url));
    expect(stand.tabellen).toEqual([]);
    const datei = join(ordner, 'beendet.sql');
    writeFileSync(datei, 'COMMIT;');
    await expect(standLesen(admin, datei)).rejects.toMatchObject({ code: '25P01' });
  });
});

describe('Auswertung', () => {
  const basis = {
    art: 'unterschied',
    suite: 'a-db.test.ts',
    test: 'prüft',
    ende: 'commit',
    richtung: 'verborgen',
    akteursart: 'STAFF',
    person: MITARBEITER,
    rollen: ['EMPLOYEE'],
    fingerabdruck: 'f1',
    tabellen: ['client'],
    alt: 1,
    neu: 0,
  } as const satisfies Meldung;
  const ausnahme: Ausnahme = { fingerabdruck: 'f1', art: 'gewollt', grund: 'Probe' };
  const urteile = (meldungen: Meldung[], ausnahmen: Ausnahme[] = []) =>
    auswerten(meldungen, ['client'], ausnahmen).gruppen.map((g) => [g.urteil, g.rot]);

  it('nur Verborgenes ohne Leitungsrolle lässt sich ausnehmen', () => {
    expect(urteile([basis])).toEqual([['ungeklärt', true]]);
    expect(urteile([basis], [ausnahme])).toEqual([['gewollt', false]]);
    expect(urteile([{ ...basis, akteursart: 'SYSTEM', rollen: [] }], [ausnahme])).toEqual([
      ['system', true],
    ]);
    expect(urteile([{ ...basis, rollen: ['PARTNER'] }], [ausnahme])).toEqual([['leitung', true]]);
    expect(urteile([{ ...basis, richtung: 'zusätzlich' }], [ausnahme])).toEqual([
      ['zusätzlich', true],
    ]);
  });

  it('meldet Ausnahmen ohne Unterschied und Anweisungen ohne verborgene Zeilen', () => {
    const abdeckung = {
      art: 'abdeckung',
      suite: 'a-db.test.ts',
      tabelle: 'client',
      akteursart: 'STAFF',
      fingerabdruck: 'f1',
      verglichen: 3,
      verborgen: 0,
    } as const satisfies Meldung;
    const { ueberfluessigeAusnahmen, nieVerborgen } = auswerten(
      [abdeckung, { ...abdeckung, fingerabdruck: 'f2', verborgen: 1 }],
      ['client', 'notiz'],
      [ausnahme],
    );
    expect(ueberfluessigeAusnahmen).toEqual([ausnahme]);
    expect(nieVerborgen).toEqual({
      tabellen: ['notiz'],
      anweisungen: [{ tabelle: 'client', anzahl: 1 }],
    });
  });

  it('der Fingerabdruck enthält keine Werte', () => {
    expect(normalisiert(`SELECT 1 FROM a\n WHERE b = 'Muster' AND c IN ($1,$2, $3)`)).toBe(
      'SELECT ? FROM a WHERE b = ? AND c IN (?)',
    );
  });
});
