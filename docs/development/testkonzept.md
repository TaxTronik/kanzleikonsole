# Test- und Abnahmekonzept

- **Dokumentstatus:** gültige interne Verfahrensbeschreibung mit ausgewiesenen
  Lücken
- **Letzte inhaltliche Prüfung:** 2026-08-30

Dieses Dokument beschreibt, **was** bei TaxTronik getestet wird, **wie** und
**womit** — und wie die Durchführung für Dritte nachvollziehbar bleibt
(vgl. IDW PS 880 n.F. (01.2022), Tz. 60, 67 ff.). Es beschreibt den
Ist-Zustand; Änderungen am Testverfahren werden hier nachgezogen.

## 1. Testarten und ihr Zweck

| Testart                           | Werkzeug/Ort                                                                                                 | Zweck                                                                                                                                               | Auslösung                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Unit-/Komponententests            | Vitest, `**/__tests__/` in allen Paketen                                                                     | Verarbeitungslogik, Validierungen, Mapping, Fehlerpfade                                                                                             | jeder CI-Lauf                                                            |
| Guard-Tests                       | Vitest (z. B. `prisma-client-guard`, ENV-Schema-Tests)                                                       | erzwingen Verfahrensregeln maschinell (kein DB-Zugriff am Kontrollsystem vorbei, keine ungültige Konfiguration)                                     | jeder CI-Lauf                                                            |
| Operator-CLI-Tests                | `scripts/tests/ops-lib.test.sh`                                                                              | `./taxtronik doctor`, SMTP-Prod-Gates, Risk-Layer-Paarung und Build-Cache-Prune ohne echten Docker-Deploy                                           | CI-Job `ops`                                                             |
| RLS-/Integrationstests            | Vitest gegen echte Postgres-Instanz (`packages/db`)                                                          | Mandantentrennung auf Datenbankebene (Cross-Tenant-Zugriffe müssen scheitern), GwG-Schranken, Audit-Trigger                                         | CI-Job `db`                                                              |
| Migrations-/Drift-Tests           | Prisma + Drift-Check-Skript                                                                                  | Migrationshistorie erzeugt exakt das deklarierte Schema                                                                                             | CI-Job `db`                                                              |
| Restore-Roundtrip                 | `scripts/restore-selftest.sh` (echter Produktionscode-Pfad)                                                  | Backup ist wiederherstellbar UND inhaltlich intakt (Zeilenzahlen, Audit-Hash-Chain auf der wiederhergestellten DB)                                  | CI-Job `restore`                                                         |
| Restore älterer Stand             | `scripts/ci/restore-altstand.sh` (Weg von `./taxtronik restore`)                                             | Älterer Dump auf aktuellem Schema, harter Abbruch mit Wiederanlauf, beschädigter Dump, erhaltener bisheriger Stand                                  | CI-Job `restore`                                                         |
| Reverse-Proxy-Vorlage             | `scripts/tests/nginx-template.test.mjs` (echtes nginx)                                                       | Host und Client-IP je Pfad, gefälschte Forwarded-Header, Cache-Control der statischen Dateien                                                       | CI-Job `ops`                                                             |
| Upgrade-Pfad-Test                 | CI-Job `upgrade-path`; Altbestandstests über `scripts/ci/migration-cutoff.sh`                                | Kunden-Update: Release-Migrationsstand → aktueller Stand → RLS-Tests; Altbestand vor einer Datenmigration (Cutoff) → Asserts                        | jeder CI-Lauf (Release-Teil aktiv ab erstem Release-Tag)                 |
| Queue-Bestand                     | `apps/worker/src/__tests__/queue-bestand.redis.test.ts` gegen ein echtes Redis                               | Aufträge und Zeitpläne aus BullMQ 5 laufen unter der installierten Version genau einmal weiter                                                      | CI-Job `e2e-paranoid`                                                    |
| End-to-End-Smoke                  | Playwright (`apps/e2e`)                                                                                      | kritische Browserpfade gegen die gebaute App (Login, Kernnavigation)                                                                                | CI-Job `e2e-paranoid` (Teil der vollständigen Suite)                     |
| Negativtests („gegen das System") | in allen obigen Ebenen                                                                                       | abgelehnte Eingaben, Rückwärts-Übergänge, manipulierte Signaturen, fremde IDs (IDOR), kaputte Tokens — Fehlerfälle sind gleichberechtigte Testfälle | jeder CI-Lauf                                                            |
| Schnittstellentests               | Vitest (HMAC-Signaturen n8n, Engine-Vertragstests gegen eingefrorene Fixtures, XRechnung-/ZUGFeRD-Erzeugung) | Ein-/Ausgangsschnittstellen mit definierten Erwartungswerten                                                                                        | jeder CI-Lauf                                                            |
| Parametertests                    | ENV-Schema-Tests (`@taxtronik/config`), Modul-Konfigurationstests                                            | variable Steuerungsparameter werden validiert und im Verhalten getestet                                                                             | jeder CI-Lauf                                                            |
| Dependency-/Secret-Scans          | gitleaks, `pnpm audit`                                                                                       | Secrets und verwundbare Abhängigkeiten                                                                                                              | täglich; Pull Requests; Pushes auf `main`/`develop`; Release-Aufruf      |
| Release-Image-Scan                | Trivy gegen die gebauten Release-Images                                                                      | Image-CVEs vor der Veröffentlichung                                                                                                                 | ausschließlich im Release-Workflow                                       |
| Strukturierte Sicherheits-Reviews | adversariale Mehrfach-Reviews mit dokumentierten Befunden                                                    | Angriffsflächen-Prüfung über automatisierte Tests hinaus                                                                                            | anlassbezogen; Ergebnisse in Commit-Historie und Befundkennungen am Code |
| Statische A11Y-Prüfung            | `eslint-plugin-jsx-a11y` im Repository-Lint                                                                  | statisch erkennbare Barrieren bei Semantik, Namen, Labels, Rollen und Tastaturereignissen                                                           | jeder CI-Lauf im Job `lint`                                              |
| A11Y-End-to-End                   | Playwright + Axe (`apps/e2e/tests/12-accessibility.spec.ts`)                                                 | ausgewählte öffentliche und authentifizierte Kernseiten gegen WCAG-A/AA-Tags, Dark Mode, 320-Pixel-Reflow, Skip-Link und mobile Navigation          | CI-Job `e2e-paranoid`; lokal gezielt mit `pnpm a11y:e2e`                 |
| Manuelle Abnahme                  | Verantwortlicher Entwickler                                                                                  | Bedien-/Sichtprüfung neuer bzw. geänderter Oberflächen vor Freigabe                                                                                 | je Release                                                               |

Die Anzahl erfolgreicher Testfälle ist kein dauerhafter Dokumentationswert und
keine aktuelle Freigabegarantie. Ein belastbarer Stand muss aus einem
reproduzierbaren vollständigen CI-Lauf für einen benannten Commit samt
Testreport abgeleitet werden. DB-gebundene Tests laufen im Job `db` gegen eine
echte Postgres-Instanz, die übrigen Pakete im Job `unit-tests`.
Plattformabhängige Evidence-Tests dürfen lokal nur mit ausgewiesenem
Skip-Grund fehlen; in CI ist die erforderliche OpenSSL-Unterstützung ein Gate.

PostgreSQL-Suiten außerhalb von `packages/db` heißen `*-db.test.ts(x)`. Der
Job `db` findet sie je Paket per Glob (`pnpm --filter <paket> run test:db`
mit `vitest.db.config.ts`) und schaltet alle mit `DB_TESTS=1` ein; die
Unit-Läufe (`test`) schließen dieselben Dateien aus. Eine Suite beginnt mit
`dbSuite('Name', () => { … })` aus `@taxtronik/db/testing/db-suite`. Der Helfer
überspringt sie ohne den Schalter, verlangt eine lokale Datenbank und lässt sie
mit `CI=true` scheitern, statt sie still zu überspringen.
`scripts/tests/db-suites-ci.test.mjs` listet im Job `quality` alle gefundenen
Suiten und prüft je Datei Wache, ausführenden Schritt und archiviertes
Protokoll.

Jeder Testprozess arbeitet auf einer eigenen Kopie der migrierten Datenbank
(`packages/db/src/testing/prozess-datenbanken.ts`), auch in `packages/db`.
Suiten verschiedener Prozesse laufen gleichzeitig und sehen einander nicht. Im
selben Prozess folgen sie aufeinander und teilen sich die Kopie; jede Suite legt
deshalb weiter ihre eigene Kanzlei an. Rollen und Sichten wie `pg_stat_activity`
gelten für den ganzen Server: Abfragen darauf auf die eigene Verbindung oder
Datenbank eingrenzen und Dienstrollen nur unter `mitRollensperre` ändern
(`packages/db/src/testing/rollensperre.ts`). `DB_TEST_WORKERS` setzt die Zahl der Prozesse, in der CI
vier. Mit `DB_TEST_WORKERS=1` entfällt die Kopie, und die Suiten laufen
nacheinander auf der angegebenen Datenbank. Das ist neben `pnpm dev` nötig, denn
eine Datenbank mit offenen Verbindungen lässt sich nicht kopieren:

```bash
DB_TESTS=1 DB_TEST_WORKERS=1 pnpm --filter @taxtronik/web run test:db <datei>
```

Vor dem Löschen einer Kopie prüft der Aufbau darin die Audit-Ketten wie
`pnpm verify:chain`; eine gebrochene Kette lässt den Lauf scheitern.

Vier Gruppen von DB-Tests prüfen nicht einzelne Funktionen, sondern den ganzen
Bestand:

- **Zugriffsfälle** (`apps/web/src/__tests__/zugriffsfaelle/`): jede Server Action
  mit Mandantenbezug, aufgerufen als nicht zuständige Person für einen vertraulichen
  Mandanten. Erwartet werden Ablehnung, kein Schreibzugriff und kein Audit-Eintrag,
  auch wenn in der Anfrage die Mandanten-ID fehlt.
  Der Aufbau steht in `pruefe.ts`;
  `mandantenzugriff-authz.test.ts` verlangt für jede solche Action einen Fall.
- **Schutzklassen** (`packages/db/src/__tests__/schutzklassen.test.ts`): Rechte je
  Tabelle und Person gegen `packages/db/src/testing/schutzklassen.ts`. Eine neue
  Tabelle braucht dort eine Klasse. `ABWEICHUNGEN` nennt, wo die Datenbank mehr
  erlaubt als vorgesehen; die Liste wird nur kürzer. `NUR_MIT_EINZELRECHT` nennt,
  was die Datenbank an ein Einzelrecht (`staff_permission`) bindet. Gemessen wird am
  vertraulichen Mandanten und, für mandantengebundene Tabellen, am nicht
  vertraulichen in beiden Zugriffsmodi (`ACCESS-CLIENT-MODE-001`). Hängt das Ziel am
  Inhalt der Zeile, etwa ohne Mandant, steht der Fall in `SONDERZEILEN`.
- **Festschreibung** (`festschreibung-spalten.test.ts`): Welche Spalten eines
  festgeschriebenen Vorgangs lassen sich noch ändern? Jede Tabelle mit einem
  sperrenden UPDATE-Trigger braucht einen Fall in `festschreibungsfaelle.ts` oder
  einen Grund, warum nicht. Die Trigger nennen über `app.festschreibung_abweichungen`,
  was änderbar bleibt; eine neue Spalte ist deshalb ohne Eintrag fest. Füllt eine
  Migration sie per UPDATE auch auf festgeschriebenen Zeilen, braucht sie
  `DISABLE TRIGGER` in derselben Transaktion. `festschreibung-regeln.test.ts` prüft
  die Spaltennamen in allen Triggerfunktionen.
- **Regelgleichstand** (`regelgleichstand-db.test.ts`, `outbox-hint-db.test.ts`,
  `fibu-mandat-gleichstand-db.test.ts`): Regeln, die in TypeScript und SQL stehen,
  beurteilen dieselben Fälle.

Schutzklassen und Festschreibung legen in einer Transaktion je Tabelle erfundene
Zeilen für drei Mandanten an (`packages/db/src/testing/probewelt.ts`) und rollen
alles zurück.

Negativtests gegen Datenbankregeln (Trigger, CHECK, RLS, Rechte) prüfen nur,
was die Datenbank liefert. Prisma hängt an seine Fehlermeldung einen
Codeausschnitt der aufrufenden Stelle (Pfad, vorangehende Zeilen, Aufruf); ein
`rejects.toThrow(/Muster/)`, `toThrowError` oder ein Abgleich auf `e.message`
bzw. `String(e)` besteht deshalb auch, wenn das Muster nur in diesem
Ausschnitt steht und die Datenbank aus einem anderen Grund – oder gar nicht
wegen der geprüften Regel – abgewiesen hat. DB-Suiten (`packages/db`,
`*-db.test.ts(x)`, Live-Tests) nutzen deshalb
`@taxtronik/db/testing/db-fehler`: `dbAbgewiesen(aufruf, erwartung)` prüft
SQLSTATE, Meldung der Datenbank, Namen der Bedingung und Prisma-Code (z. B.
P2025 für eine unter RLS unsichtbare Zeile), `anwendungAbgewiesen` einen Fehler
der Anwendung und weist dabei Datenbank- und Prisma-Fehler zurück;
`erwarteDbFehler`/`erwarteAnwendungsfehler` prüfen bereits gefangene Fehler
(`Promise.allSettled`). Braucht ein Test den Fehler selbst – etwa für die
Einordnung der Anwendung (`databaseErrorInfo(…).kind`) oder weil eine Aktion
die Ablehnung in einen festen Text übersetzt und der Test den übersetzten
Fehler über einen Spion an der Einordnung festhält –, prüft er ihn ebenfalls
mit `erwarteDbFehler`, nie über `meta.driverAdapterError` oder die Meldung. `packages/db/src/__tests__/db-fehler.test.ts` belegt
die Falle und die Helfer gegen PostgreSQL. Der Guard
`apps/web/src/__tests__/db-fehlerabgleich.test.ts` liest alle DB-Suiten als
TypeScript-AST und verbietet jeden anderen Abgleich gegen abgewiesene Aufrufe
sowie nicht abgewartete Helfer; Ausnahmen stehen begründet in seiner
Allowlist, ein Eintrag ohne Treffer bricht den Guard. Ein Negativtest einer
Schutzregel gilt erst als belegt, wenn er bei gebrochener Regel (Mutation in
der Datenbank) scheitert; eine CHECK-Bedingung, der ein Trigger vorgeschaltet
ist, und eine `WITH CHECK`-Policy (Prisma prüft mit `RETURNING` auch die
SELECT-Policy) brauchen dafür einen eigenen Test ohne Trigger bzw. ohne
`RETURNING`.

Pakete lesen ihre Konfiguration beim ersten Zugriff, nicht beim Import:
`@taxtronik/storage` (Object-Store und ClamAV, `src/config.ts`) sowie die
Risk-Layer- und ELSTER-Clients. Ihre Unit-Tests brauchen deshalb keine
Minimal-ENV; `packages/storage/src/__tests__/lazy-config.test.ts` prüft, dass
der Import keine ENV liest und der erste Zugriff mit denselben Fehlern wie die
Boot-Validierung scheitert. Worker-Module lesen `env` über
`apps/worker/src/env.ts` mit dem Typ des ENV-Profils „worker“ (`WorkerEnv`):
Felder anderer Prozesse lehnt schon der Typecheck ab, und ESLint verbietet im
Worker `env` aus `@taxtronik/config`.

Oberflächen prüfen Render- und Verhaltenstests, nicht ihr Quelltext (B-08).
Statisches Markup prüft `renderToStaticMarkup` in der Node-Umgebung; Zustände,
Interaktion und Effekte prüfen Tests mit jsdom und Testing Library
(`@testing-library/react`, `@testing-library/dom`; keine jest-dom-Matcher).
jsdom gilt nur für Testdateien mit dem Kopfkommentar
`// @vitest-environment jsdom`; die übrigen Web-Tests bleiben in Node und
laden weder jsdom noch Testing Library. `src/__tests__/dom-setup.ts` räumt in
jsdom-Dateien nach jedem Test den gerenderten Baum ab. Server Components mit
Datenbank- oder Sitzungsbedarf rendern die Tests mit `vi.mock`-Doubles und
prüfen die abgesetzten Abfragen als Aufrufargumente. Quelltext lesen nur noch
Architektur-Guards (Import- und Schichtgrenzen, Allowlists, Struktur-Ratchets,
Workflow- und Dockerfile-Guards) sowie Stylesheet-Verträge, deren Kaskade
(Tailwind-`@apply`, `@layer`, Container-Queries) jsdom nicht auswertet; diese
parsen das CSS mit PostCSS.

Komplexität über 20 ist je Funktion ein Lint-Fehler (B-09). Die Regel
`taxtronik/complexity` (`scripts/eslint/complexity-baseline.mjs`) zählt wie die
ESLint-Kernregel `complexity` und vergleicht jeden Treffer mit
`eslint-complexity-baseline.json`: je Datei und Funktion der erlaubte Wert.
Der Funktionsbezeichner ist unabhängig von Zeilennummern (Pfad aus Klasse,
Funktion, Variable, Eigenschaft, Aufrufer oder JSX-Attribut; gleichnamige
Geschwister mit `#2`). Eine neue Funktion über der Grenze und eine
verschlimmerte Altlast brechen `pnpm lint` und damit den Job `lint`;
Verbesserungen nicht. `pnpm lint:prune-complexity` senkt die Einträge auf den
Ist-Stand und entfernt erledigte, ohne neue aufzunehmen;
`pnpm lint:complexity-baseline` übernimmt den gesamten Ist-Stand und ist nur
für eine bewusste, im Review begründete Ausnahme gedacht. Beide starten einen
eigenen ESLint-Lauf nur für diese Regel; im Job `lint` bleibt es bei einem
ESLint-Lauf. `pnpm guard:complexity` (Teil von `pnpm lint`) prüft Regel,
Bezeichner, Baseline-Datei und Konfiguration
(`scripts/tests/complexity-baseline.test.mjs`). Wird eine anonyme Funktion vor
eine gleichnamige Geschwisterfunktion eingefügt, verschieben sich die
Ordnungszahlen; die Meldung nennt dann den neuen Bezeichner.

Die A11Y-Gates und ihre Grenzen sind in der
[Ist-/Gap-Dokumentation zur Barrierefreiheit](../assurance/barrierefreiheit.md)
beschrieben. Insbesondere ersetzt ein bestandener Axe-Lauf keine manuelle
Tastatur-, Screenreader-, Reflow-, Kontrast- und Reduced-Motion-Prüfung.

### Alte und neue Policies vergleichen

Wird eine Policy enger, liefert eine Abfrage weniger Zeilen und meldet keinen
Fehler. `DB_SICHTEN=vergleich` zeigt, welche Abläufe das trifft: Die DB-Suiten aller
fünf Pakete laufen unverändert mit den alten Policies, und jede Anweisung der Rolle
`taxtronik_app` läuft zusätzlich unter SAVEPOINT mit den neuen. Der Test erhält das
alte Ergebnis, Unterschiede stehen im Bericht.

```bash
export DB_SICHTEN=vergleich DB_STAND_NEU=/pfad/neue-policies.sql DB_SICHTEN_BERICHT=/pfad/bericht
pnpm --filter @taxtronik/web run test:db
pnpm --filter @taxtronik/db sichten:auswerten /pfad/bericht [ausnahmen.json]
```

| Variable                       | Bedeutung                                                                                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_SICHTEN`                   | `vergleich` beobachtet; `alt` und `neu` lassen die Suiten nur mit diesem Stand laufen                                                                                                               |
| `DB_STAND_ALT`, `DB_STAND_NEU` | Datenbank (`postgresql://…`), SQL-Datei auf der migrierten Datenbank oder Verzeichnis mit kanonischen Quellen (`packages/db/prisma/sql` eines anderen Commits); ohne Angabe die migrierte Datenbank |
| `DB_SICHTEN_BERICHT`           | Ordner der Meldungen, je Paket ein eigener                                                                                                                                                          |

Umgeschaltet wird nur per DDL in den Kopien der Testprozesse
(`packages/db/src/testing/sichten/`). Produktcode, Migrationen und kanonische Quellen
kennen den Schalter nicht; das prüft `scripts/tests/db-suites-ci.test.mjs`.

Die Auswertung endet mit 1, solange ein Unterschied offen ist:

- `SYSTEM` und die Leitung (`ADMIN`, `PARTNER`) dürfen nichts verlieren, und niemand
  darf mehr sehen als vorher. Dafür gibt es keine Ausnahme.
- Alles andere ist `ungeklärt`, bis `ausnahmen.json` den Fingerabdruck der Anweisung
  mit Grund als `gewollt` oder `wortlaut` nennt (die Anwendung weist danach selbst ab,
  nur die Meldung ändert sich). Ein Eintrag ohne Unterschied ist ebenfalls ein Fehler.
- `Nie mit verborgenen Zeilen gelaufen` nennt Tabellen und zählt Anweisungen, bei
  denen es für den Akteur nichts zu verbergen gab. „Kein Unterschied“ belegt dort nichts.

Der Vergleich sieht nicht alles. Er beurteilt eine Anweisung nach der anderen; was die
Anwendung mit weniger Zeilen danach anders macht, zeigt erst ein Lauf mit
`DB_SICHTEN=neu`. Trigger, Tabellenrechte und der RLS-Schalter einer Tabelle werden
nicht umgeschaltet, sondern im Bericht genannt. Anweisungen ohne Kanzleikontext und mit
Sitzungssperren laufen einmal. Die Suiten in `AUSGENOMMEN` (`sichten/lauf.ts`) prüfen
Pläne oder Policies selbst und laufen ohne Beobachter.

`DB_SICHTEN=alt` nimmt neue Policies in den Testkopien zurück. Damit belegen die
Zugriffsfälle, dass die Anwendung auch ohne sie abweist:

```bash
DB_SICHTEN=alt DB_STAND_ALT=/pfad/vorheriger-commit/packages/db/prisma/sql \
  pnpm --filter @taxtronik/web run test:db src/__tests__/zugriffsfaelle
```

Ob eine Policy an echten Daten jemandem etwas wegnimmt, zeigt in der Installation
`pnpm verify:client-access`
([Day-2 Operations](../operations/day-2-operations.md#zugriff-je-person-prüfen)).

## 2. Zielabdeckung und belegter Ist-Stand

Für die Module des Prüfungs-Scopes (siehe
[Gap-Analyse, Abschnitt 2](../compliance/idw-ps880-pruefungsbereitschaft.md))
gilt folgende Zielabdeckung. Die Tabelle ist ein **Freigabe-Soll**, keine
pauschale Behauptung, jede einzelne Exportfunktion sei bereits direkt
Action-level getestet:

| Modul                 | Mindestabdeckung                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fakturierung          | jede Server-Action (Anlage, Änderung, Statusübergänge, Storno), Rechnungsnummern-Vergabe inkl. Eindeutigkeit/Lückenverhalten, Festschreibungs-Schutz (Negativtest: Änderung nach Versand), XRechnung-/ZUGFeRD-Erzeugung gegen Erwartungswerte, GoBD-Archivierungsfluss                                                                              |
| Dokumentenarchiv      | Upload-Validierungen (Größe, Magic-Bytes), Virenscan-Verhalten inkl. Fehlerpfad (infiziert/Scanner down = fail-closed), Schutzstufen/Retention-Zuordnung, Freigabe-Erzwingung serverseitig, Download-/Preview-Autorisierung (IDOR-Negativtests)                                                                                                     |
| Audit-Protokollierung | Hash-Chain-Mechanik (Verkettung, Bruch-Erkennung), Versiegelung inkl. TSA-Fehlerpfad, Archiv-Rotation, Verify-Ergebnis-Persistenz                                                                                                                                                                                                                   |
| Zugriffsschutz        | Login-Flows beidseitig (Passwort/TOTP, optionaler FIDO2-Hardware-only-Modus, Magic-Link inkl. Einmaligkeit/Ablauf/Replay), WebAuthn-Policy samt direkter vollständiger Attestation/AAGUID-Allowlist/FIDO-MDS-Fail-close und kein Software-Fallback, Modus-/Session-Revision, hierarchisches Recovery, Rollen-Guards, Lockout, Credential-/Daten-RLS |
| Backup/Restore        | Roundtrip mit Integritäts-Assertions (CI je Lauf), Restore-Drill-Logik, Hash-Verifikation des Backup-Objekts                                                                                                                                                                                                                                        |

Für eine **formale PS-880-Scope-Freigabe** müssen die zugehörigen Tests
vorliegen; Fehlerbehebungen erfordern einen Regressionstest (siehe
[Entwicklungsverfahren, Abschnitt 6](entwicklungsverfahren.md)). Ein
Produktrelease kann technisch auch Funktionen außerhalb dieses formalen
Nachweisumfangs enthalten. Solange die hier genannten Lücken bestehen, darf es
aber nicht als vollständig nach diesem Scope abgedeckt dargestellt werden.

Der belegte Ist-Stand wird aus den tatsächlich ausgeführten CI-Testdateien und
Artefakten abgeleitet, nicht aus der Soll-Tabelle. Insbesondere sind bei der
Fakturierung Nummernvergabe, Statusmatrix, Festschreibungs-Trigger,
Archivierung, USt-/E-Rechnungs-Generatoren und Storno-Hilfslogik automatisiert
belegt. Für `markPaidAction`, den vollständigen orchestrierten
`cancelInvoiceAction`-Korrekturfluss und `uploadExternalInvoiceAction` besteht
derzeit kein eigener Action-Level-Test. Die bereits existierende Version
`v0.2.1` ist deshalb kein Beleg einer vollständigen PS-880-Scope-Testfreigabe.
Die Lücke darf in einem Prüfbericht nicht als abgedeckt ausgewiesen werden und
ist vor einer entsprechenden formalen Freigabe durch direkte Tests zu
schließen.

Für den optionalen Hardware-only-Zugang belegen
`apps/web/src/server/auth/__tests__/webauthn.test.ts` die Challenge-, RP-,
Origin-, User-Verification-, Geräte-/Backup- und Transportpolicy, direkte
vollständige `packed`-Attestation, AAGUID-Allowlist und FIDO MDS `strict` samt
selbst verifiziertem Gesamt-BLOB, enger Signer-/Intermediate-Bindung,
positiver Zertifizierungsstatus-Policy, `sunsetDate`, attestierter Firmware-
Version und deren Metadata-Mindestwerten sowie Fail-close bei fehlenden,
widerrufenen, veralteten oder nicht vertrauenswürdigen Metadaten. Der Test
umfasst auch die verpflichtende Zertifikat-AAGUID, Registration-/x5c-/BLOB-
Größenlimits, Abbruch der Registration-Verifikation, Modellisolation, die
höchstens eine Stunde alte letzte MDS-Prüfung, das explizite Sperren ohne
gespeicherten Snapshot, Hardware-Vorgänge ohne jeden MDS-Abruf, die zentrale
Serienübernahme vor der lokalen Modellfilterung und die exakte Bindung an
BLOB-Serie, Policy-Revision und Policy-Hash. Den Abruf und die Prüfung des
signierten BLOBs (Streaming-Limit, Signer-/Intermediate-Bindung,
Kettenlänge, 30-Sekunden-Abbruch bis in Signatur- und CRL-Prüfung, Serie,
`nextUpdate`) belegen die Worker-Tests `fido-mds-verify.test.ts` und
`fido-mds-refresh.test.ts`; `packages/db/src/__tests__/fido-mds-snapshot.test.ts`
prüft gegen PostgreSQL die monotone Ablage im Anker, die unveränderte
App-Policy, das Abweisen eines älteren BLOBs, die Snapshot-Constraints, die
Allowlist-gefilterte Leseabfrage, das Verwerfen eines Snapshots nach einer
Serienübernahme durch eine ältere App-Replica und die fehlenden Rechte der
App-Rolle. Getestet werden außerdem DB-only-Startup ohne MDS-Abruf, globale
Deaktivierung durch eine leere Allowlist sowie Rolling Deployments: höhere
Revisionen verdrängen alte Replicas, gleiche Revisionen mit anderem Hash und
niedrigere Revisionen werden abgewiesen. Der
direkte `simplewebauthn-crl-hardening.test.ts` belegt Abbruchweitergabe,
URL- und Größengrenzen, Chain-before-fetch, kritische CA-BasicConstraints,
`keyCertSign`, `cRLSign` und Pfadlänge sowie Fail-close bei Netzwerk-, HTTP-,
Parse-, Signatur-, Issuer-, AKI- und Freshness-Fehlern. Er prüft außerdem
gemischte RSA-Hashalgorithmen von Issuer-Zertifikat und CRL sowie die
fail-closed Ablehnung mehrerer/partitionierter Distribution Points,
Reason-/Issuer-Scope, Zertifikat-seitiger Freshest-CRL-Verweise sowie
Delta-/IDP-/Freshest- und unbekannter kritischer CRL-Extensions; seit T-02
gegen den Repository-Code `@taxtronik/crypto/certificate-path`, dessen
Kettenfälle `packages/crypto/src/__tests__/certificate-path.test.ts` mit echten
Zertifikaten belegt. `webauthn-attestation.test.ts` prüft die
Attestationskette (Statement-Wurzel, Selbstbezug, Sperrung, Abruffehler,
Zeitlimit) und die AAGUID-Bindung mit echten Zertifikaten;
`webauthn-library-contract.test.ts` und `fido-mds-library-contract.test.ts`
belegen gegen das ungepatchte SimpleWebAuthn 13.3.3, dass die Bibliothek ohne
Wurzelzertifikate keinen Netzzugriff ausführt, warum die eigene Kettenprüfung
verbindlich ist und dass die gepinnten MDS-Wurzeln der Bibliotheksvoreinstellung
entsprechen. Der Supply-Chain-Guard bindet die exakte Paketversion und die
zentralen Semantikmarker der eigenen Prüfung.
`webauthn-browser-error.test.ts` belegt die Abbrucherkennung auch für den von
SimpleWebAuthn umschlossenen Browserfehler; der Ops-Test prüft, dass die
AAGUID-Allowlist im produktiven Compose-Stack an den App- und den
Worker-Container weitergereicht wird.
`packages/config/src/__tests__/env-webauthn.test.ts` belegt fehlende oder leere
Allowlist als `[]`, UUID-Normalisierung, Deduplizierung, Parsergrenzen sowie die
positive Ganzzahl-Policy für `WEBAUTHN_HARDWARE_POLICY_REVISION`.
`packages/db/src/__tests__/staff-webauthn-migration.test.ts` und
`staff-webauthn-rls.test.ts` die Tenantgrenze, Least Privilege sowie die
race-sichere Mindestzahl von zwei Schlüsseln. Die Tests prüfen außerdem
Singleton-/Positivitätsconstraints, den vollständigen Tabellenrechteentzug der
App-Rolle sowie den eng gewährten Exact-State-Share-Lock für BLOB-Serie,
Policy-Revision und Policy-Hash; ein paralleler MDS-Refresh wartet bis zum
WebAuthn-Commit, die Lock-Reihenfolge bleibt `MDS -> Staff` und ein
abweichender Stand wird abgewiesen. Dieselben DB-Tests decken den
Recovery-Rollenboden und den authRevision-gebundenen Widerruf auch ruhender
Hardware-Credentials bei Passwort-/TOTP-Sicherheitsresets ab.
`staff-auth-state.test.ts`, der
Login-Enrollment-Test und die Staff-Action-Tests prüfen Software-Fallback-
Sperre, Modus-/Session-Revision, Recovery-Hierarchie, Audit und
Session-Widerruf. Der Admin-Action-Test prüft zusätzlich aktuelles Passwort plus
frisch konsumierten TOTP ohne Backup-Code-Fallback, den eigenen Schlüssel eines
Hardware-only-Akteurs, die Challenge-Bindung an Actor, Ziel und Auth-Revision
sowie Rollback bei geänderter Actor-Revision und den fehlenden vorgelagerten
Redis-Logout bei DB-Rollback. Die Action-Tests prüfen zusätzlich, dass eine
eigene Passwortänderung aktive Hardware-Vorabregistrierungen widerruft und
dass Staff-Akteure keine ADMIN-Rolle beziehungsweise nur aktive ADMIN eine
PARTNER-Rolle entziehen können. Der Owner-CLI-Test belegt die exklusive
`O_EXCL`-/No-follow-Credential-Ausgabe ohne Klartext auf Terminal oder in Logs,
gezieltes Partial-Cleanup, POSIX-`0600`, Datei- und Elternverzeichnis-`fsync`
vor dem Commit sowie den Rollback bei Ausgabefehlern. Ein Fehler erst beim
Datenbank-Commit darf entsprechend der dokumentierten Grenze eine sicher
geschriebene, aber unwirksame Datei hinterlassen. Diese automatisierten Tests
ersetzen keine reale Browser-/Schlüsselmatrix. Die Attestation belegt eine
freigegebene Modellfamilie; sie beweist weder eine individuelle Geräteinstanz
noch, dass zwei Credentials von zwei verschiedenen physischen Geräten stammen.

## 3. Testumgebungen

Der CI-Job `e2e-paranoid` entdeckt die vollständige Playwright-Suite ohne
manuell gepflegte Dateiliste. `pnpm guard:paranoid-e2e` prüft den unbeschränkten
CI-Aufruf und gleicht die Testdateien rekursiv mit der tatsächlichen
Playwright-Testerkennung ab; einschränkende Filter sowie Fokus-/Skip-Marker
werden abgewiesen. Ebenso abgewiesen wird `isVisible`/`isHidden` mit der Option
`timeout`: Playwright ignoriert sie, die Prüfung wartet nicht und trifft hinter
gestreamten Seiten (`loading.tsx`) oft nur das Skelett. Erwartete Elemente
prüfen die Specs mit `expect(locator).toBeVisible()`; echte Verzweigungen
warten zuerst auf einen Seitenanker oder nutzen `becomesVisible()` aus
`apps/e2e/tests/helpers/visibility.ts`. Der Guard samt Regressionstests läuft
unmittelbar nach der CI-Installation und lokal in `pnpm lint`, auch unter
Windows. Dieser Check startet keine Browser oder Dienste und ist kein Nachweis
bestandener E2E-Tests.

| Umgebung            | Beschreibung                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI (maßgeblich)     | Forgejo-Runner; je Lauf frische Postgres-18-Instanz (Service-Container), im Workflow definierte ENV und Installation mit `--frozen-lockfile`. Runner-Host, Kernel und Ressourcen sind nicht allein aus `ci.yml` eingefroren und müssen im Release-Evidence-Satz ergänzt werden.                                                                           |
| Lokal               | funktional vergleichbarer Docker-Compose-Stack (`./scripts/setup.sh`) mit Demo-Stammdaten aus `packages/db/seeds/dev.ts`. Image-Varianten, Host-OS, Ports, Ressourcen und optionale Dienste können von CI/Produktion abweichen; lokale Ergebnisse sind deshalb kein Ersatz für den maßgeblichen Release-Lauf.                                             |
| Prüf-/Abnahmesystem | wird für den konkreten Auftrag aus einem Release-Tag samt beiden Image-Digests bereitgestellt. Hardware, OS/Kernel, Compose-/DB-Versionen, Seed-Hash, Datenvolumen, Fälle und Erwartungswerte werden in der auszufüllenden [Prüfumgebung](../assurance/pruefumgebung.md) festgehalten; README und Release-Runbook allein enthalten diese Ist-Daten nicht. |

Unter Windows die Node-Version aus `.nvmrc` verwenden. Ältere 24er-Versionen mit
libuv 1.51 (gemessen an 24.15.0) stürzen bei vielen PostgreSQL-Verbindungen
gelegentlich ohne Ausgabe ab; Vitest meldet dann „Worker exited unexpectedly“,
und eine von der Suite angelegte Datenbank bleibt stehen. Die Konfigurationen der
DB-Suiten warnen vor einer betroffenen Version.

## 4. Testnachweise (Dokumentation der Durchführung)

Nachvollziehbarkeit je Lauf/Release (erwartetes vs. erzieltes Ergebnis,
Vollständigkeit, Abweichungen):

1. **CI-Artefakte je Lauf:** die Jobs `unit-tests`, `ops`, `db` und `restore` laden
   ihre vollständigen Testprotokolle als Artefakte hoch
   (`testbericht-unit`, `testbericht-ops`, `testbericht-db`,
   `testbericht-restore`); die E2E-Jobs archivieren Playwright-Reports. Ein
   Testprotokoll weist je Testdatei und Testfall Bestehen/Fehlschlag aus. Die
   Workflows fordern eine Aufbewahrung von 90 Tagen an; eine kürzere
   Instanzrichtlinie kann diese Frist begrenzen.
2. **Job-Logs:** alle übrigen Schritte (Upgrade-Pfad, Drift-Check, Builds)
   sind über die persistierten CI-Logs des jeweiligen Laufs nachvollziehbar.
3. **Release-Bezug:** maßgeblich für ein Release ist der CI-Lauf des
   getaggten Commits (Tag → Commit → Lauf → Artefakte ist eine eindeutige
   Kette; die Programmidentität der ausgelieferten Images ist über
   Image-Digest und `GIT_SHA` an denselben Commit gebunden).
4. **Abweichungen:** ein roter Lauf blockiert die Freigabe; nach einem Fix
   entsteht ein neuer vollständiger Lauf (kein partielles „Nachtesten" am
   Gate vorbei). Erkannte Fehler und ihre Wiederholungstests sind über
   Commit (Regressionstest) + CHANGELOG nachvollziehbar.
5. **Release-Evidence:** Für einen Prüf-Release werden relevante Logs,
   Reports, SBOMs, Scan-Ergebnisse und Manifeste heruntergeladen, gehasht und
   mit Freigabe und Abweichungen in der
   [Release-Evidence-Matrix](../assurance/ps880-release-evidence.md) gebunden.
   Erst diese tatsächlich befüllte und nach vereinbarter Frist extern gegen
   Änderung geschützte Ablage ist der langfristige Prüfnachweis; die Vorlage
   oder ein flüchtiges CI-Artefakt allein ist es nicht.

## 5. Grenzen und bewusste Entscheidungen

- **Kein Coverage-Prozentziel:** Maßstab ist die funktionale Abdeckung je
  Scope-Modul (Abschnitt 2) plus verpflichtende Negativ- und
  Regressionstests — ein Zeilenprozentwert erzeugt Scheinsicherheit.
- **E2E in einem Job:** `e2e-paranoid` führt die vollständige Playwright-Suite
  aus, einschließlich der Smoke-Specs, als breite Release-Regression
  (Auth/RBAC, Tenant-Isolation, Compliance, Differential, Concurrency,
  Upload-Fuzz). Ein separater Smoke-Job mit eigenem `next build` entfällt; die
  DB-Jobs laufen parallel dazu. Fachliche Detailtiefe liegt zusätzlich in
  Unit-/Integrationstests, wo Fehlerursachen präzise lokalisierbar sind.
- **Lasttests:** bisher nicht etabliert. Ob und in welchem Umfang sie für den
  konkreten Prüfungsauftrag und das zugesagte Mengengerüst erforderlich sind,
  ist risikobasiert mit dem Prüfer festzulegen; bis dahin bleiben
  Performancegrenzen unbestätigt.

## 6. Barrierefreiheitsprüfung

Zielniveau der Weboberflächen ist WCAG 2.2 AA. Das Ziel ist keine pauschale
Konformitätsbehauptung. Automatisierte Prüfungen bestehen aus drei Schichten:

1. `eslint-plugin-jsx-a11y` verhindert neue statisch erkennbare Muster im
   normalen Lint-Gate;
2. Vitest-Regressionstests sichern gemeinsame Shell-, Dialog-, Such-,
   Formular-, Editor- und Kontrastverträge;
3. Axe läuft mit Playwright auf einem repräsentativen Satz öffentlicher und
   authentifizierter Seiten und hängt Befunde an den Testbericht.

Für die Abnahme müssen zusätzlich die geänderten und risikobehafteten
Bedienwege mit Tastatur und der festgelegten Screenreader-/Browser-Matrix
geprüft werden. Dabei sind Light/Dark Mode, Forced Colors, Reduced Motion,
200-/400-Prozent-Zoom, 320-CSS-Pixel-Reflow, dynamische Statusmeldungen und
Whitelabel-Farben einzubeziehen. Die konkrete Durchführung wird je Release
protokolliert; diese Verfahrensbeschreibung allein ist kein Nachweis eines
erfolgreichen Tests. Vollständiger Ist-Stand, Routenscope und bekannte Grenzen
stehen in der
[Barrierefreiheitsdokumentation](../assurance/barrierefreiheit.md).
