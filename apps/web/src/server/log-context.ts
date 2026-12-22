// =============================================================================
// Request-Kontext für den Logger (Review-Befund F-06).
//
// Jede Logzeile, die während eines Requests entsteht, trägt dessen Request-ID
// (logger.ts, pino-`mixin`). Die ID kommt aus dem Request-Store, den Next.js
// für jeden App-Router-Request (Server Components, Server Actions, Route
// Handler, `after()`) in einem AsyncLocalStorage hält; sie überlebt damit jedes
// `await`, Timer und nicht abgewartete Hintergrund-Promises des Requests.
//
// Der vom Proxy gesetzte Header wird synchron gelesen: pino-Mixins sind
// synchron, `headers()` ist asynchron und würde statisches Rendern zu
// dynamischem machen. Der Store ist ein Next-Internum (`.external`-Modul, von
// Next ausdrücklich zwischen Router, Renderer und Nutzercode geteilt); die Typen
// prüfen die Form beim Typecheck, log-context.test.ts den Vertrag zur Laufzeit.
// Statische Prerender-Stores und `use cache` haben keinen Request und damit
// keine ID.
// =============================================================================

import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { REQUEST_ID_HEADER, isWellFormedRequestId } from './log-request-id';

/** Request-ID des laufenden Requests oder `null` außerhalb eines Requests. */
export function currentRequestId(): string | null {
  const store = workUnitAsyncStorage.getStore();
  if (store?.type !== 'request') return null;
  const requestId = store.headers.get(REQUEST_ID_HEADER);
  // Der Proxy setzt nur wohlgeformte IDs; Requests am Proxy vorbei (Matcher-
  // Ausnahmen) tragen sonst ungeprüfte Client-Werte.
  return isWellFormedRequestId(requestId) ? requestId : null;
}
