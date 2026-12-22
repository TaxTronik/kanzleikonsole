// Fachkatalog: BWA-PROJECTION-001
import { describe, expect, it } from 'vitest';
import {
  istVollesJahr,
  juengsteZuerst,
  unterjaehrigeBasis,
  vorjahresPeriode,
  type PeriodInput,
} from '../period';

/** `2026-01..2026-09` → Periode vom 1. Januar bis zum letzten Septembertag. */
function periode(spanne: string): PeriodInput {
  const [von, bis] = spanne.split('..').map((ym) => ym.split('-').map(Number));
  return {
    periodKey: spanne,
    periodType: 'YEAR',
    fromDate: new Date(Date.UTC(von![0]!, von![1]! - 1, 1)),
    toDate: new Date(Date.UTC(bis![0]!, bis![1]!, 0)),
    positions: [],
  };
}
const namen = (periods: PeriodInput[]) => periods.map((p) => p.periodKey);

describe('Reihenfolge und Vergleich von BWA-Perioden', () => {
  const erwartet = [
    '2026-01..2026-09',
    '2026-07..2026-09',
    '2026-09..2026-09',
    '2026-01..2026-06',
    '2025-01..2025-12',
    '2025-12..2025-12',
  ];

  it('stellt das jüngste Ende voran, bei gleichem Ende den längeren Zeitraum', () => {
    for (const eingang of [erwartet, [...erwartet].reverse(), [...erwartet].sort()]) {
      expect(namen(eingang.map(periode).sort(juengsteZuerst))).toEqual(erwartet);
    }
  });

  it('vergleicht nur mit einem gleich langen Zeitraum, der ein Jahr früher endet', () => {
    const vorjahr = [
      '2026-01..2026-06',
      '2025-01..2025-12',
      '2025-07..2025-09',
      '2025-01..2025-09',
      '2024-01..2024-09',
    ].map(periode);
    const zu = (spanne: string) => vorjahresPeriode(vorjahr, periode(spanne))?.periodKey ?? null;
    expect(zu('2026-01..2026-09')).toBe('2025-01..2025-09');
    expect(zu('2026-07..2026-09')).toBe('2025-07..2025-09');
    expect(zu('2026-01..2026-12')).toBe('2025-01..2025-12');
    expect(zu('2026-01..2026-08')).toBeNull();
    // Februar 2024 endet am 29., Februar 2025 am 28.
    expect(
      vorjahresPeriode([periode('2024-02..2024-02')], periode('2025-02..2025-02'))?.periodKey,
    ).toBe('2024-02..2024-02');
  });

  it('nimmt als Grundlage der Hochrechnung nur Zeiträume ganz im Zieljahr', () => {
    const periods = [
      '2026-01..2026-12',
      '2026-11..2027-02',
      '2026-07..2026-09',
      '2026-01..2026-06',
      '2026-01..2026-09',
    ].map(periode);
    expect(unterjaehrigeBasis(periods, 2026)?.periodKey).toBe('2026-01..2026-09');
    expect(unterjaehrigeBasis(periods, 2027)).toBeNull();
  });

  it.each([
    ['2025-01..2025-12', true],
    ['2024-07..2025-06', true],
    ['2026-01..2026-09', false],
    ['2025-01..2026-03', false],
  ])('%s ist ein volles Jahr: %s', (spanne, voll) =>
    expect(istVollesJahr(periode(spanne))).toBe(voll),
  );
});
