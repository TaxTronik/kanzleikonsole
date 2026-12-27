// =============================================================================
// Welche Zeichen die PDF darstellen kann.
//
// Die PDF-Ausgaben zeichnen mit der eingebetteten Noto Sans (pdf/canvas.ts).
// Ihr Zeichensatz steht hier als Liste von Bereichen, ohne Schriftdatei. So
// erkennen auch Prüfung und Oberfläche ein Zeichen, das sich nicht drucken
// lässt, bevor eine Nummer vergeben ist. Ein Test gleicht die Liste mit der
// Schrift ab.
//
// Steuerzeichen, wie sie beim Kopieren aus Word entstehen, sind kein Fehler:
// Umbrüche und Vorschübe werden zu einem Leerzeichen, die übrigen unsichtbaren
// Steuerzeichen fallen weg. Zerlegt geschriebene Buchstaben (ein „u" und zwei
// Punkte als eigenes Zeichen, etwa aus Dateinamen eines Mac) werden zu einem
// zusammengesetzt (NFC): So kennt sie die Schrift, und der Akzent sitzt richtig.
// Sichtbare Zeichen ohne Glyphe (etwa Emojis) werden nie still entfernt, sie
// werden gemeldet.
// =============================================================================

/** Codepunkte der Noto Sans; Regular und Bold haben denselben Zeichensatz. */
const NOTO_SANS: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x0000],
  [0x000d, 0x000d],
  [0x0020, 0x007e],
  [0x00a0, 0x0377],
  [0x037a, 0x037f],
  [0x0384, 0x038a],
  [0x038c, 0x038c],
  [0x038e, 0x03a1],
  [0x03a3, 0x03e1],
  [0x03f0, 0x052f],
  [0x1ab0, 0x1ac0],
  [0x1c80, 0x1c88],
  [0x1d00, 0x1df9],
  [0x1dfb, 0x1f15],
  [0x1f18, 0x1f1d],
  [0x1f20, 0x1f45],
  [0x1f48, 0x1f4d],
  [0x1f50, 0x1f57],
  [0x1f59, 0x1f59],
  [0x1f5b, 0x1f5b],
  [0x1f5d, 0x1f5d],
  [0x1f5f, 0x1f7d],
  [0x1f80, 0x1fb4],
  [0x1fb6, 0x1fc4],
  [0x1fc6, 0x1fd3],
  [0x1fd6, 0x1fdb],
  [0x1fdd, 0x1fef],
  [0x1ff2, 0x1ff4],
  [0x1ff6, 0x1ffe],
  [0x2000, 0x2064],
  [0x2066, 0x2071],
  [0x2074, 0x208e],
  [0x2090, 0x209c],
  [0x20a0, 0x20bf],
  [0x20f0, 0x20f0],
  [0x2100, 0x215f],
  [0x2184, 0x2184],
  [0x2189, 0x2189],
  [0x25cc, 0x25cc],
  [0x2c60, 0x2c7f],
  [0x2de0, 0x2e52],
  [0xa640, 0xa69f],
  [0xa700, 0xa7bf],
  [0xa7c2, 0xa7ca],
  [0xa7f5, 0xa7ff],
  [0xa92e, 0xa92e],
  [0xab30, 0xab6b],
  [0xfb00, 0xfb06],
  [0xfe00, 0xfe00],
  [0xfe20, 0xfe2f],
  [0xfeff, 0xfeff],
  [0xfffc, 0xfffd],
  [0xffff, 0xffff],
];

/** Zeichenklasse für eine Liste von Codepunkten und Bereichen, ohne Sonderzeichen im Quelltext. */
function charClass(entries: ReadonlyArray<number | readonly [number, number]>): string {
  const char = (codePoint: number) => `\\u${codePoint.toString(16).padStart(4, '0')}`;
  return `[${entries.map((entry) => (typeof entry === 'number' ? char(entry) : `${char(entry[0])}-${char(entry[1])}`)).join('')}]`;
}

/** Unsichtbare Steuerzeichen ohne Inhalt: C0 und C1 außer Umbrüchen, DEL, U+FFFE und U+FFFF. */
const CONTROL = new RegExp(
  charClass([
    [0x00, 0x08],
    [0x0e, 0x1f],
    [0x7f, 0x84],
    [0x86, 0x9f],
    [0xfffe, 0xffff],
  ]),
  'g',
);
/** Tabulator, Umbrüche und Vorschübe, auch die aus Word (\v) und die aus Unicode. */
const SPACE_LIKE = new RegExp(
  `${charClass([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029])}+`,
  'g',
);

/** Ob die Schrift der PDF eine Glyphe für den Codepunkt hat. */
export function inPdfFont(codePoint: number): boolean {
  let low = 0;
  let high = NOTO_SANS.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [from, to] = NOTO_SANS[middle]!;
    if (codePoint < from) high = middle - 1;
    else if (codePoint > to) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * Text in einer Zeile, wie ihn die PDF zeichnet: ohne Steuerzeichen, Umbrüche als
 * Leerzeichen, zerlegte Buchstaben zusammengesetzt.
 */
export function pdfText(text: string): string {
  return text.replace(CONTROL, '').replace(SPACE_LIKE, ' ').normalize('NFC');
}

/** Zeichen eines Textes, die die PDF nicht darstellen kann, jedes einmal. Leer, wenn alles passt. */
export function unprintable(text: string): string[] {
  return [...new Set([...pdfText(text)].filter((char) => !inPdfFont(char.codePointAt(0)!)))];
}

/** Ein Zeichen für eine Meldung: sichtbar, wie es ist, unsichtbar als „U+FE0F". */
export function charLabel(char: string): string {
  if (!/^[\p{C}\p{Z}\p{M}]$/u.test(char)) return char;
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Meldung zu Zeichen, die sich nicht drucken lassen, mit der Stelle, an der das erste steht. */
export function unprintableMessage(chars: readonly string[], text: string): string {
  // Wie `unprintable`: Gemeldet ist das zusammengesetzte Zeichen.
  const all = [...text.normalize('NFC')];
  const at = Math.max(0, all.indexOf(chars[0] ?? ''));
  const start = Math.max(0, at - 25);
  const end = Math.min(all.length, at + 26);
  const excerpt = `${start > 0 ? '…' : ''}${all.slice(start, end).join('')}${end < all.length ? '…' : ''}`;
  return (
    `Diese Zeichen lassen sich im PDF nicht darstellen: ${chars.slice(0, 8).map(charLabel).join(' ')} ` +
    `(in „${excerpt.trim()}"). Bitte ersetzen Sie sie im Text (zum Beispiel Emojis).`
  );
}
