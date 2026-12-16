// =============================================================================
// Leistungsnachweis als PDF (A4): die Einheiten einer Rechnung Tag für Tag, mit
// Summe je Einheit und Platz für Unterschriften. Träger verlangen ihn oft zur
// Rechnung; er nennt dasselbe Projekt und dieselbe Rechnungsnummer.
//
// Der Nachweis entsteht bei jedem Abruf neu aus dem eingefrorenen Beleg. Er ist
// keine Rechnung und trägt keine Beträge.
//
// Fachregel TX1-PRJ-003 (docs/fachregeln.md).
// =============================================================================

import { fmtDate, type IsoDate } from '../dates';
import { sha256Hex } from '../hash';
import { fmtQuantity } from '../money';
import { UNIT_SHORT, type ProjectSnapshot, type Seller, type UnitCode } from '../types';
import {
  BOTTOM,
  createCanvas,
  drawLetterhead,
  LEFT,
  MUTED,
  RIGHT,
  SOFT,
  type Canvas,
  type PdfFonts,
} from './canvas';
import { finalizePdfA } from './facturx';

export interface ServiceRecord {
  seller: Pick<Seller, 'name' | 'ownerName' | 'street' | 'postalCode' | 'city'>;
  customerName: string;
  project?: ProjectSnapshot;
  /** Nummer und Datum der Rechnung, zu der der Nachweis gehört. */
  number: string;
  issueDate: IsoDate;
  /** Die Einheiten nach Tag; `null`, wenn zu einer Position kein Tag bekannt ist. */
  rows: { date: IsoDate | null; name: string; quantity: number; unit: UnitCode }[];
  totals: { unit: UnitCode; quantity: number }[];
}

const COL_NAME = LEFT + 84;
const COL_QUANTITY = RIGHT - 8;

function drawTitle(c: Canvas, record: ServiceRecord): void {
  c.y -= 46;
  c.text('Leistungsnachweis', LEFT, c.y, { size: 18, bold: true });
  c.y -= 26;
  const rows: Array<[string, string]> = [
    ['Für', record.customerName],
    ...(record.project
      ? ([
          [
            'Projekt',
            `${record.project.label}${record.project.reference ? `, Aktenzeichen ${record.project.reference}` : ''}`,
          ],
        ] as Array<[string, string]>)
      : []),
    ['Zur Rechnung', `${record.number} vom ${fmtDate(record.issueDate)}`],
  ];
  for (const [label, value] of rows) {
    c.text(label, LEFT, c.y, { size: 9, color: MUTED });
    const lines = c.wrap(value, RIGHT - COL_NAME, { size: 10 });
    lines.forEach((line, index) =>
      c.text(line, COL_NAME, c.y - index * 13, { size: 10, bold: label !== 'Zur Rechnung' }),
    );
    c.y -= Math.max(lines.length, 1) * 13 + 2;
  }
  c.y -= 14;
}

function drawRows(c: Canvas, record: ServiceRecord): void {
  const head = () => {
    c.page.drawRectangle({ x: LEFT, y: c.y - 6, width: RIGHT - LEFT, height: 18, color: SOFT });
    c.text('TAG', LEFT + 8, c.y, { size: 7, bold: true, color: MUTED });
    c.text('LEISTUNG', COL_NAME, c.y, { size: 7, bold: true, color: MUTED });
    c.textRight('MENGE', COL_QUANTITY, c.y, { size: 7, bold: true, color: MUTED });
    c.y -= 22;
  };
  head();
  for (const row of record.rows) {
    const lines = c.wrap(row.name, COL_QUANTITY - 70 - COL_NAME, { size: 9.5 });
    const height = Math.max(lines.length, 1) * 12 + 6;
    const page = c.page;
    c.need(height + 8);
    if (c.page !== page) head();
    c.text(row.date ? fmtDate(row.date) : 'ohne Tag', LEFT + 8, c.y, {
      size: 9.5,
      ...(row.date ? {} : { color: MUTED }),
    });
    lines.forEach((line, index) => c.text(line, COL_NAME, c.y - index * 12, { size: 9.5 }));
    c.textRight(`${fmtQuantity(row.quantity)} ${UNIT_SHORT[row.unit]}`, COL_QUANTITY, c.y, {
      size: 9.5,
    });
    c.y -= height;
    c.rule(c.y + 6);
  }
}

function drawTotals(c: Canvas, record: ServiceRecord): void {
  c.need(40 + record.totals.length * 14 + 80);
  c.y -= 10;
  for (const total of record.totals) {
    c.textRight('Zusammen', COL_QUANTITY - 90, c.y, { size: 9.5, color: MUTED });
    c.textRight(`${fmtQuantity(total.quantity)} ${UNIT_SHORT[total.unit]}`, COL_QUANTITY, c.y, {
      size: 10.5,
      bold: true,
    });
    c.y -= 15;
  }
  c.y -= 48;
  const half = (RIGHT - LEFT - 40) / 2;
  c.rule(c.y, LEFT, LEFT + half);
  c.rule(c.y, RIGHT - half, RIGHT);
  c.text('Datum, Unterschrift', LEFT, c.y - 11, { size: 7.5, color: MUTED });
  c.text('Bestätigt: Datum, Unterschrift', RIGHT - half, c.y - 11, { size: 7.5, color: MUTED });
}

function drawFooters(c: Canvas, record: ServiceRecord): void {
  const pages = c.doc.getPages();
  pages.forEach((page, index) => {
    c.page = page;
    c.rule(BOTTOM - 44);
    c.text(`Leistungsnachweis zur Rechnung ${record.number}`, LEFT, BOTTOM - 58, {
      size: 6.5,
      color: MUTED,
    });
    if (pages.length > 1) {
      c.textRight(`Seite ${index + 1} von ${pages.length}`, RIGHT, BOTTOM - 58, {
        size: 6.5,
        color: MUTED,
      });
    }
  });
}

export async function renderServiceRecordPdf(
  record: ServiceRecord,
  fonts: PdfFonts,
  createdAt: Date = new Date(),
  producer?: string,
): Promise<Uint8Array> {
  const canvas = await createCanvas(fonts);
  drawLetterhead(canvas, record.seller);
  drawTitle(canvas, record);
  drawRows(canvas, record);
  drawTotals(canvas, record);
  drawFooters(canvas, record);
  finalizePdfA(
    canvas.doc,
    {
      title: `Leistungsnachweis zur Rechnung ${record.number}`,
      author: record.seller.name,
      date: new Date(Math.floor(createdAt.getTime() / 1000) * 1000),
      documentId: (await sha256Hex(`${record.seller.name}|nachweis|${record.number}`)).slice(0, 32),
      ...(producer ? { producer } : {}),
    },
    false,
  );
  return canvas.doc.save({ useObjectStreams: false });
}
