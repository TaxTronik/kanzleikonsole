// Fachkatalog: ACCESS-CLIENT-MODE-001, REQ-LIFECYCLE-001
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { request, requestResponse } = vi.hoisted(() => ({
  request: { findMany: vi.fn(), count: vi.fn() },
  requestResponse: { groupBy: vi.fn(async (_args: unknown): Promise<unknown[]> => []) },
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ request, requestResponse }),
}));
vi.mock('@/server/request-creation-options', () => ({
  readRequestCreationOptionsTx: async () => ({ requestTemplates: [], requestFormTemplates: [] }),
}));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('../bulk-toolbar', () => ({ BulkToolbar: () => null }));

import RequestsOverviewPage from '../page';

describe('Anforderungsliste', () => {
  it('fragt die letzte vorhandene Seite ab und zeigt die tatsächlich geladene Zeile', async () => {
    request.count.mockResolvedValue(51);
    requestResponse.groupBy.mockResolvedValueOnce([{ requestId: 'request', _count: { _all: 7 } }]);
    request.findMany.mockResolvedValue([
      {
        id: 'request',
        status: 'OPEN',
        title: 'Letzter Treffer',
        priority: 'NORMAL',
        dueAt: null,
        client: { id: 'client', name: 'Beispiel' },
      },
    ]);
    const html = renderToStaticMarkup(
      await RequestsOverviewPage({ searchParams: Promise.resolve({ page: '10000000' }) }),
    );
    expect(request.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 50, take: 50 }),
    );
    // Antworten zählt die Seite nur für die geladenen Zeilen, nicht über den Bestand.
    expect(requestResponse.groupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { requestId: { in: ['request'] } } }),
    );
    expect(html).toContain('<td class="px-6 py-3 text-secondary">7</td>');
    expect(html).toContain('Letzter Treffer');
    expect(html).toContain('51–51 von 51');
  });

  it('übernimmt vom Dashboard offene und in Bearbeitung befindliche Anforderungen bis zum CSV-Export', async () => {
    request.count.mockResolvedValue(0);
    request.findMany.mockResolvedValue([]);
    const html = renderToStaticMarkup(
      await RequestsOverviewPage({ searchParams: Promise.resolve({ status: 'OUTSTANDING' }) }),
    );
    const where = { status: { in: ['OPEN', 'IN_PROGRESS'] } };
    expect(request.count).toHaveBeenLastCalledWith({ where });
    expect(request.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where }));
    expect(html).toContain('href="/api/staff/requests/export?status=OUTSTANDING"');
    expect(html).toContain('Offen und in Bearbeitung');
  });

  it('liefert für einen leeren gefilterten Bestand Offset null', async () => {
    request.count.mockResolvedValue(0);
    request.findMany.mockResolvedValue([]);
    const html = renderToStaticMarkup(
      await RequestsOverviewPage({ searchParams: Promise.resolve({ mine: '1', page: '2' }) }),
    );
    expect(request.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        skip: 0,
        where: { client: { responsibilities: { some: { staffId: 'staff' } } } },
      }),
    );
    expect(html).toContain('Keine Anforderungen gefunden.');
  });
});
