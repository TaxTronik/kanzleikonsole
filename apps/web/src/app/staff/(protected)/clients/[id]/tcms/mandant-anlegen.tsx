'use client';

// Schaltfläche „Mandant im Tax-CMS anlegen“ bzw. „Stammdaten abgleichen“
// (TCMS Stufe 3). Kein Eingabefeld: die Daten kommen serverseitig aus der
// kanzleikonsole; die Antwort des Dienstes erscheint als feste Meldung.

import { FormErrorSummary } from '@/components/form-errors';
import { mandantImTcmsAnlegenAction, type MandantAnkerErgebnis } from './actions';
import { useActionForm } from '@/components/action-form';

export function MandantAnlegenFormular({
  mandantId,
  beschriftung,
  erfolg,
}: {
  mandantId: string;
  beschriftung: string;
  erfolg: string;
}) {
  const {
    state: ergebnis,
    pending: laeuft,
    formProps,
  } = useActionForm<MandantAnkerErgebnis>(mandantImTcmsAnlegenAction.bind(null, mandantId));
  return (
    <form {...formProps} className="space-y-3">
      {ergebnis && !ergebnis.ok ? (
        <FormErrorSummary
          title="Das hat nicht geklappt."
          {...(ergebnis.error ? { error: ergebnis.error } : {})}
          {...(ergebnis.fieldErrors ? { fieldErrors: ergebnis.fieldErrors } : {})}
        />
      ) : null}
      {ergebnis?.ok ? (
        <p className="alert-success-sm" role="status">
          {erfolg}
        </p>
      ) : null}
      <button type="submit" className="btn-primary" disabled={laeuft} aria-busy={laeuft}>
        {laeuft ? 'Wird übertragen …' : beschriftung}
      </button>
    </form>
  );
}
