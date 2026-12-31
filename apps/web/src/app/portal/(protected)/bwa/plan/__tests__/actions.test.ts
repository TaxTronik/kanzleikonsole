import { beforeEach, describe, expect, it, vi } from 'vitest';

// Fachkatalog: BWA-PROJECTION-001
// Funktionsschalter und Schreiblimit gelten für Anlegen, Ändern und Löschen;
// Planungen der Kanzlei kann der Mandant nicht verändern.
const f = vi.hoisted(() => ({
  features: { bwaView: true, bwaPlanning: true },
  limit: { ok: true } as { ok: true } | { ok: false; retryAfter: number },
  plan: {} as object,
  update: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
  record: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (ziel: string) => {
    throw new Error(`REDIRECT ${ziel}`);
  },
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt', clientId: 'mandant' },
  }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/container', () => ({ evidenceService: { record: f.record } }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => f.limit,
  getClientIp: () => null,
}));
vi.mock('@/server/settings/layout-settings', () => ({
  SETTING_KEY_MODULES: 'modules',
  SETTING_KEY_PORTAL_FEATURES: 'portal.features',
  readLayoutSettingsSource: async () => ({
    modules: { bwa: true },
    portalFeatures: f.features,
  }),
}));
const { withTenantContext } = vi.hoisted(() => ({ withTenantContext: vi.fn() }));
vi.mock('@taxtronik/db', () => ({ withTenantContext }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext }));

import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import { createPlanAction, deletePlanAction, updatePlanAction } from '../actions';

const PLAN = '00000000-0000-4000-8000-000000000001';
const NICHT_AKTIV = 'Diese Funktion ist im Mandantenportal nicht aktiviert.';
const KANZLEIPLAN = 'Diese Planung können Sie nur ansehen.';
const zeilen = [{ axis: 'REVENUE' as const, amount: 1000 }];

const anlegen = () =>
  createPlanAction('mandant', { name: 'Plan', year: 2027, status: 'DRAFT', lines: zeilen });
const gespeichert = { name: 'Plan', notes: null, status: 'DRAFT' as const, lines: [] };
const aendern = () =>
  updatePlanAction({
    planId: PLAN,
    expectedRevision: formRevision(bwaPlanState(gespeichert)),
    name: 'Geändert',
    status: 'FINAL',
    lines: zeilen,
  });
const loeschen = () => deletePlanAction({ planId: PLAN });

function unveraendert(): void {
  expect(f.create).not.toHaveBeenCalled();
  expect(f.update).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
  expect(f.record).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  f.features = { bwaView: true, bwaPlanning: true };
  f.limit = { ok: true };
  f.plan = { ...gespeichert, id: PLAN, clientId: 'mandant', createdByType: 'CLIENT_CONTACT' };
  f.create.mockResolvedValue({ id: PLAN });
  withTenantContext.mockImplementation(async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      $queryRaw: async (sql: TemplateStringsArray, _plan: unknown, nurZeilen: unknown) => {
        if (!sql.join('').includes('app.portal_bwa_plan_delete')) return [];
        if (!nurZeilen) f.remove();
        return [{ gefunden: true }];
      },
      bwaPlan: {
        findUnique: async () => f.plan,
        findUniqueOrThrow: async () => f.plan,
        update: f.update,
        create: f.create,
      },
      bwaPlanLine: { createMany: vi.fn() },
    }),
  );
});

describe.each([
  ['Anlegen', anlegen],
  ['Ändern', aendern],
  ['Löschen', loeschen],
])('Planung im Portal: %s', (_name, aktion) => {
  it.each([
    ['Planung', { bwaView: true, bwaPlanning: false }],
    ['Auswertungen', { bwaView: false, bwaPlanning: true }],
  ])('lehnt ab, wenn die Funktion %s abgeschaltet ist', async (_schalter, features) => {
    f.features = features;
    await expect(aktion()).resolves.toMatchObject({ ok: false, error: NICHT_AKTIV });
    unveraendert();
  });

  it('beachtet das Schreiblimit des Portals', async () => {
    f.limit = { ok: false, retryAfter: 90 };
    await expect(aktion()).resolves.toMatchObject({
      ok: false,
      error: 'Zu viele Aktionen. Bitte 2 Min. warten.',
    });
    unveraendert();
  });
});

describe('Eigene Planung und Planung der Kanzlei', () => {
  it.each([
    ['Ändern', aendern],
    ['Löschen', loeschen],
  ])('%s: Planung der Kanzlei bleibt unverändert', async (_name, aktion) => {
    f.plan = { ...f.plan, createdByType: 'STAFF' };
    await expect(aktion()).resolves.toMatchObject({ ok: false, error: KANZLEIPLAN });
    unveraendert();
  });

  it('ändert und löscht die eigene Planung', async () => {
    await expect(aendern()).resolves.toMatchObject({ ok: true });
    await expect(loeschen()).resolves.toMatchObject({ ok: true });
    expect(f.update).toHaveBeenCalledOnce();
    expect(f.remove).toHaveBeenCalledOnce();
  });

  it('legt eine eigene Planung an', async () => {
    await expect(anlegen()).rejects.toThrow(`REDIRECT /portal/bwa/plan/${PLAN}`);
    expect(f.create).toHaveBeenCalledOnce();
  });
});
