// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
//
// Glocke, Dashboard-Kachel, Zähler und Übersichtsseite lesen gegen PostgreSQL mit
// der App-Rolle nur so viele Hinweise, wie sie anzeigen – auch bei wenigen eigenen
// oder sehr vielen offenen Hinweisen. Das Schließen über den Vorgang liest nur
// dessen Hinweise. Die Zugriffsprüfungen laufen je gelesener Zeile; mit dem Bestand
// eines Aufbewahrungsjahres dauerte das Öffnen der Glocke fast eine Sekunde. Gezählt
// werden die in der Transaktion tatsächlich gelesenen Tabellenzeilen, keine Laufzeiten.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type * as Database from '@taxtronik/db';
import type { PrismaClient, TxClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({
  session: null as unknown,
  rowsRead: [] as number[],
  /** Tabelle, deren gelesene Zeilen zählen. */
  table: 'notification',
  afterTransaction: null as null | (() => Promise<void>),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@taxtronik/db', async (importOriginal) => {
  const database = await importOriginal<typeof Database>();
  // Die Zähler enthalten auch noch nicht übertragene Werte früherer Transaktionen
  // derselben Verbindung, deshalb zählt nur die Differenz.
  const rowsReadSoFar = async (tx: TxClient) => {
    const [stat] = await tx.$queryRaw<Array<{ rows: number }>>`
      SELECT (COALESCE(seq_tup_read, 0) + COALESCE(idx_tup_fetch, 0))::integer AS rows
        FROM pg_stat_xact_user_tables
       WHERE schemaname = 'public' AND relname = ${m.table}`;
    return stat!.rows;
  };
  const withTenantContext: typeof database.withTenantContext = async (ctx, run, options) => {
    const outcome = await database.withTenantContext(
      ctx,
      async (tx) => {
        const before = await rowsReadSoFar(tx);
        const result = await run(tx);
        m.rowsRead.push((await rowsReadSoFar(tx)) - before);
        return result;
      },
      options,
    );
    await m.afterTransaction?.();
    return outcome;
  };
  return { ...database, withTenantContext };
});

import { withTenantContext } from '@taxtronik/db';
import { analysiere } from '@taxtronik/db/testing/admin-verbindung';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { GET as readBell } from '@/app/api/staff/notifications/recent/route';
import { LatestNotifications } from '@/app/staff/(protected)/dashboard/widgets/personal';
import NotificationsPage from '@/app/staff/(protected)/notifications/page';
import { markAllNotificationsReadAction } from '../actions';
import { readUnreadNotificationSummaryTx } from '../unread-summary';

const READ_HINTS = 4_000;
const OPEN_HINTS = 2_500;
const DAY = 86_400_000;
// Gemischt wie im Betrieb; mit einer einzigen Art schätzt der Planer die
// Bedingung der Posteingangs-Policy auf null Zeilen.
const KINDS = [
  'CLIENT_REMINDER_NOTE',
  'CLIENT_REMINDER_ASSIGNED',
  'APPOINTMENT_REQUESTED',
  'REQUEST_RESPONDED',
  'PHONE_NOTE_FORWARDED',
] as const;

dbSuite('Leseaufwand der Hinweise im Aufbewahrungsjahr', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  /** Fünf eigene Hinweise, sonst nur kanzleiweite. */
  let newcomerId = '';
  /** Hat nie einen Hinweis als gelesen markiert. */
  let backlogId = '';

  const signIn = (id: string) => {
    m.session = { user: { tenantId, staffId: id, roles: ['EMPLOYEE'], permissions: [] } };
    return { tenantId, actorId: id, actorType: 'STAFF' as const };
  };

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `lesen-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    const person = async (name: string) =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${name}-${suffix}@example.test`,
            fullName: `Person ${name}`,
            passwordHash: 'x',
            roles: { create: { role: 'EMPLOYEE' } },
          },
        })
      ).id;
    staffId = await person('mitarbeit');
    const colleagueId = await person('kollegium');
    newcomerId = await person('neu');
    backlogId = await person('rueckstand');
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'NATPERS', name: 'Anna Muster' } })
    ).id;
    const now = Date.now();
    // Gelesene Hinweise eines Jahres: je vier eigene und ein kanzleiweiter, dazu
    // die einer anderen Person. Zuletzt gelesen sind die ältesten.
    await owner.notification.createMany({
      data: Array.from({ length: READ_HINTS }, (_, index) => ({
        tenantId,
        clientId,
        staffId: index % 5 === 4 ? null : staffId,
        kind: KINDS[index % KINDS.length]!,
        title: `Gelesen ${index}`,
        resourceType: 'client',
        resourceId: clientId,
        createdAt: new Date(now - ((index + 1) * 360 * DAY) / READ_HINTS),
        readAt: new Date(now - (READ_HINTS - index) * 1_000),
      })),
    });
    await owner.notification.createMany({
      data: Array.from({ length: 500 }, (_, index) => ({
        tenantId,
        clientId,
        staffId: colleagueId,
        kind: KINDS[index % KINDS.length]!,
        title: `Fremd ${index}`,
        resourceType: 'client',
        resourceId: clientId,
        createdAt: new Date(now - (index + 1) * 60_000),
      })),
    });
    // Drei offene Hinweise, der älteste weit hinter vielen gelesenen.
    await owner.notification.createMany({
      data: [0.01, 5, 300].map((days) => ({
        tenantId,
        clientId,
        staffId,
        kind: KINDS[0],
        title: `Offen ${days}`,
        resourceType: 'client',
        resourceId: clientId,
        createdAt: new Date(now - days * DAY),
      })),
    });
    await owner.notification.createMany({
      data: Array.from({ length: 5 }, (_, index) => ({
        tenantId,
        clientId,
        staffId: newcomerId,
        kind: KINDS[index]!,
        title: `Neu ${index}`,
        resourceType: 'client',
        resourceId: clientId,
        createdAt: new Date(now - (index + 1) * 40 * DAY),
        readAt: new Date(now),
      })),
    });
    await owner.notification.createMany({
      data: Array.from({ length: OPEN_HINTS }, (_, index) => ({
        tenantId,
        clientId,
        staffId: backlogId,
        kind: KINDS[index % KINDS.length]!,
        title: `Rückstand ${index}`,
        resourceType: 'client',
        resourceId: clientId,
        createdAt: new Date(now - ((index + 1) * 360 * DAY) / OPEN_HINTS),
      })),
    });
    await analysiere('public.notification');
    const [stat] = await owner.$queryRaw<Array<{ zeilen: number }>>`
      SELECT reltuples::integer AS zeilen FROM pg_class WHERE oid = 'public.notification'::regclass`;
    expect(stat!.zeilen).toBeGreaterThanOrEqual(READ_HINTS + OPEN_HINTS);
  });

  beforeEach(() => {
    m.rowsRead = [];
    m.table = 'notification';
    m.afterTransaction = null;
    signIn(staffId);
  });

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('öffnet die Glocke, ohne den ganzen Bestand zu prüfen', async () => {
    const payload = (await (await readBell()).json()) as {
      items: Array<{ title: string }>;
      unread: number;
    };
    expect(payload.items.map((item) => item.title)).toEqual([
      'Offen 0.01',
      ...Array.from({ length: 7 }, (_, index) => `Gelesen ${index}`),
    ]);
    expect(payload.unread).toBe(3);
    // Je 8 eigene und kanzleiweite Einträge und die 3 offenen.
    expect(m.rowsRead).toEqual([expect.toSatisfy((rows: number) => rows <= 40)]);
  });

  it('zeigt die Dashboard-Kachel, ohne den ganzen Bestand zu prüfen', async () => {
    const html = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      async (tx: TxClient) =>
        renderToStaticMarkup(
          await LatestNotifications({ tx, staffId } as Parameters<typeof LatestNotifications>[0]),
        ),
    );
    expect(html.match(/<li\b/g)).toHaveLength(20);
    expect(html).not.toContain('Fremd');
    expect(m.rowsRead).toEqual([expect.toSatisfy((rows: number) => rows <= 60)]);
  });

  it('zählt offene Hinweise über die offenen Zeilen', async () => {
    const summary = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (tx) => readUnreadNotificationSummaryTx(tx, staffId),
    );
    expect(summary.unread).toBe(3);
    expect(m.rowsRead).toEqual([expect.toSatisfy((rows: number) => rows <= 10)]);
  });

  it('zeigt auf der Übersicht offene zuerst, danach die neuesten gelesenen', async () => {
    const html = renderToStaticMarkup(await NotificationsPage());
    const titles = [...html.matchAll(/>((?:Offen|Gelesen|Fremd) [\d.]+)</g)].map((hit) => hit[1]);
    expect(titles).toEqual([
      'Offen 0.01',
      'Offen 5',
      'Offen 300',
      ...Array.from({ length: 97 }, (_, index) => `Gelesen ${index}`),
    ]);
    expect(html).toContain('3 ungelesen');
    expect(m.rowsRead).toEqual([expect.toSatisfy((rows: number) => rows <= 250)]);
  });

  it('liest auch bei wenigen eigenen Hinweisen nicht alle kanzleiweiten', async () => {
    signIn(newcomerId);
    const { items } = (await (await readBell()).json()) as { items: Array<{ title: string }> };
    expect(items.map((item) => item.title)).toEqual(
      Array.from({ length: 8 }, (_, index) => `Gelesen ${index * 5 + 4}`),
    );
    const html = renderToStaticMarkup(await NotificationsPage());
    expect(html).toContain('Alles gelesen.');
    expect(html.match(/<li\b/g)).toHaveLength(100);
    expect(html).toContain('Neu 0');
    expect(m.rowsRead).toEqual([
      expect.toSatisfy((rows: number) => rows <= 40),
      expect.toSatisfy((rows: number) => rows <= 250),
    ]);
  });

  it('zählt einen großen Rückstand nur bis zur angezeigten Grenze', async () => {
    signIn(backlogId);
    const bell = (await (await readBell()).json()) as {
      items: Array<{ title: string }>;
      unread: number;
      latestUnreadAt: string;
    };
    expect(bell.items[0]!.title).toBe('Rückstand 0');
    expect(bell.unread).toBe(100);
    const newest = await owner.notification.findFirstOrThrow({
      where: { tenantId, title: 'Rückstand 0' },
      select: { createdAt: true },
    });
    expect(bell.latestUnreadAt).toBe(newest.createdAt.toISOString());

    const html = renderToStaticMarkup(await NotificationsPage());
    expect(html).toContain('999+ ungelesen');
    expect([...html.matchAll(/>Rückstand (\d+)</g)].map((hit) => Number(hit[1]))).toEqual(
      Array.from({ length: 100 }, (_, index) => index),
    );
    expect(m.rowsRead).toEqual([
      expect.toSatisfy((rows: number) => rows <= 140),
      expect.toSatisfy((rows: number) => rows <= 1_150),
    ]);
  });

  it('prüft beim Schließen nur die Hinweise des Vorgangs', async () => {
    const reminders = await owner.clientReminder.createManyAndReturn({
      data: Array.from({ length: 300 }, (_, index) => ({
        tenantId,
        clientId,
        subject: `Unterlagen ${index}`,
        dueDate: new Date('2027-01-31'),
        createdByStaff: staffId,
      })),
      select: { id: true },
    });
    await owner.notification.createMany({
      data: reminders.flatMap(({ id }) =>
        [staffId, backlogId].map((recipient) => ({
          tenantId,
          clientId,
          staffId: recipient,
          kind: 'CLIENT_REMINDER_NOTE' as const,
          title: 'Vorgang',
          resourceType: 'client_reminder',
          resourceId: id,
        })),
      ),
    });
    const close = (index: number) =>
      withTenantContext(signIn(staffId), async (tx) => {
        // Eine kleine Mandantentabelle liest PostgreSQL ganz; dann zählten die Mandanten anderer
        // Suiten mit statt der Prüfungen. Schon gemerkte Funktionspläne bleiben sonst dabei.
        if (m.table === 'client') {
          await tx.$executeRaw`DISCARD PLANS`;
          await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
        }
        return resolveNotificationsTx(tx, {
          tenantId,
          resources: [{ resourceType: 'client_reminder', resourceId: reminders[index]!.id }],
        });
      });
    // Vor der Statistik kennt der Planer die neuen Vorgänge nicht. Jede
    // Zugriffsprüfung liest den Mandanten; sie darf nur die Treffer erreichen.
    m.table = 'client';
    expect(await close(0)).toBe(2);
    await analysiere('public.notification');
    m.table = 'notification';
    expect(await close(1)).toBe(2);
    expect(m.rowsRead).toEqual([
      expect.toSatisfy((rows: number) => rows <= 20),
      expect.toSatisfy((rows: number) => rows <= 20),
    ]);
  });

  it('markiert einen großen Rückstand in mehreren kurzen Transaktionen als gelesen', async () => {
    signIn(backlogId);
    const openHints = (recipient: string) =>
      owner.notification.count({ where: { tenantId, staffId: recipient, readAt: null } });
    const colleaguesBefore = await openHints(staffId);
    // Ein Hinweis, der erst nach dem Klick eintrifft, bleibt offen.
    m.afterTransaction = async () => {
      m.afterTransaction = null;
      await owner.notification.create({
        data: {
          tenantId,
          clientId,
          staffId: backlogId,
          kind: 'CLIENT_REMINDER_NOTE',
          title: 'Inzwischen eingetroffen',
          resourceType: 'client',
          resourceId: clientId,
        },
      });
    };
    await expect(markAllNotificationsReadAction(null, new FormData())).resolves.toEqual({
      ok: true,
    });
    expect(
      await owner.notification.findMany({
        where: { tenantId, staffId: backlogId, readAt: null },
        select: { title: true },
      }),
    ).toEqual([{ title: 'Inzwischen eingetroffen' }]);
    expect(await openHints(staffId)).toBe(colleaguesBefore);
    expect(m.rowsRead.length).toBeGreaterThan(2);
  });
});
