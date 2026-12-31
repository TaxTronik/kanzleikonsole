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
[Tax-CMS-Betrieb](tcms-betrieb.md#3-images-und-release). Für fibu gilt dasselbe mit
`infra/compose/fibu-release.env` und `scripts/release/verify-fibu-pins.sh`
([fibu-Betrieb](fibu-betrieb.md#3-images-und-release)). Keines der beiden Skripte prüft den
Vertragsstand: Die gepinnten Images müssen aus dem Commit stammen, den `VENDOR.json` in
`packages/tcms-contract` und `packages/fibu-contract` nennt.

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

Von `v0.2.1` und von jedem Stand von `main` ohne eigenen Dienst `portal` aus zuerst den
[einmaligen Umstieg](#24-einmaliger-umstieg-von-v021) lesen: Er braucht Vorarbeit, vor allem eine
eigene Adresse für das Mandantenportal.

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
One-Shot-`migrate`-Container und startet Kanzlei, Portal, Worker und n8n neu. Die Images werden gepullt, **bevor** die alten
Container stoppen. Ohne neue Migrationen dauert die Unterbrechung so lange wie der
Neustart der Container; mit Migrationen stehen die Dienste zusätzlich, solange diese laufen.

Private Registry: einmalig `docker login git.hirschmann-koxha.de` auf dem
Server (Token mit `read:package` genügt).

Verwaltetes Tax-CMS und fibu wechseln im selben Lauf mit; ihre Zugänge stellt die CLI
um ([Tax-CMS](tcms-betrieb.md#3-images-und-release), [fibu](fibu-betrieb.md#3-images-und-release)).
Mit verwaltetem fibu bricht das Pflichtbackup älterer Stände ab, deren CLI `pnpm` auf dem Host
braucht: `FIBU_DEPLOYMENT managed/external verlangt FIBU_SERVICE_TOKEN …`. Dann bekommt der
Aufruf die beiden Dateien mit, ebenso `backup` und `backup-full` vor dem Update:

```bash
FIBU_SERVICE_TOKEN_FILE="$PWD/.taxtronik/fibu-geheim/dienst-token" \
FIBU_ACTOR_PRIVATE_KEY_FILE="$PWD/.taxtronik/fibu-geheim/akteur-privat" \
  ./taxtronik update
```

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
Release-Update. Findet `grep '^  portal:' infra/compose/docker-compose.app.yml` im
installierten Stand nichts, gehört die Vorarbeit aus
[2.4](#24-einmaliger-umstieg-von-v021) dazu, vor Schritt 4.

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

### 2.4 Einmaliger Umstieg von v0.2.1

Seit `v0.2.1` läuft das Mandantenportal als eigener Dienst mit eigener Adresse und
eigenen Zugängen, und die Container stehen in getrennten Netzen. Dieses eine Update
braucht deshalb Vorarbeit. Was fehlt, bemerkt die CLI nur zum Teil
([Tabelle](#was-passiert-wenn-ein-schritt-fehlt)).

Von einem Stand von `main` ohne eigenen Dienst `portal` aus gelten dieselben Schritte. Zurück geht
es dann nach [9.2](disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option) statt 9.4.

**Vorher:**

1. Im Source-Kanal zuerst [2.3](#23-wechsel-vom-source--auf-den-release-kanal) lesen.
2. Server prüfen: Docker Compose ab 2.24.4 und Node.js 24
   ([Voraussetzungen](initial-deploy.md#voraussetzungen)). Portal, Lesedienst und das
   Redis des Portals dürfen zusammen rund 3,6 GB Arbeitsspeicher mehr belegen, mit
   verwaltetem Traefik rund 5 GB.
3. Portaladresse: DNS-Name und Zertifikat einrichten, `PORTAL_PUBLIC_URL` eintragen,
   Port 3001 frei halten oder `PORTAL_BIND_PORT` setzen, einen eigenen Reverse-Proxy
   umstellen. Reihenfolge und Beispiele:
   [Umstieg von einem Webdienst](subdomain-trennung.md#umstieg-von-einem-webdienst).
   Aus einer früher kopierten nginx-Datei im Block `location /api/` die Zeilen
   `proxy_set_header Upgrade` und `proxy_set_header Connection` entfernen oder die
   [Vorlage](../../infra/nginx/taxtronik.conf.example) neu übernehmen: Mit ihnen
   erhält die App `Host` und `X-Forwarded-For` ungeprüft vom Client.
4. Sofort und unabhängig vom Termin des Updates [prüfen, wem n8n gehört](#eigentümer-von-n8n-prüfen).
   Mit eigenem Proxy außerdem die Sperre für `/rest/owner/setup` von Hand übernehmen; das Update
   ändert keinen fremden Proxy.
5. Nur mit verwaltetem Traefik: AAAA-Records von Kanzlei, Portal und n8n löschen. Prüfen, dass
   Port 80 aller drei Adressen aus dem Internet erreichbar ist: Traefik holt beim ersten Start
   nach dem Update neue Zertifikate mit EC-Schlüssel.
6. Nur mit eric-bridge: [Datenschutzhinweis hinterlegen](day-2-operations.md#elster-eric-bridge).
7. Nur mit eigenen n8n-Workflows: Ziele im eigenen Netz
   [freigeben](day-2-operations.md#ziele-im-eigenen-netz-n8n-ssrf-schutz), Recherche-Workflows
   auf `/api/integrations/n8n/v1/research-result` [umstellen](day-2-operations.md#n8n) und das
   [n8n-Major-Update](day-2-operations.md#n8n-major-update) lesen.
8. Proxy im Container, eigene Werkzeuge auf Host-Ports und Firewall-Regeln:
   [Update auf getrennte Container-Netze](day-2-operations.md#update-auf-getrennte-container-netze).
9. [Bestand prüfen](day-2-operations.md#bestand-vor-dem-update-prüfen). Die Abfragen lesen nur
   und zeigen, woran eine Migration abbrechen würde.
10. `./taxtronik doctor` ausführen. Er gehört noch zu `v0.2.1` und lässt eine fehlende
    Portaladresse und einen leeren `SECRET_BOX_KEY` durchgehen.
11. `./taxtronik backup-full` ausführen; es hält die Dienste an und erzeugt sie danach mit der
    aktuellen `.env` neu. Ohne eingerichtetes [Full-Backup](day-2-operations.md#updates)
    mindestens `./taxtronik backup`.
    Bricht `backup-full` mit „Plaintext-Staging konnte nicht entfernt werden“ ab, fehlen `v0.2.1`
    die Rechte an den gesicherten Dateien; unverschlüsselte Reste liegen dann unter
    `backups/full/`. `sudo ./taxtronik backup-full` räumt sie weg und erstellt die Sicherung;
    der Ordner ohne `manifest.json` ist unvollständig und kann gelöscht werden.
    Danach `sudo chown -R "$USER" backups/full backups/.full-backup.lock`, nicht ganz `backups/`:
    Dort braucht der App-Container seine Rechte.
12. Wer den [Zugriff je Person](day-2-operations.md#zugriff-je-person-prüfen) mit vorher
    vergleichen will, legt jetzt die Kopie der Datenbank an.
13. Erst jetzt `SECRET_BOX_KEY` in `.env` nachsehen. Ist er leer, nach
    [Zusammen mit dem Update setzen](secret-rotation.md#zusammen-mit-dem-update-setzen)
    eintragen. Danach auf `v0.2.1` nur noch `./taxtronik update` ausführen.

**Update:** in `.env` `TAXTRONIK_VERSION` auf das neue Release setzen, dann
`./taxtronik update`, am besten im Terminal: Dort fragt es fehlende Adressen ab. Übrige
Passwörter und Schlüssel erzeugt es selbst. Kanzlei, Portal, Worker und n8n stehen still,
solange die Migrationen laufen. Bricht es ab, die genannte Ursache beheben und denselben
Befehl wiederholen, auch nach einem
[Abbruch in einer Migration](day-2-operations.md#abgebrochene-migration).

**Danach:**

1. `./taxtronik doctor` ohne `FEHLT`; die `WARN`-Zeilen lesen. `N8N_EIGENTUEMER` warnt, solange
   n8n noch niemandem gehört.
2. Den Ersatz auf Port 3000 aus dem eigenen Proxy entfernen, einen Proxy im Container an die
   neuen Netze hängen.
3. Nur mit eric-bridge: `./taxtronik compose --profile elster up -d eric-bridge`.
4. `./taxtronik werkzeug secret-box-rewrap --dry-run`. Nennt es nicht entschlüsselbare Werte,
   hängen sie noch an `AUTH_SECRET`
   ([Abhilfe](secret-rotation.md#erstmaliges-setzen-in-einer-bestehenden-installation)).
5. Mandanten sagen, dass sie sich neu anmelden und ihren Kalender neu abonnieren.
6. Auf Wunsch den [Zugriff je Person prüfen](day-2-operations.md#zugriff-je-person-prüfen).
7. Nur mit verwaltetem Traefik: Im Volume `traefik_acme` liegt noch die `acme.json` von
   `v0.2.1` mit dem privaten RSA-Schlüssel der alten Zertifikate. Der neue Stand benutzt sie nicht,
   `v0.2.1` schon. Deshalb erst löschen, wenn kein Weg zurück mehr nötig ist:
   `docker exec taxtronik-traefik rm /letsencrypt/acme.json`. Full-Backups von vorher enthalten
   sie weiter.
8. Die [Grenze je Adresse](initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen) in
   der Firewall des Hosts einrichten.

Zurück geht es nur über das Backup von vor dem Update:
[Zurück auf v0.2.1](disaster-recovery.md#94-zurück-auf-v021). Das braucht pnpm auf dem Host;
es also erst entfernen, wenn dieser Weg nicht mehr nötig ist. `v0.2.1` sperrt die Ersteinrichtung
von n8n nicht: Vor dem Rückweg muss das Eigentümerkonto angelegt sein.

#### Eigentümer von n8n prüfen

Bis n8n einen Eigentümer hat, wird es der erste, der die Seite erreicht. Bei `v0.2.1` und bei jedem
Stand von `main` ohne eigenen Dienst `portal` steht diese Ersteinrichtung unter der öffentlichen
n8n-Adresse offen. Den Eigentümer nennt:

```bash
docker exec taxtronik-postgres psql -U taxtronik -d n8n -Atc \
  "SELECT email FROM \"user\" WHERE \"roleSlug\" = 'global:owner'"
```

- **Leer:** Das Konto fehlt. Sofort über den Server anlegen
  ([Nach der Installation](initial-deploy.md#nach-der-installation), Punkt 1).
- **Eigene Adresse:** damit anmelden. Gelingt es, ist alles in Ordnung. n8n prüft die Adresse bei der
  Anlage nicht, ein Fremder kann also auch die der Kanzlei eingetragen haben: Gelingt die Anmeldung
  nicht und hat niemand das Passwort geändert, wie bei einer fremden Adresse vorgehen.
- **Fremde Adresse:** als Sicherheitsvorfall behandeln und sofort
  [das fremde Konto entfernen](#fremdes-konto-aus-n8n-entfernen). Anhalten allein genügt nicht:
  `backup-full`, `update` und `deploy` starten n8n wieder, und `doctor` meldet nur, dass es einen
  Eigentümer gibt.

Ein eigener Proxy bekommt die Sperre nur von Hand: bei nginx den Block für `/rest/owner/setup` aus der
[Vorlage](../../infra/nginx/taxtronik.conf.example), sonst eine gleichwertige Regel.

#### Fremdes Konto aus n8n entfernen

Wer das Konto hat, konnte Workflows lesen und ändern und jeden in n8n hinterlegten Zugang benutzen.
`n8n user-management:reset` entfernt ihn nicht: Sein API-Key gilt weiter, seine Workflows laufen
weiter, und sein zweiter Faktor sperrt die Kanzlei aus. n8n bekommt deshalb eine leere Datenbank. Die
Schritte gelten für `v0.2.1`, `main` und den aktuellen Stand:

1. n8n anhalten: `./taxtronik stop n8n`.
2. Den Rückkanal sperren: in der Kanzleikonsole unter Administration → Einstellungen →
   n8n-Automatisierung **Callback-Token rotieren**. Mit dem alten Token lassen sich auch ohne n8n
   Namen und E-Mail-Adressen von Mandanten abrufen. Das neue erscheint nur einmal und wird in
   Schritt 7 gebraucht. Ist dort kein Token eingerichtet, entfällt der Schritt.
3. Die n8n-Adresse von außen sperren, wenn der Proxy `/rest/owner/setup` noch nicht abweist: beim
   verwalteten Traefik eines Stands ohne eigenen Dienst `portal` mit `./taxtronik stop traefik`
   (Kanzlei und Portal sind solange ebenfalls nicht erreichbar), beim eigenen Proxy die n8n-Domain
   abschalten.
4. Die alte Datenbank für die Aufklärung beiseitelegen und eine leere anlegen:

   ```bash
   docker exec taxtronik-postgres psql -U taxtronik -d postgres \
     -c 'ALTER DATABASE n8n RENAME TO n8n_fremd' \
     -c 'CREATE DATABASE n8n OWNER n8n' \
     -c 'REVOKE ALL ON DATABASE n8n FROM PUBLIC'
   ```

5. `./taxtronik up -d n8n`, dann sofort das eigene Konto über den Server anlegen
   ([Nach der Installation](initial-deploy.md#nach-der-installation), Punkt 1). Die Abfrage oben muss
   jetzt die eigene Adresse nennen.
6. Die Adresse wieder freigeben: `./taxtronik up -d traefik` oder die n8n-Domain im eigenen Proxy.
7. Jeden Zugang wechseln, der in n8n lag, auch wenn kein Missbrauch zu sehen ist
   ([Anleitung](secret-rotation.md#n8n-secrets)). Von der Kanzleikonsole sind das der n8n-API-Key,
   das Outbound-Signatur-Secret (dazu `N8N_HMAC_SECRET`, wenn gesetzt) und das SMTP-Passwort, mit dem
   n8n Mails verschickt. Dazu kommen alle Zugänge eigener Workflows, etwa zu Postfach oder DMS. Das
   Callback-Token aus Schritt 2 in n8n von Hand als Credential anlegen.
8. Die Vorlagen aus der Kanzleikonsole neu importieren. Eigene Workflows aus der alten Datenbank
   holen, jeden auf fremde Änderungen durchsehen und in n8n mit **Import from File** einlesen:

   ```bash
   docker exec -u node -e DB_POSTGRESDB_DATABASE=n8n_fremd taxtronik-n8n \
     n8n export:workflow --all --separate --output=/tmp/workflows/
   docker cp taxtronik-n8n:/tmp/workflows ./n8n-workflows
   ```

9. Ist der Vorfall aufgeklärt, die alte Datenbank löschen:
   `docker exec taxtronik-postgres psql -U taxtronik -d postgres -c 'DROP DATABASE n8n_fremd'`.
   Backups von vorher enthalten das fremde Konto noch. Nach einem Restore von n8n daraus die Schritte
   wiederholen.

#### Was passiert, wenn ein Schritt fehlt

| Fehlt                                                     | Folge                                                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORTAL_PUBLIC_URL`                                       | Im Terminal fragt das Update danach. Ohne Terminal bricht es vor der Migration ab, der bisherige Stand läuft weiter                                                                         |
| `SECRET_BOX_KEY`                                          | Abbruch vor der Migration, die Meldung nennt den Wert; `doctor --fix` erzeugt ihn nicht                                                                                                     |
| Port 3001 frei                                            | Abbruch vor der Migration mit Hinweis auf `PORTAL_BIND_PORT`                                                                                                                                |
| `PORTAL_COOKIE_DOMAIN` angepasst                          | Abbruch vor der Migration, wenn sie noch die gemeinsame Adresse nennt                                                                                                                       |
| Portal-VHost auf Port 3001                                | Mandanten sehen eine 404-Seite. Mit `TRUST_PROXY_REQUIRED=true` gilt das Update als fehlgeschlagen, sonst warnt es nur                                                                      |
| Proxy-Container in den neuen Netzen                       | Kanzlei und Portal sind von außen nicht erreichbar, bis er umgehängt ist                                                                                                                    |
| AAAA-Records gelöscht (verwaltetes Traefik)               | Seiten laden über IPv6 langsam oder gar nicht; `doctor` warnt                                                                                                                               |
| Port 80 aus dem Internet erreichbar (verwaltetes Traefik) | Browser warnen vor einem selbst ausgestellten Zertifikat, das Update gilt als fehlgeschlagen. Port öffnen und `./taxtronik update` wiederholen; von allein versucht es Traefik nicht erneut |
| Datenschutzhinweis (ELSTER)                               | Kontoabfragen sind gesperrt, die Seite nennt `ELSTER_PRIVACY_NOTICE_FILE`                                                                                                                   |
| eric-bridge neu erstellt                                  | Kontoabfragen scheitern; `doctor` nennt den Befehl                                                                                                                                          |
| Eigentümer von n8n angelegt                               | Mit eigenem Proxy ohne Sperre kann ihn weiter jeder anlegen, der die Adresse kennt; `doctor` warnt                                                                                          |
| n8n-Ziele freigegeben, Recherche-Rückruf umgestellt       | **Keine Meldung beim Update.** Der Knoten schlägt erst bei der nächsten Ausführung fehl, sichtbar in n8n unter „Executions“                                                                 |
| Kopie für den Zugriffsvergleich                           | Kein Vergleich mit vorher; `client-access` prüft dann nur den neuen Stand                                                                                                                   |

## 3. Rollback

**App-Rollback (keine neuen Migrationen seit dem letzten Update):**
`./taxtronik rollback` verwendet den vollständigen vorherigen Last-Good-Vertrag
aus `.taxtronik.state` (Version, Commit sowie Web- und Worker-Digest) und startet
Kanzlei, Portal und Worker neu. Kennt der Zielstand nur einen Webdienst, entfernt
der Lauf den Container `taxtronik-portal`; die Portaladresse muss dann wieder auf
Port 3000 zeigen ([Rückweg](subdomain-trennung.md#umstieg-von-einem-webdienst)). Der State enthält zusätzlich, ob beim Übergang in den aktuellen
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
Ein verwaltetes fibu folgt ebenso.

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

**Migrationen kurz halten:** `./taxtronik deploy` und `update` halten `app`,
`portal`, `worker` und `n8n` an, sobald Migrationen anstehen, und starten sie erst
nach der letzten wieder (`scripts/ops/migration.sh`). So lange ist die Kanzlei nicht
erreichbar. Die Migration hat weder `lock_timeout` noch `statement_timeout`; eine
langsame verlängert den Ausfall, statt abzubrechen. Migrationen auf großen Tabellen
deshalb vor dem Release an einem entsprechend großen Bestand messen und aufwendige
Prüfungen des Bestands vor das `ALTER TABLE` stellen (Muster:
`20261222108000_inbound_message_body_truncated`): Weist die Prüfung den Bestand ab,
ist noch keine Tabelle umgeschrieben.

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
