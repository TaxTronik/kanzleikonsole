# fibu-Betrieb (Finanzbuchführung)

fibu ist der interne, headless Dienst der Finanzbuchführung (Repository
`TaxTronik/fibu`, [ADR 0016](../adr/0016-fibu-als-eigener-dienst.md), dort ADR
0001). Die Konsole behält Oberflächen, Login, Belege und den Betrieb. Diese
Seite beschreibt den Betrieb aus der Konsole: Betriebsmodi, Netze, Images,
Einrichtung, Geheimnisse, Rotation, Sicherung samt Prüfkette und Siegel, die
Zeitstempel der Siegel durch die Konsole und typische Fehlerbilder. Das Muster ist das
des Tax-CMS ([Tax-CMS-Betrieb](tcms-betrieb.md)); die Abweichungen stehen
jeweils dabei.

> **Stand F5, 2026-12-17.** `fibu-api`, `fibu-worker` und `fibu-migrate`
> entsprechen den Images des fibu-Repositorys (Dockerfile, Stand F5); alle drei
> lesen Geheimnisse nur aus Dateien. **Es gibt noch keinen fibu-Tag** und damit
> keine Release-Digests: `infra/compose/fibu-release.env` bleibt leer, ein
> verwaltetes fibu ist im Release-Kanal nicht startbar (fail closed,
> Abschnitt 3). Im Source-Kanal lassen sich alle drei Images lokal bauen. Ohne
> fibu (`FIBU_DEPLOYMENT` leer oder `disabled`) läuft die Konsole unverändert,
> auch ihr Release. Alle Geheimnisse erreichen die Container als Datei-Secrets
> unter `read_only: true` (Abschnitt 5); kein fibu-Geheimnis steht in der
> `.env`. Der Befund zu Secrets aus `environment` ist gelöst (Abschnitt 12).

## 1. Betriebsmodi

`FIBU_DEPLOYMENT` legt fest, wem der Dienst gehört:

| Modus      | Bedeutung                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `managed`  | Die Konsole betreibt Datenbank, Migrationsschritt, Dienst und Worker selbst (Compose-Profil `fibu`), erzeugt alle Geheimnisse und den Siegel-Schlüsselring. |
| `external` | Ein anderswo betriebenes fibu wird nur angebunden (`https://host[:port]`, ein Dienst-Token, eigenes Schlüsselpaar). TaxTronik startet nichts.               |
| `disabled` | Keine Anbindung. Leer gilt als `disabled`; jeder andere Wert ist ein Fehler.                                                                                |

Zusätzlich zum Betriebsmodus schaltet der Modulschalter `fibu` des Tenants die
Oberflächen frei (Konsole-Anbindung, F5).

## 2. Dienste und Netze (`managed`)

Die Operator-CLI lädt zwei Dateien zusätzlich:

- `infra/compose/docker-compose.fibu-anbindung.yml` bei `managed` und
  `external`: Zugang von app und worker (URL, `kid`, Token und privater
  Schlüssel als Datei),
- `infra/compose/docker-compose.fibu.yml` nur bei `managed`: Dienste, Netze,
  Volume.

Compose interpoliert auch Dienste inaktiver Profile; deshalb kennen die anderen
Modi die fibu-Dateien gar nicht, und im verwalteten Modus bricht jeder
Compose-Aufruf mit `… fehlt - ./taxtronik fibu setup` ab, solange ein
Pflichtwert fehlt. Geheimnisse prüft dabei der Compose-Wrapper (Abschnitt 5),
nicht Compose selbst: Compose interpoliert keinen geheimen Wert.

| Dienst          | Image                                                     | Netze                           | Zweck                                                                                                          |
| --------------- | --------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fibu-db`       | `postgres:18-alpine` (Digest wie die Konsole-Datenbank)   | `fibu-backend`                  | Datenbank `fibu`, Volume `fibu-db-data`, Superuser `fibu`                                                      |
| `fibu-migrate`  | `${TAXTRONIK_IMAGE_PREFIX}/fibu-migrate:<fibu-Version>@…` | `fibu-backend`                  | kurzlebig: `migrate-start.sh` → `/opt/fibu/betrieb/migrate.sh` (Rollen, Migrationen, Prüfung)                  |
| `fibu-api`      | `${TAXTRONIK_IMAGE_PREFIX}/fibu-api:<fibu-Version>@…`     | `fibu-backend`, `fibu-frontend` | Dienst auf Port 3300 (nur intern)                                                                              |
| `fibu-worker`   | `${TAXTRONIK_IMAGE_PREFIX}/fibu-worker:<fibu-Version>@…`  | `fibu-backend`, `fibu-egress`   | Aufträge, Planer, Tagessiegel (HMAC; Zeitstempel holt die Konsole), BillBee, Shop, KI-Lesedienst (AWS Bedrock) |
| `app`, `worker` | unverändert                                               | `daten`, `fibu-frontend`        | sprechen `http://fibu-api:3300` an                                                                             |

- `fibu-backend` und `fibu-frontend` sind `internal: true`
  (`taxtronik-fibu-backend`, `taxtronik-fibu-frontend`): kein Weg ins Internet,
  keine veröffentlichten Ports.
- `fibu-egress` (`taxtronik-fibu-egress`) ist **nicht** intern: Der Worker
  braucht Ausgang zu BillBee, zum Shop und, mit
  eingeschaltetem KI-Lesedienst, zu AWS Bedrock
  (`https://bedrock-mantle.<region>.api.aws`, mit Rolle zusätzlich
  `https://sts.<region>.amazonaws.com`; nur https). Für den Lesedienst lässt
  der Worker selbst nur den Bedrock-Endpunkt der Region zu.
  Außer `fibu-worker` hängt niemand darin. Die Konsole veröffentlicht ihre Ports
  nur an `127.0.0.1`; der Worker erreicht über die Brücke also keinen
  Konsole-Dienst. Dienste, die auf dem Host an `0.0.0.0` lauschen, schützt die
  Host-Firewall (Abschnitt 12).
- Das Mandantenportal erreicht `fibu-api` über ein eigenes Netz (`fibu-portal`).
- fibu erreicht weder die Konsole-Datenbank noch Redis, SeaweedFS, n8n oder die
  App. Jede Verbindung geht von der Konsole zu `fibu-api` (ADR 0016 Nr. 4).
  App und Worker erreichen die fibu-Datenbank nie.
- Reihenfolge: `fibu-db` gesund → `fibu-migrate` erfolgreich beendet →
  `fibu-api` → `fibu-worker`. Sie gilt für `deploy`, `update`,
  `fibu setup managed` und `fibu restore`; nur dort läuft `fibu-migrate`, nachdem
  die CLI den ersten Start geklärt bzw. den Stand gesichert hat (Abschnitt 7).
  `./taxtronik compose restart fibu-db` und `up` von Hand migrieren nie;
  `fibu-api` und `fibu-worker` verbinden sich danach selbst neu.
- Härtung wie bei den übrigen Diensten: `read_only`, `no-new-privileges`,
  `cap_drop: ALL` ohne `cap_add`, `tmpfs` für `/tmp`, Log-Rotation,
  `mem_limit`. `fibu-db` und `fibu-migrate` laufen als UID/GID 70,
  `fibu-worker` als 10002 und `fibu-api` als 10003 (wie in den Images). `fibu-db`
  schreibt keine Statement-Texte ins Log (Rollenpasswörter beim Bootstrap und
  Restore).
- `fibu-worker` hat keinen Port; das Image hat `HEALTHCHECK NONE`. Seit E3
  meldet der Worker alle 30 s ein Lebenszeichen in der fibu-Datenbank und
  erneuert danach die Datei `FIBU_WORKER_LEBENSZEICHEN_PFAD`
  (`/tmp/fibu-worker-lebenszeichen` im tmpfs); der Healthcheck in
  `docker-compose.fibu.yml` prüft ihr Alter (höchstens 120 s), doctor zeigt ihn als
  `FIBU_worker_leben`, und `/staff/admin/jobs` zeigt den Stand aus `GET /v1/health`
  (Feld `worker`). Startfehler (Konfiguration, Laufzeitrolle mit Superuser- oder
  BYPASSRLS-Recht) enden mit Exit 1 und einer Protokollzeile
  `worker_start_fehler`; die restart-Policy startet neu. Nach SIGTERM endet er
  nach dem laufenden Durchlauf (`stop_grace_period` 60 s, danach SIGKILL; ein
  abgebrochener Auftrag läuft nach Ablauf seiner Lease erneut). Die CLI wertet
  deshalb den Laufzustand aus: Nach jedem Erzeugen muss der Worker 15 s ohne
  Neustart laufen (`RestartCount`), doctor meldet Neustarts als `WARN` und
  einen nicht laufenden Worker als `FEHLT`. Kein Dienst wartet in `depends_on`
  auf den Worker.

`scripts/tests/fibu-compose.test.mjs` prüft Netze, Härtung, Umgebung und
Secrets am tatsächlichen Compose-Modell, auch zusammen mit dem Tax-CMS.

## 3. Images und Release

`fibu-api`, `fibu-worker` und `fibu-migrate` baut das fibu-Repository
(CI-Job `images`: Laufprobe bei jedem Lauf, auf Tags `vX.Y.Z` Push nach
`${REGISTRY}/taxtronik/fibu-{api,worker,migrate}`, write-once). Tag ist die
fibu-Version. Compose zieht sie nie selbst (`pull_policy: never`). Stand
2026-12-17 gibt es noch keinen fibu-Tag.

**Release-Kanal (Produktion).** Welche fibu-Version ein Konsole-Stand freigibt,
steht in `infra/compose/fibu-release.env`: `FIBU_RELEASE_VERSION`,
`FIBU_RELEASE_API_DIGEST`, `FIBU_RELEASE_WORKER_DIGEST` und
`FIBU_RELEASE_MIGRATE_DIGEST` genau so, wie sie die Zusammenfassung des
CI-Jobs `images` im fibu-Repository ausgibt. Alle vier gesetzt (drei
verschiedene sha256-Digests) oder alle leer. Solange kein fibu-Tag existiert,
bleiben alle leer. **Fehlt nur der API-Digest, bricht jede Stelle ab**
(Release-Gate, deploy/update, setup, Compose-Guard) mit
`FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert …`:
Worker und Migrationsläufer allein sind kein betreibbares fibu, weil die Konsole
nur die API anspricht. Die CLI liest die Datei nur aus dem Commit,
den das signierte Update-Manifest nennt, nie aus dem Arbeitsbaum:
`UPDATE_PUBLIC_KEY` → Manifest → Commit → Digest. Der Compose-Wrapper verweigert
jeden Aufruf, wenn `FIBU_VERSION` oder ein `FIBU_*_DIGEST_SUFFIX` (wie Compose
sie interpoliert: eine gesetzte Prozessvariable gewinnt vor der `.env`) von den
Pins des verifizierten Last-Good-Commits abweicht. Verankert der Stand kein
fibu-Release, ist `managed` dort nicht betreibbar; `external` und `disabled`
lesen die Pins gar nicht.

**Release-Workflow.** `scripts/release/verify-fibu-pins.sh` zieht jedes
gepinnte Image per Digest aus der Release-Registry und vergleicht das Label
`org.opencontainers.image.version` mit der fibu-Version; fehlende oder falsch
gelabelte Images stoppen den Release vor Build und Push (`release.yml`). Leere
Pins bestehen das Gate ohne Registry-Zugriff: Ein Release der Konsole scheitert
nie an einem fehlenden fibu-Tag (`verify-fibu-pins.test.sh`, Fall 4, prüft die
ausgelieferte Datei). Pins ohne API-Digest weist es ab, ohne die Registry zu
fragen. `${TAXTRONIK_IMAGE_PREFIX}` des Release-Kanals (`<registry>/taxtronik`)
entspricht dem Push-Präfix der fibu-CI.

**Source-Kanal (nur außerhalb Produktion).** `FIBU_VERSION` nennt einen lokal
gebauten Tag ohne Digest-Suffixe, gebaut im fibu-Checkout (alle drei Ziele):
`docker build --target <api|worker|migrate> --build-arg FIBU_VERSION=<tag> -t taxtronik/fibu-<api|worker|migrate>:<tag> .`
Fehlt ein Image, bricht `deploy` vor jeder Migration mit genau diesem Befehl
ab. Die Laufprobe des fibu-Repositorys (`bash image/laufprobe.sh <api> <migrate> <worker>`)
startet die drei Images mit Geheimnissen nur als Dateien.

**deploy, update, rollback.** Wie beim Tax-CMS: Pins des signierten Commits
nur für den laufenden Prozess stagen, Images per Digest ziehen, Label prüfen –
bei `deploy` vor Pflichtbackup und Migration, bei `update` nach Pflichtbackup und
Fast-forward, aber vor jeder Migration und bevor Kanzlei, Portal, Worker und fibu
wechseln. Nach den Konsole-Migrationen startet die CLI `fibu-db`, sichert eine
vorhandene fibu-Datenbank, führt `fibu-migrate` aus (Exit-Code wird ausgewertet) und
erzeugt `fibu-api` und `fibu-worker` neu; erst danach starten app und worker. Wird ein
neuer fibu-Dienst nicht gesund (`fibu-api`) bzw. läuft er nicht stabil (`fibu-worker`),
starten die Last-Good-Images aus `.env` wieder, und der Ablauf bricht ab. Der
Rückfall versucht immer beide Dienste und nennt jeden, der nicht hochkommt.
Scheitert schon das neue `fibu-api`, wechselt der laufende `fibu-worker` nicht auf
die neue Version.
`update` sichert fibu im Pflichtbackup vor jeder Code-Änderung. Rollback
migriert nie und verweigert ein Ziel ohne `docker-compose.fibu.yml`.

Token- und Schlüsselliste nennen seit dem Vertragsstand mit Aufrufern je Eintrag den
Aufrufer; ältere `fibu-api`-Images lesen nur die Form ohne. Die CLI stellt die Listen
vor dem Start von `fibu-api` um, vorwärts wie beim `rollback`, mit denselben Regeln wie
beim Tax-CMS
([Listen mit und ohne Aufrufer](tcms-betrieb.md#3-images-und-release)).

**Schnittstelle zu den Images** (fibu-Repository, `Dockerfile`,
`image/migrate-start.sh`, `apps/api/README.md`, `apps/worker/src/konfiguration.ts`;
Stand F5):

| Image          | Nutzer      | Start und Erwartung                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fibu-migrate` | 70:70       | `ENTRYPOINT /opt/fibu/migrate-start.sh`: liest `FIBU_DB_SUPERUSER_URL_DATEI`, `FIBU_DB_OWNER_URL_DATEI`, `FIBU_DB_OWNER_PASSWORD_DATEI`, `FIBU_DB_APP_PASSWORD_DATEI` (reguläre Datei ≤ 64 KiB, Leerraum am Rand entfernt, keine Steuerzeichen, sonst Exit 64) und startet `/opt/fibu/betrieb/migrate.sh` (`dienst.conf`, Rollendatei, Migrationen unter `/opt/fibu`); psql, kein Node; ohne Argumente, Exit ≠ 0 bei Fehler; Root-Dateisystem schreibgeschützt                                 |
| `fibu-api`     | 10003:10003 | `CMD node --enable-source-maps /app/api/dist/server.mjs`, Port 3300, Image-Umgebung nur `NODE_ENV`/`HOST`/`PORT`; liest `FIBU_SERVICE_TOKENS_DATEI`, `FIBU_ACTOR_PUBLIC_KEYS_DATEI`, `DATABASE_URL_DATEI` (Rolle `fibu_app`); `HOST`, `PORT`, `FIBU_LOG_LEVEL` normale Variablen; `HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 CMD ["node","/app/healthcheck.mjs"]`; Root-Dateisystem schreibgeschützt (tmpfs `/tmp`)                                               |
| `fibu-worker`  | 10002:10002 | `node /app/dist/worker.mjs`, ohne openssl (seit E13), kein Port, `HEALTHCHECK NONE`; schreibt nur nach `/tmp` (tmpfs); liest `DATABASE_URL_DATEI`, übrige Variablen genau nach `apps/worker/src/konfiguration.ts` (Abschnitt 9)                                                                                                                                                                                                                                                                |
| alle           | –           | Label `org.opencontainers.image.version=<fibu-Version>`. **Geheimnisse nur als Dateien:** Steht `DATABASE_URL`, `FIBU_DB_SUPERUSER_URL`, `FIBU_DB_OWNER_URL`, `FIBU_DB_OWNER_PASSWORD`, `FIBU_DB_APP_PASSWORD`, `FIBU_SERVICE_TOKENS` oder `FIBU_ACTOR_PUBLIC_KEYS` in der Umgebung – auch leer –, bricht der Start ab. Dateiinhalte unter `/run/secrets` ohne abschließenden Zeilenumbruch; `FIBU_DB_SSLROOTCERT` (Pfad) bleibt eine normale Variable und wird im internen Netz nicht gesetzt |

## 4. Einrichtung und Prüfung

```bash
./taxtronik fibu setup managed
./taxtronik fibu setup external          # fragt URL und Dienst-Token (verdeckt)
./taxtronik fibu setup disabled
./taxtronik fibu status                  # Modus, Container, Netze, kids, Siegel – ohne Werte
./taxtronik fibu material                # hinterlegtes Material (Name, Kennung)
./taxtronik doctor                       # enthält die fibu-Prüfungen
```

**managed.** Einen Zeitstempeldienst richtet `setup` für fibu nicht ein (E13):
Die Konsole stempelt die Tagessiegel mit der TSA aus ihren Einstellungen
(Abschnitt 10); die früheren Optionen `--tsa-url`, `--tsa-ca` und `--tsa-kette`
weist `setup` mit Hinweis ab. `setup` erzeugt fehlende Geheimnisse und lässt
vorhandene unverändert: drei getrennte Datenbankpasswörter (verschieden auch von
denen der Konsole und des Tax-CMS), je Aufrufer ein Dienst-Token und ein eigenes
Ed25519-Schlüsselpaar (`kk-<Datum>-<Fingerabdruck>`, Formate wie beim Tax-CMS)
und **einmal** den Siegel-Schlüsselring (Abschnitt 5). Auf einer installierten
Instanz startet `setup` danach `fibu-db`, den Migrationsschritt, `fibu-api`
und `fibu-worker` und erzeugt app und worker neu; sonst übernimmt
`./taxtronik deploy` den Start (`--no-start` erzwingt das). Im Release-Kanal
setzt `setup` die Image-Werte aus den Pins des installierten Stands. Der Wechsel
`managed` → `external` geht nur über `disable`; beim Wechsel `external` →
`managed` entsteht ein neues Dienst-Token.

**Zugang je Aufrufer.** Kanzlei (app und worker) und Mandantenportal haben je einen
eigenen Zugang. Mit dem des Portals bestätigt ein Prozess nur Mandanten (`MANDANT`),
mit dem der Kanzlei `KANZLEI`, `PRUEFER` und `SYSTEM`; `GET /v1/health` steht nur der
Kanzlei offen. `fibu-api` liest `kanzlei:<token>,portal:<token>` und
`kanzlei:<kid>:KANZLEI+PRUEFER+SYSTEM=<SPKI>,portal:<kid>:MANDANT=<SPKI>`. Einen
fehlenden Zugang des Portals erzeugen `setup managed`, `deploy`, `update` und
`./taxtronik doctor --fix`; einen ungültigen ersetzen sie nicht. Ablage: Abschnitt 5.

**external.** `setup` verlangt `https://host[:port]` ohne Pfad und ohne
Zugangsdaten und ein Dienst-Token, fragt nach einem eigenen für das Mandantenportal
(leer: hier erzeugt) und erzeugt bei Bedarf beide Schlüsselpaare. Danach nennt es wie
`deploy` und `update` die Einträge beider Aufrufer für die Betreiber des externen fibu:
die öffentlichen Schlüssel im Wortlaut, von den Tokens nur Aufrufer und Ablageort. Bis
der Zugang des Portals dort hinterlegt ist, weist fibu nur das Portal ab. Ersetzt `setup` ein
vorhandenes Paar, weil die Kennung (`FIBU_ACTOR_KEY_ID`) fehlt oder ungültig
ist, warnt es: Der bisher hinterlegte öffentliche Schlüssel gilt dann nicht mehr.

**deploy/update** schreiben einen fehlenden Modus als `disabled` fest und
fragen nie nach; `managed` erhält fehlende Geheimnisse, nie eine stille
Rotation. Bei `external` legen sie kein Schlüsselpaar an und ersetzen keines:
Fehlt der private Schlüssel oder seine Kennung, brechen sie vor Migration und
Start ab. Das Initialsetup fragt (noch) nicht nach fibu.

**doctor** prüft je Modus, ohne Werte auszugeben:

- alle Modi: gültiger Modus; kein fibu-Geheimnis als Wert in der `.env`
  (Altstand); `disabled` ohne Zugangsreste,
- `managed`: Datenbankpasswörter (vorhanden, verschieden von allen anderen
  Rollen), Form der Listen, je Aufrufer Token (Format, gelistet, nicht gleich dem
  Tax-CMS-Token) und Schlüssel (mit den richtigen Akteursarten gelistet, passend zum
  privaten, nicht gleich dem Tax-CMS-Schlüssel), Material (Ring Pflicht, Formate, Shop-URL nur mit
  Zertifikat, Schlüssel und HMAC-Datei), Image-Werte je Kanal; im laufenden Betrieb Container, Exit-Code von
  `fibu-migrate`, `internal` der Netze, `fibu-db` nur im Backend, `fibu-api`
  nicht im Ausgangsnetz, `fibu-worker` nicht im Frontend, app/worker weder im
  Backend noch im Ausgangsnetz, Datenbank `fibu` vorhanden und mit Schema
  (`FEHLT` sonst; der Healthcheck von `fibu-db` bemerkt das nicht), keine
  offene Wiederherstellung (`FEHLT FIBU_RESTORE`, Abschnitt 7), Schlüssel-IDs
  aller Siegel im Ring (`FEHLT` sonst), Siegel ohne Zeitstempel älter als 36 h
  (`WARN`), Zeitplan und Alter der letzten Sicherung, Laufzeitdateien
  (Abschnitt 5),
- Vertragsstand (`FIBU_VERTRAG`): gleich → `OK`, sonst `WARN` mit der älteren
  Seite, die zu aktualisieren ist. Bei `managed` aus der Ausgabe des Healthchecks
  von `fibu-api`, bei `external` aus der Antwort von `GET /v1/health`; dieselbe
  Angabe zeigt `fibu status`,
- `external`: `https`-URL, Token- und Schlüsselformat, Laufzeitdateien,
  `GET /v1/health` mit Token (Token nur über stdin an `curl --config -`).

## 5. Geheimnisse und Material

**Wo sie liegen.** Kein fibu-Geheimnis steht in der `.env` (Compose liest sie
als Umgebung). Die Ablage ist `.taxtronik/fibu-geheim/` im Checkout
(Verzeichnis `0700`, Dateien `0600`, Eigentümer = Operator; die CLI härtet bei
jedem Aufruf nach und verweigert Symlinks und Unterverzeichnisse). Sie ist die
einzige Quelle der Werte und gehört ins Full-Backup (Abschnitt 7):

| Datei                                     | Inhalt                                                                |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `db-superuser-passwort`                   | Passwort des Superusers `fibu` (gilt ab dem ersten Start des Volumes) |
| `db-owner-passwort`                       | Passwort von `fibu_owner`                                             |
| `db-app-passwort`                         | Passwort der Laufzeitrolle `fibu_app`                                 |
| `dienst-token`                            | Dienst-Token der Konsole (`FIBU_SERVICE_TOKEN`)                       |
| `dienst-tokens`                           | Token-Liste des Dienstes (`FIBU_SERVICE_TOKENS`, managed)             |
| `akteur-privat`                           | privater Ed25519-Schlüssel der Konsole (PKCS#8-DER, base64)           |
| `akteur-oeffentlich`                      | Schlüsselliste des Dienstes (`FIBU_ACTOR_PUBLIC_KEYS`, managed)       |
| `portal-dienst-token`                     | Dienst-Token des Mandantenportals (`FIBU_PORTAL_SERVICE_TOKEN`)       |
| `portal-akteur-privat`                    | privater Schlüssel des Portals (`FIBU_PORTAL_ACTOR_PRIVATE_KEY`)      |
| `…dienst-token-neu`, `…akteur-privat-neu` | nur während einer Rotation bis zur Umstellung, je Aufrufer            |

Die `kid` (`FIBU_ACTOR_KEY_ID`, `FIBU_PORTAL_ACTOR_KEY_ID`, `…_NEXT`) ist nicht geheim und bleibt in der
`.env`. Mehrzeiliges Material liegt in derselben Ablage:

| Material                | Datei                        | Pflicht      | Inhalt (Format wie der Worker)                                                                                                                           |
| ----------------------- | ---------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `siegel-schluesselring` | `siegel-schluesselring.json` | managed      | `{"aktiv": "<id>", "schluessel": {"<id>": "<Base64, ≥ 32 Byte>"}}`                                                                                       |
| `billbee-zugaenge`      | `billbee-zugaenge.json`      | –            | Version 1, je Mandant `apiKey`, `username`, `apiPassword`, `abrufAb`                                                                                     |
| `shop-client-cert`      | `shop-client.crt`            | mit Shop-URL | mTLS-Client-Zertifikat (PEM)                                                                                                                             |
| `shop-client-key`       | `shop-client.key`            | mit Shop-URL | unverschlüsselter privater Schlüssel (PEM)                                                                                                               |
| `shop-server-ca`        | `shop-server-ca.pem`         | –            | gepinnte Server-CA (PEM)                                                                                                                                 |
| `shop-hmac-keys`        | `shop-hmac-keys`             | mit Shop-URL | Zeilen `kid:hex` (≥ 32 Byte, eindeutig), neuester zuerst                                                                                                 |
| `bedrock-zugang`        | `bedrock-zugang`             | –            | Zugangsschlüssel für AWS Bedrock im Format der Credentials-Datei der AWS-CLI: `aws_access_key_id`, `aws_secret_access_key`, optional `aws_session_token` |

`./taxtronik fibu material <name> <datei>` prüft Format und Größe (≤ 64 KiB)
und legt die Datei atomar ab; `--entfernen` gilt nur für optionales Material.
Den Ring legt nur `setup` bzw. `rotate-siegel` an; ein vorhandener Ring wird
nie ersetzt.

**KI-Lesedienst über AWS Bedrock** (fibu `FIBU-AI-READER-001`, Entscheidung
vom 18.12.2026). Er liest Angaben aus Fotos und einfachen PDFs im
taxone-Eingang und trägt sie als Vorschlag ein. An ist er nur mit vollständiger
Konfiguration. Der Compose-Wrapper setzt dann `FIBU_LESEDIENST=an` für
`fibu-api` und `fibu-worker`, sonst `aus`, und meldet den Grund (auch
`status` und `doctor`). Einrichten:

1. Im AWS-Konto Claude in Amazon Bedrock in einer Region der Geografie EU
   nutzen (Standard `eu-central-1`) und den Zugriff auf das gewünschte Modell
   freischalten.
2. Einen IAM-Benutzer mit `bedrock-mantle:CreateInference` nur auf diesem
   Modell anlegen, oder einen Benutzer, der nur eine solche Rolle übernehmen
   darf (`sts:AssumeRole`). Dazu die Zugangsschlüssel als Datei im Format der
   AWS-CLI hinterlegen: `./taxtronik fibu material bedrock-zugang <datei>`.
3. In der `.env` `FIBU_BEDROCK_MODELL` setzen (Modell-ID mit `anthropic.`,
   etwa `anthropic.claude-opus-5-5`). Optional kommen `FIBU_BEDROCK_REGION`,
   `FIBU_BEDROCK_ROLLE_ARN` und `FIBU_BEDROCK_ZEITLIMIT_MS` dazu.
4. `./taxtronik deploy` bzw. `./taxtronik fibu setup managed`. `status`
   zeigt danach `Lesedienst : an`; der Worker schreibt beim Start
   `lesedienst_stand`.

`FIBU_LESEDIENST=aus` in der `.env` schaltet ihn je Instanz ab, auch mit
vollständiger Konfiguration. Mit eingeschaltetem Lesedienst hält fibu die Bytes
vorgemerkter Belege bis zum Lesen, höchstens 7 Tage, in der fibu-Datenbank
(`fibu_lesedienst_puffer`, fibu ADR 0001 §3.4, Nachtrag vom 18.12.2026). Sie liegen damit
auch in jeder fibu-Sicherung aus dieser Zeit (Abschnitt 7) und bleiben dort so lange wie
die Sicherung. Was hinausgeht und welche Fachfragen offen sind,
steht in der Regel `FIBU-AI-READER-001` im fibu-Repository. Fremde PDFs prüft
der Worker vor dem Senden in einem eigenen Thread mit bis zu 512 MB; mit
eingeschaltetem Lesedienst `FIBU_WORKER_MEM_LIMIT` auf mindestens `1g`
setzen (Abschnitt 12).

**Altstand (F5, Werte in der `.env`).** Steht ein fibu-Geheimnis als Wert in
der `.env`, ruft der Compose-Wrapper Compose nicht auf
(`… steht als Wert in .env (Altstand); ./taxtronik fibu setup … uebernimmt ihn`),
und doctor meldet `FEHLT`. `./taxtronik fibu setup managed|external`,
`deploy` und `update` übernehmen die Werte unverändert in die Ablage und
entfernen die Zeilen. Die Werte hat die CLI selbst erzeugt oder abgefragt; sie
von Hand umzukopieren wäre fehleranfälliger als die Übernahme. Steht derselbe
Schlüssel mit anderem Wert schon in der Ablage, bricht die Übernahme ab, ohne
etwas zu ändern (nicht raten).

**Wie sie in die Container kommen.** Compose-Secrets mit Quelle `file`: Compose
bindet die Datei nur lesend unter `/run/secrets/…` ein. Das geht mit
`read_only: true`, das an allen Diensten bleibt (`fibu-db`, `fibu-migrate`,
`fibu-api`, `fibu-worker`, `app`, `worker`). Secrets mit Quelle
`environment` kopiert Compose dagegen in den Container und verweigert das bei
schreibgeschützten Diensten; die Umgebung eines Containers nennt nur Pfade
(`*_DATEI` bzw. `*_FILE`). Die eingebundenen Dateien liegen unter
`.taxtronik/fibu-laufzeit/` (Laufzeitdateien):

- Verzeichnis `0700`, Eigentümer root; je Datei Modus `0400`, Eigentümer und
  Gruppe = UID/GID des lesenden Dienstes. Compose wertet `uid`, `gid` und
  `mode` an Secrets außerhalb von Swarm nicht aus; die Rechte stehen deshalb
  an der Datei selbst.
- Eine Datei je lesendem Dienst, auch wenn zwei Dienste denselben Wert lesen
  (`fibu-api.db-url` und `fibu-worker.db-url`); nie `0444`.
- Die Verbindungen (`postgresql://<rolle>:<passwort>@fibu-db:5432/fibu`)
  baut die CLI aus den Passwörtern der Ablage. Vorher prüft sie jedes Passwort
  gegen ein strenges Muster (32–256 Zeichen aus `A-Z a-z 0-9 - _`, wie `setup`
  sie erzeugt): Kein Zeichen kann Host, Datenbank oder Parameter der URL
  verändern.
- Fehlendes optionales Material liegt als leere Datei bereit, und die
  Pfadvariable des Workers bleibt leer (Merker `FIBU_MIT_*`, nur für den
  einen Aufruf); er plant dann keinen Abruf. Fehlte eine Datei ganz, legte
  Docker an ihrer Stelle ein Verzeichnis an.
- `fibu-migrate.superuser-url` und `.owner-url` sind nur gefüllt, solange die CLI
  den Migrationsschritt startet. Sie leert sie auch nach einem Fehlstart (z. B. Image
  fehlt), Strg-C oder `kill`; nach `kill -9` oder Stromausfall erst der nächste
  Compose-Aufruf der CLI (doctor: `FIBU_LAUFZEIT … ist veraltet`). Von Hand gestartet
  endet `fibu-migrate` mit `…_DATEI: Datei ist leer` und ändert nichts.

| Laufzeitdatei                                                                                         | liest                       | UID/GID |
| ----------------------------------------------------------------------------------------------------- | --------------------------- | ------- |
| `fibu-db.superuser-passwort`                                                                          | `fibu-db`                   | 70      |
| `fibu-migrate.superuser-url`, `.owner-url`, `.owner-passwort`, `.app-passwort`                        | `fibu-migrate`              | 70      |
| `fibu-api.db-url`, `.dienst-tokens`, `.akteur-schluessel` (nur öffentliche Schlüssel)                 | `fibu-api`                  | 10003   |
| `fibu-worker.db-url`, `.siegel-schluesselring`, `.billbee-zugaenge`, `.shop-…` (4), `.bedrock-zugang` | `fibu-worker`               | 10002   |
| `konsole.dienst-token`, `konsole.akteur-schluessel`                                                   | `app`, `worker` (USER node) | 1000    |
| `portal.dienst-token`, `portal.akteur-schluessel`                                                     | `portal` (USER node)        | 1000    |

`external` braucht nur die Dateien `konsole.*` und `portal.*`, `disabled` keine. app und
worker binden die des Portals nicht ein und umgekehrt.

**Wer sie schreibt.** Der Compose-Wrapper stellt die Laufzeitdateien vor jedem
Aufruf mit fibu-Dateien bereit (`fibu_laufzeit_bereitstellen`, in einer
Subshell); eine Stand-Datei `.taxtronik.fibu-laufzeit-stand` (Fingerabdruck
der Inhalte und Kennung des Verzeichnisses, `0600`) erspart unveränderte Läufe,
jede Änderung der Ablage und jedes Anlegen oder Löschen im
Laufzeitverzeichnis stellt neu bereit, `./taxtronik fibu setup` erzwingt es.
Immer nur ein Aufruf zugleich fasst die Dateien an (Sperre auf `.taxtronik/`);
ein zweiter, auch `logs` oder `ps`, wartet kurz, höchstens zwei Minuten.
`./taxtronik fibu disable` löscht sie unter derselben Sperre; ein Aufruf, der
vorher begann, legt sie nicht wieder an, sondern endet mit `fibu wurde inzwischen
abgeschaltet`.
Lassen sie sich nicht schreiben (Platte voll), endet jeder Aufruf, der etwas startet,
bevor Compose läuft. `./taxtronik ps`, `logs`, `top`, `images`, `port`, `stats` und `stop`
sowie `compose kill` warnen nur und laufen weiter; sie brauchen die Dateien nicht. So
lässt sich auch dann nachsehen und stoppen; gestartet wird erst wieder, wenn Platz ist.
Läuft die CLI als root, schreibt sie direkt. Läuft sie als Betreiber ohne
root (Mitglied der Gruppe `docker`), schreibt ein kurzlebiger Hilfscontainer:
das digest-gepinnte PostgreSQL-Image der Konsole aus `docker-compose.yml` (auf
jedem Host vorhanden, kein weiteres Image), `--network none`, `--read-only`,
`--cap-drop ALL` plus nur `CHOWN`, `DAC_OVERRIDE`, `FOWNER` (lesen für doctor:
nur `DAC_READ_SEARCH`, Mount nur lesend), `no-new-privileges`. Die Inhalte gehen
als tar über stdin, nie in eine Kommandozeile; das neue Verzeichnis entsteht
neben dem alten und ersetzt es danach. Ohne root ist ohnehin nur über Docker
(root-gleich) ein `chown` auf fremde UIDs möglich; `sudo` setzt die CLI nicht
voraus.

Die Superuser-Verbindung erhält nur `fibu-migrate`, das Superuser-Passwort nur
`fibu-db`; `fibu-api` und `fibu-worker` kennen nur die Laufzeitrolle
`fibu_app`. Sicherung, Wiederherstellung, Rollenangleich und doctor nutzen
keine dieser Verbindungen: Sie arbeiten im Container `fibu-db` über den lokalen
Socket (`docker exec … psql/pg_dump/pg_restore -U fibu`), Rollenpasswörter nur
als SQL-Literal über stdin.

**doctor** prüft im laufenden Betrieb (managed und external) die
Laufzeitdateien: Verzeichnis root `0700`, je Datei vorhanden, Eigentümer und
Gruppe des Dienstes, Modus `0400`, Inhalt wie aus der Ablage (Vergleich über
SHA-256, nie ein Wert in der Ausgabe), keine fremden Einträge.

**Siegel-Schlüsselring.** Jedes Tagessiegel trägt die ID des Schlüssels, mit
dem es gebildet wurde; ohne diesen Schlüssel ist es nicht mehr prüfbar. Darum:

- Der Ring entsteht genau einmal (`setup`, `deploy`/`update` bei fehlendem
  Ring auf einer Installation **ohne** fibu-Daten): 32 Zufallsbyte in node,
  nur über stdout in die Datei.
- Fehlt der Ring, während es fibu-Daten gibt (Container `fibu-db` oder Volume
  `fibu-db-data`, auch ein von Hand angelegtes), bricht jeder Lauf ab: Der Ring
  gehört aus dem Full-Backup zurück. Ein neuer Ring ohne den alten nur bewusst:
  `./taxtronik fibu rotate-siegel --neuer-ring --confirm ALTE_SIEGEL_NICHT_PRUEFBAR`
  (Siegel mit fehlenden IDs meldet doctor danach als `FEHLT`).
- Ein ungültiger Ring wird nie ersetzt; die CLI bricht ab.

## 6. Rotation

```bash
./taxtronik fibu rotate-token     # Dienst-Token, überlappend
./taxtronik fibu rotate-key       # Akteursschlüssel, alter Eintrag ≥ 300 s nach dem Umstellen
./taxtronik fibu rotate-token --aufrufer portal   # Zugang des Mandantenportals, ebenso rotate-key
./taxtronik fibu rotate-siegel    # neuer Siegel-Schlüssel, alte bleiben
./taxtronik fibu status           # Phase einer unterbrochenen Rotation
```

**Token und Akteursschlüssel** wie beim Tax-CMS, je Aufrufer: neuen Eintrag an die Liste des
Dienstes hängen → `fibu-api` neu (akzeptiert alt und neu) → app/worker bzw. das Portal umstellen
und neu starten → warten (Schlüssel ≥ 300 s, weil Bestätigungen bis zu 120 s
leben) → alten Eintrag entfernen → `fibu-api` neu. Zustand in
`.taxtronik.fibu-rotation` (`0600`, nur Art, Aufrufer, Phase, `kid` bzw. `tok:`-Kennung,
Zeitpunkte); ein erneuter Aufruf setzt an der gespeicherten Phase fort, ohne
neue Geheimnisse und ohne die Wartezeit zu verkürzen. Eine zweite Rotation
startet erst nach Abschluss der laufenden. Alle Werte (auch die neuen bis zur
Umstellung, `…-neu`) schreibt die Rotation in
die Ablage; der Compose-Wrapper stellt vor jedem Neustart die geänderten
Laufzeitdateien bereit, und `--force-recreate` bindet sie neu ein.

**Siegel-Schlüssel.** `rotate-siegel` hängt einen neuen Schlüssel an, setzt
`aktiv` auf ihn und erzeugt `fibu-worker` neu; kein alter Schlüssel verlässt
den Ring. Neue Siegel tragen die neue ID, ältere bleiben mit ihrer prüfbar.
Scheitert der Neustart, ist der Ring trotzdem gespeichert: nicht wiederholen,
sondern `./taxtronik compose --profile fibu up -d --force-recreate fibu-worker`.
Empfehlung: jährlich und sofort bei Verdacht auf Offenlegung; nach jeder
Rotation ein Full-Backup (Abschnitt 7).

**BillBee, Shop, Bedrock.** Neues Material mit
`./taxtronik fibu material <name> <datei>` ablegen; ein laufender
`fibu-worker` wird neu erzeugt. Einen Wechsel der TSA nimmt die Konsole vor
(Einstellungen, Abschnitt 10); gespeicherte Zeitstempel bleiben gültig, ihre
Prüfung braucht die Wurzel der damaligen TSA – deshalb aufbewahren (Tresor).
Datenbankpasswörter
und ein externes fibu: [Secret-Rotation](secret-rotation.md#fibu).

## 7. Backup und Restore (Prüfkette und Siegel)

**Was wohin gehört.** Die Prüfkette (Ereignisse, Tagessiegel,
RFC-3161-Zeitstempel) liegt in der fibu-Datenbank und damit im Dump. Die
HMAC-Schlüssel der Siegel liegen nur im Ring unter `.taxtronik/fibu-geheim/`,
nie im Dump. Eine Wiederherstellung braucht beides vom **selben**
Sicherungszeitpunkt (oder einen jüngeren Ring: er enthält alle älteren
Schlüssel).

**Sicherung.** Wie beim Tax-CMS: `pg_dump --format=custom` im Container
`fibu-db`, Datei `fibu-db-<Zeit>-<Suffix>.dump` (`0600`) mit `.sha256` unter
`backups/`, Upload beider Dateien in den Bucket `backups` (`fibudump/JJJJ/MM/TT/`,
90-Tage-Lifecycle). Anlässe: `./taxtronik backup`, Update-Pflichtbackup, vor
jedem `fibu-migrate` mit vorhandenem Schema, `./taxtronik fibu backup` und
**täglich** per Host-Cron (01:45 Host-Zeit, nach Haupt- und TCMS-Dump; eigener
Block `taxtronik fibu-backup` in der crontab, `FIBU_BACKUP_SCHEDULE=off` für
eigene Planung, `FIBU_BACKUP_KEEP` lokale Läufe in `backups/fibu-zeitplan/`).
Der fibu-Dump entsteht zuerst lokal. Scheitert danach der Upload, endet der
Lauf mit Fehler und ohne neuen Sicherungsstempel; der Dump bleibt. Das gilt auch
für `./taxtronik backup`: Ohne Object Store legt es alle Dumps lokal ab. `update`
und `deploy` brechen ohne ihn vor dem fibu-Dump ab: dann `fibu backup`. Der
Zeitplan räumt überzählige Dumps und Reste abgebrochener Läufe weg, bevor er die Datenbank
braucht (auf einer gemeinsamen vollen Platte antwortet PostgreSQL erst, wenn wieder
Platz ist), und nach dem neuen Dump noch einmal. Die `FIBU_BACKUP_KEEP`
neuesten mit Prüfsumme bleiben immer, auch wenn der neue Dump scheitert: Ist die
Ablage schon mit ihnen voll, Platz schaffen oder `FIBU_BACKUP_KEEP` senken. Eine
Datenbank ohne Schema wird nie gesichert: vor dem ersten Start entfällt der Lauf,
sonst ist er ein Fehler. Dasselbe gilt für ein fehlendes Volume: Gibt es einen
Sicherungsstempel, einen Dump oder den Beleg eines Full-Backups mit fibu-Dump, sind
die Bücher verloren gegangen, und der Lauf endet mit Fehler (unten, „Erster Start“).
`./taxtronik backup-full` prüft zuerst die fibu-Datenbank: Antwortet sie nicht oder
fehlt sie trotz früherer Sicherungen, endet es, bevor ein Dienst stoppt. Danach
stoppt es `fibu-worker` und `fibu-api` mit App, Worker und n8n, legt den fibu-Dump in das verschlüsselte Archiv und nimmt
`.taxtronik/fibu-geheim/` (Ring, Zugänge), den Sicherungsstempel
`.taxtronik.fibu-backup-stamp` sowie einen laufenden Rotationszustand mit. Gibt es
noch keinen Stempel, weil nie eine fibu-Sicherung lief, schreibt es ihn nur ins
Archiv; doctor warnt auf diesem Host weiter. Dass ein fibu-Dump im Archiv steckt, hält
der Host in `.taxtronik/fibu-geheim/full-backup-beleg` fest (Pfad des Full-Backups,
kein Geheimnis). Full-Backups einer früheren Version hinterließen ihn nicht; er entsteht mit
dem nächsten. Vor dem ersten Start von fibu läuft es ohne fibu-Dump durch; fibu
bleibt dann gestoppt.
Seit die fibu-Geheimnisse nicht mehr in der `.env` stehen, enthält die Ablage
auch Datenbankpasswörter, Tokens und Schlüssel: ohne sie ist ein wiederhergestelltes fibu nicht startbar. Die Laufzeitdateien
(`.taxtronik/fibu-laufzeit/`, root) sind abgeleitet und gehören nicht ins
Archiv; die CLI stellt sie neu bereit. Zusätzlich gehören der Ring und die
Wurzeln der genutzten TSAs in den Tresor außerhalb von TaxTronik. doctor warnt nach 26 h ohne Sicherung.

**Wiederherstellung.**

```bash
./taxtronik fibu restore --file backups/fibu-db-<Zeit>.dump \
  --confirm-overwrite RESTORE_FIBU_DATABASE
```

1. Argumente, Bestätigung und die `.sha256` (Pflicht, genau eine Zeile für
   genau diesen Dump) werden vor jeder Wirkung geprüft; ebenso, dass ein
   gültiger Ring vorhanden ist und die drei Datenbankpasswörter vorhanden und
   gültig sind (Abschnitt 5). Im Release-Kanal gelten nur die Images des
   signierten Stands. Fehlt `.taxtronik.state` (neuer Host, auf dem `deploy`
   noch nicht durchlief), löst der Befehl den Release-Vertrag wie `deploy` auf;
   der Checkout muss dazu auf dem Release-Commit stehen. Fehlende fibu-Images
   bezieht er per Digest; sind alle vorhanden, braucht er keine Registry.
2. `fibu-worker`, `fibu-api` und ein liegengebliebenes `fibu-migrate` werden
   gestoppt und `fibu-db` gestartet. Enthält der Dump keine fibu-Tabellen, endet
   der Restore hier; die Datenbank bleibt unverändert. Dann wird der bisherige Stand nach
   `backups/fibu-pre-restore/` gesichert. Fehlt die Datenbank `fibu` oder ist sie
   leer, entfällt die Sicherung. Scheitert sie, endet der Restore mit dem
   unveränderten bisherigen Stand, gleich aus welchem Grund: Ablage voll oder
   nicht beschreibbar, `fibu-db` neu gestartet, Zugriff verweigert, Datenbank
   beschädigt. Die Ursache steht in der Ausgabe darüber; beheben und
   wiederholen. Nur wenn `pg_dump` die Datenbank auch dann nicht lesen kann
   (etwa `invalid page in block …`):
   `--confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT` anhängen. Sie wird
   dann nicht gelöscht, sondern bleibt als `fibu_ungesichert_<Zeit>` in
   `fibu-db`. Stürzt der Server beim Lesen der beschädigten Datenbank ab, wartet
   der bestätigte Restore bis zu zwei Minuten, bis er wieder antwortet.
3. Rollen `fibu_owner`/`fibu_app` aus der Ablage angleichen (Werte nur als
   SQL-Literal über stdin an `psql` im Container `fibu-db`, lokaler Socket,
   keine Verbindungs-URL) und den Dump in einer Transaktion in eine neue
   Datenbank `fibu_restore_neu` einspielen. Das braucht vorübergehend Platz für
   beide Datenbanken und die Sicherung.
4. Prüfung in der neuen Datenbank: fibu-Tabellen vorhanden, und
   (**Siegel-Gate**) jede Schlüssel-ID der Siegel steht im Ring; sonst hingen
   neue Siegel an einer nicht prüfbaren Kette. Fehlt eine ID, den Ring
   desselben Zeitpunkts aus dem Full-Backup nach `.taxtronik/fibu-geheim/` legen
   und den Restore wiederholen. Nur wenn dieser Ring endgültig verloren ist:
   `--confirm-siegel-unpruefbar ALTE_SIEGEL_NICHT_PRUEFBAR` anhängen; die
   betroffenen Siegel bleiben unprüfbar, doctor meldet sie als `FEHLT`.
5. Beide Datenbanken werden in einer Transaktion umbenannt: Die bisherige heißt
   danach `fibu_vor_restore_<Zeit>`, die neue `fibu`.
6. `fibu-migrate` stellt Rechte, ausstehende Migrationen und die Prüfung der
   Laufzeitrolle her (Verbindungen als Dateien, Abschnitt 5), und die Siegel
   werden noch einmal abgefragt. Damit gilt der neue Stand, der Merker (siehe
   „Abbruch“) fällt weg. Erst danach starten `fibu-api` und, nachdem
   `fibu_vor_restore_…` gelöscht ist, `fibu-worker`: Hinter einem offenen Merker
   wird nie gebucht, ein wiederholter Restore verwirft keine Belege. Der nächste
   Lauf von `pruefkette.versiegeln` versiegelt nur abgeschlossene Tage, deren
   Kette ungebrochen ist; offene Siegel stempelt der Job `fibu-zeitstempel` der
   Konsole nach.

**Ein Vorgang zur Zeit.** `fibu restore`, `deploy`, `update`, `rollback`,
`fibu setup`, `disable`, `rotate-…`, `material` und die Sicherungen schließen
einander von Anfang bis Ende aus (Sperre `.taxtronik/fibu-geheim/sperre`): Was
`fibu-api` während eines Restores bucht, ginge beim Tausch verloren. Der zweite
Vorgang endet sofort mit `Ein anderer fibu-Vorgang laeuft`; nur `backup`,
`fibu backup` und der Zeitplan warten bis zu 30 Minuten. Sie lesen die `.env`
danach neu: Ist fibu inzwischen abgeschaltet, entfällt die Sicherung; sonst gelten
`FIBU_BACKUP_KEEP` und `BACKUP_HOST_DIR` in der neuen Fassung. Die Sperre
endet mit dem Vorgang, nach einem harten Abbruch mit seinem letzten Programm; die
Datei nicht löschen. Ein Start von Hand (`docker start`, `./taxtronik compose`)
beachtet sie nicht: Läuft `fibu-api` oder `fibu-worker` vor dem Tausch wieder,
stoppt der Restore sie und endet mit dem bisherigen Stand. Danach findet bis zum
Abschluss nur noch `fibu-migrate` eine Datenbankverbindung vor. Ansehen stört keinen
Vorgang: `./taxtronik ps`, `logs` und `fibu status` in einem zweiten Terminal sind
jederzeit erlaubt.

**Abbruch.** Strg-C, `kill` und eine abgerissene Verbindung beenden den Restore
an jeder Stelle (Exit 130, 143, 129). Wie nach jedem Fehler räumt die CLI kurz
auf und meldet, welcher Stand gilt. Bis Schritt 5 bleibt eine vorhandene Datenbank
`fibu` unverändert; die Meldung nennt den Befehl, der `fibu-api` und `fibu-worker`
mit ihr wieder startet. Ist der neue Stand schon geprüft (Schritt 6), fehlt nur der Start der
Dienste; ein weiterer Restore ist dann nicht nötig. Gab es keinen gültigen Stand
(leer, fehlend) oder bricht der Restore zwischen dem Umbenennen und
dieser Prüfung ab, steht der Merker `restore-offen` in der Ablage
`.taxtronik/fibu-geheim/` (`0600`, ohne Geheimnisse). Bis ein Restore
gelingt, verweigern `deploy`, `update`, `rollback`, `rotate-token`, `rotate-key`
und jede fibu-Sicherung; auch `backup-full` lehnt ab, bevor es einen Dienst
anhält (nach `fibu disable` läuft es wieder). Mit dem Merker leert der Restore die
Verbindungsdateien von `fibu-api` und `fibu-worker`, beim Abbruch auch die von
`fibu-migrate`, und jeder Compose-Aufruf der CLI legt sie wieder leer vor; von Hand
gestartet beenden sich die Dienste mit `…_DATEI: Datei ist leer`. Läuft beim Abbruch
noch einer von ihnen, stoppt ihn der Restore. Was er schon in die ungeprüfte
Datenbank gebucht hat, verwirft die Wiederholung (Meldung `Von Hand gestartet: …`):
vorher notieren und danach neu erfassen. doctor meldet `FEHLT FIBU_RESTORE`,
`./taxtronik fibu status` nennt Phase, Dump und die Sicherung des vorherigen
Stands. Den Restore wiederholen, bei einem
beschädigten Dump mit einem anderen oder mit der Sicherung aus
`backups/fibu-pre-restore/`. Die Konsole ohne fibu weiterbetreiben:
`./taxtronik fibu disable` (Daten und Merker bleiben); zurück mit
`./taxtronik fibu setup managed --no-start`, `fibu restore` und `deploy`.

In seltenen Fällen verliert bash ein Signal: Läuft der Restore nach Strg-C
weiter, Strg-C wiederholen; hilft das nicht, `kill -9` mit der PID aus der
Datei `sperre`. Fehlt am Ende die Meldung zum geltenden Stand (abgerissene
Verbindung, zweites SIGTERM, `kill -9`, Stromausfall), `./taxtronik fibu status` aufrufen: Nennt es eine nicht
abgeschlossene Wiederherstellung, den Restore wiederholen und fibu bis dahin nicht
mit `docker start` starten; die Verbindungsdateien von `fibu-migrate` können noch
gefüllt sein (doctor: `FEHLT FIBU_LAUFZEIT`), und ein von Hand gestarteter Dienst
läuft weiter (`docker stop taxtronik-fibu-api taxtronik-fibu-worker`). Sonst gilt die Datenbank `fibu`; `./taxtronik compose --profile fibu up -d --no-deps fibu-api fibu-worker`
startet die Dienste.

Trifft ein Abbruch `compose up`, während es einen Container ersetzt (auch in
`deploy`), bleibt der neue als `<12 Hex>_taxtronik-fibu-…` im Zustand `Created`
zurück. Der nächste startende Aufruf der CLI (`deploy`, `fibu restore`,
`./taxtronik compose … up`, `start`, `restart`) räumt ihn auf. Nicht selbst mit
`docker start` oder einem `docker compose` ohne die CLI weitermachen: Der Dienst
liefe doppelt oder gar nicht, und zwei `fibu-db` auf demselben Volume beschädigen
die Bücher. Ersetzt gerade ein anderes Terminal einen fibu-Container, wartet die
CLI höchstens zwei Minuten darauf.

**Erster Start.** `deploy`, `update` und `fibu setup managed` halten eine
Datenbank ohne Schema nur dann für den ersten Start, wenn es weder den
Sicherungsstempel `.taxtronik.fibu-backup-stamp` noch einen Dump
`fibu-db-*.dump` in `backups/`, `backups/fibu-zeitplan/` oder
`backups/fibu-pre-restore/` noch den Beleg eines Full-Backups mit fibu-Dump
(`.taxtronik/fibu-geheim/full-backup-beleg`) gibt. Sonst brechen sie ab, statt leere
Bücher zu beginnen; auch ein Neustart von Hand beginnt keine (Abschnitt 2). Nennt die
Meldung nur das Full-Backup, den Dump mit seiner `.sha256` daraus holen
(`./taxtronik backup-decrypt <Full-Backup> <leeres Ziel>`, Verzeichnis `database/`)
und einspielen. Nicht als Beleg zählen lesbare Dumps ohne jede Tabelle (früher sicherte der Zeitplan auch die leere
Datenbank vor dem ersten Start) und ein Stempel, der einen solchen Dump nennt; die
CLI führt sie als Warnung auf. Ist die Datenbank dabei
noch leer, nimmt `backup-full` diesen Stempel nicht ins Archiv. Auf einem neuen Host
deshalb vor dem ersten `deploy` den Dump nach `backups/` legen: `deploy` hält dann
an der leeren fibu-Datenbank an, `fibu restore` spielt den Dump ein, und das
nächste `deploy` läuft durch.

Für einen bewussten Neubeginn ohne frühere Bücher an einen anderen Ort legen
(nicht löschen): den Stempel, `.taxtronik/fibu-geheim/full-backup-beleg`, alle
`fibu-db-*.dump` samt `.sha256` aus den drei Verzeichnissen und, falls ein Restore
begonnen wurde, den Merker `.taxtronik/fibu-geheim/restore-offen`. Danach `./taxtronik deploy`.

**Volume unter anderem Namen.** Compose nennt das Volume
`<Projekt>_fibu-db-data`, ohne `COMPOSE_PROJECT_NAME` also `compose_fibu-db-data`;
unter diesem Namen verwendet es auch ein von Hand angelegtes. Findet die CLI
fibu-Daten nur unter einem anderen Namen, sichert, startet und erzeugt sie nichts,
sondern endet mit Fehler; nur ein noch laufendes `fibu-db` sichert sie weiter. Gibt es
daneben ein eigenes Volume und läuft `fibu-db` nicht, meldet doctor den Fund als
`WARN FIBU_VOLUME`: Ob das eigene leer ist, zeigt sich erst beim Start. Je nach Ursache:

- Die ganze Installation läuft unter dem anderen Namen, er steht aber nur in der
  Anmelde-Umgebung (cron kennt sie nicht): `COMPOSE_PROJECT_NAME=<Projekt>` in die
  `.env` eintragen. Meldet Docker danach den Containernamen `/taxtronik-fibu-db` als
  schon vergeben (`already in use`), wurde `fibu-db` schon einmal an einem leeren
  Volume gestartet: `docker rm -f taxtronik-fibu-db`, dann `deploy` wiederholen.
- Nur das fibu-Volume heißt falsch: den Inhalt in ein Volume mit dem richtigen
  Namen kopieren, dann `./taxtronik deploy`:
  `docker run --rm -v <alt>:/alt:ro -v <neu>:/neu <Image von fibu-db> cp -a /alt/. /neu/`
  Gibt es `<neu>` schon und meldet doctor die Datenbank fehlend oder ohne Tabellen, beide vorher
  entfernen (`docker rm -f taxtronik-fibu-db`, `docker volume rm <neu>`): In ein
  vorhandenes Datenbankverzeichnis darf nichts kopiert werden.
- Das Volume gehört nicht zu dieser Installation: sichern und entfernen.

**Aufgehobene Datenbanken.** doctor nennt Reste als `WARN FIBU_DATENBANK_REST`.
Eine `fibu_ungesichert_…` erst löschen, wenn feststeht, dass aus ihr nichts mehr
gebraucht wird (Namen aus doctor einsetzen):

```bash
docker exec taxtronik-fibu-db psql -X -U fibu -d postgres \
  -c 'DROP DATABASE fibu_ungesichert_<Zeit> WITH (FORCE)'
```

Startet `fibu-db` selbst nicht mehr (Schaden am Cluster, nicht nur an der
Datenbank `fibu`), hilft der Restore erst auf einem neuen, leeren Volume: das
Volume `fibu-db-data` vorher sichern, dann entfernen und den Restore ausführen.

Danach die Prüfkette fachlich prüfen (Prüfung der Kette über die Oberfläche
bzw. einen Endpunkt des Dienstes, sobald es ihn gibt; Abschnitt 12) und
`./taxtronik fibu status` bzw. `doctor` lesen (`FIBU_SIEGEL`,
`FIBU_ZEITSTEMPEL`).

**Vollständiges DR.** Reihenfolge:

1. Auf einem neuen Host zuerst Docker Engine mit Compose ab 2.24.4, Git, Node.js,
   `curl` und `cron` selbst installieren: Mit zurückgelegtem `.taxtronik.state`
   prüft `deploy` die Werkzeuge nur noch.
2. Aus dem Full-Backup zurücklegen: `.env`, `.taxtronik.state`,
   `.taxtronik.fibu-backup-stamp` und `.taxtronik.fibu-rotation` (falls im Archiv)
   sowie `.taxtronik/fibu-geheim/` (Rechte setzt die CLI), den fibu-Dump mit
   seiner `.sha256` nach `backups/`.
3. Auf einem neuen Host die noch leeren Volumes füllen, bevor der nächste Schritt
   SeaweedFS und Redis startet (Disaster-Recovery, Abschnitt 4; Namen in 3.8).
4. Auf einem neuen Host `./taxtronik deploy`. Es bezieht die Images und hält an der
   leeren fibu-Datenbank an, mit verwaltetem Tax-CMS schon vorher an dessen leerer
   Datenbank.
5. Konsole-Datenbank
   ([Disaster-Recovery, 3.5](disaster-recovery.md#schritt-35-in-place-produktionsrestore-nur-dr)).
6. `./taxtronik fibu restore` mit dem Dump **desselben** Sicherungszeitpunkts.
   Ohne `.taxtronik.state` geht das ebenfalls (Restore oben, Schritt 1).
7. `./taxtronik rollback <version>` mit der in 3.5 bestätigten Version (braucht
   `.taxtronik.state`; `deploy` ist nach 3.5 bis dahin gesperrt). Ohne 3.5
   entfällt dieser Schritt.
8. `./taxtronik deploy`: plant die tägliche Sicherung in der crontab und startet ein
   verwaltetes Signal; `rollback` tut beides nicht.
9. `./taxtronik doctor`: `FIBU_BACKUP_ZEITPLAN` und `FIBU_BACKUP` müssen `OK` melden.
   Meldet er `FIBU_BACKUP_NODE`, Node als root nach `/usr/local/bin/node` verlinken.

Derselbe Zeitpunkt ist nötig, weil fibu Tenant-, Personen- und Mandanten-IDs der
Konsole referenziert und die Konsole Dateien, die in fibu entstanden sind, aus der
Abholtabelle holt. Ein fibu-Dump, der
älter ist als die Konsole-Datenbank, bietet bereits übernommene Dateien erneut
zur Abholung an. Die Konsole erkennt sie an der ID der Abholung und der dort
gespeicherten Ablage und bestätigt sie nur; eine zweite Ablage entsteht nicht.
Ist umgekehrt die Konsole-Datenbank die ältere, fehlt dieser Vermerk; der Fall
ist nicht geprüft (Abschnitt 12). Stammdaten, die fibu im Dump noch nicht hatte
(neue, umbenannte, ruhende, anonymisierte Mandanten), sendet der Worker der Konsole
von selbst nach: Er erkennt spätestens beim nächsten Lauf (15 Minuten), dass
fibu einen angenommenen Stand nicht mehr hat, und überträgt alle Mandanten erneut
(Zeile `fibu-stammdaten: fibu hat den zuletzt angenommenen Stand nicht mehr`).
Ein Neustart des Workers ist dafür nicht nötig. Belege, die nach dem Dump
eingereicht wurden, gehen ebenfalls von selbst erneut an fibu: Der Job
`fibu-belege-nachreichen` vergleicht alle 15 Minuten alle angenommenen Belege mit
dem Bestand von fibu und reicht nach, was fehlt, je Lauf bis zu 50 Belege (Zeile
`fibu-belege-nachreichen: fibu kennt angenommene Belege nicht mehr`).
Auswertungen und Buchungen aus der Zwischenzeit stellt das nicht wieder her.
Das Superuser-Passwort
(`.taxtronik/fibu-geheim/db-superuser-passwort`) muss zum Volume passen; auf
einem neuen Volume gilt der Wert aus der wiederhergestellten Ablage.
Details: [Disaster-Recovery, 3.8](disaster-recovery.md#schritt-38-fibu-datenbank-verwaltet).

## 8. Anbindung der Konsole

app und worker erhalten im Modus `managed` und `external`
(`docker-compose.fibu-anbindung.yml`):

| Variable                      | Inhalt                                                             |
| ----------------------------- | ------------------------------------------------------------------ |
| `FIBU_DEPLOYMENT`             | `managed` oder `external` (bei `disabled` fehlt die Variable)      |
| `FIBU_URL`                    | `http://fibu-api:3300` bzw. `https://host[:port]`                  |
| `FIBU_ACTOR_KEY_ID`           | `kid` des eigenen Schlüssels                                       |
| `FIBU_SERVICE_TOKEN_FILE`     | `/run/secrets/fibu_konsole_dienst_token` (genau ein Token)         |
| `FIBU_ACTOR_PRIVATE_KEY_FILE` | `/run/secrets/fibu_konsole_akteur_schluessel` (PKCS#8-DER, base64) |

Die Konfiguration der Konsole (`packages/config`, `checkFibu`) nimmt Token und
Schlüssel als Wert oder als Datei (`…_FILE`), nie beides, und prüft den Inhalt
der Datei mit denselben Regeln. Die Operator-CLI liefert im Betrieb immer die
Dateien.

Der Portalcontainer bekommt dieselben Variablen mit seinem eigenen Zugang:
`FIBU_ACTOR_KEY_ID` aus `FIBU_PORTAL_ACTOR_KEY_ID`, dazu die Secrets
`fibu_portal_dienst_token` und `fibu_portal_akteur_schluessel` aus den Dateien
`portal.*`. Seine Bereitschaft (`/api/health`) hängt nicht an fibu: Der Dienst weist
den Zugang des Portals an `GET /v1/health` ab, das prüft die Kanzlei.

Die Worker-Jobs der Konsole, die fibu rufen, stehen unter `/staff/admin/jobs`.
„Rückstand“ bedeutet dort:

| Job                       | Takt       | Rückstand                                                                                                                                       |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `fibu-abholung`           | minütlich  | Dateien und Nachrichten, die fibu weiter zur Abholung führt: zurückgestellt (Mandant unbekannt, nicht zugelassen), gescheitert oder zur Klärung |
| `fibu-stammdaten`         | 15 Minuten | Mandanten, deren Stand fibu nicht angenommen hat (Ausfall, Ablehnung)                                                                           |
| `fibu-zeitstempel`        | 15 Minuten | Tagessiegel ohne Zeitstempel (Abschnitt 10)                                                                                                     |
| `fibu-belege-nachreichen` | 15 Minuten | Belege, die fibu nicht übernommen hat                                                                                                           |

`fibu-abholung`, `fibu-stammdaten` und `fibu-zeitstempel` arbeiten je Tenant
nacheinander (gemeinsamer Lease) und starten versetzt. `Lauf übersprungen, ein anderer fibu-Job arbeitet noch` im Log ist bei
`fibu-abholung` harmlos (nächster Lauf nach einer Minute). Bei `fibu-stammdaten`
und `fibu-zeitstempel` hat der Lauf vorher drei Minuten gewartet; kommt die Zeile
wiederholt, hängt meist eine Anfrage an fibu oder die TSA.

**Belege nach einem Ausfall.** Einen neuen Beleg übergibt die Queue `fibu-belege`
sofort und wiederholt bei einem Ausfall rund zwei Stunden. Danach reicht
`fibu-belege-nachreichen` ihn nach, sobald fibu wieder antwortet; ein Eingriff ist
nicht nötig. Bleibt ein Rückstand stehen, nennt `/staff/fibu` der Kanzlei die
Belege mit Mandant und Grund. Der Code dazu steht in `uebergabe_grund`
(Tabelle `fibu_document_reference`):

| Grund                                      | Bedeutung und Vorgehen                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `DIENST`, `SPEICHER`, `INTERN`             | Ausfall von fibu, Objektspeicher oder Datenbank; der Job wiederholt nach 70 Minuten                                          |
| `DATEI_FEHLT`, `DATEI_ABWEICHUNG`          | Datei im Objektspeicher fehlt oder weicht ab: Speicher prüfen, Objekt wiederherstellen; der Job prüft täglich                |
| `PROTOKOLL`                                | Antwort von fibu passt nicht zum Vertrag: Stände von Konsole und fibu vergleichen; höchstens sieben Versuche im Tagesabstand |
| `NICHT_GEFUNDEN`, `TAXONE_ABGELEHNT` u. a. | fibu lehnt den Beleg ab (etwa Buchhaltung noch nicht eingerichtet); höchstens sieben Versuche im Tagesabstand                |
| `MANDANT_INAKTIV`                          | Mandant ruht; der Beleg geht nach der Zulassung hinaus                                                                       |

Ist die Ursache behoben, sendet „Erneut übergeben“ auf `/staff/fibu` den Beleg mit
dem nächsten Lauf, auch nach der Grenze der Versuche. Einen abgelehnten Beleg, den
die Kanzlei nicht mehr übergeben will, vermerkt sie dort als erledigt.

Dateien ruhender (nicht zugelassener) Mandanten zählen bei `fibu-abholung`
nicht: Die Konsole meldet fibu den Zustand vor jedem Abruf, und fibu nimmt sie
bis zur Zulassung aus der Liste. Die Ursache einer zurückgestellten Abholung steht einmal im Log des
Konsole-Workers (`fibu-abholung: zurückgestellt …`, Feld `grund`).

## 9. Variablen

| Variable                                                                                                                              | Inhalt                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FIBU_DEPLOYMENT`, `FIBU_URL`, `FIBU_ACTOR_KEY_ID`, `FIBU_PORTAL_ACTOR_KEY_ID`                                                        | Modus, Adresse des Dienstes, `kid` des Schlüssels von Kanzlei und Portal (nicht geheim)                                                                              |
| `FIBU_ACTOR_KEY_ID_NEXT`, `FIBU_PORTAL_ACTOR_KEY_ID_NEXT`                                                                             | nur während einer Rotation bis zur Umstellung                                                                                                                        |
| `FIBU_VERSION`, `FIBU_API_DIGEST_SUFFIX`, `FIBU_WORKER_DIGEST_SUFFIX`, `FIBU_MIGRATE_DIGEST_SUFFIX`                                   | Image-Tag und `@sha256:…`-Suffixe; im Release-Kanal aus dem signierten Stand                                                                                         |
| `FIBU_SHOP_FEED_URL`, `FIBU_SHOP_FEED_TIMEOUT_MS`, `…_MAX_PAGES`, `…_MAX_PAGE_BYTES`, `…_MAX_DOCUMENT_BYTES`                          | Shop-Feed (optional) und seine Grenzen                                                                                                                               |
| `FIBU_LESEDIENST`, `FIBU_BEDROCK_MODELL`, `FIBU_BEDROCK_REGION`, `FIBU_BEDROCK_ROLLE_ARN`, `FIBU_BEDROCK_ZEITLIMIT_MS`                | KI-Lesedienst über AWS Bedrock (optional): `aus` schaltet ab; Modell-ID, Region der Geografie EU (leer: `eu-central-1`), Rolle, Zeitlimit je Anfrage (5000–90000 ms) |
| `FIBU_WORKER_ID`, `FIBU_WORKER_INTERVALL_MS`, `FIBU_WORKER_ANZAHL`, `FIBU_ABHOLUNG_AUFBEWAHRUNG_TAGE`, `FIBU_PRUEFUNG_HOECHSTBESTAND` | Laufwerte des Workers; leer = Standard des Workers                                                                                                                   |
| `FIBU_API_MEM_LIMIT`, `FIBU_WORKER_MEM_LIMIT`, `FIBU_DB_MEM_LIMIT`, `FIBU_MIGRATE_MEM_LIMIT`                                          | Speichergrenzen (512m, 512m, 1g, 256m)                                                                                                                               |
| `FIBU_DB_SHARED_BUFFERS`, `FIBU_DB_MAX_CONNECTIONS`, `FIBU_LOG_LEVEL`                                                                 | Datenbank-Tuning und Log-Stufe des Dienstes                                                                                                                          |
| `FIBU_BACKUP_SCHEDULE`, `FIBU_BACKUP_KEEP`                                                                                            | `auto`/`off`; lokale Läufe in `backups/fibu-zeitplan/` (Standard 14)                                                                                                 |

Geheimnisse (`FIBU_DB_*_PASSWORD`, `FIBU_SERVICE_TOKEN(S)`,
`FIBU_ACTOR_PRIVATE_KEY`, `FIBU_ACTOR_PUBLIC_KEYS`, dieselben mit `FIBU_PORTAL_`, Rotationswerte) gehören
nicht in die `.env`, sondern in die Ablage (Abschnitt 5); in der `.env`
meldet doctor sie als `FEHLT` (`disabled`: `WARN`), und `fibu setup`
übernimmt sie. Die Datenbankpasswörter müssen 32–256 Zeichen aus
`A-Z a-z 0-9 - _` haben. `FIBU_MATERIAL_*` in der `.env` ignoriert die CLI
(doctor: `WARN`); die Merker `FIBU_MIT_*` setzt nur der Compose-Wrapper.

## 10. Zeitstempel der Tagessiegel (Konsole)

`pruefkette.versiegeln` (fibu-worker) läuft je Mandant täglich um 00:15
(Europe/Berlin) und bildet die Siegel aller abgeschlossenen Tage (HMAC mit dem
aktiven Schlüssel). Einen Zeitstempeldienst ruft fibu nicht (E13, Entscheidung
vom 18.12.2026). Den RFC-3161-Zeitstempel je Siegel holt die Konsole: Der
Worker-Job `fibu-zeitstempel` läuft alle 15 Minuten je Tenant mit Modul `fibu`,
holt die Siegel ohne Zeitstempel (`GET /v1/system/pruefkette/siegel`), stempelt
ihren Stempelwert mit der TSA aus den Einstellungen (Tenant-Einstellung
`evidence.tsa` → `TIMESTAMP_AUTHORITY_URL` → GlobalSign), prüft die Antwort gegen
die Vertrauensanker der Konsole (`TSA_TRUSTED_ROOTS_FILE`, eingebaut GlobalSign
R6) und liefert sie nur dann an fibu ab. fibu prüft Bindung, Signatur, Zweck
des Zertifikats und Zeit noch einmal und speichert sie unveränderlich. Einen
Rückfall auf einen lokalen Zeitstempel gibt es nicht: Ohne externe TSA (nur in
Entwicklung möglich) bleiben die Siegel offen.

- **Kurzer Ausfall der TSA:** Die Siegel bleiben bestehen; der Job beendet den
  Lauf des Tenants beim ersten Fehler und versucht es 15 Minuten später erneut.
  Die Siegel selbst (Integrität der Kette) sind davon nicht betroffen; nur der
  Nachweis des Zeitpunkts kommt später.
- **Länger als 36 h:** doctor meldet `WARN FIBU_ZEITSTEMPEL` mit der Zahl der
  Siegel ohne Zeitstempel. Prüfen: Logs des Konsole-Workers
  (`./taxtronik compose logs worker`, Zeilen `fibu-zeitstempel: …` mit Tenant,
  Siegelnummer, Herkunft der TSA und Fehlerklasse bzw. Prüfcode von fibu),
  Erreichbarkeit der TSA aus dem Konsole-Worker, Vertrauensanker
  (`TSA_TRUSTED_ROOTS_FILE`) und die Auswahl der TSA in den Einstellungen.
- **TSA dauerhaft weg oder Wurzel abgelaufen:** in den Einstellungen eine andere
  TSA wählen (bei einer Wurzel außer GlobalSign R6 diese in
  `TSA_TRUSTED_ROOTS_FILE` hinterlegen); offene Siegel stempelt der nächste Lauf
  nach. Den Ausfallzeitraum dokumentieren (Verfahrensdokumentation), die alte
  Wurzel aufbewahren.
- **Antwort nicht verankert:** Die Konsole liefert nichts ab
  (`Antwort der TSA nicht gegen die Vertrauensanker gültig`); nach dem
  Hinterlegen der richtigen Wurzel stempelt der nächste Lauf nach.
- **fibu lehnt ab** (`ZEITSTEMPEL_FREMDER_WERT`, `ZEITSTEMPEL_UNGUELTIG`,
  `ZEITSTEMPEL_ZEIT_UNPLAUSIBEL`): kein Speichern; das Siegel bleibt offen, der
  Job stempelt die übrigen weiter. Lehnt fibu fünf in Folge ab, endet der Lauf
  (`fibu lehnt mehrere Siegel in Folge ab`): meist eine falsch gehende Uhr
  (Spielraum 5 Minuten zwischen fibu-Datenbank, Dienst und TSA) oder ein Fehler
  im Ablauf – Uhren und Logs beider Worker prüfen.

## 11. Fehlerbilder

| Meldung                                                                                                         | Ursache und Abhilfe                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FIBU_… fehlt - ./taxtronik fibu setup` (bei jedem Compose-Aufruf)                                              | `managed`/`external` ohne vollständige Konfiguration: `./taxtronik fibu setup …` oder `./taxtronik fibu disable`.                                                                                                                                                                                                 |
| `FIBU_DB_…_PASSWORD hat kein gueltiges Format`                                                                  | Passwort von Hand gesetzt (Zeichen außerhalb `A-Z a-z 0-9 - _` oder < 32 Zeichen); neu setzen wie in [Secret-Rotation](secret-rotation.md#fibu).                                                                                                                                                                  |
| `fibu-migrate-start: FEHLER: …_DATEI: …` / `Geheimnisse nur als Datei` (Log)                                    | Container außerhalb der CLI mit Wert statt Datei erzeugt; mit `./taxtronik deploy` bzw. `fibu setup managed` neu erzeugen.                                                                                                                                                                                        |
| `… steht als Wert in .env (Altstand)`                                                                           | fibu-Geheimnis in der `.env`; `./taxtronik fibu setup <modus>` übernimmt es in die Ablage und entfernt die Zeile.                                                                                                                                                                                                 |
| `… steht in .env und in … mit verschiedenen Werten; nichts uebernommen`                                         | Widerspruch zwischen `.env` und Ablage; gültigen Wert prüfen und die Zeile aus der `.env` entfernen.                                                                                                                                                                                                              |
| doctor: `FIBU_LAUFZEIT … Eigentuemer/Modus …` bzw. `… ist veraltet`                                             | Laufzeitdatei von Hand geändert oder Migrationsschritt hart abgebrochen (`fibu-migrate.…-url`); `./taxtronik fibu setup <modus>` stellt sie neu bereit.                                                                                                                                                           |
| doctor: `FIBU_LAUFZEIT … trotz unvollstaendiger Wiederherstellung die Datenbankverbindung`                      | Ein Restore endete mit `kill -9` oder Stromausfall. fibu nicht von Hand starten, `./taxtronik fibu restore` wiederholen (Abschnitt 7, „Abbruch“).                                                                                                                                                                 |
| `fibu-Laufzeitdateien konnten nicht … werden`                                                                   | Platte voll, Hilfscontainer oder Rechte (Docker erreichbar? PostgreSQL-Image vorhanden?). Gestartet wurde nichts; `ps`, `logs` und `stop` gehen weiter (Abschnitt 5).                                                                                                                                             |
| `Ein anderer Aufruf der CLI stellt seit 2 min fibu-Laufzeitdateien bereit`                                      | Ein zweiter Aufruf hängt, meist weil Docker nicht antwortet, oder ist angehalten (Strg-Z): beenden, dann wiederholen.                                                                                                                                                                                             |
| Dienst startet nicht, `/run/secrets/…` ist ein Verzeichnis                                                      | Container außerhalb der CLI ohne bereitgestellte Datei erzeugt (Docker legt dann ein Verzeichnis an); über `./taxtronik` neu starten.                                                                                                                                                                             |
| `fibu-Material siegel-schluesselring fehlt`                                                                     | Pflichtmaterial fehlt; Ring aus dem Full-Backup zurücklegen.                                                                                                                                                                                                                                                      |
| `Die fibu-Datenbank existiert, der Siegel-Schluesselring fehlt`                                                 | Ring aus dem Full-Backup nach `.taxtronik/fibu-geheim/` legen; nur bewusst `rotate-siegel --neuer-ring --confirm …` (Abschnitt 5).                                                                                                                                                                                |
| `Siegel-Schluesselring ist ungueltig … wird nicht ersetzt`                                                      | Datei beschädigt oder von Hand geändert; aus der Sicherung zurücklegen.                                                                                                                                                                                                                                           |
| `--tsa-url entfaellt (E13)` (auch `--tsa-ca`, `--tsa-kette`)                                                    | Die Konsole stempelt mit der TSA aus ihren Einstellungen (Abschnitt 10); Option weglassen.                                                                                                                                                                                                                        |
| `Registry-Compose verweigert: … verankert kein fibu-Release`                                                    | Der installierte Release gibt keine fibu-Images frei; Update auf einen Release mit fibu oder `fibu disable`.                                                                                                                                                                                                      |
| `Registry-Compose verweigert: fibu-Images … weichen … ab`                                                       | `.env` oder Prozessumgebung nennt andere Digests als der signierte Stand; nicht von Hand ändern, deploy/update/rollback nutzen.                                                                                                                                                                                   |
| `FIBU_DEPLOYMENT managed/external verlangt FIBU_SERVICE_TOKEN …` bei `backup`, `backup-full` oder `update`      | Die CLI eines älteren Stands sichert auf dem Host und kennt die Geheimnisdateien nicht. Beide Dateien mitgeben ([release.md, Abschnitt 2](release.md#2-update-einspielen-betreiber-seite)).                                                                                                                       |
| `fibu-migrate fehlgeschlagen`                                                                                   | Logs (`compose --profile fibu logs fibu-migrate`); `fibu-api`/`fibu-worker` laufen auf dem bisherigen Stand weiter. Nach dem Tausch eines Restores gibt es ihn nicht mehr: Ursache beheben, Restore wiederholen.                                                                                                  |
| doctor: `FEHLT FIBU_MIGRATE nicht erfolgreich (exited …)`                                                       | Nach einem gescheiterten `deploy` wie oben. Sonst von Hand gestartet (Log `…_DATEI: Datei ist leer`), migriert wurde nichts: `./taxtronik deploy` wiederholt den Schritt nach frischer Sicherung.                                                                                                                 |
| `Eine fibu-Rotation (…) ist nicht abgeschlossen`                                                                | Denselben `rotate-…`-Befehl erneut ausführen.                                                                                                                                                                                                                                                                     |
| `Ein anderer fibu-Vorgang laeuft (PID … seit …)`                                                                | Restore, deploy, Rotation oder Sicherung läuft noch (Abschnitt 7, „Ein Vorgang zur Zeit“). Ende abwarten und wiederholen.                                                                                                                                                                                         |
| `Siegel mit den Schluessel-IDs … sind mit dem vorhandenen Ring nicht pruefbar` (restore)                        | Vor dem Tausch erkannt, die bisherige Datenbank ist unverändert. Ring desselben Zeitpunkts zurücklegen und den Restore wiederholen; ist er endgültig verloren: `--confirm-siegel-unpruefbar` (Abschnitt 7).                                                                                                       |
| doctor: `FIBU_SIEGEL … fehlen im Ring`                                                                          | Wie oben; neue Siegel entstehen weiter, ältere sind ohne den alten Schlüssel nicht prüfbar.                                                                                                                                                                                                                       |
| doctor: `FIBU_ZEITSTEMPEL … Siegel ohne RFC-3161-Zeitstempel`                                                   | Abschnitt 10.                                                                                                                                                                                                                                                                                                     |
| doctor: `WARN FIBU_VERTRAG …`; mit älterem externem fibu auch `Health-Smoke fehlgeschlagen` in deploy/update    | fibu und Konsole haben verschiedene Vertragsstände; die Konsole weist Antworten mit fehlenden oder unbekannten Feldern ab. Die genannte ältere Seite aktualisieren, bei `external` beide im selben Wartungsfenster und fibu zuerst.                                                                               |
| doctor: `haengt im fibu-Backend- oder Ausgangsnetz`                                                             | app/worker wurden außerhalb der CLI mit falschem Netz gestartet; `./taxtronik fibu setup managed` erzeugt sie neu.                                                                                                                                                                                                |
| doctor: `gleicht TCMS_SERVICE_TOKEN` / `gleicht TCMS_ACTOR_PRIVATE_KEY`                                         | Werte kopiert; `FIBU_SERVICE_TOKEN` bzw. das fibu-Schlüsselpaar leeren und `fibu setup` ausführen (bei `managed` danach rotieren).                                                                                                                                                                                |
| `SHA-256 des Dumps stimmt nicht …` (restore)                                                                    | Dump beschädigt oder falsche Prüfsummendatei; anderen Dump wählen.                                                                                                                                                                                                                                                |
| `pg_restore fehlgeschlagen.`, danach `Die bisherige fibu-Datenbank ist unveraendert. …`                         | Mit dem bisherigen Stand weiterarbeiten (Befehl in der Meldung) oder den Restore wiederholen, bei beschädigtem Dump mit einem anderen.                                                                                                                                                                            |
| `fibu-Restore abgebrochen (SIG…). …`                                                                            | Strg-C, `kill` oder Verbindungsabbruch. Die Meldung nennt den geltenden Stand und den nächsten Befehl (Abschnitt 7, „Abbruch“).                                                                                                                                                                                   |
| `Der bisherige fibu-Stand liess sich nicht sichern …` (restore)                                                 | Datenbank unverändert, fibu gestoppt. Ursache aus der Ausgabe darüber beheben (Platz, Rechte, `fibu-db`) und den Restore wiederholen; bei einer beschädigten Datenbank `--confirm-ohne-sicherung` (Abschnitt 7, Schritt 2).                                                                                       |
| `… wurde waehrend des Restores gestartet. Kein Tausch …` (restore)                                              | Jemand hat fibu von Hand gestartet; Datenbank mit allen Buchungen unverändert, fibu wieder gestoppt. Restore wiederholen.                                                                                                                                                                                         |
| `Der Dump enthaelt keine fibu-Datenbank` (restore)                                                              | Falscher oder leerer Dump (z. B. eine Sicherung vor dem ersten Start); Datenbank unverändert, fibu gestoppt. Anderen Dump wählen; gab es nie Bücher: `./taxtronik deploy`.                                                                                                                                        |
| `Es gibt keinen gueltigen fibu-Stand …` (restore)                                                               | Vor dem Restore war die Datenbank leer oder fehlte, oder ein früherer Restore brach nach dem Tausch ab. Restore mit einem anderen Dump wiederholen; bis dahin bleibt fibu gesperrt (Abschnitt 7, „Abbruch“).                                                                                                      |
| `fibu-Wiederherstellung nicht abgeschlossen …`, Log: `…_DATEI: Datei ist leer`, doctor: `FEHLT FIBU_RESTORE`    | Ein Restore wurde unterbrochen. `./taxtronik fibu restore` wiederholen; Phase und Dump nennt `./taxtronik fibu status` (Abschnitt 7, „Abbruch“).                                                                                                                                                                  |
| `fibu-Daten liegen im Volume …, Compose verwendet aber …` (auch doctor)                                         | Es wurde nichts gestartet und keine leere Datenbank angelegt. Meist steht `COMPOSE_PROJECT_NAME` nur in der Anmelde-Umgebung. Abhilfe: Abschnitt 7, „Volume unter anderem Namen“.                                                                                                                                 |
| `Docker nennt weder Container noch Volumes`                                                                     | Docker antwortet nicht; ob es fibu-Daten gibt, ist offen. Deshalb keine Sicherung, kein Start und kein neuer Ring. Docker prüfen, dann wiederholen.                                                                                                                                                               |
| `Die fibu-Datenbank ist leer oder fehlt, aber es gab schon Daten …`                                             | Kein erster Start, sondern Datenverlust (z. B. neues oder gelöschtes Volume): `./taxtronik fibu restore`. Bewusster Neubeginn: Abschnitt 7, „Erster Start“.                                                                                                                                                       |
| `Die Datenbank fibu fehlt.`, doctor: `FEHLT FIBU_DATENBANK`                                                     | `./taxtronik fibu restore` mit dem letzten Dump; nennt die Meldung ein Volume, Abschnitt 7, „Volume unter anderem Namen“.                                                                                                                                                                                         |
| `Der Server antwortet, die Datenbank fibu aber nicht …` (auch doctor)                                           | Kein Beleg für einen Schaden, nicht wiederherstellen. Ursache laut Servermeldung beheben: Datenträger voll (`No space left on device`), Verbindungsgrenze (`too many …`), gesperrt (`not currently accepting …`). Erst wenn sie danach unlesbar bleibt: `--confirm-ohne-sicherung` (Abschnitt 7, Schritt 2).      |
| `pg_dump der fibu-Datenbank fehlgeschlagen` mit `no space left on device` (Sicherung)                           | Ablage voll. Die vorhandenen Sicherungen bleiben. Platz schaffen oder `FIBU_BACKUP_KEEP` senken: Der nächste Zeitplan-Lauf löscht die überzähligen Dumps, bevor er `fibu-db` braucht (Abschnitt 7).                                                                                                               |
| `fibu-Dump liegt lokal (…), der Upload … ist fehlgeschlagen`                                                    | Der Dump ist gültig, liegt aber nur auf diesem Host. SeaweedFS und Zugangsdaten prüfen (`./taxtronik doctor`), dann `./taxtronik fibu backup`.                                                                                                                                                                    |
| `… konnte nicht geschrieben werden; … bleibt unveraendert.`                                                     | Meist ist die Platte voll. Ersetzt wurde nichts: `.env`, Ablage und Rotationszustand sind vollständig. Platz schaffen, dann den Befehl wiederholen.                                                                                                                                                               |
| doctor: `WARN FIBU_DATENBANK_REST`                                                                              | Rest einer Wiederherstellung (`fibu_ungesichert_…`, `fibu_vor_restore_…`, `fibu_restore_neu`); prüfen und löschen (Abschnitt 7, „Aufgehobene Datenbanken“).                                                                                                                                                       |
| `FIBU_ACTOR_KEY_ID ist ungueltig …`, `FIBU_ACTOR_PRIVATE_KEY fehlt, kid/oeffentliche Schluessel sind gesetzt …` | Zugangswerte widersprechen sich, z. B. nach einer Änderung von Hand. Korrigieren oder neu anlegen: `./taxtronik fibu disable`, dann `./taxtronik fibu setup managed` (Daten und Ring bleiben). Einen Abbruch während der ersten Anlage behebt `fibu setup managed` selbst.                                        |
| `FIBU_ACTOR_KEY_ID fehlt …` bzw. `FIBU_ACTOR_PRIVATE_KEY fehlt …; bei FIBU_DEPLOYMENT=external …`               | deploy/update ersetzen den beim externen fibu hinterlegten Schlüssel nicht. Kennung zum öffentlichen Schlüssel aus der Meldung beim Betreiber erfragen und in die `.env` eintragen bzw. die Ablage aus der Sicherung zurücklegen. Sonst `./taxtronik fibu setup external` und den neuen Eintrag dort hinterlegen. |

## 12. Offene Punkte (Stand F5)

- **Benutzernamensräume:** Die Eigentümer der Laufzeitdateien sind die
  numerischen UIDs der Images (70, 10002, 10003, 1000). Mit
  `userns-remap` oder rootless Docker stimmen sie im Container nicht; dieser
  Betrieb ist für fibu nicht vorgesehen und nicht geprüft.
- **fibu-Release:** Es gibt noch keinen fibu-Tag mit `fibu-api`, `fibu-worker`
  und `fibu-migrate`; `infra/compose/fibu-release.env` bleibt leer, und
  `managed` ist im Release-Kanal nicht startbar (fail closed). Nach dem Tag die
  vier Werte aus der Zusammenfassung des CI-Jobs `images` übernehmen und
  `verify-fibu-pins.sh` laufen lassen.
- **Lebenszeichen des Workers:** Seit E3 vorhanden (siehe Abschnitt Container). Der
  Takt läuft unabhängig von der Schleife; einen hängenden Durchlauf zeigt nur der
  Zeitpunkt „Letzter Durchlauf“ in `/staff/admin/jobs`, nicht der Healthcheck. Die
  CLI prüft nach dem Erzeugen weiter den Laufzustand, wartet aber nicht auf
  `healthy`.
- **Störung eines Teils des Workers:** Scheitert die Planung oder die Ausführung von
  Aufträgen anhaltend, während der Worker weiterläuft, zeigt Einstellungen →
  Integrationen bei „Finanzbuchführung (fibu)“ den Hinweis „Worker gestört“ mit
  Beginn, Fehlversuchen, Zahl betroffener Kanzleien und Fehlercode. Healthcheck und
  doctor bleiben dabei grün; die betroffene Kanzlei steht im Protokoll von
  `fibu-worker`.
- **Prüfung der Kette nach einem Restore:** Ein Endpunkt bzw. Job zur
  vollständigen Prüfung (HMAC jedes Siegels, Merkle-Wurzel, Zeitstempel) fehlt
  noch; bis dahin prüfen CLI und doctor nur, dass jede Schlüssel-ID im Ring
  steht.
- **Ausgangsnetz:** `fibu-egress` lässt jeden Ausgang zu. Eine Begrenzung auf
  BillBee, Shop und AWS Bedrock (Egress-Proxy oder Firewall-Regeln des
  Hosts) ist offen. Für den KI-Lesedienst begrenzt der Worker den Ausgang
  selbst auf den Bedrock-Endpunkt der Region (und STS bei einer Rolle).
- **Speicher des Workers mit KI-Lesedienst:** Die Prüfung fremder PDFs läuft
  in einem Thread mit bis zu 512 MB; der Standard `FIBU_WORKER_MEM_LIMIT=512m`
  reicht dafür nicht sicher. Mit Lesedienst `1g` setzen; den Standard zu
  ändern ist offen (Probe am echten Beleg ausstehend).
- **Abholung nach einem Restore:** Der Worker-Job `fibu-abholung` bestätigt eine
  erneut angebotene, schon abgelegte Datei nur (Abschnitt 7, „Vollständiges
  DR“). Ein Test mit einer tatsächlich wiederhergestellten fibu-Datenbank fehlt.
  Ungeprüft ist auch der umgekehrte Fall: Konsole-Datenbank älter als fibu.
- **Belege nach einem Restore:** Das Nachreichen ist gegen einen nachgebildeten
  Dienst geprüft, nicht mit einer tatsächlich wiederhergestellten Datenbank.
- **Initialsetup** fragt fibu nicht ab; Kapazitäts-Preflight von `backup-full`
  rechnet die fibu-Datenbank nicht mit.

**Erledigt (2026-12-17):**

- Befund Secrets in schreibgeschützten Diensten: Compose (geprüft mit v5.8.1)
  bricht den Start jedes `read_only`-Dienstes ab, der ein Secret mit Quelle
  `environment` hat (`cannot create secret … in read-only service …: file is
the sole supported option`); `config` meldet das nicht. Gelöst ohne Abstrich
  am Schreibschutz: alle fibu-Secrets mit Quelle `file` aus
  `.taxtronik/fibu-laufzeit/` (0400, UID des Dienstes), Geheimnisse nicht
  mehr in der `.env` (Abschnitt 5). Probe mit echtem Start im isolierten
  Projekt: alle sechs Dienste `ReadonlyRootfs=true`, fibu gesund, `app` und
  `worker` der Konsole lesen ihre Secrets und rufen fibu-api authentifiziert
  auf.

- API-Konfiguration: `fibu-api` liest Token-Liste und öffentliche Schlüssel
  nur aus `FIBU_SERVICE_TOKENS_DATEI` und `FIBU_ACTOR_PUBLIC_KEYS_DATEI`
  (bisher offen „API-Konfiguration (F3b)“).
- `fibu-api`-Image: UID 10003, Port 3300, `/app/healthcheck.mjs` wie hier
  angenommen; im Source-Kanal baubar (bisher offen „fibu-api (F3b)“; der
  Release-Teil steht oben unter „fibu-Release“).
- Datenbank-URLs als Datei: `migrate-start.sh` (fibu-migrate) sowie
  `fibu-api` und `fibu-worker` lesen Verbindungen und Passwörter nur aus
  `*_DATEI`; die Compose-Dateien setzen keinen Datenbankwert mehr in eine
  Container-Umgebung (Abschnitt 5; bisher offen „Datenbank-URLs als Datei“).
