// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung
// (Migration 20261216170000_elster_privacy_acknowledgement) gegen eine
// migrierte Datenbank mit der App-Rolle unter RLS: eigene Zeile je Person und
// Fassung, Zeitpunkt aus der Datenbank, keine Änderung, kein Löschen, keine
// fremden Zeilen, keine Zeilen für andere Kanzleien oder ohne Person.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { anwendungAbgewiesen, dbAbgewiesen } from '../testing/db-fehler';
import {
  findElsterPrivacyAcknowledgement,
  insertElsterPrivacyAcknowledgement,
} from '../elster-privacy';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
});

type Tx = Prisma.TransactionClient;
type Actor = 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT';

function as<T>(
  tenantId: string,
  actorId: string,
  fn: (tx: Tx) => Promise<T>,
  actorType: Actor = 'STAFF',
): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true),set_config('app.current_actor_id',${actorId},true),set_config('app.current_actor_type',${actorType},true)`;
    return fn(tx);
  });
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('elster_privacy_acknowledgement (ELSTER-PRIVACY-NOTICE-001)', () => {
  const suffix = Date.now() + '-' + randomBytes(4).toString('hex');
  let tenantA = '';
  let tenantB = '';
  let alice = '';
  let bob = '';
  let foreign = '';
  const notice = sha(`Hinweis ${suffix}`);

  async function staff(tenantId: string, name: string) {
    return (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `elster-ack-${name}-${suffix}@example.test`,
          fullName: `ELSTER ${name}`,
          passwordHash: 'x',
        },
      })
    ).id;
  }

  const acknowledge = (tenantId: string, staffUserId: string, noticeSha256 = notice) =>
    as(tenantId, staffUserId, (tx) =>
      insertElsterPrivacyAcknowledgement(tx, { tenantId, staffUserId, noticeSha256 }),
    );

  /** Roher INSERT als handelnde Person, an der Anwendung vorbei. */
  const rawInsert = (
    tenantId: string,
    actorId: string,
    staffUserId: string,
    noticeSha256: string,
    actorType: Actor = 'STAFF',
  ) =>
    as(
      tenantId,
      actorId,
      (tx) =>
        tx.$executeRaw`INSERT INTO public."elster_privacy_acknowledgement" ("tenant_id","staff_user_id","notice_sha256") VALUES (${tenantId}::uuid, ${staffUserId}::uuid, ${noticeSha256})`,
      actorType,
    );

  beforeAll(async () => {
    tenantA = (
      await owner.tenant.create({ data: { slug: 'elster-ack-a-' + suffix, name: 'ELSTER A' } })
    ).id;
    tenantB = (
      await owner.tenant.create({ data: { slug: 'elster-ack-b-' + suffix, name: 'ELSTER B' } })
    ).id;
    alice = await staff(tenantA, 'alice');
    bob = await staff(tenantA, 'bob');
    foreign = await staff(tenantB, 'foreign');
  });

  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  it('legt die eigene Kenntnisnahme an; den Zeitpunkt setzt die Datenbank', async () => {
    const before = Date.now();
    const row = await acknowledge(tenantA, alice);
    expect(row.created).toBe(true);
    expect(row.acknowledgedAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);
    const seen = await as(tenantA, alice, (tx) =>
      tx.elsterPrivacyAcknowledgement.findMany({ where: { tenantId: tenantA } }),
    );
    expect(seen.map((r) => [r.id, r.staffUserId, r.noticeSha256])).toEqual([
      [row.id, alice, notice],
    ]);
    const found = await as(tenantA, alice, (tx) =>
      findElsterPrivacyAcknowledgement(tx, {
        tenantId: tenantA,
        staffUserId: alice,
        noticeSha256: notice,
      }),
    );
    expect(found?.id).toBe(row.id);
  });

  it('dieselbe Fassung lässt sich nur einmal bestätigen, eine neue Fassung erneut', async () => {
    const again = await acknowledge(tenantA, alice);
    expect(again.created).toBe(false);
    await dbAbgewiesen(() => rawInsert(tenantA, alice, alice, notice), { sqlState: '23505' });
    const next = await acknowledge(tenantA, alice, sha(`Neue Fassung ${suffix}`));
    expect(next.created).toBe(true);
  });

  it('niemand sieht oder bestätigt für eine andere Person', async () => {
    const seenByBob = await as(tenantA, bob, (tx) =>
      tx.elsterPrivacyAcknowledgement.findMany({ where: { staffUserId: alice } }),
    );
    expect(seenByBob).toEqual([]);
    await dbAbgewiesen(() => rawInsert(tenantA, bob, alice, sha('fremd')), { sqlState: '42501' });
    const notFoundForBob = await as(tenantA, bob, (tx) =>
      findElsterPrivacyAcknowledgement(tx, {
        tenantId: tenantA,
        staffUserId: alice,
        noticeSha256: notice,
      }),
    );
    expect(notFoundForBob).toBeNull();
  });

  it('andere Kanzleien und Handelnde ohne Person sehen nichts und legen nichts an', async () => {
    const seenForeign = await as(tenantB, foreign, (tx) =>
      tx.elsterPrivacyAcknowledgement.findMany(),
    );
    expect(seenForeign).toEqual([]);
    const seenSystem = await as(
      tenantA,
      alice,
      (tx) => tx.elsterPrivacyAcknowledgement.findMany(),
      'SYSTEM',
    );
    expect(seenSystem).toEqual([]);
    await dbAbgewiesen(() => rawInsert(tenantA, alice, alice, sha('system'), 'SYSTEM'), {
      sqlState: '42501',
    });
    await dbAbgewiesen(() => rawInsert(tenantB, foreign, alice, sha('fremde Kanzlei')), {
      sqlState: '42501',
    });
  });

  it('eine Kenntnisnahme ist unveränderlich und nicht löschbar', async () => {
    const row = await acknowledge(tenantA, bob);
    await dbAbgewiesen(
      () =>
        as(tenantA, bob, (tx) =>
          tx.elsterPrivacyAcknowledgement.update({
            where: { id: row.id },
            data: { noticeSha256: sha('anders') },
          }),
        ),
      { sqlState: '42501' },
    );
    await dbAbgewiesen(
      () =>
        as(tenantA, bob, (tx) => tx.elsterPrivacyAcknowledgement.delete({ where: { id: row.id } })),
      { sqlState: '42501' },
    );
    // Auch die Owner-Verbindung (Wartung) ändert und löscht nicht: der Trigger sperrt.
    await dbAbgewiesen(
      () =>
        owner.elsterPrivacyAcknowledgement.update({
          where: { id: row.id },
          data: { acknowledgedAt: new Date(0) },
        }),
      { sqlState: '55000', meldung: 'ELSTER privacy acknowledgements are immutable' },
    );
    await dbAbgewiesen(() => owner.elsterPrivacyAcknowledgement.delete({ where: { id: row.id } }), {
      sqlState: '55000',
      meldung: 'ELSTER privacy acknowledgements are immutable',
    });
  });

  it('nimmt nur einen SHA-256 als Fassung an', async () => {
    await dbAbgewiesen(() => rawInsert(tenantA, bob, bob, 'X'.repeat(64)), { sqlState: '23514' });
    await anwendungAbgewiesen(acknowledge(tenantA, bob, 'X'.repeat(64)), {
      klasse: TypeError,
      meldung: /Ungültige Bindung/,
    });
  });
});
