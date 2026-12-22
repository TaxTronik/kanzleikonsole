import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  withTenantContext: vi.fn(),
  findMany: vi.fn(),
  aggregate: vi.fn(),
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: m.staffAuth }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));

import { GET } from '../route';

describe('GET /api/staff/notifications/recent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.staffAuth.mockResolvedValue({
      user: { tenantId: '11111111-1111-1111-1111-111111111111', staffId: 'staff-1' },
    });
    m.withTenantContext.mockImplementation(async (_ctx, fn) =>
      fn({ notification: { findMany: m.findMany, aggregate: m.aggregate } }),
    );
  });

  it('lädt Liste und Zähler in genau einem Tenant-Kontext', async () => {
    const row = (id: string, createdAt: string) => ({
      id,
      kind: 'INFO',
      title: 'Titel',
      body: 'Text',
      href: null,
      createdAt: new Date(createdAt),
      readAt: null,
      reads: [],
    });
    m.findMany
      .mockResolvedValueOnce([row('persoenlich', '2026-07-16T08:00:00.000Z')])
      .mockResolvedValueOnce([row('kanzleiweit', '2026-07-16T09:00:00.000Z')]);
    m.aggregate
      .mockResolvedValueOnce({ _count: { _all: 2 }, _max: { createdAt: null } })
      .mockResolvedValueOnce({
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-07-16T09:00:00.000Z') },
      });

    const response = await GET();

    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
    expect(m.withTenantContext).toHaveBeenCalledWith(
      {
        tenantId: '11111111-1111-1111-1111-111111111111',
        actorId: 'staff-1',
        actorType: 'STAFF',
      },
      expect.any(Function),
    );
    expect(m.findMany.mock.calls.map(([query]) => [query.where, query.take])).toEqual([
      [{ staffId: 'staff-1' }, 8],
      [{ staffId: null }, 8],
    ]);
    await expect(response.json()).resolves.toEqual({
      items: [
        {
          id: 'kanzleiweit',
          kind: 'INFO',
          title: 'Titel',
          body: 'Text',
          href: null,
          createdAt: '2026-07-16T09:00:00.000Z',
          readAt: null,
        },
        expect.objectContaining({ id: 'persoenlich', createdAt: '2026-07-16T08:00:00.000Z' }),
      ],
      unread: 3,
      latestUnreadAt: '2026-07-16T09:00:00.000Z',
    });
  });

  it('öffnet ohne Staff-Session keinen Tenant-Kontext', async () => {
    m.staffAuth.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);
    expect(m.withTenantContext).not.toHaveBeenCalled();
  });
});
