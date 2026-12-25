import { describe, expect, it } from 'vitest';
import {
  gwgPersonGeneralStateReducer,
  initialGwgPersonGeneralState,
  personGeneralNotice,
  rebaseGwgPersonGeneralDraft,
  type GwgPersonGeneralLocalAction,
} from '../person-general-conflict';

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

    expect(
      rebaseGwgPersonGeneralDraft(
        {
          ...base,
          residence: 'Neue Straße 5, 10117 Berlin',
          nationality: 'österreichisch',
        },
        {
          ...base,
          birthPlace: 'Köln',
          nationality: 'schweizerisch',
          isPep: true,
        },
        ['residence', 'nationality'],
      ),
    ).toEqual({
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
    let state = initialGwgPersonGeneralState(base, 'revision-alt');
    state = gwgPersonGeneralStateReducer(state, { type: 'start-editing' });
    state = gwgPersonGeneralStateReducer(state, {
      type: 'patch-draft',
      patch: { residence: 'Neue Straße 5, 10117 Berlin' },
    });
    state = gwgPersonGeneralStateReducer(state, {
      type: 'server-state',
      value: latest,
      revision: 'revision-neu',
      loadedAt: 1,
    });

    // Bestätigt würde ein Ausweis schon gegen Köln; bis 2026-12-23 stand hier weiter Bonn.
    const entwurf = { birthPlace: 'Köln', residence: 'Neue Straße 5, 10117 Berlin', isPep: true };
    expect(state.revision).toBe('revision-neu');
    expect(state.draftValue).toMatchObject(entwurf);
    expect(personGeneralNotice(state)).toMatch(
      /hat sich geändert .* bitte vor dem Speichern prüfen\.$/,
    );

    state = gwgPersonGeneralStateReducer(state, {
      type: 'conflict',
      latest: { ...latest, residence: 'Dritte Straße 7, 10119 Berlin', birthDate: '1981-02-03' },
      revision: 'revision-dritt',
    });

    expect(state.revision).toBe('revision-dritt');
    expect(state.draftValue).toMatchObject({ ...entwurf, birthDate: '1981-02-03' });
    expect(personGeneralNotice(state)).toContain('automatisch eingearbeitet');
    // Die eigene Eingabe verdeckt den gespeicherten Wert, deshalb steht er im Hinweis.
    expect(personGeneralNotice(state)).toMatch(
      /Gespeichert ist abweichend davon: Wohnsitz: Dritte Straße 7, 10119 Berlin\.$/,
    );
    // Verdeckt bleibt er auch, wenn sich danach etwas anderes ändert.
    state = gwgPersonGeneralStateReducer(state, {
      type: 'server-state',
      value: { ...state.displayValue, birthPlace: 'Aachen' },
      revision: 'revision-vier',
      loadedAt: 2,
    });
    expect(state.draftValue.birthPlace).toBe('Aachen');
    expect(personGeneralNotice(state)).toContain('Wohnsitz: Dritte Straße 7, 10119 Berlin.');

    state = gwgPersonGeneralStateReducer(state, { type: 'dismiss-conflict' });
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
      const state = (
        [
          { type: 'start-editing' },
          { type: 'patch-draft', patch: { birthPlace: 'Köln' } },
          { type: 'server-state', value, revision: 'revision-neu', loadedAt: 1 },
        ] as const
      ).reduce(gwgPersonGeneralStateReducer, initialGwgPersonGeneralState(base, 'revision-alt'));
      expect(state).toMatchObject({ revision: 'revision-neu', draftValue: eingabe });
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
      const actions = schritte.map((schritt, index): GwgPersonGeneralLocalAction => {
        if (schritt === 'geschlossen') return { type: 'dismiss-conflict' };
        const revision = `revision-${index}`;
        if (schritt === 'abgewiesen')
          return { type: 'conflict', latest: { ...base, birthPlace: gespeichert }, revision };
        const [wer, birthPlace] = schritt;
        if (wer === 'E') return { type: 'patch-draft', patch: { birthPlace } };
        gespeichert = birthPlace;
        const value = { ...base, birthPlace };
        return { type: 'server-state', value, revision, loadedAt: index + 1 };
      });
      const offen = gwgPersonGeneralStateReducer(initialGwgPersonGeneralState(base, 'alt'), {
        type: 'start-editing',
      });
      const state = actions.reduce(gwgPersonGeneralStateReducer, offen);
      return [state.draftValue.birthPlace, personGeneralNotice(state)];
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
    const state = (
      [
        { type: 'start-editing' },
        { type: 'patch-draft', patch: { birthDate: '1980-01-03', isPep: false } },
        {
          type: 'server-state',
          value: { ...base, birthDate: '1985-05-05', isPep: true },
          revision: 'revision-neu',
          loadedAt: 1,
        },
      ] as const
    ).reduce(gwgPersonGeneralStateReducer, initialGwgPersonGeneralState(base, 'revision-alt'));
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
    const state = (
      [
        { type: 'start-editing' },
        { type: 'server-state', value: latest, revision: 'revision-neu', loadedAt: 1 },
        { type: 'cancel-editing' },
        { type: 'start-editing' },
      ] as const
    ).reduce(gwgPersonGeneralStateReducer, initialGwgPersonGeneralState(base, 'revision-alt'));

    expect(state.draftValue).toEqual(latest);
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
    const gespeichert = gwgPersonGeneralStateReducer(initialGwgPersonGeneralState(base, 'alt'), {
      type: 'save-succeeded',
      saved,
      revision: 'neu',
      savedAt: 20,
    });
    const laden = (loadedAt: number) =>
      gwgPersonGeneralStateReducer(gespeichert, {
        type: 'server-state',
        value: base,
        revision: 'alt',
        loadedAt,
      });
    for (const loadedAt of [10, 20]) expect(laden(loadedAt)).toBe(gespeichert);
    // Danach geladen: Jemand hat die eigene Änderung zurückgenommen.
    expect(laden(21)).toMatchObject({ displayValue: base, revision: 'alt' });
  });
});
