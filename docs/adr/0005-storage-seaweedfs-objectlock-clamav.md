# ADR 0005 — Object-Storage: SeaweedFS + Object-Lock COMPLIANCE + ClamAV

**Status**: Akzeptiert; Betriebsdetails zuletzt aktualisiert 2026-12-22
**Datum**: 2026-05-10 (ursprünglich) · 2026-05-12 (SeaweedFS-Wechsel) · 2026-08-23 · 2026-12-22
**Kontext**: GoBD-pflichtige Dokumente (Rechnungen, Verträge, Steuer-Belege)
müssen je Dokumentart 6, 8 oder 10 Jahre unveränderbar gespeichert werden;
Rechnungen regelmäßig acht Jahre. Ein-Datei-Pro-Storage
würde GwG/DSGVO-Anforderungen unterlaufen (z. B. selektive Löschung
auskunftspflichtiger Datensätze).

## Entscheidung

**SeaweedFS** als S3-API-kompatibler On-Premise-Object-Store mit Object-Lock
COMPLIANCE-Mode. Single-Node-Setup (Master + Volume + Filer + S3 in einem
Container) für die Kanzlei-Größenordnung (10–500 Mitarbeiter); Multi-Node
ist später ohne API-Bruch möglich.

- Image: `chrislusf/seaweedfs` mit festem Versions-Tag und OCI-Digest
  (`infra/compose/docker-compose.yml`), Apache-2.0
- Im Container-Netz erreichbar: 8333 (S3-API, Anmeldung über S3-Schlüssel) und
  18333 (gRPC der S3-API, weist unangemeldete Aufrufe ab). Master, Volume-Server
  und Filer hören nur auf dem Loopback des Containers (Addendum 2026-12-22)
- S3-Credentials ausschließlich aus der Compose-Umgebung. Der Entrypoint
  rendert aus einer platzhalterhaltigen, nicht geheimen Vorlage eine Datei mit
  Modus `0400` im flüchtigen tmpfs `/run/seaweedfs`; es gibt keine
  Klartext-Credential-Datei im Repository oder persistenten Bind-Mount.

Fünf Buckets — angelegt vom `seaweedfs-init`-Container über die AWS-CLI
(Stand der ursprünglichen Entscheidung; aktueller Stand siehe Addenda):

- `gobd` mit Object-Lock-Mode `COMPLIANCE` und Default-Retention 10 Jahre
- `general` (transiente Anhänge, KB-Bilder)
- `staff-private` (Mitarbeiter-Ablage, mit Versionierung)
- `quarantine` (Upload-Stage, 30-Tage-Lifecycle)
- `backups` (Postgres-Dumps + Audit-Archive, 90-Tage-Lifecycle)

**Upload-Flow** (Defense-in-Depth, unverändert zum SeaweedFS-Setup):

1. Browser holt Presigned-PUT-URL für `quarantine`
2. Browser PUTet die Datei direkt zum Object-Store
3. App-Endpoint `commit`:
   a. Lädt Datei aus Quarantine
   b. Sendet sie an ClamAV via TCP-INSTREAM
   c. Bei `INFECTED`: Datei löschen, 422 zurück
   d. SHA-256 berechnen
   e. Upload nach Ziel-Bucket (mit `ObjectLockMode: COMPLIANCE` für GoBD)
   f. Original aus Quarantine löschen
   g. `document_version`-Insert mit `immutable: true` (Trigger blockt Updates)
   h. Audit-Log-Eintrag (hash-gechained)

## Warum nicht mehr MinIO

- **License-Drift**: MinIO ist mit Version 2025-Q4 von Apache-2.0 in Teilen
  auf AGPL-3.0 gewechselt; Bucket-Replikation, Site-Replication und Lifecycle-
  Management sind in der Community-Version 2025 schrittweise entfernt /
  hinter „Enterprise" gestellt worden.
- **EOL-Risiko**: Die freie Variante wird perspektivisch nicht mehr aktiv
  weiterentwickelt, Sicherheitsupdates sind unsicher.
- **On-Prem-Kanzleien** brauchen einen Object-Store, den sie ohne kommerzielle
  Lizenzverhandlung dauerhaft betreiben können — SeaweedFS erfüllt das mit
  stabiler Apache-2.0-Lizenz und seit 2024 produktivem Object-Lock-Support.

## Konsequenzen

**Vorteile**

- Lizenzklar (Apache-2.0), kein Vendor-Lock-in
- Single-Binary-Architektur — eine Container-Instanz statt MinIO + mc + Konsole
- Object-Lock-COMPLIANCE: Über die S3-API kann niemand eine gesperrte Version
  vor Fristablauf löschen, auch nicht mit den Zugangsdaten der App. Die Sperre
  gilt nur dort. Wer den Filer oder das Volume `seaweed_data` erreicht, also mit
  Docker- oder Root-Zugriff auf den Host, kann Dateien an ihr vorbei löschen
- Zwei-Phasen-Upload (Quarantine → Target) verhindert „infizierter Upload
  überschreibt sauberes Dokument"
- Presigned-URL = App müsste keine großen Streams puffern
- Identische S3-API zur AWS — der Code in `packages/storage` ist
  Anbieter-agnostisch (AWS SDK + `forcePathStyle: true`)

**Nachteile**

- Keine Web-Konsole wie MinIO Console — Verwaltung über die AWS CLI oder mit
  `docker exec -it taxtronik-seaweedfs weed shell`. Für unsere
  Buckets-as-Code-Logik ist das ok.
- SeaweedFS-Object-Lock seit 3.59 (12/2023) stabil, aber jünger als MinIO —
  Edge-Cases bei concurrent retention-changes weniger gut dokumentiert
- Setup-Init verwendet `amazon/aws-cli` mit festem OCI-Digest (statt `mc`)

## Alternativen verworfen

- **RustFS** (Apache-2.0, Rust): sehr neu (v1.0 Ende 2024), Object-Lock noch
  in Beta-Phase — höheres Risiko für GoBD-Compliance-Pfad
- **Garage** (AGPL): Object-Lock auf Roadmap, noch nicht stabil; AGPL macht
  Lizenz-Sorgen für Kanzleien
- **AWS S3** (verboten: GoBD verlangt Verfügungsgewalt im Inland; zudem ist
  on-premise eine User-Vorgabe)
- **Direktes Filesystem** (kein Object-Lock möglich, keine Lifecycle-Policies)
- **VirusTotal API** (kein PII-Upload zu Externen erlaubt)

## Migration aus bestehendem MinIO

Für Kanzleien, die schon Daten in MinIO haben:

```bash
# 1. Beide Stacks parallel hochfahren
docker compose up -d minio seaweedfs

# 2. Sync via rclone (Object-Lock auf SeaweedFS muss vorher aktiv sein)
rclone copy minio-source: seaweed-dest: --progress

# 3. App-ENV S3_ENDPOINT umschalten, App neustarten
# 4. MinIO-Container abschalten und Volume archivieren (90 Tage Aufbewahrung)
```

Im Dev reicht `docker compose down -v && ./scripts/setup.ps1` (zerstört alle
Daten — nur in Test-Umgebungen).

## Addendum (2026-06-10, konsolidiert 2026-08-23)

Zwei Punkte der ursprünglichen Entscheidung sind inzwischen überholt:

1. **Sechster Bucket `gwg`** (B-1): `GWG_EVIDENCE` liegt nicht mehr im
   `gobd`-Bucket, sondern in einem eigenen Bucket `gwg` mit Object-Lock-Mode
   **GOVERNANCE** und technischer 5-Jahres-Barriere. Grund: Der tatsächliche
   Fristbeginn nach § 8 Abs. 4 GwG ist ereignisabhängig; GOVERNANCE erlaubt die
   kontrollierte Löschung am von der fachlichen Queue ermittelten Fristende
   (`s3:BypassGovernanceRetention`). Siehe `lockModeForTier()` in
   `packages/storage/src/client.ts`/`service.ts` und
   [docs/compliance/gwg.md](../compliance/gwg.md).
2. **Kein Browser-Presigned-PUT mehr**: Uploads und Downloads laufen
   vollständig **app-proxied** — der Object-Store hängt nur am internen
   Docker-Netz und ist nie öffentlich erreichbar (§ 203 StGB, minimale
   Angriffsfläche on-prem). Der im Upload-Flow oben beschriebene Schritt
   „Browser PUTet direkt zum Object-Store" und der Vorteil „Presigned-URL =
   App muss nicht puffern" gelten nicht mehr; die App nimmt die Bytes selbst
   entgegen, scannt synchron mit ClamAV VOR dem DB-Insert und schreibt direkt
   in den Ziel-Bucket (`prepareBytesCommitWithTier`/`commitPreparedBytes` in
   `packages/storage/src/service.ts`).
3. **Quarantine-Bucket entfernt** (Security-Audit 2026-06, Befund 1): Mit dem
   synchronen Scan-Pfad gibt es keinen Zwei-Phasen-Upload mehr — der
   `quarantine`-Bucket, seine 30-Tage-Lifecycle-Rule und die CORS-Freigabe
   (PUT/GET/HEAD für die Browser-Origin) waren Relikte der Presigned-
   Architektur und wurden aus `infra/scripts/init-storage.sh`, dem
   Env-Schema (`S3_BUCKET_QUARANTINE`) und dem Code entfernt, damit der
   unscannbare, browser-beschreibbare Pfad nicht versehentlich reaktiviert
   werden kann.
4. **Dokumenttypabhängige GoBD-Frist**: Der zehnjährige Bucket-Default bleibt
   als konservativer Fallback bestehen; jeder reguläre Upload setzt jedoch
   explizit die Frist seines Datei-Typs (6/8/10 Jahre, Rechnung 8 Jahre).
5. **Reproduzierbarer Betrieb:** SeaweedFS und AWS-CLI-Init sind digest-gepinnt.
   Die S3-Konfiguration entsteht erst beim Containerstart aus ENV-Secrets im
   tmpfs `/run/seaweedfs` und wird nicht auf dem Host persistiert.

## Addendum (2026-12-22): Object-Lock gilt nur für die S3-API

**Befund.** Die ursprüngliche Zusage „nicht einmal der Storage-Admin kann
GoBD-Dateien löschen“ traf nicht zu. SeaweedFS setzt die Sperre im S3-Gateway
durch; Master (9333) und Filer (8888) kennen keine Anmeldung und keine Sperre.
Beide Ports waren im gemeinsamen Compose-Netz und auf dem Loopback des Hosts
erreichbar. Ein `DELETE` am Filer entfernte eine unter COMPLIANCE gesperrte
Version, ohne Zugangsdaten und aus jedem Container des Netzes, auch aus einem
n8n-Workflow.

**Entscheidung.**

1. Master, Volume-Server und Filer binden im Container an `127.0.0.1`. Nur die
   S3-API ist im Netz erreichbar. Die Compose-Datei veröffentlicht keine Ports
   von Master und Filer mehr.
2. Zusätzlich verlangen Filer und Volume-Server signierte Aufrufe. Der
   Entrypoint erzeugt die Schlüssel bei jedem Start neu und hält sie nur im
   Speicher. Der Master kennt keine solche Prüfung; für ihn ist die Bindung an
   den Loopback die eigentliche Sperre.
3. Dienste mit fremder Software teilen das Netz des Object-Stores nicht mehr:
   n8n, ClamAV, Risk-Layer, eric-bridge und der Reverse-Proxy stehen in eigenen
   Netzen ([Architektur](../architecture.md#container-netze)). HTTP- und
   Mail-Knoten in n8n erreichen außerdem keine privaten Adressen
   (`N8N_SSRF_PROTECTION_ENABLED`).

**Was bleibt.** Gegen Administrierende des Hosts schützt Object-Lock nicht.
Nachweisen lässt sich ein solcher Eingriff über die SHA-256-Werte der
Dokumentversionen, die Audit-Kette mit externen Zeitankern
([ADR 0004](0004-evidence-chain-mit-rfc3161.md)) und den Vergleich mit den
Offsite-Kopien des Backups.

## Addendum (2026-12-28): Vier Zugänge mit eigenen Rechten

**Befund.** Webdienst, Worker, Bucket-Einrichtung und Betrieb teilten sich einen
S3-Zugang mit Admin-Recht (SP-06). Wer den Webprozess übernahm, konnte die
Sicherungen der Datenbank lesen und löschen und die Sperrvorgabe der Buckets
ändern.

**Entscheidung.** `infra/scripts/seaweedfs-s3.template.json` legt vier Zugänge
an. Jeder hat einen eigenen Schlüssel; der Name des Zugangs ist `S3_ACCESS_KEY`
mit Zusatz.

| Zugang                 | Verwendet von                           | Rechte                                                                              |
| ---------------------- | --------------------------------------- | ----------------------------------------------------------------------------------- |
| `S3_ACCESS_KEY-web`    | Webdienst                               | Dokument-Buckets lesen und schreiben, Fristen setzen, GwG-Sperre aufheben           |
| `S3_ACCESS_KEY-worker` | Worker                                  | Dokument-Buckets und `backups` lesen und schreiben, Fristen setzen                  |
| `S3_ACCESS_KEY-init`   | `seaweedfs-init`, einmal je Deploy      | Admin: Buckets, Versionierung, Sperrvorgaben                                        |
| `S3_ACCESS_KEY`        | Betriebswerkzeuge auf dem Host, Restore | alle Buckets lesen und schreiben, Fristen, GwG-Sperre aufheben, Sperrvorgaben lesen |

Rechte von Portal, Webdienst und Worker seit 2026-12-30: siehe Addendum unten.

Kein Zugang eines dauerhaft laufenden Dienstes hat Admin-Recht. Der Webdienst hat
kein Recht am Bucket `backups`.

**Geprüft.** `packages/storage/scripts/s3-zugaenge.ts` versucht am laufenden
SeaweedFS die dort aufgeführten Vorgänge mit jedem Zugang (CI-Job `deploy-readiness`);
`scripts/tests/s3-zugaenge-compose.test.mjs` prüft Vorlage und Compose-Dateien.

**Was bleibt.**

- Der Webdienst darf die GwG-Sperre aufheben, weil die Vernichtung nach
  Fristablauf in seinem Prozess läuft.
- Der Worker darf Sicherungen löschen, weil er alte entfernt. Dagegen schützt nur
  eine Kopie außerhalb des Hosts mit Object-Lock (`BACKUP_OFFSITE_*`,
  [Disaster Recovery](../operations/disaster-recovery.md)).
- Rechte gelten je Bucket, nicht je Kanzlei. Kanzleien trennt weiter die
  Anwendung über das Präfix des Schlüssels.

## Addendum (2026-12-30): Das Portal liest und legt im Eingang ab

**Status**: Vorschlag, von der Produktverantwortung noch zu bestätigen

**Befund.** Das Portal hatte einen fünften Zugang mit Rechten je Bucket. Gemessen an SeaweedFS
4.54 schließt `Write` das Löschen ein. Ein übernommener Portalprozess konnte `gobd`, `gwg` und
`general` auflisten, in `general` überschreiben und löschen, darunter interne Dokumente
(`STAFF_PRIVATE`, `PERSONNEL`), und fremde Objekte unter COMPLIANCE auf Jahrzehnte sperren. Das
Ergebnis der Virenprüfung trug er selbst ein.

**Entscheidung.**

1. **Rechte nach Aktion und Schlüsselbereich.** Web und Portal bekommen Regeln (Policies) statt
   der groben Rechte je Bucket.

   | Zugang                 | Rechte                                                                                                                                                 |
   | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `S3_ACCESS_KEY-portal` | einzelne Objekte unter `tenants/` in `gobd`, `gwg` und `general` lesen, im Bucket `eingang` schreiben; kein Auflisten, Löschen oder Setzen von Fristen |
   | `S3_ACCESS_KEY-web`    | wie bisher, aber kein Löschen in `gobd` und keine Rechte an `eingang` und `backups`                                                                    |
   | `S3_ACCESS_KEY-worker` | wie bisher, dazu `eingang` und das Aufheben der GwG-Sperre für verworfene Dateien der Selbstauskunft                                                   |

2. **Bucket `eingang`.** Das Portal prüft Größe und Dateityp, legt die Datei im Eingang ab und
   trägt eine Fassung mit `PENDING` ein;
   ein anderes Ergebnis nimmt die Datenbank von ihm nicht an. Der Worker (`upload-abschluss`)
   prüft Prüfsumme und Viren, legt die Datei mit ihrer Aufbewahrungsfrist an den Zielort
   und trägt Ergebnis und Fassung ein. Bis dahin gilt sie überall als ungeprüft. Die Zeile
   selbst ist der Auftrag: Ein verlorener Anstoß wird nach Zeitplan nachgeholt. Dateien ohne
   Zeile entfernt er nach einer Stunde. Was SeaweedFS in keiner Liste nennt (Ordner `.uploads`
   und `*.versions`, unvollendete mehrteilige Uploads), nimmt der Eingang vom Portal nicht an.
3. **Interne Dateien getrennt.** `STAFF_PRIVATE`, `PERSONNEL` und DSGVO-Pakete liegen in
   `staff-private`, das der Zugang des Portals nicht erreicht. Vorhandene Dateien zieht der
   Worker-Job `interne-ablage-umzug` nach dem Update um; er ist wiederholbar. Der Weg zurück auf
   eine Version ohne `staff-private` legt sie wieder nach `general`
   (`interne-ablage-zurueck`, ruft `./taxtronik rollback` auf), merkt die Kopien zum Löschen vor
   und setzt die Versionierung von `general` aus, weil ältere Stände ohne Angabe der Fassung
   löschen. Prüfarchive bleiben
   gesperrt in `gobd` unter `audit-archive/`; die Regel des Portals schließt diesen Bereich aus.
4. **Überschreiben zerstört nichts.** `general` ist versioniert. Gelesen wird mit
   Versionskennung und Vergleich der Prüfsumme.
5. **Speicherorte in der Datenbank.** Jede Tabelle mit Speicherort nimmt nur die vier
   Dokument-Buckets und Schlüssel der eigenen Kanzlei ohne `..` und doppelte Schrägstriche an.
   Die Namen der Buckets sind fest (`S3_BUCKET_*` lässt nur sie zu).

**Geprüft.** `s3-zugaenge.ts` versucht mit allen fünf Zugängen auch Überschreiben, `DeleteObject`,
`DeleteObjectVersion`, `DeleteObjects`, Multipart und das Setzen von Sperren.

**Verworfen.**

- _Zusätzlicher Virenscan im Portal, damit ein Mandant den Befund sofort sieht:_ Dafür müsste es
  ClamAV erreichen und könnte damit Uploads der Kanzlei verhindern
  ([ADR 0019](0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md#nachtrag-2026-12-30-eigenes-redis-für-das-portal)).
  Das Ergebnis steht nach wenigen Sekunden an der Datei.
- _Alte Kopien in `general` länger aufheben, damit der Weg zurück ohne Zutun gelingt:_ So lange
  könnte ein übernommenes Portal die internen Dateien lesen.
- _Portal schreibt weiter direkt an den Zielort, nur ohne Löschrecht:_ In versionierten Buckets
  legte es neue Fassungen fremder Dokumente an und setzte beim Schreiben eigene Sperren.
- _Signierte Einmal-Adressen für Uploads:_ Die Kanzlei müsste sie ausstellen und wäre dafür vom
  Portal aus erreichbar.
