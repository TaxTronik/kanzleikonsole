// Fachkatalog: ACCESS-SEARCH-SCOPE-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  rateLimit: vi.fn(),
  readModules: vi.fn(),
  clientAccess: vi.fn(),
  withTenantContext: vi.fn(),
  client: vi.fn(),
  request: vi.fn(),
  document: vi.fn(),
  invoice: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: m.staffAuth }));
vi.mock('@/server/rate-limit', () => ({ checkStaffSearchLimit: m.rateLimit }));
vi.mock('@/server/settings/modules', () => ({ readModules: m.readModules }));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: m.clientAccess }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));

import { GET } from '../route';

// OPEN-Regel eines Nicht-Admins (Form wie accessibleClientsWhereFor).
const access = {
  OR: [{ vertraulich: false }, { responsibilities: { some: { staffId: 'staff-1' } } }],
};

const request = (q = 'muster') =>
  ({ nextUrl: { searchParams: new URLSearchParams({ q }) } }) as never;

/** Aufrufe der Kandidatenfunktion: [Kategorie, Begriff, Blockgröße, Offset]. */
function candidateCalls(): unknown[][] {
  return m.queryRaw.mock.calls
    .filter(([strings]) => (strings as string[]).join('?').includes('staff_search_candidates'))
    .map(([, ...values]) => values);
}

describe('GET /api/staff/search — Modul- und Mandanten-Gates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.staffAuth.mockResolvedValue({
      user: { tenantId: 'tenant-1', staffId: 'staff-1' },
    });
    m.rateLimit.mockResolvedValue({ ok: true });
    m.clientAccess.mockResolvedValue(access);
    m.client.mockResolvedValue([]);
    m.request.mockResolvedValue([]);
    m.document.mockResolvedValue([]);
    m.invoice.mockResolvedValue([]);
    // Stufe 1: je Kategorie eine Kandidaten-ID; KB-Abfrage leer.
    m.queryRaw.mockImplementation(async (strings: string[], ...values: unknown[]) =>
      strings.join('?').includes('staff_search_candidates') ? [{ id: `${values[0]}-1` }] : [],
    );
    m.withTenantContext.mockImplementation(async (_ctx, fn) =>
      fn({
        client: { findMany: m.client },
        request: { findMany: m.request },
        document: { findMany: m.document },
        invoice: { findMany: m.invoice },
        $queryRaw: m.queryRaw,
      }),
    );
  });

  it('fragt Rechnungen bei invoiceMode=OFF nicht ab', async () => {
    m.readModules.mockResolvedValue({ invoiceMode: 'OFF', knowledge: false });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(m.invoice).not.toHaveBeenCalled();
    expect(candidateCalls().map(([kind]) => kind)).not.toContain('invoice');
    await expect(response.json()).resolves.toEqual({ count: 0, results: [], limited: false });
  });

  it('lädt nur Kandidaten-IDs, mit Sichtbarkeitsregel und unverändertem Suchfilter', async () => {
    m.readModules.mockResolvedValue({ invoiceMode: 'EXTERNAL', knowledge: false });

    await GET(request('50%_x'));

    // Stufe 1 bekommt den rohen Begriff; das Escaping übernimmt die Funktion.
    expect(candidateCalls()).toEqual(
      ['client', 'request', 'document', 'invoice'].map((kind) => [kind, '50%_x', 200, 0]),
    );
    const contains = { contains: '50\\%\\_x', mode: 'insensitive' };
    expect(m.client.mock.calls[0]![0].where).toEqual({
      id: { in: ['client-1'] },
      AND: [
        access,
        {
          OR: [
            { name: contains },
            { datevNo: contains },
            { addisonNo: contains },
            { vatId: contains },
          ],
        },
      ],
    });
    expect(m.request.mock.calls[0]![0].where).toEqual({
      AND: [
        { id: { in: ['request-1'] }, OR: [{ title: contains }, { description: contains }] },
        { client: access },
      ],
    });
    expect(m.invoice.mock.calls[0]![0].where).toEqual({
      AND: [
        { id: { in: ['invoice-1'] }, OR: [{ number: contains }, { subject: contains }] },
        { client: access },
      ],
    });
    expect(m.document.mock.calls[0]![0].where).toEqual({
      id: { in: ['document-1'] },
      title: contains,
      deletedAt: null,
      OR: [{ clientId: null }, { client: access }],
    });
    for (const query of [m.client, m.request, m.document, m.invoice]) {
      expect(query.mock.calls[0]![0].take).toBe(6);
    }
  });

  it('hängt für Admin/Partner (Regel `{}`) keinen Mandantenfilter an', async () => {
    m.readModules.mockResolvedValue({ invoiceMode: 'EXTERNAL', knowledge: false });
    m.clientAccess.mockResolvedValue({});

    await GET(request());

    for (const query of [m.request, m.invoice, m.document]) {
      const where = query.mock.calls[0]![0].where;
      expect(where).not.toHaveProperty('client');
      expect(where).not.toHaveProperty('clientId');
      expect(where).not.toHaveProperty('AND');
    }
    expect(m.document.mock.calls[0]![0].where).not.toHaveProperty('OR');
  });

  it('beschreibt Status und Klassifizierung mit den Bezeichnungen der Oberfläche', async () => {
    m.readModules.mockResolvedValue({ invoiceMode: 'IN_APP', knowledge: false });
    const clientId = 'c1';
    m.client
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: clientId, name: 'Max Beispiel GmbH' }]);
    m.request.mockResolvedValue([{ id: 'a', title: 'Belege', status: 'IN_PROGRESS', clientId }]);
    m.invoice.mockResolvedValue([
      { id: 'r', number: 'RE-2026-0001', subject: 'Beratung', status: 'OVERDUE', clientId },
    ]);
    m.document.mockResolvedValue([
      { id: 'd', title: 'Vertrag', classification: 'GOBD_CONTRACT', clientId },
      { id: 'e', title: 'Vorlage', classification: 'GENERAL', clientId: null },
    ]);

    const { results } = (await (await GET(request())).json()) as {
      results: Array<{ subtitle: string }>;
    };

    expect(results.map((r) => r.subtitle)).toEqual([
      'Anforderung · Max Beispiel GmbH · In Bearbeitung',
      'Rechnung · Max Beispiel GmbH · Überfällig',
      'Dokument · Max Beispiel GmbH · GoBD Vertrag',
      'Dokument · kein Mandant · Allgemein',
    ]);
    // Die Namen aller Kategorien kommen mit einer Abfrage.
    expect(m.client).toHaveBeenCalledTimes(2);
    expect(m.client).toHaveBeenLastCalledWith({
      where: { id: { in: [clientId] } },
      select: { id: true, name: true },
    });
  });

  it.each([
    [5, false],
    [6, true],
  ])('%i passende Mandanten: fünf in der Liste, weitere genannt: %s', async (treffer, limited) => {
    m.readModules.mockResolvedValue({ invoiceMode: 'OFF', knowledge: false });
    m.client.mockImplementation(async ({ take }: { take: number }) =>
      Array.from({ length: treffer }, (_, i) => ({ id: `c${i}`, name: 'Muster GmbH' })).slice(
        0,
        take,
      ),
    );

    await expect((await GET(request())).json()).resolves.toMatchObject({ count: 5, limited });
  });

  it('fragt ohne Kandidaten keine Detaildaten ab', async () => {
    m.readModules.mockResolvedValue({ invoiceMode: 'EXTERNAL', knowledge: false });
    m.queryRaw.mockResolvedValue([]);

    const response = await GET(request());

    for (const query of [m.client, m.request, m.document, m.invoice]) {
      expect(query).not.toHaveBeenCalled();
    }
    await expect(response.json()).resolves.toEqual({ count: 0, results: [], limited: false });
  });
});
