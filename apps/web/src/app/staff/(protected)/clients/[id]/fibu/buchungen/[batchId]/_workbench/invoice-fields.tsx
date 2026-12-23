'use client';

// =============================================================================
// Pflichtangaben der Rechnung zu den gewählten Steuerregeln
// Fachkatalog: FIBU-TAX-KEY-001, FIBU-TAX-FACT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `TaxEvidenceSection`. Welche Felder
// nötig sind, sagen `pflichtangaben`/`pflichtangabenDerRegeln` und
// `leistungsdatumNoetig` aus `@taxtronik/fibu-contract/anzeige`; die
// Bezeichnungen kommen aus `RECHNUNGSANGABE`. Wie im Quellstand darf
// gespeichert werden; fehlende Angaben machen den Stapel prüfpflichtig und
// sperren die Freigabe (fibu). `missingPostingHints` nennt sie vorab.
// =============================================================================

import { RECHNUNGSANGABE, text } from '@taxtronik/fibu-contract/anzeige';

const DATE_FIELDS = new Set(['invoiceDate', 'invoiceReceivedDate']);

export function InvoiceFields({
  fields,
  values,
  disabled,
  idPrefix = 'fibu-invoice',
  onChange,
}: {
  fields: readonly string[];
  values: Readonly<Record<string, string>>;
  disabled: boolean;
  idPrefix?: string;
  onChange: (next: Readonly<Record<string, string>>) => void;
}) {
  if (fields.length === 0) return null;
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-3 rounded border border-default p-3 sm:grid-cols-3">
      <legend className="px-1 text-sm font-semibold text-primary">
        Pflichtangaben der Rechnung
      </legend>
      {fields.map((field) => (
        <label key={field} className="label-sm" htmlFor={`${idPrefix}-${field}`}>
          {text(RECHNUNGSANGABE, field)}
          <input
            id={`${idPrefix}-${field}`}
            className="input mt-1"
            type={DATE_FIELDS.has(field) ? 'date' : 'text'}
            disabled={disabled}
            value={values[field] ?? ''}
            onChange={(event) => onChange({ ...values, [field]: event.target.value })}
          />
        </label>
      ))}
    </fieldset>
  );
}

/** Vorab-Hinweise: Angaben, ohne die Freigabe oder Festschreiben abgelehnt werden. */
export function missingPostingHints(input: {
  readonly fields: readonly string[];
  readonly values: Readonly<Record<string, string>>;
  readonly serviceDateRequired: boolean;
  readonly serviceDate: string;
}): string[] {
  const missing = input.fields
    .filter((field) => !(input.values[field] ?? '').trim())
    .map((field) => text(RECHNUNGSANGABE, field));
  if (input.serviceDateRequired && !input.serviceDate) missing.unshift('Leistungsdatum');
  return missing;
}

export function MissingHints({ hints }: { hints: readonly string[] }) {
  if (hints.length === 0) return null;
  return (
    <p className="alert-warning" role="note">
      Für Freigabe und Festschreiben fehlt noch: {hints.join(', ')}.
    </p>
  );
}
