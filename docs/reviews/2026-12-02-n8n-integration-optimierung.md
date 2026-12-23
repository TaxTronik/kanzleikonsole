# Optimierung der n8n-Anbindung am 2. Dezember 2026

Auftrag: drei Optimierungen der n8n-Anbindung umsetzen (regelmäßiger Ende-zu-Ende-Test,
automatisch angelegtes Signatur-Credential, Erkennung veralteter Vorlagen) und den offenen
Dokumentationskonflikt zur Routenaktivierung auflösen. Ausgangsstand ist `main` auf
`9ab9b84f3386ad5a718bce52559d3a4a12e4d034` mit den noch nicht committeten Änderungen aus dem
[n8n-Upgrade und Task-Runner](2026-12-02-n8n-3-upgrade.md). Geprüft wurde gegen n8n 3.4.1 mit
externem Task-Runner in isolierten Compose-Projekten.
[Upgrade-Bericht](2026-12-02-n8n-3-upgrade.md) · [Ausgangsbericht vom 21. November](2026-11-21-tcms-integration-und-imagepflege.md) · [Nachprüfung vom 21. November](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md) · [Standprüfung](2026-12-01-standpruefung.md) · [Ablauf der Live-Probe](2026-12-02-n8n-integration-optimierung-nachweise/ablauf.txt)

## Übernommene Punkte

- [x] **Healthcheck sieht nur den Launcher** (offen aus dem
      [Runner-Nachtrag](2026-12-02-n8n-3-upgrade.md#nachtrag-vom-2-dezember-externer-task-runner)).
      Der regelmäßige Verbindungstest unten erkennt einen Runner mit falschem Token oder ohne
      Prozess und meldet ihn über `health-alert`.
- [x] **Dokumentationskonflikt zur n8n-Aktivierung** (offen seit dem
      [Ausgangsbericht](2026-11-21-tcms-integration-und-imagepflege.md), übernommen in Nachprüfung
      und Standprüfung). Die Doku beschreibt jetzt das umgesetzte Verhalten, ADR 0013 hat einen
      datierten Nachtrag. Ob der Test vor der Aktivierung wieder technisch erzwungen werden soll,
      bleibt eine Produktentscheidung (unten offen).
- [ ] Nicht bearbeitet und an ihrer Quelle offen: sperrender `cross-spawn`-Befund im n8n-Image,
      Forgejo-Lauf, Produktivbestand, AppArmor-Profil und Python-Code-Nodes.
      [Upgrade-Bericht](2026-12-02-n8n-3-upgrade.md#offene-punkte)

## Änderungen

- [x] **Regelmäßiger Ende-zu-Ende-Test.** Neuer Worker-Job `n8n-connection-probe` (alle
      15 Minuten): signierter `taxtronik.ping` an jede aktive Route mit aktivem Ping-Abo, ohne
      Testmodus, bei aktiver Verbindung. Verbindungen vom Typ n8n Cloud sind ausgenommen, weil dort
      jeder Aufruf gegen das Ausführungskontingent zählt. Ein Fehlschlag wird nach 20 s einmal
      wiederholt. Das Ergebnis schreibt der Job wie der manuelle Test an Route und Verbindung; eine
      zwischenzeitlich geänderte, deaktivierte oder in den Testmodus gesetzte Route bleibt
      unberührt. `health-alert` meldet den neuen Dienst „n8n-Verbindungstest“, sobald eine aktive
      Ping-Route zuletzt fehlschlug. Umschlag und Antwortprüfung des manuellen Tests liegen dafür
      jetzt gemeinsam in `@taxtronik/n8n-shared/probe`.
      [Job](../../apps/worker/src/jobs/n8n-connection-probe.ts) · [Alarm](../../apps/worker/src/jobs/health-alert.ts) · [Gemeinsame Bausteine](../../packages/n8n-shared/src/probe.ts) · [Queue](../../packages/config/src/job-queues.ts)
- [x] **Signatur-Credential beim Import.** Enthält eine importierte Vorlage einen HMAC-Crypto-Node,
      legt TaxTronik das Crypto-Credential `TaxTronik Outbound-Signatur <Verbindungs-ID>` über die
      Public API an oder aktualisiert ein früher angelegtes (`PATCH /credentials/{id}`) und
      ordnet es den HMAC-Crypto-Nodes zu. Ein von der Kanzlei gesetztes Credential bleibt
      unberührt. Nach einem neuen Signatur-Secret zieht TaxTronik nur dieses eigene, am Namen
      erkannte Credential nach, protokolliert das als
      `tenant.settings.n8n.signing_credential.sync` und nennt das Ergebnis in der Meldung. Fehlen
      Rechte, läuft der Import mit Hinweis weiter. Der API-Key braucht dafür zusätzlich
      `credential:update`; die empfohlenen Scopes in Anwender- und Betriebsdoku sind angepasst.
      [Modul](../../apps/web/src/server/n8n/signing-credential.ts) · [Import](../../apps/web/src/server/n8n-settings/workflows.ts) · [Abgleich](../../apps/web/src/server/n8n-settings/connection.ts)
- [x] **Vorlagenkennung und -stand.** Jeder Import schreibt
      `TaxTronik-Vorlage <ID> Version <n>` in die n8n-Beschreibung. Die Workflow-Liste liest die
      Workflows einzeln und zeigt in der neuen Spalte „Vorlage“ „aktuell“, „veraltet“,
      „Stand unbekannt“ oder „eigener Workflow“. Lehnt eine ältere n8n-Version das
      Beschreibungsfeld mit HTTP 400 ab, importiert TaxTronik ohne Kennung und weist darauf hin.
      [Vorlagen](../../apps/web/src/server/n8n/bundled-workflows.ts) · [Oberfläche](../../apps/web/src/app/staff/%28protected%29/admin/settings/n8n-workflows-section.tsx)
- [x] **Doku:** Day-2-Betrieb (Abschnitt zum automatischen Verbindungstest, Fehlerbilder,
      Alarmliste), Secret-Rotation (HMAC-Schritt, API-Key-Scopes), Anwenderdoku (Scopes,
      Credentials, Aktivierung, Vorlagenstand), Workflow-README, ADR 0013 und Changelog.
      [Day-2-Betrieb](../operations/day-2-operations.md#automatischer-n8n-verbindungstest) · [Anwenderdoku](../anwenderdoku/n8n-automatisierungen.md) · [ADR 0013](../adr/0013-workflow-spezifische-n8n-ziele.md#nachtrag-vom-2-dezember-2026-aktivierung-und-laufende-prüfung)
- [x] **Fachkatalog.** Fachliche Logik ist nicht betroffen. Zwei Dateien sind Code-Referenzen von
      Regeln (Audit-Beschriftungen, Queue-Konfiguration); die Ausnahme FK-EXC-20261202-012
      ordnet sie zu. `pnpm fachkatalog:check` (89 Regeln) und `pnpm fachkatalog:diff` bestanden.
      [Ausnahmen](../fachkatalog/AENDERUNGEN.md)

## Prüfungen

- [x] **Live gegen n8n 3.4.1 mit Runner.** Mit den Produktfunktionen: Signatur-Credential
      angelegt und beim zweiten Import aktualisiert statt doppelt angelegt; alle fünf Vorlagen mit
      Kennung importiert; Crypto-Node gebunden; Verbindungstest und Vorlage 03 ohne
      Credential-Handgriff veröffentlicht; signierter Ping bestätigt; nach dem Secret-Abgleich
      lehnte n8n das alte Secret ab und nahm das neue an; Vorlagenstand „aktuell“. Der Worker-Ping
      bestätigte in 79 ms, meldete ein falsches Secret als HTTP 500 und einen gestoppten Runner
      nach 10 s als „Keine Antwort innerhalb von 10 s (n8n, Workflow oder Task-Runner hängt).“
      [Ablauf](2026-12-02-n8n-integration-optimierung-nachweise/ablauf.txt) · [Probe](2026-12-02-n8n-integration-optimierung-nachweise/live-integration.mts.txt)
- [x] **Zwei Befunde der Live-Probe behoben.** Die Listenantwort von n8n enthält keine
      Beschreibung; die Liste zeigte deshalb überall „Stand unbekannt“. Sie liest die Workflows
      jetzt einzeln wie die Webhook-Erkennung (`listWorkflowDetails`). Das Feld `meta` scheidet aus,
      n8n lehnt es beim Anlegen ab. Außerdem meldete der Worker-Ping eine Zeitüberschreitung als
      „n8n nicht erreichbar“; er unterscheidet sie jetzt.
- [x] **Unit-Tests** unter Windows: Vorlagen-Bindung und -Kennung 10, Client und
      Signatur-Credential 10, Import mit Credential und Kennung 10, Abgleich beim Speichern 4,
      Workflow-Spalte im Render-Test 14, Validierung 21, `@taxtronik/n8n-shared` 80, Worker-Probe
      10 sowie Alarm, Scheduler, Registry und Queue-Konfiguration. Die Registry-Tests laufen nur
      mit dem globalen `env`-Block aus `ci.yml`.
- [x] **Linux-Lauf** in `node:24.22.3-bookworm` aus einem LF-Export von `main` plus allen
      Änderungen dieser Sitzung (Baum `e74c8feb`, ohne die Arbeitsdateien paralleler Sitzungen;
      danach änderten sich die Secret-Konstante im Worker-Test, Ausnahme-Eintrag und Berichte),
      mit dem globalen `env`-Block aus `ci.yml` und dem Testaufruf des Unit-Jobs: `pnpm lint`
      bestanden, `pnpm typecheck` 19 von 19 Aufgaben, Unit-Tests aller Pakete ohne
      `@taxtronik/db` 16 von 16 Aufgaben, darunter Web 6.933 Fälle (50 übersprungen), Worker 602,
      Config 176 und n8n-shared 80.
      Vor dem Commit liefen `pnpm lint` und der Worker-Test (1 Datei bestanden) erneut unter Linux
      auf dem Commit-Stand (Baum `d9903b77`); danach änderte sich nur dieser Absatz.

- [x] **Secret-Scan** mit Gitleaks 8.29.0 (Prüfsumme aus `security.yml`) über einen Snapshot
      aller Änderungen: Der erste Lauf fand das Test-Secret-Literal im neuen Worker-Test; der Test
      nutzt jetzt wie `validation.test.ts` einen Wert ohne Entropie und bestand danach erneut
      (10 von 10). Danach 0 Treffer, ebenso auf `HEAD`.

## Offene Punkte

- [ ] **Datenbankprobe der Zielauswahl.** Die Prisma-Filter des Probe-Jobs und der Alarmprüfung
      sind per Typprüfung und Mock-Test belegt, nicht gegen PostgreSQL ausgeführt.
- [ ] **Oberfläche im Browser.** Die neue Spalte ist per Render-Test geprüft, nicht in der
      laufenden Anwendung.
- [ ] **Produktentscheidung zur Aktivierung.** Soll ein erfolgreicher Test vor dem Aktivieren
      wieder technisch erzwungen werden? Bis dahin gilt die Implementierung (ADR-Nachtrag).
- [ ] **n8n Cloud ausgenommen.** Die Ausnahme vom automatischen Test ist eine
      Produktentscheidung wegen des Ausführungskontingents und mit der Kanzlei zu bestätigen.
- [ ] **Bestehende API-Keys.** Ohne `credential:update` aktualisiert TaxTronik das
      Signatur-Credential nicht; Import und Abgleich melden das. Administratoren müssen das Recht
      bei vorhandenen Keys ergänzen.
- [ ] **Veraltete Vorlagen** werden nur angezeigt, nicht aktualisiert. Ein Update ersetzt
      kanzleieigene Änderungen nicht automatisch; der Weg steht in der Anwenderdoku.
- [ ] **Forgejo-Lauf** mit Unit-, E2E- und Security-Jobs steht aus; nichts ist committet.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
