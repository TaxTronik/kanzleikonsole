# n8n 3.4.2, Trivy 0.76.2 und offene Renovate-PRs am 2. Dezember 2026

Auftrag: n8n auf das neue Release heben, den Image-Scanner Trivy aktualisieren und feststellen,
wie viele der offenen Renovate-PRs übernommen werden können. Begrenzter Auftrag: Die PRs wurden
bewertet, nicht gemergt. Ausgangsstand ist `main` auf
`7049f34b08916e72c6b21807c686fdd3eb946154` (gleich `forgejo/main`).
[Upgrade-Bericht](2026-12-02-n8n-3-upgrade.md) · [Optimierung der n8n-Anbindung](2026-12-02-n8n-integration-optimierung.md) · [Standprüfung vom 1. Dezember](2026-12-01-standpruefung.md) · [Code-Sweep](2026-12-01-codesweep.md)

## Übernommene Punkte

- [ ] **Sperrender `cross-spawn`-Befund im n8n-Image** (offen aus dem
      [Upgrade-Bericht](2026-12-02-n8n-3-upgrade.md#schwachstellenscan) und der Standprüfung).
      Auch 3.4.2 enthält `cross-spawn` 7.0.6 (CVE-2026-137199) und sperrt den Image-Job, siehe
      unten. Die Entscheidung zwischen Einzelbewertung und Warten bleibt offen.
- [x] **Forgejo-Lauf für `7049f34b`** (offen aus beiden Berichten vom 2. Dezember). Läufe
      1396 und 1397: 16 von 17 Jobs bestanden, darunter Lint, Typecheck, Unit-Tests, Migrationen,
      E2E Paranoid, UI in Chromium und Firefox, Upgrade-Pfad, Backup→Restore, Ops-Skripte,
      Secret Scan, Dependency Audit sowie Web- und Worker-Image. Rot ist allein „Produktionsimages
      und ClamAV-Engine“ wegen des n8n-Befunds.
      [Forgejo-Lauf 1397](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1397)
- [ ] **Renovate-PRs ohne gelesene Ursache** (offen aus der
      [Standprüfung](2026-12-01-standpruefung.md#neue-befunde)). Die Ursachen sind jetzt aus
      den Job-Logs gelesen, siehe Abschnitt „Renovate-PRs“. Übernommen ist noch keiner.
- [ ] **Neuer PostgreSQL-Digest `339a86bf…`** (offen aus der Standprüfung). In PR 12 weiterhin
      sperrend; Rohbericht und Binär-Hash nicht ausgewertet.
- [ ] **Engine-Prüfung an der anonymen GitHub-API** (offen aus der Standprüfung). Im Job 5154
      (PR 12) erneut HTTP 403.

## Änderungen

- [x] **n8n 3.4.2.** App-, Dev- und CI-Compose verwenden `n8nio/n8n:3.4.2` und
      `n8nio/runners:3.4.2-distroless`, jeweils mit dem Multi-Arch-Digest von Docker Hub
      (`bcd52643…`, `31f73588…`). 3.4.2 ist das aktuelle stabile Release und enthält laut
      Release-Notes eine Korrektur: Die Schwärzungsrichtlinie eines gezogenen Workflows wird auf
      das Minimum der Instanz angehoben. 3.5.1 ist noch als Vorabversion markiert und wurde nicht
      übernommen.
      [Release-Notes](https://github.com/n8n-io/n8n/releases/tag/n8n%403.4.2)
- [x] **Trivy 0.76.2.** `scripts/ci/setup-trivy.sh` pinnt `aquasec/trivy:0.76.2@sha256:8f6bb947…`
      statt `latest@sha256:2a335d3a…` (0.71.0). Der Versions-Tag macht den Stand lesbar und
      Renovate-Vorschläge nachvollziehbar.
      [Bereitstellung](../../scripts/ci/setup-trivy.sh)
- [x] **Fachkatalog.** `setup-trivy.sh` ist Code-Referenz von ASSURANCE-RELEASE-EVIDENCE-001.
      Scan-Aufrufe und Gate-Semantik bleiben gleich; die Ausnahme FK-EXC-20261202-013 ordnet die
      Änderung zu. Die Regel nennt keine Scanner-Version.
      [Ausnahmen](../fachkatalog/AENDERUNGEN.md)
- [x] **Changelog.** Der n8n-Eintrag unter „Geändert“ nennt 3.4.2, unter „Sicherheit“ steht der
      Scannerwechsel.

## Auswahl und Herkunft von Trivy

- [x] **Version.** 0.77.0 erschien am 1. Dezember, 0.76.2 am 5. November. Trivy-Releases und
      Docker-Hub-Images waren im März 2026 kompromittiert (v0.69.4 bis v0.69.6 und `latest`, 19. bis 23. März); per Digest gepinnte Images waren laut Advisory nicht betroffen. Für den
      Scanner fiel die Wahl deshalb wie bei npm-Paketen auf eine mindestens sieben Tage alte
      Version. 0.76.2 bringt eigene Sicherheitskorrekturen mit (Alpine 3.24.3 mit `musl`-Fix,
      `golang.org/x/net` 0.62.0, `go-jose` 4.1.6).
      [Advisory GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23) · [Docker-Hinweis](https://www.docker.com/blog/trivy-supply-chain-compromise-what-docker-hub-users-should-know/)
- [x] **Signatur.** `cosign verify` (Sigstore-Image v3.1.4) bestätigte für den Digest
      `8f6bb947…` die Signatur mit der Identität
      `https://github.com/aquasecurity/trivy/.github/workflows/reusable-release.yaml@refs/tags/v0.76.2`
      und dem Aussteller `https://token.actions.githubusercontent.com`, mit Eintrag im
      Transparenzlog. `trivy --version` im gepinnten Image: 0.76.2; im bisherigen Pin: 0.71.0.

## Prüfungen

- [x] **Image-Inventar und Gates** unter Windows: `service-image-security`,
      `check-release-gates` und `n8n-runner-compose` 20 von 20 Tests,
      `pnpm guard:docker-bases`, `pnpm fachkatalog:check` (89 Regeln), `pnpm fachkatalog:diff`
      (1 Fachpfad zugeordnet), Prettier für die geänderten Dateien.
- [x] **Image-Job mit dem neuen Scanner** in `node:24.22.3-bookworm` mit Docker-Socket aus einem
      LF-Export dieses Stands (Baum `8ec2075b`): Inventar- und gosu-Tests 35 von 35,
      `setup-trivy.sh` stellte 0.76.2 bereit, danach `scan-service-images.mjs` wie im
      Security-Workflow (Datenbank vom 2. Dezember, 12:55:38 UTC). Ergebnis: Exit 1, allein
      `n8nio/n8n:3.4.2` sperrend (`cross-spawn` 7.0.6, CVE-2026-137199). PostgreSQL behält
      CVE-2025-68121 als `not_affected` mit demselben gosu-Binär-Hash `b1892636…`, die
      Engine-Prüfung bestand, der Runner wird als eigenes Image mitgescannt.

  | Image                     | HIGH mit 0.71.0 (Lauf 1398) | HIGH mit 0.76.2 (lokal) | sperrend |
  | ------------------------- | --------------------------: | ----------------------: | -------: |
  | ClamAV 1.5.5              |                          14 |                      14 |        0 |
  | n8n 3.4.1 → 3.4.2         |                          49 |                      49 |        1 |
  | n8n-Runner 3.4.1 → 3.4.2  |                           9 |                       9 |        0 |
  | PostgreSQL 18 (Alpine)    |                          39 |                      39 |        0 |
  | Redis, SeaweedFS, Traefik |                        je 7 |                    je 7 |        0 |
  | AWS-CLI                   |                           0 |                       0 |        0 |

  Für die unveränderten Images liefern beide Scannerversionen dieselben Zahlen; die
  Datenbankstände beider Läufe sind nicht identisch. Gegen n8n 3.4.1 ändert 3.4.2 an Befunden
  nichts.

## Renovate-PRs

Stand der letzten Läufe je PR, Ursachen aus den Job-Logs (Forgejo-Jobansicht). Alle acht PRs
scheitern zusätzlich am Image-Job wegen des n8n-Befunds, der auch `main` betrifft; PR 12 hat
dort weitere Treffer.

| PR  | Inhalt                                                                                                                  | Rote Jobs (ohne Image-Job)                            | Ursache laut Log                                                                                                                                           | Bewertung                                                                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10  | ClamAV 1.5.5, neuer Digest                                                                                              | Format, Guards, Fachkatalog                           | Diff-Gate: `ci.yml` ohne Regelzuordnung                                                                                                                    | übernehmbar mit Ausnahme-Eintrag; Rebuild wie zugesagt mit Engine-Scan und INSTREAM-Smoke prüfen                                                                            |
| 11  | Digest-Pins für das Signal-Image und `dockerfile:1.7`                                                                   | Ops-Skripte, Migrationen, E2E                         | `ops-lib`-Test erwartet das Signal-Image ohne Digest; Migrationen und E2E: Dienstcontainer PostgreSQL/Redis nicht gesund                                   | nicht übernehmbar: Test und Betriebsdoku müssten mitziehen; Syntax-Pin kollidiert mit PR 12 (`1.29`)                                                                        |
| 12  | PostgreSQL-Digests, SeaweedFS 4.56, Traefik 3.8.0, AWS-CLI, Alpine, Node-Basis, `dockerfile:1.29`, Renovate, n8n, Trivy | Format, Guards, Fachkatalog                           | Diff-Gate: `ci.yml`, `setup-trivy.sh`; Image-Job: n8n 2.50.5 und `postgres:18-alpine3.23@339a86bf…` sperrend, Engine-Prüfung HTTP 403; Konflikt mit `main` | nicht übernehmbar: n8n und Trivy sind durch diesen Stand überholt, der PostgreSQL-Digest braucht eine neue gosu-Prüfung; der PR ist auf diesem Stand neu aufzubauen         |
| 13  | `@axe-core/playwright` 4.14.1 (Testwerkzeuge)                                                                           | Unit-Tests, Migrationen, E2E                          | Unit: `action-result-contract.test.ts` nach 20 s Zeitlimit; Migrationen und E2E: Dienstcontainer nicht gesund                                              | Runner-Last, kein Bezug zur Änderung; übernehmbar nach grünem Wiederholungslauf                                                                                             |
| 14  | `actions/checkout` 4.4.0, `pnpm/action-setup` 4.4.0, `actions/upload-artifact` 3.2.2                                    | Format, Guards, Fachkatalog; E2E                      | Diff-Gate: `ci.yml`, `release.yml`, `security.yml`; E2E: Redis-Dienst nicht gesund                                                                         | übernehmbar mit Ausnahme-Eintrag; alle drei SHAs entsprechen den Upstream-Tags; `upload-artifact` 3.2.2 läuft auf Node 24 und lud im Lauf 1357 erfolgreich hoch (UI, KoSIT) |
| 15  | npm-Werkzeuge: ESLint 10.15, typescript-eslint 8.74, Turbo 2.11.13, `@types/react` 19.3.1 u. a. (nur Lockfile)          | keine                                                 | –                                                                                                                                                          | übernehmbar nach den Abhängigkeitsregeln (Installations-Hooks, frischer Linux-Installationslauf)                                                                            |
| 16  | Override `minimatch@10` auf 11.0.8 [Sicherheit]                                                                         | Format, Guards, Fachkatalog; Worker-Image; Dep.-Audit | Supply-Chain-Guard: neue Ausnahme in `minimumReleaseAgeExclude` ohne Eintrag in der Soll-Liste                                                             | übernehmbar mit Sicherheitsprüfung und Soll-Listen-Eintrag in `check-pnpm-supply-chain.sh`                                                                                  |
| 17  | `fast-xml-parser` 5.12.1 [Sicherheit]                                                                                   | Format, Guards, Fachkatalog; Worker-Image; Dep.-Audit | wie PR 16                                                                                                                                                  | wie PR 16                                                                                                                                                                   |

- [x] **Ergebnis.** Kein PR ist im jetzigen Zustand grün. Ohne den gemeinsamen n8n-Befund
      wären zwei direkt übernehmbar (15 nach Abhängigkeitsprüfung, 13 nach Wiederholungslauf),
      vier weitere mit einem kleinen Ergänzungscommit (10 und 14 Ausnahme-Eintrag, 16 und 17
      Sicherheitsprüfung mit Soll-Liste). PR 11 und 12 sind so nicht übernehmbar.
- [x] **Runner-Aussetzer.** Die Dienstcontainer-Fehler (PostgreSQL, Redis nicht gesund nach
      wenigen Sekunden) und das Zeitlimit in PR 13 traten auf, als Renovate am frühen Morgen
      alle PR-Läufe gleichzeitig auslöste. Das passt zur bekannten Runner-Last.

## Offene Punkte

- [ ] **Übernahme der PRs 10 und 13 bis 17** mit den genannten Ergänzungen und Prüfungen.
      Nachtrag vom 2. Dezember: PR 16 und 17 sind übernommen, zusammen mit einem schärferen
      Audit-Gate. [Security-Bericht](2026-12-02-security-prs-und-audit-gate.md)
      Nachtrag vom 2. Dezember: PR 10, 13, 14 und 15 sind ebenfalls übernommen; der
      ClamAV-Rebuild bestand Paket-, Engine-Scan und INSTREAM-Probe.
      [Bericht zu PR 10, 13, 14 und 15](2026-12-02-renovate-prs-10-13-14-15.md)
- [ ] **Forgejo-Lauf** für diesen Stand mit dem neuen Scanner steht aus.
- [ ] **`cross-spawn` im n8n-Image** sperrt weiter den Image-Job (Entscheidung offen).
      Nachtrag vom 7. Dezember: Mit n8n 3.4.5 (`cross-spawn` 7.1.2) lokal behoben; 3.5.x aus
      Renovate-PR 19 ist Vorabversion und nicht übernommen.
      [Bericht zu n8n 3.4.5](2026-12-07-n8n-3-4-5.md)
- [ ] **Trivy 0.77.0** frühestens ab dem 8. Dezember, dann ebenfalls mit Signaturprüfung.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
