import { Bell, Check } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { withTenantContext } from '@taxtronik/db';
import {
  markNotificationReadAction,
  markAllNotificationsReadAction,
} from '@/server/notifications/actions';
import { ActionForm } from '@/components/action-form';
import { fmtDateTimeShort } from '@/lib/fmt';
import { unreadLabel } from '@/lib/notification-feed';
import { readLatestNotificationsTx } from '@/server/notifications/latest';
import { readUnreadNotificationSummaryTx } from '@/server/notifications/unread-summary';
import { NOTIFICATION_KIND_LABELS } from '@/lib/domain-labels';
import { NotificationOpenLink } from '@/components/notification-open-link';

const PAGE_SIZE = 100;
/** Die Seite nennt die genaue Zahl bis 999; weiter zu zählen kostet je Hinweis eine Prüfung. */
const COUNT_LIMIT = 1_000;

export default async function NotificationsPage() {
  const session = await requireStaffPage();

  const { tenantId, staffId } = session.user;

  const { notifications, unreadCount } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Offene Hinweise stehen vorn und werden nie von gelesenen verdrängt. Die
      // neuesten PAGE_SIZE enthalten höchstens die schon geladenen offenen; der
      // Rest reicht deshalb immer, um die Seite mit gelesenen aufzufüllen.
      const unread = await readLatestNotificationsTx(tx, staffId, PAGE_SIZE, { onlyUnread: true });
      const latest =
        unread.length < PAGE_SIZE ? await readLatestNotificationsTx(tx, staffId, PAGE_SIZE) : [];
      const read = latest.filter((item) => item.readAt !== null);
      const summary = await readUnreadNotificationSummaryTx(tx, staffId, COUNT_LIMIT);
      return {
        notifications: [...unread, ...read].slice(0, PAGE_SIZE),
        unreadCount: summary.unread,
      };
    },
    // Ein Stand für alle Abfragen: Ein eben gelesener Hinweis erschiene sonst doppelt.
    { isolationLevel: 'RepeatableRead' },
  );

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-primary mb-1 break-words">Benachrichtigungen</h1>
          <p className="text-muted text-sm">
            {unreadCount > 0
              ? `${unreadLabel(unreadCount, COUNT_LIMIT)} ungelesen`
              : 'Alles gelesen.'}
            {notifications.length === PAGE_SIZE && ` · ${PAGE_SIZE} Einträge angezeigt`}
          </p>
        </div>
        {unreadCount > 0 && (
          <ActionForm
            action={markAllNotificationsReadAction}
            errorDisplay="inline"
            className="max-w-full"
          >
            <button type="submit" className="btn-secondary max-w-full whitespace-normal text-left">
              <Check className="h-4 w-4 shrink-0" />
              Alle als gelesen markieren
            </button>
          </ActionForm>
        )}
      </div>

      <div className="card overflow-hidden">
        {notifications.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Bell className="h-12 w-12 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Keine Benachrichtigungen.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {notifications.map((n) => (
              <li key={n.id} className={`px-4 py-4 sm:px-6 ${n.readAt ? '' : 'bg-surface-raised'}`}>
                <div className="flex items-start gap-3">
                  <div
                    className={
                      n.readAt
                        ? 'h-2 w-2 rounded-full bg-gray-200 mt-2 shrink-0'
                        : 'h-2 w-2 rounded-full bg-brand-500 mt-2 shrink-0'
                    }
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-primary break-words">{n.title}</span>
                      <span className="badge-gray text-[10px]">
                        {NOTIFICATION_KIND_LABELS[n.kind] ?? n.kind}
                      </span>
                    </div>
                    {n.body && <p className="text-sm text-secondary mt-1 break-words">{n.body}</p>}
                    <p className="text-xs text-muted mt-1">
                      {fmtDateTimeShort(n.createdAt)}
                      {n.href && (
                        <>
                          {' · '}
                          <NotificationOpenLink
                            id={n.id}
                            href={n.href}
                            unread={!n.readAt}
                            className="text-brand-700 underline underline-offset-2"
                          >
                            öffnen →
                          </NotificationOpenLink>
                        </>
                      )}
                    </p>
                  </div>
                  {!n.readAt && (
                    <ActionForm
                      action={markNotificationReadAction}
                      errorDisplay="inline"
                      className="shrink-0"
                    >
                      <input type="hidden" name="id" value={n.id} />
                      <button
                        type="submit"
                        className="text-muted hover:text-secondary p-1"
                        title="Als gelesen markieren"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </ActionForm>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
