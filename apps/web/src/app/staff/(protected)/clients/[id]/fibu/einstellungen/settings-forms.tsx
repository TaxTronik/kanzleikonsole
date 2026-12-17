'use client';

// =============================================================================
// Einstellungen der Buchhaltung: Betrieb anlegen, Umsatzsteuerjahr,
// Kontenstamm (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-UNIT-001,
// FIBU-CHART-001, FIBU-TAX-KEY-001, FIBU-EXPORT-DATEV-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, einstellungen/settings-forms.tsx).
// Ein Betrieb hat eigenes Wirtschaftsjahr, eigene EÜR und eigenen
// Journal-Nummernkreis; die Umsatzsteuer gilt je Kalenderjahr für alle
// Betriebe. DATEV-Berater- und Mandantennummer verlangen die erneute
// Anmeldung (FIBU_SETTINGS); der Dialog öffnet sich nur, wenn die Aktion sie
// verlangt. Der Abgleich des Kontenstamms legt fehlende Konten,
// Steuerregeln, Steuerschlüssel und Buchungszwecke ab einem Jahr an
// (idempotent, im Dienst). Vorbelegung der Jahre: Berliner Jahr der Seite.
// =============================================================================

import { useId, type FormEvent } from 'react';
import { MONATE } from '@taxtronik/fibu-contract/anzeige';
import {
  betriebAnlegenAction,
  kontenstammAbgleichenAction,
  umsatzsteuerjahrSetzenAction,
} from '../_aktionen/einrichtung';
import { ActionFeedback } from '../_components/feedback';
import { useFibuAction } from '../_components/use-fibu-action';

const optional = (value: FormDataEntryValue | null) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? undefined : text;
};

export function BusinessUnitForm({ clientId }: { clientId: string }) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(
      () =>
        betriebAnlegenAction(clientId, {
          name: String(form.get('name') ?? '').trim(),
          kind: optional(form.get('kind')),
          fiscalYearStartMonth: Number(form.get('fiscalYearStartMonth') ?? 1),
          datevConsultantNumber: optional(form.get('datevConsultantNumber')),
          datevClientNumber: optional(form.get('datevClientNumber')),
          datevAccountLength: Number(form.get('datevAccountLength') ?? 4),
        }),
      { stepUp: 'FIBU_SETTINGS', success: 'Betrieb angelegt. Bitte ein Wirtschaftsjahr anlegen.' },
    );
  }

  return (
    <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-name`}>
        Bezeichnung
        <input
          id={`${id}-name`}
          name="name"
          className="input mt-1"
          required
          minLength={2}
          maxLength={160}
        />
      </label>
      <label className="label" htmlFor={`${id}-kind`}>
        Art (optional)
        <input id={`${id}-kind`} name="kind" className="input mt-1" maxLength={80} />
      </label>
      <label className="label" htmlFor={`${id}-month`}>
        Beginn des Wirtschaftsjahres
        <select
          id={`${id}-month`}
          name="fiscalYearStartMonth"
          className="input mt-1"
          defaultValue={1}
        >
          {MONATE.map((month, index) => (
            <option key={month} value={index + 1}>
              1. {month}
            </option>
          ))}
        </select>
      </label>
      <label className="label" htmlFor={`${id}-consultant`}>
        DATEV-Beraternummer
        <input
          id={`${id}-consultant`}
          name="datevConsultantNumber"
          className="input mt-1"
          inputMode="numeric"
          maxLength={10}
        />
      </label>
      <label className="label" htmlFor={`${id}-client`}>
        DATEV-Mandantennummer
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
          min={4}
          max={8}
          defaultValue={4}
          className="input mt-1"
        />
      </label>
      <div className="space-y-2 sm:col-span-3">
        <ActionFeedback feedback={feedback} />
        <button type="submit" className="btn-primary" disabled={busy}>
          Betrieb anlegen
        </button>
      </div>
    </form>
  );
}

export function VatYearForm({ clientId, defaultYear }: { clientId: string; defaultYear: number }) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const filingMode = String(form.get('filingMode') ?? 'ANNUAL');
    await run(
      () =>
        umsatzsteuerjahrSetzenAction(clientId, {
          jahr: String(form.get('year') ?? ''),
          angaben: { filingMode, durationExtension: form.get('durationExtension') === 'on' },
        }),
      { success: 'Umsatzsteuerjahr gespeichert.' },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-year`}>
        Kalenderjahr
        <input
          id={`${id}-year`}
          name="year"
          type="number"
          min={2000}
          max={2100}
          required
          className="input mt-1 w-28"
          defaultValue={defaultYear}
        />
      </label>
      <label className="label" htmlFor={`${id}-mode`}>
        Voranmeldungszeitraum
        <select id={`${id}-mode`} name="filingMode" className="input mt-1" defaultValue="ANNUAL">
          <option value="ANNUAL">Nur Jahreserklärung</option>
          <option value="QUARTERLY">Vierteljährlich</option>
          <option value="MONTHLY">Monatlich</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input type="checkbox" name="durationExtension" />
        Dauerfristverlängerung
      </label>
      <button type="submit" className="btn-secondary" disabled={busy}>
        Speichern
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

export function MasterDataSyncForm({
  clientId,
  defaultYear,
}: {
  clientId: string;
  defaultYear: number;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(
      () => kontenstammAbgleichenAction(clientId, { validFromYear: Number(form.get('year')) }),
      {
        success: (result) =>
          `Stammdaten abgeglichen: ${'accountsCreated' in result ? String(result.accountsCreated) : '0'} Konten neu angelegt.`,
      },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-year`}>
        Gültig ab Jahr
        <input
          id={`${id}-year`}
          name="year"
          type="number"
          min={2000}
          max={2100}
          required
          className="input mt-1 w-28"
          defaultValue={defaultYear}
        />
      </label>
      <button type="submit" className="btn-secondary" disabled={busy}>
        Kontenrahmen und Steuerkatalog abgleichen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
