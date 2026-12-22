// Fachkatalog: GWG-SCREENING-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// Die Freigabesperre hält Modulschalter und EU-Quellenstand bis zum Ende der
// Entscheidung fest, gegen echtes PostgreSQL als taxtronik_app. Zugeordnete
// Berufsträger brauchen dafür keine Leitungsrolle; unter RLS sperrt
// SELECT ... FOR SHARE aber nur Zeilen, die der Akteur auch ändern darf.
// Quellenstände sind unveränderlich; die beiden Test-Tenants bleiben deshalb in
// der Wegwerf-Datenbank stehen.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));

import {
  prisma,
  prismaOwner as owner,
  withSystemContext,
  withTenantContext,
  type TenantContext,
  type TxClient,
} from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { assertGwgScreeningReadyTx } from '../gwg-gate';

// B-02: lokal per GWG_SCREENING_GATE_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.GWG_SCREENING_GATE_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'GWG_SCREENING_GATE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const { hostname } = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new Error(`GWG_SCREENING_GATE_DB_TEST verlangt eine lokale Adresse in ${name}.`);
    }
  }
}

type Check = Parameters<typeof assertGwgScreeningReadyTx>[2];

(enabled ? describe : describe.skip)('GwG-Freigabesperre: Quellenstand bleibt gesperrt', () => {
  let tenantId: string;
  let otherTenantId: string;
  const staff = {} as Record<'EMPLOYEE' | 'ADMIN' | 'inactive', string>;

  // Ohne gebundene Nachweise endet die Prüfung nach den Sperren mit einer Ablehnung.
  const check = {
    id: randomUUID(),
    clientId: randomUUID(),
    status: 'IN_REVIEW',
    client: { kind: 'JURPERS', name: 'Max Beispiel GmbH' },
    beneficialOwners: [],
    representatives: [],
    idDocuments: [],
  } as unknown as Check;

  async function tenantWithSource(name: string): Promise<string> {
    const { id } = await owner.tenant.create({
      data: { name, slug: `screening-gate-${randomUUID()}` },
      select: { id: true },
    });
    await owner.tenantSetting.create({
      data: { tenantId: id, key: 'modules', value: { sanctionsScreening: true } },
    });
    const snapshot = await owner.sanctionsSnapshot.create({
      data: {
        tenantId: id,
        sha256: 'a'.repeat(64),
        sourceUrl: 'https://example.test/eu.xml',
        sourceVersion: '1',
        publishedAt: new Date(),
        entries: [{ id: 'EU.1', names: ['Beispiel'] }],
        entryCount: 1,
      },
      select: { id: true },
    });
    await owner.sanctionsSourceState.create({
      data: {
        tenantId: id,
        snapshotId: snapshot.id,
        checkedAt: new Date(),
        attemptedAt: new Date(),
      },
    });
    return id;
  }

  async function member(role: 'EMPLOYEE' | 'ADMIN', active = true): Promise<string> {
    const { id } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `gate-${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'synthetic',
        active,
        roles: { create: { role } },
      },
      select: { id: true },
    });
    return id;
  }

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    tenantId = await tenantWithSource('Musterkanzlei');
    otherTenantId = await tenantWithSource('Andere Musterkanzlei');
    staff.EMPLOYEE = await member('EMPLOYEE');
    staff.ADMIN = await member('ADMIN');
    staff.inactive = await member('EMPLOYEE', false);
  });

  beforeEach(async () => {
    await owner.sanctionsSourceState.update({ where: { tenantId }, data: { lastError: null } });
  });

  const as = (actorId: string): TenantContext => ({ tenantId, actorId, actorType: 'STAFF' });

  /** Fehlgeschlagener Abruf, wie ihn Worker und Administration vermerken. */
  const recordFailure = () =>
    withSystemContext(tenantId, (tx) =>
      tx.sanctionsSourceState.update({
        where: { tenantId },
        data: { attemptedAt: new Date(), lastError: 'Abruf fehlgeschlagen.' },
      }),
    );

  it.each(['EMPLOYEE', 'ADMIN'] as const)(
    'lässt eine Änderung der Quelle nicht an der Entscheidung einer Person mit %s vorbei',
    async (role) => {
      let settled = false;
      let change: Promise<unknown> = Promise.resolve();
      await withTenantContext(as(staff[role]), async (tx) => {
        await anwendungAbgewiesen(
          () => assertGwgScreeningReadyTx(tx, tenantId, check),
          'aktueller gebundener EU-Prüflauf fehlt',
        );
        const [own] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        change = recordFailure().finally(() => {
          settled = true;
        });
        await vi.waitFor(
          async () => {
            const [blocked] = await owner.$queryRaw<Array<{ count: number }>>`
              SELECT count(*)::int AS count FROM pg_stat_activity
               WHERE ${own!.pid}::int = ANY (pg_blocking_pids(pid))`;
            expect(blocked?.count).toBe(1);
          },
          { timeout: 4_000, interval: 25 },
        );
        expect(settled).toBe(false);
      });
      await change;
      expect(settled).toBe(true);
    },
  );

  it('sperrt nur die eigene Quelle und nur für aktives Personal und System', async () => {
    const lock = (ctx: TenantContext, target = tenantId) =>
      withTenantContext(ctx, async (tx: TxClient) => {
        const [row] = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT app.lock_sanctions_source_state(${target}::uuid) AS locked`;
        return row?.locked;
      });
    expect(await lock(as(staff.EMPLOYEE))).toBe(true);
    expect(await lock({ tenantId, actorId: null, actorType: 'SYSTEM' })).toBe(true);
    expect(await lock(as(staff.EMPLOYEE), otherTenantId)).toBe(false);
    expect(await lock(as(staff.inactive))).toBe(false);
    expect(await lock({ tenantId, actorId: randomUUID(), actorType: 'CLIENT_CONTACT' })).toBe(
      false,
    );
  });
});
