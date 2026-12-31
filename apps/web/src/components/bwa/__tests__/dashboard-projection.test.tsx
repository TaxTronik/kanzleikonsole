// Fachkatalog: BWA-PROJECTION-001
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAddisonBwaCsv } from '@/server/bwa/addison-parser';
import { BwaDashboard } from '../bwa-dashboard';

function renderDashboard(headers: string, amounts: string, now: string) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  const parsed = parseAddisonBwaCsv(
    ['BWA', `Zeile;Name;${headers}`, `1990;Umsatz;${amounts}`].join('\n'),
  );
  expect(parsed.warnings).toEqual([]);
  const periods = parsed.periods.map((period) => ({
    ...period,
    id: period.periodKey,
    source: 'ADDISON' as const,
    periodType: period.type,
  }));
  return renderToStaticMarkup(
    <BwaDashboard
      periods={periods}
      plans={[]}
      planCount={0}
      linkPrefix="/portal/bwa/plan"
      newPlanHref={null}
    />,
  );
}

afterEach(() => vi.useRealTimers());

it('verwendet die jüngste unterjährige Periode vollständig innerhalb des Zieljahres', () => {
  const html = renderDashboard(
    '01.26-06.26;11.26-02.27',
    '60.000,00;400.000,00',
    '2026-11-20T10:00:00Z',
  );
  expect(html).toContain('Lfd. Jahr 2026-01-2026-06 (6/12 Monate)');
  expect(html).toContain('120.000');
  expect(html).not.toContain('1.200.000');
});

it('zeigt ohne passende Periode keine Jahreshochrechnung aus einem jahresübergreifenden Import', () => {
  const html = renderDashboard('11.26-02.27', '400.000,00', '2026-11-20T10:00:00Z');
  expect(html).not.toContain('Jahres-Hochrechnung');
});

it.each([
  ['2026-12-31T22:59:59.999Z', 2026],
  ['2026-12-31T23:00:00.000Z', 2027],
] as const)('zeigt am Berliner Jahreswechsel für %s das Zieljahr %i', (now, year) => {
  const html = renderDashboard('12.26-12.26;01.27-01.27', '10.000,00;20.000,00', now);
  expect(html).toContain(`Jahres-Hochrechnung ${year}`);
  expect(html).toContain(`Lfd. Jahr ${year}-`);
});

// Vollprüfung 2026-12-21 (M24): Aktuell war die erste Zeile der Abfrage. Bei
// kumulierten Ständen mit gleichem Beginn entschied die Importreihenfolge.
describe('aktuelle Periode und Vorjahresvergleich', () => {
  const NOW = '2026-12-20T23:30:00Z';
  type Stand = [zeitraum: string, erloese: string, afa: string, ergebnis: string];

  function rendern(staende: Stand[]) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const parsed = parseAddisonBwaCsv(
      [
        'BWA',
        `Zeile;Name;${staende.map(([zeitraum]) => zeitraum).join(';')}`,
        `1990;Umsatz;${staende.map(([, erloese]) => erloese).join(';')}`,
        `3100;Abschreibungen;${staende.map(([, , afa]) => afa).join(';')}`,
        `3250;Vorläufiges Ergebnis;${staende.map(([, , , ergebnis]) => ergebnis).join(';')}`,
      ].join('\n'),
    );
    expect(parsed.warnings).toEqual([]);
    const html = renderToStaticMarkup(
      <BwaDashboard
        periods={parsed.periods.map((period) => ({
          ...period,
          id: period.periodKey,
          source: 'ADDISON' as const,
          periodType: period.type,
        }))}
        plans={[]}
        planCount={0}
        linkPrefix="/portal/bwa/plan"
        newPlanHref={null}
      />,
    );
    return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ') };
  }

  const HALBJAHR: Stand = ['01.26-06.26', '900.000,00', '10.000,00', '60.000,00'];
  const NEUN_MONATE: Stand = ['01.26-09.26', '900.000,00', '15.000,00', '-60.000,00'];

  // Von Hand: −60.000 + 15.000 = −45.000 €; −45.000 / 9 = −5.000 € je Monat;
  // Marge −60.000 / 900.000 = −6,67 %.
  it.each([
    ['Juni zuerst', [HALBJAHR, NEUN_MONATE]],
    ['September zuerst', [NEUN_MONATE, HALBJAHR]],
  ])('nimmt den jüngsten kumulierten Stand, %s', (_name, staende) => {
    const { text } = rendern(staende);
    expect(text).toContain('Basis: 2026-01-2026-09');
    expect(text).toContain('Operativer Cashflow (Näherung) -45.000 €');
    expect(text).toContain('Cashflow / Monat -5.000 €');
    expect(text).toContain('Marge -6,7 %');
    expect(text).toMatch(/2026-01-2026-09 900\.000 € — -60\.000 € -6,7 %/);
    expect(text).toContain('Negativer operativer Cashflow');
  });

  // Marge: Januar–Juni 2026 5 %, Januar–September 2026 10 %, Vorjahr 20 %.
  const MARGEN: Stand[] = [
    ['01.26-09.26', '100.000,00', '0,00', '10.000,00'],
    ['01.26-06.26', '100.000,00', '0,00', '5.000,00'],
  ];
  it('vergleicht mit demselben Zeitraum des Vorjahres statt mit dem Halbjahr davor', () => {
    const { html } = rendern([...MARGEN, ['01.25-09.25', '100.000,00', '0,00', '20.000,00']]);
    expect(html).toContain('lucide-trending-down');
    expect(html).not.toContain('lucide-trending-up');
  });
  it('zeigt ohne gleich langen Vorjahreszeitraum keine Entwicklung', () => {
    const { html } = rendern([...MARGEN, ['01.25-12.25', '100.000,00', '0,00', '20.000,00']]);
    expect(html).not.toMatch(/lucide-(trending|minus)/);
  });
});
