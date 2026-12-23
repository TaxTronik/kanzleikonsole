// =============================================================================
// Filter der Kontenliste (F6): Suche und „nur bebuchte Konten“
// Fachkatalog: im Dienst FIBU-CHART-001 (ungeprüfter Entwurf)
//
// Wie der Quellstand (feat/fibu-modul @ 76ca3380, `listAccountsTx`): Die
// Nummer beginnt mit der Eingabe oder der Name enthält sie (ohne
// Groß-/Kleinschreibung); „bebucht“ heißt, dass die festgeschriebene Soll-
// oder Habensumme nicht `0.00` ist (fibu liefert die Summen mit zwei
// Nachkommastellen). `kontenLesen` kennt keine Such-Query (Bericht F6).
//
// Dazu das Wirtschaftsjahr, dessen Summen Liste und Kontoblatt zeigen, und seine
// Beschriftung mit Betrieb (FP-A2-14, FIBU-UNIT-001).
// =============================================================================

import type { KontenAntwortSchema, UebersichtAntwortSchema } from '@taxtronik/fibu-contract';
import { kalendertag, vorgewaehltesWirtschaftsjahr } from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';

type Konto = z.output<typeof KontenAntwortSchema>['accounts'][number];
type Stamm = Pick<z.output<typeof UebersichtAntwortSchema>, 'units' | 'fiscalYears'>;

/** Festgeschriebene Summe ohne Betrag, wie fibu sie liefert. */
export const NULL_SUMME = '0.00';

export function kontenFiltern(
  konten: readonly Konto[],
  suche: string,
  nurBebucht: boolean,
): Konto[] {
  const nadel = suche.trim();
  const klein = nadel.toLocaleLowerCase('de-DE');
  return konten.filter(
    (konto) =>
      (nadel === '' ||
        konto.code.startsWith(nadel) ||
        konto.name.toLocaleLowerCase('de-DE').includes(klein)) &&
      (!nurBebucht || konto.postedDebit !== NULL_SUMME || konto.postedCredit !== NULL_SUMME),
  );
}

/**
 * Wirtschaftsjahr der Seite: das aus der Adresse, sonst das des Berliner Tags. Bei mehreren
 * Betrieben gehen aktive vor.
 */
export function wirtschaftsjahrWaehlen(stamm: Stamm, gewuenscht: string, heute: string) {
  const aktiv = new Set(stamm.units.filter((unit) => unit.active).map((unit) => unit.id));
  const jahreAktiver = stamm.fiscalYears.filter((jahr) => aktiv.has(jahr.businessUnitId));
  return (
    stamm.fiscalYears.find((jahr) => jahr.id === gewuenscht) ??
    vorgewaehltesWirtschaftsjahr(jahreAktiver, heute) ??
    vorgewaehltesWirtschaftsjahr(stamm.fiscalYears, heute)
  );
}

/** „Laden · 2026 (01.07.2026–30.06.2027)“ */
export function wirtschaftsjahrText(jahr: {
  readonly businessUnitName: string | undefined;
  readonly year: number;
  readonly startsOn: string;
  readonly endsOn: string;
}): string {
  const zeitraum = `${jahr.year} (${kalendertag(jahr.startsOn)}–${kalendertag(jahr.endsOn)})`;
  return jahr.businessUnitName ? `${jahr.businessUnitName} · ${zeitraum}` : zeitraum;
}
