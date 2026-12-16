// =============================================================================
// Lesbare Darstellung eines Belegs als PDF (A4). Bei Rechnungen und
// Stornobelegen wird die E-Rechnungs-XML eingebettet (ZUGFeRD/Factur-X).
// =============================================================================

import { giroCodePayload, qrMatrix } from './girocode';
import { rgb, type PDFDocument, type PDFImage } from 'pdf-lib';
import { fmtDate } from '../dates';
import {
  DEFAULT_ACCENT,
  DEFAULT_OFFER_CLOSING,
  DOCUMENT_TITLE,
  LOGO_HEIGHT_PT,
  LOGO_MAX_WIDTH_PT,
  hexToRgb,
  introOf,
  readableOnPaper,
  whiteTextOn,
  type InvoiceDesign,
  type LogoFile,
} from '../design';
import { paymentTermsText, type InvoiceData } from '../einvoice/model';
import { sha256Hex } from '../hash';
import { formatIban } from '../iban';
import { fmtEUR, fmtQuantity } from '../money';
import { UNIT_SHORT } from '../types';
import {
  BOTTOM,
  Canvas,
  contactLines,
  createCanvas,
  drawNameBlock,
  INK,
  LEFT,
  MUTED,
  PAGE,
  RIGHT,
  roomBeside,
  SOFT,
  type PdfFonts,
  type TextOptions,
} from './canvas';
import { attachInvoiceXml, finalizePdfA } from './facturx';

export type { PdfFonts } from './canvas';

function vatLabel(line: InvoiceData['lines'][number]): string {
  switch (line.vat.kind) {
    case 'taxable':
      return `${String(line.vat.ratePercent).replace('.', ',')} %`;
    case 'exempt':
      return 'frei';
    // Nur aus der E-Rechnung der Konsole (TX1-ERE-002); taxone-Belege haben sie nicht.
    // Bei AE erklärt der Hinweis unter den Summen den Satz.
    case 'zero':
    case 'reverse-charge':
      return '0 %';
  }
}

function rateText(rate: number): string {
  return `${String(rate).replace('.', ',')} %`;
}

/** Wortlaut des Hinweises bei Steuerschuld des Leistungsempfängers (Kategorie AE). */
const REVERSE_CHARGE_NOTE = 'Steuerschuldnerschaft des Leistungsempfängers';

/** Zeile einer Steuergruppe ohne Umsatzsteuer im Summenblock (Kategorien E, Z, AE). */
function untaxedGroupLabel(group: InvoiceData['totals']['groups'][number]): string {
  if (group.category === 'Z') return `Umsatzsteuer 0 % auf ${fmtEUR(group.netCents)}`;
  if (group.category === 'AE') return `${REVERSE_CHARGE_NOTE}: ${fmtEUR(group.netCents)}`;
  return `Steuerfrei: ${fmtEUR(group.netCents)}`;
}

/** Design mit dem Inhalt des Logos, wie es der Service zum Zeichnen übergibt. */
export type RenderDesign = InvoiceDesign & { logoFile?: LogoFile | null };

type Color = ReturnType<typeof rgb>;

/** Das Aussehen eines Belegs, fertig zum Zeichnen. */
interface Look {
  layout: InvoiceDesign['layout'];
  accent: Color;
  /** Akzentfarbe für Schrift auf Papier; dunkel, wenn die Farbe dafür zu blass ist. */
  accentText: Color;
  /** Schrift auf einer Fläche in der Akzentfarbe. */
  onAccent: Color;
  logo: { image: PDFImage; width: number; height: number } | null;
  design: InvoiceDesign | null;
}

async function lookOf(doc: PDFDocument, design?: RenderDesign | null): Promise<Look> {
  const hex = design?.accent ?? DEFAULT_ACCENT;
  const accent = rgb(...hexToRgb(hex));
  let logo: Look['logo'] = null;
  if (design?.logoFile) {
    const { bytes, mimeType } = design.logoFile;
    const image = mimeType === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    let height = LOGO_HEIGHT_PT[design.logoSize];
    let width = (image.width / image.height) * height;
    if (width > LOGO_MAX_WIDTH_PT) {
      height *= LOGO_MAX_WIDTH_PT / width;
      width = LOGO_MAX_WIDTH_PT;
    }
    logo = { image, width, height };
  }
  return {
    layout: design?.layout ?? 'classic',
    accent,
    accentText: readableOnPaper(hex) ? accent : INK,
    onAccent: whiteTextOn(hex) ? rgb(1, 1, 1) : INK,
    logo,
    design: design ?? null,
  };
}

/** Text um eine Achse zentriert. */
function centered(c: Canvas, text: string, x: number, y: number, options: TextOptions = {}): void {
  c.text(text, x - c.width(text, options) / 2, y, options);
}

function drawHeader(c: Canvas, data: InvoiceData, look: Look): void {
  const { seller } = data;
  const owner = seller.ownerName && seller.ownerName !== seller.name ? seller.ownerName : '';
  const contact = [
    seller.street,
    `${seller.postalCode} ${seller.city}`.trim(),
    seller.phone ? `Tel. ${seller.phone}` : '',
    seller.email ?? '',
  ].filter(Boolean);
  // Oberkante des Kopfs: dort beginnt auch ein Logo.
  const top = c.y + 12;

  if (look.layout === 'bold') {
    c.page.drawRectangle({
      x: 0,
      y: PAGE.height - 9,
      width: PAGE.width,
      height: 9,
      color: look.accent,
    });
  }

  if (look.layout === 'centered') {
    const middle = (LEFT + RIGHT) / 2;
    let y = c.y;
    if (look.logo) {
      const { image, width, height } = look.logo;
      c.page.drawImage(image, { x: middle - width / 2, y: top - height, width, height });
      y = top - height - 18;
    }
    y = drawNameBlock(
      c,
      seller.name,
      owner,
      { x: middle, y, width: RIGHT - LEFT, center: true },
      { size: 15, minSize: 11, ownerGap: 13 },
    );
    const small = { size: 8, color: MUTED };
    const line = contact.join(' · ');
    // Passt die Zeile nicht, stehen Anschrift und Erreichbarkeit untereinander;
    // was dann noch zu lang ist, bricht um.
    const lines =
      c.width(line, small) <= RIGHT - LEFT
        ? [line]
        : [contact.slice(0, 2).join(' · '), contact.slice(2).join(' · ')]
            .filter(Boolean)
            .flatMap((text) => c.wrap(text, RIGHT - LEFT, small));
    for (const text of lines.filter(Boolean)) {
      y -= 11.5;
      centered(c, text, middle, y, small);
    }
    c.y = y - 14;
    c.rule(c.y + 1.1);
    c.page.drawRectangle({ x: middle - 17, y: c.y, width: 34, height: 2.2, color: look.accent });
    return;
  }

  // Links Logo und Name, rechts Anschrift und Erreichbarkeit. Ein langer Name
  // wird kleiner und bricht um, statt in die Anschrift zu laufen.
  const small = { size: 8, color: MUTED };
  const right = contactLines(c, contact, small);
  let first = c.y;
  if (look.logo) {
    const { image, width, height } = look.logo;
    c.page.drawImage(image, { x: LEFT, y: top - height, width, height });
    first = top - height - 15;
  }
  const bottom = drawNameBlock(
    c,
    seller.name,
    owner,
    { x: LEFT, y: first, width: roomBeside(c, right, small) },
    look.logo ? { size: 11, minSize: 9, ownerGap: 12 } : { size: 15, minSize: 11, ownerGap: 14 },
  );
  right.forEach((line, index) => {
    c.textRight(line, RIGHT, c.y + 4 - index * 10.5, small);
  });
  c.y -= Math.max(34, right.length * 10.5 + 4, c.y - bottom + 20);
  c.page.drawRectangle({ x: LEFT, y: c.y, width: 34, height: 2.2, color: look.accent });
  c.rule(c.y + 1.1, LEFT + 34);
}

/** Mindestabstand zwischen Beschriftung und Wert in den Angaben neben der Anschrift. */
const META_GAP = 8;

function drawAddress(c: Canvas, data: InvoiceData): void {
  const { seller, buyer } = data;
  const top = c.y - 34;
  const labelX = 362;
  // Absender und Empfänger enden vor den Angaben rechts, statt in
  // „Rechnungsnummer" zu laufen: Die Absenderzeile wird kleiner, dann bricht sie
  // um wie jede Zeile des Empfängers.
  const width = labelX - 12 - LEFT;
  const sender = c.fit(
    [seller.name, seller.street, `${seller.postalCode} ${seller.city}`.trim()]
      .filter(Boolean)
      .join(' · '),
    width,
    { size: 6.8, color: MUTED },
    5.5,
  );
  sender.lines.forEach((line, index) => c.text(line, LEFT, top - index * 7.5, sender.options));
  let y = top - 16 - (sender.lines.length - 1) * 7.5;
  [
    buyer.name,
    buyer.contactName ?? '',
    buyer.street,
    `${buyer.postalCode} ${buyer.city}`.trim(),
    buyer.countryIso !== 'DE' ? buyer.countryIso : '',
  ]
    .filter(Boolean)
    .forEach((entry, index) => {
      const options = { size: 10.5, bold: index === 0 };
      for (const line of c.wrap(entry, width, options)) {
        c.text(line, LEFT, y, options);
        y -= 13;
      }
    });

  const meta: Array<[string, string]> = [
    [data.kind === 'offer' ? 'Angebotsnummer' : 'Rechnungsnummer', data.number],
    [data.kind === 'offer' ? 'Angebotsdatum' : 'Rechnungsdatum', fmtDate(data.issueDate)],
  ];
  if (data.kind !== 'offer') {
    meta.push(
      data.servicePeriod
        ? [
            'Leistungszeitraum',
            `${fmtDate(data.servicePeriod.start)} – ${fmtDate(data.servicePeriod.end)}`,
          ]
        : ['Leistungsdatum', fmtDate(data.serviceDate ?? data.issueDate)],
    );
  }
  meta.push(['Kundennummer', buyer.number]);
  // Die Referenz des Empfängers, bei einer Behörde die Leitweg-ID: Daran ordnet
  // die Sachbearbeitung auch die Rechnung auf Papier zu (TX1-PRJ-001).
  const reference = buyer.buyerReference?.trim();
  if (reference && data.kind !== 'offer') {
    meta.push([buyer.kind === 'public' ? 'Leitweg-ID' : 'Ihre Referenz', reference]);
  }
  if (buyer.vatId) meta.push(['Ihre USt-IdNr.', buyer.vatId]);
  if (data.kind === 'invoice' && data.dueDate) meta.push(['Fällig am', fmtDate(data.dueDate)]);
  if (data.kind === 'offer' && data.validUntil) meta.push(['Gültig bis', fmtDate(data.validUntil)]);

  // Ein langer Wert bricht neben seiner Beschriftung um.
  let metaY = top - 16;
  meta.forEach(([label, value], index) => {
    const labelOptions = { size: 8, color: MUTED };
    const options = { size: 9, bold: index === 0 };
    const lines = c.wrap(value, RIGHT - labelX - c.width(label, labelOptions) - META_GAP, options);
    c.text(label, labelX, metaY, labelOptions);
    lines.forEach((line, row) => c.textRight(line, RIGHT, metaY - row * 11, options));
    metaY -= (lines.length - 1) * 11 + 13;
  });

  c.y = Math.min(y, metaY) - 30;
}

function drawTitle(c: Canvas, data: InvoiceData, look: Look): void {
  const title = DOCUMENT_TITLE[data.kind];
  c.text(title, LEFT, c.y, {
    size: 19,
    bold: true,
    color: look.layout === 'classic' ? INK : look.accentText,
  });
  c.text(data.number, LEFT + c.width(title, { size: 19, bold: true }) + 9, c.y, {
    size: 11,
    color: MUTED,
  });
  c.y -= 20;
  const intro =
    data.kind === 'cancellation'
      ? `Hiermit storniere ich die Rechnung ${data.precedingInvoiceNumber ?? ''}.`.replace(
          ' .',
          '.',
        )
      : introOf(data.kind, look.design);
  // Ein eigener Satz darf länger sein als eine Zeile.
  for (const line of c.wrap(intro, RIGHT - LEFT)) {
    c.text(line, LEFT, c.y, { color: INK });
    c.y -= 13;
  }
  // Das Projekt steht gleich unter der Überschrift: Daran ordnet der Empfänger den Beleg zu.
  if (data.project) {
    const text = `Projekt: ${data.project.label}${
      data.project.reference ? `, Aktenzeichen ${data.project.reference}` : ''
    }`;
    for (const line of c.wrap(text, RIGHT - LEFT, { bold: true })) {
      c.text(line, LEFT, c.y, { color: INK, bold: true });
      c.y -= 13;
    }
  }
  c.y -= 11;
}

const COL = { pos: LEFT, name: LEFT + 24, qty: 352, price: 430, vat: 470, amount: RIGHT };

function drawTableHead(c: Canvas, data: InvoiceData, look: Look): void {
  const strong = look.layout === 'bold';
  c.page.drawRectangle({
    x: LEFT,
    y: c.y - 6,
    width: RIGHT - LEFT,
    height: 19,
    color: strong ? look.accent : SOFT,
  });
  const head = { size: 7.5, bold: true, color: strong ? look.onAccent : MUTED };
  c.text('POS', COL.pos + 5, c.y, head);
  c.text('LEISTUNG', COL.name, c.y, head);
  c.textRight('MENGE', COL.qty, c.y, head);
  c.textRight(data.priceMode === 'gross' ? 'PREIS' : 'PREIS NETTO', COL.price, c.y, head);
  c.textRight('UST', COL.vat, c.y, head);
  c.textRight('BETRAG', COL.amount - 5, c.y, head);
  c.y -= 22;
}

function drawLines(c: Canvas, data: InvoiceData, look: Look): void {
  drawTableHead(c, data, look);
  const nameWidth = COL.qty - 62 - COL.name;
  for (const line of data.lines) {
    const nameLines = c.wrap(line.name, nameWidth);
    const descLines = line.description ? c.wrap(line.description, nameWidth, { size: 8.3 }) : [];
    const height = nameLines.length * 12.5 + descLines.length * 11 + 9;
    if (c.y - height < BOTTOM) {
      c.need(height + 30);
      drawTableHead(c, data, look);
    }
    const amount = data.priceMode === 'gross' ? line.grossCents : line.netCents;
    c.text(String(line.position), COL.pos + 5, c.y, { color: MUTED });
    c.textRight(`${fmtQuantity(line.quantity)} ${UNIT_SHORT[line.unit]}`, COL.qty, c.y);
    c.textRight(fmtEUR(line.unitPriceCents), COL.price, c.y);
    c.textRight(vatLabel(line), COL.vat, c.y, { color: MUTED });
    c.textRight(fmtEUR(amount), COL.amount - 5, c.y);
    for (const text of nameLines) {
      c.text(text, COL.name, c.y);
      c.y -= 12.5;
    }
    for (const text of descLines) {
      c.text(text, COL.name, c.y + 1, { size: 8.3, color: MUTED });
      c.y -= 11;
    }
    c.y -= 3;
    c.rule(c.y + 5);
    c.y -= 6;
  }
}

/** Linker Rand der Beschriftungen im Summenblock. */
export const TOTALS_LABEL_X = 330;
/** Mindestabstand zwischen Beschriftung und Betrag im Summenblock. */
export const TOTALS_GAP = 8;

/** Beschriftung einer Summenzeile, umbrochen auf den Platz links vom Betrag. */
export function totalsLabelLines(
  c: Canvas,
  label: string,
  value: string,
  options: TextOptions = {},
): string[] {
  const room = RIGHT - 5 - c.width(value, options) - TOTALS_GAP - TOTALS_LABEL_X;
  return c.wrap(label, room, options);
}

function drawTotals(c: Canvas, data: InvoiceData, look: Look): void {
  const { totals } = data;
  const line = look.layout === 'bold' ? look.accent : INK;
  const labelX = TOTALS_LABEL_X;
  const totalLabel = data.kind === 'offer' ? 'Angebotssumme' : 'Rechnungsbetrag';
  const small = { size: 8.3, color: MUTED };
  const strong = { size: 12, bold: true };
  const rows: Array<[string, string, TextOptions]> = [];
  if (data.priceMode === 'net') {
    rows.push(['Summe netto', fmtEUR(totals.netCents), {}]);
    for (const group of totals.groups) {
      rows.push(
        group.category === 'S'
          ? [
              `Umsatzsteuer ${rateText(group.ratePercent)} auf ${fmtEUR(group.netCents)}`,
              fmtEUR(group.vatCents),
              {},
            ]
          : [untaxedGroupLabel(group), fmtEUR(0), {}],
      );
    }
    rows.push([totalLabel, fmtEUR(totals.grossCents), strong]);
  } else {
    rows.push([totalLabel, fmtEUR(totals.grossCents), strong]);
    for (const group of totals.groups) {
      rows.push(
        group.category === 'S'
          ? [
              `darin ${rateText(group.ratePercent)} USt auf ${fmtEUR(group.netCents)} netto`,
              fmtEUR(group.vatCents),
              small,
            ]
          : [
              group.category === 'E' ? 'darin steuerfrei' : `darin ${untaxedGroupLabel(group)}`,
              fmtEUR(group.netCents),
              small,
            ],
      );
    }
  }

  // Lange Beschriftungen brechen um, statt in den Betrag zu laufen.
  const laid = rows.map(([label, value, options]) => {
    const size = options.size ?? 9.5;
    const lines = totalsLabelLines(c, label, value, options);
    return { lines, value, options, height: size + 5.5 + (lines.length - 1) * (size + 2.5) };
  });
  c.need(30 + laid.reduce((sum, row) => sum + row.height, 0));
  c.y -= 6;

  const net = data.priceMode === 'net';
  laid.forEach(({ lines, value, options, height }, index) => {
    // Der Strich steht über dem Gesamtbetrag: netto unten, brutto oben.
    if (index === (net ? laid.length - 1 : 0)) {
      c.rule(c.y + (net ? 9 : 14), labelX, RIGHT, line, 0.8);
      if (net) c.y -= 5;
    }
    const size = options.size ?? 9.5;
    lines.forEach((text, row) => c.text(text, labelX, c.y - row * (size + 2.5), options));
    c.textRight(value, RIGHT - 5, c.y, options);
    c.y -= height;
  });
  c.y -= 8;
}

function paragraph(c: Canvas, text: string, options: TextOptions = {}): void {
  const size = options.size ?? 9.5;
  for (const line of c.wrap(text, RIGHT - LEFT, options)) {
    c.need(size + 4);
    c.text(line, LEFT, c.y, options);
    c.y -= size + 3.5;
  }
}

function drawClosing(c: Canvas, data: InvoiceData, look: Look): void {
  for (const group of data.totals.groups) {
    if (group.category === 'E' && group.exemptionReason) {
      paragraph(c, group.exemptionReason);
      c.y -= 4;
    } else if (group.category === 'AE') {
      paragraph(c, group.exemptionReason ?? REVERSE_CHARGE_NOTE);
      c.y -= 4;
    }
  }
  if (data.kind === 'cancellation') {
    if (data.cancellationReason) paragraph(c, `Grund: ${data.cancellationReason}`);
    paragraph(c, 'Die genannte Rechnung ist damit vollständig aufgehoben.');
  }
  if (data.kind === 'offer') {
    if (data.validUntil) paragraph(c, `Dieses Angebot gilt bis zum ${fmtDate(data.validUntil)}.`);
  }
  if (data.kind === 'invoice') {
    // Derselbe Text wie in der XML (BT-20).
    paragraph(c, data.paymentTerms || paymentTermsText(data));
    const { seller } = data;
    if (seller.iban) {
      // GiroCode: Die Banking-App liest Empfänger, IBAN, Betrag und Rechnungsnummer ein.
      const payload = giroCodePayload({
        name: seller.ownerName || seller.name,
        iban: seller.iban,
        bic: seller.bic,
        amountCents: data.totals.grossCents,
        reference: data.number,
      });
      const code = payload ? qrMatrix(payload) : null;
      const side = 62;
      const valueX = LEFT + 96;
      // Ein langer Empfänger wird kleiner und bricht um; er endet vor dem Code.
      const valueWidth = (code ? RIGHT - 12 - side - 4 : RIGHT - 10) - 8 - valueX;
      const rows = (
        [
          ['Empfänger', seller.ownerName || seller.name],
          // In Vierergruppen, auch wenn sie kompakt gespeichert ist: So lässt sie sich abschreiben.
          ['IBAN', formatIban(seller.iban)],
          ...(seller.bic ? ([['BIC', seller.bic]] as Array<[string, string]>) : []),
          ['Verwendungszweck', data.number],
        ] as Array<[string, string]>
      ).map(([label, value]) => ({
        label,
        ...c.fit(value, valueWidth, { size: 9, bold: label === 'IBAN' }, 7.5),
      }));
      const lineCount = rows.reduce((sum, row) => sum + row.lines.length, 0);
      const height = Math.max((lineCount - 1) * 12 + 20, code ? 88 : 0);
      c.y -= 6;
      c.need(Math.max(code ? 98 : 62, height + 10));
      c.page.drawRectangle({
        x: LEFT,
        y: c.y - height + 12,
        width: RIGHT - LEFT,
        height,
        color: SOFT,
      });
      if (code) {
        const left = RIGHT - 12 - side;
        const top = c.y + 2;
        // Weißer Rand um den Code, damit die Kamera ihn vom Kasten trennt.
        c.page.drawRectangle({
          x: left - 4,
          y: top - side - 4,
          width: side + 8,
          height: side + 8,
          color: rgb(1, 1, 1),
        });
        const cell = side / code.size;
        for (let row = 0; row < code.size; row += 1) {
          for (let column = 0; column < code.size; column += 1) {
            if (!code.dark(row, column)) continue;
            c.page.drawRectangle({
              x: left + column * cell,
              y: top - (row + 1) * cell,
              // Eine Spur breiter, damit zwischen den Feldern keine hellen Linien bleiben.
              width: cell + 0.05,
              height: cell + 0.05,
              color: rgb(0, 0, 0),
            });
          }
        }
        c.textRight('Zum Bezahlen scannen', left + side + 4, top - side - 12, {
          size: 6.5,
          color: MUTED,
        });
      }
      let rowY = c.y;
      for (const { label, lines, options } of rows) {
        c.text(label, LEFT + 10, rowY, { size: 8, color: MUTED });
        lines.forEach((line, index) => c.text(line, valueX, rowY - index * 12, options));
        rowY -= lines.length * 12;
      }
      c.y -= height + 4;
    }
  }
  if (data.notes) {
    c.y -= 6;
    paragraph(c, data.notes);
  }
  // Der Gruß steht zuletzt. Angebote haben immer einen, Rechnungen nur den eigenen.
  const closing =
    data.kind === 'cancellation'
      ? ''
      : look.design?.closing?.trim() || (data.kind === 'offer' ? DEFAULT_OFFER_CLOSING : '');
  if (closing) {
    c.y -= 6;
    paragraph(c, closing);
  }
}

/** Linker Rand der Spalten in der Fußzeile. */
const FOOTER_X = [LEFT, LEFT + 175, LEFT + 320] as const;
/** Zeilen je Spalte über dem Hinweis auf die E-Rechnung. */
const FOOTER_LINES = 4;

/**
 * Die Zeilen einer Spalte der Fußzeile. Jede Angabe endet 10 Punkt vor der
 * nächsten Spalte; was länger ist, wird kleiner und bricht um. Mehr als vier
 * Zeilen passen nicht über den Hinweis; dann wird die längste Angabe gekürzt.
 */
function footerColumn(
  c: Canvas,
  entries: string[],
  width: number,
): Array<{ text: string; options: TextOptions }> {
  const parts = entries
    .filter(Boolean)
    .map((entry) => c.fit(entry, width, { size: 7, color: MUTED }, 5.5));
  let count = parts.reduce((sum, part) => sum + part.lines.length, 0);
  while (count > FOOTER_LINES) {
    const longest = parts.reduce((most, part) =>
      part.lines.length > most.lines.length ? part : most,
    );
    if (longest.lines.length < 2) break;
    longest.lines.pop();
    const last = longest.lines.length - 1;
    longest.lines[last] = c.ellipsis(longest.lines[last]!, width, longest.options);
    count -= 1;
  }
  return parts.flatMap((part) => part.lines.map((text) => ({ text, options: part.options })));
}

function drawFooters(c: Canvas, data: InvoiceData): void {
  const { seller } = data;
  const columns = [
    [seller.name, seller.street, `${seller.postalCode} ${seller.city}`.trim()],
    [seller.phone ? `Tel. ${seller.phone}` : '', seller.email ?? ''],
    [
      seller.taxNumber ? `Steuernummer ${seller.taxNumber}` : '',
      seller.vatId ? `USt-IdNr. ${seller.vatId}` : '',
      seller.iban ? `IBAN ${formatIban(seller.iban)}` : '',
    ],
  ].map((column, index) =>
    footerColumn(c, column, (FOOTER_X[index + 1] ?? RIGHT + 10) - 10 - FOOTER_X[index]!),
  );
  // Vier Zeilen rücken etwas enger zusammen, damit die letzte über dem Hinweis bleibt.
  const step = columns.some((column) => column.length > 3) ? 9 : 9.5;
  const pages = c.doc.getPages();
  pages.forEach((page, index) => {
    c.page = page;
    c.rule(70);
    columns.forEach((column, columnIndex) => {
      column.forEach((line, lineIndex) => {
        c.text(line.text, FOOTER_X[columnIndex]!, 58 - lineIndex * step, line.options);
      });
    });
    if (data.kind !== 'offer') {
      c.text(
        'Diese PDF enthält die Rechnung zusätzlich in maschinenlesbarer Form (ZUGFeRD/Factur-X, EN 16931).',
        LEFT,
        24,
        { size: 6.5, color: MUTED },
      );
    }
    if (pages.length > 1) {
      c.textRight(`Seite ${index + 1} von ${pages.length}`, RIGHT, 24, { size: 6.5, color: MUTED });
    }
  });
}

/** Erzeugt die PDF; `xml` wird bei Rechnungen und Stornobelegen eingebettet. */
export async function renderDocumentPdf(
  data: InvoiceData,
  xml: string | null,
  fonts: PdfFonts,
  createdAt: Date = new Date(),
  design: RenderDesign | null = null,
  producer?: string,
): Promise<Uint8Array> {
  const canvas = await createCanvas(fonts);
  const { doc } = canvas;
  const look = await lookOf(doc, design);

  drawHeader(canvas, data, look);
  drawAddress(canvas, data);
  drawTitle(canvas, data, look);
  drawLines(canvas, data, look);
  drawTotals(canvas, data, look);
  drawClosing(canvas, data, look);
  drawFooters(canvas, data);

  const date = new Date(Math.floor(createdAt.getTime() / 1000) * 1000);
  if (xml) await attachInvoiceXml(doc, xml, date);
  finalizePdfA(
    doc,
    {
      title: `${DOCUMENT_TITLE[data.kind]} ${data.number}`,
      author: data.seller.name,
      date,
      documentId: (await sha256Hex(`${data.seller.name}|${data.number}`)).slice(0, 32),
      ...(producer ? { producer } : {}),
    },
    xml !== null,
  );
  return doc.save({ useObjectStreams: false });
}
