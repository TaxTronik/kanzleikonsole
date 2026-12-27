'use client';

import { unstable_rethrow } from 'next/navigation';
import { useMemo } from 'react';
import type { ActionFailure } from './actions';

/**
 * Was die Nutzerin liest, wenn auf eine Action keine Antwort kam. Ob der Server
 * den Auftrag noch erledigt hat, ist dann offen.
 */
export const CONNECTION_LOST =
  'Die Verbindung ist abgebrochen. Bitte laden Sie die Seite neu und sehen Sie nach, ob es geklappt hat.';

type AnyAction = (...args: never[]) => Promise<unknown>;

/**
 * Macht aus einer Action eine, die nie ohne Antwort bleibt: Kommt keine (Netz
 * weg, neue Fassung eingespielt, Fehler 500), lehnt Next den Aufruf ab. Ungefangen
 * nähme das der Nutzerin die ganze Seite samt Eingaben weg. Hier kommt
 * stattdessen ein gewöhnlicher Fehlschlag mit `lost: true` zurück.
 * Weiterleitungen (etwa zur Anmeldung) reicht der Aufruf an Next weiter.
 */
export function guardAction<F extends AnyAction>(action: F): F {
  const guarded = async (...args: Parameters<F>): Promise<unknown> => {
    try {
      return await action(...args);
    } catch (error) {
      unstable_rethrow(error);
      return { ok: false, error: CONNECTION_LOST, lost: true } satisfies ActionFailure;
    }
  };
  return guarded as F;
}

/** Wie `guardAction` für alle Actions einer Ansicht; was fehlt, bleibt weg. */
export function guardActions<A extends object>(actions: A): A {
  return Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      typeof action === 'function' ? guardAction(action as AnyAction) : (action as unknown),
    ]),
  ) as A;
}

/**
 * Die Actions der Host-Anwendung, wie eine Ansicht sie aufruft. Jede Ansicht und
 * jede Maske nimmt ihre Actions nur hierüber; `action-call.test.ts` prüft das am
 * Quelltext.
 */
export function useActions<A extends object | undefined>(actions: A): A {
  return useMemo(() => (actions ? (guardActions(actions) as A) : actions), [actions]);
}

/** Wie `useActions` für eine einzelne Action (etwa `saveCustomer`). */
export function useAction<F extends AnyAction>(action: F): F {
  return useMemo(() => guardAction(action), [action]);
}

/**
 * Lädt die Seite nach einem Aufruf neu, auch nach einer Ablehnung, aber nicht ohne
 * Antwort vom Server (`lost`). Scheitert der Abruf von `router.refresh()`, lädt Next
 * die ganze Seite hart neu: Ohne Verbindung stünde dort die Fehlerseite des Browsers,
 * Meldung, Ergebnis und Eingaben wären weg. Dasselbe gilt bei abgelaufener Anmeldung
 * (`signedOut`): Dann führte das Nachladen zur Anmeldung.
 * `refresh-after-failure.test.ts` prüft am Quelltext, dass keine Ansicht nach einem
 * Fehlschlag ungeprüft nachlädt.
 */
export function refreshAfterAnswer(
  router: { refresh: () => void },
  result: { ok?: boolean; lost?: boolean; signedOut?: boolean },
): void {
  if (!result.lost && !result.signedOut) router.refresh();
}
