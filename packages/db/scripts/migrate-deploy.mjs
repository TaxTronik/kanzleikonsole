#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptFile = fileURLToPath(import.meta.url);
const scriptDir = dirname(scriptFile);
const packageRoot = resolve(scriptDir, '..');
const repositoryEnv = resolve(packageRoot, '..', '..', '.env');

const ABBRUCH = `[migrate:deploy] Scheiterte eine Migration, ist sie vollstaendig zurueckgerollt. Name, Ursache und Abhilfe stehen oben.
  Steht dort nur "current transaction is aborted", nennt das Protokoll von PostgreSQL die Ursache.
  Ursache beheben und denselben Befehl erneut ausfuehren; der Lauf setzt dort fort.
  Ablauf im Betrieb: docs/operations/day-2-operations.md, Abschnitt "Abgebrochene Migration".`;

const RESOLVED = {
  'rolled-back': 'nichts uebernommen, sie laeuft erneut',
  applied: 'vollstaendig uebernommen, nur der Eintrag im Journal fehlt',
};

export function loadRepositoryEnvironment(envFile = repositoryEnv) {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

export function executeMigrationWorkflow({
  checkLineEndings,
  inspectRecovery,
  verifyLedger,
  runPrisma,
}) {
  checkLineEndings();
  const recoveryState = inspectRecovery();
  const [, verdict, migration] = /^(rolled-back|applied) (\d{14}_\w+)$/.exec(recoveryState) ?? [];
  if (verdict) {
    console.log(`INFO: Abgebrochene Migration ${migration}: ${RESOLVED[verdict]}.`);
    runPrisma(['migrate', 'resolve', `--${verdict}`, migration]);
  } else if (recoveryState !== 'no-journal' && recoveryState !== 'nothing-to-resolve') {
    throw new Error(`Unbekanntes Ergebnis der Migration-Recovery-Pruefung: ${recoveryState}`);
  }

  verifyLedger('before-deploy');
  try {
    runPrisma(['migrate', 'deploy']);
  } catch (error) {
    console.error(ABBRUCH);
    throw error;
  }
  verifyLedger('after-deploy');
}

function run(command, args, { capture = false, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd: packageRoot,
    env,
    encoding: capture ? 'utf8' : undefined,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} fehlgeschlagen (Exit ${result.status}).`);
  }
  return capture ? (result.stdout ?? '').trim() : '';
}

/**
 * Nach einem Abbruch (Strg-C) fragt Prisma am Terminal, ob es einen Fehlerbericht senden soll, und
 * wartet ohne Ende. Ohne Eingabekanal endet es mit seinem Fehler. Nach neuen Versionen fragt es nicht.
 */
export function runPrismaCli(prismaCli, args) {
  run(process.execPath, [prismaCli, ...args], {
    env: { ...process.env, CHECKPOINT_DISABLE: '1' },
  });
}

function parsePrismaCli(args) {
  if (args.length === 0) return createRequire(import.meta.url).resolve('prisma/build/index.js');
  if (args.length === 2 && args[0] === '--prisma-cli') return resolve(args[1]);
  throw new Error('Aufruf: migrate-deploy.mjs [--prisma-cli <prisma/build/index.js>]');
}

export function main(args = process.argv.slice(2)) {
  loadRepositoryEnvironment();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL fehlt (Prozess und .env).');

  const prismaCli = parsePrismaCli(args);
  const lineEndingCheck = resolve(scriptDir, 'check-migration-line-endings.mjs');
  const recoveryCheck = resolve(scriptDir, 'inspect-migration-recovery.mjs');
  const ledgerCheck = resolve(scriptDir, 'verify-migration-ledger.mjs');

  executeMigrationWorkflow({
    checkLineEndings: () => run(process.execPath, [lineEndingCheck]),
    inspectRecovery: () => run(process.execPath, [recoveryCheck], { capture: true }),
    verifyLedger: (phase) => run(process.execPath, [ledgerCheck, `--${phase}`]),
    runPrisma: (prismaArgs) => runPrismaCli(prismaCli, prismaArgs),
  });
}

if (process.argv[1] && resolve(process.argv[1]) === scriptFile) {
  try {
    main();
  } catch (error) {
    console.error('[migrate:deploy] FATAL:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
