import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withStaff: vi.fn(),
  parseFormData: vi.fn(),
  guard: vi.fn(),
  withTenantContext: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    withStaff: m.withStaff,
    parseFormData: m.parseFormData,
    staffAction: createActionRunner(m.guard),
  };
});

import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
  markNotificationReadByIdAction,
} from '@/server/notifications/actions';

const ID = 'bc2cc432-b881-4c0e-80c3-35a86d08f76d';

describe('markNotificationReadByIdAction', () => {
  const tx = { notification: { updateMany: vi.fn() }, $executeRaw: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    tx.notification.updateMany.mockResolvedValue({ count: 1 });
    m.withStaff.mockImplementation(
      async (
        fn: (client: typeof tx, context: { staffId: string }) => Promise<void>,
        _options: unknown,
      ) => {
        await fn(tx, { staffId: 'staff-1' });
        return { ok: true };
      },
    );
  });

  it('markiert den eigenen Hinweis, einen kanzleiweiten nur für die eigene Person', async () => {
    const result = await markNotificationReadByIdAction({ id: ID });

    expect(result).toEqual({ ok: true });
    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: { id: ID, staffId: 'staff-1', readAt: null },
      data: { readAt: expect.any(Date) },
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(m.withStaff).toHaveBeenCalledWith(expect.any(Function), {
      revalidate: ['/staff/notifications', '/staff/dashboard'],
    });

    tx.notification.updateMany.mockResolvedValue({ count: 0 });
    await markNotificationReadByIdAction({ id: ID });
    const [sql, ...values] = tx.$executeRaw.mock.calls[0]!;
    expect((sql as string[]).join('?')).toContain('INSERT INTO public.notification_read');
    expect(values).toEqual(expect.arrayContaining(['staff-1', ID]));
  });

  it('weist ungültige IDs vor dem Datenbankzugriff ab', async () => {
    await expect(markNotificationReadByIdAction({ id: 'keine-uuid' })).resolves.toEqual({
      ok: false,
      error: 'Validierungsfehler.',
    });
    expect(m.withStaff).not.toHaveBeenCalled();
  });
});

describe('Formular-Actions — Rückkanal (Review-Befund F-01)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const actual = await vi.importActual<typeof import('@/server/actions/form-data')>(
      '@/server/actions/form-data',
    );
    m.parseFormData.mockImplementation(actual.parseFormData);
  });

  it('gibt eine ungültige ID an das Formular zurück, ohne die Datenbank zu berühren', async () => {
    const formData = new FormData();
    formData.set('id', 'keine-uuid');

    await expect(markNotificationReadAction(null, formData)).resolves.toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(m.withStaff).not.toHaveBeenCalled();
  });

  it('meldet eine abgelehnte Sitzung beim Alles-gelesen-Markieren', async () => {
    m.guard.mockResolvedValue({ ok: false, error: 'Nicht angemeldet.' });

    await expect(markAllNotificationsReadAction(null, new FormData())).resolves.toEqual({
      ok: false,
      error: 'Nicht angemeldet.',
    });
    expect(m.withTenantContext).not.toHaveBeenCalled();
  });
});

describe('markAllNotificationsReadAction', () => {
  const newest = new Date('2026-12-22T09:00:00.000Z');
  const ctx = { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' };
  const notification = { aggregate: vi.fn(), updateMany: vi.fn() };
  const executeRaw = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    m.guard.mockResolvedValue({ ok: true, ctx, staffId: 'staff-1' });
    m.withTenantContext.mockImplementation(async (_ctx, run) =>
      run({ notification, $executeRaw: executeRaw }),
    );
    notification.aggregate.mockImplementation(async ({ where }) => ({
      _count: { _all: 1 },
      _max: { createdAt: where.staffId ? newest : null },
    }));
  });

  it('markiert in begrenzten Portionen bis zum Stand beim Aufruf', async () => {
    for (const count of [1_000, 7, 0]) notification.updateMany.mockResolvedValueOnce({ count });
    for (const count of [2, 0]) executeRaw.mockResolvedValueOnce(count);

    await expect(markAllNotificationsReadAction(null, new FormData())).resolves.toEqual({
      ok: true,
    });

    expect(notification.updateMany).toHaveBeenCalledTimes(3);
    expect(notification.updateMany).toHaveBeenLastCalledWith({
      where: { staffId: 'staff-1', readAt: null, createdAt: { lte: newest } },
      data: { readAt: expect.any(Date) },
      limit: 1_000,
    });
    // Kanzleiweite Hinweise schließt niemand für die anderen.
    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(executeRaw.mock.lastCall).toEqual(
      expect.arrayContaining(['staff-1', newest.toISOString(), 1_000]),
    );
    // Je Portion eine eigene Transaktion, dazu eine für den Stand.
    expect(m.withTenantContext.mock.calls.map(([context]) => context)).toEqual(
      Array.from({ length: 6 }, () => ctx),
    );
  });

  it('schreibt ohne offene Hinweise nichts', async () => {
    notification.aggregate.mockResolvedValue({ _count: { _all: 0 }, _max: { createdAt: null } });

    await expect(markAllNotificationsReadAction(null, new FormData())).resolves.toEqual({
      ok: true,
    });
    expect(notification.updateMany).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });
});
