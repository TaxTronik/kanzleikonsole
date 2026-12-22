// =============================================================================
// Texte aus fremden Quellen (Mails, Antworten von n8n) vor dem Speichern.
//
// PostgreSQL speichert kein NUL-Zeichen und in JSON keine einzelne Hälfte eines
// Surrogatpaars, wie sie beim Kürzen mitten in einem Emoji übrig bleibt; andere
// Steuerzeichen sind in Anzeige und Protokoll nur Störungen. Ohne
// Abhängigkeiten, damit auch Routen der Anwendung dieselbe Bereinigung nutzen.
// =============================================================================

/** Kürzt, ohne ein Zeichen außerhalb der BMP zu zerteilen. */
export function truncate(value: string, max: number): { text: string; truncated: boolean } {
  if (value.length <= max) return { text: value, truncated: false };
  const cut = value.slice(0, max);
  return { text: /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut, truncated: true };
}

/** Einzeiliges Feld ohne Steuerzeichen; Umbrüche und Tabulatoren werden Leerzeichen. */
export function cleanLine(value: string, max: number): string {
  const cleaned = value.replace(/[\t\r\n]+/g, ' ').replace(/[\p{Cc}\p{Cs}]/gu, '');
  return truncate(cleaned, max).text;
}

/** Mehrzeiliger Text; nur Tabulator und Zeilenumbrüche bleiben als Steuerzeichen. */
export function cleanText(value: string): string {
  return value.replace(/(?![\t\r\n])[\p{Cc}\p{Cs}]/gu, '');
}
