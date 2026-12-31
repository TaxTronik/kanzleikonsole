# ADR 0024 — Lesedienst: fremde Dateien in einem eigenen Dienst auswerten

**Status**: Vorschlag, von der Kanzlei noch zu bestätigen (Grenzen, Reichweite)
**Datum**: 2026-12-28
**Kontext**: Mandanten, Absender von Mails und DATEV liefern Dateien, die TaxTronik
auswerten muss: BWA als XLSX, PDF und DOCX für Sachverhalte, Belege und Ausweise als PDF,
Mails samt Anhängen. Die Parser liefen in der Web-Anwendung und im Worker, neben
Datenbankzugang, Verschlüsselungsschlüsseln und dem Weg ins Internet. Eine Lücke in einem
Parser hätte all das erreicht. Zuerst rechneten sie im Hauptthread und hielten die
Anwendung für alle an; seit Etappe 1 liefen die größten in Worker-Threads, mit eigenem
Heap, aber im selben Prozess und mit denselben Rechten.

## Entscheidung

1. **Fremde Dateien öffnet nur der Dienst `lesedienst`** (`packages/lesedienst`), ein
   weiterer Einstieg im Worker-Image. Er hat keine Umgebungswerte aus `.env`, keine
   Volumes, keine Capabilities, ein schreibgeschütztes Dateisystem und nur zwei interne
   Netze, eines mit App und Worker, eines mit dem Portal.
2. **Je Datei ein Prozess.** Der Dienst selbst liest keine Datei; er reicht sie an einen
   Prozess ohne Umgebungsvariablen weiter und beendet ihn bei Fristablauf oder zu viel
   Speicher mit SIGKILL. Danach ist alles weg, was die Datei angerichtet haben kann.
3. **Schmales Protokoll:** sieben Aufträge, je mit Größe, Frist und Speicher
   (`protokoll.ts`). Die Antwort gilt als fremd; der Client prüft sie gegen ein festes
   Schema. Fachliches, etwa die Deutung einer BWA, bleibt in der Anwendung.
4. **Kein Ersatz bei Ausfall.** Niemand liest dann selbst. Die Datei gilt als nicht
   gelesen, die Oberfläche sagt das, und wo ein Hintergrundlauf dahintersteht, holt er es
   nach. „Nicht lesbar“ (Urteil über die Datei) und „gestört“ (neuer Versuch) bleiben
   getrennt. Stürzt der Leserprozess an einer Datei ab, ist das ein Urteil über sie; sonst
   hielte eine solche Mail ihr Postfach für immer an.
5. **`/api/health` kennt den Dienst nicht.** Sonst nähme ein Ausfall die ganze Anwendung
   aus dem Betrieb. Ihn melden `/api/health/detail`, die Integrationsseite, `health-alert`,
   `doctor` und die Prüfung nach einem Deploy.

`parser-grenze.test.ts` hält fest, welche Quellen einen Parser einbinden dürfen; das
Build-Skript der Web-App bricht ab, wenn `mailparser`, `mammoth` oder `unpdf` im Paket
liegen.

## Grenzen (Vorschlag)

| Auftrag        | Eingabe | Frist | Speicher | Verwendung                                 |
| -------------- | ------- | ----- | -------- | ------------------------------------------ |
| `tabelle`      | 26 MiB  | 30 s  | 768 MB   | DATEV-BWA; 10.000 Zeilen, 100.000 Zellen   |
| `pdf-text`     | 26 MiB  | 30 s  | 512 MB   | Sachverhalt aus PDF                        |
| `docx-html`    | 26 MiB  | 30 s  | 512 MB   | Sachverhalt aus DOCX                       |
| `pdf-seiten`   | 26 MiB  | 30 s  | 512 MB   | Seitenzahl von Ausweis-PDF                 |
| `pdf-pruefung` | 26 MiB  | 10 s  | 256 MB   | PDF-Anhang verschlüsselt oder beschädigt?  |
| `beleg`        | 52 MiB  | 30 s  | 768 MB   | Originalbeleg und Ergänzung; 200 Seiten    |
| `nachricht`    | 26 MiB  | 30 s  | 512 MB   | Mail zerlegen; 50 Anhänge, 256.000 Zeichen |

Drei Dateien zugleich, aus dem Netz der Kanzlei und dem des Portals höchstens je zwei. Je Netz
warten acht bis zu zehn Sekunden, weitere weist der Dienst sofort ab. Der Container bekommt
2,5 GB, drei Kerne und 128 Prozesse.

## Messwerte

Node 24.24.0, Median, Rechner mit weiterer Last; Dienst aus dem gebauten Image mit den
Grenzen aus Compose. „Stillstand“: längste Zeit, in der der Webprozess nichts anderes tat.

| DATEV-BWA                        | Weg            | Dauer | Stillstand (Median, höchster) |
| -------------------------------- | -------------- | ----- | ----------------------------- |
| 4,5 MiB, 420 Beträge             | Hauptthread    | 1,2 s | 1.220 ms, 1.451 ms            |
|                                  | Worker-Thread  | 1,7 s | 7 ms, 16 ms                   |
|                                  | **Lesedienst** | 1,8 s | **5 ms, 36 ms**               |
| 9.900 Positionen, 69.300 Beträge | Hauptthread    | 0,4 s | 393 ms, 538 ms                |
|                                  | Worker-Thread  | 0,9 s | 79 ms, 112 ms                 |
|                                  | **Lesedienst** | 0,7 s | 80 ms, 125 ms                 |

Die zweite Mappe liegt nahe an der Obergrenze des Protokolls; eine echte BWA hat unter
hundert Positionen. Den Stillstand verursacht dort das Prüfen der Antwort.

Eine kleine PDF oder Mail braucht rund 0,3 s, fast ganz für den Start des Prozesses, eine
PDF mit 150 Seiten 1,3 s, eine Mail von 20 MiB 0,9 s. Ein Postfachabruf mit vier Minuten
Zeit schafft damit rund 750 Mails; vorher bremste nur die Datenbank. Der Container belegte
über alle Messungen höchstens 410 MiB, im Leerlauf sind es rund 30 MiB.

## Konsequenzen

- Ein Fehler in einem Parser erreicht weder Datenbank noch Schlüssel noch Internet. Er
  erreicht die Datei, die Antwort dazu und den Dienst selbst.
- Der Dienst ist Pflichtbestandteil. Ohne ihn fehlen BWA-Import, Textübernahme,
  zusammengeführte Belege und der Postfachabruf; der Rest läuft.
- Lokal startet `pnpm dev` ihn mit. Tests starten ihn mit `mitLesedienst()` selbst und
  brauchen kein Compose.
- Der Name ähnelt dem KI-Lesedienst von fibu (`FIBU_LESEDIENST`), der Belege per Modell
  ausliest. Beide haben nichts miteinander zu tun.

## Bekannte Grenzen

- App und Worker teilen das Netz mit dem Dienst. Ein übernommener Dienst könnte die App
  ohne Anmeldung ansprechen wie jeder Besucher, mehr nicht.
- Der Dienst verlangt kein Token: Ihn erreichen nur App, Worker und Portal, und er gibt nur
  zurück, was der Aufrufer geschickt hat. Ein Token wäre das einzige Geheimnis in seinem
  Container.
- Leserprozess und Dienst laufen unter demselben Benutzer. Ein übernommener Leser könnte
  den Dienst stören und Dateien sehen, die gleichzeitig gelesen werden.
- Weiter in der Anwendung bleiben: Parser für eigene Dateien (ZUGFeRD-PDF, erzeugte
  DOCX), Sanktionslisten und RSS (Quelle fest hinterlegt), CSV (reiner Text), die
  Vorschau im Browser des Betrachters und Kopfzeilen des IMAP-Abrufs. Die PDF-Leser im
  übernommenen TaxOne-Kern rufen weder App noch Worker auf.

## Alternativen verworfen

- **Worker-Threads behalten:** schützen vor Stillstand, nicht vor einem übernommenen
  Parser; Speicher zählt für den ganzen Prozess.
- **Kindprozess im Web-Container:** erreichte weiter Netze und Dateien der Anwendung.
- **Dauerhafte Leserprozesse:** sparten den Start von rund 0,3 s, aber eine Datei könnte
  die nächste sehen.
- **Warteschlange (BullMQ):** Redis hielte Dateien und Antworten vor, und der Dienst
  bräuchte Zugang zu Redis.
