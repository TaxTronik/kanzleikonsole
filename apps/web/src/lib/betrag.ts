// =============================================================================
// Beträge und Dezimalzahlen lesen: EIN Parser für Eingabefeld und Server.
//
// Anlass (Vollprüfung 2026-12-21): Geldfelder waren `type="number"`. Der Browser
// las „1.500“ dort als 1,5 und warf „2.500,00“ weg; mehrere Server-Actions
// ersetzten nur das Komma. Seitdem prüft `components/ui/betragsfeld.tsx` die
// Eingabe mit derselben Funktion wie die Server-Actions
// (`server/actions/betrag-schema.ts`).
//
// Gelesen wird die deutsche Schreibweise: 1500 · 1.500 · 1.500,00 · 1500,5 ·
// 1 500,00 · -12,50 · 12,50 €. Punkte gliedern nur vollständige Dreiergruppen.
// Ein Punkt als Dezimalzeichen (1500.5, 1500.50) bleibt lesbar, solange er nicht
// mit einem Tausenderpunkt verwechselt werden kann. Alles andere ist ein Fehler:
// Es wird weder geraten noch gerundet.
// =============================================================================

import { fmtDecimal } from '@/lib/fmt';

/** Obergrenze für Beträge (exklusiv); auch DF_MAX_BETRAG des Tax-CMS-Vertrags. */
export const MAX_BETRAG = 1e12;
/** Mehr Ziffern hält eine Fließkommazahl nicht sicher fest. */
const MAX_ZIFFERN = 15;

export const BETRAG_FORMAT = 'Bitte einen Betrag im Format 1.234,56 angeben.';

const LEERZEICHEN = /[\s\u00a0\u202f]/;
const WAEHRUNG_VORN = /^(?:€|EUR)[\s\u00a0\u202f]*/i;
const WAEHRUNG_HINTEN = /[\s\u00a0\u202f]*(?:€|EUR)$/i;
const VORZEICHEN = /^[-\u2212\u2013][\s\u00a0\u202f]*/;

const OHNE_GRUPPEN = /^\d+(?:,\d+)?$/;
// Führende Nullen sind harmlos („0“ stand schon im Feld); „0.500“ bleibt ein Fehler.
const PUNKTGRUPPEN = /^0*[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/;
const LEERGRUPPEN = /^0*[1-9]\d{0,2}(?:[\s\u00a0\u202f]\d{3})+(?:,\d+)?$/;
/** Genau drei Ziffern nach dem Punkt wären ebenso gut eine Tausendergruppe. */
const PUNKT_DEZIMAL = /^\d+\.(?!\d{3}$)\d+$/;

/** Betrag ohne Vorzeichen und Währung → Ziffern mit Dezimalpunkt; sonst null. */
function normalisiert(betrag: string): string | null {
  if (OHNE_GRUPPEN.test(betrag)) return betrag.replace(',', '.');
  if (PUNKTGRUPPEN.test(betrag)) return betrag.replaceAll('.', '').replace(',', '.');
  if (LEERGRUPPEN.test(betrag)) {
    return betrag.replace(new RegExp(LEERZEICHEN, 'g'), '').replace(',', '.');
  }
  return PUNKT_DEZIMAL.test(betrag) ? betrag : null;
}

type Gelesen = { wert: number; stellen: number } | null | 'fehler';

function lies(eingabe: string): Gelesen {
  const ohneRand = eingabe.trim();
  if (ohneRand === '') return null;
  const ohneWaehrung = WAEHRUNG_VORN.test(ohneRand)
    ? ohneRand.replace(WAEHRUNG_VORN, '')
    : ohneRand.replace(WAEHRUNG_HINTEN, '');
  const ziffern = normalisiert(ohneWaehrung.replace(VORZEICHEN, ''));
  if (ziffern === null) return 'fehler';
  if (ziffern.replace('.', '').replace(/^0+/, '').length > MAX_ZIFFERN) return 'fehler';
  const wert = Number(ziffern);
  const negativ = VORZEICHEN.test(ohneWaehrung) && wert !== 0;
  const nachkomma = ziffern.split('.')[1] ?? '';
  // „2.500,00“ ist auch in einem Feld für volle Euro lesbar; „1,000“ bleibt mehrdeutig.
  const stellen = /^0{1,2}$/.test(nachkomma) ? 0 : nachkomma.length;
  return { wert: negativ ? -wert : wert, stellen };
}

/**
 * Eingabe → Betrag. Leer → `null`; unlesbar, mehrdeutig, ab `MAX_BETRAG` oder mit
 * mehr als `nachkommastellen` Stellen → `'fehler'`.
 */
export function leseZahl(eingabe: string, nachkommastellen = 2): number | null | 'fehler' {
  const gelesen = lies(eingabe);
  if (gelesen === null || gelesen === 'fehler') return gelesen;
  if (gelesen.stellen > nachkommastellen || Math.abs(gelesen.wert) >= MAX_BETRAG) return 'fehler';
  return gelesen.wert;
}

/** Für Vorschauen: Leer zählt 0, Unlesbares ist NaN und macht die Summe unbekannt („—“). */
export function vorschaubetrag(eingabe: string): number {
  const wert = leseZahl(eingabe);
  return wert === 'fehler' ? Number.NaN : (wert ?? 0);
}

/** Hat die Zahl höchstens so viele Nachkommastellen? Exakt, ohne feste Toleranz. */
export function hoechstensNachkommastellen(wert: number, stellen: number): boolean {
  return Number(wert.toFixed(stellen)) === wert;
}

export interface Zahlregel {
  /** Erlaubte Nachkommastellen; Vorgabe 2 (Geld), 0 = ganze Zahl. */
  nachkommastellen?: number;
  min?: number;
  max?: number;
  /** Feldname für Meldungen außerhalb des Feldes („Menge darf höchstens …“). */
  bezeichnung?: string;
  /** Vorgabe `betrag`; `zahl` meldet „Zahl“ und kennt die Obergrenze für Beträge nicht. */
  art?: 'betrag' | 'zahl';
}

export type Zahlpruefung = { ok: true; wert: number | null } | { ok: false; fehler: string };

const ANZAHL = ['keine', 'eine', 'zwei', 'drei', 'vier', 'fünf', 'sechs'];

function formatFehler({ bezeichnung, nachkommastellen = 2, art = 'betrag' }: Zahlregel): string {
  const text =
    art === 'betrag' && nachkommastellen > 0
      ? BETRAG_FORMAT
      : nachkommastellen > 0
        ? 'Bitte eine Zahl im Format 1.234,5 angeben.'
        : 'Bitte eine ganze Zahl im Format 1.234 angeben.';
  return bezeichnung ? `${bezeichnung}: ${text}` : text;
}

function stellenFehler({ bezeichnung, nachkommastellen = 2 }: Zahlregel): string {
  const stellen =
    nachkommastellen === 0
      ? 'keine Nachkommastellen'
      : `höchstens ${ANZAHL[nachkommastellen] ?? nachkommastellen} ${
          nachkommastellen === 1 ? 'Nachkommastelle' : 'Nachkommastellen'
        }`;
  if (bezeichnung) return `${bezeichnung} darf ${stellen} haben.`;
  return `Bitte ${stellen} angeben.`;
}

function grenzFehler(wert: number, { bezeichnung, min, max }: Zahlregel): string | null {
  const vorn = bezeichnung ? `${bezeichnung}: ` : '';
  if (min !== undefined && wert < min) return `${vorn}Mindestens ${fmtDecimal(min, 6)}.`;
  if (max !== undefined && wert > max) return `${vorn}Höchstens ${fmtDecimal(max, 6)}.`;
  return null;
}

function zuGross(wert: number, { art = 'betrag' }: Zahlregel): boolean {
  return art === 'betrag' && Math.abs(wert) >= MAX_BETRAG;
}

/** Prüfung einer bereits als Zahl vorliegenden Angabe (Aufruf mit `number`). */
export function pruefeZahlwert(wert: number, regel: Zahlregel = {}): Zahlpruefung {
  if (!Number.isFinite(wert) || zuGross(wert, regel)) {
    return { ok: false, fehler: formatFehler(regel) };
  }
  if (!hoechstensNachkommastellen(wert, regel.nachkommastellen ?? 2)) {
    return { ok: false, fehler: stellenFehler(regel) };
  }
  const fehler = grenzFehler(wert, regel);
  return fehler ? { ok: false, fehler } : { ok: true, wert };
}

/** Eingabetext gegen die Regel des Feldes prüfen; leer ist zulässig (`wert: null`). */
export function pruefeZahl(eingabe: string, regel: Zahlregel = {}): Zahlpruefung {
  const gelesen = lies(eingabe);
  if (gelesen === null) return { ok: true, wert: null };
  if (gelesen === 'fehler' || zuGross(gelesen.wert, regel)) {
    return { ok: false, fehler: formatFehler(regel) };
  }
  if (gelesen.stellen > (regel.nachkommastellen ?? 2)) {
    return { ok: false, fehler: stellenFehler(regel) };
  }
  const fehler = grenzFehler(gelesen.wert, regel);
  return fehler ? { ok: false, fehler } : { ok: true, wert: gelesen.wert };
}

/** Betrag → Eingabetext mit zwei Nachkommastellen, ohne Tausenderpunkte. */
export function alsEingabe(n: number | null | undefined): string {
  return n == null ? '' : n.toFixed(2).replace('.', ',');
}

/** Zahl → Eingabetext ohne überflüssige Nullen („1500“, „1500,5“). */
export function alsZahltext(n: number | null | undefined, nachkommastellen = 2): string {
  if (n == null || !Number.isFinite(n)) return '';
  return n.toLocaleString('de-DE', {
    maximumFractionDigits: nachkommastellen,
    useGrouping: false,
  });
}
