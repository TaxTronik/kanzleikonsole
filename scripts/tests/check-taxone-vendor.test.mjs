// Guard der vendorten taxone-Pakete (seit 16.12.2026, E-Rechnung): Herkunft mit
// Commit, Prüfsummen, keine zusätzlichen Tests außer dem eingeschlossenen
// Vertrag, nur geführte Pakete.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  TAXONE_PAKETE,
  nichtGefuehrteTaxonePakete,
  pruefeTaxonePaket,
} from '../check-taxone-vendor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [core] = TAXONE_PAKETE;
const sha = (text) => createHash('sha256').update(text).digest('hex');
const COMMIT = 'a'.repeat(40);
const VERTRAG = '__tests__/store-contract.ts';

const unveraendert = {
  'index.ts': 'export {};\n',
  'pdf/icc.ts': 'export const a = 1;\n',
  [VERTRAG]: 'export const vertrag = 1;\n',
};

function kopie(dateien, vendor = {}, eintraege = unveraendert) {
  const wurzel = mkdtempSync(join(tmpdir(), 'taxone-vendor-'));
  const src = join(wurzel, core.zielPaket, 'src');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(wurzel, core.zielPaket, 'package.json'), '{}\n');
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    mkdirSync(dirname(join(src, pfad)), { recursive: true });
    writeFileSync(join(src, pfad), inhalt);
  }
  writeFileSync(
    join(wurzel, core.zielPaket, 'VENDOR.json'),
    JSON.stringify({
      beschreibung: core.beschreibung,
      quelle: { repo: 'taxone', pfad: core.quellPfad, commit: COMMIT },
      dateien: Object.entries(eintraege).map(([pfad, inhalt]) => ({ pfad, sha256: sha(inhalt) })),
      ...vendor,
    }),
  );
  return wurzel;
}

function pruefe(dateien, vendor, eintraege) {
  const wurzel = kopie(dateien, vendor, eintraege);
  try {
    return pruefeTaxonePaket(wurzel, core);
  } finally {
    rmSync(wurzel, { recursive: true, force: true });
  }
}

test('eine unveränderte Kopie besteht, auch mit CRLF im Checkout', () => {
  assert.deepEqual(pruefe(unveraendert), []);
  assert.deepEqual(pruefe({ ...unveraendert, 'index.ts': 'export {};\r\n' }), []);
});

test('lokale Änderungen, zusätzliche und fehlende Dateien fallen auf', () => {
  assert.deepEqual(pruefe({ ...unveraendert, 'index.ts': 'export const x = 2;\n' }), [
    'lokal geändert: src/index.ts',
  ]);
  assert.deepEqual(pruefe({ ...unveraendert, 'neu.ts': '' }), ['zusätzliche Datei: src/neu.ts']);
  const ohneIcc = { ...unveraendert };
  delete ohneIcc['pdf/icc.ts'];
  assert.deepEqual(pruefe(ohneIcc), ['fehlende Datei: src/pdf/icc.ts']);
});

test('eine Kopie ohne vollständigen Commit wird abgewiesen', () => {
  for (const commit of [null, 'abc', 'A'.repeat(40)]) {
    assert.deepEqual(
      pruefe(unveraendert, { quelle: { repo: 'taxone', pfad: core.quellPfad, commit } }),
      ['quelle.commit muss ein 40-stelliger Commit sein'],
    );
  }
  assert.deepEqual(pruefe(unveraendert, { beschreibung: 'anders' }), ['beschreibung weicht ab']);
});

test('nur der eingeschlossene Vertrag darf als Test vendort sein', () => {
  const mitTest = { ...unveraendert, '__tests__/service.test.ts': 'test\n' };
  assert.deepEqual(pruefe(mitTest, {}, mitTest), [
    'Test ohne Einschluss: __tests__/service.test.ts',
    'zusätzliche Datei: src/__tests__/service.test.ts',
  ]);
  const ohneVertrag = { ...unveraendert };
  delete ohneVertrag[VERTRAG];
  assert.deepEqual(pruefe(ohneVertrag, {}, ohneVertrag), [
    `eingeschlossene Datei fehlt in VENDOR.json: ${VERTRAG}`,
  ]);
});

test('Fachkern und Oberfläche sind registriert, mit dem Vertrag als einzigem Test', () => {
  assert.deepEqual(
    TAXONE_PAKETE.map((eintrag) => eintrag.zielPaket),
    ['packages/taxone-core', 'packages/taxone-ui'],
  );
  assert.deepEqual(core.einschluesse, [VERTRAG]);
  assert.deepEqual(core.ausschluesse, []);
  // Die Oberfläche (seit F6 der fibu-Anbindung) ohne Tests und ohne die
  // Designdateien des eigenständigen Betriebs; das Portal bringt beides mit.
  const ui = TAXONE_PAKETE.find((eintrag) => eintrag.zielPaket === 'packages/taxone-ui');
  assert.deepEqual(ui?.einschluesse, []);
  assert.deepEqual(ui?.ausschluesse, ['styles/portal-base.css', 'styles/theme.css']);
});

test('ein Paket ohne package.json führt die Konsole nicht', () => {
  const wurzel = kopie(unveraendert);
  try {
    rmSync(join(wurzel, core.zielPaket, 'package.json'));
    assert.deepEqual(pruefeTaxonePaket(wurzel, core), [
      'package.json fehlt (die Konsole führt das Paket nicht)',
    ]);
  } finally {
    rmSync(wurzel, { recursive: true, force: true });
  }
});

test('ein nicht registriertes taxone-Paket unter packages/ fällt auf', () => {
  const wurzel = kopie(unveraendert);
  try {
    assert.deepEqual(nichtGefuehrteTaxonePakete(wurzel), []);
    mkdirSync(join(wurzel, 'packages', 'taxone-ui', 'src'), { recursive: true });
    mkdirSync(join(wurzel, 'packages', 'taxone-assistent', 'src'), { recursive: true });
    mkdirSync(join(wurzel, 'packages', 'tcms-domain'), { recursive: true });
    assert.deepEqual(nichtGefuehrteTaxonePakete(wurzel), ['packages/taxone-assistent']);
  } finally {
    rmSync(wurzel, { recursive: true, force: true });
  }
});

test('die Kopien im Repository stammen aus einem Commit und sind unverändert', () => {
  assert.deepEqual(nichtGefuehrteTaxonePakete(ROOT), []);
  for (const paket of TAXONE_PAKETE) {
    const vendor = JSON.parse(readFileSync(join(ROOT, paket.zielPaket, 'VENDOR.json'), 'utf8'));
    assert.match(vendor.quelle.commit, /^[0-9a-f]{40}$/, paket.zielPaket);
    assert.deepEqual(pruefeTaxonePaket(ROOT, paket), [], paket.zielPaket);
  }
});
