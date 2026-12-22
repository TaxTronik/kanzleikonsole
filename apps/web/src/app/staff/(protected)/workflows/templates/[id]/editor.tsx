'use client';

import { useState, useTransition } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { saveTemplateAction } from '../../actions';
import { SortableList, DragHandle } from '@/components/sortable-list';
import { fmtTimeMedium } from '@/lib/fmt';
import {
  DOCUMENT_CLASSIFICATIONS,
  KIND_LABELS,
  KIND_DESCRIPTIONS,
  WORKFLOW_STEP_KINDS,
  defaultConfigFor,
  type WorkflowStepKind,
} from '@/lib/workflow-step-kinds';
import { callAction } from '@/lib/call-action';
import { n8nEventTiming } from '@/lib/workflow-step-state';

interface StepDraft {
  wikiArticleIds?: string[];
  title: string;
  description: string;
  dueAfterDays: number | null;
  skillId: string;
  kind: WorkflowStepKind;
  config: Record<string, unknown>;
  n8nEvent: string;
}

interface Skill {
  id: string;
  label: string;
}
interface FormTpl {
  id: string;
  name: string;
}
interface NamedTpl {
  id: string;
  name: string;
  category: string | null;
}

function emptyStep(): StepDraft {
  return {
    title: '',
    description: '',
    dueAfterDays: null,
    skillId: '',
    kind: 'TASK',
    config: {},
    n8nEvent: '',
  };
}

export function TemplateEditor({
  templateId,
  revision,
  initialDescription,
  initialDefaultSkillId,
  initialSteps,
  skills,
  formTemplates,
  requestTemplates,
  emailTemplates,
}: {
  templateId: string;
  /** Stand der geladenen Vorlage (server/actions/form-revision.ts). */
  revision: string;
  initialDescription: string;
  initialDefaultSkillId: string;
  initialSteps: StepDraft[];
  skills: Skill[];
  formTemplates: FormTpl[];
  requestTemplates: NamedTpl[];
  emailTemplates: NamedTpl[];
}) {
  const [description, setDescription] = useState(initialDescription);
  const [defaultSkillId, setDefaultSkillId] = useState(initialDefaultSkillId);
  const [steps, setSteps] = useState<StepDraft[]>(
    initialSteps.length > 0 ? initialSteps : [emptyStep()],
  );
  // Stand, aus dem die Eingaben stammen: zuerst der geladene, danach der eigene.
  const [loaded, setLoaded] = useState(() => ({
    expectedRevision: revision,
    loadedArticleIds: initialSteps.map((s) => s.wikiArticleIds ?? []),
  }));
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isPending, start] = useTransition();

  function update(i: number, patch: Partial<StepDraft>) {
    setSteps((s) => s.map((step, idx) => (idx === i ? { ...step, ...patch } : step)));
  }
  function setConfig(i: number, key: string, value: unknown) {
    setSteps((s) =>
      s.map((step, idx) =>
        idx === i ? { ...step, config: { ...step.config, [key]: value } } : step,
      ),
    );
  }
  function changeKind(i: number, kind: WorkflowStepKind) {
    setSteps((s) =>
      s.map((step, idx) =>
        idx === i
          ? { ...step, kind, config: defaultConfigFor(kind) as Record<string, unknown> }
          : step,
      ),
    );
  }
  function add() {
    setSteps((s) => [...s, emptyStep()]);
  }
  function remove(i: number) {
    setSteps((s) => s.filter((_, idx) => idx !== i));
  }
  function reorder(from: number, to: number) {
    setSteps((s) => {
      const next = [...s];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  }
  function save() {
    setError(null);
    const cleaned = steps
      .map((s) => ({ ...s, title: s.title.trim() }))
      .filter((s) => s.title.length > 0);
    if (cleaned.length === 0) {
      setError('Mindestens ein Schritt mit Titel erforderlich.');
      return;
    }
    start(async () => {
      const r = await callAction(() =>
        saveTemplateAction({
          templateId,
          ...loaded,
          description: description.trim() || null,
          defaultSkillId: defaultSkillId || null,
          steps: cleaned.map((s) => ({
            wikiArticleIds: s.wikiArticleIds ?? [],
            title: s.title,
            description: s.description.trim() || undefined,
            dueAfterDays: s.dueAfterDays,
            skillId: s.skillId || null,
            kind: s.kind,
            config: s.config,
            n8nEvent: s.n8nEvent.trim() || null,
          })),
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler beim Speichern.');
        return;
      }
      setLoaded({
        expectedRevision: r.revision ?? loaded.expectedRevision,
        loadedArticleIds: cleaned.map((s) => s.wikiArticleIds ?? []),
      });
      setSavedAt(Date.now());
    });
  }

  return (
    <div className="space-y-6">
      <div className="card p-6 space-y-4">
        <div>
          <label className="label" htmlFor="tpl-desc">
            Beschreibung
          </label>
          <textarea
            id="tpl-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={500}
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor="tpl-default-skill">
            Standard-Tätigkeitsbereich
          </label>
          <select
            id="tpl-default-skill"
            value={defaultSkillId}
            onChange={(e) => setDefaultSkillId(e.target.value)}
            className="input"
          >
            <option value="">— keiner —</option>
            {skills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <SortableList
        count={steps.length}
        onReorder={reorder}
        renderItem={(i, handle) => {
          const s = steps[i]!;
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
                  <label className="sr-only" htmlFor={`workflow-template-step-${i}-title`}>
                    Titel von Schritt {i + 1}
                  </label>
                  <input
                    id={`workflow-template-step-${i}-title`}
                    type="text"
                    placeholder={'Titel — z. B. „Belege Q1 anfordern"'}
                    value={s.title}
                    onChange={(e) => update(i, { title: e.target.value })}
                    maxLength={200}
                    className="input font-medium"
                  />
                  <label className="sr-only" htmlFor={`workflow-template-step-${i}-description`}>
                    Beschreibung von Schritt {i + 1} (optional)
                  </label>
                  <textarea
                    id={`workflow-template-step-${i}-description`}
                    placeholder="Optionale Beschreibung / Hinweis"
                    value={s.description}
                    onChange={(e) => update(i, { description: e.target.value })}
                    rows={2}
                    maxLength={1000}
                    className="input text-sm"
                  />

                  {/* Kind-Picker */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`workflow-template-step-${i}-kind`}
                      >
                        Schritt-Typ
                      </label>
                      <select
                        id={`workflow-template-step-${i}-kind`}
                        value={s.kind}
                        onChange={(e) => changeKind(i, e.target.value as WorkflowStepKind)}
                        className="input"
                      >
                        {WORKFLOW_STEP_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-muted mt-1 leading-snug">
                        {KIND_DESCRIPTIONS[s.kind]}
                      </p>
                    </div>
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`workflow-template-step-${i}-skill`}
                      >
                        Empfohlene Tätigkeit
                      </label>
                      <select
                        id={`workflow-template-step-${i}-skill`}
                        value={s.skillId}
                        onChange={(e) => update(i, { skillId: e.target.value })}
                        className="input"
                      >
                        <option value="">— keine —</option>
                        {skills.map((sk) => (
                          <option key={sk.id} value={sk.id}>
                            {sk.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Kind-spezifische Felder */}
                  <KindConfigFields
                    step={s}
                    index={i}
                    setConfig={setConfig}
                    formTemplates={formTemplates}
                    requestTemplates={requestTemplates}
                    emailTemplates={emailTemplates}
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`workflow-template-step-${i}-due-days`}
                      >
                        Fällig nach (Tage ab Start)
                      </label>
                      <input
                        id={`workflow-template-step-${i}-due-days`}
                        type="number"
                        min={0}
                        max={365}
                        placeholder="z. B. 7"
                        value={s.dueAfterDays ?? ''}
                        onChange={(e) =>
                          update(i, {
                            dueAfterDays:
                              e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="input"
                      />
                    </div>
                    <div>
                      <label
                        className="block text-xs text-muted mb-1"
                        htmlFor={`workflow-template-step-${i}-n8n-event`}
                      >
                        n8n-Event <span className="text-disabled font-normal">(optional)</span>
                      </label>
                      <input
                        id={`workflow-template-step-${i}-n8n-event`}
                        type="text"
                        placeholder="z. B. slack-notify"
                        value={s.n8nEvent}
                        onChange={(e) => update(i, { n8nEvent: e.target.value })}
                        maxLength={41}
                        pattern="[a-z][a-z0-9_-]{0,40}"
                        title="Mit Kleinbuchstaben beginnen; danach nur Kleinbuchstaben, Ziffern, _ oder - (maximal 41 Zeichen)."
                        className="input"
                      />
                      <p className="text-[10px] text-disabled mt-1">
                        Kleinbuchstaben, Ziffern, <code>_</code> oder <code>-</code>; beginnt mit
                        einem Buchstaben, maximal 41 Zeichen. Wird als{' '}
                        <code>workflow.step.&lt;event&gt;</code> an n8n geschickt.{' '}
                        {n8nEventTiming(s.kind)}
                      </p>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  className="text-disabled hover:text-red-700 p-1"
                  title="Schritt entfernen"
                  aria-label={`Schritt „${s.title || `Position ${i + 1}`}“ entfernen`}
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
          <Plus className="h-4 w-4" />
          Schritt hinzufügen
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

// ---------------------------------------------------------------------------
// Kind-spezifische Konfig-Felder
// ---------------------------------------------------------------------------

/** Gelöschte oder deaktivierte Vorlage: Die Ausführung lehnt den Schritt damit ab. */
function UnavailableTemplateOption({ id, templates }: { id: string; templates: FormTpl[] }) {
  if (!id || templates.some((template) => template.id === id)) return null;
  return <option value={id}>Nicht verfügbare Vorlage (bitte ersetzen)</option>;
}

function KindConfigFields({
  step,
  index,
  setConfig,
  formTemplates,
  requestTemplates,
  emailTemplates,
}: {
  step: StepDraft;
  index: number;
  setConfig: (i: number, key: string, value: unknown) => void;
  formTemplates: FormTpl[];
  requestTemplates: NamedTpl[];
  emailTemplates: NamedTpl[];
}) {
  const cfg = step.config;
  switch (step.kind) {
    case 'TASK':
      return null;

    case 'DOCUMENT_UPLOAD':
      return (
        <div>
          <label
            className="block text-xs text-muted mb-1"
            htmlFor={`workflow-template-step-${index}-document-classification`}
          >
            Erwartete Dokumenten-Klasse
          </label>
          <select
            id={`workflow-template-step-${index}-document-classification`}
            value={String(cfg['expectedClassification'] ?? 'GENERAL')}
            onChange={(e) => setConfig(index, 'expectedClassification', e.target.value)}
            className="input"
          >
            {DOCUMENT_CLASSIFICATIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-disabled mt-1">
            GOBD_*-Klassen landen im Object-Lock-Bucket mit typabhängiger 6-, 8- oder 10-jähriger
            Aufbewahrung.
          </p>
        </div>
      );

    case 'CLIENT_REQUEST': {
      const requestTemplateId = String(cfg['requestTemplateId'] ?? '');
      const usingTemplate = Boolean(requestTemplateId);
      return (
        <div className="space-y-2 rounded-md border border-amber-200 dark:border-amber-900/40 bg-amber-50/30 dark:bg-amber-900/10 p-3">
          <div>
            <label
              className="block text-xs text-muted mb-1"
              htmlFor={`workflow-template-step-${index}-request-template`}
            >
              Anforderungs-Vorlage <span className="text-disabled">(optional)</span>
            </label>
            <select
              id={`workflow-template-step-${index}-request-template`}
              value={requestTemplateId}
              onChange={(e) => setConfig(index, 'requestTemplateId', e.target.value || undefined)}
              className="input text-sm"
            >
              <option value="">— Inline-Felder verwenden —</option>
              <UnavailableTemplateOption id={requestTemplateId} templates={requestTemplates} />
              {requestTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.category ? `[${t.category}] ` : ''}
                  {t.name}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-disabled mt-1">
              Wenn eine Vorlage gewählt ist, werden Titel/Beschreibung/Priorität beim Anstoßen aus
              der Vorlage gelesen. Die Felder unten gelten dann nicht.
            </p>
          </div>
          <input
            aria-label="Anforderungstitel"
            type="text"
            placeholder='Anforderungs-Titel (z. B. „Belege Q1 hochladen")'
            value={String(cfg['requestTitle'] ?? '')}
            onChange={(e) => setConfig(index, 'requestTitle', e.target.value)}
            maxLength={200}
            className="input"
            disabled={usingTemplate}
          />
          <textarea
            aria-label="Anforderungsbeschreibung"
            placeholder="Anforderungs-Beschreibung für den Mandanten"
            value={String(cfg['requestDescription'] ?? '')}
            onChange={(e) => setConfig(index, 'requestDescription', e.target.value)}
            rows={2}
            maxLength={5000}
            className="input text-sm"
            disabled={usingTemplate}
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Priorität der Anforderung"
              value={String(cfg['priority'] ?? 'NORMAL')}
              onChange={(e) => setConfig(index, 'priority', e.target.value)}
              className="input text-sm"
              disabled={usingTemplate}
            >
              <option value="LOW">Priorität: Niedrig</option>
              <option value="NORMAL">Priorität: Normal</option>
              <option value="HIGH">Priorität: Hoch</option>
              <option value="URGENT">Priorität: Dringend</option>
            </select>
            <input
              aria-label="Fälligkeit der Anforderung in Tagen"
              type="number"
              min={0}
              max={365}
              placeholder="Fällig nach Tagen"
              value={cfg['dueAfterDays'] != null ? String(cfg['dueAfterDays']) : ''}
              onChange={(e) =>
                setConfig(
                  index,
                  'dueAfterDays',
                  e.target.value === '' ? undefined : Number(e.target.value),
                )
              }
              className="input text-sm"
              disabled={usingTemplate}
            />
          </div>
        </div>
      );
    }

    case 'CLIENT_FORM':
      return (
        <div className="space-y-2 rounded-md border border-indigo-200 dark:border-indigo-900/40 bg-indigo-50/30 dark:bg-indigo-900/10 p-3">
          <select
            aria-label="Formularvorlage"
            value={String(cfg['formTemplateId'] ?? '')}
            onChange={(e) => setConfig(index, 'formTemplateId', e.target.value)}
            className="input"
          >
            <option value="">— Formular auswählen —</option>
            <UnavailableTemplateOption
              id={String(cfg['formTemplateId'] ?? '')}
              templates={formTemplates}
            />
            {formTemplates.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          {formTemplates.length === 0 && (
            <p className="text-xs text-red-700">
              Keine aktiven Formulare. Erst unter „Formulare" eine Vorlage anlegen.
            </p>
          )}
          <input
            aria-label="Titel der erzeugten Formularanforderung"
            type="text"
            placeholder="Titel der erzeugten Anforderung"
            value={String(cfg['requestTitle'] ?? 'Bitte Formular ausfüllen')}
            onChange={(e) => setConfig(index, 'requestTitle', e.target.value)}
            maxLength={200}
            className="input text-sm"
          />
        </div>
      );

    case 'CLIENT_EMAIL': {
      const emailTemplateId = String(cfg['emailTemplateId'] ?? '');
      const usingTemplate = Boolean(emailTemplateId);
      return (
        <div className="space-y-2 rounded-md border border-blue-200 dark:border-blue-900/40 bg-blue-50/30 dark:bg-blue-900/10 p-3">
          <div>
            <label
              className="block text-xs text-muted mb-1"
              htmlFor={`workflow-template-step-${index}-email-template`}
            >
              E-Mail-Vorlage <span className="text-disabled">(optional)</span>
            </label>
            <select
              id={`workflow-template-step-${index}-email-template`}
              value={emailTemplateId}
              onChange={(e) => setConfig(index, 'emailTemplateId', e.target.value || undefined)}
              className="input text-sm"
            >
              <option value="">— Inline-Text verwenden —</option>
              <UnavailableTemplateOption id={emailTemplateId} templates={emailTemplates} />
              {emailTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.category ? `[${t.category}] ` : ''}
                  {t.name}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-disabled mt-1">
              Vorlagen werden zur Laufzeit gelesen — Änderungen in der Vorlage gelten sofort für
              alle Workflows. Verwalten unter <em>Admin → E-Mail-Vorlagen</em>.
            </p>
          </div>
          <input
            aria-label="E-Mail-Betreff"
            type="text"
            placeholder="Betreff"
            value={String(cfg['subject'] ?? '')}
            onChange={(e) => setConfig(index, 'subject', e.target.value)}
            maxLength={200}
            className="input text-sm"
            disabled={usingTemplate}
          />
          <textarea
            aria-label="E-Mail-Text"
            placeholder="Mail-Text (Markdown — geht an alle aktiven Portal-Kontakte des Mandanten)"
            value={String(cfg['bodyMd'] ?? '')}
            onChange={(e) => setConfig(index, 'bodyMd', e.target.value)}
            rows={5}
            maxLength={10_000}
            className="input text-sm font-mono"
            disabled={usingTemplate}
          />
        </div>
      );
    }

    case 'N8N_TRIGGER':
      return (
        <div className="rounded-md border border-purple-200 dark:border-purple-900/40 bg-purple-50/30 dark:bg-purple-900/10 p-3 text-xs text-purple-900 dark:text-purple-200">
          Dieser Schritt feuert ausschließlich den n8n-Event aus dem Feld unten. Setzen Sie
          „n8n-Event" auf einen Namen, der zu einem Webhook-Knoten in Ihrer n8n-Instanz passt. Tipp:
          derselbe Event kann auch zusätzlich bei anderen Step-Typen gefeuert werden.
        </div>
      );
  }
}
