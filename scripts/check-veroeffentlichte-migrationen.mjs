#!/usr/bin/env node
// Eine veröffentlichte Migration bleibt, wie sie ist: Vorhandene Datenbanken haben sie mit
// ihrer Prüfsumme ausgeführt, und `migrate:deploy` bricht dort bei jeder Abweichung ab.
//
// Veröffentlicht ist, was in der Vergleichsbasis liegt. Sie kommt wie bei `fachkatalog:diff`
// aus FACHKATALOG_PR_BASE oder FACHKATALOG_PUSH_BASE, sonst aus dem Standardzweig von origin.
// Verglichen wird mit dem Arbeitsverzeichnis, also auch mit noch nicht committeten Änderungen.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONEN = 'packages/db/prisma/migrations';

/** Vergleichsbasis als Commit; wirft, wenn sie nicht erreichbar ist. */
export function vergleichsbasis(env, git) {
  const wert = (name) => (env[name] ?? '').trim();
  const verlangt = [wert('FACHKATALOG_PR_BASE'), wert('FACHKATALOG_PUSH_BASE')].find(
    (basis) => basis && !/^0+$/.test(basis),
  );
  const ref = verlangt ?? `refs/remotes/origin/${wert('FACHKATALOG_DEFAULT_BRANCH') || 'main'}`;
  try {
    return git('merge-base', ref, 'HEAD').trim();
  } catch {
    throw new Error(
      `Vergleichsbasis ${ref} ist nicht erreichbar; ob veröffentlichte Migrationen unverändert ` +
        'sind, wurde nicht geprüft. Abhilfe: `git fetch origin main` oder FACHKATALOG_PR_BASE=<Commit>.',
    );
  }
}

/** Migrationen der Basis, deren Inhalt fehlt oder abweicht. Umbenannt zählt als gelöscht. */
export function abweichungen(basis, git) {
  const nach = (filter) =>
    git('diff', '--name-only', '--no-renames', filter, '-z', basis, '--', MIGRATIONEN)
      .split('\0')
      .filter((pfad) => pfad.endsWith('/migration.sql'));
  return [
    ...nach('--diff-filter=D').map((pfad) => `gelöscht oder umbenannt: ${pfad}`),
    ...nach('--diff-filter=ad').map((pfad) => `geändert: ${pfad}`),
  ];
}

export function pruefen(env = process.env, cwd = process.cwd()) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const basis = vergleichsbasis(env, git);
  const anzahl = git('ls-tree', '-r', '-z', '--name-only', basis, '--', MIGRATIONEN)
    .split('\0')
    .filter((pfad) => pfad.endsWith('/migration.sql')).length;
  if (anzahl === 0) throw new Error(`Vergleichsbasis ${basis} enthält keine Migrationen.`);
  return { basis, anzahl, befunde: abweichungen(basis, git) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { basis, anzahl, befunde } = pruefen();
    if (befunde.length > 0) {
      throw new Error(
        `Veröffentlichte Migrationen sind unveränderlich (Basis ${basis}):\n  ${befunde.join('\n  ')}\n` +
          'Die Änderung gehört in eine neue Migration.',
      );
    }
    console.log(`OK: ${anzahl} veröffentlichte Migrationen unverändert (Basis ${basis}).`);
  } catch (error) {
    console.error(`FEHLER: ${error.message}`);
    process.exitCode = 1;
  }
}
