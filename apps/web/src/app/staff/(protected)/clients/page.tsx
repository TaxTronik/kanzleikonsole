import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';
import { randomUUID } from 'node:crypto';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { withTenantContext } from '@taxtronik/db';

import Link from 'next/link';
import { Plus, User, FileDown, Search, Wand2 } from 'lucide-react';
import { OffsetPagination } from '@/components/offset-pagination';
import { clampListPage, parseListPage, firstListParam } from '@/lib/list-page';
import { computeOnboardingStatus, type OnboardingStatus } from '@/server/onboarding/status';
import { RecentClients } from '@/components/recent-clients';
import { SavedViews } from '@/components/saved-views';
import { QuickRequestDialog } from '@/components/quick-request-dialog';
import { FilterForm } from '@/components/filter-form';
import { countsBy, idsOf } from '@/server/db/counts-by';
import { createQuickRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { readRequestCreationOptionsTx } from '@/server/request-creation-options';
import {
  CLIENT_KIND_LABELS,
  CLIENT_KIND_OPTIONS,
  clientOrderBy,
  clientListWhere,
  parseClientListFilters,
  type ClientListSearchParams,
} from './list-query';

const PAGE_SIZE = 50;

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<ClientListSearchParams>;
}) {
  const session = await requireStaffPage();
  const darfAnlegen = hasStaffPermission(session, 'CLIENT_CREATE');

  const params = await searchParams;
  const sp = parseClientListFilters(params);
  const { tenantId, staffId } = session.user;
  const { sort, dir, kind, mine } = sp;
  const requestedPage = parseListPage(params.page);

  const { clients, counts, totalCount, page, requestCreationOptions } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Zugriffsmodell (vertraulich-Flag / RESTRICTED): gesperrte Mandanten
      // erscheinen gar nicht erst in der Liste (konsistent zu Suche/Export).
      // AND statt Spread: Filter und Regel können beide ein OR enthalten.
      const visible = clientListWhere(sp, staffId, await accessibleClientsWhereFor(tx, session));
      const totalCount = await tx.client.count({ where: visible });
      const page = clampListPage(requestedPage, totalCount, PAGE_SIZE);
      const clients = await tx.client.findMany({
        where: visible,
        orderBy: clientOrderBy(sort, dir),
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          name: true,
          kind: true,
          datevNo: true,
          addisonNo: true,
          allowActive: true,
          onboardingCompletedAt: true,
          priority: true,
          createdAt: true,
        },
      });
      // Zähler nur für die Zeilen dieser Seite (countsBy).
      const seite = { clientId: { in: idsOf(clients) } };
      const _count = { _all: true } as const;
      const [documents, contacts, gwgChecks, gwgInvites, poas, requests] = await Promise.all([
        // Wie Cockpit und CSV-Export: Papierkorb (soft-gelöscht) zählt nicht mit.
        tx.document.groupBy({ by: ['clientId'], where: { ...seite, deletedAt: null }, _count }),
        tx.clientContact.groupBy({ by: ['clientId'], where: { ...seite, active: true }, _count }),
        tx.gwgCheck.groupBy({ by: ['clientId'], where: seite, _count }),
        tx.gwgOnboardingInvite.groupBy({ by: ['clientId'], where: seite, _count }),
        tx.powerOfAttorney.groupBy({ by: ['clientId'], where: seite, _count }),
        tx.request.groupBy({ by: ['clientId'], where: seite, _count }),
      ]);
      return {
        clients,
        counts: {
          documents: countsBy(documents, 'clientId'),
          contacts: countsBy(contacts, 'clientId'),
          gwgChecks: countsBy(gwgChecks, 'clientId'),
          gwgInvites: countsBy(gwgInvites, 'clientId'),
          poas: countsBy(poas, 'clientId'),
          requests: countsBy(requests, 'clientId'),
        },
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
  if (sp.q) baseQs.set('q', sp.q);
  if (sp.status) baseQs.set('status', sp.status);
  if (sp.onboarding) baseQs.set('onboarding', sp.onboarding);
  if (kind) baseQs.set('kind', kind);
  if (sort !== 'name') baseQs.set('sort', sort);
  if (dir !== 'asc') baseQs.set('dir', dir);
  if (mine) baseQs.set('mine', '1');

  const hasResultFilters = Boolean(sp.q || sp.status || sp.onboarding || kind || mine);
  const hasQueryChanges = hasResultFilters || sort !== 'name' || dir !== 'asc';

  return (
    <div className="p-8">
      {firstListParam(params.denied) === '1' && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          Kein Zugriff auf diesen Mandanten — er ist als vertraulich markiert oder Ihnen nicht
          zugeordnet.
        </div>
      )}
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary">Mandanten</h1>
          <p className="text-muted mt-1">{totalCount.toLocaleString('de-DE')} Treffer</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <QuickRequestDialog
            createAction={createQuickRequestAction}
            requestId={randomUUID()}
            templates={requestTemplates}
            formTemplates={requestFormTemplates}
            templatesLimited={templatesLimited}
            formTemplatesLimited={formTemplatesLimited}
            buttonClassName="btn-secondary"
          />
          <a
            href={`/api/staff/clients/export${baseQs.toString() ? '?' + baseQs.toString() : ''}`}
            className="btn-secondary"
          >
            <FileDown className="h-4 w-4" />
            CSV
          </a>
          {darfAnlegen && (
            <>
              <Link href="/staff/clients/new" className="btn-secondary">
                <Plus className="h-4 w-4" />
                Schnell anlegen
              </Link>
              <Link href="/staff/clients/onboarding/new" className="btn-primary">
                <Plus className="h-4 w-4" />
                Onboarding starten
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="mb-4 space-y-2">
        <SavedViews tenantId={tenantId} staffId={staffId} />
        <RecentClients
          tenantId={tenantId}
          staffId={staffId}
          clients={clients.map(({ id, name }) => ({ id, name }))}
        />
      </div>

      {/* Filter */}
      <FilterForm
        werte={{ q: sp.q, status: sp.status, kind, onboarding: sp.onboarding, sort, dir, mine }}
        action="/staff/clients"
        className="card p-4 mb-4 space-y-3"
      >
        <div className="flex gap-3 items-end flex-wrap">
          <div className="flex-1 min-w-[240px] relative">
            <Search
              aria-hidden="true"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-disabled"
            />
            <input
              type="search"
              name="q"
              aria-label="Mandanten durchsuchen"
              className="input pl-9"
              placeholder="Name, DATEV-, Addison-Nr. oder USt-ID…"
              defaultValue={sp.q ?? ''}
            />
          </div>
          <select
            name="status"
            aria-label="Status filtern"
            className="input w-44"
            defaultValue={sp.status ?? ''}
          >
            <option value="">Alle Status</option>
            <option value="active">Nur aktive</option>
            <option value="pending">Nur GwG-ausstehend</option>
          </select>
          <select
            name="kind"
            aria-label="Mandantentyp"
            className="input w-52"
            defaultValue={kind ?? ''}
          >
            <option value="">Mandantentyp: alle</option>
            {CLIENT_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            name="onboarding"
            aria-label="Onboarding-Status filtern"
            className="input w-52"
            defaultValue={sp.onboarding ?? ''}
          >
            <option value="">Onboarding: alle</option>
            <option value="open">Onboarding: offen</option>
            <option value="in_progress">Onboarding: läuft</option>
            <option value="complete">Onboarding: abgeschlossen</option>
          </select>
          <select name="sort" aria-label="Sortierung" className="input w-44" defaultValue={sort}>
            <option value="name">Sortierung: Name</option>
            <option value="kind">Sortierung: Typ</option>
            <option value="datev">Sortierung: DATEV-Nr.</option>
            <option value="addison">Sortierung: Addison-Nr.</option>
            <option value="created">Sortierung: Angelegt</option>
          </select>
          <select
            name="dir"
            aria-label="Sortierreihenfolge"
            className="input w-32"
            defaultValue={dir}
          >
            <option value="asc">Aufsteigend</option>
            <option value="desc">Absteigend</option>
          </select>
        </div>
        <div className="flex items-center justify-between gap-3">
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
          <div className="flex gap-2">
            {hasQueryChanges && (
              <Link href="/staff/clients" className="btn-secondary">
                Reset
              </Link>
            )}
            <button type="submit" className="btn-primary">
              Anwenden
            </button>
          </div>
        </div>
      </FilterForm>

      {clients.length === 0 ? (
        <div className="card p-12 text-center">
          <User className="h-12 w-12 text-disabled mx-auto mb-4" />
          <h3 className="text-sm font-medium text-primary mb-1">
            {hasResultFilters ? 'Keine Treffer' : 'Noch keine Mandanten'}
          </h3>
          <p className="text-sm text-muted mb-4">
            {hasResultFilters
              ? 'Filter anpassen oder zurücksetzen.'
              : 'Lege den ersten Mandanten an, um zu beginnen.'}
          </p>
          {!hasResultFilters && darfAnlegen && (
            <Link href="/staff/clients/onboarding/new" className="btn-primary">
              Onboarding starten
            </Link>
          )}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th className="th">Name</th>
                <th className="th">Typ</th>
                <th className="th">DATEV-Nr.</th>
                <th className="th">Addison-Nr.</th>
                <th className="th">Status</th>
                <th className="th">Onboarding</th>
                <th className="th">Dokumente</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {clients.map((client) => (
                <tr key={client.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-3">
                    <Link
                      href={`/staff/clients/${client.id}`}
                      className="font-medium text-primary hover:text-brand-600 inline-flex items-center gap-2"
                    >
                      {client.priority && (
                        <span
                          className={
                            client.priority === 'A'
                              ? 'inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                              : client.priority === 'B'
                                ? 'inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                : 'inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold bg-gray-100 text-secondary'
                          }
                          title={`Priorität ${client.priority}`}
                        >
                          {client.priority}
                        </span>
                      )}
                      {client.name}
                    </Link>
                  </td>
                  <td className="px-6 py-3 text-secondary">
                    {CLIENT_KIND_LABELS[client.kind] ?? client.kind}
                  </td>
                  <td className="px-6 py-3 text-secondary font-mono text-xs">
                    {client.datevNo ?? '—'}
                  </td>
                  <td className="px-6 py-3 text-secondary font-mono text-xs">
                    {client.addisonNo ?? '—'}
                  </td>
                  <td className="px-6 py-3">
                    {client.allowActive ? (
                      <span className="badge-green">Aktiv</span>
                    ) : (
                      <span className="badge-yellow">GwG ausstehend</span>
                    )}
                  </td>
                  <td className="px-6 py-3">
                    {(() => {
                      const ob: OnboardingStatus = computeOnboardingStatus({
                        allowActive: client.allowActive,
                        onboardingCompletedAt: client.onboardingCompletedAt,
                        contactsActive: counts.contacts(client.id),
                        gwgChecks: counts.gwgChecks(client.id),
                        gwgInvites: counts.gwgInvites(client.id),
                        poas: counts.poas(client.id),
                        requests: counts.requests(client.id),
                      });
                      if (ob === 'COMPLETE') {
                        return <span className="badge-green">Abgeschlossen</span>;
                      }
                      if (ob === 'IN_PROGRESS') {
                        return (
                          <Link
                            href={`/staff/clients/onboarding/${client.id}`}
                            className="badge-yellow inline-flex items-center gap-1 hover:underline"
                            title="Onboarding fortsetzen"
                          >
                            <Wand2 className="h-3 w-3" /> Läuft
                          </Link>
                        );
                      }
                      return (
                        <Link
                          href={`/staff/clients/onboarding/${client.id}`}
                          className="badge-red inline-flex items-center gap-1 hover:underline"
                          title="Onboarding starten"
                        >
                          <Wand2 className="h-3 w-3" /> Offen
                        </Link>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-3 text-secondary">{counts.documents(client.id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <OffsetPagination
            basePath="/staff/clients"
            baseQs={baseQs}
            page={page}
            pageSize={PAGE_SIZE}
            totalCount={totalCount}
          />
        </div>
      )}
    </div>
  );
}
