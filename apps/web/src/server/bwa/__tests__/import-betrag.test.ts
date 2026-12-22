// Fachkatalog: BWA-IMPORT-MAPPING-001
// Vollprüfung 2026-12-21 (M74, gleiche Ursache): Die Importe strichen alle Punkte.
// „1234.56“ wurde 123.456, „1,234.56“ wurde 1,23, beides ohne Hinweis.
import { describe, expect, it } from 'vitest';
import { parseAddisonBwaCompactCsv, parseAddisonBwaCsv } from '../addison-parser';
import { leseImportbetrag } from '../import-betrag';

describe('leseImportbetrag', () => {
  it.each<[string, number | null]>([
    ['175369,59', 175369.59],
    ['1.234.567,89', 1234567.89],
    ['-10.000,00', -10000],
    [' 1.500 ', 1500],
    ['999', 999],
    ['1234.56', 1234.56],
    // Bisher lesbare Schreibweisen bleiben lesbar.
    [',50', 0.5],
    ['-,5', -0.5],
    ['+12,5', 12.5],
    ['12,3456', 12.3456],
    // Nachgestelltes Minus: Buchhaltungsexporte schreiben Habenbeträge so.
    ['300,00-', -300],
    ['1.234,56-', -1234.56],
    [' 300,00 - ', -300],
    ['300,00 €-', -300],
    ['300,00- €', -300],
    [',50-', -0.5],
    ['1.500\u2212', -1500],
    ['0,00-', 0],
    ['', null],
    ['  ', null],
    ['-', null],
    ['n. v.', null],
  ])('„%s“ → %s', (text, wert) => {
    expect(leseImportbetrag(text)).toBe(wert);
  });

  it.each([
    '1,234.56',
    '1.23,4',
    '1.2.3',
    '12a',
    '1.000.000.000.000',
    '-300,00-',
    '+300,00-',
    '300,00--',
    '1,234.56-',
  ])('„%s“ bleibt unlesbar', (text) => expect(leseImportbetrag(text)).toBe('fehler'));
});

describe.each([
  [
    'Langform',
    (betraege: string[]) =>
      parseAddisonBwaCsv(
        ['Nummer;Bezeichnung;Zeitraum', ';;01.26-12.26']
          .concat(betraege.map((betrag, i) => `${1990 + i};Position ${i};${betrag}`))
          .join('\n'),
      ),
  ],
  [
    'Kompaktform',
    ([erloese, einnahmen, personal]: string[]) =>
      parseAddisonBwaCompactCsv(
        `;Summe Erlöse;Betriebseinnahmen;Summe Personalkosten;Summe der Kosten;Vorläufiges Ergebnis\nJahr 01.26-12.26;${erloese};${einnahmen};${personal};;`,
      ),
  ],
] as const)('Addison %s', (_form, lies) => {
  it('übernimmt nur lesbare Beträge und meldet die übrigen', () => {
    const { periods, warnings } = lies(['1234.56', '1,234.56', '1.500,00']);
    expect(periods[0]!.positions.map(({ amount }) => amount)).toEqual([1234.56, 1500]);
    expect(warnings).toEqual([
      expect.stringMatching(/^1 Betrag ist nicht lesbar .*„1,234\.56“ \(Position \d+, .+\)\.$/),
    ]);
  });

  it('liest ein nachgestelltes Minus als negativen Betrag', () => {
    const { periods, warnings } = lies(['1.500,00-']);
    expect(periods[0]!.positions.map(({ amount }) => amount)).toEqual([-1500]);
    expect(warnings).toEqual([]);
  });

  it('meldet leere Zellen nicht', () => {
    expect(lies(['100,00', '', ' ']).warnings).toEqual([]);
  });
});
