'use client';

import { createVacationRequestAction } from './actions';
import { useActionForm } from '@/components/action-form';
import { FieldError, FormErrorSummary, fieldErrorProps } from '@/components/form-errors';

export function VacationForm() {
  const { state, pending: isPending, formProps } = useActionForm(createVacationRequestAction);
  const fieldErrors = state?.fieldErrors;

  return (
    <form {...formProps} className="space-y-3">
      <FormErrorSummary
        error={state?.error}
        fieldErrors={fieldErrors}
        fieldIds={{
          startDate: 'vac-startDate',
          endDate: 'vac-endDate',
          reason: 'vac-reason',
        }}
      />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="vac-startDate">
            Von
          </label>
          <input
            id="vac-startDate"
            name="startDate"
            type="date"
            className="input"
            required
            {...fieldErrorProps('startDate', fieldErrors, { prefix: 'vac' })}
          />
          <FieldError name="startDate" errors={fieldErrors?.startDate} prefix="vac" />
        </div>
        <div>
          <label className="label" htmlFor="vac-endDate">
            Bis
          </label>
          <input
            id="vac-endDate"
            name="endDate"
            type="date"
            className="input"
            required
            {...fieldErrorProps('endDate', fieldErrors, { prefix: 'vac' })}
          />
          <FieldError name="endDate" errors={fieldErrors?.endDate} prefix="vac" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="vac-reason">
          Grund (optional)
        </label>
        <textarea
          id="vac-reason"
          name="reason"
          rows={2}
          className="input"
          maxLength={1000}
          {...fieldErrorProps('reason', fieldErrors, { prefix: 'vac' })}
        />
        <FieldError name="reason" errors={fieldErrors?.reason} prefix="vac" />
      </div>
      {state?.ok && <div className="alert-success-sm">Antrag gestellt.</div>}
      <button type="submit" className="btn-primary w-full" disabled={isPending}>
        {isPending ? 'Sendet…' : 'Antrag stellen'}
      </button>
    </form>
  );
}
