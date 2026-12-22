import { useId } from 'react';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { PAYROLL_NUMBER, payrollLabel, type PayrollField } from '@/server/payroll/definition';
export function PayrollFields({
  fields,
  answers,
  disabled = false,
}: {
  fields: PayrollField[];
  answers: Record<string, string>;
  disabled?: boolean;
}) {
  const formId = useId();
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {fields.map((field) => (
        <div
          key={field.key}
          className={`min-w-0 break-words ${field.type === 'textarea' ? 'md:col-span-2' : ''}`}
        >
          <label htmlFor={`${formId}-${field.key}`}>
            {field.label}
            {field.required ? ' *' : ''}
          </label>
          {field.type === 'number' ? (
            <Betragsfeld
              id={`${formId}-${field.key}`}
              className="input block w-full"
              name={field.key}
              regel={PAYROLL_NUMBER}
              defaultValue={answers[field.key] ?? ''}
              disabled={disabled}
            />
          ) : field.type === 'select' ? (
            // Der key überträgt einen neuen Serverwert; `defaultValue` allein bliebe stehen.
            <select
              key={answers[field.key] ?? ''}
              id={`${formId}-${field.key}`}
              className="input block w-full"
              name={field.key}
              defaultValue={answers[field.key] ?? ''}
              disabled={disabled}
            >
              <option value="">Bitte wählen</option>
              {field.options?.map((option) => (
                <option key={option} value={option}>
                  {payrollLabel('option', option)}
                </option>
              ))}
            </select>
          ) : field.type === 'textarea' ? (
            <textarea
              id={`${formId}-${field.key}`}
              className="input block w-full"
              name={field.key}
              maxLength={4000}
              rows={3}
              defaultValue={answers[field.key] ?? ''}
              disabled={disabled}
            />
          ) : (
            <input
              id={`${formId}-${field.key}`}
              className="input block w-full"
              name={field.key}
              type={field.type === 'date' ? 'date' : 'text'}
              maxLength={4000}
              defaultValue={answers[field.key] ?? ''}
              disabled={disabled}
            />
          )}
        </div>
      ))}
    </div>
  );
}
