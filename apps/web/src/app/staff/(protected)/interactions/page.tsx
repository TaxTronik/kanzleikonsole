import Link from 'next/link';
import { requireStaffPage } from '@/server/auth/staff-page';
import type { Prisma } from '@prisma/client';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { clientAccessFilter } from '@/server/auth/client-access-filter';
import { ActionForm } from '@/components/action-form';
import { ListPageNav } from '@/components/offset-pagination';
import {
  inviteNoticeDecisionAction,
  configureFeedbackAction,
  reviewInteractionAction,
} from './actions';
import { SourceContactFields } from './source-contact-fields';
import { fmtDateTimeShort } from '@/lib/fmt';
import { loadOpenFirstPage, type ListParam } from '@/lib/list-page';
import { feedbackMonthlyTrend, feedbackMonthWindow } from '@/server/workflows/dashboard-policy';

const PAGE_SIZE = 50;

export default async function InteractionsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const session = await requireStaffPage();
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const modules = await requireStaffModulePage('interactions');
  const requestedPage = (await searchParams).page;
  const trendNow = new Date();
  const trendWindow = feedbackMonthWindow(trendNow);
  const loadData = async (tx: TxClient) => {
    const access = clientAccessFilter(await accessibleClientsWhereFor(tx, session));
    const visible = {
      ...access,
      kind: {
        in: [
          ...(modules.noticeDecisions ? ['NOTICE'] : []),
          ...(modules.feedbackSurveys ? ['FEEDBACK'] : []),
        ],
      },
    };
    // Antworten ohne Kanzleiprüfung zuerst, danach alle übrigen.
    const unreviewed = { status: 'RESPONDED', reviewedAt: null };
    const list = await loadOpenFirstPage(
      requestedPage,
      PAGE_SIZE,
      {
        open: { ...visible, ...unreviewed },
        rest: { ...visible, NOT: unreviewed },
      } satisfies Record<string, Prisma.ClientInteractionWhereInput>,
      {
        count: (where) => tx.clientInteraction.count({ where }),
        load: (where, range) =>
          tx.clientInteraction.findMany({
            ...range,
            where,
            include: {
              client: { select: { name: true } },
              contact: { select: { fullName: true, active: true } },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          }),
      },
    );
    const trendRows = modules.feedbackSurveys
      ? await tx.clientInteraction.findMany({
          where: {
            ...access,
            kind: 'FEEDBACK',
            createdAt: { gte: trendWindow.start, lte: trendNow },
          },
          select: { kind: true, createdAt: true, respondedAt: true, response: true },
          orderBy: { createdAt: 'desc' },
          take: 5001,
        })
      : [];
    return { list, trendRows };
  };
  // Zahlen und Seite aus demselben Datenstand.
  const data = await withTenantContext(ctx, loadData, { isolationLevel: 'RepeatableRead' });
  const trend = feedbackMonthlyTrend(data.trendRows.slice(0, 5000), trendNow);
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-primary">Rückmeldungen</h1>
        <p className="text-sm text-muted">Bescheidentscheidungen und Feedback von Mandanten.</p>
      </header>
      <p className="text-sm text-muted">
        Antwort, Kanzleiprüfung und fachliche Fristerledigung bleiben getrennt. Zu einer
        Bescheidanfrage erhält der Mandant dieselbe E-Mail wie zu jeder Anforderung. Feedback wird
        nur im Portal angefragt, ohne E-Mail.
      </p>
      {modules.noticeDecisions && modules.taxNotices && (
        <details className="card p-5">
          <summary className="font-semibold">Bescheidentscheidung anfragen</summary>
          <ActionForm
            dataAction={inviteNoticeDecisionAction}
            submitLabel="Persönliche Anfrage im Portal bereitstellen"
            successMessage="Gespeichert."
            refreshOnSuccess
            className="space-y-3"
          >
            <SourceContactFields
              source="notice"
              name="noticeId"
              label="Geprüfter Bescheid"
              contactLabel="Antwortberechtigter Kontakt"
            />
            <label className="block">
              Mandantensichtbare Abweichungsanalyse / Erläuterung
              <textarea
                className="input"
                name="explanation"
                required
                minLength={10}
                maxLength={5000}
              />
            </label>
            <label className="block">
              Antworttermin (Berlin, spätestens am Fristende)
              <input className="input" name="due" type="datetime-local" required />
            </label>
          </ActionForm>
        </details>
      )}
      {modules.feedbackSurveys && modules.workflows && (
        <details className="card p-5">
          <summary className="font-semibold">Feedback nach Abschluss</summary>
          <p className="my-3">
            Aktive Workflows lösen die Anfrage bei ihrem Abschluss aus. Abgeschlossene Workflows
            werden sofort angefragt. Mindestens 90 Tage Abstand pro Mandant, eine Anfrage pro
            Workflow und keine automatischen Mahnungen.
          </p>
          <ActionForm
            dataAction={configureFeedbackAction}
            submitLabel="Feedback einrichten / anfragen"
            successMessage="Gespeichert."
            refreshOnSuccess
            className="space-y-3"
          >
            <SourceContactFields
              source="workflow"
              name="instanceId"
              label="Workflow"
              contactLabel="Kontakt"
            />
          </ActionForm>
        </details>
      )}
      {modules.feedbackSurveys && (
        <section className="card p-4 space-y-3">
          <h2 className="text-lg font-semibold">Feedback im Monatsverlauf</h2>
          <p>
            Einladungsmonate {trend[0]?.month} bis {trend.at(-1)?.month} (Europe/Berlin), Stand{' '}
            {fmtDateTimeShort(trendNow)}. Antworten werden dem Monat ihrer Einladung zugeordnet.
            Rücklauf = Antworten / Einladungen im gleichen sichtbaren Ausschnitt, einschließlich
            später zurückgezogener Einladungen. Junge Einladungen sind noch nicht ausgereift;
            Antwortfenster 30 Tage.
          </p>
          {data.trendRows.length > 5000 ? (
            <p className="text-amber-800">
              Begrenzter Ausschnitt: nur die letzten 5.000 zugänglichen Einladungen dieser zwölf
              Monate. Monatswerte und Nenner beziehen sich ausschließlich darauf.
            </p>
          ) : (
            <p>
              {data.trendRows.length} zugängliche Einladungen in diesen zwölf Monaten. Keine
              anonymen Bewertungen; keine repräsentative Zufriedenheitsmessung.
            </p>
          )}
          <div
            className="overflow-auto rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            role="region"
            aria-label="Feedback im Monatsverlauf: Tabelle"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Tastaturzugriff auf horizontal scrollbare Tabellenspalten.
            tabIndex={0}
          >
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left p-2">Einladungsmonat</th>
                  <th className="text-right p-2">Ø Bewertung / 5</th>
                  <th className="text-right p-2">Antworten / Einladungen</th>
                  <th className="text-right p-2">Rücklauf</th>
                </tr>
              </thead>
              <tbody>
                {trend.map((month) => (
                  <tr key={month.month} className="border-t">
                    <th className="text-left p-2 font-normal">{month.month}</th>
                    <td className="text-right p-2">
                      {month.average === null
                        ? '—'
                        : month.average.toLocaleString('de-DE', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          })}
                    </td>
                    <td className="text-right p-2">
                      {month.responses} / {month.invitations}
                    </td>
                    <td className="text-right p-2">
                      {month.responseRate === null
                        ? '—'
                        : month.responseRate.toLocaleString('de-DE', { maximumFractionDigits: 1 }) +
                          ' %'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div className="space-y-3">
        {data.list.openCount > 0 && (
          <p className="text-sm">
            {data.list.openCount === 1
              ? 'Eine Antwort wartet auf die Kanzleiprüfung; sie steht zuerst.'
              : `${data.list.openCount} Antworten warten auf die Kanzleiprüfung; sie stehen zuerst.`}
          </p>
        )}
        {data.list.rows.map((r) => (
          <article key={r.id} className="card p-5">
            <div className="flex justify-between gap-3">
              <h2 className="font-semibold">
                {r.client.name} ·{' '}
                {r.kind === 'NOTICE' ? 'Bescheidentscheidung' : 'Service-Feedback'}
              </h2>
              <span>
                {r.status === 'OPEN' && r.expiresAt < new Date()
                  ? 'Antwort überfällig / Zeitraum beendet'
                  : r.status === 'RESPONDED'
                    ? r.reviewedAt
                      ? 'Kanzleiprüfung dokumentiert'
                      : 'Antwort eingegangen – Prüfung offen'
                    : r.status === 'REVOKED'
                      ? 'Zurückgezogen'
                      : 'Antwort offen'}
              </span>
            </div>
            <p className="text-sm text-muted">
              {r.contact.active ? r.contact.fullName : 'Historischer Kontakt'} · angefragt{' '}
              {fmtDateTimeShort(r.createdAt)} · Antworttermin {fmtDateTimeShort(r.expiresAt)}
            </p>
            {r.response && (
              <p className="mt-2">
                Antwort:{' '}
                {r.response === 'APPEAL_REQUESTED'
                  ? 'Einspruch beauftragen'
                  : r.response === 'NO_OBJECTIONS'
                    ? 'Keine Einwände'
                    : `${r.response} von 5 Sternen`}
              </p>
            )}
            {r.message && <p className="whitespace-pre-wrap">{r.message}</p>}
            <Link className="underline text-sm" href={`/staff/requests/${r.requestId}`}>
              Zugehörige Anforderung
            </Link>
            {r.status === 'OPEN' ? (
              <ActionForm
                dataAction={reviewInteractionAction}
                submitLabel="Anfrage zurückziehen"
                successMessage="Gespeichert."
                refreshOnSuccess
                className="space-y-3"
              >
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="revoke" value="1" />
              </ActionForm>
            ) : r.status === 'RESPONDED' && !r.reviewedAt ? (
              <ActionForm
                dataAction={reviewInteractionAction}
                submitLabel="Rückmeldung geprüft (keine Fristerledigung)"
                successMessage="Gespeichert."
                refreshOnSuccess
                className="space-y-3"
              >
                <input type="hidden" name="id" value={r.id} />
              </ActionForm>
            ) : null}
          </article>
        ))}
        <ListPageNav card list={data.list} basePath="/staff/interactions" />
      </div>
    </div>
  );
}
