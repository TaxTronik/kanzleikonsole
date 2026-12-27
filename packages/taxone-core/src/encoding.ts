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
 * Die Kodierung eines Textes, der kein UTF-8 ist und keine nennt: Windows-1252
 * oder ISO-8859-15. Beide unterscheiden sich nur an wenigen Stellen, und nur zwei
 * davon sagen etwas:
 *   - 0x80 bis 0x9F sind in ISO-8859-15 Steuerzeichen, in Windows-1252 etwa „€",
 *     Gedankenstrich und Anführungszeichen. Kommt eines vor, ist es Windows-1252.
 *   - 0xA4 ist sonst das „€" aus ISO-8859-15. In Windows-1252 wäre es „¤", das
 *     Zeichen für irgendeine Währung; mit ihm schreibt keine Bank einen Betrag.
 * Ohne beides bleibt es bei Windows-1252. Ob 0xB4 dann ein „´" oder ein „Ž" ist,
 * gibt der Text nicht her.
 */
export function singleByteEncoding(bytes: Uint8Array): 'windows-1252' | 'iso-8859-15' {
  const windows = bytes.some((byte) => byte >= 0x80 && byte <= 0x9f);
  return !windows && bytes.includes(0xa4) ? 'iso-8859-15' : 'windows-1252';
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
