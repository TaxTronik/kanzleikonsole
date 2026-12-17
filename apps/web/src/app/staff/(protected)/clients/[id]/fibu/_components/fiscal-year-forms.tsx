'use client';

// =============================================================================
// Wirtschaftsjahre anlegen und sperren (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-UNIT-001,
// FIBU-PERIOD-LOCK-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, _components/fiscal-year-forms.tsx).
// Ein Wirtschaftsjahr gehört zu einem Betrieb und beginnt an dessen
// Beginnmonat; ein Rumpfjahr endet früher. Ein gesperrtes Wirtschaftsjahr
// nimmt keine Festschreibung mehr an. Das Sperren braucht eine Begründung und
// ist in der Oberfläche nicht umkehrbar. Zeitraum, Überschneidungen und
// Sperre prüft fibu; die Vorbelegung des Jahres kommt von der Seite
// (`jahresabschluss/vorgaben.ts`, Berliner Kalendertag).
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { confirmDialog } from '@/components/ui/modal';
import {
  wirtschaftsjahrAnlegenAction,
  wirtschaftsjahrSperrenAction,
} from '../_aktionen/einrichtung';
import { ActionFeedback } from './feedback';
import { useFibuAction } from './use-fibu-action';

export function CreateFiscalYearForm({
  clientId,
  units,
  defaultYear,
}: {
  clientId: string;
  units: readonly { readonly id: string; readonly name: string }[];
  defaultYear: number;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const endsOn = String(form.get('endsOn') ?? '').trim();
    await run(
      () =>
        wirtschaftsjahrAnlegenAction(clientId, {
          businessUnitId: unitId,
          year: Number(form.get('year')),
          ...(endsOn ? { endsOn } : {}),
          bookingPeriodMode:
            form.get('bookingPeriodMode') === 'QUARTERLY' ? 'QUARTERLY' : 'MONTHLY',
          filingByTaxAdvisor: form.get('filingByTaxAdvisor') === 'on',
        }),
      { success: 'Wirtschaftsjahr angelegt.' },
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
        Jahr des Beginns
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
      <label className="label" htmlFor={`${id}-ends`}>
        Abweichendes Ende (Rumpfjahr)
        <input id={`${id}-ends`} name="endsOn" type="date" className="input mt-1" />
      </label>
      <label className="label" htmlFor={`${id}-period`}>
        Stapelzeitraum
        <select id={`${id}-period`} name="bookingPeriodMode" className="input mt-1">
          <option value="MONTHLY">Monatlich</option>
          <option value="QUARTERLY">Quartalsweise</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input type="checkbox" name="filingByTaxAdvisor" />
        Erklärung durch Steuerberater
      </label>
      <button type="submit" className="btn-secondary" disabled={busy || unitId === ''}>
        Wirtschaftsjahr anlegen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

export function LockFiscalYearButton({
  clientId,
  fiscalYearId,
  label,
}: {
  clientId: string;
  fiscalYearId: string;
  label: string;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [reason, setReason] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const confirmed = await confirmDialog(
      `Wirtschaftsjahr ${label} sperren? Danach nimmt es keine Festschreibung mehr an; die Sperre lässt sich hier nicht aufheben.`,
      { title: 'Wirtschaftsjahr sperren', confirmLabel: 'Sperren', danger: true },
    );
    if (!confirmed) return;
    await run(
      () =>
        wirtschaftsjahrSperrenAction(clientId, {
          wirtschaftsjahrId: fiscalYearId,
          sperre: { reason: reason.trim() },
        }),
      { success: `Wirtschaftsjahr ${label} gesperrt.` },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event)}>
      <label className="label-sm" htmlFor={`${id}-reason`}>
        Begründung der Sperre
        <input
          id={`${id}-reason`}
          className="input mt-1"
          required
          minLength={5}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <button
        type="submit"
        className="btn-danger-outline"
        disabled={busy || reason.trim().length < 5}
      >
        Sperren
      </button>
      <ActionFeedback feedback={feedback} />
    </form>
  );
}
