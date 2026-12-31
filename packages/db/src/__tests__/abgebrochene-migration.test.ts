// =============================================================================
// Abgebrochener Migrationslauf gegen echtes PostgreSQL und die echte Prisma-CLI: Derselbe Befehl
// setzt ihn fort, ohne `prisma migrate resolve` von Hand. Was aus der offenen Migration wurde,
// liest scripts/open-migration.mjs am Katalog ab.
// =============================================================================
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { requireDatabaseUrl } from '../prisma-adapter';
import { mitRollensperre } from '../testing/rollensperre';

const url = requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL');
const datei = (pfad: string) => fileURLToPath(new URL(`../../${pfad}`, import.meta.url));
const datenbank = `taxtronik_abbruch_${randomBytes(4).toString('hex')}`;
const adresse = (name: string) => {
  const ziel = new URL(url);
  ziel.pathname = `/${name}`;
  return ziel.toString();
};

/** Bricht mitten in der Transaktion ab: Nichts davon bleibt. */
const MITTENDRIN = '20261229100100_mandantengrenze_akte';
/** Brechen nach dem COMMIT ab, bevor Prisma den Eintrag abschließt: Alles davon bleibt. */
const NUR_OHNE_EINTRAG = '20261230233300_analysen_und_stapel_je_anweisung';
/** Löscht nur; im Katalog bleibt nichts zurück. */
const LOESCHT = '20261005100500_drop_redundant_indexes';
const HALT = 4711;

const admin = new Client({ connectionString: adresse('postgres') });
const db = new Client({ connectionString: adresse(datenbank) });
const laeufe: ChildProcess[] = [];

/** Der Befehl des migrate-Containers, in eigener Prozessgruppe. */
function migrieren() {
  const lauf = spawn(process.execPath, [datei('scripts/migrate-deploy.mjs')], {
    env: { ...process.env, DATABASE_URL: adresse(datenbank) },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  laeufe.push(lauf);
  let ausgabe = '';
  for (const kanal of [lauf.stdout, lauf.stderr])
    kanal.on('data', (teil: Buffer) => void (ausgabe += teil.toString('utf8')));
  return { lauf, ausgabe: () => ausgabe, ende: once(lauf, 'close') };
}

const abbrechen = (lauf: ChildProcess) => {
  if (lauf.exitCode === null && lauf.signalCode === null) process.kill(-lauf.pid!, 'SIGKILL');
};

/** Startet einen Lauf, bricht ihn an der angehaltenen Stelle ab und gibt sie danach frei. */
async function abgebrochenerLauf(): Promise<string> {
  await db.query('SELECT pg_advisory_lock($1)', [HALT]);
  const { lauf, ausgabe, ende } = migrieren();
  let wartend: number | undefined;
  while (!wartend) {
    if (lauf.exitCode !== null) throw new Error(`Lauf nicht angehalten:\n${ausgabe()}`);
    await new Promise((weiter) => setTimeout(weiter, 50));
    const { rows } = await db.query<{ pid: number }>(
      `SELECT pid FROM pg_locks
        WHERE locktype = 'advisory' AND objid = $1 AND NOT granted
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      [HALT],
    );
    wartend = rows[0]?.pid;
  }
  abbrechen(lauf);
  await ende;
  await db.query('SELECT pg_terminate_backend($1)', [wartend]);
  await db.query('SELECT pg_advisory_unlock($1)', [HALT]);
  return ausgabe();
}

const eintraege = async (name: string) =>
  (
    await db.query<{ fertig: boolean; zurueck: boolean }>(
      `SELECT finished_at IS NOT NULL AS fertig, rolled_back_at IS NOT NULL AS zurueck
         FROM public._prisma_migrations WHERE migration_name = $1 ORDER BY started_at, finished_at`,
      [name],
    )
  ).rows;

beforeAll(async () => {
  await admin.connect();
  await admin.query(`CREATE DATABASE ${datenbank}`);
  await db.connect();
  await mitRollensperre(() =>
    db.query(readFileSync(datei('prisma/init/01_bootstrap.sql'), 'utf8')),
  );
  // Das Journal, wie Prisma es anlegt, mit zwei Haltepunkten.
  await db.query(`
    CREATE TABLE public._prisma_migrations (
      id varchar(36) PRIMARY KEY NOT NULL,
      checksum varchar(64) NOT NULL,
      finished_at timestamptz,
      migration_name varchar(255) NOT NULL,
      logs text,
      rolled_back_at timestamptz,
      started_at timestamptz NOT NULL DEFAULT now(),
      applied_steps_count integer NOT NULL DEFAULT 0
    );
    CREATE FUNCTION public.halt_in_migration() RETURNS event_trigger LANGUAGE plpgsql AS $$
    BEGIN
      -- Nur beim ersten Anlauf dieser Migration.
      IF (SELECT array_agg(finished_at IS NULL AND rolled_back_at IS NULL)
            FROM public._prisma_migrations
           WHERE migration_name = '${MITTENDRIN}') = ARRAY[true] THEN
        PERFORM pg_advisory_lock(${HALT});
      END IF;
    END $$;
    CREATE EVENT TRIGGER halt_in_migration ON ddl_command_end
      EXECUTE FUNCTION public.halt_in_migration();
    CREATE FUNCTION public.halt_vor_eintrag() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.rolled_back_at IS NULL THEN PERFORM pg_advisory_lock(${HALT}); END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER halt_vor_eintrag BEFORE UPDATE ON public._prisma_migrations
      FOR EACH ROW WHEN (NEW.migration_name IN ('${LOESCHT}', '${NUR_OHNE_EINTRAG}'))
      EXECUTE FUNCTION public.halt_vor_eintrag();`);
});

afterAll(async () => {
  laeufe.forEach(abbrechen);
  await db.end();
  await mitRollensperre(() => admin.query(`DROP DATABASE IF EXISTS ${datenbank} WITH (FORCE)`));
  await admin.end();
});

it('setzt einen dreimal abgebrochenen Lauf mit demselben Befehl fort', async () => {
  // Alle Migrationen, die Attribute der Dienstrollen ändern, liegen vor dem zweiten Haltepunkt.
  await mitRollensperre(async () => {
    await abgebrochenerLauf();
    expect(await eintraege(LOESCHT)).toEqual([{ fertig: false, zurueck: false }]);
    expect(await abgebrochenerLauf()).toContain(`${LOESCHT}: vollstaendig uebernommen`);
  });
  expect(await eintraege(MITTENDRIN)).toEqual([{ fertig: false, zurueck: false }]);

  const dritter = await abgebrochenerLauf();
  expect(dritter).toContain(`${MITTENDRIN}: nichts uebernommen, sie laeuft erneut`);
  expect(await eintraege(MITTENDRIN)).toEqual([
    { fertig: false, zurueck: true },
    { fertig: true, zurueck: false },
  ]);
  expect(await eintraege(NUR_OHNE_EINTRAG)).toEqual([{ fertig: false, zurueck: false }]);

  const letzter = migrieren();
  const [code] = (await letzter.ende) as [number];
  expect(letzter.ausgabe()).toContain(`${NUR_OHNE_EINTRAG}: vollstaendig uebernommen`);
  expect(code, letzter.ausgabe()).toBe(0);

  const namen = readdirSync(datei('prisma/migrations')).filter((name) => /^\d{14}_/.test(name));
  const { rows } = await db.query<{ name: string }>(
    `SELECT migration_name AS name FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1`,
  );
  expect(rows.map(({ name }) => name)).toEqual(namen.sort());
}, 240_000);
