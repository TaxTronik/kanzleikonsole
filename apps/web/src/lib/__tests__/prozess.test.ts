import { afterEach, describe, expect, it, vi } from 'vitest';
import { bedient, FremderProzessError, prozessrolle, requireProzess } from '../prozess';

afterEach(() => vi.unstubAllEnvs());

function umgebung(nodeEnv: string, prozess: string | undefined) {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('TAXTRONIK_PROZESS', prozess);
}

describe('prozessrolle', () => {
  it.each(['production', 'development', 'test'])('nimmt in %s beide Prozesse an', (nodeEnv) => {
    for (const prozess of ['kanzlei', 'portal']) {
      umgebung(nodeEnv, prozess);
      expect(prozessrolle()).toBe(prozess);
    }
  });

  it.each([undefined, '', 'alle'])('bedient außerhalb der Produktion mit %s alles', (prozess) => {
    umgebung('development', prozess);
    expect(prozessrolle()).toBe('alle');
    expect(bedient('kanzlei') && bedient('portal')).toBe(true);
  });

  it.each([undefined, '', 'alle', 'Kanzlei', 'worker'])(
    'bricht in Produktion mit %s ab, statt alles zu bedienen',
    (prozess) => {
      umgebung('production', prozess);
      expect(() => prozessrolle()).toThrow(/TAXTRONIK_PROZESS/u);
      expect(() => bedient('kanzlei')).toThrow(/TAXTRONIK_PROZESS/u);
    },
  );

  it('weist einen unbekannten Wert auch in der Entwicklung ab', () => {
    umgebung('development', 'portl');
    expect(() => prozessrolle()).toThrow(/TAXTRONIK_PROZESS/u);
  });
});

describe('requireProzess', () => {
  it('lässt nur den eigenen Prozess durch', () => {
    umgebung('production', 'portal');
    expect(() => requireProzess('portal')).not.toThrow();
    expect(() => requireProzess('kanzlei')).toThrow(FremderProzessError);
  });
});
