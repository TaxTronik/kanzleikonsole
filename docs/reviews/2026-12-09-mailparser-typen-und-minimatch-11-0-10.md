# `@types/mailparser` und `minimatch` 11.0.10 am 9. Dezember 2026

Auftrag: das veraltete `@types/mailparser` entfernen und im selben Zug Renovate-PR 18
(„Update dependency minimatch@10 to v11.0.10 [SECURITY]“) übernehmen. Begrenzter Auftrag: die
übrigen offenen Renovate-PRs (11, 12, 13, 15, 19, 20) bleiben unverändert. Ausgangsstand ist
`main` auf `daf22c8c`.
[Bericht n8n 3.4.5](2026-12-07-n8n-3-4-5.md) · [Security-PRs und Audit-Gate](2026-12-02-security-prs-und-audit-gate.md) · [Renovate-PRs 10, 13, 14 und 15](2026-12-02-renovate-prs-10-13-14-15.md)

## Übernommene Punkte

- [x] **Renovate-PR 18** (neu und nicht bearbeitet im
      [Bericht vom 7. Dezember](2026-12-07-n8n-3-4-5.md#übernommene-punkte)). Inhaltlich
      übernommen und erweitert, siehe „minimatch“. Renovate schließt den PR erst, wenn `main`
      gepusht ist und die Änderung im Basiszweig erkennt; nicht geprüft.
- [x] **Override `minimatch@10` greift auf keinen Bezug mehr** (Nachtrag im
      [Audit-Gate-Bericht](2026-12-02-security-prs-und-audit-gate.md#offene-punkte) und
      [Bericht zu PR 15](2026-12-02-renovate-prs-10-13-14-15.md)). Dort war das ohne Folgen, weil
      11.0.8 und 11.0.9 über allen damals bekannten Fixversionen lagen. Mit GHSA-3924-r96c-gp9w
      sind genau diese beiden betroffen; behoben durch den neuen Override `minimatch@11`.
- [ ] Übernommen und hier nicht bearbeitet, offen an ihrer Quelle: Forgejo-Lauf für `daf22c8c`,
      PR 19 (n8n), Produktivbestand und lokale Entwicklungsumgebung aus dem
      [Bericht vom 7. Dezember](2026-12-07-n8n-3-4-5.md#offene-punkte); PR 11, 12, 13 und 15;
      Scan-Abdeckung und Trivy 0.77.0 aus dem
      [Folgebericht](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#offene-punkte).

## `@types/mailparser`

- [x] **Veraltung.** Laut Registry ist `@types/mailparser` 3.10.0 (7. Dezember) ein Stub mit dem
      Vermerk „mailparser provides its own type definitions“. Im Repository stand 3.9.0, nicht
      selbst als veraltet markiert, aber durch die mitgelieferten Typen überflüssig.
- [x] **Mitgelieferte Typen.** `mailparser` 3.14.3 liefert `dist/esm/*.d.ts` und
      `dist/cjs/*.d.ts` (Tarball aus der Registry geprüft). `index.d.ts` exportiert
      `simpleParser` und alle Typen aus `types.d.ts`, darunter `ParsedMail`, `Attachment` und
      `EmailAddress`, also alles, was [imap.ts](../../packages/mail/src/imap.ts) und
      [nodemailer-compat.test.ts](../../packages/mail/src/__tests__/nodemailer-compat.test.ts)
      importieren. Mit `moduleResolution: bundler` löst TypeScript `mailparser` laut
      `--traceResolution` auf `node_modules/mailparser/dist/esm/index.d.ts` auf.
- [x] **Einziger Verwender** ist `packages/mail`; andere Manifeste und Dokumente nennen das
      Paket nicht.
- [x] **Lockfile.** Es entfallen `@types/mailparser` 3.9.0 und `iconv-lite` 0.6.3, das nur
      darüber bezogen wurde. `iconv-lite` 0.7.3 bleibt.

## `minimatch`

- [x] **Advisory.** GHSA-3924-r96c-gp9w (CVE-2026-141514, low, veröffentlicht 4. Dezember):
      Ein `__proto__`-Schlüssel im Optionsobjekt vergiftet den modulweiten Matcher-Cache, sodass
      spätere Aufrufe mit demselben Muster etwa ohne Beachtung der Groß-/Kleinschreibung
      vergleichen. Betroffen `>= 11.0.6, <= 11.0.9`, behoben in 11.0.10.
- [x] **PR 18 hätte nichts behoben.** Der PR hebt nur den Override `minimatch@10` und trägt
      11.0.10 in `minimumReleaseAgeExclude` ein. Seine Lockfile-Änderung betrifft nur den
      `overrides`-Block. ESLint 10.15.0 und `@eslint/config-array` 0.23.6 fragen `^11.0.5` an,
      typescript-estree 8.74.0 `^11.0.1`; keiner dieser Bezüge fällt unter den Selektor `10`. Die
      betroffenen Kopien 11.0.9 und 11.0.8 wären geblieben.
- [x] **Umsetzung.** Neuer Override `minimatch@11: '11.0.10'`, der bisherige `minimatch@10`
      steht ebenfalls auf 11.0.10 und bleibt als Schutz gegen einen erneuten `^10`-Bezug. Der
      Kommentar in [pnpm-workspace.yaml](../../pnpm-workspace.yaml) nennt das Advisory.
      `minimatch` 3.1.5 (`@eslint/eslintrc`, `eslint-plugin-jsx-a11y`) ist nicht betroffen und
      bleibt. Im Lockfile ersetzt 11.0.10 beide Kopien; seine Abhängigkeiten
      (`brace-expansion` 5.0.13 über den bestehenden Override, `@isaacs/nonrecursive-glob-match`
      1.1.0) sind unverändert.
- [x] **Wirkung.** ESLint gibt die Optionen an `minimatch` aus der eigenen Konfiguration weiter,
      nicht aus fremden Eingaben. Das Risiko im Repository ist entsprechend gering; die
      Aktualisierung folgt der Regel, bekannte Advisories über einen gepinnten Fix zu schließen.
      Die Audit-Schwellen der CI („moderate“ in Produktion, „high“ im Graphen) hätten den
      low-Befund nicht gesperrt.

## Abhängigkeitsregeln

- [x] **Installations-Hooks.** `minimatch` 11.0.10 hat kein Installationsskript
      (`hasInstallScript` nicht gesetzt, kein `preinstall`, `install` oder `postinstall`); sein
      `prepare` läuft nur bei Git-Quellen. Entfernte Pakete bringen keine Hooks. `allowBuilds` und
      die Soll-Liste des Guards bleiben unverändert.
- [x] **Herkunft.** 11.0.10 ist mit Herkunftsnachweis veröffentlicht, wie 11.0.8 und 11.0.9;
      `trustPolicy: no-downgrade` ist erfüllt.
- [x] **Mindestreife.** 11.0.10 erschien am 30. November, 19:39 UTC, und ist damit neun Tage alt.
      Die von Renovate eingefügte Release-Age-Ausnahme entfällt. 11.0.11 (7. Dezember) und
      11.0.12 liegen noch in der Mindestreife und wurden nicht gewählt.
- [x] **Versionspins.** `packageManager`, `.nvmrc` und `HOST_NODE_VERSION` bleiben unverändert.

## Prüfungen

- [x] **Lockfile.** `pnpm install --lockfile-only` ändert gegenüber `daf22c8c` nur die oben
      genannten Pakete und den `overrides`-Block; keine weitere Auflösung.
- [x] **Windows-Host** nach `pnpm install --frozen-lockfile --prod=false`: einzige installierte
      `minimatch`-11-Kopie ist 11.0.10, `@types/mailparser` fehlt. `tsc --noEmit` für
      `packages/mail` (mit Tests) sowie `typecheck` für `apps/worker` und `apps/web` bestanden.
      `imap.test.ts` und `nodemailer-compat.test.ts` 23 von 23. Die übrigen Mail-Tests brauchen
      die CI-Umgebungsvariablen und liefen im Linux-Lauf. `pnpm audit` über alle Schweregrade:
      „No known vulnerabilities found“. `pnpm guard:supply-chain`, `pnpm fachkatalog:check`
      (89 Regeln) und `pnpm fachkatalog:diff` („keine Fachpfad-Änderungen“) bestanden.
- [x] **Frischer Linux-Lauf** in `node:24.22.3-bookworm` aus einem LF-Export dieses Stands
      (Baum `9201b60c`; danach änderte sich nur dieser Absatz), ohne `node_modules` und mit
      leerem, eigenem pnpm-Store: `pnpm install --frozen-lockfile --prod=false` ohne
      `--ignore-scripts` bestand („Lockfile passes supply-chain policies“, 930 Pakete
      heruntergeladen, 0 wiederverwendet, kein `ERR_PNPM_IGNORED_BUILDS`). Installiert sind
      `minimatch` 11.0.10 und zweimal 3.1.5, kein `@types/mailparser`. Danach mit dem globalen
      `env`-Block aus `ci.yml`: Prisma-Generierung, `pnpm guard:supply-chain`, `pnpm lint` mit
      `guard:paranoid-e2e` (257 Tests in 33 Specs erkannt, kein E2E-Lauf), Typecheck von Mail und
      Worker, alle Mail-Tests (22 Dateien, 181 Tests), beide Audit-Schwellen und der Vollbericht
      ohne Befund, `pnpm fachkatalog:check`, `pnpm format:check`, `pnpm docs:check` sowie die
      Suiten aus `pnpm test:ops`: ops-lib 155, ops-sessions 7, ci-apt 5, ops-tcms 46, Red-Team
      TCMS 5 und Backup 3, TCMS-Pins 3, env-tool 9, Migrations-Wrapper 2 und
      `test:migrate-deploy` 4. Die beiden Compose-Tests aus `test:ops`, die den Docker-Client
      brauchen, liefen auf dem Host: 15 von 15.

## Offene Punkte

- [ ] **Forgejo-Lauf** für diesen Stand.
- [ ] **PR 18** schließt Renovate erst nach dem Push; nicht geprüft.

Fachliche Logik wurde nicht geändert.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
