// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-BENEFICIAL-OWNERS-001
import { describe, expect, it } from 'vitest';
import { ownershipShareNote, ownershipShareText, parseOwnershipShare } from '../ownership-share';

describe('Anteilsangabe im öffentlichen Formular', () => {
  it.each([
    ['25', 25],
    ['25,5 %', 25.5],
    ['25.5%', 25.5],
    ['33,33 Prozent', 33.33],
    [' 100 % ', 100],
    ['0', 0],
  ])('liest „%s“ als %d Prozent', (value, ownershipPct) => {
    expect(parseOwnershipShare(value)).toEqual({ ownershipPct, shareNote: null });
  });

  it.each([
    '1/3',
    '1/2',
    '2 von 3',
    '12.500 EUR von 25.000 EUR',
    '12.500 EUR',
    '50 €',
    '12.500',
    '33,333 %',
    'ca. 25 %',
    '25 % und 25 %',
    '101 %',
    '-5 %',
    'Alleingesellschafter',
  ])('behält „%s“ wörtlich', (value) => {
    expect(parseOwnershipShare(value)).toEqual({
      ownershipPct: null,
      shareNote: `Anteil: ${value}`,
    });
  });

  // Wie die Einreichung speichert und das Formular wieder lädt, prüfen die Datenbank-Suiten.
  it('belegt das Feld mit Prozentwert oder Wortlaut vor', () => {
    expect(ownershipShareText({ ownershipPct: '33.30', shareNote: null })).toBe('33,3');
    expect(ownershipShareText({ ownershipPct: '25', shareNote: '1/3' })).toBe('25');
    expect(ownershipShareText({ ownershipPct: null, shareNote: ' 1/3 ' })).toBe('1/3');
    expect(ownershipShareText({ ownershipPct: null, shareNote: null })).toBe('');
  });

  it('zeigt Notizen der Kanzlei nicht als Anteil', () => {
    const notes = 'Treuhand geprüft';
    expect(ownershipShareNote(notes)).toBeNull();
    expect(ownershipShareNote(null)).toBeNull();
    expect(ownershipShareNote(`${notes}\nAnteil: 1/3`)).toBe('1/3');
  });
});
