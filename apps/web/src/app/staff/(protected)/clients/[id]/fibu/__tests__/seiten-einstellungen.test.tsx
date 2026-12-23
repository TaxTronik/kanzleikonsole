// @vitest-environment jsdom
// Fachkatalog: FIBU-NACHWEIS-001
// Einstellungen der Buchhaltung: was die Seite aus den Antworten von fibu zeigt.
// FP-A2-20: Eine ungültige IBAN aus dem Bestand ist am Bankkonto gekennzeichnet, mit dem
// Weg zur Pflege (dort behebt die Kanzlei auch FP-A7-16).
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ antworten: new Map<unknown, unknown>() }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async () => ({
    ok: true,
    mandant: { name: 'Beispiel GmbH' },
    akteur: { rechte: ['buchen', 'verwalten'] },
  }),
  fibuLesen: async (_seite: unknown, endpunkt: unknown) => ({
    ok: true,
    daten: h.antworten.get(endpunkt),
  }),
}));
vi.mock('../_components/fibu-frame', () => ({
  FibuFrame: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  FibuMandantZustand: () => null,
  FibuNoPermission: () => null,
  FibuNotSetUp: () => null,
  fibuRechte: () => ({ any: true, book: true, post: false, admin: true }),
}));
vi.mock('../einstellungen/settings-forms', () => ({
  BusinessUnitForm: () => null,
  MasterDataSyncForm: () => null,
  VatYearForm: () => null,
}));
vi.mock('../einstellungen/shop-forms', () => ({
  ShopAbrufForm: () => null,
  ShopAnbindungForm: () => null,
  ShopEntsperrenForm: () => null,
}));

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import FibuSettingsPage from '../einstellungen/page';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const KONTO = {
  id: 'a',
  label: 'Geschäftskonto',
  iban: 'DE00120300000000202051',
  ibanValid: false,
  bic: null,
  bankName: null,
  isDefault: true,
  archived: false,
  moneyAccountKey: null,
};
const OHNE_SHOP = { endpoint: null, cursor: null };

afterEach(() => cleanup());

async function zeige({ accounts = [] as unknown[], shop = OHNE_SHOP as unknown } = {}) {
  h.antworten.set(ENDPUNKTE.uebersichtLesen, { ledger: {}, units: [], vatYears: [] });
  h.antworten.set(ENDPUNKTE.bankkontenLesen, { accounts });
  h.antworten.set(ENDPUNKTE.shopStandLesen, shop);
  render(await FibuSettingsPage({ params: Promise.resolve({ id: MANDANT }) }));
}

describe('Bankkonten', () => {
  it('FP-A2-20: kennzeichnet eine ungültige IBAN und führt zur Pflege', async () => {
    await zeige({
      accounts: [
        KONTO,
        { ...KONTO, id: 'b', label: 'Sparkonto', ibanValid: true, isDefault: false },
      ],
    });
    const bereich = within(screen.getByRole('region', { name: 'Bankkonten' }));
    expect(bereich.getAllByText(/IBAN ungültig/)).toHaveLength(1);
    expect(bereich.getAllByRole('listitem')[0]?.textContent).toContain('IBAN ungültig');
    expect(
      bereich
        .getByRole('link', { name: 'taxone-Einstellungen des Mandanten' })
        .getAttribute('href'),
    ).toBe(`/staff/clients/${MANDANT}/taxone#bankkonten`);
  });
});
