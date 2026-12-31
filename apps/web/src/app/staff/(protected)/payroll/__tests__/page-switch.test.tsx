// @vitest-environment jsdom
// Fachkatalog: PAYROLL-INTAKE-001
// Wechsel zwischen Personalvorgängen in der Kanzleiansicht: Die Navigation
// tauscht nur die Serverdaten aus, der Browser behält die Komponenten. Angaben,
// Auswahl, Bestätigung und Arbeitnehmerlink des einen Vorgangs dürfen im anderen
// weder erscheinen noch gesendet werden.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PayrollActionResult } from '@/components/payroll-action-form';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';

const h = vi.hoisted(() => ({
  items: [] as Array<Record<string, unknown> & { id: string }>,
  task: null as { status: string; evidence: string | null } | null,
  actions: new Map<string, ReturnType<typeof vi.fn>>(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: vi.fn() }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: vi.fn() }));
vi.mock('@/server/actions/staff-access', () => ({ staffAccess: { surface: 'staff' } }));
vi.mock('../employer-fields', () => ({ PayrollEmployerFields: () => null }));
vi.mock('../actions', () => {
  const action = (name: string) => {
    const mock = vi.fn();
    h.actions.set(name, mock);
    return mock;
  };
  return {
    createPayrollAction: action('create'),
    saveEmployerDraftAction: action('draft'),
    issueEmployeeInviteAction: action('invite'),
    reviewPayrollAction: action('review'),
    confirmPayrollNumbersAction: action('numbers'),
    recordImmediateRegistrationAction: action('evidence'),
    checkDatevGateAction: action('gate'),
    createPayrollExportAction: action('export'),
    uploadPayrollAction: action('upload'),
    discardPayrollUploadAction: action('discard'),
  };
});
vi.mock('@/server/payroll/service', () => ({
  payrollGuard: async () => ({ ok: true, ctx: {} }),
  payrollTx: async (_access: unknown, id: string, run: (tx: unknown, item: unknown) => unknown) =>
    run(
      tx,
      h.items.find((item) => item.id === id)!,
    ),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run(tx),
}));
const none = { findMany: async () => [], findUnique: async () => null };
const tx = {
  payrollIntake: { findMany: async () => h.items, count: async () => h.items.length },
  payrollEmployeeData: none,
  payrollAttachment: none,
  payrollExport: none,
  payrollRevision: none,
  payrollExternalTask: { findUnique: async () => h.task },
};

import PayrollPage from '../page';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
function intake(id: string, label: string, answers: Record<string, string>) {
  return {
    id,
    clientId: '33333333-3333-4333-8333-333333333333',
    employeeLabel: label,
    schemaSnapshot: PAYROLL_SCHEMA,
    status: 'DRAFT',
    revision: 1,
    employerAnswers: answers,
    employerConfirmedAt: null,
    employeeSubmittedAt: null,
    revokedAt: null,
    advisorNumber: null as string | null,
    clientNumber: null as string | null,
    personnelNumber: null as string | null,
  };
}
const page = (id: string) => PayrollPage({ searchParams: Promise.resolve({ id }) });
const action = (name: string) => h.actions.get(name)!;
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(new RegExp('^' + name));
const formOf = (button: string) => screen.getByRole('button', { name: button }).closest('form')!;
const send = (button: string) => act(async () => void fireEvent.submit(formOf(button)));
const sent = (name: string): Record<string, unknown> =>
  Object.fromEntries((action(name).mock.calls.at(-1)![0] as FormData).entries());

beforeEach(() => {
  h.task = null;
  h.items = [
    intake(A, 'Person A', { jobTitle: 'Buchhaltung', employmentType: 'REGULAR', grossPay: '4200' }),
    intake(B, 'Person B', { jobTitle: 'Empfang', employmentType: 'MINIJOB', grossPay: '556' }),
  ];
  for (const mock of h.actions.values())
    mock.mockReset().mockResolvedValue({ ok: true } satisfies PayrollActionResult);
});
afterEach(cleanup);

it('zeigt und sendet nach dem Wechsel nur Angaben des gewählten Vorgangs', async () => {
  action('invite').mockResolvedValue({ ok: true, link: '/payroll/employee#invite=von-a' });
  const view = render(await page(A));
  fireEvent.change(field('Tätigkeit'), { target: { value: 'Nur für Person A' } });
  fireEvent.change(field('Beschäftigungsart'), { target: { value: 'TRAINING' } });
  fireEvent.change(field('Beraternummer'), { target: { value: '1111' } });
  fireEvent.click(field('Mit dem Zielbestand abgeglichen'));
  fireEvent.change(field('Vermerk für Arbeitgeber'), { target: { value: 'Rückfrage zu A' } });
  await send('Neuen persönlichen Arbeitnehmerlink erstellen');
  expect(screen.getByRole('link', { name: /Persönlicher Arbeitnehmerlink/ })).toBeTruthy();

  view.rerender(await page(B));
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Person B');
  expect([field('Tätigkeit').value, field('Beschäftigungsart').value]).toEqual([
    'Empfang',
    'MINIJOB',
  ]);
  expect(field('Beraternummer').value).toBe('');
  expect(field('Mit dem Zielbestand abgeglichen').checked).toBe(false);
  expect(field('Vermerk für Arbeitgeber').value).toBe('');
  expect(screen.queryByRole('link', { name: /Persönlicher Arbeitnehmerlink/ })).toBeNull();

  await send('Kanzleientwurf speichern');
  expect(sent('draft')).toMatchObject({
    id: B,
    revision: '1',
    jobTitle: 'Empfang',
    employmentType: 'MINIJOB',
    grossPay: '556',
  });
  await send('Geprüfte Nummern speichern');
  expect(sent('numbers')).toMatchObject({ id: B, advisorNumber: '' });
  expect(sent('numbers')).not.toHaveProperty('confirmed');
  await send('Prüfentscheidung speichern');
  expect(sent('review')).toMatchObject({ id: B, note: '' });
});

it('verlangt die Bestätigung der Nummern für jede Speicherung neu', async () => {
  const view = render(await page(A));
  const numbers = { Beraternummer: '1234567', Mandantennummer: '4711', Personalnummer: '42' };
  for (const [name, value] of Object.entries(numbers))
    fireEvent.change(field(name), { target: { value } });
  fireEvent.click(field('Mit dem Zielbestand abgeglichen'));
  await send('Geprüfte Nummern speichern');
  expect(sent('numbers')).toMatchObject({ advisorNumber: '1234567', confirmed: 'on' });

  Object.assign(h.items[0]!, {
    revision: 2,
    advisorNumber: '1234567',
    clientNumber: '4711',
    personnelNumber: '42',
  });
  view.rerender(await page(A));
  expect(field('Mit dem Zielbestand abgeglichen').checked).toBe(false);
  expect(Object.keys(numbers).map((name) => field(name).value)).toEqual(Object.values(numbers));
  expect(within(formOf('Geprüfte Nummern speichern')).getByRole('status').textContent).toBe(
    'Gespeichert.',
  );
});

it('überschreibt mit offenen Eingaben keine fremde Änderung derselben Angaben', async () => {
  const view = render(await page(A));
  fireEvent.change(field('Tätigkeit'), { target: { value: 'Eigener Entwurf' } });
  fireEvent.change(field('Beraternummer'), { target: { value: '1234567' } });
  // Der Arbeitgeber speichert im Portal; die DATEV-Nummern ändert er nicht.
  Object.assign(h.items[0]!, { revision: 2, employerAnswers: { jobTitle: 'Aus dem Portal' } });
  view.rerender(await page(A));
  await send('Kanzleientwurf speichern');
  expect(sent('draft')).toMatchObject({ revision: '1', jobTitle: 'Eigener Entwurf' });
  await send('Geprüfte Nummern speichern');
  expect(sent('numbers')).toMatchObject({ revision: '2', advisorNumber: '1234567' });
});

it('ersetzt keinen Nachweis zur Sofortmeldung, den inzwischen jemand anderes festgehalten hat', async () => {
  const view = render(await page(A));
  fireEvent.change(field('Prüfgrund oder externer Nachweis'), {
    target: { value: 'Branche geprüft, nicht betroffen' },
  });
  Object.assign(h.items[0]!, { revision: 2, employerAnswers: { jobTitle: 'Aus dem Portal' } });
  view.rerender(await page(A));
  await send('Externe Prüfung dokumentieren');
  expect(sent('evidence')).toMatchObject({ revision: '2' });

  fireEvent.change(field('Prüfgrund oder externer Nachweis'), {
    target: { value: 'Branche geprüft, nicht betroffen' },
  });
  h.task = { status: 'EVIDENCE_RECORDED', evidence: 'Protokoll der Meldung vom 21.12.2026' };
  Object.assign(h.items[0]!, { revision: 3 });
  view.rerender(await page(A));
  await send('Externe Prüfung dokumentieren');
  expect(sent('evidence')).toMatchObject({ revision: '2' });
});

it('leert einmalige Angaben nach dem Speichern und behält andere Entwürfe', async () => {
  const view = render(await page(A));
  fireEvent.change(field('Tätigkeit'), { target: { value: 'Noch nicht gespeichert' } });
  fireEvent.change(field('Prüfgrund oder externer Nachweis'), {
    target: { value: 'Protokoll vom 21.12.2026' },
  });
  await send('Externe Prüfung dokumentieren');
  expect(sent('evidence')).toMatchObject({ evidence: 'Protokoll vom 21.12.2026' });
  Object.assign(h.items[0]!, { revision: 2 });
  view.rerender(await page(A));
  expect(field('Prüfgrund oder externer Nachweis').value).toBe('');
  expect(field('Tätigkeit').value).toBe('Noch nicht gespeichert');
});
