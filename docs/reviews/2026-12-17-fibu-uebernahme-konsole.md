# fibu-Übernahme (F7), Anteil der Konsole, am 17. Dezember 2026

Prüfcheckliste des Konsole-Anteils am Meilenstein F7 der Ausgliederung von fibu (ADR 0016): die
Operator-Funktion, die die Dateien eines Übernahmepakets von fibu als Dokumente ablegt. Der
Hauptbericht liegt im fibu-Repository (`docs/reviews/2026-12-17-fibu-uebernahme.md`, Branch
`f7-migration`); dort stehen Ablauf, Entscheidungen, Konflikte und die Übernahme selbst.

- **Ausgangsstand:** `main` `d5bf96d2`, Branch `claude/fibu-f7-migration-66c6d4`.
- **Regel:** [FIBU-NACHWEIS-001](../fachkatalog/regeln/fibu-anbindung/fibu-nachweis-001-dokumentbindung.md),
  Abschnitt „Übernahme der Bestände aus fibu (F7)“; ungeprüfter Entwurf. Kein `approved`, kein
  `reviewer`, kein `reviewed_at`, kein Hash.
- **Daten:** ausschließlich synthetisch, mit Platzhalternamen. Kein Lauf auf echten Daten.
- **Vorgaben:** Auf der Konsole-Seite nur neue Dateien unter `scripts/ops` oder `apps/worker`,
  weil F6 gleichzeitig `apps/web/src/app/**` und `apps/web/src/server/fibu/**` bearbeitet.

## Umfang

- Neu: `apps/worker/src/fibu/uebernahme/paket.ts` (Liste lesen, Datei prüfen, Quittung
  schreiben), `ablegen.ts` (Ablage), `cli.ts` (Befehl), DB-Suite
  `__tests__/uebernahme-db.test.ts` (Glob des Worker-DB-Jobs, keine CI-Änderung).
- Geändert, obwohl die Vorgabe nur neue Dateien vorsah: Regel FIBU-NACHWEIS-001 (Verweise,
  Abschnitt F7) mit den erzeugten Indizes und `CHANGELOG.md` unter `[Unreleased]`. Ohne die
  Regel scheitert das Diff-Gate (`apps/worker/src/fibu/` ist Fachpfad), ohne den Eintrag die
  Changelog-Regel der AGENTS.md. Konflikte mit F6 entstehen höchstens in den erzeugten Indizes;
  sie werden mit `pnpm fachkatalog:generate` neu erzeugt.
- Kein Wrapper unter `scripts/ops`: Die Ops-Prüfungen lesen jede Datei dort mit
  (`scripts/tests/ops-lib.test.sh`), und `./taxtronik` hätte geändert werden müssen. Der Befehl
  läuft über tsx aus dem Checkout (README des Pakets `@fibu/migration`).

## Entscheidungen

- [x] **Gemeinsamer Upload-Weg.** Je Version `runJournaledUpload` mit dem Speicher aus
      `apps/worker/src/fibu/ablage.ts` (Scan, Stufe GOBD, Object Lock, Journal, bedingter PUT).
      Die Frist ist die der Klasse, auf 8 oder 10 Jahre verlängert, wenn die Mindestfrist der
      Liste länger ist; nie kürzer.
- [x] **Feste IDs.** Dokument und Versionen entstehen unter den IDs der Liste, weil fibu seine
      Belege seit dem alten fibu unter diesen IDs führt. `createDocumentWithVersion` kennt nur
      Version 1 mit neuer ID; die Ablage setzt dieselben Felder selbst.
- [x] **Bindung an die letzte Version, als angenommen.** Die Liste ist fibus eigene Aufstellung
      der Referenzen; die Bindung bekommt deshalb sofort `fibu_angenommen_am`. Prüffrage in der
      Regel.
- [x] **Entfernte Belege ausblenden, ohne Bindung** (die Bindung sperrte das Ausblenden).
- [x] **Akteur.** Tenant-Transaktion wie der Worker (`withWorkerTenantContext`); Ersteller der
      Versionen und Bindungen sowie Akteur des Prüfeintrags ist die angegebene Person der Konsole
      (aktiv im Tenant, vorher geprüft).

## Checkliste

- [x] Probelauf schreibt nichts und keine Quittung; prüft Bytes, SHA-256, Scan und Frist.
- [x] Echter Lauf: Dokument mit zwei Versionen unter den IDs der Liste, Versionsnummern 1 und 2,
      Scanstand CLEAN, Frist nie kürzer als die Mindestfrist; Bindung BELEG an Version 2 mit Zweck
      `FIBU_BELEG` und `fibu_angenommen_am`; entfernter Beleg ausgeblendet ohne Bindung; Eingang
      der Mandantin im Portal freigegeben (Zweck `TAXONE_EINGANG`).
- [x] Abgewiesen mit Grund in der Quittung: Virenfund (`SCHADSOFTWARE`), fehlende Datei
      (`DATEI_FEHLT`), abweichende Bytes (`HASH_ABWEICHUNG`), ID eines anderen Mandanten
      (`ID_VERGEBEN`); dabei nichts angelegt.
- [x] Prüfeintrag `fibu.uebernahme.ablegen` je Dokument mit der Person der Konsole.
- [x] Wiederholung: nichts doppelt, eine Bindung, dieselben Einträge in der Quittung.
- [x] Paket aus einem Probelauf von fibu: echter Lauf abgewiesen, Prüfung möglich.
- [x] Quittung im Format, das fibu einträgt (Ende-zu-Ende-Probe im Hauptbericht: 10 Dokumente
      mit 11 Versionen, von fibu bestätigt).

## Offen

- [ ] Nachrichten (taxone-Fragen) aus dem Paket im Postfach der Konsole ablegen; bis dahin stehen
      die Texte nur im Paket.
- [ ] Bezeichnung der Aktion `fibu.uebernahme.ablegen` in `apps/web/src/server/audit/labels.ts`
      (in diesem Lauf nicht geändert).
- [ ] Formate von Liste und Quittung ohne gemeinsamen Code (fibu `paket.ts`, hier `paket.ts`);
      Vorschlag: mit dem Vertrag vendoren.
- [ ] Lauf gegen einen echten Speicher mit Object Lock und ClamAV (die DB-Suite nutzt eine
      Attrappe des Object Stores); Lauf auf einer Kopie echter Daten nur mit Reys Freigabe.

## Nachweise

Stand: Arbeitsbaum vor dem Commit, Windows 11. Eigene Datenbank `fibu-f7-konsole-pg`
(`postgres:18`, Port 15677, `01_bootstrap.sql`, `pnpm db:migrate:deploy`: 300 Migrationen,
Ledger-Gate OK). Dev-Stack, S3 und ClamAV des Dev-Stacks wurden nicht berührt.

| Prüfung                                                      | Ergebnis                        |
| ------------------------------------------------------------ | ------------------------------- |
| `uebernahme-db.test.ts` (`DB_TESTS=1`, Owner wie der Worker) | 5 von 5 bestanden               |
| `tsc --noEmit` in `apps/worker` (8 GB Heap)                  | ohne Befund                     |
| ESLint über `apps/worker/src/fibu/uebernahme`                | ohne Befund                     |
| `pnpm fachkatalog:check`                                     | „gültig und aktuell: 94 Regeln“ |
| `node scripts/check-demo-namen.mjs`                          | keine realistischen Namen       |

**Linux-Container** (LF-Export des Commits mit dem Code dieses Laufs, `node:24.24.0-bookworm` laut
`.nvmrc`, Kopie nach `/work` mit Snapshot-Commit, `corepack install`):
`bash scripts/ci/setup.sh install` Exit 0, `setup.sh prisma` mit Dummy-URL Exit 0, `pnpm lint`
Exit 0 (Guards für paranoide E2E, Komplexität, Verträge, Demonamen, ESLint über das ganze
Repository; drei Warnungen in Dateien, die dieser Lauf nicht berührt), Prettier über alle
geänderten Dateien ohne Befund, `pnpm fachkatalog:check` „94 Regeln“, `tsc` in `apps/worker`
Exit 0.

**Diff-Gate:** `FACHKATALOG_PR_BASE=FACHKATALOG_PUSH_BASE=d5bf96d2 node scripts/fachkatalog/diff-guard.mjs`:
„Fachkatalog-Diff-Gate erfüllt: 4 Fachpfad-Änderungen konkret zugeordnet“.

Nicht ausgeführt: `pnpm test:ops` (keine Änderung an pnpm-Pin, Node-Version oder
Betriebsskripten), Web-Suiten (keine Änderung in `apps/web`). gitleaks und Forgejo-CI: Nachträge
unten.
