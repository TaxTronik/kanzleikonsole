// Fachkatalog: TAX-CONTROL-STATUS-001
//
// Zählwerte der Seitenansicht gegen PostgreSQL (App-Rolle, RLS): Eine Abfrage je
// Quelle liefert gesamt, überfällig und bis zum Stichtag dieselben Werte wie die
// vollständige Liste, für jede Kombination aus Status, Abschlusszeit und Person.
// Der offene Zweig bleibt ohne untere Datumsgrenze und liest die Teilindizes der
// unerledigten Zeilen statt der erledigten Vorjahre.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import { analysiere } from '@taxtronik/db/testing/admin-verbindung';
import { beiAbfrage } from '@taxtronik/db/testing/zugriffe';
import type { StaffSession } from '@/server/auth/staff';
import { loadKontrollbuch, loadKontrollbuchSeite } from '../kontrollbuch';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const HEUTE = new Date('2026-12-22T00:00:00.000Z');
// Weit vor dem Fenster, Vortag, Stichtag, Folgetag, Horizont und dahinter.
const TAGE = [-4000, -40, -1, 0, 1, 30, 31];
const TAG_MS = 86_400_000;
const tag = (tage: number) => new Date(HEUTE.getTime() + tage * TAG_MS);
/** Fälligkeit einer Anforderung: 23:30 Uhr Berliner Zeit; alle Tage liegen in der Winterzeit. */
const abends = (tage: number) => new Date(tag(tage).getTime() + 22.5 * 3_600_000);

interface Abfrage {
  query: string;
  params: string;
}

(enabled ? describe : describe.skip)('Zählung des Fristenkontrollbuchs', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
    log: [{ emit: 'event', level: 'query' }],
  });
  const abfragen: Abfrage[] = [];
  beiAbfrage(app, (e) => abfragen.push({ query: e.query, params: e.params }));
  let tenantId = '';
  let staffId = '';
  let clientId = '';

  beforeAll(async () => {
    tenantId = (
      await owner.tenant.create({ data: { slug: `kb-zahl-${randomUUID()}`, name: 'Kanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const nachweise = [
      [null, null],
      [HEUTE, null],
      [null, staffId],
      [HEUTE, staffId],
    ] as const;
    let nr = 0;
    for (const tage of TAGE) {
      for (const [zeit, person] of nachweise) {
        nr += 1;
        await owner.taxDeadline.create({
          data: {
            tenantId,
            clientId,
            kind: 'USTA_MONATLICH',
            period: `T-${nr}`,
            dueDate: tag(tage),
            status: 'DONE',
            completedAt: zeit,
            completedByStaff: person,
          },
        });
        await owner.request.create({
          data: {
            tenantId,
            clientId,
            title: `R-${nr}`,
            description: 'x',
            createdByStaff: staffId,
            dueAt: abends(tage),
            status: 'CLOSED',
            closedAt: zeit,
            closedByStaff: person,
          },
        });
        await owner.clientReminder.create({
          data: {
            tenantId,
            clientId,
            subject: `W-${nr}`,
            createdByStaff: staffId,
            dueDate: tag(tage),
            doneAt: zeit,
            doneByStaff: person,
          },
        });
      }
      // Regulär offen, ohne jeden Nachweis.
      nr += 1;
      await owner.taxDeadline.create({
        data: { tenantId, clientId, kind: 'EST_VZ', period: `T-${nr}`, dueDate: tag(tage) },
      });
    }
  });

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([app.$disconnect(), owner.$disconnect()]);
  });

  function lesen<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return app.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
          set_config('app.actor_type', 'STAFF', true), set_config('app.actor_id', ${staffId}, true),
          set_config('enable_seqscan', 'off', true)`;
        abfragen.length = 0;
        return fn(tx as unknown as TxClient);
      },
      { isolationLevel: 'RepeatableRead', timeout: 30_000 },
    );
  }
  const session = () =>
    ({ user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } }) as unknown as StaffSession;
  const seite = (tx: TxClient) =>
    loadKontrollbuchSeite(tx, session(), {
      tage: 30,
      seite: 1,
      seitenGroesse: 500,
      tagesabschluss: true,
      referenceDate: HEUTE,
    });

  async function pruefeGegenListe() {
    const liste = await lesen((tx) =>
      loadKontrollbuch(tx, session(), { tage: 30, referenceDate: HEUTE }),
    );
    const offen = liste.filter((e) => !e.erledigt);
    // Bei diesen Fälligkeiten gleich dem Berliner Kalendertag.
    const tagVon = (e: (typeof liste)[number]) => e.faelligAm!.toISOString().slice(0, 10);
    const heute = HEUTE.toISOString().slice(0, 10);
    const ergebnis = await lesen(seite);
    expect(ergebnis.offenGesamt).toBe(offen.length);
    expect(ergebnis.ueberfaellig).toBe(offen.filter((e) => tagVon(e) < heute).length);
    expect(ergebnis.tagesabschluss).toMatchObject({
      offen: offen.filter((e) => tagVon(e) <= heute).length,
      ueberfaellig: ergebnis.ueberfaellig,
    });
    expect(ergebnis.erledigtGesamt).toBe(liste.length - offen.length);
    expect(ergebnis.offen.map((e) => e.id)).toEqual(offen.map((e) => e.id));
    return offen;
  }

  it('zählt jede unvollständige Erledigung, auch weit vor dem Rückschaufenster', async () => {
    const offen = await pruefeGegenListe();
    // Je Tag bis zum Horizont: 3 + 1 Termine, 3 Anforderungen, 3 Wiedervorlagen.
    expect(offen).toHaveLength(6 * 10);
    expect(offen.filter((e) => e.faelligAm! < tag(-3000))).toHaveLength(10);
  });

  it('zählt offene Zeilen trotz vollständiger Abschlussangaben (Altbestand)', async () => {
    const termin = await owner.taxDeadline.create({
      data: {
        tenantId,
        clientId,
        kind: 'KST_VZ',
        period: 'ALT',
        dueDate: tag(-400),
        status: 'OVERDUE',
        completedAt: HEUTE,
        completedByStaff: staffId,
      },
    });
    const anforderung = await owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'ALT',
        description: 'x',
        createdByStaff: staffId,
        dueAt: abends(-1),
        status: 'CANCELLED',
        closedAt: HEUTE,
        closedByStaff: staffId,
      },
    });
    try {
      const offen = await pruefeGegenListe();
      expect(offen.map((e) => e.id)).toEqual(expect.arrayContaining([termin.id, anforderung.id]));
      expect(offen).toHaveLength(6 * 10 + 2);
    } finally {
      await owner.taxDeadline.delete({ where: { id: termin.id } });
      await owner.request.delete({ where: { id: anforderung.id } });
    }
  });

  /**
   * Erledigte Vorjahre und frische Statistik: Bei wenigen Zeilen kosten alle
   * Indizes gleich viel, und die Wahl hinge vom übrigen Inhalt der Datenbank ab.
   */
  async function erledigteHistorie(): Promise<void> {
    const zeilen = Array.from({ length: 2_000 }, (_, i) => i);
    const alt = (i: number) => -400 - (i % 3_000);
    await owner.taxDeadline.createMany({
      data: zeilen.map((i) => ({
        tenantId,
        clientId,
        kind: 'LSTA_MONATLICH' as const,
        period: `H-${i}`,
        dueDate: tag(alt(i)),
        status: 'DONE' as const,
        completedAt: HEUTE,
        completedByStaff: staffId,
      })),
    });
    await owner.request.createMany({
      data: zeilen.map((i) => ({
        tenantId,
        clientId,
        title: `H-${i}`,
        description: 'x',
        createdByStaff: staffId,
        dueAt: abends(alt(i)),
        status: 'CLOSED' as const,
        closedAt: HEUTE,
        closedByStaff: staffId,
      })),
    });
    await owner.clientReminder.createMany({
      data: zeilen.map((i) => ({
        tenantId,
        clientId,
        subject: `H-${i}`,
        createdByStaff: staffId,
        dueDate: tag(alt(i)),
        doneAt: HEUTE,
        doneByStaff: staffId,
      })),
    });
    await analysiere('public.tax_deadline', 'public.request', 'public.client_reminder');
  }

  it('eine Zählung und die Seite lesen je Quelle den Teilindex der offenen Zeilen', async () => {
    await erledigteHistorie();
    // Die Historie ändert Liste und Zahlen nicht.
    expect(await pruefeGegenListe()).toHaveLength(6 * 10);
    for (const [tabelle, index] of [
      ['tax_deadline', 'tax_deadline_unerledigt_idx'],
      ['request', 'request_unerledigt_idx'],
      ['client_reminder', 'client_reminder_unerledigt_idx'],
    ] as const) {
      await pruefePlan(tabelle, index);
    }
  });

  async function pruefePlan(tabelle: string, index: string): Promise<void> {
    const { gelesen, plaene } = await lesen(async (tx) => {
      await seite(tx);
      const von = `FROM "public"."${tabelle}"`;
      const nachweis = /"(completed_at|closed_at|done_at)" IS NULL/;
      const treffer = abfragen.filter((a) => a.query.includes(von) && nachweis.test(a.query));
      const texte: string[] = [];
      for (const { query, params } of treffer) {
        const zeilen = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN ${query}`,
          ...(JSON.parse(params) as unknown[]),
        );
        texte.push(zeilen.map((z) => z['QUERY PLAN']).join('\n'));
      }
      return { gelesen: treffer.map((a) => a.query), plaene: texte };
    });
    // Eine Zählung (GROUP BY Fälligkeit) und eine Seitenabfrage.
    expect(
      gelesen.filter((q) => q.includes('COUNT(')),
      tabelle,
    ).toHaveLength(1);
    expect(gelesen, tabelle).toHaveLength(2);
    for (const plan of plaene) expect(plan).toContain(index);
  }
});
