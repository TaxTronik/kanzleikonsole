// Gegenproben des Guards für veröffentlichte Migrationen an einem echten Git-Repository.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const GUARD = resolve(
  fileURLToPath(import.meta.url),
  '../../check-veroeffentlichte-migrationen.mjs',
);
const ALT = 'packages/db/prisma/migrations/20260101000000_alt';
const NEU = 'packages/db/prisma/migrations/20260202000000_neu';

/** Repository, dessen origin/main die Migration `alt` enthält; der Arbeitszweig ist einen Commit weiter. */
function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'migrationen-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Probe', '-c', 'user.email=probe@example.test', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const schreibe = (ordner, sql) => {
    mkdirSync(join(cwd, ordner), { recursive: true });
    writeFileSync(join(cwd, ordner, 'migration.sql'), sql);
  };
  const commit = (text) => {
    git('add', '-A');
    git('commit', '-qm', text);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'arbeit');
  schreibe(ALT, 'SELECT 1;\n');
  const basis = commit('Basis');
  git('update-ref', 'refs/remotes/origin/main', basis);
  schreibe(NEU, 'SELECT 2;\n');
  commit('Neue Migration');
  const guard = (env = {}) => {
    const ohneBasis = Object.entries(process.env).filter(([name]) => !/^FACHKATALOG_/.test(name));
    const lauf = spawnSync('node', [GUARD], {
      cwd,
      encoding: 'utf8',
      env: { ...Object.fromEntries(ohneBasis), ...env },
    });
    return { status: lauf.status, text: lauf.stdout + lauf.stderr };
  };
  return { cwd, git, schreibe, commit, guard, basis };
}

test('neue und noch unveröffentlichte Migrationen dürfen sich ändern', (t) => {
  const { schreibe, guard } = repository(t);
  schreibe(NEU, 'SELECT 3;\n');
  const { status, text } = guard();
  assert.equal(status, 0, text);
  assert.match(text, /OK: 1 veröffentlichte Migrationen unverändert/);
});

test('meldet eine geänderte Migration, committet oder nicht', (t) => {
  const { schreibe, commit, guard } = repository(t);
  schreibe(ALT, '-- nur ein Kommentar\nSELECT 1;\n');
  for (const stand of ['im Arbeitsverzeichnis', 'committet']) {
    const { status, text } = guard();
    assert.equal(status, 1, stand);
    assert.match(text, /geändert: .*20260101000000_alt\/migration\.sql/, stand);
    if (stand === 'im Arbeitsverzeichnis') commit('Kommentar');
  }
});

test('meldet eine umbenannte und eine gelöschte Migration', (t) => {
  const { cwd, commit, guard } = repository(t);
  renameSync(join(cwd, ALT), join(cwd, `${ALT}_anders`));
  commit('Umbenannt');
  assert.match(guard().text, /gelöscht oder umbenannt: .*20260101000000_alt\/migration\.sql/);
  rmSync(join(cwd, `${ALT}_anders`), { recursive: true });
  commit('Gelöscht');
  const { status, text } = guard();
  assert.equal(status, 1);
  assert.match(text, /gelöscht oder umbenannt: .*20260101000000_alt\/migration\.sql/);
});

test('PR- und Push-Basis gehen dem Standardzweig vor', (t) => {
  const { git, schreibe, guard } = repository(t);
  const kopf = git('rev-parse', 'HEAD');
  schreibe(NEU, 'SELECT 3;\n');
  assert.equal(guard().status, 0);
  for (const name of ['FACHKATALOG_PR_BASE', 'FACHKATALOG_PUSH_BASE']) {
    const { status, text } = guard({ [name]: kopf });
    assert.equal(status, 1, name);
    assert.match(text, /geändert: .*20260202000000_neu/, name);
  }
});

test('eine Migration, die nur auf dem Hauptzweig neu ist, gilt nicht als gelöscht', (t) => {
  const { git, schreibe, commit, guard, basis } = repository(t);
  git('checkout', '-q', '-b', 'haupt', basis);
  schreibe('packages/db/prisma/migrations/20260303000000_haupt', 'SELECT 4;\n');
  git('update-ref', 'refs/remotes/origin/main', commit('Hauptzweig'));
  git('checkout', '-q', 'arbeit');
  assert.equal(guard().status, 0, guard().text);
});

test('ohne erreichbare Basis meldet der Guard das und besteht nicht', (t) => {
  const { git, guard } = repository(t);
  git('update-ref', '-d', 'refs/remotes/origin/main');
  const unbekannt = '1'.repeat(40);
  for (const env of [
    {},
    { FACHKATALOG_PUSH_BASE: '0'.repeat(40) },
    { FACHKATALOG_PR_BASE: unbekannt },
  ]) {
    const { status, text } = guard(env);
    assert.equal(status, 1);
    assert.match(text, /Vergleichsbasis \S+ ist nicht erreichbar.*nicht geprüft/);
  }
});
