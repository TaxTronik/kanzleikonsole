# KI-Lesedienst über AWS Bedrock: Betrieb in der Konsole (18. Dezember 2026)

Prüfcheckliste des Konsole-Anteils zu D-54 (E22): Rey hat am 18.12.2026 entschieden, den
KI-Lesedienst von taxone zu aktivieren und AWS Bedrock dafür vorzubereiten. Der Lesedienst
selbst liegt im fibu-Dienst (Regel `FIBU-AI-READER-001`, Prüfcheckliste
`docs/reviews/2026-12-18-bedrock-lesedienst.md` im fibu-Repository, Branch
`bedrock-lesedienst`). Hier geht es nur um die Betriebsdateien der Konsole.

- **Ausgangsstand:** `main` `92fbe1de`, Branch `claude/fibu-bedrock-lesedienst-d5c5be`.
- **Nicht geändert:** `apps/web`, Vertrag, Oberflächen (F6), `FROM`-Zeilen der Dockerfiles
  (Node-Pin-Sitzung), Dev-Stack.
- **Daten:** nur Testwerte (`ATTRAPPEZUGANG000001`, `wegwerfBedrockGeheim…`), kein AWS-Aufruf.

## Übernommen aus früheren Berichten

- [ ] **Ausgangsnetz `fibu-egress` ohne Begrenzung**
      ([Betriebsdoku](../operations/fibu-betrieb.md), Abschnitt 12, Stand F5). Mit dem
      Lesedienst kommen `bedrock-mantle.<region>.api.aws` und bei einer Rolle
      `sts.<region>.amazonaws.com` dazu. Auf Netzebene bleibt der Punkt offen; der fibu-Worker
      begrenzt den Ausgang des Lesedienstes selbst.
- [ ] **D-54 Datenschutzentscheidungen zum KI-Lesedienst** (fibu-Hauptbericht): Anbieter
      entschieden, fachliche Prüffragen offen (siehe Regel im fibu-Repository).

## Prüfpunkte

- [x] **Zugang nur als Datei.** Material `bedrock-zugang` (Format der Credentials-Datei der
      AWS-CLI), geprüft wie der Worker (`FIBU_NODE_BEDROCK`), abgelegt mit `0600`, als
      Laufzeitdatei `fibu-worker.bedrock-zugang` (UID 10002, `0400`), Secret
      `fibu_bedrock_zugang` nur für `fibu-worker`. Nachweis: `fibu-compose.test.mjs` (Pfad nur
      mit Merker, API ohne das Secret, Wert nie in Modell oder Container-Umgebung),
      `ops-fibu.test.sh` (`test_material_is_validated_and_stored_privately`,
      `test_lesedienst_is_on_only_with_complete_configuration`).
- [x] **Ohne vollständige Konfiguration aus, mit Grund.** `fibu_lesedienst_stand`: an nur mit
      Zugang, gültiger Modell-ID (`anthropic.…`, optional `eu.`), Region der Geografie EU
      (leer: `eu-central-1`), gültiger Rolle und Zeitlimit; `FIBU_LESEDIENST=aus` schaltet ab.
      Derselbe wirksame Wert für `fibu-api` und `fibu-worker` (`FIBU_LESEDIENST_STAND`).
      Nachweis: `test_lesedienst_is_on_only_with_complete_configuration`.
- [x] **Stand sichtbar.** `compose`-Wrapper meldet ihn einmal, `status` (`Lesedienst`) und
      `doctor` (`FIBU_LESEDIENST`) zeigen ihn, nie einen Wert der Zugangsdatei.
- [ ] **Speicher des Workers.** Die abgeschirmte PDF-Prüfung darf 512 MB belegen; der Standard
      `FIBU_WORKER_MEM_LIMIT=512m` reicht dafür nicht sicher. Dokumentiert (Abschnitt 5 und 12
      der Betriebsdoku), Standard nicht geändert.
- [x] **Puffer in den fibu-Sicherungen dokumentiert** (Entscheidung A vom 18.12.2026, fibu ADR
      0001 §3.4, Nachtrag): Betriebsdoku Abschnitt 5, Absatz „KI-Lesedienst über AWS Bedrock“.
      Ob Belege so lange in Sicherungen liegen dürfen, ist eine offene Prüffrage der fibu-Regel.
- [ ] **Start mit echtem Image und echten Zugangsdaten.** Offen, bis Rey AWS-Konto,
      Modellfreigabe und Zugang liefert und der fibu-Stand mit dem angeschlossenen Lesedienst
      vorliegt.

## Prüfläufe

Stand des Commits, Linux-Container `node:24.24.0-bookworm` mit einem LF-Export des Baums:

- `pnpm guard:supply-chain` in Ordnung; `bash scripts/ci/setup.sh install` und `pnpm lint` ohne
  Fehler (zwei bekannte Warnungen in `packages/tax`, nicht aus diesem Stand);
  `pnpm fachkatalog:check` gültig (94 Regeln).
- `bash scripts/tests/ops-fibu.test.sh`: 37 von 37 bestanden, darunter
  `test_lesedienst_is_on_only_with_complete_configuration` und der erweiterte Materialtest;
  `bash scripts/tests/redteam-ops-fibu.test.sh`: 8 von 8.
- Shellcheck mit dem Aufruf der CI (`taxtronik scripts/*.sh scripts/ops/*.sh infra/scripts/*.sh
scripts/fibu/*.sh`, Version 0.9.0): ohne Befund.
- Windows, Host: `node --test scripts/tests/fibu-compose.test.mjs` 13 von 13 (braucht die
  Docker-CLI); Prettier für die geänderten Markdown- und Testdateien ohne Befund.
- Erster Containerlauf: Ein alter Test erwartete noch 19 statt 20 Laufzeitdateien
  (`test_doctor_reports_runtime_file_owner_mode_and_staleness`); Ursache die neue Datei
  `fibu-worker.bedrock-zugang`, behoben, danach grün.

Nicht geprüft: Start mit echten Zugangsdaten und echtem fibu-Image aus der Registry (es gibt
noch kein fibu-Release mit dem Lesedienst).

## Nachtrag 18. Dezember 2026: erste CI und finaler Rebase auf `930c212e`

- [x] **CI-Lauf 2193 (PR #35, Stand `4a145955`)** rot nur im Job Backup→Restore: Der
      PostgreSQL-Dienst des Jobs wurde nicht gesund, bevor ein Schritt dieses Stands lief
      (Infrastruktur, Runner unter Last). Alle anderen Jobs grün. Kein Codebefund; nicht neu
      angestoßen.
- [x] **Rebase auf `main` `930c212e`** (F6 #36 mit Vertrag aus fibu `1e844d7`, Node 24.24.0, F8):
      einziger Konflikt im `CHANGELOG.md` (beide Einträge unter `Hinzugefügt` behalten, dieser
      zuerst). `docker-compose.fibu.yml` und `scripts/ops/fibu.sh` ohne Konflikt; der neue
      Healthcheck des fibu-Workers (Lebenszeichen, E3.6) und die Variablen des Lesediensts stehen
      nebeneinander.
- [x] **Vertrag:** Dieser Stand ändert weder `packages/fibu-contract` noch `packages/fibu-client`,
      und der fibu-Stand des Lesediensts ändert `packages/contract` nicht (Diff gegen fibu
      `a5ad72c` leer). Kein neuer Endpunkt; die Konsole liefert keine Bytes nach (Variante A).
      Beobachtet, nicht Teil dieses Auftrags: Die vendorte Kopie aus `1e844d7` enthält noch
      `src/uebernahme.ts`, das fibu ab `24e2e60` (F7) nicht mehr hat.
- [x] **Prüfläufe auf `930c212e`**, Linux-Container `node:24.24.0-bookworm` mit LF-Export:
      `pnpm guard:supply-chain`, `setup.sh install`, `pnpm lint` Exit 0 (0 Fehler, die zwei
      bekannten Warnungen wie auf `main`), `pnpm format:check` ohne Befund,
      `pnpm fachkatalog:check` 94 Regeln, Shellcheck wie in der CI ohne Befund. Bash-Teile von
      `pnpm test:ops`: `ops-lib` 155, `ops-sessions` 7, `ci-apt` 5, `ops-tcms` 46,
      `redteam-ops-tcms` 5, `redteam-ops-backup-rt3d` 3, `verify-tcms-pins` 3, `ops-fibu` 37,
      `redteam-ops-fibu` 8, `verify-fibu-pins` 4, `migrate-deploy-recovery` 2; `env-tool` 9 von 9. Host (Docker-CLI): `fibu-compose` 13 von 13, `tcms-compose` und `n8n-runner-compose`
      zusammen 15 von 15. Nicht lokal: `pnpm --filter @taxtronik/db test:migrate-deploy` (braucht
      eine Datenbank; die CI führt ihn aus). Diff-Gate gegen PR- und Branch-Basis: keine
      Fachpfad-Änderungen. gitleaks 8.29.0 mit `.gitleaks.toml` über die ganze Historie des
      Branches (1252 Commits): keine Funde.

## Nachtrag 18. Dezember 2026: CI auf `82598987`

Stand `82598987` (auf `main` `930c212e`), Läufe 2254 (Build Images), 2255 (Quality) und 2256
(Security): 15 von 18 Jobs grün, darunter Lint, Typecheck, Unit-Tests, Ops-Skripte, Migrations/RLS,
Upgrade-Pfad, UI in Chromium und Firefox, fibu-Vertrag (echter Dienst) und Secret-Scan. Das
Gegenstück fibu#21 (`5b27b9a`, Lauf 2253) war in allen sechs Jobs grün und ist auf fibu `main`.

- [ ] **Backup→Restore** (Task 7647): Der PostgreSQL-Dienst des Jobs wurde vor dem ersten Schritt
      nicht gesund; der Job lief nicht. Wie in Lauf 2193: Infrastruktur, Runner unter Last.
- [ ] **E2E Paranoid** (Task 7649): Der Redis-Dienst des Jobs wurde vor dem ersten Schritt nicht
      gesund; die Suite lief nicht. Damit fehlt der E2E-Nachweis für diesen Stand. Ausstehend: ein
      frischer Lauf nach dem Rebase auf `main` `b182ba03` (dieser Commit).
- [x] **Security / Produktionsimages und ClamAV-Engine** (Task 7657): `n8nio/n8n:3.4.5` mit zwei
      kritischen Funden mit Fix („blockierend=2“). Ausgenommen, denn derselbe Befund steht auf
      `main` `930c212e` (Lauf 1718); dieser Stand ändert keine Images.
- [x] **Rebase auf `main` `b182ba03`** (#37: Hook-Limit 60 s in `packages/db/vitest.config.ts`,
      Eintrag unter `Behoben`): ohne Konflikt; die geänderten Dateien von #37 berührt dieser Stand
      nicht. Prüfläufe im Linux-Container wie oben wiederholt (Abschnitt Prüfläufe auf `930c212e`).

## Nachtrag 18. Dezember 2026: CI auf `39e1855c`

Stand `39e1855c` (auf `main` `b182ba03`), Läufe 2264 (Build Images, grün), 2265 (Quality) und
2266 (Security): 15 von 18 Jobs grün, wie auf `82598987` darunter Lint, Typecheck, Unit-Tests,
Ops-Skripte, Upgrade-Pfad, UI in Chromium und Firefox und fibu-Vertrag (echter Dienst).

- [ ] **Migrations, RLS, Drift** (Task 7708), **Backup→Restore** (Task 7709) und **E2E Paranoid**
      (Task 7711) sind nicht gestartet: Der Postgres- bzw. Redis-Dienst des Jobs wurde vor dem
      ersten Schritt nicht gesund (Logs `actions/runs/1729/jobs/2`, `/3` und `/5`, alle auf
      demselben Runner, Start 09:30 bis 09:31 UTC). Ursache nach der Analyse der Koordination:
      Überschneidung mit dem `main`-Lauf 2262 für `b182ba03` (10:11 bis 10:45 Uhr, dieser Lauf
      10:28 bis 10:46 Uhr). Die Jobs laufen im Host-Netz mit festen Ports (Postgres 15433 bis
      15436, Redis 6379, `.forgejo/workflows/ci.yml`) und kollidieren zwischen gleichzeitigen
      Läufen. Kein Bezug zu diesem Stand. Ausstehend: ein Lauf ohne parallele CI (dieser Commit).
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md).
- [x] **Security / Produktionsimages und ClamAV-Engine** (Task 7719): wieder `n8nio/n8n:3.4.5`
      mit „blockierend=2“, wie auf `main`; ausgenommen wie oben.
- [x] **Lokal vor dem Push** auf `39e1855c`: Prüfläufe im Linux-Container mit denselben Zahlen wie
      auf `930c212e` (Lint 0 Fehler, Format, Fachkatalog 94, Shellcheck, Bash-Teile von
      `test:ops`, `env-tool` 9 von 9); Host: drei Compose-Tests 28 von 28; Diff-Gate gegen PR-,
      Branch-Basis und `82598987` ohne Fachpfad-Änderungen; gitleaks über den neuen Commit ohne
      Funde.
