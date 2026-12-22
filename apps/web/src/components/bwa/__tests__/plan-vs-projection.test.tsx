// @vitest-environment jsdom
// Fachkatalog: BWA-PROJECTION-001
//
// Vollprüfung 2026-12-21 (N15): Vorausgewählt war die finale Planung des
// Folgejahres. Die Karte zeigte dann −22,2 % allein wegen der verschiedenen Jahre.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PlanForCompare } from '../plan-comparison';
import { PlanVsProjection } from '../plan-vs-projection';

const plan = (year: number, status: 'FINAL' | 'DRAFT', erloese: number): PlanForCompare => ({
  id: `${year}-${status}`,
  name: `Planung ${year}`,
  year,
  status,
  updatedAt: new Date('2026-12-01'),
  lines: [{ axis: 'REVENUE', amount: erloese }],
});
const FINAL_2027 = plan(2027, 'FINAL', 1_200_000);
const FINAL_2026 = plan(2026, 'FINAL', 930_000);
const ENTWURF_2026 = plan(2026, 'DRAFT', 900_000);

function zeige(plans: PlanForCompare[]) {
  render(
    <PlanVsProjection
      plans={plans}
      projection={{
        year: 2026,
        // Von Hand: 700.000 € in neun Monaten × 12 / 9 = 933.333,33 €.
        revenue: 933_333.33,
        costs: null,
        personnelCost: null,
        resultBeforeTax: null,
        taxes: null,
        resultAfterTax: null,
      }}
      projectionLabel="Lfd. Jahr 2026-01-2026-09 (9/12 Monate)"
    />,
  );
}
const auswahl = () => screen.getByLabelText<HTMLSelectElement>('Planung');
const erloese = () =>
  [...screen.getByRole('row', { name: /^Erlöse/ }).querySelectorAll('td')].map((td) =>
    td.textContent!.replace(/\s/g, ' '),
  );
const jahreshinweis = () => screen.queryByText(/verschiedene Jahre/)?.textContent;

describe('Plan vs. Hochrechnung: Vorauswahl nach dem Jahr der Hochrechnung', () => {
  it('wählt die finale Planung des Hochrechnungsjahres vor der des Folgejahres', () => {
    zeige([FINAL_2027, ENTWURF_2026, FINAL_2026]);
    expect(auswahl().value).toBe(FINAL_2026.id);
    // Von Hand: 933.333 − 930.000 = +3.333 €, 3.333,33 / 930.000 = 0,36 %.
    expect(erloese()).toEqual(['930.000 €', '933.333 €', '+3.333 €', '+0,4 %']);
    expect(jahreshinweis()).toBeUndefined();
  });

  it('nimmt einen Entwurf des Hochrechnungsjahres vor einer finalen Planung eines anderen Jahres', () => {
    zeige([FINAL_2027, ENTWURF_2026]);
    expect(auswahl().value).toBe(ENTWURF_2026.id);
  });

  it('weist ohne Planung für das Hochrechnungsjahr auf die verschiedenen Jahre hin', () => {
    zeige([plan(2028, 'DRAFT', 1), FINAL_2027]);
    expect(auswahl().value).toBe(FINAL_2027.id);
    expect(jahreshinweis()).toBe(
      'Die Planung gilt für 2027, die Hochrechnung für 2026. Die Abweichungen vergleichen verschiedene Jahre.',
    );
  });

  it('zeigt den Hinweis auch nach eigener Auswahl', () => {
    zeige([FINAL_2027, FINAL_2026]);
    fireEvent.change(auswahl(), { target: { value: FINAL_2027.id } });
    expect(jahreshinweis()).toContain('gilt für 2027');
    fireEvent.change(auswahl(), { target: { value: FINAL_2026.id } });
    expect(jahreshinweis()).toBeUndefined();
  });
});
