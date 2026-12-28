# Tax-CMS

Das Tax-CMS unterstützt die Kanzlei dabei, das Tax-Compliance-Programm eines
Mandanten aufzubauen, zu dokumentieren und nachzuhalten: Grundelemente,
Risiken, Kontrollen, Durchführungen, Feststellungen und Ereignisse. Es ist ein
**Werkzeug**. Statusangaben sind Arbeitsstände der Kanzlei; das Tax-CMS trifft
**keine Aussage über Angemessenheit oder Wirksamkeit** eines
Tax-Compliance-Management-Systems und ersetzt keine unabhängige Prüfung.

> Das Modul „Tax-CMS“ ist ein eigenes Modul und nicht dasselbe wie
> „Subsumtion / TCMS“ (Sachverhaltsanalyse, siehe
> [Subsumtion, TCMS und Quantenlos](subsumtion-tcms-quantenlos.md)).

Dieses Kapitel beschreibt alle Bereiche: Portfolio und Arbeitskorb über alle
Mandanten, je Mandant das Cockpit, Kontakte & Rollen, Programm und
Dokumentation (Einrichtung, Geschäftsprofil, CMS-Beschreibung,
Kommunikation), Risiken, Kontrollen, Kalender, Prüfungsvorbereitung und
Länder, Durchführungen mit Nachweisen und Feststellungen, Ereignisse, das
Mandanten-Portal (Aufgaben, Ereignismeldungen, Freigaben) sowie das
Audit-Protokoll und den Katalog für Admins und Partner. Mitteilungen des
Tax-CMS stellt TaxTronik per E-Mail bzw. Hinweis zu (Abschnitt 11).

## 1. Voraussetzungen

- **Anbindung durch den Betrieb.** Das Tax-CMS läuft als eigener Dienst neben
  TaxTronik ([TCMS-Betrieb](../operations/tcms-betrieb.md)). Ohne Anbindung
  erscheint kein Menüpunkt; eine direkt aufgerufene Seite zeigt „Tax-CMS nicht
  eingerichtet“.
- **Modul einschalten.** Admins und Partner schalten unter _Einstellungen →
  Module_ das Modul „Tax-CMS“ ein (Standard: aus). Ist es aus, sind die
  Seiten nicht erreichbar.

## 2. Wer darf was?

- **Sehen:** Wer einen Mandanten in TaxTronik öffnen darf, sieht auch dessen
  Tax-CMS – mit denselben Regeln für eingeschränkte und vertrauliche Mandate.
  Ohne Zugriff auf den Mandanten gibt TaxTronik nichts an das Tax-CMS weiter.
- **Bearbeiten und würdigen:** Ob jemand bearbeiten, gegenzeichnen oder eine
  §-153-Würdigung festhalten darf, entscheidet das Tax-CMS. Grundlage sind die
  Angaben aus TaxTronik: Rolle Admin/Partner, Berufsträgereigenschaft und die
  Zuordnung als Berufsträgerin oder Hauptbearbeitung des Mandanten. Fehlt ein
  Recht, erscheint eine feste Meldung, etwa „Dieser Schritt (§-153-Würdigung,
  vertraulich markieren) ist den zuständigen Berufsträgerinnen und
  Berufsträgern des Mandanten vorbehalten.“ Bei einer vertraulichen
  Feststellung, an der Sie nicht beteiligt sind, lautet sie „Diese Feststellung
  ist vertraulich; nur Beteiligte können sie bearbeiten.“
- **Rollen geändert?** Wurden Ihre Rollen geändert, während Sie angemeldet
  sind, erscheint „Bitte melden Sie sich erneut an, damit Ihre aktuellen
  Rechte gelten.“

## 3. Portfolio

_Mandatsarbeit → Tax-CMS_ zeigt alle Mandanten, die Sie sehen dürfen, mit
Phase, Teilbereich, offenen §-153-Würdigungen, Risikolage, Zeitraum und
fälligen Aufgaben. Die Kennzahlen oben fassen die Liste zusammen.

Filter: Suche nach Mandant, Phase (einschließlich „ohne Tax-CMS“), „nur meine
Mandate“ (zugeordnet als Berufsträgerin oder Hauptbearbeitung), „nur mit
Überfälligem“ und „nur mit Handlungsbedarf“. Ein Klick auf den Mandanten
öffnet sein Cockpit. Über der Liste führen Links zu **Mein Arbeitskorb**
(Abschnitt 8) und – für Admins und Partner – zum **Katalog** (Abschnitt 6).
Admins und Partner finden das **Tax-CMS-Audit** unter _Administration_
(Abschnitt 10).

## 4. Cockpit des Mandanten

In der Mandantenakte führt der Reiter **Tax-CMS** zum Cockpit. Die
Unternavigation darunter enthält alle Bereiche des Tax-CMS.

- **Mandant noch nicht angelegt:** Das Cockpit bietet „Mandant im Tax-CMS
  anlegen“ an. Übernommen werden nur Name, Rechtsform und DATEV-Nummer aus
  TaxTronik; das Tax-CMS hält keine weiteren Stammdaten. Weicht der Name im
  Tax-CMS später von der Mandantenakte ab, bietet das Cockpit „Stammdaten
  übernehmen“ an. Ob Sie anlegen oder übernehmen dürfen, entscheidet das
  Tax-CMS; ohne dieses Recht (und in einem früheren Stand) steht dort statt
  der Schaltfläche der Grund.
- **Cockpit:** Phase und Teilbereich, offene §-153-Würdigungen, Stand der
  Grundelemente, Risikolage (Heatmap), laufender Wirksamkeitszeitraum, in
  14 Tagen fällige oder überfällige Durchführungen, offene Feststellungen,
  neue Ereignisse und Länder.
- **Wirksamkeitszeitraum fortsetzen:** Mit dem Ende des Zeitraums endet die
  Planung der Kontrollen. „Zeitraum fortsetzen …“ im Cockpit legt ein neues
  Ende fest (höchstens drei Jahre je Fortsetzung); das Tax-CMS plant die
  aktiven Kontrollen weiter.
- **Stichtag:** Über das Datumsfeld im Kopf lässt sich ein früherer Stand
  ansehen. Die Anzeige übernimmt die Angaben des Tax-CMS zu diesem Tag.
- **Vertrauliche Feststellungen:** Wer an einer vertraulichen Feststellung
  nicht beteiligt ist, sieht nur „<Nummer> · Vertrauliche Feststellung“.
- **Namen:** Personen erscheinen mit ihrem Namen aus TaxTronik. Personen, die
  TaxTronik nicht (mehr) zuordnen kann, erscheinen als „Unbekannte Person“.

## 5. Kontakte & Rollen

Unter _Tax-CMS → Kontakte & Rollen_ ordnen Sie Kontakten des Mandanten Rollen
im Tax-CMS zu: **Gesetzliche Vertretung**, **Tax-Compliance-Beauftragte** und
**Mitarbeitende**, optional mit Funktion. Die Rollen steuern, was ein Kontakt
im Mandanten-Portal sieht und tun darf.

- Zur Auswahl stehen nur Kontakte dieses Mandanten; Rollen erhalten nur
  aktive Kontakte. Rollen entfernen geht auch bei inaktiven Kontakten.
- Auch Kontakte **ohne Portalzugang** können Rollen erhalten. Sie tragen den
  Hinweis „ohne Portalzugang – kann nicht freigeben“: Freigaben,
  Risikoakzeptanzen und Kenntnisnahmen bestätigt ein Kontakt im
  Mandanten-Portal mit einem Code per E-Mail, deshalb lassen sie sich nur an
  Kontakte mit aktivem Portalzugang richten. Aktiv ist der Portalzugang, wenn
  der Kontakt aktiv ist, der Mandant für das Portal freigeschaltet und das
  Mandat nicht beendet ist, die E-Mail-Adresse eine gültige Form hat und der
  Kontakt sich mindestens einmal im Portal angemeldet hat (damit ist die
  Adresse bestätigt). In jeder Empfängerauswahl erscheinen Kontakte ohne
  Portalzugang mit diesem Hinweis und sind nicht wählbar; TaxTronik prüft
  das vor dem Senden erneut und meldet sonst „Der gewählte Kontakt hat keinen
  aktiven Portalzugang und kann nicht freigeben.“
- Die Kontaktdaten selbst pflegen Sie wie gewohnt in der Mandantenakte.
- Ob Sie Rollen pflegen dürfen, entscheidet das Tax-CMS. Ohne dieses Recht
  sehen Sie die Rollen und Formulare gesperrt, mit dem Grund über der
  Tabelle.

## 6. Programm & Dokumentation

Diese Bereiche bauen das Programm eines Mandanten auf und halten seine
Dokumentation fest. Was angelegt, geändert oder freigegeben werden darf und
ob eine Angabe vollständig ist, entscheidet das Tax-CMS; TaxTronik zeigt das
Ergebnis an und gibt Personen nur aus der eigenen Datenbank weiter.

### Einrichtung

_Tax-CMS → Einrichtung_ führt in fünf Schritten zu Version 1 des Programms:
**Teilbereich** (Paketvorlage, Abgrenzung, Angemessenheits-Stichtag,
Wirksamkeitszeitraum, Erklärungsturnus), **Geschäftsprofil** (Fragen
P1–P12), **Compliance-Ziele** (Wesentlichkeit, Risikoappetit, optional
Freigabe bei einer gesetzlichen Vertretung), **Risikovorschlag** (übernehmen
oder begründet ablehnen; Kernrisiken bleiben immer aktiv) und
**Kontrollvorschlag** (Partei, durchführende Person, Vertretung,
Gegenzeichnung; Frequenzen aus der Häufigkeitsmatrix).

- Der Entwurf lässt sich jederzeit speichern. „Weiter“ speichert und lässt
  den Schritt vom Tax-CMS prüfen; offene Punkte erscheinen über dem Schritt.
- Vorschläge, Frequenzen und die Prüflast je Monat berechnet das Tax-CMS;
  die Vorschau im Profilschritt dient nur der Orientierung.
- Zur Auswahl stehen in der Kanzlei nur Personen mit Zugriff auf den
  Mandanten, auf Mandantenseite nur Kontakte dieses Mandanten mit Rolle im
  Tax-CMS (Abschnitt 5). Berufsträgerin bzw. Berufsträger und
  Hauptbearbeitung übernimmt TaxTronik aus der Mandantenakte.
- Fehlen sie in der Mandantenakte, schlägt das Tax-CMS keine Personen vor:
  Die durchführende Person zeigt „Bitte wählen …“ (kein leerer Eintrag als
  Person), die Vertretung „keine Vertretung“ und die Gegenzeichnung „keine
  Gegenzeichnung“ bzw. bei Schlüsselkontrollen „Bitte wählen … (Pflicht bei
  Schlüsselkontrolle)“. Ohne gewählten Empfänger der Zielfreigabe nennt die
  Zusammenfassung „der noch zu wählenden gesetzlichen Vertretung“.
- Empfänger der Zielfreigabe kann nur eine gesetzliche Vertretung mit
  aktivem Portalzugang sein (Abschnitt 5). Hat keine einen, lässt sich die
  Freigabe in der Einrichtung nicht anfordern; sie kann später angefordert
  werden.
- „Tax-CMS Version 1 anlegen“ fragt vorher nach. Mit Version 1 geht die
  Anforderung der Zielfreigabe hinaus; TaxTronik prüft deshalb unmittelbar
  vorher erneut, ob der gespeicherte Empfänger noch aktiven Portalzugang hat,
  und nennt sonst den Grund („Schritt 3 (Freigabe der Ziele): …“). Danach ist
  der Assistent geschlossen; Änderungen erfolgen in Profil, Risiken und
  Kontrollen.

### Geschäftsprofil

_Tax-CMS → Profil_ zeigt den zum Stichtag gültigen Profilstand mit den
Änderungen zum Vorgänger, Teilbereich und Ziele, die Historie aller Stände
und den **Risikovorschlag aus dem Profil**: neu vorgeschlagene, begründet
abgelehnte, deaktivierte und nicht mehr vorgeschlagene Risiken.

- **Profil ändern** legt einen neuen Stand mit Gültigkeitsdatum an; frühere
  Stände bleiben unverändert. Optional entstehen die zugehörigen Ereignisse im
  Ereigniseingang. Ältere Stände können Bezeichnungen mit Zeilenumbrüchen oder
  unsichtbaren Zeichen enthalten (z. B. aus kopierten Texten); angezeigt
  werden sie, gespeichert wird ein neuer Stand aber nur ohne solche Zeichen.
  Die Meldung nennt dann Frage und Feld (z. B. „P1 Verkaufskanäle ·
  Shopsystem: Unzulässige Zeichen“) – den Text dort neu eintippen. Dasselbe
  gilt im Einrichtungsassistenten (Schritt 2).
- **Ablehnen** entscheidet über einen offenen Vorschlag mit Begründung
  (mindestens 30 Zeichen); Kernrisiken lassen sich nicht ablehnen. Solange
  Vorschläge offen sind, steht das Programm in Phase 2. Vorschläge aus einem
  im Voraus erfassten Profilstand erscheinen eigens mit dessen Beginn; auch
  abgelehnte bleiben dort mit Begründung stehen (**Doch aufnehmen**).
- **Risiko aufnehmen** legt ein vorgeschlagenes Risiko mit Brutto-Startwerten
  und den fehlenden Katalogkontrollen an. Verantwortlich werden
  Berufsträgerin bzw. Berufsträger und Hauptbearbeitung aus der
  Mandantenakte; sind sie nicht zugeordnet oder dieselbe Person, erscheint ein
  Hinweis statt des Knopfs.

### CMS-Beschreibung

_Tax-CMS → Beschreibung_ gliedert die Beschreibung in Abschnitte mit Freitext
und Bausteinen (Teilbereich, Ziele, Risikoinventar, Kontrollmatrix,
Verantwortung, Länder, Feststellungen), die das Tax-CMS automatisch füllt.

- **Ablauf:** Entwurf → „Zur Kanzlei-Review einreichen“ → „Review
  abschließen“ (durch eine Person, die an dieser Fassung nicht mitgeschrieben
  hat) oder „Zurück in den Entwurf“ mit Begründung
  (mindestens 30 Zeichen) → „Freigabe beim Mandanten anfordern“.
  Beim Abschluss prüft der Dienst, ob die angezeigten Abschnitte seither
  geändert wurden. In diesem Fall die Fassung neu laden und erneut prüfen.
- **Freigabe anfordern** friert den Inhalt ein und bindet ihn mit SHA-256.
  Empfänger ist eine gesetzliche Vertretung dieses Mandanten mit aktivem
  Portalzugang (Abschnitt 5); sie gibt im Mandanten-Portal mit E-Mail-Code
  frei. Eine offene Anforderung einer
  älteren Version wird dabei zurückgezogen.
- **Eingefrorene Versionen** (beim Mandanten, freigegeben, abgelöst) zeigen
  genau den eingefrorenen Inhalt mit Hash und Prüfergebnis und lassen sich
  nicht bearbeiten; Änderungen entstehen als neue Version. Personen erscheinen
  dort mit dem Namen zum Zeitpunkt des Einfrierens, in lebenden Bausteinen mit
  dem heutigen Namen aus TaxTronik.

### Kommunikation

_Tax-CMS → Kommunikation_ listet Freigaben und Kenntnisnahmen mit Status zum
Stichtag, die Freigabestände von Zielen und Beschreibung sowie Kultur und
Meldewege. **Neu adressieren** richtet eine offene Anforderung an eine andere
Person dieses Mandanten mit aktivem Portalzugang (Freigaben nur an
gesetzliche Vertretungen); ein
bereits ausgestellter Code verfällt, die Person erhält eine Nachricht. Der
Schritt fragt vorher nach.

Je offener oder erledigter Anforderung steht der **Zustellstatus** der
jüngsten Nachricht an die aktuelle Person (Anforderung, Bestätigungscode
oder Neuadressierung): „noch nicht zugestellt“, „zugestellt (vom Mailserver
angenommen)“ (der Mailserver des E-Mail-Anbieters hat die Nachricht
angenommen – siehe Abschnitt 11), „unzustellbar“
mit Grund (Empfänger gehört nicht mehr zum Mandanten, kein bestätigter
Portalzugang, Zustellfrist abgelaufen, sonstiger Grund – etwa vom Mailserver
nicht angenommen) oder „nicht ausgeliefert“ (der Code galt nicht mehr). Hat die Person eine offene
Anforderung nicht erhalten, weist die Zeile darauf hin; adressieren Sie sie
dann neu. Dieselbe Angabe zeigen der Freigabehinweis der CMS-Beschreibung und
die Risikoakzeptanz, jeweils mit Verweis auf die Kommunikation. Im
historischen Stand entfällt der Zustellstatus.

### Katalog

Admins und Partner sehen unter _Tax-CMS → Katalog_ (Link im Portfolio und im
Einrichtungsassistenten) den Katalog des Branchenpakets: Risiken, Kontrollen,
Ereignistypen, Häufigkeitsmatrix und Profilfragen – nur lesend und als
**ungeprüfter Entwurf**, den Berufsträgerinnen und Berufsträger kalibrieren.

## 7. Risiken, Kontrollen & Prüfung

Diese Bereiche zeigen, welche Risiken ein Mandant hat, wie er sie mit
Kontrollen steuert und wie eine Prüfung vorbereitet wird. Klassen,
Frequenzen, Status, Fristen und die Zahlen des Wirksamkeitszeitraums
berechnet das Tax-CMS; TaxTronik zeigt sie an, filtert und sortiert. Ob Sie
etwas ändern dürfen und ob eine zweite Person entscheiden muss, prüft das
Tax-CMS bei jedem Schritt.

- **Nur lesen:** An einem früheren Stichtag (Datumsfeld im Kopf) und ohne
  Bearbeitungsrecht laut Tax-CMS sind die Schaltflächen gesperrt; der Grund
  steht über der Liste.
- **Vier-Augen-Prinzip:** Wer eine Übersteuerung oder Frequenzabweichung
  beantragt oder Risiken zur Freigabe eingereicht hat, sieht statt der
  Entscheidung den Hinweis „Von Ihnen beantragt – die Entscheidung trifft
  eine zweite Person.“ Lehnt das Tax-CMS eine Entscheidung ab, weil Sie selbst
  beantragt haben, erscheint „Vier-Augen-Prinzip: Diesen Schritt muss eine
  andere Person ausführen.“; fehlt das Bearbeitungsrecht, die Meldung zum
  Bearbeitungsrecht (Abschnitt 2).
- **Begründungen** brauchen mindestens 30 Zeichen und werden mit Name und
  Zeitpunkt festgehalten. Bei einem Fehler bleiben Ihre Eingaben stehen.

### Risikoinventar

_Tax-CMS → Risiken_ zeigt alle aktiven Risiken als **Liste** oder
**Heatmap** (Schadensintensität × Wahrscheinlichkeit) mit Brutto- und
Nettoklassen (Design und Betrieb), Risikoappetit, Kontrollen, Verantwortlichen
und Freigabestatus. Filter: Gruppe, Governance-Typ, Bruttoklasse, „nur über
Appetit“, „nur übersteuert“, „nur Kernrisiken“ und „nur neu bewerten“; ein
Feld der Heatmap filtert die Liste.

- **Freigabe:** Bewertete Risiken auswählen und „Zur Freigabe einreichen“;
  eingereichte Risiken gibt eine zweite Person frei oder weist sie mit
  Begründung zurück. Übersprungene Risiken nennt die Meldung mit Grund.
- **Detailbereich** (Klick auf ein Risiko): Beschreibung, Normanker,
  Bewertung mit Herleitung über die Kontrollen, Übersteuerungen, Freigabe,
  Risikoappetit, Interdependenzen, Ereignisse, Stand-Historie und Historie.
- **Neu bewerten** legt einen neuen Stand an; geänderte Werte brauchen eine
  erneute Freigabe, und das Tax-CMS plant Durchführungen der verknüpften
  Kontrollen gegebenenfalls neu. **Bewertung bestätigen** hält eine
  unveränderte Bewertung fest.
- **Nettoklasse übersteuern** gilt erst nach Freigabe durch eine zweite
  Person; der berechnete Wert bleibt sichtbar.
- **Risikoakzeptanz anfordern:** Liegt ein Risiko über dem Appetit, fordern
  Sie die Akzeptanz bei einer gesetzlichen Vertretung an (aktiver Kontakt
  dieses Mandanten mit dieser Rolle und aktivem Portalzugang, Abschnitt 5). Die Freigabe erfolgt im
  Portal mit Bestätigung per E-Mail-Code. Jede Anforderung zeigt ihren
  Zustellstatus; ist die Nachricht nicht angekommen, führt ein Verweis zur
  Neuadressierung unter _Kommunikation_.

### Kontrollmatrix

_Tax-CMS → Kontrollen_ zeigt die Kontrollen als **Liste** (Risiken,
Frequenz, Zuständige, Design, letzte und nächste Durchführung) oder als
**Matrix** Risiken × Kontrollen. Der Detailbereich enthält Beschreibung,
Frequenzherleitung, Designbeurteilung, Zuständigkeiten, Durchführungen,
Stände und Historie.

- **Frequenzabweichung** beantragen (Turnus, zusätzlich bei jeder
  Auslösung, Begründung); eine zweite Person gibt sie frei oder lehnt sie
  begründet ab. Eine freigegebene Abweichung lässt sich aufheben.
- **Turnus verstrichen:** Die nächste Durchführung wäre fällig gewesen, ist
  aber nicht geplant, etwa nach dem Ende des Wirksamkeitszeitraums. Ein
  früheres „ohne Befund“ zählt dann nicht mehr für Netto (Betrieb).
- **Ohne planmäßige Durchführung:** Für eine Kontrolle mit Turnus ist im
  Wirksamkeitszeitraum nichts geplant, etwa weil sie erst nach dessen Ende
  hinzukam. Eine Zusatzkontrolle ohne Befund zählt dann nicht für Netto
  (Betrieb).
- **Designbeurteilung** „angemessen“ oder „Mangel“ mit Begründung; sie legt
  einen neuen Kontrollstand an.
- **Pflichtattribute:** Fehlt einer Kontrolle ein Pflichtattribut (Ziel,
  Schritte, Nachweisanforderung, durchführende Person, Vertretung,
  Gegenzeichnung bei Schlüsselkontrollen), nennen Liste und Detail die
  fehlenden Angaben laut Tax-CMS.
- **Zuständigkeiten ändern:** Für Kanzleikontrollen stehen Personen mit
  Zugriff auf den Mandanten zur Auswahl, für Mandantenkontrollen Kontakte
  dieses Mandanten mit Rolle im Tax-CMS. Gegenzeichnen kann eine Person der
  Kanzlei oder – bei Mandantenkontrollen – die Vertretung beim Mandanten.
  TaxTronik prüft jede Person beim Speichern erneut. Hat sich die Kontrolle
  seit dem Laden geändert, erscheint „Die Kontrolle wurde zwischenzeitlich
  geändert“; laden Sie die Seite neu und wählen Sie die Personen erneut.
- Vertrauliche Feststellungen erscheinen nur mit ihrer Nummer.

### Kontrollkalender

_Tax-CMS → Kalender_ zeigt die Durchführungen je Kontrolle und
Fälligkeitsmonat für zwölf Monate; Monate im Wirksamkeitszeitraum sind
hinterlegt, jeder Status hat ein eigenes Symbol (Legende unter der Tabelle).
Filter: Partei und „nur Schlüsselkontrollen“. Darunter steht die Prüflast je
Monat nach Governance-Typ. Ein Symbol öffnet die Durchführung. In einem
früheren Stand bleiben Durchführungen ohne Verweis, die eine spätere
Neuplanung entfernt hat.

### Prüfungsvorbereitung

_Tax-CMS → Prüfung_ fasst zusammen, was eine Prüfung braucht:
Prüfungsgegenstand (Angemessenheit zum Stichtag, Wirksamkeit über den
Zeitraum), **Lückenanalyse** (Zahlen aus dem Tax-CMS; „n. a.“, solange der
Wirksamkeitszeitraum nicht begonnen hat; darunter wiederkehrende Kontrollen
ohne planmäßige Durchführung im Zeitraum mit ihren Codes), die sieben Grundelemente, die
freigegebenen Versionen der CMS-Beschreibung mit Hash und die Durchführungen
im Zeitraum (auch dokumentierte Nachweise und entfallene Durchführungen; diese
zählen nicht als „ohne Befund“). Alle Zahlen zählt das Tax-CMS. Das
Nachweispaket folgt. Ein Prüfurteil trifft das Werkzeug nicht.

### Länder-Monitor

_Tax-CMS → Länder_ stellt die EU-Fernverkäufe der Lieferschwelle von
10.000 € gegenüber (Warnung ab 80 %) und zeigt je Land Fernverkäufe, Lager,
OSS, lokale USt-Nummer und Registrierungsstatus. Ein Land öffnet
Registrierungsschritte, Fristen, die Historie der Stände, Feststellungen
mit Bezug auf das Land und die **Bezüge im Tax-CMS**: Risiken mit dem Grund
des Bezugs, Kontrollen an diesen Risiken und Ereignisse, die das Land nennen –
zugeordnet vom Tax-CMS, mit Links in die Bereiche.

- **Daten manuell erfassen** legt für alle Länder auf einmal einen neuen
  Stand an; im Detailbereich geht das je Land. Frühere Stände bleiben in der
  Historie. **Land hinzufügen** nimmt ein weiteres EU-Land auf.
- Beträge in deutscher Schreibweise, z. B. „12.345,67“; „10.000“ bedeutet
  zehntausend. Uneindeutige Schreibweisen wie „1,234.56“ werden abgelehnt.
- Ein neues Lagerland oder ein Wechsel der Schwelle legt das Tax-CMS als
  Ereignis im Ereigniseingang an. Der CSV-Import folgt.
- **nicht aktuell:** Für das Jahr des Stichtags ist zu diesem Land noch kein
  Stand erfasst; der Betrag stammt aus einem früheren Jahr. Die Karte zur
  Lieferschwelle nennt diese Länder, weil ihre Beträge in der Summe des
  laufenden Jahres fehlen. Beim Erfassen bleibt das laufende Jahr dann leer; als
  Vorjahr ist der letzte Betrag nur vorbelegt, wenn er aus dem direkten Vorjahr
  stammt. Prüfen Sie, ob er das ganze Jahr umfasst.

## 8. Durchführungen, Feststellungen und Arbeitskorb

### Durchführungen

_Tax-CMS → Durchführungen_ listet die Kontrolldurchführungen des Mandanten mit
Periode, Fälligkeit, Status, Nachweisen und Zuständigkeit. Filter: offen,
fällig in 14 Tagen (auch überfällig oder zur Gegenzeichnung, wie auf der Karte
im Cockpit), zur Gegenzeichnung, geplant, abgeschlossen, entfallen oder alle; Kanzlei oder
Mandant; nur Schlüsselkontrollen. Die Liste zeigt 50 je Seite. Ein Klick öffnet
die Durchführung.

In der Durchführung arbeiten Sie die Schritte ab, erfassen Werte (Beträge im
Format 1.234,56; Differenzen und die Lage zur Toleranz berechnet das Tax-CMS
für den gespeicherten Stand – nach Änderungen zuerst speichern), hängen
Nachweise an und wählen das Ergebnis. „Entwurf speichern“ sichert den Stand;
„Zur Gegenzeichnung einreichen“ speichert und reicht ein. Fehlt noch etwas,
bleibt der Entwurf gespeichert und die Meldung nennt die offenen Punkte. Eine
zweite Person zeichnet gegen oder weist mit Begründung zurück; bei einem
Befund wird dabei die Feststellung erfasst. Wurden Angaben oder Nachweise seit
dem Laden geändert, weist das Tax-CMS die Gegenzeichnung ab; laden Sie die Seite
dann neu. Wer durchgeführt hat, kann nicht
selbst gegenzeichnen. Entfallen beantragen (mit Begründung) gibt eine zweite
Person frei; abgeschlossene Durchführungen ändern Sie nur über einen
Nachtrag. Welche Schaltflächen Sie nutzen können, entscheidet das Tax-CMS;
gesperrte zeigen den Grund. Ein früherer Stichtag zeigt nur an.

### Nachweise

- **Hochladen:** Die Datei wird in der Dokumentablage des Mandanten
  gespeichert (Virenscan, Prüfsumme, Typ „Allgemein“) und dann als Nachweis
  angehängt; das Tax-CMS erhält nur einen Verweis. Gleicher Inhalt wird nicht
  doppelt angehängt. Lehnt das Tax-CMS das Anhängen ab, bleibt die Datei in
  der Ablage; die Meldung sagt das.
- **Vorhandenes Dokument wählen:** Zur Auswahl stehen gescannte Dokumente
  dieses Mandanten ohne GwG-, Personal- oder Lohnbezug.
- **Herunterladen:** über die Dokumentablage mit Ihren Rechten in TaxTronik.
  Der angezeigte Dateiname stammt aus der Dokumentablage.
  Stimmt die gespeicherte Datei nicht mehr mit dem Nachweis überein, wird sie
  nicht ausgeliefert („Abweichung zur Ablage – nicht abrufbar“).
- **Schutz:** Solange ein Dokument als Nachweis verknüpft ist, lässt es sich
  in der Ablage nicht löschen und keine neue Version hochladen. Es lässt sich
  auch nicht in eine GwG-, Personal- oder private Mitarbeiterunterlage
  umklassifizieren, und die GwG-Pflichtvernichtung erfasst es nicht. Eine
  Höherstufung, z. B. nach GoBD, bleibt möglich. Entfernen Sie
  zuerst den Nachweis in der Durchführung (nur vor dem Einreichen möglich).
  Dasselbe gilt für Anlagen einer Ereignismeldung aus dem Portal (siehe
  „Ereignis melden“).
- **GwG-Beleg als Nachweis (nur ältere Bestände):** Neue GwG-Belege lassen
  sich nicht als Nachweis verknüpfen. Ist ein GwG-Beleg aus der Zeit davor
  noch oder früher als Nachweis verknüpft, gilt er zugleich als steuerliche
  Unterlage (Produktentscheidung, fachlich ungeprüft): Seine Aufbewahrung
  läuft bis zum 1. Januar des elften Jahres nach seiner Anlage (Klasse
  Steuerunterlage, zehn Jahre). Die GwG-Pflichtvernichtung (_Administration →
  GwG-Pflichtlöschung_) zeigt und vernichtet ihn erst, wenn beide Fristen
  abgelaufen sind – auch nachdem der Nachweis entfernt wurde. Ist das Mandat
  beendet, gilt die längere der beiden Fristen bereits als Aufbewahrungsende;
  ein später zurückgenommenes oder geändertes Mandatsende verkürzt es nicht
  mehr. Anlagedatum, Aufbewahrungsende, Mandant und Einstufung eines solchen
  Belegs lassen sich nicht mehr so ändern, dass die Aufbewahrung kürzer würde.
  Dasselbe gilt für ein Dokument, das erst nach dem Entfernen des Nachweises
  als GwG-Beleg eingestuft wird.
- **Unklarer Ausgang:** Hat das Tax-CMS beim Anhängen nicht rechtzeitig
  geantwortet, bleibt das Dokument vorsorglich gesperrt. Öffnet eine
  Kanzleiperson die Durchführung später erneut (frühestens nach fünf
  Minuten), fragt TaxTronik das Tax-CMS: Führt es den Nachweis, bleibt die
  Sperre bestehen; sonst wird das Dokument wieder frei. Ging die Antwort auf
  **Entfernen** verloren, wird das Dokument beim nächsten Öffnen der
  Durchführung sofort frei.

### Feststellungen und Maßnahmen

_Tax-CMS → Feststellungen_ listet die Feststellungen mit Quelle, Klasse,
Schwere, steuerlicher Auswirkung, §-153-Stand, offenen Maßnahmen und ältester
Frist, darunter alle offenen Maßnahmen. In der Feststellung bearbeiten Sie
Würdigung, betroffene Erklärungen, Maßnahmen (Verantwortliche: Personen der
Kanzlei mit Zugriff auf den Mandanten oder Kontakte des Mandanten mit
Tax-CMS-Rolle), Nachkontrolle und schalten den Status weiter.

- **§-153-Würdigung:** vier gleichrangige Optionen ohne Vorauswahl,
  Begründung mit mindestens 30 Zeichen, Frist bei „Berichtigung erforderlich“
  und „Weitere Klärung“; bei den anderen beiden ist das Fristfeld gesperrt.
  Würdigen dürfen nur zuständige Berufsträgerinnen und
  Berufsträger.
- **Betroffene Erklärung:** Das Land wählen Sie aus der Liste. Früher
  ausgeschrieben gespeicherte Länder bleiben sichtbar.
- **Nachkontrolle:** Ob sie zum Schließen genügt oder eine neue nötig bzw.
  möglich ist, gibt das Tax-CMS vor; ein Nachtrag ist verlinkt.
- **Verwerfen:** mit Begründung beantragen; eine zweite Person bestätigt.
- **Vertraulich:** markiert die zuständige Berufsträgerin bzw. der zuständige
  Berufsträger; Nicht-Beteiligte sehen dann nur „<Nummer> · Vertrauliche
  Feststellung“. Im Rückblick auf einen früheren Stichtag steht „heute:
  vertraulich“ bzw. „heute: nicht vertraulich“ daneben, wenn sich das Kennzeichen
  seitdem geändert hat.

### Arbeitskorb

Der Arbeitskorb des Tax-CMS (_Mandatsarbeit → Tax-CMS-Arbeitskorb_) sammelt Ihre offenen
Aufgaben über alle Mandanten: eigene Durchführungen, Gegenzeichnungen,
Vier-Augen-Bestätigungen (auch Anträge, ein Ereignis zu verwerfen),
§-153-Würdigungen, neue Ereignisse und Beschreibungen im Kanzlei-Review. Ein
Klick führt in den Bereich des Mandanten.

| Meldung                                                        | Bedeutung und was zu tun ist                                                                                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entwurf gespeichert, aber noch nicht eingereicht: …            | Die genannten Punkte fehlen noch. Ergänzen und erneut einreichen.                                                                                          |
| Entwurf gespeichert. Ob er auch eingereicht wurde …            | Das Tax-CMS hat das Einreichen nicht bestätigt. Seite neu laden und den Status prüfen.                                                                     |
| … gespeichert. Ob sie auch als Nachweis angehängt ist …        | Das Tax-CMS hat das Anhängen nicht bestätigt. Durchführung neu laden und die Nachweise prüfen, bevor Sie erneut anhängen.                                  |
| … in der Dokumentablage gespeichert, aber nicht als Nachweis … | Die Datei liegt in der Ablage; als Nachweis später über „Vorhandenes Dokument“ erneut anhängen.                                                            |
| Dieses Dokument ist als Nachweis … verknüpft                   | Erst den Nachweis in der Durchführung entfernen, dann löschen bzw. eine neue Version hochladen.                                                            |
| Dieses Dokument ist im Tax-CMS verknüpft … (Umklassifizierung) | Für GwG-, Personal- und private Unterlagen gesperrt. Erst den Nachweis entfernen bzw. die Meldung verwerfen; sonst eine andere Klasse wählen.              |
| Noch nicht möglich: … (am Knopf „Weiter zu …“)                 | Der nächste Schritt der Feststellung ist gesperrt, z. B. weil die §-153-Würdigung oder eine Maßnahme fehlt. Erst die genannte Voraussetzung erledigen.     |
| Die Feststellung wurde zwischenzeitlich geändert.              | Jemand hat den Status gleichzeitig geändert. Seite neu laden.                                                                                              |
| Der Abschnitt wurde inzwischen geändert …                      | Jemand hat den Abschnitt der Beschreibung gleichzeitig geändert oder die Version eingereicht. Eigenen Text kopieren, Seite neu laden und erneut eintragen. |
| Die Würdigungsangaben wurden inzwischen geändert …             | Jemand hat Schwere, Auswirkung oder Ursache gleichzeitig geändert. Seite neu laden und die eigene Änderung erneut eintragen.                               |

## 9. Mandanten-Portal

Kontakte mit Portalzugang sehen unter **Tax-CMS** den Stand des Programms,
ihre Aufgaben, die Möglichkeit, neue Ereignisse zu melden, und die sechs
neuesten Meldungen; **Weitere Meldungen** führt zu den neuesten 20. Was ein
Kontakt sieht, hängt von seiner Rolle (Abschnitt 5) ab.
Aufgaben, Ereignismeldungen sowie Freigaben und Kenntnisnahmen im Portal
beschreibt Abschnitt 10.

## 10. Ereignisse, Portal-Aufgaben und Audit

Hier melden Mandanten Veränderungen, erledigen Kontrollaufgaben und geben
Dokumente frei; die Kanzlei triagiert die Meldungen, Admins und Partner sehen
das Audit-Protokoll. Wer was darf, ob eine Angabe vollständig ist und was als
Nächstes möglich ist, entscheidet das Tax-CMS; TaxTronik zeigt das Ergebnis
an, gibt Personen nur aus der eigenen Datenbank weiter und nimmt Dateien nur
über die eigene Dokumentenablage an.

### Ereigniseingang (Kanzlei)

_Tax-CMS → Ereignisse_ listet alle Meldungen des Mandanten – aus dem Portal,
aus Profiländerungen und von der Kanzlei erfasst („Ereignis erfassen“). Ein
Klick öffnet die Triage:

- **In Prüfung nehmen** zeigt dem Mandanten, dass die Meldung bearbeitet wird.
- **Folgen:** Das Tax-CMS schlägt je Ereignistyp Folgen vor (Risiko neu
  bewerten, außerplanmäßige Kontrolle, Profil ändern, Feststellung anlegen,
  Hinweis). Gewählte Vorschläge werden mit Zuständigkeit und Frist angelegt;
  zur Auswahl stehen Kanzleipersonen mit Zugriff auf den Mandanten und
  Kontakte dieses Mandanten mit Rolle im Tax-CMS. Vorschläge lassen sich
  begründet verwerfen, weitere Folgen vorschlagen.
- **Feststellung anlegen:** Titel, Klasse, Schwere und steuerliche Auswirkung
  werden bewusst gewählt (keine Vorbelegung). „Keine Auswirkung“ ist der
  §-153-Würdigung vorbehalten; ohne dieses Recht legt das Tax-CMS die
  Feststellung mit „unklar“ an und TaxTronik weist darauf hin.
- **Abschließen** geht, wenn jede Folge erledigt oder begründet verworfen und
  mindestens eine erledigt ist. Wurde eine Folge verworfen oder „Risiko neu
  bewerten“ ohne neue Bewertung erledigt (Vermerk „ohne dokumentierte
  Neubewertung“), braucht außerdem eine erledigte Folge einen Nachweis:
  Durchführung, Feststellung oder Neubewertung des Risikos. Fehlt er, bleibt nur
  das Verwerfen mit zweiter Person; die Triage weist darauf hin.
- **Verwerfen** (nur, solange keine Folge mit Nachweis angelegt oder erledigt
  ist) braucht eine Begründung und die Bestätigung durch eine **zweite Person**. Wer den Antrag gestellt hat, kann
  ihn nur zurückziehen; andere bestätigen oder lehnen ab.
- Ob Sie **abschließen**, **Verwerfen beantragen** oder **Verwerfen
  bestätigen** dürfen, sagt das Tax-CMS; ein gesperrter Knopf bleibt sichtbar
  und nennt den Grund (z. B. Vier-Augen-Prinzip oder fehlendes Recht).
- **Anlagen** einer Portal-Meldung öffnen Sie aus der Triage. Ausgeliefert
  wird nur der Inhalt, den das Tax-CMS festgehalten hat (SHA-256 und Größe);
  wurde das Dokument in der Ablage ersetzt, erscheint ein Hinweis statt der
  Datei. Solange die Meldung auf eine Anlage verweist, lässt sich das
  Dokument in der Ablage nicht löschen und keine neue Version hochladen; mit
  dem bestätigten **Verwerfen** des Ereignisses wird es wieder frei
  (Abschließen gibt die Anlagen nicht frei).
- **Ungeklärte Anlagen aus Portal-Meldungen:** Hat das Tax-CMS den Eingang
  einer Meldung nicht innerhalb von 23 Stunden bestätigt, ist offen, ob sie
  angekommen ist. Ihre Anlagen bleiben deshalb gesperrt und erscheinen oben im
  Ereigniseingang des Mandanten und im Arbeitskorb (je Mandant gezählt).
  Prüfen Sie die Ereignisse: Enthält eines die Anlage, ordnen Admins und
  Partner sie mit **Ereignis zuordnen** zu – das Tax-CMS muss die Anlage für
  dieses Ereignis führen (gleicher SHA-256, gleiches Dokument), sonst erscheint
  „Dieses Ereignis enthält die Anlage nicht.“ Führt kein Ereignis die
  Anlage, geben Admins und Partner mit Zugriff auf den Mandanten sie mit
  **Freigeben** frei (Begründung Pflicht, 20 bis 1000 Zeichen). Vorher fragt
  TaxTronik das Tax-CMS, ob ein Ereignis des Mandanten diese Anlage führt –
  auch ein verworfenes. Nur wenn das Tax-CMS keines nennt, wird die Anlage
  freigegeben; die Freigabe ist endgültig und steht mit Ihrer Begründung im
  Audit-Protokoll der Kanzlei. Danach lässt sich das Dokument wieder löschen
  und versionieren. Meldungen dazu:

  | Meldung                                                     | Bedeutung                                                                                                                                        |
  | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Das Tax-CMS führt diese Anlage an einem Ereignis …          | Ein Ereignis (auch ein verworfenes) enthält die Anlage. Ordnen Sie sie dem Ereignis zu.                                                          |
  | Die Meldung zu dieser Anlage kann noch übermittelt werden … | Die automatische Wiederholung der Meldung ist noch möglich (bis rund 23 Stunden und 10 Minuten nach dem ersten Senden). Später erneut versuchen. |
  | Das Tax-CMS hat nicht bestätigt, dass keine Meldung …       | Die Antwort des Tax-CMS passte nicht zur Anlage. Die Anlage bleibt gesperrt; bitte den Betrieb informieren.                                      |
  | Diese Anlage ist nicht mehr ungeklärt …                     | Jemand hat sie inzwischen zugeordnet oder freigegeben. Seite neu laden.                                                                          |

  Ist das Tax-CMS nicht erreichbar, bleibt die Anlage gesperrt; der Betrieb
  kann sie in Ausnahmefällen auf Ihren schriftlichen Auftrag freigeben
  (Tax-CMS-Betrieb, Notfallweg).

### Kontrollaufgabe im Portal

Unter _Tax-CMS → Ihre Aufgaben_ öffnet ein Kontakt eine Kontrollaufgabe: Was
zu tun ist, Schritte mit Kommentaren, Kennzahlen, Anlagen und Ergebnis
(„ohne Befund“ bzw. „mit Befund“ mit Kommentar).

- **Entwurf speichern** ist jederzeit möglich. **Übermitteln** speichert und
  übermittelt nur, wenn das Tax-CMS keine offenen Punkte mehr nennt; sonst
  erscheinen die offenen Punkte als Hinweis.
- Differenzen und die Toleranzprüfung berechnet das Tax-CMS für den
  gespeicherten Stand und zeigt sie wie in der Kanzlei an; außerhalb der
  Toleranz liegende Werte sind markiert. Nach Änderungen zuerst speichern.
- **Anlagen** hochladen: höchstens 5 Dateien je Vorgang, je bis 10 MB,
  zusammen bis 25 MB (PDF, Bild, CSV, Text, Excel, Word, ZIP). Der Dateityp
  wird am Inhalt erkannt, jede Datei auf Viren geprüft. Wird eine von mehreren
  Dateien abgewiesen, bleiben die übrigen angehängt; die Meldung nennt je Datei
  das Ergebnis. Ein erneuter Klick lädt nur die fehlenden hoch. Hochgeladene Dateien
  liegen auch unter _Dokumente_ des Unternehmens. Mit dem Übermitteln werden
  die Anlagen gesperrt. Hochladen setzt voraus, dass die Kanzlei
  Portal-Uploads freigeschaltet hat. Solange eine Anlage zur Aufgabe gehört,
  lässt sich das Dokument in der Ablage nicht löschen und keine neue Version
  hochladen (wie bei Nachweisen der Kanzlei); nach **Entfernen** der Anlage
  ist das wieder möglich.
- Ist eine Bestätigung durch eine **zweite Person** beim Mandanten
  vorgesehen, bestätigt diese die Vollständigkeit oder gibt die Aufgabe mit
  Begründung zur Überarbeitung zurück.
- Ob Sie die Aufgabe bearbeiten dürfen, entscheidet das Tax-CMS; fehlt das
  Recht, steht der Grund an Stelle der Bedienelemente.

### Ereignis melden

_Tax-CMS → Ereignis melden_ (gesetzliche Vertretung und
Tax-Compliance-Beauftragte): Art wählen, Datum, Bezeichnung und Beschreibung
angeben, optional Anlagen (Grenzen wie oben) beifügen und senden. Die
Vorgangsnummer vergibt das Tax-CMS; benachrichtigt wird die Hauptbearbeitung
der Kanzlei. Darunter stehen die 20 neuesten Meldungen mit Bearbeitungsstand –
die des ganzen Unternehmens für gesetzliche Vertretung und
Tax-Compliance-Beauftragte, für andere Kontakte nur die eigenen (mit
Hinweis).

Anlagen liegen danach auch unter _Dokumente_ des Unternehmens. Weil die
Meldung auf genau diese Dateien verweist, lassen sie sich weder löschen noch
durch eine neue Version ersetzen, solange die Meldung besteht; erst wenn die
Kanzlei das Ereignis verwirft, werden sie wieder frei. Scheitert eine Datei
(z. B. Virenfund) oder lehnt das Tax-CMS die Meldung ab, wird nichts gemeldet
und die schon hochgeladenen Dateien bleiben ungesperrt in der Ablage.

Hat das Tax-CMS nicht rechtzeitig geantwortet, ist offen, ob die Meldung
angekommen ist; die Anlagen bleiben vorsorglich gesperrt. Melden Sie das
Ereignis dann **nicht neu**: Ein erneuter Klick auf „Ereignis melden“ im
selben Formular wiederholt dieselbe Meldung mit denselben Angaben
(Änderungen im Formular werden dabei nicht übernommen), es entsteht keine
doppelte Meldung. Sonst wiederholt TaxTronik die Übermittlung beim nächsten
Öffnen der Seite automatisch; der Abschnitt „Meldungen in Übermittlung“
zeigt solche Meldungen (ohne Inhalt) mit „Jetzt erneut übermitteln“. Das
geht nur durch dieselbe Person und nur innerhalb von 23 Stunden nach dem
ersten Senden; die Angaben liegen bis dahin nur verschlüsselt bei TaxTronik
und werden danach gelöscht. Bestätigt „Jetzt erneut übermitteln“ die Meldung,
beginnt ein noch offenes Formular neu. Ist die Meldung bis dahin nicht bestätigt,
klärt die Kanzlei sie; fragen Sie dort nach.

### Freigaben und Kenntnisnahmen

_Tax-CMS → Freigaben_ zeigt offene und erledigte Anforderungen der Kanzlei:

- **Kenntnisnahme:** Dokument lesen, „gelesen“ ankreuzen und bestätigen.
- **Freigabe einer CMS-Beschreibung** (nur gesetzliche Vertretung, nur die
  angeschriebene Person): Die vorgelegte Fassung ist eingefroren und durch
  einen SHA-256-Wert gebunden. „Bestätigungscode per E-Mail anfordern“
  schickt einen befristeten 6-stelligen Code an Ihre E-Mail-Adresse; mit
  diesem Code geben Sie frei. TaxTronik zeigt den Code nie an und leert das
  Eingabefeld nach jedem Versuch. Nach mehreren Fehlversuchen sperrt das
  Tax-CMS den Code.
- **Grenzen beim Code:** Je Anforderung und Person lassen sich in einer
  Stunde nur einige Codes anfordern; danach erscheint „Sie haben in der
  letzten Stunde bereits mehrere Codes angefordert …“ – nutzen Sie den
  zuletzt gesendeten Code oder versuchen Sie es später. Ein Code kann vor
  seinem Ablauf ungültig werden (z. B. nach einer Sicherheitsumstellung im
  Tax-CMS); die Seite zeigt dann „Der Code ist nicht mehr gültig“ und bietet
  „Neuen Bestätigungscode per E-Mail anfordern“ an. Ein ungültiger Code zählt
  nicht als Fehlversuch. Das Tax-CMS nennt seit Stufe s10 den Grund, wenn
  Anfordern oder Freigeben nicht möglich ist; TaxTronik zeigt dazu je Grund
  einen festen Text (Tabelle unten).

### Audit-Protokoll

Admins und Partner sehen unter _Administration → Tax-CMS-Audit_ alle fachlichen Änderungen
im Tax-CMS der Kanzlei, neueste zuerst, mit Filter nach Mandant und
Aktionspräfix. Personen erscheinen mit dem Namen, der zum Zeitpunkt der
Handlung im Protokoll festgehalten wurde. **Hashkette prüfen** lässt das
Tax-CMS die Verkettung aller Einträge prüfen; das Ergebnis („intakt“ bzw.
„gebrochen bei Eintrag #…“) stammt vom Tax-CMS. Bei einem Bruch nennt
TaxTronik die Art des Bruchs mit einem festen Text (z. B. „Der Inhalt des
Eintrags wurde verändert.“), bei unbekannter Art „Prüfung fehlgeschlagen.“.
Bei sehr vielen Einträgen prüft das Tax-CMS in Abschnitten; TaxTronik setzt
die Prüfung höchstens rund 50 Sekunden fort und meldet sonst „Prüfung nach …
Einträgen nicht abgeschlossen.“ **Prüfung fortsetzen** macht an dieser Stelle
weiter und zählt die Einträge zusammen; **Von vorn prüfen** beginnt wieder beim
ersten Eintrag.
Die Hashkette hat keinen qualifizierten Zeitstempel.

Einträge zu **vertraulichen Feststellungen** und ihren Maßnahmen zeigt die
Seite ohne Inhalt: Zeit, Aktion, Objekt und Mandant, statt der Person nur die
Art des Handelnden („Kanzleiperson“, „Mandantenkontakt“, „System“) und das
Kennzeichen „vertraulich“. Die Seite gilt für alle Mandanten der Kanzlei und
zeigt deshalb auch Admins und Partnern keine vertraulichen Inhalte; diese
sehen die Beteiligten in der Feststellung selbst. Ab dem ersten solchen
Eintrag zeigt die Liste keine Hashes („nicht angezeigt“), weil sich aus ihnen
vertrauliche Angaben erraten ließen. Die Prüfung mit **Hashkette prüfen**
umfasst trotzdem alle Einträge.

### Meldungen in diesen Bereichen

| Meldung                                                                      | Bedeutung und was zu tun ist                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Der Code stimmt nicht. Noch … Versuche.                                      | Code aus der E-Mail erneut eingeben oder einen neuen anfordern.                                                                                                                                              |
| Der Bestätigungscode ist nach mehreren Fehlversuchen gesperrt.               | Bitte an die Kanzlei wenden.                                                                                                                                                                                 |
| Sie haben in der letzten Stunde bereits mehrere Codes angefordert …          | Den zuletzt gesendeten Code verwenden oder später einen neuen anfordern.                                                                                                                                     |
| Bitte fordern Sie zuerst einen Bestätigungscode an.                          | Für die Anforderung liegt kein gültiger Code vor (nie angefordert oder neu adressiert).                                                                                                                      |
| Der Code ist nicht mehr gültig. Bitte fordern Sie einen neuen an.            | Der Code ist abgelaufen, auch vorzeitig nach einer Sicherheitsumstellung. Neuen Code anfordern.                                                                                                              |
| Diese Anforderung ist bereits erledigt oder nicht mehr offen …               | Die Freigabe ist schon erteilt, abgelehnt oder gegenstandslos. Seite neu laden.                                                                                                                              |
| Diese Fassung liegt Ihnen nicht mehr zur Freigabe vor …                      | Die Kanzlei hat die Fassung zurückgenommen oder geändert. Seite neu laden.                                                                                                                                   |
| Die vorgelegte Fassung kann nicht mehr freigegeben werden …                  | Der festgehaltene Stand passt nicht mehr; die Kanzlei legt die Fassung erneut vor.                                                                                                                           |
| Entwurf gespeichert, aber noch nicht übermittelt: …                          | Die genannten Punkte ergänzen und erneut übermitteln.                                                                                                                                                        |
| Entwurf gespeichert. Ob er auch übermittelt wurde, steht noch nicht fest …   | Seite neu laden und den Stand der Aufgabe prüfen, bevor Sie erneut übermitteln.                                                                                                                              |
| Die Anlage wurde nicht ausgeliefert …                                        | Die Datei in der Ablage weicht vom festgehaltenen Stand ab. Bitte an die Kanzlei bzw. Admins wenden.                                                                                                         |
| Zusammen höchstens 25 MB auf einmal – bitte in mehreren Schritten hochladen. | Dateien auf mehrere Uploads verteilen.                                                                                                                                                                       |
| Ihre Meldung konnte nicht sicher übermittelt werden …                        | Ausgang offen. Erneut auf „Ereignis melden“ klicken oder die Seite später öffnen; nicht neu melden.                                                                                                          |
| Diese Meldung wird gerade übermittelt …                                      | Ein anderer Versuch läuft (dauerte das Hochladen länger als zehn Minuten, hat er übernommen und diese Meldung wurde nicht gesendet). Seite in einigen Minuten neu laden und die bisherigen Meldungen prüfen. |
| Diese Meldung ist bereits eingegangen (Vorgangsnummer …) …                   | Die Meldung dieses Formulars liegt schon vor; es wurde nichts erneut gesendet. Für eine weitere Meldung die Seite neu laden.                                                                                 |
| Diese Meldung kann nicht mehr wiederholt werden …                            | Das Formular ist älter als 23 Stunden, oder seine frühere Meldung ist unbestätigt und liegt bei der Kanzlei. Seite neu laden und unter den bisherigen Meldungen prüfen.                                      |
| Diese Meldung wurde bereits mit anderem Inhalt übermittelt …                 | Unter diesem Formular ging schon eine andere Meldung ein. Seite neu laden, bisherige Meldungen prüfen.                                                                                                       |

## 11. Mitteilungen per E-Mail und Hinweis

Das Tax-CMS versendet selbst keine E-Mails. TaxTronik stellt seine
Mitteilungen zu:

- **An Kontakte des Mandanten** per E-Mail: „Freigabe angefordert“,
  „Bestätigungscode“ (nach „Code anfordern“ im Portal) und „Freigabe an Sie
  adressiert“. Die Mails gehen nur an aktive Kontakte genau dieses Mandanten,
  deren Adresse bestätigt ist – der Kontakt hat sich mindestens einmal im
  Mandantenportal angemeldet. Weil es um eine Freigabe geht, die der Kontakt
  selbst angefordert hat oder die ihn nennt, gelten sie unabhängig von
  „Benachrichtigungen per E-Mail“ des Kontakts. Der Code steht nie im
  Betreff und gilt höchstens 7 Tage.
- **An Kanzleipersonen** als Hinweis in TaxTronik: „Ereignis im Tax-CMS
  gemeldet“ mit Nummer und Titel, nur an die zuständige Person mit Zugriff
  auf den Mandanten. Der Hinweis führt zu den Ereignissen des Mandanten.

**Texte anpassen:** Unter _Administration → E-Mail-Vorlagen_ stehen die
System-Vorlagen „Tax-CMS: Freigabe angefordert“, „Tax-CMS: Bestätigungscode“
und „Tax-CMS: Freigabe neu adressiert“ mit ihren Platzhaltern. Hat Ihre
Kanzlei keine eigene Fassung, nennt die Seite sie unter „System-Vorlagen mit
Standardtext“; es gilt dann der Standardtext. `{{tenant.name}}` setzt den
Namen der Instanz ein; die Standardtexte grüßen damit.

**Was „zugestellt“ bedeutet:** Das Tax-CMS zeigt „zugestellt“ erst, wenn
der **Mailserver Ihres E-Mail-Anbieters** die E-Mail angenommen hat; ein
Hinweis an eine Kanzleiperson ist mit dem Anlegen zugestellt. Ob die E-Mail
danach im Postfach der Person angekommen ist, kann TaxTronik ohne
Zustellbericht nicht feststellen. Bis zur Annahme bleibt die Nachricht „noch
nicht zugestellt“ (in der Regel wenige Minuten). Nimmt der Mailserver sie
nach allen Versuchen nicht an, ist der Versand unklar ausgegangen oder hat
TaxTronik sie vor dem Versand verworfen (z. B. Kontakt inzwischen
deaktiviert, Frist abgelaufen), zeigt das Tax-CMS „unzustellbar“ mit Grund.
Eine Statuszeile wie bei anderen Mandanten-E-Mails gibt es für Mitteilungen
des Tax-CMS nicht. Hat ein Kontakt eine Nachricht nicht erhalten, adressieren
Sie die Freigabe neu.

**Nicht zugestellt?** Kann TaxTronik einen Empfänger nicht bestätigen (z. B.
Kontakt ohne Portal-Anmeldung, deaktiviert, anderem Mandanten zugeordnet;
Kanzleiperson ohne Zugriff), erhalten Admins und Partner einmal je Mitteilung
den Hinweis „Mitteilung des Tax-CMS nicht zugestellt“ mit dem Grund – ohne
Inhalt und ohne Code. Nach der Korrektur stellt TaxTronik innerhalb einer
Minute zu. Nach 7 Tagen ohne Korrektur oder nach Ablauf des Codes gilt die
Mitteilung als unzustellbar; das Tax-CMS zeigt das dann mit Grund an der
Freigabe (_Kommunikation_, Beschreibung, Risikoakzeptanz; Abschnitte 6 und 7).
Adressieren Sie die Freigabe dann neu. Mails des Tax-CMS können nicht über „Erneut
senden“ wiederholt werden.

## 12. Meldungen

| Meldung                                                               | Bedeutung und was zu tun ist                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tax-CMS nicht eingerichtet                                            | Der Dienst ist nicht angebunden. Bitte an die Administration wenden.                                                                                                                                                                                                                                     |
| Kein Zugriff                                                          | Sie haben auf diesen Mandanten oder Bereich keinen Zugriff.                                                                                                                                                                                                                                              |
| Tax-CMS derzeit nicht erreichbar                                      | Der Dienst antwortet nicht. Später erneut versuchen; bei Rückfragen die angezeigte Vorgangsnummer nennen.                                                                                                                                                                                                |
| Wurde zwischenzeitlich geändert – bitte neu laden.                    | Jemand hat denselben Eintrag gleichzeitig geändert. Seite neu laden und die Änderung erneut vornehmen.                                                                                                                                                                                                   |
| … hat nicht rechtzeitig oder nicht lesbar geantwortet                 | Ob die Änderung übernommen wurde, ist offen. Seite neu laden und prüfen, bevor Sie sie wiederholen.                                                                                                                                                                                                      |
| Die Datei ist derzeit nicht abrufbar.                                 | Die Dokumentablage ist gestört; die Datei ist nicht verloren. Später erneut öffnen, sonst den Betrieb informieren.                                                                                                                                                                                       |
| Bitte prüfen Sie diese Angabe.                                        | Ein Feld wurde vom Tax-CMS oder von TaxTronik abgelehnt (z. B. Person gehört nicht zu diesem Mandanten).                                                                                                                                                                                                 |
| Unzulässige Zeichen                                                   | Ein Titel, Name, eine Funktion, Steuerart, Land, Zeitraum oder Quellangabe enthält Zeilenumbrüche, Tabulatoren oder unsichtbare Zeichen (z. B. aus kopierten Texten, Emojis mit Darstellungszusatz); ein Freitext enthält Zeichen, die die Leserichtung umkehren. Den Text neu eintippen statt einfügen. |
| Unzulässige Zeichen (NUL oder einzelnes Surrogat)                     | Ein Freitext enthält Zeichen, die nicht gespeichert werden können. Den Text neu eintippen statt einfügen.                                                                                                                                                                                                |
| Die Angaben wurden nicht angenommen. …                                | Das Tax-CMS hat die Eingabe abgelehnt, ohne ein Feld zu nennen. Texte auf eingefügte Sonderzeichen prüfen und erneut speichern.                                                                                                                                                                          |
| Gerade kann kein neuer Code angefordert werden …                      | Im Portal, nur ohne Grund des Tax-CMS (sonst der feste Text je Grund aus Abschnitt 11): In der letzten Stunde wurden schon mehrere Codes angefordert (oder die Anforderung ist erledigt bzw. gesperrt). Den zuletzt gesendeten Code verwenden.                                                           |
| Dieser Code kann nicht mehr verwendet werden …                        | Im Portal, nur ohne Grund des Tax-CMS: Der Code ist abgelaufen – auch vorzeitig nach einer Sicherheitsumstellung – oder die Anforderung hat sich geändert. Seite neu laden und einen neuen Code anfordern.                                                                                               |
| Vier-Augen-Prinzip: Diesen Schritt muss eine andere Person ausführen. | Antrag bzw. Mitwirkung und Entscheidung (Übersteuerung, Freigabe, Abweichung, Verwerfen, Gegenzeichnung, Bestätigung) müssen von verschiedenen Personen kommen. Eine Kollegin bzw. einen Kollegen bitten.                                                                                                |
| Diesen Schritt führt die andere Seite aus (Kanzlei bzw. Mandant).     | Der Schritt gehört der Kanzlei bzw. dem Mandanten im Portal, z. B. eine Kontrolle, die der Mandant durchführt.                                                                                                                                                                                           |

## 13. Grenzen

- Das Tax-CMS dokumentiert; es bescheinigt nichts. Eine Aussage über
  Angemessenheit oder Wirksamkeit bleibt einer unabhängigen Prüfung
  vorbehalten.
- Die Regeln zur Weitergabe von Personen und Rechten an das Tax-CMS sind im
  [Fachkatalog](../fachkatalog/README.md) als **ungeprüfte Entwürfe** geführt
  (TCMS-AKTEUR-001, TCMS-DIENST-001); die fachliche Freigabe steht aus.
