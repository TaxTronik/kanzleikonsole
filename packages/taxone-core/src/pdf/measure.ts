// =============================================================================
// Breite eines Textes, der beim Umbrechen Zeichen für Zeichen wächst.
//
// Die Schrift misst immer den ganzen übergebenen Text. Wer beim Umbrechen nach
// jedem Zeichen die Zeile neu misst, misst jede Zeile so oft, wie sie Zeichen
// hat, und Zeichen ohne Breite (Akzente zum Kombinieren) beliebig oft. Darum
// steht hier die Breite je Zeichen, und die Zeile wächst um sie.
//
// Das gilt genau, weil in der Noto Sans ein Text so breit ist wie seine Zeichen
// zusammen, auch mit Ligaturen („ffi"). Anders ist es nur bei wenigen Zeichen,
// deren Breite vom Nachbarn abhängt: Ziffern an einem Bruchstrich, das Horn an
// O und U, Tonzeichen und griechische Vokale mit gestapelten Akzenten (LINKED).
// Solche Gruppen misst die Schrift am Stück. Ein Test gleicht das mit der
// Schrift ab, wie bei der Zeichenliste (../pdf-charset.ts).
// =============================================================================

import type { PDFFont } from 'pdf-lib';
import { pdfText } from '../pdf-charset';

/** Zwei benachbarte Zeichen, deren gemeinsame Breite nicht die Summe sein muss. */
const LINKED = new RegExp(
  '^(?:' +
    [
      '[0-9\\u2044]{2}', // Ziffern und Bruchstrich
      '[OoUu][\\u0328\\u031b]', // Horn und Ogonek
      '\\u0328\\u02c9', // Ogonek und Makron
      '[\\u01dd\\u025c]\\u02de', // Schwa mit R-Färbung
      '[\\u02e5-\\u02e9]{2}', // Tonzeichen
      '[\\u03b9\\u03c5][\\u0304\\u0306]', // Iota und Ypsilon mit Länge, Hauch, Akzent
      '[\\u0304\\u0306][\\u0313\\u0314]',
      '[\\u0313\\u0314][\\u0300\\u0301]',
    ].join('|') +
    ')$',
);
const DIGITS = /^[0-9]+$/;
const GREEK = /\p{Script=Greek}/u;
/** Zeichen ohne eigene Schriftart; dahinter die, deren Schriftart fontkit noch nicht kennt. */
const NO_SCRIPT =
  /[\p{Script=Common}\p{Script=Inherited}\u1c80-\u1c88\ua7ae\ua7af\ua7b8-\ua7ca\ua7f5\ua7f6\uab66-\uab69]/u;
/** Davor gestellt, gilt eine Gruppe als Teil einer Zeile, die nicht griechisch beginnt. */
const LATIN = 'a ';

/** Stand einer wachsenden Zeile; unveränderlich, damit ein Versuch sich verwerfen lässt. */
export interface Measured {
  /** Breite bis vor die letzte Gruppe, in Tausendsteln der Schriftgröße. */
  readonly settled: number;
  /** Die letzten Zeichen, deren Breite vom nächsten abhängen kann. */
  readonly group: string;
  /** Ob die Zeile griechisch beginnt: Die Schrift stapelt Akzente dann anders. */
  readonly greek: boolean | null;
  /** Zuletzt stand ein Umbruch oder Tabulator; mehrere sind zusammen ein Leerzeichen. */
  readonly gap: boolean;
}

export const NOTHING: Measured = { settled: 0, group: '', greek: null, gap: false };

export class Ruler {
  private readonly single = new Map<string, number>();

  constructor(private readonly font: PDFFont) {}

  /** Der Stand nach weiterem Text, gemessen wie gezeichnet (`pdfText`). */
  extend(line: Measured, text: string): Measured {
    let { settled, group, greek, gap } = line;
    for (const raw of text) {
      const char = pdfText(raw);
      if (char === '') continue;
      const wasGap = gap;
      gap = char === ' ' && raw !== ' ';
      if (gap && wasGap) continue;
      if (greek === null && !NO_SCRIPT.test(char)) greek = GREEK.test(char);
      if (LINKED.test(group.slice(-1) + char)) {
        group += char;
        continue;
      }
      settled += this.groupUnits(group, greek);
      group = char;
    }
    return { settled, group, greek, gap };
  }

  /** Breite in Punkt bei der Schriftgröße `size`. */
  width(line: Measured, size: number): number {
    return (line.settled + this.groupUnits(line.group, line.greek)) * (size / 1000);
  }

  private groupUnits(group: string, greek: boolean | null): number {
    if (group.length < 2 || DIGITS.test(group)) {
      let units = 0;
      for (const char of group) units += this.charUnits(char);
      return units;
    }
    if (greek) return this.units(group);
    return this.units(LATIN + group) - this.charUnits('a') - this.charUnits(' ');
  }

  private charUnits(char: string): number {
    let units = this.single.get(char);
    if (units === undefined) {
      units = this.units(char);
      this.single.set(char, units);
    }
    return units;
  }

  private units(text: string): number {
    return this.font.widthOfTextAtSize(text, 1000);
  }
}
