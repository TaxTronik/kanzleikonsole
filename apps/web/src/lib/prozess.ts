// Kanzlei und Portal laufen als zwei Prozesse aus demselben Build. Welcher das ist, sagt
// TAXTRONIK_PROZESS. Ohne Abhängigkeiten, damit proxy.ts das Modul laden kann.

export type Prozess = 'kanzlei' | 'portal';

/** `alle` bedient beide Oberflächen in einem Prozess: nur Entwicklung und Tests. */
export type Prozessrolle = Prozess | 'alle';

export class FremderProzessError extends Error {
  constructor(prozess: Prozess) {
    super(`Diese Funktion gehört zum Prozess „${prozess}“ und läuft hier nicht.`);
    this.name = 'FremderProzessError';
  }
}

/** Antwort der Gates, wenn eine Aktion der anderen Oberfläche hier ankommt. */
export const NICHT_IN_DIESEM_PROZESS = 'Diese Funktion steht hier nicht zur Verfügung.';

/**
 * Rolle dieses Prozesses. Wirft bei einem unbekannten Wert und in Produktion auch ohne
 * Angabe oder mit `alle`: Ein Prozess ohne Rolle soll nichts bedienen, nicht alles.
 */
export function prozessrolle(): Prozessrolle {
  const wert = process.env['TAXTRONIK_PROZESS'] || 'alle';
  if (wert === 'kanzlei' || wert === 'portal') return wert;
  if (wert === 'alle' && process.env.NODE_ENV !== 'production') return wert;
  throw new Error(
    process.env.NODE_ENV === 'production'
      ? 'TAXTRONIK_PROZESS muss in Produktion kanzlei oder portal sein.'
      : 'TAXTRONIK_PROZESS muss kanzlei, portal oder alle sein.',
  );
}

export function bedient(prozess: Prozess): boolean {
  const rolle = prozessrolle();
  return rolle === 'alle' || rolle === prozess;
}

/**
 * Für Einstiege ohne Sitzungsprüfung (Anmeldung, Token-Wege): bricht im anderen Prozess ab.
 * Erste Anweisung jeder solchen Server-Action (server-action-authz.test.ts).
 */
export function requireProzess(prozess: Prozess): void {
  if (!bedient(prozess)) throw new FremderProzessError(prozess);
}
