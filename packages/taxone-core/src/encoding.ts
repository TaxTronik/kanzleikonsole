// =============================================================================
// Text aus fremden Dateien: Kodierung erkennen, unzulässige Zeichen ersetzen.
//
// Für den Kontoauszug (./bank.ts, TX1-BNK-001) und die E-Rechnung
// (./einvoice/read.ts, TX1-EIN-001). Was sich nicht lesen lässt, wird das
// Ersatzzeichen, nie ein geratener Buchstabe.
// =============================================================================

/** Steht für ein Zeichen, das verloren ist (U+FFFD). */
export const LOST_CHARACTER = String.fromCodePoint(0xfffd);

/**
 * UTF-16 an der Kennung am Anfang (BOM) oder ohne sie daran, dass bei den ersten
 * beiden Zeichen jedes zweite Byte null ist: Eine XML-Datei beginnt mit „<", eine
 * Umsatzliste mit einer Überschrift, also mit einfachen Buchstaben.
 */
export function utf16Of(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const [a, b, c, d] = bytes;
  if ((a === 0xff && b === 0xfe) || (a && b === 0 && c && d === 0)) return 'utf-16le';
  if ((a === 0xfe && b === 0xff) || (a === 0 && b && c === 0 && d)) return 'utf-16be';
  return null;
}

/**
 * Die Kodierung aus der XML-Deklaration, soweit es sie gibt; `null` ohne Angabe
 * oder bei einer unbekannten. Steht am Anfang die Kennung von UTF-8 (BOM), gilt die.
 * UTF-16 zählt nur, wenn die Bytes es zeigen (`utf16Of`).
 */
export function declaredEncoding(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const name = /<\?xml[^>]*\sencoding\s*=\s*["']([A-Za-z][\w.:-]*)["']/i.exec(head)?.[1];
  if (!name) return null;
  try {
    const { encoding } = new TextDecoder(name);
    return encoding.startsWith('utf-16') ? null : encoding;
  } catch {
    return null;
  }
}

/**
 * Ohne Zeichen, die kein Speicher annimmt und XML nicht erlaubt, etwa aus `&#0;`:
 * Ein Steuerzeichen wird ein Leerzeichen, ein halbes Zeichenpaar das Ersatzzeichen.
 * Umbrüche und Tabulatoren bleiben.
 */
export function plainText(text: string): string {
  return text
    .replace(/\p{Cc}/gu, (char) => (char < ' ' && !'\t\n\r'.includes(char) ? ' ' : char))
    .replace(/\p{Cs}/gu, LOST_CHARACTER);
}
