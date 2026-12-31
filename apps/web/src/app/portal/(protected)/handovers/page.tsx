// =============================================================================
// /portal/handovers — Mandanten-Sicht "Hinterlegte Unterlagen"
//
// Mandant sieht den Status seiner physischen Anlieferungen:
//   - Eingegangen / In Bearbeitung — Hinweis, dass Kanzlei dran ist
//   - Abholbereit — prominent grün, Bitte abholen
//   - Abgeholt — Historie (collapsed)
// =============================================================================

import { redirect } from 'next/navigation';
import { Inbox, CheckCircle2, Clock } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { firstListParam, loadListPage, type ListParam } from '@/lib/list-page';
import { PORTAL_LIST_PAGE_SIZE } from '@/server/portal/list-query';
import { ListPageNav } from '@/components/offset-pagination';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { portalPage } from '@/components/portal-page';
import { HANDOVER_STATUS_LABELS } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';

const HANDOVER_SELECT = {
  id: true,
  label: true,
  contents: true,
  status: true,
  receivedAt: true,
  readyAt: true,
  pickedUpAt: true,
} as const;

async function PortalHandoversPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam; abgeholt?: ListParam }>;
}) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('handovers');

  const { tenantId, contactId, clientId } = session.user;
  const features = await readPortalFeatures({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  if (!features.handoversView) redirect('/portal/dashboard');

  const sp = await searchParams;
  const { current, pickedUp } = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      const done = { clientId, status: 'PICKED_UP' as const };
      return {
        current: await tx.clientHandover.findMany({
          where: { clientId, status: { not: 'PICKED_UP' } },
          orderBy: [{ status: 'asc' }, { receivedAt: 'desc' }],
          select: HANDOVER_SELECT,
        }),
        pickedUp: await loadListPage(sp.page, PORTAL_LIST_PAGE_SIZE, {
          count: () => tx.clientHandover.count({ where: done }),
          load: (range) =>
            tx.clientHandover.findMany({
              ...range,
              where: done,
              orderBy: [{ receivedAt: 'desc' }, { id: 'asc' }],
              select: HANDOVER_SELECT,
            }),
        }),
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );

  const ready = current.filter((h) => h.status === 'READY');
  const inProgress = current.filter((h) => h.status !== 'READY');

  return (
    <div className="p-8 max-w-3xl">
      <div className="mb-6">
        <h1 className="page-title">
          <Inbox className="h-6 w-6 text-brand-600" />
          Hinterlegte Unterlagen
        </h1>
        <p className="text-muted text-sm">
          Status der Unterlagen, die Sie bei uns abgegeben haben.
        </p>
      </div>

      {ready.length > 0 && (
        <div className="card overflow-hidden mb-6 border-l-4 border-l-emerald-500">
          <div className="px-6 py-3 border-b border-default flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <h2 className="text-sm font-medium text-primary">
              Bereit zur Abholung ({ready.length})
            </h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {ready.map((h) => (
              <li key={h.id} className="px-6 py-3">
                <p className="text-sm font-medium text-primary">{h.label}</p>
                {h.contents && (
                  <p className="text-xs text-secondary dark:text-disabled mt-1 whitespace-pre-wrap">
                    {h.contents}
                  </p>
                )}
                <p className="text-xs text-emerald-700 mt-1">
                  {h.readyAt ? `seit ${fmtDateShort(h.readyAt)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {inProgress.length > 0 && (
        <div className="card overflow-hidden mb-6">
          <div className="px-6 py-3 border-b border-default flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-medium text-primary">
              In Bearbeitung ({inProgress.length})
            </h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {inProgress.map((h) => (
              <li key={h.id} className="px-6 py-3">
                <p className="text-sm font-medium text-primary inline-flex items-center gap-2">
                  {h.label}
                  <span className="badge-yellow text-[10px]">
                    {HANDOVER_STATUS_LABELS[h.status]}
                  </span>
                </p>
                {h.contents && (
                  <p className="text-xs text-secondary dark:text-disabled mt-1 whitespace-pre-wrap">
                    {h.contents}
                  </p>
                )}
                <p className="text-xs text-muted mt-1">abgegeben am {fmtDateShort(h.receivedAt)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {current.length + pickedUp.totalCount === 0 && (
        <div className="card p-10 text-center">
          <Inbox className="h-10 w-10 text-disabled mx-auto mb-3" />
          <p className="text-sm text-disabled">Aktuell sind keine Unterlagen bei uns hinterlegt.</p>
        </div>
      )}

      {pickedUp.totalCount > 0 && (
        <details className="card overflow-hidden" open={Boolean(firstListParam(sp.abgeholt))}>
          <summary className="px-6 py-3 text-sm text-muted cursor-pointer">
            {pickedUp.totalCount} bereits abgeholt
          </summary>
          <ul className="divide-y divide-border-subtle">
            {pickedUp.rows.map((h) => (
              <li key={h.id} className="px-6 py-2 text-sm text-muted flex justify-between">
                <span className="truncate">{h.label}</span>
                {h.pickedUpAt && <span className="text-xs">{fmtDateShort(h.pickedUpAt)}</span>}
              </li>
            ))}
          </ul>
          <ListPageNav list={pickedUp} basePath="/portal/handovers" query={{ abgeholt: '1' }} />
        </details>
      )}
    </div>
  );
}

export default portalPage(PortalHandoversPage);
