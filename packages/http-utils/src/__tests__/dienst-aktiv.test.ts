// Aktivierungsregel der angebundenen Dienste: Modul an UND bereitgestellt.
import { describe, expect, it } from 'vitest';
import { istDienstAktiv } from '../dienst-client';

describe('istDienstAktiv', () => {
  it('ist nur mit Modul an UND Konfiguration aktiv', () => {
    const config = {};
    expect(istDienstAktiv(true, config)).toBe(true);
    expect(istDienstAktiv(true, null)).toBe(false);
    expect(istDienstAktiv(false, config)).toBe(false);
    expect(istDienstAktiv(undefined as never, config)).toBe(false);
  });
});
