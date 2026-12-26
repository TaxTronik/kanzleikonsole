// =============================================================================
// Feste Texte je Ursache eines 409 STATUS_UNPASSEND (STATUS_URSACHEN im Vertrag)
// Fachkatalog: FIBU-DIENST-001
//
// Vollständig über alle Ursachen (`satisfies`): Eine neue Ursache im Vertrag bricht
// die Typprüfung, bis sie hier einen Text hat. Ohne oder mit unbekannter Ursache
// (älterer Dienst) gilt der allgemeine Text des Konflikts (./zustand.ts). Der Text
// des Dienstes erreicht die Oberfläche nie.
// =============================================================================

import type { StatusUrsache } from '@taxtronik/fibu-contract';

export const TEXT_JE_URSACHE = {
  STAPEL_FESTGESCHRIEBEN:
    'Der Stapel ist inzwischen festgeschrieben und lässt sich nicht mehr ändern. Bitte laden Sie die Seite neu.',
  STAPEL_KEIN_ENTWURF:
    'Der Stapel ist in Prüfung und kein Entwurf mehr. Geben Sie ihn zuerst zurück.',
  STAPEL_NICHT_IN_PRUEFUNG:
    'Der Stapel ist nicht in Prüfung und lässt sich deshalb nicht zurückgeben. Bitte laden Sie die Seite neu.',
  STAPEL_ENTHAELT_BUCHUNGEN:
    'Der Stapel enthält Buchungen. Löschen Sie zuerst die Buchungen, danach den Stapel.',
  STAPEL_ANDERES_WIRTSCHAFTSJAHR:
    'Der Stapel gehört zu einem anderen Wirtschaftsjahr als die Buchung. Bitte wählen Sie einen Stapel des passenden Jahres.',
  BUCHUNG_NICHT_FESTGESCHRIEBEN:
    'Stornieren lassen sich nur festgeschriebene Buchungen. Einen Entwurf ändern oder löschen Sie direkt.',
  BUCHUNG_IST_STORNO: 'Diese Buchung ist selbst ein Storno und lässt sich nicht erneut stornieren.',
  STORNO_NICHT_FESTGESCHRIEBEN:
    'Das Storno zu dieser Neubuchung ist noch nicht festgeschrieben. Schreiben Sie zuerst das Storno fest.',
  STORNO_HAT_NEUBUCHUNG:
    'Zu diesem Storno gibt es schon eine Neubuchung. Löschen Sie zuerst die Neubuchung, danach das Storno.',
  STEUERSCHLUESSEL_NEU_BELEGT:
    'Der Steuerschlüssel ist seit dem Erfassen neu belegt. Bitte prüfen Sie die Buchung und speichern Sie sie erneut.',
  POSITION_GEBUCHT: 'Die Transaktion ist schon gebucht. Bitte laden Sie die Seite neu.',
  POSITION_ANDERE_BUCHUNG:
    'Die Transaktion gehört zu einer anderen Buchung. Bitte laden Sie die Seite neu.',
  QUELLE_SCHON_GEBUCHT:
    'Der Umsatz steht schon in einer anderen Buchung. Bitte prüfen Sie, ob er dort richtig gebucht ist.',
  QUELLE_IST_ARBEITSPOSITION:
    'Der Umsatz steht als offene Transaktion in einem Stapel. Bitte buchen Sie ihn dort.',
  GELDTRANSIT_POSITION:
    'Die Transaktion gehört zu einem bestätigten Geldtransit und bleibt in ihrem Stapel.',
  GELDTRANSIT_SYSTEMBUCHUNG:
    'Diese Buchung gehört zu einem Geldtransit und wurde automatisch angelegt. Sie lässt sich nicht einzeln ändern oder löschen und entfällt nur mit ihrem Stapel.',
  GELDTRANSIT_FESTGESCHRIEBEN: 'Die Gegenbuchung des Geldtransits ist schon festgeschrieben.',
  MANDANT_ANONYMISIERT: 'Der Mandant ist anonymisiert. Seine Buchführung lässt sich nicht ändern.',
  BETRIEB_INAKTIV: 'Der Betrieb ist nicht aktiv. Bitte wählen Sie einen aktiven Betrieb.',
  BEGINNMONAT_ABWEICHEND:
    'Das Wirtschaftsjahr beginnt nicht in dem Monat, der beim Betrieb hinterlegt ist. Bitte prüfen Sie Beginnmonat und Wirtschaftsjahr in den Einstellungen.',
  JAHR_SCHON_GESPERRT: 'Das Wirtschaftsjahr ist schon gesperrt. Bitte laden Sie die Seite neu.',
  STEUERSCHLUESSEL_ANDERE_REGEL:
    'Der Steuerschlüssel ist noch mit einer anderen Regel belegt. Bitte beenden Sie zuerst diese Belegung.',
  ABGANG_ERFASST:
    'Für dieses Anlagegut ist schon ein Abgang erfasst. War er ein Irrtum, widerrufen Sie ihn zuerst.',
  ABGANG_FEHLT: 'Für dieses Anlagegut ist kein Abgang erfasst. Bitte laden Sie die Seite neu.',
  ANLAGE_STILLGELEGT:
    'Das Anlagegut ist aus dem Bestand genommen und lässt sich nicht mehr ändern oder buchen.',
  ANLAGE_GEBUCHT:
    'Buchungen nennen das Anlagegut. Löschen Sie zuerst Entwürfe und stornieren Sie festgeschriebene Buchungen.',
  ANLAGE_PRUEFPFLICHTIG:
    'Beim Anlagegut fehlt noch die Angabe, ob es beweglich und selbständig nutzbar ist. Bitte ergänzen Sie sie zuerst.',
  AFA_GEBUCHT:
    'Dadurch änderte sich AfA, die schon gebucht ist. Stornieren Sie zuerst die AfA-Buchung oder löschen Sie ihren Entwurf.',
  SAMMELPOSTEN_AFA_GEBUCHT:
    'Die AfA des Sammelpostens ist schon ganz gebucht und lässt sich nicht neu verteilen. Stornieren Sie zuerst eine AfA-Buchung des Sammelpostens oder löschen Sie ihren Entwurf.',
  BELEG_ALS_AUFWAND_GEBUCHT:
    'Der Ursprungsbeleg ist schon als Aufwand gebucht; mit AfA wäre er doppelt abgezogen. Stornieren Sie zuerst diese Buchung.',
  GESELLSCHAFTER_GEBUCHT:
    'Eine Buchung nennt die Person. Kürzel, Name und Beginn stehen deshalb fest; eintragen lässt sich nur noch der Austritt.',
  BUCHUNG_NACH_AUSTRITT:
    'Eine Buchung nach diesem Tag nennt die Person. Wählen Sie den Tag der letzten Buchung oder einen späteren.',
  AUSTRITT_EINGETRAGEN:
    'Der Austritt der Person ist schon eingetragen. Bitte laden Sie die Seite neu.',
  GESTATTUNG_UEBERSCHNEIDET:
    'Der Zeitraum überschneidet sich mit einer schon erfassten Gestattung der Ist-Versteuerung.',
  GESTATTUNG_BEENDET: 'Das Ende der Gestattung ist schon eingetragen.',
  GESTATTUNG_UMSATZ_FESTGESCHRIEBEN:
    'In diesem Zeitraum sind Umsätze festgeschrieben, die dadurch zu einem anderen Tag zu versteuern wären. Stornieren Sie diese Buchungen zuerst und buchen Sie sie danach neu, oder wählen Sie einen anderen Tag.',
  ENTWURF_ABGESCHLOSSEN:
    'Diese Fassung ist schon geprüft, abgegeben oder abgelöst. Bitte laden Sie die Seite neu.',
  ENTWURF_UEBERHOLT:
    'Diese Fassung ist durch eine neuere Fassung oder spätere Buchungen überholt. Bitte berechnen Sie sie neu.',
  PRUEFBESTAND_OFFEN:
    'Der Prüfungsbestand ist noch nicht abgeschlossen. Bitte warten Sie den Abschluss ab oder wählen Sie einen anderen Bestand.',
  PRUEFBESTAND_ENTFERNT:
    'Der Inhalt des Prüfungsbestands wurde nach der Aufbewahrungsfrist aus der Finanzbuchführung entfernt. Bitte wählen Sie einen anderen Bestand.',
  FREIGABE_WIDERRUFEN: 'Die Prüferfreigabe ist schon widerrufen. Bitte laden Sie die Seite neu.',
  SHOP_NICHT_GESPERRT: 'Die Shop-Anbindung ist nicht gesperrt. Bitte laden Sie die Seite neu.',
  SHOP_DEAKTIVIERT: 'Die Shop-Anbindung ist deaktiviert.',
} as const satisfies Readonly<Record<StatusUrsache, string>>;
