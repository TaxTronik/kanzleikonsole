// =============================================================================
// Listenansicht der Steuertermine: Kennzahlen und seitenweise Listen.
//
// Review-Befund F-14: Die Kacheln „Überfällig“ und „Anstehend“ zeigten die
// Länge der auf 100 bzw. 200 Zeilen gekappten Listen. Jetzt zählt die Datenbank
// mit exakt demselben Filter wie die jeweilige Liste; die Listen selbst bleiben
// begrenzt (Seitengröße = bisherige Kappung) und sind seitenweise erreichbar.
//
// Gezählt wird einmal je Status und Tag. Daraus folgen alle drei Kennzahlen und die
// Tage, in denen eine Seite liegt; die Liste liest nur diese statt aller Termine.
// =============================================================================

import type { Prisma, TaxDeadlineStatus } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { clampListPage } from '@/lib/list-page';

export const OVERDUE_PAGE_SIZE = 100;
export const UPCOMING_PAGE_SIZE = 200;

export const UPCOMING_STATUSES: readonly TaxDeadlineStatus[] = [
  'PLANNED',
  'REMINDED',
  'IN_PROGRESS',
  'SUBMITTED',
];

// Viele Termine teilen sich ein Fälligkeitsdatum (gleiche Frist für alle
// Mandanten). Die ID als zweiter Schlüssel hält die Seiten stabil: ohne sie
// dürfte PostgreSQL gleichrangige Zeilen je Seite anders anordnen.
const LIST_ORDER: Prisma.TaxDeadlineOrderByWithRelationInput[] = [
  { dueDate: 'asc' },
  { id: 'asc' },
];

export interface DeadlineListPages {
  overdue: number;
  upcoming: number;
}

interface DayCount {
  dueDate: Date;
  count: number;
}

/**
 * Die Tage, in denen `take` Zeilen ab `skip` liegen, und wie viele Zeilen des ersten Tages
 * noch zu überspringen sind. `days` ist nach Tag sortiert und nennt ihn je Status einmal.
 */
export function pageDayRange(days: readonly DayCount[], skip: number, take: number) {
  const zeilen = new Map<number, number>();
  for (const { dueDate, count } of days) {
    zeilen.set(dueDate.getTime(), (zeilen.get(dueDate.getTime()) ?? 0) + count);
  }
  let bisher = 0;
  let anfang: { tag: number; skip: number } | null = null;
  let ende = 0;
  for (const [tag, count] of zeilen) {
    if (!anfang && bisher + count > skip) anfang = { tag, skip: skip - bisher };
    bisher += count;
    ende = tag;
    if (bisher >= skip + take) break;
  }
  return anfang && { from: new Date(anfang.tag), to: new Date(ende), skip: anfang.skip };
}

/**
 * Lädt Kennzahlen und die angefragten Seiten beider Listen in der übergebenen
 * Tenant-Transaktion. `visible` ist der bereits aus Sichtbarkeitsregel und
 * Seitenfiltern gebildete `client`-Filter; jede Liste und ihr Zähler verwenden
 * ihn unverändert.
 */
export async function loadDeadlineListTx(
  tx: TxClient,
  visible: Prisma.TaxDeadlineWhereInput,
  requested: DeadlineListPages,
) {
  const jeTag = await tx.taxDeadline.groupBy({
    by: ['status', 'dueDate'],
    where: {
      AND: [
        visible,
        {
          OR: [
            { status: { in: ['OVERDUE', ...UPCOMING_STATUSES] } },
            { status: 'DONE', completedAt: { not: null } },
          ],
        },
      ],
    },
    orderBy: { dueDate: 'asc' },
    _count: { _all: true },
  });
  const tage = (statuses: readonly TaxDeadlineStatus[]): DayCount[] =>
    jeTag
      .filter(({ status }) => statuses.includes(status))
      .map(({ dueDate, _count }) => ({ dueDate, count: _count._all }));
  const summe = (days: readonly DayCount[]) => days.reduce((n, { count }) => n + count, 0);
  const overdueDays = tage(['OVERDUE']);
  const upcomingDays = tage(UPCOMING_STATUSES);
  const overdueCount = summe(overdueDays);
  const upcomingCount = summe(upcomingDays);
  const doneCount = summe(tage(['DONE']));

  const pages: DeadlineListPages = {
    overdue: clampListPage(requested.overdue, overdueCount, OVERDUE_PAGE_SIZE),
    upcoming: clampListPage(requested.upcoming, upcomingCount, UPCOMING_PAGE_SIZE),
  };
  const seite = async (
    where: Prisma.TaxDeadlineWhereInput,
    days: readonly DayCount[],
    page: number,
    pageSize: number,
  ) => {
    const range = pageDayRange(days, (page - 1) * pageSize, pageSize);
    if (!range) return [];
    return tx.taxDeadline.findMany({
      where: { ...where, dueDate: { gte: range.from, lte: range.to } },
      orderBy: LIST_ORDER,
      include: { client: { select: { id: true, name: true } } },
      skip: range.skip,
      take: pageSize,
    });
  };
  const [overdue, upcoming] = await Promise.all([
    seite({ ...visible, status: 'OVERDUE' }, overdueDays, pages.overdue, OVERDUE_PAGE_SIZE),
    seite(
      { ...visible, status: { in: [...UPCOMING_STATUSES] } },
      upcomingDays,
      pages.upcoming,
      UPCOMING_PAGE_SIZE,
    ),
  ]);
  return { overdue, overdueCount, upcoming, upcomingCount, doneCount, pages };
}
