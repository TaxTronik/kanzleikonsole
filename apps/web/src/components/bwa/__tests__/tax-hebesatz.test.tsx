// @vitest-environment jsdom
// Fachkatalog: BWA-TAX-ESTIMATE-001 (Hebesatz ist eine Eingabe, keine Vorgabe)

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TaxEstimatorCard } from '@/app/staff/(protected)/clients/[id]/bwa/[periodId]/tax-estimator-card';

it('nennt ohne eingegebenen Hebesatz keine Beträge', () => {
  render(
    <TaxEstimatorCard
      resultBeforeTax={100_000}
      revenue={null}
      inputVat={null}
      vatPaid={null}
      defaultLegalForm="GMBH"
      taxYear={2026}
    />,
  );
  fireEvent.click(screen.getByRole('button'));
  const hebesatz = screen.getByLabelText<HTMLInputElement>('GewSt-Hebesatz (%)');
  expect(hebesatz.value).toBe('');
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Hebesatz der Gemeinde');

  fireEvent.change(hebesatz, { target: { value: '410' } });
  expect(screen.queryByRole('status')).toBeNull();
  // 100.000 EUR × 3,5 % × 410 %
  expect(screen.getByRole('table').textContent).toContain('14.350');
});
