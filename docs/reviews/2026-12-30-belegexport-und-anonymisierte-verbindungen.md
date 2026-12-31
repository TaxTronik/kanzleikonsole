# Belegexport und Verbindungen zu anonymisierten Mandanten (30. Dezember 2026)

- Anlass: zwei Restpunkte aus der Prüfung der Portalgrenze ([ADR 0027](../adr/0027-portal-eigener-prozess.md)) und der
  Workflow-Abhängigkeiten.
- Ausgangsstand: `8f959188d`. Geprüfter Stand: `582c30eef`.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regeln: DOC-VERSION-IMMUTABILITY-001, ACCESS-TENANT-RLS-001, WORKFLOW-DEPENDENCY-001. Alle bleiben ungeprüfte Entwürfe.
- Gelesen: [Umbau, Etappe 2](2026-12-28-umbau-etappe-2.md) und die
  [Vollprüfung vom 21. Dezember](2026-12-21-vollpruefung.md) (M66 Papierkorb, N48 Zeitraum und Manifest des Belegexports).

## DATEV-Belegexport

**Ursache:** Der Export lud alle Belege im Zeitraum mit allen Spalten, bevor er etwas prüfte. Prisma bindet für die
Fassungen einen Wert je Beleg und bricht über 32.765 Belegen ab (P2029, HTTP 500). Eine Grenze für den Umfang der Titel gab
es nicht; 30.000 Titel zu 32.000 Zeichen beendeten den Kanzleiprozess. Beides kann ein übernommenes Portal hinterlassen.

- [x] **Anzahl und Umfang prüft die Datenbank vor dem Laden:** höchstens 40.000 Belege und 24 MiB Titel und Dateiangaben,
      sonst 413 mit dem Hinweis auf einen kürzeren Zeitraum, ohne Abrufnachweis. Gekürzt wird nie.
      **Nachweis:** „nimmt 40.000 Belege an, einen mehr nicht“ und „lehnt übergroße Angaben in … ab, ein Zeitraum ohne sie
      geht“ in `route-db.test.ts`. Mit der alten Route sind diese drei Fälle rot.
- [x] **Niemand verliert etwas:** Bisher war bei 32.765 Belegen Schluss, jetzt lädt der Export in Blöcken bis 40.000.
      **Nachweis:** Messung unten, Archiv und `index.csv` vollständig.
- [x] **Gleichzeitige Exporte:** Der Platz im Pool (vier) wird vor dem Laden belegt und bei jeder Ablehnung frei.
      **Nachweis:** „413 …“ und „429 zip_busy: nichts geladen“ in `route.test.ts`.
- [x] **Der Hinweis lässt sich befolgen:** Die Schaltfläche hatte keinen Zeitraum, ein Fehler erschien als JSON. Jetzt stehen
      zwei Datumsfelder daneben, und die Ablehnung ist eine lesbare Seite in einem eigenen Tab.
      **Nachweis:** `client-documents-block.test.tsx`, „zeigt eine Ablehnung im neuen Tab als lesbare Seite“ in
      `route.test.ts`.
- [x] **Ohne Zugriff auf den Mandanten** bleibt es bei 404, ohne Hinweis auf die Menge. **Nachweis:** `route-db.test.ts`.
- [x] M66 und N48 erneut geprüft: Papierkorb, Berliner Tagesgrenzen und Beträge in `route-db.test.ts` grün.
- [ ] **Der Tag eines Angriffs bleibt ohne Export**, wenn an ihm mehr als 40.000 Belege oder über 24 MiB Angaben liegen. Der
      kleinste Zeitraum ist ein Tag, und Belege im Papierkorb zählen mit, weil `manifest.txt` ihre Titel nennt. Alle anderen
      Tage gehen. Ausstehend: Entscheidung, ob das genügt.
- [ ] **Auskunftspaket eines Kontakts:** nicht Teil dieses Auftrags, siehe ADR 0027.
- [x] **Bedienprobe im Browser** für die Datumsfelder, den Download und die Fehlerseite.
      **Nachweis:** [Nachtrag](#nachtrag-30-dezember-2026-bedienprobe).

Gemessen mit der gebauten Kanzlei bei 2 GB, Grundlast rund 200 MB, S3-Ersatz mit 1 KB großen Dateien:

| Belege × Zeichen je Titel | gleichzeitig | vorher          | jetzt         |
| ------------------------- | ------------ | --------------- | ------------- |
| 32.765 × 60               | 1            | 200, 771 MB     | 200, 578 MB   |
| 32.765 × 500              | 1            | 200, 865 MB     | 200, 625 MB   |
| 40.000 × 60               | 1            | 500             | 200, 611 MB   |
| 40.000 × 60               | 4            | nicht gemessen  | 200, 1.083 MB |
| 40.000 × 640, ungünstig   | 4            | nicht gemessen  | 200, 1.522 MB |
| 40.001 × 60               | 1            | nicht gemessen  | 413 nach 2 s  |
| 30.000 × 32.000           | 1            | Prozess beendet | 413 nach 3 s  |

„Ungünstig“ sind Anführungszeichen mit einem kyrillischen Zeichen davor: Sie belegen im Speicher doppelt so viel, und
`index.csv` verdoppelt sie. Die Messungen „jetzt“ liefen mit einer Grenze von 32 MiB, die dieser Fall ausschöpft; festgelegt
sind mit Abstand 24 MiB. Solange `index.csv` als Text im Speicher lag, beendete er den Prozess; die Zeilen liegen jetzt als
Bytes außerhalb des JavaScript-Heaps (1.120 MB). Titel mit 500 Zeichen, dem Höchstwert der Oberfläche, passen für alle
32.765 Belege, die bisher gingen. Bei 32.765 × 60 stammt der Wert „jetzt“ von einem Zwischenstand mit denselben Abfragen.

## Verbindungen zu anonymisierten Mandanten

**Ursache:** Die Übersicht der Abhängigkeiten ließ Schritte anonymisierter Mandanten für alle weg, auch für die Leitung. Eine
Verbindung dorthin konnte niemand entfernen, und das Jahr des anderen Vorgangs blieb fest.

- [x] **Die Verbindung ist sichtbar und lässt sich entfernen:** eigener Abschnitt ohne Angabe zum anonymisierten Mandanten, in
      beiden Richtungen. Es sieht ihn, wer den Mandanten sehen dürfte.
      **Nachweis:** `abhaengigkeit-gesperrt-db.test.tsx`, 38 Fälle grün; mit dem alten Stand vier rot.
- [x] **Die Meldung beim Ändern des Jahres** stimmt ohne den Vorbehalt „solange dieser Mandant nicht anonymisiert ist“.
      **Nachweis:** ebenda und `dependencies-year.test.tsx`.

## Prüfung

Lokal mit echtem PostgreSQL 18:

| Prüfung                                                                   | Ergebnis                       |
| ------------------------------------------------------------------------- | ------------------------------ |
| Datenbanktests `packages/db`, Web, Worker                                 | 2.767, 2.690 und 417 bestanden |
| Unit-Tests Web, Worker und Pakete                                         | grün                           |
| `pnpm lint`, `docs:check`, `fachkatalog:check`, `fachkatalog:diff`, Typen | grün                           |

Die Datenbanktests liefen vollständig mit einer Grenze von 32 MiB, die Suite des Exports danach erneut mit 24 MiB. Die
gebaute Kanzlei lieferte das Formular in der Akte, leere Datumsfelder und die Fehlerseite wie vorgesehen (Abruf mit `curl`).
**Offen:** voller CI-Lauf mit E2E.

## Nachtrag 30. Dezember 2026: Bedienprobe

Produktionsbuild von `bf5665728` in Chromium (Playwright), Kanzlei, Worker und Object Store wie im Job `e2e-paranoid`.

- [x] **Export ohne Zeitraum:** Ein hochgeladener Beleg kommt mit `index.csv` und `manifest.txt` im ZIP an.
- [x] **Mehr als 40.000 Belege:** Der neue Tab nennt Grund und Ausweg, die Akte bleibt offen. Mit einem Zeitraum ohne diesen
      Tag kommt das ZIP.
- [x] **Behoben: Startdatum nach dem Enddatum.** Die Seite sagte nur „Bitte versuchen Sie es später erneut“. Jetzt nennt sie
      den Grund, ebenso bei einem ungültigen Datum. **Nachweis:** „weist … vor DB/Audit zurück und nennt den Grund“ in
      `route.test.ts`, ohne die Änderung vier Fälle rot.
- [x] **Verbindungen zu anonymisierten Mandanten:** Der Abschnitt zeigt beide Richtungen ohne Angabe zum anonymisierten
      Mandanten. Nach „Verbindung entfernen“ ist die Zeile weg.
- [x] Datumsfelder und Abschnitt auch bei 390 Pixeln Breite lesbar und bedienbar.

## Nachtrag 30. Dezember 2026: unabhängige Nachprüfung

Eine zweite Prüfung am Stand `582c30eef` bestätigte beide Behebungen, mit eigenem Image, 2 GB und bis zu vier gleichzeitigen
Exporten. Vier Funde, alle niedrig:

- [x] **Verborgene Belege zählten gegen die Person:** 15.000 eigene und 25.001 Lohnbelege ergaben 413 statt des Exports, und die
      Ablehnung verriet damit weitere Belege. Ursache: Die Grenze galt auch für die Liste, aus der sich die Anzahl der verborgenen
      Belege ergibt. Diese Anzahl bildet jetzt die Datenbank, geladen wird davon nichts.
      **Nachweis:** „zählt verborgene Belege nicht mit und verrät sie in der Ablehnung nicht“ in `route-db.test.ts`, vorher rot.
- [x] **Startdatum nach dem Enddatum:** siehe Bedienprobe oben.
- [x] **Ansprechpartner eines anonymisierten Vorgängers:** Personen ohne Zugriff sahen sie, die Leitung nicht. Ursache: Den Text
      für Personen ohne Zugriff bildet die Datenbank, und sie kannte die Ausnahme nicht. Betroffen waren auch die Meldung bei
      einem Kreis und der Hinweis zu einer wieder geöffneten Vorleistung, beide für alle.
      **Nachweis:** „sagt zu einem anonymisierten Mandanten nur das, auch nicht den Ansprechpartner“ in
      `abhaengigkeit-gesperrt-db.test.tsx`, vorher vier Fälle rot.
- [ ] **Vier gleichzeitige Exporte bei 0,6 CPU:** Die Transaktion überschreitet ihre 15 s (P2028), die Antwort ist 500. Bei
      40.000 Belegen betrifft es alle vier nach 22 s; einer allein gelingt (erstes Byte nach 13 s), ebenso alle vier mit einer
      CPU (nach 15 bis 16 s). Bei 32.765 Belegen scheitern jetzt alle vier nach 19 s, vorher drei von vieren nach 30 bis 35 s.
      Nicht geändert. Ausstehend: Entscheidung, ob eine so langsame Kanzlei unterstützt werden soll.
- [x] Aus der Nachprüfung übernommen: „verliert über Blockgrenzen und gleiche Zeitpunkte hinweg keinen Beleg“ (20.500 Belege
      mit gleichen Zeitstempeln, Papierkorb und abgewiesenen Dateien).
- [x] **Bedienprobe** am Produktionsbuild von `fd4d51692`: Die Seite nennt „Das Startdatum liegt nach dem Enddatum.“ Eine
      Mitarbeiterin ohne Zugriff sieht nur „Anonymisierter Mandant · nicht einsehbar“ und keinen Abschnitt zum Entfernen. Export
      und Ablehnung wie zuvor.

Stand `fd4d51692`, lokal: `packages/db` 2.768, Web 2.706 und Worker 418 Datenbanktests bestanden, dazu `17-expansion.spec.ts`
und die übrigen berührten Browsertests. Eine gefüllte Datenbank von `main` ließ sich aktualisieren. Offen bleibt der volle
CI-Lauf mit E2E an diesem Stand.
