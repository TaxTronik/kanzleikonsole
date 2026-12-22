'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { saveCustomFieldValuesAction } from '../../../admin/custom-fields/actions';
import { fmtTimeMedium } from '@/lib/fmt';
import { alsEingabe, alsZahltext, hoechstensNachkommastellen } from '@/lib/betrag';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { istZahlenfeld, zahlformat } from '@/server/forms/zahlen-und-grenzen';
import { callAction } from '@/lib/call-action';

type FieldType = 'TEXT' | 'TEXTAREA' | 'NUMBER' | 'MONEY' | 'DATE' | 'SELECT' | 'CHECKBOX' | 'URL';

interface FieldDef {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  helpText: string | null;
  options: Array<{ value: string; label: string }> | null;
}

type Value = string | boolean | null;

/** Gespeicherte Zahl als Eingabetext. Zu viele Nachkommastellen bleiben sichtbar. */
function zahlAlsText(type: 'NUMBER' | 'MONEY', wert: number): string {
  return type === 'MONEY' && hoechstensNachkommastellen(wert, 2)
    ? alsEingabe(wert)
    : alsZahltext(wert, 20);
}

/** Gespeicherter Wert, wie ihn das Eingabefeld zeigt. */
function formularwert(d: FieldDef, gespeichert: unknown): Value {
  if (gespeichert === null || gespeichert === undefined) return d.type === 'CHECKBOX' ? false : '';
  // Zahlenfelder führen den eingegebenen Text; gelesen wird er beim Speichern.
  if (typeof gespeichert === 'number' && istZahlenfeld(d.type)) {
    return zahlAlsText(d.type, gespeichert);
  }
  return typeof gespeichert === 'boolean' ? gespeichert : String(gespeichert);
}

export function CustomFieldsForm({
  clientId,
  defs,
  initialValues,
}: {
  clientId: string;
  defs: FieldDef[];
  initialValues: Record<string, unknown>;
}) {
  const [values, setValues] = useState<Record<string, Value>>(() =>
    Object.fromEntries(defs.map((d) => [d.id, formularwert(d, initialValues[d.id])])),
  );
  // Zuletzt gespeicherter Stand aus der Datenbank. Die Action erkennt daran, ob eine
  // andere Person das Feld inzwischen geändert hat.
  const [gespeichert, setGespeichert] = useState(initialValues);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isPending, start] = useTransition();

  function setVal(id: string, v: Value) {
    setValues((s) => ({ ...s, [id]: v }));
  }

  // Unberührte Felder gehen nicht mit: Ein Altwert, den die Eingabe nicht mehr zulässt
  // (mehr Nachkommastellen, entfernte Auswahl), wird sonst geändert oder sperrt das
  // Speichern. Ein nie gespeichertes Häkchen gilt als geändert, damit „Nein“
  // festgehalten wird.
  function geaendert(d: FieldDef): boolean {
    const stand = gespeichert[d.id] ?? null;
    return (d.type === 'CHECKBOX' && stand === null) || values[d.id] !== formularwert(d, stand);
  }

  function save() {
    setError(null);
    const gesendet = defs.filter(geaendert);
    start(async () => {
      const r = await callAction(() =>
        saveCustomFieldValuesAction({
          clientId,
          values: Object.fromEntries(gesendet.map((d) => [d.id, values[d.id]])),
          loaded: Object.fromEntries(gesendet.map((d) => [d.id, gespeichert[d.id] ?? null])),
        }),
      );
      if (!r.ok) {
        setSavedAt(null);
        setError(r.error ?? 'Fehler beim Speichern.');
        return;
      }
      const neu = r.values ?? {};
      setGespeichert((s) => ({ ...s, ...neu }));
      // Den gespeicherten Wert zeigen, außer es wurde währenddessen weitergetippt.
      setValues((s) => ({
        ...s,
        ...Object.fromEntries(
          gesendet
            .filter((d) => d.id in neu && s[d.id] === values[d.id])
            .map((d) => [d.id, formularwert(d, neu[d.id])]),
        ),
      }));
      setSavedAt(Date.now());
    });
  }

  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-4">Custom-Felder</h2>
      <div className="grid grid-cols-2 gap-4">
        {defs.map((d) => (
          <div key={d.id} className={d.type === 'TEXTAREA' ? 'col-span-2' : undefined}>
            <label className="label-sm" htmlFor={`custom-field-value-${d.id}`}>
              {d.label}
            </label>
            {renderInput(d, values[d.id] ?? null, formularwert(d, gespeichert[d.id]), (v) =>
              setVal(d.id, v),
            )}
            {d.helpText && <p className="text-xs text-disabled mt-1">{d.helpText}</p>}
          </div>
        ))}
      </div>
      {error && (
        <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700 mt-4">
          {error}
        </div>
      )}
      <div className="flex items-center gap-3 justify-end mt-4">
        {savedAt && (
          <span className="text-xs text-emerald-700">
            Gespeichert {fmtTimeMedium(new Date(savedAt))}
          </span>
        )}
        <button type="button" onClick={save} disabled={isPending} className="btn-primary">
          {isPending ? 'Speichert…' : 'Custom-Felder speichern'}
        </button>
      </div>
    </div>
  );
}

/** Gespeicherte Auswahl, deren Option der Admin inzwischen entfernt oder umbenannt hat. */
function entfernteOption(d: FieldDef, gespeichert: Value): string | null {
  if (typeof gespeichert !== 'string' || gespeichert === '') return null;
  return d.options?.some((o) => o.value === gespeichert) ? null : gespeichert;
}

function renderInput(
  d: FieldDef,
  v: Value,
  gespeichert: Value,
  set: (v: Value) => void,
): ReactNode {
  const id = `custom-field-value-${d.id}`;
  switch (d.type) {
    case 'TEXTAREA':
      return (
        <textarea
          id={id}
          value={(v as string) ?? ''}
          onChange={(e) => set(e.target.value)}
          rows={3}
          maxLength={2000}
          className="input"
        />
      );
    case 'NUMBER':
    case 'MONEY':
      return (
        <Betragsfeld
          id={id}
          value={(v as string) ?? ''}
          regel={zahlformat(d.type)}
          {...(d.type === 'MONEY' ? { einheit: '€' } : {})}
          onChange={set}
        />
      );
    case 'DATE':
      return (
        <input
          id={id}
          type="date"
          value={(v as string) ?? ''}
          onChange={(e) => set(e.target.value)}
          className="input"
        />
      );
    case 'SELECT': {
      const entfernt = entfernteOption(d, gespeichert);
      return (
        <select
          id={id}
          value={(v as string) ?? ''}
          onChange={(e) => set(e.target.value)}
          className="input"
        >
          <option value="">— bitte wählen —</option>
          {(d.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {entfernt !== null && <option value={entfernt}>{entfernt} (nicht mehr verfügbar)</option>}
        </select>
      );
    }
    case 'CHECKBOX':
      return (
        <label className="flex items-center gap-2 text-sm">
          <input
            id={id}
            type="checkbox"
            checked={Boolean(v)}
            onChange={(e) => set(e.target.checked)}
            className="rounded border-strong text-brand-600"
          />
          <span>Ja</span>
        </label>
      );
    case 'URL':
      return (
        <input
          id={id}
          type="url"
          value={(v as string) ?? ''}
          onChange={(e) => set(e.target.value)}
          className="input"
        />
      );
    case 'TEXT':
    default:
      return (
        <input
          id={id}
          type="text"
          value={(v as string) ?? ''}
          onChange={(e) => set(e.target.value)}
          maxLength={500}
          className="input"
        />
      );
  }
}
