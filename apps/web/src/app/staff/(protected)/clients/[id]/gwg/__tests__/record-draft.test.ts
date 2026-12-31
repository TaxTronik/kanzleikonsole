// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-BENEFICIAL-OWNERS-001, GWG-RISK-REVIEW-001
// Der eine Zustand je Datensatz: was bei einer fremden Änderung aus offenen Eingaben wird.
import { describe, expect, it } from 'vitest';
import {
  adoptPage,
  adoptVersion,
  applySave,
  discardInput,
  dismissConflict,
  enterInput,
  noteRejection,
  openDraft,
  ownSaveHolds,
  shownRecord,
  type RecordRules,
} from '../record-draft';

interface Datensatz {
  name: string;
  ort: string;
}
const ALT = { value: { name: 'alt', ort: 'Berlin' }, revision: 'r1' };
const FREMD = { value: { name: 'fremd', ort: 'Berlin' }, revision: 'r2' };
const EIGENE = { name: 'eigen' };
const regel = (onForeignChange: RecordRules<Datensatz>['onForeignChange']) => ({ onForeignChange });
const offen = () => enterInput(openDraft(ALT), EIGENE);

describe('fremde Änderung bei offener Eingabe', () => {
  it('replace: der gespeicherte Stand gilt vollständig, der Hinweis nennt die Eingabe', () => {
    const draft = adoptVersion(offen(), FREMD, regel('replace'));
    expect(shownRecord(draft)).toEqual(FREMD.value);
    expect(draft).toMatchObject({ revision: 'r2', conflict: { kind: 'replaced', lost: EIGENE } });
  });

  it('keep: die Eingabe bleibt auf dem neuen Stand, das verdeckte Feld ist genannt', () => {
    const draft = adoptVersion(offen(), FREMD, regel('keep'));
    expect(shownRecord(draft)).toEqual({ ...FREMD.value, ...EIGENE });
    expect(draft).toMatchObject({ revision: 'r2', conflict: { kind: 'kept', behind: ['name'] } });
  });

  it('hold: Eingabe und Revision bleiben, bis der neue Stand übernommen ist', () => {
    const draft = adoptVersion(offen(), FREMD, regel('hold'));
    expect(shownRecord(draft).name).toBe('eigen');
    expect(draft).toMatchObject({ revision: 'r1', conflict: { kind: 'held', newer: FREMD } });
    // Wegklicken entscheidet nichts.
    expect(dismissConflict(draft)).toBe(draft);
    const uebernommen = discardInput(draft);
    expect(shownRecord(uebernommen)).toEqual(FREMD.value);
    expect(uebernommen).toMatchObject({ revision: 'r2', conflict: null });
  });

  it('hold: nach einer Abweisung gilt die Eingabe für den neuen Stand', () => {
    const draft = adoptVersion(noteRejection(offen()), FREMD, regel('hold'));
    expect(shownRecord(draft).name).toBe('eigen');
    expect(draft).toMatchObject({ revision: 'r2', conflict: { kind: 'kept', behind: ['name'] } });
  });
});

describe.each(['replace', 'keep', 'hold'] as const)('bei „%s“', (art) => {
  it('folgt der Seite ohne eigene Eingabe', () => {
    const draft = adoptVersion(openDraft(ALT), FREMD, regel(art));
    expect([shownRecord(draft), draft.revision]).toEqual([FREMD.value, 'r2']);
  });

  it('behält Eingaben, wenn sich nur die Revision oder ein unbeteiligtes Feld geändert hat', () => {
    const rules = { ...regel(art), fields: ['name'] as const };
    const nebenan = { value: { ...ALT.value, ort: 'Bremen' }, revision: 'r2' };
    const draft = adoptVersion(offen(), nebenan, rules);
    expect(shownRecord(draft)).toEqual({ name: 'eigen', ort: 'Bremen' });
    expect([draft.revision, draft.conflict]).toEqual(['r2', null]);
  });

  it('übergeht eine Seite von vor dem eigenen Speichern und folgt der danach', () => {
    const gespeichert = applySave(offen(), {
      value: { ...ALT.value, ...EIGENE },
      revision: 'r2',
      savedAt: 20,
    });
    expect(ownSaveHolds(gespeichert)).toBe(true);
    expect(adoptPage(gespeichert, { ...ALT, loadedAt: 10 }, regel(art))).toBe(gespeichert);
    // Danach geladen ist derselbe Stand eine Rücknahme, trotz gleicher Revision wie früher.
    const zurueckgenommen = adoptPage(gespeichert, { ...ALT, loadedAt: 30 }, regel(art));
    expect(shownRecord(zurueckgenommen)).toEqual(ALT.value);
    expect(zurueckgenommen.revision).toBe('r1');
    expect(ownSaveHolds(zurueckgenommen)).toBe(false);
  });

  it('behält, was nach dem Senden eingegeben wurde', () => {
    const gesendet = shownRecord(offen());
    const weiter = enterInput(offen(), { ort: 'Bremen' });
    const draft = applySave(weiter, { value: gesendet, revision: 'r2', savedAt: 20 }, gesendet);
    expect(draft.input).toEqual({ ort: 'Bremen' });
    const danach = adoptPage(draft, { value: gesendet, revision: 'r2', loadedAt: 30 }, regel(art));
    expect(shownRecord(danach)).toEqual({ name: 'eigen', ort: 'Bremen' });
  });
});
