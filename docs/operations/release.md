# Release- und Update-Prozess

Wie kommt ein Stand aus Git zum Kunden — und wie kommt man zurück, wenn etwas
schiefgeht?

## 1. Release erstellen (Vendor-Seite)

Das Release bildet einen durchgängigen Vertrag aus Tag-Commit, Web-Digest und
Worker-Digest. Die Betreiber-CLI löst Registry-Releases ausschließlich über das
gültig signierte Manifest auf und prüft die gezogenen Images gegen beide
Digests.

Releases sind Git-Tags nach SemVer (`vMAJOR.MINOR.PATCH`):

```bash
git tag -a v0.2.1 -m "Release 0.2.1"
git push forgejo v0.2.1
```

Der Tag-Push löst `.forgejo/workflows/release.yml` aus:

1. Verifiziert einen annotierten, strikten SemVer-Tag, den exakten Event-SHA
   und dass der Commit Bestandteil von `main` ist.
2. Ruft im selben Release-DAG die vollständigen Workflows `ci.yml` und
   `security.yml` auf genau diesem Tag-Commit auf. Damit sind Quality (Format,
   Guards, Fachkatalog), Lint, Typecheck, Unit-Tests, Ops-Skripte, DB/RLS,
   Backup→Restore, Upgrade-Pfad ab dem vorherigen Tag, die vollständige E2E-Suite,
   KoSIT-XRechnung, Deploy-Readiness, Dependency-Audit, Gitleaks und der
   Scan der produktiven Fremdimages einschließlich der ClamAV-Engine zwingende
   Promotion-Gates.
3. Baut erst danach `web` + `worker` mit `APP_VERSION=0.2.1` und dem Commit-SHA als
   Build-Args (sichtbar in Admin-UI und `/api/health/detail`).
4. Trivy-Scan: CRITICAL-CVEs mit verfügbarem Fix brechen das Release ab,
   HIGH wird rapportiert.
5. Push in die Forgejo-Container-Registry:
   `git.hirschmann-koxha.de/taxtronik/web:0.2.1` und
   `git.hirschmann-koxha.de/taxtronik/worker:0.2.1`. Ein veränderbares
   `:latest` wird bewusst nicht als Release- oder Deployment-Vertrag
   publiziert.
6. Ermittelt die Registry-Digests beider Images und publiziert erst danach das
   signierte Manifest mit Tag-Commit, Web-Digest und Worker-Digest.

Der Security-Job `service-images` liest die im Produkt ausgelieferten
Compose-Konfigurationen mit und ohne Traefik und TCMS. Er scannt jeden
festen Drittanbieter-Digest einmal für `linux/amd64`. Das Artefakt
`security-service-images` enthält die Zuordnung zu Diensten, den
Trivy-Datenbankstand und die unveränderten Paketberichte. In `scan-summary.json`
zählt `criticalWithFix` alle behebbaren CRITICAL-Befunde. `blockingCriticalWithFix`
zählt die nach der Bewertung sperrenden Treffer. Jeder behebbare CRITICAL-Befund sperrt (Exit 1),
sofern die nachstehende Einzelbewertung auf ihn nicht zutrifft. HIGH und
ungefixte CRITICAL bleiben sichtbar. Ein technisch unvollständiger Scan
oder ein unlesbarer Prüfnachweis ergibt Exit 2 und sperrt die Freigabe.
Der nächste tägliche Lauf prüft offene Paketbefunde erneut. Für einen Release
übernimmt die technische Release-Verantwortung betroffene Digests, verfügbare
Korrekturen und die Entscheidung zu verbleibenden Befunden in das Dossier.
Das Upload-Artefakt fordert 90 Tage Aufbewahrung an.

Für **CVE-2025-68121** gilt genau ein Befund als `not_affected`. Die technische
Prüfung ergab, dass die von GO-2026-4337 betroffenen Funktionen aus `crypto/tls`
im geprüften gosu 1.20 fehlen. Der Scan vergleicht den SHA-256 der Datei im
Image mit dem geprüften Binärnachweis. [Go-Advisory](https://pkg.go.dev/vuln/GO-2026-4337) · [Analyse des ausgelieferten Programms](../reviews/2026-11-21-nachpruefung-imagepflege-und-codeabbau.md#nachtrag-zur-gosu-sicherheitsrichtlinie-am-21-november)

| Merkmal                 | Geprüfter Wert                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Image                   | `postgres:18-alpine3.23@sha256:f3ee138d5fce80ffaeb315b8bea7610f0c4f2304fb2aceb4ec8e457b92fc41a0` |
| Plattform               | `linux/amd64`                                                                                    |
| Datei und SHA-256       | `/usr/local/bin/gosu`, `b1892636c281590f34bc63c1118f058cd9de66c4ea463772e3909672d8b302ac`        |
| Trivy-Paket und Version | `stdlib`, `v1.24.6`                                                                              |

Beim geprüften Einzelbefund steht in der Zusammenfassung `criticalWithFix: 1`
und `blockingCriticalWithFix: 0`. Unter `assessments` stehen die CVE, der Status
`not_affected`, die Begründung `vulnerable_code_not_present`, Pfad und Hash sowie
die Verweise auf Advisory und Binärnachweis. `observedGosuSha256` enthält den
am Image gemessenen Hash. Weicht er ab, sperrt der Treffer. Ein neuer
Image-Digest erfordert eine neue Bewertung. Beim separaten Scan der Web- und
Worker-Releaseimages sperrt weiterhin jeder behebbare CRITICAL-Befund.

Für den ClamAV-Digest führt derselbe Job `clamscan --version` isoliert aus.
Er vergleicht Binary und Tag und prüft die veröffentlichten stabilen Patches
der installierten Major-/Minor-Linie. Ein neuerer Patch blockiert, auch wenn
der Release-Text keine CVE-ID nennt. Das Artefakt `clamav-engine.json`
enthält die gefundenen neueren Versionen und ihre CVE-IDs. Trivy arbeitet
zusätzlich auf dem Paketinventar. [ClamAV-Releases des Herstellers](https://github.com/Cisco-Talos/clamav/releases)

Der Job liest für genau diese Linie auch das Ende der kritischen Patchpflege
aus der Supportmatrix. Bei einer veröffentlichten Datumsgrenze sperrt er ab
00:00 UTC dieses Tages. Bei regulären Linien berücksichtigt er die dort
benannten Folgeversionen und die Frist in Kalendermonaten. Eine ältere LTS
behält ihre eigene Frist. Fehlende oder unlesbare Herstellerangaben sperren
den Lauf.

Für die ausgeführte Version fragt der Job die NVD-CVE-API mit der konkreten
CPE `a:clamav:clamav` und `isVulnerable` ab. Ein eigenständig zutreffender
Versionsbereich sperrt auch beim jüngsten Patch einer weiter unterstützten
Linie. Im Engine-Bericht enthält `nvd.affected` die passenden Bedingungen.
Braucht ein Treffer zusätzlich ein anderes Produkt, etwa die Cisco-Appliance
bei CVE-2016-1405, bleiben die Bedingungen unter `nvd.conditional` sichtbar.
Unvollständige Antworten oder ein ausgefallener Abruf ergeben einen
technischen Fehler. [NVD-CVE-API](https://nvd.nist.gov/developers/vulnerabilities)

Trivy leitet sein Inventar aus der APK-Paketdatenbank ab. Seit dem Rebuild
`cc5dfc09…` von ClamAV 1.5.5 liegt `libxml2` dem Image mitgebaut bei und
gehört keinem Paket. Der Job listet deshalb im ClamAV-Image alle
Bibliotheken ohne Paket auf, isoliert wie bei `clamscan --version`. Die
Engine-Bibliotheken (`libclamav`, `libfreshclam` u. a.) deckt die
Engine-Prüfung ab. Für `libxml2` liest er die Versionskennung
(`xmlParserVersion`) aus jeder Datei und wertet alle NVD-Einträge zur CPE
`a:xmlsoft:libxml2` selbst gegen diese Version aus; die Abfrage hängt damit
nicht davon ab, ob die NVD die Version schon im CPE-Wörterbuch führt. Ein
eigenständig zutreffender Bereich sperrt mit Exit 1. Eine weitere Bibliothek
ohne Paket, eine unlesbare Version oder Paketzuordnung und eine
unvollständige NVD-Antwort ergeben Exit 2. Das Artefakt
`clamav-libraries.json` enthält Pfade, Version, SHA-256 der Dateien, die
Zahl der geprüften NVD-Einträge, Treffer unter `nvd.affected` und Einträge
mit zusätzlichen Produktbedingungen unter `nvd.conditional`. Taucht eine neue
Bibliothek ohne Paket auf, ist sie wie `libxml2` in
`scripts/ci/clamav-libraries.mjs` aufzunehmen oder das Image zu sperren.

Die NVD kann neue Veröffentlichungen erst später einer CPE zuordnen.
`crossLineReview` sammelt CVEs aus anderen stabilen Herstellerlinien
seit Erscheinen der installierten Linie, die in den Release-Hinweisen ihrer
eigenen Linie fehlen und für die der Job keinen eindeutigen NVD-Treffer hat.
Das verfügbare Fenster umfasst die jüngsten 100 Herstellerreleases.
Die technische Release-Verantwortung prüft solche Hinweise und Meldungen
vor einem Patch im Cisco-Advisory, hält betroffene Versionsbereiche und
Rückportierungen fest und verknüpft die Entscheidung mit dem konkreten
Digest im Dossier. Für CVE-2026-76417 führt der strukturierte Cisco-CNA-Eintrag
Cisco Secure Endpoint als Produkt. Die ClamAV-Releasenotizen liefern die
Angaben für die eigenständige Engine. [CVE-Register](https://www.cve.org/CVERecord?id=CVE-2026-76417)

Die Images für ERiC und Signal wählt der Betreiber selbst und prüft sie für
seine Installation. [ClamAV-Supportmatrix](https://docs.clamav.net/faq/faq-eol.html#version-support-matrix) · [Cisco Security Advisories](https://sec.cloudapps.cisco.com/security/center/publicationListing.x)

Tax-CMS-Images (`tcms-api`, `tcms-migrate`) baut das TCMS-Repository. Ein
Release gibt sie über `infra/compose/tcms-release.env` im Tag-Commit frei; das
Manifest bindet sie damit über den signierten Commit (das Manifest-Schema v2
bleibt unverändert, damit ältere Operator-CLIs und der Update-Check weiter
lesen können). Vor dem Build prüft der Image-Job, dass beide Digests in der
Release-Registry existieren und das passende Versionslabel tragen
(`scripts/release/verify-tcms-pins.sh`). Den Code-Schlüssel
(`TCMS_CODE_SCHLUESSEL`), den `tcms-api` ab TCMS s8 verlangt, enthält kein
Release: Er ist ein Geheimnis der Installation, entsteht bei `tcms setup`,
`deploy` oder `update` in der `.env` und wird vor den TCMS-Images und den
Migrationen geprüft. Details:
[Tax-CMS-Betrieb](tcms-betrieb.md#3-images-und-release).

Der Image-Job besitzt die harte Abhängigkeit
`needs: [preflight, full-ci, security-gate]` und hat keinen
`if`-/`continue-on-error`-Bypass. Schlägt irgendeine Prüfung fehl oder passt
Tag, Checkout, Event-SHA beziehungsweise `main`-Historie nicht exakt, werden
weder Images gebaut noch Registry-Tags gepusht. Der Build-Job prüft den Tag-SHA
vor dem Image-Build ein zweites Mal. Die Promotion verlässt sich nicht auf eine
Status-API oder einen älteren Workflow-Lauf, sondern führt die unveränderten
normalen CI-/Security-Workflows im selben Tag-Lauf erneut aus.

**Verbleibende Betriebsgrenze:** Registry-Push und Manifest-Publikation sind
keine gemeinsame Transaktion. Scheitert der Worker-Push nach einem erfolgreichen
Web-Push oder scheitert anschließend das Manifest-Repo, können bereits
hochgeladene SemVer-Images beziehungsweise -Tags in der Registry zurückbleiben.
Ohne gültig publiziertes Manifest gelten sie im verifizierten Update-Pfad
**nicht als promotet** und werden von der Operator-CLI nicht als Release
aufgelöst. Weil Versions-Tags absichtlich write-once sind, muss das Release-Team
solche Teilpublikationen vor einem erneuten Lauf prüfen und gegebenenfalls
manuell bereinigen; Registry-Retention und Garbage Collection sind ein eigener
Betreiberprozess.

Vor dem ersten echten Produkt-Release und vor größeren Releases wird zusätzlich
das [Release-Rehearsal](release-rehearsal.md) auf einem frischen
Wegwerf-System durchgeführt.

**Einmaliges Forgejo-Setup:** Actions-Runner mit Docker-Zugriff (existiert für
build-images.yml bereits). Der Runner darf mehrere Jobs gleichzeitig annehmen.
Die Service-Container laufen im Host-Netz mit festen Ports je Job, deshalb
laufen „Quality“ und „Release Images“ nacheinander: Ein Release-Lauf wartet, bis
ältere Läufe fertig sind, auch der von `main` zum selben Commit. In der
`app.ini` von Forgejo darf `CONCURRENCY_GROUP_QUEUE_ENABLED` im Abschnitt
`[actions]` nicht auf `false` stehen (Vorgabe `true`). Begründung in der
[Entwicklungsverfahrensbeschreibung](../development/entwicklungsverfahren.md),
Abschnitt 4. Falls der Actions-Auto-Token keine Pakete schreiben
darf, einen PAT mit `write:package` als Secrets `REGISTRY_USER` +
`REGISTRY_TOKEN` im Repo hinterlegen. Optional Repo-Variable `REGISTRY`, wenn
der Registry-Host von der Instanz-URL abweicht. Zusätzlich Release-Tags mit dem
Muster `v*` schützen und ihre Erstellung auf das Release-Team begrenzen; der
Promotion-Job selbst erhält nur `contents: read`, erst der nachgelagerte
Image-Job bekommt `packages: write`.

## 2. Update einspielen (Betreiber-Seite)

In der `.env` des Servers einmalig den Registry-Modus aktivieren und pro
Update die Version pinnen:

```ini
TAXTRONIK_DEPLOY_CHANNEL=release
TAXTRONIK_IMAGE_PREFIX=git.hirschmann-koxha.de/taxtronik
TAXTRONIK_VERSION=0.2.1
```

Dann:

```bash
./taxtronik update
```

Im Registry-Modus löst die CLI die Zielversion zunächst aus dem signierten
Manifest auf. Web und Worker werden anschließend als getrennte
`image:tag@sha256:…`-Referenzen gezogen; Versions- und Revision-Label müssen zum
Manifest passen. Die Digest-Suffixe werden von der CLI verwaltet und dürfen
nicht von Hand auf einen bloßen Versions-Tag zurückgesetzt werden.

Das Skript erstellt zuerst ein verpflichtendes Datenbank-Backup vollständig
mit dem **bisher installierten Checkout und Prisma-Client**. Erst wenn dieses
Backup erfolgreich abgeschlossen ist, führt es `git fetch` und den
`git merge --ff-only` aus. Ein Backup-Fehler lässt Code und Arbeitsbaum
unverändert. Danach vervollständigt es die Konfiguration aus dem neuen Stand,
zieht die Images, prüft die Konfiguration mit dem Schema des Ziel-Images
(Abbruch vor der Migration, siehe
[day-2-operations.md](day-2-operations.md#updates)), migriert über den
One-Shot-`migrate`-Container und startet App/Worker/n8n neu. Die Images werden gepullt, **bevor** die alten
Container stoppen — die Downtime ist der reine Container-Neustart.

Private Registry: einmalig `docker login git.hirschmann-koxha.de` auf dem
Server (Token mit `read:package` genügt).

Produktion wird ausschließlich über den Release-Kanal installiert und
aktualisiert. Der Source-Kanal (`TAXTRONIK_DEPLOY_CHANNEL=source`) baut lokal
aus dem Checkout und setzt `TAXTRONIK_VERSION=source-<Git-Commit>`; dabei
läuft nicht das in CI getestete Artefakt. In Produktion verweigern
`./taxtronik deploy` und `update` ihn deshalb vor jedem Backup, Fetch, Build
und jeder Migration (siehe [2.2](#22-source-kanal-signierte-updates)).
Bestehende Source-Installationen wechseln nach
[2.3](#23-wechsel-vom-source--auf-den-release-kanal) auf den Release-Kanal.
Nach erfolgreichen lokalen Builds löscht die Operator-CLI
ungenutzten Docker-BuildKit-Cache älter als 7 Tage (`until=168h`), damit der
Server nicht langsam volläuft. Steuerung: `TAXTRONIK_BUILD_CACHE_PRUNE=off`
oder `TAXTRONIK_BUILD_CACHE_PRUNE_UNTIL=336h`.

### 2.1 Erstinstallation: Provisionierung (ohne Demodaten)

Eine frische Produktiv-Installation enthält nach den Migrationen **keinerlei
Daten** — der Dev-Seed (Demomandant, Beispieldaten) verweigert bei
`NODE_ENV=production` bewusst den Dienst. Die Grundausstattung (Kanzlei-Tenant,
Default-Dokumenttypen, ein Admin-Konto) legt `deploy` nach den Migrationen an.
Im Terminal fragt es die Angaben ab, ohne Terminal kommen sie aus der Umgebung:

```bash
TENANT_NAME="Kanzlei Beispiel" ADMIN_EMAIL="admin@kanzlei-beispiel.de" ./taxtronik deploy
```

Optional: `TENANT_SLUG` (Login-Feld „Kanzlei", Default `default`) und
`ADMIN_PASSWORD` (sonst zufällig generiert, einmalig angezeigt und in
`.admin-credentials.txt` abgelegt — nach Erstlogin + TOTP-Setup löschen).
Das Skript ist gegen Doppelausführung geschützt: Hat der Tenant bereits
Mitarbeiter, bricht es ab und verändert nichts.

### 2.2 Source-Kanal: signierte Updates

**In Produktion gesperrt.** Ist `NODE_ENV=production` (Standard der
Operator-CLI) und `TAXTRONIK_DEPLOY_CHANNEL=source`, brechen `./taxtronik
deploy` und `./taxtronik update` sofort ab, noch vor der `.env`-Vervollständigung,
dem Pflichtbackup, dem Fetch, dem Image-Build und der Migration. Die Meldung
nennt den Wechsel auf den Release-Kanal
([2.3](#23-wechsel-vom-source--auf-den-release-kanal)). SSH-Signaturen schalten
in Produktion keinen Source-Stand mehr frei, und das frühere Opt-out
`TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE` ist wirkungslos: `./taxtronik doctor`
meldet einen gesetzten Wert als WARN „wirkungslos, entfernen“, den Source-Kanal
in Produktion als FEHLT mit demselben Hinweis. Das interaktive Initialsetup
bietet in Produktion nur noch ein veröffentlichtes Release an. `./taxtronik
rollback` auf einen bereits verifizierten Stand aus `.taxtronik.state` baut
nichts und bleibt als Rückweg möglich.

Da `deploy` und `update` ohnehin `NODE_ENV=production` verlangen, ist der
Source-Kanal über die Operator-CLI damit nicht mehr nutzbar. Die folgende
Signaturbindung bleibt nur noch für Aufrufe außerhalb von Produktion bestehen:

Außerhalb von Produktion holt `./taxtronik update` das Ziel (`<remote>/main`
oder `TAXTRONIK_UPDATE_REF`) und prüft es **vor** dem `git merge --ff-only` und
damit vor dem Neustart des aktualisierten Operators: Der exakte Ziel-Commit
oder ein annotierter Tag, dessen direktes Ziel genau dieser Commit ist, muss
mit einem SSH-Schlüssel aus einer gepinnten `allowed_signers`-Datei signiert
sein. Gemergt wird anschließend genau der geprüfte Commit, nicht erneut der
bewegliche Ref. Bringt das Ziel keinen neuen Commit, entfällt die Prüfung. Ohne
Signer-Datei gibt es dort nur eine Warnung; konfigurierte Signer werden immer
geprüft.

Vertrauensanker ist ausschließlich die Datei aus
`TAXTRONIK_SOURCE_ALLOWED_SIGNERS` (leer: `/etc/taxtronik/allowed_signers`).
Sie muss außerhalb des TaxTronik-Checkouts liegen, root oder dem
Operator-Benutzer gehören und darf, ebenso wie ihr Verzeichnis, nicht für
Gruppe oder andere beschreibbar sein. Signer-Dateien im geholten Baum sowie
`gpg.*`-Einstellungen aus Repository-, globaler oder System-Git-Konfiguration
werden nie verwendet; OpenPGP- und X.509-Signaturen werden nicht akzeptiert.
Voraussetzungen: Git ab 2.34 und `ssh-keygen` (Paket `openssh-client`); der
1-Klick-Weg installiert das Paket mit den übrigen Basispaketen und prüft
`ssh-keygen` danach.

**Signierschlüssel anlegen** (bei der freigebenden Person; je Person ein
eigener Schlüssel, möglichst mit Passphrase oder als Hardware-Schlüssel
`-t ed25519-sk`):

```bash
ssh-keygen -t ed25519 -C "freigabe@kanzlei.example" -f ~/.ssh/taxtronik-freigabe
```

**Git zum Signieren einrichten:**

```bash
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/taxtronik-freigabe.pub
git config --global commit.gpgsign true
git config --global tag.gpgsign true
```

Freigegeben wird entweder der Ziel-Commit selbst (bei `main` der jeweilige
Spitzen-Commit, z. B. der Merge-Commit) oder ein bestehender Commit per
signiertem, annotiertem Tag:

```bash
git commit -S -m "…"
git tag -s freigabe-2026-10-06 -m "Source-Freigabe" <commit>
git push forgejo main freigabe-2026-10-06
```

Tags auf geholte Commits überträgt `git fetch` automatisch. Lokal prüfen:
`git -c gpg.ssh.allowedSignersFile=<datei> verify-commit <commit>` bzw.
`verify-tag <tag>`.

**allowed_signers einrichten** (als root; den öffentlichen Schlüssel auf einem
getrennten, vertrauenswürdigen Weg übernehmen, nicht aus dem Repository):

```bash
install -d -m 0755 /etc/taxtronik
printf '%s namespaces="git" %s\n' freigabe@kanzlei.example \
  "$(cut -d' ' -f1,2 taxtronik-freigabe.pub)" >/etc/taxtronik/allowed_signers
chmod 0644 /etc/taxtronik/allowed_signers
```

Eine Zeile je Schlüssel; ein Schlüssel wird durch Löschen seiner Zeile
entzogen. `valid-after="YYYYMMDD"`/`valid-before="YYYYMMDD"` sind möglich,
werden aber gegen den vom Signierenden gesetzten Commit- bzw. Tag-Zeitstempel
geprüft und ersetzen das Entfernen eines kompromittierten Schlüssels nicht.

**Verhalten außerhalb von Produktion:**

- `./taxtronik doctor` zeigt im Source-Kanal `SOURCE_UPDATE_SIGNERS`: OK mit
  Dateipfad; WARN bei fehlender Datei oder fehlendem `ssh-keygen`; FEHLT bei
  unbrauchbarer Datei.
- Ist eine Datei konfiguriert (Variable gesetzt oder Default vorhanden), wird
  immer geprüft; eine fehlende, leere, unsichere oder im Checkout liegende
  Datei bricht vor Pflichtbackup und Fetch ab.
- Eine fehlende oder ungültige Signatur bricht nach dem Fetch, aber vor dem
  Merge ab. Arbeitsbaum und laufender Operator bleiben unverändert.

Der verwaltete Signal-Source-Bezug ist davon getrennt (`SIGNAL_DEPLOY_CHANNEL`,
auch im Release-Kanal möglich): `SIGNAL_GIT_REF` hat keinen Standardwert mehr
und sollte auf einen vollständigen Commit-SHA zeigen (siehe
[day-2-operations.md](day-2-operations.md#signal-risk-layer-api)).

### 2.3 Wechsel vom Source- auf den Release-Kanal

Eine Produktivinstallation im Source-Kanal wechselt mit einem regulären
Release-Update:

1. Ein veröffentlichtes Release `X.Y.Z` wählen, dessen Tag-Commit den
   installierten Source-Commit enthält (`current_commit` in
   `.taxtronik.state`; Prüfung nach `git fetch --tags`:
   `git merge-base --is-ancestor <current_commit> vX.Y.Z`). Nur dann ist das
   Update ein Fast-forward, und die Migrationen laufen wie gewohnt vorwärts.
2. In der `.env` setzen:

   ```ini
   TAXTRONIK_DEPLOY_CHANNEL=release
   TAXTRONIK_IMAGE_PREFIX=git.hirschmann-koxha.de/taxtronik
   TAXTRONIK_VERSION=X.Y.Z
   UPDATE_MANIFEST_URL=https://git.hirschmann-koxha.de/TaxTronik/updates/raw/branch/main/manifest.json
   UPDATE_PUBLIC_KEY=<Vendor-Schlüssel, siehe Abschnitt 5>
   ```

   `TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE` und
   `TAXTRONIK_SOURCE_ALLOWED_SIGNERS` können entfallen.

3. Bei privater Registry einmalig `docker login git.hirschmann-koxha.de`.
4. `./taxtronik doctor` muss ohne `FEHLT` enden, dann `./taxtronik update`.

Das Update löst das signierte Manifest auf, sichert die Datenbank mit dem
bisherigen Checkout, holt den annotierten Tag `vX.Y.Z`, bringt den Checkout
per `ff-only` auf den signierten Commit, zieht die digest-gepinnten Images und
migriert erst danach (Abschnitt 2). Enthält der Release-Commit den
installierten Source-Commit nicht, bricht das Update nach dem Backup beim
Checkout-Abgleich (`ff-only` bzw. Prüfung gegen den signierten Release-Commit)
ab, ohne Images zu ziehen oder zu migrieren; dann auf ein neueres Release
warten. Verlangt das Manifest eine Mindestvorversion
(`minPreviousVersion`), ist ein Source-Stand ohne SemVer nicht direkt
aktualisierbar.

## 3. Rollback

**App-Rollback (keine neuen Migrationen seit dem letzten Update):**
`./taxtronik rollback` verwendet den vollständigen vorherigen Last-Good-Vertrag
aus `.taxtronik.state` (Version, Commit sowie Web- und Worker-Digest) und startet
App/Worker neu. Der State enthält zusätzlich, ob beim Übergang in den aktuellen
Stand DB-Migrationen angewendet wurden. Nur ein explizit als kompatibel
gespeicherter Übergang darf alten Code starten; Legacy-/Fehlerzustände gelten
als `unknown` und werden blockiert. Ein beliebiger älterer Tag ist ohne vorher
verifizierten Produktions-DB-Restore kein gültiger Rollback-Vertrag.

Redis bleibt beim Rollback, wie es ist. BullMQ 5 und 6 lesen Aufträge und
Zeitpläne der jeweils anderen Version, auch bei einem Rollback auf ein Release
mit BullMQ 5. Einzige Ausnahme: Hat jemand eine Queue von Hand pausiert (die
Kanzleikonsole tut das nie), muss sie **vor** dem Rollback fortgesetzt werden.
Sonst kann BullMQ 5 beim späteren Fortsetzen wartende Aufträge verwerfen. Auch
vor dem Update auf BullMQ 6 sollte keine Queue pausiert sein: Mit jedem
Neustart des Workers sammelt sie sonst weitere Läufe ihres Zeitplans an
([Messung](../reviews/2026-12-23-bullmq-6.md#update-rollback-und-mischbetrieb)).

**Rollback über Migrationen hinweg:** Prisma-Migrationen sind forward-only.
`./taxtronik deploy`/`update` legen deshalb **vor** jeder Migration ein Backup an.
Vor `migrate deploy` schreibt die CLI atomar
`.taxtronik.migration-pending`; der Marker bleibt bei einem abgebrochenen
Update bestehen. Ein Wiederholungsdeploy darf den gespeicherten Status
`true`/`unknown` nicht durch eine spätere, nach bereits angewandter Migration
erfolgreiche Probe auf `false` abschwächen; unterschiedliche Quell-/Zielverträge
werden ebenfalls nicht überschrieben. Solange der Marker existiert, blockiert
die CLI jeden manuellen Writer-Start über `up`, `start`, `restart`,
`start_apps` und `backup-full`, auch hinter globalen Compose-Optionen wie
`--profile`. Ausgenommen sind nur Aufrufe, die ausschließlich Tax-CMS-Dienste
(`tcms-db`, `tcms-migrate`, `tcms-api`, eigene Datenbank) oder die
Signal-Engine (`risk-layer`) starten; sie schreiben nie in die
kanzleikonsole-Datenbank und werden von `deploy`/`update` zwischen Migration
und Writer-Aktivierung gestartet. Zulässig sind nur die interne Fortsetzung von `deploy`/`update`
mit exakt passender Zielversion und passendem Commit oder ein verifizierter
Nachfolge-Commit desselben Quellstands, wenn der alte Marker
`requires_db_restore=false` ausweist, dessen Ziel-Commit ein echter Vorfahr ist
und die Datenbank diesen Zielstand vollständig erreicht hat. Dadurch kann ein
erst nach den Migrationen gescheiterter, migrationsfreier Updateversuch mit
einem Fehlerbehebungs-Commit fortgesetzt werden. Marker mit `true`, `unknown`,
fremder Commit-Historie oder unvollständigem DB-Stand bleiben blockiert.
Außerdem ist ausschließlich bei `requires_db_restore=false` der exakte
Quell-Rollback zulässig.
Pfad zurück: Vor-Migrations-Backup mit `--production-target` und der dazu
passenden `--release-version` einspielen (siehe
[disaster-recovery.md](disaster-recovery.md)), dann im Registry-Modus
`./taxtronik rollback <release-version>` ausführen. Die einmalige
Restore-Autorisierung wird vor dem Restore zunächst als `pending` persistiert.
Nur ein erfolgreich beendeter Restore setzt sie auf `ready`; anschließend ist
ausschließlich der explizite, exakt passende Befehl
`./taxtronik rollback <release-version>` zulässig. Die Autorisierung wird erst
nach erfolgreichem Health-/Readiness-Gate entfernt. Der dadurch entstehende
Rückweg zum zuvor neueren Code wird im Release-State bewusst als `unknown`
gespeichert und bleibt gesperrt, bis dessen Migrationen regulär ausgeführt
wurden. Ein fehlgeschlagener Restore lässt die Writer gesperrt; die Datenbank
bleibt dann auf dem bisherigen Stand und `.taxtronik.migration-pending` erhalten.
Im Lokalbuild-Modus müssen die früheren Images bereits vorhanden sein oder aus
dem exakten früheren Checkout gebaut werden. Achtung: Daten, die
nach dem Backup entstanden sind, gehen dabei verloren — Rollback über
Migrationen ist die letzte Option, nicht der Standardweg.

Ein verwaltetes Tax-CMS folgt dem Rollback: `tcms-api` wechselt vor App und
Worker auf die Images, die der Ziel-Commit verankert (ohne TCMS-Migration);
ein Ziel ohne TCMS-Unterstützung wird mit Verweis auf `./taxtronik tcms
disable` abgewiesen ([Tax-CMS-Betrieb](tcms-betrieb.md#3-images-und-release)).

Der Guard gilt für `./taxtronik` und alle internen Aufrufe des gemeinsamen
Compose-Wrappers. Ein direkter Aufruf von `docker compose` umgeht die
Operator-CLI technisch und ist bei vorhandenem `.taxtronik.migration-pending`
oder `.taxtronik.database-restored` betrieblich verboten; Marker niemals
manuell löschen, sondern den dokumentierten Deploy-/Restore-/Rollback-Pfad
abschließen.

## 4. Migrations-Konvention: Expand/Contract

Damit App-Rollbacks (der häufige Fall) ohne DB-Restore möglich bleiben,
sollten destruktive Schema-Änderungen nie im selben Release passieren wie der
Code, der sie erzwingt:

- **Expand (Release N):** Neue Spalten/Tabellen anlegen, alte parallel
  weiterbedienen. Spalten nullable oder mit Default einführen.
- **Contract (Release N+1 oder später):** Alte Spalten/Tabellen erst
  entfernen, wenn kein unterstützter Rollback-Stand sie mehr liest.

Konkret: Nach einem Update auf `1.5.0` muss die Datenbank von `1.5.0` noch
mit dem Image `1.4.x` funktionieren. Der CI-Job `upgrade-path` testet die
Hinrichtung (alter Migrationsstand → HEAD); die Rückwärts-Verträglichkeit ist
Review-Disziplin beim Schreiben der Migration.

**Sperren kurz halten:** `./taxtronik deploy` und `update` migrieren, während
`app`, `worker` und `n8n` weiterlaufen. Die Migration hat weder `lock_timeout`
noch `statement_timeout`; Anfragen der App brechen dagegen nach 5 Sekunden
Wartezeit auf eine Sperre ab. Ein `ALTER TABLE` sperrt die Tabelle bis zum
`COMMIT` auch für Leser. Aufwendige Prüfungen des Bestands gehören deshalb vor
das `ALTER TABLE` (Muster:
`20261222108000_inbound_message_body_truncated`). Migrationen auf großen
Tabellen vor dem Release an einem entsprechend großen Bestand messen.

## 5. Update-Benachrichtigung (signiertes Manifest)

Jedes Release publiziert zusätzlich ein **Ed25519-signiertes Update-Manifest**
(`manifest.json` + detached `manifest.json.sig`). Installationen mit
konfiguriertem `UPDATE_MANIFEST_URL` + `UPDATE_PUBLIC_KEY` zeigen dann in der
Admin-UI „Update verfügbar" — inklusive Release-Notes (Tag-Annotation) und
`migrationsRequired` (automatisch aus dem Migrations-Diff zum Vortag-Release).
Die Signaturprüfung ist fail-closed: ohne gültige Signatur wird kein Update
angezeigt. Den Abruf übernimmt der Worker-Job `update-check` alle sechs Stunden;
die Admin-Übersicht zeigt nur dessen gespeichertes Ergebnis samt Prüfzeitpunkt
und wartet nie auf den Update-Server. `UPDATE_MANIFEST_URL` und
`UPDATE_PUBLIC_KEY` müssen deshalb auch im Worker gesetzt sein (Compose reicht
beide durch). Es gibt bewusst **kein Auto-Update** — einspielen bleibt
`./taxtronik update`.

**Einmaliges Vendor-Setup:**

1. Schlüsselpaar erzeugen: `node scripts/release/generate-update-key.mjs`
   - privater Schlüssel → Forgejo-Repo-Secret `UPDATE_MANIFEST_PRIVATE_KEY`
   - öffentlicher Schlüssel → an Kunden verteilen (`UPDATE_PUBLIC_KEY`)
2. **Öffentliches** Repo für das Manifest anlegen (z. B. `TaxTronik/updates`),
   Schreib-Token als Secret `UPDATE_MANIFEST_TOKEN`, Repo-URL als Variable
   `UPDATE_MANIFEST_REPO`. Alle drei Werte sind Release-Pflicht: Der Preflight
   validiert URL und Ed25519-Key, klont das Ziel und prüft das Schreibrecht per
   `git push --dry-run`. Fehlt ein Wert oder ist das Ziel nicht beschreibbar,
   starten weder die teuren Gates noch der Image-Build.
3. Kunden-.env: `UPDATE_MANIFEST_URL` auf die Raw-URL des Manifests +
   `UPDATE_PUBLIC_KEY` setzen (siehe `.env.example`). Der interaktive
   Erstinstallationspfad übernimmt beide Vendor-Werte im Release-Kanal
   automatisch; bestehende Installationen tragen sie einmalig nach.

Release-Tags **müssen annotiert sein**; Lightweight-Tags blockiert das
Promotion-Gate. Die Annotation wird zugleich als Release-Note verwendet:
`git tag -a v0.2.1 -m "Kurzbeschreibung fürs Admin-Panel"`.

Das Manifest-Schema bindet den Commit-SHA sowie Web- und Worker-Image jeweils
an einen SHA-256-Digest. Der Manifest-Job ist nicht optional und macht den
Release-Lauf bei einem Publikationsfehler rot. Da Registry und Manifest-Repo
zwei getrennte Systeme sind, können Images in diesem Fehlerfall bereits in der
Registry liegen; sie gelten ohne erfolgreich publiziertes Manifest nicht als
freigegeben. Vor dem Wiederholen müssen vorhandene Teilpublikationen wie in
Abschnitt 1 beschrieben geprüft und gegebenenfalls bereinigt werden.

## 6. Welcher Stand läuft gerade?

- Admin-UI zeigt `APP_VERSION` (Seite „Administration").
- `/api/health/detail` (admin-gated) liefert `version.app` + `version.commit`.
- `docker image inspect` zeigt die OCI-Labels
  (`org.opencontainers.image.version` / `.revision`).
