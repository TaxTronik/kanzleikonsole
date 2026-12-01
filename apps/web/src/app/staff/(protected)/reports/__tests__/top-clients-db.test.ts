// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// „Top-Mandanten nach Stunden" der Auswertungen gegen echtes PostgreSQL über
// die App-Rolle (RLS): Das Raw-SQL filtert nur nach Tenant; die Sichtbarkeit
// innerhalb der Kanzlei (vertraulich-Flag / RESTRICTED) kommt aus
// accessibleClientsWhereFor. Mehr gesperrte Mandanten als ein Rang-Stapel
// liegen vor den sichtbaren, damit auch das Auffüllen über LIMIT/OFFSET läuft.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));

import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { loadReports } from '../data';

// B-02: lokal per REPORTS_TOP_CLIENTS_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.REPORTS_TOP_CLIENTS_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'REPORTS_TOP_CLIENTS_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const HIDDEN = 55;

(enabled ? describe : describe.skip)('Auswertungen: Top-Mandanten nach Stunden', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  let tenantId = '';
  let foreignTenantId = '';
  let adminId = '';
  let employeeId = '';

  beforeAll(async () => {
    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `rep-top-${seed}`, name: 'Auswertung' } })
    ).id;
    foreignTenantId = (
      await owner.tenant.create({ data: { slug: `rep-top-f-${seed}`, name: 'Auswertung fremd' } })
    ).id;
    const person = async (tenant: string, role: 'ADMIN' | 'EMPLOYEE') =>
      (
        await owner.staffUser.create({
          data: {
            tenantId: tenant,
            email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
            fullName: role,
            passwordHash: 'synthetic',
            roles: { create: { role } },
          },
        })
      ).id;
    adminId = await person(tenantId, 'ADMIN');
    employeeId = await person(tenantId, 'EMPLOYEE');
    const foreignStaffId = await person(foreignTenantId, 'EMPLOYEE');

    const startedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const book = async (
      tenant: string,
      staffId: string,
      spec: { name: string; vertraulich: boolean; minutes: number; billable?: boolean },
    ) => {
      const client = await owner.client.create({
        data: { tenantId: tenant, kind: 'NATPERS', name: spec.name, vertraulich: spec.vertraulich },
      });
      await owner.timeEntry.create({
        data: {
          tenantId: tenant,
          staffId,
          clientId: client.id,
          description: 'Leistung',
          startedAt,
          endedAt: new Date(startedAt.getTime() + spec.minutes * 60_000),
          billable: spec.billable ?? true,
        },
      });
      return client.id;
    };

    // Vordere Ränge: vertrauliche Mandanten ohne Zuordnung des Mitarbeiters.
    for (let i = 0; i < HIDDEN; i += 1) {
      await book(tenantId, adminId, {
        name: `gesperrt-${String(i).padStart(2, '0')}`,
        vertraulich: true,
        minutes: 1000 - i,
      });
    }
    const zugeordnet = await book(tenantId, adminId, {
      name: 'vertraulich-zugeordnet',
      vertraulich: true,
      minutes: 200,
    });
    await owner.clientResponsibility.create({
      data: { tenantId, clientId: zugeordnet, staffId: employeeId, role: 'HAUPTBEARBEITER' },
    });
    await book(tenantId, adminId, { name: 'offen', vertraulich: false, minutes: 100 });
    await book(tenantId, adminId, {
      name: 'offen-nicht-abrechenbar',
      vertraulich: false,
      minutes: 5000,
      billable: false,
    });
    await book(foreignTenantId, foreignStaffId, {
      name: 'fremd',
      vertraulich: false,
      minutes: 9000,
    });
  }, 600_000);

  afterAll(async () => {
    try {
      for (const tenant of [tenantId, foreignTenantId]) {
        if (tenant) await owner.tenant.delete({ where: { id: tenant } });
      }
    } finally {
      await Promise.all([owner.$disconnect(), app.$disconnect()]);
    }
  });

  function session(staffId: string, role: 'EMPLOYEE' | 'ADMIN'): StaffSession {
    return { user: { tenantId, staffId, roles: [role], permissions: [] } } as never;
  }

  function asStaff<T>(staffId: string, run: (tx: TxClient) => Promise<T>): Promise<T> {
    return app.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
          set_config('app.current_actor_id', ${staffId}, true),
          set_config('app.current_actor_type', 'STAFF', true)`;
        return run(tx as TxClient);
      },
      { timeout: 120_000 },
    );
  }

  async function topFor(
    mode: 'OPEN' | 'RESTRICTED',
    staffId: string,
    role: 'EMPLOYEE' | 'ADMIN',
  ): Promise<Array<{ name: string; minutes: number }>> {
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'access' } },
      create: { tenantId, key: 'access', value: { clientAccessMode: mode } },
      update: { value: { clientAccessMode: mode } },
    });
    const s = session(staffId, role);
    const reports = await asStaff(staffId, async (tx) =>
      loadReports(tx, false, await accessibleClientsWhereFor(tx, s)),
    );
    return reports.topClientsByHours.map((c) => ({ name: c.name, minutes: c.minutes }));
  }

  it('OPEN: Mitarbeiter sieht nur offene und zugeordnete Mandanten', async () => {
    expect(await topFor('OPEN', employeeId, 'EMPLOYEE')).toEqual([
      { name: 'vertraulich-zugeordnet', minutes: 200 },
      { name: 'offen', minutes: 100 },
    ]);
  });

  it('RESTRICTED: Mitarbeiter sieht nur zugeordnete Mandanten', async () => {
    expect(await topFor('RESTRICTED', employeeId, 'EMPLOYEE')).toEqual([
      { name: 'vertraulich-zugeordnet', minutes: 200 },
    ]);
  });

  it.each(['OPEN', 'RESTRICTED'] as const)(
    '%s: Admin sieht die fünf stundenstärksten Mandanten des eigenen Tenants',
    async (mode) => {
      expect(await topFor(mode, adminId, 'ADMIN')).toEqual(
        Array.from({ length: 5 }, (_, i) => ({ name: `gesperrt-0${i}`, minutes: 1000 - i })),
      );
    },
  );
});
