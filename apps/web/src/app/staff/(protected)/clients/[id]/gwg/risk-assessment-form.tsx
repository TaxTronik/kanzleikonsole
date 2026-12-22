'use client';

import { useState, useTransition, type ReactNode, type SubmitEvent } from 'react';
import { computeRiskScore, type RiskFactor } from '@/server/gwg/risk-score';
import { pepFactorDenied } from '@/server/gwg/pep-representatives';
import { saveRiskAnswersAction } from './actions';
import { useGwgEditState } from './edit-state-context';
import { useRiskAnswers } from './use-risk-answers';
import { callAction } from '@/lib/call-action';

interface Props {
  checkId: string;
  clientId: string;
  factors: RiskFactor[];
  currentAnswers: Record<string, number>;
  currentScore: number | null;
  currentLevel: 'LOW' | 'MEDIUM' | 'HIGH' | null;
  currentRevision: string;
  /** Vertretungen mit PEP-Angabe; sie fließen nicht in die Bewertung ein. */
  pepRepresentatives?: readonly string[];
  disabled?: boolean;
}

const LEVEL_BADGES = { LOW: 'badge-green', MEDIUM: 'badge-yellow', HIGH: 'badge-red' } as const;

function RiskFactorField({
  id,
  factor,
  value,
  onChange,
  disabled,
  children,
}: {
  id: string;
  factor: RiskFactor;
  value: number | undefined;
  onChange: (value: number) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {factor.label}
      </label>
      <select
        id={id}
        className="input"
        value={value ?? ''}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
      >
        {/* Placeholder erzwingt eine BEWUSSTE Bewertung jedes Faktors — sonst
            wäre ein unbewerteter Faktor nicht von einer bewussten 0 zu
            unterscheiden und die Analyse fälschlich als LOW gespeichert. */}
        <option value="" disabled>
          — bitte bewerten —
        </option>
        {factor.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}

function RiskScoreSummary({ score, level }: { score: number; level: keyof typeof LEVEL_BADGES }) {
  return (
    <div
      className="rounded-md bg-gray-50 p-4 flex items-center justify-between"
      role="status"
      aria-live="polite"
    >
      <div>
        <p className="text-xs text-secondary uppercase tracking-wide">Risikobewertung</p>
        <p className="text-sm text-secondary">
          Score: <strong>{score}</strong>
        </p>
      </div>
      <span className={LEVEL_BADGES[level]}>{level}</span>
    </div>
  );
}

function RiskStateNotices({
  conflict,
  resetNotice,
  onAdopt,
}: {
  conflict: boolean;
  resetNotice: boolean;
  onAdopt: () => void;
}) {
  return (
    <>
      {conflict && (
        <div
          className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          role="alert"
        >
          <p>
            Die gespeicherte Risikobewertung wurde inzwischen geändert. Ihre Auswahl ist noch nicht
            gespeichert und weicht davon ab. Übernehmen Sie den gespeicherten Stand und ändern Sie
            ihn bei Bedarf.
          </p>
          <button type="button" className="btn-secondary" onClick={onAdopt}>
            Gespeicherten Stand übernehmen
          </button>
        </div>
      )}
      {resetNotice && (
        <div
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          role="status"
        >
          Durch die Änderung an Personen bzw. Rechtsträger-Angaben wurde die gespeicherte
          Risikobewertung zurückgesetzt (§ 10 Abs. 2 GwG — die Faktoren hängen von den erfassten
          Personen ab). Ihre Auswahl unten ist noch da: bitte prüfen und erneut speichern, bevor Sie
          zur Freigabe einreichen.
        </div>
      )}
    </>
  );
}

export function RiskAssessmentForm({
  checkId,
  clientId,
  factors,
  currentAnswers,
  currentScore,
  currentLevel,
  currentRevision,
  pepRepresentatives = [],
  disabled,
}: Props) {
  const { markDraft, riskInvalidationGeneration } = useGwgEditState();
  const { answers, revision, conflict, resetNotice, setAnswer, adoptStored, markSaved } =
    useRiskAnswers({ currentAnswers, currentRevision, riskInvalidationGeneration });
  const [error, setError] = useState<string | null>(null);
  const [savedRevision, setSavedRevision] = useState<string | null>(null);
  const [reviewReset, setReviewReset] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Eine Erfolgsmeldung gilt nur für den Stand, den sie bestätigt hat.
  const saved = savedRevision === revision && !conflict;

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSavedRevision(null);
    setReviewReset(false);
    startTransition(async () => {
      const r = await callAction(() =>
        saveRiskAnswersAction({
          checkId,
          clientId,
          answers,
          expectedRevision: revision,
        }),
      );
      if (r.error) setError(r.error);
      else {
        markSaved(answers, r.revision);
        setSavedRevision(r.revision ?? revision);
        if (r.reviewReset) {
          markDraft();
          setReviewReset(true);
        }
      }
    });
  }

  const allAnswered = factors.every((f) => answers[f.key] !== undefined && answers[f.key] !== null);
  // Die Berechnung selbst ist rein und umfasst nur wenige Faktoren. Sie wird
  // sofort im Browser angezeigt; der Server-Button speichert anschließend den
  // Snapshot samt Audit-Nachweis, ohne eine zweite vollständige Seitennachladung.
  const preview = allAnswered ? computeRiskScore(answers) : null;
  const shownScore = preview?.score ?? currentScore;
  const shownLevel = preview?.level ?? currentLevel;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {factors.map((f) => (
        <RiskFactorField
          key={f.key}
          id={`gwg-risk-${checkId}-${f.key}`}
          factor={f}
          value={answers[f.key]}
          onChange={(value) => setAnswer(f.key, value)}
          disabled={disabled}
        >
          {f.key === 'pep' && pepRepresentatives.length > 0 && pepFactorDenied(answers) && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300" role="status">
              Als PEP angegeben: {pepRepresentatives.join(', ')} (Vertretung). Bitte prüfen, ob
              „Keine PEP“ zutrifft.
            </p>
          )}
        </RiskFactorField>
      ))}

      {shownScore !== null && shownLevel !== null && (
        <RiskScoreSummary score={shownScore} level={shownLevel} />
      )}

      <RiskStateNotices conflict={conflict} resetNotice={resetNotice} onAdopt={adoptStored} />
      {error && (
        <div className="alert-error-sm" role="alert">
          {error}
        </div>
      )}
      {saved && (
        <div className="alert-success-sm" role="status">
          Risikobewertung gespeichert.
          {reviewReset ? ' Die laufende Prüfung wurde zur erneuten Freigabe zurückgesetzt.' : ''}
        </div>
      )}

      {!disabled && (
        <div>
          <button
            type="submit"
            className="btn-primary"
            disabled={isPending || conflict || !allAnswered}
            aria-describedby={!allAnswered ? `gwg-risk-${checkId}-incomplete-hint` : undefined}
          >
            {isPending
              ? 'Speichert…'
              : currentScore === null
                ? 'Bewertung speichern'
                : 'Bewertung aktualisieren'}
          </button>
          {!allAnswered && (
            <p id={`gwg-risk-${checkId}-incomplete-hint`} className="text-xs text-muted mt-1">
              Bitte alle Faktoren bewerten, bevor die Bewertung berechnet wird.
            </p>
          )}
        </div>
      )}
    </form>
  );
}
