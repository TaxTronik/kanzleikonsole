'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  saveAdminFieldsAction,
  saveGwgFieldsAction,
  setResponsibilitiesAction,
  setMandateEndAction,
  type ActionResult,
} from './actions';
import { fmtDateShort } from '@/lib/fmt';
import { CLIENT_TEXT_LIMITS } from '@/lib/text-limits';
import {
  FieldError,
  FieldErrorsProvider,
  FormErrorSummary,
  fieldErrorProps,
  useFieldErrors,
} from '@/components/form-errors';
import { useActionForm, type FormAction } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';

/**
 * Nach dem Speichern zeigt das Formular den gespeicherten Stand. Der Refresh
 * holt die übrigen Karten der Seite nach. Auswahlfelder der Server-Component
 * brauchen dafür `key={gespeicherterWert}`: React übernimmt einen geänderten
 * `defaultValue` bei <select> nicht.
 */
function useStammdatenForm(action: FormAction<ActionResult>) {
  const router = useRouter();
  return useActionForm(action, { afterSuccess: 'keep', onSuccess: () => router.refresh() });
}

/** Feld-ID der Stammdatenfelder (Sprungziel der Fehlerzusammenfassung). */
function stammdatenFieldId(name: string): string {
  return `client-${name}`;
}

/**
 * Fehlerzusammenfassung am Ende der Karte (dort stand die Meldung bisher) und
 * Feldfehler für die server-gerenderten Felder in `children`.
 */
function StammdatenErrors({
  state,
  fieldIds,
}: {
  state: ActionResult | null;
  fieldIds?: Record<string, string>;
}) {
  if (!state || state.ok) return null;
  return (
    <div className="mt-4">
      <FormErrorSummary error={state.error} fieldErrors={state.fieldErrors} fieldIds={fieldIds} />
    </div>
  );
}

/**
 * Eingabefeld der Stammdaten (Label, Feld, Feldfehler). Client-Komponente,
 * damit es die Feldfehler des umgebenden Formulars liest; Initialwerte kommen
 * weiterhin aus der Server-Component.
 */
export function StammdatenField({
  label,
  name,
  defaultValue,
  type = 'text',
  required,
  placeholder,
  colspan,
}: {
  label: string;
  name: keyof typeof CLIENT_TEXT_LIMITS;
  defaultValue: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  colspan?: 2;
}) {
  const fieldErrors = useFieldErrors();
  const id = stammdatenFieldId(name);
  return (
    <div className={colspan === 2 ? 'col-span-2' : ''}>
      <label className="label-sm" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        name={name}
        defaultValue={defaultValue}
        required={required}
        placeholder={placeholder}
        maxLength={CLIENT_TEXT_LIMITS[name]}
        className="input w-full"
        {...fieldErrorProps(name, fieldErrors)}
      />
      <FieldError name={name} errors={fieldErrors?.[name]} />
    </div>
  );
}

interface RevisionFormProps {
  clientId: string;
  /** Stand der Vorbelegung, siehe stammdaten-stand.ts. */
  revision: string;
  children: ReactNode;
}

/** Save-Button mit Pending-Label. */
function SaveButton({
  isPending,
  label,
  savingLabel,
}: {
  isPending: boolean;
  label: string;
  savingLabel?: string;
}) {
  return (
    <button type="submit" className="btn-primary" disabled={isPending}>
      {isPending ? (savingLabel ?? 'Speichert…') : label}
    </button>
  );
}

/**
 * Sektion 1 — Verwaltungsdaten (frei änderbar).
 * Children = die echten Form-Felder, vom Server-Component übergeben (damit der
 * Initialwert serverseitig vorgehalten wird).
 */
export function AdminFieldsForm({ clientId, revision, children }: RevisionFormProps) {
  const { state, pending: isPending, formProps } = useStammdatenForm(saveAdminFieldsAction);

  return (
    <form {...formProps} autoComplete="off" className="card p-6 mb-6">
      <h2 className="text-sm font-medium text-primary mb-4">Verwaltung (frei änderbar)</h2>
      <input type="hidden" name="clientId" value={clientId} />
      <FormRevision revision={revision} result={state} />
      <FieldErrorsProvider fieldErrors={state?.fieldErrors}>{children}</FieldErrorsProvider>
      <StammdatenErrors
        state={state}
        fieldIds={{
          datevNo: stammdatenFieldId('datevNo'),
          addisonNo: stammdatenFieldId('addisonNo'),
          invoiceEmail: stammdatenFieldId('invoiceEmail'),
          priority: 'client-priority',
          internalNotes: 'client-internal-notes',
          vertraulich: 'client-confidential',
        }}
      />
      {state?.ok && <p className="alert-success-sm mt-4">Verwaltungsdaten gespeichert.</p>}
      <div className="flex justify-end mt-4">
        <SaveButton isPending={isPending} label="Speichern" />
      </div>
    </form>
  );
}

export function ResponsibilitiesForm({ clientId, revision, children }: RevisionFormProps) {
  const { state, pending: isPending, formProps } = useStammdatenForm(setResponsibilitiesAction);

  return (
    <form {...formProps} autoComplete="off" className="card p-6 mb-6">
      <h2 className="text-sm font-medium text-primary mb-1">Zuständigkeit</h2>
      <p className="text-xs text-muted mb-4">
        Berufsträger: verantwortliche/r Steuerberater/in (§ 32 StBerG) — mehrere möglich bei
        geteilten Mandaten. Bearbeiter: Mitarbeiter, die den Mandanten betreuen und in „Meine
        Mandanten" sehen.
      </p>
      <input type="hidden" name="clientId" value={clientId} />
      <FormRevision revision={revision} result={state} />
      <FieldErrorsProvider fieldErrors={state?.fieldErrors}>{children}</FieldErrorsProvider>
      <StammdatenErrors state={state} />
      {state?.ok && <p className="alert-success-sm mt-4">Zuordnung gespeichert.</p>}
      <div className="flex justify-end mt-4">
        <SaveButton isPending={isPending} label="Zuordnung speichern" />
      </div>
    </form>
  );
}

/**
 * Mandatsende — startet/stoppt die GwG-Lösch-Uhr (§ 8 Abs. 4). Reversibel
 * (wieder aufnehmen löscht das Datum), daher kein harter Confirm.
 */
export function MandateForm({
  clientId,
  mandateEndedAt,
}: {
  clientId: string;
  mandateEndedAt: string | null;
}) {
  const { state, pending: isPending, formProps } = useStammdatenForm(setMandateEndAction);
  const ended = mandateEndedAt != null;

  return (
    <form {...formProps} className="card p-6 mb-6 border-amber-200">
      <h2 className="text-sm font-medium text-primary mb-1">Mandatsende (GwG-Aufbewahrung)</h2>
      <p className="text-xs text-muted mb-4">
        Markiert das Ende der Geschäftsbeziehung und startet die 5-Jahres-Lösch-Uhr (§ 8 Abs. 4 GwG)
        für die GwG-Belege. Nach Fristablauf erscheinen sie unter Admin → GwG-Pflichtlöschung zur
        bestätigten Vernichtung.
      </p>
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="ended" value={ended ? '0' : '1'} />
      <p className="text-sm">
        {ended ? (
          <>
            Mandat beendet seit <strong>{fmtDateShort(new Date(mandateEndedAt!))}</strong>.
          </>
        ) : (
          <span className="text-muted">Mandat ist aktiv.</span>
        )}
      </p>
      <StammdatenErrors state={state} />
      {state?.ok && <p className="alert-success-sm mt-4">Gespeichert.</p>}
      <div className="flex justify-end mt-4">
        <SaveButton
          isPending={isPending}
          label={ended ? 'Mandat wieder aufnehmen' : 'Mandat beenden'}
        />
      </div>
    </form>
  );
}

export function GwgFieldsForm({ clientId, revision, children }: RevisionFormProps) {
  const { state, pending: isPending, formProps } = useStammdatenForm(saveGwgFieldsAction);

  return (
    <form {...formProps} autoComplete="off" className="card p-6 mb-6 border-amber-200">
      <input type="hidden" name="clientId" value={clientId} />
      <FormRevision revision={revision} result={state} />
      <FieldErrorsProvider fieldErrors={state?.fieldErrors}>{children}</FieldErrorsProvider>
      <StammdatenErrors
        state={state}
        fieldIds={{
          name: stammdatenFieldId('name'),
          kind: 'client-kind',
          street: stammdatenFieldId('street'),
          postalCode: stammdatenFieldId('postalCode'),
          city: stammdatenFieldId('city'),
          countryIso: stammdatenFieldId('countryIso'),
        }}
      />
      {state?.ok && (
        <p className="alert-success-sm mt-4">
          GwG-Stammdaten gespeichert. Wurden Name, Adresse oder Rechtsform geändert, ist die
          GwG-Prüfung jetzt ein Entwurf und braucht eine erneute Freigabe.
        </p>
      )}
      <div className="flex justify-end mt-4">
        <SaveButton isPending={isPending} label="GwG-Stammdaten speichern" />
      </div>
    </form>
  );
}
