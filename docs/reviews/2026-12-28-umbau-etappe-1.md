# Umbau, Etappe 1 (28. Dezember 2026)

- Auftrag: Etappe 1 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 1.1 bis 1.7 und 1.9. Schritt 1.8 ist mit `80f09fed` erledigt.
- Ausgangsstand: `32b33fb1` auf `main`. Geprüfter Stand: der Commit, der diese Datei anlegt. tcms `2467b23`, eric-bridge `ef2c81c`.
- Regeln: ACCESS-CLIENT-MODE-001, AUDIT-ARCHIVE-001, AUDIT-HASH-CHAIN-001, BACKUP-DRILL-INTEGRITY-001, BWA-IMPORT-MAPPING-001, DOC-PORTAL-SHARING-001, INV-ARCHIVE-EINVOICE-001, TCMS-DIENST-001. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Gegenprüfung durch getrennte KI-Prüfgänge. Eine fachliche Freigabe ist damit nicht verbunden.

## Ergebnis

Alle Schritte sind umgesetzt und lokal geprüft. **Offen bleibt, was Docker, PostgreSQL 18 oder einen Browser braucht:** CI-Lauf auf dem Zweig, Image-Bau, Restore-Roundtrip, E2E und der neue Job `tcms-vertrag`. Bis dahin gilt kein Schritt als abgenommen.

| Schritt | Wirkung                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1     | Typprüfung von `packages/db` 40 auf 16 s, von evidence, mail und gwg zusammen 46 auf 7 s ([Messung](2026-12-27-strukturpruefung-und-umbauplan.md#nachweis-zu-schritt-11)) |
| 1.2     | Der Webdienst sieht keine lokalen Sicherungen mehr, der Worker nur noch `restore-drill`                                                                                   |
| 1.3     | Der Guard bemerkt 169 von 171 entfernten Zugriffsprüfungen in Actions und Routen, vorher 5                                                                                |
| 1.4     | Eine BWA mit 4,5 MiB hält den Webprozess 11 bis 17 ms an, vorher 1,6 bis 1,8 s                                                                                            |
| 1.5     | ZUGFeRD mit 200 Positionen 669 statt 1.356 ms; `/_next/image` antwortet mit 404; Web-Paket 254 statt 273 MB                                                               |
| 1.6     | Das Format der Prüfkette ist beschrieben und durch feste Vektoren in TypeScript und Python gesichert                                                                      |
| 1.7     | eric-bridge baut aus Lockfile und Digest und hat einen Layout-Test; Renovate kann eric-bridge und tcms mitführen                                                          |
| 1.9     | Vertrag und Domain von tcms auf `2467b23`, dazu ein CI-Job gegen den echten Dienst                                                                                        |

## Beim Ausrollen beachten

- **Konsole und tcms gemeinsam ausrollen.** Gemischte Stände melden im Tax-CMS „derzeit nicht erreichbar“. Images aus `2467b23` und ihre Digests in `infra/compose/tcms-release.env` fehlen noch. `doctor` und `verify-tcms-pins.sh` bemerken einen abweichenden Vertragsstand nicht.
- **Nach dem Update `./taxtronik deploy` oder `update` ausführen, nicht nur `tcms setup` oder `fibu setup`.** Nur die ersten beiden legen `restore-drill` mit den Rechten des Workers an. Sonst legt Docker das Verzeichnis als root an, und der Drill scheitert bis zum nächsten `deploy`.
- **Renovate für weitere Repositories** braucht die Variable `RENOVATE_WEITERE_REPOS` und Schreibrechte des Bots dort.
- `tcms-vertrag` ist sofort Pflicht im Release-Gate, lief aber noch nie mit echtem Docker.

## Checkliste

### 1.1 Typlast von Prisma

- [x] Nicht generischer Clienttyp, Testhelfer `beiAbfrage`. Nachweis: Typprüfung aller Pakete und Apps ohne Fehler, DB-Tests ohne Abweichung zum Ausgangsstand (siehe [Prüfläufe](#prüfläufe)). Falsche Modelle, falsche Felder und `$on` ohne `log` bleiben Typfehler.
- [x] Unit-Tests mit den Paketversionen aus dem Lockfile, übernommen aus dem [Nachweis zu 1.1](2026-12-27-strukturpruefung-und-umbauplan.md#nachweis-zu-schritt-11).
- [x] Entscheidung: Die `.tsbuildinfo`-Dateien werden in der CI **nicht** gesichert, anders als im Plan vorgesehen. Die Gegenprüfung zeigte drei Fälle, in denen ein übernommener Stand einen Typfehler verdeckt (T11-1). Der heutige Code löst keinen davon aus, der Zeitgewinn ist das Risiko aber nicht wert.

### 1.2 Sicherungsverzeichnis (S1, SP-06)

- [x] `app` ohne Mount, ohne `BACKUP_LOCAL_DIR` und ohne PostgreSQL-Client; `worker` nur mit `restore-drill`. Im Web-Container nutzte nichts davon jemand: Sicherung und Restore startet die CLI auf dem Host. Nachweis: `backup-rechte-compose.test.mjs` 7 von 7, darunter das von Docker Compose berechnete Modell. Neun gezielte Rückbauten machten den Test rot.
- [x] NFS mit `root_squash`: Die CLI legt `restore-drill` selbst an und setzt `o+x` auf der Ablage, wenn `backup-dir-init` scheitert. Nachweis: mit Benutzer-Namensräumen nachgestellt, kein echtes NFS.
- [x] Derselbe Fall in der Konfigurationsprüfung vor `deploy` und `update`: siehe [Gegenprüfung](#gegenprüfung), B-01.
- [ ] Image-Bau, Release-Smoke, Start des Workers mit dem neuen Mount, monatlicher Drill, CI-Job `restore` und Update einer bestehenden Installation.
- [ ] S1 ist nur teilweise behoben: App und Worker teilen weiter den S3-Zugang mit Admin-Rechten. Behebung: 2.4.

### 1.3 Guard für den Mandantenbezug (T1, W3, S5)

- [x] `mandantenzugriff-authz.test.ts` hält je Funktion fest, welche Zugriffsprüfungen sie aufruft (`mandantenzugriff.bestand.txt`). Entfällt eine, wird der Test rot und nennt Datei, Funktion und Prüfung. Einstiege mit Mandantenbezug brauchen eine Prüfung oder eine begründete Ausnahme. Prüfungen ohne `await` und verworfene Ja/Nein-Ergebnisse fallen ebenfalls auf.
- [x] Wirkung, jeweils mit einzeln entfernten Aufrufen gemessen:

  | Entfernt                                                           | Vorher         | Jetzt        |
  | ------------------------------------------------------------------ | -------------- | ------------ |
  | direkte Prüfung in einer Action oder Route                         | 5 von 171      | 169 von 171  |
  | Gate einer Route außerhalb von staff und portal                    | 0 von 27       | 27 von 27    |
  | Prüfung in einem Baustein unter `server/`                          | nicht gemessen | 103 von 104  |
  | Prüfung mit anderem Namen, etwa `kanzleiAkteurTx`, auch auf Seiten | nicht gemessen | 126 von 126  |
  | `await` vor einer Prüfung                                          | nicht gemessen | 382 von 388  |
  | Auswertung eines Ja/Nein-Ergebnisses                               | nicht gemessen | **0 von 13** |

- [x] Bestandsaufnahme: Unter 697 Actions und Route-Handlern fand sich keiner, dem eine nötige Mandantenprüfung fehlt.
- [x] Entscheidung: Eine erste Fassung verfolgte den Datenfluss, um auch den richtigen Mandanten nachzuweisen. Sie brauchte rund 3.700 Zeilen Testhilfe und bemerkte weniger (135 von 171). Sie wurde verworfen; ihr Ergebnis liegt der Bestandsaufnahme zugrunde. Die jetzige Fassung hat 463 Codezeilen und läuft in etwa 5 s.
- [ ] Der Test sieht nicht, ob der richtige Mandant geprüft wird, ob die Prüfung vor dem Zugriff steht und ob eine Ablehnung wirkt. Ein ganz geleerter Block nach einer Ja/Nein-Prüfung fällt in ESLint auf (`no-empty`), eine falsche Auswertung nicht. Neue Seiten ohne Prüfung meldet er nicht, und im Portal genügt ihm die Sitzung. Das prüfen erst die Datenbanktests je Action (2.2).

**Leseprüfung dazu.** Weil der Test Portal und Seiten kaum abdeckt, wurden 41 Actions und Routen des Portals und 201 Seiten mit Mandantenbezug (116 mit, 85 ohne erkannte Zugriffsprüfung) in getrennten KI-Prüfgängen einzeln am Code verfolgt und jeder Befund gegengeprüft. Ein Zugriff auf Inhalte eines anderen Mandanten fand sich im Portal nicht.

- [x] **SO-1 (mittel): Die Workflow-Auswertung nannte Schritttitel gesperrter Mandanten.** Ursache: `/staff/workflows/stats` filterte nur nach Kanzlei, und „Engpass-Schritt“ zeigt den Titel aus dem einzelnen Vorgang, auch frei eingegebenen Text. Behebung: Anzahl, Durchlaufzeit und Engpass zählen nur zugängliche Mandanten. Nachweis: `workflows/stats/__tests__/page-db.test.tsx`, vorher rot, jetzt grün für OPEN und RESTRICTED.
- [x] **PA-1/PS-1 (niedrig): Eine Portalantwort nahm auch interne oder gelöschte Dokumente des eigenen Mandanten an, und die Seite zeigte deren Titel.** Voraussetzung war die Dokument-ID; der Inhalt blieb gesperrt. Weiterer Einstieg derselben Ursache: Nach entzogener Freigabe blieb der Titel sichtbar. Beide prüfen jetzt Freigabe und Löschung. Nachweis: `requests/[id]/__tests__/antwort-dokument-db.test.tsx`, vorher rot, jetzt grün.
- [ ] **SO-2/S2-1/S2-2 (niedrig): Drei Seiten zählen kanzleiweit**, auch Vorgänge gesperrter Mandanten: Anforderungen unter „Auswertungen“ sowie Vorgänge je Workflow-Vorlage und Anfragen je Formularvorlage. Namen und Titel erscheinen nicht. Die Dashboard-Kacheln filtern seit N74. Ob diese Zahlen kanzleiweit gewollt sind, muss die Kanzlei entscheiden; der Punkt steht in ACCESS-CLIENT-MODE-001. **Nachtrag 28. Dezember 2026:** entschieden (nur Admin und Partner) und in [Etappe 2](2026-12-28-umbau-etappe-2.md#entscheidungen-der-kanzlei) umgesetzt.
- [ ] **PS-2 (niedrig): Die Notiz zu einem Stammdaten-Antrag steht im Portal**, das Eingabefeld der Kanzlei sagt das nicht. Zu entscheiden: Feld beschriften oder die Notiz nur bei Ablehnung zeigen. **Nachtrag 28. Dezember 2026:** entschieden (Feld beschriften) und in [Etappe 2](2026-12-28-umbau-etappe-2.md#entscheidungen-der-kanzlei) umgesetzt.
- [ ] Nicht geprüft: ob die Dienste fibu und Tax-CMS fremde Beleg-, Vorgangs- und Aufgaben-IDs selbst abweisen, und die Portal-Actions ohne erkanntes Modell (Teile von taxone, Lohnvorgang, Hilfestellungen). Reine Darstellungsteile großer Seiten und einzelne Dashboard-Kacheln wurden nicht vollständig gelesen.

### 1.4 und 1.5 Leistung (S4, L4, L5, S6)

- [x] `parseDatevBwaXlsx` läuft ganz in einem Thread mit Zeit- und Speichergrenze. Nachweis: 12.000 erzeugte Mappen in zwei Zeitzonen ergaben mit altem und neuem Weg dasselbe Ergebnis, einschließlich der Lesefehler. Der Thread wurde dabei aus dem Produktionspaket gestartet.
- [x] Parser-Threads für PDF, DOCX und XLSX bekommen keine Umgebungsvariablen mehr. Vorher erbten sie die Geheimnisse des Webprozesses. Eine Isolation ist das nicht, der Thread läuft im selben Prozess.
- [x] Wortbreiten in ZUGFeRD zwischengespeichert. Nachweis: PDFs bytegleich zum Ausgangsstand.
- [x] `/_next/image` abgeschaltet, `sharp` nicht mehr im Paket. Vorher nahm der Endpunkt ohne Anmeldung Anfragen an. Nachweis: 404 am gestarteten Produktionspaket; `verify-standalone-trace.mjs` bestanden.
- [x] Setup-Status am Dashboard bricht früher ab. Nachweis: `status-transaction.test.ts`, `page-work-basket.test.tsx`.
- [ ] Eine Mappe mit Millionen Hauptpositionen hält den Webprozess noch 1,4 bis 3,2 s an, weil das Ergebnis im Hauptthread entsteht (vorher 3,6 bis 6,1 s). Eine Obergrenze wäre eine fachliche Entscheidung (BWA-IMPORT-MAPPING-001).
- [ ] `pdf-lib` (`client-assistance/outputs.ts`) und `simpleParser` (`packages/mail`) rechnen weiter im Hauptthread. Behebung: Etappe 5.
- [ ] Verhalten im Container (musl, 2 GiB) ist nicht gemessen.

### 1.6 Format der Prüfkette (SP-03)

- [x] Beschreibung in [audit-protokollierung.md](../development/module/audit-protokollierung.md), 15 Vektoren zur Darstellung, dazu Startwert, Ereignisse und ein Archivsegment. Nachweis: `pruefkette-format.test.ts` und `test_pruefkette_format.py` bestanden. Der Code änderte sich nicht, vorhandene Hashes bleiben gültig.

### 1.7 eric-bridge und tcms (D8, D6)

- [x] eric-bridge: Basisimage mit Digest, `npm ci --omit=dev`, CI lädt das FFI-Modul, `renovate.json`. tcms: `renovate.json`. Beides liegt in den Repositories auf dem Zweig `umbau/etappe-1`.
- [ ] Layout-Test der eric-bridge (`test/struct-layout.test.js`): nur gelesen, nicht ausgeführt, weil `koffi` lokal fehlt. Er läuft in ihrer CI.
- [ ] Der Trivy-Pin in tcms steht ohne Tag; Renovate erfasst ihn nicht.

### 1.9 Vertrag und Domain von tcms (SP-05)

- [x] Kopien auf `2467b23`, Oberfläche an den neuen Vertrag angepasst. Nachweis: Vertragstest 21 von 21 und Live-Suiten 45 von 45 gegen den echten Dienst dieses Commits mit PGlite.
- [x] Alle vier Kombinationen aus altem und neuem Dienst mit alter und neuer Konsole geprüft; daraus folgt das gemeinsame Ausrollen.
- [ ] Job `tcms-vertrag` mit Docker, PostgreSQL 18 und gebauten Images. Das Repository ist ohne Anmeldung lesbar (`git ls-remote`, 28. Dezember).
- [ ] Bedienprobe der neuen Anzeigen im Browser.
- [ ] Zeichenzähler in den Tax-CMS-Dialogen zählen unsichtbare Zeichen mit; der Dienst lehnt solche Eingaben mit einem Feldfehler ab.

## Gegenprüfung

Ein zweiter Prüfgang suchte Fehler im zusammengeführten Stand, ein dritter versuchte jeden Befund zu widerlegen.

- [x] **B-01 (mittel): Erstes `deploy` und `update` brachen bei Ablagen auf NFS mit `root_squash` ab.** Ursache: Die Konfigurationsprüfung startet den Worker samt neuem Mount, bevor `backup-dir-init` läuft. Weitere Einstiege: `doctor` nutzt dieselbe Prüfung; `tcms setup` und `fibu setup` siehe oben. Behebung: `env-check.compose.yml` startet beide Profile ohne Mounts; sie liest nur Umgebung und Compose-Secrets. Nachweis: dieselbe Probe vorher Exit 1, nachher Exit 0; neuer Test in `backup-rechte-compose.test.mjs`.
- [x] **T11-1 (mittel, im Widerlegungsgang als niedrig eingestuft): Gesicherter TypeScript-Stand kann im Pull Request Typfehler verdecken.** Ursache: TypeScript verwirft den Stand nicht bei jeder Option und nicht bei jeder Modul-Erweiterung. Der Schritt ist wieder entfernt; damit entfallen auch T11-4 und T11-5. T11-2 (Folge auch für `main`) ist nicht belegt und entfällt ebenfalls. `ci.yml`, `turbo.json` und `ci-caches.test.mjs` prüfen wie vorher.
- [x] **T11-3 (niedrig): Der erste Clienttyp ließ `$on` ohne `log` und erfundene Ereignisnamen durch.** Behebung: `Prisma.DefaultPrismaClient`. Nachweis: Typprobe mit drei erwarteten Fehlern.
- [x] **Guard 1.3 (hoch, zwei Lücken in der ersten kleinen Fassung):** `kanzleiAkteurTx`, die zentrale Prüfung der Actions von fibu und Tax-CMS, fehlte im Bestand, weil der Test Prüfungen am Namen erkennt. Ein fehlendes `await` vor `requireClientPageAccess` fiel nicht auf, weil die Funktion in `cache(…)` steckt. Beides ist behoben. Außerdem braucht jetzt jeder Einstieg unter `clients/[id]` eine Prüfung, auch wenn er Daten nur über einen Dienst liest.
- [x] **PK-1 (niedrig): Kein Vektor prüfte die Grenze 2^32-2** der ganzzahligen Schlüssel. Ergänzt. **PK-5:** Zerlegte Umlaute ergänzt, damit eine Unicode-Normalisierung auffällt.
- [x] **PK-2 (niedrig): Die Regel versprach zu viel.** Kein Test liest den Text der Formatbeschreibung. Regel, Beschreibung und Skript sagen das jetzt.
- [x] **ZUS-2 (niedrig): Die Anleitung zum Abschließen eines Ereignisses war strenger als der Dienst.** Berichtigt nach `hindernisEreignis` in tcms.
- [x] PK-3, PK-4, PK-6 und PK-7 haben keine praktische Folge. Die ungenauen Sätze in Beschreibung und `archive.ts` sind trotzdem berichtigt; der Satz zu Binärdaten in AUDIT-HASH-CHAIN-001 (PK-6) blieb.

## Prüfläufe

Am zusammengeführten Stand in einer Kopie mit Node 24, ohne Docker-Daemon und Redis:

| Lauf                                                                          | Ergebnis                                                                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Typprüfung aller Pakete, Apps und Skripte                                     | ohne Fehler                                                                                                                           |
| ESLint, Prettier, Guards aus `pnpm lint`, Lieferketten- und Pin-Guards        | grün                                                                                                                                  |
| Fachkatalog `check` und `diff`, Dokumentationslinks                           | grün, 97 Regeln                                                                                                                       |
| Unit-Tests Web                                                                | 11.528 bestanden, 0 rot mit 24 Prozessen. Mit 71 Prozessen laufen einzelne taxone-Tests in die Zeitgrenze (2 rot, am Ausgangsstand 5) |
| Unit-Tests Worker                                                             | 737 bestanden, 2 rot (`beenden-ohne-redis`, `ohne-redis`), am Ausgangsstand ebenso                                                    |
| Unit-Tests der übrigen Pakete                                                 | grün                                                                                                                                  |
| Skript-Tests, Prüfkette in Python                                             | grün bis auf zwei Fälle in `ci-caches`, die am verlinkten `node_modules` der Kopie scheitern, am Ausgangsstand ebenso                 |
| Betrieb: `ops-lib`, `ops-tcms`, `ops-fibu`, Redteam-, Pin- und Recovery-Tests | 183, 79 und 70 bestanden, übrige grün; 1 rot in `ops-lib` (`test_run_restore_reaches_the_restore_cli`), am Ausgangsstand ebenso       |
| Datenbanktests mit PGlite 17.5: `db`, Web, Worker, Evidence, Mail             | 1.084, 1.456, 291, 86 und 24 bestanden, dieselben Fehler wie am Ausgangsstand. In `db` zwei Wackler, einzeln wiederholt gleich        |
| Datenbanktests zu den beiden Korrekturen aus der Leseprüfung                  | 6 neue Tests grün, vorher rot                                                                                                         |
| Produktionsbuild und `verify-standalone-trace.mjs`                            | bestanden, Paket 254 MB                                                                                                               |

Unter PGlite scheitern 111, 108, 27, 19 und 0 Tests auch ohne die Änderungen, vor allem Wettläufe und Funktionen von PostgreSQL 18. Dafür zählt allein die CI. Der Web-Lauf fand nach allen Korrekturen statt. Die übrigen vier liefen vor der Gegenprüfung; seither hat sich an ihrem Laufzeitcode nichts geändert. Nicht ausgeführt: `ci-apt.test.sh` (siehe Nebenbefunde), `shellcheck` (nicht installiert) und die frische Installation mit leerem Store. Abhängigkeiten sind unverändert.

## Übernommene offene Punkte

- [ ] [Vertragsanpassung](2026-12-26-vertragsanpassung.md#offen): gemeinsames Ausrollen und Bedienprobe der Dialoge.
- [ ] [Nachprüfung](2026-12-26-nachpruefung.md): `backup-files`, `backup-full` und `backup-offsite` mit echtem Docker. **Nachtrag 31. Dezember 2026:** `backup-full` ist [geprüft](2026-12-31-umstieg-und-rueckweg.md#vollsicherung-mit-age), die beiden anderen nicht.
- [ ] [Vollprüfung vom 1. Oktober](2026-10-01-vollpruefung.md): Ein harter Abbruch kann Restore-Laufdateien oder eine Drill-Datenbank zurücklassen.
- [ ] [Vollprüfung vom 21. Dezember](2026-12-21-vollpruefung.md): M2 (Dokumente vertraulicher Analysen in der allgemeinen Liste) und M89 (Timer ohne Mandantenzugriff beenden) sind vorläufig umgesetzt und warten auf eine Entscheidung. Die Ausnahme zu M89 steht jetzt ausdrücklich in `mandantenzugriff.ausnahmen.ts`. Früher importierte BWA mit falschen Werten werden nicht umgerechnet.
- [ ] Fachliche Freigabe: Alle 97 Regeln sind ungeprüft.

## Nebenbefunde, nicht geändert

- `@pdf-lib/fontkit` bricht bei seltenen Folgen von Akzentzeichen mit einem `TypeError` ab (etwa U+0301 vor U+031B). Eine Rechnung mit solchem Text scheitert.
- `scripts/tests/ci-apt.test.sh` kann auf einem Entwicklerrechner über `sudo` das echte `apt-get` aufrufen.

## Nachtrag vom 28. Dezember 2026: Läufe mit Docker

Die oben offenen Läufe sind mit den Befehlen aus `ci.yml` lokal nachgeholt, Stand `e293d456`:

- [x] Datenbanktests auf PostgreSQL 18, Image-Bau, Jobs `restore`, `upgrade-path`, `tcms-vertrag` und `e2e-paranoid` (320 bestanden), Layout-Test der eric-bridge mit `koffi`, Ops-Tests und shellcheck.
- [x] Release-Smoke, Start des Workers mit dem neuen Mount, Update einer bestehenden Installation und der S3-Zugang des Webdienstes (S1): mit dem Stand der [Etappe 2](2026-12-28-umbau-etappe-2.md#prüfläufe).
- [ ] Offen bleiben ein Lauf in Forgejo, die Bedienprobe der neuen Tax-CMS-Anzeigen und die übrigen Punkte oben.
