'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Download, FileCheck, FileSearch, Loader2, Pencil, X } from 'lucide-react';
import { GWG_ID_DOCUMENT_TYPE_LABELS } from '@taxtronik/gwg/id-document-labels';
import {
  extendIdentityDocumentSetAction,
  updateIdDocumentsAction,
  type IdentitySetFilesResult,
} from './id-document-actions';
import { RemoveEvidenceLinkButton } from './remove-evidence-link-button';
import { SelectCurrentIdentitySetButton } from './select-current-identity-set-button';
import { type ActionResult } from './actions';
import type { SavedIdentityDocumentSet } from '@/server/gwg/identity-document-confirmation';
import {
  identitySubjectText,
  selectableIdentitySubjectOptions,
  type IdentitySubjectOption,
} from '@/server/gwg/identity-subject';
import { DocumentPreviewButton } from '@/components/document-preview';
import { DocumentUploadButton } from '@/components/document-upload-button';
import { SavedIdentityViews } from '@/components/gwg/saved-identity-views';
import { berlinYmd } from '@/lib/fmt';
import type { IdentityViewport } from '@/lib/gwg/identity-viewport';
import { Modal } from '@/components/ui/modal';
import {
  useUnlinkedGwgDocumentSearch,
  type SelectableGwgDocument,
} from './use-gwg-document-search';
import {
  ShownIdentitySetsField,
  useGwgIdentitySubjects,
  useIdentityReview,
} from './identity-subjects-context';
import { useGwgEditState } from './edit-state-context';
import { AddIdDocumentForm } from './add-id-doc-form';
import {
  identityReviewHasOpenInput,
  identityReviewHasUnsavedChanges,
  identityReviewSubjects,
  openIdentityReview,
  storedIdentitySet,
  type IdentityReviewDocument,
  type IdentityReviewEditableFields,
  type IdentityReviewGroup,
  type IdentityReviewState,
  type StoredIdentitySet,
} from './identity-review-state';
import type { OwnIdentitySet } from './own-identity-sets';
import { useGwgActionForm } from './conflict-notice';
import { ownToggle } from './details-toggle';
import { DiscardedIdentityInput } from './discarded-identity-input';
import { shownRecord } from './record-draft';
import { useUncovered } from './uncover';
import { GwgCheckFields } from './shown-check';

interface IdentitySetFileCandidate {
  key: string;
  sourceDocumentSetId: string | null;
  documents: SelectableGwgDocument[];
}

function isPreviewWaiting({
  active,
  inViewport,
  url,
  error,
  hasSavedViews,
}: {
  active: boolean;
  inViewport: boolean;
  url: string | null;
  error: string | null;
  hasSavedViews: boolean;
}) {
  return active && inViewport && !url && !error && !hasSavedViews;
}

function InlineEvidence({
  document,
  label,
  active,
  removeControl,
  clientId,
  checkId,
  views = [],
}: {
  document: NonNullable<IdentityReviewDocument['document']>;
  label: string | null;
  active: boolean;
  removeControl?: ReactNode;
  clientId: string;
  checkId: string;
  views?: IdentityViewport[];
}) {
  const hasSavedViews = views.length > 0;
  const [url, setUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inViewport, setInViewport] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!active || !element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setInViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    if (!active || !inViewport || url || error || hasSavedViews) return;
    let cancelled = false;
    void fetch(`/api/staff/documents/${document.id}/preview-url`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as { url: string; mimeType: string };
      })
      .then((result) => {
        if (cancelled) return;
        setUrl(result.url);
        setMimeType(result.mimeType);
      })
      .catch(() => {
        if (!cancelled) setError('Vorschau konnte nicht geladen werden.');
      });
    return () => {
      cancelled = true;
    };
  }, [active, document.id, error, hasSavedViews, inViewport, url]);

  const loading = isPreviewWaiting({ active, inViewport, url, error, hasSavedViews });
  const isImage = mimeType?.startsWith('image/');
  const isPdf = mimeType === 'application/pdf' || mimeType?.endsWith('pdf');

  return (
    <div
      ref={containerRef}
      // dark:bg-gray-900 statt gray-950: gray-950 ist exakt der Seitenhintergrund —
      // ein (noch) leerer Vorschau-Frame las sich im Dark Mode als "leere Seite".
      className="overflow-hidden rounded-md border border-default bg-gray-100 dark:bg-gray-900"
    >
      <div className="flex items-center justify-between border-b border-default bg-surface px-3 py-2">
        <div className="min-w-0">
          {label && <p className="text-[11px] font-semibold text-brand-700">{label}</p>}
          <p className="truncate text-xs font-medium text-primary">{document.title}</p>
        </div>
        <a
          href={`/api/staff/documents/${document.id}/download`}
          className="p-1 text-muted hover:text-primary"
          title="Unverändertes Original herunterladen"
        >
          <Download className="h-4 w-4" />
          <span className="sr-only">Unverändertes Original herunterladen</span>
        </a>
        {removeControl}
      </div>
      <div className="flex min-h-72 items-center justify-center lg:min-h-96">
        {hasSavedViews ? (
          <SavedIdentityViews
            clientId={clientId}
            checkId={checkId}
            documentId={document.id}
            views={views}
            active={active && inViewport}
          />
        ) : (
          <>
            {loading && <Loader2 className="h-6 w-6 animate-spin text-disabled" />}
            {error && (
              <div className="space-y-2 p-4 text-center text-xs text-red-700">
                <p>{error}</p>
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  onClick={() => setError(null)}
                >
                  Vorschau erneut laden
                </button>
              </div>
            )}
            {url && isImage && (
              // eslint-disable-next-line @next/next/no-img-element -- authenticated, short-lived evidence preview URL
              <img
                src={url}
                alt={document.title}
                loading="lazy"
                className="max-h-[65vh] w-full object-contain"
                onError={() => {
                  setUrl(null);
                  setError('Die Vorschau-URL ist abgelaufen oder nicht mehr erreichbar.');
                }}
              />
            )}
            {url && isPdf && (
              <iframe
                src={url}
                title={document.title}
                className="h-[65vh] min-h-96 w-full border-0"
              />
            )}
            {url && !isImage && !isPdf && (
              <a
                href={`/api/staff/documents/${document.id}/download`}
                className="btn-secondary text-xs"
              >
                Vorschau nicht verfügbar — herunterladen
              </a>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Vorder-/Rückseite ergänzen; der Aufrufer zeigt das Formular nur, solange Platz ist. */
function IdentitySetFileManager({
  checkId,
  clientId,
  targetDocumentSetId,
  remaining,
  clientDocuments,
  mergeCandidates,
}: {
  checkId: string;
  clientId: string;
  targetDocumentSetId: string;
  remaining: number;
  clientDocuments: SelectableGwgDocument[];
  mergeCandidates: IdentitySetFileCandidate[];
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [uploadedDocuments, setUploadedDocuments] = useState<SelectableGwgDocument[]>([]);
  const [selectedCandidates, setSelectedCandidates] = useState<IdentitySetFileCandidate[]>([]);
  const router = useRouter();
  const { identitySetsChanged } = useGwgIdentitySubjects();
  const {
    state,
    pending: isPending,
    formProps,
  } = useGwgActionForm<IdentitySetFilesResult>(extendIdentityDocumentSetAction, {
    onResult: (result) => {
      if (!result?.ok) return;
      setSelectedCandidates([]);
      setPickerOpen(false);
      identitySetsChanged(result);
      // Auch wenn „Abbrechen“ das Formular inzwischen geschlossen hat: Gespeichert ist es.
      router.refresh();
    },
  });
  const documentSearch = useUnlinkedGwgDocumentSearch({
    checkId,
    clientId,
    initialDocuments: clientDocuments,
    query,
    enabled: pickerOpen,
  });

  const allCandidates = useMemo(() => {
    const byKey = new Map<string, IdentitySetFileCandidate>();
    for (const candidate of mergeCandidates) {
      if (candidate.sourceDocumentSetId !== targetDocumentSetId) {
        byKey.set(candidate.key, candidate);
      }
    }
    for (const document of [...documentSearch.documents, ...uploadedDocuments]) {
      byKey.set(`document:${document.id}`, {
        key: `document:${document.id}`,
        sourceDocumentSetId: null,
        documents: [document],
      });
    }
    return [...byKey.values()];
  }, [documentSearch.documents, mergeCandidates, targetDocumentSetId, uploadedDocuments]);
  const candidates = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('de-DE');
    return allCandidates.filter(
      (candidate) =>
        !needle ||
        candidate.documents.some((document) =>
          document.title.toLocaleLowerCase('de-DE').includes(needle),
        ),
    );
  }, [allCandidates, query]);
  const selectedDocumentIds = selectedCandidates.flatMap((candidate) =>
    candidate.documents.map((document) => document.id),
  );

  function toggleCandidate(candidate: IdentitySetFileCandidate) {
    if (isPending) return;
    setSelectedCandidates((current) => {
      if (current.some((entry) => entry.key === candidate.key)) {
        return current.filter((entry) => entry.key !== candidate.key);
      }
      const currentCount = current.reduce((sum, entry) => sum + entry.documents.length, 0);
      return currentCount + candidate.documents.length <= remaining
        ? [...current, candidate]
        : current;
    });
  }

  const picker = pickerOpen ? (
    <Modal
      title="Ausweisseiten aus der Akte ergänzen"
      onClose={() => setPickerOpen(false)}
      panelClassName="card flex max-h-[85vh] w-full max-w-4xl flex-col p-0"
      showCloseButton={false}
      closeDisabled={isPending}
    >
      <div className="flex items-center justify-between border-b border-default px-5 py-4">
        <div>
          <h2 className="font-semibold text-primary">Ausweisseiten aus der Akte ergänzen</h2>
          <p className="text-xs text-muted">
            Einzelne Dateien auswählen oder einen offenen Alt-Satz vollständig zusammenführen.
          </p>
        </div>
        <button
          type="button"
          className="modal-close"
          onClick={() => setPickerOpen(false)}
          aria-label="Dateiauswahl schließen"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="border-b border-default p-4">
        <label className="sr-only" htmlFor={`identity-set-search-${targetDocumentSetId}`}>
          Dokumente durchsuchen
        </label>
        <input
          id={`identity-set-search-${targetDocumentSetId}`}
          type="search"
          className="input"
          placeholder="Titel in der gesamten Mandantenakte durchsuchen …"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {candidates.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            {documentSearch.pending ? 'Durchsucht die gesamte Akte …' : 'Keine passende Datei.'}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {candidates.map((candidate) => {
              const selected = selectedCandidates.some((entry) => entry.key === candidate.key);
              const exceedsCapacity = candidate.documents.length > remaining;
              return (
                <li
                  key={candidate.key}
                  className={`rounded-md border p-3 ${selected ? 'border-brand-500 bg-brand-50/40' : 'border-default'}`}
                >
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {candidate.sourceDocumentSetId
                      ? `Offener Ausweissatz · ${candidate.documents.length} Dateien`
                      : 'Noch nicht zugeordnet'}
                  </p>
                  <div className="space-y-2">
                    {candidate.documents.map((document) => (
                      <div key={document.id} className="flex items-center justify-between gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-medium text-primary">
                          {document.title}
                        </p>
                        <DocumentPreviewButton
                          documentId={document.id}
                          documentTitle={document.title}
                        />
                      </div>
                    ))}
                  </div>
                  {candidate.sourceDocumentSetId && (
                    <p className="mt-2 text-xs text-muted">
                      Alle Seiten dieses offenen Satzes werden gemeinsam übernommen.
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn-secondary mt-3 w-full text-xs"
                    onClick={() => toggleCandidate(candidate)}
                    disabled={
                      isPending ||
                      (!selected &&
                        (exceedsCapacity ||
                          selectedDocumentIds.length + candidate.documents.length > remaining))
                    }
                  >
                    {selected ? 'Aus Auswahl entfernen' : 'Zum Ausweissatz hinzufügen'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 space-y-1 text-xs text-muted">
          {documentSearch.pending && (
            <p className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Gesamte Mandantenakte wird durchsucht
              …
            </p>
          )}
          {documentSearch.normalizedQuery.length < 2 && (
            <p>
              Gezeigt werden offene Alt-Sätze und die neuesten Belege. Ab zwei Zeichen wird die
              gesamte Akte durchsucht.
            </p>
          )}
          {documentSearch.limited && (
            <p>Mehr als 50 Treffer — bitte den Suchbegriff weiter eingrenzen.</p>
          )}
          {documentSearch.error && <p className="text-red-700">{documentSearch.error}</p>}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-default px-5 py-3">
        <p className="text-xs text-muted">
          {selectedDocumentIds.length} von {remaining} möglichen Dateien ausgewählt
        </p>
        <button
          type="button"
          className="btn-primary text-xs"
          onClick={() => setPickerOpen(false)}
          disabled={selectedDocumentIds.length === 0}
        >
          Auswahl übernehmen
        </button>
      </div>
    </Modal>
  ) : null;

  return (
    <div className="rounded-md border border-default bg-surface-raised p-3">
      <p className="text-sm font-medium text-primary">Vorder-/Rückseite ergänzen</p>
      <p className="mt-1 text-xs text-muted">
        Direkt hier eine vorhandene Datei bzw. einen offenen Alt-Satz auswählen oder eine weitere
        Seite hochladen. Danach wird der komplette Satz erneut bestätigt.
      </p>
      <form {...formProps} className="mt-3 space-y-3">
        <GwgCheckFields checkId={checkId} clientId={clientId} />
        <input type="hidden" name="targetDocumentSetId" value={targetDocumentSetId} />
        <ShownIdentitySetsField />
        {selectedDocumentIds.map((documentId) => (
          <input key={documentId} type="hidden" name="documentIds" value={documentId} />
        ))}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setPickerOpen(true)}
            disabled={isPending}
          >
            <FileSearch className="h-3.5 w-3.5" /> Aus Akte auswählen
          </button>
          <DocumentUploadButton
            clientId={clientId}
            defaultClassification="GWG_EVIDENCE"
            requiredTier="GWG"
            buttonLabel="Weitere Ausweisseite hochladen"
            buttonClassName="btn-secondary text-xs"
            disabled={isPending || selectedDocumentIds.length >= remaining}
            onUploaded={(document) => {
              const uploaded = { ...document, createdAt: new Date().toISOString() };
              const key = `document:${uploaded.id}`;
              setUploadedDocuments((current) => [...current, uploaded]);
              setSelectedCandidates((current) =>
                current.some((candidate) => candidate.key === key)
                  ? current
                  : [...current, { key, sourceDocumentSetId: null, documents: [uploaded] }],
              );
            }}
          />
        </div>

        {selectedCandidates.length > 0 && (
          <ul className="space-y-1 text-xs text-primary">
            {selectedCandidates.map((candidate) => (
              <li key={candidate.key} className="flex items-center justify-between gap-2">
                <span className="truncate">
                  {candidate.sourceDocumentSetId
                    ? `Offener Satz (${candidate.documents.length} Dateien)`
                    : candidate.documents[0]!.title}
                </span>
                <button
                  type="button"
                  className="text-muted hover:text-primary"
                  onClick={() => toggleCandidate(candidate)}
                  aria-label="Aus Auswahl entfernen"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {state?.error && <div className="alert-error-sm">{state.error}</div>}
        {selectedDocumentIds.length > 0 && (
          <button type="submit" className="btn-primary text-xs" disabled={isPending}>
            {isPending ? 'Fügt hinzu …' : 'Auswahl zum Ausweissatz hinzufügen'}
          </button>
        )}
      </form>
      {picker}
    </div>
  );
}

function IdentityReviewSummary({
  confirmed,
  grandfathered,
  expired,
  displayedType,
  displayedOwnerName,
  displayedNumber,
  attachedDocuments,
  expanded,
}: {
  confirmed: boolean;
  grandfathered: boolean;
  expired: boolean;
  displayedType: IdentityReviewDocument['type'];
  displayedOwnerName: string;
  displayedNumber: string;
  attachedDocuments: readonly unknown[];
  expanded: boolean;
}) {
  return (
    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
      <FileCheck className={confirmed ? 'h-5 w-5 text-green-600' : 'h-5 w-5 text-amber-600'} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-primary">
            {GWG_ID_DOCUMENT_TYPE_LABELS[displayedType]}
          </span>
          <span className={confirmed ? 'badge-green' : 'badge-yellow'}>
            {grandfathered
              ? 'Bestandsnachweis'
              : confirmed
                ? 'Angaben bestätigt'
                : expired
                  ? 'Ausweis abgelaufen'
                  : 'Prüfung offen'}
          </span>
        </div>
        <p className="truncate text-xs text-muted">
          {displayedOwnerName || 'Person noch nicht zugeordnet'}
          {displayedNumber ? ` · Nr. ${displayedNumber}` : ''} · {attachedDocuments.length}{' '}
          {attachedDocuments.length === 1 ? 'Datei' : 'Dateien'}
        </p>
      </div>
      <span className="text-xs text-brand-700">{expanded ? 'Zuklappen' : 'Ausweis prüfen'}</span>
      <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" />
    </summary>
  );
}

function IdentityReviewNotices({
  grandfathered,
  invalidated,
  editing,
  hasCompetingActiveSets,
  attachedDocuments,
  group,
  checkId,
  clientId,
}: {
  grandfathered: boolean;
  invalidated: boolean;
  editing: boolean;
  hasCompetingActiveSets: boolean;
  attachedDocuments: readonly unknown[];
  group: IdentityReviewGroup;
  checkId: string;
  clientId: string;
}) {
  return (
    <>
      {grandfathered && (
        <div className="alert-info-sm">
          Dieser verifizierte Bestandsnachweis stammt aus der Zeit vor der technischen
          1:1-Personenzuordnung. Er bleibt für die abgeschlossene Altprüfung gültig; bei der
          nächsten Prüfung wird die konkrete Person verbindlich neu zugeordnet.
        </div>
      )}
      {invalidated && (
        <div className="alert-info-sm">
          Die zugeordnete Person oder die Dateien wurden geändert. Die Ausweisdaten bleiben
          sichtbar, müssen aber mit dem aktuellen Stand bestätigt werden.
        </div>
      )}
      {editing && hasCompetingActiveSets && (
        <div className="alert-error-sm space-y-2">
          <p>
            Für diese Person sind mehrere Ausweissätze aktiv. Wählen Sie den tatsächlich aktuellen
            Ausweis; die übrigen bleiben anschließend unter „Alte Ausweise“ einsehbar.
          </p>
          <SelectCurrentIdentitySetButton
            checkId={checkId}
            clientId={clientId}
            documentSetId={group.documentSetId}
          />
        </div>
      )}
      {attachedDocuments.length < group.documents.length && (
        <div className="alert-error-sm space-y-2">
          <p>
            Mindestens eine Datei dieses Ausweissatzes ist nicht mehr verfügbar. Bitte einen neuen
            vollständigen Ausweissatz zuordnen.
          </p>
          {editing &&
            group.documents
              .filter((entry) => !entry.document)
              .map((entry) => (
                <div key={entry.id} className="flex items-center gap-2">
                  <span className="text-xs">Nicht verfügbare Zuordnung</span>
                  <RemoveEvidenceLinkButton
                    checkId={checkId}
                    clientId={clientId}
                    gwgIdDocumentId={entry.id}
                  />
                </div>
              ))}
        </div>
      )}
    </>
  );
}

function IdentityReviewMetadata({
  displayedType,
  displayedNumber,
  fields,
  displayedExpiryDate,
  displayedOwnerName,
}: {
  displayedType: IdentityReviewDocument['type'];
  displayedNumber: string;
  fields: IdentityReviewEditableFields;
  displayedExpiryDate: string;
  displayedOwnerName: string;
}) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <dt className="text-xs text-muted">Ausweistyp</dt>
        <dd className="text-sm font-medium text-primary">
          {GWG_ID_DOCUMENT_TYPE_LABELS[displayedType]}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Ausweisnummer</dt>
        <dd className="text-sm font-medium text-primary">{displayedNumber || '—'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Ausstellende Behörde</dt>
        <dd className="text-sm font-medium text-primary">{fields.issuedBy || '—'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Ausgestellt am</dt>
        <dd className="text-sm font-medium text-primary">{fields.issueDate || '—'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Gültig bis</dt>
        <dd className="text-sm font-medium text-primary">{displayedExpiryDate || '—'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Zugeordnete Person</dt>
        <dd className="text-sm font-medium text-primary">{displayedOwnerName || '—'}</dd>
      </div>
    </dl>
  );
}

function IdentityReviewFields({
  group,
  first,
  fields,
  patchFields,
  isPending,
  subjectOptions,
  selectedSubjectKey,
  selectSubject,
  personRemoved,
  duplicateRoleNames,
}: {
  group: IdentityReviewGroup;
  first: IdentityReviewDocument;
  fields: IdentityReviewEditableFields;
  patchFields: (patch: Partial<IdentityReviewEditableFields>) => void;
  isPending: boolean;
  subjectOptions: IdentitySubjectOption[];
  selectedSubjectKey: string;
  selectSubject: (key: string) => void;
  /** Die hier gewählte Person ist inzwischen nicht mehr erfasst. */
  personRemoved: boolean;
  duplicateRoleNames: Set<string>;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`identity-type-${group.key}`}>
            Ausweistyp
          </label>
          <select
            id={`identity-type-${group.key}`}
            name="type"
            className="input"
            value={fields.type}
            onChange={(event) =>
              patchFields({
                type: event.target.value as 'PERSONALAUSWEIS' | 'REISEPASS',
              })
            }
            disabled={isPending}
          >
            <option value="PERSONALAUSWEIS">Personalausweis</option>
            <option value="REISEPASS">Reisepass</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`identity-subject-${group.key}`}>
            Identifizierte Person
          </label>
          <select
            id={`identity-subject-${group.key}`}
            name="subjectKey"
            className="input"
            value={selectedSubjectKey}
            onChange={(event) => selectSubject(event.target.value)}
            required
            disabled={isPending}
          >
            <option value="" disabled>
              — erfasste Person auswählen —
            </option>
            {subjectOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {identitySubjectText(option)}
              </option>
            ))}
          </select>
          {!selectedSubjectKey && (
            <p className="mt-1 text-xs text-amber-700">
              {personRemoved
                ? 'Die gewählte Person ist nicht mehr erfasst.'
                : `Der bisherige Anzeigewert „${first.ownerName}“ besitzt noch keine bestätigte 1:1-Zuordnung.`}{' '}
              Bitte die konkrete Person auswählen.
            </p>
          )}
          {duplicateRoleNames.size > 0 && (
            <p className="mt-1 rounded border border-blue-200 bg-blue-50 p-2 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
              Gleichnamige Einträge in verschiedenen Rollen sind nicht automatisch zwei Personen.
              Wählen Sie bewusst die Rollen-Zuordnung: Für den Vertretungsnachweis muss der Eintrag
              „vertretungsberechtigt“ gewählt werden; Geburtsdatum und Eintragsnummer unterscheiden
              echte Namensdopplungen.
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`identity-number-${group.key}`}>
            Ausweisnummer
          </label>
          <input
            id={`identity-number-${group.key}`}
            name="number"
            className="input"
            value={fields.number}
            onChange={(event) => patchFields({ number: event.target.value })}
            required
            maxLength={100}
            disabled={isPending}
          />
        </div>
        <div>
          <label className="label" htmlFor={`identity-issue-date-${group.key}`}>
            Ausgestellt am
          </label>
          <input
            id={`identity-issue-date-${group.key}`}
            name="issueDate"
            type="date"
            className="input"
            value={fields.issueDate}
            onChange={(event) => patchFields({ issueDate: event.target.value })}
            required
            disabled={isPending}
          />
        </div>
        <div>
          <label className="label" htmlFor={`identity-expiry-date-${group.key}`}>
            Gültig bis
          </label>
          <input
            id={`identity-expiry-date-${group.key}`}
            name="expiryDate"
            type="date"
            className="input"
            value={fields.expiryDate}
            onChange={(event) => patchFields({ expiryDate: event.target.value })}
            required
            disabled={isPending}
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor={`identity-issued-by-${group.key}`}>
          Ausstellende Behörde
        </label>
        <input
          id={`identity-issued-by-${group.key}`}
          name="issuedBy"
          className="input"
          value={fields.issuedBy}
          onChange={(event) => patchFields({ issuedBy: event.target.value })}
          required
          maxLength={200}
          disabled={isPending}
        />
      </div>
    </>
  );
}

type IdentityReviewResult = ActionResult & {
  reviewReset?: boolean;
  revision?: string;
  savedAt?: number;
  saved?: SavedIdentityDocumentSet;
  verified?: boolean;
  unchanged?: boolean;
};

function savedReviewText(state: IdentityReviewResult): string {
  if (state.verified) return 'Ausweisangaben wurden als geprüft markiert.';
  return state.unchanged
    ? 'Die Ausweisangaben sind unverändert; der bisherige Prüfstand gilt weiter.'
    : 'Ausweisangaben wurden gespeichert. Die Prüfung muss separat bestätigt werden.';
}

/** Eine Erfolgsmeldung gilt nur, solange der angezeigte Stand noch der bestätigte ist. */
function IdentityReviewFeedback({
  state,
  rejection,
  holds,
}: {
  state: IdentityReviewResult | null;
  /** Grund der letzten Abweisung; er folgt dem Ausweis und endet mit einem fremden Stand. */
  rejection: string | null;
  holds: boolean;
}) {
  // Die Meldung zu einer fremden Änderung dagegen gehört zum nachgeladenen Stand.
  const error = state?.errorCode === 'CONFLICT' ? state.error : rejection;
  return (
    <>
      {error && <div className="alert-error-sm">{error}</div>}
      {state?.ok && holds && <div className="alert-success-sm">{savedReviewText(state)}</div>}
    </>
  );
}

/** Angezeigter Stand der Karte; eine abgeschlossene Prüfung zeigt nur Gespeichertes. */
function shownIdentityReview(input: {
  disabled: boolean;
  stored: StoredIdentitySet;
  review: IdentityReviewState;
  own: OwnIdentitySet | undefined;
  state: IdentityReviewResult | null;
  subjects: IdentitySubjectOption[];
}) {
  const { stored, state, subjects } = input;
  const review = input.disabled ? openIdentityReview(stored) : input.review;
  const { revision } = review.draft;
  const shown = {
    review,
    fields: shownRecord(review.draft),
    ...identityReviewSubjects(review, subjects),
  };
  if (input.disabled) {
    return {
      ...shown,
      feedback: null,
      invalidated: false,
      hasUnsavedChanges: false,
      savedHolds: false,
      selectedKey: '',
      expectedRevision: revision,
    };
  }
  const invalidated = input.own?.reconfirm === true;
  const hasUnsavedChanges = identityReviewHasUnsavedChanges(review, subjects);
  return {
    ...shown,
    feedback: state,
    invalidated,
    hasUnsavedChanges,
    savedHolds: !invalidated && !hasUnsavedChanges && state?.revision === revision,
    expectedRevision: input.own?.revision ?? revision,
  };
}

/** Von der Seite gezeigte Bestätigung; sie gilt nur für genau den angezeigten Stand. */
function isStoredConfirmation(group: IdentityReviewGroup): boolean {
  const first = group.documents[0]!;
  return group.documents.every(
    (entry) =>
      entry.document !== null &&
      entry.verifiedAt !== null &&
      entry.identityAssignmentConfirmedAt !== null &&
      entry.identityAssignmentConfirmedBy !== null &&
      Boolean(entry.number?.trim()) &&
      Boolean(entry.issuedBy?.trim()) &&
      entry.issueDate !== null &&
      entry.expiryDate !== null &&
      entry.type === first.type &&
      entry.number === first.number &&
      entry.issuedBy === first.issuedBy &&
      entry.issueDate === first.issueDate &&
      entry.expiryDate === first.expiryDate,
  );
}

function canConfirmIdentityReview(input: {
  /** Bestätigen lässt sich nur, was die Karte zeigt. */
  filesOutdated: boolean;
  hasUnsavedChanges: boolean;
  confirmed: boolean;
  expired: boolean;
  hasCompetingActiveSets: boolean;
  attachedCount: number;
  totalCount: number;
  selectedSubjectKey: string;
  fields: IdentityReviewEditableFields;
}) {
  return (
    !input.filesOutdated &&
    !input.hasUnsavedChanges &&
    !input.confirmed &&
    !input.expired &&
    !input.hasCompetingActiveSets &&
    input.attachedCount > 0 &&
    input.attachedCount === input.totalCount &&
    Boolean(input.selectedSubjectKey) &&
    Boolean(input.fields.number.trim()) &&
    Boolean(input.fields.issuedBy.trim()) &&
    Boolean(input.fields.issueDate) &&
    Boolean(input.fields.expiryDate)
  );
}

function useReviewExpansion(initiallyOpen: boolean, disabled: boolean) {
  const [expanded, setExpanded] = useState(initiallyOpen && !disabled);
  const [previousDisabled, setPreviousDisabled] = useState(disabled);
  if (previousDisabled !== disabled) {
    setPreviousDisabled(disabled);
    if (disabled) setExpanded(false);
  }
  return [expanded, setExpanded] as const;
}

function IdentityReviewCard({
  checkId,
  clientId,
  group,
  subjects,
  subjectOptions,
  clientDocuments,
  mergeCandidates,
  grandfathered,
  disabled,
  reviewMode,
  hasCompetingActiveSets,
  historicalEvidence,
}: {
  checkId: string;
  clientId: string;
  group: IdentityReviewGroup;
  /** Alle erfassten Rollen; `subjectOptions` enthält je Person die auswählbare. */
  subjects: IdentitySubjectOption[];
  subjectOptions: IdentitySubjectOption[];
  clientDocuments: SelectableGwgDocument[];
  mergeCandidates: IdentitySetFileCandidate[];
  grandfathered: boolean;
  disabled: boolean;
  reviewMode: boolean;
  hasCompetingActiveSets: boolean;
  historicalEvidence?: ReactNode;
}) {
  const { markDraft } = useGwgEditState();
  const router = useRouter();
  const {
    ownIdentitySets,
    identityReviewSaved,
    identityReviewRejected,
    outdatedIdentitySetFiles,
    patchIdentityFields,
    selectIdentitySubject,
  } = useGwgIdentitySubjects();
  // Das Bestätigungsformular verschwindet mit einem fremden Stand; die Meldung steht dann
  // weiter in der Karte.
  const card = useRef<HTMLDetailsElement>(null);
  const { documentSetId } = group;
  const first = group.documents[0]!;
  const stored = storedIdentitySet(group);
  const own = ownIdentitySets[documentSetId];
  const review = useIdentityReview(documentSetId, stored);
  // Wechselt der Ausweis mit seiner Person den Abschnitt, baut sich die Karte dort neu auf.
  // Offene Eingaben bestehen weiter und sollen auch dort zu sehen sein.
  const [movedWithInput] = useState(() => !disabled && identityReviewHasOpenInput(review));
  const [expanded, setExpanded] = useReviewExpansion(reviewMode || movedWithInput, disabled);
  const [editRequested, setEditing] = useState(movedWithInput);
  const editing = editRequested && !disabled;
  const [replacementOpen, setReplacementOpen] = useState(false);
  const {
    state,
    pending: isPending,
    formProps,
  } = useGwgActionForm<IdentityReviewResult>(updateIdDocumentsAction, {
    afterSuccess: 'keep',
    active: !disabled,
    element: card,
    onResult: (result) => {
      if (!result?.ok) {
        const reported = result?.errorCode === 'CONFLICT';
        identityReviewRejected(documentSetId, (!reported && result?.error) || null);
        return;
      }
      if (result.saved && result.revision) {
        const { saved, revision, verified = false, savedAt = 0 } = result;
        identityReviewSaved(documentSetId, { saved, revision, verified, savedAt });
      }
      if (result.reviewReset) markDraft();
      setExpanded(true);
      setEditing(false);
      setReplacementOpen(false);
      // Die Karte kann den eigenen Erfolgszustand lokal zeigen. Andere
      // Bereiche der GwG-Seite (Entscheidungsgate, Status, Prüfhinweise)
      // benötigen zusätzlich den frischen Serverstand.
      router.refresh();
    },
  });
  // Nach der Entscheidung (VERIFIED/REJECTED/EXPIRED) die Karten einklappen:
  // die im Review-Modus aufgeklappten 65vh-Vorschau-Frames blieben sonst nach
  // dem Verifizieren offen und erzeugten 1–2 Viewport-Höhen scheinbar leeren,
  // scrollbaren Raum am Seitenende.
  const attachedDocuments = group.documents.filter(
    (
      entry,
    ): entry is IdentityReviewDocument & {
      document: NonNullable<IdentityReviewDocument['document']>;
    } => entry.document !== null,
  );
  const shown = shownIdentityReview({ disabled, stored, review, own, state, subjects });
  const { fields, feedback, invalidated, hasUnsavedChanges, savedHolds } = shown;
  const { draft, confirmedRevision, rejection } = shown.review;
  // „Nicht zugeordnete Nachweise“ entsteht oft erst mit dem Umzug und ist dann zugeklappt.
  useUncovered(card, movedWithInput);
  useUncovered(card, rejection);
  const { expectedRevision } = shown;
  const selectedSubjectKey = shown.selectedKey;
  const personNamed = (key: string) => subjectOptions.find((option) => option.key === key);
  const duplicateRoleNames = new Set(
    subjectOptions
      .filter((option, index, all) => {
        const normalizedName = option.name.normalize('NFKC').trim().toLocaleLowerCase('de-DE');
        return all.some(
          (candidate, candidateIndex) =>
            candidateIndex !== index &&
            candidate.kind !== option.kind &&
            candidate.name.normalize('NFKC').trim().toLocaleLowerCase('de-DE') === normalizedName,
        );
      })
      .map((option) => option.name.normalize('NFKC').trim().toLocaleLowerCase('de-DE')),
  );
  const displayedType = fields.type;
  const displayedNumber = fields.number;
  const displayedExpiryDate = fields.expiryDate;
  const expired = Boolean(displayedExpiryDate && displayedExpiryDate < berlinYmd(new Date()));
  const { revision } = draft;
  const confirmedHere =
    !invalidated &&
    shown.storedKey !== '' &&
    (confirmedRevision === revision ||
      (revision === group.revision && isStoredConfirmation(group)));
  const confirmed = grandfathered || (!expired && !hasUnsavedChanges && confirmedHere);
  // Ein bestätigter oder abgeschlossener Nachweis nennt die Person, wie sie geprüft wurde.
  const displayedOwnerName =
    disabled || confirmedHere
      ? draft.stored.ownerName
      : (personNamed(shown.storedKey)?.name ?? draft.stored.ownerName);
  const canConfirmDirectly = canConfirmIdentityReview({
    filesOutdated: outdatedIdentitySetFiles.has(documentSetId),
    hasUnsavedChanges,
    confirmed,
    expired,
    hasCompetingActiveSets,
    attachedCount: attachedDocuments.length,
    totalCount: group.documents.length,
    selectedSubjectKey,
    fields,
  });

  return (
    <details
      ref={card}
      className="group rounded-md border border-default bg-surface"
      open={expanded}
      onToggle={ownToggle(expanded, setExpanded)}
    >
      <IdentityReviewSummary
        confirmed={confirmed}
        grandfathered={grandfathered}
        expired={expired}
        displayedType={displayedType}
        displayedOwnerName={displayedOwnerName}
        displayedNumber={displayedNumber}
        attachedDocuments={attachedDocuments}
        expanded={expanded}
      />

      <div className="space-y-5 border-t border-default p-4">
        <IdentityReviewNotices
          grandfathered={grandfathered}
          invalidated={invalidated}
          editing={editing}
          hasCompetingActiveSets={hasCompetingActiveSets}
          attachedDocuments={attachedDocuments}
          group={group}
          checkId={checkId}
          clientId={clientId}
        />
        <DiscardedIdentityInput
          documentSetId={documentSetId}
          review={shown.review}
          selected={personNamed(selectedSubjectKey)}
        />
        {attachedDocuments.length > 0 ? (
          <div className={`grid gap-4 ${attachedDocuments.length > 1 ? 'xl:grid-cols-2' : ''}`}>
            {attachedDocuments.map((entry) => (
              <InlineEvidence
                key={entry.document.id}
                document={entry.document}
                clientId={clientId}
                checkId={checkId}
                views={entry.viewports}
                label={
                  entry.notes?.startsWith('Vorderseite')
                    ? 'Vorderseite'
                    : entry.notes?.startsWith('Rückseite')
                      ? 'Rückseite'
                      : null
                }
                active={expanded}
                removeControl={
                  editing ? (
                    <RemoveEvidenceLinkButton
                      checkId={checkId}
                      clientId={clientId}
                      gwgIdDocumentId={entry.id}
                    />
                  ) : undefined
                }
              />
            ))}
          </div>
        ) : (
          <div className="text-sm text-muted">Keine Vorschau verfügbar.</div>
        )}

        {!editing && (
          <div className="space-y-4">
            <IdentityReviewMetadata
              displayedType={displayedType}
              displayedNumber={displayedNumber}
              fields={fields}
              displayedExpiryDate={displayedExpiryDate}
              displayedOwnerName={displayedOwnerName}
            />
            <IdentityReviewFeedback state={feedback} rejection={rejection} holds={savedHolds} />
            {hasUnsavedChanges && (
              <p className="text-xs text-amber-700">
                Ungespeicherte Änderungen: Bitte die Angaben zuerst unter „Bearbeiten“ speichern.
              </p>
            )}
            {!disabled && (
              <div className="flex flex-wrap gap-2">
                {canConfirmDirectly && (
                  <form {...formProps}>
                    <GwgCheckFields checkId={checkId} clientId={clientId} />
                    <input type="hidden" name="documentSetId" value={group.documentSetId} />
                    <input type="hidden" name="intent" value="confirm" />
                    <input type="hidden" name="expectedRevision" value={expectedRevision} />
                    <input
                      type="hidden"
                      name="expectedPersonState"
                      value={personNamed(selectedSubjectKey)?.personState ?? ''}
                    />
                    <input type="hidden" name="type" value={fields.type} />
                    <input type="hidden" name="subjectKey" value={selectedSubjectKey} />
                    <input type="hidden" name="number" value={fields.number} />
                    <input type="hidden" name="issuedBy" value={fields.issuedBy} />
                    <input type="hidden" name="issueDate" value={fields.issueDate} />
                    <input type="hidden" name="expiryDate" value={fields.expiryDate} />
                    <button type="submit" className="btn-primary text-xs" disabled={isPending}>
                      {isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileCheck className="h-3.5 w-3.5" />
                      )}
                      {isPending ? 'Prüft …' : 'Als geprüft markieren'}
                    </button>
                  </form>
                )}
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="h-3.5 w-3.5" /> Bearbeiten
                </button>
                {shown.storedKey && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    onClick={() => {
                      setEditing(true);
                      setReplacementOpen(true);
                    }}
                  >
                    Ausweis ersetzen
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {editing &&
          (group.documents.length < 2 ? (
            <IdentitySetFileManager
              checkId={checkId}
              clientId={clientId}
              targetDocumentSetId={group.documentSetId}
              remaining={2 - group.documents.length}
              clientDocuments={clientDocuments}
              mergeCandidates={mergeCandidates}
            />
          ) : (
            <p className="text-xs text-muted">
              Dieser Ausweissatz enthält bereits die maximal zulässigen zwei Dateien.
            </p>
          ))}

        {editing && shown.storedKey && (
          <details
            className="group/replace rounded-md border border-default bg-surface-raised"
            open={replacementOpen}
            onToggle={ownToggle(replacementOpen, setReplacementOpen)}
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-primary">
              Ausweis ersetzen
              <ChevronDown className="h-4 w-4 text-muted transition-transform group-open/replace:rotate-180" />
            </summary>
            <div className="border-t border-default p-3">
              <AddIdDocumentForm
                checkId={checkId}
                clientId={clientId}
                clientDocuments={clientDocuments}
                variant="identity"
                subjectOptions={subjectOptions}
                defaultSubjectKey={shown.storedKey}
                defaultType={displayedType}
                replacement={{ mode: 'set', documentSetId: group.documentSetId }}
              />
            </div>
          </details>
        )}

        {editing && (
          <form {...formProps} className="space-y-4">
            <GwgCheckFields checkId={checkId} clientId={clientId} />
            <input type="hidden" name="documentSetId" value={group.documentSetId} />
            <input type="hidden" name="intent" value="save" />
            <input type="hidden" name="expectedRevision" value={expectedRevision} />

            <IdentityReviewFields
              group={group}
              first={first}
              fields={fields}
              patchFields={(patch) => patchIdentityFields(documentSetId, patch)}
              isPending={isPending}
              subjectOptions={subjectOptions}
              selectedSubjectKey={selectedSubjectKey}
              selectSubject={(key) => selectIdentitySubject(documentSetId, key)}
              personRemoved={review.chosen === ''}
              duplicateRoleNames={duplicateRoleNames}
            />

            <IdentityReviewFeedback state={feedback} rejection={rejection} holds={savedHolds} />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="btn-primary text-sm"
                disabled={
                  isPending ||
                  attachedDocuments.length !== group.documents.length ||
                  subjectOptions.length === 0
                }
              >
                {isPending ? 'Speichert…' : 'Angaben speichern'}
              </button>
              <button
                type="button"
                className="btn-secondary text-sm"
                onClick={() => {
                  setEditing(false);
                  setReplacementOpen(false);
                }}
                disabled={isPending}
              >
                Abbrechen
              </button>
            </div>
          </form>
        )}
        {historicalEvidence}
      </div>
    </details>
  );
}

function EmptyIdentityDocumentReview({
  checkId,
  clientId,
  subjectOptions,
  clientDocuments,
  defaultSubjectKey,
  disabled,
  historicalEvidence,
}: {
  checkId: string;
  clientId: string;
  subjectOptions: IdentitySubjectOption[];
  clientDocuments: SelectableGwgDocument[];
  defaultSubjectKey: string;
  disabled: boolean;
  historicalEvidence?: ReactNode;
}) {
  const [editRequested, setEditing] = useState(false);
  const editing = editRequested && !disabled;
  return (
    <details className="group rounded-md border border-default bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
        <FileCheck className="h-5 w-5 text-amber-600" />
        <div className="min-w-0 flex-1">
          <span className="font-medium text-primary">Personalausweis</span>
          <p className="text-xs text-muted">Noch kein Ausweis zugeordnet.</p>
        </div>
        <span className="badge-yellow">Ausweis fehlt</span>
        <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-default p-4">
        {!editing ? (
          <>
            <p className="text-sm text-muted">Für diese Person liegt noch kein Ausweissatz vor.</p>
            {!disabled && (
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => setEditing(true)}
              >
                <Pencil className="h-3.5 w-3.5" /> Bearbeiten
              </button>
            )}
          </>
        ) : (
          <div className="space-y-3">
            <AddIdDocumentForm
              checkId={checkId}
              clientId={clientId}
              clientDocuments={clientDocuments}
              variant="identity"
              subjectOptions={subjectOptions}
              defaultSubjectKey={defaultSubjectKey}
            />
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setEditing(false)}
            >
              Abbrechen
            </button>
          </div>
        )}
        {historicalEvidence}
      </div>
    </details>
  );
}

export function IdentityDocumentReview({
  checkId,
  clientId,
  groups,
  subjectOptions,
  clientDocuments,
  defaultSubjectKey,
  historicalEvidence,
  grandfathered,
  disabled,
  reviewMode = false,
}: {
  checkId: string;
  clientId: string;
  groups: IdentityReviewGroup[];
  subjectOptions: IdentitySubjectOption[];
  clientDocuments: SelectableGwgDocument[];
  defaultSubjectKey?: string;
  historicalEvidence?: ReactNode;
  grandfathered: boolean;
  disabled: boolean;
  reviewMode?: boolean;
}) {
  const { subjectOptions: allSubjectOptions } = useGwgIdentitySubjects(subjectOptions);
  const availableSubjectOptions = useMemo(
    () => selectableIdentitySubjectOptions(allSubjectOptions),
    [allSubjectOptions],
  );
  if (groups.length === 0) {
    return defaultSubjectKey ? (
      <EmptyIdentityDocumentReview
        // Der Mandant als Person behält in der Folgeprüfung Kennung und Karte. Ein offenes
        // Formular samt Ausweishilfe gehört zur vorigen Prüfung.
        key={checkId}
        checkId={checkId}
        clientId={clientId}
        subjectOptions={availableSubjectOptions}
        clientDocuments={clientDocuments}
        defaultSubjectKey={defaultSubjectKey}
        disabled={disabled}
        historicalEvidence={historicalEvidence}
      />
    ) : (
      <p className="mb-4 text-xs text-disabled">Noch kein Ausweis zugeordnet.</p>
    );
  }
  const mergeCandidates: IdentitySetFileCandidate[] = groups
    .filter(
      (group) =>
        group.documents.length > 0 &&
        group.documents.every(
          (document) =>
            document.document !== null &&
            document.verifiedAt === null &&
            document.identityAssignmentConfirmedAt === null &&
            document.identityAssignmentConfirmedBy === null,
        ),
    )
    .map((group) => ({
      key: `set:${group.documentSetId}`,
      sourceDocumentSetId: group.documentSetId,
      documents: group.documents.map((document) => document.document!),
    }));

  return (
    <div className="mb-4 space-y-3">
      {groups.map((group, index) => (
        <IdentityReviewCard
          // Keep the card mounted across RSC revalidation. Verification
          // timestamps and subject assignment change after every save; using
          // them as part of the key discarded the local successor revision
          // before a second save could use it.
          key={group.documentSetId}
          checkId={checkId}
          clientId={clientId}
          group={group}
          subjects={allSubjectOptions}
          subjectOptions={availableSubjectOptions}
          clientDocuments={clientDocuments}
          mergeCandidates={mergeCandidates}
          grandfathered={grandfathered}
          disabled={disabled}
          reviewMode={reviewMode}
          hasCompetingActiveSets={groups.length > 1}
          historicalEvidence={index === 0 ? historicalEvidence : undefined}
        />
      ))}
    </div>
  );
}
