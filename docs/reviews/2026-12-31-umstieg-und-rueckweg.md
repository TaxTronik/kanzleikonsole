# Umstieg von 0.3.0, Rückweg und Vollsicherung (31. Dezember 2026)

- Anlass: Der Umbau trennt das Mandantenportal als eigenen Dienst ab und erneuert Netze und Objektspeicher. Offen war aus
  [Umbau, Etappe 2](2026-12-28-umbau-etappe-2.md#prüfläufe), ob `./taxtronik update` diesen Weg selbst geht, und aus der
  [Nachprüfung vom 26. Dezember](2026-12-26-nachpruefung.md) `backup-full` mit echtem Docker.
- Ausgangsstand: `32b33fb1` (0.3.0). Geprüfter Stand: `38bb2c935`, soweit nicht anders genannt. Die Behebungen kamen danach
  und sind einzeln geprüft.
- Commit-Kennungen der Konsole: Außer `32b33fb1` und `e293d456` sind es Arbeitsstände von vor dem Zusammenfassen, im
  Repository nicht zu finden. Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- „0.3.0“ steht hier für den Stand von `main`, wie ihn seine `package.json` nennt. Veröffentlicht ist er nicht; das letzte
  Release ist `v0.2.1` vom 22. August 2026.
- Aufbau: eigener Docker-Daemon, beide Stände frisch als Images gebaut, signierte Testreleases in einer lokalen Registry, der
  neue Stand als 0.4.0. nginx nach unserer Vorlage. 3.009 Mandanten, 150.012 Dokumente, 30.000 Rechnungen, alles Platzhalter.
  Ohne verwaltetes Traefik, Tax-CMS und fibu.

## Umstieg

- [x] **`./taxtronik update` geht durch:** in 131 s, danach 459 Migrationen, keine offen, `doctor` ohne Fehler, Audit-Kette
      intakt. Kanzlei und Portal antworteten rund eine Minute mit 500 oder 502: während Infrastruktur und Netze neu entstehen
      und während der Migrationen.
- [x] **Interne Dateien und DSGVO-Paket** ziehen nach `staff-private` um und bleiben abrufbar, die Dateien bytegleich.
- [x] **Bedienprobe:** Rundgang durch Kanzlei und Portal im Browser, 6 von 6.
- [x] **Ungewöhnliche Anfragen** (770 an beide Dienste): kein Neustart, der Vorschau-Schlüssel wirkt nicht.
- [x] **Behoben: Die neue nginx-Vorlage ließ sich über die alte nicht neu laden.** Fünf Zonen hatten einen neuen Schlüssel
      unter altem Namen. nginx lehnt das ab und behält still die alte Konfiguration, `nginx -t` und `nginx -s reload` melden
      Erfolg. Das Portal antwortete mit 404, das Update endete nach den Migrationen mit einem Fehler. Die Zonen heißen jetzt
      anders, die [Anleitung](../operations/subdomain-trennung.md) nennt das Fehlerprotokoll.
      **Nachweis:** „lässt sich über die Vorlage von 0.3.0 neu laden“ in `nginx-template.test.mjs`, vorher rot. Dazu am
      laufenden Proxy mit der ganzen Vorlage von 0.3.0: nach dem Neuladen Portal und Kanzlei 200.
- [x] **Unpassende Daten:** Drei vorbereitete Fälle brechen die Migration ab, jeder mit Ursache und Anzahl. Nach Suche und
      Korrektur laut Handbuch setzt derselbe Befehl fort, der vierte Lauf endet mit allen Migrationen. Betroffen:
      `20261228130100`, `20261228140100`, `20261231410000`.

## Rückweg

- [x] **[Rückweg über Migrationen](../operations/disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option)**
      samt erneutem Update: interne Dateien und DSGVO-Paket sind unter 0.3.0 lesbar, dort Gelöschtes hinterlässt keine Fassung,
      nach dem zweiten Update ist die Versionierung wieder an. Die Kopie des unter 0.3.0 gelöschten Pakets entfernte die
      Speicherbereinigung nach 35 Minuten.
- [x] **Abbruch vor der ersten Migration:** `rollback` führt jedes Mal nach 0.3.0 zurück. Geprüft mit Strg+C und SIGKILL vor
      dem Neuaufbau der Infrastruktur und mitten darin, SIGKILL direkt danach, dazu fehlende Portaladresse und ungültiger Wert.
- [x] **Behoben: Reihenfolge im Handbuch.** Die Kettenprüfung stand nach dem Wechsel auf die alte Version, deren CLI
      `werkzeug` nicht kennt. Sie steht jetzt davor. **Nachweis:** Restore, `verify-chain`, `rollback 0.3.0` in dieser Folge.

## Vollsicherung mit age

- [x] **Verschlüsselung mit `age`:** `backup-full` mit laufendem und mit angehaltenem Portal, das danach aus bleibt. Der
      richtige Schlüssel entschlüsselt alles, ein fremder nichts, ein verändertes Archiv fällt bei der Prüfung auf.
- [x] **Abbruch:** Nach Strg+C beim Dump, beim Abzug der Volumes und beim Verschlüsseln laufen alle Dienste wieder. Nach SIGKILL
      stehen Kanzlei, Portal, Worker und n8n, bis die nächste Sicherung sie startet.
- [x] **Neuer Server allein aus der Sicherung,** Checkliste „Server kompletter Neuaufbau“: Zeilenzahlen, Dateien und Audit-Kette stimmen,
      Anmeldung im Browser und Abruf der Dateien gelingen.
- [x] **Behoben: Sitzungswiderruf in dieser Checkliste.** Er stand vor dem Restore und endete dort mit einem Fehler, weil er
      seit dem Umbau auch Portalsitzungen in der Datenbank löscht. Er steht jetzt danach. **Nachweis:** Neuaufbau in der
      neuen Reihenfolge wiederholt, ohne Fehler.

## Installation

- [x] `pnpm install --frozen-lockfile --prod=false` in einem Container mit leerem Store und ohne `node_modules`: 916 Pakete,
      alle heruntergeladen, Hooks wie in `allowBuilds` festgelegt. `guard:supply-chain` grün.
- [x] Die 14 CI-Jobs, lokal mit den Befehlen aus `ci.yml`: alle grün.

## Offen

- [ ] Lauf in Forgejo.
- [ ] `backup-files` und `backup-offsite` gegen einen echten Bucket.
- [x] Umstieg von `v0.2.1` nach [release.md, 2.4](../operations/release.md#24-einmaliger-umstieg-von-v021): war hier noch
      nicht mit der CLI durchgespielt. [Nachtrag](#umstieg-von-v021)
- [x] Umstieg mit verwaltetem Traefik ([Nachtrag](#verwaltetes-traefik)) und mit Tax-CMS und fibu
      ([Nachtrag](#tax-cms-und-fibu)), je in einer eigenen Installation.
- [ ] Alle drei zusammen in einer Installation.
- [ ] `tcms-release.env` und `fibu-release.env` sind leer. Verwaltetes Tax-CMS und fibu starten im Release-Kanal erst, wenn
      dort die Images aus den Commits in `VENDOR.json` stehen. Vor dem Release einzutragen.
- [ ] Ein Abbruch beim Verschlüsseln hinterlässt ein unvollständiges Archiv ohne Manifest unter `backups/full/`. Prüfung und
      Entschlüsselung lehnen es ab, Platz belegt es bis zum Löschen von Hand. Nach dem Code in 0.3.0 ebenso, nicht geändert.

## Nachtrag vom 31. Dezember 2026

Drei Umstiege, die im Lauf oben fehlten, jeder mit Rückweg und erneutem Update. Images frisch gebaut, Laborregistry, nur
Platzhalter.

### Umstieg von `v0.2.1`

Neuer Stand: `23e17691b`. Bestand: Dokumente, unterschriebene Vollmacht, geprüfte GwG-Akte, Rechnung, SMTP- und n8n-Zugangsdaten.

- [x] **Update nach der Liste in `release.md` 2.4:** dreimal, 97 bis 154 s, danach 459 Migrationen, `doctor` ohne Fehler. Wer
      vorher auf einen Mandanten zugreifen durfte, darf es danach, sonst niemand.
- [x] **Zugangsdaten:** SMTP-Passwort, n8n-API-Schlüssel und n8n-Signaturgeheimnis entschlüsselt der neue Stand richtig, vor und
      nach dem Umschlüsseln.
- [x] **Rückweg nach [DR 9.4](../operations/disaster-recovery.md#94-zurück-auf-v021):** in 67 s, 159 Migrationen, Bestand und
      Zugangsdaten wie vorher.
- [x] **Bedienprobe** nach Update und Rückweg: alter zweiter Faktor, Dokument, Portal-Link, Antwort mit Datei, Vollmacht,
      Testmail; 8 von 8.
- [x] **Behoben, Handbuch:** Eine Abfrage der Bestandsprüfung lief unter `v0.2.1` nicht, `backup-full` braucht dort root, und
      DR 9.4 sagte nicht, welcher Dump der richtige ist. Mit dem neuesten meldete `v0.2.1` Erfolg und lief auf der neuen
      Datenbank. **Nachweis:** Abfragen und Rückweg in der berichtigten Fassung ausgeführt.
- Nicht betroffen und daher nicht geprüft: Schritte für eric-bridge und eigene n8n-Workflows.

### Verwaltetes Traefik

Von `32b33fb1` auf `23e17691b`, 3.009 Mandanten, 150.012 Dokumente, Zertifikate von einer eigenen ACME-Teststelle.

- [x] **Update bei gesperrtem Port 80** endet nach 291 s mit einem Fehler, der den Port nennt. Nach dem Öffnen führt derselbe
      Befehl in 67 s zu Ende, mit neuen EC-Zertifikaten.
- [x] **Rückweg nach DR 9.2** in 73 s, mit den früheren Zertifikaten. Erneutes Update in 158 s, ohne neue Ausstellung.
- [x] **Bedienprobe** durch Traefik: 6 von 6.

### Tax-CMS und fibu

Von `32b33fb1` auf `d52b6dd31`, beide Dienste verwaltet und gefüllt, eigener nginx, Release-Dateien im Labor ausgefüllt.

- [x] **Update** in 215 s. Beide Dienste sind erreichbar und melden denselben Vertragsstand wie die Konsole. Zeilenzahl und
      Prüfsumme je Tabelle sind gleich, außer Einmalkennungen und Lebenszeichen des Workers.
- [x] **Rückweg** auf `32b33fb1` samt Dumps beider Dienste in 159 s, Bestand wie vorher. Erneutes Update in 172 s.
- [x] **Falsch gepaarte Stände** (alte Konsole mit neuen Diensten und umgekehrt): Das Update bricht ab, der bisherige Dienst läuft
      weiter, fachliche Daten bleiben gleich. Heraus führen der berichtigte Release oder `rollback`.
- [x] **Behoben, Handbuch: Pflichtbackup unter `32b33fb1` mit verwaltetem fibu.** Dessen CLI kennt die Geheimnisdateien nicht und
      bricht vor jeder Änderung ab. [release.md, 2](../operations/release.md#2-update-einspielen-betreiber-seite) nennt den
      Aufruf, mit dem es gelang.
- [x] **Behoben: `doctor` prüfte das Portal gegen das Netz der Kanzlei** und warnte deshalb nach jedem Update. **Nachweis:**
      `ops-fibu.test.sh`, vorher rot, und `doctor` am laufenden Stand.
- [x] **Behoben: Ereignis ohne Anlage ließ sich im Portal nicht melden.** Ohne Auswahl schickt der Browser ein leeres Dateifeld
      ohne Dateinamen. An der Server-Action kommt es als leere Datei namens `undefined` an; der Filter kannte nur den leeren
      Namen. Eine erste Behebung nahm `blob` an, ihr Test war grün, im Browser blieb der Fehler.
      **Nachweis:** Bedienprobe mit gebauter Anwendung und echtem Tax-CMS (`2c7771fc`). Vorher „Eine Datei ist leer.“, danach
      Vorgangsnummer und Ereignis im Tax-CMS. Mit Anlage geht es vorher wie nachher, eine leere Datei sperrt den Knopf. Dazu
      `portal-anlagen.test.ts`, vorher rot.
- Die übrigen Dateifelder in Portal und Kanzlei sind im Code durchgesehen: Keines unterscheidet nach dem leeren Namen. Die
  Lohnanlagen melden ohne Auswahl „Die Datei ist leer.“ statt „Datei auswählen.“ und speichern nichts; nicht geändert.

## Endstand

Läufe vom 31. Dezember 2026, alle am Stand `7d880eb97`; danach kamen nur diese Berichte. Gegenüber `e8a397f36`
neu sind die Formatierung eines Tests, BusyBox ab 1.37.0-r35 in den Images von Web und Worker und Dokumentation.

- [x] **`ci.yml`:** Alle 14 Jobs im ersten Anlauf grün. Volle Browsersuite 339 Tests, Oberflächentests 156, Datenbank-Suiten 6.065,
      Unit-Tests der Web-App 11.716. In `quality` steckt die frische Installation ohne `--ignore-scripts`, 916 Pakete.
- [x] **`security.yml`:** `service-images` und `dependencies` grün.
- [x] **`secrets` aus `security.yml`:** vor der Übernahme an der zusammengefassten Historie grün, 1.522 Commits ohne Fund. Ein früherer
      Lauf hatte in diesen Berichten zwei Regelkennungen als Schlüssel gemeldet. Es waren keine Geheimnisse; die Stellen sind
      umgeschrieben.
- [x] **Schritte aus `release.yml` ohne Geheimnisse:** grün in 590 s, samt Bau, SBOM und Start als ganzer Stack. Image-Scan von Web und
      Worker: HIGH mit verfügbarer Korrektur je Image 0 statt 9, CRITICAL 0. Ein erster Anlauf brach nach 6 s ab, weil der
      Arbeitskopie zwei Git-Ersatzverweise fehlten. Am Stand lag es nicht; er blieb unverändert.
- [x] **Update von `32b33fb1` mit verwaltetem Traefik:** in 136 s mit rc 0, während die CI-Jobs liefen. Danach 460 Migrationen, Mandanten,
      Dokumente, Rechnungen und GwG-Akten vollzählig. `doctor` endet mit rc 0 und denselben zwei Warnungen wie unten. Anmeldung und
      Bedienprobe durch Traefik 6 von 6. Kanzlei, Portal, Worker und Lesedienst laufen mit BusyBox 1.37.0-r35.
- [ ] Lauf in Forgejo und die Schritte, die Geheimnisse brauchen oder veröffentlichen.
- [ ] Rückwege, Tax-CMS und fibu als verwaltete Dienste, der Umstieg von `v0.2.1` und die neue Installation liefen an früheren
      Ständen, nicht noch einmal am Endstand.

### Gesamtlauf davor am Stand `e8a397f36`

Läufe vom 31. Dezember 2026, nachdem alle Korrekturen zusammengeführt waren. Danach kam zuerst nur die Formatierung eines Tests
(`2e5069664`) hinzu. Jeder Job lief in einem eigenen Docker-Daemon, die Images sind ohne Zwischenspeicher gebaut.

- [x] **`ci.yml`:** Alle 14 Jobs sind grün. `quality` war zuerst rot, weil die Formatierung in `invite-binding.test.ts` nicht
      stimmte; an `2e5069664` sind `quality` und `lint` grün.
      Volle Browsersuite 339 Tests, Oberflächentests 156, Datenbank-Suiten 6.065, Unit-Tests der Web-App 11.716.
- [x] **`security.yml`** (drei Jobs) und die Schritte aus `release.yml` ohne Geheimnisse: grün, je Image neun Befunde HIGH, kein
      CRITICAL.
- [x] **Update von `32b33fb1` mit verwaltetem Traefik:** in 127 s, danach 460 Migrationen, Mandanten, Dokumente, Rechnungen und
      GwG-Akten vollzählig. Beide Adressen fielen zusammen rund eine Minute aus. `doctor` endet mit rc 0 und warnt zweimal zu
      Recht: n8n hat keinen Eigentümer, und neun Demodateien liegen in einem unbekannten Bucket. Bedienprobe durch Traefik 6 von 6.
- [x] **n8n nach dem Update:** `POST /rest/owner/setup` von außen ergibt 403.
- [x] **Neue Installation auf einer leeren Maschine** mit `backup-full`: siehe
      [Erstinstallation](2026-12-31-erstinstallation-traefik.md#nachtrag-vom-31-dezember-2026-neue-installation-am-stand-e8a397f36).
- [x] **Migrationen aus `32b33fb1`** sind unverändert. `fachkatalog:diff` gegen `32b33fb1` und `e293d456` ist grün.
- [x] **Abhängigkeiten:** `pnpm-lock.yaml` und alle `package.json` sind seit `23e17691b` gleich. Die frische Installation mit
      leerem Store und ohne `--ignore-scripts` an jenem Stand gilt deshalb weiter; sie wurde nicht wiederholt.
