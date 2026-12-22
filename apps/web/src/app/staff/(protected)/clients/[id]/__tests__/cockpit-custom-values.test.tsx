// Vollprüfung 2026-12-21 (H10): eigene Mandantenfelder zeigen den gespeicherten Wert.
import { describe, expect, it, vi } from 'vitest';

// Die Kontakt-Actions der Cockpit-Karten laden next-auth; eine Session braucht der Test nicht.
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));

import { formatCustomValue } from '../cockpit-cards';

describe('formatCustomValue', () => {
  it.each([
    ['NUMBER', 1500, '1.500'],
    ['NUMBER', 0.123456, '0,123456'],
    ['MONEY', 1234.5, '1.234,50\u00a0€'],
  ])('%s %s erscheint als %s', (type, wert, text) => {
    expect(formatCustomValue(type, wert)).toBe(text);
  });

  it('nennt die Bezeichnung einer Auswahl, bei einer entfernten Option den Wert', () => {
    const optionen = [{ value: 'gross', label: 'Groß' }, 'mittel'];
    expect(
      ['gross', 'mittel', 'riesig'].map((wert) => formatCustomValue('SELECT', wert, optionen)),
    ).toEqual(['Groß', 'mittel', 'riesig']);
  });
});
