// =============================================================================
// @taxtronik/fibu-client — signierter Transport zu fibu (F5).
//
// Reiner Transport ohne Geschäftslogik und ohne DB-Zugriff. Wer handelt und
// welche Mandantenbezüge, Rechte und erneuten Anmeldungen bestätigt werden,
// entscheidet der Aufrufer (Web-App, Worker) aus der serverseitig geprüften
// Sitzung. Adressiert wird nur über `ENDPUNKTE` aus @taxtronik/fibu-contract.
// =============================================================================

export {
  FibuClient,
  NUR_SYSTEMAKTEUR,
  OBERGRENZE_ANTWORT_BYTES,
  PERSONEN_AKTEURE,
  STANDARD_MAX_ANTWORT_BYTES,
  STANDARD_ZEITLIMIT_MS,
  type FetchImpl,
  type FibuAkteurAngaben,
  type FibuClientOptionen,
  type FibuEingabe,
  type FibuHealth,
  type FibuVerbindung,
} from './client';
export type { DateiKopf, FibuDatei, FibuErgebnis } from './antwort';
export {
  FibuFehler,
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
  FibuUngueltig,
  type FibuAusfallGrund,
  type FibuFehlerDetails,
  type FibuProtokollGrund,
} from './fehler';
export { baueZiel, kodiereQueryKomponente, type FibuQuery } from './ziel';
