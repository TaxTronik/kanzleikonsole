'use client';

import { useState } from 'react';
import { gwgRiskRevision } from '@/server/gwg/revisions';
import { pageMissesSave } from './own-identity-sets';
import {
  adoptPage,
  openDraft,
  type PageVersion,
  type RecordDraft,
  type RecordRules,
} from './record-draft';
import { usePageState, usePageVersion } from './use-page-state';

/**
 * Deterministische CAS-Revision des serverseitig zurückgesetzten Risikoblocks
 * (claimCheckMutation mit invalidateRisk nullt Answers/Score/Level). Muss
 * exakt der Server-Berechnung entsprechen — deshalb dieselbe reine Funktion.
 */
const RESET_RISK_REVISION = gwgRiskRevision({
  riskAnswers: null,
  riskScore: null,
  riskLevel: null,
});

type RiskAnswers = Record<string, number>;

/**
 * GWG-RISK-REVIEW-001: Ändert jemand anders dieselbe Prüfung, wird der neue Stand ohne eigene
 * Eingabe übernommen; sonst ist das Speichern gesperrt, bis er ausdrücklich übernommen ist.
 */
const RISK_RULES: RecordRules<RiskAnswers> = { onForeignChange: 'hold' };

/**
 * Eine zurückgesetzte Bewertung ist keine abweichende: Die gezeigten Antworten bleiben stehen
 * und müssen erneut gespeichert werden. Ohne gespeicherte Bewertung, auch keine fremde, gab es
 * nichts zurückzusetzen.
 */
function resetRisk(draft: RecordDraft<RiskAnswers>): RecordDraft<RiskAnswers> {
  if (draft.revision === RESET_RISK_REVISION && draft.conflict?.kind !== 'held') return draft;
  return { ...draft, revision: RESET_RISK_REVISION, conflict: { kind: 'reset' } };
}

function adoptRisk(draft: RecordDraft<RiskAnswers>, page: PageVersion<RiskAnswers>) {
  const reset = page.revision === RESET_RISK_REVISION && !pageMissesSave(page, draft.savedAt);
  return reset ? resetRisk(draft) : adoptPage(draft, page, RISK_RULES);
}

/** Antworten des Risikoformulars; `invalidations` zählt eigene Änderungen, die sie zurücksetzen. */
export function useRiskAnswers(answers: RiskAnswers, revision: string, invalidations: number) {
  const [draft, setDraft] = usePageState(usePageVersion(answers, revision), openDraft, adoptRisk);
  // Sofort und nicht erst mit dem neuen Stand der Seite, damit das nächste Speichern nicht an
  // der Revision scheitert.
  const [handled, setHandled] = useState(invalidations);
  if (invalidations !== handled) {
    setHandled(invalidations);
    setDraft(resetRisk);
  }
  return [draft, setDraft] as const;
}
