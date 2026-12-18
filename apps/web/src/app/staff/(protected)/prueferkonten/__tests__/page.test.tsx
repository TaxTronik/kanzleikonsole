// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-STAFF-PERMISSION-001
//
// E18 (K-R17): /staff/prueferkonten ruft ohne FIBU_AUDITOR_MANAGE notFound(),
// bevor sie irgendetwas liest – auch mit FIBU_ADMIN. Mit dem Recht oder als
// Leitung zeigt sie nur die Prüferkonten des Tenants mit Status, zweitem Faktor
// und Bedienelementen. Datumsangaben in Kanzleizeit: Die letzte Anmeldung um
// 23:30 UTC am 31.12.2026 ist in Berlin schon der 01.01.2027.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: { user: {} as Record<string, unknown> },
  liste: vi.fn(),
  kontext: vi.fn(),
}));

class NichtGefunden extends Error {}

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NichtGefunden('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.kontext(ctx);
    return fn({});
  },
}));
vi.mock('@/server/fibu/prueferkonto-verwaltung', () => ({ prueferkontenListeTx: m.liste }));
vi.mock('../actions', () => ({
  prueferkontoAktivSetzenAction: vi.fn(),
  prueferkontoZugangNeuAction: vi.fn(),
}));

import PrueferkontenPage from '../page';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';

function sitzung(roles: string[], permissions: string[]) {
  m.session = { user: { tenantId: TENANT, staffId: STAFF, roles, permissions } };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.liste.mockResolvedValue([
    {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Erika Beispiel',
      email: 'pruefer@finanzamt.example',
      aktiv: true,
      zweiterFaktor: true,
      letzteAnmeldung: new Date('2026-12-31T23:30:00.000Z'),
      angelegt: new Date('2026-12-01T08:00:00.000Z'),
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Max Mustermann',
      email: 'max@finanzamt.example',
      aktiv: false,
      zweiterFaktor: false,
      letzteAnmeldung: null,
      angelegt: new Date('2026-12-02T08:00:00.000Z'),
    },
  ]);
});

afterEach(cleanup);

describe('/staff/prueferkonten', () => {
  it('ohne das Recht: notFound(), ohne zu lesen – auch mit FIBU_ADMIN', async () => {
    for (const permissions of [[], ['FIBU_ADMIN', 'FIBU_BOOK', 'FIBU_POST']]) {
      sitzung(['EMPLOYEE'], permissions);
      await expect(PrueferkontenPage()).rejects.toBeInstanceOf(NichtGefunden);
    }
    expect(m.liste).not.toHaveBeenCalled();
    expect(m.kontext).not.toHaveBeenCalled();
  });

  it('mit dem Recht: Liste des Tenants mit Status, zweitem Faktor und Aktionen', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_AUDITOR_MANAGE']);
    render(await PrueferkontenPage());
    expect(m.kontext).toHaveBeenCalledWith({
      tenantId: TENANT,
      actorId: STAFF,
      actorType: 'STAFF',
    });
    expect(m.liste).toHaveBeenCalledWith({}, TENANT);
    const zeilen = screen.getAllByRole('row').slice(1);
    expect(zeilen).toHaveLength(2);
    const [erste, zweite] = zeilen as [HTMLElement, HTMLElement];
    expect(within(erste).getByText('Erika Beispiel')).toBeTruthy();
    expect(within(erste).getByText('Aktiv')).toBeTruthy();
    expect(within(erste).getByText('Passwort + 2FA')).toBeTruthy();
    // 23:30 UTC am 31.12.2026 ist in Berlin der 01.01.2027.
    expect(within(erste).getByText('01.01.27')).toBeTruthy();
    expect(within(erste).queryByText('31.12.26')).toBeNull();
    expect(within(erste).getByRole('button', { name: 'Sperren' })).toBeTruthy();
    expect(within(zweite).getByText('Gesperrt')).toBeTruthy();
    expect(within(zweite).getByText('Einrichtung offen')).toBeTruthy();
    expect(within(zweite).getByRole('button', { name: 'Entsperren' })).toBeTruthy();
    expect(within(zweite).getByRole('button', { name: 'Zugang neu vergeben' })).toBeTruthy();
  });

  it('Leitung ohne Einzelrecht: Seite sichtbar', async () => {
    for (const rolle of ['ADMIN', 'PARTNER']) {
      cleanup();
      sitzung([rolle], []);
      render(await PrueferkontenPage());
      expect(screen.getByRole('heading', { name: 'Prüferkonten' }), rolle).toBeTruthy();
    }
  });

  it('ohne Prüferkonten: Hinweis statt Tabelle', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_AUDITOR_MANAGE']);
    m.liste.mockResolvedValue([]);
    render(await PrueferkontenPage());
    expect(screen.getByText('Noch keine Prüferkonten.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
