// =============================================================================
// Anzeige: Buchungszeiträume und Datumsvorgaben im Wirtschaftsjahr (F6)
// Fachkatalog: FIBU-UNIT-001 (ungeprüfter Entwurf)
//
// Ein Periodenstapel deckt einen Kalendermonat oder ein Kalenderquartal ab,
// aber nur innerhalb des Wirtschaftsjahres des Betriebs: Bei einem
// abweichenden Wirtschaftsjahr (z. B. 01.07.–30.06.) laufen die Monate über den
// Jahreswechsel, bei einem Rumpfjahr wird der letzte Zeitraum am Ende des
// Wirtschaftsjahres abgeschnitten. Gerechnet wird nur mit ISO-Kalendertagen in
// UTC-Mitternacht, nie mit der Ortszeit. „Heute“ ist der Berliner Kalendertag
// (`berlinerKalendertag`), nicht der UTC-Tag. fibu prüft jede Eingabe selbst;
// diese Vorgaben sind Bedienhilfen. Quellstand: `_components/periods.ts`
// (Konsole `feat/fibu-modul` @ 76ca3380).
// =============================================================================

import { MONATE } from './format';

export interface Buchungszeitraum {
  /** `2026-03` bzw. `2026-Q1`. */
  readonly schluessel: string;
  readonly text: string;
  readonly von: string;
  readonly bis: string;
}

const iso = (datum: Date) => datum.toISOString().slice(0, 10);

function lies(wert: string): Date {
  const teile = /^(\d{4})-(\d{2})-(\d{2})$/.exec(wert);
  if (!teile) throw new Error(`Ungültiger Kalendertag: ${wert}`);
  return new Date(Date.UTC(Number(teile[1]), Number(teile[2]) - 1, Number(teile[3])));
}

/** Monate oder Kalenderquartale, die das Wirtschaftsjahr berühren, auf dessen Grenzen gekürzt. */
export function buchungszeitraeume(
  beginn: string,
  ende: string,
  turnus: 'MONTHLY' | 'QUARTERLY',
): Buchungszeitraum[] {
  const start = lies(beginn);
  const schluss = lies(ende);
  if (start > schluss) return [];
  const schritt = turnus === 'QUARTERLY' ? 3 : 1;
  const ersterMonat =
    turnus === 'QUARTERLY' ? Math.floor(start.getUTCMonth() / 3) * 3 : start.getUTCMonth();
  const ergebnis: Buchungszeitraum[] = [];
  for (
    let zeiger = new Date(Date.UTC(start.getUTCFullYear(), ersterMonat, 1));
    zeiger <= schluss;
    zeiger = new Date(Date.UTC(zeiger.getUTCFullYear(), zeiger.getUTCMonth() + schritt, 1))
  ) {
    const blockEnde = new Date(
      Date.UTC(zeiger.getUTCFullYear(), zeiger.getUTCMonth() + schritt, 0),
    );
    const von = zeiger < start ? start : zeiger;
    const bis = blockEnde > schluss ? schluss : blockEnde;
    const jahr = zeiger.getUTCFullYear();
    const monat = zeiger.getUTCMonth();
    const quartal = Math.floor(monat / 3) + 1;
    ergebnis.push({
      schluessel:
        turnus === 'QUARTERLY'
          ? `${jahr}-Q${quartal}`
          : `${jahr}-${String(monat + 1).padStart(2, '0')}`,
      text:
        turnus === 'QUARTERLY'
          ? `Buchungen Q${quartal} ${jahr}`
          : `Buchungen ${MONATE[monat]} ${jahr}`,
      von: iso(von),
      bis: iso(bis),
    });
  }
  return ergebnis;
}

/**
 * Vorbelegung eines Kalendertags innerhalb eines Zeitraums: heute (Berliner
 * Tag), sonst die nächstgelegene Grenze (Feldgrenzen min und max).
 */
export function tagImZeitraum(heute: string, von: string | null, bis: string | null): string {
  if (von && heute < von) return von;
  if (bis && heute > bis) return bis;
  return heute;
}

/**
 * Vorgewähltes Wirtschaftsjahr: das Jahr, das den Berliner Tag enthält (über
 * Beginn und Ende, auch abweichend), sonst das erste der Liste (fibu liefert
 * die Jahre absteigend).
 */
export function vorgewaehltesWirtschaftsjahr<
  T extends { readonly startsOn: string; readonly endsOn: string },
>(jahre: readonly T[], heute: string): T | undefined {
  return jahre.find((jahr) => jahr.startsOn <= heute && jahr.endsOn >= heute) ?? jahre[0];
}
