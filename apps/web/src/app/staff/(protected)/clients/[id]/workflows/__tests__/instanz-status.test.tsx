// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Detailseite einer Instanz: Jeder Status hat eine eigene deutsche Bezeichnung,
// ein pausierter oder abgebrochener Workflow erscheint nicht als erledigt.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ instanz: vi.fn() }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: vi.fn() }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      workflowInstance: { findUnique: h.instanz },
      staffUser: { findMany: async () => [{ id: 'staff-1', fullName: 'Anna Muster' }] },
    }),
}));

import WorkflowInstanceDetail from '../[instanceId]/page';

async function kopf(status: string, completedAt: Date | null) {
  h.instanz.mockResolvedValue({
    id: '00000000-0000-4000-8000-000000000001',
    clientId: 'client-1',
    name: 'Jahresabschluss',
    status,
    startedAt: new Date('2026-12-01T09:00:00.000Z'),
    startedByStaff: 'staff-1',
    completedAt,
    notes: null,
    client: { id: 'client-1', name: 'Max Beispiel GmbH' },
    template: null,
    items: [],
  });
  return renderToStaticMarkup(
    await WorkflowInstanceDetail({
      params: Promise.resolve({
        id: 'client-1',
        instanceId: '00000000-0000-4000-8000-000000000001',
      }),
    }),
  );
}

describe('Status auf der Detailseite', () => {
  const ende = new Date('2026-12-10T09:00:00.000Z');
  it.each([
    ['ACTIVE', null, 'Laufend', false],
    ['PAUSED', null, 'Pausiert', false],
    ['COMPLETED', ende, 'Abgeschlossen', true],
    ['CANCELLED', ende, 'Abgebrochen', false],
  ] as const)('%s', async (status, completedAt, bezeichnung, erledigt) => {
    const html = await kopf(status, completedAt);
    const abzeichen = html.match(/<span class="(badge-[a-z]+)[^>]*>(.*?)<\/span>/)!;
    expect(abzeichen[2]!.replace(/<[^>]*>/g, '')).toBe(bezeichnung);
    expect(abzeichen[1] === 'badge-green').toBe(erledigt);
    expect(html).not.toContain('PAUSED');
    expect(html.includes('Erledigt:')).toBe(erledigt);
  });
});
