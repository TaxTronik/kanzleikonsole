// @vitest-environment jsdom
// Stammdaten im Portal: Das Formular kennt dieselben Höchstlängen wie die echte
// Action, und eine Ablehnung nennt Feld und Grund. Ersetzt sind nur Anmeldung,
// Freischaltung und Datenbank.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ withTenantContext: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt', clientId: CLIENT_ID },
  }),
}));
vi.mock('@taxtronik/db', async (original) => ({
  ...(await original<typeof import('@taxtronik/db')>()),
  withTenantContext: h.withTenantContext,
}));
vi.mock('@/server/settings/portal-features', async (original) => ({
  ...(await original<typeof import('@/server/settings/portal-features')>()),
  assertPortalFeature: async () => undefined,
}));

import { CLIENT_TEXT_LIMITS, MASTER_CHANGE_NOTE_LIMIT } from '@/lib/text-limits';
import { StammdatenForm } from '../form';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const FELDER = {
  'Name / Firma': CLIENT_TEXT_LIMITS.name,
  Straße: CLIENT_TEXT_LIMITS.street,
  PLZ: CLIENT_TEXT_LIMITS.postalCode,
  Ort: CLIENT_TEXT_LIMITS.city,
  'Land (ISO-2)': CLIENT_TEXT_LIMITS.countryIso,
  'Rechnungs-Mail': CLIENT_TEXT_LIMITS.invoiceEmail,
};

const feld = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label);
const setze = (label: string, value: string) =>
  fireEvent.change(feld(label), { target: { value } });
const absenden = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Änderung einreichen' }));
  });
/** Meldung, die dem Feld zugeordnet ist. */
const meldung = (label: string) =>
  document.getElementById(feld(label).getAttribute('aria-describedby') ?? '')?.textContent ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  h.withTenantContext.mockResolvedValue(undefined);
  render(
    <StammdatenForm
      clientId={CLIENT_ID}
      current={{
        name: 'Max Beispiel GmbH',
        street: '',
        postalCode: '10115',
        city: 'Berlin',
        countryIso: 'DE',
        invoiceEmail: '',
      }}
      disabled={false}
      instanzName="Kanzlei Beispiel"
    />,
  );
});

it('begrenzt jedes Feld auf die Länge des Server-Schemas', () => {
  for (const [label, limit] of Object.entries(FELDER)) expect(feld(label).maxLength).toBe(limit);
  expect(feld(/^Nachricht an/).maxLength).toBe(MASTER_CHANGE_NOTE_LIMIT);
});

it('nimmt Angaben bis zur Höchstlänge an', async () => {
  setze('PLZ', '1'.repeat(20));
  setze('Ort', 'o'.repeat(100));
  await absenden();
  expect(h.withTenantContext).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/wurde an Kanzlei Beispiel übermittelt/)).toBeTruthy();
});

it('nennt bei einer Ablehnung Feld und Grund', async () => {
  setze('PLZ', '1'.repeat(21));
  setze('Ort', 'o'.repeat(101));
  setze('Land (ISO-2)', 'D');
  setze('Rechnungs-Mail', 'keine-adresse');
  setze('Name / Firma', '');
  await absenden();

  expect(h.withTenantContext).not.toHaveBeenCalled();
  expect(screen.queryByText('Validierungsfehler.')).toBeNull();
  expect(screen.getByText('Bitte prüfen Sie die markierten Angaben.')).toBeTruthy();
  expect(meldung('PLZ')).toBe('Höchstens 20 Zeichen.');
  expect(meldung('Ort')).toBe('Höchstens 100 Zeichen.');
  expect(meldung('Land (ISO-2)')).toMatch(/gültigen Ländercode/);
  expect(meldung('Rechnungs-Mail')).toBe('Bitte eine gültige E-Mail-Adresse angeben.');
  expect(meldung('Name / Firma')).toBe('Pflichtfeld.');
  expect(meldung('Straße')).toBeNull();
});
