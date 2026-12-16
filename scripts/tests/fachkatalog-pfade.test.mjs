// Fachkatalog: ASSURANCE-PROFESSIONAL-REVIEW-001
// Fachpfade des Diff-Gates aus docs/fachkatalog/pfade.json
// (scripts/fachkatalog/diff-guard.mjs). Das Werkzeug ist für alle
// Repositories gleich; der Dienst fibu übernimmt es als vendorte Kopie mit
// eigener pfade.json.
import assert from 'node:assert/strict';
import test from 'node:test';

import { isFachPath, parsePathConfig } from '../fachkatalog/diff-guard.mjs';

const gueltig = (ueberschreiben = {}) =>
  JSON.stringify({
    beschreibung: 'Fachpfade zum Test des Diff-Gates',
    praefixe: ['packages/tax/', 'apps/worker/src/jobs/tax-deadline-'],
    dateien: ['packages/db/prisma/schema.prisma'],
    ...ueberschreiben,
  });

test('liest Präfixe und Dateien', () => {
  const { prefixes, files } = parsePathConfig(gueltig());
  assert.deepEqual([...prefixes], ['packages/tax/', 'apps/worker/src/jobs/tax-deadline-']);
  assert.ok(files.has('packages/db/prisma/schema.prisma'));
  assert.ok(Object.isFrozen(prefixes));
});

test('lehnt ungültiges JSON und falsche Struktur ab', () => {
  assert.throws(() => parsePathConfig('{'), /kein gültiges JSON/);
  assert.throws(() => parsePathConfig('[]'), /Objekt mit praefixe und dateien/);
  assert.throws(() => parsePathConfig(gueltig({ zusatz: 1 })), /unbekannte Felder zusatz/);
  assert.throws(() => parsePathConfig(gueltig({ beschreibung: '' })), /beschreibung fehlt/);
  assert.throws(() => parsePathConfig(gueltig({ praefixe: [] })), /praefixe muss eine nicht leere/);
  assert.throws(() => parsePathConfig(gueltig({ dateien: 'x' })), /dateien muss eine Liste/);
});

test('lehnt unsichere und doppelte Pfade ab', () => {
  for (const pfad of ['../x', '/abs/x', 'a\\b', 'a/./b', ' packages/tax/', '']) {
    assert.throws(() => parsePathConfig(gueltig({ praefixe: [pfad] })), /ungültige Pfade/);
  }
  assert.throws(
    () => parsePathConfig(gueltig({ dateien: ['a.ts', 'a.ts'] })),
    /dateien enthält doppelte/,
  );
});

test('Hinweise nur zu bekannten Pfaden', () => {
  assert.doesNotThrow(() =>
    parsePathConfig(gueltig({ hinweise: { 'packages/tax/': 'Steuertermine' } })),
  );
  assert.throws(
    () => parsePathConfig(gueltig({ hinweise: { 'packages/gwg/': 'nicht gelistet' } })),
    /hinweise zu unbekannten Pfaden: packages\/gwg\//,
  );
  assert.throws(() => parsePathConfig(gueltig({ hinweise: { 'packages/tax/': 1 } })), /hinweise/);
});

test('die pfade.json dieses Repositorys ist geladen', () => {
  assert.equal(isFachPath('packages/tax/src/kalender.ts'), true);
  assert.equal(isFachPath('packages/db/prisma/schema.prisma'), true);
  assert.equal(isFachPath('apps/worker/src/jobs/tax-deadline-sync.ts'), true);
  assert.equal(isFachPath('README.md'), false);
});
