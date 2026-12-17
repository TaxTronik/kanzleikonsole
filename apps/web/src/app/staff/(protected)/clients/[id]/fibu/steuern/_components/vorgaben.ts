// =============================================================================
// Vorbelegungen der Steuern-Seite (rein, ohne React)
// Fachkatalog: FIBU-USTVA-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// - Jahr der Seite: `?year=` im Bereich des Vertrags (JahrSchema 2000–2100),
//   sonst das Jahr des Berliner Kalendertags (`berlinerKalendertag`), nicht
//   des UTC-Tags: Am 31.12.2026 um 23:30 UTC zeigt die Seite schon 2027.
// - Zeitraum einer neuen Voranmeldung: der letzte abgelaufene Zeitraum aus den
//   Zeilen von `voranmeldungenLesen` (`ended` rechnet fibu am Berliner Tag);
//   ist im Jahr keiner abgelaufen, der erste. Keine eigene Zeitraumlogik
//   (Quellstand nutzte `lastEndedVatAdvancePeriod` aus fibu-domain).
// =============================================================================

import {
  ABGABE_ART,
  berlinerKalendertag,
  text,
  voranmeldungszeitraum,
} from '@taxtronik/fibu-contract/anzeige';

export const JAHR_MIN = 2000;
export const JAHR_MAX = 2100;

export type VoranmeldungsArt = 'VAT_ADVANCE' | 'VAT_SPECIAL_PREPAYMENT';

/** Jahr der Seite aus `?year=`; sonst das Berliner Jahr zum Zeitpunkt `jetzt`. */
export function steuerjahr(wert: string | readonly string[] | undefined, jetzt: Date): number {
  const gewuenscht = Number(typeof wert === 'string' ? wert : wert?.[0]);
  if (Number.isInteger(gewuenscht) && gewuenscht >= JAHR_MIN && gewuenscht <= JAHR_MAX) {
    return gewuenscht;
  }
  return Number(berlinerKalendertag(jetzt).slice(0, 4));
}

/** Bezeichnung einer Voranmeldung oder Sondervorauszahlung. */
export function abgabeBezeichnung(abgabe: { returnType: string; period: string }): string {
  return abgabe.returnType === 'VAT_ADVANCE'
    ? voranmeldungszeitraum(abgabe.period)
    : `${text(ABGABE_ART, abgabe.returnType)} ${abgabe.period}`;
}

export interface ZeitraumOption {
  /** `VAT_ADVANCE:2026-03` bzw. `VAT_SPECIAL_PREPAYMENT:2026`. */
  readonly value: string;
  readonly label: string;
  readonly returnType: VoranmeldungsArt;
  readonly period: string;
}

interface Zeile {
  readonly returnType: VoranmeldungsArt;
  readonly period: string;
  readonly ended: boolean;
}

/** Auswahl für eine neue Voranmeldung: Zeiträume des Jahres, danach die Sondervorauszahlung. */
export function zeitraumOptionen(zeilen: readonly Zeile[]): ZeitraumOption[] {
  const option = (z: Zeile): ZeitraumOption => ({
    value: `${z.returnType}:${z.period}`,
    label: abgabeBezeichnung(z),
    returnType: z.returnType,
    period: z.period,
  });
  return [
    ...zeilen.filter((z) => z.returnType === 'VAT_ADVANCE').map(option),
    ...zeilen.filter((z) => z.returnType === 'VAT_SPECIAL_PREPAYMENT').map(option),
  ];
}

/** Vorauswahl: letzter abgelaufener Voranmeldungszeitraum, sonst die erste Option. */
export function vorgabeZeitraum(zeilen: readonly Zeile[]): string {
  // `JJJJ-MM` bzw. `JJJJ-Qn` sortieren als Text chronologisch.
  const letzte = zeilen
    .filter((z) => z.returnType === 'VAT_ADVANCE' && z.ended)
    .map((z) => z.period)
    .sort()
    .at(-1);
  if (letzte !== undefined) return `VAT_ADVANCE:${letzte}`;
  return zeitraumOptionen(zeilen)[0]?.value ?? '';
}
