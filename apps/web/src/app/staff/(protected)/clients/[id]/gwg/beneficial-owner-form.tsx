'use client';

import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { removeBeneficialOwnerAction, updateBeneficialOwnerAction } from './owner-actions';
import { type ActionResult, type SavedBeneficialOwner } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import { SHARE_RULES, type OwnerShare } from './person-roles-state';
import {
  applySave,
  enterInput,
  latestVersion,
  shownRecord,
  showsOwnSave,
  type RecordDraft,
} from './record-draft';
import { useGwgEditState } from './edit-state-context';
import { GwgCheckFields } from './shown-check';
import { confirmDialog } from '@/components/ui/modal';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';
import { fmtDecimal } from '@/lib/fmt';

function shareText(ownershipPct: string, shareNote: string | null): string {
  const share = ownershipPct ? `${fmtDecimal(Number(ownershipPct))} %` : 'nicht beziffert';
  return shareNote ? `${share} · laut Selbstauskunft: ${shareNote}` : share;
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
  draft,
  setDraft,
  shareNote = null,
  shareError,
  removeError,
  onSend,
  onResult,
}: {
  ownerId: string;
  checkId: string;
  clientId: string;
  /** Der Rollenbereich hält die Eingabe; sie soll dieses Formular überdauern. */
  draft: RecordDraft<OwnerShare>;
  setDraft: (change: (draft: RecordDraft<OwnerShare>) => RecordDraft<OwnerShare>) => void;
  /** Anteil im Wortlaut der Selbstauskunft, wenn er keine Prozentangabe ist. */
  shareNote?: string | null;
  /** Grund der letzten Abweisung; der Rollenbereich führt ihn für alle seine Formulare. */
  shareError: string | undefined;
  removeError: string | undefined;
  /** Unmittelbar vor dem Senden: Der Grund einer früheren Abweisung gilt nicht mehr. */
  onSend: () => void;
  /** Meldet jedes Ergebnis. */
  onResult: (form: 'share' | 'remove', result: ActionResult) => void;
}) {
  const router = useRouter();
  const { updatePerson, removeBeneficialOwner, identitySetsChanged } = useGwgIdentitySubjects();
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const { value: stored } = latestVersion(draft);
  const shown = shownRecord(draft);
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
      onResult('share', result);
      const { saved, revision, savedAt } = result;
      if (!result.ok || !saved) return result;
      updatePerson({ ...saved, ownerId, representativeId: null }, savedAt);
      setDraft((current) =>
        applySave(current, { value: { ...current.stored, ...saved }, revision, savedAt }),
      );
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
      onResult('remove', result);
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
          `${stored.fullName} wirklich aus dem aktuellen Prüfsnapshot entfernen? Ihre Ausweise müssen danach neu bestätigt und, falls nötig, neu zugeordnet werden.`,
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
      <p className="text-xs text-muted">Anteil: {shareText(stored.ownershipPct, shareNote)}</p>
      <details className="mt-3 rounded-md border border-default bg-surface-raised px-3 py-2" open>
        <summary className="cursor-pointer text-xs font-medium text-secondary">
          Angaben zur wirtschaftlichen Berechtigung
        </summary>
        <form {...formProps} className="mt-3 space-y-3">
          <input type="hidden" name="ownerId" value={ownerId} />
          <GwgCheckFields checkId={checkId} clientId={clientId} />
          <input type="hidden" name="expectedRevision" value={draft.revision} />
          <input type="hidden" name="fullName" value={shown.fullName} />
          <input type="hidden" name="birthDate" value={shown.birthDate} />
          <input type="hidden" name="birthPlace" value={shown.birthPlace} />
          <input type="hidden" name="nationality" value={shown.nationality} />
          <input type="hidden" name="residence" value={shown.residence} />
          <input type="hidden" name="isPep" value={shown.isPep ? 'true' : 'false'} />

          <div className="max-w-xs">
            <label className="label-sm" htmlFor={id('ownershipPct')}>
              Anteil (%)
            </label>
            <input
              id={id('ownershipPct')}
              name="ownershipPct"
              type="number"
              className="input"
              value={shown.ownershipPct}
              onChange={(event) =>
                setDraft((current) => enterInput(current, { ownershipPct: event.target.value }))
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
          {state?.ok && showsOwnSave(draft, SHARE_RULES) && (
            <ShareSavedMessage reviewReset={state.reviewReset} />
          )}
          <button type="submit" className="btn-secondary text-xs" disabled={pending}>
            {pending ? 'Speichert…' : 'Rollendaten speichern'}
          </button>
        </form>
        <form {...removeFormProps} className="mt-3 border-t border-default pt-3">
          <input type="hidden" name="ownerId" value={ownerId} />
          <GwgCheckFields checkId={checkId} clientId={clientId} />
          <input type="hidden" name="expectedRevision" value={draft.revision} />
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
