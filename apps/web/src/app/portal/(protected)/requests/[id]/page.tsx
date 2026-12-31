import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ClipboardList, CheckCircle2 } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { findRequestProfile } from '@/server/auth/portal-profiles';
import { AutoProfileSwitch } from './auto-profile-switch';
import { readModules } from '@/server/settings/modules';
import { PORTAL_FORM_OPEN_STATUSES } from '@/server/portal/form-open';
import { fileRejected, fileRejectedText, FORM_FILES } from '@/server/portal/rejected-answer';
import { ListCapNote } from '@/components/list-cap-note';
import { portalPage } from '@/components/portal-page';
import { withTenantContext } from '@taxtronik/db';
import { NEUESTE_FASSUNG } from '@taxtronik/db/document-version-ready';
import { DocumentScanState } from '@/components/scan-state';
import { PortalResponseForm } from './response-form';
import { fmtDateShort, fmtDateTimeShort } from '@/lib/fmt';
import { cappedTotal, RESPONSES_CAP } from '@/lib/list-cap';
import { isUuid } from '@/lib/uuid';
import { REQUEST_STATUS_LABELS } from '@/lib/domain-labels';

function LinkedFormCard({
  form,
  missing,
}: {
  form: { id: string; name: string; submittedAt: Date | null };
  missing: boolean;
}) {
  // Ein zurückgegebenes Formular trägt noch den Zeitpunkt der früheren Abgabe.
  const submittedAt = missing ? null : form.submittedAt;
  return (
    <div className="card p-6 mb-6 border-brand-200 bg-brand-50/30">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {submittedAt ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <ClipboardList className="h-5 w-5 text-brand-600 mt-0.5 shrink-0" />
          )}
          <div>
            <h2 className="text-sm font-medium text-primary">Formular zur Anforderung</h2>
            <p className="text-sm text-secondary mt-0.5">{form.name}</p>
            {submittedAt ? (
              <p className="text-xs text-emerald-700 mt-1">
                Abgesendet am {fmtDateTimeShort(submittedAt)}
              </p>
            ) : (
              <p className="text-xs text-brand-700 mt-1">Bitte ausfüllen und absenden.</p>
            )}
          </div>
        </div>
        <Link
          href={`/portal/forms/${form.id}`}
          className={submittedAt ? 'btn-secondary text-sm' : 'btn-primary text-sm'}
        >
          {submittedAt ? 'Ansehen' : 'Formular öffnen'}
        </Link>
      </div>
    </div>
  );
}

async function PortalRequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));

  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { tenantId, contactId, clientId } = session.user;
  const instanzName = await readInstanzName({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  const managedInteraction = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      const [result] = await tx.$queryRaw<
        Array<{ managed: boolean }>
      >`SELECT app.interaction_request(${id}::uuid) AS managed`;
      return result?.managed ?? false;
    },
  );
  if (managedInteraction) redirect('/portal/interactions');

  const reqRow = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      const row = await tx.request.findFirst({
        where: { id, clientId },
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          dueAt: true,
          formSubmission: {
            select: { id: true, name: true, status: true, ...FORM_FILES },
          },
        },
      });
      if (!row) return null;
      const where = { requestId: id };
      const responses = await tx.requestResponse.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: RESPONSES_CAP,
        include: {
          document: {
            select: {
              title: true,
              clientId: true,
              deletedAt: true,
              sharedWithClientAt: true,
              versions: NEUESTE_FASSUNG,
            },
          },
        },
      });
      const responseCount = await cappedTotal(responses, RESPONSES_CAP, () =>
        tx.requestResponse.count({ where }),
      );
      return { ...row, responses: responses.reverse(), responseCount };
    },
  );

  if (!reqRow) {
    // Häufigster 404-Grund bei Mehrfach-Mandaten: der E-Mail-Link gehört zu
    // einem anderen Mandantenprofil derselben Person. Sie darf dorthin
    // wechseln; der Wechsel wird mit sichtbarem Warnhinweis angestoßen.
    const owningProfile = await findRequestProfile({ tenantId, contactId }, id);
    if (!owningProfile) notFound();

    return (
      <div className="p-8">
        {/* Hinweis + Auto-Wechsel als Vollbild-Overlay (mobil lesbarer als
            eine Inline-Karte); darunter nur ein neutraler Platzhalter. */}
        <p className="text-sm text-muted">Anforderung wird geöffnet …</p>
        <AutoProfileSwitch
          contactId={owningProfile.contactId}
          clientName={owningProfile.clientName}
          contactName={owningProfile.contactName}
          returnTo={`/portal/requests/${id}`}
        />
      </div>
    );
  }

  const isOpen = reqRow.status === 'OPEN' || reqRow.status === 'IN_PROGRESS';
  // Ohne das Modul gibt es keine Formularseite; dann genügt die Nachricht.
  const modules = await readModules({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  const form = modules.forms ? reqRow.formSubmission : null;
  // REQ-LIFECYCLE-001: Eine Nachricht ersetzt das verknüpfte Formular nicht.
  const formMissing =
    form !== null && (PORTAL_FORM_OPEN_STATUSES as readonly string[]).includes(form.status);

  return (
    <div className="p-8 max-w-3xl">
      <div className="flex items-start gap-4 mb-6">
        <Link href="/portal/requests" className="text-disabled hover:text-secondary mt-1">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-primary">{reqRow.title}</h1>
            <span
              className={
                reqRow.status === 'CLOSED'
                  ? 'badge-gray'
                  : reqRow.status === 'RESPONDED'
                    ? 'badge-green'
                    : 'badge-yellow'
              }
            >
              {REQUEST_STATUS_LABELS[reqRow.status]}
            </span>
          </div>
          {reqRow.dueAt && (
            <p className="text-sm text-muted">fällig {fmtDateShort(reqRow.dueAt)}</p>
          )}
        </div>
      </div>

      <div className="card p-6 mb-6">
        <h2 className="text-sm font-medium text-muted uppercase tracking-wide mb-2">
          Was wird benötigt?
        </h2>
        <p className="text-sm text-primary whitespace-pre-wrap">{reqRow.description}</p>
      </div>

      {form && <LinkedFormCard form={form} missing={formMissing} />}

      {reqRow.responses.length > 0 && (
        <div className="card overflow-hidden mb-6">
          <div className="px-6 py-4 border-b border-default">
            <h2 className="text-sm font-medium text-primary">Verlauf</h2>
          </div>
          <ListCapNote shown={reqRow.responses.length} total={reqRow.responseCount} />
          <div className="divide-y divide-border-subtle">
            {reqRow.responses.map((r) => (
              <div key={r.id} className="px-6 py-4">
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className={`${r.authorType === 'STAFF' ? 'badge-gray' : 'badge-green'} max-w-full [overflow-wrap:anywhere]`}
                  >
                    {r.authorType === 'STAFF' ? instanzName : 'Sie'}
                  </span>
                  <span className="text-xs text-disabled">{fmtDateTimeShort(r.createdAt)}</span>
                </div>
                <p className="text-sm text-primary whitespace-pre-wrap">{r.message}</p>
                {/* Ein zurückgezogenes Dokument liest der Kontakt nicht mehr. */}
                {r.documentId && (
                  <p className="mt-2 text-xs text-muted">
                    Beigefügtes Dokument:{' '}
                    {r.document?.clientId === clientId &&
                    r.document.sharedWithClientAt &&
                    !r.document.deletedAt ? (
                      <>
                        {r.document.title} <DocumentScanState versions={r.document.versions} />
                      </>
                    ) : (
                      'nicht mehr freigegeben'
                    )}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {isOpen ? (
        <div className="card p-6">
          <h2 className="text-sm font-medium text-primary mb-3">Antworten</h2>
          {formMissing && (
            <p className="text-sm text-secondary mb-3">
              Hier können Sie eine Rückfrage stellen oder etwas ergänzen. Die Anforderung bleibt
              offen, bis Sie das Formular abgesendet haben.
            </p>
          )}
          <PortalResponseForm requestId={reqRow.id} instanzName={instanzName} />
        </div>
      ) : reqRow.status === 'RESPONDED' &&
        fileRejected(reqRow.responses.at(-1), reqRow.formSubmission) ? (
        <p className="alert-warning">{fileRejectedText(instanzName)}</p>
      ) : (
        <div className="rounded-md bg-gray-50 p-4 text-sm text-secondary text-center">
          Diese Anforderung ist abgeschlossen.
        </div>
      )}
    </div>
  );
}

export default portalPage(PortalRequestDetailPage);
