// =============================================================================
// Eine Datenbank je Vitest-Prozess für die DB-Suiten (globalSetup).
//
// Die Suiten eines Laufs teilten sich eine Datenbank und liefen deshalb
// nacheinander. Jetzt kopiert PostgreSQL die migrierte Datenbank je Prozess
// (CREATE DATABASE … TEMPLATE); ./prozess-datenbank.setup.ts stellt die
// Verbindungen des Prozesses darauf um. Suiten im selben Prozess laufen weiter
// nacheinander, Suiten in verschiedenen Prozessen sehen sich nicht.
//
// Nicht getrennt sind Rollen, pg_stat_activity und andere serverweite Zustände.
//
// Vor dem Löschen rechnet die CLI hinter `pnpm verify:chain` in jeder Kopie die
// Auditketten nach, die die Suiten dort hinterlassen haben
// (AUDIT-HASH-CHAIN-001). Eine gebrochene Kette lässt den Lauf scheitern.
//
// Die Zahl der Prozesse kommt aus dbSuiteLauf() (scripts/ci/db-suites.mjs).
// Mit DB_TEST_WORKERS=1 entfällt die Kopie, und die Suiten laufen wie früher
// nacheinander direkt auf der angegebenen Datenbank.
// =============================================================================

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import type { TestProject } from 'vitest/node';
import {
  ausgangsUrls,
  DATENBANK_VARIABLEN,
  LAUF_VARIABLE,
  LOKAL,
  mitDatenbank,
  prozessDatenbank,
  PROZESS_PRAEFIX,
} from './prozess-datenbank';

function verwaltungsUrl(url: string): string {
  if (!LOKAL.includes(new URL(url).hostname)) {
    throw new Error(
      'Die DB-Suiten legen Datenbanken an und laufen nur gegen einen lokalen Server.',
    );
  }
  return url;
}

/**
 * CREATE DATABASE … TEMPLATE kopiert Inhalt, Schema und Rechte an Objekten, aber
 * weder Rolleneinstellungen (pg_db_role_setting) noch Rechte und Einstellungen der
 * Datenbank selbst. Ohne sie fehlte den Suiten etwa der lock_timeout der App-Rolle.
 */
async function einstellungenUebernehmen(db: Client, von: string, nach: string): Promise<void> {
  const { rows } = await db.query<{ rolle: string | null; name: string; wert: string }>(
    `SELECT r.rolname AS rolle, split_part(e.eintrag, '=', 1) AS name,
            substr(e.eintrag, strpos(e.eintrag, '=') + 1) AS wert
       FROM pg_db_role_setting s
       JOIN pg_database d ON d.oid = s.setdatabase AND d.datname = $1
       LEFT JOIN pg_roles r ON r.oid = s.setrole
       CROSS JOIN LATERAL unnest(s.setconfig) AS e(eintrag)`,
    [von],
  );
  for (const { rolle, name, wert } of rows) {
    const ziel = rolle
      ? `ROLE ${escapeIdentifier(rolle)} IN DATABASE ${escapeIdentifier(nach)}`
      : `DATABASE ${escapeIdentifier(nach)}`;
    await db.query(`ALTER ${ziel} SET ${escapeIdentifier(name)} = ${escapeLiteral(wert)}`);
  }
  // Nur der Wegwerf-Kopie: gleiche Zugriffsliste wie die Quelle.
  await db.query(
    `UPDATE pg_database SET datacl = (SELECT datacl FROM pg_database WHERE datname = $1)
      WHERE datname = $2`,
    [von, nach],
  );
}

/**
 * Entfernt Kopien abgebrochener Läufe. Ein laufender Lauf hält seine Verbindung mit
 * dem eigenen Kennzeichen offen, bevor er Kopien anlegt; seine bleiben stehen.
 */
async function resteEntfernen(db: Client, quelle: string): Promise<void> {
  const { rows } = await db.query<{ datname: string }>(
    `SELECT d.datname FROM pg_database d
      WHERE starts_with(d.datname, $1)
        AND d.datname ~ '_[0-9a-f]{8}_[0-9]+$'
        AND NOT EXISTS (
          SELECT 1 FROM pg_stat_activity a
           WHERE a.application_name = $2 || substring(d.datname from '_([0-9a-f]{8})_[0-9]+$'))`,
    [`${quelle}${PROZESS_PRAEFIX}`, KENNZEICHEN],
  );
  for (const { datname } of rows) {
    await db.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(datname)} WITH (FORCE)`);
  }
}

const KENNZEICHEN = 'db-suiten ';
const EVIDENCE = fileURLToPath(new URL('../../../evidence', import.meta.url));

/** Rechnet die Auditketten einer Kopie nach; Rückgabe: Befund oder null. */
async function kettenBefund(url: string): Promise<string | null> {
  try {
    await promisify(execFile)('pnpm', ['exec', 'tsx', 'src/cli/verify.ts'], {
      cwd: EVIDENCE,
      env: { ...process.env, DATABASE_URL: url },
      maxBuffer: 64 * 1024 * 1024,
    });
    return null;
  } catch (error) {
    const { stdout = '', stderr = '', message } = error as Error & Record<string, string>;
    const bruch = stdout.split('\n').filter((zeile) => /✗|Tenant|Kanzlei/.test(zeile));
    return [message, ...bruch, stderr].join('\n');
  }
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | void> {
  const verbindung = process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL'];
  if (!verbindung) return;
  const anzahl = Number(project.config.maxWorkers);
  if (!Number.isInteger(anzahl) || anzahl < 1) {
    throw new Error(
      `maxWorkers der DB-Suiten ist keine Zahl: ${String(project.config.maxWorkers)}`,
    );
  }
  const url = verwaltungsUrl(verbindung);
  const quelle = decodeURIComponent(new URL(url).pathname.slice(1));
  for (const [name, wert] of ausgangsUrls(process.env)) {
    if (decodeURIComponent(new URL(wert).pathname.slice(1)) !== quelle) {
      throw new Error(
        `${DATENBANK_VARIABLEN.join(', ')} meinen verschiedene Datenbanken (${name}).`,
      );
    }
  }
  const lauf = randomBytes(4).toString('hex');
  const db = new Client({
    connectionString: mitDatenbank(url, 'postgres'),
    application_name: KENNZEICHEN + lauf,
  });
  await db.connect();
  const kopien = (): string[] =>
    Array.from({ length: anzahl }, (_, i) => prozessDatenbank(quelle, lauf, i + 1));
  const abbauen = async (): Promise<void> => {
    try {
      for (const name of kopien()) {
        await db.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
      }
    } finally {
      await db.end();
    }
  };
  try {
    await resteEntfernen(db, quelle);
    for (const name of kopien()) {
      await db.query(
        `CREATE DATABASE ${escapeIdentifier(name)} TEMPLATE ${escapeIdentifier(quelle)}`,
      );
      await einstellungenUebernehmen(db, quelle, name);
    }
  } catch (error) {
    await abbauen();
    const { code } = error as { code?: string };
    if (code === '42501') {
      throw new Error(
        `Die Rolle aus ${verbindung === process.env['DATABASE_URL'] ? 'DATABASE_URL' : 'EVIDENCE_DB_ADMIN_URL'} ` +
          'darf keine Datenbanken anlegen. EVIDENCE_DB_ADMIN_URL auf die Verwaltungsrolle des ' +
          'Testservers setzen oder mit DB_TEST_WORKERS=1 ohne Kopien testen.',
        { cause: error },
      );
    }
    if (code === '55006') {
      throw new Error(
        `Die Datenbank ${quelle} ist in Benutzung und lässt sich nicht kopieren ` +
          '(läuft pnpm dev oder Prisma Studio?). Verbindungen beenden oder mit ' +
          'DB_TEST_WORKERS=1 nacheinander direkt auf ihr testen.',
        { cause: error },
      );
    }
    throw error;
  }
  process.env[LAUF_VARIABLE] = lauf;
  return async () => {
    const befunde = await Promise.all(
      kopien().map((name) => kettenBefund(mitDatenbank(url, name))),
    );
    const fehler = befunde
      .filter((befund) => befund !== null)
      .map((befund) => `Auditkette nicht schlüssig: ${befund}`);
    // Ein Fehler beim Löschen darf einen Kettenbruch nicht verdecken.
    await abbauen().catch((error: unknown) => fehler.push(`Kopien nicht gelöscht: ${error}`));
    if (fehler.length > 0) {
      // Vitest meldet Fehler beim Abbau nur und beendet sich sonst mit 0.
      process.exitCode = 1;
      throw new Error(`Abbau der DB-Suiten:\n${fehler.join('\n')}`);
    }
  };
}
