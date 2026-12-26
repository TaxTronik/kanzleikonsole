// =============================================================================
// Feste Texte je Prüfcode eines 400 UNGUELTIG von fibu (E3, Prüfbericht
// docs/reviews/2026-12-17-fibu-abschluss.md, K-R02 und fibu D-83).
// Fachkatalog: FIBU-DIENST-001
//
// Die Codes stehen im vendorten Vertrag (`UNGUELTIG_GRUENDE`); die Tabelle ist
// vollständig (`satisfies`): Ein neuer Code im Vertrag bricht die Typprüfung, bis
// er hier einen Text hat. Texte für Kanzleipersonen und die Mandantin, ohne
// Werte; Feld und Zeile zeigt die Oberfläche getrennt (zustand.ts). Texte werden
// ergänzt, nie umgedeutet. Texte des Dienstes (`meldung`) erreichen keine Oberfläche.
// =============================================================================

import type { UngueltigGrund } from '@taxtronik/fibu-contract';

export const UNGUELTIG_JE_GRUND = {
  // ---- Anfrage
  PFLICHTANGABE_FEHLT: 'Bitte füllen Sie dieses Feld aus.',
  FORMAT_UNGUELTIG: 'Die Angabe hat nicht das erwartete Format. Bitte prüfen Sie die Schreibweise.',
  AUSSERHALB_GRENZEN: 'Die Angabe liegt außerhalb des zulässigen Bereichs.',
  UNBEKANNTE_ANGABE: 'Die Anfrage enthält eine Angabe, die hier nicht vorgesehen ist.',
  WERT_UNZULAESSIG: 'Der gewählte Wert ist hier nicht zulässig.',
  ANFRAGE_FORMAT:
    'Die Anfrage konnte nicht verarbeitet werden. Bitte laden Sie die Seite neu und versuchen Sie es erneut.',
  DATEI_LEER: 'Die Datei ist leer. Bitte wählen Sie eine Datei mit Inhalt.',
  NICHT_SPEICHERBAR: 'Die Angabe enthält Zeichen, die nicht gespeichert werden können.',
  // ---- Domainlogik
  BETRAG_UNGUELTIG: 'Der Betrag ist ungültig.',
  WAEHRUNG_UNPASSEND: 'Die Währungen der Beträge passen nicht zusammen.',
  DATUM_UNGUELTIG: 'Das Datum ist ungültig.',
  ZUSTAND_UNPASSEND: 'Dieser Schritt ist im aktuellen Stand nicht möglich.',
  QUELLBEZUG_UNGUELTIG: 'Die Verknüpfung mit den Bank- oder Zahlungsdaten ist nicht stimmig.',
  BUCHUNG_NICHT_AUSGEGLICHEN: 'Soll und Haben der Buchung sind nicht ausgeglichen.',
  BELEGZUORDNUNG_UNGUELTIG: 'Die Zuordnung des Belegs zur Buchung ist nicht stimmig.',
  STEUERANGABE_UNGUELTIG: 'Die steuerlichen Angaben sind nicht stimmig.',
  ZEITRAUM_UNGUELTIG: 'Der Zeitraum passt nicht zu den Einstellungen.',
  ANLAGE_UNGUELTIG: 'Die Angaben zum Anlagegut sind nicht stimmig.',
  BUCHUNG_UNGUELTIG:
    'Die Buchung erfüllt die fachlichen Voraussetzungen nicht. Bitte prüfen Sie Konten und Zuordnung.',
  // ---- taxone
  TAXONE_EINGABE: 'Diese Angabe kann so nicht übernommen werden. Bitte prüfen Sie Ihre Eingabe.',
  // ---- Allgemein
  BEZEICHNUNG_ZU_KURZ:
    'Die Bezeichnung ist zu kurz. Bitte geben Sie eine aussagekräftige Bezeichnung ein.',
  BEGRUENDUNG_ZU_KURZ:
    'Die Begründung ist zu kurz. Bitte beschreiben Sie den Anlass ausführlicher.',
  BEGINN_NACH_ENDE: 'Der Beginn liegt nach dem Ende. Bitte prüfen Sie beide Daten.',
  EINTRAG_DOPPELT: 'Derselbe Eintrag ist mehrfach ausgewählt.',
  KEINE_EINTRAEGE: 'Bitte wählen Sie mindestens einen Eintrag aus.',
  // ---- Buchen
  BUCHUNGSTEXT_ZU_KURZ: 'Der Buchungstext braucht mindestens drei Zeichen.',
  BELEGNUMMER_UNGUELTIG: 'Bitte geben Sie eine Belegnummer mit höchstens 100 Zeichen an.',
  ZEILENZAHL_UNGUELTIG: 'Eine Buchung braucht mindestens zwei und höchstens 100 Zeilen.',
  KOMPONENTENZAHL_UNGUELTIG: 'Eine Buchung braucht mindestens eine und höchstens 100 Positionen.',
  ZEILE_OHNE_SOLL_ODER_HABEN: 'Jede Zeile braucht einen Betrag entweder im Soll oder im Haben.',
  BETRAGSFORMAT_UNGUELTIG:
    'Bitte geben Sie den Betrag als Zahl ohne Minuszeichen mit höchstens zwei Nachkommastellen an.',
  BETRAG_NICHT_POSITIV: 'Der Betrag muss größer als null sein.',
  BETRAG_NICHT_CENTGENAU: 'Steuerliche Beträge dürfen höchstens zwei Nachkommastellen haben.',
  KONTO_UNBEKANNT: 'Dieses Konto ist im Wirtschaftsjahr nicht eingerichtet.',
  GESELLSCHAFTER_NUR_AUF_PRIVATKONTO:
    'Ein Gesellschafter kann nur bei einem Privatkonto angegeben werden.',
  ANLAGEGUT_NUR_AUF_ANLAGEKONTO: 'Ein Anlagegut kann nur bei einem Anlagekonto angegeben werden.',
  GESELLSCHAFTER_UNBEKANNT:
    'Der Gesellschafter ist unbekannt oder war am Buchungstag nicht beteiligt.',
  ANLAGEGUT_UNBEKANNT: 'Das Anlagegut ist unbekannt.',
  PRIVATKONTO_OHNE_GESELLSCHAFTER:
    'Buchungen auf Privatkonten brauchen einen Gesellschafter. Bitte ordnen Sie ihn zu.',
  ANLAGEKONTO_OHNE_ANLAGEGUT:
    'Buchungen auf Anlagekonten brauchen ein Anlagegut. Bitte ordnen Sie es zu.',
  ANLAGEGUT_ANDERER_BETRIEB:
    'Das Anlagegut oder die Abschreibung gehört zu einem anderen Betrieb des Mandanten.',
  SAMMELPOSTEN_KONTO_ABWEICHEND:
    'Ein Sammelposten wird nur auf seinem eigenen Konto gebucht, jedes andere Anlagegut nie auf diesem Konto. Bitte prüfen Sie das Konto.',
  ANLAGEKONTO_HABEN_UNZULAESSIG:
    'Im Haben eines Anlagekontos sind nur Abschreibungen und Stornos zulässig. Einen Verkauf buchen Sie als Einnahme und erfassen den Abgang am Anlagegut.',
  ANLAGEKONTO_ABWEICHEND:
    'Das Anlagegut ist schon auf einem anderen Anlagekonto gebucht. Zugang, AfA und Abgang eines Anlageguts gehören auf dasselbe Konto. Bitte prüfen Sie das Konto.',
  ZUGANG_UEBER_ANSCHAFFUNGSKOSTEN:
    'Die gebuchten Zugänge wären höher als die Anschaffungskosten des Anlageguts.',
  STEUERSCHLUESSEL_UNBEKANNT:
    'Diesen Steuerschlüssel gibt es nicht oder er gilt in diesem Wirtschaftsjahr nicht.',
  STEUERREGEL_UNBEKANNT:
    'Diese Steuerregel gibt es nicht oder sie gilt in diesem Wirtschaftsjahr nicht.',
  BUCHUNGSZWECK_UNBEKANNT: 'Den gewählten Buchungszweck gibt es nicht.',
  STEUERSCHLUESSEL_PASST_NICHT_ZUR_REGEL: 'Steuerschlüssel und Steuerregel passen nicht zusammen.',
  STEUERSCHLUESSEL_FUER_KONTO_UNZULAESSIG:
    'Dieser Steuerschlüssel ist für das gewählte Konto nicht zulässig.',
  STEUERSCHLUESSEL_NUR_GEFUEHRT:
    'Dieser Steuerschlüssel braucht weitere Angaben. Bitte buchen Sie über die geführte Erfassung.',
  STEUERSCHLUESSEL_WIDERSPRUECHLICH:
    'Der Steuerschlüssel ist nicht stimmig eingerichtet. Bitte lassen Sie die Steuereinstellungen prüfen.',
  STEUERZEILE_ABWEICHEND: 'Der Betrag auf dem Steuerkonto passt nicht zur berechneten Steuer.',
  STEUERSATZ_UNGUELTIG: 'Der Steuersatz hat nicht das erwartete Format.',
  STEUERSATZ_AUSSERHALB_BEREICH:
    'Der Steuersatz muss größer als null und kleiner als hundert Prozent sein.',
  STEUERSATZ_PASST_NICHT_ZUR_REGEL: 'Der Steuersatz weicht vom Satz der gewählten Steuerregel ab.',
  OSS_STEUERSATZ_FEHLT: 'Für den OSS-Umsatz fehlt der Steuersatz des Bestimmungslands.',
  OSS_KONTO_PASST_NICHT_ZUR_REGEL:
    'Das OSS-Konto passt nicht zur Leistungsart der Steuerregel (Lieferung oder Dienstleistung).',
  GELDTRANSIT_NUR_OHNE_STEUER:
    'Auf einem Geldtransitkonto ist nur eine Buchung ohne Steuer zulässig.',
  STEUERSATZ_FEHLT:
    'Für eine steuerliche Buchung fehlt der Steuersatz. Bitte prüfen Sie die Buchung.',
  FREMDWAEHRUNG_OHNE_UMRECHNUNG:
    'Eine steuerliche Buchung in Fremdwährung braucht eine nachweisbare Umrechnung in Euro.',
  RECHNUNGSANGABEN_FEHLEN:
    'Für steuerliche Buchungen fehlen Pflichtangaben der Rechnung. Bitte ergänzen Sie diese in den Buchungen.',
  JOURNALZEILE_MEHRFACH_ZUGEORDNET:
    'Eine Buchungszeile ist mehreren Steueranteilen zugeordnet. Bitte prüfen Sie die Aufteilung.',
  QUELLDATENSATZ_NICHT_BUCHBAR:
    'Mindestens ein Bank- oder Zahlungsumsatz kann hier nicht gebucht werden.',
  ABSCHREIBUNGSZEILE_NICHT_BUCHBAR:
    'Mindestens eine Abschreibung ist schon gebucht oder gehört nicht zu diesem Mandanten.',
  ABSCHREIBUNG_BETRAG_ABWEICHEND:
    'Der Betrag auf dem Anlagekonto weicht von der Summe der gewählten Abschreibungen ab.',
  ZAHLUNGSDATUM_NICHT_EINDEUTIG:
    'Die Umsätze haben verschiedene Zahlungsdaten. Bitte geben Sie das Zahlungsdatum an.',
  AFA_NUR_UNBAR: 'Eine Abschreibung wird ohne Zahlungsdatum als unbarer Vorgang erfasst.',
  ZAHLUNGSQUELLE_NICHT_UNBAR:
    'Ein Bank- oder Zahlungsumsatz kann nicht als unbarer Vorgang erfasst werden.',
  ZEHN_TAGE_REGEL_OHNE_ZAHLUNGSDATUM: 'Für die Zehn-Tage-Regel brauchen Sie ein Zahlungsdatum.',
  UNBARE_EINLAGE_MIT_ZAHLUNG:
    'Eine Einlage oder Entnahme ohne Geldfluss darf weder Zahlungsdatum noch Bankumsatz haben.',
  AFA_KEINE_EINLAGE_ODER_ENTNAHME: 'Eine Abschreibung ist keine Einlage oder Entnahme.',
  UMSATZSTEUERJAHR_FEHLT:
    'Für dieses Jahr sind die Umsatzsteuereinstellungen noch nicht eingerichtet.',
  FAELLIGKEIT_WEICHT_AB:
    'Die Fälligkeit weicht von der gesetzlichen Fälligkeit des Voranmeldungszeitraums ab.',
  KORREKTUR_OHNE_STORNO:
    'Eine Neubuchung ist erst möglich, wenn die ursprüngliche Buchung festgeschrieben und storniert ist.',
  WEITERE_NEUBUCHUNG_BESTAETIGEN:
    'Zu dieser Buchung gibt es schon eine Neubuchung. Eine weitere ist nur mit ausdrücklicher Bestätigung möglich.',
  QUELLART_OHNE_GELDKONTO:
    'Für diese Art von Umsatz ist kein Geldkonto hinterlegt. Bitte ordnen Sie zuerst ein Geldkonto zu.',
  QUELLBETRAG_NICHT_ABLEITBAR:
    'Der Betrag des Umsatzes lässt sich nicht eindeutig bestimmen. Bitte prüfen Sie den Umsatz.',
  ARBEITSPOSITION_NICHT_IM_STAPEL: 'Der Umsatz gehört nicht zu diesem Buchungsstapel.',
  BELEG_UNBEKANNT:
    'Mindestens ein Beleg gehört nicht zu dieser Buchhaltung oder hat keine Originaldatei.',
  WIRTSCHAFTSJAHR_FEHLT: 'Für dieses Datum ist kein Wirtschaftsjahr eingerichtet.',
  STAPELZEITRAUM_AUSSERHALB_WIRTSCHAFTSJAHR:
    'Der Zeitraum des Stapels muss vollständig im Wirtschaftsjahr liegen.',
  DATUM_AUSSERHALB_STAPEL: 'Das Buchungsdatum liegt außerhalb des Zeitraums des Stapels.',
  DATUM_AUSSERHALB_STAPELJAHR: 'Das Buchungsdatum liegt nicht im Wirtschaftsjahr des Stapels.',
  ZIELSTAPEL_ANDERER_BETRIEB: 'Der gewählte Stapel gehört zu einem anderen Betrieb.',
  STAPEL_NICHT_AUTOMATISCH:
    'Nur Stapel mit Zeitraum und automatischer Befüllung lassen sich befüllen.',
  STAPEL_LEER: 'Ein leerer Stapel kann nicht zurückgegeben werden.',
  ARBEITSPOSITIONEN_OFFEN: 'Bitte buchen Sie zuerst alle Umsätze des Stapels.',
  STAPEL_ZU_GROSS:
    'Der Stapel hat zu viele Buchungszeilen. Bitte teilen Sie ihn auf mehrere Stapel auf.',
  KONFLIKTSCHLUESSEL_UNGUELTIG:
    'Die Auswahl der zu berichtigenden Meldungen ist ungültig. Bitte laden Sie die Ansicht neu.',
  STORNO_VOR_ORIGINAL: 'Das Storno kann nicht vor dem Datum der ursprünglichen Buchung liegen.',
  // ---- Einrichtung
  WIRTSCHAFTSJAHRESENDE_AUSSERHALB:
    'Das Ende muss innerhalb des regulären Wirtschaftsjahres liegen.',
  WIRTSCHAFTSJAHRESBEGINN_UNPASSEND:
    'Das Wirtschaftsjahr muss am Ersten des Beginnmonats des Betriebs anfangen.',
  SONDERVORAUSZAHLUNG_NUR_DAUERFRIST:
    'Eine Vorjahressumme für die Sondervorauszahlung gibt es nur bei monatlicher Abgabe mit Dauerfristverlängerung.',
  DAUERFRIST_OHNE_VORANMELDUNG:
    'Eine Dauerfristverlängerung setzt monatliche oder vierteljährliche Voranmeldungen voraus.',
  KONTENRAHMEN_UNBEKANNT: 'Den gewählten Kontenrahmen gibt es nicht.',
  // ---- Anlagegüter
  DATUM_IN_ZUKUNFT: 'Das Datum liegt in der Zukunft.',
  INBETRIEBNAHME_VOR_ANSCHAFFUNG: 'Die Inbetriebnahme liegt vor der Anschaffung.',
  NUTZUNGSANTEIL_UNZULAESSIG:
    'Der betriebliche Nutzungsanteil muss zwischen 10 und 100 Prozent liegen.',
  ABSCHREIBUNGSMETHODE_UNZULAESSIG:
    'Das Anlagegut erfüllt die Voraussetzungen der gewählten Abschreibungsmethode nicht.',
  ABSCHREIBUNGSMETHODE_NUR_KALENDERJAHR:
    'Degressive Abschreibung und Sammelposten werden nur berechnet, wenn das Wirtschaftsjahr dem Kalenderjahr entspricht.',
  SAMMELPOSTEN_WAHL_ABWEICHEND:
    'Die Wahl zum Sammelposten weicht von den übrigen Anlagegütern des Anschaffungsjahres ab. Sie gilt für das ganze Jahr.',
  ANSCHAFFUNGSKOSTEN_UNTER_ZUGANG:
    'Die Anschaffungskosten sind niedriger als die schon gebuchten Zugänge.',
  VORJAHRES_AFA_STICHTAG_UNZULAESSIG:
    'Der Stichtag der Abschreibung früherer Jahre muss das Ende eines gesperrten oder hier nicht geführten Wirtschaftsjahres seit der Anschaffung sein.',
  VORJAHRES_AFA_UEBER_KOSTEN:
    'Die Abschreibung früherer Jahre ist höher als die Anschaffungskosten.',
  ABGANG_VOR_STICHTAG: 'Der Abgang muss nach dem Stichtag der Abschreibung früherer Jahre liegen.',
  ABGANG_VOR_ZUGANG: 'Der Abgang liegt vor der Anschaffung.',
  // ---- Abgaben
  ZEITRAUM_PASST_NICHT_ZUR_ERKLAERUNGSART: 'Der Zeitraum passt nicht zur gewählten Erklärung.',
  BETRIEB_ERFORDERLICH: 'Bitte wählen Sie einen Betrieb aus.',
  BETRIEB_UNZULAESSIG:
    'Umsatzsteuerliche Meldungen umfassen alle Betriebe. Bitte wählen Sie keinen Betrieb aus.',
  ENTWURF_KENNZAHLEN_UNGUELTIG: 'Der Entwurf ist nicht mehr lesbar. Bitte erstellen Sie ihn neu.',
  ABGABEART_NICHT_UEBER_ELSTER: 'Diese Erklärung kann hier nicht an ELSTER übermittelt werden.',
  ABGABEART_NICHT_PRUEFBAR:
    'Diese Erklärung lässt sich in dieser Ansicht nicht als geprüft markieren.',
  ENTWURF_HAT_SPERRENDE_ABWEICHUNGEN:
    'Der Entwurf hat sperrende Abweichungen. Bitte klären Sie diese zuerst.',
  ERGEBNIS_PASST_NICHT_ZUM_MODUS: 'Das Ergebnis passt nicht zur Art der Übermittlung.',
  // ---- Auswertungen
  PRUEFUNGSBESTAND_NUR_FUER_DOSSIER:
    'Ein Prüfungsbestand kann nur für das Prüfdossier gewählt werden.',
  DATEV_NUMMERN_FEHLEN: 'Für den DATEV-Export fehlen Berater- oder Mandantennummer beim Betrieb.',
  // ---- Bank
  GELDKONTO_UNBEKANNT: 'Das gewählte Konto ist kein Geldkonto des Kontenrahmens.',
  IBAN_UNGUELTIG: 'Prüfziffer oder Länge der IBAN stimmt nicht. Bitte vergleichen Sie die Eingabe.',
  // ---- Prüferzugang
  PRUEFUNGSUMFANG_UNGUELTIG:
    'Bitte wählen Sie mindestens einen gültigen Steuerbereich für die Prüfung aus.',
  WIRTSCHAFTSJAHRE_FEHLEN: 'Bitte wählen Sie mindestens ein Wirtschaftsjahr aus.',
  FREIGABE_ENDET_IN_VERGANGENHEIT: 'Die Freigabe darf nicht in der Vergangenheit enden.',
  // ---- Shop
  BASIS_URL_UNGUELTIG:
    'Die Adresse des Shops ist ungültig. Bitte geben Sie eine sichere Adresse mit https an.',
  FEED_SCHLUESSEL_UNGUELTIG:
    'Mindestens ein Schlüssel der Shop-Anbindung ist ungültig oder abgelaufen.',
  FEED_SCHLUESSEL_NICHT_VERSCHIEDEN: 'Abruf- und Signierschlüssel müssen verschieden sein.',
  // ---- System
  SHA256_ABWEICHUNG: 'Die Prüfsumme passt nicht zur Datei. Bitte übertragen Sie die Datei erneut.',
  ABLAGEKLASSE_ABWEICHUNG:
    'Die Datei wurde unter einer anderen Dokumentart abgelegt als vorgesehen.',
  ABLAGEKLASSE_PASST_NICHT_ZUR_QUELLE: 'Die Dokumentart passt nicht zur Herkunft der Datei.',
  ABHOLUNG_ART_UNPASSEND: 'Die Bestätigung passt nicht zur Art der Ablage (Datei oder Nachricht).',
  NUR_DATEIEN_ABWEISBAR: 'Nur Dateien lassen sich abweisen, Nachrichten nicht.',
  AKTION_NUR_FUER_SYSTEM:
    'Dieser Schritt läuft nur automatisch und lässt sich nicht von Hand auslösen.',
  // ---- System: Zeitstempel der Tagessiegel (E13)
  ZEITSTEMPEL_UNGUELTIG:
    'Die Antwort des Zeitstempeldienstes ist kein gültiger, signierter Zeitstempel.',
  ZEITSTEMPEL_FREMDER_WERT: 'Der Zeitstempel gehört nicht zu diesem Tagessiegel.',
  ZEITSTEMPEL_ZEIT_UNPLAUSIBEL:
    'Die Zeit des Zeitstempels liegt vor der Versiegelung oder in der Zukunft.',
} as const satisfies Readonly<Record<UngueltigGrund, string>>;
