// =============================================================================
// /portal/forms — Mandant sieht offene Formulare
// =============================================================================

import type { Prisma } from '@prisma/client';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { fmtDateNumeric } from '@/lib/fmt';
import { FORM_SUBMISSION_STATUS_LABELS } from '@/lib/domain-labels';
import { OffsetPagination } from '@/components/offset-pagination';
import {
  isPortalFormOpen,
  isPortalFormRequestClosed,
  PORTAL_FORM_OPEN_STATUSES,
} from '@/server/portal/form-open';
import {
  clampPortalListPage,
  firstPortalSearchParam,
  parsePortalListPage,
  PORTAL_LIST_PAGE_SIZE,
} from '@/server/portal/list-query';
import { portalPage } from '@/components/portal-page';

const PORTAL_FORM_STATUS_LABELS: Readonly<Record<string, string>> = {
  ...FORM_SUBMISSION_STATUS_LABELS,
  PENDING: 'Offen',
  SUBMITTED: 'Übermittelt',
};

async function PortalFormsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('forms');
  const { tenantId, contactId, clientId } = session.user;
  const instanzName = await readInstanzName({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });

  const sp = await searchParams;
  const showDone = Boolean(firstPortalSearchParam(sp.erledigt));

  const { open, done, doneCount, page } = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      // Antworten und Formularschema (JSON) braucht die Liste nicht.
      const select = {
        id: true,
        name: true,
        status: true,
        createdAt: true,
        submittedAt: true,
        requestId: true,
        requests: {
          where: { tenantId, clientId },
          select: { id: true, status: true },
          orderBy: { id: 'asc' },
        },
      } satisfies Prisma.FormSubmissionSelect;
      const unsent = await tx.formSubmission.findMany({
        where: { clientId, status: { in: [...PORTAL_FORM_OPEN_STATUSES] } },
        select,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      });
      // REQ-LIFECYCLE-001: dieselbe Regel wie die Startseite (server/portal/form-open).
      const closed = unsent.filter(isPortalFormRequestClosed);
      const doneWhere = {
        clientId,
        OR: [
          { status: { in: ['SUBMITTED', 'REVIEWED'] } },
          { id: { in: closed.map((submission) => submission.id) } },
        ],
      } satisfies Prisma.FormSubmissionWhereInput;
      const totalCount = await tx.formSubmission.count({ where: doneWhere });
      const safePage = clampPortalListPage(parsePortalListPage(sp.page), totalCount);
      return {
        open: unsent.filter(isPortalFormOpen),
        done: await tx.formSubmission.findMany({
          where: doneWhere,
          select,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: PORTAL_LIST_PAGE_SIZE,
          skip: (safePage - 1) * PORTAL_LIST_PAGE_SIZE,
        }),
        doneCount: totalCount,
        page: safePage,
      };
    },
  );

  return (
    <div className="p-8 max-w-3xl">
      <h1 className="page-title">
        <ClipboardList className="h-6 w-6 text-brand-600" />
        Formulare
      </h1>
      <p className="text-muted text-sm mb-6">
        Anfragen von {instanzName}. Bitte ausfüllen und absenden.
      </p>

      {open.length > 0 && (
        <section className="mb-8">
          <h2 className="text-sm font-semibold text-primary mb-3">
            Offene Formulare ({open.length})
          </h2>
          <ul className="card divide-y divide-border-subtle">
            {open.map((s) => (
              <li key={s.id} className="px-6 py-4 flex items-center justify-between">
                <div>
                  <Link
                    href={`/portal/forms/${s.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {s.name}
                  </Link>
                  <p className="text-xs text-muted">
                    Versendet {fmtDateNumeric(s.createdAt)}
                    {s.status === 'DRAFT' && ' · Entwurf gespeichert'}
                  </p>
                </div>
                <Link href={`/portal/forms/${s.id}`} className="btn-primary text-xs">
                  Ausfüllen
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length === 0 && open.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-disabled">Aktuell keine offenen Formulare.</p>
        </div>
      ) : null}

      {done.length > 0 && (
        <details open={showDone}>
          <summary className="cursor-pointer text-sm text-secondary">
            {doneCount} abgeschlossene{doneCount === 1 ? 's' : ''} Formular
            {doneCount === 1 ? '' : 'e'}
          </summary>
          <div className="card mt-3">
            <ul className="divide-y divide-border-subtle">
              {done.map((s) => (
                <li key={s.id} className="px-6 py-3 flex items-center justify-between text-sm">
                  <Link href={`/portal/forms/${s.id}`} className="text-secondary hover:underline">
                    {s.name}
                  </Link>
                  <span className="text-xs text-muted">
                    {isPortalFormRequestClosed(s) &&
                    (s.status === 'PENDING' || s.status === 'DRAFT')
                      ? 'Geschlossen'
                      : PORTAL_FORM_STATUS_LABELS[s.status]}
                    {s.submittedAt && ` · ${fmtDateNumeric(s.submittedAt)}`}
                  </span>
                </li>
              ))}
            </ul>
            {doneCount > PORTAL_LIST_PAGE_SIZE && (
              <OffsetPagination
                basePath="/portal/forms"
                baseQs={new URLSearchParams({ erledigt: '1' })}
                page={page}
                pageSize={PORTAL_LIST_PAGE_SIZE}
                totalCount={doneCount}
              />
            )}
          </div>
        </details>
      )}
    </div>
  );
}

export default portalPage(PortalFormsPage);
