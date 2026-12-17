// =============================================================================
// Anzeige: Beträge, Kalendertage und Zeiträume (Meilenstein F6, ADR 0001 §2)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-UNIT-001, FIBU-USTVA-001
// (ungeprüfte Entwürfe)
//
// Der UI-Teil der Domäne hat eine Quelle: dieses Modul. Die Konsole rendert
// alle fibu-Oberflächen und vendort den Vertrag samt `anzeige/` (Guard
// `guard:fibu-contract`); sie formatiert nichts davon selbst nach.
//
// Rein und ohne Abhängigkeiten außer dem Vertrag, damit Server- und
// Client-Komponenten dieselben Texte zeigen. Beträge kommen als Dezimaltext
// (`DezimalSchema`) und werden als Text formatiert, nie über eine
// Gleitkommazahl. Kalendertage kommen als ISO-Text (JJJJ-MM-TT) und werden
// ohne Date-Objekt formatiert (keine Verschiebung über die Zeitzone).
// Quellstand: `_components/format.ts` und `server/fibu/dates.ts` der
// Profi-Oberfläche (Konsole `feat/fibu-modul` @ 76ca3380).
// =============================================================================

/** Leerer Wert in Tabellen und Texten. */
export const LEER = '–';

const DEZIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;
const ISO_TAG = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Dezimaltext als Euro-Betrag (`-1234.5` → `-1.234,50 €`). Mehr als zwei
 * Nachkommastellen werden kaufmännisch auf Cent gerundet (nur Anzeige; die
 * Beträge selbst rechnet fibu). Kein gültiger Dezimaltext → der Text selbst.
 */
export function betrag(wert: string | number | null | undefined): string {
  if (wert === null || wert === undefined || wert === '') return LEER;
  const text = typeof wert === 'number' ? zahlAlsDezimal(wert) : wert.trim();
  const teile = DEZIMAL.exec(text);
  if (!teile) return text;
  const negativ = teile[1] === '-';
  let ganz = BigInt(teile[2] ?? '0');
  const rest = teile[3] ?? '';
  let cent = Number((rest + '00').slice(0, 2));
  if (rest.length > 2 && Number(rest[2]) >= 5) cent += 1;
  if (cent === 100) {
    ganz += 1n;
    cent = 0;
  }
  const gruppiert = ganz.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const istNull = ganz === 0n && cent === 0;
  return `${negativ && !istNull ? '-' : ''}${gruppiert},${String(cent).padStart(2, '0')} €`;
}

function zahlAlsDezimal(wert: number): string {
  if (!Number.isFinite(wert)) return String(wert);
  return wert.toFixed(2);
}

/** Kalendertag JJJJ-MM-TT als TT.MM.JJJJ; leer bleibt „–“. */
export function kalendertag(wert: string | null | undefined): string {
  if (!wert) return LEER;
  const teile = ISO_TAG.exec(wert.slice(0, 10));
  return teile ? `${teile[3]}.${teile[2]}.${teile[1]}` : wert;
}

const BERLIN_ZEITPUNKT = new Intl.DateTimeFormat('de-DE', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Berlin',
});

/** Zeitpunkt (ISO) in Berliner Ortszeit; nie den UTC-Tag des Textes abschneiden. */
export function zeitpunktBerlin(wert: string | null | undefined): string {
  if (!wert) return LEER;
  const datum = new Date(wert);
  return Number.isNaN(datum.getTime()) ? wert : BERLIN_ZEITPUNKT.format(datum);
}

const BERLIN_TAG = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Kalendertag in Berlin (JJJJ-MM-TT) zu einem Zeitpunkt: Vorgabe für „heute“
 * in Formularen. Am 31.12.2026 um 23:30 UTC ist in Berlin schon der
 * 01.01.2027 (FIBU-UNIT-001).
 */
export function berlinerKalendertag(jetzt: Date = new Date()): string {
  return BERLIN_TAG.format(jetzt);
}

/** Zeitraum zweier Kalendertage als Text. */
export function zeitraum(von: string | null, bis: string | null): string {
  if (!von && !bis) return 'ohne Zeitraum';
  return `${kalendertag(von)} bis ${kalendertag(bis)}`;
}

export const MONATE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
] as const;

/**
 * Zeitraum einer Voranmeldung als Text: `2026-03` → „März 2026“,
 * `2026-Q1` → „1. Quartal 2026“, ein Jahr bleibt das Jahr.
 */
export function voranmeldungszeitraum(zeitraumSchluessel: string): string {
  const monat = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(zeitraumSchluessel);
  if (monat) return `${MONATE[Number(monat[2]) - 1]} ${monat[1]}`;
  const quartal = /^(\d{4})-Q([1-4])$/.exec(zeitraumSchluessel);
  if (quartal) return `${quartal[2]}. Quartal ${quartal[1]}`;
  return zeitraumSchluessel;
}
