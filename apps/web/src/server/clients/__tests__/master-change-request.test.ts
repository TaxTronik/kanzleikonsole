// Fachkatalog: ACCESS-TENANT-RLS-001
// Das Portal schreibt den Antrag selbst. `{"__proto__": "x"}` ließ die Prüfseite abbrechen, weil
// die Bezeichnung dazu aus Object.prototype kam.
import { expect, it } from 'vitest';
import { MASTER_DATA_FIELDS, requestedMasterData } from '../master-change-request';

const shown = (stored: unknown) => {
  const fields = requestedMasterData(stored);
  return MASTER_DATA_FIELDS.filter((key) => key in fields).map((key) => [key, fields[key]]);
};

it('liest bekannte Felder und lässt unbekannte weg', () => {
  const stored: unknown = JSON.parse(
    '{"name": "Beispiel GmbH", "city": "", "__proto__": "x", "constructor": "x", "kind": "x"}',
  );
  expect(shown(stored)).toEqual([
    ['name', 'Beispiel GmbH'],
    ['city', ''],
  ]);
});

it('behält ein Feld mit unlesbarem Wert ohne Wert', () => {
  expect(shown({ name: { a: 1 }, city: 'Musterstadt' })).toEqual([
    ['name', undefined],
    ['city', 'Musterstadt'],
  ]);
});

it.each([null, [], 'Text', 5])('liest aus der Form %j keine Angabe', (stored) => {
  expect(requestedMasterData(stored)).toEqual({});
});

it('unterscheidet einen Steuerdatenantrag von einem ohne Steuerdaten', () => {
  expect(Object.keys(requestedMasterData({ taxData: { version: 1 } }))).toEqual(['taxData']);
  expect('taxData' in requestedMasterData({ name: 'Beispiel GmbH' })).toBe(false);
});
