# Zeitstempel der fibu-Tagessiegel durch die Konsole (E13), Anteil der Konsole, am 18. Dezember 2026

Prüfcheckliste zur Umsetzung von D-63/E13 in der Konsole. Rey hat am 18.12.2026 entschieden, dass
die Konsole die Tagessiegel von fibu mit ihrer TSA aus den Einstellungen stempelt
(`packages/evidence`) und es keinen eigenen Zeitstempeldienst gibt
([Abschluss F8, Entscheidungen 18. Dezember 2026](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026)).
Der Teil von fibu steht in fibu#24 mit eigener Checkliste
([fibu `docs/reviews/2026-12-18-e13-zeitstempel-konsole.md`](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-18-e13-zeitstempel-konsole.md)).

- **Ausgangsstand:** Konsole `main` `afebc418`, Branch `claude/blissful-wright-b92d64`. fibu-Vertrag
  aus fibu `fcf9f0e6f75f` (Kopf von fibu#24, CI-Lauf 2289 grün; von der Koordination geprüft).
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
      Entschieden (E13): Es gilt die TSA der Konsole aus den Einstellungen. Umgesetzt mit diesem
      Pull-Request und fibu#24. Offen, bis beide auf `main` sind und die CI dieses Pull-Requests
      grün ist; danach im fibu-Bericht abzuhaken.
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
      Nachweis: „Fachkatalog-Diff-Gate erfüllt: 6 Fachpfad-Änderungen konkret zugeordnet“.
      Abweichung zur Erwartung der Koordination (Ausnahme für das Vendoring), gemeldet.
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

- **Diff-Gate:** Die Koordination erwartete eine Ausnahme für das neue Vendoring; das Gate verlangt
  keine (siehe Checkliste). Keine Ausnahme angelegt.
- **Release-Reihenfolge:** siehe D-58 oben; die Compose-Datei dieses Stands passt nur zu einem
  fibu-Worker ab fibu#24.

## Offen nach diesem Lauf

- CI dieses Pull-Requests (insbesondere `fibu-vertrag` gegen fibu `main` mit fibu#24, DB-Suiten,
  `test:ops`), danach Nachtrag hier und Abhaken von D-63 im fibu-Bericht.
- Ein DB-Test des Jobs mit dem echten Lease (der Lease ist in `fibu-abholung-db.test.ts` und
  `fibu-stammdaten-db.test.ts` belegt; der Job nutzt dieselbe Funktion `beanspruche`).
- Erster Lauf mit der TSA des Betriebs.

## Prüfläufe

Folgen im Nachtrag mit dem geprüften Stand.
