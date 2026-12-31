# Softwareentwicklungs-, Wartungs- und Freigabeverfahren

- **Dokumentstatus:** gültige interne Verfahrensbeschreibung
- **Verantwortung:** Produktverantwortung
- **Letzte inhaltliche Prüfung:** 2026-08-23

Dieses Dokument beschreibt, wie TaxTronik entwickelt, geändert, getestet und
freigegeben wird. Es macht das eingeführte Verfahren für Dritte
(insb. Software-Prüfer, vgl. IDW PS 880 n.F. (01.2022), Tz. 54 ff.)
nachvollziehbar. Eine Verfahrensbeschreibung ist noch kein Nachweis ihrer
Durchführung; diese wird je Release über CI-, Review- und Freigabeartefakte
belegt. Änderungen am Verfahren werden hier im selben Commit nachgezogen.

## 1. Rollen und Verantwortung

| Rolle                                              | Besetzung/Beleg                                       | Verantwortung                                                                                                                                                                      |
| -------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verantwortlicher Entwickler / Produktverantwortung | Rey Koxha                                             | Anforderungen koordinieren, Architektur-Entscheidungen, Code-Review und betriebliche Release-Entscheidung                                                                          |
| Fachlicher Reviewer                                | für jede Freigabe konkret zu benennender Berufsträger | steuerliche, rechtliche und kanzleifachliche Beurteilung; nur diese Rolle darf einen Fachkatalogeintrag fachlich freigeben                                                         |
| KI-Assistenz                                       | agentenbasiertes Entwicklerwerkzeug                   | Werkzeug zur Implementierung, Analyse und Dokumentation — **kein** eigenständiger Freigeber; jede Änderung durchläuft maschinelle Gates und die erforderliche menschliche Freigabe |
| Maschinelle Kontrollen                             | Forgejo Actions                                       | reproduzierbare Prüfungen nach Abschnitt 4; keine Person, keine unabhängige Prüfung und kein Ersatz für Fach- oder Release-Freigabe                                                |
| Unabhängige Prüfer                                 | erst im konkreten Auftrag zu benennen                 | Prüfungsumfang, Prüfungshandlungen und Prüfungsurteil; nicht durch CI, KI-Review oder Repository-Autoren vorweggenommen                                                            |

Personelles Schlüsselrisiko und geringe Funktionstrennung sind bekannt. Sie
werden durch Dokumentation und maschinelle Kontrollen gemildert, aber nicht
beseitigt: Architektur-Entscheidungen in
[docs/adr/](../adr/), Betriebswissen in [docs/operations/](../operations/),
aktueller Einarbeitungs- und Übergabepfad in
[docs/HANDOFF.md](../HANDOFF.md).

## 2. Entwicklungsumgebung und Standards

- **Monorepo** (pnpm + Turborepo): `apps/web` (Next.js), `apps/worker`
  (BullMQ), `apps/e2e` (Playwright), `packages/*` mit klaren Verträgen.
  Versionsstände aller Abhängigkeiten sind über `pnpm-lock.yaml` fixiert;
  Installation ausschließlich mit `--frozen-lockfile`.
- **Abhängigkeits-Updates:** Ein selbst gehostetes Renovate
  (`.forgejo/workflows/renovate.yml`, Regeln in `renovate.json`) öffnet
  montags gruppierte Update-PRs für npm (frühestens 7 Tage nach
  Veröffentlichung, wie `minimumReleaseAge` in `pnpm-workspace.yaml`),
  digest-gepinnte Container-Images und SHA-gepinnte Actions. Der Bot läuft
  täglich. ClamAV-Patches und -Digestwechsel erhalten einen priorisierten
  eigenen PR ohne Montagsfenster. Major-Updates und
  die Node-/pnpm-Laufzeitpins entstehen erst nach Freigabe im Dependency
  Dashboard, weil sie mit `scripts/ops-lib.sh` und den Guards synchron bleiben
  müssen. Voraussetzungen (Bot-Konto, Secret `RENOVATE_TOKEN`, Variable
  `RENOVATE_ENABLED`, digest-gepinntes `RENOVATE_IMAGE`) stehen im Kopf des
  Workflows. Jedes Update durchläuft dieselben CI-Gates wie andere Änderungen.
  Die Repositories der Dienste (tcms, eric-bridge) bringen nur ihre Regeln mit;
  derselbe Lauf bearbeitet sie, sobald sie in `RENOVATE_WEITERE_REPOS` stehen.
- **Kanzlei und Portal in der Entwicklung:** `pnpm dev` bedient beide Oberflächen in
  einem Prozess unter `localhost:3000` und verbindet sich als `taxtronik_app`. In
  Produktion sind es zwei Prozesse mit zwei Datenbankrollen
  ([ADR 0027](../adr/0027-portal-eigener-prozess.md)). Portalcode vor dem Commit mit der
  Portalrolle prüfen: über die DB-Suiten mit
  `@taxtronik/db/testing/portalprozess` oder von Hand mit einem zweiten Server unter eigener
  Adresse. `scripts/setup.sh` legt das Passwort der Rolle in der `.env` an.

  ```bash
  TAXTRONIK_PROZESS=portal \
  DATABASE_APP_URL="postgresql://taxtronik_portal:<TAXTRONIK_PORTAL_PASSWORD>@localhost:5432/taxtronik?schema=public" \
  NEXTAUTH_URL=http://127.0.0.1:3001 PORTAL_PUBLIC_URL=http://127.0.0.1:3001 \
    pnpm --filter @taxtronik/web exec next dev --port 3001
  ```

  Der Browserlauf der CI startet dagegen den Produktionsbuild als zwei Server
  (`apps/e2e/README.md`).

- **Programmierstandards werden maschinell erzwungen**, nicht nur empfohlen:
  TypeScript strict (`tsconfig.base.json`), ESLint (`eslint.config.mjs`),
  Prettier (`.prettierrc`), EditorConfig und shellcheck (`.shellcheckrc`) für
  die Shell-Skripte. Verstöße brechen die CI.
- **Namens-/Strukturkonventionen:** Server-Logik unter `src/server/<domäne>/`,
  Server Actions je Route in `actions.ts` mit zod-validierten Inputs,
  Datenbankzugriff ausschließlich über `withTenantContext` (RLS-Kontext);
  Ausnahmen sind testseitig gesperrt (siehe Guard-Tests, Abschnitt 4).
- **Schichten in `src/server/`:** Ein Modul importiert nur aus tieferen
  Schichten. Die Reihenfolge steht in `SERVER_SCHICHTEN` (`eslint.config.mjs`);
  Lint und `server-schichten.test.ts` melden Verstöße.
- **Aktionen auf einem Datensatz** (laden, Mandantenzugriff prüfen, ändern,
  protokollieren, Seiten neu laden) können `datensatzAktion` und
  `neuanlageAktion` (`server/actions/datensatz-aktion.ts`) nutzen. Mandantenbezug
  und Protokoll sind dort Pflichtangaben; das Schreiben steht in `src/server/`.
- **Formulare und Aktionsaufrufe im Browser:** Formulare mit Server Action nutzen
  `ActionForm` oder `useActionForm` (`components/action-form.tsx`), einzelne
  Aufrufe `callAction` (`lib/call-action.ts`). Eingaben bleiben dadurch nach einem
  Fehler stehen, und eine fehlende Antwort des Servers erscheint als Meldung an der
  Stelle. Das Ergebnis jedes Aufrufs wird ausgewertet.
  `action-form-contract.test.ts` meldet Abweichungen.
- **Kommentar-Konvention:** Nicht-offensichtliche Entscheidungen werden am
  Code begründet und tragen eine Befund-/Audit-Referenz (z. B. `H7`, `P-2`,
  `Audit 2026-06 Befund 3`), sodass die Herkunft jeder Härtung
  nachvollziehbar bleibt.
- **Dokumentationspflicht:** Jede Änderung, die Verhalten, Betrieb oder
  Bedienung ändert, aktualisiert die betroffene Dokumentation (Anwender-,
  Technik-, Betriebsdoku) **im selben Commit**.
- **Fachkatalogpflicht:** Änderungen an steuerlicher, rechtlicher,
  compliance-relevanter oder kanzleifachlicher Workflow-Logik aktualisieren
  zusätzlich die betroffenen Regeln im
  [Fachkatalog](../fachkatalog/README.md). Fachliche Freigaben dürfen nur durch
  einen dokumentierten Berufsträger-Review entstehen.

## 3. Änderungsverfahren (Entwicklung und Wartung)

Für Änderungen an Setup und Launcher gelten zusätzlich die lokalen
[Regressionstests der Windows-Hilfsskripte](windows-hilfsskripte.md).

Jede Änderung — Feature, Fehlerbehebung, Härtung — folgt demselben Weg:

1. **Anlass festhalten:** fachliche Anforderung, Fehlerbild oder
   Review-/Audit-Befund (Befunde erhalten eine Kennung und werden im
   jeweiligen Dokument unter `docs/` geführt, z. B. im
   [Assurance- und Bedrohungsmodell](../assurance/assurance-model.md)).
2. **Implementierung** auf `main` bzw. Arbeitszweig; Migrationsänderungen
   ausschließlich additiv-vorwärts als neue, datierte Prisma-Migration
   (Expand/Contract-Konvention, siehe
   [docs/operations/release.md](../operations/release.md)).
   **Migrations-Zeitstempel:** Das Verzeichnis erhält den tatsächlichen
   Erstellungszeitpunkt und muss lexikografisch hinter der jüngsten vorhandenen
   Migration liegen. Historische, bereits applizierte Migrationen werden auch
   bei unglücklicher Benennung niemals umbenannt oder nachträglich geändert.
   `pnpm guard:migrationen` vergleicht dafür jede Migration der Vergleichsbasis
   (PR- oder Push-Basis, sonst `origin/main`) mit dem Arbeitsstand; ohne erreichbare
   Basis scheitert der Guard. Ledger-, Line-Ending-, Deploy- und Drift-Prüfungen sind
   vor Freigabe Pflicht.
   Funktionen, Trigger und RLS-Policies werden in ihrer
   [kanonischen Quelldatei](kanonische-sql-quellen.md) geändert; die Migration
   entsteht daraus mit `pnpm db:sql:migration`, und `pnpm db:sql:check` hält
   beide im CI gleich.
3. **Tests zuerst dort, wo der Fehler war:** Fehlerbehebungen erhalten einen
   Regressionstest, der den Fehler vor dem Fix nachweisbar reproduziert.
4. **Review:** Code-Review durch den Verantwortlichen; bei sicherheits- oder
   compliance-relevanten Änderungen zusätzlich strukturierte adversariale
   Reviews (mehrere unabhängige Prüfperspektiven, Ergebnisse in der
   Commit-Historie und den PR-Beschreibungen dokumentiert).
5. **Maschinelle Gates:** Pull Requests sowie Pushes auf `main`/`develop`
   lösen die CI aus (Abschnitt 4); der Release-Workflow ruft CI und Security
   für den Tag-Commit erneut auf. Ein roter Release-Lauf blockiert die
   Veröffentlichung der verifizierten Release-Artefakte.
6. **Commit-Hygiene:** thematisch geschnittene Commits mit aussagefähiger
   Beschreibung (was/warum); die Git-Historie ist Teil der
   Änderungsdokumentation.

**Hotfix-Pfad:** identisches Verfahren in verkürzter Taktung — auch ein
formaler Hotfix durchläuft alle CI-Gates und wird als eigenes Release
(Patch-Version) freigegeben. Für den PS-880-Nachweisumfang gilt ausschließlich
der Release-Kanal mit CI-gebauten, digest-gepinnten Images. Der technisch
unterstützte Source-Kanal baut dagegen lokal und kann deshalb nicht pauschal
als dasselbe geprüfte Artefakt gelten; er ist ohne gesonderte Build-, Test- und
Freigabe-Evidence vom formalen Scope ausgeschlossen.

## 4. Qualitätssicherung (maschinelle Kontrollen)

CI-Pipeline (`.forgejo/workflows/ci.yml`), läuft bei Pull Requests, Pushes auf
`main`/`develop` und als wiederverwendeter Workflow im Release-Lauf:

| Gate               | Inhalt                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `quality`          | Format-Baseline, Dokumentationslinks, Fachkatalog (`fachkatalog:check`, `fachkatalog:diff`), Guards (u. a. reale DATEV-Kennungen in Testdaten, gepinnte Images und Actions, Turbo-Pipeline, CI-Caches, Verdrahtung der DB-Suiten, veröffentlichte Migrationen), Migrations-Ledger-Tests          |
| `lint`             | ESLint mit Komplexitäts-Baseline sowie `guard:paranoid-e2e`, `guard:complexity` und `guard:tcms-contract` (`pnpm lint`)                                                                                                                                                                          |
| `typecheck`        | `pnpm typecheck` aller Pakete mit Turbo-Cache                                                                                                                                                                                                                                                    |
| `unit-tests`       | vollständige Unit-/Komponententests aller Pakete (außer DB-gebundenen)                                                                                                                                                                                                                           |
| `ops`              | shellcheck, Operator-CLI- und Compose-Tests (`pnpm test:ops`), PowerShell-Tests der Windows-Hilfsskripte                                                                                                                                                                                         |
| `db`               | Migrationen auf frischer DB, RLS-Cross-Tenant-Tests, Schema-Drift-Check (Schema ↔ Migrationshistorie), kanonische SQL-Quellen, Audit-Chain-CLI                                                                                                                                                   |
| `restore`          | echter Backup→Restore-Roundtrip mit Zeilenzahl-Assertions und Chain-Verifikation auf der wiederhergestellten DB                                                                                                                                                                                  |
| `upgrade-path`     | Migrationsstand des letzten Releases → aktuelle Migrationen → RLS-Tests (simuliert das Kunden-Update); unabhängig vom Tag Altbestandstests vor Datenmigrationen (`scripts/ci/migration-cutoff.sh`)                                                                                               |
| `ui-browser`       | Zusätzliche Formularprüfungen in Chromium und Firefox bei unterschiedlichen Browserzeiten und Fensterbreiten. Vorbelegung vor Eingabe, Bedienung und übergebene Werte werden am echten Formular geprüft.                                                                                         |
| `e2e-paranoid`     | vollständige Playwright-Suite (inkl. Smoke) gegen die gebaute App: Auth/RBAC, Tenant-Isolation, Compliance, Differential, Concurrency und Upload-Fuzz                                                                                                                                            |
| `fibu-vertrag`     | Vertragstest gegen einen echten fibu-Dienst: baut fibu-api, fibu-migrate und fibu-worker aus dem Commit des vendorten Vertrags (`packages/fibu-contract/VENDOR.json`) und prüft den Transport-Client und die Prüferansicht dagegen (`scripts/fibu/vertragstest.sh`)                              |
| `tcms-vertrag`     | Vertragstest gegen einen echten TCMS-Dienst: baut tcms-api und tcms-migrate aus dem Commit des vendorten Vertrags (`packages/tcms-contract/VENDOR.json`), spielt die Demodaten ein und prüft den Transport-Client dagegen (`scripts/tcms/vertragstest.sh`)                                       |
| `security.yml`     | Täglich und bei PRs/Pushes auf `main`/`develop`. Dependency-Audit (Produktion ab moderate und gesamter Graph ab high sperren, Vollbericht aller Schweregrade), Gitleaks, Fremdimages (CRITICAL mit Fix sperrt außer dem geprüften gosu-Befund), ClamAV-Herstellervergleich und Berichtsartefakte |
| `build-images.yml` | Validierung der Produktions-Image-Builds                                                                                                                                                                                                                                                         |

Alle Jobs von `ci.yml` starten ohne `needs` sofort und parallel. Ein
fehlschlagender Job lässt keinen anderen als übersprungen zurück, macht den
Lauf aber rot; der Release verlangt den gesamten Workflow
(`scripts/release/check-release-gates.mjs`).

Zusätzlich **Guard-Tests**, die Verfahrensregeln maschinell erzwingen
(Beispiele: keine ungeprüfte `PrismaClient`-Instanz außerhalb der Allowlist;
ENV-Schema-Validierung; Audit-Trigger-Verhalten). Testnachweise je Lauf
werden als zeitlich begrenzte CI-Artefakte gespeichert (siehe
[testkonzept.md](testkonzept.md), Abschnitt „Testnachweise").
Der Job `quality` validiert außerdem den Fachkatalog, seine lokalen Nachweise und
die deterministisch erzeugten Mensch-/KI-Indizes (`pnpm fachkatalog:check`). Das
zusätzliche Diff-Gate ordnet Änderungen an überwachten Fach- und Prisma-Pfaden
konkret einer geänderten Regel oder einer strukturierten, unveränderlichen
Ausnahme zu (`pnpm fachkatalog:diff`).

**CI-Läufe nacheinander:** Der Forgejo-Runner startet die Service-Container
(PostgreSQL, Redis, MailHog, ClamAV) im Host-Netz. Jeder Job mit Services nutzt
eigene, feste Host-Ports, sodass die Jobs eines Laufs parallel laufen. Zwei
Läufe (zwei Pull Requests, Release neben einem Push) würden dieselben Ports
belegen. Deshalb teilen sich „Quality“ und „Release Images“ die Gruppe
`ci-dienste` mit `cancel-in-progress: false`: Es läuft nur einer dieser Läufe,
weitere warten, der älteste zuerst. Diese Entscheidung
vom 27. Dezember 2026 löst Entscheidung 7 der Welle 15 (`runner.capacity: 1`)
ab; ein Runner darf mehrere Jobs gleichzeitig annehmen.

- Ein neuer Push bricht den älteren Lauf desselben Zweigs nicht mehr ab. Ist er
  überholt, in Forgejo von Hand abbrechen, am besten solange er noch wartet.
- Wird ein laufender Lauf abgebrochen, startet der nächste sofort und kann einen
  Port noch belegt finden. Rote Jobs mit „is not healthy“ dann neu starten.
- Ein Lauf, der hängt oder auf Freigabe wartet (Pull Request eines Kontos ohne
  Vertrauen), hält alle späteren auf. Was 24 Stunden gewartet hat, bricht Forgejo
  ab (`ABANDONED_JOB_TIMEOUT` in der `app.ini`).
- Es gilt die Fassung von `ci.yml` im jeweiligen Zweig. Ältere Zweige reihen
  sich erst ein, wenn sie `main` übernommen haben.
- Die Gruppe wirkt nur innerhalb dieses Repositorys. Andere Repositories am
  selben Runner brauchen eigene Ports.
- Neue Workflows mit festen Ports gehören in dieselbe Gruppe.
  `scripts/tests/ci-laeufe.test.mjs` prüft das für `services:` und für Aufrufe
  von `ci.yml` und `release.yml`, nicht für `docker run`.

**Typprüfung und Turbo-Cache:** `pnpm typecheck` prüft jedes Paket mit
`tsc --noEmit`; in `apps/web` erzeugt `next typegen` vorher die Routentypen.
Damit läuft dasselbe TypeScript-Programm wie in `next build` (dieselbe
tsconfig, dieselben Dateien und Optionen; der Build blendet zusätzlich Befunde
in Testdateien aus). Pakete, die nur TypeScript-Quellen exportieren, haben kein
`build`-Skript. Der Produktions-Build im Job `e2e-paranoid` startet parallel
zum Job `typecheck` und prüft die Typen deshalb selbst, wie Image-Builds und
lokale Builds. Für das Sammeln der Seitendaten und das Erzeugen statischer
Seiten nutzen diese Builds bis zu vier verfügbare CPUs. Im Quality-Lauf 1286
hatten sich dabei 31 Prozesse den Runner mit Datenbank- und Unit-Tests geteilt.
[Nachprüfung der Build-Parallelität](../reviews/2026-11-21-ci-bedienpruefung.md#nachtrag-zum-ersten-forgejo-lauf)

Den Schalter `TAXTRONIK_SKIP_BUILD_TYPECHECK=1` in
`next.config.mjs` setzt kein Workflow mehr (bis 2026-11 nutzte ihn der
E2E-Build, als sein Job noch nach `quality` lief). In Turbo hängen
`typecheck` und `test` über den leeren Task `transit`
an ihren Abhängigkeiten, damit eine Änderung an einem genutzten Paket den
Cache-Schlüssel ändert; `test` wird nie aus dem Cache abgespielt, weil Tests
Dateien außerhalb ihres Pakets lesen und jeder Lauf ein eigenes Testprotokoll
braucht. `scripts/tests/turbo-pipeline.test.mjs` und
`apps/web/src/__tests__/next-build-typecheck.test.ts` halten diese Regeln fest.

**CI-Caches:** Der Job `typecheck` speichert den Turbo-Cache (`.turbo/cache`) je
Commit und stellt den jüngsten Stand wieder her; Turbo verwendet daraus nur
Einträge mit identischem Task-Hash. Der Job `e2e-paranoid` speichert den
Turbopack-Cache des Produktions-Builds (`apps/web/.next/cache`, je Lockfile und
`next.config.mjs`) und die Playwright-Browser (je Revision aus
`playwright-core/browsers.json`). Ein Cache ersetzt kein Prüfergebnis: Tests
laufen immer, Turbopack und Turbo prüfen wiederhergestellte Einträge selbst.
`scripts/tests/ci-caches.test.mjs` prüft Pfade, Reihenfolge und Schlüssel.

## 5. Versionsführung und Freigabeverfahren

- **Versionsführung:** Git ist das einzige Quellsystem; jede Änderung ist
  einem Commit mit Autor, Zeitpunkt und Begründung zuordenbar. Releases sind
  annotierte SemVer-Tags (`vMAJOR.MINOR.PATCH`).
- **Formale Release-Freigabe = Tag plus grüner Release-Lauf:** Das Setzen und
  Pushen eines annotierten Versions-Tags ist die menschliche
  Release-Entscheidung. Verwendbare Release-Artefakte entstehen erst, wenn der
  vollständige CI-/Security-Lauf dieses Tags bestanden wurde und das signierte
  Manifest beide Image-Digests an den Tag-Commit bindet.
- **Programmidentität:** Der Tag-Push baut die Auslieferungs-Images in der
  CI (Trivy-Sicherheitsscan als Gate), pusht sie mit Versions-Tag und
  unveränderlichem Image-Digest in die Registry und versieht sie mit
  Versions-/Commit-Metadaten (OCI-Labels, `APP_VERSION`/`GIT_SHA` zur
  Laufzeit sichtbar in Admin-UI und `/api/health/detail`). Ausgelieferte
  Software ist damit im verifizierten Release-Kanal eindeutig einem Quellstand
  zuordenbar. Das ist eine Integritäts- und Identitätskontrolle, keine Aussage
  über fachliche Fehlerfreiheit.
- **Update-Verteilung:** signiertes Update-Manifest (Ed25519, fail-closed)
  mit Release-Notes und Migrations-Kennzeichnung; Einspielen beim Betreiber
  ausschließlich manuell über das dokumentierte Update-Verfahren mit
  automatischem Backup vor jeder Migration und definiertem Rollback-Pfad
  (siehe [docs/operations/release.md](../operations/release.md)).
- **Änderungsdokumentation:** [CHANGELOG.md](../../CHANGELOG.md) führt den
  `[Unreleased]`-Arbeitsstand und je Release einen versionierten Abschnitt mit
  Kennzeichnung der für den
  Prüfungs-Scope relevanten Einträge (Grundlage für Folgeprüfungen, vgl.
  IDW PS 880 n.F. (01.2022), Tz. 110).

## 6. Fehlermanagement

1. Eingang (Betreiber-Meldung, Monitoring-Alarm, eigener Befund) →
   Bewertung nach Schwere: _kritisch_ (Datenintegrität/Sicherheit/Ausfall) →
   Hotfix-Pfad; _normal_ → nächstes reguläres Release.
2. Reproduktion als Test **vor** dem Fix (Regressionsnachweis).
3. Fix + Test durchlaufen alle Gates; der Fix erscheint im CHANGELOG.
4. Compliance-relevante Vorfälle (z. B. Chain-Bruch, Restore-Fehlschlag)
   sind zusätzlich systemseitig protokolliert (Audit-Events, Notifications)
   und damit unabhängig vom Ticket nachweisbar.

## 7. Dokumentenlenkung

Diese Regeln gelten ab diesem Dokumentstand für Dateien unter `docs/`:

1. **Dokumenttyp kenntlich machen:** gültige Verfahrens-/Betriebsbeschreibung,
   Anwenderhilfe, Fachregel, Vorlage, Konzept/Zielbild oder historisches
   Archiv. Die zentrale Einordnung steht im [Doku-Index](../README.md).
2. **Änderung im selben Commit:** Verhalten, Betrieb, Testverfahren oder
   fachliche Logik und ihre Dokumentation werden gemeinsam geändert. Lokale
   Links werden durch `pnpm docs:check` technisch geprüft.
3. **Freigaben trennen:** Produktverantwortung gibt Releases frei;
   Berufsträger geben Fachkatalogregeln frei; unabhängige Prüfer erteilen nur
   im Prüfungsauftrag ein Prüfungsurteil. Ein Commit oder Inhalts-Hash belegt
   den Stand, authentifiziert allein aber keine fachliche Freigabe.
4. **Review-Anlass:** betroffene Dokumente werden bei jeder relevanten
   Änderung und zusätzlich vor einem formalen Release-/Prüfnachweis geprüft.
   Der jeweilige Evidence-Satz hält Reviewer, Datum, Commit und Abweichungen
   fest. Eine pauschale periodische Prüfung darf nicht behauptet werden, wenn
   sie nicht tatsächlich dokumentiert wurde.
5. **Ablösung:** überholte Dokumente werden nicht still weiterverwendet. Sie
   erhalten eine Archivwarnung, werden nach `docs/archive/` verschoben und aus
   aktuellen Indizes entfernt; nötige historische Links bleiben erhalten.
6. **Offene organisatorische Grenze:** Derzeit erzwingt keine `CODEOWNERS`-
   Regel eine personenbezogene Zweitfreigabe aller Dokumente. Dieses Risiko
   bleibt in der PS-880-Gap-Analyse offen und darf nicht durch den Link- oder
   Fachkatalog-Validator als geschlossen dargestellt werden.

## 8. Mitgeltende Dokumente

- [Testkonzept](testkonzept.md) — Testarten, Abdeckung, Nachweise
- [Release-/Update-Prozess](../operations/release.md)
- [Disaster-Recovery-Runbook](../operations/disaster-recovery.md)
- [Architektur](../architecture.md) und [ADRs](../adr/)
- [Gap-Analyse Prüfungsbereitschaft](../compliance/idw-ps880-pruefungsbereitschaft.md)
- [Prüfumgebung](../assurance/pruefumgebung.md) und
  [Release-Evidence](../assurance/ps880-release-evidence.md)
