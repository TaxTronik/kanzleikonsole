// @vitest-environment jsdom
// Fachkatalog: PAYROLL-INTAKE-001
// Lohnformulare: Nach einem Fehler bleiben die Angaben stehen, und der nächste
// Versuch führt ein bereits angelegtes Journal fort, auch wenn dazwischen eine
// Antwort ausblieb.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { PayrollActionForm, type PayrollActionResult } from '../payroll-action-form';

const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));

it('behält die Angaben und setzt einen angefangenen Upload fort', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const action = vi
    .fn<(data: FormData) => Promise<PayrollActionResult>>()
    .mockResolvedValueOnce({ ok: false, error: 'Speicher nicht erreichbar.', pendingId: 'up-1' })
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValue({ ok: true, message: 'Anlage gespeichert.' });
  render(
    <PayrollActionForm action={action} label="Hochladen">
      <input name="note" aria-label="Vermerk" defaultValue="" />
      <input name="file" type="file" aria-label="Datei" />
    </PayrollActionForm>,
  );
  const vermerk = screen.getByLabelText<HTMLInputElement>('Vermerk');
  const datei = screen.getByLabelText<HTMLInputElement>('Datei');
  const senden = () => act(async () => void fireEvent.submit(vermerk.form!));
  fireEvent.change(vermerk, { target: { value: 'Januar' } });
  fireEvent.change(datei, { target: { files: [new File(['x'], 'lohn.pdf')] } });

  await senden();
  expect(screen.getByRole('status').textContent).toContain('Speicher nicht erreichbar.');
  await senden();
  expect(screen.getByRole('status').textContent).toContain(ACTION_UNCONFIRMED);
  expect([vermerk.value, datei.files]).toEqual(['Januar', expect.objectContaining({ length: 1 })]);
  expect(h.refresh).not.toHaveBeenCalled();

  await senden();
  expect(screen.getByRole('status').textContent).toContain('Anlage gespeichert.');
  expect(h.refresh).toHaveBeenCalledOnce();
  // Der nächste Upload beginnt ein neues Journal; einmalige Angaben sind geleert.
  await senden();
  expect(action.mock.calls.map(([data]) => [data.get('note'), data.get('resumeId')])).toEqual([
    ['Januar', ''],
    ['Januar', 'up-1'],
    ['Januar', 'up-1'],
    ['', ''],
  ]);
});

it('zeigt gespeicherte Werte mit `keep` weiter an', async () => {
  const action = vi
    .fn<(data: FormData) => Promise<PayrollActionResult>>()
    .mockResolvedValue({ ok: true });
  render(
    <PayrollActionForm action={action} label="Speichern" afterSuccess="keep">
      <input name="advisorNumber" aria-label="Beraternummer" defaultValue="" />
    </PayrollActionForm>,
  );
  const nummer = screen.getByLabelText<HTMLInputElement>('Beraternummer');
  fireEvent.change(nummer, { target: { value: '4711' } });
  await act(async () => void fireEvent.submit(nummer.form!));
  expect(nummer.value).toBe('4711');
});
