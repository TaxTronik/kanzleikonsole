# Day-2 Operations

Dieses Runbook beschreibt den laufenden Betrieb nach der Erstinstallation.
Erstinstallation steht in [`initial-deploy.md`](initial-deploy.md),
Release-Wechsel in [`release.md`](release.md), Restore in
[`disaster-recovery.md`](disaster-recovery.md).

## Zielbild

- Betreiber kann jederzeit erkennen, welcher Stand läuft.
- Backups sind nicht nur vorhanden, sondern regelmäßig wiederhergestellt.
- Speicherverbrauch wächst kontrolliert.
- SMTP, n8n, Signal und Reverse Proxy sind als Betriebsschnittstellen klar
  überwacht.
- Störungen führen zu einem konkreten Handgriff, nicht zu Rätselraten.

## Tägliche Sichtprüfung

```bash
./taxtronik ps
./taxtronik doctor
./taxtronik logs app --tail 80
./taxtronik logs worker --tail 80
```

Erwartung:

- `doctor` zeigt keine `FEHLT`-Zeilen.
- `app` (Kanzlei), `portal` (Mandantenportal), `worker`, `lesedienst`, `n8n`, `postgres`, `redis`, `redis-portal`, `seaweedfs`, `clamav`
  laufen.
- Keine wiederholten `SYSTEM_AUDIT_BREAK`, Restore-, SMTP- oder n8n-HMAC-Fehler.

## Wöchentliche Routine

1. Security-Workflow in Forgejo prüfen (`security.yml`, läuft täglich):
   Dependency-Audit und Secret-Scan müssen grün sein. Der Audit sperrt bei
   Produktionsabhängigkeiten ab moderate und im gesamten Graphen einschließlich
   Entwicklungswerkzeugen ab high. Der Vollbericht aller Schweregrade liegt als
   weiteres Artefakt bei; niedrigere Befunde dort gehören in die Planung. Ein
   roter Audit wird durch eine gepinnte Korrektur behoben (Override oder Update
   mit Begründung in `pnpm-workspace.yaml`), nicht durch eine Ignore-Liste.
2. Letzten erfolgreichen CI-Lauf zu `main` prüfen: `quality`, `db`, `restore`,
   `upgrade-path`, `e2e-paranoid`.
3. Backup-Status in der Admin-Oberfläche prüfen: letzter Lauf `SUCCESS`,
   Größe plausibel, SHA-256 vorhanden.
4. Speicher prüfen:

```bash
docker system df
docker builder du
```

Lokale Builds räumen ungenutzten BuildKit-Cache nach jedem Build automatisch
auf (`TAXTRONIK_BUILD_CACHE_PRUNE_UNTIL`, Default `168h`). Wenn der Server
trotzdem wächst:

```bash
docker builder prune --force --filter "until=168h"
```

Keine Volumes löschen, solange kein Restore-/Migrationsplan vorliegt.

5. „System → Jobs“ prüfen: keine veralteten oder fehlgeschlagenen Queues und
   kein Wartungsjob mit „Alarm“ (siehe [Wartungsrückstand](#wartungsrückstand-audit-rotate-storage-orphan-cleanup)).

## Monatliche Routine

1. Restore-Drill ausführen oder den automatischen Drill-Nachweis prüfen.
2. `./taxtronik werkzeug verify-chain` gegen den aktuellen Stand ausführen.
3. SMTP-Test-Mail aus der Admin-Konfiguration auslösen.
4. n8n-Ziele prüfen: Workflows veröffentlicht, letzter synthetischer Test
   erfolgreich, keine unerklärten `FAILED`, `PARTIAL` oder `UNROUTED`-Events;
   API-Key-Ablauf und Credential-Berechtigungen kontrollieren.
5. Reverse-Proxy-Zertifikate und Ablaufdaten prüfen. Beim verwalteten
   Traefik-Weg zusätzlich `./taxtronik logs traefik --tail 80` auf ACME-Fehler
   kontrollieren und mit `iptables -vnL DOCKER-USER`, ob die
   [Grenze je Adresse](initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen)
   noch gesetzt ist. Meldet jemand `429`, liefen beim Hochladen schon zwei große
   Uploads vom selben Anschluss, sonst 30 Anfragen von dort zugleich oder
   dauerhaft mehr als 200 je Sekunde ([Grenzen](initial-deploy.md)); ein neuer
   Versuch genügt.
6. Freien Plattenplatz, Docker-Volumes und Backup-Bucket-Retention prüfen.

## Updates

Der Sprung von `v0.2.1` oder einem Stand von `main` ohne eigenen Dienst `portal` braucht zusätzliche
Vorarbeit in fester Reihenfolge: [einmaliger Umstieg](release.md#24-einmaliger-umstieg-von-v021).

Vor jedem Update:

```bash
./taxtronik doctor
./taxtronik backup
```

Das manuell gestartete Backup ist der zusätzliche Betreiber-Nachweis. Auch
`./taxtronik update` selbst erzwingt unmittelbar vor jeder Codeänderung ein
weiteres Backup mit dem noch installierten Release.

`./taxtronik backup` schreibt den Dump zuerst lokal unter `backups/` (bzw.
`BACKUP_HOST_DIR`) und lädt dieselbe Datei danach in den
S3-Backup-Bucket. Ist der Object Store gestört, entstehen die lokalen Dumps
trotzdem, auch die von Tax-CMS und fibu. Der Lauf endet dann mit Fehler und nennt
die gescheiterten Teile. Vor einem Update oder einer Migration gilt das weiterhin
als fehlendes Pflichtbackup. Zusätzlich streamt der Worker täglich um 01:00 UTC einen
Dump direkt nach S3; dieser Tagesjob erzeugt keine lokale Kopie. In einer
Single-Tenant-Installation reiht „Backup starten“ in der Admin-Übersicht einen
zusätzlichen Lauf dieses Worker-Jobs ein — ebenfalls direkt nach S3 und ohne
lokale Kopie; die lokale Kopie unter `backups/` entsteht nur mit
`./taxtronik backup` auf dem Server. Vollständige Datenbank-Dumps sind in der
Admin-Übersicht absichtlich nicht herunterladbar; Download und Restore bleiben
Operator-Aufgaben am Host/S3.

Das Verzeichnis `backups/` gehört der CLI auf dem Host. Kanzlei und Portal binden es
nicht ein und enthalten keinen PostgreSQL-Client; der Worker sieht nur
`backups/restore-drill/`, die Ablage für die Laufkopie des monatlichen
Restore-Drills. `deploy` und `update` legen dieses Unterverzeichnis mit den
passenden Rechten an. Kann der Rechte-Container auf der Ablage nichts ändern
(NFS mit `root_squash`), warnt die CLI, legt es selbst an und setzt auf
`backups/` zusätzlich `o+x`: Docker braucht den Durchgang, sonst startet der
Worker nicht. Auflisten lässt sich das Verzeichnis damit nicht. Wurde
`restore-drill` im laufenden Betrieb gelöscht, scheitert der nächste Drill mit
einer Meldung an die Admins; `./taxtronik deploy` stellt es wieder her. Die
tägliche Sicherung hängt nicht davon ab. Eine Zeile `BACKUP_LOCAL_DIR` aus einer
älteren `.env` wertet `./taxtronik` nicht aus; sie kann entfallen.

Die normalen DB-Dumps aus `backup`/Tagesjob werden von TaxTronik nicht selbst
verschlüsselt. `backups` hat eine 90-Tage-Lifecycle-Regel, aber keinen Object
Lock. Für einen verschlüsselten, zusammenhängenden Wiederanlaufpunkt dient
deshalb `backup-full` (unten); DB-only-Sicherungen benötigen weiterhin ein
verschlüsseltes Betreiber-Dateisystem bzw. extern verschlüsselte Replikation.

Die Kanzleidateien selbst liegen nicht in Postgres, sondern in SeaweedFS.
Zusätzlich sichern:

```bash
./taxtronik backup-files   # Datei-Buckets nach backups/object-store/<timestamp>
./taxtronik backup-full    # konsistentes, verschlüsseltes und signiertes Full-Backup
```

`backup-full` ist bewusst ein Wartungsfenster: Ein globaler Lock verhindert
parallele Läufe; Kanzlei, Portal, Worker und n8n werden vor DB-Dumps und Object-Export
gestoppt. Anschließend werden `seaweed_data`, `redis_data` und `n8n_data` cold
gesichert. Erst nach gemeinsamer age-Verschlüsselung, Löschen des
Klartext-Stagings und Ed25519-Signatur/SHA-256-Inventar starten die
Schreibdienste wieder. Ein Portal, das neben der laufenden Kanzlei angehalten
war, bleibt aus. Ein Kapazitäts-Preflight rechnet konservativ ohne
Kompressionsgewinn.

Abbruchsignale lösen Wiederanlauf und Staging-Cleanup aus, auch bei getrennter
SSH-Verbindung oder wiederholtem Strg-C. Beides läuft in einem eigenen Prozess:
`kill` auf die CLI beendet nur das Warten darauf. Dasselbe gilt für `rollback`
und `tcms restore`; alle drei verlangen `setsid` aus `util-linux` und `env` aus
`coreutils` ab Version 8.31. Fehlt eines davon oder ist das temporäre Verzeichnis
voll, endet der Lauf, bevor er Dienste stoppt.

Klartext-Reste eines abgebrochenen Laufs entfernt der nächste `backup-full`. Ohne
root löscht er Dateien, die frühere Versionen als root angelegt haben, über einen
kurzlebigen Hilfscontainer ohne Netz. Gelingt auch das nicht, nennt er das
Verzeichnis und endet, bevor er Dienste stoppt. Neue Exporte aus `backup-files`
und `backup-full` gehören dem Benutzer, der die CLI aufruft.

In einer systemd-Unit gilt das nur für das erste `systemctl stop`: systemd sendet
Signale an alle Prozesse der Unit, auch an das Aufräumen. Ein zweites
`systemctl stop` oder `systemctl kill` und der Ablauf von `TimeoutStopSec`
(Vorgabe 90 Sekunden) beenden es, und die Dienste bleiben aus. Für solche Läufe
`TimeoutStopSec` deutlich höher setzen, etwa auf 30 Minuten. Einen Host-Crash muss
die Überwachung von außen melden.

Diese Befehle laufen auf einem Host nie gleichzeitig, auch das Aufräumen nach
einem Abbruch zählt dazu:

- `deploy`, `update`, `rollback`, `restore`,
- `backup`, `backup-files`, `backup-full`,
- `tcms restore`, `tcms setup`, `tcms disable`, `tcms rotate-token`,
  `tcms rotate-key`, `tcms rotate-code-key`,
- `doctor --fix`.

`backup` und `backup-files` warten bis zu einer Stunde auf das Ende des anderen
Laufs, die übrigen Befehle brechen nach drei Sekunden ab, ohne etwas zu ändern.
Während der Wartezeit von `tcms rotate-key` (rund fünf Minuten) dürfen andere
Läufe starten; die Rotation wartet danach bis zu einer Stunde auf sie.

`tcms backup` und sein täglicher Zeitplan laufen auch daneben. Sie ändern keine
Daten, starten aber `tcms-db`, wenn sie nicht läuft, und laden SeaweedFS neu,
wenn es die Zugangsdaten ablehnt oder der Backup-Bucket fehlt.

Einzelne Compose-Befehle wie `./taxtronik up` prüft die Sperre nicht: während
eines solchen Laufs nicht verwenden. Die Sperrdatei `.taxtronik.state.lock` bleibt
liegen und muss nicht gelöscht werden.

Beim Wiederanlauf starten zuerst Redis und SeaweedFS, danach jeder Dienst für
sich: Wird ein verwaltetes `tcms-api` oder fibu nicht gesund, laufen Kanzlei,
Portal, Worker und n8n trotzdem wieder an. Der Lauf endet dann mit Fehler und nennt unter
„Nach dem Full-Backup laeuft nicht alles wieder“ jeden fehlenden Dienst mit dem
Befehl zum Nachholen. Die versiegelte Sicherung ist gültig und, falls
eingerichtet, offsite hochgeladen.

Bei einem verwalteten Tax-CMS verweigert `backup-full` vor dem Stoppen der
Dienste, solange ein `tcms restore` nicht abgeschlossen ist oder die
TCMS-Datenbank fehlt, unlesbar oder unerwartet leer ist
([Tax-CMS-Betrieb, Abschnitt 7](tcms-betrieb.md#7-backup-und-restore)).

Existiert nach einem abgebrochenen Deploy oder Produktionsrestore
`.taxtronik.migration-pending` beziehungsweise `.taxtronik.database-restored`,
verweigert `backup-full` den anfänglichen n8n-Start und damit den gesamten Lauf.
Das ist ein Sicherheits-Gate, kein zu löschender Lock: zuerst den dokumentierten
Deploy-/Restore-/Rollback-Pfad abschließen. Dasselbe gilt für manuelle
`./taxtronik up`-/`restart`-Aufrufe; direktes `docker compose` darf nicht als
Umgehung verwendet werden.

#### Full-Backup einrichten

```bash
apt-get install -y age
install -d -m 700 /sicher/offline
age-keygen -o /sicher/offline/age-identity.txt     # nennt den öffentlichen Empfänger age1…
node scripts/backup/manifest.mjs generate-key --out-dir /sicher/offline
```

Danach in die `.env`:

```bash
BACKUP_AGE_RECIPIENT=age1…
BACKUP_MANIFEST_PRIVATE_KEY_FILE=/sicher/offline/backup-manifest-private.pem
BACKUP_MANIFEST_PUBLIC_KEY_FILE=/sicher/offline/backup-manifest-public.pem
```

`age-identity.txt` entschlüsselt jede Sicherung und gehört nicht auf den Server: auf einem anderen
Rechner erzeugen oder nach dem ersten Lauf dorthin verschieben. Ohne sie ist die Sicherung
wertlos. Den privaten Manifest-Schlüssel braucht nur der Lauf selbst. Fehlt etwas davon oder passen die
beiden Manifest-Schlüssel nicht zusammen, nennt `backup-full` es und endet, bevor es Dienste anhält.

Ist ein getrennt administriertes `BACKUP_OFFSITE_*`-Ziel konfiguriert, lädt
`backup-full` die drei Artefakte automatisch hoch. Zulässig sind nur HTTPS,
Bucket-Versioning und Default Object Lock **COMPLIANCE** mit mindestens
`BACKUP_OFFSITE_MIN_RETENTION_DAYS` (Default 90). Größe, Retention und
VersionId jedes Objekts werden geprüft und in einem lokalen Offsite-Receipt
festgehalten. Mit `BACKUP_OFFSITE_REQUIRED=true` gilt eine nur lokale Sicherung
als Fehler.

Verifikation und Entschlüsselung funktionieren auf einem frischen
Restore-System auch ohne vorhandene Produktiv-`.env`:

```bash
./taxtronik backup-verify backups/full/<id> /offline/backup-manifest-public.pem
./taxtronik backup-decrypt backups/full/<id> /restore/staging \
  /offline/age-identity.txt /offline/backup-manifest-public.pem
```

`backup-files` bleibt eine praktische Byte-Kopie, bewahrt für sich aber keine
S3-Version-IDs, Delete Marker oder Retention-Metadaten. Im Full-Backup liefert
der zusätzliche Cold-Snapshot des kompletten SeaweedFS-Volumes die
versionstreue Quelle; ihr tatsächlicher Wiederanlauf muss im isolierten
Vollsystem-Drill nach dem DR-Runbook geprüft werden.

Restore läuft über den Operator-Wrapper:

```bash
./taxtronik restore --list
./taxtronik restore --latest --target-url <postgres-url>
./taxtronik restore --file backups/<dump> --target-url <postgres-url>
```

Ein Dump aus dem Backup-Bucket wird nur eingespielt, wenn sein SHA-256 gegen den `BackupRecord` geprüft werden konnte. Fehlt der Eintrag oder ist die Datenbank nicht lesbar, bricht der Restore ab. Dann übergibt `--expect-sha256 <hex>` den Hash aus dem getrennten Manifest, oder `--allow-unverified` gibt das Objekt ausdrücklich ungeprüft frei. `--latest` wählt nur Objekte mit erfolgreichem Eintrag.

Jeder mutierende Restore verlangt ein explizites Ziel; einen stillen Fallback
auf die produktive `DATABASE_URL` gibt es nicht. Eine gefüllte Zieldatenbank
wird erst nach bestandener Abnahme ersetzt; der bisherige Stand bleibt als
gesperrte Datenbank erhalten und belegt Speicherplatz, bis er gelöscht wird
([Einzelheiten](disaster-recovery.md#gefüllte-zieldatenbank)). Der
In-place-Produktionspfad ist ausschließlich für den kontrollierten DR-Fall
vorgesehen und im Disaster-Recovery-Runbook beschrieben.

Dann:

```bash
./taxtronik update
```

Das Update löst im Registry-Modus zuerst das Ed25519-signierte Manifest für die
Zielversion auf. Erst nach dem Pflichtbackup mit altem Checkout wird exakt der
annotierte `vX.Y.Z`-Tag geholt und per `ff-only` auf den signierten Commit
gebracht. Web und Worker werden als getrennte `image:tag@sha256:…`-Referenzen
gezogen; OCI-Version/Revision müssen zum Manifest passen. Mutable Tags oder ein
abweichender Checkout werden verweigert. Danach folgen Migration, Start,
strikter Health-Smoke (`degraded` ist Fehler) und Deploy-Readiness ohne
Skip-Pfad. Kein `git reset --hard`: Lokale Abweichungen müssen bewusst
aufgelöst werden.

Bevor migriert wird, prüfen `./taxtronik deploy` und `update` die
App-Konfiguration mit dem Schema des **Ziel-Images** (`dist/env-check.js` im
Worker-Image, dasselbe Schema, mit dem die Dienste starten): die Profile `web`,
`portal` und `worker` mit der Umgebung, die Compose den Diensten `app`, `portal`
und `worker` gibt. Jeder Befund erscheint als eigene Zeile. Ein Fehler
bricht `deploy` vor dem Pflichtbackup und `update` vor der Migration ab (das
Update-Backup lief bereits mit dem alten Checkout vor dem Fetch); laufende
Dienste bleiben unverändert.

`./taxtronik doctor` prüft Host-, Compose- und Betriebsregeln selbst (Secrets,
Rollen, Kanal, Traefik, n8n, Signal, Tax-CMS, SMTP-Mailhog). Regeln, die nur das
App-Schema wiederholten (z. B. `NEXTAUTH_TRUST_HOST`, `TRUST_PROXY_HOPS`,
Cookie-Domains, Risk-Layer-Token-Paare), zeigt doctor als
`SCHEMA_WEB`-, `SCHEMA_PORTAL`- und `SCHEMA_WORKER`-Zeilen aus dem lokal vorhandenen Worker-Image der
konfigurierten Version; fehlt es, steht dort eine INFO-Zeile. Unabhängig davon
sind `AUTH_SECRET`, `PORTAL_AUTH_SECRET`, `SECRET_BOX_KEY`, die fünf S3-Schlüssel und
`N8N_HMAC_SECRET` unter 32 Zeichen `FEHLT` (`N8N_HMAC_SECRET` ist nur mit Legacy-Callbacks oder
`N8N_WEBHOOK_BASE_URL` Pflicht), `NEXTAUTH_URL` und `PORTAL_PUBLIC_URL` brauchen
HTTPS und verschiedene Hosts. Zu kurze Secrets werden nie automatisch
rotiert, ein fehlender `SECRET_BOX_KEY` nicht erzeugt
([secret-rotation.md](secret-rotation.md)); einseitig gesetzte
Cookie-Domains sind nur eine Warnung.

Mit `TRUST_PROXY_REQUIRED=true` prüfen `./taxtronik deploy` und `update` vor
der Readiness zusätzlich die Client-IP: Ein Request über den öffentlichen Pfad
(`NEXTAUTH_URL`, also durch den Reverse-Proxy) an `/api/health/client-ip`
liefert die Adresse, die die App mit derselben Funktion wie Rate-Limits,
Kontosperren und Audit-Einträge ermittelt. Ist sie leer oder gleich einer
Adresse des Proxys bzw. der Docker-Netze von App und verwaltetem Traefik
(Gateway, Container-IP), bricht der Lauf wie die übrigen Smokes ab, bevor der
neue Stand als Last-Good gilt; Rückweg über `./taxtronik rollback`. Ursachen:
Der Proxy setzt `X-Forwarded-For` nicht, `TRUST_PROXY_HOPS` ist zu groß, oder
der Server erreicht seinen eigenen öffentlichen Pfad nicht.

Produktion wird nur über den Release-Kanal aktualisiert: Im Source-Modus
(`TAXTRONIK_DEPLOY_CHANNEL=source`) brechen `./taxtronik update` und
`./taxtronik deploy` in Produktion vor `.env`-Vorbereitung, Pflichtbackup,
Fetch, Build und Migration ab, auch mit SSH-signiertem Ziel-Commit.
`./taxtronik doctor` meldet den Source-Kanal in Produktion als FEHLT und ein
noch gesetztes `TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE` als wirkungslos.
Gesperrter Pfad und Signaturbindung außerhalb von Produktion:
[release.md, Abschnitt 2.2](release.md#22-source-kanal-signierte-updates);
Wechsel auf den Release-Kanal:
[Abschnitt 2.3](release.md#23-wechsel-vom-source--auf-den-release-kanal).

**Lokalbuild-Modus — wenn das Update beim Docker-Build zu „hängen“ scheint:**
Der längste Schritt ist `next build` inkl. TypeScript im `builder`-Stage
(mehrere Minuten ohne warmen Layer-Cache; die Ausgabe steht dabei still).
Zwei Eigenheiten sind wichtig:

1. BuildKit-Builds laufen im Docker-**Daemon**. Stirbt die SSH-Session oder
   der Client (hartes CTRL+C), baut der Daemon weiter. Ein neu gestarteter
   `./taxtronik update` wartet dann am Build-Lock
   (`.taxtronik.build.lock`) mit sichtbarer Meldung bzw. hängt sich dank
   BuildKit-Dedupe an den laufenden Build — beides ist gewollt, kein
   Deadlock. Notbremse: `docker ps`/`systemctl restart docker` beendet auch
   verwaiste Builds.
2. Der Build läuft, während der alte Stack noch bedient (Downtime-Minimierung).
   `NODE_OPTIONS` allein genügt hier nicht: Next/Turbopack nutzt weitere
   Prozesse und nativen Speicher außerhalb des JavaScript-Heaps. Jeder
   Docker-Build-Schritt läuft deshalb mit einem harten cgroup-Limit (Default
   `6g`) und ohne Build-Swap. Der Node-Heap ist auf 4 GiB begrenzt, damit die
   TypeScript-Prüfung des Workspaces ausreichend Platz hat. Vor dem Start verlangt das Skript zusätzlich
   Limit + Systemreserve (Default `1g`) als `MemAvailable`. Bei zu wenig RAM
   oder einem Docker/Buildx ohne `--resource` bricht es vor dem Build mit einer
   klaren Meldung ab. Die Defaults lassen sich mit
   `TAXTRONIK_BUILD_MEMORY_LIMIT` und `TAXTRONIK_BUILD_MEMORY_RESERVE`
   anpassen. Reicht der Host nicht, Update in ein Wartungsfenster mit
   gestoppten Diensten legen oder auf den Registry-Modus (Pull statt Build)
   wechseln.

Die Deploy-Readiness prüft dabei nicht nur Storage und Virenscanner, sondern
auch den zum Checkout gehörenden GwG-Datenbankschutz. Ab Migration `04300` /
`04400` müssen insbesondere die stabile Vertretertabelle, Subject- und
Dokumentsatz-Spalten, das exakte Identity-Gate sowie alle zugehörigen
Verification- und Invalidierungs-Trigger tatsächlich in PostgreSQL vorhanden
und aktiv sein. `04400` weist außerdem die Sperre jeder Version-Mutation eines
bereits zugeordneten GwG-Belegs nach. Ein lediglich per
`prisma migrate resolve --applied` geschlossenes Journal reicht weder für
Readiness noch für die Recovery eines Pending-Vertrags aus. Der Nachweis
läuft unmittelbar nach `migrate deploy` vor der Aktivierung neuer Writer und
nochmals in der Deploy-Readiness; bei Abweichungen bleibt die Aktivierung
fail-closed.

Die geprüften Invarianten liegen versioniert unter `packages/db/invariants/gwg`.
Der Operator leitet diese Dateien unverändert an `psql` im Postgres-Container
(read-only, ohne Node auf dem Host); CI führt dieselben Dateien mit
`pnpm --filter @taxtronik/db verify:invariants` gegen die echte Datenbank aus.
Bei einer Abweichung nennt das Log die verletzten Invarianten der ersten
abweichenden Datei mit stabilem Namen, z. B.
`gwg_034.trigger:gwg_check.gwg_check_no_hard_delete`. Ein SQL- oder
Verbindungsfehler wird getrennt davon mit der psql-Meldung ausgegeben und sagt
nichts über den Schutz aus; auch dann starten keine Writer.

### Update auf getrennte Container-Netze

Bis `v0.2.1` teilten sich alle Dienste das Docker-Netz `taxtronik`. Master und
Filer von SeaweedFS waren dort ohne Anmeldung erreichbar und konnten Dokumente
trotz Object-Lock löschen
([ADR 0005, Addendum](../adr/0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-22-object-lock-gilt-nur-für-die-s3-api)),
und jeder Container kam ins Internet. Jetzt stehen Datenbank, Redis und
Object-Store im Netz `taxtronik-daten`, n8n, ClamAV, Signal, eric-bridge und der
Reverse-Proxy in eigenen Netzen. `taxtronik-daten`, `taxtronik-intern-n8n` und
`taxtronik-intern-dienste` haben keinen Weg nach außen
([Übersicht](../architecture.md#container-netze),
[ADR 0019](../adr/0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md)).

`./taxtronik update` und `deploy` stellen eine bestehende Installation ohne
Handgriff um. Volumes und Daten bleiben. Postgres, SeaweedFS und ClamAV werden zu
Beginn einmalig neu erstellt, die Datenbank startet dabei kurz neu. Die noch
laufenden Container von Kanzlei, Worker und n8n kommen sofort in die neuen Netze und
arbeiten bis zu ihrem eigenen Neustart weiter. Die leeren Netze früherer Stände
(`taxtronik`, `taxtronik-n8n`, `taxtronik-dienste`) entfernt der Lauf am Ende.

Vorher prüfen, ob einer dieser Punkte zutrifft:

- **Eigener Reverse-Proxy als Container im Netz `taxtronik`:** Er erreicht App und
  n8n dort nach dem Update nicht mehr. An die Netze `taxtronik-proxy` (Kanzlei und
  n8n) und `taxtronik-portal-proxy` (Mandantenportal) hängen
  (`docker network connect taxtronik-proxy <container>`, ebenso für das zweite;
  dauerhaft in dessen Compose-Datei), und aus `taxtronik` entfernen. Die Netze
  entstehen beim Update; bis zum Umhängen ist die Oberfläche von außen nicht
  erreichbar. Ein Proxy auf dem Host (`127.0.0.1:3000`, `127.0.0.1:3001`,
  `127.0.0.1:5678`) braucht keine Änderung an Netzen.
- **Portaladresse:** Das Mandantenportal läuft als eigener Dienst und braucht eine
  eigene Domain, siehe
  [Umstieg von einem Webdienst](subdomain-trennung.md#umstieg-von-einem-webdienst).
- **ELSTER mit eric-bridge:** `deploy` und `update` erstellen den Container nicht
  neu. Nach dem Update einmal
  `./taxtronik compose --profile elster up -d eric-bridge` ausführen; bis dahin
  erreicht ihn die App nicht. Ein leeres Netz `taxtronik-dienste` räumt der nächste
  Lauf weg.
- **n8n-Workflows mit Zielen im eigenen Netz** (DMS, NAS, ein anderer Mailserver
  als `SMTP_HOST`): n8n erreicht private Adressen nur noch nach Freigabe, siehe
  [Ziele im eigenen Netz](#ziele-im-eigenen-netz-n8n-ssrf-schutz).
- **Eigene Werkzeuge auf dem Host gegen Postgres (5432), S3 (8333), ClamAV (3310),
  Master (9333), Filer (8888) oder Redis:** Diese Ports gibt es nicht mehr.
  `SEAWEED_S3_PORT`, `CLAMAV_HOST_PORT` und `REDIS_HOST_PORT` gelten nur noch im
  Dev-Stack, `SEAWEED_MASTER_PORT` und `SEAWEED_FILER_PORT` sind ohne Wirkung.
  Datenbank: `./taxtronik exec postgres psql -U taxtronik taxtronik`, Object-Store:
  `docker exec -it taxtronik-seaweedfs weed shell`, Redis: siehe
  [Redis-Zugänge](secret-rotation.md#redis). Eigene Container verbinden sich mit
  `--network taxtronik-daten`.
- **Firewall-Regeln nach Docker-Subnetz oder Bridge:** Es kommen neue Netze hinzu,
  siehe [Ausgehender Verkehr](#ausgehender-verkehr).

Stehen danach noch fremde Container im Netz `taxtronik-daten` oder in einem Netz
eines früheren Stands, nennt sie die Ausgabe von `deploy` und `update`, später auch
`./taxtronik doctor` unter `DATENNETZ`.

Zurück auf `v0.2.1` geht es wie in
[Disaster Recovery, Abschnitt 9.4](disaster-recovery.md#94-zurück-auf-v021)
beschrieben. Der ältere Stand arbeitet auf dem Host mit pnpm.

### Ausgehender Verkehr

Einen Weg ins Internet haben nur diese Container, jeder in einem eigenen Netz:

| Container     | Netz (Bridge)                                | Ziele                                                                                                                                                                                              |
| ------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`         | `taxtronik-proxy`                            | Zeitstempelstelle, Microsoft-Anmeldung der Postfächer, `SMTP_HOST` (Testmail, Workflow-Mail), Nachrichten-Feeds beim Abruf von Hand, tcms und fibu im Modus `external`                             |
| `portal`      | `taxtronik-portal-proxy` (`kk-portal`)       | keine eigenen Ziele; das Netz ist für den Reverse-Proxy offen; tcms und fibu im Modus `external`                                                                                                   |
| `worker`      | `taxtronik-worker-ausgang` (`kk-aus-worker`) | `SMTP_HOST`, IMAP und Microsoft-Anmeldung der Postfächer, Zeitstempelstelle, `mds.fidoalliance.org`, `webgate.ec.europa.eu`, Nachrichten-Feeds, Update-Manifest, tcms und fibu im Modus `external` |
| `clamav`      | `taxtronik-clamav-ausgang` (`kk-aus-clamav`) | `database.clamav.net` (443)                                                                                                                                                                        |
| `eric-bridge` | `taxtronik-eric-ausgang` (`kk-aus-eric`)     | Annahmeserver der Finanzverwaltung (443)                                                                                                                                                           |
| `n8n`         | `taxtronik-proxy`                            | Ziele der Workflows                                                                                                                                                                                |
| `traefik`     | `taxtronik-proxy`, `taxtronik-portal-proxy`  | Let's Encrypt                                                                                                                                                                                      |
| `fibu-worker` | `taxtronik-fibu-egress`                      | Bank-, Shop- und KI-Schnittstellen, siehe [fibu-betrieb.md](fibu-betrieb.md)                                                                                                                       |

Die übrigen Dienste (Postgres, Redis, SeaweedFS, Signal, n8n-Runner, tcms, fibu-API,
Datenbanken und die Einmal-Container) kommen nicht hinaus. Ausnahme ist ein Restore in eine
Datenbank außerhalb des Stacks: Sein Einmal-Container steht dafür in
`taxtronik-werkzeug-ausgang`. Die Zuordnung prüft
`scripts/tests/netztrennung-compose.test.mjs`, `./taxtronik doctor` meldet ein
geöffnetes Netz unter `NETZ_INTERN`.

Welche Adressen ein Container innerhalb seines Netzes aufruft, beschränkt der Stack
nicht. Wer das braucht, setzt Regeln in der Kette `DOCKER-USER` der Host-Firewall.
Die Bridge-Namen sind dafür fest; nur `taxtronik-proxy` hat einen von Docker
vergebenen: `br-$(docker network inspect -f '{{slice .Id 0 12}}' taxtronik-proxy)`.
Er bleibt, solange das Netz besteht. Beispiel: ClamAV nur HTTPS, keine Ziele im
eigenen Netz:

```bash
iptables -I DOCKER-USER -i kk-aus-clamav -j DROP
iptables -I DOCKER-USER -i kk-aus-clamav -p tcp --dport 443 -j RETURN
iptables -I DOCKER-USER -i kk-aus-clamav -d 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 -j DROP
iptables -I DOCKER-USER -i kk-aus-clamav -p udp --dport 53 -j RETURN
iptables -I DOCKER-USER -i kk-aus-clamav -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
```

`-I` setzt jede Regel nach vorn, die Reihenfolge ist also umgekehrt. Sie überdauern
einen Neustart nur, wenn die Host-Firewall sie selbst wieder setzt.

Das Mandantenportal hat keine eigenen Ziele im Internet. Für `kk-portal` genügen
`DROP` und die Regel für bestehende Verbindungen, solange tcms und fibu nicht im
Modus `external` laufen.

### Datenbankrollen der Dienste (S-01)

| Dienst   | Rollen                                                                  |
| -------- | ----------------------------------------------------------------------- |
| `app`    | `taxtronik_app` (RLS)                                                   |
| `portal` | `taxtronik_portal` (RLS, nur Tabellen und Spalten des Portals)          |
| `worker` | `taxtronik_app` (RLS), `taxtronik_owner` (BYPASSRLS), `taxtronik_drill` |

Kanzlei und Portal haben keine Verbindung mit BYPASSRLS
([ADR 0027](../adr/0027-portal-eigener-prozess.md)). Der Owner-Client des Workers
verbindet seit Migration `20261006160000_owner_role_least_privilege` nicht mehr als
Superuser `taxtronik`, sondern als `taxtronik_owner`: BYPASSRLS wie bisher, aber nur
Daten lesen und schreiben (keine DDL, kein TRUNCATE, kein `COPY … PROGRAM`, keine Rollenverwaltung,
Audit-Tabellen append-only). Der monatliche Restore-Drill des Workers nutzt
`taxtronik_drill` (CREATEDB + BYPASSRLS, keine Rechte in der Produktiv-DB).
`taxtronik` bleibt dem `migrate`-Container und den Einmal-Containern der CLI
vorbehalten (Backup vor Migrationen, Restore, `psql`).

Das erste `./taxtronik update` auf diesen Stand stellt ohne Handarbeit um:

1. Der aktualisierte Operator ergänzt die Secrets `TAXTRONIK_OWNER_PASSWORD`,
   `TAXTRONIK_DRILL_PASSWORD` und `TAXTRONIK_PORTAL_PASSWORD` in `.env` (wie
   `doctor --fix`).
2. Der Postgres-Container wird einmalig neu erstellt, weil er die Werte für
   sein Init-Skript erhält (kurzer DB-Neustart, die Daten bleiben im Volume).
3. Die Rollensynchronisation legt die Rollen mit Passwort an bzw. zieht ihre
   Attribute nach.
4. Die Migrationen vergeben Grants und Default-Privilegien und legen die
   SECURITY-DEFINER-Funktion `app.purge_tax_deadline_request_links` für den
   DSGVO-Purge an.
5. Der Worker startet mit der neuen `DATABASE_URL` und mit `DATABASE_DRILL_URL`,
   Kanzlei und Portal nur mit ihrer `DATABASE_APP_URL`.

Wiederholte Läufe sind idempotent. `./taxtronik doctor` prüft danach
`DB_ROLE_SECRETS` (Passwörter getrennt), `DB_ROLE_APP`, `DB_ROLE_PORTAL`,
`DB_ROLE_WORKER` und `DB_ROLE_DRILL` (Rollen der Compose-Definition) sowie bei
laufendem Stack `DB_ROLE_LIVE_owner`, `_drill` und `_portal` (Attribute und Grants in
Postgres) und `DB_ROLE_RUN_app`, `_portal` und `_worker` (Rolle der laufenden
Container). Jede Abweichung ist ein Fehler, insbesondere ein Superuser in der
Verbindung eines Dienstes oder BYPASSRLS in der eines Webdienstes.

**„permission denied“ nach dem Update:** Ein Owner-Pfad braucht ein Recht, das
die Migration nicht vergibt — ein Release-Fehler, kein Konfigurationsfehler.
Sofortmaßnahme ohne Rollback ist ein gezielter Grant als Superuser, z. B.

```bash
docker exec -it taxtronik-postgres psql -U taxtronik -d taxtronik \
  -c 'GRANT SELECT ON public.<tabelle> TO taxtronik_owner;'
```

Fehlermeldung und Grant melden; das Recht gehört in eine Migration. Die
Superuser-URL für app, portal oder worker ist keine zulässige Sofortmaßnahme.

**Rollback:** Die Migration ist additiv (Rollen, Grants, eine neue Funktion);
der vorherige Release läuft technisch auf dem neuen Schema. Weil das Update
eine Migration angewendet hat, verlangt `./taxtronik rollback` wie nach jeder
Migration das Vor-Migrations-Backup (Disaster-Recovery-Runbook, Abschnitt
9.2). Ein Release vor dieser Migration verbindet app und worker wieder als
`taxtronik`; eines mit nur einem Webdienst bedient das Portal mit der Rolle der
Kanzlei. Die Rollen `taxtronik_owner`, `taxtronik_drill` und `taxtronik_portal`
und ihre `.env`-Werte dürfen bleiben; ein späteres Update nutzt sie wieder.

### Zugriff je Person prüfen

`./taxtronik werkzeug client-access` prüft, ob die Datenbank jeder Person genau das zeigt, was sie
sehen soll: jedem aktiven Konto der Kanzlei, jedem aktiven Ansprechpartner und den
Hintergrundprozessen, an jeder Tabelle mit Mandantenbezug. Gedacht ist der Befehl für
Updates, die Zugriffsregeln (RLS-Policies) ändern. Er liest nur, in Transaktionen mit
`READ ONLY`, und gibt nur Zahlen und Kennungen aus, keine Namen und Inhalte.

1. Vor dem Update eine Kopie auf demselben Server anlegen. Sie enthält alle Mandantendaten
   und braucht noch einmal den Platz der Datenbank:

   ```bash
   ./taxtronik compose stop app portal worker n8n
   docker exec -it taxtronik-postgres psql -U taxtronik -d postgres \
     -c 'CREATE DATABASE taxtronik_vorher TEMPLATE taxtronik;'
   ```

   Beim [Umstieg von einem Webdienst](subdomain-trennung.md#umstieg-von-einem-webdienst)
   gibt es `portal` vor dem Update noch nicht.

2. Update ausführen. Bis das Ergebnis feststeht, `app`, `portal` und `worker` noch einmal
   anhalten.
3. `./taxtronik werkzeug client-access --alt taxtronik_vorher --json zugriff.json`
4. Ergebnis am Ende der Ausgabe lesen, siehe unten.
5. Kopie löschen: `DROP DATABASE taxtronik_vorher;`

Ohne Kopie prüft derselbe Befehl ohne `--alt` ebenso, ob jemand zu viel oder zu wenig sieht.
Mit ihr nennt er zusätzlich, was sich geändert hat; inzwischen gelöschte Zeilen zählen dabei
nicht. Die geprüfte Datenbank braucht die Mandantengrenze (Migration `20261229100600`), sonst
endet er mit 2; die Kopie hinter `--alt` darf älter sein.

| Letzte Zeilen             | Ende mit | Was zu tun ist                                                                                                                             |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ERGEBNIS: BESTANDEN`     | 0        | Nichts. Die angehaltenen Dienste mit `./taxtronik deploy` starten.                                                                         |
| `ERGEBNIS: ABWEICHUNGEN`  | 1        | Die Dienste angehalten lassen, den Fehler mit `zugriff.json` melden. Die Ausgabe nennt die Schritte.                                       |
| `ERGEBNIS: NICHT GEPRÜFT` | 2        | Ursache aus der Meldung beheben (Verbindung, Rolle, fehlende Kopie, fehlende Migration) und wiederholen. Über den Zugriff sagt das nichts. |

Bei Abweichungen steht darüber je Fehler die Tabelle, die Zahl der Personen und Zeilen und
ein Beispiel:

- `zu weit`: Jemand sieht Zeilen, die eine Regel verbirgt; die Regel steht dabei. Davor
  schützt dann nur noch die Anwendung. Die Policies nicht zurücknehmen, das zeigt noch mehr.
- `zu eng`: Jemandem fehlen Zeilen, die er sehen soll, womöglich Fristen. Muss die Kanzlei
  weiterarbeiten, bevor der Fehler behoben ist, helfen die Dateien in
  [Disaster Recovery, Abschnitt 9.3](disaster-recovery.md#93-nur-die-policies-zurück).

**Gewollt anders als vorher** nennt, was die neuen Regeln verbergen, je Regel mit Quelle:
fremde Mandanten im Portal, Rechnungsentwürfe, nicht freigegebene Dokumente und
Erklärungen, Vollmachten (das Portal öffnet sie nur über den Signaturlink) und so weiter. Hier
ist nichts zu tun. Die Regeln stehen in `packages/db/scripts/client-access-rules.ts`.

**Hinweis für die Kanzlei** ist kein Fehler: Diese Personen vertreten einen Mandanten, sind
ihm fachlich zugeordnet oder haben dort noch Termine und Aufgaben, bekommen dadurch aber
keinen Zugriff (`ACCESS-CLIENT-MODE-001`). Je Zeile entscheiden, ob die Zuständigkeit oder die
Zuweisung geändert werden muss. Die Kennungen stehen unter `zugewiesen` in `zugriff.json`.
Wer zu einer Kennung gehört, zeigt:

```bash
docker exec -it taxtronik-postgres psql -U taxtronik -d taxtronik \
  -c "SELECT id, email FROM staff_user WHERE id = '<Kennung>'"
```

**Dauer:** An einer Testdatenbank mit 2.300 Mandanten, 4.600 Kontakten und 1,25 Millionen
Zeilen waren es bei acht Verbindungen je Datenbank gut fünf Minuten ohne Kopie, sechs bis acht
mit Kopie und 24 mit `--vollstaendig` ohne Kopie. Der Fortschritt erscheint laufend. Konten der
Kanzlei und Hintergrundprozesse sind immer vollständig geprüft. Ansprechpartner fasst der Befehl
zusammen, wo die Policies für zwei von ihnen nachweislich dasselbe ergeben. Wo das nicht genügt
und die Zeit nicht reicht, prüft er eine Stichprobe und nennt Tabelle und Größe.

| Option             | Vorgabe                 | Wirkung                                                                    |
| ------------------ | ----------------------- | -------------------------------------------------------------------------- |
| `--vollstaendig`   | aus                     | alle Ansprechpartner an jeder Tabelle, ohne Zeitgrenze                     |
| `--minuten <n>`    | 3                       | Zeit für Ansprechpartner über die Stichprobe hinaus                        |
| `--stichprobe <n>` | 100                     | so viele Ansprechpartner je Kanzlei und Tabelle mindestens                 |
| `--parallel <n>`   | halbe Kernzahl, 2 bis 8 | Verbindungen je Datenbank; laufen die Dienste, einen kleineren Wert wählen |

### Bestand vor dem Update prüfen

Die Suchen unter [Abgebrochene Migration](#abgebrochene-migration) lesen nur und laufen auch vor
dem Update. Finden sie etwas, lässt es sich ohne Zeitdruck bereinigen. Die Abfragen zu JSON-Angaben
und zur Rolle `taxtronik_portal` stehen als Nummer 5 und 6 im
[Bericht zu Etappe 3](../reviews/2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update).

Welche Tabelle Zeilen ohne passenden Mandanten enthält, sagt im Abbruch die Meldung. Vorher nennt es
diese Abfrage; keine Zeile heißt keine Tabelle:

```sql
SELECT * FROM (
  SELECT s.table_name AS tabelle,
         (xpath('//n/text()', query_to_xml(format(
           'SELECT count(*) AS n FROM public.%I k WHERE client_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.client m
                                WHERE m.tenant_id = k.tenant_id AND m.id = k.client_id)',
           s.table_name), false, true, '')))[1]::text::bigint AS zeilen
    FROM information_schema.columns s
    JOIN information_schema.tables t USING (table_schema, table_name)
   WHERE s.table_schema = 'public' AND t.table_type = 'BASE TABLE'
     AND s.column_name IN ('tenant_id', 'client_id')
   GROUP BY s.table_name HAVING count(*) = 2) je_tabelle
 WHERE zeilen > 0;
```

**Anonymisierter Mandant, der noch zugelassen ist**
(`20261231420000_anonymisiert_ist_nicht_zugelassen`). Das Update entzieht ihm die Zulassung, ohne
es zu melden. Danach nimmt die Datenbank für ihn keine Dokumente, Rechnungen und Anforderungen mehr
an. Wer betroffen ist, zeigt nur eine Abfrage vorher:

```sql
SELECT id, datev_no, anonymized_at FROM public.client
 WHERE anonymized_at IS NOT NULL AND allow_active;
```

### Abgebrochene Migration

PostgreSQL rollt eine gescheiterte Migration vollständig zurück; die Daten sind danach wie
vorher. Kanzlei, Portal, Worker und n8n bleiben gestoppt, das Backup liegt bereit.

1. Die Ausgabe nennt Migration, Spalte, Anzahl und Abhilfe. Steht dort nur `current
transaction is aborted`, nennt `./taxtronik logs postgres` die Ursache.
2. Betroffene Zeilen klären und bereinigen:
   `./taxtronik compose exec postgres psql -U taxtronik -d taxtronik`
3. `./taxtronik update` wiederholen. Es setzt an der abgebrochenen Migration fort.

Dasselbe gilt, wenn das Update unterbrochen wurde (Strg+C, getrennte Verbindung, Neustart des
Servers): Punkt 3 genügt. Ob PostgreSQL die letzte Migration noch übernommen hat, liest der Lauf
am Schema ab. Meldet er `Stand unklar`, hat jemand das Schema seit dem Abbruch von Hand geändert,
oder die Migration besteht aus mehreren Transaktionen. Dann das Backup von vor dem Update
einspielen
([Rollback über Migrationen hinweg](disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option)).

**Versendete Rechnung ohne Dateiversion** (`20261228130100_rechnung_festschreibung`). Die Suche
nennt je Rechnung die Spalte des Verweises:

```sql
SELECT i.id, i.number, v.spalte
  FROM public.invoice i
 CROSS JOIN LATERAL (VALUES ('document_id', i.document_id),
                            ('xrechnung_document_id', -- fehlt in v0.2.1
                             (to_jsonb(i) ->> 'xrechnung_document_id')::uuid)) AS v(spalte, id)
 WHERE i.status <> 'DRAFT' AND i.format <> 'PDF' AND v.id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.document_version f WHERE f.document_id = v.id);
```

Fehlt die Datei auch in den Sicherungen, den Verweis dieser Spalte leeren:

```sql
UPDATE public.invoice SET <Spalte> = NULL WHERE id = '<Rechnung>';
```

**Offene GwG-Prüfung mit Freigabevermerk** (`20261228130200_gwg_pruefung_festschreibung`):

```sql
SELECT id, client_id, status, verified_at, verified_by FROM public.gwg_check
 WHERE status IN ('DRAFT', 'IN_REVIEW') AND verified_at IS NOT NULL AND destroyed_at IS NULL;
```

Nach fachlicher Klärung den Vermerk entfernen und die Prüfung nach dem Update in der Anwendung
freigeben:

```sql
UPDATE public.gwg_check SET verified_at = NULL, verified_by = NULL WHERE id = '<Prüfung>';
```

**Zeile ohne passenden Mandanten** (`20261228140100_mandantenpaar_fremdschluessel`). Je genannter
Tabelle zu finden mit:

```sql
SELECT * FROM public.<Tabelle> k
 WHERE client_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.client m
                    WHERE m.tenant_id = k.tenant_id AND m.id = k.client_id);
```

Eine solche Zeile ist eine Störung der Mandantentrennung: Ursache klären und den richtigen
Mandanten aus dem Vorgang bestimmen. Den Mandanten eines Hinweises und eines im Tax-CMS oder in
fibu verknüpften Dokuments halten Schutztrigger fest. Sie ruhen nur in der Transaktion, die ihn
berichtigt:

```sql
BEGIN;
SET LOCAL session_replication_role = replica;
UPDATE public.<Tabelle> SET client_id = '<Mandant>' WHERE id = '<Zeile>';
COMMIT;
```

`portal_inbox_read` hat keine `id`; dort nennen `thread_id` und `contact_id` die Zeile. Einen
Hinweis (`notification`) ohne zuordenbaren Vorgang stattdessen löschen. Nennt die Meldung
`time_entry.tenant_id`, fehlt die Kanzlei; gesucht wird dann nach `tenant_id NOT IN (SELECT id FROM
public.tenant)` und ebenso `tenant_id` berichtigt. Anlass, Zeile, alten und neuen Wert festhalten:
Das Protokoll der Anwendung erfasst den Eingriff nicht. Ob alles stimmt, prüft die Migration beim
nächsten Lauf.

**Datenbankrolle `taxtronik_portal` mit zu vielen Rechten** (`20261231100000_portalrolle`). Das
Update legt diese Rolle an; `v0.2.1` und `main` ohne eigenen Dienst `portal` kennen sie nicht. Gibt
es sie schon und darf sie mehr als vorgesehen, endet das Update mit `PORTALROLLE_ABWEICHEND` und nennt
in Klammern, was zu viel ist. Klären, wer sie angelegt hat, und sie umbenennen. Mitgliedschaften und
Objekte behält sie, das Update legt danach eine eigene an:

```sql
ALTER ROLE taxtronik_portal RENAME TO <anderer_name>;
```

Ein Programm, das sich mit ihr anmeldet, braucht danach den neuen Namen und ein neues Passwort: Das
Update hat ihr vor dem Abbruch schon ein eigenes gegeben und Sonderrechte wie `CREATEDB` entzogen. Wer
sie vor dem Update umbenennt, behält beides.

**JSON-Angaben in unerwarteter Form** (`20261231325000_form_der_portalangaben`). Die Ausgabe nennt
nur die Migration, das Protokoll von PostgreSQL dazu eine Bedingung, deren Name auf `_form` endet, etwa
`form_submission_answers_form`. Tabelle, Spalte und Anzahl liefert Abfrage 5 im
[Bericht zu Etappe 3](../reviews/2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update).

Eine allgemeine Bereinigung gibt es nicht. Die Angaben stammen aus dem Portal oder gehören zum
Nachweis, und welche Form richtig wäre, hängt vom Einzelfall ab. Einträge in `audit_log` dürfen nicht
geändert werden, sonst bricht die Prüfkette. Dem Hersteller mitteilen: bisherige und neue Version,
Name der Bedingung und Ergebnis der Abfrage, aber nicht den Inhalt der Zeilen. Muss die Kanzlei bis
dahin arbeiten, geht es nach
[DR 9.2](disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option), bei `v0.2.1` nach
[9.4](disaster-recovery.md#94-zurück-auf-v021) auf den bisherigen Stand zurück.

**Zeiteintrag auf der Rechnung eines anderen Mandanten**
(`20261231410000_zeiteintrag_rechnung_gleicher_mandant`). Die Suche nennt auch Einträge ohne
Mandanten:

```sql
SELECT z.id, z.description, z.client_id, r.number, r.status, r.client_id AS rechnungsmandant
  FROM public.time_entry z
  JOIN public.invoice r ON r.id = z.invoice_id
 WHERE (z.tenant_id, z.client_id) IS DISTINCT FROM (r.tenant_id, r.client_id);
```

Welche Angabe falsch ist, entscheidet die Kanzlei. Gehört die Leistung zum Mandanten der Rechnung,
diesen am Zeiteintrag eintragen:

```sql
UPDATE public.time_entry SET client_id = '<Mandant>' WHERE id = '<Zeiteintrag>';
```

Gehört sie nicht auf die Rechnung, die Zuordnung lösen; der Eintrag ist dann wieder abrechenbar. Ob
die Rechnung zu korrigieren ist, bleibt gesondert zu klären:

```sql
UPDATE public.time_entry SET invoice_id = NULL WHERE id = '<Zeiteintrag>';
```

Auch diesen Eingriff festhalten.

Verweise, deren Ziel schon vor dem Update fehlte, brechen
`20261231310100_verweisspalten_fremdschluessel` nicht ab. Sie bleiben als Teil des Nachweises
stehen, `./taxtronik doctor` nennt sie in der Zeile `VERWEISE` mit Spalte und Anzahl. Neue Werte
prüft die Datenbank.

Ebenso hält `20261231340000_uploads_prueft_der_worker` nicht an, wenn eine alte Zeile einen
unerwarteten Speicherort hat. `doctor` nennt die Tabelle in der Zeile `SPEICHERORTE`. Solche Zeilen
lassen sich erst wieder ändern, wenn Bucket und Schlüssel stimmen.

### Recovery des GwG-Migrationsfehlers `03400` (P3018/42883)

Eine vor dem ersten Release kurzzeitig auf `main` vorhandene Fassung von
`20260801003400_gwg_fail_closed_and_destruction` konnte beim Upgrade eines
verifizierten Rechtsträger-Altbestands vor Anlage der kontrollierten
Vernichtungsfunktion abbrechen. Prisma/PostgreSQL rollen diese Migration als
Ganzes zurück; das offene Prisma-Journal und der lokale Migrationsvertrag
blockieren danach dennoch weitere Migrationen. Operator-Guard und produktiver
Migrate-Container erkennen ausschließlich diese exakte Signatur (`42883`,
fehlende Funktion, `applied_steps_count = 0` und keine der neuen Spalten),
führen den Pending-Vertrag nur auf einen neueren Fix-Commit fort und markieren
den DB-Eintrag vor dem korrigierten Neuversuch automatisch als `rolled-back`.
Andere Migrationsfehler bleiben unverändert fail-closed.

Legacy-Lokalinstallationen können im Last-Good-State noch keinen Quell-Commit
enthalten. Ein solcher Pending-Vertrag darf nur mit bereits gesetzter
DB-Restore-Pflicht, nachgewiesener Ziel-Commit-Ancestry und der exakten
GwG-Fehlersignatur fortgesetzt werden. Wurde Prisma kontrolliert manuell
aufgelöst, ist stattdessen ein vollständig geschlossenes Prisma-Journal nötig,
in dem jede Migration des bisherigen Pending-Zielcommits erfolgreich
abgeschlossen ist. Zusätzliche Migrationen eines nachweislichen
Vorwärts-Commits dürfen danach unter derselben, niemals abgeschwächten
DB-Restore-Pflicht angewendet werden.

Die Operator-CLI (`./taxtronik` mit `scripts/ops-lib.sh` und den Domänendateien
unter `scripts/ops/`) lädt ihre Funktionen beim Prozessstart, auch den Teil, der mit
Node läuft und die `.env` sowie den Stand einer Rotation schreibt
(`scripts/ops/betrieb.mts`, [ADR 0026](../adr/0026-betriebs-cli-in-typescript.md)).
Gleichzeitige Aufrufe schreiben die `.env` nacheinander. Sobald ein Update den
Checkout per Fast-forward verändert hat, schreibt sie deshalb nach dem
erfolgreichen Pflichtbackup einen atomaren, auf Checkout, Installations-State
und Migrationsmarker gebundenen Handoff und startet sich einmal aus dem neuen
Checkout neu. Der Fast-forward und damit der Neustart erfolgen nur für einen
zuvor verifizierten Stand (Release: signiertes Manifest; Source: SSH-Signatur
oder ausdrücklich protokolliertes Opt-out).
Der neue Prozess setzt denselben `./taxtronik update`-Lauf ohne
zweiten Operator-Aufruf fort und kann dadurch auch gerade erst ausgelieferte
Marker-/DB-Recovery automatisch anwenden. Nur ein höchstens 15 Minuten alter,
vom selben Betriebssystembenutzer gehaltener `0600`-Handoff ist gültig.
Ungültige oder veraltete Handoffs werden verworfen und führen sicher zu einem
neuen Pflichtbackup. Den
Migrations-Pending-Marker weiterhin niemals löschen oder von Hand editieren;
bei Registry-/Tag-Deployments auch kein manuelles `git pull` anstelle der
signierten Release-Auswahl verwenden.

War die ursprüngliche Datenbankprobe nur vorübergehend `unknown`, darf die
automatische Fortsetzung den Übergang zusätzlich anhand eines unveränderten
Prisma-Migrationsbaums zwischen Quell- und altem Zielcommit sowie eines
vollständig abgeschlossenen Migrationsjournals als migrationsfrei attestieren.
Ohne beide Nachweise bleibt der Marker unverändert fail-closed.

Von Hand geht es nach Backup und bei gestoppten Writern im `migrate`-Container:

```bash
prisma() { ./taxtronik compose run --rm --no-deps migrate node /app/node_modules/prisma/build/index.js "$@"; }
prisma migrate resolve --rolled-back 20260801003400_gwg_fail_closed_and_destruction
./taxtronik compose run --rm --no-deps migrate
prisma migrate status
```

Für diesen Fall weder `--applied` noch `migrate reset` verwenden. Prisma
dokumentiert den Ablauf unter
[Failed migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing#failed-migration).

Die Operator-CLI setzt für neu erzeugte Dateien `umask 077` und härtet `.env`
auf Modus `0600`. Ausschließlich Git-Operationen, die den getrackten
Release-Checkout aktualisieren (Fast-Forward oder Rollback), laufen mit
`umask 022`; die Image-Builder normalisieren die Quellmodi zusätzlich vor jedem
Runtime-Copy. So bleiben Secrets restriktiv, während der non-root-User `node`
Migrationen und Anwendungscode sicher lesen kann. Eine hostseitige
`seaweedfs-s3.generated.json` gibt es nicht mehr: SeaweedFS rendert die
Konfiguration beim Containerstart flüchtig unter `/run` als UID 1000 mit Modus
`0400`. Historische generierte Dateien werden entfernt. Die CLI muss unter dem
Dateieigentümer des Deployment-Checkouts ausgeführt werden.

## Datenbankverbindungen

Kanzlei und Portal haben je Prozess einen Verbindungs-Pool (`DATABASE_APP_URL`,
Rollen `taxtronik_app` und `taxtronik_portal`, RLS: Request-Transaktionen samt
Anmeldung und Sitzungsprüfung). Der Worker hat zwei: den App-Pool
(`taxtronik_app`, mandantenbezogene Jobs) und den Owner-Pool (`DATABASE_URL`, Rolle
`taxtronik_owner`: Outbox-Zustellung, Anmeldelinks des Portals, Wartung und
mandantenübergreifende Listen). Zeitüberschreitungen beim Start
von Transaktionen in Worker-Jobs deuten auf einen zu knappen Pool hin
(`WORKER_DB_POOL_MAX` bzw. `WORKER_DB_OWNER_POOL_MAX`, Summe unten beachten).
Kein Pool verbindet als Superuser (S-01); die
`superuser_reserved_connections` bleiben damit auch bei ausgeschöpften Pools
für `psql` des Operators frei. Eine Transaktion hält ihre Verbindung bis zu
15 s. Die Obergrenzen setzt Compose je Dienst:

| `.env`-Variable            | Compose-Default | Pool                       |
| -------------------------- | --------------- | -------------------------- |
| `APP_DB_POOL_MAX`          | 20              | app, App-Pool              |
| `PORTAL_DB_POOL_MAX`       | 10              | portal, App-Pool           |
| `WORKER_DB_POOL_MAX`       | 5               | worker, App-Pool           |
| `WORKER_DB_OWNER_POOL_MAX` | 10              | worker, Owner-Pool         |
| `POSTGRES_MAX_CONNECTIONS` | 100             | Postgres `max_connections` |

Ohne Compose (Entwicklung, Skripte) gilt je Pool der Code-Default 10
(`DATABASE_APP_POOL_MAX`/`DATABASE_OWNER_POOL_MAX`, Fallback auf das veraltete
`DATABASE_CONNECTION_LIMIT`). `./taxtronik doctor` addiert die vier Pools, den
n8n-Pool (2) und eine Reserve von 10 (superuser_reserved, Migration,
Backup-Dump, `psql`) und meldet `FEHLT`, wenn die Summe `max_connections`
übersteigt, ab 80 % `WARN`. Mit den Defaults sind es 57 von 100.
`APP_DB_OWNER_POOL_MAX` ist ohne Wirkung; doctor weist darauf hin. Wer die Pools
erhöht, hebt `POSTGRES_MAX_CONNECTIONS` mit an (je Verbindung einige MB RAM) oder
setzt PgBouncer davor.

Jeder Container ist auf 256 Prozesse und Threads begrenzt, Postgres wegen eines
Prozesses je Verbindung auf 512 (`pids_limit`, Messwerte in
[ADR 0019](../adr/0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md#prozesse)).
Mehr als etwa 450 Verbindungen lässt das nicht zu. Den Verbrauch zeigt
`docker stats --no-stream` in der Spalte `PIDS`.

Zeitgrenzen der App-Rolle (F-06): Der App-Pool setzt je Verbindung
`statement_timeout` 20 s und `idle_in_transaction_session_timeout` 30 s.
`lock_timeout` 5 s ist eine Datenbankeinstellung der Rollen `taxtronik_app` und
`taxtronik_portal` (nur für die Datenbank `taxtronik`) und gilt damit für jede Verbindung
dieser Rollen, auch ohne Pool. Für das Portal stehen dort auch
`idle_in_transaction_session_timeout` 4 s und `transaction_timeout` 20 s.
Wartet ein Request länger als 5 s auf eine Sperre (etwa die Audit-Sperre eines
Tenants hinter einer langen Transaktion), bricht die Anweisung mit SQLSTATE
`55P03` (`lock timeout`) ab, statt den App-Pool mit wartenden Requests zu
füllen. Wartezeiten ab 1 s stehen schon vorher im Postgres-Log
(`log_lock_waits`). Die Owner-Rolle (Worker-Wartungsjobs) und die
Migrationsrolle haben kein `lock_timeout`. Die Einstellung liegt im Cluster
(`pg_db_role_setting`), nicht im `pg_dump`; `./taxtronik restore` setzt sie in der
Ziel-Datenbank selbst und bricht ab, wenn sie danach fehlt oder abweicht
([Disaster Recovery](disaster-recovery.md#3-restore-procedure-postgres)). Kontrolle:

```bash
./taxtronik exec postgres psql -U taxtronik -d taxtronik -c \
  "SELECT r.rolname, s.setconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE s.setdatabase = (SELECT oid FROM pg_database WHERE datname = 'taxtronik')"
```

**JIT ist aus.** Compose startet Postgres mit `jit=off`. Die Übersetzung lohnt
erst bei langen Auswertungen und kostet bei den kurzen, breiten Abfragen der
Konsole je Aufruf mehr Zeit als die Abfrage selbst. Bestehende Installationen
erhalten die Einstellung mit dem nächsten Update beim Neuaufbau des Containers;
eine Migration ist nicht nötig. Bei einer Datenbank außerhalb von Compose selbst
setzen: `ALTER SYSTEM SET jit = off;`, danach `SELECT pg_reload_conf();`.
Kontrolle:

```bash
./taxtronik exec postgres psql -U taxtronik -d taxtronik -c "SHOW jit"
```

### Das Portal überlastet die Datenbank

Ein übernommener Portalprozess kann PostgreSQL ausbremsen, solange er läuft; Zeitgrenzen seiner
Rolle kann er selbst aufheben ([ADR 0027](../adr/0027-portal-eigener-prozess.md)). Anzeichen in
Kanzlei, Worker oder `./taxtronik logs postgres`:

- Vorgänge brechen mit `lock timeout` (`55P03`) ab, `log_lock_waits` nennt Sitzungen von
  `taxtronik_portal`,
- `out of shared memory`, `sorry, too many clients already`,
- PostgreSQL startet neu (`terminated by signal 9`, `the database system is in recovery mode`),
- die Platte ist voll (`No space left on device`, `could not write init file`).

```bash
./taxtronik compose stop portal
```

Der Befehl beendet auch zurückgebliebene Datenbanksitzungen des Portals. Lässt sich eine nach fünf
Sekunden nicht beenden, erzwingt er es: PostgreSQL trennt dann kurz alle Verbindungen und meldet
`terminated by signal 9`. Kanzlei und Worker verbinden sich neu und arbeiten ohne Neustart weiter.
Warnt der Befehl, PostgreSQL nehme keine Verbindung an, dessen Protokoll prüfen.

Vor dem nächsten Start des Portals den Vorfall prüfen und die
[Zugänge des Portals rotieren](secret-rotation.md#sitzungsschlüssel-des-mandantenportals). Aus bleibt
das Portal bei `backup-full`, solange die Kanzlei läuft, und bei `setup`, `disable`, `rotate-token`
und `rotate-key` von Tax-CMS und fibu. Steht auch die Kanzlei, etwa nach einem Rechnerausfall während
der Sicherung, startet `backup-full` beide. **Es startet wieder mit `deploy`, `update` und
`rollback`** sowie mit `./taxtronik up -d` und `restart` ohne Dienstnamen, allein mit
`./taxtronik up -d portal`. `deploy` und `update` setzen dabei Passwort, Verbindungsgrenze und
Einstellungen aller Dienstrollen zurück.

**Wenn `./taxtronik` nicht läuft**, etwa weil `.env` fehlt, dasselbe von Hand. Ein `docker stop`
allein genügt nicht: Eine laufende Anweisung überlebt das Ende ihres Clients und hält ihre Sperren.

```bash
docker stop taxtronik-portal
docker exec -u postgres taxtronik-postgres pkill -TERM -f '^postgres: taxtronik_portal '
sleep 5
docker exec -u postgres taxtronik-postgres pkill -KILL -f '^postgres: taxtronik_portal '
```

Findet `pkill` keine Sitzung mehr, meldet es nichts und endet mit 1; dann ist nichts weiter zu tun.

**Volle Platte.** Das Anhalten beendet das Wachsen, schafft aber keinen Platz. `df -h` zeigt den Stand
am Volume der Datenbank, die Zahl der Einträge des Portals:

```bash
./taxtronik exec postgres psql -U taxtronik -d taxtronik -c \
  "SELECT date_trunc('hour', occurred_at) AS stunde, count(*) FROM audit_log WHERE actor_type = 'CLIENT_CONTACT' GROUP BY 1 ORDER BY 1 DESC LIMIT 24"
```

Platz am Server schaffen oder das Volume vergrößern, nie Dateien im Datenverzeichnis löschen.
PostgreSQL nimmt danach ohne Neustart wieder Verbindungen an. Die Einträge gehören zur Prüfkette und
bleiben; Sicherungen wachsen um sie. Zurück auf den Stand davor führt nur eine Wiederherstellung der
letzten Sicherung, und mit ihr geht auch die Arbeit der Kanzlei seither verloren. Das entscheidet die
Kanzleileitung.

## Logs und Request-ID

Kanzlei, Portal und Worker schreiben strukturierte JSON-Zeilen (pino) nach stdout;
`./taxtronik logs app`, `logs portal` und `logs worker` zeigen sie.

- **Web:** Jede Antwort trägt den Header `x-request-id`. Jede Logzeile, die
  während dieses Requests entsteht (Server Components, Server Actions, Route
  Handler und deren Hintergrundarbeit), enthält dasselbe Feld `requestId`.
  Unbehandelte Fehler erscheinen zusätzlich als `request: unbehandelter Fehler`
  mit `requestId`, Routenmuster `routePath` (ohne konkreten Pfad und ohne
  Query-String, der Einmal-Token tragen kann) und Next.js-`digest`. Meldet ein
  Nutzer einen Fehler, genügt die Request-ID aus den Entwicklerwerkzeugen des
  Browsers (Netzwerk, Antwort-Header):

  ```bash
  ./taxtronik logs app --since 24h | grep '"requestId":"<id>"'
  ```

- **Eingehende IDs:** Setzt der Reverse-Proxy bereits `X-Request-ID`, übernimmt
  die App den Wert nur, wenn er eine UUID oder 16 bis 64 Hex-Zeichen ist
  (etwa nginx mit `proxy_set_header X-Request-ID $request_id;`). Jeder andere
  Wert wird durch eine neue UUID ersetzt; Freitext, Namen oder Client-IPs
  gelangen so nicht in die ID. Die nginx-Zeile gehört auf die `server`-Ebene
  neben die vorhandenen `proxy_set_header`; in einem `location`-Block verwirft
  sie dort `Host` und `X-Forwarded-For`.
- **Worker:** Jede Zeile eines Jobs trägt `queue` (Queue-Name) und `jobId`.

## Abfragestatistik (pg_stat_statements)

Postgres lädt `pg_stat_statements` (Compose: `shared_preload_libraries`) und
führt je normalisierter Anweisung Aufrufe, Gesamt- und Durchschnittszeit.
Werte stehen dort als Platzhalter (`$1`); Utility-Anweisungen wie
`ALTER ROLE … PASSWORD` werden nicht erfasst
(`pg_stat_statements.track_utility=off`). Die Extension liegt in der
Wartungs-DB `postgres`, nicht in der App-Datenbank: Sie ist nicht „trusted“
(der Restore-Drill ohne Superuser könnte einen Dump mit ihr nicht einspielen)
und gäbe ihre Sichten sonst an alle Rollen frei. Lesen dürfen Superuser und
Mitglieder von `pg_read_all_stats` bzw. `pg_monitor`, nicht `taxtronik_app`.

Neue Installationen legen die Extension beim ersten Start an
(`infra/scripts/postgres-init.sh`). Bestandsinstallationen laden die
Bibliothek nach dem nächsten `./taxtronik update` (Compose erzeugt `postgres`
wegen der geänderten Startparameter neu) und brauchen danach einmalig:

```bash
./taxtronik exec postgres psql -U taxtronik -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" \
  -c "REVOKE ALL ON pg_stat_statements, pg_stat_statements_info FROM PUBLIC" \
  -c "GRANT SELECT ON pg_stat_statements, pg_stat_statements_info TO pg_read_all_stats"
```

Teuerste Anweisungen der App-Datenbank nach Gesamtzeit (für langsame
Einzelaufrufe `ORDER BY mean_exec_time DESC`):

```bash
./taxtronik exec postgres psql -U taxtronik -d postgres -c "
  SELECT calls, round(total_exec_time) AS total_ms,
         round(mean_exec_time::numeric, 1) AS mean_ms, rows,
         left(regexp_replace(query, '\s+', ' ', 'g'), 100) AS query
    FROM pg_stat_statements
   WHERE dbid = (SELECT oid FROM pg_database WHERE datname = 'taxtronik')
   ORDER BY total_exec_time DESC LIMIT 20"
```

Die Statistik überlebt Neustarts; nach einer Optimierung setzt
`SELECT pg_stat_statements_reset();` (Superuser) sie zurück. Einzelne langsame
Anweisungen mit Dauer, aber ohne Parameterwerte, stehen zusätzlich im
Postgres-Log (`log_min_duration_statement`, Default 1000 ms).

## Fehlgeschlagene Läufe über alle Kanzleien

Die zeitgesteuerten Worker-Jobs bearbeiten alle Kanzleien nacheinander.
Scheitert eine Kanzlei oder ein einzelner Vorgang, protokolliert der Lauf den
Fehler, bearbeitet die übrigen und endet danach als Fehler. „System → Jobs“
zeigt ihn unter „Fehlgeschlagen“, der letzte Fehler nennt Anzahl, Kanzlei-ID und
Ursache, zum Beispiel
`invoice-overdue-check: 1 von 3 Tenants fehlgeschlagen (<id>: …)`.

Tägliche und wöchentliche Jobs versucht die Queue bis zu dreimal, Backup und
Restore-Drill zweimal; Minutentakte holen den Rest im nächsten Takt nach. Eine
Wiederholung bearbeitet nur, was noch offen ist: Hinweise und Mails entstehen
nicht doppelt. Bleibt ein Job rot, `./taxtronik logs worker --tail 200` nach der
Kanzlei-ID durchsuchen und die Ursache beheben; der nächste Lauf holt den Rest
nach.

## Wartungsrückstand (audit-rotate, storage-orphan-cleanup)

Die Audit-Archivierung (`audit-rotate`, wöchentlich) und die Bereinigung
verwaister Speicherobjekte (`storage-orphan-cleanup`, alle 6 Stunden) arbeiten
je Lauf bis zu etwa zehn Minuten und melden, was danach weiterhin fällig ist.
„Fällig“ heißt: Audit-Einträge 90 Tage nach ihrem Ereigniszeitpunkt
(`AUDIT_ARCHIVE_MIN_AGE_DAYS`), Speicherkandidaten 30 Minuten nach dem
Journaleintrag, Object-Lock-Objekte erst mit dem gespeicherten
Retention-Ende.

Einstellungen der Audit-Archivierung in der `.env`, wirksam nach
`./taxtronik up -d worker`:

| Variable                     | Vorgabe | Bedeutung                                                        |
| ---------------------------- | ------- | ---------------------------------------------------------------- |
| `AUDIT_ARCHIVE_MIN_AGE_DAYS` | 90      | Tage zwischen Ereignis und Auslagerung, 1 bis 3650               |
| `AUDIT_ARCHIVE_BATCH`        | 5000    | höchstens so viele Einträge je Segment, 1 bis 50000              |
| `AUDIT_ARCHIVE_MODE`         | `SOFT`  | `HARD` ist nicht umgesetzt und wirkt wie `SOFT`, mit Log-Warnung |

Ein leerer Wert gilt als Vorgabe. Einen ungültigen Wert meldet die
Konfigurationsprüfung vor `deploy` und `update`; der Worker startet damit nicht.

**Kennzahl.** Jeder vollständige Lauf meldet die Zahl offener fälliger
Einträge, die Fälligkeit des ältesten davon, wie viele Läufe in Folge mit
Rückstand endeten und ob die Alarmschwelle erreicht ist. Sichtbar ist das
unter „System → Jobs“ (Spalte „Rückstand“, Badge „Alarm“) und in
`GET /api/health/detail` (nur ADMIN/PARTNER) im Abschnitt `maintenance`, dort
auch für `gwg-object-lock-extend` (siehe
[Object-Lock gebundener GwG-Belege](#object-lock-gebundener-gwg-belege-gwg-object-lock-extend)):

```json
"maintenance": {
  "status": "alarm",
  "jobs": [
    {
      "queue": "audit-rotate",
      "readable": true,
      "lastRunAt": "2026-10-04T03:12:00.000Z",
      "backlog": 1200,
      "oldestPendingDueAt": "2026-09-28T03:00:00.000Z",
      "oldestPendingAgeMs": 795600000,
      "consecutiveRuns": 2,
      "alarm": true,
      "threshold": { "consecutiveRuns": 3, "maxOverdueMs": 604800000 }
    }
  ]
}
```

`oldestPendingAgeMs` ist das Alter des ältesten offenen Eintrags seit seiner
Fälligkeit zum Abfragezeitpunkt; zwischen zwei Läufen wächst es weiter.
`maintenance.status` ist `alarm`, solange ein Job über der Schwelle liegt, und
`unknown`, wenn ein Status in Redis nicht lesbar war. Der Abschnitt enthält
keine Kanzlei- oder Tenant-Angaben. HTTP-Code und `status` der Route folgen
weiter nur den Diensten: Ein Rückstand ist kein Ausfall. Die öffentliche
`/api/health` bleibt beim binären Dienststatus; der Docker-HEALTHCHECK und
Auto-Restart reagieren deshalb nicht auf einen Rückstand.

**Alarmschwelle.** Alarm, sobald der Rückstand nach **3 Läufen in Folge**
noch besteht **oder** der älteste offene Eintrag seit **mehr als 7 Tagen**
fällig ist. Die Werte stehen ausschließlich in der Konstanten
`MAINTENANCE_BACKLOG_ALARM_THRESHOLD` in `apps/worker/src/maintenance-backlog.ts`;
Job-Ergebnis und Health-Ausgabe übernehmen sie von dort. Effektiv heißt das:
`storage-orphan-cleanup` alarmiert nach etwa 12 Stunden anhaltendem Rückstand
(drei Läufe im 6-Stunden-Takt), `audit-rotate` spätestens beim dritten
Wochenlauf in Folge mit Rückstand, meist schon beim zweiten: Ist der älteste
offene Eintrag dann noch derselbe wie eine Woche zuvor, ist er länger als
7 Tage fällig.

**Alarmwege**, beide je Tag dedupliziert:

- Benachrichtigung an die aktiven ADMIN/PARTNER jeder betroffenen Kanzlei mit
  den Zahlen dieser Kanzlei (Art „Rückstand Audit-Archivierung“ bzw.
  „Rückstand Speicherbereinigung“, Link auf „System → Jobs“). Eine ungelesene
  Benachrichtigung wird bei jedem Lauf aktualisiert; neu angelegt wird
  höchstens eine je Empfänger und UTC-Tag. Fällt der Rückstand unter die
  Schwelle, schließt der nächste Lauf offene Hinweise.
- Mail an `OPS_ALERT_EMAIL` (derselbe Weg wie `health-alert`) mit den
  Gesamtzahlen ohne Kanzleibezug, höchstens eine je Job und UTC-Tag. Scheitert
  der Versand, versucht es der nächste Lauf erneut. Ohne `OPS_ALERT_EMAIL` gibt
  es nur die Benachrichtigungen.

**Vorgehen bei Alarm.** `./taxtronik logs worker --tail 200` auf Meldungen von
`audit-rotate` (TSA-Stempel, Object-Store) bzw. `storage-orphan-cleanup`
(`operator investigation required`: dauerhaft fehlschlagende Kandidaten)
prüfen. Ein Rückstand, der trotz vollständig genutztem Zeitbudget wächst,
braucht mehr Durchsatz (Object-Store, TSA) oder einen zusätzlichen Lauf, kein
Abschalten des Alarms. Zum Ändern der Schwelle genügt die Konstante; nach dem
Worker-Update gilt sie ab dem nächsten Lauf.

### Uploads aus dem Portal (upload-abschluss)

Eine Datei aus dem Mandantenportal liegt zunächst im Bucket `eingang`, ihre Zeile steht auf
„Virenprüfung läuft“. Der Worker-Job `upload-abschluss` prüft sie auf Viren, legt sie mit ihrer
Aufbewahrungsfrist am Zielort ab und trägt das Ergebnis ein, normalerweise innerhalb weniger
Sekunden ([ADR 0005](../adr/0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-30-das-portal-liest-und-legt-im-eingang-ab)).

- **Bleibt „Virenprüfung läuft“ stehen:** `./taxtronik ps worker clamav redis-portal` und
  `./taxtronik logs worker --tail 200`. Ist nur `redis-portal` gestört, startet der Job nach
  Zeitplan jede Minute. Ist ClamAV gestört, versucht er es sofort noch einmal, dann in wachsenden
  Abständen bis zu einer Stunde; ein Neustart des Workers beginnt sofort von vorn.
- **„Prüfung fehlgeschlagen“:** Nach einer Stunde ohne Datei im Eingang gibt der Job auf, etwa
  weil der Upload mittendrin abbrach. Der Mandant lädt die Datei neu hoch.

### Object Store oder Virenscanner antwortet nicht

Kanzlei und Portal warten beim Hochladen höchstens fünf Sekunden auf eine Antwort des Object Store.
Der Worker wartet 30 Sekunden.

- **Alle Uploads enden mit einem Fehler (`500`), obwohl SeaweedFS läuft:** Es braucht länger als fünf
  Sekunden je Antwort; bei drei Sekunden gelingen Uploads noch. `./taxtronik logs seaweedfs --tail 80`
  lesen und prüfen, ob die Platte mit `seaweed_data` überlastet ist.
- **Nach einem Ausfall** scheitern Uploads noch bis zu fünf Sekunden weiter, danach gehen sie ohne
  Zutun wieder.
- **Bleibt der Object Store stehen,** warten auch Dateien über 2 MB, die ihn nicht brauchen, etwa ein
  BWA-Import: einmalig rund zehn Sekunden. Danach scheitern Uploads sofort und halten niemanden mehr
  auf. Antwortet ClamAV noch auf `PING`, prüft aber nichts mehr, warteten solche Importe im Versuch
  ebenso lange. Kleinere Dateien sind nicht betroffen.

### Umzug interner Dateien (interne-ablage-umzug)

Interne Dokumente, Personaldokumente und DSGVO-Pakete liegen seit der Trennung des Portals im
Bucket `staff-private`. Vorhandene Dateien zieht der Worker bei jedem Start und danach alle sechs
Stunden um, je Lauf höchstens zehn Minuten lang. Die alten Dateien in `general` löscht die
Speicherbereinigung 31 Minuten nach dem Lauf; bis dahin erreicht sie noch der S3-Zugang des Portals.

Fehlt eine Datei in beiden Buckets oder passt sie nicht zu ihrem Eintrag, bleibt der Eintrag stehen.
Der Job geht an ihr vorbei, versucht sie bei jedem Lauf erneut und endet dann unter
„System → Jobs“ als fehlgeschlagen. `./taxtronik doctor` zählt in der Zeile `INTERNE_ABLAGE`, was
noch in `general` steht. Die einzelnen Einträge:

```bash
./taxtronik exec postgres psql -U taxtronik taxtronik -c \
  "SELECT 'Dokument' AS art, v.id, v.storage_key FROM document_version v
     JOIN document d ON d.id = v.document_id
    WHERE d.classification IN ('STAFF_PRIVATE', 'PERSONNEL') AND v.storage_bucket = 'general'
   UNION ALL
   SELECT 'DSGVO-Paket', id, storage_key FROM dsgvo_export
    WHERE storage_bucket = 'general' AND object_deleted_at IS NULL"
```

Ein DSGVO-Paket lässt sich am Antrag neu anfordern. Ein Dokument kommt nur aus einer Sicherung des
Objektspeichers zurück ([Disaster Recovery](disaster-recovery.md#4-restore-procedure-seaweedfs)).

Nach einer Rücksicherung der Datenbank auf einen Stand vor dem Umzug nennen die Einträge wieder
`general`. Der Worker findet die Dateien in `staff-private` und stellt die Einträge beim nächsten
Start um. Eine ältere Version kennt `staff-private` nicht; für sie legt `./taxtronik rollback` die
Dateien vor dem Wechsel nach `general` zurück, merkt die Kopien in `staff-private` zum Löschen vor
und setzt die Versionierung von `general` aus
([Rollback](disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option)).

### Object-Lock gebundener GwG-Belege (gwg-object-lock-extend)

Ein GwG-Beleg, der als Nachweis im Tax-CMS verknüpft ist oder war oder an fibu
gebunden war, gilt zugleich als steuerliche Unterlage; die Datenbank hebt sein Aufbewahrungsende
auf die Steuerfrist bzw. das Ende der GwG-Frist (TCMS-NACHWEIS-001,
FIBU-NACHWEIS-001, RT3D-K-01). Der GOVERNANCE-Lock seiner Objektversionen im GwG-Bucket endet
dagegen 5 Jahre und 1 Tag nach dem Upload. Der Worker-Job
`gwg-object-lock-extend` (stündlich) verlängert ihn je Objektversion bis zum
Aufbewahrungsende: nur die exakte Version, nur verlängern (nie mit
`BypassGovernanceRetention`), danach nachlesen. Er liest nur festgeschriebene
Stände, läuft idempotent und hält den Stand je Version in
`gwg_object_lock_extension` fest (bestätigtes Lock-Ende; bei Fehlschlag Zahl,
Beginn und fester Code). Den Altbestand verlängert der erste Lauf nach dem
Update; danach kommen nur Versionen dazu, deren Aufbewahrungsende die
Datenbank neu anhebt (Mandatsende, Umklassifizierung zum GwG-Beleg). Die
GwG-Pflichtvernichtung übersteuert den Lock eines solchen Belegs nicht mehr;
nach Ablauf beider Fristen ist er ohnehin abgelaufen.

**Status und Alarm** wie oben: „System → Jobs“ (verlängert, unverändert,
gescheitert, Rückstand), `maintenance` in `GET /api/health/detail`,
Benachrichtigung „Rückstand Object-Lock gebundener GwG-Belege“ an ADMIN/PARTNER
der Kanzlei und Mail an `OPS_ALERT_EMAIL`. Bei stündlichem Lauf heißt die
Schwelle: Alarm nach etwa drei Stunden anhaltendem Fehlschlag. Jeder Fehlschlag steht zusätzlich als Fehler im Worker-Log
(`gwg-object-lock-extend: Object-Lock nicht verlängert`, mit Dokument- und
Versions-ID und Code, ohne Schlüssel oder Antworttext).

**Vorgehen bei Alarm.** Code im Log bzw. in `gwg_object_lock_extension.last_error`
prüfen:

- `AccessDenied`: Dem S3-Zugang des Workers (`<S3_ACCESS_KEY>-worker`) fehlt am
  Bucket `gwg` ein Recht aus `infra/scripts/seaweedfs-s3.template.json`.
- `NoSuchObjectLockConfiguration`/`InvalidRequest`: Der Bucket ist ohne
  Object-Lock angelegt (`./taxtronik doctor`, Deploy-Readiness).
- `STORAGE_VERSION_ID_MISSING`: Altbestand ohne gespeicherte Objektversion;
  ohne exakte Version verlängert der Job nicht (fachlich klären).
- `OBJECT_LOCK_EXTEND_UNVERIFIED`: Der Speicher bestätigt das neue Ende nicht.

Bis zur Behebung hält allein die Datenbank die Frist (unveränderlich ab der
Bindung, Claim der Vernichtung); der Job versucht es jede Stunde erneut.
**Nicht automatisch geprüft:** Die Tests laufen gegen eine
Speicherschicht-Attrappe. Dass die eingesetzte Object-Store-Version
(SeaweedFS) `PutObjectRetention` für einzelne Objektversionen umsetzt und ein
Verkürzen ohne Bypass abweist, ist vor dem Release gegen den echten Speicher zu
belegen (Release-Rehearsal: Beleg mit Verweis anlegen, Job laufen lassen,
`GetObjectRetention` der Version vergleichen, Verkürzen und Löschen ohne Bypass
müssen scheitern).

## SMTP

Mailhog ist nur Dev. Produktion benötigt ein echtes SMTP-Relay:

- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_FROM`
- optional `SMTP_USER` / `SMTP_PASSWORD`

`./taxtronik doctor` blockt `mailhog` und `localhost:1025`/`127.0.0.1:1025`.

Anmeldelinks des Mandantenportals und Codes für die Unterschrift einer Vollmacht
erzeugt und verschickt der Worker. Steht er, kommt keiner an; die Anmeldeseite sagt
das nach spätestens zwei Minuten bei jeder Adresse gleich. Bestehende Sitzungen laufen
weiter.

Bei Mail-Ausfall:

1. `doctor` ausführen.
2. SMTP-Test-Mail auslösen.
3. Worker-Logs prüfen: `./taxtronik logs worker --tail 120`.
4. Relay-Logs beim Betreiber prüfen.

## n8n

n8n ist im Stack enthalten; sobald die Kanzlei die Integration aktiviert,
gehört es zum überwachten Produktionsbetrieb. Im bewusst deaktivierten Modus
bleiben die TaxTronik-Kernfunktionen unabhängig. Mailhog ist dagegen nie ein
Produktionsdienst. Die Integration besitzt zwei getrennte Ebenen:

1. **Instanzverwaltung:** UI-URL und optional API-URL/API-Key zum Auflisten,
   Prüfen und selektiven Importieren von Workflows. TaxTronik veröffentlicht
   oder überschreibt bestehende Workflows nicht.
2. **Event-Routing:** exakte Production-Webhook-URL je Workflow und die dazu
   aktivierten Event-Abonnements. Ein Event kann an mehrere Ziele gehen.

Instanz-UI (`https://n8n.example`), API-URL
(`https://n8n.example/api/v1`), Webhook-Präfix
(`https://n8n.example/webhook`) und exakte Production-URL
(`https://n8n.example/webhook/<workflow-route>`) nicht verwechseln. Der interne
Compose-Dienst `http://n8n:5678` bleibt ausschließlich ein Reverse-Proxy-Upstream
und wird nicht als fachliche n8n-Adresse im ACP gespeichert.
`N8N_WEBHOOK_BASE_URL` ist nur noch der Legacy-Pfad
`<Präfix>/<event>`; neue Installationen und eigene Workflows nutzen
workflow-spezifische Ziele im Routing-Modus `EXPLICIT`. Production-Compose
lässt den ENV-Fallback standardmäßig leer. Sobald er für eine Migration gesetzt
ist, verlangt TaxTronik auch bei deaktivierten Legacy-Callbacks ein mindestens
32 Zeichen langes `N8N_HMAC_SECRET` für die Outbound-Signaturen.

Globale eingehende Legacy-Callbacks `/api/n8n/*` sind unabhängig davon
default-off und liefern `404`. Eine befristete Migration erfordert exakt
`N8N_LEGACY_CALLBACKS_ENABLED=true` sowie in Produktion ein mindestens
32 Zeichen langes `N8N_HMAC_SECRET`. Aktivierung, betroffene Workflows und
Abschaltdatum im Betriebsjournal festhalten; nach der Migration wieder
`false` setzen und App/Worker neu starten. Der Rückruf
`/api/n8n/research-result` ist entfallen und antwortet auch mit dem Flag `404`:
Recherche-Workflows vor dem Update auf
`/api/integrations/n8n/v1/research-result` umstellen (Vorlage
`04-risk-research.json`).

Den Aktivstatus einer Route wählt der Administrator beim Speichern selbst
(ADR 0013, Nachtrag vom 2. Dezember 2026). TaxTronik erzwingt vorher keinen
Test, die Einrichtung empfiehlt ihn; auch deaktivierte Routen sind testbar.
Änderungen an Production-URL, Test-URL oder Eventauswahl verwerfen den
Prüfnachweis, ändern aber nicht den Aktivstatus. Ein neues Signatur-Secret
deaktiviert alle Routen. Der Worker-Job `n8n-connection-probe` prüft aktive
Routen mit `taxtronik.ping` alle 15 Minuten (nicht bei n8n Cloud).

### Tägliche und monatliche Kontrolle

- `./taxtronik doctor` sowie App-/Worker-/n8n-Logs prüfen.
- Unter **Administration → Einstellungen → n8n-Automatisierung** den Zustand jedes
  Ziels prüfen. `PARTIAL` heißt: mindestens ein Fan-out-Ziel fehlgeschlagen;
  `UNROUTED`: für ein ausdrücklich konfiguriertes Event existiert derzeit kein
  aktives Abonnement, oder eine Änderung, Deaktivierung oder Löschung der Route
  beziehungsweise ein neues Signatur-Secret hat die letzte wartende Zustellung
  abgebrochen. Nie abonnierte Events enden dagegen ohne Alarm als
  `SKIPPED`. Nach Korrektur
  der Route nur fachlich freigegebene offene Events über **Jetzt zuordnen**
  nach Bestätigung von Alter und Datenschutzrisiko nachholen; es gibt kein
  automatisches Replay auf ein später angelegtes Ziel. Nicht mehr gewünschte
  Events mit **Nicht senden** auditiert als `SKIPPED` abschließen.
- Wiederholte `FAILED`-Zustellungen anhand ihrer stabilen `deliveryId`
  untersuchen. Nicht durch manuelle Workflow-Ausführung „beheben", bevor die
  Idempotenz geklärt ist. Die UI zeigt offene Fehler unabhängig von neueren
  Erfolgen zuerst und lädt sie seitenweise nach. Einen Retry nur bei weiterhin
  identischer Route, URL und Secret-Zuordnung auslösen. Veraltete oder fachlich
  verworfene Altfehler bewusst mit **Quittieren** ohne HTTP-Versand als
  `SKIPPED` abschließen; TaxTronik protokolliert die Admin-Entscheidung in der
  Evidence-Chain.
- Monatlich jedes aktive Ziel mit dem synthetischen Event-Beispiel über seine
  separate Test-URL prüfen und anschließend die n8n-Execution kontrollieren.
  Der Test zeigt nur sein Ergebnis an und ändert den Prüfstatus der Route nicht.
  Nur `taxtronik.ping` darf zusätzlich gegen eine veröffentlichte
  Production-URL laufen; fachliche Events niemals. Keine Echtdaten als
  Testinput.
- Der tägliche Job `n8n-retention` läuft um 03:45 UTC. Er löscht terminale
  Outbox-Payloads samt Zustellhistorie nach 90 Tagen (`DELIVERED`, `SKIPPED`,
  `UNROUTED`) bzw. 180 Tagen (`FAILED`, `PARTIAL`). `PENDING` und `PROCESSING`
  werden nie gelöscht. Gehashte Callback-Idempotenzbelege werden nach 180
  Tagen gelöscht. Lauf und alle Löschzähler im Worker-Log überwachen.
- Der tägliche Job `mail-outbox-retention` läuft um 04:15 UTC. Er löscht
  Versandaufträge der Mandanten-Mails (`mail_outbox`) im Endstatus
  (`PROVIDER_ACCEPTED`, `PARTIAL_FAILURE`, `NO_RECIPIENT`, `FAILED`,
  `UNKNOWN`, `SKIPPED`), deren letzter Statuswechsel länger als ein
  Kalenderjahr zurückliegt; bei `FAILED` und `UNKNOWN` zählt die Eskalation.
  Die Frist entspricht der Steuertermin-Versandhistorie (Entscheidung A8).
  `QUEUED`, `RETRY_PENDING` und `SENDING` werden nie gelöscht. Der Job arbeitet
  je Kanzlei über die App-Rolle im Systemkontext in Stapeln zu 500 Aufträgen
  bis zum Zeitbudget der Wartungsjobs (zehn Minuten) und meldet im
  Job-Ergebnis gelöschte Aufträge, Stichtag (`cutoff`), Rückstand (`backlog`)
  und `budgetExhausted`. Im Worker-Log stehen die Löschzähler je Kanzlei und
  die Zusammenfassung; ein dauerhafter Rückstand deutet auf ein Problem mit
  der Datenbank oder einen sehr großen Altbestand hin. Nach der Löschung zeigt
  der Vorgang für diese Mail keinen Zustellstatus mehr.
- Prüfen, ob Workflows nach Änderungen tatsächlich **veröffentlicht** wurden.
  Gespeicherte Entwürfe ändern die Production-Ausführung nicht.
- Ablauf und Scopes des n8n-API-Keys kontrollieren. Wenn die Edition keine
  Scoped Keys unterstützt, den weitreichenden Schlüssel in einem dedizierten
  Service-Account/Projekt führen und kurz befristen.
- n8n-Ausführungsdaten und Fehler-Payloads gemäß Löschkonzept bereinigen;
  Zugriff auf die n8n-UI und Credentials regelmäßig rezertifizieren.
- Das Production-Compose setzt `N8N_DIAGNOSTICS_ENABLED=false` und deaktiviert
  außerdem den externen Template-Katalog sowie n8n-Versionsabrufe. Updates
  werden über den im TaxTronik-Release gepinnten Image-Digest eingespielt. Eine
  abweichende Freigabe externer Abrufe ist als Datenfluss zu dokumentieren;
  Telemetrie bleibt wegen § 203 StGB und Datenminimierung deaktiviert. Referenz:
  [n8n Deployment-Umgebungsvariablen](https://docs.n8n.io/hosting/configuration/environment-variables/deployment/).

Die Zustellung ist at least once. `eventId` bleibt über Fan-out und Retries
stabil; `deliveryId` bleibt für ein einzelnes Ziel über Retries stabil.
Ein fachlicher Workflow muss Seiteneffekte dauerhaft und fehlertolerant nach
`deliveryId` idempotent machen. Ein begrenzter n8n-**Remove Duplicates**-Knoten
genügt nicht: Er kann volllaufen und vor einem fehlgeschlagenen Seiteneffekt
bereits den Schlüssel verbrauchen. Die Nonce im HMAC-Header ist nur
Replay-Schutz eines HTTP-Versuchs und kein fachlicher Idempotenzschlüssel.

### Verbindungs- und Credential-Prüfung

- Das pro Tenant verschlüsselt gespeicherte HMAC-Secret ist im
  n8n-Crypto-Credential der eingehenden TaxTronik-Events identisch. Das globale
  `N8N_HMAC_SECRET` wird nur noch für ausdrücklich aktivierte Legacy-Callbacks
  oder den ausdrücklich gesetzten Outbound-Fallback
  `N8N_WEBHOOK_BASE_URL` benötigt. Sobald einer der Pfade aktiv ist, erzwingt
  die Produktionskonfiguration mindestens 32 Zeichen.
- `N8N_ENCRYPTION_KEY` passt zum bestehenden n8n-Volume.
- Der TaxTronik-Import materialisiert die erreichbare App-Basis und
  tenantgebundene Callback-Key-ID als nicht geheime Node-Konfiguration. Nach
  URL-, Domain- oder Tenant-Wechsel die verwalteten Workflows kontrolliert
  aktualisieren; neue Workflows rufen ausschließlich
  `/api/integrations/n8n/v1/*` auf und haben keinen Datenbankzugriff.
- Die App-Basis kommt aus dem separat gespeicherten Feld
  **TaxTronik-Adresse aus n8n**. Für `BUNDLED` ist der Standard
  in Produktion `http://app:3000`, im lokalen Dev-Stack
  `http://host.docker.internal:3000`; für `SELF_HOSTED`/`CLOUD` muss die URL
  aus der n8n-Laufzeit erreichbar sein. Sie ist nicht automatisch mit der
  Browser-/`NEXTAUTH_URL` identisch.
- In veröffentlichten Workflows dürfen keine
  `__TAXTRONIK_API_URL__`-,
  `__TAXTRONIK_CALLBACK_KEY_ID__`-, `__SMTP_FROM__`- oder
  `__GWG_OFFICER_EMAIL__`-Platzhalter übrig sein. Bei manuellem
  Dateiimport die Nicht-Geheimnisse direkt in den betroffenen Nodefeldern
  pflegen.
- Das Credential **TaxTronik Callback** ist Generic Header Auth und enthält
  ausschließlich `Authorization: Bearer <token>`. Nur tatsächlich
  benötigte Scopes
  (`requests:read`, `gwg:read`,
  `research:write`, `inbound-mail:write`) freigeben.
  Jeder fachliche Aufruf braucht eine eindeutige
  `x-taxtronik-request-id`, die über seine HTTP-Retries stabil bleibt.
- Der mitgelieferte Container blockiert `$env`-Zugriff aus Nodes.
  Die materialisierten Nicht-Geheimnisse liegen in den konkreten Nodes;
  Secrets gehören nur in Credentials. Dadurch benötigen die Workflows keine
  editionsabhängigen Custom Variables und laufen mit n8n Community.
- Die API-URL endet auf `/api/v1`; die Event-Ziele dagegen auf einer konkreten
  `/webhook/<route>`. Ein Ausfall der Management-API bedeutet nicht zwingend,
  dass gespeicherte Webhook-Ziele ausfallen.
- Außerhalb des isolierten Compose-Netzes TLS erzwingen. Outbound-HMAC und
  Callback-Token authentisieren, verschlüsseln aber keine
  §-203-/Personendaten.

Bei Auth-Fehlern Secrets nicht blind neu generieren. Erst Richtung und
Credential unterscheiden: TaxTronik → n8n verwendet HMAC mit
Timestamp/Nonce; n8n → TaxTronik verwendet Key-ID, Bearer-Token, Scope und
eindeutige Request-ID. Beim Outbound-Pfad
`x-taxtronik-event`, `x-taxtronik-delivery-id`, Nonce und
Body prüfen. Beim Callback bedeuten `401` ungültige Zugangsdaten,
`403` fehlenden Scope, `409` einen noch laufenden parallelen Aufruf
(oder einen wiederholten Read) und `503` einen nicht verfügbaren
Replay-Speicher. Ein Retry eines bereits erfolgreich abgeschlossenen
`research-result`- oder `request-inbound`-Writes antwortet idempotent mit
`200` und `duplicate: true`.
Rotation erfolgt ausschließlich nach
[`secret-rotation.md`](secret-rotation.md#n8n-secrets).

### Ziele im eigenen Netz (n8n-SSRF-Schutz)

HTTP- und Mail-Knoten in n8n-Workflows erreichen keine privaten Adressen
(`N8N_SSRF_PROTECTION_ENABLED`). Sonst könnte jede Person mit Zugang zu n8n
darüber Dienste im Netz des Servers ansprechen. Immer freigegeben sind `app`
sowie die Namen aus `STAFF_COOKIE_DOMAIN` und `SMTP_HOST`, damit Callbacks und
Mailversand funktionieren. Öffentliche Ziele sind nicht betroffen.

Braucht ein Workflow ein weiteres Ziel im LAN, etwa ein DMS, oder steht
`SMTP_HOST` als private IP-Adresse in der `.env`, dort freigeben und n8n mit
`./taxtronik up -d n8n` neu erstellen:

- `N8N_SSRF_ALLOWED_HOSTNAMES=dms.kanzlei.lan` für Namen, mehrere mit Komma
- `N8N_SSRF_ALLOWED_IP_RANGES=192.168.10.20/32` für Adressen oder Bereiche

So eng wie möglich freigeben. Die Docker-Netze des Stacks gehören nicht auf
diese Liste. Ein gesperrter Aufruf scheitert in der Execution mit
`SsrfBlockedIpError`.

### Fehlerbilder

| Signal                               | Ursache/Prüfung                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `404`                                | Test-URL oder falsche Route gespeichert; Workflow nicht veröffentlicht               |
| `401`/`403`                          | Outbound-HMAC, Callback-Key/-Token/-Scope oder Management-API-Key falsch             |
| Callback `409`                       | Gleiche Request-ID läuft noch oder wiederholter Read; `Retry-After` beachten         |
| Callback `503`                       | Redis-/Replay-Speicher nicht verfügbar; Callback schlägt fail-closed fehl            |
| API rot, Webhooks grün               | Management-URL/-Key gestört; Zustellpfad separat bewerten                            |
| alle Ziele rot                       | n8n/Netz/TLS/Outbound-HMAC prüfen                                                    |
| genau ein Ziel rot                   | exakte URL, Veröffentlichung und letzte Execution dieses Workflows prüfen            |
| `200`, aber fachlich ohne Wirkung    | Nachgelagerte Nodes/Callback-Credentials prüfen; Transportstatus ist kein Fachstatus |
| Duplikate                            | Dauerhafte, transaktionale Idempotenz nach stabiler `deliveryId` fehlt               |
| Route ist deaktiviert                | Beim Speichern nicht als aktiv gewählt oder nach neuem Signatur-Secret abgeschaltet  |
| Automatischer Test fehlgeschlagen    | Meldung an der Route; n8n-/Runner-Log, Credential und Veröffentlichung prüfen        |
| Container erreicht `localhost` nicht | Compose-Service-DNS (`n8n`, `app`) statt Loopback verwenden                          |
| `SsrfBlockedIpError`                 | Ziel hat eine private Adresse; unter „Ziele im eigenen Netz“ freigeben               |

Bei Reverse Proxy `N8N_WEBHOOK_URL`, `N8N_PROXY_HOPS` und Forwarded-Header passend
setzen; offizielle Anleitung:
[n8n hinter einem Reverse Proxy](https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/).
Test- und Production-URLs sowie Publish-Semantik beschreibt die
[Webhook-Dokumentation](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/).

Die fachliche Einrichtung und der vollständige Eventkatalog stehen in
[n8n-Automatisierungen](../anwenderdoku/n8n-automatisierungen.md).

### n8n-Major-Update

n8n 3 wird für den Eigenbetrieb nur noch als Container-Image ausgeliefert.
TaxTronik betreibt n8n schon immer über den im Release gepinnten Image-Digest;
eine npm-Installation gibt es im Stack nicht. Das Update auf 3.x läuft deshalb
über den normalen `./taxtronik update` mit dem neuen Digest.

Vor dem Update zusätzlich zu den Schritten unter [Updates](#updates):

- ein verifiziertes `./taxtronik backup-full` erstellen. Der erste Start von
  n8n 3 migriert die n8n-Datenbank. Ein Wechsel zurück auf 2.x ist bei n8n kein
  unterstützter Weg; zurück geht es über den Restore dieses Backups mit
  n8n-Datenbank, `n8n_data` und der dazugehörigen `.env`.
- optional in n8n 2.x unter **Settings → Migration Report** den Bericht für
  Version 3 prüfen. Für die mitgelieferten Vorlagen meldet er keine
  betroffenen Workflows.
- prüfen, ob im n8n-Volume noch ein Verzeichnis `binaryData` liegt:
  `docker exec taxtronik-n8n ls /home/node/.n8n`. n8n 3 benennt es beim ersten
  Start in `storage` um und startet nicht, wenn beide Verzeichnisse existieren.
  Alle seit Juni 2026 ausgelieferten n8n-Stände legen nur `storage` an.

Geänderte Vorgaben in n8n 3, die eigene Workflows treffen können: Ein Code-Node
bricht nach 60 statt 300 Sekunden ab (`N8N_RUNNERS_TASK_TIMEOUT`), der
Compression-Node entpackt höchstens 256 MiB und 1.000 ZIP-Einträge, die
Editor-Oberfläche sendet eine Content-Security-Policy und der Import eines
Workflows per URL entfällt. Ältere Nodes wie Function, Item Lists, Cron und
Interval sind entfernt. Neue Credentials verschlüsselt n8n mit
Datenschlüsseln aus der n8n-Datenbank, die mit `N8N_ENCRYPTION_KEY` umhüllt
sind. n8n-Datenbank und Schlüssel gehören deshalb immer gemeinsam ins Backup;
`backup-full` sichert beides. Die vollständige Liste steht in den
[n8n-3.0-Änderungen](https://docs.n8n.io/changelog/v30-breaking-changes/).

### n8n-Task-Runner

Code-Nodes laufen nicht im n8n-Prozess, sondern im getrennten Dienst
`n8n-runner` (Container `taxtronik-n8n-runner`, externer Modus nach der
[n8n-Anleitung](https://docs.n8n.io/hosting/configuration/task-runners/)).
`deploy` und `update` starten ihn mit n8n neu; `./taxtronik ps` zeigt ihn mit
eigenem Healthcheck.

- **Abgrenzung:** Der Runner hängt nur im internen Netz `taxtronik-n8n-runner`,
  das er mit n8n teilt. Er erreicht weder Postgres, Redis, Object Store, App
  noch das Internet und hat weder das n8n-Volume noch Credentials. Das Image
  ist die shell-lose `distroless`-Variante mit schreibgeschütztem Dateisystem.
  Gestartet wird nur der JavaScript-Runner; Python-Code-Nodes sind nicht
  freigegeben.
- **Version:** `n8nio/runners` muss exakt die n8n-Version tragen. Renovate
  schlägt beide nur gemeinsam vor, ein Test prüft die Gleichheit.
- **Secret:** n8n und Runner teilen `N8N_RUNNERS_AUTH_TOKEN`. `deploy`,
  `update` und `doctor --fix` erzeugen es bei bestehenden Installationen
  automatisch. Rotation siehe [Secret-Rotation](secret-rotation.md).
- **Verhalten:** Ohne laufenden Runner bleiben Code-Nodes hängen, bis n8n den
  Auftrag abbricht; Webhook-Workflows mit Code-Node antworten dann mit Fehler.
  Nach etwa 15 Sekunden ohne Auftrag beendet der Runner seinen Prozess und
  startet ihn beim nächsten Code-Node neu. Der erste Aufruf danach dauert rund
  eine Sekunde länger.
- **Prüfen:** `./taxtronik logs n8n-runner` und
  `./taxtronik ps n8n-runner`. Ein verbundener Runner meldet
  „Waiting for launcher's task offer to be accepted“, sobald n8n einen Auftrag
  hat.

### Automatischer n8n-Verbindungstest

Der Worker-Job `n8n-connection-probe` schickt alle 15 Minuten einen signierten
`taxtronik.ping` an jede aktive Route, die dieses Event abonniert hat und nicht
im Testmodus steht. Damit läuft die ganze Kette: n8n, veröffentlichter Workflow,
Signatur-Credential und Code-Node im Task-Runner. Ein Fehlschlag wird im selben
Lauf nach 20 Sekunden einmal wiederholt. Das Ergebnis steht wie beim manuellen
Test an der Route und an der Verbindung. Bleibt eine Route fehlgeschlagen,
meldet `health-alert` den Dienst „n8n-Verbindungstest“ an `OPS_ALERT_EMAIL`.

- Typische Meldungen: `HTTP 404` (Workflow nicht veröffentlicht),
  `HTTP 500` (Signatur oder Credential passt nicht),
  „Keine Antwort innerhalb von 10 s“ (Task-Runner läuft nicht oder hängt).
- Verbindungen vom Typ n8n Cloud prüft der Job nicht, weil jeder Aufruf dort
  gegen das Ausführungskontingent der Kanzlei zählt; dort bleibt der manuelle
  Test.
- Wer den automatischen Test für eine Route nicht möchte, entfernt dort das
  Abo von `taxtronik.ping`. Der manuelle Test braucht es ebenfalls.
- n8n speichert die Ausführungen nicht (`EXECUTIONS_DATA_SAVE_ON_SUCCESS=none`).

## Lesedienst (fremde Dateien)

BWA-Tabellen, PDF, DOCX und eingehende Mails wertet der Dienst `lesedienst`
(Container `taxtronik-lesedienst`) aus, nicht die App oder der Worker. Er kommt aus dem
Worker-Image; `deploy`, `update` und `rollback` starten ihn mit. Einzurichten ist
nichts. Begründung und Grenzen: [ADR 0024](../adr/0024-lesedienst-fuer-fremde-dateien.md).
Der KI-Lesedienst von fibu, der Belege per Modell ausliest, ist ein anderer Dienst.

- **Abgrenzung:** zwei interne Netze, `taxtronik-lesedienst` für Kanzlei und Worker und
  `taxtronik-portal-lesedienst` für das Portal, damit das Portal die beiden dort nicht erreicht;
  keine Umgebungswerte aus `.env`, keine Volumes, kein Port auf dem Host,
  schreibgeschütztes Dateisystem. Je Datei läuft ein eigener Prozess mit Zeit- und
  Speichergrenze.
- **Bedarf:** höchstens 2,5 GB Arbeitsspeicher und drei Kerne, und das nur, während
  Dateien gelesen werden; im Leerlauf rund 30 MB. Er liest drei Dateien zugleich, höchstens zwei
  je Netz: Auch wenn das Portal seine Plätze füllt, bleibt der Kanzlei einer.
- **Ausfall:** Es liest niemand ersatzweise. BWA-Import, Textübernahme und
  zusammengeführte Belege enden mit „Der Lesedienst ist gestört oder nicht erreichbar.
  Die Datei wurde nicht gelesen.“ Der Postfachabruf hält an der Nachricht an und holt sie
  später nach. GwG-PDF werden gespeichert, ihre Seiten zählt der nächtliche Nachtrag.
  App und Worker laufen weiter.
- **Prüfen:** `./taxtronik ps lesedienst`, `./taxtronik logs lesedienst` und
  `./taxtronik doctor` (Zeilen `LESEDIENST`); in der App steht die Zeile „Lesedienst“
  unter Administration → Integrationen. Das Protokoll nennt je Datei Auftrag, Größe,
  Dauer und Ausgang, nie Namen oder Inhalte.
- **Rollback auf einen Stand ohne den Dienst:** Container und Netze bleiben stehen und
  stören nicht. Entfernen: `docker rm -f taxtronik-lesedienst`, danach
  `docker network rm taxtronik-lesedienst taxtronik-portal-lesedienst`.

## ELSTER (eric-bridge)

Seit dem Stand vom 16.12.2026 (`ELSTER-PRIVACY-NOTICE-001`) verlangt jede ELSTER-Funktion,
auch die Kontoabfrage, dass die handelnde Person vorher den Datenschutzhinweis
der Finanzverwaltung bestätigt hat. Den Wortlaut liefert die
ELSTER-Lizenzvereinbarung; er liegt nicht im Repository.

**Instanzen mit eric-bridge (`ELSTER_BRIDGE_URL` gesetzt) hinterlegen die
Hinweisdatei vor dem Update**, sonst ist die Kontoabfrage nach dem Update
gesperrt:

1. Wortlaut als UTF-8-Textdatei (höchstens 64 KiB) in
   `infra/compose/elster-notice/` ablegen oder `ELSTER_NOTICE_HOST_DIR` auf ein
   eigenes Host-Verzeichnis setzen.
2. In `.env` `ELSTER_PRIVACY_NOTICE_FILE=/etc/taxtronik/elster-notice/<datei>.txt`
   setzen (Containerpfad, der Mount ist read-only).
3. Update wie unter [Updates](#updates). Danach zeigt „Steuerkonto (ELSTER)“
   in der Mandantenakte jeder Person einmal den Hinweis; erst nach der
   Bestätigung erscheint das Abfrageformular.

Ohne Bridge ändert sich nichts. Eine neue Fassung des Hinweises ist eine neue
Datei oder ein geänderter Inhalt; jede Person bestätigt sie dann erneut. Die
Bestätigungen stehen in `elster_privacy_acknowledgement` und als
Audit-Ereignis `elster.privacy_notice.acknowledge`.

## Signal (Risk-Layer-API)

`SIGNAL_DEPLOYMENT` legt nicht nur die Topologie, sondern ausdrücklich die
Update-Verantwortung fest:

- `managed`: TaxTronik baut beim Deploy/Update entweder den konfigurierten
  Signal-Git-Stand lokal oder zieht ein versioniertes Signal-Image. Anschließend
  prüft es Graph, Katalog, Embedding-Runtime, die hash-gepinnte
  Quantenlos-Runtime und das lokale BGE-M3-Modell und startet den Stand im
  Compose-Profil.
- `external`: Signal läuft nativ, mit ROCm/CUDA oder in einem getrennt
  verwalteten Container. TaxTronik spricht ausschließlich die HTTP-API an und
  installiert, stoppt oder aktualisiert diese Instanz niemals.
- `disabled`: Signal ist vollständig deaktiviert.

Bei einer neuen interaktiven Installation fragt `./taxtronik deploy` den Modus
ab. Im empfohlenen `managed`-Modus werden URL sowie zwei getrennte Secrets
automatisch in `.env` provisioniert. Danach wird der Bezugsweg ausdrücklich
gewählt:

- `SIGNAL_DEPLOY_CHANNEL=source` aktualisiert `SIGNAL_GIT_DIR` aus
  `SIGNAL_GIT_URL` auf `SIGNAL_GIT_REF` und baut ein lokales CPU-Image. Der
  Build führt `scripts/build-managed-image.sh` aus dem Signal-Checkout auf dem
  Host aus. `SIGNAL_GIT_REF` hat deshalb keinen Standardwert mehr und muss
  ausdrücklich gesetzt werden: empfohlen ist ein vollständiger Commit-SHA
  (unveränderlich), alternativ ein serverseitig geschütztes
  `refs/tags/<Tag>`. Ein Branch wie das frühere `main` baut bei jedem Update
  den jeweils neuesten Stand; `./taxtronik doctor` meldet ihn als WARN, der
  Build nennt den tatsächlich gebauten Commit. Für einen Commit-SHA muss der
  Git-Server das Holen eines einzelnen Commits erlauben; sonst bricht der Fetch
  mit „Signal-Git-Ref konnte nicht bezogen werden“ ab. Der
  Commit steckt im Image-Tag. `./taxtronik update` baut deshalb nur bei einem
  neuen Commit oder fehlenden Image automatisch neu. Ist der Stand identisch,
  kann der Neuaufbau interaktiv bestaetigt werden; unbeaufsichtigt wird er
  uebersprungen. `SIGNAL_FORCE_REBUILD=1 ./taxtronik update` erzwingt ihn.
  Der Checkout ist damit von TaxTronik verwaltet; lokale Änderungen blockieren das
  Update und werden niemals überschrieben. Der Source-Build installiert
  Runtime einschließlich der Linux/Python-3.12-hashgepinnten Quantenlos-Extras,
  Graph und das manifestierte lokale Modell, berechnet aber bewusst **keinen
  Embedding-Index**. Dessen Aufbau bleibt hinter der Bestätigung in den
  Integrations-Einstellungen.
- `SIGNAL_DEPLOY_CHANNEL=image` verwendet `SIGNAL_IMAGE`. `auto` folgt dem von
  TaxTronik getesteten SemVer-Pin; `latest` ist unzulässig. Das Image muss
  tatsächlich veröffentlicht sein und eine private Registry zuvor per
  `docker login` freigeschaltet werden.

`RISK_LAYER_URL` ist ein explizites Operator-Backend-Ziel. Interne IPs,
Loopback und Docker-Service-DNS sind erlaubt, ohne `INTERNAL_FETCH_HOSTS` zu
erweitern.

Bei Docker gilt: `127.0.0.1`/`localhost` zeigt aus Sicht von `taxtronik-app`
auf den App-Container selbst. Für das verwaltete Compose-Signal daher
`http://risk-layer:8000` verwenden; bei separat laufender Engine eine aus dem
App-Container erreichbare interne Host-IP oder DNS-Adresse setzen.

Pflichtpaar:

- `RISK_LAYER_URL`
- `RISK_LAYER_TOKEN`

Für die Embedding-Betriebsfunktionen unter Administration → Einstellungen →
Integrationen kommt ein getrenntes Secret hinzu:

- `RISK_LAYER_OPERATOR_TOKEN` (mindestens 32 zufällige Zeichen, nicht mit dem
  Bearer-Token identisch)

Ohne Operator-Token bleiben Engine-Status und Analysen lesbar; manueller
Neuaufbau und Planänderungen sind absichtlich gesperrt. Mit dem Compose-Profil
persistiert Signal Generationen, Jobstatus und den globalen Prüfplan im Volume
`risk_layer_embedding_state`. **Installation, Deploy und Update starten keinen
Embedding-Neuaufbau und aktivieren keinen Zeitplan.** Der Plan steht auf `Aus`,
bis ein Administrator ihn in den Integrations-Einstellungen ausdrücklich auf
`Wöchentlich` setzt. Dann prüft Signal alle sieben Tage und baut nur bei
abweichendem Graph-, Katalog- oder Modellstand neu.

Der manuelle Button erzwingt einen vollständigen Neuaufbau und zeigt deshalb
vorher eine deutliche CPU-/RAM-Warnung mit Bestätigungsdialog. Ein aktiver Job
kann dort über `Aktualisierung stoppen` kooperativ abgebrochen werden. Signal
beendet dabei den aktuellen Modell-Batch am nächsten sicheren Abbruchpunkt und
veröffentlicht keine unvollständige Generation; der bisherige Index bleibt
aktiv. Deshalb kann die Last nach dem Klick noch kurz sichtbar sein.

Der Signal-Index und sein Plan gelten für das gesamte Deployment. Die
Bedienung durch einen Kanzlei-Admin ist deshalb nur im verbindlichen
TaxTronik-Betriebsmodell „eine On-Prem-Installation pro Kanzlei“ freigegeben.
Ein abweichendes Mehrmandanten-Hosting muss eine eigene deploymentweite
Operatorrolle und ein zentrales Audit vor diese Aktionen setzen.

Das verwaltete OCI-Release enthält Embedding-Runtime,
`catalog/begriffe.yaml`, `corpus/graph.sqlite` und das manifestierte lokale
`models/bge-m3/` gemeinsam und read-only unter `/release`. Nur Operatorstatus,
erzeugte Indexgenerationen, Definitionen und Cache liegen in persistenten
Volumes. Alle Offline-Schalter sind fest verdrahtet; ein `.env`-Wert kann keinen
Netz-Fallback aktivieren. Der verwaltete Pfad ist bewusst portabel und nutzt
`RISK_LAYER_EMB_DEVICE=cpu`.

Zur garantierten Managed-/1-Klick-Basis gehört zusätzlich die generative
Vertiefung (Schicht 2). `./taxtronik deploy` provisioniert dafür das
revisions-/SHA-256-gepinnte Granite-4.1-8B-GGUF und die gepinnte CPU-Engine unter
`SIGNAL_LLM_DIR` (Default `.taxtronik/signal-llm`) und bindet den Pfad read-only
ein. Das große Modell liegt bewusst nicht in jedem OCI-Layer: Ein unveränderter
Stand wird beim Update vollständig verifiziert, aber weder erneut geladen noch
mit jedem Image dupliziert. Diese Prüfung geschieht vor dem Containerwechsel.

Für Updates hält der Installer zwei feste Verzeichnisse innerhalb von
`SIGNAL_LLM_DIR`. Er prüft die Modellbytes und alle Engine-Dateien gegen die
im Release hinterlegten Hashes und startet die Engine mit `--version`, bevor
er den vollständigen Stand mit Linux `renameat2(RENAME_EXCHANGE)` umschaltet.
Das lokale Dateisystem muss diesen Austausch und Hardlinks unterstützen.
Compose bindet denselben vorbereiteten Hostpfad wie bei der Erstinstallation
ein. Die bisherigen Dateinamen funktionieren auch bei einem direkten
`docker compose up` und während einer unterbrochenen Migration weiter.

Bei einem reinen Enginewechsel teilen die beiden Stände dieselben Modellbytes
per Hardlink. Bei einem Modellwechsel benötigen altes und neues GGUF zusammen
rund 12,5 GB, zuzüglich Engine, Entpackplatz und 2 GiB freier Reserve.
Abgebrochene Downloads werden im Kandidaten fortgesetzt. Nach einem Fehler
beim Download oder Engine-Selbsttest bleibt der vorige Stand aktiv und der
normale Deploy kann wiederholt werden. Scheitert der anschließende Compose-Healthcheck,
prüft der Deploy den gesicherten Stand gegen das vor der Aktivierung erfasste
Manifest, schaltet die Artefakte zurück und startet das zuvor eingesetzte
Containerimage erneut, sofern es verfügbar ist.
Der Docker-Healthcheck bildet nur die API-Liveness ab; der getrennte Embedding-
und LLM-Status macht degradierte Zusatzfähigkeiten sichtbar, ohne eine
erreichbare deterministische Engine oder deren Rollback abzuschießen.

Keine GPU ist erforderlich. Der CPU-Pfad ist jedoch der klare
**Performance-Bottleneck**: Modell-Warmlauf und Analyse können mehrere Minuten
dauern; `RISK_LAYER_LLM_TIMEOUT` steht im verwalteten Betrieb deshalb auf 900
Sekunden. Weniger als 16 GiB RAM oder vier logische CPUs erzeugen beim Deploy
eine deutliche Warnung. Dieser Hinweis beschreibt Geschwindigkeit, nicht eine
fehlende oder eingeschränkte Installation.

GPU- oder ROCm-Betrieb bleibt Aufgabe einer nativen/externen Signal-Installation
mit `SIGNAL_DEPLOYMENT=external`. Dort werden Runtime, Festwissen, Modell,
Service-Manager und Updates nach dem Signal-Runbook betrieben; TaxTronik
übernimmt lediglich URL, Bearer-Token und – falls gewünscht – den koordinierten
Operator-Token.

Bei Fehlern:

1. `./taxtronik doctor` prüfen.
2. Erreichbarkeit vom App-Container aus prüfen.
3. Tokenlänge und Bearer-Konfiguration prüfen.
4. Signal-Logs getrennt vom TaxTronik-Stack auswerten, wenn es extern/nativ
   betrieben wird.

## Tax-CMS (TCMS)

`TCMS_DEPLOYMENT` legt wie bei Signal Topologie und Update-Verantwortung fest
(`managed`, `external`, `disabled`). Routine:

```bash
./taxtronik tcms status   # Modus, Container, Netze, kids, Code-Schlüssel, laufende Rotation
./taxtronik doctor        # TCMS-Zeilen: Formate, Paarprüfung, Netze, Health
```

- `doctor` meldet `FEHLT`, wenn app, portal oder worker im Netz
  `taxtronik-tcms-backend` hängen, ein Netz nicht `internal` ist,
  `tcms-migrate` nicht mit Exit 0 endete oder Token/Schlüssel von app/portal/worker
  nicht in den Listen des Dienstes stehen.
- `WARN` bei Listen mit mehr als dem aktuellen Eintrag ohne laufende Rotation
  und bei einer unterbrochenen Rotation (`./taxtronik tcms rotate-…` erneut).
- Code-Schlüssel (`TCMS_CODE_SCHLUESSEL`): `FEHLT`, wenn er fehlt oder
  ungültig ist; `WARN`, sobald der Abschluss einer Rotation fällig ist
  (`./taxtronik tcms rotate-code-key --finish`, frühestens 7 Tage nach dem
  Start). Den Termin beim Start als Erinnerung eintragen.
- Logs ohne Werte: `./taxtronik compose --profile tcms logs tcms-api` bzw.
  `tcms-migrate`.
- Sicherung: `./taxtronik backup` enthält die TCMS-Datenbank. Die tägliche
  Sicherung plant die CLI selbst als Host-Cron (`./taxtronik tcms backup
--zeitplan`, 01:30 Host-Zeit; eingetragen von `tcms setup managed`, deploy
  und update, Status mit `./taxtronik tcms backup-schedule status`), weil der
  Worker die TCMS-Datenbank wegen der Netztrennung nicht erreicht. Lokal
  bleiben die neuesten `TCMS_BACKUP_KEEP` (14) Läufe, im Bucket 90 Tage;
  `doctor` warnt, wenn die letzte TCMS-Sicherung älter als 26 Stunden ist oder
  Dumps nur lokal liegen (`TCMS_BACKUP_UPLOAD`)
  ([Tax-CMS-Betrieb, Abschnitt 7](tcms-betrieb.md#7-backup-und-restore)).
- `FEHLT TCMS_DATENBANK` oder `FEHLT TCMS_RESTORE`: Es gibt keinen gültigen
  Stand; `deploy`, `update` und die TCMS-Sicherung verweigern, bis
  `./taxtronik tcms restore` gelingt
  ([Wiederherstellung](tcms-betrieb.md#wiederherstellung)).

Einrichtung, Netze, Images, Rotation und Fehlerbilder:
[Tax-CMS-Betrieb](tcms-betrieb.md).

## Incident-Kurzpfad

| Signal                   | Sofortmaßnahme                          | Danach                                                 |
| ------------------------ | --------------------------------------- | ------------------------------------------------------ |
| Audit-Chain-Bruch        | Schreibzugriffe stoppen, Backup sichern | `verify:chain` Report sichern, Ursache isolieren       |
| Restore fehlgeschlagen   | Keine weiteren Migrationen              | letztes intaktes Backup suchen, `disaster-recovery.md` |
| SMTP down                | Betreiber informieren, Relay prüfen     | Test-Mail, Worker-Logs                                 |
| n8n HMAC invalid         | Webhooks pausieren                      | Secret-/Volume-Abgleich                                |
| Speicher fast voll       | Builds stoppen, `docker system df`      | Build-Cache prune, Log-Rotation prüfen                 |
| Verdacht auf Secret-Leak | Sessions invalidieren                   | [`secret-rotation.md`](secret-rotation.md)             |

## Nachweise ablegen

Für prüfungsnahe Betreiber sollten diese Artefakte revisionssicher abgelegt
werden:

- CI-Testberichte (`testbericht-unit`, `testbericht-ops`, `testbericht-db`,
  `testbericht-restore`, Playwright-Reports)
- Security-Workflow-Artefakte
- Restore-Drill-Protokolle
- Release-Tag, Commit-SHA, Image-Digests
- Changelog-Abschnitt des ausgelieferten Tags

## Externe Überwachung & Auto-Restart (Pflicht)

Der interne `health-alert`-Job (Worker, alle 5 min) mailt bei Ausfall von
Postgres/Redis/Object-Store/ClamAV/Lesedienst/Backup/Kanzlei/Portal/n8n sowie bei einem
fehlgeschlagenen [automatischen n8n-Verbindungstest](#automatischer-n8n-verbindungstest)
an `OPS_ALERT_EMAIL`; an
dieselbe Adresse geht der tägliche Alarm zum
[Wartungsrückstand](#wartungsrückstand-audit-rotate-storage-orphan-cleanup). Er hat
aber zwei Systemgrenzen, die extern abgedeckt werden MÜSSEN:

1. **Plain-Docker restartet `unhealthy` Container nicht.** Die Restart-Policy
   `unless-stopped` greift nur bei Prozess-EXIT — ein Container, der läuft aber
   dessen HEALTHCHECK failt (Deadlock, Hänger), bleibt unbegrenzt stehen.
2. **Fällt der Worker selbst aus, kann er sich nicht alarmieren.**

Deshalb zusätzlich einrichten:

- **Auto-Restart bei `unhealthy`** — entweder ein autoheal-Sidecar
  (digest-gepinnt) mit `autoheal=true`-Label an app/portal/worker/n8n, oder ein
  Host-systemd-Timer:

  ```bash
  # /usr/local/bin/taxtronik-autoheal.sh (systemd-Timer, z. B. alle 2 min)
  for c in $(docker ps --filter health=unhealthy --format '{{.Names}}'); do
    logger "autoheal: restarting $c"; docker restart "$c"
  done
  ```

- **Externer Uptime-Check** auf einer ZWEITEN Maschine / einem externen Dienst
  (Uptime-Kuma o. ä.) gegen `/api/health` unter beiden Adressen, Kanzlei und
  Mandantenportal — erkennt einen
  Komplettausfall (auch wenn Worker + Mailversand tot sind).

Ohne diese beiden Bausteine kann ein Ausfall unbemerkt bleiben.
