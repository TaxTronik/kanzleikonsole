// =============================================================================
// @taxtronik/tcms-client — signierter Transport zum Tax-CMS (TCMS Stufe 2).
//
// Reiner Transport ohne Geschäftslogik und ohne DB-Zugriff. Wer handelt und
// welche Mandantenbezüge bestätigt werden, entscheidet die Web-App
// (apps/web/src/server/tcms) aus der serverseitig geprüften Sitzung.
// =============================================================================

export { NUR_SYSTEMAKTEUR } from '@taxtronik/http-utils/dienst-client';
export {
  PERSONEN_AKTEURE,
  TcmsClient,
  type TcmsAkteurAngaben,
  type TcmsClientOptionen,
  type TcmsEingabe,
  type TcmsErgebnis,
} from './client';
export {
  holeOffeneNachrichten,
  meldeNachrichtUnzustellbar,
  meldeNachrichtZugestellt,
  MAX_NACHRICHTEN_JE_ABRUF,
  NACHRICHT_UNZUSTELLBAR_GRUENDE,
  type NachrichtUnzustellbarGrund,
  type OffeneNachricht,
} from './nachrichten';
export * from './fehler';
export { MELDUNG_UNGESENDET_AUFBEWAHRUNG_MS, MELDUNG_WIEDERHOLUNG_FENSTER_MS } from './meldung';
