import type { Finding } from './types';

/** Fachlicher Fehler mit einer Meldung, die der Nutzerin gezeigt werden darf. */
export class TaxoneError extends Error {
  constructor(
    message: string,
    readonly findings: readonly Finding[] = [],
  ) {
    super(message);
    this.name = 'TaxoneError';
  }
}
