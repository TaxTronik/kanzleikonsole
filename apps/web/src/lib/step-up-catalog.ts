// =============================================================================
// Katalog der kritischen Aktionen mit erneuter Anmeldung (Step-up)
//
// Fachkatalog: FIBU-AKTEUR-001
//
// Dünne Sicht auf den vendorten Vertrag (F5, ADR 0016): Schlüssel, Bezeichnung
// und Regelbezug stehen allein in `STP_AKTIONEN` von @taxtronik/fibu-contract
// (`erneute-anmeldung.ts`, Vertragsregel FIBU-POST-STEPUP-001). Dieses Modul
// gibt sie unter den Namen weiter, die Server (step-up.ts, requireStepUp) und
// Oberfläche (Bestätigungsdialog, F6) nutzen; einen eigenen Katalog führt die
// Konsole nicht mehr. Bewusst ohne Server-Imports: Der Vertragsteil hängt von
// nichts ab und darf auch in Client-Komponenten stehen. Datenbank und Server
// prüfen gegen genau diese Liste (CHECK staff_step_up_grant_action_check:
// Großbuchstaben, Ziffern, Unterstrich).
// =============================================================================

import {
  STP_AKTIONEN,
  istStpAktion,
  type StpAktion,
} from '@taxtronik/fibu-contract/erneute-anmeldung';

/** Aktionsschlüssel des Vertrags, z. B. FIBU_BATCH_POST. */
export type StepUpAction = StpAktion;

export function isStepUpAction(value: unknown): value is StepUpAction {
  return istStpAktion(value);
}

/** Kurze Bezeichnung im Dialog und im Audit. */
export function stepUpActionLabel(action: StepUpAction): string {
  return STP_AKTIONEN[action].bezeichnung;
}

/** Wie die handelnde Person bestätigt; folgt ihrem Anmeldeweg. */
export type StepUpMethod = 'totp' | 'security_key' | 'dev_skip_totp';
