'use client';

// =============================================================================
// Neuer Periodenstapel (stapelAnlegenAction, F6)
// Fachkatalog: FIBU-UNIT-001, FIBU-SOURCE-IMPORT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `buchungen/new-batch-form.tsx`):
// „Neuer Buchungsstapel“ mit Zeitraum und automatischer Befüllung aus dem
// Datenstapel. Zur Wahl stehen nur Zeiträume des gewählten, offenen
// Wirtschaftsjahres des Betriebs (`buchungszeitraeume` aus
// `@taxtronik/fibu-contract/anzeige`); vorgewählt sind das Wirtschaftsjahr und
// der Zeitraum, die den Berliner Kalendertag des Servers enthalten
// (`today`, nicht die UTC-Uhr des Browsers), sonst das erste. Nach dem Anlegen
// öffnet sich die Werkbank des Stapels. fibu prüft Zeitraum und Sperren selbst.
// =============================================================================

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import {
  buchungszeitraeume,
  kalendertag,
  vorgewaehltesWirtschaftsjahr,
} from '@taxtronik/fibu-contract/anzeige';
import { stapelAnlegenAction } from '../_aktionen/buchen';
import { ActionFeedback } from '../_components/feedback';
import { useFibuAction } from '../_components/use-fibu-action';

export interface NewBatchUnit {
  readonly id: string;
  readonly name: string;
  readonly fiscalYears: readonly {
    readonly year: number;
    readonly startsOn: string;
    readonly endsOn: string;
    readonly bookingPeriodMode: string;
    readonly locked: boolean;
  }[];
}

/** Auswahl Betrieb → offenes Wirtschaftsjahr → Zeitraum (FIBU-UNIT-001). */
function useBatchSelection(units: readonly NewBatchUnit[], today: string) {
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');
  const unit = units.find((candidate) => candidate.id === unitId);
  const openYears = (unit?.fiscalYears ?? []).filter((fiscalYear) => !fiscalYear.locked);
  const [year, setYear] = useState<number | null>(null);
  const fiscalYear =
    openYears.find((candidate) => candidate.year === year) ??
    vorgewaehltesWirtschaftsjahr(openYears, today);
  const options = fiscalYear
    ? buchungszeitraeume(
        fiscalYear.startsOn,
        fiscalYear.endsOn,
        fiscalYear.bookingPeriodMode === 'QUARTERLY' ? 'QUARTERLY' : 'MONTHLY',
      )
    : [];
  const [periodKey, setPeriodKey] = useState('');
  // Vorschlag: Zeitraum mit dem heutigen Berliner Tag, sonst der erste des Wirtschaftsjahres.
  const period =
    options.find((option) => option.schluessel === periodKey) ??
    options.find((option) => option.von <= today && option.bis >= today) ??
    options[0];
  return {
    unitId,
    unit,
    openYears,
    fiscalYear,
    options,
    period,
    selectUnit: (next: string) => {
      setUnitId(next);
      setYear(null);
      setPeriodKey('');
    },
    selectYear: (next: number) => {
      setYear(next);
      setPeriodKey('');
    },
    setPeriodKey,
  };
}

export function NewBatchForm({
  clientId,
  units,
  today,
  buchungenHref,
}: {
  clientId: string;
  units: readonly NewBatchUnit[];
  /** Berliner Kalendertag vom Server (`berlinerKalendertag()`), nicht die UTC-Uhr des Browsers. */
  today: string;
  /** Pfad der Stapelliste (`fibuHref(id, 'buchungen')`); die Werkbank liegt darunter. */
  buchungenHref: string;
}) {
  const id = useId();
  const router = useRouter();
  const { run, busy, feedback } = useFibuAction();
  const {
    unitId,
    unit,
    openYears,
    fiscalYear,
    options,
    period,
    selectUnit,
    selectYear,
    setPeriodKey,
  } = useBatchSelection(units, today);
  const [label, setLabel] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unit || !fiscalYear || !period) return;
    const autoPopulate = new FormData(event.currentTarget).get('autoPopulate') === 'on';
    await run(
      () =>
        stapelAnlegenAction(clientId, {
          businessUnitId: unit.id,
          fiscalYear: fiscalYear.year,
          label: label.trim() || period.text,
          periodFrom: period.von,
          periodTo: period.bis,
          autoPopulate,
        }),
      {
        success: (result) =>
          `Stapel angelegt; ${result.ok ? String(result.assignedWorkItems) : '0'} Transaktionen übernommen.`,
        refresh: false,
        onSuccess: (result) => {
          if (result.ok) router.push(`${buchungenHref}/${encodeURIComponent(result.batchId)}`);
        },
      },
    );
  }

  if (units.length === 0) return null;
  return (
    <form className="card space-y-4 p-5" onSubmit={(event) => void submit(event)}>
      <h2 className="text-base font-semibold text-primary">Neuer Buchungsstapel</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="label" htmlFor={`${id}-unit`}>
          Betrieb
          <select
            id={`${id}-unit`}
            className="input mt-1"
            value={unitId}
            onChange={(event) => selectUnit(event.target.value)}
          >
            {units.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
        <label className="label" htmlFor={`${id}-year`}>
          Wirtschaftsjahr
          <select
            id={`${id}-year`}
            className="input mt-1"
            value={fiscalYear?.year ?? ''}
            onChange={(event) => selectYear(Number(event.target.value))}
          >
            {openYears.map((candidate) => (
              <option key={candidate.year} value={candidate.year}>
                {candidate.year} ({kalendertag(candidate.startsOn)}–{kalendertag(candidate.endsOn)})
              </option>
            ))}
          </select>
        </label>
        <label className="label" htmlFor={`${id}-period`}>
          Zeitraum
          <select
            id={`${id}-period`}
            className="input mt-1"
            value={period?.schluessel ?? ''}
            onChange={(event) => setPeriodKey(event.target.value)}
          >
            {options.map((option) => (
              <option key={option.schluessel} value={option.schluessel}>
                {option.text.replace('Buchungen ', '')} ({kalendertag(option.von)}–
                {kalendertag(option.bis)})
              </option>
            ))}
          </select>
        </label>
        <label className="label" htmlFor={`${id}-label`}>
          Bezeichnung
          <input
            id={`${id}-label`}
            className="input mt-1"
            value={label}
            placeholder={period?.text ?? ''}
            maxLength={160}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input type="checkbox" name="autoPopulate" defaultChecked />
        Freie Transaktionen des Zeitraums aus dem Datenstapel übernehmen
      </label>
      {openYears.length === 0 ? (
        <p className="alert-warning" role="status">
          Für diesen Betrieb ist kein offenes Wirtschaftsjahr angelegt.
        </p>
      ) : null}
      <ActionFeedback feedback={feedback} />
      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy || !period}>
          {busy ? 'Wird angelegt…' : 'Stapel anlegen'}
        </button>
      </div>
    </form>
  );
}
