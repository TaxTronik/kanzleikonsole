// Fachkatalog: ACCESS-TENANT-RLS-001, INV-TIME-ENTRY-CLAIM-001
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Test zum Mandantenpaar braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const holder = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const other = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

let tenantId: string;
let staffId: string;
let clientId: string;

class Rollback extends Error {}

/** Hält einen Kind-Insert offen, bis `probe` fertig ist, und rollt ihn dann zurück. */
async function whileChildInsertIsOpen<T>(probe: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let signalLocked!: () => void;
  const locked = new Promise<void>((resolve) => (signalLocked = resolve));
  const open = holder
    .$transaction(
      async (tx) => {
        await tx.clientResponsibility.create({
          data: { tenantId, clientId, staffId, role: 'FACHLICH' },
        });
        signalLocked();
        await released;
        throw new Rollback();
      },
      { timeout: 20_000 },
    )
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
  await locked;
  try {
    return await probe();
  } finally {
    release();
    await open;
  }
}

beforeAll(async () => {
  if (!hasDatabase) return;
  const seed = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  tenantId = (
    await holder.tenant.create({ data: { name: 'Mandantenpaar', slug: `pair-lock-${seed}` } })
  ).id;
  staffId = (
    await holder.staffUser.create({
      data: {
        tenantId,
        email: `pair-lock-${seed}@example.test`,
        fullName: 'Paula Probe',
        passwordHash: 'synthetic',
      },
    })
  ).id;
  clientId = (await holder.client.create({ data: { tenantId, kind: 'NATPERS', name: 'Muster' } }))
    .id;
});

afterAll(async () => {
  if (tenantId) await holder.tenant.delete({ where: { id: tenantId } });
  await Promise.all([holder.$disconnect(), other.$disconnect()]);
});

describeWithDatabase('Mandantenpaar: Fremdschlüssel gegen PostgreSQL', () => {
  it('lässt Stammdaten-Updates des Mandanten parallel zu einem Kind-Insert durch', async () => {
    const updated = await whileChildInsertIsOpen(() =>
      other.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        return tx.$executeRaw`UPDATE client SET name = 'Umbenannt' WHERE id = ${clientId}::uuid`;
      }),
    );
    expect(updated).toBe(1);
  });

  it('serialisiert explizites FOR UPDATE weiterhin mit dem offenen Kind-Insert', async () => {
    await dbAbgewiesen(
      whileChildInsertIsOpen(() =>
        other.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '300ms'`;
          return tx.$queryRaw`SELECT id FROM client WHERE id = ${clientId}::uuid FOR UPDATE`;
        }),
      ),
      /55P03|lock timeout/i,
    );
  });

  it('weist ein Paar aus fremder Kanzlei und Mandant ab wie einen Mandanten, den es nicht gibt', async () => {
    const foreignTenant = await holder.tenant.create({
      data: { name: 'Fremd', slug: `pair-lock-foreign-${Date.now()}` },
    });
    try {
      for (const paar of [
        { tenantId: foreignTenant.id, clientId },
        { tenantId, clientId: randomUUID() },
      ]) {
        const fehler = await dbAbgewiesen(
          holder.clientResponsibility.create({ data: { ...paar, staffId, role: 'FACHLICH' } }),
          { sqlState: '23503', constraint: 'client_responsibility_client_fkey' },
        );
        expect(fehler.meldung).toBe(
          'insert or update on table "client_responsibility" violates foreign key constraint "client_responsibility_client_fkey"',
        );
      }
    } finally {
      await holder.tenant.delete({ where: { id: foreignTenant.id } });
    }
  });

  it('leert beim Löschen eines Mandanten nur client_id und lässt Zeiteinträge das Löschen verhindern', async () => {
    const mandant = await holder.client.create({
      data: { tenantId, kind: 'NATPERS', name: 'Beispiel' },
    });
    const notiz = await holder.phoneNote.create({
      data: {
        tenantId,
        clientId: mandant.id,
        callerName: 'Paula Probe',
        subject: 'Rückruf',
        body: 'Bitte zurückrufen.',
        takenByStaff: staffId,
      },
    });
    const zeit = await holder.timeEntry.create({
      data: {
        tenantId,
        clientId: mandant.id,
        staffId,
        description: 'Beratung',
        startedAt: new Date('2026-05-04T08:00:00Z'),
        endedAt: new Date('2026-05-04T09:00:00Z'),
      },
    });

    await dbAbgewiesen(holder.client.delete({ where: { id: mandant.id } }), {
      sqlState: '23503',
      constraint: 'time_entry_tenant_id_client_id_fkey',
    });

    await holder.timeEntry.delete({ where: { id: zeit.id } });
    await holder.client.delete({ where: { id: mandant.id } });
    await expect(
      holder.phoneNote.findUniqueOrThrow({ where: { id: notiz.id } }),
    ).resolves.toMatchObject({ tenantId, clientId: null });
  });

  it('nimmt Zeiteinträge nur mit einem Mandanten derselben Kanzlei und löscht sie mit der Kanzlei', async () => {
    const kanzlei = await holder.tenant.create({
      data: { name: 'Beispiel', slug: `pair-lock-zeit-${randomUUID()}` },
    });
    const person = await holder.staffUser.create({
      data: {
        tenantId: kanzlei.id,
        email: `pair-lock-zeit-${randomUUID()}@example.test`,
        fullName: 'Paula Probe',
        passwordHash: 'synthetic',
      },
    });
    const mandant = await holder.client.create({
      data: { tenantId: kanzlei.id, kind: 'NATPERS', name: 'Beispiel' },
    });
    const eintrag = (mandantId: string) =>
      holder.timeEntry.create({
        data: {
          tenantId: kanzlei.id,
          clientId: mandantId,
          staffId: person.id,
          description: 'Beratung',
          startedAt: new Date('2026-05-04T08:00:00Z'),
          endedAt: new Date('2026-05-04T09:00:00Z'),
        },
      });
    await dbAbgewiesen(eintrag(clientId), {
      sqlState: '23503',
      constraint: 'time_entry_tenant_id_client_id_fkey',
    });
    await eintrag(mandant.id);

    await holder.tenant.delete({ where: { id: kanzlei.id } });
    expect(await holder.timeEntry.count({ where: { tenantId: kanzlei.id } })).toBe(0);
  });
});
