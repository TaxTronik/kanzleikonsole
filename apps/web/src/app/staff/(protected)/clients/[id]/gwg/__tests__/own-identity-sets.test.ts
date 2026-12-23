// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
import { describe, expect, it } from 'vitest';
import {
  adoptIdentitySetPage,
  noOwnIdentitySets,
  outdatedIdentitySetFiles,
  recordOwnIdentitySet,
  recordOwnInvalidations,
  shownIdentitySetRevisions,
  shownOwnIdentitySets,
  type OwnIdentitySets,
} from '../own-identity-sets';

/** Zeitpunkte in Millisekunden; die erste Seite ist um 10 geladen. */
const seite = (loadedAt: number, revision: string) => ({
  loadedAt,
  sets: [{ documentSetId: 'satz', revision }],
});
const start = noOwnIdentitySets(seite(10, 'A'));
const speichern = (own: OwnIdentitySets, savedAt: number, revision: string) =>
  recordOwnIdentitySet(own, { documentSetId: 'satz', revision }, savedAt);
const melden = (
  own: OwnIdentitySets,
  savedAt: number,
  previousRevision: string,
  revision: string,
  filesChanged?: true,
) =>
  recordOwnInvalidations(own, {
    savedAt,
    invalidatedIdentitySets: [{ documentSetId: 'satz', previousRevision, revision, filesChanged }],
  });
const laden = (own: OwnIdentitySets, loadedAt: number, revision: string) =>
  adoptIdentitySetPage(own, seite(loadedAt, revision));
const stand = (own: OwnIdentitySets) => shownIdentitySetRevisions(own)['satz'];
const dateienFehlen = (own: OwnIdentitySets) => outdatedIdentitySetFiles(own).has('satz');
const neuBestaetigen = (own: OwnIdentitySets) => shownOwnIdentitySets(own)['satz']?.reconfirm;

describe('Eigene Änderungen an Ausweissätzen', () => {
  it('gelten, solange die Seite vor dem Speichern geladen ist', () => {
    const zwei = speichern(speichern(start, 20, 'B'), 30, 'C');
    expect(stand(zwei)).toBe('C');
    expect(stand(laden(zwei, 15, 'A'))).toBe('C');
    // Zwischen beiden Änderungen geladen, auch in derselben Millisekunde wie die zweite.
    expect(stand(laden(zwei, 25, 'B'))).toBe('C');
    expect(stand(laden(zwei, 30, 'B'))).toBe('C');
    expect(stand(laden(zwei, 31, 'C'))).toBe('C');
  });

  it('weichen jeder danach geladenen Seite, auch wenn sie einen früheren Stand zeigt', () => {
    const zwei = speichern(speichern(start, 20, 'B'), 30, 'C');
    for (const frueher of ['A', 'B', 'fremd'])
      expect(stand(laden(zwei, 31, frueher))).toBe(frueher);
    // Danach zählt wieder nur, was neu gespeichert wird.
    expect(stand(speichern(laden(zwei, 31, 'A'), 40, 'B'))).toBe('B');
  });

  it('setzen auf keinen fremden Stand auf', () => {
    expect(stand(melden(start, 20, 'fremd', 'C'))).toBe('A');
    const eigene = speichern(start, 20, 'B');
    expect(stand(melden(eigene, 30, 'A', 'C'))).toBe('B');
    expect(stand(melden(eigene, 30, 'B', 'A'))).toBe('A');
  });

  it('nennen geänderte Dateien, bis eine danach geladene Seite sie zeigt', () => {
    expect(dateienFehlen(melden(start, 20, 'A', 'B'))).toBe(false);
    const ergaenzt = melden(start, 20, 'A', 'B', true);
    expect(dateienFehlen(ergaenzt)).toBe(true);
    // Weiterspeichern ändert nichts daran, dass die Seite noch andere Dateien zeigt.
    const gespeichert = speichern(ergaenzt, 40, 'C');
    expect(dateienFehlen(laden(gespeichert, 15, 'A'))).toBe(true);
    // Nach dem Ergänzen geladen: Die Dateien stimmen, nur die Nummer ist überholt.
    expect(dateienFehlen(laden(gespeichert, 30, 'B'))).toBe(false);
    expect(dateienFehlen(laden(gespeichert, 41, 'C'))).toBe(false);
    // Jemand hat die ergänzte Datei wieder gelöst: Die Seite zeigt alles, was gilt.
    expect(dateienFehlen(laden(ergaenzt, 41, 'A'))).toBe(false);
    // Die eigene Rücknahme ergibt die Dateien, die die Seite schon zeigt.
    expect(dateienFehlen(melden(ergaenzt, 30, 'B', 'A', true))).toBe(false);
  });

  it('verlangen nach einer Personenänderung die Bestätigung, bis die Angaben gespeichert sind', () => {
    const geaendert = melden(start, 20, 'A', 'B');
    expect(neuBestaetigen(geaendert)).toBe(true);
    // Auch wenn die Seite den eigenen Stand schon nennt, aber nicht mit einem fremden.
    expect(neuBestaetigen(laden(geaendert, 21, 'B'))).toBe(true);
    expect(neuBestaetigen(laden(geaendert, 21, 'fremd'))).toBeUndefined();
    expect(neuBestaetigen(speichern(geaendert, 30, 'C'))).toBe(false);
  });

  it('erfinden keinen Stand für einen Satz, den die Seite nicht zeigt', () => {
    const own = recordOwnIdentitySet(start, { documentSetId: 'neu', revision: 'X' }, 20);
    expect(shownIdentitySetRevisions(own)).toEqual({ satz: 'A' });
    const ohne = adoptIdentitySetPage(speichern(start, 20, 'B'), { loadedAt: 15, sets: [] });
    expect(shownIdentitySetRevisions(ohne)).toEqual({});
  });
});
