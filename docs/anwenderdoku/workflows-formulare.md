# Workflows, Anforderungen und Formulare

Workflows strukturieren kanzleiinterne und mandantengerichtete Abläufe. Das
Workflow- und das Formularmodul sind getrennt tenantweise aktivierbar; der
jeweils deaktivierte Funktionsbereich ist auch über direkte URLs und
Server-Actions nicht nutzbar. n8n ist eine optionale Integrations- und
Kommunikationsschicht, nicht die Quelle für fachlich zwingende Kernkontrollen.

## 1. Workflow-Vorlagen

Unter **Workflows → Vorlagen** verwalten berechtigte Mitarbeiter wiederholbare
Abläufe. Eine Vorlage enthält geordnete Schritte, zum Beispiel:

- interne Aufgabe,
- Dokument-Upload,
- Mandantenanforderung,
- Mandantenformular,
- E-Mail,
- gesicherten n8n-Trigger.

Vorlagen mit bestehenden Instanzen werden nicht rückwirkend still umgebaut.
Nicht mehr benötigte Vorlagen sollten deaktiviert statt gelöscht werden.

Schritte können eine Anforderungs-, E-Mail- oder Formularvorlage verwenden.
Eine solche Vorlage lässt sich erst löschen, wenn weder eine Workflow-Vorlage
noch ein offener Schritt sie braucht. Ist sie deaktiviert, meldet das
**Anstoßen** das und sendet nichts.

## 2. Instanzen und Ausführung

Eine Instanz wird im Mandantenprofil gestartet und ist zusätzlich in der
globalen Workflow-Übersicht sichtbar. Schritte dürfen nur einmal fachlich
beansprucht werden; Doppelklicks oder parallele Browserfenster erzeugen keine
zweiten Anforderungen/Formulare. Bei einem technischen Fehler bleibt ein
wiederholbarer Zustand sichtbar.

Aufgaben werden direkt abgehakt. Alle anderen Schritte lassen sich erst
abhaken, wenn sie ausgeführt sind, also etwa ein Dokument hochgeladen oder eine
Anforderung erzeugt ist. Arbeitskorb und **Mein Tag** zeigen für noch nicht
ausgeführte Schritte deshalb keinen Haken; der Link führt zum Workflow. Ist ein
Schritt nicht mehr nötig, schließt ihn **Ohne Ausführung erledigen** mit einer
Begründung ab. Abhaken und Zurücksetzen stehen im Audit-Log.

Anforderungs- und Formularschritte benachrichtigen den Mandanten per E-Mail wie
eine manuell angelegte Anforderung.

Eine Fälligkeit wird mit Enter oder beim Verlassen des Felds gespeichert,
Escape verwirft die Eingabe. Als überfällig gilt ein Schritt ab dem Tag nach
der Fälligkeit. Ohne Auswahl ist die Person zuständig, die den Schritt anlegt.

Mitglieder, Bearbeiter und Übergabe-Empfänger müssen den Mandanten nach der
konfigurierten Zugriffspolicy öffnen dürfen. Im Modus **Offen** können Aufgaben
spontan jedem aktiven Kanzleimitarbeiter übertragen werden; **Eingeschränkt**
und das Vertraulich-Flag begrenzen auf Admin/Partner und zuständige
Mitarbeiter. Diese Grenze gilt auch bei nachträglicher Zuweisung.

E-Mail-Schritte führen den Versandstatus je Empfänger. Ein Retry überspringt
Kontakte, deren erfolgreiche SMTP-Übergabe bereits dauerhaft als versandt
gespeichert ist. Ist der Ausgang unklar, etwa nach einem Verbindungsabbruch,
nennt der Schritt die betroffenen Adressen. TaxTronik sendet dann nicht von
selbst erneut, weil die E-Mail bereits angekommen sein kann; **Erneut senden**
fragt vorher nach. Die SMTP-Annahme ist keine Bestätigung der endgültigen
Zustellung. Ein n8n-Trigger gilt erst als
abgeschlossen, wenn sein Outbox-Ereignis dauerhaft gespeichert **und einer
zustellbaren Route übergeben** wurde. `UNROUTED`, `SKIPPED` und technische
Schreibfehler lassen den Workflow-Schritt offen. Ist die Route danach
eingerichtet oder aktiviert, sendet erneutes **Anstoßen** das Ereignis mit den
dann gültigen Routen; ein bereits versuchtes Ereignis geht nicht noch einmal
hinaus.

Auch andere Schritte können ein n8n-Event auslösen. Bei Aufgaben und
Dokument-Schritten geht es mit dem Abhaken hinaus, bei Anforderung, Formular und
E-Mail mit dem Anstoßen, je Schritt höchstens einmal. **Ohne Ausführung
erledigen** sendet nichts. Eine Aufgabe bleibt erledigt, auch wenn n8n gerade
nicht erreichbar ist.

## 3. Anforderungen und Kommentare

Mandantenanforderungen erscheinen im Portal, solange eine Antwort benötigt
wird. Textantwort, Dokumentantwort oder verknüpfte Formularabgabe setzen den
mandantenseitigen Vorgang auf **Beantwortet**. Damit enden Portalhinweise und
Überfälligkeits-Erinnerungen für die offene Antwort.

Gehört zur Anforderung ein Formular, bleibt sie offen, bis der Mandant es
abgesendet hat. Textantworten und Dateien davor gelten als Rückfrage oder
Ergänzung. Über Antworten und abgesendete Formulare benachrichtigt TaxTronik die
Person, die die Anforderung angelegt hat, ersatzweise die Zuständigen des Mandanten
oder die Kanzleileitung. Schließen Sie die Anforderung oder öffnen Sie sie wieder,
sind diese Hinweise und der auf eine abgewiesene Datei erledigt. Ist das Modul
Formulare ausgeschaltet, sieht der Mandant das Formular nicht; seine Nachricht
beantwortet dann die Anforderung.

Der Status **Beantwortet** beendet nicht die interne Zusammenarbeit:
Kanzleimitarbeiter können danach weiterhin Kommentare, Prüfhinweise und
Nacharbeiten erfassen. Ein bewusster interner Abschluss setzt den Vorgang auf
**Geschlossen** und beendet den Statusablauf sowie die mandantenseitige
Kommunikation. Kanzleiinterne Kommentare und spätere Nachträge bleiben auch bei
**Geschlossen** oder **Storniert** möglich und werden nicht automatisch an den
Mandanten veröffentlicht.

Beantwortete oder geschlossene Anforderungen können Mitarbeiter in der
Detailansicht über **Anforderung wieder öffnen** auditierbar auf **Offen**
zurücksetzen. Stornierte Anforderungen bleiben terminal. Ein noch nicht
abgesendetes verknüpftes Formular wird dann wieder freigegeben. Bereits
übermittelte oder geprüfte Formulare bleiben unveränderlich.

Weist die Virenprüfung eine Datei der Antwort oder des Formulars ab, bleibt die
Anforderung **Beantwortet** und Sie erhalten einen Hinweis. Der Mandant liest im
Portal, dass die Datei nicht ankam und Sie sich melden, falls sie noch einmal
gebraucht wird. Soll er sie neu schicken, öffnen Sie die Anforderung wieder.

## 4. Formularvorlagen und Versand

Unter **Formular-Vorlagen** erstellt die Kanzlei strukturierte Formulare mit
Pflicht-/Optionalfeldern, Auswahlfeldern, Hinweisen und Datei-Feldern. Nur
aktive Vorlagen können neu versandt werden. Im Mandantenprofil wird eine
Submission erzeugt und mit der zugehörigen Anforderung verknüpft.

Mindest- und Höchstwerte prüft TaxTronik beim Speichern der Vorlage: bei
Zahlen und Beträgen als Zahl in deutscher Schreibweise (z. B. „1.500,50“), bei
Datumsfeldern als Datum. Unlesbare Grenzen und ein Minimum über dem Maximum
werden mit dem Namen des Feldes abgewiesen. Ältere Vorlagen mit solchen Grenzen
lassen sich erst nach einer Korrektur wieder zuweisen. Die Optionen eines
Auswahlfelds stehen zeilenweise im Textfeld. Eine Vorlage ohne Felder lässt sich
nicht zuweisen.

Mandanten sehen offene Formulare unter **Formulare**. Draft und Abgabe prüfen
serverseitig Feldtyp, Format, Zahlen-/Datumsgrenzen, freigegebene Optionen und
Dateireferenzen; beim Absenden zusätzlich sämtliche Pflichtfelder. Sobald die
zugehörige Anforderung beantwortet, geschlossen oder storniert ist, sind Draft,
Abgabe und weitere Datei-Uploads gesperrt. Eine bereits übermittelte Submission
kann nicht ein zweites Mal denselben fachlichen Abschluss auslösen. Als geprüft
markieren lässt sich nur ein eingereichtes Formular, und zwar in dem Stand, den
die Seite zeigt. Nach einer neuen Einreichung muss sie vorher neu geladen werden.
Haben zwei Kontakte des Mandanten dasselbe Formular offen, überschreibt keiner die
Angaben des anderen: Der zweite erhält einen Hinweis und lädt die Seite neu.
Datei-Felder
unterliegen einem Größenlimit, einer Magic-Byte-Typerkennung und dem
Virenscan. Einen hochgeladenen Beleg
kann der Mandant im Wizard vor der Abgabe wieder verwerfen; nach Abgabe oder
Sperre der zugehörigen Anforderung ist das nicht mehr möglich.

## 5. Fehlerbehandlung

- Eine Fehlermeldung nicht durch wiederholtes schnelles Klicken umgehen.
- Bei „läuft bereits" den aktuellen Status neu laden.
- Bei E-Mail-Teilfehlern nur die als offen ausgewiesenen Empfänger erneut
  zustellen lassen. Bei unklarem Versand kann der Mandant die E-Mail bereits
  haben.
- n8n-Ausfälle über die Integrations-/Outbox-Ansicht bearbeiten; ein als offen
  angezeigter Trigger wurde nicht als Erfolg verbucht.
