// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-BENEFICIAL-OWNERS-001
import { describe, expect, it } from 'vitest';
import { personNameSchema, storedSpelling } from '../person-name';

describe('Personennamen beim Speichern', () => {
  it.each([
    ['geschütztes Leerzeichen', 'Anna\u00a0Muster', 'Anna Muster'],
    ['zerlegter Umlaut', 'Anna Mu\u0308ller', 'Anna M\u00fcller'],
    ['mehrere Leerzeichen und Zeilentrenner', ' Anna  \u2028Muster ', 'Anna Muster'],
  ])('vereinheitlicht kopierte Namen (%s)', (_fall, eingabe, gespeichert) => {
    expect(personNameSchema(200).parse(eingabe)).toBe(gespeichert);
  });

  it('misst Länge und Pflicht am vereinheitlichten Namen', () => {
    expect(personNameSchema(11).safeParse('Anna   Muster  ').success).toBe(true);
    expect(personNameSchema(10).safeParse('Anna Muster').success).toBe(false);
    expect(personNameSchema(200).safeParse(' \u00a0 ').success).toBe(false);
  });

  it('behält die gespeicherte Schreibweise, solange der Name derselbe ist', () => {
    expect(storedSpelling('Anna  Muster', 'Anna Muster')).toBe('Anna  Muster');
    expect(storedSpelling('Anna  Muster', 'Anna Beispiel')).toBe('Anna Beispiel');
  });
});
