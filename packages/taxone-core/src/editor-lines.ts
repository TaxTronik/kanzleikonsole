// =============================================================================
// Positionen eines Entwurfs im Abgleich mit dem Leistungskatalog.
//
// Läuft auch im Browser (./client.ts): keine Speicher- oder XML-Abhängigkeit.
// Fachregel TX1-KAT-001: Beim Ausstellen gilt die Steuer in der Fassung des
// Katalogs. Was eine Ansicht von einem Entwurf zeigt, rechnet deshalb schon
// so, wie er heute ausgestellt würde.
// =============================================================================

import { isIsoDate, type IsoDate } from './dates';
import { customPriceInMode, priceInMode } from './pricing';
import type { CatalogItem, DocumentLine, PriceMode, UnitCode, VatTreatment } from './types';

/** Meldung, wenn ein Steuersatz mehr als zwei Nachkommastellen hat (TX1-KAT-001). */
export const RATE_DECIMALS_MESSAGE =
  'Bitte den Steuersatz mit höchstens zwei Nachkommastellen eingeben.';

/**
 * Ob ein Steuersatz höchstens zwei Nachkommastellen hat. Die E-Rechnung weist
 * ihn so aus (RateApplicablePercent); mit mehr Stellen rechnete der Beleg mit
 * einem anderen Satz, als die XML nennt, und 0,001 % würde dort zu 0.00.
 */
export function rateHasTwoDecimals(ratePercent: number): boolean {
  return (
    Number.isFinite(ratePercent) &&
    Math.abs(ratePercent * 100 - Math.round(ratePercent * 100)) < 1e-9
  );
}

/**
 * Ob eine steuerliche Behandlung vollständig festgelegt ist. Ein
 * steuerpflichtiger Satz liegt über 0 und höchstens bei 100 %, mit höchstens
 * zwei Nachkommastellen: Die E-Rechnung weist ihn als Kategorie S aus, und die
 * verlangt einen Satz über null (TX1-KAT-001). Ein Nullsatz ist keine Befreiung
 * und hier nicht vorgesehen.
 */
export function vatComplete(vat: VatTreatment | null | undefined): vat is VatTreatment {
  if (!vat) return false;
  if (vat.kind === 'taxable') {
    return (
      Number.isFinite(vat.ratePercent) &&
      vat.ratePercent > 0 &&
      vat.ratePercent <= 100 &&
      rateHasTwoDecimals(vat.ratePercent)
    );
  }
  return vat.reason.trim().length > 0;
}

/** Ob zwei steuerliche Behandlungen gleich sind: derselbe Satz oder dieselbe Befreiung. */
export function sameVat(a: VatTreatment, b: VatTreatment): boolean {
  if (a.kind === 'taxable') return b.kind === 'taxable' && a.ratePercent === b.ratePercent;
  if (b.kind !== 'exempt') return false;
  return a.reason === b.reason && (a.ustg4No ?? null) === (b.ustg4No ?? null);
}

/**
 * Die Positionen so, wie sie heute ausgestellt würden: Eine Leistung aus dem
 * Katalog bringt ihre heutige Steuer mit. Legt der Katalog gerade keine fest,
 * bleibt die der Position; die Prüfung meldet das als Fehler (TX1-PFL-001 Nr. 8).
 * Auch eine Leistung, die nicht mehr im Angebot ist, zählt mit.
 */
export function linesAtCatalog(
  lines: readonly DocumentLine[],
  catalog: readonly CatalogItem[],
): DocumentLine[] {
  return lines.map((line) => {
    const item = line.catalogItemId
      ? catalog.find((entry) => entry.id === line.catalogItemId)
      : undefined;
    return item && vatComplete(item.vat) && !sameVat(item.vat, line.vat)
      ? { ...line, vat: item.vat }
      : line;
  });
}

// ----- Tag einer Position ---------------------------------------------------------

/** „am 16.11.2026": So schreibt die Tagesfrage den Tag in den Text einer Position. */
const DAY_IN_TEXT = /am (\d{2})\.(\d{2})\.(\d{4})/;
/** Derselbe Tag am Ende des Texts, allein oder hinter einem Komma. */
const DAY_AT_END = /(?:^|,\s*)am \d{2}\.\d{2}\.\d{4}$/;

/** Der Tag im Text einer Position („am 16.11.2026"), wenn dort einer steht. */
export function dateInText(text: string | undefined): IsoDate | null {
  const match = DAY_IN_TEXT.exec(text ?? '');
  const date = match ? `${match[3]}-${match[2]}-${match[1]}` : '';
  return isIsoDate(date) ? date : null;
}

/**
 * Der Tag einer Position: ihr Feld `date` oder, bei älteren Positionen aus der
 * Tagesfrage, der Tag im Text (TX1-PRJ-003). `null`, wenn sie keinen trägt.
 */
export function lineDay(line: {
  date?: IsoDate | undefined;
  description?: string | undefined;
}): IsoDate | null {
  return line.date ?? dateInText(line.description);
}

/**
 * Der Text einer Position ohne den Tag, den die Tagesfrage angehängt hat
 * („Fördereinheit, am 03.02.2027" wird „Fördereinheit"). Ein Tag mitten im
 * Text bleibt: Den hat jemand selbst so geschrieben.
 */
export function textWithoutDay(text: string | undefined): string {
  return (text ?? '').replace(DAY_AT_END, '').trim();
}

/**
 * Ein Tipp auf eine Leistung im Editor: welche Position um eins wächst. Das ist
 * nur die eine Position dieser Leistung, wenn sie keinen Tag trägt. Sonst
 * (`null`) kommt eine neue Position dazu: In einem Sammelentwurf der Tagesfrage
 * steht jede Einheit mit ihrem Tag für sich, und der Leistungsnachweis zählt
 * sie Tag für Tag (TX1-PRJ-003). Aus einer Einheit am 04.01. dürfen nicht
 * still zwei werden.
 */
export function lineToIncrease<
  T extends {
    catalogItemId: string | null;
    date?: IsoDate | undefined;
    description?: string | undefined;
  },
>(lines: readonly T[], catalogItemId: string): T | null {
  const same = lines.filter((line) => line.catalogItemId === catalogItemId);
  return same.length === 1 && !lineDay(same[0]!) ? same[0]! : null;
}

/** Wie viel von einer Leistung auf dem Beleg steht, über alle ihre Positionen. */
export function quantityOfItem(
  lines: readonly { catalogItemId: string | null; quantity: number }[],
  catalogItemId: string,
): number {
  const sum = lines.reduce(
    (total, line) => (line.catalogItemId === catalogItemId ? total + line.quantity : total),
    0,
  );
  return Math.round(sum * 1000) / 1000;
}

/** Eine Position als Eingabe für `saveDraft` (siehe `draftLineInput`). */
export interface DraftLineInput {
  id: string;
  catalogItemId: string | null;
  quantity: number;
  unitPriceCents: number;
  description: string;
  date?: IsoDate;
  /** Nur bei freien Positionen ohne Katalogbezug: */
  name?: string;
  unit?: UnitCode;
  vat?: VatTreatment;
  businessUnitId?: string;
}

/**
 * Eine gespeicherte Position als Eingabe für `saveDraft`, so dass erneutes
 * Speichern sie unverändert lässt: mit Kennung, Preis, Text und Tag. Eine freie
 * Position trägt Bezeichnung, Einheit, Steuer und Betrieb selbst mit; ohne sie
 * ginge sie beim Speichern verloren. Ein leerer Text bleibt leer und wird nicht
 * durch den Text der Leistung ersetzt.
 */
export function draftLineInput(line: DocumentLine): DraftLineInput {
  return {
    id: line.id,
    catalogItemId: line.catalogItemId,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    description: line.description ?? '',
    ...(line.date ? { date: line.date } : {}),
    ...(line.catalogItemId
      ? {}
      : { name: line.name, unit: line.unit, vat: line.vat, businessUnitId: line.businessUnitId }),
  };
}

// ----- Positionen des Beleg-Editors ---------------------------------------------

/** Eine Position aus dem Katalog, wie der Beleg-Editor sie hält. */
export interface EditorLine {
  /** Schlüssel im Editor; unter ihm führen Vorschau und Prüfung die Position. */
  key: string;
  /** Kennung der gespeicherten Position, sobald es sie gibt. */
  id?: string | undefined;
  catalogItemId: string;
  quantity: number;
  /** Nur gesetzt, wenn der Preis vom Katalog abweicht. */
  customPriceCents?: number | undefined;
  /** Der Text im Feld, wie getippt. Auch bei zugeklappter Anmerkung steht er auf dem Beleg. */
  description: string;
  /** Tag der Leistung dieser Position, etwa aus der Tagesfrage (TX1-PRJ-003). */
  date?: IsoDate | undefined;
}

/** Eine Position des Editors als Eingabe für `saveDraft`. */
export interface EditorLineInput {
  id?: string;
  catalogItemId: string;
  quantity: number;
  /** Nur bei einem eigenen Preis; sonst gilt der Katalogpreis. */
  unitPriceCents?: number;
  /** Immer gesetzt: '' nimmt den Text bewusst heraus, statt den Standardtext der Leistung zu holen. */
  description: string;
  date?: IsoDate;
}

/**
 * Eine Position des Editors als Eingabe für `saveDraft`: genau der Text, den die
 * Vorschau zeigt (getrimmt). Ein geleertes Feld nimmt den Text heraus; `saveDraft`
 * ersetzt '' nicht durch den Standardtext der Leistung. Ob die Anmerkung
 * aufgeklappt ist, spielt keine Rolle: Zuklappen blendet das Feld nur aus.
 */
export function editorLineInput(line: EditorLine): EditorLineInput {
  return {
    ...(line.id ? { id: line.id } : {}),
    catalogItemId: line.catalogItemId,
    quantity: line.quantity,
    ...(line.customPriceCents !== undefined ? { unitPriceCents: line.customPriceCents } : {}),
    description: line.description.trim(),
    ...(line.date ? { date: line.date } : {}),
  };
}

/**
 * Eine Position des Editors, einmal für Vorschau und Prüfung (`preview`) und
 * einmal als Eingabe für `saveDraft` (`input`), mit demselben Text: getrimmt,
 * in der Vorschau nur, wenn er nicht leer ist (so speichert ihn auch `saveDraft`).
 *
 * Die Vorschau rechnet mit der Steuer des Katalogs (TX1-KAT-001). Legt der
 * Katalog gerade keine fest, zählt die bisherige der Position (`fallbackVat`),
 * und die Prüfung meldet das als Fehler (TX1-PFL-001 Nr. 8). Gibt es keine von
 * beiden, fehlt die Position in der Vorschau (`preview: null`); `saveDraft`
 * sagt dann, was fehlt.
 */
export function editorLineOut(
  line: EditorLine,
  item: CatalogItem,
  opts: { priceMode: PriceMode; fallbackVat?: VatTreatment | null | undefined },
): { preview: DocumentLine | null; input: EditorLineInput } {
  const input = editorLineInput(line);
  const vat = vatComplete(item.vat) ? item.vat : (opts.fallbackVat ?? item.vat);
  const preview: DocumentLine | null = vat
    ? {
        id: line.key,
        catalogItemId: item.id,
        businessUnitId: item.businessUnitId,
        name: item.name,
        ...(input.description ? { description: input.description } : {}),
        ...(line.date ? { date: line.date } : {}),
        quantity: line.quantity,
        unit: item.unit,
        unitPriceCents: line.customPriceCents ?? priceInMode(item, opts.priceMode),
        vat,
      }
    : null;
  return { preview, input };
}

/** Positionen des Editors nach einem Wechsel des Preismodus. */
export interface PricedLines<T extends EditorLine> {
  lines: T[];
  freeLines: DocumentLine[];
  /** Neuer Betrag je umgerechneter Position, nach `key` oder Kennung: zum Prüfen anzeigen. */
  converted: Record<string, number>;
}

/**
 * Rechnet eigene Preise und freie Positionen von einem Preismodus in einen
 * anderen um (TX1-KAT-003). Der einzige Weg dafür im Editor: beim Öffnen eines
 * Belegs, dessen Kunde inzwischen anders eingeordnet ist, beim Zurückholen eines
 * angefangenen Stands und beim Wechsel des Kunden. Ohne Umrechnung hieße
 * derselbe Betrag still etwas anderes (aus 119,00 mit Steuer würden 119,00
 * ohne). Ergibt sie den Katalogpreis, trägt die Position keinen eigenen mehr.
 * Legt der Katalog gerade keine Steuer fest, zählt die der gespeicherten Position
 * (`saved`), wie in `editorLineOut`.
 */
export function linesInPriceMode<T extends EditorLine>(
  { lines, freeLines }: { lines: readonly T[]; freeLines: readonly DocumentLine[] },
  catalog: readonly CatalogItem[],
  from: PriceMode,
  to: PriceMode,
  saved: readonly DocumentLine[] = [],
): PricedLines<T> {
  const converted: Record<string, number> = {};
  if (from === to) return { lines: [...lines], freeLines: [...freeLines], converted };
  return {
    lines: lines.map((line) => {
      if (line.customPriceCents === undefined) return line;
      const item = catalog.find((entry) => entry.id === line.catalogItemId);
      const vat = vatComplete(item?.vat)
        ? item.vat
        : (saved.find((entry) => entry.id === line.id)?.vat ?? null);
      const cents = item ? customPriceInMode(line.customPriceCents, { vat }, from, to) : undefined;
      if (cents !== undefined && cents !== line.customPriceCents) converted[line.key] = cents;
      // Ohne Leistung im Katalog lässt sich nichts umrechnen; der eigene Preis fällt weg.
      const own = item && cents !== priceInMode(item, to) ? cents : undefined;
      const { customPriceCents: _dropped, ...rest } = line;
      return (own === undefined ? rest : { ...rest, customPriceCents: own }) as T;
    }),
    freeLines: freeLines.map((line) => {
      const cents = customPriceInMode(line.unitPriceCents, line, from, to);
      if (cents === line.unitPriceCents) return line;
      converted[line.id] = cents;
      return { ...line, unitPriceCents: cents };
    }),
    converted,
  };
}
