# F6: fibu-Oberflächen der Konsole gegen den Dienst (17. Dezember 2026)

Meilenstein F6 der fibu-Ausgliederung ([ADR 0016](../adr/0016-fibu-als-eigener-dienst.md)):
Die Oberflächen der Finanzbuchführung (Kanzlei, Prüfer, Portal mit taxone) sprechen nur noch
über `apps/web/src/server/fibu/{dienst,akteur,aktion,seite,zustand,route}.ts` und
`@taxtronik/fibu-client` mit dem Dienst fibu. Fachcode und `fibu_*`-Fachtabellen liegen in
fibu; die Konsole hält nur `fibu_document_reference`, `fibu_systemakteur` und
`fibu_abholung`.

- **Branch:** `claude/fibu-f6-oberflaeche-dfcbb7` auf `forgejo/main` `d5bf96d2`.
- **fibu:** [TaxTronik/fibu#13](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/13)
  (Topic `f6-oberflaeche`, Worktree `D:\GitHub\fibu-f6`): `b930e75` Anzeige-Teil des Vertrags,
  `1d1881a` Anonymisierung, `169a7ab` Festschreibsperre, weitere Bezeichnungen und ELSTER-
  Rückmeldung zum Arbeitsstand. fibu-CI Lauf 2111 auf `169a7ab`: grün. Die Konsole vendort den
  Vertrag aus `169a7ab`; die Konsole-CI findet den Commit erst, wenn er auf einem Zweig von
  fibu liegt (Fast-Forward durch die Elternsitzung).
- **Quellstand:** Modulstand `76ca3380` (ADR 0015, M4–M8), nur gelesen.
- **Geprüfter Stand:** Commits `36ed2905` bis `e5a367d9` und der Katalog-Commit dieses Laufs
  (siehe [Nachweise](#nachweise)).

## Übernommene Punkte

Herkunft: [F5-Bericht, „Offen aus F5“](2026-12-16-fibu-anbindung.md#offen-aus-f5) und
[„Neu offen“](2026-12-16-fibu-anbindung.md#neu-offen-entscheidung-nötig); Berichte des
Modulstands `76ca3380` (`docs/reviews/2026-12-16-fibu-modul.md` und
`2026-12-16-fibu-modul-*.md`, nur im Quellbranch; Übernahme laut Plan „Die Grenze“,
Abschnitt „Übernommene offene Punkte“).

- [x] **Seiten und Navigation** (F5 „F6:“): Kanzlei-, Prüfer- und Portalseiten gegen den
      Dienst; `OHNE_NAVIGATION` ist leer, `/staff/fibu` und die Mandantennavigation erscheinen
      nur mit eingerichtetem Dienst (`navigation-registry.ts`, `module-registry.ts`, Tests in
      `apps/web/src/lib/__tests__/`). Nachweis: Bedienprobe, E2E 25–27, Registry-Tests 185.
- [x] **Bestätigungsdialog der erneuten Anmeldung** (F5 „F6:“): `components/step-up-dialog.tsx`
      aus dem Quellstand, eingebunden über `useFibuAction().run(…, { stepUp })` für die sieben
      Aktionen aus `step-up-catalog.ts`. Nachweis: Bedienprobe (Einrichtung mit DATEV,
      Festschreiben, Prüferzugang), E2E 25/26, Komponententest.
- [x] **Umleitung von Prüferkonten im Staff-Layout und Anlegen von Prüferkonten** (F5 „F6:“):
      Prüferkonten landen auf `/staff/pruefer`; Kanzleiseiten leiten zurück. Das Konto entsteht
      erst, wenn fibu die Freigabe angenommen hat (`server/fibu/prueferkonto.ts`); das erste
      Passwort erscheint genau einmal. Nachweis: Bedienprobe (Freigabe erteilt, Anmeldung als
      Prüferin, Journal, `/staff/clients` → `/staff/pruefer`),
      `aktionen-prueferzugang.test.ts`, `prueferkonto.test.ts`.
- [x] **Dateiantworten der Routen** (F5 „F6:“): `fibuRouteDatei` für Exporte, Prüfer-Downloads
      und taxone-Dateien mit Längen- und SHA-256-Prüfung des Clients. Nachweis: Routentests,
      Bedienprobe (Belegvorschau im Portal kommt über die Konsole).
- [x] **Vorprüfungen gebundener Dokumente** (F5 „F6:“): Löschen, Umklassifizieren und
      Versionieren prüfen die Bindung vorab; die Versions-Route antwortet mit 409
      (`locked_by_fibu`). Nachweis: `route-poa-lock.test.ts`, `retag-race.test.ts`,
      `bulk-actions*.test.ts`.
- [x] **`checkFibu` in `/api/health`** (F5 „F6:“): Status und Detailroute; ohne fibu kein
      Aufruf. Nachweis: Health-Routentests; Bedienprobe ohne fibu Health 200.
- [ ] **Portal-Postfach** (F5 „F6:“): **nicht gebaut.** Nachrichten von fibu an die Mandantin
      bleiben zurückgestellt. Offen ist eine Entscheidung (Autorentyp „System“, von der Kanzlei
      begonnene Threads, Migration); fibu erzeugt derzeit keine solchen Nachrichten.
      Rückfragen der Mandantin (taxone „Fragen“) legt die Konsole als Portal-Thread an, fibu
      erhält nur die Thread-ID. Siehe [Entscheidungen](#entscheidungen-für-rey).
- [x] **Prüferkonten in Personenlisten** (F5; Quellstand `2026-12-16-fibu-modul.md`):
      `NUR_PERSONAL` in `packages/db/src/staff-client-access.ts`; Kalender, Abwesenheiten,
      Benutzerverwaltung, Telefonnotizen, Wiedervorlagen (auch Worker `reminders-daily`),
      Tax-CMS-Personenlisten, Zuständigkeiten und Empfänger filtern Kontoart `FIBU_AUDITOR`.
      Nachweis: Tests der Listen, Guard `personenlisten-nur-personal`.
- [x] **Anonymisierung eines Mandanten, den fibu kennt** (F5 „Neu offen“ und „Fachfragen“):
      Der Stammdatenabgleich meldet anonymisierte Mandanten an fibu (fibu `1d1881a`: Vertrag
      `anonymisiert`, Migration `20261217160000_mandant_anonymisiert`, Zugangssperre); der Job
      liest dafür alle Mandanten statt der ersten 500. Nachweis: Vertragstest 9/9 gegen
      `1d1881a`, Worker-Tests. **Offen bleiben die Fachfragen** (Momentaufnahme der
      Steuernummer, Fristen je Ablageklasse).
- [x] **ELSTER: Hinweisdatei und Bridge-Attrappe in E2E** (Quellstand, Plan „Übernommene offene
      Punkte“): `apps/e2e/fixtures/elster-bridge-stub.mjs`; `e2e-paranoid` startet sie und setzt
      `ELSTER_PRIVACY_NOTICE_FILE` auf die Testfassung. Nachweis: E2E 26 (Kenntnisnahme, lokale
      Prüfung Rückgabecode 0). Es wird nichts übermittelt.
- [ ] **Wer setzt die Voranmeldung auf geprüft?** (Quellstand): unverändert jede Person mit
      Recht `festschreiben`; fachliche Entscheidung offen.
- [ ] **Weitere übernommene Punkte aus F5** (Ablageweg doppelt, Abweisen einer Abholung,
      Betrieb, Windows-Checkouts, Typen des Registers, Node-Pin, `read_only`-Befund,
      Release-Pins): F6 berührt sie nicht; unverändert offen wie im F5-Bericht.

## Checkliste F6

### 1. Grenze: Seiten nur über den Dienst

- [x] Kanzlei: Übersicht, Buchungen und Werkbank, Konten, Belege, Anlagen, Steuern und
      Voranmeldung, Jahresabschluss und Exporte, Prüfung, Einstellungen, Arbeitsliste
      `/staff/fibu`. Nachweis: 112 Tests der fibu-Oberflächen, 1227 Tests in `clients/[id]`,
      `server/fibu` und Guards (Stand `d7e86b23`), Bedienprobe, E2E 25/26.
- [x] Prüfer: `/staff/pruefer/**` mit Downloads. Nachweis: Tests, Bedienprobe.
- [x] Portal und Mandantenakte: taxone (32 Portalseiten, 7 API-Routen, Bereich in der
      Mandantenakte). Nachweis: 234 Tests, Bedienprobe, E2E 27.
- [x] Struktur-Guards kennen die Einstiege (`fibu-route-authz`, `fibu-pruefer-page-authz`,
      `client-page-authz`, `staff-page-authz`, `module-page-guard`, `server-action-authz`,
      `server-action-style`, `api-route-authz`, `personenlisten-nur-personal`).
- [x] Keine `fibu_*`-Fachtabellen und kein fibu-Fachcode in der Konsole: `fibu-contract`-Guard,
      PrismaClient-Guard; Fachlogik der Anzeige kommt aus dem Vertrag (Punkt 2).

### 2. Vendor-Kopien statt freier Kopien

- [x] Bezeichnungen, Formatierung, Zeiträume, Entwurfsprüfung, Festschreibsperre und Neubuchung
      nach Storno als `@taxtronik/fibu-contract/anzeige` (fibu `b930e75`, `169a7ab`), vendort
      mit `VENDOR.json` und `guard:fibu-contract`. Die Konsole hat keine eigenen Kopien dieser
      Tabellen mehr (Anlagen, Jahresabschluss, Einstellungen, Steuern, taxone-Einstellungen,
      Werkbank).
- [x] taxone-Oberfläche als `packages/taxone-ui` aus taxone `20cd880` (derselbe Commit wie
      `taxone-core`), `guard:taxone-vendor`.

### 3. Dialoge

- [x] Erneute Anmeldung: Dialog, `StaffStepUpGrant`, Claim `stp`, sieben Aktionen.
- [x] ELSTER: fibu friert den Stand ein, die Konsole prüft lokal bzw. übermittelt über
      `packages/elster` und meldet zurück (`server/fibu/elster.ts`). fibu nimmt seit `169a7ab`
      auch die lokale Prüfung eines Arbeitsstands (DRAFT) an; die Konsole sperrt sie nicht mehr.
      Nachweis: 141 Web-Tests, `elster-db.test.ts` 5/5, fibu `abgaben.db.test` 25/25 mit
      Gegenprobe, E2E 26.

### 4. Belege, Sperren, Gesundheit

- [x] Worker-Job `fibu-belege`: Belege aus Konsole und Portal als Systemakteur an fibu.
      Nachweis: Worker-Tests; Bedienprobe: Upload im Portal → Worker „Beleg übergeben“ → Beleg
      mit Vorschau und erster Frage im Stapel (Screenshot 09).
- [x] Sperren gebundener Dokumente und Health wie oben.

### 5. Betrieb ohne fibu

- [x] `FIBU_DEPLOYMENT=disabled` mit leeren Pins: Seiten zeigen „Finanzbuchführung nicht
      eingerichtet“, die Navigation blendet den Bereich aus, Health 200. Nachweis: Bedienprobe
      (Screenshot 14, Arbeitsliste und Mandantenseite), Tests der Seitenzustände.

### 6. E2E

- [x] `25-fibu`, `26-fibu-ustva` (aus `24-fibu`/`25-fibu-ustva` des Quellstands) und neu
      `27-fibu-taxone`; `e2e-paranoid` startet fibu aus dem gepinnten Commit
      (`scripts/fibu/quelle-holen.sh`, `scripts/fibu/e2e-dienst.sh`), keine Skip-/Fokus-Marker,
      keine Spec-Liste im Workflow. Voller Lauf auf frischer Datenbank im isolierten Prüfstack:
      262/263, der eine Fehler (Wettlauf mit dem fibu-Worker in `26`) behoben in `23adeb47`,
      danach `26` auf frischem Fixture 2/2 (siehe [Befunde des vollen Laufs](#befunde-des-vollen-e2e-laufs)).
- [ ] Konsole-CI (`e2e-paranoid`, `fibu-vertrag`): steht aus. fibu `169a7ab` liegt inzwischen
      auf fibu `main` (Fast-Forward von fibu#13 durch die Elternsitzung).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-14).

### 7. Doku, Katalog, CHANGELOG

- [x] `docs/development/fibu-anbindung.md` (Abschnitt 8 Oberflächen, Anzeige-Export,
      Navigation), CHANGELOG unter `[Unreleased]`, dieser Bericht.
- [x] Fachkatalog (`12caffe3`): `FIBU-AKTEUR-001`, `FIBU-NACHWEIS-001`, `FIBU-DIENST-001`,
      `FIBU-ELSTER-USTVA-001`, `ELSTER-PRIVACY-NOTICE-001` (zwei nach F6 falsche Aussagen:
      „keine Übermittlung vorhanden“, „in E2E läuft keine Bridge“), `ACCESS-CLIENT-MODE-001`,
      `ACCESS-NOTIFICATION-RECIPIENT-001`, `REMINDER-TICKET-001`; Ausnahme
      `FK-EXC-20261217-610` (CI-Job, `next.config.mjs`, Vertragstest-Skript). Die beiden
      Konflikte unten stehen als „Bekannte Abweichungen“ in den Regeln. `professional_review`
      und `sources` unverändert; alle Regeln `unreviewed`.

## Bedienprobe

Isolierter Prüfstack (Compose-Projekt `f6-e2e`, Runner `node:24.24.0-bookworm`, alle Dienste
im Netz des Runners; fibu aus `169a7ab` mit Präfix `f6-bp`), Produktions-Build wie
`e2e-paranoid`, Browser-Pane gegen `http://localhost:13600`. Screenshots (synthetische
Platzhalterdaten) liegen außerhalb des Repositorys im Notizordner der Sitzungsgruppe unter
`f6-bedienprobe-screenshots/`:

| Nr.    | Schritt                                                                          | Ergebnis                                                                            |
| ------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 01     | Einrichtung „Beispiel Buchhaltung GmbH“ mit DATEV 29098/55555, erneute Anmeldung | „Buchhaltung eingerichtet: 719 Konten angelegt.“, Übersicht mit Betrieb und Fristen |
| 02     | Stapel November, manuelle Buchung 1200/8400                                      | „Buchung AR-2026-11-001 erfasst.“                                                   |
| 03     | Festschreiben durch die Leitung                                                  | „1 Journalnummer(n) … Selbstfreigabe protokolliert“                                 |
| 05     | Portal „Mein Betrieb“ (Max Mustermann, Magic-Link)                               | Startseite aus fibu                                                                 |
| 06     | Rechnung schreiben nach dem Tailwind-Fix                                         | Dialoge und Knöpfe richtig gesetzt                                                  |
| 07     | Entwurf speichern                                                                | Entwurf in der Rechnungsliste                                                       |
| 08     | Beleg hochladen                                                                  | Annahme 202, Meldung im Fehlerstil (Befund)                                         |
| 09     | Konsole-Worker übergibt an fibu                                                  | Beleg mit Vorschau und Frage 1 von 3                                                |
| 10     | Mandantenakte, taxone                                                            | Freischaltung, Bankkonten                                                           |
| 11     | Prüferzugang erteilen                                                            | Dialog der erneuten Anmeldung                                                       |
| 12, 13 | Anmeldung als Prüferin „Petra Beispiel“                                          | Freigaben, Übersicht, Journal mit der festgeschriebenen Buchung                     |
| 14     | Neustart mit `FIBU_DEPLOYMENT=disabled`                                          | fester Hinweis, kein Menüpunkt                                                      |

### Befunde der Bedienprobe

- [x] **Akteursschlüssel im E2E-Skript als PEM** (`scripts/fibu/e2e-dienst.sh`): Die Konsole
      verlangt base64 des PKCS8-DER und brach den Start ab. Behoben in `c3999c1d`
      (`fibu_geheimnisse` schreibt beide Formen).
- [x] **taxone-Ansichten ohne Utility-Klassen** (Dialog durchscheinend, Knöpfe außerhalb des
      Sichtbereichs): Tailwind scannte `packages/taxone-ui` nicht. Behoben in `c3999c1d`
      (`@source` in `globals.css`, wie im Quellstand). Nachweis: Screenshots 06/07.
- [ ] **Abgewiesene Eingaben ohne Grund:** fibu liefert zu `UNGUELTIG` eine konkrete deutsche
      `meldung` (etwa „Zeile 1 benötigt entweder Soll oder Haben.“); die Konsole zeigt nach der
      Sicherheitsregel aus F5 (`server/fibu/zustand.ts`: Texte des Dienstes erreichen die
      Oberfläche nie) nur „Die Angaben wurden nicht angenommen …“. Für Buchungen ist das kaum
      bedienbar (Beispiel aus der E2E-Arbeit: Die Bankbuchung 1200/8400 mit der Vorgabe
      „unbar, nicht in der EÜR“ wurde abgewiesen, mit „zum Zahlungstag“, Zahlungstag, Beleg- und
      Leistungsdatum angenommen; welche Prüfung griff, zeigt die Oberfläche nicht).
      Wege: Fehlercodes je Prüfung im Vertrag mit festen Texten der Konsole, oder bereinigte
      Meldung für Kanzleipersonen wie bei `TAXONE_ABGELEHNT`. Entscheidung für Rey.
- [ ] **Upload-Antwort im Fehlerstil:** Die Konsole nimmt Belege asynchron an (202); `@taxone/ui`
      kennt nur `ok: true` mit Beleg-ID oder `ok: false`. Ein `ok: true` würde „liegt oben auf dem
      Stapel“ behaupten und auf eine nicht vorhandene Seite verlinken; deshalb steht die
      zutreffende Meldung im roten Kasten (Screenshot 08). Lösung braucht einen Zustand
      „angenommen, wird gelesen“ in taxone-ui (Repository taxone) oder eine synchrone Annahme.

### Befunde des vollen E2E-Laufs

Erster voller Lauf im Prüfstack (`e5a367d9`, Datenbank nicht frisch): 259 von 263 bestanden.
Zweiter Lauf auf frischer Datenbank (`a6d38cd2` mit Neubau): 262 von 263.

- [x] **Kontrast der Rechte-Abzeichen** (`12-accessibility`, Benutzerverwaltung): Das Abzeichen
      eines erteilten Einzelrechts hatte weißen 10-px-Text auf `emerald-600` (3,65 : 1, WCAG
      1.4.3 verlangt 4,5 : 1). Vorbestehend; sichtbar erst durch die Seed-Erfasserin mit
      `FIBU_BOOK`. Behoben in `3ce9a943` (`emerald-700`).
- [x] **Upload vor der Hydrierung** (`27-fibu-taxone`): Die Dateiauswahl ging verloren, wenn die
      Spec vor der Hydrierung der Seite auswählte; jetzt `gotoReady` wie die übrigen Specs und
      das Dateifeld eindeutig (mehrfach, ohne `capture`). Drei Wiederholungen grün.
- [x] **Arbeitsliste** (`25-fibu`): Ein gleichnamiger Mandant (Artefakt der nicht frischen
      Datenbank) machte den Link mehrdeutig; die Spec sucht jetzt über das Linkziel.
- [x] **`24-elster-datenschutzhinweis`:** verlangt eine frische Datenbank (unveränderliche
      Kenntnisnahme); meine Einzelläufe von `26` hatten sie schon angelegt. Im CI läuft `24` vor
      `26` auf frischer Datenbank. Kein Befund am Code.
- [x] **Berichtigung als neue Revision** (`26-fibu-ustva`, zweiter Lauf): Mit laufendem
      fibu-Worker entsteht die beauftragte Berichtigung schon während des Tests als Revision 2
      ohne eigene ELSTER-Prüfung; die Erwartung „Lokal geprüft“ in der Liste stammte aus dem
      Quellstand ohne Worker. Die Spec wartet jetzt auf „Revision 2 von 2“; die lokale Prüfung
      bleibt in der Historie der ersten Revision geprüft. Behoben in `23adeb47`, Einzellauf 2/2.

## Konflikte (gemeldet, nicht aufgelöst)

- **`FIBU-AKTEUR-001` und `aktion.ts`:** Die Regel sagt sinngemäß, scheitert der Aufruf nach dem
  Einlösen, rolle die Transaktion zurück und die Bestätigung bleibe offen; `aktion.ts` lässt
  `stp` nach einem gescheiterten Dienstaufruf verbraucht (die Person bestätigt erneut).
- **Einrichtung nur für zugelassene Mandanten:** Der Quellstand (`24-fibu`) richtete die
  Buchhaltung ohne GwG-Freigabe ein. In F6 verlangt sie einen zugelassenen Mandanten, weil fibu
  nur Mandanten kennt, die der Stammdatenabgleich aus F5 überträgt (`allowActive`, nicht
  anonymisiert). Die E2E nutzen deshalb zugelassene Fixture-Mandanten aus dem Seed.
- **ELSTER-Vertrag (Agent C):** Kennzahlen mit Präfix `Kz` im Vertrag gegen zweistellige Felder
  der Bridge (in der Konsole abgebildet); `transferTicket` gegen `nutzdatenTicket`; das
  Protokoll führt keine `meldungen`; eine Nachmeldung durch den Worker fehlt, weil
  `elsterErgebnisMelden` nur Kanzleipersonen erlaubt und eine Frist von 15 Minuten hat.
- **Prüfer (Agent D):** Die Sichtgrenze der Prüferansicht ist jetzt Anwendungslogik der
  Konsole über fibu-Antworten; Lohnunterlagen und Zählung der Verfahrensdokumentation weichen
  vom Quellstand ab; bei ausgeschaltetem Modul zeigen Prüferseiten „Kein Zugriff“ statt 404.
- **Vertragslücken taxone (Agent E):** Befunde gehen in `FibuKonflikt` verloren;
  `portalEntwurfSpeichern` ohne `updatedAt`; Eingangsdateien teils 404; Texte der Fragen gehen
  verloren, `legeNachrichtZurAbholung` ungenutzt; `KEIN_ZUGRIFF` ohne Grund; Proxy-Grenze 10 MB.
- **Vertragslücken Kanzlei (Agent B):** `kontenLesen` nur mit Jahr und Filter, kein Lesepfad für
  Gesellschafter, `ExportZeile.error` als Freitext, `BelegeAntwort` ohne `legalHold`.

## Entscheidungen für Rey

1. **`TAXONE_ABGELEHNT`:** Die taxone-Bereiche zeigen die `meldung` dieses Konflikts bereinigt
   (einzige Ausnahme von der Regel „Texte des Dienstes nie anzeigen“; `zustand.ts`). Bestätigen
   oder verwerfen.
2. **Fehlertexte bei `UNGUELTIG`** für Kanzleipersonen (Befund oben).
3. **Portal-Postfach** für Nachrichten aus fibu (Autorentyp, Threads, Migration).
4. **Prüferseiten bei ausgeschaltetem Modul:** „Kein Zugriff“ oder 404.

## Offen

- [ ] Konsole-CI des Pull-Requests (nach dem Fast-Forward von fibu#13).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-14).
- [ ] DB-Suiten (`test:db` von Web und Worker) sind für den Endstand nicht lokal gelaufen,
      nur einzelne DB-Tests der Teilaufgaben (ELSTER 5/5); sie laufen in der CI.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-15).
- [ ] Die E2E-Specs 25 (Einrichtung) und 26 prüfen die Einrichtung nur mit frischem Seed;
      Wiederholungsläufe brauchen `pnpm --filter @taxtronik/db seed` auf einer frischen DB.
- [ ] Belegfluss (Upload → Worker → fibu) ist im Job `e2e-paranoid` nicht abgedeckt, weil dort
      kein Konsole-Worker läuft; geprüft in der Bedienprobe und in Worker-Tests.
- [ ] Fachliche Prüfung aller fibu-Regeln durch einen Berufsträger (alle `unreviewed`).
- [ ] F7 ändert ebenfalls `fibu-nachweis-001-dokumentbindung.md` und die Katalogindizes: beim
      Zusammenführen `pnpm fachkatalog:generate` neu laufen lassen.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-16).

## Nachweise

Stand der Läufe: Commit in Klammern.

| Prüfung                                                                                                      | Ergebnis                                             |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| fibu Vertragstests, Anzeige, tsc (`169a7ab`)                                                                 | 189/189, Anzeige 24, tsc ok                          |
| fibu Fachkatalog check/diff (`169a7ab`)                                                                      | 33 Regeln, Gate ok                                   |
| fibu `abgaben.db.test` (`169a7ab`)                                                                           | 25/25, Gegenprobe rot                                |
| fibu-CI Lauf 2111 (`169a7ab`)                                                                                | grün                                                 |
| Vertragstest Konsole gegen echten Dienst                                                                     | 9/9 gegen `b930e75` und `1d1881a`                    |
| `guard:fibu-contract`, `guard:taxone-vendor`, `guard:paranoid-e2e`, `docs:check`, `guard:demo-namen`         | ok                                                   |
| shellcheck v0.10.0 für `scripts/fibu/*.sh` (`c3999c1d`)                                                      | ok                                                   |
| Web-Typecheck (`d7e86b23`)                                                                                   | exit 0                                               |
| Web-Tests fibu-Oberflächen / `clients/[id]`+`server/fibu`+Guards (`d7e86b23`)                                | 112/112, 1227 bestanden                              |
| Registry-Tests                                                                                               | 185 bestanden                                        |
| Frische Linux-Installation ohne `--ignore-scripts`, leerer Store (`d7e86b23`)                                | exit 0                                               |
| Produktions-Build im Runner mit Standalone-Trace (`c3999c1d`)                                                | ok                                                   |
| Linux-Container `node:24.24.0-bookworm`, LF-Export (`a6d38cd2`): `pnpm lint`, `pnpm test:ops`, Web-Typecheck | je exit 0                                            |
| Web-Unit-Tests / Worker-Unit-Tests im Container (`a6d38cd2`)                                                 | 7668 bestanden (50 übersprungen) / 618 bestanden     |
| `fachkatalog:check` / Diff-Gate gegen `d5bf96d2` (`23adeb47`)                                                | 94 Regeln gültig / 82 Fachpfad-Änderungen zugeordnet |
| `guard:paranoid-e2e` (`23adeb47`)                                                                            | 263 Tests in 37 Specs, kein Ausführungsnachweis      |
| E2E voll, frische DB, Produktions-Build (`a6d38cd2`)                                                         | 262/263; `26` nach `23adeb47` 2/2                    |
| E2E 25, 26, 27 einzeln im Prüfstack (`e5a367d9`)                                                             | 2/2, 2/2, 1/1                                        |

## Nachtrag: CI des Pull-Requests #28 (17. Dezember 2026)

[TaxTronik/kanzleikonsole#28](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/28),
erster Lauf auf `98f29881` (Läufe 2122 `build-images.yml`, 2123 `ci.yml`, 2124 `security.yml`):

- [x] **E2E Paranoid:** 263 von 263 bestanden (8,3 min), fibu aus `169a7ab` gebaut und gestartet.
- [x] **fibu-Vertrag (echter Dienst), Lint, Typecheck, Unit-Tests, Ops-Skripte, UI in Chromium und
      Firefox, Format/Guards/Fachkatalog, Backup→Restore, Upgrade-Pfad, XRechnung,
      Deploy-Readiness, Produktionsimages bauen:** grün.
- [x] **Migrations, RLS, Drift:** rot in `apps/worker/src/jobs/__tests__/fibu-belege-db.test.ts`
      („zwei gleichzeitige binden einmal“): Der Test setzte voraus, dass beide Aufträge vor der
      Annahme prüfen; im CI sah der zweite die Annahme schon (`BEREITS_ANGENOMMEN`), was ebenso
      korrekt ist. Ursache im Test, nicht im Job. Behoben in `996d8209` (Invariante: eine
      Bindung, genau eine neue Annahme, beide Verschränkungen zulässig); lokal gegen
      PostgreSQL fünfmal 13/13. Da der Job beim ersten roten Schritt abbricht, liefen
      Mail-DB-Suiten, Mandatsdienste und Schema-Drift in diesem Lauf nicht; sie folgen im
      nächsten. Zum Vergleich: `ci.yml` auf `main` `d5bf96d2` (Lauf 2108) scheiterte im selben
      Job an einem anderen Test (`day-groups-db`, P-20), der hier grün war.
- [ ] **`security.yml` → Produktionsimages und ClamAV-Engine:** rot wie auf `main` (Lauf 2109,
      `d5bf96d2`): `n8nio/n8n:3.4.5` mit zwei behebbaren CRITICAL („blockierend=2“). Vorbestehend,
      nicht durch F6; Behebung ist ein eigener Image-Auftrag. Dependency Audit und Secret Scan grün.

## Nachtrag: Rebase auf `main` mit F7 (17. Dezember 2026)

`main` stand nach F7 (kanzleikonsole#27) auf `61a91a8a`; der Branch ist darauf neu aufgesetzt
(vorher `2465891e`). fibu `main` steht auf `f08af92` (F7, fibu#14) und ändert den Vertrag nicht;
der Pin `169a7ab` ist ein Vorfahr und bleibt.

- [x] **Konflikt in `FIBU-NACHWEIS-001`:** beide Abschnitte übernommen (Übernahme F7, Belege
      und Sperren F6), ebenso Prüffragen und Nachweise; der Satz aus F5, die Web-Oberfläche prüfe
      noch nicht vorab, entfällt (F6 prüft vorab). Katalogindizes neu erzeugt. Der Unterschied zum
      Stand vor dem Rebase sind genau die neun Dateien von F7.
- [x] **Audit-Bezeichnung `fibu.uebernahme.ablegen`** (offen aus F7,
      [Bericht F7](2026-12-17-fibu-uebernahme-konsole.md#offen)): „Dokument aus der Übernahme
      von fibu abgelegt“; `audit-label-coverage.test.ts` prüft jetzt auch die fibu-Aktionen des
      Workers (4/4, Gegenprobe ohne die Bezeichnung rot).
- [x] Linux-Container auf `c7c936e3`: `pnpm lint` (mit `guard:fibu-contract`), `pnpm test:ops`,
      Typecheck je exit 0; 7669 Web- und 618 Worker-Tests. gitleaks ohne Fund.
- [ ] CI auf `c7c936e3` (Läufe 2136 `build-images.yml`, 2137 `ci.yml`): alle Jobs grün außer
      **E2E Paranoid**, der beim Start der Dienst-Container scheiterte (kein Schritt lief). Zur
      selben Zeit startete der E2E-Job des F7-Folge-PRs (Lauf 2134, `6cfa9ece`) im Host-Netz
      desselben Runners; er scheiterte ebenso. Ursache ist die Runner-Topologie, nicht der Code.
      Der grüne Lauf 2127 betraf den Stand vor dem Rebase.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-14).
- [ ] Lauf 2144 auf `63f38ffe` (nur dieser Nachtrag dazu): **E2E Paranoid 263/263 grün**, alle
      übrigen Jobs grün bis auf „Migrations, RLS, Drift“, dessen Postgres-Dienst nicht gesund
      startete (kein Schritt lief), während `ci.yml` des F7-Folge-PRs (Lauf 2141) parallel
      lief. Über 2137 und 2144 ist jeder Job auf dem neu aufgesetzten Code einmal grün; ein
      vollständig grüner Einzellauf folgt mit diesem Nachtrag.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-14).

## Nachtrag: Zweiter Rebase und Vertrag aus fibu `8e6d075` (17. Dezember 2026)

`main` stand nach dem F7-Folge-PR (kanzleikonsole#29) auf `2b983f38` (gemeinsamer Weg der
Dokumentanlage in `packages/db/src/journaled-upload.ts`); fibu `main` auf `8e6d075` (fibu#15).

- [x] **Rebase auf `2b983f38`:** Konflikte nur in `FIBU-NACHWEIS-001` (neuer F7-Wortlaut zur
      Übernahme, dazu der F6-Satz zur Audit-Bezeichnung) und im F7-Bericht (dessen Nachträge 3
      und CI, danach der F6-Nachtrag). Unterschied zum Stand davor (`f442cead`): genau die acht
      Dateien von F7.
- [x] **Vertrag aus fibu `8e6d075`** (Vorschlag der Koordination): Seit `169a7ab` kam nur der
      Einstieg `./uebernahme` dazu (Formate von Liste und Quittung des Übernahmepakets); kein
      Endpunkt änderte sich. Neu vendort mit `sync-contract.mjs --commit 8e6d075`, Export in
      `package.json`, Doku, CHANGELOG und FIBU-NACHWEIS-001 nachgezogen. `guard:fibu-contract`
      grün, Typecheck des Pakets ohne Befund, **Vertragstest gegen den echten Dienst aus
      `8e6d075`: 9 von 9**. Der E2E-Job baut fibu künftig aus `8e6d075`.
- [x] Fachkatalog 94 Regeln gültig; Diff-Gate gegen `2b983f38` (PR- und Push-Basis): 82
      Zuordnungen. `guard:paranoid-e2e`: 263 Tests in 37 Specs.
