// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
// =============================================================================
// S-01 (Folgearbeit): evidence-seal über die App-Rolle.
//
// Offene Tage, Tagesspitze und Siegel liest und schreibt der Job je Tenant im
// SYSTEM-Kontext über taxtronik_app (RLS; die App-Rolle darf audit_seal lesen
// und anlegen). Außerhalb von Produktion fällt die TSA-Auswahl hier auf den
// lokalen Zeitstempel zurück. Belegt mit dem manuellen Tageslauf: dasselbe
// Siegel wie bisher (Tagesspitze, sealed_by system), ein zweiter Lauf bleibt
// idempotent, kein Owner-Zugriff, und Siegel und Audit-Einträge eines fremden
// Tenants bleiben unberührt und im Kontext von Tenant A unsichtbar.
//
// Nur mit ausdrücklichem Opt-in im db-Job (WORKER_DB_TEST=1). Die Tenants A und
// B behalten ihre append-only Audit-Zeilen in der Wegwerf-Datenbank. Tenant C
// trägt ein absichtlich falsches Siegel und wird entfernt, sonst fände es der
// Schritt `pnpm verify:chain` des db-Jobs.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createTenantFixture,
  deleteTenantFixtures,
  ownerAccess,
  resetOwnerAccess,
  type Owner,
} from '../../__tests__/app-role-db';

// B-02: lokal per WORKER_DB_TEST=1, im db-CI-Job per DB_TESTS=1 (Glob über alle
// *-db.test.ts). In CI scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// Kein DNS-Zugriff im Test: die TSA-Auswahl fällt lokal auf den Self-Timestamp zurück.
vi.mock('../../http/ssrf-guard', () => ({
  assertPublicHost: async () => {
    throw new Error('offline test');
  },
}));
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return { ...actual, prismaOwner: guardOwnerClient(actual.prismaOwner, []) };
});

import { prisma, withSystemContext } from '@taxtronik/db';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { processors } from './mocks/bullmq';
import '../evidence-seal';

const describeDb = enabled ? describe : describe.skip;

describeDb('S-01 evidence-seal via the app role', () => {
  let owner: Owner;
  let a = '';
  let b = '';
  let c = '';
  const today = new Date().toISOString().slice(0, 10);

  async function auditEntry(tenantId: string) {
    await withSystemContext(tenantId, (tx) =>
      new EvidenceService(new LocalTimestampAdapter()).record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 's01.seal.fixture',
        resourceType: 'tenant',
        resourceId: tenantId,
        after: {},
      }),
    );
  }

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    a = await createTenantFixture(owner, 'seal-a');
    b = await createTenantFixture(owner, 'seal-b');
    c = await createTenantFixture(owner, 'seal-c');
    await auditEntry(a);
    await auditEntry(a);
    await auditEntry(b);
  });

  afterAll(async () => {
    if (owner) await deleteTenantFixtures(owner, [a, b]);
    if (c) await auditFixturesEntfernen([c]);
  });

  const run = (tenantId: string) =>
    processors.get('evidence-seal')!({ data: { tenantId, sealDate: today } });

  it('versiegelt die Tagesspitze wie bisher und bleibt idempotent, ohne Owner-Zugriff', async () => {
    resetOwnerAccess();
    await expect(run(a)).resolves.toEqual({ sealed: [{ tenantId: a, sealed: true }] });
    await expect(run(a)).resolves.toEqual({
      sealed: [{ tenantId: a, sealed: false, reason: 'bereits versiegelt' }],
    });

    const top = await owner.auditLog.findFirstOrThrow({
      where: { tenantId: a },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    const seals = await owner.$queryRaw<
      Array<{ seal_date: string; top_audit_id: bigint; sealed_by: string }>
    >`
      SELECT seal_date::text AS seal_date, top_audit_id, sealed_by
        FROM audit_seal WHERE tenant_id = ${a}::uuid`;
    expect(seals).toEqual([{ seal_date: today, top_audit_id: top.id, sealed_by: 'system' }]);
    expect(ownerAccess.denied).toEqual([]);
    expect(ownerAccess.allowed).toEqual([]);
  });

  it('versiegelt offene Tage auch neben einem Siegel mit künftigem Datum', async () => {
    // Die App-Rolle darf Siegel anlegen. Ein vorausdatiertes Siegel darf die
    // Versiegelung der echten Tage nicht anhalten.
    const day = new Date(Date.now() - 24 * 60 * 60 * 1000);
    vi.useFakeTimers({ toFake: ['Date'], now: day });
    try {
      await auditEntry(c);
    } finally {
      vi.useRealTimers();
    }
    await withSystemContext(
      c,
      (tx) => tx.$executeRaw`
        INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash)
        SELECT tenant_id, current_date + 30, id, this_hash
        FROM audit_log WHERE tenant_id = ${c}::uuid`,
    );
    await expect(processors.get('evidence-seal')!({ data: { tenantId: c } })).resolves.toEqual({
      sealed: [{ tenantId: c, sealed: true }],
    });
    const seals = await owner.$queryRaw<Array<{ seal_date: string }>>`
      SELECT seal_date::text AS seal_date FROM audit_seal
      WHERE tenant_id = ${c}::uuid AND seal_date < current_date`;
    expect(seals).toEqual([{ seal_date: day.toISOString().slice(0, 10) }]);
  });

  it('lässt Siegel und Einträge eines fremden Tenants unberührt und unsichtbar', async () => {
    expect(
      await owner.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*)::bigint AS count FROM audit_seal WHERE tenant_id = ${b}::uuid`,
    ).toEqual([{ count: 0n }]);
    expect(
      await withSystemContext(a, async (tx) => ({
        audit: await tx.auditLog.count({ where: { tenantId: b } }),
        seals: await tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*)::bigint AS count FROM audit_seal WHERE tenant_id = ${b}::uuid`,
      })),
    ).toEqual({ audit: 0, seals: [{ count: 0n }] });
  });
});
