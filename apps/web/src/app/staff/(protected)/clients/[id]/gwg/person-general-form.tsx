'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ContactRound, Pencil, X } from 'lucide-react';
import {
  IDENTITY_FIELD_LABELS,
  type IdentityField,
  type IdentitySuggestions,
} from '@/lib/gwg/identity-ocr';
import {
  updateGwgPersonGeneralAction,
  type GwgPersonGeneralActionResult,
  type SavedGwgPersonGeneral,
} from './owner-actions';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import { useGwgEditState } from './edit-state-context';
import {
  PERSON_GENERAL_RULES,
  pepStatusLabel,
  personGeneralNotice,
} from './person-general-conflict';
import {
  adoptPage,
  adoptVersion,
  applySave,
  discardInput,
  dismissConflict,
  enterInput,
  noteRejection,
  openDraft,
  shownRecord,
} from './record-draft';
import { usePageState, usePageVersion } from './use-page-state';
import { useGwgActionForm } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import { selectableSubjectKey, type IdentitySubjectOption } from '@/server/gwg/identity-subject';

/** Kennung der Person im Browser; er kennt eine Rollenänderung vor dem Stand der Seite. */
function personSuggestionKey(
  ownerId: string | null,
  representativeId: string | null,
  clientId: string,
  subjects: IdentitySubjectOption[],
): string {
  const roles = [
    ...(representativeId ? [`representative:${representativeId}`] : []),
    ...(ownerId ? [`owner:${ownerId}`] : []),
  ];
  for (const role of roles) {
    const key = selectableSubjectKey(role, subjects);
    if (key) return key;
  }
  return roles[0] ?? `client:${clientId}`;
}

export function PersonSuggestions({
  suggestions,
  pending = false,
  onApply,
  onDiscard,
}: {
  suggestions: IdentitySuggestions | undefined;
  pending?: boolean;
  /** Fehlt, wo es keine änderbaren Angaben gibt; die Werte dienen dann nur dem Abgleich. */
  onApply?: (patch: Partial<SavedGwgPersonGeneral>) => void;
  onDiscard: () => void;
}) {
  if (!suggestions) return null;
  const entries = Object.entries(suggestions).filter(([key]) => !key.startsWith('id'));
  if (!entries.length) return null;
  const completeAddress = Boolean(suggestions.street && suggestions.postalCode && suggestions.city);
  const hasAddress = Boolean(suggestions.street || suggestions.postalCode || suggestions.city);
  return (
    <div className="rounded border border-blue-200 p-3 space-y-2">
      <p className="text-xs font-medium">
        {onApply
          ? 'Aus der Ausweishilfe ausgewählte Personenangaben (noch nicht gespeichert):'
          : 'Aus der Ausweishilfe ausgewählte Personenangaben, nur zum Abgleich (sie werden hier nicht gespeichert):'}
      </p>
      {entries.map(([key, value]) => (
        <p className="text-xs" key={key}>
          {IDENTITY_FIELD_LABELS[key as IdentityField]}: {value}
        </p>
      ))}
      {onApply && (
        <button
          type="button"
          className="btn-secondary text-xs"
          disabled={pending}
          onClick={() => {
            const patch: Partial<SavedGwgPersonGeneral> = {};
            for (const key of ['fullName', 'birthDate', 'birthPlace', 'nationality'] as const) {
              if (suggestions[key] !== undefined) patch[key] = suggestions[key];
            }
            if (completeAddress)
              patch.residence = `${suggestions.street}, ${suggestions.postalCode} ${suggestions.city}`;
            onApply(patch);
          }}
        >
          In allgemeine Angaben übernehmen und prüfen
        </button>
      )}
      {onApply && hasAddress && !completeAddress && (
        <p className="text-xs text-amber-700">
          Die Anschrift ist unvollständig. Bitte die angezeigten Angaben manuell in den vorhandenen
          Wohnsitz einarbeiten; dieser wird nicht ersetzt.
        </p>
      )}
      <button type="button" className="btn-secondary text-xs" onClick={onDiscard}>
        Verwerfen
      </button>
    </div>
  );
}

export function GeneralSummary({ value }: { value: SavedGwgPersonGeneral }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <dt className="text-xs text-muted">Name</dt>
        <dd className="text-sm font-medium text-primary">{value.fullName}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Geburtsdatum</dt>
        <dd className="text-sm text-primary">{value.birthDate || 'Nicht erfasst'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Geburtsort</dt>
        <dd className="text-sm text-primary">{value.birthPlace || 'Nicht erfasst'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Staatsangehörigkeit</dt>
        <dd className="text-sm text-primary">{value.nationality || 'Nicht erfasst'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Wohnsitz</dt>
        <dd className="text-sm text-primary">{value.residence || 'Nicht erfasst'}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">PEP-Status</dt>
        <dd className="text-sm text-primary">{pepStatusLabel(value.isPep)}</dd>
      </div>
    </dl>
  );
}

export function PersonGeneralForm({
  ownerId,
  representativeId,
  checkId,
  clientId,
  value,
  revision,
  disabled,
}: {
  ownerId: string | null;
  representativeId: string | null;
  checkId: string;
  clientId: string;
  value: SavedGwgPersonGeneral;
  revision: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const {
    identitySetsChanged,
    updatePerson,
    personSuggestions,
    clearPersonSuggestions,
    subjectOptions,
  } = useGwgIdentitySubjects();
  const suggestionKey = personSuggestionKey(ownerId, representativeId, clientId, subjectOptions);
  const suggestions = personSuggestions[suggestionKey];
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = usePageState(
    usePageVersion(value, revision),
    openDraft,
    (current, page) => adoptPage(current, page, PERSON_GENERAL_RULES),
  );
  const { stored } = draft;
  const shown = shownRecord(draft);
  const conflictNotice = personGeneralNotice(draft);
  const patch = (input: Partial<SavedGwgPersonGeneral>) =>
    setDraft((current) => enterInput(current, input));
  /** Beginnt und endet mit dem gespeicherten Stand. */
  const showEditing = (open: boolean) => {
    setDraft(discardInput);
    setEditing(open);
  };
  const { state, pending, formProps } = useGwgActionForm<GwgPersonGeneralActionResult>(
    updateGwgPersonGeneralAction,
    {
      afterSuccess: 'keep',
      active: !disabled,
      onResult: (result) => {
        const { latest, revision } = result ?? {};
        if (!result?.conflict || !latest || !revision) return;
        setDraft((current) =>
          adoptVersion(noteRejection(current), { value: latest, revision }, PERSON_GENERAL_RULES),
        );
      },
      onSuccess: (result) => {
        const { saved, revision, savedAt } = result;
        if (!saved) return;
        setDraft((current) => applySave(current, { value: saved, revision, savedAt }));
        setEditing(false);
        updatePerson({ ownerId, representativeId, ...saved }, savedAt);
        identitySetsChanged(result);
        if (result.reviewReset) markDraft();
        if (result.riskInvalidated) markRiskInvalidated();
        router.refresh();
      },
    },
  );
  const fieldId = (field: string) => `person-general-${ownerId ?? representativeId}-${field}`;

  return (
    <details className="details-box">
      <summary>
        <ContactRound className="h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-semibold text-primary">
          Allgemeine Angaben
        </span>
        {stored.isPep === true && <span className="badge badge-red">PEP</span>}
      </summary>
      <div className="details-body space-y-4">
        {!disabled && (
          <PersonSuggestions
            suggestions={suggestions}
            pending={pending}
            onApply={(suggested) => {
              if (!editing) showEditing(true);
              patch(suggested);
              clearPersonSuggestions(suggestionKey);
            }}
            onDiscard={() => clearPersonSuggestions(suggestionKey)}
          />
        )}
        {/* Eine abgeschlossene Prüfung zeigt nur Gespeichertes. */}
        {disabled || !editing ? (
          <>
            <GeneralSummary value={stored} />
            {!disabled && (
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => showEditing(true)}
              >
                <Pencil className="h-3.5 w-3.5" /> Bearbeiten
              </button>
            )}
          </>
        ) : (
          <form {...formProps} className="space-y-4">
            <input type="hidden" name="ownerId" value={ownerId ?? ''} />
            <input type="hidden" name="representativeId" value={representativeId ?? ''} />
            <GwgCheckFields checkId={checkId} clientId={clientId} />
            <input type="hidden" name="expectedRevision" value={draft.revision} />
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-muted">
                Änderungen gelten für die Person in allen zugeordneten Rollen.
              </p>
              <button
                type="button"
                className="modal-close"
                onClick={() => showEditing(false)}
                disabled={pending}
                aria-label="Bearbeitung der allgemeinen Angaben schließen"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label-sm" htmlFor={fieldId('full-name')}>
                  Name
                </label>
                <input
                  id={fieldId('full-name')}
                  name="fullName"
                  className="input"
                  value={shown.fullName}
                  onChange={(event) => patch({ fullName: event.target.value })}
                  maxLength={200}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="label-sm" htmlFor={fieldId('birth-date')}>
                  Geburtsdatum
                </label>
                <input
                  id={fieldId('birth-date')}
                  name="birthDate"
                  type="date"
                  className="input"
                  value={shown.birthDate}
                  onChange={(event) => patch({ birthDate: event.target.value })}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="label-sm" htmlFor={fieldId('birth-place')}>
                  Geburtsort
                </label>
                <input
                  id={fieldId('birth-place')}
                  name="birthPlace"
                  className="input"
                  value={shown.birthPlace}
                  onChange={(event) => patch({ birthPlace: event.target.value })}
                  maxLength={200}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="label-sm" htmlFor={fieldId('nationality')}>
                  Staatsangehörigkeit
                </label>
                <input
                  id={fieldId('nationality')}
                  name="nationality"
                  className="input"
                  value={shown.nationality}
                  onChange={(event) => patch({ nationality: event.target.value })}
                  maxLength={100}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="label-sm" htmlFor={fieldId('residence')}>
                  Wohnsitz
                </label>
                <input
                  id={fieldId('residence')}
                  name="residence"
                  className="input"
                  value={shown.residence}
                  onChange={(event) => patch({ residence: event.target.value })}
                  maxLength={500}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="label-sm" htmlFor={fieldId('pep')}>
                  PEP-Status
                </label>
                <select
                  id={fieldId('pep')}
                  name="isPep"
                  className="input"
                  value={shown.isPep === null ? '' : shown.isPep ? 'true' : 'false'}
                  onChange={(event) => patch({ isPep: event.target.value === 'true' })}
                  required
                  disabled={pending}
                >
                  <option value="" disabled>
                    Bitte auswählen
                  </option>
                  <option value="false">Keine PEP</option>
                  <option value="true">PEP / enges Familienmitglied</option>
                </select>
              </div>
            </div>
            {conflictNotice && (
              <div className="alert-info-sm flex items-start justify-between gap-3" role="status">
                <span>{conflictNotice}</span>
                <button
                  type="button"
                  className="shrink-0 rounded p-0.5 text-current opacity-70 transition hover:opacity-100"
                  onClick={() => setDraft((current) => dismissConflict(current))}
                  aria-label="Hinweis zum automatischen Abgleich schließen"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
            {state?.error && !state.conflict && <div className="alert-error-sm">{state.error}</div>}
            <button type="submit" className="btn-primary text-xs" disabled={pending}>
              {pending ? 'Speichert…' : 'Allgemeine Angaben speichern'}
            </button>
          </form>
        )}
      </div>
    </details>
  );
}
