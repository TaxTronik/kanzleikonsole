// =============================================================================
// /staff/workflows — Aktive Workflow-Vorgänge (global)
//
// Zeigt alle ACTIVE WorkflowInstanzen aller Mandanten, seitenweise. Die
// Kennzahlen zählen alle Treffer des Filters, nicht nur die Seite. Filter:
//   - mine      : ich habe mindestens einen Item zugewiesen bekommen
//   - mineStart : ich habe diese Instanz gestartet
//   - clientId  : nur Workflows eines bestimmten Mandanten
//
// Pro Instanz: Mandant, Vorlage, Fortschritt, nächste fällige Schritte,
// Links zu /staff/clients/<id>/workflows für Detail-Sicht.
// =============================================================================

import Link from 'next/link';
import { Workflow, Activity, User as UserIcon, AlertCircle, Plus } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { clientAccessFilter } from '@/server/auth/client-access-filter';
import { hasClientPickerOptionTx, loadClientPickerOptionTx } from '@/server/clients/picker';
import { ClientCombobox } from '@/components/ui/client-combobox';
import { OffsetPagination } from '@/components/offset-pagination';
import { FilterForm } from '@/components/filter-form';
import { berlinTodayUtcMidnight, fmtDateShort, isOverdueDay } from '@/lib/fmt';
import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';
import { isUuid } from '@/lib/uuid';

const PAGE_SIZE = 50;

interface SearchParams {
  filter?: string;
  clientId?: string;
  page?: ListParam;
}

export default async function ActiveWorkflowsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requireStaffPage();
  await requireModulePage('staff', 'workflows');
  const { tenantId, staffId } = session.user;
  const sp = await searchParams;
  const filter = (sp.filter ?? 'all') as 'all' | 'mine' | 'mineStart';
  const clientFilterId = sp.clientId && isUuid(sp.clientId) ? sp.clientId : '';
  const now = new Date();

  const {
    instances,
    page,
    totalCount,
    myItemCount,
    overdueCount,
    filterClients,
    filterClient,
    allStaff,
  } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Gesperrte/vertrauliche Mandanten aus dieser globalen Workflow-Liste
      // ausblenden: Sichtbarkeitsregel als Relationsfilter (`client`), der
      // optionale Dropdown-Filter (clientFilterId) bleibt ein eigener
      // clientId-Zweig im AND. WorkflowInstance.clientId ist NOT NULL.
      const visibleClient = clientAccessFilter(await accessibleClientsWhereFor(tx, session));
      const baseWhere = {
        status: 'ACTIVE' as const,
        ...(filter === 'mineStart' ? { startedByStaff: staffId } : {}),
        ...(filter === 'mine'
          ? { items: { some: { assigneeStaffId: staffId, doneAt: null } } }
          : {}),
        AND: [...(clientFilterId ? [{ clientId: clientFilterId }] : []), visibleClient],
      };
      const openItem = { doneAt: null, instance: baseWhere };
      const [totalCount, myItemCount, overdueCount] = await Promise.all([
        tx.workflowInstance.count({ where: baseWhere }),
        tx.workflowItem.count({ where: { ...openItem, assigneeStaffId: staffId } }),
        tx.workflowItem.count({
          where: { ...openItem, dueDate: { lt: berlinTodayUtcMidnight(now) } },
        }),
      ]);
      const page = clampListPage(parseListPage(sp.page), totalCount, PAGE_SIZE);
      const [instances, filterClients, filterClient, allStaff] = await Promise.all([
        tx.workflowInstance.findMany({
          where: baseWhere,
          orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          include: {
            client: { select: { id: true, name: true } },
            items: {
              orderBy: { position: 'asc' },
              select: {
                id: true,
                title: true,
                kind: true,
                doneAt: true,
                startedAt: true,
                dueDate: true,
                assigneeStaffId: true,
              },
            },
          },
        }),
        // Filterauswahl per Serversuche: hier nur prüfen, ob es Mandanten mit
        // laufenden Workflows gibt, und den Namen des aktiven Filters laden.
        hasClientPickerOptionTx(tx, session, ['activeWorkflow']),
        loadClientPickerOptionTx(tx, session, clientFilterId),
        // Nur für die Anzeige: auch deaktivierte Zuständige behalten ihren Namen.
        tx.staffUser.findMany({ select: { id: true, fullName: true } }),
      ]);
      return {
        instances,
        page,
        totalCount,
        myItemCount,
        overdueCount,
        filterClients,
        filterClient,
        allStaff,
      };
    },
    // Kennzahlen und Seite aus demselben Datenstand.
    { isolationLevel: 'RepeatableRead' },
  );

  const staffName = new Map(allStaff.map((s) => [s.id, s.fullName]));

  function filterParams(value: typeof filter, clientId = clientFilterId): URLSearchParams {
    const params = new URLSearchParams();
    if (value !== 'all') params.set('filter', value);
    if (clientId) params.set('clientId', clientId);
    return params;
  }
  function filterLink(value: typeof filter, clientId = clientFilterId): string {
    const qs = filterParams(value, clientId).toString();
    return '/staff/workflows' + (qs ? '?' + qs : '');
  }

  return (
    <div className="p-4 sm:p-8 max-w-5xl">
      <div className="mb-3">
        <h1 className="page-title">
          <Workflow className="h-6 w-6 text-brand-600" />
          Workflows
        </h1>
        <p className="text-muted text-sm">
          Laufende Vorgänge über alle Mandanten. Detail-Sicht pro Mandant via Klick auf den Namen.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid gap-2 sm:grid-cols-3 sm:gap-3 mb-4">
        <KpiCard label="Laufende Workflows" value={totalCount} icon={Activity} />
        <KpiCard
          label="Mir zugewiesen, offen"
          value={myItemCount}
          icon={UserIcon}
          highlight={myItemCount > 0}
        />
        <KpiCard
          label="Überfällig"
          value={overdueCount}
          icon={AlertCircle}
          highlight={overdueCount > 0}
          tone="red"
        />
      </div>

      {/* Filter-Bar */}
      <div className="flex items-center gap-2 flex-wrap mb-4">
        <FilterPill href={filterLink('all')} active={filter === 'all'} label="Alle" />
        <FilterPill href={filterLink('mine')} active={filter === 'mine'} label="Mir zugewiesen" />
        <FilterPill
          href={filterLink('mineStart')}
          active={filter === 'mineStart'}
          label="Von mir gestartet"
        />
        {(filterClients || filterClient || clientFilterId) && (
          <FilterForm
            werte={{ clientFilterId, filterClient }}
            action="/staff/workflows"
            className="flex w-full flex-wrap items-center gap-2 sm:w-auto"
          >
            {filter !== 'all' && <input type="hidden" name="filter" value={filter} />}
            <label htmlFor="workflow-client-filter" className="sr-only">
              Nach Mandant filtern
            </label>
            <div className="w-full sm:w-56">
              <ClientCombobox
                id="workflow-client-filter"
                name="clientId"
                filters={['activeWorkflow']}
                defaultValue={filterClient}
                placeholder="Alle Mandanten"
                inputClassName="input text-xs py-1 pr-8"
              />
            </div>
            <button type="submit" className="btn-secondary text-xs">
              Filtern
            </button>
            {clientFilterId && (
              <Link
                href={filterLink(filter, '')}
                className="text-xs text-brand-700 hover:underline"
              >
                Mandantenfilter entfernen
              </Link>
            )}
          </FilterForm>
        )}
      </div>

      {instances.length === 0 ? (
        <div className="card p-10 text-center">
          <Workflow className="h-10 w-10 text-disabled dark:text-secondary mx-auto mb-3" />
          <p className="text-sm text-disabled mb-3">
            {filter === 'all' && !clientFilterId
              ? 'Keine laufenden Workflows.'
              : 'Keine Treffer für den gewählten Filter.'}
          </p>
          <Link
            href="/staff/workflows/templates"
            className="btn-secondary text-xs inline-flex items-center gap-1.5"
          >
            <Plus className="h-3 w-3" />
            Vorlage wählen und starten
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {instances.map((inst) => {
            const doneItems = inst.items.filter((it) => it.doneAt).length;
            const total = inst.items.length;
            const pct = total > 0 ? Math.round((doneItems / total) * 100) : 0;
            const nextItem = inst.items.find((it) => !it.doneAt);
            const startedByName = staffName.get(inst.startedByStaff) ?? '—';
            const overdue = inst.items.some(
              (it) => !it.doneAt && it.dueDate && isOverdueDay(it.dueDate, now),
            );
            return (
              <Link
                key={inst.id}
                href={`/staff/clients/${inst.client.id}/workflows`}
                className="card p-4 block hover:bg-gray-50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Workflow className="h-3.5 w-3.5 text-disabled" />
                      <span className="font-medium text-primary">{inst.name}</span>
                      <span className="text-sm text-muted">·</span>
                      <span className="text-sm text-secondary">{inst.client.name}</span>
                      {overdue && (
                        <span className="badge-red text-[10px] inline-flex items-center gap-0.5">
                          <AlertCircle className="h-2.5 w-2.5" />
                          überfällig
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted mt-1">
                      gestartet am {fmtDateShort(inst.startedAt)} von {startedByName}
                    </p>
                    {nextItem && (
                      <p className="text-xs text-secondary mt-1">
                        Nächster Schritt: <span className="font-medium">{nextItem.title}</span>
                        {nextItem.assigneeStaffId && (
                          <span className="text-muted">
                            {' '}
                            — zugewiesen an {staffName.get(nextItem.assigneeStaffId) ?? '—'}
                          </span>
                        )}
                        {nextItem.dueDate && (
                          <span className="text-muted">
                            {' '}
                            — fällig {fmtDateShort(nextItem.dueDate)}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <div className="text-right text-xs text-muted shrink-0 min-w-[6rem]">
                    {doneItems} / {total} erledigt
                    <div className="mt-1 h-1.5 w-24 rounded-full bg-gray-100 overflow-hidden">
                      <div className="h-full bg-brand-600" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
          {totalCount > PAGE_SIZE && (
            <div className="card">
              <OffsetPagination
                basePath="/staff/workflows"
                baseQs={filterParams(filter)}
                page={page}
                pageSize={PAGE_SIZE}
                totalCount={totalCount}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FilterPill({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={
        active
          ? 'inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-brand-600 text-on-brand'
          : 'inline-flex items-center px-3 py-1 rounded-full text-xs text-secondary bg-gray-100 hover:bg-gray-200'
      }
    >
      {label}
    </Link>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  highlight,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Activity;
  highlight?: boolean;
  tone?: 'red';
}) {
  const accent =
    tone === 'red'
      ? highlight
        ? 'text-red-700 dark:text-red-400'
        : 'text-disabled'
      : highlight
        ? 'text-brand-700 dark:text-brand-300'
        : 'text-disabled';
  return (
    <div className="card flex items-center justify-between gap-2 px-4 py-2 sm:block sm:p-4">
      <div className="flex items-center gap-2 sm:mb-1">
        <Icon className={`h-4 w-4 shrink-0 ${accent}`} />
        <p className="text-[11px] font-medium text-muted uppercase tracking-wide">{label}</p>
      </div>
      <p
        className={`text-2xl font-bold ${tone === 'red' && highlight ? 'text-red-700 dark:text-red-400' : 'text-primary'}`}
      >
        {value}
      </p>
    </div>
  );
}
