// =============================================================================
// Zeichenfläche für die PDF-Ausgaben: Seitenmaße, Farben und Texthilfen.
//
// Schrift: eingebettete Noto Sans. Zeichen, die die Schrift nicht enthält,
// werden nicht still ersetzt; die Erzeugung bricht mit einer verständlichen
// Meldung ab, bevor eine Nummer vergeben ist. Unsichtbare Steuerzeichen sind
// davon ausgenommen (../pdf-charset.ts).
// =============================================================================

import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { TaxoneError } from '../errors';
import { pdfText, unprintableMessage } from '../pdf-charset';
import type { Seller } from '../types';
import { NOTHING, Ruler, type Measured } from './measure';

export interface PdfFonts {
  regular: Uint8Array;
  bold: Uint8Array;
}

export const PAGE = { width: 595.28, height: 841.89 };
export const LEFT = 62;
export const RIGHT = PAGE.width - 50;
export const TOP = PAGE.height - 52;
export const BOTTOM = 92;

export const INK = rgb(0.11, 0.098, 0.09);
export const MUTED = rgb(0.42, 0.4, 0.38);
export const RULE = rgb(0.86, 0.85, 0.82);
export const SOFT = rgb(0.965, 0.96, 0.95);
export const ACCENT = rgb(0.145, 0.388, 0.922);

export interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

export interface TextOptions {
  size?: number;
  bold?: boolean;
  color?: ReturnType<typeof rgb>;
}

export class Canvas {
  page: PDFPage;
  y = TOP;
  private readonly glyphs: Set<number>;
  private readonly rulers = new Map<PDFFont, Ruler>();

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: Fonts,
  ) {
    this.page = doc.addPage([PAGE.width, PAGE.height]);
    this.glyphs = new Set(fonts.regular.getCharacterSet());
  }

  private font(options: TextOptions): PDFFont {
    return options.bold ? this.fonts.bold : this.fonts.regular;
  }

  private ruler(options: TextOptions): Ruler {
    const font = this.font(options);
    let ruler = this.rulers.get(font);
    if (!ruler) {
      ruler = new Ruler(font);
      this.rulers.set(font, ruler);
    }
    return ruler;
  }

  private clean(text: string): string {
    const single = pdfText(text);
    const missing = [
      ...new Set([...single].filter((char) => !this.glyphs.has(char.codePointAt(0)!))),
    ];
    if (missing.length > 0) throw new TaxoneError(unprintableMessage(missing, single));
    return single;
  }

  width(text: string, options: TextOptions = {}): number {
    return this.font(options).widthOfTextAtSize(this.clean(text), options.size ?? 9.5);
  }

  text(text: string, x: number, y: number, options: TextOptions = {}): void {
    this.page.drawText(this.clean(text), {
      x,
      y,
      size: options.size ?? 9.5,
      font: this.font(options),
      color: options.color ?? INK,
    });
  }

  textRight(text: string, right: number, y: number, options: TextOptions = {}): void {
    this.text(text, right - this.width(text, options), y, options);
  }

  /**
   * Umbruch an Wortgrenzen; überlange Wörter werden zeichenweise geteilt. Die
   * Zeile wächst dabei um die Breite des Neuen, statt jedes Mal ganz gemessen zu
   * werden (./measure.ts): Der Aufwand wächst mit der Länge des Textes, nicht mit
   * ihrem Quadrat (FP-A8-05).
   */
  wrap(text: string, maxWidth: number, options: TextOptions = {}): string[] {
    // Ein Zeichen ohne Glyphe wird mit dem ganzen Text gemeldet, nicht mit einem Wort daraus.
    this.clean(text);
    // Zusammengesetzt wie gezeichnet (`pdfText`), bevor es Zeichen für Zeichen weitergeht.
    const composed = text.normalize('NFC');
    const ruler = this.ruler(options);
    const fits = (line: Measured) => ruler.width(line, options.size ?? 9.5) <= maxWidth;
    const lines: string[] = [];
    for (const paragraph of composed.split(/\r?\n/)) {
      let line = '';
      let measured = NOTHING;
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const added = line ? ` ${word}` : word;
        const candidate = ruler.extend(measured, added);
        if (fits(candidate)) {
          line += added;
          measured = candidate;
          continue;
        }
        if (line) lines.push(line);
        line = '';
        measured = NOTHING;
        for (const char of word) {
          let next = ruler.extend(measured, char);
          if (!fits(next)) {
            lines.push(line);
            line = '';
            next = ruler.extend(NOTHING, char);
          }
          line += char;
          measured = next;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  /**
   * Text für eine Breite: erst kleiner bis `minSize`, dann umbrochen. Liefert
   * die Zeilen und die Schrift, in der sie zu zeichnen sind.
   */
  fit(
    text: string,
    maxWidth: number,
    options: TextOptions,
    minSize: number,
  ): { lines: string[]; options: TextOptions } {
    const width = this.width(text, options);
    if (width <= maxWidth) return { lines: [text], options };
    // Die Breite wächst mit der Schriftgröße; abgerundet auf ein Zehntel Punkt.
    const size = Math.floor(((options.size ?? 9.5) * maxWidth * 10) / width) / 10;
    const smaller = { ...options, size: Math.max(minSize, size) };
    return { lines: this.wrap(text, maxWidth, smaller), options: smaller };
  }

  /** Kürzt `text`, bis er mit „…" in `maxWidth` passt. */
  ellipsis(text: string, maxWidth: number, options: TextOptions = {}): string {
    const whole = text.normalize('NFC').trimEnd();
    this.clean(`${whole}…`);
    const ruler = this.ruler(options);
    let kept = '';
    let shorter = '';
    let measured = NOTHING;
    for (const char of whole) {
      shorter += char;
      measured = ruler.extend(measured, char);
      const width = ruler.width(ruler.extend(measured, '…'), options.size ?? 9.5);
      if (width <= maxWidth) kept = shorter;
    }
    return `${kept.trimEnd()}…`;
  }

  rule(y: number, from = LEFT, to = RIGHT, color = RULE, thickness = 0.6): void {
    this.page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness, color });
  }

  /** Sorgt für `height` Punkte Platz; beginnt sonst eine neue Seite. */
  need(height: number): void {
    if (this.y - height >= BOTTOM) return;
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = TOP;
  }
}

/** Schrift eines Namens im Kopf: Größe, kleinste Größe vor dem Umbruch, Abstand zum Inhaber. */
export interface NameStyle {
  size: number;
  minSize: number;
  ownerGap: number;
}

/**
 * Name (fett) und Inhaber im Kopf, die erste Grundlinie bei `at.y`. Ein langer
 * Name wird bis `minSize` kleiner und bricht dann um, statt in die Angaben
 * daneben zu laufen. `at.x` ist der linke Rand, mit `center` die Mitte. Liefert
 * die Grundlinie der untersten Zeile.
 */
export function drawNameBlock(
  c: Canvas,
  name: string,
  owner: string,
  at: { x: number; y: number; width: number; center?: boolean },
  style: NameStyle,
): number {
  const place = (text: string, y: number, options: TextOptions) =>
    c.text(text, at.center ? at.x - c.width(text, options) / 2 : at.x, y, options);
  const title = c.fit(name, at.width, { size: style.size, bold: true }, style.minSize);
  const step = (title.options.size ?? style.size) * 1.2;
  let y = at.y;
  title.lines.forEach((line, index) => {
    if (index > 0) y -= step;
    place(line, y, title.options);
  });
  if (owner) {
    const sub = c.fit(owner, at.width, { size: 9, color: MUTED }, 7.5);
    sub.lines.forEach((line, index) => {
      y -= index === 0 ? style.ownerGap : 11;
      place(line, y, sub.options);
    });
  }
  return y;
}

/** Anschrift und Erreichbarkeit für den Kopf; jede Angabe höchstens über die halbe Breite. */
export function contactLines(c: Canvas, contact: string[], options: TextOptions): string[] {
  return contact.filter(Boolean).flatMap((line) => c.wrap(line, (RIGHT - LEFT) / 2, options));
}

/** Platz für den Namen links neben rechtsbündigen Zeilen, mit 12 Punkt Abstand. */
export function roomBeside(c: Canvas, lines: string[], options: TextOptions): number {
  const widest = Math.max(0, ...lines.map((line) => c.width(line, options)));
  return RIGHT - LEFT - (widest > 0 ? widest + 12 : 0);
}

/**
 * Kopf der Eigenbelege (Leistungsnachweis, Fahrtkostenabrechnung): Name und
 * Inhaber links, die Anschrift rechtsbündig daneben, darunter die Linie.
 */
export function drawLetterhead(
  c: Canvas,
  seller: Pick<Seller, 'name' | 'ownerName' | 'street' | 'postalCode' | 'city'>,
): void {
  const small = { size: 8, color: MUTED };
  const contact = contactLines(
    c,
    [seller.street, `${seller.postalCode} ${seller.city}`.trim()],
    small,
  );
  const owner = seller.ownerName && seller.ownerName !== seller.name ? seller.ownerName : '';
  const bottom = drawNameBlock(
    c,
    seller.name,
    owner,
    { x: LEFT, y: c.y, width: roomBeside(c, contact, small) },
    { size: 15, minSize: 11, ownerGap: 14 },
  );
  contact.forEach((line, index) => {
    c.textRight(line, RIGHT, c.y + 4 - index * 10.5, small);
  });
  c.y -= Math.max(34, contact.length * 10.5 + 4, c.y - bottom + 20);
  c.page.drawRectangle({ x: LEFT, y: c.y, width: 34, height: 2.2, color: ACCENT });
  c.rule(c.y + 1.1, LEFT + 34);
}

/**
 * Ohne die Merkmale, die Akzente zum Kombinieren an Buchstaben ausrichten: Gezeichnet
 * werden nur die Glyphen, pdf-lib übergeht ihre Position. fontkit bricht beim Ausrichten
 * aber ab, wo die Schrift keinen Ansatzpunkt nennt (griechische Großbuchstaben, „a" mit
 * Durchstreichung), und der Beleg ließe sich nicht ausstellen.
 */
const FONT_OPTIONS = { subset: true, features: { mark: false, mkmk: false } };

/** Leeres Dokument mit eingebetteten Schriften und einer ersten Seite. */
export async function createCanvas(fonts: PdfFonts): Promise<Canvas> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  return new Canvas(doc, {
    regular: await doc.embedFont(fonts.regular, FONT_OPTIONS),
    bold: await doc.embedFont(fonts.bold, FONT_OPTIONS),
  });
}
