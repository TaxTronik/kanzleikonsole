/**
 * Zeilenumbrüche als LF. Die Übertragung (multipart/form-data) macht aus jedem
 * Umbruch zwei Zeichen (CRLF), das Eingabefeld zählt ihn bei `maxLength` als
 * eines: Ein im Feld zulässiger Text käme sonst zu lang an. Ältere Texte sind noch
 * mit CRLF gespeichert; vor einem Vergleich mit einer Eingabe angleichen.
 */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/gu, '\n');
}
