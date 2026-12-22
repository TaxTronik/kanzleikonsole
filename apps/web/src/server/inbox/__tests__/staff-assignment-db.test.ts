// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Fachkatalog: ACCESS-STAFF-PERMISSION-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// Zugewiesene Mandantenpost nach dem Verlust von Konto, Recht oder
// Mandantenzugriff, gegen echtes PostgreSQL als taxtronik_app:
//  - Antworten, Erledigen und Wiederöffnen bleiben für alle anderen möglich,
//  - Deaktivieren und Rechteentzug geben offene Verläufe in den Teamkorb,
//  - neue Zuordnungen an Personen ohne Zugriff bleiben verboten.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import {
  assertLoopbackDatabase,
  createInboxClient,
  createInboxDbFixture,
  createInboxStaff,
  staffSessionOf,
  type InboxDbFixture,
} from './inbox-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { prisma, prismaOwner as owner, withTenantContext, type TxClient } from '@taxtronik/db';
import {
  setActiveAction,
  setPermissionsAction,
  setRolesAction,
} from '@/app/staff/(protected)/admin/users/actions';
import { formRevision } from '@/server/actions/form-revision';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { createPortalInboxThreadTx } from '../portal-mutations';
import { listStaffInboxThreadsTx } from '../queries';
import {
  claimInboxThreadTx,
  reopenInboxThreadTx,
  replyInboxThreadTx,
  resolveInboxThreadTx,
} from '../staff-mutations';
import { portalInboxWorkExtension } from '../work-extension';

// B-02: lokal per PORTAL_INBOX_ASSIGNMENT_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.PORTAL_INBOX_ASSIGNMENT_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'PORTAL_INBOX_ASSIGNMENT_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('PORTAL_INBOX_ASSIGNMENT_DB_TEST');

(enabled ? describe : describe.skip)('Mandantenpost: Zuweisung ohne Zugriff', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    h.session = admin();
  });

  const admin = () => staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  const asAdmin = <T>(run: (tx: TxClient) => Promise<T>) =>
    withTenantContext({ tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' }, run);

  /** Neuer Verlauf des Kontakts, der Person zugewiesen (Anlage über die App-Rolle). */
  async function assignedThread(staffId: string, target = f): Promise<string> {
    const { threadId } = await withTenantContext(
      { tenantId: f.tenantId, actorId: target.contactId, actorType: 'CLIENT_CONTACT' },
      (tx) =>
        createPortalInboxThreadTx(
          tx,
          { tenantId: f.tenantId, clientId: target.clientId, contactId: target.contactId },
          {
            subject: 'Rückfrage zum Bescheid',
            topic: 'GENERAL',
            body: 'Guten Tag',
            clientMutationId: randomUUID(),
          },
        ),
    );
    await asAdmin((tx) =>
      tx.portalInboxThread.update({
        where: { id: threadId },
        data: { assignedStaffId: staffId },
      }),
    );
    return threadId;
  }

  const assignee = async (threadId: string) =>
    (
      await owner.portalInboxThread.findUniqueOrThrow({
        where: { id: threadId },
        select: { assignedStaffId: true },
      })
    ).assignedStaffId;

  /** Teamkorb der Eingangsliste und des Arbeitskorbs, wie ihn die Admin-Person sieht. */
  const teamBaskets = () =>
    asAdmin(async (tx) => {
      const list = await listStaffInboxThreadsTx(tx, admin(), { scope: 'team' });
      const work = await portalInboxWorkExtension(f.tenantId).load({
        tx,
        slot: 'team',
        staffId: f.adminId,
        clientAccess: await accessibleClientsWhereFor(tx, admin()),
        limit: 100,
      } as never);
      return { list: list.items.map((item) => item.id), work: work.map((item) => item.sourceId) };
    });

  const withdrawals: Array<[string, (staffId: string) => Promise<unknown>]> = [
    [
      'Konto deaktiviert',
      (id) => owner.staffUser.update({ where: { id }, data: { active: false } }),
    ],
    [
      'Postfachrecht entzogen',
      (id) =>
        owner.staffPermission.deleteMany({
          where: { staffUserId: id, permission: 'PORTAL_INBOX_MANAGE' },
        }),
    ],
  ];

  it.each(withdrawals)(
    '%s: andere antworten, erledigen und öffnen den Verlauf wieder',
    async (_label, withdraw) => {
      const staffId = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE', inbox: true });
      const threadId = await assignedThread(staffId);
      // Entzug an der Benutzerverwaltung vorbei: Die Zuweisung bleibt zunächst stehen.
      await withdraw(staffId);
      expect(await assignee(threadId)).toBe(staffId);

      await asAdmin((tx) =>
        replyInboxThreadTx(tx, admin(), {
          threadId,
          body: 'Wir kümmern uns darum.',
          clientMutationId: randomUUID(),
        }),
      );
      expect(await asAdmin((tx) => resolveInboxThreadTx(tx, admin(), threadId))).toEqual({
        resolved: true,
      });
      expect(await asAdmin((tx) => reopenInboxThreadTx(tx, admin(), threadId))).toEqual({
        reopened: true,
      });
      // Wieder geöffnet liegt der Verlauf im Teamkorb statt bei der Person ohne Zugriff.
      expect(await assignee(threadId)).toBeNull();
      expect(await asAdmin((tx) => claimInboxThreadTx(tx, admin(), threadId))).toEqual({
        claimed: true,
      });
    },
  );

  it('behält beim Wiederöffnen eine weiterhin berechtigte Zuweisung', async () => {
    const threadId = await assignedThread(f.caseworkerId);
    await asAdmin((tx) => resolveInboxThreadTx(tx, admin(), threadId));
    await asAdmin((tx) => reopenInboxThreadTx(tx, admin(), threadId));
    expect(await assignee(threadId)).toBe(f.caseworkerId);
  });

  it('weist neue Zuordnungen an Personen ohne Zugriff weiter ab', async () => {
    const withoutRight = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE' });
    const threadId = await assignedThread(f.caseworkerId);
    await dbAbgewiesen(
      asAdmin((tx) =>
        tx.portalInboxThread.update({
          where: { id: threadId },
          data: { assignedStaffId: withoutRight },
        }),
      ),
      'Thread-Zuweisung vermittelt keinen Inbox-/Mandantenzugriff',
    );
  });

  it('gibt offene Verläufe beim Deaktivieren in den Teamkorb', async () => {
    const staffId = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE', inbox: true });
    const open = await assignedThread(staffId);
    const resolved = await assignedThread(staffId);
    await asAdmin((tx) => resolveInboxThreadTx(tx, admin(), resolved));
    const colleague = await assignedThread(f.caseworkerId);
    expect((await teamBaskets()).list).not.toContain(open);

    expect(await setActiveAction({ userId: staffId, active: false })).toEqual({ ok: true });

    const baskets = await teamBaskets();
    expect(baskets.list).toContain(open);
    expect(baskets.work).toContain(open);
    expect(baskets.list).not.toContain(colleague);
    expect(await assignee(colleague)).toBe(f.caseworkerId);
    // Ein erledigter Verlauf behält die Person als Vergangenheit.
    expect(await assignee(resolved)).toBe(staffId);
    expect(
      await owner.auditLog.findMany({
        where: { tenantId: f.tenantId, action: 'portal_inbox.thread_released' },
        select: { actorType: true, actorId: true, resourceId: true, before: true, after: true },
      }),
    ).toEqual([
      {
        actorType: 'STAFF',
        actorId: f.adminId,
        resourceId: open,
        before: { assignedStaffId: staffId },
        after: { assignedStaffId: null },
      },
    ]);
  });

  it('sperrt beim Deaktivieren nicht gegen eine gleichzeitige Antwort im selben Verlauf', async () => {
    const staffId = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE', inbox: true });
    const threadId = await assignedThread(staffId);
    let deactivation: Promise<unknown> = Promise.resolve();
    // Die Antwort hält den Verlauf, bis das Deaktivieren auf ihn wartet, und
    // schreibt erst dann ihren Audit-Eintrag.
    await asAdmin(async (tx) => {
      const [own] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT id FROM portal_inbox_thread WHERE id = ${threadId}::uuid FOR UPDATE`;
      deactivation = setActiveAction({ userId: staffId, active: false });
      await vi.waitFor(
        async () => {
          const [blocked] = await owner.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS count FROM pg_stat_activity
             WHERE ${own!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(blocked?.count).toBeGreaterThan(0);
        },
        { timeout: 4_000, interval: 25 },
      );
      await replyInboxThreadTx(tx, admin(), {
        threadId,
        body: 'Wir kümmern uns darum.',
        clientMutationId: randomUUID(),
      });
    });
    expect(await deactivation).toEqual({ ok: true });
    expect(await assignee(threadId)).toBeNull();
  });

  it('gibt beim Deaktivieren auch mehr Verläufe frei, als ein Abschnitt fasst', async () => {
    const staffId = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE', inbox: true });
    await owner.$executeRaw`
      INSERT INTO portal_inbox_thread
             (tenant_id, client_id, subject, created_by_contact_id, assigned_staff_id)
      SELECT ${f.tenantId}::uuid, ${f.clientId}::uuid, 'Verlauf ' || n, ${f.contactId}::uuid,
             ${staffId}::uuid
        FROM generate_series(1, 120) AS n`;
    expect(await setActiveAction({ userId: staffId, active: false })).toEqual({ ok: true });
    expect(await owner.portalInboxThread.count({ where: { assignedStaffId: staffId } })).toBe(0);
    expect(
      await owner.auditLog.count({
        where: {
          tenantId: f.tenantId,
          action: 'portal_inbox.thread_released',
          before: { path: ['assignedStaffId'], equals: staffId },
        },
      }),
    ).toBe(120);
  });

  it('gibt offene Verläufe beim Entzug des Postfachrechts frei, nicht bei anderen Rechten', async () => {
    const staffId = await createInboxStaff(owner, f.tenantId, { role: 'EMPLOYEE', inbox: true });
    await owner.staffPermission.create({
      data: { staffUserId: staffId, permission: 'CLIENT_CREATE' },
    });
    const threadId = await assignedThread(staffId);
    const ohneAnlage = await setPermissionsAction({
      userId: staffId,
      expectedRevision: formRevision(['CLIENT_CREATE', 'PORTAL_INBOX_MANAGE']),
      permissions: ['PORTAL_INBOX_MANAGE'],
    });
    expect(ohneAnlage).toMatchObject({ ok: true });
    expect(await assignee(threadId)).toBe(staffId);
    expect(
      await setPermissionsAction({
        userId: staffId,
        expectedRevision: ohneAnlage.revision!,
        permissions: [],
      }),
    ).toMatchObject({ ok: true });
    expect(await assignee(threadId)).toBeNull();
  });

  it('gibt nach dem Rollenentzug nur Verläufe ohne verbleibenden Zugriff frei', async () => {
    const partner = await createInboxStaff(owner, f.tenantId, { role: 'PARTNER', inbox: true });
    const secret = {
      ...f,
      ...(await createInboxClient(owner, f.tenantId, f.adminId, 'Vertraulich Beispiel GmbH')),
    };
    await owner.client.update({ where: { id: secret.clientId }, data: { vertraulich: true } });
    const open = await assignedThread(partner);
    const confidential = await assignedThread(partner, secret);
    // Als EMPLOYEE bleibt das Postfachrecht, nicht aber der vertrauliche Mandant.
    expect(
      await setRolesAction({
        userId: partner,
        expectedRevision: formRevision(['PARTNER']),
        roles: ['EMPLOYEE'],
      }),
    ).toMatchObject({ ok: true });
    expect(await assignee(open)).toBe(partner);
    expect(await assignee(confidential)).toBeNull();
  });

  it('löst verwaiste Zuweisungen nur für Kanzleileitung und System im eigenen Tenant', async () => {
    const release = (actorId: string | null, actorType: 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT') =>
      withTenantContext(
        { tenantId: f.tenantId, actorId, actorType },
        (tx) =>
          tx.$queryRaw<unknown[]>`
          SELECT thread_id::text FROM app.portal_inbox_release_stale_assignments(NULL::uuid, 500)`,
      );
    for (const [id, type] of [
      [f.caseworkerId, 'STAFF'],
      [f.contactId, 'CLIENT_CONTACT'],
    ] as const) {
      await dbAbgewiesen(release(id, type), { sqlState: '42501' }, type);
    }
    const other = await createInboxDbFixture(owner);
    const foreign = await withTenantContext(
      { tenantId: other.tenantId, actorId: other.contactId, actorType: 'CLIENT_CONTACT' },
      (tx) =>
        createPortalInboxThreadTx(tx, other, {
          subject: 'Fremder Tenant',
          topic: 'GENERAL',
          body: 'Guten Tag',
          clientMutationId: randomUUID(),
        }),
    );
    await withTenantContext(
      { tenantId: other.tenantId, actorId: other.adminId, actorType: 'STAFF' },
      (tx) =>
        tx.portalInboxThread.update({
          where: { id: foreign.threadId },
          data: { assignedStaffId: other.caseworkerId },
        }),
    );
    await owner.staffUser.update({ where: { id: other.caseworkerId }, data: { active: false } });
    await release(null, 'SYSTEM');
    expect(await assignee(foreign.threadId)).toBe(other.caseworkerId);
  });
});
