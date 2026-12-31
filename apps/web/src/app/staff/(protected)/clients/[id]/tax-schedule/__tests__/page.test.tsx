// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 't', staffId: 's' } }),
}));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => undefined }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ client: { findUnique: m.client }, taxScheduleConfig: { findMany: async () => [] } }),
}));
vi.mock('../tax-schedule-form', () => ({ TaxScheduleForm: () => null }));

import ClientTaxSchedulePage from '../page';

const seite = async (client: Record<string, unknown>) => {
  m.client.mockResolvedValue({
    id: 'c',
    name: 'Max Beispiel GmbH',
    allowActive: true,
    mandateEndedAt: null,
    ...client,
  });
  return renderToStaticMarkup(
    await ClientTaxSchedulePage({ params: Promise.resolve({ id: 'c' }) }),
  );
};

describe('Hinweise über dem Terminplan', () => {
  beforeEach(() => m.client.mockReset());

  it('laufendes Mandat: kein Hinweis', async () => {
    const html = await seite({});
    expect(html).not.toContain('Das Mandat ist beendet');
    expect(html).not.toContain('nicht GwG-freigeschaltet');
  });

  it('beendetes Mandat: neue Termine entstehen nicht, auch ohne GwG-Freigabe nur ein Hinweis', async () => {
    for (const allowActive of [true, false]) {
      const html = await seite({ allowActive, mandateEndedAt: new Date('2026-11-30T09:00:00Z') });
      expect(html).toContain('Das Mandat ist beendet. Es entstehen keine neuen Termine.');
      expect(html).not.toContain('nicht GwG-freigeschaltet');
    }
  });

  it('fehlende GwG-Freigabe: bisheriger Hinweis', async () => {
    expect(await seite({ allowActive: false })).toContain('nicht GwG-freigeschaltet');
  });
});
