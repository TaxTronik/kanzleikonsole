# Security-PRs und Audit-Gate am 2. Dezember 2026

Auftrag: die offenen Sicherheits-PRs von Renovate übernehmen und die Ursache beheben, aus der die
CI die zugrunde liegenden Advisories nicht gemeldet hat. Ausgangsstand ist `main` auf
`dafc7498` (n8n 3.4.2 und Trivy 0.76.2, noch nicht gepusht).
[Folgebericht n8n 3.4.2, Trivy und Renovate-PRs](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md) · [Standprüfung vom 1. Dezember](2026-12-01-standpruefung.md)

## Übernommene Punkte

- [x] **PR 16 und 17 übernehmen** (offen aus dem
      [Folgebericht](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#renovate-prs)). Beide sind
      inhaltlich übernommen, siehe unten. Geschlossen werden die PRs erst, wenn `main` gepusht ist
      und Renovate die Änderung im Basiszweig erkennt.
- [ ] **PR 10, 13, 14 und 15** bleiben offen, wie im Folgebericht bewertet. PR 15 enthält
      `minimatch` 11.0.9 im Lockfile und muss nach diesem Stand neu aufgebaut werden.
- [ ] **`cross-spawn` im n8n-Image** sperrt weiter den Image-Job (Entscheidung offen, aus dem
      [Upgrade-Bericht](2026-12-02-n8n-3-upgrade.md#schwachstellenscan)).

## Ursache: Warum die CI die Advisories nicht meldete

- [x] **Advisories.** Am 1. Dezember erschienen GHSA-cf2h-pxjq-68xw (`minimatch`, high,
      18:00 UTC), GHSA-hqmv-qgp3-jx75 und GHSA-c859-jr93-m5j4 (`minimatch`, moderate) sowie
      GHSA-7cfw-w2rf-f3jc (`fast-xml-parser`, moderate, 23:35 UTC). Betroffen waren
      `minimatch` 11.0.3 (Override `minimatch@10`, nur Entwicklung über ESLint und
      typescript-estree) und `fast-xml-parser` 5.12.0 (Produktion, `@taxtronik/tax`).
- [x] **Datenquelle war nicht die Lücke.** `pnpm audit --audit-level moderate` listete auf
      `dafc7498` alle vier Advisories; der Bulk-Endpunkt der npm-Registry und OSV kannten sie
      ebenfalls.
- [x] **Die Gate-Schwelle war die Lücke.** `security.yml` sperrte nur
      `pnpm audit --prod --audit-level high`. `fast-xml-parser` ist moderate, `minimatch` ist nur
      in Dev-Abhängigkeiten. Beide standen ausschließlich im nicht sperrenden Vollbericht. Der
      Dependency-Audit für `7049f34b` (Lauf 1398) war deshalb grün, obwohl beide Advisories da
      schon veröffentlicht waren.
- [x] **Warum die Renovate-PRs rot waren.** Renovate trägt bei Sicherheitsupdates die Fixversion
      immer in `minimumReleaseAgeExclude` ein. Der Supply-Chain-Guard verlangt dafür einen
      Eintrag in seiner Soll-Liste und brach Format/Guards, Worker-Image und Dependency Audit ab.
      Nötig war die Ausnahme nicht: `fast-xml-parser` 5.12.1 erschien am 13. November,
      `fast-xml-builder` 1.3.2 ebenfalls, `minimatch` 11.0.8 am 11. November. Vor einer neuen
      Ausnahme ist deshalb zuerst das Veröffentlichungsdatum zu prüfen.

## Änderungen

- [x] **`fast-xml-parser` 5.12.1** im Tax-Paket und im Override, mit `fast-xml-builder` 1.3.2.
      [source.ts](../../packages/tax/src/screening/source.ts) ruft
      `XMLValidator.validate` mit Standardoptionen auf die bis zu 64 MB große EU-Sanktionsliste
      auf, also genau die betroffene Funktion. Ausnutzbar wäre das über eine manipulierte
      Quelldatei; die Folge wäre ein blockierter `sanctions-refresh`-Lauf.
- [x] **`minimatch@10` → 11.0.8** mit `@isaacs/nonrecursive-glob-match` 1.1.0. 11.0.8 schließt
      alle drei Advisories. `minimatch` 3.1.5 ist von keinem betroffen.
- [x] **Ohne Release-Age-Ausnahmen.** Die von Renovate eingefügten Einträge sind entfallen; die
      Override-Kommentare in `pnpm-workspace.yaml` nennen die Advisories und das
      Veröffentlichungsdatum.
- [x] **Audit-Gate.** `security.yml` sperrt jetzt `pnpm audit --prod --audit-level moderate`
      und `pnpm audit --audit-level high` über den gesamten Graphen, jeweils mit `pipefail`. Der
      Vollbericht aller Schweregrade bleibt als nicht sperrender Nachweis, alle drei Logs gehen
      ins Artefakt. Der Workflow läuft täglich um 03:17 UTC und bei jedem PR; ein neues Advisory
      oberhalb einer der Schwellen macht `main` damit beim nächsten Lauf rot.
      [Workflow](../../.forgejo/workflows/security.yml)
- [x] **Absicherung gegen Aufweichung.** `check-release-gates.mjs` verlangt beide sperrenden
      Aufrufe mit `pipefail`, ohne `||`, ohne `--ignore` und mit vorgeschaltetem Supply-Chain-Guard.
      Der Guard weist `auditConfig` (`ignoreGhsas`, `ignoreCves`, `ignoreUnfixable`) ohne
      Soll-Liste zurück, sodass eine Ausnahme denselben Security-Review braucht wie eine
      Quarantäne-Ausnahme.
      [Release-Gates](../../scripts/release/check-release-gates.mjs) · [Guard](../../scripts/check-pnpm-supply-chain.sh)
- [x] **Doku.** Assurance-Modell, Bedrohungsmodell (T-INFRA-2), Vorlage des
      Release-Nachweises, Entwicklungsverfahren und wöchentliche Routine im Day-2-Betrieb nennen
      die neuen Schwellen.
- [x] **Fachkatalog.** FK-EXC-20261202-014 ordnet `packages/tax/package.json`
      GWG-SCREENING-001 zu, FK-EXC-20261202-015 die Workflow-, Gate- und Guard-Dateien
      ASSURANCE-RELEASE-EVIDENCE-001, DOC-OBJECT-LOCK-001 und ACCESS-TENANT-RLS-001. Keine
      dieser Regeln legt eine Audit-Schwelle fest; ihr Inhalt bleibt richtig.
      [Ausnahmen](../fachkatalog/AENDERUNGEN.md)

## Abhängigkeitsregeln

- [x] **Installations-Hooks.** `fast-xml-parser` 5.12.1, `fast-xml-builder` 1.3.2, `minimatch`
      11.0.8 und `@isaacs/nonrecursive-glob-match` 1.1.0 haben laut Registry kein
      Installationsskript. `allowBuilds` und die Soll-Liste des Guards bleiben unverändert.
- [x] **Herkunft.** Die ersten drei sind mit Herkunftsnachweis über GitHub Actions
      veröffentlicht. `@isaacs/nonrecursive-glob-match` hat wie die bisherige 1.0.3 keinen;
      `trustPolicy: no-downgrade` ist damit erfüllt.
- [x] **Mindestreife.** Alle vier sind älter als sieben Tage (5. bis 13. November).

## Prüfungen

- [x] **Audit lokal** nach der Änderung: `pnpm audit` aller Schweregrade „No known
      vulnerabilities found“, beide neuen Gate-Aufrufe Exit 0.
- [x] **Guard.** `check-pnpm-supply-chain.sh` bestanden; mit eingefügtem `auditConfig` (Block-
      und Inline-Schreibweise) Exit 1.
- [x] **Release-Gates.** `check-release-gates.test.mjs` bestanden, darunter sechs Aufweichungen
      des Audit-Gates und ein bedingter Audit-Schritt, die alle erkannt werden.
- [x] **Tax-Paket** mit 5.12.1: 8 Testdateien, 208 Tests bestanden.
- [x] **Fachkatalog.** `pnpm fachkatalog:check` (89 Regeln) und `pnpm fachkatalog:diff`
      (5 Fachpfade zugeordnet) bestanden.
- [x] **Lokale Installation** mit `pnpm install --frozen-lockfile --prod=false` abgeglichen; die
      Lockfile-Prüfung von pnpm bestand.
- [x] **Frischer Linux-Lauf** in `node:24.22.3-bookworm` aus einem LF-Export dieses Stands
      (Baum `9e8fa775`; danach änderte sich nur dieser Absatz), ohne `node_modules` und mit
      leerem pnpm-Store des frischen Containers: `pnpm install --frozen-lockfile --prod=false`
      ohne `--ignore-scripts` bestand („Lockfile passes supply-chain policies“, 932 Pakete
      heruntergeladen, 0 wiederverwendet, kein `ERR_PNPM_IGNORED_BUILDS`). Danach mit dem
      globalen `env`-Block aus `ci.yml`: Supply-Chain-Guard (direkt und als
      `pnpm guard:supply-chain`), `pnpm lint`, Release-Gate-Tests, Tax-Tests (8 Dateien), beide
      Audit-Schwellen ohne Befund sowie die Ops-Suiten aus `pnpm test:ops`: ops-lib 155,
      ops-sessions 7, ci-apt 5, ops-tcms 46, Red-Team TCMS 5 und Backup 3, TCMS-Pins 3,
      env-tool 9, migrate-deploy-Wrapper 2 und `test:migrate-deploy` 4. Die beiden Compose-Tests
      aus `test:ops`, die den Docker-CLI brauchen, liefen auf dem Host: 15 von 15.

## Offene Punkte

- [ ] **Forgejo-Lauf** für diesen Stand.
- [ ] **PR 16 und 17 schließen** sich erst nach dem Push durch Renovate; nicht geprüft.
- [ ] **Künftige Advisories** machen `main` jetzt rot, auch in Entwicklungswerkzeugen ab high.
      Das ist gewollt; die Behebung erfolgt über eine gepinnte Korrektur nach den
      Abhängigkeitsregeln.

Nachtrag vom 2. Dezember: Der Forgejo-Lauf für `01c468a2` meldet 16 von 17 Prüfungen grün,
darunter Dependency Audit mit den neuen Schwellen; rot ist allein der Image-Job. PR 10, 13, 14
und 15 sind übernommen, PR 16 und 17 waren am Abend noch offen. Seit ESLint 10.15 greift der
Override `minimatch@10` für keinen Bezug mehr.
[Bericht zu PR 10, 13, 14 und 15](2026-12-02-renovate-prs-10-13-14-15.md)

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
