// @vitest-environment jsdom
// Fachkatalog: TAX-NOTICE-APPEAL-001
// Eingabefelder nehmen höchstens so viel Text an wie das Schema der zugehörigen
// Action; beide lesen dieselben Konstanten aus lib/text-limits.ts.
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('../invoices/actions', () => ({ createInvoiceAction: vi.fn() }));
vi.mock('../clients/[id]/notices/actions', () => ({ createNoticeAction: vi.fn() }));
vi.mock('../clients/new/actions', () => ({ createClientAction: vi.fn() }));
vi.mock('../clients/onboarding/new/actions', () => ({ createOnboardingClientAction: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/components/ui/client-combobox', () => ({ ClientCombobox: () => null }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => true }));
vi.mock('@/server/settings/modules', () => ({ readModules: async () => ({ gwg: true }) }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => undefined }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      client: { findUnique: async () => ({ id: 'mandant', name: 'Max Beispiel GmbH' }) },
      staffUser: { findMany: async () => [] },
    }),
}));

import {
  CLIENT_TEXT_LIMITS,
  INVOICE_POSITION_LIMITS,
  NOTICE_REVIEW_NOTES_LIMIT,
} from '@/lib/text-limits';
import NewNoticePage from '../clients/[id]/notices/new/page';
import NewClientPage from '../clients/new/page';
import OnboardingStartPage from '../clients/onboarding/new/page';
import { NewInvoiceForm } from '../invoices/new/form';

const grenze = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label).maxLength;

it('begrenzt Beschreibung und Einheit einer Rechnungsposition', () => {
  render(<NewInvoiceForm initialIssueDate="2026-12-01" initialDueDate="2026-12-31" />);
  expect(grenze(/^Beschreibung/)).toBe(INVOICE_POSITION_LIMITS.description);
  expect(grenze(/^Einheit/)).toBe(INVOICE_POSITION_LIMITS.unit);
});

// Vollprüfung 2026-12-21 (M105): beide Anlagewege mit denselben Eingaberegeln.
it.each([
  ['Schnellanlage', NewClientPage],
  ['Onboarding', OnboardingStartPage],
])('%s: begrenzt alle Felder und lässt „Trotzdem anlegen“ zu', async (_weg, Page) => {
  render(await Page());
  expect(grenze(/^Name \/ Firma/)).toBe(CLIENT_TEXT_LIMITS.name);
  expect(grenze(/^DATEV-Nummer/)).toBe(CLIENT_TEXT_LIMITS.datevNo);
  expect(grenze(/^Straße/)).toBe(CLIENT_TEXT_LIMITS.street);
  expect(grenze(/^PLZ/)).toBe(CLIENT_TEXT_LIMITS.postalCode);
  expect(grenze(/^Ort/)).toBe(CLIENT_TEXT_LIMITS.city);
  expect(grenze(/^Land/)).toBe(CLIENT_TEXT_LIMITS.countryIso);
  expect(grenze(/^Rechnungs-E-Mail/)).toBe(CLIENT_TEXT_LIMITS.invoiceEmail);
  expect(
    screen.getByRole<HTMLInputElement>('checkbox', { name: /^Trotzdem anlegen/ }),
  ).toMatchObject({
    name: 'confirmDuplicate',
    value: '1',
  });
});

it('begrenzt die Notizen eines Bescheids', async () => {
  render(await NewNoticePage({ params: Promise.resolve({ id: 'mandant' }) }));
  expect(grenze(/^Notizen \/ Anmerkungen/)).toBe(NOTICE_REVIEW_NOTES_LIMIT);
});
