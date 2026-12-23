# Code-Sweep am 1. Dezember 2026

Geprüft wurde `main` auf `a5236cd9`. Sechs Durchsichten lasen parallel je einen Risikobereich:
Authentifizierung und Sitzungen, Autorisierung und Mandantentrennung, Dateien/Mail/ausgehende
Abrufe, Nachweisführung/Kryptografie/Aufbewahrung, Fristen/Gebühren/Rechnungen sowie Worker und
Maschinenschnittstellen. Die Durchsichten haben nur gelesen. Es wurde kein Code geändert, alle
Punkte sind offen. Der Sweep ersetzt keine Vollprüfung: Die Liste am Ende nennt, was nicht gelesen
wurde.
[Standprüfung vom selben Tag](2026-12-01-standpruefung.md) · [Vollprüfung vom 20. November](2026-11-20-vollpruefung.md) · [Berliner Kalendertag](2026-11-21-berliner-kalendertag.md)

Jeder Punkt trägt seinen Prüfstand:

- **Reproduziert:** ein ausgeführter Test oder eine Messung zeigt das Verhalten.
- **Am Code nachgelesen:** Die Hauptdurchsicht hat die genannte Stelle selbst gelesen und die Meldung
  stimmt mit dem Quelltext überein. Ein Lauf steht aus.
- **Nur gemeldet:** Die Meldung stammt aus einer Bereichsdurchsicht und wurde nicht gegengelesen.

In der Stichprobe fand sich kein Weg, auf dem ein Portalnutzer Daten eines fremden Mandanten oder
eine Kanzlei Daten einer anderen Kanzlei erreicht. Die Zugriffsbefunde betreffen die Trennung
innerhalb der Kanzlei.

## Hoch

- [ ] **Audit-Hashkette verzweigt sich unter REPEATABLE READ und SERIALIZABLE.** Reproduziert.
      `record()` liest den Vorgänger-Hash nach dem Advisory-Lock und setzt dafür READ COMMITTED voraus.
      Vier Aufrufer schreiben in Transaktionen mit höherer Isolation: Fristen-Export, GwG-Export,
      Tagesabschluss und Jahresabschluss. Committet ein zweiter Schreiber desselben Tenants zwischen
      dem ersten Statement und `record()`, entstehen zwei Einträge mit demselben `prev_hash`. Gegen
      PostgreSQL 18.7 mit allen Migrationen ergab die Probe unter READ COMMITTED eine lineare Kette
      und `ok: true`, unter REPEATABLE READ und SERIALIZABLE je einen doppelten `prev_hash` und
      `verifyChain().ok === false`. Die Kettenprüfung meldet danach dauerhaft einen Bruch, ohne dass
      manipuliert wurde. Ausstehend: Entscheidung über die Behebung, Regression als DB-Suite und
      Prüfung, ob bestehende Ketten betroffen sind.
      [Ursache](../../packages/evidence/src/service.ts) · [Probe](2026-12-01-codesweep-nachweise/record-isolation-db.test.ts.txt) · [Regel AUDIT-HASH-CHAIN-001](../fachkatalog/regeln/audit-und-assurance/audit-hash-chain-001-tenant-hashkette.md)
- [ ] **Formular-Einreichung ohne Mandanten-Zugriffsprüfung lesbar.** Am Code nachgelesen. Die
      Seite `/staff/forms/submissions/[id]` prüft Anmeldung und Modul und lädt die Einreichung dann
      per ID. Ein Aufruf von `canAccessClientTx` oder `requireClientPageAccess` fehlt, die
      RLS-Policy `form_submission_isolation` filtert nur nach Tenant. Ein Mitarbeiter ohne Zuordnung
      sieht damit Mandantenname und Antworten eines vertraulichen Mandanten, wenn er die UUID kennt.
      Die Vergleichsseite für Anforderungen prüft den Zugriff. Ausstehend: Seitentest mit
      vertraulichem Mandanten und nicht zugeordnetem Mitarbeiter.
      [Seite](<../../apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx>)
- [ ] **Tagesabschluss lässt heute mit Uhrzeit fällige Anforderungen aus.** Am Code nachgelesen.
      Die Quelle filtert `dueAt <= horizont`, der Horizont ist beim Abschluss UTC-Mitternacht des
      Berliner Tages. `Request.dueAt` trägt aber eine Uhrzeit. Eine am 1. Dezember um 23:59 Uhr
      Berlin fällige Anforderung (22:59 UTC) fehlt im Snapshot dieses Tages und erscheint am Folgetag
      sofort als überfällig. Ist sie die einzige, entfällt die Pflicht zur Eskalationsnotiz.
      Ausstehend: DB-Test mit vier Fälligkeiten um die Tagesgrenze, im Winter und im Sommer, für
      Abschluss, Vorschau und Kontrollbuch.
      [Quelle](../../apps/web/src/server/fristen/quellen/anforderungen.ts) · [Regel TAX-CONTROL-STATUS-001](../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md)
- [ ] **Storno eines versendeten Korrekturbelegs ist nicht gesperrt.** Am Code nachgelesen.
      `cancelInvoice` prüft `stornoOfId` des zu stornierenden Belegs nicht, der eindeutige Index
      verhindert nur einen zweiten Korrekturbeleg je Original. Laut Durchsicht entsteht beim Storno
      eines Korrekturbelegs ein Beleg über den positiven Betrag mit gesetztem `stornoOfId`, der in
      Überfälligkeit und Umsatzauswertung als Korrekturbeleg behandelt wird. Die Regel führt
      mehrstufige Berichtigungen als nicht abgedeckt. Dieser Konflikt zwischen Regel und Code ist
      nicht aufgelöst. Ausstehend: fachliche Entscheidung, DB-Test der Action und Seitentest der
      Schaltflächen.
      [Action](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) · [Regel INV-STORNO-REFERENCE-001](../fachkatalog/regeln/rechnungen/inv-storno-reference-001-korrekturbeleg.md)
- [ ] **Restore prüft die Integrität nicht, wenn kein Backup-Eintrag existiert.** Am Code
      nachgelesen. `getExpectedSha` liefert bei fehlendem `BackupRecord` und bei jedem Fehler der
      Abfrage `null`. Der Restore gibt dann eine Warnung aus und läuft weiter. `--latest` wählt das
      jüngste Objekt aus dem Bucket-Listing. Voraussetzung für einen Missbrauch ist Schreibzugriff
      auf den Backup-Bucket. Nach einem Totalverlust der Datenbank greift derselbe Zweig. Ausstehend:
      Test mit Objekt ohne Eintrag und mit fehlschlagender Abfrage, Entscheidung über das Verhalten
      im Wiederherstellungsfall.
      [Restore](../../apps/web/src/server/backup/restore.ts)

## Mittel

- [ ] **Staff-Upload hängt Dokumente an beliebige Analyse des Tenants.** Am Code nachgelesen. Für
      `analysisId` prüft die Commit-Route nur die Existenz im Tenant. Für Mandant, Workflow-Schritt,
      Wiedervorlage und Ordner erzwingt dieselbe Funktion Zugriff oder Mandantengleichheit. Archiv-
      und Vertraulichkeitsstatus der Analyse wurden laut Durchsicht nicht geprüft.
      [Route](../../apps/web/src/app/api/staff/documents/commit/route.ts)
- [ ] **Vertretungsblock zeigt Anforderungen gesperrter Mandanten.** Am Code nachgelesen.
      `loadAbsenceCoverage` erhält keine Session und filtert die Anforderungen abwesender Zuständiger
      nicht nach Mandantenzugriff. Sichtbar sind Titel, Fälligkeit und Mandantenname.
      [Abfrage](../../apps/web/src/server/absences/coverage.ts)
- [ ] **Auswertung nennt gesperrte Mandanten mit Stunden.** Am Code nachgelesen. Das Raw-SQL für
      „Top-Mandanten nach Stunden“ filtert nur nach Tenant.
      [Abfrage](<../../apps/web/src/app/staff/(protected)/reports/data.ts>)
- [ ] **GwG-Ausweisablauf wertet abgelöste Nachweise weiter aus.** Am Code nachgelesen. Die
      Worker-Abfrage filtert nicht auf `supersededAt: null`. Die Leser im Web tun es, das Schema
      beschreibt abgelöste Nachweise als nicht mehr auszuwerten. Folge laut Durchsicht: wiederholte
      Hinweise und nach jedem Schließen eine neue Portal-Anforderung zum alten Ausweis.
      [Job](../../apps/worker/src/jobs/gwg-expiry-check.ts) · [Regel GWG-IDENTIFICATION-EVIDENCE-001](../fachkatalog/regeln/gwg/gwg-identification-evidence-001-identitaet-und-nachweis.md)
- [ ] **Löschstichtag für Anforderungen rechnet das Jahresende in UTC.** Am Code nachgelesen, von
      zwei Durchsichten unabhängig gemeldet. `requestPurgeCutoff` nutzt `getUTCFullYear`. Eine am 31. Dezember zwischen 23:00 und 24:00 UTC geschlossene Anforderung gehört in Berlin ins Folgejahr
      und würde ein Jahr zu früh gelöscht. Die Vollprüfung hat die übrigen Aufbewahrungspfade auf
      Berliner Zeit umgestellt, dieser Pfad fehlte dort. Die Regel nennt keine Zeitzone, zwei Tests
      schreiben den UTC-Wert fest. Dieser Konflikt ist nicht aufgelöst.
      [Job](../../apps/worker/src/jobs/dsgvo-retention.ts) · [Regel DSGVO-OPERATIONAL-RETENTION-001](../fachkatalog/regeln/datenschutz/dsgvo-operational-retention-001-technische-loeschfristen.md) · [Frühere Korrektur](2026-11-20-vollpruefung.md)
- [ ] **RSS-Parser mit quadratischer Laufzeit.** Reproduziert. Der Ausdruck für `<item>` brauchte
      für präparierte Eingaben von 120, 240 und 480 KB 0,5, 2,0 und 8,1 Sekunden. Das Limit liegt bei
      2 MiB. Betroffen sind die manuelle Aktualisierung im Web-Prozess und der Worker-Job. Auslöser
      ist ein abonnierter oder übernommener Feed-Server.
      [Parser](../../packages/rss/src/index.ts)
- [ ] **Magic-Link-Anforderung unterscheidet bekannte Adressen über die Antwortzeit.** Am Code
      nachgelesen. Die Zufallsverzögerung läuft nur in den Ablehnungszweigen, der Erfolgszweig wartet
      auf den SMTP-Versand. Die tatsächlichen Laufzeiten wurden nicht gemessen.
      [Ablauf](../../apps/web/src/server/auth/magic-link.ts)
- [ ] **IP-Limits zählen volle IPv6-Adressen.** Die Normalisierung ist am Code nachgelesen: Es gibt
      keine Zusammenfassung auf ein Präfix. Nur gemeldet ist die Folge, dass eine Quelle mit einem
      /64 die Schwelle von fünf Adressen für die Kontosperre erreicht und das IP-Limit am
      Passwortschritt umgeht.
      [Rate-Limit](../../apps/web/src/server/rate-limit/index.ts)
- [ ] **Vernichtungsvermerk entfällt, wenn der Löschlauf abbricht.** Nur gemeldet. Der Job löscht
      in mehreren Transaktionen und schreibt `dsgvo.retention.run` danach. Bricht ein späterer Schritt
      ab, bleiben die früheren Löschungen ohne Audit-Eintrag.
      [Job](../../apps/worker/src/jobs/dsgvo-retention.ts)
- [ ] **Wiedervorlagen ausgeschiedener Mitarbeiter erreichen niemanden.** Nur gemeldet. Der
      Tageslauf verwirft Empfänger ohne aktiven Zugriff ersatzlos. Für GwG, Vollmacht, Rechnung und
      Einspruchsfrist gibt es einen Rückfall auf ADMIN und PARTNER.
      [Job](../../apps/worker/src/jobs/reminders-daily.ts)
- [ ] **Klagefristende nutzt den Feiertagskalender des Finanzamts.** Nur gemeldet, Konflikt
      zwischen Regel und Code. Ein Test bestätigt das Verhalten als gewollt, die Regel enthält keine
      Zeile für Gerichtsfristen. Der Sollwert braucht eine Entscheidung eines Berufsträgers.
      [Regel TAX-DEADLINE-WORKDAY-001](../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-workday-001-werktagsverschiebung.md)

## Niedrig

- [ ] **DEL-Zeichen im Dokumenttitel macht Download und Vorschau unzustellbar.** Reproduziert für
      den Header: `sanitizeFilenameForHeader` lässt U+007F stehen, `ServerResponse.setHeader` wirft
      `ERR_INVALID_CHAR`. Das Verhalten der laufenden App wurde nicht geprüft.
      [Sanitizer](../../packages/storage/src/service.ts)
- [ ] **Widerrufene Sitzung kann weiter alle Sitzungen des Kontos widerrufen.** Am Code
      nachgelesen. Die Logout-Route liest das Token ohne Widerrufsprüfung.
      [Route](../../apps/web/src/app/api/staff/force-logout/route.ts)
- [ ] **Erschöpftes Passwortkontingent antwortet ohne Hashvergleich.** Am Code nachgelesen. Nur
      ein bestehendes Konto erreicht diesen Zweig. Ein Test schreibt das Verhalten fest, es
      widerspricht der dokumentierten Zusage zur Antwortzeit.
      [Login](../../apps/web/src/server/auth/staff-login.ts)
- [ ] **Öffentliche Prüfseite erkennt ein gekürztes Kettenende nicht.** Nur gemeldet. Die Seite ruft
      `verifyChain` ohne Abgleich mit beobachteten Spitzen auf, der Worker-Prüflauf vergleicht sie.
      Voraussetzung sind Owner-Rechte in der Datenbank.
      [Regel AUDIT-VERIFY-ALERT-001](../fachkatalog/regeln/audit-und-assurance/audit-verify-alert-001-prueflauf-und-alarm.md)
- [ ] **Einspruchsfrist-Erinnerung wird nicht nachgeholt.** Nur gemeldet. Der Lauf erinnert an
      genau 14, 7 und 1 Tagen. Ein Fehler in einem Tenant beendet den Lauf für die folgenden.
- [ ] **Kanzleiweite Versand-Eskalation verschwindet durch „Alle gelesen“ eines Einzelnen.** Nur
      gemeldet. Ein Test hält das Verhalten fest.
- [ ] **`workflow-auto-resume` kann sich an 500 nicht bearbeitbaren Zeilen festfahren.** Nur
      gemeldet, setzt einen Tenant mit abgeschaltetem Modul und vielen fälligen Instanzen voraus.

## Reichweite

Ohne Befund blieben in der Stichprobe unter anderem: Sitzungs-Cookies und Widerruf, WebAuthn-Kern,
TOTP, n8n-Signaturprüfung mit Nonce, TCMS-Signatur, Virenscan und Auslieferung von Dateien,
ausgehende Abrufe über `safeFetch`, Markdown-Ausgabe, AES-GCM-Verwendung, Fristen-Engine,
StBVV-Rechner und Rechnungsnummern. Diese Aussage beruht auf Lektüre, nicht auf ausgeführten
Tests.

Nicht gelesen wurden unter anderem: Admin-Bereich, TCMS-Flächen und `tcms-nachrichten.ts`,
Subsumtions-Actions, Payroll, Posteingang auf Action-Ebene, WebAuthn-Attestation und
Zertifikatspfade, Backup-Drill, Audit-Rotation, ZUGFeRD- und Archiv-Erzeugung der Rechnungen,
StBVV-Tabellenwerte gegen die amtlichen Anlagen, SQL-Trigger außerhalb der genannten Policies sowie
die meisten Formulare und Datumsvorgaben der Oberfläche. Eine offene Regelfrage aus der
Zugriffsdurchsicht: Kanzleiinterne Dokumente ohne Mandant sind für alle Mitarbeiter herunterladbar
und löschbar, eine abweichende Regel fand sich im Code nicht.

Für die Probe zur Hashkette zog Docker den Tag `postgres:18-alpine3.23` neu und erhielt den Digest
`339a86bf…`. Der laufende Entwicklungscontainer wurde nicht neu erstellt.

## Nachtrag zur Behebung am 1. Dezember

Geprüft wurde der Arbeitsstand auf Basis von `a5236cd9` mit allen Korrekturen dieses Nachtrags.
Die Punkte oben bleiben als Stand des Sweeps stehen. Hier steht je Befund, was behoben ist und
womit es belegt wurde. „Rot/grün“ heißt: Die Regression scheiterte am alten Code und besteht mit
der Korrektur, beides ausgeführt.

### Behoben

- [x] **Audit-Hashkette.** Ein eindeutiger Index auf `audit_log (tenant_id, prev_hash)` erzwingt
      genau einen Nachfolger je Kettenglied. `withTenantContext` wiederholt Transaktionen unter
      REPEATABLE READ und SERIALIZABLE bis zu dreimal bei einem Konflikt. Gegen PostgreSQL 18.7
      bestanden Migration, Ledger, Schema-Drift, SQL-Quellen, RLS- und Fremdschlüsselprüfung sowie
      alle 48 Evidence-DB-Tests. Die fünf neuen Fälle weisen den Schreiber mit veraltetem Snapshot
      ab und belegen die Wiederholung mit zwei Versuchen. Die Migration bricht ab, wenn ein Bestand
      bereits verzweigt ist. Ein Fixture im DB-Paket fügte zwei Audit-Zeilen mit demselben Vorgänger
      ein und wurde angepasst.
      [Regression](../../packages/evidence/src/__tests__/record-isolation-db.test.ts) · [Migration](../../packages/db/prisma/migrations/20261201120000_audit_chain_linear_unique/migration.sql) · [Vorgehen bei verzweigtem Bestand](../operations/audit-kette-verzweigt.md)
- [x] **Formular-Einreichung, Vertretungsblock, Stundenauswertung, Upload an Analyse.** Alle vier
      wenden die vorhandene Zugriffsregel an. Rot/grün für je eine Regression. Der Upload verlangt
      zusätzlich Mandantengleichheit, einen nicht archivierten Stand und das Schreibrecht. Der
      Workflow-Start bindet den Sachverhalt an den Mandanten; dafür gibt es keinen eigenen Test.
      [Regel ACCESS-CLIENT-MODE-001](../fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md)
- [x] **Tagesabschluss.** Anforderungen zählen zum Berliner Kalendertag ihres Zeitpunkts, in
      Fenster, Zähler, Einordnung, CSV-Auszug und Snapshot. Rot/grün mit neun Fällen im Winter, im
      Sommer und am Tag der Zeitumstellung.
      [Regression](../../apps/web/src/server/fristen/__tests__/anforderungen-berliner-tag.test.ts)
- [x] **Storno eines Korrekturbelegs.** Ein versendeter Korrekturbeleg wird in der Action
      abgewiesen, bevor eine Nummer vergeben wird, und die Schaltfläche entfällt. Sein Entwurf bleibt
      abbrechbar. Rot/grün für SENT, OVERDUE und PAID.
- [x] **Restore.** Ohne prüfbaren Hash bricht der Restore vor `pg_restore` ab. Neu sind
      `--expect-sha256` und `--allow-unverified`. `--latest` wählt nur Objekte mit erfolgreichem
      Eintrag. Rot/grün mit 28 Fällen. Die Shell-Tests in `ops-lib.test.sh` kennen die neuen Schalter
      nicht.
- [x] **GwG-Ausweisablauf, Löschstichtag, Vernichtungsvermerk, Wiedervorlagen,
      `workflow-auto-resume`.** Rot/grün je Punkt. Ein abgebrochener Löschlauf schreibt seinen
      Audit-Eintrag mit `aborted: true`. Ein Fehler in einem Tenant hält Lösch- und Erinnerungslauf
      der übrigen nicht mehr auf, der Job gilt danach als fehlgeschlagen.
- [x] **RSS-Parser, DEL-Zeichen.** Der Parser arbeitet linear, ein Vergleich an 18 festen und
      3.000 erzeugten Feeds ergab dieselbe Ausgabe wie zuvor. Der Sanitizer entfernt U+007F.
- [x] **Magic-Link, IPv6, Logout.** Die öffentliche Anforderung antwortet in allen Zweigen im
      selben Zeitfenster. Einladungen aus der Kanzlei warten den Versand weiter ab. Buckets und
      distinkte Quellen fassen IPv6 je /64 zusammen. Der Logout widerruft nur mit gültiger Sitzung.
- [x] **Prüfseite.** Die Seite gleicht mit dem persistierten Prüfergebnis ab. Der Spitzenvergleich
      steht dafür ein zweites Mal neben der Seite.

### Nicht behoben

- [ ] **Erschöpftes Passwortkontingent.** Der Code begründet den fehlenden Hashvergleich mit
      Lastschutz. Ein Angleichen der Antwortzeit höbe diesen Deckel auf. Ausstehend: Entscheidung
      zwischen Zeitgleichheit und Lastgrenze.
- [ ] **Klagefristende.** Braucht die Entscheidung eines Berufsträgers zum maßgeblichen Ort.
- [ ] **Einspruchsfrist-Erinnerung an genau 14, 7 und 1 Tagen** und **„Alle gelesen“ bei
      kanzleiweiten Eskalationen.** Tests halten beides als gewollt fest. Ausstehend:
      Produktentscheidung.

### Offene Folgen der Korrekturen

- [ ] **Altbestand.** Die Anwendung bereinigt nicht: bereits verzweigte Audit-Ketten, früher
      geschriebene Tagesabschlüsse, positive Belege mit Originalreferenz auf einen Korrekturbeleg
      sowie Hinweise und Anforderungen zu abgelösten Ausweisen. Ob ein Bestand betroffen ist, wurde
      nicht geprüft.
- [ ] **„Als bezahlt markieren“ bei Korrekturbelegen.** Unverändert. Regel und Tests sagen dazu
      nichts.
- [ ] **Bedienproben.** Keine der Korrekturen wurde im Browser oder mit Hilfstechnik geprüft. Der
      vollständige Playwright-Lauf steht mit dem Forgejo-Lauf aus.

### Prüfumfang des Nachtrags

- [x] **Linux, Node 24.22.3, pnpm 12.20.0, PostgreSQL 18.7.** Geprüft wurde ein LF-Export des
      Arbeitsstands einschließlich neuer Dateien. Es bestanden `pnpm lint`, `pnpm typecheck`
      (19 Tasks), `pnpm format:check`, `pnpm docs:check`, `pnpm fachkatalog:check` und der
      CI-Aufruf der Unit-Tests (16 Tasks). Gegen eine frisch migrierte Datenbank bestanden das
      DB-Paket mit 963 Tests in 110 Dateien (4 deaktiviert), die Web-DB-Suiten mit 309 Tests in
      38 Dateien, die Evidence-DB-Suiten mit 48, die Worker-DB-Suiten mit 128 und die Mail-DB-Suite
      mit 3 Tests. Ledger, Schema-Drift, SQL-Quellen, RLS- und Fremdschlüsselprüfung bestanden.
      Wegen des geänderten Restore-Skripts liefen alle Suiten aus `pnpm test:ops` außer dem
      Compose-Test; sie bestanden. `pnpm fachkatalog:diff` bestand lokal mit Git-Historie und
      ordnete 45 Fachpfad-Änderungen zu.
- [x] **Im ersten Lauf gefundene Fehler der eigenen Tests.** Zwei Tests des DB-Pakets scheiterten
      am neuen Kettenindex, weil ihr Fixture denselben Vorgänger zweimal einfügte. Der neue
      Fristen-DB-Test legte Anforderungen an einem nicht aktivierten Mandanten an und scheiterte an
      der GwG-Schranke. Beide Fixtures wurden korrigiert, der Wiederholungslauf bestand. Die
      Unit-Tests liefen vor diesen beiden Fixture-Korrekturen; der übrige Quelltext ist seitdem
      unverändert.
- [ ] **Nicht gelaufen.** Der Playwright-Lauf, der Compose-Test, `pnpm guard:supply-chain` und
      ein Forgejo-Lauf. Die isolierte Suite der Mandatserweiterung lief nicht, weil sie eine eigene
      Datenbank braucht.

## Nachtrag vom 1. Dezember, Forgejo-Lauf 1377 und 1378 für `9ab9b84f`

Quelle: Aufgabenliste der Forgejo-API sowie die Job-Logs 5060 (`web`) und 5074
(„Produktionsimages und ClamAV-Engine“). Die Logs der übrigen Jobs waren ohne Anmeldung nicht
abrufbar.

- [x] **Bestanden auf dem Runner.** Format/Guards/Fachkatalog (damit auch `fachkatalog:diff` mit
      Historie), E2E Paranoid (vollständiger Playwright-Lauf, 29 Minuten), UI in Chromium und
      Firefox, Backup→Restore, XRechnung, Deploy-Readiness, Ops-Skripte, Dependency Audit,
      Secret Scan.
- [ ] **Sieben Jobs im Zeitlimit abgebrochen.** `web`, `worker`, „Migrations, RLS, Drift“ und
      „Upgrade-Pfad“ endeten nach 20 Minuten, Lint, Typecheck und Unit Tests nach 15 Minuten, alle
      zwischen 21:31:06 und 21:32:13 Uhr. Im Lauf davor (`a5236cd9`) brauchten Lint und Typecheck
      rund 4 Minuten, `web` 11 Minuten. Das Log 5060 zeigt die Verzögerung schon vor jedem
      Projektcode: `COPY` dreier kleiner Dateien 27,8 s, `chmod -R` 43,3 s, Offline-Installation
      194 s; `next build` lief danach 14 Minuten ohne Ausgabe bis zum Abbruch. Bewertung: Last
      oder E/A-Engpass auf dem Runner, kein Testfehler. Die Ursache auf dem Host ist nicht
      ermittelt. Kein einziger dieser Jobs hat auf dem Runner ein Ergebnis zu `9ab9b84f`
      geliefert; **ein Wiederholungslauf steht aus.**
- [x] **Gegenprobe Web-Image.** `docker build -f infra/docker/Dockerfile.web` aus
      `git archive 9ab9b84f` lief lokal in 4 Minuten durch (`next build` kompiliert in 34 s,
      Schritt insgesamt 120 s). Lint, Typecheck, Unit- und DB-Suiten hatten auf demselben Stand
      im Linux-Container bestanden (siehe Prüfumfang oben). Das Worker-Image und der Upgrade-Pfad
      wurden lokal nicht nachgestellt.
- [ ] **Image-Job weiter rot.** Einziger blockierender Befund ist unverändert
      `n8nio/n8n:2.48.7` (CRITICAL mit Fix = 1, `cross-spawn`). Alle anderen sieben Images:
      blockierend = 0. Entscheidung dazu ist zurückgestellt.
- [ ] **E2E Paranoid für `a5236cd9` (Task 5048) schlug fehl**, für `9ab9b84f` bestand der Job.
      Das Log zu 5048 liegt nicht vor; die Ursache ist ungeklärt.

## Nachtrag vom 2. Dezember, Wiederholungslauf für `9ab9b84f` (Tasks 5081 und 5094)

Quelle: Job-Logs 5081 („Produktionsimages und ClamAV-Engine“) und 5094 („Unit Tests (ohne DB)“).
Die übrigen Jobs des Wiederholungslaufs wurden nicht ausgewertet.

- [ ] **Unit Tests rot wegen eines Zeitlimits im Test.** 746 von 755 Dateien bestanden, 6909 Tests
      bestanden, einer schlug fehl: `kontrollbuch-seite.test.ts`, „ergibt seitenweise genau die
      vollständige Sicht“ lief 26,2 s gegen das Limit von 20 s. Der Test rechnet 150 Zufallsfälle
      durch und ist reine Rechenlast. Vergleich: auf dem Runner im Lauf zu `1c49257e` 7,2 s; lokal
      1,65 s mit `9ab9b84f` und 1,59 s mit den Quellen aus `a5236cd9` (je zwei Messungen). Die
      Änderung an der Fristenlogik erklärt den Ausfall also nicht; der Test hat auf dem Runner
      wenig Reserve. Der Job selbst lief 8 Minuten und nicht mehr ins Job-Limit.
- [ ] **Runner-Einstellung.** Beide Runner liefen zum Zeitpunkt der Prüfung noch mit
      `capacity: 4` (Start am 26. November). Host: 12 Kerne, 24 GB, davon rund 17 GB frei. Die
      Absenkung auf 2 je Runner ist vorbereitet, aber nicht als wirksam nachgewiesen.
- [ ] **Image-Job** unverändert rot, allein wegen `n8nio/n8n:2.48.7`.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
