import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  withTenantContext: vi.fn(),
  aggregate: vi.fn(),
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: m.staffAuth }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));

import { GET } from '../route';

describe('GET /api/staff/notifications/count', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.staffAuth.mockResolvedValue({
      user: { tenantId: '11111111-1111-1111-1111-111111111111', staffId: 'staff-1' },
    });
    m.withTenantContext.mockImplementation(async (_ctx, fn) =>
      fn({ notification: { aggregate: m.aggregate } }),
    );
  });

  it('liefert neben der Anzahl den Zeitstempel des jüngsten ungelesenen Eintrags', async () => {
    m.aggregate
      .mockResolvedValueOnce({
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-08-19T10:05:00.000Z') },
      })
      .mockResolvedValueOnce({ _count: { _all: 0 }, _max: { createdAt: null } });

    const response = await GET();

    await expect(response.json()).resolves.toEqual({
      unread: 1,
      latestUnreadAt: '2026-08-19T10:05:00.000Z',
    });
    expect(m.aggregate.mock.calls.map(([query]) => [query.where, query.take])).toEqual([
      [{ staffId: 'staff-1', readAt: null }, 100],
      [{ staffId: null, readAt: null, reads: { none: { staffId: 'staff-1' } } }, 99],
    ]);
  });

  it('endet an der Zählgrenze und nennt den jüngsten Zeitpunkt beider Kreise', async () => {
    m.aggregate
      .mockResolvedValueOnce({
        _count: { _all: 100 },
        _max: { createdAt: new Date('2026-08-19T10:05:00.000Z') },
      })
      .mockResolvedValueOnce({
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-08-19T10:06:00.000Z') },
      });

    await expect((await GET()).json()).resolves.toEqual({
      unread: 100,
      latestUnreadAt: '2026-08-19T10:06:00.000Z',
    });
  });

  it('öffnet ohne Staff-Session keinen Tenant-Kontext', async () => {
    m.staffAuth.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);
    expect(m.withTenantContext).not.toHaveBeenCalled();
  });
});
