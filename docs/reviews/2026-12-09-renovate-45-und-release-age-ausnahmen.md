# Renovate 45 und Release-Age-Ausnahmen am 9. Dezember 2026

Auftrag vom 9. Dezember: aus dem Dependency Dashboard mitnehmen, was ohne eigenes Vorhaben geht.
Ausgewählt wurden Renovate 45 und die veralteten Release-Age-Ausnahmen.
[Bewertung](2026-12-09-renovate-dashboard-bewertung.md) ·
[Umsetzungsbericht](2026-12-09-renovate-updates-umsetzung.md) ·
[Node 24.24.0](2026-12-09-node-24-24-0-sicherheitsausnahme.md)

## Übernommene Punkte

- [x] **Renovate 45** (in der Bewertung „mit eigenem Auftrag übernehmbar“, „Konfigurationsmigration
      prüfen“). Siehe unten.
- [x] **Veraltete Release-Age-Ausnahmen** (offen aus dem
      [Umsetzungsbericht](2026-12-09-renovate-updates-umsetzung.md#offene-punkte)). Siehe unten.
- [ ] **Alles Weitere aus dem Dashboard** bleibt offen wie in der Bewertung, siehe „Offene Punkte“.

## Renovate 45.12.1

- [x] **Auswahl.** Renovate 45.0.0 erschien am 26. November. 45.12.1 vom 2. Dezember ist die
      neueste 45er-Version, die älter als sieben Tage ist; Digest `2b85a629…` laut Docker Hub.
- [x] **Herkunft.** `cosign verify` (Sigstore-Image v3.1.4) bestätigte für den Digest die
      Identität `https://github.com/renovatebot/renovate/.github/workflows/build.yml@refs/heads/main`
      mit dem Aussteller `https://token.actions.githubusercontent.com` und Eintrag im
      Transparenzlog, wie beim bisherigen Pin. `renovate --version` im Image: 45.12.1.
- [x] **Breaking Changes von 45.0.0 geprüft.**
  - Bei Sicherheitsupdates trägt Renovate keine `minimumReleaseAgeExclude`-Einträge mehr ein
    ([renovatebot/renovate#48425](https://github.com/renovatebot/renovate/pull/48425)). Das
    entspricht unserer Regel: Bisher musste jeder Sicherheits-PR (16, 17, 18) davon bereinigt
    werden, weil der Supply-Chain-Guard neue Ausnahmen ohne Soll-Liste abweist.
  - Entfallenes `hostRules.dnsCache`: in `renovate.json` und `renovate.yml` nicht verwendet.
  - Onboarding mit `config:recommended`: abgeschaltet (`RENOVATE_ONBOARDING=false`).
  - Node-Anforderung und Basis-Image betreffen nur das Renovate-Image selbst.
- [x] **Konfiguration.** `renovate-config-validator --strict renovate.json` im neuen Image
      bestanden.
- [x] **Pin.** `RENOVATE_IMAGE` in `.forgejo/workflows/renovate.yml`; der Workflow prüft die
      Digest-Form vor dem Lauf. Ein echter Renovate-Lauf mit 45.12.1 steht aus.

## Release-Age-Ausnahmen

- [x] **Veraltet.** Für fünf Ausnahmen gibt es keine passende Version mehr im Lockfile:
      `nodemailer@9.0.1` (jetzt 10.6.2), `undici@8.9.0` (8.14.0), `nanoid@3.3.18` (3.3.20,
      6.0.2), `deepmerge-ts@8.0.0` (8.0.2), `brace-expansion@1.1.18 || 5.0.9` (1.1.22, 5.1.2).
- [x] **Gereift.** `cross-spawn@7.1.2` erschien am 29. November und ist älter als sieben Tage;
      der exakte Override bleibt, sein Kommentar nennt den Wegfall der Ausnahme.
- [x] **Umsetzung.** `minimumReleaseAgeExclude: []` mit Kommentar, wann eine Ausnahme zulässig ist
      und dass mehrere Versionen eines Pakets in eine Regel gehören. Die Soll-Liste in
      `scripts/check-pnpm-supply-chain.sh` ist leer.
- [x] **Guard gehärtet.** Die Soll-Listen lesen nur Blocklisten. Eine Flow-Liste
      (`minimumReleaseAgeExclude: [paket@1.0.0]`) wäre am Guard vorbeigegangen. Er weist jetzt
      für `minimumReleaseAgeExclude` und `trustPolicyExclude` jede Flow-Liste außer `[]` zurück.
      Bedienprobe unter Windows mit vorübergehend geänderter `pnpm-workspace.yaml`:

  | Fall                                | Ergebnis                               |
  | ----------------------------------- | -------------------------------------- |
  | unverändert (`[]`)                  | OK                                     |
  | `[] # leer`                         | OK                                     |
  | Flow-Liste mit Eintrag              | FEHLER, Flow-Liste                     |
  | Blockliste mit Eintrag              | FEHLER, Abweichung von der Soll-Liste  |
  | `trustPolicyExclude` als Flow-Liste | FEHLER, Flow-Liste und Soll-Abweichung |

- [x] **Lockfile.** `pnpm install --frozen-lockfile` meldet ohne jede Ausnahme „Lockfile passes
      supply-chain policies“; alle Versionen im Lockfile erfüllen die Mindestreife.
- [x] **Trust-Ausnahmen unverändert.** `next-auth@5.0.0-beta.32`, `semver@6.3.1` und
      `tinyexec@1.2.2` stehen weiterhin im Lockfile.
- [x] **Fachkatalog.** Der Guard ist Code-Referenz von ACCESS-TENANT-RLS-001; die Regel nennt keine
      Ausnahmen. FK-EXC-20261209-003 ordnet die Änderung zu.
      [Ausnahmen](../fachkatalog/AENDERUNGEN.md)

## Prüfungen

- [x] **Windows-Host:** `pnpm guard:supply-chain`, `pnpm fachkatalog:check` (89 Regeln),
      `pnpm fachkatalog:diff` (1 Fachpfad).
- [x] **Frischer Linux-Lauf** aus einem LF-Export dieses Stands (Baum `e581fd90`; danach änderte
      sich nur dieser Absatz) mit Node 24.24.0 wie in der CI, ohne `node_modules` und mit leerem,
      eigenem pnpm-Store: `pnpm install --frozen-lockfile --prod=false` ohne `--ignore-scripts`
      bestand ohne jede Release-Age-Ausnahme („Lockfile passes supply-chain policies“, 921 Pakete
      heruntergeladen, nur die freigegebenen Hooks gebaut). Danach bestanden Prisma-Generierung,
      `pnpm guard:supply-chain`, `pnpm lint`, beide Audit-Schwellen und der Vollbericht,
      `pnpm fachkatalog:check`, `pnpm format:check`, `pnpm docs:check`, die Suiten aus
      `pnpm test:ops` und `check-release-gates`. Typecheck, Unit-Tests und Web-Build liefen nicht
      erneut: Lockfile und Quellcode sind gegenüber dem Lauf mit Node 24.24.0 unverändert.

## Offene Punkte

- [ ] **Forgejo-Lauf** für diesen Stand und der erste Renovate-Lauf mit 45.12.1.
- [ ] **Aus dem Dashboard weiter offen**, wie in der
      [Bewertung](2026-12-09-renovate-dashboard-bewertung.md) und im
      [Umsetzungsbericht](2026-12-09-renovate-updates-umsetzung.md#nachtrag-vom-9-dezember-scanner-und-renovate-image-aus-pr-12):
      Rest von PR 12 (Reife ab 11. bis 15. Dezember, PostgreSQL mit gosu-Freigabe), xmlbuilder2 5
      ab 15. Dezember, PR 11, die Majors mit eigenem Auftrag (unpdf, pdfkit, Vitest, x509-Familie,
      SimpleWebAuthn, bullmq/ioredis, Actions), Node-Basis 24.24.0 und die n8n-Entscheidung.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
