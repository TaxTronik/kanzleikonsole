// Textzellen für CSV-Dateien, die ein Tabellenprogramm öffnet: Konten
// (./ledger.ts) und Monatspaket (./package-service.ts). Eine Regel für beide.

/**
 * Text, den ein Tabellenprogramm als Formel ausführen könnte: Er beginnt mit
 * Tabulator oder Wagenrücklauf oder, auch nach Leerraum, mit =, +, - oder @.
 */
const FORMULA = /^[\t\r]|^\s*[=+\-@]/u;

/** Textzelle in Anführungszeichen; vor eine Formel kommt ein Hochkomma, dann bleibt sie Text. */
export function csvText(value: string): string {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
