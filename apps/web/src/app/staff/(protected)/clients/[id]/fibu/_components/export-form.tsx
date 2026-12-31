'use client';

// =============================================================================
// Export anfordern: DATEV-Buchungsstapel, GoBD-Datenüberlassung, Prüfdossier
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-EXPORT-DATEV-001,
// FIBU-EXPORT-GOBD-001, FIBU-BP-SIM-001, FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Der DATEV-Buchungsstapel entsteht je Betrieb. GoBD-Export und Dossier nimmt der
// Dienst auch über alle Betriebe an (FP-V4-N02). Hat der Mandant mehrere, ist die Wahl
// ausdrücklich zu treffen: Ein vorgewählter Betrieb ergäbe unbemerkt einen
// unvollständigen Export, „Alle Betriebe“ mehr, als jemand herausgeben wollte.
// Für das Dossier lässt sich ein einzelner Prüfungsbestand wählen; ohne Wahl nimmt
// fibu die Bestände der Vollprüfungen im Zeitraum.
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { EXPORT_ART, text, zeitpunktBerlin } from '@taxtronik/fibu-contract/anzeige';
import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { exportAnfordernAction } from '../_aktionen/auswertungen';
import { ActionFeedback } from './feedback';
import type { UnitOption } from './request-forms';
import { actionErrorText, useFibuAction } from './use-fibu-action';

type ExportType = 'DATEV_EXTF' | 'GOBD_Z3' | 'AUDIT_DOSSIER';
const EXPORT_TYPES: readonly ExportType[] = ['DATEV_EXTF', 'GOBD_Z3', 'AUDIT_DOSSIER'];

/** Wert der Auswahl „Alle Betriebe“; gesendet wird dann kein Betrieb. */
const ALLE = 'ALLE';

interface BestandOption {
  readonly id: string;
  readonly abgelegtAm: string;
}

/** Texte zu einem abgelehnten Prüfungsbestand; sonst die der Aktion. */
function fehlerText(result: ActionResult, mitBestand: boolean): string {
  const { konflikt, ursache, gruende } = result as FibuFehlschlag;
  if (mitBestand && konflikt === 'STATUS_UNPASSEND' && ursache === undefined) {
    return 'Der gewählte Prüfungsbestand ist noch nicht abgeschlossen, oder sein Inhalt wurde nach der Aufbewahrungsfrist aus der Finanzbuchführung entfernt. Bitte wählen Sie einen anderen Bestand oder fordern Sie das Dossier ohne Auswahl an.';
  }
  if (mitBestand && gruende?.includes('ZEITRAUM_UNGUELTIG')) {
    return 'Der gewählte Prüfungsbestand liegt nicht ganz im Zeitraum des Exports. Bitte passen Sie „Von“ und „Bis“ an oder wählen Sie einen anderen Bestand.';
  }
  return actionErrorText(result);
}

/** Vorgabe je Exportart, solange niemand gewählt hat; leer heißt „bitte wählen“. */
function betriebswahl(
  gewaehlt: string | null,
  jeBetrieb: boolean,
  units: readonly UnitOption[],
): string {
  const erster = units[0]?.id ?? '';
  if (jeBetrieb) return gewaehlt === null || gewaehlt === ALLE ? erster : gewaehlt;
  return gewaehlt ?? (units.length > 1 ? '' : erster || ALLE);
}

function BetriebFeld({
  id,
  units,
  jeBetrieb,
  wert,
  onChange,
}: {
  id: string;
  units: readonly UnitOption[];
  jeBetrieb: boolean;
  wert: string;
  onChange: (wert: string) => void;
}) {
  return (
    <label className="label" htmlFor={id}>
      Betrieb
      <select
        id={id}
        className="input mt-1"
        required
        value={wert}
        onChange={(event) => onChange(event.target.value)}
      >
        {wert === '' ? (
          <option value="" disabled>
            Bitte wählen
          </option>
        ) : null}
        {jeBetrieb ? null : <option value={ALLE}>Alle Betriebe</option>}
        {units.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function BestandFeld({
  id,
  bestaende,
  wert,
  onChange,
}: {
  id: string;
  bestaende: readonly BestandOption[];
  wert: string;
  onChange: (wert: string) => void;
}) {
  return (
    <label className="label" htmlFor={id}>
      Prüfungsbestand
      <select
        id={id}
        className="input mt-1"
        aria-describedby={`${id}-hinweis`}
        value={wert}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Vollprüfungen im Zeitraum</option>
        {bestaende.map((bestand) => (
          <option key={bestand.id} value={bestand.id}>
            Bestand {bestand.id.slice(0, 8)}, abgelegt am {zeitpunktBerlin(bestand.abgelegtAm)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ExportRequestForm({
  clientId,
  units,
  defaultFrom,
  defaultTo,
  bestaende = { liste: [], gekuerzt: false },
}: {
  clientId: string;
  units: readonly UnitOption[];
  defaultFrom: string;
  defaultTo: string;
  /** Abgelegte Prüfungsbestände, jüngste zuerst (`jahresabschluss/pruefungsbestaende.ts`). */
  bestaende?: { readonly liste: readonly BestandOption[]; readonly gekuerzt: boolean };
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [exportType, setExportType] = useState<ExportType>('DATEV_EXTF');
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [bestandId, setBestandId] = useState('');
  const [periodFrom, setPeriodFrom] = useState(defaultFrom);
  const [periodTo, setPeriodTo] = useState(defaultTo);
  const datev = exportType === 'DATEV_EXTF';
  const dossier = exportType === 'AUDIT_DOSSIER';
  const betrieb = betriebswahl(gewaehlt, datev, units);
  const unit = units.find((candidate) => candidate.id === betrieb);
  const datevBlocked = datev && unit !== undefined && !unit.datevReady;
  const snapshotId = dossier ? bestandId : '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        exportAnfordernAction(clientId, {
          exportType,
          periodFrom,
          periodTo,
          ...(betrieb !== ALLE ? { businessUnitId: betrieb } : {}),
          ...(snapshotId !== '' ? { snapshotId } : {}),
        }),
      {
        stepUp: 'FIBU_EXPORT',
        success: `${text(EXPORT_ART, exportType)} beauftragt; der Export erscheint nach dem Lauf in der Liste.`,
        failure: (result) => fehlerText(result, snapshotId !== ''),
      },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-type`}>
        Export
        <select
          id={`${id}-type`}
          className="input mt-1"
          value={exportType}
          onChange={(event) => setExportType(event.target.value as ExportType)}
        >
          {EXPORT_TYPES.map((type) => (
            <option key={type} value={type}>
              {text(EXPORT_ART, type)}
            </option>
          ))}
        </select>
      </label>
      <BetriebFeld
        id={`${id}-unit`}
        units={units}
        jeBetrieb={datev}
        wert={betrieb}
        onChange={setGewaehlt}
      />
      <label className="label" htmlFor={`${id}-from`}>
        Von
        <input
          id={`${id}-from`}
          type="date"
          className="input mt-1"
          required
          value={periodFrom}
          onChange={(event) => setPeriodFrom(event.target.value)}
        />
      </label>
      <label className="label" htmlFor={`${id}-to`}>
        Bis
        <input
          id={`${id}-to`}
          type="date"
          className="input mt-1"
          required
          min={periodFrom}
          value={periodTo}
          onChange={(event) => setPeriodTo(event.target.value)}
        />
      </label>
      {dossier ? (
        <BestandFeld
          id={`${id}-bestand`}
          bestaende={bestaende.liste}
          wert={bestandId}
          onChange={setBestandId}
        />
      ) : null}
      <button
        type="submit"
        className="btn-primary"
        disabled={busy || datevBlocked || betrieb === ''}
      >
        Export anfordern
      </button>
      <div className="w-full space-y-1">
        {datevBlocked ? (
          <p className="text-xs text-secondary">
            Für den DATEV-Buchungsstapel fehlen Berater- oder Mandantennummer des Betriebs. Beide
            lassen sich nur beim Anlegen eines Betriebs angeben, nicht nachträglich. Die anderen
            Exporte brauchen sie nicht.
          </p>
        ) : null}
        {dossier ? (
          <p id={`${id}-bestand-hinweis`} className="text-xs text-secondary">
            Ohne Auswahl enthält das Dossier die Bestände der Vollprüfungen im Zeitraum. Ein
            gewählter Bestand muss ganz im Zeitraum liegen. Seine Kennung steht in der Ablage des
            Mandanten im Dateinamen (bp-snapshot-…).
            {bestaende.gekuerzt
              ? ` Zur Auswahl stehen die ${bestaende.liste.length} jüngsten Bestände; es gibt ältere.`
              : null}
          </p>
        ) : null}
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
