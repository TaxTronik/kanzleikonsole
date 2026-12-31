// Fachkatalog: ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001,
// ACCESS-SEARCH-SCOPE-001, PORTAL-INBOX-SUBMISSION-001, ACCESS-CLIENT-MODE-001, REQ-LIFECYCLE-001
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOOLEAN_TENANT_MODULES } from '@taxtronik/db/tenant-modules';
import {
  enabledDashboardWidgetTypes,
  parseLayout,
  WIDGET_BY_TYPE,
  type WidgetType,
} from '@/server/dashboard/widgets';
import { MyWorkBasket } from '../widgets/my-work-basket';
import { renderWidget } from '../widgets';
import type { RenderCtx } from '../widgets/_shared';

vi.mock('@/app/staff/(protected)/clients/[id]/workflows/actions', () => ({
  toggleItemDoneAction: vi.fn(),
}));
vi.mock('@/components/work/my-day-toggle', () => ({
  MyDayToggle: ({ id, completable }: { id: string; completable: boolean }) => (
    <button data-workflow-id={id} data-completable={completable}>
      Erledigen
    </button>
  ),
}));
vi.mock('../widgets/list-widgets', () => ({
  RecentActivity: vi.fn(),
  UpcomingRequests: vi.fn(),
  GwgExpiring: vi.fn(),
  UnreviewedNotices: vi.fn(),
  TaxDeadlines: vi.fn(),
  PhoneNotesWidget: vi.fn(),
}));
vi.mock('../widgets/personal', () => ({
  Bookmarks: vi.fn(),
  LatestNotifications: vi.fn(),
  PersonalNotes: vi.fn(),
  MyDay: vi.fn(),
  MyWorkflows: vi.fn(),
  MyReminders: vi.fn(),
}));
vi.mock('../widgets/calendar', () => ({ CalendarWidget: vi.fn() }));
vi.mock('../widgets/tax-news', () => ({ TaxNews: vi.fn() }));

// RESTRICTED-Regel eines Nicht-Admins (Form wie accessibleClientsWhereFor).
const clientAccess = { responsibilities: { some: { staffId: 'staff-a' } } };

function context() {
  const db = {
    request: { count: vi.fn().mockResolvedValue(2) },
    clientMasterChangeRequest: { count: vi.fn().mockResolvedValue(5) },
    workflowItem: { findMany: vi.fn().mockResolvedValue([]) },
    clientReminder: { findMany: vi.fn().mockResolvedValue([]) },
    appointment: { findMany: vi.fn().mockResolvedValue([]) },
    phoneNote: { findMany: vi.fn().mockResolvedValue([]) },
    portalInboxThread: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const ctx: RenderCtx = {
    tx: db as unknown as RenderCtx['tx'],
    tenantId: 'tenant-a',
    staffId: 'staff-a',
    clientAccess,
    modules: {
      ...DEFAULT_BOOLEAN_TENANT_MODULES,
      workflows: false,
      reminders: false,
      appointments: false,
      phoneNotes: false,
    },
    portalInboxEnabled: false,
  };
  return { db, ctx };
}

describe('Mein Arbeitskorb im Dashboard', () => {
  it.each(['constructor', '__proto__', 'toString'])(
    'behandelt geerbte Objektnamen weiter als unbekanntes Widget (%s)',
    async (type) => {
      const { ctx, db } = context();
      const html = renderToStaticMarkup(await renderWidget(type as WidgetType, ctx));
      expect(html).toContain(`Unbekanntes Widget: ${type}`);
      expect(db.workflowItem.findMany).not.toHaveBeenCalled();
      expect(db.portalInboxThread.findMany).not.toHaveBeenCalled();
    },
  );

  it('ist zusätzlich zu Mein Tag auswählbar und akzeptiert gespeicherte Layouts', () => {
    const { ctx } = context();
    expect(WIDGET_BY_TYPE.my_workflow_items.label).toBe('Mein Tag');
    expect(WIDGET_BY_TYPE.my_work_basket.label).toBe('Mein Arbeitskorb');
    expect(enabledDashboardWidgetTypes(ctx.modules)).toContain('my_work_basket');
    expect(
      parseLayout({
        version: 2,
        widgets: [{ id: 'basket', type: 'my_work_basket', x: 0, y: 0, w: 4, h: 12 }],
      }).widgets,
    ).toHaveLength(1);
  });

  it('rendert registriert nur aktive Quellen persönlich und mit unverändertem Mandantenausschluss', async () => {
    const { ctx, db } = context();
    ctx.modules.workflows = true;
    db.workflowItem.findMany.mockResolvedValue([
      {
        id: 'workflow-a',
        title: 'Erklärung vorbereiten',
        kind: 'TASK',
        dueDate: new Date('2026-01-01T12:00:00Z'),
        instance: { clientId: 'client-a', name: 'Jahresabschluss', client: { name: 'Mandat A' } },
      },
      {
        id: 'workflow-b',
        title: 'Unterlagen anfordern',
        kind: 'CLIENT_REQUEST',
        startedAt: null,
        dueDate: null,
        instance: { clientId: 'client-a', name: 'Jahresabschluss', client: { name: 'Mandat A' } },
      },
    ]);

    const html = renderToStaticMarkup(await renderWidget('my_work_basket', ctx));

    expect(db.workflowItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
        where: {
          assigneeStaffId: 'staff-a',
          doneAt: null,
          instance: { AND: [{ status: 'ACTIVE' }, { client: clientAccess }] },
        },
      }),
    );
    expect(db.clientReminder.findMany).not.toHaveBeenCalled();
    expect(db.appointment.findMany).not.toHaveBeenCalled();
    expect(db.phoneNote.findMany).not.toHaveBeenCalled();
    expect(db.portalInboxThread.findMany).not.toHaveBeenCalled();
    expect(html).toContain('Erklärung vorbereiten');
    expect(html).toContain('href="/staff/clients/client-a/workflows"');
    expect(html).toContain('data-workflow-id="workflow-a" data-completable="true"');
    expect(html).toContain('data-workflow-id="workflow-b" data-completable="false"');
    expect(html).toContain('Überfällig');
    expect(html).toContain('href="/staff/work"');
  });

  it('bindet freigeschaltete Mandantenpost nur an den persönlichen Slot des aktuellen Tenants', async () => {
    const { ctx, db } = context();
    ctx.portalInboxEnabled = true;
    db.portalInboxThread.findMany.mockResolvedValue([
      {
        id: 'inbox-a',
        subject: 'Neue Mandantenpost',
        lastMessageAt: new Date('2026-01-02T12:00:00Z'),
        clientId: 'client-a',
        client: { name: 'Mandat A' },
      },
    ]);

    const html = renderToStaticMarkup(await MyWorkBasket(ctx));

    expect(db.portalInboxThread.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
        where: {
          AND: [
            expect.objectContaining({
              tenantId: 'tenant-a',
              assignedStaffId: 'staff-a',
              status: 'OPEN',
              attention: 'STAFF',
            }),
            {
              client: {
                AND: [
                  clientAccess,
                  {
                    tenantId: 'tenant-a',
                    allowActive: true,
                    anonymizedAt: null,
                    mandateEndedAt: null,
                  },
                ],
              },
            },
          ],
        },
      }),
    );
    expect(html).toContain('Neue Mandantenpost');
    expect(html).toContain('href="/staff/inbox/inbox-a"');
    expect(html).toContain('Ohne Termin');
  });

  it.each([false, true])(
    'zeigt ohne aktive Quelle/fehlenden Tenant einen ehrlichen Leerzustand (%s)',
    async (enabled) => {
      const { ctx, db } = context();
      ctx.portalInboxEnabled = enabled;
      ctx.tenantId = undefined;

      const html = renderToStaticMarkup(await MyWorkBasket(ctx));

      expect(db.portalInboxThread.findMany).not.toHaveBeenCalled();
      expect(html).toContain('Keine offenen Einträge in Ihrem persönlichen Arbeitskorb.');
      expect(html).toContain('Arbeitskorb öffnen');
      expect(html).not.toContain('scrollbare Liste');
    },
  );

  it('begrenzt die echte Arbeitskorbvorschau auf 20 ohne eine Gesamtzahl zu behaupten', async () => {
    const { ctx, db } = context();
    ctx.modules.reminders = true;
    db.clientReminder.findMany.mockResolvedValueOnce(
      Array.from({ length: 24 }, (_, index) => ({
        id: `reminder-${index}`,
        subject: `Wiedervorlage ${index}`,
        dueDate: new Date(Date.UTC(2026, 0, index + 1)),
        client: null,
      })),
    );

    const html = renderToStaticMarkup(await MyWorkBasket(ctx));

    expect(html.match(/class="work-basket-row /g)).toHaveLength(20);
    expect(html).not.toContain('Wiedervorlage 20');
    expect(html).toContain('Weitere Einträge im Arbeitskorb.');
    expect(html).not.toContain('24 Einträge');
  });

  it('zeigt priorisierte Aufgaben auch neben mehr als 20 älteren Telefonzetteln', async () => {
    const { ctx, db } = context();
    ctx.modules.workflows = true;
    ctx.modules.phoneNotes = true;
    db.workflowItem.findMany.mockResolvedValue([
      {
        id: 'workflow-priority',
        title: 'Überfällige Aufgabe vor Telefonzetteln',
        dueDate: new Date('2026-02-01T12:00:00Z'),
        instance: { clientId: 'client-a', name: 'Jahresabschluss', client: { name: 'Mandat A' } },
      },
    ]);
    db.phoneNote.findMany.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => ({
        id: `phone-${index}`,
        subject: `Telefonzettel ${index}`,
        callerName: 'Anrufer',
        createdAt: new Date(Date.UTC(2026, 0, index + 1)),
        client: null,
      })),
    );

    const html = renderToStaticMarkup(await MyWorkBasket(ctx));

    expect(html.match(/class="work-basket-row /g)).toHaveLength(20);
    expect(html).toContain('Überfällige Aufgabe vor Telefonzetteln');
    expect(html.indexOf('Überfällige Aufgabe vor Telefonzetteln')).toBeLessThan(
      html.indexOf('Telefonzettel 0'),
    );
    expect(html).not.toContain('Telefonzettel 19');
    expect(db.phoneNote.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });
});

describe('Dashboard-Kennzahlen für sichtbare offene Vorgänge', () => {
  it('verlinkt die gezählten offenen und in Bearbeitung befindlichen Anforderungen', async () => {
    const { ctx, db } = context();
    const html = renderToStaticMarkup(await renderWidget('kpi_open_requests', ctx));
    expect(db.request.count).toHaveBeenCalledWith({
      where: { AND: [{ status: { in: ['OPEN', 'IN_PROGRESS'] } }, { client: clientAccess }] },
    });
    expect(html).toContain('href="/staff/requests?status=OUTSTANDING"');
  });

  it('öffnet die Liste offener Stammdaten-Anträge und zählt nur sichtbare Mandate', async () => {
    const { ctx, db } = context();
    const html = renderToStaticMarkup(await renderWidget('kpi_pending_change_requests', ctx));
    expect(db.clientMasterChangeRequest.count).toHaveBeenCalledWith({
      where: { status: 'PENDING', client: clientAccess },
    });
    expect(html).toContain('href="/staff/clients/change-requests"');
  });
});
