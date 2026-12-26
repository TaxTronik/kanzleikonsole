// =============================================================================
// Prüferansicht: Steuerangabe einer Zeile in Worten
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-TAX-KEY-001
// (ungeprüfte Entwürfe)
//
// `taxCode` ist der DATEV-Steuerschlüssel (Ziffern) oder, ohne ihn, der Code der
// Steuerregel. Den Buchungskatalog lädt die Prüferansicht nicht; die Texte kommen
// aus dem Vertrag. Ein unbekannter Code bleibt sichtbar.
// =============================================================================

import { STEUERSCHLUESSEL, text } from '@taxtronik/fibu-contract/anzeige';

/** „9 (Vorsteuer 19 %)“, ohne Schlüssel „Abziehbare Vorsteuer 19 %“. */
export function steuerangabe(taxCode: string): string {
  const name = text(STEUERSCHLUESSEL, taxCode);
  return name !== taxCode && /^\d+$/.test(taxCode) ? `${taxCode} (${name})` : name;
}
