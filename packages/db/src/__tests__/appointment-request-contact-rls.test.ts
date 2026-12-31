// Fachkatalog: ACCESS-TENANT-RLS-001, APPT-CLIENT-VISIBILITY-001
//
// Terminanfragen im Kontext eines Mandantenkontakts als Rolle taxtronik_app:
// lesen, stellen und zurücknehmen nur für den eigenen Mandanten; entscheiden
// kann allein die Kanzlei. Kanzlei und SYSTEM sehen alle Anfragen.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import { dbAbgewiesen } from '../testing/db-fehler';
import { openPortalFixture } from '../testing/gwg-fixture';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Terminanfragen-RLS-Test braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

const SLOTS = [{ startsAt: '2099-01-13T10:00', endsAt: '2099-01-13T11:00' }];

describeWithDatabase('Terminanfragen unter RLS im Kontext eines Mandantenkontakts', () => {
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let otherClientId = '';
  let contactId = '';
  let colleagueId = '';
  let inactiveContactId = '';
  let otherContactId = '';

  function as<T>(
    actorType: 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT',
    actorId: string | null,
    work: (tx: TxClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_tenant_id', ${tenantId}, true),
          set_config('app.current_actor_id', ${actorId ?? ''}, true),
          set_config('app.current_actor_type', ${actorType}, true)
      `;
      return work(tx);
    });
  }

  function request(client: string, contact: string | null) {
    return owner.appointmentRequest.create({
      data: {
        tenantId,
        clientId: client,
        createdByContact: contact,
        subject: 'Jahresgespräch',
        notes: 'Vertraulicher Anlass',
        proposedSlots: SLOTS,
      },
    });
  }

  const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort();
  const read = (actorId: string | null) =>
    as('CLIENT_CONTACT', actorId, (tx) =>
      tx.appointmentRequest.findMany({ select: { id: true } }),
    ).then(ids);

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `anfrage-rls-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `anfrage-${suffix}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const client = async (name: string) =>
      (await owner.client.create({ data: { tenantId, kind: 'JURPERS', name } })).id;
    clientId = await client('Max Beispiel GmbH');
    otherClientId = await client('Probe GmbH');
    for (const id of [clientId, otherClientId]) {
      await openPortalFixture(owner, { tenantId, clientId: id, verifiedBy: staffId });
    }
    const contact = async (local: string, ofClient: string, active = true) =>
      (
        await owner.clientContact.create({
          data: {
            tenantId,
            clientId: ofClient,
            active,
            fullName: 'Anna Muster',
            email: `${local}-${suffix}@example.test`,
          },
        })
      ).id;
    contactId = await contact('anna', clientId);
    colleagueId = await contact('kollegin', clientId);
    inactiveContactId = await contact('anna-alt', clientId, false);
    otherContactId = await contact('fremd', otherClientId);
  });

  afterEach(async () => {
    await owner.appointmentRequest.deleteMany({ where: { tenantId } });
  });

  afterAll(async () => {
    await owner.tenant.deleteMany({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('zeigt nur Anfragen des eigenen Mandanten, auch die eines anderen Ansprechpartners', async () => {
    const own = await request(clientId, contactId);
    const colleague = await request(clientId, colleagueId);
    const foreign = await request(otherClientId, otherContactId);
    expect(await read(contactId)).toEqual([own.id, colleague.id].sort());
    expect(await read(otherContactId)).toEqual([foreign.id]);
    for (const actorId of [inactiveContactId, randomUUID(), null]) {
      expect(await read(actorId)).toEqual([]);
    }
  });

  it('nimmt eine Anfrage nur für den eigenen Mandanten und im eigenen Namen an', async () => {
    const create = (overrides: Record<string, unknown>) =>
      as('CLIENT_CONTACT', contactId, (tx) =>
        tx.appointmentRequest.create({
          data: {
            tenantId,
            clientId,
            createdByContact: contactId,
            preferredStaffId: staffId,
            subject: 'Jahresgespräch',
            proposedSlots: SLOTS,
            ...overrides,
          },
        }),
      );
    await expect(create({})).resolves.toMatchObject({ status: 'PENDING', clientId });
    for (const overrides of [
      { clientId: otherClientId },
      { createdByContact: colleagueId },
      { createdByContact: null },
      { status: 'ACCEPTED' },
      { decidedByStaff: staffId },
    ]) {
      await dbAbgewiesen(create(overrides), { sqlState: '42501' });
    }
    expect(await owner.appointmentRequest.count({ where: { tenantId } })).toBe(1);
  });

  it('erlaubt nur das Zurücknehmen einer offenen Anfrage des eigenen Mandanten', async () => {
    const own = await request(clientId, contactId);
    const colleague = await request(clientId, colleagueId);
    const foreign = await request(otherClientId, otherContactId);
    const cancel = (id: string) =>
      as('CLIENT_CONTACT', contactId, (tx) =>
        tx.appointmentRequest.updateMany({
          where: { id },
          data: { status: 'CANCELLED', decidedAt: new Date() },
        }),
      );
    expect(await cancel(foreign.id)).toEqual({ count: 0 });
    expect(await cancel(own.id)).toEqual({ count: 1 });
    // Zurückgenommen ist entschieden: kein zweiter Wechsel, auch nicht zurück auf offen.
    expect(await cancel(own.id)).toEqual({ count: 0 });
    for (const data of [
      { status: 'ACCEPTED' as const },
      { subject: 'Geänderter Betreff' },
      { status: 'CANCELLED' as const, clientId: otherClientId },
    ]) {
      await dbAbgewiesen(
        as('CLIENT_CONTACT', contactId, (tx) =>
          tx.appointmentRequest.updateMany({ where: { id: colleague.id }, data }),
        ),
        { sqlState: '42501' },
      );
    }
    expect(
      await as('CLIENT_CONTACT', contactId, (tx) => tx.appointmentRequest.deleteMany({})),
    ).toEqual({ count: 0 });
    const rows = await owner.appointmentRequest.findMany({
      where: { tenantId },
      select: { id: true, status: true, subject: true },
    });
    expect(Object.fromEntries(rows.map((row) => [row.id, [row.status, row.subject]]))).toEqual({
      [own.id]: ['CANCELLED', 'Jahresgespräch'],
      [colleague.id]: ['PENDING', 'Jahresgespräch'],
      [foreign.id]: ['PENDING', 'Jahresgespräch'],
    });
  });

  it('lässt Kanzlei und Systemjobs weiterhin alle Anfragen lesen und entscheiden', async () => {
    const all = ids([
      await request(clientId, contactId),
      await request(otherClientId, otherContactId),
      await request(clientId, null),
    ]);
    for (const [type, id] of [
      ['STAFF', staffId],
      ['SYSTEM', null],
    ] as const) {
      const rows = await as(type, id, (tx) =>
        tx.appointmentRequest.findMany({ select: { id: true } }),
      );
      expect(ids(rows)).toEqual(all);
    }
    const decided = await as('STAFF', staffId, (tx) =>
      tx.appointmentRequest.updateMany({
        where: { status: 'PENDING' },
        data: { status: 'REJECTED', decidedByStaff: staffId, decidedAt: new Date() },
      }),
    );
    expect(decided).toEqual({ count: 3 });
    // Eine entschiedene Anfrage kann der Mandant nicht mehr zurücknehmen.
    const late = await as('CLIENT_CONTACT', contactId, (tx) =>
      tx.appointmentRequest.updateMany({ data: { status: 'CANCELLED' } }),
    );
    expect(late).toEqual({ count: 0 });
  });
});
