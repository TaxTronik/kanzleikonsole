// =============================================================================
// Kleine Hilfen der taxone-Seiten im Portal (F6, ADR 0016): Adressparameter
// und erster Fehlerzustand mehrerer Lesezugriffe.
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

import type { FibuLeseErgebnis } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';

export type Suchparameter = Record<string, string | string[] | undefined>;

/** Ein einzelner Wert aus der Adresse oder `null`. */
export function einzeln(wert: string | string[] | undefined): string | null {
  return typeof wert === 'string' ? wert : null;
}

/** Wert aus der Adresse, nur wenn er dem Muster folgt (sonst die Vorgabe des Dienstes). */
export function nurGueltig(wert: string | string[] | undefined, muster: RegExp): string | null {
  const text = einzeln(wert);
  return text !== null && muster.test(text) ? text : null;
}

/** Zustand des ersten gescheiterten Lesezugriffs (Aufruf nur, wenn einer scheiterte). */
export function stoerung(...ergebnisse: FibuLeseErgebnis<unknown>[]): FibuSeitenZustand {
  for (const ergebnis of ergebnisse) if (!ergebnis.ok) return ergebnis.zustand;
  return { art: 'NICHT_ERREICHBAR', requestId: null };
}

/** Kalendertag JJJJ-MM-TT (Tag der Tagesfrage). */
export const TAG = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Monat JJJJ-MM (Monatslauf), wie `MonatQuerySchema`. */
export const MONAT = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Jahr der Konten, wie `KontenjahrQuerySchema`. */
export const JAHR = /^(?:20\d{2}|2100)$/;
