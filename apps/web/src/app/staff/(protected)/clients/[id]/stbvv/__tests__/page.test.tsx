// @vitest-environment jsdom
// Fachkatalog: STBVV-CALCULATION-001
//
// Eine Kalkulation wird genau einmal übernommen. Nach einem Storno muss die Seite
// den Stand der übernommenen Rechnung nennen und die Neuausstellung über eine
// Kopie der Kalkulation ermöglichen.
import { STBVV_VERSION, calculateStbvv, type FeeCalculationInput } from '@taxtronik/tax';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  quotes: vi.fn(),
  speichern: vi.fn(),
  uebernehmen: vi.fn(),
  darf: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  unstable_rethrow: vi.fn(),
  unstable_isUnrecognizedActionError: () => false,
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      client: { findUnique: async () => ({ id: 'mandant', name: 'Max Beispiel GmbH' }) },
      stbvvQuote: {
        count: async () => (await m.quotes()).length,
        findMany: m.quotes,
        findFirst: async ({ where }: { where: { id: string } }) =>
          (await m.quotes()).find((row: { id: string }) => row.id === where.id) ?? null,
      },
      staffUser: { findMany: async () => [{ id: 'person', fullName: 'Anna Muster' }] },
    }),
}));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'kanzlei', staffId: 'person' } }),
}));
vi.mock('@/server/auth/rbac', () => ({
  assertClientAccessTx: vi.fn(),
  hasStaffPermission: m.darf,
}));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: async () => ({ invoiceMode: 'IN_APP' }),
}));
vi.mock('../../../../stbvv/actions', () => ({
  saveStbvvQuoteAction: m.speichern,
  createStbvvDraftAction: m.uebernehmen,
}));

import { STAFF_PERMISSIONS } from '@/lib/staff-permissions';
import ClientStbvvPage from '../page';

const QUOTE = '11111111-1111-4111-8111-111111111111';
const inputs: FeeCalculationInput = {
  lawVersion: STBVV_VERSION,
  currentLawConfirmed: true,
  matterReviewConfirmed: true,
  lines: [
    {
      id: 'beratung',
      feeId: '21-1',
      matter: 'Einkommensteuer 2025',
      rate: 5,
      rawValue: 8000,
      quantity: 1,
      justification: 'Rahmenwahl zur Beratung geprüft.',
    },
    {
      id: 'erklaerung',
      feeId: '24-1-1',
      matter: 'Einkommensteuer 2025',
      rate: 2.5,
      rawValue: 12500.5,
      quantity: 1,
      justification: 'Summe der Einkünfte geprüft.',
      creditFromLineId: 'beratung',
    },
  ],
  expenses: [
    {
      id: 'post',
      matter: 'Einkommensteuer 2025',
      kind: 'POST_PERCENT',
      justification: 'Pauschale statt Einzelnachweis.',
    },
  ],
  vatRate: 0,
  vatExemptionReason: 'steuerfrei (Testwert)',
};

function quote(status: string | null, over: Partial<FeeCalculationInput> = {}) {
  return {
    id: QUOTE,
    title: 'Honorar 2025',
    lawVersion: STBVV_VERSION,
    createdAt: new Date('2026-09-06T10:00:00Z'),
    createdBy: 'person',
    inputs: { ...inputs, ...over },
    result: calculateStbvv(inputs),
    invoiceExport: status && {
      invoiceId: 'rechnung-1',
      invoice: { number: '2026-0042', status },
    },
  };
}

async function seite(search: Record<string, string> = {}) {
  return render(
    await ClientStbvvPage({
      params: Promise.resolve({ id: 'mandant' }),
      searchParams: Promise.resolve(search),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.darf.mockReturnValue(true);
  m.speichern.mockResolvedValue({ ok: true });
  m.uebernehmen.mockResolvedValue({ ok: true, invoiceId: 'rechnung-2' });
});

describe('Gebührenkalkulationen eines Mandats', () => {
  it.each([
    ['CANCELLED', 'Storniert'],
    ['DRAFT', 'Entwurf'],
    ['SENT', 'Versendet'],
  ])('nennt am Link den Stand der übernommenen Rechnung (%s)', async (status, label) => {
    m.quotes.mockResolvedValue([quote(status)]);
    await seite();
    const link = screen.getByRole('link', { name: 'Übernommene Rechnung 2026-0042' });
    expect(link.getAttribute('href')).toBe('/staff/invoices/rechnung-1');
    expect(link.parentElement!.textContent).toContain(label);
    // Die einmalige Übernahme bleibt: kein zweites Übernahmeformular.
    expect(screen.queryByRole('button', { name: /Rechnungsentwurf übernehmen/ })).toBeNull();
  });

  it('nennt die bearbeitende Person mit Namen', async () => {
    m.quotes.mockResolvedValue([quote(null), { ...quote(null), id: 'q-2', createdBy: 'fehlt' }]);
    await seite();
    const zeilen = screen.getAllByText(/^06\.09\.2026/).map((el) => el.textContent);
    expect(zeilen).toEqual([
      expect.stringMatching(/ · Bearbeitung: Anna Muster$/),
      expect.stringMatching(/ · Bearbeitung: unbekannte Person$/),
    ]);
  });

  it('nennt ohne Recht die Voraussetzungen der Übernahme in Worten', async () => {
    m.quotes.mockResolvedValue([quote(null)]);
    m.darf.mockReturnValue(false);
    const { container } = await seite();
    const recht = STAFF_PERMISSIONS.find((p) => p.key === 'INVOICE_MANAGE')!.short;
    expect(container.textContent).toContain(
      `Die Übernahme in eine Rechnung erfordert den Rechnungsmodus „In-App“ und das Einzelrecht „${recht}“.`,
    );
    expect(container.textContent).not.toMatch(/IN_APP|INVOICE_MANAGE/);
  });

  it('bietet die Kopie nur mit dem Recht zum Speichern an', async () => {
    m.quotes.mockResolvedValue([quote('CANCELLED')]);
    const { unmount } = await seite();
    expect(
      screen.getByRole('link', { name: 'Als neue Kalkulation kopieren' }).getAttribute('href'),
    ).toBe(`/staff/clients/mandant/stbvv?kopie=${QUOTE}#neue-kalkulation`);
    unmount();
    m.darf.mockReturnValue(false);
    await seite();
    expect(screen.queryByRole('link', { name: 'Als neue Kalkulation kopieren' })).toBeNull();
  });

  it('speichert die Kopie mit denselben Eingaben, aber erst nach neuer Bestätigung', async () => {
    m.quotes.mockResolvedValue([quote('CANCELLED')]);
    await seite({ kopie: QUOTE });
    const rechtsstand = screen.getByRole<HTMLInputElement>('checkbox', {
      name: /^Aktueller Rechtsstand/,
    });
    const pruefung = screen.getByRole<HTMLInputElement>('checkbox', { name: /^Gegenstandswerte/ });
    expect([rechtsstand.checked, pruefung.checked]).toEqual([false, false]);
    const speichern = screen.getByRole('button', { name: 'Im Mandat speichern' });
    fireEvent.click(speichern);
    expect(m.speichern).not.toHaveBeenCalled();

    fireEvent.click(rechtsstand);
    fireEvent.click(pruefung);
    fireEvent.click(speichern);
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern).toHaveBeenCalledWith('mandant', 'Honorar 2025', inputs);
  });

  it('nennt Positionen, deren Gebührentatbestand der aktuelle Katalog nicht kennt', async () => {
    const [beratung] = inputs.lines;
    m.quotes.mockResolvedValue([
      quote('CANCELLED', { lines: [beratung!, { ...inputs.lines[1]!, feeId: 'entfallen' }] }),
    ]);
    await seite({ kopie: QUOTE });
    expect(screen.getByText(/1 Position .* nicht übernommen/)).toBeTruthy();
    expect(screen.getAllByRole('group', { name: /^Position / })).toHaveLength(1);
  });

  it.each([{}, { kopie: 'unbekannt' }])(
    'öffnet ohne Vorlage ein leeres Formular (%o)',
    async (q) => {
      m.quotes.mockResolvedValue([quote(null)]);
      await seite(q as Record<string, string>);
      expect(screen.queryAllByRole('group', { name: /^Position / })).toHaveLength(0);
    },
  );
});

describe('Übernahme als Rechnungsentwurf', () => {
  it('fragt den Leistungszeitraum ab und nennt die Prüfung vor dem Versand', async () => {
    m.quotes.mockResolvedValue([quote(null)]);
    await seite();
    expect(screen.getByText(/Vor dem Versand .*Vorschüsse und Angemessenheit prüfen/)).toBeTruthy();
    const setze = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    setze('Rechnungsdatum', '2026-10-05');
    setze('Fälligkeit', '2026-10-19');
    setze('Leistung von', '2026-07-01');
    setze('Leistung bis', '2026-09-30');
    fireEvent.click(screen.getByRole('button', { name: 'Als neuen Rechnungsentwurf übernehmen' }));
    await waitFor(() =>
      expect(m.uebernehmen).toHaveBeenCalledWith(
        'mandant',
        QUOTE,
        '2026-10-05',
        '2026-10-19',
        '2026-07-01',
        '2026-09-30',
      ),
    );
  });
});
