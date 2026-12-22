'use client';

import { useState } from 'react';
import { Plus, Check } from 'lucide-react';
import { addManualMarkingAction } from './actions';
import { MarkingTextField } from './marking-text-field';
import { useDraft } from './marking-drafts';
import type { FieldErrors } from '@/components/form-errors';
import { callAction } from '@/lib/call-action';
import { SUBSUMTION_TEXT_LIMITS, clipText } from '@/lib/text-limits';

const SWATCHES = ['#f59e0b', '#ef4444', '#10b981', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6'];

interface NewMarkingDraft {
  begriff: { selection: string; text: string } | null;
  farbe: string;
  label: string;
  notiz: string;
  norm: string;
}
const EMPTY_DRAFT: NewMarkingDraft = {
  begriff: null,
  farbe: SWATCHES[0]!,
  label: '',
  notiz: '',
  norm: '',
};

export function NewMarkingPanel(props: {
  clientId: string;
  analysisId: string;
  selection: { start: number; end: number; text: string } | null;
  pending: boolean;
  start: (cb: () => void) => void;
  onDone: (r: { ok: boolean; error?: string }) => void;
}) {
  // Übersteht Klicks in den Text (marking-drafts.tsx); der Begriff gehört zur Textstelle.
  const [draft, setDraft] = useDraft<NewMarkingDraft>('neu', EMPTY_DRAFT);
  const { farbe, label, notiz, norm } = draft;
  const edit = (change: Partial<NewMarkingDraft>) =>
    setDraft((current) => ({ ...current, ...change }));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>();

  // Begriff automatisch mit dem markierten Text vorbefüllen — kein Pflicht-Tippen.
  // Eine lange Textstelle wird auf die Höchstlänge des Begriffs gekürzt; markiert
  // bleibt sie vollständig.
  const selStart = props.selection?.start;
  const selEnd = props.selection?.end;
  const selectedText = props.selection?.text ?? null;
  const selectionKey = JSON.stringify([selStart, selEnd, selectedText]);
  const begriff =
    draft.begriff?.selection === selectionKey
      ? draft.begriff.text
      : clipText((selectedText ?? '').trim().replace(/\s+/g, ' '), SUBSUMTION_TEXT_LIMITS.begriff);
  const [previousSelection, setPreviousSelection] = useState(selectionKey);
  if (previousSelection !== selectionKey) {
    setPreviousSelection(selectionKey);
    setFieldErrors(undefined);
  }

  function submit() {
    const sel = props.selection;
    if (!sel) {
      props.onDone({ ok: false, error: 'Bitte zuerst eine Textstelle markieren.' });
      return;
    }
    if (!begriff.trim()) {
      props.onDone({ ok: false, error: 'Bitte einen Begriff angeben.' });
      return;
    }
    const normAnker = norm
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    props.start(async () => {
      const r = await callAction(() =>
        addManualMarkingAction({
          clientId: props.clientId,
          analysisId: props.analysisId,
          start: sel.start,
          end: sel.end,
          begriff: begriff.trim(),
          farbe,
          label: label.trim() || null,
          notiz: notiz.trim() || null,
          normAnker,
        }),
      );
      setFieldErrors(r.ok ? undefined : r.fieldErrors);
      props.onDone(r);
      if (r.ok) setDraft(null);
    });
  }

  return (
    <div className="card p-4 space-y-3 text-sm">
      <p className="font-medium text-primary">Neue eigene Markierung</p>

      <div>
        <p className="text-[10px] uppercase tracking-wide text-muted mb-1">Markiert</p>
        {props.selection ? (
          <div className="rounded border border-default bg-surface px-2 py-1.5">
            „{props.selection.text}"{' '}
            <span className="text-muted text-xs">
              ({props.selection.start}–{props.selection.end})
            </span>
          </div>
        ) : (
          <p className="text-xs text-disabled">Im Dokument über eine Textstelle ziehen …</p>
        )}
      </div>

      <MarkingTextField
        name="begriff"
        label={
          <>
            Begriff{' '}
            <span className="text-disabled">(vorbefüllt mit dem markierten Text — anpassbar)</span>
          </>
        }
        value={begriff}
        onChange={(text) => edit({ begriff: { selection: selectionKey, text } })}
        limit="begriff"
        fieldErrors={fieldErrors}
        placeholder="Begriff der markierten Stelle"
      />

      <div>
        <p className="text-[10px] uppercase tracking-wide text-muted mb-1">Farbe</p>
        <div className="flex items-center gap-1.5">
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => edit({ farbe: c })}
              className={
                'h-6 w-6 rounded-full border-2 text-primary ' +
                (farbe === c ? 'border-current' : 'border-transparent')
              }
              style={{ backgroundColor: c }}
              aria-label={c}
            >
              {farbe === c && <Check className="h-3.5 w-3.5 mx-auto text-white" />}
            </button>
          ))}
        </div>
      </div>

      <MarkingTextField
        name="label"
        label="Label / Kategorie"
        value={label}
        onChange={(value) => edit({ label: value })}
        limit="label"
        fieldErrors={fieldErrors}
        placeholder="z. B. kritisch, offen, Mandantenfrage"
      />

      <MarkingTextField
        name="notiz"
        label="Notiz"
        value={notiz}
        onChange={(value) => edit({ notiz: value })}
        limit="notiz"
        fieldErrors={fieldErrors}
        rows={2}
        placeholder="optional"
      />

      {/* Die Höchstlänge gilt je Norm, nicht für die ganze Liste. */}
      <MarkingTextField
        name="normAnker"
        label="Norm (optional — Komma-getrennt)"
        value={norm}
        onChange={(value) => edit({ norm: value })}
        fieldErrors={fieldErrors}
        placeholder="z. B. § 162 AO, § 158 AO"
      />

      <button
        type="button"
        onClick={submit}
        disabled={props.pending || !props.selection}
        className="btn-primary text-xs w-full justify-center"
      >
        <Plus className="h-3.5 w-3.5" /> Markierung speichern
      </button>
      <p className="text-[11px] text-muted">
        Governance-Matrix nach dem Speichern über die Markierung setzen.
      </p>
    </div>
  );
}
