/** Bis hierhin zählt der Server ungelesene Hinweise für die Glocke. */
export const UNREAD_COUNT_LIMIT = 100;

/** Anzahl zur Anzeige. Die Zählgrenze bedeutet „mindestens so viele“ und erscheint als „99+“. */
export function unreadLabel(unread: number, limit: number = UNREAD_COUNT_LIMIT): string {
  return unread < limit ? String(unread) : `${limit - 1}+`;
}

export function notificationTimestamp(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const CURRENT_PAGE_COMPLETION_KINDS = new Set(['SYSTEM_AUDIT_OK']);

/** Pfad ohne Query und Schrägstrich am Ende; null bei fremden oder fehlenden Zielen. */
export function normalizedInternalPath(value: string | null | undefined): string | null {
  if (!value?.startsWith('/') || value.startsWith('//')) return null;
  const path = value.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');
  return path || '/';
}

/**
 * Abschlussmeldungen, deren Ergebnis auf der gerade sichtbaren Zielseite
 * bereits dargestellt wird, brauchen keinen zweiten Toast. Handlungs- und
 * Fehlermeldungen werden bewusst nie allein durch den Seitenbesuch quittiert.
 */
export function shouldAcknowledgeCompletionOnCurrentPage(input: {
  kind: string;
  href: string | null | undefined;
  pathname: string;
}): boolean {
  return (
    CURRENT_PAGE_COMPLETION_KINDS.has(input.kind) &&
    normalizedInternalPath(input.href) === normalizedInternalPath(input.pathname)
  );
}

/**
 * Die seit dem letzten bekannten Stand neu eingetroffenen ungelesenen Einträge
 * (jünger als `previousLatestUnreadAt`). Ist keiner jünger (Zuwachs nur über
 * die Anzahl erkannt), gelten alle ungelesenen als neu.
 */
export function newUnreadNotifications<T extends { createdAt: string; readAt: string | null }>(
  items: readonly T[],
  previousLatestUnreadAt: number,
): T[] {
  const unread = items.filter((item) => item.readAt === null);
  const newer = unread.filter(
    (item) => notificationTimestamp(item.createdAt) > previousLatestUnreadAt,
  );
  return newer.length > 0 ? newer : unread;
}

/**
 * Erkennt neue Notifications auch dann, wenn im selben Commit eine alte
 * ungelesene Aufgabe erledigt wird und die Gesamtzahl deshalb gleich bleibt.
 */
export function hasNewUnreadNotification(input: {
  previousUnread: number;
  previousLatestUnreadAt: number;
  nextUnread: number;
  nextLatestUnreadAt: string | null | undefined;
}): boolean {
  return (
    input.nextUnread > input.previousUnread ||
    notificationTimestamp(input.nextLatestUnreadAt) > input.previousLatestUnreadAt
  );
}
