// @vitest-environment jsdom
// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001
//
// Datenschutzseite des Mandanten mit echtem Editor und echter Formularhülle:
// Nach einem Widerruf zeigt der Editor den widerrufenen Stand und sendet dessen
// Nachweis mit. Vorher blieben die alten Häkchen stehen, und das nächste
// Speichern erteilte die widerrufenen Einwilligungen neu.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  defaultConsentOptionsCatalog,
  emptyConsent,
  type ConsentSelections,
} from '@/server/privacy/consent';

const h = vi.hoisted(() => ({
  history: [] as unknown[],
  save: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async () => ({
    client: { id: 'client-1', name: 'Anna Muster' },
    current: h.history[0] ?? null,
    history: { rows: h.history, page: 1, pageSize: 25, totalCount: h.history.length },
    contacts: [],
    notice: { version: 4, body: 'Datenschutzhinweise', complete: true },
    consentOptions: defaultConsentOptionsCatalog().options.map((option) => ({
      ...option,
      serviceProvider: null,
      providerMissing: false,
    })),
    configComplete: true,
  }),
}));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@/server/auth/rbac', () => ({ isStaffAdmin: () => false }));
vi.mock('@/components/notice-view', () => ({ NoticeView: () => null }));
vi.mock('../actions', () => ({
  saveConsentAction: h.save,
  revokeAllConsentAction: h.revoke,
}));

import ClientPrivacyPage from '../page';

const page = () =>
  ClientPrivacyPage({
    params: Promise.resolve({ id: 'client-1' }),
    searchParams: Promise.resolve({}),
  });
const phone = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /^Telefon(?!ische)/ });
const nameField = () =>
  screen.getByLabelText<HTMLInputElement>('Unterschrift / Name der erklärenden Person *');

function entry(id: string, consents: ConsentSelections, isRevocation: boolean) {
  return {
    id,
    consents,
    isRevocation,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    signedByName: 'Anna Muster',
    source: 'STAFF',
  };
}

function withPhone(): ConsentSelections {
  const value = emptyConsent();
  value.communication.phone = true;
  return value;
}

async function submit(form: HTMLFormElement) {
  await act(async () => void fireEvent.submit(form));
}

function sentConsents(call: number) {
  const data = h.save.mock.calls[call]![1] as FormData;
  return {
    basedOn: data.get('basedOnConsentId'),
    phone: (JSON.parse(String(data.get('consentsJson'))) as ConsentSelections).communication.phone,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.history = [entry('consent-1', withPhone(), false)];
  h.save.mockResolvedValue({ ok: true });
  h.revoke.mockResolvedValue({ ok: true });
});

it('zeigt nach dem Widerruf im Editor keine widerrufene Einwilligung mehr', async () => {
  const view = render(await page());
  expect(phone().checked).toBe(true);

  h.revoke.mockImplementation(async () => {
    h.history = [entry('consent-2', emptyConsent(), true), ...h.history];
    return { ok: true };
  });
  await submit(screen.getByRole<HTMLButtonElement>('button', { name: 'Widerrufen' }).form!);
  view.rerender(await page());
  expect(phone().checked).toBe(false);

  fireEvent.change(nameField(), { target: { value: 'Anna Muster' } });
  await submit(nameField().form!);
  expect(sentConsents(0)).toEqual({ basedOn: 'consent-2', phone: false });
});

it('meldet das Speichern auch dann, wenn der neue Nachweis die Auswahl neu aufbaut', async () => {
  h.history = [];
  const view = render(await page());
  fireEvent.click(phone());
  h.save.mockImplementation(async () => {
    h.history = [entry('consent-1', withPhone(), false)];
    return { ok: true };
  });
  await submit(nameField().form!);
  view.rerender(await page());

  expect(sentConsents(0)).toEqual({ basedOn: '', phone: true });
  expect(screen.getByRole('status').textContent).toContain('Einwilligungsstand gespeichert');
  expect(phone().checked).toBe(true);

  await submit(nameField().form!);
  expect(sentConsents(1)).toEqual({ basedOn: 'consent-1', phone: true });
});

it('verlangt in einer ausgefüllten Zeile einen Empfänger, in einer leeren nicht', async () => {
  render(await page());
  fireEvent.click(screen.getByRole('button', { name: '+ Empfänger' }));
  fireEvent.click(screen.getByRole('button', { name: '+ Spezialdienstleister' }));
  const recipient = screen.getByPlaceholderText<HTMLInputElement>('Empfänger *');
  const entity = screen.getByPlaceholderText<HTMLInputElement>('Person/Stelle *');
  expect([recipient.required, entity.required]).toEqual([false, false]);
  expect([recipient.maxLength, entity.maxLength]).toEqual([300, 300]);

  fireEvent.change(screen.getByPlaceholderText('Zweck'), { target: { value: 'Kredit' } });
  fireEvent.change(screen.getByPlaceholderText('Leistung'), { target: { value: 'Gutachten' } });
  expect([recipient.required, entity.required]).toEqual([true, true]);
});
