// Fachkatalog: ACCESS-SEARCH-SCOPE-001, ACCESS-TENANT-RLS-001, ACCESS-STAFF-PERMISSION-001
//
// Review-Finding P-10, Folgepunkt Welle 15: Die Staff-Suche im Posteingang lief
// mit mehr als 10.000 Treffern in den Timeout. Ab dieser Grenze entfiel die
// Vorauswahl über den Trigram-Index, und Zählung und Seite prüften jede
// Thread-Zeile des Tenants unter RLS (rund 0,5 ms je Zeile; 100.000 Threads:
// 114 s). Diese Suite legt über 12.000 passende Threads an und verlangt eine
// begrenzte, schnelle Antwort: die jüngsten 500 sichtbaren Treffer, Hinweis auf
// weitere, Keyset-Blättern ohne Lücken und Doppelte, nie vertrauliche oder
// fremde Threads. Echtes PostgreSQL über die App-Rolle (RLS).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import { analysiere } from '@taxtronik/db/testing/admin-verbindung';
import { mitZugriffen } from '@taxtronik/db/testing/zugriffe';
import type { StaffSession } from '@/server/auth/staff';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { INBOX_OWN_THREADS_LIMIT, listStaffInboxThreadsTx, type InboxListResult } from '../queries';
import { STAFF_INBOX_SEARCH_CANDIDATE_LIMIT } from '../search';
import { INBOX_STAFF_PAGE_SIZE } from '../constants';

/** Threads im Tenant; jeder fünfte passt nicht, 12.000 passen (über der früheren Grenze 10.000). */
const TOTAL = 15_000;
/**
 * Höchstzahl der Zugriffe auf staff_user je Suchaufruf: einige je Anweisung und je
 * Mandant, keiner je Thread. Prüfte die Policy je geprüfter Zeile, wären es bei 500
 * Kandidaten rund 1.000; prüfte die Kandidatenfunktion je Treffer, 13.000.
 */
const MAX_ZUGRIFFE = 200;

dbSuite('P-10: Staff-Posteingangssuche mit vielen Treffern', () => {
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
  let confidentialClientId = '';
  let foreignThreadId = '';

  beforeAll(async () => {
    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `p10-inbox-${seed}`, name: 'P-10 Posteingang' } })
    ).id;
    foreignTenantId = (
      await owner.tenant.create({ data: { slug: `p10-inbox-f-${seed}`, name: 'P-10 fremd' } })
    ).id;
    for (const tenant of [tenantId, foreignTenantId]) {
      await owner.tenantSetting.create({
        data: { tenantId: tenant, key: 'portal.features', value: { clientInbox: true } },
      });
    }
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
    await owner.staffPermission.create({
      data: { staffUserId: employeeId, permission: 'PORTAL_INBOX_MANAGE' },
    });
    const foreignAdmin = await person(foreignTenantId, 'ADMIN');

    const mandant = async (tenant: string, name: string, vertraulich: boolean, by: string) => {
      const client = await owner.client.create({
        data: { tenantId: tenant, kind: 'JURPERS', name, vertraulich },
      });
      await createVerifiedLegalEntityGwgFixture(owner, {
        tenantId: tenant,
        clientId: client.id,
        verifiedBy: by,
        registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
      });
      await owner.client.update({ where: { id: client.id }, data: { allowActive: true } });
      const contact = await owner.clientContact.create({
        data: {
          tenantId: tenant,
          clientId: client.id,
          email: `k-${client.id}@example.test`,
          fullName: 'Kontakt',
        },
      });
      return { clientId: client.id, contactId: contact.id };
    };
    const offen = [
      await mandant(tenantId, 'Nord GmbH', false, adminId),
      await mandant(tenantId, 'Süd GmbH', false, adminId),
      await mandant(tenantId, 'West GmbH', false, adminId),
    ];
    const vertraulich = await mandant(tenantId, 'Vertraulich GmbH', true, adminId);
    confidentialClientId = vertraulich.clientId;
    const mandanten = [...offen, vertraulich];
    const fremd = await mandant(foreignTenantId, 'Fremd GmbH', false, foreignAdmin);

    // 12.000 passende und 3.000 andere Threads, reihum über die vier Mandanten
    // (jeder vierte beim vertraulichen) und abwechselnd beim Mitarbeiter oder
    // im Teamkorb; je Minute eine neue letzte Aktivität.
    for (const [index, entry] of mandanten.entries()) {
      await owner.$executeRaw`
        INSERT INTO public.portal_inbox_thread
          (tenant_id, client_id, subject, created_by_contact_id, assigned_staff_id,
           created_at, last_message_at)
        SELECT ${tenantId}::uuid, ${entry.clientId}::uuid,
               CASE WHEN g % 5 = 0 THEN 'Rückfrage Lohn ' || g ELSE 'Belege Fahrtenbuch ' || g END,
               ${entry.contactId}::uuid,
               CASE WHEN g % 2 = 0 THEN ${employeeId}::uuid END,
               timestamptz '2026-01-01', timestamptz '2026-01-01' + g * interval '1 minute'
          FROM generate_series(1, ${TOTAL}::int) AS g
         WHERE g % 4 = ${index}
      `;
    }
    foreignThreadId = (
      await owner.portalInboxThread.create({
        data: {
          tenantId: foreignTenantId,
          clientId: fremd.clientId,
          subject: 'Belege Fahrtenbuch fremd',
          createdByContactId: fremd.contactId,
          // Beide fest: Die letzte Aktivität darf nicht vor der Anlage liegen.
          createdAt: new Date(Date.UTC(2026, 0, 1)),
          lastMessageAt: new Date(Date.UTC(2027, 0, 1)),
        },
      })
    ).id;
    await analysiere('public.portal_inbox_thread');
  }, 600_000);

  afterAll(async () => {
    try {
      for (const tenant of [tenantId, foreignTenantId]) {
        if (!tenant) continue;
        await owner.portalInboxThread.deleteMany({ where: { tenantId: tenant } });
        await owner.tenant.delete({ where: { id: tenant } });
      }
    } finally {
      await Promise.all([owner.$disconnect(), app.$disconnect()]);
    }
  });

  function session(staffId: string, role: 'ADMIN' | 'EMPLOYEE'): StaffSession {
    return { user: { tenantId, staffId, roles: [role], permissions: [] } } as never;
  }

  /** Führt `work` als Kanzleiperson über die App-Rolle aus und zählt die Zugriffe auf staff_user. */
  function alsPerson<T>(staffId: string, work: (tx: TxClient) => Promise<T>) {
    return app.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
          set_config('app.current_actor_id', ${staffId}, true),
          set_config('app.current_actor_type', 'STAFF', true)`;
        return mitZugriffen(tx, 'public.staff_user', () => work(tx as TxClient));
      },
      // Großzügig, damit der alte Pfad an der Zählung statt am Abbruch scheitert.
      { timeout: 300_000, maxWait: 10_000 },
    );
  }

  const search = (
    staffId: string,
    role: 'ADMIN' | 'EMPLOYEE',
    filters: { query: string; scope: 'mine' | 'team' | 'all'; cursor?: string },
  ): Promise<{ result: InboxListResult; zugriffe: number }> =>
    alsPerson(staffId, (tx) => listStaffInboxThreadsTx(tx, session(staffId, role), filters));

  /** Erwartete Trefferreihenfolge über die Owner-Verbindung (Fixture-Wissen: nur `vertraulich` ist für den Mitarbeiter gesperrt). */
  async function expectedIds(options: { hideConfidential: boolean; mineOf?: string }) {
    const rows = await owner.portalInboxThread.findMany({
      where: {
        tenantId,
        subject: { contains: 'fahrtenbuch', mode: 'insensitive' },
        ...(options.hideConfidential ? { clientId: { not: confidentialClientId } } : {}),
        ...(options.mineOf ? { assignedStaffId: options.mineOf } : {}),
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  it(
    'antwortet bei über 10.000 Treffern begrenzt und schnell, mit Hinweis auf weitere',
    { timeout: 600_000 },
    async () => {
      const stichprobe = (await expectedIds({ hideConfidential: true })).slice(0, 1_000);
      // Gegenmessung: Eine Prüfung je Zeile liest die Kanzleiperson mindestens einmal je Zeile.
      const jeZeile = await alsPerson(
        adminId,
        (tx) => tx.$queryRaw<[{ n: number }]>`
          SELECT count(*)::int AS n FROM public.portal_inbox_thread
           WHERE id = ANY (${stichprobe}::uuid[])
             AND app.portal_inbox_staff_access(tenant_id, client_id)`,
      );
      expect(jeZeile.result[0].n).toBe(1_000);
      expect(jeZeile.zugriffe).toBeGreaterThanOrEqual(1_000);
      // Die Policy prüft einmal je Anweisung.
      const jeAnweisung = await alsPerson(adminId, (tx) =>
        tx.portalInboxThread.count({ where: { tenantId, id: { in: stichprobe } } }),
      );
      expect(jeAnweisung.result).toBe(1_000);
      expect(jeAnweisung.zugriffe).toBeLessThan(MAX_ZUGRIFFE);

      for (const [staffId, role] of [
        [adminId, 'ADMIN'],
        [employeeId, 'EMPLOYEE'],
      ] as const) {
        const { result, zugriffe } = await search(staffId, role, {
          query: 'fahrtenbuch',
          scope: 'all',
        });
        expect(zugriffe, role).toBeLessThan(MAX_ZUGRIFFE);
        const expected = await expectedIds({ hideConfidential: role === 'EMPLOYEE' });
        expect(expected.length).toBeGreaterThan(STAFF_INBOX_SEARCH_CANDIDATE_LIMIT);
        expect(result.search).toMatchObject({
          truncated: true,
          limit: STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
          cursor: null,
        });
        expect(result.total).toBe(STAFF_INBOX_SEARCH_CANDIDATE_LIMIT);
        expect(result.items.map((item) => item.id)).toEqual(
          expected.slice(0, INBOX_STAFF_PAGE_SIZE),
        );
      }
    },
  );

  it(
    'blättert per Keyset lückenlos durch die jüngsten Treffer und zeigt nur Sichtbares',
    { timeout: 600_000 },
    async () => {
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const { result, zugriffe } = await search(employeeId, 'EMPLOYEE', {
          query: 'fahrtenbuch',
          scope: 'all',
          ...(cursor ? { cursor } : {}),
        });
        expect(zugriffe).toBeLessThan(MAX_ZUGRIFFE);
        for (const item of result.items) {
          expect(item.clientId).not.toBe(confidentialClientId);
          expect(item.id).not.toBe(foreignThreadId);
          seen.push(item.id);
        }
        cursor = result.search?.nextCursor ?? undefined;
        pages += 1;
      } while (cursor && pages < 20);
      expect(pages).toBe(STAFF_INBOX_SEARCH_CANDIDATE_LIMIT / INBOX_STAFF_PAGE_SIZE);
      expect(seen).toEqual(
        (await expectedIds({ hideConfidential: true })).slice(
          0,
          STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
        ),
      );
    },
  );

  it('wendet den Arbeitsbereich vor der Grenze an', { timeout: 600_000 }, async () => {
    const { result, zugriffe } = await search(employeeId, 'EMPLOYEE', {
      query: 'fahrtenbuch',
      scope: 'mine',
    });
    expect(zugriffe).toBeLessThan(MAX_ZUGRIFFE);
    expect(result.search?.truncated).toBe(true);
    expect(result.items.map((item) => item.id)).toEqual(
      (await expectedIds({ hideConfidential: true, mineOf: employeeId })).slice(
        0,
        INBOX_STAFF_PAGE_SIZE,
      ),
    );
    // Selektiver Begriff: genaue Zählung ohne Hinweis.
    const selective = await search(adminId, 'ADMIN', { query: 'fahrtenbuch 1234', scope: 'all' });
    expect(selective.result.search).toMatchObject({ truncated: false, nextCursor: null });
    const exact = await owner.portalInboxThread.count({
      where: { tenantId, subject: { contains: 'fahrtenbuch 1234', mode: 'insensitive' } },
    });
    expect(exact).toBeGreaterThan(0);
    expect(selective.result.total).toBe(exact);
    expect(selective.result.items).toHaveLength(exact);
  });

  it('blättert ohne Suche gleich, ob unter oder über der Grenze für eigene Vorgänge', async () => {
    await owner.$executeRaw`
      UPDATE public.portal_inbox_thread SET topic = 'BILLING'
       WHERE id IN (SELECT id FROM public.portal_inbox_thread
                     WHERE assigned_staff_id = ${employeeId}::uuid
                     ORDER BY md5(id::text) LIMIT 120)`;
    for (const [topic, seiten] of [
      ['BILLING', [1, 2, 3, 9]],
      [undefined, [1, 2, 150, 999]],
    ] as const) {
      const erwartet = await owner.portalInboxThread.findMany({
        where: { tenantId, assignedStaffId: employeeId, ...(topic ? { topic } : {}) },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      expect(erwartet.length > INBOX_OWN_THREADS_LIMIT).toBe(topic === undefined);
      const letzte = Math.ceil(erwartet.length / INBOX_STAFF_PAGE_SIZE);
      for (const seite of seiten) {
        const { result } = await alsPerson(employeeId, (tx) =>
          listStaffInboxThreadsTx(tx, session(employeeId, 'EMPLOYEE'), { topic, page: seite }),
        );
        const page = Math.min(seite, letzte);
        expect(result).toMatchObject({ page, total: erwartet.length, totalPages: letzte });
        expect(result.items.map((item) => item.id)).toEqual(
          erwartet
            .slice((page - 1) * INBOX_STAFF_PAGE_SIZE, page * INBOX_STAFF_PAGE_SIZE)
            .map((row) => row.id),
        );
      }
    }
  });
});
