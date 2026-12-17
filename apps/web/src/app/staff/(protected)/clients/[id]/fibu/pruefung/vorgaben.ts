// =============================================================================
// Vorbelegungen auf der Seite Prüfung (F6)
// Fachkatalog: im Dienst FIBU-BP-SIM-001, FIBU-AUDITOR-ACCESS-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, pruefung/page.tsx): Die simulierte
// Prüfung läuft vorbelegt vom 1. Januar des Berliner Jahres bis heute; eine
// Prüferfreigabe gilt vorbelegt ab heute, und „heute“ ist zugleich die untere
// Grenze beider Gültigkeitsfelder. „Heute“ ist der Berliner Kalendertag der
// Seite (`berlinerKalendertag()`), nie der UTC-Tag. fibu prüft Zeiträume und
// Gültigkeit selbst (die Freigabe darf nicht in der Vergangenheit enden).
// =============================================================================

/** Zeitraum der simulierten Prüfung: 1. Januar des Berliner Jahres bis heute. */
export function pruefungZeitraumVorgabe(heute: string): { von: string; bis: string } {
  return { von: `${heute.slice(0, 4)}-01-01`, bis: heute };
}
