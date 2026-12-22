'use client';

import { useState, useTransition, useMemo, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Save, Trash2 } from 'lucide-react';
import { fmtTimeMedium } from '@/lib/fmt';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { confirmDialog } from '@/components/ui/modal';
import { alsZahltext, vorschaubetrag } from '@/lib/betrag';

import { unlesbarePlanbetraege } from './plan-betraege';
import { PlanSummary } from './plan-summary';
import { BWA_PLAN_AXES, PLAN_AXIS_LABELS, planTotals, type PlanAxis } from '@/lib/bwa-plan';
import { callAction } from '@/lib/call-action';
export type { PlanAxis } from '@/lib/bwa-plan';

export type UpdatePlanFn = (input: {
  planId: string;
  expectedRevision: string;
  name: string;
  notes: string | null;
  status: 'DRAFT' | 'FINAL';
  lines: Array<{ axis: PlanAxis; amount: number; note: string | null }>;
}) => Promise<{ ok: boolean; error?: string; revision?: string }>;

export type DeletePlanFn = (input: { planId: string }) => Promise<{ ok: boolean; error?: string }>;

interface Line {
  axis: PlanAxis;
  amount: number;
  note: string;
}

/** Bearbeitungsstand: der Betrag bleibt der eingegebene Text. */
interface LineState {
  amount: string;
  note: string;
}

export function PlanEditor({
  planId,
  revision,
  initial,
  backHref,
  onUpdate,
  onDelete,
  actorInfo,
}: {
  planId: string;
  /** Stand der geladenen Planung (server/actions/form-revision.ts). */
  revision: string;
  initial: { name: string; notes: string; status: 'DRAFT' | 'FINAL'; lines: Line[] };
  backHref: string;
  onUpdate: UpdatePlanFn;
  onDelete: DeletePlanFn;
  actorInfo?: ReactNode;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [notes, setNotes] = useState(initial.notes);
  const [status, setStatus] = useState<'DRAFT' | 'FINAL'>(initial.status);
  const [lines, setLines] = useState<Record<PlanAxis, LineState>>(() => {
    const initialMap = new Map(initial.lines.map((l) => [l.axis, l]));
    const out = {} as Record<PlanAxis, LineState>;
    for (const a of BWA_PLAN_AXES) {
      const line = initialMap.get(a);
      out[a] = { amount: alsZahltext(line?.amount ?? 0), note: line?.note ?? '' };
    }
    return out;
  });
  // Stand, aus dem die Eingaben stammen: zuerst der geladene, danach der eigene.
  const [expectedRevision, setExpectedRevision] = useState(revision);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isPending, start] = useTransition();

  const totals = useMemo(() => planTotals((axis) => vorschaubetrag(lines[axis].amount)), [lines]);

  function setAxis(a: PlanAxis, patch: Partial<LineState>) {
    setLines((s) => ({ ...s, [a]: { ...s[a], ...patch } }));
  }

  function save() {
    const unlesbar = unlesbarePlanbetraege(lines);
    setError(unlesbar);
    if (unlesbar) return;
    start(async () => {
      const r = await callAction(() =>
        onUpdate({
          planId,
          expectedRevision,
          name: name.trim(),
          notes: notes.trim() || null,
          status,
          lines: BWA_PLAN_AXES.map((a) => ({
            axis: a,
            amount: vorschaubetrag(lines[a].amount),
            note: lines[a].note.trim() || null,
          })),
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler.');
        return;
      }
      if (r.revision) setExpectedRevision(r.revision);
      setSavedAt(Date.now());
    });
  }

  async function remove() {
    if (
      !(await confirmDialog('Planung wirklich löschen?', {
        title: 'Planung löschen',
        confirmLabel: 'Löschen',
        danger: true,
      }))
    )
      return;
    start(async () => {
      const r = await callAction(() => onDelete({ planId }));
      if (!r.ok) {
        setError(r.error ?? 'Fehler.');
        return;
      }
      router.push(backHref);
    });
  }

  return (
    <div className="@container space-y-4">
      {actorInfo}
      <div className="card p-6 space-y-3">
        <div className="grid gap-3 @md:grid-cols-2">
          <div>
            <label className="label" htmlFor="bwa-plan-name">
              Name
            </label>
            <input
              id="bwa-plan-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              className="input"
            />
          </div>
          <div>
            <label className="label" htmlFor="bwa-plan-status">
              Status
            </label>
            <select
              id="bwa-plan-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'FINAL')}
              className="input"
            >
              <option value="DRAFT">Entwurf</option>
              <option value="FINAL">Final</option>
            </select>
          </div>
        </div>

        <fieldset className="min-w-0">
          <legend className="label">Achsen</legend>
          <div className="space-y-2">
            {BWA_PLAN_AXES.map((a) => (
              <div
                key={a}
                className="grid min-w-0 items-center gap-2 border-b border-default pb-3 last:border-0 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)] @xl:border-0 @xl:pb-0"
              >
                <label className="text-sm text-secondary" htmlFor={`bwa-axis-${a}-amount`}>
                  {PLAN_AXIS_LABELS[a]}
                </label>
                <div>
                  <Betragsfeld
                    id={`bwa-axis-${a}-amount`}
                    value={lines[a].amount}
                    onChange={(amount) => setAxis(a, { amount })}
                    einheit="€"
                    className="input text-sm font-mono"
                  />
                </div>
                <input
                  id={`bwa-axis-${a}-note`}
                  type="text"
                  value={lines[a].note}
                  onChange={(e) => setAxis(a, { note: e.target.value })}
                  maxLength={300}
                  placeholder="Annahme / Notiz (optional)"
                  aria-label={`Anmerkung zu ${PLAN_AXIS_LABELS[a]} (optional)`}
                  className="input text-xs"
                />
              </div>
            ))}
          </div>
        </fieldset>

        <div className="border-t border-default pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <PlanSummary totals={totals} />
        </div>

        <div>
          <label className="label" htmlFor="bwa-plan-notes">
            Anmerkungen
          </label>
          <textarea
            id="bwa-plan-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            maxLength={5000}
            className="input text-sm"
          />
        </div>

        {error && (
          <div className="alert-error-sm" role="alert">
            {error}
          </div>
        )}

        <div className="flex items-center gap-3">
          <button type="button" onClick={save} disabled={isPending} className="btn-primary">
            <Save className="h-4 w-4" />
            {isPending ? 'Speichert…' : 'Speichern'}
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={isPending}
            className="text-disabled hover:text-red-700 p-2 ml-auto"
            title="Planung löschen"
            aria-label="Planung löschen"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          {savedAt && (
            <span className="text-xs text-emerald-700" role="status" aria-live="polite">
              Gespeichert {fmtTimeMedium(new Date(savedAt))}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
