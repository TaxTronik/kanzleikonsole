// @vitest-environment jsdom
// Fachkatalog: PAYROLL-INTAKE-001
// Arbeitgeberportal: Die Bestätigung gilt nur für den damit gespeicherten Stand.
// Den Arbeitnehmerlink bietet die Seite nur an, solange nichts gespeichert ist.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  started: new Set<string>(),
  save: vi.fn(),
  query: vi.fn(),
  total: 1,
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({ user: { clientId: 'client' } }),
}));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn() }));
vi.mock('@/server/settings/instanz-name', () => ({ readInstanzName: async () => 'Musterkanzlei' }));
vi.mock('../actions', () => ({
  saveEmployerAction: h.save,
  issueEmployeeInviteAction: vi.fn(),
  uploadEmployerPayrollAction: vi.fn(),
}));
vi.mock('@/server/payroll/service', () => ({
  payrollGuard: async () => ({ ok: true, clientId: 'client', ctx: {} }),
  startedEmployeeParts: async () => h.started,
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      payrollIntake: { count: async () => h.total, findMany: h.query },
      payrollAttachment: { findMany: async () => [] },
    }),
}));

import { underPortalLayout } from '@/__tests__/portal-layout';
import EmployerPayrollPage from '../page';

const row = (id: string, revision = 1, employerAnswers = {}) => ({
  id,
  employeeLabel: 'Vorgang ' + id,
  schemaSnapshot: PAYROLL_SCHEMA,
  status: 'DRAFT',
  revision,
  employerAnswers,
  employerConfirmedAt: null,
  employeeSubmittedAt: null,
  reviewNote: null,
});
async function page(query: { page?: string } = {}) {
  h.query.mockResolvedValue(h.rows);
  return underPortalLayout(EmployerPayrollPage({ searchParams: Promise.resolve(query) }));
}
afterEach(cleanup);

it('verlangt die Arbeitgeberbestätigung je gespeichertem Stand neu', async () => {
  h.save.mockResolvedValue({ ok: true });
  h.rows = [row('a')];
  const view = render(await page());
  const field = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);
  fireEvent.change(field(/^Tätigkeit/), { target: { value: 'Buchhaltung' } });
  fireEvent.change(field(/^Aktion/), { target: { value: '1' } });
  fireEvent.click(field(/^Ich bestätige die Beschäftigungs/));
  await act(async () => void fireEvent.submit(field(/^Tätigkeit/).form!));
  expect((h.save.mock.calls[0]![0] as FormData).get('confirmed')).toBe('on');

  h.rows = [row('a', 2, { jobTitle: 'Buchhaltung' })];
  view.rerender(await page());
  expect(field(/^Tätigkeit/).value).toBe('Buchhaltung');
  expect(field(/^Aktion/).value).toBe('0');
  expect(field(/^Ich bestätige die Beschäftigungs/).checked).toBe(false);
});

// Die Kanzlei bearbeitet denselben Entwurf. Der Stand darf bei offenen Eingaben nur
// steigen, wenn sich die Arbeitgeberangaben selbst nicht geändert haben.
it('hebt den Stand bei offenen Eingaben nur ohne fremde Änderung derselben Angaben', async () => {
  h.save.mockReset().mockResolvedValue({ ok: false, error: 'Zwischenzeitlich geändert.' });
  h.rows = [row('a', 1, { jobTitle: 'Empfang' })];
  const view = render(await page());
  const job = () => screen.getByLabelText<HTMLInputElement>(/^Tätigkeit/);
  const send = async () => {
    await act(async () => void fireEvent.submit(job().form!));
    const data = h.save.mock.calls.at(-1)![0] as FormData;
    return [data.get('revision'), data.get('jobTitle')];
  };
  fireEvent.change(job(), { target: { value: 'Buchhaltung' } });
  // Die arbeitnehmende Person hat gespeichert.
  h.rows = [row('a', 2, { jobTitle: 'Empfang' })];
  view.rerender(await page());
  expect(await send()).toEqual(['2', 'Buchhaltung']);
  // Die Kanzlei hat die Arbeitgeberangaben geändert.
  h.rows = [row('a', 3, { jobTitle: 'Lohnbüro' })];
  view.rerender(await page());
  expect(await send()).toEqual(['2', 'Buchhaltung']);
});

it('bietet den Arbeitnehmerlink nur vor der ersten Speicherung der Person an', async () => {
  h.rows = [row('offen'), row('begonnen')];
  h.started = new Set(['begonnen']);
  render(await page());
  const section = (id: string) =>
    within(screen.getByRole('heading', { name: 'Vorgang ' + id }).closest('section')!);
  const button = { name: 'Persönlichen Arbeitnehmerlink erstellen' };
  expect(section('offen').getByRole('button', button)).toBeTruthy();
  expect(section('begonnen').queryByRole('button', button)).toBeNull();
  expect(section('begonnen').getByText(/Einen neuen Link stellt die Lohnbearbeitung/)).toBeTruthy();
});

it('beschriftet die Dateiauswahl', async () => {
  h.rows = [row('a')];
  const { container } = render(await page());
  expect(screen.getAllByLabelText('Datei auswählen')).toEqual([
    ...container.querySelectorAll('input[type="file"]'),
  ]);
});

it('blättert durch mehr Vorgänge, als eine Seite zeigt', async () => {
  h.rows = [row('letzter')];
  h.total = 41;
  render(await page({ page: '3' }));
  expect(h.query).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 40, take: 20 }));
  expect(screen.getByText('Seite 3 von 3')).toBeTruthy();
});
