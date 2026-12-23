// =============================================================================
// GwG-Prüfung: Mandantenart der gezeigten Seite.
//
// Mit der Mandantenart wechselt, welche Personen, Rollen und Nachweise zur Prüfung
// gehören und wofür Risikobewertung und Einreichung gelten. Jedes Formular der GwG-Seite
// sendet die Mandantenart mit, mit der die Seite geladen ist; nach einem Wechsel weist der
// Server jede Änderung ab, und die Seite lädt den neuen Stand (Fachkatalog:
// GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RISK-REVIEW-001).
// =============================================================================

import { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';

export const ShownClientKindSchema = z.enum(['NATPERS', 'JURPERS', 'PERSGES']);
export type GwgClientKind = z.infer<typeof ShownClientKindSchema>;

export interface ShownClientKind {
  /** Ohne Angabe geht die Änderung nicht von einer geladenen Seite aus; nichts zu vergleichen. */
  shownClientKind?: GwgClientKind;
}

/** Die Seite zeigt den Mandanten noch mit der früheren Mandantenart. */
export function clientKindChanged(): ActionError {
  return new ActionError(
    'Die Mandantenart wurde zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
    'CONFLICT',
  );
}

export function assertShownClientKind(
  shown: GwgClientKind | undefined,
  current: GwgClientKind,
): void {
  if (shown !== undefined && shown !== current) throw clientKindChanged();
}
