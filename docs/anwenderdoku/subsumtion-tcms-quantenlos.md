# Subsumtion, TCMS und Quantenlos

TaxTronik unterstützt ein Tax Compliance Management System, ersetzt aber weder
die Organisation der Kanzlei noch eine unabhängige IDW-Prüfung. Das Risk-Modul
benötigt sowohl die tenantseitige Aktivierung als auch eine konfigurierte
on-premises Risk Engine.

## 1. Sachverhalt und Analyse

Im Mandantenprofil wird ein Sachverhalt direkt erfasst oder aus PDF, DOCX oder
einem vorhandenen Dokument übernommen. Vor der Analyse sind Mandant,
Textvollständigkeit und Dokumentversion zu prüfen.

Aus einem vorhandenen Mandanten-Dokument übernimmt TaxTronik den Text nur aus
der neuesten Fassung, deren Virenprüfung sauber abgeschlossen ist – dieselbe
Freigabe wie beim Herunterladen und in der Vorschau. Läuft die Prüfung noch,
erscheint „Die Virenprüfung dieses Dokuments läuft noch. Bitte versuchen Sie
es später erneut.“ Eine Fassung, die die Virenprüfung nicht freigegeben hat,
wird weder gelesen noch ausgewertet; die Abweisung steht im Prüfprotokoll
(„Dokumenttext-Übernahme abgewiesen (Virenprüfung)“). Die übernommene Datei
wird außerdem gegen Größe und Prüfsumme der gespeicherten Fassung geprüft.

Die Analyse ist zweistufig:

1. deterministische Wortlaut-, Muster- und Triggerprüfung,
2. optionale asynchrone Embedding-/LLM-Vertiefung.

Ein fehlgeschlagener KI-Lauf wird als Fehler angezeigt und kann wiederholt
werden. KI-Markierungen sind Vorschläge; sie werden nicht automatisch als
fachliche Entscheidung übernommen.

## 2. Governance-Matrix und Zusammenarbeit

Jede Markierung kann mit Normankern, Risikoart, Schadensintensität,
Wahrscheinlichkeit, Kontrolle, Verantwortlichem, Prüfstatus und Notiz
angereichert werden. Eigene Beratermarkierungen bleiben von einer erneuten
Engine-Analyse erhalten.

Delegationen erzeugen interne Wiedervorlagen. Rechercheaufträge an n8n zeigen
vor dem Versand eine editierbare Anonymisierungsvorschau; das Mapping von
Platzhaltern zu Originalwerten bleibt in der Kanzlei. Ergebnisse werden über
gescopte, tenantgebundene Callback-Zugänge zurückgeführt.

Prompt-Vorlagen gelten kanzleiweit und lassen sich im Recherche-Dialog anlegen.
Löschen kann eine Vorlage, wer sie angelegt hat, sonst Admin oder Partner.

Ersetzt werden die zum Mandanten erfassten Personen, Adressen und Kennnummern,
auch gebeugt oder anders gruppiert. Einzeln stehende Namensteile sowie erkannte
Beträge, Datumsangaben, Telefon- und Kennnummern Dritter hebt die Vorschau zur
Prüfung hervor. Namen, die nicht zum Mandanten erfasst sind, erkennt sie nicht.
Rechtsfrage, Normanker und Governance-Typ gehen zusätzlich als eigene Felder an
n8n und stehen deshalb einzeln in der Vorschau. Eine Schwärzung wirkt nur in dem
Feld, in dem sie vorgenommen wurde.

Die Vorschau ist derzeit nicht serverseitig durch Token oder Hash an den
Versand gebunden. Text, Rechtsfrage, Auftrag, Normanker und Governance-Typ
werden mit einem gemeinsamen Platzhalternamensraum reduziert; verschiedene
Originalwerte überschreiben dabei keine bereits vergebenen Platzhalter.
Nach Änderungen an Quelle oder Stammdaten muss die Vorschau erneut erstellt
werden. Sämtliche Felder und die spätere Rückzuordnung sind manuell zu prüfen; die Funktion
gewährleistet keine vollständige Anonymisierung oder zulässige Offenbarung.

### Vertrauliche Subsumtionen

Admins, Partner und die am Mandanten zuständigen Berufsträger und
Hauptbearbeiter können eine Subsumtion als vertraulich kennzeichnen. Danach gilt:

- Wer nur eine Markierung oder deren Wiedervorlage zugewiesen bekam, sieht diese
  Textstelle unter dem Titel „Vertrauliche Subsumtion“, aber kein Aktenregal.
- Alle anderen finden weder die Subsumtion noch die Dokumente ihres Aktenregals,
  auch nicht in der Dokumentenliste und der Suche. Die Zeitleiste zeigt nur, dass
  es eine vertrauliche Subsumtion gibt.
- Wiedervorlagen aus Delegationen und Stichproben nennen weder Begriff, Zitat
  noch Titel. Beim Kennzeichnen werden vorhandene entsprechend bereinigt; ein
  Aufheben stellt sie nicht wieder her.

Selbst geschriebene Texte in Wiedervorlagen und Workflows prüft TaxTronik nicht.
Den Zusatz einer Delegation sehen alle mit Zugriff auf den Mandanten. Ein
Dokument, aus dem der Sachverhalt übernommen wurde, bleibt in der Mandantenakte
sichtbar.

## 3. Export und Archivierung

Berichte können als DOCX/PDF erzeugt werden. Vor dem Export wird ausgewählt,
welche Markierungen und Herkunftsarten enthalten sind. Ein archivierter
Snapshot ist schreibgeschützt; spätere fachliche Änderungen erfordern eine
neue Version statt einer stillen Überschreibung.

## 4. Quantenlos

Unter **Administration → Quantenlos** kann eine blinde Stichprobe aus einem
vorher festgelegten Zeitraum und Rahmen gezogen werden. Unterstützt werden
Subsumtions- und Audit-Rahmen sowie die Backends QPU, Simulator und CSPRNG.
QPU-Jobs können asynchron warten und werden später explizit abgeholt.

Der Rahmen wird vor der Ziehung über ein Commitment gebunden. Nachweis,
Rahmen, Backend-Metadaten und gezogene IDs werden im manipulationsgeschützten
Audit-Ereignis gespeichert. **Nachweis prüfen** validiert diesen gespeicherten
Nachweis gegen den damals gebundenen Rahmen; es findet keine neue Ziehung statt.
Die Liste der Ziehungen liest eine eigene, unveränderliche Tabelle, die beim
Speichern des Audit-Ereignisses automatisch mitgeschrieben wird; geprüft wird
weiterhin gegen das Audit-Ereignis. Sie zeigt zehn Ziehungen je Seite.

Der Nachweis belegt nicht:

- dass die Grundgesamtheit vollständig war,
- dass Stichprobengröße oder Zeitraum fachlich angemessen waren,
- dass eine QPU allein eine rechtliche Prüfungsanforderung erfüllt,
- dass ausgewählte Fälle ohne menschliche Nachschau korrekt sind.

Diese Festlegungen und die Nachschau bleiben Aufgabe des verantwortlichen
Berufsträgers.
