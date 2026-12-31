# Strukturprüfung und Umbauplan (27. Dezember 2026)

Auftrag: Wartbarkeit verbessern, Komplexität abbauen, Leistung und Sicherheit erhöhen, ohne Rücksicht auf den Aufwand. Dazu die Frage, ob und wo Rust sinnvoll ist.

## Ergebnis

- **Kein Rewrite, derzeit kein Rust.** Eigener Code macht auf den gemessenen Seiten 5 bis 7 % der CPU-Zeit aus. Keiner der 14 Sicherheitsbefunde der [Vollprüfung](2026-12-21-vollpruefung.md) war ein Speicherfehler.
- **Der Hebel liegt in fehlenden Grenzen.** Die Datenbank trennt Kanzleien, aber überwiegend nicht Mandanten. Der Webprozess hält zu viele Rechte. tcms und fibu sind über doppelten Code angebunden, der auseinanderläuft.
- **Der größte Laufzeitgewinn ist eine SQL-Umformung:** 10.000 Posteingangsverläufe zählen dauert in PGlite 10,8 s, danach 9 ms.
- **Das System wird sicherer und besser prüfbar, aber nicht kleiner.** Der eigene Produktivcode schrumpft geschätzt um weniger als 1 %.
- Eine offene Lücke mit Zugriff auf fremde Mandanten- oder Kanzleidaten wurde nicht gefunden.
- **Umgesetzt war zum Zeitpunkt dieser Prüfung nichts.** Für Schritt 1.1 lag ein geprüfter Patch bei. Nachtrag vom 28. Dezember: [Etappe 1](2026-12-28-umbau-etappe-1.md) ist umgesetzt, die CI-Läufe stehen aus. Nachtrag vom 31. Dezember: Auch die Etappen 2 bis 6 sind umgesetzt, soweit unten abgehakt. Alle CI-Jobs sind lokal grün, ein Lauf in Forgejo steht aus. Stand, Entscheidungen und offene Punkte nennt der [Abschlussbericht](2026-12-30-umbau-abschluss.md).

## Umfang

- Stand: `59478241` auf `main`. fibu (`517d640`), tcms (`2467b23`), signal und eric-bridge wurden nur gelesen. fibu gilt als vorläufig, weil dort noch ein PR aussteht.
- Während der Prüfung rückte `main` auf `32b33fb1` vor (NP-23 bis NP-29, CI). Die Änderungen berühren weder den Patch zu 1.1 noch SP-01 bis SP-06; die Messungen wurden dafür nicht wiederholt.
- Sechs Prüfgänge fanden 50 Befunde. Eine Gegenprüfung bestätigte 28 ganz und 21 teilweise; L8 ist widerlegt. Alle stehen in [befunde.md](2026-12-27-strukturpruefung-nachweise/befunde.md).
- Drei Zielbilder wurden ausgearbeitet und von drei Gutachtern bewertet: Rust-Kern, Rust an einzelnen Stellen, Umbau in TypeScript und SQL. Der Umbau lag bei allen dreien vorn. Ein weiterer Gang griff den Plan an und fand 22 Mängel; die Korrekturen sind unten eingearbeitet.
- Alle Prüfgänge führten KI-Werkzeuge aus. Eine fachliche Freigabe ist damit nicht verbunden.

## Übernommene offene Punkte

- [x] **NP-23 bis NP-29** aus der [Nachprüfung](2026-12-26-nachpruefung.md#offene-befunde-aus-übernommenem-code): auf `main` mit `80f09fed` behoben, taxone steht dort auf `c7e6848`. Nachweis im Bericht `2026-12-27-taxone-uebernahme.md` dieses Commits; hier nicht erneut geprüft.
- [ ] **Gemeinsames Ausrollen, Bedienprobe, fehlende Masken** aus der [Vertragsanpassung](2026-12-26-vertragsanpassung.md#offen): nicht Teil dieser Prüfung, bleiben offen.
- [ ] **CI-Läufe:** Der Runner hat seit dem 26. Dezember Docker ([CI-Fehler](2026-12-26-ci-fehler.md)). Die in den Berichten vom 26. und 27. Dezember genannten Läufe sind hier nicht geprüft.
- [ ] **Renovate, AVX, `leaseTtlMs`, Testlimit von 20 s** aus dem Bericht zu den [CI-Fehlern](2026-12-26-ci-fehler.md): bleiben offen. Das Testlimit berührt Schritt 2.1.
- [ ] **`ioredis` 6** aus [BullMQ 6](2026-12-23-bullmq-6.md): bleibt offen.
- [ ] **Fachliche Freigabe:** Alle 97 Regeln sind ungeprüft.

Die übrigen offenen Punkte dieser Berichte gelten unverändert weiter.

## Rust

Ein Rewrite lohnt auch dann nicht, wenn der Aufwand keine Rolle spielt:

- **Leistung:** Selbst wenn eigener Code und Prisma nichts mehr kosteten, würden die gemessenen Seiten höchstens um den Faktor 1,12 bis 1,21 schneller.
- **Sicherheit:** Der Gewinn im Rust-Entwurf stammt daraus, dass der Webprozess seine Geheimnisse verliert. Das geht ohne neue Sprache (Etappe 5).
- **Wartbarkeit:** 36 von 49 gültigen Befunden blieben bestehen. Oberfläche, fibu, tcms und taxone blieben TypeScript, es gäbe also dauerhaft zwei Sprachen.
- **Risiko:** Rund 141.000 Codezeilen wären zu übertragen und bis zu 237.300 Testzeilen zu ersetzen. Es gibt keine fachlich freigegebene Regel, gegen die sich das Ergebnis prüfen ließe.

Rust kann später an diesen Stellen sinnvoll werden:

| Stelle                 | Bedingung                                                                                                      | Bis dahin                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Betriebs-CLI           | Auf dem Host darf kein Node liegen, und die ganze Ablaufsteuerung soll typisiert sein. Go gleichwertig prüfen. | TypeScript (6.6)                 |
| Prüfer der Audit-Kette | Ein Prüfer will außerhalb der Installation nachrechnen, ohne Python und openssl.                               | Python-Skript in der CI (1.6)    |
| eric-bridge            | Der Echtversand ist freigegeben, die ERiC-Header liegen zulässig in der CI, und der Layout-Test genügt nicht.  | Layout-Test (1.7)                |
| XLSX-Parser            | Echte Dateien scheitern auch nach der Auslagerung an Frist oder Speicher.                                      | vorhandener Parser im Lesedienst |

Vorschlag für ein ADR: Rust aus Leistungsgründen nur, wenn eine Stelle nach den algorithmischen Korrekturen noch über 30 % eines echten Ablaufs kostet (gesetzter Wert). Außerdem braucht es eine Person, die Rust warten kann, und gleich strenge Lieferkettenregeln wie bei pnpm.

## Konkrete Abweichungen

Diese Punkte wurden zusätzlich direkt am Code nachgelesen.

- [x] **SP-01: Prüferkonten in der Datenbankfunktion nicht ausgeschlossen** (`packages/db/prisma/sql/functions/app.notification_staff_can_access_client(uuid,uuid,uuid).sql`).
      ACCESS-CLIENT-MODE-001 schließt `FIBU_AUDITOR` immer aus. Die Funktion prüft `account_kind` nicht, 18 Policies nutzen sie. Ursache: F6 hat nur die Abfragen in TypeScript und zwei andere SQL-Funktionen umgestellt. Der Code sperrt Prüferkonten; ein ausnutzbarer Weg ist nicht bekannt. Behebung: 3.1, umgesetzt am 29. Dezember ([Nachweis](2026-12-29-umbau-etappe-3.md#31-schnelle-policies-und-prüferkonten-b2-sp-01)).
- [x] **SP-02: Belegverweise versendeter Rechnungen in der Datenbank änderbar** (`app.invoice_protect_update()`).
      Der Trigger vergleicht 20 Spalten, aber nicht `id`, `document_id` und `xrechnung_document_id`. Ursache: Er führt gesperrte Spalten auf, neue und vergessene bleiben offen (B6). `archive.ts` setzt die Verweise auch nach dem Versand; die zulässigen Wege sind vorher zu klären. Regel: INV-LIFECYCLE-FREEZE-001. Behebung: 3.6, umgesetzt am 29. Dezember ([Nachweis](2026-12-29-umbau-etappe-3.md#36-festschreibung-b6-sp-02-sp-08-sp-09)).
- [x] **SP-03: Format der Prüfkette falsch beschrieben** (`packages/evidence/src/canonical-json.ts:7`).
      Der Dateikopf sagt „alphabetisch sortiert“. Tatsächlich stehen ganzzahlige Schlüssel zuerst und numerisch: `9` kommt vor `10`. Die Hashes sind in sich stimmig, ein Nachbau nach dieser Beschreibung wäre es nicht. Behebung: 1.6, umgesetzt am 28. Dezember ([Nachweis](2026-12-28-umbau-etappe-1.md#16-format-der-prüfkette-sp-03)).
- [x] **SP-04: fibu prüft Zeitstempel ohne die Korrektur N95** (vorläufig). 7 von 33 Prüfertests der Konsole scheitern mit der fibu-Fassung. Behebung: 6.1, umgesetzt am 29. Dezember ([Nachweis](2026-12-29-umbau-etappe-6.md#61-kopien-zwischen-den-repositories-sp-04-d2)).
- [ ] **SP-05: Vertragskopie von tcms veraltet.** tcms ist 141 Commits weiter, 24 davon ändern den Vertrag. Sechs Antworten passen nicht mehr zum strikten Lesen. Behebung: 1.9, umgesetzt am 28. Dezember ([Nachweis](2026-12-28-umbau-etappe-1.md#19-vertrag-und-domain-von-tcms-sp-05)); der CI-Job mit Docker ist lokal gelaufen ([Nachweis](2026-12-29-umbau-etappe-6.md#62-vertragsstand-in-health-d1)). Offen ist das gemeinsame Ausrollen.
- [x] **SP-06: Webprozess hat Admin-Rechte am Objektspeicher und Schreibzugriff auf das Sicherungsverzeichnis** (`infra/scripts/seaweedfs-s3.template.json`, `infra/compose/docker-compose.app.yml:199`). Im Anfragepfad braucht er beides nicht. Behebung: 1.2 und 2.4. Der Schreibzugriff entfiel mit 1.2 ([Nachweis](2026-12-28-umbau-etappe-1.md#12-sicherungsverzeichnis-s1-sp-06)), die Admin-Rechte mit 2.4 ([Nachweis](2026-12-28-umbau-etappe-2.md#24-zugänge-zum-objektspeicher-s1-sp-06)).
- [x] **SP-07: Die App-Rolle hat alle Rechte am Migrationsprotokoll** (`_prisma_migrations`). Ergänzt am 28. Dezember, behoben mit 2.3 ([Nachweis](2026-12-28-umbau-etappe-2.md#23-schutzklassen-b8-b6-b4)).
- [x] **SP-08: Freigegebene GwG-Prüfung in der Datenbank weitgehend änderbar.** Ergänzt am 28. Dezember ([Befund](2026-12-28-umbau-etappe-2.md#23-schutzklassen-b8-b6-b4)), behoben mit 3.6 ([Nachweis](2026-12-29-umbau-etappe-3.md#36-festschreibung-b6-sp-02-sp-08-sp-09)).
- [x] **SP-09: Angaben der beschäftigten Person nach der Kanzleiprüfung in der Datenbank änderbar.** Ergänzt am 28. Dezember ([Befund](2026-12-28-umbau-etappe-2.md#23-schutzklassen-b8-b6-b4)), behoben mit 3.6 ([Nachweis](2026-12-29-umbau-etappe-3.md#36-festschreibung-b6-sp-02-sp-08-sp-09)).
- [x] **SP-10: Drei fibu-Aktionen schrieben ohne Mandantenprüfung, wenn die Mandanten-ID fehlte.** Ergänzt am 28. Dezember, behoben mit 2.2 ([Nachweis](2026-12-28-umbau-etappe-2.md#22-zugriffstest-je-action-t1)).

## Umbauplan

Für jeden Schritt gilt:

- Checkliste unter `docs/reviews/` mit übernommenen Punkten, geprüftem Commit und offenem Rest. Changelog unter `[Unreleased]`, `pnpm lint` vor jedem Push.
- Bei fachlicher Wirkung stehen Regel, Umsetzung und Nachweis im selben Commit.
- Ein begonnener Bereich wird fertig umgebaut, bevor der nächste beginnt. Zwei Formen nebeneinander sind schlechter als der heutige Zustand.
- Nachweise laufen in der CI. Fehlende Läufe werden als offen geführt, nicht als bestanden.

### Etappe 1: Sofort, ohne Migration

Nachtrag vom 28. Dezember 2026: Die Schritte 1.1 bis 1.7 und 1.9 sind umgesetzt und lokal geprüft. Die Läufe mit Docker, PostgreSQL 18 und Browser sind am selben Tag [nachgeholt](2026-12-28-umbau-etappe-1.md#nachtrag-vom-28-dezember-2026-läufe-mit-docker). Das Update einer bestehenden Installation ist mit Etappe 2 geprobt. 1.9 bleibt offen, bis die neuen Anzeigen bedient sind. Nachweise, Abweichungen vom Plan und offene Punkte stehen in der [Checkliste](2026-12-28-umbau-etappe-1.md#checkliste). Abweichungen: Der `.tsbuildinfo`-Stand wird in der CI nicht gesichert (1.1), und der Guard ist eine Bestandsprüfung statt einer Datenfluss-Auswertung (1.3).

- [x] **1.1 Typlast von Prisma senken (L1).** Patch [prisma-client-typ.patch](2026-12-27-strukturpruefung-nachweise/prisma-client-typ.patch), Nachweis unten. Dazu im CI-Job `typecheck` die `.tsbuildinfo`-Dateien sichern; eine Änderung an `turbo.json` allein genügt nicht.
- [x] **1.2 Sicherungsverzeichnis aus dem Webdienst nehmen (S1).** Mount, `BACKUP_LOCAL_DIR` und PostgreSQL-Client entfallen. Der Worker bekommt nur `restore-drill`. Regel: BACKUP-DRILL-INTEGRITY-001.
- [x] **1.3 Guard für Actions um den Mandantenbezug erweitern (T1, W3, S5).** Heute bemerken die Tests 15 von 95 entfernten Zugriffsprüfungen, danach rund 86 % der direkten Aufrufe. Regel: ACCESS-CLIENT-MODE-001.
- [x] **1.4 BWA-Import aus dem Hauptthread nehmen (S4).** Eine zulässige Mappe mit 4,5 MiB hält den Webprozess 3 bis 4 s an. `parseDatevBwaXlsx` läuft ganz im Thread und gibt nur das Ergebnis zurück, denn schon die Übergabe aller Zellen kostet rund 0,2 s. Regel: BWA-IMPORT-MAPPING-001.
- [x] **1.5 Kleine Punkte (L4, L5, S6).** Setup-Status am Dashboard früher abbrechen, Wortbreiten in ZUGFeRD zwischenspeichern (200 Positionen: 1.217 auf 441 ms), `images.unoptimized` setzen. Regel: INV-ARCHIVE-EINVOICE-001.
- [x] **1.6 Format der Prüfkette festschreiben (SP-03).** Testvektoren und ein kleines Python-Skript in der CI. Code und bestehende Hashes bleiben unverändert. Regeln: AUDIT-HASH-CHAIN-001, AUDIT-ARCHIVE-001.
- [x] **1.7 eric-bridge und tcms (D8, D6).** Layout-Test, `npm ci` und Basisimage mit Digest in der eric-bridge; Renovate für tcms.
- [x] **1.8 taxone-Kopien auf den Stand von fibu heben.** Auf `main` mit `80f09fed` erledigt, siehe oben.
- [ ] **1.9 Vertrag und Domain von tcms neu übernehmen (SP-05)**, mit Vertragstest gegen den echten Dienst.

### Etappe 2: Fundament

Umgesetzt am 28. Dezember 2026, Nachweise und offene Punkte in der [Checkliste](2026-12-28-umbau-etappe-2.md). Ein Lauf in Forgejo steht aus.

- [x] **2.1 Gemeinsamer Aufbau für DB-Tests (T2).** Je Vitest-Worker eine Datenbank aus einer migrierten Vorlage auf PostgreSQL 18. Rolleneinstellungen je Kopie neu setzen; Suiten, die Rollen ändern, bleiben seriell (umgesetzt über eine gemeinsame Sperre). PGlite wird kein weiterer Testweg.
- [x] **2.2 Zugriffstest je mandantenbezogener Action (T1).** Vertraulicher Mandant, nicht zuständige Person, App-Rolle; erwartet werden Ablehnung, kein Schreibzugriff und kein Audit-Eintrag. 193 von 411 lokalen Actions haben heute keinen DB-Test. Zuerst screening, workflows, requests, handovers, binders und poa.
- [x] **2.3 Schutzklasse je Tabelle (B8), Einordnung der Spalten (B6), gemeinsame Fälle für Regeln in TypeScript und SQL (B4).** Je Tabelle Ist und Ziel führen; die Liste der Abweichungen darf nur kürzer werden.
- [x] **2.4 Vier S3-Zugänge (S1):** `web`, `worker`, `init` und `betrieb` für die CLI auf dem Host. Vorher prüfen, ob SeaweedFS Rechte je Bucket und den GOVERNANCE-Bypass durchsetzt. Dumps im Bucket bleiben unverschlüsselt, weil der Restore-Drill im Worker sie liest. Verschlüsselt wird die Kopie, die der Host oder ein externer Speicher abholt. Regeln: BACKUP-DRILL-INTEGRITY-001, DOC-OBJECT-LOCK-001.

### Etappe 3: Mandantengrenze in PostgreSQL

Beim Update laufen die Migrationen vor dem Start der neuen App (`_deploy_core`). Die alte App arbeitet also kurz mit dem neuen Schema. Sperrende Policies kommen deshalb erst ein Release nach den Änderungen, die sie voraussetzen. Zu jeder liegt eine getestete Rücknahme-Migration bereit.

Nachtrag vom 30. Dezember 2026: 3.1 bis 3.3 und 3.6 sind umgesetzt, 3.4 und 3.5 bis auf die genannten Punkte. Nachweise und offene Punkte stehen in der [Checkliste](2026-12-29-umbau-etappe-3.md). Abweichend vom Absatz oben kommen alle Änderungen in einem Update, weil es kein Release dazwischen gab. 3.5 begann außerdem, ohne dass die [Entscheidung](#entscheidungen) über die Ausnahmen vorlag. Kanzlei, Portal, Worker und n8n [stehen deshalb während der Migrationen](2026-12-29-umbau-etappe-3.md#beim-ausrollen-beachten); das Update hält sie selbst an. Die Befunde aus drei Runden [Nachprüfung](2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026) sind behoben, 14 Verweise ohne Mandantenbindung sind dokumentiert; das Portal kann keinen davon nutzen. Auch die Punkte der [Schlussprüfung](2026-12-29-umbau-etappe-6.md#schlussprüfung) sind behoben. Geprüfter Stand der abgehakten Schritte ist der [Endstand](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

- [ ] **3.0 Release vom heutigen Stand.** Das letzte Tag ist `v0.2.1` mit 159 Migrationen, heute sind es 353. Nachtrag: nicht erfolgt; nach den Etappen 2, 3 und 5 sind es 460.
- [x] **3.1 Schnelle Policies (B2) und SP-01.** Zuerst `portal_inbox_thread` und `client_interaction`, danach die übrigen. Ein Gate meldet Zugriffsfunktionen, die je Zeile laufen. Regeln: ACCESS-CLIENT-MODE-001 und ACCESS-NOTIFICATION-RECIPIENT-001. Dieselbe Ursache wie M104 der Vollprüfung; deren Regressionstest ist erneut ausgeführt ([Nachweis](2026-12-29-umbau-etappe-3.md#31-schnelle-policies-und-prüferkonten-b2-sp-01)).
- [x] **3.2 Paar-Trigger durch zusammengesetzte Fremdschlüssel ersetzen (B5).** `time_entry.client_id` hat jetzt einen Fremdschlüssel; Zeilen ohne passenden Mandanten nennt die Migration mit Spalte und Anzahl und bricht dann ab. Löschregel, noch zu bestätigen: Die Anwendung kann Mandanten nicht löschen. Regel: ACCESS-TENANT-RLS-001 ([Nachweis](2026-12-29-umbau-etappe-3.md#32-fremdschlüssel-statt-trigger-b5)).
- [x] **3.3 Portalseite sperren (S3, B1), in zwei Releases.** 34 von 56 Tabellen zeigen einem Kontakt in der Datenbank heute auch fremde Mandanten. Der Anwendungscode filtert sie. Nach der Messung aus 2.3 sind es 100 von 162 Tabellen; je geschlossener Tabelle den Eintrag in `schutzklassen.ts` streichen. Nachtrag: in einem Release umgesetzt, die Messung zeigt keine Tabelle mehr mit fremden Mandanten, die Liste der Abweichungen ist leer ([Nachweis](2026-12-29-umbau-etappe-3.md#33-portalseite-s3-b1)). Die [Angriffsbefunde als Portalkontakt](2026-12-29-umbau-etappe-3.md#als-portalkontakt) sind bis auf die dort offen geführten Punkte behoben.
- [ ] **3.4 Kanzleiseite vorbereiten.** Ausnahmen als benannte Funktionen; der geprüfte Mandant steht in der Transaktion. Alte und neue Sicht je Person in der Installation selbst vergleichen, Ausgabe nur in Zahlen und Kennungen. Nachtrag: Die Funktionen und das Vergleichswerkzeug sind umgesetzt. Offen ist der Lauf an echten Daten; auf dem Server gibt es dafür `./taxtronik werkzeug client-access`. Der Mandant in der Transaktion entfällt, die Policies leiten den Zugriff aus der Person ab ([Stand](2026-12-29-umbau-etappe-3.md#34-kanzleiseite-vorbereiten)).
- [ ] **3.5 Kanzleiseite sperren.** Nachtrag: umgesetzt in zwölf Migrationen, die 32 roten von 2.286 Web-Datenbanktests und acht spätere sind einzeln bewertet. Im Vergleich an einem gefüllten Testbestand [fehlte keine Frist](2026-12-29-umbau-etappe-3.md#vergleich-der-sichtbarkeit). Die [Angriffsbefunde als nicht zuständige Person](2026-12-29-umbau-etappe-3.md#als-nicht-zuständige-person) sind bis auf die dort offen geführten Punkte behoben, die Laufzeitschwelle ist eingehalten. Offen ist der Vergleich an echten Daten ([Stand](2026-12-29-umbau-etappe-3.md#35-kanzleiseite-sperren-b1-b8)).
- [x] **3.6 Festschreibung schließen (SP-02, SP-08, SP-09)** und die anderen Funktionen aus B6 gleich behandeln. Je geschlossene Lücke ist der Eintrag in `festschreibungsfaelle.ts` gestrichen ([Nachweis](2026-12-29-umbau-etappe-3.md#36-festschreibung-b6-sp-02-sp-08-sp-09)).

**Abbruch:** PostgreSQL 18 zeigt keinen klaren Gewinn, im Vergleich fehlt eine Frist, oder die Datenbankzeit der Mandantenakte steigt um mehr als 20 % (gesetzte Schwelle).

Nachtrag vom 30. Dezember 2026: Keine der drei Bedingungen ist eingetreten. PostgreSQL 18 zeigt den Gewinn, im Vergleich an einem gefüllten Testbestand fehlte keine Frist; der Vergleich an echten Daten steht aus. Die Datenbankzeit der Mandantenakte lag zuerst 47 bis 105 % höher, nach dem Zusammenfassen von Abfragen im letzten Lauf höchstens 13 % ([Messung](2026-12-29-umbau-etappe-3.md#35-kanzleiseite-sperren-b1-b8)).

### Etappe 4: Formularzustand und eine Form für Actions

Eigene Zuordnung, nicht gegengeprüft: 119 der 519 Funde aus Vollprüfung und Behebung betreffen den Formular- und Seitenzustand, die nach Anzahl größte Klasse. Bei hohen und mittleren Funden führt die Fachlogik.

Umgesetzt am 29. und 30. Dezember 2026, Nachweise und offene Punkte in der [Checkliste](2026-12-29-umbau-etappe-4.md). Ein Lauf in Forgejo steht aus. Geprüfter Stand der abgehakten Schritte ist der [Endstand](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

- [x] **4.1 Formularzustand der GwG-Prüfung zusammenführen**, zuerst `identity-document-review.tsx`. Tests mit zwei gleichzeitigen Bearbeitern; alle Regressionstests des Bereichs erneut ausführen. Umgesetzt für die sechs Masken mit gespeichertem Stand und die Entscheidung über die Prüfung; die [Bedienprobe](2026-12-30-bedienproben-umbau.md) in Chromium und Firefox ist erfolgt, Safari steht aus ([Nachweis](2026-12-29-umbau-etappe-4.md#41-formularzustand-der-gwg-prüfung)).
- [x] **4.2 Guard für begrenzte Listen (W7):** Gesamtzahl, Weiterblättern oder begründete Ausnahme. Umgesetzt mit 21 begründeten Ausnahmen; die übrigen Tabellen aus W7 sind nicht auf gemeinsame Bausteine umgestellt ([Nachweis](2026-12-29-umbau-etappe-4.md#42-guard-für-begrenzte-listen-w7)).
- [x] **4.3 Aktionsfabrik erproben (W2, W4)** an reminders, absences, binders und phone-notes. Mandantenbezug und Protokoll sind Pflichtangaben, ihr Fehlen ist ein Typfehler. Vorher den Zugriffstest aus 2.2 für diese Bereiche ergänzen. Umgesetzt für 25 von 26 Actions ([Nachweis](2026-12-29-umbau-etappe-4.md#43-baustein-für-aktionen-auf-einem-datensatz-w2-w4)).
- [ ] **4.4 Nur dort ausrollen, wo mehrere Actions denselben Datensatz bearbeiten.** Entfällt, wenn in 4.3 mehr als ein Viertel der Actions Sonderoptionen braucht. Entfällt nach diesem Kriterium: 12 von 26 Actions brauchen Sonderoptionen. Die Bestätigung der Zählweise steht aus ([Nachweis](2026-12-29-umbau-etappe-4.md#44-ausrollen-auf-weitere-actions)).
- [x] **4.5 Modulgrenzen in der vorhandenen `eslint.config.mjs` (W1):** rund 26 Kanten. Kein Paketschnitt. Umgesetzt als 14 Schichten ohne Ausnahmen ([Nachweis](2026-12-29-umbau-etappe-4.md#45-modulgrenzen-w1)).

### Etappe 5: Portal und fremde Dateien abtrennen

Nachtrag vom 30. Dezember 2026: 5.1, 5.2, 5.4 und 5.5 sind umgesetzt, 5.3 bis auf den Filter. 5.6 wartet auf die [Entscheidung](#entscheidungen). Eine [Prüfung gegen Angriffe](2026-12-29-umbau-etappe-5.md#prüfung-gegen-angriffe) hat den Aufbau des Portals geändert; offen ist, dass gegen Verbindungsfluten eines Absenders nur eine Firewallregel hilft, die der Betreiber einrichtet. Nachweise und offene Punkte stehen in der [Checkliste](2026-12-29-umbau-etappe-5.md). Abweichend vom Plan kommen auch 5.1 und 5.5 in einem Release, weil es dazwischen keines gab. Geprüfter Stand der abgehakten Schritte ist der [Endstand](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

- [x] **5.1 Verbindung mit BYPASSRLS aus dem Webprozess entfernen (S2).** Eng begrenzte SQL-Funktionen und die Entfernung kommen in einem Release. ADR 0002 ist ergänzt ([Nachweis](2026-12-29-umbau-etappe-5.md#51-keine-verbindung-mit-bypassrls-im-webprozess-s2)).
- [x] **5.2 Portal als eigener Prozess** aus demselben Image, mit eigener Datenbankrolle und eigenem Sitzungsgeheimnis. Die öffentlichen Token-Wege sind einem Prozess zugeordnet, `SECRET_BOX_KEY` ist Pflicht, das Portal kommt ohne BYPASSRLS und ohne den Akteurstyp SYSTEM aus. Über den Plan hinaus führt die Datenbank die Portalsitzung, das Portal liest über Sichten, hat ein eigenes Redis und legt Dateien nur in einem Eingang ab ([Nachweis](2026-12-29-umbau-etappe-5.md#52-portal-als-eigener-prozess-s2)). Abweichung: Der Schlüssel des Kalenderabos ist vom Sitzungsgeheimnis des Portals abgeleitet statt eigenständig. Der Umstieg ist samt Rückweg an Installationen geprüft, von `main` ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)) und von `v0.2.1` ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)).
- [ ] **5.3 Redis-Zugang je Dienst, Filter für ausgehenden Verkehr, `pids_limit`.** Umgesetzt bis auf den Filter: Die Netze sind getrennt, Zieladressen werden nicht gefiltert. Das Portal nutzt statt eines Zugangs zum gemeinsamen Redis ein eigenes ([Nachweis](2026-12-29-umbau-etappe-5.md#53-redis-zugang-ausgehender-verkehr-prozessgrenzen)). Ob das genügt, ist zu entscheiden.
- [x] **5.4 Lesedienst (S4):** Parser ohne Geheimnisse und ohne Internet, als weiterer Einstieg im Worker-Image. Fällt er aus, gilt die Datei als nicht gelesen ([Nachweis](2026-12-29-umbau-etappe-5.md#54-lesedienst-für-fremde-dateien-s4)). Die Grenzen sind noch zu bestätigen.
- [x] **5.5 argon2id aus `node:crypto`**, in einem statt zwei Releases ([Nachweis](2026-12-29-umbau-etappe-5.md#55-passwort-hashes-mit-argon2id)). Die Parameter sind eine Sicherheitsentscheidung und noch zu bestätigen.
- [ ] **5.6 FIDO-Attestation vereinfachen (S7)**, nur nach ausdrücklicher Entscheidung. Nicht umgesetzt ([Stand](2026-12-29-umbau-etappe-5.md#56-fido-attestation-vereinfachen-s7)).

### Etappe 6: Dienste und Betriebs-CLI

6.5 und der tcms-Teil von 6.2 sind vom fibu-PR unabhängig. Der Rest beginnt danach mit neuer Messung.

Nachtrag vom 31. Dezember 2026: 6.1 bis 6.6 sind umgesetzt, 6.7 bis auf den Schnitt von taxone. Nachweise und offene Punkte stehen in der [Checkliste](2026-12-29-umbau-etappe-6.md). Geprüfter Stand der abgehakten Schritte ist der [Endstand](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

- [x] **6.1 Zeitstempelprüfer nach fibu übernehmen (SP-04)** und einen Lauf einrichten, der veraltete Kopien meldet (D2) ([Nachweis](2026-12-29-umbau-etappe-6.md#61-kopien-zwischen-den-repositories-sp-04-d2)). Offen: erster Lauf auf dem Runner; die Kopie von `scripts/fachkatalog` in fibu ist seit 6.7 wieder veraltet.
- [x] **6.2 Vertragsstand in `health` nennen und vergleichen (D1).** Das strikte Lesen bleibt ([Nachweis](2026-12-29-umbau-etappe-6.md#62-vertragsstand-in-health-d1)).
- [x] **6.3 Ein gemeinsamer Dienst-Client für tcms und fibu (D4, W5).** 1.068 Zeilen weniger, geschätzt waren 1.000 bis 1.400 ([Nachweis](2026-12-29-umbau-etappe-6.md#63-ein-client-und-ein-web-rahmen-d4-w5)).
- [x] **6.4 Ein gemeinsames Ops-Modul (D7, T4).** In diesem Schritt 981 Zeilen weniger, geschätzt waren 800 bis 1.000; über den ganzen Umbau ist das Modul gewachsen ([Nachweis](2026-12-29-umbau-etappe-6.md#64-gemeinsames-betriebsmodul-d7-t4)).
- [x] **6.5 Host-Werkzeuge in einem Einmal-Container (T3).** Keine npm-Pakete mehr auf dem Produktivserver ([Nachweis](2026-12-29-umbau-etappe-6.md#65-werkzeuge-im-einmal-container-t3)). Das Update von `main` ist am Endstand gelaufen, die Erstinstallation am Stand `e8a397f36`.
- [x] **6.6 Betriebs-CLI schrittweise in TypeScript (T5)**, zuerst `.env` und Rotation ([Nachweis](2026-12-29-umbau-etappe-6.md#66-betriebs-cli-in-typescript-t5)). Weitere Teile sind nicht begonnen.
- [ ] **6.7 Erzeugte Katalogdatei nicht mehr einchecken (T8), taxone in Sichten und Kern teilen (D3).** T8 ist umgesetzt ([Nachweis](2026-12-29-umbau-etappe-6.md#67-fachkatalog-t8-und-taxone-d3)). D3 ist offen und braucht das taxone-Repository.

## Bewusst nicht vorgesehen

- **Monorepo für Konsole, fibu, tcms und taxone:** erst nach 6.1 bis 6.3 neu bewerten. Diese Schritte sind seit dem 29. Dezember umgesetzt, die Bewertung steht aus. ADR 0016 ist jung, die Lizenz von tcms ungeklärt.
- **`apps/web` in Pakete schneiden:** bringt in der Simulation 158 auf 125 s Prüfzeit und verschiebt rund 133.000 Zeilen.
- **Prisma ersetzen, Trigger abbauen, Policies generieren:** kein messbarer Gewinn oder Verlust der letzten Schutzgrenze (B9, B8).
- **Unbekannte Felder in Dienstantworten verwerfen:** Ein neues Sperrfeld ginge unbemerkt verloren (D1).
- **Prüfpaket der Audit-Kette:** erst, wenn ein Prüfer es verlangt.
- **BullMQ durch PostgreSQL ersetzen:** nicht gemessen.

## Entscheidungen

- [ ] Welche Vorgänge dürfen die Mandantengrenze der Datenbank überschreiten? Nachtrag vom 29. Dezember 2026: nach dem Vorschlag umgesetzt, bevor die Entscheidung vorlag. Dublettenprüfung, laufender Timer, Tax-CMS-Zuständigkeit und Prüfer-Download haben eine benannte Funktion mit dem kleinsten nötigen Ergebnis. Die Fristenkontrolle braucht keine: Den kanzleiweiten Tagesabschluss schreibt nur die Leitung. Die [Bestätigung](2026-12-29-umbau-etappe-3.md#entscheidungen-der-kanzlei) fehlt.
- [ ] Portal als eigener Prozess? Vorschlag: ja, unter der Bedingung in 5.2. So umgesetzt, die Bedingung ist erfüllt, Bestätigung offen ([ADR 0027](../adr/0027-portal-eigener-prozess.md)). Weitere Punkte zum Portal stehen im [Bericht](2026-12-29-umbau-etappe-5.md#entscheidungen-der-kanzlei).
- [ ] Wo liegt die Sicherungskopie, die kein Container löschen kann? Vorschlag: Der Host oder ein externer Speicher holt sie verschlüsselt ab. Unverändert offen ([C1](2026-12-30-umbau-entscheidungen.md#c-technik-und-betrieb)).
- [ ] Wird der Nachweis des FIDO-Schlüsselmodells gebraucht? Falls nicht, entfallen 2.068 Zeilen (nach dem Umbau rund 2.040). Unverändert offen, 5.6 hängt daran.
- [ ] Muss der Host ganz ohne Node auskommen? Vorschlag: nein. So umgesetzt, Bestätigung offen ([ADR 0026](../adr/0026-betriebs-cli-in-typescript.md)).

## Nachweis zu Schritt 1.1

Der Patch ändert am Produktcode nur Typen; dazu kommt ein Testhelfer samt einer angepassten Testdatei. Geprüft in einer Kopie des Stands `59478241`, nicht im Repository angewandt.

| Messung                                     | Vorher                | Nachher       |
| ------------------------------------------- | --------------------- | ------------- |
| `tsc` für db                                | 40,4 s                | 15,7 s        |
| `tsc` für evidence, mail, gwg zusammen      | 45,5 s                | 7,0 s         |
| `tsc` für worker                            | 26,1 s                | 19,9 s        |
| `tsc` für web, kalt                         | 142 bis 150 s, 6,4 GB | 121 s, 3,9 GB |
| Kalter `next build` mit 4096 MB, mit Tests  | Speicherabbruch       | erfolgreich   |
| Kalter `next build` mit 4096 MB, ohne Tests | erfolgreich           | erfolgreich   |
| Speicher der Typprüfung ohne Tests          | 3,7 GB                | 3,1 GB        |

- [x] ESLint vollständig, alle Guards aus `pnpm lint` und Prettier bestanden.
- [x] Unit-Tests mit und ohne Patch gleich: web 11.465, mail 279, worker 737 bestanden. Zwei Worker-Tests scheitern in beiden Ständen, weil die Kopie BullMQ 5 statt 6 enthält.
- [x] Der Web-Build ohne Testdateien entspricht dem Kontext des Images nach `.dockerignore`. Das Limit von 4096 MB im Dockerfile reicht heute, die Reserve beträgt rund 10 %.
- [ ] DB-Tests, E2E und Forgejo-Lauf mit dem Patch. Nachtrag vom 31. Dezember: DB-Tests und E2E sind am Endstand grün ([Läufe](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs)), der Lauf in Forgejo steht aus.
- [x] Unit-Tests mit den Paketversionen aus dem Lockfile. Nachtrag vom 31. Dezember: Job `unit-tests` am Stand `e8a397f36` grün, mit Installation aus dem Lockfile ([Läufe](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs)).

## Grenzen

- Datenbankzeiten stammen aus PGlite (PostgreSQL 17.5) und gelten nur als Verhältnis. PostgreSQL 18, Docker, Redis und SeaweedFS standen nicht zur Verfügung.
- Einsparungen in Zeilen sind Schätzungen. Aussagen zu Rust-Bibliotheken beruhen auf Kenntnis; Rust-Code wurde nicht gebaut.
- Nicht geprüft: fibu nach dem PR, Bedienung im Browser, SeaweedFS-Rechte, ein echter Update- und Rollback-Lauf.
