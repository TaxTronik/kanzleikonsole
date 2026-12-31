'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BadgeCheck, Pencil, X } from 'lucide-react';
import { saveLegalEntityDetailsAction, type ActionResult } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { BeneficialOwnerForm } from './beneficial-owner-form';
import { AddBeneficialOwnerRoleForm } from './add-beneficial-owner-role-form';
import { useGwgIdentitySubjects, type EditableRepresentative } from './identity-subjects-context';
import { useGwgEditState } from './edit-state-context';
import { useConflictReport } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import type { DiscardedEntry } from './discarded-input';
import { DiscardedInputNotice } from './discarded-input-notice';
import {
  adoptPersonRoles,
  closePersonRoles,
  hasOpenShare,
  openPersonRoles,
  personRolesPage,
  ROLE_RULES,
  sameShare,
  saveOwnerRole,
  saveRoles,
  submittedRepresentatives,
  type OwnerShare,
  type OwnerValue,
  type PersonRoles,
  type PersonRolesState,
} from './person-roles-state';
import {
  discardInput,
  enterInput,
  noteRejection,
  ownSaveHolds,
  shownRecord,
  type RecordDraft,
} from './record-draft';
import { usePageState } from './use-page-state';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';

interface Props {
  checkId: string;
  clientId: string;
  personName: string;
  roleLabels: string[];
  owner: OwnerValue | null;
  representativeId: string | null;
  current: {
    legalForm: string | null;
    registerNumber: string | null;
    registerAuthority: string | null;
    noRegisterEntry: boolean;
    representatives: EditableRepresentative[];
    ownershipStructureNotes: string | null;
  };
  currentRevision: string;
  disabled: boolean;
}

/**
 * Letzte Abweisung im Bereich. Schließt er sich mit dem neuen Stand der Seite, bleibt
 * sie sichtbar: Es wurde nichts gespeichert.
 */
interface Rejection {
  form: 'roles' | 'add' | 'share' | 'remove';
  message: string;
}

export function PersonRolesPanel({
  checkId,
  clientId,
  personName,
  roleLabels,
  owner,
  representativeId,
  current,
  currentRevision,
  disabled,
}: Props) {
  const router = useRouter();
  const { replaceRepresentatives, identitySetsChanged, pageLoadedAt } = useGwgIdentitySubjects();
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const page = useMemo(
    () =>
      personRolesPage(
        {
          revision: currentRevision,
          loadedAt: pageLoadedAt,
          representatives: current.representatives,
        },
        representativeId,
        owner,
      ),
    [current, currentRevision, owner, pageLoadedAt, representativeId],
  );
  const [state, setState] = usePageState(page, openPersonRoles, adoptPersonRoles);
  const { editing, share } = state;
  const roles = shownRecord(state.roles);
  const setShare = (change: (draft: RecordDraft<OwnerShare>) => RecordDraft<OwnerShare>) =>
    setState((shown) => ({ ...shown, share: change(shown.share) }));
  const chooseRoles = (choice: { isRepresentative?: boolean; isOwner?: boolean }) =>
    setState((shown) => ({
      ...shown,
      roles: enterInput(shown.roles, choice),
      // Ohne die Rolle gibt es auch ihren Anteil nicht.
      share: choice.isOwner === false ? discardInput(shown.share) : shown.share,
    }));
  const [rejection, setRejection] = useState<Rejection | null>(null);
  // Alle Formulare des Bereichs melden hierher; er zeigt die Abweisung auch geschlossen.
  const panel = useRef<HTMLDetailsElement>(null);
  const reportConflict = useConflictReport({ active: !disabled, element: panel });
  const showResult = (form: Rejection['form'], result: ActionResult) => {
    if (!result.ok) setRejection(result.error ? { form, message: result.error } : null);
    else {
      setState((shown) => ({ ...shown, lostShare: null }));
      // Wer die Berechtigung selbst entfernt, verwirft damit auch ihren offenen Anteil.
      if (form === 'remove') setShare(discardInput);
    }
    // Eine abgewiesene Rollenwahl sagt nichts über den Anteil: Er ist selbst einmal abzuweisen.
    const ofShare = form === 'share' || form === 'remove';
    if (ofShare && result.errorCode === 'CONFLICT') setShare(noteRejection);
    reportConflict(result);
  };
  // Vor dem Senden und nicht in der Action: Dort bliebe der alte Grund bis zum neuen Stand
  // der Seite stehen, auch nach gelungenem Speichern.
  const clearRejection = () => {
    setRejection(null);
    reportConflict(null);
  };
  // Nur die letzte Abweisung gilt; sie steht an ihrem Formular.
  const rejectionOf = (form: Rejection['form']) =>
    rejection?.form === form ? rejection.message : undefined;
  const {
    state: saveState,
    pending,
    formProps,
  } = useActionForm<
    ActionResult &
      IdentitySetChanges & {
        reviewReset?: boolean;
        riskInvalidated?: boolean;
        representatives?: EditableRepresentative[];
        revision?: string;
      }
  >(
    async (previous, data) => {
      const result = await callAction(() => saveLegalEntityDetailsAction(previous, data));
      showResult('roles', result);
      const { representatives } = result;
      if (!result.ok || !representatives) return result;
      replaceRepresentatives(representatives, result.savedAt);
      identitySetsChanged(result);
      if (result.reviewReset) markDraft();
      if (result.riskInvalidated) markRiskInvalidated();
      setState((shown) => saveRoles(shown, representatives, result));
      router.refresh();
      return result;
    },
    { afterSuccess: 'keep', onSend: clearRejection },
  );

  return (
    <details ref={panel} className="details-box">
      <summary>
        <BadgeCheck className="h-5 w-5 shrink-0 text-violet-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-semibold text-primary">Rolle(n)</span>
        {roleLabels.map((role) => (
          <span key={role} className="badge badge-brand">
            {role}
          </span>
        ))}
      </summary>
      <div className="details-body space-y-4">
        {!disabled && (
          <DiscardedInputNotice
            occasion={state.lostShare}
            entries={lostShareEntries(state)}
            onDismiss={() => setState((shown) => ({ ...shown, lostShare: null }))}
          />
        )}
        {/* Eine abgeschlossene Prüfung zeigt nur Gespeichertes. */}
        {disabled || !editing ? (
          <>
            <RoleSummary
              personName={personName}
              roleLabels={roleLabels}
              shareNote={owner?.shareNote}
            />
            {!disabled && rejection && (
              <div className="alert-error-sm" role="alert">
                {rejection.message}
              </div>
            )}
            {!disabled && (
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => {
                  clearRejection();
                  setState((shown) => ({ ...shown, editing: true }));
                }}
              >
                <Pencil className="h-3.5 w-3.5" /> Bearbeiten
              </button>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-muted">
                Rollen werden ausschließlich dieser bereits erfassten Person zugeordnet. Namen
                können hier nicht frei eingegeben werden.
              </p>
              <button
                type="button"
                className="modal-close"
                onClick={() => {
                  clearRejection();
                  setState(closePersonRoles);
                }}
                aria-label="Rollenbearbeitung schließen"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form {...formProps} className="space-y-3">
              <GwgCheckFields checkId={checkId} clientId={clientId} />
              <input type="hidden" name="expectedRevision" value={state.roles.revision} />
              <UnchangedDetails current={current} />
              <input
                type="hidden"
                name="representativesJson"
                value={JSON.stringify(submittedRepresentatives(state, owner))}
              />

              <PersonRoleChoices
                owner={owner}
                stored={state.roles.stored}
                shown={roles}
                onChoose={chooseRoles}
                pending={pending}
                error={rejectionOf('roles')}
              />
              {saveState?.ok &&
                ownSaveHolds(state.roles, ROLE_RULES) &&
                hasOpenShare(state) &&
                roles.isRepresentative === state.roles.stored.isRepresentative && (
                  <p className="alert-info-sm" role="status">
                    Rollen gespeichert. Der eingegebene Anteil ist noch nicht gespeichert.
                  </p>
                )}
            </form>

            {!owner && representativeId && state.roles.input.isOwner && (
              <AddBeneficialOwnerRoleForm
                checkId={checkId}
                clientId={clientId}
                representativeId={representativeId}
                personName={personName}
                share={shownRecord(share).ownershipPct}
                onShareChange={(ownershipPct) =>
                  setShare((draft) => enterInput(draft, { ownershipPct }))
                }
                onSaved={(savedAt) => setState((shown) => saveOwnerRole(shown, savedAt))}
                error={rejectionOf('add')}
                onSend={clearRejection}
                onResult={(result) => showResult('add', result)}
              />
            )}

            {owner && (
              <div className="border-t border-default pt-4">
                <BeneficialOwnerForm
                  ownerId={owner.id}
                  checkId={checkId}
                  clientId={clientId}
                  draft={share}
                  setDraft={setShare}
                  shareNote={owner.shareNote}
                  shareError={rejectionOf('share')}
                  removeError={rejectionOf('remove')}
                  onSend={clearRejection}
                  onResult={showResult}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

/** Eingegebener Anteil einer Berechtigung, die inzwischen jemand anderes geändert hat. */
function lostShareEntries({ lostShare, share }: PersonRolesState): DiscardedEntry[] {
  return lostShare && !sameShare(lostShare.ownershipPct, share.stored.ownershipPct)
    ? [{ label: 'Anteil (%)', value: lostShare.ownershipPct }]
    : [];
}

function RoleSummary({
  personName,
  roleLabels,
  shareNote,
}: {
  personName: string;
  roleLabels: string[];
  shareNote: string | null | undefined;
}) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      <div>
        <dt className="text-xs text-muted">Person</dt>
        <dd className="text-sm font-medium text-primary">{personName}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Zugeordnete Rollen</dt>
        <dd className="text-sm text-primary">{roleLabels.join(', ') || 'Keine'}</dd>
      </div>
      {shareNote && (
        <div>
          <dt className="text-xs text-muted">Anteil laut Selbstauskunft</dt>
          <dd className="text-sm text-primary">{shareNote}</dd>
        </div>
      )}
    </dl>
  );
}

/** Übrige Rechtsträger-Angaben: Der Rollenbereich sendet sie unverändert mit. */
function UnchangedDetails({ current }: { current: Props['current'] }) {
  return (
    <>
      <input type="hidden" name="legalForm" value={current.legalForm ?? ''} />
      <input type="hidden" name="registerNumber" value={current.registerNumber ?? ''} />
      <input type="hidden" name="registerAuthority" value={current.registerAuthority ?? ''} />
      <input type="hidden" name="noRegisterEntry" value={current.noRegisterEntry ? 'on' : ''} />
      <input
        type="hidden"
        name="ownershipStructureNotes"
        value={current.ownershipStructureNotes ?? ''}
      />
    </>
  );
}

function PersonRoleChoices({
  owner,
  stored,
  shown,
  onChoose,
  pending,
  error,
}: {
  owner: OwnerValue | null;
  /** Gespeicherte Rollen; eine eben ergänzte kennt der Stand der Seite noch nicht. */
  stored: PersonRoles;
  shown: PersonRoles;
  onChoose: (choice: { isRepresentative?: boolean; isOwner?: boolean }) => void;
  pending: boolean;
  error: string | undefined;
}) {
  const { isOwner, representativeId } = stored;
  return (
    <>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          checked={shown.isOwner}
          onChange={(event) => onChoose({ isOwner: event.target.checked })}
          disabled={isOwner || pending}
          readOnly={isOwner}
        />
        Wirtschaftlich berechtigt
      </label>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          checked={shown.isRepresentative}
          onChange={(event) => onChoose({ isRepresentative: event.target.checked })}
          disabled={pending || (!owner && Boolean(representativeId))}
        />
        Gesetzliche Vertretung
      </label>
      {!isOwner && representativeId && (
        <p className="text-xs text-muted">
          Diese Person besitzt aktuell ausschließlich die Vertreterrolle. Damit sie als erfasste
          Person bestehen bleibt, kann die einzige Rolle hier nicht entfernt werden.
        </p>
      )}
      {owner && (
        <button type="submit" className="btn-primary text-xs" disabled={pending}>
          {pending ? 'Speichert…' : 'Rollen speichern'}
        </button>
      )}
      {error && <div className="alert-error-sm">{error}</div>}
    </>
  );
}
