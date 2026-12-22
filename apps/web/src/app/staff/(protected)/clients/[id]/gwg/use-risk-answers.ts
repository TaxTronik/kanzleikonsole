'use client';

import { useState } from 'react';
import { gwgRiskRevision } from '@/server/gwg/revisions';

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

function sameAnswers(left: RiskAnswers, right: RiskAnswers): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/**
 * GWG-RISK-REVIEW-001: Antworten und erwartete Revision des Risikoformulars.
 * Beide gehören zusammen. Ändert jemand anders dieselbe Prüfung, kommt der neue
 * Stand beim Auffrischen der Seite an: Ohne eigene Eingabe wird er übernommen,
 * sonst bleiben Eingabe und alte Revision stehen (`conflict`), damit das
 * Speichern den fremden Stand nicht unbemerkt überschreibt.
 */
export function useRiskAnswers(input: {
  currentAnswers: RiskAnswers;
  currentRevision: string;
  riskInvalidationGeneration: number;
}) {
  const { currentAnswers, currentRevision, riskInvalidationGeneration } = input;
  const [answers, setAnswers] = useState(currentAnswers);
  const [revision, setRevision] = useState(currentRevision);
  // Zuletzt als gespeichert bekannter Stand; Abweichungen davon sind eigene Eingaben.
  const [storedAnswers, setStoredAnswers] = useState(currentAnswers);
  const [conflict, setConflict] = useState(false);
  const [resetNotice, setResetNotice] = useState(false);

  // Revisionen, die dieses Formular selbst erzeugt hat (eigene Saves): ein
  // späterer RSC-Refresh mit derselben Revision darf den State nicht anfassen.
  const [ownRevisions, setOwnRevisions] = useState<readonly string[]>([currentRevision]);
  const addOwnRevision = (own: string) => setOwnRevisions((known) => [...known, own]);

  /** Die gewählten Antworten bleiben stehen und müssen erneut gespeichert werden. */
  function applyReset() {
    addOwnRevision(RESET_RISK_REVISION);
    setRevision(RESET_RISK_REVISION);
    setConflict(false);
    setResetNotice(true);
  }

  /** Übernimmt den gespeicherten Stand samt der dazugehörigen Revision. */
  function adoptStored() {
    setOwnRevisions([currentRevision]);
    setAnswers(currentAnswers);
    setStoredAnswers(currentAnswers);
    setRevision(currentRevision);
    setConflict(false);
    setResetNotice(false);
  }

  // Beide Abgleiche laufen beim Rendern, damit nie ein Zwischenstand aus alten
  // Antworten und neuer Revision erscheint.
  // (1) Sofort-Signal: eine andere Karte (Personen/Rechtsträger) hat die
  // Risikobewertung serverseitig zurückgesetzt. Die erwartete Revision auf den
  // deterministischen Reset-Stand nachziehen, damit der nächste Save nicht am
  // CAS scheitert — die lokal gewählten Antworten bleiben erhalten.
  const [handledInvalidation, setHandledInvalidation] = useState(riskInvalidationGeneration);
  if (riskInvalidationGeneration !== handledInvalidation) {
    setHandledInvalidation(riskInvalidationGeneration);
    applyReset();
  }

  // (2) Prop-Reconciliation nach RSC-Refresh. Ein Reset aus einer anderen
  // Sitzung wirkt wie das Sofort-Signal; er ist keine abweichende Bewertung.
  const [lastServerRevision, setLastServerRevision] = useState(currentRevision);
  if (currentRevision !== lastServerRevision) {
    setLastServerRevision(currentRevision);
    if (!ownRevisions.includes(currentRevision)) {
      if (currentRevision === RESET_RISK_REVISION) applyReset();
      else if (sameAnswers(answers, storedAnswers) || sameAnswers(answers, currentAnswers)) {
        adoptStored();
      } else setConflict(true);
    }
  }

  return {
    answers,
    revision,
    conflict,
    resetNotice,
    adoptStored,
    setAnswer(key: string, value: number) {
      setAnswers((current) => ({ ...current, [key]: value }));
    },
    /** Während des Speicherns geänderte Antworten gelten weiter als ungespeichert. */
    markSaved(savedAnswers: RiskAnswers, savedRevision: string | undefined) {
      if (savedRevision) {
        addOwnRevision(savedRevision);
        setRevision(savedRevision);
      }
      setStoredAnswers(savedAnswers);
      setConflict(false);
      setResetNotice(false);
    },
  };
}
