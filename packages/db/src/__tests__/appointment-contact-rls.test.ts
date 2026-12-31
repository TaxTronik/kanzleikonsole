// Fachkatalog: ACCESS-TENANT-RLS-001, APPT-CLIENT-VISIBILITY-001
//
// Was ein Mandantenkontakt als Rolle taxtronik_app von den Terminen der Kanzlei
// lesen darf: nur Mandantentermine des eigenen Mandanten, nie „Intern“ oder
// „Privat“, und nichts davon ändern. Kanzlei und SYSTEM sehen alle Arten.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import { dbAbgewiesen } from '../testing/db-fehler';
import { openPortalFixture } from '../testing/gwg-fixture';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Termin-RLS-Test braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

const KINDS = ['CLIENT_MEETING', 'INTERNAL', 'PRIVATE'] as const;

describeWithDatabase('Termine unter RLS im Kontext eines Mandantenkontakts', () => {
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let otherClientId = '';
  let contactId = '';
  let inactiveContactId = '';
  const own = {} as Record<(typeof KINDS)[number], string>;
  const all: string[] = [];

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

  const visible = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort();

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `termin-rls-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `termin-${suffix}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const client = (name: string) =>
      owner.client.create({ data: { tenantId, kind: 'JURPERS', name } });
    clientId = (await client('Max Beispiel GmbH')).id;
    otherClientId = (await client('Probe GmbH')).id;
    await openPortalFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    const contact = (local: string, active: boolean) =>
      owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          active,
          fullName: 'Anna Muster',
          email: `${local}-${suffix}@example.test`,
        },
      });
    contactId = (await contact('anna', true)).id;
    inactiveContactId = (await contact('anna-alt', false)).id;

    const appointment = async (
      kind: (typeof KINDS)[number],
      client: string | null,
    ): Promise<string> => {
      const { id } = await owner.appointment.create({
        data: {
          tenantId,
          clientId: client,
          ownerStaffId: staffId,
          createdByStaff: staffId,
          kind,
          title: `Termin ${kind}`,
          notes: 'Interne Notiz',
          startsAt: new Date('2099-01-13T09:00:00Z'),
          endsAt: new Date('2099-01-13T10:00:00Z'),
        },
      });
      all.push(id);
      return id;
    };
    for (const kind of KINDS) own[kind] = await appointment(kind, clientId);
    await appointment('CLIENT_MEETING', otherClientId);
    await appointment('CLIENT_MEETING', null);
  });

  afterAll(async () => {
    await owner.tenant.deleteMany({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('zeigt nur Mandantentermine des eigenen Mandanten', async () => {
    const rows = await as('CLIENT_CONTACT', contactId, (tx) =>
      tx.appointment.findMany({ select: { id: true } }),
    );
    expect(visible(rows)).toEqual([own.CLIENT_MEETING]);
  });

  it('zeigt einem deaktivierten oder unbekannten Kontakt keinen Termin', async () => {
    for (const actorId of [inactiveContactId, randomUUID(), null]) {
      const rows = await as('CLIENT_CONTACT', actorId, (tx) =>
        tx.appointment.findMany({ select: { id: true } }),
      );
      expect(rows).toEqual([]);
    }
  });

  it('lässt einen Kontakt keinen Termin anlegen, ändern oder löschen', async () => {
    const changed = await as('CLIENT_CONTACT', contactId, async (tx) => ({
      updated: (await tx.appointment.updateMany({ data: { title: 'Geändert' } })).count,
      deleted: (await tx.appointment.deleteMany({})).count,
    }));
    expect(changed).toEqual({ updated: 0, deleted: 0 });
    expect(await owner.appointment.count({ where: { tenantId, title: 'Geändert' } })).toBe(0);
    await dbAbgewiesen(
      as('CLIENT_CONTACT', contactId, (tx) =>
        tx.appointment.create({
          data: {
            tenantId,
            clientId,
            ownerStaffId: staffId,
            createdByStaff: staffId,
            title: 'Fremdeintrag',
            startsAt: new Date('2099-02-13T09:00:00Z'),
            endsAt: new Date('2099-02-13T10:00:00Z'),
          },
        }),
      ),
      { sqlState: '42501' },
    );
  });

  it('lässt Kanzlei und Systemjobs weiterhin alle Termine lesen', async () => {
    for (const [type, id] of [
      ['STAFF', staffId],
      ['SYSTEM', null],
    ] as const) {
      const rows = await as(type, id, (tx) => tx.appointment.findMany({ select: { id: true } }));
      expect(visible(rows)).toEqual([...all].sort());
    }
  });
});
