// Fachkatalog: ACCESS-SEARCH-SCOPE-001, ACCESS-TENANT-RLS-001, PORTAL-INBOX-SUBMISSION-001
//
// Review-Finding P-10, Folgepunkt Welle 15: Die Suche im Posteingang des
// Mandantenportals filterte per ILIKE unter RLS. Jede Thread-Zeile des
// Mandanten durchlief zuerst die Kontakt-Policy; bei einem Mandanten mit
// 30.000 Threads dauerte eine Suche über 2 s. Diese Suite verlangt, dass die
// Policy nur die Treffer prüft, dieselben Treffer wie die bisherige Abfrage,
// den Hinweis bei mehr als 500 Treffern und dass ein Portalnutzer nie
// Nachrichten anderer Mandanten oder Tenants erhält. Echtes PostgreSQL über die
// App- und Portalrolle (RLS).
import { imKanzleiprozess, imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { prisma, withTenantContext, type TxClient } from '@taxtronik/db';
import { analysiere } from '@taxtronik/db/testing/admin-verbindung';
import { mitZugriffen } from '@taxtronik/db/testing/zugriffe';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { listPortalInboxThreadsTx, type InboxListResult } from '../queries';
import { INBOX_PAGE_SIZE } from '../constants';
import { inboxMetadataSearch } from '../search';

/** Threads des großen Mandanten; bis zur Umstellung der Policies kostete jede Zeile ihre Prüfung. */
const LARGE = 30_000;
/**
 * Grenze der Kontaktzugriffe je Suchaufruf: einige je Anweisung, keiner je Thread oder
 * Treffer. Gezählt statt gestoppt, damit das Tempo des Rechners nicht mitentscheidet.
 */
const MAX_ZUGRIFFE = 50;

dbSuite('P-10: Suche im Mandantenportal-Posteingang', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  let tenantId = '';
  let foreignTenantId = '';
  const gross = { clientId: '', contactId: '' };
  const klein = { clientId: '', contactId: '' };
  const fremd = { clientId: '', contactId: '' };

  beforeAll(async () => {
    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `p10-portal-${seed}`, name: 'P-10 Portal' } })
    ).id;
    foreignTenantId = (
      await owner.tenant.create({ data: { slug: `p10-portal-f-${seed}`, name: 'P-10 fremd' } })
    ).id;
    const admins: Record<string, string> = {};
    for (const tenant of [tenantId, foreignTenantId]) {
      await owner.tenantSetting.create({
        data: { tenantId: tenant, key: 'portal.features', value: { clientInbox: true } },
      });
      admins[tenant] = (
        await owner.staffUser.create({
          data: {
            tenantId: tenant,
            email: `admin-${randomUUID()}@example.test`,
            fullName: 'Admin',
            passwordHash: 'synthetic',
            roles: { create: { role: 'ADMIN' } },
          },
        })
      ).id;
    }
    const mandant = async (tenant: string, name: string) => {
      const client = await owner.client.create({
        data: { tenantId: tenant, kind: 'JURPERS', name },
      });
      await createVerifiedLegalEntityGwgFixture(owner, {
        tenantId: tenant,
        clientId: client.id,
        verifiedBy: admins[tenant]!,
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
    Object.assign(gross, await mandant(tenantId, 'Großmandant GmbH'));
    Object.assign(klein, await mandant(tenantId, 'Kleinmandant GmbH'));
    Object.assign(fremd, await mandant(foreignTenantId, 'Fremd GmbH'));

    const threads = async (
      tenant: string,
      who: { clientId: string; contactId: string },
      count: number,
      start: string,
    ) =>
      owner.$executeRaw`
        INSERT INTO public.portal_inbox_thread
          (tenant_id, client_id, subject, created_by_contact_id, created_at, last_message_at)
        SELECT ${tenant}::uuid, ${who.clientId}::uuid,
               CASE WHEN g % 5 = 0 THEN 'Termin Jahresabschluss ' || g
                    WHEN g IN (7, 77, 777) THEN 'Zylinderkopf Reparatur ' || g
                    ELSE 'Belege Quartal ' || g END,
               ${who.contactId}::uuid, ${start}::timestamptz,
               ${start}::timestamptz + g * interval '1 minute'
          FROM generate_series(1, ${count}::int) AS g
      `;
    await threads(tenantId, gross, LARGE, '2026-01-01');
    // Dieselben Betreffe beim zweiten Mandanten und im fremden Tenant, jünger
    // als alle Threads des großen Mandanten.
    await threads(tenantId, klein, 60, '2027-01-01');
    await threads(foreignTenantId, fremd, 60, '2027-01-01');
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
      await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
    }
  });

  /** Jede Zugriffsprüfung eines Kontakts liest den Kontakt. */
  const gezaehlt =
    <T>(work: (tx: TxClient) => Promise<T>) =>
    (tx: TxClient) =>
      mitZugriffen(tx, 'public.client_contact', () => work(tx));

  /** Führt `work` als Kontakt im Portalprozess aus. */
  function alsKontakt<T>(
    contactId: string,
    tenant: string,
    work: (tx: TxClient) => Promise<T>,
    prozess: typeof imPortalprozess = imPortalprozess,
  ): Promise<T> {
    return prozess(() =>
      withTenantContext(
        { tenantId: tenant, actorId: contactId, actorType: 'CLIENT_CONTACT' },
        work,
        // Großzügig, damit der alte Pfad an der Zählung statt am Abbruch scheitert.
        { timeout: 300_000, maxWait: 10_000 },
      ),
    );
  }

  type Wer = { clientId: string; contactId: string };
  type Filter = { query: string; page?: number };

  const suche =
    (who: Wer, filters: Filter, tenant = tenantId) =>
    (tx: TxClient): Promise<InboxListResult> =>
      listPortalInboxThreadsTx(
        tx,
        { tenantId: tenant, clientId: who.clientId, contactId: who.contactId },
        filters,
      );
  const search = (who: Wer, filters: Filter, tenant = tenantId) =>
    alsKontakt(who.contactId, tenant, suche(who, filters, tenant));

  /** Erwartete Reihenfolge über die Owner-Verbindung (nur Threads des Mandanten). */
  async function expectedIds(clientId: string, term: string) {
    const rows = await owner.portalInboxThread.findMany({
      where: { tenantId, clientId, subject: { contains: term, mode: 'insensitive' } },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  it('prüft auch beim großen Mandanten nicht je Thread', { timeout: 600_000 }, async () => {
    // Gegenmessung: Eine Prüfung je Zeile liest den Kontakt für jeden Thread des Mandanten.
    const jeZeile = await alsKontakt(
      gross.contactId,
      tenantId,
      gezaehlt(
        (tx) => tx.$queryRaw<[{ n: number }]>`
          SELECT count(*)::int AS n FROM public.portal_inbox_thread
           WHERE app.portal_inbox_contact_access(tenant_id, client_id)`,
      ),
      // Die Funktion je Zeile ruft kein Portalweg mehr auf; sie bleibt dem Portal zu.
      imKanzleiprozess,
    );
    expect(jeZeile.result[0].n).toBe(LARGE);
    expect(jeZeile.zugriffe).toBeGreaterThanOrEqual(LARGE);
    // Die Policy prüft einmal je Anweisung, auch wenn die Abfrage alle Threads durchsucht.
    const ohneVorauswahl = await alsKontakt(
      gross.contactId,
      tenantId,
      gezaehlt((tx) =>
        tx.portalInboxThread.count({
          where: {
            tenantId,
            clientId: gross.clientId,
            OR: inboxMetadataSearch('zylinderkopf', 'portal'),
          },
        }),
      ),
    );
    expect(ohneVorauswahl.result).toBe(3);
    expect(ohneVorauswahl.zugriffe).toBeLessThan(MAX_ZUGRIFFE);

    const zaehle = (filters: Filter) =>
      alsKontakt(gross.contactId, tenantId, gezaehlt(suche(gross, filters)));
    const selten = await zaehle({ query: 'zylinderkopf' });
    expect(selten.zugriffe, 'selten').toBeLessThan(MAX_ZUGRIFFE);
    expect(selten.result.items.map((item) => item.id)).toEqual(
      await expectedIds(gross.clientId, 'zylinderkopf'),
    );
    expect(selten.result.portalSearch).toEqual({ truncated: false, limit: 500 });

    const haeufig = await zaehle({ query: 'belege' });
    expect(haeufig.zugriffe, 'häufig').toBeLessThan(MAX_ZUGRIFFE);
    expect(haeufig.result.portalSearch).toEqual({ truncated: true, limit: 500 });
    expect(haeufig.result.total).toBe(500);
    expect(haeufig.result.totalPages).toBe(500 / INBOX_PAGE_SIZE);
    const erwartet = await expectedIds(gross.clientId, 'belege');
    expect(haeufig.result.items.map((item) => item.id)).toEqual(erwartet.slice(0, INBOX_PAGE_SIZE));
    // Letzte Seite innerhalb der Grenze; eine Seite dahinter fällt auf sie zurück.
    const letzte = await zaehle({ query: 'belege', page: 999 });
    expect(letzte.zugriffe, 'letzte Seite').toBeLessThan(MAX_ZUGRIFFE);
    expect(letzte.result.page).toBe(500 / INBOX_PAGE_SIZE);
    expect(letzte.result.items.map((item) => item.id)).toEqual(
      erwartet.slice(500 - INBOX_PAGE_SIZE, 500),
    );
  });

  it('liefert nie Nachrichten anderer Mandanten oder Tenants und blättert wie bisher', async () => {
    // Der kleine Mandant hat dieselben Betreffe: genau seine Treffer, alle Seiten.
    const erwartet = await expectedIds(klein.clientId, 'belege');
    expect(erwartet.length).toBeGreaterThan(INBOX_PAGE_SIZE);
    const seen: string[] = [];
    for (let page = 1; page <= Math.ceil(erwartet.length / INBOX_PAGE_SIZE); page++) {
      const result = await search(klein, { query: 'belege', page });
      expect(result.total).toBe(erwartet.length);
      expect(result.portalSearch?.truncated).toBe(false);
      for (const item of result.items) expect(item.clientId).toBe(klein.clientId);
      seen.push(...result.items.map((item) => item.id));
    }
    expect(seen).toEqual(erwartet);

    // Großer Mandant: die jüngeren gleichnamigen Threads des kleinen Mandanten
    // und des fremden Tenants erscheinen nie.
    const result = await search(gross, { query: 'belege quartal 1' });
    for (const item of result.items) expect(item.clientId).toBe(gross.clientId);
    const fremde = await search(fremd, { query: 'belege' }, foreignTenantId);
    for (const item of fremde.items) expect(item.clientId).toBe(fremd.clientId);
    expect(fremde.total).toBe(47);
  });
});
