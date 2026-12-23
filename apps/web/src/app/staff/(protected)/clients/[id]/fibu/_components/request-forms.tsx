'use client';

// =============================================================================
// Aufträge an den Worker von fibu: Erklärungen, Exporte, simulierte Prüfung
// (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-RETURN-VAT-ANNUAL-001,
// FIBU-RETURN-OSS-001, FIBU-RETURN-ZM-001, FIBU-EUER-001,
// FIBU-EXPORT-DATEV-001, FIBU-EXPORT-GOBD-001, FIBU-BP-SIM-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, _components/request-forms.tsx); die
// Exportnamen bleiben (der Bereich Steuern nutzt VatReturnRequestForm). Der
// Worker von fibu rechnet im Namen der anfordernden Person; die Seite zeigt
// danach den Zustand des Auftrags. Umsatzsteuerliche Meldungen umfassen alle
// Betriebe, die EÜR gilt je Betrieb (FIBU-UNIT-001). Exporte verlangen die
// erneute Anmeldung (FIBU_EXPORT); der DATEV-Buchungsstapel braucht Berater-
// und Mandantennummer des Betriebs. Vorbelegungen kommen von der Seite
// (Berliner Kalendertag, `jahresabschluss/vorgaben.ts`, `pruefung/vorgaben.ts`).
// Bezeichnungen aus `@taxtronik/fibu-contract/anzeige`.
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { ABGABE_ART, EXPORT_ART, text } from '@taxtronik/fibu-contract/anzeige';
import {
  abgabeAnfordernAction,
  exportAnfordernAction,
  pruefungAnfordernAction,
} from '../_aktionen/auswertungen';
import { ActionFeedback } from './feedback';
import { useFibuAction } from './use-fibu-action';

export interface UnitOption {
  readonly id: string;
  readonly name: string;
  /** Berater- und Mandantennummer gesetzt (Voraussetzung des DATEV-Exports). */
  readonly datevReady: boolean;
}

type VatReturn = 'VAT_ANNUAL' | 'OSS' | 'ZM' | 'VOEC';
const VAT_RETURNS: readonly VatReturn[] = ['VAT_ANNUAL', 'OSS', 'ZM', 'VOEC'];

export function VatReturnRequestForm({
  clientId,
  defaultYear,
  defaultQuarter,
}: {
  clientId: string;
  defaultYear: number;
  /** Letztes abgelaufenes Quartal des Jahres (`steuern/_components/vorgaben.ts`). */
  defaultQuarter: number;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [returnType, setReturnType] = useState<VatReturn>('VAT_ANNUAL');
  const [year, setYear] = useState(defaultYear);
  const [quarter, setQuarter] = useState(defaultQuarter);
  // Quellstand: OSS, ZM und VOEC je Kalenderquartal, die Jahreserklärung je Jahr.
  const quarterly = returnType !== 'VAT_ANNUAL';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const period = quarterly ? `${year}-Q${quarter}` : String(year);
    await run(() => abgabeAnfordernAction(clientId, { returnType, period }), {
      success: `${text(ABGABE_ART, returnType)} ${period} beauftragt; der Arbeitsstand erscheint nach dem Lauf.`,
    });
  }

  return (
    <form
      className="card flex flex-wrap items-end gap-3 p-4"
      onSubmit={(event) => void submit(event)}
    >
      <label className="label" htmlFor={`${id}-type`}>
        Erklärung
        <select
          id={`${id}-type`}
          className="input mt-1"
          value={returnType}
          onChange={(event) => setReturnType(event.target.value as VatReturn)}
        >
          {VAT_RETURNS.map((type) => (
            <option key={type} value={type}>
              {text(ABGABE_ART, type)}
            </option>
          ))}
        </select>
      </label>
      <label className="label" htmlFor={`${id}-year`}>
        Jahr
        <input
          id={`${id}-year`}
          type="number"
          className="input mt-1 w-28"
          min={2000}
          max={2100}
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        />
      </label>
      {quarterly ? (
        <label className="label" htmlFor={`${id}-quarter`}>
          Quartal
          <select
            id={`${id}-quarter`}
            className="input mt-1"
            value={quarter}
            onChange={(event) => setQuarter(Number(event.target.value))}
          >
            {[1, 2, 3, 4].map((value) => (
              <option key={value} value={value}>
                Q{value}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button type="submit" className="btn-primary" disabled={busy}>
        Arbeitsstand berechnen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

export function EuerRequestForm({
  clientId,
  units,
  defaultYear,
}: {
  clientId: string;
  units: readonly UnitOption[];
  defaultYear: number;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');
  const [year, setYear] = useState(defaultYear);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        abgabeAnfordernAction(clientId, {
          returnType: 'EUER',
          period: String(year),
          businessUnitId: unitId,
        }),
      { success: `EÜR ${year} beauftragt; der Arbeitsstand erscheint nach dem Lauf.` },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-unit`}>
        Betrieb
        <select
          id={`${id}-unit`}
          className="input mt-1"
          value={unitId}
          onChange={(event) => setUnitId(event.target.value)}
        >
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label" htmlFor={`${id}-year`}>
        Wirtschaftsjahr
        <input
          id={`${id}-year`}
          type="number"
          className="input mt-1 w-28"
          min={2000}
          max={2100}
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        />
      </label>
      <button type="submit" className="btn-primary" disabled={busy || unitId === ''}>
        EÜR berechnen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

type ExportType = 'DATEV_EXTF' | 'GOBD_Z3' | 'AUDIT_DOSSIER';
const EXPORT_TYPES: readonly ExportType[] = ['DATEV_EXTF', 'GOBD_Z3', 'AUDIT_DOSSIER'];

export function ExportRequestForm({
  clientId,
  units,
  defaultFrom,
  defaultTo,
}: {
  clientId: string;
  units: readonly UnitOption[];
  defaultFrom: string;
  defaultTo: string;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [exportType, setExportType] = useState<ExportType>('DATEV_EXTF');
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');
  const [periodFrom, setPeriodFrom] = useState(defaultFrom);
  const [periodTo, setPeriodTo] = useState(defaultTo);
  const unit = units.find((candidate) => candidate.id === unitId);
  const datevBlocked = exportType === 'DATEV_EXTF' && !unit?.datevReady;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        exportAnfordernAction(clientId, {
          exportType,
          periodFrom,
          periodTo,
          ...(unitId ? { businessUnitId: unitId } : {}),
        }),
      {
        stepUp: 'FIBU_EXPORT',
        success: `${text(EXPORT_ART, exportType)} beauftragt; der Export erscheint nach dem Lauf in der Liste.`,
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
      <label className="label" htmlFor={`${id}-unit`}>
        Betrieb
        <select
          id={`${id}-unit`}
          className="input mt-1"
          value={unitId}
          onChange={(event) => setUnitId(event.target.value)}
        >
          {units.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name}
            </option>
          ))}
        </select>
      </label>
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
      <button type="submit" className="btn-primary" disabled={busy || datevBlocked}>
        Export anfordern
      </button>
      <div className="w-full space-y-1">
        {datevBlocked ? (
          <p className="text-xs text-secondary">
            Für den DATEV-Buchungsstapel fehlen Berater- oder Mandantennummer des Betriebs
            (Einstellungen).
          </p>
        ) : null}
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

export function AuditRequestForm({
  clientId,
  defaultFrom,
  defaultTo,
}: {
  clientId: string;
  defaultFrom: string;
  defaultTo: string;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [auditMode, setAuditMode] = useState<'QUICK' | 'FULL'>('QUICK');
  const [periodFrom, setPeriodFrom] = useState(defaultFrom);
  const [periodTo, setPeriodTo] = useState(defaultTo);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => pruefungAnfordernAction(clientId, { auditMode, periodFrom, periodTo }), {
      success: 'Prüfung beauftragt; Befunde erscheinen nach dem Lauf.',
    });
  }

  return (
    <form
      className="card flex flex-wrap items-end gap-3 p-4"
      onSubmit={(event) => void submit(event)}
    >
      <label className="label" htmlFor={`${id}-mode`}>
        Umfang
        <select
          id={`${id}-mode`}
          className="input mt-1"
          value={auditMode}
          onChange={(event) => setAuditMode(event.target.value as 'QUICK' | 'FULL')}
        >
          <option value="QUICK">Schnellprüfung (5 Regeln)</option>
          <option value="FULL">Vollprüfung (17 Regeln)</option>
        </select>
      </label>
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
      <button type="submit" className="btn-primary" disabled={busy}>
        Prüfung starten
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
