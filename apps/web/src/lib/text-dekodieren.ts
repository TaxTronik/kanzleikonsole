/**
 * Text einer hochgeladenen Datei. Exporte aus Kanzleisoftware, Excel und älteren
 * Windows-Programmen sind UTF-8 oder Windows-1252; Bytes, die kein gültiges UTF-8
 * sind, gelten deshalb als Windows-1252. Fest als UTF-8 gelesen würde aus jedem
 * Umlaut ein Ersatzzeichen.
 */
export function dekodiereText(bytes: ArrayBuffer | Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
