// Fachkatalog: AUDIT-RFC3161-ANCHOR-001
//
// Scheitert in Produktion schon die Prüfung des TSA-Hosts (Name nicht
// auflösbar), zählt das wie eine gescheiterte TSA-Anfrage: Status DELAYED mit
// Backoff. Vorher blieb der Status unverändert, und jeder Takt (2 s) versuchte
// es erneut. Ein Datenbankfehler beim Lesen der TSA-Einstellung bleibt ohne
// Backoff. Gegen PostgreSQL; Status über die App-Rolle. Nur mit
// WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

const h = vi.hoisted(() => ({
  tenant: '',
  hostChecks: 0,
  settingError: null as Error | null,
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../env', async (importOriginal) => {
  const { env } = await importOriginal<typeof import('../../env')>();
  return { env: { ...env, NODE_ENV: 'production' } };
});
vi.mock('../../http/ssrf-guard', () => ({
  assertPublicHost: async () => {
    h.hostChecks += 1;
    throw new Error('getaddrinfo ENOTFOUND tsa.example.test');
  },
}));
vi.mock('@taxtronik/db/tenant-settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db/tenant-settings')>();
  const readTenantSettingValue: typeof actual.readTenantSettingValue = async (
    db,
    tenantId,
    key,
  ) => {
    if (h.settingError && key === 'evidence.tsa') throw h.settingError;
    return actual.readTenantSettingValue(db, tenantId, key);
  };
  return { ...actual, readTenantSettingValue };
});
// Der Takt über alle Tenants, begrenzt auf den Tenant dieser Suite.
vi.mock('@taxtronik/evidence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/evidence')>();
  const tenantsDueForAnchoring: typeof actual.tenantsDueForAnchoring = async (tx, opts) =>
    (await actual.tenantsDueForAnchoring(tx, { ...opts, limit: 100_000 })).filter(
      (id) => id === h.tenant,
    );
  return { ...actual, tenantsDueForAnchoring };
});

import { prisma, prismaOwner, withSystemContext } from '@taxtronik/db';
import {
  AUDIT_ANCHOR_STATUS_SETTING_KEY,
  EvidenceService,
  LocalTimestampAdapter,
  type PersistedAnchorStatus,
} from '@taxtronik/evidence';
import { processors } from './mocks/bullmq';
import '../audit-anchor';

(enabled ? describe : describe.skip)('audit-anchor: TSA-Host nicht auflösbar', () => {
  const statusWhere = () => ({
    tenantId_key: { tenantId: h.tenant, key: AUDIT_ANCHOR_STATUS_SETTING_KEY },
  });

  async function status(): Promise<PersistedAnchorStatus | null> {
    const row = await prismaOwner.tenantSetting.findUnique({ where: statusWhere() });
    return (row?.value ?? null) as PersistedAnchorStatus | null;
  }

  /** Ein Takt des Schedulers. */
  const tick = () => processors.get('audit-anchor')!({ data: {} });

  beforeAll(async () => {
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    h.tenant = await createTenantFixture(prismaOwner, 'anchor-host');
    const evidence = new EvidenceService(new LocalTimestampAdapter());
    await withSystemContext(h.tenant, (tx) =>
      evidence.record(tx, {
        tenantId: h.tenant,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'test.anchor',
        resourceType: 'tenant',
        resourceId: h.tenant,
      }),
    );
  });

  beforeEach(async () => {
    h.hostChecks = 0;
    h.settingError = null;
    await prismaOwner.tenantSetting.deleteMany({
      where: { tenantId: h.tenant, key: AUDIT_ANCHOR_STATUS_SETTING_KEY },
    });
  });

  afterAll(async () => {
    if (h.tenant) await deleteTenantFixtures(prismaOwner, [h.tenant]);
  });

  it('speichert DELAYED und versucht es erst nach dem Backoff erneut', async () => {
    await tick();
    const first = await status();
    expect(first).toMatchObject({
      state: 'DELAYED',
      consecutiveFailures: 1,
      lastSuccessAt: null,
      error: 'getaddrinfo ENOTFOUND tsa.example.test',
    });
    expect(Date.parse(first!.nextRetryAt!) - Date.parse(first!.lastAttemptAt)).toBe(5_000);

    // Der nächste Takt (2 s später) liegt im Backoff: keine weitere Prüfung.
    await tick();
    expect(h.hostChecks).toBe(1);
    expect(await status()).toEqual(first);

    // Backoff abgelaufen: Die nächste Wartezeit ist doppelt so lang.
    await prismaOwner.tenantSetting.update({
      where: statusWhere(),
      data: { value: { ...first!, nextRetryAt: '2000-01-01T00:00:00.000Z' } },
    });
    await tick();
    const second = await status();
    expect(h.hostChecks).toBe(2);
    expect(second).toMatchObject({ state: 'DELAYED', consecutiveFailures: 2 });
    expect(Date.parse(second!.nextRetryAt!) - Date.parse(second!.lastAttemptAt)).toBe(10_000);
  });

  it('startet bei einem Datenbankfehler der TSA-Einstellung keinen Backoff', async () => {
    h.settingError = new Error('connection terminated');

    await tick();

    expect(h.hostChecks).toBe(0);
    expect(await status()).toBeNull();
  });
});
