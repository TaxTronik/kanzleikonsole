// Fachkatalog: FIBU-USTVA-001
// Fachkatalog: FIBU-UNIT-001
//
// Vorbelegungen der Steuern-Seite (steuern/_components/vorgaben.ts): Jahr am
// Berliner Kalendertag, Zeitraum einer neuen Voranmeldung aus den Zeilen von
// `voranmeldungenLesen` (`ended` von fibu), Bezeichnungen aus der Anzeige des
// Vertrags. Tagesgrenze mit Uhr 31.12.2026 23:30 UTC (in Berlin 01.01.2027).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  abgabeBezeichnung,
  steuerjahr,
  vorgabeZeitraum,
  zeitraumOptionen,
} from '../steuern/_components/vorgaben';

const SILVESTER_ABEND = new Date('2026-12-31T23:30:00.000Z');

type Art = 'VAT_ADVANCE' | 'VAT_SPECIAL_PREPAYMENT';
const zeile = (returnType: Art, period: string, ended: boolean) => ({ returnType, period, ended });

describe('Jahr der Steuern-Seite', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SILVESTER_ABEND);
  });
  afterEach(() => vi.useRealTimers());

  it('ohne Angabe das Berliner Jahr, nicht das UTC-Jahr', () => {
    expect(new Date().getUTCFullYear()).toBe(2026);
    expect(steuerjahr(undefined, new Date())).toBe(2027);
    expect(steuerjahr(undefined, new Date('2026-12-31T22:30:00.000Z'))).toBe(2026);
  });

  it('übernimmt nur Jahre im Bereich des Vertrags (2000 bis 2100)', () => {
    expect(steuerjahr('2025', new Date())).toBe(2025);
    expect(steuerjahr(['2000', '2001'], new Date())).toBe(2000);
    expect(steuerjahr('2100', new Date())).toBe(2100);
    for (const falsch of ['1999', '2101', '2026.5', 'abc', '']) {
      expect(steuerjahr(falsch, new Date())).toBe(2027);
    }
  });
});

describe('Zeitraum einer neuen Voranmeldung', () => {
  it('letzter abgelaufener Zeitraum laut fibu', () => {
    const zeilen = [
      zeile('VAT_ADVANCE', '2026-10', true),
      zeile('VAT_ADVANCE', '2026-11', true),
      zeile('VAT_ADVANCE', '2026-12', false),
      zeile('VAT_SPECIAL_PREPAYMENT', '2026', true),
    ];
    expect(vorgabeZeitraum(zeilen)).toBe('VAT_ADVANCE:2026-11');
    // Unabhängig von der Reihenfolge der Zeilen.
    expect(vorgabeZeitraum([...zeilen].reverse())).toBe('VAT_ADVANCE:2026-11');
  });

  it('Tagesgrenze: am 31.12. um 23:30 UTC liefert fibu Dezember als abgelaufen (Berliner Tag)', () => {
    // fibu rechnet `ended` am Berliner Kalendertag; die Konsole übernimmt nur.
    const amAbend = [zeile('VAT_ADVANCE', '2026-11', true), zeile('VAT_ADVANCE', '2026-12', true)];
    expect(vorgabeZeitraum(amAbend)).toBe('VAT_ADVANCE:2026-12');
  });

  it('neues Jahr ohne abgelaufenen Zeitraum: der erste Zeitraum; ohne Zeilen nichts', () => {
    const januar = [zeile('VAT_ADVANCE', '2027-01', false), zeile('VAT_ADVANCE', '2027-02', false)];
    expect(vorgabeZeitraum(januar)).toBe('VAT_ADVANCE:2027-01');
    expect(vorgabeZeitraum([zeile('VAT_SPECIAL_PREPAYMENT', '2027', true)])).toBe(
      'VAT_SPECIAL_PREPAYMENT:2027',
    );
    expect(vorgabeZeitraum([])).toBe('');
  });

  it('Auswahl: Zeiträume des Jahres, danach die Sondervorauszahlung', () => {
    expect(
      zeitraumOptionen([
        zeile('VAT_SPECIAL_PREPAYMENT', '2026', true),
        zeile('VAT_ADVANCE', '2026-Q1', true),
      ]),
    ).toEqual([
      {
        value: 'VAT_ADVANCE:2026-Q1',
        label: '1. Quartal 2026',
        returnType: 'VAT_ADVANCE',
        period: '2026-Q1',
      },
      {
        value: 'VAT_SPECIAL_PREPAYMENT:2026',
        label: 'Sondervorauszahlung 2026',
        returnType: 'VAT_SPECIAL_PREPAYMENT',
        period: '2026',
      },
    ]);
  });

  it('Bezeichnungen aus der Anzeige des Vertrags', () => {
    expect(abgabeBezeichnung({ returnType: 'VAT_ADVANCE', period: '2026-03' })).toBe('März 2026');
    expect(abgabeBezeichnung({ returnType: 'VAT_ADVANCE', period: '2026-Q4' })).toBe(
      '4. Quartal 2026',
    );
    expect(abgabeBezeichnung({ returnType: 'VAT_SPECIAL_PREPAYMENT', period: '2027' })).toBe(
      'Sondervorauszahlung 2027',
    );
  });
});
