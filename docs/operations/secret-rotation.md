# Secret-Rotation

Dieses Runbook beschreibt die Rotation produktiver Geheimnisse. Für
`AUTH_SECRET` gelten zusätzliche Abhängigkeiten; Details stehen in
[`../compliance/auth-secret-rotation.md`](../compliance/auth-secret-rotation.md).

## Grundregeln

- Vor jeder Rotation einen aktuellen, erfolgreich verifizierten
  `./taxtronik backup-full`-Stand erzeugen und bei konfiguriertem Offsite-Ziel
  dessen Receipt prüfen. Fehlt ein getrenntes Offsite-Ziel, ist das verbleibende
  Standortausfallrisiko im Betreiberprotokoll festzuhalten. Ein
  DB-only-`./taxtronik backup` ist nur eine zusätzliche Sicherung und reicht für
  S3-, n8n- oder Recovery-Schlüssel nicht aus.
- Nie mehrere unabhängige Secrets gleichzeitig rotieren, außer bei bestätigtem
  Leak.
- Alte Werte offline und verschlüsselt sichern, bis die Verifikation
  abgeschlossen ist und alle damit geschützten Backups ihre Aufbewahrungsfrist
  verlassen haben.
- Nach jeder Rotation: `./taxtronik doctor`, Health-Smoke, fachlicher Smoke.
- Kein Werkzeug rotiert automatisch: `./taxtronik doctor --fix` füllt nur leere
  Werte. Läuft gerade ein Deploy, Update, Rollback, Restore oder eine Sicherung,
  bricht es nach drei Sekunden ab, ohne die `.env` zu ändern; danach wiederholen.
  `AUTH_SECRET`, `PORTAL_AUTH_SECRET`, `SECRET_BOX_KEY`, die fünf S3-Schlüssel und
  `N8N_HMAC_SECRET` unter 32 Zeichen meldet doctor als `FEHLT` (die Webdienste starten damit
  in Produktion nicht); sie werden nach diesem Runbook rotiert.
- Jede Rotation im Betreiberprotokoll dokumentieren: Datum, Grund, betroffene
  Werte, zugehörige Backup-/Key-ID, Verifikation und Rollback-Plan.

## Secret-Matrix

| Secret                                                                         | Zweck                                | Rotation                                          | Auswirkung                                      |
| ------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------- | ----------------------------------------------- |
| `AUTH_SECRET`                                                                  | Session-Signing, TOTP-Encryption     | nur nach Auth-Runbook                             | Sessions ungültig, TOTP betroffen               |
| `PORTAL_AUTH_SECRET`                                                           | Session-Signing des Mandantenportals | Wartungsfenster, siehe unten                      | Portalsitzungen und Kalender-Abos ungültig      |
| `SECRET_BOX_KEY`                                                               | Wurzel der Secret-Box                | nur bei Kompromittierung                          | Checkpoints einmalig ungültig                   |
| `SECRET_BOX_KEYRING`                                                           | Tenant-/Integrations-Secrets         | ohne Ausfallzeit mit Re-Wrap                      | gespeicherte Secrets sonst unlesbar             |
| `POSTGRES_PASSWORD`                                                            | DB-Superuser (Migration/Restore)     | Wartungsfenster                                   | Migrationen, Operator-Werkzeuge                 |
| `TAXTRONIK_APP_PASSWORD`                                                       | App-DB-Rolle mit RLS                 | Wartungsfenster                                   | App/Worker DB-Zugriff                           |
| `TAXTRONIK_PORTAL_PASSWORD`                                                    | Portal-DB-Rolle mit RLS              | Wartungsfenster                                   | Mandantenportal DB-Zugriff                      |
| `TAXTRONIK_OWNER_PASSWORD`                                                     | Owner-Rolle des Workers (S-01)       | Wartungsfenster                                   | Worker-Jobs                                     |
| `TAXTRONIK_DRILL_PASSWORD`                                                     | Restore-Drill-Rolle (S-01)           | Wartungsfenster                                   | monatlicher Restore-Drill                       |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY`                                              | SeaweedFS S3, Zugang des Betriebs    | Wartungsfenster                                   | Host-Backups, Restore; Name gilt für alle fünf  |
| `S3_SECRET_KEY_WEB`                                                            | SeaweedFS S3, Zugang der Kanzlei     | Wartungsfenster                                   | Uploads, Downloads                              |
| `S3_SECRET_KEY_PORTAL`                                                         | SeaweedFS S3, Zugang des Portals     | Wartungsfenster                                   | Uploads, Downloads im Portal                    |
| `S3_SECRET_KEY_WORKER`                                                         | SeaweedFS S3, Zugang des Workers     | Wartungsfenster                                   | tägliche Sicherung, Aufräumen, Abholung         |
| `S3_SECRET_KEY_INIT`                                                           | SeaweedFS S3, Bucket-Einrichtung     | Wartungsfenster                                   | nächster Deploy                                 |
| `REDIS_PASSWORD`                                                               | Redis, Zugang des Betriebs           | Wartungsfenster                                   | `revoke-all-sessions`                           |
| `REDIS_PASSWORD_WEB` / `REDIS_PASSWORD_WORKER`                                 | Redis der Kanzlei, Kanzlei / Worker  | Wartungsfenster                                   | Anmeldung, Warteschlangen; kurzer Neustart      |
| `REDIS_PASSWORD_PORTAL` / `REDIS_PASSWORD_PORTAL_WORKER`                       | Redis des Portals, Portal / Worker   | Wartungsfenster                                   | Anmeldung im Portal; Limits zählen neu          |
| Outbound-HMAC je Tenant; `N8N_HMAC_SECRET` nur Legacy                          | TaxTronik→n8n Event-Signaturen       | koordiniert App/Worker+n8n                        | Event-Webhooks schlagen sonst fehl              |
| n8n Callback-Key/-Token                                                        | n8n→TaxTronik Scoped Callback        | ohne Dual-Token-Fenster                           | Callbacks schlagen sonst fehl                   |
| n8n API-Key (Tenant-Einstellung)                                               | Workflow-Verwaltung via `/api/v1`    | überlappender Key-Wechsel                         | Import/Status gestört, Webhooks laufen          |
| `N8N_ENCRYPTION_KEY`                                                           | n8n Credential-Store                 | nur mit n8n-Backup                                | n8n kann Credentials verlieren                  |
| `N8N_RUNNERS_AUTH_TOKEN`                                                       | n8n↔Task-Runner (Code-Nodes)         | n8n und Runner gemeinsam neu starten              | Code-Nodes kurz nicht ausführbar                |
| `N8N_DB_PASSWORD`                                                              | n8n Postgres-Rolle                   | Wartungsfenster                                   | n8n startet sonst nicht                         |
| `SMTP_PASSWORD`                                                                | SMTP-Relay                           | laufend möglich                                   | Mailversand                                     |
| `RISK_LAYER_TOKEN`                                                             | App↔Risk-Layer Bearer Auth           | koordiniert App+Engine                            | Subsumtion/Risk-Layer inaktiv                   |
| `TCMS_SERVICE_TOKEN` / `TCMS_SERVICE_TOKENS`                                   | Dienst-Token app/worker→Tax-CMS      | `tcms rotate-token`, überlappend                  | ohne Ausfall                                    |
| `TCMS_ACTOR_PRIVATE_KEY` / `TCMS_ACTOR_PUBLIC_KEYS`                            | Ed25519-Akteursbestätigung           | `tcms rotate-key`, ≥ 5 min überlappend            | ohne Ausfall                                    |
| `TCMS_PORTAL_SERVICE_TOKEN`, `TCMS_PORTAL_ACTOR_PRIVATE_KEY`                   | Zugang Mandantenportal→Tax-CMS       | `tcms rotate-token\|rotate-key --aufrufer portal` | ohne Ausfall; nur das Portal startet neu        |
| `TCMS_CODE_SCHLUESSEL`                                                         | HMAC der Bestätigungscodes           | `tcms rotate-code-key`, ≥ 7 Tage überlappend      | ohne Ausfall; vorzeitig: offene Codes laufen ab |
| `TCMS_DB_SUPERUSER_PASSWORD`, `TCMS_DB_OWNER_PASSWORD`, `TCMS_DB_APP_PASSWORD` | Rollen der Tax-CMS-Datenbank         | Wartungsfenster                                   | Tax-CMS kurz nicht verfügbar                    |
| `FIBU_SERVICE_TOKEN` / `FIBU_SERVICE_TOKENS`                                   | Dienst-Token app/worker→fibu         | `fibu rotate-token`, überlappend                  | ohne Ausfall                                    |
| `FIBU_ACTOR_PRIVATE_KEY` / `FIBU_ACTOR_PUBLIC_KEYS`                            | Ed25519-Akteursbestätigung (fibu)    | `fibu rotate-key`, ≥ 5 min überlappend            | ohne Ausfall                                    |
| `FIBU_PORTAL_SERVICE_TOKEN`, `FIBU_PORTAL_ACTOR_PRIVATE_KEY`                   | Zugang Mandantenportal→fibu          | `fibu rotate-token\|rotate-key --aufrufer portal` | ohne Ausfall; nur das Portal startet neu        |
| Siegel-Schlüsselring (`.taxtronik/fibu-geheim/`)                               | HMAC der fibu-Tagessiegel            | `fibu rotate-siegel`, alte Schlüssel bleiben      | ohne Ausfall; nie einen Schlüssel entfernen     |
| `FIBU_DB_SUPERUSER_PASSWORD`, `FIBU_DB_OWNER_PASSWORD`, `FIBU_DB_APP_PASSWORD` | Rollen der fibu-Datenbank            | Wartungsfenster                                   | fibu kurz nicht verfügbar                       |
| `BACKUP_OFFSITE_ACCESS_KEY` / `BACKUP_OFFSITE_SECRET_KEY`                      | getrenntes Offsite-S3                | mit überlappenden Zugangsdaten                    | Full-Backup-Upload und Receipt-Prüfung          |
| Backup-Manifest Private Key                                                    | Ed25519-Signatur des Full-Backups    | geplante Key-Zeremonie                            | alte Public Keys für Altbackups nötig           |
| Update-Manifest Private Key                                                    | Release-Manifest-Signatur            | Vendor-Prozess                                    | Update-Check fail-closed                        |

## Standardablauf

1. Wartungsfenster ankündigen.
2. Backup:

```bash
./taxtronik doctor
./taxtronik backup-full
# Den in der Ausgabe genannten Stand mit getrennt verwahrtem Public Key prüfen:
./taxtronik backup-verify backups/full/<id> /offline/backup-manifest-public.pem
```

3. Neuen Wert erzeugen:

```bash
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

4. Wert in `.env` setzen.
5. Betroffene Fremdkomponente anpassen, z. B. SMTP-Relay, n8n, Risk-Layer.
6. Stack gezielt neu starten:

```bash
./taxtronik deploy
```

7. Verifikation:

```bash
./taxtronik doctor
./taxtronik werkzeug verify-chain
```

8. Fachlicher Smoke: Login in Kanzlei und Portal, Upload, Mail/Test-Mail,
   n8n-Webhook, Backup-List.

## Sitzungsschlüssel des Mandantenportals

`PORTAL_AUTH_SECRET` signiert nur die Sitzungen des Portals und hängt nicht an
`AUTH_SECRET`: TOTP-Codes, Secret-Box und Sitzungen der Kanzlei bleiben von einer
Rotation unberührt. Neuen Wert nach dem Standardablauf setzen und deployen. Danach

- melden sich alle Kontakte neu an;
- sind bestehende Kalender-Abos ungültig. Das Portal zeigt jedem Kontakt eine neue
  Adresse zum Abonnieren.

Die Schlüssel von Kanzlei und Portal müssen sich unterscheiden, sonst lehnt
`./taxtronik deploy` ab. Bei Verdacht auf einen übernommenen Portalprozess auch
`TAXTRONIK_PORTAL_PASSWORD`, `REDIS_PASSWORD_PORTAL`, `S3_SECRET_KEY_PORTAL` und die
Zugänge des Portals zu fibu und Tax-CMS rotieren. Die Zugänge der Kanzlei kennt der
Portalprozess nicht. Das Portal bleibt dabei
[angehalten](day-2-operations.md#das-portal-überlastet-die-datenbank): `backup-full`,
`rotate-token` und `rotate-key` starten es nicht, erst das abschließende `./taxtronik deploy`.

## SMTP-Passwörter

In den Tenant-Einstellungen gespeicherte SMTP-Passwörter werden vor jedem
Versand erneut gelesen. Der Prozesscache erkennt auch einen Wechsel zu einem
anderen Passwort gleicher Länge, schließt den bisherigen Transporter und
verwendet beim nächsten Versand die neue Konfiguration. Der Cachefingerprint
enthält einen SHA-256-Hash der strukturierten Transportkonfiguration; das Passwort
wird nicht als Cachekennung abgelegt oder protokolliert. Der Regressionstest
`packages/mail/src/__tests__/send-cache.test.ts` prüft Rotation, unveränderte
Konfiguration und Tenanttrennung ohne echte Zustellung.

Ist ein gespeichertes Passwort nach einem Schlüsselwechsel nicht lesbar, zeigt
die E-Mail-Einstellung das an, und der Versand bricht vor jedem SMTP-Kontakt ab.
Wer dort nur andere Felder speichert, lässt den Geheimtext unverändert; mit dem
früheren Schlüssel im Schlüsselbund ist das Passwort wieder lesbar. Dasselbe gilt
für das Signatur-Secret und den API-Key der n8n-Verbindung. „Beibehalten“ ist nur
für denselben SMTP-Server und Benutzernamen möglich, ein neuer Zugang verlangt
sein Passwort.

Der ENV-Fallback `SMTP_PASSWORD` bleibt Prozesskonfiguration und verlangt nach
einem Wechsel den regulären Neustart der betreffenden App-/Worker-Prozesse.

## DB-Passwörter

DB-Passwörter betreffen nicht nur `.env`, sondern auch die Rollen in Postgres.
Reihenfolge:

1. Neues Passwort in Postgres setzen (`ALTER ROLE ... PASSWORD ...`).
2. `.env` aktualisieren.
3. `./taxtronik deploy`.
4. App-/Worker-Logs prüfen.

`./taxtronik deploy`/`update` synchronisiert die Passwörter von `taxtronik`,
`taxtronik_app`, `taxtronik_portal`, `taxtronik_owner`, `taxtronik_drill` und `n8n` ohnehin aus
`.env` (`sync_postgres_roles_from_env`); Schritt 1 ist damit nur für einen
Wechsel ohne CLI nötig. Zwischen Synchronisation und Neustart scheitern neue
Verbindungen der alten Container, deshalb gilt das Wartungsfenster.

Seit S-01 hält jedes Secret genau eine Rolle: `POSTGRES_PASSWORD` den
Superuser `taxtronik` (nur `migrate`-Container und Operator-Werkzeuge),
`TAXTRONIK_APP_PASSWORD` die RLS-gebundene Rolle von Kanzlei und Worker,
`TAXTRONIK_PORTAL_PASSWORD` die RLS-gebundene Rolle des Mandantenportals,
`TAXTRONIK_OWNER_PASSWORD` die Owner-Verbindung `taxtronik_owner` des Workers
und `TAXTRONIK_DRILL_PASSWORD` dessen Drill-Rolle `taxtronik_drill`. Alle
Passwörter müssen sich voneinander unterscheiden, sonst meldet `./taxtronik doctor`
`DB_ROLE_SECRETS`: Wer das Superuser-Passwort kennt, verbindet über das
Docker-Netz auch als Superuser.

Bei externer Datenbank ist der Betreiber-DBA verantwortlich; TaxTronik darf
dann nur `.env` und Health prüfen.

## S3-Secrets

SeaweedFS liest seine S3-Konfiguration aus
den Umgebungsvariablen des Containers. Der Entrypoint rendert sie erst beim
Containerstart in das flüchtige tmpfs unter `/run/seaweedfs/s3.json` (Owner UID
1000, Modus `0400`). Eine hostseitige
`infra/scripts/seaweedfs-s3.generated.json` gibt es nicht mehr; historische
Kopien werden von Setup und Operator-CLI entfernt. Die `.env` wird auf dem Host
mit Modus `0600` geschützt.

Fünf Zugänge haben eigene Schlüssel und Rechte
([ADR 0005, Addendum 2026-12-28](../adr/0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-28-vier-zugänge-mit-eigenen-rechten)).
`S3_SECRET_KEY_WEB`, `S3_SECRET_KEY_PORTAL`, `S3_SECRET_KEY_WORKER` und
`S3_SECRET_KEY_INIT` lassen sich einzeln rotieren. Alle fünf Schlüssel müssen sich unterscheiden, sonst meldet
`./taxtronik doctor` `S3_SECRET_KEYS`.

Beim ersten Update auf eine Fassung mit neuen Zugängen fehlen deren
Schlüssel. `./taxtronik update` und `deploy` erzeugen sie selbst, bei direktem
Aufruf von Compose vorher `./taxtronik doctor --fix` mit dem neuen Stand. Der
bisherige Schlüssel bleibt als Zugang des Betriebs gültig.

Reihenfolge:

1. Full-Backup mit den alten Zugangsdaten verifizieren und offsite bestätigen.
2. Den betroffenen Schlüssel in `.env` aktualisieren. `S3_ACCESS_KEY` benennt alle
   fünf Zugänge; ein neuer Wert gilt sofort für jeden.
3. SeaweedFS und den Bucket-Init im Wartungsfenster mit den neuen Werten neu
   erzeugen:

   ```bash
   ./taxtronik --infra up -d --force-recreate seaweedfs seaweedfs-init
   ```

4. `./taxtronik deploy` ausführen, damit Kanzlei, Portal und Worker ihre neuen
   Zugangsdaten verwenden.
5. Upload, Download, `./taxtronik backup` und anschließend einen neuen
   `backup-full`-Lauf testen. Die historische generated-Datei darf danach nicht
   existieren.

## Redis

Kanzlei und Mandantenportal haben je ein Redis; die Standardnutzer sind abgeschaltet
([ADR 0019](../adr/0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md)). Zugänge am Redis der
Kanzlei (`redis`):

| Zugang    | Passwort                | Darf                                                                                          |
| --------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `web`     | `REDIS_PASSWORD_WEB`    | Warteschlangen, Schalter für Jobs, Sitzungswiderruf, Anmeldezähler; Zustand des Workers lesen |
| `worker`  | `REDIS_PASSWORD_WORKER` | Warteschlangen, eigener Zustand                                                               |
| `betrieb` | `REDIS_PASSWORD`        | nur den Schlüssel `revoke:all` (`./taxtronik revoke-all-sessions`)                            |

Zugänge am Redis des Portals (`redis-portal`), das nur Portal und Worker erreichen:

| Zugang   | Passwort                       | Darf                                                              |
| -------- | ------------------------------ | ----------------------------------------------------------------- |
| `portal` | `REDIS_PASSWORD_PORTAL`        | Limits des Portals, Schalter für Jobs; lesen, ob ein Worker läuft |
| `worker` | `REDIS_PASSWORD_PORTAL_WORKER` | Schalter löschen, sein Lebenszeichen schreiben                    |

`infra/scripts/redis-entrypoint.sh` rendert daraus beim Containerstart die
ACL-Datei im flüchtigen `/run/redis`; dort stehen nur SHA-256-Werte. Fehlende
Passwörter erzeugen `./taxtronik update`, `deploy` und `doctor --fix` selbst.

Zum Rotieren den Wert in `.env` leeren (oder selbst setzen, mindestens
32 Zeichen, alle fünf verschieden) und `./taxtronik deploy` ausführen. Der Lauf
startet das betroffene Redis zusammen mit App, Portal und Worker neu. Warteschlangen und
Widerrufe der Kanzlei bleiben im Volume erhalten. Das Redis des Portals speichert nichts; seine
Limits zählen danach von vorn. Danach mit `./taxtronik doctor` prüfen.

Zum Nachsehen meldet sich der Betrieb mit seinem Zugang an:

```bash
./taxtronik exec redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user betrieb ttl revoke:all'
```

## n8n-Secrets

### HMAC-Secret

Das verschlüsselt in der Tenant-Connection gespeicherte HMAC-Secret schützt den
Outbound-Pfad: App/Worker signieren Events an n8n, die dortige HMAC-Prüfung
verifiziert sie. `N8N_HMAC_SECRET` ist nur der globale Fallback für
Installationen ohne normalisierte Connection. Das scoped Callback-Credential
in Gegenrichtung ist davon unabhängig. Globale
Legacy-Callbacks unter `/api/n8n/*` sind default-off; nur wenn
`N8N_LEGACY_CALLBACKS_ENABLED=true` gesetzt ist, verwenden sie das globale
HMAC-Secret bis zu ihrer Migration. Unabhängig davon nutzt auch ein gesetztes
`N8N_WEBHOOK_BASE_URL` dasselbe Secret für ausgehende Legacy-Events. In
Produktion erzwingt TaxTronik für beide Opt-ins mindestens 32 Zeichen; bleiben
beide deaktiviert, wird das globale Secret nicht benötigt.

Es gibt kein automatisches Alt-/Neu-Secret-Fenster. Die Rotation erfolgt daher
koordiniert:

1. Aktuellen n8n-Zustand, offene `PENDING`-/`FAILED`-Zustellungen
   und letzte erfolgreiche Outbound-Zustellungen dokumentieren. Full-Backup nach
   Standardablauf erstellen und verifizieren.
2. Event-Webhook-Workflows und gegebenenfalls noch vorhandene Legacy-
   HMAC-Callback-Workflows pausieren. Den TaxTronik-Worker stoppen, damit
   Outbox-Einträge nicht mit gemischten Secrets zugestellt werden.
   TaxTronik-Kernfunktionen dürfen weiterlaufen; die Outbox sammelt neue Events.
3. Neuen Wert in den zugeordneten n8n-Crypto-Credentials aller
   Event-Webhook-Workflows hinterlegen. Das beim Vorlagenimport angelegte
   Credential `TaxTronik Outbound-Signatur <Verbindungs-ID>` aktualisiert
   TaxTronik beim Speichern in Schritt 4 selbst, wenn der API-Key
   `credential:list` und `credential:update` hat; die Meldung nach dem Speichern
   nennt das Ergebnis. Eigene Crypto-Credentials von Hand ändern. Secret niemals
   in Workflow-JSON, Variables, Node-Notizen oder Logs schreiben.
4. Denselben Wert in der Tenant-Konfiguration unter
   **Administration → Einstellungen → n8n-Automatisierung** setzen. Nutzt die
   Installation noch den ENV-Fallback, zusätzlich `N8N_HMAC_SECRET`
   in `.env` ändern und App/Worker mit `./taxtronik deploy`
   neu starten.
5. Systemuhren prüfen, Workflows wieder veröffentlichen/aktivieren und den
   Worker starten. Zuerst `taxtronik.ping` gegen dessen
   Production-Ziel prüfen; fachliche Event-Ziele ausschließlich über die
   getrennte Test-URL mit synthetischem Payload testen. Legacy-Callbacks,
   solange vorhanden und ausdrücklich aktiviert, getrennt synthetisch prüfen.
6. Outbox beobachten: keine neuen HMAC-Fehler, Rückstau wird abgearbeitet,
   Fan-out-Ziele enden in `DELIVERED`. Erst danach den alten Wert aus
   der verschlüsselten Rollback-Verwahrung entfernen.

Kann Schritt 4 nicht im selben Wartungsfenster erfolgen, bleiben Workflows und
Worker pausiert. Nicht abwechselnd alte und neue Secrets testen: Retries würden
sonst uneindeutige Zustände erzeugen.

### Scoped Callback-Key und -Token

Neue n8n → TaxTronik-Aufrufe verwenden
`/api/integrations/n8n/v1/*` mit
`x-taxtronik-key-id`, Bearer-Token, einem minimalen Scope und einer
einmaligen `x-taxtronik-request-id`. Das Token wird nur bei der
Erzeugung angezeigt und nur gehasht gespeichert. Eine Neuerzeugung macht das
alte Token sofort ungültig; parallele Alt-/Neu-Tokens werden nicht akzeptiert.

1. Betroffene Callback-Workflows pausieren und ihre benötigten Scopes
   dokumentieren: `requests:read`, `gwg:read`,
   `research:write` und/oder `inbound-mail:write`.
2. Unter **Administration → Einstellungen → n8n-Automatisierung** einen neuen
   Callback-Zugang mit genau diesen Scopes erzeugen. Das nur einmal angezeigte
   Token sofort als `Authorization: Bearer <token>` in das Generic-
   Header-Credential **TaxTronik Callback** übernehmen. Materialisierte
   App-Basis und Key-ID in den Nodes mit dem Assistentenwert abgleichen; bei
   einer neuen Connection die verwalteten Workflows erneut kontrolliert
   importieren. Secrets niemals in Platzhalter oder Workflow-JSON schreiben.
3. Für jeden freigegebenen Scope einen synthetischen Aufruf mit neuer
   `x-taxtronik-request-id` testen. Erwartung: fachlich zulässige
   Antwort; ein zweiter Read mit derselben ID ergibt `409`, ein Retry eines
   erfolgreich abgeschlossenen Writes `200` mit `duplicate: true`.
   `503` bedeutet, dass der Redis-Replay-Speicher nicht verfügbar ist
   und muss vor Wiederaufnahme behoben werden.
4. Workflows wieder aktivieren, Callback-Fehler beobachten und den alten Wert
   aus der n8n-Credential-Historie sowie temporären Notizen entfernen.

Keinen HMAC-Wert oder n8n-Management-API-Key als Callback-Token
wiederverwenden. Die alten HMAC-Callbacks unter `/api/n8n/*` sind ein
default-off geschalteter Migrationspfad und erhalten keine Callback-Scopes.

### n8n-Management-API-Key

Der API-Key ist vom HMAC-Secret unabhängig. Ein API-Ausfall verhindert Import
und Statusabfrage, aber nicht die Zustellung an bereits gespeicherte
Production-Webhooks. Rotation möglichst ohne Unterbrechung:

1. In n8n einen neuen, ablaufenden Key anlegen. Wenn unterstützt, nur
   `workflow:list`, `workflow:read`, `workflow:create`, `credential:list`,
   `credential:create` und `credential:update` erlauben. Die Credential-Rechte
   werden nur für das Header-Auth-Credential des TaxTronik-Rückkanals und das
   Signatur-Credential `TaxTronik Outbound-Signatur <Verbindungs-ID>` verwendet;
   geändert wird nur dieses eigene, am Namen erkannte Credential.
   TaxTronik veröffentlicht Vorlagen nicht selbst; `workflow:update`,
   `workflow:activate` und `credential:delete` sind nicht erforderlich.
2. Neuen Key in TaxTronik speichern und Workflow-Liste sowie einen
   synthetischen Test abrufen. Webhook-HMAC separat kontrollieren.
3. Alten Key in n8n widerrufen und den Wechsel protokollieren.

n8n-Editionen ohne Scoped API Keys behandeln den Schlüssel wie einen
weitreichenden Admin-Zugang: dedizierten Service-Account/Projekt nutzen und
kurze Laufzeit wählen. Offizielle Hinweise:
[n8n API authentication](https://docs.n8n.io/api/authentication/).

### n8n-Task-Runner-Token

`N8N_RUNNERS_AUTH_TOKEN` authentifiziert nur den Runner-Container am Task-Broker
von n8n und schützt keine gespeicherten Daten. Eine Rotation ist jederzeit
möglich: neuen Wert mit mindestens 32 Zeichen in die `.env` schreiben (oder den
Eintrag leeren und `./taxtronik doctor --fix` ausführen) und danach beide Dienste
gemeinsam neu erzeugen:

```bash
./taxtronik up -d n8n n8n-runner
```

Bis beide neu gestartet sind, laufen Code-Nodes nicht. Anschließend den
Verbindungstest der Kanzlei-Integration ausführen; er nutzt einen Code-Node.

### n8n-Credential-Verschlüsselung

`N8N_ENCRYPTION_KEY` ist kritischer: n8n verschlüsselt gespeicherte Credentials
damit und hält den wirksamen Wert zusätzlich im persistenten `n8n_data`-Volume.
Seit n8n 3 verschlüsselt n8n neue Credentials mit Datenschlüsseln, die in der
n8n-Datenbank liegen und mit `N8N_ENCRYPTION_KEY` umhüllt sind. Ohne diesen
Schlüssel sind daher weder alte noch neue Credentials lesbar, und ohne die
n8n-Datenbank fehlen die Datenschlüssel.
Ein bloßes Ändern der `.env` rotiert den Schlüssel daher **nicht**: Die
Operator-CLI erkennt die Abweichung und stellt zum Schutz bestehender
Credentials den Volume-Schlüssel in `.env` wieder her.

Eine Rotation ist nur als geplante n8n-Migration zulässig:

1. verifiziertes, offsite vorhandenes `backup-full` erstellen; es enthält
   n8n-Datenbank, `n8n_data`-Cold-Snapshot und die dazu passende
   Recovery-Konfiguration,
2. Workflows exportieren und alle Credentials dokumentiert neu einspielbar
   machen,
3. das von der eingesetzten n8n-Version unterstützte Migrations-/Importverfahren
   zuerst auf einem isolierten Restore-System proben,
4. erst dann produktiv migrieren und jeden credential-abhängigen Workflow
   testen.

TaxTronik automatisiert keine In-place-Neuverschlüsselung vorhandener
n8n-Credentials. Ohne dieses Verfahren nicht rotieren.

## Backup- und Offsite-Schlüssel

`BACKUP_AGE_RECIPIENT` ist öffentlich; die dazugehörige age-Identity gehört
nicht auf den Produktivhost, sondern getrennt beziehungsweise offline in die
Recovery-Verwahrung. Bei einem Empfängerwechsel müssen alte age-Identities bis
zum Ablauf des letzten damit verschlüsselten Backups erhalten bleiben.

Analog gilt für den Ed25519-Manifest-Schlüssel: Nach einer Rotation wird für
neue Backups der neue Private Key verwendet, während der alte Public Key zur
Prüfung vorhandener Backups erhalten bleibt. Für jedes Full-Backup muss
nachvollziehbar sein, mit welcher age-Identity es entschlüsselt und mit welchem
Public Key es geprüft wird. Nach jeder Key-Rotation sofort ein neues
`backup-full` erzeugen, mit den neuen Schlüsseln verifizieren und offsite
bestätigen.

Offsite-Zugangsdaten möglichst überlappend rotieren: neuen Zugang anlegen,
`./taxtronik backup-offsite <full-backup-verzeichnis>` samt Object-Lock- und
Receipt-Prüfung erfolgreich durchführen und erst danach den alten Zugang
widerrufen. Ein erfolgreicher Upload ersetzt keinen isolierten Full-Restore-
Drill.

## Risk-Layer-Token

1. Neuen Token in der Risk-Layer-Engine hinterlegen.
2. `RISK_LAYER_TOKEN` in TaxTronik setzen.
3. `./taxtronik deploy`.
4. Subsumtions-Analyse mit Testfall ausführen.

## Tax-CMS (TCMS)

Dienst-Token und Akteursschlüssel eines verwalteten Tax-CMS rotiert die
Operator-CLI mit Überlappung und ohne Ausfall
([Tax-CMS-Betrieb](tcms-betrieb.md#5-rotation-mit-überlappung)):

```bash
./taxtronik tcms rotate-token
./taxtronik tcms rotate-key   # wartet mindestens 300 s vor dem Entfernen des alten Schlüssels
./taxtronik tcms rotate-token --aufrufer portal   # Zugang des Mandantenportals, ebenso rotate-key
./taxtronik tcms rotate-code-key            # Code-Schlüssel: NEU,ALT setzen
./taxtronik tcms rotate-code-key --finish   # frühestens 7 Tage später: ALT entfernen
./taxtronik tcms status       # Phase einer unterbrochenen Rotation
```

Ohne `--aufrufer` gilt der Befehl der Kanzlei (app, worker). Bei einem Verdacht auf
Offenlegung nur den Zugang des betroffenen Prozesses rotieren: Token und Schlüssel der
beiden Aufrufer taugen nicht miteinander.

Ein Abbruch ist unkritisch: derselbe Befehl (mit demselben `--aufrufer`) setzt fort. Ein vollständiges
Backup vor der Rotation ist hier nicht nötig, weil keine gespeicherten Daten
mit Token oder Schlüssel verschlüsselt sind. Der Code-Schlüssel
(`TCMS_CODE_SCHLUESSEL`) bildet nur den HMAC offener Bestätigungscodes; die
Datenbank hält den HMAC und eine Kennung, nie den Schlüssel. Wer `ALT` vor
Ablauf der 7 Tage entfernt (`--finish --force --confirm-expiry
OFFENE_CODES_LAUFEN_AB`), lässt offene Codes ablaufen, verliert aber keine
Daten ([Tax-CMS-Betrieb](tcms-betrieb.md#5-rotation-mit-überlappung)).

**Externes Tax-CMS** (keine CLI-Rotation, weil die Listen dem externen
Betreiber gehören):

1. Token: Der externe Betreiber hängt das neue Token mit seinem Aufrufer
   (`kanzlei:<token>` bzw. `portal:<token>`) an seine `TCMS_SERVICE_TOKENS` an und
   startet seinen Dienst neu. Danach `TCMS_SERVICE_TOKEN` bzw.
   `TCMS_PORTAL_SERVICE_TOKEN` in `.env` leeren und `./taxtronik tcms setup external`
   mit dem neuen Token ausführen (die Dienste der Konsole werden neu gestartet). Erst
   dann entfernt der externe Betreiber das alte Token.
2. Schlüssel: `TCMS_ACTOR_PRIVATE_KEY` und `TCMS_ACTOR_KEY_ID` (Portal:
   `TCMS_PORTAL_…`) in `.env` leeren und `./taxtronik tcms setup external` ausführen; die Ausgabe nennt den neuen
   öffentlichen Eintrag. Den alten privaten Schlüssel bis zum Abschluss offline
   sichern. Der externe Betreiber hängt den neuen Eintrag an und startet neu,
   dann app/worker neu starten (`setup external` erneut) und frühestens
   5 Minuten danach den alten Eintrag beim externen Betreiber entfernen.
   Zwischen dem Leeren und `setup external` brechen `deploy` und `update` ab:
   Sie legen für ein externes Tax-CMS nie selbst ein Schlüsselpaar an.

**Datenbankpasswörter** (`managed`, Wartungsfenster):

- `TCMS_DB_OWNER_PASSWORD`, `TCMS_DB_APP_PASSWORD`: neuen Wert in `.env`
  setzen und `./taxtronik tcms setup managed` ausführen. Der Migrationsschritt
  gleicht die Rollenpasswörter an, danach startet `tcms-api` mit dem neuen
  App-Passwort.
- `TCMS_DB_SUPERUSER_PASSWORD`: gilt seit dem ersten Start des Volumes und wird
  durch `.env` allein nicht geändert. Zuerst in der Datenbank ändern (Wert nur
  über stdin), dann `.env` anpassen und `./taxtronik tcms setup managed`:

  ```bash
  read -rs NEU && printf "ALTER ROLE tcms WITH PASSWORD '%s';\n" "$NEU" | \
    docker exec -i taxtronik-tcms-db psql -X -U tcms -d tcms -v ON_ERROR_STOP=1
  ```

  `tcms-db` protokolliert keine Statement-Texte (Abschnitt 2 im
  Tax-CMS-Betrieb).

## fibu

Dienst-Token und Akteursschlüssel eines verwalteten fibu rotiert die
Operator-CLI wie beim Tax-CMS mit Überlappung und ohne Ausfall
([fibu-Betrieb](fibu-betrieb.md#6-rotation)):

```bash
./taxtronik fibu rotate-token
./taxtronik fibu rotate-key       # wartet mindestens 300 s vor dem Entfernen des alten Schlüssels
./taxtronik fibu rotate-token --aufrufer portal   # Zugang des Mandantenportals, ebenso rotate-key
./taxtronik fibu rotate-siegel    # neuer Siegel-Schlüssel; alte bleiben im Ring
./taxtronik fibu status           # Phase einer unterbrochenen Rotation
```

Ein Abbruch ist unkritisch: derselbe Befehl setzt fort. Token und
Akteursschlüssel verschlüsseln keine gespeicherten Daten.

**Siegel-Schlüsselring.** Die Tagessiegel der fibu-Prüfkette sind HMACs mit dem
Schlüssel, dessen ID das Siegel trägt. Ein Schlüssel wird darum nie entfernt,
auch nicht nach einer Kompromittierung: `rotate-siegel` setzt einen neuen
aktiven Schlüssel, ältere Siegel bleiben mit ihrem prüfbar. Nach einer
Kompromittierung zusätzlich den Zeitpunkt dokumentieren; die RFC-3161-
Zeitstempel belegen, dass ältere Siegel vorher entstanden sind. Nach jeder
Rotation ein Full-Backup (`./taxtronik backup-full`) und den Ring in den Tresor
legen. Ein verlorener Ring lässt sich nicht neu erzeugen
([fibu-Betrieb, Abschnitt 5](fibu-betrieb.md#5-geheimnisse-und-material)).

**BillBee, Shop, Bedrock:** neues Material mit
`./taxtronik fibu material <name> <datei>` (der Worker wird neu erzeugt). Die
Zeitstempel der fibu-Siegel holt die Konsole mit der TSA aus ihren Einstellungen
(E13, [fibu-Betrieb, Abschnitt 10](fibu-betrieb.md#10-zeitstempel-der-tagessiegel-konsole));
einen TSA-Wechsel nimmt man dort vor. Die Wurzeln früher genutzter TSAs
aufbewahren, solange Zeitstempel mit ihnen geprüft werden müssen.

**Externes fibu:** wie beim externen Tax-CMS: Token an die Liste des externen
Betreibers hängen, das neue Token ohne Echo in die Ablage schreiben und
`./taxtronik fibu setup external` ausführen (app/worker starten mit der neuen
Laufzeitdatei), dann den alten Eintrag entfernen lassen:

```bash
read -rs NEU && ( umask 077; printf '%s' "$NEU" >.taxtronik/fibu-geheim/dienst-token ); unset NEU
./taxtronik fibu setup external
```

Schlüssel: `.taxtronik/fibu-geheim/akteur-privat` entfernen und
`FIBU_ACTOR_KEY_ID` in der `.env` leeren; `setup external` erzeugt ein neues
Paar und gibt den neuen öffentlichen Eintrag aus. Für das Mandantenportal gelten die
Dateien `portal-dienst-token` und `portal-akteur-privat` und `FIBU_PORTAL_ACTOR_KEY_ID`.

**Datenbankpasswörter** (`managed`, Wartungsfenster). Sie stehen nicht in der
`.env`, sondern in der Ablage `.taxtronik/fibu-geheim/` (`db-superuser-passwort`,
`db-owner-passwort`, `db-app-passwort`; [fibu-Betrieb, Abschnitt 5](fibu-betrieb.md#5-geheimnisse-und-material)).
Neue Werte müssen 32–256 Zeichen aus `A-Z a-z 0-9 - _` haben, sonst startet die
CLI fibu nicht (die Verbindungs-URLs entstehen daraus ohne Kodierung). Die URLs
selbst stehen nirgends von Hand; die CLI baut sie und gibt sie `fibu-migrate`,
`fibu-api` und `fibu-worker` nur als Laufzeitdateien. Neuen Wert ohne Echo und
ohne Kommandozeile in die Datei schreiben (`umask` 077; die CLI setzt 0600 beim
nächsten Aufruf):

```bash
( umask 077; openssl rand -base64 32 | tr -d '=\n' | tr '+/' '-_' >.taxtronik/fibu-geheim/db-owner-passwort )
```

- `db-owner-passwort`, `db-app-passwort`: neuen Wert wie oben schreiben und
  `./taxtronik fibu setup managed` ausführen; `fibu-migrate` gleicht die Rollen
  an, danach starten `fibu-api` und `fibu-worker` mit neuen Laufzeitdateien.
- `db-superuser-passwort`: gilt seit dem ersten Start des Volumes. Zuerst in der
  Datenbank ändern (Wert nur über stdin), dann die Datei schreiben und
  `./taxtronik fibu setup managed`:

  ```bash
  read -rs NEU && printf "ALTER ROLE fibu WITH PASSWORD '%s';\n" "$NEU" | \
    docker exec -i taxtronik-fibu-db psql -X -U fibu -d fibu -v ON_ERROR_STOP=1
  ( umask 077; printf '%s' "$NEU" >.taxtronik/fibu-geheim/db-superuser-passwort ); unset NEU
  ```

## Secret-Box-Schlüssel

Die Secret-Box (`@taxtronik/crypto`) verschlüsselt SMTP-Passwörter, n8n-API-Keys
und -Signatur-Secrets, den IBM-Quantum-Token, Zugangsdaten und Token-Cache
der Smart Mailbox und geheime Variablen wartender Mails. Die vollständige Liste
der Ablageorte steht in `packages/crypto/src/secret-slots.ts`.

Neue Werte werden im Format `v3:<key-id>:<iv>:<tag>:<ct>` gespeichert. Die
Key-ID benennt den verwendeten Schlüssel, ohne etwas über ihn zu verraten. Jeder
Wert ist per gebundenen Zusatzdaten (AAD) an Tenant, Ablageort und Feld
gebunden (`<tenantId>|tenant_setting/mail.smtp|passwordEncrypted`,
`<tenantId>|inbound_mailbox/<id>|secret_enc` usw.): In der Datenbank in einen
anderen Tenant, eine andere Zeile, ein anderes Setting oder Feld kopiert, ist
er nicht mehr entschlüsselbar. Ältere `v1`-/`v2`-Werte bleiben lesbar.

| Variable             | Rolle                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SECRET_BOX_KEY`     | Pflicht. Wurzel, unabhängig von `AUTH_SECRET`. Leitet `v1`-/`v2`-Werte und die Prüfsumme der Audit-Prüf-Checkpoints ab. Entschlüsselt immer mit. Nicht routinemäßig rotieren.                             |
| `SECRET_BOX_KEYRING` | Optionaler Schlüsselbund, kommagetrennt, je mindestens 32 Zeichen, höchstens acht Einträge. Der **erste** Eintrag verschlüsselt neue Werte, alle Einträge entschlüsseln. Leer = die Wurzel verschlüsselt. |

App und Worker müssen jederzeit denselben Schlüsselbund kennen.

### Prüfsumme der Audit-Prüf-Checkpoints

Der HMAC-Schlüssel der Prüf-Checkpoints (`deriveAuditCheckpointMacKey`,
AUDIT-VERIFY-ALERT-001) wird ausschließlich aus der Wurzel abgeleitet. Eine
Rotation über `SECRET_BOX_KEYRING` ändert ihn nicht; bestehende Checkpoints
bleiben gültig. Nur ein Wechsel der Wurzel (`SECRET_BOX_KEY`) macht die
Checkpoints einmalig ungültig: Der nächste Prüflauf
meldet sie als nicht authentisch und prüft ab Genesis. Deshalb Datenschlüssel
immer über den Schlüsselbund rotieren und die Wurzel nur bei Verdacht auf
Kompromittierung wechseln; diesen einmaligen Befund im Betreiberprotokoll
vorab vermerken.

### Rotation der Datenschlüssel ohne Ausfallzeit

1. Full-Backup nach Standardablauf erstellen und verifizieren.
2. Neuen Schlüssel erzeugen (`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`).
3. Neuen Schlüssel **verteilen**: an das Ende von `SECRET_BOX_KEYRING` anhängen
   und `./taxtronik deploy` ausführen. Der bisher aktive Schlüssel bleibt erster
   Eintrag; war der Schlüsselbund leer, ist das der Wert von `SECRET_BOX_KEY`,
   z. B.
   `SECRET_BOX_KEYRING=<bisher aktiver Schlüssel>,<neuer Schlüssel>`. Ab jetzt
   kann jeder Prozess Werte des neuen Schlüssels lesen. Bei nur einem App- und
   einem Worker-Container, die gemeinsam neu starten, kann dieser Schritt
   entfallen.
4. Neuen Schlüssel **aktivieren**: an die erste Stelle setzen
   (`SECRET_BOX_KEYRING=<neuer Schlüssel>,<alte Einträge>`) und erneut
   `./taxtronik deploy`. Neue Werte werden jetzt mit ihm geschrieben.
5. Bestand umstellen, mit derselben `.env` wie App und Worker:

   ```bash
   ./taxtronik werkzeug secret-box-rewrap --dry-run   # prüft und zählt, schreibt nichts
   ./taxtronik werkzeug secret-box-rewrap             # stellt um
   ./taxtronik werkzeug secret-box-rewrap --dry-run   # Erwartung: „aktuell“ = „gesamt“ je Ablageort
   ```

   Das Kommando entschlüsselt jeden gespeicherten Wert und schreibt ihn mit
   unverändertem Klartext als `v3` mit dem aktiven Schlüssel zurück. Es ist
   idempotent und wiederaufnehmbar: Jeder Wert wird einzeln per
   Compare-and-set geschrieben; nach einem Abbruch einfach erneut ausführen.
   Ein zwischenzeitlich in der Anwendung neu gespeicherter Wert wird nie
   überschrieben. Änderungszeitpunkt und -autor der Datensätze bleiben
   unverändert; es entstehen keine Audit-Ereignisse, deshalb die Ausgabe ins
   Betreiberprotokoll übernehmen. Exit-Code `0` = vollständig, `1` = nicht
   entschlüsselbare Werte (Ablageort, Tenant und Zeile stehen in der Ausgabe,
   der Wert bleibt unverändert), `2` = parallel geänderte Werte (erneut
   ausführen). Es läuft im Einmal-Container mit dem Worker-Image und dem Superuser
   `taxtronik`; app und worker nutzen seit S-01 `taxtronik_owner`.

6. Alte Einträge aus `SECRET_BOX_KEYRING` entfernen und `./taxtronik deploy`.
   Die Wurzel bleibt implizit Teil des Schlüsselbunds.
7. SMTP-Testmail, n8n-`taxtronik.ping`, IBM-Status und einen Postfachabruf
   prüfen; `./taxtronik doctor`.

Den alten Schlüssel offline verwahren, solange Backups mit damit
verschlüsselten Werten aufbewahrt werden. Kurzlebige Werte (OAuth-State-Cookie
der Postfachanbindung, fünf Minuten) brauchen keinen Re-Wrap.

### Wechsel der Wurzel

Nur bei Verdacht auf Kompromittierung von `SECRET_BOX_KEY`:

1. Datenschlüssel wie oben rotieren, bis
   `./taxtronik werkzeug secret-box-rewrap --dry-run` je Ablageort „aktuell“ = „gesamt“ meldet. Danach hängt kein gespeicherter
   Wert mehr an der Wurzel (insbesondere keine `v1`-/`v2`-Werte mehr).
2. `SECRET_BOX_KEY` auf den neuen Wert setzen und `./taxtronik deploy`.
3. Der nächste Audit-Prüflauf meldet die Prüf-Checkpoints einmalig als nicht
   authentisch und prüft ab Genesis (AUDIT-VERIFY-ALERT-001). Den Befund mit
   Verweis auf die Rotation im Betreiberprotokoll schließen.

### Erstmaliges Setzen in einer bestehenden Installation

Ohne `SECRET_BOX_KEY` starten App und Worker nicht. Neuinstallationen erzeugen
den Wert selbst; in einer vorhandenen `.env` legt ihn kein Skript an. Ältere
Installationen ohne diesen Wert haben ihre Secrets mit `AUTH_SECRET`
verschlüsselt; `v1`-Werte hängen auch bei gesetztem `SECRET_BOX_KEY` an ihm
(`./taxtronik werkzeug secret-box-rewrap --dry-run` meldet sie als nicht entschlüsselbar).
Lesbar bleiben sie, solange dieser Wert im Schlüsselbund steht:

1. Full-Backup nach Standardablauf erstellen und verifizieren.
2. Zwei neue Schlüssel erzeugen und in einem Schritt eintragen:

   ```bash
   SECRET_BOX_KEY=<neue Wurzel>
   SECRET_BOX_KEYRING=<neuer Datenschlüssel>,<bisherige Einträge>,<aktueller Wert von AUTH_SECRET>
   ```

3. `./taxtronik deploy`, danach `./taxtronik werkzeug secret-box-rewrap`, bis `--dry-run` je
   Ablageort „aktuell“ = „gesamt“ meldet.
4. Den Eintrag mit dem Wert von `AUTH_SECRET` aus `SECRET_BOX_KEYRING` entfernen
   und erneut `./taxtronik deploy`.
5. Der nächste Audit-Prüflauf meldet die Prüf-Checkpoints einmalig als nicht
   authentisch, wie beim Wechsel der Wurzel.

Ist die Wurzel schon gesetzt und nennt `--dry-run` trotzdem nicht entschlüsselbare
Werte, bleibt sie unverändert. Dann genügt
`SECRET_BOX_KEYRING=<aktiver Schlüssel>,<aktueller Wert von AUTH_SECRET>` mit den Schritten
3 und 4; bei leerem Schlüsselbund ist der aktive Schlüssel der Wert von `SECRET_BOX_KEY`.

#### Zusammen mit dem Update setzen

`v0.2.1` läuft auch ohne `SECRET_BOX_KEY`, das nächste Update verlangt ihn. Auf `v0.2.1`
selbst funktioniert der Ablauf oben nicht: Diese Version kennt weder `SECRET_BOX_KEYRING`
noch `./taxtronik werkzeug`. Ein `deploy` mit dem neuen Schlüssel macht dort die gespeicherten
Zugangsdaten (SMTP, n8n, IBM) unlesbar. Deshalb:

1. `./taxtronik backup-full` noch mit `v0.2.1`.
2. Beide Zeilen aus Schritt 2 oben in `.env` eintragen; bisherige Einträge gibt es auf `v0.2.1`
   nicht. Danach dort weder `deploy` noch `backup-full` oder `up` ausführen: Sie erzeugen die
   Container mit den neuen Werten neu. Sonst behalten die laufenden Container bis zum Update
   die alten. Ist es doch passiert, beide Zeilen leeren und `./taxtronik deploy` ausführen.
3. `./taxtronik update`. Der neue Stand liest die alten Werte über den Eintrag mit
   `AUTH_SECRET`.
4. Weiter mit `./taxtronik werkzeug secret-box-rewrap` aus Schritt 3 oben, dann 4 und 5.

Ist das Update schon wegen des fehlenden Schlüssels abgebrochen, bei Punkt 2 beginnen. Das
Datenbank-Backup hat der Lauf vor dem Abbruch angelegt; bis der Schlüssel eingetragen ist,
verweigern auch `backup` und `backup-full` den Dienst. Wer später auf `v0.2.1` zurückgeht,
leert vorher beide Zeilen wieder.

## AUTH_SECRET

`AUTH_SECRET` ist kein normales Rotationsthema. Es schützt Sessions und
TOTP-Seeds. Secret-Box-Werte hängen am getrennten `SECRET_BOX_KEY`. Das
Verfahren steht in
[`../compliance/auth-secret-rotation.md`](../compliance/auth-secret-rotation.md)
und verlangt ein eigenes Wartungsfenster.

Der Portalprozess verschlüsselt mit einem Schlüssel aus seinem `AUTH_SECRET` den
Inhalt von Tax-CMS-Portal-Meldungen mit offenem Ausgang
(`tcms_portal_report.payload_enc`, höchstens rund 24 Stunden). Nach einem Wechsel
werden sie wie abgelaufene behandelt (TCMS-NACHWEIS-001).

`SECRET_BOX_KEY` nie durch bloßes Ändern der `.env` rotieren: Werte, die noch
an der alten Wurzel hängen, wären danach unlesbar. Datenschlüssel werden über
`SECRET_BOX_KEYRING` und `./taxtronik werkzeug secret-box-rewrap` rotiert (Abschnitt
[Secret-Box-Schlüssel](#secret-box-schlüssel)).

## Rollback

Rollback ist nur zulässig, solange der alte Wert gesichert ist und keine
Komponente bereits irreversible Daten mit dem neuen Wert erzeugt hat. Bei
`AUTH_SECRET`, `N8N_ENCRYPTION_KEY`, age-Identities und Backup-Signaturschlüsseln
ist Rollback besonders vorsichtig zu bewerten; bestehende Backups dürfen durch
die Schlüsselrücknahme nicht unprüfbar oder unentschlüsselbar werden.
