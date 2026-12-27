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
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-05).
- [ ] **Stammdaten als Systemakteur abgleichen?** (fibu, „Offen aus F3a“: „entscheidet F5“): In F5
      **nicht entschieden**. Der Systemakteur ruft nur die drei Abhol-Endpunkte; ein Abgleich der
      Stammdaten (Änderung durch Personen ohne fibu-Recht) ist weder gebaut noch verworfen.
      Entscheidung für F6 durch die Hauptsitzung oder Rey.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (fibu D-09).
- [ ] **Größengrenzen an der tatsächlichen Pipeline prüfen** (fibu, „Offen aus F3a“): Der Job weist
      Dateien über 25 MiB endgültig ab; der Client erlaubt bis 64 MiB. **Konflikt:** F4 nennt für
      das Prüfmanifest eine Grenze von 64 MiB („Offen aus F4“); ein Manifest über 25 MiB würde
      endgültig abgewiesen. Nicht still aufgelöst; Entscheidung mit F3b.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (fibu D-11).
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
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md).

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
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-04).
- [ ] **api-Ziel im fibu-Dockerfile** nach dem Merge von F3b (ich führe das Dockerfile), danach
      `FIBU_RELEASE_API_DIGEST`.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (fibu D-23).
- [ ] **Vendor-Sync nach F3b:** Ablageklasse (14 Werte) und geänderte `ENDPUNKTE`; anzupassen sind
      `apps/worker/src/fibu/ablageklasse.ts` (Entwurfsliste durch das Enum des Vertrags
      ersetzen), `apps/worker/src/__tests__/fibu-ablageklasse.test.ts` und
      `apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts`. Liefert fibu das Feld vor dem
      Sync, weist der strenge Client den Abruf ab: Konsole und fibu gemeinsam ausrollen.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-05).
- [ ] **`verify:schema-drift` nicht lokal gelaufen:** Prisma verlangt für `migrate reset` durch
      KI-Werkzeuge die Zustimmung des Nutzers; nicht umgangen. Ersatz unten (`migrate diff`). Der
      echte Lauf folgt in der Forgejo-CI.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-06).
- [ ] **Push, Pull-Request und Forgejo-CI:** erst nach Reys Ja.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-08).
- [ ] **Kein Endpunkt zum Abweisen einer Abholung** im Vertrag: zurückgestellte und abgewiesene
      Einträge bleiben bei fibu gelistet und können das Limit von 50 belegen (F3b/F4).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-09).
- [ ] **Ablageweg doppelt:** Der Worker baut den Upload-Weg der Web-App mit denselben Bausteinen
      nach (`storage-intent`, Dokument und Version). Ob er in ein gemeinsames Paket wandert, ist
      eine Architekturentscheidung (Rey).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-10).
- [ ] **F6:** Seiten, Navigation (`OHNE_NAVIGATION` entfernen), Bestätigungsdialog, Umleitung von
      Prüferkonten im Staff-Layout, Anlegen von Prüferkonten, Dateiantworten der Routen,
      Vorprüfungen der Web-App beim Löschen, Umklassifizieren und Versionieren gebundener
      Dokumente (die Versions-Route bildet `FIBU_DOCUMENT_LOCKED` noch nicht auf 409 ab), Portal-
      Postfach (Nachrichten werden bis dahin zurückgestellt), `checkFibu` in `/api/health`.
- [ ] **Prüferkonten in Personenlisten:** aktive `staff_user`-Zeilen erscheinen in Listen,
      Zuständigkeiten und Empfängern; vor F6 zu klären.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-07).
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

## Nachtrag: Nachzug auf F3b und Weg nach `main` (17. Dezember 2026)

Auftrag der Elternsitzung nach dem Merge von F3b (fibu `f40df91`, `1e8a48f`) und F3a
(`d98538b`, F3b-Nachzug): Image der API und Startwrapper in fibu, Compose auf Datei-Geheimnisse,
gemeinsamer Ablageweg, Vertrag aus fibu-`main`, Abweisung, Größengrenze, Stammdaten-Job,
Vertragstest. Rey hat entschieden, dass F5 nach Konsole-`main` kommt („Wenn dann geht alles nach
main“); dazu der Nachweis, dass ohne fibu alles läuft wie vorher, der Upgrade-Pfad und ein
Nachtrag im semver-Bericht. Der ursprüngliche Lauf oben bleibt unverändert; was danach geprüft
wurde, steht hier.

- Commits (lokal, nicht gepusht): `a6c9220d` (Nachtrag semver-Bericht), `14d18085`
  (Ablageweg aus einer Quelle), `41b6a27b` (Betrieb: Datenbankverbindungen nur als Dateien,
  Betrieb ohne fibu), `bdf35090` (Vertrag aus `d98538b`, Abweisung, Grenze, Klasse,
  Vertragstest), `b8e9caba` (Konfliktgrund `NICHT_GEPRUEFT` entfällt, CHANGELOG), `f4bc2997`
  (Klasse im Dateikopf, Tests), `3a16dae5` (Rechte im Vertragstest), danach dieser Nachtrag.
- fibu: [fibu#9](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/9) (Ziel `api`,
  `image/migrate-start.sh`, `image/laufprobe.sh`); Nachweise im
  [Nachtrag der fibu-Checkliste](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md).

### Übernommene Punkte aus „Offen aus F5“

- [x] **Vertragstest gegen einen echten fibu-Dienst:** `scripts/fibu/vertragstest.sh` baut
      fibu-api und fibu-migrate aus dem Commit des vendorten Vertrags (aus `git archive`,
      entpackt; ein Tar über stdin wendet `.dockerignore` nicht an, die Prüfungen im Image
      brachen dann ab), startet PostgreSQL, Migrationsläufer und API mit Geheimnissen nur als
      Dateien und führt `packages/fibu-client/src/__tests__/vertrag-dienst.test.ts` aus.
      Nachweis lokal: 8 von 8 gegen fibu `e1cca86` (Vertrag, API und Dienst gleich `d98538b`, das
      selbst noch kein Ziel `api` hat) und nach dem Fast-Forward von fibu#9 8 von 8 gegen den
      vendorten Commit `833025e` (fibu-`main`). Neuer CI-Job `fibu-vertrag` (in den
      Release-Gates eingetragen, shellcheck für `scripts/fibu/*.sh`).
- [x] **api-Ziel im fibu-Dockerfile:** fibu#9; `FIBU_RELEASE_API_DIGEST` erst mit Tag (offen).
- [x] **Vendor-Sync nach F3b:** `packages/fibu-contract` aus `d98538b`, danach auf fibu-`main`
      `833025e` gesetzt (Vertrag inhaltlich gleich, dieser Commit hat das Ziel `api`); `ablageklasse.ts` an
      `ABHOLUNG_KLASSEN` gebunden (`satisfies`), Tests angepasst. Der Vertrag fügt
      Ablageklasse in Abholzeile, Dateikopf und Bestätigung hinzu und entfernt den Konfliktgrund
      `NICHT_GEPRUEFT` (Web-Meldung entfernt, Typecheck fand es).
- [x] **Kein Endpunkt zum Abweisen:** jetzt `abholungAbweisen`; der Job meldet jede endgültige
      Abweisung (`ZU_GROSS`, `SCHADSOFTWARE`, `HASH_ABWEICHUNG`, `KLASSE_UNBEKANNT`), bei
      Fehlschlag im nächsten Lauf erneut, solange fibu die Datei listet. Eine unbekannte Klasse
      ist jetzt endgültig abgewiesen statt zurückgestellt (CHECK der noch unveröffentlichten
      Migration `20261216190100` angepasst). Grenze 25 MiB aus dem Vertrag
      (`MAX_ABHOLUNG_BYTES`), Test auf Gleichheit mit `MAX_UPLOAD_BYTES`. Damit ist auch der
      Konflikt 25 MiB gegen 64 MiB aus F4 aufgelöst (Entscheidung der Elternsitzung).
- [x] **Ablageweg doppelt:** gemeinsame Quelle in `@taxtronik/db` (`storage-intent`,
      `journaled-upload`), Web-App unverändert. Der Worker übernimmt das Verhalten der Web-App:
      Fehler beim Fehlervermerk werden geloggt, eine gescheiterte Freigabe verdeckt die Ursache
      nicht mehr, eine offen bleibende Absicht ist eine Betriebswarnung, eine nicht mehr offene
      Absicht wird kompensiert; im Worker-Log weiter nur die Fehlerklasse.
- [x] **DB-URLs als Datei:** fibu-migrate über den Startwrapper, fibu-api und fibu-worker über
      `DATABASE_URL_DATEI`; `fibu_export_compose_db` baut die URLs nur für den einen
      Compose-Aufruf aus geprüften Passwörtern.
- [ ] **`verify:schema-drift`:** weiter nur in der Forgejo-CI (Zustimmungsschutz von Prisma).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-06).
- [ ] **Push, Pull-Request und Forgejo-CI:** nach dem Bericht an die Elternsitzung (AGit-PR auf
      `main`, alle Jobs; den Push nach `main` macht die Elternsitzung mit Reys Freigabe).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-08).
- [ ] **F6** (unverändert), **Prüferkonten in Personenlisten** und **Thread-IDs der Rückfragen**:
      F6 (Entscheidung der Elternsitzung).
- [ ] **Fachfragen, Typen, Node-Pin, Windows-Checkouts, Lebenszeichen des Workers,
      `fibu-egress`, Initialsetup, Kapazität von `backup-full`, Abholung nach Restore:**
      unverändert offen.

### Neu offen (Entscheidung nötig)

- [ ] **`read_only` und Compose-Secrets (Blocker für `managed` und `external`):** Docker Compose
      v5.8.1 legt Secrets mit Quelle `environment` nicht in Dienste mit `read_only: true` an
      („file is the sole supported option“); `docker compose config` zeigt das nicht. Betroffen
      sind fibu-db, fibu-migrate, fibu-api, fibu-worker und `app`/`worker` der Konsole über
      `docker-compose.fibu-anbindung.yml`. Mit `disabled` werden diese Dateien nicht geladen;
      der Weg nach `main` ist davon nicht betroffen. Nachgewiesen in einem isolierten
      Probestack (`f5-fibu-probe`): mit `read_only` Abbruch; ohne `read_only` (nur im
      Probemodell) startet alles, keine Geheimnisse in `docker inspect`. Wege: `read_only`
      aufgeben, Secrets als Datei auf dem Host mit Eigentümer der Image-UID (setzt Root für die
      CLI voraus) oder ein Volume, das ein Hilfscontainer füllt (wie `image/laufprobe.sh`).
      Architektur- und Sicherheitsentscheidung für Rey; als `BEFUND` in beiden Compose-Dateien
      und in `docs/operations/fibu-betrieb.md` (Abschnitt 12) vermerkt.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-13).
- [x] **Stammdaten-Job** (Entscheidung der Elternsitzung, 17. Dezember 2026): Der USt-Status fällt
      aus dem PUT weg, an der Konsole kommt kein Feld dazu; die Steuerregion folgt dem Quellstand
      (`76ca3380`, `calendar.ts`, Befund M1): erste aktive Steuerverbindung mit gültigem Land
      (primäre zuerst), sonst Einstellung `tax_region` der Instanz, sonst `null` (nur
      bundeseinheitliche Feiertage), nie aus der Steuernummer. fibu:
      [fibu#10](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/10) (`fe37776`: Vertrag,
      Migration `20261217110000_mandant_ohne_ust_status`, Dienst, Tests). Konsole: Job
      `fibu-stammdaten` (alle 15 Minuten, nur Änderungen, Lease des Systemakteurs), Regel in
      `@taxtronik/tax` (`steuerregion.ts`), über die jetzt auch Fristen-Engine und Web-App die
      Einstellung der Instanz lesen (FK-EXC-20261217-141). Nachweise: Regel 6 Tests, Job gegen
      PostgreSQL 6 Tests (drei Regionsfälle, Bestätigung, Idempotenz, Fehler und Wiederholung,
      Gate, Log), Vertragstest 9 von 9 gegen fibu `fe37776` (Region `null`, USt-Status lokal
      abgewiesen).
- [ ] **Konflikt (gemeldet, aufgelöst durch die Entscheidung):** Plan und Vertragskommentar sahen
      einen USt-Status vor, „wie die Konsole ihn am Mandanten führt“; die Konsole führt keinen.
      Ein neues Konsole-Feld wäre eine dritte Stelle neben `smallBusiness` im taxone-Profil ohne
      Abnehmer. Offen für Rey bleiben die doppelte Kleinunternehmer-Angabe und der Nachtrag zu
      ADR 0001 §3.5 im fibu-Repository (nennt weiter den USt-Status). Folge im Hinweis von fibu:
      Mit Region steht dort immer „Bundesland des Finanzamts“, auch wenn die Konsole den
      Kanzleisitz schickt; die Frist liegt dadurch nie später.
- [ ] **Anonymisierte Mandanten:** Der Job überträgt sie nicht mehr; einen Mandanten, den fibu schon
      kennt, anonymisiert er dort nicht (DSGVO-Anonymisierung in fibu offen, F6/F7).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-12).
- [ ] **Release-Pins:** Ohne fibu-Tag bleibt `FIBU_RELEASE_API_DIGEST` leer (Tags nur nach
      Rückfrage bei Rey).
- [ ] **CI-Job `fibu-vertrag`:** eingerichtet; der erste Lauf in der Forgejo-CI steht aus (nach dem
      Push). Er klont das öffentliche fibu-Repository und baut zwei Images (Laufzeit und
      Runner-Last zu beobachten).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-04).
- [ ] **Port-Kollisionen in der fibu-CI:** Läufe 2055 und 2057 scheiterten, weil der DB-Job
      parallel zu einem anderen Lauf denselben Host-Port 15434 belegte (bekanntes Muster der
      Runner-Topologie); Wiederholung ohne parallelen Lauf grün.

### Nachweise des Nachzugs

- **Ohne fibu:** `ops-fibu.test.sh` neuer Fall „ohne fibu bleibt jeder Einstieg unverändert“
  (Bestand ohne Variable, `disabled`, leer: Setup, deploy, update, Rollback, backup,
  backup-full, doctor mit 0 Aufrufen von docker, compose oder git), `verify-fibu-pins.test.sh`
  Fall 4 (die leere `fibu-release.env` lässt einen Konsole-Release ohne Registry-Zugriff
  durch), dazu die bestehenden Fälle zu Compose, Stagen, Guard, Rollback und Modus sowie
  `ops-lib` 155/155 und `ops-tcms` 46/46 ganz ohne fibu-Konfiguration. Linux-Container:
  `ops-fibu` 33/33, `redteam-ops-fibu` 8/8, `verify-fibu-pins` 4/4, shellcheck sauber; Host:
  `fibu-compose.test.mjs` 12/12, `tcms-compose` 8/8, `n8n-runner-compose` 7/7,
  `service-image-security` 16/16.
- **Upgrade-Pfad mit Daten (lokal, wie Job `upgrade-path`):** PostgreSQL 18 auf dem Stand von
  `9742e138` (294 Migrationen), Dev-Seed zweimal (1 Tenant, 1 Person, 4 Mandanten, 4
  Dokumente), danach `prisma migrate deploy` des Branches ohne Eingriff (300 Migrationen),
  GwG-Invarianten (3 Dateien), `db:sql:check` (666 Quellen), `migrate status` sauber,
  `verify:rls` (158), `verify:fk-indexes` (379), Bestand unverändert, vorhandene Person mit
  Kontoart `STAFF`, Seed auf dem neuen Stand idempotent, `@taxtronik/db` auf der angehobenen DB
  117 Dateien/1.047 Tests grün.
- **Gemeinsamer Ablageweg:** db-Unit 28 Tests, db gegen PostgreSQL 51 Tests, Web-Unit voll
  759 Dateien/7.086 Tests (Guards eingeschlossen), Worker-Unit 62/613, Worker-DB 32/143;
  Gegenproben (ohne Kompensation, ohne Log-Regel, ohne gebundene Version) jeweils rot.
- **Abholjob nach dem Vertrags-Sync:** `fibu-abholung-db.test.ts` 16 Tests gegen PostgreSQL
  (neu: unbekannte Klasse hinter dem Vertrag, Datei ohne Klasse vom strengen Client
  abgewiesen, Meldung gescheitert und wiederholt, Kopf mit anderer Klasse),
  `fibu-abholung-grenze.test.ts` und `fibu-ablageklasse.test.ts` 7 Tests,
  `fibu-systemakteur-guard.test.ts` 3, `@taxtronik/fibu-client` 37 (8 übersprungen: der
  Vertragstest ohne Dienst).
- **Linux-Container (Lauf 3, `bdf35090`):** frische Installation, Lieferkette, Prisma, Guards,
  Format, Doku, Fachkatalog, Zeilenenden, Ledger-Test, `pnpm lint`, Datenbankteil wie Job `db`
  (Migrationen zweimal, Ledger, Invarianten, `db:sql:check`, `@taxtronik/db`, web-, evidence-
  und mail-`test:db`, `verify:rls`, `verify:fk-indexes`, `verify:chain`, `migrate diff`): Exit 0.
  Rot und danach behoben: `typecheck` (`NICHT_GEPRUEFT`, `b8e9caba`), Unit-Tests von
  fibu-client und Worker-Guard sowie Worker-`test:db` (Klasse im Dateikopf, `f4bc2997`).
  `test:ops` im Container rot nur in den Compose-Tests, die `docker compose` brauchen (im
  Container nicht vorhanden; auf dem Host grün).
- **Linux-Container (Lauf 4, `dbd2da2c`, frische Installation und frische DB):** Exit 0 für
  Installation, Lieferkette, Prisma, Guards, Format, Doku, Fachkatalog (94 Regeln),
  Zeilenenden, Ledger-Test, `pnpm lint`, Unit-Tests (17 von 17 Aufgaben; web 759 Dateien/7.086
  Tests, 50 übersprungen; worker 63/615; storage 105; fibu-client 37, 8 übersprungen),
  shellcheck mit `scripts/fibu/*.sh`, Migrationen zweimal, Ledger, Invarianten,
  `db:sql:check`, `@taxtronik/db` 117 Dateien, web-`test:db` 40, evidence 3, worker 32,
  mail 1 Datei, `verify:rls`, `verify:fk-indexes`, `verify:chain` und `migrate diff`.
  `typecheck` rot an einer Stelle (Dateikopf ohne Typ der Klasse im Worker); behoben in
  `fba06ca4`, danach `pnpm typecheck` auf dem Host 22 von 22. `test:ops` endete im Container an
  den Compose-Tests (kein `docker compose`); die übrigen Suiten danach einzeln auf dem Endstand
  im Linux-Container: ops-sessions 7, ci-apt 5, ops-tcms 46, redteam-ops-tcms 5,
  redteam-ops-backup 3, verify-tcms-pins 3, ops-fibu 33, redteam-ops-fibu 8, verify-fibu-pins 4,
  migrate-deploy-recovery 2, env-tool 9, alle grün; `ops-lib` 155 im Container. Auf dem Host:
  `fibu-compose` 12, `tcms-compose` 8, `n8n-runner-compose` 7, `service-image-security` 16.
- **Vertragstest** gegen fibu `833025e` (vendorter Commit, Aufbau wie der CI-Job): 8 von 8.
- **gitleaks** 8.29.0 über die 19 Commits seit `9742e138` (Stand `dbd2da2c`): ohne Befund.
- **Diff-Gate** gegen `9742e138`: „72 Fachpfad-Änderungen konkret zugeordnet“.

## Nachtrag: CI des Pull-Requests #24 und Weg nach `main` (17. Dezember 2026)

[TaxTronik/kanzleikonsole#24](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/24)
(AGit, Basis `9742e138`). Gelesen über die öffentliche API (`/actions/runs` mit `/jobs`) und die
Job-Protokolle.

| Kopf       | `ci.yml`                     | `build-images.yml` | `security.yml`                         |
| ---------- | ---------------------------- | ------------------ | -------------------------------------- |
| `9c93c382` | 2065 (#1577): 13 von 13 grün | 2064: grün         | 2066: nur Image-Scan rot (n8n)         |
| `57400cf9` | 2088 (#1594): 13 von 13 grün | 2087: grün         | 2089 (#1595): nur Image-Scan rot (n8n) |

- In beiden `ci.yml`-Läufen grün: Format/Guards/Fachkatalog, UI (Chromium, Firefox), Migrations,
  RLS, Drift (`[verify:schema-drift] OK — kein Drift erkannt`), Backup→Restore, Upgrade-Pfad,
  E2E Paranoid, XRechnung (KoSIT), Deploy-Readiness, Lint, Typecheck, Unit-Tests, Ops und der
  neue Job `fibu-vertrag` (2065: 8 von 8 gegen fibu `833025e`; 2088: 9 von 9 gegen fibu
  `fe37776`, mit Steuerregion `null` und lokal abgewiesenem USt-Status).
- `security.yml`: Dependency-Audit und Secret-Scan grün; der Image-Scan blockiert nur an
  `n8nio/n8n:3.4.5` (2 behebbare CRITICAL), wie auf `main` bekannt
  ([semver/n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md)); kein Befund durch F5.
- `57400cf9` hat die Elternsitzung per Fast-Forward nach `main` gebracht; der Lauf auf `main`
  folgt als eigener Nachtrag
  ([CI auf `main`](#nachtrag-ci-auf-main-und-zu-pull-request-25-17-dezember-2026)).
- fibu: [fibu#10](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/10) (`fe37776`) in Lauf
  2076 und nach dem Fast-Forward in Lauf 2086 grün; CI-Nachtrag `83e27d6` auf fibu-`main`.

## Nachtrag: Secrets als Dateien, ADR-Nachträge, Hinweis zur Region (17. Dezember 2026)

Auftrag der Elternsitzung nach dem Fast-Forward von `57400cf9` nach `main`: Branch
`feat/fibu-secrets-dateien` von `57400cf9`, wieder AGit-PR.

- [x] **`read_only` und Compose-Secrets** (Befund aus dem [Nachtrag zum Nachzug](#neu-offen-entscheidung-nötig)):
      gelöst ohne Abstrich am Schreibschutz. Alle fibu-Secrets haben die Quelle `file`
      (`.taxtronik/fibu-laufzeit/`, root 0700), je lesendem Dienst eine Datei 0400 mit dessen
      UID (fibu-db und fibu-migrate 70, fibu-api 10003, fibu-worker 10002, `app` und `worker`
      der Konsole 1000), nie 0444. Quelle der Werte ist die Ablage `.taxtronik/fibu-geheim/`
      (Betreiber, 0700/0600); kein fibu-Geheimnis mehr in der `.env` oder in der Umgebung von
      Compose, Altstand wird übernommen und aus der `.env` entfernt. Ohne root schreibt ein
      kurzlebiger Hilfscontainer mit dem gepinnten PostgreSQL-Image (ohne Netz, read-only,
      minimale Capabilities). `setup`, `rotate-*`, `material`, `disable`, `backup`,
      `restore` und `doctor` (Eigentümer, Gruppe, Modus, Inhalt) ziehen nach. Nachweis:
      `fibu-compose.test.mjs` 13/13 (`read_only` an allen sechs Diensten, nur `file`-Quellen),
      `ops-fibu` 36/36 als root und ohne root, `redteam-ops-fibu` 8/8, `ops-lib` 155,
      `ops-tcms` 46, sechs Mutationsproben erkannt; echter Start im isolierten Projekt
      (`f5-`): fibu-db healthy, fibu-migrate zweimal Exit 0, fibu-api healthy, fibu-worker ohne
      Neustart, alle sechs Container `ReadonlyRootfs=true`, 0 Geheimwerte in `docker inspect`;
      `app` und `worker` mit ihrer Definition aus dem gerenderten Modell (Nutzer 1000,
      `read_only`), Health mit Dienst-Token, signiertes PUT der Stammdaten und GET der
      Abholtabelle, falsches Token abgewiesen.
- [ ] **Grenze der Probe:** Statt der Konsole-Images lief in `app` und `worker` ein Bündel aus
      `getFibuConfig` und `FibuClient` auf dem Basisimage der Konsole; Next.js- und
      Worker-Prozess samt Boot-Gate sind nicht gestartet (E2E mit laufendem fibu: F6).
- [ ] **Offen (Betrieb):** Ablage doppelt auf der Platte (Betreiber 0600 und root-0400-Dateien;
      Alternative wäre eine CLI nur als root); wer Compose an der CLI vorbei startet, bekommt bei
      fehlenden Dateien Verzeichnisse statt Secrets (dokumentiert); rootless Docker und
      `userns-remap` nicht vorgesehen; echtes `deploy`/`update`/`rotate-*` gegen die festen
      Containernamen nicht gelaufen.
- [x] **Nebenfund:** `.taxtronik` stand nicht in `.dockerignore`; Ablage und `signal-llm` gingen in
      den Build-Kontext der Konsole-Images. Jetzt ausgeschlossen.
- [x] **ADR-Nachträge:** ADR 0016 (Konsole) und ADR 0001 §3 Punkt 5 (fibu,
      [fibu#11](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/11)): USt-Status entfällt,
      Herkunft der Steuerregion geklärt; als Entscheidung der Koordination vermerkt, Bestätigung
      durch Rey steht aus.
- [x] **Hinweis zur Region in fibu** (fibu#11, `732401a`): nennt beide Herkünfte (Finanzamt oder
      Standardkalender der Kanzlei), nur Text; CI 2094 grün. Fast-Forward von fibu#11 nach
      fibu-`main` steht aus (Auftrag: nicht nach `main` pushen;
      [erledigt](#nachtrag-ci-auf-main-e35bc256-17-dezember-2026)).

## Nachtrag: CI auf `main` und zu Pull-Request #25 (17. Dezember 2026)

Gelesen über die öffentliche API (`/actions/runs/<id>` mit `/jobs`) und die Job-Protokolle.

| Stand                               | `ci.yml`                     | `build-images.yml` | `security.yml`                         |
| ----------------------------------- | ---------------------------- | ------------------ | -------------------------------------- |
| `main` `57400cf9` (Push)            | 2092 (#1597): 13 von 13 grün | 2091 (#1596): grün | 2093 (#1598): nur Image-Scan rot (n8n) |
| PR #25 `87bae2e4` (vorheriger Kopf) | 2096 (#1600): 13 von 13 grün | 2095 (#1599): grün | 2097 (#1601): nur Image-Scan rot (n8n) |

- [x] **`main` nach dem Fast-Forward von `57400cf9`:** wie im PR-Lauf 2088 grün, `fibu-vertrag` mit
      „Vertragstest gegen fibu@fe37776da1da bestanden“. Der Image-Scan blockiert nur an
      `n8nio/n8n:3.4.5` (`CRITICAL mit Fix=2 blockierend=2`), wie in den PR-Läufen und im
      [semver/n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md); Dependency-Audit und Secret-Scan grün.
      Damit ist F5 bis `57400cf9` auf `main` ohne neuen Befund.
- [x] **PR #25, Kopf `87bae2e4`** (Secrets als Dateien, ADR-Nachtrag, CI-Nachtrag zu PR #24): alle
      13 `ci.yml`-Jobs grün, darunter Ops-Skripte, `fibu-vertrag`, Drift, Upgrade-Pfad und E2E
      Paranoid; Image-Scan wie oben nur n8n.
- [ ] Der Lauf für den Kopf mit diesem Nachtrag steht beim Schreiben aus; er wird an die
      Koordination gemeldet
      ([CI auf `main` `e35bc256`](#nachtrag-ci-auf-main-e35bc256-17-dezember-2026)).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-08).

## Nachtrag: CI auf `main` `e35bc256` (17. Dezember 2026)

Die Koordination hat [#25](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/25)
per Fast-Forward nach `main` gebracht (`57400cf9` → `e35bc256`) und
[fibu#11](https://git.hirschmann-koxha.de/TaxTronik/fibu/pulls/11) nach fibu-`main`
(`83e27d6` → `732401a`). Gelesen über die öffentliche API (`/actions/runs/<id>` mit `/jobs`)
und die Job-Protokolle.

| Stand                    | `ci.yml`                     | `build-images.yml` | `security.yml`                         |
| ------------------------ | ---------------------------- | ------------------ | -------------------------------------- |
| PR #25, Kopf `e35bc256`  | 2099 (#1603): 13 von 13 grün | 2098 (#1602): grün | 2100 (#1604): nur Image-Scan rot (n8n) |
| `main` `e35bc256` (Push) | 2103 (#1606): 13 von 13 grün | 2102 (#1605): grün | 2104 (#1607): nur Image-Scan rot (n8n) |

- [x] **PR #25 und `main` `e35bc256`:** in allen `ci.yml`-Jobs grün, darunter Ops-Skripte
      (Operator-CLI mit den Secrets als Dateien), Drift, Upgrade-Pfad, E2E Paranoid und
      `fibu-vertrag` („Vertragstest gegen fibu@fe37776da1da bestanden“). Der Image-Scan blockiert
      nur an `n8nio/n8n:3.4.5` (`CRITICAL mit Fix=2 blockierend=2`), wie auf `main` bekannt
      ([semver/n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md)); Dependency-Audit und
      Secret-Scan grün.
- [x] **fibu-`main` `732401a`:** Lauf 2101 (Nummer 44, `push`) in allen sechs Jobs grün
      (PR-Lauf 2094); Nachtrag im
      [fibu-Prüfbericht](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md).
      fibu#11 ändert nur den Hinweistext im Dienst, nicht den Vertrag; das Vendoring der Konsole
      bleibt bei `fe37776`, und `fibu-vertrag` prüft weiter gegen diesen Stand.
- [ ] Weiter offen wie oben: Bestätigung der ADR-Nachträge und der doppelten Ablage durch Rey,
      Kleinunternehmer (fibu), Next.js- und Worker-Prozess mit laufendem fibu (F6).

Damit ist F5 in der Konsole abgeschlossen.
