# Technische Modulbeschreibung: Backup und Restore

## Zweck

Tägliche Datenbanksicherung in den internen Object-Store mit kryptografischer
Integritätssicherung — plus **beweisbarer** Wiederherstellbarkeit: jeder
Software-Stand wird im CI per Restore-Roundtrip geprüft, jede Installation
monatlich per Restore-Drill (Art. 32 Abs. 1 lit. d DSGVO).

## Komponenten

- **Manueller Runner** (`apps/web/src/server/backup/runner.ts`, läuft im
  Werkzeug-Container der Operator-CLI mit dem ENV-Profil „cli-betrieb“, das anders
  als das Web-Profil die Owner-Verbindung kennt, nie im Web-Container): `pg_dump`
  (custom-Format, komprimiert; Passwort via PGPASSWORD, nie in Prozess-Args)
  → lokale Operator-Kopie unter `BACKUP_LOCAL_DIR` (in Produktion Pflicht;
  `./taxtronik` setzt es auf `BACKUP_HOST_DIR`; Development-Default `backups/`) →
  Streaming-Upload in den `backups`-Bucket; SHA-256/Größe stammen aus
  demselben Dump. `BackupRecord` je Tenant (RUNNING→SUCCESS/FAILED, Hash, Key)
  - Audit `backup.run` in derselben Tx.
    Datei-Modus (`--out-file`) für Selbsttest/Air-Gap mit identischen Flags.
- **Tagesjob** (`apps/worker/src/jobs/backup-run.ts`, täglich 01:00 UTC):
  streamt denselben vollständigen Datenbank-Dump direkt nach S3 und erzeugt
  bewusst keine lokale Kopie im read-only Worker-Container. PostgreSQL-ACLs
  und sicherheitsrelevante REVOKEs sind Teil des Dumps; nur Ownership wird für
  die portable Wiederherstellung ausgelassen. Der Dump läuft als
  `taxtronik_owner` (S-01): `pg_dump` braucht nur SELECT und BYPASSRLS, kein
  Superuser-Recht; der Dump ist mit dem des Superusers identisch.
- **Admin-Button** (`/api/staff/admin/backups/run`): prüft Admin-Recht,
  Single-Tenant-Installation und laufende Sicherungen, protokolliert
  `backup.trigger` und reiht den Tagesjob `backup-run` ein (HTTP 202, feste
  jobId). Die Admin-Übersicht fragt Job-Zustand und `BackupRecord` per GET ab;
  kein `pg_dump` im Web-Request (P-22). Wie der Tagesjob ohne lokale Kopie.
- **Kanzleidateien-Export** (`./taxtronik backup-files`): kopiert die
  SeaweedFS-Dokument-Buckets `gobd`, `gwg`, `general`, `staff-private` und `eingang` als
  lokale Byte-Kopie nach `backups/object-store/<timestamp>/`; allein keine
  Versions-/Object-Lock-Treue.
- **Full-Backup** (`./taxtronik backup-full`): globaler `flock`, konservativer
  Kapazitäts-Preflight und Signal-/EXIT-Cleanup; quiesziert App/Worker/n8n vor
  beiden DB-Dumps und dem Object-Export. Danach Cold-Snapshot der kompletten
  `seaweed_data`-, `redis_data`- und `n8n_data`-Volumes. DBs, Bytes, Volumes,
  `.env` und die Zustandsdateien für einen neuen Host (Release-Stand,
  Sicherungsstempel, laufende Rotationen) werden gemeinsam per age verschlüsselt;
  nur das Ciphertext-Archiv und ein Ed25519-signiertes SHA-256-Inventar bleiben
  zurück. Danach startet jeder Dienst für sich; ein fehlender Zusatzdienst hält
  die Konsole nicht an.
- **Offsite-Vault**: optionaler Upload mit separaten Credentials; verlangt
  HTTPS, Versioning sowie Default Object Lock COMPLIANCE mit Mindestdauer und
  prüft für Ciphertext, Manifest und Signatur jeweils Größe, Retention und
  VersionId. `BACKUP_OFFSITE_REQUIRED=true` macht Offsite fail-closed.
- **Recovery-Werkzeuge**: `backup-verify` und `backup-decrypt` funktionieren
  auf einem frischen System ohne Produktiv-`.env`, wenn offline Public Key und
  age-Identity als Argument/Prozess-ENV übergeben werden.
- **Restore-CLI** (`./taxtronik restore`, intern `restore.ts`):
  strikter Parser für `--list/--latest/--key/--file`; mutierende Aufrufe
  verlangen genau ein explizites Ziel (`--target-url` oder stark bestätigtes
  `--production-target`); der Produktionspfad bindet das Backup über
  `--release-version X.Y.Z` an genau den anschließend erlaubten Release-Vertrag;
  S3-Restores verifizieren den SHA-256 **gegen den BackupRecord**, sofern die
  Referenz-DB noch verfügbar ist (Abbruch bei Abweichung; ohne lesbaren Eintrag Abbruch, außer mit `--expect-sha256` oder `--allow-unverified`);
  fail-closed Ziel-DB-Leer-Check über Relationen, eigene Schemas und Funktionen
  mit explizitem `--confirm-overwrite`; eine gefüllte Ziel-DB oder eine mit
  Standardrechten der Erstinstallation wird ersetzt (`restore-target.ts` in
  `packages/db`): Einspielen und Abnahme in einer neuen Datenbank, danach
  Namenstausch in einer Transaktion, der bisherige Stand bleibt gesperrt
  erhalten; die gefüllte Produktiv-DB nur mit `--production-target`;
  Produktionsrestore prüft bei laufendem Betrieb zuerst Compose-Vertrag und
  Quelle (`--check-source`), quiesziert dann App/Worker/n8n und lässt sie
  gestoppt;
  `pg_restore --single-transaction --exit-on-error` (ganz oder gar nicht);
  läuft als Superuser aus der Host-`.env` des Operators und setzt die vorab
  aus der Betreiberkonfiguration angelegten Cluster-Rollen `taxtronik_app`
  und `taxtronik_owner` voraus (`./taxtronik restore` synchronisiert beide;
  `restore.ts` prüft vor `pg_restore` beide samt ihrer Attribute, die
  Owner-Rolle wie in Migration `20261006160000` und ohne Mitgliedschaften);
  verbindliche Rollen-/ACL-/RLS-Abnahme vor jeder Erfolgsmeldung,
  einschließlich der Owner-Grants (Dumps von vor `20261006160000` werden mit
  dem alten Release wiederhergestellt und per Update angehoben), zusätzlich
  optionaler Smoke-Test (Tenants/Audit-Zählung).
- **Restore-Drill** (Worker, monatlich 1., 05:00 UTC): letztes
  SUCCESS-Backup → private lokale Kopie unter `BACKUP_DRILL_TMP_DIR`
  (Compose: `/app/backups/restore-drill`, eigener Bind-Mount nur dieses
  Unterverzeichnisses) →
  vollständiger SHA-256- und Größenvergleich mit `BackupRecord` →
  `pg_restore` genau dieser Datei in eine je Lauf zufällig benannte Wegwerf-DB →
  Vollprüfung der Audit-Kette je Tenant auf der **wiederhergestellten** DB
  (`verifyChainInSegments`, kurze Transaktionen statt einer). Anlegen,
  Einspielen, Prüfen und Löschen der Wegwerf-DB laufen als eigene Rolle
  `taxtronik_drill` (`DATABASE_DRILL_URL`: CREATEDB + BYPASSRLS, keine Rechte
  in der Produktiv-DB, S-01); die Owner-Verbindung hat kein CREATEDB. Der
  Worker liest die Drill-Verbindung aus seinem validierten ENV-Profil (Teil
  `backupDrill` in `packages/config`): in Produktion Pflicht, sonst fällt der
  Drill auf `DATABASE_URL` zurück; die Konfigurationsprüfung meldet eine
  fehlende Verbindung als `SCHEMA_WORKER`-Zeile. Weil nur
  der Superuser Default-Privilegien der Migrationsrolle setzen darf, lässt der
  Drill genau diese `DEFAULT ACL`-Einträge des Dumps aus (`pg_restore --list`/
  `--use-list`); alle übrigen Einträge einschließlich GRANT/REVOKE spielt er
  mit den Flags des Produktiv-Restores ein. Ergebnis als
  `tenant_setting` (Admin-Karte) + Audit `backup.drill.*` in der
  Produktiv-Chain. Ein Befund am Inhalt oder ein fehlendes Backup meldet sofort
  an die Admins; bricht der Lauf ab, wiederholt ihn die Queue einmal, und die
  Admin-Notification folgt nach dem letzten Versuch. Fehlende Hash-/Größenwerte,
  zu große oder abgebrochene Streams und unzureichender freier Plattenplatz
  sperren `pg_restore`. Die Laufkopie wird bei Erfolg und Fehler entfernt.
  Ein SIGKILL/Stromausfall kann private Restdateien hinterlassen, die der
  Betreiber nach Prüfung aktiver Läufe löschen muss; es gibt keinen
  automatischen Zugriff auf eine ungeprüfte Restdatei.
- **CI-Selbsttest** (`scripts/restore-selftest.sh`, Job `restore`): echter
  runner→restore-Roundtrip je Commit mit Zeilenzahl-, App-Rollen-/ACL-/REVOKE-
  Assertions und Kettenprüfung. Die CI schreibt auf einer eigenen Quellkopie
  zwei über den Evidence-Service verkettete Testereignisse. Zwei parallele
  Läufe prüfen richtige und abweichende Quellspitzen. Ein belegter Zielname
  führt zum Abbruch. Der lokale Aufruf liest die angegebene Quelle und weist
  leere Auditdaten im Protokoll gesondert aus.
- **Operator/Admin:** automatischer Tagesjob im Worker; `./taxtronik backup`
  erzeugt bei Bedarf eine zusätzliche manuelle Sicherung samt lokaler
  Operator-Kopie. Start und Abruf vollständiger Dumps bleiben dem
  Betreiber-Host beziehungsweise S3-Zugriff vorbehalten. Die Admin-Oberfläche
  zeigt ausschließlich Status, Größe und Restore-Drill-Ergebnis.
  `./taxtronik restore`
  spielt S3- oder lokale Dump-Quellen zurück; Deploy/Update sichern automatisch
  vor jeder Migration; DR-Runbook mit Rollback-Pfaden.

## Zugriff auf das Sicherungsverzeichnis

`BACKUP_HOST_DIR` enthält alle lokalen Sicherungen: Dumps, Dateiexporte und
Full-Backups. Vollen Zugriff hat nur die Operator-CLI auf dem Host; ihr
Werkzeug-Container ([ADR 0018](../../adr/0018-betriebswerkzeuge-im-container.md))
bekommt das Verzeichnis nur für `./taxtronik backup`.

| Dienst            | Mount                             | PostgreSQL-Client | Zweck                                                   |
| ----------------- | --------------------------------- | ----------------- | ------------------------------------------------------- |
| `app`             | keiner                            | nein              | reiht nur den Worker-Job `backup-run` ein               |
| `worker`          | nur `restore-drill/`              | ja                | Tagesjob streamt nach S3; Drill legt dort Laufkopie ab  |
| `backup-dir-init` | ganzes Verzeichnis, einmalig root | (Worker-Image)    | legt `restore-drill/` an und setzt Eigentümer und Modus |

`scripts/tests/backup-rechte-compose.test.mjs` hält diese Aufteilung über alle
Compose-Dateien und beide Dockerfiles fest. Am Bucket `backups` hat der S3-Zugang
der App kein Recht, nur der des Workers und der des Betriebs; das prüft
`packages/storage/scripts/s3-zugaenge.ts`.

## Traceability

| Anforderung                             | Implementierung                                                                                         | Test/Nachweis                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup integritätsgeprüft               | SHA-256 in BackupRecord, Verify beim Restore; ohne lesbaren Eintrag Abbruch oder ausdrückliche Freigabe | restore.ts-Hash-Abbruchpfad; monatlicher Drill                                                                                                           |
| Wiederherstellbarkeit je Software-Stand | restore-selftest.sh                                                                                     | CI-Job `restore` (Artefakt `testbericht-restore`)                                                                                                        |
| Wiederherstellbarkeit je Installation   | backup-drill-Worker; `BACKUP-DRILL-INTEGRITY-001`                                                       | `backup-drill.test.ts` (Helfer), `backup-drill-file.test.ts` (echte Streams/Dateien, Manipulation, Cleanup); vollständiger Queue-/Image-Nachweis separat |
| Ganz-oder-gar-nicht-Restore             | --single-transaction                                                                                    | CI-Roundtrip                                                                                                                                             |
| Backup und Drill ohne Superuser (S-01)  | `pg_dump` als `taxtronik_owner`, Drill als `taxtronik_drill` ohne `DEFAULT ACL`                         | `owner-role-privileges.test.ts`, `backup-drill*.test.ts`, CI-Job `restore` (Schritt „Worker backup and restore drill without superuser“)                 |
| Migration nie ohne Backup               | ops-lib `backup_before_migrations`                                                                      | ./taxtronik deploy/update                                                                                                                                |
| Vollständiger Recovery Point sicherbar  | quiesziertes, age-verschlüsseltes `backup-full` + Cold-Volumes + signiertes Inventar                    | Manipulationstest; Betreiber-Vollsystem-Drill                                                                                                            |
| Webdienst ohne lokale Sicherungen       | kein Mount, keine Variable, kein PostgreSQL-Client im Web-Image; Worker nur `restore-drill/`            | `backup-rechte-compose.test.mjs` (`pnpm test:ops`)                                                                                                       |
| Sichtbarkeit ohne Dump-Zugriff          | Admin-Backup-Karte + Drill-Ergebnis; Trigger und Download nur durch Operator                            | Route-Tests + manuelle Abnahme                                                                                                                           |

## Bekannte Grenzen

Der Restore-CLI-Download legt jede Laufkopie in einem zufälligen privaten
Verzeichnis (0700) mit exklusiver Datei (0600) ab. Parallele Aufrufe teilen
keinen vorhersehbaren Dateinamen. Auch bei unterbrochenem Download wird das
eigene Verzeichnis samt Teil-Dump entfernt; der Test `restore.test.ts` prüft
Bytes, SHA-256, Berechtigungen, getrennte Parallelkopien und Fehler-Cleanup.

Ein vorbereiteter Zielserver kann über Defaultprivilegien beim Neuanlegen der
Tabellen Rechte vergeben, die im Quellsystem entzogen waren. Die Restore-CLI
spielt deshalb nie in eine Datenbank mit Standardrechten ein, sondern ersetzt
sie. Zusätzlich prüft
`restore-security.ts` nach `pg_restore` die effektiven Rollen-/ACL-/REVOKE-
Invarianten des CI-Selbsttests (darunter keine Rechte der App-Rolle auf die
Zustelltabellen des Tax-CMS `tcms_systemakteur` und
`tcms_nachricht_zustellung`, kein `TRUNCATE`, `REFERENCES` oder `TRIGGER`
auf den verschlüsselten Meldungsinhalten `tcms_portal_report` und kein
`DELETE` oder `TRUNCATE` auf den Verweisen des Tax-CMS
`tcms_document_reference` und keine Rechte auf den Object-Lock-Stand
`gwg_object_lock_extension`, RT3D-K-01), einschließlich erreichbarer privilegierter
`SET ROLE`-Ziele, den S-01-Zustand der Owner-Rolle `taxtronik_owner`
(Attribute, kein Objektbesitz, Grants aus dem Dump, Audit-Schreibsperren)
sowie ENABLE/FORCE RLS und Policies aller
normalen und partitionierten öffentlichen Tenanttabellen. Die dokumentierten
globalen Ausnahmen bleiben erhalten; ein leeres Inventar wird abgewiesen.
`--no-smoke-test` schaltet diese Sicherheitsabnahme nicht aus.

Datenbankbezogene Rolleneinstellungen (`pg_db_role_setting`, derzeit
`lock_timeout = 5s` für `taxtronik_app`, Migration `20261007140000`, und die
Zeitgrenzen von `taxtronik_portal`, Migration `20261231100000`) sind nicht
Teil des `pg_dump`. `restore.ts` setzt sie vor `pg_restore` aus
`CANONICAL_ROLE_SETTINGS` (`restore-security.ts`) in der Ziel-DB, die Abnahme
verlangt danach für `taxtronik_app`, `taxtronik_owner` und `taxtronik_portal` genau diesen Satz
(Welle 15). `role-settings.test.ts` bindet die Liste an alle Migrationen (jedes
`ALTER ROLE … SET` muss dort stehen) und an eine frisch migrierte Datenbank und
belegt an einer neu angelegten Datenbank Setzen, Wirkung für eine neue
App-Verbindung und den Abbruch ohne `ALTER ROLE`-Recht. Der Worker-Restore-Drill
setzt und prüft die Einstellungen bewusst nicht: Seine Drill-Rolle hat kein
`CREATEROLE` (S-01) und darf Einstellungen anderer Rollen nicht ändern, die
Wegwerf-DB wird nie von der App-Rolle genutzt und mit `DROP DATABASE` samt ihren
Einstellungen entfernt.

Fünf der Prüfungen betreffen die Ticketmigration `20260907013230`: Der
Nummernzähler bleibt ausschließlich dem Owner zugänglich, Referenzkanten
sind für die Anwendung nur les- und ergänzbar; die Triggerfunktionen sind
nicht direkt aufrufbar.

Der Restorepfad migriert den Dump nicht selbst. Die Abnahme akzeptiert jeden
Stand ab `20261006160000_owner_role_least_privilege`: Tabellen späterer
Migrationen (`RESTORE_GATE_LATER_TABLES`) dürfen fehlen, wenn auch ihre
Migration im Ledger des Dumps fehlt; ihre Invarianten entfallen dann. Fehlt eine
Tabelle trotz angewendeter Migration oder existiert sie ohne, scheitert die
Abnahme. Wer eine Invariante für eine neue Tabelle ergänzt, trägt die Tabelle
dort ein; `restore-security-altstand.test.ts` prüft jeden Migrationsstand ab
S-01 gegen eine echte Datenbank. Ein früherer Dump wird mit dem passenden alten
Softwarestand wiederhergestellt und anschließend kontrolliert aktualisiert.

Sieben weitere Prüfungen sichern die Schreibsperren der Audit-Nachweise wie bei
`audit_log`, `audit_seal` und `audit_archive`: Die Anwendung darf Rolling
Anchors (`audit_anchor`) nur lesen und anfügen, aber weder ändern, löschen noch
leeren. Die Prüf-Checkpoints der Kettenprüfung (`audit_verify_checkpoint`,
Migration `20261004140000`) darf sie nur lesen; Anlegen, Ändern, Löschen und
Leeren bleiben dem Owner vorbehalten. Eine weitere Prüfung stellt sicher, dass
die Anwendung am Tenant-Lease des Rolling-Anchor-Workers (`audit_anchor_lease`,
Migration `20261004140100`) keinerlei Tabellenrechte hat.

Schlägt die Abnahme fehl, meldet die CLI keinen erfolgreichen Restore und
endet mit Fehler. Beim Ersetzen verwirft sie den eingespielten Stand, die
bisherige Datenbank gilt weiter. **In einer leeren Ziel-DB ist der Restore dann
bereits angewendet; die Abnahme rollt ihn nicht zurück.** Dienste bleiben in
beiden Fällen gestoppt. Die Zielrechte und RLS
müssen geprüft und eine sichere Wiederherstellung erneut nachgewiesen werden.
Die CLI korrigiert Rechte nicht automatisch. Auditkette, Migrationsstand,
Release-Vertrag und betrieblicher Wiederanlauf müssen weiterhin gesondert
geprüft werden (`ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`).

Object-Store-Inhalte (Dokumente) sichert das DB-only-Backup nicht;
`backup-files` bleibt eine versionstreue **ungeeignete** Notfall-Bytequelle.
Das Full-Backup enthält zwar den quieszierten kompletten SeaweedFS-Stand, aber
eine belastbare Wiederanlaufgarantie entsteht erst durch den vierteljährlichen
isolierten Betreiber-Drill (Volumes + beide DBs + App/n8n + fachliche
Stichproben). Die private Manifest-Signaturdatei sollte nur zum Backup gemountet
und der Public Key getrennt aufbewahrt werden; ein dauerhaft kompromittierter
Produktivhost kann sonst neue, formal gültige Fälschungen signieren. Der
automatische Worker-/CI-Drill deckt weiterhin nur Postgres/Audit-Chain ab.
