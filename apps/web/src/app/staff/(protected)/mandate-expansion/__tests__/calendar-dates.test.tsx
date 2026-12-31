// @vitest-environment jsdom
// Fachkatalog: CLIENT-OFFBOARDING-001, CLIENT-MANDATE-LIFECYCLE-001, VDB-PREPARATION-001
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { STAFF_PERMISSIONS } from '@/lib/staff-permissions';
import { prepareOffboardingAction } from '../actions';
import OffboardingPage from '../offboarding/page';
import VdbPage from '../vdb/page';

const clientId = '11111111-1111-4111-8111-111111111111';
const { runs, source, poas } = vi.hoisted(() => ({
  runs: vi.fn(),
  source: vi.fn(),
  poas: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      mandateOffboarding: { findMany: runs },
      powerOfAttorney: { findMany: poas, count: async () => 1 },
      documentVersion: { findMany: async () => [] },
    }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: vi.fn() }));
vi.mock('@/server/mandate-expansion/service', () => ({
  visibleMandateTx: async () => ({ id: clientId, name: 'Testmandat' }),
}));
vi.mock('@/server/mandate-expansion/offboarding', () => ({ offboardingSourceTx: source }));
vi.mock('@/server/mandate-expansion/artifacts', () => ({
  handoverPreparationHash: (run: { recipient: string }) => `freigabe:${run.recipient}`,
}));
vi.mock('../common', () => ({
  expansionPage: async () => ({ ctx: {}, session: { user: { tenantId: 'tenant' } } }),
  ExpansionNavigation: () => null,
  ClientSelect: () => null,
}));
vi.mock('../actions', () => ({
  archiveOffboardingAction: vi.fn(),
  prepareOffboardingAction: vi.fn(),
  finishOffboardingAction: vi.fn(),
  recordVdbStateAction: vi.fn(),
}));

const snapshot = {
  deadlines: [],
  notices: [],
  requests: [],
  gwgChecks: [],
  contactIds: [],
  documents: [],
};
const midnight = '2026-06-30T22:00:00Z';
const draft = {
  id: 'vorbereitung',
  createdAt: new Date(midnight),
  completedAt: null,
  endDate: new Date('2026-06-15T00:00:00Z'),
  documents: [],
  artifacts: [],
};
const params = { searchParams: Promise.resolve({ clientId }) };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(midnight));
  source.mockResolvedValue({ snapshot, client: { mandateEndedAt: null } });
  runs.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

it.each([
  ['2026-06-30T21:59:59Z', '2026-06-30', '2026-07-01'],
  [midnight, '2026-07-01', '2026-07-02'],
  ['2026-12-31T23:00:00Z', '2027-01-01', '2027-01-02'],
])(
  'uses the Berlin day for the VDB and offboarding inputs at %s',
  async (instant, today, tomorrow) => {
    vi.setSystemTime(new Date(instant));
    poas.mockResolvedValue([
      { id: 'vollmacht', subject: 'Testvollmacht', status: 'SIGNED', vdbRecords: [] },
    ]);
    render(await VdbPage(params));
    render(await OffboardingPage(params));
    for (const label of ['Datum des externen Vorgangs', 'Tatsächliches Mandatsende']) {
      const field = screen.getByLabelText<HTMLInputElement>(label);
      expect(field.value).toBe(today);
      expect(field.max).toBe(today);
      expect(field.checkValidity()).toBe(true);
      fireEvent.change(field, { target: { value: tomorrow } });
      expect(field.validity.rangeOverflow).toBe(true);
    }
  },
);

it('preserves a prepared end date and shows the preparation on the Berlin day it happened', async () => {
  runs.mockResolvedValue([draft]);
  render(await OffboardingPage(params));
  const field = screen.getByLabelText<HTMLInputElement>('Tatsächliches Mandatsende');
  expect(field.value).toBe('2026-06-15');
  expect(field.max).toBe('2026-07-01');
  expect(screen.getByRole('heading', { name: /^1\.7\.2026 · Vorbereitet/ })).toBeTruthy();
});

it('nennt Vollmachtsstatus und Einzelrecht mit ihren Bezeichnungen', async () => {
  poas.mockResolvedValue([
    { id: 'vollmacht', subject: 'Testvollmacht', status: 'SENT', vdbRecords: [] },
  ]);
  const vdb = render(await VdbPage(params));
  expect(vdb.container.textContent).toContain(
    'Technischer Vollmachtsstatus: Wartet auf Unterschrift · Externer Nachweis: Noch nicht vorbereitet',
  );
  vdb.unmount();
  const uebergabe = render(await OffboardingPage(params));
  const recht = STAFF_PERMISSIONS.find((p) => p.key === 'PAYROLL_MANAGE')!.short;
  expect(uebergabe.container.textContent).toContain(
    `Personalunterlagen außerdem das Einzelrecht „${recht}“.`,
  );
  expect(uebergabe.container.textContent).not.toMatch(/[A-Z]{3,}_[A-Z]+/);
});

it('shows the Berlin end day for an already ended mandate', async () => {
  source.mockResolvedValue({ snapshot, client: { mandateEndedAt: new Date(midnight) } });
  render(await OffboardingPage(params));
  expect(screen.getByText(/Mandat beendet seit 1\.7\.2026/)).toBeTruthy();
  expect(screen.queryByLabelText('Tatsächliches Mandatsende')).toBeNull();
});

it('verlangt nach dem Speichern für jeden Prüfstand eine neue Bestätigung', async () => {
  let vorbereitet = { ...draft, recipient: 'Beispiel KG, Markt 1', handoverNote: 'Keine Fristen' };
  runs.mockImplementation(async () => [vorbereitet]);
  vi.mocked(prepareOffboardingAction).mockImplementation(async (_previous, data) => {
    vorbereitet = { ...vorbereitet, recipient: String(data.get('recipient')).trim() };
    return { ok: true };
  });
  const view = render(await OffboardingPage(params));
  const empfaenger = () => screen.getByLabelText<HTMLInputElement>(/^Bestätigter Empfänger/);
  const vorbereitung = within(empfaenger().form!);
  const geprueft = () =>
    vorbereitung.getByLabelText<HTMLInputElement>(/^Empfänger, jede ausgewählte Fassung/);
  const beendigung = () => screen.getByLabelText<HTMLInputElement>(/abschließend geprüft/);
  // Auch nach „Zurück“ setzt der Browser keine alte Bestätigung ein (33-zurueck.spec.ts).
  for (const { form } of [beendigung(), geprueft()]) {
    expect(form!.getAttribute('autocomplete')).toBe('off');
  }
  fireEvent.click(beendigung());
  fireEvent.click(geprueft());
  fireEvent.change(empfaenger(), { target: { value: ' Beispiel KG, Markt 2 ' } });

  await act(async () => void fireEvent.submit(empfaenger().form!));
  view.rerender(await OffboardingPage(params));
  expect(empfaenger().value).toBe('Beispiel KG, Markt 2');
  expect([geprueft().checked, beendigung().checked]).toEqual([false, false]);
});
