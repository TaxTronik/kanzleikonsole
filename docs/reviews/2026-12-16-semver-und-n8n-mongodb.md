# semver GHSA-rfgr-cjwv-66j6 und n8n mit CVE-2026-126837 (16. Dezember 2026)

Auftrag (Rey über die Hauptsitzung: „Repariere wenn du kannst“): die zwei roten Jobs von
`security.yml` auf `main` beheben, damit PR #22 danach gemergt werden kann. Lässt sich ein Befund
nicht beheben, wird nichts gemergt und die Ursache gemeldet.

- Ausgangsstand: `main` @ `5d60b8f2` (gleich `forgejo/main`), Branch `claude/semver-ghsa-rfgr`.
- Befund laut geplantem Lauf 1546 auf `main` und den Läufen 1558, 1561 und 1564 von PR #22:
  „Dependency Audit“ (`semver`, zweimal „moderate“) und „Produktionsimages und ClamAV-Engine“
  (`n8nio/n8n:3.4.5`, „CRITICAL mit Fix=2 blockierend=2“).
- Begrenzter Auftrag: nur diese zwei Befunde. Keine anderen Abhängigkeiten oder Images geändert.

## Übernommene Punkte

- [x] Aus dem K0-Prüfbericht `docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md` (PR #22,
      Abschnitt „Nachtrag: Forgejo-CI auf aaccafa2“): `security.yml` rot an zwei vorbestehenden
      `main`-Befunden. Hier untersucht.
- [ ] Aus dem [n8n-3.4.5-Bericht](2026-12-07-n8n-3-4-5.md#offene-punkte): Renovate-PR 19 und eine
      mögliche Grenze auf stabile n8n-Releases bleiben offen; Produktivbestand nur am Prüfstack
      belegt. Unverändert, nicht Teil dieses Auftrags.

## 1. semver (behoben)

- [x] **Befund.** `pnpm audit --prod --audit-level moderate` (Job-Ausgabe 1564) meldet
      GHSA-rfgr-cjwv-66j6 zweimal: `semver` >=7.0.0 <7.8.6 über `@azure/msal-node > jsonwebtoken`
      (Mail) und `bullmq` (Web, Worker), `semver` >=6.0.0 <6.3.2 über
      `next > styled-jsx > @babel/core` (vier Pfade). Im Lockfile standen 6.3.1 und 7.8.5.
- [x] **Ursache, warum ein Update nicht reicht.** `pnpm update -r semver` hob 6.3.1 auf 6.3.2 und
      zwei Bezüge von 7.8.5 auf 7.8.6. `bullmq` 5.81.6, die neueste Version, pinnt `semver`
      aber exakt auf 7.8.5 (`pnpm view bullmq@5.81.6 dependencies`), also blieb diese Kopie.
- [x] **Lösung.** Zweig-genaue, exakte Overrides in `pnpm-workspace.yaml` nach dem Muster von
      `nanoid@3`/`nanoid@5`: `semver@6: '6.3.2'` und `semver@7: '7.8.6'`, mit Begründung und GHSA.
      Danach enthält das Lockfile nur noch `semver@6.3.2` und `semver@7.8.6`; geprüft über die
      Paket- und Snapshot-Einträge, nicht nur über den Override-Block (Gedächtnis: Selektoren
      können ins Leere greifen).
- [x] **Mindestreife.** 6.3.2 und 7.8.6 erschienen am 2026-11-02 (`pnpm view semver time`), also
      ohne Release-Age-Ausnahme; `minimumReleaseAgeExclude` bleibt leer.
- [x] **Install-Hooks.** Weder 6.3.2 noch 7.8.6 hat `preinstall`, `install` oder `postinstall`;
      `allowBuilds` und die Soll-Liste in `scripts/check-pnpm-supply-chain.sh` bleiben unverändert.
- [x] **Audit lokal** nach der Änderung, alle drei Stufen aus `security.yml`:
      `--prod --audit-level moderate`, `--audit-level high` und `--audit-level low`: je
      „No known vulnerabilities found“.
- [x] Kein Major-Sprung: 6.3.1 → 6.3.2 und 7.8.5 → 7.8.6 sind Patch-Releases desselben Zweigs.

## 2. n8n (nicht behoben, kein stabiler Fix)

Trivy 0.77.0 aus `scripts/ci/setup-trivy.sh` (`aquasec/trivy:0.77.0@sha256:6c905f47…`), lokal,
`--scanners vuln`, eigener Cache-Volume `k0-trivy-cache` (Datenbank vom Lauftag).

- [x] **Ursache.** Die zwei kritischen Befunde in `n8nio/n8n:3.4.5@sha256:099941b7…` sind beide
      CVE-2026-126837 im MongoDB-Treiber, den n8n mitliefert: `mongodb` 6.11.0 und 6.21.0
      (`/usr/local/lib/node_modules/n8n/node_modules/.pnpm/mongodb@…`), behoben in 7.8.0, also
      einem Major-Sprung des Treibers innerhalb von n8n. Ein Override von außen ist nicht möglich;
      das Image wird unverändert vom Hersteller bezogen.
- [x] **Verfügbare Versionen** (Docker-Hub-API, 16. Dezember):

| Version | veröffentlicht (UTC) | Kanal                       | CRITICAL laut Trivy                      |
| ------- | -------------------- | --------------------------- | ---------------------------------------- |
| 3.4.5   | 7.12. 08:13          | bisheriger Pin              | 2 (CVE-2026-126837, mongodb 6.11 / 6.21) |
| 3.4.x   | –                    | kein neuerer Patch          | –                                        |
| 3.5.8   | 14.12. 08:14         | 3.5-Linie (am 7.12. Vorab.) | nicht geprüft                            |
| 3.6.5   | 16.12. 08:14         | `stable`, `latest`          | 2 (dieselben, mongodb 6.11 / 6.21)       |
| 3.7.1   | 16.12. 08:13         | `next`, `beta`              | 0                                        |

- [ ] **Entscheidung offen** (an die Hauptsitzung gemeldet): (A) auf ein stabiles n8n mit
      `mongodb` ≥ 7.8.0 warten, (B) die Vorabversion 3.7.1 übernehmen (bisher bewusst nicht, siehe
      [n8n-3.4.5-Bericht](2026-12-07-n8n-3-4-5.md#versionswahl)) oder (C) eine eng begrenzte
      Einzelbewertung wie beim Postgres-`gosu`-Befund (`scripts/ci/postgres-gosu-assessment.mjs`),
      die nachweist, dass der MongoDB-Knoten nicht genutzt wird. (C) ist eine Freigabe nach
      ASSURANCE-RELEASE-EVIDENCE-001 und nicht von einer KI zu treffen.
- Folge: Der Image-Job von `security.yml` bleibt rot, bis eine der Entscheidungen umgesetzt ist.
  Deshalb wird dieser Branch nicht gemergt, ebenso wenig PR #22.

## 3. Prüfungen

Linux-Container `node:24.24.0-bookworm` (Version aus `.nvmrc`) auf einem LF-Export des gestagten
Baums mit der Abhängigkeitsänderung (ohne diesen Bericht):

- [x] **Frische Installation** (AGENTS.md, Abhängigkeiten): `node_modules` fehlte vorher,
      `pnpm install --frozen-lockfile --prod=false --store-dir /tmp/leerer-store` ohne
      `--ignore-scripts`: Exit 0, 924 Pakete, alle heruntergeladen, „Lockfile passes supply-chain
      policies“, gebaut nur die vier freigegebenen Hooks wie bisher.
- [x] `sh scripts/check-pnpm-supply-chain.sh` (`guard:supply-chain`): Exit 0.
- [x] `pnpm audit --prod --audit-level moderate` und `pnpm audit --audit-level high`: Exit 0.
- [x] `pnpm format:check`, `pnpm fachkatalog:check`, `pnpm lint`, `pnpm typecheck`: Exit 0.
      `docs:check` scheiterte dort nur an der CHANGELOG-Verknüpfung auf diesen damals noch
      fehlenden Bericht; mit Bericht auf dem Host „Dokumentationslinks gültig“.
- [x] Unit-Tests aller Pakete wie im Job `unit-tests` (16 von 16): web 6.933 bestanden, 50
      übersprungen; worker 602 (BullMQ); mail 182 (`@azure/msal-node`).
- [x] `pnpm test:ops`: ops-lib 155, ops-sessions 7, ci-apt 5, ops-tcms 46, Red-Team TCMS 5 und
      Backup 3, TCMS-Pins, env-tool, Migrations-Wrapper und `test:migrate-deploy` im Container;
      `tcms-compose` und `n8n-runner-compose` (brauchen die Docker-CLI) 15 von 15 auf dem Host.
- [x] `pnpm fachkatalog:diff`: „keine Fachpfad-Änderungen“; kein FK-EXC nötig.
- Nicht lokal: der Produktions-Build der Web-App (`@babel/core` nutzt `semver` 6 beim Build) und
  E2E; beides läuft in der Forgejo-CI.

## Offene Punkte

- [ ] n8n: Entscheidung (A), (B) oder (C) durch Rey; danach eigener Branch mit Upgrade-Proben nach
      [Ablauf](2026-12-02-n8n-3-upgrade-nachweise/ablauf.txt) bzw. mit Einzelbewertung.
- [ ] Forgejo-CI für diesen Branch: Erwartet sind `ci.yml` und `build-images.yml` grün, in
      `security.yml` der Dependency Audit grün und der Image-Job weiter rot (n8n).
- [ ] Merge dieses Branches und danach von PR #22 erst, wenn `security.yml` vollständig grün ist.

Nachtrag: CI, Merge und Reys n8n-Entscheidung siehe
[Nachtrag vom 16. Dezember](#nachtrag-ci-merge-nach-main-und-n8n-entscheidung-16-dezember-2026).

## Nachtrag: CI, Merge nach main und n8n-Entscheidung (16. Dezember 2026)

Ergebnisse nach dem ursprünglichen Lauf; die Abschnitte oben geben den Stand vor dem Push wieder.

- [x] **Forgejo-CI für PR
      [TaxTronik/kanzleikonsole#23](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/23)**
      (AGit, Basis `main` @ `5d60b8f2`, Kopf `d6577d7f718d0001250ce4dcaecd99c5ae2fb37e`):
  - `ci.yml` (Lauf 1566): alle 12 Jobs grün, darunter Lint, Typecheck, Unit Tests,
    „Migrations, RLS, Drift“, E2E Paranoid, „UI in Chromium und Firefox“, Upgrade-Pfad und
    „XRechnung-Konformität (KoSIT)“. Damit sind auch der Produktions-Build und E2E aus Abschnitt 3
    belegt.
  - `build-images.yml` (Lauf 1565): web und worker grün.
  - `security.yml` (Lauf 1567): **Dependency Audit grün** (GHSA-rfgr-cjwv-66j6 behoben) und
    Secret Scan grün. „Produktionsimages und ClamAV-Engine“ rot, laut Job-Ausgabe allein durch
    `n8nio/n8n:3.4.5@sha256:099941b7…` („CRITICAL mit Fix=2 blockierend=2“). Alle anderen Images
    ohne blockierenden Befund; PostgreSQL meldet weiter einen CRITICAL mit Fix, der über die
    bestehende `gosu`-Einzelbewertung nicht blockiert („blockierend=0“).
- [x] **Merge nach `main`.** Freigabe durch Rey über die Hauptsitzung: semver mergen, sobald
      `ci.yml` und der Dependency Audit grün sind; der rote Image-Job ist derselbe Befund wie auf
      `main`. Den Fast-Forward-Push von `d6577d7f` nach `main` hat der Auto-Mode dieser Sitzung
      abgelehnt; er wurde nicht auf anderem Weg wiederholt. Danach („Merg einfach und weg damit“)
      hat die Hauptsitzung PR #23 und PR #22 gemeinsam zusammengeführt:
  - `main`: `5d60b8f2` → `b1790d7df35cbf5a9c170214910e4adca85a41e1`, ein Merge-Commit mit erstem
    Elternteil `d6577d7f` (dieser Branch) und zweitem Elternteil `ff313224` (PR #22).
  - Vorab laut Hauptsitzung: konfliktfrei (`git merge-tree`); im Linux-Container
    `pnpm install --frozen-lockfile --lockfile-only` und `scripts/check-pnpm-supply-chain.sh` mit
    Exit 0; Diff-Gate mit Push-Basis `5d60b8f2` erfüllt (44 Fachpfade); `fachkatalog:check` mit
    90 Regeln.
  - Hier nachgeprüft: `forgejo/main` zeigt auf `b1790d7d`, die Eltern sind wie angegeben, und
    `d6577d7f`, `ff313224`, `6e441acd`, `db11783c` und `4337c653` sind Vorfahren von `main`.
  - Die PRs #22 und #23 stehen in Forgejo weiter auf „offen“ (ein Push nach `main` schließt
    AGit-PRs nicht); Rey schließt sie.
- [x] **Reys n8n-Entscheidung: (A) warten**, bis ein stabiles n8n-Release `mongodb` ≥ 7.8.0
      mitbringt. Keine Vorabversion (3.7.1), keine Einzelbewertung, `NODES_EXCLUDE` unverändert.
      Der Image-Job von `security.yml` bleibt bis dahin auf `main` rot. Dieselbe Frage war seit dem
      [Bericht vom 9. Dezember](2026-12-09-renovate-updates-umsetzung.md#n8n-befunde) offen; dort
      hätte sie im ursprünglichen Lauf als übernommener Punkt stehen müssen.
- [ ] **Läufe auf `main` @ `b1790d7d` (Push):**
  - `build-images.yml` (Lauf 1568): web und worker grün.
  - `security.yml` (Lauf 1570): Dependency Audit und Secret Scan grün; Image-Job rot, laut
    Job-Ausgabe wieder allein durch `n8nio/n8n:3.4.5` („blockierend=2“), alle anderen Images
    „blockierend=0“.
  - `ci.yml` (Lauf 1569): 11 von 12 Jobs grün, darunter E2E Paranoid, „Migrations, RLS, Drift“,
    Lint und Typecheck. **„Unit Tests (ohne DB)“ rot:** Von 7.005 Tests scheitert allein
    `apps/web/src/__tests__/action-result-contract.test.ts` › „friert lokale
    ActionResult-Strukturkopien repo-weit ein“ an der Zeitgrenze (27,0 s bei `testTimeout`
    20 s); 6.954 bestanden, 50 übersprungen.
  - **Ursache Runner-Last:** Der Job lief von 19:00 bis 19:09 Uhr, gleichzeitig mit den übrigen
    Konsole-Jobs, dem web-Image-Build sowie Läufen von fibu und tcms. Derselbe Test brauchte in
    den grünen Läufen 1557, 1563 und 1566 zwischen 11,2 und 17,3 s und lokal auf `b1790d7d`
    2,8 bzw. 3,6 s (zwei Läufe, je 8 von 8 bestanden). Dieselbe Zeitüberschreitung steht schon
    im [Bericht vom 2. Dezember](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md) (PR 13,
    „Runner-Last, kein Bezug zur Änderung“).
  - Offen: ein grüner `ci.yml`-Lauf auf `main`. Den Job kann nur Rey mit Anmeldung neu starten;
    sonst prüft ihn der nächste Push nach `main`.

### Offene Punkte nach diesem Nachtrag

- [ ] n8n: Wiedervorlage, sobald ein stabiles Release (Tag `stable`) `mongodb` ≥ 7.8.0 enthält;
      dann eigener Branch mit Upgrade-Proben nach
      [Ablauf](2026-12-02-n8n-3-upgrade-nachweise/ablauf.txt) und Trivy-Nachweis.
- [ ] Renovate-PR 19 und die Grenze auf stabile n8n-Releases aus dem
      [n8n-3.4.5-Bericht](2026-12-07-n8n-3-4-5.md#offene-punkte) bleiben unverändert offen.
- [ ] Die zwei repo-weiten Scans in `action-result-contract.test.ts` liegen in der CI mit 11 bis
      17 s nahe an der Zeitgrenze von 20 s und scheitern unter Last (2. und 16. Dezember).
      Eigener Auftrag; hier nicht geändert.

## Nachtrag: grüner Lauf auf main und eigene Zeitgrenze der repo-weiten Scans (16. Dezember 2026)

Herkunft: die offenen Punkte „ein grüner `ci.yml`-Lauf auf `main`“ und „repo-weite Scans in
`action-result-contract.test.ts` nahe an der Zeitgrenze“ aus dem Nachtrag oben. Rey hat das
Anheben der Grenze freigegeben („Ja, anheben“).

- [x] **Grüner Lauf auf `main`:** `ci.yml` auf `a9a137e7` (Lauf 1571) in allen 12 Jobs grün,
      „Unit Tests (ohne DB)“ mit 6.955 bestanden und 50 übersprungen. Die vier repo-weiten Scans
      brauchten dort 7,8 s, 5,6 s, 6,3 s und 5,0 s. `security.yml` (Lauf 1572) wie erwartet nur
      im Image-Job rot (n8n). Gelesen über die öffentliche API
      (`/actions/runs/2039/jobs`, `/actions/jobs/7319/logs`).
- [x] **Eigene Zeitgrenze:** Die vier Tests in `action-result-contract.test.ts`, die alle
      Produktdateien parsen, haben jetzt `REPO_SCAN_TIMEOUT_MS = 60_000`. Das sind gut das
      Doppelte der längsten beobachteten Laufzeit (27,0 s in Lauf 1569) und das Dreifache der
      bisherigen Grenze. Alle anderen Tests behalten die 20 s aus `apps/web/vitest.config.ts`.
      Prüfungen, Baselines und Erwartungen sind unverändert. Die Ursache bleibt die Runner-Last
      bei gleichzeitigen Läufen mehrerer Repositories
      (wie im [Bericht vom 2. Dezember](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md), PR 13); ein
      schnellerer Scan wäre ein eigener Auftrag und ist hier nicht umgesetzt.
- [x] **Nachweis:** Im Linux-Container `node:24.24.0-bookworm` auf dem LF-Export dieses Stands
      (siehe Commit) frische Installation, Prisma-Client, `pnpm lint`, `pnpm format:check` und
      `action-result-contract.test.ts` (8 von 8) mit Exit 0; Diff-Gate ohne Fachpfad-Änderung.

## Nachtrag: CI auf 9742e138 (17. Dezember 2026)

Wortlaut der Elternsitzung, übernommen in der fibu-Anbindung (F5, Branch `feat/fibu-anbindung`
auf `9742e138`):

> CI auf 9742e138 (Zeitgrenze der repo-weiten Scans): Lauf 2042 in allen 12 Jobs grün,
> build-images 2041 grün, security 2043 nur im n8n-Image rot (bekannt, n8n 3.4.5,
> CVE-2026-126837 im gebündelten mongodb).

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
