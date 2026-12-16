// Guard „Demodaten nur mit Platzhalternamen“ (scripts/check-demo-namen.mjs)
// mit seiner Konfiguration (scripts/demo-namen.config.json). Jede
// Erkennungsregel hat einen Fall, der ohne sie durchginge, dazu die
// Fehltreffer, die nicht anschlagen dürfen, der Prüfbereich, die Ausnahmen,
// das Laden der Konfiguration samt Fehlerfällen, der Aufruf von der
// Befehlszeile und dass die Datei ohne Workspace-Pakete auskommt (sie wird in
// anderen Repositories vendort). Der letzte Fall prüft das Repository selbst.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  STANDARD_KONFIGURATION,
  findeNamen,
  istDemoDatei,
  ladeKonfiguration,
  leseArgumente,
  pruefeDemoNamen,
  pruefeKonfiguration,
} from '../check-demo-namen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, 'scripts', 'check-demo-namen.mjs');
const KONFIG_PFAD = join(ROOT, STANDARD_KONFIGURATION);
const ROH = JSON.parse(readFileSync(KONFIG_PFAD, 'utf8'));
const KONFIG = ladeKonfiguration(KONFIG_PFAD);
const temp = mkdtempSync(join(tmpdir(), 'demo-namen-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const treffer = (text, konfig) => findeNamen(text, konfig).map((b) => b.treffer);
const mit = (aenderung) => pruefeKonfiguration({ ...ROH, ...aenderung }, 'Test');

test('Vorname mit häufigem Nachnamen, auch mit Doppelvornamen und überlappend', () => {
  assert.deepEqual(treffer("{ name: 'Anna Roth' }"), ['Anna Roth']);
  assert.deepEqual(treffer('Hans-Peter Müller'), ['Hans-Peter Müller']);
  assert.deepEqual(treffer('durch Leon Brandt oder Vertretung Thomas Weber'), [
    'Leon Brandt',
    'Thomas Weber',
  ]);
  assert.deepEqual(treffer('Murat Yılmaz und Murat Yilmaz'), ['Murat Yılmaz', 'Murat Yilmaz']);
});

test('Anrede oder Bezeichnung vor einem Nachnamen', () => {
  assert.deepEqual(treffer('Kanzlei Müller'), ['Kanzlei Müller']);
  assert.deepEqual(treffer('Familie Weber'), ['Familie Weber']);
  // Überlappend: die Anrede mit Titel und der Titel allein.
  assert.deepEqual(treffer('Frau Dr. Roth'), ['Frau Dr. Roth', 'Dr. Roth']);
  assert.deepEqual(treffer('StB Dr. Anna Roth'), ['Anna Roth']);
});

test('Nachname mit Rechtsform oder Partner', () => {
  assert.deepEqual(treffer('Schmidt GmbH'), ['Schmidt GmbH']);
  assert.deepEqual(treffer('Meier & Partner'), ['Meier & Partner']);
  assert.deepEqual(treffer('Müller & Schulz'), ['Müller & Schulz']);
  // Auch in deutscher Umschrift.
  assert.deepEqual(treffer("'Mandat Mueller GmbH'"), ['Mueller GmbH']);
});

test('E-Mail-Adressen und Domains aus Namen', () => {
  assert.deepEqual(treffer("'anna.roth@kanzlei.example'"), ['anna.roth']);
  assert.deepEqual(treffer('admin@kanzlei-mueller.de'), ['kanzlei-mueller']);
});

test('Platzhalter, Vornamen allein und Fachwörter sind keine Treffer', () => {
  for (const text of [
    'Anna Muster',
    'Max Mustermann',
    'Erika Musterfrau',
    'Beispiel GmbH',
    'Kanzlei Muster (Demo)',
    'Hirschmann & Koxha GbR',
    'Kleinunternehmer nach § 19 UStG',
    'Lange Beschreibung der Leistung',
    'arbeitskorb-anna.json',
    'murat@talwind.example',
    'Thomas',
  ]) {
    assert.deepEqual(treffer(text), [], text);
  }
});

test('weitere Vor- und Nachnamen aus der Konfiguration ergänzen die Listen', () => {
  assert.deepEqual(treffer('Berta Kowalczuk'), []);
  const konfig = mit({ weitereVornamen: ['Berta'], weitereNachnamen: ['Kowalczuk', 'Göbel'] });
  assert.deepEqual(treffer('Berta Kowalczuk', konfig), ['Berta Kowalczuk']);
  // Auch die Umschrift eines weiteren Nachnamens.
  assert.deepEqual(treffer('Goebel GmbH', konfig), ['Goebel GmbH']);
  // Die eingebauten Listen bleiben.
  assert.deepEqual(treffer('Anna Roth', konfig), ['Anna Roth']);
});

test('Prüfbereich der Konfiguration: Seeds, Fixtures, Tests und E2E', () => {
  for (const pfad of [
    'apps/e2e/tests/01-smoke.spec.ts',
    'apps/e2e/fixtures/hinweis.txt',
    'packages/db/seeds/dev.ts',
    'apps/web/src/__tests__/tcms-fixtures/audit-anna.json',
    'apps/web/src/server/invoicing/sample-fixture.ts',
    'apps/web/src/server/demo/retention-fixtures.ts',
    'packages/db/src/testing/db-fehler.ts',
    'packages/mail/src/foo.test.ts',
  ]) {
    assert.equal(istDemoDatei(pfad, KONFIG), true, pfad);
  }
  for (const pfad of [
    'apps/web/src/server/invoicing/xrechnung.ts',
    'docs/operations/release.md',
    'apps/web/public/logo.png',
    // Prüfgegenstand des Guards, keine Demodaten.
    'scripts/check-demo-namen.mjs',
    'scripts/tests/check-demo-namen.test.mjs',
  ]) {
    assert.equal(istDemoDatei(pfad, KONFIG), false, pfad);
  }
});

function repo(name, dateien) {
  const wurzel = join(temp, name);
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    mkdirSync(dirname(join(wurzel, pfad)), { recursive: true });
    writeFileSync(join(wurzel, pfad), inhalt);
  }
  return { wurzel, dateien: Object.keys(dateien) };
}

test('vendorte Kopien (Verzeichnis mit VENDOR.json) prüft der Guard nicht', () => {
  const { wurzel, dateien } = repo('vendort', {
    'packages/kopie/VENDOR.json': '{}\n',
    'packages/kopie/src/__tests__/a.test.ts': "const name = 'Anna Roth';\n",
    'packages/eigen/src/__tests__/b.test.ts': "const name = 'Leon Brandt';\n",
  });
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, konfig: KONFIG }), [
    'packages/eigen/src/__tests__/b.test.ts:1: „Leon Brandt“',
  ]);
});

test('Ausnahmen gelten genau für Pfad und Treffer und müssen noch treffen', () => {
  const { wurzel, dateien } = repo('ausnahmen', {
    'apps/e2e/tests/a.spec.ts': "const name = 'Anna Roth';\n",
  });
  const eintrag = { pfad: 'apps/e2e/tests/a.spec.ts', treffer: 'Anna Roth', grund: 'Prüffall' };
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, konfig: mit({ erlaubt: [eintrag] }) }), []);
  const ueberholt = { pfad: 'apps/e2e/tests/a.spec.ts', treffer: 'Leon Brandt', grund: 'alt' };
  assert.deepEqual(
    pruefeDemoNamen(wurzel, { dateien, konfig: mit({ erlaubt: [eintrag, ueberholt] }) }),
    ['„erlaubt“ überholt (trifft nicht mehr): apps/e2e/tests/a.spec.ts „Leon Brandt“'],
  );
});

test('die Konfiguration des Repositorys ist gültig und hat nur begründete Ausnahmen', () => {
  assert.equal(KONFIG.quelle, KONFIG_PFAD);
  assert.ok(KONFIG.praefixe.includes('apps/e2e/'));
  for (const eintrag of KONFIG.erlaubt) assert.ok(eintrag.grund.trim(), eintrag.pfad);
});

test('eine fehlende oder ungültige Konfiguration wird mit klarer Meldung abgewiesen', () => {
  assert.throws(() => ladeKonfiguration(join(temp, 'fehlt.json')), /fehlt oder ist nicht lesbar/);
  const kaputt = join(temp, 'kaputt.json');
  writeFileSync(kaputt, '{ "pruefbereich": ');
  assert.throws(() => ladeKonfiguration(kaputt), /kein gültiges JSON/);
  for (const [aenderung, meldung] of [
    [{ unbekannt: true }, /unbekanntes Feld „unbekannt“/],
    [{ pruefbereich: undefined }, /„pruefbereich“ fehlt/],
    [{ pruefbereich: { ...ROH.pruefbereich, endungen: [] } }, /endungen“ darf nicht leer/],
    [{ pruefbereich: { ...ROH.pruefbereich, praefixe: [''] } }, /pruefbereich\.praefixe/],
    [{ pruefbereich: { ...ROH.pruefbereich, endung: ['ts'] } }, /pruefbereich\.endung/],
    [{ pruefbereich: { ...ROH.pruefbereich, dateinamen: '(' } }, /kein gültiger regulärer/],
    [{ ausgenommen: [''] }, /„ausgenommen“/],
    [{ erlaubt: undefined }, /„erlaubt“ muss eine Liste sein/],
    [{ erlaubt: [{ pfad: 'a.test.ts', treffer: 'Anna Roth', grund: ' ' }] }, /erlaubt\[0\]/],
    [
      { erlaubt: [{ pfad: 'a.test.ts', treffer: 'Anna Roth', grund: 'x', mehr: 1 }] },
      /erlaubt\[0\]/,
    ],
  ]) {
    assert.throws(() => mit(aenderung), meldung, JSON.stringify(aenderung));
  }
  assert.throws(() => pruefeKonfiguration([], 'Test'), /muss ein JSON-Objekt sein/);
});

test('Argumente: nur --root und --config mit Wert', () => {
  assert.deepEqual(leseArgumente([]), { root: null, config: null });
  assert.equal(leseArgumente(['--config', 'x.json']).config, join(process.cwd(), 'x.json'));
  for (const falsch of [['--konfig', 'x'], ['--config'], ['--root', '--config', 'x']]) {
    assert.throws(() => leseArgumente(falsch), /unbekanntes Argument/, falsch.join(' '));
  }
});

test('Aufruf von der Befehlszeile mit eigener Wurzel und Konfiguration', () => {
  const wurzel = join(temp, 'cli');
  mkdirSync(join(wurzel, 'tests'), { recursive: true });
  writeFileSync(join(wurzel, 'tests', 'a.test.ts'), "const name = 'Anna Roth';\n");
  const git = (...args) => spawnSync('git', ['-C', wurzel, ...args], { encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('add', '-A').status, 0);
  const konfig = join(wurzel, 'namen.json');
  writeFileSync(konfig, JSON.stringify({ ...ROH, ausgenommen: [], erlaubt: [] }));
  const lauf = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });

  const rot = lauf('--root', wurzel, '--config', konfig);
  assert.equal(rot.status, 1, rot.stderr);
  assert.match(rot.stderr, /tests\/a\.test\.ts:1: „Anna Roth“/);
  assert.match(rot.stderr, /unter „erlaubt“ in .*namen\.json/);

  const ohne = lauf('--root', wurzel, '--config', join(wurzel, 'fehlt.json'));
  assert.equal(ohne.status, 2);
  assert.match(ohne.stderr, /Konfiguration .*fehlt\.json: fehlt oder ist nicht lesbar/);
  // Ohne --config gilt scripts/demo-namen.config.json unter der Wurzel; die fehlt hier.
  const standard = lauf('--root', wurzel);
  assert.equal(standard.status, 2);
  assert.match(standard.stderr, /demo-namen\.config\.json: fehlt/);
});

test('die Datei kommt ohne Workspace-Pakete aus (nur node:-Importe)', () => {
  const quelle = readFileSync(GUARD, 'utf8');
  const importe = [...quelle.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.ok(importe.length > 0);
  assert.deepEqual(
    importe.filter((name) => !name.startsWith('node:')),
    [],
  );
  assert.doesNotMatch(quelle, /\bimport\(|\brequire\(/);
});

test('die Demodaten des Repositorys tragen nur Platzhalternamen', () => {
  assert.deepEqual(pruefeDemoNamen(ROOT), []);
});
