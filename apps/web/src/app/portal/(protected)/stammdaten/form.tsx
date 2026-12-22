'use client';

import { useState, useTransition } from 'react';
import { submitMasterChangeAction } from './actions';
import { callAction } from '@/lib/call-action';
import { normalizeCountryIso } from '@/lib/countries';
import { CLIENT_TEXT_LIMITS, MASTER_CHANGE_NOTE_LIMIT } from '@/lib/text-limits';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';

interface Stammdaten {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  invoiceEmail: string;
}

/** Vergleichswert: Leerraum und die Schreibweise des Landes sind keine Änderung. */
function comparable(field: keyof Stammdaten, value: string): string {
  return field === 'countryIso' ? (normalizeCountryIso(value) ?? '') : value.trim();
}

export function StammdatenForm({
  clientId,
  current,
  disabled,
  instanzName,
}: {
  clientId: string;
  current: Stammdaten;
  disabled: boolean;
  /** Angezeigter Name der Instanz (E21, server/settings/instanz-name.ts). */
  instanzName: string;
}) {
  const [draft, setDraft] = useState<Stammdaten>(current);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>();
  const [success, setSuccess] = useState(false);
  const [isPending, start] = useTransition();

  function set<K extends keyof Stammdaten>(k: K, v: string) {
    setDraft((d) => ({ ...d, [k]: v }));
  }

  function changedFields(): Partial<Stammdaten> {
    const out: Partial<Stammdaten> = {};
    (Object.keys(current) as Array<keyof Stammdaten>).forEach((k) => {
      const next = comparable(k, draft[k]);
      if (comparable(k, current[k]) !== next) out[k] = next;
    });
    return out;
  }

  function submit() {
    setError(null);
    setFieldErrors(undefined);
    setSuccess(false);
    const changes = changedFields();
    if (Object.keys(changes).length === 0) {
      setError('Keine Änderungen vorgenommen.');
      return;
    }
    start(async () => {
      const r = await callAction(() =>
        submitMasterChangeAction({
          clientId,
          fields: changes,
          note: note.trim() || null,
        }),
      );
      if (!r.ok) {
        setFieldErrors(r.fieldErrors);
        setError(r.error ?? 'Fehler beim Einreichen.');
        return;
      }
      setSuccess(true);
    });
  }

  const fieldDef: Array<[keyof Stammdaten, string, string?]> = [
    ['name', 'Name / Firma'],
    ['street', 'Straße'],
    ['postalCode', 'PLZ'],
    ['city', 'Ort'],
    ['countryIso', 'Land (ISO-2)'],
    ['invoiceEmail', 'Rechnungs-Mail'],
  ];

  return (
    <div className="card p-6 space-y-4">
      {fieldDef.map(([k, label]) => {
        const isChanged = !disabled && comparable(k, current[k]) !== comparable(k, draft[k]);
        return (
          <div key={k}>
            <label className="label" htmlFor={`f-${k}`}>
              {label}
            </label>
            <input
              id={`f-${k}`}
              type={k === 'invoiceEmail' ? 'email' : 'text'}
              value={draft[k]}
              onChange={(e) => set(k, e.target.value)}
              disabled={disabled || isPending}
              maxLength={CLIENT_TEXT_LIMITS[k]}
              className={'input' + (isChanged ? ' ring-2 ring-yellow-400 border-yellow-400' : '')}
              {...fieldErrorProps(`fields.${k}`, fieldErrors)}
            />
            <FieldError name={`fields.${k}`} errors={fieldErrors?.[`fields.${k}`]} />
            {isChanged && (
              <p className="text-xs text-yellow-700 mt-1">Bisher: {current[k] || '—'}</p>
            )}
          </div>
        );
      })}

      <div>
        <label className="label" htmlFor="note">
          Nachricht an {instanzName} (optional)
        </label>
        <textarea
          id="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={MASTER_CHANGE_NOTE_LIMIT}
          disabled={disabled || isPending}
          placeholder="z. B. Grund der Änderung"
          className="input text-sm"
          {...fieldErrorProps('note', fieldErrors)}
        />
        <FieldError name="note" errors={fieldErrors?.note} />
      </div>

      {error && <div className="alert-error-sm">{error}</div>}
      {success && (
        <div className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
          Ihre Änderung wurde an {instanzName} übermittelt. Das Ergebnis steht nach der Prüfung im
          Verlauf.
        </div>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={disabled || isPending}
        className="btn-primary"
      >
        {isPending ? 'Sendet…' : 'Änderung einreichen'}
      </button>
      {disabled && (
        <p className="text-xs text-muted">
          Bestehende Anfrage wird gerade von {instanzName} geprüft.
        </p>
      )}
    </div>
  );
}
