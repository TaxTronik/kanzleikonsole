'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BadgeCheck, Pencil, X } from 'lucide-react';
import { saveLegalEntityDetailsAction, type ActionResult } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { BeneficialOwnerForm } from './beneficial-owner-form';
import { AddBeneficialOwnerRoleForm } from './add-beneficial-owner-role-form';
import { useGwgIdentitySubjects, type EditableRepresentative } from './identity-subjects-context';
import { pageMissesSave } from './own-identity-sets';
import { useGwgEditState } from './edit-state-context';
import { useConflictReport } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import type { DiscardedEntry } from './discarded-input';
import { DiscardedInputNotice } from './discarded-input-notice';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';

interface OwnerValue {
  id: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct: string;
  /** Anteil im Wortlaut der Selbstauskunft, wenn er keine Prozentangabe ist. */
  shareNote?: string | null;
  isPep: boolean;
  revision: string;
}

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

/** Eben gespeicherte Vertretungen; bis zum nächsten Stand der Seite gelten sie hier. */
interface SavedRoles {
  representativeId: string | null;
  representatives: EditableRepresentative[];
  /** Der Stand der Seite nennt sie inzwischen selbst. */
  onPage: boolean;
}

/**
 * Bearbeitung und Rollenwahl samt Revision. Ein neuer Stand der Seite gilt sofort, die
 * offene Wahl bleibt: Das Formular sendet alle übrigen Angaben aus diesem Stand und
 * ändert nur die Rolle dieser einen Person. Hat die Person inzwischen andere Rollen,
 * ist die Wahl überholt, und der Bereich schließt sich. Er bleibt offen, solange darin
 * ein eingegebener Anteil noch nicht gespeichert ist. Eine vor dem eigenen Speichern
 * geladene Seite gilt nicht mehr. `current` ist je Seitenstand ein neues Objekt.
 * `newShare` ist der eingegebene Anteil einer noch nicht gespeicherten Doppelrolle,
 * `openShare` der noch nicht gespeicherte einer erfassten wirtschaftlichen Berechtigung.
 * Verschwindet sein Formular durch einen fremden Stand, nennt ihn `discarded`.
 */
function useRoleState(
  current: Props['current'],
  currentRevision: string,
  representativeId: string | null,
  ownerId: string | null,
  pageLoadedAt: number,
) {
  const [view, setView] = useState<{ editing: boolean; openShare: string | null }>({
    editing: false,
    openShare: null,
  });
  const setEditing = (editing: boolean) => setView((shown) => ({ ...shown, editing }));
  const setOpenShare = useCallback(
    (openShare: string | null) => setView((shown) => ({ ...shown, openShare })),
    [],
  );
  const [saved, setSaved] = useState<SavedRoles | null>(null);
  const [ownerAdded, setOwnerAdded] = useState(false);
  const [isRepresentative, setIsRepresentative] = useState(Boolean(representativeId));
  const [addOwnerRole, setAddOwnerRole] = useState(false);
  const [newShare, setNewShare] = useState('');
  const [discarded, setDiscarded] = useState({ share: '' });
  const [savedRevision, setSavedRevision] = useState(currentRevision);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [newRepresentativeId, setNewRepresentativeId] = useState(() => crypto.randomUUID());
  const [adopted, setAdopted] = useState({ current, representativeId, ownerId });
  const waitingForPage = saved !== null && !saved.onPage;
  const newPage =
    adopted.current !== current ||
    adopted.representativeId !== representativeId ||
    adopted.ownerId !== ownerId;
  if (newPage) setAdopted({ current, representativeId, ownerId });
  if (newPage && !pageMissesSave({ loadedAt: pageLoadedAt }, savedAt)) {
    const known = waitingForPage ? saved.representativeId : adopted.representativeId;
    const sameOwner = adopted.ownerId === ownerId;
    setSavedRevision(currentRevision);
    setOwnerAdded(false);
    if (known !== representativeId || !sameOwner) {
      setView((shown) => ({
        ...shown,
        editing: shown.editing && shown.openShare !== null && sameOwner,
      }));
      setSaved(null);
      setIsRepresentative(Boolean(representativeId));
      const lostShare = addOwnerRole ? newShare : !sameOwner && view.openShare;
      if (lostShare) setDiscarded({ share: lostShare });
      setAddOwnerRole(false);
      setNewShare('');
      setNewRepresentativeId(crypto.randomUUID());
    } else if (saved) {
      setSaved({ ...saved, onPage: true });
    }
  }
  // Ein zweites Speichern vor dem neuen Stand der Seite baut auf dem ersten auf.
  const stored = waitingForPage
    ? saved
    : { representativeId, representatives: current.representatives };
  return {
    ...view,
    setEditing,
    setOpenShare,
    addOwnerRole,
    setAddOwnerRole,
    newShare,
    setNewShare,
    discarded,
    dismissDiscarded: () => setDiscarded({ share: '' }),
    ownerAdded,
    isRepresentative,
    setIsRepresentative,
    savedRevision,
    newRepresentativeId,
    stored,
    rolesSaved: saved !== null,
    applySaved(
      representatives: EditableRepresentative[],
      result: { revision?: string; savedAt?: number },
    ) {
      const own = representatives.find((entry) => entry.linkedBeneficialOwnerId === ownerId);
      setSaved({ representativeId: own?.id ?? null, representatives, onPage: false });
      if (result.revision) setSavedRevision(result.revision);
      setSavedAt(result.savedAt ?? null);
      setNewRepresentativeId(crypto.randomUUID());
      setView((shown) => ({ ...shown, editing: shown.openShare !== null }));
    },
    applyOwnerAdded(time: number | undefined) {
      setOwnerAdded(true);
      setSavedAt(time ?? null);
      setAddOwnerRole(false);
      setNewShare('');
      setEditing(false);
    },
    discard() {
      setIsRepresentative(Boolean(stored.representativeId));
      setAddOwnerRole(false);
      setNewShare('');
      setEditing(false);
    },
  };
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
  const roles = useRoleState(
    current,
    currentRevision,
    representativeId,
    owner?.id ?? null,
    pageLoadedAt,
  );
  const { editing, stored, isRepresentative, newRepresentativeId } = roles;
  const [rejection, setRejection] = useState<Rejection | null>(null);
  // Alle Formulare des Bereichs melden hierher; er zeigt die Abweisung auch geschlossen.
  const panel = useRef<HTMLDetailsElement>(null);
  const reportConflict = useConflictReport({ active: !disabled, element: panel });
  const showResult = (form: Rejection['form'], result: ActionResult) => {
    if (!result.ok) setRejection(result.error ? { form, message: result.error } : null);
    else roles.dismissDiscarded();
    // Wer die Berechtigung selbst entfernt, verwirft damit auch ihren offenen Anteil.
    if (result.ok && form === 'remove') roles.setOpenShare(null);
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
  const submittedRepresentatives = useMemo(() => {
    const kept = stored.representatives.map((entry) => ({ ...entry, isNew: false }));
    if (stored.representativeId) {
      return kept
        .filter((entry) => isRepresentative || entry.id !== stored.representativeId)
        .map((entry, position) => ({ ...entry, position }));
    }
    if (!isRepresentative || !owner) return kept;
    return [
      ...kept,
      {
        id: newRepresentativeId,
        fullName: owner.fullName,
        position: kept.length,
        linkedBeneficialOwnerId: owner.id,
        isNew: true,
      },
    ];
  }, [isRepresentative, newRepresentativeId, owner, stored]);
  const { state, pending, formProps } = useActionForm<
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
      if (!result.ok || !result.representatives) return result;
      replaceRepresentatives(result.representatives, result.savedAt);
      identitySetsChanged(result);
      if (result.reviewReset) markDraft();
      if (result.riskInvalidated) markRiskInvalidated();
      roles.applySaved(result.representatives, result);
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
            occasion={roles.discarded}
            entries={discardedShare(roles.discarded.share, owner)}
            onDismiss={roles.dismissDiscarded}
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
                  roles.setEditing(true);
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
                  roles.discard();
                }}
                aria-label="Rollenbearbeitung schließen"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form {...formProps} className="space-y-3">
              <GwgCheckFields checkId={checkId} clientId={clientId} />
              <input type="hidden" name="expectedRevision" value={roles.savedRevision} />
              <UnchangedDetails current={current} />
              <input
                type="hidden"
                name="representativesJson"
                value={JSON.stringify(submittedRepresentatives)}
              />

              <PersonRoleChoices
                owner={owner}
                ownerAdded={roles.ownerAdded}
                addOwnerRole={roles.addOwnerRole}
                setAddOwnerRole={roles.setAddOwnerRole}
                pending={pending}
                isRepresentative={isRepresentative}
                setIsRepresentative={roles.setIsRepresentative}
                representativeId={stored.representativeId}
                error={rejectionOf('roles')}
              />
              {state?.ok &&
                roles.rolesSaved &&
                roles.openShare !== null &&
                isRepresentative === Boolean(stored.representativeId) && (
                  <p className="alert-info-sm" role="status">
                    Rollen gespeichert. Der eingegebene Anteil ist noch nicht gespeichert.
                  </p>
                )}
            </form>

            {!owner && representativeId && roles.addOwnerRole && (
              <AddBeneficialOwnerRoleForm
                checkId={checkId}
                clientId={clientId}
                representativeId={representativeId}
                personName={personName}
                share={roles.newShare}
                onShareChange={roles.setNewShare}
                onSaved={roles.applyOwnerAdded}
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
                  value={owner}
                  shareNote={owner.shareNote}
                  revision={owner.revision}
                  defaultOpen
                  onOpenShareChange={roles.setOpenShare}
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

/** Eingegebener Anteil einer Doppelrolle, die inzwischen jemand anderes geändert hat. */
function discardedShare(share: string, owner: OwnerValue | null): DiscardedEntry[] {
  const isStored = Boolean(owner?.ownershipPct) && Number(owner?.ownershipPct) === Number(share);
  return share && !isStored ? [{ label: 'Anteil (%)', value: share }] : [];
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
  ownerAdded,
  addOwnerRole,
  setAddOwnerRole,
  pending,
  isRepresentative,
  setIsRepresentative,
  representativeId,
  error,
}: {
  owner: OwnerValue | null;
  /** Eben gespeichert; der Stand der Seite kennt die Rolle noch nicht. */
  ownerAdded: boolean;
  addOwnerRole: boolean;
  setAddOwnerRole: (value: boolean) => void;
  pending: boolean;
  isRepresentative: boolean;
  setIsRepresentative: (value: boolean) => void;
  representativeId: string | null;
  error: string | undefined;
}) {
  const isOwner = Boolean(owner) || ownerAdded;
  return (
    <>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          checked={isOwner || addOwnerRole}
          onChange={(event) => setAddOwnerRole(event.target.checked)}
          disabled={isOwner || pending}
          readOnly={isOwner}
        />
        Wirtschaftlich berechtigt
      </label>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          checked={isRepresentative}
          onChange={(event) => setIsRepresentative(event.target.checked)}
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
