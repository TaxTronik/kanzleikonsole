// Guard „Demodaten nur mit Platzhalternamen“ (scripts/check-demo-namen.mjs).
// Jede Erkennungsregel hat einen Fall, der ohne sie durchginge, dazu die
// Fehltreffer, die nicht anschlagen dürfen, der Geltungsbereich und die
// Ausnahmeliste. Der letzte Fall prüft das Repository selbst.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ERLAUBT, findeNamen, istDemoDatei, pruefeDemoNamen } from '../check-demo-namen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const temp = mkdtempSync(join(tmpdir(), 'demo-namen-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const treffer = (text) => findeNamen(text).map((b) => b.treffer);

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

test('geprüft werden Seeds, Fixtures, Tests und E2E, nicht Produktcode und Doku', () => {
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
    assert.equal(istDemoDatei(pfad), true, pfad);
  }
  for (const pfad of [
    'apps/web/src/server/invoicing/xrechnung.ts',
    'docs/operations/release.md',
    'apps/web/public/logo.png',
    // Prüfgegenstand des Guards, keine Demodaten.
    'scripts/check-demo-namen.mjs',
    'scripts/tests/check-demo-namen.test.mjs',
  ]) {
    assert.equal(istDemoDatei(pfad), false, pfad);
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
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, erlaubt: [] }), [
    'packages/eigen/src/__tests__/b.test.ts:1: „Leon Brandt“',
  ]);
});

test('Ausnahmen brauchen einen Grund und müssen noch treffen', () => {
  const { wurzel, dateien } = repo('ausnahmen', {
    'apps/e2e/tests/a.spec.ts': "const name = 'Anna Roth';\n",
  });
  const eintrag = { pfad: 'apps/e2e/tests/a.spec.ts', treffer: 'Anna Roth', grund: 'Prüffall' };
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, erlaubt: [eintrag] }), []);
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, erlaubt: [{ ...eintrag, grund: ' ' }] }), [
    'ERLAUBT ohne Grund: apps/e2e/tests/a.spec.ts „Anna Roth“',
  ]);
  const ueberholt = { pfad: 'apps/e2e/tests/a.spec.ts', treffer: 'Leon Brandt', grund: 'alt' };
  assert.deepEqual(pruefeDemoNamen(wurzel, { dateien, erlaubt: [eintrag, ueberholt] }), [
    'ERLAUBT überholt (trifft nicht mehr): apps/e2e/tests/a.spec.ts „Leon Brandt“',
  ]);
});

test('jede Ausnahme im Repository ist begründet', () => {
  for (const eintrag of ERLAUBT) {
    assert.ok(eintrag.grund?.trim(), `${eintrag.pfad} „${eintrag.treffer}“ ohne Grund`);
  }
});

test('die Demodaten des Repositorys tragen nur Platzhalternamen', () => {
  assert.deepEqual(pruefeDemoNamen(ROOT), []);
});
