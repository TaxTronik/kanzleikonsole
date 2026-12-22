// =============================================================================
// Merkmale eines Kontos im Buchungskatalog (`tags`), an denen die Oberfläche
// erkennt, welche Zuordnung eine Zeile braucht (FP-A4-03)
// Fachkatalog: FIBU-CHART-001, FIBU-EUER-001, FIBU-AFA-001 (ungeprüfte Entwürfe)
//
// Eigenes Modul ohne Abhängigkeiten, damit `@fibu/contract/anzeige` es nutzt,
// ohne die Schemas zu laden.
// =============================================================================

/** Zeilen auf dem Konto brauchen einen Gesellschafter bzw. Inhaber (`shareholderId`). */
export const KONTOMERKMAL_GESELLSCHAFTER = 'requires_shareholder';

/** Zeilen auf dem Konto brauchen ein Anlagegut (`assetId`). */
export const KONTOMERKMAL_ANLAGEGUT = 'requires_fixed_asset';
