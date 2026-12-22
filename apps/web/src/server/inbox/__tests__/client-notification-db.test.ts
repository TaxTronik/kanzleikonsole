// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Hinweismail zu einer Kanzleiantwort, durchgehend gegen echtes PostgreSQL: der
// echte Dispatcher, das echte Journal und die echten Trigger laufen als
// taxtronik_app. Ersetzt wird nur die Übergabe an den Mailserver (send.ts).
//
// Zuvor nannte der Fehlerhinweis einen Ressourcentyp, den der Trigger ablehnt:
// Hinweis und Journaleintrag gingen verloren, „Erneut senden“ erschien nie.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from './inbox-db-fixture';

const h = vi.hoisted(() => ({
  rejectWith: null as number | null,
  sent: [] as Array<{ to: string; text: string; html?: string }>,
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../../../../../../packages/mail/src/send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../packages/mail/src/send')>()),
  sendMail: async (mail: { to: string; text: string; html?: string }) => {
    if (h.rejectWith !== null) {
      throw Object.assign(new Error('synthetische Ablehnung'), { responseCode: h.rejectWith });
    }
    h.sent.push({ to: mail.to, text: mail.text, html: mail.html });
    return {};
  },
}));

import { portalBaseUrl } from '@taxtronik/config';
import { prisma, prismaOwner as owner, withTenantContext } from '@taxtronik/db';
import { retryableInboxClientMailsTx, sendInboxClientActivityMail } from '../client-notification';
import { createPortalInboxThreadTx } from '../portal-mutations';
import { replyInboxThreadTx } from '../staff-mutations';

// B-02: lokal per PORTAL_INBOX_MAIL_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.PORTAL_INBOX_MAIL_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'PORTAL_INBOX_MAIL_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('PORTAL_INBOX_MAIL_DB_TEST');

(enabled ? describe : describe.skip)('Mandantenpost: E-Mail-Hinweis an den Mandanten', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    // Hinweise gehen nur an Kontakte, die sich schon einmal angemeldet haben.
    await owner.clientContact.update({
      where: { id: f.contactId },
      data: { lastLoginAt: new Date() },
    });
  });

  beforeEach(() => {
    h.rejectWith = null;
    h.sent.length = 0;
  });

  const staffCtx = () => ({
    tenantId: f.tenantId,
    actorId: f.adminId,
    actorType: 'STAFF' as const,
  });

  async function answeredThread(): Promise<{ threadId: string; messageId: string }> {
    const { threadId } = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.contactId, actorType: 'CLIENT_CONTACT' },
      (tx) =>
        createPortalInboxThreadTx(
          tx,
          { tenantId: f.tenantId, clientId: f.clientId, contactId: f.contactId },
          {
            subject: 'Rückfrage',
            topic: 'GENERAL',
            body: 'Guten Tag',
            clientMutationId: randomUUID(),
          },
        ),
    );
    const { messageId } = await withTenantContext(staffCtx(), (tx) =>
      replyInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), {
        threadId,
        body: 'Antwort der Kanzlei',
        clientMutationId: randomUUID(),
      }),
    );
    return { threadId, messageId };
  }

  const send = (ids: { threadId: string; messageId: string }) =>
    sendInboxClientActivityMail({
      context: staffCtx(),
      tenantId: f.tenantId,
      clientId: f.clientId,
      staffId: f.adminId,
      ...ids,
    });

  const journal = async (messageId: string) =>
    (
      await owner.auditLog.findMany({
        where: { tenantId: f.tenantId, resourceId: messageId, action: { contains: '_mail_' } },
        orderBy: { id: 'asc' },
        select: { action: true },
      })
    ).map((entry) => entry.action.replace('portal_inbox.client_activity_mail_', ''));

  const hints = (threadId: string) =>
    owner.notification.findMany({
      where: { tenantId: f.tenantId, kind: 'SYSTEM_MAIL_FAILED', resourceId: threadId },
      select: { resourceType: true, clientId: true, staffId: true, href: true, readAt: true },
    });

  it('hält eine abgelehnte Zustellung als Hinweis und Journaleintrag fest und lässt sie wiederholen', async () => {
    const ids = await answeredThread();
    h.rejectWith = 554;
    expect(await send(ids)).toEqual({
      delivered: false,
      attempted: 1,
      accepted: 0,
      safeToRetry: true,
    });
    expect(await journal(ids.messageId)).toEqual(['claimed', 'failed']);
    expect(await hints(ids.threadId)).toEqual([
      {
        resourceType: 'portal_inbox_thread',
        clientId: f.clientId,
        staffId: f.adminId,
        href: `/staff/inbox/${ids.threadId}`,
        readAt: null,
      },
    ]);
    // Grundlage des Knopfs „Erneut senden“ im Verlauf.
    const retryable = await withTenantContext(staffCtx(), (tx) =>
      retryableInboxClientMailsTx(tx, f.tenantId, [ids.messageId]),
    );
    expect([...retryable]).toEqual([ids.messageId]);

    h.rejectWith = null;
    expect(await send(ids)).toMatchObject({ delivered: true, attempted: 1, accepted: 1 });
    expect(await journal(ids.messageId)).toEqual(['claimed', 'failed', 'claimed', 'completed']);
    expect((await hints(ids.threadId)).map((hint) => hint.readAt)).toEqual([expect.any(Date)]);
  });

  it('nennt nach einem unklaren zweiten Versuch die manuelle Prüfung und sendet nicht erneut', async () => {
    const ids = await answeredThread();
    const texts = async () =>
      (
        await owner.notification.findMany({
          where: { tenantId: f.tenantId, resourceId: ids.threadId, readAt: null },
          select: { body: true },
        })
      ).map((hint) => hint.body);
    h.rejectWith = 554;
    await send(ids);
    expect(await texts()).toEqual([expect.stringContaining('sicher erneut versucht')]);

    // Abbruch ohne Antwort des Mailservers: Die Mail kann angenommen worden sein.
    h.rejectWith = 0;
    expect(await send(ids)).toMatchObject({ delivered: false, safeToRetry: false });
    expect(await texts()).toEqual([expect.stringContaining('manuell geprüft')]);

    h.rejectWith = null;
    expect(await send(ids)).toMatchObject({ delivered: false, attempted: 0 });
    expect(h.sent).toEqual([]);
    expect(await journal(ids.messageId)).toEqual(['claimed', 'failed', 'claimed', 'failed']);
  });

  it('führt mit dem Link der Mail genau auf den Verlauf, in Text- und HTML-Teil', async () => {
    const ids = await answeredThread();
    expect(await send(ids)).toMatchObject({ delivered: true });
    const url = `${portalBaseUrl}/portal/inbox/${ids.threadId}`;
    expect(h.sent).toHaveLength(1);
    const hrefs = [...(h.sent[0]!.html ?? '').matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([url]);
    expect(h.sent[0]!.text.split('\n')).toContain(url);
    expect(h.sent[0]!.text).not.toContain('](');
  });
});
