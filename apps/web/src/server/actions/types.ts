// Neutraler, IO-freier gemeinsamer Typ für Staff- UND Portal-Actions (vorher 81×
// lokal redefiniert). Hier, damit weder staff-action noch portal-action sich
// gegenseitig (und ihre jeweilige Auth.js-Kette) ziehen müssen.

export interface ActionResult {
  ok: boolean;
  error?: string;
  errorCode?: ActionErrorCode;
  fieldErrors?: Record<string, string[]>;
}

export type ActionErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  // Dem gespeicherten Stand fehlen Angaben. Die Seite zeigt ihn vielleicht noch nicht
  // und lädt ihn zu dieser Meldung nach.
  | 'INCOMPLETE'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  // Die Action verlangt eine frische Bestätigung durch erneute Anmeldung
  // (server/auth/step-up-grant.ts; Vertragsregel FIBU-POST-STEPUP-001 von fibu).
  // Die Oberfläche (F6) holt sie ein und wiederholt die Action einmal.
  | 'STEP_UP_REQUIRED';
