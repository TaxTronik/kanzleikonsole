# Benutzerhandbuch: Dokumente und Archiv

Dieses Kapitel beschreibt die Arbeit mit Dokumenten in TaxTronik — für
Kanzlei-Mitarbeiter (Staff-Oberfläche) und im letzten Abschnitt für
Mandanten (Portal). Stand: siehe Versionsangabe der Installation
(Administration → „Installiert").

## 1. Grundbegriffe

**Dokument und Versionen.** Jede Datei wird als Dokument mit mindestens
einer Version geführt. Wird eine neue Fassung hochgeladen („Neue Version"),
bleibt jede frühere Version unverändert erhalten — bei GoBD-geschützten
Dokumenten technisch unveränderbar (Schreibschutz auf Speicherebene). Eine
neue Fassung darf ein anderes Dateiformat haben, etwa eine PDF zu einem
Word-Entwurf; Vorschau und Download richten sich nach der aktuellen Fassung.
Damit sich die Datei nach dem Download öffnen lässt, passt TaxTronik bei Bedarf
die Dateiendung im Titel an, zum Beispiel auf `.msg` oder `.odt`.

**Datei-Typ und Schutzstufe.** Beim Hochladen wird ein Datei-Typ gewählt
(z. B. „GoBD Rechnung"). Der Typ bestimmt die Schutzstufe:

| Schutzstufe | Bedeutung                                                                                                                                     | Aufbewahrung                                                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GoBD        | steuerlich aufbewahrungspflichtig; Versionen sind bis Fristablauf von **niemandem** löschbar oder veränderbar, auch nicht von Administratoren | je Datei-Typ 6, 8 oder 10 Jahre ab dem einschlägigen Jahresende                                                                         |
| GwG         | Identifizierungs-/Nachweisdokumente nach Geldwäschegesetz; geschützt, aber nach § 8 Abs. 4 GwG fristgerecht zu **vernichten**                 | grundsätzlich 5 Jahre ab dem gesetzlichen Fristbeginn; andere Gesetze können länger verpflichten, spätestens nach 10 Jahren Vernichtung |
| Ohne        | alle übrigen Unterlagen                                                                                                                       | keine erzwungene Frist                                                                                                                  |

Eine **Herabstufung** der Schutzstufe ist nicht möglich; eine Höherstufung aus
„Ohne" (z. B. „Ohne" → „GoBD") ist möglich. GwG-Nachweise können nicht nach
GoBD umklassifiziert werden, weil ihre eigenständige gesetzliche
Vernichtungsfrist und Review-Queue erhalten bleiben müssen. Falls dieselben
Bytes zusätzlich GoBD-relevant sind, legen Sie dafür ein separates Dokument an.

Bei einer Höherstufung werden **alle Versionen** gesichert: Jede wird erneut
virengeprüft und mit Löschschutz abgelegt. Das kann bei vielen Fassungen einen
Moment dauern. Lässt sich eine Fassung nicht sichern, bleibt das Dokument
unverändert. Frühere Programmfassungen haben nur die neueste Version gesichert.
Bei solchen Dokumenten holen Sie das nach, indem Sie unter **Typ ändern**
denselben Datei-Typ erneut wählen („Versionen sichern“); mehrere Dokumente
lassen sich dafür gemeinsam auswählen.

Bei den mitgelieferten GoBD-Typen gelten aktuell: **Vertrag 6 Jahre**,
**Rechnung/Buchungsbeleg 8 Jahre** und **Steuerunterlage 10 Jahre**. Ob eine
Unterlage im Einzelfall anders einzuordnen oder länger aufzubewahren ist,
bleibt fachlich zu prüfen.

**Virenscan.** Jede hochgeladene Datei wird **vor** der Annahme auf
Schadsoftware geprüft. Eine auffällige Datei wird abgewiesen und nirgends
gespeichert. Ist der Virenscanner nicht erreichbar, wird der Upload
ebenfalls abgewiesen (Sicherheitsprinzip: im Zweifel keine Annahme) —
in dem Fall später erneut versuchen und ggf. die Administration informieren.
Für Uploads aus dem Mandanten-Portal gilt
[ein anderer Ablauf](#6-dokumente-im-mandanten-portal).

**Freigabe.** Von der Kanzlei hochgeladene Dokumente sind zunächst
**privat** (für Mandanten unsichtbar). Erst die ausdrückliche Freigabe macht
ein Dokument im Mandanten-Portal sichtbar. Vom Mandanten selbst hochgeladene
Dateien sind für ihn automatisch sichtbar.

**Maximale Dateigröße:** 25 MiB pro Datei (in einzelnen Bereichen wie
Formular-Anhängen oder Rechnungs-PDFs: 10 MB).

## 2. Der Dokumenten-Explorer (Kanzlei)

Erreichbar über **Dokumente** (kanzleiweit, gegliedert nach Mandantentyp
und „Kanzlei-intern") sowie als Tab **Dokumente** in jeder Mandantenakte.

### Hochladen

1. In den gewünschten Bereich/Ordner navigieren.
2. **Hochladen** wählen oder Dateien direkt aus dem Datei-Manager in das
   Fenster ziehen.
3. Datei-Typ wählen (bestimmt die Schutzstufe — siehe oben), optional Titel
   anpassen.
4. Nach „Virus-Scan & Verarbeitung…" erscheint das Dokument in der Liste.

### Ordnen und Finden

- **Ordner** anlegen, umbenennen, verschieben; Dokumente per Drag & Drop
  zwischen Ordnern verschieben. Beim Löschen eines Ordners bleiben alle
  Dokumente erhalten (sie rücken eine Ebene nach oben).
- **Suche** findet Dokumente, deren Titel den Suchbegriff enthält, im
  aktuellen Bereich; Groß- und Kleinschreibung spielen keine Rolle. Tippfehler
  gleicht die Suche nicht aus.
- Listen zeigen maximal 1000 Einträge und weisen darauf hin, wenn gekürzt
  wurde — dann Suche oder Ordnerstruktur nutzen.

### Mehrfach-Aktionen

Mehrere Einträge auswählen (Checkboxen) für: **Freigeben/Privat**,
**Verschieben**, **Löschen**, **ZIP-Download** (auch ganze Ordner; sehr
große Auswahlen werden mit Hinweis abgelehnt — in Teilen herunterladen).
Ein ZIP-Download steht als **ein** Eintrag mit allen enthaltenen Dokumenten im
Prüfprotokoll; dasselbe gilt für den DATEV-Belegexport eines Mandanten.

Der **DATEV-Belegexport** enthält die aktuelle Fassung jedes GoBD-Belegs, dessen
Virenprüfung bestanden ist. Belege im Papierkorb fehlen darin. Ausgelassene
Belege stehen mit Anzahl und Titel in `manifest.txt`. Belege, die Sie nicht sehen
dürfen, etwa Lohnunterlagen, nennt es nur mit ihrer Anzahl. Der Zeitraum neben der
Schaltfläche richtet sich nach dem Tag der Ablage (deutsche Zeit); ohne Angabe
umfasst der Export alle Belege. Mehr als 40.000 Belege auf einmal, Belege mit sehr
langen Titeln oder über 1 GB lehnt er mit einem Hinweis ab, statt welche wegzulassen.
Dann einen kürzeren Zeitraum wählen und die Belege in mehreren Exporten abrufen.

### Dokument-Detailseite

Zeigt die vollständige **Versionshistorie** (Nummer, Datum, Größe,
Prüfsumme, Scan-Status), erlaubt **Neue Version hochladen** und bei
Eingängen die **Empfangsbestätigung**. Bei GoBD-Dokumenten weist die Seite
darauf hin, dass bestehende Versionen unveränderlich sind. Eine Vorschau (Auge)
gibt es für PDF, PNG, JPEG, GIF, WebP, Excel-Tabellen (`.xlsx`), Text und
Markdown; andere Formate laden Sie herunter. Von sehr langen Texten und Tabellen
zeigt die Vorschau nur den Anfang.

### Freigeben an Mandanten

Pro Dokument (Schalter in der Zeile) oder als Mehrfach-Aktion. Nur
Dokumente, die einem Mandanten zugeordnet sind, lassen sich freigeben —
kanzlei-interne Dateien nicht. Jede Freigabe und jeder Entzug wird im
Prüfprotokoll festgehalten. Enthält die Auswahl schon freigegebene Dokumente,
bleibt deren Freigabe mit Zeit und Person unverändert.

Das PDF zu einer Steuererklärung oder einem Bescheid braucht eine eigene
Freigabe. Unter **Steuer** im Mandantenportal erscheint der PDF-Link erst, wenn
das Dokument freigegeben und seine Virenprüfung abgeschlossen ist. Geben Sie
eine Erklärung frei, deren PDF im Portal nicht abrufbar ist, nennt die Konsole
den Grund.

### Vertrauliche Dokumente der Kanzlei

Dokumente unter „Kanzlei-intern“ sehen und bestätigen alle Mitarbeitenden. Admin und
Partner können einzelne als **vertraulich** kennzeichnen: beim Hochladen über
„Vertraulich“ oder später über das Schloss in der Dokumentzeile. Danach sehen das
Dokument nur noch Admin und Partner, auch in Suche und Download.

- Beim Aufheben fragt TaxTronik nach, weil danach wieder alle das Dokument sehen.
- Dokumente, die schon vorhanden sind, tragen kein Kennzeichen. Das gilt auch für den
  Datei-Typ „Personal“; prüfen Sie Ihren Bestand einmal.
- Ordner lassen sich nicht kennzeichnen. Den Namen eines Ordners sehen alle.
- Bei Mandantendokumenten gibt es das Kennzeichen nicht. Dort entscheidet, wer den
  Mandanten sehen darf.
- Auch Anhänge einer Wiedervorlage lassen sich nicht kennzeichnen; die Beteiligten
  fänden sie sonst nicht mehr.
- Dateien aus Wissensartikeln lassen sich erst kennzeichnen, wenn der Artikel gelöscht
  ist, denn den Artikel lesen alle.
- Löschen macht ein Dokument nicht vertraulich: Aus dem Papierkorb können es alle
  wiederherstellen. Kennzeichnen Sie es vorher.
- Dateien, die Sie in die Liste ziehen, sind zunächst nicht vertraulich. Nutzen Sie
  „Hochladen“, wenn die anderen sie gar nicht erst sehen sollen.

### Löschen und Papierkorb

„Löschen" blendet ein Dokument aus (Papierkorb-Ansicht über den Filter
„Gelöschte anzeigen"), die Datei bleibt unter dem konfigurierten Object-Lock
aufbewahrt und ist wiederherstellbar. Ein endgültiges Vernichten gibt es nur
im gesetzlich geregelten GwG-Verfahren (Abschnitt 4).

## 3. Datei-Typen verwalten (Administration)

Unter **Administration → Datei-Typen & Schutzstufen**: Sieben Kern-Typen
sind fest vorgegeben (nicht änderbar). Eigene Typen können angelegt werden;
die Schutzstufe wird **bei der Anlage** festgelegt und ist danach bewusst
unveränderbar. Typen mit vorhandenen Dokumenten lassen sich nicht löschen —
stattdessen deaktivieren.

## 4. GwG-Pflichtvernichtung (Administration)

GwG-Unterlagen müssen nach Fristablauf vernichtet werden (§ 8 Abs. 4 GwG).
TaxTronik vernichtet **nie automatisch**: Unter **Administration →
GwG-Pflichtlöschung** erscheinen fällige Belege als Prüfliste;
Administratoren erhalten zusätzlich eine Benachrichtigung. Die Vernichtung
wird je Beleg ausdrücklich bestätigt, entfernt alle Dateiversionen
endgültig und wird im Prüfprotokoll nachgewiesen.

Prüfliste und Zähler auf der Administrationsseite zeigen die für Sie
sichtbaren löschreifen Belege und Aufzeichnungen. Die Benachrichtigung
„GwG-Löschprüfung“ zählt alle löschreifen Einträge der Kanzlei und kann
deshalb höher sein; Belege, die die Prüfliste nicht anzeigen kann
(Übergabe-Archive, deren Quelldokumente nicht mehr vollständig sind oder deren
Mandant anonymisiert ist), nennt sie gesondert.

Fällig ist ein Beleg erst, wenn auch sein Aufbewahrungsende erreicht ist. War
ein GwG-Beleg (ältere Bestände) als Nachweis im Tax-CMS verknüpft, gilt er
zugleich als steuerliche Unterlage; er erscheint erst nach Ablauf beider
Fristen in der Prüfliste (Tax-CMS-Handbuch, „Nachweise“).

## 5. Häufige Meldungen

| Meldung/Situation                                    | Bedeutung                                                        | Was tun                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| „Die Datei wurde vom Virenscanner abgewiesen."       | Virenscan-Treffer; Datei wurde nicht gespeichert                 | Quelle prüfen; Datei nicht erneut hochladen         |
| „Der Virenscan ist derzeit nicht verfügbar."         | Virenscanner nicht erreichbar (Annahme im Zweifel verweigert)    | später erneut versuchen; Administration informieren |
| „Die Datei ist zu groß."                             | Größenlimit überschritten (25 MiB bzw. 10 MiB)                   | Datei verkleinern/aufteilen                         |
| „Der Server nimmt gerade keine weiteren Uploads an." | zu viele Uploads gleichzeitig; Datei wurde nicht gespeichert     | kurz warten und erneut hochladen                    |
| „Keine Bestätigung vom Server."                      | Verbindung während des Uploads abgebrochen; Ausgang offen        | zuerst nachsehen, ob die Datei bereits abgelegt ist |
| „Gleichzeitiger Upload … erneut versuchen"           | zwei neue Versionen gleichzeitig hochgeladen                     | erneut hochladen                                    |
| „Herabstufung nicht möglich"                         | Schutzstufe kann nur erhöht werden                               | ggf. neuen Typ mit höherer Stufe wählen             |
| ZIP-Download abgelehnt (zu groß/ausgelastet)         | Auswahl überschreitet das Limit oder es laufen bereits Downloads | Auswahl verkleinern bzw. kurz warten                |

## 6. Dokumente im Mandanten-Portal

Mandanten sehen unter **Dokumente** ausschließlich die für sie
freigegebenen Unterlagen (Titel, Typ, Größe, Datum) und können sie ansehen
bzw. herunterladen. Eigene Dateien laden Mandanten — sofern die Kanzlei die
Funktion aktiviert hat — direkt hoch oder als Antwort auf eine Anforderung.
Bis zum Ergebnis des Virenscans steht die Datei auf „Virenprüfung läuft“,
meist wenige Sekunden; so lange kann sie niemand öffnen oder übernehmen. Eine
befallene Datei wird gelöscht und als abgewiesen angezeigt. Eine Versionshistorie ist im
Portal nicht sichtbar; es zählt immer der aktuelle Stand.
