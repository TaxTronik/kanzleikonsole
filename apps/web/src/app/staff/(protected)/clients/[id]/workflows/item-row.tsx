'use client';

import { useOptimistic, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, User, Play, FileText, Zap, ExternalLink } from 'lucide-react';
import { SkillBadge } from '@/components/skill-badge';
import { KnowledgeContext } from '@/components/knowledge-context';
import { loadKnowledgeContextAction } from '../../../knowledge/context/actions';
import {
  toggleItemDoneAction,
  setItemAssigneeAction,
  setItemDueDateAction,
  executeItemAction,
} from './actions';
import { WorkflowUploadButton } from './workflow-upload-button';
import { WorkflowItemComments } from './comments';
import { HandoverButton } from './handover-button';
import { CompleteWithoutExecutionButton, ResendUncertainButton } from './step-exceptions';
import { STEP_KIND_ICON } from './step-kind-icon';
import { fmtDateShort, fmtDateTimeShort, isOverdueDay } from '@/lib/fmt';
import { callAction, refreshAfterAnswer } from '@/lib/call-action';
import { WORKFLOW_DATE_MAX, WORKFLOW_DATE_MIN } from '@/lib/workflow-dates';
import type { WorkflowStepKind } from '@/lib/workflow-step-kinds';
import {
  firesN8nEventOnCompletion,
  stepCompletable,
  type WorkflowStepState,
} from '@/lib/workflow-step-state';

const KIND_LABEL: Record<WorkflowStepKind, string> = {
  TASK: 'Aufgabe',
  DOCUMENT_UPLOAD: 'Dokument hochladen',
  CLIENT_REQUEST: 'Anforderung erzeugen',
  CLIENT_FORM: 'Formular senden',
  CLIENT_EMAIL: 'E-Mail senden',
  N8N_TRIGGER: 'n8n-Webhook auslösen',
};

interface Skill {
  label: string;
  color: string | null;
}
interface StaffOption {
  id: string;
  fullName: string;
}

interface Props {
  id: string;
  clientId: string;
  title: string;
  description: string | null;
  kind: WorkflowStepKind;
  config: Record<string, unknown>;
  n8nEvent: string | null;
  dueDate: string | null;
  doneAt: string | null;
  /** Ausführungsstand laut Server (`workflowStepState`). */
  state: WorkflowStepState;
  /** Noch nicht bestätigte Empfänger eines E-Mail-Schritts. */
  unsentRecipients: ReadonlyArray<{ email: string; uncertain: boolean }>;
  notes: string | null;
  assigneeStaffId: string | null;
  skill: Skill | null;
  staffOptions: StaffOption[];
  triggeredRequestId: string | null;
  comments: { id: string; authorName: string; body: string; createdAt: string }[];
  documents: { id: string; title: string; createdAt: string }[];
  hasKnowledgeContext?: boolean;
}

function ItemKnowledgeContext({ visible, id }: { visible: boolean; id: string }) {
  if (!visible) return null;
  return <KnowledgeContext type="ITEM" id={id} load={loadKnowledgeContextAction} />;
}

function completionHint(
  { kind, state, n8nEvent }: Pick<Props, 'kind' | 'state' | 'n8nEvent'>,
  done: boolean,
): string {
  if (done) return 'Erledigt — zum Zurücksetzen klicken';
  const event =
    n8nEvent && firesN8nEventOnCompletion(kind) ? `; löst das n8n-Event „${n8nEvent}“ aus` : '';
  if (kind === 'TASK') return `Manuelle Aufgabe — direkt abhaken${event}`;
  if (state === 'EXECUTED') return `Bereits ausgeführt — abhaken${event}`;
  if (state !== 'NOT_EXECUTED') return 'Erst nach der Ausführung abhaken';
  return kind === 'DOCUMENT_UPLOAD'
    ? 'Erst nach dem Hochladen abhaken'
    : 'Diese Art Schritt wird über den Button rechts angestoßen';
}

function ItemCompletionButton({
  done,
  completable,
  hint,
  isPending,
  onToggle,
}: {
  done: boolean;
  completable: boolean;
  hint: string;
  isPending: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      {/* Linke Spalte: Status-Anzeige */}
      <button
        type="button"
        onClick={onToggle}
        disabled={isPending || (!completable && !done)}
        className={
          done
            ? 'mt-0.5 w-5 h-5 rounded border-2 border-emerald-600 bg-emerald-600 text-white flex items-center justify-center shrink-0'
            : 'mt-0.5 w-5 h-5 rounded border-2 border-strong hover:border-brand-600 shrink-0 disabled:cursor-not-allowed disabled:opacity-50'
        }
        aria-label={done ? 'Erledigt — klicken zum Zurücksetzen' : 'Als erledigt markieren'}
        title={hint}
      >
        {done && <Check className="h-3 w-3" />}
      </button>
    </>
  );
}

/**
 * Fälligkeit mit Inline-Eingabe. Beim Tippen meldet der Browser nach jeder
 * Ziffer ein gültiges Zwischendatum; gespeichert wird deshalb erst mit Enter
 * oder beim Verlassen des Felds, Escape verwirft. Nach Enter und Escape steht
 * der Fokus wieder auf der Fälligkeit.
 */
function DueDateField({
  title,
  value,
  done,
  onSave,
  onError,
}: {
  title: string;
  value: string;
  done: boolean;
  onSave: (value: string) => void;
  onError: (error: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [perTaste, setPerTaste] = useState(false);
  const [observedAt] = useState(() => new Date());
  const offen = useRef(false);
  const dueDay = value ? new Date(`${value}T00:00:00Z`) : null;
  const overdue = !done && dueDay !== null && isOverdueDay(dueDay, observedAt);

  function finish(input: HTMLInputElement, save: boolean, taste: boolean) {
    // Enter und Escape entfernen das Feld; dessen Blur zählt nicht noch einmal.
    if (!offen.current) return;
    offen.current = false;
    setPerTaste(taste);
    setEditing(false);
    if (!save) return;
    if (input.validity.badInput) onError('Bitte ein vollständiges Datum eingeben.');
    else if (input.value !== value) onSave(input.value);
  }

  if (editing) {
    return (
      <input
        type="date"
        aria-label={`Fälligkeit für ${title}`}
        defaultValue={value}
        min={WORKFLOW_DATE_MIN}
        max={WORKFLOW_DATE_MAX}
        onBlur={(e) => finish(e.currentTarget, true, false)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          // Sonst löst derselbe Tastendruck die wieder fokussierte Schaltfläche aus.
          e.preventDefault();
          finish(e.currentTarget, e.key === 'Enter', true);
        }}
        autoFocus
        className="text-xs border border-default rounded px-1.5 py-0.5 bg-surface"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        onError(null);
        offen.current = true;
        setEditing(true);
      }}
      autoFocus={perTaste}
      className={
        overdue
          ? 'text-xs text-red-700 font-medium hover:underline cursor-pointer'
          : 'text-xs text-muted hover:text-secondary hover:underline cursor-pointer'
      }
      title="Klicken, um Frist zu ändern"
    >
      {dueDay ? `fällig ${fmtDateShort(dueDay)}` : '+ Frist setzen'}
    </button>
  );
}

/** Warum ein angestoßener Schritt noch offen ist. */
function StepWaitingNote({ item: p, done }: { item: Props; done: boolean }) {
  if (done) return null;
  if (p.state === 'RUNNING') {
    return (
      <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
        Der Schritt wird gerade ausgeführt.
      </p>
    );
  }
  if (p.state === 'UNCERTAIN') {
    const adressen = p.unsentRecipients.filter((r) => r.uncertain).map((r) => r.email);
    return (
      <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
        Versand unklar an {adressen.join(', ')}: Die E-Mail wurde möglicherweise bereits zugestellt.
      </p>
    );
  }
  const wartet =
    p.state === 'EXECUTED' && (p.kind === 'CLIENT_REQUEST' || p.kind === 'CLIENT_FORM');
  if (!wartet) return null;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400 mt-1 inline-flex items-center gap-1">
      wartet —
      {p.triggeredRequestId && (
        <Link
          href={`/staff/requests/${p.triggeredRequestId}`}
          className="hover:underline inline-flex items-center gap-0.5"
        >
          Anforderung öffnen <ExternalLink className="h-3 w-3" />
        </Link>
      )}
    </p>
  );
}

function WorkflowItemDetails({
  item: p,
  done,
  error,
  onError,
}: {
  item: Props;
  done: boolean;
  error: string | null;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const isTaskLike = p.kind === 'TASK';
  // Der Server führt; bis zu dessen neuen Daten steht der gewählte Tag da.
  const [dueDateIso, setDueDateIso] = useOptimistic(p.dueDate ? p.dueDate.slice(0, 10) : '');
  const KindIcon = STEP_KIND_ICON[p.kind];

  function saveDue(value: string) {
    onError(null);
    start(async () => {
      setDueDateIso(value);
      const result = await callAction(() =>
        setItemDueDateAction({ id: p.id, dueDate: value || null }),
      );
      if (!result.ok) onError(result.error ?? 'Frist konnte nicht geändert werden.');
      refreshAfterAnswer(router, result);
    });
  }

  return (
    <div className="flex-1 min-w-0">
      <ItemKnowledgeContext visible={p.hasKnowledgeContext === true} id={p.id} />
      <div className="flex items-center gap-2 flex-wrap">
        <KindIcon className="h-3.5 w-3.5 text-disabled shrink-0" />
        <p
          className={
            done ? 'text-sm text-disabled line-through' : 'text-sm font-medium text-primary'
          }
        >
          {p.title}
        </p>
        {!isTaskLike && (
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted bg-gray-100 rounded px-1.5 py-0.5">
            {KIND_LABEL[p.kind]}
          </span>
        )}
        {p.n8nEvent && (
          <span className="text-[10px] font-medium uppercase tracking-wide text-purple-700 dark:text-purple-300 bg-purple-100 dark:bg-purple-900/40 rounded px-1.5 py-0.5 inline-flex items-center gap-0.5">
            <Zap className="h-2.5 w-2.5" />
            {p.n8nEvent}
          </span>
        )}
        {p.skill && <SkillBadge label={p.skill.label} color={p.skill.color} />}
        {/* Fälligkeit — Klick öffnet Datum-Picker (Inline-Override pro Item) */}
        <DueDateField
          title={p.title}
          value={dueDateIso}
          done={done}
          onSave={saveDue}
          onError={onError}
        />
      </div>
      {p.description && !done && <p className="text-xs text-muted mt-1">{p.description}</p>}
      <StepWaitingNote item={p} done={done} />
      {error && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400 mt-1">
          {error}
        </p>
      )}
      {p.documents.length > 0 && (
        <div className="mt-2 space-y-1">
          <p className="text-[10px] uppercase tracking-wide text-disabled">
            Hochgeladene Dateien ({p.documents.length})
          </p>
          <ul className="space-y-0.5">
            {p.documents.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-xs">
                <FileText className="h-3 w-3 text-disabled shrink-0" />
                <Link
                  href={`/staff/documents/${d.id}`}
                  className="text-brand-700 dark:text-brand-300 hover:underline truncate flex-1"
                >
                  {d.title}
                </Link>
                <span className="text-[10px] text-disabled shrink-0">
                  {fmtDateTimeShort(new Date(d.createdAt))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <WorkflowItemComments itemId={p.id} initial={p.comments} />
    </div>
  );
}

export function WorkflowItemRow(p: Props) {
  const router = useRouter();
  // Nach jeder Änderung kommen die Werte neu vom Server. Während einer Action
  // zeigt die Zeile den gewählten Wert; scheitert sie, gilt wieder der alte.
  const [done, setDone] = useOptimistic(Boolean(p.doneAt));
  const [assignee, setAssignee] = useOptimistic(p.assigneeStaffId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  function run(
    action: () => Promise<{ ok: boolean; error?: string }>,
    fallback: string,
    showChoice?: () => void,
  ) {
    setError(null);
    start(async () => {
      showChoice?.();
      const result = await callAction(action);
      if (!result.ok) setError(result.error ?? fallback);
      // Auch nach einem Fehler: Der Stand kann sich geändert haben (unklarer
      // Versand, andere Person).
      refreshAfterAnswer(router, result);
    });
  }

  function markDone(next: boolean) {
    run(
      () => toggleItemDoneAction({ id: p.id, done: next }),
      'Änderung fehlgeschlagen.',
      () => setDone(next),
    );
  }

  function changeAssignee(value: string) {
    run(
      () => setItemAssigneeAction({ id: p.id, staffId: value || null }),
      'Zuständigkeit konnte nicht geändert werden.',
      () => setAssignee(value),
    );
  }

  // Wann zeigen wir den Häkchen-Checkmark vs. einen Action-Button?
  const isUpload = p.kind === 'DOCUMENT_UPLOAD';
  const completable = stepCompletable(p.kind, p.state);
  const uncertain = p.state === 'UNCERTAIN';
  // Upload bekommt seinen eigenen Inline-Button — kein generischer „Anstoßen".
  // Abgelehnte Adressen lassen sich auch neben unklaren erneut anstoßen.
  const canExecute =
    !done &&
    !completable &&
    !isUpload &&
    (p.state === 'NOT_EXECUTED' || (uncertain && p.unsentRecipients.some((r) => !r.uncertain)));
  // Upload bleibt immer möglich (auch nach Erledigung) — Mitarbeiter kann
  // weitere Dateien nachreichen.
  const canUpload = isUpload;

  return (
    <li className="px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 sm:flex">
      <ItemCompletionButton
        done={done}
        completable={completable}
        hint={completionHint(p, done)}
        isPending={isPending}
        onToggle={() => markDone(!done)}
      />

      <WorkflowItemDetails item={p} done={done} error={error} onError={setError} />

      {/* Rechte Spalte: Action-Button + Assignee */}
      <div className="col-start-2 flex max-w-full flex-wrap items-center gap-2">
        {canExecute && (
          <button
            type="button"
            onClick={() => run(() => executeItemAction({ id: p.id }), 'Aktion fehlgeschlagen.')}
            disabled={isPending}
            className="btn-secondary text-xs inline-flex items-center gap-1"
            title="Schritt anstoßen"
          >
            <Play className="h-3 w-3" />
            {isPending ? 'Läuft…' : 'Anstoßen'}
          </button>
        )}
        {uncertain && !done && <ResendUncertainButton itemId={p.id} />}
        {canUpload && (
          <WorkflowUploadButton
            itemId={p.id}
            clientId={p.clientId}
            itemTitle={p.title}
            expectedClassification={String(p.config['expectedClassification'] ?? 'GENERAL')}
            onUploaded={() => {
              if (!done) markDone(true);
            }}
            buttonLabel={p.documents.length === 0 ? 'Hochladen' : 'Weitere Datei'}
          />
        )}
        {!done && !completable && p.state !== 'RUNNING' && (
          <CompleteWithoutExecutionButton itemId={p.id} itemTitle={p.title} />
        )}
        <User className="h-3.5 w-3.5 text-disabled" />
        <select
          value={assignee}
          aria-label={`Zuständig für ${p.title}`}
          onChange={(e) => changeAssignee(e.target.value)}
          className="max-w-full text-xs border border-default rounded px-2 py-1 bg-surface"
          disabled={isPending}
        >
          <option value="">— niemand —</option>
          {assignee && !p.staffOptions.some((s) => s.id === assignee) && (
            <option value={assignee} disabled>
              Nicht mehr wählbare Person
            </option>
          )}
          {p.staffOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.fullName}
            </option>
          ))}
        </select>
        {!done && (
          <HandoverButton
            itemId={p.id}
            currentAssigneeStaffId={p.assigneeStaffId}
            itemTitle={p.title}
            staffOptions={p.staffOptions}
          />
        )}
      </div>
    </li>
  );
}
