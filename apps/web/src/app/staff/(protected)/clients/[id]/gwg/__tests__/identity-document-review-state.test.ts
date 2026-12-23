// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
import { describe, expect, it } from 'vitest';
import type { IdentitySubjectOption } from '@/server/gwg/identity-subject';
import {
  adoptIdentityReviewPage,
  applyIdentityReviewSave,
  dismissDiscardedInput,
  followIdentityReviewSubjects,
  identityReviewHasUnsavedChanges,
  isChosenPerson,
  openIdentityReview,
  type IdentityReviewState,
  type StoredIdentitySet,
} from '../identity-review-state';

const FIELDS = {
  type: 'PERSONALAUSWEIS',
  number: 'OLD-0',
  issuedBy: 'Behörde 0',
  issueDate: '2020-01-01',
  expiryDate: '2030-01-01',
} as const;

const stored = (revision: string, number: string = FIELDS.number): StoredIdentitySet => ({
  revision,
  fields: { ...FIELDS, number },
  assignedKey: 'representative:person-0',
  ownerName: 'Person 0',
});

const saved = (sequence: number) => ({
  type: 'REISEPASS' as const,
  number: `NEW-${sequence}`,
  issuedBy: `Behörde ${sequence}`,
  issueDate: `202${sequence}-02-0${sequence}`,
  expiryDate: `203${sequence}-03-0${sequence}`,
  subjectKey: `representative:person-${sequence}`,
  assignedKey: `owner:person-${sequence}`,
  ownerName: `Person ${sequence}`,
});

const speichern = (state: IdentityReviewState, sequence: number, verified: boolean) =>
  applyIdentityReviewSave(state, { saved: saved(sequence), revision: `r${sequence}`, verified });

const person = (nummer: number, name = `Person ${nummer}`): IdentitySubjectOption => ({
  key: `representative:person-${nummer}`,
  id: `person-${nummer}`,
  kind: 'REPRESENTATIVE',
  name,
  roles: ['VERTRETUNGSBERECHTIGT'],
  personState: `stand-${nummer}`,
});
const PERSONEN = [person(0), person(1)];

/** Offene Eingabe im Feld Ausweisnummer. */
const typed = (page: StoredIdentitySet) => {
  const state = openIdentityReview(page);
  return { ...state, fields: { ...state.fields, number: 'OFFEN' } };
};

describe('Stand einer Ausweiskarte', () => {
  it('setzt nach dem Speichern auf den gespeicherten Werten und ihrer Revision auf', () => {
    const first = speichern(openIdentityReview(stored('r0')), 1, false);
    expect(first).toEqual({
      stored: {
        revision: 'r1',
        fields: {
          type: 'REISEPASS',
          number: 'NEW-1',
          issuedBy: 'Behörde 1',
          issueDate: '2021-02-01',
          expiryDate: '2031-03-01',
        },
        // Der gespeicherte Bezug, nicht die Kennung in der Auswahl.
        assignedKey: 'owner:person-1',
        ownerName: 'Person 1',
      },
      fields: first.stored.fields,
      chosen: null,
      confirmedRevision: null,
      rejection: null,
      discarded: {},
      replacedBy: null,
    });
    expect(speichern(first, 2, false).stored.revision).toBe('r2');
  });

  it('behält eine Bestätigung nur bei unveränderter Revision', () => {
    const confirmed = speichern(openIdentityReview(stored('r0')), 1, true);
    expect(confirmed.confirmedRevision).toBe('r1');
    expect(speichern(confirmed, 1, false).confirmedRevision).toBe('r1');
    expect(speichern(confirmed, 2, false).confirmedRevision).toBeNull();
  });

  it('behält Eingaben beim gleichen Stand und übernimmt jeden anderen vollständig', () => {
    const open = typed(stored('r1'));
    expect(adoptIdentityReviewPage(open, stored('r1'), PERSONEN)).toBe(open);
    const foreign = stored('fremd', 'FREMD');
    expect(adoptIdentityReviewPage(open, foreign, PERSONEN)).toEqual({
      ...openIdentityReview(foreign),
      discarded: { number: 'OFFEN' },
      replacedBy: foreign,
    });
  });

  it('merkt sich genau die eigenen Eingaben, die ein fremder Stand ersetzt', () => {
    const open = {
      ...openIdentityReview(stored('r1')),
      fields: { ...FIELDS, number: 'OFFEN', issuedBy: 'Behörde neu', expiryDate: '' },
      chosen: 'representative:person-1',
    };
    const foreign = stored('fremd');
    // Dieselbe Eingabe hat die andere Person auch gespeichert.
    const andere = { ...foreign, fields: { ...foreign.fields, issuedBy: 'Behörde neu' } };
    const ersetzt = adoptIdentityReviewPage(open, andere, PERSONEN);
    expect(ersetzt.discarded).toEqual({
      number: 'OFFEN',
      expiryDate: '',
      person: { key: 'representative:person-1', text: 'Person 1 — vertretungsberechtigt' },
    });
    expect(ersetzt).toMatchObject({ fields: andere.fields, chosen: null });

    // Ein weiterer fremder Stand verdrängt den Hinweis nicht; je Feld gilt die letzte Eingabe.
    const weiter = { ...ersetzt, fields: { ...ersetzt.fields, number: 'OFFEN 2' } };
    expect(adoptIdentityReviewPage(weiter, stored('fremd-2'), PERSONEN).discarded).toEqual({
      ...ersetzt.discarded,
      number: 'OFFEN 2',
    });
    expect(speichern(ersetzt, 2, false).discarded).toEqual({});
    expect(dismissDiscardedInput(ersetzt)).toEqual({ ...ersetzt, discarded: {} });

    // Hat jemand dieselbe Person zugeordnet, ist nichts verloren.
    const zugeordnet = { ...andere, assignedKey: 'representative:person-1' };
    expect(adoptIdentityReviewPage(open, zugeordnet, PERSONEN).discarded).not.toHaveProperty(
      'person',
    );
  });

  it('erkennt eine genannte Person an ihrer Kennung, eine entfernte am Text', () => {
    const genannt = { key: 'representative:person-1', text: 'Person 1 — vertretungsberechtigt' };
    const state = { ...openIdentityReview(stored('r1')), discarded: { person: genannt } };
    const nach = (subjects: IdentitySubjectOption[]) =>
      followIdentityReviewSubjects(state, PERSONEN, subjects).discarded.person!;

    const umbenannt = person(1, 'Person Eins');
    expect(nach([umbenannt])).toEqual({
      key: genannt.key,
      text: 'Person Eins — vertretungsberechtigt',
    });
    expect(isChosenPerson(nach([umbenannt]), umbenannt)).toBe(true);
    // Eine gleichnamige andere Person ist nicht die gewählte.
    expect(isChosenPerson(nach([umbenannt]), person(2, 'Person Eins'))).toBe(false);

    const entfernt = nach([person(0)]);
    expect(entfernt).toEqual({ key: '', text: genannt.text });
    expect(isChosenPerson(entfernt, person(0))).toBe(false);
    expect(isChosenPerson(entfernt, person(3, 'Person 1'))).toBe(true);
    expect(isChosenPerson(entfernt, undefined)).toBe(false);
  });

  it('zeigt eine fremde Rücknahme, aber keinen vor dem eigenen Speichern geladenen Stand', () => {
    const before = stored('r0');
    const own = speichern(openIdentityReview(before), 1, true);
    expect(adoptIdentityReviewPage(own, before, PERSONEN)).toEqual({
      ...openIdentityReview(before),
      replacedBy: before,
    });
    expect(adoptIdentityReviewPage(own, before, PERSONEN, { revision: 'r1' })).toBe(own);
  });

  it('behält Eingaben, wenn nur die eigene Personenänderung die Bestätigung aufhob', () => {
    const own = { revision: 'r1-offen' };
    const open = typed(stored('r1'));
    const page = stored('r1-offen');
    expect(adoptIdentityReviewPage(open, page, PERSONEN, own)).toEqual({ ...open, stored: page });
    // Was nicht eingegeben wurde, kommt weiter von der Seite.
    const andereBehoerde = { ...page, fields: { ...page.fields, issuedBy: 'Behörde neu' } };
    expect(adoptIdentityReviewPage(open, andereBehoerde, PERSONEN, own).fields).toEqual({
      ...andereBehoerde.fields,
      number: 'OFFEN',
    });
    // Ein Stand zwischen zwei eigenen Änderungen ist überholt.
    expect(adoptIdentityReviewPage(open, stored('r1-dazwischen'), PERSONEN, own)).toBe(open);
  });

  it('nennt nur abweichende Angaben ungespeichert', () => {
    expect(identityReviewHasUnsavedChanges(openIdentityReview(stored('r0')), [])).toBe(false);
    expect(identityReviewHasUnsavedChanges(typed(stored('r0')), [])).toBe(true);
  });
});
