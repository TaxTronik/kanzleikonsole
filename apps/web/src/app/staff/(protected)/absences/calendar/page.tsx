// =============================================================================
// /staff/absences/calendar — Wandkalender für Urlaub + Krankheit
//
// Pro Mitarbeiter eine Zeile, pro Tag eine Zelle. Genehmigte Urlaubstage und
// Krankheitstage werden farblich markiert. Default 8 Wochen voraus, via
// ?weeks=4|8|12 anpassbar. Kein Vergleich/Quoten/Auswertung — nur
// Sichtbarkeit zur Absprache.
// =============================================================================

import Link from 'next/link';
import { Plane } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { withTenantContext } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import {
  berlinTodayUtcMidnight,
  fmtDateMedium,
  fmtDay,
  fmtMonthShort,
  fmtWeekdayShort,
} from '@/lib/fmt';

function startOfDayUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isWeekend(d: Date): boolean {
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

export default async function AbsencesCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ weeks?: string }>;
}) {
  const session = await requireStaffPage();
  const sp = await searchParams;
  const weeks = Math.min(Math.max(Number(sp.weeks ?? '8'), 2), 26);
  const totalDays = weeks * 7;

  const { tenantId, staffId } = session.user;

  // Start: Montag der aktuellen Woche
  const today = berlinTodayUtcMidnight();
  const dayOfWeek = (today.getUTCDay() + 6) % 7; // 0=Mo
  const start = new Date(today.getTime() - dayOfWeek * 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + (totalDays - 1) * 24 * 60 * 60 * 1000);

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) =>
      Promise.all([
        // Eine Zeile je Person der Kanzlei: nie Prüferkonten (NUR_PERSONAL, F6).
        tx.staffUser.findMany({
          where: { active: true, ...NUR_PERSONAL },
          orderBy: { fullName: 'asc' },
          select: { id: true, fullName: true },
        }),
        tx.vacationRequest.findMany({
          // staff.active konsistent zum Hauptkalender filtern — die Zellen werden
          // ohnehin nur für aktive staffList-Zeilen gerendert, aber der Schutz
          // gehört an die Query (Defense in Depth gegen spätere Render-Änderung).
          where: {
            status: 'APPROVED',
            staff: { active: true },
            startDate: { lte: end },
            endDate: { gte: start },
          },
          select: { staffId: true, startDate: true, endDate: true },
        }),
        tx.absence.findMany({
          where: {
            staff: { active: true },
            startDate: { lte: end },
            OR: [{ endDate: null }, { endDate: { gte: start } }],
          },
          select: { staffId: true, startDate: true, endDate: true },
        }),
      ]),
  );
  const [staffList, vacations, absences] = data;

  // Tag-Index → "U" (Urlaub) oder "A" (abwesend) pro Mitarbeiter. iter87:
  // Krankheit und sonstige Abwesenheit erscheinen einheitlich als „abw." —
  // die Art ist vertraulich (nur Melder + Entscheidungsträger).
  const cellMap = new Map<string, 'U' | 'A' | 'UA'>();
  function setCell(staffId: string, date: Date, kind: 'U' | 'A') {
    const key = `${staffId}:${date.toISOString().slice(0, 10)}`;
    const old = cellMap.get(key);
    if (!old) cellMap.set(key, kind);
    else if (old !== kind) cellMap.set(key, 'UA');
  }
  for (const v of vacations) {
    const s = startOfDayUTC(v.startDate);
    const e = startOfDayUTC(v.endDate);
    for (let d = s; d.getTime() <= e.getTime(); d = new Date(d.getTime() + 86400000)) {
      setCell(v.staffId, d, 'U');
    }
  }
  // Offene Abwesenheiten (kein Enddatum) laufen bis HEUTE, nicht bis zum Ende
  // des angezeigten Fensters — sonst erschiene die Person über alle künftigen
  // Wochen abwesend. Identische Konvention wie im Kanzleikalender.
  for (const a of absences) {
    const s = startOfDayUTC(a.startDate);
    const e = a.endDate ? startOfDayUTC(a.endDate) : today;
    for (let d = s; d.getTime() <= e.getTime(); d = new Date(d.getTime() + 86400000)) {
      setCell(a.staffId, d, 'A');
    }
  }

  const days: Date[] = [];
  for (let i = 0; i < totalDays; i++) {
    days.push(new Date(start.getTime() + i * 86400000));
  }

  // Monatswechsel-Marker für Header
  const monthBoundaries = days.map((d, i) => {
    if (i === 0) return true;
    return d.getUTCMonth() !== days[i - 1]!.getUTCMonth();
  });

  return (
    <div className="min-w-0 max-w-full p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="page-title">
            <Plane className="h-6 w-6 shrink-0 text-brand-600" />
            Abwesenheits-Kalender
          </h1>
          <p className="text-muted text-sm">
            {fmtDateMedium(start)} – {fmtDateMedium(end)} · alle Mitarbeiter
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="toggle-group">
            {[4, 8, 12].map((w) => (
              <Link
                key={w}
                href={`/staff/absences/calendar?weeks=${w}`}
                className={
                  w === weeks
                    ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                    : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
                }
              >
                {w} Wochen
              </Link>
            ))}
          </div>
          <Link href="/staff/absences" className="btn-secondary text-xs">
            Anträge
          </Link>
        </div>
      </div>

      <div
        className="card overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        role="region"
        aria-label="Abwesenheitskalender"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Native horizontale Scrollregion muss per Tastatur erreichbar sein.
        tabIndex={0}
      >
        <table className="text-xs border-separate border-spacing-0">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-surface border-b border-r border-default px-3 py-2 text-left text-xs font-medium text-muted uppercase">
                Mitarbeiter
              </th>
              {days.map((d, i) => (
                <th
                  key={i}
                  className={
                    'border-b border-default w-7 min-w-[28px] text-center font-normal ' +
                    (monthBoundaries[i] ? 'border-l-2 border-l-gray-300' : '')
                  }
                >
                  <div className="text-[10px] text-disabled leading-none pt-1">
                    {monthBoundaries[i] ? fmtMonthShort(d) : ''}
                  </div>
                  <div className="text-[10px] text-muted leading-none">
                    {fmtWeekdayShort(d).slice(0, 2)}
                  </div>
                  <div className={isWeekend(d) ? 'text-disabled' : 'text-secondary'}>
                    {fmtDay(d)}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {staffList.map((s) => (
              <tr key={s.id}>
                <td className="sticky left-0 z-10 bg-surface border-r border-subtle px-3 py-1 text-sm whitespace-nowrap">
                  {s.fullName}
                </td>
                {days.map((d, i) => {
                  const key = `${s.id}:${d.toISOString().slice(0, 10)}`;
                  const cell = cellMap.get(key);
                  const weekend = isWeekend(d);
                  const cls =
                    cell === 'U'
                      ? 'bg-emerald-200'
                      : cell === 'A'
                        ? 'bg-red-200'
                        : cell === 'UA'
                          ? 'bg-amber-300'
                          : weekend
                            ? 'bg-gray-50'
                            : '';
                  const title =
                    cell === 'U'
                      ? 'Urlaub'
                      : cell === 'A'
                        ? 'abw.'
                        : cell === 'UA'
                          ? 'Urlaub + abw.'
                          : '';
                  return (
                    <td
                      key={i}
                      className={
                        'border-b border-subtle h-6 text-center ' +
                        cls +
                        (monthBoundaries[i] ? ' border-l-2 border-l-gray-300' : '')
                      }
                      title={title ? `${s.fullName} · ${fmtDateMedium(d)} · ${title}` : ''}
                    >
                      {cell === 'U' && (
                        <span className="text-[10px] text-emerald-900 font-medium">U</span>
                      )}
                      {cell === 'A' && (
                        <span className="text-[10px] text-red-900 font-medium">A</span>
                      )}
                      {cell === 'UA' && (
                        <span className="text-[10px] text-amber-900 font-medium">UA</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded bg-emerald-200" /> Urlaub (genehmigt)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded bg-red-200" /> abwesend (krank, Fortbildung
          …)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded bg-gray-50 border border-default" />{' '}
          Wochenende
        </span>
      </div>
    </div>
  );
}
