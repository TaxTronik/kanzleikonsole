import type { Prisma } from '@prisma/client';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { withTenantContext } from '@taxtronik/db';
import { loadOpenFirstPage, type ListParam } from '@/lib/list-page';
import { PORTAL_LIST_PAGE_SIZE } from '@/server/portal/list-query';
import { ListPageNav } from '@/components/offset-pagination';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { ActionForm } from '@/components/action-form';
import { respondInteractionAction } from './actions';
import { noticeDecisionSnapshot } from '@/server/workflows/interactions';
import { portalPage } from '@/components/portal-page';
import { fmtDateTimeShort, fmtDateShort } from '@/lib/fmt';

async function PortalInteractionsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  const { tenantId, contactId, clientId } = session.user;
  const ctx = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  const [modules, instanzName] = await Promise.all([
    requirePortalModulePage('interactions'),
    readInstanzName(ctx),
  ]);
  const { page } = await searchParams;
  const now = new Date();
  const own = {
    clientId,
    contactId,
    kind: {
      in: [
        ...(modules.noticeDecisions && modules.taxNotices ? ['NOTICE'] : []),
        ...(modules.feedbackSurveys ? ['FEEDBACK'] : []),
      ],
    },
  } satisfies Prisma.ClientInteractionWhereInput;
  const answerable = { status: 'OPEN', expiresAt: { gt: now } };
  const list = await withTenantContext(
    ctx,
    (tx) =>
      loadOpenFirstPage(
        page,
        PORTAL_LIST_PAGE_SIZE,
        {
          open: { ...own, ...answerable },
          rest: { ...own, NOT: answerable },
        } satisfies Record<string, Prisma.ClientInteractionWhereInput>,
        {
          count: (where) => tx.clientInteraction.count({ where }),
          load: (where, range) =>
            tx.clientInteraction.findMany({
              ...range,
              where,
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
              select: {
                id: true,
                kind: true,
                status: true,
                response: true,
                message: true,
                snapshot: true,
                expiresAt: true,
              },
            }),
        },
      ),
    { isolationLevel: 'RepeatableRead' },
  );
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-primary">Rückmeldungen</h1>
        <p className="text-sm text-muted">Persönliche Anfragen von {instanzName} beantworten.</p>
      </header>
      {!list.totalCount && <p>Keine persönlichen Anfragen vorhanden.</p>}
      {list.rows.map((row) => {
        const snapshot = row.kind === 'NOTICE' ? noticeDecisionSnapshot.parse(row.snapshot) : null;
        const open = row.status === 'OPEN' && row.expiresAt > now;
        return (
          <section key={row.id} className="card p-5 space-y-3">
            <h2 className="text-lg font-semibold">
              {snapshot?.title ?? 'Wie zufrieden sind Sie mit unserer Zusammenarbeit?'}
            </h2>
            <p className="text-sm text-muted">
              Antwort möglich bis {fmtDateTimeShort(row.expiresAt)}
            </p>
            {snapshot ? (
              <>
                <p className="whitespace-pre-wrap">{snapshot.explanation}</p>
                <p>
                  Dokumentierter Fristvorschlag: {fmtDateShort(new Date(snapshot.appealDeadline))}
                </p>
                <Link className="underline" href={`/api/portal/interactions/${row.id}/document`}>
                  Bescheid in der angefragten Fassung öffnen
                </Link>
                <p className="text-sm">
                  Ihre Rückmeldung wird von {instanzName} geprüft. Sie legt keinen Einspruch ein und
                  beendet keine Fristenkontrolle.
                </p>
              </>
            ) : (
              <p>
                Freiwillige Rückmeldung. {instanzName} kann die Bewertung Ihrem Mandat zuordnen. Es
                werden keine automatischen Erinnerungen versandt.
              </p>
            )}
            {open ? (
              <ActionForm
                dataAction={respondInteractionAction}
                submitLabel="Antwort verbindlich übermitteln"
                successMessage="Gespeichert."
                refreshOnSuccess
                className="space-y-3"
              >
                <input type="hidden" name="id" value={row.id} />
                <fieldset>
                  <legend className="font-medium">Ihre Antwort</legend>
                  {row.kind === 'NOTICE' ? (
                    <>
                      <label className="flex gap-2">
                        <input required type="radio" name="response" value="APPEAL_REQUESTED" />
                        Einspruch beauftragen
                      </label>
                      <label className="flex gap-2">
                        <input required type="radio" name="response" value="NO_OBJECTIONS" />
                        Keine Einwände gegen den vorgelegten Bescheid
                      </label>
                    </>
                  ) : (
                    <div className="flex gap-4">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <label key={n}>
                          <input required type="radio" name="response" value={n} /> {n} Stern
                          {n === 1 ? '' : 'e'}
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                <label className="block">
                  Nachricht (optional)
                  <textarea className="input" name="message" maxLength={3000} />
                </label>
              </ActionForm>
            ) : (
              <div>
                <p>
                  {row.status === 'RESPONDED'
                    ? `Antwort gespeichert: ${row.response === 'APPEAL_REQUESTED' ? 'Einspruch beauftragt' : row.response === 'NO_OBJECTIONS' ? 'Keine Einwände' : `${row.response} von 5 Sternen`}`
                    : row.status === 'REVOKED'
                      ? `Von ${instanzName} zurückgezogen.`
                      : `Antwortzeitraum beendet. Bitte wenden Sie sich direkt an ${instanzName}.`}
                </p>
                {row.message && <p className="whitespace-pre-wrap">{row.message}</p>}
              </div>
            )}
          </section>
        );
      })}
      <ListPageNav card list={list} basePath="/portal/interactions" />
    </div>
  );
}

export default portalPage(PortalInteractionsPage);
