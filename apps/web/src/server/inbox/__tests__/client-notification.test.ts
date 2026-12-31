import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  withTenant: vi.fn(),
  findAudit: vi.fn(),
  notifyContacts: vi.fn(),
  resolve: vi.fn(),
  notify: vi.fn(),
  audit: vi.fn(),
  scope: vi.fn(),
  access: vi.fn(),
  replies: vi.fn(),
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.test' }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenant }));
vi.mock('@taxtronik/db/notification', () => ({ resolveNotificationsTx: h.resolve }));
vi.mock('@taxtronik/db/staff-client-access', () => ({ filterStaffAccessClientTx: h.access }));
vi.mock('@/server/mail/dispatch', () => ({ notifyClientContacts: h.notifyContacts }));
vi.mock('@/server/notifications/service', () => ({ notify: h.notify }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.audit } }));
vi.mock('@/server/logger', () => ({ log: h.log }));

import { retryableInboxClientMailsTx, sendInboxClientActivityMail } from '../client-notification';

const input = {
  context: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' as const },
  tenantId: 'tenant-1',
  clientId: 'client-1',
  staffId: 'staff-1',
  threadId: 'thread-1',
  messageId: 'message-1',
};

/** Journaleintrag der Person, die geantwortet hat. */
const own = { resourceId: 'message-1', actorType: 'STAFF', actorId: 'staff-1' };

describe('ACCESS-NOTIFICATION-RECIPIENT-001 neutrale Inbox-E-Mail', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const tx = {
      $executeRaw: vi.fn(),
      $queryRaw: h.scope,
      auditLog: { findMany: h.findAudit },
      portalInboxMessage: { findMany: h.replies },
    };
    h.withTenant.mockImplementation(async (_context, callback) => callback(tx));
    h.findAudit.mockResolvedValue([]);
    h.access.mockResolvedValue(new Set());
    h.scope.mockResolvedValue([{ allowed: true }]);
    h.replies.mockResolvedValue([{ id: 'message-1', authorId: 'staff-1' }]);
  });

  it('adressiert aktive bestätigte Kontakte ausschließlich mit festem Link und ohne Inhaltsvariablen', async () => {
    h.notifyContacts.mockResolvedValue({
      attempted: 2,
      recipients: 2,
      uncertainFailure: false,
      externalSideEffectOccurred: false,
    });

    await expect(sendInboxClientActivityMail(input)).resolves.toEqual({
      delivered: true,
      attempted: 2,
      accepted: 2,
      safeToRetry: false,
    });
    expect(h.notifyContacts).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      clientId: 'client-1',
      slug: 'portal-inbox-activity',
      vars: { link: 'https://portal.example.test/portal/inbox/thread-1' },
      fallback: {
        subject: 'Neue Nachricht im Mandantenportal',
        bodyMd: expect.stringContaining('keine Vorschau'),
      },
    });
    const serialized = JSON.stringify(h.notifyContacts.mock.calls[0]);
    expect(serialized).not.toContain('subjectPreview');
    expect(serialized).not.toContain('messageBody');
    expect(serialized).not.toContain('fileName');
  });

  it('journalisiert einen Totalfehler sichtbar und nur ohne Side-Effect als retrybar', async () => {
    h.notifyContacts.mockResolvedValue({
      attempted: 2,
      recipients: 0,
      uncertainFailure: false,
      externalSideEffectOccurred: false,
    });

    await expect(sendInboxClientActivityMail(input)).resolves.toMatchObject({
      delivered: false,
      safeToRetry: true,
    });
    expect(h.notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        clientId: 'client-1',
        kind: 'SYSTEM_MAIL_FAILED',
        // Der Trigger kennt nur den Verlauf als Ressource (client-notification-db.test.ts).
        resourceType: 'portal_inbox_thread',
        resourceId: 'thread-1',
      }),
    );
    expect(h.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'portal_inbox.client_activity_mail_failed',
        after: expect.objectContaining({ safeToRetry: true }),
      }),
    );
  });

  it('versendet nach bereits protokolliertem Abschluss kein zweites Mal', async () => {
    h.findAudit.mockResolvedValueOnce([
      {
        ...own,
        action: 'portal_inbox.client_activity_mail_completed',
        after: { attempted: 2, accepted: 2 },
      },
    ]);
    await expect(sendInboxClientActivityMail(input)).resolves.toEqual({
      delivered: true,
      attempted: 0,
      accepted: 0,
      safeToRetry: false,
    });
    expect(h.notifyContacts).not.toHaveBeenCalled();
  });

  it('behandelt einen dauerhaften Claim als unsicher und verhindert Parallel- oder Crash-Retries', async () => {
    h.findAudit.mockResolvedValueOnce([
      { ...own, action: 'portal_inbox.client_activity_mail_claimed', after: { retry: false } },
    ]);

    await expect(sendInboxClientActivityMail(input)).resolves.toEqual({
      delivered: false,
      attempted: 0,
      accepted: 0,
      safeToRetry: false,
    });
    expect(h.notifyContacts).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it('übergeht Einträge von Personen ohne Zugriff auf den Mandanten', async () => {
    h.notifyContacts.mockResolvedValue({
      attempted: 1,
      recipients: 1,
      uncertainFailure: false,
      externalSideEffectOccurred: false,
    });
    const completed = { action: 'portal_inbox.client_activity_mail_completed', after: {} };
    h.findAudit.mockResolvedValue([{ ...own, actorId: 'staff-2', ...completed }]);

    await sendInboxClientActivityMail(input);
    expect(h.notifyContacts).toHaveBeenCalledOnce();

    h.access.mockResolvedValue(new Set(['staff-2']));
    await sendInboxClientActivityMail(input);
    expect(h.notifyContacts).toHaveBeenCalledOnce();
  });

  it('bietet nach einer Ausnahme vor dem SMTP-Kontakt den Neuversand an', async () => {
    h.notifyContacts.mockRejectedValueOnce(
      Object.assign(new Error('Empfänger nicht lesbar'), { beforeSmtpContact: true }),
    );

    await expect(sendInboxClientActivityMail(input)).resolves.toEqual({
      delivered: false,
      attempted: 0,
      accepted: 0,
      safeToRetry: true,
    });
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'portal_inbox.client_activity_mail_failed',
        after: expect.objectContaining({ safeToRetry: true, uncertainFailure: false }),
      }),
    );
  });

  it('stuft einen geworfenen Providerfehler konservativ als nicht retrybar ein', async () => {
    h.notifyContacts.mockRejectedValueOnce(new Error('provider connection lost'));

    await expect(sendInboxClientActivityMail(input)).resolves.toMatchObject({
      delivered: false,
      safeToRetry: false,
    });
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'portal_inbox.client_activity_mail_failed',
        after: expect.objectContaining({ uncertainFailure: true, safeToRetry: false }),
      }),
    );
  });
});

describe('PORTAL-INBOX-SUBMISSION-001 „Erneut senden" nur bei sicherem Retry (C1)', () => {
  beforeEach(() => {
    h.access.mockResolvedValue(new Set());
  });

  const failed = (safeToRetry: boolean) => ({
    action: 'portal_inbox.client_activity_mail_failed',
    after: { attempted: 1, accepted: 0, uncertainFailure: !safeToRetry, safeToRetry },
  });

  it('nimmt je Nachricht nur den jüngsten Journaleintrag und davon nur sichere Fehlschläge', async () => {
    const findMany = vi.fn().mockResolvedValue(
      [
        // absteigend nach id: der jüngste Eintrag je Nachricht zuerst
        { resourceId: 'retry-safe', ...failed(true) },
        { resourceId: 'retry-unsafe', ...failed(false) },
        { resourceId: 'claimed', action: 'portal_inbox.client_activity_mail_claimed', after: {} },
        {
          resourceId: 'completed',
          action: 'portal_inbox.client_activity_mail_completed',
          after: {},
        },
        { resourceId: 'claimed', ...failed(true) },
        { resourceId: 'completed', ...failed(true) },
        { resourceId: 'retry-unsafe', ...failed(true) },
      ].map((entry) => ({ actorType: 'STAFF', actorId: 'staff-1', ...entry })),
    );
    const ids = ['retry-safe', 'retry-unsafe', 'claimed', 'completed', 'never-sent'];
    h.replies.mockResolvedValue(ids.map((id) => ({ id, authorId: 'staff-1' })));

    const retryable = await retryableInboxClientMailsTx(
      { auditLog: { findMany }, portalInboxMessage: { findMany: h.replies } } as never,
      { tenantId: 'tenant-1', clientId: 'client-1' },
      ids,
    );

    expect([...retryable]).toEqual(['retry-safe']);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        action: {
          in: [
            'portal_inbox.client_activity_mail_claimed',
            'portal_inbox.client_activity_mail_completed',
            'portal_inbox.client_activity_mail_failed',
          ],
        },
        resourceType: 'portal_inbox_message',
        resourceId: { in: ids },
      },
      orderBy: { id: 'desc' },
      select: { resourceId: true, action: true, after: true, actorType: true, actorId: true },
    });
  });

  it('liest ohne Kanzleiantworten kein Journal', async () => {
    const findMany = vi.fn();
    await expect(
      retryableInboxClientMailsTx(
        { auditLog: { findMany } } as never,
        { tenantId: 'tenant-1', clientId: 'client-1' },
        [],
      ),
    ).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });
});
