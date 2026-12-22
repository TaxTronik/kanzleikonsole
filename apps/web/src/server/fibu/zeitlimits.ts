// =============================================================================
// Wartezeit für Endpunkte, bei denen fibu eine PDF druckt (FP-A4-02).
//
// Wie lange die Konsole wartet, sagt das Register des Vertrags (`zeitlimitMs`,
// etwa beim Festschreiben); ohne Angabe gelten die 10 s des Clients. Beim Druck
// reicht das nicht: fibu gibt einem Beleg bis zu 20 s, die Transaktion läuft bis
// zu 30 s, dazu kommen das Warten auf eine Verbindung und eine Wiederholung.
// Bricht die Konsole früher ab, weiß die Person nicht, ob ihre Rechnung
// ausgestellt ist. Nennt der Vertrag für einen dieser Endpunkte ein eigenes
// Zeitlimit, gilt das; der Eintrag hier kann dann entfallen.
// =============================================================================

import type { ENDPUNKTE, Endpunkt } from '@taxtronik/fibu-contract';

export const DRUCK_WARTEZEIT_MS = 60_000;

const DRUCKENDE_ENDPUNKTE: ReadonlySet<string> = new Set<keyof typeof ENDPUNKTE>([
  'portalBelegAusstellen',
  'portalRechnungStornieren',
  'portalMonatVorbereiten',
  'portalEntwuerfeAusstellen',
  'portalFahrtabrechnungAusstellen',
  // Speichern prüft Gestaltung und Logo mit einem Probedruck.
  'portalDesignSpeichern',
  'portalLogoSpeichern',
  'portalLeistungsnachweisLesen',
  'portalDesignvorschauLesen',
]);

/** Teil der Eingabe für den Client; leer, wenn Register oder Vorgabe gelten. */
export function wartezeitFuer(endpunkt: Pick<Endpunkt, 'name' | 'zeitlimitMs'>): {
  zeitlimitMs?: number;
} {
  if (endpunkt.zeitlimitMs !== null || !DRUCKENDE_ENDPUNKTE.has(endpunkt.name)) return {};
  return { zeitlimitMs: DRUCK_WARTEZEIT_MS };
}
