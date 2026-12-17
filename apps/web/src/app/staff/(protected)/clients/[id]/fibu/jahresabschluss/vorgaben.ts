// =============================================================================
// Vorbelegungen der Formulare im Jahresabschluss und in den Einstellungen (F6)
// Fachkatalog: im Dienst FIBU-UNIT-001 (ungeprüfter Entwurf)
//
// Quellstand (feat/fibu-modul @ 76ca3380, jahresabschluss/page.tsx und
// einstellungen/page.tsx). „Heute“ ist immer der Berliner Kalendertag der
// Seite (`berlinerKalendertag()` aus `@taxtronik/fibu-contract/anzeige`), nie
// der UTC-Tag: Am 31.12.2026 um 23:30 UTC ist in Berlin schon der 01.01.2027.
// Das vorgewählte Wirtschaftsjahr bestimmt `vorgewaehltesWirtschaftsjahr` des
// Vertrags. Es sind Bedienhilfen; Zeiträume und Jahre prüft fibu.
// =============================================================================

import { vorgewaehltesWirtschaftsjahr } from '@taxtronik/fibu-contract/anzeige';

interface Wirtschaftsjahr {
  readonly businessUnitId: string;
  readonly year: number;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** Kalenderjahr eines Berliner Kalendertags (JJJJ-MM-TT). */
export function berlinerJahr(heute: string): number {
  return Number(heute.slice(0, 4));
}

/** „Wirtschaftsjahr anlegen“: das Jahr nach dem Berliner Jahr (Quellstand). */
export function neuesWirtschaftsjahrVorgabe(heute: string): number {
  return berlinerJahr(heute) + 1;
}

/**
 * EÜR: Jahr des vorgewählten Wirtschaftsjahres des Betriebs (das den Berliner
 * Tag enthält, sonst das erste der Liste), ohne Wirtschaftsjahr das Berliner
 * Jahr.
 */
export function euerJahrVorgabe(
  wirtschaftsjahre: readonly Wirtschaftsjahr[],
  betriebId: string | undefined,
  heute: string,
): number {
  const jahre = wirtschaftsjahre.filter((jahr) => jahr.businessUnitId === betriebId);
  return vorgewaehltesWirtschaftsjahr(jahre, heute)?.year ?? berlinerJahr(heute);
}

/**
 * Export: Zeitraum des vorgewählten Wirtschaftsjahres (alle Betriebe), ohne
 * Wirtschaftsjahr vom 1. Januar des Berliner Jahres bis heute.
 */
export function exportZeitraumVorgabe(
  wirtschaftsjahre: readonly Wirtschaftsjahr[],
  heute: string,
): { von: string; bis: string } {
  const jahr = vorgewaehltesWirtschaftsjahr(wirtschaftsjahre, heute);
  return {
    von: jahr?.startsOn ?? `${berlinerJahr(heute)}-01-01`,
    bis: jahr?.endsOn ?? heute,
  };
}
