// Fachkatalog: FIBU-AKTEUR-001
//
// Kontoart in staff_user (F5, ADR 0016; Migration 20261216180100): Person der
// Kanzlei (STAFF) oder Prüferkonto (FIBU_AUDITOR). Gegen eine migrierte
// Datenbank: Standard STAFF, Kontoart unveränderlich (auch für den Owner und
// die App-Rolle), Prüferkonten erhalten weder Rollen noch Einzelrechte – weder
// beim Anlegen noch durch Umhängen einer bestehenden Zeile. Personen der
// Kanzlei behalten Rollen und Rechte, auch die neuen fibu-Rechte. Die
// Prüferfreigaben selbst liegen in fibu (Vertragsregel FIBU-AUDITOR-ACCESS-001).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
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

function alsStaff<T>(tenantId: string, actorId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true),set_config('app.current_actor_id',${actorId},true),set_config('app.current_actor_type','STAFF',true)`;
    return fn(tx);
  });
}

describe('staff_user.account_kind (F5)', () => {
  const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  let tenantId: string;
  let admin: string;
  let mitarbeiterin: string;
  let pruefer: string;

  async function konto(name: string, accountKind?: 'STAFF' | 'FIBU_AUDITOR') {
    return (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `kontoart-${name}-${suffix}@example.test`,
          fullName: `Kontoart ${name}`,
          passwordHash: 'x',
          ...(accountKind ? { accountKind } : {}),
        },
      })
    ).id;
  }

  beforeAll(async () => {
    tenantId = (
      await owner.tenant.create({ data: { slug: `kontoart-${suffix}`, name: 'Kontoart' } })
    ).id;
    admin = await konto('admin');
    await owner.staffRole.create({ data: { staffUserId: admin, role: 'ADMIN' } });
    mitarbeiterin = await konto('mitarbeiterin');
    pruefer = await konto('pruefer', 'FIBU_AUDITOR');
  });

  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  it('legt Konten standardmäßig als Person der Kanzlei an', async () => {
    const zeile = await owner.staffUser.findUniqueOrThrow({
      where: { id: mitarbeiterin },
      select: { accountKind: true },
    });
    expect(zeile.accountKind).toBe('STAFF');
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: pruefer } })).accountKind).toBe(
      'FIBU_AUDITOR',
    );
  });

  it('hält die Kontoart unveränderlich, auch für den Owner', async () => {
    await dbAbgewiesen(
      owner.staffUser.update({
        where: { id: mitarbeiterin },
        data: { accountKind: 'FIBU_AUDITOR' },
      }),
      { sqlState: '55000', meldung: 'staff account kind is immutable' },
    );
    await dbAbgewiesen(
      owner.staffUser.update({ where: { id: pruefer }, data: { accountKind: 'STAFF' } }),
      { sqlState: '55000', meldung: 'staff account kind is immutable' },
    );
    // Andere Spalten bleiben änderbar; die Kontoart bleibt dabei stehen.
    await owner.staffUser.update({ where: { id: pruefer }, data: { active: false } });
    await owner.staffUser.update({ where: { id: pruefer }, data: { active: true } });
  });

  it('hält die Kontoart auch für die App-Rolle unveränderlich', async () => {
    await dbAbgewiesen(
      alsStaff(
        tenantId,
        admin,
        (tx) =>
          tx.$executeRaw`UPDATE staff_user SET account_kind = 'STAFF' WHERE id = ${pruefer}::uuid`,
      ),
      { sqlState: '55000', meldung: 'staff account kind is immutable' },
    );
  });

  it('verweigert einem Prüferkonto Rollen und Einzelrechte', async () => {
    await dbAbgewiesen(
      owner.staffRole.create({ data: { staffUserId: pruefer, role: 'EMPLOYEE' } }),
      {
        sqlState: '23514',
        meldung: 'auditor accounts hold no roles or permissions',
      },
    );
    for (const permission of ['FIBU_BOOK', 'FIBU_POST', 'FIBU_ADMIN', 'PAYROLL_MANAGE'] as const) {
      await dbAbgewiesen(
        owner.staffPermission.create({ data: { staffUserId: pruefer, permission } }),
        { sqlState: '23514', meldung: 'auditor accounts hold no roles or permissions' },
      );
    }
    expect(await owner.staffRole.count({ where: { staffUserId: pruefer } })).toBe(0);
    expect(await owner.staffPermission.count({ where: { staffUserId: pruefer } })).toBe(0);
  });

  it('verweigert das Umhängen bestehender Rollen und Rechte auf ein Prüferkonto', async () => {
    await owner.staffRole.create({ data: { staffUserId: mitarbeiterin, role: 'EMPLOYEE' } });
    await owner.staffPermission.create({
      data: { staffUserId: mitarbeiterin, permission: 'FIBU_BOOK' },
    });
    // staff_role: Die Identität einer Rolle sperrt schon staff_role_auth_state_lock
    // (früher in alphabetischer Reihenfolge); staff_role_no_fibu_auditor greift
    // dahinter zusätzlich.
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE staff_role SET staff_user_id = ${pruefer}::uuid WHERE staff_user_id = ${mitarbeiterin}::uuid`,
      { meldung: 'Staff-Rollenidentitaet ist unveraenderlich.' },
    );
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE staff_permission SET staff_user_id = ${pruefer}::uuid WHERE staff_user_id = ${mitarbeiterin}::uuid`,
      { sqlState: '23514', meldung: 'auditor accounts hold no roles or permissions' },
    );
  });

  it('vergibt Personen der Kanzlei die drei fibu-Rechte', async () => {
    for (const permission of ['FIBU_POST', 'FIBU_ADMIN'] as const) {
      await owner.staffPermission.create({ data: { staffUserId: mitarbeiterin, permission } });
    }
    const rechte = await owner.staffPermission.findMany({
      where: { staffUserId: mitarbeiterin },
      select: { permission: true },
      orderBy: { permission: 'asc' },
    });
    expect(rechte.map((r) => r.permission)).toEqual(['FIBU_BOOK', 'FIBU_POST', 'FIBU_ADMIN']);
  });
});
