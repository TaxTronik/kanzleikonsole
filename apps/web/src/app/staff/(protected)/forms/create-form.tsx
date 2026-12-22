'use client';

import { useRouter } from 'next/navigation';
import { createFormTemplateAction } from './actions';
import { useActionForm } from '@/components/action-form';

export function CreateFormForm() {
  const router = useRouter();
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm(createFormTemplateAction, {
    onSuccess: ({ id }) => {
      if (id) router.push(`/staff/forms/${id}`);
    },
  });

  return (
    <form {...formProps} className="space-y-3">
      <div>
        <label className="label" htmlFor="form-name">
          Name
        </label>
        <input
          id="form-name"
          name="name"
          type="text"
          className="input"
          required
          minLength={2}
          maxLength={100}
          placeholder="Steuerunterlagen 2025"
        />
      </div>
      <div>
        <label className="label" htmlFor="form-description">
          Beschreibung
        </label>
        <textarea
          id="form-description"
          name="description"
          rows={2}
          maxLength={500}
          className="input"
        />
      </div>
      {state?.error && <div className="alert-error-sm">{state.error}</div>}
      <button type="submit" className="btn-primary" disabled={isPending}>
        {isPending ? 'Speichert…' : 'Vorlage anlegen'}
      </button>
    </form>
  );
}
