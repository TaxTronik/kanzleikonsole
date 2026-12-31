// Fachkatalog: ACCESS-SEARCH-SCOPE-001
// Review-Befund F-14: Die Spalte „Dokumente“ der Mandantenliste zählt wie das
// Cockpit (aktive Dokumente) und der CSV-Export keine Papierkorb-Dokumente mit.

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: {
    client: { findMany: vi.fn(), count: vi.fn() },
    document: { groupBy: vi.fn() },
    clientContact: { groupBy: vi.fn() },
    gwgCheck: { groupBy: vi.fn() },
    gwgOnboardingInvite: { groupBy: vi.fn() },
    powerOfAttorney: { groupBy: vi.fn() },
    request: { groupBy: vi.fn() },
  },
}));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['STAFF'] },
  })),
}));
vi.mock('@/server/auth/rbac', () => ({
  hasStaffPermission: vi.fn(() => false),
  accessibleClientsWhereFor: vi.fn(async () => ({ OR: [{ vertraulich: false }] })),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (tx: typeof h.tx) => unknown) => fn(h.tx)),
}));
vi.mock('@/components/recent-clients', () => ({ RecentClients: () => null }));
vi.mock('@/components/saved-views', () => ({ SavedViews: () => null }));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));

import ClientsPage from '../page';

const CLIENT_ID = '01234567-89ab-4def-8abc-0123456789ab';
/** Onboarding abgeschlossen. */
const DONE_ID = '11234567-89ab-4def-8abc-0123456789ab';
const anzahl = (_all: number) => (_all ? [{ clientId: CLIENT_ID, _count: { _all } }] : []);

beforeEach(() => {
  vi.clearAllMocks();
  h.tx.document.groupBy.mockResolvedValue(anzahl(4));
  h.tx.clientContact.groupBy.mockResolvedValue(anzahl(1));
  h.tx.gwgCheck.groupBy.mockResolvedValue(anzahl(1));
  h.tx.gwgOnboardingInvite.groupBy.mockResolvedValue(anzahl(0));
  h.tx.powerOfAttorney.groupBy.mockResolvedValue(anzahl(0));
  h.tx.request.groupBy.mockResolvedValue(anzahl(2));
  h.tx.client.count.mockResolvedValue(1);
  h.tx.client.findMany.mockResolvedValue([
    {
      id: CLIENT_ID,
      name: 'Muster GmbH',
      kind: 'JURPERS',
      datevNo: '10001',
      addisonNo: null,
      allowActive: true,
      onboardingCompletedAt: null,
      priority: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      id: DONE_ID,
      name: 'Beispiel GmbH',
      kind: 'JURPERS',
      datevNo: '10002',
      addisonNo: null,
      allowActive: true,
      onboardingCompletedAt: new Date('2026-01-01T00:00:00.000Z'),
      priority: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    },
  ]);
});

describe('Mandantenliste — Dokumentzähler', () => {
  it.each([
    ['1000000000', 52, 50],
    ['0', 52, 0],
    ['2.5', 52, 0],
    ['2', 0, 0],
  ])('begrenzt Seite %s bereits bei der Datenabfrage für %i Treffer', async (page, count, skip) => {
    h.tx.client.count.mockResolvedValue(count);
    await ClientsPage({ searchParams: Promise.resolve({ page }) });
    expect(h.tx.client.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip, take: 50 }));
  });

  it('zählt nur nicht gelöschte Dokumente und zeigt den Zähler unverändert an', async () => {
    const html = renderToStaticMarkup(await ClientsPage({ searchParams: Promise.resolve({}) }));

    // Alle Zähler nur für die Mandanten dieser Seite, die für den Onboarding-Stand nur für
    // offene; die Liste selbst zählt nicht mit.
    const seite = { clientId: { in: [CLIENT_ID, DONE_ID] } };
    const where = (model: keyof typeof h.tx) =>
      (h.tx[model] as { groupBy: ReturnType<typeof vi.fn> }).groupBy.mock.calls.map(
        ([args]) => args.where,
      );
    expect(where('document')).toEqual([{ ...seite, deletedAt: null }]);
    expect(where('clientContact')).toEqual([{ ...seite, active: true }]);
    for (const model of ['gwgCheck', 'gwgOnboardingInvite', 'powerOfAttorney', 'request'] as const)
      expect(where(model)).toEqual([{ clientId: { in: [CLIENT_ID] } }]);
    expect(h.tx.client.findMany.mock.calls[0]![0].select).not.toHaveProperty('_count');
    expect(html).toContain('<td class="px-6 py-3 text-secondary">4</td>');
  });

  it('zählt für den Onboarding-Stand nichts, wenn alle Mandanten fertig sind', async () => {
    const [, done] = await h.tx.client.findMany();
    h.tx.client.findMany.mockResolvedValue([done]);

    const html = renderToStaticMarkup(await ClientsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain('Beispiel GmbH');
    for (const model of ['gwgCheck', 'gwgOnboardingInvite', 'powerOfAttorney', 'request'] as const)
      expect(h.tx[model].groupBy).not.toHaveBeenCalled();
  });
});
