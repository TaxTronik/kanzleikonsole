'use client';

import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { confirmDialog } from '@/components/ui/modal';
import { removeBeneficialOwnerAction } from './owner-actions';
import type { SavedGwgPersonGeneral } from './owner-actions';
import type { ActionResult, IdentitySetChanges } from './_action-helpers';
import { useGwgActionForm } from './conflict-notice';
import { useGwgEditState } from './edit-state-context';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import { GwgCheckFields } from './shown-check';

/**
 * Entfernt eine erfasste Person aus der Prüfung einer natürlichen Person als Mandant. Nach
 * einem Wechsel der Mandantenart sind das oft die wirtschaftlich Berechtigten des früheren
 * Rechtsträgers; ihr PEP-Status verlangte sonst eine Bewertung, die auf den Mandanten nicht
 * zutrifft (GWG-IDENTIFICATION-EVIDENCE-001).
 */
export function RemoveDisclosedPersonForm({
  ownerId,
  checkId,
  clientId,
  person,
  revision,
}: {
  ownerId: string;
  checkId: string;
  clientId: string;
  person: SavedGwgPersonGeneral;
  revision: string;
}) {
  const router = useRouter();
  const { fullName: name } = person;
  const { removeDisclosedPerson, identitySetsChanged } = useGwgIdentitySubjects();
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const { state, pending, formProps } = useGwgActionForm<
    ActionResult & IdentitySetChanges & { reviewReset?: boolean }
  >(removeBeneficialOwnerAction, {
    onResult: (result) => {
      if (!result?.ok) return;
      // Zählt zum Personenstand, den der Ausweis des Mandanten beim Bestätigen nennt.
      removeDisclosedPerson(person, result.savedAt);
      identitySetsChanged(result);
      markRiskInvalidated();
      if (result.reviewReset) markDraft();
      router.refresh();
    },
    beforeSubmit: () =>
      confirmDialog(
        `${name} aus dieser Prüfung entfernen? Alle hier erfassten Angaben zu dieser Person entfallen, und eine gespeicherte Risikobewertung ist neu zu speichern. Frühere Prüfungen bleiben unverändert.`,
        { title: 'Erfasste Person entfernen', confirmLabel: 'Entfernen', danger: true },
      ),
  });
  return (
    <form {...formProps} className="space-y-2">
      <input type="hidden" name="ownerId" value={ownerId} />
      <GwgCheckFields checkId={checkId} clientId={clientId} />
      <input type="hidden" name="expectedRevision" value={revision} />
      {state?.error && <div className="alert-error-sm">{state.error}</div>}
      <button
        type="submit"
        className="btn-secondary text-xs text-red-700"
        disabled={pending}
        aria-label={`${name} aus dieser Prüfung entfernen`}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        {pending ? 'Entfernt…' : 'Person entfernen'}
      </button>
    </form>
  );
}
