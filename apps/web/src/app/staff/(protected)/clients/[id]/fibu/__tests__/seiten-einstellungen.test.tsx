// @vitest-environment jsdom
// Fachkatalog: FIBU-NACHWEIS-001
// Einstellungen der Buchhaltung: was die Seite aus den Antworten von fibu zeigt.
// FP-A2-20: Eine ungültige IBAN aus dem Bestand ist am Bankkonto gekennzeichnet, mit dem
// Weg zur Pflege (dort behebt die Kanzlei auch FP-A7-16). FP-A6-02: Der Rückstand beim
// Abruf der Rechnungsbelege steht bei der Shop-Anbindung.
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

describe('Shop-Anbindung', () => {
  const ENDPUNKT = {
    id: 'e',
    revision: 3,
    baseUrl: 'https://shop.example.test',
    expectedProducerEnv: 'test',
    hmacKeyIds: ['h1'],
    feedKeyIds: ['f1'],
    signerKeyIds: [],
    pageLimit: 100,
    active: true,
    updatedAt: '2026-12-20T08:00:00.000Z',
  };
  const zeigeBelege = async (belege?: Record<string, unknown>) => {
    await zeige({ shop: { endpoint: ENDPUNKT, cursor: null, ...(belege ? { belege } : {}) } });
    return screen.getByRole('region', { name: 'Shop-Anbindung' });
  };

  it('FP-A6-02: nennt fehlende Rechnungsbelege, ihr Alter und was zu tun ist', async () => {
    const bereich = await zeigeBelege({
      offen: 1_204,
      faellig: 1_100,
      abweichend: 2,
      // 23:30 UTC ist in Berlin schon der nächste Tag.
      aeltesterSeit: '2026-12-19T23:30:00.000Z',
    });
    expect(bereich.textContent).toContain('1.204 Rechnungen ohne vollständige Belege');
    expect(bereich.textContent).toContain('älteste empfangen am 20.12.2026');
    expect(bereich.textContent).toContain('1.100 beim nächsten Abruf');
    expect(bereich.textContent).toContain('104 nach einer Wartezeit');
    expect(bereich.textContent).toContain('Bei 2 Rechnungen');
    expect(bereich.textContent).toContain('passt nicht zur Rechnung');
  });

  it('ohne Rückstand oder ohne Angabe von fibu keine Warnung', async () => {
    const leer = { offen: 0, faellig: 0, abweichend: 0, aeltesterSeit: null };
    expect((await zeigeBelege(leer)).textContent).toContain('Alle Belege sind abgerufen.');
    cleanup();
    expect((await zeigeBelege()).textContent).not.toContain('Belege');
    cleanup();
    const eine = { offen: 1, faellig: 1, abweichend: 0, aeltesterSeit: '2026-12-20T08:00:00.000Z' };
    const text = (await zeigeBelege(eine)).textContent;
    expect(text).toContain('1 Rechnung ohne vollständige Belege');
    expect(text).not.toContain('Wartezeit');
    expect(text).not.toContain('passt nicht');
  });
});
