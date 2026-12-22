'use client';

import { useState, useTransition, useMemo } from 'react';
import { useInstanzName } from '@/components/instanz-name';
import { Save, ArrowLeft, ArrowRight, AlertCircle } from 'lucide-react';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { alsZahltext, pruefeZahl, vorschaubetrag } from '@/lib/betrag';
import { fmtDecimal, fmtEURRound } from '@/lib/fmt';
import type { BwaPlanBasis } from '@/server/bwa/plan-basis';

import { unlesbarePlanbetraege } from './plan-betraege';
import { PlanSummary } from './plan-summary';
import { BWA_PLAN_AXES, PLAN_AXIS_LABELS, planTotals, type PlanAxis } from '@/lib/bwa-plan';
import { callAction } from '@/lib/call-action';
export type { PlanAxis } from '@/lib/bwa-plan';

export interface CreatePlanInput {
  name: string;
  year: number;
  basePeriodId: string | null;
  notes: string | null;
  status: 'DRAFT' | 'FINAL';
  lines: Array<{ axis: PlanAxis; amount: number; note: string | null }>;
}

export type CreatePlanFn = (
  input: CreatePlanInput,
) => Promise<{ ok: boolean; error?: string; id?: string }>;

type Base = BwaPlanBasis & { id: string; label: string };

/** Mehr Schlüssel nennt der Hinweis nicht; ein Jahr Monats-BWAs sind schon zwölf. */
const GENANNTE_TEILPERIODEN = 5;

function teilperiodenHinweis(teilperioden: readonly string[]): string | null {
  if (teilperioden.length === 0) return null;
  const weitere = teilperioden.length - GENANNTE_TEILPERIODEN;
  const genannt = teilperioden.slice(0, GENANNTE_TEILPERIODEN).join(', ');
  return (
    `Als Basis dienen nur volle Jahre. Nicht angeboten: ${genannt}` +
    `${weitere > 0 ? ` und ${weitere} weitere` : ''}. ` +
    'Ihre Beträge sind keine Jahreswerte und werden nicht hochgerechnet.'
  );
}

const REVENUE_AXES: PlanAxis[] = ['REVENUE', 'OTHER_INCOME'];
const COST_AXES: PlanAxis[] = ['PERSONNEL', 'OTHER_COSTS', 'DEPRECIATION', 'MATERIAL'];

interface LineState {
  /** Eingegebener Text; leer zählt 0. */
  amount: string;
  note: string;
}

function emptyLines(): Record<PlanAxis, LineState> {
  return {
    REVENUE: { amount: '', note: '' },
    PERSONNEL: { amount: '', note: '' },
    OTHER_COSTS: { amount: '', note: '' },
    DEPRECIATION: { amount: '', note: '' },
    MATERIAL: { amount: '', note: '' },
    OTHER_INCOME: { amount: '', note: '' },
    TAXES: { amount: '', note: '' },
  };
}

/**
 * Vereinfachte Steuer-Schätzung für die Planung: 30 % auf das positive
 * Ergebnis vor Steuern. Genau genug fürs Bauchgefühl, klare Annahme.
 * Bei Verlust → 0. Mandant kann den Wert frei überschreiben.
 */
function estimateTaxes(resultBeforeTax: number): number {
  if (resultBeforeTax <= 0) return 0;
  return Math.round(resultBeforeTax * 0.3);
}

export function PlanWizard({
  bases,
  teilperioden = [],
  defaultYear,
  onCreate,
}: {
  /** Volle Jahre (`bwaPlanBases`). */
  bases: Base[];
  /** Schlüssel der BWA-Perioden, die kein volles Jahr sind. */
  teilperioden?: string[];
  defaultYear: number;
  onCreate: CreatePlanFn;
}) {
  // E21: Name der Instanz aus Portal- bzw. Staff-Layout (InstanzNameProvider).
  const instanzName = useInstanzName();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [year, setYear] = useState<number>(defaultYear);
  const [name, setName] = useState<string>(`Planung ${defaultYear}`);
  const [baseId, setBaseId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [status, setStatus] = useState<'DRAFT' | 'FINAL'>('FINAL');
  const [lines, setLines] = useState<Record<PlanAxis, LineState>>(emptyLines);
  const [customPct, setCustomPct] = useState<string>('');
  const [lastAppliedPct, setLastAppliedPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  const selectedBase = bases.find((b) => b.id === baseId) ?? null;
  const nichtAngeboten = teilperiodenHinweis(teilperioden);

  function applyBase(percentageBump = 0) {
    if (!selectedBase?.canApply) return;
    const factor = 1 + percentageBump / 100;
    const otherCosts =
      selectedBase.costs -
      selectedBase.personnelCost -
      selectedBase.depreciation -
      selectedBase.material;
    const angepasst = {
      REVENUE: { amount: Math.round(selectedBase.revenue * factor), note: '' },
      OTHER_INCOME: { amount: Math.round(selectedBase.otherIncome * factor), note: '' },
      PERSONNEL: { amount: Math.round(selectedBase.personnelCost * factor), note: '' },
      OTHER_COSTS: { amount: Math.round(otherCosts * factor), note: '' },
      DEPRECIATION: { amount: Math.round(selectedBase.depreciation * factor), note: '' },
      MATERIAL: { amount: Math.round(selectedBase.material * factor), note: '' },
      TAXES: { amount: 0, note: 'Schätzung ~30 % auf Ergebnis vor Steuern' },
    };
    angepasst.TAXES.amount = estimateTaxes(
      planTotals((axis) => angepasst[axis].amount).resultBeforeTax,
    );
    const updated = emptyLines();
    for (const axis of BWA_PLAN_AXES) {
      const { amount, note } = angepasst[axis];
      updated[axis] = { amount: alsZahltext(amount), note };
    }
    setLines(updated);
    setLastAppliedPct(percentageBump);
  }

  function applyCustomPct() {
    const pruefung = pruefeZahl(customPct, { art: 'zahl', bezeichnung: 'Prozentuale Anpassung' });
    setError(pruefung.ok ? null : pruefung.fehler);
    if (pruefung.ok && pruefung.wert !== null) applyBase(pruefung.wert);
  }

  const totals = useMemo(() => planTotals((axis) => vorschaubetrag(lines[axis].amount)), [lines]);

  function setAxis(a: PlanAxis, patch: Partial<LineState>) {
    setLines((s) => ({ ...s, [a]: { ...s[a], ...patch } }));
  }

  /** Unlesbare Beträge halten den Schritt an; sonst ginge der Plan mit 0 weiter. */
  function weiterZumSpeichern() {
    const unlesbar = unlesbarePlanbetraege(lines);
    setError(unlesbar);
    if (!unlesbar) setStep(3);
  }

  function zeigeSchritt(schritt: 1 | 2) {
    setError(null);
    setStep(schritt);
  }

  function submit() {
    setError(null);
    start(async () => {
      const r = await callAction(() =>
        onCreate({
          name: name.trim(),
          year,
          basePeriodId: baseId || null,
          notes: notes.trim() || null,
          status,
          lines: BWA_PLAN_AXES.map((a) => ({
            axis: a,
            amount: vorschaubetrag(lines[a].amount),
            note: lines[a].note.trim() || null,
          })),
        }),
      );
      if (!r.ok) setError(r.error ?? 'Fehler beim Speichern.');
    });
  }

  const meldung = error && (
    <div className="alert-error-sm" role="alert">
      {error}
    </div>
  );

  return (
    <div className="@container space-y-4">
      <div className="flex items-center gap-2 mb-4">
        {[1, 2, 3].map((s) => (
          <div
            key={s}
            className={'flex-1 h-1.5 rounded-full ' + (s <= step ? 'bg-brand-600' : 'bg-gray-200')}
          />
        ))}
      </div>

      {step === 1 && (
        <div className="card p-6 space-y-4">
          <h2 className="text-sm font-medium text-primary">Schritt 1: Eckdaten</h2>
          <div className="grid gap-3 @md:grid-cols-2">
            <div>
              <label className="label" htmlFor="bwa-plan-wizard-name">
                Name der Planung
              </label>
              <input
                id="bwa-plan-wizard-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="bwa-plan-wizard-year">
                Planjahr
              </label>
              <input
                id="bwa-plan-wizard-year"
                type="number"
                min={2020}
                max={2099}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="input"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="bwa-plan-wizard-base">
              Basis (aus welcher BWA übernehmen?)
            </label>
            <select
              id="bwa-plan-wizard-base"
              value={baseId}
              onChange={(e) => {
                setBaseId(e.target.value);
                setLastAppliedPct(null);
              }}
              className="input"
              aria-describedby={
                'bwa-plan-wizard-base-hint' +
                (nichtAngeboten ? ' bwa-plan-wizard-teilperioden' : '')
              }
            >
              <option value="">— Basis frei / leere Werte —</option>
              {bases.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            {selectedBase && (
              <p id="bwa-plan-wizard-base-hint" className="text-xs text-muted mt-1">
                Erlöse {fmtEURRound(selectedBase.revenue)} · Ergebnis vor Steuern{' '}
                {fmtEURRound(selectedBase.resultBeforeTax)}
              </p>
            )}
            {!selectedBase && (
              <p id="bwa-plan-wizard-base-hint" className="text-xs text-muted mt-1">
                Ohne Basis startest du in Schritt 2 mit Null-Werten.
              </p>
            )}
            {nichtAngeboten && (
              <p id="bwa-plan-wizard-teilperioden" className="text-xs text-muted mt-1">
                {nichtAngeboten}
              </p>
            )}
          </div>

          {selectedBase && (
            <div className="rounded-md bg-brand-50/40 border border-brand-200 p-3 space-y-3">
              {!selectedBase.canApply && (
                <p className="text-sm text-secondary">{selectedBase.unavailableReason}</p>
              )}
              <p className="text-xs text-secondary">
                Werte aus der Basis übernehmen und optional prozentual anpassen — Steuern werden
                automatisch grob geschätzt:
              </p>
              <div className="flex flex-wrap gap-1.5 items-center">
                {[-10, -5, 0, 5, 10, 20].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyBase(pct)}
                    disabled={!selectedBase.canApply}
                    className={
                      'text-xs py-1 px-2.5 rounded-md border ' +
                      (lastAppliedPct === pct
                        ? 'bg-brand-600 text-on-brand border-brand-600'
                        : 'bg-surface text-secondary border-strong hover:bg-gray-50')
                    }
                  >
                    {pct > 0 ? `+${pct} %` : pct < 0 ? `${pct} %` : 'Basis'}
                  </button>
                ))}
                <span className="text-xs text-disabled mx-1">oder</span>
                <div className="flex items-center gap-1">
                  <label className="sr-only" htmlFor="bwa-plan-wizard-percentage">
                    Prozentuale Anpassung
                  </label>
                  <input
                    id="bwa-plan-wizard-percentage"
                    type="text"
                    inputMode="decimal"
                    value={customPct}
                    disabled={!selectedBase.canApply}
                    onChange={(e) => setCustomPct(e.target.value)}
                    placeholder="z. B. 7,5"
                    className="input text-xs py-1 w-20 font-mono"
                  />
                  <span className="text-xs text-muted">%</span>
                  <button
                    type="button"
                    onClick={applyCustomPct}
                    disabled={!selectedBase.canApply || !customPct.trim()}
                    className="text-xs py-1 px-2.5 rounded-md bg-surface border border-strong hover:bg-gray-50 disabled:opacity-40"
                  >
                    Anwenden
                  </button>
                </div>
              </div>

              {/* Live-Preview: was haben die Buttons gerade gemacht? */}
              {lastAppliedPct !== null && (
                <div
                  className="border-t border-brand-200 pt-2 mt-2"
                  role="status"
                  aria-live="polite"
                >
                  <p className="text-xs text-muted mb-1.5">
                    Vorbelegung übernommen
                    {lastAppliedPct !== 0
                      ? ` (${lastAppliedPct > 0 ? '+' : ''}${fmtDecimal(lastAppliedPct)} %)`
                      : ''}
                    :
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <Preview label="Erlöse" v={vorschaubetrag(lines.REVENUE.amount)} />
                    <Preview label="Personal" v={vorschaubetrag(lines.PERSONNEL.amount)} />
                    <Preview label="Erg. vor St." v={totals.resultBeforeTax} accent />
                    <Preview label="Sonst. Kosten" v={vorschaubetrag(lines.OTHER_COSTS.amount)} />
                    <Preview label="Steuern (~30 %)" v={vorschaubetrag(lines.TAXES.amount)} />
                    <Preview label="Erg. nach St." v={totals.resultAfterTax} accent />
                  </div>
                </div>
              )}
            </div>
          )}

          {meldung}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => zeigeSchritt(2)}
              disabled={!name.trim() || !year}
              className="btn-primary"
            >
              Weiter
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="card p-6 space-y-4">
          <h2 className="text-sm font-medium text-primary">Schritt 2: Achsen anpassen</h2>
          <p className="text-xs text-muted">
            Jahreswerte pro Position. Steuern sind grob geschätzt — bei Bedarf mit deinem
            Steuerberater präzisieren.
          </p>

          <div>
            <p className="text-xs font-medium text-secondary uppercase mb-1.5">Erträge</p>
            <div className="space-y-2">
              {REVENUE_AXES.map((a) => (
                <AxisRow key={a} axis={a} line={lines[a]} onChange={(p) => setAxis(a, p)} />
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-secondary uppercase mb-1.5">Aufwendungen</p>
            <div className="space-y-2">
              {COST_AXES.map((a) => (
                <AxisRow key={a} axis={a} line={lines[a]} onChange={(p) => setAxis(a, p)} />
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-secondary uppercase mb-1.5">Steuern</p>
            <AxisRow axis="TAXES" line={lines.TAXES} onChange={(p) => setAxis('TAXES', p)} />
            <p className="text-xs text-disabled mt-1">
              Planwert, keine Steuerberechnung: Gewerbesteuer hängt insbesondere vom kommunalen
              Hebesatz ab; Körperschaftsteuer und Solidaritätszuschlag haben eigene
              Bemessungsgrundlagen. Bitte kanzleiseitig prüfen.
            </p>
          </div>

          <div className="border-t border-default pt-3 mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <PlanSummary totals={totals} />
          </div>
          {meldung}
          <div className="flex justify-between">
            <button type="button" onClick={() => zeigeSchritt(1)} className="btn-secondary">
              <ArrowLeft className="h-4 w-4" />
              Zurück
            </button>
            <button type="button" onClick={weiterZumSpeichern} className="btn-primary">
              Weiter
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="card p-6 space-y-4">
          <h2 className="text-sm font-medium text-primary">Schritt 3: Speichern</h2>
          <div>
            <label className="label" htmlFor="bwa-plan-wizard-notes">
              Anmerkungen / Annahmen (optional, Markdown)
            </label>
            <textarea
              id="bwa-plan-wizard-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              maxLength={5000}
              placeholder="z. B. Auftragslage, Preiserhöhungen, geplante Investitionen, Annahmen zu Steuern …"
              className="input text-sm"
            />
          </div>
          <fieldset>
            <legend className="label">Status</legend>
            <div className="space-y-1.5">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="status"
                  value="FINAL"
                  checked={status === 'FINAL'}
                  onChange={() => setStatus('FINAL')}
                  className="mt-1"
                />
                <span>
                  <strong>Final</strong> — Planung ist fertig und festgehalten. Kann später noch
                  angepasst werden, dient aber als Referenz.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="status"
                  value="DRAFT"
                  checked={status === 'DRAFT'}
                  onChange={() => setStatus('DRAFT')}
                  className="mt-1"
                />
                <span>
                  <strong>Entwurf</strong> — noch in Bearbeitung, nur als Zwischenstand gedacht.
                </span>
              </label>
            </div>
          </fieldset>
          <div className="rounded-md bg-amber-50/60 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>
              Die Planrechnung ist ein <strong>eigener Entwurf</strong> und ersetzt keine fachliche
              Beratung. Insbesondere die Steuer­schätzung ist ein grober Pauschalwert —{' '}
              {instanzName} kann das deutlich präziser rechnen.
            </span>
          </div>
          {meldung}
          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => zeigeSchritt(2)}
              disabled={isPending}
              className="btn-secondary"
            >
              <ArrowLeft className="h-4 w-4" />
              Zurück
            </button>
            <button type="button" onClick={submit} disabled={isPending} className="btn-primary">
              <Save className="h-4 w-4" />
              {isPending ? 'Speichert…' : 'Planung anlegen'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AxisRow({
  axis,
  line,
  onChange,
}: {
  axis: PlanAxis;
  line: LineState;
  onChange: (patch: Partial<LineState>) => void;
}) {
  return (
    <div className="grid min-w-0 items-center gap-2 border-b border-default pb-3 last:border-0 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)] @xl:border-0 @xl:pb-0">
      <label className="text-sm text-secondary" htmlFor={`bwa-wizard-axis-${axis}-amount`}>
        {PLAN_AXIS_LABELS[axis]}
      </label>
      <div>
        <Betragsfeld
          id={`bwa-wizard-axis-${axis}-amount`}
          value={line.amount}
          onChange={(amount) => onChange({ amount })}
          placeholder="0"
          einheit="€"
          className="input text-sm font-mono"
        />
      </div>
      <input
        id={`bwa-wizard-axis-${axis}-note`}
        type="text"
        value={line.note}
        onChange={(e) => onChange({ note: e.target.value })}
        maxLength={300}
        placeholder="Annahme / Notiz (optional)"
        aria-label={`Anmerkung zu ${PLAN_AXIS_LABELS[axis]} (optional)`}
        className="input text-xs"
      />
    </div>
  );
}

function Preview({ label, v, accent }: { label: string; v: number; accent?: boolean }) {
  return (
    <div className="bg-surface rounded px-2 py-1 border border-default">
      <p className="text-[10px] text-muted uppercase tracking-wide">{label}</p>
      <p
        className={
          'text-xs font-mono tabular-nums ' +
          (accent && v < 0 ? 'text-red-700' : accent && v > 0 ? 'text-emerald-700' : 'text-primary')
        }
      >
        {fmtEURRound(v)}
      </p>
    </div>
  );
}
