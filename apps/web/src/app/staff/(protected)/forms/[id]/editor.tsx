'use client';

import { useState, useTransition } from 'react';
import { slugify as slugifyLib } from '@/lib/slugify';
import { Plus, Trash2 } from 'lucide-react';
import { saveFormTemplateAction } from '../actions';
import { SortableList, DragHandle } from '@/components/sortable-list';
import { fmtTimeMedium } from '@/lib/fmt';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { parseOptions } from '@/lib/auswahl-optionen';
import {
  grenzart,
  grenzeAlsText,
  istZahlenfeld,
  zahlformat,
} from '@/server/forms/zahlen-und-grenzen';
import { callAction } from '@/lib/call-action';

type FieldType =
  | 'TEXT'
  | 'TEXTAREA'
  | 'NUMBER'
  | 'MONEY'
  | 'DATE'
  | 'EMAIL'
  | 'PHONE'
  | 'SELECT'
  | 'MULTISELECT'
  | 'CHECKBOX'
  | 'FILE'
  | 'INFO_TEXT';

const TYPE_LABELS: Record<FieldType, string> = {
  TEXT: 'Text (einzeilig)',
  TEXTAREA: 'Text (mehrzeilig)',
  NUMBER: 'Zahl',
  MONEY: 'Geldbetrag (EUR)',
  DATE: 'Datum',
  EMAIL: 'E-Mail',
  PHONE: 'Telefon',
  SELECT: 'Auswahl (eine)',
  MULTISELECT: 'Auswahl (mehrere)',
  CHECKBOX: 'Häkchen',
  FILE: 'Datei-Upload',
  INFO_TEXT: 'Hinweis (read-only)',
};

interface FieldDraft {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  helpText: string;
  defaultValue: string;
  minValue: string;
  maxValue: string;
  /** Eine Option pro Zeile, Format `wert` oder `wert=Anzeige` */
  options: string;
}

function emptyField(): FieldDraft {
  return {
    key: '',
    label: '',
    type: 'TEXT',
    required: false,
    helpText: '',
    defaultValue: '',
    minValue: '',
    maxValue: '',
    options: '',
  };
}

function slugify(s: string): string {
  return slugifyLib(s, { maxLength: 60 });
}

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

/** Minimum oder Maximum in der Eingabeart des Feldtyps. */
function Grenzfeld({
  id,
  type,
  value,
  onChange,
}: {
  id: string;
  type: FieldType;
  value: string;
  onChange: (wert: string) => void;
}) {
  if (istZahlenfeld(type)) {
    return (
      <Betragsfeld
        id={id}
        value={value}
        regel={zahlformat(type)}
        {...(type === 'MONEY' ? { einheit: '€' } : {})}
        onChange={onChange}
      />
    );
  }
  // Eine unlesbare ältere Angabe bleibt als Text sichtbar, bis sie ersetzt ist.
  const alsDatum = value === '' || ISO_DATUM.test(value);
  return (
    <input
      id={id}
      type={alsDatum ? 'date' : 'text'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="input"
    />
  );
}

export function FormEditor({
  templateId,
  revision,
  initialDescription,
  initialIntroMd,
  initialFields,
}: {
  templateId: string;
  /** Stand der geladenen Vorlage (server/actions/form-revision.ts). */
  revision: string;
  initialDescription: string;
  initialIntroMd: string;
  initialFields: FieldDraft[];
}) {
  const [description, setDescription] = useState(initialDescription);
  const [introMd, setIntroMd] = useState(initialIntroMd);
  const [fields, setFields] = useState<FieldDraft[]>(
    initialFields.length > 0
      ? initialFields.map((f) => ({
          ...f,
          minValue: grenzeAlsText(f.type, f.minValue),
          maxValue: grenzeAlsText(f.type, f.maxValue),
        }))
      : [emptyField()],
  );
  // Stand, aus dem die Eingaben stammen: zuerst der geladene, danach der eigene.
  const [expectedRevision, setExpectedRevision] = useState(revision);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isPending, start] = useTransition();

  function update(i: number, patch: Partial<FieldDraft>) {
    setFields((s) => s.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  }
  function add() {
    setFields((s) => [...s, emptyField()]);
  }
  function remove(i: number) {
    setFields((s) => s.filter((_, idx) => idx !== i));
  }
  function reorder(from: number, to: number) {
    setFields((s) => {
      const next = [...s];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  }

  function save() {
    setError(null);
    const cleaned: FieldDraft[] = [];
    for (const f of fields) {
      const label = f.label.trim();
      if (!label && f.type !== 'INFO_TEXT') continue;
      let key = f.key.trim();
      if (!key) key = slugify(label) || `feld_${cleaned.length + 1}`;
      cleaned.push({ ...f, key, label: label || key });
    }
    if (cleaned.length === 0) {
      setError('Mindestens ein Feld mit Bezeichnung erforderlich.');
      return;
    }
    const keys = new Set<string>();
    for (const f of cleaned) {
      if (keys.has(f.key)) {
        setError(`Doppelter Feld-Schlüssel: ${f.key}`);
        return;
      }
      keys.add(f.key);
    }

    start(async () => {
      const r = await callAction(() =>
        saveFormTemplateAction({
          templateId,
          expectedRevision,
          description: description.trim() || null,
          introMd: introMd.trim() || null,
          fields: cleaned.map((f) => ({
            key: f.key,
            label: f.label,
            type: f.type,
            required: f.required,
            helpText: f.helpText.trim() || null,
            defaultValue: f.defaultValue.trim() || null,
            minValue: f.minValue.trim() || null,
            maxValue: f.maxValue.trim() || null,
            options:
              f.type === 'SELECT' || f.type === 'MULTISELECT' ? parseOptions(f.options) : null,
          })),
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler beim Speichern.');
        return;
      }
      if (r.revision) setExpectedRevision(r.revision);
      setSavedAt(Date.now());
    });
  }

  return (
    <div className="space-y-6">
      <div className="card p-6 space-y-4">
        <div>
          <label className="label" htmlFor={`form-template-${templateId}-description`}>
            Beschreibung (intern)
          </label>
          <textarea
            id={`form-template-${templateId}-description`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={500}
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor={`form-template-${templateId}-intro`}>
            Intro für den Mandanten (Markdown, optional)
          </label>
          <textarea
            id={`form-template-${templateId}-intro`}
            value={introMd}
            onChange={(e) => setIntroMd(e.target.value)}
            rows={3}
            maxLength={5000}
            className="input"
            placeholder="Bitte füllen Sie das Formular für die Erstellung Ihrer Steuererklärung 2025 aus. …"
          />
        </div>
      </div>

      <SortableList
        count={fields.length}
        onReorder={reorder}
        renderItem={(i, handle) => {
          const f = fields[i]!;
          return (
            <div className="card p-4">
              <div className="flex items-start gap-3">
                <div className="flex flex-col items-center pt-1 gap-1">
                  <span className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 text-xs font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <DragHandle handle={handle} />
                </div>
                <div className="flex-1 space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2">
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`form-field-${i}-label`}
                      >
                        Bezeichnung
                      </label>
                      <input
                        id={`form-field-${i}-label`}
                        type="text"
                        placeholder={
                          f.type === 'INFO_TEXT'
                            ? 'Hinweistext (wird angezeigt)'
                            : 'z. B. Familienstand'
                        }
                        value={f.label}
                        onChange={(e) => update(i, { label: e.target.value })}
                        maxLength={200}
                        className="input"
                      />
                    </div>
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`form-field-${i}-type`}
                      >
                        Typ
                      </label>
                      <select
                        id={`form-field-${i}-type`}
                        value={f.type}
                        onChange={(e) => {
                          const type = e.target.value as FieldType;
                          const passt = grenzart(type) === grenzart(f.type);
                          update(i, { type, ...(passt ? {} : { minValue: '', maxValue: '' }) });
                        }}
                        className="input"
                      >
                        {Object.entries(TYPE_LABELS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {f.type !== 'INFO_TEXT' && (
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label
                          className="block text-xs text-muted mb-1"
                          htmlFor={`form-field-${i}-key`}
                        >
                          Schlüssel <span className="text-disabled font-normal">(autom.)</span>
                        </label>
                        <input
                          id={`form-field-${i}-key`}
                          type="text"
                          value={f.key}
                          onChange={(e) => update(i, { key: e.target.value })}
                          maxLength={60}
                          placeholder={slugify(f.label)}
                          className="input font-mono text-xs"
                        />
                      </div>
                      <div className="col-span-2">
                        <label
                          className="block text-xs text-muted mb-1"
                          htmlFor={`form-field-${i}-help-text`}
                        >
                          Hilfetext
                        </label>
                        <input
                          id={`form-field-${i}-help-text`}
                          type="text"
                          value={f.helpText}
                          onChange={(e) => update(i, { helpText: e.target.value })}
                          maxLength={300}
                          className="input text-sm"
                        />
                      </div>
                    </div>
                  )}
                  {(f.type === 'SELECT' || f.type === 'MULTISELECT') && (
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`form-field-${i}-options`}
                      >
                        Optionen{' '}
                        <span className="text-disabled font-normal">
                          (eine pro Zeile, Format „wert" oder „wert=Anzeige")
                        </span>
                      </label>
                      <textarea
                        id={`form-field-${i}-options`}
                        value={f.options}
                        onChange={(e) => update(i, { options: e.target.value })}
                        rows={4}
                        maxLength={2000}
                        placeholder={'verheiratet=Verheiratet\nledig=Ledig\ngeschieden=Geschieden'}
                        className="input font-mono text-sm"
                      />
                    </div>
                  )}
                  {(f.type === 'NUMBER' || f.type === 'MONEY' || f.type === 'DATE') && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          className="block text-xs text-muted mb-1"
                          htmlFor={`form-field-${i}-min`}
                        >
                          Min
                        </label>
                        <Grenzfeld
                          id={`form-field-${i}-min`}
                          type={f.type}
                          value={f.minValue}
                          onChange={(minValue) => update(i, { minValue })}
                        />
                      </div>
                      <div>
                        <label
                          className="block text-xs text-muted mb-1"
                          htmlFor={`form-field-${i}-max`}
                        >
                          Max
                        </label>
                        <Grenzfeld
                          id={`form-field-${i}-max`}
                          type={f.type}
                          value={f.maxValue}
                          onChange={(maxValue) => update(i, { maxValue })}
                        />
                      </div>
                    </div>
                  )}
                  {f.type !== 'INFO_TEXT' && (
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => update(i, { required: e.target.checked })}
                        className="rounded border-strong text-brand-600"
                      />
                      <span>Pflichtfeld</span>
                    </label>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  className="text-disabled hover:text-red-700 p-1"
                  title="Feld entfernen"
                  aria-label={`Feld „${f.label || `Position ${i + 1}`}“ entfernen`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        }}
      />

      <div className="flex items-center gap-3">
        <button type="button" onClick={add} className="btn-secondary">
          <Plus className="h-4 w-4" /> Feld hinzufügen
        </button>
        <button type="button" onClick={save} disabled={isPending} className="btn-primary">
          {isPending ? 'Speichert…' : 'Vorlage speichern'}
        </button>
        {savedAt && (
          <span className="text-xs text-emerald-700" role="status">
            Gespeichert um {fmtTimeMedium(new Date(savedAt))}
          </span>
        )}
      </div>
      {error && (
        <div className="alert-error-sm" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
