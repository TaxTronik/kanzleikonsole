# F5: Anbindung des Dienstes fibu an die Konsole (16. Dezember 2026)

Auftrag (Meilenstein F5 des Plans zur Ausgliederung von fibu, von Rey freigegeben): Die Konsole
bindet den Dienst fibu (`TaxTronik/fibu`) wie das Tax-CMS an: vendorter Vertrag mit Guard,
Transport-Client, Akteursschicht mit erneuter Anmeldung, Modulschalter mit `FIBU_DEPLOYMENT`,
Referenztabellen, Worker-Job `fibu-abholung` und Betrieb. Dazu ADR 0016, die Anbindungsregeln im
Fachkatalog, dieser Bericht und der CHANGELOG. Nicht Teil von F5: Seiten und Dialoge (F6), die
volle E2E-Suite mit laufendem fibu (F6), die Übernahme der Bestände (F7).

- Ausgangsstand: `forgejo/main` @ `9742e138`, Branch `feat/fibu-anbindung` im Worktree
  `fibu-f2-hilfe-13562f`. Quellen: fibu-`main` @ `4afaaea9` (vendorter Vertrag) und
  `af2e6b7` (Images), Konsole `feat/fibu-modul` @ `76ca3380` (erneute Anmeldung, Kontoart,
  ELSTER-Regel, Zuordnung der Ablageklassen), Tax-CMS-Muster der Konsole.
- Commits (lokal, **nicht gepusht**; Push nur nach Reys ausdrücklichem Ja): `96ed9765`
  (ADR 0016, Vertrag, Client, gemeinsame Vendor-Bibliothek), `b489fbde` (Einbindung in Web und
  Worker), `067e8560` (Betrieb), `3ff121a1` (Akteursschicht, erneute Anmeldung, Abholung,
  ELSTER-Protokoll, vier Regeln), `e1ec0db1` (Zuordnung der übrigen Fachpfade), `8acd737e`
  (CHANGELOG), `9468b4f1` und `a9a24c29` (Restore-Invarianten und ihre Zuordnung), `99a33923`
  (Web-Test der Restore-Abnahme), danach dieser Bericht.
- fibu-Repository (Images): [fibu#6](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/6),
  `163ee17` per Fast-Forward auf `main`, CI-Nachtrag `af2e6b7`; Einzelheiten im
  [Nachtrag F5 der fibu-Checkliste](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md#nachtrag-f5-images-des-workers-und-des-migrationsläufers-16-dezember-2026).
- Datenbanken nur in eigenen Containern (`f5-*`). Dev-Stack (`taxtronik-*`, Projekt `compose`)
  nicht berührt.
- Rechtsquellen nicht neu ergänzt; die zwei Normzitate in `FIBU-ELSTER-USTVA-001` stammen
  unverändert aus dem Quellstand `76ca3380`. Keine Regel freigegeben; kein `reviewer`,
  `reviewed_at` oder `reviewed_content_hash` gesetzt.

## Übernommene Punkte

Aus der [Prüfcheckliste des fibu-Dienstes](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md)
(Abschnitte F0/F1, F2, F3a, F3a-Signatur, eine Quelle, F4 und F5-Images) und dem
[K0-Bericht der Konsole](2026-12-16-konsole-erechnung-elster-namen.md):

- [x] **Zwei inhaltsgleiche Kopien von `akteur-jws.ts`** (fibu, „Offen aus F3a-Signatur“): Die
      Konsole führt jetzt die Tax-CMS-Kopie (`packages/tcms-contract`) und die fibu-Kopie
      (`packages/fibu-contract/src/basis/`, mit eigenem `basis/VENDOR.json`), beide über
      `VENDOR.json` gebunden und von `guard:tcms-contract` bzw. `guard:fibu-contract` geprüft.
- [x] **`FIBU-ELSTER-USTVA-001` übernimmt die Konsole mit der Anbindung** (fibu, „Offen aus diesem
      Lauf“): als ungeprüfter Entwurf im Bereich `fibu-anbindung`, angepasst an die Entscheidung
      mit F3b (fibu hält keine Steuernummer). Damit löst sich auch der Konflikt, dass der Vertrag
      die ID nennt, die bisher in keinem Katalog stand.
- [ ] **Betrieb (F5): Image und Build des Workers, Secrets, Auswahl des Zeitstempeldienstes,
      Rechte der Dateien** (fibu, „Offen aus F4“): Image und Build erledigt (fibu `163ee17`);
      Secrets nur als Dateien mit UID 10002 und Modus 0400, Schlüsselring nie ersetzt, TSA nur
      per https mit Vertrauensanker (`docker-compose.fibu.yml`, `scripts/ops/fibu.sh`). **Offen**
      bleibt die Auswahl des Zeitstempeldienstes (Betriebsentscheidung).
- [ ] **Versiegelung, HMAC-Schlüssel, RFC-3161-Anbieter** (fibu, „Offen aus F2“): Verwaltung des
      Schlüsselrings in der Konsole erledigt (`setup`, `material`, `rotate-siegel` hängt nur an,
      Restore nur mit vollständigem Ring, Ring im verschlüsselten Full-Backup). Offen wie oben:
      Anbieter.
- [ ] **Bezugsarten der Abholung** (fibu, „Offen aus F4“): F3b führt die Ablageklasse ein
      (Migration `20261216240000_abholung_ablageklasse`, noch nicht geschrieben). Der Job ist gegen
      den Entwurf der 14 Klassen gebaut und stellt Dateien bis zum Vendor-Sync zurück (unten).
- [ ] **Stammdaten als Systemakteur abgleichen?** (fibu, „Offen aus F3a“: „entscheidet F5“): In F5
      **nicht entschieden**. Der Systemakteur ruft nur die drei Abhol-Endpunkte; ein Abgleich der
      Stammdaten (Änderung durch Personen ohne fibu-Recht) ist weder gebaut noch verworfen.
      Entscheidung für F6 durch die Hauptsitzung oder Rey.
- [ ] **Größengrenzen an der tatsächlichen Pipeline prüfen** (fibu, „Offen aus F3a“): Der Job weist
      Dateien über 25 MiB endgültig ab; der Client erlaubt bis 64 MiB. **Konflikt:** F4 nennt für
      das Prüfmanifest eine Grenze von 64 MiB („Offen aus F4“); ein Manifest über 25 MiB würde
      endgültig abgewiesen. Nicht still aufgelöst; Entscheidung mit F3b.
- [ ] **Rechte der anfordernden Person bei späterer Ausführung** (fibu, „Offen aus F4“): unverändert
      offen (Dienst).
- [ ] **Vendor-Guard meldet nur lokale Änderungen, nicht neue Stände der Quelle** (fibu, „Offen aus
      diesem Nachtrag“): gilt ebenso für `packages/fibu-contract`; neue Stände kommen nur über
      `scripts/fibu/sync-contract.mjs --commit`.
- [ ] **Bridge-Attrappe, echter Einmalcode, Prüferzugang mit Downloads** (fibu, „In der Konsole oder
      später in der Anbindung“): F6.
- [ ] **Wortlaut des Datenschutzhinweises** (K0, offen): unverändert; das Übermittlungsprotokoll
      dieser Stufe ruft die Bridge noch nicht.
- [ ] **Runner-Kapazität** (fibu und K0): unverändert offen; die Konsole bekommt mit F5 weitere
      Tests in bestehenden Jobs, keinen neuen Job.

Alle übrigen offenen Punkte der fibu-Checkliste (Dienst, Übernahme F7, Shop- und BillBee-Fragen)
und des K0-Berichts bleiben unverändert offen; F5 berührt sie nicht.

## Checkliste F5

### 1. Vendorter Vertrag und Guard

- [x] `packages/fibu-contract` ist die exakte Kopie von `packages/contract/src` aus fibu
      `4afaaea9327660e0cb14be9f9fb4168d16a121c6` ohne Tests (20 Dateien, gelesen nur aus
      Git-Blobs), mit `VENDOR.json`; `guard:fibu-contract` (Tests und Prüfung) läuft in
      `pnpm lint` nach `guard:tcms-contract`.
- [x] Prüfung und Übertragung teilen Tax-CMS und fibu in `scripts/vendor/`; jede Quelle behält
      Paketliste, Sync-Skript und Guard. Der fibu-Sync verlangt `--commit`; Verhalten des
      TCMS-Syncs unverändert (Tests grün).

### 2. Transport-Client

- [x] `packages/fibu-client`: nur Einträge aus `ENDPUNKTE`, Bindung `cli`/`pfg` über den Vertrag,
      Dateiantworten mit Länge und SHA-256, Fehler mit `grund`/`konflikt`, Zeitlimit, Wiederholung
      nur für GET; weder Token noch Schlüssel in Fehlern.

### 3. Akteursschicht (`FIBU-AKTEUR-001`, `FIBU-DIENST-001`)

- [x] `apps/web/src/server/fibu/{dienst,akteur,aktion,seite,zustand,route}.ts` mit den Claims des
      Vertrags; `cli` nur nach `canStaffAccessClientTx`; Rollen und Einzelrechte der Sitzung
      gegen die Datenbank; `rechte` aus `FIBU_BOOK`, `FIBU_POST`, `FIBU_ADMIN`.
- [x] Prüfer-Bestätigung nur bei aktivem Konto, Kontoart `FIBU_AUDITOR`, Modul an und nicht
      anonymisiertem Mandanten (Annahmen aus Vertrag und `76ca3380`; F3b `kern/zugang.ts` lag
      nicht vor). MANDANT wie beim Tax-CMS für Portal-Kontakte.
- [x] Kontoart `staff_user.account_kind` unveränderlich; Prüferkonten ohne Rollen und Rechte
      (Trigger); `staffAuth()` weist Prüferkonten ab.

### 4. Erneute Anmeldung

- [x] `staff_step_up_grant` aus `76ca3380` (Migration, SQL-Quellen, `staff-step-up.ts`,
      `server/auth/step-up*.ts`); die sieben Aktionen kommen aus dem vendorten Vertrag
      (`STP_AKTIONEN`). Die Konsole löst die Bestätigung in der Transaktion der
      Akteursbestätigung ein und schreibt `stp`. Abweichung: `FIBU_AUDITOR_GRANT` nennt laut
      Vertrag zusätzlich `FIBU-AUDITOR-ACCESS-001` (Vertrag gilt).
- [x] Regressionstests aus dem Quellstand übernommen: `staff-step-up-grant.test.ts`,
      `step-up.test.ts`, `with-staff-step-up.test.ts`.

### 5. Modulschalter, Tabellen, Abholung, ELSTER-Protokoll

- [x] Modul `fibu` und `FIBU_DEPLOYMENT` (`managed`, `external`, `disabled`) wie beim Tax-CMS;
      Geheimnisse als Wert oder Datei, nie beides.
- [x] `fibu_document_reference` mit Sperren am gebundenen Dokument für jede Rolle (Löschen, neue
      Version, Umklassifizieren in einen ausgeschlossenen Rahmen, Mandantenwechsel; Fehlerart
      `FIBU_DOCUMENT_LOCKED`); `fibu_systemakteur` und `fibu_abholung` nur für den Owner.
- [x] Job `fibu-abholung` (`FIBU-NACHWEIS-001`): Ablage wie ein Upload (ClamAV, GOBD, Frist je
      Ablageklasse, Object-Lock, Speicherjournal), Bindung, Bestätigung mit SHA-256 als
      Systemakteur; idempotent über die Abhol-ID mit Advisory-Lock; unbekannte Klasse wird
      zurückgestellt, Virenfund und Abweichungen endgültig abgewiesen.
- [x] ELSTER-Übermittlungsprotokoll (`FIBU-ELSTER-USTVA-001`): Momentaufnahme unveränderlich,
      Ergebnisse nur anfügend, Prüfeintrag in derselben Transaktion (Entscheidung mit F3b, in
      ADR 0016 vermerkt).
- [x] Restore-Invarianten um die neuen Tabellen erweitert (35 → 41) in `restore-security.ts` und
      `scripts/restore-selftest.sh`, mit Gegenproben im Test (gefunden bei der Abnahme, nicht im
      Auftrag genannt; Vorbild: die Tax-CMS-Tabellen stehen dort).

### 6. Betrieb

- [x] `docker-compose.fibu.yml` und `docker-compose.fibu-anbindung.yml`: eigene interne Netze
      (`fibu-backend`, `fibu-frontend`), Ausgang nur für fibu-worker (`fibu-egress`); fibu erreicht
      weder Konsole-DB noch S3, Redis, n8n oder die App. Worker wie im Image: UID 10002, kein
      Healthcheck, `read_only`, tmpfs `/tmp`, `cap_drop: ALL`.
- [x] `./taxtronik fibu setup|status|rotate-token|rotate-key|rotate-siegel|material|backup|restore|disable`
      und doctor-Prüfungen; Sicherung und Wiederherstellung samt Siegel-Gate dokumentiert
      (`docs/operations/fibu-betrieb.md`, `secret-rotation.md`, `disaster-recovery.md`).
- [x] `fibu-release.env` mit `verify-fibu-pins.sh` in `release.yml`: alle Pins oder keiner; ohne
      API-Pin (vor F3b) bricht jede Stelle mit Hinweis ab.
- [x] API (F3b) bestätigt durch die Hauptsitzung: liest nur `FIBU_SERVICE_TOKENS_DATEI` und
      `FIBU_ACTOR_PUBLIC_KEYS_DATEI`, Port 3300, `/app/healthcheck.mjs`, UID 10003.

### 7. ADR, Fachkatalog, Bericht, CHANGELOG

- [x] ADR 0016 ersetzt ADR 0015 (nur auf `feat/fibu-modul`) und gibt Reys Entscheidung wieder,
      fibu wie Tax-CMS und Signal auszugliedern (festgehalten in ADR 0001 des fibu-Repositorys).
- [x] Fachkatalog: `FIBU-AKTEUR-001`, `FIBU-DIENST-001`, `FIBU-NACHWEIS-001`,
      `FIBU-ELSTER-USTVA-001` als ungeprüfte Entwürfe; `SCOPE.md` (94 aktive Regeln, Zeile
      „außerhalb Produkt“ angepasst), `pfade.json` (Präfixe `apps/web/src/server/fibu/`,
      `apps/worker/src/fibu/`, `apps/worker/src/jobs/fibu-` und fünf Dateien), Ausnahme
      `FK-EXC-20261216-120` nur für Betrieb und Build.
- [x] CHANGELOG unter `[Unreleased]` (Hinzugefügt, Geändert, Sicherheit).

## Konflikte und Annahmen (gemeldet, nicht still aufgelöst)

- **Grenze 25 MiB gegen 64 MiB** beim Prüfmanifest (oben).
- **Betriebsart PRODUCTION:** Der Vertrag kennt nur VALIDATE und TEST; das Protokoll spiegelt die
  fibu-Datenbank (drei Werte, PRODUCTION per CHECK gesperrt).
- **Transferkennung genau bei TRANSMITTED:** Annahme, dass ELSTER bei Erfolg immer ein
  Transferticket liefert; fachlich zu bestätigen.
- **Prüfer-Bedingungen** ohne F3b `kern/zugang.ts` abgeleitet; Abgleich mit F3b offen.
- **Token-Format, `Authorization: Bearer`, Pfadsegmente, base64url in `x-fibu-datei`**: nicht im
  Vertrag festgelegt; vom Client nach dem Tax-CMS angenommen, Abgleich mit F3b offen.
- **Dateiregeln des Images** in fibu sind eine angepasste Kopie der Tax-CMS-Regeln, weil tcms
  Regeln und Werte nicht trennt (fibu-Checkliste, Nachtrag F5).

## Offen aus F5

- [ ] **Vertragstest gegen einen echten fibu-Dienst:** Es gibt noch kein api-Image und keine API
      auf fibu-`main` (F3b). Bis dahin nur gegen einen lokal gebauten Stand; im Auftrag verlangt,
      in F5 **nicht ausgeführt**.
- [ ] **api-Ziel im fibu-Dockerfile** nach dem Merge von F3b (ich führe das Dockerfile), danach
      `FIBU_RELEASE_API_DIGEST`.
- [ ] **Vendor-Sync nach F3b:** Ablageklasse (14 Werte) und geänderte `ENDPUNKTE`; anzupassen sind
      `apps/worker/src/fibu/ablageklasse.ts` (Entwurfsliste durch das Enum des Vertrags
      ersetzen), `apps/worker/src/__tests__/fibu-ablageklasse.test.ts` und
      `apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts`. Liefert fibu das Feld vor dem
      Sync, weist der strenge Client den Abruf ab: Konsole und fibu gemeinsam ausrollen.
- [ ] **`verify:schema-drift` nicht lokal gelaufen:** Prisma verlangt für `migrate reset` durch
      KI-Werkzeuge die Zustimmung des Nutzers; nicht umgangen. Ersatz unten (`migrate diff`). Der
      echte Lauf folgt in der Forgejo-CI.
- [ ] **Push, Pull-Request und Forgejo-CI:** erst nach Reys Ja.
- [ ] **Kein Endpunkt zum Abweisen einer Abholung** im Vertrag: zurückgestellte und abgewiesene
      Einträge bleiben bei fibu gelistet und können das Limit von 50 belegen (F3b/F4).
- [ ] **Ablageweg doppelt:** Der Worker baut den Upload-Weg der Web-App mit denselben Bausteinen
      nach (`storage-intent`, Dokument und Version). Ob er in ein gemeinsames Paket wandert, ist
      eine Architekturentscheidung (Rey).
- [ ] **F6:** Seiten, Navigation (`OHNE_NAVIGATION` entfernen), Bestätigungsdialog, Umleitung von
      Prüferkonten im Staff-Layout, Anlegen von Prüferkonten, Dateiantworten der Routen,
      Vorprüfungen der Web-App beim Löschen, Umklassifizieren und Versionieren gebundener
      Dokumente (die Versions-Route bildet `FIBU_DOCUMENT_LOCKED` noch nicht auf 409 ab), Portal-
      Postfach (Nachrichten werden bis dahin zurückgestellt), `checkFibu` in `/api/health`.
- [ ] **Prüferkonten in Personenlisten:** aktive `staff_user`-Zeilen erscheinen in Listen,
      Zuständigkeiten und Empfängern; vor F6 zu klären.
- [ ] **Fachfragen:** anonymisierter Mandant sperrt `cli` bei Kanzleipersonen nicht (wie Tax-CMS);
      Anonymisierung berührt die Momentaufnahme der Steuernummer nicht; Fristen je Ablageklasse.
- [ ] **Betrieb:** kein Lebenszeichen des Workers (CLI erkennt nur Abstürze); `fibu-egress` ohne
      Begrenzung; DB-URLs als Datei (Änderung in tcms und fibu); Initialsetup fragt fibu nicht ab;
      Kapazitätsprüfung von `backup-full` rechnet die fibu-DB nicht mit; nach einem Restore ist
      nicht geprüft, ob eine erneut angebotene, schon übernommene Abholung an ihrer Referenz
      erkannt wird (die Bindung ist eindeutig je Abhol-ID, ein Test dafür fehlt).
- [ ] **Windows-Checkouts:** `guard:fibu-contract` wird wie `guard:tcms-contract` rot, wenn Git
      Zeilenenden umschreibt; optional `.gitattributes` für die vendorten Pakete.
- [ ] **Typen:** Das Register von fibu liefert Schemas nur als `z.ZodType`, `daten` ist `unknown`
      (Änderung im fibu-Repository).
- [ ] **Node-Pin** der Images 24.22.3 gegen `.nvmrc` 24.24.0, gemeinsam für Konsole, Tax-CMS und
      fibu zu entscheiden (fibu-Checkliste, Nachtrag F5).

## Nachweise

Geprüft in zwei Läufen im Linux-Container `node:24.24.0-bookworm` auf dem LF-Export
(`git archive` mit `core.eol=lf`) und gegen ein eigenes PostgreSQL 18 (`f5-k-pg`, Image wie im
CI-Job `db`, ohne Host-Port). Lauf 1 auf `8acd737e`, Lauf 2 auf `a9a24c29` (mit
Restore-Invarianten). `99a33923` ändert danach nur den Web-Test der Restore-Abnahme.

- **Frische Installation (Lauf 1 und 2):** `node_modules` fehlte, Store 0 Einträge,
  `pnpm install --frozen-lockfile --prod=false --store-dir <leer>` ohne `--ignore-scripts`:
  Exit 0. Neue Abhängigkeiten gibt es nur als Workspace-Pakete (`@taxtronik/fibu-contract`,
  `@taxtronik/fibu-client`); kein neues externes Paket, keine neue Hook-Entscheidung.
  `pnpm guard:supply-chain` Exit 0.
- **Qualität (Lauf 1 und 2):** `guard:paranoid-e2e`, `format:check`, `docs:check`,
  `fachkatalog:check` (94 Regeln), Zeilenenden der Migrationen, Ledger-Test, **`pnpm lint`**
  (mit `guard:tcms-contract`, `guard:fibu-contract`, `guard:taxone-vendor`, `guard:demo-namen`
  und Komplexität): alle Exit 0.
- **`pnpm typecheck` (Lauf 1):** Exit 0.
- **Unit-Tests (Lauf 1, turbo ohne `@taxtronik/db`, 17 von 17 Tasks):** web 759 Dateien,
  7.086 bestanden, 50 übersprungen; worker 62/613; config 12/190 (davon `env-fibu` 14);
  fibu-client 2/37; tcms-client 5/57; evidence 21/160; mail 22/182; crypto 235; storage 105;
  tax 211; http-utils 162; n8n-shared 80; rss 57; risk-layer 45; gwg 41; elster 13.
- **Ops (Lauf 1):** ops-lib 155, ops-sessions, ci-apt, ops-tcms 46, redteam-ops-tcms 5,
  rt3d 3, verify-tcms-pins 3, **ops-fibu 30, redteam-ops-fibu 6, verify-fibu-pins 3**: alle
  Exit 0. shellcheck 0.9.0 (Debian, wie der CI-Schritt über apt) über `taxtronik`,
  `scripts/*.sh`, `scripts/ops/*.sh`, `infra/scripts/*.sh`, `scripts/release/*.sh`: ohne Befund.
  Compose-Tests auf dem Host mit echtem `docker compose config`: fibu 10/10, tcms 8/8,
  n8n-runner 7/7.
- **Datenbank (Lauf 2, frische DB, Ablauf wie Job `db`):** Bootstrap, `db:migrate:deploy`
  zweimal, Ledger, GwG-Invarianten (3 Dateien), `db:sql:check` (666 kanonische Quellen),
  `@taxtronik/db` 115 Dateien/1.019 Tests (darunter `staff-step-up-grant`, `staff-account-kind`,
  `fibu-document-reference`, `elster-uebermittlung`, `rls-cross-tenant` und
  `restore-security` mit den neuen Gegenproben), web `test:db` 40/334 (darunter
  `akteur-db.test.ts`), evidence 3/48, worker 32/141 (darunter `fibu-abholung-db.test.ts`),
  mail 1/3, `verify:rls` (158 Tabellen), `verify:fk-indexes` (379 Fremdschlüssel),
  `verify:chain`: alle Exit 0. Ersatz für den Drift-Check:
  `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`
  gegen die migrierte DB: Exit 0 (kein Unterschied).
- **Lauf 1, Datenbankteil (nicht gewertet):** web- und evidence-`test:db` sowie `verify:chain` rot,
  weil mein Skript `CI=1` statt `CI=true` setzte (der Tickets-Test verlangt genau `true`) und
  `EVIDENCE_DB_ADMIN_URL` fehlte (Fixtures brauchen den Tabellen-Owner). In Lauf 2 mit der
  Umgebung des CI-Jobs grün.
- **Restore-Abnahme:** Lauf 2 fand im Web-Test `backup/__tests__/restore-security.test.ts` die fest
  erwartete Zahl 35; nach `99a33923` (41 Invarianten, Liste der fibu-Sperren) auf dem Host
  2 Dateien/40 Tests grün (mit `audit-label-coverage.test.ts` für die neuen Audit-Bezeichnungen).
  `scripts/restore-selftest.sh` selbst lief nicht (Job `restore` der CI); geprüft sind der
  Gleichlauf beider Listen und shellcheck.
- **Diff-Gate** auf dem Host gegen `9742e138` als PR- und als Push-Basis: „66
  Fachpfad-Änderungen konkret zugeordnet“.
- **Agentenläufe während der Umsetzung (Windows und Container, Einzelnachweise):** Vendor-Guard
  10/10 und Mutationsproben (Vertrag), Red-Team-Fälle der Akteursschicht (20 Tests gegen
  PostgreSQL), Job `fibu-abholung` 13 Fälle zweimal gegen einen nachgebildeten Dienst mit dem
  echten Client, Gegenproben in Ops und Compose (7 Regel- und 2 Compose-Mutationen).
- **Nicht gelaufen:** `verify:schema-drift` (oben), E2E (F6), Vertragstest gegen einen echten
  fibu-Dienst (F3b), Jobs `restore`, `upgrade-path`, `e-rechnung`, `deploy-readiness`,
  `security.yml` und `build-images.yml` (erst mit Push und Forgejo-CI).
