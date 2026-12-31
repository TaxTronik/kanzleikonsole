// =============================================================================
// Prüfschritte der Akteursbestätigung, gleich für fibu und Tax-CMS. Was bestätigt wird,
// entscheidet server/<dienst>/akteur.ts.
// =============================================================================

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function istUuid(wert: unknown): wert is string {
  return typeof wert === 'string' && UUID.test(wert);
}

/** Auch ohne lesbares Ende gilt eine Sitzung als abgelaufen. */
export function sitzungAbgelaufen(expires: unknown, jetzt: Date): boolean {
  const ende = typeof expires === 'string' ? Date.parse(expires) : Number.NaN;
  return !Number.isFinite(ende) || ende <= jetzt.getTime();
}

/** Für den Vergleich der Rollen und Rechte einer Sitzung mit dem aktuellen Stand. */
export function gleicheMenge(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((wert) => y.has(wert));
}

/**
 * Kürzt auf höchstens `max` UTF-16-Codeeinheiten (wie `max` in den Verträgen), ohne ein
 * Ersatzpaar zu trennen.
 */
export function kuerzen(text: string, max: number): string {
  if (text.length <= max) return text;
  let ergebnis = '';
  for (const zeichen of text) {
    if (ergebnis.length + zeichen.length > max) break;
    ergebnis += zeichen;
  }
  return ergebnis;
}
