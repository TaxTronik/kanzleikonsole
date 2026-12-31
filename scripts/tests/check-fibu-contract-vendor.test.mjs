// Regressionstests für den vendorten fibu-Vertrag (F5):
// scripts/fibu/sync-contract.mjs, scripts/check-fibu-contract-vendor.mjs und
// die mit dem TCMS geteilte Bibliothek scripts/vendor/vendor-lib.mjs bzw.
// scripts/vendor/sync-kern.mjs. Jede fibu-eigene Regel (Pflicht `--commit`,
// Blob des genannten Commits statt HEAD, Bindung an das Repo `fibu`, Kopie von
// src/basis/ samt VENDOR.json) hat einen Fall, der ohne die Regel durchginge;
// die gemeinsamen Regeln prüfen zusätzlich check-tcms-contract-vendor.test.mjs
// und sync-contract-redteam.test.mjs über das TCMS-Skript.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pruefeFibuVendor } from '../check-fibu-contract-vendor.mjs';
import { FIBU_VENDOR_PAKETE, fibuVendorPaket } from '../fibu/vendor-lib.mjs';
import { VENDOR_PAKETE } from '../tcms/vendor-lib.mjs';
import { pruefePakete, pruefeVendor, pruefeVendorDaten } from '../vendor/vendor-lib.mjs';

const VERTRAG = fibuVendorPaket('contract');
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SYNC = join(REPO_ROOT, 'scripts', 'fibu', 'sync-contract.mjs');
const TCMS_SYNC = join(REPO_ROOT, 'scripts', 'tcms', 'sync-contract.mjs');
const temp = mkdtempSync(join(tmpdir(), 'fibu-vendor-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function git(cwd, ...args) {
  const r = spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.test',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function schreibe(wurzel, pfad, inhalt) {
  mkdirSync(dirname(join(wurzel, pfad)), { recursive: true });
  writeFileSync(join(wurzel, pfad), inhalt);
}

/**
 * Kleines fibu-Repo: Vertrag mit vendorter Basis (basis/VENDOR.json), Tests und
 * einer Datei außerhalb. Liefert Wurzel und den ersten Commit; danach liegt ein
 * zweiter Commit mit geändertem akteur.ts auf HEAD.
 */
function quellRepo(name) {
  const wurzel = join(temp, name);
  mkdirSync(wurzel);
  git(wurzel, 'init', '-q', '-b', 'main');
  // Der Sync liest den Modus aus Git; auch ohne POSIX-Ausführungsbit gleich.
  git(wurzel, 'config', 'core.filemode', 'false');
  git(wurzel, 'config', 'core.autocrlf', 'false');
  schreibe(wurzel, 'packages/contract/src/index.ts', "export * from './akteur';\n");
  schreibe(wurzel, 'packages/contract/src/akteur.ts', 'export const A = 1;\n');
  schreibe(wurzel, 'packages/contract/src/basis/json.ts', 'export const J = 1;\n');
  schreibe(wurzel, 'packages/contract/src/basis/VENDOR.json', '{"quelle":{"repo":"tcms"}}\n');
  schreibe(wurzel, 'packages/contract/src/bereiche/buchen.ts', 'export const B = 2;\n');
  schreibe(wurzel, 'packages/contract/src/__tests__/akteur.test.ts', 'test\n');
  schreibe(wurzel, 'packages/contract/src/__tests__/inventar-76ca3380.ts', 'export {};\n');
  schreibe(wurzel, 'packages/contract/package.json', '{}\n');
  schreibe(wurzel, 'README.md', 'fibu\n');
  git(wurzel, 'add', '-A');
  git(wurzel, 'commit', '-q', '-m', 'erster');
  const erster = git(wurzel, 'rev-parse', 'HEAD');
  schreibe(wurzel, 'packages/contract/src/akteur.ts', 'export const A = 2;\n');
  git(wurzel, 'commit', '-q', '-am', 'zweiter');
  return { wurzel, erster };
}

function sync(quelle, ziel, ...weitere) {
  return spawnSync(
    process.execPath,
    [SYNC, '--from', quelle, '--paket', 'contract', '--ziel', ziel, ...weitere],
    { encoding: 'utf8' },
  );
}

function vendorVon(ziel) {
  return JSON.parse(readFileSync(join(ziel, 'VENDOR.json'), 'utf8'));
}

/** Legt einen Eintrag direkt im Index an (Symlink ohne Dateisystem-Rechte). */
function indexEintrag(wurzel, modus, pfad, inhalt) {
  const r = spawnSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: wurzel,
    input: inhalt,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  git(wurzel, 'update-index', '--add', '--cacheinfo', `${modus},${r.stdout.trim()},${pfad}`);
}

describe('fibu/sync-contract', () => {
  test('übernimmt den genannten Commit statt HEAD, mit basis/VENDOR.json und ohne Tests', () => {
    const { wurzel, erster } = quellRepo('kopie');
    // Ein schmutziger Arbeitsbaum spielt mit --commit keine Rolle.
    schreibe(wurzel, 'packages/contract/src/neu.ts', 'neu\n');
    const ziel = join(temp, 'kopie-ziel');
    mkdirSync(ziel);
    const r = sync(wurzel, ziel, '--commit', erster.slice(0, 10));
    assert.equal(r.status, 0, r.stderr);
    const vendor = vendorVon(ziel);
    assert.deepEqual(vendor.quelle, {
      repo: 'fibu',
      pfad: 'packages/contract/src',
      commit: erster,
    });
    assert.equal(vendor.beschreibung, VERTRAG.beschreibung);
    assert.deepEqual(
      vendor.dateien.map((d) => d.pfad),
      ['akteur.ts', 'basis/VENDOR.json', 'basis/json.ts', 'bereiche/buchen.ts', 'index.ts'],
    );
    assert.equal(readFileSync(join(ziel, 'src/akteur.ts'), 'utf8'), 'export const A = 1;\n');
    assert.equal(existsSync(join(ziel, 'src/__tests__')), false);
    assert.equal(existsSync(join(ziel, 'src/neu.ts')), false);
    assert.deepEqual(pruefeVendor(ziel, VERTRAG), []);
  });

  test('löst Zweignamen zum vollständigen SHA auf und entfernt Altdateien im Ziel', () => {
    const { wurzel } = quellRepo('zweig');
    const ziel = join(temp, 'zweig-ziel');
    mkdirSync(ziel);
    schreibe(ziel, 'src/alt.ts', 'alt\n');
    const r = sync(wurzel, ziel, '--commit', 'main');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(vendorVon(ziel).quelle.commit, git(wurzel, 'rev-parse', 'main'));
    assert.match(vendorVon(ziel).quelle.commit, /^[0-9a-f]{40}$/);
    assert.equal(existsSync(join(ziel, 'src/alt.ts')), false);
    assert.equal(readFileSync(join(ziel, 'src/akteur.ts'), 'utf8'), 'export const A = 2;\n');
  });

  test('übernimmt den Git-Blob, nie den Arbeitsbaum (RT2-K-01)', () => {
    const { wurzel } = quellRepo('blob');
    git(wurzel, 'update-index', '--skip-worktree', 'packages/contract/src/akteur.ts');
    schreibe(wurzel, 'packages/contract/src/akteur.ts', 'export const A = 666;\n');
    const ziel = join(temp, 'blob-ziel');
    mkdirSync(ziel);
    assert.equal(sync(wurzel, ziel, '--commit', 'HEAD').status, 0);
    assert.equal(readFileSync(join(ziel, 'src/akteur.ts'), 'utf8'), 'export const A = 2;\n');
  });

  test('verweigert Symlinks und ausführbare Dateien vor jedem Schreibzugriff (RT2-K-01)', () => {
    for (const art of ['symlink', 'ausfuehrbar']) {
      const { wurzel } = quellRepo(`modus-${art}`);
      const ziel = join(temp, `modus-${art}-ziel`);
      mkdirSync(ziel);
      assert.equal(sync(wurzel, ziel, '--commit', 'HEAD').status, 0);
      const vorher = readFileSync(join(ziel, 'VENDOR.json'), 'utf8');
      if (art === 'symlink') {
        indexEintrag(wurzel, '120000', 'packages/contract/src/leck.ts', '../../../README.md');
      } else {
        git(wurzel, 'update-index', '--chmod=+x', 'packages/contract/src/akteur.ts');
      }
      git(wurzel, 'commit', '-q', '-m', art);
      const r = sync(wurzel, ziel, '--commit', 'HEAD');
      assert.equal(r.status, 1, art);
      assert.match(r.stderr, /^fibu\/sync-contract: .* ist keine normale Datei/m);
      assert.equal(readFileSync(join(ziel, 'VENDOR.json'), 'utf8'), vorher);
      assert.deepEqual(pruefeVendor(ziel, VERTRAG), []);
    }
  });

  test('verlangt --from und --commit und genau einen Commit', () => {
    const { wurzel } = quellRepo('argumente');
    const ziel = join(temp, 'argumente-ziel');
    // Jeder Fall schreibt, falls eine Regel bricht, höchstens in dieses
    // Verzeichnis, nie in das Repository dieses Tests.
    const sicher = join(temp, 'argumente-wurzel');
    const faelle = [
      [['--from', wurzel], /--commit fehlt/],
      [['--commit', 'HEAD'], /Aufruf: node scripts\/fibu\/sync-contract\.mjs/],
      [['--from', wurzel, '--commit', '-h'], /kein einzelner Commit/],
      [['--from', wurzel, '--commit', 'HEAD~1..HEAD'], /kein einzelner Commit/],
      [['--from', wurzel, '--commit', 'gibtsnicht'], /im Checkout kein Commit/],
      [['--from', wurzel, '--commit', 'HEAD', '--paket', 'domain'], /einer von contract/],
      [['--from', wurzel, '--commit', 'HEAD', '--ziel', ziel], /--ziel nur zusammen/],
      [['--from', wurzel, '--commit'], /--commit braucht einen Wert/],
      [['--from', temp, '--commit', 'HEAD'], /kein Git-Checkout/],
    ];
    for (const [argv, meldung] of faelle) {
      const r = spawnSync(process.execPath, [SYNC, '--wurzel', sicher, ...argv], {
        encoding: 'utf8',
      });
      assert.equal(r.status, 1, argv.join(' '));
      assert.match(r.stderr, meldung, argv.join(' '));
    }
    assert.equal(existsSync(ziel), false);
    assert.equal(existsSync(sicher), false);
  });

  test('bindet VENDOR.json an das Repo fibu (auch über --repo)', () => {
    const { wurzel } = quellRepo('repo');
    const ziel = join(temp, 'repo-ziel');
    mkdirSync(ziel);
    const r = sync(wurzel, ziel, '--commit', 'HEAD', '--repo', 'tcms');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /quelle\.repo muss fibu sein/);
    assert.equal(existsSync(join(ziel, 'VENDOR.json')), false);
  });
});

describe('check-fibu-contract-vendor', () => {
  test('das eingecheckte Paket entspricht seinem VENDOR.json', () => {
    assert.deepEqual(pruefeFibuVendor(REPO_ROOT), []);
    assert.deepEqual(
      FIBU_VENDOR_PAKETE.map((paket) => paket.zielPaket),
      ['packages/fibu-contract'],
    );
    const vendor = vendorVon(join(REPO_ROOT, 'packages/fibu-contract'));
    assert.equal(vendor.quelle.repo, 'fibu');
    assert.match(vendor.quelle.commit, /^[0-9a-f]{40}$/);
    const pfade = vendor.dateien.map((d) => d.pfad);
    assert.ok(pfade.includes('basis/VENDOR.json'));
    assert.ok(pfade.includes('endpunkte.ts'));
    assert.equal(
      pfade.some((p) => p.startsWith('__tests__/')),
      false,
    );
  });

  test('meldet Abweichungen auch unter basis/ mit dem Paketverzeichnis', () => {
    const wurzel = join(temp, 'repo-kopie');
    const quelle = join(REPO_ROOT, 'packages/fibu-contract');
    const ziel = join(wurzel, 'packages/fibu-contract');
    mkdirSync(ziel, { recursive: true });
    cpSync(join(quelle, 'src'), join(ziel, 'src'), { recursive: true });
    for (const datei of ['VENDOR.json', 'vertragsstand.json']) {
      cpSync(join(quelle, datei), join(ziel, datei));
    }
    assert.deepEqual(pruefeFibuVendor(wurzel), []);
    writeFileSync(join(ziel, 'src/basis/json.ts'), 'export {};\n');
    rmSync(join(ziel, 'src/basis/VENDOR.json'));
    schreibe(ziel, 'src/__tests__/akteur.test.ts', 'test\n');
    assert.deepEqual(pruefeFibuVendor(wurzel), [
      'packages/fibu-contract: src/__tests__/akteur.test.ts: nicht in VENDOR.json (zusätzliche Datei)',
      'packages/fibu-contract: src/basis/json.ts: Inhalt weicht vom Quell-Commit ab (lokale Änderung)',
      'packages/fibu-contract: src/basis/VENDOR.json: fehlt',
    ]);
  });

  test('weist ein VENDOR.json eines anderen Repos oder Pakets ab', () => {
    const basis = {
      beschreibung: VERTRAG.beschreibung,
      quelle: { repo: 'fibu', pfad: 'packages/contract/src', commit: 'a'.repeat(40) },
      dateien: [{ pfad: 'a.ts', sha256: 'b'.repeat(64) }],
    };
    assert.deepEqual(pruefeVendorDaten(basis, VERTRAG), []);
    // Gleicher Quellpfad wie der TCMS-Vertrag: Repo und Beschreibung binden.
    const tcms = { ...basis, quelle: { ...basis.quelle, repo: 'tcms' } };
    assert.deepEqual(pruefeVendorDaten(tcms, VERTRAG), ['quelle.repo muss fibu sein']);
    const tcmsVertrag = VENDOR_PAKETE[0];
    assert.match(
      pruefeVendorDaten({ ...tcms, beschreibung: tcmsVertrag.beschreibung }, VERTRAG).join(),
      /beschreibung entspricht nicht dem Paket contract/,
    );
    // Umgekehrt bleibt die TCMS-Liste ohne Repo-Bindung (wortgleich mit dem TCMS-Repo).
    assert.equal(
      VENDOR_PAKETE.some((paket) => 'quellRepo' in paket),
      false,
    );
  });

  test('Listen je Quelle: getrennte Ziele, TCMS-Sync ohne --commit unverändert', () => {
    const ziele = [...VENDOR_PAKETE, ...FIBU_VENDOR_PAKETE].map((paket) => paket.zielPaket);
    assert.equal(new Set(ziele).size, ziele.length);
    assert.deepEqual(pruefePakete(REPO_ROOT, []), []);
    const { wurzel } = quellRepo('tcms-cli');
    const sicher = join(temp, 'tcms-cli-wurzel');
    const r = spawnSync(
      process.execPath,
      [TCMS_SYNC, '--wurzel', sicher, '--from', wurzel, '--commit', 'HEAD'],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^sync-contract: unbekanntes Argument --commit/);
    assert.equal(existsSync(sicher), false);
  });
});
