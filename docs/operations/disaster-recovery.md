# Disaster-Recovery-Runbook

Was tun, wenn die taxtronik-Installation einer Kanzlei beschädigt ist oder
ausfällt? Dieses Runbook beschreibt den Wiederherstellungs-Pfad.

> **Voraussetzung:** Der Worker erzeugt täglich um 01:00 UTC einen vollständigen
> Dump direkt im S3-Backup-Bucket und liefert erfolgreiche `BackupRecord`-
> Einträge. `./taxtronik backup` erzeugt bei Bedarf einen zusätzlichen
> manuellen Dump in S3 **und** lokal unter `backups/` bzw.
> `BACKUP_LOCAL_DIR`. Der automatische
> Tagesjob besitzt dagegen keine lokale Kopie. Audit-Archive werden wöchentlich
> vom Worker gerollt (siehe `audit-rotate`).
>
> Wichtig: Das Postgres-Backup enthält Dokument-Metadaten und Storage-Keys,
> aber nicht die Datei-Bytes der Kanzleidokumente. Diese liegen in SeaweedFS.

## 1. Was wird gesichert?

| Datenklasse                 | Wo liegt es?                                                     | Wie wird es gesichert?                                                                                               | Wie wird es wiederhergestellt?                         |
| --------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Stammdaten + Bewegungsdaten | Postgres                                                         | täglicher Worker-`pg_dump --format=custom --compress=6` → Bucket `backups`; manuelle Operator-Läufe zusätzlich lokal | `./taxtronik restore` (siehe Schritt 3)                |
| Dokumente / Belege          | Object-Store-Bucket `gobd` / `gwg` / `general` / `staff-private` | `backup-full` mit quiesziertem SeaweedFS-Cold-Snapshot; `backup-files` nur zusätzliche Byte-Kopie                    | Cold-Volume-Restore aus verschlüsseltem Offsite-Backup |
| Audit-Log (aktuell)         | Postgres `audit_log`                                             | im pg_dump enthalten                                                                                                 | mit pg_restore zurück                                  |
| Audit-Archive (gerollt)     | SeaweedFS `gobd/tenants/.../audit-archive/...ndjson`             | Object-Lock COMPLIANCE 10 J.                                                                                         | bleibt erhalten — `verify:chain` rekonstruiert Chain   |
| Tagesversiegelungen         | Postgres `audit_seal`                                            | im pg_dump enthalten                                                                                                 | mit pg_restore zurück                                  |
| Tax-CMS (verwaltet)         | eigene Datenbank `tcms` im Container `tcms-db`                   | `backup`, `update`, `tcms backup`: Custom-Dump lokal + Bucket `backups` (`tcmsdump/…`); im `backup-full` quiesziert  | `./taxtronik tcms restore` (Abschnitt 3.7)             |
| fibu (verwaltet)            | eigene Datenbank `fibu` im Container `fibu-db` (mit Prüfkette)   | `backup`, `update`, `fibu backup`, täglich per Host-Cron: Dump lokal + Bucket (`fibudump/…`); im `backup-full`       | `./taxtronik fibu restore` nach 3.5 (Abschnitt 3.8)    |
| fibu-Ablage (Ring, Secrets) | `.taxtronik/fibu-geheim/` am Server (nie im Dump)                | im `backup-full` age-verschlüsselt, samt Sicherungsstempel; zusätzlich Tresor                                        | zurücklegen vor dem ersten `deploy` (Abschnitt 3.8)    |
| Konfiguration (.env)        | Datei am Server                                                  | außerhalb taxtronik (z. B. Ansible-Vault)                                                                            | manuell                                                |
| TLS-Zertifikate             | Reverse-Proxy                                                    | außerhalb taxtronik                                                                                                  | manuell                                                |

## 2. Disaster-Szenarien

### 2.1 Postgres-Datenbank korrupt / gelöscht

→ Schritt 3 (pg_restore aus letztem SeaweedFS-Backup)

### 2.2 S3-Bucket beschädigt

→ Object-Store-Restore aus extern (Borg/Restic/Wasabi), dann `verify:chain` zur
Integritätsprüfung

### 2.3 Server komplett verloren (Hardware-Schaden, Brand)

→ Alle Schritte: neuen Server provisionieren, Docker-Compose hochziehen,
pg_restore + Object-Store-Restore, Smoke-Test

### 2.4 Ransomware / unautorisierte Änderung

→ Object-Lock COMPLIANCE schützt GoBD-Dokumente und Audit-Archive vor
regulärem Überschreiben. Der Bucket `backups` selbst hat jedoch nur eine
90-Tage-Lifecycle-Regel, kein Object Lock und keine anwendungsseitige
Verschlüsselung. Eine vom Produktivsystem getrennte, verschlüsselte und
unveränderbare Off-Site-Kopie ist deshalb Pflicht. Danach `verify:chain`
ausführen — ein Hash-Chain-Bruch zeigt manipulierte Audit-Einträge auf.

## 3. Restore-Procedure (Postgres)

### Vorbereitung

Frische Postgres-Instanz hochziehen (z. B. via docker-compose, leere DB).
Jeder mutierende Restore verlangt entweder ein explizites `--target-url` oder
den gesondert bestätigten `--production-target`-Pfad. Einen impliziten Fallback
auf die produktive `DATABASE_URL` aus `.env` gibt es nicht.

Der Dump enthält PostgreSQL-ACLs und sicherheitsrelevante REVOKEs. Die
clusterweiten Rollen `taxtronik_app` und `taxtronik_owner` (S-01) müssen
deshalb **vor** `pg_restore` aus der gesicherten `.env` angelegt/synchronisiert
sein. Der Operator-Wrapper `./taxtronik restore` erledigt dies für alle Rollen
einschließlich `taxtronik_drill`. `restore.ts` prüft beide Rollen vor
`pg_restore` und bricht ab, bevor die Ziel-DB verändert wird, wenn eine fehlt
oder unzulässige Attribute trägt: `taxtronik_app` ohne Superuser-,
Clusterrechte und BYPASSRLS, `taxtronik_owner` mit genau den Attributen der
Migration `20261006160000` (NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
BYPASSRLS) und ohne Rollenmitgliedschaften.

Datenbankbezogene Rolleneinstellungen (`ALTER ROLE … IN DATABASE … SET`,
derzeit nur `lock_timeout = 5s` für `taxtronik_app` aus Migration
`20261007140000`, F-06) liegen in `pg_db_role_setting` des Clusters und sind
nicht Teil des `pg_dump`. Nach einem Restore in eine neu angelegte Datenbank
oder einen neuen Cluster fehlten sie bisher, obwohl das Migrationsledger die
Migration als angewendet führt. Seit Welle 15 setzt `restore.ts` sie nach allen
Vorprüfungen und unmittelbar vor `pg_restore` selbst in der Ziel-DB (Ausgabe
`Rolleneinstellungen gesetzt: …` bzw. `… bereits kanonisch`). Einzige Quelle ist
`CANONICAL_ROLE_SETTINGS` in `packages/db/src/restore-security.ts`; ein Test
bindet sie an alle Migrationen und an eine frisch migrierte Datenbank. Die
Sicherheitsabnahme nach `pg_restore` verlangt für `taxtronik_app` und
`taxtronik_owner` in der Ziel-DB genau diesen Satz (fail-closed bei fehlender,
abweichender oder zusätzlicher Einstellung). Die Restore-Verbindung braucht dafür
das Recht auf `ALTER ROLE` (Migrationsrolle `taxtronik` bzw. Superuser, wie bei
`./taxtronik restore`); ohne dieses Recht bricht der Restore **vor**
`pg_restore` ab. Zusätzliche Einstellungen der Dienstrollen entfernt die CLI
nicht still; sie bricht mit dem passenden
`ALTER ROLE <rolle> IN DATABASE <db> RESET <parameter>` als Hinweis ab.

Der Restore selbst läuft als Superuser `taxtronik` mit der `DATABASE_URL` der
Host-`.env`; app und worker verbinden danach als `taxtronik_owner` und
benötigen die im Dump enthaltenen Grants. Die verbindliche Sicherheitsabnahme
nach `pg_restore` prüft deshalb zuerst die Owner-Rolle: dieselben Attribute,
kein Objektbesitz und kein CREATE, SELECT auf allen öffentlichen Tabellen und
DML auf `tenant` aus dem Dump, keine UPDATE-/DELETE-/TRUNCATE-Rechte auf
`audit_log`, `audit_seal` und `audit_anchor`, kein DELETE/TRUNCATE auf
`audit_archive`, `_prisma_migrations` nur lesbar und auf keiner Tabelle
TRUNCATE, REFERENCES, TRIGGER oder MAINTAIN. Ein Dump von vor S-01 enthält
die Grants der Owner-Rolle nicht; die Abnahme scheitert dann mit dem Hinweis
auf diesen Ablauf. Solche Dumps werden wie andere ältere Dumps mit dem
passenden alten Release wiederhergestellt und anschließend per
`./taxtronik update` kontrolliert angehoben (die Migration vergibt die
Grants). Wie bei jeder gescheiterten Abnahme ist der Restore dann bereits
angewendet; Dienste nicht starten und mit dem alten Release erneut
wiederherstellen. `./taxtronik doctor` meldet fehlende Grants im laufenden
Betrieb als `DB_ROLE_LIVE_owner`.

Die S3-CLI vergleicht den Dump-Hash mit `BackupRecord`, solange die bisherige
Produktiv-DB noch lesbar ist. Nach vollständigem DB-Verlust ist genau diese
Referenz nicht verfügbar; der Restore bricht dann vor `pg_restore` ab. Der Betreiber übergibt in diesem Fall den Hash aus dem getrennten Manifest mit `--expect-sha256 <hex>` oder gibt das Objekt mit `--allow-unverified` ausdrücklich ungeprüft frei. Der in der Abbruchmeldung genannte Hash des geladenen Objekts ist kein Nachweis und muss mit dem Manifest abgeglichen werden. `--latest` wählt nur Objekte mit erfolgreichem `BackupRecord`; die `--latest`-Beispiele dieser Anleitung brauchen nach einem Verlust der Datenbank deshalb einen der beiden Schalter. Deshalb muss
der Off-Site-Prozess Hash/Größe/Key in einem getrennten, unveränderbaren oder
signierten Manifest sichern. Ein Hash, der nur zusammen mit dem Dump oder in
derselben verlustbetroffenen DB liegt, ist kein ausreichender DR-Nachweis.

### Schritt 3.1 — Verfügbare Backups listen

```bash
cd /opt/taxtronik
./taxtronik restore --list
```

Ausgabe (gekürzt):

```
Verfügbare Backups (12, neueste zuerst):
  2026-05-11T03:00:00.000Z  142.36 MB  pgdump/2026/05/11/taxtronik-20260511-0300.sql.gz
  2026-05-10T03:00:00.000Z  141.91 MB  pgdump/2026/05/10/taxtronik-20260510-0300.sql.gz
  …
```

### Schritt 3.2 — Restore (neueste Sicherung)

```bash
./taxtronik restore --latest --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

Wenn die Ziel-DB nicht leer ist (z. B. Teil-Schaden), explizit bestätigen:

```bash
./taxtronik restore --latest \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore \
  --confirm-overwrite
```

### Schritt 3.3 — Spezifische Sicherung wiederherstellen

```bash
./taxtronik restore \
  --key pgdump/2026/05/10/taxtronik-20260510-0300.sql.gz \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

### Schritt 3.4 — Lokale Kopie statt S3

Wenn der lokale Dump aus `backups/` bzw. `BACKUP_LOCAL_DIR` genutzt werden
soll, läuft der Restore bewusst ohne S3-Preflight:

```bash
./taxtronik restore \
  --file /opt/taxtronik/backups/taxtronik-20260510-0300.dump \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

### Schritt 3.5 — In-place-Produktionsrestore (nur DR)

Nur wenn ein isolierter Restore nicht genügt, darf die konfigurierte
Produktivdatenbank explizit gewählt werden:

```bash
./taxtronik restore --latest \
  --production-target \
  --confirm-overwrite \
  --confirm-production-restore RESTORE_TAXTRONIK_PRODUCTION_DATABASE \
  --release-version 1.2.3
```

Der Wrapper stoppt App, Worker und n8n vor `pg_restore`, verifiziert deren
Stillstand und lässt alle drei Dienste auch bei Fehler oder Erfolg gestoppt.
`--release-version` ist die explizite Betreiberbestätigung, zu welchem
Release-Vertrag das gewählte Backup gehört. Noch vor der Restore-Mutation wird
`.taxtronik.database-restored` mit Status `pending` angelegt. Ein Fehler lässt
diese persistente Writer-Sperre bestehen; nur ein vollständig erfolgreicher
Restore setzt den Status auf `ready`.

Nach dem Restore zuerst Audit-Chain, RLS/Rollen und Migrationsstand prüfen;
anschließend aktiviert `./taxtronik rollback 1.2.3` genau diesen einmalig
autorisierten, signierten Release-Vertrag. Das Rollback-Kommando startet
App/Worker/n8n selbst und entfernt die Autorisierung erst nach bestandenem
Health-/Readiness-Gate. Die Zielversion darf nach einem Restore nicht
weggelassen oder abweichend angegeben werden. `./taxtronik up`, `restart`,
`backup-full` und `deploy`/`update` bleiben bis dahin gesperrt. Direkte
`docker compose`-Aufrufe liegen außerhalb des CLI-Guards und sind in diesem
Zustand ausdrücklich verboten; den Marker nicht manuell löschen.

### Schritt 3.6 — Smoke-Test

Nach dem Restore prüft das Skript automatisch (kann mit `--no-smoke-test`
übersprungen werden):

- Anzahl Tenants + Audit-Einträge erreichbar
- Letzten Audit-Eintrag mit Hash dargestellt

Zusätzlich manuell:

```bash
pnpm verify:chain
```

Erwartete Ausgabe:

```
=== Tenant default (Kanzlei XYZ) ===
  Audit-Einträge geprüft: 12345
  Tages-Stempel geprüft: 365
  ✓ Kette intakt
  Archiv-Segmente: 4
  ✓ Archiv 1-5000 (5000 Einträge, SOFT, 1234.5 KB)
  ✓ Archiv 5001-10000 (5000 Einträge, SOFT, 1289.7 KB)
  …
```

Bei Bruch zeigt die CLI die genaue Audit-ID und den Grund.

### Schritt 3.7 — Tax-CMS-Datenbank (verwaltet)

Die TCMS-Datenbank ist eine eigene Datenbank mit eigenen Rollen; ihr Dump
(`tcms-db-<Zeit>.dump`, daneben `.sha256`) entsteht mit jedem
`./taxtronik backup`, jedem Update-Pflichtbackup, vor jedem
TCMS-Migrationsschritt und mit `./taxtronik tcms backup` lokal unter
`backups/` und im Bucket `backups` unter `tcmsdump/JJJJ/MM/TT/` (gleiche
90-Tage-Lifecycle-Regel wie der Hauptdump). Im Full-Backup liegt er unter
`database/` im verschlüsselten Archiv; `tcms-api` ist dabei wie App und Worker
gestoppt.

```bash
./taxtronik tcms restore --file backups/tcms-db-<Zeit>.dump \
  --confirm-overwrite RESTORE_TCMS_DATABASE
```

Ablauf: Argumente, Bestätigung und die SHA-256-Datei (Pflicht; genau eine
Zeile, die genau diesen Dump nennt – aus dem Bucket also Dump und `.sha256`
zusammen holen) werden vor jeder Wirkung geprüft. Dann wird `tcms-api` gestoppt, `tcms-db`
gestartet, das Archiv gelesen und der bisherige Stand nach
`backups/tcms-pre-restore/` gesichert. Danach werden die Rollen `tcms_owner`
und `tcms_app` samt Passwörtern aus `.env` angelegt bzw. angeglichen (Werte
nur über stdin), die Datenbank `tcms` neu angelegt und der Dump in einer
Transaktion eingespielt (Abbruch beim ersten Fehler; `tcms-api` bleibt dann
gestoppt). Zum Schluss stellt der Migrationsschritt Rechte und ausstehende
Migrationen her und prüft die Laufzeitrolle; erst dann startet `tcms-api`.
Aus dem Bucket wird ein Dump vorher mit `aws s3 cp` (Image wie bei
`backup-files`) in das Backup-Verzeichnis geholt.

Bei einem vollständigen DR zuerst die kanzleikonsole-Datenbank (3.5), dann den
TCMS-Dump **desselben** Sicherungszeitpunkts einspielen: Das Tax-CMS
referenziert Tenant-, Personen- und Mandanten-IDs der kanzleikonsole.
`TCMS_DB_SUPERUSER_PASSWORD` muss zum Volume `tcms-db-data` passen; auf einem
neuen, leeren Volume gilt der Wert aus der wiederhergestellten `.env`.
`TCMS_CODE_SCHLUESSEL` steht nur in der `.env`, nie im Dump. Fehlt er oder
passt er nicht zum Sicherungszeitpunkt, laufen nur offene Bestätigungscodes ab
(keine Datenverluste); ein neuer entsteht mit `./taxtronik tcms setup managed`
([Tax-CMS-Betrieb, Abschnitt 7](tcms-betrieb.md#7-backup-und-restore)). Lief
beim Backup eine Code-Schlüssel-Rotation, die Datei
`.taxtronik.tcms-code-key-rotation` aus dem Full-Backup zusammen mit der `.env`
zurücklegen.

### Schritt 3.8 — fibu-Datenbank (verwaltet)

Die fibu-Datenbank enthält die Finanzbuchführung samt Prüfkette (Ereignisse,
Tagessiegel, RFC-3161-Zeitstempel). Ihr Dump (`fibu-db-<Zeit>-<Suffix>.dump`,
daneben `.sha256`) entsteht mit jedem `./taxtronik backup`, jedem
Update-Pflichtbackup, vor jedem fibu-Migrationsschritt, mit
`./taxtronik fibu backup` und täglich per Host-Cron (01:45) lokal unter
`backups/` und im Bucket `backups` unter `fibudump/JJJJ/MM/TT/`. Im Full-Backup
liegt er unter `database/`; `fibu-api` und `fibu-worker` sind dabei gestoppt.
Das Archiv enthält zusätzlich, soweit vorhanden:

- `.taxtronik/fibu-geheim/` mit dem Siegel-Schlüsselring und allen
  fibu-Geheimnissen (Datenbankpasswörter, Dienst-Tokens, Akteursschlüssel; sie
  stehen nicht in der `.env`);
- den Sicherungsstempel `.taxtronik.fibu-backup-stamp`. Er belegt, dass es
  fibu-Bücher gab: Mit ihm beginnt `deploy` auf einem neuen Host keine leeren;
- den Release-Stand `.taxtronik.state` und bei laufender Token- oder
  Schlüsselrotation `.taxtronik.fibu-rotation`.

Die Laufzeitdateien unter `.taxtronik/fibu-laufzeit/` sind abgeleitet; die CLI
stellt sie beim nächsten Aufruf neu bereit.

**Der Ring gehört zum Dump.** Die Siegel sind HMACs mit Schlüsseln, die nur im
Ring liegen. Vor dem Restore `.env` und `.taxtronik/fibu-geheim/` desselben
Sicherungszeitpunkts (oder einen jüngeren Ring) zurücklegen; die CLI setzt die
Rechte (`0700`/`0600`) beim nächsten Aufruf.

```bash
./taxtronik fibu restore --file backups/fibu-db-<Zeit>.dump \
  --confirm-overwrite RESTORE_FIBU_DATABASE
```

**Ablauf.** Der Dump wird neben der bisherigen Datenbank eingespielt und geprüft;
erst dann tauschen beide den Namen. Einzelheiten:
[fibu-Betrieb, Abschnitt 7](fibu-betrieb.md#7-backup-und-restore-prüfkette-und-siegel).

1. Argumente, Bestätigung, `.sha256`, ein gültiger Ring und die
   Datenbankpasswörter werden vor jeder Wirkung geprüft.
2. `fibu-worker` und `fibu-api` stoppen; der bisherige Stand geht nach
   `backups/fibu-pre-restore/` (entfällt, wenn die Datenbank fehlt oder leer ist).
   Scheitert diese Sicherung, endet der Restore, und die Datenbank bleibt
   unverändert: Ursache beheben und wiederholen. Nur wenn `pg_dump` sie wegen eines
   Schadens nicht lesen kann, `--confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT`
   anhängen; sie bleibt dann als `fibu_ungesichert_<Zeit>` in `fibu-db`.
3. Der Dump wird in einer Transaktion in die neue Datenbank `fibu_restore_neu`
   eingespielt. Das braucht vorübergehend Platz für beide Datenbanken.
4. Dort müssen die fibu-Tabellen vorhanden sein, und jede Schlüssel-ID der Siegel
   muss im Ring stehen; sonst endet der Restore, und die Meldung nennt die
   fehlenden IDs und den Ausweg, falls dieser Ring endgültig verloren ist.
5. Eine Transaktion benennt die bisherige Datenbank in `fibu_vor_restore_<Zeit>`
   und die neue in `fibu` um.
6. `fibu-migrate` stellt Rechte und ausstehende Migrationen her. Nach einer
   weiteren Prüfung der Siegel fällt der Merker (siehe „Abbruch“) weg, dann
   startet `fibu-api`, die bisherige Datenbank wird gelöscht, und `fibu-worker`
   startet.

**Sperre.** Solange der Restore läuft (`.taxtronik/fibu-geheim/sperre`), enden
`deploy`, `update`, `rollback`, `backup-full`, jede fibu-Rotation und ein zweiter
Restore sofort mit `Ein anderer fibu-Vorgang laeuft`; `backup`, `fibu backup` und
der Zeitplan warten bis zu 30 Minuten. Umgekehrt endet auch der Restore sofort,
solange einer dieser Vorgänge läuft. Die Datei `sperre` nicht löschen. Einen Start
mit `docker start` verhindert sie nicht.

**Abbruch.** Bis zum Umbenennen bleibt eine vorhandene Datenbank `fibu`
unverändert; die Meldung nennt den Befehl, der die Dienste mit ihr wieder startet.
Gab es keinen gültigen Stand oder endet der Restore zwischen Umbenennen und
letzter Prüfung, bleibt der Merker `.taxtronik/fibu-geheim/restore-offen` stehen.
Solange er steht, verweigern `deploy`, `update`, `rollback`, jede fibu-Sicherung
und `backup-full` vor dem ersten Schritt, und die fibu-Dienste erhalten keine
Datenbankverbindung. Den Restore wiederholen, bei
einem beschädigten Dump mit einem anderen.

**Vollständiges DR.** Alle Dumps vom **selben** Sicherungszeitpunkt: fibu
referenziert Tenant-, Personen- und Mandanten-IDs der Konsole, und Dateien aus
fibu übernimmt die Konsole über die Abholtabelle. Reihenfolge:

1. Auf einem neuen Host zuerst die Werkzeuge selbst installieren: Docker Engine
   mit Compose v2, Git, Node.js, pnpm und `curl`
   ([Voraussetzungen](initial-deploy.md#voraussetzungen)), dazu `cron` für die
   tägliche Sicherung. Mit zurückgelegtem `.taxtronik.state` prüft `deploy` sie
   nur noch, auch beim 1-Klick-Weg mit Traefik.
2. Aus dem Full-Backup vor dem ersten `deploy` zurücklegen: `.env`,
   `.taxtronik.state`, `.taxtronik.fibu-backup-stamp`, `.taxtronik.fibu-rotation`
   (falls im Archiv) und `.taxtronik/fibu-geheim/`; den fibu-Dump aus `database/`
   mit seiner `.sha256` nach `backups/`.
3. Auf einem neuen Host jetzt die Volumes nach Abschnitt 4 füllen. Sie müssen
   dafür leer sein; `deploy` und 3.5 starten SeaweedFS und Redis, danach sind sie
   es nicht mehr. Container, an denen `docker inspect` die Namen zeigt, gibt es
   noch nicht: `compose_seaweed_data`, `compose_redis_data`, `compose_n8n_data`
   und beim Traefik-Weg `compose_traefik_acme` (mit `COMPOSE_PROJECT_NAME` dessen
   Wert statt `compose`). `docker run -v` legt sie leer an. Compose übernimmt sie
   später und warnt nur, dass es sie nicht selbst angelegt hat.
4. Auf einem neuen Host `./taxtronik deploy`. Es bezieht die Images, startet die
   Datenbankserver und hält an der leeren fibu-Datenbank an. Dieser Abbruch ist
   gewollt; Stempel und Dump dafür nicht wegräumen. Fragt es nach Kanzlei und
   Administrator, sind die Angaben vorläufig: 3.5 ersetzt sie.
5. Konsole-Datenbank (3.5), bei verwaltetem Tax-CMS danach dessen Dump (3.7). Auf
   einem neuen Host außerdem den n8n-Dump einspielen und `revoke-all-sessions`
   ausführen (Abschnitt 4).
6. `./taxtronik fibu restore` wie oben. Der Befehl läuft auch, solange die
   Schreibdienste der Konsole nach 3.5 gesperrt sind.
7. `./taxtronik rollback <version>` mit der in 3.5 bestätigten Version. Es braucht
   `.taxtronik.state` und startet Konsole und fibu, fibu ohne Migrationsschritt:
   deshalb erst nach dem fibu-Restore. `deploy` ist nach 3.5 bis dahin gesperrt.
   Wurde 3.5 nicht ausgeführt, entfällt dieser Schritt.
8. `./taxtronik deploy`. Erst dieser Lauf plant die tägliche fibu-Sicherung in der
   crontab des neuen Hosts, sichert die fibu-Datenbank neu und startet ein
   verwaltetes Signal. `rollback` tut nichts davon.
9. `./taxtronik doctor` lesen: `FIBU_DATENBANK`, `FIBU_RESTORE` (nur bei
   offenem Merker), `FIBU_SIEGEL`, `FIBU_ZEITSTEMPEL`, `FIBU_BACKUP_ZEITPLAN` und
   `FIBU_BACKUP`. Die beiden letzten müssen `OK` melden (mit
   `FIBU_BACKUP_SCHEDULE=off` ist der Zeitplan nur `INFO`).

Das Superuser-Passwort (`.taxtronik/fibu-geheim/db-superuser-passwort`) muss zum
Volume `fibu-db-data` passen; auf einem neuen Volume gilt der Wert aus der
wiederhergestellten Ablage. Einzelheiten und Fehlerbilder:
[fibu-Betrieb, Abschnitt 7](fibu-betrieb.md#7-backup-und-restore-prüfkette-und-siegel);
offene Zeitstempel der Siegel stempelt die Konsole nach (Abschnitt 10 dort).

## 4. Restore-Procedure (SeaweedFS)

### Bevorzugt: versiegeltes Full-Backup (Single-Node)

`./taxtronik backup-full` erzeugt einen gemeinsamen Recovery Point: Während
App, Worker und n8n gestoppt sind, werden beide Postgres-Datenbanken und die
sichtbaren Bucket-Bytes gesichert; danach folgen Cold-Snapshots von
`seaweed_data`, `redis_data` und `n8n_data`. Beim verwalteten Traefik-Weg kommt
das kurz gestoppte ACME-Volume hinzu. Die gesamte Nutzlast einschließlich `.env`
wird als `full-backup.tar.age` verschlüsselt. Daneben liegen nur das Ed25519-
signierte SHA-256-Manifest und seine Signatur.

Auf einem frischen, isolierten Restore-System (Produktiv-`.env` ist noch nicht
nötig):

```bash
./taxtronik backup-verify /vault/full/<id> /offline/backup-manifest-public.pem
./taxtronik backup-decrypt /vault/full/<id> /restore/<id> \
  /offline/age-identity.txt /offline/backup-manifest-public.pem
```

`backup-decrypt` verlangt ein leeres Ziel und prüft vor dem Entschlüsseln die
Signatur und alle Hashes. Danach prüft es die Dateinamen und die
PostgreSQL-Custom-Formatkennung der Haupt- und n8n-Dumps sowie die
Archivstruktur der Pflicht-Volume-TARs und eines vorhandenen Traefik-ACME-TARs.
Ob die Datenbanken vollständig wiederherstellbar sind, zeigt der Restore-Drill.
Nach erfolgreicher Strukturprüfung enthält
`/restore/<id>` unter anderem:

```text
.env
.taxtronik.tcms-code-key-rotation  # nur während einer TCMS-Code-Schlüssel-Rotation
database/                       # taxtronik- und n8n-Custom-Dumps
object-store-byte-export/       # sichtbare Bytes als Notfallquelle
volumes/
  seaweedfs-data.tar.gz         # inkl. Versionen/Delete Marker/Lock-Metadaten
  redis-data.tar.gz
  n8n-data.tar.gz
  traefik-acme.tar.gz             # nur bei DEPLOYMENT_METHOD=traefik
```

Die Named Volumes ausschließlich in einer **leeren isolierten Installation**
rehydrieren. Zielvolumen zuerst explizit ermitteln (`docker inspect … .Mounts`),
Leere prüfen und dann mit dem gepinnten Alpine-Image entpacken; niemals über
ein bestehendes Produktivvolume schreiben:

```bash
docker run --rm \
  -v <leeres-seaweed-volume>:/target \
  -v /restore/<id>/volumes:/backup:ro \
  alpine:3.24@sha256:294b683cb724975bec92580e1e685676bd4b50bda910ddb8c51d4cabeaec77e6 \
  sh -ec 'test -z "$(ls -A /target)"; tar -xzf /backup/seaweedfs-data.tar.gz -C /target'
```

Für `redis-data.tar.gz`, `n8n-data.tar.gz` und – falls vorhanden –
`traefik-acme.tar.gz` analog. Anschließend
Postgres-Infrastruktur mit der wiederhergestellten `.env` starten, den
TaxTronik-Dump über `./taxtronik restore --file … --target-url …` und den
n8n-Dump per `pg_restore --single-transaction --exit-on-error` einspielen.
Vor dem Start von App und Worker `./taxtronik revoke-all-sessions` ausführen
(siehe [Redis-Stand und Sitzungen](#redis-stand-und-sitzungen)).
Erst danach App/Worker/n8n starten. Pflichtprüfungen: `restore-selftest`/
Audit-Chain, App-Health + Deploy-Readiness, Login, n8n-Credential-Entschlüsselung,
Dokument-Download sowie Stichproben von VersionId/Retention/Delete Markern.

### Redis-Stand und Sitzungen

`redis_data` enthält neben den BullMQ-Queues die Sitzungswiderrufe, den
TOTP-Wiederholschutz und Anmeldesperren. Ein älterer Redis-Stand kennt
spätere Abmeldungen, Deaktivierungen und Sperren nicht mehr. Bereits
widerrufene Mitarbeiter- und Portalsitzungen wären dann bis zum Ende ihrer
24-Stunden-Lebensdauer wieder gültig; die CVP-Nachprüfung vom 20.11.2026 hat
das mit zwei Webinstanzen nachgewiesen.

Nach jedem Zurückspielen von `redis_data` und nach jedem Redis-Failover deshalb
vor dem Start von App und Worker:

```bash
./taxtronik revoke-all-sessions
```

Das Kommando setzt im laufenden Redis-Container den globalen Stichtag
`revoke:all` auf die Redis-Serverzeit und liest ihn nach. Alle bis dahin
ausgestellten Sitzungen beider Oberflächen sind danach ungültig; neue
Anmeldungen funktionieren sofort. Der Stichtag gilt 30 Tage und wird nie
zurückgesetzt. Den TOTP-Wiederholschutz (90 Sekunden) und abgelaufene
Anmeldesperren stellt das Kommando nicht wieder her.

Das Verfahren stellt Werkzeuge und eine versionstreue Cold-Quelle bereit. Eine
belastbare Wiederanlaufgarantie entsteht erst durch den unten beschriebenen
isolierten Vollsystem-Drill auf der realen Betreiber-Infrastruktur.

### Variante 0: Lokaler Bucket-Export (`backup-files`)

Für kleine Single-Node-Installationen kann zusätzlich zum DB-Backup eine
lokale Byte-Kopie der Kanzleidateien erzeugt werden:

```bash
./taxtronik backup-files
```

Ziel:

```text
backups/
  object-store/
    20260618-013000/
      gobd/
      gwg/
      general/
      staff-private/
      manifest.txt
```

Restore in frisch initialisierte Buckets (nach `seaweedfs-init`):

```bash
set -a
. ./.env
set +a

docker run --rm --network taxtronik \
  -e AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
  -e AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
  -e AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
  -v "$PWD/backups/object-store/20260618-013000:/backup:ro" \
  amazon/aws-cli:latest@sha256:b0102d2269f87d8531d931c1a59e248101ace586886e6c077058d94c1c37b846 \
  --endpoint-url http://seaweedfs:8333 s3 sync /backup/gobd s3://gobd --only-show-errors
```

Für `gwg`, `general` und `staff-private` analog wiederholen.

Grenze: Dieser Export ist eine Datei-Byte-Kopie. Er erhält nicht zuverlässig
alle Object-Lock-/Versioning-Metadaten des Object-Stores. Für GoBD-/GwG-
Nachweistreue ist zusätzlich Variante A oder B Pflicht.

> **Wichtig seit persistierter `storageVersionId`:** `backup-files`/`aws s3
sync` kopiert nur
> die sichtbaren Bytes, nicht die bisherigen S3-Version-IDs oder verdeckte
> Versionen hinter Delete Markern. Beim Rückspielen entstehen neue Version-IDs
> und durch Bucket-Defaults gegebenenfalls neue Retention-Zeiträume. Die in
> `document_version.storage_version_id` gespeicherten IDs passen danach nicht
> mehr. Variante 0 ist daher nur eine Notfall-Bytequelle, kein rechtssicherer
> 1:1-Restore. Ein Einsatz erfordert eine inventarisierte Zuordnung auf die neu
> erzeugten Versionen, fachliche Prüfung der Retention und einen kontrollierten
> DB-Backfill. Legacy-Zeilen mit NULL-VersionId sowie alte Delete Marker müssen
> separat inventarisiert werden.

### Variante A: SeaweedFS-Backup auf getrennten Cluster (empfohlen)

SeaweedFS dokumentiert Offline-/Snapshot-Verfahren unter
[Data Backup](https://github.com/seaweedfs/seaweedfs/wiki/Data-Backup) und
einen laufenden zweiten SeaweedFS-Zielcluster unter
[Async Backup](https://github.com/seaweedfs/seaweedfs/wiki/Async-Backup).
Das konkrete Verfahren muss gegen die eingesetzte SeaweedFS-Version getestet
werden. Weder ein generischer S3-Mirror noch bloße Filer-Replikation darf ohne
Restore-Nachweis als Garantie für S3-Version-IDs, Delete Marker und
Object-Lock-Retention dokumentiert werden.

Restore: nach dem gewählten SeaweedFS-Verfahren in einen isolierten Zielcluster;
danach Versionen, Retention und Stichproben-Downloads prüfen, bevor die App auf
den Zielcluster umgeschaltet wird.

### Variante B: Borg/Restic File-Level-Backup

Wenn Object-Store-Daten direkt auf dem Filesystem liegen (Single-Node-Deploy),
kann ein vollständiger Snapshot des gesamten `seaweed_data`-Volumes eine
Option sein. Eine Dateikopie während laufender Schreibvorgänge ist nicht
automatisch konsistent; SeaweedFS muss nach dem gewählten offiziellen
Backup-Verfahren quiesziert/gestoppt oder der Volume-Snapshot nachweislich
crash-konsistent erstellt werden. Restore zunächst isoliert und gegen S3-
Versionen/Object-Lock-Metadaten prüfen.

> **Achtung:** Object-Lock-COMPLIANCE-Bestände dürfen NICHT überschrieben
> werden. Backup-Tools müssen nur lesen, nicht schreiben.

## 5. Audit-Chain-Rekonstruktion bei Datenverlust

Wenn aus Postgres nur ein Teil-Backup verfügbar ist (z. B. ältere Sicherung),
aber die Audit-Archive in SeaweedFS unbeschädigt sind, läuft die
Chain-Verifikation so:

1. pg_restore mit dem alten Backup → DB ist auf altem Stand
2. `verify:chain` läuft, prüft DB-Einträge bis zum letzten Eintrag
3. Für jedes Archive-Segment in SeaweedFS: Datei wird geladen, NDJSON gegen
   `firstPrevHash` und `lastThisHash` aus dem `audit_archive`-Datensatz
   verifiziert
4. Wenn die Datei mit `lastThisHash` des Archivs endet und der nächste
   DB-Eintrag mit diesem Wert als `prev_hash` beginnt, ist die Chain
   nahtlos

Ergebnis: Die GoBD-relevante Audit-Spur ist auch nach Teil-Datenverlust
beweisbar lückenlos, solange Object-Lock-Bestände erhalten sind.

## 6. RTO / RPO

| Metrik           | Wert                                                      | Maßnahme                                                                                        |
| ---------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **DB-RTO-Ziel**  | < 2 Stunden                                               | Nur Postgres-Restore + Smoke-Test; noch keine gemessene Vollsystem-Garantie                     |
| **DB-RPO-Ziel**  | < 24 Stunden                                              | Gilt nur bei erfolgreichem täglichem Worker-Backup und externem Monitoring                      |
| **Dokument-RPO** | Betreiberabhängig                                         | Zeitpunkt des letzten erfolgreichen, offsite bestätigten Full-Backups bzw. externer Replikation |
| Audit-Archive    | 0 nur für erfolgreich extern erhaltene, rotierte Segmente | Object Lock schützt nicht gegen Verlust des gesamten lokalen Storage-Standorts                  |

RTO und RPO sind Zielwerte. Ein belastbarer SLA-Wert entsteht erst aus
protokollierten Vollsystem-Drills einschließlich Entschlüsselung, Cold-Volume-
Rehydrate, Dokument-Store, `.env`/Keys, n8n und Anmeldung. Der automatische
Worker-/CI-Drill prüft weiterhin nur Postgres und Audit-Chain; er ersetzt den
Betreiber-Vollsystem-Drill nicht.

## 7. Backup-Test-Routine (empfohlen)

Mindestens vierteljährlich auf einem vollständig isolierten Zielhost:

1. Neueste Offsite-Version anhand Receipt/VersionId beziehen; Manifest mit dem
   offline Public Key prüfen und mit der offline age-Identity entschlüsseln.
2. Leere Named Volumes anlegen und alle drei Cold-Snapshots rehydrieren.
3. TaxTronik- und n8n-Dump in eine frische Postgres-Instanz einspielen.
4. Exakt die im Manifest gebundene Release-Version starten.
5. `pnpm verify:chain`, Health und Deploy-Readiness ausführen.
6. Manuellen Passwort/TOTP-Login und, sofern eingesetzt, einen Hardware-only-
   Login mit beiden getrennt verwahrten Testschlüsseln durchführen. Dabei
   prüfen, dass `NEXTAUTH_URL` weiterhin zur registrierten WebAuthn-RP-ID und
   Origin passt, die nichtleere `WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST`
   wiederhergestellt ist (auch im Worker) und DNS/TLS-Egress des Workers zum
   FIDO Metadata Service sowie zu den benötigten CA-CRL-Endpunkten
   funktioniert. Die restaurierte BLOB-Seriennummer in der Tabelle
   `fido_mds_trust_state` ohne App-Tabellenrechte gegen den letzten extern
   dokumentierten Stand prüfen und die Migration des transaktionalen
   Exact-Serial-Guards verifizieren.
   Ein vollständiges DB-Rollback kann auch diesen lokalen Monotonie-Anker
   zurücksetzen; deshalb muss vor dem ersten Hardwaretest ein Lauf des
   Worker-Jobs `fido-mds-refresh` einen aktuellen MDS-BLOB erfolgreich neu
   verifiziert haben (Admin-Seite „Jobs“). Ein mitrestaurierter Snapshot im
   Anker genügt dafür nicht: Die App akzeptiert nur einen höchstens eine
   Stunde alten Prüfzeitpunkt und sperrt bis dahin. Anschließend n8n-Credential-Test,
   Dokument-Download sowie VersionId-/Retention-/Delete-Marker-Stichprobe
   durchführen.
7. Gemessene RTO, Recovery-Point-Zeit, Abweichungen und Verantwortliche in der
   DSGVO-/GoBD-Verfahrensdokumentation ablegen.
8. Entschlüsseltes Staging und Drill-Secrets nach Freigabe sicher beseitigen.

Der Lauf gilt nur als bestanden, wenn alle Schritte erfolgreich waren. Eine
reine `backup-verify`-/TAR-Strukturprüfung ist noch kein Restore-Drill.

Zusätzlich kann für häufigere DB-only-Prüfungen eine frische
Postgres-Instanz genutzt werden:

1. `./taxtronik restore --latest --target-url postgres://test/test --no-smoke-test`
2. `pnpm verify:chain` gegen Test-DB
3. Ergebnis als eingeschränkten **DB-Drill** (nicht Vollsystem) eindeutig
   dokumentieren

### 7.1 Automatisierter Restore-Selbsttest (CI)

Zusätzlich zum vierteljährlichen manuellen Test läuft bei jedem CI-Durchlauf
ein automatisierter Backup→Restore-Roundtrip (Job `restore` in
`.forgejo/workflows/ci.yml`, nach dem `db`-Job). Er fährt den ECHTEN
Code-Pfad — kein Parallel-Reimplementat:

1. `runner.ts --out-file` erzeugt einen `pg_dump` (identische Flags wie das
   Produktiv-Backup) der migrierten + geseedeten Quell-DB als lokale Datei.
2. `restore.ts --file` spielt diese Datei via `pg_restore` (identische Flags,
   `--single-transaction --exit-on-error`, Smoke-Test) in eine frische
   Ziel-DB `taxtronik_restore_<Zufallskennung>` ein.
3. **Assertion A:** Zeilenzahl-Vergleich Quelle ↔ Ziel für die wichtigsten
   Tabellen (`tenant`, `audit_log`, `client`, `document`, `invoice`).
4. **Assertion B:** Verbindung als `taxtronik_app`, RLS sowie kritische
   Grants/REVOKEs auf Audit-Tabellen und GwG-SECURITY-DEFINER-Funktionen; die
   neue App-Verbindung muss die von `restore.ts` gesetzte Rolleneinstellung
   `lock_timeout = 5s` sehen (Welle 15).
5. **Assertion C (compliance-kritisch):** `verify:chain` auf der
   wiederhergestellten DB. Die CI ergänzt zwei verkettete Ereignisse auf
   einer eigenen Quellkopie. Der richtige vorab festgehaltene Hash muss
   nach dem Restore übereinstimmen, ein abweichender Kontrollwert scheitern.
6. **Assertion D (S-01):** Worker-Backup und Restore-Drill ohne Superuser —
   `pg_dump` als `taxtronik_owner`, Wegwerf-DB und `pg_restore` als
   `taxtronik_drill` ohne die `DEFAULT ACL`-Einträge, Zeilenzahl-Vergleich für
   `tenant`, `audit_log` und `client` (Artefakt `testbericht-restore-drill.log`).

> Hinweis: `pg_restore --clean --if-exists` in eine frische DB erzeugt
> harmlose Notices (`DROP … IF EXISTS` auf noch nicht existente Objekte). Das
> ist normal; nur echte Fehler brechen den Restore via `--exit-on-error`.

**Lokal ausführen**. Der Test liest die angegebene Dev- oder Test-DB, erstellt
ein zufällig benanntes Ziel und entfernt es nach seinem Lauf. Bei leerem
Audit-Log weist der Bericht die fehlende Nachweismöglichkeit für die Kette aus.

```bash
DATABASE_URL=postgresql://taxtronik:…@localhost:5432/taxtronik \
DATABASE_APP_URL=postgresql://taxtronik_app:…@localhost:5432/taxtronik \
  bash scripts/restore-selftest.sh
```

**Air-Gapped-/manuelle Sicherung:** Der `--out-file`/`--file`-Modus taugt auch
für Backups ohne Object-Store. Dump exportieren, Datei auf ein getrenntes
Medium transferieren, später per `--file` wiederherstellen:

```bash
# Export (kein S3, kein BackupRecord, reiner Dump):
pnpm --filter @taxtronik/web exec tsx src/server/backup/runner.ts \
  --out-file /sicher/taxtronik.dump

# Restore aus der lokalen Datei (DB-Hash-Verifikation entfällt — Datei-Quelle):
./taxtronik restore --file /sicher/taxtronik.dump \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore \
  --confirm-overwrite
```

## 8. Checkliste „Server kompletter Neuaufbau"

- [ ] Frische VM/Server bereitgestellt
- [ ] Docker + Compose installiert
- [ ] taxtronik-Repo ausgecheckt; `TAXTRONIK_VERSION` aus der gesicherten `.env`
      pinnt das passende Release-Image (Registry-Modus: kein Build nötig)
- [ ] Full-Backup mit offline Public Key verifiziert und mit offline age-Identity
      in ein leeres, geschütztes Ziel entschlüsselt
- [ ] `.env` aus dem verschlüsselten Backup wiederhergestellt
- [ ] Leere `seaweed_data`-/`redis_data`-/`n8n_data`-Volumes aus Cold-Snapshots
      rehydriert; Version-/Retention-Stichprobe vorbereitet
- [ ] `docker compose up -d postgres redis seaweedfs clamav` (Infra)
- [ ] `./taxtronik revoke-all-sessions` nach dem Rehydrieren von `redis_data`
      ([Redis-Stand und Sitzungen](#redis-stand-und-sitzungen))
- [ ] `pnpm install`
- [ ] `pnpm db:migrate:deploy` (DB-Schema bauen)
- [ ] `./taxtronik restore --latest --target-url <postgres-url>`
- [ ] Rolleneinstellung `lock_timeout=5s` für `taxtronik_app` gesetzt: Sie
      liegt im Cluster, nicht im Dump. `./taxtronik restore` setzt und prüft sie
      seit Welle 15 selbst (Ausgabe „Rolleneinstellungen gesetzt“ oder „bereits
      kanonisch“, danach „Rollenrechte, Rolleneinstellungen und RLS geprüft“);
      ein manuelles `ALTER ROLE` entfällt. Kontrollabfrage unter
      [Datenbankverbindungen](day-2-operations.md#datenbankverbindungen)
- [ ] n8n-DB-Dump eingespielt; n8n-Volume und `N8N_ENCRYPTION_KEY` gehören zum
      gleichen Recovery Point
- [ ] Verwaltetes Tax-CMS: TCMS-Dump desselben Recovery Points mit
      `./taxtronik tcms restore` eingespielt (Schritt 3.7)
- [ ] Verwaltetes fibu: `.taxtronik/fibu-geheim/` (Siegel-Schlüsselring, Geheimnisse) aus dem
      Full-Backup zurückgelegt, dann fibu-Dump desselben Recovery Points mit
      `./taxtronik fibu restore` eingespielt; doctor ohne `FEHLT FIBU_SIEGEL` (Schritt 3.8)
- [ ] SeaweedFS-Cold-Snapshot gestartet; Byte-Export nur als Notfallalternative
- [ ] `pnpm verify:chain` läuft sauber durch
- [ ] App + Worker starten: `pnpm dev` (oder Production-Setup)
- [ ] Manueller Passwort/TOTP-Login und ggf. Hardware-only-Login mit passender
      RP-ID/Origin, wiederhergestellter AAGUID-Allowlist (App und Worker),
      erfolgreichem FIDO-MDS-/CA-CRL-Egress und erfolgreichem Lauf von
      `fido-mds-refresh`; restaurierter
      `fido_mds_trust_state` gegen externen Stand geprüft; beide Testschlüssel
      einzeln geprüft; Exact-Serial-Guard aus der App-Transaktion funktionsfähig
- [ ] Wiederherstellung in DSGVO-Verarbeitungsverzeichnis vermerken

## 9. Rollback auf eine vorherige Version

Vollständiger Prozess inkl. Expand/Contract-Konvention:
[release.md](release.md). Kurzfassung:

### 9.1 Nur App zurück (keine Migrationen seit dem letzten Update)

```bash
# Automatisch auf den vorherigen Stand (aus .taxtronik.state) zurueck:
./taxtronik rollback
# Oder explizit auf einen signierten früheren Release-Vertrag:
./taxtronik rollback <vorherige-version>
```

Registry-Images sind versioniert — das ist ein reiner Re-Pin, die Datenbank
bleibt unangetastet. Dank Expand/Contract-Konvention verträgt die N-DB den
N−1-Code.

### 9.2 Rollback über Migrationen hinweg (letzte Option)

`./taxtronik deploy`/`update` legen vor jeder Migration automatisch ein Backup an
(Skip nur beim Erstdeploy). Pfad zurück:

1. Backup von **vor** der Migration einspielen (Abschnitt 3; bei gefüllter
   Produktiv-DB ausschließlich mit `--production-target`, exakter
   Produktionsbestätigung, `--confirm-overwrite` und passender
   `--release-version`)
2. `./taxtronik rollback <vorherige-version>` explizit ausführen; die CLI prüft Tag,
   Commit sowie Web- und Worker-Digest gemeinsam und startet keine Migration
3. `pnpm verify:chain` — Audit-Kette muss intakt sein

> **Achtung:** Alle Daten, die nach dem Backup entstanden sind, gehen
> verloren. Vorher prüfen, ob ein Fix-Forward (Patch-Release) der bessere Weg
> ist.

## Volume-Inventar & Backup-Status

| Volume / DB          | Inhalt                                          | Backup                                                           |
| -------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| Postgres `taxtronik` | App-Daten (Mandanten, Rechnungen, Audit-Chain)  | `backup` (DB-only) und quiesziertes `backup-full`                |
| Postgres `n8n`       | n8n-Credentials + Ausführungshistorie           | quieszierter Custom-Dump im `backup-full`                        |
| `seaweed_data`       | GoBD-/GwG-Objekte inkl. Store-Metadaten         | Cold-Volume-Snapshot im `backup-full`; Byte-Export zusätzlich    |
| `n8n_data`           | n8n-Config inkl. `encryptionKey`                | Cold-Volume-Snapshot im gleichen `backup-full`                   |
| `redis_data`         | BullMQ-Queues, Sitzungswiderrufe, Sperren (AOF) | Cold-Volume-Snapshot im gleichen `backup-full`                   |
| `traefik_acme`       | ACME-Konto und TLS-Zertifikate                  | bei verwaltetem Traefik im gleichen `backup-full`                |
| `clamav_data`        | Virensignaturen                                 | bewusst NICHT gesichert (Auto-Download)                          |
| `eric_logs`          | ERiC-Protokolle (Lizenzpflicht)                 | Volume-Snapshot beim Betreiber                                   |
| `tcms-db-data`       | Tax-CMS-Datenbank `tcms` (verwaltet)            | Custom-Dump in `backup`/`update`/`tcms backup` und `backup-full` |

Wiederherstellung n8n: Volume `n8n_data` + Postgres-`n8n`-Dump zusammen
einspielen; `N8N_ENCRYPTION_KEY` in der `.env` muss zum gesicherten Stand passen
(sonst sind die Credentials unentschlüsselbar).
