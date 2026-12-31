import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { sourceIsFresh } from '@taxtronik/tax';
import { domainLabel, SCREENING_OUTCOME_LABELS } from '@/lib/domain-labels';
import { fmtDateShort, fmtDateTimeMedium } from '@/lib/fmt';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { latestScreeningContextTx } from '@/server/gwg/screening-gate';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { staffNamesTx } from '@/server/staff/names';
import { ListPageNav } from '@/components/offset-pagination';
import { loadListPage, type ListParam } from '@/lib/list-page';
import { ScreeningForms, ScreeningReviewForm } from './forms';

const PAGE_SIZE = 25;

export default async function ScreeningPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const { id } = await params;
  const { page } = await searchParams;
  const session = await requireClientPageAccess(id);
  const ctx: TenantContext = {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF',
  };
  await requireStaffModulePage('sanctionsScreening');
  const data = await withTenantContext(
    ctx,
    async (tx) => {
      await assertClientAccessTx(tx, session, id);
      const ownRuns = { tenantId: ctx.tenantId, clientId: id };
      const runs = await loadListPage(page, PAGE_SIZE, {
        count: () => tx.screeningRun.count({ where: ownRuns }),
        load: (range) =>
          tx.screeningRun.findMany({
            ...range,
            where: ownRuns,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            include: {
              reviews: { orderBy: { createdAt: 'desc' } },
              snapshot: { select: { sourceVersion: true, publishedAt: true } },
            },
          }),
      });
      return {
        context: await latestScreeningContextTx(tx, ctx.tenantId, id),
        client: await tx.client.findUnique({ where: { id }, select: { name: true } }),
        state: await tx.sanctionsSourceState.findUnique({
          where: { tenantId: ctx.tenantId },
          include: {
            snapshot: {
              select: { sourceVersion: true, publishedAt: true, sha256: true, entryCount: true },
            },
          },
        }),
        runs,
        staffNames: await staffNamesTx(
          tx,
          runs.rows.flatMap((run) => [run.createdBy, ...run.reviews.map((r) => r.createdBy)]),
        ),
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  if (!data.client) notFound();
  const staffName = (staffId: string) => data.staffNames.get(staffId) ?? 'unbekannte Person';
  return (
    <div className="max-w-5xl space-y-6 p-4 sm:p-8">
      <div>
        <Link className="back-link" href={`/staff/clients/${id}`}>
          ← {data.client.name}
        </Link>
        <h1 className="page-title">Sanktionsabgleich und PEP-Recherche</h1>
      </div>
      <p className="alert-warning leading-relaxed">
        Ungeprüfter fachlicher Entwurf. Namensähnlichkeiten sind Prüfhinweise; kein Treffer ist
        keine Freigabe. Eigentums- und Kontrollverhältnisse sowie PEP-Eigenschaften werden nicht
        automatisch beurteilt. Bestehende GwG-Prüfungen und Mandatsfreigaben bleiben unverändert.
      </p>
      <p className="card p-5 text-sm leading-relaxed text-secondary">
        EU-Quelle:{' '}
        {data.state?.snapshot
          ? `${data.state.snapshot.entryCount} Einträge · Veröffentlichung ${fmtDateShort(data.state.snapshot.publishedAt)} · erfolgreicher Abruf ${data.state.checkedAt ? fmtDateTimeMedium(data.state.checkedAt) : 'unbekannt'}`
          : 'noch nicht importiert'}{' '}
        ·{' '}
        {sourceIsFresh(data.state?.checkedAt ?? null, data.state?.lastError ?? null)
          ? 'Abruf aktuell'
          : 'nicht aktuell / Fehler – erneuter Abgleich gesperrt'}
        .{' '}
        <Link className="text-brand-700 underline underline-offset-2" href="/staff/admin/screening">
          Quellenverwaltung
        </Link>
      </p>
      <ScreeningForms clientId={id} defaultName={data.client.name} context={data.context} />
      <h2 className="text-lg font-semibold text-primary">
        Unveränderliche Prüfläufe ({data.runs.totalCount})
      </h2>
      {data.runs.totalCount === 0 && (
        <p className="card px-5 py-10 text-center text-sm text-muted">
          Für diesen Mandanten sind noch keine Prüfläufe gespeichert.
        </p>
      )}
      {data.runs.rows.map((run) => (
        <article key={run.id} className="card space-y-4 p-5">
          <h3 className="font-semibold text-primary">
            {run.kind === 'PEP' ? 'Manuelle PEP-Recherche' : 'EU-Namensabgleich'} ·{' '}
            {fmtDateTimeMedium(run.createdAt)}
            {run.previousRunId ? ' · automatischer Folgelauf' : ''}
          </h3>
          <p className="text-sm text-muted break-words">
            Bearbeitung: {run.createdBy ? staffName(run.createdBy) : 'System'} · Quellversion:{' '}
            {run.snapshot?.sourceVersion ?? 'manuelle Quellen'}
          </p>
          <pre className="overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-raised p-4 text-xs text-secondary">
            {JSON.stringify({ person: run.subject, ergebnis: run.result }, null, 2)}
          </pre>
          {run.reviews.map((review) => (
            <div
              key={review.id}
              className="space-y-2 border-l-2 border-strong pl-4 text-sm text-secondary"
            >
              <strong>{domainLabel(SCREENING_OUTCOME_LABELS, review.outcome)}</strong> ·{' '}
              {fmtDateTimeMedium(review.createdAt)} · {staffName(review.createdBy)}
              <p className="whitespace-pre-wrap">{review.note}</p>
              <ul>
                {(review.sources as string[]).map((url) => (
                  <li key={url}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all text-brand-700 underline underline-offset-2"
                    >
                      {url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <ScreeningReviewForm clientId={id} runId={run.id} pep={run.kind === 'PEP'} />
        </article>
      ))}
      <ListPageNav card list={data.runs} basePath={`/staff/clients/${id}/screening`} />
    </div>
  );
}
