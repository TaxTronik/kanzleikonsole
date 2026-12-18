# E21: Name der Instanz statt „Kanzlei“ (erster Pull-Request)

Stand: 18. Dezember 2026. Geprüfter Stand: `main` `aaa4a5e6`, Branch
`claude/optimistic-tharp-f44adf`. Ungeprüfter Entwurf; keine fachliche Freigabe, kein
`approved`, `reviewer`, `reviewed_at` oder `reviewed_content_hash`.

## Auftrag und Herkunft

- **E21 / D-53:** Rey hat am 18.12.2026 entschieden, dass die Bezeichnung der betreuenden Stelle
  je Instanz passt („das sieht viel persönlicher aus“), fibu-Bericht
  [`docs/reviews/2026-12-16-fibu-dienst.md`](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md#entscheidungen-18-dezember-2026),
  D-53: „wird die Produktfunktion ‚Begriff ‚Kanzlei‘ je Instanz einstellbar‘, ohne Bezug zu einem
  Nutzer. Umsetzung später; Zuständigkeit jetzt Technik.“ Präzisierung vom selben Tag (über die
  Koordination): „es sollte einfach der Mandantenname kommen“, also kein frei wählbarer Begriff.
- Der Konsole-Bericht [2026-12-17-fibu-abschluss.md](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026)
  führt E21 nicht als eigenen Punkt; die Entscheidung steht nur im fibu-Bericht.
- Fachkatalog: neue Produktregel `TENANT-DISPLAY-NAME-001` (Entwurf), Nachtrag in
  `MAIL-OUTBOX-001`. Andere Regeln zu Texten, E-Mails, Portal oder Benachrichtigungen
  (`DSGVO-CONSENT-SNAPSHOT-001`, `POA-SIGNING-SNAPSHOT-001`, `GWG-SELF-ONBOARDING-001`,
  `TAX-NOTICE-DECISION-001`, `CLIENT-FEEDBACK-001`, `INV-PORTAL-SHARING-001`,
  `REQ-LIFECYCLE-001`) gelesen; ihr Verhalten ändert sich nicht. Versionierte Hinweisfassungen
  mit eigenem Nachweis sind deshalb bewusst nicht angefasst (siehe (b)).

## Auslegung „Mandantenname“

Gelesen als Name des **Tenants** der Instanz (`tenant.name`), nicht als Name eines Mandanten.
Hinweise, die das stützen:

- `packages/db/seeds/provision.ts` verlangt `TENANT_NAME` als „Anzeigename der Kanzlei“; der Wert
  ist also schon heute als Name gegenüber Dritten gedacht.
- In jedem ersetzten Satz spricht der Text die Mandantin selbst an („Ihre Kanzlei hat
  geantwortet“); dort ihren eigenen Namen einzusetzen ergäbe keinen Sinn.
- Im Code heißt der Tenant „Mandant“ der Software (Mandantenfähigkeit), die Kunden heißen
  `client`.

Kein Hinweis spricht für einen Kundennamen. **Grenzfall, gemeldet:** Neben `tenant.name` gibt es
den frei pflegbaren Anzeigenamen des Brandings (`tenant_setting.branding.displayName`, Sidebar
beider Oberflächen). Ohne Eintrag fällt er auf `tenant.name` zurück; mit Eintrag können Sidebar
und Texte verschiedene Namen zeigen. `tenant.name` selbst ist in der Oberfläche nicht änderbar
(nur Einrichtung bzw. Datenbank). Die Anwenderdoku sagte bisher, der Anzeigename erscheine „in
E-Mails“; das stimmte schon vorher nicht und ist jetzt richtiggestellt (`erste-schritte.md`).
Entscheidung offen: Bleibt `tenant.name` die Quelle, oder soll der Branding-Name gelten bzw.
`tenant.name` in der Verwaltung pflegbar werden?

## Bestandsaufnahme

Grundlage: Zeilen mit „Kanzlei“ bzw. „anzlei“ (auch „Steuerkanzlei“, „Kanzleiperson“ und
Bezeichner wie `kanzleiName`) in `apps/web/src`, `apps/worker/src` und `packages/*/src`, ohne
Tests und Kommentarzeilen. Nach diesem PR verbleiben in `apps/web/src` 704 solcher Zeilen,
davon 380 im Staff-Bereich, 64 im Tax-CMS des Portals (`app/portal/(protected)/tcms`,
`components/tcms/portal`), 126 in `server/tcms` und `server/fibu` (überwiegend Bezeichner) und
20 in öffentlichen Mandantenseiten; die übrigen sind Bezeichner, Rollen und Kataloge.

**(a) Gattungswort für die betreuende Stelle, ersetzt in diesem PR**

- E-Mails an Mandantinnen: Ersatztexte und Standardvorlagen mit „Ihre Steuerkanzlei“ (Gruß),
  „Ihre Kanzlei“, „von Ihrer Kanzlei“, „die Kanzlei hat …“ (15 Standardvorlagen, Ersatztexte in
  `packages/mail` und `apps/web`), Hinweis-Mail der Mandantenpost.
- Portal: Startseite, Nachrichten (Liste, neu), Anforderungen (Liste, Detail, Antwortfeld),
  Dokumente, Rechnungen, Formulare (Liste, Ergänzung), Steuererklärungen, BWA, Rückmeldungen
  (Seite und Meldungen der Aktion), Stammdaten (Seite, Formular, steuerliche Stammdaten),
  Einstellungen (Seite und Meldung der Aktion), Personalfragebogen Arbeitgeber, Terminanfrage,
  Fehlerseite, Beschreibung im Kalender-Feed.
- Verwaltung: Hinweis „Für diese Anlässe hat Ihre Kanzlei keine eigene Vorlage“ in den
  E-Mail-Vorlagen.

**(a) Gattungswort, offen für den zweiten PR**

- Tax-CMS im Portal: `app/portal/(protected)/tcms/**` (Übersicht, Kontrollaufgabe, Ereignis,
  Aktionen), `components/tcms/portal/*` (u. a. „Die Kanzlei (Berufsträger) prüft …“),
  gemeinsame Status- und Zustandstexte in `components/tcms/portal/texte.ts`,
  `server/tcms/zustand.ts` und entsprechend `server/fibu/zustand.ts` (gelten für Staff und
  Portal).
- Öffentliche Mandantenseiten: GwG-Erfassung (`app/gwg-onboarding`, 10 Stellen, teils in der
  Nähe von Einwilligungs- und Hinweistexten), Vollmachtssignatur (`app/poa/sign`, Rückfall
  `'Ihre Kanzlei'` in `staff/(protected)/poa/sign-actions.ts`), Personalfragebogen
  Arbeitnehmer (`app/payroll/employee`), Prüf-Link-Seite (`app/audit-verify`).
- Staff-Bereich (380 Zeilen), Prüferansicht, PDFs, Texte des Workers (etwa „SMTP-Konfiguration
  der Kanzlei“ in Hinweisen an Mitarbeitende), Jahreswechsel-Text an Mandantinnen
  (`server/workflows/year-end-rollout.ts`), Liquiditätshinweis der BWA
  (`server/bwa/liquidity.ts`).

**(b) Feste Begriffe, bleiben**

- Rollen und Akteure: „Kanzleiperson“, Akteursart `KANZLEI` im Vertrag mit fibu und im Tax-CMS,
  `fibuKanzleiAktion`, `tcmsKanzleiSeite`, `taxoneKanzleiBasis` und weitere Bezeichner.
- Namen der System-Vorlagen in der Verwaltung, etwa „Termin geändert (Kanzlei)“.
- Versionierte Texte mit eigenem Nachweis: Datenschutzhinweise (`packages/db/src/privacy-notice.ts`
  setzt den Tenant-Namen schon selbst ein), Einwilligungskatalog („Postalische
  Kanzleiinformationen“), Vollmachtstext, Verfahrensdokumentation.
- Produktname „Kanzleikonsole“ (WebAuthn `rpName`), Fachkatalog, Berichte, Kommentare.
- `@taxone/ui` und `@taxone/core` (vendort): keine Stelle mit „Kanzlei“ in Oberflächentexten,
  nur Kommentare; kein Konflikt.

**(c) Grenzfälle, gemeldet**

- Branding-Anzeigename gegenüber `tenant.name` (oben).
- „Kanzleidokument“ (`app/portal/(protected)/inbox/[id]/page.tsx`, Ablehnungsgrund einer
  Anlage) und „Ihr Kanzleiteam“ (Tax-CMS): Zusammensetzungen; mit Namen umständlich, ohne
  Gattungswort ändert sich die Aussage. Unverändert.
- Autor-Rückfall „Kanzlei“ in der Mandantenpost (`server/inbox/queries.ts`), wenn der Name der
  Person fehlt; gemeinsam für Staff und Portal. Unverändert.
- Von der Kanzlei geänderte Vorlagen behalten „Kanzlei“; die Migration fasst sie nicht an.
- Rückfall „Kanzlei“ für eine Instanz, die keine Kanzlei ist (praktisch nur bei leerem Namen;
  `tenant.name` ist `NOT NULL` und die Einrichtung verlangt ihn).

## Umsetzung

- **Zentrale Quelle:** `packages/db/src/instanz-name.ts` (`instanzAnzeigename`,
  `leseInstanzNameTx`, Export `@taxtronik/db/instanz-name`). NFC, Leerraum und Zeilenumbrüche
  zu einem Leerzeichen, Steuer-, Bidi- und Nullbreite-Zeichen entfernt, höchstens 80
  Codepunkte mit „…“, Rückfall „Kanzlei“.
- **Web-App:** `server/settings/instanz-name.ts` liest über die Layout-Einstellungen
  (request-scoped; `tenant.name` liegt jetzt immer im 60-Sekunden-Branding-Cache,
  `layout-settings.ts`) bzw. in einer offenen Transaktion. Client-Komponenten bekommen den
  Namen als Prop, im Portal zusätzlich über `InstanzNameProvider`
  (`components/instanz-name.tsx`), etwa für die Fehlergrenze.
- **Mail:** `sendTemplateMail` liest Vorlage und Name im selben Systemkontext und setzt
  `{{tenant.name}}` (überschreibt einen Wert des Aufrufers), escapt ihn im Markdown-Teil;
  das n8n-Ereignis behält die Variablen des Aufrufers. Workflow-Mails setzen den Namen beim
  Rendern. Platzhalter in der Vorlagenverwaltung erklärt.
- **Migration** `20261218120000_instanzname_mail_vorlagen`: 17 bedingte `UPDATE` für 15
  Standardvorlagen, je Betreff bzw. Text nur bei genauer Übereinstimmung mit dem geseedeten
  Standard; idempotent.
- **Login-Mail:** Der Ersatztext (gilt für alle nach den Seed-Migrationen angelegten Tenants)
  grüßt jetzt wie die Standardvorlage mit dem Namen.
- Keine Anreicherung von Logs, Audit-Einträgen oder n8n-Ereignissen mit dem Namen.

## Checkliste

- [x] **Zentrale Funktion mit Rückfall, Bereinigung und Länge.** Nachweis:
      `apps/web/src/server/settings/__tests__/instanz-name.test.ts` (Rückfall bei
      null/leer/Leerraum/nur Steuerzeichen, Zeilenumbruch, Bidi, NFC, genau 80, Kürzung nach
      Codepunkten ohne getrennte Ersatzpaare, Leseweg über `tenant.name` statt Branding, Cache).
      Lokal unter Windows grün, Stand dieses Branches.
- [x] **Escape.** Mail: `packages/mail/src/__tests__/dispatch-instanzname.test.ts` (Markdown,
      HTML und Link im Namen werden im HTML-Teil nicht wirksam; Betreff Klartext, CR/LF entfernt
      die zentrale Funktion). React rendert Text; iCalendar escapt `buildIcs`.
- [x] **`{{tenant.name}}` in Vorlage, Ersatztext, Workflow-Mail; n8n unverändert.** Nachweis:
      `dispatch-instanzname.test.ts`, `apps/web/src/server/workflows/__tests__/execute-step.test.ts`.
- [x] **Migration stellt genau den alten Standard um, geänderte Fassungen bleiben, idempotent.**
      Nachweis: PostgreSQL 18 (Image wie CI) in einem Wegwerf-Container: 301 Migrationen davor,
      zwei Tenants mit je 17 geseedeten Vorlagen (15 mit „Kanzlei“); beim zweiten Tenant Text von
      „magic-link“ und Betreff von „request-staff-replied“ vorher geändert. Danach: erster Tenant
      ohne „Kanzlei“, 15 Vorlagen mit `{{tenant.name}}`; zweiter Tenant behält genau die zwei
      geänderten Stellen; zweiter Lauf `UPDATE 0` für alle 17 Anweisungen
      ([Skript](2026-12-18-instanzname-e21-nachweise/migration-probe.sh.txt),
      [Ergebnis](2026-12-18-instanzname-e21-nachweise/migration-probe-ergebnis.txt)). Dazu
      `apps/web/src/server/appointments/__tests__/client-mail.test.ts` (Termin geändert/abgesagt:
      alter Seed = Bedingung, neuer Text = Ersatztext).
- [x] **Portaltexte und Vorlagenverwaltung.** Nachweis: Seiten-, Fehlerseiten-, iCalendar-,
      Einstellungs- und Editor-Tests; volle Web-Suite lokal 798 Dateien grün (7 725 Tests).
- [x] **E2E-Probe** `apps/e2e/tests/29-instanzname.spec.ts` (Portal-Startseite, Anforderungen,
      neue Nachricht, Login-Mail aus MailHog, Vorlagenverwaltung; Name aus der Datenbank).
      Nachweis: PR-Lauf 1744 (`ci.yml`, Commit `e6bbbe41`), Job „E2E Paranoid“: 266 bestanden,
      darunter beide Tests der neuen Spec und `18-portal-inbox.spec.ts`
      ([Protokoll](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1744/jobs/5/attempt/1/logs)).
- [ ] **Zweiter PR** für die unter (a) offen gelisteten Bereiche. Grund: Umfang (Staff-Bereich
      allein rund 380 Zeilen) und gemeinsame Texte von Staff und Portal im Tax-CMS; bei den
      öffentlichen Seiten ist vorher je Text zu prüfen, ob er Teil einer nachgewiesenen
      Hinweisfassung ist. Ausstehende Prüfung: dieselben Unit- und E2E-Nachweise je Bereich.
      Bis dahin bleibt `TENANT-DISPLAY-NAME-001` `partial`.
- [ ] **Entscheidung Branding-Name gegenüber `tenant.name`** (Rey). Grund: zwei mögliche
      Namensquellen (siehe Auslegung). Ausstehend: Entscheidung; danach ggf. Leseweg in
      `server/settings/instanz-name.ts` umstellen.

## Ausgeführte Prüfungen

Lokal (Windows, Worktree auf `aaa4a5e6`, Dienste der Tests auf ungenutzte Ports umgelenkt, kein
Dev-Stack):

- `apps/web` Unit-Suite vollständig: 798 Dateien grün, 51 übersprungen (7 725 Tests). Erster Lauf
  vor den Testanpassungen: 10 Dateien rot, alle durch fehlende Attrappen für den neuen Leseweg
  oder erwartete alte Texte; angepasst und erneut grün.
- `packages/mail` Unit-Suite: 23 Dateien grün, 1 übersprungen (209 Tests).
- `apps/worker` Unit-Suite: 65 Dateien grün, 34 DB-Suiten übersprungen (625 Tests).
- Typecheck `@taxtronik/db`, `@taxtronik/mail`, `@taxtronik/worker`, `@taxtronik/e2e`,
  `@taxtronik/web` (8 GB Heap): fehlerfrei.
- `pnpm fachkatalog:check`: gültig, 95 Regeln. `FACHKATALOG_PR_BASE=aaa4a5e6 pnpm
fachkatalog:diff`: erfüllt, 32 Fachpfad-Änderungen zugeordnet (PR-Basis gleich Branch-Basis).
- Migration gegen PostgreSQL: siehe Checkliste.
- `pnpm guard:paranoid-e2e` (Windows): OK, 266 Tests in 39 Specs (die neue Spec wird erkannt);
  kein E2E-Ausführungsnachweis.

Linux-Container (`node:24.24.0-bookworm`, LF-Export des Commits, frisches `node_modules`,
leerer pnpm-Store, `pnpm install --frozen-lockfile --prod=false` ohne `--ignore-scripts`):

- `pnpm format:check`: alle Dateien im Prettier-Stil.
- `pnpm lint` (mit allen Guards, darunter `guard:paranoid-e2e`, `guard:complexity`,
  `guard:demo-namen`): 0 Fehler, 2 Warnungen in nicht geänderten Dateien
  (`apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts`, `packages/tax/src/materialize.ts`).

Nachtrag nach PR-Lauf 1744: Lokal gegen PostgreSQL 18 (Image wie CI, eigener Container,
Prüfcontainer nur im Netz dieser Datenbank): `pnpm db:migrate:deploy` mit 302 Migrationen und
Ledger-Prüfung OK; `tcms-nachrichten-db.test.ts` (34 Tests, mit der Korrektur unten),
`mail-outbox-db.test.ts`, `mail-outbox-appointment-db.test.ts` und `packages/mail`
`dispatch-db.test.ts` (Versand liest `tenant.name` unter der App-Rolle) grün.

Zunächst nicht lokal ausgeführt (CI): DB-Suiten von Web, Worker und `packages/mail` (u. a.
`dispatch-db.test.ts`, `mail-outbox-db.test.ts`, `tcms-nachrichten-db.test.ts`, die den Versand
mit dem neuen Lesen von `tenant.name` unter der App-Rolle ausführen), Drift und RLS, Build und
E2E (`e2e-paranoid` mit `29-instanzname.spec.ts` und dem angepassten `18-portal-inbox.spec.ts`).

## CI

PR [kanzleikonsole#39](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/39).

**Commit `e6bbbe41`** (erster Push):

- `ci.yml` Lauf 1744: alle Jobs grün (Format/Guards/Fachkatalog, Lint, Typecheck, Unit Tests,
  UI in Chromium und Firefox, E2E Paranoid, KoSIT, Backup-Roundtrip, Upgrade-Pfad,
  Deploy-Readiness, Ops-Skripte, fibu-Vertrag) außer **„Migrations, RLS, Drift“**: Die
  Worker-DB-Suite `tcms-nachrichten-db.test.ts` seedete die Tax-CMS-Vorlagen nur mit der alten
  Migration `20261019150200` und verglich sie mit dem Ersatztext (jetzt mit
  `{{tenant.name}}`). Ursache: Test bildete den ausgelieferten Stand nach beiden Migrationen
  nicht ab; kein Fehler im Produkt. Weitere Einstiege mit demselben Muster gesucht:
  `mail-outbox-appointment-db.test.ts` vergleicht keine Texte (grün),
  `apps/web/src/server/appointments/__tests__/client-mail.test.ts` war schon angepasst. Die
  Mail-DB-Suite lief in diesem Job nach dem Abbruch nicht mehr; lokal grün (oben).
- `build-images.yml` Lauf 1743: grün.
- `security.yml` Lauf 1745: „Produktionsimages und ClamAV-Engine“ rot durch
  `n8nio/n8n:3.4.5` (`blockierend=2`), identisch mit `main` (Push-Lauf 1742 auf `aaa4a5e6`);
  vorbestehend, nicht Teil dieses Auftrags.

**Folge-Commit** (Korrektur des Tests, dieser Bericht): Der Test spielt nach dem Seed die
UPDATEs von `20261218120000` auf seinen Tenant begrenzt ein (3 Umstellungen, zweiter Lauf 0) und
vergleicht danach mit dem Ersatztext.

## Nachtrag 18.12.2026: CI des ersten PR nach der Korrektur

**Commit `afebc418`** (PR-Kopf von #39): `ci.yml` Lauf 1750 in allen Jobs grün, darunter
„Migrations, RLS, Drift“ (Worker-DB-Suite 34 Dateien, `tcms-nachrichten-db.test.ts` 34 Tests,
Mail-DB-Suite `dispatch-db.test.ts`, Ledger 302 Migrationen) und „E2E Paranoid“ (266 bestanden,
beide Tests von `29-instanzname.spec.ts`,
[Protokoll](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1750/jobs/5/attempt/1/logs));
`build-images.yml` Lauf 1749 grün; `security.yml` Lauf 1751 rot nur durch `n8nio/n8n:3.4.5`
(`blockierend=2`), wie `main` (Lauf 1742).

## Nachtrag 18.12.2026: zweiter PR (Rest von E21)

Auftrag der Koordination: auf `afebc418` aufbauend Tax-CMS im Portal, öffentliche Seiten,
Staff-Bereich, Prüferansicht, PDFs und Worker-Texte; rechtlich festgelegte Formulierungen in
Einwilligungs- und Hinweistexten bleiben, Grenzfälle melden. Die Quelle bleibt `tenant.name`,
bis Rey über den Branding-Anzeigenamen entscheidet; ein Wechsel soll nur eine Stelle betreffen.

### Umschaltstelle

`instanzNameAusQuellen` in `packages/db/src/instanz-name.ts` bekommt `tenant.name` und den
gespeicherten Branding-Wert und entscheidet allein, welcher gilt (heute `tenant.name`). Alle
Lesewege liefern beide Werte: `leseInstanzNameTx` (Mail, Worker, öffentliche Seiten) liest
zusätzlich `tenant_setting.branding`, `readInstanzName`/`readInstanzNameTx` (Web) nutzen das
gecachte Branding. Der Rumpf für „Branding-Anzeigename, sonst `tenant.name`“ steht als Kommentar
an der Funktion. Nachweis: `instanz-name.test.ts` (Branding gesetzt, `tenant.name` gilt; leerer
`tenant.name` fällt auf „Kanzlei“, nicht auf das Branding).

### Einordnung der Reststellen

- **Name (a):** Tax-CMS im Portal (Übersicht, Kontrollaufgabe, Ereignis melden, Freigaben,
  Meldeformular, Aktionen; „Muster Steuerberatung (Berufsträgerin) prüft …“ statt „Die Kanzlei
  (…) prüft“), GwG-Erfassung (Kopf, Hinweis bei unvollständigen Datenschutzangaben, Hinweissätze
  des Assistenten), Vollmachtssignatur, Prüf-Link-Seite, Anforderungen an Mandantinnen
  (Jahreswechsel, freiwillige Rückmeldung, Bescheid-Rückmeldung), BWA-Planung,
  Einstellungsseiten Module, Erscheinungsbild (mit Hinweis auf die Namensquelle) und
  Bundesland. Client-Komponenten lesen den Namen über `InstanzNameProvider` aus Portal- und
  Staff-Layout bzw. der öffentlichen Seite.
- **Ohne Gattungswort, ohne Namen:** Texte, die nur die eigene Instanz eingrenzen („Das Tax-CMS
  ist nicht aktiv.“, „DATEV-Nr. ist bereits vergeben.“, „Alle Mandanten.“), Hinweise an
  Mitarbeitende („Ihre Administration“, „die Entscheidung liegt bei Ihnen“) sowie gespeicherte
  oder protokollierte Texte des Workers (SMTP-Hinweise, Wartungsrückstand, Zustellgrund
  „kein Kontakt in TaxTronik“). Der Arbeitnehmer-Fragebogen nennt „die Lohnbearbeitung“: Die
  Gast-Fähigkeit (`app.payroll_guest_read`) darf den Tenant nicht lesen; der Name bräuchte eine
  Änderung der DB-Funktion.
- **Bleibt (b):** Seiten- und Rollenbezeichnungen („Kanzlei am Zug“, „Kanzlei“/„Mandant“,
  „Kanzlei-intern“, „(Kanzlei)“ an Personen), Modul- und Menünamen, Feldbezeichnungen wie
  „Kanzlei-Stammdaten“, Beispielwerte in Eingabefeldern, interne Fehlertexte für Entwickler,
  Log-Texte, Audit-Bezeichnungen, gespeicherte Vermerke („Erfassung durch Kanzlei“), vendorte
  Pakete (`packages/tcms-domain` mit Katalogtexten wie „Review Kanzlei“, `packages/fibu-contract`;
  nicht von Hand geändert), Datenschutzhinweise und DSGVO-Export (rechtliche Fassung mit eigenem
  Namen), Verfahrensdokumentation.

### Grenzfälle (gemeldet)

- Feste Konflikttexte des Tax-CMS mit „Ihre Kanzlei“ (`CODE_GESPERRT`, `INHALT_VERAENDERT` in
  `server/tcms/zustand.ts`): laut Code und Test „nie umformulieren, nur ergänzen“. Unverändert;
  Änderung nur mit ausdrücklicher Entscheidung.
- Feste Verwerfungsgründe der Mail-Outbox (`TAXONE_RUECKFRAGE_VERWORFEN_TEXTE`: „Empfänger in der
  Kanzlei …“): gespeichert und über den Text zugeordnet; unverändert.
- Einwilligungs- und Datenschutztexte (`components/consent-fields.tsx` „Empfehlung der Kanzlei“,
  Meldungen in `server/privacy/consent.ts` und `consent-catalog.ts`): nach der Vorgabe
  unverändert.
- Feldbezeichnung „Kanzlei-Name“ im Briefkopf und die Bezüge in den Prüfmeldungen der E-Rechnung
  (`server/invoicing/zugferd.ts`).
- Autor-Rückfall „Kanzlei“ in der Mandantenpost (`server/inbox/queries.ts`) und
  „Kanzleidokument“ (aus dem ersten PR).
- Mapping „Der Eintrag gehört zu einer anderen Kanzlei.“ in `server/tcms/audit.ts` (gemeint ist
  ein anderer Tenant).
- Feld `kanzlei` der ELSTER-Stammdaten (`clients/[id]/elster/actions.ts`, Rückfall „Kanzlei“):
  technischer Wert der Abfrage, keine Anzeige; unverändert.
- PDFs: Der Personalfragebogen nennt „Kanzleiprüfung“ als Status (b); Datenschutzhinweise und
  DSGVO-Export setzen den Tenant-Namen schon selbst ein (eigene Rückfall-Logik, ohne Kürzung).
- Prüferansicht: nur ein Satz (Jahresabschluss, „Ablage der Kanzlei“) → „Dokumentablage“.

### Checkliste zweiter PR

- [x] **Umschaltstelle.** Nachweis: `apps/web/src/server/settings/__tests__/instanz-name.test.ts`.
- [x] **Tax-CMS im Portal.** Nachweis: `apps/web/src/components/tcms/portal/__tests__/instanzname.test.tsx`,
      angepasste `portal-seiten.test.tsx` und `portal-aktionen.test.ts` grün.
- [x] **Öffentliche Seiten.** Nachweis: GwG-Seite und -Assistent rendern über den Provider
      (`consent-policy-ui.test.ts`, `bound-draft-submit.test.ts`), Prüf-Link-Seite
      (`audit-verify/[token]/__tests__/page.test.tsx`), Vollmacht (`poa/__tests__/actions.test.ts`).
- [x] **Anforderungen an Mandantinnen.** Nachweis: `year-end-rollout.test.ts`; Rückmeldung in
      `packages/db/src/workflow-feedback.ts` gegen PostgreSQL in CI.
- [x] **Staff, Worker.** Nachweis: angepasste Text-Tests (Fibu/TCMS-Dienst, Subsumtion, Signal,
      Mandantenanlage, E-Rechnung, Lohn, Wartungsrückstand, Mail-Outbox, Steuertermine).
- [ ] **E2E** (`29-instanzname.spec.ts`, erweitert um Module und Erscheinungsbild): offen bis zum
      CI-Lauf des zweiten PR. Nachtrag 18.12.2026: bestanden in Lauf 1759, siehe
      [CI des zweiten PR](#nachtrag-18122026-ci-des-zweiten-pr).
- [ ] **Entscheidung Branding-Name gegenüber `tenant.name`** (Rey, über die Koordination).

### Ausgeführte Prüfungen (zweiter PR)

Lokal (Windows, Worktree auf `afebc418`, Dienste der Tests auf ungenutzte Ports):

- `apps/web` Unit-Suite vollständig: 798 Dateien grün, 1 rot (`bulk-download-stream.test.ts`,
  „Client-Disconnect“; nicht berührt, unter Windows bekannt instabil, einzeln dreimal grün),
  51 übersprungen. Vor den Anpassungen 12 Dateien rot, alle durch Attrappen ohne
  `tenantSetting` bzw. Leseweg oder durch wörtlich erwartete alte Texte.
- `apps/worker` Unit-Suite: 65 Dateien grün; `packages/mail`: 23 Dateien grün.
- Typecheck `@taxtronik/db`, `mail`, `worker`, `e2e`, `web`: fehlerfrei.
- `pnpm fachkatalog:check`: gültig, 95 Regeln. Diff-Gate gegen `afebc418` (Basis nach dem
  Fast-Forward von #39): erfüllt, 58 Zuordnungen; gegen `aaa4a5e6`: erfüllt, 85. Dateien, die
  jetzt den Namen zeigen, stehen in den `code_refs` von `TENANT-DISPLAY-NAME-001`; reine
  Umformulierungen ohne Namen deckt `FK-EXC-20261218-521`
  (`reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)`).

Linux-Container (`node:24.24.0-bookworm`, LF-Export, frisches `node_modules`, leerer Store):
`pnpm format:check` grün; `pnpm lint` mit allen Guards 0 Fehler, dieselben 2 Warnungen in nicht
geänderten Dateien wie im ersten PR.

## Nachtrag 18.12.2026: CI des zweiten PR

PR [kanzleikonsole#41](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/41), Commit
`4c63c1f6` auf `afebc418`:

- `ci.yml` Lauf 1759 (API-ID 2297): alle 13 Jobs grün, darunter „Migrations, RLS, Drift“ und
  „E2E Paranoid“ mit 266 bestandenen Tests, beide Tests von `29-instanzname.spec.ts` einschließlich
  der Einstellungsseiten Module und Erscheinungsbild
  ([Protokoll](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/actions/runs/1759/jobs/5/attempt/1/logs)).
- `build-images.yml` Lauf 1758: grün.
- `security.yml` Lauf 1760: „Produktionsimages und ClamAV-Engine“ rot nur durch
  `n8nio/n8n:3.4.5` (`blockierend=2`), wie `main` (Lauf 1742); vorbestehend.

Damit ist die E2E-Probe des zweiten PR belegt. Offen bleiben die Entscheidung zur Namensquelle
(Rey; bis dahin `tenant.name`) und die oben gemeldeten Grenzfälle.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
