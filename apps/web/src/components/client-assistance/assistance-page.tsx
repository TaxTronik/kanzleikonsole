import { Fragment, type ReactNode } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { staffActionGuard } from '@/server/actions/staff-action';
import { portalActionGuard } from '@/server/actions/portal-action';
import { loginPath } from '@/server/auth/login-path';
import { ActionError, ForbiddenError, hasStaffPermission } from '@/server/auth/rbac';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import { hasClientPickerOptionTx } from '@/server/clients/picker';
import { ClientCombobox } from '@/components/ui/client-combobox';
import type { ClientPickerFilter } from '@/lib/client-picker';
import { readModules } from '@/server/settings/modules';
import { SavedMessageScope } from '@/components/saved-message';
import { ClientAssistanceForm } from '@/components/client-assistance-form';
import { ActionForm } from '@/components/action-form';
import { OffsetPagination } from '@/components/offset-pagination';
import { ClientPrerequisiteEmptyState } from '@/components/client-prerequisite-empty-state';
import { FilterForm } from '@/components/filter-form';
import {
  CASE_DEFINITIONS,
  CASE_KINDS,
  caseAnswerText,
  caseModule,
  caseStatusLabel,
  type CaseKind,
} from '@/server/client-assistance/definitions';
import {
  withAssistance,
  assistanceDocumentWhere,
  type Surface,
} from '@/server/client-assistance/service';
import {
  ASSISTANCE_GENERATOR,
  checkedAssistanceSnapshot,
  DOCX_VERSION_WHERE,
} from '@/server/client-assistance/snapshot';
import { fmtDateShort } from '@/lib/fmt';
import { clampListPage, parseListPage, searchTerm } from '@/lib/list-page';
import { isUuid } from '@/lib/uuid';

type FormAction = (data: FormData) => Promise<{ ok: boolean; error?: string }>;
type SaveResult = { ok: boolean; error?: string; id?: string };
type SaveAction = (state: SaveResult | null, data: FormData) => Promise<SaveResult>;
type DocumentOption = { id: string; title: string };

function selectedCaseKind(kinds: CaseKind[], requested: string | undefined): CaseKind {
  return kinds.includes(requested as CaseKind) ? (requested as CaseKind) : kinds[0]!;
}

function assistanceClientId(
  guard: { clientId: string } | { staffId: string },
  requested: string | undefined,
): string | undefined {
  if ('clientId' in guard) return guard.clientId;
  // Eine ungültige Kennung gilt wie keine: Es folgt die Mandantenauswahl.
  return requested && isUuid(requested) ? requested : undefined;
}

const CASES_PER_PAGE = 50;
const VERSIONS_PER_PAGE = 20;
const DOCUMENT_CHOICES = 200;

/** Seite der Vorgangsliste; der geöffnete Vorgang kommt unabhängig davon per ID. */
async function loadCases(
  tx: TxClient,
  scope: { clientId: string; kind: CaseKind },
  search: Record<string, string | undefined>,
) {
  const total = await tx.clientAssistanceCase.count({ where: scope });
  const page = clampListPage(parseListPage(search.page), total, CASES_PER_PAGE);
  const items = await tx.clientAssistanceCase.findMany({
    where: scope,
    select: { id: true, title: true, status: true, revision: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * CASES_PER_PAGE,
    take: CASES_PER_PAGE,
  });
  const selected =
    search.id && isUuid(search.id)
      ? await tx.clientAssistanceCase.findFirst({ where: { ...scope, id: search.id } })
      : null;
  return { items, page, total, selected };
}

/** Vorgänge des Mandanten aus der Adresse; er kann inzwischen gesperrt oder beendet sein. */
async function openCases(
  surface: Surface,
  kind: CaseKind,
  clientId: string,
  search: Record<string, string | undefined>,
) {
  try {
    return await withAssistance(surface, kind, clientId, (tx) =>
      loadCases(tx, { clientId, kind }, search),
    );
  } catch (error) {
    if (error instanceof ForbiddenError) notFound();
    if (error instanceof ActionError) return { error: error.message };
    throw error;
  }
}

async function loadVersions(
  tx: TxClient,
  caseId: string | undefined,
  requested: string | undefined,
) {
  if (!caseId) return { rows: [], page: 1, total: 0 };
  const total = await tx.clientAssistanceRevision.count({ where: { caseId } });
  const page = clampListPage(parseListPage(requested), total, VERSIONS_PER_PAGE);
  const rows = await tx.clientAssistanceRevision.findMany({
    where: { caseId },
    include: {
      outputs: {
        include: {
          documentVersion: { include: { document: { select: { sharedWithClientAt: true } } } },
        },
      },
    },
    orderBy: { revision: 'desc' },
    skip: (page - 1) * VERSIONS_PER_PAGE,
    take: VERSIONS_PER_PAGE,
  });
  return { rows, page, total };
}

/** Zeigt die Seite eine Dokumentauswahl: offener Bewirtungsbeleg oder Word-Reimport? */
function choosesDocument(
  kind: CaseKind,
  selected: { status: string; sourceDocumentVersionId: string | null } | null,
): boolean {
  if (kind !== 'BEWIRTUNG') return kind === 'PROCEDURE' && !!selected;
  return (
    !selected ||
    (!selected.sourceDocumentVersionId && ['DRAFT', 'RETURNED'].includes(selected.status))
  );
}

/** Wählbare geprüfte Dokumentfassungen: Belege, bei der Verfahrensdokumentation Word-Dateien. */
async function loadDocumentChoices(
  tx: TxClient,
  scope: { surface: Surface; tenantId: string; clientId: string; kind: CaseKind },
  title: string,
) {
  const rows = await tx.documentVersion.findMany({
    where: {
      scanStatus: 'CLEAN',
      scanCompletedAt: { not: null },
      document: {
        ...assistanceDocumentWhere(scope.surface, scope.tenantId, scope.clientId),
        ...(title ? { title: containsIgnoringCase(title) } : {}),
      },
      // Erst filtern, dann begrenzen: Ältere Word-Dateien blieben sonst unauffindbar.
      ...(scope.kind === 'PROCEDURE' ? DOCX_VERSION_WHERE : {}),
    },
    select: { id: true, versionNo: true, document: { select: { title: true } } },
    orderBy: { createdAt: 'desc' },
    take: DOCUMENT_CHOICES + 1,
  });
  return { rows: rows.slice(0, DOCUMENT_CHOICES), truncated: rows.length > DOCUMENT_CHOICES };
}

/** Titelsuche für die Dokumentauswahl; ohne Seitenwechsel, damit begonnene Angaben stehen bleiben. */
function DocumentSearch({
  action,
  params,
  title,
  choices,
}: {
  action: string;
  params: URLSearchParams;
  title: string;
  choices: { rows: unknown[]; truncated: boolean };
}) {
  if (!title && !choices.truncated) return null;
  return (
    <Form action={action} className="card flex flex-wrap items-end gap-3 p-5">
      {[...params].map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label className="block min-w-0 flex-1">
        Datei nach Titel suchen
        <input
          type="search"
          name="documents"
          defaultValue={title}
          maxLength={200}
          className="input w-full"
        />
      </label>
      <button type="submit" className="btn-secondary">
        Suchen
      </button>
      <p role="status" className="w-full text-sm">
        {choices.truncated
          ? `Zur Auswahl stehen die ${DOCUMENT_CHOICES} neuesten Dateien${title ? ' mit diesem Titel' : ''}. Ältere über den Titel suchen.`
          : choices.rows.length
            ? 'Die Auswahl unten zeigt die gefundenen Dateien.'
            : 'Keine Datei mit diesem Titel.'}
      </p>
    </Form>
  );
}

function outputStatus(output: { status: string; generatorVersion: string }): string {
  if (output.status === 'READY') return 'abgelegt';
  // Eine begonnene Ausgabe lässt sich nur mit demselben Erzeugungsstand fortsetzen.
  return output.generatorVersion === ASSISTANCE_GENERATOR
    ? 'nicht abgeschlossen, mit derselben Formatwahl unten fortsetzen'
    : 'nicht abgeschlossen, Ausgabe unten neu ablegen';
}

// Dieselbe Mandatsschranke wie `assistanceAccess` (service.ts): nur aktive,
// nicht beendete und nicht anonymisierte Mandate sind auswählbar.
const ASSISTANCE_CLIENT_FILTERS: ClientPickerFilter[] = ['active', 'notEnded', 'notAnonymized'];

function AssistanceClientSelection({
  hasClients,
  canCreateClient,
  prefix,
}: {
  hasClients: boolean;
  canCreateClient: boolean;
  prefix: string;
}) {
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <h1 className="text-2xl font-bold">Mandanten-Assistenten</h1>
      <p className="text-sm text-muted">
        Mandant für Belegassistenten und Verfahrensdokumentation wählen.
      </p>
      {hasClients ? (
        <FilterForm
          werte={null}
          action={prefix}
          className="card flex flex-wrap items-end gap-3 p-5"
        >
          <div className="min-w-0 flex-1 sm:max-w-md">
            <label className="label" htmlFor="assistance-client">
              Mandant
            </label>
            <ClientCombobox
              id="assistance-client"
              name="clientId"
              filters={ASSISTANCE_CLIENT_FILTERS}
              required
            />
          </div>
          <button type="submit" className="btn-primary">
            Öffnen
          </button>
        </FilterForm>
      ) : (
        <ClientPrerequisiteEmptyState canCreateClient={canCreateClient} />
      )}
    </div>
  );
}

function CaseList({
  cases,
  prefix,
  newHref,
  caseQs,
}: {
  cases: Awaited<ReturnType<typeof loadCases>>;
  prefix: string;
  newHref: string;
  caseQs: (id?: string, page?: number) => URLSearchParams;
}) {
  return (
    <aside className="card self-start p-5 space-y-3">
      <h2 className="font-semibold">Vorgänge</h2>
      <Link className="btn-secondary" href={newHref}>
        Neuer Vorgang
      </Link>
      <ul className="space-y-3 mt-3">
        {cases.items.map((item) => (
          <li key={item.id}>
            <Link className="underline" href={`${prefix}?${caseQs(item.id, cases.page)}`}>
              {item.title} · {caseStatusLabel(item.status)} · V{item.revision}
            </Link>
          </li>
        ))}
      </ul>
      {cases.total > CASES_PER_PAGE && (
        <OffsetPagination
          basePath={prefix}
          baseQs={caseQs(cases.selected?.id)}
          page={cases.page}
          pageSize={CASES_PER_PAGE}
          totalCount={cases.total}
        />
      )}
    </aside>
  );
}

type OpenCase = NonNullable<Awaited<ReturnType<typeof loadCases>>['selected']>;

/** Angaben des Vorgangs: neu, als Formular oder als extern bearbeitete Word-Datei. */
function CaseContent({
  item,
  clientId,
  kind,
  action,
  options,
  externalHref,
}: {
  item: OpenCase | null;
  clientId: string;
  kind: CaseKind;
  action: SaveAction;
  options: DocumentOption[];
  externalHref: (revision: number) => string;
}) {
  if (item?.externalDocumentVersionId)
    return (
      <section className="card p-5 space-y-3">
        <h2 className="text-lg font-semibold">
          Externe Word-Fassung · V{item.revision} · {caseStatusLabel(item.status)}
        </h2>
        <p>
          Die vollständige Word-Datei ist diese Fassung. Frühere Strukturantworten werden nicht als
          aktualisierte Word-Inhalte dargestellt. Änderungen erfolgen durch erneuten Word-Reimport.
        </p>
        <a className="btn-secondary" href={externalHref(item.revision)}>
          Gebundene Word-Datei zur Prüfung herunterladen
        </a>
      </section>
    );
  // Nach der Neuanlage wechselt die Seite auf den angelegten Vorgang (`record`).
  return (
    <SavedMessageScope key={clientId + ':' + kind} record={item?.id}>
      <ClientAssistanceForm
        key={item ? item.id + ':' + item.revision : 'neu'}
        clientId={clientId}
        kind={kind}
        action={action}
        sourceOptions={options}
        item={
          item
            ? {
                ...item,
                answers: item.answers as Record<string, string>,
                schemaSnapshot: item.schemaSnapshot as {
                  fields: Array<{ key: string; label: string; type?: string; required?: boolean }>;
                },
              }
            : undefined
        }
      />
    </SavedMessageScope>
  );
}

/** `identity` bindet das Formular an Vorgang, Mandat, Art und Fassung. */
function CaseReview({
  item,
  identity,
  action,
}: {
  item: OpenCase;
  identity: ReactNode;
  action: FormAction;
}) {
  return (
    <section className="card p-5">
      <h2 className="font-semibold mb-3">Prüfung dieser Fassung</h2>
      {/* Vorgang am Formular, Fassung an den Feldern: So bleibt die Rückmeldung
          nach dem Speichern stehen, eine Eingabe aber nie an einer anderen Fassung. */}
      <ActionForm
        key={item.id}
        dataAction={action}
        submitLabel="Prüfentscheidung protokollieren"
        successMessage="Gespeichert."
        refreshOnSuccess
        className="space-y-3"
      >
        <Fragment key={item.revision}>
          {identity}
          <label className="block">
            Entscheidung
            <select className="input w-full" name="decision">
              {item.status === 'SUBMITTED' && <option value="REVIEWED">Fassung geprüft</option>}
              <option value="RETURNED">Korrektur anfordern</option>
            </select>
          </label>
          <label className="block">
            Prüfvermerk
            <textarea
              className="input w-full"
              name="note"
              minLength={1}
              maxLength={5000}
              required
            />
          </label>
          <label className="flex gap-2">
            <input type="checkbox" name="confirmed" required />
            Ich habe die konkrete Fassung einschließlich gebundener Unterlagen geprüft; offene
            Punkte sind im Vermerk benannt.
          </label>
        </Fragment>
      </ActionForm>
    </section>
  );
}

function WordReimport({
  item,
  identity,
  action,
  options,
}: {
  item: OpenCase;
  identity: ReactNode;
  action: FormAction;
  options: DocumentOption[];
}) {
  return (
    <section className="card p-5 space-y-3">
      <h2 className="font-semibold">Extern bearbeitete Word-Datei als neue Fassung</h2>
      <p className="text-sm">
        Bearbeitete DOCX zuerst im Bereich Dokumente hochladen. Die unveränderte Originaldatei
        bleibt erhalten. Der Reimport fordert erneut eine menschliche Prüfung an.
      </p>
      <ActionForm
        key={item.id}
        dataAction={action}
        submitLabel="Neue Word-Fassung einreichen"
        successMessage="Gespeichert."
        refreshOnSuccess
        className="space-y-3"
      >
        <Fragment key={item.revision}>
          {identity}
          <label className="block">
            Geprüfte Word-Datei
            <select name="documentVersionId" required className="input w-full" defaultValue="">
              <option value="">Dateifassung auswählen</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex gap-2">
            <input type="checkbox" name="confirmed" required />
            Diese Datei enthält die neue Fassung; frühere Prüfentscheidungen werden nicht
            übernommen.
          </label>
        </Fragment>
      </ActionForm>
    </section>
  );
}

export async function AssistancePage({
  surface,
  search,
  saveAction,
  reviewAction,
  archiveAction,
  reimportAction,
}: {
  surface: Surface;
  search: Record<string, string | undefined>;
  saveAction: SaveAction;
  reviewAction?: FormAction;
  archiveAction: FormAction;
  reimportAction: FormAction;
}) {
  const guard = surface === 'staff' ? await staffActionGuard() : await portalActionGuard();
  if (!guard.ok) redirect(await loginPath(surface));
  const modules = await readModules(guard.ctx);
  const kinds = CASE_KINDS.filter((kind) => modules[caseModule(kind)]);
  if (!kinds.length) notFound();
  const kind = selectedCaseKind(kinds, search.kind);
  const clientId = assistanceClientId(guard, search.clientId);
  const prefix = '/' + surface + '/client-assistance';
  if (!clientId) {
    if (!('staffId' in guard)) notFound();
    // Nur die Existenz prüfen; die Auswahl sucht serverseitig (früher: die
    // ersten 500 Mandanten, alle weiteren waren hier nicht erreichbar).
    const hasClients = await withTenantContext(guard.ctx, (tx) =>
      hasClientPickerOptionTx(tx, guard.session, ASSISTANCE_CLIENT_FILTERS),
    );
    return (
      <AssistanceClientSelection
        hasClients={hasClients}
        canCreateClient={hasStaffPermission(guard.session, 'CLIENT_CREATE')}
        prefix={prefix}
      />
    );
  }
  const cases = await openCases(surface, kind, clientId, search);
  if ('error' in cases)
    return (
      <p role="alert" className="alert-error-sm">
        {cases.error}
      </p>
    );
  const { selected } = cases;
  if (search.id && !selected) notFound();
  const documentTitle = searchTerm(search.documents);
  const { choices, history } = await withAssistance(surface, kind, clientId, async (tx) => ({
    choices: choosesDocument(kind, selected)
      ? await loadDocumentChoices(
          tx,
          { surface, tenantId: guard.ctx.tenantId, clientId, kind },
          documentTitle,
        )
      : null,
    history: await loadVersions(tx, selected?.id, search.versions),
  }));
  const caseQs = (id?: string, page = 1) =>
    new URLSearchParams({
      clientId,
      kind,
      ...(id ? { id } : {}),
      ...(page > 1 ? { page: String(page) } : {}),
    });
  const documentOptions = (choices?.rows ?? []).map((v) => ({
    id: v.id,
    title: v.document.title + ' · Version ' + v.versionNo,
  }));
  const href = (revision: number, format: string, outputId?: string) =>
    '/api/' +
    surface +
    '/client-assistance/' +
    selected!.id +
    '?clientId=' +
    clientId +
    '&kind=' +
    kind +
    '&revision=' +
    revision +
    '&format=' +
    format +
    (outputId ? '&outputId=' + outputId : '');
  const identity = (revision: number) => (
    <>
      <input type="hidden" name="id" value={selected!.id} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="revision" value={revision} />
    </>
  );
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <h1 className="text-2xl font-bold">Mandanten-Assistenten</h1>
      <nav className="flex flex-wrap gap-3">
        {kinds.map((k) => (
          <Link
            key={k}
            href={prefix + '?clientId=' + clientId + '&kind=' + k}
            className="btn-secondary"
          >
            {CASE_DEFINITIONS[k].title}
          </Link>
        ))}
      </nav>
      <div className="grid gap-8 md:grid-cols-[1fr_2fr]">
        <CaseList
          cases={cases}
          prefix={prefix}
          newHref={prefix + '?clientId=' + clientId + '&kind=' + kind}
          caseQs={caseQs}
        />
        <section className="min-w-0 space-y-6">
          {choices && (
            <DocumentSearch
              key={documentTitle}
              action={prefix}
              params={caseQs(selected?.id, cases.page)}
              title={documentTitle}
              choices={choices}
            />
          )}
          <CaseContent
            item={selected}
            clientId={clientId}
            kind={kind}
            action={saveAction}
            options={documentOptions}
            externalHref={(revision) => href(revision, 'external')}
          />
          {selected && (
            <>
              {selected.reviewNote && (
                <p className="border-l-4 pl-4 whitespace-pre-wrap">
                  Prüfvermerk: {selected.reviewNote}
                </p>
              )}
              {reviewAction && ['SUBMITTED', 'REVIEWED'].includes(selected.status) && (
                <CaseReview
                  item={selected}
                  identity={identity(selected.revision)}
                  action={reviewAction}
                />
              )}
              {kind === 'PROCEDURE' && (
                <WordReimport
                  item={selected}
                  identity={identity(selected.revision)}
                  action={reimportAction}
                  options={documentOptions}
                />
              )}
              <h2 className="text-lg font-semibold">
                Fassungen, Prüfverlauf und abgelegte Ausgaben
              </h2>
              <p className="text-sm">
                Ausgaben werden aus einem festen Snapshot geschützt abgelegt. Technische
                Produktklasse:{' '}
                {kind === 'PROCEDURE' ? 'Steuerunterlage / 10 Jahre' : 'Buchungsbeleg / 8 Jahre'} ab
                dem Jahr der Fassung. Fachliche Einordnung, Fristbeginn und längere
                Aufbewahrungsgründe bleiben gesondert zu prüfen. Ein Entwurf oder Prüfvermerk ist
                keine automatische steuerliche Anerkennung.
              </p>
              {history.rows.map((row) => {
                let snapshot;
                try {
                  snapshot = checkedAssistanceSnapshot(row.snapshot, row.snapshotHash);
                } catch {
                  return (
                    <p key={row.id}>
                      Fassung {row.revision}: kein vollständiger Ausgabesnapshot vorhanden.
                    </p>
                  );
                }
                return (
                  <details
                    key={row.id}
                    open={row.revision === selected.revision}
                    className="card p-5 space-y-3"
                  >
                    <summary className="font-semibold">
                      V{row.revision} · {caseStatusLabel(row.status)} ·{' '}
                      {fmtDateShort(row.occurredAt)} ·{' '}
                      {row.actorType === 'STAFF' ? 'Kanzlei' : 'Portal'}
                    </summary>
                    <p className="text-xs break-all">Snapshot SHA-256: {row.snapshotHash}</p>
                    {snapshot.reviewNote && (
                      <p className="whitespace-pre-wrap">Prüfvermerk: {snapshot.reviewNote}</p>
                    )}
                    <div className="flex flex-wrap gap-3">
                      {snapshot.sourceVersionId && (
                        <a className="underline" href={href(row.revision, 'original')}>
                          Originalbeleg dieser Fassung
                        </a>
                      )}
                      {snapshot.externalVersionId && (
                        <a className="underline" href={href(row.revision, 'external')}>
                          Word-Original dieser Fassung
                        </a>
                      )}
                    </div>
                    {!snapshot.externalVersionId && (
                      <dl className="text-sm space-y-2">
                        {snapshot.schema.fields.map((f) => (
                          <div key={f.key}>
                            <dt className="font-medium">{f.label}</dt>
                            <dd className="whitespace-pre-wrap">
                              {caseAnswerText(f, snapshot.answers) || 'Offen / nicht angegeben'}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    <ul className="space-y-2">
                      {row.outputs
                        .filter(
                          (o) =>
                            surface === 'staff' ||
                            o.createdBy === guard.ctx.actorId ||
                            o.documentVersion?.document.sharedWithClientAt,
                        )
                        .map((o) => (
                          <li key={o.id}>
                            {o.format === 'merged'
                              ? 'Kombinierte PDF-Ansicht'
                              : o.format === 'pdf' && snapshot.externalVersionId
                                ? 'Prüfprotokoll PDF'
                                : o.format.toUpperCase()}{' '}
                            · {outputStatus(o)} · {o.generatorVersion}
                            {o.status === 'READY' && (
                              <>
                                {' '}
                                ·{' '}
                                <a className="underline" href={href(row.revision, o.format, o.id)}>
                                  Datei herunterladen
                                </a>{' '}
                                ·{' '}
                                <a
                                  className="underline"
                                  href={href(row.revision, 'manifest', o.id)}
                                >
                                  Manifest / Hashes
                                </a>
                                {surface === 'staff' &&
                                  !o.documentVersion?.document.sharedWithClientAt && (
                                    <span> · noch nicht im Portal freigegeben</span>
                                  )}
                              </>
                            )}
                          </li>
                        ))}
                    </ul>
                    <ActionForm
                      dataAction={archiveAction}
                      submitLabel="Ausgabe ablegen / fortsetzen"
                      successMessage="Gespeichert."
                      refreshOnSuccess
                      className="space-y-3"
                    >
                      {identity(row.revision)}
                      <label className="block">
                        Format
                        <select className="input w-full" name="format">
                          <option value="pdf">
                            {snapshot.externalVersionId
                              ? 'Prüfprotokoll PDF (keine Word-Konvertierung)'
                              : 'PDF'}
                          </option>
                          {kind === 'PROCEDURE' && (
                            <option value="docx">
                              {snapshot.externalVersionId
                                ? 'Exakte externe Word-Fassung archivieren'
                                : 'Bearbeitbares Word-Dokument'}
                            </option>
                          )}
                          {kind === 'BEWIRTUNG' && snapshot.sourceVersionId && (
                            <option value="merged">
                              Original und Ergänzung als kombinierte PDF-Ansicht
                            </option>
                          )}
                        </select>
                      </label>
                      {surface === 'staff' && (
                        <label className="flex gap-2">
                          <input type="checkbox" name="shareWithClient" />
                          Diese Ausgabe ausdrücklich für den Mandanten im Portal freigeben
                        </label>
                      )}
                    </ActionForm>
                  </details>
                );
              })}
              {history.total > VERSIONS_PER_PAGE && (
                <OffsetPagination
                  basePath={prefix}
                  baseQs={caseQs(selected.id, cases.page)}
                  page={history.page}
                  pageSize={VERSIONS_PER_PAGE}
                  totalCount={history.total}
                  pageParam="versions"
                />
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
