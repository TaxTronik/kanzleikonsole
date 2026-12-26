// Fachkatalog: FIBU-AKTEUR-001
//
// Regressionstest aus 76ca3380 (packages/db/src/__tests__/staff-step-up-grant.test.ts),
// Vertragsregel FIBU-POST-STEPUP-001 von fibu: Die Konsole verbraucht diese
// Bestätigung beim Ausstellen der Akteursbestätigung (Claim `stp`, F5).
//
// Bestätigungen durch erneute Anmeldung (Tabelle staff_step_up_grant) gegen
// eine migrierte Datenbank mit der App-Rolle unter RLS: Einlösen genau einmal,
// Ablauf, Bindung an Person, Sitzung und Aktion, Rollback einer kritischen
// Aktion, parallele Einlösung, Mandantengrenze und die Schranken der Tabelle
// (Spaltenrechte, Trigger, CHECK).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';
import {
  consumeStaffStepUpGrant,
  insertStaffStepUpGrant,
  type StaffStepUpBinding,
} from '../staff-step-up';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  // Die Sperrtests halten Transaktionen offen; die Vorgabe von Prisma sind 5 s.
  transactionOptions: { timeout: 15_000 },
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  transactionOptions: { timeout: 15_000 },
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

const sessionRef = (seed: string) => Buffer.from(seed.padEnd(32, '0').slice(0, 32)).toString('hex');

class Rollback extends Error {}

describe('staff_step_up_grant (Vertragsregel FIBU-POST-STEPUP-001)', () => {
  const suffix = Date.now() + '-' + randomBytes(4).toString('hex');
  let tenantA: string;
  let tenantB: string;
  let alice: string;
  let bob: string;
  let foreign: string;
  const sessionAlice = sessionRef('alice-session-1');
  const sessionAliceOther = sessionRef('alice-session-2');

  async function staff(tenantId: string, name: string) {
    return (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `step-up-${name}-${suffix}@example.test`,
          fullName: `Step-up ${name}`,
          passwordHash: 'x',
        },
      })
    ).id;
  }

  function binding(overrides: Partial<StaffStepUpBinding> = {}): StaffStepUpBinding {
    return {
      tenantId: tenantA,
      staffUserId: alice,
      sessionRef: sessionAlice,
      action: 'FIBU_BATCH_POST',
      ...overrides,
    };
  }

  function issue(overrides: Partial<StaffStepUpBinding> = {}, ttlSeconds = 300) {
    const b = binding(overrides);
    return as(b.tenantId, b.staffUserId, (tx) =>
      insertStaffStepUpGrant(tx, { ...b, method: 'totp', ttlSeconds }),
    );
  }

  function consume(actor: string, b: StaffStepUpBinding, tenantId = b.tenantId) {
    return as(tenantId, actor, (tx) => consumeStaffStepUpGrant(tx, b));
  }

  beforeAll(async () => {
    tenantA = (await owner.tenant.create({ data: { slug: 'stepup-a-' + suffix, name: 'Step A' } }))
      .id;
    tenantB = (await owner.tenant.create({ data: { slug: 'stepup-b-' + suffix, name: 'Step B' } }))
      .id;
    alice = await staff(tenantA, 'alice');
    bob = await staff(tenantA, 'bob');
    foreign = await staff(tenantB, 'foreign');
  });

  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  it('löst eine Bestätigung genau einmal ein (Wiederholung abgewiesen)', async () => {
    const issued = await issue();
    expect(issued.expiresAt.getTime() - issued.confirmedAt.getTime()).toBe(300_000);

    const first = await consume(alice, binding());
    expect(first).toMatchObject({ id: issued.id, method: 'totp' });
    expect(first!.consumedAt.getTime()).toBeGreaterThanOrEqual(issued.confirmedAt.getTime());

    expect(await consume(alice, binding())).toBeNull();
  });

  it('gilt nur für die bestätigte Aktion', async () => {
    const issued = await issue({ action: 'FIBU_EXPORT' });
    expect(await consume(alice, binding({ action: 'FIBU_BATCH_POST' }))).toBeNull();
    expect((await consume(alice, binding({ action: 'FIBU_EXPORT' })))?.id).toBe(issued.id);
  });

  it('gilt nur für die Sitzung, in der bestätigt wurde', async () => {
    await issue({ sessionRef: sessionAlice, action: 'FIBU_REVERSAL' });
    expect(
      await consume(alice, binding({ sessionRef: sessionAliceOther, action: 'FIBU_REVERSAL' })),
    ).toBeNull();
    expect(await consume(alice, binding({ action: 'FIBU_REVERSAL' }))).not.toBeNull();
  });

  it('gilt nur für die bestätigende Person: andere sehen und verbrauchen sie nicht', async () => {
    const issued = await issue({ action: 'FIBU_SETTINGS' });
    // Bob mit Alices Bindung: RLS blendet Alices Zeile aus.
    expect(await consume(bob, binding({ action: 'FIBU_SETTINGS' }))).toBeNull();
    expect(
      await as(
        tenantA,
        bob,
        (tx) =>
          tx.$queryRaw<unknown[]>`SELECT id FROM staff_step_up_grant WHERE id = ${issued.id}::uuid`,
      ),
    ).toEqual([]);
    // Bob kann auch keine Bestätigung auf Alices Namen anlegen.
    await dbAbgewiesen(
      as(tenantA, bob, (tx) =>
        insertStaffStepUpGrant(tx, {
          ...binding({ action: 'FIBU_SETTINGS' }),
          method: 'totp',
          ttlSeconds: 300,
        }),
      ),
      { sqlState: '42501' },
    );
    expect((await consume(alice, binding({ action: 'FIBU_SETTINGS' })))?.id).toBe(issued.id);
  });

  it('trennt Kanzleien sowie SYSTEM- und Mandantenkontexte', async () => {
    const issued = await issue({ action: 'FIBU_AUDITOR_GRANT' });
    const lookup = (tx: Tx) =>
      tx.$queryRaw<unknown[]>`SELECT id FROM staff_step_up_grant WHERE id = ${issued.id}::uuid`;
    expect(await as(tenantB, foreign, lookup)).toEqual([]);
    expect(await as(tenantA, alice, lookup, 'SYSTEM')).toEqual([]);
    expect(await as(tenantA, alice, lookup, 'CLIENT_CONTACT')).toEqual([]);
    expect(await consume(foreign, binding({ action: 'FIBU_AUDITOR_GRANT' }), tenantB)).toBeNull();
    expect(await as(tenantA, alice, lookup)).toHaveLength(1);
  });

  it('lehnt abgelaufene Bestätigungen ab, auch beim direkten Einlösen', async () => {
    const [expired] = await owner.$queryRaw<{ id: string }[]>`
      INSERT INTO staff_step_up_grant
        (tenant_id, staff_user_id, action, session_ref, method, confirmed_at, expires_at)
      VALUES (${tenantA}::uuid, ${alice}::uuid, 'FIBU_PERIOD_CORRECTION', ${sessionAlice},
              'security_key', now() - interval '10 minutes', now() - interval '5 minutes')
      RETURNING id::text AS id`;
    expect(await consume(alice, binding({ action: 'FIBU_PERIOD_CORRECTION' }))).toBeNull();
    await dbAbgewiesen(
      as(
        tenantA,
        alice,
        (tx) =>
          tx.$executeRaw`UPDATE staff_step_up_grant SET consumed_at = now() WHERE id = ${expired!.id}::uuid`,
      ),
      { sqlState: '55000', meldung: 'step-up grant expired' },
    );
  });

  it('läuft nach der Gültigkeitsdauer ab (Datenbankuhr)', async () => {
    await issue({ action: 'FIBU_BATCH_POST', sessionRef: sessionRef('short-lived') }, 1);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(
      await consume(
        alice,
        binding({ action: 'FIBU_BATCH_POST', sessionRef: sessionRef('short-lived') }),
      ),
    ).toBeNull();
  });

  it('bleibt offen, wenn die kritische Aktion zurückrollt', async () => {
    const b = binding({ sessionRef: sessionRef('rollback') });
    const issued = await issue(b);
    await expect(
      as(tenantA, alice, async (tx) => {
        expect((await consumeStaffStepUpGrant(tx, b))?.id).toBe(issued.id);
        throw new Rollback('Fachfehler nach dem Einlösen');
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect((await consume(alice, b))?.id).toBe(issued.id);
  });

  it('lässt bei paralleler Einlösung genau eine Transaktion durch', async () => {
    const b = binding({ sessionRef: sessionRef('parallel') });
    await issue(b);
    let releaseFirst!: () => void;
    const firstHolds = new Promise<void>((resolve) => (releaseFirst = resolve));
    let firstConsumed!: (pid: number) => void;
    const consumedSignal = new Promise<number>((resolve) => (firstConsumed = resolve));

    const first = as(tenantA, alice, async (tx) => {
      const grant = await consumeStaffStepUpGrant(tx, b);
      firstConsumed(await sitzung(tx));
      await firstHolds;
      return grant;
    });
    const halter = await consumedSignal;
    const second = consume(alice, b);
    // Die zweite Transaktion wartet auf die Zeilensperre der ersten.
    await wartetAufSperre(owner, halter, second);
    releaseFirst();
    const [a, c] = await Promise.all([first, second]);
    expect(a).not.toBeNull();
    expect(c).toBeNull();
  });

  it('nimmt der App-Rolle Löschen und Ändern anderer Spalten', async () => {
    const issued = await issue({ action: 'FIBU_EXPORT', sessionRef: sessionRef('rights') });
    await dbAbgewiesen(
      as(
        tenantA,
        alice,
        (tx) => tx.$executeRaw`DELETE FROM staff_step_up_grant WHERE id = ${issued.id}::uuid`,
      ),
      { sqlState: '42501' },
    );
    await dbAbgewiesen(
      as(
        tenantA,
        alice,
        (tx) =>
          tx.$executeRaw`UPDATE staff_step_up_grant SET expires_at = now() + interval '1 day' WHERE id = ${issued.id}::uuid`,
      ),
      { sqlState: '42501' },
    );
    await dbAbgewiesen(
      as(
        tenantA,
        alice,
        (tx) =>
          tx.$executeRaw`INSERT INTO staff_step_up_grant
          (tenant_id, staff_user_id, action, session_ref, method, confirmed_at, expires_at)
          VALUES (${tenantA}::uuid, ${alice}::uuid, 'FIBU_EXPORT', ${sessionAlice}, 'totp',
                  now() + interval '1 hour', now() + interval '1 hour 5 minutes')`,
      ),
      { sqlState: '42501' },
    );
  });

  it('lässt nur das einmalige Einlösen zu (Trigger, auch für den Owner)', async () => {
    const issued = await issue({ action: 'FIBU_EXPORT', sessionRef: sessionRef('trigger') });
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE staff_step_up_grant SET action = 'FIBU_SETTINGS', consumed_at = now() WHERE id = ${issued.id}::uuid`,
      { sqlState: '55000', meldung: 'step-up grant may only be consumed' },
    );
    await owner.$executeRaw`UPDATE staff_step_up_grant SET consumed_at = now() WHERE id = ${issued.id}::uuid`;
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE staff_step_up_grant SET consumed_at = now() WHERE id = ${issued.id}::uuid`,
      { sqlState: '55000', meldung: 'step-up grant already consumed' },
    );
  });

  it.each([
    ['action', `'fibu-post'`, 'staff_step_up_grant_action_check'],
    ['session_ref', `'kein-hash'`, 'staff_step_up_grant_session_ref_check'],
    ['method', `'backup_code'`, 'staff_step_up_grant_method_check'],
  ])('prüft das Format von %s', async (column, value, constraint) => {
    const values = {
      action: `'FIBU_EXPORT'`,
      session_ref: `'${sessionAlice}'`,
      method: `'totp'`,
      [column]: value,
    };
    await dbAbgewiesen(
      owner.$executeRawUnsafe(
        `INSERT INTO staff_step_up_grant (tenant_id, staff_user_id, action, session_ref, method, expires_at)
         VALUES ('${tenantA}', '${alice}', ${values.action}, ${values.session_ref}, ${values.method}, now() + interval '5 minutes')`,
      ),
      // Raw-SQL über Prisma nennt die Bedingung nur in der Datenbankmeldung.
      { sqlState: '23514', meldung: constraint },
    );
  });

  it('begrenzt die Gültigkeit auf 15 Minuten (CHECK und Helfer)', async () => {
    await dbAbgewiesen(
      owner.$executeRaw`INSERT INTO staff_step_up_grant
        (tenant_id, staff_user_id, action, session_ref, method, expires_at)
        VALUES (${tenantA}::uuid, ${alice}::uuid, 'FIBU_EXPORT', ${sessionAlice}, 'totp',
                now() + interval '16 minutes')`,
      { sqlState: '23514', meldung: 'staff_step_up_grant_expiry_check' },
    );
    await expect(issue({ action: 'FIBU_EXPORT' }, 16 * 60)).rejects.toBeInstanceOf(RangeError);
  });
});
