// Fachkatalog: FIBU-AKTEUR-001, TCMS-AKTEUR-001
import { describe, expect, it } from 'vitest';
import { gleicheMenge, istUuid, kuerzen, sitzungAbgelaufen } from '../akteur';

const JETZT = new Date('2026-12-30T12:00:00Z');

describe('Prüfschritte der Akteursbestätigung', () => {
  it.each([
    ['2026-12-30T12:00:01Z', false],
    ['2026-12-30T12:00:00Z', true],
    ['2026-12-30T11:59:59Z', true],
    ['kein Datum', true],
    [undefined, true],
  ])('Sitzungsende %s: abgelaufen %s', (ende, abgelaufen) => {
    expect(sitzungAbgelaufen(ende, JETZT)).toBe(abgelaufen);
  });

  it('nimmt nur UUIDs mit gültiger Version und Variante', () => {
    expect(istUuid('0f0e0d0c-0b0a-4909-8807-060504030201')).toBe(true);
    expect(istUuid('0f0e0d0c-0b0a-0909-8807-060504030201')).toBe(false);
    expect(istUuid('0f0e0d0c-0b0a-4909-0807-060504030201')).toBe(false);
    expect(istUuid(null)).toBe(false);
  });

  it('vergleicht Mengen ohne Reihenfolge und Wiederholung', () => {
    expect(gleicheMenge(['ADMIN', 'PARTNER'], ['PARTNER', 'ADMIN', 'ADMIN'])).toBe(true);
    expect(gleicheMenge(['ADMIN'], ['ADMIN', 'PARTNER'])).toBe(false);
    expect(gleicheMenge(['ADMIN'], ['PARTNER'])).toBe(false);
  });

  it('trennt beim Kürzen kein Ersatzpaar', () => {
    const smiley = String.fromCodePoint(0x1f600);
    expect(kuerzen(`ab${smiley}cd`, 3)).toBe('ab');
    expect(kuerzen(`ab${smiley}cd`, 4)).toBe(`ab${smiley}`);
    expect(kuerzen('ab', 2)).toBe('ab');
  });
});
