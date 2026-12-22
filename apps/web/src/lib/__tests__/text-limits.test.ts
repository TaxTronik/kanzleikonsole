import { describe, expect, it } from 'vitest';
import { errorWithFields } from '../field-error-text';
import { clipText } from '../text-limits';

describe('clipText', () => {
  it('lässt Text bis zur Höchstlänge unverändert', () => {
    expect(clipText('a'.repeat(200), 200)).toBe('a'.repeat(200));
    expect(clipText('  kurz ', 200)).toBe('  kurz ');
  });
  it('kürzt auf die Höchstlänge ohne Leerraum am Ende', () => {
    expect(clipText('a'.repeat(201), 200)).toBe('a'.repeat(200));
    expect(clipText('ab cd', 3)).toBe('ab');
  });
  it('zerteilt kein Zeichenpaar', () => {
    const paar = String.fromCodePoint(0x1f4c4);
    expect(clipText(`ab${paar}`, 3)).toBe('ab');
    expect(clipText(`ab${paar}`, 4)).toBe(`ab${paar}`);
  });
});

describe('errorWithFields', () => {
  const labels = { title: 'Bezeichnung', snippets: 'Sachverhalt' };
  it('nennt Feld und Grund, auch für Listeneinträge', () => {
    expect(
      errorWithFields(
        {
          error: 'Bitte prüfen Sie die markierten Angaben.',
          fieldErrors: { title: ['Höchstens 200 Zeichen.'], 'snippets.0': ['Pflichtfeld.'] },
        },
        labels,
      ),
    ).toBe('Bezeichnung: Höchstens 200 Zeichen. Sachverhalt: Pflichtfeld.');
  });
  it('behält die Meldung ohne zuordenbares Feld', () => {
    expect(errorWithFields({ error: 'Kein Zugriff.' }, labels)).toBe('Kein Zugriff.');
    expect(errorWithFields({ error: 'Prüfen.', fieldErrors: { x: ['Nein.'] } }, labels)).toBe(
      'Prüfen.',
    );
  });
});
