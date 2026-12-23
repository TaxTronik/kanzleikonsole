'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { removeBeneficialOwnerAction, updateBeneficialOwnerAction } from './owner-actions';
import { type ActionResult, type SavedBeneficialOwner } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import { pageMissesSave } from './own-identity-sets';
import { useGwgEditState } from './edit-state-context';
import { GwgCheckFields } from './shown-check';
import { confirmDialog } from '@/components/ui/modal';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';
import { fmtDecimal } from '@/lib/fmt';

type BeneficialOwnerFormValue = {
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct: string;
  isPep: boolean;
};

function shareText(ownershipPct: string, shareNote: string | null): string {
  const share = ownershipPct ? `${fmtDecimal(Number(ownershipPct))} %` : 'nicht beziffert';
  return shareNote ? `${share} · laut Selbstauskunft: ${shareNote}` : share;
}

/** Gleicher Anteil unabhängig von der Schreibweise (`50` und `50.00`). */
function sameShare(left: string, right: string): boolean {
  return left === right || (left !== '' && right !== '' && Number(left) === Number(right));
}

/**
 * Angezeigter und bearbeiteter Stand samt Revision. Jeder neue Stand der Seite gilt
 * auch hier; ein eingegebener Anteil bleibt stehen. Wurde der Anteil inzwischen anderswo
 * geändert, behält die offene Eingabe ihre Revision, bis der Server sie einmal abgewiesen
 * hat: Erst danach ersetzt erneutes Speichern den fremden Anteil. Eine vor dem eigenen
 * Speichern geladene Seite gilt nicht mehr. `value` ist je Seitenstand ein neues Objekt;
 * die Revision allein erkennt eine Rücknahme nicht.
 */
function useOwnerState(value: BeneficialOwnerFormValue, revision: string, pageLoadedAt: number) {
  const [displayValue, setDisplayValue] = useState(value);
  const [draftValue, setDraftValue] = useState(value);
  const [currentRevision, setCurrentRevision] = useState(revision);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // Gespeicherter Anteil, auf dem die offene Eingabe beruht.
  const [baseShare, setBaseShare] = useState(value.ownershipPct);
  const [rejected, setRejected] = useState(false);
  // „Gespeichert.“ gilt nur, solange der gespeicherte Anteil noch der angezeigte ist.
  const [savedHolds, setSavedHolds] = useState(false);
  const [adopted, setAdopted] = useState(value);
  const shareOpen = !sameShare(draftValue.ownershipPct, displayValue.ownershipPct);
  if (adopted !== value) setAdopted(value);
  if (adopted !== value && !pageMissesSave({ loadedAt: pageLoadedAt }, savedAt)) {
    const share = value.ownershipPct;
    const keepsInput = shareOpen && !sameShare(draftValue.ownershipPct, share);
    if (!keepsInput || rejected || sameShare(share, baseShare)) {
      setCurrentRevision(revision);
      setBaseShare(share);
      setRejected(false);
    }
    if (!sameShare(share, displayValue.ownershipPct)) setSavedHolds(false);
    setDisplayValue(value);
    setDraftValue(keepsInput ? { ...value, ownershipPct: draftValue.ownershipPct } : value);
  }
  const applySaved = (
    saved: BeneficialOwnerFormValue,
    result: { revision?: string; savedAt?: number },
  ) => {
    setDisplayValue(saved);
    setDraftValue(saved);
    setBaseShare(saved.ownershipPct);
    setSavedHolds(true);
    if (result.revision) setCurrentRevision(result.revision);
    setSavedAt(result.savedAt ?? null);
  };
  return {
    displayValue,
    draftValue,
    setDraftValue,
    shareOpen,
    currentRevision,
    savedHolds,
    applySaved,
    markRejected: () => setRejected(true),
  };
}

/** Erfolgsmeldung am Anteil; `reviewReset` nennt die zurückgesetzte Einreichung. */
function ShareSavedMessage({ reviewReset }: { reviewReset?: boolean }) {
  return (
    <p className="text-xs text-emerald-700">
      Gespeichert.
      {reviewReset ? ' Die laufende Prüfung wurde zur erneuten Freigabe zurückgesetzt.' : ''}
    </p>
  );
}

function RejectionMessage({ error }: { error: string | undefined }) {
  return error ? <div className="alert-error-sm mb-2">{error}</div> : null;
}

export function BeneficialOwnerForm({
  ownerId,
  checkId,
  clientId,
  value,
  shareNote = null,
  revision,
  defaultOpen = false,
  onOpenShareChange,
  shareError,
  removeError,
  onSend,
  onResult,
}: {
  ownerId: string;
  checkId: string;
  clientId: string;
  value: BeneficialOwnerFormValue;
  /** Anteil im Wortlaut der Selbstauskunft, wenn er keine Prozentangabe ist. */
  shareNote?: string | null;
  revision: string;
  defaultOpen?: boolean;
  /** Meldet den eingegebenen, noch nicht gespeicherten Anteil; `null`: keiner. */
  onOpenShareChange?: (share: string | null) => void;
  /** Grund der letzten Abweisung; der Rollenbereich führt ihn für alle seine Formulare. */
  shareError: string | undefined;
  removeError: string | undefined;
  /** Unmittelbar vor dem Senden: Der Grund einer früheren Abweisung gilt nicht mehr. */
  onSend: () => void;
  /** Meldet jedes Ergebnis. */
  onResult: (form: 'share' | 'remove', result: ActionResult) => void;
}) {
  const router = useRouter();
  const { updatePerson, removeBeneficialOwner, identitySetsChanged, pageLoadedAt } =
    useGwgIdentitySubjects();
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const {
    displayValue,
    draftValue,
    setDraftValue,
    shareOpen,
    currentRevision,
    savedHolds,
    applySaved,
    markRejected,
  } = useOwnerState(value, revision, pageLoadedAt);
  const openShare = shareOpen ? draftValue.ownershipPct : null;
  useEffect(() => {
    onOpenShareChange?.(openShare);
    return () => onOpenShareChange?.(null);
  }, [onOpenShareChange, openShare]);
  const handleResult = (form: 'share' | 'remove', result: ActionResult) => {
    onResult(form, result);
    if (result.errorCode === 'CONFLICT') markRejected();
  };
  const { state, pending, formProps } = useActionForm<
    ActionResult &
      IdentitySetChanges & {
        reviewReset?: boolean;
        riskInvalidated?: boolean;
        revision?: string;
        saved?: SavedBeneficialOwner;
      }
  >(
    async (previous, data) => {
      const result = await callAction(() => updateBeneficialOwnerAction(previous, data));
      handleResult('share', result);
      if (!result.ok || !result.saved) return result;
      updatePerson({ ...result.saved, ownerId, representativeId: null }, result.savedAt);
      applySaved(result.saved, result);
      identitySetsChanged(result);
      // Setzt der Server die Risikobewertung zurück, muss das Risiko-Formular
      // seine CAS-Revision sofort nachziehen.
      if (result.riskInvalidated) markRiskInvalidated();
      if (result.reviewReset) markDraft();
      router.refresh();
      return result;
    },
    { afterSuccess: 'keep', onSend },
  );
  const {
    state: removeState,
    pending: removePending,
    formProps: removeFormProps,
  } = useActionForm<
    ActionResult & IdentitySetChanges & { removedOwnerId?: string; reviewReset?: boolean }
  >(
    async (previous, data) => {
      const result = await callAction(() => removeBeneficialOwnerAction(previous, data));
      handleResult('remove', result);
      if (!result.ok || !result.removedOwnerId) return result;
      removeBeneficialOwner(result.removedOwnerId, result.savedAt);
      identitySetsChanged(result);
      markRiskInvalidated();
      if (result.reviewReset) markDraft();
      router.refresh();
      return result;
    },
    {
      onSend,
      beforeSubmit: () =>
        confirmDialog(
          `${displayValue.fullName} wirklich aus dem aktuellen Prüfsnapshot entfernen? Ihre Ausweise müssen danach neu bestätigt und, falls nötig, neu zugeordnet werden.`,
          {
            title: 'Wirtschaftlich Berechtigten entfernen',
            confirmLabel: 'Entfernen',
            danger: true,
          },
        ),
    },
  );
  const id = (field: string) => `owner-${ownerId}-${field}`;

  if (removeState?.ok && removeState.removedOwnerId === ownerId) {
    return (
      <div className="alert-success-sm w-full">
        Die Person wurde aus dem aktuellen Prüfsnapshot entfernt. Frühere Prüfungen bleiben
        unverändert erhalten.
      </div>
    );
  }

  return (
    <div className="min-w-0 w-full">
      <p className="text-xs text-muted">
        Anteil: {shareText(displayValue.ownershipPct, shareNote)}
      </p>
      <details
        className="mt-3 rounded-md border border-default bg-surface-raised px-3 py-2"
        open={defaultOpen || undefined}
      >
        <summary className="cursor-pointer text-xs font-medium text-secondary">
          Angaben zur wirtschaftlichen Berechtigung
        </summary>
        <form {...formProps} className="mt-3 space-y-3">
          <input type="hidden" name="ownerId" value={ownerId} />
          <GwgCheckFields checkId={checkId} clientId={clientId} />
          <input type="hidden" name="expectedRevision" value={currentRevision} />
          <input type="hidden" name="fullName" value={draftValue.fullName} />
          <input type="hidden" name="birthDate" value={draftValue.birthDate} />
          <input type="hidden" name="birthPlace" value={draftValue.birthPlace} />
          <input type="hidden" name="nationality" value={draftValue.nationality} />
          <input type="hidden" name="residence" value={draftValue.residence} />
          <input type="hidden" name="isPep" value={draftValue.isPep ? 'true' : 'false'} />

          <div className="max-w-xs">
            <label className="label-sm" htmlFor={id('ownershipPct')}>
              Anteil (%)
            </label>
            <input
              id={id('ownershipPct')}
              name="ownershipPct"
              type="number"
              className="input"
              value={draftValue.ownershipPct}
              onChange={(event) =>
                setDraftValue((current) => ({ ...current, ownershipPct: event.target.value }))
              }
              step="0.01"
              min="0"
              max="100"
              disabled={pending || removePending}
            />
          </div>

          <p className="text-xs text-muted">
            Eine Änderung setzt eine bereits eingereichte Prüfung wieder auf Entwurf zurück.
          </p>
          <RejectionMessage error={shareError} />
          {state?.ok && savedHolds && !shareOpen && (
            <ShareSavedMessage reviewReset={state.reviewReset} />
          )}
          <button type="submit" className="btn-secondary text-xs" disabled={pending}>
            {pending ? 'Speichert…' : 'Rollendaten speichern'}
          </button>
        </form>
        <form {...removeFormProps} className="mt-3 border-t border-default pt-3">
          <input type="hidden" name="ownerId" value={ownerId} />
          <GwgCheckFields checkId={checkId} clientId={clientId} />
          <input type="hidden" name="expectedRevision" value={currentRevision} />
          <RejectionMessage error={removeError} />
          <button
            type="submit"
            className="btn-secondary text-xs text-red-700"
            disabled={removePending || pending}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {removePending ? 'Entfernt…' : 'Nicht mehr wirtschaftlich berechtigt'}
          </button>
        </form>
      </details>
    </div>
  );
}
