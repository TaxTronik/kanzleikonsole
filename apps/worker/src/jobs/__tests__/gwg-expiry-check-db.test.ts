// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-REVERIFICATION-VALIDITY-001, GWG-RETENTION-DESTRUCTION-001, ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
// =============================================================================
// S-01 (Folgearbeit): gwg-expiry-check über die App-Rolle.
//
// Admin/Partner, Kandidaten, Stufe 3 (Check EXPIRED, Mandant deaktiviert,
// Audit, Widerrufsmarker), Portal-Widerruf, Hinweise, Ausweis-Erinnerung mit
// Auto-Anforderung und die Lösch-Queue der strukturierten Aufzeichnungen laufen
// im SYSTEM-Kontext des Tenants über taxtronik_app (RLS). Beim Owner-Client
// bleiben nur die tenantübergreifende Liste offener Widerrufsmarker und die
// Belegzählung der Lösch-Queue; jeder andere Owner-Zugriff ließe die Suite
// scheitern. Belegt: dieselben Statuswechsel, Audit-Ereignisse, Hinweise und
// Anforderungen wie zuvor, und die ablaufende Prüfung eines fremden Tenants
// bleibt unsichtbar und unverändert. Ein Ausweis aus Vorder- und Rückseite in
// zwei Dateien ergibt eine Anforderung und je Empfänger einen Hinweis.
//
// Redis (Portal-Widerruf) ist eine Attrappe. Nur mit ausdrücklichem Opt-in im
// db-Job (WORKER_DB_TEST=1). Die Tenants behalten ihre append-only Audit-Zeilen
// und GwG-Prüfungen in der Wegwerf-Datenbank.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
  ownerAccess,
  resetOwnerAccess,
  type Owner,
} from '../../__tests__/app-role-db';

// B-02: lokal per WORKER_DB_TEST=1, im db-CI-Job per DB_TESTS=1 (Glob über alle
// *-db.test.ts). In CI scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

const redis = vi.hoisted(() => ({ revoked: [] as string[] }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({
  connection: {
    eval: async (_script: string, _keys: number, key: string) => {
      redis.revoked.push(key);
      return 'OK';
    },
  },
}));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return {
    ...actual,
    prismaOwner: guardOwnerClient(actual.prismaOwner, ['client.findMany', 'document.count']),
  };
});

import { prisma, withSystemContext } from '@taxtronik/db';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { processors } from './mocks/bullmq';
import '../gwg-expiry-check';

const describeDb = enabled ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;

describeDb('S-01 gwg-expiry-check via the app role', () => {
  let owner: Owner;
  const a = { tenant: '', admin: '', hb: '', stage1: '', stage3: '', contact: '', idDoc: '' };
  const checks = { stage1: '', stage3: '' };
  const b = { tenant: '', admin: '', client: '', check: '' };
  const zweiseitig: string[] = [];

  async function verifiedCheckOf(clientId: string): Promise<string> {
    return (await owner.gwgCheck.findFirstOrThrow({ where: { clientId }, select: { id: true } }))
      .id;
  }

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    const now = Date.now();
    a.tenant = await createTenantFixture(owner, 'gwg-expiry-a');
    a.admin = await createStaffFixture(owner, a.tenant, { name: 'gwg-a-admin', role: 'ADMIN' });
    a.hb = await createStaffFixture(owner, a.tenant, { name: 'gwg-a-hb' });
    // Stufe 1: Prüfung in 60 Tagen fällig, Ausweis in 30 Tagen.
    a.stage1 = await createActiveClientFixture(owner, a.tenant, a.admin, 'gwg-a-stage1', {
      validUntil: new Date(now + 60 * DAY_MS),
      idExpiryDate: new Date(now + 30 * DAY_MS),
    });
    // Stufe 3: Die Aktivierung verlangt eine gültige Prüfung; sie läuft erst am Ende ab.
    a.stage3 = await createActiveClientFixture(owner, a.tenant, a.admin, 'gwg-a-stage3', {
      validUntil: new Date(now + 60 * DAY_MS),
    });
    await owner.clientResponsibility.createMany({
      data: [a.stage1, a.stage3].map((clientId) => ({
        tenantId: a.tenant,
        clientId,
        staffId: a.hb,
        role: 'HAUPTBEARBEITER' as const,
      })),
    });
    a.contact = (
      await owner.clientContact.create({
        data: {
          tenantId: a.tenant,
          clientId: a.stage3,
          email: `gwg-contact-${a.stage3}@example.test`,
          fullName: 'Synthetic contact',
        },
        select: { id: true },
      })
    ).id;
    checks.stage1 = await verifiedCheckOf(a.stage1);
    checks.stage3 = await verifiedCheckOf(a.stage3);
    a.idDoc = (
      await owner.gwgIdDocument.findFirstOrThrow({
        where: { gwgCheckId: checks.stage1 },
        select: { id: true },
      })
    ).id;

    b.tenant = await createTenantFixture(owner, 'gwg-expiry-b');
    b.admin = await createStaffFixture(owner, b.tenant, { name: 'gwg-b-admin', role: 'ADMIN' });
    b.client = await createActiveClientFixture(owner, b.tenant, b.admin, 'gwg-b', {
      validUntil: new Date(now + 60 * DAY_MS),
    });
    b.check = await verifiedCheckOf(b.client);

    // Gerade abgelaufen, nicht seit Tagen: Grenze der Stufe 3. Mit Triggern deaktivierte
    // schon dieses UPDATE den Mandanten, nicht erst der Lauf.
    await ohneSchutztrigger((tx) =>
      tx.gwgCheck.update({
        where: { id: checks.stage3 },
        data: { validUntil: new Date(Date.now() - 1_000) },
      }),
    );
  });

  afterAll(async () => {
    if (owner) await deleteTenantFixtures(owner, [a.tenant, b.tenant, ...zweiseitig]);
  });

  it('eskaliert, deaktiviert und erinnert wie bisher, ohne Owner-Zugriff auf Mandantendaten', async () => {
    resetOwnerAccess();
    const result = await processors.get('gwg-expiry-check')!({ data: { tenantId: a.tenant } });

    expect(result).toEqual({
      stage1: 1,
      stage2: 0,
      stage3: 2,
      idDocReminders: 1,
      idDocRequests: 1,
      deletionDueNotices: 0,
    });
    // Stufe 3: Prüfung EXPIRED, Mandant deaktiviert, Marker nach Widerruf gelöscht.
    expect(
      await owner.gwgCheck.findUniqueOrThrow({
        where: { id: checks.stage3 },
        select: { status: true },
      }),
    ).toEqual({ status: 'EXPIRED' });
    expect(
      await owner.client.findUniqueOrThrow({
        where: { id: a.stage3 },
        select: { allowActive: true, portalSessionRevocationPendingAt: true },
      }),
    ).toEqual({ allowActive: false, portalSessionRevocationPendingAt: null });
    expect(redis.revoked).toEqual([`revoke:portal:${a.contact}`]);
    const audit = await owner.auditLog.findMany({
      where: { tenantId: a.tenant, actorType: 'SYSTEM' },
      select: { action: true, resourceId: true },
      orderBy: { id: 'asc' },
    });
    expect(audit).toEqual([
      { action: 'gwg.check.expire', resourceId: checks.stage3 },
      { action: 'client.deactivate.gwg_expired', resourceId: a.stage3 },
    ]);
    // Stufe 1 bleibt VERIFIED; Hinweise je Stufe und Ausweis.
    expect(
      await owner.gwgCheck.findUniqueOrThrow({
        where: { id: checks.stage1 },
        select: { status: true },
      }),
    ).toEqual({ status: 'VERIFIED' });
    const notes = await owner.notification.findMany({
      where: { tenantId: a.tenant },
      select: { staffId: true, kind: true, resourceId: true },
    });
    expect(notes.map((note) => `${note.kind}|${note.staffId}|${note.resourceId}`).sort()).toEqual(
      [
        `GWG_EXPIRED|${a.admin}|${checks.stage3}`,
        `GWG_EXPIRED|${a.hb}|${checks.stage3}`,
        `GWG_EXPIRY_90D|${a.hb}|${checks.stage1}`,
        `GWG_ID_EXPIRY_SOON|${a.hb}|${a.idDoc}`,
      ].sort(),
    );
    // Auto-Anforderung an den aktiven Mandanten, angelegt durch Admin/Partner.
    expect(
      await owner.request.findMany({
        where: { tenantId: a.tenant },
        select: { clientId: true, createdByStaff: true, linkedGwgIdDocumentId: true },
      }),
    ).toEqual([{ clientId: a.stage1, createdByStaff: a.admin, linkedGwgIdDocumentId: a.idDoc }]);
    expect(ownerAccess.denied).toEqual([]);
    expect([...new Set(ownerAccess.allowed)].sort()).toEqual(['client.findMany', 'document.count']);
  });

  it('lässt die ablaufende Prüfung eines fremden Tenants unsichtbar und unverändert', async () => {
    expect(await owner.notification.count({ where: { tenantId: b.tenant } })).toBe(0);
    expect(
      await owner.gwgCheck.findUniqueOrThrow({ where: { id: b.check }, select: { status: true } }),
    ).toEqual({ status: 'VERIFIED' });
    expect(
      await withSystemContext(a.tenant, (tx) => tx.gwgCheck.findMany({ where: { id: b.check } })),
    ).toEqual([]);
  });

  // GWG-IDENTIFICATION-EVIDENCE-001: Zwei Zeilen mit gleicher documentSetId sind ein Ausweis.
  describe('Ausweis aus Vorder- und Rückseite in zwei Dateien', () => {
    const run = (tenantId: string) =>
      processors.get('gwg-expiry-check')!({ data: { tenantId } }) as Promise<
        Record<string, number>
      >;
    const requestsOf = (tenantId: string) =>
      owner.request.findMany({
        where: { tenantId },
        select: { id: true, clientId: true, status: true, linkedGwgIdDocumentId: true },
      });
    const openIdNotes = (tenantId: string) =>
      owner.notification.findMany({
        where: {
          tenantId,
          kind: { in: ['GWG_ID_EXPIRY_SOON', 'GWG_ID_EXPIRED'] },
          readAt: null,
        },
        select: { kind: true, staffId: true, resourceId: true },
      });

    async function tenantWithTwoPages(label: string) {
      const tenant = await createTenantFixture(owner, label);
      zweiseitig.push(tenant);
      const admin = await createStaffFixture(owner, tenant, { name: label, role: 'ADMIN' });
      const client = await createActiveClientFixture(owner, tenant, admin, label, {
        idExpiryDate: new Date(Date.now() + 30 * DAY_MS),
        idPages: 2,
      });
      const pages = await owner.gwgIdDocument.findMany({
        where: { check: { clientId: client } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, documentSetId: true },
      });
      expect(pages).toHaveLength(2);
      expect(pages[0]!.documentSetId).toBe(pages[1]!.documentSetId);
      return { tenant, admin, client, front: pages[0]!.id, back: pages[1]!.id };
    }

    it('erzeugt eine Anforderung und einen Hinweis, auch im zweiten Lauf', async () => {
      const { tenant, admin, client, front } = await tenantWithTwoPages('gwg-zweiseitig');

      await expect(run(tenant)).resolves.toMatchObject({ idDocReminders: 1, idDocRequests: 1 });
      await expect(run(tenant)).resolves.toMatchObject({ idDocRequests: 0 });

      expect(await requestsOf(tenant)).toEqual([
        {
          id: expect.any(String),
          clientId: client,
          status: 'OPEN',
          linkedGwgIdDocumentId: front,
        },
      ]);
      expect(await openIdNotes(tenant)).toEqual([
        { kind: 'GWG_ID_EXPIRY_SOON', staffId: admin, resourceId: front },
      ]);

      // Ein weiterer Mandant hat einen eigenen Ausweis und eine eigene Anforderung.
      const other = await createActiveClientFixture(owner, tenant, admin, 'gwg-zweiseitig-2', {
        idExpiryDate: new Date(Date.now() + 30 * DAY_MS),
        idPages: 2,
      });
      await expect(run(tenant)).resolves.toMatchObject({ idDocRequests: 1 });
      expect((await requestsOf(tenant)).map((request) => request.clientId).sort()).toEqual(
        [client, other].sort(),
      );
    });

    it('erkennt die offene Anforderung an der anderen Seite und schließt deren Althinweis', async () => {
      const { tenant, admin, client, front, back } = await tenantWithTwoPages('gwg-rueckseite');
      const existing = await owner.request.create({
        data: {
          tenantId: tenant,
          clientId: client,
          title: 'Neuer Personalausweis erforderlich',
          description: 'Stand vor der Zusammenfassung je Ausweissatz',
          createdByStaff: admin,
          linkedGwgIdDocumentId: back,
        },
        select: { id: true },
      });
      await owner.notification.create({
        data: {
          tenantId: tenant,
          staffId: admin,
          kind: 'GWG_ID_EXPIRY_SOON',
          title: 'Ausweis läuft ab',
          resourceType: 'gwg_id_document',
          resourceId: back,
        },
      });

      await expect(run(tenant)).resolves.toMatchObject({ idDocRequests: 0 });

      expect((await requestsOf(tenant)).map((request) => request.id)).toEqual([existing.id]);
      expect(await openIdNotes(tenant)).toEqual([
        { kind: 'GWG_ID_EXPIRY_SOON', staffId: admin, resourceId: front },
      ]);
    });
  });
});
