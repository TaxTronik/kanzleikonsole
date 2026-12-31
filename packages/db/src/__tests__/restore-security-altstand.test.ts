// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// =============================================================================
// Restore-Abnahme für ältere Schemastände.
//
// Der Weg zurück über Migrationen hinweg (docs/operations/disaster-recovery.md,
// Abschnitt 9.2) spielt den Dump des Vor-Releases mit der CLI des neueren
// Standes ein. Tabellen aus späteren Migrationen fehlen dort zu Recht; die
// Abnahme muss den Stand trotzdem vollständig prüfen und annehmen. Belegt wird
// das an einer eigenen Datenbank für JEDEN Stand ab der Owner-Rolle (S-01):
// Sie wird Migration für Migration aufgebaut und nach jeder abgenommen.
// =============================================================================
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, requireDatabaseUrl } from '../prisma-adapter';
import {
  applyCanonicalRoleSettings,
  assertRestoreTargetSecurity,
  RESTORE_GATE_LATER_TABLES,
} from '../restore-security';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { mitRollensperre } from '../testing/rollensperre';

const PRISMA = fileURLToPath(new URL('../../prisma/', import.meta.url));
const OWNER_ROLE_MIGRATION = '20261006160000_owner_role_least_privilege';
const migrations = readdirSync(join(PRISMA, 'migrations'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const url = requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL');
// Nur intern erzeugte ASCII-Kennung erreicht DDL. Die Startzeit im Namen erlaubt
// es, Reste abgebrochener Läufe zu entfernen, ohne parallele Läufe zu treffen.
const PREFIX = 'tt_restore_altstand_';
const REST_NACH_MS = 60 * 60_000;
const scratch = `${PREFIX}${Date.now()}_${randomBytes(6).toString('hex')}`;
const scratchUrl = (() => {
  const parsed = new URL(url);
  parsed.pathname = `/${scratch}`;
  return parsed.toString();
})();
// Ein Client für alle Abnahmen: je Abnahme ein neuer wären Hunderte Verbindungen.
const pruefer = new PrismaClient({ adapter: createPostgresAdapter(scratchUrl) });
const probeFor = () => ({
  $queryRaw: pruefer.$queryRaw.bind(pruefer),
  $executeRawUnsafe: pruefer.$executeRawUnsafe.bind(pruefer),
  $disconnect: async () => {},
});
const admin = new Client({ connectionString: url });
let db: Client;

function sql(...path: string[]): string {
  return readFileSync(join(PRISMA, ...path), 'utf8').replace(/\r\n/g, '\n');
}

/** Wie `prisma migrate deploy`: Eintrag im Ledger mit SHA-256 der Datei, Datei, Abschluss. */
async function migrate(name: string): Promise<void> {
  const text = sql('migrations', name, 'migration.sql');
  // CREATE INDEX CONCURRENTLY läuft nur allein: Anweisungen vor BEGIN getrennt senden.
  const teile = text.includes('CREATE INDEX CONCURRENTLY') ? text.split(/^(?=BEGIN;$)/m) : [text];
  await db.query(
    'INSERT INTO _prisma_migrations (id, checksum, migration_name) VALUES (gen_random_uuid()::text, $1, $2)',
    [createHash('sha256').update(text).digest('hex'), name],
  );
  const anwenden = async () => {
    for (const teil of teile) await db.query(teil);
  };
  await (/\b(?:ALTER|CREATE) ROLE\b/.test(text) ? mitRollensperre(anwenden) : anwenden());
  await db.query(
    'UPDATE _prisma_migrations SET finished_at = now(), applied_steps_count = 1 WHERE migration_name = $1',
    [name],
  );
}

/** Datenbanken abgebrochener Läufe; ältere Namen tragen keine Startzeit. */
async function entferneReste(): Promise<void> {
  const { rows } = await admin.query<{ datname: string }>(
    `SELECT datname FROM pg_database d WHERE datname LIKE $1
        AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname)`,
    [`${PREFIX.replaceAll('_', '\\_')}%`],
  );
  for (const { datname } of rows) {
    const start = Number(/^tt_restore_altstand_(\d{13})_[0-9a-f]{12}$/.exec(datname)?.[1]);
    if (start < Date.now() - REST_NACH_MS)
      await mitRollensperre(() => admin.query(`DROP DATABASE IF EXISTS ${datname}`));
  }
}

beforeAll(async () => {
  await admin.connect();
  await entferneReste();
  await admin.query(`CREATE DATABASE ${scratch}`);
  db = new Client({ connectionString: scratchUrl });
  await db.connect();
  await db.query("SET client_min_messages = 'warning'");
  await mitRollensperre(() => db.query(sql('init', '01_bootstrap.sql')));
  await db.query(`CREATE TABLE _prisma_migrations (
    id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
    migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
    started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
  // Wie restore.ts vor pg_restore: Rolleneinstellungen gehören nicht zum Dump.
  await mitRollensperre(() => applyCanonicalRoleSettings(scratchUrl, probeFor));
}, 60_000);

afterAll(async () => {
  await pruefer.$disconnect();
  await db?.end();
  await mitRollensperre(() => admin.query(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`));
  await admin.end();
}, 60_000);

describe('Restore-Abnahme an jedem Stand ab der Owner-Rolle', () => {
  it('weist einen Stand vor der Owner-Rolle mit Anleitung ab', async () => {
    for (const name of migrations.filter((m) => m < OWNER_ROLE_MIGRATION)) await migrate(name);
    await anwendungAbgewiesen(
      assertRestoreTargetSecurity(scratchUrl, probeFor),
      /Migration 20261006160000 \(S-01\).*mit dem passenden alten Release wiederherstellen/s,
    );
  }, 180_000);

  it('nimmt jeden späteren Stand an, auch ohne die Tabellen folgender Migrationen', async () => {
    const later = migrations.filter((m) => m >= OWNER_ROLE_MIGRATION);
    expect(later.length).toBeGreaterThan(RESTORE_GATE_LATER_TABLES.length);
    for (const name of later) {
      await migrate(name);
      await expect(
        mitRollensperre(() => assertRestoreTargetSecurity(scratchUrl, probeFor)),
        name,
      ).resolves.toBe(undefined);
    }
  }, 180_000);
});
