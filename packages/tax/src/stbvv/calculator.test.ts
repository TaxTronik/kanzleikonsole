// Fachkatalog: STBVV-CALCULATION-001, INV-VAT-TOTALS-001.
import { describe, it, expect } from 'vitest';
import data from './tables.json';
import { STBVV_CATALOG, STBVV_VERSION } from './catalog';
import {
  calculateStbvv,
  fullFeeCents,
  documentExpenseCents,
  type FeeLineInput,
  type FeeCalculationInput,
} from './calculator';
const line = (feeId: string, patch: Partial<FeeLineInput> = {}): FeeLineInput => ({
  id: feeId,
  feeId,
  matter: 'Auftrag 2026',
  rate: STBVV_CATALOG.find((d) => d.id === feeId)!.min,
  rawValue: 10000,
  quantity: 1,
  minutes: 16,
  weightedHectares: 40,
  manualAmount: 250,
  justification: 'Nach Aktenlage einzeln geprüft und begründet.',
  ...patch,
});
const calc = (lines: FeeLineInput[], patch: Partial<FeeCalculationInput> = {}) =>
  calculateStbvv({
    lawVersion: STBVV_VERSION,
    currentLawConfirmed: true,
    matterReviewConfirmed: true,
    lines,
    expenses: [],
    vatRate: 19,
    ...patch,
  });
describe('STBVV-CALCULATION-001: source tables and full fee inventory', () => {
  it('contains every active return item, including 11a and minimum tax; removed items absent', () => {
    for (const n of [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '10',
      '11',
      '11a',
      '12',
      '13',
      '14',
      '15',
      '16',
      '17',
      '18',
      '19',
      '20',
      '21',
      '22',
      '23',
      '25',
      '26',
    ])
      expect(STBVV_CATALOG.some((d) => d.id === `24-1-${n}`)).toBe(true);
    expect(
      STBVV_CATALOG.some((d) => ['24-1-9', '24-1-24', '35-1-1c', '35-1-8'].includes(d.id)),
    ).toBe(false);
    expect(new Set(STBVV_CATALOG.map((d) => d.id)).size).toBe(STBVV_CATALOG.length);
    for (let section = 21; section <= 40; section++)
      expect(STBVV_CATALOG.some((d) => d.id.split('-')[0] === String(section))).toBe(true);
    expect(STBVV_CATALOG.find((d) => d.id === '37-1-1')!.provision).toBe('§ 37 Nr. 1 StBVV');
    expect(STBVV_CATALOG.find((d) => d.id === '23-2-3')!.provision).toBe(
      '§ 23 Abs. 2 Satz 3 StBVV',
    );
    expect(STBVV_CATALOG.find((d) => d.id === '36-2-1zeit')!.provision).toBe(
      '§ 36 Abs. 2 Nr. 1 StBVV',
    );
  });
  it('honours all imported inclusive boundaries and independently checked annex endpoints', () => {
    expect(Object.fromEntries(Object.entries(data.tables).map(([k, v]) => [k, v.length]))).toEqual({
      A: 49,
      B: 61,
      C: 23,
      Da: 59,
      Db: 85,
    });
    for (const [table, rows] of Object.entries(data.tables))
      for (const [value, fee] of rows)
        expect(fullFeeCents(table as keyof typeof data.tables, value!)).toBe(
          Math.round(fee! * 100),
        );
    expect(fullFeeCents('A', 300)).toBe(3100);
    expect(fullFeeCents('A', 300.01)).toBe(5600);
    expect(fullFeeCents('B', 50000000)).toBe(692300);
    expect(fullFeeCents('B', 50000001)).toBe(719600);
  });
  it('adds graduated excess amounts without repricing the whole value', () => {
    expect(fullFeeCents('A', 600000.01)).toBe((3404 + 149) * 100);
    expect(fullFeeCents('A', 5000000)).toBe((3404 + 88 * 149) * 100);
    expect(fullFeeCents('A', 5000000.01)).toBe((3404 + 88 * 149 + 112) * 100);
    expect(fullFeeCents('B', 125000001)).toBe((6923 + 15 * 273 + 477) * 100);
    expect(fullFeeCents('B', 250000001)).toBe((6923 + 15 * 273 + 10 * 477 + 681) * 100);
    expect(fullFeeCents('C', 500001)).toBe(54800);
    expect(fullFeeCents('Db', 500001)).toBe(301300);
    expect(fullFeeCents('Da', 1000.5)).toBe(184385);
    expect(fullFeeCents('Da', 2001)).toBe(353453);
  });
  it('has an executable explicit calculation path for every catalogue entry', () => {
    for (const d of STBVV_CATALOG) {
      const lines = [line(d.id)];
      if (d.id === '36-2-1') lines.push(line('36-2-1zeit'));
      if (d.id === '36-2-1zeit') lines.push(line('36-2-1'));
      const result = calc(lines);
      expect(result.netCents).toBeGreaterThan(0);
      expect(result.lines[0]!.manual).toBe(d.kind === 'EXTERNAL');
    }
  });
  it('uses /20 not /10 and transforms the raw VAT basis before flooring', () => {
    expect(calc([line('24-1-11a', { rawValue: 0, rate: 1 })]).lines[0]!.netCents).toBe(4270);
    expect(calc([line('24-1-7', { rawValue: 100000 })]).lines[0]!.value).toBe(10000);
    expect(calc([line('24-1-10', { rawValue: 0, nonNaturalPerson: true })]).lines[0]!.value).toBe(
      25000,
    );
    expect(calc([line('24-1-4', { rawValue: 3000000 })]).lines[0]!.value).toBe(30000);
    expect(calc([line('24-1-4', { rawValue: -3000000 })]).lines[0]!.value).toBe(30000);
    expect(calc([line('24-1-3', { rawValue: -100000 })]).lines[0]!.value).toBe(16000);
    expect(calc([line('24-1-5', { rawValue: -100000 })]).lines[0]!.value).toBe(8000);
    expect(() => calc([line('24-1-1', { rawValue: -100000 })])).toThrow('ungültiger');
  });
  it('caps a first consumer consultation before credits and prohibits duplicate charging', () => {
    expect(
      calc([line('21-1', { rawValue: 1000000, rate: 10, consumerFirstConsultation: true })])
        .netCents,
    ).toBe(19000);
    expect(() => calc([line('21-1', { quantity: 2, consumerFirstConsultation: true })])).toThrow(
      'einmal',
    );
    expect(() => calc([line('23-1-2'), line('23-1-5')])).toThrow('höchstem');
    expect(() => calc([line('24-1-7'), line('33-1')])).toThrow('abgegolten');
    expect(() => calc([line('24-1-15'), line('34-2')])).toThrow('abgegolten');
    expect(() => calc([line('23-2-3', { quantity: 3 })])).toThrow('nur eine');
  });
  it('charges commenced quarters and applies minimum tax report credit only to its group', () => {
    expect(calc([line('28', { minutes: 15, rate: 16.5 })]).netCents).toBe(1650);
    expect(calc([line('28', { minutes: 16, rate: 16.5 })]).netCents).toBe(3300);
    const result = calc([
      line('24-1-4', { rawValue: 0, rate: 8 }),
      line('24-5-5', { minutes: 999, rate: 41 }),
    ]);
    expect(result.lines[0]!.creditCents).toBe(28200);
    expect(result.lines[0]!.netCents).toBe(28200);
    expect(
      calc([line('24-1-4'), line('24-5-5', { matter: 'Andere Gruppe' })]).lines[0]!.creditCents,
    ).toBe(0);
  });
  it('credits a consultation once and never yields a negative target', () => {
    const result = calc([line('21-1', { rate: 10 }), line('24-1-1', { creditFromLineId: '21-1' })]);
    expect(result.lines[1]!.netCents).toBe(0);
    expect(() =>
      calc([
        line('21-1'),
        line('24-1-1', { creditFromLineId: '21-1' }),
        line('24-1-2', { creditFromLineId: '21-1' }),
      ]),
    ).toThrow('einmalige');
  });
  it('adds D a and D b and halves the closing excess before the lookup', () => {
    const result = calc([line('39-3-2', { rawValue: 200000, weightedHectares: 40, rate: 10 })]);
    expect(result.lines[0]!.value).toBe(150000);
    expect(result.netCents).toBe((369 + 1146) * 100);
    expect(calc([line('39-4-1', { weightedHectares: 40, rate: 6 })]).netCents).toBe(22140);
  });
  it('VV7000 pages and expense boundaries; INV-VAT-TOTALS-001 group rounding', () => {
    expect(documentExpenseCents(51, 51)).toBe(7545);
    const expenses: FeeCalculationInput['expenses'] = [
      {
        id: 'post',
        matter: 'Auftrag 2026',
        kind: 'POST_PERCENT',
        justification: 'Postleistung im Auftrag erbracht.',
      },
      {
        id: 'trip',
        matter: 'Auftrag 2026',
        kind: 'TRAVEL_KM',
        km: 10,
        justification: 'Geschäftsreise außerhalb der Gemeinde.',
      },
      {
        id: 'absence',
        matter: 'Auftrag 2026',
        kind: 'ABSENCE',
        hours: 4.01,
        foreignUplift: true,
        justification: 'Auslandstermin mit dokumentierter Dauer.',
      },
    ];
    const result = calc([line('24-1-1', { rate: 6 })], { expenses });
    expect(result.expenses.map((e) => e.netCents)).toEqual([2000, 420, 7500]);
    expect(result.vatCents).toBe(Math.round(result.netCents * 0.19));
    expect(() =>
      calc([line('24-1-1')], {
        expenses: [expenses[0]!, { ...expenses[0]!, id: 'post2', kind: 'POST_ACTUAL', amount: 20 }],
      }),
    ).toThrow('nicht kombinieren');
  });
  it('ordnet Auslagen und Gebühren unabhängig von mehrfachen Leerzeichen zu', () => {
    const post = (matter: string, id = 'post') => ({
      id,
      matter,
      kind: 'POST_PERCENT' as const,
      justification: 'Postleistung im Auftrag erbracht.',
    });
    const gebuehr = line('24-1-1', { rate: 6 });
    const soll = calc([gebuehr], { expenses: [post('Auftrag 2026')] });
    for (const [position, auslage] of [
      ['Auftrag  2026', 'Auftrag 2026'],
      ['Auftrag 2026', 'Auftrag  2026'],
      [' Auftrag\t2026 ', 'Auftrag 2026 '],
    ] as const)
      expect(calc([{ ...gebuehr, matter: position }], { expenses: [post(auslage)] })).toEqual(soll);

    // Beide Schreibweisen sind eine Angelegenheit: für § 12, die Abgeltung und die
    // Postpauschale, die aus der Summe beider Gebühren entsteht und einmal anfällt.
    const zweite = line('13', { matter: 'Auftrag  2026', minutes: 15 });
    const kleine = line('24-1-15', { rawValue: 0, rate: 1 });
    const beide = calc([kleine, zweite], { expenses: [post('Auftrag 2026')] });
    expect(beide.expenses[0]!.netCents).toBe(
      Math.round((beide.lines[0]!.netCents + beide.lines[1]!.netCents) * 0.2),
    );
    expect(() => calc([gebuehr, { ...gebuehr, id: 'b', matter: 'Auftrag  2026' }])).toThrow('§ 12');
    expect(() => calc([line('24-1-7'), line('33-1', { matter: 'Auftrag  2026' })])).toThrow(
      'abgegolten',
    );
    expect(() =>
      calc([gebuehr], { expenses: [post('Auftrag 2026'), post('Auftrag  2026', 'post2')] }),
    ).toThrow('nur einmal');
    expect(() => calc([gebuehr], { expenses: [post('Auftrag 2027')] })).toThrow(
      'vorhandene Angelegenheit',
    );
    expect(() => calc([line('24-1-1', { matter: '  ' })])).toThrow('Zeitraum fehlt');
  });
  it('berechnet die elektronische Überlassung nach VV 7000 Nr. 2 je dokumentiertem Arbeitsgang', () => {
    const fee = line('24-1-1');
    const first = {
      id: 'vormittag',
      kind: 'ELECTRONIC_DOCUMENTS' as const,
      matter: fee.matter,
      files: 4,
      justification: 'Vier Dateien am Vormittag bereitgestellt.',
    };
    const second = {
      ...first,
      id: 'nachmittag',
      files: 2,
      justification: 'Zwei weitere Dateien am Nachmittag bereitgestellt.',
    };
    const result = calc([fee], { expenses: [first, second] });
    expect(result.expenses.map((expense) => expense.netCents)).toEqual([500, 300]);
    expect(calc([fee], { expenses: [{ ...first, files: 6 }] }).expenses[0]!.netCents).toBe(500);
    expect(
      calc([fee], { expenses: [{ ...first, scanEquivalentCents: 520 }] }).expenses[0]!.netCents,
    ).toBe(520);
    expect(() => calc([fee], { expenses: [{ ...first, scanEquivalentCents: 520.5 }] })).toThrow(
      'ganzen Cent',
    );
  });
  // Schlussprüfung 2026-12-22: Als Gleitkommazahl liegen halbe Cent oft knapp unter der Hälfte.
  it('rundet einen halben Cent bei Wertgebühr und Fahrtkosten auf', () => {
    // 605,00 € × 4,1/20 = 124,025 €
    const fee = calc([line('24-1-15', { rawValue: 50000, rate: 4.1 })]).lines[0]!;
    expect([fee.baseFeeCents, fee.netCents]).toEqual([60500, 12403]);
    // 10,75 km × 0,42 € = 4,515 €; knapp darunter bleibt es beim Abrunden.
    const fahrt = (km: number) =>
      calc([line('24-1-1')], {
        expenses: [
          {
            id: 'fahrt',
            matter: 'Auftrag 2026',
            kind: 'TRAVEL_KM',
            km,
            justification: 'Geschäftsreise außerhalb der Gemeinde.',
          },
        ],
      }).expenses[0]!.netCents;
    expect([fahrt(10.75), fahrt(10.74), fahrt(110.75)]).toEqual([452, 451, 4652]);
  });
  it('rechnet Wertgebühren wie die exakte Ganzzahlrechnung', () => {
    const halbAufwaerts = (zaehler: bigint, nenner: bigint) =>
      Number((2n * zaehler + nenner) / (2n * nenner));
    const abweichend: string[] = [];
    for (const d of STBVV_CATALOG.filter((c) => c.kind === 'VALUE' && 'ABC'.includes(c.table!)))
      for (const rawValue of [500, 12500, 50000, 260000, 2500000])
        for (let zehntel = Math.ceil(d.min * 10); zehntel <= d.max * 10; zehntel++) {
          const lines = [line(d.id, { rawValue, rate: zehntel / 10 })];
          if (d.id === '36-2-1') lines.push(line('36-2-1zeit'));
          const l = calc(lines).lines[0]!;
          const exakt = halbAufwaerts(
            BigInt(l.baseFeeCents!) * BigInt(zehntel),
            10n * BigInt(d.denominator),
          );
          if (l.beforeCreditCents !== exakt) abweichend.push(`${d.id} ${rawValue} ${zehntel}`);
        }
    expect(abweichend).toEqual([]);
  });
  it('führt den Gegenstandswert ohne Rechenrest der Gleitkommazahl', () => {
    const fee = calc([line('24-1-7', { rawValue: 1234567 })]).lines[0]!;
    expect(fee.value).toBe(123456.7);
    expect(fee.trace[0]).toContain('Gegenstandswert 123456.7.');
  });
  it('rejects unreviewed law selection, unsupported rates and non-finite money', () => {
    expect(() => calc([line('24-1-1')], { currentLawConfirmed: false })).toThrow('Rechtsstand');
    expect(() => calc([line('24-1-1')], { lawVersion: '2020' })).toThrow('Rechtsstand');
    expect(() => calc([line('24-1-1', { rate: 9 })])).toThrow('Rahmen');
    expect(() => calc([line('24-1-1', { rawValue: NaN })])).toThrow('ungültiger');
    expect(() => calc([line('24-1-1')], { vatRate: 0 })).toThrow('Befreiungsgrund');
  });
});
