// =============================================================================
// Fahrtkostenabrechnung als PDF (A4): ein Eigenbeleg über die Fahrten eines
// Zeitraums mit Strecke, Anlass, Kilometern und Betrag je Fahrt, Zwischensummen
// je Betrieb und der Gesamtsumme.
// =============================================================================

import { fmtDate } from '../dates';
import { sha256Hex } from '../hash';
import { fmtEUR } from '../money';
import { fmtKm, fmtRate, type TravelStatement, type TravelStatementTrip } from '../travel';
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

const COL_ROUTE = LEFT + 64;
const COL_KM = RIGHT - 84;
const ROUTE_WIDTH = COL_KM - 62 - COL_ROUTE;

function drawTitle(c: Canvas, statement: TravelStatement): void {
  c.y -= 46;
  c.text('Fahrtkostenabrechnung', LEFT, c.y, { size: 18, bold: true });
  c.textRight(statement.number, RIGHT, c.y, { size: 12, bold: true });
  c.y -= 26;
  const { period } = statement;
  const rows: Array<[string, string]> = [
    ['Abgerechnet am', fmtDate(statement.issueDate)],
    [
      'Fahrten',
      period.start === period.end
        ? `am ${fmtDate(period.start)}`
        : `vom ${fmtDate(period.start)} bis ${fmtDate(period.end)}`,
    ],
    ['Kilometersatz', fmtRate(statement.rateCentsPerKm)],
  ];
  for (const [label, value] of rows) {
    c.text(label, LEFT, c.y, { size: 9, color: MUTED });
    c.text(value, LEFT + 92, c.y, { size: 9 });
    c.y -= 13;
  }
  c.y -= 12;
}

function drawTableHead(c: Canvas): void {
  c.page.drawRectangle({
    x: LEFT - 6,
    y: c.y - 6,
    width: RIGHT - LEFT + 12,
    height: 20,
    color: SOFT,
  });
  const head = { size: 7.5, bold: true, color: MUTED } as const;
  c.text('DATUM', LEFT, c.y, head);
  c.text('STRECKE UND ANLASS', COL_ROUTE, c.y, head);
  c.textRight('KILOMETER', COL_KM, c.y, head);
  c.textRight('BETRAG', RIGHT, c.y, head);
  c.y -= 22;
}

/** Sorgt für Platz; nach einem Seitenwechsel steht der Tabellenkopf erneut. */
function need(c: Canvas, height: number): void {
  const before = c.page;
  c.need(height);
  if (c.page !== before) drawTableHead(c);
}

function drawTrip(c: Canvas, trip: TravelStatementTrip): void {
  const route = `${trip.from.name} – ${trip.to.name}${trip.roundTrip ? ' und zurück' : ''}`;
  const routeLines = c.wrap(route, ROUTE_WIDTH, { size: 9.5 });
  const purposeLines = c.wrap(trip.purpose, ROUTE_WIDTH, { size: 8.5 });
  const addressLines = trip.to.address
    ? c.wrap(`Ziel: ${trip.to.address}`, ROUTE_WIDTH, { size: 7.5 })
    : [];
  const height = routeLines.length * 12 + purposeLines.length * 11 + addressLines.length * 10 + 9;
  need(c, height);

  c.text(fmtDate(trip.date), LEFT, c.y, { size: 9.5 });
  c.textRight(fmtKm(trip.meters), COL_KM, c.y, { size: 9.5 });
  c.textRight(fmtEUR(trip.amountCents), RIGHT, c.y, { size: 9.5 });
  for (const line of routeLines) {
    c.text(line, COL_ROUTE, c.y, { size: 9.5 });
    c.y -= 12;
  }
  for (const line of purposeLines) {
    c.text(line, COL_ROUTE, c.y, { size: 8.5, color: MUTED });
    c.y -= 11;
  }
  for (const line of addressLines) {
    c.text(line, COL_ROUTE, c.y, { size: 7.5, color: MUTED });
    c.y -= 10;
  }
  c.y -= 3;
  c.rule(c.y + 4);
  c.y -= 6;
}

function drawTrips(c: Canvas, statement: TravelStatement): void {
  drawTableHead(c);
  const several = statement.groups.length > 1;
  for (const group of statement.groups) {
    if (several) {
      need(c, 40);
      c.text(group.name, LEFT, c.y, { size: 9.5, bold: true });
      c.y -= 16;
    }
    for (const trip of statement.trips.filter(
      (entry) => entry.businessUnitId === group.businessUnitId,
    )) {
      drawTrip(c, trip);
    }
    if (several) {
      need(c, 24);
      c.text(`Summe ${group.name}`, COL_ROUTE, c.y, { size: 9, color: MUTED });
      c.textRight(fmtKm(group.meters), COL_KM, c.y, { size: 9, bold: true });
      c.textRight(fmtEUR(group.amountCents), RIGHT, c.y, { size: 9, bold: true });
      c.y -= 22;
    }
  }
}

function drawTotals(c: Canvas, statement: TravelStatement): void {
  c.need(120);
  c.y -= 6;
  const left = RIGHT - 232;
  c.page.drawRectangle({
    x: left - 12,
    y: c.y - 34,
    width: RIGHT - left + 18,
    height: 52,
    color: SOFT,
  });
  c.text('Gefahrene Kilometer', left, c.y, { size: 9.5, color: MUTED });
  c.textRight(fmtKm(statement.meters), RIGHT, c.y, { size: 9.5 });
  c.y -= 20;
  c.text('Fahrtkosten', left, c.y, { size: 11.5, bold: true });
  c.textRight(fmtEUR(statement.amountCents), RIGHT, c.y, { size: 11.5, bold: true });
  c.y -= 44;

  const note =
    'Eigenbeleg über die aufgeführten Fahrten. Abgerechnet werden die gefahrenen Kilometer ' +
    'zum genannten Kilometersatz.';
  for (const line of c.wrap(note, RIGHT - LEFT, { size: 8.5 })) {
    c.text(line, LEFT, c.y, { size: 8.5, color: MUTED });
    c.y -= 11.5;
  }
  c.y -= 34;
  c.rule(c.y, LEFT, LEFT + 200);
  c.text('Datum, Unterschrift', LEFT, c.y - 11, { size: 7.5, color: MUTED });
}

function drawFooters(c: Canvas, statement: TravelStatement): void {
  const pages = c.doc.getPages();
  pages.forEach((page, index) => {
    c.page = page;
    c.rule(BOTTOM - 44);
    c.text(
      `Fahrtkostenabrechnung ${statement.number} · Prüfsumme ${statement.contentHash.slice(0, 16)}`,
      LEFT,
      BOTTOM - 58,
      { size: 6.5, color: MUTED },
    );
    if (pages.length > 1) {
      c.textRight(`Seite ${index + 1} von ${pages.length}`, RIGHT, BOTTOM - 58, {
        size: 6.5,
        color: MUTED,
      });
    }
  });
}

export async function renderTravelStatementPdf(
  statement: TravelStatement,
  fonts: PdfFonts,
  createdAt: Date = new Date(),
  producer?: string,
): Promise<Uint8Array> {
  const canvas = await createCanvas(fonts);
  drawLetterhead(canvas, statement.seller);
  drawTitle(canvas, statement);
  drawTrips(canvas, statement);
  drawTotals(canvas, statement);
  drawFooters(canvas, statement);

  const date = new Date(Math.floor(createdAt.getTime() / 1000) * 1000);
  finalizePdfA(
    canvas.doc,
    {
      title: `Fahrtkostenabrechnung ${statement.number}`,
      author: statement.seller.name,
      date,
      documentId: (await sha256Hex(`${statement.seller.name}|${statement.number}`)).slice(0, 32),
      ...(producer ? { producer } : {}),
    },
    false,
  );
  return canvas.doc.save({ useObjectStreams: false });
}
