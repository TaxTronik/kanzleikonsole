# Zeitstempel der fibu-Tagessiegel durch die Konsole (E13), Anteil der Konsole, am 18. Dezember 2026

Prüfcheckliste zur Umsetzung von D-63/E13 in der Konsole. Rey hat am 18.12.2026 entschieden, dass
die Konsole die Tagessiegel von fibu mit ihrer TSA aus den Einstellungen stempelt
(`packages/evidence`) und es keinen eigenen Zeitstempeldienst gibt
([Abschluss F8, Entscheidungen 18. Dezember 2026](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026)).
Der Teil von fibu steht in fibu#24 mit eigener Checkliste
([fibu `docs/reviews/2026-12-18-e13-zeitstempel-konsole.md`](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-18-e13-zeitstempel-konsole.md)).

- **Ausgangsstand:** Konsole `main` `ea57b9d7` (zuerst `afebc418`, danach rebased auf den Stand mit
  E21 und n8n 3.7.4), Branch `claude/blissful-wright-b92d64`. fibu-Vertrag aus fibu `fcf9f0e6f75f`,
  dem Kopf von fibu#24; die Koordination hat ihn geprüft und per Fast-Forward auf fibu `main`
  gebracht ([Nachtrag zur CI von fibu#24](#nachtrag-ci-von-fibu24-18-dezember-2026)).
- **Gelesen:** `AGENTS.md` beider Repositories; [Abschluss F8](2026-12-17-fibu-abschluss.md)
  (Entscheidungen, „Punkte dieser Berichte, die im fibu-Bericht stehen“),
  [F5](2026-12-16-fibu-anbindung.md) (Übernommene Punkte, Betrieb); Regeln FIBU-DIENST-001,
  AUDIT-RFC3161-ANCHOR-001 und in fibu FIBU-AUDIT-TRAIL-001; `apps/worker/src/tsa-port.ts`,
  `packages/evidence/src/ports/`, die Jobs `fibu-abholung` und `fibu-stammdaten`.
- **Regeln:** FIBU-DIENST-001 bleibt ein ungeprüfter Entwurf. Kein `approved`, kein `reviewer`,
  kein `reviewed_at`, kein `reviewed_content_hash`.
- **Daten:** nur synthetische Werte und Platzhalternamen; die TSA ist in den Tests eine Attrappe,
  im Vertragstest gegen den echten Dienst wird nichts gestempelt.

## Übernommen aus früheren Berichten

- [ ] **D-63 Auswahl des Zeitstempeldienstes** (fibu-Bericht; Konsole
      [F5, Übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte):
      „Versiegelung, HMAC-Schlüssel, RFC-3161-Anbieter“ und „Betrieb (F5) … Auswahl des
      Zeitstempeldienstes“; zugeordnet im [Abschluss F8](2026-12-17-fibu-abschluss.md#punkte-dieser-berichte-die-im-fibu-bericht-stehen)).
      Entschieden (E13): Es gilt die TSA der Konsole aus den Einstellungen. Umgesetzt mit fibu#24
      (auf fibu `main` `fcf9f0e`) und diesem Pull-Request. Offen, bis dieser auf `main` ist und seine
      CI grün ist; danach im fibu-Bericht abzuhaken.
- [ ] **Betrieb (F5): TSA nur per https mit Vertrauensanker** ([F5](2026-12-16-fibu-anbindung.md#übernommene-punkte)):
      abgelöst. `fibu setup managed` verlangt keine TSA mehr, Material `tsa-ca`/`tsa-kette` und
      doctor-Zeile `FIBU_TSA_URL` entfallen (Checkliste unten). Die TSA der Konsole wählt
      `resolveTsa`; die Vertrauensanker sind die der Konsole (`TSA_TRUSTED_ROOTS_FILE`, eingebaut
      GlobalSign R6). Nachweis folgt mit der CI (`test:ops`).
- [ ] **D-58 gemeinsamer Release** (Abschluss F8, Offen: Rey): Vertrag geändert; Konsole und fibu
      gemeinsam ausrollen. Eine Konsole mit diesem Stand neben einem fibu-Worker ohne fibu#24 hätte
      keine TSA-Angaben mehr in Compose; der alte Worker siegelte dann nicht (`KONFIGURATION_FEHLT`).
      Deshalb nur zusammen mit dem fibu-Release, der fibu#24 enthält.
- [ ] **K-B01 fachliche Freigabe** (Abschluss F8): FIBU-DIENST-001 bleibt ungeprüft; Prüffragen
      unverändert.

## Entscheidungen dieses Auftrags (nicht von Rey bestätigt)

1. **Stempelwert statt Siegel-Hash** (mit fibu#24): Die Konsole stempelt die UTF-8-Bytes von
   `fibu:audit-seal-timestamp:v1:<Siegel-Hash>` mit dem unveränderten `TimestampPort`
   (`timestamp(payload)`, SHA-256 der Daten) und prüft mit `verifyDetailed` gegen ihre
   Vertrauensanker. `packages/evidence` bleibt unverändert.
2. **Nur verankerte Antworten gehen an fibu.** fibu prüft die Kette zu einer Wurzel nicht (keine
   eigene TSA-Konfiguration, E13); die Konsole liefert deshalb nur Antworten mit
   `trustAnchored` ab. Die Koordination hat diese Aufteilung bestätigt und nennt sie Rey.
3. **Nur ein externer RFC-3161-Port liefert ab.** In Entwicklung wählt `resolveTsa` ohne
   öffentliche TSA den lokalen Self-Timestamp (kein Token); dann bleibt das Siegel offen (Zähler
   `ohneTsa`, Warnung im Log). In Produktion wirft `resolveTsa` ohne externe TSA; das zählt als
   Fehler.
4. **Adresse der TSA ohne Zugangsdaten, Query und Fragment** an fibu: Eine eigene Adresse in den
   Einstellungen kann einen Schlüssel in der Query tragen; fibu speichert die Angabe dauerhaft.
5. **Lease des Systemakteurs** wie Abholung und Stammdaten (ein Lauf je Tenant gleichzeitig), alle
   15 Minuten, höchstens 50 Siegel je Tenant und Lauf, Abbruch des Tenants beim ersten TSA- oder
   Ablieferungsfehler (kein Hämmern auf die TSA), 409 und 404 nur für das Siegel.
6. **Rückstand im Admin-Bereich:** Das Ergebnis trägt `backlog` (gelesene, nicht gestempelte
   Siegel); `/staff/admin/jobs` zeigt die Queue `fibu-zeitstempel` mit Rückstand, letztem Lauf und
   letztem Fehler. doctor behält `FIBU_ZEITSTEMPEL` (Siegel ohne Zeitstempel nach 36 Stunden).
7. **Betrieb ohne fibu-TSA:** `--tsa-url`, `--tsa-ca`, `--tsa-kette` weist `setup` mit Hinweis ab,
   statt sie still zu übergehen; eine alte `FIBU_TSA_URL` in der `.env` bleibt wirkungslos und
   erscheint in keiner doctor-Zeile.

## Checkliste

### Vertrag

- [x] **Neu vendort aus fibu `fcf9f0e6f75f`** (`scripts/fibu/sync-contract.mjs`): `system.ts`,
      `endpunkte.ts`, `fehler.ts` geändert, `uebernahme.ts` entfernt (mit dem Export
      `./uebernahme` in `packages/fibu-contract/package.json` und der Probe im Guard des
      Systemakteurs). Nachweis: `pnpm guard:fibu-contract` im Linux-Lauf (Abschnitt Prüfläufe).
- [x] **Diff-Gate ohne Ausnahme:** `packages/fibu-contract/` ist in der Konsole kein Fachpfad
      (`docs/fachkatalog/pfade.json`); die Fachpfade dieses Laufs (`apps/worker/src/fibu/`,
      `apps/worker/src/jobs/fibu-`, `apps/web/src/server/fibu/`) ordnet FIBU-DIENST-001 zu.
      Nachweis: „Fachkatalog-Diff-Gate erfüllt: 6 Fachpfad-Änderungen konkret zugeordnet“. Eine
      Ausnahme für das Vendoring ist nicht möglich (Konflikte unten).
- [x] **Feste Texte der drei neuen Prüfcodes** (`ungueltig-texte.ts`, vollständig per
      `satisfies`). Nachweis: Typecheck `@taxtronik/web`, `zustand.test.ts`.

### Worker-Job `fibu-zeitstempel`

- [x] **Stempeln genau des Stempelwerts, Prüfung gegen die Anker, Ablieferung** mit dem echten
      `FibuClient` gegen einen Fake-fibu-Server (Pfade, Schemas, Bestätigung `knd: SYSTEM` ohne
      `cli`, geprüft mit `pruefeAkteur`). Nachweis: `fibu-zeitstempel.test.ts`.
- [x] **Ohne offene Siegel keine TSA; Wiederholung idempotent (`wiederholt`), 409
      (`schonGestempelt`) und 404 nur das Siegel.** Nachweis: ebenda.
- [x] **Ohne externe TSA nichts abgeliefert; TSA-Fehler, nicht verankerte Antwort und 400 von fibu
      beenden den Lauf des Tenants; der nächste Lauf stempelt nach.** Nachweis: ebenda (Prüfcode
      im Log, nie Mandanten-ID, Siegel-Hash oder Adresse der TSA).
- [x] **Lease eines anderen Laufs, Modul aus, fibu nicht konfiguriert: keine Anfrage.** Nachweis:
      ebenda.
- [x] **Guard des Systemakteurs:** nur `fibu/dienst.ts` ruft `siegelOffenLesen` und
      `zeitstempelAbliefern`; der Job darf `@taxtronik/fibu-client` importieren. Nachweis:
      `fibu-systemakteur-guard.test.ts`.
- [x] **Queue und Registrierung:** `fibu-zeitstempel` alle 15 Minuten. Nachweis:
      `scheduler.test.ts`, `worker-registry.test.ts`, `job-queues.test.ts`.
- [ ] **Vertrag gegen den echten Dienst** (`vertrag-dienst.test.ts`, CI-Job `fibu-vertrag`):
      offene Siegel eines frischen Tenants leer, Ablieferung für ein unbekanntes Siegel 404, eine
      Person schon im Client abgewiesen. Lokal: Abschnitt Prüfläufe; in der CI erst, wenn fibu#24
      auf `main` ist (der Job holt den vendorten Commit aus dem öffentlichen Repository).
- [ ] **Ende zu Ende mit einer echten TSA:** nicht geprüft (kein Aufruf externer Dienste in Tests).
      Der erste Lauf im Betrieb zeigt sich im Admin-Bereich (Rückstand) und in doctor.

### Betrieb

- [x] **`scripts/ops/fibu.sh`:** keine TSA-Prüfung und keine TSA-Materialien mehr, Pflichtmaterial
      nur der Ring, `setup` weist die früheren Optionen ab, `status` nennt die Konsole als Quelle
      der Zeitstempel, doctor ohne `FIBU_TSA_URL`. Nachweis: `ops-fibu.test.sh`,
      `redteam-ops-fibu.test.sh` (Linux-Lauf).
- [x] **`docker-compose.fibu.yml`:** keine TSA-Variablen und Secrets für `fibu-worker`. Nachweis:
      `fibu-compose.test.mjs` (13 Tests, auf dem Host mit Docker-CLI).
- [x] **Doku:** `docs/operations/fibu-betrieb.md` (Abschnitt 10 neu), `secret-rotation.md`,
      `.env.example`, Hilfe von `./taxtronik`, ADR 0016 (Nachtrag), FIBU-DIENST-001 (Nachtrag E13),
      CHANGELOG unter `[Unreleased]`.

## Konflikte und Abweichungen (gemeldet, nicht still aufgelöst)

- **Diff-Gate:** Die Koordination wünscht eine begründete Ausnahme für das neue Vendoring. Das Gate
  verlangt keine, weil `packages/fibu-contract/` kein Fachpfad ist, und es nimmt keine an: Neue
  Ausnahmen dürfen nur überwachte Fachpfade nennen (`scripts/fachkatalog/diff-guard.mjs`, Meldung
  „… darf nur überwachte Fachpfade enthalten“). Keine Ausnahme angelegt; Begründung des
  Vendorings steht hier und im Commit.
- **Release-Reihenfolge:** siehe D-58 oben; die Compose-Datei dieses Stands passt nur zu einem
  fibu-Worker ab fibu#24.

## Offen nach diesem Lauf

- CI dieses Pull-Requests (insbesondere `fibu-vertrag` gegen fibu `main` mit fibu#24, DB-Suiten,
  `test:ops`), danach Nachtrag hier und Abhaken von D-63 im fibu-Bericht.
- Ein DB-Test des Jobs mit dem echten Lease (der Lease ist in `fibu-abholung-db.test.ts` und
  `fibu-stammdaten-db.test.ts` belegt; der Job nutzt dieselbe Funktion `beanspruche`).
- Erster Lauf mit der TSA des Betriebs.

## Nachtrag: CI von fibu#24 (18. Dezember 2026)

Der Teil von fibu ([fibu#24](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/24)) lief zweimal
durch die CI von fibu; der Bericht dort nennt nur den ersten Lauf.

- **Lauf 2282** (Nummer 79, auf `af705e8`): grün Lieferkette, Format, Typecheck, Lint, Tests,
  Fachkatalog (darin `zeitstempel.test.ts`, 5 Tests auf dem Runner), Secret-Scan,
  Abhängigkeitsprüfung, Sicherheit. Rot der DB-Job: im ersten Durchgang überschritt im Worker
  `shop-abruf.db.test.ts`, „Planer: geplanter Abgleich mit dem Systemakteur …“, 30 Sekunden (Datei
  82 s; in den Läufen 75 bis 78 2,5 bis 14 s). Gleichzeitig liefen zwei Läufe der Konsole auf
  denselben Runnern (2283, 2284); der DB-Job von fibu und der Backup-Job der Konsole nutzen beide
  den Host-Port 15434. Befund: Last bzw. Überschneidung der Läufe, kein Bezug zur Änderung. Images
  liefen nicht (hängen am DB-Job).
- **Lauf 2289** (Nummer 80, auf `fcf9f0e`): alle sechs Jobs grün. DB-Job in beiden Durchgängen
  grün (darin `zeitstempel.db.test.ts` mit 4 Tests, `shop-abruf.db.test.ts` mit 16 Tests in 30,5 s),
  Images mit „laufprobe: alle Prüfungen bestanden“.
- Danach hat die Koordination fibu#24 geprüft und per Fast-Forward auf fibu `main` `fcf9f0e`
  gebracht; diesen Commit vendort dieser Pull-Request.

## Prüfläufe

Geprüfter Stand: Commit `afe12e44` auf `main` `ea57b9d7`. Der Commit mit diesem Abschnitt ändert nur
diese Checkliste. Linux: Container `node:24.24.0-bookworm` auf dem LF-Export, für das Diff-Gate ein
Verlauf aus zwei Commits (Basis `ea57b9d7`). Vor dem Rebase lief dieselbe Prüfung auf `afebc418`
(Code-Commit `98a1319b` bzw. `3999a494`); dort scheiterten zwei Tests von `ops-fibu.test.sh` an der
alten Zahl von 20 Laufzeitdateien (jetzt 18), behoben vor dem Rebase.

| Prüfung                                                                                                      | Ergebnis                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `bash scripts/ci/setup.sh install`, `setup.sh prisma` (Linux)                                                | Exit 0                                                                                |
| `pnpm lint` (Guards Paranoid-E2E, Komplexität, Tax-CMS- und fibu-Vertrag, taxone, Demonamen; ESLint) (Linux) | Exit 0                                                                                |
| `pnpm format:check` (Linux)                                                                                  | Exit 0                                                                                |
| `scripts/tests/ops-fibu.test.sh` (Linux)                                                                     | „37 ops-fibu tests passed.“                                                           |
| `scripts/tests/redteam-ops-fibu.test.sh` (Linux)                                                             | „8 red-team ops-fibu tests passed.“                                                   |
| `node --test scripts/tests/fibu-compose.test.mjs` (Windows mit Docker-CLI)                                   | 13 bestanden                                                                          |
| Tests `@taxtronik/worker`, `@taxtronik/config`, `@taxtronik/fibu-client` (Linux, ohne Datenbank)             | 66, 12 und 2 Dateien bestanden (DB- und Dienstsuiten übersprungen)                    |
| Web `src/server/fibu` (Linux)                                                                                | 15 Dateien bestanden, 2 übersprungen                                                  |
| Typecheck `@taxtronik/worker`, `config`, `fibu-client`, `web` (8 GB Heap) (Windows)                          | 0 Fehler                                                                              |
| `bash scripts/fibu/vertragstest.sh D:/GitHub/fibu-e13` (fibu-api und -migrate aus fibu `fcf9f0e6f75f`)       | „Vertragstest gegen fibu@fcf9f0e6f75f bestanden“, 10 von 10 (darin der neue Fall E13) |
| `pnpm fachkatalog:check` (Linux)                                                                             | „Fachkatalog gültig und aktuell: 95 Regeln.“                                          |
| Diff-Gate mit `FACHKATALOG_PR_BASE=ea57b9d7` (Linux)                                                         | „Fachkatalog-Diff-Gate erfüllt: 6 Fachpfad-Änderungen konkret zugeordnet.“            |

Danach auf den Kopf von #40 (E18, `5cb2ea82` auf `ea57b9d7`) rebased, damit ein CI-Lauf beide
Pull-Requests abdeckt (Absprache mit der Koordination); Code-Commit jetzt `f17dd0a9`. Einziger
Konflikt: `CHANGELOG.md` (beide Einträge unter „Hinzugefügt“ behalten); die erzeugten
Fachkatalog-Dateien führte Git ohne Konflikt zusammen, `fachkatalog:generate` änderte nichts.
Auf diesem Stand: `pnpm fachkatalog:check` (95 Regeln), Diff-Gate gegen `5cb2ea82` (6 Pfade) und
gegen `ea57b9d7` (26 Pfade, mit E18), Prettier für CHANGELOG und Bericht, die Worker-Tests des Jobs,
des Guards, des Planers und der Registrierung (20 Tests), Web `src/server/fibu` (148 Tests) und der
Typecheck von Web und Worker ohne Fehler.

Nicht lokal gelaufen: DB-Suiten der Konsole (keine geänderte Abfrage; der Lease ist in den DB-Tests
von Abholung und Stammdaten belegt), E2E, Images und Backup→Restore (kein Bezug zu Images oder
Datenbank). Sie folgen mit der CI dieses Pull-Requests.

## Nachtrag: erste CI von #43 (19. Dezember 2026)

Läufe auf `31cec8b3` (Kopf von #40 `5cb2ea82` mit den beiden Commits dieses Pull-Requests),
gestartet am 18.12. gegen 23:45 Uhr, nachdem in beiden Repositories kein Lauf mehr lief:

- **Security 2311 (1772):** grün (Secret-Scan, Abhängigkeitsprüfung, Produktionsimages und
  ClamAV-Engine).
- **CI 2310 (1771):** grün sind „fibu-Vertrag (echter Dienst)“ (gegen fibu `fcf9f0e`), Lint, Format,
  Guards und Fachkatalog, Typecheck, Unit-Tests, Ops-Skripte, Deploy-Readiness, XRechnung, E2E
  Paranoid, UI in Chromium und Firefox, Upgrade-Pfad und Backup→Restore. Rot „Migrations, RLS,
  Drift“: in `packages/db` scheiterte nur `src/__tests__/reminder-tickets.test.ts` („serializes 16
  simultaneous writers …“ mit `55P03 canceling statement due to lock timeout`, danach „rolls the
  counter … back“ mit dem übrig gebliebenen Zähler), 1058 von 1060 bestanden. Der Test gehört zu
  REMINDER-TICKET-001 und berührt nichts aus E13; in Lauf 1768 von #40 auf demselben Stand ohne
  E13 war er grün. Befund: Sperr-Zeitlimit unter Last.
- **Build Images 2309 (1770):** rot in `web` und `worker`, beide nach 20 Minuten mit
  `context deadline exceeded` gegen den Docker-Dienst des Runners (`docker-in-docker2`); die
  Installation im Build allein dauerte 12 Minuten 53 Sekunden, `web` stand noch in „Running
  TypeScript“, `worker` noch in der Installation. Befund: Infrastruktur (Zeitlimit des Runners),
  kein Fehler des Builds.

Neuer Lauf mit diesem Commit, sobald in beiden Repositories kein Lauf mehr läuft.
