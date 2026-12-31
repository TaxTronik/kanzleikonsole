// Rückstandslauf vendorter Kopien (scripts/vendor/rueckstand.mjs) an zwei echten
// Git-Repositories, die voneinander kopieren: veraltet, aufgehoben, aktuell und
// jeder Grund für „nicht geprüft“.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { bericht, rueckstand } from '../vendor/rueckstand.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKRIPT = join(ROOT, 'scripts/vendor/rueckstand.mjs');
let ordner;

function git(repo, ...args) {
  const person = ['-c', 'user.name=Probe', '-c', 'user.email=probe@example.test'];
  return execFileSync('git', ['-C', join(ordner, repo), ...person, ...args], {
    encoding: 'utf8',
  }).trim();
}

/** Schreibt Dateien, committet sie und nennt den Commit. */
function commit(repo, botschaft, dateien) {
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    mkdirSync(dirname(join(ordner, repo, pfad)), { recursive: true });
    writeFileSync(join(ordner, repo, pfad), inhalt);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', botschaft);
  return git(repo, 'rev-parse', 'HEAD');
}

const manifest = (repo, stand, ...pfade) =>
  JSON.stringify({
    quelle: { repo, pfad: 'src', commit: stand },
    dateien: pfade.map((pfad) => ({ pfad, sha256: '0'.repeat(64) })),
  });
const pruefe = (repos = { konsole: join(ordner, 'konsole'), dienst: join(ordner, 'dienst') }) =>
  rueckstand(repos);
const finde = (urteile, kopie) => urteile.find((u) => u.kopie.startsWith(kopie));

let dienstStand;
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), 'rueckstand-test-'));
  for (const repo of ['konsole', 'dienst']) {
    mkdirSync(join(ordner, repo));
    git(repo, 'init', '-q');
  }
  dienstStand = commit('dienst', 'Anfang', { 'src/a.ts': 'a', 'src/b.ts': 'b' });
  const konsoleStand = commit('konsole', 'Anfang', {
    'src/k.ts': 'k',
    'kopie/VENDOR.json': manifest('dienst', dienstStand, 'a.ts'),
  });
  commit('dienst', 'Kopie aus der Konsole', {
    'kopie/VENDOR.json': manifest('konsole', konsoleStand, 'k.ts'),
  });
});
afterEach(() => rmSync(ordner, { recursive: true, force: true }));

describe('Rückstand vendorter Kopien', () => {
  it('meldet in beiden Richtungen nichts, solange die Quellen unverändert sind', () => {
    // Andere Dateien des Quellpfads gehören nicht zur Kopie.
    commit('dienst', 'Andere Datei', { 'src/b.ts': 'b2', 'src/neu.ts': 'n' });
    assert.deepEqual(
      pruefe().map((u) => u.stand),
      ['aktuell', 'aktuell'],
    );
  });

  it('meldet eine veraltete Kopie mit Datei und Commit, in beiden Richtungen', () => {
    commit('dienst', 'Korrektur im Dienst', { 'src/a.ts': 'a2' });
    commit('konsole', 'Korrektur in der Konsole', { 'src/k.ts': 'k2' });
    const urteile = pruefe();
    assert.deepEqual(
      urteile.map((u) => u.stand),
      ['VERALTET', 'VERALTET'],
    );
    const text = bericht(urteile);
    assert.match(text, /VERALTET +konsole: kopie ← dienst@[0-9a-f]{8} src\n +geändert: src\/a\.ts/);
    assert.match(text, /[0-9a-f]{7,} \d{4}-\d\d-\d\d Korrektur im Dienst/);
    assert.match(text, /Korrektur in der Konsole/);
    assert.match(text, /Ergebnis: 2 veraltet, 0 aktuell, 0 nicht geprüft$/);
  });

  it('meldet auch eine in der Quelle gelöschte oder umbenannte Datei', () => {
    git('dienst', 'mv', 'src/a.ts', 'src/anders.ts');
    commit('dienst', 'Umbenannt', {});
    assert.equal(finde(pruefe(), 'konsole: kopie').stand, 'VERALTET');
  });

  it('eine zurückgenommene Änderung ist kein Rückstand', () => {
    commit('dienst', 'Versuch', { 'src/a.ts': 'a2' });
    commit('dienst', 'Zurück', { 'src/a.ts': 'a' });
    assert.equal(finde(pruefe(), 'konsole: kopie').stand, 'aktuell');
  });

  it('eine Kopie von einem Zweig, den der Hauptzweig noch nicht hat, ist nicht veraltet', () => {
    git('dienst', 'checkout', '-q', '-b', 'vorab');
    const vorab = commit('dienst', 'Noch nicht übernommen', { 'src/a.ts': 'a2' });
    git('dienst', 'checkout', '-q', '-');
    commit('konsole', 'Kopie vom Zweig', {
      'kopie/VENDOR.json': manifest('dienst', vorab, 'a.ts', 'b.ts'),
    });
    assert.equal(finde(pruefe(), 'konsole: kopie').stand, 'aktuell');
    // Was der Hauptzweig inzwischen selbst geändert hat, fehlt der Kopie weiterhin.
    commit('dienst', 'Korrektur im Hauptzweig', { 'src/b.ts': 'b2' });
    const urteil = finde(pruefe(), 'konsole: kopie');
    assert.deepEqual([urteil.stand, urteil.geaendert], ['VERALTET', ['src/b.ts']]);
  });

  it('sagt ausdrücklich „nicht geprüft“, wenn Repository, Angabe oder Commit fehlt', () => {
    commit('dienst', 'Korrektur', { 'src/a.ts': 'a2' });
    const konsole = join(ordner, 'konsole');
    const fehlt = pruefe({ konsole, dienst: join(ordner, 'gibt-es-nicht') });
    assert.deepEqual(
      fehlt.map((u) => [u.stand, u.grund]),
      [
        ['NICHT GEPRÜFT', 'Repository dienst nicht lesbar'],
        ['NICHT GEPRÜFT', 'Repository dienst nicht lesbar'],
      ],
    );
    assert.equal(pruefe({ konsole })[0].grund, 'Repository dienst nicht angegeben');

    commit('konsole', 'Fremder Commit', {
      'kopie/VENDOR.json': manifest('dienst', 'a'.repeat(40), 'a.ts'),
    });
    assert.match(finde(pruefe(), 'konsole: kopie').grund, /Commit aaaaaaaa in dienst nicht/);
  });

  it('ein unbrauchbares Manifest erreicht Git nicht und bleibt ungeprüft', () => {
    for (const inhalt of [
      '{',
      '{}',
      manifest('dienst', '--output=x', 'a.ts'),
      manifest('dienst', dienstStand, '../a.ts'),
    ]) {
      commit('konsole', `Manifest ${inhalt.length}`, { 'kopie/VENDOR.json': inhalt });
      const { stand, grund } = finde(pruefe(), 'konsole: kopie');
      assert.deepEqual([stand, grund], ['NICHT GEPRÜFT', 'VENDOR.json unbrauchbar']);
    }
  });

  it('klont eine URL und endet mit 1 nur bei einer veralteten Kopie', () => {
    const lauf = (...repos) => {
      const args = repos.flatMap((repo) => ['--repo', repo]);
      return spawnSync(process.execPath, [SKRIPT, ...args], { encoding: 'utf8' });
    };
    const leer = pathToFileURL(join(ordner, 'gibt-es-nicht')).href;
    const alle = [
      `kanzleikonsole=${join(ordner, 'konsole')}`,
      `dienst=${pathToFileURL(join(ordner, 'dienst')).href}`,
      ...['tcms', 'fibu', 'taxone'].map((repo) => `${repo}=${leer}`),
    ];
    const vorher = lauf(...alle);
    assert.equal(vorher.status, 0, vorher.stdout + vorher.stderr);
    assert.match(vorher.stdout, /aktuell +kanzleikonsole: kopie ← dienst@/);
    commit('dienst', 'Korrektur', { 'src/a.ts': 'a2' });
    const nachher = lauf(...alle);
    assert.equal(nachher.status, 1);
    assert.match(nachher.stdout, /VERALTET +kanzleikonsole: kopie/);
    assert.equal(lauf('dienst').status, 2);
  });

  it('läuft nach Zeitplan in einem eigenen Workflow mit voller Historie', () => {
    const workflow = yaml.load(
      readFileSync(join(ROOT, '.forgejo/workflows/vendor-rueckstand.yml'), 'utf8'),
    );
    assert.deepEqual(Object.keys(workflow.on), ['schedule', 'workflow_dispatch']);
    const { steps } = workflow.jobs.rueckstand;
    assert.equal(steps[0].with['fetch-depth'], 0);
    assert.ok(steps.some((s) => s.run === 'node scripts/vendor/rueckstand.mjs'));
  });
});
