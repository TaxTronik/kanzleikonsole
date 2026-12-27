# Standprüfung am 1. Dezember 2026

Geprüft wurde `main` auf `183d0e00fc93bcd26d830c26e0a01a24448746bb`. Der Stand ist identisch mit
`forgejo/main` und seit dem 21. November unverändert. Der Auftrag war eine begrenzte Prüfung ohne
Codeänderung: Abgleich mit den früheren Berichten, Forgejo-CI, offene Renovate-PRs, Dependency-Audit
und die unter Windows aussagekräftigen statischen Prüfungen. Docker lief auf dem Prüfrechner nicht.
Ein lokaler Linux-Container-, Unit-, Datenbank- oder Browserlauf fand deshalb heute nicht statt.
[Nachprüfung vom 21. November](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md) · [Ausgangsbericht TCMS und Imagepflege](2026-11-21-tcms-integration-und-imagepflege.md) · [CI-Bedienprüfung](2026-11-21-ci-bedienpruefung.md) · [Berliner Kalendertag](2026-11-21-berliner-kalendertag.md) · [Dependency-Prüfung](2026-11-17-dependency-audit.md)

## Neue Befunde

- [ ] **Kritischer Audit-Befund in `cross-spawn` 7.0.6.** `pnpm audit --prod --audit-level high`
      meldet lokal einen kritischen Treffer für GHSA-ghv9-86vm-4v8m (CVE-2026-137199), behoben ab 7.1.0.
      Das Advisory wurde am 1. Dezember um 02:58:48 UTC veröffentlicht. Die Forgejo-Audit-Jobs von
      03:17 UTC (`main`, geplant) und 03:48 UTC (PR 15) waren noch grün. Der blockierende Audit-Schritt
      im [Security-Workflow](../../.forgejo/workflows/security.yml) verwendet denselben Aufruf mit
      `pipefail`. Ob er beim nächsten Lauf sperrt, ist erst mit diesem Lauf belegt.
      Einziger Pfad im Produktionsgraphen ist
      `@prisma/client` 7.9.1 → `prisma` → `@prisma/dev` 0.24.17 → `foreground-child` 3.3.1. Im vollen
      Graphen kommt ESLint hinzu. Laut Advisory betrifft die Lücke das Starten von Batch-Dateien unter
      Windows mit nicht vertrauenswürdigen Argumenten. Die Produktionsimages laufen unter Linux,
      Entwicklerrechner unter Windows führen den Code aus. Die Ausnutzbarkeit über die beiden Pfade
      wurde nicht untersucht. Ausstehend: Override auf eine korrigierte Version mit dokumentierter
      Ausnahme vom Mindestalter, Prüfung der Installations-Hooks und frischer Linux-Installationslauf
      nach den Regeln für Abhängigkeiten. Die Prisma-Familie bleibt dabei auf 7.9.1.
      [Advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
- [ ] **Engine-Prüfung hängt an der anonymen GitHub-API.** Im Job 5019 (PR 15, Lauf 1369) antwortete
      `api.github.com/repos/Cisco-Talos/clamav/releases` mit HTTP 403. Die Engine-Prüfung brach ab, der
      Scan endete mit Exit 2. Alle sieben Paketscans desselben Laufs hatten null sperrende Treffer.
      Derselbe Job bestand um 03:17 UTC auf `main`. Naheliegende Ursache ist das Anfragelimit für
      anonyme Zugriffe von der Runner-Adresse, nachdem Renovate mehrere PR-Läufe ausgelöst hatte. Der
      Antworttext des 403 steht nicht im Protokoll, die Ursache ist damit nicht belegt. Betroffen ist
      auch der tägliche Lauf auf `main`. Ausstehend: Antwort mit Kopfzeilen erfassen und über
      authentifizierten Abruf oder einen Zwischenspeicher für den Herstellerbeleg entscheiden.
      [Image-Scanner](../../scripts/ci/scan-service-images.mjs) · [Forgejo-Lauf 1369](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1369)
- [ ] **Sechs Renovate-PRs offen, keiner ist in diesem Zustand übernehmbar.** Stand der letzten
      Läufe je PR:

  | PR  | Inhalt                                                                                               | Rote Jobs                                        | Festgestellte Ursache                                                                                           |
  | --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
  | 10  | ClamAV 1.5.5, neuer Digest `cc5dfc09…`                                                               | Format, Guards, Fachkatalog                      | übrige 14 Jobs grün (Lauf 1345/1346); Ursache des Guard-Fehlers nicht gelesen                                   |
  | 11  | Pins in App-Compose und beiden Dockerfiles                                                           | Produktionsimages, Ops-Skripte, E2E, Migrationen | nicht untersucht                                                                                                |
  | 12  | n8n 2.50.5, SeaweedFS 4.56, Traefik 3.8.0, AWS-CLI, PostgreSQL-Digest `339a86bf…`, Trivy, Node-Basis | Produktionsimages; Format, Guards, Fachkatalog   | neuer PostgreSQL-Digest sperrt wie vorgesehen; Diff-Gate verlangt Regelzuordnung für `ci.yml`, `setup-trivy.sh` |
  | 13  | npm-Testwerkzeuge (nur Lockfile)                                                                     | Produktionsimages, E2E, Migrationen              | nicht untersucht                                                                                                |
  | 14  | Forgejo-Actions                                                                                      | Produktionsimages, E2E; Format, Guards           | nicht untersucht                                                                                                |
  | 15  | npm-Werkzeuge (nur Lockfile)                                                                         | Produktionsimages, E2E                           | GitHub-API 403 (siehe oben); Redis-Dienstcontainer beim Start nicht gesund                                      |

  Der E2E-Job von PR 15 endete, bevor ein Test lief: Der Runner meldete den Redis-Dienst als nicht
  gesund. Am Vortag bestand derselbe PR diesen Job. Das passt zur offenen
  [Runner-Kapazität](2026-11-21-ci-bedienpruefung.md#nachtrag-zum-ersten-forgejo-lauf), ist für die
  PRs 11, 13 und 14 aber nicht geprüft. Ausstehend: Übernahme je Gruppe mit den Prüfungen aus dem
  Ausgangsbericht, bei PR 12 mit Altbestandsproben und Fachkatalog-Zuordnung.
  Nachtrag vom 2. Dezember: Die Ursachen aller acht dann offenen PRs sind aus den Job-Logs
  gelesen. [Folgebericht](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#renovate-prs)

- [ ] **Hersteller-Rebuild von PostgreSQL liegt vor.** PR 12 enthält für `postgres:18-alpine3.23`
      den Digest `sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5`. Trivy
      meldete dafür weiterhin einen kritischen Befund mit Fix und wertete ihn sperrend (Job 5002,
      Exit 1). Die Einzelbewertung für gosu gilt nur für den bisherigen Digest. Welche CVE und welche
      Datei der Treffer betrifft, wurde nicht aus dem Rohbericht gelesen. Ausstehend: Rohbericht und
      Binär-Hash prüfen, danach neue Einzelprüfung oder Sperre.
      [Zugesagte Nachprüfung](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md#nachtrag-zum-offiziellen-postgresql-image-am-21-november) · [Forgejo-Lauf 1366](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1366)
- [ ] **HIGH-Befunde der gepinnten Images sind gestiegen.** Im Lauf 1369 standen für die
      unveränderten Digests von `main` 67 HIGH-Paketbefunde gegenüber 47 am 21. November: ClamAV 7
      (zuvor 1), n8n 26 (20), PostgreSQL 32 (26), Redis 2 (0), übrige 0. Sperrende Treffer gab es
      keine. Pakete und Fixversionen wurden heute nicht ausgewertet. Für ClamAV liegt mit PR 10 ein
      neuer Digest vor. Ob er `libxml2` r3 enthält, ist nicht geprüft.
      [Zugesagte Nachverfolgung](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md#imagepflege-und-renovate)
      Nachtrag vom 2. Dezember: PR 10 ist übernommen. Der neue Digest enthält statt des
      Alpine-Pakets eine mitgebaute `libxml2` 2.15.4, für die die bisherigen libxml2-Befunde
      laut NVD nicht gelten; Trivy erfasst sie nicht mehr.
      [Bericht zu PR 10, 13, 14 und 15](2026-12-02-renovate-prs-10-13-14-15.md)

## Bestätigter Stand

- [x] **Statische Prüfungen auf `183d0e00`.** Unter Windows mit Node 24.15.0 und pnpm 12.20.0
      bestanden `pnpm fachkatalog:check` (89 Regeln), `pnpm fachkatalog:diff`, `pnpm docs:check`,
      `pnpm format:check`, `pnpm guard:paranoid-e2e`, `pnpm guard:complexity` und `pnpm typecheck`.
      Die lokale Node-Version weicht von `.nvmrc` (24.22.3) ab. ESLint und `pnpm test:ops` wurden
      lokal nicht ausgeführt, weil sie auf diesem Windows-Checkout nicht aussagekräftig sind.
- [x] **Tägliche Sicherheitsprüfung auf `main`.** Am 1. Dezember um 03:17 UTC bestanden auf
      `183d0e00` Produktionsimage-Scan mit Engine-Prüfung, Dependency-Audit und Secret-Scan. Der
      Audit-Stand ist durch den ersten Befund oben überholt.
- [x] **Anwendungs-CI auf dem Quellstand von `main`.** Ein eigener `ci.yml`-Lauf für `183d0e00`
      wurde heute nicht ausgelöst. PR 10 (`45e436bb`) unterscheidet sich von `main` nur in drei
      ClamAV-Digestzeilen. Sein Lauf 1345 vom 30. November bestand Lint, Typecheck, Unit-Tests,
      Migrationen/RLS/Drift, E2E Paranoid, UI in Chromium und Firefox, Upgrade-Pfad, Backup-Restore,
      XRechnung, Deploy-Readiness und Ops-Skripte. Der Nachweis gilt für den Anwendungscode, die
      Dienste liefen dabei mit dem neuen ClamAV-Digest.

## Übernommene offene Punkte

Diese Punkte wurden heute nicht erneut geprüft und bleiben mit Grund und ausstehender Prüfung an
ihrer Quelle offen.

- [ ] Auswahlzeitraum beim Quantenlos und Bestandsprüfung gespeicherter Schutzfristen: Entscheidung
      der Kanzlei und Abgleich des produktiven Bestands. [Berliner Kalendertag](2026-11-21-berliner-kalendertag.md#bestehende-utc-konventionen-und-offene-punkte)
- [ ] Runner-Kapazität im Betrieb. Die heutigen Dienststartfehler sind ein weiterer Hinweis, kein
      Nachweis. [CI-Bedienprüfung](2026-11-21-ci-bedienpruefung.md#nachtrag-zum-ersten-forgejo-lauf)
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md).
- [ ] TCMS-Upgrade mit Zielstand und sechs Aufrufern, Umsetzung der Extraktionen, Grenze der
      TCMS-Fehlerlisten, Update im laufenden Betrieb und weitere Renovate-Schritte.
      [Ausgangsbericht](2026-11-21-tcms-integration-und-imagepflege.md)
- [ ] Abgleich der laufenden Produktionsdigests, Dependency Dashboard, externer API-Pilot und
      Dokumentationskonflikt zur n8n-Aktivierung.
      [Nachprüfung vom 21. November](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md#codeabbau-und-vertragswechsel)
- [ ] Offene Entscheidungen der CVP-Nachprüfung. [CVP-Nachprüfung](2026-11-20-cvp-nachpruefung.md#offene-entscheidungen)

Die Bereiche Abhängigkeiten, Imagepflege und CI-Betrieb bleiben offen. Fachliche Logik wurde nicht
geändert, ein Fachkatalogeintrag war nicht betroffen.

## Nachtrag zur cross-spawn-Behebung am 1. Dezember

Der Nachtrag betrifft den ersten Befund oben. Geprüft wurde der Arbeitsstand auf Basis von
`183d0e00` mit Override, Lockfile, Guard-Soll-Liste, Fachkatalog-Ausnahme und Changelog.

- [x] **Override auf 7.1.2 mit versionsgebundener Ausnahme.** `cross-spawn` ist in
      [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) exakt auf 7.1.2 gepinnt und von der
      siebentägigen Mindestreife ausgenommen. Die Soll-Liste im
      [Supply-Chain-Guard](../../scripts/check-pnpm-supply-chain.sh) enthält denselben Eintrag, die
      Ausnahme FK-EXC-20261201-001 ordnet die Guard-Änderung zu. 7.1.0 erschien am 28. November,
      7.1.1 und 7.1.2 folgten bis zum 29. November mit zwei Windows-Korrekturen. 8.0.0 ist ein
      ESM-Umbau mit geänderter API und wurde nicht gewählt. Im Lockfile ändert sich nur dieser eine
      Eintrag. Die Prisma-Familie bleibt auf 7.9.1.
      [Upstream-Changelog](https://github.com/moxystudio/node-cross-spawn/blob/master/CHANGELOG.md)
- [x] **Installations-Hooks und Herkunft.** Das Registry-Manifest von 7.1.2 hat keine
      `preinstall`-, `install`- oder `postinstall`-Skripte. Das seit 7.1.1 eingetragene `prepare`
      läuft bei einer Installation aus der Registry nicht. `allowBuilds` bleibt unverändert, die
      Installation meldete kein `ERR_PNPM_IGNORED_BUILDS`. 7.0.6 und 7.1.2 stammen vom selben
      npm-Konto und haben beide keinen Provenance-Nachweis, `trustPolicy: no-downgrade` ließ den
      Wechsel zu. Das installierte Paket besteht aus sechs JavaScript-Dateien ohne Netzwerkzugriff.
      Gelesen wurden die Importe und Systemaufrufe, kein vollständiger Zeilenvergleich mit 7.0.6.
- [x] **Frischer Linux-Installationslauf.** In `node:24.22.3-bookworm` (Debian 12, pnpm 12.20.0)
      lief `pnpm install --frozen-lockfile --prod=false` ohne `--ignore-scripts` aus einem
      LF-Export des Arbeitsstands mit leerem `node_modules` und leerem, separatem Store durch.
      Installiert war genau eine Kopie, Version 7.1.2. Im selben Container bestanden
      `pnpm guard:supply-chain`, die Prisma-Generierung, `pnpm audit --prod --audit-level high`,
      `pnpm fachkatalog:check`, `pnpm lint` und alle Suiten aus `pnpm test:ops` außer dem
      Compose-Test. Dieser bestand mit acht Fällen auf dem Host mit Docker-CLI.
- [x] **Betroffene Plattform Windows.** Unter Windows bestanden mit 7.1.2 `pnpm install`,
      `pnpm db:generate` über den Prisma-Pfad, der ESLint-Start, `pnpm guard:supply-chain`,
      `pnpm format:check`, `pnpm fachkatalog:check` und `pnpm fachkatalog:diff`. Beide
      Audit-Aufrufe meldeten keinen Befund mehr. Ein Angriffsversuch mit präparierten Argumenten
      wurde nicht nachgestellt.
- [ ] **Forgejo-Lauf nach dem Push.** Der Stand ist nicht committet. Ausstehend sind der
      Quality-Job mit demselben Installationsfall, der Dependency-Audit und die übrigen CI-Jobs.
      Unit-, Datenbank- und Browsertests liefen für diese Änderung lokal nicht. Im Container
      scheiterte `pnpm fachkatalog:diff` an acht historischen Ausnahmen mit inzwischen entfernten
      Testpfaden. Der Export hatte keine Git-Historie und noch nicht die neue Ausnahme. Mit Historie
      bestand das Gate lokal. Ob die fehlende Historie die alleinige Ursache ist, klärt der CI-Lauf.

## Nachtrag zum Forgejo-Lauf für `1c49257e` am 1. Dezember

Der Push von `1c49257e` löste die Läufe 1370 bis 1372 aus. 15 von 17 Jobs bestanden, darunter
der Quality-Job mit Fachkatalog-Diff-Gate, Lint, Typecheck, Dependency-Audit, Migrationen, E2E
Paranoid, UI in Chromium und Firefox, Upgrade-Pfad, Backup-Restore und beide Image-Builds. Damit
ist der offene Punkt aus dem vorigen Nachtrag bis auf die beiden folgenden Jobs erledigt. Das
Diff-Gate bestand auf dem Runner mit Git-Historie.

- [x] **Unit-Test im Begründungsdialog: Ursache im Dialogbaustein.** In Task 5036 scheiterte
      einer von 6.858 Fällen: Nach dem Schließen des Dialogs fand der Test die Erfolgsmeldung nicht,
      weil ihr Container noch `inert` und `aria-hidden="true"` trug. Der gemeinsame Baustein gab den
      Hintergrund in einem passiven Effekt frei, also erst nach dem Commit, in dem der Dialog aus dem
      DOM fällt und die Meldung erscheint. Der Fehler hängt nicht mit `cross-spawn` zusammen. Die
      Registrierung und Freigabe laufen jetzt in einem Layout-Effekt im selben Commit. Betroffen
      waren alle Dialoge über `useDialogA11y`, das nur in diesem Baustein verwendet wird. Die neue
      Regression liest den Zustand im Commit der Erfolgsmeldung. Sie scheiterte am alten Code und
      besteht mit der Korrektur. In `node:24.22.3-bookworm` bestanden mit der CI-Umgebung alle 6.809
      Web-Unit-Tests in 737 Dateien (50 Fälle im Unit-Profil deaktiviert), `pnpm lint` und der
      Typecheck des Webpakets. Ob Screenreader die Meldung zuvor tatsächlich verschluckten, wurde
      nicht mit Hilfstechnik geprüft. Eine Bedienprobe im Browser fand nicht statt.
      [Dialogbaustein](../../apps/web/src/components/ui/modal.tsx) · [Regression](../../apps/web/src/components/ui/__tests__/modal-a11y.test.tsx) · [Auslösender Test](../../apps/web/src/components/tcms/bereich-b/__tests__/aktion.test.tsx) · [Forgejo-Lauf 1371](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1371)
- [ ] **n8n sperrt das Release-Gate mit derselben CVE.** In Task 5038 meldete Trivy für
      `n8nio/n8n:2.48.7` einen kritischen Befund mit Fix und wertete ihn sperrend (Exit 1). Ein
      lokaler Scan mit Trivy 0.71.0 auf Linux/amd64 nannte CVE-2026-137199 in `cross-spawn` 7.0.6
      im Node.js-Inventar des Images. Der in PR 12 vorgeschlagene Digest von 2.50.5 enthält
      denselben Befund. Ein Update auf diese Version hebt die Sperre also nicht auf. Laut Advisory
      betrifft die Lücke nur Windows, das Image läuft unter Linux. Eine Einzelbewertung wie bei gosu
      wäre eine Änderung der Freigaberegel ASSURANCE-RELEASE-EVIDENCE-001 und ist nicht umgesetzt.
      Ausstehend: Entscheidung zwischen Einzelbewertung und Warten auf ein n8n-Release mit
      korrigierter Abhängigkeit. Bis dahin bleibt der tägliche Image-Job auf `main` rot.
      Im selben Lauf standen 75 HIGH-Paketbefunde, darunter je 2 neue in SeaweedFS und Traefik.
      [Forgejo-Lauf 1372](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1372)
      Nachtrag vom 7. Dezember: Entschieden durch Warten. n8n 3.4.5 enthält `cross-spawn` 7.1.2;
      der lokale Scan mit der Freigabelogik meldet für n8n keinen sperrenden Befund mehr. Die
      Bestätigung im Forgejo-Image-Job steht aus. [Bericht zu n8n 3.4.5](2026-12-07-n8n-3-4-5.md)
- [ ] **Forgejo-Lauf für die Dialogkorrektur.** Die Korrektur ist lokal geprüft und noch nicht
      gepusht. Ausstehend sind Unit-Tests, E2E Paranoid und UI-Job auf dem Runner.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
