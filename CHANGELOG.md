# Changelog

Änderungsjournal für TaxTronik. Der letzte getaggte Release-Stand ist
[`v0.2.1`](#021---2026-08-22) vom 22. August 2026. **`0.3.0` ist noch nicht
veröffentlicht.** Die Versionsnummer in `package.json` bezeichnet den
Entwicklungsstand; alle Änderungen seit `v0.2.1` stehen unter `[Unreleased]`.

Einträge mit **[Scope]** betreffen Module des
[Prüfungs-Scopes](docs/compliance/idw-ps880-pruefungsbereitschaft.md)
(Fakturierung, Dokumentenarchiv, Audit-Protokollierung, Zugriffsschutz oder
Backup/Restore). Diese Kennzeichnung dient der späteren Abgrenzung für
Folgeprüfungen; sie ist keine fachliche oder PS-880-bezogene Freigabe.

Neue Einträge werden unter der passenden vorhandenen Kategorie in
`[Unreleased]` ergänzt. Ein datierter Versionsabschnitt entsteht erst bei der
tatsächlichen Release-Erstellung. Eine geplante Versionsnummer oder ein
Entwicklungsdatum begründet keinen Release-Abschnitt.

## [Unreleased]

Noch nicht veröffentlicht. Fachliche Prüfungen und organisatorische
Pilotentscheidungen bleiben gesondert zu dokumentieren.

### Hinzugefügt

- Mandantengrenze prüfen: `./taxtronik werkzeug client-access` vergleicht nach einem Update je Person
  und Tabelle, was die Datenbank zeigt, mit der Zugriffsregel, auf Wunsch auch mit einer Kopie von
  vorher. An einem großen Testbestand dauert das 5 bis 8 Minuten, vollständig 24
  (ACCESS-CLIENT-MODE-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** Dokumente unter „Kanzlei-intern“ lassen sich als vertraulich kennzeichnen, beim
  Hochladen oder später in der Liste. Dann sehen, suchen, laden und quittieren sie nur noch Admin und
  Partner. Vorhandene Dokumente sind nicht gekennzeichnet
  (ACCESS-INTERNAL-DOCUMENT-001, ungeprüfter Entwurf; [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- Überlastet das Mandantenportal die Datenbank, hält `./taxtronik compose stop portal` es an und
  beendet seine Datenbanksitzungen. Lässt sich eine nicht beenden, folgt nach fünf Sekunden ein harter
  Abbruch, bei dem sich auch die Kanzlei kurz neu verbindet. Solange die Kanzlei läuft, lassen
  `backup-full` und die Befehle für Tax-CMS und fibu ein angehaltenes Portal aus; `deploy`, `update`
  und `rollback` starten es wieder ([Anleitung](docs/operations/day-2-operations.md#das-portal-überlastet-die-datenbank)).
- `./taxtronik doctor`, `deploy` und `update` prüfen Kanzlei und Portal einzeln: Adressen, Ports,
  Schlüssel, Bereitschaft und die Zugänge des Portals zu fibu und Tax-CMS. `doctor` nennt außerdem
  Dateien mit unerwartetem Speicherort (`SPEICHERORTE`)
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- `./taxtronik werkzeug verify-chain`, `verify-deploy`, `restore-selftest` und `secret-box-rewrap`
  ersetzen auf dem Server die gleichnamigen pnpm-Aufrufe. Die Verwaltung nennt zur Prüfung der
  Audit-Kette den neuen Befehl ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Tax-CMS und fibu nennen den Stand ihres Vertrags mit der Konsole. Weicht er ab, sagen Einstellungen
  → Integrationen, `./taxtronik doctor` (`TCMS_VERTRAG`, `FIBU_VERTRAG`) und `tcms status` oder
  `fibu status`, welche Seite zu aktualisieren ist (TCMS-DIENST-001, FIBU-DIENST-001, ungeprüfte
  Entwürfe; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Tax-CMS: Der Arbeitskorb zeigt der zweiten Person Anträge, ein Ereignis zu verwerfen, und führt
  direkt zum Ereignis. Der Rückblick auf Feststellungen nennt die heutige Vertraulichkeit, wenn sie vom
  Stichtag abweicht. Die Triage kennzeichnet Folgen ohne dokumentierte Neubewertung, die
  Kontrollmatrix Kontrollen ohne planmäßige Durchführung (TCMS-DIENST-001;
  [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-1.md)).
- 16 SQL-Dateien nehmen die neuen Zugriffsregeln der Datenbank ohne Backup und ohne Rollback der
  Anwendung zurück (`packages/db/prisma/rollback/`,
  [Disaster Recovery 9.3](docs/operations/disaster-recovery.md#93-nur-die-policies-zurück)).
- **[Scope]** Das Format der Prüfkette ist mit festen Testvektoren und einem unabhängigen
  Python-Skript festgeschrieben; Code und bestehende Hashes sind unverändert (AUDIT-HASH-CHAIN-001,
  AUDIT-ARCHIVE-001).
- CI: `pnpm guard:migrationen` hält an, wenn eine veröffentlichte Migration geändert oder gelöscht
  wurde; sonst bräche das Update bestehender Installationen ab. Der Job `tcms-vertrag` prüft den
  Tax-CMS-Client gegen den Dienst aus dem Commit des übernommenen Vertrags. Ein wöchentlicher Lauf
  meldet, welche Kopien aus Tax-CMS, fibu, taxone und der Konsole hinter ihrer Quelle liegen; Merge und
  Release hält er nicht auf. Renovate kann über `RENOVATE_WEITERE_REPOS` weitere Repositories
  mitführen ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Benutzerverwaltung: Beim Deaktivieren eines Kontos stehen offene Wiedervorlagen,
  Workflow-Schritte, Telefonzettel, Termine, Markierungen und Mandatszuständigkeiten mit Link zum
  Umverteilen.
- Eine Ablehnung von Urlaub kann begründet werden; die Begründung steht in Benachrichtigung und
  Antrag.
- **[Scope]** Das DSGVO-Auskunftspaket eines Kontakts enthält Mandantenpost, Bekanntgaben,
  Formularfassungen und Ausfüllhilfen, nennt bewusst ausgelassene Daten mit Grund und verlangt die
  Prüfung der Audit-Einträge (DSGVO-CONTACT-EXPORT-001).
- Fristenkontrollbuch: Bescheide ohne Einspruchsfrist und ohne internen Prüftermin stehen als
  „Fristlage ungeklärt“ ohne Datum in Ansicht, CSV und Tagesabschluss und werden täglich gemeldet.
  Das Formular nennt diese Folge vor dem Speichern (Regel `TAX-CONTROL-STATUS-001`, ungeprüfter
  Entwurf).
- Tageserinnerung: 14, 7 und 1 Tag vor einer offenen Klagefrist geht ein Hinweis an die zuständigen
  Personen (Regel `TAX-NOTICE-APPEAL-001`, ungeprüfter Entwurf).
- **[Scope]** Eigene E-Mail-Vorlagen der Kategorie „Rechnung“ lassen sich Rechnungstypen zuordnen;
  die mitgelieferten Texte zu Rechnung, Korrekturbeleg und Vollmacht sind in der Vorlagenverwaltung
  anpassbar, mit den dort gültigen Platzhaltern.
- **[Scope]** Gebührenkalkulationen zeigen den Status der übernommenen Rechnung und lassen sich als
  neue Kalkulation kopieren (Regel `STBVV-CALCULATION-001`).
- Wissensdatenbank: Entwürfe stehen in einer eigenen Ansicht und erscheinen gekennzeichnet in beiden
  Suchen (ACCESS-SEARCH-SCOPE-001).
- Einstellungen → Integrationen und `/api/health/detail` zeigen den Zustand des Tax-CMS.
- Ansprechpartner: Login-Link direkt aus der Zeile erneut senden.
- **[Scope]** Rechnungsentwürfe weisen vor dem Versand darauf hin, wenn der E-Rechnung die
  Rechnungs-E-Mail des Mandanten oder die USt-IdNr. der Kanzlei fehlt (Regel
  `INV-ARCHIVE-EINVOICE-001`).
- Prüferkonten-Verwaltung `/staff/prueferkonten` und Einzelrecht „Prüferkonten“
  (`FIBU_AUDITOR_MANAGE`; E18, K-R17; Regeln `FIBU-AKTEUR-001` und
  `ACCESS-STAFF-PERMISSION-001` als ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-18-pruefer-konten-recht.md)): Prüferkonten sperren,
  entsperren und den Zugang neu vergeben (neues erstes Passwort, Einmalcode wird neu
  eingerichtet) mit eigenen Prüfeinträgen. Die Leitung (ADMIN, PARTNER) hat das Recht implizit
  und weist es in der Benutzerverwaltung zu; ohne das Recht kein Menüpunkt und „Seite nicht
  gefunden“. Migrationen `20261218150000_fibu_auditor_manage_permission` und
  `20261218150100_staff_auditor_account_guard`.
- Zeitstempel der Tagessiegel von fibu durch die Konsole (E13, Entscheidung vom 18.12.2026; Regeln
  `FIBU-DIENST-001` und fibu `FIBU-AUDIT-TRAIL-001` als ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-18-e13-zeitstempel-konsole.md)): Der Worker-Job
  `fibu-zeitstempel` holt alle 15 Minuten je Tenant mit Modul `fibu` die Siegel ohne Zeitstempel,
  stempelt sie mit der TSA aus den Einstellungen, prüft die Antwort gegen die Vertrauensanker und
  liefert sie an fibu ab. Ohne externe TSA (nur lokaler Entwicklungsstempel) bleiben die Siegel
  offen; Fehler beenden den Lauf des Tenants, der nächste versucht es erneut. Der vendorte Vertrag
  stammt aus fibu `fcf9f0e` (zwei Systemendpunkte, drei Prüfcodes mit festen Texten; die entfernte
  Übernahme `uebernahme.ts` fällt weg).
- Betrieb des KI-Lesediensts von fibu über AWS Bedrock (fibu `FIBU-AI-READER-001`, ungeprüfter
  Entwurf; Entscheidung D-54/E22 vom 18.12.2026;
  [Prüfbericht](docs/reviews/2026-12-18-bedrock-lesedienst-konsole.md)): neues Material
  `bedrock-zugang` (Zugangsschlüssel im Format der AWS-CLI, nur als Datei,
  `./taxtronik fibu material bedrock-zugang <datei>`), Variablen `FIBU_BEDROCK_MODELL`,
  `FIBU_BEDROCK_REGION` (nur Geografie EU, Standard `eu-central-1`), `FIBU_BEDROCK_ROLLE_ARN`,
  `FIBU_BEDROCK_ZEITLIMIT_MS` und Schalter `FIBU_LESEDIENST` je Instanz. Der Compose-Wrapper
  setzt für `fibu-api` und `fibu-worker` nur bei vollständiger Konfiguration
  `FIBU_LESEDIENST=an` und nennt sonst den Grund; `status` und `doctor` zeigen den Stand.
  Angeschlossen ist der Lesedienst erst mit dem passenden fibu-Stand.
- Rückfragen der Mandantin in taxone über das Postfach der Konsole (E3.1, K-T01; Regeln
  `FIBU-DIENST-001`, `PORTAL-INBOX-SUBMISSION-001`, `MAIL-OUTBOX-001`,
  `ACCESS-NOTIFICATION-RECIPIENT-001` als ungeprüfte Entwürfe; [Prüfbericht E3](docs/reviews/2026-12-18-fibu-e3-befunde.md)): Frage und Antwort stehen
  als Thread im Postfach, fibu erhält nur Thread- und Nachrichten-ID. Eine neue Frage plant eine
  E-Mail an die Betreuung des Mandanten ein (Anlass `taxone-rueckfrage`, ohne Fragetext und
  Mandantennamen, nur Link).
- Eingangsweg am Dokument (E3.5, K-T02; `FIBU-NACHWEIS-001`): `origin` (Upload der Kanzlei,
  Upload im Portal, Abholung aus fibu, sonst Sonstiges; Migration
  `20261218100000_document_origin`), beim Anlegen gesetzt und unveränderlich.
- Lebenszeichen der Worker im Admin-Bereich (E3.6, fibu D-64): `/staff/admin/jobs` zeigt Konsole-
  und fibu-Worker; Healthcheck des fibu-Workers in `docker-compose.fibu.yml`, doctor-Zeile
  `FIBU_worker_leben`.
- `e2e-paranoid` startet einen Konsole-Worker; `27-fibu-taxone` prüft den Belegfluss bis fibu und
  eine Rückfrage, `28-statuscodes` die Statuscodes im Portal (E3.4, K-T03).

- fibu-Oberflächen gegen den Dienst (F6, ADR 0016; Regeln `FIBU-AKTEUR-001`,
  `FIBU-DIENST-001`, `FIBU-NACHWEIS-001`, `FIBU-ELSTER-USTVA-001` als ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-17-fibu-oberflaeche.md)): Kanzlei, Prüfer und Portal
  sprechen nur noch über `apps/web/src/server/fibu/*` und `@taxtronik/fibu-client` mit fibu.
  - Finanzbuchführung des Mandanten (Übersicht, Buchungen mit Werkbank, Konten, Belege,
    Anlagen, Steuern und Voranmeldung, Jahresabschluss und Exporte, Prüfung, Einstellungen)
    und Arbeitsliste `/staff/fibu`; Navigation in der Gruppe „Buchhaltung“, nur wenn der
    Dienst eingerichtet ist.
  - Bestätigungsdialog der erneuten Anmeldung für die sieben kritischen Aktionen.
  - Prüferansicht `/staff/pruefer` (Freigaben, Journal, Konten, Belege, Exporte mit
    Downloads); Prüferkonten entstehen erst nach der Freigabe in fibu.
  - taxone („Mein Betrieb“) im Portal und in der Mandantenakte gegen fibu; die Oberfläche
    ist als Vendor-Kopie `@taxone/ui` (taxone@20cd880, `guard:taxone-vendor`) eingebunden.
  - Belege aus Konsole und Portal reicht der Worker-Job `fibu-belege` als Systemakteur an
    fibu weiter; `/api/health` prüft den Dienst.
  - ELSTER zur Voranmeldung: fibu friert den Stand ein, die Konsole prüft lokal oder
    übermittelt über `packages/elster` und meldet das Ergebnis zurück.
  - Bezeichnungen und Formatierung aus dem Vertrag (`@taxtronik/fibu-contract/anzeige`)
    statt eigener Kopien; vendort aus fibu@8e6d075, mit dem Einstieg `./uebernahme` für die
    Formate des Übernahmepakets (F7).
  - E2E gegen fibu aus dem gepinnten Commit im Job `e2e-paranoid`: `25-fibu`,
    `26-fibu-ustva` (mit ELSTER-Attrappe) und `27-fibu-taxone`.

- fibu-Anbindung (F5, ADR 0016; Regeln `FIBU-AKTEUR-001`, `FIBU-DIENST-001`,
  `FIBU-NACHWEIS-001`, `FIBU-ELSTER-USTVA-001` als ungeprüfte Entwürfe): Die
  Finanzbuchführung läuft als eigener Dienst fibu und wird wie das Tax-CMS angebunden.
  - Vendorter Vertrag `@taxtronik/fibu-contract` (fibu@fe37776, `pnpm guard:fibu-contract`
    in `pnpm lint`, Aktualisierung mit `scripts/fibu/sync-contract.mjs --commit`) und
    Transport-Client `@taxtronik/fibu-client` (nur Registereinträge, Bindung `cli`/`pfg`,
    Dateiantworten mit Längen- und SHA-256-Prüfung, Fehler mit `grund`/`konflikt`).
  - Konfiguration `FIBU_DEPLOYMENT` (`managed`, `external`, `disabled`) mit `FIBU_URL`,
    Dienst-Token und Signaturschlüssel (Wert oder Datei), Modulschalter `fibu`,
    Gesundheitscheck `checkFibu` (noch nicht in `/api/health`).
  - Einzelrechte `FIBU_BOOK`, `FIBU_POST`, `FIBU_ADMIN` und Kontoart
    `staff_user.account_kind` für Prüferkonten.
  - Erneute Anmeldung vor kritischen Aktionen (`staff_step_up_grant`) mit den sieben
    Aktionen aus dem Vertrag; die Konsole löst sie mit der Akteursbestätigung ein (`stp`).
  - Akteursschicht `apps/web/src/server/fibu/*` für Kanzleipersonen, Prüferkonten und
    Portal-Kontakte.
  - Bindung von Konsole-Dokumenten an fibu (`fibu_document_reference`) mit Lösch-,
    Versions-, Umklassifizierungs- und Mandantenwechselsperre; Worker-Job `fibu-abholung`
    legt Dateien aus fibu wie einen Upload ab (ClamAV, GOBD, Object-Lock, Journal) und
    bestätigt mit SHA-256 und Ablageklasse, idempotent über die Abhol-ID; jede endgültige
    Abweisung (über 25 MiB, Virenfund, abweichende Datei, unbekannte Klasse) meldet er mit
    festem Grund an fibu, bei Fehlschlag im nächsten Lauf erneut.
  - Vertragstest gegen einen echten fibu-Dienst aus dem Commit des vendorten Vertrags
    (`scripts/fibu/vertragstest.sh`, `packages/fibu-client/src/__tests__/vertrag-dienst.test.ts`).
  - Worker-Job `fibu-stammdaten`: Name und Steuerregion der zugelassenen Mandanten als
    Systemakteur an fibu, nur bei Änderung. Die Steuerregion folgt der ersten aktiven
    Steuerverbindung mit gültigem Land, sonst der Einstellung `tax_region` der Instanz, sonst
    keiner (nur bundeseinheitliche Feiertage); ein USt-Status wird nicht übertragen.
  - ELSTER-Übermittlungsprotokoll der Konsole (`elster_uebermittlung` mit nur anfügbaren
    Ereignissen und Prüfeinträgen); fibu hält keine Steuernummer.
  - Betrieb: `docker-compose.fibu.yml` und `docker-compose.fibu-anbindung.yml`,
    `./taxtronik fibu setup|status|rotate-token|rotate-key|rotate-siegel|material|backup|restore|disable`
    mit doctor-Prüfungen, Pins in `infra/compose/fibu-release.env` mit Prüfung im Release
    (`verify-fibu-pins.sh`), Doku `docs/operations/fibu-betrieb.md`.

- **[Scope]** fibu-Übernahme (F7, Regel `FIBU-NACHWEIS-001`, ungeprüfter Entwurf):
  Operator-Funktion `apps/worker/src/fibu/uebernahme` legt die Dateien eines
  Übernahmepakets von fibu (Belege aus dem alten fibu, Eingänge aus
  taxone) über den gemeinsamen Upload-Weg ab (Virenscan, Stufe GOBD, Frist nie
  kürzer als die Mindestfrist der Liste), Dokument und Versionen unter den IDs der Liste
  über `createDocumentWithVersion` und das neue `createDocumentVersion` (`packages/db`),
  mit Bindung `fibu_document_reference` an die letzte Version; in fibu entfernte Belege
  werden ausgeblendet. Nur gültige UUIDs; eine in der Konsole anders belegte ID (über
  alle Tenants geprüft) bricht vor dem ersten Schreiben ab; der Prüfeintrag je Dokument
  nennt die Herkunft der IDs. Liste und Quittung prüft die Konsole mit den Schemas des
  fibu-Vertrags (`@taxtronik/fibu-contract/uebernahme`). Ergebnis ist eine Quittung mit
  Version, Dokument und SHA-256 je Eintrag,
  die fibu einträgt; ein Ausfall hinterlässt eine Teilquittung; Probelauf mit
  `--probelauf`. Das Paket muss außerhalb jedes Git-Arbeitsbaums liegen. fibu verbindet
  sich dafür nie zur Konsole. Entfällt seit dem 18. Dezember 2026 (siehe „Geändert“).
- n8n: Ein Worker-Job prüft alle 15 Minuten jede aktive Route mit `taxtronik.ping`
  per signiertem Verbindungstest. Damit fallen auch ein nicht veröffentlichter
  Workflow, ein unlesbares Signatur-Credential und ein hängender Task-Runner auf, die
  die reinen Healthchecks nicht sehen. Das Ergebnis steht an Route und Verbindung;
  bleibt ein Test fehlgeschlagen, meldet `health-alert` den Dienst
  „n8n-Verbindungstest“ an `OPS_ALERT_EMAIL`. n8n-Cloud-Verbindungen sind wegen ihres
  Ausführungskontingents ausgenommen.
- n8n: Der Vorlagenimport legt das Crypto-Credential
  `TaxTronik Outbound-Signatur <Verbindungs-ID>` an und ordnet es den Crypto-Nodes zu;
  der Verbindungstest ist danach ohne Handgriff veröffentlichbar. Nach einem neuen
  Signatur-Secret aktualisiert TaxTronik dieses Credential selbst. Der API-Key braucht
  dafür zusätzlich `credential:update`. Jeder Import trägt eine Vorlagenkennung in der
  n8n-Beschreibung; die Workflow-Liste zeigt je Vorlage „aktuell“, „veraltet“ oder
  „Stand unbekannt“. Die Dokumentation zur Routenaktivierung beschreibt jetzt das
  umgesetzte Verhalten; ADR 0013 hat dazu einen Nachtrag. Nachweise im
  [Prüfbericht](docs/reviews/2026-12-02-n8n-integration-optimierung.md).
- **[GwG]** Das Mandanten-Onboarding speichert den Stand kurz nach jeder Änderung
  und setzt nach einem Neuladen oder auf einem anderen Gerät dort fort; am Rechner
  zeigt „Auf dem Smartphone fortsetzen“ dafür einen QR-Code mit dem persönlichen
  Link. Gespeichert werden Angaben und Verweise auf hochgeladene Dateien, nie die
  Datenschutzerklärung. Haben zwei Geräte parallel geändert, wird nichts still
  überschrieben; der Wizard bietet das Neuladen an. Der Zwischenstand endet mit
  der Einreichung, sobald die Kanzlei die Einladung zurückzieht oder durch eine
  neue ersetzt, mit der Vernichtung der Prüfung oder der Anonymisierung des
  Mandanten; eine abgelaufene Einladung behält ihn, es gibt keine Löschung nach
  Zeitablauf (Tabelle `gwg_onboarding_draft`, Migrationen 20261022200000 und
  20261022203601; GWG-SELF-ONBOARDING-001).
- **[Scope] [TCMS]** Admins und Partner geben ungeklärte Anlagen einer Portal-Meldung frei,
  wenn das Tax-CMS bestätigt, dass kein Ereignis die Datei führt: Pflichtbegründung,
  Audit `tcms.anlage.freigegeben`, frühestens 23 h 10 min nach dem ersten Senden; der
  SQL-Ablauf im Betrieb ist nur noch Notfallweg (TCMS-NACHWEIS-001).
- **[TCMS]** `document.uploaded` auch für Tax-CMS-Nachweise (`source: tcms-nachweis`) und
  Anlagen von Portal-Meldungen (`tcms-meldung`), ohne Inhalte (TCMS-NACHWEIS-001).
- **[Scope] [TCMS]** Tägliche Sicherung des verwalteten Tax-CMS per Host-Crontab (01:30),
  Rotation in `backups/tcms-zeitplan/` (`TCMS_BACKUP_KEEP`, Standard 14), Zeitstempel,
  `doctor`-Warnung nach 26 h und Kommando `tcms backup-schedule`.
- **[TCMS]** Portal-Meldungen mit offenem Ausgang (Zeitlimit, Transport,
  5xx) wiederholt dieselbe Person mit demselben Idempotenzschlüssel und
  demselben Inhalt (TCMS s10): erneut absenden, automatisch beim nächsten
  Öffnen der Meldeseite oder „Jetzt erneut übermitteln“, höchstens 23 Stunden
  nach dem ersten Senden; das Tax-CMS liefert dann dasselbe Ereignis statt
  eines zweiten. Den Inhalt hält TaxTronik dafür nur verschlüsselt und nur bis
  zur Klärung (Tabelle `tcms_portal_report`, Migration 20261020200200); nach
  Ablauf löscht ihn der Worker. Anlagen, deren Meldung nicht bestätigt wurde,
  bleiben gebunden und erscheinen als „ungeklärte Anlage“ im Arbeitskorb und
  im Ereigniseingang; Admins und Partner ordnen sie einem Ereignis zu, wenn
  das Tax-CMS die Anlage dort führt (TCMS-NACHWEIS-001).
- **[TCMS]** Offene Nachweis-Verknüpfungen mit unklarem Ausgang werden beim
  Öffnen der Durchführung mit dem Tax-CMS abgeglichen („Nachweise je Dokument“,
  nur am aktuellen Stand, höchstens zehn je Aufruf, erst nach fünf Minuten):
  bestätigt, wenn der Dienst den Nachweis führt, sonst freigegeben; Lesefehler
  ändern nichts (TCMS-NACHWEIS-001).
- **[TCMS]** Anlagen von Portal-Meldungen sind wie Nachweise gegen Löschen und
  neue Versionen gesperrt; frei nach eindeutiger Ablehnung oder bestätigtem
  Verwerfen der Meldung (Migration 20261019190000, TCMS-NACHWEIS-001).
- **[TCMS]** Anbindung des Tax-CMS als interner headless Dienst, Stufe 2 (noch
  ohne Oberfläche): geprüfte Kopie des TCMS-Vertrags (`packages/tcms-contract`,
  `VENDOR.json`, Guard `guard:tcms-contract`), Konfiguration `TCMS_*` mit
  Härtungsregeln, signierender Client `@taxtronik/tcms-client`,
  Akteursabbildung aus der geprüften Sitzung, Modul „Tax-CMS“ (Standard aus)
  mit Gate in Web und Worker, Health-Check und Vertragstest gegen den echten
  Dienst (`docs/development/tcms-anbindung.md`).
- **[TCMS]** Betrieb des Tax-CMS im Modus „verwaltet“: eigenes Compose-Profil
  mit eigener Datenbank, `./taxtronik tcms setup|status|rotate-token|rotate-key|disable|backup|restore`
  mit Rotation in Überlappung, TCMS-Prüfungen in `doctor`, TCMS-Datenbank in
  Backup, Update-Pflichtbackup und Restore (`docs/operations/tcms-betrieb.md`).
- **[TCMS]** Code-Schlüssel des verwalteten Tax-CMS (TCMS s8, Hinweis H5):
  `tcms setup`, `deploy` und `update` erzeugen `TCMS_CODE_SCHLUESSEL` einmalig
  (32 Byte base64url, nie neu erzeugt), `./taxtronik tcms rotate-code-key`
  rotiert mit 7 Tagen Überlappung (`--finish` frühestens danach, vorzeitig nur
  mit `--force` und Bestätigungswort), `doctor` und `tcms status` prüfen
  Vorhandensein, Format und Rotationsstand ohne Werte; ein laufender
  Rotationszustand liegt im Full-Backup. Beim ersten Rollout von TCMS s8
  laufen offene Bestätigungscodes ab.
- **[TCMS]** Oberflächen des Tax-CMS, Stufe 3 (Fundament): Portfolio
  (_Mandatsarbeit → Tax-CMS_), Cockpit und „Kontakte & Rollen“ in der
  Mandantenakte, Übersicht im Mandanten-Portal. Menüpunkte erscheinen nur bei
  eingeschaltetem Modul und angebundenem Dienst. Zentrale Seiten- und
  Aktions-Helfer binden Akteur und Mandant an die geprüfte Sitzung, bilden
  Fehler über feste Meldungen ab und lösen Namen nur aus der kanzleikonsole
  auf; vendortes Domain-Paket `@taxtronik/tcms-domain` für Labels und die
  Rollen der Mandantenseite. „Kontakte & Rollen“ und „Stammdaten übernehmen“
  folgen den Rechte-Kennzeichen des Dienstes: ohne Recht bleiben Formulare
  sichtbar, aber gesperrt, mit festem Grund.
  Fachkatalog-Entwürfe TCMS-AKTEUR-001 und TCMS-DIENST-001 (ungeprüft)
  (`docs/anwenderdoku/tax-cms.md`, `docs/development/tcms-oberflaechen.md`).
- **[TCMS]** Programm & Dokumentation (Stufe 3, Bereich A):
  Einrichtungsassistent bis Version 1, Geschäftsprofil, Katalog des
  Branchenpakets für Admins und Partner, CMS-Beschreibung mit Versionen,
  Kanzlei-Review, Freigabe beim Mandanten und eingefrorenem Inhalt mit
  SHA-256 sowie die Seite „Kommunikation“ mit Freigaben, Kenntnisnahmen und
  Neuadressierung offener Anforderungen an Kontakte genau dieses Mandanten
  (`TCMS-DIENST-001`, `TCMS-AKTEUR-001`).
- **[TCMS]** Risiken und Kontrollen (Stufe 3, Bereich B): Risikoinventar mit
  Heatmap, Neubewertung, Übersteuerung und Freigabe im Vier-Augen-Prinzip und
  Anforderung der Risikoakzeptanz; Kontrollmatrix mit Designbeurteilung,
  Frequenzabweichung (Vier-Augen) und Zuständigkeiten; Länder-Monitor mit
  manueller Erfassung, Kontrollkalender und Prüfungsvorbereitung
  (`TCMS-DIENST-001`).
- **[TCMS]** Durchführungen und Feststellungen (Stufe 3, Bereich C):
  Kontrolldurchführungen mit Schritten, Kennzahlen, Gegenzeichnung, Entfallen
  und Nachtrag; Nachweise aus der Dokumentenablage oder hochgeladen, mit
  SHA-256-Abgleich beim Abruf; Feststellungen mit §-153-Würdigung,
  Vertraulichkeit und Maßnahmen; persönlicher Arbeitskorb unter
  _Mandatsarbeit → Tax-CMS-Arbeitskorb_. Neue Tabelle
  `tcms_document_reference` (Migration `20261019180000`)
  (`TCMS-NACHWEIS-001`, ungeprüft; `TCMS-DIENST-001`).
- **[TCMS]** Ereignisse, Audit und Mandanten-Portal (Stufe 3, Bereich D):
  Ereigniseingang mit Triage und Folgen, Audit-Protokoll des Tax-CMS mit
  Hashkette unter _Administration → Tax-CMS-Audit_ (Admins und Partner), im
  Portal Kontrollaufgaben mit Anlagen, Meldungen an die Kanzlei sowie
  Freigaben und Kenntnisnahmen mit E-Mail-Code (`TCMS-DIENST-001`,
  `DOC-PORTAL-SHARING-001`).
- **[TCMS]** Zustellstatus an Freigaben: Kommunikation, Freigabehinweis der
  CMS-Beschreibung und Risikoakzeptanz zeigen, ob die jüngste Nachricht an die
  aktuelle Person zugestellt, noch offen, unzustellbar (mit Grund) oder nicht
  ausgeliefert ist, und weisen bei einer gescheiterten Zustellung auf die
  Neuadressierung hin (`TCMS-DIENST-001`, `MAIL-OUTBOX-001`).
- **[TCMS]** Zustellung der Mitteilungen des Tax-CMS, Stufe 4: Der Worker
  `tcms-nachrichten-zustellen` holt den Postausgang minütlich mit einem
  Systemakteur je Tenant ab (feste, zufällige ID, nur im Worker gebildet, nur
  die drei Nachrichten-Endpunkte) und stellt zu – Freigabe angefordert,
  Bestätigungscode und Neuadressierung per Mail-Outbox nur an aktive,
  per Portal-Anmeldung bestätigte Kontakte genau dieses Mandanten, gemeldete
  Ereignisse als Hinweis an Kanzleipersonen mit Zugriff. Keine
  Doppelzustellung, Meldung erst nach dem Commit, einmaliger Hinweis an
  Admins und Partner bei nicht bestätigtem Empfänger, Abschluss als
  unzustellbar nach 7 Tagen bzw. nach Ablauf des Codes mit Meldung
  „unzustellbar“ und festem Grund an das Tax-CMS (Wiederholung mit demselben
  Grund). System-Vorlagen „Tax-CMS: …“ mit erklärten
  Platzhaltern unter _Administration → E-Mail-Vorlagen_. Vertrag und Domain aus
  TCMS `main` 7a900b1; der Client prüft die Akteursarten je Endpunkt und je Client
  (`MAIL-OUTBOX-001`, ungeprüft; `docs/development/tcms-anbindung.md`
  Abschnitt 8, `docs/operations/tcms-betrieb.md` Abschnitt 10).
- **[TCMS]** Tests: Jede Schutzregel der Tabellen `tcms_document_reference`,
  `tcms_systemakteur` und `tcms_nachricht_zustellung` (Trigger-Zweige,
  CHECKs, RLS, Rechte) hat einen eigenen Test, der nur an ihr scheitert,
  belegt durch Mutationen in der Datenbank
  (`packages/db/src/__tests__/tcms-db-regeln.test.ts`; TCMS-NACHWEIS-001,
  MAIL-OUTBOX-001, ACCESS-TENANT-RLS-001).

- Mandanten-Mails bei Terminänderung oder -absage: Im Bearbeiten- und
  Absagen-Dialog des Kanzleikalenders kann die Kanzlei den Mandanten per
  E-Mail informieren (vorausgewählt bei erreichbarem Kontakt, sonst mit Grund
  deaktiviert). Versand über die Mail-Outbox mit Aktualitätsprüfung (überholte
  Änderungen werden verworfen), Zustellstatus und „Erneut senden“ im Kalender
  sowie anpassbaren System-Vorlagen (`MAIL-OUTBOX-001`).

- Täglicher Worker-Job `mail-outbox-retention`: Versandaufträge von
  Mandanten-Mails im Endstatus werden ein Jahr nach dem letzten Statuswechsel
  gelöscht, wie die Steuertermin-Versandhistorie; wartende und laufende
  Aufträge bleiben. Das Löschrecht kapselt die Funktion
  `app.mail_outbox_purge_terminal`, die App-Rolle erhält kein DELETE
  (`MAIL-OUTBOX-001`, `DSGVO-OPERATIONAL-RETENTION-001`).

- **[Fachkatalog]** Ungeprüfter Regelentwurf `MAIL-OUTBOX-001` für
  Mandanten-E-Mails über die Mail-Outbox (Aktualitätsprüfung, begrenzte
  Wiederholung, Eskalation, Zustellstatus, „Erneut senden“, Aufbewahrung);
  Rechtsgrundlage offen.

- Mandanten-Cockpit: Die GwG-Karte verlinkt bei aktivem Modul die Sanktions-
  und PEP-Prüfung des Mandanten (`GWG-SCREENING-001`).

- Tests: DOM-Testumgebung für `apps/web` (jsdom, `@testing-library/react`,
  `@testing-library/dom`, nur devDependencies ohne Install-Hooks), per
  Datei-Kommentar `// @vitest-environment jsdom`; die übrigen Web-Tests laufen
  weiter in Node.

- Tests: Prüfhilfen `@taxtronik/db/testing/db-fehler` für Negativtests gegen
  Datenbankregeln. `dbAbgewiesen` und `erwarteDbFehler` prüfen SQLSTATE,
  Meldung, Bedingung und Prisma-Code der Datenbank statt der Prisma-Meldung
  mit Codeausschnitt; `anwendungAbgewiesen` und `erwarteAnwendungsfehler`
  prüfen Fehler der Anwendung und weisen Datenbank- und Prisma-Fehler zurück.
  Ein Guard (`apps/web/src/__tests__/db-fehlerabgleich.test.ts`) verbietet in
  DB-Suiten jeden anderen Abgleich abgewiesener Aufrufe
  (`docs/development/testkonzept.md`).

- CI: Die PowerShell-Tests der Windows-Hilfsskripte
  (`scripts/tests/*.test.ps1`) laufen im Job `quality` mit PowerShell 7.6.6 aus
  dem offiziellen Release-Archiv (Version und SHA-256 gepinnt). Ein neuer Test
  parst alle PowerShell-Skripte unter `scripts/` und meldet Syntaxfehler mit
  Datei und Zeile.
- **[Scope]** Der Rückstand der Wartungsjobs (Audit-Archivierung, Bereinigung
  verwaister Speicherobjekte) ist eine Health-Kennzahl: Anzahl und Fälligkeit
  des ältesten offenen Eintrags je Job stehen unter „System → Jobs“ und für
  Admins und Partner in `GET /api/health/detail`. Besteht ein Rückstand nach 3
  Läufen in Folge noch oder ist der älteste offene Eintrag seit mehr als 7
  Tagen fällig (Konstante `MAINTENANCE_BACKLOG_ALARM_THRESHOLD`), erhalten die
  aktiven Admins und Partner der betroffenen Kanzlei einen Hinweis und die
  Betriebsadresse `OPS_ALERT_EMAIL` eine Mail, jeweils höchstens einmal
  täglich (`AUDIT-ARCHIVE-001`, `DSGVO-OPERATIONAL-RETENTION-001`).
- Postgres lädt `pg_stat_statements` (Laufzeitstatistik je normalisierter
  Anweisung, ohne Parameterwerte und Utility-Anweisungen), lesbar für
  Superuser und `pg_monitor`. Neue Installationen legen die Extension in der
  Wartungsdatenbank `postgres` an; Bestandsinstallationen brauchen nach dem
  nächsten Update einmalig den Befehl aus `docs/operations/day-2-operations.md`.
- Jede Antwort der Web-App trägt den Header `x-request-id`; jede Logzeile, die
  während der Anfrage entsteht (Server Components, Server Actions, Route
  Handler), enthält dieselbe `requestId`. Eine vom Reverse-Proxy gesetzte ID
  wird nur übernommen, wenn sie eine UUID oder 16 bis 64 Hex-Zeichen ist.
  Unbehandelte Fehler werden mit Request-ID, Routenmuster und Digest
  protokolliert, ohne konkreten Pfad; Worker-Logzeilen tragen Queue und Job-ID.
- Client-IP hinter dem Reverse-Proxy: Das Initialsetup fragt bei der
  Standardmethode, ob ein vorgeschalteter Reverse-Proxy `X-Forwarded-For` setzt
  und wie viele Proxy-Hops bestehen, und schreibt `TRUST_PROXY_REQUIRED` bzw.
  `TRUST_PROXY_HOPS` (verwaltetes Traefik unverändert `true`/`1`; eine
  bestehende `.env` bleibt unberührt). Bei `TRUST_PROXY_REQUIRED=true` prüfen
  Deploy und Update über den öffentlichen Pfad die von der App ermittelte
  Client-IP (neu: `GET /api/health/client-ip`) und brechen ab, wenn sie fehlt
  oder einer Proxy- bzw. Container-Adresse entspricht.
- Telefonzettel: Ungelesene Notizen lassen sich in der Telefonzettel-Liste und
  im Mandanten-Cockpit direkt „Als gelesen markieren“; der Hinweis „ungelesen“
  verschwindet sofort.
- Termine lassen sich im Kanzleikalender bearbeiten und absagen. Abgesagte
  Termine bleiben im Kalender durchgestrichen sichtbar und verschwinden aus
  Dashboard, Mandantenakte, Portal und iCal-Feed; die Absage wird auditiert,
  Löschen entfällt. In der Mandantenpost lässt sich ein sicher wiederholbarer
  E-Mail-Hinweis an einer Kanzleiantwort „Erneut senden“.
- „Erneut senden“ an den Zustellstatus-Zeilen fehlgeschlagener oder unklarer
  Mandanten-Mails: berechtigt wie die auslösende Aktion, auditiert, bei
  unklarem Ausgang mit Rückfrage; überholte Vorgänge werden ohne Versand
  verworfen. Inhalte solcher Aufträge bleiben dafür 30 Tage verschlüsselt
  erhalten. Der Kalender zeigt entschiedene Terminanfragen 14 Tage lang mit dem
  Zustellstatus der Entscheidungsmail, die GwG-Seite den Status der
  Freischaltungsmail.
- ADR 0014 (Vorschlag): Verfahrensschritte von Steuerbescheiden künftig als
  Ereigniszeilen (`tax_notice_event`) statt Spaltengruppen, Feiertagskontext je
  Partei; mit Zuordnung aller CHECKs und Trigger und Migrationsplan.
- Kanonische SQL-Quellen: Funktionen, Trigger und RLS-Policies stehen je
  Objekt unter `packages/db/prisma/sql/`; `pnpm db:sql:dump` schreibt sie aus
  einer migrierten Datenbank, `pnpm db:sql:check` vergleicht sie im CI-Job `db`
  und zeigt Abweichungen als Diff, `pnpm db:sql:migration` erzeugt aus
  geänderten Dateien ein Migrationsgerüst (`FK-EXC-20261006-035`).
- Mandanten-Mails (neue Anforderung, Kanzlei-Antwort, Formular, GwG-Einladung
  und -Freischaltung, Terminentscheidung, Rechnungsversand, Abholbereitschaft)
  werden im fachlichen Commit als Versandauftrag gespeichert und vom Worker
  zugestellt; eindeutig fehlgeschlagene Versuche werden bis zu sechsmal mit
  wachsendem Abstand wiederholt, bei endgültigem Fehlschlag, Teilzustellung
  oder unklarem Ausgang wird die Kanzlei benachrichtigt (Migration
  `20261006120000`, `FK-EXC-20261006-014`).
- CI-Prüfung `pnpm verify:fk-indexes` meldet Fremdschlüssel ohne führenden
  Index; bestehende Ausnahmen stehen in einer begründeten Allowlist
  (`FK-EXC-20261005-008`).
- Dashboard-Widget „Mein Arbeitskorb“ mit den persönlichen Aufgaben, Terminen
  und Eingängen, ihren Fälligkeiten und direktem Link zum Arbeitskorb. Es nutzt
  dieselben Modul- und Zugriffsfilter wie die Arbeitskorbseite
  (`PORTAL-INBOX-SUBMISSION-001`).

- Wiedervorlagen erhalten stabile kanzleiweite Nummern, eine durchsuchbare
  Übersicht und automatische Verweise sowie Rückverweise durch `#123` in
  Beschreibungen und Kommentaren. Vorhandene UUID-Links bleiben gültig.
- Erledigte Tickets können archiviert und als erledigt zurückgeholt werden.
  Kommentare, Anhänge und Verknüpfungen bleiben erhalten; neue Arbeit am
  archivierten Ticket wird gesperrt. Rechercheherkunft bleibt unabhängig von
  einer späteren erneuten Delegation bestehen.
- **[Scope]** Referenzen übernehmen keine Zugriffsrechte. Aktuelle Mandanten-
  und Beteiligungsrechte gelten auch für Ketten, Backlinks und Anhänge; der
  Upload prüft Archivierung unter derselben Zeilensperre wie die Ticketaktionen.
- Neue Produktregel `REMINDER-TICKET-001` als ungeprüfter Entwurf; keine
  fachliche Freigabe. Bedienung und Abgrenzung sind unter
  `docs/anwenderdoku/wiedervorlagen.md` dokumentiert.

- Optionaler Staff-Anmeldemodus **„Nur physische FIDO2-Sicherheitsschlüssel“**:
  Das persönliche Opt-in ist erst ab zwei registrierten Schlüsseln möglich und
  schließt danach Passwort, TOTP und Backup-Codes als Anmeldewege aus. WebAuthn
  verlangt Benutzerverifikation, `cross-platform`-Authentikatoren,
  `singleDevice`-Credentials ohne Backup-Eignung oder -Status sowie die
  Hardware-Transporte USB, NFC, BLE oder Smartcard. Recovery folgt der
  bestehenden ADMIN-/PARTNER-Hierarchie einschließlich CLI-Recovery für
  ADMIN-Konten und widerruft laufende Sitzungen. Der Web-Reset verlangt als
  Step-up im Passwortmodus aktuelles Passwort plus frischen TOTP ohne
  Backup-Code; Hardware-only-Akteure bestätigen mit dem eigenen Schlüssel und
  einer an Akteur, Zielkonto und Auth-Revision gebundenen Challenge. Die
  Recovery-Mutationen und das Audit erfolgen datenbankseitig atomar; der
  Portal-Magic-Link bleibt unverändert. Ein DB-gestützter Rollenboden
  verhindert den Entzug von ADMIN durch Staff und erlaubt den PARTNER-Entzug
  nur aktiven ADMIN desselben Tenants. Auch reguläre Passwort-/TOTP-Resets sind
  an die Actor-Auth-Revision gebunden und widerrufen ruhende aktive Hardware-
  Credentials; eine eigene Passwortänderung widerruft die eigenen
  Vorabregistrierungen.
  Enrollment verlangt nun `direct` + vollständige `packed`-Attestation, eine
  nichtleere `WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST` und FIDO MDS `strict`.
  Die Zertifikat-AAGUID muss zur signierten Authenticator-AAGUID passen;
  Registration, Attestation-Ketten und externe Abrufe haben harte Größen- und
  Zeitgrenzen. Zertifikatsketten werden vor CRL-Abrufen strikt an Root,
  CA-Constraints und Pfadlänge gebunden; CRLs müssen frisch und vom
  tatsächlichen Issuer signiert sein. Mehrere/partitionierte Distribution
  Points, Zertifikat-seitige Freshest-CRL-Verweise,
  Delta-/IDP-/Freshest-CRLs und unbekannte kritische CRL-Extensions werden bis
  zu vollständiger Scope-Unterstützung fail-closed abgewiesen.
  Aktuelle Allowlist und MDS-Statement werden bei jeder Hardware-Assertion
  fail-closed geprüft. `WEBAUTHN_HARDWARE_POLICY_REVISION` und ein kanonischer
  Hash binden aktive wie leere Allowlists clusterweit: Eine höhere Revision
  verdrängt alte Replicas, gleiche Revisionen mit anderem Hash werden
  abgewiesen. Der Produktionsstart beansprucht diesen Policy-Anker DB-only und
  ohne MDS-Netzzugriff. Der MDS-Snapshot wird spätestens stündlich erneuert;
  seine höchste kryptografisch verifizierte BLOB-Seriennummer wird vor dem
  lokalen Modellfilter clusterweit in einer Tabelle ohne App-Tabellenrechte
  verankert. Ein transaktionaler Exact-State-Lock auf Serie, Revision und Hash
  in der Reihenfolge `MDS -> Staff` verhindert Commits mit einem parallel
  überholten Zustand. Die ADMIN-CLI schreibt das Klartextpasswort nur in eine
  exklusive, symlinksichere Credential-Datei, nie in Terminal oder Logs.
  Ausgabefehler entfernen die eigene Teildatei und rollen Reset samt Audit
  zurück; Datei und POSIX-Elternverzeichnis werden vor dem Commit
  synchronisiert. Scheitert erst der DB-Commit, kann eine sichere, aber
  unwirksame Datei zurückbleiben. Die AAGUID belegt nur eine
  freigegebene Modellfamilie, nicht eine eindeutige Geräteinstanz: Beim Opt-in
  wird ein Schlüssel frisch bestätigt; der zweite aktive, policykonforme
  Schlüssel wird nur gezählt und beweist kein zweites physisches Gerät.
  Technische Nachweise werden `ACCESS-TENANT-RLS-001` (Credential-RLS) und
  `AUDIT-HASH-CHAIN-001` (auditierte Schlüssel-, Modus- und Recovery-Aktionen)
  zugeordnet; als allgemeine Auth-Härtung entsteht gemäß Fachkatalog-Scope
  keine neue Fachregel.

- **[Scope]** Separater, opt-in Mandantenposteingang (`clientInbox`, Default
  `false`) mit mandantenweit sichtbaren, unveränderlichen Nachrichten,
  kontaktprivaten Uploadentwürfen, RLS-gesichertem Staging, Magic-Byte- und
  Virenscan, idempotenten Mutationen, neutralem Themenrouting und sicher
  wiederaufnehmbarer Dokumentübernahme erst nach ausdrücklicher
  Kanzleientscheidung (`PORTAL-INBOX-SUBMISSION-001`).
- **[Scope]** Arbeitskorb unter `/staff/work` mit „Meine Arbeit“ und „Team“,
  Termin-Gruppierung und quellenspezifischen Deep-Links/Aktionen für
  Mandantenpost, Workflows, Wiedervorlagen, Termine und Telefonzettel.
- Gemeinsame serverseitige Navigationsregistry für Staff, Portal, mobile
  Navigation und Befehlspalette sowie mobile Karten, URL-stabile Suche,
  Filter und 25er-Pagination in den zentralen Portallisten.
- Zentraler rückwärtskompatibler `ActionResult`-Vertrag samt
  Fehlerzusammenfassung, Feldzuordnung, Fokusführung und Repository-Guard gegen
  neue lokale Vertragskopien oder pauschale Validierungsfehler.

- **[Scope]** Vierzehn einzeln zuschaltbare Ausbaupakete, standardmäßig deaktiviert:
  interne Wiki-Hilfe, Jahresendkampagnen, Bescheidrückmeldungen, Smart-Mailbox,
  Personalaufnahme, Bewirtungs-/Eigenbelege, Mandanten-Verfahrensdokumentation,
  Feedback, Beteiligungsstrukturen, Workflow-Abhängigkeiten, Offboarding,
  VDB-Vorbereitung, lokales EU-Screening/PEP-Dokumentation und StBVV-Vorschläge.
  Bestehende Anforderungs-, Formular-, Archiv-, Benachrichtigungs- und Workerwege
  bleiben die gemeinsame Grundlage. Fragen, Antworten und Ausgaben binden
  konkrete Fassungen; Legacy-Formularen wird keine historische Fassung unterstellt.
- **[Scope]** Getrennte Arbeitnehmer-Capabilities, ausdrückliche Lohnkontakte,
  zusätzliche Rechte `PAYROLL_MANAGE`/`INBOUND_MAIL_MANAGE`, geschützte
  Archivkopien und Mandatsende-Sperren. Berechtigungen gelten auch für
  Ausgaben und Hintergrundverarbeitung. Alle Migrationen sind additiv.
- **[Scope]** DATEV-LuG und VDB bleiben bis zur belegten Formatspezifikation und
  tatsächlichen Importabnahme gesperrt. Export ist keine externe Verarbeitung;
  Rückmeldungen, Einspruchsauftrag, Sofortmeldung und Fristerledigung bleiben getrennt.
  Neue Fachkatalogregeln bleiben ungeprüft; reale M365-, Ausgabe- und Fachabnahmen
  sind Teil der einzeln zu dokumentierenden Pilotierung. Umfang, Regel-IDs und
  verbleibende Abnahmen: [Ausbauintegration](docs/development/expansion-integration.md).

- **[Scope]** Lokale Ausweishilfe für Kanzlei und Einladungswizard mit unveränderten
  Originalen, versionierten PDF-Seiten/Ausschnitten und ausdrücklich ausgewählten
  OCR-Vorschlägen. Speichern bestätigt keine Identität; „Als geprüft markieren“
  bleibt ein eigener Schritt (GWG-OCR-ASSIST-001, GWG-IDENTIFICATION-EVIDENCE-001,
  GWG-SELF-ONBOARDING-001).
- **[Scope]** Gleichwertige GwG-Erfassung per Einladungslink oder direkt in der
  Kanzlei. Der Wechsel öffnet vorhandene Entwürfe und widerruft offene Links
  kontrolliert; Kontaktanforderungen und Freigabebedingungen bleiben erhalten
  (GWG-SELF-ONBOARDING-001).
- **[Scope]** GwG-Kontrollliste mit mandatslokalen Personenankern, bewussten
  Verknüpfungen und zwei zusammengehörigen XLSX-Blättern ausschließlich aus
  zugänglichen Mandaten (GWG-PERSON-LINKS-001, GWG-CONTROL-EXPORT-001).
- **[Scope]** Eigenständige steuerliche Stammdaten mit mehreren Steuerverbindungen,
  kontrollierten Portalanfragen und unveränderlichen ELSTER-Abrufreferenzen.
  USt-ID ist kein GwG-Änderungsauslöser mehr; neue Prüfprojektionen sind versioniert
  (TAX-MASTER-DATA-001, GWG-REVERIFICATION-VALIDITY-001).
- **[Scope]** Zusätzliches Berufsträgermerkmal und interne Beraternummer;
  GwG-Freigaben verlangen einen aktiven Mitarbeiter mit Berufsträgermerkmal und
  konkreter Zuordnung. Zentrale
  Auditansicht und CSV erhalten gemeinsame Kategorie-/Sortierfilter ohne Änderung
  der Hashkette (ACCESS-STAFF-PERMISSION-001, GWG-RISK-REVIEW-001,
  AUDIT-HASH-CHAIN-001, AUDIT-VERIFY-ALERT-001). Neue Fachregeln bleiben ungeprüft.
- **[Scope]** Vier Datenbankmigrationen übernehmen bestehende Steuernummern,
  ausdrückliche Berufsträgerzuordnungen und getrennte Personenanker. Historische
  Prüfhashes bleiben erhalten; alte offene Einladungen werden zur manuellen
  Neuausstellung widerrufen, ohne automatisch Ersatzlinks zu versenden. Die
  [Umstellungsschritte](docs/development/gwg-erfassung-steuerdaten.md#koordinierter-versionswechsel)
  verlangen ein gemeinsames Wartungsfenster für alte und neue Schreibprozesse
  (TAX-MASTER-DATA-001, GWG-RISK-REVIEW-001, GWG-SELF-ONBOARDING-001,
  GWG-PERSON-LINKS-001).

- Der persönliche Anzeigemodus lässt sich getrennt nach Schriftgröße
  (100/112,5/125 Prozent), Zeilenabstand, Standard-/verstärktem Kontrast und
  Bewegungsreduktion anpassen. Die Auswahl bleibt beim Ausschalten erhalten,
  wird profilgebunden gespeichert und kann auf die empfohlenen Werte
  zurückgesetzt werden. Betriebssystemseitige Bewegungsreduktion bleibt
  unabhängig davon wirksam.
- Dashboard und Portal-Layouteditor bieten benannte Eingabefelder für
  Position und Größe als Alternative zu Drag-and-drop. Änderungen werden erst
  nach „Übernehmen“ über den bisherigen Speicherweg angewendet; Entwürfe,
  Grenzwerte, Speicherstatus und Fehler sind sichtbar. Bei wenig Platz bleibt
  eine gestapelte Vorschau bedienbar, ohne das gespeicherte Raster allein
  durch den Ansichtswechsel zu verändern.
- Ein persönlicher barrierearmer Anzeigemodus ist im Mitarbeiterprofil und in
  den Portal-Einstellungen aktivierbar: größere Schrift und zentrale
  Bedienelemente, kräftigere Kontraste, deutlichere Links/Fokusrahmen und
  reduzierte Bewegung. Die Einstellung wird pro Mitarbeiter beziehungsweise
  Portal-Kontakt in der Datenbank gespeichert, bereits serverseitig angewendet
  und nicht zwischen Profilen geteilt. Die normale Ansicht behält ihre
  grundlegenden A11Y-Funktionen; der Modus ist keine Konformitätsgarantie.
- Eine versionierte Ist-/Gap-Dokumentation beschreibt das WCAG-2.2-AA-Ziel,
  den tatsächlich umgesetzten A11Y-Stand, die automatisierten Nachweise, die
  weiterhin erforderliche manuelle Prüfmatrix und bekannte Grenzen. Sie ist
  ausdrücklich weder Konformitätserklärung noch Zertifizierung.
- `eslint-plugin-jsx-a11y` ist Teil des normalen Repository-Lints. Eine neue
  Axe-/Playwright-Suite prüft repräsentative Staff- und Portaloberflächen in
  Light und Dark Mode, bei 320 CSS-Pixeln sowie das Tastaturverhalten von
  Skip-Link und mobiler Navigation; ihre Befunde werden als Testartefakte
  ausgegeben und die Suite ist in den paranoiden E2E-Lauf eingebunden.
- **[Scope]** Wissensartikel besitzen jetzt einen großen Markdown-Arbeitsbereich
  mit Formatierungsleiste, direkt gerendertem Inline-Modus und Markdown-
  Quellansicht. Bilder und
  beliebige Dateien lassen sich als Anhänge hochladen; sie durchlaufen den
  bestehenden Virenscan, werden mandantengetrennt im Dokumentenspeicher
  versioniert, revisionsnah protokolliert und erst nach erfolgreichem Scan über
  authentifizierte Vorschau- beziehungsweise Download-Endpunkte ausgeliefert.
- Die GwG-Personenverwaltung bündelt je erfasster Person die ausklappbaren
  Bereiche „Allgemeine Angaben“, „Personalausweis“ und „Rolle(n)“. Allgemeine
  Personendaten werden unabhängig von der Rolle zentral gepflegt; Rollen und
  Beteiligungsanteile lassen sich getrennt im Lese- und Bearbeitungsmodus
  ändern. Gesetzliche Vertreter können zugleich wirtschaftlich Berechtigte
  sein, ohne dass Personendaten doppelt erfasst werden müssen.
- GwG-Nachweise können ersetzt und fehlerhafte aktive Verknüpfungen über ein X
  aus der aktuellen Prüfungsansicht entfernt werden. Frühere Ausweise und
  Registernachweise bleiben für Verlauf und Aufbewahrung in eingeklappten
  Unterbereichen einsehbar, während die gespeicherten Dokumentversionen im
  Mandantenarchiv erhalten bleiben.
- Ein maschinenlesbarer und zugleich berufsträgertauglicher Fachkatalog führt
  erste atomare Regeln zu Fakturierung, Fristen und Bescheiden. Schema,
  generierte Indizes, Code-/Testnachweise und CI-Diff-Guard trennen technische
  Umsetzung von menschlicher Fachfreigabe; die initialen Regeln bleiben bis
  zum dokumentierten Berufsträger-Review ausdrücklich ungeprüft.
- Ein zentraler Dokumentationsindex, eine aktuelle Übergabe, ein historisches
  Handoff-Archiv sowie auszufüllende Vorlagen für PS-880-Prüfumgebung und
  Release-Evidence ordnen die Nachweise nach Zielgruppe und Dokumenttyp.
- Tax-CMS: Offene Risikovorschläge lassen sich im Geschäftsprofil begründet ablehnen; Vorschläge aus
  einem im Voraus erfassten Profilstand erscheinen in einem eigenen Abschnitt (TCMS-DIENST-001).
- Tax-CMS: Der Wirksamkeitszeitraum lässt sich im Cockpit fortsetzen; das Tax-CMS plant die
  Kontrollen weiter (TCMS-DIENST-001).
- Übersicht, Arbeitsliste und Steuerseite weisen auf Gestattungen der Ist-Versteuerung ohne Nachweis
  hin; die Arbeitsliste nennt vielleicht doppelte Umsätze, die Kontenliste eine Kürzung durch den
  Dienst (FIBU-DIENST-001).

### Geändert

- **Update:** Alles seit `v0.2.1` kommt in einem Schritt. Was vorher, währenddessen und danach zu tun
  ist, steht im [Abschlussbericht](docs/reviews/2026-12-30-umbau-abschluss.md#vor-dem-ersten-update-nach-main-zu-wissen).
  Kanzlei, Portal, Worker und n8n stehen während der Migrationen. `./taxtronik update` hält sie nach der
  Sicherung selbst an und startet sie danach; ein abgebrochenes Update setzt derselbe Befehl fort.
  Mehrere Migrationen brechen ab, etwa wenn versendete Rechnungen auf Belege ohne Datei zeigen, offene
  GwG-Prüfungen einen Freigabevermerk tragen oder Zeilen keinen passenden Mandanten haben. Die Ausgabe
  nennt Spalte, Anzahl und nächsten Schritt, das
  [Betriebshandbuch](docs/operations/day-2-operations.md#abgebrochene-migration) das Vorgehen;
  [Abfragen](docs/reviews/2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update) finden die meisten Fälle
  vorher. Verweise, deren Ziel schon fehlte, bleiben stehen; `./taxtronik doctor` nennt sie.
- **[Scope]** **Das Mandantenportal läuft als eigener Dienst und braucht eine eigene Adresse.** Vor dem
  Update DNS und Zertifikat anlegen und `PORTAL_PUBLIC_URL` setzen, sonst bricht es vor Migration und
  Containerwechsel ab. Ein eigener Reverse-Proxy leitet die Portaladresse an Port 3001. Mandantenkontakte
  melden sich einmal neu an und abonnieren ihren Kalender neu
  ([Umstieg](docs/operations/subdomain-trennung.md#umstieg-von-einem-webdienst),
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md#beim-ausrollen-beachten)).
- **Konsole, Tax-CMS und fibu müssen gemeinsam ausgerollt werden** (Verträge auf Stand `2c7771fc2` und
  `f4269e469`). Bei gemischten Ständen melden die Seiten des Tax-CMS „derzeit nicht erreichbar“, bei fibu
  enden `deploy` und `update` am Health-Smoke. Beide Dienste unterscheiden Zugänge für Kanzlei und Portal;
  wer sie extern betreibt, aktualisiert sie zuerst und hinterlegt dort den Portalzugang. Beim Speichern
  der Würdigungsangaben sendet die Konsole das Merkmal des gelesenen Stands statt der bisherigen Werte
  (TCMS-DIENST-001, FIBU-DIENST-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#beim-ausrollen-beachten)).
- **[Scope]** `SECRET_BOX_KEY` ist Pflicht, ohne ihn starten Web-App und Worker nicht mehr. Fehlt er,
  ihn erst nach `backup-full` und
  [zusammen mit dem Update setzen](docs/operations/secret-rotation.md#zusammen-mit-dem-update-setzen);
  auf `v0.2.1` macht er sonst gespeicherte Zugangsdaten unlesbar
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Backup, Restore, Deploy-Prüfung, Erstanlage und Passwort-Reset laufen in einem
  Einmal-Container aus dem Worker-Image. Der Server braucht Node.js und Docker Compose ab 2.24.4 (ältere
  kennen `!override` nicht), aber kein pnpm und keine npm-Pakete mehr. Für das Update von `v0.2.1` und
  den Rückweg dorthin bleibt pnpm 11.20.0 nötig ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- **[Scope]** Die Container nutzen getrennte Netze mit neuen Namen statt des gemeinsamen Netzes
  `taxtronik`. Ein eigener Reverse-Proxy als Container muss in die Netze `taxtronik-proxy` und
  `taxtronik-portal-proxy`; Postgres, SeaweedFS und ClamAV haben in Produktion keinen Port auf dem Host
  mehr. Mit ELSTER ist die eric-bridge nach dem Update einmal neu zu erstellen
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Das mitgelieferte Traefik nimmt nur noch IPv4 an, spricht nur noch HTTP/1.1 und darf 2 GB
  Arbeitsspeicher belegen. AAAA-Einträge für Kanzlei, Portal und n8n entfernen; `doctor` warnt davor.
  Beim Update holt es neue Zertifikate mit EC-Schlüssel; Port 80 muss dafür aus dem Internet
  erreichbar sein, sonst gilt das Update als fehlgeschlagen
  ([Umstieg](docs/operations/release.md#24-einmaliger-umstieg-von-v021)).
- **[Scope]** Interne Dokumente, Personaldokumente und DSGVO-Pakete liegen im eigenen Bucket
  `staff-private`. Vorhandene zieht der Worker nach dem Update um; eigene Sicherungen darum ergänzen.
  Andere Namen in `S3_BUCKET_GOBD`, `_GWG`, `_GENERAL` und `_STAFF_PRIVATE` lehnt die Anwendung ab;
  unter Compose waren sie schon bisher fest
  ([Stand abfragen](docs/operations/day-2-operations.md#umzug-interner-dateien-interne-ablage-umzug)).
- **[Scope]** `deploy` und `update` legen `backups/restore-drill` mit den Rechten des Workers an.
  Kann `backup-dir-init` die Rechte der Ablage nicht setzen (NFS mit `root_squash`), legt die CLI
  das Verzeichnis selbst an und setzt auf dem Sicherungsverzeichnis `o+x`, damit der Worker startet.
  Eine Zeile `BACKUP_LOCAL_DIR` in einer bestehenden `.env` kann entfallen
  (BACKUP-DRILL-INTEGRITY-001).
- Erstinstallation: Die Anleitung nennt den Klon auf dem Stand des Release, den Mailserver mit STARTTLS,
  was beim eigenen Proxy vor dem ersten `deploy` stehen muss, und die Schritte danach. `deploy` endet mit
  den Adressen der Installation; passt der Checkout nicht zum Release, steht dabei, wie er dorthin kommt.
  Der Neuaufbau nennt den Befehl für die n8n-Datenbank und die Herkunft des Hashes (Prüfberichte
  [Traefik](docs/reviews/2026-12-31-erstinstallation-traefik.md) und
  [nginx](docs/reviews/2026-12-31-erstinstallation-nginx.md)).
- Betriebsdoku: Wer von `main` ohne eigenen Dienst `portal` kommt, braucht dieselbe Vorarbeit wie von
  `v0.2.1`. Das Handbuch nennt drei weitere Migrationen, die abbrechen können, mit Erkennung und Abhilfe,
  und warnt vor dem Weg zurück mit dem falschen Dump
  ([Abgebrochene Migration](docs/operations/day-2-operations.md#abgebrochene-migration),
  [Weg zurück](docs/operations/disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option)).
- Betriebs-CLI: Steht ein Schlüssel mehrfach in der `.env`, gilt überall der letzte Eintrag. Jeder
  Befehl, der die `.env` liest, braucht Node.js; `doctor` warnt, wenn cron es für die geplante
  Sicherung von Tax-CMS oder fibu nicht findet ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Kanzlei und Portal prüfen vor dem Start ihre Umgebung und Datenbankrolle und beenden sich bei einem
  Fehler. Fehlt nur die Datenbank, warten sie; bisher antwortete die Kanzlei danach dauerhaft mit 500
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- n8n: Der alte Rückruf `/api/n8n/research-result` ist entfernt. Das Update löscht gespeicherte
  Verbindungstests ohne Kanzlei ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Portal: Hochgeladene Dateien zeigen „Virenprüfung läuft“, bis der Worker sie geprüft und
  abgelegt hat. Mandantenpost und Formulare gehen trotzdem sofort ab, Lohnabgaben erst danach.
  Weist die Prüfung eine Datei ab, steht das im Portal und in der Kanzlei an Nachricht oder Antwort, und
  die Kanzlei erhält einen Hinweis ohne Dateinamen. Er ist erledigt, sobald sie die Anforderung
  schließt oder wieder öffnet (DOC-UPLOAD-JOURNAL-001,
  PORTAL-INBOX-SUBMISSION-001, PAYROLL-INTAKE-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- Portal: Anmeldelinks und Codes zur Unterschrift einer Vollmacht verschickt der Worker. Fällt er aus,
  kommt kein Link an, und die Anmeldeseite sagt das nach spätestens zwei Minuten. Je Link zur
  Unterschrift gibt es höchstens zehn Codes und 15 Eingaben; Codes, die beim Update offen sind, gelten
  nicht mehr. Nach einem Restore bleiben wartende Links und Codes angehalten (POA-SIGNING-CONFIRMATION-001,
  ACCESS-TENANT-RLS-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- Portal: Formulare zeigen immer den Stand, der beim Zuweisen eingefroren wurde. Fehlt er, ist das
  Formular gesperrt, statt die aktuelle Vorlage zu zeigen (FORM-SCHEMA-SNAPSHOT-001).
- **[Scope]** Vorgänge gesperrter Mandanten heißen durchgehend „nicht gefunden“ statt „Kein Zugriff“.
  Enthält eine Sammelaktion für Steuertermine einen solchen Termin, wird sie ganz abgelehnt
  (ACCESS-CLIENT-MODE-001, TAX-CONTROL-STATUS-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- Workflow-Abhängigkeiten nennen Mandant, Vorgang, Schritt und Ansprechpartner auch bei gesperrten
  Mandanten: in der Meldung, wenn eine Verbindung einen Kreis schlösse, in der Bereitschaftsanzeige
  und im Hinweis zu einer wieder geöffneten Vorleistung. Ist der wartende Vorgang abgebrochen, steht
  dort nur „Vorleistung“ (WORKFLOW-DEPENDENCY-001, ungeprüfter Entwurf;
  [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- Ein anonymisierter Mandant lässt sich nicht mehr freigeben; die Datenbank hält das auch gegen
  direkte Eingriffe fest. Mandanten, die trotz Anonymisierung noch zugelassen sind, entzieht das Update
  die Zulassung ohne Meldung. Wen das trifft, zeigt vorher eine
  [Abfrage](docs/operations/day-2-operations.md#bestand-vor-dem-update-prüfen)
  (GWG-ACTIVATION-GATE-001, ungeprüfter Entwurf).
- GwG-Prüfung: Verfällt eine Bestätigung, weil sich der Prüfstand geändert hat, sagt die Seite das; ein
  schon eingegebener Ablehnungsgrund bleibt stehen. Ein Seitenstand, der vor dem eigenen Speichern
  geladen wurde, ändert die Risikobewertung nicht mehr. Bei gleichzeitigen Änderungen nennt jede Maske,
  was abweicht oder ersetzt wurde (GWG-RISK-REVIEW-001, GWG-IDENTIFICATION-EVIDENCE-001,
  GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- **[Scope]** Dokumente zu Risikoanalysen ohne Mandant sieht nur die Leitung, wie die Analyse selbst
  (RISK-CONFIDENTIAL-ANALYSIS-001, ungeprüfter Entwurf;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- Dokumente: Unterordner liegen immer im Bereich ihres übergeordneten Ordners. Abweichende Unterordner
  rücken beim Update nach oben in ihren eigenen Bereich, bei gleichem Namen mit einem Zusatz
  (ACCESS-TENANT-RLS-001).
- Kleinere Grenzen je Anfrage: CSV-Import der BWA höchstens 1 Mio. Zeichen (bisher 2 Mio.),
  n8n-Rückrufe höchstens 2 MB (bisher 10 MB), Formulare ohne JavaScript samt Dateien höchstens 10 MB
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md#anfrageprüfung-gemessen)).
- DATEV-Belegexport: Der Zeitraum ist in der Akte wählbar. Je Export sind es höchstens 40.000 Belege
  (bisher rund 32.000) und 24 MiB Angaben; größere lehnt er mit einem Hinweis ab, statt zu scheitern
  (DOC-VERSION-IMMUTABILITY-001;
  [Prüfbericht](docs/reviews/2026-12-30-belegexport-und-anonymisierte-verbindungen.md)).
- Portal: Zu einem Formularfeld gibt es höchstens 100 Fassungen einer Datei (ACCESS-TENANT-RLS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- Vertretung: Die Zahl offener Anforderungen sagt dazu, dass sie nur Mandanten mit eigenem Zugriff zählt
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- DATEV-Belegexport: `manifest.txt` nennt die Anzahl der Belege, die die Person nicht sehen darf, ohne
  Titel und ohne Papierkorb (DOC-VERSION-IMMUTABILITY-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- Das DSGVO-Auskunftspaket eines Kontakts nennt von den Dokumenten, die er hoch- oder heruntergeladen
  hat, nur noch die mit bestehender Freigabe, nie Lohnunterlagen oder Dokumente aus Übergaben
  (DSGVO-CONTACT-EXPORT-001, ungeprüfter Entwurf;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** GwG-Einträge aus dem Portal im Prüfprotokoll, etwa zu einer Einreichung, erhalten den
  externen Zeitstempel bis zu rund 60 Sekunden später statt sofort. Einträge der Kanzlei zu
  GwG und Rechnungen werden weiter sofort gestempelt (AUDIT-RFC3161-ANCHOR-001, ungeprüfter Entwurf;
  [Entscheidung A21](docs/reviews/2026-12-30-umbau-entscheidungen.md#a-fachlich-oder-rechtlich-braucht-einen-berufsträger)).
- Stammdaten-Anträge: Das Feld für die Notiz heißt jetzt „Notiz an den Mandanten, im Portal sichtbar“.
- Prompt-Vorlagen der Recherche löscht nur noch, wer sie angelegt hat, sonst Admin oder Partner.
  Bisher konnten es alle, die eine Subsumtion bearbeiten dürfen (ACCESS-STAFF-PERMISSION-001;
  [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- Globale Suche, „Mein Tag“, „Meine Workflows“, die Workflows der Mandantenakte, die Auswahl der
  Prüfungsbestände im Jahresabschluss und die n8n-Einstellungen sagen, wenn es mehr Einträge gibt,
  als sie zeigen. „Meine Workflows“ zeigt 20 statt 15 Zeilen (FIBU-DIENST-001,
  ACCESS-SEARCH-SCOPE-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- Wiedervorlagen, Abwesenheiten, Pendelordner und Telefonnotizen melden Eingabefehler durchgehend auf
  Deutsch. Das Dashboard zeigt jede Änderung an Wiedervorlagen und Telefonnotizen sofort
  (REMINDER-TICKET-001, ABSENCE-CALENDAR-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- BWA-Import: Mappen mit mehr als 10.000 Zeilen oder 100.000 Zellen werden abgelehnt. Ist der neue
  Lesedienst gestört, gilt eine Datei als nicht gelesen, und die Oberfläche sagt das; der Postfachabruf
  hält an und holt die Nachricht später nach. `doctor`, die Integrationsseite und die Alarm-Mail melden
  den Ausfall (BWA-IMPORT-MAPPING-001, MAIL-INBOX-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- Tax-CMS: Eine Seite wartet insgesamt höchstens 50 Sekunden auf den Dienst und zeigt dann „nicht
  erreichbar“, eine Aktion wartet höchstens 45 (TCMS-DIENST-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- fibu: Scheitert eine Aktion mit mehreren Schritten unterwegs, lädt die Seite neu und zeigt, was
  schon gespeichert ist (FIBU-DIENST-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Kanzleikalender, Fristenkontrollbuch und Arbeitskorb laden bei großen Beständen schneller. Angezeigt
  wird dasselbe (APPT-BERLIN-WALLCLOCK-001, TAX-CONTROL-STATUS-001, REMINDER-TICKET-001, Regeln
  unverändert; [Prüfbericht](docs/reviews/2026-12-31-tempo-kalender-fristen-arbeitskorb.md)).
- Rechnungs- und Mandantenliste lesen für Leitung und offenen Zugriffsmodus nur noch die angezeigte
  Seite. Die Mandantenakte kommt mit 42 statt 71 Datenbankanweisungen aus und bleibt damit trotz der
  neuen Prüfung in der Datenbank etwa so schnell wie bisher. Das Dashboard liest den Einrichtungsstand
  nicht mehr, wenn die Checkliste zur Inbetriebnahme ausgeblendet ist
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** ZUGFeRD-PDFs mit vielen Positionen entstehen etwa doppelt so schnell, weil der
  Zeilenumbruch jedes Wort nur einmal misst. Umbruch und Inhalt sind unverändert
  (INV-ARCHIVE-EINVOICE-001).
- Fachkatalog: Jede Ausnahme ist eine eigene Datei unter `docs/fachkatalog/ausnahmen/`.
  `fachkatalog-voll.json` ist nicht mehr eingecheckt, `pnpm fachkatalog:export <datei>` erzeugt sie
  (ASSURANCE-PROFESSIONAL-REVIEW-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Tests und CI: Eine Bestandsliste hält fest, welche Prüfung des Mandantenzugriffs jede
  Server Action, Route und Hilfsfunktion aufruft; entfällt eine oder fehlt sie an einem neuen Einstieg,
  wird die CI rot. Weitere Tests vergleichen für jede Tabelle die Rechte je Person mit einer festen
  Liste, für festgeschriebene Vorgänge die festen Spalten und für Regeln, die in TypeScript und SQL
  stehen, beide Fassungen. Die Datenbankschritte des Jobs `db` brauchen lokal rund 7 statt 25 Minuten
  (INV-LIFECYCLE-FREEZE-001, ACCESS-CLIENT-MODE-001 und ACCESS-TENANT-RLS-001; Prüfberichte
  [Etappe 1](docs/reviews/2026-12-28-umbau-etappe-1.md) und
  [Etappe 2](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- **[Scope]** Entwicklung: Actions für Wiedervorlagen, Abwesenheiten, Pendelordner und Telefonnotizen
  laufen über einen gemeinsamen Baustein; fehlt darin der Mandantenbezug oder das Protokoll, scheitert
  die Typprüfung. Module unter `apps/web/src/server` dürfen nur noch in eine Richtung voneinander
  abhängen, und ein Test meldet Listen, die ohne Hinweis abschneiden. Der Datenbank-Client hat einen
  einfachen Typ, die Typprüfung läuft dadurch deutlich schneller (ACCESS-CLIENT-MODE-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- **[Scope]** Passwörter und Backup-Codes der Kanzleikonten werden nur noch im Hash-Pool berechnet.
  Die TOTP-Einrichtung blockiert den Web-Prozess nicht mehr.
- Die Formularliste im Portal lädt nur angezeigte Angaben und blättert erledigte Formulare.
- Datenbank: `app.portal_inbox_guard` enthält nur noch die Regeln der drei Tabellen, an denen der
  Trigger hängt; die seit Migration `20260901006000` toten Zweige für Verläufe und Anlagen
  entfallen.
- GwG-Prüfung: Vor der Freigabe erscheint ein Hinweis, wenn eine Vertretung als PEP angegeben ist,
  der PEP-Faktor aber „Keine PEP“ lautet. Die Risikostufe ändert sich nicht (`GWG-RISK-REVIEW-001`).
- GwG-Kontrollliste lädt nur noch die angezeigten Felder und öffnet bei großen Beständen schneller;
  Ausweisdateien der Selbstauskunft werden außerhalb der Datenbanktransaktion gelesen
  (`GWG-CONTROL-EXPORT-001`).
- **[Scope]** Offene Lohnuploads der Kanzlei halten nur noch die Kanzleiprüfung auf, nicht die
  Abgabe der Beteiligten. Die Kanzlei kann sie nach der Einreichung abschließen. Begonnene Uploads
  ohne Originaldatei kann sie verwerfen, auch die der Beteiligten; diese sehen, was ihre Abgabe
  aufhält (`PAYROLL-INTAKE-001`).
- Nach dem Mandatsende entstehen keine neuen Steuertermine, automatischen Anforderungen und
  Ablaufhinweise zu Vollmachten; n8n erhält für beendete und gesperrte Mandanten keine überfälligen
  Anforderungen. Bestehende Einträge bleiben (Regel `CLIENT-MANDATE-LIFECYCLE-001`).
- Das Fristenkontrollbuch lädt bei großem Bestand schneller: Es zählt je Quelle einmal und liest
  dafür nur unerledigte Einträge.
- Die Zeitleiste des Mandanten nennt Bescheid- und Terminarten mit denselben Bezeichnungen wie die
  übrigen Seiten.
- **[Scope]** Einstellungen → Module: Die wirkungslosen Begleittexte zu Vollmachten und Rechnungen
  sind entfallen; Mailtexte stehen nur noch unter E-Mail-Vorlagen.
- BWA-Planung: Als Basis stehen nur noch volle Jahre zur Auswahl, Teilperioden nennt der Assistent
  mit Grund. Beim Vergleich ist die Planung für das Jahr der Hochrechnung vorausgewählt; bei
  verschiedenen Jahren steht ein Hinweis (Regel `BWA-PROJECTION-001`).
- **[Scope]** Stundenabrechnung: Der nie erfassbare Stundensatz je Zeiteintrag entfällt in Anzeige
  und Berechnung; es gilt der Satz der Rechnung (Regel `INV-TIME-ENTRY-CLAIM-001`).
- Personalfragebogen sowie Eigen- und Bewirtungsbelege nehmen Beträge mit Tausenderpunkt an (Regeln
  `PAYROLL-INTAKE-001`, `CLIENT-ASSISTANCE-001`).
- **[Scope]** Höherstufung eines Dokuments sichert alle Versionen mit Löschschutz, bei längerer
  Frist auch die bestehenden geschützten. Früher höhergestufte Dokumente, auch zugeordnete
  GwG-Nachweise, lassen sich über „Typ ändern“ nachsichern (Regeln `DOC-VERSION-IMMUTABILITY-001`,
  `DOC-OBJECT-LOCK-001`, `DOC-RETENTION-CLASS-001`, `GWG-RETENTION-DESTRUCTION-001`).
- Upload-Formulare sowie Rechnungs- und Subsumtionsdownloads melden Ablehnungen einheitlich auf
  Deutsch statt mit technischen Codes.
- **[Scope]** Workflow-Schritte mit Außenwirkung lassen sich erst nach ihrer Ausführung abhaken,
  auch im Arbeitskorb und in „Mein Tag“. „Ohne Ausführung erledigen“ verlangt eine Begründung;
  Abhaken, Zurücksetzen und Ausnahmen stehen im Audit-Log (Regel `WORKFLOW-LIFECYCLE-001`).
- Dokumentation zu n8n-Routen: Der Aktivstatus wird beim Speichern gewählt, ein Test vorher
  empfohlen (ADR 0013, Nachtrag vom 2. Dezember 2026).
- Tax-CMS: Portal und Ereignis-Triage nennen dieselbe zuständige Berufsträgerin wie Einrichtung und
  Beschreibung (Regel `TCMS-AKTEUR-001`).
- Mandantenanlage: Onboarding und Schnellanlage prüfen Postleitzahl, Ländercode, Zuständige und
  mögliche Doppel gleich. Eine bereits vergebene DATEV- oder Addison-Nummer wird am Feld gemeldet.
- Mandanten-, Anforderungs-, Wiedervorlagen- und weitere Listen, die GwG-Kontrollliste und die
  Dokument-Kachel laden bei großen Beständen deutlich schneller. Die Dokumentzahl im Dashboard kann
  bis zu zehn Minuten alt sein.
- Rückmeldungen: Kontakte erscheinen erst nach Wahl des Bescheids oder Workflows
  (TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001).
- Formulare mit Server-Aktion nutzen eine gemeinsame Formularhülle. Ein Strukturtest meldet neue
  Formulare ohne sie und nicht ausgewertete Aktionsergebnisse.
- Benachrichtigungsglocke, Dashboard und Übersicht lesen nur noch die angezeigten Hinweise statt des
  Jahresbestands und zählen bis „99+“ bzw. „999+“. „Alle als gelesen markieren“ bewältigt auch große
  Rückstände. Die Übersicht zeigt nach den offenen die neuesten gelesenen Hinweise.
- GwG-Ablauf: Beendete und anonymisierte Mandate erhalten keine Ablaufwarnungen und
  Ausweisanforderungen mehr und fehlen in der Kachel „GwG läuft bald aus“ und der n8n-Abfrage; die
  Prüfung läuft aus (`GWG-REVERIFICATION-VALIDITY-001`, `CLIENT-MANDATE-LIFECYCLE-001`).
- **[Scope]** Bei ausgeschaltetem Rechnungs- oder Vollmachtsmodul entfallen die Hinweise auf
  überfällige Rechnungen sowie ablaufende und unterschriebene Vollmachten; der Status läuft weiter
  (Regeln `INV-DUE-OVERDUE-001`, `POA-LIFECYCLE-001`).
- **[Scope]** Ohne gültigen Tax-CMS-Stand verweigern `deploy`, `update` und die TCMS-Sicherung und
  nennen den Restore als nächsten Schritt. Eine leere Datenbank gilt nur ohne frühere Sicherungen
  als erster Start; `doctor` und `tcms status` zeigen den Zustand.
- **[Scope]** Disaster-Recovery-Runbook: vollständige Dateiliste des Full-Backups, feste
  Volume-Namen für einen neuen Host, lauffähige Befehle in der Checkliste und der Weg des
  Tax-CMS-Restores ohne vorheriges `deploy`.
- PostgreSQL läuft ohne JIT, das kurze Abfragen in großen Beständen verlangsamte. Redis ist nur noch
  im Dev-Stack am Host erreichbar, die Host-Ports 9333 und 8888 entfallen.
- BWA-Steuerschätzung: Der Hebesatz ist nicht mehr mit 400 % vorbelegt; ohne Eingabe zeigt die Karte
  keine Beträge (Regel `BWA-TAX-ESTIMATE-001`).
- Benutzerverwaltung: Beim Deaktivieren und in der Übersicht offener Vorgänge steht, dass
  Zuständigkeiten im Tax-CMS dort nicht enthalten sind.
- **[Scope]** Hinweise und Anforderungen zum Ablauf von GwG-Nachweisen nennen die Nachweisart wie
  die Oberfläche, etwa „Handelsregisterauszug“ statt „HR-Auszug“. Wiedervorlagen nennen die
  Fälligkeit in deutscher Schreibweise.
- **[Scope]** Nicht mehr aufgerufene Funktionen und mehrfach vorhandene Hilfsfunktionen sind
  entfernt oder zusammengeführt, unter anderem für Token-Hash, Kennungen, Seitenzahlen,
  Kalendertage, Uploads, Beschriftungen und GwG-Vergleichswerte.
- **[Scope]** Dateigrößen erscheinen überall in deutscher Schreibweise, etwa „1,5 MB“, auch in der
  Verfahrensdokumentation (GOBD-VERFAHRENSDOKU-001).
- `./taxtronik fibu setup managed` richtet für fibu keinen Zeitstempeldienst mehr ein (E13):
  `--tsa-url`, `--tsa-ca` und `--tsa-kette` entfallen und werden mit Hinweis abgewiesen, die
  Materialien `tsa-ca` und `tsa-kette` sowie die doctor-Zeile `FIBU_TSA_URL` entfallen,
  `docker-compose.fibu.yml` reicht dem fibu-Worker keine TSA-Angaben mehr. doctor nennt bei Siegeln
  ohne Zeitstempel den Job `fibu-zeitstempel` und die TSA der Konsole
  ([fibu-Betrieb, Abschnitt 10](docs/operations/fibu-betrieb.md#10-zeitstempel-der-tagessiegel-konsole)).

- Texte an Mandantinnen nennen die betreuende Stelle mit dem Namen der Instanz statt mit
  „Kanzlei“ (Entscheidung E21 vom 18.12.2026, fibu-Bericht D-53; `TENANT-DISPLAY-NAME-001`,
  ungeprüfter Entwurf; `MAIL-OUTBOX-001`;
  [Prüfbericht](docs/reviews/2026-12-18-instanzname-e21.md)). Zentrale Quelle ist
  `tenant.name`, bereinigt in `packages/db/src/instanz-name.ts` (Steuer- und Bidi-Zeichen
  entfernt, höchstens 80 Zeichen, Rückfall „Kanzlei“). E-Mail-Vorlagen kennen
  `{{tenant.name}}`; Ersatztexte grüßen damit statt mit „Ihre Steuerkanzlei“, Betreffe lauten
  etwa „Antwort von {{tenant.name}}: …“. Die Migration
  `20261218120000_instanzname_mail_vorlagen` stellt nur unveränderte Standardvorlagen um.
  Umgestellt sind die Kernseiten des Portals (Startseite, Nachrichten, Anforderungen,
  Dokumente, Rechnungen, Formulare, Steuer, BWA, Rückmeldungen, Stammdaten, Einstellungen,
  Personalfragebogen, Termine, Fehlerseite), der Kalender-Feed und die
  E-Mail-Vorlagenverwaltung. Zweiter Schritt: Tax-CMS im Portal (Übersicht, Kontrollaufgabe mit
  „Name (Berufsträger) prüft …“, Ereignis, Freigaben), GwG-Erfassung, Vollmachtssignatur,
  Prüf-Link-Seite, Anforderungen an Mandantinnen (Jahreswechsel, freiwillige Rückmeldung,
  Bescheid-Rückmeldung) und ausgewählte Staff-Seiten nennen den Namen; Staff- und
  Portal-Layout stellen ihn Client-Komponenten bereit. Texte, die nur die eigene Instanz
  eingrenzen („ist für diese Kanzlei nicht aktiv“) oder gespeichert und protokolliert werden
  (SMTP-Hinweise, Wartungsrückstand), verlieren das Gattungswort ohne Namen. Die Wahl der
  Quelle liegt an einer Stelle (`instanzNameAusQuellen`); ein Branding-Anzeigename wird
  gelesen, gilt aber bis zur Entscheidung nicht. Feste Konflikt- und Verwerfungstexte sowie
  Einwilligungs- und Datenschutztexte bleiben unverändert.
- Prüferkonten legt nur an, wer das Recht „Prüferkonten“ hat (E18, Entscheidung vom
  18.12.2026; `FIBU-AKTEUR-001`): Beim Erteilen eines Prüferzugangs für eine Adresse ohne
  Prüferkonto genügt „FiBu verwalten“ (`FIBU_ADMIN`) nicht mehr; für vorhandene Prüferkonten
  bleibt es dabei. Die Benutzerverwaltung zeigt Prüferkonten nur noch mit Verweis auf die
  Prüferkonten-Verwaltung; ihre Kontoaktionen (Aktiv-Status, Passwort, 2FA,
  Hardware-Wiederherstellung) weisen Prüferkonten ab. **Update:** Die Migration vergibt das
  Recht niemandem. ADMIN und PARTNER verlieren nichts; Mitarbeiter, die bisher nur mit
  `FIBU_ADMIN` Prüferkonten angelegt haben, brauchen das Recht „Prüferkonten“ von der Leitung.
- **[Scope]** fibu-Übernahme (F7) entfällt: Altbestände werden nicht übernommen
  (`FIBU-NACHWEIS-001`, `DOC-OBJECT-LOCK-001`). Entfernt sind die Operator-Funktion
  `apps/worker/src/fibu/uebernahme` (Liste, Ablage, Quittung, Befehl) mit ihrer DB-Suite
  und die Audit-Bezeichnung `fibu.uebernahme.ablegen`. Der Guard des Systemakteurs
  verbietet wieder jeden Import von `@taxtronik/fibu-contract` außerhalb der bekannten
  Stellen des Workers, auch den Einstieg `/uebernahme`; der vendorte Vertrag enthält ihn
  bis zum nächsten Vendoring noch. `createDocumentWithVersion` mit vorgegebenen IDs und
  `createDocumentVersion` (`packages/db`) bleiben. Keine Migration der Konsole betroffen.
- fibu-Vertrag neu vendort (E3; [Prüfbericht E3](docs/reviews/2026-12-18-fibu-e3-befunde.md)): `UNGUELTIG` mit festen Prüfcodes je Feld, Exportzeilen mit
  Fehlercode statt Text, `GET /v1/health` mit Lebenszeichen der Worker, Rückfragen ohne Text. Die
  Oberfläche zeigt je Prüfcode, Fehlercode und Verweigerungsgrund einen festen Text (E3.3, K-R02).
- Web und Worker laufen mit Node.js 24.24.0 wie `.nvmrc` und `HOST_NODE_VERSION`:
  `NODE_BASE_IMAGE` ist jetzt `node:24.24.0-alpine3.24` mit Digest (bisher
  `node:24-alpine3.23`, Node 24.22.3). Node 24.24.0 gibt es offiziell nur für Alpine 3.24
  und 3.25; `postgresql18-client` liegt auch in 3.24. Der Guard `guard:docker-bases` prüft
  neu, dass die Node-Version im Tag `.nvmrc` entspricht. Gemeinsam mit fibu und Tax-CMS;
  Nachweise im [Prüfbericht](docs/reviews/2026-12-18-node-24-24-0-images.md).
- Prüferkonten (`FIBU_AUDITOR`) erscheinen nicht mehr in Personenlisten, Zuständigkeiten,
  Kalendern, Wiedervorlagen und Empfängerlisten (`NUR_PERSONAL`, F6;
  `ACCESS-CLIENT-MODE-001`, `ACCESS-NOTIFICATION-RECIPIENT-001`, `REMINDER-TICKET-001`).
- Die Einrichtung der Buchhaltung verlangt einen zugelassenen Mandanten: fibu kennt nur
  Mandanten, die der Stammdatenabgleich überträgt (F5). Der Modulstand 76ca3380 erlaubte sie
  ohne GwG-Freigabe (F6, gemeldet im Prüfbericht).
- Die Anonymisierung eines Mandanten erreicht fibu über den Stammdatenabgleich (F6).

- Vendor-Werkzeuge von Tax-CMS und fibu teilen Prüfung und Übertragung
  (`scripts/vendor/`); Aufruf und Verhalten des TCMS-Syncs bleiben unverändert (F5).
- Die Einstellung `tax_region` der Instanz lesen Fristen-Engine, Web-App und Worker über eine
  Quelle in `@taxtronik/tax` (`steuerregion.ts`); Verhalten unverändert
  (`TAX-DEADLINE-WORKDAY-001`, F5).
- **[Scope]** Upload-Journal und Ablage von Dokumenten haben eine Quelle in `@taxtronik/db`
  (`storage-intent`, `journaled-upload`) für Web-App und Worker; die Web-App verhält sich
  unverändert, der Worker-Job `fibu-abholung` übernimmt ihr Verhalten bei offen bleibender
  Speicherabsicht und Kompensation (F5, `DOC-UPLOAD-JOURNAL-001`, `FIBU-NACHWEIS-001`).
- `ActionError` trägt optional einen `errorCode` (`STEP_UP_REQUIRED`); `withStaff` hat die
  Option `stepUp` (F5, `FIBU-AKTEUR-001`).

- **[Scope]** Rechnungen: XRechnung und ZUGFeRD der In-App-Rechnungen schreibt jetzt der
  E-Rechnungs-Generator von taxone (`packages/taxone-core`, vendorte Kopie mit `VENDOR.json`
  und `pnpm guard:taxone-vendor`); der eigene Generator der Konsole entfällt, es gibt eine
  Implementierung. Summen, Steuergruppen und Kategorien rechnet weiter die Konsole. Die
  ZUGFeRD-PDF ist als PDF/A-3b gekennzeichnet (ein Beispielsatz mit veraPDF geprüft, nicht in
  der CI). Der CI-Job `e-rechnung` prüft den ganzen Beispielsatz, je XRechnung und eingebettete
  `factur-x.xml`. Geänderte Ausgabe: Einzelpreis mit vier Nachkommastellen, Verwendungszweck
  mit der Rechnungsnummer, Korrekturbeleg ohne Zahlungsbedingung (`INV-ARCHIVE-EINVOICE-001`,
  `INV-VAT-TOTALS-001`, `INV-STORNO-REFERENCE-001`, `INV-LIFECYCLE-FREEZE-001`; [Prüfbericht](docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md)).
- ELSTER: Vor der ersten Kontoabfrage bestätigt jede Person den Datenschutzhinweis der
  Finanzverwaltung; die Bestätigung ist je Person und Fassung unveränderlich gespeichert und
  im Prüfpfad. Den Wortlaut hinterlegt der Betrieb als Datei (`ELSTER_PRIVACY_NOTICE_FILE`,
  Compose-Mount `infra/compose/elster-notice/`); ohne sie sind die ELSTER-Funktionen
  gesperrt. **Instanzen mit eric-bridge hinterlegen die Datei vor dem Update**
  (docs/operations/day-2-operations.md, Abschnitt ELSTER; `ELSTER-PRIVACY-NOTICE-001`,
  ungeprüfter Entwurf).
- Demodaten: Seeds, Fixtures, Tests, E2E und Doku-Beispiele tragen nur noch Platzhalternamen
  (Anna Muster, Leon Mustermann, Beispiel GmbH) statt realistischer Namen; `pnpm lint` prüft
  das mit `guard:demo-namen` (AGENTS.md, „Demodaten nur mit Platzhalternamen“). Der Guard
  `scripts/check-demo-namen.mjs` braucht nur Node und git und liest Prüfbereich und Ausnahmen
  aus `scripts/demo-namen.config.json`; andere Repositories übernehmen ihn so unverändert.
- Fachkatalog: Die Fachpfade des Diff-Gates stehen in `docs/fachkatalog/pfade.json`
  statt im Code von `scripts/fachkatalog/diff-guard.mjs`; das Werkzeug ist damit für
  alle Repositories gleich und kann vom Dienst fibu als vendorte Kopie übernommen
  werden. `@taxtronik/tax`: Feiertage, Werktagsverschiebung und Berliner Kalendertag
  liegen in `kalender.ts` ohne eigene Importe, aus demselben Grund. Beides ohne
  Verhaltensänderung; die Exporte von `engine.ts` und des Pakets bleiben gleich
  (TAX-DEADLINE-WORKDAY-001).

- n8n läuft in Produktion, Entwicklung und im CI-Smoke mit 3.4.5, dem aktuellen stabilen
  Patch des ersten regulären Releases der 3er-Linie (3.4.1). n8n 3 gibt es für den Eigenbetrieb nur noch als Container-Image;
  TaxTronik hat n8n schon bisher als digest-gepinntes Image betrieben. Die Webhook-Adresse
  wird jetzt als `N8N_WEBHOOK_URL` übergeben. Ein vorhandener 2.x-Bestand wird beim ersten
  Start migriert; Workflows, Credentials, der signierte Verbindungstest, der Rückkanal und
  der Vorlagenimport über die Public API funktionieren danach unverändert. Zurück auf 2.x
  geht es nur über den Restore von `backup-full`. Code-Nodes brechen nach 60 statt 300
  Sekunden ab. Seit 3.4.5 wertet der Editor Ausdrücke mit QuickJS aus; der Server bleibt bei
  seiner bisherigen Engine und nutzt Compile-Cache und native Auswertung. Ablauf und Nachweise
  stehen im [Prüfbericht](docs/reviews/2026-12-02-n8n-3-upgrade.md), der Wechsel auf 3.4.2 im
  [Folgebericht](docs/reviews/2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md) und der auf 3.4.5
  im [Bericht vom 7. Dezember](docs/reviews/2026-12-07-n8n-3-4-5.md).
- Werkzeug-Updates aus den Renovate-PRs 13, 14 und 15: ESLint 10.15, typescript-eslint 8.74,
  Turbo 2.11.13 und `@types/react` 19.3.1 für die Entwicklung, `@axe-core/playwright` 4.14.1,
  Playwright 1.65.1 und fast-check 4.11.0 für die Tests sowie `actions/checkout` 4.4.0,
  `pnpm/action-setup` 4.4.0 und `actions/upload-artifact` 3.2.2 in den Workflows, jeweils per
  Commit-SHA gepinnt. Keine neuen Installations-Hooks und keine Release-Age-Ausnahmen;
  ESLint und typescript-estree verlangen jetzt selbst `minimatch` 11 (FK-EXC-20261202-016).
  Nachweise im [Bericht](docs/reviews/2026-12-02-renovate-prs-10-13-14-15.md).
- `@types/mailparser` entfällt aus dem Mail-Paket. Das DefinitelyTyped-Paket ist veraltet,
  weil mailparser 3.14 eigene Typdefinitionen mitbringt; TypeScript löst `mailparser` jetzt
  auf diese auf. Mit ihm fällt `iconv-lite` 0.6.3 aus dem Abhängigkeitsgraphen. Nachweise im
  [Bericht](docs/reviews/2026-12-09-mailparser-typen-und-minimatch-11-0-10.md).
- Abhängigkeits-Updates aus den Renovate-PRs 13, 15 und 20, ohne neue Installations-Hooks und
  ohne Release-Age-Ausnahmen: Tiptap 3.35.1, Nodemailer 10.6.2, mailparser 3.15.1, undici
  8.14.0, MSAL 7.2.4, sharp 0.35.6, Vite 8.4.0, ESLint 10.16, Playwright 1.65.2 sowie Patches
  weiterer Laufzeit- und Typpakete und der gepinnten Overrides. Die Override-Kommentare nennen
  die neuen Stände; die Release-Age-Ausnahme für `source-map-js` 1.2.2 entfällt, weil 1.3.0
  gepinnt ist. Dazu drei Majors mit kleiner Oberfläche: jsdom 31 für die DOM-Tests, dotenv 18
  (Meldungen auf stderr, ohne Tipps und Vault-Unterstützung) und imapflow 2. imapflow 2 weist
  aus, dass `download()` ohne Inhalt zurückkehren kann, wenn die Nachricht fehlt; der Abruf
  behandelt das ausdrücklich als wiederholbaren Fehler und hält den UID-Cursor
  (MAIL-INBOX-001, FK-EXC-20261209-001), wie zuvor. Nachweise im
  [Bericht](docs/reviews/2026-12-09-renovate-updates-umsetzung.md).
- pnpm steht in Repository, CI, Containern und Host-Setup auf 12.26.0 statt 12.20.0. Die
  Zwischenversionen enthalten laut Release-Notes mehrere Sicherheitskorrekturen, darunter die
  erneute Prüfung von Lockfile-Auflösungen nach einem Registry-Wechsel und die Ablehnung
  ungültiger Paketnamen. Die Regel ACCESS-TENANT-RLS-001 nennt den neuen Pin.
- Renovate schlägt für die Overrides `cross-spawn`, `js-yaml` und `uuid` keine Majors und für
  `@xmldom/xmldom` keine Sprünge über die 0.8-Linie mehr vor: Ihre transitiven Verwender (ESLint,
  eslintrc, xmlbuilder2, mammoth) verlangen die bisherige Linie.
- Der Renovate-Workflow läuft mit Renovate 45.12.1 statt 44.115.13, gepinnt per Digest (zunächst
  44.264.1 aus PR 12). Die Cosign-Signatur stammt aus dem Build-Workflow von Renovate auf
  `main`; `renovate.json` besteht die strenge Prüfung des neuen Images. Renovate 45 trägt bei
  Sicherheitsupdates keine `minimumReleaseAgeExclude`-Einträge mehr ein. Nachweise im
  [Prüfbericht](docs/reviews/2026-12-09-renovate-45-und-release-age-ausnahmen.md).
- **[BWA]** Plananlage, Editor und beide Vergleichsansichten verwenden denselben Planrechner.
  Er weist Umsatzerlöse und Gesamterträge getrennt aus. Liquidität, Projektion und Planvergleich
  zählen die abgedeckten Kalendermonate gemeinsam (BWA-PROJECTION-001, BWA-IMPORT-MAPPING-001).
- **[TCMS]** Die Risikodetails beziehen ihre Mindestfrequenz aus derselben Domain wie die TCMS-Demo.
  Kanzlei und Portal binden Einreichungen, Anträge und Reviews an den angezeigten Stand.
  Auch Länderwerte, Risikofreigaben und die Einrichtung behalten die gelesene Fassung bei
  (TCMS-DIENST-001). Beide Anwendungen benötigen den zusammengehörigen Vertragsstand.

- Die CI prüft Formularvorbelegungen und das Absenden von Rechnungen,
  Terminen und Anforderungen zusätzlich in Chromium und Firefox mit
  unterschiedlichen Zeitzonen und Fensterbreiten. Der Lint-Lauf erkennt
  UTC-Tages- und Jahresvorgaben in neuen Datumsfeldern. Bei einem
  fehlgeschlagenen Unit-Test laufen unabhängige Pakete weiter. Web- und
  Image-Build starten für die Seitengenerierung jeweils höchstens vier
  Prozesse, damit parallele Tests Rechenzeit behalten.
- Prüf- und Änderungsaufträge übernehmen einschlägige Befunde aus früheren
  Berichten in eine Checkliste. Abgehakte Punkte verweisen auf ausgeführte
  Prüfungen, offene Punkte auf den nächsten Prüfschritt.
- In der mobilen Mandantenakte und den Kanzleieinstellungen lassen sich die
  Fachbereiche über „Bereich wechseln“ öffnen. Auf kleinen Bildschirmen stehen
  Farbschema und Oberflächenstil im Kontomenü. Die Dashboard-Standardansicht
  beginnt mit fälligen Anforderungen, Kennzahlen teilen sich mobil eine Zeile.

- Der Webserver im Compose-Betrieb hält ungenutzte HTTP-Verbindungen standardmäßig
  95 Sekunden offen. Damit können nginx (60 Sekunden) und Traefik (90 Sekunden)
  Verbindungen zuerst aus ihrem Pool nehmen. Der Wert lässt sich für andere
  Proxys über `KEEP_ALIVE_TIMEOUT` in Millisekunden einstellen.

- Die Mandanten- und Anforderungslisten übernehmen Filter und Sortierung in
  den CSV-Export. Bei gleichen Sortierwerten bleibt die Reihenfolge über die
  Seitengrenze stabil. Mehrere Ordner lassen sich auch in großen Aktenbäumen
  ohne wiederholtes Durchsuchen aller Teilbäume verschieben.
- Die Tabellenvorschau begrenzt die dargestellten Zeilen und Spalten und
  formatiert die sichtbaren Zellen des ausgewählten Arbeitsblatts. Bei den betroffenen
  Einstellungsformularen bleibt die Warnung vor ungespeicherten Eingaben nach
  einem fehlgeschlagenen Speicherversuch erhalten.

- CI (`.forgejo/workflows/ci.yml`): Alle Jobs starten ohne `needs` sofort und
  parallel. Bisher warteten DB, Restore, Upgrade-Pfad, E2E und XRechnung auf
  den 8 bis 10 Minuten langen Job `quality`; der Lauf dauerte 20 bis 23
  Minuten. `quality` prüft nur noch Format, Dokumentationslinks, Fachkatalog
  und Guards; Lint, Typecheck, Unit-Tests und Ops-Skripte (shellcheck,
  Operator-CLI, PowerShell) laufen als eigene Jobs `lint`, `typecheck`,
  `unit-tests` und `ops`. Der Produktions-Build im E2E-Job prüft die Typen
  wieder selbst, weil er nicht mehr nach dem Typecheck läuft (ersetzt die
  Entscheidung B-07). `check-release-gates.mjs` verlangt die neuen Jobs und
  verbietet `needs` in `ci.yml`; die Prüfungen, dass lokale DB-Test-Schalter
  nur im db-Job gesetzt sind, decken jetzt alle übrigen Jobs ab statt nur
  `quality` (`ASSURANCE-RELEASE-EVIDENCE-001`, `FK-EXC-20261120-001`). Der
  erste parallele Lauf brauchte 17 statt 20 bis 23 Minuten; die Jobs teilen
  sich die CPU der Runner und werden einzeln langsamer. Der Test der
  PDF-Seitenzählung im Worker-Thread (`packages/mail`) lief dabei 5,1 statt 2
  bis 3 Sekunden in das Standardlimit und hat jetzt 30 Sekunden. Weil im
  nächsten Lauf ein anderer Test (`audit-rotate`, 1,9 statt 5,1 Sekunden)
  dasselbe Limit riss, setzen alle Vitest-Konfigurationen wie bereits
  `apps/web` und `packages/config` ein Testlimit von 20 Sekunden.
- pnpm `12.20.0` statt 12.14.0 (`ACCESS-TENANT-RLS-001`): `packageManager`
  (Corepack in CI und beiden Dockerfiles), `HOST_PNPM_VERSION` des
  Betriebsskripts, Sollwert im Supply-Chain-Guard und die Test-Attrappe der
  Windows-Skripte ziehen gemeinsam nach. Der Lockfile pinnt in pnpm 12 auch die
  pnpm-Binaries selbst; er ändert sich nur in diesen Einträgen. 12.20.0 ist mit
  Provenance veröffentlicht; `allowBuilds`, `strictDepBuilds` und die übrigen
  Supply-Chain-Einstellungen bleiben unverändert.
- Prettier `3.10.1` statt 3.8.3 (Nachzug zur Renovate-Gruppe „npm minor/patch“):
  76 Dateien sind neu formatiert, vor allem einzeilige Typ- und String-Unions
  und `for`-Köpfe; Logik, Typen und Texte bleiben gleich
  (`FK-EXC-20261120-040`). `pnpm-lock.yaml` (von pnpm geschrieben) und die
  vendorten Pakete `tcms-contract`/`tcms-domain` (an `VENDOR.json` gebunden)
  sind jetzt von Prettier ausgenommen.
- **[GwG]** Die Kanzlei sieht bei jeder Person, welche Angaben der Mandant bei der
  Online-Einreichung aus der lokalen Ausweishilfe übernommen hat („Aus dem
  Ausweis übernommen: Vollständiger Name, Ausweisnummer …“), mit dem Hinweis,
  dass das keine Prüfung ist. Gespeichert werden nur Feldnamen (Migration
  20261022190000). Im Wizard bleiben die grünen Markierungen jetzt auch beim
  Schließen und Wiederöffnen einer Person erhalten (GWG-OCR-ASSIST-001).
- **[GwG]** Mandanten-Onboarding: Land und Staatsangehörigkeit sind Auswahlfelder
  mit deutschen Ländernamen statt Freitext („Land (ISO 2)“); gespeichert wird der
  ISO-Code, mehrere Staatsangehörigkeiten sowie „staatenlos“/„ungeklärt“ sind
  möglich, ältere Freitextangaben bleiben sichtbar. Die Ausweishilfe schlägt
  DEUTSCH als „Deutschland“ (DE) vor und ergänzt beim zweistellig gedruckten
  Ausstellungsdatum das Jahr, wenn es eindeutig ist (höchstens zehn Jahre alt),
  mit sichtbarer Ausweisfassung; die fachliche Prüfung dieser Ergänzung steht
  aus (GWG-OCR-ASSIST-001, GWG-SELF-ONBOARDING-001).
- **[GwG]** Mandanten-Onboarding bedienbarer: Beim Weiter nennt der Personenschritt
  alle offenen Angaben je Person verständlich und ohne Paragrafen und springt
  per „Person 2 ergänzen“ in den passenden Abschnitt. Ausweisfotos lassen sich auf
  dem Handy direkt aufnehmen (mit Tipps für ein gut lesbares Foto); ein
  Vorschaubild zeigt die hochgeladene Seite, und „Seiten tauschen“ korrigiert
  vertauschte Fotos. Die Ausweishilfe erkennt, wenn ein Foto nach der anderen
  Seite aussieht, hebt nur Widersprüche hervor und zeigt übrige Hinweise ruhig.
  iPhones liefern im Wizard JPG statt HEIC. Der Browser fragt vor dem Verlassen
  nach, solange nichts übermittelt ist; die Fortschrittsleiste behält geprüfte
  Schritte als erledigt (GWG-SELF-ONBOARDING-001, GWG-OCR-ASSIST-001).
- **[GwG]** Der Personenschritt im Mandanten-Onboarding ist entzerrt: Eine
  Übersicht zeigt je Person den Stand (Ausweis, Angaben, Beteiligung und PEP bzw.
  Rolle bei Vertretungen). Bearbeitet wird eine Person nach der anderen in diesen
  Abschnitten statt in einer langen Karte; eine neu hinzugefügte Person öffnet
  sich direkt. Mandanten lesen jede Ausweisseite mit einem Klick aus, Zuschnitt,
  Drehung und PDF-Seite liegen unter „Ausschnitt anpassen“. Auf schmalen
  Bildschirmen ragt die Fortschrittsleiste nicht mehr über den Rand. Die
  Pflichtprüfung beim Weiter ist unverändert. Die Zusammenfassung nennt die
  Personen mit Namen und erlaubt, vergessene Personen zu ergänzen; danach geht es
  direkt zurück zur Zusammenfassung (GWG-SELF-ONBOARDING-001, GWG-OCR-ASSIST-001).
- **[GwG]** Die Ausweishilfe schlägt in Großbuchstaben gedruckte Namen, Orte,
  Straßen und Behörden in üblicher Schreibweise vor („Erika Mustermann“,
  „Frankfurt am Main“, „Ursula von der Leyen“) und zeigt die Ausweisfassung
  daneben; Umlaute und ß werden nicht ergänzt. Unterscheidet sich eine bisherige
  Angabe nur in Groß-/Kleinschreibung oder in von der Erkennung verlorenen
  Umlauten (Köln ↔ KOLN, DE ↔ DEUTSCH), bietet die Hilfe keinen Ersatz mehr an,
  sondern nennt das Feld als passend (GWG-OCR-ASSIST-001).
- **[GwG]** Die Ausweishilfe spricht Mandanten im öffentlichen Onboarding verständlich
  an: Hinweise ohne Fachbegriffe (statt „MRZ“, „Prüfziffer“, „Jahrhundert“), Daten
  als TT.MM.JJJJ, „Bitte selbst eintragen“ nur für noch leere Felder. Der
  Ausweisausschnitt steht neben den Vorschlägen (auch in der Kanzlei). Übernommene
  Angaben werden im Formular grün markiert („Aus dem Ausweis übernommen – bitte
  prüfen“), bis der Mandant das Feld selbst bearbeitet – auch wenn danach die
  andere Ausweisseite übernommen wird; die Erfassung meldet die
  Übernahme und scrollt zum ersten Feld. Beschriftungen und Eingaben im Wizard sind
  jetzt verknüpft. Weiterhin keine Vorauswahl und keine Bestätigung
  (GWG-OCR-ASSIST-001).
- **[GwG]** Die lokale Ausweishilfe erkennt den aktuellen Personalausweis deutlich
  besser: Eine Arbeitskopie wird vergrößert, in Graustufen gewandelt und im
  Kontrast gestreckt; der Parser kennt Marker sowie dreisprachige und
  zweispaltige Beschriftungen und entfernt Störzeichen. Die maschinenlesbare Zone
  wird trotz als Buchstaben gelesener Füllzeichen ausgewertet; verwechselbare
  Zeichen in der Ausweisnummer werden nur korrigiert, wenn genau eine Lesart die
  Prüfziffern erfüllt. Die Erfassung gleicht die Zone der Rückseite mit der
  Vorderseite bzw. übernommenen Angaben ab und warnt bei Widerspruch. Mit dem
  Musterausweis des Bundes: vorher ein falsches Ablaufdatum und PLZ/Ort, jetzt
  Name, Ablaufdatum, Behörde, PLZ, Ort, Ausweisnummer und Staatsangehörigkeit.
  Weiterhin nur ungeprüfte Vorschläge, kein geratenes Jahrhundert
  (GWG-OCR-ASSIST-001).
- Mandantenakte übersichtlicher: Die Bereiche stehen thematisch gruppiert
  (Steuern, Compliance, Abrechnung, Abläufe, Verlauf) als ruhige Links statt
  als Reihe umrandeter Buttons, die wie Aktionen wirkten; leere Gruppen
  entfallen. Leere Blöcke (Termine, Workflows, Wiedervorlagen, Pendelordner,
  Anlieferungen, Telefonzettel) zeigen ihren Hinweis als eine Zeile statt als
  große Fläche; ihre „Neu“-Aktionen bleiben im Kopf.
- n8n-Einstellungen flacher: Die fünf Stufen stehen ohne umschließende
  Abschnittskarte und ohne zusätzlichen Rahmen im Stufeninhalt. Aufgeklappt
  sind zunächst nur die aktive Stufe und „Betrieb“, solange Zustellungen
  fehlschlagen oder Events ohne Route liegen; die übrigen zeigen Kopf und Status
  und lassen sich per „Anzeigen“ öffnen (Inhalt bleibt im DOM). Die Raster in
  den Stufen richten sich nach der Breite der Stufe statt nach dem Fenster.
- **[Scope] [TCMS]** GwG-Belege, die als Tax-CMS-Nachweis verknüpft sind oder waren, gelten
  zugleich als steuerliche Unterlage (Produktentscheidung, fachlich ungeprüft): Ihr
  Aufbewahrungsende steigt auf die GoBD-Frist der Steuerunterlage (Migration
  20261021150000); vernichtet wird erst nach Ablauf beider Fristen, auch nach der Freigabe
  (TCMS-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001).
- **[TCMS]** Tax-CMS-Mitteilungen gelten erst als zugestellt, wenn der Mailserver des
  Anbieters angenommen hat; jeder andere Endstatus wird als unzustellbar mit festem Grund
  gemeldet (Migration 20261021150100, MAIL-OUTBOX-001).
- **[Scope] [TCMS]** Vertrag auf Tax-CMS 2cafc99: Die Kanzleileitung (Admin, Partner) liest
  vertrauliche Feststellungen auf allen Lesepfaden einschließlich des Audits mit Namen,
  Details und Hashes (Produktentscheidung, fachlich ungeprüft); für alle anderen bleibt die
  Beschränkung auf Beteiligte. Die Audit-Seite zeigt maskierte Einträge weiterhin als
  „vertraulich“, falls der Dienst solche liefert (TCMS-DIENST-001).
- **[Scope] [TCMS]** Freigaben, Risikoakzeptanzen und die Zielfreigabe gehen nur an Kontakte
  mit aktivem Portalzugang; die Oberfläche zeigt „ohne Portalzugang – kann nicht
  freigeben“. Die offenen Fragen der Stufe 3a sind als Produktentscheidung eingetragen
  (TCMS-AKTEUR-001).
- **[TCMS]** Vertrag und Domain auf Tax-CMS `main` 92a1211 (s10):
  maschinenlesbarer Konfliktgrund bei 409, Idempotenzschlüssel der
  Portal-Meldung, einzeilige Steuerart, Land, Zeitraum und Quellangabe,
  unbekannte Personen der Einrichtung als `null` (TCMS-DIENST-001).
- **[TCMS]** Konflikte des Tax-CMS erscheinen mit einem festen Text je Grund,
  den der Dienst nennt (etwa Code-Grenze, abgelaufener oder gesperrter Code,
  bereits erledigte Anforderung, abweichende Meldung), statt eines
  Sammeltexts; ein 409 ohne Grund an einem Endpunkt mit Gründen gilt als
  Protokollfehler (TCMS-DIENST-001).
- **[TCMS]** Steuerart, Land und Zeitraum einer Erklärung und die
  Quellangabe einer Feststellung sind einzeilig; Zeilenumbrüche, Tabs und
  unsichtbare Zeichen meldet das Formular vor dem Senden (TCMS-DIENST-001).
- **[TCMS]** Vertrag und Domain auf Tax-CMS `main` f146a78 (s7–s9): Zuständigkeiten
  senden die gesehene Seite; gesperrte Feststellungsschritte erscheinen als
  Feldfehler; Gegenzeichnung beim Mandanten aus dem Kennzeichen; Einrichtung mit
  dem Kalendertag des Dienstes; Zeitraumzahlen in der Prüfung; Pflichtattribut-
  Lücken, Listenrechte und Länderbezüge; Rechte an Ereignissen und Melderecht im
  Portal; berechnete Kennzahlen der Kontrollaufgabe; feste Portaltexte für die
  Code-Grenze und abgelaufene Codes, Hinweis „nur eigene Meldungen“;
  verständliche Feldfehler beim Altbestand des Profils.
- **[TCMS]** „Zugestellt“ bedeutet bei Tax-CMS-Mitteilungen „in TaxTronik zum
  Versand eingeplant“ (Anwenderdoku, MAIL-OUTBOX-001).
- **[TCMS]** Ablehnungen des Tax-CMS erscheinen mit der festen Meldung zum
  Grund, den der Dienst nennt (Bearbeiten, §-153-Würdigung, Vier-Augen,
  Verwaltung, Vertraulichkeit, Durchführung, Gegenzeichnung, andere Seite,
  Portalrolle, Zuordnung) statt einer je Aktion geschätzten Meldung; dieselben
  Texte nennen gesperrte Bedienelemente und die Vorprüfung vor einer
  Nachweisablage (`TCMS-DIENST-001`).
- Circuit-Breaker und Retry der internen Dienst-Clients liegen jetzt in
  `@taxtronik/http-utils/resilience` (gemeinsam für Risk-Layer und TCMS);
  4xx-Antworten zählen dort optional nicht als Ausfall. Das Verhalten des
  Risk-Layers ist unverändert.
- deploy, update und rollback binden die TCMS-Images an den signierten
  Release-Stand (`infra/compose/tcms-release.env`); der Release-Workflow prüft
  die Pins gegen die Registry, `update` bricht ab, wenn das TCMS-Pflichtbackup
  scheitert, und die Einrichtung fragt den TCMS-Modus ab.

- Abhängigkeiten: `undici` in `@taxtronik/http-utils` von 8.10.2 auf 8.11.2,
  dieselbe Version, die `jsdom` (Testumgebung) verlangt. Mit zwei Versionen
  lag die von `http-utils` verschachtelt, der Worker-Build bündelte sie als
  CommonJS und brach ab. Keine Install-Hooks; SSRF-Pinning und Antwortgrenzen
  unverändert.

- **[Scope]** DSGVO-Auskunft: Das kontaktbezogene JSON-Paket (Art. 15/20)
  erzeugt der Worker `dsgvo-export` im Hintergrund statt der Web-Anfrage;
  Inhalt und Format sind unverändert. Die Detailseite zeigt den Status
  (angefordert, läuft, fertig, fehlgeschlagen); das fertige Paket liegt im
  Object Store und ist nur für ADMIN/PARTNER nach Größen- und Hash-Prüfung
  herunterladbar. Anforderung, Erzeugung und Download werden auditiert;
  hängengebliebene Aufträge (15 Minuten) ersetzt eine neue Anforderung
  (`DSGVO-CONTACT-EXPORT-001`, `DSGVO-REQUEST-EVIDENCE-001`).

- **[Scope]** TCMS-Quantenlos: Los-Ziehungen werden zusätzlich zum
  Audit-Eintrag in der mandantenisolierten, unveränderlichen Tabelle
  `risk_los_ziehung` geführt, die ein Trigger beim Audit-Eintrag atomar
  befüllt; Bestandsziehungen übernimmt die Migration mit Mengenprüfung. Die
  Ziehungsliste liest die Tabelle, der Nachweis prüft weiterhin den
  Audit-Eintrag (`TCMS-SAMPLE-PROOF-001`).

- Dokumente: Die Titelsuche der Dokumentenseite nutzt den Trigramm-Index
  (seltene Begriffe bei 200.000 Dokumenten: 85 ms → 9 ms); Treffer,
  Reihenfolge und Gesamtzahl bleiben gleich. Die Anwenderdoku verspricht keine
  Tippfehlertoleranz mehr (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261014-001`).

- Mandantenportal: Die Suche im Nachrichtenfach nutzt den Trigramm-Index
  (30.000 Verläufe: 2 s → unter 0,2 s); bei mehr als 500 Treffern erscheint
  ein Hinweis (`ACCESS-SEARCH-SCOPE-001`, `ACCESS-TENANT-RLS-001`).

- Lint: Die Komplexitäts-Baseline gilt je Funktion statt je Datei
  (`eslint-complexity-baseline.json`, Regel `taxtronik/complexity`). Neue oder
  verschlechterte Funktionen über 20 brechen `pnpm lint`, Verbesserungen
  nicht; neu sind `pnpm lint:prune-complexity` und
  `pnpm lint:complexity-baseline`.

- Tests: Die UI-Quelltexttests in `apps/web` sind durch Render- und
  Verhaltenstests ersetzt (B-08); Architektur- und CSS-Guards bleiben.
  Regel-IDs der Testdateien sind erhalten (`FK-EXC-20261014-002`).

- E2E: Die Specs warten auf gestreamte Seiten mit web-first-Assertions bzw.
  einem Seitenanker statt `isVisible({ timeout })`, das Playwright nicht
  abwartet (48 Stellen). `guard:paranoid-e2e` verbietet `isVisible`/`isHidden`
  mit Option.

- CI: Entscheidung „Runner-Kapazität 1“ dokumentiert (`runner.capacity: 1`
  je Docker-Daemon; mehrere Runner mit eigenem Daemon dürfen parallel laufen)
  in `ci.yml`, `entwicklungsverfahren.md` und `docs/operations/release.md`.

- `@taxtronik/storage` validiert Object-Store- und ClamAV-Konfiguration erst
  beim ersten Zugriff und erzeugt den S3-Client dann einmalig, mit
  unveränderten Optionen und denselben Fehlermeldungen wie die Startprüfung;
  Paket-Tests brauchen keine Minimal-ENV mehr. `pnpm verify:deploy` prüft die
  Konfiguration weiterhin beim Start. Worker-Module lesen die ENV über
  `apps/worker/src/env.ts` mit dem Typ des Worker-Profils.
- Interne Struktur: GwG-Strukturpanel, Planungsassistent, Planvergleich,
  Plan↔Hochrechnung und das Anforderungsformular liegen unter `components/`;
  die Ausnahmen der ESLint-Schichtgrenze für katalog-gepinnte Dateien
  entfallen. Das Anforderungsformular erhält seine Server-Action als Prop.
  Verhalten unverändert; angepasst sind nur die Codeverweise der betroffenen
  Regeln.
- CI: Turbo-Cache (Job `quality`), Turbopack-Cache des Produktionsbuilds und
  Playwright-Browser (Job `e2e-paranoid`) werden zwischen Läufen über
  `actions/cache` (v4.3.0, per Commit-SHA gepinnt) wiederverwendet; die
  Schlüssel hängen an Lockfile, `next.config.mjs` bzw. der Browser-Revision von
  `playwright-core`.
- Build: Die Schein-Builds (`build: tsc --noEmit`) von neun Paketen entfallen;
  geprüft wird über `typecheck`. Turbo bezieht Änderungen abhängiger
  Workspace-Pakete wieder in die Hashes von `typecheck`, `test` und den
  Web-/Worker-Builds ein (vorher konnte ein Cache-Treffer für geänderten Code
  wiederverwendet werden); Tests werden nie aus dem Cache übernommen. Der
  Produktionsbuild im Job `e2e-paranoid` überspringt mit
  `TAXTRONIK_SKIP_BUILD_TYPECHECK=1` die zweite Typprüfung, weil der Job
  `quality` denselben Commit prüft; Image- und lokale Builds prüfen weiterhin.
- CI: Der Job `db` findet alle PostgreSQL-Suiten (`*-db.test.ts`) von Web,
  Worker, Evidence und Mail per Glob (`scripts/ci/db-suites.mjs`,
  `pnpm --filter <paket> run test:db`) statt über gepflegte Einzelschritte. Mit
  `CI=true` scheitert eine Suite ohne Opt-in (`DB_TESTS=1` oder ihr bisheriges
  Flag), statt still übersprungen zu werden; die Unit-Läufe schließen DB-Suiten
  aus. Ein Strukturtest im Job `quality` listet die gefundenen Suiten und prüft
  Wache, Schritt und Protokoll.
- Der Worker prüft die Verbindung der Restore-Drill-Rolle
  (`DATABASE_DRILL_URL`) beim Start und in der Konfigurationsprüfung
  (`SCHEMA_WORKER`): in Produktion Pflicht, sonst optional. Die mitgelieferte
  Compose-Konfiguration setzt sie bereits.
- Die App-Datenbankrolle `taxtronik_app` wartet höchstens 5 Sekunden auf eine
  Sperre (`lock_timeout`, nur in der App-Datenbank) und bricht dann mit einem
  eigenen Fehler ab, statt bis zum Statement-Timeout eine Pool-Verbindung zu
  belegen; Owner- und Migrationsrolle bleiben ohne Grenze. Die
  Disaster-Recovery-Checkliste prüft die Einstellung.
- Fristenkontrollbuch: „Mit Erledigten“ zeigt erledigte Fristen seitenweise
  (200 je Seite, jüngste Fälligkeit zuerst, eigene Seitenleiste mit
  Gesamtzahl), statt alle auf einmal zu laden.
- Jahreswechsel-Checklisten: Der Bearbeitungsfortschritt wird beim Speichern
  der Antworten mitgespeichert, statt ihn in der Übersicht für jeden Eintrag
  neu zu berechnen.
- Dokumente: Die Empfangsbestätigung lädt die Seite nur noch einmal neu und
  zeigt bei Ablehnung wieder den gespeicherten Stand; nicht mehr genutzte
  Einzelaktionen (Löschen, Umtypisieren, Ordner verschieben) sind entfernt.
- GwG-Ausweisnachweise: Fortsetzbare Uploads (u. a. übernommene
  Posteingangs-Anhänge, Postfach-Import mit GwG-Dokumenttyp) speichern die
  PDF-Seitenzahl bereits beim Hochladen; ein nächtlicher Hintergrundjob trägt
  sie für ältere Versionen nach.
- Abhängigkeiten: `server-only` (Web, `0.0.1`, ohne Installations-Hooks und
  ohne Abhängigkeiten) und `esbuild` (E2E, `0.28.1` wie der Override) sind
  deklariert; die E2E-Hilfen laden esbuild direkt statt über die
  tsx-Abhängigkeit des Web-Pakets.
- Konfigurationsprüfung mit dem Schema des Ziel-Releases: Deploy und Update
  prüfen die `.env` nach dem Bereitstellen der Images und vor Backup (Deploy)
  bzw. Migration (Update) im Ziel-Worker-Image (`dist/env-check.js`, Profile
  web und worker) und melden alle Befunde auf einmal. `./taxtronik doctor`
  zeigt diese Zeilen, sobald das Worker-Image lokal vorliegt, bewertet
  `AUTH_SECRET`, `SECRET_BOX_KEY`, `S3_SECRET_KEY` und – nur bei
  Legacy-Callbacks oder `N8N_WEBHOOK_BASE_URL` – `N8N_HMAC_SECRET` unter 32
  Zeichen als FEHLT (keine automatische Rotation), verlangt in Produktion HTTPS
  für `NEXTAUTH_URL` und `PORTAL_PUBLIC_URL` und meldet einseitige
  Cookie-Domains nur noch als Warnung; Regeln, die nur das Schema
  wiederholten, entfallen.
- Administration, Backup: „Backup starten“ erklärt, dass es den Backup-Job des
  Workers einreiht (direkt in den Backup-Bucket, ohne lokale Kopie); die lokale
  Kopie erstellt `./taxtronik backup` auf dem Server. Betriebs- und
  Anwenderdoku sind angeglichen.
- Formulare: Feldfehler erscheinen auf Deutsch statt mit englischen
  Standardmeldungen und bei Benutzern, Telefonnotizen, Dienstleistern, Mandant
  bearbeiten, ELSTER-Kontoabfrage und Wiedervorlagen direkt am Feld samt
  Fehlerübersicht.
- Mandanten-Cockpit, GwG-Status: Der Hinweis „läuft bald aus“ nutzt dieselbe
  Tagesrechnung wie die 30-Tage-Warnstufe des Workers; bei genau 30 × 24
  Stunden Restlaufzeit erscheint er jetzt ebenfalls.
- Im Portal zeigt eine angenommene Terminanfrage den aktuellen Termin bzw.
  „Termin abgesagt“.
- **[Scope]** DATEV-Belegexport: Der Abrufnachweis enthält neben Anzahl und
  Zeitraum die vollständige Liste der exportierten Dokument-IDs in
  Archivreihenfolge wie der Sammeldownload; der CSV-Export des Prüfprotokolls
  zeigt beide in der Spalte „Details“ (`DOC-VERSION-IMMUTABILITY-001`).
- **[Scope]** Rechnungen: Die Fälligkeit darf auf keinem Anlageweg (manuell,
  Zeitabrechnung, StBVV-Übernahme, Extern-Upload) vor dem Rechnungsdatum
  liegen; abgelehnt wird mit „Rechnungsdatum und Fälligkeit sind ungültig.“ vor
  Nummernvergabe bzw. Object-Lock-Ablage. Das Rückdatierungsfenster von ±1 Jahr
  bleibt; seine Bestätigung durch den Product Owner am 2026-10-07 ist in
  `INV-NUMBER-ALLOCATION-001` vermerkt (keine fachliche Freigabe).
- **[Scope]** Überfällige Rechnungen: Ist der Ersteller deaktiviert, gelöscht
  oder nicht mehr für den Mandanten berechtigt, erhalten die aktiven,
  berechtigten ADMIN/PARTNER die Überfälligkeitsmeldung (Empfängerfilter wie bei
  GwG- und Vollmachtswarnungen); eine offene Meldung wird je Empfänger
  aktualisiert statt dupliziert (`INV-DUE-OVERDUE-001`).
- Bescheide und Fristenkontrollbuch: Für die Einlegung von Einspruch und Klage
  sowie für Abhilfe/Einspruchsentscheidung, Klage und Bestandskraft zählt der
  Berliner Kalendertag statt des UTC-Tags der Speicherung; eine Frist endet mit
  Ablauf ihres letzten Tages (§ 108 Abs. 1 AO i. V. m. § 188 BGB). Über die
  Maske erfasste Tage bleiben unverändert; Altbestände mit Uhrzeit ab 23:00 Uhr
  UTC (Winter) bzw. 22:00 Uhr UTC (Sommer) zählen zum Folgetag und können als
  verspätet erscheinen. Anwendung, Statusübergangs-Trigger und Constraints
  nutzen dieselbe Tagesgrenze; die Migration meldet Altbestände mit unstimmiger
  Ereignisreihenfolge (`TAX-NOTICE-APPEAL-001`, `TAX-CONTROL-STATUS-001`).
- **[Scope]** Die RLS-Policy für Dokumente prüft Mandatsartefakte nur noch für
  Dokumente, auf die ein Artefakt verweist (`document.has_mandate_artifact`,
  per Trigger gepflegt, monoton). Mit 20.000 Dokumenten sinkt
  `SELECT count(*)` als App-Rolle von 170–300 ms auf 4–6 ms; Sichtbarkeit und
  Schreibprüfung bleiben unverändert (`ACCESS-TENANT-RLS-001`).
- Der Status von E-Mail-Anhängen (`inbound_attachment.status`) ist per CHECK
  auf die vom Code geschriebenen Werte beschränkt; abweichende Bestandswerte
  lassen die Migration mit Wert und Anzahl abbrechen (`MAIL-INBOX-001`).
  `risk_marking.engine_status` bleibt bewusst freier Text (Rohwert der externen
  Engine).
- Die CI prüft die kanonischen SQL-Quellen auch nach dem Upgrade vom letzten
  Release (`pnpm db:sql:check` im Job `upgrade-path`) und führt die Node-Tests
  des Migrations-Ledgers im Quality-Job aus.
- Fachkatalog: `GWG-SELF-ONBOARDING-001` beschreibt die Zuordnung von
  Onboarding-Uploads allein über `document.gwg_onboarding_invite_id`; die
  JSON-Liste der Einladung wird nur noch für die Rollback-Verträglichkeit mit
  dem Vorgänger-Release geschrieben und entfällt im Contract-Schritt eines
  Folgerelease.
- Fachkatalog: Die Umsetzungstexte von `ACCESS-TENANT-RLS-001`,
  `DOC-UPLOAD-JOURNAL-001`, `DSGVO-OPERATIONAL-RETENTION-001`,
  `AUDIT-ARCHIVE-001`, `AUDIT-VERIFY-ALERT-001`,
  `ACCESS-NOTIFICATION-RECIPIENT-001`, `GWG-SCREENING-001` und
  `RISK-AI-SUGGESTION-001` beschreiben den aktuellen Code (eigene Ketten-/CRL-
  Prüfung, Login-Limits und Einmal-Ticket, 24-h-Sitzungsgrenze, Journal-first-
  Uploads, Zeitbudget der Wartungsjobs, Nachstempeln von Archivsegmenten,
  Warnung je Bruchstelle, abschnittsweise Erinnerungen, Screening-Hinweise nur
  bei Treffern, KI-Aufträge ohne Sachverhalt). `tsa-port.ts` ist
  `AUDIT-ARCHIVE-001`, die Portal-Einstellungsaktionen sind
  `DSGVO-CONSENT-SNAPSHOT-001` zugeordnet. Regelinhalte und fachliche Freigaben
  bleiben unverändert.
- Server-Actions: Auch die GwG-Prüfung (Einreichen, Freigeben, Zurückweisen,
  Einladung), die Umklassifizierung einzelner Dokumente, die Vollmachten und
  alle Einstellungsseiten (Branding, Infrastruktur, E-Mail, Module, n8n,
  Signal) laufen über `staffAction`, `audit(tx, g, …)` und `parseFormData`.
  Formulare ordnen Eingabefehler zusätzlich den Feldern zu (Meldungstexte
  unverändert); technische Fehler und Datenbankfehler beim Speichern
  erscheinen als Meldung statt als Fehlerseite (`FK-EXC-20261007-001` bis
  `FK-EXC-20261007-003`).
- Operator-CLI: `scripts/ops-lib.sh` setzt nur noch Shell-Optionen, Pfade und
  Pins und lädt 15 Domänendateien unter `scripts/ops/`; alle Funktionen sind
  unverändert verschoben (byte-identisch per `declare -f` geprüft).
  `pnpm test:ops` führt jeden Operator-Test isoliert aus und meldet am Ende alle
  Fehlschläge mit Anzahl, statt beim ersten abzubrechen. Der CI-Job `quality`
  prüft `taxtronik`, `scripts/*.sh`, `scripts/ops/*.sh` und `infra/scripts/*.sh`
  mit shellcheck (`FK-EXC-20261006-041`).
- Server-Actions: Audit-Einträge übernehmen Mandant und Akteur aus dem
  Gate-Kontext (`audit(tx, g, …)`) statt sie an 193 Stellen von Hand zu setzen;
  Inhalt und Hash-Kette der Einträge bleiben gleich. Formular-Actions lesen ihre
  Felder über `parseFormData` und melden Eingabefehler zusätzlich je Feld
  (`fieldErrors`); akzeptierte Eingaben, Standardwerte und Meldungstexte
  bleiben gleich. Neue handgefüllte Audit-Akteure und neue
  Feld-für-Feld-Zugriffe auf FormData schlagen in einem Architekturtest an
  (`FK-EXC-20261006-033`, `FK-EXC-20261006-034`).
- Server-Actions: Ein gemeinsamer Baustein (`staffAction`/`portalAction`)
  führt mehrphasige Actions einheitlich durch Gate, Eingabeprüfung, Arbeit,
  zentrales Fehler-Mapping und Revalidierung. 142 bisher handgeschriebene
  Staff-, Portal- und Lohn-Actions laufen darüber; Berechtigungen,
  Transaktionen, Audit-Ereignisse, revalidierte Pfade und Meldungen bleiben
  unverändert. Technische Fehler außerhalb der bisherigen try-Blöcke (z. B.
  beim Rechnungsversand, bei Folgeaufrufen nach dem Speichern oder bei
  Rate-Limit-Abfragen) erscheinen jetzt als Fehlermeldung im Formular statt
  als Fehlerseite. Ein Architekturtest hält den verbleibenden handgeschriebenen
  Stil je Datei mit Begründung fest (`FK-EXC-20261006-028` bis
  `FK-EXC-20261006-032`).
- n8n-Einstellungen und Quantenlos-Panel halten ihren Formularzustand in
  typisierten, unit-getesteten Reducern mit Bereichs-Hooks; Aktionsdaten,
  Meldungen und Bestätigungen bleiben unverändert (`TCMS-SAMPLE-PROOF-001`,
  `FK-EXC-20261006-027`).
- Dokumenten-Explorer und Benachrichtigungsglocke sind nach Aufgaben
  aufgeteilt (Auswahl, Dateioperationen, Navigation, Dialoge, Werkzeugleiste,
  Liste und Kontextmenü bzw. Abfrage, Ton, Hinweis, Dropdown und Quittierung);
  Verhalten einschließlich Mehrfachaktionen unverändert.
- Bescheidliste: Fristen-, Status- und Abweichungsanzeige jeder Zeile entsteht
  aus einem reinen, getesteten View-Model; Darstellung unverändert
  (`TAX-NOTICE-APPEAL-001`, `TAX-NOTICE-DATARETRIEVAL-001`,
  `TAX-CONTROL-STATUS-001`, `FK-EXC-20261006-026`).
- Mandanten-Cockpit: Jeder Block lädt über einen eigenen Loader und erscheint
  unabhängig in seiner Suspense-Grenze; die Blöcke teilen weiterhin eine
  Mandanten-Transaktion. Schlägt eine Abfrage fehl, zeigen nur der betroffene
  und die danach eingeplanten Blöcke den Fehler statt aller Blöcke
  (`FK-EXC-20261006-025`).
- Neues Workspace-Paket `@taxtronik/gwg` mit den GwG-Regeln für Web-App und
  Worker (Transaktions-Signatur, ohne Next.js-Abhängigkeit): Lebenszyklus der
  GwG-Prüfung, Aufbewahrungs- und Löschfristen samt Review-Queue nach § 8
  Abs. 4 GwG (vormals `@taxtronik/tax` bzw. Web-App) und die Eskalationsstufen
  der Wiederholungsprüfung (vormals nur im Worker-Job). Das Fachkatalog-Diff-Gate
  überwacht das Paket. Verhalten unverändert (`GWG-RETENTION-DESTRUCTION-001`,
  `GWG-REVERIFICATION-VALIDITY-001`, `FK-EXC-20261006-024`).
- GwG-Identifizierung: Die bearbeitenden GwG-Aktionen (Personen,
  wirtschaftlich Berechtigte, Angaben zum Rechtsträger, Ausweisnachweise,
  Prüfzyklus, Einreichen, Freigeben, Ablehnen) laufen über Services mit
  Transaktions-Signatur; das zuvor zwölfmal ausgeschriebene Prelude
  (Mandantenzugriff, Lifecycle-Sperre, Prüfung laden, Bearbeitbarkeit,
  Status-Claim) liegt einmal in `withEditableGwgCheckTx`. Meldungen,
  Audit-Ereignisse und Sperrreihenfolge bleiben unverändert; neue
  PostgreSQL-Tests prüfen die Services unter der App-Rolle
  (`GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`,
  `GWG-RISK-REVIEW-001`, `FK-EXC-20261006-023`).
- Die n8n-Administration ist in Server-Services je Aufgabe aufgeteilt;
  Eingabeprüfung und Normalisierung sind reine, eigens getestete Funktionen.
  SSRF-Prüfung, Secret-Behandlung, Audit-Events und Meldungen bleiben
  unverändert; neue PostgreSQL-Testsuite im CI-db-Job.
- Anlage, Versand und Widerruf von Vollmachten laufen über eigene
  Server-Services; Prüfungen, Schreibvorgänge, Versandsnapshot und Hash,
  Audit-Events und Meldungen bleiben unverändert. Neue PostgreSQL-Testsuite
  gegen die PoA-Integritätstrigger (`POA-LIFECYCLE-001`,
  `POA-SIGNING-SNAPSHOT-001`, `POA-SIGNING-CONFIRMATION-001`,
  `FK-EXC-20261006-021`).
- **[Scope]** Die Umklassifizierung von Dokumenten (einzeln und als Auswahl)
  läuft über einen gemeinsamen Dokument-Service; Sperren, journal-first
  Re-Store, Meldungen und Audit-Events bleiben unverändert. Neue
  PostgreSQL-Testsuite im CI-db-Job (`DOC-VERSION-IMMUTABILITY-001`,
  `DOC-UPLOAD-JOURNAL-001`, `FK-EXC-20261006-020`).
- **[Scope]** Verschieben, Freigeben, Löschen und Umtypisieren mehrerer
  Dokumente im Dokumenten-Explorer laufen als eine Server-Anfrage je Auswahl
  statt einer je Dokument; die Liste wird einmal statt je Dokument neu
  gerendert (100 Dokumente: 1 statt 101 Seiten-Renderings). Zugriffsprüfung und
  Audit-Event je Dokument bleiben, abgelehnte Dokumente werden einzeln
  gemeldet (`DOC-PORTAL-SHARING-001`, `FK-EXC-20261006-018`).
- Das Body-Limit für Server Actions leitet sich aus den Upload-Grenzen je
  Upload-Art ab und steigt von 10 MB auf 26 MiB, passend zu nginx
  (`client_max_body_size 26M`) und Traefik.
- Die n8n-Anbindung des Mail-Versands wird beim Start von Web-App und Worker
  ausdrücklich registriert; fehlt sie, bricht ein Versand im Modus „App + n8n“
  vor dem Mailversand mit klarer Fehlermeldung ab, statt das n8n-Ereignis
  still auszulassen (`FK-EXC-20261006-015`).
- Rechnung, Anforderung, Anlieferung, GwG-Einladung, Onboarding-Übersicht und
  Formular zeigen den Zustellstatus der Mandanten-Mail statt eines pauschalen
  Versandhinweises.
- ENV-Prüfung je Prozess: Der Worker verlangt keine Web-Werte mehr
  (`NEXTAUTH_URL` nur als Rückfall für `PORTAL_PUBLIC_URL`; `NEXTAUTH_TRUST_HOST`,
  `TRUST_PROXY_*`, Cookie-Domains, ELSTER und Lizenz entfallen),
  `pnpm secret-box:rewrap` und `pnpm verify:deploy-readiness` prüfen nur ihre
  eigenen Werte. Produktionsprüfungen und Meldungen bleiben unverändert.
- Interne Schichtgrenzen der Web-App sind per ESLint abgesichert:
  Komponenten und Server-Module importieren nicht mehr aus Routenordnern,
  Staff-Seiten nicht aus dem Portal; geteilte Oberflächenteile liegen unter
  `components/` (`FK-EXC-20261006-011`).
- Fristen-Kontrollbuch: Die Fristenseite lädt offene Einträge seitenweise
  (200 je Seite, dringendste zuerst); Zähler und Tagesabschluss-Vorschau
  kommen ohne zweiten Volllauf aus. CSV-Export und Tagesabschluss-Protokoll
  bleiben vollständig. Bei mehreren Hauptbearbeitern bzw. Zuständigen einer
  Wiedervorlage gilt einheitlich die erste Zuweisung als verantwortlich
  (vorher je Ansicht zufällig) (`TAX-CONTROL-STATUS-001`,
  `FK-EXC-20261006-010`).
- Die Feiertagsprüfung der Fristberechnung ist je Jahr, Region und
  Bayern-Annahme zwischengespeichert. Der veraltete, nicht exportierte
  Einspruchs- und Klagefristen-Rechenkern ist entfernt; Fristen berechnen
  ausschließlich die nachweisorientierten `assess*`-Funktionen, deren Tests nun
  auch Jahresfrist, Auslandspost und Datenabruf-Altfälle abdecken
  (`TAX-NOTICE-APPEAL-001`, `TAX-DEADLINE-WORKDAY-001`, `FK-EXC-20261006-009`).
- Der nie implementierte Sammel-Endpunkt `/api/n8n/*` (antwortete stets 501)
  ist entfernt. Aktivierte Legacy-Callbacks unter `/api/n8n/…` protokollieren
  je Route und Prozess einmal eine Deprecation-Warnung mit dem v1-Nachfolger.
- Ungenutzte Server-Actions (u. a. Alias-Actions für das Archivieren von
  Wiedervorlagen und den GwG-Prüfstart, manueller Audit-Rotations-Trigger),
  Komponenten und zehn CSS-Komponentenklassen entfernt. `autoprefixer` ist
  aus der PostCSS-Kette entfernt; Tailwind v4 erzeugt die Präfixe für die
  unterstützten Browser, `-webkit-backdrop-filter` bleibt für ältere
  Safari-Versionen erhalten (`FK-EXC-20261006-008`).
- Die E2E-Suite prüft den Produktions-Build über den ausgelieferten
  Standalone-Server mit `NODE_ENV=production` und den Produktions-Images von
  PostgreSQL und Redis; fehlgeschlagene Tests werden nicht mehr wiederholt
  (`ASSURANCE-RELEASE-EVIDENCE-001`, `FK-EXC-20261006-007`).
- Das Worker-Image startet einen gebündelten Worker
  (`node --enable-source-maps dist/index.js`) statt `tsx src/index.ts` und
  enthält nur Produktionsabhängigkeiten (Laufzeitbaum 422 MB statt 1,2 GB, ohne
  TypeScript, Vitest, Vite, tsx und esbuild). Image-Builds laden Pakete in
  einer von Quell- und Doku-Änderungen unabhängigen Schicht.
- Workspace-Pakete werden per Symlink statt als injizierte Kopie eingebunden;
  Quelländerungen wirken ohne Neuinstallation, und Host-Werkzeuge nutzen nach
  Updates keinen veralteten Paketstand mehr. Fehlende und ungenutzte
  Abhängigkeitsdeklarationen sind bereinigt (keine neuen Pakete oder
  Versionen). Nach dem Update einmal `pnpm install` ausführen.
- Dokumente im Mandanten-Tab: Ordnerauswahl und Suche filtern serverseitig
  über alle Dokumente des Mandanten statt nur über die angezeigte Seite;
  Zähler und Blättern beziehen sich auf die Auswahl, die Suche startet mit
  Enter. Löschen in der Dokumentenverwaltung fragt wie im Mandanten-Tab nach
  einem optionalen Grund und zeigt die GoBD-/GwG-Aufbewahrungshinweise, auch
  bei Mehrfachauswahl (`ACCESS-SEARCH-SCOPE-001`, `FK-EXC-20261006-006`).
- Die Dokumentvorschau erkennt den Dateityp über die ersten 1 KB
  (Range-Request), statt die ganze Datei zu laden; Downloads werden ohne
  zusätzliche Pufferkopie ausgeliefert.
- `pnpm backup:run` bzw. `./taxtronik backup` nutzen denselben Backup-Runner
  wie der nächtliche Worker-Job und schließen verwaiste RUNNING-Einträge
  (älter als 6 Stunden) ab.
- CI: DB-, Restore-, Upgrade- und E2E-Job laufen parallel nach dem
  Quality-Job auf eigenen PostgreSQL-Ports (kritischer Pfad 60 statt 140
  Minuten Timeout); der separate E2E-Smoke-Job ist in `e2e-paranoid`
  aufgegangen, das gemeinsame Job-Setup steht in `scripts/ci/setup.sh`
  (`ASSURANCE-RELEASE-EVIDENCE-001`, `FK-EXC-20261005-042`).
- Build: `pnpm typecheck` und `pnpm test` prüfen die Pakettypen nicht mehr
  doppelt (15 statt 27 Turbo-Aufgaben); die Root-`.env` invalidiert im
  Turbo-Cache nur noch Web-Build und DB-Tests.
- CI: Die Altbestandstests für GwG-Migration 034 und den Onboarding-Backfill
  041 laufen als SQL-Fixtures über `scripts/ci/migration-cutoff.sh` in jedem
  CI-Lauf statt nur nach einem Release-Tag und sind lokal ausführbar
  (`GWG-ACTIVATION-GATE-001`, `GWG-SELF-ONBOARDING-001`,
  `FK-EXC-20261005-040`).
- CI/Qualität: ESLint läuft je Quality-Lauf einmal und mit Cache statt
  dreimal. React-Compiler-Regeln sind Fehler; die bestehende
  Komplexitätsschuld steht je Datei in `eslint-suppressions.json`, die Zähler
  können nur sinken (`pnpm lint:prune-suppressions`). Prettier prüft alle
  `.mjs`-Dateien (`FK-EXC-20261005-039`).
- Der Dialog „Anforderung erstellen“ und die Terminanfrage im Portal laden
  Formular und Datumsauswahl erst beim Öffnen; der Start-JavaScript-Code sinkt
  dort von 142 auf 89 kB bzw. von 80 auf 32 kB (gzip).
- Dashboard: Die Widgets erscheinen direkt mit dem Seitenaufbau als
  serverseitiges Raster und stehen auf Smartphones untereinander; der
  Drag-&-Drop-Editor und sein CSS werden erst im Modus „Anpassen“ geladen.
- Kanzleioberfläche und Portal zeigen Seitenrahmen und Ladeplatzhalter
  sofort; das Mandanten-Cockpit zeigt Kopf und Navigation zuerst und lädt die
  übrigen Karten nach, statt vor dem ersten Byte auf alle 13 Abfragen zu
  warten (`ACCESS-SEARCH-SCOPE-001`, `FK-EXC-20261005-037`).
- Automatische Aktualisierung nur noch auf Seiten mit Live-Zustand
  (Dashboard, Arbeitskorb, Job-Monitor, Portal-Startseite und -Nachrichten);
  im Hintergrund pausiert sie, nach der Rückkehr lädt sie erst nach mindestens
  60 s Abwesenheit sofort neu. Die Glocke fragt bei verborgenem Tab nicht mehr
  ab, teilt sich eine Abfrage je Tab und lädt bei neuen Benachrichtigungen nur
  die betroffene Seite neu.
- Die Monatsansicht der Steuertermine zählt die Termine je Tag in der
  Datenbank (bei 15.000 Terminen im Monat 35 statt 15.000 Zeilen), statt alle
  Termine des Monats zu laden; Monatsraster und Termin-Pillen sind mit dem
  Kanzleikalender geteilt, die Pillen eines Tages erscheinen in fester
  Reihenfolge (`ACCESS-SEARCH-SCOPE-001`, `FK-EXC-20261005-036`).
- Hardware-Anmeldung, -Registrierung und Modus-Bestätigungen laden die
  FIDO-Metadaten nicht mehr im Request (bis 20 MiB, 30 s); der Hintergrundjob
  `fido-mds-refresh` prüft sie alle 20 Minuten und speichert den geprüften
  Stand. Ohne aktuellen Stand (älter als eine Stunde) bleiben
  Hardware-Vorgänge gesperrt; Passwort-, TOTP- und Portal-Anmeldung sind nicht
  betroffen (Migration `20261005120000`, `ACCESS-TENANT-RLS-001`,
  `FK-EXC-20261005-033`).
- Die Seitenzahl von PDF-Ausweisquellen wird beim Upload im begrenzten
  Worker-Thread gezählt und an der Dokumentversion gespeichert; die Prüfung
  der Ausweisausschnitte lädt und parst die Originaldatei (bis 25 MiB) nicht
  mehr unter Lifecycle-Lock und Zeilensperren (Migration `20261005140000`,
  `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`,
  `FK-EXC-20261005-030`).
- Der Sicherungs-Button der Admin-Übersicht reiht den Hintergrundjob
  `backup-run` ein und zeigt dessen Fortschritt, statt `pg_dump`, Prüfsumme und
  Upload im Web-Request auszuführen (bisher HTTP 504 nach dem Proxy-Timeout);
  eine laufende Sicherung blockiert einen zweiten Start. PDF- und DOCX-Texte
  der Subsumtionsakte werden in einem begrenzten Worker-Thread gelesen
  (`MAIL-INBOX-001`, `RISK-AI-SUGGESTION-001`, `FK-EXC-20261005-029`).
- Die Admin-Übersicht zeigt das gespeicherte Ergebnis des Update-Checks
  (Hintergrunddienst alle sechs Stunden) mit Prüfzeitpunkt und wartet nicht
  mehr bei jedem Aufruf auf den Update-Server; die Kacheln für löschreife
  GwG-Belege und fällige Anonymisierungen zählen per COUNT, die Ladevorgänge
  laufen parallel (`ASSURANCE-RELEASE-EVIDENCE-001`,
  `GWG-RETENTION-DESTRUCTION-001`, `DSGVO-MANDATE-ANONYMIZATION-001`,
  `FK-EXC-20261005-028`).
- Die Jahreswechsel-Übersicht blättert Kampagnen und Einträge seitenweise und
  zeigt die Statusverteilung je Kampagne, statt alle Kampagnen, Einträge und
  Einreichungen zu laden und im Render quadratisch abzugleichen. Der Rollout
  legt Einreichungen, Anforderungen und Zuordnungen gesammelt an (200
  Mandanten lokal 0,2 bis 0,4 s statt 1,7 s) (`YEAR-END-CAMPAIGN-001`,
  `FK-EXC-20261005-027`).
- Das Speichern eines Steuertermin-Zeitplans legt nur noch die Termine dieses
  Mandanten an, statt alle Termine der Kanzlei in einer Web-Transaktion zu
  materialisieren; Vorwarnung und automatische Anforderung erstellt der sofort
  angestoßene Hintergrundlauf (`TAX-DEADLINE-AUTOREQUEST-001`,
  `FK-EXC-20261005-026`).
- Staff- und Portal-Layout laden ihre Einstellungen samt Glocke
  beziehungsweise Mandantenprofil in einer Datenbanktransaktion statt in fünf
  bis sechs parallelen, der Setup-Status in einer statt sieben;
  Modulprüfungen in laufenden Transaktionen belegen keine zweite Verbindung
  mehr. Verbindungspools für App und Worker werden über
  `DATABASE_APP_POOL_MAX` und `DATABASE_OWNER_POOL_MAX` getrennt bemessen,
  `./taxtronik doctor` prüft die Summe gegen `POSTGRES_MAX_CONNECTIONS`;
  `DATABASE_CONNECTION_LIMIT` ist veraltet (`FK-EXC-20261005-025`).
- Audit-Archivierung und Bereinigung verwaister Speicherobjekte arbeiten je
  Lauf bis zu etwa zehn Minuten weiter, bis nichts mehr fällig ist; bisher
  fiel der Archivbestand Woche für Woche weiter zurück. Ein verbleibender
  Rückstand erscheint unter System → Jobs (`AUDIT-ARCHIVE-001`,
  `DOC-UPLOAD-JOURNAL-001`, `FK-EXC-20261005-021`).
- Der EU-Sanktionsabgleich bereitet die Aliasliste einmal je Lauf vor statt
  für jedes Prüfsubjekt neu (rund 6.000 Listeneinträge, 500 Subjekte: 3,9 s
  statt 60 s). Mandantenhinweise gibt es nur noch bei Namenstreffern, sonst
  höchstens einen Sammelhinweis je Kanzlei und Lauf statt eines Hinweises je
  Mandant an alle Admins. Fehler beim Listenabruf werden protokolliert statt
  verschluckt (`GWG-SCREENING-001`, `FK-EXC-20261005-020`).
- **[Scope]** Die Mitarbeiteranmeldung prüft das Passwort nur noch einmal;
  TOTP-/Recovery-Code und TOTP-Ersteinrichtung verwenden ein fünf Minuten
  gültiges Einmal-Ticket statt einer zweiten bcrypt-Prüfung. Nach einem
  falschen Code beginnt die Anmeldung wieder beim Passwortschritt
  (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261005-014`).
- **[Scope]** GwG-Onboarding-Uploads werden der Einladung nur noch über den
  Fremdschlüssel am Dokument zugeordnet; die JSON-Liste der Einladung wird
  nicht mehr gelesen und bis zur Contract-Migration nur für Rollbacks
  gepflegt. Die Onboarding-Übersicht der Kanzlei zeigt einzeln vernichtete
  Belege nicht mehr an (`GWG-SELF-ONBOARDING-001`, `FK-EXC-20261005-011`).
- `inbound_message.status` und `bwa_plan.status` lassen per CHECK nur noch die
  vom Code geschriebenen Werte zu; die Migration bricht bei abweichendem
  Bestand mit Werten und Anzahl ab (`MAIL-INBOX-001`, `BWA-PROJECTION-001`,
  `FK-EXC-20261005-010`).
- **[Scope]** 18 vollständig durch andere Indizes gedeckte Indizes entfernt;
  das senkt die Schreiblast, vor allem bei Dokumentversionen. Alle
  Unique-Constraints bleiben (`FK-EXC-20261005-009`).
- **[Scope]** Indizes für `time_entry.invoice_id`,
  `workflow_dependency.successor_item_id` und `tax_notice.filing_id`
  beschleunigen Storno, Workflow-Bereitschaft und Bescheidzuordnung
  (`FK-EXC-20261005-008`).
- **[Scope]** Neue Indizes auf `audit_log` nach Aktion und Akteur beschleunigen
  Los-Liste, Vier-Augen-Prüfung des Risikokatalogs, Kategoriefilter der
  Audit-Seite und DSGVO-Kontaktauskunft; bei 3 Mio. Einträgen von bis zu
  0,7 s auf unter 2 ms. Der Indexaufbau dauert bei der Migration rund 15 s je
  3 Mio. Zeilen (`AUDIT-HASH-CHAIN-001`, `FK-EXC-20261005-006`).
- **[Scope]** Die globale Kanzleisuche ermittelt Kandidaten über die
  Trigramm-Indizes und lädt nur diese unter Row-Level-Security mit den
  bisherigen Zugriffsfiltern nach. Bisher konnte PostgreSQL die Indizes unter
  RLS nicht nutzen; bei 200.000 Dokumenten sinkt die Antwortzeit von rund 2 s
  auf wenige Millisekunden (`ACCESS-SEARCH-SCOPE-001`, `FK-EXC-20261005-005`).
- **[Scope]** Die Mandantensichtbarkeit (vertraulich, RESTRICTED-Modus) wird in
  Listen, Kalender, Dashboard, Arbeitskorb, Fristenkontrollbuch, Exporten,
  ZIP-Download und globaler Suche als Relationsfilter geprüft statt über
  NOT-IN-Listen aller gesperrten Mandanten (bei 5.000 Mandanten rund 4.800
  Parameter je Abfrage); sichtbare Zeilen bleiben gleich
  (`ACCESS-CLIENT-MODE-001`, `FK-EXC-20261005-004`).
- Vollmacht-, Rechnungs- und StBVV-Formulare wählen keinen Mandanten mehr
  still vor. Ein getippter, aber nicht ausgewählter Mandantenname blockiert
  das Absenden, damit kein Formular ohne den gemeinten Mandanten gespeichert
  wird.
- Fehlende Berechtigung bei Mandantenanlage und Onboarding zeigt eine Meldung
  im Formular statt zur Anmeldung umzuleiten; Validierungsfehler erscheinen im
  Formular statt über `?error=` in der Adresszeile.
- **[Scope]** Sammel-Downloads als ZIP erzeugen ein einziges Audit-Ereignis
  `document.download.bulk` mit allen gelieferten Dokument-IDs statt eines
  `document.download` je Dokument; die Hash-Kette der Kanzlei bleibt dadurch
  nicht mehr für Tausende Statements gesperrt. Vorschauen werden nur noch beim
  Byte-Abruf (`?stream=1`) als `document.preview` protokolliert. Der
  Audit-CSV-Export weist bei Sammel-Downloads Anzahl und Dokument-IDs in der
  neuen Spalte „Details“ aus (`DOC-UPLOAD-JOURNAL-001`,
  `FK-EXC-20261004-007`).
- **[Scope]** Rolling-RFC-3161-Anker werden je Kanzlei höchstens einmal pro
  Minute angefordert; offene Rechnungs- und GwG-Ereignisse der Kanzlei weiterhin sofort.
  Gewöhnliche Einträge sind damit bis zu etwa 60 s nach dem vorigen Anker
  extern verankert statt innerhalb eines Ticks. Überlappende Läufe und
  Worker-Replikate fragen dieselbe Kettenspitze nicht mehr mehrfach bei der
  TSA an: Ein Tenant-Lease mit 30 s Laufzeit ersetzt die Datenbanktransaktion
  während des TSA-Aufrufs, eine erst nach Ablauf eintreffende Antwort wird
  verworfen. Nur TSA-Fehler lösen den Backoff aus, Datenbank- und Poolfehler
  nicht mehr (`AUDIT-RFC3161-ANCHOR-001`).
- **[Scope]** Die tägliche Integritätsprüfung der Audit-Kette rechnet nur noch
  die seit dem letzten Prüf-Checkpoint hinzugekommenen Einträge, Siegel und
  Rolling-Anker nach, in Abschnitten von höchstens 5.000 Einträgen statt in
  einer einzigen 120-Sekunden-Transaktion; TSA-Antworten werden in Blöcken
  geladen. Jeder Lauf prüft den Checkpoint vorher gegen die gespeicherte
  Kette. Mindestens alle sieben Tage und bei jedem manuellen Prüflauf folgt
  eine fortsetzbare Vollprüfung ab Genesis, die den Checkpoint bestätigen
  muss. Änderungen an bereits geprüfter Historie meldet erst die nächste
  Vollprüfung (in der Regel nach acht Tagen, sofort bei manuellem Prüflauf).
  Alarme, Benachrichtigungstexte und Audit-Aktionen bleiben unverändert
  (`AUDIT-VERIFY-ALERT-001`, `AUDIT-HASH-CHAIN-001`).
- **[Scope]** Die tägliche Kettenprüfung und die Prüfung eines
  Wiederherstellungssegments nutzen denselben Kettendurchlauf und dieselbe
  Siegelprüfung statt zweier Kopien. Ergebnisse und Bruchmeldungen bleiben
  unverändert (`AUDIT-HASH-CHAIN-001`, `FK-EXC-20261004-005`).
- Arbeitskorb mit einem gemeinsamen Leerzustand und kurzer Zusammenfassung
  leerer Fälligkeitsgruppen hinter den tatsächlich anstehenden Aufgaben.
  Bei leerem Filterergebnis führt eine direkte Aktion zurück zu allen Einträgen
  derselben Ansicht.
- Mandanten-Assistenten, Rechnungs- und Vollmachtenanlage erklären fehlende
  auswählbare Mandanten und bieten passende nächste Schritte an. Die
  Mandantenaufnahme erscheint nur mit dem bestehenden Recht `CLIENT_CREATE`.
- Einheitliche mobile Abstände, Karten, Feldbreiten und Aktionen für
  Mandantenfelder, Dokumenttypen, Rechnungstypen, Anforderungs-/E-Mail-Vorlagen
  und Tätigkeitsbereiche. Lange Namen und geöffnete Formulare bleiben auf
  schmalen Bildschirmen lesbar.

- Kürzere Navigationstitel und feste Icongrößen verhindern, dass lange
  Beschriftungen Symbole verkleinern oder verschieben. Bisherige Bezeichnungen
  bleiben als Suchbegriffe verfügbar.
- Datenschutz: Die Kanzlei kann jede aktive Option als „Zwingend“ für den
  Abschluss des öffentlichen Onboardings vorgeben, einschließlich Telefon,
  E-Mail und Kanzleiinformationen. Pflichtauswahl wird serverseitig geprüft und
  nie vorausgewählt. Hinweisfassung 4 beschreibt die Vorgabe; Widerrufsrechte,
  historische Nachweise und separate Benachrichtigungseinstellungen bleiben erhalten
  (`DSGVO-CONSENT-SNAPSHOT-001`).

- GwG-Kontrollliste und Smart-Mailbox erhalten die üblichen Seitenabstände,
  responsiven Formularfelder, Karten und Buttons. Das Anlegen eines Postfachs
  ist klar gegliedert; Nachrichten, Anhänge und Zuordnung bleiben getrennt lesbar
  (`GWG-CONTROL-EXPORT-001`, `MAIL-INBOX-001`).
- **[Scope]** Berufliches Profil und interne DATEV-Beraternummer sind zunächst
  schreibgeschützt dargestellt. Erst „Bearbeiten“ öffnet den Entwurf;
  „Abbrechen“ verwirft ihn. Speichern und die bestehende Bestätigung beim Entzug
  einer Qualifikation funktionieren auch gemeinsam. Die eigene Beraternummer
  ist mit führenden Nullen in den Kontodaten sichtbar. Rechte und serverseitige
  Validierungen bleiben unverändert (`ACCESS-STAFF-PERMISSION-001`).
- Die EU-Sanktionsquelle erklärt den Zustand vor dem ersten Abruf. Gespeicherte
  Quellversion, Umfang und Abrufzeitpunkte sowie Fehler werden beschriftet
  dargestellt. Bestehende Screening-Sperren und Prüfentscheidungen bleiben
  unverändert (`GWG-SCREENING-001`).
- Gebührenkalkulation, Mandatsorganisation, Personalfragebogen und
  Mandanten-Assistenten nutzen vorhandene Designklassen für Eingaben,
  Karten, Buttons und Rückmeldungen. Die Beteiligungsgrafik folgt dem hellen
  und dunklen Farbschema; breite Tabellen scrollen innerhalb ihrer Karte.
  Diese Darstellungsänderungen ändern keine fachliche Berechnung, Freigabe,
  Zuordnung oder Archivierung.

- `ERR_PNPM_IGNORED_BUILDS` für `tesseract.js@7.0.0` behoben: Dessen
  `opencollective-postinstall || true` zeigt nur einen Spendenhinweis an und
  wird versionsgebunden ausdrücklich deaktiviert. OCR benötigt diesen Hook
  nicht; unbekannte Installationsskripte bleiben gesperrt.
- Das Quality-Gate installiert mit leerem pnpm-Store und aktivierten,
  ausdrücklich geprüften Installationsskripten. Fehlende `allowBuilds`-Einträge
  fallen dadurch bereits in CI auf. AGENTS.md verlangt denselben frischen
  Linux-Installationsnachweis bei Dependency- und pnpm-Änderungen.
- pnpm in Projekt, Docker-Builds, Host-Setup und Tests von `11.20.0` auf
  `12.4.1` aktualisiert. Das entfallene `confirmModulesPurge` entfernt;
  Corepack lädt die native pnpm-Binary bereits beim Docker-Toolchain-Setup.
  Das Lockfile erhält die von pnpm 12 benötigten Paketmanager-Metadaten;
  der Anwendungsteil und die Supply-Chain-Schutzregeln bleiben unverändert.
- Der technische Umsetzungshinweis zu `ACCESS-TENANT-RLS-001` dokumentiert
  die Änderungen am referenzierten Supply-Chain-Guard. Die bestehenden
  SimpleWebAuthn-Patchprüfungen und fachlichen Zugriffsregeln bleiben gleich.

- **[Scope]** Audit-Verifikation unterdrückt neue Kettenfehler nicht mehr über
  alte Recovery-Checkpoints; BWA-Projektionen verwenden nur Jahre vor dem
  Zieljahr; stornierte, nie versandte Rechnungen bleiben im Portal unsichtbar.
- Staff-Suche, Expansion-Hubs und Navigation beachten Modulmodi, Featureflags,
  Einzelrechte und Mandantenzugriff je Quelle. Optimistische „Mein Tag“-Aktionen
  rollen bei Serverfehlern auf den bestätigten Zustand zurück.

- Der Integrationsabschluss zerlegt übergroße GwG-, Subsumtions- und
  Administrationskomponenten sowie reine Action-Datenabbildungen, ohne
  Fachentscheidungen, Sperrreihenfolge oder Auditinhalt zu ändern. Die
  Komplexitäts- und React-Compiler-Baselines werden für tatsächlich beseitigte
  Warnungen abgesenkt, nicht für neue Schulden erweitert. Die Abgrenzung ist
  unter `FK-EXC-20260830-012` dokumentiert.
- Lokale A11Y-Browserprüfungen können vorhandene Redis-Warteschlangen und
  MailHog-Nachrichten erhalten. Der Portal-Testlogin wartet dabei auf einen
  neuen Magic-Link zur aktuellen Anfrage; Authentisierung und Assertions
  bleiben vollständig aktiv. Lokale Diagnoseartefakte unter `.codex-run/`
  bleiben außerhalb von Git sowie Format- und Lint-Prüfung.
- Die gemeinsame Staff-/Portal-Shell besitzt Skip-Links, fokussierbare
  Hauptinhalte und semantisch isolierte mobile Navigation mit Zustand,
  Fokusfalle, Escape und Fokus-Rückgabe. Die globale Suche bildet nun ein
  semantisches Combobox-/Listbox-Muster mit Tastatursteuerung und
  Live-Trefferstatus ab; Dialoge benennen ihren Inhalt, isolieren den
  Hintergrund und führen den Fokus auch in leeren oder eingabebasierten
  Varianten sicher.
- Programmatische Formularbeschriftungen, Gruppenlegenden, Hilfetextbezüge und
  angesagte Fehler-/Erfolgsmeldungen wurden über Staff-, Portal-, GwG-,
  Datenschutz-, Kalender-, Workflow-, Bescheid-, Rechnungs- und
  Administrationsoberflächen vereinheitlicht. Die zuvor 98 vom neuen
  A11Y-Lint erkannten Labelverstöße wurden vollständig abgebaut.
- Wissensdatenbank- und Subsumtionseditoren weisen ihre Werkzeugleisten,
  Formatierungszustände, Modusumschalter und Uploadmeldungen für Tastatur und
  Screenreader aus. Pfeil-, Home- und End-Tasten navigieren innerhalb der
  Toolbars.
- Whitelabel-Akzentfarben erhalten automatisch eine kontrastgerechte schwarze
  oder weiße Inhaltsfarbe sowie einen auf hellen und dunklen Flächen geprüften
  Fokusfarbton. Wortmarken und farbiger Brand-Text erhalten zusätzlich eigene
  AA-konforme Vordergrundfarben für Light und Dark Mode. Zentrale und direkte
  Brand-Flächen verwenden diese Tokens; die Branding-Vorschau erklärt die
  konkrete Kontrastentscheidung. Muted- und bisherige
  Disabled-Informationstexte erreichen nun auch auf vertieften Flächen den
  normalen Textkontrast.
- Durch den verbreiterten Axe-Routensatz wurden weitere Bedienbarrieren
  beseitigt: Staff-Filter und der persönliche Portal-Kalenderlink besitzen
  zugängliche Namen, Monats- und Zurück-Navigationen sind für Screenreader
  benannt, scrollbare Dashboardlisten sind per Tastatur erreichbar und die
  Rollen-/Berechtigungs-Chips der Benutzerverwaltung erfüllen die
  WCAG-2.2-Zielgröße von 24 CSS-Pixeln.
- Der Mitarbeiter-Login verwendet jetzt das hinterlegte Kanzlei-Logo
  beziehungsweise den Kanzleinamen und zeigt TaxTronik nicht mehr als sichtbare
  Login-Wortmarke. Auch die herunterladbare TOTP-Backup-Datei ist neutral
  benannt.
- Der Editor für neue Subsumtionen nutzt analog zur Wissensdatenbank eine
  zusammenhängende, seitenfüllende Karte mit großer formatierter Schreibfläche,
  hervorgehobenem Titelfeld sowie gebündelten Import- und Analyseaktionen. Im
  Review bleibt die Formatierleiste dauerhaft sichtbar; die zusätzliche
  schwebende Leiste lässt sich direkt am Editor umschalten und ihr Kanzlei-
  Standard wird unter den Moduleinstellungen festgelegt. Dokument und
  Markierungspanel nutzen die verfügbare Breite besser aus.
- Kanzleiinterne Notizen in Anforderungen verwenden kontrastreiche semantische
  Flächen und Trennlinien, damit Text, Metadaten und Eingabe im Dark Mode klar
  lesbar bleiben. **[Scope]** Die fachliche Kanaltrennung nach
  `REQ-INTERNAL-COMMENT-001` bleibt unverändert.
- Die Tätigkeitszuordnung in der Benutzerverwaltung öffnet nun als fokussierter,
  scrollbar begrenzter Dialog und wird nicht mehr von der Benutzerliste
  abgeschnitten.
- Der eigenständige Status-Maschinen-Builder wurde entfernt. Da seine
  Definitionen nie an Mandanten, GwG-Prüfungen oder andere Ressourcen
  angebunden waren, entfallen die ungenutzte Administrationsoberfläche und
  die drei ausschließlich dafür vorgehaltenen Datenbanktabellen gemeinsam.
- Queue-Namen, Jobverträge, Wiederholungspläne und Health-Metadaten stammen
  jetzt aus einer gemeinsamen, runtime-leichten Definition. Die Web-App nutzt
  dafür eine geteilte Redis-Verbindung und wiederverwendete Queue-Instanzen.
- Dokument-Download und -Vorschau für Staff und Portal teilen sich nun einen
  geprüften Auslieferungsbaustein; die jeweiligen Freigabe-, Zugriffs-, Audit-
  und MIME-Regeln bleiben an den dünnen Routen explizit sichtbar. Wiederholte
  `tenant_setting`-Lese-, Schreib- und Löschsequenzen wurden ebenfalls zentral
  gekapselt.
- Native Browserdialoge und verstreute Portal-Modals wurden auf die gemeinsame
  Dialog-Infrastruktur mit Fokusfalle, Escape-/Backdrop-Verhalten und sicherer
  Formularbestätigung konsolidiert.
- Kategorien der Wissensdatenbank werden über „Kategorie anlegen“ direkt in
  der Kategorienleiste erfasst; der Seitenwechsel zum separaten Formular
  entfällt. Anlage und Bearbeitung von Wissensartikeln nutzen nahezu die volle
  verfügbare Seitenbreite, und die Artikeldetailseite zeigt vorhandene Anhänge
  zusätzlich als übersichtliche Downloadliste.
- Die Inline-Anlage einer Wissenskategorie ist auf eine einzige kompakte Zeile
  reduziert. Der Artikeldesigner startet nun als direkt formatierbarer
  WYSIWYG-Markdown-Editor; die bisherige Markdown-Eingabe ist als separate
  Quellansicht erreichbar. Überschriftsebenen, Schriftgröße, Text- und
  Markerfarbe, Unterstreichung, Durchstreichung, Listen, Zitate, Code und Links
  lassen sich unmittelbar über die Werkzeugleiste gestalten. Farb- und
  Größenangaben werden als eng begrenztes, serverseitig bereinigtes
  Inline-Markup im Markdown erhalten.
- Wissensartikel zeigen ihren Verfasser und das ursprüngliche Erstellungsdatum
  direkt in der Hauptliste, in Suchergebnissen und in der Artikelansicht an.
- Die GwG-Prüfungsseite beginnt mit dem Prüfverlauf. Stammdaten einschließlich
  der gesetzlichen Vertretung stehen vor der Mandanteneinladung; danach folgen
  „Personen“ (vormals „Identitätsnachweise“) und die Rechtsträger- und
  Registernachweise. Personen werden untereinander in voller Spaltenbreite als
  Expandables dargestellt und über „Neue Person erfassen“ ergänzt.
- Gesetzliche Vertreter werden nicht mehr über freie Namenstexte gepflegt,
  sondern aus vollständig erfassten Personen ausgewählt. Änderungen an
  gemeinsam genutzten Personendaten werden bei Doppelrollen atomar
  synchronisiert; beim Hinzufügen oder Entfernen der Rolle „Wirtschaftlich
  berechtigt“ bleiben die allgemeinen Angaben erhalten. Unvollständige
  allgemeine Angaben eines Vertreters sperren die abschließende Verifikation.
- Die Bereiche „Allgemeine Angaben“ und „Rolle(n)“ sind durch eigene Icons
  hervorgehoben; der bestehende Ausweisbereich behält sein Ausweissymbol.
- Der automatische Abgleich parallel geänderter allgemeiner GwG-Personendaten
  erfordert keinen manuellen Seitenreload mehr; der verbleibende Prüfhinweis
  lässt sich über ein X schließen.
- Die Anteilsangabe beim Ergänzen der Rolle „Wirtschaftlich berechtigt“ nutzt
  kontrastreiche semantische Oberflächen und Texte und bleibt damit auch im
  Dark Mode klar lesbar.
- Bei einer ausdrücklich über stabile IDs verknüpften Doppelrolle aus
  gesetzlicher Vertretung und wirtschaftlicher Berechtigung erkennt das
  GwG-Freigabegate den bereits bestätigten Owner-Ausweis nun zugleich als
  Vertreternachweis an. Eine bloße Namensgleichheit genügt weiterhin nicht.
  Betroffen sind `GWG-BENEFICIAL-OWNERS-001`,
  `GWG-IDENTIFICATION-EVIDENCE-001` und
  `GWG-REPRESENTATIVE-AUTHORITY-001`.
- Registernachweise starten eingeklappt. Das jeweilige Ersatzformular öffnet
  sich nur über den Button „Nachweis ersetzen“ und ist fest an den aufgeklappten
  Nachweistyp gebunden, sodass etwa ein Handelsregisterauszug nicht mehr als
  Transparenzregister-Nachweis hochgeladen werden kann.
- Für eine Person wird genau ein aktuelles Ausweis-Set mit höchstens zwei
  Dateien (Vorder- und Rückseite) ausgewertet. „Ausweis ersetzen“ macht ein
  neues Set zum aktuellen Nachweis; ältere Sets erscheinen nur unter
  „Alte Ausweise“. Änderungen an Identitätsdaten heben eine frühere
  Identitätsbestätigung und Risikoprüfung auf. Betroffen sind die Regeln
  `GWG-BENEFICIAL-OWNERS-001`, `GWG-REPRESENTATIVE-AUTHORITY-001` und
  `GWG-IDENTIFICATION-EVIDENCE-001`.
- **[Scope]** Die ungetaggten Sammelstände `7318ee1d` und `b5bfb8d4`
  enthalten umfangreiche fachliche, Berechtigungs-, Mandantentrennungs-,
  Formular-, Fristen-, GwG-, Rechnungs-, Archiv- und
  Nachweiskorrekturen. Sie sind auf `main`, aber noch keinem Release
  zugeordnet. Vor dem nächsten Tag sind die Release-Notes gegen diese Commits
  fachlich zu vervollständigen; dieser Sammelhinweis ist kein Ersatz dafür.
- Die PS-880-Gap-Analyse grenzt Release- und Source-Kanal, interne
  Statusbewertungen, offene Action-Level-Tests, zeitlich begrenzte
  CI-Artefakte und fehlende Fachfreigaben nun ausdrücklich ab. Vorlagen gelten
  nicht länger als bereits erbrachte Nachweise.
- Tax-CMS: Kontrollen und Risiken weisen auf einen verstrichenen Turnus hin, Kontrollen zusätzlich
  auf einen unvollständig dokumentierten Plan (TCMS-DIENST-001).
- Tax-CMS: Beim Speichern eines Beschreibungsabschnitts und der Würdigungsangaben einer Feststellung
  sendet die kanzleikonsole den angezeigten Stand mit; das Tax-CMS vergleicht ihn unter seiner
  Sperre. Das bisherige Nachlesen vor dem Speichern und sein Zeitfenster entfallen
  (TCMS-DIENST-001).
- Tax-CMS: Das Land einer betroffenen Erklärung wird als Ländercode aus einer Liste gewählt; früher
  ausgeschrieben gespeicherte Länder bleiben sichtbar (TCMS-DIENST-001).
- Tax-CMS: Schließen und Ersetzen einer Nachkontrolle folgen den Kennzeichen des Dienstes; ein
  Nachtrag ist verlinkt, eine überholte Nachkontrolle gekennzeichnet (TCMS-DIENST-001).
- Finanzbuchführung: Passt ein Schritt nicht zum Bearbeitungsstand, nennt die Oberfläche die Ursache
  und den nächsten Schritt statt einer Aufzählung möglicher Gründe, beim Festschreiben auch die
  betroffenen Buchungen (FIBU-DIENST-001).
- AfA buchen: AfA-Konto und Anlagekonto sind mit den Konten vorbelegt, die fibu am Anlagegut nennt.
  Der AfA-Plan zeigt je Monat, ob die Buchung im Entwurf, in Prüfung oder festgeschrieben ist, mit
  Link zum Stapel (FIBU-DIENST-001).
- Anlagegüter: Die Seite nennt abweichende Anlagekonten älterer Buchungen, die Zeiträume einer
  nötigen Berichtigung und nach dem Löschen, ob das Anlagegut entfernt oder stillgelegt ist
  (FIBU-DIENST-001).
- Prüferansicht: Bei Belegen steht, woher der Betrag stammt oder warum er fehlt; Steuerschlüssel
  stehen in Worten (FIBU-AKTEUR-001).
- Prüfungsfälle nennen die Zahl der gelesenen Datensätze je Bestand und die Steuerwirkung der
  offenen Hinweise getrennt von den erledigten (FIBU-DIENST-001).
- Anlagegut ändern: Sperren vorhandene Buchungen die Änderung, sagt die Meldung, dass nur der
  Wechsel in den oder aus dem Sammelposten betroffen ist (FIBU-DIENST-001).

### Behoben

- Nach „Zurück“ oder Neuladen zeigen Formulare den gespeicherten Stand; ungespeicherte Eingaben sind
  dann verworfen, auch beim Anlegen neuer Einträge. Bisher setzte Chromium frühere Eingaben in die neu
  geladene Seite ein. In der GwG-Prüfung löschte ein altes „kein Registereintrag“ so eine inzwischen
  erfasste Registernummer, am DSGVO-Antrag und bei Eigen- und Bewirtungsbelegen überschrieb eine alte
  Angabe die neuere, und Bestätigungen standen an einem Prüfstand, Paket oder einer Fassung, die niemand
  geprüft hatte (GWG-RISK-REVIEW-001, GWG-IDENTIFICATION-EVIDENCE-001, CLIENT-OFFBOARDING-001,
  CLIENT-ASSISTANCE-001, DSGVO-REQUEST-EVIDENCE-001, DSGVO-CONSENT-SNAPSHOT-001;
  [Prüfbericht](docs/reviews/2026-12-30-bedienproben-umbau.md)).
- **[Scope]** Eine bestehende Freigabe von Dokument oder Steuererklärung behält Zeit und Person, wenn
  jemand sie noch einmal freigibt, auch in einer Sammelfreigabe. Bisher ersetzte der zweite Aufruf
  beides (DOC-PORTAL-SHARING-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md#nachtrag-vom-30-dezember-2026)).
- Doppelklick oder zweiter Tab: Aus einer Telefonnotiz entsteht keine zweite Wiedervorlage und kein
  zweiter Protokolleintrag. Bei Telefonnotizen, Pendelordnern, Kenntnisnahme und Abwesenheit bleiben
  Zeit und Person des ersten Aufrufs (REMINDER-TICKET-001, ACCESS-INTERNAL-DOCUMENT-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- Urlaub: Entscheiden zwei Personen gleichzeitig verschieden über einen Antrag, erhält die zweite eine
  Meldung statt eines Erfolgs (ABSENCE-CALENDAR-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md#nachtrag-vom-30-dezember-2026)).
- Pendelordner, Anlieferungen, Urlaub und Abwesenheit: Eine abgelehnte Angabe ist am Feld
  gekennzeichnet. Ein Ende vor dem Beginn steht am Enddatum, eine Bezeichnung nur aus Leerzeichen
  wird abgelehnt (ABSENCE-CALENDAR-001, TAX-CONTROL-STATUS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- **[Scope]** Rechnungen: Versand, Freigabe und das Stornieren eines Entwurfs brechen mit Hinweis auf die
  Leitung ab, wenn die Person den Beleg nicht sehen darf. Bisher galt er als freigegeben. Ein Beleg ohne
  gespeicherte Fassung wird gemeldet statt still ersetzt (INV-PORTAL-SHARING-001, INV-ARCHIVE-EINVOICE-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** Die GwG-Vernichtung bleibt nicht mehr hängen, wenn ein Beleg vorher Nachweis in einem
  anderen Vorgang war; ein hängender Beleg lässt sich durch erneutes Bestätigen abschließen. Für Belege,
  die an fibu gebunden waren, hält sie vorsorglich zehn Jahre Steuerfrist ein; über die Anwendung
  entsteht dieser Fall nicht
  (GWG-RETENTION-DESTRUCTION-001, FIBU-NACHWEIS-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Ausgaben des Belegassistenten bekommen die Aufbewahrungsklasse, die zu ihrem Vorgang
  gehört (CLIENT-ASSISTANCE-001, DOC-RETENTION-CLASS-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Ohne abgeschlossene GwG-Prüfung weist die Kanzlei einen Upload vor dem Speichern ab und nennt
  die ausstehende Prüfung (409). Bisher endete er mit „später erneut versuchen“ (500), und die Datei lag
  schon im Speicher. Ebenso Steuererklärung mit PDF, Fremdrechnung, Vollmacht mit PDF, Nachweis des Tax-CMS
  und „Buchhaltung einrichten“ (GWG-ACTIVATION-GATE-001;
  [Prüfbericht](docs/reviews/2026-12-31-erstinstallation-nacharbeit.md)).
- **[Scope]** Solange die Datenschutzangaben der Kanzlei fehlen, geht keine Einladung zur GwG-Selbstauskunft
  hinaus; GwG-Prüfung und Mandatsanlage verweisen auf Administration → Datenschutz. Bisher stand der Mandant
  nach dem Öffnen des Links vor einem gesperrten Formular (GWG-SELF-ONBOARDING-001;
  [Prüfbericht](docs/reviews/2026-12-31-erstinstallation-nacharbeit.md)).
- Läuft die GwG-Prüfung eines Mandanten ab, während jemand für ihn ein Dokument, eine Rechnung oder
  eine Anforderung anlegt, geht die Anlage nicht mehr daran vorbei: Sie ist vorher fertig oder wird
  abgewiesen (GWG-ACTIVATION-GATE-001).
- Eine abgewiesene GwG-Entscheidung meldet die Portalkontakte des Mandanten nicht mehr ab
  (GWG-RISK-REVIEW-001). Der Widerruf einer GwG-Einladung, die es nicht gibt, wird gemeldet, statt ohne
  Hinweis nichts zu tun (GWG-SELF-ONBOARDING-001).
- **[Scope]** Geänderte Fälligkeiten und Bearbeiter von Workflow-Schritten sowie angelegte und
  gelöschte Prompt-Vorlagen stehen im Audit-Protokoll. Ein abgebrochener Workflow nennt dort seinen
  tatsächlichen vorherigen Status (AUDIT-HASH-CHAIN-001; [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- Fristen: Speichert während des Tagesabschlusses jemand anderes etwas, meldet die Seite das, statt
  „bereits dokumentiert“ zu behaupten. Tagesabschluss und Export gelingen auch bei mehr als 32.600
  Fristen (TAX-CONTROL-STATUS-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- Ein Steuertermin blieb überfällig, wenn eine versehentliche Umstellung der Fristregel erst nach
  mehr als 50 weiteren Änderungen zurückgenommen wurde (TAX-DEADLINE-AUTOREQUEST-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- Anforderungen: Öffnet die Kanzlei eine Anforderung wieder, meldet sich die neue Antwort des Mandanten
  auch dann, wenn der Hinweis zur ersten noch ungelesen ist (REQ-LIFECYCLE-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- Workflow-Schritte: Der Ausgang von Mail und n8n-Auftrag wird auch dann richtig vermerkt, wenn der
  Zugriff auf den Mandanten währenddessen entfällt. Dasselbe gilt für Recherchen und Nachweise im
  Tax-CMS und Ergebnisse von ELSTER (WORKFLOW-LIFECYCLE-001, RISK-EXTERNAL-ANONYMIZATION-001,
  TCMS-NACHWEIS-001, FIBU-ELSTER-USTVA-001).
- Workflow-Abhängigkeiten: Fehlende Schritte und nicht mehr bestehende Verbindungen haben eigene
  Meldungen. Hält ein Schritt eines gesperrten Mandanten das Jahr eines Vorgangs fest, sagt die Meldung
  das und verweist an Partner oder Admin. Bisher verlangte sie, Verbindungen zu entfernen, die die Seite
  nicht zeigt (WORKFLOW-DEPENDENCY-001).
- Mandatsstruktur: Fehlt der Zugriff auf einen verknüpften Mandanten, sagt die Meldung das, statt eine
  falsche Prüfsumme zu melden (MANDATE-STRUCTURE-001).
- **[Scope]** Dialoge, die höher sind als das Fenster, lassen sich rollen. „+n weitere“ in Kalender und
  Steuerterminen ragte an vollen Tagen oben und unten hinaus, Einträge dort waren mit der Maus nicht
  erreichbar.
- Suche: Personen mit wenigen Mandanten finden bei häufigen Begriffen auch Treffer, die bisher hinter
  den ersten 1.000 der Kanzlei lagen (ACCESS-SEARCH-SCOPE-001).
- E-Mail-Eingang: Die Liste öffnet bei 20.000 Nachrichten in 0,2 statt 8 bis 11 Sekunden
  (MAIL-INBOX-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- Kalender-Abo, ELSTER-Protokoll, Prüferkonten und die Kontakte im Tax-CMS endeten ohne Hinweis nach
  einer festen Zahl von Einträgen. Kontakte darüber hinaus erschienen als „ohne Portalzugang“. Alle
  vier sind jetzt vollständig (APPT-CLIENT-VISIBILITY-001, FIBU-ELSTER-USTVA-001, FIBU-AKTEUR-001,
  TCMS-AKTEUR-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- Rechnungsexport: Bei mehr als 10.000 Rechnungen ist die Auswahl jetzt eindeutig sortiert
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- Portal: Die Anmeldung über den Link gelingt auch, solange die Skripte der Seite noch laden oder
  abgeschaltet sind; bisher endete sie mit 500 ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- Portal, Nachrichten: Anlagen im gemeinsamen Verlauf laden alle aktiven Kontakte des Mandanten, nicht
  nur die Person, die sie gesendet hat. Nach Entzug der Freigabe steht dort kein Link mehr, der ins
  Leere führt (PORTAL-INBOX-SUBMISSION-001, DOC-PORTAL-SHARING-001).
- Beim Löschen eines Dokuments werden auch Verweise aus nicht zugeordneten Rechercheergebnissen gelöst.
- Das DSGVO-Auskunftspaket eines Kontakts entsteht auch, wenn ein Protokolleintrag keine gültige
  Dokumentkennung nennt. Bisher scheiterte es dann dauerhaft (DSGVO-CONTACT-EXPORT-001, ungeprüfter
  Entwurf; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- Der Import einer DATEV-BWA hält den Webprozess nicht mehr sekundenlang an. Werte und bisherige
  Meldungen bleiben gleich; neu sind Meldungen für zu umfangreiche Dateien und für gleichzeitige Importe
  (BWA-IMPORT-MAPPING-001).
- Mandanten melden im Portal ein Ereignis an das Tax-CMS auch ohne Anlage. Bisher endete das mit
  „Eine Datei ist leer.“, gesendet wurde nichts.
- Tax-CMS: Viele abgelaufene Portal-Meldungen verdrängten offene aus der Liste. Entfernte frühere
  Durchführungen haben keinen Link mehr ins Leere, Abschnitte nur aus unsichtbaren Zeichen gelten als
  leer, und Links mit Anker behalten den gewählten Stichtag (TCMS-NACHWEIS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-4.md)).
- fibu nimmt Zeitstempel mit SHA-384 und SHA-512 an. Der Prüfer dort war eine veraltete Kopie (fibu
  `FIBU-AUDIT-TRAIL-001`, ungeprüfter Entwurf; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- `./taxtronik doctor --fix` ändert die `.env` nicht mehr, während Deploy, Update, Rollback, Restore
  oder eine Sicherung läuft, sondern bricht nach drei Sekunden mit einem Hinweis ab. Bisher konnte es
  dabei die Version eines laufenden Rollbacks überschreiben.
- **[Scope]** `./taxtronik backup-full` prüft `age`, Empfänger und ob beide Manifest-Schlüssel
  zusammengehören, bevor es Dienste anhält. Bisher stand die Kanzlei für die ganze Sicherung, die am
  fehlenden Schlüssel scheiterte ([Prüfbericht](docs/reviews/2026-12-31-erstinstallation-traefik.md)).
- `doctor`, `deploy` und `backup-full` melden laufende Dienste nicht mehr als verwaist und raten nicht mehr
  zu `--remove-orphans`.
- `deploy` ohne `.env` und ohne Terminal verweist auf `./taxtronik config` statt auf einen Wechsel des Kanals,
  und der Stand des fibu-Lesedienstes steht einmal je Lauf statt bei jedem Compose-Aufruf.
- `./taxtronik backup-full` lässt nach Strg+C den Objektspeicher nicht mehr ausgeschaltet zurück, wenn
  der Abbruch in dessen Anhalten fällt. Nach einem Abbruch, während Docker die Infrastruktur neu
  erzeugt, laufen die nächsten Befehle wieder durch
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- DATEV-Belegexport: Stockt der Objektspeicher, stehen vorhandene Belege nicht mehr als `FEHLT` im
  Archiv. Der Export wartet bis zu zwei Minuten und bricht dann ab; das Protokoll hält den Abbruch und
  die Zahl der gelieferten Belege fest. `FEHLT` heißt nur noch, dass ein Beleg nicht da oder beschädigt
  ist (DOC-VERSION-IMMUTABILITY-001, DOC-UPLOAD-JOURNAL-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-31-belegexport-bei-gestoertem-speicher.md)).
- Workflow-Abhängigkeiten: Verbindungen zu anonymisierten Mandanten lassen sich entfernen, das Jahr des
  anderen Vorgangs ist danach wieder änderbar. Vorgang, Schritt und Ansprechpartner zu ihnen erscheinen
  nirgends mehr, auch nicht in Hinweisen (WORKFLOW-DEPENDENCY-001;
  [Prüfbericht](docs/reviews/2026-12-30-belegexport-und-anonymisierte-verbindungen.md)).
- Betriebs-CLI: Eine `.env` mit Windows-Zeilenenden wird überall gleich gelesen, und gleichzeitige
  Aufrufe überschreiben sich keine Werte mehr
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- `./taxtronik rollback` auf `v0.2.1` scheitert nicht mehr an fehlenden Prüfdateien. Nötig bleiben die
  Handgriffe aus [Disaster Recovery, Abschnitt 9.4](docs/operations/disaster-recovery.md#94-zurück-auf-v021)
  und der Dump, den das Update vor seinen Migrationen angelegt hat, nicht der neueste
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md)).
- Verwaltetes Traefik läuft auch, wenn der Betreiber nicht als root arbeitet. Bisher konnte es seine
  Routendatei dann nicht lesen ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)).
- taxone („Mein Betrieb“): Kern und Oberfläche sind auf dem Stand von taxone `c7e6848`, der Kern ist
  gleich mit dem in fibu (NP-23 bis NP-29,
  [Prüfbericht](docs/reviews/2026-12-27-taxone-uebernahme.md); FIBU-PORTAL-001, FIBU-AKTEUR-001).
  - Scheitert eine Antwort auf dem Belegstapel, steht die Frage mit allen Eingaben wieder da.
  - Ohne Antwort vom Server und bei abgelaufener Anmeldung lädt keine Ansicht im Portal mehr neu.
    Meldung, Ergebnis und Eingaben bleiben stehen, auch wenn die Person sich auf einem anderen Gerät
    abgemeldet hat.
  - Zeilen, Namen und Sätze brechen auf schmalen Bildschirmen um, statt abgeschnitten zu werden. Die
    Bereichsleiste führt zusätzlich „Fragen“ und „Hilfe“.
- CI: Typecheck von `db` und Worker läuft nicht mehr in die Speichergrenze von Node. Der
  Secret-Scan hält Regelkennungen des Fachkatalogs in Kommentaren nicht mehr für Schlüssel. Zwei
  Ops-Tests und der Test der Herstellerabfrage laufen auch auf Ubuntu 22.04.
- CI-Tests: Zwei Tests hingen vom Tempo des Rechners ab; das Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-ci-lauf-1831)).
  Der E2E-Test zum Betrieb am Bankkonto wechselt die Seite erst nach dem Speichern. Der Test zum
  abgelaufenen Zeitstempel-Lease setzt den Ablauf selbst statt 300 ms abzuwarten
  (AUDIT-RFC3161-ANCHOR-001).
- CI-Tests: 14 weitere Testdateien scheitern auf langsamen Rechnern nicht mehr an kurzen festen
  Zeiten; das Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-weitere-zeitabhängige-tests)).
  Sie warten auf das tatsächliche Ereignis, setzen den Zustand selbst oder haben eine längere Frist.
  Der E2E-Test zur Terminanfrage im Portal erkennt jetzt, wenn nichts gespeichert wurde, und der Test
  des fibu-Clients, wenn dieser eine Anfrage nach 404, 500 oder 502 zu Unrecht wiederholt.
- DB-Tests: Elf Testdateien bemerken auch auf langsamen Rechnern, wenn ein Vorgang nicht wie
  vorgesehen auf eine Sperre oder einen anderen Lauf wartet. Bisher nahmen sie das nach einer festen
  Zeit an. Der Test zur Kanzleisuche zählt Datenbankzugriffe statt Sekunden. Das Produktverhalten
  bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-sperrtests-und-kanzleisuche)).
- CI: Der E2E-Job startet SeaweedFS mit derselben Volume-Grenze wie die Produktion. Bisher hing sie
  vom freien Plattenplatz des Runners ab; reichte er nicht, scheiterten Uploads mit HTTP 500
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-sperrtests-und-kanzleisuche)).
- Tests: Zwölf Teststellen übersahen Fehler oder scheiterten auf langsamen Rechnern zu Unrecht; das
  Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-die-zwölf-offenen-teststellen)).
  Betroffen sind die Laufzeitsperre und der Restore der Finanzbuchführung, der TCMS-Client, der
  Passwort-Hash und die Mandantenauswahl. Die E2E-Tests prüfen jetzt die Suche mit Treffern und mit
  Markup im Mandantennamen, dazu Rechnungen in beiden Betriebsarten.
- Tests: 22 weitere Testdateien warten auf das tatsächliche Ereignis statt auf eine feste Zeit oder
  haben eine längere Frist, darunter 15 Sperrtests der Datenbank; das Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-26-dezember-2026-gleichartige-stellen-in-weiteren-tests)).
  In zehn Dateien dürfen die Transaktionen der Sperrtests länger offen bleiben.
- CI: Der Test zum TCMS-Restore mit beschädigter Datenbank scheitert nicht mehr, wenn PostgreSQL die
  Testtabelle im selben Moment aufräumt; das Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-26-ci-fehler.md#nachtrag-vom-27-dezember-2026-ci-lauf-1843)).
- CI: Die Datenbanktests des Jobs „Migrations, RLS, Drift“ warten nicht mehr auf die Platte des
  Runners. Ist sie ausgelastet, können Tests mit vielen kleinen Transaktionen sonst an ihrer
  Zeitgrenze scheitern. Das Produktverhalten bleibt gleich ([Prüfbericht](docs/reviews/2026-12-27-ci-lauf-1859.md)).
- CI: „Quality“ und „Release Images“ laufen nacheinander statt gleichzeitig. Bisher fand derselbe Job
  eines zweiten Laufs seinen Port auf dem Runner belegt und scheiterte vor dem ersten Schritt. Ein
  neuer Push bricht den älteren Lauf desselben Zweigs nicht mehr ab. Reste eines abgebrochenen Laufs
  vom fibu-Dienst entfernt der nächste Lauf selbst ([Prüfbericht](docs/reviews/2026-12-27-ci-portkonflikt.md)).
- Finanzbuchführung: Vermerkt die Kanzlei einen abgelehnten Beleg als erledigt, geht er nicht mehr
  an die Finanzbuchführung, auch wenn noch eine Wiederholung aussteht oder das Nachreichen gerade
  läuft. Bisher konnte er danach trotzdem übergeben und das Dokument wieder gesperrt werden
  (FIBU-NACHWEIS-001).
- Finanzbuchführung: „Eingereicht“ nennt bei nicht übergebenen Belegen und Hinweisen zu
  Kontoauszügen den Tag des Hochladens statt den der letzten Wiederholung; beide Listen und die
  Meldungen im Portal sind danach geordnet (FIBU-NACHWEIS-001).
- Mails an Mandanten gehen nicht mehr hinaus, wenn der Termin begonnen hat oder die GwG-Einladung
  beziehungsweise der Bestätigungscode abgelaufen ist, während der Worker noch frühere Mails
  versendet. Bisher zählte die Uhrzeit des Laufbeginns, sodass bei langsamem Mailserver überholte
  Mails versendet wurden (MAIL-OUTBOX-001).
- Läuft ein Ausweis ab, dessen Vorder- und Rückseite als zwei Dateien vorliegen, erhält der Mandant
  nur noch eine Anforderung und die Kanzlei je Person nur noch einen Hinweis statt zwei. Das gilt
  auch, wenn eine frühere Anforderung wieder geöffnet wird. Bereits doppelt angelegte offene
  Anforderungen bleiben bestehen und sind von der Kanzlei zu schließen
  (GWG-REVERIFICATION-VALIDITY-001, GWG-IDENTIFICATION-EVIDENCE-001).
- Buchungswerkbank: Nach dem Zurückstellen einer Transaktion und in einem anfangs leeren Stapel
  bleibt die Maske bei der gezeigten Transaktion. Eingaben gehen nicht mehr ohne Rückfrage verloren,
  wenn sie inzwischen gebucht wurde (FIBU-DIENST-001).
- Belegsuche der Buchungswerkbank: „Weiter“ und „Zurück“ blättern in der angezeigten Suche, auch
  wenn Suchtext oder Datum inzwischen geändert sind. Vorher erschien dann zu Unrecht „Keine Belege
  gefunden“ (FIBU-DIENST-001).
- Neuer Buchungsstapel: Der Hinweis auf einen schon festgeschriebenen Zeitraum und die Bezeichnung
  „Nachtrag“ erscheinen auch bei gefilterter oder geblätterter Stapelliste (FIBU-DIENST-001,
  FIBU-UNIT-001).
- **[Scope]** Prüferansicht: Ausgangsrechnungen aus der Finanzbuchführung zeigen ihren Titel und
  lassen sich herunterladen; bisher stand dort „Datei in der Konsole nicht abrufbar“
  (FIBU-NACHWEIS-001).
- Belegtitel der Finanzbuchführung: Ein Dokument, das dem angemeldeten Konto verborgen ist, lässt
  die Anzeige der übrigen Titel nicht mehr scheitern (FIBU-NACHWEIS-001).
- Titelsuche der Belege: Die Spalte heißt „Übernommen“, weil sie den Tag der Übernahme in die
  Konsole nennt, und „Zuordnung ansehen“ führt auch bei einer Übernahme nach Mitternacht oder nach
  einem Ausfall in eine Liste, die den Beleg enthält (FIBU-DIENST-001).
- **[Scope]** Wissensdatenbank: Beim Bearbeiten eines Artikels wird eine Kategorie, die nicht zur
  eigenen Kanzlei gehört, wie beim Anlegen mit „Kategorie nicht in diesem Tenant.“ abgewiesen. Zuvor
  wurde sie gespeichert.
- **[Scope]** StBVV-Rechner: Auslagen lassen sich auch einer Angelegenheit zuordnen, deren
  Bezeichnung mehrfache Leerzeichen enthält. Schreibweisen, die sich nur in Leerzeichen
  unterscheiden, gelten als dieselbe Angelegenheit, auch für Doppelprüfung, Abgeltung, Anrechnung
  und Postpauschale (STBVV-CALCULATION-001).
- Nach einem `./taxtronik update` oder `deploy` mit verwaltetem fibu blockiert das im Hintergrund
  laufende Aufräumen von git den nächsten Lauf nicht mehr. Bisher endete er sofort mit „Ein anderer
  fibu-Vorgang laeuft“, obwohl kein Betriebslauf mehr aktiv war.
- **[Scope]** `./taxtronik backup-full` schließt auch ohne root ab (Benutzer in der Gruppe
  `docker`). Bisher ließen sich die exportierten Kanzleidateien nicht löschen: Das Backup blieb ohne
  Signatur und Offsite-Upload, die Dateien lagen unverschlüsselt auf dem Server, und jeder weitere
  Lauf brach ab. Vorhandene Reste entfernt der nächste Lauf; Exporte aus `backup-files` gehören
  jetzt dem aufrufenden Benutzer.
- **[Scope]** `./taxtronik backup-offsite` nimmt Verzeichnisse mit abschließendem Schrägstrich und
  relative Pfade richtig an. Bisher landete der Upload-Beleg mit Schrägstrich im signierten Backup,
  und `backup-verify`, `backup-decrypt` und ein erneuter Upload lehnten das intakte Backup ab.
- GwG-Selbstauskunft: Wer aus einem veralteten Fenster übermittelt, überschreibt keine neueren
  Angaben von einem anderen Gerät mehr. Es wird nichts übermittelt, der neuere Zwischenstand bleibt
  erhalten und das Formular bietet „Neu laden“ an, auch wenn auf dem anderen Gerät ein Ausweisfoto
  ersetzt wurde (GWG-SELF-ONBOARDING-001).
- GwG-Selbstauskunft: Geht beim automatischen Speichern nur die Antwort des Servers verloren, meldet
  das Formular keine Änderung auf einem anderen Gerät mehr und speichert weiter. Lässt sich der
  Zwischenstand vor dem Übermitteln noch nicht bestätigen, bittet es um einen erneuten Versuch
  (GWG-SELF-ONBOARDING-001).
- GwG-Selbstauskunft: Während ein Ausweisfoto hochgeladen wird, zeigt das Feld „Wird hochgeladen …“
  und nimmt keine zweite Datei an. Wird die Person inzwischen entfernt oder verknüpft, bleibt keine
  Ausweiskopie ohne Zuordnung zurück (GWG-SELF-ONBOARDING-001).
- GwG-Selbstauskunft: Ein von der Kanzlei erfasster Reisepass wird als solcher angezeigt. Entfernt
  der Mandant beide Dateien und lädt seinen Personalausweis hoch, wird dieser nicht mehr mit den
  Passdaten als Reisepass gespeichert (GWG-SELF-ONBOARDING-001).
- **[Scope]** KI-Recherche: Rechtsfrage, Normanker und Governance-Typ stehen jetzt als eigene
  bearbeitbare Felder in der anonymisierten Vorschau. Von Hand geschwärzte Stellen gehen damit in
  keinem dieser Felder mehr unverändert an n8n (RISK-EXTERNAL-ANONYMIZATION-001).
- Anonymisierung: Namen und Firmen mit Apostroph werden auch dann ersetzt, wenn Stammdaten und Text
  verschiedene Apostrophzeichen verwenden, etwa O'Brien und O’Brien
  (RISK-EXTERNAL-ANONYMIZATION-001).
- Anonymisierung: Bekannte Anschriften werden auch dann vollständig ersetzt, wenn der
  Hausnummernzusatz mit oder ohne Leerzeichen geschrieben ist, etwa 12a und 12 a
  (RISK-EXTERNAL-ANONYMIZATION-001).
- Der Worker beendet sich auch dann, wenn Redis fehlt. Bisher wartete er auf die Verbindung, bis Docker
  ihn nach drei Minuten abbrach. Laufende Jobs arbeiten vorher weiterhin zu Ende.
- **[Scope]** TOTP-Codes werden mit 30 Sekunden Toleranz angenommen. Ein bereits verwendeter Code
  bleibt für seine gesamte Gültigkeit gesperrt.
- **[Scope]** Nach der Anmeldung führt der Rücksprung auf die aufgerufene Seite samt Filter und
  Suche zurück, in der Kanzlei und im Portal, auch wenn die Sitzung an einem anderen Gerät beendet
  wurde.
- **[Scope]** Zeiterfassung: Ein laufender eigener Timer lässt sich beenden, auch wenn der Mandant
  inzwischen gesperrt ist. Der Mandantenname wird dabei nicht angezeigt.
- Abwesenheiten: Werktage über die Zeitumstellung stimmen, das Beenden kurz nach Mitternacht
  speichert den Berliner Tag, und deaktivierte Personen gelten nicht mehr als abwesend.
- Telefonzettel: Ungelesene stehen vorn, auch in langen Listen. Eine daraus angelegte Wiedervorlage
  nennt das Datum der Notiz.
- Deaktivierte Zuständige bleiben an Telefonzetteln, Wiedervorlagen, Workflow-Schritten,
  Terminanfragen, Markierungen und in den Stammdaten erkennbar, statt leer oder als andere Person zu
  erscheinen.
- Zuletzt erledigte Telefonzettel und Wiedervorlagen stehen vor älteren und fallen in langen Listen
  nicht mehr heraus.
- **[Scope]** Subsumtion: Die Bewertung einer Markierung lässt sich speichern, auch wenn die
  verantwortliche Person inzwischen deaktiviert ist.
- **[Scope]** Nach einem Profilwechsel oder der Anmeldung einer anderen Person in einem anderen Tab
  zeigt das Portal keine Seite des neuen Profils mehr unter dem früheren Namen, sondern einen
  Hinweis zum Neuladen, auch bei Vorgängen, die es dort nicht gibt. Formulare senden den Mandanten
  ihrer Seite, Benachrichtigungen und Widerruf auch den Kontakt. Die Wahl des schon aktiven Profils
  lädt Name und Seite neu (ACCESS-TENANT-RLS-001).
- **[Scope]** Nach einem Profilwechsel in einem anderen Tab legt das Portal Terminanfragen,
  Nachrichten, Uploads, Planungen und Ereignismeldungen nicht mehr beim falschen Mandanten an,
  sondern bittet um Neuladen (ACCESS-TENANT-RLS-001).
- **[Scope]** Ereignisse aus dem Portal und unterschriebene Vollmachten erreichen immer eine aktive,
  berechtigte Person: ohne Zuständige die Kanzleileitung, zuletzt alle Berechtigten. Abgesendete
  Formulare erzeugen einen Hinweis; das Schließen der Anforderung erledigt ihn
  (ACCESS-NOTIFICATION-RECIPIENT-001, POA-LIFECYCLE-001).
- Eine Rückfrage im Portal oder per E-Mail sperrt das zugehörige Formular nicht mehr: Die
  Anforderung bleibt offen, bis das Formular abgesendet ist. Ist das Modul Formulare ausgeschaltet,
  genügt die Nachricht (REQ-LIFECYCLE-001).
- Terminanfrage im Portal: Der Papierkorb entfernt den gewählten Wunsch, und die Bestätigung bleibt
  nach dem Senden sichtbar.
- Scheitert das Speichern nach einem gelungenen Upload, lädt der nächste Versuch die Datei nicht
  erneut hoch (Portalantwort und Upload-Dialog).
- Stammdaten im Portal: Die Bestätigung verweist auf den Verlauf statt auf eine Nachricht, die nie
  kam.
- **[Scope]** Mandantenpostfach: Mandanten können Anlagen senden und in einem bestehenden Verlauf
  antworten. Bisher scheiterten Entwurf und Antwort immer, saubere Anlagen zusätzlich am nicht
  versionierten Bucket `general` (`PORTAL-INBOX-SUBMISSION-001`).
- **[Scope]** Mandantenpostfach: Verlassene Uploads sperren den Versand von Anlagen nicht mehr. Nach
  einem abgelaufenen oder ersetzten Upload überträgt erneutes Senden die Dateien neu; abgelehnte
  Dateien nennen den Grund (`PORTAL-INBOX-SUBMISSION-001`).
- **[Scope]** Mandantenpostfach: Antwort-Entwürfe zu inzwischen erledigten Verläufen lassen sich
  verwerfen und laufen ab. Ein Fehler in einer Kanzlei hält das Aufräumen der übrigen nicht mehr
  auf; der Lauf gilt danach als fehlgeschlagen (`DSGVO-OPERATIONAL-RETENTION-001`).
- **[Scope]** Mandantenpostfach: Verläufe einer Person ohne Konto, Recht oder Mandantenzugriff
  lassen sich weiter beantworten, erledigen und wieder öffnen. Offene gehen nach Deaktivieren,
  Rollen- oder Rechteentzug in den Teamkorb, sonst binnen sechs Stunden, jeweils mit Audit-Eintrag;
  bis dahin zeigt „Zuweisung“ die Person mit „ohne Zugriff“ (`PORTAL-INBOX-SUBMISSION-001`).
- **[Scope]** Mandantenpostfach: Lehnt der Mailserver die Hinweismail ab, erhält die Kanzlei den
  Hinweis und kann „Erneut senden“. Einen ohne Ergebnis abgebrochenen Versand meldet der Aufräumjob
  als unklar. Der Link in der Mail führt wieder auf den Verlauf
  (`ACCESS-NOTIFICATION-RECIPIENT-001`).
- **[Scope]** Mandantenpostfach: Eine unterbrochene Übernahme einer Anlage zeigt Titel und Typ des
  ersten Versuchs und wird damit fortgesetzt; abweichende oder nicht fortsetzbare Übernahmen nennen
  den Grund (`DOC-UPLOAD-JOURNAL-001`).
- **[Scope]** Dokumentenarchiv: Anlagen aus Mandantenpostfach und internem Posteingang lassen sich
  mit dem Dokumenttyp „GwG Nachweis“ übernehmen; bisher endete das mit „Unerwarteter Fehler“
  (`DOC-OBJECT-LOCK-001`).
- **[Scope]** Dokumentenarchiv: Die Speicherbereinigung löscht auch Dateien im nicht versionierten
  Bucket `general`, deren Journal keine Objektversion nennt; bisher blieben sie als Fehler offen
  (`DOC-UPLOAD-JOURNAL-001`).
- **[Scope]** GwG-Freigabe: Der EU-Quellenstand bleibt auch bei zugeordneten Berufsträgern ohne
  Leitungsrolle bis zum Ende der Entscheidung festgehalten (`GWG-SCREENING-001`).
- E-Mails: Automatisch verlinkte Adressen enthalten keine abschließenden Satz- und Anführungszeichen
  und unpaarigen Klammern mehr; das gilt auch für selbst angelegte Vorlagen.
- Benachrichtigungen: Der rote Zähler an der Glocke hat jetzt ausreichenden Kontrast.
- GwG-Prüfung: Freigabe scheitert nicht mehr mit „Datenbankfehler.“, wenn eine Vertretung
  nachträglich erfasst wurde oder ihr Ausweis am verknüpften wirtschaftlich Berechtigten hängt.
  Anwendung und Datenbank beurteilen den Ausweis jetzt gleich (`GWG-ACTIVATION-GATE-001`,
  `GWG-REPRESENTATIVE-AUTHORITY-001`).
- GwG-Selbstauskunft: Ein Anteil wie „1/3“ oder ein Euro-Betrag wird nicht mehr als Prozentwert
  gespeichert. Die Kanzlei sieht die Angabe im Wortlaut (`GWG-BENEFICIAL-OWNERS-001`). Bereits
  falsch gespeicherte Anteile bitte prüfen, sie sind nicht automatisch erkennbar.
- GwG-Prüfung: Geburtsdaten, Wohnsitz, Staatsangehörigkeit und PEP-Angabe einer Vertretung bleiben
  bei Folgeprüfung und Einreichung des Mandanten erhalten, solange der Name gleich bleibt. Nennt der
  Mandant eine andere Person, erfasst die Kanzlei sie neu (`GWG-REVERIFICATION-VALIDITY-001`,
  `GWG-REPRESENTATIVE-AUTHORITY-001`).
- GwG-Risikobewertung: Ein neuer Prüfzyklus beginnt leer, und Änderungen anderer werden übernommen
  oder als Konflikt gemeldet statt überschrieben (`GWG-RISK-REVIEW-001`).
- **[Scope]** GwG-Selbstauskunft: Nach einem gescheiterten Ausweis-Upload bleibt kein Dokument ohne
  Datei zurück, sofern sicher nichts gespeichert wurde (`DOC-UPLOAD-JOURNAL-001`).
- GwG-Selbstauskunft: Anschriften mit Komma in der Straße oder Leerzeichen in der Postleitzahl
  werden richtig vorbelegt, die Übernahme ausgelesener Angaben stürzt nach einer Handeingabe nicht
  mehr ab, und ein gescheiterter interner Hinweis verwirft die Einreichung nicht
  (`GWG-SELF-ONBOARDING-001`, `GWG-OCR-ASSIST-001`).
- Zu lange Eingaben werden schon im Formular begrenzt oder mit Feld und Höchstlänge gemeldet:
  GwG-Selbstauskunft samt Zwischenstand, Subsumtion, Stammdaten im Portal, Rechnungsposition,
  Bescheid und Mandantenanlage.
- **[Scope]** Ein vor dem Widerruf geöffnetes Formular erteilt widerrufene Einwilligungen nicht mehr
  neu, und leere Empfängerzeilen verhindern das Speichern nicht mehr (DSGVO-CONSENT-SNAPSHOT-001).
- **[Scope]** Der Prüfvermerk einer DSGVO-Anfrage ändert sich nur bei ausdrücklicher neuer
  Bestätigung und entfällt beim Austausch des Ergebnisses; das selbsttätige Neuladen übergeht keine
  fremde Änderung mehr, und die Liste zeigt den Eingangstag statt des Erfassungstags
  (DSGVO-REQUEST-EVIDENCE-001, DSGVO-REQUEST-DEADLINE-001).
- **[Scope]** Personalfragebogen: Beim Wechsel der Person bleiben keine Eingaben, Bestätigungen oder
  Links des vorigen Vorgangs stehen. Der Gastzugang nimmt nur Formulare des eigenen Vorgangs an
  (`PAYROLL-INTAKE-001`).
- **[Scope]** Lohnanlagen und Prüfexporte lassen sich auch ohne Objektversion des Speichers
  abschließen, abrufen und exportieren; Größe und SHA-256 binden den Stand (`PAYROLL-INTAKE-001`).
- Die Lohnübersicht bleibt nutzbar, wenn der neueste Vorgang zu einem beendeten oder gesperrten
  Mandat gehört, und blättert durch alle Vorgänge. Speichern im Portal zählt nur noch einmal gegen
  das Schreiblimit (`PAYROLL-INTAKE-001`).
- Mandanten-Assistenten: Prüfvermerk, Entscheidung und Bestätigung gelten nur für die angezeigte
  Fassung. Ältere Vorgänge und Fassungen sind über Seiten und Direktlinks erreichbar, ältere Belege
  und Word-Dateien über eine Titelsuche (`CLIENT-ASSISTANCE-001`).
- Personalfragebogen und Vorgangsnachweise nennen in PDF und Word Bezeichnungen statt interner Werte
  und Zeitpunkte in Kanzleizeit (`PAYROLL-INTAKE-001`, `CLIENT-ASSISTANCE-001`).
- **[Scope]** Eine versandte PDF-Vollmacht lässt sich nach einer Umklassierung ihres Dokuments
  erneut versenden; der neue Link zeigt weiter die ursprünglich versandte Fassung
  (`POA-SIGNING-SNAPSHOT-001`).
- Fristengruppe: „Stoppen“ und „Stopp aufheben“ an einer einzelnen Frist übergeben wieder die
  gewählte Frist.
- Personalfragebogen: Die Dateiauswahl im Mandantenportal und im Gastzugang ist für Screenreader
  beschriftet.
- Terminplan: Beim Umschalten von Dauerfrist oder „Beraten“ verschwindet kein offener Steuertermin
  mehr. Die Termine werden umdatiert; ist die neue Frist schon vorbei, stehen sie als überfällig im
  Kalender und Kontrollbuch (Regel `TAX-DEADLINE-AUTOREQUEST-001`).
- Terminplan: Eine abgeschaltete automatische Mandantenanforderung bleibt beim nächsten Speichern
  abgeschaltet. Ohne Angabe gelten 10 Tage Versand und 3 Tage Vorwarnung statt 1 und 0.
- Steuertermin-Gruppe: Jede Zeile nennt die eigene Fälligkeit, der Kopf bei abweichenden Terminen
  den Zeitraum. Auf schmalen Bildschirmen lässt sich die Liste seitlich verschieben.
- Anforderungen gelten für n8n und in den Auswertungen erst am Tag nach der Fälligkeit als
  überfällig.
- Steuertermine: „Erledigt“ schließt einen Termin auch dann, wenn ihn der Tageslauf oder eine
  geänderte Dauerfrist gerade bearbeitet. Bisher blieb er offen, obwohl Erfolg gemeldet wurde (Regel
  `TAX-CONTROL-STATUS-001`).
- Bescheide mit Bekanntgabe durch Datenabruf lassen sich wieder speichern. Unvollständige Angaben zu
  Empfänger, Behörde, Belehrung, Bundesland und Zugang nennt die Maske jetzt vor dem Speichern
  (Regeln `TAX-NOTICE-DATARETRIEVAL-001`, `TAX-NOTICE-APPEAL-001`).
- Mandatsübergabe: Seite und Protokoll nennen alle offenen Bescheidfristen, auch Klagefristen, und
  laufende Verfahren. Offene Vorbereitungen mit Bescheiden müssen einmal neu vorbereitet werden
  (Regel `CLIENT-OFFBOARDING-001`).
- **[Scope]** Mandatsübergabe: Ein Bestand über 200 Dokumente sperrt die Seite nicht mehr. Er wird
  seitenweise angezeigt; die Grenze von 200 Fassungen gilt nur für die Auswahl (Regel
  `CLIENT-OFFBOARDING-001`).
- **[Scope]** Portal, Steuer: PDF-Links erscheinen nur für Dokumente, die im Portal abrufbar sind.
  Beim Freigeben einer Erklärung nennt die Konsole, warum das PDF dort fehlt (Regel
  `DOC-PORTAL-SHARING-001`).
- Steuererklärungen und Anforderungsvorlagen: Beim Wechsel des Eintrags zeigt das Formular den
  angeklickten Eintrag und überschreibt keinen anderen mehr.
- Steuererklärungen: Der Saldo berücksichtigt eine erwartete Nachzahlung auch dann, wenn als
  Erstattung 0 eingetragen ist.
- **[Scope]** ZIP-Download: Lange Titel behalten ihre Dateiendung; bei gleichen Namen steht der
  Zähler vor der Endung.
- **[Scope]** Mandantenstruktur: Ein anonymisierter Mandant erscheint als „Anonymisierter Mandant“
  statt die ganze Struktur zu sperren. Neue PDF- und GwG-Nachweise verlangen danach eine neue
  Strukturversion (Regel `MANDATE-STRUCTURE-001`).
- **[Scope]** Rechnungs-PDF: Reverse Charge und steuerfreie Umsätze sind mit Grund und USt-IdNr. des
  Empfängers ausgewiesen, Leistungsdatum oder -zeitraum stehen wie in der XML; lange Betreffe werden
  umgebrochen, der Summenblock bleibt zusammen (Regeln `INV-VAT-TOTALS-001`,
  `INV-ARCHIVE-EINVOICE-001`).
- **[Scope]** Korrekturbelege heißen in der PDF auch so, nennen die Originalrechnung und fordern
  keine Zahlung mehr; in Portal, Auswertung, Rechnungsliste und Export stehen sie ohne Fälligkeit
  und nicht als offene Rechnung. Nach abgebrochenem Entwurf ist ein erneuter Storno möglich (Regel
  `INV-STORNO-REFERENCE-001`).
- **[Scope]** StBVV-Übernahme: Prüfvermerk, interne Begründungen und technische Codes erscheinen
  nicht mehr auf dem Beleg, Zahlen stehen mit Dezimalkomma, der Leistungszeitraum wird abgefragt.
  Offene Entwürfe mit dem früher erzeugten Text stellt eine Migration um (Regel
  `STBVV-CALCULATION-001`).
- **[Scope]** Rechnungsmails erreichen auf jedem Weg die Rechnungsadresse und die Kontakte mit
  Benachrichtigung, auch bei Storno und Fremdrechnung; fehlt jede Adresse, weist die Rechnung darauf
  hin (Regel `MAIL-OUTBOX-001`).
- **[Scope]** Die Rechnungsliste beginnt mit dem jüngsten Rechnungsdatum und blättert lückenlos.
  CSV-Exporte geben Rechnungsdatum und Fälligkeit ohne Uhrzeit aus; „Erledigt am“ im
  Fristenkontrollbuch und die Dateinamen folgen dem Berliner Kalendertag.
- **[Scope]** Rechnungstypen mit festgeschriebenen Rechnungen werden beim Löschen mit Verweis auf
  das Deaktivieren abgewiesen statt mit einem Datenbankfehler (Regel `INV-LIFECYCLE-FREEZE-001`).
- BWA-Import: CSV-Dateien in Windows-1252 und Beträge mit nachgestelltem Minus werden richtig
  gelesen. Fehlende Standardspalten, doppelte Positionen und UTF-16-Dateien nennt der Import
  ausdrücklich (Regel `BWA-IMPORT-MAPPING-001`).
- BWA-Übersicht: Als aktuell gilt der Zeitraum mit dem jüngsten Ende, verglichen wird mit demselben
  Zeitraum des Vorjahres. Teiljahre verdrängen volle Jahre nicht mehr aus der Jahresübersicht (Regel
  `BWA-PROJECTION-001`).
- ELSTER-Kontoabfrage: Die Historie zeigt je Abfrage die gespeicherte Antwort, das Nutzdatenticket
  oder den Fehlertext zum Aufklappen; mehr als 25 Abfragen verteilen sich auf Seiten.
- Umlaute: Textdateien in Windows-1252 erscheinen in Subsumtion und Dokumentvorschau richtig,
  RSS-Feeds im angegebenen Zeichensatz (Regel `RISK-AI-SUGGESTION-001`).
- BWA und Stundenabrechnung: Prozentwerte, Stunden und Stundensätze stehen in deutscher
  Schreibweise, auch im Rechnungstext (Regel `INV-TIME-ENTRY-CLAIM-001`).
- **[Scope]** Beträge in deutscher Schreibweise: „1.500“ und „2.500,00“ kommen in Rechnungen,
  Stundenabrechnung, Bescheiden, Steuererklärungen, Gebührenrechner, BWA-Planung, eigenen Feldern
  und Portalformularen richtig an; Mehrdeutiges wird abgewiesen (Regeln `INV-VAT-TOTALS-001`,
  `STBVV-CALCULATION-001`, `BWA-PROJECTION-001`).
- Tax-CMS: „1,234.56“ und „12,345.00“ werden als Formatfehler gemeldet statt als 1,23 oder 12,35
  gespeichert; Kanzlei, Portal und Ländererfassung lesen Beträge mit einem Parser (Regel
  `TCMS-DIENST-001`).
- Formularvorlagen prüfen Minimum und Maximum beim Speichern und vor jeder Zuweisung; Geldbeträge ab
  etwa einer Million werden im Portalformular nicht mehr abgewiesen (Regeln
  `FORM-SCHEMA-SNAPSHOT-001`, `YEAR-END-CAMPAIGN-001`).
- Eigene Mandantenfelder: Optionen eines Auswahlfelds lassen sich zeilenweise eingeben. Eine
  unlesbare Zahl wird gemeldet statt den gespeicherten Wert zu leeren, und unberührte Zahlen bleiben
  beim Speichern unverändert.
- **[Scope]** Stundenabrechnung: Ein leerer Stundensatz wird abgewiesen statt als 0 Euro zu gelten
  (Regel `INV-VAT-TOTALS-001`).
- BWA-Import: „1234.56“ wird als 1.234,56 gelesen statt als 123.456. Nicht sicher lesbare Beträge
  wie „1,234.56“ fehlen und stehen in der Warnung (Regel `BWA-IMPORT-MAPPING-001`).
- Formularantworten, Cockpit und Gebührenrechner zeigen Zahlen mit Dezimalkomma; das Cockpit rundet
  eigene Zahlenfelder nicht mehr auf drei Nachkommastellen.
- **[Scope]** Jede Dokumentversion trägt ihren eigenen Dateityp; Download, Vorschau und Export
  liefern eine PDF nicht mehr als Word-Datei aus. Der Job `document-version-mime-backfill` trägt den
  Bestand nach (Regel `DOC-VERSION-IMMUTABILITY-001`).
- **[Scope]** Heruntergeladene Office-, CSV-, ZIP- und TIFF-Dateien behalten ihre Endung, auch bei
  langen Titeln. Eine neue Fassung in einem anderen Format passt die Endung im Titel an (Regel
  `DOC-VERSION-IMMUTABILITY-001`).
- **[Scope]** DATEV-Belegexport ohne Belege aus dem Papierkorb; `manifest.txt` nennt ausgelassene
  Belege. Zeitraum und Dateiname folgen dem deutschen Kalendertag, Beträge haben zwei
  Nachkommastellen (Regel `DOC-VERSION-IMMUTABILITY-001`).
- **[Scope]** Gleichzeitiges Verschieben oder Löschen von Ordnern erzeugt keine Schleifen und keine
  verlorenen Ordner mehr.
- Zwei gleichzeitige Timer-Starts derselben Person ergeben nur noch einen laufenden Zeiteintrag.
- XLSX-Dateien mit Buchhaltungsformat oder dem Datumssystem 1904 (Excel für Mac) werden im
  BWA-Import und in der Vorschau richtig gelesen, Uhrzeiten erscheinen als Uhrzeit (Regel
  `BWA-IMPORT-MAPPING-001`).
- Die Dokumentvorschau zeigt Textdateien, sehr lange gekürzt; das Vorschau-Auge erscheint nur bei
  darstellbaren Formaten.
- Wissensdatenbank: Der Editor behält Tabellen, Aufgabenlisten und Fußnoten. Tabellen und Aufgaben
  lassen sich direkt bearbeiten; Texte, die die Inline-Ansicht nicht verlustfrei wiedergibt, bleiben
  im Quelltext.
- Wissensdatenbank: Im Quelltext eingefügte Anhänge landen auch bei bereits gespeicherten Artikeln
  an der Schreibmarke.
- Markdown-Anzeige: Sonderzeichen, harte Umbrüche, Unterlisten, kombinierte Auszeichnung und
  mehrteilige Zitate erscheinen richtig, auch in Vollmachten, Rechercheergebnissen und der
  Dokumentvorschau.
- Ein gelöschter Leitfaden blockiert keine Workflows, Vorlagen und Anforderungen mehr. Der
  Löschdialog nennt die Verwendungen und den Verbleib der Anhänge, das Löschen entfernt die
  Verknüpfungen (KNOWLEDGE-CONTEXT-001).
- Workflow-Vorlagen mit Leitfäden lassen sich auch speichern, wenn das Kontextwissen abgeschaltet
  ist (KNOWLEDGE-CONTEXT-001).
- Wissensartikel mit gleichem Titel lassen sich anlegen, und „Standardfeeds laden“ ergänzt fehlende
  RSS-Feeds auch neben vorhandenen.
- Gleichzeitig bearbeitete Wissensartikel überschreiben sich nicht mehr unbemerkt, und das Lesen
  ändert das Bearbeitungsdatum nicht.
- Quantenlos: Ziehungen mit Mandantentreffer legen die Review-Aufgabe wieder an. Aufträge, die
  deshalb offen geblieben sind, lassen sich fortsetzen (`TCMS-SAMPLE-PROOF-001`).
- **[Scope]** Subsumtion: Bloßes Öffnen erzeugt keinen Eintrag „Formatierung geändert“ mehr im
  Audit-Protokoll.
- Subsumtion: Eine begonnene Bewertung oder neue Markierung bleibt erhalten, wenn im Text geklickt
  oder etwas ausgewählt wird.
- Subsumtion: Die gewählte Farbe eigener Markierungen erscheint in Text, Liste und Berichten; große
  Teilauswahlen lassen sich exportieren. Vor dem Update geöffnete Seiten vor dem nächsten Export neu
  laden.
- Subsumtion: „Neu analysieren“ und KI-Vertiefung berücksichtigen die persönliche Kuratierung des
  Katalogs wie die erste Analyse.
- Word-Import der Subsumtion: Zeichenreferenzen bleiben wie geschrieben; ungültige Referenzen und
  NUL-Zeichen verhindern die Übernahme nicht mehr.
- **[Scope]** Rechercheergebnisse nimmt die Konsole nur noch von Zuständigen oder Personen mit
  Schreibrecht an. Erledigte Aufträge und archivierte Subsumtionen werden mit Hinweis abgelehnt
  (`RISK-ARCHIVE-SNAPSHOT-001`).
- Wiedervorlagen aus Subsumtion und Quantenlos sowie Exportdateinamen tragen kurz nach Mitternacht
  den Berliner Kalendertag statt des Vortags.
- Workflow-Schritte „Anforderung“ und „Formular“ benachrichtigen den Mandanten per E-Mail wie eine
  manuell angelegte Anforderung. E-Mail-Schritte geben Fettdruck, Listen und Links der Vorlage
  richtig aus (Regeln `MAIL-OUTBOX-001`, `WORKFLOW-LIFECYCLE-001`).
- Gelöschte, deaktivierte oder leere Vorlagen führen nicht mehr zu leeren E-Mails, Anforderungen und
  Formularen; der Vorgang bleibt offen und nennt den Grund. Verwendete Vorlagen lassen sich nur noch
  deaktivieren (Regeln `WORKFLOW-LIFECYCLE-001`, `FORM-SCHEMA-SNAPSHOT-001`).
- E-Mail-Schritte mit unklarem Versandausgang senden nicht mehr beim nächsten Klick doppelt. Der
  Schritt nennt die betroffenen Adressen, ein erneuter Versand braucht eine Bestätigung (Regel
  `MAIL-OUTBOX-001`).
- Fälligkeiten von Workflow-Schritten: Eintippen speichert erst das fertige Datum, Fristen beginnen
  am Berliner Kalendertag, und heute Fälliges gilt nicht mehr als überfällig, auch bei
  DSGVO-Anfragen (Regeln `WORKFLOW-LIFECYCLE-001`, `DSGVO-REQUEST-DEADLINE-001`).
- Workflow-Übersicht zählt alle laufenden Vorgänge und blättert, die Detailseite unterscheidet
  pausiert, abgebrochen und abgeschlossen. Neue Schritte erhalten ohne Auswahl die anlegende Person,
  Übergaben sind sofort sichtbar (Regel `WORKFLOW-LIFECYCLE-001`).
- Tickets mit deaktivierter zuständiger Person lassen sich wieder umverteilen und klonen; das
  Formular nennt nicht mehr wählbare Personen als Hinweis (Regel `REMINDER-TICKET-001`).
- **[Scope]** Formulare lassen sich nur im eingereichten und angezeigten Stand als geprüft
  markieren, jede Prüfung steht im Audit-Log. Vorlagen mit Jahresabschluss-Kampagne nennen beim
  Löschen den tatsächlichen Grund (Regel `FORM-SCHEMA-SNAPSHOT-001`).
- Ausweise gelten in der GwG-Ansicht und in der Selbstauskunft am Ablauftag nicht mehr als
  abgelaufen (Regel `GWG-REVERIFICATION-VALIDITY-001`).
- n8n-Vorlagen „Erinnerung an offene Anforderungen“ und „Ablaufende GwG-Prüfungen“: Betreff und Text
  werden ausgewertet und als Textmail gesendet. Importierte Exemplare erscheinen als veraltet.
- Workflow-Schritte mit n8n-Event: Ein ohne Route angestoßener Schritt lässt sich nach dem Anlegen
  oder Aktivieren der Route erneut anstoßen. Events an Aufgaben und Dokument-Schritten gehen mit dem
  Abhaken hinaus, je Schritt höchstens einmal. Abschluss und Protokoll nennen die Person, die erneut
  anstößt (Regel `WORKFLOW-LIFECYCLE-001`).
- n8n-Routen: Eine Änderung bricht nur die wartenden Zustellungen ab, die ihr Ziel verlieren, und
  nennt deren Zahl. Ereignisse ohne Ziel lassen sich über „Jetzt zuordnen“ nachholen.
- n8n-Test über die Test-URL: Das Ergebnis wird nur angezeigt; Prüfstatus und Betriebsalarm der
  Produktionsroute bleiben unverändert.
- n8n-Zustellungen: „Erneut versuchen“ und „Jetzt zuordnen“ antworten auch ohne Redis. Der Abgleich
  plant Zustellungen neu ein, deren früherer Job bereits beendet ist.
- **[Scope]** Einstellungen: n8n-Routen und -Verbindung, Kanzlei-Stammdaten, Erscheinungsbild,
  Briefkopf, rechtliche Links, SMTP-Zugang und Datenschutzangaben überschreiben keine inzwischen
  gespeicherte Änderung einer anderen Sitzung mehr (Regel `AUDIT-HASH-CHAIN-001`).
- **[Scope]** n8n-Rückkanal: Eine Token-Rotation aktualisiert das angelegte Credential in n8n.
  Gelingt das nicht, warnt der spätere Import vor dem veralteten Token.
- n8n-Rückrufe: Steuerzeichen und beim Kürzen zerteilte Emojis in Mailantworten und
  Rechercheergebnissen werden entfernt und lassen das Speichern nicht mehr scheitern. Eine Antwort
  ohne Text beantwortet keine Anforderung.
- Postfachabruf (Regel `MAIL-INBOX-001`): Eine unlesbare, beschädigte oder nicht ausgelieferte
  Nachricht hält den Abruf nicht mehr an, eine abreißende Verbindung beendet nicht mehr den Worker.
  Rückstände werden in Stapeln innerhalb eines Zeitbudgets abgebaut statt zehn Mails je fünf
  Minuten.
- Eingangskorb zeigt reine HTML-Mails als Text und kennzeichnet gekürzte oder nicht darstellbare
  Inhalte (Regel `MAIL-INBOX-001`; Migration `20261222108000_inbound_message_body_truncated`).
- Eine abgelehnte Postfachanmeldung pausiert den Abruf nach einem Versuch, statt alle fünf Minuten
  eine Kontosperre zu riskieren. Zugangsdaten lassen sich ersetzen, ohne das Postfach neu anzulegen
  (Regel `MAIL-INBOX-001`).
- Mandanten-E-Mails und automatische Steuertermin-Anforderungen werden wiederholt, wenn keine
  Verbindung zum Mailserver zustande kam oder sein Zertifikat abgelehnt wurde. Ein Abbruch danach
  bleibt „unklar“ (Regeln `MAIL-OUTBOX-001`, `TAX-DEADLINE-AUTOREQUEST-001`, ungeprüfte Entwürfe).
- Nach einem Schlüsselwechsel nicht lesbare SMTP- und n8n-Geheimnisse werden als solche angezeigt
  und beim Speichern anderer Felder nicht mehr gelöscht (Regel `AUDIT-HASH-CHAIN-001`).
- **[Scope]** Tax-CMS: Dokumente werden wieder frei, wenn der Nachweis entfernt oder das Ereignis
  verworfen ist und nur die Antwort des Dienstes verloren ging. Alle Datei-Abrufe melden einen
  gestörten Objektspeicher als 503 mit festem Text (Regel `TCMS-NACHWEIS-001`).
- Tax-CMS: Meldungen nennen Teilerfolge (gespeichert, aber nicht übermittelt; Ergebnis je Datei),
  und die Seite zeigt den neuen Stand. Eine 5xx-Antwort auf einen Schreibzugriff gilt als offener
  Ausgang und rät nicht mehr zum Wiederholen (Regel `TCMS-DIENST-001`).
- Tax-CMS: Zuständigkeiten, § 153-Würdigung und Meldungen beziehen sich nach dem Wechsel des Objekts
  oder nach dem Speichern auf den angezeigten Stand.
- Mandantenportal: Eine bereits angenommene Ereignismeldung legt beim erneuten Absenden keine zweite
  Anlage an, sondern nennt die vorhandene Vorgangsnummer (Regel `TCMS-NACHWEIS-001`).
- **[Scope]** Tax-CMS-Audit: Eine nicht abgeschlossene Prüfung der Hashkette lässt sich an der
  erreichten Stelle fortsetzen und erreicht so auch bei vielen Einträgen das Ende.
- Formulare: Mehrzeilige Texte an der Höchstlänge werden nicht mehr abgewiesen, weil Zeilenumbrüche
  doppelt zählten. Das Tax-CMS kürzt lange Kommentare nicht mehr ohne Hinweis (Regel
  `TCMS-DIENST-001`).
- Kalender: Ein veralteter Termindialog setzt eine zwischenzeitliche Verschiebung nicht mehr zurück
  und versendet keine Mail mit der alten Zeit (MAIL-OUTBOX-001).
- Ansprechpartner: Akte und Onboarding zeigen, ob der Login-Link versendet wurde. Eine erneute
  Einladung löscht Telefon und Rolle nicht mehr und fragt vor Änderungen am vorhandenen Kontakt
  nach.
- Eigene Mandantenfelder: Unzulässige Eingaben werden mit Feldname abgelehnt statt geleert.
  Bisherige Auswahlwerte bleiben erhalten, wenn die Option entfällt. Gleichzeitige Änderungen am
  selben Feld werden gemeldet statt überschrieben; Auswahlfelder zeigen ihre Bezeichnung.
- Mandanten-Cockpit: Entfernte Blöcke bleiben nach dem Speichern entfernt; das Layout fällt nicht
  mehr auf den Standard zurück und ersetzt keine zwischenzeitliche Änderung einer anderen Person.
- GwG-Stammdaten: Unverändertes Speichern ohne Land oder mit klein geschriebenem Ländercode löst
  keine neue Prüfung mehr aus (GWG-REVERIFICATION-VALIDITY-001).
- **[Scope]** Fakturierung: Ländercodes stehen in Stammdaten und E-Rechnung einheitlich in
  Großbuchstaben (INV-ARCHIVE-EINVOICE-001).
- Mandatsstruktur, Steuerdaten und Mandantenhilfe: „Gespeichert.“ bleibt nach dem Neuladen sichtbar.
- **[Scope]** DSGVO-Kontaktexport: Telefonnotizen und Übergabehinweise werden zeichengenau
  zugeordnet; „_“ und „%“ in Name oder E-Mail ziehen keine Einträge anderer Personen mehr heran
  (DSGVO-CONTACT-EXPORT-001).
- GwG-Selbstauskunft: Deutsche Postleitzahlen müssen fünf Ziffern haben. Personenordner werden auch
  bei Sonderzeichen im Namen richtig zugeordnet (GWG-SELF-ONBOARDING-001).
- **[Scope]** Fakturierung: Der Jahresumsatz der Auswertungen beginnt am 1. Januar Berliner Zeit und
  zählt keine Entwürfe mehr (INV-STORNO-REFERENCE-001).
- Auswertungen: Die Antwortrate bezieht sich auf die letzten 90 Tage und lässt abgebrochene
  Anforderungen aus.
- Listen: Nach „Zurücksetzen“ zeigen Auswahlfelder und Häkchen den tatsächlichen Filter. Beim
  Wechsel von Seite oder Filter entfällt die Auswahl zum gesammelten Schließen von Anforderungen;
  was sich nicht schließen ließ, bleibt mit Begründung sichtbar.
- Suche: `%`, `_` und der umgekehrte Schrägstrich gelten in allen Suchfeldern wörtlich
  (ACCESS-SEARCH-SCOPE-001).
- Seiten mit einer ungültigen Kennung oder einem unbrauchbaren Suchbegriff in der Adresse zeigen
  „nicht gefunden“ oder die Liste statt der Fehlerseite. Mandanten-Assistenten melden ein beendetes
  Mandat.
- GwG-Kontrollliste, Jahresendkampagne und Steuererklärung verwenden an Tagesgrenzen den Berliner
  Kalendertag (GWG-CONTROL-EXPORT-001, YEAR-END-CAMPAIGN-001).
- Formulare behalten nach einer Fehlermeldung alle Eingaben, auch Auswahlfelder und Kästchen. Ein
  abgewählter Login-Link wird beim zweiten Versuch nicht mehr mitgesendet.
- GwG-Angaben: PEP-Status, Ausweistyp, identifizierte Person und Einladung springen nach einer
  abgelehnten Speicherung nicht mehr auf andere Werte (GWG-SCREENING-001,
  GWG-IDENTIFICATION-EVIDENCE-001).
- Rechtsform, Priorität und Status einer Datenschutzanfrage zeigen nach dem Speichern den
  gespeicherten Wert; ein weiteres Speichern setzt sie nicht mehr zurück.
- Bricht beim Speichern die Verbindung ab, bleibt die Seite mit allen Eingaben stehen und weist
  darauf hin, dass die Bestätigung des Servers fehlt.
- **[Scope]** Abgelehnte Änderungen an Rollen, Kontostatus und Tätigkeitsbereichen werden in der
  Benutzerverwaltung angezeigt und sehen nicht mehr wie gespeichert aus. Gleiches gilt für weitere
  Listen und Schaltflächen.
- Ereignis-Triage: „Verwerfen“ einer Folge legt die übrigen angekreuzten Folgen nicht mehr mit an
  (TCMS-DIENST-001).
- Mandanten-Onboarding: Telefon und Rolle eines vorhandenen Ansprechpartners sind vorbelegt und
  gehen beim erneuten Speichern nicht mehr verloren.
- **[Scope]** Empfangsbestätigung eines Dokuments: Lehnt der Server sie ab oder bleibt seine Antwort
  aus, steht der Grund an der Schaltfläche; bisher sprang sie ohne Meldung zurück oder die
  Fehlerseite erschien.
- Mandatsübergabe: Ändert sich der gespeicherte Prüfstand, muss die Bestätigung des Abschlusses
  erneut gesetzt werden (CLIENT-OFFBOARDING-001).
- **[Scope]** Hinweise an andere Personen der Kanzlei werden zugestellt. Bisher brach die auslösende
  Aktion ab, etwa Zuweisung einer Wiedervorlage, Weiterleitung einer Telefonnotiz, Urlaubsantrag
  oder GwG-Übergabe. Erledigte Vorgänge schließen jetzt die Hinweise aller Beteiligten
  (`ACCESS-NOTIFICATION-RECIPIENT-001`).
- **[Scope]** Vollmachten mit ausgewähltem Ansprechpartner lassen sich wieder unterschreiben; der
  Hinweis an die Kanzlei wies zuvor die ganze Unterschrift ab (`POA-SIGNING-CONFIRMATION-001`,
  `POA-LIFECYCLE-001`).
- Die Unterschriftsseite meldet einen nicht versendeten Bestätigungscode, statt den Versand zu
  behaupten. Ein sicher gescheiterter Versand verbraucht keine der zehn Codeausgaben je Link
  (`POA-SIGNING-CONFIRMATION-001`).
- Hintergrundläufe über alle Kanzleien: Ein Fehler bei einer Kanzlei oder einem Vorgang hält die
  übrigen nicht mehr auf. Der Lauf endet danach als Fehler, wird wiederholt und nennt Anzahl und
  Ursache unter „System → Jobs“; Hinweise und Mails entstehen dabei nicht doppelt.
- **[Scope]** Audit-Archivierung: Eine gescheiterte Kanzlei hält weder die Archivierung der übrigen
  noch den Rückstandsalarm auf (Regel `AUDIT-ARCHIVE-001`).
- **[Scope]** Tagessiegel, Audit-Prüflauf und Restore-Drill enden bei einem Abbruch als Fehler und
  werden wiederholt; der Hinweis an die Kanzlei folgt erst nach dem letzten Versuch. Ein echter
  Befund wird sofort gemeldet und nicht durch einen späteren Abbruch ersetzt
  (`AUDIT-RFC3161-ANCHOR-001`, `AUDIT-VERIFY-ALERT-001`, `BACKUP-DRILL-INTEGRITY-001`).
- **[Scope]** Zeitanker: Lässt sich der Name der Zeitstempelstelle nicht auflösen, erscheint die
  Verzögerung mit Ursache, und der nächste Versuch wartet, statt alle zwei Sekunden zu laufen (Regel
  `AUDIT-RFC3161-ANCHOR-001`).
- GwG-Ablauf: Der Hinweis auf eine abgelaufene Prüfung und den gesperrten Mandanten geht nach einem
  Abbruch nicht mehr verloren (Regel `GWG-REVERIFICATION-VALIDITY-001`).
- Mandanten-E-Mails: Hängengebliebene oder gescheiterte Aufträge halten den Versand der übrigen
  nicht mehr an. Gibt es den Vorgang nicht mehr, steht der Hinweis am Mandanten (Regel
  `MAIL-OUTBOX-001`).
- DSGVO-Export: Ein fertig gespeichertes Paket bleibt erhalten, wenn nur die Bestätigung der
  Datenbank verloren geht (Regel `DSGVO-CONTACT-EXPORT-001`).
- Steuernachrichten: Ein Eintrag mit unzulässigen Zeichen verhindert das Speichern der übrigen nicht
  mehr. „Aktualisiert“ zeigt den letzten Abruf mit mindestens einem erreichbaren Feed; der manuelle
  Abruf speichert wie der tägliche gebündelt.
- n8n-Verbindungstest: Ein NUL-Zeichen in der Fehlerantwort eines Ziels beendet die Prüfung der
  folgenden Verbindungen nicht mehr.
- BWA-Import: Unzulässige Zeichen in einer XLSX-Datei lassen den Import nicht mehr scheitern (Regel
  `BWA-IMPORT-MAPPING-001`).
- **[Scope]** Prüfseite für externe Prüfer und Restore-Drill rechnen die Audit-Kette in Abschnitten
  ab Genesis nach und scheitern bei vielen Zeitankern nicht mehr am Zeitlimit einer Transaktion
  (`AUDIT-VERIFY-ALERT-001`, `BACKUP-DRILL-INTEGRITY-001`). Die Prüfseite zeigt den Fortschritt.
- **[Scope]** Zeitstempel mit Zertifikatsbindung über SHA-384 oder SHA-512 werden anerkannt; falsch
  deklarierte oder unbekannte Hashverfahren werden abgelehnt (`AUDIT-RFC3161-ANCHOR-001`).
- Verfahrensdokumentation nennt die genutzte Zeitstempelstelle ohne Zugangsdaten, alle
  eingeschalteten Module samt Betriebsmodi und warnt nach einer fehlgeschlagenen, nicht
  abgeschlossenen oder über 26 Stunden ausgebliebenen Sicherung; die letzte erfolgreiche steht
  getrennt daneben (`GOBD-VERFAHRENSDOKU-001`).
- **[Scope]** Audit-Archiv zeigt die Summen über alle Segmente statt nur der letzten 50 und zählt
  offene Einträge, statt sie aus IDs zu errechnen (`AUDIT-ARCHIVE-001`).
- **[Scope]** `GET /api/health/detail` meldet auch den Rückstand und Alarm der
  Object-Lock-Verlängerung gebundener GwG-Belege (`GWG-RETENTION-DESTRUCTION-001`).
- **[Scope]** Ein Siegel mit künftigem Datum hält die tägliche Versiegelung nicht mehr an
  (`AUDIT-RFC3161-ANCHOR-001`).
- **[Scope]** TSA-Einstellung nennt die genutzte Stelle und wählt keinen Anbieter vor, wenn die
  Vorgabe der Betriebsumgebung gilt; Speichern ohne Änderung wechselt die Stelle nicht mehr. Die
  Integrationsseite zeigt die Adresse ohne Zugangsdaten (`AUDIT-RFC3161-ANCHOR-001`).
- **[Scope]** `./taxtronik restore` startet wieder: Der Aufruf übergab ein `--`, das der Parser
  abwies. Ein Test fährt den echten Aufruf jetzt bis in die Restore-CLI.
- **[Scope]** Restore: Ein Backup von vor einem Update lässt sich auf ein neueres Schema
  zurückspielen. Eine gefüllte Zieldatenbank wird erst nach bestandener Abnahme ersetzt; der
  bisherige Stand bleibt als gesperrte Datenbank erhalten, bis er gelöscht wird
  (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Produktionsrestore: Fehlende Bestätigung, falscher Pfad, unbrauchbarer Dump und
  fehlender Release-Vertrag fallen auf, bevor Dienste stoppen und die Startsperre gesetzt wird.
  `--confirm-overwrite` ist immer Pflicht; relative Pfade gelten ab dem aktuellen Verzeichnis.
- **[Scope]** Restore: Eine gefüllte Produktivdatenbank ersetzt nur noch `--production-target`,
  nicht mehr `--target-url` bei laufenden Diensten. Scheitert der Restore, bleibt der Vermerk über
  eine abgebrochene Migration erhalten.
- **[Scope]** Sicherung: Der S3-Vorabtest läuft aus jedem Verzeichnis und mit dem kurzen PATH von
  cron. SeaweedFS wird nur noch bei abgewiesenen Zugangsdaten oder fehlendem Bucket neu geladen.
- `./taxtronik up`, `restart` und die übrigen Compose-Kurzbefehle übernehmen Werte aus der `.env`
  wie `deploy`; Passwörter mit `$` oder ` #` werden nicht mehr gekürzt.
- **[Scope]** `./taxtronik tcms restore` spielt den Dump in eine neue Datenbank ein, migriert und
  prüft ihn dort und tauscht erst dann. Fehler und Abbrüche vorher lassen den bisherigen Stand
  unverändert; eine fehlende oder beschädigte Datenbank verhindert die Wiederherstellung nicht mehr,
  und eine volle Platte gilt nicht als Schaden.
- **[Scope]** TCMS-Sicherung: Der lokale Dump entsteht auch ohne erreichbaren Bucket, und die
  Rotation läuft nach gescheitertem Dump oder Upload weiter. Nicht hochgeladene Dumps sind
  gekennzeichnet, erscheinen in `doctor` und werden nachgeladen.
- **[Scope]** Externes Tax-CMS: `deploy` und `update` legen kein neues Schlüsselpaar mehr an,
  sondern nennen den fehlenden Wert. Ein neues Paar entsteht nur beim Einrichten, mit Warnung, wenn
  ein gültiger Schlüssel ersetzt wird.
- **[Scope]** `./taxtronik backup-full`: Wird ein verwaltetes Tax-CMS oder fibu danach nicht gesund,
  startet die Konsole trotzdem. Der Lauf endet mit Fehler, nennt jeden fehlenden Dienst mit dem
  Befehl zum Nachholen und lädt die versiegelte Sicherung weiterhin offsite hoch. Eine getrennte
  SSH-Verbindung oder wiederholtes Strg-C bricht den Wiederanlauf nicht mehr ab.
- **[Scope]** `./taxtronik backup-full` verweigert bei offenem Tax-CMS-Restore oder unbrauchbarer
  TCMS-Datenbank, bevor es Dienste stoppt. Das Archiv enthält den Sicherungsstempel des Tax-CMS und
  den Stand einer laufenden Token- oder Schlüsselrotation; damit beginnt `deploy` auf einem neuen
  Host nicht mit einer leeren Datenbank, und die Rotation lässt sich fortsetzen.
- Verwaltetes Tax-CMS: Den Migrationsschritt startet nur noch die Betriebs-CLI (`deploy`, `update`,
  `tcms setup`, `tcms restore`). Nach einem Datenverlust legte sonst schon ein Neustart von Hand ein
  leeres Tax-CMS an. `doctor` nennt zu einem gescheiterten Migrationsschritt den nächsten Befehl.
- Gescheiterter Rollback: Tax-CMS und fibu kehren unabhängig voneinander auf den letzten guten Stand
  zurück, auch nach getrennter Verbindung oder wiederholtem Strg-C; der ursprüngliche Exit-Code
  bleibt erhalten.
- Verwaltetes Traefik: Uploads dürfen bis zu 300 Sekunden dauern (vorher 60). Sechs große Uploads
  laufen gleichzeitig, weitere erhalten 429 statt eines Serverfehlers.
- **[Scope]** `AUDIT_ARCHIVE_MIN_AGE_DAYS`, `AUDIT_ARCHIVE_BATCH` und `AUDIT_ARCHIVE_MODE` erreichen
  den Worker im Compose-Betrieb und werden beim Start geprüft; die Archivseite nennt das
  eingestellte Mindestalter (Regel `AUDIT-ARCHIVE-001`, ungeprüfter Entwurf).
- **[Scope]** Die Bereitschaftsprüfung vor dem Deploy schlägt fehl, wenn der Object-Store das
  Löschen ablehnt, und nennt das liegengebliebene Testobjekt.
- `deploy`, `update` und `rollback` starten den n8n-Task-Runner mit. Bisher blieb er aus, und
  Workflows mit Code-Knoten hingen.
- Lehnt der Server einen Upload wegen zu vieler gleichzeitiger Uploads ab, bitten die
  Dokumentformulare in Kanzlei und Portal um einen neuen Versuch.
- Erinnerungen an Einspruchs- und Klagefristen: Fällt der Tageslauf an einem Vorlauftag aus, holt
  der nächste Lauf die Stufe nach, je Stufe einmal und nicht mehr nach Fristablauf (Regel
  `TAX-NOTICE-APPEAL-001`).
- Rückfragen zu einem Bescheid benachrichtigen Mandanten jetzt per E-Mail wie jede andere
  Anforderung (Regeln `TAX-NOTICE-DECISION-001`, `MAIL-OUTBOX-001`).
- **[Scope]** Kanzleiweite Hinweise: „Gelesen“ gilt je Person. Eine Warnung zum gescheiterten
  Mailversand bleibt für alle anderen offen, bis eine spätere Mail zum Vorgang angenommen oder
  verworfen ist (Regel `ACCESS-NOTIFICATION-RECIPIENT-001`).
- Pausierte Workflows laufen auch dann rechtzeitig weiter, wenn viele andere dauerhaft scheitern
  (Regel `WORKFLOW-LIFECYCLE-001`).
- Entwicklung unter Windows: `pnpm lint` meldet übernommene Pakete nicht mehr wegen ihrer
  Zeilenenden, und DB-Testläufe warnen vor einer Node-Fassung, die beim Verbindungsaufbau abstürzt.
- **[Scope]** Eingereichte Formulare mit Dateien der Schutzstufe Ohne lassen sich zurückgeben und
  aus dem Verlauf laden. Dasselbe gilt für Dokumente zur Bescheid-Rückmeldung und die Vernichtung
  älterer ungeschützter GwG-Fassungen (Regeln `YEAR-END-CAMPAIGN-001`, `TAX-NOTICE-DECISION-001`,
  `GWG-RETENTION-DESTRUCTION-001`).
- Vorlagen, Formulare, Steuertermine, BWA-Planungen, Benutzerrechte, Zuständige,
  Tax-CMS-Beschreibungen und -Würdigungen sowie die Formatierung eines Sachverhalts überschreiben
  keine zwischenzeitlichen Änderungen mehr. Die eigene Eingabe bleibt mit einem Hinweis stehen.
- Portal: Haben zwei Kontakte eines Mandanten dasselbe Formular offen, überschreibt keiner die
  Angaben des anderen. Der zweite erhält beim Speichern und Absenden einen Hinweis (Regel
  `FORM-SCHEMA-SNAPSHOT-001`).
- **[Scope]** Ist der Objektspeicher nicht erreichbar, melden Downloads, Vorschau, DSGVO-Auskunft,
  Umklassifizierung und die Übernahme von Dateien das verständlich und bitten um einen neuen
  Versuch, statt mit einem allgemeinen Fehler zu enden.
- **[Scope]** Postfach: Scheitert die Übernahme eines Anhangs, nennt die Meldung den Grund. Eine
  unterbrochene Übernahme lässt sich mit derselben Auswahl fortsetzen.
- Tax-CMS: Unzulässige Eingaben einer Durchführung nennen das betroffene Feld, in der Kanzlei und im
  Portal (Regel `TCMS-DIENST-001`).
- Wissensartikel zeigen Symbol und Bild eines Anhangs nach der neuesten Fassung.
- **[Scope]** Mandatsübergaben mit bis zu 200 Dokumentfassungen speichern und archivieren zügig,
  auch direkt nach einem großen Import oder einer Wiederherstellung. Die Datenbank prüft die Auswahl
  gebündelt (Regel `CLIENT-OFFBOARDING-001`).
- **[Scope]** Ein abgewählter E-Mail-Text eines Rechnungstyps bleibt auch nach einem Rückfall auf
  die vorige Version abgewählt.
- **[Scope]** Sanktionsprüfung, StBVV-Berechnungen, Postfachabruf, DSGVO-Export und
  VdB-Nachweisverlauf zeigen Zeitpunkte in Berliner Zeit. Bisher galt die Zone des Servers, am
  späten Abend erschien der Vortag (VDB-PREPARATION-001).
- **[Scope]** ZIP-Exporte (Sammel-Download, DATEV-Belegexport, Lohnexport, Übergabepakete) tragen in
  den Einträgen die Berliner Zeit. Bisher galt die Zone des Servers, am späten Abend erschien der
  Vortag. Die Dateiinhalte bleiben unverändert (DOC-VERSION-IMMUTABILITY-001).
- Portal, Seite „Steuer“: Eine Erstattung laut Bescheid steht als Erstattung in Grün statt als
  negative Nachzahlung in Rot. Beträge von 0,00 € sind farblich neutral, auch in der
  Erklärungsübersicht der Kanzlei.
- **[Scope]** Die Meldung zu überfälligen Rechnungen nennt den Bruttobetrag in deutscher
  Schreibweise (Regel `INV-DUE-OVERDUE-001`).
- GwG-Anteile, Auswertungen, Kontrastangabe und die PDF der Mandantenassistenz und Lohnerfassung
  zeigen Zahlen mit Dezimalkomma, die Bruttovergütung als Betrag mit zwei Nachkommastellen. Die
  Kurzangabe zum wirtschaftlich Berechtigten rundet den Anteil nicht mehr auf ganze Prozent (Regel
  `GWG-BENEFICIAL-OWNERS-001`).
- **[Scope]** Gebührenrechner: Ausgeblendete Angaben eines früheren Tatbestands sperren die
  Berechnung nicht mehr. Halbe Cent werden aufgerundet (ungeprüfte Produktannahme); gespeicherte
  Kalkulationen bleiben unverändert (Regel `STBVV-CALCULATION-001`).
- Steuererklärungen: Ein länger geöffnetes Formular überschreibt keine neueren Beträge und Notizen
  mehr. Das Speichern wird abgelehnt, wenn die Erklärung inzwischen geändert wurde.
- **[Scope]** Übergabeprotokoll und Struktur-PDF nennen Personen, Schutzklassen und Status in
  Leseform und Zeiten in Kanzleizeit. Begonnene Ablagen behalten ihren Inhalt (Regeln
  `CLIENT-OFFBOARDING-001`, `MANDATE-STRUCTURE-001`).
- Suche, Sanktionsabgleich, Gebührenkalkulationen, Bescheide, VDB-Vorbereitung, DSGVO-Anonymisierung
  und Meldungen zu unzulässigen Statuswechseln nennen Bezeichnungen und Namen statt interner Codes
  und Kennungen.
- Hinweise zu Urlaub, Abwesenheit, Bescheidfristen und Wiedervorlagen, Vertragszeiträume in den
  Einwilligungsoptionen und der Zeitraum einer Quantenlos-Ziehung nennen Daten in deutscher
  Schreibweise.
- **[Scope]** Die Meldung zu einem Bruch der Audit-Kette und der Test des Zeitstempeldienstes nennen
  den Zeitpunkt in Kanzleizeit statt in UTC (Regel `AUDIT-VERIFY-ALERT-001`).
- Interner Posteingang, Rückfragen zu Bescheiden und der Einwilligungsstand eines Mandanten zeigen
  Bezeichnungen, Dateigrößen und Daten in Leseform statt interner Codes (Regeln `MAIL-INBOX-001`,
  `TAX-NOTICE-DECISION-001`).
- Die Strukturseite nennt eine abgebrochene PDF-Ablage „noch unvollständig“ statt mit internem Code
  (MANDATE-STRUCTURE-001).
- Kommt beim Melden oder Nachreichen im Tax-CMS nur ein Teil der Anlagen an, bleiben die Dateien für
  den zweiten Versuch ausgewählt. Bisher standen die Namen noch da, gesendet wurde nichts. Auch
  „Entwurf speichern“ an einer Kontrolle verwirft gewählte Dateien nicht mehr.
- **[Scope]** Der Einwilligungskatalog und die Lohn-, Onboarding-, Profil- und Jahresformulare
  überschreiben keine Änderung einer anderen Person mehr, wenn sich die Seite bei offenen Eingaben
  neu lädt (DSGVO-CONSENT-SNAPSHOT-001, PAYROLL-INTAKE-001, WORKFLOW-DEPENDENCY-001).
- „Gespeichert.“ bleibt nach der ersten Übergabevorbereitung, bei VDB-Nachweisen, der GwG-Struktur,
  der Einrichtung des Tax-CMS und dem Signal-Zeitplan stehen und erhält den Tastaturfokus.
- **[Scope]** Lassen sich beim Mandatsabschluss einzelne Portal-Sitzungen nicht bestätigt
  widerrufen, bleibt der Hinweis darauf auf der Seite stehen. Bisher verschwand er mit dem Formular
  (CLIENT-OFFBOARDING-001).
- Der Rollenbereich einer wirtschaftlich berechtigten Person lässt sich nach einer Änderung ihrer
  allgemeinen Angaben ohne Neuladen speichern (GWG-BENEFICIAL-OWNERS-001).
- Struktur und Mandatsübergabe: „Gespeichert.“ nach dem Ablegen steht nicht mehr neben einer neuen,
  noch nicht abgelegten Fassung (Regeln `MANDATE-STRUCTURE-001`, `CLIENT-OFFBOARDING-001`).
- GwG-Prüfung: Eine Namensänderung bei einer Vertretung verwirft keine offenen Eingaben mehr in den
  Rollenbereichen und den Rechtsträger-Angaben. Rollen lassen sich auch direkt nach dem Speichern
  der Rechtsträger-Angaben ändern (GWG-BENEFICIAL-OWNERS-001).
- **[Scope]** GwG-Prüfung: Speichern ohne Änderung nimmt weder die Einreichung noch die
  Risikobewertung zurück, auch bei älteren mehrzeiligen Texten. Bisher ließ sich die Risikobewertung
  danach bis zum Neuladen nicht speichern (GWG-RISK-REVIEW-001, GWG-BENEFICIAL-OWNERS-001).
- GwG-Prüfung: Ein Rollenwechsel verwirft keine offenen Angaben derselben Person mehr.
  Abgeschlossene Prüfungen zeigen nur gespeicherte Werte (GWG-BENEFICIAL-OWNERS-001).
- **[Scope]** GwG-Prüfung: Unverändertes Speichern der Risikobewertung oder der Ausweisangaben nimmt
  weder die Einreichung noch die Prüfbestätigung zurück (GWG-RISK-REVIEW-001, GWG-OCR-ASSIST-001).
- **[Scope]** GwG-Prüfung: Erhält oder verliert eine Person die Vertretung, bleiben Ausweis,
  gewählte Person und übernommene Vorschläge bei ihr. Der Ausweis lässt sich danach ohne erneutes
  Speichern bestätigen (GWG-REPRESENTATIVE-AUTHORITY-001, GWG-IDENTIFICATION-EVIDENCE-001).
- GwG-Prüfung: Nimmt jemand eine Änderung zurück, bleiben Risikoformular und Ausweiskarte nicht mehr
  gesperrt. Eine Abweisung im Rollenbereich bleibt sichtbar, auch wenn er sich schließt
  (GWG-RISK-REVIEW-001, GWG-BENEFICIAL-OWNERS-001).
- GwG-Prüfung: Die allgemeinen Angaben einer nur mit Namen erfassten Vertretung lassen sich beim
  ersten Versuch speichern (GWG-REPRESENTATIVE-AUTHORITY-001).
- **[Scope]** GwG-Prüfung: Bei natürlichen Personen als Mandant zeigt die Personenkarte die
  Selbstauskunft. Bisher stand dort „Nicht erfasst“ (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Prüfung: Ein Ausweis lässt sich nur noch gegen die angezeigten Personenangaben
  bestätigen. Hat sie inzwischen jemand geändert, lädt die Seite den aktuellen Stand nach
  (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Prüfung: Der Ausweis einer Person mit Doppelrolle lässt sich ersetzen und als
  aktuell festlegen; ein vor der Vertretung erfasster bleibt ihr nach deren Ende erhalten
  (GWG-REPRESENTATIVE-AUTHORITY-001).
- **[Scope]** GwG-Prüfung: Wird eine Person entfernt, springt ihr Ausweis nicht mehr auf die einzige
  verbleibende (GWG-IDENTIFICATION-EVIDENCE-001).
- GwG-Prüfung: Scheitert ein Speichern an einer Änderung anderer, lädt die Seite nach und nennt den
  Grund auch dann, wenn die Person inzwischen entfernt ist (GWG-BENEFICIAL-OWNERS-001).
- `./taxtronik backup` schreibt die lokalen Dumps auch bei gestörtem Object Store und endet dann mit
  Fehler. Der Restore aus einer lokalen Datei läuft ohne Object Store.
- Die Sicherung erkennt ein zurückgespieltes Tax-CMS-Volume auch ohne Compose-Labels. Bisher meldete
  sie „noch keine TCMS-Daten“.
- **[Scope]** GwG-Prüfung: Eine Neuerfassung löst keinen inzwischen anderswo erfassten Nachweis mehr
  ab. Ersetzt wird nur der gezeigte Nachweis derselben Person (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Prüfung: Allgemeine Angaben werden nur gespeichert, wenn die Seite alle Rollen der
  Person zeigt. Bisher konnte sich nur eine von zwei Rollen ändern (GWG-BENEFICIAL-OWNERS-001).
- GwG-Prüfung: Der Ausweis einer Person mit kopiertem Namen (geschütztes Leerzeichen, zerlegter
  Umlaut) lässt sich bestätigen (GWG-IDENTIFICATION-EVIDENCE-001).
- GwG-Einladung: Wird sie wegen eines neueren Stands nicht versendet, nennt die Meldung den Grund
  und die Seite lädt nach, auch in der Mandatsanlage (GWG-SELF-ONBOARDING-001).
- Sicherung, Restore und Gesundheitsprüfung brechen ab, wenn der Object Store Verbindungen annimmt
  und nicht antwortet. Bisher blieb das Backup vor dem ersten Dump stehen.
- **[Scope]** GwG-Prüfung: Ergänzen, Lösen, Ersetzen und Festlegen eines Ausweises gelten nur noch
  für den gezeigten Stand. Hat ihn inzwischen jemand geändert oder bestätigt, lädt die Seite nach
  (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** Mandatsanlage: „Selbst erfassen“ löst eine inzwischen freigegebene GwG-Prüfung nicht
  mehr ab. Bisher wurde der Mandant dadurch inaktiv (GWG-SELF-ONBOARDING-001).
- GwG-Prüfung: Das Audit-Protokoll zählt bei Personen- und Rollenänderungen nur Ausweise, die vorher
  bestätigt waren (GWG-REPRESENTATIVE-AUTHORITY-001).
- Downloads großer Dokumente überstehen Pausen des Empfängers bis zehn Minuten. Bisher brachen sie
  nach 30 Sekunden ab.
- Der Health-Smoke nach Deploy, Update und Rollback endet auch dann, wenn die Anwendung Verbindungen
  annimmt und nicht antwortet.
- **[Scope]** Tax-CMS: Eine Störung bei einem Mandanten pausiert nur ihn. Alle pausieren erst, wenn
  fünf Mandanten nacheinander keine Antwort bekommen (TCMS-DIENST-001).
- nginx-Vorlage: `proxy_read_timeout` steht auf 300 Sekunden, weil einzelne Aktionen selbst bis zu
  60 Sekunden auf einen Dienst warten. Bestehende Konfigurationen von Hand anpassen.
- **[Scope]** GwG-Prüfung: Nach einer vernichteten Prüfung lässt sich eine neue beginnen. Bisher
  blockierte sie den Mandanten, wenn sie nie abgeschlossen oder zuletzt freigegeben war
  (GWG-RETENTION-DESTRUCTION-001, GWG-REVERIFICATION-VALIDITY-001).
- GwG-Prüfung: Ergänzen oder Lösen einer Ausweisdatei verwirft keine offenen Ausweisangaben mehr
  (GWG-IDENTIFICATION-EVIDENCE-001).
- GwG-Einladung: Fehlerhafte Angaben stehen am Feld, und beide Formulare nennen, dass nichts
  versendet wurde (GWG-SELF-ONBOARDING-001).
- **[Scope]** GwG-Vernichtung: Prüfungen lassen sich auch vernichten, wenn der Ausweis einer
  wirtschaftlich berechtigten Person aus Vorder- und Rückseite besteht. Bisher wies die Datenbank
  das ab, die Aufzeichnungen blieben gespeichert (GWG-RETENTION-DESTRUCTION-001).
- **[Scope]** GwG-Selbstauskunft: Ein Mandant kann sie mit den schon hochgeladenen Ausweisdateien
  erneut absenden. Bei Vorder- und Rückseite schlug das bisher fehl (GWG-SELF-ONBOARDING-001).
- **[Scope]** Mandatsanlage: Das Einladungsformular erscheint nur noch, wenn die Einladung möglich
  ist. Sonst nennt die Seite den Stand der GwG-Prüfung und den nächsten Schritt
  (GWG-SELF-ONBOARDING-001).
- **[Scope]** Mandantenakte: Die GwG-Karte zeigt eine vernichtete Prüfung als „Vernichtet“ statt mit
  ihrem früheren Status (GWG-RETENTION-DESTRUCTION-001).
- **[Scope]** GwG-Selbstauskunft: Der Mandant kann bei einer erneuten Selbstauskunft auch nur eine
  Ausweisseite austauschen. Der neue Ausweis löst den bisherigen derselben Person ab
  (GWG-SELF-ONBOARDING-001, GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Einladung: Der Link funktioniert auch, nachdem die Kanzlei einen Ausweis ersetzt
  hat. Hat eine Person mehrere aktuelle Ausweise, nennt die Seite das, statt eine unbrauchbare
  Einladung zu senden (GWG-SELF-ONBOARDING-001).
- **[Scope]** GwG-Prüfung: Nach dem Ende des Mandats bietet der Neustart einer Prüfung keine
  Einladung mehr an. Der Prüfverlauf zeigt vernichtete Prüfungen als „Vernichtet“
  (GWG-SELF-ONBOARDING-001, GWG-RETENTION-DESTRUCTION-001).
- **[Scope]** GwG-Selbstauskunft: Heißt bei einer natürlichen Person als Mandant genau eine erfasste
  Person wie sie, ist ihr Ausweis dort vorbelegt, und ein neuer löst ihn ab. Alte Ausweise behalten
  bei weiteren Selbstauskünften ihre Person, solange Kennung und Name gleich bleiben
  (GWG-IDENTIFICATION-EVIDENCE-001, GWG-SELF-ONBOARDING-001).
- **[Scope]** GwG-Einladung: Hat ein Ausweis mehr als zwei Dateien, nennt die Sperre den richtigen
  Ausweg (GWG-SELF-ONBOARDING-001).
- **[Scope]** GwG-Prüfung: Ein offenes Personenformular zeigt Änderungen von anderer Seite, bevor
  sich der Ausweis dagegen bestätigen lässt (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Vernichtung: Wurde ein Mandant nach der Bestätigung seines Ausweises umbenannt,
  lassen sich Beleg und Prüfung trotzdem vernichten. Bisher scheiterte der Abschluss, nachdem die
  Dateien gelöscht waren (GWG-RETENTION-DESTRUCTION-001).
- **[Scope]** GwG-Prüfung: Bei natürlichen Personen als Mandant lässt sich der Ausweis nur gegen die
  gezeigten Personenangaben bestätigen (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Prüfung: Ein geprüfter Rechtsträger lässt sich auf „natürliche Person“ umstellen.
  Bisher endete das Speichern mit „Datenbankfehler.“; Vertretungen bleiben jetzt in der bisherigen
  Prüfung (GWG-REPRESENTATIVE-AUTHORITY-001, GWG-REVERIFICATION-VALIDITY-001).
- GwG-Prüfung: Der Bereich einer Person klappt nach dem Bestätigen ihres Ausweises nicht mehr von
  selbst zu (GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** GwG-Prüfung: Nach dem Wechsel vom Rechtsträger zur natürlichen Person lässt sich die
  Selbstauskunft absenden und die bisherige Prüfung fristgerecht vernichten. Die Kanzlei kann
  übernommene Personen aus der offenen Prüfung entfernen (GWG-REPRESENTATIVE-AUTHORITY-001,
  GWG-RETENTION-DESTRUCTION-001, GWG-IDENTIFICATION-EVIDENCE-001).
- **[Scope]** Sanktions- und PEP-Prüfung: Vertretungen aus der Zeit als Rechtsträger zählen bei
  einer natürlichen Person nicht mehr (GWG-SCREENING-001, GWG-RISK-REVIEW-001).
- **[Scope]** Vollsicherung, Rollback und Tax-CMS-Restore: Ein zweites Strg-C verhindert den
  Wiederanlauf der Dienste nicht mehr. Ein Abbruch beim Checkout-Wechsel des Rollbacks stellt den
  bisherigen Stand wieder her.
- Betriebs-CLI: Bei offener Migration oder offenem Restore sperrt `./taxtronik compose` auch
  `scale`, `run` und die übrigen Startbefehle für App, Worker und n8n.
- **[Scope]** GwG-Prüfung: Eine Seite von vor dem Wechsel der Mandantenart speichert, reicht ein und
  entscheidet nichts mehr. Sie lädt nach der Abweisung den neuen Stand, auch zwischen juristischer
  Person und Personengesellschaft. Bisher galt eine Bewertung für den früheren Mandanten weiter,
  oder es erschien „Datenbankfehler.“ (GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RISK-REVIEW-001).
- GwG-Prüfung: Nach einer abgewiesenen Einreichung zeigt die Seite den Stand, auf den sich die
  genannten Mängel beziehen. „Als aktuell festlegen“ lädt neu, wenn die Person des Ausweises
  entfernt ist (GWG-RISK-REVIEW-001, GWG-IDENTIFICATION-EVIDENCE-001).
- GwG-Prüfung: Im Rollen- und im Einladungsbereich steht kein alter Abweisungsgrund mehr neben einer
  Erfolgsmeldung. Der Link einer zurückgezogenen Einladung verschwindet (GWG-BENEFICIAL-OWNERS-001,
  GWG-SELF-ONBOARDING-001).
- **[Scope]** Vollsicherung, Rollback und Tax-CMS-Restore: Auch ein zweites SIGTERM, etwa von
  `timeout`, verhindert den Wiederanlauf der Dienste nicht mehr. Nötig ist `env` aus coreutils ab
  8.31.
- **[Scope]** GwG-Prüfung: Auch die Übernahme einer Strukturversion verlangt die gezeigte
  Mandantenart und lädt nach einer Abweisung den neuen Stand (MANDATE-STRUCTURE-001,
  GWG-REPRESENTATIVE-AUTHORITY-001).
- **[Scope]** GwG-Prüfung: Ersetzt der Stand einer anderen Person eigene, noch nicht gespeicherte
  Eingaben zu Ausweis, Rechtsträger oder Anteil, nennt die Seite sie mit Feld und Wert
  (GWG-IDENTIFICATION-EVIDENCE-001, GWG-BENEFICIAL-OWNERS-001).
- Bricht die Verbindung ab, bleibt die Seite mit Meldung und Eingaben stehen. Bisher lud sie sich
  nach manchen Klicks und beim zeitgesteuerten Nachladen neu. Nach einem Update lädt eine offene
  Seite einmal vollständig neu, aber nicht, solange jemand tippt.
- Der Backup-Status meldet ohne Antwort des Servers keinen Abschluss mehr.
- **[Scope]** GwG-Prüfung: Eine Strukturversion lässt sich auch übernehmen, wenn eine frühere
  Übernahme für die angemeldete Person nicht einsehbar ist (MANDATE-STRUCTURE-001).
- Personalfragebogen: Der Arbeitnehmerlink der Kanzlei führt immer zum Mandantenportal. Bisher
  zeigte er auf die Kanzlei-Domain, die von außen gesperrt sein kann (PAYROLL-INTAKE-001).
- **[Scope]** GwG-Prüfung: Wird ein Ausweis ersetzt oder gelöst, nennt die Seite die dort noch nicht
  gespeicherten Eingaben, bis ein aktueller Ausweis derselben Person oder mit derselben
  Ausweisnummer sie zeigt (GWG-IDENTIFICATION-EVIDENCE-001).
- Betriebsdoku: Die Pfadlisten für getrennte Domains nennen auch Personalfragebogen, Audit-Prüfung,
  Ausweiserkennung und weitere öffentliche Pfade. Bestehende Proxy-Konfigurationen sind von Hand zu
  ergänzen.
- **[Scope]** Der Prüfer-Link zum Audit-Protokoll führt zum Mandantenportal. Bei getrennten Domains
  muss der Proxy dort `/audit-verify/*` durchlassen.
- **[Scope]** Betriebs-CLI: `deploy`, `update`, `rollback`, Sicherungen, Restores sowie Einrichtung,
  Abschalten und Rotationen des Tax-CMS laufen auf einem Host nie gleichzeitig, auch nicht neben dem
  Aufräumen eines abgebrochenen Laufs. `backup` und `backup-files` warten dafür bis zu einer Stunde;
  `tcms backup` ist ausgenommen.
- Betriebs-CLI: Reicht der Speicherplatz nicht, bleiben `.env`, Release-Stand und Rotationszustand
  unverändert, und der Befehl endet mit einem Fehler. Bisher konnten sie leer oder unvollständig
  sein.
- Betriebs-CLI: Eine Tax-CMS-Sicherung gilt auch bei vollem temporären Verzeichnis nicht als leer.
- Betriebs-CLI: Bricht die Ersteinrichtung ab, etwa auf voller Platte, bleibt keine halbe `.env`
  zurück, und der Assistent beginnt neu. Bisher galt sie als fertig, und `SECRET_BOX_KEY` fehlte auf
  Dauer.
- **[Scope]** Betriebs-CLI: Scheitert ein wiederholter Offsite-Upload, bleibt der Beleg des vorigen
  erhalten.
- Der tägliche Tax-CMS-Sicherungslauf löscht alte Sicherungen auch dann, wenn die Platte ganz voll
  ist.
- Der interne Posteingang blättert durch alle Nachrichten statt nur die letzten 100 zu zeigen. Er
  nennt Nachrichten mit einem Anhang, der noch keinem Mandanten zugeordnet ist, und zeigt sie auf
  Wunsch allein (MAIL-INBOX-001).
- Rückmeldungen: Bescheid und Workflow werden nach dem Mandanten gewählt, auch ältere sind
  erreichbar; die Auswahl nennt Steuerart, Zeitraum und Bescheiddatum. Antworten ohne Kanzleiprüfung
  stehen zuerst, die Liste blättert (TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001).
- **[Scope]** Beim Löschen eines Ordners ziehen auch Dokumente in den übergeordneten Ordner um, die
  die löschende Person nicht sehen darf. Bisher verloren sie ihren Ordner
  (RISK-CONFIDENTIAL-ANALYSIS-001).
- **[Scope]** Ein Ordner mit einem vernichteten GwG-Beleg lässt sich wieder löschen. Der
  Vernichtungsnachweis bleibt im Übrigen unveränderlich (GWG-RETENTION-DESTRUCTION-001).
- Mandantenportal: Terminanfragen, hinterlegte Unterlagen, Rückmeldungen und Stammdaten-Änderungen
  sind vollständig erreichbar, Offenes steht zuerst.
- Abwesenheiten, DSGVO-Anfragen, Stammdaten-Änderungen, Einwilligungen, Sanktions- und
  PEP-Prüfläufe, Gebührenkalkulationen, Telefonzettel, Vollmachten und Wissensdatenbank blättern mit
  Gesamtzahl. Bisher fehlten ältere Einträge ohne Hinweis. Die Vertretungssicht zeigt jede offene
  Anforderung (ABSENCE-CALENDAR-001).
- Mandantenakte: Offene Wiedervorlagen, Telefonzettel und Pendelordner sind vollständig, von offenen
  Terminanfragen erscheinen die neuesten 100 mit der Gesamtzahl, das Workflow-Archiv blättert. Bei
  gekürzten Listen führt ein Link zum Rest, bei Telefonzetteln nur zu denen des Mandanten
  (REMINDER-TICKET-001).
- Kalender, Dashboard, Subsumtion, Ticketverlauf und Dokumentauswahlen lassen keine Einträge mehr
  ohne Hinweis weg.
- Workflow-Abhängigkeiten: Die Bereitschaft berücksichtigt auch Schritte jenseits der 1.000
  neuesten, eine Suche macht ältere wählbar. VDB-, Struktur- und Übergabeseite zeigen ihren gesamten
  Verlauf (WORKFLOW-DEPENDENCY-001, VDB-PREPARATION-001).
- Quantenlos: Die Liste blättert durch alle Ziehungen. Bisher waren Treffer und Nachweisprüfung nur
  für die zehn neuesten erreichbar (TCMS-SAMPLE-PROOF-001).
- Tax-CMS: Die Durchführungen eines Mandanten blättern und haben den Filter „Fällig in 14 Tagen“, zu
  dem das Cockpit bei gekürzter Karte führt. Als Quelle einer Feststellung ist jede passende
  Durchführung wählbar, ältere Freigabeschritte lassen sich aufklappen. Das Audit-Protokoll sucht
  den Mandanten im ganzen Bestand, das Mandantenportal sagt, wenn es nicht alle Meldungen zeigt
  (TCMS-DIENST-001).
- ZIP-Download: Dokumente ab dem 501. und Ordner ab dem 201. der Auswahl fehlen nicht mehr ohne
  Hinweis im Archiv (DOC-VERSION-IMMUTABILITY-001).
- Tax-CMS-Cockpit: Die Zahl der Durchführungen, die auf Gegenzeichnung warten, stimmt auch außerhalb
  des Wirksamkeitszeitraums (TCMS-DIENST-001).
- **[Scope]** Nach einem Restore sendet TaxTronik Mails, automatische Anforderungen und
  n8n-Ereignisse nicht erneut, die zum Sicherungszeitpunkt noch warteten. Der Restore hält sie an
  und meldet die Anzahl; die Kanzlei gibt sie einzeln frei (Regeln `MAIL-OUTBOX-001`,
  `TAX-DEADLINE-AUTOREQUEST-001`, `WORKFLOW-LIFECYCLE-001`).
- n8n: Verlorene Zustellungen werden auch dann wieder eingereiht, wenn mehr als 500 andere warten.
  Die Übersicht zählt alle nicht zugeordneten Ereignisse.
- **[Scope]** Dauerhaft scheiternde Aufträge halten andere nicht mehr auf: Zustellmeldungen an das
  Tax-CMS und der Hinweis auf hängende Mailversuche erreichen auch die Einträge dahinter (Regel
  `MAIL-OUTBOX-001`).
- Die Sichtung einer Rückmeldung und der Sammelabschluss überschreiben keine Anforderung mehr, die
  schon zurückgezogen oder geschlossen ist. Eine zweite Sichtung derselben Antwort wird abgewiesen
  (Regeln `REQ-LIFECYCLE-001`, `CLIENT-FEEDBACK-001`).
- Das Update sperrt den Eingangskorb auch bei sehr vielen gespeicherten Nachrichten nur kurz
  (Migration `20261222108000_inbound_message_body_truncated`).
- `./taxtronik restore --list` nennt jede Sicherung. Bisher fehlten ab der 51. alle älteren, obwohl
  die Zahl darüber sie mitzählte.
- CI: „Unit Tests (ohne DB)“ hat 25 statt 15 und „Upgrade-Pfad“ 35 statt 20 Minuten. Grün
  brauchten sie am 19. Dezember 2026 schon 13,2 bis 14,9 bzw. 18,9 bis 20,0 Minuten (Läufe 2336,
  2339, 2342); Lauf 2342 brach in den Unit-Tests am Limit ab.
- DB-Tests: `apps/web`, `apps/worker`, `packages/evidence` und `packages/mail` setzen wie
  `packages/db` ein Hook-Limit von 60 Sekunden. Der Fixture-Hook von
  `invoice-overdue-check-db.test.ts` (lokal 0,4, grün in CI bis 4,5 Sekunden) riss in der
  Push-CI 1797 auf `main` unter Runner-Last die Vitest-Vorgabe von 10 Sekunden.
- Release: Der Strukturtest der Release-Gates (`check-release-gates.test.mjs`) setzte seinen
  Prüfanker noch auf das frühere Zeitlimit des E2E-Jobs (45 statt 60 Minuten, seit `2264b761`)
  und wäre im Release-Workflow gescheitert; er läuft nur dort.
- CI: Die Image-Jobs `web` und `worker` (`build-images.yml`) haben 35 statt 20 Minuten. Grün
  lagen sie zuletzt knapp unter 20 Minuten (web 19,8 in Lauf 2320); die Läufe 2309, 2323, 2326 und
  2335 brachen mitten im Build am Limit ab, `pnpm install` im Image brauchte dort 9 bis 13 Minuten
  ([Prüfbericht](docs/reviews/2026-12-19-wacklige-ci-tests.md)).
- CI-Tests: Fünf zufällig rote Tests warten auf das tatsächliche Ende des Vorgangs statt auf
  eine Zeitannahme; das Produktverhalten bleibt gleich
  ([Prüfbericht](docs/reviews/2026-12-19-wacklige-ci-tests.md)). Die E2E-Telefonnotiz lädt erst
  nach der Antwort der Server-Aktion neu; bisher brach das Neuladen das Speichern ab (Läufe 2244,
  2268, 2294, 2300). Die Magic-Link-Prüfungen fragen MailHog bis zum Eintreffen der Mail ab statt
  einmal nach 2 Sekunden (Lauf 2291); die Rate-Limit-Prüfung wartet je Anfrage die Antwort ab.
  Der TCMS-Formulartest sendet im Layout-Effekt ohne verschachteltes `act()` (Läufe 2234, 2268,
  TCMS-DIENST-001). Der Test der Ticketnummern wartet alle 16 Schreiber ab und gibt ihrer
  Warteschlange 15 Sekunden Sperrbudget; das Budget der App-Rolle bleibt 5 Sekunden (Lauf 2310,
  REMINDER-TICKET-001). Der Sammel-Download-Test hält seine Anfrage bis nach dem Abbruch
  (FK-EXC-20261219-731).
- DB-Tests: `packages/db` setzt ein Hook-Limit von 60 Sekunden. Bisher galt für `beforeAll` und
  `afterAll` die Vitest-Vorgabe von 10 Sekunden; `staff-search-candidates.test.ts` legt dort 205
  Dokumente einzeln an (grün etwa 7 Sekunden) und riss das Limit unter Runner-Last mehrfach
  (CI-Läufe 2226, 2229, 2247 und 2251 am 18. Dezember 2026).
- CI: Der Job „Migrations, RLS, Drift“ hat 35 statt 20 Minuten. Am 18. Dezember 2026 brauchte er
  grün bereits 19,8 Minuten (Läufe 2239 und 2258); die Läufe 2262 und 2268 brachen mit bis dahin
  grünen Tests am Limit ab.
- Portal: Nicht vorhandene Seiten antworten mit HTTP 404 statt 200 (`loading.tsx` entfernt);
  Prüferansicht mit 404 bei ausgeschaltetem Modul und bei einer Freigabe, die fibu nicht mehr
  gelten lässt (E3.2, K-T14, K-R04; [Prüfbericht E3](docs/reviews/2026-12-18-fibu-e3-befunde.md)).

- Gebundene Dokumente: Die Versions-Route bildet `FIBU_DOCUMENT_LOCKED` auf 409 ab; Löschen,
  Umklassifizieren und Versionieren prüfen die fibu-Bindung vorab (F6).

- **[Scope]** E-Rechnung: In XML 1.0 unerlaubte Steuerzeichen (etwa aus Word kopiert) landen
  nicht mehr in der XRechnung; der Kontoinhaber (BT-85) ist der Name aus den
  Kanzlei-Stammdaten statt des Banknamens ([Prüfbericht](docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md)).
- **[Fristen]** Der Tagesabschluss der Fristenkontrolle erfasst Anforderungen mit Uhrzeit am
  Berliner Tag ihrer Fälligkeit. Eine abends fällige Anforderung fehlte bisher im Abschluss
  dieses Tages und erschien am Folgetag als überfällig (TAX-CONTROL-STATUS-001).
- **[Scope]** Ein versendeter Korrekturbeleg lässt sich nicht mehr erneut stornieren. Bisher
  entstand dabei eine Forderung, die als Korrekturbeleg galt und weder überfällig wurde noch
  im Umsatz erschien (INV-STORNO-REFERENCE-001).
- **[DSGVO]** Der Löschlauf bestimmt das Jahresende für abgeschlossene Anforderungen in
  Berliner Zeit und löscht dadurch nicht mehr bis zu ein Jahr zu früh. Bricht ein Lauf ab,
  erhalten die bereits vollzogenen Löschungen trotzdem ihren Audit-Eintrag
  (DSGVO-OPERATIONAL-RETENTION-001).
- **[GwG]** Die Ablaufprüfung der Ausweise wertet abgelöste Nachweise nicht mehr aus. Bisher
  entstanden für einen bereits ersetzten Ausweis weiter Hinweise und neue Anforderungen
  (GWG-IDENTIFICATION-EVIDENCE-001).
- Wiedervorlagen und überfällige Pendelordner eines ausgeschiedenen Mitarbeiters gehen an
  berechtigte Admin- und Partner-Konten. Ein Fehler bei einer Kanzlei hält den Erinnerungs-
  und den Löschlauf der übrigen nicht mehr auf.
- Der Fortsetzungslauf pausierter Workflows bleibt nicht mehr an Instanzen einer Kanzlei mit
  abgeschaltetem Modul hängen.
- Dokumente mit einem DEL-Zeichen im Titel lassen sich wieder herunterladen und anzeigen.
- Beim Schließen eines Dialogs ist die Seite dahinter sofort wieder bedienbar und
  für Hilfstechnik sichtbar. Bisher konnte eine gleichzeitig eingeblendete
  Erfolgsmeldung kurzzeitig in einem noch gesperrten Hintergrund stehen.
- **[BWA]** Der Planvergleich addiert in Cent. Vier Kostenpositionen mit zusammen 0,50 Euro
  werden auch an der Halbeurogrenze mit 1 Euro angezeigt. Die Rechnung folgt der
  Speichergenauigkeit der einzelnen Planpositionen (BWA-PROJECTION-001).
- **[TCMS]** Bei einer Bestätigungsrückfrage bleibt der beim ersten Klick angezeigte
  Stand gebunden, auch wenn sich das Formular während des Dialogs aktualisiert
  (TCMS-DIENST-001).

- Personenübersicht, Ausweisdetail und Bestätigung prüfen das Ablaufdatum
  gemeinsam nach Berliner Zeit. Der Personalfragebogen lässt den heutigen
  Berliner Tag als Geburtstag zu. Der Abwesenheitskalender wechselt pünktlich
  am Montag auf die neue Woche und zeigt offene Abwesenheiten bis einschließlich
  heute (GWG-IDENTIFICATION-EVIDENCE-001, PAYROLL-INTAKE-001, ABSENCE-CALENDAR-001).
- Datumsvorschläge der Telefonnotiz und der Stundenabrechnung folgen dem
  Berliner Kalendertag. Wiedervorlagen in Akte und Übersicht werden ab dem
  Folgetag als überfällig angezeigt. Die neue BWA-Planung wechselt in Kanzlei
  und Portal rechtzeitig auf das nächste Planjahr (REMINDER-TICKET-001,
  INV-NUMBER-ALLOCATION-001, BWA-PROJECTION-001).
- Kanzleitermine, Terminwünsche und Anforderungsvorlagen zeigen und
  übermitteln Berliner Ortszeiten auch in Browsern mit anderer Zeitzone
  (APPT-BERLIN-WALLCLOCK-001, REQ-LIFECYCLE-001). Workflowpausen und
  Pendelordner prüfen den frühesten Tag beim Absenden (WORKFLOW-LIFECYCLE-001,
  TAX-CONTROL-STATUS-001).
- Das Vollmachtsformular schlägt den aktuellen Berliner Tag vor. In
  VDB-Nachweisen und beim Mandatsende nehmen Formular und Server diesen Tag
  ab Berliner Mitternacht an (POA-LIFECYCLE-001, VDB-PREPARATION-001,
  CLIENT-OFFBOARDING-001, CLIENT-MANDATE-LIFECYCLE-001).
- **[Scope] [TCMS]** Kontrolldurchführungen öffnen ihren Editor auch mit
  gespeicherten Werten. Breite Kontroll- und Risikotabellen scrollen innerhalb
  der Karte. Die Leitfadenverwaltung erscheint für Admin und Partner bei
  freigeschaltetem Modul (TCMS-DIENST-001, KNOWLEDGE-CONTEXT-001).
- Allgemeine Aktionsformulare, Tax-CMS-Formulare und die GwG-Nachweiserfassung
  nehmen die nächste Eingabe an, sobald das Ergebnis der vorherigen sichtbar ist.
  Ein Doppelklick während des Sendens bleibt gesperrt
  (TCMS-DIENST-001, GWG-IDENTIFICATION-EVIDENCE-001).
- Nach einem Speicherfehler in den Kanzleieinstellungen gibt die zentrale
  Speichern-Schaltfläche das Formular mit den vorhandenen Eingaben wieder frei.
- Im Dashboard und im Editor für die Mandantenakte bleiben per Tastatur
  übernommene Größen und Positionen erhalten. Beim Verschieben oder
  Vergrößern einer Kachel werden auch die ausgewichenen Nachbarkacheln gespeichert.
  Eine vollständig verlinkte Dashboard-Kachel lässt sich im Editor verschieben,
  ohne dass der Browser dabei den Link öffnet.
- Die lokale Ausweiserfassung hält einen Nummernvorschlag zurück, wenn ein
  zusätzlich gelesenes Zeichen die Feldgrenze der maschinenlesbaren Zone
  verschiebt oder die lesbare Gesamtprüfziffer widerspricht (GWG-OCR-ASSIST-001).
- Kalender zeigen alle Einträge dichter Tage. Workflow-Vorlagen behalten
  Start- und Bearbeitungsaktionen auf kleinen Bildschirmen, Kennzahlen bleiben
  lesbar und Mandantenfilter lassen sich zurücksetzen. Beide Dashboard-Kacheln
  führen zur gezählten Auswahl an Anforderungen oder offenen Stammdaten-Anträgen
  (REQ-LIFECYCLE-001, ACCESS-CLIENT-MODE-001).
- Abgebrochene Anforderungen sind auf der Portalstartseite erkennbar. Pflichtbelege,
  Logo-Uploads, Dokumentaktionen und Ticket-Erwähnungen sind per Tastatur
  erreichbar. Die Dokumentenablage hat eine Seitenüberschrift und die
  Mandantenpost einen eindeutigen Hauptbereich. Die RSS-Verwaltung öffnet sich
  unabhängig von der Kachelgröße (FORM-PRESUBMIT-UPLOAD-001, REMINDER-TICKET-001).
- **[Scope]** Beide Rechnungsmasken zeigen auf dem Handy vollständige Positions-
  und Steuerfelder. Datums-Vorbelegungen für Rechnungen und Wiedervorlagen
  verwenden den Berliner Kalendertag. BWA-Vergleiche, Audit-Hashes, Kopfaktionen
  der Mandantenakte und die Länderauswahl im GwG-Einstieg bleiben mobil lesbar.
  Auch die Bearbeitungsfelder für BWA-Planungen, das Dokumentenregal der Akte
  und die Ansichtenwahl im Subsumtionseditor passen in die mobile Ansicht.
  In den Steuerunterlagen, bei den Workflow-Schritten und beim Widerruf einer
  Vollmacht erhalten die Eingaben und Aktionen auf dem Handy eigene Zeilen.
  Der Personalfragebogen bietet einen eingelösten Einstieg kein zweites Mal an
  (INV-NUMBER-ALLOCATION-001, BWA-PROJECTION-001, GWG-SELF-ONBOARDING-001,
  PAYROLL-INTAKE-001).

- Eine Umklassifizierung (Retag) senkte das gespeicherte Aufbewahrungsende
  einer GoBD-Akte, wenn eine spätere Version es bereits angehoben hatte. Die
  Akte zeigte dann ein zu frühes Datum, etwa 2029 statt 2033; der Object-Lock
  der späteren Version blieb unverändert. Der Retag verlängert jetzt nur noch
  (`DOC-RETENTION-CLASS-001`).
- Die SQL-Gegenproben der Browsertests verwenden dieselbe konfigurierte
  Datenbank wie die Anwendung. Bei widersprüchlichen Datenbanknamen bricht
  die Testvorbereitung vor der ersten Abfrage ab.
- Der Release-Test prüft vor dem Start, ob der Docker-Daemon erreichbar und
  die Umgebung frei ist. Bei Abbruch bleiben vorhandene Container und Volumes
  erhalten. Jeder Testlauf verwendet eigene Projektnamen und Image-Tags und
  initialisiert die Schutz-Buckets vor dem Start von Web und Worker.
- **[Scope] Sofortige Wiederanmeldung.** Nach einer Abmeldung konnten Staff
  und Portal eine erfolgreiche Wiederanmeldung in derselben Sekunde sofort
  wieder verwerfen. Neue Sitzungen berücksichtigen den ursprünglichen
  Anmeldezeitpunkt millisekundengenau (`ACCESS-TENANT-RLS-001`).

- **[Scope] Restore-Selbsttest.** Jeder Lauf erhält eine eigene temporäre
  Datenbank. Bei einer Namenskollision bleibt die vorhandene Datenbank
  erhalten. Leere Audit-Logs werden als fehlender Kettennachweis ausgewiesen.
  Die CI prüft die Wiederherstellung zweier verketteter Ereignisse gegen
  eine vorab festgehaltene Quellspitze und einen abweichenden Kontrollwert
  (`BACKUP-DRILL-INTEGRITY-001`, `AUDIT-HASH-CHAIN-001`).
- **BWA-Jahreshochrechnung.** Kanzlei- und Portalansicht verwenden für die
  lineare Hochrechnung die jüngste unterjährige BWA, die vollständig im
  Zieljahr liegt. Nach dem Berliner Jahreswechsel zeigt das Dashboard sofort
  das neue Jahr. Jahresschätzungen enthielten zuvor unter Umständen Monate
  des Folgejahrs (`BWA-PROJECTION-001`).
- **[Scope] Aufbewahrung und Redaktion.** Bei Zeitpunkten zwischen Berliner
  und UTC-Jahreswechsel gilt das deutsche Kalenderjahr für GoBD- und
  GwG-Schutzfristen, GwG-Vernichtung und die personenbezogene Redaktion nach
  Mandatsende. Ein betroffener Fall konnte bisher ein Jahr zu früh fällig
  werden. Zwei Migrationen gleichen die Datenbankprüfungen an und heben zu
  kurze berechenbare Fristen bestehender TCMS-GwG-Belege an. Für vorhandene
  GoBD-Objektversionen beschreibt die Modulbeschreibung zum Dokumentenarchiv
  die Prüfung der gespeicherten Locks (`DOC-RETENTION-CLASS-001`, `DOC-OBJECT-LOCK-001`,
  `GWG-RETENTION-DESTRUCTION-001`, `TCMS-NACHWEIS-001`,
  `DSGVO-MANDATE-ANONYMIZATION-001`, `POA-SIGNER-RETENTION-001`,
  `CLIENT-MANDATE-LIFECYCLE-001`).
- **[Scope] StBVV.** Die elektronische Dokumentenpauschale lässt mehrere
  dokumentierte Arbeitsgänge derselben Angelegenheit zu. Der Rechner
  berücksichtigt je Arbeitsgang die 5-Euro-Grenze nach VV 7000 Nr. 2 RVG
  und einen gegebenenfalls höheren Scan-Mindestbetrag in ganzen Cent
  (`STBVV-CALCULATION-001`).

- **[Scope]** Kanzlei- und Portalansicht berücksichtigen bei der Anzeige
  überfälliger Rechnungen denselben Stornobezug wie der Worker.
  Storno- und Korrekturbelege erscheinen damit nicht mehr als überfällig
  (`INV-DUE-OVERDUE-001`).
- Fristen berücksichtigen die regionalen Einführungsjahre und einmaligen
  Feiertage, darunter den 8. Mai 2025 in Berlin. Bei beratenen kalenderjährigen
  Jahreserklärungen berücksichtigt die Berechnung auch die Sonderfrist für 2019. Erfasste Abgabetage und Wiedervorlagen weisen unmögliche Kalenderdaten
  ab. Termine und personenbezogene Tagesgrenzen berücksichtigen die Berliner
  Zeitumstellung (`TAX-DEADLINE-WORKDAY-001`, `TAX-DEADLINE-ANNUAL-001`,
  `TAX-CONTROL-STATUS-001`).
- Die BWA-Steuerschätzung prüft Zeitraum, Tarifjahr und Hebesatz. Für
  unvollständige Kalenderjahre und nicht unterstützte Eingaben weist die
  Oberfläche die fehlende Berechnungsgrundlage aus
  (`BWA-TAX-ESTIMATE-001`).
- **[Scope]** Datenbank- und Dateisicherungen melden Fehler beim Erzeugen,
  Prüfen und Veröffentlichen. Ein fehlgeschlagener Bucket-Export oder eine
  fehlgeschlagene Docker-Volume-Abfrage verhindert die Erfolgsmeldung.
  Der TCMS-Zeitplan erhält fremde Cronjobs auch bei Lesefehlern oder
  unvollständigen Blockmarkierungen. Beim Entschlüsseln einer Vollsicherung
  prüft der Operator auch die Haupt- und n8n-Dumps. Ein gültig signiertes
  Archiv mit fehlendem oder leerem Dump wird als unvollständig gemeldet.
- Verschachtelte Dialoge und Bestätigungen führen den Tastaturfokus zum
  passenden Auslöser zurück. Ein Fehler beim Nachladen von Benachrichtigungen
  bleibt sichtbar. Im Portal-Kalender bleiben kopierte mehrzeilige Titel und
  Ortsangaben gültige iCalendar-Textfelder.
- Gespeicherte Filteransichten behalten Änderungen aus parallelen Tabs.
  Ist der Browserspeicher voll, bleibt die Auswahl im laufenden Tab nutzbar.
  Die GwG-Ausweisvorschau gibt ihren lokalen Bildspeicher beim Schließen frei
  (`ACCESS-SEARCH-SCOPE-001`, `GWG-SELF-ONBOARDING-001`).

- CI-E2E: Nach einem reinen pnpm-Update lief `15-search-notifications-a11y`
  in CI-Lauf 1207 in den 180-s-Timeout, weil `page.goto` auf `networkidle`
  wartete und Playwright verworfene Next-Prefetches dauerhaft als offen zählte.
  Keine der 51 Stellen wartet mehr darauf: Eine Seite gilt als bereit, wenn das
  Dokument geladen ist, kein `aria-busy`-Platzhalter mehr steht und React den
  Inhalt hydriert hat (`tests/helpers/page-ready.ts`). Die Staff-Anmeldung
  wartet zusätzlich auf die Antwort der Sicherheitsschlüssel-Abfrage, die
  GwG-Axe-Prüfung auf geladene Ausweisvorschauen. Bestehende Assertions bleiben
  unverändert; `guard:paranoid-e2e` verbietet `networkidle` in den E2E-Quellen.
- **[GwG]** Die Kanzleiansicht zeigte eine nie abgeschlossene Einladung nach
  Ablauf weiter als „Versendet“ bzw. „In Bearbeitung“ mit „Zurückziehen“, solange
  der Link nicht noch einmal aufgerufen wurde. Sie erscheint jetzt als
  „Abgelaufen“ (auch „Gültig bis … · abgelaufen“) und zählt nicht mehr als offene
  Einladung; Daten werden dabei nicht gelöscht (GWG-SELF-ONBOARDING-001).
- Ordnerbäume (Dokumente der Mandantenakte, Verschieben-Dialoge): Eine
  Ordnerzeile war ein `role="button"` mit weiteren Buttons darin (Aufklappen,
  Unterordner, Umbenennen, Löschen), die ein Screenreader nicht einzeln
  ansteuern konnte; Auswahl und Aktionen sind jetzt nebeneinanderliegende
  Buttons. Die Ordneraktionen erscheinen auch bei Tastaturfokus, nicht nur bei
  Mausberührung.
- Die Image-Builds (Web und Worker) versuchen `corepack install` bis zu dreimal
  mit 15 bzw. 30 Sekunden Pause; bisher brach ein einzelner Timeout der
  npm-Registry beim Laden der pnpm-Binary den ganzen Build ab. Der Docker-Guard
  prüft die Wiederholung.
- Im persönlichen barrierearmen Anzeigemodus zerreißen Buttons, Navigation,
  KPI-Labels und Kontomenü Wörter nicht mehr ohne Trennstrich („Anlege|n“,
  „MANDANT|EN“); nur E-Mail-Adressen und, unter 640 px Breite, Buttons dürfen
  weiter überall umbrechen, damit nichts seitlich übersteht. Im Portal
  umbricht die Zeile „Benachrichtigungen per E-Mail erhalten“/„Speichern“. Der
  Stepper (z. B. n8n-Einrichtung) bricht ganze Schritte in die nächste Zeile
  statt die Schrittnamen zu quetschen, und die Gruppenüberschriften der
  Seitenleiste werden nach Silben getrennt („KANZLEIORGANISA-TION“).
- Die Dokumententabelle der Mandantenakte bleibt in ihrer Spalte und scrollt
  bei Bedarf in der Karte; bisher schob sie Datum, Aktionen und „Gelöschte
  anzeigen“ rechts aus dem sichtbaren Bereich.
- Offene Terminanfragen in der halben Cockpit-Karte stehen über statt neben
  den Buttons „Annehmen“/„Ablehnen“ (Container-Query statt Fensterbreite);
  bisher wurde der Anfragetext auf eine schmale Spalte gequetscht.
- Bestätigungs- und Eingabedialoge (`ConfirmModal`, `InputModal`, u. a. Vollmacht
  widerrufen, Portal-Kontakt anonymisieren) zeigen eine Fehlermeldung erst zusammen
  mit dem wieder bedienbaren Button; bisher stand sie kurz neben „Bitte warten…“, und
  ein erneuter Versuch ließ die alte Meldung bis zum Ergebnis stehen.
- **[Scope]** Die GwG-Vernichtung löscht freigegebene Tax-CMS-Verweise vor den Versionen;
  bisher scheiterte der letzte Datenbankschritt nach dem Löschen der Bytes
  (GWG-RETENTION-DESTRUCTION-001).
- **[TCMS]** Dauert die Ablage der Anlagen einer Portal-Meldung länger als
  die Lease von zehn Minuten und übernimmt in dieser Zeit eine Klärung oder
  ein erneutes Absenden den Vorgang, sendet der ursprüngliche Versuch nicht
  mehr („wird gerade übermittelt“) und gibt seine nie gesendeten Anlagen frei;
  bisher blieben danach gebundene Dateien als „ungeklärt“ liegen
  (TCMS-NACHWEIS-001).
- **[TCMS]** Das Zuordnen einer ungeklärten Anlage zu einem Ereignis prüft
  neben der Dokument-ID auch den SHA-256 in der Antwort des Tax-CMS, wie die
  Datei-Route (TCMS-NACHWEIS-001).
- **[TCMS]** Einrichtung: Unbekannte Personen bietet der Kontrollschritt
  nicht mehr als wählbares „—“ an; Pflichtrollen zeigen nur einen gesperrten
  Platzhalter, Vertretung und Gegenzeichnung „keine Vertretung“ bzw. „keine
  Gegenzeichnung“, eine Freigabe ohne Empfänger „der noch zu wählenden
  gesetzlichen Vertretung“ (TCMS-DIENST-001).
- **[TCMS]** Eine Freigabe einer Tax-CMS-Verknüpfung ohne Grund weist die
  Datenbank jetzt ab: Die CHECK-Bedingung ergab mit `release_reason` NULL
  NULL und galt damit als erfüllt (Migration 20261020200000,
  TCMS-NACHWEIS-001).
- **[GwG]** Die GwG-Pflichtvernichtung von Datei-Belegen ist wieder
  ausführbar: Der DB-Claim liefert `void`, das Prisma 7 nicht lesen konnte;
  jede Vernichtung (und damit die DSGVO-Anonymisierung, die vernichtete Belege
  voraussetzt) scheiterte am Claim. Ein Guard verbietet solche Lesezugriffe im
  ganzen Repository (RT3B-K-02, GWG-RETENTION-DESTRUCTION-001).
- **[TCMS]** Ein als Nachweis oder Meldungsanlage im Tax-CMS verknüpftes
  Dokument lässt sich nicht mehr zum GwG-, Personal- oder privaten Dokument
  umklassifizieren (Ablage und Datenbank, jede Rolle), und die
  GwG-Pflichtvernichtung löscht seine Bytes nicht: Aktion und DB-Claim weisen
  es vor jedem Object-Store-Löschen ab (RT3B-K-01, TCMS-NACHWEIS-001,
  GWG-RETENTION-DESTRUCTION-001).
- **[TCMS]** Die Prüfung der Audit-Hashkette endet nach höchstens rund 50
  Sekunden mit „nicht abgeschlossen“, statt bis zu 50 Fortsetzungen à 10
  Sekunden über das Zeitlimit des Proxys hinaus zu laufen (Hinweis aus RT3B).
- **[TCMS]** Texte aus dem Tax-CMS (Titel, Namen, Freitexte, Begründungen,
  Dateinamen, Listen) erscheinen auf allen TCMS-Seiten von Kanzlei und Portal
  richtungsisoliert (`<bdi>` bzw. `dir="auto"`): Richtungsmarken im Text ordnen
  Nummern, Labels und Satzzeichen der umgebenden Zeile nicht mehr um.
  Dateinamen kommen zusätzlich aus der eigenen Ablage bzw. bereinigt
  (RT3B-K-04, unter „Sicherheit“).
- Tests: DB-Negativtests konnten über den Codeausschnitt in der Meldung von
  Prisma grün bleiben, obwohl die geprüfte Regel nicht griff. Drei Tests
  bestanden nur so (GwG-Tenant-Umzug, PoA-Mandantenpaar,
  Formular-Upload-Eindeutigkeit), `restore-security` prüfte 40 Fälle nur auf
  einen Sammeltext. Alle DB-Suiten prüfen jetzt die Angaben der Datenbank,
  auch die Angriffs- und Behebungstests aus RT3B: Das harte Löschen eines
  Mandanten mit gebundenem Nachweis weist zuerst die GwG-Schranke ab, die
  Sperre durch die Bindung allein belegt ein eigener Test
  (ACCESS-TENANT-RLS-001, POA-SIGNING-SNAPSHOT-001, MAIL-OUTBOX-001,
  GWG-IDENTIFICATION-EVIDENCE-001, GWG-RETENTION-DESTRUCTION-001,
  TAX-NOTICE-APPEAL-001, TCMS-NACHWEIS-001).
- Tests: Der Formular-Test „Ablehnung/Erfolg setzt zurück“ ist unter Last
  stabil.
- **[TCMS]** Der Zustell-Worker versendet keine Tax-CMS-Mitteilung mehr, die der
  Dienst mit 409 als abgeschlossen meldet; ein noch wartender Auftrag endet ohne
  Inhalt und Code (MAIL-OUTBOX-001).
- Betrieb: Starts der TCMS-Dienste und der Signal-Engine ohne App/Worker werden
  während einer offenen Migration nicht mehr fälschlich vom Writer-Guard
  blockiert.

- **[Scope]** Restore: Datenbankbezogene Rolleneinstellungen
  (`lock_timeout` der App-Rolle), die `pg_dump` nicht sichert, werden vor
  `pg_restore` gesetzt und nach dem Restore exakt geprüft. Fehlen die Rechte
  dafür, bricht der Restore vor dem Einspielen ab; die Sicherheitsabnahme
  scheitert bei fehlenden, abweichenden oder zusätzlichen Einstellungen
  (`ACCESS-TENANT-RLS-001`, `BACKUP-DRILL-INTEGRITY-001`).

- **[Scope]** GwG-Löschfristen: Die Admin-Kachel zählt löschreife Belege und
  Prüfungen wie die Review-Queue und ist als „für Sie sichtbar“ gekennzeichnet;
  die tägliche Erinnerung nennt zusätzlich die Zahl der Belege, die die Queue
  nicht anzeigt (Übergabe-Archive mit unvollständigen Quelldokumenten oder
  anonymisiertem Mandanten). Fristen und Vernichtung sind unverändert
  (`GWG-RETENTION-DESTRUCTION-001`).

- Mandantenpost: Die Suche lief bei mehr als 10.000 Treffern in den Timeout
  (100.000 Verläufe: rund zwei Minuten). Sie zeigt jetzt die 500 zuletzt
  aktiven Treffer mit allen Filtern in unter einer Sekunde, blättert über
  „Ältere“ und meldet weitere Treffer mit „Mehr als 500 Treffer – Suche
  verfeinern“ (`ACCESS-SEARCH-SCOPE-001`, `ACCESS-TENANT-RLS-001`).

- Dialoge: Ein Eingabefeld mit Autofokus behält beim Öffnen den Fokus,
  statt auf „Schließen“ zu springen; nach dem Schließen kehrt der Fokus zum
  auslösenden Element zurück.

- Begrenzte Worker-Threads (`@taxtronik/mail/bounded-worker`, u. a.
  PDF-Seitenzählung der Ausweisbelege und Prüfung von Mailanhängen): Eine
  Antwort nach Ablauf der Frist oder über dem Speicherbudget zählt jetzt als
  Überschreitung. Bisher entschied bei gleichzeitig fälligem Timer und Ergebnis
  die Reihenfolge der Event-Loop; der P-13-Test mit 1-ms-Frist schlug dadurch
  sporadisch fehl.
- CI-E2E: „Create a power of attorney“ wartet wie der Rechnungstest auf das
  gestreamte Formular. Der Barrierefreiheitstest der Benachrichtigungen findet
  die Glocke auch mit Zähler im Namen: Seit `8156e97d` kommt der Startzähler
  aus dem Staff-Layout (Datenbank), der gemockte Abruf erst nach 30 s.
- CI-E2E: „Create a new invoice“ wartet auf den Seiteninhalt, bevor der Test
  den Rechnungsmodus bestimmt. Seit `staff/(protected)/loading.tsx` streamt die
  Seite zuerst ein Skelett, und die sofortige Sichtbarkeitsprüfung schlug fehl.
- CI-E2E: Seit der Paranoid-Lauf gegen den Produktions-Standalone-Server
  läuft (`NODE_ENV=production`), verlangte der Mailversand STARTTLS auch von
  MailHog auf `localhost:1025`. Jede Magic-Link-Mail scheiterte, und alle
  Portal-Logins der Suite liefen ins Leere. Ohne STARTTLS liefert der
  Produktionsbuild jetzt nur mit `CI=true` und
  `E2E_ALLOW_PLAINTEXT_SMTP_IN_PRODUCTION=true` (nur im E2E-Job gesetzt) und
  nur über Loopback auf Port 1025 ein; echte Installationen verlangen weiter
  STARTTLS.
- CI: Der S-01-Test der Default-Privilegien
  (`packages/db/src/__tests__/owner-role-privileges.test.ts`) sortiert die
  Objekttypen mit `COLLATE "C"`. Unter der glibc-Kollation des Debian-Postgres
  in den Jobs „Migrations, RLS, Drift“ und „Upgrade-Pfad“ stand `r` vor `S`,
  und der Test schlug fehl.
- Web-Image-Build: `next build` brach beim Typecheck an
  `apps/web/vitest.db.config.ts` ab, weil die Datei aus dem nicht im
  Build-Kontext liegenden `scripts/ci/db-suites.mjs` importiert (TS2307).
  `.dockerignore` schließt die Vitest-Konfigurationen jetzt aus, und
  `pnpm guard:docker-bases` prüft zusätzlich, dass typgeprüfte Web-Quellen im
  Build-Kontext keine ausgeschlossenen Pfade importieren.
- CI: Der P-16-Äquivalenztest des EU-Sanktionsabgleichs
  (`packages/tax/src/screening/prepared.test.ts`, `GWG-SCREENING-001`) hat ein
  eigenes Zeitbudget von 30 s. Die bewusst unvorbereitete Referenz brauchte im
  Job `quality` 8,8 s und lief in die Vitest-Vorgabe von 5 s; Fixture und
  Erwartungen sind unverändert.
- **[Scope]** Staff-Anmeldung hinter dem Reverse-Proxy: Der Passwortschritt
  leitete im Container auf die Bind-Adresse `http://0.0.0.0:3000/…` statt auf
  die aufgerufene Adresse weiter (Fehlversuch und erfolgreiche Anmeldung).
  Weiterleitungen der Route-Handler sind jetzt pfadrelativ und `no-store`; ein
  CI-Schritt prüft die Weiterleitungen von Proxy und Route-Handlern gegen den
  gebauten Standalone-Server mit `HOSTNAME=0.0.0.0` (`ACCESS-TENANT-RLS-001`).
- Bisher stillschweigend verworfene Fehler werden protokolliert, mit Request-ID
  und ohne personenbezogene Daten, u. a. bei GwG-Onboarding-Tokenprüfungen,
  dem `lastLoginAt`-Update im Portal, Sperrzähler und Rate-Limit, Abmeldung,
  Zugriffsprotokoll und Vorschau von Dokumenten, Formular-, Lohn- und
  Bescheid-Downloads sowie den Prüfungen des Health-Alerts; das Verhalten für
  Nutzer bleibt unverändert.
- **[Scope]** Risiko-Archiv (Subsumtions-Snapshot) und Engine-Rohergebnisse der
  Risikoanalyse journalisieren ihre Speicherabsicht vor dem Schreiben in den
  GoBD-Bucket und schließen sie mit dem Verweis an der Analyse ab. Objekte aus
  abgebrochenen oder gescheiterten Vorgängen löst der Cleanup-Worker nach dem
  Retention-Ende auf, statt sie unauffindbar zurückzulassen
  (`DOC-UPLOAD-JOURNAL-001`, `RISK-ARCHIVE-SNAPSHOT-001`).
- **[Scope]** Der Löschdialog der Dokumentablage bestimmt den
  Aufbewahrungshinweis über die Schutzstufe des Dokumenttyps statt über das
  Namenspräfix der Klassifikation; Dokumente eines GoBD- oder GwG-Typs
  erhalten so den passenden Hinweis. Die Einstiegsebenen der Dokumentablage
  nutzen die gemeinsamen Bezeichnungen.
- **[Scope]** Upload-Fehler bei Staff- und Portal-Upload, neuer Version,
  Wissensanhang und Mandantenposteingang werden nach Fehlerklasse statt nach
  Meldungstext eingeordnet. Fremde Fehler mit passendem Textanfang erscheinen
  nicht mehr als Ablehnung; die GwG-Sperre einer neuen Dokumentversion hängt
  nicht mehr am Text des Datenbank-Triggers. Meldungen und Statuscodes bleiben
  unverändert.
- Posteingang (Kanzlei): Die Suche über alle Mandanten wählt Treffer über den
  Betreff-Index vor und scheitert auch bei sehr vielen Threads nicht mehr an
  der Zeitgrenze der Datenbank; Treffer, Zähler und Sichtbarkeit sind
  unverändert.
- Workflow-Abhängigkeiten berücksichtigen alle sichtbaren Mandate; ab dem
  1.001. Mandat fehlten bisher Schritte, und abhängige Schritte galten
  fälschlich als nicht bestimmbar.
- 1-Klick-Installer bringt `openssh-client` mit: Fehlt `ssh-keygen`,
  installiert der bestätigte 1-Klick-Weg auf Debian/Ubuntu das Paket mit den
  übrigen Basispaketen und prüft das Werkzeug danach.
- Operator-CLI bricht bei Lese- und Git-Fehlern sicher ab: Eine nicht lesbare
  `.env` gilt nicht mehr als „Wert fehlt“ (kein neues Secret, kein doppelter
  Schlüssel), `TAXTRONIK_VERSION` wird nie leer überschrieben, der
  Signal-Source-Build stoppt bei fehlerhaftem `git status`/`find`, und eine
  fehlgeschlagene Rollback-Wiederherstellung startet keine Container aus dem
  fremden Checkout mehr, sondern nennt die manuellen Schritte.
- Darstellung: Klassen ohne CSS (u. a. `bg-subtle`, `text-danger`,
  `text-brand`) sind auf vorhandene Design-Tokens umgestellt, 17 von 34
  `!important` entfernt; Statustexte und ihre hellen Flächen erreichen im Dark
  Mode mindestens 4,5:1, einige Stufen auch im Light Mode.
- n8n-Einstellungen: Nach dem Speichern springt die „Betriebsart“ nicht mehr
  auf „Mit TaxTronik Compose betrieben“ zurück; ein weiteres Speichern
  übernimmt nicht mehr versehentlich BUNDLED.
- Mandanten-Mails aus der Outbox prüfen vor jedem Versand und jeder
  Wiederholung, ob der Vorgang noch aktuell ist (z. B. Rechnung storniert,
  Unterlagen abgeholt, Anforderung geschlossen, GwG-Einladung widerrufen oder
  abgelaufen, Termin abgesagt oder verschoben, Mandant anonymisiert). Überholte
  Aufträge enden ohne Versand als „nicht versendet – Vorgang nicht mehr
  aktuell“ mit Grund.
- Eine unlesbare oder ungültige SMTP-Konfiguration der Kanzlei (z. B. nicht
  entschlüsselbares Passwort, ungültiger Port) bricht den Versand vor jedem
  SMTP-Kontakt als eindeutigen Fehler ab. Mail-Outbox und automatische
  Fristanforderung wiederholen ihn mit Wartezeit, statt ihn als „Ausgang
  unklar“ ohne Wiederholung abzulegen; der Hinweis an die Kanzlei verweist auf
  die SMTP-Einstellungen (`TAX-DEADLINE-AUTOREQUEST-001`).
- **[Scope]** Rechnungen: Enthält eine ZUGFeRD-Rechnung oder ein
  Korrekturbeleg Zeichen, die die eingebettete PDF-Schrift nicht darstellen
  kann (z. B. Emoji, chinesische Schriftzeichen), nennen Versand, Storno und
  Kontrollvorschau bis zu zehn betroffene Zeichen mit Unicode-Codepunkt und die
  Felder (z. B. „Mandant – Name“) statt „Unerwarteter Fehler“, einer
  allgemeinen Storno-Meldung bzw. „bitte erneut versuchen“ (HTTP 422 statt
  502). Solche Rechnungen werden weiterhin abgewiesen.
- Secret Scan auf `main` schlug wegen vier historischer gitleaks-False-Positives
  fehl (Variablenreferenz auf `opts.n8nDedupeKey` im Mail-Versand und der
  synthetische HMAC-Testwert der n8n-Secret-Vorrang-Tests). Die Treffer stehen
  commit-, pfad-, regel- und zeilengenau in `.gitleaksignore`; neue oder
  geänderte Treffer bleiben sichtbar.
- Image-Builds für Web und Worker brachen ab, weil beide Dockerfiles noch den
  seit dem Wegfall des SimpleWebAuthn-Patches (T-02) nicht mehr vorhandenen
  Ordner `patches/` kopierten. Die Zeilen und der Pfadfilter in
  `build-images.yml` sind entfernt; `pnpm guard:docker-bases` prüft jetzt, dass
  jede Quelle eines COPY/ADD aus dem Build-Kontext existiert und nicht per
  `.dockerignore` ausgeschlossen ist.
- Bescheide: Eine zu kurze Bestandskraft-Begründung aus Sonderzeichen wie Emoji
  erhält die reguläre Meldung statt eines Datenbankfehlers; Formular und
  Datenbank zählen einheitlich Zeichen (`TAX-CONTROL-STATUS-001`,
  `FK-EXC-20261007-005`).
- GwG-Identifizierung: Nach dem Ändern einer Person, eines wirtschaftlich
  Berechtigten oder der Angaben zum Rechtsträger lässt sich ein betroffener
  Ausweissatz wieder ohne Neuladen speichern; bisher scheiterte das Speichern
  mit „parallel geändert“ (`GWG-IDENTIFICATION-EVIDENCE-001`,
  `FK-EXC-20261007-004`).
- n8n-Einstellungen: Eine Adresse ohne Schema (z. B. `n8n.example`) wird als
  Feldfehler gemeldet statt mit einer allgemeinen Fehlermeldung abzubrechen.
- **[Scope]** `./taxtronik deploy` migriert nicht mehr ohne Pflichtbackup, wenn
  die Schema-Prüfung vor der Migration scheitert: Ein psql- oder
  Verbindungsfehler galt bisher still als Erstinstallation, das Backup entfiel.
  Jetzt bricht der Deploy vor der Migration mit sichtbarem Fehler ab. Im
  Source-Kanal bricht ein Checkout ohne gültigen HEAD-Commit sofort ab, statt
  `TAXTRONIK_VERSION` leer weiterzugeben.
- Fristenkontrollbuch: Datenbank und Anwendung verlangen für die
  Bestandskraft-Begründung einheitlich mindestens zehn Zeichen ohne Leerraum am
  Rand; eine nur aus Tabs oder Zeilenumbrüchen bestehende Begründung wird
  abgewiesen, solche Altbestände bleiben in „Offen“ und im Tagesabschluss
  sichtbar. Verspätete Einspruchs- und Klageeinlegungen werden unabhängig von
  der Zeitzone der Datenbanksitzung erkannt (Migration `20261006170000`,
  `TAX-CONTROL-STATUS-001`, `FK-EXC-20261006-036`).
- **[Scope]** Das Einzelrecht `CLIENT_CREATE` wirkt: Mitarbeitende mit diesem
  Recht legen Mandanten per Schnellanlage und Onboarding an, wie
  Benutzerverwaltung, Mandantenliste und Formulare es anbieten; bisher lehnte
  die Action alle außer ADMIN/PARTNER nach dem Ausfüllen ab
  (`ACCESS-STAFF-PERMISSION-001`). Neue Mandanten bleiben bis zur GwG-Freigabe
  gesperrt.
- Uploads über Server Actions (externe Rechnungs-PDF, Steuererklärungs-PDF,
  DATEV-BWA-XLSX, Formular-Datei im Mandantenportal, GwG-Onboarding) werden
  binär statt als base64 übertragen; die angezeigten Grenzen von 10 bzw. 20 MB
  gelten jetzt tatsächlich (bisher Abbruch ab rund 7,5 MB). Vollmachts-,
  Lohn- und Subsumtions-Importe erreichen die vollen 25 MiB
  (`FK-EXC-20261006-017`).
- **[Scope]** Direkte Uploads (Staff- und Portal-Upload, neue Version,
  Wissensanhänge, Umklassifizierung mit Re-Store, externe Rechnungen,
  Steuererklärungs-PDF, Formular-Uploads, Aktenregal, E-Rechnungsarchiv)
  halten die Speicherabsicht vor dem Schreiben in den Object Store fest und
  schließen sie mit dem Datenbank-Commit ab. Nach einem Abbruch dazwischen
  räumt der Cleanup-Worker das Objekt nach der Sicherheitsfrist versionsgenau
  auf (unter Object Lock nach Ablauf der Aufbewahrung) (Migrationen
  `20261006130000`, `20261006130100`, `DOC-UPLOAD-JOURNAL-001`,
  `FK-EXC-20261006-016`).
- Die Dokument-Detailseite kennzeichnet GwG-Nachweise nicht mehr als
  „GoBD-immutable“ mit COMPLIANCE-Hinweis; Schutzstufe, Status- und
  Typbezeichnungen kommen aus einer gemeinsamen Quelle
  (`GWG-RETENTION-DESTRUCTION-001`, `FK-EXC-20261006-013`).
- Mandanten-Links in Mails des Workers (z. B. automatische Anforderungen aus
  Steuerterminen) zeigen bei getrennten Subdomains auf `PORTAL_PUBLIC_URL`
  statt auf die Staff-Domain; Compose reicht `PORTAL_PUBLIC_URL` jetzt an den
  Worker durch.
- `scripts/dev-magic-link.ts` funktioniert wieder mit Prisma 7. `pnpm typecheck`
  prüft zusätzlich `packages/db/scripts` und die TypeScript-Skripte unter
  `scripts/`; das seit dem Wegfall von `rawResult` nicht mehr lauffähige
  Backfill-Skript `backfill-norm-refs.ts` ist entfernt (Fachkatalog-Verweis
  in `RISK-ARCHIVE-SNAPSHOT-001` entsprechend bereinigt).
- Setup- und Startskripte (`setup.sh`, `setup.ps1`, `Start-TaxTronik.ps1`,
  `Start-SignalDev.ps1`) schreiben die `.env` über eine gemeinsame Hilfe
  (`scripts/env-tool.mjs`): Werte mit Sonderzeichen wie `|` oder `$` werden
  nicht mehr abgeschnitten oder ersetzt, Secrets entstehen auch bei
  CRLF-Vorlagen, bekannte Dev-Defaults werden einheitlich erkannt und die
  `.env` erhält Modus 0600.
- Deaktivierte Module sind auch bei Navigation innerhalb der App gesperrt
  (404); Navigation und Zugriffsprüfung nutzen eine gemeinsame
  Modul-Registry. Der Kanzleikalender erscheint, sobald Termine oder
  Steuertermine aktiv sind, und zeigt nur Inhalte aktiver Module; „Stunden
  abrechnen“ erscheint nur mit aktivem Rechnungsmodul, „Vollmachten“ nur mit
  aktivem Vollmachtsmodul (`FK-EXC-20261006-005`).
- Rechnungen aus Zeiterfassung und StBVV-Kostenvoranschlägen durchlaufen
  dieselben Prüfungen wie manuelle Rechnungen: Reverse-Charge ohne
  USt-IdNr der Kanzlei (§ 13b UStG), Beträge über den Datenbankgrenzen und
  Rechnungsdaten außerhalb des laufenden Jahres ±1 werden abgelehnt, bevor
  eine Rechnungsnummer vergeben wird; bisher scheiterte eine solche
  Stundenabrechnung erst beim Versand und hinterließ eine vergebene Nummer
  (`INV-NUMBER-ALLOCATION-001`, `INV-VAT-TOTALS-001`,
  `STBVV-CALCULATION-001`, `FK-EXC-20261006-004`).
- E-Rechnungs-Downloads (XRechnung/ZUGFeRD): Reverse-Charge-Rechnungen ohne
  USt-IdNr der Kanzlei liefern in beiden Routen 422 mit Hinweis auf die
  Kanzlei-Stammdaten statt 404 „nicht gefunden“; technische Fehlertexte
  erscheinen nicht mehr in der Antwort, sondern nur im Server-Log
  (`INV-ARCHIVE-EINVOICE-001`, `FK-EXC-20261006-003`).
- n8n: Erneut senden und Replay einer Zustellung an einen Endpunkt im
  Testmodus nutzen wieder die Test-URL, statt vom Worker als „Route geändert“
  verworfen zu werden. Ziel, Vorrang des Signaturgeheimnisses und
  Job-Optionen kommen für Web und Worker aus `@taxtronik/n8n-shared`.
- „Erneut versuchen“ auf Fehlerseiten lädt die Serverdaten neu, statt nur die
  Oberfläche neu zu zeichnen. Deutsche 404-Seiten für Kanzleibereich, Portal
  und unbekannte Adressen sowie eine eigene Seite für Fehler im Grundlayout
  ersetzen die englischen Next.js-Standardseiten.
- Dark Mode: Explizite `dark:`-Angaben werden nicht mehr von globalen
  Overrides überstimmt; Status- und Markenfarben schalten über Theme-Tokens
  um. Der Glaseffekt des modernen Modus liegt nur noch auf der Kopfleiste statt
  auf sticky Tabellenzellen und Aktionsleisten; auf Smartphones bleiben
  Kopfleiste und Menü im modernen Dark Mode deckend (`FK-EXC-20261005-038`).
- Tailwind-Token-Klassen wie `text-secondary`, `bg-surface-raised` oder
  `border-default` wirken jetzt auch mit Varianten (`hover:`, `dark:`,
  `[&_th]:`) und Deckkraft-Modifiern; bisher erzeugten rund 150 solcher
  Verwendungen kein CSS. Die Brand-Stufen 200, 300, 400, 800 und 950 sind für
  Standard- und Kanzleifarben definiert. Ein Test meldet Klassen, die kein CSS
  erzeugen.
- Steuertermine: Die Kacheln „Überfällig“ und „Anstehend“ zeigen die
  tatsächliche Anzahl statt der Länge der auf 100 bzw. 200 Zeilen begrenzten
  Listen; beide Listen sind blätterbar und zeigen „100 von 312 angezeigt“. Im
  Mandantenportal zählen „offen“ und „Offene Rechnungen“ alle offenen
  Einträge, gekappte Listen verweisen auf die vollständige Liste. Die
  Mandantenliste zählt wie Mandantenseite und CSV-Export keine gelöschten
  Dokumente mehr (`ACCESS-SEARCH-SCOPE-001`, `FK-EXC-20261005-035`).
- Fehler beim Entfernen eingeplanter Aufträge werden protokolliert statt
  verschluckt; Job-Fehler erscheinen nicht mehr doppelt im Log
  (`FK-EXC-20261005-023`).
- Die tägliche Erinnerungsrunde (Bescheide, Wiedervorlagen, Pendelordner)
  verarbeitet Mandanten in Abschnitten von 200 in kurzen Transaktionen statt
  alle Kandidaten einer Kanzlei in einer gesperrten 15-Sekunden-Transaktion;
  große Kanzleien laufen nicht mehr ins Transaktionslimit, und die Sperren
  blockieren morgens keine Bearbeitungen mehr (`TAX-NOTICE-APPEAL-001`,
  `FK-EXC-20261005-019`).
- **[Scope]** Audit-Archiv: Scheitert der RFC-3161-Stempel, wird das Segment
  als ausstehend archiviert und später nach Prüfung des gespeicherten Objekts
  nachgestempelt; bisher blieb es dauerhaft ohne externen Zeitnachweis. Die
  Zeitstempelstelle wird in allen Worker-Pfaden gleich gewählt, und die
  Prüfung vorhandener Stempel braucht in Produktion kein Netz mehr
  (`AUDIT-ARCHIVE-001`, `AUDIT-RFC3161-ANCHOR-001`, `FK-EXC-20261005-018`).
- Nicht weitergeleitete n8n-Übergaben aus Workflows (Ereignis nicht
  abonniert, n8n aus, Route inaktiv) werden abschließend verbucht statt
  minütlich ohne Grenze wiederholt; ab 100 solcher Zeilen blieben echte
  Schreibfehler bisher liegen. Schreibfehler werden jetzt mit Backoff
  nachgezogen (`WORKFLOW-LIFECYCLE-001`, `FK-EXC-20261005-017`).
- GwG- und Vollmachts-Ablaufwarnungen gehen nur noch an aktive Mitarbeitende
  mit aktuellem Mandantenzugriff; ist niemand mehr zuständig, an aktive
  Admins und Partner. Bisher erreichten die Vorwarnungen nach einem
  Personalwechsel niemanden (`GWG-REVERIFICATION-VALIDITY-001`,
  `FK-EXC-20261005-016`).
- **[Scope]** Sechs RLS-Policies lesen den Tenant-Kontext über
  `app.current_tenant_id()`; ein fehlender oder geleerter Kontext liefert keine
  Zeilen statt eines Fehlers 500. Die Kontextfunktionen sind `PARALLEL SAFE`
  (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261005-007`).
- Das Dashboard-Widget „Wiedervorlagen“ blendet interne Wiedervorlagen ohne
  Mandant nicht mehr aus, sobald ein Mandant gesperrt ist
  (`REMINDER-TICKET-001`).
- Pausierte Workflows mit erreichtem Wiederaufnahmedatum setzt der Worker alle
  fünf Minuten fort; bisher geschah das erst, wenn jemand die Workflow-Seite
  des Mandanten öffnete, und bis dahin blieben sie in Übersicht, Dashboard und
  Arbeitskorb pausiert. Das Rendern der Seite schreibt nicht mehr
  (`WORKFLOW-LIFECYCLE-001`, `FK-EXC-20261005-003`).
- Cron-Zeitpläne nennen ihre Zeitzone. Die acht nächtlichen Wartungsjobs
  (u. a. Kettenprüfung, Audit-Rotation, DSGVO-Aufbewahrung, Backup und
  Restore-Drill) laufen wie dokumentiert in UTC; bisher liefen sie in den
  Containern nach Berliner Ortszeit und damit eine bzw. zwei Stunden früher als
  dokumentiert. Tagesbezogene Jobs laufen weiterhin in Europe/Berlin.
  Log-Beschriftungen werden aus den Zeitplänen erzeugt.
- Fehlgeschlagene Hintergrundjobs und Worker-Fehler werden für alle Worker
  protokolliert; bisher hatten 11 von 26 Workern keinen Fehler-Handler. Fehler
  beim Zählen fehlgeschlagener Staff-Anmeldungen werden geloggt statt
  verworfen. Das Sammel-Schließen von Anfragen schließt die übrigen und nennt
  nicht geschlossene mit Grund. Speicherfehler bei GwG-Ausweisen erscheinen
  als vorübergehender Speicherfehler statt als „Nachweis neu erfassen“. Ist
  die Kanzlei-SMTP-Konfiguration nicht lesbar, wird der Versand abgebrochen,
  statt still über den SMTP-Server aus der `.env` zu senden
  (`FK-EXC-20261005-001`).
- Mandantenauswahlen (Termin, Wiedervorlage, Zeiterfassung, Telefonnotiz,
  Mandanten-Assistent, Vollmacht, Rechnung, Lohn, StBVV, Jahreswechsel,
  Workflows, GwG-Kontrollliste, Mandatsorganisation, Anfragen) suchen
  serverseitig mit derselben Zugriffsregel, statt den ganzen Bestand oder nur
  die ersten 500 beziehungsweise 1.000 Mandanten zu laden; spätere Mandanten
  sind wieder auswählbar. Ohne Suchbegriff schlägt die Auswahl die eigenen
  zugeordneten Mandanten vor. Der Posteingang ermittelt Zuordnungsvorschläge
  per Datenbankabfrage und bietet je Anhang die Mandantensuche statt einer
  vollständigen Liste; „Archivdokument anzeigen“ öffnet die Dokumentansicht
  (`FK-EXC-20261004-016` bis `FK-EXC-20261004-018`).
- Formulare der Kanzlei und des Mandantenportals melden Eingabe-,
  Berechtigungs- und Fachfehler jetzt direkt im Formular; die Eingaben bleiben
  erhalten. Bisher endeten etwa die Plausibilitätsprüfungen der
  Bescheiderfassung, Fristen-Sammelaktionen, DSGVO-Anträge, Mandantenanlage,
  Rechnungsstatus oder Smart-Mailbox in „Seite konnte nicht geladen werden“,
  oder Fehler wurden still verworfen: Der Vollmachtswiderruf meldete Erfolg
  auch bei Ablehnung, ein abgelehnter Einwilligungswiderruf im Portal blieb
  ohne Hinweis, das Vier-Augen-Prinzip beim eigenen Urlaubsantrag griff ohne
  Meldung. Ein Guardrail-Test verhindert künftig Server-Actions ohne
  Rückmeldung und verworfene Prüfergebnisse; der Autorisierungs-Guardrail
  prüft jetzt alle `'use server'`-Dateien (`FK-EXC-20261004-014`,
  `FK-EXC-20261004-015`).
- Die GwG-Schutzinvarianten, die beim Deploy und Kunden-Update über den Start
  schreibender Dienste entscheiden, liefen in CI nie gegen eine echte
  Datenbank; die Tests ersetzten `compose` durch eine Funktion, die immer
  „erfüllt“ meldete. Die Prüfungen liegen jetzt versioniert unter
  `packages/db/invariants/gwg` und laufen beim Deploy (psql im
  Postgres-Container, nur lesend) sowie in CI im db- und upgrade-path-Job
  (`pnpm --filter @taxtronik/db verify:invariants`) gegen die echte Datenbank.
  Ein SQL- oder Verbindungsfehler wird nicht mehr als „Schutz unvollständig“
  gemeldet, sondern mit der psql-Fehlermeldung; verletzte Invarianten werden
  einzeln benannt. Schreibende Dienste bleiben in beiden Fällen gestoppt
  (`FK-EXC-20261004-012`).
- **[Scope]** ZUGFeRD-Rechnungen und Korrekturbelege sowie der
  Subsumtions-PDF-Export setzen Namen und Texte mit Zeichen außerhalb von
  WinAnsi (z. B. ı, Ş, ğ, Ł, ř) korrekt. Ausstellung und Storno scheiterten
  daran bisher mit `WinAnsi cannot encode`, der Subsumtions-Export
  verstümmelte sie still. Eingebettet werden die geprüften Noto-Schriften
  über die neue Abhängigkeit `@pdf-lib/fontkit` 1.1.1 (ohne
  Installationsskripte); bereits archivierte Rechnungsfassungen bleiben
  byte-identisch. Nicht darstellbare Zeichen wie Emoji, in Rechnungen auch
  CJK, sperren die Erzeugung mit Angabe der betroffenen Zeichen; im
  Subsumtions-Export erscheint der Hinweis direkt im Exportfenster.
  Tabulatoren erscheinen in PDF-Ausgaben als Leerzeichen statt als
  Ersatzkästchen (`INV-ARCHIVE-EINVOICE-001`, `FK-EXC-20261004-009`,
  `FK-EXC-20261004-010`).
- **[Scope]** Sammel-Download und DATEV-Belegexport streamen das ZIP direkt
  aus dem Object-Store in die Antwort, statt bis zu 1 GiB mehrfach im
  Webprozess zu puffern; ein großer Mandantenordner kann den Webprozess nicht
  mehr per Speichermangel neu starten. Der Export-Slot bleibt bis zum Ende der
  Übertragung belegt und wird bei Abbruch freigegeben; gestreamte Exporte
  haben einen eigenen Pool mit vier Slots. ZIP-Einträge tragen exakte Local
  Header ohne Data Descriptor und sind damit auch für Stream-Leser wie Javas
  `ZipInputStream` lesbar. Im DATEV-Export stehen `index.csv` und
  `manifest.txt` am Ende des Archivs. Ein Fehler nach Beginn der Übertragung
  bricht den Download ab, statt ein unvollständiges Archiv zu liefern.
  Gepufferte ZIP-Erzeugung (Lohnexport, Mandatsartefakte) richtet ihre
  Größengrenze nach dem Container-Speicherlimit: höchstens 1 GiB, bei 2 GB
  Speicher 256 MiB (`DOC-UPLOAD-JOURNAL-001`, `FK-EXC-20261004-008`).
- **[Scope]** Der DATEV-Belegexport protokolliert `client.belege.export` erst
  nach Größen-, Eintrags- und Slot-Prüfung; mit 413 oder 429 abgelehnte
  Exporte erscheinen nicht mehr im Prüfprotokoll. Der Sammel-Download schreibt
  seinen Abrufnachweis ebenfalls erst nach dem Slot-Erwerb
  (`DOC-UPLOAD-JOURNAL-001`, `FK-EXC-20261004-006`).
- **[Scope]** Die RLS-Prüfungen für Benachrichtigungen, Lohnakten und
  Mandatsartefakte suchen Ressourcen per UUID-Index statt per
  Textvergleich. Mit 200.000 Dokumenten sinkt die Abfrage der
  Benachrichtigungsglocke von rund 100 s auf unter 0,5 s; Treffermengen,
  Policies und Grants bleiben unverändert (`ACCESS-NOTIFICATION-RECIPIENT-001`,
  `ACCESS-TENANT-RLS-001`, `FK-EXC-20261004-001`).
- Der PostgreSQL-Nachweis `service-db.test.ts` für `MANDATE-STRUCTURE-001`,
  `GWG-BENEFICIAL-OWNERS-001`, `GWG-RISK-REVIEW-001` und
  `GWG-RETENTION-DESTRUCTION-001` lief bisher in keiner Pipeline. Der
  blockierende DB-CI-Job führt ihn jetzt gegen eine frische, isolierte
  Datenbank aus und lädt das Protokoll hoch; ein Guard-Test verhindert, dass
  der Schritt wieder herausfällt (`FK-EXC-20261004-003`).
- Datenbankfehler in Server-Actions erscheinen im Server-Log. Bisher meldete
  `toActionError` etwa Transaktions-Timeouts (P2028), Serialisierungskonflikte
  (P2034) oder einen erschöpften Pool (P2024) nur als „Datenbankfehler.“ im UI.
  P2025 und P2002 werden als Warnung, alle übrigen Codes als Fehler geloggt,
  ohne Zeilenwerte aus den Postgres-Details (`FK-EXC-20261004-002`).
- Abfragen des App-Clients enden jetzt auch in der Datenbank: `statement_timeout`
  20 s und `idle_in_transaction_session_timeout` 30 s, beide über dem
  Transaktionslimit von 15 s. Bisher lief eine von Prisma aufgegebene Abfrage
  serverseitig weiter und hielt ihre Verbindung. Owner-, Migrations- und
  Worker-Verbindungen bleiben ohne Limit.
- PostgreSQL protokolliert Abfragen ab 1 s (`POSTGRES_LOG_MIN_DURATION_MS`)
  und Lock-Wartezeiten, ohne Bind-Parameter und damit ohne Mandantendaten.
- Stammdaten-Änderungen eines Mandanten warten nicht mehr auf parallele
  Einfügungen in eine der 49 Kindtabellen. Der Paar-Guard sperrt den Mandanten
  mit `FOR KEY SHARE` statt `FOR SHARE`; Löschung, Schlüsseländerungen und
  explizites `FOR UPDATE` bleiben serialisiert (`ACCESS-TENANT-RLS-001`,
  `FK-EXC-20261004-004`).
- Die E2E-Bereinigung respektiert die Redis-Datenbank aus der URL und sendet
  `FLUSHDB` erst nach bestätigtem `SELECT`. Neue verpflichtende Helper-Tests
  verhindern das versehentliche Leeren von Datenbank 0 sowie übrig gebliebene
  Login-Sperren in einer anderen Testdatenbank
  (`ASSURANCE-RELEASE-EVIDENCE-001`).
- Der Root-Typecheck erfasst jetzt auch alle E2E-Specs und deren Helper-Units;
  die Inbox-Reply-Fixtures sind korrekt typisiert.
- **[Scope]** Admin-Einstellungen und ihr Audit werden gemeinsam committed;
  fehlgeschlagene Auditierung lässt keine bereits wirksame Einstellung zurück
  (`ACCESS-CLIENT-MODE-001`, `AUDIT-HASH-CHAIN-001`).
- Fristenmaterialisierung und Konfigurationswechsel sind gegen gleichzeitige
  Workerläufe abgesichert. Änderungen der Steuerregion erhalten vorhandene
  Termine entsprechend der bisherigen Bedienregel
  (`TAX-DEADLINE-WORKDAY-001`, `TAX-DEADLINE-AUTOREQUEST-001`).
- **[Scope]** Rechnungspositionen bleiben an ihre ursprüngliche Rechnung
  gebunden; Statusprüfung und Festschreibung verwenden dieselbe Zeilensperre.
  Zahlungsmarkierungen beanspruchen ihren Status atomar; Zahlung und
  Stornoversand halten dieselbe Sperrreihenfolge ein. Manuelle Mengen und
  Preise müssen zur gespeicherten Dezimalpräzision passen, Kopf- und
  Steuersummen werden vor einem Datenbanküberlauf abgewiesen
  (`INV-LIFECYCLE-FREEZE-001`, `INV-VAT-TOTALS-001`).
- Verspätete IMAP-Polls dürfen weder neuere Mailboxzustände noch bereits
  importierte Anlagen überschreiben (`MAIL-INBOX-001`).
- Risk-Exporte unterstützen internationale Dateinamen einschließlich Zeichen
  außerhalb der Unicode-Basisebene (`ACCESS-CLIENT-MODE-001`).
- Wiederholte Schema-Driftprüfungen bereinigen auch das eigene Shadow-Schema
  `app`. Verbindungs- und Datenbankidentitätsprüfungen schützen die eigentliche
  Zieldatenbank vor Verwechslung; CI prüft zwei vollständige Durchläufe
  (`ASSURANCE-RELEASE-EVIDENCE-001`).
- Addison-Importe unterscheiden echte Kalenderquartale von anderen Zeiträumen
  und weisen ungültige Monatsgrenzen zurück; DATEV-Leerbeträge gelten nicht
  als Nullwerte (`BWA-IMPORT-MAPPING-001`). GwG-Ausweisentscheidungen verwenden
  den Berliner Kalendertag auch unmittelbar um Mitternacht
  (`GWG-IDENTIFICATION-EVIDENCE-001`).
- **[Scope]** Risk-Archivierung bindet den vollständigen geprüften Stand und
  serialisiert konkurrierende Bearbeitungen mit Datenbanksperren und einem
  DB-Backstop. Verspätete Analyseergebnisse dürfen keinen archivierten oder
  anonymisierten Stand überschreiben (`RISK-ARCHIVE-SNAPSHOT-001`,
  `RISK-AI-SUGGESTION-001`, `DSGVO-MANDATE-ANONYMIZATION-001`).
- Fachkatalog-Ausnahmen können dieselben katalogreferenzierten Dateien
  abdecken, die der Diffguard überwacht; historische Einträge bleiben
  unveränderlich (`ASSURANCE-PROFESSIONAL-REVIEW-001`).

- Der Docker-Web-Build transpiliert auch das injizierte TypeScript-Paket
  `@taxtronik/elster`. Ein Regressionstest gleicht die Next.js-Konfiguration
  mit den Workspace-Laufzeitabhängigkeiten ab und verhindert weitere
  Auslassungen. Die technische Änderung ist bei `MAIL-INBOX-001` dokumentiert;
  die fachliche Posteingangslogik bleibt unverändert.

- Die Barrierefreiheitsprüfung der Staff- und Verwaltungsseiten ist in kürzere
  Rundgänge aufgeteilt, damit alle Seiten innerhalb der unveränderten
  Zeitbudgets geprüft werden.

- Die SQL-Regression der Rechnungs-Mandantenauswahl läuft verbindlich im
  CI-Datenbank-Job und erhält einen eigenen Testnachweis. Konfigurierte URLs
  aktivieren sie nicht mehr versehentlich im Unit-Job ohne PostgreSQL-Dienst.

- ClamAV kann seinen Laufzeitordner jetzt bereits beim ersten Containerstart
  korrekt anlegen. Eine fehlende Dateisystem-Capability führte bisher zu einem
  frühen Abbruch, den ein automatischer Neustart häufig verdeckte. Die
  Deployment-Prüfung verlangt nun einen erfolgreichen Start ohne Neustart.
- Nächtliche Qualitätsprüfung: Der Arbeitskorb priorisiert überfällige Aufgaben
  vor dem Gesamtlimit. Eigene Dokumenttypen erscheinen wieder im Mailbox-Import;
  inkonsistente aktive Dienstleisterbezüge blockieren neue Datenschutzerklärungen
  vor der Pflichtprüfung (`PORTAL-INBOX-SUBMISSION-001`, `MAIL-INBOX-001`,
  `DSGVO-CONSENT-SNAPSHOT-001`).
- Posteingangsantworten leeren Text und Dateiauswahl nach bestätigtem Speichern
  zuverlässig. Netzwerkfehler erhalten den Entwurf und die Retry-Identität.
  Portal-Lesestände bestätigen nur angezeigte Nachrichten und bleiben bei
  verspäteten Bestätigungen monoton (`PORTAL-INBOX-SUBMISSION-001`).
- Mobile Formularbreiten und Beschriftungen in Mandanten- und Benutzeranlage
  sowie Personalaufnahme korrigiert; Datenschutzsymbol behält seine Größe.
  Arbeitskorb-Schaltflächen, Onboardingkontrast, Zurück- und Monatslinks,
  Audit-Prüflink sowie scrollbare Feedback- und Abwesenheitstabellen sind besser
  per Tastatur, Touch und Screenreader bedienbar.
- Zwölf schmale Seitenansichten erhalten umbrechende Kopfzeilen und Aktionen
  sowie lokale Tabellenscrollbereiche. Die Browserprüfung erfasst jetzt auch
  seitlichen Überlauf im Hauptinhalt. Ungelesene Benachrichtigungen und
  Hintergrundjobs bleiben im Dark Mode lesbar.
- Heute fällige versendete Rechnungen werden in der Kanzleiübersicht erst ab
  dem folgenden Berliner Kalendertag als „Überfällig“ angezeigt, konsistent
  mit Portal und bestehender Fachregel (`INV-DUE-OVERDUE-001`).
- Kanzleileitfäden behalten ungespeicherte Auswahlen beim Wechsel der Vorlage.
  Auswahlgrenze, Leerzustände, ausstehende Änderungen und Speicherfehler werden
  direkt erklärt; gespeichert wird ausschließlich die aktuelle Auswahl
  (`KNOWLEDGE-CONTEXT-001`).
- Der Ticket-Browsertest wartet vor dem Neuladen auf den gespeicherten Kommentar.
  Text im Eingabefeld kann keinen vorzeitigen Testfortschritt mehr auslösen
  (`REMINDER-TICKET-001`). Der technische Prüfbericht steht unter
  `docs/development/qa-2026-09-14.md`.

- Im Arbeitskorb umfasst der Hover- und Tastaturfokus die gesamte Listenzeile
  einschließlich Symbol; die Erledigen-Aktion bleibt separat bedienbar.
- „Zuletzt“ bei Mandanten zeigt aktuelle, serverseitig sichtbare Namen statt
  alter Browserkopien. Die Besuchshistorie speichert nur IDs, getrennt nach
  Kanzlei und Mitarbeiter; Altwerte früherer Installationen werden verworfen
  (`ACCESS-SEARCH-SCOPE-001`).
- Das Audit-Log zeigt die aktuelle lokale Kettenspitze unabhängig von
  Tabellenfiltern neben der externen Verankerung. Eine leere oder nicht
  vertrauensverankerte externe Kette erhält keinen grünen Erfolgsstatus
  (`AUDIT-HASH-CHAIN-001`, `AUDIT-RFC3161-ANCHOR-001`).

- Der vollständige CI-Browsertestlauf erkennt neue und verschachtelte Specs
  automatisch, einschließlich der Profiltests. Eine zusätzliche manuelle
  Dateiliste entfällt. Der lokal und in CI identische Guard prüft die echte
  Playwright-Testerkennung, läuft unter Windows ohne `sh` und ist Bestandteil
  von `pnpm lint`; Regressionstests sichern die Abdeckung gegen Filter ab.

- Kanzlei- und Mandantenportal verwenden für ihre Navigation dieselbe schmale,
  an das helle oder dunkle Farbschema angepasste Scrollleiste wie die kompakten
  Dashboard-Listen. Damit entfällt der helle native Scrollbalken in Chrome.

- **[Scope]** Restore meldet Erfolg erst nach verpflichtender Prüfung der
  effektiven Rollen-, Audit-Schreibsperren und RLS-Policies, auch bei
  `--no-smoke-test`. Unsichere, durch Ziel-Defaultprivilegien veränderte Rechte
  führen zu einem Fehler und einem ausdrücklichen Hinweis, die Dienste
  gestoppt zu lassen (`ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`). Die
  nachgelagerte Prüfung rollt den bereits angewendeten Restore nicht zurück.
- **[Scope]** Dokumentdownload, Vorschau und ZIP-Exporte liefern die neueste
  Version erst nach erfolgreichem Scan und abgeschlossenem Upload aus; eine
  ältere Version wird nicht stillschweigend ersatzweise ausgegeben
  (`DOC-UPLOAD-JOURNAL-001`, `DOC-VERSION-IMMUTABILITY-001`,
  `DOC-PORTAL-SHARING-001`). DATEV-Belegexporte erhalten korrekte Office-Endungen
  und weisen ungültige oder umgekehrte Datumsbereiche zurück.
- **[Scope]** Die Audit-Kanonisierung erhält eigene JSON-Schlüssel wie
  `__proto__` vollständig. Gewöhnliche Hashes bleiben bytegleich. Historische
  Ereignisse mit diesem bislang ungebundenen Sonderfeld können jetzt eine
  Abweichung zeigen; historische Hashes und Archive werden nicht verändert
  (`AUDIT-HASH-CHAIN-001`, `AUDIT-ARCHIVE-001`).
- BWA-Auswertungen unterscheiden DATEV-Erlöse, Gesamtleistung, Betriebs- und
  Vorsteuerergebnis. Der Cashflow-Proxy verwendet die Abschreibungsposition.
  Fehlende Werte bleiben unbekannt; automatische Planvorbelegung erfordert
  vollständige, zum Modell passende Daten. Steuerschätzungen benötigen eine
  bekannte Vorsteuerbasis (`BWA-IMPORT-MAPPING-001`, `BWA-PROJECTION-001`,
  `BWA-TAX-ESTIMATE-001`).
- Vollmachtsablauf, Audit-Eintrag und Benachrichtigungen werden atomar
  gespeichert. Fehler können sicher wiederholt werden; Empfänger werden
  unmittelbar vor dem Versandauftrag erneut geprüft (`POA-LIFECYCLE-001`,
  `ACCESS-NOTIFICATION-RECIPIENT-001`). Gleich lange neue SMTP-Passwörter
  aktualisieren den zwischengespeicherten Transport ebenfalls.
- Gleichzeitige Terminentscheidungen überschreiben sich bei Portalabsagen
  nicht mehr. Der Editor erhält Formatierungen beim Import und selbst
  eingegebene Titel; fehlgeschlagene Formatierungssaves werden wiederholt.
  Erfassung, Prüfung und Speicherzustände sind in kleinere Komponenten und
  Hooks aufgeteilt (`FK-EXC-20260907-004`).
- Windows-Setup erhält bei fehlgeschlagenem Docker-Reset die Konfiguration.
  UTF-8-Kodierung, Docker-Argumente und Exitcodes funktionieren unter Windows
  PowerShell 5.1 und PowerShell 7 mit eigenen Regressionstests.
- **[Scope]** Ungelesene Benachrichtigungen stehen auch bei vielen gelesenen
  Einträgen zuerst. Der Zähler umfasst alle berechtigten ungelesenen Hinweise
  unabhängig vom 100er-Anzeigefenster (`ACCESS-NOTIFICATION-RECIPIENT-001`).
- **[Scope]** Der Dokumentenbrowser verschiebt bereits ausgewählte Dateien
  zuverlässig. Mandanten-, Ordner- und Suchkontextwechsel setzen Auswahl und
  Dialoge gemeinsam zurück; Aktualisierungen im selben Kontext erhalten sie.
- XLSX-Importe lesen Workbook-Relationships mit, damit Blattnamen zu den
  tatsächlichen Werten gehören. Der XML-Leser vermeidet quadratisches
  Backtracking bei fehlerhaften Attributen und lässt unbekannte Entities
  unverändert (`BWA-IMPORT-MAPPING-001`).
- Die GwG-Seite trennt Datenzugriff, Aufbereitung und Darstellung. Abgelaufene
  und vernichtete Prüfungen zeigen keine aktuelle Verifikation oder
  Weiterleitung zur nächsten Onboarding-Stufe mehr; vernichtete Aufzeichnungen
  bieten keine Personenbearbeitung oder Freigabe an
  (`GWG-REVERIFICATION-VALIDITY-001`, `GWG-RETENTION-DESTRUCTION-001`).
- Markdown-Ansichten blockieren bei unvollständigen Tabellen nicht mehr.
  Inline-Code bleibt wortgetreu; Formatierungszeichen in Linkzielen und
  private Unicode-Zeichen werden nicht mehr umgeschrieben. Blockerkennung und
  Inline-Verarbeitung sind in getrennte, überschaubare Funktionen aufgeteilt.
- Globale Suche entfernt vorherige Datensatztreffer bei jedem Begriffswechsel,
  damit Enter während einer laufenden Suche keinen alten Treffer öffnet.
  Deaktivierte Datumswähler senden auch ihren versteckten Formularwert nicht mit.
- Mandanten-Timeline berücksichtigt aktuelle Folgeereignisse älterer Vorgänge
  und wendet die Zeitgrenze auf jedes Ereignis an. Tagesgruppen verwenden
  durchgehend Berliner Zeit; ungültige Nachladelimits führen nicht mehr zu
  Datenbankfehlern, und der Nachladelink endet an der Grenze von 500 Ereignissen.
- **[Scope]** Die Audit-Übersicht zählt ausschließlich Einträge der eigenen
  Kanzlei statt einer datenbankweiten Tabellenschätzung. Datenzugriff,
  Filterzustand und Darstellung sind getrennt; Zugriffs- und Kettenprüfungen
  bleiben erhalten (`AUDIT-HASH-CHAIN-001`, `ACCESS-TENANT-RLS-001`).
- **[Scope]** Öffentliche TOTP-Einrichtung und Bestätigung binden ihren
  Schreibzugriff an den geprüften Passwort-, Konto- und Faktorstand.
  Verspätete Anfragen öffnen keine bereits abgeschlossene Einrichtung erneut
  und übernehmen keinen inzwischen geänderten Zugang (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Vollmacht-Signaturcodes werden beim Schreiben erneut an den
  aktuellen Link und die aktuelle Challenge gebunden. Ersetzte Codes und
  verzögerte Fehlversuche wirken nicht auf einen neuen Signaturvorgang
  (`POA-SIGNING-CONFIRMATION-001`).
- **[Scope]** Rechercheversand maskiert auch Normanker und Governance-Typ.
  Alle Freitextfelder teilen einen Platzhalternamensraum; nachträglich
  ergänzte Angaben überschreiben keine Zuordnungen aus der Vorschau.
  Rückzuordnung ersetzt Originalwerte genau einmal
  (`RISK-EXTERNAL-ANONYMIZATION-001`).
- **[Scope]** Dokument-ZIPs vermeiden auch Datei-/Verzeichnis-Kollisionen
  einschließlich benötigter Elternpfade (`FK-EXC-20260907-001`).
- **[Scope]** Portal-Profilwechsel bewahren die ursprüngliche Kontaktidentität
  und den Anmeldezeitpunkt. Widerruf, Abmeldung, geänderte Mailboxidentität und
  gesperrte Ursprungskontakte werden auch nach einem Wechsel geprüft.
  Portalnutzer müssen sich nach diesem Update einmal neu anmelden
  (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Redis-Sitzungswiderrufe können durch verspätete Schreibvorgänge
  nicht zurückgesetzt werden; ungültige Widerrufsdaten sperren den Zugriff.
  Kontakt-E-Mail-Änderung, Deaktivierung und Reaktivierung durch Einladung
  entwerten bestehende Kalenderlinks (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Dokument-ZIPs vergeben auch bei vorhandenen Suffixnamen,
  Groß-/Kleinschreibung und Unicode-Normalisierung eindeutige Eintragsnamen,
  damit Dateien beim Entpacken nicht kollidieren (`FK-EXC-20260906-003`).
- **[Scope]** Gemeinsame HTTP-Abrufe lesen Antwortdaten nach Bedarf und reichen
  Abbruch und Zeitlimit an den Netzwerkstrom weiter. Die bestehende
  4-KiB-Grenze für Update-Signaturen greift schon beim Empfang der Bytes
  (`AUDIT-RFC3161-ANCHOR-001`, `ASSURANCE-RELEASE-EVIDENCE-001`).
- **[Scope]** Staff-Recovery-Codes lassen sich vollständig im regulären
  Loginfeld eingeben. Browser-Formatprüfung und Längenlimit akzeptieren die
  zehnstelligen Codes; Passwortprüfung und serverseitiger Einmalverbrauch
  bleiben unverändert (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Direkte Staff-Testanmeldung und Portal-Magic-Link setzen jetzt den
  ursprünglichen Anmeldezeitpunkt im Sitzungscookie, damit neue Sitzungen die
  Widerrufsprüfung bestehen (`ACCESS-TENANT-RLS-001`).
- Kontrast des Hinweises „Einrichtung offen“ in der Benutzerverwaltung erhöht.
- Web-Dockerbuild: Node-Heap für die TypeScript-Prüfung von 2 auf 4 GiB
  erhöht. Lokale Operator-Builds erhalten 6 GiB Gesamtspeicher und verlangen
  zusätzlich 1 GiB freie Systemreserve; cgroup-Limit und Swap-Sperre bleiben aktiv.
- Secret-Scan-Fehlalarm für die öffentlich publizierte EU-Sanktionslisten-URL
  behoben. Die Ausnahme gilt nur für die vollständige, verifizierte Quellzeile
  in ihrer konkreten Datei. Acht Scanner-Regressionstests prüfen die Ausnahmen
  einschließlich anderer Token, zusätzlicher Schlüssel und abweichender Pfade;
  der amtliche Metadaten-Nachweis ist in `.gitleaks.toml` verlinkt.
- **[Scope]** Sitzungswiderruf vor der Cookie-Erneuerung und unveränderlicher
  Anmeldezeitpunkt; bestehende Staff-/Portal-Sitzungen müssen sich nach dem
  Update einmalig neu anmelden. Kalenderabonnements prüfen das Mandatsende
  (`ACCESS-TENANT-RLS-001`, `CLIENT-MANDATE-LIFECYCLE-001`).
- **[Scope]** Storno-XRechnungen verwenden Typ 384 mit Vorgängerreferenz;
  StBVV-Übernahmen erzeugen archivierbare XRechnungsentwürfe und reparieren eng
  begrenzt bisherige dokumentlose PDF-Entwürfe. Gebührenbeschreibungen werden
  vollständig im PDF umbrochen; Leistungsdaten aus Zeiterfassung verwenden
  Europe/Berlin (`INV-STORNO-REFERENCE-001`, `STBVV-CALCULATION-001`,
  `INV-TIME-ENTRY-CLAIM-001`).
- **[Scope]** IMAP-Anhänge über dem Ressourcenlimit blockieren die einzelne
  Nachricht statt den gesamten Import. Wiederholte Speicherlöschfehler
  verdrängen keine späteren Orphans mehr (`MAIL-INBOX-001`,
  `DOC-UPLOAD-JOURNAL-001`, `DSGVO-OPERATIONAL-RETENTION-001`).
- Workflow-Abschluss aus manuellen, automatischen und Datenbank-Schritten wird
  atomar abgeleitet; pausierte und abgebrochene Vorgänge bleiben geschützt.
  Feedback wird dauerhaft vorgemerkt und einmalig verarbeitet
  (`WORKFLOW-LIFECYCLE-001`, `CLIENT-FEEDBACK-001`).
- React-Zustands-/Effektwarnungen und Formatfehler bereinigt; komplexe Rechnungs-,
  BWA-, Workflow- und UI-Funktionen in kleinere Einheiten aufgeteilt.

- Die Profilüberschrift bricht bei schmalen Fenstern und vergrößerter Schrift
  auch mit breiteren Systemschriften um, ohne den Hauptinhalt seitlich
  hinauszuschieben.
- Die E2E-Tests für Suche, aktive Navigation, Kalender-/Workflowdialoge und
  Wissensartikel verwenden die aktuellen benannten Bedienelemente. Sie prüfen
  weiterhin Navigation, Speicherung und Artikelinhalt. Der Dashboard-Axe-Test
  beginnt nach einem Größenwechsel an einer definierten Scrollposition, damit
  die feste Kopfzeile keine zufällig angeschnittenen Schaltflächen als zu klein
  erscheinen lässt; Prüfregeln und Tastaturprüfungen bleiben erhalten.
- Der Mandantenfilter der Workflow-Übersicht besitzt auch nach dem Anlegen
  erster Workflows eine zugängliche Beschriftung.
- Der Initialfokus der mobilen Navigation wartet bei einer animierten
  Sichtbarkeitsänderung auf das tatsächlich sichtbare Menü. Im persönlichen
  Anzeigemodus konnte der erste Fokusversuch sonst zu früh stattfinden.
  Listener werden nach Erfolg oder Schließen entfernt; ein späterer Fokus
  wird nicht erneut übernommen.
- Suchtreffer bleiben bei Pfeil-/Home-/End-Navigation im eigenen Panel sichtbar.
  Suche und Benachrichtigungsdialog passen sich an niedrige und schmale
  Fenster an. Benachrichtigungen haben einen benannten Dialog, explizites
  Schließen, Fokus-Rückgabe und Tab-Ausstieg; im persönlichen Modus werden
  Titel, Text und Zeitangaben vollständig beziehungsweise größer dargestellt.
  Toasts verschwinden dort nicht automatisch. In der Standardansicht pausiert
  ihre Lesezeit bei Hover, Tastaturfokus oder geöffnetem Benachrichtigungsfeed.
- **[Scope]** Eine zusätzliche Forward-Migration erhält den write-only
  Portal-Benachrichtigungsschutz aus `main`, nachdem die ältere
  Sicherheits-Reparaturmigration des UI-Branches ausgeführt wurde. Bereits
  angewendete Migrationen bleiben unverändert. Der Nachweis nach
  `ACCESS-NOTIFICATION-RECIPIENT-001` umfasst die Reihenfolge sowie einen
  zurückgerollten Datenbank-Replay; die fachliche Freigabe bleibt offen.
- Der Konto-Avatar bleibt im persönlichen barrierearmen Anzeigemodus innerhalb
  seiner vergrößerten Klickfläche mittig. Konto- und gemeinsame Aktionsmenüs
  bleiben dort auch bei geringer Bildschirmhöhe scrollbar erreichbar und
  lassen längere Einträge umbrechen. Die gemeinsamen Menüs verstecken den
  fokussierbaren Hintergrund nicht mehr nur per `aria-hidden`; Tab und
  Umschalt+Tab verlassen sie auch in der normalen Ansicht sauber.
- Dashboard-Zähler berücksichtigen neben der OS-Bewegungsreduktion auch den
  persönlichen Anzeigemodus: Der Endwert erscheint ohne Hochzählanimation.
  Laufende Zähler werden bei Aktivierung des Modus oder der OS-Präferenz
  beendet; ausstehende Frames und Listener werden aufgeräumt.
- Bei einer ausdrücklich verknüpften GwG-Doppelrolle bleiben die vollständigen
  allgemeinen Personendaten und ein bereits dem wirtschaftlich Berechtigten
  zugeordneter Ausweis nun auch für die gesetzliche Vertretung sichtbar und
  freigabewirksam. Neue Rollenverknüpfungen und spätere Personenkorrekturen
  synchronisieren sämtliche allgemeinen Angaben statt nur des Namens. Die
  Zuordnung erfolgt weiterhin ausschließlich über stabile IDs, nicht über
  Namensgleichheit. Betroffen sind `GWG-BENEFICIAL-OWNERS-001`,
  `GWG-IDENTIFICATION-EVIDENCE-001` und
  `GWG-REPRESENTATIVE-AUTHORITY-001`.
- Vollständige, gültige Ausweissätze können in der GwG-Personenansicht nun
  direkt über „Als geprüft markieren“ bestätigt werden. Nach der Bestätigung
  aktualisieren sich Ausweisstatus, Prüfhinweise und Freigabegate automatisch;
  der Umweg über „Bearbeiten“ und ein manueller Seitenreload entfallen.
- Veraltete Formulare für allgemeine GwG-Personenangaben verlangen keinen
  manuellen Seitenreload mehr. Der aktuelle Serverstand wird automatisch
  nachgeladen, mit unberührten Feldern zusammengeführt und lokale Eingaben
  bleiben zur Prüfung und zum erneuten Speichern erhalten. Betroffen sind
  `GWG-BENEFICIAL-OWNERS-001`, `GWG-REPRESENTATIVE-AUTHORITY-001` und
  `GWG-IDENTIFICATION-EVIDENCE-001`.
- Die Jobs-Übersicht leitet ihre Überwachungsfenster jetzt aus den tatsächlichen
  Scheduler-Plänen ab. Auch sehr häufige, nächtlich pausierende sowie monatliche
  Queues werden ohne falsche Stale-Alarme überwacht; erfolgreiche und
  fehlgeschlagene Diagnosedaten bleiben dafür bis zu 60 Tage begrenzt erhalten.
- „Abmelden“ im Konto-Menü der oberen Leiste sendet den Logout-POST jetzt
  zuverlässig über ein dauerhaft gemountetes Formular. Das Schließen des
  Dropdowns kann den Submit nicht mehr vorzeitig abbrechen.
- Wissensanhänge lassen sich nach dem Datenmodellwechsel wieder hochladen. Der
  Dev-Stack lädt dazu den neu generierten Prisma-Client; verständliche
  Fehlermeldungen ersetzen interne Upload-Fehlercodes.
- Ein abgelaufener oder anderweitig nicht mehr gültiger Ausweis wird nicht
  länger als fehlend bezeichnet. Neu erfasste, gültige Ausweise und aktuelle
  Registerauszüge werden nicht mehr irrtümlich sofort unter den alten
  Nachweisen einsortiert; mehrere gleichzeitige aktuelle Ausweise derselben
  Person werden verhindert.
- Beim Aufklappen eines Handelsregisterauszugs bleibt ein daneben angeordneter,
  vorhandener Transparenzregisterauszug nicht mehr scheinbar leer. Offene
  Uploadformulare und die redundante Auswahl des Nachweistyps in jedem
  Registerbereich wurden entfernt.
- **[Scope]** Der Portal-Logout akzeptiert nach einem Magic-Link-Login den von
  Chromium unter `Referrer-Policy: no-referrer` gesendeten opaken
  `Origin: null` ausschließlich zusammen mit browsergesetztem
  `Sec-Fetch-Site: same-origin`. Cross-Site- und headerlose Requests bleiben
  gesperrt; der reale Logout-E2E-Fall prüft zusätzlich den 303-Redirect und
  die Cookie-Löschung (`0c1f8174`).
- Tax-CMS: Gegenzeichnen (auch mit Befund), Bestätigen im Mandanten-Portal und die Entscheidung über
  Frequenzabweichungen übermitteln den angezeigten Stand. Hat er sich geändert, wird nichts
  übernommen und die Seite bittet um Neuladen (TCMS-DIENST-001).
- Tax-CMS: Beim Gegenzeichnen lässt sich eine Feststellung auch zu einer Kontrolle ohne verknüpftes
  Risiko erfassen (TCMS-DIENST-001).
- Tax-CMS: Durchführungen, die eine Neuplanung nach dem Stichtag entfernt hat, erscheinen in
  früheren Ständen ohne ins Leere führenden Verweis (TCMS-DIENST-001).
- Tax-CMS: Ist die einzige Feststellung zu einer Durchführung mit Befund verworfen, lässt sich beim
  Gegenzeichnen eine neue erfassen; bisher wies der Dienst die Gegenzeichnung ab (TCMS-DIENST-001).
- Tax-CMS: Zu §-153-Entscheidungen ohne Frist sendet das Formular kein Datum mehr; ein trotzdem
  übermitteltes Datum ist ein Feldfehler (TCMS-DIENST-001).
- Tax-CMS: Länder ohne Stand für das Jahr des Stichtags sind im Länder-Monitor und in der
  Beschreibung als „nicht aktuell“ gekennzeichnet; die Jahresangaben der Lieferschwelle folgen dem
  Stichtag (TCMS-DIENST-001).
- Tax-CMS: Offene Mitteilungen ohne Rückmeldung verdecken keine neueren mehr: Der Worker blättert je
  Lauf durch den Postausgang, höchstens 20 Seiten mit je 50 Mitteilungen (MAIL-OUTBOX-001).
- Tax-CMS: Die Karte zur EU-Lieferschwelle nennt auch einzelne Länder ohne Stand für das laufende
  Jahr, deren Beträge in der Summe fehlen; bisher erschien der Hinweis nur, wenn alle Länder
  betroffen waren (TCMS-DIENST-001).
- Tax-CMS: Nach einem Jahreswechsel belegt die Ländererfassung das laufende Jahr nicht mehr mit dem
  Betrag des alten Jahres vor; als Vorjahr wird er nur aus dem direkten Vorjahr übernommen
  (TCMS-DIENST-001).
- Tax-CMS: Solange das Verwerfen einer Feststellung beantragt ist, ist das Schließen mit Angabe des
  Grundes gesperrt, statt mit einer allgemeinen Meldung zu scheitern (TCMS-DIENST-001).
- Tax-CMS: Unplausibel frühe Tage und Monate in der Ländererfassung werden am betroffenen Feld
  gemeldet (TCMS-DIENST-001).
- Tax-CMS: Antwortet der Dienst auf Rückmeldungen zu Mitteilungen nicht, hält das die Zustellung für
  andere Kanzleien nicht mehr stundenlang auf: Je Lauf und Kanzlei dauern die Rückmeldungen zusammen
  höchstens etwa 60 Sekunden, der Rest folgt im nächsten Lauf (MAIL-OUTBOX-001).
- Eine Neubuchung nach Storno übernimmt den Text des Originals auch dann richtig, wenn Text oder
  Stornogrund ' – ' enthält (NP-30).
- Eine Sondervorauszahlung galt als überholt und gesperrt, sobald sich das Vorjahr änderte; sie
  bleibt übermittelbar und bekommt einen Hinweis. Eine Voranmeldung, deren Gestattung der
  Ist-Versteuerung endete, heißt überholt statt 'sperrende Abweichung' (FIBU-ELSTER-USTVA-001).
- Große Buchungsstapel mit Antworten über 8 MiB lassen sich wieder öffnen (FIBU-DIENST-001).
- Prüferansicht: Liegt im gewählten Zeitraum keine Buchung eines freigegebenen Kontos, nennt das
  Kontoblatt das Konto und „Im gewählten Zeitraum keine Buchungen“ statt „Konto nicht im Umfang“
  (FIBU-AKTEUR-001).

### Sicherheit

- n8n macht den ersten Aufrufer seiner Einrichtung zum Eigentümer. Der verwaltete Traefik und die
  nginx-Vorlage nehmen dieses Konto nicht mehr über die öffentliche Adresse an; es entsteht über den Server
  (`http://localhost:5678/setup`). **Bestehende Installationen prüfen sofort, ob das Eigentümerkonto das
  eigene ist,** und legen es sonst an ([Abfrage](docs/operations/release.md#eigentümer-von-n8n-prüfen)).
  `doctor` warnt, solange n8n keinen Eigentümer hat. Ein eigener Proxy und ein schon eingerichteter
  n8n-VHost aus der nginx-Vorlage brauchen die Sperre von Hand (Prüfberichte
  [Traefik](docs/reviews/2026-12-31-erstinstallation-traefik.md) und
  [nginx](docs/reviews/2026-12-31-erstinstallation-nginx.md)).
- Gehört n8n schon einem Fremden, entfernt der Reset von n8n ihn nicht: API-Key, Workflows und zweiter
  Faktor bleiben. Die Betriebsdoku beschreibt den Weg über eine leere Datenbank und nennt die Zugänge,
  die danach zu wechseln sind ([Anleitung](docs/operations/release.md#fremdes-konto-aus-n8n-entfernen)).
- Die Images von Kanzlei, Portal, Worker und Lesedienst verlangen mindestens BusyBox `1.37.0-r35`. Das
  schließt je Image neun als hoch eingestufte Meldungen aus dem Basis-Image (CVE-2026-140044,
  CVE-2026-38754 und CVE-2026-124747 in drei Paketen).
- **[Scope]** Die Datenbank trennt Mandanten derselben Kanzlei jetzt selbst: Mitarbeitende erreichen nur
  Mandanten mit Zugriff, Portalkontakte nur den eigenen, auch wenn eine Abfrage der Anwendung den
  Filter vergisst. Grenzen, die eigenes SQL voraussetzen, stehen im Prüfbericht
  (ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#angriff-auf-die-mandantengrenze)).
- **[Scope]** Kanzlei und Portal haben keine Datenbankverbindung mehr, die die Trennung der Kanzleien und
  Mandanten umgeht. Nur der Worker und die Betriebswerkzeuge nutzen sie noch (ACCESS-TENANT-RLS-001,
  ungeprüfter Entwurf; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Das Portal hat eigene Zugänge zu Datenbank, Redis, Objektspeicher, fibu und Tax-CMS und
  einen eigenen Sitzungsschlüssel. Für wen es handelt, bestimmt die Datenbank aus der Sitzung; es liest
  nur über Sichten mit den eigenen Zeilen des Kontakts. Sitzungen enden nach 24 Stunden und sofort bei
  Abmeldung, Sperre, Adresswechsel und Mandatsende. Seiten und Aktionen der Kanzlei sind unter der
  Portaladresse nicht mehr erreichbar und umgekehrt; nur der Prüflink `/audit-verify` bleibt dort
  (ACCESS-TENANT-RLS-001, FIBU-AKTEUR-001, TCMS-AKTEUR-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Neue Schlüssel und Passwörter legen `./taxtronik update` und `deploy` selbst in `.env` an:
  `TAXTRONIK_PORTAL_PASSWORD`, `PORTAL_AUTH_SECRET`, `S3_SECRET_KEY_WEB`, `_PORTAL`, `_WORKER` und
  `_INIT`, `REDIS_PASSWORD` sowie dasselbe mit `_WEB`, `_WORKER`, `_PORTAL` und `_PORTAL_WORKER`. Wer
  Compose direkt aufruft, führt vorher mit dem neuen Stand `./taxtronik doctor --fix` aus
  ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md#beim-ausrollen-beachten)).
- **[Scope]** Kanzlei, Portal, Worker, Bucket-Einrichtung und Betrieb haben getrennte Zugänge zum
  Objektspeicher. Kanzlei und Portal erreichen die Datenbanksicherungen nicht mehr, und kein dauerhaft
  laufender Dienst kann Sperrvorgaben ändern. Das Portal kann Dokumente weder überschreiben noch löschen
  oder sperren und erreicht interne nach ihrem Umzug nicht mehr. Neue Dateien legt es im Bucket
  `eingang` ab; Prüfung, Frist und Ablage übernimmt der Worker (BACKUP-DRILL-INTEGRITY-001,
  DOC-OBJECT-LOCK-001, DOC-VERSION-IMMUTABILITY-001, DOC-RETENTION-CLASS-001, ungeprüfte Entwürfe;
  Prüfberichte [Etappe 2](docs/reviews/2026-12-28-umbau-etappe-2.md) und
  [Etappe 5](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Der Webdienst sieht die lokalen Sicherungen nicht mehr: Das Sicherungsverzeichnis,
  `BACKUP_LOCAL_DIR` und der PostgreSQL-Client im Web-Image entfallen. Der Worker bindet nur noch das
  Unterverzeichnis `restore-drill` ein (BACKUP-DRILL-INTEGRITY-001;
  [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-1.md)).
- **[Scope]** BWA-Tabellen, PDF, DOCX und eingehende Mails wertet der neue Dienst `lesedienst` aus, ohne
  Zugangsdaten und ohne Internet, je Datei in einem eigenen Prozess. `deploy` und `update` starten ihn
  mit; er braucht bis zu 2,5 GB Arbeitsspeicher (BWA-IMPORT-MAPPING-001, MAIL-INBOX-001,
  CLIENT-ASSISTANCE-001, RISK-AI-SUGGESTION-001, GWG-IDENTIFICATION-EVIDENCE-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Überlastschutz: Ein einzelner Absender kann Kanzlei, Portal und Traefik nicht mehr
  beenden. Anfragen mit sehr vielen Feldern oder langen Feldnamen lehnen sie ab, ebenso Formulare, deren
  Trennzeile kürzer als 30 Zeichen ist; Browser senden längere. Inhalt, der der Trennzeile ähnelt, hält
  sie nicht mehr an. Traefik und die nginx-Vorlage begrenzen jeden Absender auf 30 Seiten und zwei
  Uploads zugleich und auf 200 Anfragen je Sekunde. Antwortet der Objektspeicher nicht binnen
  5 Sekunden, scheitern Uploads. Wer die nginx-Vorlage nutzt, übernimmt sie neu; eigene Proxys müssen die
  [Anforderungen](docs/operations/subdomain-trennung.md#2-reverse-proxy) erfüllen. **Gegen eine Flut neuer
  Verbindungen richtet der Betreiber zusätzlich eine Regel in der
  [Firewall](docs/operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen) ein;** der
  Assistent setzt sie nicht ([Prüfbericht](docs/reviews/2026-12-30-ueberlast-durch-einen-absender.md)).
- **[Scope]** Sehr viele oder sehr lange Einträge aus dem Portal machen Seiten der Kanzlei und des
  Portals nicht mehr unbenutzbar. Lange Listen zeigen die neuesten Einträge und nennen die Gesamtzahl;
  BWA-Planungen der Kanzlei gehen dabei vor. Übergroße Angaben weist die Datenbank ab
  (ACCESS-TENANT-RLS-001; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- **[Scope]** Redis verlangt eine Anmeldung. Kanzlei, Worker und Betrieb haben getrennte Zugänge, das
  Portal hat ein eigenes Redis (`redis-portal`, 128 MB, nicht im Backup). Mit leerer oder beschädigter
  Zugangsvorlage startet Redis nicht ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Datenbank, Redis und Objektspeicher kommen nicht mehr ins Internet, und jeder Container
  darf nur eine begrenzte Zahl von Prozessen starten. Das Portal erreicht Kanzlei, n8n, Virenscanner und
  das Redis der Kanzlei nicht. Der Virenscanner lässt sich über das Netz nicht mehr beenden und startet
  nach einem Absturz neu ([Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Rollen, Einzelrechte, Konten, Mandatszuständigkeiten und Einstellungen wie der
  Zugriffsmodus schreibt auch in der Datenbank nur die Leitung. Kontakte ändern ihre Anmeldeadresse
  nicht selbst (ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001).
- **[Scope]** Prüferkonten gelten in der Datenbank nicht mehr als Mitarbeitende und lesen nur Belege, die
  an fibu übergeben sind. Hinweise aus Rückmeldungen im Portal bekommen sie nicht mehr
  (ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001, ACCESS-NOTIFICATION-RECIPIENT-001).
- **[Scope]** An versendeten Rechnungen, freigegebenen GwG-Prüfungen, abgeschlossenen DSGVO-Anträgen,
  abgegebenen Lohnangaben, Dokumentfassungen und Vollmachten sind in der Datenbank alle Spalten fest,
  die nicht ausdrücklich offen sind (INV-LIFECYCLE-FREEZE-001, GWG-RISK-REVIEW-001,
  DSGVO-REQUEST-EVIDENCE-001, PAYROLL-INTAKE-001, DOC-VERSION-IMMUTABILITY-001, POA-LIFECYCLE-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** Die Datenbankrolle der Anwendung kann vieles nicht mehr löschen, was kein Ablauf löscht:
  Mandanten, DSGVO-Anträge, ausgefüllte Formulare, Lohnerfassungen und Lohnexporte, Vollmachten,
  Steuerbescheide, Gespräche, Personenanker, Vorgänge und Ausgaben des Belegassistenten, den Posteingang
  des Portals und Kampagnen zum Jahreswechsel. Über Löschen und Neuanlegen ließ sich eine
  festgeschriebene Zeile ersetzen. Am Migrationsprotokoll hat sie keine Rechte mehr (ACCESS-TENANT-RLS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md)).
- **[Scope]** Die Datenbank ordnet einen Zeiteintrag nur noch einer Rechnung desselben Mandanten zu
  und interner Zeit keine. Bisher prüfte das allein die Anwendung. Findet das Update eine falsche
  Zuordnung, bricht es mit Anzahl und Verweis auf das
  [Betriebshandbuch](docs/operations/day-2-operations.md#abgebrochene-migration) ab
  (INV-TIME-ENTRY-CLAIM-001, ACCESS-TENANT-RLS-001).
- **[Scope]** Fällige GwG-Unterlagen vernichtet auch in der Datenbank nur die Leitung
  (GWG-RETENTION-DESTRUCTION-001, ungeprüfter Entwurf;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Vorgänge verweisen nur noch auf Vorgänge, die die handelnde Person sieht. Mails tragen
  keine Dokumente anderer Mandanten, Lohnunterlagen oder vertraulichen Dokumente als Anhang
  (MAIL-OUTBOX-001, ACCESS-CLIENT-MODE-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- Mailanhänge und Abrufe setzen überall eine abgeschlossene Virenprüfung ohne Fund voraus. Eine Mail
  wartet darauf bis zu 24 Stunden, danach gilt sie als gescheitert und die Kanzlei bekommt einen Hinweis
  (MAIL-OUTBOX-001, DOC-UPLOAD-JOURNAL-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Einträge ins Prüfprotokoll verkettet die Datenbank selbst, mit eigener Uhrzeit, nur unter der
  eigenen Kennung und am Ende der Kette; Größe und Verschachtelung sind begrenzt. Beim
  Vier-Augen-Prinzip zählen nur Einträge von Personen der Kanzlei (AUDIT-HASH-CHAIN-001,
  RISK-CATALOG-FOUR-EYES-001, TAX-DEADLINE-AUTOREQUEST-001, ungeprüfte Entwürfe;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Portalkontakte ändern in der Datenbank nur eigene Angaben; Zeitpunkte, Urheber und Fristen
  prüft die Datenbank (DOC-RETENTION-CLASS-001, ACCESS-TENANT-RLS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Einwilligungen: Angemeldete Kontakte können auch in der Datenbank nur widerrufen, nicht mit
  eigenem Hinweistext erteilen. Die Selbstauskunft bei der Aufnahme ist nicht betroffen
  (DSGVO-CONSENT-SNAPSHOT-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- **[Scope]** Vollmacht: Der gespeicherte Code lässt sich nicht mehr ausrechnen, auch nicht mit dem
  Datenbankzugang der Kanzlei (POA-SIGNING-CONFIRMATION-001, ungeprüfter Entwurf;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)).
- **[Scope]** Neue Passwörter und Backup-Codes der Kanzleikonten sind mit argon2id gehasht. Vorhandene
  Passwörter gelten weiter und werden bei der nächsten Anmeldung umgestellt, bestehende Sitzungen
  bleiben (ACCESS-TENANT-RLS-001, ungeprüfter Entwurf; [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Kanzlei-Anmeldung: Eine Ablehnung erscheint nach 250 bis 500 ms, bei bekannten und
  unbekannten Adressen nach derselben Zeit. Ein übergroßes Passwort kann den Webdienst nicht mehr
  beenden; Eingaben über 4.096 Zeichen gelten als falsches Passwort (ACCESS-TENANT-RLS-001;
  [Prüfbericht](docs/reviews/2026-12-29-umbau-etappe-5.md)).
- **[Scope]** Kanzleiweite Zahlen sehen nur noch Admin und Partner. Für alle übrigen zählen
  „Auswertungen“, Workflow-Vorlagen und Formularvorlagen nur Mandanten mit Zugriff. Vorher konnte der
  Engpass-Schritt der Workflow-Auswertung den Titel eines Schritts bei einem vertraulichen Mandanten
  nennen (ACCESS-CLIENT-MODE-001; Prüfberichte [Etappe 1](docs/reviews/2026-12-28-umbau-etappe-1.md) und
  [Etappe 2](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- **[Scope]** Drei fibu-Aktionen prüfen den Mandantenzugriff jetzt auch, wenn in der Anfrage die
  Mandanten-ID fehlt. Bisher konnte eine Person mit fibu-Recht, die die ID einer Belegübergabe
  kannte, den Beleg eines gesperrten Mandanten als erledigt vermerken oder erneut übergeben.
  Datenbankabfragen mit einer Bedingung ohne Wert werden nun überall abgewiesen; Prisma ließ eine
  solche Bedingung weg (ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001; [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-2.md)).
- **[Scope]** Ob es einen verborgenen Vorgang gibt oder wie er steht, verraten weder die Meldungen der
  Anwendung noch die Funktionen der Datenbank. Betroffen waren unter anderem Termine, Fristen,
  Telefonnotizen, Mails und Analysen; die verbleibende Ausnahme nennt der Prüfbericht
  (ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001, RISK-CONFIDENTIAL-ANALYSIS-001, MAIL-INBOX-001;
  Prüfberichte [Etappe 2](docs/reviews/2026-12-28-umbau-etappe-2.md) und
  [Etappe 3](docs/reviews/2026-12-29-umbau-etappe-3.md#als-nicht-zuständige-person)).
- **[Scope]** Mandantenportal: Eine Antwort auf eine Anforderung nimmt nur freigegebene, nicht
  gelöschte Dokumente an, und die Seite nennt den Titel nur, solange die Freigabe besteht
  (DOC-PORTAL-SHARING-001; [Prüfbericht](docs/reviews/2026-12-28-umbau-etappe-1.md)).
- Gespeicherte Links in Hinweisen und Lesezeichen führen nur in die Anwendung. Andere leert das Update
  (ACCESS-NOTIFICATION-RECIPIENT-001).
- Der ungenutzte Bildendpunkt `/_next/image` antwortet mit 404, und die Bildbibliothek sharp samt
  libvips ist nicht mehr im Web-Paket enthalten.
- Vorschauen von Dateien erhalten ihre eigene Inhaltsrichtlinie (CSP) jetzt auch im Browser; Texte
  laufen darin ohne Zugriff auf die Anwendung. Bisher ersetzte der Proxy der Anwendung sie
  (DOC-PORTAL-SHARING-001; [Prüfbericht](docs/reviews/2026-12-31-csp-der-datei-routen.md)).
- js-yaml 4.3.3 schließt GHSA-2xrw-5p2q-h55j (hoher Verbrauch von Rechenzeit und Speicher durch
  präparierte YAML-Dateien), auch in fibu (Stand `f4269e469`).
- Verwaltetes Traefik von 3.7.19 auf 3.8.3 aktualisiert. Das schließt zehn Sicherheitsmeldungen des
  Herstellers; mit der ausgelieferten Konfiguration war keine davon erreichbar. HIGH-Paketbefunde im
  Image: 19 → 3. Wer einen eigenen Traefik betreibt, aktualisiert ihn selbst
  ([Prüfung](docs/reviews/2026-12-27-traefik-3-8-3.md)).
- **[Scope]** Anmeldung bei erschöpftem Passwortkontingent: Bestehende und unbekannte Konten
  durchlaufen denselben Hashvergleich und sind an der Antwortzeit nicht zu unterscheiden.
- **[Scope]** Rücksprungziele nach der Anmeldung prüft eine gemeinsame Funktion für Kanzlei und
  Portal. Der Entwicklungsserver schreibt keine Argumente von Server Actions mehr ins Protokoll.
- **[Scope]** Beim Abmelden und bei der Anmeldung eines anderen Portalkontakts fallen angefangene
  Belege und andere Eingaben aus dem Browser weg. Anzeigeeinstellungen, „Zuletzt“ und gespeicherte
  Ansichten bleiben (ACCESS-TENANT-RLS-001, ACCESS-SEARCH-SCOPE-001).
- **[Scope]** Mandantenportal und Kalenderabo zeigen nur noch Termine, die weder intern noch privat
  sind, und nie die internen Notizen. Die Datenbank erzwingt die Auswahl für Portalkontakte; Mails
  zu internen oder privaten Terminen gehen nicht mehr hinaus (APPT-CLIENT-VISIBILITY-001).
- **[Scope]** BWA-Planungen im Portal beachten beim Öffnen, Ändern und Löschen die Portalfunktionen.
  Planungen der Kanzlei sind für Mandanten schreibgeschützt (BWA-PROJECTION-001).
- **[Scope]** Antworten per E-Mail (n8n) auf persönliche Bescheid-Rückfragen und
  Feedback-Einladungen werden abgewiesen; sie sind nur im Portal möglich. Der Mailweg löst jetzt
  `request.responded` aus (CLIENT-FEEDBACK-001, TAX-NOTICE-DECISION-001).
- **[Scope]** GwG-Einladung: Das Mandatsende widerruft offene Einladungen, auch beim Abschluss der
  Mandatsübergabe. Ausstellen, Öffnen, Hochladen und Einreichen setzen ein laufendes Mandat voraus
  (`GWG-SELF-ONBOARDING-001`, `CLIENT-MANDATE-LIFECYCLE-001`, `CLIENT-OFFBOARDING-001`).
- **[Scope]** Die Anonymisierung beendeter Mandate ersetzt jetzt auch Rechercheaufträge samt
  Klartext-Zuordnung, Analysetitel, Diskussionsbeiträge, Formularnamen und -fassungen, Workflows und
  offene Anforderungen. Bereits anonymisierte Mandate mit verbliebenen Angaben erscheinen zum
  bestätigten Nachlauf (DSGVO-MANDATE-ANONYMIZATION-001).
- **[Scope]** Personalfragebogen: Sobald die arbeitnehmende Person etwas gespeichert hat, stellt nur
  noch die Kanzlei einen Ersatzlink aus; die Datenbank setzt das durch. Offene Links zu solchen
  Vorgängen werden einmalig widerrufen, jede Ausstellung steht im Audit (`PAYROLL-INTAKE-001`).
- **[Scope]** Vertrauliche Subsumtionen: Unbeteiligte öffnen die Detailseite nicht mehr, Zugewiesene
  sehen nur ihre Textstelle unter neutralem Titel. Dokumente des Aktenregals erscheinen für beide
  weder in der Dokumentenliste noch in der Suche; die Datenbank setzt das durch
  (`RISK-CONFIDENTIAL-ANALYSIS-001`).
- **[Scope]** Wiedervorlagen aus vertraulichen Subsumtionen nennen weder Begriff noch Fundstelle.
  Bestehende Einträge werden mit dem Update und beim Kennzeichnen als vertraulich bereinigt.
- **[Scope]** Rechercheversand: Bekannte Namen werden auch gebeugt, einzeln, getrennt und in anderer
  Reihenfolge ersetzt, dazu Registernummern und gängige Schreibweisen von Steuernummern, IdNr, IBAN,
  Telefon, Datum und Beträgen. Berücksichtigt sind auch frühere Kontakte und GwG-Personen. Die
  Vorschau bitte weiterhin prüfen (`RISK-EXTERNAL-ANONYMIZATION-001`).
- **[Scope]** Die E-Mail-Einstellungen geben das gespeicherte SMTP-Passwort nicht mehr an den
  Browser, die Integrationsseite keine Teile von `AUTH_SECRET`. „Passwort beibehalten“ gilt nur noch
  für denselben Server und Benutzernamen, beim Speichern wie beim Testversand.
- **[Scope]** Zugriffsschutz: Ein länger offenes Stammdatenformular hebt die Vertraulichkeit eines
  Mandanten nicht mehr auf. Hat eine andere Person den Stand geändert, wird nichts gespeichert
  (ACCESS-CLIENT-MODE-001).
- **[Scope]** Zugriffsschutz: Die Doppelwarnung bei der Mandantenanlage nennt den Namen eines
  Treffers nur noch bei eigenem Zugriff. „%“ und „_“ gelten in der Suche nicht mehr als Platzhalter
  (ACCESS-CLIENT-MODE-001).
- **[Scope]** Zugriffsschutz: Portalkontakte erreichen Terminanfragen auch in der Datenbank nur für
  den eigenen Mandanten (ACCESS-TENANT-RLS-001, APPT-CLIENT-VISIBILITY-001).
- **[Scope]** Zugriffsschutz: Eine länger offene Bearbeitungszeile macht die ersetzte E-Mail eines
  Ansprechpartners nicht wieder zur Anmeldeadresse (ACCESS-TENANT-RLS-001).
- **[Scope]** Zugriffsschutz: „Letzte Aktivitäten“ im Dashboard zeigt Mitarbeitenden nur noch
  Vorgänge und Namen zugänglicher Mandanten, der Leitung weiterhin alle (ACCESS-CLIENT-MODE-001).
- **[Scope]** Zugriffsschutz: Dashboard-Kacheln zählen nur noch, was auch die verlinkte Liste zeigt
  (ACCESS-CLIENT-MODE-001).
- **[Scope]** Personen der Kanzlei legen Hinweise für andere nur noch über eine geprüfte
  Datenbankfunktion an; Empfänger müssen zur Kanzlei gehören und aktuellen Mandantenzugriff haben
  (`ACCESS-NOTIFICATION-RECIPIENT-001`).
- **[Scope]** `pnpm verify:chain` prüft gespeicherte RFC-3161-Token auch ohne
  `TIMESTAMP_AUTHORITY_URL` kryptografisch und je Kanzlei mit deren Zeitstempelstelle; bisher galten
  sie dann ungeprüft als gültig (`AUDIT-RFC3161-ANCHOR-001`).
- **[Scope]** Die Kettenprüfung meldet zusätzlich Einträge und Anker mit IDs unter 1, Siegel mit
  falschem Tag, gelöschte Siegel und Archivdateien, die vom Audit-Log abweichen; über 48 Stunden
  verspätete Zeitstempel stehen als Hinweis dabei (`AUDIT-HASH-CHAIN-001`,
  `AUDIT-RFC3161-ANCHOR-001`, `AUDIT-ARCHIVE-001`).
- **[Scope]** nginx-Vorlage: `location /api/` übergibt wieder `Host` und die echte Client-IP; vom
  Client gefälschte `X-Forwarded-*`-Werte kommen nicht mehr durch. Wer die Vorlage kopiert hat,
  entfernt dort die Zeilen `proxy_set_header Upgrade` und `Connection`.
- **[Scope]** Master und Filer des Object-Stores sind nur noch im eigenen Container erreichbar.
  Zuvor konnte ein n8n-Workflow Dokumente ohne Anmeldung lesen und trotz Object-Lock löschen. n8n,
  ClamAV, Signal, eric-bridge und Reverse-Proxy stehen in eigenen Netzen; `deploy` und `update`
  melden Container, die noch im alten Netz hängen.
  [Hinweise zum Update](docs/operations/day-2-operations.md#update-auf-getrennte-container-netze).
- HTTP- und Mail-Knoten in n8n erreichen private Adressen nur nach Freigabe. Frei sind die App, die
  eigene Domain und `SMTP_HOST`; weitere Ziele über `N8N_SSRF_ALLOWED_HOSTNAMES` und
  `N8N_SSRF_ALLOWED_IP_RANGES`.
- Die CI-Prüfung auf gepinnte Actions und Images erkennt alle Schreibweisen und nennt die Anzahl.
  Ein weiterer Guard meldet Testdateien und Shell-Skripte, die kein CI-Job aufruft.
- `bullmq` 6.7.15 statt 5.81.6 und damit `cron-parser` 5.10.7 statt 4.9.0 gegen Speicherüberlauf durch
  überlange Cron-Ausdrücke (GHSA-r9w7-75q6-r884). Die Zeitpläne der Konsole stehen fest im Code und
  waren darüber nicht angreifbar. Wartende Aufträge und Zeitpläne laufen nach Update und
  Rollback weiter; ein CI-Test übernimmt dafür einen Bestand aus BullMQ 5. Wer eine Queue von Hand
  pausiert hat, setzt sie vor Update und Rollback fort
  ([Prüfbericht](docs/reviews/2026-12-23-bullmq-6.md)).
- `domutils` (über `mailparser`) auf 4.1.2 angehoben. Ältere Fassungen erschöpft tief
  verschachteltes HTML (u. a. GHSA-42h4-gpjh-8xhf). TaxTronik ruft die betroffenen Funktionen nicht
  auf.
- CI: Die Prüfung der Paketquellen (`scripts/ci/apt.sh`) erkennt fremde Server in
  `*.sources`-Dateien jetzt in jeder Schreibweise, die apt liest, auch auf Fortsetzungszeilen.
- n8n und der Task-Runner laufen in Produktion, Entwicklung und im CI-Smoke mit 3.7.4 statt
  3.4.5. 3.7.4 bringt den MongoDB-Treiber 7.9.1 und behebt damit CVE-2026-126837 (zwei
  kritische Befunde), der den Image-Job von `security.yml` seit dem 16. Dezember sperrte; laut
  Trivy 0 statt 2 kritische und 3 statt 68 hohe Befunde im n8n-Image. 3.7 ist bei n8n noch
  Vorabversion, ausdrücklich so gewählt; die stabile 3.6.8 hätte den Befund behalten.
  Bestandsdaten von 3.4.5 übernimmt n8n beim Start (Upgrade-Proben mit PostgreSQL und SQLite
  bestanden). Den Migration Report für n8n 3 bietet 3.7 nicht mehr an. Nachweise im
  [Bericht](docs/reviews/2026-12-18-n8n-3-7-4.md).
- Prüferkonten auch in der Datenbank nur mit dem Recht „Prüferkonten“ (E18): Der Trigger
  `staff_user_auditor_account_guard` weist Anlegen, Ändern und Löschen eines Prüferkontos durch
  einen Staff-Akteur ohne `FIBU_AUDITOR_MANAGE` ab (ADMIN und PARTNER implizit, aktiver Akteur im
  Tenant des Kontexts), auch durch ein Prüferkonto selbst; die eigene Anmeldung bleibt möglich,
  Status, Name und Adresse nicht. Anmeldung, Sperrzähler, CLI und Seeds ohne Akteurskontext
  sind nicht betroffen.
- fibu-Anbindung (F5): Geheimnisse des Dienstes (Token, Schlüssel, Siegel-Schlüsselring,
  TSA-Vertrauensanker, Zugänge, Datenbankverbindungen und -passwörter) nur als Dateien in den
  Containern, nie als Wert in deren Umgebung, in einer `.env` oder in der Prozessumgebung von
  Compose: Compose-Secrets mit Quelle `file` aus `.taxtronik/fibu-laufzeit/` (root, 0700; je
  lesendem Dienst eine Datei 0400 mit dessen UID), `read_only` bleibt an allen Diensten; eigene interne Netze, nur fibu-worker hat Ausgang; der Siegel-Schlüsselring wird
  nie ersetzt und liegt im verschlüsselten Full-Backup. `staffAuth()` weist Prüferkonten ab;
  Prüferkonten erhalten weder Rollen noch Einzelrechte, die Kontoart ist unveränderlich;
  Bestätigungen für Prüfer nur bei aktivem Konto, eingeschaltetem Modul und nicht
  anonymisiertem Mandanten; eine erneute Anmeldung ist einmalig und an Sitzung und Aktion
  gebunden. Der Systemakteur des Workers ist je Tenant unveränderlich und darf nur die
  Abhol-Endpunkte rufen.

- `semver` 6.3.2 und 7.8.6 statt 6.3.1 und 7.8.5 (GHSA-rfgr-cjwv-66j6, ReDoS beim Parsen von
  Versionsbereichen): zweig-genaue Overrides `semver@6` und `semver@7`, weil BullMQ 5.81.6
  `semver` exakt auf 7.8.5 pinnt. Beide Versionen erschienen am 2. November, ohne
  Release-Age-Ausnahme; keine Install-Hooks. Der Dependency Audit ist damit in allen drei Stufen
  ohne Befund. Der Image-Job bleibt rot: CVE-2026-126837 im MongoDB-Treiber von n8n ist in keiner
  stabilen n8n-Version behoben ([Prüfbericht](docs/reviews/2026-12-16-semver-und-n8n-mongodb.md)).
- `minimumReleaseAgeExclude` ist leer: Die Ausnahmen für `nodemailer@9.0.1`, `undici@8.9.0`,
  `nanoid@3.3.18`, `deepmerge-ts@8.0.0` und `brace-expansion@1.1.18 || 5.0.9` betrafen keine
  Version im Lockfile mehr, `cross-spawn@7.1.2` hat die Mindestreife von sieben Tagen erreicht.
  Der Supply-Chain-Guard erwartet die leere Liste und weist Ausnahmen in Flow-Schreibweise
  (`[a, b]`) zurück, die seine Soll-Listen zuvor nicht erkannten. Nachweise im
  [Prüfbericht](docs/reviews/2026-12-09-renovate-45-und-release-age-ausnahmen.md).
- Node.js 24.24.0 statt 24.22.3 als Sicherheitsausnahme vor Ablauf der siebentägigen
  Mindestreife (Sicherheitsrelease mit 16 CVEs, davon vier High in TLS, HTTP/2 und Crypto):
  `.nvmrc` für alle Workflows und die vom Betriebsskript installierte Host-Laufzeit
  (`HOST_NODE_VERSION` mit den signaturgeprüften SHA-256-Werten für linux-x64 und linux-arm64).
  Web und Worker laufen noch mit Node 24.22.3: Ein offizielles Image mit 24.24.0 gibt es noch
  nicht, und es erscheint nur noch für Alpine 3.24 und 3.25. Nachweise im
  [Prüfbericht](docs/reviews/2026-12-09-node-24-24-0-sicherheitsausnahme.md).
- Code-Nodes von n8n laufen nicht mehr im n8n-Prozess, sondern im eigenen Dienst
  `n8n-runner` (offizielles Runner-Image in der distroless-Variante, exakt die n8n-Version).
  Der Runner erreicht über ein internes Netz nur den Task-Broker von n8n, nicht Datenbank,
  Redis, Object Store, App oder Internet, und hat weder das n8n-Volume noch Credentials.
  Er läuft ohne Root, mit schreibgeschütztem Dateisystem und nur für JavaScript. n8n und
  Runner teilen das neue Secret `N8N_RUNNERS_AUTH_TOKEN`; `deploy`, `update` und
  `doctor --fix` erzeugen es für bestehende Installationen. Renovate schlägt n8n und Runner
  nur gemeinsam vor. Nachweise im [Prüfbericht](docs/reviews/2026-12-02-n8n-3-upgrade.md#nachtrag-vom-2-dezember-externer-task-runner).
- Der Image-Scanner Trivy läuft in Security- und Release-Workflow mit 0.77.0 statt 0.71.0.
  Das Image ist jetzt über Versions-Tag und Digest gepinnt statt über `latest` mit Digest;
  die Cosign-Signatur des Digests stammt aus dem Release-Workflow des Tags v0.77.0. Zunächst
  stand der Scanner auf 0.76.2, weil 0.77.0 erst einen Tag alt war; wegen der Kompromittierung
  von Trivy-Releases im März 2026 gilt wie bei npm-Paketen ein Mindestalter von sieben Tagen.
  Die Freigaberegel bleibt unverändert. Nachweise im [Folgebericht](docs/reviews/2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md)
  und im [Bericht zur Übernahme von 0.77.0](docs/reviews/2026-12-09-renovate-updates-umsetzung.md#nachtrag-vom-9-dezember-scanner-und-renovate-image-aus-pr-12).
- `fast-xml-parser` steht auf 5.12.1 (GHSA-7cfw-w2rf-f3jc): Die Prüfung der EU-Sanktionsliste mit
  `XMLValidator` lief bei präparierten Attributen in quadratischer Zeit und konnte den
  Abgleichslauf blockieren. Der Override für `minimatch@10` steht auf 11.0.8 und schließt in den
  Entwicklungswerkzeugen GHSA-cf2h-pxjq-68xw (high), GHSA-hqmv-qgp3-jx75 und
  GHSA-c859-jr93-m5j4. Übernommen aus den Renovate-PRs 16 und 17, ohne deren
  Release-Age-Ausnahmen: Beide Fixversionen sind älter als sieben Tage. Nachweise im
  [Bericht](docs/reviews/2026-12-02-security-prs-und-audit-gate.md).
- `minimatch` 11 steht in den Entwicklungswerkzeugen auf 11.0.10 (GHSA-3924-r96c-gp9w, low):
  11.0.6 bis 11.0.9 ließen den gemeinsamen Matcher-Cache über einen `__proto__`-Schlüssel in
  den Optionen vergiften. Der neue Override `minimatch@11` erfasst die `^11`-Anfragen von
  ESLint, `@eslint/config-array` und typescript-estree; der bisherige Override `minimatch@10`,
  den Renovate-PR 18 allein angehoben hätte, greift seit ESLint 10.15 auf keinen Bezug mehr.
  Ohne Release-Age-Ausnahme, 11.0.10 ist älter als sieben Tage. Nachweise im
  [Bericht](docs/reviews/2026-12-09-mailparser-typen-und-minimatch-11-0-10.md).
- Der Dependency-Audit sperrt jetzt Produktionsabhängigkeiten ab „moderate“ und den gesamten
  Graphen einschließlich Entwicklungswerkzeugen ab „high“. Bisher sperrte nur „high“ in
  Produktion; die beiden Befunde oben blieben deshalb in CI unbemerkt. Die Release-Gate-Prüfung
  verlangt beide Schwellen, und der Supply-Chain-Guard weist Ausnahmen über `auditConfig` ohne
  Soll-Liste zurück. Der Vollbericht aller Schweregrade bleibt als Artefakt.
- ClamAV läuft in Compose, CI-Smoke und E2E-Dienst mit dem Hersteller-Rebuild von 1.5.5
  (Digest `cc5dfc09…`, Renovate-PR 10). Er bringt `libxml2` 2.15.4 mit; die sieben
  libxml2-Befunde des bisherigen Digests betreffen laut NVD nur ältere Versionen. Trivy sieht
  diese Bibliothek nicht mehr, weil sie keinem Alpine-Paket gehört; der Service-Image-Scan prüft
  sie deshalb selbst (nächster Eintrag).
  Nachweise im [Bericht](docs/reviews/2026-12-02-renovate-prs-10-13-14-15.md).
- **[Scope]** Der Service-Image-Scan erfasst im ClamAV-Image auch Bibliotheken, die keinem
  Alpine-Paket gehören und die Trivy deshalb nicht sieht. Die mitgebaute `libxml2` wird über
  ihre eingebaute Versionskennung gegen alle NVD-Einträge zu libxml2 abgeglichen. Ein Treffer
  sperrt das Image wie ein Trivy-Befund; eine weitere Bibliothek ohne Paket oder eine nicht
  lesbare Version macht den Scan unvollständig. Das Ergebnis liegt als `clamav-libraries.json`
  im Scan-Artefakt. CVEs, denen die NVD noch keine Versionsbereiche zugeordnet hat, erfasst die
  Prüfung nicht (ASSURANCE-RELEASE-EVIDENCE-001). Nachweise im
  [Bericht](docs/reviews/2026-12-02-clamav-libxml2-scanpruefung.md).
- n8n 3.4.5 bringt `cross-spawn` 7.1.2 mit und behebt damit den kritischen Befund
  CVE-2026-137199 im n8n-Image, der seit dem 1. Dezember den Service-Image-Scan sperrte. Die
  Freigaberegel bleibt unverändert; es gibt keine Einzelbewertung. Die Vorabversionen 3.5.x aus
  Renovate-PR 19 sind nicht übernommen. Nachweise im
  [Bericht](docs/reviews/2026-12-07-n8n-3-4-5.md).
- **[Scope]** Die Audit-Kette bleibt auch bei gleichzeitigen Schreibern linear. Ein eindeutiger
  Datenbankindex erlaubt je Kettenglied genau einen Nachfolger; Tagesabschluss, Fristen- und
  GwG-Export sowie der Rollout einer Jahresabschluss-Kampagne werden bei einem Konflikt
  automatisch wiederholt. Bisher konnte dabei ein zweiter Eintrag an denselben Vorgänger
  gehängt werden, und die Kettenprüfung meldete danach eine Abweichung. Die Migration bricht
  ab, wenn ein Bestand bereits eine verzweigte Kette enthält; das Vorgehen steht in
  [docs/operations/audit-kette-verzweigt.md](docs/operations/audit-kette-verzweigt.md)
  (AUDIT-HASH-CHAIN-001).
- **[Scope]** Formular-Einreichungen, der Vertretungsblock der Abwesenheiten und die Auswertung
  „Top-Mandanten nach Stunden“ zeigen nur noch Mandanten, auf die der Mitarbeiter Zugriff hat.
  Ein Upload in das Aktenregal einer Subsumtion verlangt Zugriff auf deren Mandanten, einen
  nicht archivierten Stand und das Schreibrecht. Ein Workflow lässt sich nur mit einem
  Sachverhalt desselben Mandanten starten (ACCESS-CLIENT-MODE-001).
- **[Scope]** Ein Restore aus dem Backup-Bucket bricht ab, wenn der Hash des Dumps nicht gegen
  einen Backup-Eintrag geprüft werden kann. `--expect-sha256` übergibt den Hash aus der eigenen
  Aufzeichnung, `--allow-unverified` gibt ein Objekt ausdrücklich frei. `--latest` wählt nur
  Objekte mit erfolgreichem Eintrag.
- **[Scope]** Die Prüfseite für externe Prüfer meldet die Audit-Kette nicht mehr als intakt,
  wenn das Kettenende hinter einem früher beobachteten Stand liegt (AUDIT-VERIFY-ALERT-001).
- **[Scope]** Die Magic-Link-Anforderung des Portals antwortet für bekannte und unbekannte
  Adressen im selben Zeitfenster. IP-Limits und die Kontosperre zählen IPv6-Adressen je
  /64-Präfix. Ein bereits widerrufenes Sitzungstoken kann die Sitzungen des Kontos nicht mehr
  erneut widerrufen.
- Der RSS-Abruf der Steuer-News verarbeitet auch präparierte Feeds in linearer Zeit. Bisher
  konnte ein Feed-Server Web und Worker für Minuten blockieren.
- `cross-spawn` ist auf 7.1.2 gepinnt. Die Version behebt eine Command-Injection
  beim Starten von Batch-Dateien unter Windows (GHSA-ghv9-86vm-4v8m). Das Paket
  kommt transitiv über Prisma und ESLint. Die Ausnahme von der siebentägigen
  Mindestreife ist versionsgebunden und im Supply-Chain-Guard hinterlegt.
  Befund und Nachweise stehen in der [Standprüfung](docs/reviews/2026-12-01-standpruefung.md).
- **[Scope]** ClamAV ist auf 1.5.5 gepinnt. Renovate prüft ClamAV-Patches und -Digests täglich.
  Die Security-CI scannt die sieben fest gepinnten Fremdimages im produktiven Compose-Stack,
  prüft die tatsächliche ClamAV-Engine gegen Herstellerreleases, Supportfristen und die
  NVD-Versionsbereiche und bewahrt die Scanberichte auf.
  Der Service-Image-Scan bewertet CVE-2025-68121 für die geprüfte gosu-Binärdatei
  im PostgreSQL-18.7-Digest auf Linux/amd64 als `not_affected`. Der Trivy-Befund
  bleibt sichtbar. Die Zusammenfassung weist den Prüfnachweis und die Zahl der
  sperrenden Befunde aus. Alle anderen behebbaren kritischen Befunde und technisch
  unvollständige Prüfungen sperren die Freigabe (ASSURANCE-RELEASE-EVIDENCE-001).
- PostgreSQL 18.7 (Alpine 3.23), n8n 2.48.7, SeaweedFS 4.54 und Traefik 3.7.19
  schließen die meisten kritischen Paketbefunde der bisherigen Serviceimages. Mit
  Redis 7.4.12 und AWS-CLI 2.42.1 entfallen dort weitere 216 HIGH-Paketbefunde.
  Der verbliebene PostgreSQL-Befund ist in der [Image-Nachprüfung](docs/reviews/2026-11-21-nachpruefung-imagepflege-und-codeabbau.md) erfasst.

- Nach dem Zurückspielen eines älteren Redis-Stands oder einem Failover waren
  bereits abgemeldete Sitzungen bis zum Ende ihrer 24-Stunden-Lebensdauer
  wieder gültig. Neues Betreiberkommando `./taxtronik revoke-all-sessions` setzt
  einen globalen Widerrufsstichtag für Mitarbeiter- und Portalsitzungen. Das
  Desaster-Recovery-Runbook schreibt es nach jedem Redis-Restore und Failover
  vor (`ACCESS-TENANT-RLS-001`).

- Hinweise auf externe Rechercheantworten berücksichtigen jetzt die separat
  gesetzte Vertraulichkeit einer Subsumtion. Nach einem Zuständigkeitswechsel
  erhält der frühere Bearbeiter keinen neuen Hinweis. Bereits vorhandene
  Hinweise verschwinden aus Liste und Zähler, sobald der Zugriff entfällt.
  (`ACCESS-NOTIFICATION-RECIPIENT-001`, `RISK-ARCHIVE-SNAPSHOT-001`)

- Web- und Worker-Images verlangen in Build und Laufzeit mindestens das
  von Alpine für CVE-2026-4738 korrigierte Systempaket `zlib 1.4-r0`.
  [Alpine-Sicherheitseintrag](https://security.alpinelinux.org/vuln/CVE-2026-4738).

- **[Scope]** Mandantenberechtigungen privilegierter Aufrufer werden an den
  Tenant gebunden (`ACCESS-CLIENT-MODE-001`). Archivierte Subsumtionen sperren
  auch die nachträgliche manuelle Ergebnisbearbeitung und die Neuanlage von
  Rechercheaufträgen (`RISK-ARCHIVE-SNAPSHOT-001`).
- **[Scope]** Die ClamAV-Bereitschaftsprüfung wertet die Antwort des Dienstes
  aus. Nach einer Störung prüft genau ein Aufruf, ob der Scanner wieder
  verfügbar ist. Der Docker-Build schließt lokale Schlüssel, Zugangsdaten und
  Umgebungsdateien auch aus Unterverzeichnissen aus.
- Der verwaltete Signal-Dienst prüft neue Engine- und Modellbestände vor dem
  Umschalten. Ein fehlgeschlagenes Update erhält die bisherige Installation.

- Prisma-Operator-Injection (`ACCESS-TENANT-RLS-001`, `RISK-AI-SUGGESTION-001`):
  Server-Action-Argumente sind zur Laufzeit untypisiert; ein Objekt wie
  `{ not: '' }` statt einer Kennung wäre in `findFirst`/`deleteMany` ein
  Filteroperator (FK-EXC-20261119-030). Der öffentliche Staff-Passwortschritt
  reichte den Kanzlei-Slug ungeprüft an `prismaOwner.tenant.findFirst` weiter
  (RLS-freier Owner-Client); Slug und E-Mail erreichen die Lookups jetzt nur
  noch als Strings, sonst gleiche generische Ablehnung mit genau einem
  Dummy-Vergleich. `deletePromptTemplateAction` hätte mit einem Operator-Objekt
  als `id` alle Prompt-Vorlagen der Kanzlei gelöscht, `llmStatusAction` las den
  KI-Status einer nicht genannten Analyse; beide prüfen ihre Kennungen jetzt
  vorab als UUID. Die übrigen gemeldeten `updateMany`/`deleteMany`-Stellen des
  Scanners erhalten ihre Filterwerte aus Zod-geprüften Eingaben, der Sitzung
  oder Datenbankzeilen und waren nicht ausnutzbar.
- HTML-Einfügestellen der Web-App (SAST-Befund `dangerouslySetInnerHTML`):
  Markdown aus Vollmachtsumfang (Unterschrifts- und Staff-Detailseite,
  `POA-SIGNING-SNAPSHOT-001`, `POA-LIFECYCLE-001`), Wissensartikeln,
  Kanzleileitfäden (`KNOWLEDGE-CONTEXT-001`), Rechercheergebnissen
  (`RISK-AI-SUGGESTION-001`), Datenschutzhinweisen und der Dokumentvorschau
  läuft über die eine Komponente `MarkdownContent`, die nur Quelltext annimmt
  und unverändert `renderMarkdown` nutzt. Der Leitfaden-Ladepfad liefert
  Markdown statt vorgerendertem HTML. Die Treffer der Wissenssuche kommen als
  Textsegmente und werden ohne HTML gerendert. Die ESLint-Regel
  `html-sink/no-html-sink` sperrt neue HTML-Einfügestellen außerhalb einer
  begründeten Ausnahmeliste (FK-EXC-20261119-020). Ein ausnutzbarer Pfad
  bestand nicht: Alle Stellen escapeten bereits vorher.
- Mitwirkungsvorgänge, Word-Reimport (`CLIENT-ASSISTANCE-001`): Der SHA-256 der
  gewählten DOCX-Version wird über `timingSafeEqual` statt `===` mit dem
  gespeicherten `externalDocumentHash` verglichen (FK-EXC-20261119-012).
  Schließt den Timing-Befund des Scanners. Ausnutzbar war die Stelle nicht:
  Verglichen werden Inhaltshashes von Dateien, die der Aufrufer bereits lesen
  darf, kein Geheimnis, und das Ergebnis meldet die Aktion ohnehin offen.
  Unveränderte Inhalte werden weiter abgelehnt.
- Dokument-Explorer: Ordner- und Sammel-Downloads starten nur noch über
  `startDocumentsDownload`, das Datei- und Ordner-IDs statt einer URL nimmt und
  stets `/api/staff/documents/download` dieses Origins ansteuert. Rechtsklick-Menü
  und Eintragsliste erhalten keine URL-Callback-Prop (`folderDownloadHref`) mehr.
  Schließt den XSS-Befund des Scanners zu `window.location.href` im
  Rechtsklick-Menü. Der einzige Aufrufer baute das Ziel bereits aus festem Pfad
  und kodierten IDs, ausnutzbar war die Stelle deshalb nicht.
- Secret-Box-Re-Wrap (S-08): Die SQL-Texte für Spalten-Ablageorte entstehen
  einmalig aus der festen Liste in `secret-box-rewrap.ts`; Tabelle und Spalte
  eines übergebenen Slots dienen nur noch als Nachschlageschlüssel und gelangen
  nicht mehr in den SQL-Text. Unbekannte Ablageorte, auch `__proto__` oder Namen
  mit Anführungszeichen, brechen vor jeder Abfrage mit einer eindeutigen Meldung
  ab. Antwort auf den SQL-Injection-Befund des Scanners; ausnutzbar war die
  Stelle nicht, weil die Namen schon vorher gegen dieselbe Liste geprüft wurden
  und nur aus `SECRET_SLOTS` stammen. SQL-Texte und Verhalten bleiben gleich.
- Restore-Drill (`BACKUP-DRILL-INTEGRITY-001`): Der Worker startet `pg_restore`
  als festes Programm aus dem Worker-Image ohne Shell und liest
  `PG_RESTORE_PATH` nicht mehr; keine Worker-Konfiguration setzte es. Die
  Restore-CLI (`restore.ts`, `restore.sh`) behält die Variable. Ein relativer
  Pfad der Laufkopie (relatives `BACKUP_DRILL_TMP_DIR`) wird vor Wegwerf-DB
  und `pg_restore` abgelehnt, damit das positionale Argument nie als Option
  gelesen wird. Schließt den Kommandoinjektions-Befund des Scanners;
  Anfragedaten erreichten den Aufruf schon vorher nicht.
- Staff-Seitenschutz: `requireStaffPage` nimmt als `deniedRedirect` nur noch
  feste Pfade unter `/staff/` an (Typ `/staff/${string}` und Laufzeitprüfung
  gegen fremde Hosts, `//`, Backslashes, Punktsegmente, Query und Fragment);
  ein ungültiges Ziel bricht vor jeder Sitzungsprüfung ab, statt umzuleiten.
  Schließt den Open-Redirect-Befund des Scanners. Die beiden bisherigen Aufrufer
  (`/staff/poa`, `/staff/tcms`) übergeben feste Pfade, ausnutzbar war die Stelle
  deshalb nicht.
- Ausweishilfe (`GWG-OCR-ASSIST-001`): pdfjs-dist `6.5.438` statt 6.2.108
  (Mindestversion `^6.4.299`), optional mit `@napi-rs/canvas` `1.1.1`. Schließt
  zwei Befunde, die bisher nur Aikido führt, ohne CVE- oder GHSA-Kennung:
  AIKIDO-2026-169371 (hoch, behoben in 6.3.289: CSS-Injektion über
  Schriftnamen aus der PDF, super-lineare reguläre Ausdrücke, AcroForm-Ketten
  ohne Zykluserkennung) und AIKIDO-2026-990697 (mittel, behoben in 6.4.299:
  unbegrenzte Schleife bei automatischer Schriftgröße in AcroForm-Textfeldern).
  pdf.js rendert nur im Browser der Nutzer, die einen Ausweis als PDF erfassen;
  XFA ist dort abgeschaltet. `pnpm audit` und Trivy kannten beide Befunde
  nicht, weil sie nur GitHub-Advisories auswerten. Keine neuen Install-Hooks,
  `allowBuilds` unverändert; Optionen von `getDocument` und Asset-Layout gleich.
- Prisma-Config: effect `3.22.4` statt 3.20.0 als exakter Override, weil
  `@prisma/config` (7.9.1, auch noch 7.10.1) 3.20.0 exakt pinnt. effect bis
  3.22.0 prüft `Schema.TemplateLiteral` mit mehreren String-Spannen per Regex
  in kubischer Zeit (GHSA-7589-6fvf-x4pw, CVE-2026-121707, hoch; seit
  19.11.2026 in der GitHub-Advisory-Datenbank). Der blockierende
  Produktionsaudit war deshalb rot. Einziger Nutzer ist das Laden der
  Prisma-Config aus unserer eigenen `prisma.config.ts`, ausnutzbar war die
  Stelle nicht. Config-Laden, `prisma validate` und `prisma generate` laufen
  unverändert; keine Install-Hooks.
- Node.js `24.22.3` statt 24.22.1 (Sicherheitsrelease vom 10.11.2026): `.nvmrc`
  für alle Workflows, die vom Betriebsskript installierte Host-Laufzeit
  (`HOST_NODE_VERSION` mit den SHA-256-Werten aus `SHASUMS256.txt` von
  nodejs.org für linux-x64 und linux-arm64) und das gemeinsame Basis-Image von
  Web und Worker (`node:24-alpine3.23`, neuer Digest mit Node 24.22.3 auf
  Alpine 3.23.8).
- Abhängigkeiten: 61 Minor-/Patch-Updates aus Renovates Gruppe „npm
  minor/patch“ vom 20.11.2026, u. a. React 19.3, Tiptap 3.33, ESLint 10.14,
  typescript-eslint 8.72, Playwright 1.65, Turbo 2.11, AWS SDK, nodemailer
  10.5 und mailparser 3.14 sowie die Sicherheits-Overrides (esbuild,
  undici, mysql2, ip-address, browserslist u. a.) auf ihren aktuellen
  Patchständen. Keine neuen Install-Hooks; `allowBuilds` unverändert. Bewusst
  ausgelassen: die Prisma-Familie (fehlende Provenance von `prisma` 7.10.x),
  `@xmldom/xmldom` 0.9 und `pdfkit` 0.20 (0.x-Minor-Sprünge; mit xmldom 0.9 las
  die DOCX-Extraktion keine Datei mehr) und `asn1js` 3.1 (hätte neben der von
  `pkijs` genutzten 3.0.10 eine zweite, typinkompatible Kopie erzeugt) sowie
  Prettier 3.10, das 77 Dateien anders formatiert und dafür einen eigenen
  Schritt braucht. Die vendorten TCMS-Pakete bleiben unverändert.
- Dependency-Audit vom 17.11.2026: Next.js `16.4.6` statt 16.4.1 schließt zwei
  Cache-Lecks über Root-Parameter in `'use cache'`-Funktionen (GHSA-mfr8-8qww-v76h,
  GHSA-vc7v-qv4w-wrv8); `@next/eslint-plugin-next` folgt. fast-xml-parser `5.12.0`
  (GHSA-474x-hrwr-fgx4, quadratische Laufzeit bei offenen Stop-Node-Tags) direkt im
  Tax-Paket und als exakter Override für `@aws-sdk/xml-builder`, das 5.7.3 pinnt.
  Ein neuer S3-Vertragstest (`DOC-OBJECT-LOCK-001`) schickt typische Antworten des
  Object Stores durch den echten AWS-Client; alte und neue Fassung lesen sie gleich.
  Der Produktionsaudit meldet nichts mehr. Offen bleibt picomatch (GHSA-fc5q-39xc-vjpf,
  nur Entwicklung über Vite, Vitest und ESLint), für das es noch keinen Fixstand
  gibt. Keine neuen Install-Hooks. Siehe
  [Dependency-Audit 2026-11-17](docs/reviews/2026-11-17-dependency-audit.md).
- Dependency Audit 4230: Alle 20 Befunde (6 hoch, 12 mittel, 2 niedrig)
  geschlossen; die Audits von Produktion und Gesamtgraph melden nichts mehr.
  Undici `8.12.3` (u. a. TLS-Prüfung über verworfene Agent-Optionen,
  Cache-Poisoning über Cross-Origin-Redirects), zod `4.6.7`
  (GHSA-mrhx-c7xc-m3w5), `@azure/msal-node` `7.1.2` (GHSA-xcx6-jx8p-x3h5),
  Nodemailer `10.2.1` (Empfängerparser: Zustellung an eine nicht im Header
  genannte Domain, GHSA-85x2-q946-cp5h, GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w,
  GHSA-g73g-hqqh-jr95; SMTP-DoS GHSA-4ffr-jq9g-5ffx), fast-uri `3.1.9` und in der
  Entwicklung minimatch `11.0.3` (GHSA-g3hv-75wg-m249). Der MSAL-Vertragstest
  (`MAIL-INBOX-001`) belegt, dass von 5.6.0 gespeicherte Token-Caches lesbar
  bleiben, verbundene Postfächer also nicht neu verbunden werden müssten; die
  Live-Abnahme mit Microsoft 365 bleibt offen. Die neuen Tests laufen gegen echte
  Bibliotheken, auch der gepinnte `safeFetch`-Pfad.
  Nodemailer 10.3 und minimatch 11.0.4 liegen noch innerhalb der siebentägigen
  Mindestreife. Keine neuen Install-Hooks. Siehe
  [Dependency-Audit 4230](docs/reviews/2026-11-05-dependency-audit-4230.md).
- Next.js 16.4.1 statt 16.3.8: schließt eine kritische Remote Code Execution
  ohne Anmeldung über die Bildoptimierung mit SVG-Dateien (GHSA-2464-fhr4-w9xw,
  GHSA-673q-mjm6-r5xr) und eine Denial-of-Service-Lücke in Server Actions
  (GHSA-p3m5-59mp-jv5r); `@next/eslint-plugin-next` zieht mit. 16.4.2 liegt noch
  innerhalb der siebentägigen Mindestreife, 16.4.1 enthält beide Fixes. Dazu im
  Entwicklungs- und Testwerkzeug Vite 8.1.6 (u. a. GHSA-587h-7wmj-h5pm), Vitest
  4.1.12 (GHSA-qxg6-89mg-rqv8, GHSA-xp26-3454-mjgp) und transitiv `ip-address`
  10.7.4 (GHSA-rxp7-6hxx-x8q5). Keine neuen Install-Hooks; frische
  Linux-Installation ohne `--ignore-scripts` geprüft. Offen ohne Fix:
  `sprintf-js` (mittel, über mammoth) und `braces` (nur Entwicklung).
- CI/Container/Host: Node.js 24.22.1 (Sicherheitsrelease vom 20. Oktober
  2026, LTS „Krypton“) in `.nvmrc` und im Host-Setup
  (`HOST_NODE_VERSION` samt SHA-256 der Linux-Tarballs für x64 und arm64 aus
  der signierten `SHASUMS256.txt`). Web- und Worker-Image nutzen als
  gemeinsame Basis `node:24-alpine3.23@sha256:0468540a…92a2` (Node 24.22.1,
  Alpine 3.23).
- Repository/CI/Container/Host: pnpm 12.14.0 statt 12.4.1 (`packageManager`,
  Lockfile-Pin mit Integrität, `HOST_PNPM_VERSION`, Supply-Chain-Gate). Bringt
  u. a. die Sicherheitskorrekturen aus 12.6.0 (`minimumReleaseAge` griff bei
  manchen Registry-Antworten nicht), 12.7.0 (Manifeste im Store galten als
  Workspace-Projekte, deren Skripte ohne Freigabe laufen konnten) und 12.10.0
  (Prüfung gesperrter Config-Abhängigkeiten gegen den Registry). 12.15.0 liegt
  noch innerhalb der siebentägigen Mindestreife. Die Install-Hooks von pnpm
  sind unverändert (`node install.js`) und laufen über Corepack bzw. die
  Selbstverwaltung von pnpm nicht; keine neue `allowBuilds`-Entscheidung.
- Entwicklung/Test: Vite 8.3.8 statt 8.1.6 (exakter Override, aktuelle stabile
  Linie) mit rolldown 1.2.19 und lightningcss 1.33.0. Gegen 8.1.6 ist kein
  offener Hinweis bekannt; das Update holt die Korrekturen der 8.2-/8.3-Linie
  nach, u. a. lehnt der Dev-Server seit 8.3.6 `.wasm` außerhalb von `server.fs`
  ab und escaped HTML-Attribute. Vite verlangt postcss `^8.5.32`, deshalb steigt
  der exakte postcss-Pin von 8.5.23 auf 8.5.32 und gilt auch für Next.js und
  `@tailwindcss/postcss`. 8.5.32 liegt außerhalb der siebentägigen Mindestreife;
  die Release-Age-Ausnahme `postcss@8.5.23` entfällt samt Soll-Liste im
  Supply-Chain-Gate (FK-EXC-20261119-001). Das wasm32-Binding von rolldown pinnt
  `@emnapi/core`/`@emnapi/runtime` 2.0.0-beta.2; es wird auf den genutzten
  Plattformen nicht installiert. Keine neuen Install-Hooks, `allowBuilds`
  unverändert.
- **[Scope] [TCMS]** Die Aufbewahrung eines GwG-Belegs, der als Nachweis im
  Tax-CMS verknüpft ist oder war, lässt sich ab der ersten Bindung von keiner
  Rolle mehr verkürzen (RT3D-K-01, Migration 20261021171000): Anlagedatum und
  Tenant eines Dokuments mit Verweis sind unveränderlich, ein solcher
  GwG-Beleg bleibt GwG-Beleg und bei seinem Mandanten, sein Aufbewahrungsende
  sinkt nie und wird nie leer, und Verweise des Tax-CMS werden nie gelöscht,
  nur freigegeben. Bisher konnte die App-Rolle Anlagedatum und
  Aufbewahrungsende bis zum Vormerken umschreiben und die Bytes so Jahre vor
  der Steuerfrist vernichten lassen. Ein Mandatsende hebt das
  Aufbewahrungsende zusätzlich auf das Ende der GwG-Frist; ein später
  zurückgenommenes oder früher eingetragenes Mandatsende verkürzt es nicht
  mehr. Wird ein freigegebener Nachweis zum GwG-Beleg, steigt sein
  Aufbewahrungsende wie bei einer Bindung. Neue Restore-Invariante: die
  App-Rolle hat kein `DELETE` oder `TRUNCATE` auf `tcms_document_reference`
  (TCMS-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001).
- **[Scope] [TCMS]** Object-Lock als zweite Linie für GwG-Belege mit Verweis
  des Tax-CMS (RT3D-K-01): Der neue Worker-Job `gwg-object-lock-extend`
  (stündlich) verlängert den GOVERNANCE-Lock jeder Objektversion im GwG-Bucket
  bis zum Aufbewahrungsende des Belegs – nur die exakte Version, nur
  verlängern, nie mit Bypass, nachgelesen. Den Stand je Version hält
  `gwg_object_lock_extension` (Migrationen 20261021171100/171200, nur für den
  Worker, Restore-Invariante); ein Fehlschlag kommt im nächsten Lauf wieder
  und alarmiert wie die übrigen Wartungsjobs (Hinweis „Rückstand Object-Lock
  gebundener GwG-Belege“, Mail an `OPS_ALERT_EMAIL`). Den Altbestand
  verlängert der erste Lauf nach dem Update. Die GwG-Pflichtvernichtung
  übersteuert den Lock eines solchen Belegs nicht mehr; nach Ablauf beider
  Fristen ist er abgelaufen. Ungeprüft gegen den echten Object Store
  (Release-Rehearsal, day-2-operations). Die S3-Zugangsdaten der App brauchen
  `s3:GetObjectRetention` und `s3:PutObjectRetention` auf dem GwG-Bucket
  (TCMS-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001).
- **[TCMS]** Die Aktualitätsprüfung vor dem Versand einer Tax-CMS-Mitteilung
  prüft den Empfänger mit derselben Regel „aktiver Portalzugang“
  (`@taxtronik/db/portal-zugang`) wie die Einplanung statt mit einer eigenen
  Kopie; zusätzlich muss die Adresse noch die des Auftrags sein. Neu verworfen
  werden damit auch Adressen ohne zustellbare Form (dem Tax-CMS als „kein
  Portalzugang“ gemeldet) und Kontakte eines anonymisierten Mandanten; liegen
  mehrere Gründe vor, nennt der Vermerk wie bei der Einplanung zuerst die
  Mandantsperre (s11 offener Punkt 5, MAIL-OUTBOX-001, TCMS-AKTEUR-001).
- **[TCMS]** Eine Portal-Meldung, die zwischen dem Lesen und dem
  Beanspruchen durch die Klärung gesendet wurde, gilt nicht mehr als „nie
  gesendet“: Ihre Anlagen werden nicht freigegeben, obwohl das Ereignis im
  Tax-CMS existieren kann (RT3C-K-01). Jeder Übergang des Meldevorgangs
  entscheidet in der Bedingung seines schreibenden Statements; die Lease hat
  einen Besitzer (`lease_token`, Migration 20261021100000), nur er markiert als
  gesendet und führt nach. „Nie gesendet“ gibt nur nach dem bedingten Löschen
  der ungesendeten Zeile frei, eine Ablehnung des ersten Versuchs nur in
  eigener Lease, eine späte Annahme ordnet nur Anlagen ihres eigenen Vorgangs
  zu, und unter einem Schlüssel mit offenen Anlagen einer früheren, gesendeten
  Meldung beginnt kein neuer Vorgang (TCMS-NACHWEIS-001).
- **[TCMS]** Den gespeicherten Inhalt einer gesendeten Portal-Meldung kann die
  App-Rolle nicht mehr überschreiben; ändern darf ihn nur der Re-Wrap der
  Secret-Box über eine Rolle mit BYPASSRLS (Migration 20261021100100,
  TCMS-NACHWEIS-001).
- **[TCMS]** Mandant und Tenant eines im Tax-CMS gebundenen Dokuments
  lassen sich für keine Rolle mehr ändern, auch nicht über `ON DELETE SET
NULL` beim Löschen des Mandanten („Mandantenwechsel gesperrt“, Migration
  20261020200100, TCMS-NACHWEIS-001).
- **[TCMS]** Anlagen einer Portal-Meldung werden nach Ablauf des
  Wiederholungsfensters nie automatisch freigegeben; der zur Wiederholung
  gespeicherte Inhalt liegt nur Secret-Box-verschlüsselt (an Tenant und Zeile
  gebunden, CHECK auf das Format) und nur bis zur Klärung vor
  (TCMS-NACHWEIS-001).
- Fehlertexte des Mail-Providers erscheinen nicht mehr im Log oder in
  Fehlerspalten der Mail-Auslieferung, nur Fehlerklasse, Code und
  SMTP-Antwortcode: Ein Provider, der beim Abweisen den Mailinhalt
  zurückgibt, brachte sonst Bestätigungscodes oder Adressen ins Worker-Log
  (RT3B-K-03, MAIL-OUTBOX-001).
- **[TCMS]** Der Zustell-Worker übernimmt keine Antwort des Tax-CMS mit mehr
  Mitteilungen als angefragt (50; der Vertrag erlaubt 100); der Abruf zählt
  als Protokollfehler (Hinweis aus RT3B, MAIL-OUTBOX-001).
- **[TCMS]** Dateinamen von Nachweisen und Portal-Anlagen stammen in der
  Anzeige aus der eigenen Dokumentablage, nicht aus der Antwort des Tax-CMS;
  ohne Dokument wird der Wert des Dienstes nach der Zeichenregel bereinigt.
  Ein kompromittierter Dienst kann so keinen Namen wie „Rechnung[U+202E]fdp.exe“
  vortäuschen (RT3B-K-04, TCMS-NACHWEIS-001).
- **[TCMS]** Neue Versionen eines im Tax-CMS gebundenen Dokuments sperrt
  jetzt auch die Datenbank für jede Rolle, nicht nur die Versions-Route; die
  Route meldet die Ablehnung der Datenbank wie ihre eigene Prüfung (409
  `locked_by_tcms_evidence`) (Härtung D3 aus RT3B, TCMS-NACHWEIS-001).
- **[TCMS]** Eine Zeichenregel aus dem Vertrag für Stammdaten, Akteursnamen und
  Eingaben: unsichtbare, Steuer- und Richtungszeichen werden in Stammdaten still
  entfernt und in Eingaben mit dem Feldtext des Vertrags abgewiesen.
- **[TCMS]** Die Prüfung der Audit-Hashkette zeigt nur feste Texte, nie den
  Rohtext des Dienstes.
- **[TCMS]** Bestätigungscodes des Tax-CMS liegen in TaxTronik nur
  Secret-Box-verschlüsselt im Versandauftrag und nur bis zu dessen Endstatus,
  auch bei Fehlschlag (Datenbank-CHECK, kein „Erneut senden“); sie erscheinen
  weder in Logs, Hinweisen noch Betreffzeilen. Die Web-App kann keinen
  Systemakteur signieren (Client mit Personen-Akteursarten, Guard).
  (`MAIL-OUTBOX-001`)
- **[TCMS]** Anbindung des Tax-CMS mit je Anfrage einer an Methode, Pfad,
  Query und Body gebundenen, einmaligen Ed25519-Akteursbestätigung (höchstens
  60 s gültig) plus Dienst-Token. Mandantenbezüge werden nur im Umfang von
  `ACCESS-CLIENT-MODE-001` bestätigt; inaktive Personen, veraltete Sitzungen
  und fremde Tenants erhalten keine Bestätigung. Antworten sind auf 8 MiB
  begrenzt, Redirects verboten, Rohkörper erscheinen nie in Fehlern oder Logs;
  in Produktion nur https (Ausnahme: verwalteter Compose-Dienst).
- **[TCMS]** Nachweise des Tax-CMS sind Dokumente der Mandantenakte: Solange
  eine Durchführung sie referenziert, sperrt die kanzleikonsole Löschen und
  neue Versionen (Datenbank-Trigger, 409 beim Upload), auch für Anlagen aus
  dem Portal. Dateien gehen nur über Routen der kanzleikonsole hinaus, nach
  Sitzungs-, Mandanten- und Akteursprüfung und mit SHA-256- und
  Größenabgleich gegen den Verweis des Dienstes; bei Abweichung wird nichts
  ausgeliefert (`TCMS-NACHWEIS-001`, `DOC-PORTAL-SHARING-001`).
- **[TCMS]** Seiten, Aktionen und Datei-Routen lassen einen Endpunkt nur für
  die Akteursarten zu, die der Vertrag nennt (Kanzlei bzw. Mandant); die
  Restore-Abnahme weist einen Stand ab, in dem die App-Rolle Rechte auf
  `tcms_systemakteur` oder `tcms_nachricht_zustellung` hat
  (`TCMS-AKTEUR-001`, `MAIL-OUTBOX-001`).
- **[TCMS]** Der verwaltete Dienst läuft in zwei internen Netzen: App und
  Worker erreichen nur die TCMS-API, nie deren Datenbank. Images sind per
  Digest an den signierten Release-Stand gebunden; Token, Schlüssel und
  Passwörter gehen nur über stdin oder das Prozess-Env, nie über argv.
- **[TCMS]** Der Code-Schlüssel der Bestätigungscodes erreicht nur `tcms-api`
  (Pflichtwert aus der `.env`, nie Image, `tcms-migrate`, Healthcheck oder
  app/worker), muss sich von allen Tokens und Passwörtern unterscheiden und
  erscheint weder in Ausgaben, Kommandozeilen noch Zustandsdateien (dort nur
  Kennungen). Fehlt er oder ist er ungültig, brechen `deploy` und `update` vor
  den TCMS-Images und den Migrationen ab; der laufende Dienst bleibt
  unverändert.
- Betrieb: `set_env` übergibt `.env`-Werte nicht mehr in der
  sed-Kommandozeile (sichtbar in Prozesslisten); `.env` wird atomar mit 0600
  geschrieben.

- Subsumtion: Die Textübernahme eines Mandanten-Dokuments liest nur noch die
  neueste Fassung mit abgeschlossenem, sauberem Virenscan; bei laufender
  Prüfung erscheint ein Hinweis, nicht freigegebene Fassungen werden ohne
  Auswertung abgewiesen und protokolliert (`RISK-AI-SUGGESTION-001`).

- Dependency Audit 3751: Next.js und sein ESLint-Plugin auf `16.3.8`. Das
  schließt den blockierenden Befund `GHSA-cjq9-62q9-8jv4` (SSRF in der
  Bildoptimierung) sowie `GHSA-3w37-wq28-93x7`, `GHSA-4jqv-mc3x-m676`,
  `GHSA-f87g-xv8r-7p7x`, `GHSA-mcj8-r9mp-w47p` und `GHSA-39w2-rjm5-chcv`.
  Der Lockfile ändert nur die Next.js-Pakete; neue Install-Hooks kommen nicht
  hinzu. Weiter offen, weil es keine gepatchte Version gibt: sprintf-js
  (`GHSA-hp3w-g68c-fv3c`, moderat, über mammoth) und braces
  (`GHSA-vfj7-8cjw-p6xm`, nur Dev-Abhängigkeit über das Next.js-ESLint-Plugin);
  beide blockieren das Audit (`--prod --audit-level high`) nicht.
- **[Scope]** Mandantenbezogene Worker-Jobs (u. a. Fristen und Fristhinweise,
  Erinnerungen, offene Rechnungen, Vollmachten, GwG-Fristen, Sanktionslisten,
  Posteingangsbereinigung, Steuernachrichten, Workflow-Wiederaufnahme und
  n8n-Übergaben, Update-Prüfung, Risikoanreicherung, Ergebnisse von
  Kettenprüfung und Restore-Drill, Anker-Status, Tagessiegel, Hinweise zum
  Wartungsrückstand), die n8n-Callbacks, der iCal-Feed des Portals, der
  Mail-Versand und der manuelle RSS-Abruf im Dashboard lesen und schreiben
  Mandantendaten über die App-Rolle mit Tenant-Kontext und damit unter
  Row-Level-Security statt über die Owner-Verbindung (BYPASSRLS). Verbleibende
  Owner-Pfade sind im Code begründet und im Threat Model aufgeführt
  (`ACCESS-TENANT-RLS-001`).
- Das Threat Model beschreibt die Datenbankrollen: welche Komponente welche
  Rolle nutzt, was die Owner-Rolle noch darf und welches Restrisiko bleibt.
- **[Scope]** Alle verbleibenden Leser gespeicherter Fassungen prüfen Größe und
  SHA-256 der gebundenen Version: Einzel- und ZIP-Download,
  DATEV-Belegexport, ZUGFeRD- und XRechnung-Abruf, Abruf und Übernahme von
  Posteingangsanlagen, Retag, Smart-Postfach-Übernahme,
  Subsumtions-Textübernahme, Wissensanlagen und das Unterzeichnungsdokument
  einer Vollmacht. Abweichende Bytes werden weder ausgeliefert noch
  weiterverarbeitet; der DATEV-Export führt sie als FEHLT. Die ZUGFeRD-Vorschau
  eines Entwurfs kopiert die PDF nicht mehr (`DOC-VERSION-IMMUTABILITY-001`).
- **[Scope]** CRL-Abrufe der Hardware-Schlüssel-Prüfung (Attestationskette in
  der App, MDS-Signaturkette im Worker) erreichen nur noch öffentliche
  Adressen: Der Host wird einmal aufgelöst; Loopback-, private, Link-local-,
  CGNAT-, Multicast- und unspezifizierte Adressen, auch IPv4-gemappt, werden
  abgewiesen; die Verbindung ist auf die geprüften Adressen gepinnt (kein
  DNS-Rebinding), Redirects werden nicht verfolgt. Ein abgewiesenes Ziel sperrt
  wie eine nicht erreichbare Sperrliste (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Backup-Codes im zweiten Anmeldeschritt werden im
  Worker-Thread-Pool der Passwortprüfung und stets gegen alle gespeicherten
  Hashes verglichen; Antwortzeit und Hauptthread-Last verraten nicht mehr,
  welcher Code passte. Bei ausgelastetem Pool wird mit derselben Meldung und
  ohne gezählten Fehlversuch abgewiesen (`ACCESS-TENANT-RLS-001`).
- **[Scope]** Über HTTP erreichen nur noch die genutzten Auth.js-Endpunkte
  Auth.js: CSRF-Token, Abmelden und die Anmelde-Callbacks der beiden
  Staff-Credentials-Provider. Der Sessionendpunkt, der ein gültiges
  Session-Cookie bisher neu ausstellte, sowie `signin`, `providers`, `error` und
  alle übrigen Aktionen antworten mit 404, eine erlaubte Aktion mit falscher
  Methode mit 405, jeweils ohne Auth.js aufzurufen; Fehler der verbleibenden
  Endpunkte leiten auf die Anmeldeseite (`ACCESS-TENANT-RLS-001`).
- Produktion nur über den Release-Kanal: `./taxtronik deploy`, `bootstrap` und
  `update` verweigern in Produktion `TAXTRONIK_DEPLOY_CHANNEL=source` vor
  `.env`-Vorbereitung, Backup, Fetch, Image-Build und Migration und nennen den
  Wechsel (`docs/operations/release.md`, Abschnitt 2.3). SSH-Signaturen geben
  in Produktion keinen Source-Stand mehr frei;
  `TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE` ist wirkungslos (`doctor`: WARN
  „wirkungslos, entfernen“; Source-Kanal in Produktion: FEHLT). Das
  Initialsetup bietet in Produktion nur veröffentlichte Releases an.
- Scheitert nach der GwG-Ablauf-Deaktivierung der Widerruf der Portal-Sessions,
  bleibt ein in derselben Transaktion gesetzter Marker am Mandanten stehen; der
  Lauf schlägt fehl, und seine Wiederholung sowie jeder spätere Lauf holen den
  Widerruf vor allen anderen Schritten nach. Bisher widerrief die Wiederholung
  nicht erneut (`GWG-REVERIFICATION-VALIDITY-001`).
- **[Scope]** Die checkpointgestützte Prüfung der Audit-Kette hält im
  persistierten Prüfergebnis einen HMAC-geschützten Fortschrittsanker fest.
  Zwischen zwei Läufen wieder eingespielte ältere Prüf-Checkpoints oder
  Vollprüfungsstände werden als Manipulationsverdacht gemeldet und führen zur
  Prüfung ab Genesis, statt eine laufende Vollprüfung unbemerkt zu verlangsamen
  (`AUDIT-VERIFY-ALERT-001`).
- **[Scope]** Die Wiederherstellung verlangt vor `pg_restore` neben
  `taxtronik_app` auch die S-01-Owner-Rolle `taxtronik_owner` (NOSUPERUSER,
  BYPASSRLS, ohne Mitgliedschaften) und prüft nach dem Restore deren Rechte,
  Besitz und Schreibsperren. Fehlt sie oder stammt der Dump von vor Migration
  `20261006160000`, bricht der Restore mit dem Hinweis ab, den Dump mit dem
  passenden alten Release wiederherzustellen und anschließend per
  `./taxtronik update` anzuheben (`ACCESS-TENANT-RLS-001`).
- Neue Advisories im Produktionsgraphen geschlossen: sharp `0.35.5` samt
  libvips `1.3.4` (librsvg, GHSA-wq5f-xc86-pv6w), source-map-js `1.2.2`
  (GHSA-68fv-2mgg-jv7q) und fast-copy `4.1.1` (GHSA-jggr-w7fw-pc2j) als exakte
  Overrides; source-map-js mit versionsgebundener Release-Age-Ausnahme. Für
  braces (nur Entwicklung) und sprintf-js (nur mammoth-Kommandozeile) gibt es
  keinen Fixstand; Bewertung in
  [`docs/reviews/2026-10-07-dependency-audit-3733.md`](docs/reviews/2026-10-07-dependency-audit-3733.md).
- **[Scope]** Die CRL- und Zertifikatskettenhärtung der Hardware-Anmeldung
  liegt nicht mehr als versionsgebundener Patch auf `@simplewebauthn/server`
  (69 KB, 14 Dateien je ESM/CommonJS), sondern als eigener Code in
  `@taxtronik/crypto/certificate-path`. Die Bibliothek läuft ungepatcht in der
  weiterhin exakt gepinnten Version 13.3.3, erhält keine Wurzelzertifikate mehr
  und greift nicht mehr selbst aufs Netz zu. Attestationsketten (App) und die
  MDS-Signaturkette (Worker, gegen die gepinnten GlobalSign-Wurzeln) werden mit
  unveränderter Semantik fail-closed geprüft; Sperrlisten werden erst nach
  erfolgreicher Signaturprüfung geladen. Upstream-Vorschlag:
  `docs/development/simplewebauthn-upstream.md` (`ACCESS-TENANT-RLS-001`,
  `FK-EXC-20261006-040`).
- `./taxtronik update` übernimmt im Source-Kanal nur noch einen Ziel-Commit,
  der selbst oder über einen annotierten Tag auf genau diesen Commit mit einem
  Schlüssel aus einer gepinnten `allowed_signers`-Datei außerhalb des Checkouts
  SSH-signiert ist (`TAXTRONIK_SOURCE_ALLOWED_SIGNERS`, Standard
  `/etc/taxtronik/allowed_signers`). Die Prüfung läuft vor dem Fast-forward und
  damit vor dem Neustart des aktualisierten Operators; Signer- und
  Prüfeinstellungen aus dem geholten Baum oder der Git-Konfiguration werden
  ignoriert, OpenPGP-/X.509-Signaturen nicht akzeptiert. Ohne Signer verweigert
  Produktion das Update vor dem Pflichtbackup; das Übergangs-Opt-out
  `TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=1` wird je übernommenem Stand
  protokolliert. `./taxtronik doctor` zeigt den Zustand
  (`SOURCE_UPDATE_SIGNERS`). Der Release-Kanal ist unverändert.
- Der verwaltete Signal-Source-Bezug baut nicht mehr implizit den beweglichen
  Branch `main`: `SIGNAL_GIT_REF` hat keinen Standardwert mehr, empfohlen ist
  ein vollständiger Commit-SHA; `./taxtronik doctor` meldet Branches als
  Warnung, ein gepinnter Commit wird beim Build geprüft.
- **[Scope]** App und Worker verbinden sich nicht mehr als
  PostgreSQL-Superuser. Die Owner-Verbindung nutzt die neue Rolle
  `taxtronik_owner`: Sie umgeht RLS wie bisher, darf aber nur Daten lesen und
  schreiben (keine Schemaänderungen, kein `COPY … PROGRAM`, keine
  Rollenverwaltung, Audit-Tabellen nur anfügbar). Der monatliche Restore-Drill
  läuft als eigene Rolle `taxtronik_drill`. `./taxtronik update` erzeugt die
  neuen Secrets `TAXTRONIK_OWNER_PASSWORD` und `TAXTRONIK_DRILL_PASSWORD`, legt
  die Rollen an und startet den Postgres-Container dabei einmalig neu;
  `./taxtronik doctor` meldet fehlende oder falsch konfigurierte Rollen als
  Fehler (Migration `20261006160000`, `ACCESS-TENANT-RLS-001`,
  `FK-EXC-20261006-037`).
- Der GwG-Einladungslink liegt bis zur Zustellung nur verschlüsselt im
  Versandauftrag und wird danach gelöscht; `pnpm secret-box:rewrap` erfasst
  den neuen Ablageort.
- Server-Actions ordnen Fehler zentral nach Fehlerklasse bzw. SQLSTATE ein;
  fachliche Meldungen (z. B. GwG-Schranke, Virenscan, nicht gefundene
  Datensätze) erscheinen statt „Unerwarteter Fehler“, rohe Datenbank- und
  Systemmeldungen erreichen die Oberfläche nicht mehr, auch nicht im
  anonymen GwG-Onboarding (`GWG-ACTIVATION-GATE-001`,
  `GWG-SELF-ONBOARDING-001`, `FK-EXC-20261006-012`).
- Dokument-Download und -Vorschau prüfen Größe und SHA-256 der gebundenen
  Fassung beim Ausliefern; abweichende Bytes werden nicht mehr vollständig
  ausgeliefert. Postfach-Anhänge und Bescheid-Dokumente prüfen zusätzlich die
  angekündigte Größe (`DOC-VERSION-IMMUTABILITY-001`, `FK-EXC-20261006-002`).
- Der GwG-Fristjob widerruft Portal-Sitzungen wie das Web monoton und
  fail-closed; ein nicht bestätigter Widerruf lässt den Lauf fehlschlagen.
  Löschfristen, `pg_restore`-Argumente und Backup-Lauf haben je eine
  gemeinsame Implementierung für Web und Worker
  (`GWG-RETENTION-DESTRUCTION-001`, `BACKUP-DRILL-INTEGRITY-001`,
  `FK-EXC-20261006-001`).
- n8n: Ein nicht entschlüsselbares Legacy-Signaturgeheimnis fällt im Worker
  nicht mehr auf Klartext oder Umgebungsvariablen zurück; der Worker meldet
  nur den Feldnamen.
- Portal-Startseite: An persönliche Bescheid- oder Feedback-Rückfragen
  gebundene Anforderungen erscheinen wie unter „Anforderungen“ nicht mehr als
  allgemeine Anforderung, sodass andere Kontakte desselben Mandats Titel und
  Anzahl nicht mehr sehen; der angefragte Kontakt sieht seine offene
  Rückfrage als eigenes To-do. Formulare mit geschlossener Anforderung zählen
  wie in der Formularliste nicht mehr als offen (`REQ-LIFECYCLE-001`,
  `TAX-NOTICE-DECISION-001`, `FK-EXC-20261005-044`).
- Abhängigkeiten: Selbst gehostetes Renovate (`renovate.json`,
  `.forgejo/workflows/renovate.yml`) ersetzt die wirkungslose
  Dependabot-Konfiguration (npm mit 7 Tagen Mindestalter, Image-Digests,
  Action-SHAs); aktiv erst mit Bot-Konto, Secret `RENOVATE_TOKEN` und Variable
  `RENOVATE_ENABLED`. Das Alpine-Hilfsimage für Volume-Backups ist auf 3.24
  digest-gepinnt (3.20 ohne Sicherheitsupdates) und wird nirgends mehr
  ungepinnt verwendet (`FK-EXC-20261005-043`).
- Renovate: Das pnpm-Update aus `packageManager` bildet eine eigene,
  weiterhin freigabepflichtige Gruppe. Bisher landete es in der wöchentlichen
  Gruppe „npm minor/patch“ und machte damit die ganze Gruppe
  freigabepflichtig; der erste Lauf am 20.11.2026 führte sie deshalb nur unter
  „Pending Approval“ statt im Montagsfenster.
- Renovate: Prisma (CLI, Client, Adapter) nur gemeinsam und nach Freigabe,
  weil `prisma` 7.10.0 und 7.10.1 ohne npm-Provenance veröffentlicht wurden und
  pnpm (`trustPolicy: no-downgrade`) sie als mögliche Paketübernahme ablehnt.
  Minor-Sprünge bei 0.x-Versionen gelten wie Majors (Freigabe, eigene Gruppe).
  Die zweig- bzw. linientreu gepinnten Overrides `brace-expansion@1/@5`,
  `nanoid@3/@5`, `effect` und `fast-uri` bekommen keine Major-Vorschläge mehr.
  Werkzeuge (ESLint, Prettier, Turbo, tsx, Typen) und Test-Werkzeuge
  (Playwright, Axe, jsdom, fast-check, Vitest) kommen als eigene Wochen-PRs.
- CI/Container: exakte Node-Version in `.nvmrc` für alle Workflows (derzeit
  24.22.1, siehe oben);
  Web- und Worker-Image auf derselben digest-gepinnten Basis
  (`NODE_BASE_IMAGE`, Alpine 3.23), pnpm aus `packageManager`. CI und Images
  installieren mit den in `allowBuilds` geprüften Install-Skripten statt
  `--ignore-scripts` plus handgepflegter Rebuild-Listen, denen
  `msgpackr-extract` fehlte (`FK-EXC-20261005-041`).
- Die Staff-Passwortprüfung (bcrypt, Kostenfaktor 12) läuft in einem
  begrenzten Worker-Thread-Pool statt im Haupt-Thread des Web-Prozesses; viele
  gleichzeitige Anmeldeversuche blockieren damit nicht mehr alle anderen
  Anfragen. Bei voller Warteschlange endet ein Versuch sofort mit der üblichen
  allgemeinen Meldung, ohne Fehlversuch zu zählen (`FK-EXC-20261005-034`).
- Die für die PDF-Erzeugung eingebetteten Noto-Schriften (18 MB) liegen nicht
  mehr im öffentlichen Verzeichnis der Web-App; `/fonts/noto/*` war bisher ohne
  Sitzung abrufbar. Prüfskript und Web-Image sichern Ablage und Prüfsummen im
  Produktionspaket (`INV-ARCHIVE-EINVOICE-001`, `RISK-ARCHIVE-SNAPSHOT-001`,
  `FK-EXC-20261005-032`).
- Gespeicherte Geheimnisse (SMTP-Passwort, Quantenlos-Token, n8n-Schlüssel,
  Postfach-Zugangsdaten, OAuth-State) sind per AAD an Kanzlei, Ablageort und
  Feld gebunden und tragen eine Schlüssel-ID (Format v3); ein in der Datenbank
  kopierter Wert lässt sich nicht mehr entschlüsseln. `SECRET_BOX_KEYRING`
  ermöglicht eine Schlüsselrotation ohne Ausfall, `pnpm secret-box:rewrap`
  verschlüsselt Bestandswerte neu (`MAIL-INBOX-001`, `AUDIT-HASH-CHAIN-001`,
  `FK-EXC-20261005-031`).
- Der verzögerte Auftrag „Wiedervorlage erledigt“ legt in der Warteschlange
  nur noch Kennungen statt Betreff und Namen ab; erledigte und fehlgeschlagene
  Aufträge werden nach 24 Stunden beziehungsweise 7 Tagen entfernt
  (`REMINDER-TICKET-001`, `FK-EXC-20261005-024`).
- Alle Hintergrundbenachrichtigungen des Workers laufen über einen gemeinsamen
  Pfad mit Textbereinigung, auch die bisher unbereinigten Titel externer
  RSS-Feeds. Eine Kettenbruch-Meldung zu einer neuen Bruchstelle bricht den
  Prüflauf nicht mehr ab (`ACCESS-NOTIFICATION-RECIPIENT-001`,
  `AUDIT-VERIFY-ALERT-001`, `FK-EXC-20261005-022`).
- **[Scope]** Sitzungen im Kanzlei- und Mandantenportal enden spätestens
  24 Stunden nach der ursprünglichen Anmeldung. Bisher verlängerte jeder
  Aufruf des Auth.js-Session-Endpunkts eine Sitzung ohne Obergrenze um volle
  24 Stunden, sodass ein entwendetes Cookie unbegrenzt gültig bleiben konnte;
  auch ein Portal-Profilwechsel verlängert nicht mehr
  (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261005-015`).
- **[Scope]** Die Mitarbeiteranmeldung verrät weder über die Meldung noch über
  die Antwortzeit, ob eine Kanzlei oder ein Konto existiert, deaktiviert,
  gesperrt oder auf Hardware-Schlüssel umgestellt ist; bisher kehrten diese
  Fälle vor dem Passwortvergleich zurück (`ACCESS-TENANT-RLS-001`,
  `FK-EXC-20261005-013`).
- **[Scope]** Session-Cookies von Kanzlei und Mandantenportal werden nur noch
  über eine Session-Fabrik je Oberfläche gelesen, ausgestellt und gelöscht; in
  Produktion akzeptiert der Server ausschließlich den konfigurierten
  `__Host-`/`__Secure-`-Namen. Der ungenutzte zweite Portal-Login über
  `/api/auth/portal/callback/credentials`, der einen Magic-Link verbrauchen und
  eine Portal-Sitzung ausstellen konnte, ist entfernt; die wirkungslose Angabe
  `updateAge` entfällt (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261005-012`).
- KI-Aufträge der Subsumtion enthalten keinen Sachverhalt mehr, nur Analyse-ID
  und Hash; der Worker liest den Text aus der Datenbank. Erledigte Aufträge
  werden nach 24 Stunden, fehlgeschlagene nach 7 Tagen aus Redis entfernt;
  bisher lagen die letzten 300 Aufträge unbefristet und unverschlüsselt auf
  der Platte. Altaufträge werden beim Worker-Start bereinigt
  (`RISK-AI-SUGGESTION-001`, `FK-EXC-20261005-002`).
- Der Startdialog der Workflow-Vorlagen zeigt nur noch Mandanten, die der
  Mitarbeitende sehen darf; bisher listete er alle Mandanten der Kanzlei
  einschließlich vertraulicher (`ACCESS-CLIENT-MODE-001`).
- **[Scope]** Ohne vertrauenswürdige Client-IP (Standard bei eigenem
  Reverse-Proxy, `TRUST_PROXY_REQUIRED=false`) fallen Login-Limits nicht mehr
  auf kleine globale Zähler zurück, mit denen eine Anfrage alle neun Sekunden
  sämtliche Portal-Logins blockierte. Magic-Link-Anforderungen werden
  zusätzlich pro E-Mail-Adresse (HMAC) begrenzt, Staff-Logins weiterhin pro
  Konto; global greift nur noch eine großzügige Sturm-Obergrenze.
  Fehlversuche ohne Client-IP sperren Staff-Konten nicht mehr 30 Minuten. Mit
  `TRUST_PROXY_REQUIRED=true` stammt die Client-IP vom rechten Ende von
  `X-Forwarded-For` statt aus dem vom Client setzbaren linken Eintrag;
  `X-Real-IP` und `CF-Connecting-IP` werden nicht mehr ausgewertet. Neue
  Variable `TRUST_PROXY_HOPS` (Standard 1); `./taxtronik doctor` warnt bei
  `TRUST_PROXY_REQUIRED=false` (`ACCESS-TENANT-RLS-001`, `FK-EXC-20261004-013`).
- **[Scope]** Alle Mandanten-Detailseiten unter `/staff/clients/[id]` prüfen
  den Mandantenzugriff (Vertraulichkeit, RESTRICTED-Modus) jetzt selbst über
  einen request-gecachten Seiten-Guard statt nur im Segment-Layout. Für 16
  Seiten, darunter GwG, Bescheide, Zeitstrahl, BWA, Datenschutz und
  Workflows, prüfte bisher nur das Layout, das bei Navigation zwischen
  Unterseiten und bei gezielten RSC-Requests nicht erneut läuft. Ein
  Strukturtest erzwingt den Guard vor jedem Datenzugriff jeder Seite
  (`ACCESS-CLIENT-MODE-001`, `FK-EXC-20261004-011`).
- **[Scope]** Die Restore-Sicherheitsabnahme und der CI-Restore-Selbsttest
  prüfen zusätzlich, dass die Anwendung Rolling-Anker weder ändern, löschen
  noch leeren, Prüf-Checkpoints der Kettenprüfung weder anlegen, ändern,
  löschen noch leeren und die Anker-Lease-Tabelle gar nicht nutzen darf
  (30 statt 22 Invarianten). Dumps vor Migration `20261004140000` werden
  abgewiesen (`ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`).
- **[Scope]** Prüf-Checkpoints der Audit-Kettenprüfung liegen in der neuen
  Tabelle `audit_verify_checkpoint`, die die Anwendung nur lesen darf, und
  tragen eine HMAC-Prüfsumme mit eigenem, aus dem Secret-Box-Schlüssel
  abgeleiteten Schlüssel. Ein fehlender, verfälschter oder durch einen
  älteren Stand ersetzter Checkpoint gilt als Manipulationsverdacht und
  erzwingt eine Neuprüfung ab Genesis. Eine Vollprüfung ohne Fortschritt über
  drei Tage meldet „Vollprüfung stockt“ und beginnt neu; läuft keine, meldet
  jeder Lauf nach 21 Tagen ohne abgeschlossene Vollprüfung „Vollprüfung
  überfällig“. Siegel- und Ankerbefunde halten die Prüfung nicht mehr an,
  sondern werden bei jedem Lauf erneut gemeldet (`AUDIT-VERIFY-ALERT-001`).
- **[Scope]** Eigenes kontogebundenes TOTP-/Backup-Code-Budget verhindert
  Umgehungen durch reine Passwortprüfungen und wechselnde IPs. Magic-Link-
  Vorschau und Bestätigung werden an den tatsächlichen Einstiegspunkten
  begrenzt. Persönliche RSS-Aktionen prüfen den Eigentümer; gespeicherte
  Filter werden nach Tenant und Mitarbeiter getrennt
  (`ACCESS-TENANT-RLS-001`, `ACCESS-SEARCH-SCOPE-001`).
- **[Scope]** Dokumentleser verwenden die gespeicherte S3-Version auch für
  Vollmachten, Rechnungen, Vorschauen, Sammeldownloads und Inbox-Anlagen.
  Alternative Downloadwege verlangen den aktuellen Scanabschluss
  (`DOC-VERSION-IMMUTABILITY-001`, `DOC-PORTAL-SHARING-001`,
  `POA-SIGNING-SNAPSHOT-001`, `INV-ARCHIVE-EINVOICE-001`).
- **[Scope]** Automatische Restore-Drills prüfen eine private, exklusive
  Laufkopie vollständig gegen BackupRecord-Hash und -Größe, bevor PostgreSQL
  Dumpanweisungen ausführt. Restore-CLI-Downloads verwenden ebenfalls private
  Dateien mit Fehler-Cleanup. Neue ungeprüfte Produktregel
  `BACKUP-DRILL-INTEGRITY-001`; keine fachliche Freigabe.
- **[Scope]** Auditrotation prüft Ketten und vorhandene Recovery-Objekte vor
  Wiederaufnahme. TSA- und n8n-Fehlerantworten werden beendet beziehungsweise
  begrenzt gelesen (`AUDIT-ARCHIVE-001`, `AUDIT-RFC3161-ANCHOR-001`).
- Technische Befunde, Nachweise und Grenzen der repositoryweiten Prüfung
  sind im [Prüfbericht](docs/reviews/2026-10-01-vollpruefung.md) dokumentiert.

- Dependency Audit 3673: Nodemailer auf `10.0.10`, Undici auf `8.10.2`,
  fast-uri auf `3.1.8`, ip-address auf `10.7.1` und die beiden benötigten
  brace-expansion-Zweige auf `1.1.21` beziehungsweise `5.0.12` aktualisiert.
  Exakte Overrides schließen auch die transitiven verwundbaren Kopien.
  Next.js und sein ESLint-Plugin erhalten zusätzlich `16.3.6` gegen den beim
  erneuten Audit gemeldeten kritischen Befund `GHSA-vcvr-r3jv-pc5j`.
  Ein echter Nodemailer-/Mailparser-Roundtrip prüft MIME-Kompatibilität und
  den korrigierten Empfängerparser. Hook-Prüfung und technische Nachweise:
  [Dependency-Audit 3673](docs/reviews/2026-09-30-dependency-audit-3673.md).

- **[Scope]** Die Mandantenauswahl bei neuer Rechnung und externem
  Rechnungsupload berücksichtigt jetzt bereits beim Laden den zentralen
  Mandantenzugriff. Rechnungsrechte allein zeigen damit keine vertraulichen
  oder im eingeschränkten Zugriffsmodus unzugeordneten Mandanten mehr an.
  Die bestehenden Schreibprüfungen bleiben erhalten
  (`ACCESS-CLIENT-MODE-001`, `ACCESS-STAFF-PERMISSION-001`).

- Lokale QA-Artefakte unter `.codex-run` werden ausdrücklich aus dem
  Docker-Buildkontext ausgeschlossen. Der bestehende Docker-Guard und eine
  negative Regression sichern den Ausschluss auch für verschachtelte Dateien.

- Next.js und sein ESLint-Plugin auf `16.3.3`, sharp auf `0.35.4`, js-yaml auf
  `4.3.2`, Nodemailer auf `9.1.1` und Vitest samt Begleitpaketen auf `4.1.11`
  aktualisiert. Damit werden die elf Befunde aus Dependency Audit 3497
  geschlossen, einschließlich der beiden kritischen Next.js-Schwachstellen.
- Exakte Overrides sichern auch die von Mailparser eingebundene Nodemailer-Kopie
  und Next.js' Bildverarbeitung ab. baseline-browser-mapping wird einheitlich auf
  den bereits für browserslist verwendeten gepatchten Stand `2.11.4` aufgelöst.
  Alle neuen Fixstände erfüllen die siebentägige Mindestwartezeit und benötigen
  keine zusätzliche Quarantäneausnahme.
- Der Vitest-Wechsel im überwachten Tax-Paket verändert keine Screening-Regel
  (`GWG-SCREENING-001`); die technische Ausnahme ist als `FK-EXC-20260910-001`
  dokumentiert.

## [0.2.1] - 2026-08-22

### Hinzugefügt

- **[Scope]** Alle Mitarbeiterrollen können ihr Passwort im neuen
  Benutzerprofil selbst ändern. Das bisherige Passwort wird geprüft, das neue
  muss bestätigt werden und nach erfolgreicher Änderung werden alle laufenden
  Sitzungen widerrufen. Der Vorgang ist rate-limitiert und wird ohne Passwort-
  oder Hashwerte in der Audit-Kette protokolliert.
- **[Scope]** Kontozugänge folgen einer festen Rollen-Hierarchie: ADMIN können
  Passwörter und verlorene 2FA-Zuordnungen von PARTNER/EMPLOYEE zurücksetzen,
  PARTNER ausschließlich die von EMPLOYEE. ADMIN-Zugänge sind in der
  Weboberfläche vollständig vom Passwort-/2FA-Reset ausgenommen und werden nur
  über die Administrations-CLI wiederhergestellt. Dort sind ADMIN-E-Mail und
  Tenant-Slug Pflicht; ohne genau einen Treffer erfolgt keine Änderung. Der
  2FA-Reset entfernt verschlüsseltes Secret, ein möglicherweise offenes Setup,
  Enrollment und Backup-Codes gemeinsam; beide Web-Aktionen widerrufen aktive
  Sitzungen und erzeugen einen Audit-Eintrag.
- Die Benutzerverwaltung nutzt auf breiten Ansichten den verfügbaren Platz für
  eine eigene Spalte „Kontosicherheit“. Initial- und Reset-Passwörter werden
  verdeckt eingegeben und müssen wiederholt werden.

### Behoben

- **[Scope]** Eine Privilege-Escalation in der Benutzerverwaltung ist
  geschlossen: PARTNER können weder ADMIN-Zugangsdaten oder -2FA zurücksetzen
  noch ADMIN-Konten deaktivieren, ADMIN-Rollen vergeben oder bestehende
  ADMIN-Rollen verändern. Die Regeln werden serverseitig anhand der frisch
  gelesenen Zielrollen erzwungen und zusätzlich in der Oberfläche abgebildet.
- Die Abmeldung auf Staff- und Portal-Oberfläche verwendet hosttreue
  POST-Endpunkte und entfernt alle Session-Cookie-Varianten zuverlässig, ohne
  interne Docker-/Proxy-Hosts in Browser-Weiterleitungen zu übernehmen.
- Die Magic-Link-E2E-Suite isoliert ihre Rate-Limit-Schlüssel pro Test und kann
  dadurch auch im vollständigen paranoiden CI-Lauf nicht mehr durch eigene
  Vorläuferfälle gedrosselt werden.

### Enthaltener Kandidatenstand vom 21. August 2026

Der damals als `0.2.0` bezeichnete Kandidat wurde nicht eigenständig getaggt.
Die folgenden Änderungen gehören zum Release `v0.2.1`; die frühere
Themengliederung bleibt zur historischen Zuordnung erhalten.

#### Releaseabschluss

- Der Abmelden-Button im Mandantenportal verwendet jetzt einen hosttreuen
  POST-Endpunkt statt einer proxy-empfindlichen Server-Action. Der Endpunkt
  loescht alle Portal-Session-Cookie-Varianten auch bei einem Auth.js-Fehler
  und bleibt durch SameSite plus Fetch Metadata gegen Cross-Site-POSTs
  geschuetzt.
- Der interaktive Erstinstallationspfad setzt bei Registry-Releases jetzt die
  öffentliche Manifest-URL und den fest eingebauten Ed25519-Verifikationskey
  automatisch. Damit sind die über Forgejo CI veröffentlichten Images auch bei
  einem frischen 1-Klick-Deploy ohne manuelle Manifest-Nachkonfiguration
  auflösbar.
- **[Scope]** Jeder Audit-Eintrag besitzt einen eigenen, von der App-/Hostuhr
  erzeugten UTC-Ereigniszeitpunkt (`occurredAt`, PostgreSQL `timestamptz(6)`).
  Er ist im Eintrags-Hash gebunden, aber für sich allein keine extern
  vertrauenswürdige Zeitangabe.
- **[Scope]** Die Audit-Protokollierung arbeitet jetzt mit zwei gekoppelten
  Ketten: Die vollständige lokale Hash-Kette nimmt Fachereignisse sofort und
  transaktional auf; eine zweite, dünne Anchor-Kette zieht ihre Spitzenstände
  asynchron per RFC 3161 nach. Jeder externe Anchor bindet lokalen ID-Bereich,
  rekonstruierten Spitzen-Hash und den Hash des vorherigen TSA-Tokens. Der
  2-Sekunden-Worker hält dabei weder Fachtransaktionen noch den lokalen
  Audit-Lock, verarbeitet Rechnungs-/GwG-Ereignisse bevorzugt und verwirft
  Parallel-Loser ohne Anchor-Zweig. Admin-Status, automatischer Refresh,
  Backoff und Ops-Alarm machen Rückstände sichtbar. Die TSA-`genTime` belegt
  weiterhin nur: Die bis zum Anchor verketteten Daten existierten spätestens
  zu diesem Zeitpunkt; sie attestiert nicht den exakten lokalen
  Ereigniszeitpunkt. Die Tagesversiegelung bleibt als zusätzlicher
  Defense-in-Depth-Nachweis bestehen.
- Managed Signal ist Bestandteil der geführten Ein-Klick-Installation:
  Quanten-Extras werden hash-gepinnt installiert, Engine-Liveness,
  Embedding- und LLM-Bereitschaft werden getrennt ausgewiesen und Granite kann
  ohne GPU lokal auf der CPU laufen. Die Oberfläche benennt CPU-Inferenz dabei
  ausdrücklich als deutlichen Performance-Bottleneck.
- Lokale Windows-Entwicklung unterstützt Signal wahlweise auf CPU oder GPU;
  Status und Slot-Auslastung zeigen das tatsächlich aktive Backend. Updates
  überspringen unveränderte Signal-Builds und erlauben einen bewussten
  Neuaufbau.
- n8n-Routen übernehmen die öffentlich erreichbaren Produktions-/Test-URLs
  statt interner Docker-Adressen. Importierte und erkannte Routen lassen sich
  mit „Speichern“/„Verwerfen“ dauerhaft übernehmen; Aktivstatus,
  Event-Abonnements und Callback-Credentials bleiben dabei konsistent.
- GwG-Uploads lassen sich vor dem Absenden verwerfen und werden unter
  `GwG/<Name der Person>` abgelegt. Eine neue Steuernummer allein startet keine
  Wiederholungsprüfung, Bestätigungen bleiben nach erneutem Speichern der
  Stammdaten möglich und die Willkommensmail wird nur beim ersten Onboarding
  versandt.
- Quellgebundene Benachrichtigungen werden beim Abschluss des zugrunde
  liegenden Vorgangs automatisch erledigt und erscheinen bei echter neuer
  Aktivität oder Wiedereröffnung erneut. Das Lesen ist über Navbar, Dashboard
  und Liste synchronisiert.
- Die Subsumtionsschicht zeigt ausstehende Delegationen direkt an und verlinkt
  zur Wiedervorlage oder Definition. Katalogprüfung, Backend-/Slot-Anzeige und
  KI-Vertiefung wurden für CPU-/GPU-Betrieb gehärtet.
- Produktionsabhängigkeiten sind zum Release reproduzierbar gepinnt, darunter
  SeaweedFS 4.41, n8n 2.33.7 und BullMQ 5.81.3.

#### Seit dem Kandidatenstand ergänzte Änderungen

- Signal-Integration: Die Integrations-Einstellungen zeigen Zustand, Aktualität
  und letzten protokollierten Lauf des Embedding-Index. Kanzlei-Admins können
  den globalen Wochencheck ein- oder ausschalten und einen Neuaufbau manuell
  anstoßen. Getrennte Operator-Authentisierung, Audit, Offline-Festwissen,
  persistente Generationen und fail-closed Deploy-/Doctor-Prüfungen sichern
  den Betrieb ab.
- Benachrichtigungen: Das Öffnen über das Dashboard-Widget oder die
  Benachrichtigungsseite markiert den Eintrag nun wie der Navbar-Klick als
  gelesen und synchronisiert den Navbar-Zähler sofort.
- Dashboard: „Mein Tag“ bündelt jetzt zugewiesene Workflow-Schritte,
  Wiedervorlagen, anstehende Kalendertermine und weitergeleitete Telefonzettel.
  Mitarbeiter können außerdem ihre eigenen aktiven RSS-Feeds manuell
  aktualisieren; der Abruf bleibt auf den aktuellen Mandanten und Mitarbeiter
  begrenzt.
- CI und Dependency-Audit: Die n8n-Outbox-Routing-Tests sind unabhängig vom
  globalen Delivery-Modus und von Legacy-ENV-Werten. Gepatchte Pins für
  `undici`, `postcss` und beide benötigten `brace-expansion`-Zweige schließen
  die neu gemeldeten Advisories. Der Deploy-Readiness-Job verwendet eigene
  Host-Ports für SeaweedFS und ClamAV, damit parallele Jobs nicht kollidieren.
  Der Tag-Release serialisiert diese servicebasierten Forgejo-Jobs, extrahiert
  Trivy aus einem digest-gepinnten Image und scannt die noch unveröffentlichten
  Images direkt am Build-Daemon; erst danach folgen SBOM, Stack-Smoke-Test,
  Registry-Push und das signierte Update-Manifest. Der Stack-Smoke backt
  Postgres-Initialisierung, Storage-/ClamAV-Konfiguration und die gebündelten
  n8n-Workflows über gestreamte Build-Kontexte ein und nutzt Named Volumes,
  sodass er auch am äußeren Forgejo-Docker-Daemon ohne fragile
  Workspace-Bind-Mounts läuft.
- Toolchain: pnpm ist auf 11.20.0 und Prisma ORM samt Client und PostgreSQL-
  Adapter auf 7.9.1 aktualisiert. Der neue Prisma-Tooling-Graph entfernt dabei
  den verwundbaren transitiven Hono-Pfad; `fast-uri` ist im verbleibenden
  Prisma-Pfad auf den gepatchten Stand 3.1.5 angehoben.
- Steuertermine: Die Auto-Anforderung an Mandanten läuft jetzt zweistufig.
  Zuständige (HAUPTBEARBEITER, Fallback ADMIN/PARTNER) werden konfigurierbar
  viele Tage vor dem Versand intern vorgewarnt und können den Versand pro
  Termin oder als Bulk stoppen (aufhebbar) — etwa wenn der Mandant bereits in
  Papierform geliefert hat; sonst geht die Anforderung automatisch raus.
  Beim Versand erhält der Mandant nun wie beim manuellen Anlegen die
  `request-opened`-E-Mail an alle aktiven Ansprechpartner samt n8n-Event —
  vorher entstand die Auto-Anforderung still im Portal. Die Konfiguration pro
  Mandant trennt An/Aus (vormals implizit „0 Tage") von den Versand- und
  Vorwarn-Tagen; nach Ende des Fälligkeitstags wird nie mehr automatisch
  angefordert (vorher theoretisch möglich). Hinweise fürs Deploy: Bestands-
  Configs mit 0 Tagen werden auf „Aus" migriert; für offene Termine, deren
  Versandfenster bereits läuft, geht nach dem Deploy einmalig eine
  Vorwarnungs-Welle an die Zuständigen raus. Technisch dafür extrahiert:
  Mail-Stack als `@taxtronik/mail` und n8n-Outbox-Enqueue-Kern in
  `@taxtronik/n8n-shared`, damit auch der Worker mandantengerichtete Mails
  und Events versendet (Web-Pfade als Re-Exports unverändert).
- **[Scope]** Audit-Protokollierung: Ein fehlgeschlagener Lauf des
  Verifikations-Jobs setzte den Monotonie-Anker (`lastAuditId`) auf `null`
  zurück. Die Erkennung gelöschter Ketten-Spitzen (Tail-Truncation) blieb
  danach dauerhaft stumm, bis wieder ein erfolgreicher Lauf einen Anker
  schrieb. Der Fehlerpfad reicht den bisherigen Anker jetzt weiter;
  `detectTailTruncation` ist mit Tests hinterlegt.
- **[Scope]** Dokumentenarchiv: Der BWA-Import prüfte die Mandanten-Berechtigung
  erst nach dem Parsen der hochgeladenen Datei. Das Zugriffs-Gate liegt jetzt
  davor. Der XLSX-Reader entpackt außerdem nur noch die tatsächlich
  ausgewerteten Container-Teile und bricht bei überzogener deklarierter Größe
  ab, statt den Zielpuffer blind zu allokieren (Zip-Bomben-Schutz).
- Der Betriebs-Alarm meldete ausgerechnet den Ausfall nicht, für den er gebaut
  ist: Der Backup-Frische-Check war der einzige ohne Fehlerabschirmung und riss
  bei DB-Ausfall den gesamten Lauf mit — ohne Wiederholung, da 5-Minuten-Job.
  Check abgeschirmt, Aggregation auf `allSettled` umgestellt.
- Öffentliche Prüfer-Verifikation: Der IP-Bucket entstand aus einer roh
  interpolierten IP. Ohne vertrauenswürdigen Proxy-Header teilten sich alle
  anonymen Aufrufer den Schlüssel `…:null`; ein einzelner Aufrufer konnte die
  Verifikation für sämtliche externen Prüfer sperren.
- Externe Aufrufe im Wartepfad sind jetzt durchgängig gedeckelt: BullMQ-Queue-
  Operationen (Redis-Ausfall ließ Promises nie auflösen) und beide
  SMTP-Transporter (vorher Nodemailer-Default von 10 Minuten).
- Die Pinning-Guards übersahen jede Zeile mit Trailing-Kommentar und meldeten
  trotzdem „OK"; der Release-Gate-Guard prüfte `continue-on-error` nur auf
  Job-, nicht auf Schritt-Ebene. Beides geschlossen und per Gegenprobe belegt.
- Dokumentation an den Code angeglichen, wo sie mehr zusagte als er hält:
  Aufbewahrungsfrist für Handels-/Geschäftsbriefe (6 statt 10 Jahre),
  Upload-Limit (25 MiB statt 100 MB), nicht existente Pre-Commit-Hooks und ein
  behaupteter Rate-Limit-Vorabcheck im Proxy sowie vier tote UI-/Ablagepfade.
- Alle bekannten Verwundbarkeiten im Abhängigkeitsgraphen geschlossen (zuvor
  34 Befunde, davon 4 kritisch): Next auf 16.2.11, Auth.js auf 5.0.0-beta.32
  samt `@auth/core` 0.41.3, dazu gepatchte Stände für postcss, js-yaml,
  fast-uri, sharp, hono, valibot und brace-expansion. `unpdf` 1.x lässt die
  optionale `canvas`-Abhängigkeit fallen und entfernt damit
  `@mapbox/node-pre-gyp`, `tar`, `rimraf` und `glob@7` aus dem Produktivgraphen.
- **[Scope]** Dokumentenarchiv: XLSX wird ohne `exceljs` gelesen. Die Bibliothek
  hat seit 2023 kein stabiles Release mehr und zog über
  `archiver`/`unzipper`/`fstream` ein Advisory nach, das sich nicht per Override
  beheben ließ. Beide Nutzungen (DATEV-BWA-Import, Inline-Vorschau) sind reines
  Lesen und laufen jetzt über einen eigenen, testabgedeckten Reader.
- **[Scope]** Dokumentenarchiv: Die Inline-Vorschau für Tabellen greift wieder.
  Hochgeladene XLSX wurden als `application/zip` erkannt, weil OOXML-Dateien
  ZIP-Container sind; ZIP-Container werden nun über das Central Directory
  aufgelöst, ohne Inhalte zu dekomprimieren. Der gespeicherte Dokumenttyp
  steuert als eigenes Feld die Auswahl des Viewers, während die Auslieferung
  unverändert `attachment`/`octet-stream` bleibt — die Inline-Whitelist ist
  nicht aufgeweicht. Downloads tragen dadurch wieder die Endung `.xlsx`.
- Der Dependency-Audit läuft täglich statt wöchentlich und erfasst zusätzlich
  in einem nicht blockierenden Lauf den gesamten Graphen inklusive
  Dev-Abhängigkeiten; blockierend bleibt `--prod --audit-level high`.
- Lokale Deploy-/Update-Builds begrenzen jetzt den gesamten Docker-Buildschritt
  per cgroup statt nur den V8-Heap des Next-Prozesses, deaktivieren Build-Swap
  und brechen vorab ab, wenn RAM plus Systemreserve fehlen. Damit kann ein
  ausufernder Next/Turbopack-Build den Produktivhost nicht mehr bis zur
  Unerreichbarkeit ins Swapping treiben.
- n8n auf den verifizierten Stable-Release 2.33.7 aktualisiert; globale
  Legacy-Callbacks sind nun standardmäßig deaktiviert und Production-n8n
  sendet keine Telemetrie oder automatischen Katalog-/Versionsabrufe.
- Update-/Migrationspfad gegen restriktive Checkout-Dateirechte gehärtet:
  Git-Updates normalisieren neue Quelldateien, Runtime-Images garantieren
  lesbare non-root-Migrationsskripte und CI simuliert den zuvor fehlschlagenden
  `0600`/`0700`-Operator-Checkout. Der Legacy-Pending-Vertrag kann nach einer
  nachweislich vollständig abgeschlossenen manuellen Prisma-Recovery sicher
  auf den nächsten Vorwärts-Commit fortgesetzt werden.
- Mandanten-Onboarding erhält einen expliziten, auditierbaren Abschlussmarker;
  bereits abgeschlossene Altbestände werden ehrlich zum Migrationszeitpunkt
  markiert und spätere Wiederholungsprüfungen öffnen das Erst-Onboarding nicht
  erneut.
- GwG-Prüfung als zusammenhängender Vier-Augen-Workflow ausgebaut: Mitarbeitende
  bearbeiten einen Entwurf und reichen ihn gezielt beim zugeordneten
  Berufsträger ein; Entscheidungen sind gegen parallele/stale Prüfsnapshots
  geschützt. Wirtschaftlich Berechtigte einschließlich PEP-Angabe sind
  vollständig korrigierbar, Rechtsträgernachweise werden direkt in Abschnitt 2
  hochgeladen und nicht registerpflichtige GbR erhalten passende
  Gründungsnachweise ohne sachfremde Ausweisfelder.
- Anforderungen lassen sich direkt aus Mandantenakte und Anforderungsübersicht
  in einem Dialog anlegen. Serverseitige Idempotenz, Payload-Bindung,
  Zugriffs-/GwG-Gates und konsistente Template-/Formular-Caps verhindern
  Doppelerfassung und versteckte Vorlagenabweichungen.
- Datenschutz-Einwilligungen sind kanzleispezifisch konfigurierbar: Standard-
  Optionen wie Fax/Newsletter lassen sich deaktivieren, eigene Checkboxen
  ergänzen und mit Dienstleistern samt eingefrorenem Datenzugriffs- und
  AVV-/Vertragszeitraum verknüpfen. Ein beschädigter Katalog bleibt in der
  Erfassung fail-closed und besitzt einen expliziten ACP-Reparaturpfad.
- Kalenderansichten verwenden beidseitig denselben Schalter für
  Kanzleikalender/Steuertermine. Die Integrationsübersicht erkennt alte
  `localhost`-/Loopback-n8n-Vorgaben als geführten Migrationszustand statt als
  irreführenden SSRF-Fehler.

#### Betrieb, Deployment und Dokumentation

- n8n-Integration: geführte Einrichtung trennt Instanz-UI, Management-API,
  Legacy-Webhook-Präfix und exakte Production-Webhook-URLs. Verwaltete und
  eigene Workflows erhalten explizite Event-Abonnements, unabhängigen Fan-out,
  einen fail-closed Ablauf aus Entwurf, synthetischem Test und unveränderter
  Aktivierung sowie eine bewusste Deaktivierungsoption; selektiver
  Vorlagenimport materialisiert die separat aus n8n erreichbare App-Basis und
  weitere Nicht-Geheimnisse Community-kompatibel,
  während Bearer-, HMAC- und SMTP-Secrets n8n-Credentials bleiben
- n8n-Zustellung: versionierter Envelope mit stabiler `eventId` und
  zielbezogener `deliveryId`, Status je Zustellung sowie
  `PARTIAL`/`UNROUTED`-Aggregat machen Retry, Deduplizierung und Fehlerbilder
  nachvollziehbar; Legacy-Routing bleibt als Übergangspfad erhalten
- n8n-Dokumentation: neues Anwenderkapitel mit vollständigem Eventkatalog,
  eigenen Workflows, Publish-/Test-URL-Erklärung, §-203-/DSGVO-Hinweisen und
  Troubleshooting; Day-2-, Subdomain- und Secret-Rotation-Runbooks wurden um
  API-Key-/Callback-Credential- und Multi-Workflow-Betrieb ergänzt
- n8n-Legacy-Sicherheit: `expiring-gwg-checks` akzeptiert keinen globalen
  Cross-Tenant-Abruf mehr; bestehende Legacy-Aufrufer müssen `tenantId`
  mitsignieren oder auf den tenantgebundenen v1-Callback wechseln
- Release-Gate: Die final geladenen Web-/Worker-Images werden vor jedem Push
  als vollständiger Compose-Stack inklusive Migration, Readiness,
  Worker-Heartbeat, Image-ID und OCI-Commit-Label gestartet und geprüft
- Rollback-Härtung: Ein atomarer Migrations-Pending-Marker und der persistierte
  DB-Kompatibilitätsstatus verhindern, dass alter Code nach einer möglichen
  Vorwärtsmigration startet; Legacy-/Probe-Fehler gelten fail-closed als
  `unknown`
- Restore-Härtung: mutierende Restores verlangen ein explizites Ziel;
  Produktionsrestores brauchen starke Bestätigung plus passende
  `--release-version`, stoppen alle Writer und autorisieren nur diesen einen
  signierten Release-Vertrag für den Wiederanlauf
- Container: Node-Basisimages sind per Digest gepinnt, native Rebuild-Fehler
  nicht mehr unterdrückt, der Standalone-Server bindet healthcheck-erreichbar
  auf alle Container-Interfaces und Docker-Liveness ist von
  Dependency-Readiness getrennt; ungenutzte npm/Corepack/Yarn-Werkzeuge sind
  aus den Runtime-Images entfernt
- Toolchain/Qualität: Node 24 LTS ist durchgängig, der Root-Lint erfasst das gesamte
  Repository, CI erzwingt eine einmalig bereinigte Prettier-Baseline und binäre
  TSA-Fixtures sind vor Zeilenende-Konvertierung geschützt
- Distribution: SPDX-Lizenzmetadatum ergänzt und Release-Version auf `0.2.0`
  angehoben; die finalen Web-/Worker-Images erhalten vor der Veröffentlichung
  archivierte CycloneDX-SBOMs
- Deployment: lokale `./taxtronik deploy`-/`update`-Builds räumen nach
  erfolgreichem Build ungenutzten Docker-BuildKit-Cache auf
  (`TAXTRONIK_BUILD_CACHE_PRUNE_UNTIL`, Default 168h), damit Server nicht
  durch alten Build-Cache volllaufen
- Deployment: Mailhog ist nur noch Dev-Komponente; der Prod-Compose-Stack
  verlangt ein echtes SMTP-Relay (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`) und
  `./taxtronik doctor` blockt `mailhog` sowie `localhost:1025`/`127.0.0.1:1025`
- Deployment: Production-Provisionierung ohne Demodaten -
  `pnpm --filter @taxtronik/db provision` legt Tenant, Default-Dokumenttypen
  und ein Admin-Konto an; der Dev-Seed verweigert in Produktion weiterhin,
  Doppel-Provisionierung wird erkannt und abgebrochen
- Release/Deployment: annotierte SemVer-Tags durchlaufen CI und Security im
  selben Promotion-DAG; Web und Worker werden erst danach gebaut, gescannt und
  als write-once Versions-Tags publiziert. Das Ed25519-signierte Manifest bindet
  Tag-Commit und beide Image-Digests; die Operator-CLI deployt
  `image:tag@sha256:…` und verwaltet einen vollständigen Last-Good-Vertrag für
  Rollbacks
- Release/Deployment: Pending-Verträge bleiben bis zum bestandenen Health- und
  Readiness-Gate ausschließlich im Prozess; `.env` und `.taxtronik.state`
  verankern erst danach den Last-Good-Stand. Rollback erkennt abgebrochene
  Updates, stellt dann `state.current` wieder her und wechselt Checkout, Web-
  sowie Worker-Artefakt gemeinsam
- Secret-Härtung: SeaweedFS rendert seine S3-Konfiguration erst beim
  Containerstart in ein flüchtiges tmpfs (`0400`, UID 1000); historische
  hostseitige `seaweedfs-s3.generated.json`-Kopien werden entfernt
- Toolchain: pnpm-Pin auf 11.8.0 angehoben (Root `packageManager` und
  Docker-Builds)
- Ops-Doku: README, FEATURES, Release-Doku, nginx-Beispiel und n8n-Workflow-Doku
  beschreiben getrennte Staff-/Mandantenportal-Setups, n8n-Proxy-Varianten,
  Risk-Layer-Anbindung und Produktions-SMTP
- Doku-Hygiene: lokale persönliche Plan-/Handoff-Pfade aus Architektur-,
  Handoff- und Entwicklungsdoku entfernt bzw. neutralisiert
- Windows: irreführender Root-Shortcut `start.cmd` entfernt; der verbleibende
  PowerShell-Helfer ist als lokaler Container-Dev-Helfer gekennzeichnet
- Qualitätssicherung: `pnpm test:ops` ergänzt Operator-CLI-Regressionen für
  `doctor`, Prod-SMTP/Mailhog-Gates, Risk-Layer-Konfiguration und
  Build-Cache-Prune; CI archiviert `testbericht-ops`
- Security-Nachweise: `security.yml` archiviert Dependency-Audit- und
  Gitleaks-Logs als prüfbare Artefakte
- Supply-Chain-Schutz: pnpm blockt frische npm-Releases sieben Tage,
  prüft Lockfile-Trust erneut und CI/Release erzwingen einen Guard gegen
  exotische Paketquellen sowie ungeprüfte Install-Scripts
- Betriebsreife: Runbooks für Day-2 Operations, Secret-Rotation und
  Release-Rehearsal ergänzt; Testkonzept und Assurance-Modell aktualisiert

#### Risk-Layer / TCMS

- Risk-Layer-Client nutzt ein dediziertes trusted Backend-Fetching für die
  festen `/v1/*`-Endpunkte; `RISK_LAYER_URL` darf Docker-Service-DNS,
  Loopback (`127.0.0.1`) oder interne IPs enthalten, ohne
  `INTERNAL_FETCH_HOSTS` zu erweitern
- Compliance: TCMS-Einordnung nach IDW PS 980
  (`docs/compliance/idw-ps980-tcms.md`) mit Mapping der CMS-Grundelemente auf
  vorhandene Bausteine und Konzept für den Teilbereich Organschaft als ersten
  Kontrollkreis
- Subsumtions-Workspace / TCMS: on-prem Analyse-Engine als zustandsloser
  `/v1/*`-Dienst, tenant-scoped Persistenz in TaxTronik, Zugriff nur für
  berechtigte Rollen bzw. Mandantenverantwortliche

#### Sicherheit, Auth und Plattform

- Dokumentvorschau: unsichere DOCX-HTML-Inline-Darstellung entfernt; DOCX
  nutzt ausschließlich den authentifizierten Download-Pfad
- Upload-Schutz: Browser-Limit auf 25 MiB reduziert und nginx begrenzt
  gleichzeitige Uploads pro IP sowie global
- Secrets/Proxy: Neuinstallationen erhalten einen getrennten
  `SECRET_BOX_KEY`; Auth.js-Host-Trust ist verpflichtend und der nginx-VHost
  pinnt Host-/Forwarded-Host kanonisch, während Client-IP-Proxy-Trust
  standardmäßig deaktiviert bleibt
- Log-/Scan-Hygiene: Magic-Link-URLs werden zuverlässig redigiert; Gitleaks ist
  auf 8.29.0 aktualisiert und ignoriert nicht länger pauschal die gesamte
  `.env.example`
- Vollmachts-Provenienz: der DB-generierte Versandzeitpunkt nutzt dieselbe
  monotone Millisekundenpräzision wie das Legacy-Erstellungsfeld; manipulierte
  zukünftige Erstellungszeiten bleiben durch die Integritätsprüfung blockiert
- Session-/Cookie-Härtung: Produktions-Cookies mit `__Host-`/`__Secure-`
  Präfixen, strengere Host-/Proxy-Annahmen und Dokumentation des einmaligen
  Re-Login-Effekts beim Wechsel
- Review-Härtung des Release-Deltas: unabhängige Review-Durchgänge,
  verifizierte Befunde behoben, u. a. Produktions-Login,
  Portal-Freigaben, Doppelsubmit-Schutz, Overdue-Worker-Robustheit,
  USt-ID-Pflichtcheck und Berechtigungs-Metadaten-Drift-Guard
- **[Scope]** Zugriffsschutz: granulare Einzelrechte je Mitarbeiter
  (Migration iter87) für Rechnungen anlegen/bearbeiten, Rechnungen versenden
  und Urlaub entscheiden; Admin/Partner implizit alles, Vergabe/Entzug
  Admin-only und Audit-Event `staff.permissions.update`
- **[Scope]** Dokumente: Detailseite prüft RESTRICTED-Zuständigkeit und
  schließt damit einen Metadaten-Leak
- **[Scope]** Portal: Rechnungs-PDFs sind für Mandanten abrufbar; die fehlende
  Freigabe für versendete Rechnungen wurde geschlossen
- **[Scope]** CI führt alle Testpakete aus und archiviert Testprotokolle als
  Nachweis-Artefakte je Lauf

#### Fachliche Module und Workflows

- ELSTER: neutrales Paket `@taxtronik/elster` (Feature-Flag
  `ELSTER_BRIDGE_URL`/`ELSTER_BRIDGE_TOKEN`, typisierter Client für
  Validierung und Kontoabfrage inkl. Sollstellungen). Datenteil und
  TransferHeader — und damit die Hersteller-ID — entstehen ausschließlich in
  der privaten eric-bridge; ohne konfigurierte Bridge bleibt das Modul
  inaktiv (Muster Risk-Layer)
- Posteingang: Architektur-Konzept für intelligenten Dokumenteneingang
  (`docs/development/posteingang-konzept.md`) über Outlook, UNC/Scanner und
  mehrstufige Triage-Pipeline mit Vision-Stufe für Beleg-Scans
- Fristenkontrollbuch (`/staff/fristen`): einheitliche Kontrollsicht über
  Steuertermine, Einspruchsfristen, Anforderungen und Wiedervorlagen mit
  Verantwortlichen, Erledigungsnachweis und Audit-Chain-CSV-Export
- ELSTER-Vorbereitung: Architektur- und Pflichtendokument für die
  ERiC-Anbindung (`docs/development/eric-integration.md`); CI-Guard
  `check-no-eric-spec.sh` verhindert versehentliches Einchecken vertraulicher
  Spezifikationsartefakte
- Onboarding: Inbetriebnahme-Checkliste prüft Kanzlei-Kontaktdaten,
  Modul-/Rechnungsmodus-Entscheidung und ersten GwG-aktiven Mandanten; neues
  Anwenderdoku-Kapitel "Erste Schritte"
- Abwesenheiten: Krankmeldung zur generischen Abwesenheitsmeldung erweitert;
  neutrale Teamanzeige, Kanzleikalender-Einträge und Benachrichtigungen an
  Entscheidungsträger

#### Fakturierung und E-Rechnung

- **[Scope]** Fakturierung: USt-Satz je Position (Migration iter86; 19 %,
  7 %, 0 %) mit Steuerausweis und Rundung je Satz-Gruppe in Anzeige, PDF und
  E-Rechnung; Bestandsrechnungen übernehmen den bisherigen Kopfsatz
- **[Scope]** E-Rechnung: XRechnung-Generator besteht den KoSIT-Validator
  (XRechnung 3.0.2, Schema + Schematron inkl. BR-DE); ergänzt u. a.
  Geschäftsprozess, Käuferreferenz, Verkäufer-Kontakt und Leistungsdatum;
  CI-Job `e-rechnung` validiert gegen den gepinnten Validator
- **[Scope]** Fakturierung GoB-fest (Migration iter85): automatische
  lückenlose Rechnungsnummern je Jahr, DB-seitige Festschreibung nach Versand,
  Statusübergänge nur vorwärts, GoBD-Archivkopie vor Versand und Schutz
  abgerechneter Zeiteinträge

#### Backup, Archiv und Compliance-Nachweise

- **[Scope]** Backup: Admin-Trigger ist im Build-Kontext enthalten;
  vollständige Datenbank-Dumps sind wegen ihres installationsweiten Inhalts
  im Browser nicht herunterladbar und bleiben dem Betreiber-Host/S3 vorbehalten
- **[Scope]** Backup: Browser-Backup-Verzeichnis wird vor App-Start
  vorbereitet und im Compose-One-Shot auf den Container-`node`-User
  berechtigt; `./taxtronik backup-files` erstellt weiterhin einen ergänzenden
  SeaweedFS-Byte-Export
- **[Scope]** Full-Backup: `./taxtronik backup-full` erstellt unter einem
  globalen Lock einen quieszierten Recovery Point aus TaxTronik-/n8n-Dumps,
  Object-Export, Cold-Snapshots von SeaweedFS/Redis/n8n und
  Recovery-Konfiguration, versiegelt ihn gemeinsam mit age und signiert das
  SHA-256-Inventar per Ed25519; optionaler Offsite-Upload erzwingt HTTPS,
  Versioning und Object Lock COMPLIANCE samt Receipt
- **[Scope]** Restore: `./taxtronik restore` ergänzt den Operator-Pfad für
  `--list`, `--latest`, `--key` und lokale `--file`-Dumps; Container-Fallback
  streamt Host-Dumps korrekt in `pg_restore`
- **[Scope]** Restore-Härtung: Dumps und Restores erhalten PostgreSQL-ACLs und
  sicherheitsrelevante REVOKEs; der CI-Roundtrip prüft `taxtronik_app`, RLS,
  Audit-Tabellen und GwG-SECURITY-DEFINER-Funktionen
- **[Scope]** Retention-Abnahme: `pnpm demo:retention` erzeugt lokale
  GwG-/Object-Lock-Testfälle für löschreif/nicht löschreif sowie aktiven bzw.
  abgelaufenen Governance-Lock
- **[Scope]** Dokumentenarchiv: Object-Lock-Uploads persistieren die konkrete
  S3-`VersionId`; die bestätigte GwG-Vernichtung löscht und verifiziert genau
  diese Version und setzt den Governance-Bypass nur im doppelt fristgeprüften
  Fachpfad. GWG→GOBD-Retagging ist wegen der eigenständigen
  GwG-Vernichtungsfrist gesperrt
- **[Scope]** Aufbewahrung: GoBD-Dateitypen unterscheiden nun 6 Jahre für
  Handels-/Geschäftsbriefe, 8 Jahre für Buchungsbelege und 10 Jahre für
  Bücher/Abschlüsse bzw. gesondert einzuordnende Steuerunterlagen; längere
  Einzelfallpflichten bleiben ausdrücklich fachlich zu prüfen
- **[Scope]** Backup: monatlicher DB-Restore-Drill mit Chain-Verifikation auf
  der wiederhergestellten Wegwerf-Datenbank; der isolierte Full-Restore-Drill
  bleibt dokumentierte Betreiberpflicht; Health-Alarme per E-Mail bei
  Infrastruktur-Ausfall
- Audit-Archivierung: monatliche Archivläufe, Hash-Chain-Prüfung und
  Admin-UI unter `/staff/admin/archive`; HARD-Modus wird ehrlich auf SOFT
  normalisiert, wenn kein DB-Cleanup erfolgt
- Audit-Action-Labels für 80+ Action-Keys und Resource-Types in deutschen
  Views; Compliance-Ansicht bleibt technisch
- GoBD-Verfahrensdokumentation aus dem IST-Zustand im Admin-Panel
- Anwenderdokumentation für Scope-Module (`docs/anwenderdoku/`) und technische
  Modulbeschreibungen mit Traceability (`docs/development/module/`)
- Entwicklungsverfahren, Testkonzept und IDW-PS-880-Gap-Analyse dokumentiert

## [0.1.0] - 2026-06-10

Erster versionierter interner Stand. Enthielt unter anderem CI-geprüfte
Registry-Images, signierte Update-Manifeste, Backup vor Migrationen,
monatlichen Restore-Drill, GoBD-Verfahrensdokumentation und die damalige
Portal-Härtungsrunde. Der annotierte Git-Tag bleibt die maßgebliche historische
Quelle für die vollständigen Release-Notizen.
