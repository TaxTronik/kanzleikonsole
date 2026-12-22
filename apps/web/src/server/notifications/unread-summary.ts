import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { UNREAD_COUNT_LIMIT } from '@/lib/notification-feed';

export interface UnreadNotificationSummary {
  /** Höchstens die Zählgrenze; ihr Erreichen bedeutet „mindestens so viele“. */
  unread: number;
  latestUnreadAt: string | null;
}

/** Kanzleiweit offen für diese Person: Vorgang nicht erledigt und von ihr nicht gelesen. */
export function unreadSharedWhere(staffId: string) {
  return { staffId: null, readAt: null, reads: { none: { staffId } } };
}

/**
 * Zähler der Glocke: persönliche plus kanzleiweite (staffId null) ungelesene
 * Einträge. Die Glocke fragt ihn laufend ab, und jede gezählte Zeile kostet eine
 * Zugriffsprüfung. Deshalb endet das Zählen an der Grenze, je Empfängerkreis in
 * der Reihenfolge des Index (tenant_id, staff_id, read_at, created_at); staffId
 * und readAt stehen in den Bedingungen fest und ordnen nichts um.
 */
export async function readUnreadNotificationSummaryTx(
  tx: TxClient,
  staffId: string,
  limit: number = UNREAD_COUNT_LIMIT,
): Promise<UnreadNotificationSummary> {
  const count = (where: Prisma.NotificationWhereInput, take: number) =>
    tx.notification.aggregate({
      where,
      orderBy: [{ staffId: 'desc' }, { readAt: 'desc' }, { createdAt: 'desc' }],
      take,
      _count: { _all: true },
      _max: { createdAt: true },
    });
  const own = await count({ staffId, readAt: null }, limit);
  // Auch an der Grenze zählt der jüngste kanzleiweite Zeitpunkt.
  const shared = await count(unreadSharedWhere(staffId), Math.max(1, limit - own._count._all));
  const latest = Math.max(
    own._max.createdAt?.getTime() ?? 0,
    shared._max.createdAt?.getTime() ?? 0,
  );
  return {
    unread: Math.min(limit, own._count._all + shared._count._all),
    latestUnreadAt: latest > 0 ? new Date(latest).toISOString() : null,
  };
}
