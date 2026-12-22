// =============================================================================
// Monatslauf: was jeden Monat gleich berechnet wird, und die Rechnungen eines
// Monats auf einen Schlag (./monthly-service.ts).
//
// Eine Serie ist eine Rechnung, die sich jeden Monat wiederholt, etwa die
// Pauschale für ein Pensionspferd. Aus ihr entsteht je Monat ein Entwurf über
// den ganzen Monat; ausgestellt wird er wie jeder andere Entwurf von der
// Nutzerin selbst.
//
// Fachregel TX1-MON-001 (docs/fachregeln.md).
// =============================================================================

import { addDays, isPlausibleDate, type IsoDate } from './dates';
import type { Document, PriceMode } from './types';

/** Ein Monat als „2026-11". */
export type Month = string;

export interface InvoiceSeries {
  id: string;
  customerId: string;
  /** Projekt des Kunden, falls er Projekte hat. */
  projectId?: string;
  /**
   * `unitPriceCents`: ein eigener Preis aus der Rechnung, aus der die Serie
   * entstand. Ohne ihn folgt die Position dem Preis des Katalogs.
   */
  lines: { catalogItemId: string; quantity: number; unitPriceCents?: number }[];
  /**
   * In welchem Preismodus die eigenen Preise stehen: der der Rechnung, aus der
   * die Serie entstand. Ist der Kunde inzwischen anders eingeordnet, rechnet der
   * Monatslauf sie um. Ältere Serien ohne Angabe bleiben, wie sie sind.
   */
  priceMode?: PriceMode;
  /** Der letzte Monat, für den schon ein Entwurf angelegt wurde. */
  lastMonth?: Month;
  createdAt: string;
}

export const MAX_SERIES = 60;

/** Ein Monat „JJJJ-MM", den es gibt, in denselben Jahren wie `isPlausibleDate`. */
export const isMonth = (value: unknown): value is Month =>
  typeof value === 'string' && value.length === 7 && isPlausibleDate(`${value}-01`);

export const monthOf = (date: IsoDate): Month => date.slice(0, 7);
export const monthStart = (month: Month): IsoDate => `${month}-01`;

export function addMonths(month: Month, count: number): Month {
  const [year, index] = month.split('-').map(Number) as [number, number];
  const total = year * 12 + (index - 1) + count;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export const monthEnd = (month: Month): IsoDate => addDays(monthStart(addMonths(month, 1)), -1);

/** „Oktober 2026" */
export function monthLabel(month: Month): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/**
 * Der Monat, der gerade abzurechnen ist: bis zum 24. der vergangene, ab dem 25.
 * der laufende. So steht der Monatslauf kurz vor dem Monatsende bereit und
 * bleibt es die ersten Wochen danach.
 */
export function runMonthOf(today: IsoDate): Month {
  const current = monthOf(today);
  return Number(today.slice(8, 10)) >= 25 ? current : addMonths(current, -1);
}

/** Braucht die Serie für diesen Monat noch einen Entwurf? */
export const seriesDue = (series: InvoiceSeries, month: Month): boolean =>
  (series.lastMonth ?? '') < month;

/**
 * Höchstens so viele Monate legt „Vorbereiten" je Serie auf einmal an. Was
 * darüber hinaus fehlt, bleibt offen und kommt beim nächsten Mal dran.
 */
export const MAX_CATCH_UP = 12;

/**
 * So viele Entwürfe, Rechnungen oder E-Mails erledigt ein Aufruf des
 * Monatslaufs. Was darüber hinaus ansteht, nennt das Ergebnis (`remaining`),
 * und die Oberfläche ruft damit noch einmal auf. Eine Host-Anwendung kann einen
 * Aufruf in einer einzigen Transaktion mit Zeitgrenze ausführen; mit PDF und
 * E-Rechnung kostet jede Rechnung dort einige hundert Millisekunden.
 */
export const RUN_BLOCK = 10;

/** So viele Belege nimmt ein Aufruf des Monatslaufs höchstens entgegen. */
export const MAX_RUN_IDS = 200;

/**
 * Die Monate bis einschließlich `month`, für die der Serie noch ein Entwurf
 * fehlt, der älteste zuerst. Der Monatslauf holt sie der Reihe nach nach,
 * damit kein Monat still verloren geht. Ohne vermerkten Monat nur `month`.
 */
export function seriesMonths(series: InvoiceSeries, month: Month): Month[] {
  if (!seriesDue(series, month)) return [];
  if (!isMonth(series.lastMonth)) return [month];
  const months: Month[] = [];
  for (let next = addMonths(series.lastMonth, 1); next <= month; next = addMonths(next, 1))
    months.push(next);
  return months;
}

/**
 * Rechnungen und Entwürfe, die `month` für die Serie schon berechnen, etwa weil
 * die Nutzerin den Monat selbst geschrieben hat: gleicher Kunde, gleiches
 * Projekt, nicht storniert, mit einer Leistung der Serie, und die Leistung
 * liegt ganz oder teilweise in dem Monat (ohne Leistungsdatum zählt das
 * Rechnungsdatum). Eine Rechnung über anderes, etwa die Stunden aus der
 * Tagesfrage, zählt nicht.
 */
export function billedIn(
  series: InvoiceSeries,
  month: Month,
  documents: readonly Document[],
): Document[] {
  const items = new Set(series.lines.map((line) => line.catalogItemId));
  const start = monthStart(month);
  const end = monthEnd(month);
  return documents.filter((doc) => {
    if (
      doc.kind !== 'invoice' ||
      !(doc.status === 'draft' || doc.status === 'open' || doc.status === 'paid')
    ) {
      return false;
    }
    if (doc.customerId !== series.customerId || (doc.projectId ?? '') !== (series.projectId ?? ''))
      return false;
    if (!doc.lines.some((line) => !!line.catalogItemId && items.has(line.catalogItemId)))
      return false;
    const from = doc.servicePeriod?.start ?? doc.serviceDate ?? doc.issueDate;
    const to = doc.servicePeriod?.end ?? doc.serviceDate ?? doc.issueDate;
    return from <= end && to >= start;
  });
}

/** Der älteste Monat bis `month`, der einer der Serien fehlt; sonst `month`. */
export function oldestMissing(series: readonly InvoiceSeries[], month: Month): Month {
  return series.reduce((oldest, entry) => {
    const first = seriesMonths(entry, month)[0];
    return first && first < oldest ? first : oldest;
  }, month);
}

/** „Oktober 2026", „September bis Oktober 2026" oder „Dezember 2026 bis Januar 2027". */
export function monthSpanLabel(from: Month, to: Month): string {
  if (from >= to) return monthLabel(to);
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${monthLabel(from)} bis ${monthLabel(to)}`;
  const name = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long' }).format(
    new Date(`${from}-01T00:00:00Z`),
  );
  return `${name} bis ${monthLabel(to)}`;
}
