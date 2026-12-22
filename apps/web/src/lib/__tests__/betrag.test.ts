// Vollprüfung 2026-12-21 (H10, M38, M74): ein strenger Parser für Feld und Server.
import { describe, expect, it } from 'vitest';
import {
  alsEingabe,
  alsZahltext,
  BETRAG_FORMAT,
  hoechstensNachkommastellen,
  leseZahl,
  pruefeZahl,
  pruefeZahlwert,
} from '../betrag';

describe('leseZahl', () => {
  it.each<[string, number]>([
    ['1.500', 1500],
    ['1.500,00', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['1500,5', 1500.5],
    ['12,50', 12.5],
    ['1234', 1234],
    ['01.500', 1500],
    ['0', 0],
    ['0,05', 0.05],
    ['1.000.000,99', 1000000.99],
    ['1.234,56 €', 1234.56],
    ['EUR 12,50', 12.5],
    ['12 345,00 €', 12345],
    ['12\u00a0345,00\u00a0€', 12345],
    ['1234.5', 1234.5],
    ['1500.50', 1500.5],
    ['-12,50', -12.5],
    ['\u2212 12,5', -12.5],
    ['\u20131.500', -1500],
    ['999.999.999.999,99', 999999999999.99],
  ])('„%s“ → %s', (eingabe, wert) => {
    expect(leseZahl(eingabe)).toBe(wert);
  });

  it.each(['', '   ', '\u00a0'])('leer („%s“) → kein Wert', (eingabe) => {
    expect(leseZahl(eingabe)).toBeNull();
  });

  it.each([
    '1,234.56',
    '12,345.00',
    '1.23,4',
    '1.23.4',
    '1234.567',
    '0.500',
    '12.3456,00',
    '1,500',
    '12,345',
    '12,34,5',
    '12,3,4',
    ',5',
    '5,',
    '1.',
    '1 5',
    '1 50 000',
    '1e9',
    'abc',
    '€',
    '-',
    '--5',
    '100 € netto',
    '1.000.000.000.000',
    'Infinity',
    '0x10',
  ])('„%s“ ist ein Fehler, kein geratener Betrag', (eingabe) => {
    expect(leseZahl(eingabe)).toBe('fehler');
  });

  it('normalisiert die negative Null', () => {
    expect(Object.is(leseZahl('-0,00'), 0)).toBe(true);
  });

  it('erlaubt je Feld andere Nachkommastellen', () => {
    expect(leseZahl('12,3456', 4)).toBe(12.3456);
    expect(leseZahl('1.500', 0)).toBe(1500);
    expect(leseZahl('1,5', 0)).toBe('fehler');
  });
});

describe('pruefeZahl', () => {
  it('nennt Format, Nachkommastellen und Grenzen', () => {
    expect(pruefeZahl('1,234.56')).toEqual({ ok: false, fehler: BETRAG_FORMAT });
    expect(pruefeZahl('1,234')).toEqual({
      ok: false,
      fehler: 'Bitte höchstens zwei Nachkommastellen angeben.',
    });
    expect(pruefeZahl('1,234', { bezeichnung: 'Menge' })).toEqual({
      ok: false,
      fehler: 'Menge darf höchstens zwei Nachkommastellen haben.',
    });
    expect(pruefeZahl('-1', { min: 0 })).toEqual({ ok: false, fehler: 'Mindestens 0.' });
    expect(pruefeZahl('1.000.001', { max: 1_000_000, bezeichnung: 'Einzelpreis' })).toEqual({
      ok: false,
      fehler: 'Einzelpreis: Höchstens 1.000.000.',
    });
    expect(pruefeZahl('1,5', { nachkommastellen: 0 })).toEqual({
      ok: false,
      fehler: 'Bitte keine Nachkommastellen angeben.',
    });
    expect(pruefeZahl('1.500', { min: 0, max: 2000 })).toEqual({ ok: true, wert: 1500 });
    // Volle Euro mit „,00“ sind eine ganze Zahl; drei Nullen könnten Tausend meinen.
    expect(pruefeZahl('2.500,00', { nachkommastellen: 0 })).toEqual({ ok: true, wert: 2500 });
    expect(pruefeZahl('1,000', { nachkommastellen: 0 }).ok).toBe(false);
    expect(pruefeZahl('1,000').ok).toBe(false);
    expect(pruefeZahl('')).toEqual({ ok: true, wert: null });
  });

  it('begrenzt nur Beträge auf 1e12, Zahlen auf sicher darstellbare Ziffern', () => {
    // 13-stellige Steuernummer in einem Zahlenfeld
    const zahl = { art: 'zahl', nachkommastellen: 6 } as const;
    expect(pruefeZahl('2893081508152', zahl)).toEqual({ ok: true, wert: 2893081508152 });
    expect(pruefeZahlwert(2893081508152, zahl).ok).toBe(true);
    expect(pruefeZahl('1000000000000').ok).toBe(false);
    expect(leseZahl('1000000000000')).toBe('fehler');
    expect(pruefeZahl('1234567890123456', zahl).ok).toBe(false);
  });

  it('prüft Zahlen nach derselben Regel wie Texte', () => {
    expect(pruefeZahlwert(1500.5)).toEqual({ ok: true, wert: 1500.5 });
    expect(pruefeZahlwert(Number.NaN)).toEqual({ ok: false, fehler: BETRAG_FORMAT });
    expect(pruefeZahlwert(1e12)).toEqual({ ok: false, fehler: BETRAG_FORMAT });
    expect(pruefeZahlwert(1.234).ok).toBe(false);
    expect(pruefeZahlwert(-1, { min: 0 }).ok).toBe(false);
  });
});

describe('hoechstensNachkommastellen', () => {
  it.each([1051531.61, 1185229.86, 0.1, 0.07, 99999999.99, 999999999999.99, -12.5])(
    '%s hat höchstens zwei',
    (wert) => expect(hoechstensNachkommastellen(wert, 2)).toBe(true),
  );
  it.each([1051531.611, 0.001, 12.345, 999999999.001])('%s hat mehr als zwei', (wert) => {
    expect(hoechstensNachkommastellen(wert, 2)).toBe(false);
  });
});

describe('Eingabetexte', () => {
  it('sind wieder lesbar', () => {
    expect(alsEingabe(1500)).toBe('1500,00');
    expect(alsEingabe(null)).toBe('');
    expect(alsZahltext(1500)).toBe('1500');
    expect(alsZahltext(1500.5)).toBe('1500,5');
    expect(alsZahltext(1.2345, 4)).toBe('1,2345');
    expect(alsZahltext(Number.NaN)).toBe('');
    for (const wert of [0, 0.05, 1234567.89, -12.5]) {
      expect(leseZahl(alsEingabe(wert))).toBe(wert);
      expect(leseZahl(alsZahltext(wert))).toBe(wert);
    }
  });
});
