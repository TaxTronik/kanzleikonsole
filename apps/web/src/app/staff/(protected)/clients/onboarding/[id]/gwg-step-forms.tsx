'use client';

import { ActionFormError } from '@/components/action-form';
import { FieldError, fieldErrorProps, FormErrorSummary } from '@/components/form-errors';
import { useGwgActionForm } from '../../[id]/gwg/conflict-notice';
import { onboardingCaptureGwgInOfficeAction, onboardingSendGwgAction } from './actions';

// Beide Formulare verschwinden, sobald die Prüfung freigegeben ist. Weist der Server
// deshalb ab, zeigt `GwgConflictNotice` um den Schritt den Grund.

const FIELD_IDS = { inviteName: 'inviteName', inviteEmail: 'inviteEmail' };

export function GwgOfficeCaptureForm({ clientId }: { clientId: string }) {
  const { state, formProps } = useGwgActionForm(onboardingCaptureGwgInOfficeAction);
  return (
    <form {...formProps} className="mb-4 rounded-md border border-default p-4">
      <input type="hidden" name="clientId" value={clientId} />
      <p className="mb-2 text-sm font-medium text-primary">Alternativ: selbst erfassen</p>
      <p className="mb-3 text-xs text-muted">
        Zum Beispiel bei einem persönlichen Termin mit gescanntem Ausweis. Offene Einladungslinks
        werden widerrufen; vorhandene Entwürfe, Einreichungen und Dateien bleiben erhalten.
        Identifizierung, Risiko- und Berufsträgerprüfung sowie der Ansprechpartner bleiben
        erforderlich.
      </p>
      <button type="submit" className="btn-secondary text-sm">
        Selbst erfassen
      </button>
      <ActionFormError state={state} errorDisplay="inline" />
    </form>
  );
}

/** Der Absendeknopf steht außerhalb (`form={id}`). */
export function GwgInviteForm({
  id,
  clientId,
  latestInviteId,
  defaultName,
  defaultEmail,
}: {
  id: string;
  clientId: string;
  latestInviteId: string;
  defaultName: string;
  defaultEmail: string;
}) {
  const { state, formProps } = useGwgActionForm(onboardingSendGwgAction);
  const fieldErrors = state?.fieldErrors;
  return (
    <form id={id} {...formProps} className="space-y-4">
      {state && !state.ok && (
        // Mit Feldfehlern nennt die Zusammenfassung nur diese; dass nichts versendet wurde,
        // steht dann im Titel.
        <FormErrorSummary
          error={state.error}
          fieldErrors={fieldErrors}
          fieldIds={FIELD_IDS}
          title={
            fieldErrors
              ? 'Es wurde keine Einladung versendet. Bitte prüfen Sie Ihre Angaben.'
              : undefined
          }
        />
      )}
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="expectedLatestInviteId" value={latestInviteId} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="inviteName">
            Name des Mandanten <span className="text-red-600">*</span>
          </label>
          <input
            id="inviteName"
            name="inviteName"
            type="text"
            required
            maxLength={200}
            defaultValue={defaultName}
            className="input"
            {...fieldErrorProps('inviteName', fieldErrors)}
          />
          <FieldError name="inviteName" errors={fieldErrors?.['inviteName']} />
        </div>
        <div>
          <label className="label" htmlFor="inviteEmail">
            E-Mail <span className="text-red-600">*</span>
          </label>
          <input
            id="inviteEmail"
            name="inviteEmail"
            type="email"
            required
            maxLength={255}
            defaultValue={defaultEmail}
            className="input"
            {...fieldErrorProps('inviteEmail', fieldErrors)}
          />
          <FieldError name="inviteEmail" errors={fieldErrors?.['inviteEmail']} />
        </div>
      </div>
    </form>
  );
}
