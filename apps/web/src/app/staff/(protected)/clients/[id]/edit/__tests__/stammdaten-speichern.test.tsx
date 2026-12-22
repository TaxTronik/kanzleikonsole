// @vitest-environment jsdom
// Stammdaten bearbeiten, über die echte Seite: Nach dem Speichern zeigt jedes
// Feld den gespeicherten Stand, und ein zweites Speichern überträgt ihn. Der
// Mock hält den Serverstand; `refresh` rendert die Seite mit ihm neu.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CLIENT = {
  id: 'client-1',
  name: 'Max Beispiel GmbH',
  kind: 'NATPERS',
  priority: null as string | null,
  datevNo: '10001',
  addisonNo: null,
  invoiceEmail: null,
  internalNotes: 'alt',
  vertraulich: false,
  street: 'Alt 1',
  postalCode: '28195',
  city: 'Bremen',
  countryIso: 'DE',
  mandateEndedAt: null,
  responsibilities: [],
};
const h = vi.hoisted(() => ({
  client: {} as Record<string, unknown>,
  refresh: vi.fn(),
  saveAdmin: vi.fn(),
  saveGwg: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: h.refresh }),
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 't', staffId: 's' } }),
}));
vi.mock('@/server/auth/rbac', () => ({
  isStaffAdmin: () => true,
  assertClientAccessTx: async () => undefined,
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_context: unknown, run: (tx: unknown) => unknown) =>
    run({
      client: { findUnique: async () => h.client },
      staffUser: { findMany: async () => [] },
      clientCustomFieldDef: { findMany: async () => [] },
      clientCustomFieldValue: { findMany: async () => [] },
    }),
}));
vi.mock('@/server/tax-master-data/service', () => ({
  loadTaxMasterDataTx: async () => ({ anonymized: true }),
}));
vi.mock('../tax-actions', () => ({ saveTaxMasterDataAction: vi.fn() }));
vi.mock('@/components/tax-master-data-form', () => ({ TaxMasterDataForm: () => null }));
vi.mock('../custom-fields-form', () => ({ CustomFieldsForm: () => null }));
vi.mock('../actions', () => ({
  saveAdminFieldsAction: h.saveAdmin,
  saveGwgFieldsAction: h.saveGwg,
  setResponsibilitiesAction: vi.fn(),
  setMandateEndAction: vi.fn(),
}));

import ClientEditPage from '../page';

const page = () => ClientEditPage({ params: Promise.resolve({ id: 'client-1' }) });

/** Übernimmt wie die Action getrimmte Werte in den Serverstand. */
function store(fields: string[]) {
  let saves = 0;
  return async (_previous: unknown, data: FormData) => {
    h.client = { ...h.client };
    for (const field of fields) h.client[field] = String(data.get(field) ?? '').trim();
    return { ok: true, savedAt: String((saves += 1)) };
  };
}

async function submit(form: HTMLFormElement) {
  await act(async () => {
    fireEvent.submit(form);
  });
}

function field(label: string) {
  return screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(label);
}

beforeEach(() => {
  h.client = { ...CLIENT };
  h.saveAdmin.mockReset();
  h.saveGwg.mockReset();
});

async function renderPage() {
  const view = render(await page());
  h.refresh.mockImplementation(() => {
    void page().then((next) => act(async () => view.rerender(next)));
  });
}

describe('Stammdaten bearbeiten', () => {
  it('zeigt nach dem Speichern die neue Rechtsform und sendet sie erneut', async () => {
    h.saveGwg.mockImplementation(store(['kind', 'name', 'street', 'postalCode', 'city']));
    await renderPage();
    const form = field('Rechtsform').form!;
    fireEvent.change(field('Rechtsform'), { target: { value: 'JURPERS' } });
    fireEvent.change(field('Straße'), { target: { value: '  Neu 1 ' } });

    await submit(form);
    expect(field('Rechtsform').value).toBe('JURPERS');
    // Vom Server bereinigte Schreibweise, nicht die eingegebene.
    expect(field('Straße').value).toBe('Neu 1');

    fireEvent.change(field('Straße'), { target: { value: 'Neu 2' } });
    await submit(form);
    expect(h.saveGwg.mock.calls.map(([, data]) => [data.get('kind'), data.get('street')])).toEqual([
      ['JURPERS', '  Neu 1 '],
      ['JURPERS', 'Neu 2'],
    ]);
  });

  it('zeigt die gespeicherte Priorität und übernimmt eine fremde Änderung', async () => {
    h.saveAdmin.mockImplementation(store(['priority', 'internalNotes']));
    await renderPage();
    fireEvent.change(field('Priorität'), { target: { value: 'A' } });
    await submit(field('Priorität').form!);
    expect(field('Priorität').value).toBe('A');

    h.client = { ...h.client, priority: 'C' };
    await act(async () => h.refresh());
    expect(field('Priorität').value).toBe('C');
  });

  it('behält Aktennotiz und Kontrollkästchen nach einer Ablehnung', async () => {
    h.saveAdmin.mockResolvedValue({ ok: false, error: 'Bitte erneut versuchen.' });
    await renderPage();
    const note = screen.getByLabelText<HTMLTextAreaElement>(/Interne Akten-Notiz/);
    const confidential = screen.getByRole<HTMLInputElement>('checkbox');
    fireEvent.change(note, { target: { value: 'Langer neuer Vermerk' } });
    fireEvent.click(confidential);
    fireEvent.change(field('Priorität'), { target: { value: 'B' } });

    await submit(note.form!);
    expect(screen.getByRole('alert').textContent).toContain('Bitte erneut versuchen.');
    expect([note.value, confidential.checked, field('Priorität').value]).toEqual([
      'Langer neuer Vermerk',
      true,
      'B',
    ]);
  });
});
