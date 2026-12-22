import Link from 'next/link';
import { ArrowLeft, Plus, FileSearch, Sparkles, EyeOff } from 'lucide-react';
import { withTenantContext } from '@taxtronik/db';
import { guardSubsumtionPage } from './_guard';
import { listAnalyses } from '@/server/risk';
import { readableMarkingWhere } from '@/server/risk/rights';
import { fmtDateTimeShort } from '@/lib/fmt';
import { greiftVertraulichkeit, VERTRAULICHER_TITEL } from '@/lib/subsumtion-redaction';

export default async function SubsumtionListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, staffId, engineConfigured, canWrite } = await guardSubsumtionPage(id, undefined, {
    staffOptions: false,
  });
  const alle = await listAnalyses(ctx, id);

  // Vertrauliche Analysen erscheinen nur fuer Beteiligte: volle Stufe oder in
  // DIESER Analyse zugewiesen. Der Titel ist selbst Inhalt — „Selbstanzeige
  // GF" in der Liste wuerde die Vertraulichkeit unterlaufen, bevor die
  // Detailseite ueberhaupt kuerzen kann. Zugewiesene brauchen den Eintrag als
  // Einstieg (neben dem Deeplink aus der Benachrichtigung), aber nicht den Titel.
  const vertrauliche = alle.filter((a) => a.vertraulich).map((a) => a.id);
  const beteiligt =
    canWrite || vertrauliche.length === 0
      ? new Set<string>(vertrauliche)
      : new Set(
          (
            await withTenantContext(ctx, (tx) =>
              tx.riskMarking.findMany({
                where: { analysisId: { in: vertrauliche }, ...readableMarkingWhere(staffId) },
                select: { analysisId: true },
              }),
            )
          ).map((m) => m.analysisId),
        );
  const analyses = alle.filter((a) => !a.vertraulich || beteiligt.has(a.id));

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-6 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Link
          href={`/staff/clients/${id}`}
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-primary flex items-center gap-2">
            <FileSearch className="h-6 w-6 text-disabled" />
            Subsumtion / TCMS
          </h1>
          <p className="text-muted text-sm mt-1">
            Sachverhalte analysieren, Risiken markieren und bewerten, Recherche delegieren.
          </p>
        </div>
        <Link
          href={`/staff/clients/${id}/subsumtion/new`}
          className="btn-primary col-span-full justify-self-start text-sm lg:col-span-1"
        >
          <Plus className="h-4 w-4" />
          Neue Subsumtion
        </Link>
      </div>

      {!engineConfigured && (
        <div className="alert-error-sm mb-4">
          Die Risk-Engine ist nicht konfiguriert. Sachverhalte lassen sich erfassen, aber noch nicht
          analysieren.
        </div>
      )}

      <div className="card overflow-hidden">
        {analyses.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Sparkles className="h-10 w-10 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Noch keine Subsumtion. Lege die erste an.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {analyses.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/staff/clients/${id}/subsumtion/${a.id}`}
                  className="block px-6 py-4 hover:bg-gray-50 dark:hover:bg-gray-900/30"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-primary flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                        {greiftVertraulichkeit({ vertraulich: a.vertraulich, canWrite })
                          ? VERTRAULICHER_TITEL
                          : a.title || 'Subsumtion'}
                        {a.vertraulich && (
                          <span className="badge-gray text-[10px] inline-flex items-center gap-1">
                            <EyeOff className="h-3 w-3" /> vertraulich
                          </span>
                        )}
                        {a.llmEnrichedAt && (
                          <span className="badge-purple text-[10px]">KI-vertieft</span>
                        )}
                      </p>
                      <p className="text-[11px] text-muted">
                        {fmtDateTimeShort(a.createdAt)} · Katalog {a.katalogVersion} · Engine{' '}
                        {a.engineVersion}
                      </p>
                    </div>
                    <span className="badge-gray text-xs shrink-0">
                      {a.markingCount} Markierungen
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
