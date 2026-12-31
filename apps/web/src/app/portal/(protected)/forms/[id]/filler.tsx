'use client';

import { useRef, useState, useTransition, type ReactNode, type ChangeEvent } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import type { FormFieldType } from '@prisma/client';
import type { DocumentVersionReadiness } from '@taxtronik/db/document-version-ready';
import { fmtTimeMedium } from '@/lib/fmt';
import { ScanState } from '@/components/scan-state';
import { confirmDialog } from '@/components/ui/modal';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { alsEingabe, alsZahltext } from '@/lib/betrag';
import { MAX_UPLOAD_BYTES_BY_KIND, formatUploadLimit } from '@/lib/upload-limits.mjs';
import { FormAnswersError, mitZahlen, validateFormAnswers } from '@/server/forms/validate-answers';
import {
  gespeicherteZahlAlsText,
  grenzeAlsText,
  istZahlenfeld,
  zahlregel,
} from '@/server/forms/zahlen-und-grenzen';
import {
  discardFormFileAction,
  saveSubmissionDraftAction,
  submitSubmissionAction,
  uploadFormFileAction,
} from './actions';
import { callAction } from '@/lib/call-action';

interface FieldDef {
  id: string;
  key: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  helpText: string | null;
  defaultValue: string | null;
  minValue: string | null;
  maxValue: string | null;
  options: Array<{ value: string; label: string }> | null;
}

interface FileAnswer {
  documentId: string;
  fileName: string;
}

type AnswerValue = string | number | boolean | string[] | FileAnswer | null;

/** Zahlenfelder führen den eingegebenen Text; gespeichert werden Zahlen (`mitZahlen`). */
function alsFeldwert(f: FieldDef, wert: AnswerValue): AnswerValue {
  if (typeof wert === 'number') return f.type === 'MONEY' ? alsEingabe(wert) : alsZahltext(wert, 6);
  return istZahlenfeld(f.type) && typeof wert === 'string'
    ? gespeicherteZahlAlsText(f.type, wert)
    : wert;
}

export function PortalFormFiller({
  submissionId,
  submitted,
  requestClosed,
  initialAnswers,
  revision,
  fields,
  fileStates,
}: {
  submissionId: string;
  submitted: boolean;
  requestClosed: boolean;
  initialAnswers: Record<string, unknown>;
  /** Virenprüfung je Dokument; ein eben erst hochgeladenes fehlt noch. */
  fileStates: Record<string, DocumentVersionReadiness>;
  /** Stand von `initialAnswers` (`answersRevision`). */
  revision: string;
  fields: FieldDef[];
}) {
  // Die Felder zeigen den Stand vom Öffnen; nur das eigene Speichern führt ihn weiter.
  const expectedRevision = useRef(revision);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => {
    const out: Record<string, AnswerValue> = {};
    for (const f of fields) {
      const v = initialAnswers[f.key];
      if (v !== undefined) {
        out[f.key] = alsFeldwert(f, v as AnswerValue);
      } else if (f.defaultValue) {
        out[f.key] = alsFeldwert(f, f.defaultValue);
      } else if (f.type === 'CHECKBOX') {
        out[f.key] = false;
      } else if (f.type === 'MULTISELECT') {
        out[f.key] = [];
      } else if (f.type === 'FILE') {
        out[f.key] = null;
      }
    }
    return out;
  });
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isPending, start] = useTransition();

  function setVal(key: string, value: AnswerValue) {
    setAnswers((a) => ({ ...a, [key]: value }));
  }

  /** Antworten zum Speichern; `null`, wenn eine Eingabe gemeldet wurde. */
  function gepruefteAntworten(vollstaendig: boolean): Record<string, AnswerValue> | null {
    try {
      const gelesen = mitZahlen(fields, answers);
      if (vollstaendig) validateFormAnswers(fields, gelesen, { requireRequired: true });
      return gelesen;
    } catch (validationError) {
      if (!(validationError instanceof FormAnswersError)) throw validationError;
      setError(validationError.message);
      return null;
    }
  }

  function saveDraft() {
    setError(null);
    const gelesen = gepruefteAntworten(false);
    if (!gelesen) return;
    start(async () => {
      const r = await callAction(() =>
        saveSubmissionDraftAction({
          submissionId,
          answers: gelesen,
          expectedRevision: expectedRevision.current,
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler beim Speichern.');
        return;
      }
      if (r.revision) expectedRevision.current = r.revision;
      setSavedAt(Date.now());
    });
  }

  async function send() {
    setError(null);
    const gelesen = gepruefteAntworten(true);
    if (!gelesen) return;
    if (
      !(await confirmDialog('Formular jetzt absenden? Danach sind keine Änderungen mehr möglich.', {
        title: 'Formular absenden',
        confirmLabel: 'Absenden',
      }))
    )
      return;
    start(async () => {
      const r = await callAction(() =>
        submitSubmissionAction({
          submissionId,
          answers: gelesen,
          expectedRevision: expectedRevision.current,
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler beim Absenden.');
        return;
      }
    });
  }

  return (
    <div className="space-y-4">
      {fields.map((f) => {
        if (f.type === 'INFO_TEXT') {
          return (
            <div
              key={f.id}
              className="card p-4 bg-gray-50 text-sm text-secondary whitespace-pre-wrap"
            >
              {f.label}
            </div>
          );
        }
        const v = answers[f.key] ?? null;
        const grouped = f.type === 'MULTISELECT' || f.type === 'FILE';
        const helpId = f.helpText ? `${f.id}-help` : undefined;
        const Label = grouped ? 'span' : 'label';
        return (
          <div
            key={f.id}
            className="card p-4"
            role={grouped ? 'group' : undefined}
            aria-labelledby={grouped ? `${f.id}-label` : undefined}
            aria-describedby={grouped ? helpId : undefined}
          >
            <Label
              id={`${f.id}-label`}
              htmlFor={grouped ? undefined : f.id}
              className="block text-sm font-medium text-primary mb-1"
            >
              {f.label}
              {f.required && (
                <>
                  <span aria-hidden="true" className="text-red-700 ml-1">
                    *
                  </span>
                  <span className="sr-only"> (Pflichtfeld)</span>
                </>
              )}
            </Label>
            {f.helpText && (
              <p id={helpId} className="text-xs text-muted mb-2">
                {f.helpText}
              </p>
            )}
            {renderField(
              f,
              v,
              (next) => setVal(f.key, next),
              submitted || requestClosed,
              submissionId,
              helpId,
              fileStates,
            )}
          </div>
        );
      })}

      {error && (
        <div role="alert" className="alert-error-sm">
          {error}
        </div>
      )}

      {!submitted && !requestClosed && (
        <div className="flex flex-wrap items-center gap-3 sticky bottom-4 bg-surface border border-default rounded-lg p-3 shadow-lg">
          <button type="button" onClick={saveDraft} disabled={isPending} className="btn-secondary">
            {isPending ? 'Speichert…' : 'Entwurf speichern'}
          </button>
          <button type="button" onClick={send} disabled={isPending} className="btn-primary">
            Absenden
          </button>
          {savedAt && (
            <span className="text-xs text-emerald-700">
              Gespeichert um {fmtTimeMedium(new Date(savedAt))}
            </span>
          )}
        </div>
      )}

      {submitted && (
        <div className="rounded-md bg-emerald-50 p-4 text-sm text-emerald-800">
          ✓ Formular wurde übermittelt. Vielen Dank.
        </div>
      )}

      {!submitted && requestClosed && (
        <div className="rounded-md bg-gray-50 p-4 text-sm text-secondary">
          Dieses Formular ist gesperrt, weil die zugehörige Anforderung abgeschlossen wurde.
        </div>
      )}
    </div>
  );
}

function renderField(
  f: FieldDef,
  v: AnswerValue,
  set: (next: AnswerValue) => void,
  disabled: boolean,
  submissionId: string,
  helpId: string | undefined,
  fileStates: Record<string, DocumentVersionReadiness>,
): ReactNode {
  const control = { id: f.id, 'aria-describedby': helpId };
  switch (f.type) {
    case 'TEXT':
    case 'EMAIL':
    case 'PHONE':
      return (
        <input
          {...control}
          type={f.type === 'EMAIL' ? 'email' : f.type === 'PHONE' ? 'tel' : 'text'}
          value={(v as string | undefined) ?? ''}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
          className="input"
        />
      );
    case 'TEXTAREA':
      return (
        <textarea
          {...control}
          value={(v as string | undefined) ?? ''}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
          rows={4}
          className="input"
        />
      );
    case 'NUMBER':
    case 'MONEY':
      return (
        <Betragsfeld
          {...control}
          value={(v as string | null) ?? ''}
          regel={zahlregel({ type: f.type, minValue: f.minValue, maxValue: f.maxValue })}
          {...(f.type === 'MONEY' ? { einheit: '€' } : {})}
          onChange={set}
          disabled={disabled}
        />
      );
    case 'DATE':
      return (
        <input
          {...control}
          type="date"
          value={(v as string | undefined) ?? ''}
          min={grenzeAlsText('DATE', f.minValue ?? '') || undefined}
          max={grenzeAlsText('DATE', f.maxValue ?? '') || undefined}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
          className="input"
        />
      );
    case 'SELECT':
      return (
        <select
          {...control}
          value={(v as string | undefined) ?? ''}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
          className="input"
        >
          <option value="">— bitte wählen —</option>
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'MULTISELECT': {
      const arr = (v as string[] | undefined) ?? [];
      return (
        <div className="space-y-1">
          {(f.options ?? []).map((o) => {
            const checked = arr.includes(o.value);
            return (
              <label key={o.value} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    if (e.target.checked) set([...arr, o.value]);
                    else set(arr.filter((x) => x !== o.value));
                  }}
                  disabled={disabled}
                  className="rounded border-strong text-brand-600"
                />
                <span>{o.label}</span>
              </label>
            );
          })}
        </div>
      );
    }
    case 'CHECKBOX':
      return (
        <label className="flex items-center gap-2 text-sm">
          <input
            {...control}
            aria-labelledby={`${f.id}-label`}
            type="checkbox"
            checked={Boolean(v)}
            onChange={(e) => set(e.target.checked)}
            disabled={disabled}
            className="rounded border-strong text-brand-600"
          />
          <span>Ja</span>
        </label>
      );
    case 'FILE':
      return (
        <FileUploadField
          fieldId={f.id}
          helpId={helpId}
          fieldKey={f.key}
          submissionId={submissionId}
          value={v as FileAnswer | null}
          fileStates={fileStates}
          set={set}
          disabled={disabled}
        />
      );
    case 'INFO_TEXT':
      return null;
  }
}

// F-09: dieselbe Grenze wie die serverseitige Prüfung (binärer FormData-Upload).
const MAX_FILE_BYTES = MAX_UPLOAD_BYTES_BY_KIND.portalFormFile;
const MAX_FILE_LABEL = formatUploadLimit(MAX_FILE_BYTES);

function FileUploadField({
  fieldId,
  helpId,
  fieldKey,
  submissionId,
  value,
  fileStates,
  set,
  disabled,
}: {
  fieldId: string;
  helpId?: string;
  fieldKey: string;
  submissionId: string;
  value: FileAnswer | null;
  fileStates: Record<string, DocumentVersionReadiness>;
  set: (next: AnswerValue) => void;
  disabled: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setUploadError(`Datei zu groß (max. ${MAX_FILE_LABEL}).`);
      return;
    }
    setUploading(true);
    try {
      // Binär als File in FormData statt base64 im Action-Body.
      const upload = new FormData();
      upload.set('file', file);
      const r = await uploadFormFileAction({ submissionId, fieldKey }, upload);
      if (!r.ok || !r.documentId) {
        setUploadError(r.error ?? 'Upload fehlgeschlagen.');
        return;
      }
      set({ documentId: r.documentId, fileName: file.name });
    } catch (err) {
      setUploadError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function onRemove() {
    if (!value?.documentId || disabled || removing) return;
    setUploadError(null);
    setRemoving(true);
    try {
      const result = await discardFormFileAction({
        submissionId,
        fieldKey,
        documentId: value.documentId,
      });
      if (!result.ok) {
        setUploadError(result.error ?? 'Datei konnte nicht entfernt werden.');
        return;
      }
      set(null);
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : 'Datei konnte nicht entfernt werden.',
      );
    } finally {
      setRemoving(false);
    }
  }

  if (value && value.documentId) {
    const scan = fileStates[value.documentId] ?? 'scan_pending';
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          {scan === 'ready' ? (
            <a
              href={`/api/portal/documents/${value.documentId}/download`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"
            >
              <FileText className="h-4 w-4" /> {value.fileName}
            </a>
          ) : (
            <span className="inline-flex items-center gap-1 text-sm">
              <FileText className="h-4 w-4" /> {value.fileName} <ScanState state={scan} />
            </span>
          )}
          {!disabled && (
            <button
              type="button"
              onClick={onRemove}
              disabled={removing}
              className="text-disabled hover:text-red-700 p-1 disabled:opacity-50"
              title="Datei aus Formular entfernen"
              aria-label={`${value.fileName} aus Formular entfernen`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {removing && <span className="text-xs text-muted">Wird entfernt…</span>}
        </div>
        {uploadError && (
          <div role="alert" className="text-xs text-red-700">
            {uploadError}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label
        className={`relative inline-flex items-center gap-2 cursor-pointer btn-secondary focus-within:ring-2 focus-within:ring-focus ${
          disabled || uploading ? 'opacity-50 cursor-not-allowed' : ''
        }`}
      >
        <Upload className="h-4 w-4" />
        <span id={`${fieldId}-pick`}>{uploading ? 'Lädt hoch…' : 'Datei auswählen'}</span>
        <input
          type="file"
          className="sr-only"
          aria-labelledby={`${fieldId}-label ${fieldId}-pick`}
          aria-describedby={[helpId, `${fieldId}-limit`].filter(Boolean).join(' ')}
          onChange={onPick}
          disabled={disabled || uploading}
        />
      </label>
      {uploadError && (
        <div role="alert" className="text-xs text-red-700">
          {uploadError}
        </div>
      )}
      <p id={`${fieldId}-limit`} className="text-xs text-muted">
        Max. {MAX_FILE_LABEL}.
      </p>
    </div>
  );
}
