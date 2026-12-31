import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@/server/actions/action-error';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const INVITE_ID = '22222222-2222-4222-8222-222222222222';

const m = vi.hoisted(() => {
  return {
    staffActionGuard: vi.fn(),
    withStaff: vi.fn(),
    withTenantContext: vi.fn(),
    assertClientAccessTx: vi.fn(),
    assertClientInTenant: vi.fn(),
    prepareBinding: vi.fn(),
    prepareIssue: vi.fn(),
    lockLifecycle: vi.fn(),
    evidenceRecord: vi.fn(),
    revalidatePath: vi.fn(),
    emitN8nEvent: vi.fn(),
    enqueueSecretMailTx: vi.fn(),
    kickMailOutboxDelivery: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.test' }));
vi.mock('@/server/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/mail/outbox', () => ({
  kickMailOutboxDelivery: m.kickMailOutboxDelivery,
}));
vi.mock('@taxtronik/mail/outbox-secrets', () => ({ enqueueSecretMailTx: m.enqueueSecretMailTx }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emitN8nEvent }));
vi.mock('@/server/gwg-onboarding/service', () => ({
  generateInviteToken: () => ({ raw: 'raw-token', hash: 'token-hash' }),
  INVITE_TTL_DAYS: 14,
}));
vi.mock('@/server/gwg-onboarding/invite-lifecycle', () => ({
  prepareGwgInviteIssueTx: m.prepareIssue,
}));
vi.mock('@/server/gwg-onboarding/invite-binding', () => ({
  prepareGwgInviteBindingTx: m.prepareBinding,
}));
vi.mock('@/server/gwg/reverification', () => ({
  lockGwgCheckLifecycleTx: m.lockLifecycle,
}));
vi.mock('@/server/db/assert-tenant', () => ({
  assertClientInTenant: m.assertClientInTenant,
}));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
  assertClientAccessTx: m.assertClientAccessTx,
}));
vi.mock('@/server/actions/staff-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  staffActionGuard: m.staffActionGuard,
  withStaff: m.withStaff,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  staffAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(m.staffActionGuard),
}));

import { cancelInviteAction, sendInviteAction } from '../invite-actions';

const staffContext = {
  tenantId: 'tenant-1',
  staffId: 'staff-1',
  session: { user: { tenantId: 'tenant-1', staffId: 'staff-1' } },
  ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.staffActionGuard.mockResolvedValue({ ok: true, ...staffContext });
});

describe('GwG-Einladungen — mandanteninterne Zugriffskontrolle', () => {
  it('sendet bei gleichem Tenant ohne Mandantenzugriff keine Einladung', async () => {
    const tx = {
      gwgOnboardingInvite: { create: vi.fn() },
    };
    m.withTenantContext.mockImplementation(
      async (_ctx: unknown, callback: (transaction: typeof tx) => unknown) => callback(tx),
    );
    m.assertClientAccessTx.mockRejectedValueOnce(
      new ForbiddenError('Kein Zugriff auf diesen Mandanten.'),
    );

    const result = await sendInviteAction({
      clientId: CLIENT_ID,
      inviteName: 'Max Muster',
      inviteEmail: 'max@example.test',
    });

    expect(result).toEqual({ ok: false, error: 'Kein Zugriff auf diesen Mandanten.' });
    expect(m.assertClientAccessTx).toHaveBeenCalledWith(tx, staffContext.session, CLIENT_ID);
    expect(m.assertClientInTenant).not.toHaveBeenCalled();
    expect(m.prepareBinding).not.toHaveBeenCalled();
    expect(tx.gwgOnboardingInvite.create).not.toHaveBeenCalled();
    expect(m.enqueueSecretMailTx).not.toHaveBeenCalled();
    expect(m.kickMailOutboxDelivery).not.toHaveBeenCalled();
  });

  it('nennt eine ungültige Angabe am Feld und dass nichts versendet wurde', async () => {
    const result = await sendInviteAction({
      clientId: CLIENT_ID,
      inviteName: 'A',
      inviteEmail: 'keine-adresse',
    });
    expect(result).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: expect.stringMatching(
        /^Bitte einen Namen mit mindestens 2 Zeichen angeben\. .+ Es wurde keine Einladung versendet\.$/,
      ),
      fieldErrors: { inviteName: [expect.any(String)], inviteEmail: [expect.any(String)] },
    });
    expect(m.withTenantContext).not.toHaveBeenCalled();
  });

  it('zieht bei gleichem Tenant ohne Mandantenzugriff keine Einladung zurück', async () => {
    const tx = {
      gwgOnboardingInvite: {
        findUnique: vi.fn().mockResolvedValue({ id: INVITE_ID, clientId: CLIENT_ID }),
        updateMany: vi.fn(),
      },
    };
    m.withStaff.mockImplementation(
      async (callback: (transaction: typeof tx, context: typeof staffContext) => unknown) => {
        try {
          await callback(tx, staffContext);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: (error as Error).message };
        }
      },
    );
    m.assertClientAccessTx.mockRejectedValueOnce(
      new ForbiddenError('Kein Zugriff auf diesen Mandanten.'),
    );

    const result = await cancelInviteAction({ id: INVITE_ID });

    expect(result).toEqual({ ok: false, error: 'Kein Zugriff auf diesen Mandanten.' });
    expect(m.assertClientAccessTx).toHaveBeenCalledWith(tx, staffContext.session, CLIENT_ID);
    expect(m.lockLifecycle).not.toHaveBeenCalled();
    expect(tx.gwgOnboardingInvite.updateMany).not.toHaveBeenCalled();
  });

  it('meldet eine unbekannte Einladung nicht als zurückgezogen', async () => {
    const tx = {
      gwgOnboardingInvite: { findUnique: vi.fn().mockResolvedValue(null), updateMany: vi.fn() },
    };
    m.withStaff.mockImplementation(
      (callback: (transaction: typeof tx, context: typeof staffContext) => unknown) =>
        callback(tx, staffContext),
    );

    await expect(cancelInviteAction({ id: INVITE_ID })).rejects.toThrow(
      'Einladung nicht gefunden.',
    );
    expect(tx.gwgOnboardingInvite.updateMany).not.toHaveBeenCalled();
  });

  it('stellt mit einem veralteten Seitenstand keinen zweiten Token aus', async () => {
    const tx = {
      gwgOnboardingInvite: {
        findFirst: vi.fn().mockResolvedValue({ id: INVITE_ID }),
        create: vi.fn(),
      },
    };
    m.withTenantContext.mockImplementation(
      async (_ctx: unknown, callback: (transaction: typeof tx) => unknown) => callback(tx),
    );

    const result = await sendInviteAction({
      clientId: CLIENT_ID,
      inviteName: 'Max Muster',
      inviteEmail: 'max@example.test',
      expectedLatestInviteId: null,
    });

    expect(result).toEqual({
      ok: false,
      // Der Bereich lädt den aktuellen Stand daraufhin selbst nach.
      errorCode: 'CONFLICT',
      error:
        'Die Einladung wurde inzwischen geändert oder versendet. Es wurde keine weitere Einladung versendet; der aktuelle Stand wird nachgeladen.',
    });
    expect(m.lockLifecycle).toHaveBeenCalledOnce();
    expect(m.prepareBinding).not.toHaveBeenCalled();
    expect(m.prepareIssue).not.toHaveBeenCalled();
    expect(tx.gwgOnboardingInvite.create).not.toHaveBeenCalled();
  });

  it('legt die Einladungsmail im Commit als Versandauftrag an und wartet den n8n-Outbox-Write ab', async () => {
    let resolveOutbox!: (value: {
      eventId: string;
      status: 'PENDING';
      deliveryCount: number;
    }) => void;
    const outboxPending = new Promise<{
      eventId: string;
      status: 'PENDING';
      deliveryCount: number;
    }>((resolve) => {
      resolveOutbox = resolve;
    });
    m.emitN8nEvent.mockReturnValue(outboxPending);
    m.enqueueSecretMailTx.mockResolvedValue('outbox-1');
    m.prepareBinding.mockResolvedValue({
      ok: true,
      gwgCheckId: null,
      boundCheckRevision: null,
      boundClientRevision: 'client-revision',
    });
    m.prepareIssue.mockResolvedValue({ createdAt: new Date(), supersededInviteCount: 0 });
    const tx = {
      gwgOnboardingInvite: {
        create: vi.fn().mockResolvedValue({ id: INVITE_ID }),
      },
    };
    m.withTenantContext.mockImplementation(
      async (_ctx: unknown, callback: (transaction: typeof tx) => unknown) => callback(tx),
    );

    let settled = false;
    const action = sendInviteAction({
      clientId: CLIENT_ID,
      inviteName: 'Max Muster',
      inviteEmail: 'max@example.test',
    }).then((result) => {
      settled = true;
      return result;
    });
    await vi.waitFor(() => expect(m.emitN8nEvent).toHaveBeenCalledOnce());
    expect(settled).toBe(false);
    // F-08: Der Versandauftrag entsteht in derselben Transaktion wie die
    // Einladung; der Link mit Token steht nur in den geheimen Variablen.
    expect(m.enqueueSecretMailTx).toHaveBeenCalledWith(
      tx,
      {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        purpose: 'gwg-invite',
        resource: { type: 'gwg_onboarding_invite', id: INVITE_ID },
        staffHref: `/staff/clients/${CLIENT_ID}/gwg`,
      },
      expect.objectContaining({
        slug: 'gwg-onboarding',
        to: 'max@example.test',
        vars: {
          inviteName: 'Max Muster',
          inviteEmail: 'max@example.test',
          clientId: CLIENT_ID,
          gwgInviteId: INVITE_ID,
        },
        secretVars: { link: 'https://portal.example.test/gwg-onboarding?token=raw-token' },
      }),
    );
    expect(m.enqueueSecretMailTx.mock.invocationCallOrder[0]).toBeLessThan(
      m.emitN8nEvent.mock.invocationCallOrder[0]!,
    );

    resolveOutbox({ eventId: 'event-1', status: 'PENDING', deliveryCount: 1 });
    await expect(action).resolves.toEqual({
      ok: true,
      link: expect.stringContaining('/gwg-onboarding?token='),
      inviteId: INVITE_ID,
    });
    expect(m.emitN8nEvent).toHaveBeenCalledWith(
      'gwg.invite.created',
      {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        gwgInviteId: INVITE_ID,
        gwgCheckId: null,
      },
      { tenantId: 'tenant-1' },
    );
    expect(m.kickMailOutboxDelivery).toHaveBeenCalledOnce();
  });
});
