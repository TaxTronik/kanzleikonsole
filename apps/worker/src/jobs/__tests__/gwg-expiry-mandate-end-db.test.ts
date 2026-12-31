// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001, CLIENT-MANDATE-LIFECYCLE-001, ACCESS-NOTIFICATION-RECIPIENT-001,
// GWG-ACTIVATION-GATE-001
// =============================================================================
// gwg-expiry-check gegen PostgreSQL (App-Rolle):
//
// - Beendete und anonymisierte Mandate: Der Statuswechsel auf EXPIRED läuft
//   weiter, Ablaufhinweise und Auto-Anforderungen entfallen.
// - Der Hinweis der Stufe 3 gehört zur Transaktion des Statuswechsels. Bricht
//   er ab, bleibt die Prüfung VERIFIED und der nächste Lauf holt beides nach;
//   früher war sie danach EXPIRED und nie wieder Kandidat.
// - Eine gescheiterte Prüfung hält die übrigen des Tenants nicht auf.
// - Eine vernichtete Prüfung ist unveränderlich und wird übergangen
//   (GWG-RETENTION-DESTRUCTION-001).
//
// Nur mit ausdrücklichem Opt-in im db-Job (DB_TESTS=1).
// Redis (Portal-Widerruf) ist eine Attrappe.
// =============================================================================

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  assertAppRoleConnection,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
  type Owner,
} from '../../__tests__/app-role-db';

const h = vi.hoisted(() => ({ failNotice: null as string | null }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: { eval: async () => 'OK' } }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// Echter Benachrichtigungsweg; auf Wunsch scheitert der Hinweis einer Prüfung.
vi.mock('../../notify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../notify')>();
  return {
    ...actual,
    notify: async (...args: Parameters<typeof actual.notify>) => {
      const result = await actual.notify(...args);
      const inputs = Array.isArray(args[1]) ? args[1] : [args[1]];
      if (h.failNotice && inputs.some((input) => input.resourceId === h.failNotice)) {
        throw new Error('connection terminated');
      }
      return result;
    },
  };
});

import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import { lockGwgCheckLifecycleTx } from '@taxtronik/gwg/check-lifecycle';
import { processors } from './mocks/bullmq';
import '../gwg-expiry-check';

const DAY_MS = 24 * 60 * 60 * 1000;

dbSuite('gwg-expiry-check: Mandatsende und Hinweis der Stufe 3', () => {
  const owner: Owner = prismaOwner;
  const tenants: string[] = [];
  // Im Fenster der Stufe 1.
  const soon = { validUntil: new Date(Date.now() + 60 * DAY_MS) };

  async function tenantWithAdmin(label: string): Promise<{ tenant: string; admin: string }> {
    const tenant = await createTenantFixture(owner, label);
    tenants.push(tenant);
    const admin = await createStaffFixture(owner, tenant, { name: label, role: 'ADMIN' });
    return { tenant, admin };
  }

  async function clientWithCheck(
    tenant: string,
    admin: string,
    label: string,
    options: { validUntil: Date; idExpiryDate?: Date },
  ): Promise<{ client: string; check: string }> {
    const client = await createActiveClientFixture(owner, tenant, admin, label, options);
    const check = await owner.gwgCheck.findFirstOrThrow({
      where: { clientId: client },
      select: { id: true },
    });
    return { client, check: check.id };
  }

  const statusOf = async (id: string) =>
    (await owner.gwgCheck.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

  // Gerade abgelaufen, erst nach dem Aufbau: Die Aktivierung verlangt eine gültige Prüfung.
  // Mit Triggern deaktivierte schon dieses UPDATE den Mandanten, nicht erst der Lauf.
  // Einzeln in Anlagereihenfolge: Der Lauf sortiert nicht, liest „defekt“ so aber in der Regel
  // zuerst.
  const letExpire = (...checkIds: string[]) =>
    ohneSchutztrigger(async (tx) => {
      const validUntil = new Date(Date.now() - 1_000);
      for (const id of checkIds) await tx.gwgCheck.update({ where: { id }, data: { validUntil } });
    });

  const run = (tenantId: string) =>
    processors.get('gwg-expiry-check')!({ data: { tenantId } }) as Promise<Record<string, number>>;

  beforeAll(async () => {
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
  });

  beforeEach(() => {
    h.failNotice = null;
  });

  afterAll(async () => {
    await deleteTenantFixtures(owner, tenants);
  });

  it('mahnt beendete und anonymisierte Mandate nicht, schreibt den Status aber fort', async () => {
    const { tenant, admin } = await tenantWithAdmin('gwg-mandatsende');
    const idExpiryDate = new Date(Date.now() + 30 * DAY_MS);
    const ended = await clientWithCheck(tenant, admin, 'beendet', { ...soon, idExpiryDate });
    const endedExpired = await clientWithCheck(tenant, admin, 'beendet-abgelaufen', soon);
    const anonymized = await clientWithCheck(tenant, admin, 'anonymisiert', {
      ...soon,
      idExpiryDate,
    });
    await owner.client.updateMany({
      where: { id: { in: [ended.client, endedExpired.client] } },
      data: { mandateEndedAt: new Date() },
    });
    await owner.client.update({
      where: { id: anonymized.client },
      data: { allowActive: false, anonymizedAt: new Date() },
    });
    // Offene Vorwarnung aus der Zeit vor dem Mandatsende.
    await owner.notification.create({
      data: {
        tenantId: tenant,
        staffId: admin,
        kind: 'GWG_EXPIRY_90D',
        title: 'GwG-Prüfung läuft ab',
        resourceType: 'gwg_check',
        resourceId: ended.check,
      },
    });
    await letExpire(endedExpired.check);

    await expect(run(tenant)).resolves.toMatchObject({
      stage1: 0,
      stage2: 0,
      stage3: 0,
      idDocReminders: 0,
      idDocRequests: 0,
    });

    expect(await statusOf(ended.check)).toBe('VERIFIED');
    expect(await statusOf(endedExpired.check)).toBe('EXPIRED');
    expect(
      await owner.auditLog.count({ where: { tenantId: tenant, action: 'gwg.check.expire' } }),
    ).toBe(1);
    expect(
      await owner.client.findUniqueOrThrow({
        where: { id: endedExpired.client },
        select: { allowActive: true },
      }),
    ).toEqual({ allowActive: false });
    expect(await owner.request.count({ where: { tenantId: tenant } })).toBe(0);
    // Kein neuer Hinweis; die alte Vorwarnung ist geschlossen.
    expect(
      await owner.notification.findMany({
        where: { tenantId: tenant },
        select: { kind: true, resourceId: true, readAt: true },
      }),
    ).toEqual([{ kind: 'GWG_EXPIRY_90D', resourceId: ended.check, readAt: expect.any(Date) }]);
  });

  // GWG-ACTIVATION-GATE-001: Die neue Prüfung hält den Mandanten, der Ablauf die alte Prüfung.
  it('wartet auf eine zugleich begonnene neue Prüfung, statt sich mit ihr zu verklemmen', async () => {
    const { tenant, admin } = await tenantWithAdmin('gwg-neue-pruefung');
    const { client, check } = await clientWithCheck(tenant, admin, 'neu', soon);
    await letExpire(check);

    let lauf: ReturnType<typeof run> | undefined;
    await owner.$transaction(
      async (tx) => {
        await lockGwgCheckLifecycleTx(tx, { tenantId: tenant, clientId: client });
        await tx.gwgCheck.create({ data: { tenantId: tenant, clientId: client } });
        lauf = run(tenant);
        lauf.catch(() => undefined);
        await wartetAufSperre(prisma, await sitzung(tx), lauf);
        await tx.gwgCheck.update({ where: { id: check }, data: { status: 'EXPIRED' } });
      },
      { timeout: 15_000 },
    );

    // Den Status hat die neue Prüfung schon fortgeschrieben; der Lauf meldet nichts mehr.
    await expect(lauf).resolves.toMatchObject({ stage3: 0 });
    await expect(owner.client.findUniqueOrThrow({ where: { id: client } })).resolves.toMatchObject({
      allowActive: false,
    });
  });

  it('übergeht eine vernichtete Prüfung, die ihren Status behalten hat', async () => {
    const { tenant, admin } = await tenantWithAdmin('gwg-vernichtet');
    const vernichtet = await clientWithCheck(tenant, admin, 'vernichtet', soon);
    const laufend = await clientWithCheck(tenant, admin, 'laufend', soon);
    await ohneSchutztrigger((tx) =>
      tx.gwgCheck.update({ where: { id: vernichtet.check }, data: { destroyedAt: new Date() } }),
    );
    await letExpire(vernichtet.check, laufend.check);

    await expect(run(tenant)).resolves.toMatchObject({ stage3: 1 });

    expect(await statusOf(vernichtet.check)).toBe('VERIFIED');
    expect(await statusOf(laufend.check)).toBe('EXPIRED');
    expect(
      await owner.notification.count({ where: { tenantId: tenant, resourceId: vernichtet.check } }),
    ).toBe(0);
  });

  it('holt Statuswechsel und Hinweis der Stufe 3 gemeinsam nach, wenn der Hinweis scheitert', async () => {
    const { tenant, admin } = await tenantWithAdmin('gwg-hinweis');
    const defekt = await clientWithCheck(tenant, admin, 'defekt', soon);
    const gesund = await clientWithCheck(tenant, admin, 'gesund', soon);
    await letExpire(defekt.check, gesund.check);
    h.failNotice = defekt.check;

    await anwendungAbgewiesen(run(tenant), `${tenant}: connection terminated`);

    // Alles oder nichts: ohne Hinweis kein Statuswechsel. Die zweite Prüfung lief weiter.
    expect(await statusOf(defekt.check)).toBe('VERIFIED');
    expect(await statusOf(gesund.check)).toBe('EXPIRED');

    h.failNotice = null;
    await expect(run(tenant)).resolves.toMatchObject({ stage3: 1 });

    expect(await statusOf(defekt.check)).toBe('EXPIRED');
    const notes = await owner.notification.findMany({
      where: { tenantId: tenant, kind: 'GWG_EXPIRED' },
      select: { staffId: true, resourceId: true },
    });
    // Je Prüfung genau ein Hinweis, auch nach der Wiederholung.
    expect(notes.map((note) => `${note.staffId}|${note.resourceId}`).sort()).toEqual(
      [`${admin}|${defekt.check}`, `${admin}|${gesund.check}`].sort(),
    );
    expect(
      await owner.auditLog.count({ where: { tenantId: tenant, action: 'gwg.check.expire' } }),
    ).toBe(2);
  });
});
