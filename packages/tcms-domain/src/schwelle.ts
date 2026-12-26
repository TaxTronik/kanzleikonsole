import { kalenderjahr } from './kalender';
import { istEuAusland } from './katalog/profil';

// EU-Lieferschwelle für innergemeinschaftliche Fernverkäufe (vgl. § 3c Abs. 4 UStG).
// Beträge werden in Cent (ganzzahlig) verglichen und summiert: Summen von
// Dezimalbeträgen als Gleitkommazahl liegen an der Grenze binär knapp daneben
// (4885,13 + 3513,34 + 1601,53 ergäbe 10000.000000000002).
export const EU_LIEFERSCHWELLE_EUR = 10_000;
export const WARNSTUFE = 0.8;

const SCHWELLE_CENT = EU_LIEFERSCHWELLE_EUR * 100;
const WARNSTUFE_CENT = SCHWELLE_CENT * WARNSTUFE;

export type SchwellenStatus = 'UNTERSCHRITTEN' | 'WARNUNG' | 'UEBERSCHRITTEN';

export interface SchwellenErgebnis {
  status: SchwellenStatus;
  /** Anteil des laufenden Jahres an der Schwelle (0–n). */
  anteilLfd: number;
  anteilVorjahr: number;
  label: string;
}

/** Betrag in EUR als ganze Cent (kaufmännisch gerundet). */
export function inCent(eur: number): number {
  return Math.round(eur * 100);
}

/** Summe von EUR-Beträgen, auf den Cent genau (Summe der Cent-Beträge). */
export function summeEur(betraege: Iterable<number>): number {
  let cent = 0;
  for (const b of betraege) cent += inCent(b);
  return cent / 100;
}

/** Umsätze eines Landes aus seinem jüngsten Stand (Datenstand `stand`, Kalendertag). */
export interface LandUmsatz {
  land: string;
  lfd: number;
  vorjahr: number;
  stand: Date;
}

/** Hat das Land für `jahr` noch keinen Stand? Seine Angabe „laufendes Jahr“ meint ein früheres. */
export function standNichtAktuell(stand: Date, jahr: number): boolean {
  return kalenderjahr(stand) < jahr;
}

/**
 * EU-Fernverkäufe (EU ohne Deutschland) bezogen auf ein Kalenderjahr, auf den
 * Cent genau. „Laufendes Jahr“ und „Vorjahr“ eines Stands gelten für das Jahr
 * seines Datenstands: Ein Stand aus dem Vorjahr zählt mit seinem laufenden Wert
 * als Vorjahr und mit 0 für das laufende Jahr, ein noch älterer sagt über beide
 * Jahre nichts aus. Erwartet höchstens einen Stand je Land, keinen nach `jahr`.
 */
export function fernverkaeufeImJahr(
  jahr: number,
  staende: Iterable<LandUmsatz>,
): { lfd: number; vorjahr: number } {
  const lfd: number[] = [];
  const vorjahr: number[] = [];
  for (const s of staende) {
    if (!istEuAusland(s.land)) continue;
    if (!standNichtAktuell(s.stand, jahr)) {
      lfd.push(s.lfd);
      vorjahr.push(s.vorjahr);
    } else if (!standNichtAktuell(s.stand, jahr - 1)) {
      vorjahr.push(s.lfd);
    }
  }
  return { lfd: summeEur(lfd), vorjahr: summeEur(vorjahr) };
}

/** Die Schwelle gilt als überschritten, wenn sie im Vorjahr oder im laufenden Jahr überschritten ist. */
export function bewerteSchwelle(lfdEur: number, vorjahrEur: number): SchwellenErgebnis {
  const lfdCent = inCent(lfdEur);
  const vorjahrCent = inCent(vorjahrEur);
  const anteilLfd = lfdCent / SCHWELLE_CENT;
  const anteilVorjahr = vorjahrCent / SCHWELLE_CENT;
  if (lfdCent > SCHWELLE_CENT || vorjahrCent > SCHWELLE_CENT) {
    return { status: 'UEBERSCHRITTEN', anteilLfd, anteilVorjahr, label: 'Schwelle überschritten' };
  }
  if (lfdCent >= WARNSTUFE_CENT) {
    return {
      status: 'WARNUNG',
      anteilLfd,
      anteilVorjahr,
      label: `Warnung · ${Math.round(anteilLfd * 100)} %`,
    };
  }
  return { status: 'UNTERSCHRITTEN', anteilLfd, anteilVorjahr, label: 'unterschritten' };
}
