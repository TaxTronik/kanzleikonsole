// Fachkatalog: REQ-LIFECYCLE-001
// Formularliste im Portal: Sie lädt nur, was sie anzeigt (keine Antworten, kein
// Formularschema), zeigt alle offenen Formulare und blättert die erledigten.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: { formSubmission: { findMany: vi.fn(), count: vi.fn() } },
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant-1', contactId: 'contact-1', clientId: 'client-1' },
  }),
}));
vi.mock('@/server/settings/portal-module-page', () => ({ requirePortalModulePage: vi.fn() }));
vi.mock('@/server/settings/instanz-name', () => ({ readInstanzName: async () => 'Kanzlei' }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run(h.tx),
}));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalFormsPage from '../page';

const form = (id: string, status: string, requestStatus?: string) => ({
  id,
  name: `Fragebogen ${id}`,
  status,
  createdAt: new Date('2026-10-01T08:00:00.000Z'),
  submittedAt: status === 'SUBMITTED' ? new Date('2026-10-05T08:00:00.000Z') : null,
  requestId: requestStatus ? `anforderung-${id}` : null,
  requests: requestStatus ? [{ id: `anforderung-${id}`, status: requestStatus }] : [],
});
const page = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await underPortalLayout(PortalFormsPage({ searchParams: Promise.resolve(params) })),
  );

describe('Formulare im Portal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.tx.formSubmission.findMany.mockImplementation(async ({ where }) =>
      'status' in where
        ? [form('offen', 'DRAFT', 'OPEN'), form('gesperrt', 'PENDING', 'CLOSED')]
        : [form('fertig', 'SUBMITTED'), form('gesperrt', 'PENDING', 'CLOSED')],
    );
    h.tx.formSubmission.count.mockResolvedValue(60);
  });

  it('lädt nur die angezeigten Spalten', async () => {
    await page();
    const columns = new Set(
      h.tx.formSubmission.findMany.mock.calls.flatMap(([query]) => {
        expect(query.include).toBeUndefined();
        expect(query.where.clientId).toBe('client-1');
        return Object.keys(query.select);
      }),
    );
    expect([...columns].sort()).toEqual([
      'createdAt',
      'id',
      'name',
      'requestId',
      'requests',
      'status',
      'submittedAt',
    ]);
  });

  it('zeigt alle offenen und eine Seite der abgeschlossenen Formulare', async () => {
    const html = await page({ erledigt: '1', page: '2' });
    expect(html).toContain('Offene Formulare (1)');
    expect(html).toContain('60 abgeschlossene Formulare');
    expect(html).toContain('<details open="">');
    expect(html).toContain('26–50 von 60');
    expect(html).toContain('href="/portal/forms?erledigt=1&amp;page=3"');
    const [open, done] = h.tx.formSubmission.findMany.mock.calls.map(([query]) => query);
    expect(open.take).toBeUndefined();
    expect(done).toMatchObject({
      where: {
        clientId: 'client-1',
        OR: [{ status: { in: ['SUBMITTED', 'REVIEWED'] } }, { id: { in: ['gesperrt'] } }],
      },
      take: 25,
      skip: 25,
    });
  });

  it('bleibt ohne Formulare bei dem Hinweis', async () => {
    h.tx.formSubmission.findMany.mockResolvedValue([]);
    h.tx.formSubmission.count.mockResolvedValue(0);
    const html = await page();
    expect(html).toContain('Aktuell keine offenen Formulare.');
    expect(html).not.toContain('<details');
  });
});
