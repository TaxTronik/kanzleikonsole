// Fachkatalog: CLIENT-ASSISTANCE-001, ACCESS-CLIENT-MODE-001, ACCESS-STAFF-PERMISSION-001
import type { StaffSession } from '@/server/auth/staff';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  session: {} as StaffSession,
  findFirst: vi.fn(),
  access: vi.fn(async () => ({ id: { in: ['visible'] } })),
}));
vi.mock('@/server/actions/staff-action', () => ({
  staffActionGuard: async () => ({
    ok: true,
    staffId: 'staff-test',
    tenantId: 'tenant-test',
    session: fixture.session,
    ctx: { tenantId: 'tenant-test', actorId: 'staff-test', actorType: 'STAFF' },
  }),
}));
vi.mock('@/server/actions/portal-action', () => ({ portalActionGuard: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/server/auth/rbac', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/auth/rbac')>()),
  accessibleClientsWhereFor: fixture.access,
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ expenseAssistance: true, clientProcedures: true }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ client: { findFirst: fixture.findFirst } }),
}));
vi.mock('@/server/client-assistance/service', () => ({
  withAssistance: vi.fn(),
  assistanceDocumentWhere: vi.fn(),
}));
vi.mock('@/components/client-assistance-form', () => ({ ClientAssistanceForm: () => null }));
vi.mock('@/components/action-form', () => ({ ActionForm: () => null }));
import { withAssistance } from '@/server/client-assistance/service';
import { ActionError, ForbiddenError } from '@/server/auth/rbac';
import { AssistancePage } from '../assistance-page';

async function renderPage(search: Record<string, string> = {}) {
  const action = async () => ({ ok: true });
  return renderToStaticMarkup(
    await AssistancePage({
      surface: 'staff',
      search,
      saveAction: action,
      archiveAction: action,
      reimportAction: action,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fixture.session = {
    expires: '2099-01-01T00:00:00.000Z',
    user: {
      id: 'staff-test',
      email: 'staff@example.test',
      name: 'Testkonto',
      fullName: 'Testkonto',
      tenantId: 'tenant-test',
      staffId: 'staff-test',
      roles: ['EMPLOYEE'],
      permissions: [],
    },
  };
  fixture.findFirst.mockResolvedValue(null);
});

describe('Assistenten mit ungültiger Mandantenkennung', () => {
  it('zeigt wie ohne Kennung die Mandantenauswahl', async () => {
    fixture.findFirst.mockResolvedValue({ id: 'visible' });
    const auswahl = await renderPage();
    expect(auswahl).toContain('name="clientId"');
    expect(await renderPage({ clientId: 'keine-kennung' })).toBe(auswahl);
    expect(vi.mocked(withAssistance)).not.toHaveBeenCalled();
  });

  it('erklärt gesperrte und beendete Mandate statt mit der Fehlerseite abzubrechen', async () => {
    const clientId = '00000000-0000-4000-8000-000000000001';
    vi.mocked(withAssistance).mockRejectedValueOnce(new ForbiddenError());
    await expect(renderPage({ clientId })).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    vi.mocked(withAssistance).mockRejectedValueOnce(new ActionError('Mandat nicht aktiv.'));
    expect(await renderPage({ clientId })).toContain('role="alert"');
    vi.mocked(withAssistance).mockRejectedValueOnce(new Error('Datenbank nicht erreichbar'));
    await expect(renderPage({ clientId })).rejects.toThrow('Datenbank nicht erreichbar');
  });
});

describe('Assistenten ohne zugänglichen Mandanten', () => {
  it('erklärt die Voraussetzung ohne leere Auswahl oder globale Bestandsbehauptung', async () => {
    const html = await renderPage();
    expect(html).toContain('Kein auswählbarer Mandant');
    expect(html).toContain('href="/staff/clients"');
    expect(html).not.toContain('/staff/clients/onboarding/new');
    expect(html).not.toContain('<ul');
    expect(html).not.toMatch(/keine Mandanten vorhanden|versteckt|vertraulich/i);
    // Nur noch eine Existenzprüfung mit derselben Mandatsschranke statt der
    // ersten 500 Mandanten; die Auswahl selbst sucht serverseitig.
    expect(fixture.findFirst).toHaveBeenCalledExactlyOnceWith({
      where: {
        AND: [
          { tenantId: 'tenant-test' },
          { id: { in: ['visible'] } },
          { allowActive: true },
          { mandateEndedAt: null },
          { anonymizedAt: null },
        ],
      },
      select: { id: true },
    });
  });

  it.each(['grant', 'admin'] as const)(
    'zeigt Aufnahme nur mit Berechtigung (%s)',
    async (permission) => {
      if (permission === 'admin') fixture.session.user.roles = ['ADMIN'];
      else fixture.session.user.permissions.push('CLIENT_CREATE');
      expect(await renderPage()).toContain('href="/staff/clients/onboarding/new"');
    },
  );

  it('bietet bei verfügbaren Mandanten die Serversuche als GET-Auswahl an', async () => {
    fixture.findFirst.mockResolvedValue({ id: 'visible' });
    const html = await renderPage();
    expect(html).toContain('action="/staff/client-assistance"');
    expect(html).toContain('method="get"');
    expect(html).toMatch(/<input[^>]*type="hidden"[^>]*name="clientId"[^>]*value=""/);
    expect(html).toContain('role="combobox"');
    // Kein vorgeladener Bestand mehr im Seiten-HTML.
    expect(html).not.toContain('<ul');
    expect(html).not.toContain('Kein auswählbarer Mandant');
  });
});
