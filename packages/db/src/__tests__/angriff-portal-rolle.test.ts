// Fachkatalog: ACCESS-TENANT-RLS-001, BACKUP-DRILL-INTEGRITY-001
// =============================================================================
// Was die Rolle taxtronik_portal ohne jedes Tabellenrecht am Server ändern kann: große
// Objekte, eigene Vorgaben und Passwort, Zahl der Verbindungen.
// =============================================================================
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client, escapeIdentifier } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPostgresAdapter } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';
import { applyCanonicalRoleSettings } from '../restore-security';
import { dbAbgewiesen } from '../testing/db-fehler';
import { PORTALROLLE, rollenUrl } from '../testing/portalanmeldung';
import { mitRollensperre } from '../testing/rollensperre';
import { portalwelt, type Portalwelt } from './angriff-portal-welt';

let welt: Portalwelt;
beforeAll(async () => {
  welt = await portalwelt();
});
afterAll(() => welt.schliessen());

/** SQL, mit dem scripts/ops/postgres.sh die Rollen abgleicht; statt an Docker geht es hierher. */
function rollenabgleich(): string {
  return execFileSync(
    'bash',
    [
      '-euc',
      `require_cmd() { :; }; require_env() { :; }; info() { :; }; docker() { cat; }
       source scripts/ops/postgres.sh
       sync_postgres_roles_from_env`,
    ],
    {
      cwd: fileURLToPath(new URL('../../../../', import.meta.url)),
      encoding: 'utf8',
      env: {
        ...process.env,
        POSTGRES_PASSWORD: decodeURIComponent(new URL(process.env['DATABASE_URL']!).password),
        TAXTRONIK_APP_PASSWORD: 'taxtronik_app',
        TAXTRONIK_PORTAL_PASSWORD: PORTALROLLE,
        TAXTRONIK_OWNER_PASSWORD: 'taxtronik_owner',
        TAXTRONIK_DRILL_PASSWORD: 'taxtronik_drill',
        N8N_DB_PASSWORD: 'n8n',
      },
    },
  );
}

/** Ob `passwort` zum gespeicherten SCRAM-Prüfwert gehört (RFC 5802). */
function passwortGilt(pruefwert: string, passwort: string): boolean {
  const [, runden, salz, gespeichert] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):/.exec(pruefwert)!;
  const gesalzen = pbkdf2Sync(passwort, Buffer.from(salz!, 'base64'), Number(runden), 32, 'sha256');
  const schluessel = createHmac('sha256', gesalzen).update('Client Key').digest();
  return createHash('sha256').update(schluessel).digest('base64') === gespeichert;
}

describe('Portalprozess am Datenbankserver', () => {
  // pg_dump sichert auch große Objekte und bricht am ersten ab, das es nicht lesen darf.
  it('legt nichts an, woran die Sicherung mit taxtronik_owner scheitert', async () => {
    const objekt = await welt.portal
      .query<{ oid: number }>(`SELECT lo_from_bytea(0, 'x') AS oid`)
      .then(({ rows }) => rows[0]!.oid)
      .catch(() => null);
    const sicherung = new Client({ connectionString: rollenUrl('taxtronik_owner') });
    await sicherung.connect();
    try {
      const { rows } = await sicherung.query(
        `SELECT oid FROM pg_largeobject_metadata
          WHERE NOT has_largeobject_privilege('taxtronik_owner', oid, 'SELECT')`,
      );
      expect(rows).toEqual([]);
    } finally {
      await sicherung.end();
      if (objekt !== null) await welt.portal.query('SELECT lo_unlink($1)', [objekt]);
    }
  });

  // Eigenes Passwort, eigene Vorgaben und die Rechte künftiger Objekte darf jede Rolle ändern
  // (PostgreSQL, ALTER ROLE und ALTER DEFAULT PRIVILEGES). Was davon bleibt, entscheidet der
  // Abgleich, mit dem ./taxtronik jeden Start beginnt.
  it('behält nichts, was es an der eigenen Rolle ändert, über den Abgleich hinaus', () =>
    mitRollensperre(async () => {
      const spuren = async () => {
        const { rows } = await welt.admin.query<{
          passwort: string;
          vorgaben: string[];
          kuenftige: number;
        }>(
          `SELECT a.rolpassword AS passwort, to_jsonb(a) - 'rolpassword' AS rolle,
                  (SELECT jsonb_agg(vorgabe ORDER BY setdatabase, vorgabe)
                     FROM pg_db_role_setting s, unnest(s.setconfig) vorgabe
                    WHERE s.setrole = a.oid AND (s.setdatabase = 0 OR s.setdatabase IN
                      (SELECT oid FROM pg_database
                        WHERE datname IN (current_database(), 'template1')))) AS vorgaben,
                  (SELECT count(*)::int FROM pg_default_acl WHERE defaclrole = a.oid) AS kuenftige,
                  (SELECT datacl::text FROM pg_database
                    WHERE datname = current_database()) AS datenbankrechte,
                  (SELECT count(*)::int FROM pg_shdepend
                    WHERE refclassid = 'pg_authid'::regclass AND refobjid = a.oid
                      AND deptype IN ('o', 'i')) AS eigentum,
                  (SELECT count(*)::int FROM pg_auth_members
                    WHERE a.oid IN (roleid, member)) AS mitgliedschaften,
                  (SELECT count(*)::int FROM pg_shdescription
                    WHERE classoid = 'pg_authid'::regclass AND objoid = a.oid) AS kommentare,
                  (SELECT count(*)::int FROM pg_shseclabel) AS siegel,
                  (SELECT count(*)::int FROM pg_largeobject_metadata) AS grosse_objekte,
                  (SELECT count(*)::int FROM pg_prepared_xacts) AS vorbereitete
             FROM pg_authid a WHERE a.rolname = $1`,
          [PORTALROLLE],
        );
        const { passwort, ...rest } = rows[0]!;
        return { ...rest, gilt: passwortGilt(passwort, PORTALROLLE) };
      };
      const [{ name }] = (
        await welt.admin.query<{ name: string }>('SELECT current_database() AS name')
      ).rows as [{ name: string }];
      const eigene = escapeIdentifier(name);
      // Eine Transaktion, damit sich andere Suiten weiter anmelden können.
      await welt.admin.query('BEGIN');
      try {
        await welt.admin.query(rollenabgleich());
        const vorher = await spuren();
        expect(vorher).toMatchObject({ gilt: true, kuenftige: 0 });
        await welt.admin.query(`SET SESSION AUTHORIZATION ${PORTALROLLE}`);
        for (const anweisung of [
          `ALTER ROLE ${PORTALROLLE} PASSWORD 'anderes'`,
          `ALTER ROLE ${PORTALROLLE} SET default_transaction_read_only = on`,
          `ALTER ROLE ${PORTALROLLE} IN DATABASE template1 SET work_mem = '64kB'`,
          `ALTER ROLE ${PORTALROLLE} IN DATABASE ${eigene} RESET ALL`,
          ...['TABLES', 'SEQUENCES', 'ROUTINES', 'TYPES', 'SCHEMAS', 'LARGE OBJECTS'].flatMap(
            (art) => [
              `ALTER DEFAULT PRIVILEGES GRANT ALL ON ${art} TO PUBLIC`,
              `ALTER DEFAULT PRIVILEGES GRANT ALL ON ${art} TO taxtronik_app WITH GRANT OPTION`,
              `ALTER DEFAULT PRIVILEGES REVOKE ALL ON ${art} FROM ${PORTALROLLE}`,
            ],
          ),
          // Ohne Recht zum Weitergeben nur eine Warnung.
          `GRANT ALL ON DATABASE ${eigene} TO PUBLIC`,
          'ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT EXECUTE ON ROUTINES TO taxtronik_owner',
          'ALTER DEFAULT PRIVILEGES IN SCHEMA pg_catalog, public GRANT ALL ON TABLES TO PUBLIC',
        ]) {
          await welt.admin.query(anweisung);
        }
        // Alles andere lehnt PostgreSQL ab. Gelingt davon einmal etwas, bleibt es hier stehen.
        for (const anweisung of [
          `COMMENT ON ROLE ${PORTALROLLE} IS 'x'`,
          `COMMENT ON DATABASE ${eigene} IS 'x'`,
          `SECURITY LABEL ON ROLE ${PORTALROLLE} IS 'x'`,
          `GRANT ${PORTALROLLE} TO taxtronik_app`,
          `ALTER ROLE ${PORTALROLLE} VALID UNTIL '2000-01-01'`,
          `ALTER ROLE ${PORTALROLLE} CONNECTION LIMIT 0`,
          `ALTER ROLE ${PORTALROLLE} RENAME TO anders`,
          `ALTER DATABASE ${eigene} SET work_mem = '64kB'`,
          'CREATE SCHEMA fremd',
          'CREATE TABLE public.fremd (a int)',
          'CREATE TEMP TABLE fremd (a int)',
          'CREATE FUNCTION public.fremd() RETURNS int LANGUAGE sql RETURN 1',
          'CREATE TYPE portal.fremd AS (a int)',
          'CREATE PUBLICATION fremd',
          'CREATE EXTENSION hstore',
          `SELECT lo_create(0)`,
          'SELECT pg_create_logical_replication_slot($$fremd$$, $$pgoutput$$)',
        ]) {
          await welt.admin.query('SAVEPOINT versuch');
          await expect(
            welt.admin.query(anweisung).then(
              () => 'gelungen',
              () => 'abgelehnt',
            ),
            anweisung,
          ).resolves.toBe('abgelehnt');
          await welt.admin.query('ROLLBACK TO versuch');
        }
        await welt.admin.query('RESET SESSION AUTHORIZATION');
        const danach = await spuren();
        expect(danach).toMatchObject({ gilt: false, kuenftige: 9 });
        expect(danach.vorgaben).toEqual(
          expect.arrayContaining(['default_transaction_read_only=on', 'work_mem=64kB']),
        );
        await welt.admin.query(rollenabgleich());
        expect(await spuren()).toEqual(vorher);
      } finally {
        await welt.admin.query('ROLLBACK');
      }
    }));

  // PostgreSQL bricht ab, wenn zwei Transaktionen dieselbe Rolle ändern („tuple concurrently
  // updated“). Update, Deploy und Sicherung beginnen mit dem Abgleich.
  it('reiht den Abgleich der Rollen zwischen eigene Passwortänderungen ein', () =>
    mitRollensperre(async () => {
      let laeuft = true;
      const schleifen = Array.from({ length: 4 }, async () => {
        const portal = await welt.weitereVerbindung();
        let runden = 0;
        for (; laeuft; runden++) {
          // Untereinander brechen sie sich ab; hier zählt nur der Abgleich.
          await portal
            .query(`ALTER ROLE ${PORTALROLLE} PASSWORD '${PORTALROLLE}'`)
            .catch(() => undefined);
        }
        return runden;
      });
      try {
        await pause(200);
        for (let i = 0; i < 5; i++) {
          await welt.admin.query('BEGIN');
          await welt.admin.query(rollenabgleich());
          await welt.admin.query('ROLLBACK');
        }
      } finally {
        await welt.admin.query('ROLLBACK');
        laeuft = false;
      }
      for (const runden of await Promise.all(schleifen)) expect(runden).toBeGreaterThan(0);
    }));

  // Hält das Portal die Rollen in einer offenen Transaktion fest, scheitert der Abgleich, statt
  // zu warten. Abhilfe ist `./taxtronik compose stop portal`.
  it('hält den Abgleich nur auf, solange es läuft', () =>
    mitRollensperre(async () => {
      const halter = await welt.weitereVerbindung();
      await halter.query('BEGIN');
      await halter.query('SET idle_in_transaction_session_timeout = 0');
      await halter.query(`ALTER ROLE ${PORTALROLLE} PASSWORD '${PORTALROLLE}'`);
      await welt.admin.query('BEGIN');
      await dbAbgewiesen(welt.admin.query(rollenabgleich()), { sqlState: '55P03' });
      await welt.admin.query('ROLLBACK');
      await halter.end();
      await welt.admin.query('BEGIN');
      await welt.admin.query(rollenabgleich());
      await welt.admin.query('ROLLBACK');
    }));

  it('hinterlässt keine Vorgabe, an der die Wiederherstellung abbricht', () =>
    mitRollensperre(async () => {
      const [{ name }] = (
        await welt.admin.query<{ name: string }>('SELECT current_database() AS name')
      ).rows as [{ name: string }];
      const vorgabe = `ALTER ROLE ${PORTALROLLE} IN DATABASE ${escapeIdentifier(name)}`;
      try {
        await welt.portal
          .query(`${vorgabe} SET default_transaction_read_only = on`)
          .catch(() => undefined);
        await expect(
          applyCanonicalRoleSettings(
            process.env['DATABASE_URL']!,
            (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
          ),
        ).resolves.toEqual([]);
      } finally {
        await welt.admin.query(`${vorgabe} RESET default_transaction_read_only`);
      }
    }));

  // Der Dienst braucht bis zu 10 Verbindungen (ADR 0027); der Server hat 100 für alle.
  it('belegt nicht beliebig viele Verbindungen', async () => {
    const ergebnisse = await Promise.allSettled(
      Array.from({ length: 60 }, () => welt.weitereVerbindung()),
    );
    expect(ergebnisse.filter((e) => e.status === 'fulfilled').length).toBeLessThan(60);
  });
});
