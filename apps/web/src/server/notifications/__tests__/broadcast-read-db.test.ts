// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
//
// Kanzleiweite Hinweise (staffId null) gelten je Person als gelesen. „Alle gelesen“
// einer Person verbarg eine Versand-Eskalation zuvor vor der ganzen Kanzlei. Geprüft
// über Actions, Glocke und Zähler gegen PostgreSQL mit der App-Rolle.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient, TxClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));

import { withTenantContext } from '@taxtronik/db';
import {
  resolveNotificationsTx,
  upsertNotificationTx,
  type NotificationUpsertInput,
} from '@taxtronik/db/notification';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import { GET as readBell } from '@/app/api/staff/notifications/recent/route';
import { markAllNotificationsReadAction, markNotificationReadByIdAction } from '../actions';

dbSuite('Kanzleiweite Hinweise je Person', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let annaId = '';
  let maxId = '';

  const as = (staffId: string) => {
    m.session = { user: { tenantId, staffId, roles: ['EMPLOYEE'], permissions: [] } };
    return { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  };
  const system = <T>(run: (tx: TxClient) => Promise<T>) =>
    withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, run);
  const hint = (input: Partial<NotificationUpsertInput> = {}): NotificationUpsertInput => ({
    tenantId,
    clientId,
    staffId: null,
    kind: 'SYSTEM_MAIL_FAILED',
    title: 'Versand gescheitert',
    resourceType: 'client',
    resourceId: clientId,
    ...input,
  });
  const bell = async (staffId: string) => {
    as(staffId);
    const { items, unread, latestUnreadAt } = (await (await readBell()).json()) as {
      items: Array<{ title: string; readAt: string | null }>;
      unread: number;
      latestUnreadAt: string | null;
    };
    return {
      open: items.filter((item) => item.readAt === null).map((item) => item.title),
      read: items.filter((item) => item.readAt !== null).map((item) => item.title),
      unread,
      latest: latestUnreadAt !== null,
    };
  };
  const OPEN = { open: ['Versand gescheitert'], read: [], unread: 1, latest: true };
  const READ = { open: [], read: ['Versand gescheitert'], unread: 0, latest: false };

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `hinweis-${suffix}`, name: 'Kanzlei Beispiel' } })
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
    annaId = await person('anna');
    maxId = await person('max');
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Muster GmbH' } })
    ).id;
    // Ein Kontakt meldet nur, solange sein Mandant offen ist.
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: annaId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
  });

  beforeEach(async () => {
    await owner.notification.deleteMany({ where: { tenantId } });
    await system((tx) => upsertNotificationTx(tx, hint()));
  });

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('bleibt nach „Alle gelesen“ einer Person für die anderen offen', async () => {
    await owner.notification.create({ data: hint({ staffId: annaId, title: 'Persönlich' }) });
    as(annaId);
    await expect(markAllNotificationsReadAction(null, new FormData())).resolves.toEqual({
      ok: true,
    });
    expect(await bell(annaId)).toMatchObject({ open: [], unread: 0, latest: false });
    expect(await bell(maxId)).toEqual(OPEN);
  });

  it('bleibt nach dem Öffnen durch eine Person für die anderen offen', async () => {
    const { id } = await owner.notification.findFirstOrThrow({ where: { tenantId } });
    as(annaId);
    // Doppelt geklickt oder in zwei Fenstern: Es bleibt bei einem Lesestand.
    for (const _ of [1, 2]) {
      await expect(markNotificationReadByIdAction({ id })).resolves.toEqual({ ok: true });
    }
    expect(await bell(annaId)).toEqual(READ);
    expect(await bell(maxId)).toEqual(OPEN);
  });

  it('schließt mit dem erledigten Vorgang für alle', async () => {
    as(annaId);
    await markAllNotificationsReadAction(null, new FormData());
    await system((tx) =>
      resolveNotificationsTx(tx, {
        tenantId,
        resources: [{ resourceType: 'client', resourceId: clientId }],
      }),
    );
    expect(await bell(annaId)).toEqual(READ);
    expect(await bell(maxId)).toEqual(READ);
  });

  it('ist nach einer erneuten Meldung auch für Personen mit Lesestand wieder offen', async () => {
    as(annaId);
    await markAllNotificationsReadAction(null, new FormData());
    await system((tx) => upsertNotificationTx(tx, hint({ title: 'Erneut gescheitert' })));
    const again = { ...OPEN, open: ['Erneut gescheitert'] };
    expect(await bell(annaId)).toEqual(again);
    expect(await bell(maxId)).toEqual(again);
  });

  it('meldet ein weiteres Portal-Ereignis neu, wenn jemand das erste schon gelesen hat', async () => {
    const slot = { startsAt: '2030-10-20T10:00', endsAt: '2030-10-20T11:00' };
    const request = await owner.appointmentRequest.create({
      data: { tenantId, clientId, subject: 'Jahresgespräch', proposedSlots: [slot] },
    });
    const contact = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        fullName: 'Anna Muster',
        email: `kontakt-${randomUUID()}@example.test`,
        active: true,
      },
    });
    const respond = () =>
      withTenantContext(
        { tenantId, actorId: contact.id, actorType: 'CLIENT_CONTACT' },
        (tx: TxClient) =>
          upsertNotificationTx(
            tx,
            hint({
              kind: 'APPOINTMENT_REQUESTED',
              title: 'Terminwunsch',
              resourceType: 'appointment_request',
              resourceId: request.id,
            }),
          ),
      );
    const hints = () =>
      owner.notification.count({ where: { tenantId, kind: 'APPOINTMENT_REQUESTED' } });
    await respond();
    await respond();
    expect(await hints()).toBe(1);

    as(annaId);
    await markAllNotificationsReadAction(null, new FormData());
    await respond();
    expect(await hints()).toBe(2);
    expect((await bell(annaId)).open).toEqual(['Terminwunsch']);
  });

  it('lässt nur den eigenen Lesestand zu sichtbaren kanzleiweiten Hinweisen zu', async () => {
    const shared = await owner.notification.findFirstOrThrow({ where: { tenantId } });
    const personal = await owner.notification.create({ data: hint({ staffId: maxId }) });
    const secret = await owner.client.create({
      data: { tenantId, kind: 'NATPERS', name: 'Max Beispiel', vertraulich: true },
    });
    const hidden = await owner.notification.create({
      data: hint({ clientId: secret.id, resourceId: secret.id }),
    });
    const insert = (notificationId: string, staffId: string) => (tx: TxClient) =>
      tx.$executeRaw`
        INSERT INTO public.notification_read (tenant_id, notification_id, staff_id)
        VALUES (${tenantId}::uuid, ${notificationId}::uuid, ${staffId}::uuid)`;
    for (const [notificationId, staffId] of [
      [shared.id, maxId],
      [personal.id, annaId],
      [hidden.id, annaId],
    ] as const) {
      await dbAbgewiesen(withTenantContext(as(annaId), insert(notificationId, staffId)), {
        sqlState: '42501',
      });
    }
    await dbAbgewiesen(system(insert(shared.id, annaId)), { sqlState: '42501' });

    await withTenantContext(as(annaId), insert(shared.id, annaId));
    const visible = (tx: TxClient) => tx.notificationRead.count();
    expect(await withTenantContext(as(annaId), visible)).toBe(1);
    expect(await withTenantContext(as(maxId), visible)).toBe(0);
    for (const statement of [
      'DELETE FROM public.notification_read',
      'UPDATE public.notification_read SET read_at = now()',
    ]) {
      await dbAbgewiesen(
        withTenantContext(as(annaId), (tx) => tx.$executeRawUnsafe(statement)),
        { sqlState: '42501' },
      );
    }
  });
});
