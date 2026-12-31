import { describe, expect, it } from 'vitest';
import type { SavedGwgPersonGeneral } from '../owner-actions';
import { PERSON_GENERAL_RULES, personGeneralNotice } from '../person-general-conflict';
import {
  adoptPage,
  adoptVersion,
  applySave,
  discardInput,
  dismissConflict,
  enterInput,
  noteRejection,
  openDraft,
  shownRecord,
  type RecordDraft,
} from '../record-draft';

type Stand = RecordDraft<SavedGwgPersonGeneral>;
const oeffnen = (value: SavedGwgPersonGeneral, revision = 'revision-alt') =>
  openDraft({ value, revision });
const seite = (state: Stand, value: SavedGwgPersonGeneral, revision: string, loadedAt = 1) =>
  adoptPage(state, { value, revision, loadedAt }, PERSON_GENERAL_RULES);
/** Der Server weist ab und nennt den gespeicherten Stand. */
const abgewiesen = (state: Stand, value: SavedGwgPersonGeneral, revision: string) =>
  adoptVersion(noteRejection(state), { value, revision }, PERSON_GENERAL_RULES);

// Fachkatalog: GWG-BENEFICIAL-OWNERS-001,
// GWG-REPRESENTATIVE-AUTHORITY-001, GWG-IDENTIFICATION-EVIDENCE-001
describe('automatischer Abgleich allgemeiner GwG-Personenangaben', () => {
  it('übernimmt neue Serverwerte für unberührte Felder und erhält lokale Eingaben', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };

    const eingegeben = enterInput(oeffnen(base), {
      residence: 'Neue Straße 5, 10117 Berlin',
      nationality: 'österreichisch',
    });
    const latest = { ...base, birthPlace: 'Köln', nationality: 'schweizerisch', isPep: true };
    expect(shownRecord(seite(eingegeben, latest, 'revision-neu'))).toEqual({
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Köln',
      residence: 'Neue Straße 5, 10117 Berlin',
      nationality: 'österreichisch',
      isPep: true,
    });
  });

  it('zieht im offenen Formular jeden neuen Stand nach und behält eigene Eingaben', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    const latest = { ...base, birthPlace: 'Köln', isPep: true };
    let state = enterInput(oeffnen(base), { residence: 'Neue Straße 5, 10117 Berlin' });
    state = seite(state, latest, 'revision-neu');

    // Bestätigt würde ein Ausweis schon gegen Köln; bis 2026-12-23 stand hier weiter Bonn.
    const entwurf = { birthPlace: 'Köln', residence: 'Neue Straße 5, 10117 Berlin', isPep: true };
    expect(state.revision).toBe('revision-neu');
    expect(shownRecord(state)).toMatchObject(entwurf);
    expect(personGeneralNotice(state)).toMatch(
      /hat sich geändert .* bitte vor dem Speichern prüfen\.$/,
    );

    state = abgewiesen(
      state,
      { ...latest, residence: 'Dritte Straße 7, 10119 Berlin', birthDate: '1981-02-03' },
      'revision-dritt',
    );

    expect(state.revision).toBe('revision-dritt');
    expect(shownRecord(state)).toMatchObject({ ...entwurf, birthDate: '1981-02-03' });
    expect(personGeneralNotice(state)).toContain('automatisch eingearbeitet');
    // Die eigene Eingabe verdeckt den gespeicherten Wert, deshalb steht er im Hinweis.
    expect(personGeneralNotice(state)).toMatch(
      /Gespeichert ist abweichend davon: Wohnsitz: Dritte Straße 7, 10119 Berlin\.$/,
    );
    // Verdeckt bleibt er auch, wenn sich danach etwas anderes ändert.
    state = seite(state, { ...state.stored, birthPlace: 'Aachen' }, 'revision-vier', 2);
    expect(shownRecord(state).birthPlace).toBe('Aachen');
    expect(personGeneralNotice(state)).toContain('Wohnsitz: Dritte Straße 7, 10119 Berlin.');

    state = dismissConflict(state);
    expect(personGeneralNotice(state)).toBeNull();
  });

  it('meldet keine Änderung, wenn nur die Rollen oder die eigene Eingabe gespeichert sind', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    const eingabe = { ...base, birthPlace: 'Köln' };
    for (const value of [base, eingabe]) {
      const state = seite(enterInput(oeffnen(base), { birthPlace: 'Köln' }), value, 'revision-neu');
      expect(state.revision).toBe('revision-neu');
      expect(shownRecord(state)).toEqual(eingabe);
      expect(personGeneralNotice(state)).toBeNull();
    }
  });

  // Gegenprüfung 2026-12-23: `F` ist ein fremder Stand, `E` die eigene Eingabe.
  describe('mehrere fremde Änderungen hinter derselben Eingabe', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Berlin',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    type Schritt = readonly ['F' | 'E', string] | 'abgewiesen' | 'geschlossen';
    const ablauf = (...schritte: Schritt[]) => {
      let gespeichert = base.birthPlace;
      const state = schritte.reduce((stand, schritt, index) => {
        if (schritt === 'geschlossen') return dismissConflict(stand);
        const revision = `revision-${index}`;
        if (schritt === 'abgewiesen')
          return abgewiesen(stand, { ...base, birthPlace: gespeichert }, revision);
        const [wer, birthPlace] = schritt;
        if (wer === 'E') return enterInput(stand, { birthPlace });
        gespeichert = birthPlace;
        return seite(stand, { ...base, birthPlace }, revision, index + 1);
      }, oeffnen(base));
      return [shownRecord(state).birthPlace, personGeneralNotice(state)];
    };
    const nennt = (ort: string) =>
      expect.stringMatching(new RegExp(`Gespeichert ist abweichend davon: Geburtsort: ${ort}\\.$`));

    it('nennt den gespeicherten Wert auch nach einer Rücknahme', () => {
      expect(ablauf(['F', 'Hamburg'], ['E', 'Köln'], ['F', 'Berlin'])).toEqual([
        'Köln',
        nennt('Berlin'),
      ]);
      expect(ablauf(['E', 'Köln'], ['F', 'Hamburg'], ['F', 'Berlin'])).toEqual([
        'Köln',
        nennt('Berlin'),
      ]);
    });

    it('behält die eigene Eingabe, wenn derselbe Wert zwischendurch gespeichert war', () => {
      expect(ablauf(['E', 'Köln'], ['F', 'Köln'], ['F', 'Hamburg'])).toEqual([
        'Köln',
        nennt('Hamburg'),
      ]);
    });

    it('nennt keinen überholten Wert', () => {
      const [ort, hinweis] = ablauf(['E', 'Köln'], ['F', 'Hamburg'], ['F', 'Köln']);
      expect(ort).toBe('Köln');
      expect(hinweis).toMatch(/bitte vor dem Speichern prüfen\.$/);
      // Erst mit einer anderen Eingabe weicht der gespeicherte Wert wieder ab.
      const danach = ablauf(['E', 'Köln'], ['F', 'Köln'], ['E', 'Bonn']);
      expect(danach).toEqual(['Bonn', nennt('Köln')]);
    });

    it('meldet einen geschlossenen Hinweis erst mit der nächsten Änderung wieder', () => {
      const bis = [['E', 'Köln'], ['F', 'Hamburg'], 'geschlossen'] as const;
      expect(ablauf(...bis)).toEqual(['Köln', null]);
      expect(ablauf(...bis, ['F', 'Berlin'])).toEqual(['Köln', nennt('Berlin')]);
      expect(ablauf(...bis, ['F', 'Berlin'], 'abgewiesen')).toEqual(['Köln', nennt('Berlin')]);
    });
  });

  it('nennt einen verdeckten PEP-Status und ein verdecktes Geburtsdatum lesbar', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: null,
    };
    const state = seite(
      enterInput(oeffnen(base), { birthDate: '1980-01-03', isPep: false }),
      { ...base, birthDate: '1985-05-05', isPep: true },
      'revision-neu',
    );
    expect(personGeneralNotice(state)).toContain(
      'Geburtsdatum: 05.05.1985; PEP-Status: PEP / enges Familienmitglied.',
    );
  });

  it('beginnt nach dem Abbrechen mit dem inzwischen geltenden Stand', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    const latest = { ...base, birthPlace: 'Köln' };
    const offen = enterInput(oeffnen(base), { residence: 'Neue Straße 5, 10117 Berlin' });
    const state = discardInput(seite(offen, latest, 'revision-neu'));

    expect(shownRecord(state)).toEqual(latest);
    // Mit der alten Revision wurde das nächste Speichern grundlos abgewiesen.
    expect(state.revision).toBe('revision-neu');
  });

  it('übernimmt nach dem eigenen Speichern nur danach geladene Stände der Seite', () => {
    const base = {
      fullName: 'Erika Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    const saved = { ...base, birthPlace: 'Köln' };
    const gespeichert = applySave(oeffnen(base, 'alt'), {
      value: saved,
      revision: 'neu',
      savedAt: 20,
    });
    const laden = (loadedAt: number) => seite(gespeichert, base, 'alt', loadedAt);
    for (const loadedAt of [10, 20]) expect(laden(loadedAt)).toBe(gespeichert);
    // Danach geladen: Jemand hat die eigene Änderung zurückgenommen.
    expect(laden(21)).toMatchObject({ stored: base, revision: 'alt' });
  });
});
