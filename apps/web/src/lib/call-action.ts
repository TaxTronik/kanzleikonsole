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

export function callAction<R>(call: () => Promise<R>): Promise<ActionCallResult<R>>;
export async function callAction(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return await call();
  } catch (error) {
    unstable_rethrow(error);
    console.error(error);
    return {
      ok: false,
      error: unstable_isUnrecognizedActionError(error) ? ACTION_OUTDATED : ACTION_UNCONFIRMED,
    } satisfies ActionCallFailure;
  }
}
