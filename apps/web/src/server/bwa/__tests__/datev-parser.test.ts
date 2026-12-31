// Fachkatalog: BWA-IMPORT-MAPPING-001
// =============================================================================
// Tests fuer den DATEV-BWA-Import.
//
// Die Fixture bildet den Aufbau eines echten Vorjahresvergleichs nach: Kanzlei-
// Header ueber der Tabelle, Monats- und Jahresspalten, Sub-Konto-Zeilen, die
// nicht importiert werden duerfen, sowie Betraege als Formel und als Text.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { leseTabelle } from '@taxtronik/lesedienst';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { deuteDatevBwa } from '../datev-parser';

mitLesedienst();

/** Derselbe Weg wie im Import: Der Lesedienst liest die Datei, der Parser deutet ihre Zeilen. */
const parseDatevBwaXlsx = async (datei: Uint8Array) => deuteDatevBwa(await leseTabelle(datei));

interface Row {
  cells: (string | number | null)[];
  index: number;
}

/** `numberFormat`: Zahlenformat aller Zahlenzellen (SpreadsheetML-Code, XML-maskiert). */
function buildBwaXlsx(rows: Row[], numberFormat?: string): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();

  const body = rows
    .map(({ cells, index }) => {
      const encoded = cells
        .map((value, column) => {
          if (value === null) return '';
          const ref = `${columnName(column)}${index}`;
          if (typeof value === 'number') {
            return `<c r="${ref}"${numberFormat ? ' s="0"' : ''}><v>${value}</v></c>`;
          }
          let si = sharedIndex.get(value);
          if (si === undefined) {
            si = shared.length;
            sharedIndex.set(value, si);
            shared.push(value);
          }
          return `<c r="${ref}" t="s"><v>${si}</v></c>`;
        })
        .join('');
      return `<row r="${index}">${encoded}</row>`;
    })
    .join('');

  return zipSync({
    ...(numberFormat && {
      'xl/styles.xml': strToU8(
        `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="${numberFormat}"/></numFmts><cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>`,
      ),
    }),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BWA" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${shared.map((s) => `<si><t>${s.replace(/&(?!#)/g, '&amp;')}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${body}</sheetData></worksheet>`),
  });
}

function columnName(index: number): string {
  let name = '';
  let n = index;
  do {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return name;
}

const FIXTURE: Row[] = [
  { index: 1, cells: ['Musterkanzlei GmbH — BWA Vorjahresvergleich'] },
  {
    index: 2,
    cells: [
      'Zeile',
      'Konto',
      'Bezeichnung',
      'Dez/2025',
      'Dez/2024',
      'Veränderung',
      'in %',
      'Jan/2025 - Dez/2025',
      'Jan/2024 - Dez/2024',
    ],
  },
  { index: 3, cells: ['1020', null, 'Umsatzerlöse', 15000, 12000, 3000, 25, 180000, 150000] },
  // Sub-Konto-Detail: Spalte A leer -> darf nicht importiert werden.
  { index: 4, cells: [null, '8400', 'Erlöse 19% USt', 15000, 12000, 3000, 25, 180000, 150000] },
  { index: 5, cells: [] },
  {
    index: 6,
    cells: ['1051', null, 'Mat./Wareneinkauf', -4000, -3500, -500, 14.3, -48000, -42000],
  },
  // Betrag als deutscher Zahlentext, wie ihn manche Exporte liefern.
  {
    index: 7,
    cells: ['1380', null, 'Personalkosten', '-2.500,50', -2400, -100.5, 4.2, -30006, -28800],
  },
];

describe('DATEV-BWA', () => {
  it('importiert nur Hauptpositionen und erkennt Monats- und Jahresspalten', async () => {
    const result = await parseDatevBwaXlsx(buildBwaXlsx(FIXTURE));

    expect(result.warnings).toEqual([]);
    expect(result.periods.map((p) => p.periodKey)).toEqual(['2025-12', '2024-12', '2025', '2024']);

    const dez2025 = result.periods[0]!;
    expect(dez2025.type).toBe('MONTH');
    expect(dez2025.fromDate.toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(dez2025.toDate.toISOString()).toBe('2025-12-31T00:00:00.000Z');
    expect(dez2025.positions).toEqual([
      { number: 1020, label: 'Umsatzerlöse', amount: 15000, sharePct: null },
      { number: 1051, label: 'Mat./Wareneinkauf', amount: -4000, sharePct: null },
      { number: 1380, label: 'Personalkosten', amount: -2500.5, sharePct: null },
    ]);

    const jahr2025 = result.periods[2]!;
    expect(jahr2025.type).toBe('YEAR');
    expect(jahr2025.label).toBe('Jahr 2025');
    expect(jahr2025.positions.map((p) => p.amount)).toEqual([180000, -48000, -30006]);
  });

  it('erkennt den Maerz in beiden deutschen Schreibweisen', async () => {
    for (const maerz of ['Mär', 'Mrz']) {
      const result = await parseDatevBwaXlsx(
        buildBwaXlsx([
          { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', `Jan/2025 - ${maerz}/2025`] },
          { index: 2, cells: ['1020', null, 'Umsatzerlöse', 42000] },
        ]),
      );
      expect(result.periods.map((p) => p.periodKey)).toEqual(['2025-01-2025-03']);
      expect(result.periods[0]!.toDate.toISOString()).toBe('2025-03-31T00:00:00.000Z');
    }
  });

  it('meldet eine fehlende Header-Zeile statt leerer Perioden', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([{ index: 1, cells: ['Irgendein anderer Export'] }]),
    );
    expect(result.periods).toEqual([]);
    expect(result.warnings).toEqual(['Header-Zeile (Spalte A = "Zeile") nicht gefunden.']);
  });

  it('meldet fehlende Datumsspalten', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([
        { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Summe', 'Anteil'] },
        { index: 2, cells: ['1020', null, 'Umsatzerlöse', 1, 2] },
      ]),
    );
    expect(result.warnings).toEqual(['Keine Datums-Spalten im Header erkannt.']);
  });

  it('verwirft rueckwaerts laufende Bereiche und behaelt gueltige Nachbarspalten', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([
        {
          index: 1,
          cells: [
            'Zeile',
            'Konto',
            'Bezeichnung',
            'Jun/2026 - Mai/2026',
            'Dez/2026 - Jan/2026',
            'Feb/2024',
          ],
        },
        { index: 2, cells: ['1020', null, 'Umsatzerlöse', 100, 200, 300] },
      ]),
    );
    expect(result.periods).toHaveLength(1);
    expect(result.periods[0]).toMatchObject({
      periodKey: '2024-02',
      fromDate: new Date('2024-02-01T00:00:00Z'),
      toDate: new Date('2024-02-29T00:00:00Z'),
      positions: [{ number: 1020, amount: 300 }],
    });
  });

  it('liefert Bezeichnungen ohne Zeichen, die PostgreSQL nicht speichert', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([
        { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Jan/2026'] },
        { index: 2, cells: ['1020', null, 'Umsatz\0erlöse&#0;', 100] },
      ]),
    );
    expect(result.periods[0]!.positions).toEqual([
      { number: 1020, label: 'Umsatzerlöse�', amount: 100, sharePct: null },
    ]);
  });

  it('laesst leere Textbetraege unbekannt und bewahrt echte Nullwerte', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([
        { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Jan/2026'] },
        { index: 2, cells: ['1020', null, 'Umsatzerlöse', '   '] },
        { index: 3, cells: ['1060', null, 'Material', 0] },
        { index: 4, cells: ['1280', null, 'Kostenarten', '0,00'] },
      ]),
    );
    expect(result.periods[0]!.positions).toEqual([
      { number: 1060, label: 'Material', amount: 0, sharePct: null },
      { number: 1280, label: 'Kostenarten', amount: 0, sharePct: null },
    ]);
  });

  // Der Leser hielt „_D“ und „_M“ (Leerraum) für Tag und Monat: Jeder Betrag im
  // Buchhaltungsformat wurde zum Datum und fehlte im Import.
  it('liest Beträge im deutschen Buchhaltungsformat', async () => {
    const format =
      '_-* #,##0.00\\ _D_M_-;\\-* #,##0.00\\ _D_M_-;_-* &quot;-&quot;??\\ _D_M_-;_-@_-';
    expect(await parseDatevBwaXlsx(buildBwaXlsx(FIXTURE, format))).toEqual(
      await parseDatevBwaXlsx(buildBwaXlsx(FIXTURE)),
    );
  });

  // Vollprüfung 2026-12-21 (M74, gleiche Ursache): alle Punkte wurden gestrichen.
  it('verfälscht Textbeträge nicht und meldet unlesbare', async () => {
    const result = await parseDatevBwaXlsx(
      buildBwaXlsx([
        { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Jan/2026'] },
        { index: 2, cells: ['1020', null, 'Umsatzerlöse', '1234.56'] },
        { index: 3, cells: ['1060', null, 'Material', '1,234.56'] },
        { index: 4, cells: ['1280', null, 'Kostenarten', '1.234,56'] },
        { index: 5, cells: ['1300', null, 'Betriebsergebnis', '12,345.00'] },
      ]),
    );
    expect(result.periods[0]!.positions.map(({ number, amount }) => [number, amount])).toEqual([
      [1020, 1234.56],
      [1280, 1234.56],
    ]);
    expect(result.warnings).toEqual([
      '2 Beträge sind nicht lesbar und fehlen im Import, z. B. „1,234.56“ (Position 1060, 01/2026).',
    ]);
  });
});

describe('Zeilen aus dem Lesedienst', () => {
  it('behalten Werte und Typen', async () => {
    // Zahlen als Datumszellen: Die Bezeichnung wird zum ISO-Text, Beträge entfallen.
    const datum = await parseDatevBwaXlsx(
      buildBwaXlsx(
        [FIXTURE[1]!, { index: 9, cells: ['1300', null, 45_992.25, '10,00', 20] }],
        'yyyy\\-mm\\-dd',
      ),
    );
    expect(datum.periods.map(({ periodKey, positions }) => [periodKey, positions])).toEqual([
      [
        '2025-12',
        [{ number: 1300, label: '2025-12-01T06:00:00.000Z', amount: 10, sharePct: null }],
      ],
    ]);

    const zahlen = await parseDatevBwaXlsx(
      buildBwaXlsx([
        { index: 1, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Mrz/2024', 'Feb/2023 - Jan/2024'] },
        { index: 2, cells: ['1020', null, 'Erlöse “Bäckerei” 😀 e\u0301', 0.1 + 0.2, -1e-7] },
        { index: 3, cells: [1060, null, 45_992.25, 9_007_199_254_740_991, '-0,00'] },
      ]),
    );
    expect(zahlen.periods.map(({ positions }) => positions)).toEqual([
      [
        { number: 1020, label: 'Erlöse “Bäckerei” 😀 e\u0301', amount: 0.1 + 0.2, sharePct: null },
        { number: 1060, label: '45992.25', amount: 9_007_199_254_740_991, sharePct: null },
      ],
      [
        { number: 1020, label: 'Erlöse “Bäckerei” 😀 e\u0301', amount: -1e-7, sharePct: null },
        { number: 1060, label: '45992.25', amount: 0, sharePct: null },
      ],
    ]);
  });

  it('gelten nur in den ersten zehn Zeilen des Blatts als Kopf der Tabelle', async () => {
    const mitKopfIn = (index: number) =>
      parseDatevBwaXlsx(
        buildBwaXlsx([
          { index, cells: ['Zeile', 'Konto', 'Bezeichnung', 'Jan/2026'] },
          { index: index + 1, cells: ['1020', null, 'Umsatzerlöse', 100] },
        ]),
      );
    expect((await mitKopfIn(10)).periods).toHaveLength(1);
    expect(await mitKopfIn(11)).toEqual({
      periods: [],
      warnings: ['Header-Zeile (Spalte A = "Zeile") nicht gefunden.'],
    });
  });

  it('fehlen, wenn die Mappe kein Blatt hat', () => {
    expect(deuteDatevBwa(null)).toEqual({
      periods: [],
      warnings: ['Keine Arbeitsblätter im XLSX gefunden.'],
    });
  });
});
