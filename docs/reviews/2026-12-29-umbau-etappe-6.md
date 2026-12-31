# Umbau, Etappe 6 (29. und 30. Dezember 2026)

- Auftrag: Etappe 6 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 6.1 bis 6.7: Dienste und Betriebs-CLI. „Dienste“ sind das Tax-CMS (tcms) und fibu, die als eigene Repositories neben der Konsole laufen.
- Ausgangsstand: `e293d456`. Geprüfter Stand: `7d880eb97`, siehe [Prüfläufe](#prüfläufe); ältere Nachweise nennen ihren Stand.
- Regeln: TCMS-DIENST-001, FIBU-DIENST-001, TCMS-AKTEUR-001, FIBU-AKTEUR-001, ASSURANCE-PROFESSIONAL-REVIEW-001, in fibu FIBU-AUDIT-TRAIL-001. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Prüfung durch KI. Eine fachliche Freigabe ist damit nicht verbunden.
- Commit-Kennungen: `32b33fb1` ist `main` vor dem Umbau, `e293d456` Etappe 1. Die übrigen Kennungen der Konsole bezeichnen Arbeitsstände von vor dem Zusammenfassen zu wenigen Commits und sind im Repository nicht zu finden. Der Endstand ist `7d880eb97`; sein Programm ist das von `e8a397f36`, danach änderten sich nur die Formatierung eines Tests, BusyBox in den Images von Web und Worker und Dokumentation. Wie die Stände zusammenhängen, steht am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Entwurfsentscheidungen: [ADR 0017](../adr/0017-gemeinsamer-dienst-client.md), [ADR 0018](../adr/0018-betriebswerkzeuge-im-container.md), [ADR 0026](../adr/0026-betriebs-cli-in-typescript.md). Alle drei sind Vorschläge und noch zu bestätigen.

## Ergebnis

6.1 bis 6.6 sind umgesetzt und lokal geprüft. Von 6.7 ist der Fachkatalog erledigt; **der Schnitt von taxone ist offen.** Zwei Punkte der [Schlussprüfung](#schlussprüfung) betrafen die CLI, der Rückweg auf 0.3.0 und `backup-full`. Beide sind behoben, auch der Rückweg aus einem abgebrochenen Update ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)). Der Umstieg von `v0.2.1` ist samt Rückweg an einer Installation geprüft ([Nachweis](#umstieg-und-rückweg-an-installationen)). Ebenso geprüft sind der Umstieg mit Tax-CMS und fibu und drei [Erstinstallationen](#erstinstallation-auf-leeren-servern), die letzte am Stand `e8a397f36`. Offen bleibt der erste Lauf in Forgejo. **Die [Schlussprüfung](#schlussprüfung) aller Etappen und die Liste der [bekannten Mängel](#bekannt-und-nicht-behoben) stehen in diesem Bericht.**

| Schritt | Wirkung                                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1     | fibu prüft Zeitstempel mit dem korrigierten Prüfer der Konsole. Ein wöchentlicher Lauf meldet veraltete Kopien zwischen den Repositories |
| 6.2     | Beide Dienste nennen ihren Vertragsstand. Passt er nicht, sagen Integrationsseite, `doctor` und `status`, welche Seite älter ist         |
| 6.3     | Ein Client und ein Web-Rahmen für beide Dienste, 1.068 Codezeilen weniger (3.079 statt 4.147)                                            |
| 6.4     | Ein Betriebsmodul für beide Dienste, in diesem Schritt 981 Codezeilen weniger. Befehle, Dateien und Formate bleiben                      |
| 6.5     | Sicherung, Restore, Prüfungen und Erstanlage laufen in einem Einmal-Container. Der Server braucht kein pnpm und keine npm-Pakete mehr    |
| 6.6     | Die Regeln der `.env` und der Ablauf einer Rotation stehen einmal, in TypeScript. Gleichzeitige Aufrufe verlieren keinen Wert            |
| 6.7     | Die erzeugte Katalogdatei (rund 2 MB) ist nicht mehr eingecheckt, jede Ausnahme hat eine eigene Datei. taxone ist unverändert            |

Codezeilen sind ohne Leerzeilen, Kommentare und Tests gezählt.

## Beim Ausrollen beachten

- **Keine Migration** aus dieser Etappe. Derselbe Stand enthält aber die Migrationen der übrigen Etappen.
- **Konsole und Dienste gemeinsam aktualisieren.** Beide Seiten lesen `GET /v1/health` streng. Eine neue Konsole weist einen Dienst ohne Vertragsstand ab, eine alte Konsole einen Dienst mit dem neuen Feld. fibu zählt zur Bereitschaft: `/api/health` antwortet dann mit 503, und `deploy` oder `update` enden mit „Health-Smoke fehlgeschlagen“. Beim Tax-CMS melden nur dessen Seiten „derzeit nicht erreichbar“. Am Code gelesen; ein `deploy` gegen ein externes fibu mit anderem Stand lief nicht.
  - `managed` (die CLI betreibt den Dienst): Beide wechseln im selben Lauf.
  - `external` (der Dienst läuft anderswo): beide im selben Wartungsfenster, fibu zuerst ([fibu-Betrieb](../operations/fibu-betrieb.md); für das Tax-CMS [Anbindung, Abschnitt 1](../development/tcms-anbindung.md#1-vendorte-pakete-vertrag-und-domain)).
- **Reihenfolge der Repositories:** tcms und fibu vor der Konsole übernehmen, ohne Squash und ohne Rebase. Die Dateien `VENDOR.json` der Konsole nennen deren Commits; fehlen sie dort, finden die CI-Jobs `tcms-vertrag` und `fibu-vertrag` ihre Quelle nicht.
- **Images und Digests** der beiden Dienste fehlen noch in `infra/compose/tcms-release.env` und `fibu-release.env`, auch in `main`. Ohne sie starten verwaltete Dienste im Release-Kanal nicht. Sie entstehen erst nach der Übernahme von tcms und fibu, aus den Commits in `VENDOR.json`; `verify-tcms-pins.sh` und `verify-fibu-pins.sh` prüfen das nicht.
- **Von `main` mit verwaltetem fibu:** Das Pflichtbackup der alten CLI bricht ab, weil sie die Geheimnisse von fibu nur als Dateien findet. Verloren geht nichts. Mit `FIBU_SERVICE_TOKEN_FILE` und `FIBU_ACTOR_PRIVATE_KEY_FILE` im Aufruf gelingt es ([Befehl](../operations/release.md#2-update-einspielen-betreiber-seite)).
- **Node.js muss auf dem Server bleiben** (`>=24.11.0 <25`). Jeder Befehl, der die `.env` liest, braucht es. Der 1-Klick-Weg installiert es vor der ersten `.env`.
- **Geplante Sicherungen von Tax-CMS und fibu:** cron findet Node nur in `/usr/bin`, `/bin` und `/usr/local/bin`. Wer es mit nvm installiert hat, verlinkt es nach `/usr/local/bin/node` oder setzt `PATH` in der crontab vor dem Block. `doctor` meldet den Fall als `TCMS_BACKUP_NODE` oder `FIBU_BACKUP_NODE`.
- **Eigene Skripte anpassen:** `pnpm verify:chain`, `pnpm secret-box:rewrap` und ähnliche Aufrufe auf dem Server heißen jetzt `./taxtronik werkzeug …`:

  ```bash
  ./taxtronik werkzeug verify-chain [--target-url <url>]
  ./taxtronik werkzeug verify-deploy
  ./taxtronik werkzeug client-access [--alt <Datenbank>] [--json <Datei>]
  ./taxtronik werkzeug restore-selftest
  ./taxtronik werkzeug secret-box-rewrap [--dry-run]
  ./taxtronik werkzeug interne-ablage-zurueck
  ```

- **`.env` mit doppelten Schlüsseln prüfen:** Es gilt überall der letzte Eintrag. Ein Teil der CLI las bisher den ersten.
- **Speicher:** Ein Werkzeug darf 2 GB belegen, bei Bedarf über `WERKZEUG_MEM_LIMIT` mehr.
- **pnpm noch einmal für das Update von `v0.2.1`:** Die Sicherung davor läuft mit der alten CLI. Deren `backup-full` scheitert ohne root und lässt unverschlüsselte Reste liegen; Abhilfe und Aufräumen stehen in [release.md, 2.4](../operations/release.md#24-einmaliger-umstieg-von-v021), Schritt 11. Danach können pnpm und `node_modules` entfallen, solange kein Rückweg auf `v0.2.1` gebraucht wird.
- **Rückweg:** `./taxtronik rollback` allein genügt nur, wenn das Update keine Migration enthielt. Das einzige frühere Release ist `v0.2.1`; dorthin führen nur die Handgriffe aus [Disaster Recovery, Abschnitt 9.4](../operations/disaster-recovery.md#94-zurück-auf-v021), mit pnpm 11.20.0 auf dem Host. **Nach `v0.2.1` gehört der Dump, den das Update vor seinen Migrationen angelegt hat, nicht der neueste: `v0.2.1` bemerkt die Verwechslung nicht und läuft auf der Datenbank des neuen Stands.** Vor dem letzten Befehl prüfen, dass 159 Migrationen eingetragen sind. `v0.2.1` kennt weder Tax-CMS noch fibu: Einen verwalteten Dienst vorher mit `./taxtronik tcms disable` oder `fibu disable` abschalten. Das Runbook nennt diesen Schritt. Die Daten bleiben erhalten.

## Checkliste

### 6.1 Kopien zwischen den Repositories (SP-04, D2)

- [x] **SP-04 behoben.** Ursache: Eine Korrektur in der Konsole reist nicht mit den Kopien mit, und kein Lauf bemerkte das. fibu wies deshalb gültige Zeitstempel mit SHA-384 und SHA-512 ab. fibu hat jetzt Prüfer, Testdateien und Vorlagen der Konsole. Gegenprobe: Mit dem alten Prüfer sind 7 von 36 Tests rot. Regel: FIBU-AUDIT-TRAIL-001 in fibu.
- [x] Weitere überholte Kopien in fibu gesucht und nachgezogen: `packages/kalender` und `packages/contract/src/basis`.
- [x] `scripts/vendor/rueckstand.mjs` vergleicht jede Kopie mit den Commits ihrer Quelle, in beiden Richtungen. Nachweis: `vendor-rueckstand.test.mjs`, 9 Tests, darunter „meldet eine veraltete Kopie mit Datei und Commit, in beiden Richtungen“. Lauf gegen lokale Repositories: vorher 5 veraltet, 14 aktuell; danach 19 aktuell. Vier Kopien aus taxone und die Kopien in taxone selbst blieben ungeprüft, weil das Repository nicht vorlag.
- [x] Der Workflow `vendor-rueckstand.yml` läuft montags und von Hand. Er steht neben der CI und hält weder Merge noch Release auf.
- [ ] **Der Workflow lief noch nie auf dem Runner.** Er klont ohne Anmeldung. Kann der Runner ein Repository so nicht lesen, steht dort „NICHT GEPRÜFT“, und der Lauf bleibt grün. Nach dem ersten Lauf das Protokoll ansehen.
- [ ] **Die fibu-Kopie von `scripts/fachkatalog` ist seit 6.7 veraltet**; der Lauf meldete deshalb 1 veraltet, 18 aktuell. Am Endstand ist er nicht wiederholt. Beim Nachziehen dort auch `fachkatalog-voll.json` löschen und die Hinweise in `AGENTS.md` anpassen.
- [ ] Kann Git ein Repository nur teilweise lesen, bricht der Lauf mit einer Fehlerspur ab statt mit „NICHT GEPRÜFT“. Randfall, nicht behoben.

### 6.2 Vertragsstand in `health` (D1)

- [x] Der Vertragsstand ist ein SHA-256 über die Quellen des Vertrags. Der Dienst rechnet ihn beim Bau, die Konsole beim Übernehmen (`packages/{tcms,fibu}-contract/vertragsstand.json`). Mit `sha256sum` unabhängig nachgerechnet: gleich in Konsole und beiden Diensten.
- [x] Das strikte Lesen bleibt. Eine lesbare Antwort mit anderem Stand ist ein Hinweis, eine unlesbare eine Störung, die die ältere Seite nennt. Nachweis: `checks.test.ts` („lesbare Antwort bleibt erreichbar, mit Hinweis“, „unlesbare Antwort nennt die ältere Seite als Ursache“, je Dienst) und `presentation.test.ts` der Integrationsseite.
- [x] **Offener Punkt aus [Etappe 1](2026-12-28-umbau-etappe-1.md#beim-ausrollen-beachten) erledigt:** `doctor` bemerkt einen abweichenden Vertragsstand (`TCMS_VERTRAG`, `FIBU_VERTRAG`, Stufe `WARN`), `./taxtronik tcms status` und `fibu status` zeigen ihn. Nachweis: `ops-tcms.test.sh` (`test_contract_state_names_the_older_side`, `test_doctor_reads_the_contract_state_from_the_health_log`), `ops-fibu.test.sh`. Die Prüfung der Image-Pins vergleicht weiterhin nur Digests.
- [x] Vertragssuiten gegen die gebauten Dienste mit den Befehlen aus `ci.yml`: Tax-CMS 21 von 21, fibu 17 von 17. Mit den getrennten Zugängen für Kanzlei und Portal sind es 26 und 22 ([Etappe 5](2026-12-29-umbau-etappe-5.md#52-portal-als-eigener-prozess-s2)).
- [ ] Die Liste früherer Stände ist noch leer, weil das Feld neu ist. „Dienst älter“ ergibt sich heute nur aus dem fehlenden Feld. Prüfen beim nächsten geänderten Vertrag.
- [ ] Bedienprobe der Anzeige auf der Integrationsseite mit einem wirklich älteren Dienst.

### 6.3 Ein Client und ein Web-Rahmen (D4, W5)

- [x] Transport, Frist, Wiederholung, Schutzschalter und Fehlerklassen stehen in `packages/http-utils/src/dienst-client/`, der Ablauf von Seite, Aktion und Route in `apps/web/src/server/dienstanbindung/`. Je Dienst bleiben ein Profil, die Abbildung der handelnden Person und die Texte ([Entwicklerdoku](../development/dienst-client.md)).
- [x] Umfang ohne Tests, `e293d456` gegen jetzt:

  | Bereich                | Vorher | Jetzt |
  | ---------------------- | -----: | ----: |
  | `packages/tcms-client` |    889 |   157 |
  | `packages/fibu-client` |  1.064 |   191 |
  | `packages/http-utils`  |    482 | 1.421 |
  | Web-Rahmen Tax-CMS     |    746 |   237 |
  | Web-Rahmen fibu        |    966 |   343 |
  | gemeinsamer Web-Rahmen |      0 |   730 |
  | **Summe**              |  4.147 | 3.079 |

- [x] **Alt gegen neu verglichen**, rund 80 Antwortfälle je Lese- und Schreibaufruf gegen einen lokalen HTTP-Server: fibu in 158 von 158 Fällen gleich. Tax-CMS in 142 gleich, der Rest weicht gewollt ab: Als Erfolg gilt nur der Status aus dem Register, ein Zeitlimit des Dienstes ist als solches erkennbar, ein Konflikt nennt die Felder. Kein Schreibaufruf ging zweimal hinaus; bei 200 gleichzeitigen Aufrufen vermischten sich weder Token noch Person.
- [x] **Geändertes Verhalten beim Tax-CMS:** Alle Versuche eines Aufrufs teilen sich eine Frist (`packages/tcms-client/src/__tests__/client.test.ts`). Eine Seite wartet insgesamt höchstens 50, eine Aktion 45 Sekunden; das prüfen `server/fibu/__tests__/{seite,aktion}.test.ts` am gemeinsamen Rahmen, einen eigenen Test beim Tax-CMS gibt es nicht. Ungültige Kennungen in der Adresse ergeben 404 (`server/tcms/__tests__/{seite,route}.test.ts`).
- [ ] **Widerspruch beim Zeitlimit des Reverse-Proxys:** TCMS-DIENST-001, FIBU-DIENST-001 und die Entwicklerdoku begründen die Fristen mit 60 Sekunden in nginx. Die Vorlage `infra/nginx/taxtronik.conf.example` setzt für Seiten 300. Die Fristen passen zu beidem; Texte nicht geändert.
- [x] **Geändertes Verhalten bei fibu:** Scheitert eine mehrstufige Aktion nach dem ersten Schreibzugriff, lädt die Seite neu und zeigt, was schon gespeichert ist. Nachweis: `server/fibu/__tests__/aktion.test.ts` („scheitert ein späterer Schritt, zeigt die Seite trotzdem, was fibu schon angenommen hat“).
- [x] Die Zugriffsprüfung jeder Dienstroute sichert `dienstrouten-einstieg.test.ts`; er ersetzt zwei getrennte Prüfungen.

### 6.4 Gemeinsames Betriebsmodul (D7, T4)

- [x] `scripts/ops/dienst.sh` enthält Einrichtung, Sicherung, Restore, Rotation, Status und `doctor` für beide Dienste; Unterschiede stehen in einer Tabelle. `scripts/release/verify-dienst-pins.sh` ersetzt zwei fast gleiche Prüfungen, die alten Namen rufen es auf.
- [x] Codezeilen des Schritts: 10.666 auf 9.685. Andere Schritte des Umbaus haben mehr hinzugefügt, als dieser gespart hat: Am Endstand hat das Betriebsmodul 10.919 Codezeilen, in `main` waren es nach derselben, etwas anders abgegrenzten Zählung 10.633.
- [x] Befehle, Zustandsdateien, Pfade und Formate sind gleich geblieben. Nachweis: `ops-tcms.test.sh` (82), `ops-fibu.test.sh` (70), die Red-Team-Suiten und beide Restore-Suiten gegen PostgreSQL 18 (`tcms-restore-postgres` 18, `fibu-restore-postgres` 21). In Menüs, `status` und `doctor` weichen einzelne Formulierungen ab.

### 6.5 Werkzeuge im Einmal-Container (T3)

- [x] Backup, Restore, Deploy-Prüfung, Erstanlage, n8n-Anbindung und Passwort-Reset laufen im Worker-Image, einmal je Aufruf: ohne Linux-Capabilities, mit schreibgeschütztem Dateisystem, ohne Internet. Nur ein Restore in eine Datenbank außerhalb bekommt einen Weg hinaus. Nachweis: `werkzeug-compose.test.mjs` (5), `ops-lib.test.sh` (`test_werkzeug_runs_only_the_pinned_worker_image`, `test_werkzeug_command_accepts_only_known_tools`, `test_restore_keeps_the_target_password_out_of_arguments`).
- [x] **Probe mit echten Containern**, Probedaten, signiertem Manifest und lokaler Registry. pnpm, npm und npx waren auf dem Host gesperrt, außer für die CLI von `v0.2.1` bei Update und Rückweg. Damit lief auch das Update über `./taxtronik`, das [Etappe 2](2026-12-28-umbau-etappe-2.md#prüfläufe) nur am Code gelesen hatte. Die Probe fand vor der Zusammenführung mit den übrigen Schritten statt, ohne den Lesedienst aus Schritt 5.4:

  | Vorgang                                        |                                                 Dauer |
  | ---------------------------------------------- | ----------------------------------------------------: |
  | Erstinstallation                               |                                                  59 s |
  | Update von `v0.2.1`, vier Läufe                | 97 bis 138 s, App zweimal kurz weg (rund 28 und 10 s) |
  | `backup`                                       |                                                   7 s |
  | Restore in eine eigene Datenbank               |                                                  15 s |
  | Restore der Betriebsdatenbank, dann `rollback` |                                         20 s und 18 s |
  | `restore-selftest`                             |                                                  13 s |
  | Zurück auf `v0.2.1` nach Runbook 9.4           |                                                  70 s |

- [x] Dabei gefunden und behoben: `rollback` auf `v0.2.1` scheiterte an fehlenden Prüfdateien der GwG-Invarianten, auch schon vor dem Umbau (`test_rollback_checks_gwg_invariants_with_the_source_release`). Der Worker hing beim Neustart von Redis drei Minuten und stoppt jetzt vorher (`test_start_apps_includes_the_n8n_runner_and_lesedienst_when_defined`).
- [x] **Update mit dem zusammengeführten Stand**, einschließlich Lesedienst: von `v0.2.1` und von `main`, je samt Rückweg, auch mit Tax-CMS und fibu ([Nachweis](#umstieg-und-rückweg-an-installationen), Stände `23e17691b` und `d52b6dd31`). Am Stand `e8a397f36` lief das Update von `main` mit Traefik erneut, am Endstand noch einmal ([Nachweis](#umstieg-und-rückweg-an-installationen)). `scripts/release/smoke-release-images.sh` lief im lokalen Release-Lauf mit frisch gebauten Images grün, zuletzt am Endstand.
- [x] **Erstinstallation mit dem zusammengeführten Stand** auf zwei leeren Servern ([Nachweis](#erstinstallation-auf-leeren-servern), Stand `23e17691b`).
- [x] **Erstinstallation mit den Korrekturen daraus:** mit verwaltetem Traefik im ersten Anlauf gelungen ([Nachweis](2026-12-31-erstinstallation-traefik.md#nachtrag-vom-31-dezember-2026-neue-installation-am-stand-e8a397f36), Stand `e8a397f36`). Was dabei nicht geprüft ist, steht [unten](#erstinstallation-auf-leeren-servern).
- [x] `backup-full` und verwaltetes Traefik mit echten Containern geprobt ([Vollsicherung](2026-12-31-umstieg-und-rueckweg.md#vollsicherung-mit-age), [Traefik](#umstieg-und-rückweg-an-installationen)).
- [x] Verwaltetes Tax-CMS und fibu mit echten Containern: Update, Rückweg, Sicherung samt beiden Dumps ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md#tax-cms-und-fibu), Stand `d52b6dd31`).
- [ ] Mit echten Containern nicht geprobt: verwaltetes Signal und die eric-bridge.
- [x] **Abgleich der Zugriffsrechte auf dem Server:** Er gehört jetzt zu den Werkzeugen im Container, als `./taxtronik werkzeug client-access` ([Anleitung](../operations/day-2-operations.md#zugriff-je-person-prüfen)). Der frühere Aufruf brauchte npm-Pakete und eine Datenbank auf `localhost:5432`. Nachweis: `ops-lib.test.sh` und zwei Läufe an gefüllten Testinstallationen ([Etappe 3](2026-12-29-umbau-etappe-3.md)).
- [x] **Unterlagen ohne pnpm:** Der Schlüsselwechsel in `secret-rotation.md` nennt `./taxtronik werkzeug secret-box-rewrap`. Compose wird ab 2.24.4 verlangt; ältere Versionen kennen `!override` nicht.
- [ ] **Veralteter Text:** `AGENTS.md`, „Abhängigkeiten und Deployment“ Nr. 4, nennt einen pnpm-Pin in `scripts/ops-lib.sh`. Den gibt es dort nicht mehr. Die Datei ist nicht geändert, weil sie Vorgaben des Inhabers enthält. ACCESS-TENANT-RLS-001 ist berichtigt.

### 6.6 Betriebs-CLI in TypeScript (T5)

- [x] `scripts/ops/betrieb.mts` ist die einzige Fassung der `.env`-Regeln und des Ablaufs einer Rotation. Node führt die eingecheckte Datei direkt aus, ohne Bündel, Bau und npm-Pakete. `scripts/env-tool.mjs` ist entfallen. Nachweis: `betrieb.test.mjs`, 26 Tests; 17 gezielt zurückgebaute Stellen machten je einen Test rot.
- [x] **Verdachtsfall „`.env` mit CRLF in `get_env`“ aus der [Nachprüfung](2026-12-26-nachpruefung.md) erledigt.** Ursache: Zwei Fassungen derselben Regeln; `get_env` nahm den ersten statt des letzten Eintrags und behielt das Zeilenende. Nachweis: „set schreibt Werte woertlich, load_env und get_env lesen sie ebenso“, „set ersetzt jede Zeile des Schluessels, haengt sonst an und behaelt CRLF“.
- [x] Geschrieben wird unter einer Sperre und vollständig neben der Datei. Nachweis: „gleichzeitige set_env verlieren keinen Wert“, „ein Abbruch waehrend des Schreibens hinterlaesst weder Halbes noch Kopien“. In der Gegenprüfung ließ sich jede Rotation nach einem harten Abbruch in jeder Phase fortsetzen.
- [x] Preis: 187 Codezeilen mehr, und jeder Aufruf startet Node. `doctor` braucht im Median 676 statt 534 ms, gemessen auf einem stark belasteten Rechner.
- [x] Windows-Skripte mit PowerShell 7.6.6 unter Linux: `windows-scripts-parse`, `windows-setup-reset`, `windows-docker-commands` ohne Fehler. `setup.ps1` und `Start-TaxTronik.ps1`, in [Etappe 2](2026-12-28-umbau-etappe-2.md#24-zugänge-zum-objektspeicher-s1-sp-06) nur gelesen, sind damit fehlerfrei geparst; ausgeführt ist von `setup.ps1` nur der abgebrochene Reset.
- [ ] Ein Lauf unter Windows selbst und mit Bash 5.1 (Ubuntu 22.04); geprüft sind Bash 5.2.37 und 5.3.9.
- [ ] Eine Rotation gegen laufende Dienste. Belegt sind Tests mit Attrappen.
- [ ] Release-Vertrag, Sperren und `doctor` sind weiter Bash. Der Plan sieht den Umzug schrittweise vor.

### 6.7 Fachkatalog (T8) und taxone (D3)

- [x] `fachkatalog-voll.json` entsteht nur noch auf Wunsch (`pnpm fachkatalog:export <datei>`); liegt sie wieder im Repository, meldet `pnpm fachkatalog:check` das als Fehler.
- [x] Jede Ausnahme ist eine Datei unter `docs/fachkatalog/ausnahmen/` (404 am Endstand). Parallele Zweige kollidieren nur noch bei gleicher Nummer. Nachweis: `fachkatalog.test.mjs` und `fachkatalog-pfade.test.mjs`, zusammen 44 Tests.
- [x] Die Prüfung liest alte und neue Commits. Über 400 Commits verglichen: 326 vorher und nachher grün, 73 beide rot, einer gewollt anders.
- [x] Kein Prüfstatus einer Regel wurde geändert. Nachweis: Vergleich der Regeldateien mit `e293d456`.
- [ ] **D3 taxone in Sichten und Kern teilen: nicht begonnen.** Die Änderung gehört in das taxone-Repository. Ein Entwurf zeigt 38 statt 66 übernommene Dateien und 11.770 statt rund 28.300 Zeilen, aber keinen messbaren Gewinn bei der Typprüfung.
- [ ] `pfade.json` liest die Diff-Prüfung nur aus dem Arbeitsbaum. Wer dort im selben Commit Pfade streicht, umgeht sie. Am Code gelesen, bestand schon vorher.

## Prüfläufe

Node 24.24.0, PostgreSQL 18. Lokal mit den Befehlen aus `ci.yml`, je Job in einem eigenen Docker-Daemon. **Alle 14 Jobs sind am Endstand `7d880eb97` grün,** jeder im ersten Anlauf. Für diesen Stand gilt die Tabelle, wo nichts anderes steht. Frühere Läufe stehen unter [Läufe der CI-Jobs](#läufe-der-ci-jobs).

| Prüfung                                                                       | Ergebnis                                                                |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Job `quality`, Befehle aus `ci.yml`                                           | grün; darin eine frische Installation mit leerem pnpm-Store, 916 Pakete |
| Unit-Tests Web, Worker, Mail, Evidence, GwG, Client-Pakete                    | grün; 11.716 Web, 783 Worker                                            |
| Typprüfung, ESLint, Prettier, Guards, `docs:check`                            | grün                                                                    |
| `pnpm fachkatalog:check`, `:diff` gegen `32b33fb1` und `e293d456`             | grün; 98 Regeln, 404 Ausnahmen                                          |
| Job `ops` samt shellcheck                                                     | grün                                                                    |
| Jobs `tcms-vertrag` und `fibu-vertrag`                                        | grün; 26 und 22                                                         |
| Job `restore`                                                                 | grün                                                                    |
| Job `db`                                                                      | grün                                                                    |
| Jobs `upgrade-path` und `deploy-readiness`                                    | grün                                                                    |
| Job `e2e-paranoid`                                                            | grün; 339 von 339                                                       |
| `security.yml`: `service-images` und `dependencies`                           | grün                                                                    |
| `security.yml`: `secrets`                                                     | grün, vor der Übernahme an der zusammengefassten Historie               |
| `release.yml` ohne Geheimnisse, samt Release-Smoke mit frisch gebauten Images | grün; keine Meldung HIGH oder CRITICAL mit verfügbarer Korrektur        |
| Update von `main` über `./taxtronik`, verwaltetes Traefik                     | grün                                                                    |
| Erstinstallation über `./taxtronik`, verwaltetes Traefik                      | grün, `e8a397f36`                                                       |
| Umstieg von `v0.2.1`, Rückwege, Tax-CMS und fibu verwaltet                    | grün, `23e17691b` und `d52b6dd31`; am Endstand nicht wiederholt         |
| Lauf in Forgejo, auch `vendor-rueckstand.yml`                                 | steht aus, erst nach dem Push möglich                                   |

## Gegenprüfung

Getrennte Prüfläufe haben Betriebsmodul, Fachkatalog, Client und Vertragsstand noch einmal gelesen und angegriffen. Behoben, je mit einem Test, der ohne die Korrektur rot ist, soweit nicht anders genannt:

- [x] **Hoch: Die Diff-Prüfung des Fachkatalogs wäre im Pull Request gescheitert.** Ursache: Sie lief lokal nur gegen den letzten Commit; gegen `main` fehlte die Zuordnung der drei Pin-Prüfungen. Ergänzt als Ausnahme FK-EXC-20261228-200; Nachweis ist der Lauf gegen `e293d456`.
- [x] **Mittel: Die geplante Sicherung der Dienste konnte ausfallen, ohne sich zu melden**, wenn cron kein Node findet. Früher brauchte sie keines. Jetzt warnen das Eintragen des Zeitplans und `doctor` (`test_schedule_warns_if_cron_finds_no_node`).
- [x] **Mittel: Rotation, `setup` und `disable` hingen am Lesedienst.** War nur dieser gestört, blieb eine Rotation stehen. Ursache war das Zusammenführen zweier Schritte (`test_service_restart_of_the_writers_ignores_the_lesedienst`).
- [x] **Mittel: Jede Antwort mit 200 galt als Dienst**, auch eine fremde Anmeldeseite. Die Antwort muss jetzt das Feld `datenbank` tragen (`test_external_health_check_sends_the_token_only_via_stdin`).
- [x] **Niedrig:** `tcms status` und `fibu status` behaupteten „antwortet nicht“, obwohl Adresse oder Token fehlten; der Rückstandslauf nannte eine Kopie von einem noch nicht übernommenen Zweig veraltet; die Reihenfolge bei externem fibu stand nirgends (nur Dokumentation).
- [x] Ohne Befund: Randfälle der `.env`, 24 gleichzeitige Schreibzugriffe, 60 Abbrüche, voller Datenträger, 23 Fälle des Dateiabrufs, Rollback mit verwaltetem Dienst wird abgelehnt.
- [ ] Niedrig, nicht geändert: Ohne Node nennen `update` und `rollback` nur „Command 'node' nicht gefunden.“ statt der nötigen Version.
- [x] Niedrig: `kontofragen.test.tsx` war unter Last einmal rot. Vermutete Ursache: Der Test prüfte das Scrollen, bevor es stattfand; er wartet jetzt darauf. Nachgestellt ist der Fehler nicht.
- [ ] Niedrig, nicht geändert: `kontext-ueberblick.db.test.ts` im Tax-CMS schwankt unter Last, schon vor dem Umbau.

## Entscheidungen der Kanzlei

Alle Punkte gelten so im Code und warten auf Bestätigung.

- [ ] **Node bleibt auf dem Server** (ADR 0026; Frage aus dem [Umbauplan](2026-12-27-strukturpruefung-und-umbauplan.md#entscheidungen)). Jetzt: Node 24 ohne npm-Pakete prüft Manifest und `.env`. Alternative: ein Container für jeden Zugriff auf die `.env`, der ohne laufendes Docker nicht ginge.
- [ ] **Werkzeuge im Worker-Image** (ADR 0018). Jetzt: Sie sind Teil des signierten Worker-Images und arbeiten mit dem Datenbank-Superuser, solange der Aufruf läuft. Alternative: ein eigenes Image mit eigenem Digest im Release.
- [ ] **Abweichender, aber lesbarer Vertragsstand ist nur ein Hinweis** (ADR 0017). Jetzt: Die Bereitschaft bleibt grün. Alternative: `/api/health/detail` meldet eine Störung und löst den Alarm aus.
- [ ] **Veraltete Kopien halten nichts auf.** Jetzt: Der Wochenlauf wird rot, Merge und Release gehen weiter. Alternative: ein Pflichtjob in der CI, der bei jeder Änderung in einem anderen Repository blockieren kann.
- [ ] **Frist für das Tax-CMS.** Jetzt: Eine Seite wartet höchstens 50, eine Aktion 45 Sekunden. Alternative: eine Frist je Versuch wie bisher; dann kann ein Reverse-Proxy mit kürzerem Limit vorher abbrechen, und statt des Hinweises „nicht erreichbar“ erscheint dessen Fehlerseite.
- [ ] **Reine Teständerungen brauchen keine Ausnahme im Fachkatalog**, solange kein Nachweis einer Regel betroffen ist. Alternative: wie bisher eine Ausnahme je Änderung.
- [ ] **Rückweg auf `v0.2.1` nur mit Handgriffen.** Jetzt: pnpm auf dem Host und die Schritte aus dem Runbook. Alternative: die neue CLI nimmt auch Sicherungen von vor der Trennung der Datenbankrollen an.

## Schlussprüfung

Vier unabhängige Läufe prüften am 30. Dezember den Stand `c81125806`: Portalgrenze, Betrieb, Vorgaben der Kanzlei und Umfang des Codes. Drei weitere stellten die Befunde nach. Vier entfielen dabei, weil die Fachregeln das Verhalten so vorsehen: Namen gesperrter Mandanten an drei Stellen (B4) und wer interne Notizen liest (REQ-INTERNAL-COMMENT-001). Neun blieben. Nach der Behebung prüften weitere Läufe nach und fanden neue Punkte. „Älter“ heißt: bestand schon in `main`. Abgehakt ist, was im Stand `23e17691b` steht und dort grün war; am Endstand sind die Tests dazu erneut grün ([Läufe](#läufe-der-ci-jobs)).

### Die neun Befunde

- [x] **Hoch, Umbau: Das Anhalten des Portals beendete nicht jede Anweisung.** Ein aufwendiges `xpath` rechnete nach 35 Minuten noch und hielt die Prüfkette gesperrt. Ursache: PostgreSQL wertet das Signal zum Beenden nur an bestimmten Stellen aus. Jetzt beendet der Befehl den Prozess nach fünf Sekunden hart und wartet, bis PostgreSQL wieder annimmt. Nachweis: `portal-anhalten-echt.test.mjs`; an einem zweiten Aufbau waren 20 solche Sitzungen nach 6,3 Sekunden beendet.
- [x] **Hoch, älter: Viele große Texte aus dem Portal beendeten den Kanzleiprozess,** bei jedem Aufruf von Kalender und Mandantenakte und auch bei angehaltenem Portal. Ursache: Abfragen ohne Obergrenze, und die Datenbank ließ je Zeile 1 MiB zu. Beides ist begrenzt. Im Labor mit 100.000 Einträgen je Art, 193 Seiten und 20 Routen: vorher beendeten zehn davon ihren Prozess, nachher keine. Nachweis: `portalmengen-db.test.tsx`, `listen-umfang-db.test.tsx`, `portalzeilen-groesse.test.ts`.
- [x] **Hoch, Umbau: Der Rückweg auf 0.3.0 endete mit angehaltenen Diensten.** Ursache: `rollback` setzt die Versionierung von `general` aus (C29), die eigene Abschlussprüfung verlangte sie. Sie nimmt das jetzt nur bei diesem Rückweg und nur an `general` hin. Nachweis: `test_rollback_vor_die_trennung_besteht_die_abschlusspruefung`, `deploy-readiness.test.ts`; zweimal unabhängig an einer Installation gelaufen.
- [x] **Mittel, älter: Erfundene Einwilligung.** Ein übernommenes Portal konnte eine Einwilligung mit eigenem Hinweistext eintragen, die niemand erteilt hat. Die Datenbank lässt angemeldete Kontakte jetzt nur widerrufen. Regel: DSGVO-CONSENT-SNAPSHOT-001. Nachweis: `angriff-portal-einwilligung.test.ts`, 14 Fälle, ohne die Migration 13 rot.
- [x] **Mittel, Umbau: `backup-full` startete ein angehaltenes Portal wieder.** Es bleibt jetzt aus, solange die Kanzlei läuft, ebenso bei `setup`, `disable` und den Rotationen von Tax-CMS und fibu. `deploy`, `update` und `rollback` starten es. Nachweis: `test_full_backup_achtet_ein_angehaltenes_portal`, `test_service_restart_leaves_a_stopped_portal_stopped`.
- [x] **Niedrig, älter: Jahr eines Vorgangs ändern.** Hing ein Schritt eines gesperrten Mandanten davon ab, verlangte die Meldung, Verbindungen zu entfernen, die die Seite nicht zeigt. Sie sagt das jetzt und verweist an Partner oder Admin, ohne Namen (B4). Regel: WORKFLOW-DEPENDENCY-001. Nachweis: `abhaengigkeit-gesperrt-db.test.tsx`.
- [x] **Niedrig, älter: Wieder geöffnete Anforderung.** Die neue Antwort meldete sich nicht, solange der Hinweis zur ersten ungelesen war. Das Wiederöffnen erledigt ihn jetzt, auch den zu einer abgewiesenen Datei. Warnungen zum Versand bleiben offen. Regel: REQ-LIFECYCLE-001. Nachweis: `form-hint-db.test.ts`.
- [x] **Niedrig, Umbau: Abgewiesene Antwort.** Das Portal nannte die Anforderung abgeschlossen, obwohl der Virenscanner die Datei abgewiesen hatte. Seite und Übersicht sagen jetzt, dass sie fehlt, auch bei Formularen zu einer Anforderung. Bei Mandantenpost und einzeln versandten Formularen steht es nur an der Datei. Regel: REQ-LIFECYCLE-001. Nachweis: `antwort-dokument-db.test.tsx`, `rejected-answer.test.ts`.
- [x] **Niedrig, älter: Vertretung zeigte „0 offen“,** auch wenn ein gesperrter Mandant Offenes hat. Der Text sagt jetzt: „Gezählt werden offene Anforderungen bei Mandanten, auf die Sie Zugriff haben.“ Nachweis: `abwesenheiten-db.test.tsx`.

### Bei der Nachprüfung gefunden

- [x] **Hoch, älter: Die Protokollseite der Kanzlei beendete den Kanzleiprozess.** 50.000 Einträge aus dem Portal mit immer neuer Art des Gegenstands genügten. Ursache: Die Auswahl im Filter lud jede Art aus dem Protokoll. Sie kommt jetzt aus dem Programm. Nachweis: „die Auswahl der Protokollseite stammt nicht aus den Einträgen“ in `listen-umfang-db.test.tsx`.
- [x] **Mittel, älter: Zwei Seiten beendeten den Portalprozess für alle Mandanten,** die Planungen und eine Anforderung, wenn ein Kontakt rund 100.000 Einträge hatte; die Lohnseite war sehr langsam. Alle drei haben jetzt eine Obergrenze und nennen die Gesamtzahl. Nachweis: `portalmengen-db.test.tsx`, `listen-umfang-db.test.tsx`.
- [x] **Hoch, älter: Beliebig viele Fassungen eines Dokuments** beendeten Akte, Dokumentenseite und Downloads. Ein Dokument aus dem Portal hat jetzt höchstens 100 Fassungen, das prüft auch die Datenbank. Nachweis: `portalzeilen-groesse.test.ts`.
- [x] **Älter: DATEV-Belegexport** scheiterte bei sehr vielen Belegen oder beendete den Kanzleiprozess. Jetzt hat er eine Obergrenze (B27). Nachweis: `route-db.test.ts`, [eigene Checkliste](2026-12-30-belegexport-und-anonymisierte-verbindungen.md).
- [x] **Älter, im Umbau häufiger: Der Export führte vorhandene Belege als `FEHLT`,** wenn der Object Store kurz stockte, im Versuch 1.799 von 2.000. Ursache: Jeder Lesefehler galt als fehlender Beleg, und der Umbau hatte die Wartezeit auf 5 Sekunden verkürzt. `FEHLT` heißt jetzt: Der Speicher hat geantwortet, und der Beleg ist nicht da (404) oder beschädigt. Bei Fehler 500 oder abgerissener Übertragung gilt das erst beim zweiten Mal. Jede andere Störung bricht den Export nach zwei Minuten ab (`client.belege.export.aborted` im Protokoll); ist der Speicher schon zu Beginn gestört, kommt 503. Nachweis: `route.test.ts`, `fremde-anfrage-db.test.ts`, [Läufe am echten Speicher](2026-12-31-belegexport-bei-gestoertem-speicher.md).
- [x] **Mittel, Umbau: Rückweg aus einem früh abgebrochenen Update.** Endete es, bevor oder während der Object Store neu entstand, scheiterte `rollback`. Nachweis: `test_rollback_vor_dem_neuaufbau_der_infrastruktur`, `test_start_infra_raeumt_halb_erzeugte_container_weg`; acht Abbrüche an einer Installation führten alle zurück ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md#rückweg)).
- [x] **Mittel, älter: Strg+C, während `backup-full` SeaweedFS anhält.** Der Object Store blieb aus, die Kanzlei antwortete mit 503. Das Aufräumen wartet das Anhalten jetzt ab. Nachweis: an einer Installation abgebrochen, danach liefen alle Dienste wieder ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md#vollsicherung-mit-age)).
- [x] **Mittel, Umbau: Worker und Absenden im Portal blockierten sich.** Das Absenden scheiterte, oder die Datei blieb eine Minute auf „Virenprüfung läuft“. Regel: DOC-UPLOAD-JOURNAL-001. Nachweis: `upload-abschluss-db.test.ts`; [eigene Checkliste](2026-12-30-verklemmung-portal-upload.md).
- [x] **Älter: Auskunftspaket.** Ein Protokolleintrag ohne gültige Dokumentkennung ließ das Paket des Kontakts dauerhaft scheitern. Regel: DSGVO-CONTACT-EXPORT-001. Nachweis: `dsgvo-export-dokumente.test.ts`, ohne die Behebung rot.
- [x] **Umbau: Redis startete mit leerer Zugangsvorlage ohne Anmeldung.** Jetzt startet es nicht. Nachweis: `redis-zugaenge-compose.test.mjs`.
- [x] **Niedrig:** Planungen eines Kontakts verdrängten die der Kanzlei aus der Liste der 100 (`portalmengen-db.test.tsx`). Über 32.767 wartende Uploads hielten den Abschluss aller an (`upload-abschluss-db.test.ts`, mit 33.000). Das Bedrohungsmodell nennt jetzt dieselben Ausnahmen wie ADR 0027.
- [x] **Umbau: Die neue nginx-Vorlage ließ sich über die alte nicht neu laden.** nginx behielt still die alte Konfiguration, das Portal antwortete mit 404. Nachweis: `nginx-template.test.mjs`, dazu am laufenden Proxy.
- [x] **Umbau: Hinweis zu einem nicht abgegebenen Formular.** Die Kanzlei erfuhr von einer abgewiesenen Datei, bevor der Mandant abgegeben hatte. Nachweis: `34-abgewiesene-datei.spec.ts`.
- [x] **Älter: Verbindung zu einem anonymisierten Mandanten** ließ sich nicht entfernen, auch von der Leitung nicht. Das geht jetzt, und die Oberfläche nennt keine Angaben zu ihm mehr. Nachweis: `abhaengigkeit-gesperrt-db.test.tsx`, [eigene Checkliste](2026-12-30-belegexport-und-anonymisierte-verbindungen.md).
- [x] **Älter: Die eigene Inhaltsrichtlinie (CSP) der Datei-Routen kam nicht im Browser an.** Regel: DOC-PORTAL-SHARING-001. Nachweis: `route-csp-erreicht-browser.test.ts`, `35-dateivorschau.spec.ts`, [eigene Checkliste](2026-12-31-csp-der-datei-routen.md).
- [x] **Älter: Sicherheitslücke in js-yaml** (GHSA-2xrw-5p2q-h55j), bekannt seit dem 30. Dezember und auch in `main`. Behoben mit 4.3.3. Nachweis: Job `dependencies` grün. Der Workflow `security.yml` kannte außerdem Portal und Lesedienst nicht ([Checkliste](2026-12-31-security-und-release-workflow.md)).
- [x] **Unsteter Test** `angriff-portal-redis.test.ts` brach den Job `e2e-paranoid` zweimal vor den Browsertests ab. Er wartet jetzt auf die Antwort der Anmeldung. Nachweis: 2.000 von 2.000 Anmeldungen meldeten `WRONGPASS`.
- [x] **Umfang:** rund 1.990 Zeilen ohne Nutzen entfernt, vor allem Testhilfen, dazu vier nicht genutzte Löschregeln und zwei Datenbankfunktionen. Nachweis: Datenbanktests, Typen und Lint am Stand `5ec1b295f` grün. Offen ist, ob die Rücknahmeskripte bleiben (C32).
- [x] **Älter: BusyBox in den Images von Web und Worker.** Das Basis-Image `node:24.24.0-alpine3.24` bringt 1.37.0-r31 mit, darin CVE-2026-124747, CVE-2026-140044 und CVE-2026-38754 in `busybox`, `busybox-binsh` und `ssl_client`, neun Meldungen der Stufe hoch je Image; in `main` offen seit dem [18. Dezember](2026-12-18-node-24-24-0-images.md#offene-punkte). Beide Dockerfiles verlangen jetzt mindestens r35. Nachweis: Image-Scan am Endstand ohne Meldung der Stufe hoch oder kritisch, zu der es eine Korrektur gibt; in der aktualisierten Installation laufen Kanzlei, Portal, Worker und Lesedienst mit r35.

Die volle Platte lässt sich nicht verhindern und steht unter [Bleibende Risiken](2026-12-30-umbau-abschluss.md#bleibende-risiken). Ohne Befund: Rechte der Portalrolle im Katalog, Redis-Zugänge, 46 Zugriffe auf den echten Objektspeicher, unmögliche Werte aus dem Portal auf 11 Kanzleiseiten, Löschen von Vorlagen, vertrauliche Dokumente und Mandanten. Nicht geprüft: die Gastwege und der Lesedienst.

### Läufe der CI-Jobs

- **Endstand `7d880eb97`: alle 14 CI-Jobs im ersten Anlauf grün,** ebenso `service-images`, `dependencies` und die Schritte aus `release.yml` ohne Geheimnisse, dazu das Update von `main`. Browsersuite 339 von 339, Oberflächentests 156; Datenbanktests 2.769 in `packages/db`, 2.717 Web, 421 Worker, 133 Evidence, 25 Mail; Unit-Tests 11.716 Web (85 übersprungen), 783 Worker (18 übersprungen), 178 Storage; Vertragssuiten Tax-CMS 26, fibu 22; im Job `ops` darunter 224 Tests in `ops-lib`, 94 in `ops-tcms`, 82 in `ops-fibu`. Nicht gelaufen ist `secrets`. Einzelheiten in der [Prüfliste](2026-12-31-umstieg-und-rueckweg.md#endstand).
- **`e8a397f36`:** 13 der 14 Jobs grün, `quality` nach der Formatierung eines Tests an `2e5069664` und `dc28792f7`. Browsersuite 339 von 339, Oberflächentests 156; Datenbanktests 2.769 in `packages/db`, 2.717 Web, 421 Worker, 133 Evidence, 25 Mail; Unit-Tests 11.716 Web (85 übersprungen), 783 Worker (18 übersprungen), 178 Storage; Vertragssuiten Tax-CMS 26, fibu 22. `security.yml` und die Schritte aus `release.yml` ohne Geheimnisse ebenfalls grün.
- **`23e17691b`: alle 14 CI-Jobs lokal grün,** dazu `service-images`, `secrets`, `dependencies` und ein lokaler Release-Lauf. Browsersuite 334 von 334; Datenbanktests 2.768 in `packages/db`, 2.707 Web, 421 Worker, 133 Evidence, 25 Mail; Unit-Tests 11.695 Web (85 übersprungen), 783 Worker (18 übersprungen), 178 Storage; Vertragssuiten Tax-CMS 26, fibu 22.
- **`5ec1b295f`, alle 14 CI-Jobs lokal: 13 grün, einer rot.** In `e2e-paranoid` bestanden 330 von 331 Browsertests. Rot war `18-portal-inbox.spec.ts`: Eine Datei blieb auf „Virenprüfung läuft“. Ursache war die oben genannte Verklemmung zwischen Worker und Absenden. Sie kommt aus dem Umbau, `main` hat sie nicht; in 3 von 40 Durchläufen trat sie auf. Frühere grüne Läufe hatten sie nicht bemerkt. Dass sie auch den roten Lauf traf, ist aus dessen Protokoll erschlossen. Mit der Behebung liefen der Test 100-mal und die ganze Suite zweimal grün, noch vor dem Zusammenführen.
- **`8f959188d`:** Datenbanktests grün (2.767 in `packages/db`, 2.682 Web, 417 Worker, 133 Evidence, 25 Mail), ebenso 11.660 Unit-Tests des Webs, Typen, Lint, Fachkatalog-Prüfungen und das Update einer Datenbank von `main` mit 508 Mandanten auf 457 Migrationen. Von 21 Teilen der Betriebstests waren zwei zuerst rot, weil Attrappen eine neue Abfrage nicht kannten; danach grün. Browsertests und CI-Jobs liefen an diesem Stand nicht.

## Umstieg und Rückweg an Installationen

Am 31. Dezember mit frisch gebauten Images, zusätzlich zur [Prüfliste](2026-12-31-umstieg-und-rueckweg.md) für `main` mit nginx: `v0.2.1` und Traefik am Stand `23e17691b` ohne Tax-CMS und fibu, die Dienste am Stand `d52b6dd31`. Am Endstand wiederholt ist nur das Update von `main` mit Traefik, dritte Zeile.

| Weg                                                             | Bestand                             | Ergebnis                                                                                                                                                                                                             |
| --------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.2.1`, nginx, `update` dreimal                               | ein Mandant, wenige Testdaten       | 154, 97 und 105 s; 459 Migrationen, `doctor` ohne `FEHLT`, Vergleich der Zugriffe bestanden                                                                                                                          |
| Zurück auf `v0.2.1`, Befehle aus dem Handbuch                   | derselbe                            | 67 s; 159 Migrationen, Bestand und Zugangsdaten für SMTP und n8n wie vorher                                                                                                                                          |
| **Endstand `7d880eb97`:** `main`, verwaltetes Traefik, `update` | 3.009 Mandanten, 150.012 Dokumente  | grün in 136 s, während die CI-Jobs liefen; 460 Migrationen, Bestand vollzählig, drei neue EC-Zertifikate; `doctor` ohne Fehler, dieselben zwei berechtigten Warnungen                                                |
| **`e8a397f36`:** `main`, verwaltetes Traefik, `update`          | 3.009 Mandanten, 150.012 Dokumente  | grün in 127 s, beide Adressen rund eine Minute aus; 460 Migrationen, Bestand vollzählig, drei neue EC-Zertifikate; n8n nimmt von außen keinen ersten Eigentümer an; `doctor` ohne Fehler, zwei berechtigte Warnungen |
| `main`, verwaltetes Traefik, `update`                           | 3.009 Mandanten, 150.012 Dokumente  | Port 80 gesperrt: nach 291 s wie dokumentiert abgebrochen; geöffnet: derselbe Befehl grün in 67 s, neue EC-Zertifikate                                                                                               |
| Zurück auf `main`, dann erneut `update`                         | derselbe                            | Restore 29 s, `rollback` 44 s, alte Zertifikate gelten wieder; Update 158 s, nichts neu ausgestellt                                                                                                                  |
| `main` mit Tax-CMS und fibu, `update`                           | wenige Testdaten in beiden Diensten | wörtlich nach Anleitung vor jeder Änderung abgebrochen (Pflichtbackup); mit den zwei Angaben grün in 215 s, Daten je Tabelle gleich                                                                                  |
| Zurück auf `main`, dann erneut `update`                         | derselbe                            | 159 s samt Dumps beider Dienste; Update 172 s                                                                                                                                                                        |
| Alte Konsole mit neuen Diensten und umgekehrt                   | derselbe                            | bricht ab, der bisherige Dienst kehrt zurück, die Kanzlei läuft durch; heraus führen ein berichtigtes Release oder `rollback`                                                                                        |

Der Rundgang im Browser bestand 6 von 6: bei `v0.2.1` nach Umstieg und Rückweg, mit Traefik nach dem letzten Update und an den Ständen `e8a397f36` und `7d880eb97`. Die Zertifikate kamen von einer eigenen Teststelle, nicht von Let's Encrypt. Dabei fielen drei Lücken im Handbuch auf, behoben in `51beb694f`: Beim ersten Rückweg wurde der falsche Dump eingespielt, ohne dass `v0.2.1` es meldete ([Rückweg](2026-12-30-umbau-abschluss.md#danach)); `backup-full` scheitert unter `v0.2.1` ohne root; eine Abfrage zur Bestandsprüfung lief dort nicht.

- [ ] **Nicht geprüft:** Tax-CMS-Stand `84fc0315` als Ausgang. Auf ihn verweist `main`, geprüft wurde ab `2467b23`; 9 von 16 Vertragsdateien weichen ab. Ebenso extern betriebene Dienste, alle Erweiterungen und Traefik zusammen und ein Abbruch allein durch fibu. Ausstehend: klären, welcher Stand in Betrieb ist, dann Probe.

### Erstinstallation auf leeren Servern

Am 31. Dezember auf leeren Debian-13-Servern als Container, mit Platzhalterdaten. Zuerst am Stand `23e17691b`, je ein Prüfer allein mit README und Anleitung. **Beide kamen ans Ziel, aber nicht allein nach der Anleitung.** Nach den Korrekturen lief der Weg mit Traefik am Stand `e8a397f36` noch einmal.

| Weg                                                                                                                                                          | Ergebnis                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verwaltetes Traefik ([Prüfliste](2026-12-31-erstinstallation-traefik.md))                                                                                    | Der erste `deploy` scheiterte: Die Anleitung nannte nicht, wie man zum Stand des Release kommt. Danach grün. GwG-Selbstauskunft, Portal, Upload, Abweisen einer Testdatei mit Virensignatur, DATEV-Belege und `backup-full` (65 s) samt Restore gelangen |
| Eigener nginx, Tax-CMS, fibu, Signal extern ([Prüfliste](2026-12-31-erstinstallation-nginx.md))                                                              | Erst der dritte `deploy` war grün: Proxy und ein Zertifikat, dem der Server vertraut, müssen vorher stehen. Die Dienste meldeten „Erreichbar“. Der Neuaufbau auf einem zweiten Server aus der Sicherung gelang                                           |
| **`e8a397f36`:** verwaltetes Traefik ([Nachtrag](2026-12-31-erstinstallation-traefik.md#nachtrag-vom-31-dezember-2026-neue-installation-am-stand-e8a397f36)) | Im ersten Anlauf grün: Klon, `git checkout` und `deploy` in 167 s, zweites `deploy` 61 s, `doctor` ohne Warnung, `backup-full` 62 s samt Prüfung und Entschlüsselung                                                                                     |

Dabei gefunden und behoben ([Nacharbeit](2026-12-31-erstinstallation-nacharbeit.md), [Gegenprüfung](2026-12-31-erstinstallation-gegenpruefung.md)):

- [x] **Hoch, älter: Wer n8n zuerst öffnete, wurde dessen Eigentümer.** Verwaltetes Traefik und nginx-Vorlage sperren die Einrichtung jetzt, das Konto entsteht über den Server. `doctor` warnt, solange keines besteht. Nachweis: `traefik-echt.test.mjs`, `nginx-template.test.mjs`, „doctor warns while n8n has no owner“; 32 Schreibweisen vor echtem nginx und Traefik.
- [x] **Ein schon fremdes Konto aus n8n entfernen:** Das Zurücksetzen in n8n genügt nicht. API-Key, laufende Workflows und zweiter Faktor des Fremden bleiben, die Ersteinrichtung steht wieder offen. Die [Anleitung](../operations/release.md#fremdes-konto-aus-n8n-entfernen) gibt n8n deshalb eine leere Datenbank. Nachweis: Reset und leere Datenbank mit n8n 2.33.7 (`v0.2.1`) und 3.7.4 (`main`) in eigenen Containern erprobt, danach blieb vom fremden Konto nichts; die Befehle der Anleitung liefen mit der CLI an `main`, beim Update danach und am neuen Stand.
- [ ] **Dabei nicht ausgeführt:** eine ganze Installation von `v0.2.1`, ein eigener Proxy, die Schritte in der Oberfläche (Callback-Token, Import der Vorlagen) und der Wechsel der hinterlegten Zugänge. Ausstehend: Probe, spätestens im Ernstfall Schritt für Schritt prüfen.
- [x] **Älter: Upload ohne GwG-Freigabe** landete erst im Speicher und endete dann mit „später erneut versuchen“. Jetzt weist die Kanzlei ihn vorher ab und nennt die Prüfung. Regel: GWG-ACTIVATION-GATE-001. Nachweis: `gwg-schranke-db.test.ts`.
- [x] **Älter: Einladung zur GwG-Selbstauskunft** ging auch ohne Datenschutzangaben hinaus, der Mandant stand vor einem gesperrten Formular. Regel: GWG-SELF-ONBOARDING-001. Nachweis: `gwg-einladung-db.test.tsx`.
- [x] **Älter: `backup-full` hielt die Kanzlei an und scheiterte dann am fehlenden Schlüssel.** Es prüft jetzt vorher `age`, Empfänger und beide Schlüssel. Nachweis: „backup-full names a missing key setup …“.
- [x] **Älter: Dialoge höher als das Fenster** ließen sich nicht rollen. Nachweis: `dialog-hoehe.spec.ts`, `kalender-tagesdialog.spec.ts`.
- [x] Anleitungen, Meldungen von `deploy` und `doctor` und der Rat zu `--remove-orphans` sind berichtigt.
- [ ] **Bei der letzten Installation nicht geprüft:** Der Ablauf folgte der Anleitung, die Antworten im Assistenten waren aber vorbereitet und wurden eingespielt. Ob jemand ohne Vorkenntnisse allein mit der Anleitung auskommt, ist damit nicht gezeigt. Post war auf Port 25 eingestellt, verschickt wurde keine. Der Weg mit eigenem nginx und Erweiterungen ist nach den Korrekturen nicht wiederholt. Ausstehend: beides beim ersten Einsatz, mit Testmail.
- [ ] **Auf keinem Weg geprüft:** Let’s Encrypt, STARTTLS über Port 587, Registry mit Anmeldung, Ubuntu, Einrichtung ohne root, verwaltetes Signal, Ereignisse an n8n, Portal samt taxone mit freigegebenem Mandanten hinter nginx, Neuaufbau mit verwaltetem Traefik. Ausstehend: Probe beim ersten Einsatz.

## Bekannt und nicht behoben

Aus allen Etappen gesammelt. Was nur eine Etappe betrifft, steht dort unter den offenen Punkten.

- [ ] **14 Verweise ohne Mandantenbindung** (C24). Beim Ändern nehmen sie mit der Datenbankrolle der Kanzlei einen Vorgang eines anderen Mandanten derselben Kanzlei an, wenn die Anwendung ihn nicht abweist. Mit der Rolle des Portals geht es an keinem (`angriff-portal-verweise.test.ts`). Ausstehend: Entscheidung.
- [ ] **Formulare ohne die gemeinsame Hülle,** etwa die Vorlagen-Editoren der Verwaltung und die Zuweisung im Posteingang, können in Chromium nach „Zurück“ noch eine alte Auswahl zeigen. Ausstehend: Prüfung je Formular ([Bedienproben](2026-12-30-bedienproben-umbau.md)).
- [ ] **Rund 35 Tabellen mit ungenutztem Löschrecht.** Kein Code löscht dort. Grund: Löschen umginge dort keinen Schutz, außer beim Lesestand der Mandantenpost. Ausstehend: Entzug je Tabelle.
- [ ] **Verklemmung beim nächtlichen GwG-Ablauf.** Er kann sich mit einer gleichzeitigen ersten Zuordnung zum Mandanten verklemmen; PostgreSQL bricht dann einen Vorgang ab. Grund: seltener Fall, bei der Anonymisierung war es schon so. Ausstehend: einheitliche Reihenfolge der Sperren.
- [ ] **Fremder Import wartet einmalig rund 10 Sekunden,** wenn der Object Store steht und beide Plätze für große Uploads belegt sind. Er scheitert nicht. Ausstehend: Entscheidung, ob das genügt.
- [ ] **Vier DATEV-Exporte zugleich** mit je 40.000 Belegen scheitern bei 0,6 Prozessorkernen; mit einem Kern gelingen sie. Ein abgebrochenes Archiv enthält weder `index.csv` noch `manifest.txt`. Der Sammel-Download bricht bei einer Störung sofort ab und protokolliert das nicht eigens. Ausstehend: bei Bedarf eigener Auftrag.
- [ ] **Sehr große Bestände:** Die Hinweise brauchen bei 100.000 ungelesenen 9 bis 10 Sekunden, `/staff/admin` und die Löschfristen rund 10. Ausstehend: eigener Auftrag.
- [ ] **Betrieb, Kleinigkeiten:** Ein Abbruch beim Verschlüsseln hinterlässt ein Archiv `full-backup.tar.age` ohne Manifest, das von Hand zu löschen ist. `APP_BIND` auf einer LAN-Adresse lässt die Abschlussprüfung scheitern, weil sie `127.0.0.1` fragt. `S3_BUCKET_BACKUPS` wirkt nur auf die CLI, `doctor` weist nicht darauf hin. Alle drei gibt es auch in `main`. `doctor` prüft kein Zertifikat, auch kein selbst ausgestelltes, und nennt übrig gebliebene Container nicht mehr; `deploy` meldet sie. `COMPOSE_REMOVE_ORPHANS=true` in der Umgebung bricht Aufrufe ab. Die nginx-Vorlage nutzt die veraltete Schreibweise `listen … http2`. Direkt nach der Installation gelten 17 Hintergrundjobs als „veraltet“, bis sie einmal liefen. Ausstehend: bei Gelegenheit.
- [ ] **Hohe Meldungen in den acht Fremdimages,** 3 bis 51 je Image. Grund: Der Release-Scan sperrt nur bei kritischen. Die eine kritische, `gosu` im PostgreSQL-Image, ist seit November [bewertet](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md#nachtrag-zur-gosu-sicherheitsrichtlinie-am-21-november) und sperrt nicht. BusyBox im Traefik-Image kommt mit dessen nächstem Neubau ([Prüfliste](2026-12-27-traefik-3-8-3.md#offen)). Ausstehend: Images anheben oder die Meldungen bewerten.
- [ ] **Paketlücken in npm, nur Entwicklung:** `minimatch` 11.0.10 und das zugehörige `@isaacs/nonrecursive-glob-match` 1.1.0, beide über ESLint. Sechs Meldungen, vier mittel, zwei niedrig; ausgelieferte npm-Pakete sind ohne bekannte Lücke. Grund: Die volle Korrektur 11.0.25 vom 25. Dezember ist jünger als die sieben Tage aus `pnpm-workspace.yaml`. `@isaacs/nonrecursive-glob-match` hängt nur an `minimatch`. Seit dem 31. Dezember heben zwei Zweige von Renovate auf 11.0.25, `renovate/npm-minimatch10-vulnerability` und `renovate/npm-minimatch11-vulnerability`. Ausstehend: nach Ablauf der Frist um den 1. Januar 2027 übernehmen.
- [ ] **Kopfzeile `referrer-policy: no-referrer`** an Lohnanlagen und früheren Formularständen kommt im Browser vermutlich nicht an, aus demselben Grund wie bei der CSP. Nur gelesen ([Checkliste](2026-12-31-csp-der-datei-routen.md#offen)). Ausstehend: Probe im Browser.
- [ ] **Code, Kleinigkeiten:** Zugriffsregeln stehen mehrfach; das Werkzeug für den Zugriffsvergleich (rund 2.390 Zeilen) ist nach dem Umstieg womöglich entbehrlich. `app.portal_inbox_staff_search_candidates` hat keinen Aufrufer. Einspruchs- und Klagefristen sowie zwei Nachläufe des Workers haben doppelte Abläufe. Funktionen der CLI wachsen, `scripts/ops/dienst.sh` hat über 2.100 Zeilen. Die Unit-Tests von `packages/lesedienst` hinterlassen Speicherabbilder (`core.*`, zusammen 1,3 GB). Ausstehend: Entscheidung nach dem Umstieg.
- [ ] **Geheimnisse des Tax-CMS** kommen weiter als Umgebungswerte. `ioredis` 6 und Renovate für weitere Repositories sind offen. Ausstehend: eigene Aufträge.
- [ ] **Überlast, Reste:** Eine Anfrage hält einen Prozess in einzelnen Fällen länger als 100 ms an, Stücke zu einem Byte bis 0,74 s, wenn der Proxy sie durchreicht, und die IPv6-Zeile des Firewallskripts wirkt beim ausgelieferten Traefik nicht. Grund und nächster Schritt: [Etappe 5](2026-12-29-umbau-etappe-5.md#anfrageprüfung-gemessen).
- [ ] **Anführungszeichen im Dateinamen** kommen bei Server-Aktionen als `%22` an, aus `"Muster".pdf` wird `%22Muster%22.pdf`. Grund: Busboy übersetzt sie nicht zurück; älter als die letzten Änderungen. Ausstehend: Rückübersetzung mit Test.
- [ ] **Mailangaben aus der Ersteinrichtung** prüft niemand. Grund: `deploy` und `doctor` verschicken nichts, das Testformular verlangt die Angaben noch einmal. Ausstehend: Testmail nach der Anleitung; bei Bedarf Prüfung in `doctor`.
- [ ] **Traefik ohne Routen gilt als „gesund“.** Im Versuch waren beide öffentlichen Adressen tot, `doctor` und `backup-full` endeten ohne Hinweis; nur `deploy` prüft die Adressen. Ausstehend: Prüfung der Routen in Healthcheck oder `doctor`.
- [ ] **Meldungen ohne den eigentlichen Grund:** Lohnanlagen melden ohne Auswahl „Die Datei ist leer.“ statt „Datei auswählen.“ Mandatsstruktur und Mandatsübergabe nennen ohne GwG-Freigabe Dateigröße, Scanner und Speicher statt der Prüfung; gespeichert wird nichts (gelesen). Bei ungleichem Vertragsstand sagt der Abbruch nur „verwaltetes Tax-CMS ist nicht bereit“, der Weg heraus steht im [Betriebshandbuch](../operations/tcms-betrieb.md#9-fehlerbilder). Die n8n-Einstellungen zeigen eine Ablehnung nur am Ende des Formulars. Ausstehend: Texte.
- [ ] **Wiedervorlagen im Arbeitskorb** kommen aus zwei Abfragen. Ändert jemand genau dazwischen die Zuweisung, kann ein Eintrag bei diesem einen Aufruf fehlen oder doppelt sein (gelesen). Ausstehend: Entscheidung, ob das genügt.

## Übernommene offene Punkte

- [ ] [Etappe 1](2026-12-28-umbau-etappe-1.md#beim-ausrollen-beachten) und [Etappe 2](2026-12-28-umbau-etappe-2.md#übernommene-offene-punkte): Konsole und tcms gemeinsam ausrollen (SP-05), Images und Digests der Dienste, Bedienprobe der neuen Tax-CMS-Anzeigen, Lauf in Forgejo, Renovate für weitere Repositories. Unverändert offen.
- [ ] D6: Das Tax-CMS bekommt Geheimnisse weiter als Umgebungswerte, fibu als Dateien. War nicht Teil dieser Etappe.
- [ ] [Nachprüfung](2026-12-26-nachpruefung.md): `backup-full` ist mit echtem Docker geprüft ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)). Offen sind `backup-files` und `backup-offsite` mit echtem Bucket und stillliegende `tcms-db` oder `fibu-db` beim Release-Update.
- [ ] [Vollprüfung vom 1. Oktober](2026-10-01-vollpruefung.md): Ein harter Abbruch kann Restore-Laufdateien oder eine Drill-Datenbank zurücklassen. Mit den Werkzeugen im Container nicht neu geprüft.
- [ ] Monorepo für Konsole, fibu, tcms und taxone: laut Plan nach 6.1 bis 6.3 neu zu bewerten. Jetzt möglich, nicht begonnen.
- [ ] Etappe 5 (getrennte Prozesse, Redis und Netze, Lesedienst, argon2id) ist im selben Stand enthalten und hat einen [eigenen Bericht](2026-12-29-umbau-etappe-5.md).
- [ ] Fachliche Freigabe: Alle Regeln sind ungeprüft.
