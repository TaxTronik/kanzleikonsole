// F-08: Anstoß des Mail-Outbox-Workers nach dem Commit und Zustellstatus am Vorgang.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ set: vi.fn(), warn: vi.fn() }));

vi.mock('@/server/redis', () => ({ getRedis: () => ({ set: m.set }) }));
vi.mock('@/server/logger', () => ({
  log: { warn: m.warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import type { TxClient } from '@taxtronik/db';
import { kickMailOutboxDelivery } from '../outbox';
import { loadMailDeliveryTx } from '../delivery-status';

beforeEach(() => vi.clearAllMocks());

describe('kickMailOutboxDelivery', () => {
  it('setzt einen Schalter ohne Daten, der ohne Worker verfällt', async () => {
    m.set.mockResolvedValue('OK');

    kickMailOutboxDelivery();

    await vi.waitFor(() => expect(m.set).toHaveBeenCalledOnce());
    expect(m.set).toHaveBeenCalledWith('taxtronik:anstoss:mail-outbox-deliver', '1', 'EX', 300);
  });

  it('wirft nie und protokolliert einen Redis-Fehler; der Minutentakt holt nach', async () => {
    m.set.mockRejectedValue(new Error('ECONNREFUSED'));

    expect(() => kickMailOutboxDelivery()).not.toThrow();

    await vi.waitFor(() =>
      expect(m.warn).toHaveBeenCalledWith(
        { label: 'mailOutboxDeliver kick', err: 'ECONNREFUSED' },
        'fire-and-forget failed',
      ),
    );
  });
});

describe('loadMailDeliveryTx', () => {
  it('liest nur die angefragten Vorgänge und fasst je Vorgang zusammen', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        resourceId: 'invoice-1',
        purpose: 'invoice-sent',
        kind: 'DIRECT',
        status: 'PROVIDER_ACCEPTED',
        recipientsAttempted: 1,
        recipientsAccepted: 1,
        createdAt: new Date('2026-10-06T10:00:00Z'),
      },
      {
        resourceId: 'invoice-2',
        purpose: 'invoice-sent',
        kind: 'DIRECT',
        status: 'UNKNOWN',
        recipientsAttempted: 1,
        recipientsAccepted: 0,
        createdAt: new Date('2026-10-06T10:00:00Z'),
      },
    ]);
    const tx = { mailOutbox: { findMany } } as unknown as TxClient;

    const result = await loadMailDeliveryTx(tx, {
      resourceType: 'invoice',
      resourceIds: ['invoice-1', 'invoice-2'],
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resourceType: 'invoice', resourceId: { in: ['invoice-1', 'invoice-2'] } },
      }),
    );
    // Keine Inhalte oder Empfänger aus dem Auftrag; nur die Begründung verworfener Aufträge.
    expect(findMany.mock.calls[0]![0].select).not.toHaveProperty('payload');
    expect(findMany.mock.calls[0]![0].select).not.toHaveProperty('secretVarsEnc');
    expect(findMany.mock.calls[0]![0].select).toHaveProperty('lastError', true);
    expect(result.get('invoice-1')).toEqual([
      { purpose: 'invoice-sent', state: 'accepted', accepted: 1, attempted: 1 },
    ]);
    expect(result.get('invoice-2')?.[0]?.state).toBe('unknown');
  });

  it('C4: markiert fehlgeschlagene Aufträge mit erhaltenem Inhalt als erneut sendbar', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'outbox-1',
          resourceId: 'invite-1',
          purpose: 'gwg-invite',
          kind: 'DIRECT',
          status: 'FAILED',
          recipientsAttempted: 1,
          recipientsAccepted: 0,
          createdAt: new Date('2026-10-06T10:00:00Z'),
          lastError: 'Der Mail-Provider hat die Nachricht ausdrücklich abgelehnt.',
        },
      ])
      .mockResolvedValueOnce([{ id: 'outbox-1' }]);
    const tx = { mailOutbox: { findMany } } as unknown as TxClient;

    const result = await loadMailDeliveryTx(tx, {
      resourceType: 'gwg_onboarding_invite',
      resourceIds: ['invite-1'],
    });

    // Zweite Abfrage prüft nur, ob Inhalt erhalten ist — ohne ihn zu laden.
    expect(findMany.mock.calls[1]![0]).toEqual({
      where: {
        id: { in: ['outbox-1'] },
        status: { in: ['FAILED', 'UNKNOWN'] },
        NOT: { payload: { equals: {} } },
      },
      select: { id: true },
    });
    expect(result.get('invite-1')).toEqual([
      {
        purpose: 'gwg-invite',
        state: 'failed',
        accepted: 0,
        attempted: 1,
        resend: {
          purpose: 'gwg-invite',
          resourceType: 'gwg_onboarding_invite',
          resourceId: 'invite-1',
          outboxIds: ['outbox-1'],
          uncertain: false,
        },
      },
    ]);
  });

  it('fragt ohne Vorgänge nicht die Datenbank', async () => {
    const findMany = vi.fn();
    const tx = { mailOutbox: { findMany } } as unknown as TxClient;

    expect(await loadMailDeliveryTx(tx, { resourceType: 'request', resourceIds: [] })).toEqual(
      new Map(),
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});
