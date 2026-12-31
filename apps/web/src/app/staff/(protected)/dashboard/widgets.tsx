import type { ReactNode } from 'react';
/**
 * Dashboard-Widget-Renderer (Dispatcher).
 *
 * Pro `WidgetType`-Enum-Wert ein Render-Pfad. Die eigentlichen Widget-
 * Implementierungen liegen in `./widgets/` (eine Datei pro thematischer
 * Gruppe). Vorher war alles in einer 962-LoC-Datei zusammen, was beim
 * Editieren immer das gesamte Widget-Universum laden ließ.
 */

import { Users, Inbox, FileText, Phone, IdCard, Workflow } from 'lucide-react';
import { parseRequestListFilters, requestListWhere } from '@/server/requests/list-filters';
import { pendingMasterChangesWhere } from '@/server/clients/pending-master-changes';
import { optionalClientAccessFilter, withClientAccess } from '@/server/auth/client-access-filter';
import { visibleDocumentCountTx } from '@/server/dashboard/document-count';
import type { WidgetType } from '@/server/dashboard/widgets';
import { kpi, type RenderCtx } from './widgets/_shared';
import {
  RecentActivity,
  UpcomingRequests,
  GwgExpiring,
  UnreviewedNotices,
  TaxDeadlines,
  PhoneNotesWidget,
} from './widgets/list-widgets';
import { CalendarWidget } from './widgets/calendar';
import { TaxNews } from './widgets/tax-news';
import { MyWorkBasket } from './widgets/my-work-basket';
import {
  Bookmarks,
  LatestNotifications,
  PersonalNotes,
  MyDay,
  MyWorkflows,
  MyReminders,
} from './widgets/personal';

const CONTENT_RENDERERS: Partial<Record<WidgetType, (ctx: RenderCtx) => Promise<ReactNode>>> = {
  recent_activity: RecentActivity,
  upcoming_requests: UpcomingRequests,
  gwg_expiring: GwgExpiring,
  unreviewed_notices: UnreviewedNotices,
  my_tax_deadlines: TaxDeadlines,
  calendar: CalendarWidget,
  tax_news: TaxNews,
  phone_notes: PhoneNotesWidget,
  bookmarks: Bookmarks,
  personal_notes: PersonalNotes,
  my_workflow_items: MyDay,
  my_work_basket: MyWorkBasket,
  my_workflows: MyWorkflows,
  my_reminders: MyReminders,
  latest_notifications: LatestNotifications,
};

export async function renderWidget(type: WidgetType, ctx: RenderCtx): Promise<ReactNode> {
  const contentRenderer = Object.hasOwn(CONTENT_RENDERERS, type)
    ? CONTENT_RENDERERS[type]
    : undefined;
  if (contentRenderer) return contentRenderer(ctx);

  // Fachkatalog: ACCESS-CLIENT-MODE-001. Jede Kachel zählt den Bestand, den ihre
  // Zielliste der Person zeigt.
  switch (type) {
    case 'kpi_clients':
      return kpi(ctx, Users, 'Mandanten', '/staff/clients', (t) =>
        t.client.count({ where: ctx.clientAccess ?? {} }),
      );
    case 'kpi_open_requests':
      return kpi(
        ctx,
        Inbox,
        'Offene Anforderungen',
        '/staff/requests?status=OUTSTANDING',
        (t) =>
          t.request.count({
            where: requestListWhere(
              parseRequestListFilters({ status: 'OUTSTANDING' }),
              ctx.staffId,
              ctx.clientAccess ?? {},
            ),
          }),
        'yellow',
      );
    case 'kpi_documents':
      return kpi(ctx, FileText, 'Dokumente', '/staff/documents', (t) =>
        visibleDocumentCountTx(t, ctx),
      );
    case 'kpi_unread_notes':
      return kpi(
        ctx,
        Phone,
        'Offene Telefonzettel',
        '/staff/phone-notes',
        (t) =>
          t.phoneNote.count({
            where: { doneAt: null, ...optionalClientAccessFilter(ctx.clientAccess) },
          }),
        'yellow',
      );
    case 'kpi_pending_change_requests':
      return kpi(
        ctx,
        IdCard,
        'Offene Stammdaten-Anträge',
        '/staff/clients/change-requests',
        (t) =>
          t.clientMasterChangeRequest.count({ where: pendingMasterChangesWhere(ctx.clientAccess) }),
        'yellow',
      );
    case 'kpi_open_workflows':
      return kpi(ctx, Workflow, 'Laufende Workflows', '/staff/workflows', (t) =>
        t.workflowInstance.count({
          where: withClientAccess({ status: 'ACTIVE' as const }, ctx.clientAccess),
        }),
      );
    default:
      return <div className="card p-4 text-xs text-muted">Unbekanntes Widget: {type}</div>;
  }
}
