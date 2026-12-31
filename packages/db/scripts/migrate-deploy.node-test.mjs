import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { executeMigrationWorkflow, loadRepositoryEnvironment } from './migrate-deploy.mjs';
import { inspectOpenMigration, isSingleTransaction } from './open-migration.mjs';

function runScenario(recoveryState) {
  const calls = [];
  executeMigrationWorkflow({
    checkLineEndings: () => calls.push('eol'),
    inspectRecovery: () => recoveryState,
    verifyLedger: (phase) => calls.push(`ledger:${phase}`),
    runPrisma: (args) => calls.push(`prisma:${args.join(' ')}`),
  });
  return calls;
}

test('loads DATABASE_URL from the repository env file without overriding the process', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'migration-deploy-env-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const envFile = join(root, '.env');
  writeFileSync(envFile, 'DATABASE_URL=postgresql://from-file\n');
  const previous = process.env.DATABASE_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  });

  delete process.env.DATABASE_URL;
  loadRepositoryEnvironment(envFile);
  assert.equal(process.env.DATABASE_URL, 'postgresql://from-file');

  process.env.DATABASE_URL = 'postgresql://from-process';
  loadRepositoryEnvironment(envFile);
  assert.equal(process.env.DATABASE_URL, 'postgresql://from-process');
});

test('runs line endings, both ledger gates and deploy in order without a journal', () => {
  assert.deepEqual(runScenario('no-journal'), [
    'eol',
    'ledger:before-deploy',
    'prisma:migrate deploy',
    'ledger:after-deploy',
  ]);
});

test('löst einen geklärten offenen Eintrag vor dem Lauf auf', () => {
  for (const verdict of ['rolled-back', 'applied'])
    assert.deepEqual(runScenario(`${verdict} 20260801003400_gwg_fail_closed_and_destruction`), [
      'eol',
      `prisma:migrate resolve --${verdict} 20260801003400_gwg_fail_closed_and_destruction`,
      'ledger:before-deploy',
      'prisma:migrate deploy',
      'ledger:after-deploy',
    ]);
});

test('lässt einen ungeklärten Eintrag stehen, die Ledger-Prüfung bricht dann ab', () => {
  assert.deepEqual(runScenario('nothing-to-resolve'), [
    'eol',
    'ledger:before-deploy',
    'prisma:migrate deploy',
    'ledger:after-deploy',
  ]);
});

test('keeps every other recovery state fail-closed', () => {
  for (const state of ['unexpected', 'unclear 20260801003400_x', 'applied', 'applied x; DROP'])
    assert.throws(() => runScenario(state), /Unbekanntes Ergebnis/);
});

test('nennt nach einem Abbruch den nächsten Schritt', (t) => {
  const ausgabe = t.mock.method(console, 'error', () => {});
  assert.throws(
    () =>
      executeMigrationWorkflow({
        checkLineEndings: () => {},
        inspectRecovery: () => 'no-journal',
        verifyLedger: (phase) => assert.equal(phase, 'before-deploy'),
        runPrisma: () => {
          throw new Error('Exit 1');
        },
      }),
    /Exit 1/,
  );
  assert.match(ausgabe.mock.calls[0].arguments[0], /denselben Befehl erneut ausfuehren/);
});

test('gibt Prisma keine Eingabe und lässt es nichts nach außen fragen', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'migration-deploy-prisma-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = join(root, 'prisma.mjs');
  writeFileSync(
    cli,
    `import { readFileSync } from 'node:fs';
     console.log(JSON.stringify([process.argv.slice(2), readFileSync(0, 'utf8'), process.env.CHECKPOINT_DISABLE]));`,
  );
  const launcher = new URL('./migrate-deploy.mjs', import.meta.url).href;
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `(await import(${JSON.stringify(launcher)})).runPrismaCli(${JSON.stringify(cli)}, ['migrate', 'deploy'])`,
    ],
    { input: 'Yes\n', encoding: 'utf8' },
  );
  assert.equal(stdout.trim(), JSON.stringify([['migrate', 'deploy'], '', '1']), stderr);
});

// Scheitert eine Anweisung zwischen BEGIN und COMMIT, meldet Prisma nur „current transaction is
// aborted“. Ein eigener Abbruch mit Ursache und Abhilfe steht deshalb vor BEGIN. Frühere
// Migrationen sind veröffentlicht und bleiben, wie sie sind.
const UNVEROEFFENTLICHT_AB = '20261228';

/** Blöcke, die mit eigener Meldung abbrechen können, obwohl die Transaktion schon offen ist. */
const abbruecheNachBegin = (sql) =>
  [...sql.matchAll(/^DO (\$\w*\$)[\s\S]*?\1/gm)].filter(
    (block) => block[0].includes('RAISE EXCEPTION') && /^BEGIN;$/m.test(sql.slice(0, block.index)),
  );

test('eigene Abbrüche einer Migration stehen vor BEGIN', () => {
  const ordner = new URL('../prisma/migrations/', import.meta.url);
  const mitAbbruch = [];
  for (const name of readdirSync(ordner)) {
    if (!/^\d{14}_/.test(name) || name < UNVEROEFFENTLICHT_AB) continue;
    const sql = readFileSync(new URL(`${name}/migration.sql`, ordner), 'utf8');
    assert.equal(abbruecheNachBegin(sql).length, 0, name);
    if (/^DO [\s\S]*?RAISE EXCEPTION/m.test(sql)) mitAbbruch.push(name);
  }
  assert.ok(mitAbbruch.length >= 4, 'keine Migration mit eigenem Abbruch gefunden');
  assert.equal(
    abbruecheNachBegin("BEGIN;\n\nDO $$\nBEGIN\n RAISE EXCEPTION 'x';\nEND\n$$;").length,
    1,
  );
});

// Nur dann lässt sich ein abgebrochener Lauf fortsetzen: Prisma führt jede Anweisung einzeln
// aus, ein Abbruch zwischen zwei Transaktionen hinterließe eine halbe Migration.
test('jede neue Migration ist eine einzige Transaktion', () => {
  const ordner = new URL('../prisma/migrations/', import.meta.url);
  for (const name of readdirSync(ordner)) {
    if (!/^\d{14}_/.test(name) || name < UNVEROEFFENTLICHT_AB) continue;
    const sql = readFileSync(new URL(`${name}/migration.sql`, ordner), 'utf8');
    assert.equal(isSingleTransaction(sql), true, name);
    const davor = /^([\s\S]*?)^BEGIN;$/m.exec(sql)?.[1] ?? '';
    // Eine Rolle legt der Block davor nur an, wenn sie fehlt; das darf sich wiederholen.
    assert.doesNotMatch(
      davor.replace(/--.*$/gm, ''),
      /^\s*(INSERT|UPDATE|DELETE|CREATE(?! ROLE)|ALTER|DROP|GRANT|REVOKE|TRUNCATE)\b/im,
      `${name} ändert schon vor BEGIN etwas`,
    );
  }
});

test('erkennt, ob ein Skript eine einzige Transaktion ist', () => {
  const pruefung = "DO $$\nBEGIN\n RAISE EXCEPTION 'x;';\nEND $$;";
  for (const sql of [
    'BEGIN;\nCREATE TABLE a();\nCOMMIT;\n',
    `-- Kopf; mit Semikolon\n${pruefung}\nBEGIN;\n${pruefung}\nSELECT 'COMMIT;';\nCOMMIT;`,
    "ALTER TYPE x ADD VALUE 'y';",
    pruefung,
  ])
    assert.equal(isSingleTransaction(sql), true, sql);
  for (const sql of [
    'CREATE TABLE a();\nCREATE TABLE b();',
    'CREATE TABLE a();\nBEGIN;\nCREATE TABLE b();\nCOMMIT;',
    'BEGIN;\nCREATE TABLE a();\nCOMMIT;\nCREATE TABLE b();',
    'BEGIN;\nCOMMIT;\nBEGIN;\nCOMMIT;',
    'BEGIN;\nCREATE TABLE a();',
    '',
  ])
    assert.equal(isSingleTransaction(sql), false, sql);
});

const NAME = '20270101000000_probe';
const SQL = 'BEGIN;\nCREATE FUNCTION app.probe() RETURNS int AS $$ SELECT 1 $$;\nCOMMIT;';

/** Offene Einträge des Journals, jüngere und fehlende Objekte im Katalog, Datei im Repository. */
function urteil({
  offen = [{}],
  juenger = [],
  fehlend = [],
  datei = { sql: SQL, checksum: 'p' },
} = {}) {
  const zeilen = offen.map((zeile) => ({
    id: '1',
    migration_name: NAME,
    checksum: 'p',
    logs: null,
    applied_steps_count: 0,
    ...zeile,
  }));
  const client = {
    query: async (text) => ({
      rows: text.includes('finished_at IS NULL')
        ? zeilen
        : (text.includes('unnest') ? fehlend : juenger).map((name) => ({ name })),
    }),
  };
  return inspectOpenMigration(client, () => datei).then((ergebnis) => ergebnis?.verdict);
}

test('unterscheidet zurückgerollt, übernommen und unklar', async () => {
  assert.equal(await urteil({ offen: [] }), undefined);
  assert.equal(await urteil(), 'rolled-back');
  assert.equal(await urteil({ offen: [{ logs: 'ERROR: 23505' }] }), 'rolled-back');
  assert.equal(await urteil({ juenger: ['probe'] }), 'applied');
  assert.equal(await urteil({ offen: [{ applied_steps_count: 1 }] }), 'applied');
  assert.equal(await urteil({ juenger: ['fremd'] }), 'unclear');
  assert.equal(await urteil({ fehlend: ['geloescht'] }), 'applied');
  assert.equal(await urteil({ offen: [{}, {}] }), 'unclear');
  assert.equal(await urteil({ datei: null }), 'unclear');
  assert.equal(await urteil({ datei: { sql: SQL, checksum: 'neu' } }), 'unclear');
  assert.equal(
    await urteil({ datei: { sql: 'SELECT 1; SELECT 2;', checksum: 'p' }, juenger: ['probe'] }),
    'unclear',
  );
});
