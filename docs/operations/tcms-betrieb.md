# Tax-CMS-Betrieb (TCMS)

Das Tax-CMS (TCMS) ist ein interner, headless Dienst der kanzleikonsole
(ADR 0001 im TCMS-Repository, `docs/adr/0001-headless-dienst.md`, Abschnitt
8). Es ist nicht mit der Signal-Engine zu verwechseln, die historisch
„Risk-Layer / TCMS-Engine“ hieß. Diese Seite beschreibt den Betrieb in der
kanzleikonsole: Betriebsmodi, Netze, Images, Einrichtung, Rotation,
Sicherung und typische Fehlerbilder. Die Anwendungsvariablen von app und worker
(`TCMS_URL`, `TCMS_SERVICE_TOKEN`, `TCMS_ACTOR_PRIVATE_KEY`, `TCMS_ACTOR_KEY_ID`)
beschreibt die Konfigurationsdoku der Anwendung; hier geht es um ihre
Bereitstellung.

## 1. Betriebsmodi

`TCMS_DEPLOYMENT` legt fest, wem der Dienst gehört (Muster der Signal-Engine):

| Modus      | Bedeutung                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `managed`  | Die kanzleikonsole betreibt Datenbank, Migrationsschritt und Dienst selbst (Compose-Profil `tcms`), erzeugt alle Geheimnisse und rotiert sie. |
| `external` | Ein anderswo betriebenes Tax-CMS wird nur angebunden (HTTPS-URL, ein Dienst-Token, eigenes Schlüsselpaar). TaxTronik startet nichts.          |
| `disabled` | Modul aus. Leer gilt als `disabled`; jeder andere Wert ist ein Fehler.                                                                        |

Abweichend von Signal gilt für das Tax-CMS:

- eigene interne Netze statt des gemeinsamen Netzes `taxtronik`,
- eigene Datenbank mit eigenen Rollen (`tcms_owner`, `tcms_app`),
- Images ausschließlich per Digest aus dem signierten Release-Stand,
- Token- und Schlüsselrotation mit Überlappung.

## 2. Dienste und Netze (`managed`)

Die Operator-CLI lädt `infra/compose/docker-compose.tcms.yml` nur bei
`TCMS_DEPLOYMENT=managed` zusätzlich. Compose interpoliert auch Dienste
inaktiver Profile; ein Profil allein könnte die Pflichtwerte deshalb nicht auf
den verwalteten Fall beschränken. Fehlt im verwalteten Modus ein Pflichtwert,
bricht jeder Compose-Aufruf mit `… fehlt - ./taxtronik tcms setup` ab; in den
anderen Modi kennt Compose die TCMS-Dienste gar nicht.

| Dienst          | Image                                                     | Netze                           | Zweck                                                                      |
| --------------- | --------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------- |
| `tcms-db`       | `postgres:18-alpine` (Digest wie die Hauptdatenbank)      | `tcms-backend`                  | Datenbank `tcms`, Volume `tcms-db-data`, Superuser `tcms`                  |
| `tcms-migrate`  | `${TAXTRONIK_IMAGE_PREFIX}/tcms-migrate:<TCMS-Version>@…` | `tcms-backend`                  | kurzlebig: Rollen-Bootstrap, Migrationen, Prüfung der Laufzeitrolle        |
| `tcms-api`      | `${TAXTRONIK_IMAGE_PREFIX}/tcms-api:<TCMS-Version>@…`     | `tcms-backend`, `tcms-frontend` | Dienst auf Port 3200 (nur intern), Healthcheck `node /app/healthcheck.mjs` |
| `app`, `worker` | unverändert                                               | wie bisher und `tcms-frontend`  | sprechen `http://tcms-api:3200` an                                         |

Beide TCMS-Netze sind `internal: true` (`taxtronik-tcms-backend`,
`taxtronik-tcms-frontend`): kein Weg ins Internet, keine veröffentlichten
Ports. Das Mandantenportal erreicht `tcms-api` über ein eigenes Netz (`tcms-portal`).
App und Worker erreichen die TCMS-Datenbank nie; `tcms-api` erreicht
weder die Hauptdatenbank noch Redis, SeaweedFS oder n8n. Reihenfolge:
`tcms-db` gesund → `tcms-migrate` erfolgreich beendet → `tcms-api`.

Diese Reihenfolge hält die Operator-CLI ein, nicht Compose: `tcms-migrate` hat
ein eigenes Profil, und kein Dienst hängt von ihm ab. Nur `deploy`, `update`,
`tcms setup` und `tcms restore` starten ihn, nachdem sie den Bestand gesichert
oder den ersten Start erkannt haben. `./taxtronik compose … up`, `start` und
`restart` lassen ihn aus oder lehnen ab. Nach einem Datenverlust entsteht so
kein leeres Schema, das wie ein gesundes Tax-CMS aussieht (Abschnitt 7, Erster
Start).

Härtung wie bei den übrigen Diensten: `read_only`, `no-new-privileges`,
`cap_drop: ALL` ohne `cap_add`, `tmpfs` für `/tmp`, Log-Rotation, `mem_limit`.
`tcms-db` läuft als UID/GID 70 (postgres-Benutzer des Images), `tcms-api` als 10001. `tcms-db` schreibt Statements auch bei Fehlern nie ins Log
(`log_min_error_statement=panic`, `log_error_verbosity=terse`), weil
Rollenpasswörter beim Bootstrap und Restore als SQL-Literal im Statement
stehen.

Jeder Dienst bekommt nur seine eigenen Geheimnisse: `tcms-db` das
Superuser-Passwort, `tcms-migrate` Superuser-, Owner- und App-Passwort,
`tcms-api` die Token-Liste, die öffentlichen Schlüssel, den Code-Schlüssel
(`TCMS_CODE_SCHLUESSEL`) und die URL der Rolle `tcms_app`; app und worker genau
ein Dienst-Token und den eigenen privaten Schlüssel, die des Portals nie
(Abschnitt 4, „Zugang je Aufrufer“). Der Code-Schlüssel kommt
wie die Token-Liste nur aus der `.env` (`0600`) als Pflichtwert
(`${TCMS_CODE_SCHLUESSEL:?…}`), nie aus dem Image, nie zu `tcms-migrate`, in
den Healthcheck oder zu app/worker. `scripts/tests/tcms-compose.test.mjs`
prüft Netze, Härtung und Umgebung am tatsächlichen Compose-Modell.

## 3. Images und Release

`tcms-api` und `tcms-migrate` baut das TCMS-Repository (Schnittstelle:
Nicht-root, nur Laufzeitabhängigkeiten, `tcms-migrate` ohne Node). Tag ist die
TCMS-Version. Compose zieht beide nie selbst (`pull_policy: never`).

**Release-Kanal (Produktion).** Welche TCMS-Version ein kanzleikonsole-Stand
freigibt, steht in `infra/compose/tcms-release.env` (Version und zwei
sha256-Digests, oder alle leer). Die Operator-CLI liest die Datei
ausschließlich aus genau dem Commit, den das signierte Update-Manifest nennt
(`git show <commit>:infra/compose/tcms-release.env`), nie aus dem Arbeitsbaum.
Damit gilt dieselbe Kette wie für Web und Worker: `UPDATE_PUBLIC_KEY` →
Manifest-Signatur → Release-Commit → Digest. Der Compose-Wrapper verweigert
jeden Aufruf, wenn `TCMS_VERSION`, `TCMS_API_DIGEST_SUFFIX` oder
`TCMS_MIGRATE_DIGEST_SUFFIX` (so, wie Compose sie interpoliert: eine gesetzte
Prozessvariable gewinnt vor `.env`) von den Pins des verifizierten
Last-Good-Commits in `.taxtronik.state` abweichen. Verankert der Stand kein
TCMS-Release, ist `managed` dort nicht betreibbar.

**Source-Kanal (nur außerhalb Produktion).** `TCMS_VERSION` nennt einen lokal
gebauten Tag `taxtronik/tcms-api:<tag>` bzw. `taxtronik/tcms-migrate:<tag>`
ohne Digest-Suffix. Gebaut wird im TCMS-Checkout mit dessen Dockerfiles, zum
Beispiel `docker build -t taxtronik/tcms-api:<tag> …`; fehlt ein lokales
Image, bricht `deploy` vor jeder Migration ab.

**deploy und update.** Nach der Signatur- und Checkout-Prüfung stagt die CLI
die Pins des signierten Commits nur für den laufenden Prozess, zieht beide
Images per Digest (Docker prüft den Inhalt gegen den Digest) und vergleicht
das Label `org.opencontainers.image.version` mit der TCMS-Version. Bei `deploy`
geschieht das vor Pflichtbackup und Migration, bei `update` erst nach Pflichtbackup
und Fast-forward, aber vor jeder Migration und bevor Kanzlei, Portal, Worker und
Tax-CMS wechseln. Bricht `update` hier ab, laufen diese Dienste auf dem bisherigen
Stand weiter, der Checkout steht schon auf dem neuen. Nach den Migrationen der
kanzleikonsole startet sie `tcms-db`, führt `tcms-migrate` aus (Exit-Code wird
ausgewertet) und erzeugt `tcms-api` neu; erst danach starten app und worker. Wird
der neue `tcms-api` nicht gesund, startet der bisherige Stand aus `.env` wieder und
der Ablauf bricht ab. Persistiert werden die Pins zusammen mit dem
Last-Good-Vertrag. Verankert der signierte Stand kein TCMS-Release, bricht ein
verwaltetes Tax-CMS den Ablauf an derselben Stelle ab; ohne verwaltetes Tax-CMS
läuft er normal weiter.

**Erster Rollout mit Code-Schlüssel (TCMS s8, Hinweis H5).** Ab diesem
TCMS-Stand speichert der Dienst Bestätigungscodes nur als HMAC mit
`TCMS_CODE_SCHLUESSEL` und startet ohne gültigen Schlüssel nicht. `deploy` und
`update` erzeugen einen fehlenden Schlüssel (Abschnitt 4) in der
`.env`-Vorbereitung, bevor eine Migration oder ein Containerwechsel läuft (bei
`update` im neuen Operator nach dem Fast-forward, also nach dem Pflichtbackup);
ein ungültiger Schlüssel bricht dort ab (`doctor` meldet `FEHLT`). Zusätzlich
prüfen `deploy` und `update` den Wert, den Compose tatsächlich verwendet (eine
gesetzte Prozessvariable vor der `.env`), vor den TCMS-Images und den
Migrationen der kanzleikonsole (bei `deploy` auch vor dem Backup davor), und
jeder Start von `tcms-db`/`tcms-migrate`/`tcms-api` (auch `tcms setup`) prüft
ihn noch einmal; ohne gültigen Schlüssel bleibt der laufende `tcms-api`
unverändert. Zwei Folgen des Rollouts nennt die CLI als Warnung:

- Die TCMS-Migration `freigabe_code_schluessel` lässt alle bis dahin
  ausgestellten Codes ablaufen. Freigeben ergibt dann „Der Code ist
  abgelaufen“ (ohne Fehlversuch), die Person fordert einen neuen Code an
  (höchstens 5 je Stunde). Rollout zu ruhiger Zeit, Nutzer vorher informieren.
- Die TCMS-Migration `nachricht_abgerufen` (H2) setzt einen CHECK, der eine
  Datenbank ohne Altbestand „verworfen und dennoch zugestellt bzw.
  unzustellbar gemeldet“ voraussetzt. Mit solchem Bestand scheitert
  `tcms-migrate` fail closed (die Migration läuft in einer Transaktion und
  wird zurückgerollt); `tcms-api` bleibt auf dem bisherigen Stand und das
  Update bricht ab. Die Daten nicht von Hand ändern, sondern die betroffenen
  Zeilen nur lesend zählen und an die TCMS-Betreuung geben:
  `docker exec taxtronik-tcms-db psql -X -U tcms -d tcms -tAc 'SELECT count(*) FROM "Nachricht" WHERE "verworfenAm" IS NOT NULL AND ("zugestelltAm" IS NOT NULL OR "unzustellbarAm" IS NOT NULL)'`.

**Passender Vertragsstand.** Dienst und Konsole müssen denselben Vertragsstand
haben, sonst melden einzelne Seiten „derzeit nicht erreichbar“. Der Dienst nennt
seinen Stand in `GET /v1/health`; `doctor` (`TCMS_VERTRAG`), `tcms status` (Zeile
„Vertragsstand“) und _Einstellungen → Integrationen_ vergleichen ihn mit der
Konsole und nennen die ältere Seite. Diese aktualisieren. Ein Dienst ohne Angabe
stammt aus der Zeit vor dem Feld und ist älter. Bei `external` beide im
selben Wartungsfenster wechseln, das Tax-CMS zuerst. Welche Aufrufe bei verschiedenen
Ständen scheitern, steht in
[Anbindung, Abschnitt 1](../development/tcms-anbindung.md#1-vendorte-pakete-vertrag-und-domain).

**rollback.** Das Ziel muss das verwaltete Tax-CMS kennen (sonst Abbruch vor
jeder Wirkung mit dem Hinweis auf `tcms disable`). Im Release-Kanal gelten die
Pins des signiert verifizierten Ziel-Commits; beide Images werden vor dem
Checkout-Wechsel per Digest gezogen und geprüft. `tcms-api` wechselt vor app
und worker auf die Ziel-Images, ohne Migrationsschritt (ein Rollback migriert
nie). Scheitert die Aktivierung, kehrt `tcms-api` mit app und worker auf den
Last-Good-Stand zurück. Weil auch die TCMS-Datenbank vorwärts migriert,
müssen TCMS-Migrationen wie die der kanzleikonsole Expand/Contract folgen
(ältere `tcms-api` läuft auf dem neueren Schema). Ein Rollback auf ein
TCMS-Image vor s8 kennt den Code-Schlüssel nicht: Es erkennt die HMAC-Codes
des neueren Images nicht, eine Eingabe solcher Codes zählt dort als
Fehlversuch. Nur im Notfall und mit Hinweis an die Nutzer; der Schlüssel bleibt
in der `.env` (ältere Images ignorieren die Variable).

**Listen mit und ohne Aufrufer.** Images vor dem Vertragsstand mit Aufrufern lesen
`TCMS_SERVICE_TOKENS` und `TCMS_ACTOR_PUBLIC_KEYS` ohne Aufrufer, neuere nur mit;
jedes weist die andere Form beim Start ab. Welche gilt, liest die CLI aus dem Vertrag
des Commits, dessen Images starten (`packages/tcms-contract/vertragsstand.json`), und
stellt beide Listen unmittelbar vor dem Start von `tcms-api` um:

- `deploy` und `update` ergänzen den Aufrufer `kanzlei` und nehmen den Zugang des
  Portals auf. Token, Schlüssel und `kid` der Kanzlei bleiben gleich, app und worker
  brauchen dafür keinen Neustart. Bricht der Lauf ab, setzt der nächste ihn fort.
- `rollback` auf einen älteren Stand schreibt die Listen wieder ohne Aufrufer, nur mit
  den Einträgen der Kanzlei. Der Zugang des Portals bleibt in der `.env` und gilt mit
  dem nächsten `update` wieder. Dasselbe geschieht, wenn eine Aktivierung scheitert und
  die bisherigen Images zurückkehren.
- Eine offene Rotation der Kanzlei (Abschnitt 5) übersteht beide Richtungen; derselbe
  Befehl setzt sie danach fort. Eine offene Rotation des Portals verhindert den
  `rollback` auf einen Stand ohne Aufrufer: zuerst abschließen.
- Auch wer `tcms-api` von Hand neu erzeugt (`./taxtronik compose --profile tcms up …`),
  bekommt die passende Form, dann nach dem zuletzt erfolgreichen Stand. `start` und
  `restart` behalten Container und Listen.
- Ist eine Liste ungültig (gemischte Form, fremder Aufrufer, andere Arten), startet
  nichts, und nichts wird geändert; `doctor` nennt sie.

Vorwärts geht es nach einem solchen `rollback` mit `update`, nicht mit einem zweiten
`rollback`: Die ältere CLI kennt die neue Form nicht.
Schaltet sie den Dienst ab, bleibt der Zugang des Portals stehen, bis das nächste
`update` ihn leert.

Maßgeblich ist immer der Commit, nicht das Image. Im Source-Kanal muss der lokale Tag
deshalb zum ausgecheckten Stand gehören. Scheitert dort ein Update, nachdem derselbe
Tag neu gebaut wurde, bringt nur `deploy` Image und Listen wieder zusammen.

**Wie TCMS-Images in die Registry kommen.** Das TCMS-Repository baut
`tcms-api` und `tcms-migrate` in seinem eigenen Release-Workflow (gepinnte
Basis, Trivy-Gate, OCI-Labels `org.opencontainers.image.version`
= TCMS-Version und `org.opencontainers.image.revision` = TCMS-Commit) und
schiebt sie write-once nach `${REGISTRY}/${OWNER}/tcms-api:<version>` bzw.
`…/tcms-migrate:<version>` derselben Registry wie Web und Worker. Die
gemeldeten Digests übernimmt ein kanzleikonsole-Commit in
`infra/compose/tcms-release.env`. Der Release-Workflow der kanzleikonsole
prüft vor jedem Build, dass beide Digests in der Registry existieren und das
Versionslabel tragen (`scripts/release/verify-tcms-pins.sh`); ohne Pins läuft
der Release ohne Tax-CMS. `build-images.yml` enthält bewusst keine
TCMS-Platzhalter, weil die Quellen nur im TCMS-Repository liegen.

## 4. Einrichtung und Prüfung

```bash
./taxtronik tcms setup                    # interaktiv: managed | external | disabled
./taxtronik tcms setup managed            # nicht-interaktiv
./taxtronik tcms setup external           # fragt URL und Dienst-Token (verdeckt)
./taxtronik tcms status                   # Modus, Container, Netze, kids, Code-Schlüssel – ohne Werte
./taxtronik doctor                        # enthält die TCMS-Prüfungen
```

**managed.** `setup` erzeugt fehlende Geheimnisse und lässt vorhandene
unverändert: drei getrennte Datenbankpasswörter, den Code-Schlüssel
`TCMS_CODE_SCHLUESSEL` und je Aufrufer ein Dienst-Token und ein
Ed25519-Schlüsselpaar mit neuem `kid` (`kk-<Datum>-<Fingerabdruck>`, wie
`pnpm akteur:schluessel` im TCMS-Repo).

**Zugang je Aufrufer.** Kanzlei (app und worker) und Mandantenportal haben je einen
eigenen Zugang. Der Dienst nimmt vom Portal nur Bestätigungen für Mandanten an; dessen
Zugang öffnet weder Kanzleiseiten noch `GET /v1/health`.

| Aufrufer  | Variablen in der `.env`                                                                  | im Container (jeweils nur der eigene)                                       | Akteursarten        |
| --------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------- |
| `kanzlei` | `TCMS_SERVICE_TOKEN`, `TCMS_ACTOR_PRIVATE_KEY`, `TCMS_ACTOR_KEY_ID`                      | app, worker: dieselben Namen                                                | `KANZLEI`, `SYSTEM` |
| `portal`  | `TCMS_PORTAL_SERVICE_TOKEN`, `TCMS_PORTAL_ACTOR_PRIVATE_KEY`, `TCMS_PORTAL_ACTOR_KEY_ID` | portal: `TCMS_SERVICE_TOKEN`, `TCMS_ACTOR_PRIVATE_KEY`, `TCMS_ACTOR_KEY_ID` | `MANDANT`           |

`tcms-api` bekommt beide als Listen: `TCMS_SERVICE_TOKENS=kanzlei:<token>,portal:<token>`
und `TCMS_ACTOR_PUBLIC_KEYS=kanzlei:<kid>:KANZLEI+SYSTEM=<SPKI>,portal:<kid>:MANDANT=<SPKI>`.
`setup managed`, `deploy`, `update` und `./taxtronik doctor --fix` erzeugen einen
fehlenden Zugang des Portals; einen ungültigen ersetzen sie nicht, sondern nennen ihn.

Der **Code-Schlüssel** (TCMS s8, Hinweis H5) entsteht genau einmal: 32
Zufallsbyte als base64url ohne Padding (43 Zeichen, `openssl rand` in eine
Pipe). Der Dienst verwendet den Eintrag als Zeichenkette, nicht dekodiert.
`setup`, `deploy` und `update` erzeugen ihn nur, wenn er fehlt, und ersetzen
einen vorhandenen nie, denn ein neuer Schlüssel ließe alle offenen Codes
ablaufen. Bricht `setup` ab, findet der nächste Lauf den bereits geschriebenen
Schlüssel und erzeugt keinen zweiten. Ein vorhandener Wert muss das Format des
Dienstes erfüllen (Komma-Liste ohne Leerzeichen, je Eintrag 32–512 Zeichen aus
`A-Z a-z 0-9 - . _ ~ + /`, `=` nur am Ende, mindestens 8 verschiedene Zeichen,
kein Platzhalter, keine Doppelten) und darf keinem Dienst-Token oder
TCMS-Passwort gleichen; sonst bricht `setup` bzw. `deploy`/`update` ab, ohne
die `.env` zu ändern und ohne den Wert zu nennen. Ausgegeben wird nur die
Kennung `csk:<16 Hex-Zeichen>` (Anfang des SHA-256; nicht die
`codeSchluesselId` des Dienstes). Der private Schlüssel ist
PKCS#8-DER als base64 (`TCMS_ACTOR_PRIVATE_KEY`), der öffentliche SPKI-DER als
base64 in `TCMS_ACTOR_PUBLIC_KEYS`, exakt die Formate von
`parsePrivatenSchluessel`/`parseSchluesselListe`. Erzeugt wird mit
`openssl genpkey -algorithm ed25519`; kein Schlüssel und kein Passwort steht
dabei in einer Kommandozeile oder Datei außer der `.env` (`0600`). Auf einer
installierten Instanz startet `setup` danach `tcms-db`, den Migrationsschritt
(Exit-Code wird ausgewertet) und `tcms-api` und erzeugt app und worker neu;
sonst übernimmt `./taxtronik deploy` den Start (`--no-start` erzwingt das).
Im Release-Kanal setzt `setup` die Image-Werte aus den Pins des installierten
Release-Stands.

**external.** `setup` verlangt eine HTTPS-URL ohne Zugangsdaten und ein
Dienst-Token (32–512 Zeichen, kein Platzhalter), fragt nach einem eigenen für das
Mandantenportal (leer: hier erzeugt) und erzeugt bei Bedarf beide Schlüsselpaare.
Danach nennt es die Einträge beider Aufrufer, die die Betreiber des externen Tax-CMS
in `TCMS_ACTOR_PUBLIC_KEYS` und `TCMS_SERVICE_TOKENS` hinterlegen: die öffentlichen
Schlüssel im Wortlaut, von den Tokens nur Aufrufer und Ablageort. Tokens auf einem
geschützten Weg übergeben. `deploy` und `update` geben dieselben Einträge aus. Bis der
Zugang des Portals dort hinterlegt ist, zeigen nur dessen Tax-CMS-Seiten „derzeit nicht
erreichbar“; die Kanzlei arbeitet weiter.
Ein neues Paar entsteht nur hier und im Initialsetup, nie bei `deploy` oder
`update`: Fehlt der private Schlüssel oder seine Kennung (`kid`), brechen beide
ab, bevor sie etwas ändern, und nennen den Wert. Dann die `.env` aus der
Sicherung ergänzen; nur wenn der Schlüssel verloren ist, `setup external`
ausführen und den neuen Eintrag beim externen Tax-CMS hinterlegen. Ersetzt
`setup` dabei einen gültigen Schlüssel ohne Kennung, nennt es den öffentlichen
Schlüssel, der nicht mehr gilt.
TaxTronik startet und aktualisiert dort nichts. Der Wechsel von `managed` zu
`external` geht nur über `disable`; beim Wechsel von `external` zu `managed`
erzeugt `setup` ein neues Dienst-Token, statt das des externen Betreibers
weiterzuverwenden.

**Initialsetup.** `./taxtronik deploy` fragt bei einer neuen Installation
nach dem Tax-CMS (Standard: deaktiviert). Bestehende Installationen ohne Wert
werden bei `deploy`/`update` als `disabled` festgeschrieben und nie gefragt.

**doctor** prüft je Modus, ohne Werte auszugeben:

- alle Modi: gültiger Modus; bei `disabled` keine Zugangswerte mehr in `.env`,
- `managed`: Datenbankpasswörter vorhanden und paarweise sowie von den
  kanzleikonsole-Rollen verschieden, Form der Listen, je Aufrufer Token-Format,
  aktuelles Token gelistet, `kid` mit den richtigen Akteursarten gelistet und der
  gelistete öffentliche Schlüssel passend zum privaten (openssl), Image-Werte je
  Kanal; Listen noch ohne Aufrufer → `WARN` bis zum nächsten `update`; im laufenden
  Betrieb Container (`tcms-db`/`tcms-api` healthy, `tcms-migrate` mit Exit 0),
  beide Netze `internal`, `tcms-db` nur im Backend-Netz, app/worker **nicht**
  im Backend-Netz (sonst `FEHLT`),
- `managed`, Code-Schlüssel: fehlt, Format ungültig oder gleich einem Token
  bzw. Passwort → `FEHLT` (damit brechen auch `deploy`/`update` in der
  `.env`-Vorbereitung ab, bevor ein Dienst gestoppt wird); mehrere Einträge
  ohne Rotationszustand, unterbrochener Start, beschädigter Zustand oder
  fälliger Abschluss (`rotate-code-key --finish`) → `WARN`; laufende Rotation →
  `OK` mit dem frühesten Abschluss. Geprüft werden nur Vorhandensein, Format und
  Anzahl der Einträge, nie ein Wert. `tcms status` nennt zusätzlich die
  Kennungen (`csk:…`), welcher Eintrag signiert, und den Rotationsstand.
- `managed`, Datenbank: fehlt, leer trotz früherer Sicherungen, ohne
  Migrationsstand oder nicht lesbar → `FEHLT`; Reste einer Wiederherstellung →
  `WARN` (Abschnitt 7),
- Vertragsstand (`TCMS_VERTRAG`): gleich → `OK`, sonst `WARN` mit der älteren
  Seite. Bei `managed` aus der Ausgabe des Healthchecks von `tcms-api`, bei
  `external` aus derselben Antwort wie `TCMS_HEALTH`,
- `external`: HTTPS-URL, Token- und Schlüsselformat sowie `GET /v1/health` mit
  Token. Das Token geht nur über stdin an `curl --config -`, nie als Argument.

## 5. Rotation mit Überlappung

```bash
./taxtronik tcms rotate-token                      # Zugang der Kanzlei (app, worker)
./taxtronik tcms rotate-key
./taxtronik tcms rotate-token --aufrufer portal    # Zugang des Mandantenportals
./taxtronik tcms rotate-key --aufrufer portal
```

Jede Rotation betrifft genau einen Aufrufer; der andere behält Token und Schlüssel.
Neu starten nur `tcms-api` und die Dienste dieses Aufrufers: app und worker oder
das Portal. Beide Befehle folgen der Schnittstelle und laufen ohne Ausfall:

1. neues Token bzw. Schlüsselpaar (neuer `kid`) erzeugen und an die Liste des
   Dienstes anhängen → `tcms-api` neu starten (akzeptiert alt und neu),
2. `TCMS_SERVICE_TOKEN` bzw. `TCMS_ACTOR_PRIVATE_KEY`/`TCMS_ACTOR_KEY_ID`
   (Portal: `TCMS_PORTAL_…`) umstellen → app und worker bzw. das Portal neu starten,
3. warten (Schlüssel: mindestens 300 s nach diesem Neustart, weil
   Bestätigungen bis zu 120 s leben; Token: keine Wartezeit, alte Prozesse
   existieren nicht mehr),
4. alten Eintrag entfernen → `tcms-api` neu starten.

Der Ablauf ist wiederaufnehmbar: `.taxtronik.tcms-rotation` (`0600`, ohne
Geheimnisse) hält Art, Aufrufer, Phase, `kid` bzw. Token-Kennung (`tok:` + 16 Hex-Zeichen
SHA-256) und den Umstellungszeitpunkt. Neue Geheimnisse liegen bis zur
Umstellung als `*_NEXT` in der `.env`. Bricht ein Schritt ab (Neustart
scheitert, Strg-C während der Wartezeit), setzt derselbe Befehl an der
richtigen Stelle fort, ohne neue Geheimnisse zu erzeugen und ohne die
Wartezeit zu verkürzen. Eine zweite Rotation startet erst nach Abschluss der
laufenden, auch für den anderen Aufrufer. Vor dem Start muss jede Liste je Aufrufer
genau den aktuellen Eintrag enthalten. `tcms status` nennt je Aufrufer Akteursarten,
Zahl der Tokens und `kid`, nie einen Wert.

Beide Befehle starten Dienste neu und laufen deshalb nie neben `deploy`,
`update`, `rollback`, einem Restore oder einer Sicherung
([Tag-2-Betrieb](day-2-operations.md)). Nur in der Wartezeit von `rotate-key`
darf ein anderer Lauf starten; danach liest die Rotation `.env` und Zustand neu
und entfernt erst dann den alten Schlüssel. Ist inzwischen ein `tcms restore`
gescheitert, bleibt er gültig, bis die Wiederherstellung gelungen ist und
derselbe Befehl erneut läuft.

Datenbankpasswörter und das externe Tax-CMS: siehe
[Secret-Rotation](secret-rotation.md#tax-cms-tcms).

### Code-Schlüssel (7 Tage Überlappung)

```bash
./taxtronik tcms rotate-code-key            # Start (auch --start)
./taxtronik tcms rotate-code-key --finish   # frühestens 7 Tage später
```

Der Dienst signiert neue Bestätigungscodes mit dem ersten Eintrag von
`TCMS_CODE_SCHLUESSEL` und prüft mit allen. Ein Code gilt 7 Tage; so lange
muss der alte Schlüssel in der Liste bleiben, sonst laufen offene Codes ab.

1. **Start:** neuen Schlüssel erzeugen (32 Byte base64url, verschieden vom
   alten und von allen Tokens und Passwörtern), `TCMS_CODE_SCHLUESSEL=NEU,ALT`
   setzen, `tcms-api` neu starten. Ab dem erfolgreichen Neustart läuft die
   Frist; die CLI nennt den frühesten Abschluss (UTC). Eine Erinnerung für
   diesen Zeitpunkt setzen.
2. **Abschluss** (`--finish`) frühestens 7 Tage nach diesem Neustart: `ALT`
   entfernen, `tcms-api` neu starten. Vorher bricht der Befehl mit dem
   frühesten Zeitpunkt und der Restzeit ab und ändert nichts.

Vorzeitig nur bewusst:
`./taxtronik tcms rotate-code-key --finish --force --confirm-expiry OFFENE_CODES_LAUFEN_AB`.
Die CLI warnt dann: Offene Codes, die mit dem alten Schlüssel ausgestellt
wurden, laufen ab; betroffene Personen fordern einen neuen Code an (höchstens 5
je Stunde). `--force` ohne genau dieses Wort oder ohne `--finish` bricht vor
jeder Wirkung ab.

Der Zustand liegt in `.taxtronik.tcms-code-key-rotation` (`0600`): Phase
(`prepared` bis zum erfolgreichen Neustart, dann `published`), Kennungen von
alt und neu (`csk:` + 16 Hex-Zeichen SHA-256) und die Zeitpunkte von Start und
Neustart, nie ein Schlüssel. Scheitert der Neustart, setzt derselbe Befehl fort,
ohne einen zweiten Schlüssel zu erzeugen; bricht der Start ab, bevor der neue
Schlüssel in der `.env` steht, beginnt der nächste Lauf neu. Die Datei ist von
`rotate-token`/`rotate-key` unabhängig: Token und Akteursschlüssel lassen sich
während der 7 Tage rotieren. Fehlt die Datei bei zwei Einträgen (etwa nach einer
Wiederherstellung ohne sie), ist der Startzeitpunkt unbekannt: `--finish` geht
dann nur mit `--force` und dem Bestätigungswort und behält den ersten Eintrag.

## 6. Abschalten

`./taxtronik tcms disable` setzt `TCMS_DEPLOYMENT=disabled`, leert Token,
Schlüssel (auch den Code-Schlüssel) und URL, erzeugt app und worker ohne TCMS neu und entfernt danach
die TCMS-Container und -Netze. Das Volume `tcms-db-data` und die
`TCMS_DB_*`-Passwörter bleiben erhalten (Daten, Rollen, Superuser-Passwort des
Volumes); gelöscht wird nur bewusst von Hand.

## 7. Backup und Restore

Im verwalteten Modus sichert die CLI die TCMS-Datenbank wie die
Hauptdatenbank: `pg_dump --format=custom` im Container `tcms-db` (lokaler
Socket, kein Passwort), Datei `tcms-db-<Zeit>.dump` mit Modus `0600` und
`.sha256` daneben unter `backups/`, danach Upload beider Dateien in den
Bucket `backups` (`tcmsdump/JJJJ/MM/TT/`, 90-Tage-Lifecycle; S3-Zugang nur per
Namen an den Container). Ohne `.sha256` wird nichts hochgeladen, und ein
Restore verlangt sie: Aus dem Bucket immer Dump und `.sha256` zusammen holen. Gesichert wird bei `./taxtronik backup`, im Update-Pflichtbackup
vor jeder Code-Änderung, vor jedem TCMS-Migrationsschritt mit vorhandenem
Schema, mit `./taxtronik tcms backup` und **täglich nach Zeitplan**.

**Zeitplan.** Die Hauptdatenbank sichert der Worker-Job
`backup-run` täglich um 01:00 UTC; der Staleness-Alarm des `health-alert`
meldet, wenn die letzte Sicherung älter als 26 Stunden ist. Der Worker
erreicht die TCMS-Datenbank wegen der Netztrennung absichtlich nicht; den
täglichen TCMS-Lauf plant deshalb die CLI als Host-Cron des Benutzers, der
`./taxtronik` ausführt:

```
# >>> taxtronik tcms-backup (verwaltet von ./taxtronik, nicht von Hand aendern) >>>
30 1 * * * cd '<Checkout>' && ./taxtronik tcms backup --zeitplan >'<backups>/tcms-zeitplan/zeitplan.log' 2>&1
# <<< taxtronik tcms-backup <<<
```

- Eingetragen bzw. aktualisiert wird der Block automatisch von
  `./taxtronik tcms setup managed`, `deploy` und `update` (nach einem gesunden
  `tcms-api`); `./taxtronik tcms disable` entfernt ihn. Andere Einträge der
  crontab bleiben unberührt. Von Hand: `./taxtronik tcms backup-schedule
install|remove|status`. 01:30 Host-Zeit, also nach dem Hauptdump; das
  Protokoll enthält nur den letzten Lauf (ohne Werte).
- Wer selbst plant (systemd-Timer, externe Orchestrierung), setzt
  `TCMS_BACKUP_SCHEDULE=off` und ruft `./taxtronik tcms backup --zeitplan`
  täglich auf. Fehlt `crontab` auf dem Host, bricht deploy nicht ab; doctor
  meldet dann den fehlenden Zeitplan.
- **Aufbewahrung:** im Bucket wie der Hauptdump 90 Tage (Lifecycle
  `expire-backups-90d`, gilt für alle Präfixe); lokal hält der Zeitplan in
  `backups/tcms-zeitplan/` die neuesten `TCMS_BACKUP_KEEP` Sicherungen
  (Standard 14, 1–365) und löscht ältere Paare aus Dump und `.sha256` – nur in
  diesem Verzeichnis, auch wenn Dump oder Upload scheitern: So schafft ein Lauf
  auf voller Platte Platz für den nächsten. Der Dump des laufenden Laufs bleibt
  immer. Manuelle, Update- und Vor-Migrations-Dumps unter `backups/` rotiert
  TaxTronik nicht.
- **Upload scheitert:** Der Dump entsteht vor jedem Zugriff auf den Bucket und
  bleibt lokal. Der Lauf prüft den Object Store, versucht den Upload einmal
  erneut und endet sonst mit Fehler und ohne Stempel; rotiert wird trotzdem,
  damit die Platte nicht vollläuft. Eine leere Datei
  `<dump>.nur-lokal` kennzeichnet Dumps, die noch nicht im Bucket sind; `doctor`
  zählt sie (`WARN TCMS_BACKUP_UPLOAD`). Der nächste erfolgreiche Lauf mit
  demselben Zielverzeichnis lädt sie nach. Löscht die Rotation einen solchen
  Dump, steht „war nicht im Bucket“ im Protokoll.
- **Überwachung:** Nach jedem erfolgreichen TCMS-Dump samt Upload (jeder
  Anlass außer `backup-full`) hält `.taxtronik.tcms-backup-stamp` (Modus
  `0600`, nur Zeitpunkt und Dateiname) die Sicherung fest. `./taxtronik doctor`
  meldet `WARN TCMS_BACKUP`, wenn sie älter als 26 Stunden ist oder keine
  erfasst ist, und `WARN TCMS_BACKUP_ZEITPLAN`, wenn der Zeitplan fehlt oder
  veraltet ist (bei `TCMS_BACKUP_SCHEDULE=off` nur `INFO`), sowie
  `WARN TCMS_BACKUP_NODE`, wenn cron kein passendes Node.js findet.
  `backup-full` stoppt `tcms-api` zusammen mit App, Worker und n8n und legt den
  Dump in das verschlüsselte Archiv. Ohne verwaltetes Tax-CMS ändert sich an den
  Backups nichts.
- **Full-Backup:** Bei offenem Restore oder leerer, fehlender oder unlesbarer
  TCMS-Datenbank verweigert `backup-full`, bevor es Dienste stoppt. Den Stempel
  nimmt es in das Archiv auf, damit `deploy` auf einem neuen Host nicht leer
  beginnt. Fehlt er am Host (Zeitplan aus, Bucket nie erreicht), entsteht er im
  Archiv aus dem TCMS-Dump; weggelassen wird er nur, wenn die Datenbank leer ist
  und die Sicherung, die er nennt, nachweislich keine Tabelle enthält. Wird
  `tcms-api` danach nicht gesund, startet die Konsole trotzdem; der Lauf endet
  mit Fehler und nennt den Befehl zum Nachholen.

### Wiederherstellung

```bash
./taxtronik tcms restore --file <dump> --confirm-overwrite RESTORE_TCMS_DATABASE
```

Der Dump wird in eine **neue** Datenbank `tcms_restore_neu` eingespielt, dort
migriert und geprüft. Erst dann benennt die CLI beide Datenbanken in einer
Transaktion um und startet `tcms-api`. Die einzelnen Schritte stehen im
[Disaster-Recovery-Runbook](disaster-recovery.md#schritt-37-tax-cms-datenbank-verwaltet).

- **Abbruch vor dem Tausch** (Fehler, Strg-C, `kill`, Verbindungsabbruch): Die
  bisherige Datenbank ist unverändert, `tcms-api` ist gestoppt. Die Meldung
  nennt beide Wege: Restore wiederholen oder mit dem bisherigen Stand
  weiterarbeiten
  (`./taxtronik compose --profile tcms up -d --no-deps tcms-api`).
- **Nach dem Tausch** gilt der neue Stand. Wird nur `tcms-api` nicht gesund,
  bleibt die bisherige Datenbank als `tcms_vor_restore_<Zeit>` in `tcms-db` und
  der Dump davon unter `backups/tcms-pre-restore/`; die Meldung nennt den
  Befehl zurück. Sobald `tcms-api` gesund ist, löscht die CLI die bisherige
  Datenbank.
- **Kein gültiger Stand:** Fehlt die Datenbank `tcms`, ist sie leer, ohne
  Migrationsstand oder beschädigt, legt der Restore vor dem Einspielen den
  Merker `.taxtronik.tcms-restore` an und entfernt ihn nach dem Tausch.
  Solange er steht, verweigern `deploy`, `update`, Rollback, Rotationen, jede
  TCMS-Sicherung und jeder Start von `tcms-api` oder `tcms-migrate` und nennen
  den Restore als nächsten Schritt. App und Worker laufen weiter;
  `tcms status` und `doctor` zeigen den Zustand. Den Merker nicht löschen,
  sondern den Restore wiederholen, auch mit einem anderen Dump.
- **Beschädigte Datenbank:** Lässt sich der bisherige Stand nachweislich nicht
  lesen, hindert das die Wiederherstellung nicht. Er bleibt als
  `tcms_ungesichert_<Zeit>` in `tcms-db`, bis er von Hand gelöscht wird
  (`doctor` nennt Namen und Befehl). Ist er lesbar und nur die
  Sicherungsablage voll oder nicht beschreibbar, bricht der Restore ab, ebenso
  wenn der Datenbankserver nicht antwortet oder nicht schreiben kann.
- **Speicherplatz:** Bis zum Tausch liegen beide Datenbanken im Volume von
  `tcms-db`, dazu ein Dump des bisherigen Stands in der Sicherungsablage.
  Reicht der Platz nicht, bricht der Restore vor dem Tausch ab.
- **Gleichzeitig:** Während ein Restore läuft, verweigern ein zweiter Restore,
  `deploy`, `update` und jeder Start von `tcms-api`; die Sicherung des noch
  aktiven Stands bleibt möglich.

### Erster Start

Eine leere TCMS-Datenbank gilt nur dann als erster Start, wenn es weder den
Sicherungsstempel `.taxtronik.tcms-backup-stamp` noch einen Dump
`tcms-db-*.dump` in `backups/`, `backups/tcms-zeitplan/` oder
`backups/tcms-pre-restore/` gibt (nachweislich leere Dumps zählen nicht).
Sonst fehlen Daten: `deploy`, `update` und die Sicherung brechen ab und
verweisen auf den Restore.

Für einen bewussten Neubeginn mit leerer Datenbank den Stempel, diese Dumps und
gegebenenfalls den Merker `.taxtronik.tcms-restore` an einen anderen Ort
verschieben (nicht löschen), dann `./taxtronik deploy`.

**Geheimnisse und Code-Schlüssel.** Alle TCMS-Geheimnisse (Datenbankpasswörter,
Tokens, privater Akteursschlüssel, `TCMS_CODE_SCHLUESSEL`) stehen nur in der
`.env` (`0600`). Die TCMS-Dumps (`backup`, Update-Pflichtbackup,
`tcms backup`, vor einer Migration) enthalten keines davon; vom Code-Schlüssel
liegen in der Datenbank nur der HMAC der offenen Codes und die abgeleitete
Kennung `codeSchluesselId`. `backup-full` legt die `.env` und den Zustand
laufender Rotationen (`.taxtronik.tcms-code-key-rotation`,
`.taxtronik.tcms-rotation`) in das age-verschlüsselte Archiv. Darüber hinaus gehört die `.env` wie jede
Konfiguration in den Tresor außerhalb von TaxTronik
([Disaster-Recovery](disaster-recovery.md)).

**Verlust des Code-Schlüssels** kostet keine Daten: Codes, deren Schlüssel
nicht mehr in der Liste steht, gelten als abgelaufen. Freigeben ergibt „Der
Code ist abgelaufen“ ohne Fehlversuch, der nächste Abruf verwirft die offenen
Code-Mitteilungen (`CODE_ABGELAUFEN`), und die Person fordert einen neuen Code
an (höchstens 5 je Stunde). Vorgehen: `TCMS_CODE_SCHLUESSEL` in der `.env`
leeren und `./taxtronik tcms setup managed` ausführen (neuer Schlüssel,
Neustart von `tcms-api`; die CLI warnt, dass offene Codes ablaufen). Dasselbe gilt, wenn ein Dump eingespielt wird, dessen
Codes mit einem inzwischen entfernten Schlüssel ausgestellt wurden. Bei
Verdacht auf Offenlegung sofort rotieren und vorzeitig abschließen
(`rotate-code-key`, dann `--finish --force --confirm-expiry
OFFENE_CODES_LAUFEN_AB`): Mit Schlüssel und Datenbank zusammen ließen sich die
10⁶ möglichen Codes offline durchprobieren; das Ablaufen offener Codes ist dann
gewollt.

## 8. Variablen

| Variable                                                                                 | Inhalt                                                                                      |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `TCMS_DB_SUPERUSER_PASSWORD`, `TCMS_DB_OWNER_PASSWORD`, `TCMS_DB_APP_PASSWORD`           | Passwörter von `tcms`, `tcms_owner`, `tcms_app`; nur `managed`                              |
| `TCMS_SERVICE_TOKENS`                                                                    | `<Aufrufer>:<Token>`, kommagetrennt; je Aufrufer ein Eintrag, zwei nur während der Rotation |
| `TCMS_ACTOR_PUBLIC_KEYS`                                                                 | `<Aufrufer>:<kid>:<Akteursarten>=<SPKI-base64>`, sonst wie die Token-Liste                  |
| `TCMS_PORTAL_SERVICE_TOKEN`, `TCMS_PORTAL_ACTOR_PRIVATE_KEY`, `TCMS_PORTAL_ACTOR_KEY_ID` | eigener Zugang des Mandantenportals; ebenso mit `_NEXT` während einer Rotation              |
| `TCMS_CODE_SCHLUESSEL`                                                                   | Code-Schlüssel (HMAC der Bestätigungscodes); `NEU,ALT` nur während `rotate-code-key`        |
| `TCMS_SERVICE_TOKEN_NEXT`, `TCMS_ACTOR_PRIVATE_KEY_NEXT`, `TCMS_ACTOR_KEY_ID_NEXT`       | nur während einer Rotation bis zur Umstellung; danach leer                                  |
| `TCMS_VERSION`, `TCMS_API_DIGEST_SUFFIX`, `TCMS_MIGRATE_DIGEST_SUFFIX`                   | Image-Tag und `@sha256:…`-Suffixe; im Release-Kanal aus dem signierten Stand                |
| `TCMS_API_MEM_LIMIT`, `TCMS_DB_MEM_LIMIT`, `TCMS_MIGRATE_MEM_LIMIT`                      | Speichergrenzen (Standard 512m, 1g, 256m)                                                   |
| `TCMS_DB_SHARED_BUFFERS`, `TCMS_DB_MAX_CONNECTIONS`, `TCMS_LOG_LEVEL`                    | Datenbank-Tuning und Log-Stufe des Dienstes                                                 |
| `TCMS_BACKUP_SCHEDULE`                                                                   | `auto` (Standard: täglicher Host-Cron der CLI) oder `off` (eigene Planung)                  |
| `TCMS_BACKUP_KEEP`                                                                       | lokal behaltene Sicherungen des Zeitplans in `backups/tcms-zeitplan/` (Standard 14)         |

## 9. Fehlerbilder

| Meldung                                                                                                             | Ursache und Abhilfe                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TCMS_… fehlt - ./taxtronik tcms setup` (bei jedem Compose-Aufruf)                                                  | `managed` ohne vollständige Konfiguration: `./taxtronik tcms setup` ausführen oder `./taxtronik tcms disable`.                                                                                                                                                                                     |
| `TCMS_DEPLOYMENT muss managed, external oder disabled sein`                                                         | Tippfehler in `.env`; Wert korrigieren.                                                                                                                                                                                                                                                            |
| `TCMS_CODE_SCHLUESSEL: … Der vorhandene Wert wird nicht ersetzt`                                                    | Code-Schlüssel ungültig oder gleich einem Token/Passwort. Von Hand korrigieren oder bewusst leeren und `./taxtronik tcms setup managed` ausführen (neuer Schlüssel: offene Codes laufen ab, Abschnitt 4).                                                                                          |
| `tcms-migrate fehlgeschlagen` beim ersten Rollout von TCMS s8                                                       | Meist der CHECK der Migration `nachricht_abgerufen` bei Altbestand (Abschnitt 3, erster Rollout). `tcms-api` läuft auf dem bisherigen Stand weiter; Zeilen nur lesend zählen und an die TCMS-Betreuung geben.                                                                                      |
| `Registry-Compose verweigert: … verankert kein TCMS-Release`                                                        | Der installierte Release gibt keine TCMS-Images frei. Auf einen Release mit TCMS aktualisieren oder `tcms disable`.                                                                                                                                                                                |
| `Registry-Compose verweigert: TCMS-Images … weichen … ab`                                                           | `.env` oder Prozessumgebung nennt andere Digests als der signierte Stand. Nicht von Hand ändern; deploy/update/rollback nutzen.                                                                                                                                                                    |
| `TCMS_SERVICE_TOKENS: Eintrag 1 …` (Log), danach `… abgebrochen: verwaltetes Tax-CMS ist nicht bereit`              | Der Release nennt Tax-CMS-Images mit anderem Vertragsstand als seine Konsole. `tcms-api` läuft wieder mit dem bisherigen Image, Daten sind unverändert. Wiederholen hilft nicht: ohne neue Migrationen `./taxtronik rollback <bisherige Version>`, sonst den berichtigten Release einspielen.      |
| `TCMS-Compose-Datei fehlt im Checkout`                                                                              | `managed` in einem Checkout ohne TCMS-Unterstützung (älterer Release): vorher `./taxtronik tcms disable`.                                                                                                                                                                                          |
| `Ein anderer Betriebslauf (…) ist noch nicht beendet`                                                               | Deploy, Update, Rollback, Sicherung, Restore, `doctor --fix` oder ein anderer `tcms`-Befehl läuft noch, auch das Aufräumen eines abgebrochenen. Dessen Ende abwarten, dann wiederholen; es wurde nichts geändert.                                                                                  |
| `Eine Rotation (…) ist nicht abgeschlossen`                                                                         | Denselben `rotate-…`-Befehl erneut ausführen; er setzt an der gespeicherten Phase fort.                                                                                                                                                                                                            |
| `Code-Schluessel-Rotation: Abschluss fruehestens …`                                                                 | Die 7 Tage seit dem Neustart mit `NEU,ALT` sind nicht um. Zum genannten Zeitpunkt `rotate-code-key --finish` wiederholen; nur bewusst vorzeitig mit `--force --confirm-expiry OFFENE_CODES_LAUFEN_AB` (offene Codes laufen ab).                                                                    |
| `Code-Schluessel-Rotation laeuft seit …`                                                                            | Ein Start ist schon veröffentlicht; erst `--finish`, dann neu starten.                                                                                                                                                                                                                             |
| `… muss vor einer Rotation genau das aktuelle … enthalten`                                                          | Liste enthält Fremdeinträge; mit `tcms status` prüfen und die Liste auf den aktuellen Eintrag zurückführen.                                                                                                                                                                                        |
| doctor: `haengt im TCMS-Backend-Netz`                                                                               | App/Worker wurden außerhalb der CLI mit falschem Netz gestartet; `./taxtronik tcms setup managed` erzeugt sie neu.                                                                                                                                                                                 |
| doctor: `WARN TCMS_VERTRAG …`                                                                                       | Dienst und Konsole haben verschiedene Vertragsstände. Die genannte ältere Seite aktualisieren (Abschnitt 3, „Passender Vertragsstand“).                                                                                                                                                            |
| doctor: `TCMS_HEALTH … nicht erreichbar` (external)                                                                 | URL, TLS-Kette oder Token prüfen; das externe Tax-CMS muss das Token in seiner Liste führen.                                                                                                                                                                                                       |
| _Einstellungen → Integrationen_: „Tax-CMS“ nicht erreichbar                                                         | Dieselbe Prüfung wie `services.tcms` in `/api/health/detail` (Dienst-Token, `GET /v1/health`): Container bzw. URL und Token prüfen. App und Worker laufen weiter; `/api/health` meldet den Ausfall nicht.                                                                                          |
| App-Log `tcms-abruf: Ablage nicht lesbar`; Anlagen antworten mit 503                                                | Der Objektspeicher der kanzleikonsole ist gestört, nicht das Tax-CMS: Object Store prüfen. An den Verweisen ändert sich nichts.                                                                                                                                                                    |
| `TCMS-Backup vor der Migration fehlgeschlagen; tcms-migrate laeuft nicht`                                           | Backup-Verzeichnis/S3 prüfen (`./taxtronik tcms backup`); ohne Backup wird nicht migriert.                                                                                                                                                                                                         |
| doctor: `WARN TCMS_BACKUP … aelter als 26 h` bzw. `keine erfolgreiche TCMS-Sicherung erfasst`                       | Der tägliche Lauf fehlt oder scheitert: `backups/tcms-zeitplan/zeitplan.log` lesen, `./taxtronik tcms backup-schedule status` prüfen, einmal `./taxtronik tcms backup` von Hand ausführen.                                                                                                         |
| doctor: `WARN TCMS_BACKUP_ZEITPLAN fehlt oder veraltet` bzw. `crontab fehlt`                                        | `./taxtronik tcms backup-schedule install` (nach einem Umzug des Checkouts ebenso); ohne cron auf dem Host selbst planen und `TCMS_BACKUP_SCHEDULE=off` setzen.                                                                                                                                    |
| doctor: `WARN TCMS_BACKUP_NODE cron findet kein Node.js …`                                                          | Node liegt nur im `PATH` der Anmeldung (etwa nvm); der geplante Lauf kann die `.env` nicht lesen und sichert nichts. Node als root nach `/usr/local/bin/node` verlinken oder eine `PATH`-Zeile oben in die crontab setzen.                                                                         |
| `TCMS_BACKUP_KEEP muss eine Ganzzahl von 1 bis 365 sein`                                                            | Wert in `.env` korrigieren; der Zeitplan-Lauf sichert vorher nicht.                                                                                                                                                                                                                                |
| `SHA-256 des Dumps stimmt nicht …` (restore)                                                                        | Dump beschädigt oder falsche Prüfsummendatei; anderen Dump wählen.                                                                                                                                                                                                                                 |
| `Die bisherige TCMS-Datenbank ist unveraendert; tcms-api ist gestoppt` (restore)                                    | Der Restore brach vor dem Tausch ab; die Ursache steht davor. Beheben und wiederholen oder mit dem genannten Befehl auf dem bisherigen Stand weiterarbeiten.                                                                                                                                       |
| `TCMS-Wiederherstellung nicht abgeschlossen (Merker …)`                                                             | Es gibt keinen gültigen TCMS-Stand. `./taxtronik tcms restore` wiederholen, gegebenenfalls mit einem anderen Dump (Abschnitt 7).                                                                                                                                                                   |
| `Die TCMS-Datenbank ist leer oder fehlt, aber es gab schon Daten` bzw. `Datenbank tcms fehlt in tcms-db`            | Kein erster Start: Volume verloren oder Datenbank gelöscht. Letzten Dump mit `./taxtronik tcms restore` einspielen; bewusster Neubeginn: Abschnitt 7, Erster Start.                                                                                                                                |
| `Datenbank tcms ist nicht lesbar`                                                                                   | Zuerst Speicherplatz im Volume von `tcms-db` und `docker logs taxtronik-tcms-db` prüfen: Auf voller Platte lehnt der Server auch eine gesunde Datenbank ab. Nur eine beschädigte Datenbank mit `./taxtronik tcms restore` ersetzen (Abschnitt 7).                                                  |
| doctor: `FEHLT TCMS_MIGRATE nicht erfolgreich`                                                                      | `tcms-api` läuft auf dem bisherigen Stand weiter. Ursache aus `./taxtronik compose --profile tcms logs tcms-migrate` beheben, dann `./taxtronik deploy` (sichert vorher).                                                                                                                          |
| `tcms-migrate startet nur ueber ./taxtronik deploy, tcms setup oder tcms restore`                                   | Der Schritt läuft nicht von Hand (Abschnitt 2). `./taxtronik deploy` sichert den Bestand und wiederholt ihn.                                                                                                                                                                                       |
| `Nach dem Full-Backup laeuft nicht alles wieder`                                                                    | Die Sicherung ist versiegelt und gültig. Je fehlendem Dienst die Ursache beheben und den genannten Befehl ausführen.                                                                                                                                                                               |
| `Ein TCMS-Restore laeuft bereits` bzw. `laeuft gerade`                                                              | Das Ende des laufenden Restores abwarten, dann erneut ausführen.                                                                                                                                                                                                                                   |
| `TCMS_ACTOR_PRIVATE_KEY fehlt oder ist ungueltig` bzw. `TCMS_ACTOR_KEY_ID fehlt oder ist ungueltig` (deploy/update) | Das Schlüsselpaar wird nie still ersetzt. Wert aus der Sicherung der `.env` zurücklegen; ist er verloren, den in der Meldung genannten `tcms setup` ausführen (Abschnitt 4).                                                                                                                       |
| doctor: `WARN TCMS_BACKUP_UPLOAD … nur lokal`                                                                       | Der Bucket war nicht erreichbar. Object Store prüfen, dann `./taxtronik tcms backup`; Dumps des Zeitplans lädt dessen nächster Lauf nach (Abschnitt 7).                                                                                                                                            |
| doctor: `WARN TCMS_DATENBANK_REST`                                                                                  | Rest eines Restores (`tcms_vor_restore_…`, `tcms_ungesichert_…`, `tcms_restore_neu`). Nach Prüfung mit dem genannten Befehl löschen.                                                                                                                                                               |
| Worker-Log `tcms-nachrichten: Abruf gescheitert` (`fehler`, `status`, `grund`)                                      | Dienst nicht erreichbar, Token/Schlüssel falsch (401) oder Antwort außerhalb des Vertrags. Der nächste Lauf (1 min) versucht es erneut; `tcmsRequestId` im Log des Dienstes nachsehen.                                                                                                             |
| Worker-Log `Zustellung nicht gemeldet, nächster Lauf`                                                               | Die Mitteilung ist angenommen bzw. gescheitert, die Meldung kam nicht an. Kein Handlungsbedarf: Der nächste Lauf meldet, ohne erneut zuzustellen.                                                                                                                                                  |
| Worker-Log `Versand nicht angenommen` (`grund`, `auftrag`)                                                          | Der Versandauftrag einer Mitteilung endete ohne Annahme durch den Mailserver (z. B. `FAILED`, `UNKNOWN`, `SKIPPED`). Das Tax-CMS zeigt „unzustellbar“; die Kanzlei adressiert neu. Bei `FAILED`/`UNKNOWN` den Mailversand der Kanzlei prüfen (Hinweis „E-Mail nicht versendet“ am Vorgang).        |
| Worker-Log `Mitteilung nicht zugestellt` (`grund`) und Hinweis „Mitteilung des Tax-CMS nicht zugestellt“            | Empfänger in TaxTronik nicht bestätigt (z. B. `KONTAKT_UNBESTAETIGT`: Kontakt hat sich nie im Portal angemeldet). Kontaktdaten korrigieren; nach 7 Tagen wird die Mitteilung als unzustellbar abgeschlossen und dem Tax-CMS so gemeldet (die Kanzlei sieht es an der Freigabe und adressiert neu). |
| Worker-Log `Mitteilung im Tax-CMS bereits abgeschlossen` (`meldung`, `status` 409)                                  | Das Tax-CMS kannte die Mitteilung schon als zugestellt bzw. unzustellbar (z. B. Meldung eines früheren Laufs). Gilt als erledigt; kein Handlungsbedarf. Häufen sich die Einträge, `tcmsRequestId` im Log des Dienstes prüfen.                                                                      |
| Worker-Log `voller Abruf ohne Einplanung`                                                                           | 50 zurückgestellte oder noch nicht versendete Mitteilungen belegen den Postausgang (älteste zuerst); neue kommen erst nach Korrektur, Versand oder nach 7 Tagen dran. Empfänger der Hinweise korrigieren bzw. den Mailversand prüfen.                                                              |
| Worker-Log `Lease verloren, Lauf beendet`                                                                           | Ein Lauf dauerte länger als der Lease (2 min, je Mitteilung verlängert) – meist ein sehr langsamer Dienst. Der nächste Lauf setzt fort; Doppelte schließt die Zustellzeile aus.                                                                                                                    |

## 10. Zustellung der Mitteilungen (Stufe 4)

Der Worker-Job `tcms-nachrichten-zustellen` holt jede Minute den Postausgang
des Tax-CMS ab (Freigabe angefordert, Bestätigungscode, Neuadressierung,
gemeldetes Ereignis), prüft die Empfänger gegen TaxTronik und plant Mails über
die Mail-Outbox bzw. In-App-Hinweise ein. „Zugestellt“ meldet er dem Dienst
erst, wenn der Mailserver des Anbieters die Mail angenommen hat
(`PROVIDER_ACCEPTED`; ein Hinweis an eine Kanzleiperson ist mit dem Anlegen
zugestellt) – mehr ist ohne Zustellbericht nicht feststellbar. Endet der
Versandauftrag anders (`FAILED`, `NO_RECIPIENT`, `PARTIAL_FAILURE`, `UNKNOWN`,
`SKIPPED`, auch nach Ablauf) oder ist die Mitteilung nicht zustellbar, meldet
er sie mit festem Grund als unzustellbar. Technik: [Anbindung, Abschnitt 8](../development/tcms-anbindung.md#8-zustellung-des-postausgangs-stufe-4).

- **Voraussetzungen:** Modul „Tax-CMS“ des Tenants an, `TCMS_DEPLOYMENT`
  `managed` oder `external`, Worker mit derselben `TCMS_*`-Konfiguration wie
  die App, `PORTAL_PUBLIC_URL` (oder `NEXTAUTH_URL`) für den Link ins Portal
  und funktionierender Mailversand der Kanzlei. Der Worker meldet sich als
  Systemakteur „Zustellung kanzleikonsole“ (Audit des Tax-CMS: „System: …“);
  seine ID je Tenant entsteht beim ersten Lauf in `tcms_systemakteur` und
  ändert sich nie.
- **Ein Lauf je Tenant:** Lease in `tcms_systemakteur` (2 Minuten, vor jeder
  Mitteilung verlängert). Mehrere Worker-Instanzen sind zulässig.
- **Zustand:** `tcms_nachricht_zustellung` (nur Owner): je Mitteilung Status
  `EINGEPLANT` (Versand läuft), `ANGENOMMEN`, `GESCHEITERT`, `ZURUECKGESTELLT`
  oder `UNZUSTELLBAR`, fester Grund, Zeitpunkte; keine Inhalte
  ([Anbindung, Abschnitt 8](../development/tcms-anbindung.md#8-zustellung-des-postausgangs-stufe-4)).
  Gemeldete Zeilen werden nach 30 Tagen gelöscht. Wird die
  Datenbank des Tax-CMS auf einen Stand vor einer Meldung zurückgesetzt, liefert
  sie gemeldete Mitteilungen erneut; innerhalb der 30 Tage verhindert die
  Zustellzeile eine zweite Zustellung, danach nicht.
- **Code:** liegt in TaxTronik nur Secret-Box-verschlüsselt im
  Versandauftrag und nur bis zum Endstatus (auch bei Fehlschlag); kein
  „Erneut senden“. Ein Neuversand entsteht im Tax-CMS (neuer Code bzw.
  Neuadressierung).
- **Prüfen:** Worker-Log `tcms-nachrichten-zustellen: done` mit Zählern
  (`abgerufen`, `eingeplant`, `angenommen`, `gescheitert`, `zurueckgestellt`,
  `unzustellbar`, `gemeldet`, `fehler`); Zustellstatus der Mails in der
  Mail-Outbox (Anlass „Tax-CMS: …“).

## 11. Portal-Meldungen mit offenem Ausgang (TCMS s10)

Meldet ein Kontakt im Portal ein Ereignis und bleibt der Ausgang offen
(Zeitlimit, Transport, 5xx, unlesbare Antwort), wiederholt TaxTronik die
Meldung mit demselben Idempotenzschlüssel und demselben Inhalt – nur für
dieselbe Person, beim erneuten Absenden des Formulars, beim nächsten Öffnen
der Meldeseite oder über „Jetzt erneut übermitteln“, und höchstens 23 Stunden
ab dem ersten Senden (das Tax-CMS hält den Schlüssel 24 Stunden). Technik:
[Anbindung, Abschnitt 8](../development/tcms-anbindung.md#8-zustellung-des-postausgangs-stufe-4)
und TCMS-NACHWEIS-001.

- **Zustand:** `tcms_portal_report` je Kontakt und Schlüssel (RLS je Tenant):
  Sendezeitpunkt, Versuche, Lease (mit Besitzer-Token `lease_token`: nur wer
  sie hält, markiert als gesendet und führt nach) und der Inhalt der
  Meldung – nur verschlüsselt, mit einem Schlüssel aus dem Anmeldegeheimnis
  des Portals. Wechselt dieses, sind offene Meldungen nicht mehr lesbar und
  werden wie abgelaufene behandelt; ein Re-Wrap entfällt.
  Die Zeile entfällt mit jeder Klärung; nach Ablauf des Fensters löscht sie
  der Worker-Job `tcms-nachrichten-zustellen` (Zähler `meldungenBereinigt` im
  Log `tcms-nachrichten-zustellen: done`), auch wenn das Tax-CMS gerade nicht
  konfiguriert ist. Nie gesendete Vorgänge (Abbruch vor dem Senden) löscht er
  nach 24 Stunden.
- **Ungeklärte Anlagen:** Wird die Meldung im Fenster nicht angenommen (oder
  meldet das Tax-CMS `IDEMPOTENZ_ABWEICHUNG`), bleiben ihre Anlagen gebunden
  – nie automatisch frei, denn das Ereignis kann existieren. Die Kanzlei sieht
  sie im Arbeitskorb („Ungeklärte Anlagen aus Portal-Meldungen“) und im
  Ereigniseingang des Mandanten; Admins und Partner ordnen sie dort einem
  Ereignis zu, wenn das Tax-CMS die Anlage für dieses Ereignis führt.
- **Freigabe ohne Ereignis (Oberfläche):** Admins und Partner
  mit Zugriff auf den Mandanten geben eine ungeklärte Anlage im
  Ereigniseingang mit **Freigeben** frei (Pflichtbegründung). TaxTronik fragt
  vorher das Tax-CMS (`GET /v1/mandanten/:mandantId/ereignis-anlagen?dokumentId=`,
  ab TCMS s11) und gibt nur frei, wenn es für die Dokument-ID keine
  Ereignis-Anlage nennt – auch keine an einem verworfenen Ereignis – und die
  Antwort genau diese Dokument-ID trägt; jeder Fehler lässt die Anlage
  gesperrt. Frühestens 23 Stunden und 10 Minuten nach dem ersten Senden der
  Meldung (Wiederholungsfenster plus Lease), nie bei einem laufenden oder nie
  gesendeten Meldevorgang. Die Freigabe setzt `release_reason = 'NOT_ATTACHED'`
  und `released_by` = handelnde Person und schreibt das Audit-Ereignis
  `tcms.anlage.freigegeben` (Begründung, Vorgangsnummer der Antwort des
  Dienstes).
- **Notfallweg (nur Betrieb):** Nur wenn die Freigabe in der Oberfläche nicht
  möglich ist (z. B. Tax-CMS dauerhaft nicht erreichbar oder abgeschaltet)
  und die Kanzlei auf anderem Weg festgestellt hat, dass das Tax-CMS keine
  Meldung mit dieser Anlage führt, gibt der Betrieb die Verknüpfung auf
  ihren schriftlichen Auftrag frei – als Owner, genau eine Zeile, mit der ID
  der beauftragenden Kanzleiperson. Dieser Weg schreibt kein Audit-Ereignis
  der kanzleikonsole; Auftrag, Begründung und Ausführung gehören deshalb ins
  Ticket bzw. Betriebsprotokoll. Die Kanzlei nennt Mandant und
  Dokumenttitel (wie im Ereigniseingang angezeigt); die Verknüpfung findet:

  ```sql
  SELECT r.id, r.document_id, d.title, r.created_at
    FROM public.tcms_document_reference r
    JOIN public.document d ON d.id = r.document_id
   WHERE r.tenant_id = '<Tenant-ID>'
     AND r.client_id = '<Mandanten-ID>'
     AND r.tcms_subject = 'EVENT'
     AND r.tcms_event_id IS NULL
     AND r.released_at IS NULL;
  ```

  ```sql
  BEGIN;
  UPDATE public.tcms_document_reference
     SET released_at = now(),
         released_by = '<Staff-ID der beauftragenden Person>',
         release_reason = 'NOT_ATTACHED'
   WHERE id = '<Verknüpfungs-ID>'
     AND tenant_id = '<Tenant-ID>'
     AND tcms_subject = 'EVENT'
     AND tcms_event_id IS NULL
     AND released_at IS NULL;
  -- Erwartet: UPDATE 1. Sonst ROLLBACK und Zeile prüfen.
  COMMIT;
  ```

  Die Freigabe ist endgültig (Trigger); danach lässt sich das Dokument
  wieder löschen und versionieren. Auftrag und Ausführung im Ticket bzw.
  Betriebsprotokoll festhalten.

- **Fehlerbilder:** App-Log `tcms-meldung: Ausgang offen, Wiederholung mit
demselben Schlüssel` (Dienst gestört, kein Handlungsbedarf),
  `tcms-meldung: Inhalt des Meldevorgangs nicht lesbar` (Secret-Box-Schlüssel
  ohne Re-Wrap entfernt: Schlüsselbund prüfen; nach dem Fenster wird die
  Anlage ungeklärt), Worker-Log `tcms-nachrichten: Meldevorgänge nicht
bereinigt` (Datenbank; der nächste Lauf versucht es erneut).
