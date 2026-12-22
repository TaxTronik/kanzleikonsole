import Link from 'next/link';
import { FileDown, Search } from 'lucide-react';
import { withTenantContext } from '@taxtronik/db';
import { requireStaffPage } from '@/server/auth/staff-page';
import { loadClientPickerOptionTx } from '@/server/clients/picker';
import { ClientCombobox } from '@/components/ui/client-combobox';
import { FilterForm } from '@/components/filter-form';
import { listPageCount, parseListPage } from '@/lib/list-page';
import {
  controlFilters,
  CONTROL_STATES,
  CONTROL_STATE_LABELS,
} from '@/server/gwg/control-list-model';
import {
  CONTROL_GROUPS_PER_PAGE,
  GwgControlListTooLargeError,
  loadGwgControlPageTx,
} from '@/server/gwg/control-list';
import { PersonLinkForm } from './person-link-form';

export default async function GwgControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireStaffPage();
  const params = await searchParams;
  const filters = controlFilters(params);
  const data = await withTenantContext(
    { tenantId: session.user.tenantId, actorId: session.user.staffId, actorType: 'STAFF' },
    async (tx) => {
      // Filterauswahl per Serversuche (gleiche Sichtbarkeit, nicht anonymisiert);
      // hier nur der Name des aktiven Filters statt bis zu 10.000 Optionen.
      const filterClient = await loadClientPickerOptionTx(tx, session, filters.clientId, [
        'notAnonymized',
      ]);
      try {
        return {
          filterClient,
          list: await loadGwgControlPageTx(tx, session, filters, parseListPage(params.page)),
          error: null,
        };
      } catch (error) {
        if (!(error instanceof GwgControlListTooLargeError)) throw error;
        return { filterClient, list: null, error: error.message };
      }
    },
    { isolationLevel: 'RepeatableRead' },
  );
  const query = new URLSearchParams({
    q: filters.query,
    state: filters.state,
    clientId: filters.clientId,
  });
  const groupCount = data.list?.groupCount ?? 0;
  const pages = listPageCount(groupCount, CONTROL_GROUPS_PER_PAGE);
  const currentPage = data.list?.page ?? 1;
  const visible = [...(data.list?.groups ?? [])];
  const pageUrl = (next: number) => `/staff/gwg?${query.toString()}&page=${next}`;
  return (
    <div className="space-y-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">GwG-Kontrollliste</h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted">
            Aktueller, nicht vernichteter Prüfstand der für Sie sichtbaren Mandanten. Diese
            Arbeitsübersicht ist keine vollständige GwG-Akte.
          </p>
        </div>
        {data.list && (
          <a className="btn-secondary shrink-0" href={`/api/staff/gwg/export?${query.toString()}`}>
            <FileDown className="h-4 w-4" aria-hidden="true" />
            Excel exportieren
          </a>
        )}
      </div>
      <FilterForm
        werte={{ filters, mandant: data.filterClient }}
        className="card grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="min-w-0">
          <label className="label" htmlFor="gwg-search">
            Person / Mandant / DATEV-Nr.
          </label>
          <input
            id="gwg-search"
            className="input"
            name="q"
            defaultValue={filters.query}
            maxLength={150}
          />
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor="gwg-state">
            Kontrollstatus
          </label>
          <select id="gwg-state" className="input" name="state" defaultValue={filters.state}>
            {CONTROL_STATES.map((state) => (
              <option key={state} value={state}>
                {state === 'ALL'
                  ? 'Alle'
                  : state === 'OPEN'
                    ? 'Alle offenen Punkte'
                    : CONTROL_STATE_LABELS[state]}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor="gwg-client">
            Mandant
          </label>
          <ClientCombobox
            id="gwg-client"
            name="clientId"
            filters={['notAnonymized']}
            defaultValue={data.filterClient}
            placeholder="Alle sichtbaren Mandanten"
          />
        </div>
        <div className="flex items-end">
          <button className="btn-primary">
            <Search className="h-4 w-4" aria-hidden="true" />
            Filtern
          </button>
        </div>
      </FilterForm>
      {data.error && (
        <p role="alert" className="alert-error-sm">
          {data.error}
        </p>
      )}
      {data.list && (
        <>
          <p className="text-sm text-muted">
            {groupCount} sichtbare Personengruppen · {data.list.rowCount} Detailzeilen. Beide
            Excel-Blätter verwenden dieselbe Personengruppennummer.
          </p>
          <PersonLinkForm people={data.list.people} links={data.list.links} />
          {!visible.length && (
            <div className="card px-6 py-12 text-center">
              <p className="font-medium text-primary">Keine passenden Einträge</p>
              <p className="mt-2 text-sm text-muted">
                Für die ausgewählten Filter sind keine Einträge sichtbar.
              </p>
            </div>
          )}
          {visible.map(([id, rows]) => (
            <details key={id} className="card overflow-hidden" open={visible.length <= 3}>
              <summary className="cursor-pointer px-5 py-4 font-medium text-primary">
                {id} · {[...new Set(rows.map((row) => row.personName))].join(' / ')}{' '}
                <span className="text-sm font-normal text-muted">
                  · {new Set(rows.map((row) => row.clientId)).size} sichtbare Mandanten
                </span>
              </summary>
              <div className="overflow-x-auto">
                <table className="min-w-[48rem] w-full text-left text-sm">
                  <thead>
                    <tr className="border-y border-default bg-surface-raised">
                      {[
                        'Mandant / Rolle',
                        'Ausweis',
                        'Kontrollstatus',
                        'Ausweisprüfung',
                        'GwG-Freigabe',
                      ].map((title) => (
                        <th className="th px-4" scope="col" key={title}>
                          {title}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr
                        key={row.rowId}
                        className="border-b border-subtle align-top last:border-0"
                      >
                        <td className="px-4 py-3">
                          <Link
                            className="font-medium text-brand-700 underline underline-offset-2"
                            href={`/staff/clients/${row.clientId}/gwg`}
                          >
                            {row.clientName}
                          </Link>
                          <p className="text-xs text-muted">
                            {row.roles.join(', ') || 'Keine Person erfasst'}
                          </p>
                          <p className="text-xs text-muted">
                            {row.personName}
                            {row.datevNo ? ` · DATEV ${row.datevNo}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p>{row.documentType || 'Kein Ausweis'}</p>
                          <p className="font-mono">{row.number || 'Nummer fehlt'}</p>
                          <p className="text-xs text-muted">
                            {row.expiryDate ? `Gültig bis ${row.expiryDate}` : 'Gültigkeit fehlt'}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {row.missingPerson
                            ? 'Keine Person erfasst'
                            : CONTROL_STATE_LABELS[row.state]}
                          <p className="text-xs text-muted">Prüfstatus: {row.checkStatus}</p>
                        </td>
                        <td className="px-4 py-3">
                          {row.identityReviewedBy || 'Nicht geprüft'}
                          <p className="text-xs text-muted">{row.identityReviewedAt}</p>
                        </td>
                        <td className="px-4 py-3">
                          {row.approvedBy || 'Nicht freigegeben'}
                          <p className="text-xs text-muted">{row.approvedAt}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
          {pages > 1 && (
            <nav
              aria-label="Kontrollliste Seiten"
              className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted"
            >
              {currentPage > 1 ? (
                <Link className="btn-secondary" href={pageUrl(currentPage - 1)}>
                  Zurück
                </Link>
              ) : (
                <span />
              )}
              <span>
                Seite {currentPage} von {pages}
              </span>
              {currentPage < pages ? (
                <Link className="btn-secondary" href={pageUrl(currentPage + 1)}>
                  Weiter
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
