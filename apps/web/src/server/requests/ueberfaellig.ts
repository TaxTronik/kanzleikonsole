// Fachkatalog: TAX-CONTROL-STATUS-001
// =============================================================================
// Überfälligkeit einer Mandantenanforderung.
//
// `Request.dueAt` ist ein Zeitpunkt: Von Hand gewählte Fristen tragen eine
// Uhrzeit, automatische (Steuertermin, Ausweisablauf) stehen auf 00:00 Uhr UTC
// des Fälligkeitstags. Ein Vergleich mit der aktuellen Uhrzeit machte letztere
// schon am Morgen ihres Fälligkeitstags überfällig. Es zählt deshalb wie im
// Fristenkontrollbuch der Berliner Kalendertag: überfällig ab dem Folgetag.
// =============================================================================

import { berlinTodayUtcMidnight } from '@taxtronik/tax';
import { berlinDayStartUtc, berlinYmd } from '@/lib/fmt';

const TAG_MS = 24 * 60 * 60 * 1000;

/** Grenze für Abfragen: überfällig ist `dueAt < ueberfaelligVor(now)`. */
export function ueberfaelligVor(now: Date): Date {
  const beginn = berlinDayStartUtc(berlinYmd(now));
  if (!beginn) throw new Error('Berliner Tagesbeginn nicht bestimmbar.');
  return beginn;
}

/** Volle Berliner Kalendertage seit dem Fälligkeitstag; am Fälligkeitstag 0. */
export function tageUeberfaellig(dueAt: Date, now: Date): number {
  // Beide Werte sind UTC-Mitternachten von Kalendertagen, also ohne Zeitumstellung.
  const tage =
    (berlinTodayUtcMidnight(now).getTime() - berlinTodayUtcMidnight(dueAt).getTime()) / TAG_MS;
  return Math.max(0, tage);
}
