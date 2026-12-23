// =============================================================================
// Aufruf einer Server-Action aus dem Browser, dessen Scheitern beim Aufrufer
// ankommt.
//
// Bricht die Verbindung ab, antwortet der Proxy mit 502 oder wirft die Action
// auf dem Server, lehnt Next das Promise ab. In einer Transition reicht React
// diesen Fehler an die nächste Fehlergrenze weiter: Der Seiteninhalt samt
// Eingaben wird durch „Seite konnte nicht geladen werden“ ersetzt. `callAction`
// macht daraus ein gewöhnliches Fehlerergebnis, das neben den Eingaben steht.
//
// Die Steuersignale von Next (redirect, notFound, …) laufen weiter.
//
// Wer die Seite auch nach einer Ablehnung nachlädt, nimmt `refreshAfterAnswer`:
// Scheitert der Abruf von `router.refresh()`, lädt Next die ganze Seite neu. Ohne
// Verbindung oder nach einem Update wären damit Meldung und Eingaben weg.
// =============================================================================

import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';

export interface ActionCallFailure {
  ok: false;
  error: string;
}

/** Unverändert `R`, wenn dessen Vertrag den Fehlerfall bereits kennt. */
export type ActionCallResult<R> = ActionCallFailure extends R ? R : R | ActionCallFailure;

/**
 * Der Ausgang ist offen: Auch bei abgebrochener Antwort kann die Action
 * gelaufen sein. Die Meldung behauptet deshalb kein Scheitern.
 */
export const ACTION_UNCONFIRMED =
  'Keine Bestätigung vom Server. Bitte Verbindung prüfen und vor einem neuen Versuch nachsehen, ' +
  'ob die Änderung bereits übernommen wurde.';

/** Nach einem Update kennt der Server die Action der noch offenen Seite nicht mehr. */
export const ACTION_OUTDATED =
  'Die Anwendung wurde inzwischen aktualisiert. Bitte Eingaben sichern und die Seite neu laden.';

/** Fehlerergebnisse, die hier entstanden sind und nicht vom Server kommen. */
const unanswered = new WeakSet<object>();

/** Stammt dieses Ergebnis vom Server? Nur dann lässt sich die Seite sicher nachladen. */
export function serverAnswered(result: object): boolean {
  return !unanswered.has(result);
}

/** Lädt die Seite nach einem Aufruf neu, auch nach einer Ablehnung, aber nicht ohne Antwort. */
export function refreshAfterAnswer(router: { refresh: () => void }, result: object): void {
  if (serverAnswered(result)) router.refresh();
}

export function callAction<R>(call: () => Promise<R>): Promise<ActionCallResult<R>>;
export async function callAction(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return await call();
  } catch (error) {
    unstable_rethrow(error);
    console.error(error);
    const failure: ActionCallFailure = {
      ok: false,
      error: unstable_isUnrecognizedActionError(error) ? ACTION_OUTDATED : ACTION_UNCONFIRMED,
    };
    unanswered.add(failure);
    return failure;
  }
}
