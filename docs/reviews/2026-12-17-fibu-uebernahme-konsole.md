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

## Nachtrag 17. Dezember 2026: Bedingungen der Koordination

**Von der Koordination entschieden, Reys Bestätigung steht aus.** Die Koordination hat die
Belegübergabe in drei Phasen mit Quittungsdatei nach dem ersten Push angenommen, mit sieben
Bedingungen. Entwurf, Bedingungen und Begründungen stehen im Hauptbericht (fibu,
`docs/reviews/2026-12-17-fibu-uebernahme.md`, Abschnitt „Nachtrag 17. Dezember 2026“). Hier der
Anteil der Konsole:

- [x] **1. IDs.**
  - Die Konsole prüft vor dem ersten Schreiben alle IDs der Liste, auch im Probelauf. Ein
    Dokument eines anderen Mandanten, eine gleiche Version mit anderem Inhalt oder eine Version
    eines anderen Dokuments brechen ab, ohne Quittung und ohne Überschreiben.
  - Gleiche ID mit gleichem SHA-256 ist „schon da“.
  - Der Abweisungsgrund `ID_VERGEBEN` entfällt.
  - Die Rückfrage zu den UUIDs der GbR-Belege ist mit Entscheidung A beantwortet
    ([Nachtrag 2](#nachtrag-2-17-dezember-2026-entscheidung-a-zu-den-beleg-ids)).
- [x] **2. Quittung.** Je Eintrag nennt sie Version, Dokument, Versionsnummer und SHA-256, auch
      bei abgewiesenen Einträgen, dazu den SHA-256 von `liste.json`.
- [x] **3. Frist.** Die Frist ist nie kürzer als `fristBis` der Liste, wie bisher (`jahreFuer`).
      Den Beginn nach Beleg- oder Buchungsjahr setzt fibu in der Liste.
- [x] **4. Abweisung ohne Gesamtabbruch.** Virenfund, Scanfehler, Größe, fehlende Datei und
      Hash-Abweichung weisen nur den Eintrag ab. Bricht der Lauf aus einem anderen Grund ab
      (Speicher, Datenbank), schreibt die Konsole vorher eine Teilquittung über das Erledigte.
      Die Ausgabe des Befehls nennt jede Abweisung mit Version, Dokument und Grund.
- [x] **5. Keine Benachrichtigung.** Die Ablage schreibt weder `notification` noch
      `mail_outbox`. Auch der Abholjob (`fibu-abholung`, `fibu/ablage.ts`) benachrichtigt nicht,
      und `sharedWithClientAt` löst keinen Job aus (Codesuche).
- [x] **7. Paket außerhalb jedes Repositorys.** Die Operator-Funktion verweigert ein Paket mit
      `.git` im Pfad oder darüber.

Nachweise (Windows 11, eigene Datenbank `fibu-f7-konsole-pg`):

- `uebernahme-db.test.ts`, 7 von 7, zweimal hintereinander. Abgedeckt sind Quittung mit
  vollständigen Abweisungen, keine Benachrichtigung, drei ID-Fälle mit einem sonst ablegbaren
  Eintrag, der ungeschrieben bleibt, Teilquittung nach Ausfall und Paket im Arbeitsbaum.
- Guard `apps/web/src/__tests__/db-fehlerabgleich.test.ts` 4 von 4: Ablehnungen nur über
  `anwendungAbgewiesen`.
- `tsc` in `apps/worker` ohne Befund.
- Formatprobe gegen `paket.ts` von fibu (Hauptbericht).
- Linux-Container und CI: Nachtrag unten.

## Checkliste

- [x] Probelauf schreibt nichts und keine Quittung; prüft Bytes, SHA-256, Scan und Frist.
- [x] Echter Lauf: Dokument mit zwei Versionen unter den IDs der Liste, Versionsnummern 1 und 2,
      Scanstand CLEAN, Frist nie kürzer als die Mindestfrist; Bindung BELEG an Version 2 mit Zweck
      `FIBU_BELEG` und `fibu_angenommen_am`; entfernter Beleg ausgeblendet ohne Bindung; Eingang
      der Mandantin im Portal freigegeben (Zweck `TAXONE_EINGANG`).
- [x] Abgewiesen mit Grund in der Quittung: Virenfund (`SCHADSOFTWARE`), fehlende Datei
      (`DATEI_FEHLT`), abweichende Bytes (`HASH_ABWEICHUNG`), ID eines anderen Mandanten
      (`ID_VERGEBEN`); dabei nichts angelegt. Nachtrag: Eine anders belegte ID bricht jetzt vor
      dem ersten Schreiben ab (unten).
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

## Nachtrag 2, 17. Dezember 2026: Entscheidung A zu den Beleg-IDs

**Von der Koordination entschieden, Reys Bestätigung steht aus.** Die Belege der GbR behalten die
UUIDs des alten fibu. Gehashte Altstände bleiben nur mit ihnen prüfbar (Begründung im
Hauptbericht, Nachtrag 2). Die Bedingungen auf der Seite der Konsole:

- [x] **Vorabprüfung über alle Mandanten und Tenants.**
  - Die Prüfung läuft auf der Owner-Verbindung des Workers (`taxtronik_owner`, BYPASSRLS). Sie
    stellt das selbst fest und bricht sonst ab.
  - Nur gleiche ID mit gleichem SHA-256 beim selben Mandanten gilt als „schon da“; jeder andere
    Treffer bricht vor dem ersten Schreiben ab.
  - Nachweis: Fall „ID in einem anderen Tenant belegt“ (eigener Tenant, Mandant und Dokument).
- [x] **Nur gültige UUIDs.** Kleinbuchstaben, 8-4-4-4-12, nicht die Null-UUID, auch für
      `idNamespace`. Eine andere Kennung weist die Liste ab; umgeformt wird nichts. Nachweis:
      drei Kennungen (Großbuchstaben, Null-UUID, Text).
- [x] **Herkunft.** Die Liste nennt je Eintrag `quelle` und `idHerkunft` (`QUELLSYSTEM` oder
      `UUIDV5`), dazu `idNamespace`. Der Prüfeintrag `fibu.uebernahme.ablegen` je Dokument
      übernimmt die drei Werte. Ein Feld an `document` selbst gibt es nicht; dafür bräuchte es eine
      Migration der Konsole, die dieser Lauf nicht machen durfte (offen).
- [x] **UUIDv5 je Quelle und Bestand:** Namensräume legt fibu fest (Hauptbericht); die Konsole
      prüft nur das Format.

Nachweise:

- `uebernahme-db.test.ts` 9 von 9, zweimal.
- Guard `db-fehlerabgleich.test.ts` 4 von 4.
- Formatprobe mit dem erweiterten Format bestanden.
- `tsc` in `apps/worker` ohne Befund.
- Linux-Container (`node:24.24.0-bookworm`, LF-Export des Baums dieses Commits ohne diese Zeilen):
  - `setup.sh install` und `setup.sh prisma` je Exit 0.
  - `pnpm lint` Exit 0. Die drei Warnungen stehen in Dateien, die dieser Lauf nicht berührt.
  - Prettier über die geänderten Dateien, `fachkatalog:check` (94 Regeln) und `tsc` in
    `apps/worker` ohne Befund.

## Nachtrag 17. Dezember 2026: gitleaks und CI des ersten Pushs

**gitleaks 8.29.0** über `d5bf96d2..ee99e72a` (Klon, weil der Worktree kein `.git`-Verzeichnis
hat): ohne Fund.

**Forgejo-CI zu `ee99e72a`** (AGit-PR TaxTronik/kanzleikonsole#27), gelesen über
`/api/v1/repos/TaxTronik/kanzleikonsole/actions/runs` und `…/runs/<id>/jobs`:

- `build-images` (Lauf 2112): `web` und `worker` grün.
- `ci` (Lauf 2113): alle Jobs grün außer **Unit Tests (ohne DB)**. Dort schlug der Guard
  `apps/web/src/__tests__/db-fehlerabgleich.test.ts` an: `uebernahme-db.test.ts` prüfte eine
  Ablehnung mit `.rejects.toThrow(/Probelauf/)`. DB-Suiten dürfen Ablehnungen nur über
  `dbAbgewiesen`/`anwendungAbgewiesen` prüfen. Ursache: Den Guard prüft die Web-Unit-Suite, nicht
  `pnpm lint`, und lokal lief er nicht mit. Behoben im Folgecommit: Alle Ablehnungen in
  `uebernahme-db.test.ts` laufen über `anwendungAbgewiesen` mit Klasse und Meldung. Der Guard ist
  lokal grün (4 von 4).
- `security` (Lauf 2114): Secret Scan und Dependency Audit grün. **Produktionsimages und
  ClamAV-Engine** ist rot wegen `n8nio/n8n:3.4.5` (CRITICAL mit Fix 2, blockierend 2). Derselbe
  Job ist auf `main` `d5bf96d2` aus demselben Grund rot (Lauf 2109, Job 7711); er hängt nicht an
  dieser Änderung.
