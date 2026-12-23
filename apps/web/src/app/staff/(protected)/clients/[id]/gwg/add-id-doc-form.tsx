'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileSearch, Loader2, X } from 'lucide-react';
import { addIdDocumentAction } from './id-document-actions';
import { type ActionResult } from './actions';
import { DocumentPreviewButton } from '@/components/document-preview';
import { DocumentUploadButton } from '@/components/document-upload-button';
import {
  followSubjectKey,
  identitySubjectText,
  selectableIdentitySubjectOptions,
  selectableSubjectKey,
  type IdentitySubjectOption,
} from '@/server/gwg/identity-subject';
import {
  useUnlinkedGwgDocumentSearch,
  type SelectableGwgDocument,
} from './use-gwg-document-search';
import { ShownIdentitySetsField, useGwgIdentitySubjects } from './identity-subjects-context';
import { Modal } from '@/components/ui/modal';
import { IdentityCapture } from '@/components/gwg/identity-capture';
import { fmtDateShort } from '@/lib/fmt';
import type { IdentitySourceView } from '@/lib/gwg/identity-viewport';
import type { IdentitySuggestions } from '@/lib/gwg/identity-ocr';
import { useGwgActionForm } from './conflict-notice';
import { GwgCheckFields } from './shown-check';

const identityTypes = [
  { value: 'PERSONALAUSWEIS', label: 'Personalausweis' },
  { value: 'REISEPASS', label: 'Reisepass' },
] as const;

const entityTypes = [
  { value: 'HANDELSREGISTERAUSZUG', label: 'Handelsregisterauszug' },
  { value: 'GESELLSCHAFTSVERTRAG', label: 'Gesellschaftsvertrag / Gründungsnachweis' },
  { value: 'TRANSPARENZREGISTER_AUSZUG', label: 'Transparenzregister-Auszug' },
  { value: 'VOLLMACHT', label: 'Vertretungsvollmacht' },
  { value: 'SONSTIGES', label: 'Sonstiger Rechtsträgernachweis' },
] as const;

const EMPTY_SUBJECT_OPTIONS: IdentitySubjectOption[] = [];

function initialDocumentType(types: readonly { value: string }[], preferred?: string): string {
  return preferred && types.some((entry) => entry.value === preferred)
    ? preferred
    : types[0]!.value;
}

/**
 * Vorauswahl: in der Karte einer Person nur diese, auch wenn der Browser ihre Rollen schon
 * genauer kennt als die Seite. Ohne Vorgabe die einzige erfasste Person.
 */
function initialIdentitySubject(subjects: IdentitySubjectOption[], preferred?: string): string {
  if (preferred) return selectableSubjectKey(preferred, subjects) ?? '';
  const options = selectableIdentitySubjectOptions(subjects);
  return options.length === 1 ? options[0]!.key : '';
}

/**
 * Gewählte Person. Wechselt mit ihren Rollen die Kennung, folgt die Wahl; ist die
 * Person nicht mehr erfasst, bleibt die Wahl leer und springt auf keine andere. Mit
 * `personChanges` beginnt die Ausweishilfe nur für eine andere Person neu.
 */
function useSelectedSubject(allSubjects: IdentitySubjectOption[], defaultSubjectKey?: string) {
  const availableSubjects = useMemo(
    () => selectableIdentitySubjectOptions(allSubjects),
    [allSubjects],
  );
  const [selection, setSelection] = useState(() => ({
    key: initialIdentitySubject(allSubjects, defaultSubjectKey),
    subjects: allSubjects,
    personChanges: 0,
  }));
  if (selection.subjects !== allSubjects) {
    const { key, subjects, personChanges } = selection;
    const followed = followSubjectKey(key, subjects, allSubjects);
    setSelection({
      key: followed ?? '',
      subjects: allSubjects,
      personChanges: followed || !key ? personChanges : personChanges + 1,
    });
  }
  const selectSubject = (key: string) =>
    setSelection((current) => ({
      ...current,
      key,
      personChanges: current.personChanges + 1,
    }));
  return {
    availableSubjects,
    selectedSubjectKey: selection.key,
    personChanges: selection.personChanges,
    selectSubject,
  };
}

interface Props {
  checkId: string;
  clientId: string;
  clientDocuments: SelectableGwgDocument[];
  variant: 'identity' | 'entity';
  subjectOptions?: IdentitySubjectOption[];
  /** Vorausgewählte Person (z. B. innerhalb einer Personen-Karte). */
  defaultSubjectKey?: string;
  /** Voreingestellter Dokumenttyp (z. B. innerhalb eines Typ-Unterblocks). */
  defaultType?: string;
  /** Bindet das Formular an den voreingestellten Typ und blendet die Typwahl aus. */
  lockType?: boolean;
  /** Ersetzt im bearbeitbaren Snapshot diesen Ausweissatz seiner Person oder die gezeigten
   * Rechtsträgernachweise des Typs. */
  replacement?: { mode: 'set'; documentSetId: string } | { mode: 'type'; documentIds: string[] };
}

export function AddIdDocumentForm({
  checkId,
  clientId,
  clientDocuments,
  variant,
  subjectOptions = EMPTY_SUBJECT_OPTIONS,
  defaultSubjectKey,
  defaultType,
  lockType = false,
  replacement,
}: Props) {
  const { subjectOptions: allSubjects, suggestPersonFields } =
    useGwgIdentitySubjects(subjectOptions);
  const [views, setViews] = useState<IdentitySourceView[]>([]);
  const [ocrValues, setOcrValues] = useState<IdentitySuggestions>({});
  const { availableSubjects, selectedSubjectKey, personChanges, selectSubject } =
    useSelectedSubject(allSubjects, defaultSubjectKey);
  const primaryDocumentIdRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const types = variant === 'identity' ? identityTypes : entityTypes;
  const initialType = initialDocumentType(types, defaultType);
  const [type, setType] = useState<string>(initialType);
  const typeLabel = types.find((entry) => entry.value === type)?.label ?? type;
  const [selectedDocuments, setSelectedDocuments] = useState<SelectableGwgDocument[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const router = useRouter();
  const {
    state,
    pending: isPending,
    formProps,
  } = useGwgActionForm<ActionResult>(async (previous, data) => {
    const result = await addIdDocumentAction(previous, data);
    if (result.ok) {
      setType(initialType);
      setSelectedDocuments([]);
      setViews([]);
      setOcrValues({});
      // Die Action revalidiert die aktuelle Route nicht. Hier und nicht in einem Effekt: „Abbrechen“
      // kann das Formular schließen, bevor die Antwort da ist.
      router.refresh();
    }
    return result;
  });

  useLayoutEffect(() => {
    if (!isPending) submittingRef.current = false;
  }, [isPending, state]);

  const documentSearch = useUnlinkedGwgDocumentSearch({
    checkId,
    clientId,
    initialDocuments: clientDocuments,
    query,
    enabled: pickerOpen,
  });

  function selectDocument(document: SelectableGwgDocument) {
    if (isPending || submittingRef.current) return;
    if (variant === 'identity') {
      setSelectedDocuments((current) =>
        current.some((entry) => entry.id === document.id) || current.length >= 2
          ? current
          : [...current, document],
      );
      return;
    }
    setSelectedDocuments([document]);
    if (primaryDocumentIdRef.current) primaryDocumentIdRef.current.value = document.id;
    setPickerOpen(false);
    // Ist das Formular bereits vollständig, schliesst die Auswahl bzw. der
    // Upload die Zuordnung direkt ab. Bei fehlenden Pflichtfeldern fokussiert
    // die native Formularvalidierung das konkrete Feld; kein zweiter
    // Zuordnungsdialog ist nötig.
    queueMicrotask(() => {
      const form = primaryDocumentIdRef.current?.form;
      if (!form || submittingRef.current || !form.checkValidity()) {
        form?.reportValidity();
        return;
      }
      submittingRef.current = true;
      form.requestSubmit();
    });
  }

  function toggleIdentityDocument(document: SelectableGwgDocument) {
    if (isPending || submittingRef.current) return;
    setSelectedDocuments((current) =>
      current.some((entry) => entry.id === document.id)
        ? current.filter((entry) => entry.id !== document.id)
        : current.length >= 2
          ? current
          : [...current, document],
    );
  }

  const picker = pickerOpen ? (
    <AddEvidencePicker
      variant={variant}
      isPending={isPending}
      documentSearch={documentSearch}
      selectedDocuments={selectedDocuments}
      setPickerOpen={setPickerOpen}
      query={query}
      setQuery={setQuery}
      toggleIdentityDocument={toggleIdentityDocument}
      selectDocument={selectDocument}
    />
  ) : null;

  return (
    <>
      <form {...formProps} className="space-y-4 rounded-md border border-dashed border-strong p-4">
        <AddEvidenceIntro variant={variant} replacement={replacement} />
        <GwgCheckFields checkId={checkId} clientId={clientId} />
        <input
          type="hidden"
          name="viewports"
          value={JSON.stringify(
            views.filter((view) =>
              selectedDocuments.some((document) => document.id === view.documentId),
            ),
          )}
        />
        <input type="hidden" name="replacementMode" value={replacement?.mode ?? 'none'} />
        <ShownIdentitySetsField />
        {replacement?.mode === 'set' && (
          <input type="hidden" name="replaceDocumentSetId" value={replacement.documentSetId} />
        )}
        {replacement?.mode === 'type' &&
          replacement.documentIds.map((id) => (
            <input key={id} type="hidden" name="replacedDocumentIds" value={id} />
          ))}
        <input
          ref={primaryDocumentIdRef}
          type="hidden"
          name="documentIds"
          value={selectedDocuments[0]?.id ?? ''}
        />
        {selectedDocuments.slice(1).map((document) => (
          <input key={document.id} type="hidden" name="documentIds" value={document.id} />
        ))}

        <div className={variant === 'identity' ? 'grid gap-3 sm:grid-cols-2' : ''}>
          {lockType ? (
            <div>
              <span className="label">Nachweistyp</span>
              <p className="text-sm font-medium text-primary">{typeLabel}</p>
              <input type="hidden" name="type" value={type} />
            </div>
          ) : (
            <div>
              <label className="label" htmlFor={`${variant}-document-type`}>
                Nachweistyp
              </label>
              <select
                id={`${variant}-document-type`}
                name="type"
                className="input"
                required
                value={type}
                onChange={(event) => setType(event.target.value)}
              >
                {types.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {variant === 'identity' && (
            <SubjectField
              subjects={availableSubjects}
              selectedKey={selectedSubjectKey}
              onSelect={selectSubject}
              fixed={replacement !== undefined}
            />
          )}
        </div>

        {variant === 'identity' && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="id-number">
                  Ausweisnummer
                </label>
                <input
                  id="id-number"
                  name="number"
                  className="input"
                  maxLength={100}
                  onChange={(event) =>
                    setOcrValues((current) => ({ ...current, idNumber: event.target.value }))
                  }
                />
              </div>
              <div>
                <label className="label" htmlFor="id-issueDate">
                  Ausgestellt am
                </label>
                <input
                  id="id-issueDate"
                  name="issueDate"
                  type="date"
                  className="input"
                  onChange={(event) =>
                    setOcrValues((current) => ({ ...current, idIssueDate: event.target.value }))
                  }
                />
              </div>
              <div>
                <label className="label" htmlFor="id-expiryDate">
                  Gültig bis
                </label>
                <input
                  id="id-expiryDate"
                  name="expiryDate"
                  type="date"
                  className="input"
                  onChange={(event) =>
                    setOcrValues((current) => ({ ...current, idExpiryDate: event.target.value }))
                  }
                />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="id-issuedBy">
                Ausstellende Behörde
              </label>
              <input
                id="id-issuedBy"
                name="issuedBy"
                className="input"
                maxLength={200}
                onChange={(event) =>
                  setOcrValues((current) => ({ ...current, idIssuedBy: event.target.value }))
                }
              />
            </div>
            <p className="text-xs text-muted">
              Nummer, Ausstellungsdatum, Behörde und Gültigkeit können Sie nach dem Zuordnen direkt
              unter der aufgeklappten Ausweiskopie vervollständigen oder korrigieren.
            </p>
          </>
        )}

        <div className="rounded-md border border-default bg-surface-raised p-3">
          {selectedDocuments.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-muted">
                {variant === 'identity' ? 'Dateien im Ausweissatz' : 'Ausgewählter Nachweis'}
              </p>
              {selectedDocuments.map((document) => (
                <div
                  key={document.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-default bg-surface p-2"
                >
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-primary">
                    {document.title}
                  </p>
                  <DocumentPreviewButton documentId={document.id} documentTitle={document.title} />
                  <button
                    type="button"
                    className="btn-secondary px-2 text-xs"
                    aria-label={`${document.title} aus Auswahl entfernen`}
                    onClick={() =>
                      setSelectedDocuments((current) =>
                        current.filter((entry) => entry.id !== document.id),
                      )
                    }
                    disabled={isPending}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted">Noch kein Dokument ausgewählt.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setPickerOpen(true)}
              disabled={isPending}
            >
              <FileSearch className="h-3.5 w-3.5" />
              Aus Akte auswählen
            </button>
            <DocumentUploadButton
              clientId={clientId}
              defaultClassification="GWG_EVIDENCE"
              requiredTier="GWG"
              buttonLabel={
                variant === 'identity'
                  ? selectedDocuments.length > 0
                    ? 'Weitere Seite hochladen'
                    : 'Neue Ausweisseite hochladen'
                  : 'Neu hochladen und zuordnen'
              }
              buttonClassName="btn-secondary text-xs"
              disabled={
                isPending ||
                (variant === 'identity' && (!selectedSubjectKey || selectedDocuments.length >= 2))
              }
              onUploaded={(document) =>
                selectDocument({ ...document, createdAt: new Date().toISOString() })
              }
            />
          </div>
          {variant === 'identity' && !selectedSubjectKey && (
            <p className="mt-2 text-xs text-amber-700">
              Bitte zuerst die identifizierte Person wählen; danach können Vorder- und Rückseite
              hochgeladen und gemeinsam eindeutig zugeordnet werden.
            </p>
          )}
        </div>

        {variant === 'identity' && type === 'PERSONALAUSWEIS' && selectedSubjectKey && (
          <IdentityCapture
            key={personChanges}
            sources={selectedDocuments.map((document) => ({
              id: document.id,
              label: document.title,
              async load() {
                const params = new URLSearchParams({ checkId, clientId, documentId: document.id });
                const response = await fetch(`/api/staff/gwg/identity-source?${params}`, {
                  cache: 'no-store',
                });
                const versionId = response.headers.get('X-Identity-Version');
                if (!response.ok || !versionId)
                  throw new Error('Ausweisdatei ist nicht verfügbar. Bitte Auswahl erneuern.');
                return { blob: await response.blob(), versionId };
              },
            }))}
            current={{
              fullName: availableSubjects.find((entry) => entry.key === selectedSubjectKey)?.name,
              ...ocrValues,
            }}
            initialViews={views}
            onViewChange={(view) =>
              setViews((previous) => [
                ...previous.filter((entry) => entry.side !== view.side),
                view,
              ])
            }
            onApply={(fields) => {
              const mapping = {
                idNumber: 'number',
                idIssuedBy: 'issuedBy',
                idIssueDate: 'issueDate',
                idExpiryDate: 'expiryDate',
              } as const;
              for (const [source, target] of Object.entries(mapping)) {
                const value = fields[source as keyof typeof mapping];
                const element = primaryDocumentIdRef.current?.form?.elements.namedItem(target);
                if (value !== undefined && element instanceof HTMLInputElement)
                  element.value = value;
              }
              setOcrValues((current) => ({ ...current, ...fields }));
              suggestPersonFields(selectedSubjectKey, fields);
            }}
          />
        )}
        {views.length > 0 && (
          <p className="text-xs text-muted">
            Gespeicherte Ausschnitte:{' '}
            {views.map((view) => (view.side === 'front' ? 'Vorderseite' : 'Rückseite')).join(', ')}.
            Die Originale bleiben erhalten.
          </p>
        )}
        <AddEvidenceFeedback state={state} variant={variant} replacement={replacement} />

        <AddEvidenceSubmit
          isPending={isPending}
          selectionCount={selectedDocuments.length}
          subjectCount={availableSubjects.length}
          variant={variant}
          replacement={replacement}
        />
      </form>
      {picker}
    </>
  );
}

/** Ein Ersatz gilt immer der Person des bisherigen Ausweises; umhängen lässt er sich nicht. */
function SubjectField({
  subjects,
  selectedKey,
  onSelect,
  fixed,
}: {
  subjects: IdentitySubjectOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
  fixed: boolean;
}) {
  if (fixed) {
    const person = subjects.find((option) => option.key === selectedKey);
    return (
      <div>
        <span className="label">Identifizierte Person</span>
        <p className="text-sm font-medium text-primary">
          {person ? identitySubjectText(person) : 'Die Person ist nicht mehr erfasst.'}
        </p>
        <input type="hidden" name="subjectKey" value={selectedKey} />
      </div>
    );
  }
  return (
    <div>
      <label className="label" htmlFor="id-subjectKey">
        Identifizierte Person
      </label>
      <select
        id="id-subjectKey"
        name="subjectKey"
        className="input"
        required
        value={selectedKey}
        onChange={(event) => onSelect(event.target.value)}
      >
        <option value="" disabled>
          — erfasste Person auswählen —
        </option>
        {subjects.map((option) => (
          <option key={option.key} value={option.key}>
            {identitySubjectText(option)}
          </option>
        ))}
      </select>
      {subjects.length === 0 && (
        <p className="mt-1 text-xs text-amber-700">
          Erfassen Sie zuerst den Mandanten bzw. eine vertretungs- oder wirtschaftlich berechtigte
          Person.
        </p>
      )}
    </div>
  );
}

function AddEvidenceIntro({ variant, replacement }: Pick<Props, 'variant' | 'replacement'>) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-muted">
        {replacement
          ? variant === 'identity'
            ? 'Ausweis ersetzen'
            : 'Nachweis ersetzen'
          : variant === 'identity'
            ? 'Ausweis prüfen und zuordnen'
            : 'Nachweis hinzufügen'}
      </p>
      <p className="mt-1 text-xs text-muted">
        {replacement
          ? 'Der bisherige Nachweis wird im bearbeitbaren Prüfsnapshot abgelöst. Das Originaldokument und seine Versionen bleiben in der Mandantenakte erhalten.'
          : variant === 'identity'
            ? 'Vorder- und Rückseite gemeinsam aus der Akte auswählen oder nacheinander hochladen und anschließend als einen Ausweissatz speichern.'
            : 'Vorhandenes Dokument auswählen oder direkt hochladen — die GwG-Zuordnung wird dabei sofort mitgespeichert.'}
      </p>
    </div>
  );
}

function AddEvidenceFeedback({
  state,
  variant,
  replacement,
}: Pick<Props, 'variant' | 'replacement'> & { state: ActionResult | null }) {
  return (
    <>
      {state?.error && <div className="alert-error-sm">{state.error}</div>}
      {state?.ok && (
        <div className="alert-success-sm">
          {replacement
            ? variant === 'identity'
              ? 'Ausweissatz wurde ersetzt und neu zugeordnet.'
              : 'Nachweis wurde ersetzt.'
            : variant === 'identity'
              ? 'Ausweissatz wurde eindeutig zugeordnet.'
              : 'Nachweis wurde direkt zugeordnet.'}
        </div>
      )}
    </>
  );
}

function AddEvidencePicker({
  variant,
  isPending,
  documentSearch,
  selectedDocuments,
  setPickerOpen,
  query,
  setQuery,
  toggleIdentityDocument,
  selectDocument,
}: {
  variant: Props['variant'];
  isPending: boolean;
  documentSearch: ReturnType<typeof useUnlinkedGwgDocumentSearch>;
  selectedDocuments: SelectableGwgDocument[];
  setPickerOpen: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  toggleIdentityDocument: (document: SelectableGwgDocument) => void;
  selectDocument: (document: SelectableGwgDocument) => void;
}) {
  return (
    <Modal
      title="Dokument aus der Mandantenakte"
      onClose={() => setPickerOpen(false)}
      panelClassName="card flex max-h-[85vh] w-full max-w-3xl flex-col p-0"
      showCloseButton={false}
      closeDisabled={isPending}
    >
      <div className="flex items-center justify-between border-b border-default px-5 py-4">
        <div>
          <h2 className="font-semibold text-primary">Dokument aus der Mandantenakte</h2>
          <p className="text-xs text-muted">Nur verfügbare GwG-Nachweise werden angezeigt.</p>
        </div>
        <button
          type="button"
          className="modal-close"
          onClick={() => setPickerOpen(false)}
          aria-label="Dokumentauswahl schließen"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="border-b border-default p-4">
        <label className="sr-only" htmlFor={`${variant}-document-search`}>
          Dokumente durchsuchen
        </label>
        <input
          id={`${variant}-document-search`}
          className="input"
          type="search"
          placeholder="Titel durchsuchen …"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {documentSearch.documents.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            {documentSearch.pending
              ? 'Durchsucht die gesamte Akte …'
              : 'Kein passender GwG-Nachweis.'}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {documentSearch.documents.map((document) => {
              const selected = selectedDocuments.some((entry) => entry.id === document.id);
              return (
                <li
                  key={document.id}
                  className={`rounded-md border p-3 ${selected ? 'border-brand-500 bg-brand-50/40' : 'border-default'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-primary">{document.title}</p>
                      <p className="text-xs text-muted">
                        {fmtDateShort(new Date(document.createdAt))}
                      </p>
                    </div>
                    <DocumentPreviewButton
                      documentId={document.id}
                      documentTitle={document.title}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-secondary mt-3 w-full text-xs"
                    onClick={() =>
                      variant === 'identity'
                        ? toggleIdentityDocument(document)
                        : selectDocument(document)
                    }
                    disabled={
                      isPending ||
                      (variant === 'identity' && !selected && selectedDocuments.length >= 2)
                    }
                  >
                    {variant === 'identity'
                      ? selected
                        ? 'Aus Satz entfernen'
                        : 'Zum Ausweissatz hinzufügen'
                      : 'Dieses Dokument verwenden'}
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
              Gezeigt werden die neuesten Belege. Ab zwei Zeichen durchsucht die Suche die gesamte
              Akte.
            </p>
          )}
          {documentSearch.limited && (
            <p>Mehr als 50 Treffer — bitte den Suchbegriff weiter eingrenzen.</p>
          )}
          {documentSearch.error && <p className="text-red-700">{documentSearch.error}</p>}
        </div>
      </div>
      {variant === 'identity' && (
        <div className="flex items-center justify-between gap-3 border-t border-default px-5 py-3">
          <p className="text-xs text-muted">
            {selectedDocuments.length} von maximal 2 Dateien ausgewählt
          </p>
          <button
            type="button"
            className="btn-primary text-xs"
            onClick={() => setPickerOpen(false)}
            disabled={selectedDocuments.length === 0}
          >
            Auswahl übernehmen
          </button>
        </div>
      )}
    </Modal>
  );
}

function AddEvidenceSubmit({
  isPending,
  selectionCount,
  subjectCount,
  variant,
  replacement,
}: Pick<Props, 'variant' | 'replacement'> & {
  isPending: boolean;
  selectionCount: number;
  subjectCount: number;
}) {
  return (
    <button
      type="submit"
      className="btn-primary text-sm"
      disabled={isPending || selectionCount === 0 || (variant === 'identity' && !subjectCount)}
    >
      {isPending
        ? 'Speichert…'
        : variant === 'identity'
          ? replacement
            ? 'Ausweissatz ersetzen'
            : 'Ausweissatz speichern'
          : replacement
            ? 'Nachweis ersetzen'
            : 'Auswahl speichern'}
    </button>
  );
}
