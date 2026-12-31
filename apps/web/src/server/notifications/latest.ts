import type { TxClient } from '@taxtronik/db';
import { istInterneAdresse } from '@taxtronik/db/interne-adresse';
import { unreadSharedWhere } from './unread-summary';

const LATEST_SELECT = {
  id: true,
  kind: true,
  title: true,
  body: true,
  href: true,
  createdAt: true,
  readAt: true,
} as const;

/**
 * Die neuesten persönlichen und kanzleiweiten (staffId null) Hinweise, auf Wunsch
 * nur offene. Beide Empfängerkreise werden getrennt gelesen und zusammengeführt:
 * Nur so liest PostgreSQL in Indexreihenfolge und endet nach `take` Zeilen. Über
 * beide zugleich prüfte es je nach Verteilung den ganzen Bestand. staffId und
 * readAt stehen in den Bedingungen fest; in `orderBy` wählen sie nur den Index.
 * Ein kanzleiweiter Hinweis ist gelesen, sobald diese Person ihn gelesen hat oder
 * der Vorgang erledigt ist.
 *
 * Hinweise schreiben auch Portal und Systemabläufe. Eine Adresse außerhalb der
 * Kanzleioberfläche entfällt; der Hinweis bleibt (ACCESS-NOTIFICATION-RECIPIENT-001).
 */
export async function readLatestNotificationsTx(
  tx: TxClient,
  staffId: string,
  take: number,
  { onlyUnread = false }: { onlyUnread?: boolean } = {},
) {
  const newestFirst = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  const orderBy = onlyUnread
    ? [{ staffId: 'desc' as const }, { readAt: 'desc' as const }, ...newestFirst]
    : [{ staffId: 'asc' as const }, ...newestFirst];
  const own = await tx.notification.findMany({
    where: { staffId, ...(onlyUnread ? { readAt: null } : {}) },
    orderBy,
    take,
    select: LATEST_SELECT,
  });
  const shared = await tx.notification.findMany({
    where: { staffId: null, ...(onlyUnread ? unreadSharedWhere(staffId) : {}) },
    orderBy,
    take,
    select: { ...LATEST_SELECT, reads: { where: { staffId }, select: { readAt: true } } },
  });
  const sharedForPerson = shared.map(({ reads, ...item }) => ({
    ...item,
    readAt: item.readAt ?? reads[0]?.readAt ?? null,
  }));
  return [...own, ...sharedForPerson]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
    .slice(0, take)
    .map((item) => ({ ...item, href: istInterneAdresse('staff', item.href) ? item.href : null }));
}
