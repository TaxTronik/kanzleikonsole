'use client';

// =============================================================================
// EÜR-Wirkung einer manuellen Buchung: Auswahl, Angaben und Body
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-EUER-001 (ungeprüfte Entwürfe)
//
// `Buchungskopf` aus dem vendorten Vertrag kennt nur „unbar“ und „zum Zahlungstag“.
// Die Konten für Privatnutzung und Entnahmen und privat bezahlte Ausgaben nimmt fibu nur mit
// `NON_CASH_RECOGNIZED` an: Art, Tag und Nachweis der Bewertung. Deshalb ergänzt diese
// Datei Kopf und Body. Ob Konten, Seiten und Art zusammenpassen, prüft fibu.
// Der Tag liegt im Kalenderjahr der Buchung und nicht nach dem Buchungsdatum.
// =============================================================================

import type { ManuelleBuchungBodySchema } from '@taxtronik/fibu-contract';
import {
  manuelleBuchungBody,
  type Buchungskopf,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';

type Angesetzt = Extract<
  NonNullable<z.input<typeof ManuelleBuchungBodySchema>['euerRecognition']>,
  { rule: 'NON_CASH_RECOGNIZED' }
>;
type UnbareArt = Angesetzt['nonCashKind'];

/** Kopf der Maske: `Buchungskopf` samt den Angaben zu „unbar, angesetzt“. */
export interface Erfassungskopf extends Omit<Buchungskopf, 'euerRule'> {
  readonly euerRule: Buchungskopf['euerRule'] | Angesetzt['rule'];
  readonly nonCashKind: UnbareArt | '';
  readonly recognizedOn: string;
  readonly valuationEvidence: string;
}

const ARTEN: Readonly<Record<UnbareArt, string>> = {
  WITHDRAWAL_USE: 'Privatnutzung, etwa des Fahrzeugs (Nutzungsentnahme)',
  WITHDRAWAL_GOODS: 'Waren oder Gegenstände entnommen (Sachentnahme)',
  WITHDRAWAL_SERVICE: 'Leistung für private Zwecke (Leistungsentnahme)',
  EXPENSE_CONTRIBUTION: 'Betriebsausgabe privat bezahlt (Aufwandseinlage)',
};

const angesetzt = (kopf: Erfassungskopf) => kopf.euerRule === 'NON_CASH_RECOGNIZED';

/** Ohne Leistungsdatum nimmt fibu bei einer Entnahme deren Tag, bei einer Einlage nicht. */
export const leistungAmEntnahmetag = (kopf: Erfassungskopf): boolean =>
  angesetzt(kopf) && kopf.nonCashKind.startsWith('WITHDRAWAL_');

/** Body für `buchungErfassen`, auch mit `NON_CASH_RECOGNIZED`. */
export function erfassungBody(
  businessUnitId: string,
  batchId: string,
  kopf: Erfassungskopf,
  zeilen: readonly Buchungszeile[],
) {
  const { euerRule } = kopf;
  if (euerRule !== 'NON_CASH_RECOGNIZED') {
    return manuelleBuchungBody(businessUnitId, batchId, { ...kopf, euerRule }, zeilen);
  }
  return {
    ...manuelleBuchungBody(businessUnitId, batchId, { ...kopf, euerRule: 'NON_CASH' }, zeilen),
    euerRecognition: {
      rule: euerRule,
      nonCashKind: kopf.nonCashKind,
      recognizedOn: kopf.recognizedOn,
      valuationEvidence: kopf.valuationEvidence.trim(),
    },
  };
}

interface Props {
  readonly header: Erfassungskopf;
  readonly onChange: (next: Erfassungskopf) => void;
}

function AngesetztFields({ header, onChange }: Props) {
  const year = header.postingDate.slice(0, 4);
  return (
    <fieldset className="grid min-w-0 gap-3 rounded border border-default p-3 sm:col-span-2 sm:grid-cols-2 lg:col-span-4">
      <legend className="px-1 text-sm font-semibold text-primary">
        Privatnutzung, Entnahme oder privat bezahlte Ausgabe
      </legend>
      <label className="label-sm" htmlFor="fibu-manual-non-cash-kind">
        Art des Vorgangs
        <select
          id="fibu-manual-non-cash-kind"
          className="input mt-1"
          required
          value={header.nonCashKind}
          onChange={(event) =>
            onChange({
              ...header,
              nonCashKind: event.target.value as Erfassungskopf['nonCashKind'],
            })
          }
        >
          <option value="">Bitte wählen</option>
          {Object.entries(ARTEN).map(([kind, label]) => (
            <option key={kind} value={kind}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div>
        <label className="label-sm" htmlFor="fibu-manual-recognized-on">
          Tag der Entnahme oder Zahlung
          <input
            id="fibu-manual-recognized-on"
            type="date"
            className="input mt-1"
            required
            min={year ? `${year}-01-01` : undefined}
            max={header.postingDate || undefined}
            aria-describedby="fibu-manual-recognized-on-hint"
            value={header.recognizedOn}
            onChange={(event) => onChange({ ...header, recognizedOn: event.target.value })}
          />
        </label>
        <p id="fibu-manual-recognized-on-hint" className="mt-1 text-xs text-muted">
          Im Kalenderjahr der Buchung, spätestens am Buchungsdatum.
        </p>
      </div>
      <div className="sm:col-span-2">
        <label className="label-sm" htmlFor="fibu-manual-valuation-evidence">
          Nachweis der Bewertung
          <textarea
            id="fibu-manual-valuation-evidence"
            className="input mt-1"
            required
            minLength={5}
            maxLength={1000}
            rows={2}
            aria-describedby="fibu-manual-valuation-evidence-hint"
            value={header.valuationEvidence}
            onChange={(event) => onChange({ ...header, valuationEvidence: event.target.value })}
          />
        </label>
        <p id="fibu-manual-valuation-evidence-hint" className="mt-1 text-xs text-muted">
          Woraus sich der Betrag ergibt, etwa Fahrtenbuch, Kalkulation oder Rechnung. Mindestens 5
          Zeichen.
        </p>
      </div>
    </fieldset>
  );
}

export function EuerWirkungFields({ header, onChange }: Props) {
  return (
    <>
      <label className="label-sm" htmlFor="fibu-manual-euer">
        EÜR-Wirkung
        <select
          id="fibu-manual-euer"
          className="input mt-1"
          value={header.euerRule}
          onChange={(event) =>
            onChange({ ...header, euerRule: event.target.value as Erfassungskopf['euerRule'] })
          }
        >
          <option value="NON_CASH">unbar, nicht in der EÜR</option>
          <option value="PAYMENT">zum Zahlungstag</option>
          <option value="NON_CASH_RECOGNIZED">
            unbar, angesetzt (Privatnutzung, Entnahme, privat bezahlt)
          </option>
        </select>
      </label>
      {header.euerRule === 'PAYMENT' ? (
        <label className="label-sm" htmlFor="fibu-manual-payment-date">
          Zahlungstag
          <input
            id="fibu-manual-payment-date"
            type="date"
            className="input mt-1"
            required
            value={header.paymentDate}
            onChange={(event) => onChange({ ...header, paymentDate: event.target.value })}
          />
        </label>
      ) : null}
      {angesetzt(header) ? <AngesetztFields header={header} onChange={onChange} /> : null}
    </>
  );
}
