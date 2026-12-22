'use client';
import { RefreshCw } from 'lucide-react';
import { ActionFormError, useActionForm } from '@/components/action-form';
import { refreshScreeningSourceAction } from './actions';
export function RefreshScreeningForm() {
  const { state, pending, formProps } = useActionForm(refreshScreeningSourceAction);
  return (
    <form {...formProps}>
      <button disabled={pending} className="btn-primary">
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        {pending ? 'Offizielle Liste wird geladen …' : 'EU-Liste jetzt abrufen'}
      </button>
      <ActionFormError state={state} errorDisplay="inline" />
      <p role="status" className={state?.ok ? 'mt-3 text-sm text-secondary' : 'sr-only'}>
        {state?.ok
          ? 'Quelle erfolgreich geprüft. Automatische Folgeprüfungen werden mit dem nächsten täglichen Lauf ergänzt.'
          : ''}
      </p>
    </form>
  );
}
