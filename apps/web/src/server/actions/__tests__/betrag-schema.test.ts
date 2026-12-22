// Vollprüfung 2026-12-21 (H10): Server-Actions lesen Beträge wie das Eingabefeld.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BETRAG_FORMAT } from '@/lib/betrag';
import { betragOptional, betragPflicht } from '../betrag-schema';
import { parseActionInput } from '../form-data';

const meldung = (schema: z.ZodType, eingabe: unknown) => {
  const r = parseActionInput(z.object({ betrag: schema }), { betrag: eingabe });
  return r.ok ? null : r.fieldErrors;
};

describe('betragPflicht', () => {
  it('liest Text in deutscher Schreibweise und prüft Zahlen nach derselben Regel', () => {
    const schema = betragPflicht({ min: 0, max: 10_000 });
    expect(schema.parse('1.500')).toBe(1500);
    expect(schema.parse('2.500,00')).toBe(2500);
    expect(schema.parse(12.5)).toBe(12.5);
    expect(meldung(schema, '1,234.56')).toEqual({ betrag: [BETRAG_FORMAT] });
    expect(meldung(schema, 10_000.01)).toEqual({ betrag: ['Höchstens 10.000.'] });
    expect(meldung(schema, 1.234)).toEqual({
      betrag: ['Bitte höchstens zwei Nachkommastellen angeben.'],
    });
  });

  it.each([undefined, null, '', '  '])('leer (%s) ist ein Pflichtfehler', (eingabe) => {
    expect(meldung(betragPflicht(), eingabe)).toEqual({ betrag: ['Pflichtfeld.'] });
    expect(meldung(betragPflicht({ bezeichnung: 'Menge' }), eingabe)).toEqual({
      betrag: ['Menge: Pflichtfeld.'],
    });
  });

  it('weist fremde Typen und NaN mit der Formatmeldung ab', () => {
    for (const eingabe of [true, {}, Number.NaN]) {
      expect(meldung(betragPflicht(), eingabe)).toEqual({ betrag: [BETRAG_FORMAT] });
    }
    expect(meldung(betragPflicht(), '1'.repeat(200))).toEqual({
      betrag: ['Höchstens 100 Zeichen.'],
    });
  });
});

describe('betragOptional', () => {
  it('leer → null, unlesbar → Feldfehler statt null', () => {
    expect(betragOptional().parse('')).toBeNull();
    expect(betragOptional().parse(null)).toBeNull();
    expect(betragOptional().parse(undefined)).toBeNull();
    expect(betragOptional().parse('-1.500,00')).toBe(-1500);
    expect(meldung(betragOptional(), 'viel')).toEqual({ betrag: [BETRAG_FORMAT] });
  });
});
