# fibu-Übernahme (F7), Anteil der Konsole, am 17. Dezember 2026

Prüfcheckliste des Konsole-Anteils am Meilenstein F7 der Ausgliederung von fibu (ADR 0016): die
Operator-Funktion, die die Dateien eines Übernahmepakets von fibu als Dokumente ablegt. Der
Hauptbericht liegt im fibu-Repository (`docs/reviews/2026-12-17-fibu-uebernahme.md`, Branch
`f7-migration`); dort stehen Ablauf, Entscheidungen, Konflikte und die Übernahme selbst.

_Nachtrag 18. Dezember 2026:_ Die Übernahme entfällt ganz (Entscheidung 18.12.2026); F7 entfernt
die Operator-Funktion. Siehe [Abschluss F8, Entscheidungen 18. Dezember 2026](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026).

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
  - Die Rückfrage zu den UUIDs der Belege aus dem alten fibu ist mit Entscheidung A beantwortet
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
      Nachtrag 18.12.2026: entfällt, siehe [Übernahme entfällt](#nachtrag-18-dezember-2026-übernahme-entfällt-werkzeug-entfernt).
- [ ] Bezeichnung der Aktion `fibu.uebernahme.ablegen` in `apps/web/src/server/audit/labels.ts`
      (in diesem Lauf nicht geändert).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-23).
      Nachtrag 18.12.2026: Bezeichnung wieder entfernt, siehe [Übernahme entfällt](#nachtrag-18-dezember-2026-übernahme-entfällt-werkzeug-entfernt).
- [ ] Formate von Liste und Quittung ohne gemeinsamen Code (fibu `paket.ts`, hier `paket.ts`);
      Vorschlag: mit dem Vertrag vendoren.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-24).
      Nachtrag 18.12.2026: entfällt, siehe [Übernahme entfällt](#nachtrag-18-dezember-2026-übernahme-entfällt-werkzeug-entfernt).
- [ ] Lauf gegen einen echten Speicher mit Object Lock und ClamAV (die DB-Suite nutzt eine
      Attrappe des Object Stores); Lauf auf einer Kopie echter Daten nur mit Reys Freigabe.
      Nachtrag 18.12.2026: entfällt, siehe [Übernahme entfällt](#nachtrag-18-dezember-2026-übernahme-entfällt-werkzeug-entfernt).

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

**Von der Koordination entschieden, Reys Bestätigung steht aus.** Die Belege aus dem alten fibu
behalten dessen UUIDs. _Nachtrag 18.12.2026: Die Bestätigung entfällt; siehe
[Abschluss F8, Entscheidungen 18. Dezember 2026](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026)._ Gehashte Altstände bleiben nur mit ihnen prüfbar (Begründung im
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

## Nachtrag 3, 17. Dezember 2026: Dokumentanlage über den gemeinsamen Weg

Auftrag der Koordination nach dem Fast-Forward von `61a91a8a` („ohne Redundanz“, Rey): Die
Operator-Funktion legte Dokument und Versionen am gemeinsamen Weg vorbei an.

- [x] **Eine Quelle für die Felder einer Version.**
  - `packages/db/src/journaled-upload.ts` baut die Felder einer Version an einer Stelle
    (`versionsDaten`).
  - `createDocumentWithVersion` nimmt neu eine vorgegebene `versionId`; die Dokument-ID kommt
    wie bisher über `documentData.id`.
  - Neu `createDocumentVersion` für Folgeversionen eines bestehenden Dokuments, mit denselben
    Feldern.
  - Ohne die neuen Angaben schreibt die Funktion dieselben Daten wie bisher: Der bestehende
    Test mit genauem Abgleich der Felder ist unverändert grün, die Aufrufer sind unverändert.
- [x] **`ablegen.ts` läuft darüber.** Das erste Dokument entsteht über `createDocumentWithVersion`
      mit den IDs der Liste, jede weitere Version über `createDocumentVersion`. Eine erste Version
      mit einer anderen Nummer als 1 bricht ab. Einziger Unterschied zur früheren eigenen Anlage:
      `scanCompletedAt` ist der Zeitpunkt des Commits wie bei allen Uploads, nicht der Beginn des
      Laufs.
- [x] **Regeln:** DOC-OBJECT-LOCK-001 (gemeinsamer Weg auch für die Übernahme, vorgegebene IDs,
      Folgeversionen) und FIBU-NACHWEIS-001 (Abweichung entfällt).

Nachweise (Windows 11, eigene Datenbank `fibu-f7-konsole-pg`):

- `journaled-upload-core.test.ts`: 15 von 15. Neu sind vorgegebene IDs und die Folgeversion mit
  genauem Feldabgleich.
- `uebernahme-db.test.ts` und `fibu-abholung-db.test.ts` (der andere Aufrufer im Worker): 25 von
  25, zweimal.
- Web-Tests der Upload-Wege: 9 Dateien, 116 Tests. Darunter `journaled-upload.test.ts`,
  `commit-journal.test.ts`, die Commit-Route des Personals sowie Wissens-, Portal- und
  Tax-CMS-Anlagen.
- `tsc` in `apps/worker` und `packages/db` ohne Befund.
- Linux-Container und CI: unten.

Offen bleibt die zweite Redundanz: die Formate von Liste und Quittung in beiden `paket.ts`. Die
Schemas liegen jetzt im fibu-Vertrag (`@fibu/contract/uebernahme`, fibu-PR zu Nachtrag 4 des
Hauptberichts). Die Konsole übernimmt sie erst mit dem nächsten Vendoring des Vertrags, nach dem
Konsole-PR von F6; Meldung der Koordination abwarten. (Stand vor Nachtrag 4; erledigt mit
[Nachtrag 4](#nachtrag-4-17-dezember-2026-liste-und-quittung-nach-dem-vertrag)).

## Nachtrag 17. Dezember 2026: CI zu `61a91a8a`

Gelesen über die Forgejo-API (`/actions/runs`, `/actions/runs/<id>/jobs`):

- **PR-Läufe** (TaxTronik/kanzleikonsole#27):
  - 2119 `build-images`: `web` und `worker` grün.
  - 2120 `ci`: alle 13 Jobs grün; im Job „Migrations, RLS, Drift“ lief `uebernahme-db.test.ts`
    mit 9 von 9.
  - 2121 `security`: Secret Scan und Dependency Audit grün. „Produktionsimages und ClamAV-Engine“
    ist rot nur wegen `n8nio/n8n:3.4.5` (CRITICAL mit Fix 2, blockierend 2), wie auf `main`
    `d5bf96d2` (Lauf 2109).
- **main-Läufe** (Push von `61a91a8a`):
  - 2130 `build-images`: grün.
  - 2131 `ci`: alle Jobs grün außer **E2E Paranoid**. Dort lief kein Test: Der Service-Container
    `redis` meldete „not healthy“, der Job brach beim Aufbau der Services ab (Host-Netz,
    gleichzeitig laufende Jobs; Log Job 7841, 23 Zeilen). Derselbe Job war im PR-Lauf 2120
    grün. Ein erneuter Lauf ist offen; ein Rerun über die API ist ohne Zugangsdaten nicht möglich.
  - `uebernahme-db.test.ts` 9 von 9 im Job „Migrations, RLS, Drift“.
  - 2132 `security`: wie 2121, rot nur durch n8n 3.4.5.
- **Linux-Container zu Nachtrag 3** (LF-Export des Baums dieses Commits ohne die CI-Zeilen):
  - `setup.sh install` und `setup.sh prisma` je Exit 0.
  - `pnpm lint` Exit 0; drei Warnungen in Dateien, die dieser Lauf nicht berührt.
  - Prettier über die geänderten Dateien, `fachkatalog:check` (94) und `tsc` in `apps/worker`
    ohne Befund.

## Nachtrag 17. Dezember 2026: CI des ersten Pushs zu Nachtrag 3 (`6cfa9ece`, PR #29)

- 2133 `build-images`: grün.
- 2134 `ci`: grün bis auf zwei Jobs, beide ohne Bezug zum geänderten Pfad.
  - **Backup→Restore Roundtrip:** Der Service-Container `postgres` meldete „not healthy“; kein
    Test lief (Host-Netz, gleichzeitig laufende Jobs).
  - **E2E Paranoid:** 253 bestanden, 4 nicht gelaufen, 1 rot: `06-actions.spec.ts:548` („Add a
    phone note on client detail“). Die Telefonnotiz war nach 10 s nicht sichtbar; Playwright
    wiederholt nicht (`retries: 0`). Telefonnotizen laufen nicht über `createDocumentWithVersion`
    oder `ablegen.ts`. Im Log steht kein Serverfehler. Derselbe Test war in Lauf 2120 grün.
  - Zur gleichen Zeit scheiterte E2E einer anderen Sitzung (`c7c936e3`, Lauf 2137) am
    Service-Container `redis`. Die Runner waren ausgelastet.
- 2135 `security`: rot nur durch n8n 3.4.5, wie auf `main`.
- Dieser Nachtrag geht mit einem neuen Push hinaus; dessen Läufe meldet der Bericht an die
  Koordination.

## Nachtrag 17. Dezember 2026: Bezeichnung der Aktion (aus F6)

- [x] Offener Punkt [„Bezeichnung der Aktion `fibu.uebernahme.ablegen`“](#offen): Die Aktion
      heißt in `apps/web/src/server/audit/labels.ts` „Dokument aus der Übernahme von fibu
      abgelegt“. `audit-label-coverage.test.ts` prüft jetzt auch die fibu-Aktionen des Workers,
      die der Scan der Web-App nicht sieht (4/4 grün; Gegenprobe ohne die Bezeichnung rot).
      Umgesetzt im F6-Branch nach dem Rebase auf `61a91a8a`
      ([Prüfbericht F6](2026-12-17-fibu-oberflaeche.md#nachtrag-rebase-auf-main-mit-f7-17-dezember-2026)).

## Nachtrag 4, 17. Dezember 2026: Liste und Quittung nach dem Vertrag

Auftrag der Koordination nach dem Fast-Forward von F6 (`21882587`; Vertrag aus fibu `8e6d075`
vendort, Einstieg `@taxtronik/fibu-contract/uebernahme`): die zweite Redundanz entfernen.

- [x] **`paket.ts` ohne eigene Formprüfungen.**
  - Die Liste liest `liesPaketListe` mit `UebernahmeListeSchema`. Die Quittung prüft
    `schreibeQuittung` vor dem Schreiben mit `UebernahmeQuittungSchema`, dem Schema, mit dem fibu
    sie liest.
  - Typen und Formate (`PaketDatei`, `PaketListe`, `Quittung`, Gründe, Klassen, Zwecke) kommen
    aus dem Vertrag.
  - Befunde kommen als `PaketFehler` mit Fundstelle (etwa `liste.json: dateien[0].id: keine UUID
im Format der Konsole`).
  - In der Konsole bleiben das Lesen der Bytes gegen SHA-256 und Größe, der Ort des Pakets und das
    Schreiben der Quittung.
- [x] **Nicht neu vendort:** Die Kopie stammt von F6 aus fibu `8e6d075` und ist inhaltlich gleich
      mit `packages/contract/src/uebernahme.ts` dort; nur die Zeilenenden unterscheiden sich.
- [x] **Abweichung zur bisherigen eigenen Prüfung:** Das Schema verlangt Zeitpunkte als ISO-Text
      (`fristBis`, `entferntAm`, `erstellt`, `am`) und kennt keine unbekannten Felder (`strict`).
      Die bisherige Prüfung nahm jedes von `Date.parse` lesbare Datum an und ignorierte Zusatzfelder.
      fibu schreibt nur ISO-Text, also hat das keine Wirkung auf echte Pakete.
- [x] **Regel und Changelog:** FIBU-NACHWEIS-001 (Abweichung „ohne gemeinsamen Code“ entfällt),
      CHANGELOG-Eintrag F7 ergänzt.
- [x] **Guard des Systemakteurs** (`apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts`):
  - Er beschränkt Importe von `@taxtronik/fibu-client` und `@taxtronik/fibu-contract` auf die
    Stellen, die fibu rufen dürfen.
  - Neu ausgenommen ist genau der Einstieg `@taxtronik/fibu-contract/uebernahme` (nur Schemas, kein
    Client, keine Endpunkte), nicht die Datei: Ein anderer Import des Vertrags in `paket.ts`
    bliebe ein Verstoß.
  - Zwei neue Proben: der Einstieg ist zulässig, ein ähnlicher Pfad (`/uebernahme-x`) nicht. Der
    Wurzel-Import `@taxtronik/fibu-contract` bleibt verboten (bestehende Probe).
  - Muster: `@taxtronik\/fibu-contract(?!\/uebernahme(?![\w/-]))`. Die Koordination schlug
    `(?!\/uebernahme['"])` vor; das träfe auch den Kommentar in `paket.ts`, der den Einstieg in
    Backticks nennt. Der Lookahead verlangt deshalb nur, dass kein weiteres Namenszeichen folgt.
  - Gefunden hat das der erste CI-Lauf (unten). Lokal lief vorher nur die Datenbank-Suite, nicht
    die ganze Unit-Suite des Workers.

Nachweise (Windows 11, eigene Datenbank `fibu-f7-konsole-pg` neu aufgesetzt: `01_bootstrap.sql`,
`pnpm db:migrate:deploy` mit 300 Migrationen, Ledger-Gate OK):

- `uebernahme-db.test.ts` und `fibu-abholung-db.test.ts` 26 von 26, zweimal.
- Neu im Test: Die geschriebene Quittung besteht `UebernahmeQuittungSchema`, und ein unbekanntes
  Feld in der Liste wird abgewiesen.
- Guard `db-fehlerabgleich.test.ts` 4 von 4, `tsc` in `apps/worker` ohne Befund.
- Unit-Suite des Workers ohne Datenbank (Umgebung wie CI): 64 Dateien, 618 Tests, unter Windows
  und im Linux-Container (`pnpm --filter @taxtronik/worker test`, Baum dieses Commits ohne diese
  Zeilen).
- Linux-Container (`node:24.24.0-bookworm`, LF-Export des Baums dieses Commits ohne diese Zeilen):
  - `setup.sh install` und `setup.sh prisma` je Exit 0.
  - `pnpm lint` Exit 0. Die zwei Warnungen stehen in Dateien, die dieser Lauf nicht berührt.
  - Prettier über die geänderten Dateien, `fachkatalog:check` (94) und `tsc` in `apps/worker`
    ohne Befund.
- CI des ersten Pushs (`658d91c7`):
  - Lauf 2159 grün.
  - Lauf 2160 rot in „Unit Tests (ohne DB)“ (Guard oben, behoben) und in „E2E Paranoid“. Bei E2E
    lief kein Test: Der Service-Container `redis` meldete „not healthy“, wie zuvor auf `main`.
  - Lauf 2161 rot nur durch n8n 3.4.5.
  - Die Läufe des neuen Pushs meldet der Bericht an die Koordination.

Damit ist auch der offene Punkt „Konsole-Seite“ in Nachtrag 4 des Hauptberichts (fibu) erledigt;
dort steht das erst mit dem nächsten Bericht-Commit in fibu.

## Nachtrag 18. Dezember 2026: Übernahme entfällt, Werkzeug entfernt

Übernahme entfällt (18.12.2026), Werkzeug entfernt in der Konsole auf Branch
`claude/fibu-uebernahme-entfernen` (von `main` `92fbe1de`). Rey hat entschieden, keine Altbestände
zu übernehmen; die Arbeit geht ohne Altdaten weiter. Auftrag der Koordination: das Werkzeug in der
Konsole und in fibu entfernen, die Konsole zuerst, weil sie den Vertrag vendort. Der Bericht oben
bleibt als Historie stehen.

- [x] **Operator-Funktion entfernt:** `apps/worker/src/fibu/uebernahme/` mit `paket.ts`,
      `ablegen.ts`, `cli.ts` und der DB-Suite `uebernahme-db.test.ts`. Ein Skript, einen CI-Schritt
      oder eine Betriebsdoku gab es dafür nicht. Eine Suche nach `uebernahme` im Baum ohne
      Berichte findet danach nur noch den vendorten Vertrag, den Nachtrag in FIBU-NACHWEIS-001,
      die Entwicklerdoku und den Changelog.
      Nachweis: `tsc` in `apps/worker` ohne Befund; Unit-Suite des Workers ohne Datenbank
      64 Dateien, 618 Tests.
- [x] **Keine Nutzung von `@taxtronik/fibu-contract/uebernahme` mehr.** Der Guard des
      Systemakteurs (`fibu-systemakteur-guard.test.ts`) hat wieder das Muster von vor F7
      (`@taxtronik\/fibu-client|@taxtronik\/fibu-contract`) und verbietet damit jeden Import des
      Vertrags außerhalb der bekannten Stellen des Workers. Neue Probe: Auch der Unterpfad
      `/uebernahme` gilt als Verstoß.
      Nachweis: 3 von 3. Gegenprobe mit dem Muster samt Ausnahme: der Probentest rot (1 von 3),
      danach Datei wiederhergestellt und mit `cmp` verglichen.
- [x] **Audit-Bezeichnung** `fibu.uebernahme.ablegen` aus `apps/web/src/server/audit/labels.ts`
      und aus der Liste der Worker-Aktionen in `audit-label-coverage.test.ts` entfernt.
      Prüfeinträge mit dieser Aktion entstanden nach den Berichten nur in Wegwerf-Datenbanken
      (DB-Suite; die Probe mit `--probelauf` schreibt nichts). Gäbe es doch einen, zeigten die
      freundlichen Ansichten den Schlüssel statt des Textes.
      Nachweis: `audit-label-coverage.test.ts` 4 von 4.
- [x] **Bleibt, wie beauftragt:** `createDocumentWithVersion` mit optional vorgegebenen IDs und
      `createDocumentVersion` in `packages/db/src/journaled-upload.ts`, beide über `versionsDaten`.
      **Befund:** Vorgegebene IDs und `createDocumentVersion` haben jetzt keinen Aufrufer außer
      `journaled-upload-core.test.ts`. Keiner der neun übrigen Aufrufer von
      `createDocumentWithVersion` gibt eine ID vor. Der Kommentar zu `versionId` und ein Testname
      nennen die Übernahme nicht mehr.
      Nachweis: `journaled-upload-core.test.ts` 15 von 15.
- [x] **Migrationen der Konsole:** keine betroffen, kein Rückbau. F7 legte in der Konsole weder
      Tabelle noch Spalte an: Die vier Commits `ee99e72a`, `61a91a8a`, `2b983f38` und `81a943f9`
      ändern nichts unter `packages/db/prisma`.
- [x] **Regeln:**
  - FIBU-NACHWEIS-001: Der Abschnitt zur Übernahme ist durch einen datierten Nachtrag ersetzt.
    Code- und Testverweise, Abweichung, Prüffrage und Nachweis der Übernahme sind gestrichen.
  - DOC-OBJECT-LOCK-001: Die Übernahme ist als Aufrufer gestrichen.
  - Beide bleiben ungeprüfte Entwürfe, ohne Freigabefelder. Katalogindizes neu erzeugt,
    `fachkatalog:check` 94 Regeln.
- [x] **Doku und Changelog:** In `docs/development/fibu-anbindung.md` steht der Einstieg
      `./uebernahme` nur noch als Teil des vendorten Stands. CHANGELOG: Eintrag unter
      `[Unreleased]` → „Geändert“, Hinweis am Eintrag zu F7.
- [ ] **Vendorter Vertrag:** `packages/fibu-contract/src/uebernahme.ts` und der Export
      `./uebernahme` bleiben, bis F6 den Vertrag aus einem fibu-Stand ohne den Einstieg neu
      vendort. Das Vendoring macht F6. Offen bis dahin.
- [ ] **fibu-Seite:** `packages/migration`, der Vertragseintrag und der Rückbau der Tabelle
      folgen in einem eigenen PR in fibu, sobald dieses auf `main` ist.

Die offenen Punkte aus F7 (Abschnitt „Offen“ oben) entfallen alle; dort stehen datierte Zeilen.
Im [Abschluss F8](2026-12-17-fibu-abschluss.md) entfallen damit K-R16, K-T02, K-T04 und K-T05
sowie die Teile von K-T01 (Fragen aus dem Paket) und K-T03 (Paket, Ablage, Quittung), die die
Übernahme betreffen. Den Abschlussbericht ändert dieser Lauf nicht, weil F8 ihn gleichzeitig
bearbeitet; die Koordination ist informiert.

Nachweise (Baum `338743fa`, der Commit ohne diese Zeilen):

- Windows 11:
  - `fibu-systemakteur-guard.test.ts` 3 von 3, `audit-label-coverage.test.ts` 4 von 4,
    `journaled-upload-core.test.ts` 15 von 15.
  - `tsc` in `apps/worker` ohne Befund.
  - Unit-Suite des Workers ohne Datenbank (Umgebung wie CI, Dienste auf ungenutzten Ports):
    64 Dateien, 618 Tests.
- Linux-Container `node:24.24.0-bookworm` (LF-Export des Baums):
  - `setup.sh install` und `setup.sh prisma` je Exit 0.
  - `pnpm lint` Exit 0. Die zwei Warnungen stehen in Dateien, die dieser Lauf nicht berührt.
  - Prettier über die geänderten Dateien, `fachkatalog:check` (94 Regeln) und `tsc` in
    `apps/worker` ohne Befund.
  - Unit-Suite des Workers: 64 Dateien, 618 Tests. Ein erster Lauf war rot (7 Dateien), weil
    mein Skript eine Umgebungsdatei mit Windows-Zeilenenden einlas. Mit den Werten als
    `export` wie im bisherigen Rezept ist er grün.
- `fachkatalog:diff` gegen PR- und Branch-Basis (beide `92fbe1de`): 6 Fachpfad-Änderungen
  konkret zugeordnet.
- DB-Suiten liefen lokal nicht: Die entfernte `uebernahme-db.test.ts` war die einzige betroffene.
  Die übrigen prüft die CI.
- CI: im Bericht an die Koordination; der Nachtrag folgt nach dem Fast-Forward.
