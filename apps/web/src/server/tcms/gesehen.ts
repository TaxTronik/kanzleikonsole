// =============================================================================
// Gesehener Stand einer Aktion (`bisher`, `mindestBisher` …): Er kommt als
// verstecktes Feld aus der geladenen Seite und wird nie beim Absenden
// nachgelesen – sonst prüfte der Dienst gegen einen Stand, den niemand gesehen
// hat. Fehlt oder verfälscht das Formular ihn, gibt es keinen Dienstaufruf.
// =============================================================================

import type { ActionFailure } from '@/server/actions/action-runner';

export const GESEHEN_FEHLT =
  'Der angezeigte Stand fehlt in der Anfrage. Bitte laden Sie die Seite neu und prüfen Sie die Angaben erneut.';

export function gesehenFehlt(): ActionFailure {
  return { ok: false, error: GESEHEN_FEHLT, errorCode: 'VALIDATION_ERROR' };
}
