'use client';

// =============================================================================
// Rechercheauftrag an n8n (anonymisiert): Sachverhalts-Auswahl, Prompt-Vorlagen,
// anonymisierte Vorschau, Senden. Modal im Body-Portal.
//
// Aus marking-panel.tsx herausgeloest (mechanisch, identische Props).
// =============================================================================

import { useEffect, useState } from 'react';
import { BookmarkPlus, Eye, Loader2, Save, Send, Trash2, Webhook, X } from 'lucide-react';
import {
  previewResearchAction,
  sendResearchAction,
  listPromptTemplatesAction,
  createPromptTemplateAction,
  deletePromptTemplateAction,
} from './research-actions';
import type { PromptTemplateDTO } from '@/server/risk';
import { confirmDialog, Modal } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';
import { SUBSUMTION_TEXT_LIMITS } from '@/lib/text-limits';
import { MarkingTextField } from './marking-text-field';

const FIELD = 'w-full rounded border border-default bg-surface px-3 py-2 text-sm';

/** Bearbeitbare Vorschau: jedes Freitextfeld, das an n8n geht. */
interface PreviewDraft {
  hits: number;
  text: string;
  prompt: string | null;
  rechtsfrage: string;
  /** Ein Normanker je Zeile; `null`, wenn die Markierung keinen hat. */
  normAnker: string | null;
  governanceTyp: string | null;
}

/** RISK-EXTERNAL-ANONYMIZATION-001: Was hier fehlt, könnte niemand schwärzen. */
function PreviewFields({
  draft,
  onChange,
  fieldErrors,
}: {
  draft: PreviewDraft;
  onChange: (patch: Partial<PreviewDraft>) => void;
  fieldErrors?: FieldErrors;
}) {
  return (
    <>
      <p className="text-xs text-amber-700 dark:text-amber-300">
        Vorschau — diese anonymisierten Felder gehen getrennt an n8n.{' '}
        {draft.hits > 0
          ? `${draft.hits} heuristische Schwärzung(en) — bitte prüfen.`
          : 'Editierbar.'}{' '}
        Eine Schwärzung wirkt nur in dem Feld, in dem sie steht.
      </p>
      <MarkingTextField
        name="finalRechtsfrage"
        label="Anonymisierte Rechtsfrage"
        value={draft.rechtsfrage}
        onChange={(rechtsfrage) => onChange({ rechtsfrage })}
        limit="finalField"
        fieldErrors={fieldErrors}
        className={'mt-0.5 ' + FIELD + ' font-mono'}
      />
      {draft.normAnker !== null && (
        <MarkingTextField
          name="finalNormAnker"
          label="Anonymisierte Normanker (einer je Zeile)"
          value={draft.normAnker}
          onChange={(normAnker) => onChange({ normAnker })}
          fieldErrors={fieldErrors}
          rows={3}
          className={'mt-0.5 ' + FIELD + ' font-mono'}
        />
      )}
      {draft.governanceTyp !== null && (
        <MarkingTextField
          name="finalGovernanceTyp"
          label="Anonymisierter Governance-Typ"
          value={draft.governanceTyp}
          onChange={(governanceTyp) => onChange({ governanceTyp })}
          limit="finalField"
          fieldErrors={fieldErrors}
          className={'mt-0.5 ' + FIELD + ' font-mono'}
        />
      )}
      <textarea
        value={draft.text}
        onChange={(e) => onChange({ text: e.target.value })}
        rows={14}
        maxLength={SUBSUMTION_TEXT_LIMITS.finalText}
        aria-label="Anonymisierter Sachverhalt"
        className={FIELD + ' font-mono'}
        {...fieldErrorProps('finalText', fieldErrors, { prefix: 'recherche' })}
      />
      <FieldError name="finalText" errors={fieldErrors?.finalText} prefix="recherche" />
      {draft.prompt !== null && (
        <MarkingTextField
          name="finalPrompt"
          label="Anonymisierter Auftrag, Notizen und Hinweise"
          value={draft.prompt}
          onChange={(prompt) => onChange({ prompt })}
          limit="prompt"
          fieldErrors={fieldErrors}
          rows={5}
          className={'mt-0.5 ' + FIELD + ' font-mono'}
        />
      )}
    </>
  );
}

export function ResearchComposer(props: {
  clientId: string;
  analysisId: string;
  markingId?: string | null;
  pending: boolean;
  start: (cb: () => void) => void;
  onDone: (r: { ok: boolean; error?: string }) => void;
  onClose: () => void;
}) {
  // Standard ist immer ein eigener, auf die Recherche reduzierter Sachverhalt.
  // Der vollständige Hauptsachverhalt wird nur nach bewusster Auswahl gesendet.
  const isCase = !props.markingId;
  const [sachverhalt, setSachverhalt] = useState<'custom' | 'excerpt' | 'full'>('custom');
  const [title, setTitle] = useState('');
  const [snippet, setSnippet] = useState('');
  const [prompt, setPrompt] = useState('');
  const [preview, setPreview] = useState<PreviewDraft | null>(null);
  // Prompt-Vorlagen (kanzleiweit)
  const [templates, setTemplates] = useState<PromptTemplateDTO[]>([]);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [selectedTpl, setSelectedTpl] = useState('');
  const [showSave, setShowSave] = useState(false);
  const [tplTitle, setTplTitle] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>();

  useEffect(() => {
    let active = true;
    void callAction(() => listPromptTemplatesAction({ clientId: props.clientId })).then((r) => {
      if (!active) return;
      setTemplatesError(r.ok ? null : (r.error ?? 'Die Vorlagen konnten nicht geladen werden.'));
      if (r.ok) setTemplates(r.templates);
    });
    return () => {
      active = false;
    };
  }, [props.clientId]);

  // Jede Änderung der Eingaben macht eine bestehende Vorschau ungültig → schließen
  // (sonst zeigte/sendete die Box veralteten Text, z. B. den SV nach Toggle auf „nur Prompt").
  function resetPreview() {
    setPreview(null);
    setFieldErrors(undefined);
  }

  /** Feldfehler stehen am Feld: Die Meldung der Seite liegt hinter dem Dialog. */
  function reject(result: { ok: false; error?: string; fieldErrors?: FieldErrors }) {
    setFieldErrors(result.fieldErrors);
    props.onDone(result);
  }

  function applyTemplate(id: string) {
    setSelectedTpl(id);
    const t = templates.find((x) => x.id === id);
    if (t) setPrompt(t.body);
    resetPreview();
  }
  function saveTemplate() {
    if (!tplTitle.trim() || !prompt.trim()) return;
    props.start(async () => {
      const r = await callAction(() =>
        createPromptTemplateAction({
          clientId: props.clientId,
          title: tplTitle.trim(),
          body: prompt.trim(),
        }),
      );
      if (!r.ok) {
        // Titel und Text der Vorlage tragen im Formular eigene Feldnamen.
        const { title: templateTitle, body } = r.fieldErrors ?? {};
        reject({ ...r, fieldErrors: r.fieldErrors && { templateTitle, prompt: body } });
        return;
      }
      setFieldErrors(undefined);
      setTemplates((prev) => [...prev, r.template].sort((a, b) => a.title.localeCompare(b.title)));
      setSelectedTpl(r.template.id);
      setShowSave(false);
      setTplTitle('');
    });
  }
  async function deleteTemplate() {
    if (
      !selectedTpl ||
      !(await confirmDialog('Diese Prompt-Vorlage löschen?', {
        title: 'Prompt-Vorlage löschen',
        confirmLabel: 'Löschen',
        danger: true,
      }))
    )
      return;
    const id = selectedTpl;
    props.start(async () => {
      const r = await callAction(() =>
        deletePromptTemplateAction({ clientId: props.clientId, id }),
      );
      if (!r.ok) {
        props.onDone(r);
        return;
      }
      setTemplates((prev) => prev.filter((x) => x.id !== id));
      setSelectedTpl('');
    });
  }

  const baseInput = () => ({
    clientId: props.clientId,
    analysisId: props.analysisId,
    markingId: props.markingId ?? null,
    title: title.trim() || null,
    sachverhalt,
    snippets: sachverhalt === 'custom' && snippet.trim() ? [snippet.trim()] : [],
    prompt: prompt.trim() || null,
  });

  function doPreview() {
    props.start(async () => {
      const r = await callAction(() => previewResearchAction(baseInput()));
      if (!r.ok) {
        reject(r);
        return;
      }
      setFieldErrors(undefined);
      setPreview({
        hits: r.heuristicHits.length,
        text: r.anonymizedText,
        prompt: r.anonymizedPrompt,
        rechtsfrage: r.rechtsfrage,
        normAnker:
          r.normAnker.length > 0
            ? r.normAnker.map((norm) => norm.replace(/\s+/g, ' ')).join('\n')
            : null,
        governanceTyp: r.governanceTyp,
      });
    });
  }
  function doSend(draft: PreviewDraft) {
    props.start(async () => {
      const r = await callAction(() =>
        sendResearchAction({
          ...baseInput(),
          finalText: draft.text,
          finalPrompt: draft.prompt,
          finalRechtsfrage: draft.rechtsfrage,
          finalNormAnker: (draft.normAnker ?? '').split('\n').filter((norm) => norm.trim()),
          finalGovernanceTyp: draft.governanceTyp,
        }),
      );
      if (!r.ok) {
        reject(r);
        return;
      }
      setPreview(null);
      props.onDone({ ok: true });
    });
  }

  const modal = (
    <Modal
      title="Rechercheauftrag an n8n"
      onClose={props.onClose}
      panelClassName="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto card p-5 space-y-3 shadow-xl"
      backdropClassName="bg-black/40 p-4"
      showCloseButton={false}
      closeDisabled={props.pending}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-primary inline-flex items-center gap-1">
          <Webhook className="h-4 w-4" /> Rechercheauftrag an n8n (anonymisiert)
        </p>
        <button
          type="button"
          onClick={props.onClose}
          disabled={props.pending}
          className="text-disabled hover:text-secondary disabled:cursor-not-allowed disabled:opacity-50"
          title="Schließen"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <MarkingTextField
        name="title"
        label="Titel der Recherche"
        value={title}
        onChange={setTitle}
        limit="title"
        fieldErrors={fieldErrors}
        placeholder="Leer lassen für „Recherche vom [Datum], [Uhrzeit]“"
        className={'mt-0.5 ' + FIELD}
      />

      <label className="block text-xs">
        <span className="text-muted">Grundlage der Anfrage</span>
        <select
          value={sachverhalt}
          onChange={(e) => {
            setSachverhalt(e.target.value as 'custom' | 'excerpt' | 'full');
            resetPreview();
          }}
          className={'mt-0.5 ' + FIELD}
        >
          <option value="custom">
            Eigener Recherche-Sachverhalt — vollständigen Sachverhalt nicht senden
          </option>
          {!isCase && <option value="excerpt">Auszug um die Fundstelle</option>}
          <option value="full">Vollständiger Sachverhalt</option>
        </select>
      </label>
      {sachverhalt === 'full' && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Der gesamte Sachverhalt wird anonymisiert — bitte die Vorschau besonders sorgfältig
          prüfen.
        </p>
      )}

      {sachverhalt === 'custom' && (
        <div>
          <MarkingTextField
            name="snippets"
            label="Sachverhalt für diese Recherche"
            value={snippet}
            onChange={(value) => {
              setSnippet(value);
              resetPreview();
            }}
            limit="snippet"
            fieldErrors={fieldErrors}
            rows={5}
            placeholder="Nur die für diese Recherche erforderlichen Fakten eingeben …"
            className={'mt-0.5 ' + FIELD}
          />
          <p className="mt-1 text-xs text-disabled">
            Dieser Text ersetzt den vollständigen Sachverhalt und wird anonymisiert übermittelt.
          </p>
        </div>
      )}

      {/* Prompt-Vorlagen + Auftrag/Notizen */}
      <div className="space-y-1.5">
        <p className="text-xs text-muted">Rechercheauftrag, Notizen und Hinweise</p>
        <div className="flex items-center gap-2">
          <select
            value={selectedTpl}
            onChange={(e) => applyTemplate(e.target.value)}
            className={'flex-1 ' + FIELD}
            title="Gespeicherte Prompt-Vorlage wählen"
          >
            <option value="">— Prompt-Vorlage wählen —</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          {templates.some((t) => t.id === selectedTpl && t.canDelete) && (
            <button
              type="button"
              onClick={deleteTemplate}
              disabled={props.pending}
              className="text-red-600 hover:text-red-700 p-1.5"
              title="Gewählte Vorlage löschen"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSave((s) => !s)}
            disabled={!prompt.trim()}
            className="btn-secondary text-xs whitespace-nowrap"
            title="Aktuellen Prompt als kanzleiweite Vorlage speichern"
          >
            <BookmarkPlus className="h-3.5 w-3.5" /> Als Vorlage
          </button>
        </div>
        {templatesError && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {templatesError}
          </p>
        )}
        {showSave && (
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <input
                value={tplTitle}
                onChange={(e) => setTplTitle(e.target.value)}
                maxLength={SUBSUMTION_TEXT_LIMITS.templateTitle}
                aria-label="Titel der Vorlage"
                placeholder="Titel der Vorlage (z. B. „Verrechnungspreis-Angemessenheit“)"
                className={FIELD}
                {...fieldErrorProps('templateTitle', fieldErrors, { prefix: 'recherche' })}
              />
              <FieldError
                name="templateTitle"
                errors={fieldErrors?.templateTitle}
                prefix="recherche"
              />
            </div>
            <button
              type="button"
              onClick={saveTemplate}
              disabled={props.pending || !tplTitle.trim() || !prompt.trim()}
              className="btn-primary text-xs whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" /> Speichern
            </button>
          </div>
        )}
        <textarea
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            setSelectedTpl('');
            resetPreview();
          }}
          rows={5}
          maxLength={SUBSUMTION_TEXT_LIMITS.prompt}
          aria-label="Rechercheauftrag, Notizen und Hinweise"
          placeholder="Konkrete Recherchefrage sowie optionale Notizen und Hinweise …"
          className={FIELD}
          {...fieldErrorProps('prompt', fieldErrors, { prefix: 'recherche' })}
        />
        <FieldError name="prompt" errors={fieldErrors?.prompt} prefix="recherche" />
      </div>

      {!preview ? (
        <button
          type="button"
          onClick={doPreview}
          disabled={props.pending || (sachverhalt === 'custom' && !snippet.trim())}
          className="btn-secondary text-sm w-full justify-center"
        >
          {props.pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Eye className="h-4 w-4" />
          )}{' '}
          Anonymisierte Vorschau
        </button>
      ) : (
        <div className="space-y-1.5">
          <PreviewFields
            draft={preview}
            onChange={(patch) => setPreview({ ...preview, ...patch })}
            fieldErrors={fieldErrors}
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => doSend(preview)}
              disabled={props.pending || !preview.text.trim() || !preview.rechtsfrage.trim()}
              className="btn-primary text-sm flex-1 justify-center"
            >
              <Send className="h-4 w-4" /> An n8n senden
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="btn-secondary text-sm"
            >
              Zurück zum Bearbeiten
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
  return modal;
}
