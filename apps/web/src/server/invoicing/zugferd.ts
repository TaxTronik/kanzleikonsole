// =============================================================================
// ZUGFeRD / Factur-X PDF-Generator
//
// Erzeugt ein PDF mit eingebetteter Factur-X-XML (CII-Format).
// Seite und Inhalt zeichnet die Konsole selbst (Briefkopf, Logo, Zeichenprüfung
// C5, lange Beschreibungen nach INV-ARCHIVE-EINVOICE-001). Einbettung der XML
// und PDF/A-3b-Kennzeichnung kommen seit dem 16.12.2026 aus dem taxone-Kern
// (`attachInvoiceXml`, `finalizePdfA` aus @taxone/core/pdf, TX1-ERE-003):
//   1. factur-x.xml als Anhang mit AFRelationship „Alternative",
//   2. XMP mit Factur-X-Schema (Stufe EN 16931) und PDF/A-3b-Kennung,
//   3. eingebettetes sRGB-Ausgabeprofil (OutputIntent) und Dokument-ID.
// Ein Beispielsatz ist mit veraPDF (PDF/A-3b) geprüft, nicht jede mögliche
// Ausgabe (docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md).
//
// Text nutzt eingebettete Noto-Sans-Teilmengen statt Helvetica/WinAnsi, damit
// Namen mit Zeichen wie „ı" oder „ř" darstellbar sind; nicht abgedeckte Zeichen
// sperren die Erzeugung. Eine Vorabprüfung aller gezeichneten Angaben wirft
// UnsupportedInvoiceTextError mit den betroffenen Zeichen und Feldern (C5).
//
// Profil: EN 16931 ("Factur-X / ZUGFeRD 2.x — EN 16931")
//   urn:cen.eu:en16931:2017
// =============================================================================

import { createHash } from 'node:crypto';
import {
  PDFDocument,
  PDFName,
  PDFString,
  PDFDict,
  PDFArray,
  PDFHexString,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
  PDFRef,
  cleanText,
  lineSplit,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { attachInvoiceXml, finalizePdfA } from '@taxone/core/pdf';
import { serviceDate, type XRechnungInvoice, type XRechnungBuyer } from './xrechnung';
import { computeVatTotals, vatGroupReason } from './vat';
import type { SellerInfo } from '@/server/settings/tenant-settings';
import type { LetterheadConfig } from '@/server/settings/letterhead';
import {
  pdfFontBytes,
  pdfFontRuns,
  UnsupportedPdfTextError,
  type PdfFontFace,
} from '@/server/documents/pdf-fonts';

import { fmtDateShort, fmtDecimal, fmtEUR } from '@/lib/fmt';
// re-export für External Imports
export type { XRechnungInvoice, XRechnungBuyer };

type InvoiceFonts = ReadonlyMap<PdfFontFace, PDFFont>;

interface PageContext {
  doc: PDFDocument;
  fonts: InvoiceFonts;
  page: PDFPage;
  y: number;
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentBottom: number;
}

export interface InvoicePdfPresentation {
  /** Helles Kanzlei-Logo aus den Branding-Einstellungen. */
  logoDataUrl?: string | null;
  /** Optionaler Briefkopf; leere Felder fallen auf die Rechnungs-Absenderdaten zurück. */
  letterhead?: LetterheadConfig | null;
}

interface LetterheadLayout {
  senderName: string;
  addressLines: string[];
  contactLines: string[];
  footerDetailLines: string[];
  footerMachineY: number;
  footerDetailsY: number;
  footerSellerY: number;
  footerRuleY: number;
  footerSellerLine: string;
  /** PLZ und Ort der Kanzlei-Stammdaten (Fußzeile; ohne Briefkopf auch Anschrift). */
  sellerLocation: string;
  /** C5: Herkunft der gezeichneten Absenderangaben, wie die Einstellungen sie benennen. */
  fields: { sender: string; address: string; contact: string };
}

const FONT_SIZE_NORMAL = 9;
const FONT_SIZE_SMALL = 8;
const FONT_SIZE_TITLE = 16;
const FONT_SIZE_HEADING = 11;
/** Breite der rechten Spalte mit Nummer, Datum und USt-IDs. */
const FACTS_WIDTH = 200;

// Nur Noto Sans Regular/Bold (TrueType) werden eingebettet. Die CJK-Ersatzschrift
// Noto Sans SC (CFF) teilt @pdf-lib/fontkit 1.1.1 fehlerhaft: Poppler verwirft die
// Teilmenge, PDFium zeichnet nichts, und ungenutzt bleibt save() hängen. Zeichen,
// die nur sie abdeckt (CJK, einzelne Symbole), sperren die Rechnung deshalb mit
// UnsupportedPdfTextError, statt eine unlesbare Archivkopie zu erzeugen.
const INVOICE_FONT_FACES: readonly PdfFontFace[] = ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf'];
// pdf-lib-Standard (PDFPage.lineHeight) für Zeilenumbrüche innerhalb eines drawText.
const PDF_LIB_LINE_HEIGHT = 24;
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

export async function embedInvoiceFonts(doc: PDFDocument): Promise<InvoiceFonts> {
  doc.registerFontkit(fontkit);
  const fonts = new Map<PdfFontFace, PDFFont>();
  for (const face of INVOICE_FONT_FACES)
    fonts.set(face, await doc.embedFont(pdfFontBytes(face), { subset: true }));
  return fonts;
}

/** Schriftläufe einer Zeile in den eingebetteten Schnitten; wirft für nicht
 *  abgedeckte Zeichen, bevor irgendetwas gezeichnet wird. */
function invoiceRuns(fonts: InvoiceFonts, line: string, bold: boolean) {
  return pdfFontRuns(line, bold, { fallback: false }).map((run) => ({
    font: fonts.get(run.face)!,
    text: run.text,
  }));
}

function textWidth(fonts: InvoiceFonts, text: string, size: number, bold = false): number {
  return invoiceRuns(fonts, cleanText(text), bold).reduce(
    (width, run) => width + run.font.widthOfTextAtSize(run.text, size),
    0,
  );
}

/** Wie page.drawText (gleiche Bereinigung und Zeilentrennung von pdf-lib), aber je
 *  Schriftlauf mit eingebetteter Noto-Schrift. Prüft den ganzen Text vor dem Zeichnen. */
function drawUnicodeText(
  page: PDFPage,
  fonts: InvoiceFonts,
  text: string,
  opts: { x: number; y: number; size: number; bold?: boolean; color: ReturnType<typeof rgb> },
): void {
  const lines = lineSplit(cleanText(text)).map((line) =>
    invoiceRuns(fonts, line, opts.bold ?? false),
  );
  lines.forEach((runs, index) => {
    const y = opts.y - index * PDF_LIB_LINE_HEIGHT;
    let x = opts.x;
    for (const run of runs) {
      page.drawText(run.text, { x, y, size: opts.size, font: run.font, color: opts.color });
      x += run.font.widthOfTextAtSize(run.text, opts.size);
    }
  });
}

// -----------------------------------------------------------------------------
// C5: Vorabprüfung aller gezeichneten Angaben. Zeichen außerhalb von Noto Sans
// (Emoji, CJK) sperren die Rechnung weiterhin; die Ablehnung nennt aber alle
// betroffenen Zeichen (höchstens zehn) und die Felder, aus denen sie stammen.
// -----------------------------------------------------------------------------

/** Höchstzahl der in einer Ablehnung genannten Zeichen bzw. Felder. */
const UNSUPPORTED_LIST_LIMIT = 10;

/** Ein aus Daten gezeichneter Text und das Feld, aus dem er stammt. */
interface InvoiceTextField {
  field: string;
  text: string;
  bold?: boolean;
}

/** Nicht darstellbare Zeichen (Grapheme in Reihenfolge des Auftretens) eines Feldes. */
export interface UnsupportedInvoiceText {
  field: string;
  characters: string[];
}

function isDrawable(text: string, bold: boolean): boolean {
  try {
    pdfFontRuns(text, bold, { fallback: false });
    return true;
  } catch (error) {
    if (error instanceof UnsupportedPdfTextError) return false;
    throw error;
  }
}

/** Prüft genau die Zeilen, die drawUnicodeText zeichnen würde, und sammelt je Feld
 *  die nicht darstellbaren Grapheme; eine darstellbare Zeile kostet eine Prüfung. */
function findUnsupportedInvoiceText(fields: readonly InvoiceTextField[]): UnsupportedInvoiceText[] {
  const verdicts = new Map<string, boolean>();
  const found = new Map<string, Set<string>>();
  for (const { field, text, bold = false } of fields) {
    for (const line of lineSplit(cleanText(text))) {
      if (isDrawable(line, bold)) continue;
      for (const { segment } of graphemes.segment(line)) {
        const key = `${bold ? 'b' : 'r'}:${segment}`;
        const drawable = verdicts.get(key) ?? isDrawable(segment, bold);
        verdicts.set(key, drawable);
        if (drawable) continue;
        const characters = found.get(field) ?? new Set<string>();
        found.set(field, characters.add(segment));
      }
    }
  }
  return [...found].map(([field, characters]) => ({ field, characters: [...characters] }));
}

/** Sichtbare Zeichen in Anführungszeichen mit Codepunkten; Steuer-, Format- und
 *  Leerzeichen nur als Codepunkt, weil sie im Text unsichtbar wären. */
function describeCharacter(character: string): string {
  const codepoints = [...character].map(
    (c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`,
  );
  const codes =
    codepoints.length > 4 ? `${codepoints.slice(0, 4).join(' ')} …` : codepoints.join(' ');
  const visible = /[^\p{C}\p{Z}]/u.test(character) && codepoints.length <= 8;
  return visible ? `„${character}“ (${codes})` : codes;
}

function limitedList(items: readonly string[]): string {
  const shown = items.slice(0, UNSUPPORTED_LIST_LIMIT).join(', ');
  return items.length > UNSUPPORTED_LIST_LIMIT ? `${shown}, …` : shown;
}

/** Deutsche Meldung: unterschiedliche Zeichen (höchstens zehn, dann „…") und Felder. */
export function unsupportedInvoiceTextMessage(findings: readonly UnsupportedInvoiceText[]): string {
  const characters = [...new Set(findings.flatMap((finding) => finding.characters))];
  const fields = findings.map((finding) => finding.field);
  const single = characters.length === 1;
  return (
    `${single ? 'Das Zeichen' : 'Die Zeichen'} ${limitedList(characters.map(describeCharacter))} ` +
    `${single ? 'ist' : 'sind'} mit der eingebetteten PDF-Schrift nicht darstellbar ` +
    `(${fields.length === 1 ? 'Feld' : 'Felder'}: ${limitedList(fields)}). ` +
    'Zeichen werden nicht still ersetzt; bitte die betroffenen Angaben prüfen.'
  );
}

/** C5: Ablehnung einer Rechnungs-PDF mit allen nicht darstellbaren Zeichen und ihren
 *  Feldern. Als UnsupportedPdfTextError (ActionError) ist die Meldung UI-tauglich. */
export class UnsupportedInvoiceTextError extends UnsupportedPdfTextError {
  readonly findings: readonly UnsupportedInvoiceText[];

  constructor(findings: readonly UnsupportedInvoiceText[]) {
    super([...(findings[0]?.characters[0] ?? '')].map((c) => c.codePointAt(0)!));
    this.name = 'UnsupportedInvoiceTextError';
    this.message = unsupportedInvoiceTextMessage(findings);
    this.findings = findings;
  }
}

function fmtNum(n: number): string {
  return fmtDecimal(n);
}

function fmtDate(d: Date): string {
  return fmtDateShort(d);
}

/** Bricht Text an Wortgrenzen in Zeilen mit höchstens `maxChars` Zeichen. Ein
 *  einzelnes überlanges Wort wird hart geteilt (statt es abzuschneiden). */
function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (word.length > maxChars) {
      if (line) {
        out.push(line);
        line = '';
      }
      for (let i = 0; i < word.length; i += maxChars) out.push(word.slice(i, i + maxChars));
      continue;
    }
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length > maxChars) {
      out.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** Absätze eines umbrochenen Textes als Wortlisten (Umbruch und Zeichenprüfung). */
function paragraphWords(text: string): string[][] {
  return text.split(/\r?\n/).map((paragraph) => paragraph.split(/\s+/).filter(Boolean));
}

/** Umbrochener Text ohne Zeilenbreite: genau die Zeichen, die gezeichnet werden. */
function printedText(text: string | null | undefined): string {
  return paragraphWords(text ?? '')
    .map((words) => words.join(' '))
    .join('\n');
}

function isCorrection(invoice: XRechnungInvoice): boolean {
  return invoice.typeCode === '384';
}

/** INV-STORNO-REFERENCE-001: Bezeichnung in Überschrift und PDF-Metadaten. */
function documentTitle(invoice: XRechnungInvoice): string {
  if (!isCorrection(invoice)) return `Rechnung ${invoice.number}`;
  const original = invoice.precedingInvoiceNumber;
  return `Korrekturbeleg ${invoice.number}${original ? ` zur Rechnung ${original}` : ''}`;
}

/** INV-VAT-TOTALS-001: Gründe der Gruppen ohne USt, dieselben wie BT-120 der XML. */
function exemptionLines(invoice: XRechnungInvoice): string[] {
  return computeVatTotals(invoice.positions).groups.flatMap(({ rate }) => {
    const reason = vatGroupReason(rate, invoice);
    return reason ? [`${fmtNum(rate)} % USt: ${reason}`] : [];
  });
}

function wrapMultiline(text: string, maxChars: number, maxLines: number): string[] {
  const lines = text
    .split(/\r?\n/)
    .flatMap((line) => wrapText(line.trim(), maxChars))
    .filter((line) => line.length > 0);
  if (lines.length <= maxLines) return lines;
  const visible = lines.slice(0, maxLines);
  const last = visible[maxLines - 1] ?? '';
  visible[maxLines - 1] = `${last.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
  return visible;
}

function buildLetterheadLayout(
  letterhead: LetterheadConfig | null | undefined,
  seller: SellerInfo,
): LetterheadLayout {
  const configuredName = letterhead?.organisationName.trim() ?? '';
  const senderName = configuredName || seller.name;
  const sellerLocation = `${seller.postalCode ?? ''} ${seller.city ?? ''}`.trim();
  const configuredAddress = letterhead?.addressLines.trim() ?? '';
  const addressLines = configuredAddress
    ? wrapMultiline(configuredAddress, 52, 6)
    : [seller.street, sellerLocation].filter((line): line is string => Boolean(line));
  const configuredContact = letterhead?.contactLine.trim() ?? '';
  const contactLine = configuredContact || [seller.phone, seller.email].filter(Boolean).join(' · ');
  const configuredFootnote = letterhead?.footnote.trim() ?? '';
  const footerDetailLines = configuredFootnote ? wrapMultiline(configuredFootnote, 105, 8) : [];
  const footerMachineY = 18;
  const footerDetailsY = footerMachineY + 11;
  const footerSellerY = footerDetailsY + footerDetailLines.length * 8 + 3;
  const footerRuleY = footerSellerY + 11;
  const footerSellerLine = [senderName, sellerLocation].filter(Boolean).join(' · ');

  return {
    senderName,
    addressLines,
    contactLines: wrapMultiline(contactLine, 52, 3),
    footerDetailLines,
    footerMachineY,
    footerDetailsY,
    footerSellerY,
    footerRuleY,
    footerSellerLine,
    sellerLocation,
    fields: {
      sender: configuredName ? 'Briefkopf – Kanzlei-Name' : 'Kanzlei-Stammdaten – Kanzlei-Name',
      address: configuredAddress ? 'Briefkopf – Adresse' : 'Kanzlei-Stammdaten – Anschrift',
      contact: configuredContact
        ? 'Briefkopf – Kontakt-Zeile'
        : 'Kanzlei-Stammdaten – Telefon/E-Mail',
    },
  };
}

function drawLetterheadSender(ctx: PageContext, layout: LetterheadLayout): void {
  drawText(ctx, layout.senderName, ctx.margin, ctx.y, { bold: true, size: FONT_SIZE_SMALL });
  ctx.y -= 11;
  for (const line of layout.addressLines) {
    drawText(ctx, line, ctx.margin, ctx.y, { size: FONT_SIZE_SMALL });
    ctx.y -= 10;
  }
  for (const line of layout.contactLines) {
    drawText(ctx, line, ctx.margin, ctx.y, { size: FONT_SIZE_SMALL });
    ctx.y -= 10;
  }
}

function drawLetterheadFooterDetails(
  page: PDFPage,
  layout: LetterheadLayout,
  fonts: InvoiceFonts,
  margin: number,
): void {
  layout.footerDetailLines.forEach((line, lineIndex) => {
    drawUnicodeText(page, fonts, line, {
      x: margin,
      y: layout.footerDetailsY + (layout.footerDetailLines.length - lineIndex - 1) * 8,
      size: 7,
      color: rgb(0.5, 0.5, 0.5),
    });
  });
}

function newPageIfNeeded(ctx: PageContext, neededHeight: number): void {
  if (ctx.y - neededHeight < ctx.contentBottom) {
    ctx.page = ctx.doc.addPage([ctx.pageWidth, ctx.pageHeight]);
    ctx.y = ctx.pageHeight - ctx.margin;
  }
}

function drawText(
  ctx: PageContext,
  text: string,
  x: number,
  y: number,
  opts: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb> } = {},
): void {
  drawUnicodeText(ctx.page, ctx.fonts, text, {
    x,
    y,
    size: opts.size ?? FONT_SIZE_NORMAL,
    bold: opts.bold,
    color: opts.color ?? rgb(0.1, 0.1, 0.1),
  });
}

function drawLine(ctx: PageContext, y: number, color = rgb(0.7, 0.7, 0.7)): void {
  ctx.page.drawLine({
    start: { x: ctx.margin, y },
    end: { x: ctx.pageWidth - ctx.margin, y },
    thickness: 0.5,
    color,
  });
}

async function embedInvoiceLogo(
  doc: PDFDocument,
  logoDataUrl: string | null | undefined,
): Promise<PDFImage | null> {
  // Optional: Kanzlei-Logo (PNG/JPEG aus dem Tenant-Branding). WebP wird von
  // pdf-lib nicht unterstützt → dann kein Logo statt eines Fehlers.
  let logoImg: PDFImage | null = null;
  if (logoDataUrl) {
    try {
      const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(logoDataUrl);
      if (m) {
        const bytes = Buffer.from(m[2]!, 'base64');
        const isPng = m[1]!.toLowerCase() === 'png';
        logoImg = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      }
    } catch {
      logoImg = null;
    }
  }
  return logoImg;
}

function drawInvoiceBuyer(ctx: PageContext, buyer: XRechnungBuyer): void {
  // Empfänger-Block (links, größer); endet vor der rechten Spalte.
  const width = ctx.pageWidth - 2 * ctx.margin - FACTS_WIDTH - 10;
  ctx.y -= 30;
  drawWrapped(ctx, buyer.name, width, 12, { bold: true });
  if (buyer.street) drawWrapped(ctx, buyer.street, width, 11);
  if (buyer.postalCode || buyer.city) {
    drawWrapped(ctx, `${buyer.postalCode ?? ''} ${buyer.city ?? ''}`.trim(), width, 11);
  }
  if (buyer.countryIso && buyer.countryIso !== 'DE') {
    drawText(ctx, buyer.countryIso, ctx.margin, ctx.y);
    ctx.y -= 11;
  }
}

/** Breiten der Wörter eines Dokuments in 1/1000 der Schriftgröße. */
const wordUnits = new WeakMap<InvoiceFonts, Map<string, number>>();

/**
 * Breite eines Wortes, je Dokument und Schnitt einmal gemessen. pdf-lib summiert
 * die Dickten der Glyphen ohne Kerning; in Noto Sans (1000 Einheiten je Geviert)
 * sind das ganze Zahlen, und kein Leerzeichen verändert seine Nachbarn. Die Summe
 * der Wörter ist deshalb genau die Breite der Zeile.
 */
function measureWord(fonts: InvoiceFonts, word: string, bold: boolean): number {
  let known = wordUnits.get(fonts);
  if (!known) wordUnits.set(fonts, (known = new Map()));
  const key = `${bold ? 'b' : 'r'}:${word}`;
  let units = known.get(key);
  if (units === undefined) known.set(key, (units = textWidth(fonts, word, 1000, bold)));
  return units;
}

/** Preserve the full text, including long source URLs, inside its column.
 * No truncation or overlap with amounts. Widths are measured per font run;
 * overlong words split between graphemes only. */
export function wrapToWidth(
  fonts: InvoiceFonts,
  text: string,
  width: number,
  size = FONT_SIZE_NORMAL,
  bold = false,
): string[] {
  const lines: string[] = [];
  const fits = (units: number) => units * (size / 1000) <= width;
  const space = measureWord(fonts, ' ', bold);
  for (const words of paragraphWords(text)) {
    let line = '';
    let lineUnits = 0;
    for (const word of words) {
      const units = measureWord(fonts, word, bold);
      if (line && fits(lineUnits + space + units)) {
        line += ` ${word}`;
        lineUnits += space + units;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      lineUnits = units;
      if (fits(units)) continue;
      // Innerhalb eines Wortes gilt die Summe nicht (Ligaturen): jeden Anfang messen.
      line = '';
      for (const { segment: character } of graphemes.segment(word)) {
        if (textWidth(fonts, line + character, size, bold) > width) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
      lineUnits = textWidth(fonts, line, 1000, bold);
    }
    lines.push(line);
  }
  return lines;
}

/** Zeichnet Text ab dem linken Rand, umbrochen auf `width`, und rückt die Zeile vor. */
function drawWrapped(
  ctx: PageContext,
  text: string,
  width: number,
  lineHeight: number,
  opts: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb> } = {},
): void {
  for (const line of wrapToWidth(ctx.fonts, text, width, opts.size, opts.bold)) {
    newPageIfNeeded(ctx, 12);
    drawText(ctx, line, ctx.margin, ctx.y, opts);
    ctx.y -= lineHeight;
  }
}

/** Betrag rechtsbündig, damit auch große Beträge im Satzspiegel bleiben. */
function drawAmount(
  ctx: PageContext,
  amount: number,
  right: number,
  opts: { bold?: boolean; size?: number } = {},
): void {
  const text = fmtEUR(amount);
  const width = textWidth(ctx.fonts, text, opts.size ?? FONT_SIZE_NORMAL, opts.bold);
  drawText(ctx, text, right - width, ctx.y, opts);
}

/**
 * Rechte Spalte: Nummer, Daten, Leistungszeit und USt-IDs. Ein Korrekturbeleg nennt
 * statt einer Fälligkeit die Rechnung, die er berichtigt (INV-STORNO-REFERENCE-001).
 * Gibt die Höhe unter der letzten Zeile zurück.
 */
function drawInvoiceFacts(
  ctx: PageContext,
  invoice: XRechnungInvoice,
  seller: SellerInfo,
  buyer: XRechnungBuyer,
): number {
  const x = ctx.pageWidth - ctx.margin - FACTS_WIDTH;
  let y = ctx.pageHeight - ctx.margin - 60;
  const row = (label: string, value: string, opts: { bold?: boolean; size?: number } = {}) => {
    drawText(ctx, label, x, y, { size: FONT_SIZE_SMALL, color: rgb(0.5, 0.5, 0.5) });
    drawText(ctx, value, x + 100, y, opts);
    y -= 14;
  };
  const small = { size: FONT_SIZE_SMALL };

  const correction = isCorrection(invoice);
  row(correction ? 'Belegnummer' : 'Rechnungsnummer', invoice.number, { bold: true });
  row(correction ? 'Belegdatum' : 'Rechnungsdatum', fmtDate(invoice.issueDate));
  if (!correction) row('Fällig am', fmtDate(invoice.dueDate));
  else if (invoice.precedingInvoiceNumber) row('Zur Rechnung', invoice.precedingInvoiceNumber);
  // iter98: Leistungszeitraum (§ 14 Abs. 4 Nr. 6 UStG), wenn erfasst; sonst der Tag,
  // den auch die XML als Leistungsdatum trägt (BT-72).
  if (invoice.servicePeriodStart && invoice.servicePeriodEnd) {
    const period = `${fmtDate(invoice.servicePeriodStart)} – ${fmtDate(invoice.servicePeriodEnd)}`;
    row('Leistungszeitraum', period, small);
  } else row('Leistungsdatum', fmtDate(serviceDate(invoice)));
  // P2-9: USt-ID ODER (falls nicht vorhanden) Steuernummer — § 14 Abs. 4 Nr. 2
  // UStG verlangt eine der beiden im menschenlesbaren Teil.
  if (seller.vatId) row('USt-ID Verkäufer', seller.vatId, small);
  else if (seller.taxNumber) row('Steuernummer', seller.taxNumber, small);
  // INV-VAT-TOTALS-001: Die XML nennt die USt-IdNr. des Empfängers (BT-48) ebenso.
  if (buyer.vatId) row('USt-ID Empfänger', buyer.vatId, small);
  return y;
}

/** Summenblock samt Gründen der Gruppen ohne USt; bleibt zusammen auf einer Seite. */
function drawInvoiceTotals(ctx: PageContext, invoice: XRechnungInvoice): void {
  const width = ctx.pageWidth - 2 * ctx.margin;
  const right = ctx.pageWidth - ctx.margin;
  const labelX = right - 180;
  const { groups } = computeVatTotals(invoice.positions);
  const reasons = exemptionLines(invoice).flatMap((line) => wrapToWidth(ctx.fonts, line, width));
  newPageIfNeeded(
    ctx,
    23 + 14 * (groups.length + 2) + (reasons.length ? 6 : 0) + 12 * reasons.length,
  );

  ctx.y -= 5;
  drawLine(ctx, ctx.y);
  ctx.y -= 18;
  drawText(ctx, 'Netto', labelX, ctx.y);
  drawAmount(ctx, invoice.netAmount, right);
  ctx.y -= 14;
  // iter86: USt-Ausweis je Steuersatz-Gruppe (§ 14 Abs. 4 Nr. 8 UStG).
  for (const g of groups) {
    drawText(ctx, `USt (${fmtNum(g.rate)} %)`, labelX, ctx.y);
    drawAmount(ctx, g.vat, right);
    ctx.y -= 14;
  }
  drawLine(ctx, ctx.y, rgb(0.4, 0.4, 0.4));
  ctx.y -= 14;
  drawText(ctx, 'Brutto', labelX, ctx.y, { bold: true, size: FONT_SIZE_HEADING });
  drawAmount(ctx, invoice.totalAmount, right, { bold: true, size: FONT_SIZE_HEADING });
  if (reasons.length) ctx.y -= 6;
  for (const line of reasons) {
    ctx.y -= 12;
    drawText(ctx, line, ctx.margin, ctx.y);
  }
  ctx.y -= 30;
}

/** Bankverbindung und Verwendungszweck. Ein Korrekturbeleg fordert keine Zahlung. */
function drawPaymentBlock(ctx: PageContext, invoice: XRechnungInvoice, seller: SellerInfo): void {
  if (!seller.iban || isCorrection(invoice)) return;
  newPageIfNeeded(ctx, 60);
  drawText(ctx, 'Zahlung bitte auf folgendes Konto:', ctx.margin, ctx.y, {
    size: FONT_SIZE_SMALL,
    color: rgb(0.5, 0.5, 0.5),
  });
  ctx.y -= 12;
  const lines = [
    seller.bankName,
    `IBAN: ${seller.iban}`,
    seller.bic ? `BIC: ${seller.bic}` : null,
    `Verwendungszweck: ${invoice.number}`,
  ];
  for (const line of lines) {
    if (!line) continue;
    drawText(ctx, line, ctx.margin, ctx.y);
    ctx.y -= 11;
  }
}

/** C5: alle aus Daten gezeichneten Texte mit Feldbezeichnung, in Zeichenreihenfolge
 *  und unter denselben Bedingungen wie unten. Feste Beschriftungen sowie formatierte
 *  Datums-, Mengen- und Betragsangaben enthalten nur abgedeckte Zeichen. */
function invoiceTextFields(
  invoice: XRechnungInvoice,
  seller: SellerInfo,
  buyer: XRechnungBuyer,
  layout: LetterheadLayout,
): InvoiceTextField[] {
  const sellerTaxId = seller.vatId
    ? { field: 'Kanzlei-Stammdaten – USt-ID', text: seller.vatId }
    : { field: 'Kanzlei-Stammdaten – Steuernummer', text: seller.taxNumber ?? '' };
  const correction = isCorrection(invoice);
  const bank =
    seller.iban && !correction
      ? [
          { field: 'Kanzlei-Stammdaten – Bankname', text: seller.bankName ?? '' },
          { field: 'Kanzlei-Stammdaten – IBAN', text: seller.iban },
          { field: 'Kanzlei-Stammdaten – BIC', text: seller.bic ?? '' },
        ]
      : [];
  return [
    { field: layout.fields.sender, text: layout.senderName, bold: true },
    ...layout.addressLines.map((text) => ({ field: layout.fields.address, text })),
    ...layout.contactLines.map((text) => ({ field: layout.fields.contact, text })),
    { field: 'Mandant – Name', text: printedText(buyer.name), bold: true },
    { field: 'Mandant – Straße', text: printedText(buyer.street) },
    { field: 'Mandant – PLZ/Ort', text: `${buyer.postalCode ?? ''} ${buyer.city ?? ''}` },
    {
      field: 'Mandant – Land',
      text: buyer.countryIso && buyer.countryIso !== 'DE' ? buyer.countryIso : '',
    },
    { field: 'Rechnungsnummer', text: invoice.number, bold: true },
    {
      field: 'Originalrechnungsnummer',
      text: correction ? (invoice.precedingInvoiceNumber ?? '') : '',
      bold: true,
    },
    sellerTaxId,
    { field: 'Mandant – USt-ID', text: buyer.vatId ?? '' },
    { field: 'Betreff', text: printedText(invoice.subject) },
    ...invoice.positions.flatMap((p) => [
      { field: `Position ${p.position} – Einheit`, text: p.unit },
      {
        field: `Position ${p.position} – Beschreibung`,
        text: printedText(p.description),
      },
    ]),
    ...exemptionLines(invoice).map((text) => ({
      field: 'Befreiungsgrund',
      text: printedText(text),
    })),
    { field: 'Hinweise', text: printedText(invoice.notes) },
    ...bank,
    // Fußzeile jeder Seite: Absendername (oben) · PLZ/Ort aus den Kanzlei-Stammdaten.
    { field: 'Kanzlei-Stammdaten – Anschrift', text: layout.sellerLocation },
    ...layout.footerDetailLines.map((text) => ({ field: 'Briefkopf – Fußnote', text })),
  ];
}

export async function generateZugferdPdf(
  invoice: XRechnungInvoice,
  seller: SellerInfo,
  buyer: XRechnungBuyer,
  ciiXml: string,
  presentation: InvoicePdfPresentation = {},
): Promise<Uint8Array> {
  const letterheadLayout = buildLetterheadLayout(presentation.letterhead, seller);
  // C5: Vor jedem Zeichnen alle Angaben prüfen, damit die Ablehnung jedes nicht
  // darstellbare Zeichen samt Feld nennt statt nur des ersten Treffers.
  const unsupported = findUnsupportedInvoiceText(
    invoiceTextFields(invoice, seller, buyer, letterheadLayout),
  );
  if (unsupported.length > 0) throw new UnsupportedInvoiceTextError(unsupported);

  const doc = await PDFDocument.create();
  const fonts = await embedInvoiceFonts(doc);

  const logoImg = await embedInvoiceLogo(doc, presentation.logoDataUrl);

  // A4
  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 50;
  const page = doc.addPage([pageWidth, pageHeight]);

  const ctx: PageContext = {
    doc,
    fonts,
    page,
    y: pageHeight - margin,
    pageWidth,
    pageHeight,
    margin,
    contentBottom: letterheadLayout.footerRuleY + 15,
  };

  // Briefkopf/Verkäufer-Block (oben links, klein). Der Briefkopf beeinflusst
  // ausschließlich die menschenlesbare PDF-Darstellung; die strukturierten
  // Rechnungs-Absenderdaten in der eingebetteten XML bleiben SellerInfo.
  if (logoImg) {
    const scale = Math.min(40 / logoImg.height, 180 / logoImg.width);
    const logoH = logoImg.height * scale;
    const logoW = logoImg.width * scale;
    ctx.page.drawImage(logoImg, { x: margin, y: ctx.y - logoH, width: logoW, height: logoH });
    ctx.y -= logoH + 6;
  }
  drawLetterheadSender(ctx, letterheadLayout);

  drawInvoiceBuyer(ctx, buyer);

  const factsEnd = drawInvoiceFacts(ctx, invoice, seller, buyer);

  // Titel, unter dem längeren der beiden Blöcke
  const title = documentTitle(invoice);
  ctx.y = Math.min(ctx.y - 30, factsEnd - 12);
  drawText(ctx, title, margin, ctx.y, { bold: true, size: FONT_SIZE_TITLE });
  ctx.y -= 22;
  drawWrapped(ctx, invoice.subject, pageWidth - 2 * margin, 14, {
    size: FONT_SIZE_HEADING,
    color: rgb(0.4, 0.4, 0.4),
  });
  ctx.y -= 11;

  // Positions-Tabelle
  drawLine(ctx, ctx.y);
  ctx.y -= 15;
  // Spaltenbreiten
  const colPos = margin;
  const colDesc = margin + 25;
  const colQty = pageWidth - margin - 220;
  const colPrice = pageWidth - margin - 110;
  const colNet = pageWidth - margin;

  drawText(ctx, 'Pos', colPos, ctx.y, { bold: true, size: FONT_SIZE_SMALL });
  drawText(ctx, 'Beschreibung', colDesc, ctx.y, { bold: true, size: FONT_SIZE_SMALL });
  drawText(ctx, 'Menge', colQty - 30, ctx.y, { bold: true, size: FONT_SIZE_SMALL });
  drawText(ctx, 'Einzelpreis', colPrice - 60, ctx.y, { bold: true, size: FONT_SIZE_SMALL });
  drawText(ctx, 'Netto', colNet - textWidth(ctx.fonts, 'Netto', FONT_SIZE_SMALL, true), ctx.y, {
    bold: true,
    size: FONT_SIZE_SMALL,
  });
  ctx.y -= 5;
  drawLine(ctx, ctx.y);
  ctx.y -= 12;

  for (const p of invoice.positions) {
    newPageIfNeeded(ctx, 24);
    drawText(ctx, String(p.position), colPos, ctx.y);
    drawText(ctx, `${fmtNum(p.quantity)} ${p.unit}`, colQty - 30, ctx.y);
    drawText(ctx, fmtEUR(p.unitPrice), colPrice - 60, ctx.y);
    drawAmount(ctx, p.netAmount, colNet);
    const descriptionLines = wrapToWidth(ctx.fonts, p.description, colQty - 38 - colDesc);
    for (const line of descriptionLines) {
      newPageIfNeeded(ctx, 12);
      drawText(ctx, line, colDesc, ctx.y);
      ctx.y -= 12;
    }
    ctx.y -= 4;
  }

  drawInvoiceTotals(ctx, invoice);

  // Hinweise
  if (invoice.notes) {
    newPageIfNeeded(ctx, 60);
    drawText(ctx, 'Hinweise', margin, ctx.y, {
      bold: true,
      size: FONT_SIZE_SMALL,
      color: rgb(0.5, 0.5, 0.5),
    });
    ctx.y -= 12;
    // P3-26: Wort-erhaltendes Umbrechen statt hartem slice(0,100) — kein
    // Inhaltsverlust in der revisionssicher archivierten PDF.
    drawWrapped(ctx, invoice.notes, pageWidth - 2 * margin, 11);
    ctx.y -= 10;
  }

  drawPaymentBlock(ctx, invoice, seller);

  // Footer auf JEDER Seite: Kanzlei + ZUGFeRD-Hinweis + Seitenzahl.
  const pages = doc.getPages();
  const pageCount = pages.length;
  pages.forEach((p, i) => {
    p.drawLine({
      start: { x: margin, y: letterheadLayout.footerRuleY },
      end: { x: pageWidth - margin, y: letterheadLayout.footerRuleY },
      thickness: 0.4,
      color: rgb(0.75, 0.75, 0.75),
    });
    drawUnicodeText(p, fonts, letterheadLayout.footerSellerLine, {
      x: margin,
      y: letterheadLayout.footerSellerY,
      size: 7,
      color: rgb(0.5, 0.5, 0.5),
    });
    drawUnicodeText(p, fonts, `Seite ${i + 1} von ${pageCount}`, {
      x: pageWidth - margin - 60,
      y: letterheadLayout.footerSellerY,
      size: 7,
      color: rgb(0.5, 0.5, 0.5),
    });
    drawLetterheadFooterDetails(p, letterheadLayout, fonts, margin);
    drawUnicodeText(
      p,
      fonts,
      'Diese PDF enthält eine maschinenlesbare ZUGFeRD/Factur-X-XML (Profil EN 16931).',
      { x: margin, y: letterheadLayout.footerMachineY, size: 7, color: rgb(0.5, 0.5, 0.5) },
    );
  });

  // ----- XML einbetten, PDF/A-3b kennzeichnen (gemeinsamer Kern) ----------
  // Zeitpunkt auf ganze Sekunden, damit Info-Wörterbuch und XMP gleich lauten.
  const date = new Date(Math.floor(Date.now() / 1000) * 1000);
  await attachInvoiceXml(doc, ciiXml, date);
  finalizePdfA(
    doc,
    {
      title,
      author: seller.name,
      date,
      // Stabile Kennung je Aussteller und Nummer, wie in taxone.
      documentId: createHash('sha256')
        .update(`${seller.name}|${invoice.number}`)
        .digest('hex')
        .slice(0, 32),
      producer: 'taxtronik',
    },
    true,
  );
  setFacturXInfoKeys(doc);

  return doc.save();
}

/**
 * Liest die tatsächlich in einer Factur-X/ZUGFeRD-PDF eingebettete CII-Datei.
 * Der Reparaturpfad für ältere Archive verwendet bewusst diese Bytes statt
 * XML aus heutigen Stammdaten neu zu erzeugen; nur so bleiben Hybrid-PDF und
 * separate XRechnung fachlich identisch.
 */
export async function extractFacturXXml(pdfBytes: Uint8Array): Promise<Buffer> {
  const document = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const names = document.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const embeddedFiles = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const entries = embeddedFiles?.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (!entries) throw new Error('ZUGFeRD-PDF enthält kein EmbeddedFiles-Verzeichnis.');

  for (let index = 0; index + 1 < entries.size(); index += 2) {
    const fileName = entries.lookupMaybe(index, PDFString, PDFHexString)?.decodeText();
    if (fileName?.toLowerCase() !== 'factur-x.xml') continue;
    const fileSpec = entries.lookupMaybe(index + 1, PDFDict);
    const embedded = fileSpec?.lookupMaybe(PDFName.of('EF'), PDFDict);
    const stream = embedded?.lookupMaybe(PDFName.of('F'), PDFStream);
    if (!(stream instanceof PDFRawStream)) {
      throw new Error('Factur-X-Anhang besitzt keinen lesbaren PDF-Stream.');
    }
    return Buffer.from(decodePDFRawStream(stream).decode());
  }
  throw new Error('ZUGFeRD-PDF enthält keinen factur-x.xml-Anhang.');
}

/**
 * Factur-X-Schlüssel im Info-Wörterbuch, wie vor der Umstellung: Manche Verarbeiter lesen
 * Document-Info statt XMP. Eigene Schlüssel ohne XMP-Gegenstück sind in PDF/A
 * zulässig; Titel, Verfasser, Programm und Datum setzt `finalizePdfA` in beiden
 * gleich. `getInfoDict` ist in pdf-lib privat — Cast.
 */
function setFacturXInfoKeys(doc: PDFDocument): void {
  const docAny = doc as unknown as { getInfoDict(): PDFRef };
  const info = doc.context.lookup(docAny.getInfoDict()) as PDFDict | undefined;
  if (info) {
    info.set(PDFName.of('FacturXVersion'), PDFString.of('1.0'));
    info.set(PDFName.of('FacturXConformanceLevel'), PDFString.of('EN 16931'));
    info.set(PDFName.of('FacturXDocumentType'), PDFString.of('INVOICE'));
    info.set(PDFName.of('FacturXFilename'), PDFString.of('factur-x.xml'));
  }
}
