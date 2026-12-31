// Fachkatalog: ACCESS-SEARCH-SCOPE-001
// Review-Befund F-14: Kennzahlen der Steuertermin-Liste mit exakt dem Filter der
// jeweiligen (seitenweise begrenzten) Liste.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import {
  OVERDUE_PAGE_SIZE,
  UPCOMING_PAGE_SIZE,
  UPCOMING_STATUSES,
  loadDeadlineListTx,
} from '../_list-data';

const tx = {
  taxDeadline: { groupBy: vi.fn(), findMany: vi.fn() },
};
const visible = {
  client: { AND: [{ OR: [{ vertraulich: false }] }, { name: { contains: 'x' } }] },
};
const tag = (n: number) => new Date(Date.UTC(2026, 0, n));
const zeile = (status: string, n: number, anzahl: number) => ({
  status,
  dueDate: tag(n),
  _count: { _all: anzahl },
});
const laden = (overdue: number, upcoming: number) =>
  loadDeadlineListTx(tx as unknown as TxClient, visible, { overdue, upcoming });

function findManyArgs(index: number) {
  return tx.taxDeadline.findMany.mock.calls[index]![0];
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.taxDeadline.findMany.mockResolvedValue([]);
});

describe('loadDeadlineListTx', () => {
  it('zählt Überfällige, Anstehende und Erledigte mit dem Filter ihrer Liste', async () => {
    tx.taxDeadline.groupBy.mockResolvedValue([
      zeile('DONE', 1, 17),
      zeile('OVERDUE', 2, 300),
      zeile('OVERDUE', 3, 12),
      zeile('PLANNED', 3, 800),
      zeile('SUBMITTED', 3, 40),
      zeile('IN_PROGRESS', 4, 5),
    ]);

    const result = await laden(1, 1);

    const { by, where } = tx.taxDeadline.groupBy.mock.calls[0]![0];
    expect(by).toEqual(['status', 'dueDate']);
    expect(where).toEqual({
      AND: [
        visible,
        {
          OR: [
            { status: { in: ['OVERDUE', ...UPCOMING_STATUSES] } },
            { status: 'DONE', completedAt: { not: null } },
          ],
        },
      ],
    });
    expect(findManyArgs(0).where).toMatchObject({ ...visible, status: 'OVERDUE' });
    expect(findManyArgs(1).where).toMatchObject({
      ...visible,
      status: { in: [...UPCOMING_STATUSES] },
    });
    expect(result).toMatchObject({
      overdueCount: 312,
      upcomingCount: 845,
      doneCount: 17,
      pages: { overdue: 1, upcoming: 1 },
    });
  });

  it('bleibt bei den bisherigen Kappungen als Seitengröße und sortiert stabil', async () => {
    tx.taxDeadline.groupBy.mockResolvedValue([
      zeile('OVERDUE', 1, 150),
      zeile('OVERDUE', 2, 90),
      zeile('OVERDUE', 3, 760),
      zeile('PLANNED', 5, 100),
      zeile('REMINDED', 5, 100),
      zeile('PLANNED', 6, 199),
      zeile('PLANNED', 7, 601),
    ]);

    await laden(3, 2);

    // Zeile 201 liegt am zweiten Tag (151 bis 240), Zeile 300 am dritten.
    expect(findManyArgs(0)).toMatchObject({
      where: { dueDate: { gte: tag(2), lte: tag(3) } },
      skip: 50,
      take: OVERDUE_PAGE_SIZE,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      include: { client: { select: { id: true, name: true } } },
    });
    // Tag 5 zählt beide Status; die zweite Seite beginnt genau mit Tag 6.
    expect(findManyArgs(1)).toMatchObject({
      where: { dueDate: { gte: tag(6), lte: tag(7) } },
      skip: 0,
      take: UPCOMING_PAGE_SIZE,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    });
    expect(OVERDUE_PAGE_SIZE).toBe(100);
    expect(UPCOMING_PAGE_SIZE).toBe(200);
  });

  it('klemmt Seiten jenseits des Endes an die letzte vorhandene Seite', async () => {
    tx.taxDeadline.groupBy.mockResolvedValue([zeile('OVERDUE', 1, 101)]);

    const result = await laden(99, 7);

    expect(result.pages).toEqual({ overdue: 2, upcoming: 1 });
    expect(tx.taxDeadline.findMany).toHaveBeenCalledTimes(1);
    expect(findManyArgs(0)).toMatchObject({
      where: { dueDate: { gte: tag(1), lte: tag(1) } },
      skip: OVERDUE_PAGE_SIZE,
    });
    expect(result.upcoming).toEqual([]);
  });
});
