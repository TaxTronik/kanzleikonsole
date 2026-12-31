// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Ersetzen einer gefüllten Datenbank beim Restore gegen echtes PostgreSQL:
// Austausch in einer Transaktion, unveränderter Bestand bei jedem Fehler,
// Wiederanlauf nach Abbruch, übernommene Datenbankeigenschaften. Den Weg mit
// pg_dump und pg_restore prüft scripts/ci/restore-altstand.sh (Job `restore`).
// =============================================================================
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, requireDatabaseUrl } from '../prisma-adapter';
import { isSameDatabase, replaceDatabase } from '../restore-target';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { mitRollensperre } from '../testing/rollensperre';

const url = requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL');
const admin = new Client({ connectionString: withDatabase('postgres') });
const createAdmin = (target: string) =>
  new PrismaClient({ adapter: createPostgresAdapter(target) });

// Nur intern erzeugte ASCII-Kennungen erreichen DDL.
let prefix: string;
let target: string;
let role: string;
let log: string[];

function withDatabase(database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function inside<T>(database: string, work: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: withDatabase(database) });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

async function databases(): Promise<Array<{ datname: string; oid: string; mark: string | null }>> {
  const { rows } = await admin.query<{ datname: string; oid: string; mark: string | null }>(
    `SELECT datname, oid::text, shobj_description(oid, 'pg_database') AS mark
       FROM pg_database WHERE datname LIKE $1 ORDER BY datname`,
    [`${prefix}%`],
  );
  return rows;
}

const oidOf = async (name: string) => (await databases()).find((d) => d.datname === name)?.oid;

/** Stand der Ziel-DB: „neu“ trägt eine Tabelle, die am älteren Schema hängt. */
const NEWER = `CREATE TABLE stand (id int PRIMARY KEY, wert text);
  INSERT INTO stand VALUES (1, 'neu');
  CREATE TABLE spaeter (id int PRIMARY KEY REFERENCES stand (id));`;
const fillOlder = (targetUrl: string) =>
  inside(new URL(targetUrl).pathname.slice(1), async (db) => {
    await db.query(
      "CREATE TABLE stand (id int PRIMARY KEY, wert text); INSERT INTO stand VALUES (1, 'alt')",
    );
  });
const replace = (fill: (targetUrl: string) => Promise<void> = fillOlder, name = target) =>
  replaceDatabase({
    targetUrl: withDatabase(name),
    createAdmin,
    fill,
    log: (message) => log.push(message),
  });
const wert = (name: string) =>
  inside(name, async (db) => {
    const { rows } = await db.query<{ wert: string; spaeter: boolean }>(
      "SELECT wert, to_regclass('public.spaeter') IS NOT NULL AS spaeter FROM stand",
    );
    return rows[0];
  });

beforeAll(() => admin.connect());
afterAll(() => admin.end());

beforeEach(async () => {
  const run = randomBytes(5).toString('hex');
  prefix = `tt_restore_ziel_${run}`;
  target = prefix;
  role = `tt_restore_rolle_${run}`;
  log = [];
  await admin.query(`CREATE DATABASE ${target}`);
  await inside(target, (db) => db.query(NEWER));
});

afterEach(async () => {
  for (const { datname } of await databases()) {
    await mitRollensperre(() => admin.query(`DROP DATABASE "${datname}" WITH (FORCE)`));
  }
  await admin.query(`DROP ROLE IF EXISTS ${role}`);
});

describe('Restore: dieselbe Datenbank erkennen', () => {
  const production = 'postgresql://taxtronik:geheim@localhost:5432/taxtronik?schema=public';

  it.each([
    'postgres://andere:rolle@127.0.0.1/taxtronik',
    'postgresql://taxtronik@[::1]:5432/taxtronik',
    'postgresql://taxtronik@LOCALHOST/',
  ])('%s', (same) => {
    expect(isSameDatabase(same, production)).toBe(true);
  });

  it.each([
    'postgresql://taxtronik:geheim@localhost:5432/taxtronik_restore',
    'postgresql://taxtronik:geheim@localhost:5433/taxtronik',
    'postgresql://taxtronik:geheim@db.example.test:5432/taxtronik',
  ])('andere Datenbank: %s', (other) => {
    expect(isSameDatabase(other, production)).toBe(false);
  });
});

describe('Restore: gefüllte Datenbank ersetzen', () => {
  it('tauscht den älteren Stand ein und behält den neueren gesperrt', async () => {
    const before = await oidOf(target);
    const retained = await replace();

    await expect(wert(target)).resolves.toEqual({ wert: 'alt', spaeter: false });
    expect(retained).toMatch(new RegExp(`^${target}_vor_restore_\\d{8}t\\d{6}_[0-9a-f]{8}$`));
    expect(await databases()).toEqual([
      { datname: target, oid: expect.any(String), mark: null },
      { datname: retained, oid: before, mark: 'TaxTronik: Stand vor dem Restore' },
    ]);
    const { rows } = await admin.query<{ datallowconn: boolean }>(
      'SELECT datallowconn FROM pg_database WHERE datname = $1',
      [retained],
    );
    expect(rows[0]?.datallowconn).toBe(false);

    // Der dokumentierte Rückweg: Kopie freigeben, der bisherige Stand ist vollständig.
    await admin.query(`ALTER DATABASE ${retained} WITH ALLOW_CONNECTIONS true`);
    await expect(wert(retained)).resolves.toEqual({ wert: 'neu', spaeter: true });
  });

  it('lässt den Bestand bei einem Fehler unverändert und räumt die neue Datenbank ab', async () => {
    const before = await oidOf(target);
    await anwendungAbgewiesen(
      replace(async (neu) => {
        await fillOlder(neu);
        throw new Error('pg_restore exit 1: Abbruch mittendrin.');
      }),
      /^pg_restore exit 1: Abbruch mittendrin\. Die bisherige Datenbank tt_restore_ziel_[0-9a-f]+ ist unverändert\.$/,
    );
    expect(await databases()).toEqual([{ datname: target, oid: before, mark: null }]);
    await expect(wert(target)).resolves.toEqual({ wert: 'neu', spaeter: true });

    // Wiederanlauf mit demselben Aufruf.
    await replace();
    await expect(wert(target)).resolves.toEqual({ wert: 'alt', spaeter: false });
  });

  it('benennt nichts um, wenn der zweite Teil des Austauschs scheitert', async () => {
    const before = await oidOf(target);
    await anwendungAbgewiesen(
      replace(async (neu) => {
        // Die neue Datenbank verschwindet nach der Abnahme: Das erste RENAME
        // gelingt, das zweite scheitert. Beide gehören zu einer Transaktion.
        await admin.query(`DROP DATABASE "${new URL(neu).pathname.slice(1)}" WITH (FORCE)`);
      }),
      /does not exist.*ist unverändert\.$/s,
    );
    expect(await databases()).toEqual([{ datname: target, oid: before, mark: null }]);
  });

  it('entfernt Reste eines abgebrochenen Laufs nur für dieselbe Ziel-DB und nie eine benutzte', async () => {
    const mark = 'TaxTronik-Restore: noch nicht übernommener Stand für ';
    const rest = `${prefix}_rest`;
    const benutzt = `${prefix}_benutzt`;
    const fremd = `${prefix}_fremd`;
    for (const [name, ziel] of [
      [rest, target],
      [benutzt, target],
      [fremd, `${target}_anderes`],
    ]) {
      await admin.query(`CREATE DATABASE ${name}`);
      await admin.query(`COMMENT ON DATABASE ${name} IS '${mark}${ziel}'`);
    }
    await inside(benutzt, async () => {
      const retained = await replace();
      expect((await databases()).map((d) => d.datname)).toEqual(
        [target, benutzt, fremd, retained].sort(),
      );
    });
    expect(log).toEqual([
      expect.stringContaining(`Datenbank ${benutzt} eines anderen Restore-Laufs ist in Benutzung`),
      `Rest eines abgebrochenen Restores entfernt: ${rest}`,
    ]);
  }, 60_000);

  it('beendet offene Sitzungen der Ziel-DB vor dem Austausch', async () => {
    const offen = new Client({ connectionString: withDatabase(target) });
    const beendet = new Promise<unknown>((resolve) => {
      offen.on('error', resolve);
    });
    await offen.connect();
    await replace();
    // 57P01 admin_shutdown: pg_terminate_backend
    await expect(beendet).resolves.toMatchObject({ code: '57P01' });
    await expect(wert(target)).resolves.toEqual({ wert: 'alt', spaeter: false });
  });

  it('übernimmt Eigentümer, Rechte, Einstellungen, Grenze, Locale und Kommentar', async () => {
    await admin.query(`DROP DATABASE ${target}`);
    await admin.query(`CREATE ROLE ${role} NOLOGIN`);
    await admin.query(
      `CREATE DATABASE ${target} TEMPLATE template0 OWNER ${role} ENCODING 'UTF8'
         LOCALE_PROVIDER icu ICU_LOCALE 'de-DE' LC_COLLATE 'C' LC_CTYPE 'C' CONNECTION LIMIT 37`,
    );
    await inside(target, (db) => db.query(NEWER));
    for (const statement of [
      `REVOKE CONNECT ON DATABASE ${target} FROM PUBLIC`,
      `GRANT CONNECT ON DATABASE ${target} TO taxtronik_app WITH GRANT OPTION`,
      `ALTER DATABASE ${target} SET search_path TO "$user", public, app`,
      `ALTER DATABASE ${target} SET statement_timeout TO '17s'`,
      `ALTER ROLE ${role} IN DATABASE ${target} SET application_name TO 'Kanzlei ''Muster'''`,
      `ALTER ROLE taxtronik_app IN DATABASE ${target} SET lock_timeout TO '9s'`,
      `COMMENT ON DATABASE ${target} IS 'Kanzlei ''Muster'''`,
    ]) {
      await admin.query(statement);
    }
    const eigenschaften = async () => {
      const { rows } = await admin.query(
        `SELECT pg_get_userbyid(datdba) AS owner, pg_encoding_to_char(encoding) AS encoding,
                datlocprovider, datcollate, datctype, datlocale, datconnlimit,
                (SELECT array_agg(a::text ORDER BY a::text) FROM unnest(datacl) a) AS acl,
                shobj_description(d.oid, 'pg_database') AS kommentar,
                (SELECT array_agg(coalesce(r.rolname, '-') || ' ' || cfg ORDER BY 1)
                   FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole,
                        unnest(s.setconfig) cfg
                  WHERE s.setdatabase = d.oid AND r.rolname IS DISTINCT FROM 'taxtronik_app')
                  AS settings
           FROM pg_database d WHERE datname = $1`,
        [target],
      );
      return rows[0];
    };
    const before = await eigenschaften();
    expect(before.settings).toHaveLength(3);
    const oid = await oidOf(target);
    await replace();
    expect(await oidOf(target)).not.toBe(oid);
    expect(await eigenschaften()).toEqual(before);
    // Einstellungen der Dienstrollen setzt nur applyCanonicalRoleSettings.
    const { rows } = await admin.query(
      `SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
        WHERE r.rolname = 'taxtronik_app'
          AND s.setdatabase = (SELECT oid FROM pg_database WHERE datname = $1)`,
      [target],
    );
    expect(rows).toEqual([]);
  });

  it('bildet auch aus einem Namen mit 63 Byte eindeutige Namen', async () => {
    const lang = prefix.padEnd(63, 'x');
    await admin.query(`ALTER DATABASE ${target} RENAME TO ${lang}`);
    const retained = await replace(fillOlder, lang);
    expect(Buffer.byteLength(retained)).toBe(63);
    expect((await databases()).map((d) => d.datname)).toEqual([lang, retained].sort());
    await expect(wert(lang)).resolves.toEqual({ wert: 'alt', spaeter: false });
  });

  it('lehnt die Wartungsdatenbank als Ziel ab', async () => {
    let aufgerufen = false;
    await anwendungAbgewiesen(
      replace(async () => {
        aufgerufen = true;
      }, 'postgres'),
      'Die Wartungsdatenbank postgres ist kein Restore-Ziel.',
    );
    expect(aufgerufen).toBe(false);
  });
});
