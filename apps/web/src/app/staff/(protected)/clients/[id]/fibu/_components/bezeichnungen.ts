// =============================================================================
// Deutsche Bezeichnungen, die `@taxtronik/fibu-contract/anzeige` nicht führt
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-CHART-001,
// FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Verwendung mit `text()` aus dem Vertrag: Ein unbekannter Wert erscheint unverändert.
// =============================================================================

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

/**
 * Art des Betriebs. Die Betreuung (taxone) speichert einen dieser Werte und nennt sie dort
 * ebenso; in der Finanzbuchführung ist die Art ein freier Text.
 */
export const BETRIEB_ART: Readonly<Record<string, string>> = {
  LUF: 'Land- und Forstwirtschaft',
  TGPT: 'Tiergestützte Pädagogik und Therapie',
  OTHER: 'Sonstiger Betrieb',
};
