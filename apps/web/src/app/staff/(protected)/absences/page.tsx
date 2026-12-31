import Link from 'next/link';
import { Plane, CalendarOff, Check, X, Inbox, UserCheck } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';
import type { Prisma } from '@prisma/client';
import { withTenantContext } from '@taxtronik/db';
import { VacationForm } from './vacation-form';
import { AbsenceForm } from './absence-form';
import {
  decideVacationAction,
  cancelVacationAction,
  endAbsenceAction,
  deleteAbsenceAction,
} from './actions';
import { loadAbsenceCoverage, type CoverageRequest } from '@/server/absences/coverage';
import { ActionForm } from '@/components/action-form';
import { ListPageNav } from '@/components/offset-pagination';
import { ProvidedFieldError } from '@/components/form-errors';
import { fmtDateShort } from '@/lib/fmt';
import { loadOpenFirstPage, type ListParam } from '@/lib/list-page';
import { VACATION_DECISION_NOTE_LIMIT } from '@/lib/text-limits';

const statusLabels: Record<string, string> = {
  PENDING: 'Ausstehend',
  APPROVED: 'Genehmigt',
  REJECTED: 'Abgelehnt',
  CANCELLED: 'Zurückgezogen',
};

const kindLabels: Record<string, string> = {
  SICKNESS: 'Krankheit',
  OTHER: 'Sonstige',
};

const OWN_PAGE_SIZE = 25;

/** Offene Anforderungen je abwesender Person, die ohne Aufklappen stehen. */
const COVERAGE_PREVIEW = 8;

function CoverageRequestList({ requests }: { requests: CoverageRequest[] }) {
  return (
    <ul className="space-y-1">
      {requests.map((r) => (
        <li key={r.id} className="text-sm flex items-center justify-between gap-3">
          <Link
            href={`/staff/requests/${r.id}`}
            className="text-secondary hover:text-primary hover:underline truncate"
          >
            {r.title} <span className="text-muted">· {r.clientName}</span>
          </Link>
          {r.dueAt && (
            <span className="text-xs text-muted shrink-0">fällig {fmtDateShort(r.dueAt)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function AbsencesPage({
  searchParams,
}: {
  searchParams: Promise<{ antraege?: ListParam; meldungen?: ListParam }>;
}) {
  const session = await requireStaffPage();

  const { antraege, meldungen } = await searchParams;
  const { tenantId, staffId } = session.user;
  // iter87: Entscheiden + Meldungen einsehen via Einzelrecht (Admin/Partner implizit).
  const canDecide = hasStaffPermission(session, 'ABSENCE_DECIDE');

  const today = new Date();
  const recentWindow = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

  const { myVacations, allPendingVacations, myAbsences, teamAbsences, staff, coverage } =
    await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      async (tx) => {
        const [myVacations, allPendingVacations, myAbsences, teamAbsences, staff] =
          await Promise.all([
            loadOpenFirstPage(
              antraege,
              OWN_PAGE_SIZE,
              {
                open: { staffId, status: 'PENDING' },
                rest: { staffId, status: { not: 'PENDING' } },
              } satisfies Record<string, Prisma.VacationRequestWhereInput>,
              {
                count: (where) => tx.vacationRequest.count({ where }),
                load: (where, range) =>
                  tx.vacationRequest.findMany({
                    ...range,
                    where,
                    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
                  }),
              },
            ),
            canDecide
              ? tx.vacationRequest.findMany({
                  where: { status: 'PENDING' },
                  orderBy: { startDate: 'asc' },
                  include: { staff: { select: { fullName: true } } },
                })
              : Promise.resolve([]),
            loadOpenFirstPage(
              meldungen,
              OWN_PAGE_SIZE,
              {
                open: { staffId, endDate: null },
                rest: { staffId, endDate: { not: null } },
              } satisfies Record<string, Prisma.AbsenceWhereInput>,
              {
                count: (where) => tx.absence.count({ where }),
                load: (where, range) =>
                  tx.absence.findMany({
                    ...range,
                    where,
                    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
                  }),
              },
            ),
            // Grund/Art sind vertraulich: Team-Meldungen sieht NUR, wer
            // entscheiden darf — alle anderen sehen im Kalender nur „abw.".
            canDecide
              ? tx.absence.findMany({
                  where: {
                    staffId: { not: staffId },
                    // Offene Meldungen Ausgeschiedener kann niemand mehr beenden.
                    OR: [
                      { endDate: null, staff: { active: true } },
                      { endDate: { gte: recentWindow } },
                    ],
                  },
                  orderBy: { startDate: 'desc' },
                  include: { staff: { select: { fullName: true } } },
                })
              : Promise.resolve([]),
            // Nur für „entschieden von“: auch deaktivierte Personen beim Namen nennen.
            tx.staffUser.findMany({ select: { id: true, fullName: true } }),
          ]);
        const coverage = await loadAbsenceCoverage(tx, session);
        return { myVacations, allPendingVacations, myAbsences, teamAbsences, staff, coverage };
      },
      { isolationLevel: 'RepeatableRead' },
    );

  const staffById = new Map(staff.map((s) => [s.id, s.fullName]));

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-6 flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">Abwesenheiten</h1>
          <p className="text-muted text-sm">
            Urlaub beantragen oder Abwesenheit melden (Krankheit, Fortbildung …).
          </p>
        </div>
        <a href="/staff/absences/calendar" className="btn-secondary text-xs">
          Wandkalender
        </a>
      </div>

      {/* Vertretung: heute abwesende Kolleg:innen + deren offene Vorgänge */}
      {coverage.length > 0 && (
        <div className="card overflow-hidden mb-6">
          <div className="px-6 py-4 border-b border-default">
            <h2 className="flex items-center gap-2 text-sm font-medium text-primary">
              <UserCheck className="h-4 w-4 text-brand-600" />
              Vertretung — heute abwesend
            </h2>
            <p className="mt-1 text-xs text-muted">
              Gezählt werden offene Anforderungen bei Mandanten, auf die Sie Zugriff haben.
            </p>
          </div>
          <ul className="divide-y divide-border-subtle">
            {coverage.map((c) => (
              <li key={c.staffId} className="px-6 py-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <p className="font-medium text-primary">
                    {c.fullName}
                    <span className="ml-2 text-xs font-normal text-muted">
                      {c.kind === 'vacation' ? 'Urlaub' : 'abw.'}
                      {c.until ? ` bis ${fmtDateShort(c.until)}` : ''}
                    </span>
                  </p>
                  <span className="inline-flex items-center gap-1 text-xs text-muted">
                    <Inbox className="h-3.5 w-3.5" />
                    {c.requests.length} offen
                  </span>
                </div>
                {c.requests.length === 0 ? (
                  <p className="text-xs text-disabled">
                    Keine offenen Anforderungen bei Mandanten, auf die Sie Zugriff haben.
                  </p>
                ) : (
                  <>
                    <CoverageRequestList requests={c.requests.slice(0, COVERAGE_PREVIEW)} />
                    {c.requests.length > COVERAGE_PREVIEW && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-muted">
                          {c.requests.length - COVERAGE_PREVIEW} weitere
                        </summary>
                        <CoverageRequestList requests={c.requests.slice(COVERAGE_PREVIEW)} />
                      </details>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Urlaub */}
        <div className="card p-6 h-fit">
          <h2 className="text-sm font-medium text-primary mb-3 flex items-center gap-2">
            <Plane className="h-4 w-4 text-brand-600" />
            Urlaub beantragen
          </h2>
          <VacationForm />
        </div>

        {/* Abwesenheitsmeldung (krank/sonstige) */}
        <div className="card p-6 h-fit">
          <h2 className="text-sm font-medium text-primary mb-3 flex items-center gap-2">
            <CalendarOff className="h-4 w-4 text-red-600" />
            Abwesenheit melden
          </h2>
          <AbsenceForm />
        </div>
      </div>

      {/* Entscheidungsträger: ausstehende Anträge */}
      {canDecide && allPendingVacations.length > 0 && (
        <div className="card overflow-hidden mb-6 border-yellow-200">
          <div className="px-6 py-4 border-b border-default bg-yellow-50">
            <h2 className="text-sm font-medium text-yellow-900">
              {allPendingVacations.length} Urlaubsanträge zur Entscheidung
            </h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {allPendingVacations.map((v) => (
              <li key={v.id} className="px-6 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-primary">{v.staff.fullName}</p>
                    <p className="text-xs text-muted">
                      {fmtDateShort(v.startDate)}
                      {' – '}
                      {fmtDateShort(v.endDate)}
                      {' · '}
                      {v.workdays} Werktage
                    </p>
                    {v.reason && <p className="text-sm text-secondary mt-1">{v.reason}</p>}
                  </div>
                  <ActionForm action={decideVacationAction} errorDisplay="inline">
                    <input type="hidden" name="requestId" value={v.id} />
                    <input type="hidden" name="approve" value="1" />
                    <button type="submit" className="btn-primary text-xs py-1.5">
                      <Check className="h-3.5 w-3.5" />
                      Genehmigen
                    </button>
                  </ActionForm>
                </div>
                <ActionForm action={decideVacationAction} errorDisplay="inline" className="mt-3">
                  <input type="hidden" name="requestId" value={v.id} />
                  <label className="label" htmlFor={`vacation-note-${v.id}`}>
                    Begründung (optional)
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                    <textarea
                      id={`vacation-note-${v.id}`}
                      name="note"
                      rows={2}
                      maxLength={VACATION_DECISION_NOTE_LIMIT}
                      className="input sm:flex-1"
                    />
                    <button
                      type="submit"
                      className="btn-secondary self-start text-xs py-1.5 text-red-700 border-red-300 hover:bg-red-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Ablehnen
                    </button>
                  </div>
                  <ProvidedFieldError name="note" />
                </ActionForm>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Eigene Urlaubsanträge */}
      <div className="card overflow-hidden mb-6">
        <div className="px-6 py-4 border-b border-default">
          <h2 className="text-sm font-medium text-primary">Meine Urlaubsanträge</h2>
        </div>
        {myVacations.rows.length === 0 ? (
          <p className="px-6 py-10 text-sm text-disabled text-center">Noch keine Anträge.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {myVacations.rows.map((v) => (
              <li key={v.id} className="px-6 py-3 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-medium text-primary">
                      {fmtDateShort(v.startDate)}
                      {' – '}
                      {fmtDateShort(v.endDate)}
                    </span>
                    {v.status === 'PENDING' && (
                      <span className="badge-yellow">{statusLabels[v.status]}</span>
                    )}
                    {v.status === 'APPROVED' && (
                      <span className="badge-green">{statusLabels[v.status]}</span>
                    )}
                    {v.status === 'REJECTED' && (
                      <span className="badge-red">{statusLabels[v.status]}</span>
                    )}
                    {v.status === 'CANCELLED' && (
                      <span className="badge-gray">{statusLabels[v.status]}</span>
                    )}
                  </div>
                  <p className="text-xs text-muted">
                    {v.workdays} Werktage
                    {v.decidedBy && staffById.get(v.decidedBy)
                      ? ` · entschieden von ${staffById.get(v.decidedBy)}`
                      : ''}
                  </p>
                  {v.decisionNote && (
                    <p className="mt-1 whitespace-pre-line text-sm text-secondary">
                      Begründung: {v.decisionNote}
                    </p>
                  )}
                </div>
                {v.status === 'PENDING' && (
                  <ActionForm action={cancelVacationAction} errorDisplay="inline">
                    <input type="hidden" name="requestId" value={v.id} />
                    <button type="submit" className="btn-secondary text-xs py-1">
                      Zurückziehen
                    </button>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
        <ListPageNav
          list={myVacations}
          basePath="/staff/absences"
          query={{ meldungen }}
          pageParam="antraege"
          label="Seiten der eigenen Urlaubsanträge"
        />
      </div>

      {/* Eigene Abwesenheitsmeldungen */}
      <div className="card overflow-hidden mb-6">
        <div className="px-6 py-4 border-b border-default">
          <h2 className="text-sm font-medium text-primary">Meine Abwesenheitsmeldungen</h2>
        </div>
        {myAbsences.rows.length === 0 ? (
          <p className="px-6 py-10 text-sm text-disabled text-center">Keine Einträge.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {myAbsences.rows.map((s) => (
              <li key={s.id} className="px-6 py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-primary">
                    {fmtDateShort(s.startDate)}
                    {s.endDate ? ` – ${fmtDateShort(s.endDate)}` : ' (offen)'}
                    <span className="ml-2 text-xs text-muted">{kindLabels[s.kind] ?? s.kind}</span>
                  </p>
                  {s.notes && <p className="text-xs text-muted mt-1">{s.notes}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!s.endDate && (
                    <ActionForm action={endAbsenceAction} errorDisplay="inline">
                      <input type="hidden" name="id" value={s.id} />
                      <button type="submit" className="text-xs text-brand-700 hover:underline">
                        Beenden
                      </button>
                    </ActionForm>
                  )}
                  <ActionForm action={deleteAbsenceAction} errorDisplay="inline">
                    <input type="hidden" name="id" value={s.id} />
                    <button type="submit" className="text-xs text-red-700 hover:underline">
                      Löschen
                    </button>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
        <ListPageNav
          list={myAbsences}
          basePath="/staff/absences"
          query={{ antraege }}
          pageParam="meldungen"
          label="Seiten der eigenen Abwesenheiten"
        />
      </div>

      {/* Entscheidungsträger: Meldungen des Teams (Art + Grund sichtbar) */}
      {canDecide && teamAbsences.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-6 py-4 border-b border-default">
            <h2 className="text-sm font-medium text-primary">Meldungen im Team (letzte 30 Tage)</h2>
            <p className="text-xs text-muted mt-0.5">
              Nur für Entscheidungsträger sichtbar — der Kalender zeigt allen anderen nur „abw.".
            </p>
          </div>
          <ul className="divide-y divide-border-subtle">
            {teamAbsences.map((s) => (
              <li key={s.id} className="px-6 py-3">
                <p className="text-sm text-primary">
                  <span className="font-medium">{s.staff.fullName}</span>
                  {' · '}
                  {fmtDateShort(s.startDate)}
                  {s.endDate ? ` – ${fmtDateShort(s.endDate)}` : ' (offen)'}
                  <span className="ml-2 text-xs text-muted">{kindLabels[s.kind] ?? s.kind}</span>
                </p>
                {s.notes && <p className="text-xs text-muted mt-1">{s.notes}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
