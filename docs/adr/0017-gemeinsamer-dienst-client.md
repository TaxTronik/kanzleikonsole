# ADR 0017 — Ein Dienst-Client für Tax-CMS und fibu, Vertragsstand in `health`

**Status**: Vorschlag, noch zu bestätigen
**Datum**: 2026-12-28

**Kontext**: ADR 0016 bindet fibu „nach dem Tax-CMS-Muster“ an. Umgesetzt war das Muster als
Kopie: zwei Clients, zwei Schutzschalter und je zwei Fassungen von Seite, Aktion und Route.
Beide Fassungen liefen auseinander. Nur fibu begrenzte alle Versuche eines Aufrufs mit einer
gemeinsamen Frist, nur das Tax-CMS lud eine Seite neu, wenn eine mehrstufige Aktion nach dem
ersten Schreibzugriff scheiterte. Eine Korrektur auf einer Seite erreichte die andere nicht.

Dienst und Konsole lesen den Vertrag streng: Schon ein zusätzliches Feld macht eine Antwort
unlesbar. Welche der beiden Seiten zu alt ist, war nirgends zu sehen. Die Verbindungsprüfung
blieb grün, einzelne Seiten meldeten „derzeit nicht erreichbar“.

## Entscheidung

1. **Ein Client.** `@taxtronik/http-utils/dienst-client` enthält Transport, Zieladresse,
   Bestätigung, Frist, Wiederholung, Schutzschalter und Fehlerklassen. Ein Profil je Dienst
   nennt den Rest. Issuer, Audience, Header und Akteursarten sind Pflicht ohne Vorgabewert.
2. **Ein Satz Web-Rahmen.** `apps/web/src/server/dienstanbindung` enthält Ablauf von Seite,
   Aktion und Route. `server/tcms` und `server/fibu` behalten ihre Einstiege mit dem Gate, das
   die Guards im Quelltext prüfen.
3. **Akteur und Texte bleiben getrennt.** `akteur.ts` und `zustand.ts` bilden verschiedene
   fachliche Regeln ab (TCMS-AKTEUR-001, FIBU-AKTEUR-001). Zusammengelegt wären sie eine
   Fallunterscheidung je Dienst.
4. **Der Vertragsstand ist ein Inhaltshash**, kein Commit und keine Versionsnummer. Er ändert
   sich genau dann, wenn sich der Vertrag ändert, braucht keine Pflege und ist auf beiden
   Seiten unabhängig berechenbar. Der Commit wechselte dagegen mit jeder Änderung am Dienst.
5. **Welche Seite älter ist**, sagt eine Liste der früheren Stände, die der Sync aus der
   Historie der Quelle liest. Ein unbekannter Stand gilt als neuer.
6. **Eine Abweichung ist ein Hinweis**, solange beide Seiten sich lesen können. Das strikte
   Lesen bleibt und entscheidet weiter allein, ob eine Antwort verwendet wird.

## Verworfen

- **Client in einem eigenen Paket.** `http-utils` enthält Wiederholung und Schutzschalter
  schon; ein weiteres Paket brächte nur eine weitere Abhängigkeit.
- **Vertragsstand als Commit in `health`.** Meldete nach jeder Änderung am Dienst eine
  Abweichung, auch bei gleichem Vertrag.
- **Nachsichtiges Lesen bei abweichendem Stand.** Ein unbekanntes Feld kann eine geänderte
  Bedeutung anzeigen; bei Steuer- und Buchungsdaten ist eine Störung besser als ein falscher
  Wert.

## Folgen

- Eine Korrektur am Client oder an den Rahmen gilt für beide Dienste.
- Tax-CMS und fibu brauchen das Feld `vertragsstand` in `health`. Einen Dienst ohne das Feld
  liest die Konsole nicht mehr als gesund und nennt ihn als den älteren.
- Ein Vertrag wird nur noch aus einem Checkout mit voller Historie übernommen.
- Ein dritter Dienst braucht ein Profil, eine Akteursabbildung und feste Texte.

**Offen für die Bestätigung:** ob eine lesbare Abweichung wie hier nur ein Hinweis ist oder
`/api/health/detail` als gestört melden soll.
