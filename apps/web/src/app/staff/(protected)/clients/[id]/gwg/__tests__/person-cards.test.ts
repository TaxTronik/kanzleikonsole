// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
// Die Karte einer Person bleibt beim Rollenwechsel dieselbe, zwei Personen nie.
import { describe, expect, it } from 'vitest';
import { withStableKeys } from '../person-cards';

const nurWb = { subjectKey: 'owner:o', ownerId: 'o', representativeId: null };
const beides = { subjectKey: 'representative:r', ownerId: 'o', representativeId: 'r' };
const nurVertretung = { subjectKey: 'representative:r', ownerId: null, representativeId: 'r' };
const andere = { subjectKey: 'owner:x', ownerId: 'x', representativeId: null };
const mandant = { subjectKey: 'client:c', ownerId: null, representativeId: null };

type Person = Parameters<typeof withStableKeys>[0][number];
const verlauf = (...staende: Person[][]) =>
  staende.reduce<ReturnType<typeof withStableKeys>>((shown, p) => withStableKeys(p, shown), []);
const schluessel = (...staende: Parameters<typeof verlauf>) =>
  verlauf(...staende).map((person) => person.key);

describe('withStableKeys', () => {
  it('behält den Schlüssel über jede Folge von Rollenwechseln', () => {
    expect(schluessel([nurWb, andere], [beides, andere], [nurVertretung, andere])).toEqual([
      'owner:o',
      'owner:x',
    ]);
    expect(schluessel([nurVertretung], [beides], [nurWb])).toEqual(['representative:r']);
    expect(schluessel([mandant], [mandant])).toEqual(['client:c']);
  });

  it('folgt der Person, nicht dem Platz in der Liste', () => {
    expect(schluessel([nurWb, andere], [andere, beides])).toEqual(['owner:x', 'owner:o']);
  });

  it('vergibt keinen Schlüssel doppelt, wenn sich eine Doppelrolle trennt', () => {
    const [vertretung, berechtigt] = schluessel([nurWb], [beides], [nurVertretung, nurWb]);
    expect(vertretung).toBe('owner:o');
    expect(berechtigt).not.toBe(vertretung);
  });

  it('gibt einer neuen Person keine frühere Karte', () => {
    expect(schluessel([nurWb], [andere])).toEqual(['owner:x']);
  });
});
