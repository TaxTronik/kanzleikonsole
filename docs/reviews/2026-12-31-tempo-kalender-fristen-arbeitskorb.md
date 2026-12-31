# Kalender, Fristen und Arbeitskorb laden schneller (31. Dezember 2026)

- Anlass: Bei 500 Mandanten und 15.000 Workflow-Schritten brauchten Kanzleikalender, Fristenkontrollbuch und Arbeitskorb am
  längsten. Kalender und Mandantenakte luden außerdem mehr JavaScript als vor dem Umbau.
- Ausgangsstand: `23e17691b`. Geprüfter Stand: `0df9e9124`; danach kam nur dieser Bericht hinzu.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regeln: APPT-BERLIN-WALLCLOCK-001, ACCESS-TENANT-RLS-001, MAIL-OUTBOX-001, TAX-CONTROL-STATUS-001, REMINDER-TICKET-001,
  WORKFLOW-LIFECYCLE-001, REQ-LIFECYCLE-001. Keine Regel geändert; Ausnahmen FK-EXC-20261231-640 bis -644.
- Gelesen: [Umbau, Etappe 2](2026-12-28-umbau-etappe-2.md), [Etappe 1](2026-12-28-umbau-etappe-1.md) und die
  [Vollprüfung vom 21. Dezember](2026-12-21-vollpruefung.md) zu Haken und Zuständigkeit im Arbeitskorb.

## Befunde

- [x] **Kalender:** Jeder Termin ging als fertiges Element an den Browser, auch die meisten hinter „+n weitere“. Die Empfänger
      einer Mitteilung wurden je Termin aus allen Kontakten gesucht. Jetzt gehen nur die Angaben des Termins mit, und die
      Empfänger werden je Mandant einmal bestimmt.
      **Nachweis:** Browservergleich unten, `client-mail.test.ts`, „Berliner Wanduhrzeit von …“ in `fmt.test.ts`.
- [x] **Fristenkontrollbuch:** Alle Zellen der 200 Zeilen gingen zusätzlich zum HTML als Elemente mit. Jetzt sind es Texte.
      **Nachweis:** „zeigt je Frist Fälligkeit, Hinweis, Zuständigkeit, Erledigung und beide Links“ in
      `snapshot-and-truth.test.ts`; der Test ist auch auf der alten Fassung grün.
- [x] **Arbeitskorb und Mein Tag:** Die Abfrage der Wiedervorlagen prüfte jede offene Wiedervorlage der Kanzlei. Zugewiesene
      und selbst angelegte ohne Zuweisung werden jetzt getrennt gelesen und nach Fälligkeit zusammengeführt.
      **Nachweis:** `my-day.test.ts`, `basket.test.ts`; Ausführungsplan 18,7 ms vorher, 1,6 und 0,9 ms nachher.
- [x] **Haken im Arbeitskorb** (Vollprüfung vom 21. Dezember): Die Zeile ist neu aufgebaut, der Haken bleibt auf Aufgaben und
      ausgeführte Schritte begrenzt. **Nachweis:** `my-day.test.ts`, `my-work-basket.test.tsx`, `my-day-toggle.test.tsx`.
- [x] **JavaScript:** Der Kalender und die Mandantenakte luden die Prüfbibliothek für Wunschtermine in den Browser. Der Server
      liest sie jetzt. **Nachweis:** nicht mehr in den geladenen Dateien; `angriff-portal-terminwunsch.test.tsx`.
- [x] **Portal-Startseite und Vorgangsliste:** Abgewiesene Dateien werden nur gesucht, wenn es eine gibt; ein Index zählt
      überfällige Schritte. **Nachweis:** `page.test.tsx` der Startseite, Migration auf gefüllter Datenbank.

## Prüfung

Produktionsbuilds beider Stände an derselben Datenbank, abwechselnd aufgerufen, je 80 Durchgänge. Median in Millisekunden,
Differenz mit 95-%-Bereich, Umfang der Antwort unkomprimiert. Beide Stände hatten den neuen Index:

| Seite (Leitung)     | vorher | nachher | Differenz            | Umfang           |
| ------------------- | ------ | ------- | -------------------- | ---------------- |
| Kanzleikalender     | 508    | 362     | -144 (-157 bis -132) | 2.132 → 1.313 kB |
| Fristenkontrollbuch | 259    | 212     | -48 (-56 bis -41)    | 739 → 449 kB     |
| Arbeitskorb         | 150    | 126     | -26 (-30 bis -24)    | 327 → 240 kB     |
| Portal-Startseite   | 90     | 73      | -18 (-21 bis -13)    | 69 kB            |

- **Anzeige:** 30 Seitenaufrufe je Stand als Leitung und Mitarbeiter im Browser: Inhalt und Bildschirmfoto gleich, auch alle
  Tagesdialoge dreier Monate und je Monat 13 Bearbeitungsdialoge.
- `e2e-paranoid` vollständig, lokal mit den Schritten aus `ci.yml` gegen die gebaute Anwendung: 334 bestanden.
- Datenbanktests `packages/db`, Web, Worker: 2768, 2707 und 421 Tests. Im gemeinsamen Lauf liefen drei in eine
  Zeitüberschreitung (`client-access-comparison.test.ts`, zweimal `datev-belege-export/route-db.test.ts`); einzeln sind sie grün.
- `pnpm lint`, `docs:check`, `fachkatalog:check`, `fachkatalog:diff`, `guard:migrationen`, Typprüfung und Unit-Tests: grün.

## Offen

- [x] **Tagesdialog im Kalender scrollte nicht.** Bei 55 Terminen ragte er oben und unten aus dem Fenster, Anfang, Ende und
      Schließen waren mit der Maus nicht erreichbar, auch schon in `main`. Behoben im Nachtrag vom 31. Dezember.
      **Nachweis:** `apps/e2e/tests/ui/kalender-tagesdialog.spec.ts`, vorher rot, nachher grün in Chromium und Firefox.
- [ ] **Benachrichtigungen** (rund 160 ms): Die Zugriffsregel der Datenbank prüft jede gelesene Zeile einzeln, das kostet etwa
      80 ms. Der Testbestand übertreibt das, weil viele Hinweise nicht zu ihrem Vorgang passen. Nicht geändert.
- [ ] **Kalender:** Alle Termine des Monats gehen weiter mit der Seite mit. Weniger ginge nur, wenn „+n weitere“ nachlädt.
- [ ] **CI-Lauf in Forgejo** mit diesem Stand. Lokal sind alle Jobs grün ([Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).
- [ ] Fachliche Freigabe: Die genannten Regeln sind ungeprüft.

## Nachtrag vom 31. Dezember 2026: unabhängige Nachprüfung

Geprüft wurde `aa0889665` gegen `23e17691b`. Darauf folgen zwei Korrekturen: `8f4b32d89` (abgesagte Termine) und
`47c8cea8c` (Tagesdialog). Wo ein anderer Stand als `aa0889665` geprüft wurde, steht er beim Punkt.

- [x] **Abgesagte Termine:** Seit die Pillen im Browser entstehen, ging zu jedem abgesagten Termin die Kennung des Mandanten
      mit, die vorher nicht in der Seite stand. Es waren nur Mandanten, deren Namen die Pille ohnehin zeigt. Behoben.
      **Nachweis:** „gibt von einem abgesagten Termin nur an den Browser, was die Pille zeigt“ in `appointment-edit.test.tsx`;
      Vergleich der Seitendaten: vorher bis zu 115 neue Kennungen je Monat, nachher keine.
- [x] **Anzeige:** 276 Aufrufe der Kanzlei für sechs Personen (Leitung, Partner, Mitarbeiter ohne Zugriff auf vertrauliche
      Mandanten, leere Listen), noch einmal so viele im engen Zugriffsmodell, und 40 Portalkontakte: Inhalt gleich.
      Der Testbestand enthielt gesperrte, anonymisierte und beendete Mandanten sowie abgewiesene Dateien in 18 Lagen.
- [x] **Bedienung:** Bearbeiten, Pflichtfeld, Konflikt, Verschieben und Absagen im Tagesdialog, Monatswechsel, Terminanfrage
      annehmen und ablehnen, Haken und Filter im Arbeitskorb: nach jedem Schritt gleicher Seiteninhalt (an `8f4b32d89`).
- [x] **Tempo:** In zwei Läufen mit je 60 Durchgängen bestätigt: Kalender rund 140, Fristenkontrollbuch 34 bis 44, Arbeitskorb
      25 bis 37, Portal-Startseite 18 bis 19 Millisekunden schneller.
- [x] **Datenbanktests** an `8f4b32d89` im ganzen Lauf ohne Zeitüberschreitung: `packages/db` 2768, Web 2707, Worker 421. `e2e-paranoid`
      vollständig an `aa0889665`: 334 bestanden.
- [x] **Gebührenrechner:** Im ganzen Lauf der Web-Unit-Tests an `47c8cea8c` war „rechnet nach dem Wechsel auf § 13 ohne die
      frühere Anzahl“ (`calculator-form.test.tsx`) einmal rot: Die Meldung nach dem Speichern war noch leer. Ursache war der Test:
      Er wartete nur auf den Aufruf der Speicheraktion und las die Meldung vor deren Antwort. Der Rechner ist unverändert.
      **Nachweis:** Mit einer um 50 ms verzögerten Antwort scheitert der alte Test jedes Mal mit derselben Meldung, der berichtigte
      besteht.
