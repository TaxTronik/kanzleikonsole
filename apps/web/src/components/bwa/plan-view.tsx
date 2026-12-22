import { BWA_PLAN_AXES, PLAN_AXIS_LABELS, savedPlanTotals } from '@/lib/bwa-plan';
import { fmtEUR } from '@/lib/fmt';
import { PlanSummary } from './plan-summary';

/** Lesefassung einer Planung: dieselben Angaben wie im Editor, ohne Eingaben. */
export function PlanView({
  hint,
  notes,
  lines,
}: {
  hint: string;
  notes: string | null;
  lines: ReadonlyArray<{ axis: string; amount: number; note: string | null }>;
}) {
  return (
    <div className="card p-6 space-y-4">
      <p className="text-sm text-muted">{hint}</p>
      <dl className="space-y-2">
        {BWA_PLAN_AXES.map((axis) => {
          const line = lines.find((entry) => entry.axis === axis);
          return (
            <div
              key={axis}
              className="grid gap-x-4 border-b border-default pb-2 last:border-0 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <dt className="text-sm text-secondary">{PLAN_AXIS_LABELS[axis]}</dt>
              <dd className="font-mono text-sm sm:text-right">{fmtEUR(line?.amount ?? 0)}</dd>
              {line?.note && <dd className="text-xs text-muted sm:col-span-2">{line.note}</dd>}
            </div>
          );
        })}
      </dl>
      <div className="border-t border-default pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <PlanSummary totals={savedPlanTotals({ lines })} />
      </div>
      {notes && (
        <div>
          <h2 className="label">Anmerkungen</h2>
          <p className="whitespace-pre-wrap text-sm text-secondary">{notes}</p>
        </div>
      )}
    </div>
  );
}
