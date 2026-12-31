# Architektur

Dieses Dokument fasst die Architektur von taxtronik zusammen. Operative Details,
Feature-Stand und Release-Prozess stehen in `README.md`, `FEATURES.md` und
`docs/operations/`.

## Stack im Überblick

```
        ┌────────────────────────────────────────────────┐
        │  Browser (Mitarbeiter / Mandant)               │
        └───────────────┬────────────────────────────────┘
                        │ HTTPS
        ┌───────────────▼────────────────────────────────┐
        │  app     Kanzlei          (Next.js 16)         │
        │  portal  Mandantenportal  (dasselbe Image)     │
        └─┬──────┬──────┬──────────┬─────────┬───────────┘
          │      │      │          │         │
       Postgres  Redis  SeaweedFS ClamAV    n8n          Risk-Layer
       (RLS)    (BullMQ) (Object  (Virus-   (Workflows)  (TCMS / /v1)
                          Lock)   Scan)
                ▲                            │            ▲
                │                            │ HMAC       │ Bearer
                │                            ▼            │
        ┌───────┴────────────────────────────────────────┐
        │  worker (Node + BullMQ)                        │
        │  - rollende Audit-Anker (2 s, RFC-3161)        │
        │  - zusätzliche Tagesversiegelung + Verify     │
        │  - Chain-Verify + Audit-Archiv-Rotation        │
        │  - Fristen-/Ablauf-Checks (GwG, PoA, Termine)  │
        │  - Reminder, RSS, DSGVO-Retention, n8n-Outbox  │
        │  - tägliche S3-DB-Backups + Restore-Drill      │
        │  - Infrastruktur-Health und Ops-Alarme         │
        └────────────────────────────────────────────────┘

        (Virus-Scan läuft SYNCHRON beim Upload-Commit in Kanzlei und Portal —
        packages/storage — nicht als Worker-Job.)
```

### Kanzlei und Portal

Kanzlei (`app`) und Mandantenportal (`portal`) sind zwei Prozesse aus einem Image, je
unter eigener Domain. `TAXTRONIK_PROZESS` wählt die Rolle; Seiten, Routen und
Server-Actions des anderen Prozesses gibt es nicht. Das Portal hat eine eigene
Datenbankrolle und eigene Zugänge zu Redis, S3, fibu und Tax-CMS. n8n erreicht es nicht;
Mail, Zeitstempel und Webhooks erledigt der Worker. Begründung und Grenzen:
[ADR 0027](adr/0027-portal-eigener-prozess.md); Einrichtung:
[Kanzlei- und Portaladresse trennen](operations/subdomain-trennung.md).

### Container-Netze

Der Compose-Stack trennt die Dienste nach dem, was sie erreichen müssen:

| Netz (Docker-Name)                                                         | Mitglieder                                                                            | Zweck                                                                                                    | Internet |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------- |
| `daten` (`taxtronik-daten`)                                                | `postgres`, `redis`, `seaweedfs`, `app`, `worker`, `migrate`, Werkzeug-Container      | Daten der Konsole; Redis und S3-API mit je einem Zugang für Kanzlei, Worker und Betrieb                  | nein     |
| `intern-n8n` (`taxtronik-intern-n8n`)                                      | `n8n`, `postgres`, `app`, `worker`                                                    | n8n mit seiner Datenbank, Events und Callbacks                                                           | nein     |
| `intern-dienste` (`taxtronik-intern-dienste`)                              | `clamav`, `risk-layer`, `eric-bridge`, `app`, `worker`, Werkzeug-Container            | Virenscan, Signal und ELSTER                                                                             | nein     |
| `n8n-runner` (`taxtronik-n8n-runner`)                                      | `n8n`, `n8n-runner`                                                                   | Code-Nodes                                                                                               | nein     |
| `lesedienst` (`taxtronik-lesedienst`)                                      | `lesedienst`, `app`, `worker`                                                         | fremde Dateien auswerten, ohne Zugangsdaten                                                              | nein     |
| `portal-daten`, `portal-redis`, `portal-lesedienst` (`taxtronik-portal-…`) | `portal` und je `postgres` mit `seaweedfs`, `redis-portal` mit `worker`, `lesedienst` | was das Mandantenportal braucht; Kanzlei, Redis der Kanzlei, ClamAV, Signal und ELSTER erreicht es nicht | nein     |
| `proxy` (`taxtronik-proxy`)                                                | `traefik` bzw. eigener Proxy im Container, `app`, `n8n`                               | öffentlicher Eingang; Weg nach außen für `app` und `n8n`                                                 | ja       |
| `portal-proxy` (`taxtronik-portal-proxy`)                                  | `traefik` bzw. eigener Proxy im Container, `portal`                                   | öffentlicher Eingang des Mandantenportals                                                                | ja       |
| `worker-ausgang`, `clamav-ausgang`, `eric-ausgang` (`taxtronik-…`)         | je ein Dienst                                                                         | Mail, Zeitstempel und Listen; Virensignaturen; ELSTER                                                    | ja       |

Fremde Dateien wertet nur der `lesedienst` aus, ein eigener Dienst aus dem Worker-Image
mit einem Prozess je Datei; Kanzlei, Portal und Worker enthalten diese Parser nicht. Begründung und
Grenzen: [ADR 0024](adr/0024-lesedienst-fuer-fremde-dateien.md).

Tax-CMS und fibu bringen eigene Netze mit. Jeder Dienst nennt seine Netze
ausdrücklich; Fremdsoftware gehört nicht in `daten`. Die Zuordnung prüft
`scripts/tests/netztrennung-compose.test.mjs`. `./taxtronik doctor` meldet
fremde Container im Netz `taxtronik-daten` (`DATENNETZ`) und ein geöffnetes
internes Netz (`NETZ_INTERN`). Begründung:
[ADR 0005, Addendum 2026-12-22](adr/0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-22-object-lock-gilt-nur-für-die-s3-api)
und [ADR 0019](adr/0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md); wer welche
Ziele braucht, steht in
[Ausgehender Verkehr](operations/day-2-operations.md#ausgehender-verkehr).

Sicherung, Restore, Erstanlage und Prüfungen der Operator-CLI laufen in einem
Einmal-Container aus dem Worker-Image
([ADR 0018](adr/0018-betriebswerkzeuge-im-container.md)).

### Tax-CMS (TCMS)

Optionaler interner, headless Dienst (`TCMS_DEPLOYMENT=managed|external|disabled`).
Im verwalteten Modus betreibt die kanzleikonsole `tcms-api`, den kurzlebigen
Schritt `tcms-migrate` und eine eigene Datenbank `tcms-db` in zwei internen
Netzen:

```
  app, portal, worker ──tcms-frontend (internal)── tcms-api ──tcms-backend (internal)── tcms-db
                                                                  └── tcms-migrate (einmalig)
```

Kanzlei, Portal und Worker erreichen die TCMS-Datenbank nie; jede Anfrage trägt ein
Dienst-Token und eine Ed25519-Akteursbestätigung. Die Images sind per Digest an
den signierten Release-Stand gebunden. Betrieb:
[docs/operations/tcms-betrieb.md](operations/tcms-betrieb.md).

## Kern-Prinzipien

1. **Identitätstrennung Mitarbeiter vs Mandant** — zwei separate Tabellen,
   zwei Auth.js-Instanzen, zwei Prozesse unter eigener Domain mit je eigenem
   Sitzungsschlüssel und getrennte Cookie-Namen. Die Cookies verwenden aus
   Sicherheitsgründen `Path=/`; die jeweilige Auth-Surface liest nur ihren
   eigenen Cookie. Siehe ADR 0003, 0010 und 0027.

2. **Doppelte Verteidigung Mandanten-Trennung** — App-Level-Filter UND
   Postgres-RLS. Siehe ADR 0002.

3. **Manipulationsevidenz via Hash-Chain + RFC-3161** — jede compliance-
   relevante Schreiboperation landet in `audit_log`, hash-verkettet pro Tenant.
   Der Worker verankert den neuesten committeten Kettenpräfix je Tenant
   höchstens einmal pro Minute, bei offenen Rechnungs- und GwG-Ereignissen im
   nächsten Zwei-Sekunden-Takt, in einer separaten, ebenfalls append-only
   geführten RFC-3161-Ankerkette. Eine tägliche Versiegelung der Tageskettenspitze bleibt
   als unabhängiger zusätzlicher Nachweis bestehen. Verifikation per CLI
   (`./taxtronik werkzeug verify-chain`, Entwicklung `pnpm verify:chain`).

4. **n8n für konfigurierbare Automation, Code für Kernkontrollen** — optionale
   Kommunikations-, Recherche- und Eskalationsstrecken können über die
   HMAC-signierte n8n-Outbox laufen. Fachliche Fristen-, Retention-, Audit- und
   Backup-Jobs laufen im BullMQ-Worker; transaktionale Basismails kann die App
   selbst per SMTP versenden.

5. **Externe Integrationen kontrolliert anbinden** — DATEV und
   Transparenzregister haben derzeit keine direkte Produktiv-API-Anbindung;
   verfügbar sind Export-/manuelle Ablagepfade. ELSTER besitzt eine
   feature-gesteuerte Vorstufe über eine private `eric-bridge`, aber keine
   mitgelieferte amtliche ERiC-Laufzeit oder öffentliche ELSTER-Spezifikation.

6. **GwG-Schranke systemisch** — DB-Trigger und App-Guards blockieren
   aktivierungsabhängige Folgeoperationen, solange `client.allow_active = false`.
   Ein Mandant kann und muss zunächst inaktiv angelegt werden; die Freigabe
   folgt aus einem verifizierten `gwg_check`.

7. **Signal als internes Backend** — die TCMS-/Subsumtions-Engine ist opt-in und
   wird über die historisch stabilen Variablen `RISK_LAYER_URL` + Bearer-Token
   angesprochen. `SIGNAL_DEPLOYMENT` trennt den von TaxTronik verwalteten,
   self-contained CPU-Container strikt von extern/nativ betriebenen GPU-/ROCm-
   Instanzen, deren Lifecycle TaxTronik niemals verändert. Die URL darf
   Docker-Service-DNS, Loopback oder eine interne IP sein;
   nutzerkonfigurierbare externe Fetches bleiben weiterhin beim zentralen
   SSRF-Guard.

8. **Drei Stufen im Subsumtions-Space** — der Zugriff auf eine Analyse ist
   abgestuft, durchgesetzt serverseitig in jeder Server Action (nicht durch
   Ausblenden in der UI):
   - _Lesen_ — jede Person mit Mandantenzugriff (`canAccessClient`).
   - _Schreiben_ — Admin/Partner oder zugeordnete Berufsträger:innen bzw.
     Hauptbearbeiter:innen (`canWriteClientTx`).
   - _Recherche_ — wer eine einzelne Markierung zugewiesen bekam, darf genau
     dort recherchieren und Ergebnisse prüfen, sonst nichts.

   Zusätzlich kann eine Analyse als **vertraulich** gekennzeichnet werden
   (`RiskAnalysis.vertraulich`). Dann sieht, wer nur zugewiesen ist, statt des
   Sachverhalts ausschliesslich die eigenen Textstellen — mit auf den gekürzten
   Text umbasierten Offsets (`lib/subsumtion-redaction.ts`). Die Grenze gilt an
   allen Austrittsstellen: Analyse-Seite, abgeleitete Recherche-Daten, der
   Sachverhalt-Auszug im KI-Auftrag (Kontext-Padding fällt auf 0) und der
   DOCX/PDF-Report (403 statt gekürzter Fassung, da ein Report mit anderem
   Textbestand als Report irreführend wäre).

## Repositorystruktur

Siehe README.md für die vollständige Folder-Übersicht.

## Compliance-Mapping

| Anforderung                                    | Wo umgesetzt                                                                                                                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| § 203 StGB Berufsgeheimnis / Mandantentrennung | RLS-Policies in `packages/db/prisma/migrations/.../migration.sql`; `withTenantContext` in `packages/db/src/tenant-context.ts`                                                                                                    |
| GoBD Unveränderlichkeit                        | SeaweedFS Object-Lock (Bucket `gobd`, COMPLIANCE-Mode, typabhängig 6/8/10 Jahre; Bucket `gwg`, GOVERNANCE-Mode plus fachliche Retention-Queue); `document_version.immutable` mit DB-Trigger; `audit_log` insert-only mit Trigger |
| GoBD Nachvollziehbarkeit                       | Hash-verkettetes `audit_log` (`packages/evidence/src/service.ts`)                                                                                                                                                                |
| GoBD Aufbewahrungsfrist                        | `document.retention_until` plus Object-Lock-Retention pro Schutzstufe                                                                                                                                                            |
| DSGVO Löschung, Auskunft und Zugriffstrennung  | Retention-/Anonymisierungsjobs, Kontakt-Datenexport und RLS-/App-Level-Tenant-Gates; siehe `docs/compliance/dsgvo-konzept.md`                                                                                                    |
| GwG Identifizierungspflicht                    | `gwg_check`-Tabelle + GwG-Onboarding-Wizard (Selbst-Identifizierung des Mandanten); Transparenzregister-Auszug als Dokumenttyp `TRANSPARENZREGISTER_AUSZUG` manuell ablegbar (kein Excel-Import, kein Registerabruf)             |
| GwG Risikoanalyse                              | `gwg_check` (`risk_score`, `risk_level`), regelbasierte Engine, Gewichtungen pro Kanzlei                                                                                                                                         |
| GwG Vorgangs-Block                             | DB-Trigger auf `client.allow_active = false` plus App-Guard                                                                                                                                                                      |
| GwG Vernichtungspflicht (§ 8 Abs. 4)           | Review-Queue `/staff/admin/gwg-retention` für Datei-Belege + DB-Aufzeichnungen, tägliche `GWG_DELETION_DUE`-Notification (siehe `docs/compliance/gwg.md`)                                                                        |
| Elektronische Vollmachten                      | Magic-Link + E-Mail-Code, explizite Inhaltsbestätigung und gebundener Versand-Snapshot (ADR-0009); keine Produktzusage als AES/QES, qualifizierter Anbieter nicht implementiert                                                  |

## Querverweise

- ADR 0001: Monorepo-Setup
- ADR 0002: RLS und App-Level-Tenancy
- ADR 0003: Zwei Auth-Surfaces
- ADR 0004: Evidence-Chain mit RFC-3161
- ADR 0005: Storage (SeaweedFS, Object-Lock, ClamAV) — inkl. Addendum
  `gwg`-Bucket + app-proxied Uploads
- Vollständige Liste: [docs/adr/README.md](adr/README.md)
