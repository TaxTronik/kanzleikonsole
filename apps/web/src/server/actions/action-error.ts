import type { ActionErrorCode } from './types';

/**
 * Error whose message may safely be returned by a server action. Der optionale
 * `errorCode` geht unverändert ins Ergebnis (z. B. STEP_UP_REQUIRED, damit die
 * Oberfläche die Bestätigung anfordern und die Action wiederholen kann).
 */
export class ActionError extends Error {
  readonly errorCode?: ActionErrorCode;

  constructor(message: string, errorCode?: ActionErrorCode) {
    super(message);
    this.name = 'ActionError';
    if (errorCode) this.errorCode = errorCode;
  }
}

/** Keine (gültige) Sitzung — die Meldung ist UI-tauglich. */
export class UnauthorizedError extends Error {
  constructor(message = 'Nicht eingeloggt.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

/** Fehlende Berechtigung — die Meldung ist UI-tauglich. */
export class ForbiddenError extends Error {
  constructor(message = 'Nur ADMIN/PARTNER.') {
    super(message);
    this.name = 'ForbiddenError';
  }
}
