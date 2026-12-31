'use client';

import { useState } from 'react';
import { reportAbsenceAction } from './actions';
import { useActionForm } from '@/components/action-form';
import { FieldError, FormErrorSummary, fieldErrorProps } from '@/components/form-errors';

// iter87: generische Abwesenheitsmeldung (krank / sonstige). Der Grund ist
// vertraulich — sichtbar nur für die meldende Person und Entscheidungsträger;
// Kalender zeigen nur „abw.".
export function AbsenceForm() {
  const [kind, setKind] = useState<'SICKNESS' | 'OTHER'>('SICKNESS');
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm(reportAbsenceAction, { onSuccess: () => setKind('SICKNESS') });
  const fieldErrors = state?.fieldErrors;

  return (
    <form {...formProps} className="space-y-3">
      <FormErrorSummary
        error={state?.error}
        fieldErrors={fieldErrors}
        fieldIds={{
          startDate: 'absence-startDate',
          endDate: 'absence-endDate',
          notes: 'absence-notes',
        }}
      />
      <div>
        <label className="label" htmlFor="absence-kind">
          Art
        </label>
        <select
          id="absence-kind"
          name="kind"
          className="input"
          value={kind}
          onChange={(e) => setKind(e.target.value as 'SICKNESS' | 'OTHER')}
        >
          <option value="SICKNESS">Krankheit</option>
          <option value="OTHER">Sonstige Abwesenheit (Fortbildung, Sonderurlaub …)</option>
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="absence-startDate">
            Erster Tag
          </label>
          <input
            id="absence-startDate"
            name="startDate"
            type="date"
            className="input"
            required
            {...fieldErrorProps('startDate', fieldErrors, { prefix: 'absence' })}
          />
          <FieldError name="startDate" errors={fieldErrors?.startDate} prefix="absence" />
        </div>
        <div>
          <label className="label" htmlFor="absence-endDate">
            Letzter (optional)
          </label>
          <input
            id="absence-endDate"
            name="endDate"
            type="date"
            className="input"
            {...fieldErrorProps('endDate', fieldErrors, { prefix: 'absence' })}
          />
          <FieldError name="endDate" errors={fieldErrors?.endDate} prefix="absence" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="absence-notes">
          Grund/Notizen (optional)
        </label>
        <textarea
          id="absence-notes"
          name="notes"
          rows={2}
          className="input"
          maxLength={1000}
          {...fieldErrorProps('notes', fieldErrors, { prefix: 'absence' })}
        />
        <FieldError name="notes" errors={fieldErrors?.notes} prefix="absence" />
        <p className="text-[11px] text-disabled mt-1">
          Nur für Sie und Entscheidungsträger sichtbar — im Kalender erscheint nur „abw.".
        </p>
      </div>
      {state?.ok && <div className="alert-success-sm">Eingetragen.</div>}
      <button type="submit" className="btn-primary w-full" disabled={isPending}>
        {isPending
          ? 'Speichert…'
          : kind === 'SICKNESS'
            ? 'Krankmeldung speichern'
            : 'Abwesenheit melden'}
      </button>
    </form>
  );
}
