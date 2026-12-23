'use client';

// =============================================================================
// Einrichtung der Buchhaltung eines Mandanten (einrichtenAction, F6)
// Fachkatalog: FIBU-UNIT-001, FIBU-CHART-001, FIBU-POST-STEPUP-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): Ersteinrichtung der Organisation. Hier: Betrieb mit Beginnmonat
// des Wirtschaftsjahres (abweichendes Wirtschaftsjahr, optional Rumpfjahr),
// Umsatzsteuerjahr und Kontenrahmen (TT-SKR03 oder TT-SKR04, einmal je
// Mandant; ein späterer Wechsel ist gesperrt). Werden DATEV-Berater- und
// Mandantennummer gesetzt, verlangt die Action eine erneute Anmeldung
// (FIBU_SETTINGS); der Dialog öffnet sich nur dann.
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { MONATE } from '@taxtronik/fibu-contract/anzeige';
import { einrichtenAction } from '../_aktionen/einrichtung';
import { DATEV_NUMMERN_HINWEIS } from './bezeichnungen';
import { ActionFeedback } from './feedback';
import { fibuHref } from './pfade';
import { mitSondervorauszahlung } from './umsatzsteuerjahr';
import { useFibuAction } from './use-fibu-action';

/** FIBU-USTVA-001: Beim Einrichten liegen die Voranmeldungen des Vorjahres noch nicht vor. */
const VORJAHRESSUMME_FEHLT =
  'Für die Sondervorauszahlung fehlen noch die Voranmeldungen des Vorjahres. Bitte erfassen Sie die Vorjahressumme mit Begründung.';

function optionalText(value: FormDataEntryValue | null): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? undefined : text;
}

export function SetupForm({
  clientId,
  clientName,
  defaultYear,
}: {
  clientId: string;
  clientName: string;
  defaultYear: number;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [startMonth, setStartMonth] = useState(1);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const endsOn = optionalText(form.get('firstFiscalYearEndsOn'));
    const mitVorjahressumme = mitSondervorauszahlung({
      filingMode: String(form.get('vatFilingMode')),
      durationExtension: form.get('vatDurationExtension') === 'on',
    });
    const input = {
      legalForm: optionalText(form.get('legalForm')),
      firstYear: Number(form.get('firstYear')),
      businessUnit: {
        name: String(form.get('unitName') ?? '').trim(),
        kind: optionalText(form.get('unitKind')),
        fiscalYearStartMonth: startMonth,
        datevConsultantNumber: optionalText(form.get('datevConsultantNumber')),
        datevClientNumber: optionalText(form.get('datevClientNumber')),
        datevAccountLength: Number(form.get('datevAccountLength') ?? 4),
      },
      ...(endsOn ? { firstFiscalYearEndsOn: endsOn } : {}),
      bookingPeriodMode: form.get('bookingPeriodMode') === 'QUARTERLY' ? 'QUARTERLY' : 'MONTHLY',
      filingByTaxAdvisor: form.get('filingByTaxAdvisor') === 'on',
      vatFilingMode: String(form.get('vatFilingMode') ?? 'ANNUAL'),
      vatDurationExtension: form.get('vatDurationExtension') === 'on',
      chart: form.get('chart') === 'TT-SKR04' ? 'TT-SKR04' : 'TT-SKR03',
    };
    await run(() => einrichtenAction(clientId, input), {
      stepUp: 'FIBU_SETTINGS',
      success: (result) => {
        const eingerichtet = `Buchhaltung eingerichtet: ${'accountsCreated' in result ? String(result.accountsCreated) : 'alle'} Konten angelegt.`;
        if (!mitVorjahressumme) return eingerichtet;
        return {
          tone: 'warning',
          text: `${eingerichtet}\n${VORJAHRESSUMME_FEHLT}`,
          links: [
            {
              label: 'Vorjahressumme erfassen',
              href: fibuHref(clientId, 'einstellungen#umsatzsteuerjahre'),
            },
          ],
        };
      },
    });
  }

  return (
    <form className="card space-y-5 p-5" onSubmit={(event) => void submit(event)}>
      <div>
        <h2 className="text-lg font-semibold text-primary">Buchhaltung einrichten</h2>
        <p className="text-sm text-secondary">
          Legt den ersten Betrieb, das erste Wirtschaftsjahr, das Umsatzsteuerjahr und den
          Kontenrahmen an. Weitere Betriebe und Jahre folgen unter „Einstellungen“.
        </p>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-primary">Betrieb</legend>
        <label className="label" htmlFor={`${id}-name`}>
          Bezeichnung des Betriebs
          <input
            id={`${id}-name`}
            name="unitName"
            className="input mt-1"
            required
            minLength={2}
            maxLength={160}
            defaultValue={clientName}
          />
        </label>
        <label className="label" htmlFor={`${id}-kind`}>
          Art (optional)
          <input id={`${id}-kind`} name="unitKind" className="input mt-1" maxLength={80} />
        </label>
        <label className="label" htmlFor={`${id}-legal`}>
          Rechtsform (optional)
          <input id={`${id}-legal`} name="legalForm" className="input mt-1" maxLength={120} />
        </label>
        <label className="label" htmlFor={`${id}-month`}>
          Beginn des Wirtschaftsjahres
          <select
            id={`${id}-month`}
            className="input mt-1"
            value={startMonth}
            onChange={(event) => setStartMonth(Number(event.target.value))}
          >
            {MONATE.map((month, index) => (
              <option key={month} value={index + 1}>
                1. {month}
              </option>
            ))}
          </select>
        </label>
        <label className="label" htmlFor={`${id}-year`}>
          Erstes Wirtschaftsjahr (Kalenderjahr des Beginns)
          <input
            id={`${id}-year`}
            name="firstYear"
            type="number"
            className="input mt-1"
            min={2000}
            max={2100}
            required
            defaultValue={defaultYear}
          />
        </label>
        <label className="label" htmlFor={`${id}-ends`}>
          Ende eines Rumpfwirtschaftsjahres (optional)
          <input
            id={`${id}-ends`}
            name="firstFiscalYearEndsOn"
            type="date"
            className="input mt-1"
          />
        </label>
        <label className="label" htmlFor={`${id}-period`}>
          Buchungszeitraum der Stapel
          <select id={`${id}-period`} name="bookingPeriodMode" className="input mt-1">
            <option value="MONTHLY">Monatlich</option>
            <option value="QUARTERLY">Quartalsweise</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-secondary sm:col-span-2">
          <input type="checkbox" name="filingByTaxAdvisor" />
          Erklärungen fertigt ein Steuerberater an (verlängerte Fristen)
        </label>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-primary">Kontenrahmen</legend>
        <label className="label" htmlFor={`${id}-chart`}>
          Kontenrahmen der Buchhaltung
          <select
            id={`${id}-chart`}
            name="chart"
            className="input mt-1"
            defaultValue="TT-SKR03"
            aria-describedby={`${id}-chart-hint`}
          >
            <option value="TT-SKR03">TT-SKR03 (SKR03-kompatible Nummern)</option>
            <option value="TT-SKR04">TT-SKR04 (SKR04-kompatible Nummern)</option>
          </select>
        </label>
        <p id={`${id}-chart-hint`} className="self-end text-xs text-secondary">
          Eigene Bezeichnungen, gleiche Konten in beiden Rahmen. Der Kontenrahmen gilt für alle
          Betriebe des Mandanten und lässt sich nach der Einrichtung nicht wechseln.
        </p>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-primary">Umsatzsteuer</legend>
        <label className="label" htmlFor={`${id}-vat`}>
          Voranmeldungszeitraum
          <select
            id={`${id}-vat`}
            name="vatFilingMode"
            className="input mt-1"
            defaultValue="ANNUAL"
          >
            <option value="ANNUAL">Nur Jahreserklärung</option>
            <option value="QUARTERLY">Vierteljährlich</option>
            <option value="MONTHLY">Monatlich</option>
          </select>
        </label>
        <label className="flex items-center gap-2 self-end text-sm text-secondary">
          <input type="checkbox" name="vatDurationExtension" />
          Dauerfristverlängerung
        </label>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-primary">
          DATEV-Kopfdaten (optional, verlangt erneute Anmeldung)
        </legend>
        <label className="label" htmlFor={`${id}-consultant`}>
          Beraternummer
          <input
            id={`${id}-consultant`}
            name="datevConsultantNumber"
            className="input mt-1"
            inputMode="numeric"
            maxLength={10}
          />
        </label>
        <label className="label" htmlFor={`${id}-client`}>
          Mandantennummer
          <input
            id={`${id}-client`}
            name="datevClientNumber"
            className="input mt-1"
            inputMode="numeric"
            maxLength={10}
          />
        </label>
        <label className="label" htmlFor={`${id}-length`}>
          Sachkontenlänge
          <input
            id={`${id}-length`}
            name="datevAccountLength"
            type="number"
            className="input mt-1"
            min={4}
            max={8}
            defaultValue={4}
          />
        </label>
        <p className="text-xs text-muted sm:col-span-3">{DATEV_NUMMERN_HINWEIS}</p>
      </fieldset>
      <ActionFeedback feedback={feedback} />
      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Wird eingerichtet…' : 'Buchhaltung einrichten'}
        </button>
      </div>
    </form>
  );
}
