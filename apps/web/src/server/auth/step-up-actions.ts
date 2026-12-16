'use server';

// =============================================================================
// Server-Actions des Bestätigungsdialogs (Oberfläche: F6)
//
// Fachkatalog: FIBU-AKTEUR-001 (Vertragsregel FIBU-POST-STEPUP-001 von fibu)
//
// Beide laufen über das Staff-Gate (staffAction): ohne gültige Sitzung keine
// Bestätigung. Die eigentliche Prüfung, das Ausstellen und das Audit liegen in
// step-up.ts; Ablehnungen kommen als `{ ok: false, error }` zurück.
// =============================================================================

import { staffAction } from '@/server/actions/staff-action';
import { beginStepUp, confirmStepUp, type StepUpProof } from './step-up';

/** Schritt 1: Bestätigungsweg der Sitzung, beim Sicherheitsschlüssel mit Zeremonie. */
export async function beginStepUpAction(input: { action: string }) {
  return staffAction({
    run: async (g) => ({ challenge: await beginStepUp(g, input?.action) }),
  });
}

/** Schritt 2: Nachweis prüfen; bei Erfolg ist die Aktion fünf Minuten einmal freigegeben. */
export async function confirmStepUpAction(input: { action: string; proof: StepUpProof }) {
  return staffAction({
    run: async (g) => ({ confirmed: await confirmStepUp(g, input?.action, input?.proof) }),
  });
}
