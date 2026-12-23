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
// (`today`, nicht die UTC-Uhr des Browsers), sonst das erste. Ein Link aus
// „Transaktionen ohne Stapel“ gibt stattdessen seinen Monat vor (`month`); ist der
// Zeitraum schon festgeschrieben, entsteht ein Nachtragsstapel. Nach dem Anlegen
// öffnet sich die Werkbank des Stapels; blieb etwas zurück, bleibt die Seite mit der
// Meldung stehen (`befuellung.ts`). fibu prüft Zeitraum und Sperren selbst.
// =============================================================================

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import {
  buchungszeitraeume,
  kalendertag,
  voranmeldungszeitraum,
  vorgewaehltesWirtschaftsjahr,
} from '@taxtronik/fibu-contract/anzeige';
import { stapelAnlegenAction } from '../_aktionen/buchen';
import { ActionFeedback } from '../_components/feedback';
import { NEUER_STAPEL, transaktionen } from '../_components/free-transactions';
import { fibuHref } from '../_components/pfade';
import { useFibuAction } from '../_components/use-fibu-action';
import { anlageFehlerText, befuellungsMeldung, nichtAllesUebernommen } from './befuellung';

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

/** Zeitraum eines festgeschriebenen Stapels der Liste. */
export interface PostedPeriod {
  readonly unitName: string;
  readonly from: string | null;
  readonly to: string | null;
}

const beruehrt = (von: string, bis: string, monat: string) =>
  von.slice(0, 7) <= monat && bis.slice(0, 7) >= monat;

/** Auswahl Betrieb → offenes Wirtschaftsjahr → Zeitraum (FIBU-UNIT-001). */
function useBatchSelection(
  units: readonly NewBatchUnit[],
  today: string,
  month: string | undefined,
) {
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');
  const unit = units.find((candidate) => candidate.id === unitId);
  const openYears = (unit?.fiscalYears ?? []).filter((fiscalYear) => !fiscalYear.locked);
  const [year, setYear] = useState<number | null>(null);
  const fiscalYear =
    openYears.find((candidate) => candidate.year === year) ??
    openYears.find(
      ({ startsOn, endsOn }) => month !== undefined && beruehrt(startsOn, endsOn, month),
    ) ??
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
    options.find(({ von, bis }) => month !== undefined && beruehrt(von, bis, month)) ??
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

/** Kein passendes offenes Wirtschaftsjahr: was fehlt und wo es sich anlegen lässt. */
function MissingYearNote({
  clientId,
  openYears,
  month,
}: {
  clientId: string;
  openYears: NewBatchUnit['fiscalYears'];
  month: string | undefined;
}) {
  const covered = openYears.some(
    ({ startsOn, endsOn }) => month === undefined || beruehrt(startsOn, endsOn, month),
  );
  if (covered) return null;
  return (
    <p className="alert-warning" role="status">
      {month === undefined
        ? 'Für diesen Betrieb ist kein offenes Wirtschaftsjahr angelegt.'
        : `${voranmeldungszeitraum(month)} liegt in keinem offenen Wirtschaftsjahr dieses Betriebs.`}{' '}
      <Link className="underline" href={fibuHref(clientId, 'jahresabschluss')}>
        Wirtschaftsjahre ansehen
      </Link>
    </p>
  );
}

export function NewBatchForm({
  clientId,
  units,
  today,
  month,
  unassigned = 0,
  posted = [],
  buchungenHref,
}: {
  clientId: string;
  units: readonly NewBatchUnit[];
  /** Berliner Kalendertag vom Server (`berlinerKalendertag()`), nicht die UTC-Uhr des Browsers. */
  today: string;
  /** Vorgewählter Monat (`JJJJ-MM`) aus „Transaktionen ohne Stapel“. */
  month?: string | undefined;
  /** Freie Transaktionen ohne Betrieb; nur bei mehreren Betrieben von Belang. */
  unassigned?: number;
  /** Festgeschriebene Stapel: Ein weiterer desselben Zeitraums ist ein Nachtrag. */
  posted?: readonly PostedPeriod[];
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
  } = useBatchSelection(units, today, month);
  const [label, setLabel] = useState('');
  const supplement = posted.some(
    ({ unitName, from, to }) =>
      unitName === unit?.name && from === period?.von && to === period?.bis,
  );
  const defaultLabel = supplement
    ? (period?.text ?? '').replace('Buchungen', 'Nachtrag')
    : (period?.text ?? '');

  const stapelHref = (batchId: string) => `${buchungenHref}/${encodeURIComponent(batchId)}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unit || !fiscalYear || !period) return;
    const eingaben = new FormData(event.currentTarget);
    const autoPopulate = eingaben.get('autoPopulate') === 'on';
    const includeUnassigned = autoPopulate && eingaben.get('includeUnassigned') === 'on';
    await run(
      () =>
        stapelAnlegenAction(clientId, {
          businessUnitId: unit.id,
          fiscalYear: fiscalYear.year,
          label: label.trim() || defaultLabel,
          periodFrom: period.von,
          periodTo: period.bis,
          autoPopulate,
          ...(includeUnassigned ? { includeUnassigned } : {}),
        }),
      {
        success: (result) => {
          if (!result.ok) return '';
          const meldung = befuellungsMeldung(
            `Stapel angelegt; ${transaktionen(result.assignedWorkItems)} übernommen.`,
            result,
          );
          return {
            ...meldung,
            links: [{ label: 'Stapel öffnen', href: stapelHref(result.batchId) }],
          };
        },
        failure: anlageFehlerText,
        refresh: false,
        onSuccess: (result) => {
          if (!result.ok) return;
          if (nichtAllesUebernommen(result)) router.refresh();
          else router.push(stapelHref(result.batchId));
        },
      },
    );
  }

  if (units.length === 0) return null;
  return (
    <form
      id={NEUER_STAPEL}
      className="card scroll-mt-4 space-y-4 p-5"
      onSubmit={(event) => void submit(event)}
    >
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
            placeholder={defaultLabel}
            maxLength={160}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input type="checkbox" name="autoPopulate" defaultChecked />
        Freie Transaktionen des Zeitraums aus dem Datenstapel übernehmen
      </label>
      {units.length > 1 && unassigned > 0 ? (
        <label className="flex items-center gap-2 text-sm text-secondary">
          <input type="checkbox" name="includeUnassigned" />
          Auch Transaktionen ohne Betrieb übernehmen; sie gehören dann zu „{unit?.name}“
        </label>
      ) : null}
      {supplement ? (
        <p className="alert-info-sm" role="note">
          Für diesen Zeitraum ist schon ein Stapel festgeschrieben. Der neue Stapel wird ein
          Nachtragsstapel und übernimmt nur, was seither dazugekommen ist.
        </p>
      ) : null}
      <MissingYearNote clientId={clientId} openYears={openYears} month={month} />
      <ActionFeedback feedback={feedback} />
      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy || !period}>
          {busy ? 'Wird angelegt…' : 'Stapel anlegen'}
        </button>
      </div>
    </form>
  );
}
