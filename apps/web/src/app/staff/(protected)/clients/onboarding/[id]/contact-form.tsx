'use client';

// Formularhülle des Kontaktschritts: Fehlermeldung samt Rückfrage, wenn die
// E-Mail schon zu einem Ansprechpartner gehört. Die Felder kommen vorbelegt aus
// der Seite, der Absendeknopf steht über `form={id}` außerhalb.

import type { ReactNode } from 'react';
import { useActionForm, type FormAction } from '@/components/action-form';
import { ExistingContactConfirmation } from '@/components/contact-invite-feedback';
import { FieldErrorsProvider, FormErrorSummary } from '@/components/form-errors';
import type { OnboardingContactResult } from './actions';

export function OnboardingContactForm({
  id,
  action,
  fieldIds,
  children,
}: {
  id: string;
  action: FormAction<OnboardingContactResult>;
  fieldIds: Record<string, string>;
  children: ReactNode;
}) {
  const { state, formProps } = useActionForm(action);
  return (
    <form id={id} autoComplete="off" className="space-y-4" {...formProps}>
      <FormErrorSummary error={state?.error} fieldErrors={state?.fieldErrors} fieldIds={fieldIds} />
      <ExistingContactConfirmation contact={state?.existingContact} />
      <FieldErrorsProvider fieldErrors={state?.fieldErrors}>{children}</FieldErrorsProvider>
    </form>
  );
}
