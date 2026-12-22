# Wiedervorlagen als Tickets

Wiedervorlagen bündeln Aufgaben, Recherchen und Rückfragen in einem eigenen
Vorgang. Jede Wiedervorlage hat innerhalb der Kanzlei eine dauerhafte Nummer
wie **#123**. Ein Arbeitsschritt ist dafür keine Voraussetzung. Der
Mandantenbezug ist optional; Fälligkeit, Titel und Zuständigkeit bleiben Teil
der Aufgabe. Ohne ausdrückliche Zuweisung übernimmt die anlegende Person.

Deaktivierte Personen bleiben an bisherigen Tickets sichtbar, lassen sich aber
nicht mehr zuweisen. Beim Ändern der Zuständigen nennt das Formular sie als
Hinweis. **Klonen** übernimmt nur Personen, die noch zugewiesen werden können,
sonst die anlegende Person.

## Aufgaben finden

Unter **Wiedervorlagen** stehen die Sichten **An mich**, **Von mir** und
**Alle zugänglichen** bereit. „Von mir“ enthält alle selbst erstellten Tickets.
Die Zustände **Offen**, **Erledigt** und **Archiv** werden getrennt gefiltert.
Die Suche findet Titel und Ticketnummern; weitere Ergebnisse sind über die
Seitennavigation erreichbar.

Ein Link auf `/staff/reminders/123` öffnet Ticket #123 der angemeldeten Kanzlei.
Bestehende Links mit der langen technischen ID funktionieren weiterhin.
Nummern werden nicht umbenannt oder für andere Tickets wiederverwendet.

## Zusammenhänge und Rückfragen

Eine Rückfrage gehört als Kommentar in die bestehende Unterhaltung. Mit
**#123** in einer neuen Beschreibung oder einem Kommentar wird ein lesbares
Ticket automatisch verlinkt. Am erwähnten Ticket erscheint ein Rückverweis.
Mehrere Erwähnungen desselben Tickets erzeugen einen gemeinsamen Zusammenhang.
Die Verknüpfung bleibt nach Erledigung und Archivierung bestehen.

Die Unterhaltung zeigt die neuesten 200 Kommentare chronologisch; ältere
Kommentare sind über die Seitennavigation erreichbar. Anhänge besitzen eine
eigene Seitennavigation mit 50 Dateien je Seite. Ein neuer Kommentar oder
Upload führt zur jeweils neuesten Seite.

Nur tatsächlich vorhandene und zum Zeitpunkt der Erwähnung zugängliche Ziele
werden verknüpft. URL-Fragmente, führende Nullen und Texte wie `#123abc` gelten
nicht als Ticketverweise. Frühere Freitexte werden nicht nachträglich als
Ticket-Erwähnungen umgedeutet. Für eine eigenständige Folgeaufgabe lässt sich
ein neues verknüpftes Ticket erstellen. Vorhandene Vorgänger und Folgetickets
bleiben erreichbar.

Rechercheherkunft, Telefonnotizen und vorhandene Anhänge bleiben am Vorgang.
Neue Recherchedelegationen speichern die Herkunft unabhängig von der aktuell
zuständigen Wiedervorlage einer Markierung. Bei Bestandsdaten ergänzt die
Migration nur eine eindeutig verknüpfte Rechercheherkunft; sie errät keine
früheren Zusammenhänge aus Notiztexten.

## Erledigung und Archiv

Erledigen dokumentiert den Arbeitsabschluss. Ein Rechercheergebnis und seine
fachliche Prüfung bleiben eigene Schritte. Archivieren erteilt keine
fachliche Freigabe und ersetzt keine Fristenkontrolle.

Die anlegende Person sowie Admin und Partner können erledigte Tickets
archivieren. Im Archiv bleiben Nummer, Unterhaltung, Anhänge und Verweise
lesbar. Kommentare, Zuweisungen und neue Anhänge sind dort gesperrt.
**Wiederherstellen** stellt das Ticket als erledigt wieder her; erst
**Zurückholen** macht daraus erneut eine offene Aufgabe.

Archivierung entfernt keine Daten. Die getrennten Regeln zur Aufbewahrung,
Anonymisierung und berechtigten Löschung gelten weiterhin. Das Ticketarchiv
ist kein unveränderbarer Dokumentensnapshot; Dokumentversionen und fachliche
Archivierungen folgen ihren jeweiligen Modulen.

## Sichtbarkeit

Eine Ticketnummer oder Verknüpfung erteilt keine Berechtigung. Bei jedem
Aufruf gelten die aktuellen Mandantenrechte; interne Aufgaben sind für
Beteiligte sowie Admin und Partner sichtbar. Nicht zugängliche verwandte
Tickets erscheinen weder mit Titel noch als versteckte Trefferzahl.

Fachkatalog: `REMINDER-TICKET-001` (ungeprüfter Produktentwurf).
