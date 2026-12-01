// Fachkatalog: AUDIT-HASH-CHAIN-001
// =============================================================================
// Lineare Audit-Kette bei Schreibern mit festem Snapshot (PostgreSQL).
//
// Code-Sweep vom 01.12.2026: record() liest den Vorgänger-Hash nach dem
// Advisory-Lock. Unter REPEATABLE READ und SERIALIZABLE steht der Snapshot seit
// dem ersten Statement fest; committet ein zweiter Schreiber danach, hing der
// erste sein Ereignis an die alte Spitze und die Kette verzweigte sich.
//
// Belegt: (1) der eindeutige Kettenindex weist den Schreiber mit veraltetem
// Snapshot ab, die Kette bleibt linear; (2) withTenantContext wiederholt eine
// solche Transaktion und beide Ereignisse stehen in einer prüfbaren Kette;
// (3) READ COMMITTED braucht keine Wiederholung.
//
// Die Schreiber müssen committen. Die Suite räumt ihre Audit-Zeilen und den
// Tenant deshalb über die Admin-Verbindung ab, wenn eine vorhanden ist.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { isSnapshotConflict, withTenantContext } from '@taxtronik/db/tenant-context';
import type { Prisma } from '@prisma/client';
import { EvidenceService } from '../service';
import { LocalTimestampAdapter } from '../ports/timestamp';

// B-02: lokal per EVIDENCE_DB_TEST=1, im db-CI-Job per DB_TESTS=1 (Glob über alle
// *-db.test.ts). In CI scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['EVIDENCE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'EVIDENCE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

type Level = Prisma.TransactionIsolationLevel;

(enabled ? describe : describe.skip)('record() mit festem Snapshot (PostgreSQL)', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
  });
  const adminUrl = process.env['EVIDENCE_DB_ADMIN_URL'];
  const service = new EvidenceService(new LocalTimestampAdapter());
  const tenants: string[] = [];

  async function tenant(): Promise<string> {
    const id = (
      await owner.tenant.create({
        data: { slug: `record-isolation-${randomUUID()}`, name: 'Audit-Kette Isolation' },
      })
    ).id;
    tenants.push(id);
    await owner.$transaction((tx) => service.record(tx, event(id, 'test.vorher')));
    return id;
  }

  function event(tenantId: string, action: string) {
    return {
      tenantId,
      actorType: 'SYSTEM' as const,
      actorId: null,
      action,
      resourceType: 'test',
      resourceId: randomUUID(),
      after: { action },
    };
  }

  /** Zweiter Schreiber unter READ COMMITTED, der sofort committet. */
  function parallel(tenantId: string) {
    return owner.$transaction((tx) => service.record(tx, event(tenantId, 'test.parallel')));
  }

  async function kette(tenantId: string) {
    const actions = (
      await owner.auditLog.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
        select: { action: true },
      })
    ).map((row) => row.action);
    const doppelt = await owner.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM (
        SELECT prev_hash FROM audit_log WHERE tenant_id = ${tenantId}::uuid
        GROUP BY prev_hash HAVING count(*) > 1
      ) d`;
    const pruefung = await owner.$transaction((tx) => service.verifyChain(tx, tenantId));
    return { actions, doppeltePrevHashes: doppelt[0]!.n, ok: pruefung.ok };
  }

  beforeAll(async () => {
    await owner.$connect();
  });

  afterAll(async () => {
    if (adminUrl && tenants.length > 0) {
      const admin = new PrismaClient({
        adapter: createPostgresAdapter(optionalDatabaseUrl(adminUrl)),
      });
      try {
        await admin.$transaction(async (tx) => {
          // audit_log ist append-only: nur diese Fixture-Sitzung umgeht den Schutz.
          await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
          await tx.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
          await tx.tenant.deleteMany({ where: { id: { in: tenants } } });
        });
      } finally {
        await admin.$disconnect();
      }
    }
    await owner.$disconnect();
  });

  it.each<Level>(['RepeatableRead', 'Serializable'])(
    'weist unter %s den Schreiber mit veraltetem Snapshot ab; die Kette bleibt linear',
    async (isolationLevel) => {
      const tenantId = await tenant();
      let abgewiesen: unknown;
      try {
        await owner.$transaction(
          async (tx) => {
            // Das erste Statement legt den Snapshot fest.
            await tx.$queryRaw`SELECT count(*) FROM audit_log WHERE tenant_id = ${tenantId}::uuid`;
            await parallel(tenantId);
            await service.record(tx, event(tenantId, 'test.export'));
          },
          { isolationLevel, timeout: 60_000 },
        );
      } catch (error) {
        abgewiesen = error;
      }
      expect(abgewiesen).toBeDefined();
      expect(isSnapshotConflict(abgewiesen)).toBe(true);
      expect(await kette(tenantId)).toEqual({
        actions: ['test.vorher', 'test.parallel'],
        doppeltePrevHashes: 0,
        ok: true,
      });
    },
  );

  it.each<Level>(['RepeatableRead', 'Serializable'])(
    'withTenantContext wiederholt unter %s die Transaktion; beide Ereignisse stehen in einer Kette',
    async (isolationLevel) => {
      const tenantId = await tenant();
      let versuche = 0;
      await withTenantContext(
        { tenantId, actorId: null, actorType: 'SYSTEM' },
        async (tx) => {
          versuche += 1;
          await tx.$queryRaw`SELECT count(*) FROM audit_log WHERE tenant_id = ${tenantId}::uuid`;
          // Nur im ersten Versuch überholt ein zweiter Schreiber den Snapshot.
          if (versuche === 1) await parallel(tenantId);
          await service.record(tx, event(tenantId, 'test.export'));
        },
        { isolationLevel, timeout: 60_000 },
      );
      expect(versuche).toBe(2);
      expect(await kette(tenantId)).toEqual({
        actions: ['test.vorher', 'test.parallel', 'test.export'],
        doppeltePrevHashes: 0,
        ok: true,
      });
    },
  );

  it('braucht unter READ COMMITTED keine Wiederholung', async () => {
    const tenantId = await tenant();
    let versuche = 0;
    await withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, async (tx) => {
      versuche += 1;
      await tx.$queryRaw`SELECT count(*) FROM audit_log WHERE tenant_id = ${tenantId}::uuid`;
      await parallel(tenantId);
      await service.record(tx, event(tenantId, 'test.export'));
    });
    expect(versuche).toBe(1);
    expect(await kette(tenantId)).toEqual({
      actions: ['test.vorher', 'test.parallel', 'test.export'],
      doppeltePrevHashes: 0,
      ok: true,
    });
  });
});
