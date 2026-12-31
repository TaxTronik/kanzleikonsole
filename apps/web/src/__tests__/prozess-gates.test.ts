// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Gates weisen im falschen Prozess ab, bevor sie eine Sitzung lesen: Eine gültige
// Kanzleisitzung nützt im Portalprozess nichts und umgekehrt.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  portalAuth: vi.fn(),
  withTenantContext: vi.fn(),
  isModuleAreaEnabled: vi.fn(),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: m.staffAuth }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: m.portalAuth }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@/lib/module-registry', () => ({ isModuleAreaEnabled: m.isModuleAreaEnabled }));
vi.mock('@/server/settings/modules', () => ({
  readModules: vi.fn(async () => ({})),
  assertModuleEnabled: vi.fn(),
  isModeModuleEnabled: vi.fn(),
  ModuleDisabledError: class extends Error {},
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { NICHT_IN_DIESEM_PROZESS, type Prozess } from '@/lib/prozess';
import { portalActionGuard } from '@/server/actions/portal-action';
import { staffActionGuard } from '@/server/actions/staff-action';
import { mandantRoute, portalRoute } from '@/server/dienstanbindung/route';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';

function prozess(name: Prozess) {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TAXTRONIK_PROZESS', name);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.staffAuth.mockResolvedValue({
    user: { tenantId: TENANT, staffId: PERSON, roles: ['ADMIN'], permissions: [] },
  });
  m.portalAuth.mockResolvedValue({
    user: { tenantId: TENANT, contactId: PERSON, clientId: MANDANT },
  });
  m.isModuleAreaEnabled.mockReturnValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe('Gates der Server-Actions — ACCESS-TENANT-RLS-001', () => {
  it('staffActionGuard gilt nur im Kanzleiprozess', async () => {
    prozess('portal');
    await expect(staffActionGuard()).resolves.toEqual({
      ok: false,
      error: NICHT_IN_DIESEM_PROZESS,
    });
    expect(m.staffAuth).not.toHaveBeenCalled();

    prozess('kanzlei');
    await expect(staffActionGuard()).resolves.toMatchObject({ ok: true, tenantId: TENANT });
  });

  it('portalActionGuard gilt nur im Portalprozess', async () => {
    prozess('kanzlei');
    await expect(portalActionGuard()).resolves.toEqual({
      ok: false,
      error: NICHT_IN_DIESEM_PROZESS,
    });
    expect(m.portalAuth).not.toHaveBeenCalled();

    prozess('portal');
    await expect(portalActionGuard()).resolves.toMatchObject({ ok: true, tenantId: TENANT });
  });
});

describe('Routen der angebundenen Dienste — ACCESS-TENANT-RLS-001', () => {
  const abbruch = vi.fn((code: string) => ({ ok: false, code }));
  const akteurTx = vi.fn();
  const dienst = { anbindung: { modul: 'fibu' }, antworten: { abbruch } } as never;

  it('antworten im falschen Prozess mit NICHT_GEFUNDEN, noch vor der Sitzung', async () => {
    prozess('portal');
    await expect(mandantRoute(dienst, null, MANDANT, akteurTx)).resolves.toMatchObject({
      code: 'NICHT_GEFUNDEN',
    });
    prozess('kanzlei');
    await expect(portalRoute(dienst, null, akteurTx)).resolves.toMatchObject({
      code: 'NICHT_GEFUNDEN',
    });
  });

  it('prüfen im eigenen Prozess wie bisher zuerst die Sitzung', async () => {
    prozess('kanzlei');
    await expect(mandantRoute(dienst, null, MANDANT, akteurTx)).resolves.toMatchObject({
      code: 'NICHT_ANGEMELDET',
    });
    prozess('portal');
    await expect(portalRoute(dienst, null, akteurTx)).resolves.toMatchObject({
      code: 'NICHT_ANGEMELDET',
    });
  });
});
