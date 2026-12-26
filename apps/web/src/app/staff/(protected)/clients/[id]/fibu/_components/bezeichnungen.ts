// =============================================================================
// Bezeichnungen, die `@taxtronik/fibu-contract/anzeige` nicht führt
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-CHART-001,
// FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Tabellen werden mit `text()` aus dem Vertrag gelesen: Ein unbekannter Wert erscheint
// unverändert.
// =============================================================================

import type { BusinessUnitKind } from '@taxone/core';

/** Kontoart, wie der Kontenrahmen von fibu sie vergibt (`kind` in `kontenLesen`). */
export const KONTO_ART: Readonly<Record<string, string>> = {
  ASSET: 'Aktiv',
  LIABILITY: 'Passiv',
  EQUITY: 'Eigenkapital',
  REVENUE: 'Ertrag',
  EXPENSE: 'Aufwand',
  CLEARING: 'Verrechnung',
  PRIVATE: 'Privat',
  STATISTICAL: 'Statistisch',
};

/** Unter jedem Formular, das einen Betrieb anlegt: Diese Oberfläche ändert die Nummern danach nicht. */
export const DATEV_NUMMERN_HINWEIS =
  'Berater- und Mandantennummer braucht nur der DATEV-Buchungsstapel. Nachträglich lassen sie sich in dieser Oberfläche nicht ergänzen.';

/** Arten, die die Betreuung (taxone) als Code speichert; dort stehen sie in Worten. */
const BETREUUNG_ART: Readonly<Record<BusinessUnitKind, true>> = {
  LUF: true,
  TGPT: true,
  OTHER: true,
};

/** Art des Betriebs, wenn sie bei der Einrichtung in eigenen Worten eingegeben wurde. */
export function freieBetriebsart(kind: string | null): string | null {
  return kind === null || Object.hasOwn(BETREUUNG_ART, kind) ? null : kind;
}
