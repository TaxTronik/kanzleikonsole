// @vitest-environment jsdom
// Fachkatalog: PAYROLL-INTAKE-001
// Persönlicher Fragebogen: Die Sitzung gilt für den ganzen Browser. Nach einem
// Vorgangswechsel zeigt und sendet die Seite nur Angaben des neuen Vorgangs; die
// Bestätigung gilt je Stand.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';
import type { GuestIntake } from '@/server/payroll/capability';

const h = vi.hoisted(() => ({
  item: null as unknown,
  save: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/payroll/capability', () => ({ guestRead: async () => h.item }));
vi.mock('../actions', () => ({
  enterEmployeeAction: vi.fn(),
  leaveEmployeeAction: vi.fn(),
  saveEmployeeAction: h.save,
  uploadEmployeeAction: h.upload,
}));

import EmployeePayrollPage from '../page';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const intake = (id: string, answers: Record<string, string>, revision = 1): GuestIntake => ({
  id,
  tenantId: '33333333-3333-4333-8333-333333333333',
  revision,
  status: 'DRAFT',
  label: 'Anna Muster',
  schema: PAYROLL_SCHEMA.employee,
  answers,
  submitted: false,
  expiresAt: '2027-01-31T22:59:59.999Z',
  reviewNote: null,
  attachments: [{ id: 'offen', filename: 'nachweis.pdf', status: 'PENDING' }],
});
async function page(item: GuestIntake) {
  h.item = item;
  return EmployeePayrollPage();
}
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(new RegExp('^' + name));
const send = (button: string) =>
  act(
    async () =>
      void fireEvent.submit(screen.getByRole('button', { name: button }).closest('form')!),
  );
const sent = (action: ReturnType<typeof vi.fn>) =>
  Object.fromEntries((action.mock.calls.at(-1)![0] as FormData).entries());

beforeEach(() => {
  h.save.mockReset().mockResolvedValue({ ok: true });
  h.upload.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

it('übernimmt nach einem Vorgangswechsel keine Angaben des vorherigen', async () => {
  const view = render(await page(intake(A, { firstName: 'Anna', insuranceKind: 'PRIVATE' })));
  fireEvent.change(field('Vorname'), { target: { value: 'Nur in Vorgang A' } });
  fireEvent.click(field('Ich habe meine Angaben geprüft'));

  view.rerender(await page(intake(B, { firstName: 'Max', insuranceKind: 'STATUTORY' })));
  expect([field('Vorname').value, field('Krankenversicherung').value]).toEqual([
    'Max',
    'STATUTORY',
  ]);
  await send('Auswahl speichern');
  expect(sent(h.save)).toMatchObject({ id: B, firstName: 'Max', insuranceKind: 'STATUTORY' });
  expect(sent(h.save)).not.toHaveProperty('confirmed');
  await send('Anlage sicher hochladen');
  expect(sent(h.upload)).toMatchObject({ id: B, resumeId: '' });
  await send('Vorhandenes Journal abschließen');
  expect(sent(h.upload)).toMatchObject({ id: B, resumeId: 'offen' });
});

it('überschreibt mit offenen Eingaben keine Angaben aus einem anderen Fenster', async () => {
  const view = render(await page(intake(A, { firstName: 'Anna' })));
  fireEvent.change(field('Vorname'), { target: { value: 'Anna Maria' } });
  view.rerender(await page(intake(A, { firstName: 'Anna' }, 2)));
  await send('Auswahl speichern');
  expect(sent(h.save)).toMatchObject({ revision: '2', firstName: 'Anna Maria' });
  view.rerender(await page(intake(A, { firstName: 'Anne' }, 3)));
  fireEvent.change(field('Vorname'), { target: { value: 'Anna M.' } });
  view.rerender(await page(intake(A, { firstName: 'Annika' }, 4)));
  await send('Auswahl speichern');
  expect(sent(h.save)).toMatchObject({ revision: '3', firstName: 'Anna M.' });
});

it('beschriftet die Dateiauswahl für neue und begonnene Anlagen', async () => {
  const { container } = render(await page(intake(A, {})));
  expect(screen.getAllByLabelText('Datei auswählen')).toEqual([
    ...container.querySelectorAll('input[type="file"]'),
  ]);
});

it('verlangt Abgabe und Bestätigung je gespeichertem Stand neu', async () => {
  const view = render(await page(intake(A, {})));
  fireEvent.change(field('Vorname'), { target: { value: 'Anna' } });
  fireEvent.change(field('Aktion'), { target: { value: '1' } });
  fireEvent.click(field('Ich habe meine Angaben geprüft'));
  await send('Auswahl speichern');
  expect(sent(h.save)).toMatchObject({ submit: '1', confirmed: 'on' });

  view.rerender(await page(intake(A, { firstName: 'Anna' }, 2)));
  expect(field('Vorname').value).toBe('Anna');
  expect(field('Aktion').value).toBe('0');
  expect(field('Ich habe meine Angaben geprüft').checked).toBe(false);
});
