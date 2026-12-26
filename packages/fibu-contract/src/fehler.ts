// =============================================================================
// Antwortumschlag und Fehlercodes des fibu-Vertrags (ADR 0001 §3)
// Fachkatalog: FIBU-POST-STEPUP-001, FIBU-POST-FOUREYES-001 (Verweigerungsgründe)
//
// Statuscodes, Fehlerobjekt, Umschlag und `DienstFehlerBasis` kommen
// unverändert aus dem Tax-CMS (vendort, `basis/fehler-basis.ts`); hier stehen
// nur die Grundlisten von fibu und die daran gebundenen Schemas. Strenger als
// im Tax-CMS: Ein 409 trägt immer einen Konfliktgrund, und beide Gründe stehen
// je Endpunkt im Register (`verweigerungen`, `konflikte`); ein 403 oder 409,
// dessen Grund der Eintrag nicht nennt, ist ein Protokollfehler
// (`fehlerSchemaFuer` in endpunkte.ts). Was der Akteur nicht sehen darf
// (fremder Tenant, fremder Mandant, fremde Prüferfreigabe, unbekannte ID), ist
// immer 404 ohne Grund – kein Existenz-Orakel.
//
// `503 ZEITLIMIT` heißt immer: Nichts ist geändert, die Anfrage darf wiederholt werden,
// auch nach einem Abriss der Datenbankverbindung. `500 INTERN` sagt über den Ausgang nichts.
// Trägt es eine `meldung`, riss die Verbindung beim Speichern: Die Änderung kann gespeichert
// sein, also erst den Stand lesen und nicht von selbst wiederholen.
// =============================================================================

import type { z } from 'zod';
import {
  DienstFehlerBasis,
  fehlerSchemaMit,
  umschlagSchema,
  type FehlerCode,
  type FehlerGruende,
} from './basis/fehler-basis';

export * from './basis/fehler-basis';

/**
 * Grund eines `403 NICHT_BERECHTIGT` (feste Liste, nie Freitext). Nur für
 * Objekte, die der Akteur sehen darf:
 *
 *   RECHT_FEHLT              `rechte` der Bestätigung enthält das Recht des
 *                            Endpunkts nicht (buchen, festschreiben, verwalten)
 *   ERNEUTE_ANMELDUNG        `stp` fehlt, nennt eine andere Aktion, ist zu alt
 *                            oder seine Freigabe-ID wurde schon eingelöst
 *                            (FIBU-POST-STEPUP-001); die Konsole holt die
 *                            erneute Anmeldung ein und wiederholt einmal
 *   VIER_AUGEN               dieselbe Person hat erfasst oder eingereicht und
 *                            will festschreiben, ohne Ausnahme der Leitung
 *                            (FIBU-POST-FOUREYES-001)
 *   PORTAL_GESPERRT          taxone ist für diesen Mandanten im Portal nicht
 *                            freigeschaltet (FIBU-PORTAL-001)
 *   FREIGABE_NICHT_GUELTIG   eigene Prüferfreigabe, aber widerrufen, abgelaufen
 *                            oder noch nicht gültig (FIBU-AUDITOR-ACCESS-001)
 */
export const VERWEIGERUNG_GRUENDE = [
  'RECHT_FEHLT',
  'ERNEUTE_ANMELDUNG',
  'VIER_AUGEN',
  'PORTAL_GESPERRT',
  'FREIGABE_NICHT_GUELTIG',
] as const;

export type VerweigerungGrund = (typeof VERWEIGERUNG_GRUENDE)[number];

/**
 * Grund eines `409 KONFLIKT` (feste Liste, nie Freitext). Die Konsole wählt
 * danach ihre feste Meldung; `meldung` ergänzt sie für Nutzer.
 *
 *   ZWISCHENZEITLICH_GEAENDERT  erwartete Version passt nicht,
 *                               Schreibkonflikt der Datenbank, der auch nach
 *                               begrenzter Wiederholung im Dienst bleibt, oder
 *                               eine andere Änderung läuft zu lange; an jedem
 *                               schreibenden Endpunkt für Personen möglich (der
 *                               Systemakteur bekommt dafür 503 ZEITLIMIT)
 *   STATUS_UNPASSEND            Objekt steht nicht im Status, den die Aktion
 *                               verlangt (z. B. Stapel nicht in Prüfung);
 *                               `felder.ursache` nennt den Code aus
 *                               `STATUS_URSACHEN`
 *   NICHT_AUSGEGLICHEN          Soll ≠ Haben oder leerer Stapel
 *                               (FIBU-POST-BALANCE-001)
 *   ZEITRAUM_GESPERRT           Wirtschaftsjahr oder Zeitraum gesperrt
 *                               (FIBU-PERIOD-LOCK-001)
 *   BERICHTIGUNG_NOETIG         geprüfte oder abgegebene Erklärung oder gesperrtes
 *                               Umsatzsteuerjahr betroffen; erst die Berichtigung
 *                               bestätigen. `felder.conflictKeys` nennt die
 *                               Schlüssel für `berichtigungBestaetigen`; bei
 *                               Anlagegütern die betroffenen Zeiträume, bestätigt
 *                               wird dort mit `correctionReason` in der Anfrage
 *   BEREITS_VORHANDEN           eindeutiger Wert schon vergeben (Betrieb,
 *                               Wirtschaftsjahr, Konto)
 *   BEREITS_STORNIERT           Buchung ist schon storniert
 *   ZEITRAUM_NICHT_BEENDET      Voranmeldungszeitraum am Berliner Kalendertag
 *                               noch nicht abgelaufen (FIBU-USTVA-001)
 *   VORGANG_ABGESCHLOSSEN       Vorgang hat schon ein anderes Ergebnis bzw. eine
 *                               andere Bestätigung (ELSTER, Abholung, Zeitstempel
 *                               eines Siegels)
 *   IDEMPOTENZ_ABWEICHUNG       derselbe Schlüssel mit anderem Inhalt (Beleg:
 *                               Dokumentversion mit anderem SHA-256)
 *   SHOP_GESPERRT               Shop-Feed blockiert; erst entsperren
 *                               (FIBU-SHOP-FEED-001)
 *   TAXONE_ABGELEHNT            fachliche Ablehnung im taxone-Kern; `meldung`
 *                               ist der Text für die Mandantin
 *   BANKKONTO_FEHLT             Kontoauszug ohne Zielkonto: kein Bankkonto eingerichtet
 *                               oder mehrere ohne Standardkonto (FIBU-BANK-001)
 *   BANKKONTO_ABWEICHEND        Kontoauszug mit der IBAN eines anderen Kontos als des
 *                               Zielkontos (FIBU-BANK-001)
 *
 * Die beiden BANKKONTO-Gründe nennt nur `belegEinreichen`. Es liegt dann an der Einrichtung,
 * nicht an der Datei: Der Dienst hat nichts vermerkt, und dieselbe Dokumentversion lässt
 * sich nach der Einrichtung unverändert noch einmal einreichen (FP-A5-04, FP-A7-06). Liegt
 * es an der Datei, etwa bei Buchungen mehrerer Konten, ist die Antwort 200 mit
 * `abgewiesen` (`AUSZUG_ABWEISUNGEN`); die Fassung ist dann erledigt.
 */
export const KONFLIKT_GRUENDE = [
  'ZWISCHENZEITLICH_GEAENDERT',
  'STATUS_UNPASSEND',
  'NICHT_AUSGEGLICHEN',
  'ZEITRAUM_GESPERRT',
  'BERICHTIGUNG_NOETIG',
  'BEREITS_VORHANDEN',
  'BEREITS_STORNIERT',
  'ZEITRAUM_NICHT_BEENDET',
  'VORGANG_ABGESCHLOSSEN',
  'IDEMPOTENZ_ABWEICHUNG',
  'SHOP_GESPERRT',
  'TAXONE_ABGELEHNT',
  'BANKKONTO_FEHLT',
  'BANKKONTO_ABWEICHEND',
] as const;

export type KonfliktGrund = (typeof KONFLIKT_GRUENDE)[number];

/**
 * Ursache eines `409 STATUS_UNPASSEND` (feste Liste, nie Freitext). Sie steht als einziger
 * Eintrag in `felder.ursache` (`statusUrsache` liest sie); welche ein Endpunkt nennt, steht im
 * Register (`statusUrsachen`). Betrifft sie einzelne Buchungen des Stapels, nennt zusätzlich
 * `buchungen.<Buchungs-ID>` jede davon mit demselben Code, wie bei UNGUELTIG. Neue Fälle
 * bekommen einen neuen Code; ein Code wird nie umgedeutet.
 */
export const STATUS_URSACHEN = [
  // ---- Stapel -------------------------------------------------------------------------
  /** Der Stapel ist festgeschrieben und unveränderlich (FIBU-POST-IMMUTABLE-001). */
  'STAPEL_FESTGESCHRIEBEN',
  /** Der Stapel ist kein Entwurf, sondern in Prüfung; zuerst zurückgeben. */
  'STAPEL_KEIN_ENTWURF',
  /** Der Stapel ist nicht in Prüfung, also nichts zurückzugeben. */
  'STAPEL_NICHT_IN_PRUEFUNG',
  /** Der Stapel enthält Buchungen; zuerst die Buchungen löschen. */
  'STAPEL_ENTHAELT_BUCHUNGEN',
  /** Der Stapel gehört zu einem anderen Wirtschaftsjahr als die Buchung. */
  'STAPEL_ANDERES_WIRTSCHAFTSJAHR',
  // ---- Buchung, Storno und Neubuchung ----------------------------------------------------
  /** Storno verlangt eine festgeschriebene Buchung; einen Entwurf direkt ändern. */
  'BUCHUNG_NICHT_FESTGESCHRIEBEN',
  /** Die Buchung ist selbst ein Storno und wird nicht erneut storniert. */
  'BUCHUNG_IST_STORNO',
  /** Neubuchung vor ihrem Storno: zuerst das Storno festschreiben. */
  'STORNO_NICHT_FESTGESCHRIEBEN',
  /** Auf dem Storno baut eine Neubuchung auf; zuerst die Neubuchung löschen. */
  'STORNO_HAT_NEUBUCHUNG',
  /** Steuerschlüssel seit dem Erfassen neu belegt; Buchung prüfen und neu speichern. */
  'STEUERSCHLUESSEL_NEU_BELEGT',
  // ---- Umsatz und Arbeitsposition --------------------------------------------------------
  /** Die Arbeitsposition ist schon gebucht. */
  'POSITION_GEBUCHT',
  /** Die Arbeitsposition gehört zu einer anderen Buchung als der genannten. */
  'POSITION_ANDERE_BUCHUNG',
  /** Umsatz oder Quelldatensatz steht schon in einer anderen Buchung. */
  'QUELLE_SCHON_GEBUCHT',
  /** Der Quelldatensatz ist eine offene Arbeitsposition; dort buchen. */
  'QUELLE_IST_ARBEITSPOSITION',
  // ---- Geldtransit -----------------------------------------------------------------------
  /** Position eines bestätigten Geldtransits bleibt in ihrem Stapel. */
  'GELDTRANSIT_POSITION',
  /** Systembuchung eines Geldtransits; sie wird nicht geändert und entfällt nur mit ihrem Stapel. */
  'GELDTRANSIT_SYSTEMBUCHUNG',
  /** Die Gegenbuchung des Geldtransits ist schon festgeschrieben. */
  'GELDTRANSIT_FESTGESCHRIEBEN',
  // ---- Mandant, Betrieb und Wirtschaftsjahr ------------------------------------------------
  /** Der Mandant ist anonymisiert. */
  'MANDANT_ANONYMISIERT',
  /** Der Betrieb ist nicht aktiv. */
  'BETRIEB_INAKTIV',
  /** Das Wirtschaftsjahr beginnt nicht im Beginnmonat des Betriebs (FIBU-UNIT-001). */
  'BEGINNMONAT_ABWEICHEND',
  /** Das Wirtschaftsjahr ist schon gesperrt. */
  'JAHR_SCHON_GESPERRT',
  /** Offene Revision des Steuerschlüssels mit einer anderen Regel (FIBU-TAX-KEY-001). */
  'STEUERSCHLUESSEL_ANDERE_REGEL',
  // ---- Anlagen (FIBU-AFA-001) --------------------------------------------------------------
  /** Der Abgang ist schon erfasst; war er ein Irrtum, zuerst widerrufen. */
  'ABGANG_ERFASST',
  /** Es ist kein Abgang erfasst. */
  'ABGANG_FEHLT',
  /** Das Anlagegut ist stillgelegt. */
  'ANLAGE_STILLGELEGT',
  /** Buchungen nennen das Anlagegut; zuerst löschen oder stornieren. */
  'ANLAGE_GEBUCHT',
  /** Beweglichkeit oder selbständige Nutzbarkeit ist noch anzugeben. */
  'ANLAGE_PRUEFPFLICHTIG',
  /** Die Änderung betrifft gebuchte AfA; zuerst deren Buchung stornieren oder löschen. */
  'AFA_GEBUCHT',
  /** Die AfA des Sammelpostens ist ganz gebucht und lässt sich nicht neu verteilen. */
  'SAMMELPOSTEN_AFA_GEBUCHT',
  /** Der Beleg ist schon als Aufwand gebucht und wäre mit AfA doppelt abgezogen. */
  'BELEG_ALS_AUFWAND_GEBUCHT',
  // ---- Gesellschafter -----------------------------------------------------------------------
  /** Eine Buchung nennt die Person; änderbar ist nur noch der Austritt. */
  'GESELLSCHAFTER_GEBUCHT',
  /** Eine Buchung nach dem angegebenen Austritt nennt die Person. */
  'BUCHUNG_NACH_AUSTRITT',
  /** Der Austritt ist schon eingetragen. */
  'AUSTRITT_EINGETRAGEN',
  // ---- Ist-Versteuerung (FIBU-CASH-VAT-001) --------------------------------------------------
  /** Der Zeitraum überschneidet sich mit einer schon erfassten Gestattung. */
  'GESTATTUNG_UEBERSCHNEIDET',
  /** Das Ende der Gestattung ist schon eingetragen. */
  'GESTATTUNG_BEENDET',
  /**
   * Festgeschriebene Umsätze im Zeitraum müssten zu einem anderen Tag versteuert werden; zuerst
   * stornieren und danach neu buchen, oder einen anderen Tag wählen.
   */
  'GESTATTUNG_UMSATZ_FESTGESCHRIEBEN',
  // ---- Abgaben, Prüfung und Freigaben --------------------------------------------------------
  /** Der Entwurf ist geprüft, abgegeben oder abgelöst. */
  'ENTWURF_ABGESCHLOSSEN',
  /** Eine jüngere Revision oder spätere Buchung hat den Entwurf überholt; neu berechnen. */
  'ENTWURF_UEBERHOLT',
  /** Der Prüfungsbestand ist noch nicht abgeschlossen. */
  'PRUEFBESTAND_OFFEN',
  /** Der Inhalt des Prüfungsbestands ist nach der Aufbewahrungsfrist entfernt. */
  'PRUEFBESTAND_ENTFERNT',
  /** Die Prüferfreigabe ist schon widerrufen. */
  'FREIGABE_WIDERRUFEN',
  // ---- Shop-Feed -------------------------------------------------------------------------------
  /** Der Shop-Feed ist nicht gesperrt. */
  'SHOP_NICHT_GESPERRT',
  /** Die Shop-Anbindung ist deaktiviert. */
  'SHOP_DEAKTIVIERT',
] as const;

export type StatusUrsache = (typeof STATUS_URSACHEN)[number];

/** Feldname der Ursache in `felder` eines `409 STATUS_UNPASSEND`. */
export const URSACHE_FELD = 'ursache';

/** Ursache eines `409 STATUS_UNPASSEND`; `undefined`, wenn keine bekannte genannt ist. */
export function statusUrsache(
  fehler: Readonly<{
    konflikt?: string | undefined;
    felder?: Readonly<Record<string, readonly string[]>> | undefined;
  }>,
): StatusUrsache | undefined {
  if (fehler.konflikt !== 'STATUS_UNPASSEND') return undefined;
  const genannt = fehler.felder?.[URSACHE_FELD]?.[0];
  return STATUS_URSACHEN.find((ursache) => ursache === genannt);
}

/**
 * Prüfcode eines `400 UNGUELTIG` (feste Liste, nie Freitext; E3, 18.12.2026, Prüfbericht
 * D-83). `felder` eines UNGUELTIG ist Pflicht und nennt je betroffenem Feldpfad (Pfad im
 * Body mit Punkten, `_` für die Anfrage als Ganzes) einen oder mehrere Codes dieser Liste.
 * Beim Einreichen und Festschreiben nennt `buchungen.<Buchungs-ID>` zusätzlich zu `_` jede
 * betroffene Buchung des Stapels (FP-V2-N01); `betroffeneBuchungen` ordnet sie zu.
 * Die Konsole zeigt je Code einen festen Text; `meldung` bleibt für Protokoll und
 * Fehlersuche und erreicht keine Oberfläche. Neue Prüfungen bekommen einen neuen Code; ein
 * Code wird nie umgedeutet.
 */
export const UNGUELTIG_GRUENDE = [
  // ---- Anfrage und Schema (API, vor jedem Handler) ----------------------------------
  /** Pflichtangabe fehlt (Schema). */
  'PFLICHTANGABE_FEHLT',
  /** Wert hat nicht das verlangte Format oder den verlangten Typ (Schema). */
  'FORMAT_UNGUELTIG',
  /** Wert ist zu lang, zu kurz, zu groß, zu klein oder hat zu viele Einträge (Schema). */
  'AUSSERHALB_GRENZEN',
  /** Angabe, die der Endpunkt nicht kennt (strenges Schema). */
  'UNBEKANNTE_ANGABE',
  /** Wert ist nicht zulässig (Schema, sonstige Prüfung). */
  'WERT_UNZULAESSIG',
  /** Aufbau der Anfrage passt nicht zum Endpunkt (Body, Query, Content-Type, JSON). */
  'ANFRAGE_FORMAT',
  /** Die übermittelte Datei ist leer. */
  'DATEI_LEER',
  /** Die Datenbank kann den Wert nicht speichern (Zeichen, Format). */
  'NICHT_SPEICHERBAR',
  // ---- Domainlogik (`DomainError` aus @fibu/domain) -------------------------------
  'BETRAG_UNGUELTIG',
  'WAEHRUNG_UNPASSEND',
  'DATUM_UNGUELTIG',
  'ZUSTAND_UNPASSEND',
  'QUELLBEZUG_UNGUELTIG',
  'BUCHUNG_NICHT_AUSGEGLICHEN',
  'BELEGZUORDNUNG_UNGUELTIG',
  'STEUERANGABE_UNGUELTIG',
  'ZEITRAUM_UNGUELTIG',
  'ANLAGE_UNGUELTIG',
  'BUCHUNG_UNGUELTIG',
  // ---- taxone-Kern an Endpunkten ohne Konfliktgrund ----------------------------------
  /** Der taxone-Kern hat die Angabe abgelehnt (Endpunkt ohne Konfliktgrund im Register). */
  'TAXONE_EINGABE',
  // ---- Prüfungen der Fachoperationen (je Prüfung ein Code) ---------------------------
  // ---- Allgemein ----
  /** Bezeichnung oder Name ist nach dem Kürzen zu kurz. */
  'BEZEICHNUNG_ZU_KURZ',
  /** Begründung ist nach dem Kürzen kürzer als verlangt. */
  'BEGRUENDUNG_ZU_KURZ',
  /** Beginn eines Zeitraums liegt nach seinem Ende. */
  'BEGINN_NACH_ENDE',
  /** Dieselbe Kennung steht mehrfach in einer Liste. */
  'EINTRAG_DOPPELT',
  /** Eine Liste, die mindestens einen Eintrag braucht, ist leer. */
  'KEINE_EINTRAEGE',
  // ---- Buchen: Kopf und Zeilen ----
  /** Buchungstext hat weniger als drei Zeichen. */
  'BUCHUNGSTEXT_ZU_KURZ',
  /** Belegnummer fehlt oder hat mehr als 100 Zeichen. */
  'BELEGNUMMER_UNGUELTIG',
  /** Manuelle Buchung hat nicht 2 bis 100 Zeilen. */
  'ZEILENZAHL_UNGUELTIG',
  /** Vorgangsbuchung hat nicht 1 bis 100 Komponenten. */
  'KOMPONENTENZAHL_UNGUELTIG',
  /** Zeile trägt nicht genau einen Betrag, entweder im Soll oder im Haben. */
  'ZEILE_OHNE_SOLL_ODER_HABEN',
  /** Betrag ist keine nicht negative Zahl mit höchstens zwei Nachkommastellen (volle Cent). */
  'BETRAGSFORMAT_UNGUELTIG',
  /** Betrag ist nicht größer als null. */
  'BETRAG_NICHT_POSITIV',
  /** Steuerlicher Betrag ist nicht auf volle Cent gerundet. */
  'BETRAG_NICHT_CENTGENAU',
  /** Konto ist im Wirtschaftsjahr nicht eingerichtet. */
  'KONTO_UNBEKANNT',
  /** Gesellschafter an einer Zeile, deren Konto kein Privatkonto ist. */
  'GESELLSCHAFTER_NUR_AUF_PRIVATKONTO',
  /** Anlagegut an einer Zeile, deren Konto kein Anlagekonto ist. */
  'ANLAGEGUT_NUR_AUF_ANLAGEKONTO',
  /** Gesellschafter ist unbekannt oder war am Buchungstag nicht beteiligt. */
  'GESELLSCHAFTER_UNBEKANNT',
  /** Anlagegut ist unbekannt oder gehört zu einem anderen Mandanten. */
  'ANLAGEGUT_UNBEKANNT',
  /** Zeile auf einem Privatkonto ohne Gesellschafter. */
  'PRIVATKONTO_OHNE_GESELLSCHAFTER',
  /** Zeile auf einem Anlagekonto ohne Anlagegut. */
  'ANLAGEKONTO_OHNE_ANLAGEGUT',
  /** Anlagegut oder Abschreibungszeile gehört zu einem anderen Betrieb des Mandanten. */
  'ANLAGEGUT_ANDERER_BETRIEB',
  /** Sammelposten auf einem anderen Anlagekonto oder anderes Anlagegut auf dem Sammelkonto. */
  'SAMMELPOSTEN_KONTO_ABWEICHEND',
  /** Habenzeile auf einem Anlagekonto, die weder AfA noch Storno ist. */
  'ANLAGEKONTO_HABEN_UNZULAESSIG',
  /**
   * Anlagekonto weicht von dem ab, auf dem das Anlagegut gebucht ist (`assetAccountCode`
   * in `anlageLesen`); beim Festschreiben an jeder betroffenen Buchung.
   */
  'ANLAGEKONTO_ABWEICHEND',
  /** Zugänge des Anlageguts übersteigen mit dieser Zeile die Anschaffungskosten. */
  'ZUGANG_UEBER_ANSCHAFFUNGSKOSTEN',
  // ---- Buchen: Steuer ----
  /** Steuerschlüssel ist unbekannt oder im Wirtschaftsjahr nicht gültig. */
  'STEUERSCHLUESSEL_UNBEKANNT',
  /** Steuerregel ist unbekannt oder im Wirtschaftsjahr nicht gültig. */
  'STEUERREGEL_UNBEKANNT',
  /** Buchungszweck ist unbekannt. */
  'BUCHUNGSZWECK_UNBEKANNT',
  /** Gewählter Steuerschlüssel gehört zu einer anderen Steuerregel. */
  'STEUERSCHLUESSEL_PASST_NICHT_ZUR_REGEL',
  /** Steuerschlüssel ist für das Konto gesperrt. */
  'STEUERSCHLUESSEL_FUER_KONTO_UNZULAESSIG',
  /**
   * Nicht mehr vergeben: Die manuelle Buchung nimmt Steuerregel, Satz und
   * Rechnungsangaben an. Bleibt für ältere Antworten im Vertrag.
   */
  'STEUERSCHLUESSEL_NUR_GEFUEHRT',
  /** Steuerschlüssel ohne Steuer ergäbe einen Steuerbetrag (Katalog widersprüchlich). */
  'STEUERSCHLUESSEL_WIDERSPRUECHLICH',
  /** Zeilen auf dem Steuerkonto weichen von der berechneten Steuer ab. */
  'STEUERZEILE_ABWEICHEND',
  /** Steuersatz ist kein Dezimalbruch von 0 bis 1 mit höchstens sechs Nachkommastellen. */
  'STEUERSATZ_UNGUELTIG',
  /** Steuersatz ist nicht größer als 0 und kleiner als 1. */
  'STEUERSATZ_AUSSERHALB_BEREICH',
  /** Steuersatz des Belegs weicht vom Satz der Steuerregel ab. */
  'STEUERSATZ_PASST_NICHT_ZUR_REGEL',
  /** OSS-Sachverhalt ohne Steuersatz des Bestimmungslands. */
  'OSS_STEUERSATZ_FEHLT',
  /** OSS-Konto passt nicht zur Leistungsart der Steuerregel (Lieferung, Dienstleistung). */
  'OSS_KONTO_PASST_NICHT_ZUR_REGEL',
  /** Geldtransitkonto mit einer Steuerregel oder einem Schlüssel mit Steuer. */
  'GELDTRANSIT_NUR_OHNE_STEUER',
  /** Steuerkomponente ohne Steuersatz (Steuerfakten). */
  'STEUERSATZ_FEHLT',
  /** Steuerliche Buchung in Fremdwährung ohne nachweisbare Umrechnung in EUR. */
  'FREMDWAEHRUNG_OHNE_UMRECHNUNG',
  /** Pflichtangaben der Rechnung fehlen für eine steuerliche Buchung. */
  'RECHNUNGSANGABEN_FEHLEN',
  /** Eine Journalzeile würde mehreren Steuerkomponenten zugeordnet. */
  'JOURNALZEILE_MEHRFACH_ZUGEORDNET',
  // ---- Buchen: Quellen, EÜR-Zuordnung und Korrektur ----
  /** Quelldatensatz ist nicht buchbar oder gehört zu einem anderen Mandanten. */
  'QUELLDATENSATZ_NICHT_BUCHBAR',
  /** Abschreibungszeile ist fremd oder schon gebucht. */
  'ABSCHREIBUNGSZEILE_NICHT_BUCHBAR',
  /** Betrag auf dem Anlagekonto weicht von den verknüpften Abschreibungszeilen ab. */
  'ABSCHREIBUNG_BETRAG_ABWEICHEND',
  /** Quelldaten mit verschiedenen Zahlungsdaten ohne angegebenes Zahlungsdatum. */
  'ZAHLUNGSDATUM_NICHT_EINDEUTIG',
  /** AfA-Buchung mit Zahlungsdatum oder anderer Zuordnung als unbar. */
  'AFA_NUR_UNBAR',
  /** Zahlungsquelldatensatz als unbarer Vorgang markiert. */
  'ZAHLUNGSQUELLE_NICHT_UNBAR',
  /** Zehn-Tage-Regel ohne Zahlungsdatum. */
  'ZEHN_TAGE_REGEL_OHNE_ZAHLUNGSDATUM',
  /** Einlage oder Entnahme ohne Geldfluss mit Zahlungsquelle oder Zahlungsdatum. */
  'UNBARE_EINLAGE_MIT_ZAHLUNG',
  /** AfA-Buchung als Einlage oder Entnahme ohne Geldfluss. */
  'AFA_KEINE_EINLAGE_ODER_ENTNAHME',
  /** Umsatzsteuerjahr des Zeitraums ist nicht eingerichtet. */
  'UMSATZSTEUERJAHR_FEHLT',
  /** Angegebene Fälligkeit weicht von der gesetzlichen Fälligkeit ab. */
  'FAELLIGKEIT_WEICHT_AB',
  /** Neubuchung ohne festgeschriebenes und storniertes Original. */
  'KORREKTUR_OHNE_STORNO',
  /**
   * Zum Original gibt es schon eine Neubuchung; eine weitere nur mit
   * `confirmAdditionalCorrection: true`.
   */
  'WEITERE_NEUBUCHUNG_BESTAETIGEN',
  /** Für die Quellart ist kein Geldkonto hinterlegt. */
  'QUELLART_OHNE_GELDKONTO',
  /** Buchungsbetrag der Zahlungsquelle lässt sich nicht ableiten. */
  'QUELLBETRAG_NICHT_ABLEITBAR',
  /** Arbeitsposition gehört nicht zum Stapel. */
  'ARBEITSPOSITION_NICHT_IM_STAPEL',
  /** Beleg gehört nicht zur Buchhaltung oder hat keine Originalfassung. */
  'BELEG_UNBEKANNT',
  // ---- Buchen: Stapel, Zeiträume und Übergänge ----
  /** Für Tag oder Jahr ist kein Wirtschaftsjahr eingerichtet. */
  'WIRTSCHAFTSJAHR_FEHLT',
  /** Stapelzeitraum liegt nicht vollständig im Wirtschaftsjahr des Betriebs. */
  'STAPELZEITRAUM_AUSSERHALB_WIRTSCHAFTSJAHR',
  /** Buchungsdatum liegt außerhalb des Stapelzeitraums. */
  'DATUM_AUSSERHALB_STAPEL',
  /** Buchungsdatum liegt nicht im Wirtschaftsjahr des Stapels. */
  'DATUM_AUSSERHALB_STAPELJAHR',
  /** Zielstapel gehört zu einem anderen Betrieb. */
  'ZIELSTAPEL_ANDERER_BETRIEB',
  /** Stapel ohne Zeitraum oder ohne automatische Befüllung soll befüllt werden. */
  'STAPEL_NICHT_AUTOMATISCH',
  /** Leerer Stapel soll zurückgegeben werden. */
  'STAPEL_LEER',
  /** Stapel hat noch nicht gebuchte Arbeitspositionen. */
  'ARBEITSPOSITIONEN_OFFEN',
  /** Stapel hat mehr Buchungszeilen, als ein Übergang verarbeitet. */
  'STAPEL_ZU_GROSS',
  /** Konfliktschlüssel der Berichtigung sind leer, zu viele oder ungültig. */
  'KONFLIKTSCHLUESSEL_UNGUELTIG',
  /** Storno läge vor dem Buchungsdatum der Originalbuchung. */
  'STORNO_VOR_ORIGINAL',
  // ---- Einrichtung ----
  /** Ende des Wirtschaftsjahres liegt außerhalb des regulären Jahres. */
  'WIRTSCHAFTSJAHRESENDE_AUSSERHALB',
  /** Wirtschaftsjahr beginnt nicht am Monatsersten des Betriebs. */
  'WIRTSCHAFTSJAHRESBEGINN_UNPASSEND',
  /** Vorjahressumme der Sondervorauszahlung ohne Monatszahlung mit Dauerfristverlängerung. */
  'SONDERVORAUSZAHLUNG_NUR_DAUERFRIST',
  /** Dauerfristverlängerung ohne Voranmeldungen. */
  'DAUERFRIST_OHNE_VORANMELDUNG',
  /** Kontenrahmen ist unbekannt. */
  'KONTENRAHMEN_UNBEKANNT',
  // ---- Anlagegüter ----
  /** Kalendertag liegt in der Zukunft. */
  'DATUM_IN_ZUKUNFT',
  /** Inbetriebnahme liegt vor der Anschaffung. */
  'INBETRIEBNAHME_VOR_ANSCHAFFUNG',
  /** Betrieblicher Nutzungsanteil liegt nicht zwischen 10 und 100 Prozent. */
  'NUTZUNGSANTEIL_UNZULAESSIG',
  /** Voraussetzungen der gewählten Abschreibungsmethode sind nicht erfüllt. */
  'ABSCHREIBUNGSMETHODE_UNZULAESSIG',
  /** Methode wird bei abweichendem Wirtschaftsjahr nicht gerechnet (degressiv, Sammelposten). */
  'ABSCHREIBUNGSMETHODE_NUR_KALENDERJAHR',
  /** Sammelposten-Wahl weicht von der Wahl des Anschaffungsjahres ab. */
  'SAMMELPOSTEN_WAHL_ABWEICHEND',
  /** Anschaffungskosten sind niedriger als die schon gebuchten Zugänge. */
  'ANSCHAFFUNGSKOSTEN_UNTER_ZUGANG',
  /**
   * Stichtag der AfA früherer Jahre ist nicht das Ende eines gesperrten oder in fibu
   * nicht geführten Wirtschaftsjahres seit der Anschaffung.
   */
  'VORJAHRES_AFA_STICHTAG_UNZULAESSIG',
  /** AfA früherer Jahre übersteigt die Anschaffungskosten. */
  'VORJAHRES_AFA_UEBER_KOSTEN',
  /** Abgang liegt nicht nach dem Stichtag der AfA früherer Jahre. */
  'ABGANG_VOR_STICHTAG',
  /**
   * Abgang liegt vor der Anschaffung. Das Buchungsdatum des Zugangs zählt nicht: Die
   * Rechnung darf nach dem Abgang gebucht oder bezahlt sein.
   */
  'ABGANG_VOR_ZUGANG',
  // ---- Abgaben ----
  /** Zeitraum passt nicht zur Erklärungsart. */
  'ZEITRAUM_PASST_NICHT_ZUR_ERKLAERUNGSART',
  /** Die Erklärung oder Auswertung wird je Betrieb erstellt; der Betrieb fehlt. */
  'BETRIEB_ERFORDERLICH',
  /** Umsatzsteuerliche Meldung umfasst alle Betriebe; ein Betrieb ist angegeben. */
  'BETRIEB_UNZULAESSIG',
  /** Kennzahlen des gespeicherten Entwurfs sind ungültig. */
  'ENTWURF_KENNZAHLEN_UNGUELTIG',
  /** Erklärungsart geht in diesem Stand nicht über ELSTER. */
  'ABGABEART_NICHT_UEBER_ELSTER',
  /** Erklärungsart lässt sich in dieser Ansicht nicht prüfen. */
  'ABGABEART_NICHT_PRUEFBAR',
  /** Entwurf hat sperrende Abweichungen. */
  'ENTWURF_HAT_SPERRENDE_ABWEICHUNGEN',
  /** Ergebnis passt nicht zum Modus des ELSTER-Vorgangs. */
  'ERGEBNIS_PASST_NICHT_ZUM_MODUS',
  // ---- Auswertungen ----
  /** Prüfungsbestand bei einem anderen Export als dem Prüfdossier. */
  'PRUEFUNGSBESTAND_NUR_FUER_DOSSIER',
  /** DATEV-Berater- oder Mandantennummer des Betriebs fehlt. */
  'DATEV_NUMMERN_FEHLEN',
  // ---- Bank ----
  /** Konto ist kein Geldkonto des Kontenrahmens. */
  'GELDKONTO_UNBEKANNT',
  /** Prüfziffer oder Länge der IBAN stimmt nicht (die Form allein: `FORMAT_UNGUELTIG`). */
  'IBAN_UNGUELTIG',
  // ---- Prüferzugang ----
  /** Prüfungsumfang ist leer oder enthält unbekannte Steuerbereiche. */
  'PRUEFUNGSUMFANG_UNGUELTIG',
  /** Umfang nach Wirtschaftsjahren ohne ausgewähltes Wirtschaftsjahr. */
  'WIRTSCHAFTSJAHRE_FEHLEN',
  /** Freigabe endet vor dem heutigen Kalendertag. */
  'FREIGABE_ENDET_IN_VERGANGENHEIT',
  // ---- Shop ----
  /** Basis-URL des Shop-Feeds ist ungültig. */
  'BASIS_URL_UNGUELTIG',
  /** Schlüssel des Shop-Feeds ist ungültig (Key-ID, Schlüssel oder Gültigkeit). */
  'FEED_SCHLUESSEL_UNGUELTIG',
  /** Feed- und Signierschlüssel verwenden dieselbe Key-ID. */
  'FEED_SCHLUESSEL_NICHT_VERSCHIEDEN',
  // ---- System: Belege und Abholung ----
  /** SHA-256 passt nicht zur Datei. */
  'SHA256_ABWEICHUNG',
  /** Die Konsole hat unter einer anderen Ablageklasse abgelegt. */
  'ABLAGEKLASSE_ABWEICHUNG',
  /** Ablageklasse passt nicht zur Quelle der Datei. */
  'ABLAGEKLASSE_PASST_NICHT_ZUR_QUELLE',
  /** Art der Bestätigung (Datei, Nachricht) passt nicht zur Abholung. */
  'ABHOLUNG_ART_UNPASSEND',
  /** Nur Dateien lassen sich abweisen. */
  'NUR_DATEIEN_ABWEISBAR',
  /** Der Schritt ist dem Systemakteur vorbehalten. */
  'AKTION_NUR_FUER_SYSTEM',
  // ---- System: Zeitstempel der Tagessiegel (E13) ----
  /**
   * Die Antwort ist kein gültiger, signierter RFC-3161-Zeitstempel (Status, Aufbau,
   * Signatur, Zweck des Zertifikats oder Bindung an das Zertifikat).
   */
  'ZEITSTEMPEL_UNGUELTIG',
  /** Der Zeitstempel bindet nicht den Stempelwert dieses Siegels. */
  'ZEITSTEMPEL_FREMDER_WERT',
  /** Die Zeit des Zeitstempels liegt vor der Versiegelung oder in der Zukunft. */
  'ZEITSTEMPEL_ZEIT_UNPLAUSIBEL',
] as const;

export type UngueltigGrund = (typeof UNGUELTIG_GRUENDE)[number];

const UNGUELTIG_MENGE: ReadonlySet<string> = new Set(UNGUELTIG_GRUENDE);

/** `felder` eines UNGUELTIG: Feldpfad → Prüfcodes. */
export type UngueltigFelder = Readonly<Record<string, readonly UngueltigGrund[]>>;

/** Pfad für die Anfrage als Ganzes in `felder`. */
export const GANZE_ANFRAGE = '_';

/** Ob `felder` ein gültiger Satz von Prüfcodes ist (mindestens ein Feld, je Feld ein Code). */
export function sindPruefcodes(
  felder: Readonly<Record<string, readonly string[]>> | undefined,
): boolean {
  if (felder === undefined) return false;
  const listen = Object.values(felder);
  return (
    listen.length > 0 && listen.every((l) => l.length > 0 && l.every((c) => UNGUELTIG_MENGE.has(c)))
  );
}

/** Die beiden Grundlisten von fibu. */
const GRUENDE: FehlerGruende<VerweigerungGrund, KonfliktGrund> = {
  verweigerungen: VERWEIGERUNG_GRUENDE,
  konflikte: KONFLIKT_GRUENDE,
};

/**
 * Fehler im Umschlag: `grund` genau bei 403 (aus `fehlerSchemaMit`),
 * `konflikt` genau bei 409 (dort zusätzlich Pflicht), Feldnamen in `felder`
 * höchstens 200 Zeichen.
 */
export const FehlerSchema = fehlerSchemaMit(GRUENDE)
  .refine((f) => f.code !== 'KONFLIKT' || f.konflikt !== undefined, {
    message: 'konflikt genau bei KONFLIKT',
    path: ['konflikt'],
  })
  .refine((f) => Object.keys(f.felder ?? {}).every((feld) => feld.length <= 200), {
    message: 'Feldname zu lang',
    path: ['felder'],
  })
  .refine((f) => f.code !== 'UNGUELTIG' || sindPruefcodes(f.felder), {
    message: 'UNGUELTIG nur mit Prüfcodes in felder',
    path: ['felder'],
  });

export type Fehler = z.infer<typeof FehlerSchema>;

export type Antwort<T> = { ok: true; daten: T } | { ok: false; fehler: Fehler };

export function antwortSchema<T extends z.ZodType>(daten: T) {
  return umschlagSchema(FehlerSchema, daten);
}

/** Höchste Größe eines JSON-Bodys in Bytes (wie Tax-CMS). */
export const MAX_BODY_BYTES = 256 * 1024;
/** Höchste Größe eines Belegs, den die Konsole zur Auswertung schickt. */
export const MAX_BELEG_BYTES = 25 * 1024 * 1024;
/** Höchste Größe eines Logos (wie `MAX_LOGO_BYTES` im taxone-Kern: 400 KB). */
export const MAX_LOGO_BYTES = 400 * 1024;
/** Höchste Zahl Mandanten-IDs in mandantenübergreifenden Lesepfaden (wie Tax-CMS). */
export const MAX_MANDANTEN_JE_ANFRAGE = 5000;

/**
 * Fachlicher bzw. technischer Fehler des Dienstes, den die API in den
 * Antwortumschlag übersetzt (Aufbau wie im Tax-CMS, Basis vendort). Meldungen
 * sind für Nutzer bestimmt und enthalten keine internen Details.
 *
 * `NICHT_BERECHTIGT` entsteht nur über `nichtBerechtigt(grund, meldung)`,
 * `KONFLIKT` nur über `konfliktMitGrund(grund, meldung)`: Strenger als im
 * Tax-CMS trägt jedes 409 einen Grund. Der Konstruktor weist zur Laufzeit
 * jeden Code ohne passenden Grund ab (`TypeError`, in der API `500 INTERN`).
 */
export class DienstFehler extends DienstFehlerBasis<VerweigerungGrund, KonfliktGrund> {
  constructor(code: 'UNGUELTIG', meldung: string, felder: UngueltigFelder);
  constructor(
    code: Exclude<FehlerCode, 'NICHT_BERECHTIGT' | 'KONFLIKT' | 'UNGUELTIG'>,
    meldung?: string,
    felder?: Record<string, string[]>,
  );
  constructor(
    code: 'NICHT_BERECHTIGT',
    meldung: string,
    felder: undefined,
    grund: VerweigerungGrund,
  );
  constructor(
    code: 'KONFLIKT',
    meldung: string,
    felder: Record<string, string[]> | undefined,
    grund: undefined,
    konflikt: KonfliktGrund,
  );
  constructor(
    code: FehlerCode,
    meldung?: string,
    felder?: UngueltigFelder | Record<string, string[]>,
    grund?: VerweigerungGrund,
    konflikt?: KonfliktGrund,
  ) {
    const kopie =
      felder === undefined
        ? undefined
        : Object.fromEntries(Object.entries(felder).map(([pfad, liste]) => [pfad, [...liste]]));
    super(GRUENDE, code, meldung, kopie, grund, konflikt);
    if (code === 'KONFLIKT' && konflikt === undefined) {
      throw new TypeError('DienstFehler: KONFLIKT nur mit Konfliktgrund');
    }
    if (code === 'UNGUELTIG' && !sindPruefcodes(kopie)) {
      throw new TypeError('DienstFehler: UNGUELTIG nur mit Prüfcodes aus UNGUELTIG_GRUENDE');
    }
  }
}

/**
 * Ungültige Angabe (`400`) mit Prüfcode; `feld` ist der Feldpfad im Body (Standard: die
 * Anfrage als Ganzes).
 */
export function ungueltigeAngabe(
  grund: UngueltigGrund,
  meldung: string,
  feld: string = GANZE_ANFRAGE,
): DienstFehler {
  return new DienstFehler('UNGUELTIG', meldung, { [feld]: [grund] });
}

/**
 * Fehlendes Recht auf einem für den Akteur sichtbaren Objekt (`403`). Erst
 * aufrufen, nachdem die Sichtbarkeit geprüft ist (sonst `NICHT_GEFUNDEN`).
 */
export function nichtBerechtigt(grund: VerweigerungGrund, meldung: string): DienstFehler {
  return new DienstFehler('NICHT_BERECHTIGT', meldung, undefined, grund);
}

/**
 * Konflikt (`409`) mit maschinenlesbarem Grund; nur Gründe aus `konflikte` des
 * Endpunkts. `felder` nennt betroffene Angaben (z. B. Befunde eines Belegs,
 * die der taxone-Kern beim Ausstellen meldet).
 */
export function konfliktMitGrund(
  grund: KonfliktGrund,
  meldung: string,
  felder?: Record<string, string[]>,
): DienstFehler {
  return new DienstFehler('KONFLIKT', meldung, felder, undefined, grund);
}
