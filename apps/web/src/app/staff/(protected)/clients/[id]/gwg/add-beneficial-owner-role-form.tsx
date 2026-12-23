'use client';

import { useRouter } from 'next/navigation';
import { BadgePercent } from 'lucide-react';
import { addBeneficialOwnerRoleAction } from './owner-actions';
import type { ActionResult, IdentitySetChanges } from './_action-helpers';
import { useGwgEditState } from './edit-state-context';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import { GwgCheckFields } from './shown-check';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';

export function AddBeneficialOwnerRoleForm({
  checkId,
  clientId,
  representativeId,
  personName,
  share,
  onShareChange,
  onSaved,
  error,
  onSend,
  onResult,
}: {
  checkId: string;
  clientId: string;
  representativeId: string;
  personName: string;
  /** Eingegebener Anteil; der Rollenbereich nennt ihn, falls ein fremder Stand ihn ersetzt. */
  share: string;
  onShareChange: (share: string) => void;
  /** Schließt dieses Formular, bevor der neue Stand der Seite die Rolle nennt. */
  onSaved: (savedAt: number | undefined) => void;
  /** Grund der letzten Abweisung; der Rollenbereich führt ihn für alle seine Formulare. */
  error: string | undefined;
  /** Unmittelbar vor dem Senden: Der Grund einer früheren Abweisung gilt nicht mehr. */
  onSend: () => void;
  /** Meldet jedes Ergebnis. */
  onResult: (result: ActionResult) => void;
}) {
  const router = useRouter();
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const { identitySetsChanged } = useGwgIdentitySubjects();
  const { pending, formProps } = useActionForm<
    ActionResult & IdentitySetChanges & { createdOwnerId?: string; reviewReset?: boolean }
  >(
    async (previous, data) => {
      const result = await callAction(() => addBeneficialOwnerRoleAction(previous, data));
      onResult(result);
      if (!result.ok || !result.createdOwnerId) return result;
      identitySetsChanged(result);
      if (result.reviewReset) markDraft();
      markRiskInvalidated();
      onSaved(result.savedAt);
      router.refresh();
      return result;
    },
    { onSend },
  );

  return (
    <form
      {...formProps}
      className="max-w-2xl space-y-4 rounded-lg border border-default bg-surface-raised p-4"
    >
      <GwgCheckFields checkId={checkId} clientId={clientId} />
      <input type="hidden" name="representativeId" value={representativeId} />

      <div className="flex items-start gap-3">
        <span className="rounded-md border border-default bg-surface p-2 text-brand-600 dark:text-brand-300">
          <BadgePercent className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-semibold text-primary">
            Wirtschaftlich berechtigte Rolle für {personName}
          </p>
          <p className="mt-1 text-xs text-secondary">
            Die allgemeinen Angaben werden aus der Person übernommen. Hier fehlt nur noch der
            rollenspezifische Anteil.
          </p>
        </div>
      </div>

      <div className="max-w-xs rounded-md border border-default bg-surface p-3">
        <label className="label-sm" htmlFor={`owner-role-ownership-${representativeId}`}>
          Anteil (%)
        </label>
        <input
          id={`owner-role-ownership-${representativeId}`}
          name="ownershipPct"
          type="number"
          className="input"
          value={share}
          onChange={(event) => onShareChange(event.target.value)}
          step="0.01"
          min="0"
          max="100"
          disabled={pending}
        />
      </div>

      {error && <div className="alert-error-sm">{error}</div>}
      <button type="submit" className="btn-primary text-xs" disabled={pending}>
        {pending ? 'Speichert…' : 'Doppelrolle speichern'}
      </button>
    </form>
  );
}
