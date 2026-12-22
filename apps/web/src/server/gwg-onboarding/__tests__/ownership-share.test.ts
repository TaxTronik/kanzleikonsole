// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-BENEFICIAL-OWNERS-001
import { describe, expect, it } from 'vitest';
import {
  ownershipShareNote,
  ownershipShareText,
  parseOwnershipShare,
  withOwnershipShareNote,
} from '../ownership-share';

describe('Anteilsangabe im öffentlichen Formular', () => {
  it.each([
    ['25', 25],
    ['25,5 %', 25.5],
    ['25.5%', 25.5],
    ['33,33 Prozent', 33.33],
    [' 100 % ', 100],
    ['0', 0],
  ])('liest „%s“ als %d Prozent', (value, ownershipPct) => {
    expect(parseOwnershipShare(value)).toEqual({ ownershipPct, notes: null });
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
    expect(parseOwnershipShare(value)).toEqual({ ownershipPct: null, notes: `Anteil: ${value}` });
  });

  it('belegt das Feld bei der nächsten Einladung mit derselben Angabe vor', () => {
    for (const value of ['1/3', '25,5', 'Alleingesellschafter']) {
      expect(ownershipShareText(parseOwnershipShare(value))).toBe(value);
    }
    expect(ownershipShareText({ ownershipPct: { toString: () => '33.30' }, notes: null })).toBe(
      '33,3',
    );
  });

  it('zeigt Notizen der Kanzlei nicht als Anteil', () => {
    const notes = 'Treuhand geprüft';
    expect(ownershipShareNote(notes)).toBeNull();
    expect(ownershipShareText({ ownershipPct: null, notes })).toBe('');
    expect(ownershipShareText({ ownershipPct: null, notes: `${notes}\nAnteil: 1/3` })).toBe('1/3');
  });

  it('ersetzt nur die Anteilsangabe und behält die übrigen Notizen', () => {
    expect(withOwnershipShareNote(null, null)).toBeNull();
    expect(withOwnershipShareNote('Treuhand geprüft', 'Anteil: 1/3')).toBe(
      'Treuhand geprüft\nAnteil: 1/3',
    );
    expect(withOwnershipShareNote('Treuhand geprüft\nAnteil: 1/3', 'Anteil: 1/2')).toBe(
      'Treuhand geprüft\nAnteil: 1/2',
    );
    expect(withOwnershipShareNote('Anteil: 1/3', null)).toBeNull();
  });
});
