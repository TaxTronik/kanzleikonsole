'use client';

// =============================================================================
// Ausführen einer fibu-Server-Action aus der Oberfläche (ADR 0015, M4)
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
//
// Alle Schreibwege laufen über die M3-Actions in `../actions.ts`. Kritische
// Aktionen (Festschreiben, Storno, Berichtigung, Exporte, DATEV-Nummern)
// melden ohne frische Bestätigung `STEP_UP_REQUIRED`; `withStepUp` öffnet
// dann den StepUpDialog und wiederholt die Action genau einmal. Ein Abbruch
// ist kein Fehler, sondern bleibt als Hinweis stehen. Bricht die Verbindung ab,
// kann die Buchung trotzdem gespeichert sein: `callAction` sagt dann, dass die
// Bestätigung fehlt, statt zu einem zweiten Versuch aufzufordern.
//
// Nach Erfolg lädt `router.refresh()` die Serverdaten der Seite neu. Die
// Rückmeldung liegt deshalb nicht im Zustand der Komponente, sondern im
// Rahmen der Seite (`feedback-scope.tsx`): Sie übersteht das Neuladen auch,
// wenn die Komponente dabei ersetzt oder neu verschlüsselt wird. Wer seine
// Komponente per `key` neu aufbaut, gibt mit `slot` eine feste Kennung an,
// damit die Meldung an ihrem Platz bleibt; ohne Platz zeigt sie der Rahmen.
// =============================================================================

import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { withStepUp } from '@/components/step-up-dialog';
import { callAction } from '@/lib/call-action';
import type { StepUpAction } from '@/lib/step-up-catalog';
import type { ActionResult } from '@/server/actions/types';
import { useFibuFeedbackScope, useFibuFeedbackScopeValue } from './feedback-scope';
import type { FibuFeedback } from './feedback-store';
import { feldname } from './feldnamen';

export type { FibuFeedback } from './feedback-store';

export interface RunOptions<R> {
  /** Schlüssel der erneuten Anmeldung, wenn die Action sie verlangen kann. */
  readonly stepUp?: StepUpAction;
  /** Meldung nach Erfolg; als Rückmeldung mit Ton, wenn der Dienst Hinweise mitgibt. */
  readonly success: string | ((result: R) => string | FibuFeedback);
  /** Fehlertext statt `actionErrorText`, etwa mit den betroffenen Buchungen. */
  readonly failure?: (result: ActionResult) => string;
  readonly onSuccess?: (result: R) => void;
  /** Standard: Serverdaten nach Erfolg neu laden. */
  readonly refresh?: boolean;
}

export interface FibuActionOptions {
  /** Feste Kennung des Platzes, wenn die Komponente per `key` neu aufgebaut wird. */
  readonly slot?: string;
}

/** Sammelmeldung der Eingabeprüfung; hier markiert die Maske keine Felder, der Text nennt sie. */
const MARKIERTE_ANGABEN = 'Bitte prüfen Sie die markierten Angaben.';

/** Fehlertext einer Action; Feldfehler mit der Beschriftung der Maske (`feldnamen.ts`). */
export function actionErrorText(result: ActionResult): string {
  const base = result.error ?? 'Die Aktion ist fehlgeschlagen.';
  const fields = Object.entries(result.fieldErrors ?? {}).flatMap(([field, messages]) => {
    const name = feldname(field);
    return (messages ?? []).map((message) => ({
      message,
      line: name === null ? message : `${name}: ${message}`,
    }));
  });
  const lines = [...new Set(fields.map(({ line }) => line))];
  if (lines.length === 0) return base;
  if (fields.every(({ message }) => message === base)) return lines.join('\n');
  return [base === MARKIERTE_ANGABEN ? 'Bitte prüfen Sie diese Angaben:' : base, ...lines].join(
    '\n',
  );
}

function failureFeedback(
  result: ActionResult,
  failureText: (result: ActionResult) => string = actionErrorText,
): FibuFeedback {
  const cancelled = 'cancelled' in result && result.cancelled === true;
  return {
    tone: cancelled ? 'info' : 'error',
    text: cancelled
      ? 'Die erneute Anmeldung wurde abgebrochen; nichts geändert.'
      : failureText(result),
  };
}

export function useFibuAction(options: FibuActionOptions = {}) {
  const autoSlot = useId();
  const slot = options.slot ?? autoSlot;
  // Ohne umgebenden Rahmen (nur außerhalb von `FibuFrame`) ein eigener.
  const fallback = useFibuFeedbackScopeValue();
  const scope = useFibuFeedbackScope() ?? fallback;
  const { store, refreshAfterSuccess } = scope;
  const [busy, setBusy] = useState(false);

  useEffect(() => store.mount(slot), [store, slot]);

  const feedback = useSyncExternalStore(
    store.subscribe,
    () => store.feedback(slot),
    () => store.feedback(slot),
  );
  const carried = useSyncExternalStore(
    store.subscribe,
    () => store.isCarried(slot),
    () => store.isCarried(slot),
  );

  const run = useCallback(
    async <R extends ActionResult>(
      execute: () => Promise<R>,
      runOptions: RunOptions<R>,
    ): Promise<R | null> => {
      setBusy(true);
      store.begin(slot);
      try {
        const result = runOptions.stepUp
          ? await withStepUp(runOptions.stepUp, () => callAction(execute))
          : await callAction(execute);
        if (!result.ok) {
          store.show(slot, failureFeedback(result, runOptions.failure));
          return null;
        }
        const success = result as R;
        const meldung =
          typeof runOptions.success === 'function'
            ? runOptions.success(success)
            : runOptions.success;
        store.show(
          slot,
          typeof meldung === 'string' ? { tone: 'success', text: meldung } : meldung,
        );
        runOptions.onSuccess?.(success);
        if (runOptions.refresh !== false) refreshAfterSuccess(slot);
        return success;
      } finally {
        setBusy(false);
      }
    },
    [refreshAfterSuccess, slot, store],
  );

  return { run, busy: busy || (carried && scope.refreshing), feedback };
}
