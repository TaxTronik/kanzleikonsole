// =============================================================================
// Fahrten: Orte, Entfernungen, einzelne Fahrten und ihre Abrechnung.
//
// Leitgedanke wie im übrigen Fachmodell: Die Person, die Fahrten einträgt,
// trifft keine steuerliche Entscheidung. Sie wählt Start und Ziel und nennt den
// Anlass. Den Kilometersatz legt die betreuende Stelle fest; ohne ihn lassen
// sich Fahrten eintragen, aber nicht abrechnen.
//
// Entfernungen stehen in Metern, einmal je Ortspaar und für beide Richtungen.
// Eine Fahrt übernimmt Orte und Strecke als Kopie, damit spätere Änderungen an
// einem Ort keine eingetragene Fahrt verändern.
// =============================================================================

import type { IsoDate } from './dates';
import { roundHalfAway, type Cents } from './money';

/** Ein Standort, wie ihn das Handy meldet. */
export interface GeoPoint {
  lat: number;
  lon: number;
  /** Genauigkeit in Metern; fehlt sie, gilt der Punkt als genau. */
  accuracy?: number;
}

/** Gespeicherter Ort: Start oder Ziel einer Fahrt. */
export interface Place {
  id: string;
  name: string;
  /**
   * Wo der Ort liegt. taxone merkt es sich, wenn die Nutzerin dort „Losfahren"
   * oder „Angekommen" tippt, und erkennt den Ort daran wieder.
   */
  position?: GeoPoint;
  /** Anschrift als freier Text, z. B. „Hauptstraße 5, 12345 Musterdorf". */
  address?: string;
  /** Der Ort, an dem die meisten Fahrten beginnen. Höchstens einer. */
  isBase?: boolean;
  archived?: boolean;
}

/**
 * Laufende Fahrt: was taxone zwischen „Losfahren" und „Angekommen" festhält.
 * Nur der Anfang, keine Spur. Mit der Ankunft, dem Verwerfen oder einer von
 * Hand eingetragenen Fahrt, die sie beendet, ist sie weg.
 */
export interface Drive {
  startedAt: string;
  /** Der Ort, an dem sie losgefahren ist, wenn taxone ihn erkannt hat. */
  fromPlaceId: string | null;
  fromPosition?: GeoPoint;
}

/** So nah muss ein Standort an einem gespeicherten Ort liegen, um als dieser Ort zu gelten. */
export const PLACE_RADIUS_METERS = 250;
/** Ungenauere Standorte ordnet taxone keinem Ort zu. */
export const MAX_MATCH_ACCURACY_METERS = 1000;
/** Nur so genaue Standorte merkt sich taxone an einem Ort. */
export const MAX_LEARN_ACCURACY_METERS = 200;
/** Nach so vielen Stunden gilt eine laufende Fahrt als vergessen. */
export const DRIVE_STALE_HOURS = 12;

/**
 * Ob „Losfahren" so lange zurückliegt, dass die Fahrt vergessen sein muss. Der
 * Standort beim späten „Angekommen" sagt dann nichts mehr über das Ziel.
 */
export function driveIsStale(startedAt: string, now: string | Date): boolean {
  return new Date(now).getTime() - new Date(startedAt).getTime() > DRIVE_STALE_HOURS * 3_600_000;
}

/** Luftlinie zwischen zwei Standorten in Metern. */
export function metersBetween(a: GeoPoint, b: GeoPoint): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * Der gespeicherte Ort, an dem ein Standort liegt: der nächste innerhalb des
 * Umkreises. Die gemeldete Ungenauigkeit weitet den Umkreis; ein sehr ungenauer
 * Standort passt zu keinem Ort.
 */
export function placeAt(
  places: readonly Place[],
  point: GeoPoint | null | undefined,
): Place | null {
  if (!point || (point.accuracy ?? 0) > MAX_MATCH_ACCURACY_METERS) return null;
  const reach = PLACE_RADIUS_METERS + Math.min(point.accuracy ?? 0, PLACE_RADIUS_METERS);
  let best: { place: Place; meters: number } | null = null;
  for (const place of places) {
    if (place.archived || !place.position) continue;
    const meters = metersBetween(place.position, point);
    if (meters <= reach && (!best || meters < best.meters)) best = { place, meters };
  }
  return best?.place ?? null;
}

/** Einfache Strecke zwischen zwei Orten; gilt in beide Richtungen. */
export interface PlaceDistance {
  /** Kennungen der beiden Orte, aufsteigend sortiert. */
  placeIds: [string, string];
  meters: number;
  /** manual: eingegeben. lookup: von einem Streckendienst ermittelt. */
  source: 'manual' | 'lookup';
  updatedAt: string;
}

export interface PlaceSnapshot {
  name: string;
  address?: string;
}

export interface Trip {
  id: string;
  date: IsoDate;
  businessUnitId: string;
  fromPlaceId: string;
  toPlaceId: string;
  /** Orte, wie sie am Tag des Eintrags hießen. */
  from: PlaceSnapshot;
  to: PlaceSnapshot;
  roundTrip: boolean;
  /** Einfache Strecke in Metern. */
  oneWayMeters: number;
  /** Gefahrene Strecke in Metern; bei Hin- und Rückfahrt das Doppelte. */
  meters: number;
  /** Anlass der Fahrt in eigenen Worten. */
  purpose: string;
  /** Gesetzt, sobald die Fahrt abgerechnet ist. Danach ist sie unveränderlich. */
  statementId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TravelStatementTrip {
  id: string;
  date: IsoDate;
  businessUnitId: string;
  from: PlaceSnapshot;
  to: PlaceSnapshot;
  roundTrip: boolean;
  meters: number;
  purpose: string;
  amountCents: Cents;
  /** Wann die Fahrt eingetragen wurde. */
  recordedAt: string;
}

export interface TravelStatementGroup {
  businessUnitId: string;
  name: string;
  trips: number;
  meters: number;
  amountCents: Cents;
}

/**
 * Fahrtkostenabrechnung: ein Eigenbeleg über alle Fahrten eines Zeitraums. Mit
 * dem Ausstellen erhält sie eine Nummer und ist unveränderlich.
 */
export interface TravelStatement {
  id: string;
  number: string;
  issuedAt: string;
  issueDate: IsoDate;
  period: { start: IsoDate; end: IsoDate };
  /** Kilometersatz in Cent, wie ihn die betreuende Stelle festgelegt hat. */
  rateCentsPerKm: number;
  seller: { name: string; ownerName?: string; street: string; postalCode: string; city: string };
  trips: TravelStatementTrip[];
  /** Zwischensummen je Betrieb, weil jeder Betrieb eigene Aufzeichnungen führt. */
  groups: TravelStatementGroup[];
  meters: number;
  amountCents: Cents;
  contentHash: string;
}

/** Größte einfache Strecke, die sich eintragen lässt (2.000 km). */
export const MAX_ONE_WAY_METERS = 2_000_000;

/** Schlüssel eines Ortspaars, unabhängig von der Richtung. */
export function pairOf(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function distanceBetween(
  distances: readonly PlaceDistance[],
  a: string,
  b: string,
): PlaceDistance | null {
  const [first, second] = pairOf(a, b);
  return (
    distances.find((entry) => entry.placeIds[0] === first && entry.placeIds[1] === second) ?? null
  );
}

/** Betrag einer Fahrt: gefahrene Kilometer mal Kilometersatz, kaufmännisch gerundet. */
export function tripAmountCents(meters: number, rateCentsPerKm: number): Cents {
  return roundHalfAway((meters * rateCentsPerKm) / 1000);
}

/** Strecken werden auf 100 Meter genau geführt. */
export function roundMeters(meters: number): number {
  return Math.round(meters / 100) * 100;
}

const km = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** „12,4 km" */
export function fmtKm(meters: number): string {
  return `${km.format(meters / 1000)} km`;
}

/** „12,4" für Eingabefelder. */
export function kmInputValue(meters: number): string {
  return String(meters / 1000).replace('.', ',');
}

/**
 * Liest eine Kilometerangabe wie „12", „12,4" oder „12.4" und gibt Meter
 * zurück. `null`, wenn die Eingabe keine Strecke zwischen 0,1 und 2.000 km ist.
 */
export function parseKm(input: string): number | null {
  const cleaned = input.replace(/km/i, '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,4}(\.\d)?$/.test(cleaned)) return null;
  const meters = Math.round(Number(cleaned) * 10) * 100;
  return meters > 0 && meters <= MAX_ONE_WAY_METERS ? meters : null;
}

/** Kilometersatz als Text: „0,30 € je km". */
export function fmtRate(rateCentsPerKm: number): string {
  return `${(rateCentsPerKm / 100).toFixed(2).replace('.', ',')} € je km`;
}
