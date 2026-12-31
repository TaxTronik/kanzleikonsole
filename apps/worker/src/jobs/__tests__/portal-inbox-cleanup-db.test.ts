// Fachkatalog: DSGVO-OPERATIONAL-RETENTION-001, DOC-UPLOAD-JOURNAL-001, ACCESS-TENANT-RLS-001
// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// =============================================================================
// S-01 (Folgearbeit): portal-inbox-cleanup über die App-Rolle.
//
// Ablauf offener Upload-Batches, Kandidatensuche und das Orphan-Journal laufen
// im SYSTEM-Kontext des Tenants über taxtronik_app (RLS; die SYSTEM-Policies
// des Posteingangs und von storage_orphan lassen den Job zu). Beim
// Owner-Client bleibt nur die Tenant-Liste; sie ist hier auf die Fixture-
// Tenants begrenzt. Belegt: der abgelaufene Entwurf wird EXPIRED und sein
// Staging-Objekt journalisiert wie zuvor, und die Batches eines fremden
// Tenants bleiben im Kontext von Tenant A unsichtbar.
//
// Dazu der Ablauf von Antwort-Entwürfen, deren Zielverlauf die Kanzlei
// inzwischen erledigt hat, die Trennung der Kanzleien bei einem Fehler, die
// Rückgabe verwaister Zuweisungen in den Teamkorb und der Abschluss von
// Mailhinweisen, deren Versand ohne Ergebnis abbrach.
//
// Die Entwürfe legt der Kontakt selbst über die App-Rolle an (wie im Portal).
// Nur mit ausdrücklichem Opt-in im db-Job (DB_TESTS=1); Tenants mit
// Posteingangszeilen bleiben in der Wegwerf-Datenbank (keine Löschkaskade).
// =============================================================================

import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  assertAppRoleConnection,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  ownerAccess,
  resetOwnerAccess,
  type Owner,
} from '../../__tests__/app-role-db';

const scope = vi.hoisted(() => ({ tenants: [] as string[] }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/db/owner-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db/owner-client')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return {
    ...actual,
    prismaOwner: guardOwnerClient(actual.prismaOwner, ['tenant.findMany'], {
      'tenant.findMany': async () => scope.tenants.map((id) => ({ id })),
    }),
  };
});

import { prisma, withSystemContext, withTenantContext } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { processors } from './mocks/bullmq';
import { runPortalInboxCleanup } from '../portal-inbox-cleanup';

const DAY_MS = 24 * 60 * 60 * 1000;

dbSuite('S-01 portal-inbox-cleanup via the app role', () => {
  let owner: Owner;
  const a = { tenant: '', client: '', contact: '', batch: '', attachment: '' };
  const b = { tenant: '', client: '', contact: '', batch: '', attachment: '' };

  /** Entwurf wie im Portal: Der Kontakt legt Batch und Anhang an, der Worker prüft ihn. */
  async function draft(fixture: typeof a, label: string) {
    fixture.tenant = await createTenantFixture(owner, label);
    const verifier = await createStaffFixture(owner, fixture.tenant, { name: `${label}-gwg` });
    // Der Posteingang verlangt einen aktiven Mandanten (allow_active).
    fixture.client = await createActiveClientFixture(owner, fixture.tenant, verifier, label);
    fixture.contact = (
      await owner.clientContact.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          email: `inbox-${label}-${fixture.client}@example.test`,
          fullName: 'Synthetic inbox contact',
        },
        select: { id: true },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId: fixture.tenant, key: 'portal.features', value: { clientInbox: true } },
    });
    const created = await withTenantContext(
      { tenantId: fixture.tenant, actorId: fixture.contact, actorType: 'CLIENT_CONTACT' },
      async (tx) => {
        const batch = await tx.portalInboxUploadBatch.create({
          data: {
            tenantId: fixture.tenant,
            clientId: fixture.client,
            createdByContactId: fixture.contact,
            purpose: 'NEW_THREAD',
          },
        });
        const attachment = await tx.portalInboxAttachment.create({
          data: {
            tenantId: fixture.tenant,
            clientId: fixture.client,
            batchId: batch.id,
            originalName: 'beleg.pdf',
            mimeType: 'application/pdf',
            storageBucket: 'general',
            storageKey: `tenants/${fixture.tenant}/none/2026/01/${batch.id}.bin`,
            sha256: Buffer.alloc(32, 0x51),
            sizeBytes: 1234n,
            position: 0,
          },
        });
        return { batch: batch.id, attachment: attachment.id };
      },
    );
    await withSystemContext(fixture.tenant, (tx) =>
      tx.portalInboxAttachment.update({
        where: { id: created.attachment },
        data: { storageVersionId: `staging-${created.attachment}`, scanStatus: 'CLEAN' },
      }),
    );
    fixture.batch = created.batch;
    fixture.attachment = created.attachment;
  }

  beforeAll(async () => {
    owner = (
      await vi.importActual<typeof import('@taxtronik/db/owner-client')>(
        '@taxtronik/db/owner-client',
      )
    ).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    await draft(a, 'inbox-cleanup-a');
    await draft(b, 'inbox-cleanup-b');
    scope.tenants = [a.tenant];
  });

  it('lässt den Entwurf ablaufen und journalisiert das Staging-Objekt wie bisher', async () => {
    resetOwnerAccess();
    // Drei Tage später: Entwurfsfrist (24 h) und Batch-Ablauf sind überschritten.
    const result = await runPortalInboxCleanup(new Date(Date.now() + 3 * DAY_MS));

    expect(result).toEqual({
      expiredBatches: 1,
      queuedObjects: 1,
      pendingWithoutObject: 0,
      removedMissingIntents: 0,
      failed: 0,
    });
    expect(
      await owner.portalInboxUploadBatch.findUniqueOrThrow({
        where: { id: a.batch },
        select: { status: true },
      }),
    ).toEqual({ status: 'EXPIRED' });
    expect(
      await owner.storageOrphan.findMany({
        where: { tenantId: a.tenant },
        select: { source: true, storageKey: true, storageVersionId: true, failure: true },
      }),
    ).toEqual([
      {
        source: 'portal-inbox-draft-expired',
        storageKey: `tenants/${a.tenant}/none/2026/01/${a.batch}.bin`,
        storageVersionId: `staging-${a.attachment}`,
        failure: 'PORTAL_INBOX_STAGING_CLEANUP_DUE',
      },
    ]);
    // Ein zweiter Lauf findet nichts Neues (das Journal ist der Abschlussbeleg).
    expect(await runPortalInboxCleanup(new Date(Date.now() + 3 * DAY_MS))).toMatchObject({
      expiredBatches: 0,
      queuedObjects: 0,
    });
    expect(ownerAccess.denied).toEqual([]);
  });

  it('zeigt im SYSTEM-Kontext von Tenant A keine Posteingangszeilen von Tenant B', async () => {
    const foreign = await withSystemContext(a.tenant, async (tx) => ({
      batches: await tx.portalInboxUploadBatch.findMany({ where: { id: b.batch } }),
      attachments: await tx.portalInboxAttachment.findMany({ where: { id: b.attachment } }),
    }));
    expect(foreign).toEqual({ batches: [], attachments: [] });
    expect(
      await owner.portalInboxUploadBatch.findUniqueOrThrow({
        where: { id: b.batch },
        select: { status: true },
      }),
    ).toEqual({ status: 'OPEN' });
  });

  const asContact = <T>(fixture: typeof a, run: Parameters<typeof withTenantContext<T>>[1]) =>
    withTenantContext(
      { tenantId: fixture.tenant, actorId: fixture.contact, actorType: 'CLIENT_CONTACT' },
      run,
    );

  /** Verlauf des Kontakts mit einem offenen Antwort-Entwurf. */
  async function threadWithReplyDraft(fixture: typeof a) {
    return asContact(fixture, async (tx) => {
      const scopeOf = { tenantId: fixture.tenant, clientId: fixture.client };
      const thread = await tx.portalInboxThread.create({
        data: { ...scopeOf, subject: 'Rückfrage', createdByContactId: fixture.contact },
        select: { id: true },
      });
      const batch = await tx.portalInboxUploadBatch.create({
        data: {
          ...scopeOf,
          createdByContactId: fixture.contact,
          purpose: 'REPLY',
          targetThreadId: thread.id,
        },
        select: { id: true },
      });
      return { thread: thread.id, batch: batch.id };
    });
  }

  const statusOf = async (id: string) =>
    (
      await owner.portalInboxUploadBatch.findUniqueOrThrow({
        where: { id },
        select: { status: true },
      })
    ).status;

  it('lässt Antwort-Entwürfe zu erledigten Verläufen ablaufen und bearbeitet auch die folgende Kanzlei', async () => {
    const c = { tenant: '', client: '', contact: '', batch: '', attachment: '' };
    const d = { ...c };
    await draft(c, 'inbox-cleanup-c');
    await draft(d, 'inbox-cleanup-d');
    const reply = await threadWithReplyDraft(c);
    const adminId = await createStaffFixture(owner, c.tenant, { name: 'leitung', role: 'ADMIN' });
    await withTenantContext({ tenantId: c.tenant, actorId: adminId, actorType: 'STAFF' }, (tx) =>
      tx.portalInboxThread.update({
        where: { id: reply.thread },
        data: {
          status: 'RESOLVED',
          attention: 'NONE',
          resolvedAt: new Date(),
          resolvedByStaffId: adminId,
        },
      }),
    );
    scope.tenants = [c.tenant, d.tenant];
    const result = await runPortalInboxCleanup(new Date(Date.now() + 3 * DAY_MS));
    expect(result).toMatchObject({ expiredBatches: 3, queuedObjects: 2, failed: 0 });
    expect(await Promise.all([reply.batch, c.batch, d.batch].map(statusOf))).toEqual([
      'EXPIRED',
      'EXPIRED',
      'EXPIRED',
    ]);
  });

  it('bearbeitet nach dem Fehler einer Kanzlei die folgende und meldet den Lauf als fehlgeschlagen', async () => {
    const e = { tenant: '', client: '', contact: '', batch: '', attachment: '' };
    await draft(e, 'inbox-cleanup-e');
    // Eine unbrauchbare Kennung lässt den Lauf dieser Kanzlei sicher scheitern.
    scope.tenants = ['keine-kanzlei', e.tenant];
    const result = await runPortalInboxCleanup(new Date(Date.now() + 3 * DAY_MS));
    expect(result).toMatchObject({ expiredBatches: 1, queuedObjects: 1 });
    expect(result.failed).toBeGreaterThan(0);
    expect(await statusOf(e.batch)).toBe('EXPIRED');

    // Der Job selbst endet als Fehler, damit Wiederholung und Alarm greifen.
    await anwendungAbgewiesen(
      () => processors.get('portal-inbox-cleanup')!({ data: {} }),
      /portal-inbox-cleanup: 1 von 2 Tenants fehlgeschlagen/,
    );
  });

  // Fachkatalog: ACCESS-STAFF-PERMISSION-001
  it('gibt offene Verläufe ohne berechtigte Zuweisung mit Audit-Eintrag in den Teamkorb', async () => {
    const g = { tenant: '', client: '', contact: '', batch: '', attachment: '' };
    await draft(g, 'inbox-cleanup-g');
    const adminId = await createStaffFixture(owner, g.tenant, { name: 'leitung', role: 'ADMIN' });
    const assigned = async (name: string) => {
      const staffId = await createStaffFixture(owner, g.tenant, { name });
      await owner.staffPermission.create({
        data: { staffUserId: staffId, permission: 'PORTAL_INBOX_MANAGE' },
      });
      const { threadId } = await asContact(g, async (tx) => ({
        threadId: (
          await tx.portalInboxThread.create({
            data: {
              tenantId: g.tenant,
              clientId: g.client,
              subject: `Rückfrage ${randomUUID()}`,
              createdByContactId: g.contact,
            },
            select: { id: true },
          })
        ).id,
      }));
      await withTenantContext({ tenantId: g.tenant, actorId: adminId, actorType: 'STAFF' }, (tx) =>
        tx.portalInboxThread.update({
          where: { id: threadId },
          data: { assignedStaffId: staffId },
        }),
      );
      return { staffId, threadId };
    };
    const kept = await assigned('bleibt');
    const orphaned = await assigned('geht');
    // Altbestand: vor dieser Version deaktiviert, die Zuweisung blieb stehen.
    await owner.staffUser.update({ where: { id: orphaned.staffId }, data: { active: false } });

    scope.tenants = [g.tenant];
    resetOwnerAccess();
    expect(await runPortalInboxCleanup()).toMatchObject({ failed: 0 });
    const assignee = async (id: string) =>
      (await owner.portalInboxThread.findUniqueOrThrow({ where: { id } })).assignedStaffId;
    expect(await assignee(orphaned.threadId)).toBeNull();
    expect(await assignee(kept.threadId)).toBe(kept.staffId);
    expect(
      await owner.auditLog.findMany({
        where: { tenantId: g.tenant, action: 'portal_inbox.thread_released' },
        select: { actorType: true, resourceId: true, before: true, after: true },
      }),
    ).toEqual([
      {
        actorType: 'SYSTEM',
        resourceId: orphaned.threadId,
        before: { assignedStaffId: orphaned.staffId },
        after: { assignedStaffId: null },
      },
    ]);
    expect(ownerAccess.denied).toEqual([]);
  });

  // Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
  it('schließt einen hängen gebliebenen Mailhinweis als fehlgeschlagen ab, ohne erneut zu senden', async () => {
    const m = { tenant: '', client: '', contact: '', batch: '', attachment: '' };
    await draft(m, 'inbox-cleanup-m');
    const staffCtx = (actorId: string) => ({
      tenantId: m.tenant,
      actorId,
      actorType: 'STAFF' as const,
    });
    const author = await createStaffFixture(owner, m.tenant, { name: 'antwortet', role: 'ADMIN' });
    const former = await createStaffFixture(owner, m.tenant, { name: 'geht', role: 'ADMIN' });
    /** Kanzleiantwort, deren Hinweismail nur vorgemerkt wurde (Abbruch vor dem Ergebnis). */
    const claimed = async (staffId: string, actions = ['claimed']) => {
      const { thread } = await threadWithReplyDraft(m);
      const message = await withTenantContext(staffCtx(staffId), async (tx) => {
        const row = await tx.portalInboxMessage.create({
          data: {
            tenantId: m.tenant,
            clientId: m.client,
            threadId: thread,
            authorType: 'STAFF',
            authorId: staffId,
            body: 'Antwort',
            clientMutationId: randomUUID(),
          },
          select: { id: true, createdAt: true },
        });
        await tx.portalInboxThread.update({
          where: { id: thread },
          data: { attention: 'CLIENT', lastMessageAt: row.createdAt },
        });
        for (const action of actions) {
          await new EvidenceService(new LocalTimestampAdapter()).record(tx, {
            tenantId: m.tenant,
            actorType: 'STAFF',
            actorId: staffId,
            action: `portal_inbox.client_activity_mail_${action}`,
            resourceType: 'portal_inbox_message',
            resourceId: row.id,
          });
        }
        return row.id;
      });
      return { thread, messageId: message };
    };
    const stuck = await claimed(author);
    const orphaned = await claimed(former);
    const finished = await claimed(author, ['claimed', 'completed']);
    await owner.staffUser.update({ where: { id: former }, data: { active: false } });
    // Wer den Mandanten nicht öffnen darf, verdeckt den Abbruch nicht mit einem eigenen Eintrag
    // und hält den Lauf nicht mit einer ungültigen Kennung an.
    await owner.client.update({ where: { id: m.client }, data: { vertraulich: true } });
    const outsider = await createStaffFixture(owner, m.tenant, { name: 'ohne-zugriff' });
    for (const [action, resourceId] of [
      ['completed', stuck.messageId],
      ['claimed', 'keine-kennung'],
    ] as const) {
      await withTenantContext(staffCtx(outsider), (tx) =>
        new EvidenceService(new LocalTimestampAdapter()).record(tx, {
          tenantId: m.tenant,
          actorType: 'STAFF',
          actorId: outsider,
          action: `portal_inbox.client_activity_mail_${action}`,
          resourceType: 'portal_inbox_message',
          resourceId,
        }),
      );
    }

    const failures = () =>
      owner.auditLog.findMany({
        where: { tenantId: m.tenant, action: 'portal_inbox.client_activity_mail_failed' },
        orderBy: { id: 'asc' },
        select: { actorType: true, resourceId: true, after: true },
      });
    scope.tenants = [m.tenant];
    // Ein gerade laufender Versand bleibt unberührt.
    expect(await runPortalInboxCleanup()).toMatchObject({ failed: 0 });
    expect(await failures()).toEqual([]);

    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    expect(await runPortalInboxCleanup(later)).toMatchObject({ failed: 0 });
    const after = { uncertainFailure: true, safeToRetry: false, reasonCode: 'CLAIM_ABANDONED' };
    expect(await failures()).toEqual([
      { actorType: 'SYSTEM', resourceId: stuck.messageId, after },
      { actorType: 'SYSTEM', resourceId: orphaned.messageId, after },
    ]);
    const hints = await owner.notification.findMany({
      where: { tenantId: m.tenant, kind: 'SYSTEM_MAIL_FAILED' },
      select: { staffId: true, clientId: true, resourceId: true, href: true, body: true },
    });
    const hint = (thread: string, staffId: string | null) => ({
      staffId,
      clientId: m.client,
      resourceId: thread,
      href: `/staff/inbox/${thread}`,
      body: expect.stringContaining('manuell geprüft'),
    });
    expect(hints).toHaveLength(2);
    expect(hints).toEqual(
      expect.arrayContaining([hint(stuck.thread, author), hint(orphaned.thread, null)]),
    );
    expect(hints.map((entry) => entry.resourceId)).not.toContain(finished.thread);

    // Ein weiterer Lauf findet nichts mehr.
    await runPortalInboxCleanup(later);
    expect(await failures()).toHaveLength(2);
  });
});
