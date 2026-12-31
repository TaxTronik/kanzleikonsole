# Disaster-Recovery-Runbook

Was tun, wenn die taxtronik-Installation einer Kanzlei beschädigt ist oder
ausfällt? Dieses Runbook beschreibt den Wiederherstellungs-Pfad.

> **Voraussetzung:** Der Worker erzeugt täglich um 01:00 UTC einen vollständigen
> Dump direkt im S3-Backup-Bucket und liefert erfolgreiche `BackupRecord`-
> Einträge. `./taxtronik backup` erzeugt bei Bedarf einen zusätzlichen
> manuellen Dump in S3 **und** lokal unter `backups/` bzw.
> `BACKUP_HOST_DIR`. Der automatische
> Tagesjob besitzt dagegen keine lokale Kopie. Audit-Archive werden wöchentlich
> vom Worker gerollt (siehe `audit-rotate`).
>
> Wichtig: Das Postgres-Backup enthält Dokument-Metadaten und Storage-Keys,
> aber nicht die Datei-Bytes der Kanzleidokumente. Diese liegen in SeaweedFS.

## 1. Was wird gesichert?

| Datenklasse                 | Wo liegt es?                                                                 | Wie wird es gesichert?                                                                                               | Wie wird es wiederhergestellt?                         |
| --------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Stammdaten + Bewegungsdaten | Postgres                                                                     | täglicher Worker-`pg_dump --format=custom --compress=6` → Bucket `backups`; manuelle Operator-Läufe zusätzlich lokal | `./taxtronik restore` (siehe Schritt 3)                |
| Dokumente / Belege          | Object-Store-Bucket `gobd` / `gwg` / `general` / `staff-private` / `eingang` | `backup-full` mit quiesziertem SeaweedFS-Cold-Snapshot; `backup-files` nur zusätzliche Byte-Kopie                    | Cold-Volume-Restore aus verschlüsseltem Offsite-Backup |
| Audit-Log (aktuell)         | Postgres `audit_log`                                                         | im pg_dump enthalten                                                                                                 | mit pg_restore zurück                                  |
| Audit-Archive (gerollt)     | SeaweedFS `gobd/tenants/.../audit-archive/...ndjson`                         | Object-Lock COMPLIANCE 10 J.                                                                                         | bleibt erhalten — `verify:chain` rekonstruiert Chain   |
| Tagesversiegelungen         | Postgres `audit_seal`                                                        | im pg_dump enthalten                                                                                                 | mit pg_restore zurück                                  |
| Tax-CMS (verwaltet)         | eigene Datenbank `tcms` im Container `tcms-db`                               | `backup`, `update`, `tcms backup`: Custom-Dump lokal + Bucket `backups` (`tcmsdump/…`); im `backup-full` quiesziert  | `./taxtronik tcms restore` (Abschnitt 3.7)             |
| fibu (verwaltet)            | eigene Datenbank `fibu` im Container `fibu-db` (mit Prüfkette)               | `backup`, `update`, `fibu backup`, täglich per Host-Cron: Dump lokal + Bucket (`fibudump/…`); im `backup-full`       | `./taxtronik fibu restore` nach 3.5 (Abschnitt 3.8)    |
| fibu-Ablage (Ring, Secrets) | `.taxtronik/fibu-geheim/` am Server (nie im Dump)                            | im `backup-full` age-verschlüsselt, samt Sicherungsstempel; zusätzlich Tresor                                        | zurücklegen vor dem ersten `deploy` (Abschnitt 3.8)    |
| Konfiguration (.env)        | Datei am Server                                                              | außerhalb taxtronik (z. B. Ansible-Vault)                                                                            | manuell                                                |
| TLS-Zertifikate             | Reverse-Proxy                                                                | außerhalb taxtronik                                                                                                  | manuell                                                |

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
clusterweiten Rollen `taxtronik_app`, `taxtronik_owner` (S-01) und
`taxtronik_portal` müssen
deshalb **vor** `pg_restore` aus der gesicherten `.env` angelegt/synchronisiert
sein. Der Operator-Wrapper `./taxtronik restore` erledigt dies für alle Rollen
einschließlich `taxtronik_drill`. `restore.ts` prüft die drei genannten Rollen vor
`pg_restore` und bricht ab, bevor die Ziel-DB verändert wird, wenn eine fehlt
oder unzulässige Attribute trägt: `taxtronik_app` ohne Superuser-,
Clusterrechte und BYPASSRLS, `taxtronik_owner` mit genau den Attributen der
Migration `20261006160000` (NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
BYPASSRLS) und ohne Rollenmitgliedschaften.

#### Gefüllte Zieldatenbank

Ein Dump kennt nur die Tabellen seines eigenen Standes. In eine Datenbank mit
späteren Migrationen lässt er sich nicht einspielen, weil deren Objekte auf den
älteren aufbauen. Der Restore ersetzt eine gefüllte Zieldatenbank deshalb:

1. Er legt daneben eine neue Datenbank an, spielt den Dump dort ein und führt
   die Sicherheitsabnahme aus. Die bisherige Datenbank bleibt dabei unberührt.
2. Erst nach bestandener Abnahme tauscht er beide Namen in einer Transaktion.
3. Der bisherige Stand bleibt als `<datenbank>_vor_restore_<zeitpunkt>_<kennung>`
   erhalten. Verbindungen dorthin sind gesperrt; der Name steht in der Ausgabe.

Scheitert der Lauf oder wird er abgebrochen, gilt weiter die bisherige
Datenbank. Reste eines abgebrochenen Laufs (`<datenbank>_restore_neu_…`)
entfernt der nächste Restore in dasselbe Ziel.

Platzbedarf: Bis zum Löschen des bisherigen Stands liegen beide Datenbanken im
Postgres-Volume. Vorher den freien Platz prüfen. Nach der fachlichen Abnahme
den bisherigen Stand löschen, weil er personenbezogene Daten enthält, für die
weder Löschläufe noch Sicherungen gelten:

```bash
docker exec -it taxtronik-postgres psql -U taxtronik -d postgres \
  -c 'DROP DATABASE "<name aus der Ausgabe>"'
```

Dasselbe Verfahren gilt für die Datenbank eines neuen Servers: Sie ist leer,
trägt aber Standardrechte der Erstinstallation, die sonst auf die eingespielten
Tabellen übergingen. `--confirm-overwrite` ist dafür nur mit
`--production-target` nötig.

Eine gefüllte Produktivdatenbank (Datenbank aus `DATABASE_URL`) lehnt
`--target-url` ab, auch mit `--confirm-overwrite`: Nur `--production-target`
stoppt die Dienste vor dem Austausch und sperrt ihren Start bis zum passenden
Release.

Datenbankbezogene Rolleneinstellungen (`ALTER ROLE … IN DATABASE … SET`,
etwa `lock_timeout = 5s` für `taxtronik_app` und die Zeitgrenzen von `taxtronik_portal`)
liegen in `pg_db_role_setting` des Clusters und sind nicht Teil des `pg_dump`. `restore.ts`
setzt sie nach allen Vorprüfungen und unmittelbar vor `pg_restore` selbst in der Ziel-DB (Ausgabe
`Rolleneinstellungen gesetzt: …` bzw. `… bereits kanonisch`). Einzige Quelle ist
`CANONICAL_ROLE_SETTINGS` in `packages/db/src/restore-security.ts`; ein Test
bindet sie an alle Migrationen und an eine frisch migrierte Datenbank. Die
Sicherheitsabnahme nach `pg_restore` verlangt für die Dienstrollen genau diesen Satz, in der
Ziel-DB und serverweit (fail-closed bei fehlender, abweichender oder zusätzlicher Einstellung). Die Restore-Verbindung braucht dafür
das Recht auf `ALTER ROLE` (Migrationsrolle `taxtronik` bzw. Superuser, wie bei
`./taxtronik restore`); ohne dieses Recht bricht der Restore **vor**
`pg_restore` ab. Andere Einstellungen der Dienstrollen entfernt der Restore vorher, ebenso jedes
`./taxtronik deploy`, und nach dem Einspielen ihre Default-Privilegien: Jede Rolle darf sich selbst welche setzen, auch die eines übernommenen
Webprozesses. Dazu gehört das eigene Passwort; nach einem Vorfall zuerst neue Passwörter
([Secret-Rotation](secret-rotation.md#db-passwörter)), dann der Restore.

Der Restore selbst läuft als Superuser `taxtronik` mit der `DATABASE_URL` der
Host-`.env`; Kanzlei, Portal und Worker verbinden danach mit ihren eigenen Rollen
und benötigen die im Dump enthaltenen Grants. Die verbindliche Sicherheitsabnahme
nach `pg_restore` prüft deshalb zuerst die Owner-Rolle: dieselben Attribute,
kein Objektbesitz und kein CREATE, SELECT auf allen öffentlichen Tabellen und
DML auf `tenant` aus dem Dump, keine UPDATE-/DELETE-/TRUNCATE-Rechte auf
`audit_log`, `audit_seal` und `audit_anchor`, kein DELETE/TRUNCATE auf
`audit_archive`, `_prisma_migrations` nur lesbar und auf keiner Tabelle
TRUNCATE, REFERENCES, TRIGGER oder MAINTAIN. Ein Dump von vor S-01 enthält
die Grants der Owner-Rolle nicht; die Abnahme scheitert dann mit dem Hinweis
auf diesen Ablauf. Solche Dumps werden mit dem passenden alten Release
wiederhergestellt und anschließend per `./taxtronik update` kontrolliert
angehoben (die Migration vergibt die Grants). Dumps ab S-01 nimmt die aktuelle
CLI auch an, wenn ihnen Tabellen späterer Migrationen fehlen; das
Migrationsledger des Dumps muss dazu passen. Bei gescheiterter Abnahme gilt bei
einer gefüllten Zieldatenbank weiter der bisherige Stand. In einer leeren
Zieldatenbank ist der Restore dann bereits angewendet: Dienste nicht starten und
erneut wiederherstellen. `./taxtronik doctor` meldet fehlende Grants im laufenden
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
  2026-05-11T01:00:07.000Z  142,4 MB  pgdump/2026/05/11/taxtronik-20260511-010004-3fa91c.sql.gz
  2026-05-10T01:00:06.000Z  141,9 MB  pgdump/2026/05/10/taxtronik-20260510-010003-b27e40.sql.gz
  …
```

### Schritt 3.2 — Restore (neueste Sicherung)

Der Restore läuft in einem Einmal-Container
([ADR 0018](../adr/0018-betriebswerkzeuge-im-container.md)). `localhost:5432` in
`--target-url` meint dabei die Datenbank des Stacks; ein anderer Port auf
`localhost` wird abgelehnt. Eine Datenbank auf einem anderen Host erreicht der
Restore unter deren Adresse. Passwort und Adresse stehen nicht in den Argumenten
des Containers.

```bash
./taxtronik restore --latest --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

Wenn die Ziel-DB nicht leer ist (z. B. Teil-Schaden), explizit bestätigen. Sie
wird dann [ersetzt](#gefüllte-zieldatenbank):

```bash
./taxtronik restore --latest \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore \
  --confirm-overwrite
```

### Schritt 3.3 — Spezifische Sicherung wiederherstellen

```bash
./taxtronik restore \
  --key pgdump/2026/05/10/taxtronik-20260510-010003-b27e40.sql.gz \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

### Schritt 3.4 — Lokale Kopie statt S3

Wenn der lokale Dump aus `backups/` bzw. `BACKUP_HOST_DIR` genutzt werden
soll, läuft der Restore bewusst ohne S3-Preflight. Startet der Object Store
nicht, meldet der Wrapper das und startet nur die Datenbank:

```bash
./taxtronik restore \
  --file /opt/taxtronik/backups/taxtronik-20260510-091512-c81d05.sql.gz \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
```

Ein relativer Pfad gilt ab dem Verzeichnis, in dem der Befehl aufgerufen wird.

### Schritt 3.5 — In-place-Produktionsrestore (nur DR)

Nur wenn ein isolierter Restore nicht genügt, darf die konfigurierte
Produktivdatenbank explizit gewählt werden. `--confirm-overwrite` ist dabei
immer Pflicht:

```bash
./taxtronik restore --latest \
  --production-target \
  --confirm-overwrite \
  --confirm-production-restore RESTORE_TAXTRONIK_PRODUCTION_DATABASE \
  --release-version 1.2.3
```

Bei laufendem Betrieb prüft der Wrapper zuerst Release-Vertrag und
Compose-Konfiguration, dann die Quelle: Er lädt den Dump, vergleicht den Hash
und liest das Archiv vollständig. Scheitert eine dieser Prüfungen, bricht er ab,
ohne einen Dienst zu stoppen oder einen Marker zu setzen. Sind Datenbank oder
Object Store nicht erreichbar, meldet er das und prüft die Quelle erst nach dem
Stopp. Ein neuer Server hat noch keinen Release-Vertrag (`.taxtronik.state`);
dort gilt die [Checkliste](#8-checkliste-server-kompletter-neuaufbau) mit
`--target-url`.

Danach stoppt der Wrapper Kanzlei, Portal, Worker und n8n vor `pg_restore`,
verifiziert deren Stillstand und lässt alle vier Dienste auch bei Fehler oder Erfolg gestoppt.
`--release-version` ist die explizite Betreiberbestätigung, zu welchem
Release-Vertrag das gewählte Backup gehört. Noch vor der Restore-Mutation wird
`.taxtronik.database-restored` mit Status `pending` angelegt. Ein Fehler lässt
diese persistente Writer-Sperre bestehen; nur ein vollständig erfolgreicher
Restore setzt den Status auf `ready`.

Scheitert der Restore nach dem Stopp, ist die Produktivdatenbank unverändert,
der Status bleibt aber `pending`. Rückweg: Ursache beheben und denselben Befehl
wiederholen. Soll stattdessen der unveränderte Stand weiterlaufen, sichert ihn
`./taxtronik backup`; dieser Dump wird mit der `--release-version` des laufenden
Releases eingespielt und mit `./taxtronik rollback <dieselbe-version>`
aktiviert. Das gilt nicht nach einer gescheiterten Migration; dann ist der Dump
von vor der Migration einzuspielen. Der Vermerk über diese Migration
(`.taxtronik.migration-pending`) bleibt bis zum erfolgreichen Restore bestehen.

Nach dem Restore zuerst Audit-Chain, RLS/Rollen und Migrationsstand prüfen;
anschließend aktiviert `./taxtronik rollback 1.2.3` genau diesen einmalig
autorisierten, signierten Release-Vertrag. Das Rollback-Kommando startet
Kanzlei, Portal, Worker und n8n selbst und entfernt die Autorisierung erst nach bestandenem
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

Zusätzlich manuell die Audit-Kette der eingespielten Datenbank; ohne
`--target-url` prüft der Befehl die des Betriebs:

```bash
./taxtronik werkzeug verify-chain --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore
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

### Wartender Versand

Eine Sicherung enthält Aufträge, die damals noch auf ihren Versand warteten.
Meist gingen sie kurz danach hinaus. Der Restore gibt sie deshalb nicht wieder
frei, sondern hält sie nach dem Einspielen an und meldet die Anzahl:

| Auftrag                                                   | Stand nach dem Restore                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------- |
| Mandanten-E-Mail (wartend, Wiederholung geplant)          | „Versandstatus unklar“ mit Hinweis an die Kanzlei                          |
| Mail zu einer automatischen Anforderung (Steuertermin)    | Versand unklar, mit Hinweis an die Kanzlei                                 |
| Anmeldelink (bestellt, Versand begonnen)                  | fehlgeschlagen; Aufträge der Kanzlei mit Hinweis, im Portal neu anfordern  |
| Bestätigungscode zur Unterschrift (angefordert)           | fehlgeschlagen; die Unterschriftsseite bietet einen neuen an               |
| n8n-Zustellung (wartend, in Arbeit)                       | fehlgeschlagen; wiederholen oder quittieren unter Einstellungen → n8n      |
| n8n-Ereignis ohne Zustellung, auch aus Workflow-Schritten | nicht zugeordnet; neu zustellen oder abschließen unter Einstellungen → n8n |

Nach dem Start von App und Worker klärt die Kanzlei jeden Fall: Kam die Mail beim
Mandanten an, ist nichts zu tun. Sonst sendet **Erneut senden** sie nach einer
Rückfrage. Nichts davon geht von selbst hinaus. Mitteilungen des Tax-CMS sind
dort neu anzufordern. Ein begonnener Versandversuch bleibt unverändert; der
Worker meldet ihn nach 30 Minuten als unklar.

Der Schritt läuft bei jedem `./taxtronik restore`, auch für Dumps älterer
Schemastände, und lässt sich gefahrlos wiederholen. Der Restore-Drill des Workers
braucht ihn nicht: Er arbeitet nur in seiner Wegwerf-Datenbank. Nicht abgedeckt
sind ein `pg_restore` von Hand und Vorgänge, die erst nach der Sicherung
entstanden. Fällige automatische Anforderungen legt TaxTronik neu an und
benachrichtigt dazu erneut, denn die früheren Links führen ins Leere. Das
Tax-CMS übergibt Mitteilungen erneut, die in seiner Sicherung noch auf Abholung
warteten. n8n setzt Ausführungen, die in seiner eigenen Datenbank warteten
(Wait-Schritte), nach dem Einspielen des n8n-Dumps beim Start fort.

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
zusammen holen) werden vor jeder Wirkung geprüft, ebenso Code-Schlüssel und
Images (auf einem neuen Host holt der Restore die Images des signierten
Releases). Dann:

1. `tcms-api` stoppen, `tcms-db` starten, im Archiv die Tabellen des Tax-CMS
   suchen.
2. Bisherigen Stand nach `backups/tcms-pre-restore/` sichern.
3. Rollen `tcms_owner` und `tcms_app` samt Passwörtern aus `.env` anlegen bzw.
   angleichen (Werte nur über stdin).
4. Dump in einer Transaktion in die neue Datenbank `tcms_restore_neu`
   einspielen.
5. Dort läuft der Migrationsschritt: Rechte, ausstehende Migrationen, Prüfung
   der Laufzeitrolle. Danach prüft die CLI Kerntabellen und Migrationsstand.
6. Beide Datenbanken in einer Transaktion umbenennen, den Migrationsschritt
   unter dem endgültigen Namen wiederholen (ändert nichts mehr) und `tcms-api`
   starten. Ist er gesund, wird die bisherige Datenbank gelöscht.

Bis Schritt 6 bleibt die Datenbank `tcms` unverändert; das Volume von `tcms-db`
braucht so lange Platz für beide Datenbanken. Bei jedem Abbruch nennt
die Meldung den nächsten Schritt; derselbe Aufruf darf jederzeit wiederholt
werden. Gibt es keinen gültigen Stand (neuer Host, fehlende oder beschädigte
Datenbank), sperrt der Merker `.taxtronik.tcms-restore` bis zum Erfolg `deploy`,
`update` und die TCMS-Sicherung
([Tax-CMS-Betrieb, Wiederherstellung](tcms-betrieb.md#wiederherstellung)).
Aus dem Bucket wird ein Dump vorher mit `aws s3 cp` (Image wie bei
`backup-files`) in das Backup-Verzeichnis geholt.

Bei einem vollständigen DR zuerst die kanzleikonsole-Datenbank (3.5), dann den
TCMS-Dump **desselben** Sicherungszeitpunkts einspielen: Das Tax-CMS
referenziert Tenant-, Personen- und Mandanten-IDs der kanzleikonsole.
Vorher die Dumps nach `backups/` und den Sicherungsstempel
`.taxtronik.tcms-backup-stamp` aus dem Full-Backup in das Checkout zurücklegen:
Solange es eines von beiden gibt, hält `deploy` ein leeres `tcms-db` nicht für
einen ersten Start, sondern bricht ab und verweist auf den Restore. Der Restore
selbst braucht kein vorheriges `deploy`: Er bezieht fehlende Images per
signiertem Digest, bevor er etwas startet, stoppt oder ändert. Gelingt das nicht,
nennt die Meldung die Ursache (Registry-Zugang, im Source-Kanal das fehlende
lokale Image), und es ist nichts verändert.
`TCMS_DB_SUPERUSER_PASSWORD` muss zum Volume `tcms-db-data` passen; auf einem
neuen, leeren Volume gilt der Wert aus der wiederhergestellten `.env`.
`TCMS_CODE_SCHLUESSEL` steht nur in der `.env`, nie im Dump. Fehlt er oder
passt er nicht zum Sicherungszeitpunkt, laufen nur offene Bestätigungscodes ab
(keine Datenverluste); ein neuer entsteht mit `./taxtronik tcms setup managed`
([Tax-CMS-Betrieb, Abschnitt 7](tcms-betrieb.md#7-backup-und-restore)). Lief
beim Backup eine Rotation, die Datei `.taxtronik.tcms-code-key-rotation` bzw.
`.taxtronik.tcms-rotation` aus dem Full-Backup zusammen mit der `.env`
zurücklegen; ohne sie lässt sich die Rotation nicht fortsetzen.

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
  fibu-Bücher gab: Mit ihm beginnt `deploy` auf einem neuen Host keine leeren. Lief
  auf dem gesicherten Host nie eine fibu-Sicherung, entsteht er aus dem Dump im
  Archiv;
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
und `backup-full` vor dem ersten Schritt. Die fibu-Dienste erhalten keine
Datenbankverbindung; läuft noch einer, stoppt ihn der Restore beim Abbruch. Den Restore wiederholen, bei
einem beschädigten Dump mit einem anderen.

**Vollständiges DR.** Alle Dumps vom **selben** Sicherungszeitpunkt: fibu
referenziert Tenant-, Personen- und Mandanten-IDs der Konsole, und Dateien aus
fibu übernimmt die Konsole über die Abholtabelle. Auf einem neuen Server führt die
[Checkliste](#8-checkliste-server-kompletter-neuaufbau) mit `--target-url` direkt
zum Ziel. Die folgende Reihenfolge gilt, wenn die Konsole-Datenbank stattdessen mit 3.5
eingespielt wird; beide Wege nicht mischen:

1. Auf einem neuen Host zuerst die Werkzeuge selbst installieren: Docker Engine
   mit Compose ab 2.24.4, Git, Node.js und `curl`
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
   Datenbankserver und hält an der leeren fibu-Datenbank an, mit verwaltetem
   Tax-CMS schon vorher an dessen leerer Datenbank. Dieser Abbruch ist gewollt;
   Stempel und Dumps dafür nicht wegräumen. Fragt es nach Kanzlei und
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
Kanzlei, Portal, Worker und n8n gestoppt sind, werden beide Postgres-Datenbanken und die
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
.taxtronik.state                   # Release-Stand: Version, Digests, Commit
.taxtronik.tcms-backup-stamp       # nur Tax-CMS: Beleg, dass es schon Daten gab
.taxtronik.tcms-code-key-rotation  # nur während einer TCMS-Code-Schlüssel-Rotation
.taxtronik.tcms-rotation           # nur während einer TCMS-Token- oder Schlüsselrotation
.taxtronik.fibu-backup-stamp       # nur fibu: Beleg, dass es schon Bücher gab
.taxtronik.fibu-rotation           # nur während einer fibu-Rotation
.taxtronik/fibu-geheim/            # nur fibu: Siegel-Schlüsselring, Geheimnisse
database/                       # Custom-Dumps: taxtronik, n8n, verwaltet auch
                                # Tax-CMS und fibu (diese mit .sha256)
object-store-byte-export/       # sichtbare Bytes als Notfallquelle
volumes/
  seaweedfs-data.tar.gz         # inkl. Versionen/Delete Marker/Lock-Metadaten
  redis-data.tar.gz
  n8n-data.tar.gz
  traefik-acme.tar.gz             # nur bei DEPLOYMENT_METHOD=traefik
```

Vor dem ersten `./taxtronik`-Aufruf mit Wirkung die Dateien mit Punkt am Anfang
in das Checkout zurücklegen (Dateien `0600`, Verzeichnisse `0700`). Mit einem
TCMS-Dump enthält das Archiv immer auch `.taxtronik.tcms-backup-stamp`. Fehlt er
in einem älteren Archiv, den Dump aus `database/` vor dem ersten `deploy` nach
`backups/` legen (Schritt 3.7). Ebenso gehört zu einem fibu-Dump immer
`.taxtronik.fibu-backup-stamp`; fehlt er in einem älteren Archiv, gilt dasselbe für
diesen Dump (Schritt 3.8).

Die Named Volumes ausschließlich in einer **leeren isolierten Installation**
rehydrieren, bevor SeaweedFS, Redis oder n8n dort zum ersten Mal starten;
niemals über ein bestehendes Produktivvolume schreiben. Auf einem neuen Host
gibt es noch keinen Container, dessen Mounts `docker inspect` zeigen könnte. Die
Namen stehen trotzdem fest: `compose_seaweed_data`, `compose_redis_data`,
`compose_n8n_data` und beim Traefik-Weg `compose_traefik_acme`. Setzt die
Installation `COMPOSE_PROJECT_NAME`, steht dessen Wert anstelle von `compose`.
`docker run -v` legt ein fehlendes Volume leer an, und Compose verwendet es beim
ersten Start samt Inhalt weiter. Der Befehl prüft vor dem Entpacken, ob das
Volume leer ist:

```bash
docker run --rm \
  -v compose_seaweed_data:/target \
  -v /restore/<id>/volumes:/backup:ro \
  alpine:3.24@sha256:294b683cb724975bec92580e1e685676bd4b50bda910ddb8c51d4cabeaec77e6 \
  sh -ec 'test -z "$(ls -A /target)"; tar -xzf /backup/seaweedfs-data.tar.gz -C /target'
```

Für `redis-data.tar.gz`, `n8n-data.tar.gz` und – falls vorhanden –
`traefik-acme.tar.gz` analog. Anschließend
Postgres-Infrastruktur mit der wiederhergestellten `.env` starten, den
TaxTronik-Dump über `./taxtronik restore --file … --target-url …` und den
n8n-Dump per `pg_restore --single-transaction --exit-on-error` einspielen.
<a id="n8n-datenbank-einspielen"></a>
Die leere Datenbank `n8n` samt Rolle legt der Datenbankserver beim ersten Start an:

```bash
docker exec -i taxtronik-postgres pg_restore -U taxtronik -d n8n \
  --single-transaction --exit-on-error < /restore/<id>/database/n8n-db-<Zeit>.dump
```

Vor dem Start der Dienste `./taxtronik revoke-all-sessions` ausführen
(siehe [Redis-Stand und Sitzungen](#redis-stand-und-sitzungen)).
Erst danach Kanzlei, Portal, Worker und n8n starten. Pflichtprüfungen: `restore-selftest`/
Audit-Chain, App-Health + Deploy-Readiness, Login, n8n-Credential-Entschlüsselung,
Dokument-Download sowie Stichproben von VersionId/Retention/Delete Markern.

### Redis-Stand und Sitzungen

`redis_data` enthält neben den BullMQ-Queues die Sitzungswiderrufe des Personals, den
TOTP-Wiederholschutz und Anmeldesperren. Ein älterer Redis-Stand kennt
spätere Abmeldungen, Deaktivierungen und Sperren nicht mehr. Bereits
widerrufene Mitarbeitersitzungen wären dann bis zum Ende ihrer
24-Stunden-Lebensdauer wieder gültig; die CVP-Nachprüfung vom 20.11.2026 hat
das mit zwei Webinstanzen nachgewiesen. Portalsitzungen stehen in der Datenbank; eine Sicherung
enthält sie nicht.

Nach jedem Zurückspielen von `redis_data` und nach jedem Redis-Failover deshalb
vor dem Start von Kanzlei, Portal und Worker:

```bash
./taxtronik revoke-all-sessions
```

Das Kommando setzt im laufenden Redis der Kanzlei den globalen Stichtag
`revoke:all` auf die Redis-Serverzeit und liest ihn nach. Portalsitzungen löscht es in der
Datenbank. Alle bis dahin ausgestellten Sitzungen beider Oberflächen sind danach ungültig; neue
Anmeldungen funktionieren sofort. Der Stichtag gilt 30 Tage und wird nie
zurückgesetzt. Den TOTP-Wiederholschutz (90 Sekunden) und abgelaufene
Anmeldesperren stellt das Kommando nicht wieder her.

Das Redis des Portals (`redis-portal`) hat kein Volume und gehört nicht in die Sicherung; es
startet leer. Uploads, die beim Sichern noch im Bucket `eingang` lagen, schließt der Worker nach
dem Restore ab.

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
      eingang/
      manifest.txt
```

Restore in frisch initialisierte Buckets (nach `seaweedfs-init`):

```bash
set -a
. ./.env
set +a

docker run --rm --network taxtronik-daten \
  -e AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
  -e AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
  -e AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
  -v "$PWD/backups/object-store/20260618-013000:/backup:ro" \
  amazon/aws-cli:latest@sha256:b0102d2269f87d8531d931c1a59e248101ace586886e6c077058d94c1c37b846 \
  --endpoint-url http://seaweedfs:8333 s3 sync /backup/gobd s3://gobd --only-show-errors
```

Für `gwg`, `general` und `staff-private` analog wiederholen, ebenso für
`eingang`: Dort liegen Uploads aus dem Portal, die der Worker noch nicht geprüft hatte. `S3_ACCESS_KEY` und
`S3_SECRET_KEY` sind der Zugang des Betriebs; er darf in alle Buckets schreiben. Die
Zugänge von Kanzlei, Portal und Worker eignen sich dafür nicht.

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

Master und Filer hören nur auf dem Loopback des Containers. Werkzeuge wie
`weed filer.sync` oder `weed filer.backup` laufen deshalb im Netz-Namensraum des
Dienstes: `docker run --rm --network container:taxtronik-seaweedfs …` mit dem
Image aus `infra/compose/docker-compose.yml`, Filer-Adresse `127.0.0.1:8888`.
Der Filer verlangt signierte Aufrufe mit Schlüsseln, die bei jedem Start neu
entstehen. Ob das gewählte Werkzeug damit arbeitet, gehört zum Test des
Verfahrens; der Cold-Snapshot aus `backup-full` braucht den Filer nicht.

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
5. `./taxtronik werkzeug verify-chain`, Health und
   `./taxtronik werkzeug verify-deploy` ausführen.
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

Für häufigere Prüfungen nur der Datenbank:

1. `./taxtronik werkzeug restore-selftest` ausführen: Er sichert die Datenbank des
   Betriebs, spielt die Sicherung in eine Wegwerf-Datenbank ein und prüft dort
   Zeilenzahlen, Rechte und Audit-Kette ([Abschnitt 7.1](#71-automatisierter-restore-selbsttest-ci)).
   Er braucht vorübergehend Platz für Dump und zweite Datenbank.
2. Ergebnis als eingeschränkten **DB-Drill** (nicht Vollsystem) eindeutig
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

**Tax-CMS-Restore** (`scripts/tests/tcms-restore-postgres.test.sh`, gleicher
CI-Job): `./taxtronik tcms restore` gegen PostgreSQL 18 mit Abbruch und Signalen
an jeder Stelle, beschädigter, leerer und fehlender Datenbank und voller Ablage
(Artefakt `testbericht-restore-tcms.log`).

**fibu-Restore** (`scripts/tests/fibu-restore-postgres.test.sh`, gleicher
CI-Job): `./taxtronik fibu restore` gegen PostgreSQL 18 mit Abbruch und Signalen
an jeder Stelle, beschädigter, leerer und fehlender Datenbank und Prüfung der
Siegel gegen den Ring (Artefakt `testbericht-restore-fibu.log`).

**Älterer Schemastand** (`scripts/ci/restore-altstand.sh`, gleicher CI-Job):
Der Test spielt über denselben Weg wie `./taxtronik restore` einen Dump eines
älteren Migrationsstands auf das aktuelle Schema ein. Er prüft die verlangte
Bestätigung, einen harten Abbruch mitten im Einspielen mit Wiederanlauf, Daten
und App-Rechte, den angehaltenen [wartenden Versand](#wartender-versand), den
erhaltenen bisherigen Stand, das erneute Ausführen der späteren Migrationen,
einen beschädigten Dump und die Datenbank einer Erstinstallation (Artefakt
`testbericht-restore-altstand.log`).

> Hinweis: `pg_restore --clean --if-exists` in eine frische DB erzeugt
> harmlose Notices (`DROP … IF EXISTS` auf noch nicht existente Objekte). Das
> ist normal; nur echte Fehler brechen den Restore via `--exit-on-error`.

**Auf dem Server** läuft derselbe Test mit `./taxtronik werkzeug restore-selftest`,
**lokal** aus dem Checkout. Er liest die angegebene Datenbank, erstellt ein
zufällig benanntes Ziel und entfernt es nach seinem Lauf. Bei leerem Audit-Log
weist der Bericht die fehlende Nachweismöglichkeit für die Kette aus.

```bash
DATABASE_URL=postgresql://taxtronik:…@localhost:5432/taxtronik \
DATABASE_APP_URL=postgresql://taxtronik_app:…@localhost:5432/taxtronik \
  bash scripts/restore-selftest.sh
```

**Sicherung ohne Object-Store:** `./taxtronik backup` schreibt den Dump auch dann
nach `backups/` bzw. `BACKUP_HOST_DIR`, wenn der Object-Store ausfällt. Die Datei
auf ein getrenntes Medium übertragen und später per `--file` wiederherstellen:

```bash
# Restore aus der lokalen Datei (DB-Hash-Verifikation entfällt — Datei-Quelle):
./taxtronik restore --file /sicher/taxtronik.dump \
  --target-url postgresql://taxtronik:...@localhost:5432/taxtronik_restore \
  --confirm-overwrite
```

## 8. Checkliste „Server kompletter Neuaufbau"

- [ ] Frische VM/Server bereitgestellt
- [ ] [Voraussetzungen der Erstinstallation](initial-deploy.md#voraussetzungen)
      installiert (Docker mit Compose, Git, Node.js, `curl`), dazu `age` und bei
      verwaltetem Tax-CMS oder fibu `cron`
- [ ] taxtronik-Repo ausgecheckt; `TAXTRONIK_VERSION` aus der gesicherten `.env`
      pinnt das passende Release-Image (Registry-Modus: kein Build nötig)
- [ ] Full-Backup mit offline Public Key verifiziert und mit offline age-Identity
      in ein leeres, geschütztes Ziel entschlüsselt
- [ ] `.env` und `.taxtronik.state` aus dem verschlüsselten Backup in das Checkout
      zurückgelegt (`0600`); bei verwaltetem Tax-CMS auch
      `.taxtronik.tcms-backup-stamp`, `.taxtronik.tcms-code-key-rotation` und
      `.taxtronik.tcms-rotation`, bei verwaltetem fibu auch
      `.taxtronik.fibu-backup-stamp` und `.taxtronik.fibu-rotation`, soweit im
      Archiv
- [ ] Leere Volumes `compose_seaweed_data`, `compose_redis_data` und
      `compose_n8n_data` (Traefik: `compose_traefik_acme`) aus Cold-Snapshots
      rehydriert, bevor die Infrastruktur startet (Namen: Abschnitt 4);
      Version-/Retention-Stichprobe vorbereitet
- [ ] `./taxtronik --infra up -d --wait postgres redis seaweedfs clamav` (Infra);
      nur so verwendet Compose die rehydrierten Volumes
- [ ] `./taxtronik restore --latest --target-url <postgres-url>` mit
      `--expect-sha256 <hex>` aus dem getrennten Manifest. Aus einem versiegelten
      Full-Backup liefert ihn `sha256sum /restore/<id>/database/taxtronik-*.sql.gz`:
      Die geprüfte Signatur deckt diesen Dump ab. `<postgres-url>` ist
      `postgresql://taxtronik:<POSTGRES_PASSWORD>@localhost:5432/taxtronik`. Das
      Schema kommt aus dem Dump; vorher keine Migrationen ausführen
- [ ] `./taxtronik revoke-all-sessions` erst nach dem Restore: Der Befehl löscht auch die
      Portalsitzungen in der Datenbank, und einer leeren fehlt deren Tabelle
      ([Redis-Stand und Sitzungen](#redis-stand-und-sitzungen))
- [ ] Ist das Release neuer als der Dump, holt `./taxtronik deploy` (unten) die
      fehlenden Migrationen nach
- [ ] Rolleneinstellungen für `taxtronik_app` und `taxtronik_portal` gesetzt: Sie
      liegen im Cluster, nicht im Dump. `./taxtronik restore` setzt und prüft sie
      selbst (Ausgabe „Rolleneinstellungen gesetzt“ oder „bereits
      kanonisch“, danach „Rollenrechte, Rolleneinstellungen und RLS geprüft“);
      ein manuelles `ALTER ROLE` entfällt. Kontrollabfrage unter
      [Datenbankverbindungen](day-2-operations.md#datenbankverbindungen)
- [ ] n8n-DB-Dump eingespielt (Befehl in [Abschnitt 4](#n8n-datenbank-einspielen));
      n8n-Volume und `N8N_ENCRYPTION_KEY` gehören zum gleichen Recovery Point
- [ ] Verwaltetes Tax-CMS: TCMS-Dump desselben Recovery Points mit
      `./taxtronik tcms restore` eingespielt (Schritt 3.7)
- [ ] Verwaltetes fibu: `.taxtronik/fibu-geheim/` (Siegel-Schlüsselring, Geheimnisse) aus dem
      Full-Backup und den fibu-Dump nach `backups/` vor dem ersten `deploy`
      zurückgelegt, dann fibu-Dump desselben Recovery Points mit
      `./taxtronik fibu restore` eingespielt; doctor ohne `FEHLT FIBU_SIEGEL` (Schritt 3.8)
- [ ] SeaweedFS-Cold-Snapshot gestartet; Byte-Export nur als Notfallalternative
- [ ] `./taxtronik werkzeug verify-chain` läuft sauber durch
- [ ] Beim eigenen Proxy zuerst DNS, Zertifikate und Proxy auf den neuen Server
      umstellen; `deploy` prüft beide öffentlichen Adressen
- [ ] Kanzlei, Portal und Worker starten: `./taxtronik deploy`
- [ ] Angehaltenen Versand laut Ausgabe des Restores mit der Kanzlei geklärt
      ([Wartender Versand](#wartender-versand))
- [ ] Anmeldung im Mandantenportal unter dessen eigener Adresse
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

`./taxtronik rollback` ohne Version führt auch aus einem Update zurück, das vor der ersten
Migration endete. Hatte es den Objektspeicher noch nicht neu erzeugt, entfallen Umzug der internen
Dateien, Aussetzen der Versionierung (9.2) und Abschlussprüfung: An ihm hat sich nichts geändert.
Endete es mitten im Neuaufbau der Infrastruktur, holt `rollback` den zuerst nach.

### 9.2 Rollback über Migrationen hinweg (letzte Option)

`./taxtronik deploy`/`update` legen vor jeder Migration automatisch ein Backup an
(Skip nur beim Erstdeploy).

Kennt die vorherige Version den Dienst `portal` nicht, sperrt sie die Ersteinrichtung von n8n nicht.
Dann zuerst [prüfen, wem n8n gehört](release.md#eigentümer-von-n8n-prüfen), solange n8n noch läuft;
ohne Eigentümer das Konto anlegen.

Pfad zurück:

1. Backup von **vor** der Migration einspielen (Abschnitt 3; bei gefüllter
   Produktiv-DB ausschließlich mit `--production-target`, exakter
   Produktionsbestätigung, `--confirm-overwrite` und passender
   `--release-version`). Mit `--file` den Dump angeben, den das Update vor seinen
   Migrationen angelegt hat, nicht `--latest`: Auch jedes spätere `deploy` und `update` legt
   einen an, der neueste ist deshalb oft der falsche, und die CLI bemerkt die Verwechslung
   nicht. Der Stand nach der Migration bleibt als gesperrte Datenbank erhalten
   ([Einzelheiten](#gefüllte-zieldatenbank)). Bei verwaltetem Tax-CMS und fibu danach deren
   Dumps aus demselben Pflichtbackup einspielen (Schritte 3.7 und 3.8), sonst nennen sie
   Vorgänge und Belege, die es in der Konsole nicht mehr gibt.
   Gegenprobe vor Schritt 3, beide Zahlen müssen gleich sein:

   ```bash
   docker exec taxtronik-postgres psql -U taxtronik -d taxtronik -Atc \
     'select count(distinct migration_name) from _prisma_migrations'
   git ls-tree -d --name-only v<vorherige-version>:packages/db/prisma/migrations | wc -l
   ```

2. `./taxtronik werkzeug verify-chain` — Audit-Kette muss intakt sein. Vor dem Wechsel der
   Version, weil ältere CLIs den Befehl nicht kennen
3. `./taxtronik rollback <vorherige-version>` explizit ausführen; die CLI prüft Tag,
   Commit sowie Web- und Worker-Digest gemeinsam und startet keine Migration. Kennt die
   Version den Bucket `staff-private` nicht, legt sie vorher die internen Dokumente und
   DSGVO-Pakete nach `general` zurück und startet dafür die Infrastruktur. Dateien, die
   in beiden Buckets fehlen, nennt die Ausgabe. Die Kopien in `staff-private` löscht die
   Speicherbereinigung frühestens nach einer halben Stunde; sie läuft alle sechs Stunden. Die
   Versionierung von `general` setzt `rollback` aus, bis wieder ein neuer Stand startet: Ältere
   Versionen löschen ohne Angabe der Fassung, und das verdeckt eine Datei in einem versionierten
   Bucket nur. Die Abschlussprüfung verlangt hier genau das; nach `deploy` und `update` ist ein
   ausgesetzter Bucket ein Fehler
4. Angehaltenen Versand mit der Kanzlei klären
   ([Wartender Versand](#wartender-versand))
5. Kennt die Version den Lesedienst nicht, läuft sein Container ohne Aufsicht weiter:
   `docker rm -f taxtronik-lesedienst`

> **Achtung:** Alle Daten, die nach dem Backup entstanden sind, gehen
> verloren. Vorher prüfen, ob ein Fix-Forward (Patch-Release) der bessere Weg
> ist.

### 9.3 Nur die Policies zurück

Zeigt sich nach einem Update auf eine der folgenden Migrationen eine falsche Sichtbarkeit
oder eine deutlich langsamere Abfrage, stellt je eine SQL-Datei unter
`packages/db/prisma/rollback/` die vorherigen Policies her. Daten und Anwendung bleiben, wie
sie sind; es braucht weder Backup noch Rollback der App.

Die Dateien bauen aufeinander auf. Zurück geht es deshalb immer von der ersten Zeile an bis
einschließlich der gesuchten, eine einzelne Datei mittendrin schriebe eine alte Fassung über
eine neuere:

| Rücknahme                                            | Danach                                                                                                                                      | Gesperrt    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `20261230234900_kontakt_nur_eigene_angaben`          | Ein Kontakt kann in seinen Vorgängen auch Angaben der Kanzlei schreiben                                                                     | 18 Tabellen |
| `20261230234800_protokoll_ziehungen_speicherjournal` | Personal liest Los-Ziehungen und Speicherjournal                                                                                            | 3 Tabellen  |
| `20261230234700_verweise_nur_sichtbare`              | Verweise auf verborgene Vorgänge sind möglich und verraten, ob es sie gibt                                                                  | 82 Tabellen |
| `20261230233400_zustaendigkeit_anlage_als_menge`     | Zuständigkeiten und Anlagen: gleiche Sichtbarkeit, langsamer                                                                                | 2 Tabellen  |
| `20261230233300_analysen_und_stapel_je_anweisung`    | Vertrauliche Analysen, eingereichte Anlagen: gleiche Sichtbarkeit, langsamer                                                                | 3 Tabellen  |
| `20261230233200_eigene_mandanten_als_menge`          | Eigene Mandanten im Modus RESTRICTED: gleiche Sichtbarkeit, langsamer                                                                       | 16 Tabellen |
| `20261230233100_posteingang_mail_je_anweisung`       | Eingegangene E-Mails: gleiche Sichtbarkeit, langsamer                                                                                       | 1 Tabelle   |
| `20261230233000_zugriffsumfang_guenstiger`           | Funktionen des Mandantenumfangs und ihre Indizes: gleiche Sichtbarkeit, langsamer                                                           | 2 Tabellen  |
| `20261229200000_personal_und_kanzlei`                | Nur noch Kanzleitrennung bei Personal, Abwesenheiten, Vorlagen, Einstellungen und Protokoll; gilt für `20261229200000` bis `20261229200400` | 43 Tabellen |
| `20261229100600_mandantengrenze_postausgang`         | Nur noch Kanzleitrennung bei Versandaufträgen                                                                                               | 1 Tabelle   |
| `20261229100500_mandantengrenze_gwg_risiko`          | … bei GwG-Akte und Risikoanalyse                                                                                                            | 12 Tabellen |
| `20261229100400_mandantengrenze_steuern_rechnungen`  | … bei Fristen, Bescheiden, Rechnungen, BWA, Lohn                                                                                            | 13 Tabellen |
| `20261229100300_mandantengrenze_vorgaenge`           | … bei Workflows, Anforderungen, Formularen, Terminen                                                                                        | 17 Tabellen |
| `20261229100200_mandantengrenze_dokumente`           | … bei Dokumenten, Ordnern, Postfachanlagen                                                                                                  | 8 Tabellen  |
| `20261229100100_mandantengrenze_akte`                | … bei Mandant, Kontakten, Zuständigkeiten, Stammdaten                                                                                       | 22 Tabellen |
| `20261229100000_mandantengrenze_hilfen`              | Ohne Schreibschutz im Profil der Kontakte und ohne die Hilfsfunktionen                                                                      | 1 Tabelle   |

Nur noch Kanzleitrennung heißt: Mandant, Rolle und Person prüft bei diesen Tabellen allein die
Anwendung. **Das Portal bleibt deshalb ab `20261229200000_personal_und_kanzlei` angehalten**, bis
es wieder vorwärts ging. Ein Fehler im Portal zeigte sonst Daten anderer Mandanten, und auf die
alten Policies hat seine Datenbankrolle nicht alle Rechte. `deploy`, `update` und `rollback` starten
es trotzdem und spielen die Policies nicht wieder ein; `backup-full` startet es, wenn auch die
Kanzlei steht ([Übersicht](day-2-operations.md#das-portal-überlastet-die-datenbank)).

1. Kanzlei, Portal und Worker anhalten (`./taxtronik compose stop app portal worker`): Jede Datei
   sperrt ihre Tabellen vollständig, auch gegen Lesen. Alle zusammen laufen unter einer Sekunde.
   Bei laufender App wartet die Datei auf offene Transaktionen, und neue Abfragen warten hinter
   ihr.
2. Als Migrationsnutzer von oben nach unten ausführen, je Datei eine Transaktion:

   ```bash
   docker exec -i taxtronik-postgres psql -U taxtronik -d taxtronik -v ON_ERROR_STOP=1 \
     < packages/db/prisma/rollback/20261230234900_kontakt_nur_eigene_angaben.sql
   ```

3. Die Dienste mit `./taxtronik up -d` starten (ohne Portal, wenn es angehalten bleibt, mit
   `./taxtronik compose up -d app worker`) und den Anlass melden. Wer die Datenbank an einem
   Entwicklungsrechner mit `pnpm db:sql:check` prüft, sieht bis zur nächsten Migration
   Abweichungen.

Wieder vorwärts geht es mit der `migration.sql` derselben Migrationen in umgekehrter Reihenfolge,
die älteste zuerst. Zu `20261229200000_personal_und_kanzlei` gehören alle fünf Migrationen bis
`20261229200400`. Vier spätere Migrationen ändern dieselben Regeln noch einmal und sind deshalb
ebenfalls erneut auszuführen, jeweils direkt nach der genannten:

- nach `20261229100100_mandantengrenze_akte`: `20261231220300_vollmacht_ohne_kontaktzugriff`, sonst
  erreichen Kontakte wieder ihre Vollmachten;
- nach `20261229100400_mandantengrenze_steuern_rechnungen`: `20261231600000_portaltexte_begrenzt`,
  sonst nimmt eine Planung im Portal wieder beliebig viele Zeilen an;
- nach `20261230234900_kontakt_nur_eigene_angaben`: `20261231610000_portal_widerruft_nur`, sonst
  lassen sich im Portal wieder Einwilligungen erteilen, und
  `20261231620000_portal_fassungen_begrenzt`, sonst nimmt der Beleg eines offenen Formulars wieder
  beliebig viele Fassungen an.

Danach gelten dieselben Policies, Trigger, Funktionen, Indizes und Rechte wie vorher.

Sind alle Dateien eingespielt, entsprechen Policies und Trigger dem Stand von Migration
`20261228180200`; Funktionen, die neuere Migrationen noch brauchen, bleiben. Was
`20261230120000_zugriffsliste_schneller`, `20261230120100_sortierung_rechnungen_mandanten`,
`20261230233500_zaehlung_aus_dem_index`, `20261230233600_steuertermine_monat_index` und
`20261230233700_fristenzaehlung_aus_dem_index` geändert haben, bleibt ebenfalls: Sie beschleunigen
Abfragen, ohne die Sichtbarkeit zu ändern.

### 9.4 Zurück auf `v0.2.1`

Der aktuelle Stand lehnt Sicherungen von vor der Trennung der Datenbankrollen
(S-01) ab. Den Dump von vor dem Update spielt deshalb die CLI von `v0.2.1` ein. Sie
braucht pnpm 11.20.0 auf dem Host, übergibt die Optionen des Restores falsch und kann
eine Datenbank mit neueren Migrationen nicht ersetzen. Der Weg legt deshalb eine leere
Datenbank an; die bisherige bleibt unter neuem Namen erhalten.

`v0.2.1` kennt weder Tax-CMS noch fibu. Sind sie verwaltet, vorher noch mit der neuen
CLI `./taxtronik tcms disable` und `./taxtronik fibu disable` ausführen, sonst laufen
ihre Container ohne Aufsicht weiter. Ihre Daten bleiben erhalten; die Zugangsdaten der
Konsole legt ein späteres `setup` neu an.

`v0.2.1` sperrt die Ersteinrichtung von n8n auch hinter dem verwalteten Traefik nicht. Vorher
[prüfen, wem n8n gehört](release.md#eigentümer-von-n8n-prüfen); ohne Eigentümer zuerst das Konto anlegen.

`v0.2.1` sucht interne Dokumente im Bucket `general`. Der neue Stand legt sie deshalb
vor dem Wechsel dorthin zurück und setzt die Versionierung des Buckets aus
(`interne-ablage-zurueck`).

Wurde `SECRET_BOX_KEY` erst für das Update gesetzt, sind `SECRET_BOX_KEY` und
`SECRET_BOX_KEYRING` in `.env` vor dem letzten Befehl zu leeren. Mit ihnen kann `v0.2.1` die
Zugangsdaten für SMTP, n8n und IBM aus dem alten Dump nicht lesen. Nicht früher leeren:
`./taxtronik werkzeug` verlangt den Schlüssel noch.

Der richtige Dump ist der, den das Update vor seinen Migrationen angelegt hat. Auch jedes spätere
`deploy` und `update` legt einen an, der neueste ist deshalb oft der falsche. `v0.2.1` bemerkt die
Verwechslung nicht und startet auf der Datenbank des neuen Stands. Vor dem letzten Befehl prüfen,
hier muss 159 stehen:
`docker exec taxtronik-postgres psql -U taxtronik -d taxtronik -Atc 'select count(*) from _prisma_migrations'`

```bash
docker stop taxtronik-app taxtronik-portal taxtronik-worker taxtronik-n8n
./taxtronik werkzeug interne-ablage-zurueck
docker exec taxtronik-postgres psql -U taxtronik -d postgres \
  -c 'ALTER DATABASE taxtronik RENAME TO taxtronik_nach_update' \
  -c 'CREATE DATABASE taxtronik'
git switch --detach v0.2.1
sed -i 's/backup:restore -- "\$@"/backup:restore "$@"/' scripts/ops-lib.sh
./taxtronik restore --file "$PWD/backups/<dump-vor-dem-update>" \
  --production-target --confirm-overwrite \
  --confirm-production-restore RESTORE_TAXTRONIK_PRODUCTION_DATABASE \
  --release-version 0.2.1
git restore scripts/ops-lib.sh
# Nur wenn SECRET_BOX_KEY erst für das Update gesetzt wurde:
#   sed -i -E 's/^(SECRET_BOX_KEY|SECRET_BOX_KEYRING)=.*/\1=/' .env
./taxtronik rollback 0.2.1
```

Danach laufen wieder alle Dienste mit den Netzen und Host-Ports von `v0.2.1`. Portal, sein Redis,
Lesedienst und n8n-Runner des neueren Stands bleiben übrig:
`docker rm -f taxtronik-portal taxtronik-redis-portal taxtronik-lesedienst taxtronik-n8n-runner`.

Auch die Kopien der internen Dateien in `staff-private` bleiben liegen; `v0.2.1` kennt kein
Speicherjournal. Das nächste Update verwendet sie wieder. Kopien von Dateien, die `v0.2.1` in der
Zwischenzeit gelöscht hat, bleiben auch danach im Bucket: Ihr Schlüssel steht in keiner Zeile von
`document_version` mehr. Sie sind dort von Hand zu löschen.

## Volume-Inventar & Backup-Status

| Volume / DB          | Inhalt                                             | Backup                                                                             |
| -------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Postgres `taxtronik` | App-Daten (Mandanten, Rechnungen, Audit-Chain)     | `backup` (DB-only) und quiesziertes `backup-full`                                  |
| Postgres `n8n`       | n8n-Credentials + Ausführungshistorie              | quieszierter Custom-Dump im `backup-full`                                          |
| `seaweed_data`       | GoBD-/GwG-Objekte inkl. Store-Metadaten            | Cold-Volume-Snapshot im `backup-full`; Byte-Export zusätzlich                      |
| `n8n_data`           | n8n-Config inkl. `encryptionKey`                   | Cold-Volume-Snapshot im gleichen `backup-full`                                     |
| `redis_data`         | BullMQ-Queues, Sitzungswiderrufe, Sperren (AOF)    | Cold-Volume-Snapshot im gleichen `backup-full`                                     |
| `traefik_acme`       | ACME-Konto und TLS-Zertifikate                     | bei verwaltetem Traefik im gleichen `backup-full`                                  |
| `clamav_data`        | Virensignaturen                                    | bewusst NICHT gesichert (Auto-Download)                                            |
| `risk_layer_*`       | Signal (verwaltet): Definitionen, Suchindex, Cache | NICHT gesichert; Index und Cache entstehen neu, eigene Definitionen selbst sichern |
| `eric_logs`          | ERiC-Protokolle (Lizenzpflicht)                    | Volume-Snapshot beim Betreiber                                                     |
| `tcms-db-data`       | Tax-CMS-Datenbank `tcms` (verwaltet)               | Custom-Dump in `backup`/`update`/`tcms backup` und `backup-full`                   |
| `fibu-db-data`       | fibu-Datenbank `fibu` (verwaltet)                  | Dump in `backup`/`update`/`fibu backup` und `backup-full`                          |

Wiederherstellung n8n: Volume `n8n_data` + Postgres-`n8n`-Dump zusammen
einspielen; `N8N_ENCRYPTION_KEY` in der `.env` muss zum gesicherten Stand passen
(sonst sind die Credentials unentschlüsselbar).
