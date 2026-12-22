'use client';

import { useId, type ReactNode } from 'react';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';
import { SUBSUMTION_TEXT_LIMITS } from '@/lib/text-limits';

/** Fehler eines Feldes samt seiner Listeneinträge (`normAnker.0`). */
function errorsFor(name: string, fieldErrors: FieldErrors | undefined): string[] {
  return Object.entries(fieldErrors ?? {}).flatMap(([path, messages]) =>
    path === name || path.startsWith(`${name}.`) ? (messages ?? []) : [],
  );
}

/**
 * Textfeld der Subsumtion mit der Höchstlänge des Server-Schemas; eine Ablehnung
 * steht direkt am Feld. Mit `rows` mehrzeilig. Ohne `limit` begrenzt nur der Server.
 */
export function MarkingTextField({
  name,
  label,
  value,
  onChange,
  limit,
  fieldErrors,
  rows,
  placeholder,
  className = 'mt-0.5 w-full rounded border border-default bg-surface px-2 py-1',
}: {
  name: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  limit?: keyof typeof SUBSUMTION_TEXT_LIMITS;
  fieldErrors?: FieldErrors;
  rows?: number;
  placeholder?: string;
  className?: string;
}) {
  const prefix = useId();
  const errors = errorsFor(name, fieldErrors);
  const control = {
    value,
    maxLength: limit && SUBSUMTION_TEXT_LIMITS[limit],
    placeholder,
    className,
    ...fieldErrorProps(name, { [name]: errors }, { prefix }),
  };
  return (
    <div className="text-xs">
      <label className="block">
        <span className="text-muted">{label}</span>
        {rows ? (
          <textarea {...control} rows={rows} onChange={(event) => onChange(event.target.value)} />
        ) : (
          <input {...control} onChange={(event) => onChange(event.target.value)} />
        )}
      </label>
      <FieldError name={name} errors={errors} prefix={prefix} />
    </div>
  );
}
