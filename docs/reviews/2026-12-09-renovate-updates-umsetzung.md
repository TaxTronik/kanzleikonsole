# Renovate-Updates umsetzen am 9. Dezember 2026

Auftrag: aus dem Renovate-Dashboard umsetzen, was machbar ist. Grundlage ist die
[Bewertung vom selben Tag](2026-12-09-renovate-dashboard-bewertung.md). Ausgangsstand ist `main`
auf `e64d33fe`. Dieser Bericht deckt die npm-Charge, die kleinen Majors, den pnpm-Pin und die
Renovate-Regel ab. n8n und die Container-Images aus PR 12 folgen getrennt, siehe „Offene Punkte“.

## Übernommene Punkte

- [x] **PR 13, 15 und 20 übernehmen** (offen aus der
      [Bewertung](2026-12-09-renovate-dashboard-bewertung.md#offene-punkte)). Siehe „npm-Charge“.
- [x] **Renovate-Regel gegen Major-Vorschläge für Override-Pakete** (ebenda). Siehe „Renovate“.
- [x] **Kleine Majors** jsdom 31, dotenv 18, imapflow 2 und **pnpm 12.26.0** (in der Bewertung
      „mit eigenem Auftrag übernehmbar“). Siehe unten.
- [ ] **n8n-Befunde auf `main`** und **Node 24.24.0**: nicht Teil dieses Stands, siehe „Offene
      Punkte“.

## npm-Charge (PR 13, 15, 20)

- [x] **Vorgehen.** Die drei Lockfiles per 3-Wege-Merge auf `main` zu legen ergab 39
      Konfliktstellen, weil PR 15 (`@types/node`) und PR 20 (Vite) dieselben Peer-Suffixe ändern.
      Das wurde verworfen. Stattdessen Manifest- und Override-Änderungen der PRs per
      `git apply --3way` übernommen (konfliktfrei), mit `pnpm install --lockfile-only` aufgelöst
      und die reinen Lockfile-Updates mit `pnpm update --lockfile-only` gehoben. Die dabei von
      `pnpm update` angehobenen Untergrenzen in sechs Manifesten wurden zurückgesetzt; Renovate
      ändert bei diesen Bereichen nur das Lockfile.
- [x] **Abgleich mit den PRs.** Gegenüber `e64d33fe` kommen 134 Paketversionen hinzu und 137
      entfallen. Das ist genau die Vereinigung der drei PR-Lockfiles, bis auf `lucide-react`
      1.86.0 statt 1.85.0 und `electron-to-chromium` 1.5.497 statt 1.5.496 (inzwischen ebenfalls
      sieben Tage alt). `pnpm install --lockfile-only --frozen-lockfile` lässt das Lockfile
      unverändert; keine doppelten Schlüssel.
- [x] **Override-Kommentare** in [pnpm-workspace.yaml](../../pnpm-workspace.yaml) nachgezogen:
      postcss (Vite 8.4.0 verlangt ^8.5.33, Pin 8.5.34), Vite 8.4.x, effect 3.22.5 (Hinweis auf
      die Mindestreife entfällt), Tiptap 3.35.1 (verlangt weiter `prosemirror-model` ^1.25.12 und
      `prosemirror-view` ^1.42.6) und `source-map-js` 1.3.0.
- [x] **Release-Age-Ausnahme `source-map-js@1.2.2` entfällt** in `pnpm-workspace.yaml` und in
      der Soll-Liste von [check-pnpm-supply-chain.sh](../../scripts/check-pnpm-supply-chain.sh):
      1.2.2 ist nicht mehr im Graphen, 1.3.0 (29. November) ist älter als sieben Tage.
- [x] **Roter Unit-Test aus PR 15.** `tcms/__tests__/formular.test.tsx` (Doppelklick-Sperre)
      bestand lokal mit dem neuen Stand fünfmal hintereinander, je 10 von 10. Der CI-Fehler passt
      zur bekannten Runner-Last.

## Kleine Majors

- [x] **jsdom 30.1.3 → 31.0.1** (nur `apps/web`, Testumgebung). Bruchpunkte laut Release-Notes:
      neue CSS-Engine mit abweichenden berechneten Styles, Parsen pausiert an blockierenden
      Skripten, Canvas über das optionale `@napi-rs/canvas`. Keines davon nutzt die Testbasis
      erkennbar; `canvas: false` in `allowBuilds` bleibt. Node `^24.15.0` ist erfüllt. Die
      Web-Tests laufen im Linux-Lauf.
- [x] **dotenv 17.4.2 → 18.0.10** (Root, `apps/web`, `packages/db`). Entfallen sind Tipps,
      Vault-Unterstützung und Preloading; die Meldung geht auf stderr. Das Repository nutzt nur
      `config({ path, override: false })` in `next.config.mjs` und `prisma.config.ts`, kein
      Preloading und keine Vault-Dateien. `c12` (Prisma-Config) behält dotenv 17.4.2. Beide ohne
      Herkunftsnachweis, also keine Abstufung.
- [x] **imapflow 1.7.8 → 2.12.2** (`packages/mail`). Bruchpunkte laut Changelog: Node 20 und
      kein veröffentlichtes `lib/`; das Repository importiert nur `ImapFlow` aus der Paketwurzel.
      Die neuen Typen weisen aus, dass `download()` ohne `content` zurückkehrt, wenn die Nachricht
      fehlt oder kein Postfach gewählt ist. [imap.ts](../../packages/mail/src/imap.ts) wirft dann
      ausdrücklich „Nachricht nicht vollständig lesbar.“; der Abruf endet als wiederholbarer
      Fehler und hält den UID-Cursor. So verlangt es MAIL-INBOX-001 („Scanner- und
      Transportausfälle bleiben wiederholbare Fehler“), und so verhielt es sich unter 1.x über
      einen `TypeError` bereits. Der neue Test in
      [imap.test.ts](../../packages/mail/src/__tests__/imap.test.ts) belegt Cursor, Fehlerstatus
      und den erfolgreichen Folgeabruf; er bestünde auch ohne die neue Prüfung, weil der frühere
      `TypeError` denselben Weg nimmt. Die Regel bleibt unverändert; FK-EXC-20261209-001 ordnet
      die Datei MAIL-INBOX-001 zu. [Ausnahmen](../fachkatalog/AENDERUNGEN.md)

## pnpm 12.26.0

- [x] **Version.** 12.26.0 erschien am 2. Dezember (sieben Tage), mit Herkunftsnachweis. 12.27
      und 12.28 liegen noch in der Mindestreife. Die Release-Notes 12.21 bis 12.26 nennen
      Sicherheitskorrekturen (u. a. erneute Prüfung von Auflösungen bei Registry-Wechsel in
      12.22, ungültige Paketnamen in 12.25, Steuerzeichen in `pnpm view` in 12.26). 12.23 entfernt
      Plattformvarianten; das Lockfile enthält keine, der Paketteil blieb beim Neuschreiben
      unverändert.
- [x] **Pins synchron:** `packageManager` in `package.json` (beide Dockerfiles beziehen ihn per
      Corepack), `HOST_PNPM_VERSION` in `scripts/ops-lib.sh`, Guard
      `check-pnpm-supply-chain.sh`, Versionsattrappe in `windows-setup-reset.test.ps1`. Das
      Lockfile führt pnpm 12.26.0 mit 16 `@pnpm/exe.*`-Binaries, neu ist `linux-loong64`.
- [x] **Fachkatalog.** ACCESS-TENANT-RLS-001 nennt den Paketmanager-Pin im Text; auf 12.26.0
      gesetzt und `fachkatalog-voll.json` neu erzeugt. Die Regel ist `unreviewed`, ihr
      Prüfstatus bleibt unverändert.

## Renovate

- [x] **Regel.** `cross-spawn`, `js-yaml` und `uuid` stehen jetzt in der Regel ohne
      Major-Vorschläge, `@xmldom/xmldom` erhält eine eigene Regel ohne Minor- und Major-Sprünge
      (bei 0.x wertet Renovate 0.8 → 0.9 als Minor). Verwender laut Lockfile: ESLint und
      `foreground-child` (`cross-spawn` ^7.0.6), `@eslint/eslintrc` und xmlbuilder2 (`js-yaml`
      ^4), mammoth (`@xmldom/xmldom` ^0.8.6). `uuid` hat derzeit keinen Bezug; der Override
      bleibt als Schutz.
- [x] **Validierung** mit `renovate-config-validator --strict` aus dem gepinnten Renovate-Image
      (44.115.13): „Config validated successfully“.

## Abhängigkeitsregeln

- [x] **Installations-Hooks.** Keine der 147 neuen Paketversionen hat `preinstall`, `install`
      oder `postinstall` (Registry-Abfrage je Version). sharp 0.35.6 hat wie 0.35.5 kein
      Installationsskript. `allowBuilds` bleibt unverändert.
- [x] **Herkunft.** Kein Wegfall eines Herkunftsnachweises gegenüber der Vorversion desselben
      Pakets. Neu im Graphen sind `napi-windows-process-start-time` (Windows-Option von Vite 8.4,
      mit Nachweis), `pvutils`, `semver` 7.8.6 und `@smithy/core` (mit Nachweis) sowie für jsdom
      31 `parse5-parser-stream`, `bcp-47`, `bcp-47-match` und drei `is-*`-Hilfspakete und dotenv
      18 (ohne Nachweis, wie ihre Vorversionen). pnpm meldet „Lockfile passes supply-chain
      policies“.
- [x] **Mindestreife.** Jüngste neue Version ist `electron-to-chromium` 1.5.497 mit 7,2 Tagen.
      Keine Release-Age-Ausnahme.

## Prüfungen

- [x] **Windows-Host:** `turbo run typecheck` 19 von 19 und `pnpm typecheck:scripts` grün (Mail
      erst nach der imapflow-Anpassung). IMAP- und Mail-Kompatibilitätstests 24 von 24.
      `pnpm guard:supply-chain`, `pnpm fachkatalog:check` (89 Regeln), `pnpm fachkatalog:diff`
      (2 Fachpfade zugeordnet) und `pnpm docs:check` bestanden.
- [x] **Frischer Linux-Lauf** in `node:24.22.3-bookworm` aus einem LF-Export dieses Stands
      (Baum `70321dc9`; danach änderte sich nur dieser Absatz), ohne `node_modules` und mit
      leerem, eigenem pnpm-Store, pnpm 12.26.0 per Corepack aus `packageManager`:
      `pnpm install --frozen-lockfile --prod=false` ohne `--ignore-scripts` bestand („Lockfile
      passes supply-chain policies“, 921 Pakete heruntergeladen, 0 wiederverwendet, gebaut nur die
      freigegebenen Hooks, kein `ERR_PNPM_IGNORED_BUILDS`). Danach mit dem globalen `env`-Block
      aus `ci.yml`: Prisma-Generierung (lädt `prisma.config.ts` mit dotenv), `pnpm guard:supply-chain`,
      `pnpm lint` mit `guard:paranoid-e2e` (257 Tests in 33 Specs erkannt, kein E2E-Lauf),
      `pnpm typecheck` (19 von 19), die Unit-Tests wie im CI-Job (`turbo run test` ohne
      `@taxtronik/db`, 16 von 16 Paketen; Web 749 Dateien und 6933 Tests bestanden, 8 Dateien und
      50 Tests übersprungen wie bisher; Mail 182, Worker 602), beide Audit-Schwellen und der
      Vollbericht ohne Befund, `pnpm fachkatalog:check`, `pnpm format:check`, `pnpm docs:check`,
      die Suiten aus `pnpm test:ops` (ops-lib, ops-sessions, ci-apt, ops-tcms, Red-Team TCMS und
      Backup, TCMS-Pins, env-tool, Migrations-Wrapper, `test:migrate-deploy`) und
      `next build` für `apps/web` („Compiled successfully“, lädt `next.config.mjs` mit dotenv 18).
- [x] **Auf dem Host:** `windows-setup-reset.test.ps1` mit Windows PowerShell bestanden (die CI
      nutzt `pwsh` unter Linux); die Compose-Tests aus `test:ops` betrifft dieser Stand nicht.

## Offene Punkte

- [ ] **Forgejo-Lauf** für diesen Stand, insbesondere UI-, E2E- und Image-Jobs.
- [ ] **n8n auf `main`:** zwei behebbare CRITICAL in 3.4.5 seit dem 9. Dezember; Pakete bestimmen
      und die stabilen 3.5.x prüfen. Ergebnis und offene Entscheidung im [Nachtrag](#nachtrag-vom-9-dezember-scanner-und-renovate-image-aus-pr-12).
- [ ] **Node 24.24.0** (Sicherheitsrelease vom 7. Dezember): Entscheidung über Ausnahme oder
      Übernahme ab dem 14. Dezember. Nachtrag: als Sicherheitsausnahme für CI und Host
      übernommen, Docker-Basis offen; veröffentlicht wurde 24.24.0 erst am 9. Dezember.
      [Bericht](2026-12-09-node-24-24-0-sicherheitsausnahme.md)
- [ ] **PR 12** (Container-Digests) und **PR 11** wie in der Bewertung. Scanner und Renovate-Image
      aus PR 12 übernommen, der Rest bleibt offen; siehe [Nachtrag](#nachtrag-vom-9-dezember-scanner-und-renovate-image-aus-pr-12).
- [ ] **Veraltete Release-Age-Ausnahmen.** `nodemailer@9.0.1`, `undici@8.9.0`, `nanoid@3.3.18`,
      `deepmerge-ts@8.0.0` und `brace-expansion@1.1.18 || 5.0.9` betreffen keine Version im
      Graphen mehr. Nicht Teil dieses Auftrags.

Fachliche Logik wurde nicht geändert; die imapflow-Anpassung hält das Verhalten nach
MAIL-INBOX-001 fest.

## Nachtrag vom 9. Dezember: Scanner und Renovate-Image aus PR 12

Nach Commit `d9954437` geprüft; der Scanner- und Renovate-Teil folgt in einem eigenen Commit.

### n8n-Befunde

- [x] **Ursache.** Beide sperrenden CRITICAL sind CVE-2026-126837 (GHSA-qmhq-mh7j-xr7c,
      veröffentlicht am 8. Dezember um 23:20 UTC): Der MongoDB-Treiber prüft SRV-Einträge
      unzureichend, Datenbankverkehr kann außerhalb der erwarteten Domain landen. Betroffen sind
      die Kopien `mongodb` 6.11.0 und 6.21.0 im n8n-Image. Behoben ist das erst in 7.8.0; die
      6er-Linie (zuletzt 6.22.0) bleibt laut Advisory betroffen. `main` wurde deshalb ohne
      Änderung im Repository rot.
      [Advisory](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c)
- [x] **n8n 3.5.5 behebt das nicht.** Der gepinnte Trivy 0.76.2 fand in `n8nio/n8n:3.4.5`
      (`099941b7…`) und in 3.5.5 (`20463bad…`, Tag `stable` vom 9. Dezember) je zwei
      CRITICAL mit Fix, beide Male dieselben `mongodb`-Kopien; HIGH 67 bzw. 54. Auch die
      Vorabversion 3.6.0 aus PR 19 enthält sie. Ein n8n-Update hebt die Sperre derzeit nicht auf.
- [x] **Nutzung im Repository.** Compose-Dateien, n8n-Pakete und JSON-Dateien enthalten weder
      MongoDB-Nodes noch MongoDB-Verbindungen (Suche nach `mongo`). `NODES_EXCLUDE` sperrt
      bisher nur `executeCommand`, `readWriteFile` und `localFileTrigger`; in der
      Oberfläche angelegte Workflows könnten MongoDB-Nodes verwenden.
- [ ] **Entscheidung offen.** Möglich sind: warten, bis ein n8n-Release `mongodb` ab 7.8.0
      mitbringt, und bis dahin einen roten Image-Job auf `main` hinnehmen; eine Einzelbewertung
      wie bei gosu, die nur diesen Befund in diesem Digest freigibt; ergänzend die MongoDB-Nodes
      über `NODES_EXCLUDE` sperren. Die Sperre der Nodes senkt die Erreichbarkeit, ändert den
      Scan aber nicht. Eine Einzelbewertung ist eine Freigabeentscheidung und hier nicht
      umgesetzt.
      Nachtrag vom 16. Dezember: Rey hat entschieden zu warten (keine Vorabversion, keine
      Einzelbewertung, `NODES_EXCLUDE` unverändert), siehe
      [semver- und n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md#nachtrag-ci-merge-nach-main-und-n8n-entscheidung-16-dezember-2026).

### Trivy 0.77.0 und Renovate 44.264.1

- [x] **Alter und Herkunft.** Trivy 0.77.0 erschien am 1. Dezember und ist damit älter als
      sieben Tage. `cosign verify` (Sigstore-Image v3.1.4) bestätigte für `6c905f47…` die
      Identität
      `https://github.com/aquasecurity/trivy/.github/workflows/reusable-release.yaml@refs/tags/v0.77.0`
      mit dem Aussteller `https://token.actions.githubusercontent.com` und Eintrag im
      Transparenzlog; `trivy --version` im Image: 0.77.0. Renovate 44.264.1 stammt vom 26. November. Die beiden Signaturen von `35777dd4…` stammen aus
      `https://github.com/renovatebot/renovate/.github/workflows/build.yml@refs/heads/main`;
      Renovate veröffentlicht Images aus `main`, nicht aus Tag-Workflows.
- [x] **Image-Job nachgespielt** in `node:24.22.3-bookworm` mit Docker-Socket, Docker-CLI und
      Compose-Plugin aus `docker:29-cli`, aus einem LF-Export dieses Stands (Baum `4c6bbbe1`;
      danach änderten sich nur Changelog, Ausnahme und Bericht). Inventar- und gosu-Tests 39 von
      39, `setup-trivy.sh` stellte 0.77.0 bereit, `scan-service-images.mjs` wie im
      Security-Workflow: Exit 1, allein n8n sperrend wie auf `main`. PostgreSQL behält
      CVE-2025-68121 als `not_affected` mit dem gosu-Hash `b1892636…`; ClamAV-Engine und
      mitgebaute `libxml2` bestanden.

  | Image                     | HIGH mit 0.76.2 (CI, 9. Dezember) | HIGH mit 0.77.0 (lokal) | sperrend |
  | ------------------------- | --------------------------------: | ----------------------: | -------: |
  | ClamAV 1.5.5              |                                 7 |                       7 |        0 |
  | n8n 3.4.5                 |                                67 |                      67 |        2 |
  | n8n-Runner 3.4.5          |                                 9 |                      10 |        0 |
  | PostgreSQL 18 (Alpine)    |                                39 |                      39 |        0 |
  | Redis, SeaweedFS, Traefik |                              je 7 |                    je 7 |        0 |
  | AWS-CLI                   |                                21 |                      21 |        0 |

  Der zusätzliche HIGH-Befund im Runner stammt aus dem neueren Datenbankstand: Auf derselben
  Datenbank melden 0.76.2 und 0.77.0 für den Runner dieselben zehn Befunde.

- [x] **Renovate-Konfiguration.** `renovate-config-validator --strict` im neuen Image bestanden.
- [x] **Gates.** `service-image-security` und `check-release-gates` 17 von 17 unter Windows,
      `pnpm guard:ci-images`, `pnpm guard:docker-bases`, `pnpm fachkatalog:check` und
      `pnpm fachkatalog:diff` (1 Fachpfad, FK-EXC-20261209-002). Unter Linux aus einem LF-Export
      dieses Stands (Baum `4855b6fe`; danach änderte sich nur dieser Absatz): frische Installation
      mit leerem Store, `pnpm guard:supply-chain`, `pnpm lint`, `pnpm format:check`,
      `pnpm docs:check`, `pnpm fachkatalog:check` sowie die Tests zu Image-Inventar, gosu-Bewertung
      und Release-Gates bestanden.
      [Ausnahmen](../fachkatalog/AENDERUNGEN.md)

### Rest von PR 12, nicht übernommen

- [ ] **PostgreSQL 18 Alpine** (`339a86bf…`, 21. November). Der produktive Pin trägt die
      gosu-Einzelbewertung; `postgres-gosu-assessment.mjs` verlangt für einen neuen Pin eine
      neue Binärprüfung und eine eigene Freigabeentscheidung, ASSURANCE-RELEASE-EVIDENCE-001
      nennt den Digest.
- [ ] **SeaweedFS 4.57, AWS-CLI, Traefik 3.8.1 und Alpine 3.25** erschienen am 7., 8., 7. und 4. Dezember. Mit derselben Mindestreife von sieben Tagen wie beim Scanner frühestens ab dem
      14., 15., 14. und 11. Dezember. Traefik und Alpine wechseln zudem die Minor- bzw.
      Release-Linie.
- [ ] **Node-Basis 24.23.0** ist durch das Sicherheitsrelease 24.24.0 überholt; Entscheidung ab
      dem 14. Dezember, gemeinsam mit `.nvmrc` und `HOST_NODE_VERSION`.
- [ ] **PostgreSQL 18 (Debian, nur CI-Dienste)** und **Dockerfile-Frontend 1.29**: Das Frontend
      überschneidet sich mit PR 11 und braucht einen Build beider Images. Beides zusammen mit dem
      Rest von PR 12, sobald Renovate den PR neu aufgebaut hat.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).

**Nachtrag vom 27. Dezember 2026:** Traefik ist auf 3.8.3 aktualisiert, siehe
[Prüfung](2026-12-27-traefik-3-8-3.md). SeaweedFS, AWS-CLI und Alpine sind dort nicht geprüft.
