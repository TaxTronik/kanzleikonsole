// =============================================================================
// @taxtronik/fibu-client — signierter Transport zu fibu (F5).
//
// Reiner Transport ohne Geschäftslogik und ohne DB-Zugriff. Wer handelt und
// welche Mandantenbezüge, Rechte und erneuten Anmeldungen bestätigt werden,
// entscheidet der Aufrufer (Web-App, Worker) aus der serverseitig geprüften
// Sitzung. Adressiert wird nur über `ENDPUNKTE` aus @taxtronik/fibu-contract.
// =============================================================================

export {
  NUR_SYSTEMAKTEUR,
  OBERGRENZE_ANTWORT_BYTES,
  STANDARD_ZEITLIMIT_MS,
  type DienstQuery as FibuQuery,
} from '@taxtronik/http-utils/dienst-client';
export {
  FibuClient,
  PERSONEN_AKTEURE,
  type FibuAkteurAngaben,
  type FibuClientOptionen,
  type FibuEingabe,
  type FibuErgebnis,
} from './client';
export type { DateiKopf, FibuDatei } from './datei';
export * from './fehler';
