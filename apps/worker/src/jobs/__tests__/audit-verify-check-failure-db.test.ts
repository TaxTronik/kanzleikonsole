// Fachkatalog: AUDIT-VERIFY-ALERT-001
//
// Bricht der Prüflauf eines Tenants ab (Datenbank, Trust-Konfiguration), prüft
// der Job die übrigen und endet danach als Fehler, damit BullMQ ihn wiederholt.
// Der Fehlerstatus steht nach jedem Versuch fest, der Hinweis folgt erst nach
// dem letzten. Ein echter Kettenbefund wird sofort gemeldet und nicht
// wiederholt. Gegen PostgreSQL; nur mit WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
  type Owner,
} from '../../__tests__/app-role-db';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

const h = vi.hoisted(() => ({
  tenants: [] as string[],
  /** Tenant, dessen Prüflauf abbricht. */
  aborted: '',
  /** Tenant mit echtem Kettenbefund. */
  broken: '',
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../http/ssrf-guard', () => ({
  assertPublicHost: async () => {
    throw new Error('offline test');
  },
}));
// Die Tenant-Liste des Jobs, begrenzt auf die Tenants dieser Suite.
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  const real = actual.prismaOwner;
  return {
    ...actual,
    prismaOwner: guardOwnerClient(real, ['tenant.findMany', '$transaction'], {
      'tenant.findMany': (async (args: object) =>
        real.tenant.findMany({
          ...args,
          where: { id: { in: h.tenants } },
        })) as never,
    }),
  };
});
vi.mock('@taxtronik/evidence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/evidence')>();
  const verifyChainWithCheckpoints: typeof actual.verifyChainWithCheckpoints = async (...args) => {
    const tenantId = args[2];
    if (tenantId === h.aborted) throw new Error('connection terminated');
    const result = await actual.verifyChainWithCheckpoints(...args);
    return tenantId === h.broken
      ? { ...result, ok: false, policyBreaks: ['synthetischer Befund'] }
      : result;
  };
  return { ...actual, verifyChainWithCheckpoints };
});

import { prisma } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { AUDIT_VERIFY_RESULT_SETTING_KEY } from '@taxtronik/evidence';
import { processors } from './mocks/bullmq';
import '../audit-verify-check';

(enabled ? describe : describe.skip)('audit-verify-check: abgebrochener Prüflauf', () => {
  let owner: Owner;

  /** Ein Versuch des täglichen Laufs (DAILY_RETRY: drei Versuche). */
  const attempt = (attemptsMade: number) =>
    processors.get('audit-verify-check')!({ data: {}, attemptsMade, opts: { attempts: 3 } });
  const hints = (tenantId: string) =>
    owner.notification.count({ where: { tenantId, kind: 'SYSTEM_AUDIT_BREAK' } });
  const stored = async (tenantId: string) =>
    (
      await owner.tenantSetting.findUnique({
        where: { tenantId_key: { tenantId, key: AUDIT_VERIFY_RESULT_SETTING_KEY } },
        select: { value: true },
      })
    )?.value;

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    for (const label of ['verify-fail-a', 'verify-fail-b']) {
      const tenantId = await createTenantFixture(owner, label);
      await createStaffFixture(owner, tenantId, { name: label, role: 'ADMIN' });
      h.tenants.push(tenantId);
    }
    h.tenants.sort();
  });

  beforeEach(async () => {
    h.aborted = '';
    h.broken = '';
    await owner.notification.deleteMany({ where: { tenantId: { in: h.tenants } } });
    await owner.tenantSetting.deleteMany({ where: { tenantId: { in: h.tenants } } });
  });

  afterAll(async () => {
    if (owner) await deleteTenantFixtures(owner, h.tenants);
  });

  it('prüft die übrigen Tenants, scheitert danach und meldet erst nach dem letzten Versuch', async () => {
    const [first, second] = h.tenants as [string, string];
    h.aborted = first;

    await anwendungAbgewiesen(
      attempt(0),
      `audit-verify-check: 1 von 2 Tenants fehlgeschlagen (${first}: connection terminated)`,
    );
    expect(await stored(first)).toMatchObject({ ok: false, error: 'connection terminated' });
    expect(await stored(second)).toMatchObject({ ok: true });
    expect(await hints(first)).toBe(0);

    await anwendungAbgewiesen(attempt(1), 'audit-verify-check: 1 von 2 Tenants');
    expect(await hints(first)).toBe(0);
    await anwendungAbgewiesen(attempt(2), 'audit-verify-check: 1 von 2 Tenants');
    expect(await hints(first)).toBe(1);
    expect(await hints(second)).toBe(0);
  });

  it('gelingt die Wiederholung, bleibt der Abbruch ohne Hinweis', async () => {
    h.aborted = h.tenants[0]!;
    await anwendungAbgewiesen(attempt(0), 'connection terminated');
    h.aborted = '';

    await expect(attempt(1)).resolves.toEqual({
      results: h.tenants.map((tenantId) => ({ tenantId, ok: true })),
    });

    expect(await hints(h.tenants[0]!)).toBe(0);
    expect(await stored(h.tenants[0]!)).toMatchObject({ ok: true });
  });

  it('meldet einen Kettenbefund sofort und wiederholt ihn nicht', async () => {
    h.broken = h.tenants[0]!;

    await expect(attempt(0)).resolves.toMatchObject({
      results: [
        { tenantId: h.tenants[0], ok: false },
        { tenantId: h.tenants[1], ok: true },
      ],
    });

    expect(await hints(h.tenants[0]!)).toBe(1);
  });

  it('ersetzt einen ungelesenen Kettenbefund nicht durch einen späteren Abbruch', async () => {
    const tenantId = h.tenants[0]!;
    h.broken = tenantId;
    await attempt(0);
    h.aborted = tenantId;
    await anwendungAbgewiesen(attempt(2), 'connection terminated');

    const open = await owner.notification.findMany({
      where: { tenantId, kind: 'SYSTEM_AUDIT_BREAK', readAt: null },
      select: { body: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(open).toEqual([
      { body: 'synthetischer Befund' },
      { body: 'Audit-Prueflauf fehlgeschlagen: connection terminated' },
    ]);

    // Ein abgeschlossener sauberer Lauf schließt beide.
    h.broken = '';
    h.aborted = '';
    await attempt(0);
    expect(
      await owner.notification.count({
        where: { tenantId, kind: 'SYSTEM_AUDIT_BREAK', readAt: null },
      }),
    ).toBe(0);
  });
});
