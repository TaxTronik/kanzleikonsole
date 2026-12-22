import { requireStaffPage } from '@/server/auth/staff-page';
import { randomUUID } from 'node:crypto';
import { Fragment } from 'react';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import {
  parseRequestListFilters,
  requestListWhere,
  requestListOrder,
  type RequestListParams,
} from '@/server/requests/list-filters';
import { withTenantContext } from '@taxtronik/db';

import Link from 'next/link';
import { Inbox, FileDown, Search } from 'lucide-react';
import { OffsetPagination } from '@/components/offset-pagination';
import { BulkToolbar } from './bulk-toolbar';
import { fmtDateShort } from '@/lib/fmt';
import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';
import { QuickRequestDialog } from '@/components/quick-request-dialog';
import { FilterForm } from '@/components/filter-form';
import { countsBy, idsOf } from '@/server/db/counts-by';
import { createQuickRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { readRequestCreationOptionsTx } from '@/server/request-creation-options';
import { REQUEST_STATUS_LABELS, PRIORITY_LABELS } from '@/lib/domain-labels';

const PAGE_SIZE = 50;
interface Search extends RequestListParams {
  page?: ListParam;
}

export default async function RequestsOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const session = await requireStaffPage();

  const sp = await searchParams;
  const filters = parseRequestListFilters(sp);
  const { status: filterStatus, sort, dir, q, mine } = filters;
  const requestedPage = parseListPage(sp.page);

  const { tenantId, staffId } = session.user;

  const { requests, responseCount, page, totalCount, requestCreationOptions } =
    await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      async (tx) => {
        // Zugriffsmodell (vertraulich-Flag / RESTRICTED): Anforderungen
        // gesperrter Mandanten ausblenden (konsistent zum CSV-Export); Regel und
        // Seitenfilter in EINEM `client`-Filter.
        const where = requestListWhere(
          filters,
          staffId,
          await accessibleClientsWhereFor(tx, session),
        );
        const totalCount = await tx.request.count({ where });
        const page = clampListPage(requestedPage, totalCount, PAGE_SIZE);
        const requests = await tx.request.findMany({
          where,
          orderBy: requestListOrder(filters),
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          select: {
            id: true,
            title: true,
            status: true,
            priority: true,
            dueAt: true,
            client: { select: { id: true, name: true, datevNo: true, addisonNo: true } },
          },
        });
        const responses = await tx.requestResponse.groupBy({
          by: ['requestId'],
          where: { requestId: { in: idsOf(requests) } },
          _count: { _all: true },
        });
        return {
          requests,
          responseCount: countsBy(responses, 'requestId'),
          page,
          totalCount,
          requestCreationOptions: await readRequestCreationOptionsTx(tx),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  const { requestTemplates, requestFormTemplates, templatesLimited, formTemplatesLimited } =
    requestCreationOptions;

  const baseQs = new URLSearchParams();
  if (filterStatus) baseQs.set('status', filterStatus);
  if (q) baseQs.set('q', q);
  if (sort !== 'created') baseQs.set('sort', sort);
  if (dir !== 'desc') baseQs.set('dir', dir);
  if (mine) baseQs.set('mine', '1');

  // Auswahl und Häkchen gelten nur für die gezeigte Seite: Blättern, Filtern und
  // Sortieren bauen Tabelle und Auswahlleiste neu auf. Eine reine Aktualisierung
  // (nach einem Teilerfolg beim Schließen) behält beide.
  const listenstand = `${baseQs}&page=${page}`;

  const tabs: Array<{ key: string; label: string }> = [
    { key: '', label: 'Alle' },
    { key: 'OUTSTANDING', label: 'Offen und in Bearbeitung' },
    { key: 'OPEN', label: 'Offen' },
    { key: 'IN_PROGRESS', label: 'In Bearbeitung' },
    { key: 'RESPONDED', label: 'Beantwortet' },
    { key: 'CLOSED', label: 'Geschlossen' },
  ];

  function tabHref(statusKey: string): string {
    const qs = new URLSearchParams(baseQs);
    qs.delete('status');
    qs.delete('page');
    if (statusKey) qs.set('status', statusKey);
    const q = qs.toString();
    return q ? `/staff/requests?${q}` : '/staff/requests';
  }

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">Anforderungen</h1>
          <p className="text-muted text-sm">Alle laufenden Anforderungen an Mandanten.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/staff/requests/export${baseQs.toString() ? '?' + baseQs.toString() : ''}`}
            className="btn-secondary"
          >
            <FileDown className="h-4 w-4" />
            CSV
          </a>
          <QuickRequestDialog
            createAction={createQuickRequestAction}
            requestId={randomUUID()}
            templates={requestTemplates}
            formTemplates={requestFormTemplates}
            templatesLimited={templatesLimited}
            formTemplatesLimited={formTemplatesLimited}
          />
        </div>
      </div>

      {/* Status-Tabs */}
      <div className="border-b border-default mb-4">
        <nav className="-mb-px flex flex-wrap gap-x-6 gap-y-1">
          {tabs.map((t) => {
            const active = (filterStatus ?? '') === t.key;
            return (
              <Link
                key={t.key}
                href={tabHref(t.key)}
                aria-current={active ? 'page' : undefined}
                className={
                  active
                    ? 'border-b-2 border-brand-600 text-brand-700 px-1 py-2 text-sm font-medium'
                    : 'border-b-2 border-transparent text-muted hover:text-secondary px-1 py-2 text-sm font-medium'
                }
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Filter */}
      <FilterForm
        werte={{ q, sort, dir, mine }}
        action="/staff/requests"
        className="card p-4 mb-4 space-y-3"
      >
        {filterStatus && <input type="hidden" name="status" value={filterStatus} />}
        <div className="flex gap-3 items-end flex-wrap">
          <div className="relative min-w-0 basis-full sm:flex-1">
            <Search
              aria-hidden="true"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-disabled"
            />
            <input
              type="search"
              name="q"
              aria-label="Anforderungen durchsuchen"
              className="input pl-9"
              placeholder="Titel, Mandant, DATEV- oder Addison-Nr.…"
              defaultValue={q ?? ''}
            />
          </div>
          <select name="sort" aria-label="Sortierung" className="input w-44" defaultValue={sort}>
            <option value="created">Sortierung: Angelegt</option>
            <option value="due">Sortierung: Fällig</option>
            <option value="client">Sortierung: Mandant</option>
            <option value="datev">Sortierung: DATEV-Nr.</option>
            <option value="addison">Sortierung: Addison-Nr.</option>
          </select>
          <select
            name="dir"
            aria-label="Sortierreihenfolge"
            className="input w-32"
            defaultValue={dir}
          >
            <option value="desc">Absteigend</option>
            <option value="asc">Aufsteigend</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-secondary">
            <input
              type="checkbox"
              name="mine"
              value="1"
              defaultChecked={mine}
              className="rounded border-strong text-brand-600"
            />
            Nur meine Mandanten
          </label>
          <div className="flex flex-wrap gap-2">
            {(q || sort !== 'created' || dir !== 'desc' || mine) && (
              <Link
                href={filterStatus ? `/staff/requests?status=${filterStatus}` : '/staff/requests'}
                className="btn-secondary"
              >
                Reset
              </Link>
            )}
            <button type="submit" className="btn-primary">
              Anwenden
            </button>
          </div>
        </div>
      </FilterForm>

      <div className="card overflow-hidden">
        <Fragment key={listenstand}>
          {requests.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <Inbox className="h-12 w-12 text-disabled mx-auto mb-3" />
              <p className="text-sm text-disabled">Keine Anforderungen gefunden.</p>
            </div>
          ) : (
            <div
              className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              role="region"
              aria-label="Anforderungsliste"
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Horizontale Tabellenspalten müssen per Tastatur erreichbar sein.
              tabIndex={0}
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-default">
                    <th className="px-3 py-3 w-8"></th>
                    <th className="th">Mandant</th>
                    <th className="th">DATEV / Addison</th>
                    <th className="th">Titel</th>
                    <th className="th">Status</th>
                    <th className="th">Priorität</th>
                    <th className="th">Antw.</th>
                    <th className="th">Fällig</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {requests.map((r) => {
                    const closable = r.status !== 'CLOSED' && r.status !== 'CANCELLED';
                    return (
                      <tr key={r.id} className="hover:bg-gray-50">
                        <td className="px-3 py-3">
                          {closable && (
                            <input
                              type="checkbox"
                              data-bulk-id={r.id}
                              className="rounded border-strong text-brand-600 focus:ring-focus"
                              aria-label="Auswählen"
                            />
                          )}
                        </td>
                        <td className="px-6 py-3">
                          <Link
                            href={`/staff/clients/${r.client.id}`}
                            className="text-secondary hover:underline"
                          >
                            {r.client.name}
                          </Link>
                        </td>
                        <td className="px-6 py-3 text-xs font-mono text-muted">
                          {r.client.datevNo ?? '—'}
                          {r.client.addisonNo ? ` / ${r.client.addisonNo}` : ''}
                        </td>
                        <td className="px-6 py-3 font-medium text-primary">
                          <Link href={`/staff/requests/${r.id}`} className="hover:underline">
                            {r.title}
                          </Link>
                        </td>
                        <td className="px-6 py-3">
                          {r.status === 'OPEN' && (
                            <span className="badge-yellow">{REQUEST_STATUS_LABELS[r.status]}</span>
                          )}
                          {r.status === 'IN_PROGRESS' && (
                            <span className="badge-yellow">{REQUEST_STATUS_LABELS[r.status]}</span>
                          )}
                          {r.status === 'RESPONDED' && (
                            <span className="badge-green">{REQUEST_STATUS_LABELS[r.status]}</span>
                          )}
                          {r.status === 'CLOSED' && (
                            <span className="badge-gray">{REQUEST_STATUS_LABELS[r.status]}</span>
                          )}
                          {r.status === 'CANCELLED' && (
                            <span className="badge-gray">{REQUEST_STATUS_LABELS[r.status]}</span>
                          )}
                        </td>
                        <td className="px-6 py-3">
                          {r.priority === 'URGENT' && (
                            <span className="badge-red">{PRIORITY_LABELS[r.priority]}</span>
                          )}
                          {r.priority === 'HIGH' && (
                            <span className="badge-yellow">{PRIORITY_LABELS[r.priority]}</span>
                          )}
                          {r.priority === 'NORMAL' && (
                            <span className="text-secondary">{PRIORITY_LABELS[r.priority]}</span>
                          )}
                          {r.priority === 'LOW' && (
                            <span className="text-disabled">{PRIORITY_LABELS[r.priority]}</span>
                          )}
                        </td>
                        <td className="px-6 py-3 text-secondary">{responseCount(r.id)}</td>
                        <td className="px-6 py-3 text-secondary">
                          {r.dueAt ? fmtDateShort(r.dueAt) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {/* Auch ohne Zeilen: Die Leiste nennt, was sich nicht schließen ließ. */}
          <BulkToolbar
            closableIds={requests
              .filter((r) => r.status !== 'CLOSED' && r.status !== 'CANCELLED')
              .map((r) => r.id)}
          />
        </Fragment>
        {/* Außerhalb des Schlüssels: Beim Blättern bleibt der Tastaturfokus hier. */}
        {requests.length > 0 && (
          <OffsetPagination
            basePath="/staff/requests"
            baseQs={baseQs}
            page={page}
            pageSize={PAGE_SIZE}
            totalCount={totalCount}
          />
        )}
      </div>
    </div>
  );
}
