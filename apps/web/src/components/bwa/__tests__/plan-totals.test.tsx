// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { savedPlanTotals } from '@/lib/bwa-plan';
import { fmtEURRound } from '@/lib/fmt';
import { tippe } from '@/components/ui/__tests__/tippen';
import { PlanEditor } from '../plan-editor';
import { PlanWizard } from '../plan-wizard';
import { PlanListWithCompare, type PlanForCompare } from '../plan-comparison';
import { PlanVsProjection } from '../plan-vs-projection';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

const amounts = [
  { axis: 'REVENUE', amount: 100 },
  { axis: 'OTHER_INCOME', amount: 25 },
  { axis: 'PERSONNEL', amount: 40 },
  { axis: 'MATERIAL', amount: 3 },
  { axis: 'DEPRECIATION', amount: 2 },
  { axis: 'OTHER_COSTS', amount: 1 },
  { axis: 'TAXES', amount: 24 },
] as const;
const plan: PlanForCompare = {
  id: 'vergleich',
  name: 'Plan 2026',
  year: 2026,
  status: 'FINAL',
  updatedAt: new Date('2026-01-01'),
  lines: [...amounts],
};

function expectSummary() {
  for (const [label, expected] of [
    ['Erträge', 125],
    ['Aufwendungen', 46],
    ['Ergebnis vor Steuern', 79],
    ['Ergebnis nach Steuern', 55],
  ] as const) {
    expect(
      screen
        .getAllByText(label)
        .some((el) => el.nextElementSibling?.textContent === fmtEURRound(expected)),
    ).toBe(true);
  }
}

function expectPlanCell(label: string, value: number) {
  const name = screen.getByText(label);
  expect(name.closest('tr')?.cells[1]?.textContent).toBe(fmtEURRound(value));
}

describe('BWA-PROJECTION-001 und BWA-IMPORT-MAPPING-001 – Planbeträge', () => {
  it('übernimmt die gerundeten Achsen und schätzt Steuern auf das Vorsteuerergebnis', () => {
    render(
      <PlanWizard
        defaultYear={2026}
        onCreate={vi.fn()}
        bases={[
          {
            id: 'basis',
            label: 'Basisjahr',
            canApply: true,
            unavailableReason: null,
            revenue: 100.1,
            otherIncome: 25.1,
            personnelCost: 40.1,
            material: 3.1,
            depreciation: 2.1,
            costs: 46.4,
            resultBeforeTax: 78.8,
            result: 55,
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'basis' } });
    fireEvent.click(screen.getByRole('button', { name: 'Basis' }));
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expectSummary();
  });
  it('zeigt im Editor Erträge einschließlich sonstiger Erträge vor der ersten Änderung', () => {
    render(
      <PlanEditor
        planId={plan.id}
        revision="stand"
        backHref="/"
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        initial={{
          name: plan.name,
          notes: '',
          status: 'FINAL',
          lines: amounts.map((line) => ({ ...line, note: '' })),
        }}
      />,
    );
    expectSummary();
  });
  it('zeigt Einzelachsen und Gesamterträge nach Auswahl der Vergleichsspalte', () => {
    render(
      <PlanListWithCompare
        plans={[plan, { ...plan, id: 'vorjahr', year: 2027, name: 'Plan 2027' }]}
        projection={null}
      />,
    );
    for (const box of screen.getAllByRole('checkbox', { name: /zum Vergleich auswählen/ }))
      fireEvent.click(box);
    expectPlanCell('Erlöse', 100);
    expectPlanCell('Sonstige Erträge', 25);
    expectPlanCell('Erträge', 125);
    expectPlanCell('Ergebnis nach Steuern', 55);
  });
  it('vergleicht Umsatzerlöse mit der Umsatzachse der Hochrechnung', () => {
    const view = render(
      <PlanVsProjection
        plans={[plan]}
        projection={{
          year: 2026,
          revenue: null,
          costs: null,
          resultBeforeTax: null,
          resultAfterTax: null,
          taxes: null,
          personnelCost: null,
        }}
        projectionLabel="Testjahr"
      />,
    );
    expectPlanCell('Erlöse', 100);
    expectPlanCell('Ergebnis vor Steuern', 79);
    expect(
      within(view.getByRole('row', { name: /^Erlöse/ })).getAllByRole('cell')[1]?.textContent,
    ).toBe('—');
  });
  it.each([1, -1])(
    'zeigt die Summe von vier Centbeträgen an der Halbeurogrenze (Vorzeichen %i)',
    (sign) => {
      const klein: PlanForCompare = {
        ...plan,
        lines: [
          { axis: 'PERSONNEL', amount: sign * 0.01 },
          { axis: 'MATERIAL', amount: sign * 0.18 },
          { axis: 'DEPRECIATION', amount: sign * 0.29 },
          { axis: 'OTHER_COSTS', amount: sign * 0.02 },
        ],
      };
      render(
        <PlanListWithCompare
          plans={[klein, { ...plan, id: 'vorjahr', year: 2027, name: 'Plan 2027' }]}
          projection={null}
        />,
      );
      for (const box of screen.getAllByRole('checkbox', { name: /zum Vergleich auswählen/ }))
        fireEvent.click(box);
      expectPlanCell('Aufwendungen', sign * 0.5);
      expectPlanCell('Ergebnis nach Steuern', -sign * 0.5);
    },
  );
  it('rechnet auf derselben Cent-Skala wie gespeicherte Planzeilen, auch bei negativen Halbcentbeträgen', () => {
    const totals = savedPlanTotals({
      lines: [
        { axis: 'REVENUE', amount: 1.005 },
        { axis: 'OTHER_INCOME', amount: -1.005 },
        { axis: 'MATERIAL', amount: -0.02 },
        { axis: 'DEPRECIATION', amount: 0.02 },
      ],
    });
    expect(totals).toMatchObject({ revenue: 1.01, totalIncome: 0, costs: 0, resultAfterTax: 0 });
  });
  it('erhält bei lückenhaften Altplänen Null, Vorzeichen und den ersten Betrag einer Achse', () => {
    for (const revenue of [-100, 0, 100]) {
      for (const otherIncome of [-25, 0, 25]) {
        for (const costs of [0, 20, 45]) {
          const values = savedPlanTotals({
            lines: [
              { axis: 'REVENUE', amount: revenue },
              { axis: 'REVENUE', amount: 999 },
              { axis: 'OTHER_INCOME', amount: otherIncome },
              { axis: 'MATERIAL', amount: costs },
            ],
          });
          expect(values).toEqual({
            revenue,
            totalIncome: revenue + otherIncome,
            personnelCost: 0,
            costs,
            taxes: 0,
            resultBeforeTax: revenue + otherIncome - costs,
            resultAfterTax: revenue + otherIncome - costs,
          });
        }
      }
    }
  });
});

// Vollprüfung 2026-12-21 (H10): `type="number"` las „1.500“ als 1,5 und machte
// aus „2.500,00“ und „12,50“ stillschweigend 0.
describe('BWA-PROJECTION-001 – Planbeträge in deutscher Schreibweise', () => {
  const EINGABEN: Array<[string, number]> = [
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
    ['-1.500', -1500],
  ];
  const umsatz = () => screen.getByLabelText<HTMLInputElement>('Erlöse');
  const knopf = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const planung = (onCreate = vi.fn(async () => ({ ok: true }))) => {
    render(<PlanWizard defaultYear={2027} bases={[]} onCreate={onCreate} />);
    knopf('Weiter');
    return onCreate;
  };
  const editor = (onUpdate = vi.fn(async () => ({ ok: true }))) => {
    render(
      <PlanEditor
        planId="plan"
        revision="stand"
        backHref="/"
        onUpdate={onUpdate}
        onDelete={vi.fn()}
        initial={{ name: 'Plan', notes: '', status: 'DRAFT', lines: [] }}
      />,
    );
    return onUpdate;
  };
  const erloese = (aufruf: ReturnType<typeof vi.fn>) =>
    (aufruf.mock.calls[0]![0] as { lines: Array<{ axis: string; amount: number }> }).lines.find(
      (line) => line.axis === 'REVENUE',
    )?.amount;

  it.each(EINGABEN)('Anlage: „%s“ wird als %s gespeichert', async (text, wert) => {
    const onCreate = planung();
    tippe(umsatz(), text);
    expect(umsatz().value).toBe(text);
    knopf('Weiter');
    knopf('Planung anlegen');
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(erloese(onCreate)).toBe(wert);
  });

  it.each(EINGABEN)('Bearbeitung: „%s“ wird als %s gespeichert', async (text, wert) => {
    const onUpdate = editor();
    tippe(umsatz(), text);
    expect(umsatz().value).toBe(text);
    knopf('Speichern');
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(erloese(onUpdate)).toBe(wert);
  });

  it('speichert einen unlesbaren Betrag nicht als 0 und behält ihn beim Blättern', () => {
    const onCreate = planung();
    tippe(umsatz(), '1,234.56');
    knopf('Weiter');
    expect(screen.getByRole('alert').textContent).toMatch(/Erlöse/);
    expect(screen.queryByRole('button', { name: 'Planung anlegen' })).toBeNull();
    knopf('Zurück');
    knopf('Weiter');
    expect(umsatz().value).toBe('1,234.56');
    expect(onCreate).not.toHaveBeenCalled();
    cleanup();

    const onUpdate = editor();
    tippe(umsatz(), 'viel');
    knopf('Speichern');
    expect(screen.getByRole('alert').textContent).toMatch(/Erlöse/);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['7,5', 1075],
    ['1.000', 11000],
    ['-10', 900],
  ])('prozentuale Anpassung „%s“', async (prozent, erwartet) => {
    render(
      <PlanWizard
        defaultYear={2027}
        onCreate={vi.fn()}
        bases={[
          {
            id: 'basis',
            label: 'Basisjahr',
            canApply: true,
            unavailableReason: null,
            revenue: 1000,
            otherIncome: 0,
            personnelCost: 0,
            material: 0,
            depreciation: 0,
            costs: 0,
            resultBeforeTax: 1000,
            result: 1000,
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'basis' } });
    tippe(screen.getByLabelText('Prozentuale Anpassung'), prozent);
    knopf('Anwenden');
    knopf('Weiter');
    expect(umsatz().value).toBe(String(erwartet));
  });
});

// Vollprüfung 2026-12-21 (M25)
describe('BWA-PROJECTION-001 – Hinweis auf nicht angebotene Teilperioden', () => {
  const hinweis = () =>
    document.getElementById('bwa-plan-wizard-teilperioden')?.textContent ?? null;
  const zeige = (teilperioden: string[]) =>
    render(
      <PlanWizard defaultYear={2027} bases={[]} teilperioden={teilperioden} onCreate={vi.fn()} />,
    );

  it('nennt Zeiträume und Grund an der Auswahl', () => {
    zeige(['2026-01-2026-09', '2026-Q3']);
    expect(hinweis()).toBe(
      'Als Basis dienen nur volle Jahre. Nicht angeboten: 2026-01-2026-09, 2026-Q3. ' +
        'Ihre Beträge sind keine Jahreswerte und werden nicht hochgerechnet.',
    );
    expect(screen.getByRole('combobox').getAttribute('aria-describedby')).toBe(
      'bwa-plan-wizard-base-hint bwa-plan-wizard-teilperioden',
    );
  });

  it('kürzt eine lange Liste', () => {
    zeige(['2026-Q3', '2026-Q2', '2026-Q1', '2026-09', '2026-08', '2026-07', '2026-06']);
    expect(hinweis()).toContain(
      'Nicht angeboten: 2026-Q3, 2026-Q2, 2026-Q1, 2026-09, 2026-08 und 2 weitere. ',
    );
  });

  it('entfällt ohne Teilperioden', () => {
    zeige([]);
    expect(hinweis()).toBeNull();
    expect(screen.getByRole('combobox').getAttribute('aria-describedby')).toBe(
      'bwa-plan-wizard-base-hint',
    );
  });
});
