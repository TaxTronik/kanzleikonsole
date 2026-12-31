// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001
//
// E18 (K-R17; Migrationen 20261218150000 und 20261218150100): Prüferkonten
// (staff_user.account_kind = FIBU_AUDITOR) anlegen, ändern und löschen nur mit
// dem Einzelrecht FIBU_AUDITOR_MANAGE; ADMIN und PARTNER implizit (Trigger
// staff_user_auditor_account_guard über app.expansion_staff_permission).
// Gegen eine migrierte Datenbank über die App-Rolle (RLS) mit Staff-Kontext:
//
// - ohne das Recht abgewiesen, auch mit FIBU_ADMIN; mit dem Recht, als ADMIN
//   oder PARTNER erlaubt (Anlegen, Sperren, Löschen);
// - ein Prüferkonto ändert nie ein anderes Prüferkonto und nie den eigenen
//   Status, Namen oder die Adresse; das eigene Kennwort bleibt möglich, die
//   letzte Anmeldung schreibt nur der Eigentümer (staff_user_column_guard);
// - ein deaktivierter Akteur mit dem Recht und ein Portal-Kontakt werden
//   abgewiesen; ohne Akteurskontext (Owner: Anmeldung, CLI, Seeds) und als
//   Systemakteur gilt der Trigger nicht, ein Systemakteur ändert aber gar kein
//   Konto (Policy staff_user_update);
// - Konten der Kanzlei bleiben unberührt (Gegenprobe).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
});

type Tx = Prisma.TransactionClient;
type AkteurTyp = 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT';

/** Die Zeile ist für die Person nicht vorhanden. */
const UNSICHTBAR = { prismaCode: 'P2025' } as const;
const ABGEWIESEN = {
  sqlState: '42501',
  meldung: 'auditor accounts require FIBU_AUDITOR_MANAGE',
} as const;

function als<T>(
  tenantId: string,
  actorId: string,
  fn: (tx: Tx) => Promise<T>,
  typ: AkteurTyp = 'STAFF',
): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true),set_config('app.current_actor_id',${actorId},true),set_config('app.current_actor_type',${typ},true)`;
    return fn(tx);
  });
}

describe('staff_user_auditor_account_guard (E18)', () => {
  const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  let tenantId: string;
  let andererTenant: string;
  const k: Record<string, string> = {};

  async function konto(
    name: string,
    daten: {
      tenant?: string;
      accountKind?: 'STAFF' | 'FIBU_AUDITOR';
      role?: 'ADMIN' | 'PARTNER' | 'EMPLOYEE';
      rechte?: Array<'FIBU_ADMIN' | 'FIBU_AUDITOR_MANAGE' | 'FIBU_BOOK'>;
      active?: boolean;
    } = {},
  ) {
    const id = (
      await owner.staffUser.create({
        data: {
          tenantId: daten.tenant ?? tenantId,
          email: `e18-${name}-${suffix}@example.test`,
          fullName: `E18 ${name}`,
          passwordHash: 'x',
          active: daten.active ?? true,
          ...(daten.accountKind ? { accountKind: daten.accountKind } : {}),
        },
      })
    ).id;
    if (daten.role) await owner.staffRole.create({ data: { staffUserId: id, role: daten.role } });
    for (const permission of daten.rechte ?? []) {
      await owner.staffPermission.create({ data: { staffUserId: id, permission } });
    }
    k[name] = id;
    return id;
  }

  function neuesPrueferkonto(tx: Tx, name: string, tenant = tenantId) {
    return tx.staffUser.create({
      data: {
        id: randomUUID(),
        tenantId: tenant,
        email: `e18-neu-${name}-${suffix}@example.test`,
        fullName: `E18 neu ${name}`,
        passwordHash: 'x',
        accountKind: 'FIBU_AUDITOR',
      },
      select: { id: true },
    });
  }

  beforeAll(async () => {
    tenantId = (await owner.tenant.create({ data: { slug: `e18-${suffix}`, name: 'E18' } })).id;
    andererTenant = (
      await owner.tenant.create({ data: { slug: `e18-b-${suffix}`, name: 'E18 B' } })
    ).id;
    await konto('admin', { role: 'ADMIN' });
    await konto('partner', { role: 'PARTNER' });
    await konto('fibuAdmin', { role: 'EMPLOYEE', rechte: ['FIBU_ADMIN', 'FIBU_BOOK'] });
    await konto('beauftragt', { role: 'EMPLOYEE', rechte: ['FIBU_AUDITOR_MANAGE'] });
    await konto('beauftragtInaktiv', {
      role: 'EMPLOYEE',
      rechte: ['FIBU_AUDITOR_MANAGE'],
      active: false,
    });
    await konto('fremdBeauftragt', {
      tenant: andererTenant,
      role: 'EMPLOYEE',
      rechte: ['FIBU_AUDITOR_MANAGE'],
    });
    await konto('mitarbeiterin', { role: 'EMPLOYEE' });
    await konto('pruefer', { accountKind: 'FIBU_AUDITOR' });
    await konto('pruefer2', { accountKind: 'FIBU_AUDITOR' });
  });

  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  it('Anlegen: ohne das Recht abgewiesen, auch mit FIBU_ADMIN', async () => {
    for (const akteur of ['fibuAdmin', 'mitarbeiterin'] as const) {
      await dbAbgewiesen(
        als(tenantId, k[akteur]!, (tx) => neuesPrueferkonto(tx, akteur)),
        ABGEWIESEN,
        akteur,
      );
    }
    expect(
      await owner.staffUser.count({
        where: { tenantId, email: { startsWith: 'e18-neu-' }, accountKind: 'FIBU_AUDITOR' },
      }),
    ).toBe(0);
  });

  it('Anlegen: mit dem Recht und als ADMIN oder PARTNER erlaubt', async () => {
    for (const akteur of ['beauftragt', 'admin', 'partner'] as const) {
      const { id } = await als(tenantId, k[akteur]!, (tx) => neuesPrueferkonto(tx, akteur));
      const zeile = await owner.staffUser.findUniqueOrThrow({
        where: { id },
        select: { accountKind: true, tenantId: true },
      });
      expect(zeile, akteur).toEqual({ accountKind: 'FIBU_AUDITOR', tenantId });
    }
  });

  it('Anlegen: inaktiver Akteur mit dem Recht, Prüferkonto und Portal-Kontakt abgewiesen', async () => {
    await dbAbgewiesen(
      als(tenantId, k['beauftragtInaktiv']!, (tx) => neuesPrueferkonto(tx, 'inaktiv')),
      ABGEWIESEN,
    );
    await dbAbgewiesen(
      als(tenantId, k['pruefer']!, (tx) => neuesPrueferkonto(tx, 'pruefer')),
      ABGEWIESEN,
    );
    await dbAbgewiesen(
      als(tenantId, randomUUID(), (tx) => neuesPrueferkonto(tx, 'portal'), 'CLIENT_CONTACT'),
      ABGEWIESEN,
    );
  });

  it('Anlegen: das Recht gilt nur im eigenen Tenant', async () => {
    // Person mit dem Recht in einem anderen Tenant, Kontext dieses Tenants.
    await dbAbgewiesen(
      als(tenantId, k['fremdBeauftragt']!, (tx) => neuesPrueferkonto(tx, 'fremd')),
      ABGEWIESEN,
    );
  });

  it('Sperren und Ändern: ohne das Recht abgewiesen, mit dem Recht erlaubt', async () => {
    await dbAbgewiesen(
      als(tenantId, k['fibuAdmin']!, (tx) =>
        tx.staffUser.update({ where: { id: k['pruefer'] }, data: { active: false } }),
      ),
      ABGEWIESEN,
    );
    await dbAbgewiesen(
      als(tenantId, k['mitarbeiterin']!, (tx) =>
        tx.staffUser.update({ where: { id: k['pruefer'] }, data: { passwordHash: 'neu' } }),
      ),
      ABGEWIESEN,
    );
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer'] } })).active).toBe(
      true,
    );

    await als(tenantId, k['beauftragt']!, (tx) =>
      tx.staffUser.update({ where: { id: k['pruefer'] }, data: { active: false } }),
    );
    await als(tenantId, k['admin']!, (tx) =>
      tx.staffUser.update({ where: { id: k['pruefer'] }, data: { active: true } }),
    );
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer'] } })).active).toBe(
      true,
    );
  });

  it('Prüferkonto selbst: nie ein anderes Konto, nie Status, Name oder Adresse; Anmeldung ja', async () => {
    await dbAbgewiesen(
      als(tenantId, k['pruefer']!, (tx) =>
        tx.staffUser.update({ where: { id: k['pruefer2'] }, data: { active: false } }),
      ),
      UNSICHTBAR,
    );
    for (const data of [
      { active: false },
      { fullName: 'Anders' },
      { email: `e18-anders-${suffix}@example.test` },
    ]) {
      await dbAbgewiesen(
        als(tenantId, k['pruefer']!, (tx) =>
          tx.staffUser.update({ where: { id: k['pruefer'] }, data }),
        ),
        ABGEWIESEN,
        JSON.stringify(data),
      );
    }
    await als(tenantId, k['pruefer']!, (tx) =>
      tx.staffUser.update({
        where: { id: k['pruefer'] },
        data: {
          passwordHash: 'neu',
          failedLoginCount: 0,
          lastLoginAt: new Date(),
          authRevision: { increment: 1 },
        },
      }),
    );
    expect(
      await owner.staffUser.findUniqueOrThrow({
        where: { id: k['pruefer'] },
        select: { passwordHash: true, authRevision: true, lastLoginAt: true },
      }),
    ).toEqual({ passwordHash: 'neu', authRevision: 1, lastLoginAt: expect.any(Date) });
  });

  it('Löschen: über die App-Rolle niemand, auch nicht mit dem Recht oder als ADMIN', async () => {
    const opfer = await konto('loeschen', { accountKind: 'FIBU_AUDITOR' });
    for (const akteur of ['fibuAdmin', 'beauftragt', 'admin'] as const) {
      await dbAbgewiesen(
        als(tenantId, k[akteur]!, (tx) => tx.staffUser.delete({ where: { id: opfer } })),
        UNSICHTBAR,
        akteur,
      );
    }
    expect(await owner.staffUser.count({ where: { id: opfer } })).toBe(1);
  });

  it('ohne Akteurskontext (Owner) gilt der Trigger nicht, ein Systemakteur ändert kein Konto', async () => {
    await owner.staffUser.update({ where: { id: k['pruefer2'] }, data: { active: false } });
    await owner.staffUser.update({ where: { id: k['pruefer2'] }, data: { active: true } });
    await dbAbgewiesen(
      als(
        tenantId,
        randomUUID(),
        (tx) =>
          tx.staffUser.update({ where: { id: k['pruefer2'] }, data: { failedLoginCount: 1 } }),
        'SYSTEM',
      ),
      { sqlState: '42501', meldung: /row-level security policy for table "staff_user"/ },
    );
  });

  it('Gegenprobe: Konten der Kanzlei bleiben für Person und Leitung änderbar', async () => {
    await als(tenantId, k['mitarbeiterin']!, (tx) =>
      tx.staffUser.update({
        where: { id: k['mitarbeiterin'] },
        data: { reminderNotifyMode: 'MENTIONS_ONLY' },
      }),
    );
    await als(tenantId, k['admin']!, (tx) =>
      tx.staffUser.update({ where: { id: k['mitarbeiterin'] }, data: { active: false } }),
    );
    const { id } = await als(tenantId, k['admin']!, (tx) =>
      tx.staffUser.create({
        data: {
          tenantId,
          email: `e18-kanzlei-${suffix}@example.test`,
          fullName: 'E18 Kanzlei',
          passwordHash: 'x',
        },
        select: { id: true },
      }),
    );
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id } })).accountKind).toBe('STAFF');
  });
});
