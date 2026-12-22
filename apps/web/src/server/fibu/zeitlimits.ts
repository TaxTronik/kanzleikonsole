// =============================================================================
// Wartezeit der Aufrufe von fibu (FP-A4-02).
//
// Wie lange die Konsole wartet, sagt das Register des Vertrags (`zeitlimitMs`,
// etwa beim Festschreiben); ohne Angabe gelten die 10 s des Clients. Druckt fibu
// dabei eine PDF, reicht das nicht: fibu gibt einem Beleg bis zu 20 s, die
// Transaktion läuft bis zu 30 s, dazu kommen das Warten auf eine Verbindung und
// eine Wiederholung. Bricht die Konsole früher ab, weiß die Person nicht, ob ihre
// Rechnung ausgestellt ist. Nennt der Vertrag für einen dieser Endpunkte ein
// eigenes Zeitlimit, gilt das; der Eintrag hier kann dann entfallen.
//
// Eine Server-Action antwortet erst am Ende, und nginx beendet eine Anfrage
// außerhalb von /api/ nach 60 s ohne Antwort (infra/nginx/taxtronik.conf.example).
// Die Person sähe dann „fehlgeschlagen, bitte erneut versuchen“, obwohl der
// Ausgang offen ist. Alle langen Aufrufe einer Aktion teilen sich deshalb
// AKTION_WARTEZEIT_MS. Die 10 s des Clients bekommt jeder Aufruf; so bleibt auch
// nach einem abgelaufenen Aufruf Zeit, den Stand nachzulesen.
// =============================================================================

import { STANDARD_ZEITLIMIT_MS } from '@taxtronik/fibu-client';
import type { ENDPUNKTE, Endpunkt } from '@taxtronik/fibu-contract';

export const DRUCK_WARTEZEIT_MS = 60_000;
export const AKTION_WARTEZEIT_MS = 45_000;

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

/**
 * Teil der Eingabe für den Client; leer, wenn Register oder Vorgabe gelten.
 * `restMs`: was der Aktion noch bleibt; ohne Angabe (Routen unter /api/) gibt es
 * keine Grenze.
 */
export function wartezeitFuer(
  endpunkt: Pick<Endpunkt, 'name' | 'zeitlimitMs'>,
  restMs = Infinity,
): { zeitlimitMs?: number } {
  const druck = endpunkt.zeitlimitMs === null && DRUCKENDE_ENDPUNKTE.has(endpunkt.name);
  const soll = druck ? DRUCK_WARTEZEIT_MS : (endpunkt.zeitlimitMs ?? STANDARD_ZEITLIMIT_MS);
  const grenze = Math.max(restMs, STANDARD_ZEITLIMIT_MS);
  if (soll > grenze) return { zeitlimitMs: grenze };
  return druck ? { zeitlimitMs: soll } : {};
}
