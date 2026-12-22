# Befunde Hoch und Mittel

Einzelnachweise zur [Vollprüfung vom 21. Dezember 2026](../2026-12-21-vollpruefung.md), Stand
`743580e6`. Die Texte stammen aus der Gegenprüfung. Zeilennummern gelten für diesen Stand.

## Hoch

### H1

**Portal zeigt interne Terminnotizen sowie Termine der Art Intern und Privat.**

Sicherheit. Nachgestellt.

Das Mandantenportal zeigt zu jedem mit dem Mandanten verknüpften Termin auch die Kanzleinotizen
sowie Termine der Art Intern und Privat. Abfrage und Kalender-Abo filtern die Terminart nicht, und
das Kanzleiformular weist nicht darauf hin. Das Kalender-Abo gibt nur die Titel weiter, nicht die
Notizen.

**Nachweis.**

Termine der Arten INTERNAL, PRIVATE und CLIENT_MEETING mit Mandantenbezug und Notiz angelegt und die
Portalseite gerendert: Titel und Notizen aller drei stehen im HTML. Der iCal-Export enthält die
Titel aller drei Arten, aber keine Notizen. Die Abfrage filtert nur clientId, Status und Endzeit.
Der Kopfkommentar der Seite („keine Einsicht in den Kanzleikalender“) und die Anwenderdoku zu
Terminmails („interne Notizen stehen nie darin“) zeigen die gegenteilige Absicht. Kein Test schreibt
das Verhalten fest. Betroffen ist nur der verknüpfte Mandant selbst, kein dritter.

**Behebung.** Portalabfrage und iCal-Route auf Mandantentermine beschränken und das Notizfeld nicht
ausgeben, mit einem Test je Terminart für Seite und iCal.

**Zu entscheiden.** Welche Terminarten sieht der Mandant, und braucht es ein eigenes Feld „Hinweis
an den Mandanten“ (auch für Notizen aus angenommenen Terminanfragen)?

**Stellen.**
[appointments/page.tsx:49](<../../../apps/web/src/app/portal/(protected)/appointments/page.tsx>) ·
[appointments/page.tsx:123](<../../../apps/web/src/app/portal/(protected)/appointments/page.tsx>) ·
[\[token\]/route.ts:88](../../../apps/web/src/app/api/portal/ical/[token]/route.ts)

### H2

**Arbeitgeber kann die Personalangaben des Arbeitnehmers über einen selbst ausgestellten Link
lesen.**

Sicherheit. Nachgestellt.

Hat der Arbeitnehmer Angaben zwischengespeichert oder gibt die Kanzlei den Vorgang zurück, kann der
Arbeitgeberkontakt im Portal einen neuen Arbeitnehmerlink ausstellen, selbst einlösen und die
gespeicherten Angaben (IBAN, Steuer-ID, Krankenversicherung, weitere Beschäftigung) lesen. Die
Sitzung des Arbeitnehmers endet dabei, ein Audit-Eintrag entsteht nicht. Ursache:
issueEmployeeInvite prüft nur, ob eingereicht wurde, nicht ob schon Angaben vorliegen; das
widerspricht PAYROLL-INTAKE-001.

**Nachweis.**

Echte Server Actions als App-Rolle gegen eigene DB (Sitzung, Cookies und Rate-Limit gemockt):
Arbeitnehmer speichert Zwischenstand. Arbeitgeber direkt auf payroll_employee_data: 0 Zeilen (RLS
greift). Danach issueEmployeeInviteAction als Arbeitgeberkontakt ok, Link selbst eingelöst,
guestRead liefert iban, taxId, insuranceKind PRIVATE und otherEmployment. Sitzung des Arbeitnehmers
danach null, Audit-Zeilen durch Neuausstellung und Einlösung: 0. Nach Abgabe gesperrt („bereits
eingereicht“), nach reviewPayroll RETURNED wieder möglich, IBAN sichtbar (die Abgabe selbst habe ich
per DB-Update gesetzt). payroll_employee_invite speichert nicht, wer den Link ausgestellt hat.
Gegenprüfung: Die Neuausstellung durch den Arbeitgeber ist vorgesehen (Einmallink, Sitzung max. 8
h), PAYROLL-INTAKE-001 sagt aber zu, dass Antworten und Anlagen dem Arbeitgeber verborgen bleiben.
Modul standardmäßig aus.

**Behebung.** Im Portal die Neuausstellung sperren, sobald Arbeitnehmerantworten oder -anlagen
gespeichert sind (dann nur noch durch die Kanzlei), zusätzlich per Policy oder Trigger auf
payroll_employee_invite absichern, Ausstellung auditieren und beide Fälle (Zwischenstand, nach
Rückgabe) als DB-Test festhalten.

**Zu entscheiden.** Wer darf nach begonnener Eingabe einen Ersatzlink ausstellen: nur die Kanzlei,
oder der Arbeitgeber mit leerem bzw. verborgenem Datensatz?

**Stellen.** [payroll/service.ts:174](../../../apps/web/src/server/payroll/service.ts) ·
[payroll/service.ts:217](../../../apps/web/src/server/payroll/service.ts) ·
[payroll/actions.ts:39](<../../../apps/web/src/app/portal/(protected)/payroll/actions.ts>) ·
[payroll/page.tsx:82](<../../../apps/web/src/app/portal/(protected)/payroll/page.tsx>) ·
[employee/page.tsx:27](../../../apps/web/src/app/payroll/employee/page.tsx) ·
[schema.prisma:4050](../../../packages/db/prisma/schema.prisma) ·
[PAYROLL-INTAKE-001](../../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md)

### H3

**Objektspeicher ohne Anmeldung im selben Netz wie n8n: Dokumente lesbar, gesperrte Fassungen
löschbar.**

Sicherheit. Nachgestellt.

Der Filer des Objektspeichers ist im gemeinsamen Containernetz ohne Anmeldung erreichbar und umgeht
die Object-Lock-Sperre. Ein n8n-Workflow konnte ein bis 2036 gesperrtes Dokument ohne Zugangsdaten
lesen und endgültig löschen. Nötig ist Zugang zum n8n-Editor, zu einem Container im selben Netz oder
zum Host; die Zusage in ADR 0005 stimmt damit nicht.

**Nachweis.**

Isoliertes Netz, gepinntes SeaweedFS 4.54 mit dem Startskript des Repos: Objekt mit
COMPLIANCE-Sperre bis 2036, Löschen der Version über S3 ergibt AccessDenied. Danach ein echter
Workflow im gepinnten n8n 3.7.4 (HTTP-Request-Knoten, keine Zugangsdaten): GET über den Filer auf
8888 liefert den Inhalt, DELETE der Version ergibt 204; danach findet S3 weder Version noch Objekt.
Filer und n8n liegen beide im Netz „default“, Filer und Master sind zusätzlich an 127.0.0.1 des
Hosts gebunden, N8N_SSRF_PROTECTION kommt im Repo nicht vor. ADR 0005 sagt zu, dass nicht einmal der
Storage-Admin GoBD-Dateien löschen kann. Voraussetzung ist Zugang zum n8n-Editor, ein übernommener
Container im selben Netz oder ein lokaler Benutzer auf dem Host.

**Behebung.** Objektspeicher in ein eigenes internes Netz ohne n8n legen, Filer und Master per JWT
absichern, ihre Host-Ports in Produktion entfernen, den SSRF-Schutz von n8n einschalten und ADR 0005
berichtigen; Compose-Test für die Netztrennung.

**Stellen.** [docker-compose.yml:196](../../../infra/compose/docker-compose.yml) ·
[docker-compose.yml:204](../../../infra/compose/docker-compose.yml) ·
[docker-compose.app.yml:446](../../../infra/compose/docker-compose.app.yml)

### H4

**Personalfragebogen: Beim Wechsel der Person landen Lohn- und Personalangaben im falschen
Vorgang.**

Rechnungen, BWA und Lohn. Nachgestellt, zusätzlich im Browser.

Wechselt die Kanzlei in der Personalfragebogen-Liste von Vorgang A zu B, bleiben Eingaben und
Auswahlfelder von A im Formular stehen; „Kanzleientwurf speichern“ schreibt sie ohne Konfliktmeldung
in Vorgang B. Auch der zuvor erzeugte Arbeitnehmerlink von A steht weiter unter B. Ursache: Die
Detailansicht hat keinen key je Vorgang, die Felder arbeiten mit defaultValue.

**Nachweis.**

Eigene Mini-App mit Next 16.4.6 und Chromium, echte Seite payroll/page.tsx, Servermodule als Stubs.
Clientnavigation zur Liste, dann Klick auf Vorgang B: Überschrift, id und revision gehören zu B, die
Felder zeigen aber A (Tischler, MINIJOB, 14, HOURLY, Nachname-A), ebenso den Arbeitnehmerlink
„#invite=TOKEN-FUER-A“. „Kanzleientwurf speichern“ sendete B-id und B-Revision mit allen
Arbeitgeberwerten von A. Nach vollem Seitenladen folgen die Textfelder B, Auswahlfelder und Link von
A bleiben (gesendet: 4200/HOURLY/MINIJOB). Kontrolle: B direkt geöffnet ist korrekt. Gegenprobe mit
dem echten saveEmployer auf eigener PostgreSQL-Datenbank: B vorher {Buchhalterin, REGULAR, 4200,
MONTHLY}, nachher {Tischler, MINIJOB, 14, HOURLY}, ohne Fehler, weil die Revision zu B passt.
Mildernd: payroll_revision behält den alten Stand, der Arbeitgeber muss noch bestätigen, das Modul
ist standardmäßig aus. Die Portalseite ist nicht betroffen (key={item.id}). Gleiche Ursachenklasse
wie M84/-9/-13, aber andere Stelle.

**Behebung.** &lt;PayrollDetailView key={detail.id} …> setzen (bei Bedarf mit Revision) und mit
einem Komponententest absichern, der von A nach B wechselt und Feldwerte, Auswahlfelder und Link
prüft.

**Weiterer Fund zur selben Ursache.** Beim Wechsel auf eine andere Person in der
Personalfragebogen-Liste bleiben unter dem neuen Namen Angaben, DATEV-Nummern, gesetzter Prüfhaken
und der persönliche Arbeitnehmerlink der vorigen Person stehen. Speichern sendet diese Werte mit
Kennung und Revision der neuen Person; der Server prüft nur die Revision. Ursache ist die
Detailansicht ohne key bei Navigation über Suchparameter.
[payroll/page.tsx:107](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[payroll/page.tsx:97](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[payroll-action-form.tsx:25](../../../apps/web/src/components/payroll-action-form.tsx) ·
[payroll/service.ts:245](../../../apps/web/src/server/payroll/service.ts) ·
[zustaendigkeit.tsx:49](../../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx)

**Stellen.** [payroll/page.tsx:107](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[payroll/page.tsx:97](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[payroll-fields.tsx](../../../apps/web/src/components/payroll-fields.tsx) ·
[payroll-action-form.tsx:25](../../../apps/web/src/components/payroll-action-form.tsx) ·
[payroll/service.ts:129](../../../apps/web/src/server/payroll/service.ts) ·
[PAYROLL-INTAKE-001](../../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md)

### H5

**Abschalten von Dauerfristverlängerung oder „beraten“ löscht laufende Steuertermine ersatzlos.**

Fristen, Bescheide und Kalender. Nachgestellt, zusätzlich im Browser.

Schaltet man Dauerfristverlängerung oder „beraten“ ab, löscht die Aktion alle noch offenen Termine
der Art und erzeugt sie neu. Liegt die neu berechnete Fälligkeit bereits in der Vergangenheit,
entsteht kein Ersatztermin: Die noch offene Erklärung verschwindet ohne Hinweis aus der
Fristenliste. Der Kommentar „kommen korrekt neu materialisiert zurück“ trifft hier nicht zu.

**Nachweis.**

Echte saveScheduleConfigAction mit gestellter Uhr: Dauerfrist am 12.03.2027 ausgeschaltet, der
offene Termin USTA_MONATLICH 2027-02 (12.04.2027) ist danach weg und kommt nicht wieder. „beraten“
am 22.12.2026 ausgeschaltet, der Termin EST_ERKLAERUNG 2025 (01.03.2027, PLANNED) ist weg, die
Terminliste leer. Das Audit zählt nur rematerializedDeadlines. materialize.ts:480 überspringt
Kandidaten mit Fälligkeit vor heute.

**Behebung.** Beim Neuplanen Termine nur ersetzen, wenn ein neuer Termin entsteht, und bereits
verstrichene Fälligkeiten als überfällig weiterführen; DB-Test für beide Schalter mit Fälligkeit
zwischen altem und neuem Datum.

**Stellen.**
[tax-schedule/actions.ts:261](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[tax-schedule/actions.ts:136](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[materialize.ts:480](../../../packages/tax/src/materialize.ts) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md) ·
[TAX-CONTROL-STATUS-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md) ·
[TAX-DEADLINE-ANNUAL-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-annual-001-jahreserklaerungen.md)

### H6

**Bescheide mit Bekanntgabe durch Datenabruf lassen sich nicht speichern.**

Fristen, Bescheide und Kalender. Nachgestellt, zusätzlich im Browser.

Bescheide mit Bekanntgabe durch Datenabruf lassen sich über das Formular nie speichern. Das
Auswahlfeld zum Zugangsnachweis sendet immer einen Wert, mindestens `''`, die Aktion prüft aber auf
!== undefined und wertet `''` als Zugangseinwendung. Damit fehlt für diese Bescheide auch jede
Fristüberwachung.

**Nachweis.**

Echte createNoticeAction mit DB: Datenabruf mit dem leeren Formularwert `''` wird mit „Beim
Datenabruf sind allgemeine Zugangseinwendungen nicht anwendbar…“ abgelehnt, jeder andere Auswahlwert
mit „Ein Zugangsnachweis darf nur…“. Ein fehlendes Feld ergibt VALIDATION_ERROR. In keinem Fall
wurde ein Bescheid angelegt; derselbe Aufruf mit Postversand funktioniert.

**Behebung.** Leeren Wert wie „nicht angegeben“ behandeln (Wahrheitswert statt !== undefined);
Action-Test mit den vom Formular gesendeten Feldern für Datenabruf.

**Stellen.**
[notices/actions.ts:304](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts>) ·
[new/page.tsx:488](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx>) ·
[TAX-NOTICE-DATARETRIEVAL-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-notice-dataretrieval-001-bereitstellung-datenabruf.md)

### H7

**Jede Aktion, die eine andere Person der Kanzlei benachrichtigt, bricht ab.**

Recherche, Subsumtion und Wissen. Nachgestellt, zusätzlich im Browser.

Sobald eine Staff-Aktion eine andere Person benachrichtigt, schlägt sie mit „Datenbankfehler“ fehl
und wird vollständig zurückgerollt. Nachgestellt für Wiedervorlage, Telefonnotiz, Urlaubsantrag,
Krankmeldung, Delegation und Rechercheergebnis. Ursache: notify() nutzt create (INSERT … RETURNING),
und notification_select zeigt STAFF nur eigene oder kanzleiweite Zeilen; aus demselben Grund
schließt resolveNotificationsTx fremde Hinweise still nicht.

**Nachweis.**

Echte Server-Actions mit App-Rolle gegen eigene DB: Wiedervorlage an sich selbst ok, an eine andere
Person {ok:false,„Datenbankfehler.“}; Telefonnotiz ohne Weiterleitung ok, mit Weiterleitung
Datenbankfehler; Urlaubsantrag und Krankmeldung als EMPLOYEE Datenbankfehler, danach 0 Anträge und 0
Abwesenheiten in der DB. Log: prisma.notification.create() 42501 „new row violates row-level
security policy for table notification“. delegateMarking an andere Person 42501, an sich selbst ok.
submitResearchResultAction zu einem fremd erteilten Auftrag: 0 Ergebnisse gespeichert, verletzt ist
notification_risk_research_scope. resolveNotificationsTx als Admin auf fremden Hinweis: 0 Zeilen,
als SYSTEM 1.

**Behebung.** Anlegen und Schließen von Hinweisen für STAFF über eng begrenzte
SECURITY-DEFINER-Funktionen führen (Muster app.upsert_client_contact_notification) und
notification_risk_research_scope nach USING/WITH CHECK trennen; DB-Test mit App-Rolle und zwei
Personen je Aktion.

**Stellen.** [notification.ts:161](../../../packages/db/src/notification.ts) ·
[notification.ts:362](../../../packages/db/src/notification.ts) ·
[notification.notification_select.sql](../../../packages/db/prisma/sql/policies/notification.notification_select.sql) ·
[notification.notification_risk_research_scope.sql](../../../packages/db/prisma/sql/policies/notification.notification_risk_research_scope.sql) ·
[reminders/service.ts:217](../../../apps/web/src/server/reminders/service.ts) ·
[phone-notes/actions.ts:130](<../../../apps/web/src/app/staff/(protected)/phone-notes/actions.ts>) ·
[absences/actions.ts:99](<../../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
[delegate.ts:141](../../../apps/web/src/server/risk/delegate.ts) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### H8

**`./taxtronik restore` scheitert in jeder Form.**

Betrieb, Worker und Audit. Zweifach nachgestellt.

Das Betriebsskript übergibt ein `--`, das pnpm durchreicht und der Restore-Parser als unbekannte
Option ablehnt. Beim Produktions-Restore sind die Dienste dann schon gestoppt, und der Neustart
bleibt gesperrt. Der dokumentierte Weg zur Wiederherstellung fällt damit im Ernstfall aus.

**Nachweis.**

Mit dem gepinnten pnpm 12.26.0: „pnpm --filter @taxtronik/web backup:restore -- --list“ endet mit
„Unbekannte Restore-Option: --“; ohne „--“ kommt der Aufruf durch den Parser (danach ECONNREFUSED
auf meine absichtlich tote DB). Das echte cmd_restore im Container (docker/pnpm als Attrappe) ruft
genau diese Form auf, nachdem es app, worker und n8n gestoppt hat; der Marker bleibt auf „pending“,
das folgende „up“ meldet „Writer-Start blockiert“. ops-lib.test.sh ersetzt run_restore durch eine
Attrappe und bemerkt es deshalb nicht. Ausweg: pnpm direkt ohne „--“ aufrufen, für das
Produktionsziel zusätzlich mit TAXTRONIK_PRODUCTION_RESTORE_QUIESCED=1.

**Behebung.** Das „--“ in run_restore entfernen und einen Test ergänzen, der das echte run_restore
bis in den Parser von restore.ts laufen lässt.

**Stellen.** [restore.sh:140](../../../scripts/ops/restore.sh) ·
[restore.ts:131](../../../apps/web/src/server/backup/restore.ts) ·
[restore.ts:607](../../../apps/web/src/server/backup/restore.ts) ·
[ops-lib.test.sh:2489](../../../scripts/tests/ops-lib.test.sh)

### H9

**Ein Backup von vor einem Update lässt sich nicht zurückspielen, sobald das neue Schema zusätzliche
Tabellen oder Funktionen hat.**

Betrieb, Worker und Audit. Zweifach nachgestellt.

Der dokumentierte Rückweg nach einem Update mit Migrationen funktioniert nicht: Das Einspielen des
Vor-Migrations-Backups in die Produktivdatenbank bricht ab, sobald das neue Schema zusätzliche
abhängige Tabellen oder auch nur eine neue Funktion im Schema app enthält. Die Daten bleiben
unverändert, aber App, Worker und n8n sind gestoppt und ihr Start ist gesperrt. Ursache: pg_restore
--clean entfernt nur Objekte aus dem Dump, die Zieldatenbank wird vorher nicht neu angelegt.

**Nachweis.**

Eigene Datenbank migrationsweise aufgebaut und mit den pg_dump-Optionen des Produkts gesichert,
Argumente für pg_restore aus dem echten pgRestoreArgs erzeugt, Ziel jeweils Kopie des aktuellen
Stands (304 Migrationen). Dump nach 303 Migrationen (es fehlt nur 20261218150100): „cannot drop
schema app because other objects depend on it“, abhängig app.staff_guard_auditor_account(), rc=1.
Dump mit den 159 Migrationen von v0.2.1 auf die Demodaten: „cannot drop constraint
workflow_item_pkey ... because other objects depend on it“, rc=1. Gegenproben: gleicher Stand rc=0,
Dump mit 303 Migrationen in eine neu angelegte leere Datenbank rc=0. Das Ziel blieb bei den
Fehlläufen unverändert. restore.ts und restore.sh legen die Datenbank nicht neu an;
disaster-recovery.md 9.2 und release.md Abschnitt 3 schreiben genau diesen Aufruf auf die gefüllte
Produktivdatenbank vor und nennen keinen vorherigen DROP. Gestrichen: „Ein Rückweg über die CLI
besteht nicht“. Gelesen: ./taxtronik backup prüft den Marker nicht, ein frisches Backup gleichen
Stands ließe sich einspielen und danach die aktuelle Version per rollback aktivieren; zurück auf den
alten Stand führt das nicht. Derzeit zusätzlich von H8 verdeckt, nach dessen Behebung bleibt der
Fehler. M101 ist ein anderer Fehler.

**Behebung.** Beim Produktions-Restore nach Prüfung des Dumps und Sicherung des Ist-Stands die
Datenbank neu anlegen wie beim TCMS-Restore (samt Rollenrechten); CI-Fall „Dump eines älteren
Migrationsstands auf aktuelles Schema“.

**Stellen.** [pg-tools.ts:136](../../../packages/db/src/pg-tools.ts) ·
[restore.ts:674](../../../apps/web/src/server/backup/restore.ts) ·
[restore.sh:165](../../../scripts/ops/restore.sh) ·
[disaster-recovery.md:681](../../../docs/operations/disaster-recovery.md) ·
[release.md:430](../../../docs/operations/release.md)

### H10

**Betragsfelder verfälschen Eingaben mit Tausenderpunkt: aus 1.500 werden 1,50 Euro.**

Formulare und Oberfläche. Nachgestellt, zusätzlich im Browser.

„1.500“ wird bei externen Rechnungen und Erklärungsbeträgen in Chromium und Firefox als 1,50
gesendet, während das Feld weiter „1.500“ zeigt. In der In-App-Rechnung werden aus „2.500,00“ je
nach Browser 500, 2,50 oder 0 Euro. Ursache sind Zahlenfelder (type=number), die den Punkt als
Dezimaltrenner lesen. Externe Rechnungen werden sofort als versendet gebucht, ihr Betrag ist danach
nicht mehr änderbar.

**Nachweis.**

Echte Komponenten, getippt in Chromium 160 (--lang=de) und Firefox 159 (Locale de), Actions
aufgezeichnet. Chromium: In-App-Rechnung „2.500,00“ → Feld „0500,00“, Vorschau 595,00 €, gesendet
500; „1.500“ → 500. Externe Rechnung „2.500,00“ → 2.5, „1.500“ → 1.5. Erklärungsbeträge und
Portalformular ebenso 2.5 bzw. 1.5. StBVV Ausgangswert „250.500“ → gerechnet mit 500, 61,17 € statt
304,52 €. Firefox: In-App „2.500,00“ → 0 (Vorschau 0,00 €), „1.500“ → 1.5; externe Rechnung
„2.500,00“ wird vom Browser blockiert, „1.500“ → 1.5 ohne Warnung; Erklärung „2.500,00“ → null,
„1.500“ → 1.5; Portal null bzw. 1.5. „2500,00“ und „12,50“ sind in beiden Browsern richtig. Wichtig:
Bei „1.500“ zeigen externe Rechnung und Erklärung weiter „1.500“, gesendet wird 1,5; der Fehler ist
dort also nicht sichtbar. Schwere: Die externe Rechnung ist der voreingestellte Modus
(settings/modules.ts:85), wird sofort mit Status SENT angelegt und der Betrag ist danach per Trigger
invoice_protect_update gesperrt (gelesen). Der In-App-Weg erzeugt nur einen Entwurf. Kein Hinweis
auf den Tausenderpunkt in docs/reviews oder CHANGELOG gefunden. Nicht einzeln ausgeführt, nur
gelesen: Bescheid, Stundensatz, BWA-Planung, eigene Felder, TCMS-Profil.

**Behebung.** Gemeinsames Betragsfeld als Textfeld mit inputMode=decimal, Text-State und deutschem
Parser (Vorlage parseDezimal) an allen Stellen einsetzen, Mehrdeutiges ablehnen, und mit
Browsertests für „1.500“, „2.500,00“, „2500,00“ und „12,50“ in Chromium und Firefox absichern.

**Stellen.**
[external-form.tsx:149](<../../../apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx>) ·
[new/form.tsx:339](<../../../apps/web/src/app/staff/(protected)/invoices/new/form.tsx>) ·
[new/form.tsx:312](<../../../apps/web/src/app/staff/(protected)/invoices/new/form.tsx>) ·
[calculator-form.tsx:98](<../../../apps/web/src/app/staff/(protected)/stbvv/calculator-form.tsx>) ·
[filings-section.tsx:464](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>) ·
[new/page.tsx:526](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx>) ·
[filler.tsx:245](<../../../apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx>) ·
[billing-form.tsx:136](<../../../apps/web/src/app/staff/(protected)/clients/[id]/billing/billing-form.tsx>) ·
[plan-editor.tsx:155](../../../apps/web/src/components/bwa/plan-editor.tsx) ·
[plan-wizard.tsx:466](../../../apps/web/src/components/bwa/plan-wizard.tsx) ·
[custom-fields-form.tsx:105](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/custom-fields-form.tsx>) ·
[profil-formular.tsx:301](../../../apps/web/src/components/tcms/programm/profil-formular.tsx) ·
[STBVV-CALCULATION-001](../../fachkatalog/regeln/rechnungen/stbvv-calculation-001-gebuehrenkatalog.md)

### H11

**StBVV-Rechnung trägt den internen Prüfvermerk auf dem Beleg.**

Rechnungen, BWA und Lohn. Nachgestellt.

Jede aus dem StBVV-Rechner übernommene Rechnung trägt den internen Vermerk „Fachlicher Entwurf; vor
Versand … prüfen“ samt Kalkulations-ID auf der PDF und in der XRechnung. createFeeInvoice schreibt
ihn in das gedruckte Feld notes. Entwürfe lassen sich nicht bearbeiten, der Vermerk und der fest auf
leer gesetzte Leistungszeitraum sind vor dem Versand also nicht korrigierbar.

**Nachweis.**

createFeeInvoice (Tx gemockt) mit echtem Rechner, danach echte PDF- und XML-Generatoren. PDF:
'Hinweise Kalkulation 11111111-2222-4333-8444-555555555555 · STBVV-2026-08-31/TABLES-2025-07-01.
Fachlicher Entwurf; vor Versand Leistungszeitraum, Voraussetzungen, Vorschüsse und Angemessenheit
prüfen.' XML: derselbe Text als ram:IncludedNote. Im Code gibt es keine Bearbeitung von notes oder
Leistungszeitraum nach der Anlage. create-draft.test.ts:752 schreibt den Text fest, aber nur als
Bestandsabbild ohne Begründung; STBVV-CALCULATION-001 verlangt ihn nicht. Gestrichen: Der Enum-Code
in der Auslagenzeile ist bekannt (docs/reviews/2026-11-20-cvp-nachpruefung.md, Befund 6), und das
Rechnungsdatum als Ersatz für einen fehlenden Leistungszeitraum ist in fakturierung.md dokumentiert.
Versand selbst nicht ausgeführt. Gebührenrechner ist standardmäßig aus.

**Behebung.** notes bei der Übernahme leer lassen und den Vermerk nur in der Oberfläche oder im
Audit führen, den Leistungszeitraum im Übernahmeformular abfragen; Test, dass PDF und XML den
Vermerk nicht enthalten, und create-draft.test.ts:752 anpassen.

**Stellen.** [stbvv/service.ts:211](../../../apps/web/src/server/stbvv/service.ts) ·
[stbvv/service.ts:204](../../../apps/web/src/server/stbvv/service.ts) ·
[zugferd.ts:708](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[xrechnung.ts:319](../../../apps/web/src/server/invoicing/xrechnung.ts) ·
[create-draft.test.ts:752](../../../apps/web/src/server/invoicing/__tests__/create-draft.test.ts) ·
[STBVV-CALCULATION-001](../../fachkatalog/regeln/rechnungen/stbvv-calculation-001-gebuehrenkatalog.md)

### H12

**PDF-Rechnung nennt bei Reverse Charge und 0 % USt weder den Grund noch die USt-IdNr des
Empfängers.**

Rechnungen, BWA und Lohn. Nachgestellt.

Bei Reverse Charge oder steuerbefreiten Rechnungen zeigt die lesbare PDF nur „USt (0.00 %) 0,00 €“,
ohne Befreiungsgrund, Hinweis auf die Steuerschuldnerschaft oder USt-IdNr des Empfängers. Die
eingebettete XML enthält diese Angaben. generateZugferdPdf wertet reverseCharge, vatExemptionReason
und buyer.vatId nicht aus; die Beispielrechnung verdeckt das, weil der Hinweis dort im Betreff
steht.

**Nachweis.**

Beide Fälle mit neutralem Betreff „Beratung Juni 2026“ erzeugt. Reverse Charge, PDF: „Netto 200,00 €
USt (0.00 %) 0,00 € Brutto 200,00 €“; Steuerschuldnerschaft, Reverse, 13b und DE987654321 fehlen;
XML enthält CategoryCode AE, ExemptionReason „Steuerschuldnerschaft des Leistungsempfängers“ und die
USt-IdNr. Kleinunternehmer: „§ 19“ und „Kleinunternehmer“ fehlen in der PDF, stehen in der XML.
zugferd.ts enthält keine Verwendung von reverseCharge, vatExemptionReason oder buyer.vatId. Keine
dokumentierte Grenze gefunden; INV-VAT-TOTALS-001 verlangt bei 0 % „Kategorie E und Befreiungsgrund
ausgeben“. Mildernd: Beträge und eingebettete XML sind richtig, ein Hinweis lässt sich von Hand in
Betreff oder Notizen schreiben.

**Behebung.** Unter dem Summenblock den Befreiungsgrund bzw. den Hinweis auf die
Steuerschuldnerschaft aus derselben Quelle wie die XML drucken und bei Reverse Charge die USt-IdNr
des Empfängers ausgeben; PDF-Texttest mit neutralem Betreff für beide Fälle.

**Stellen.** [zugferd.ts:692](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:431](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[sample-fixture.ts](../../../apps/web/src/server/invoicing/sample-fixture.ts) ·
[INV-VAT-TOTALS-001](../../fachkatalog/regeln/rechnungen/inv-vat-totals-001-steuersummen.md)

### H13

**Vollmacht mit ausgewähltem Ansprechpartner lässt sich nie unterschreiben.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Wird eine Vollmacht für einen bestehenden Ansprechpartner angelegt, scheitert die Unterschrift
immer. Die Kanzlei-Benachrichtigung POA_SIGNED fehlt in der Positivliste der Datenbankfunktion für
Portal-Kontakte, deshalb rollt die gesamte Signatur zurück. Ohne ausgewählten Ansprechpartner
funktioniert sie.

**Nachweis.**

Eigener Lauf der Signatur-Action gegen eine Kopie der Demodatenbank: Vollmacht ohne Ansprechpartner
{„ok“:true}, Status SIGNED. Dieselbe Vollmacht mit signerContactId: „Die Signatur konnte nicht
sicher abgeschlossen werden…“, Status bleibt SENT, Log 42501 „Nicht freigegebene Portal-Notification
(POA_SIGNED:power_of_attorney)“. Die aktive DB-Funktion app.upsert_client_contact_notification führt
POA_SIGNED nicht in ihrer Positivliste. Das Formular bietet „Bestehender Kontakt (optional)“ regulär
an.

**Behebung.** POA_SIGNED mit der Ressource power_of_attorney per Migration in die Positivliste
aufnehmen und einen DB-Test ergänzen, der eine Vollmacht mit signerContactId bis SIGNED durchläuft.

**Stellen.**
[sign-actions.ts:468](<../../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
[sign-actions.ts:334](<../../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
[migration.sql:63](../../../packages/db/prisma/migrations/20260824030000_notification_client_contact_insert/migration.sql) ·
[new/form.tsx:71](<../../../apps/web/src/app/staff/(protected)/poa/new/form.tsx>) ·
[POA-SIGNING-CONFIRMATION-001](../../fachkatalog/regeln/vollmachten-und-signaturen/poa-signing-confirmation-001-token-und-email-code.md) ·
[POA-LIFECYCLE-001](../../fachkatalog/regeln/vollmachten-und-signaturen/poa-lifecycle-001-statusmaschine.md) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### H14

**Mandantenpostfach: Mandanten können keine Anlage senden.**

Mandantenportal, Postfach und Assistenten. Zweifach nachgestellt.

Bei eingeschaltetem Mandantenpostfach kann kein Mandant eine Anlage senden: Schon das Anlegen des
Upload-Entwurfs endet mit „Datenbankfehler.“ (30 von 30 Versuchen). Die App setzt die Frist auf ihre
aktuelle Uhrzeit plus genau 24 Stunden, der Trigger erlaubt höchstens 24 Stunden ab
Transaktionsbeginn, und der liegt immer etwas früher. Es klappt nur, wenn die App-Uhr der Datenbank
um etwa 10 bis 50 ms oder mehr nachgeht; im ausgelieferten Compose-Stack teilen sich beide eine Uhr.

**Nachweis.**

Eigener Vitest-Lauf mit der echten Action createInboxUploadBatchAction (ersetzt nur Session,
Rate-Limit, Logger, revalidatePath) gegen eigene DB, Rolle taxtronik_app: 30 von 30 Versuchen
scheitern, Oberfläche „Datenbankfehler.“, Log P0001 „Nur ein aktiver Portal-Kontakt darf einen
eigenen 24h-Batch erzeugen“. Die DB-Uhr ging dabei sogar 1,8 ms vor. Ein neuer Verlauf ohne Anlage
klappt.

Gibt es im Betrieb einen Weg, auf dem es gelingt?

- Nur wenn die App-Uhr nachgeht. Je 10 Versuche mit künstlich nachgehender App-Uhr: 1, 2 und 5 ms =
  0 Erfolge, 10 ms = 2, 20 ms = 4, 50 ms = 9, 200 ms = 10.
- Im ausgelieferten Compose laufen App und PostgreSQL im selben Stack auf einem Host
  (docker-compose.app.yml:76 zeigt auf postgres:5432), also mit derselben Uhr.
- Das Abschneiden auf Millisekunden hilft nicht: Zwischen BEGIN und new Date() liegen mehrere
  Abfragen (set_config, Einstellungen, Kontakt, Sperre, Zählung).
- Einen anderen Einstieg gibt es nicht. createPortalInboxUploadBatchTx hat genau einen Aufrufer, und
  der DB-Default (CURRENT_TIMESTAMP + 24 h) wird nur in Tests genutzt.

E2E deckt den Ablauf nicht ab:

- 18-portal-inbox.spec.ts sendet ausdrücklich ohne Anlage.
- inbox-composer-state.spec.ts:61 ersetzt die Action durch einen Stub.
- portal-inbox-rls.test.ts und portal-inbox-cleanup-db.test.ts legen den Batch ohne expiresAt an.
- docs/development/module/portal-inbox.md führt die „reale Upload-/Scanner-E2E“ selbst als offen.

Korrektur zum Erstbefund: „Verläufe ohne Anlage funktionieren“ gilt nur für neue Verläufe, Antworten
des Mandanten scheitern ebenfalls (siehe neuer Befund).

**Behebung.** expiresAt in createPortalInboxUploadBatchTx weglassen und den DB-Default nutzen; dazu
ein DB-Test, der die echte Funktion mit der App-Rolle für NEW_THREAD und REPLY aufruft.

**Stellen.** [portal-mutations.ts:314](../../../apps/web/src/server/inbox/portal-mutations.ts) ·
[inbox/constants.ts:50](../../../apps/web/src/server/inbox/constants.ts) ·
[app.portal_inbox_guard().sql:139](<../../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
[inbox/actions.ts:115](<../../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
[inbox-composer-state.spec.ts:61](../../../apps/e2e/tests/inbox-composer-state.spec.ts) ·
[docker-compose.app.yml:76](../../../infra/compose/docker-compose.app.yml) ·
[PORTAL-INBOX-SUBMISSION-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md)

### H15

**Mandantenpostfach: Mandanten können in einem bestehenden Verlauf nie antworten.**

Mandantenportal, Postfach und Assistenten. Zweifach nachgestellt.

Antwortet ein Mandant in einem bestehenden Verlauf, erscheint immer „Verlauf nicht gefunden.“; ihm
bleibt nur ein neues Anliegen. Die Funktion sperrt den Verlauf mit SELECT … FOR UPDATE. Unter RLS
liefert das nur Zeilen, die der Kontakt auch ändern dürfte, und für Portal-Kontakte gibt es auf
dieser Tabelle bewusst keine UPDATE-Policy. Die Steuer-Rückfragen im Portal rufen dieselbe Funktion
auf.

**Nachweis.**

addPortalInboxMessageTx sperrt den Verlauf mit SELECT … FOR UPDATE und bricht ab, wenn keine Zeile
zurückkommt (Zeile 512). Unter RLS liefert FOR UPDATE nur Zeilen, für die auch eine UPDATE-Policy
gilt. Portal-Kontakte haben auf portal_inbox_thread nur SELECT- und INSERT-Policies;
portal-mutations.ts begründet das selbst („Portal-Kontakte erhalten bewusst keine allgemeine
UPDATE-Policy“).

Ausgeführt mit den echten Actions und der App-Rolle:

- Kontakt legt einen Verlauf an: ok. Eigene Antwort darin: „Verlauf nicht gefunden.“
- Kanzlei antwortet: ok. Antwort des Mandanten darauf: wieder „Verlauf nicht gefunden.“
- Als Kontakt per SQL auf denselben Verlauf: SELECT 1 Zeile, FOR UPDATE 0 Zeilen, FOR SHARE 0
  Zeilen. Der direkte Insert der Nachricht ohne Sperre klappt.

Folge: Die Seite /portal/inbox/\[id\] bietet das Antwortformular an, der Dialog ist aber einseitig;
dem Mandanten bleibt nur ein neuer Verlauf. Auch das in der Regel beschriebene Umrouten einer
veralteten Zuweisung bei der nächsten Mandantennachricht wird so nie erreicht.
apps/web/src/server/fibu/taxone/rueckfragen.ts:151 ruft dieselbe Funktion auf (Bereich der anderen
Sitzung, nicht geprüft).

Kein Test bemerkt es: actions.test.ts und rueckfragen.test.ts mocken die Funktion,
18-portal-inbox.spec.ts prüft keine Portalantwort, inbox-composer-state.spec.ts ersetzt die Actions.
In den bisherigen Befundlisten nicht enthalten. Regel: PORTAL-INBOX-SUBMISSION-001.

Behebung: Zeilensperre durch eine Advisory-Sperre auf die Verlaufs-ID ersetzen (die Kanzleiwege
müssten sie dann ebenfalls nehmen) oder über eine enge SECURITY-DEFINER-Funktion sperren, keine
allgemeine UPDATE-Policy vergeben; dazu ein DB-Test mit der echten Funktion und ein E2E-Schritt für
die Mandantenantwort.

**Behebung.** Die Zeilensperre durch eine Advisory-Sperre auf die Verlaufs-ID ersetzen, die auch die
Kanzleiwege nehmen, oder über eine enge SECURITY-DEFINER-Funktion sperren; keine allgemeine
UPDATE-Policy vergeben. Dazu ein DB-Test mit der echten Funktion und ein E2E-Schritt für die
Mandantenantwort.

**Stellen.** [portal-mutations.ts:504](../../../apps/web/src/server/inbox/portal-mutations.ts) ·
[inbox/actions.ts:196](<../../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
[rueckfragen.ts:151](../../../apps/web/src/server/fibu/taxone/rueckfragen.ts) ·
[18-portal-inbox.spec.ts](../../../apps/e2e/tests/18-portal-inbox.spec.ts) ·
[PORTAL-INBOX-SUBMISSION-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md)

### H16

**Der Prüflink für Externe fällt nach einigen Tagen Betrieb dauerhaft aus.**

Betrieb, Worker und Audit. Nachgestellt.

Der Prüflink für Externe prüft die ganze Audit-Kette in einer Transaktion mit 15 s Limit. Jeder
RFC-3161-Anker kostet rund 17 ms, im Versuch brach die Prüfung mit 1.000 Ankern mit P2028 ab. Da
Anker laufend entstehen und nie gelöscht werden, fällt der Prüflink im Normalbetrieb dauerhaft aus;
der Restore-Test (120 s) hat dieselbe Bauart mit späterer Grenze (hochgerechnet).

**Nachweis.**

Eigene Kette in einer eigenen Datenbank, je Anker eine echte Prüfung eines GlobalSign-Tokens
(Repo-Fixture). 200 Anker: verifyChain 3.326 ms (16,6 ms je Anker), in withSystemContext ok. 1.000
Anker: ohne Transaktion ok in 16.137 ms, in withSystemContext Abbruch mit P2028 „The timeout for
this transaction was 15000 ms“. Grenze auf diesem Rechner bei etwa 930 Ankern. Anker entstehen bis
zu einmal je Minute und Mandant und sind per Trigger unlöschbar. Der Restore-Test nutzt dieselbe
Funktion mit 120 s Limit; dort nur hochgerechnet (ab etwa 7.000 Ankern), nicht ausgeführt.
CLI-Prüfung (ohne Transaktion) und tägliche Prüfung (Checkpoints) sind nicht betroffen, Daten gehen
nicht verloren.

**Behebung.** Kette in Segmenten mit je einer kurzen Transaktion prüfen (verifyChainSegment
existiert) und einen Test mit mehr Ankern ergänzen, als in das Transaktionslimit passen.

**Stellen.** [\[token\]/page.tsx:106](../../../apps/web/src/app/audit-verify/[token]/page.tsx) ·
[tenant-context.ts:116](../../../packages/db/src/tenant-context.ts) ·
[src/service.ts:692](../../../packages/evidence/src/service.ts) ·
[backup-drill.ts:411](../../../apps/worker/src/jobs/backup-drill.ts) ·
[AUDIT-VERIFY-ALERT-001](../../fachkatalog/regeln/audit-und-assurance/audit-verify-alert-001-prueflauf-und-alarm.md) ·
[BACKUP-DRILL-INTEGRITY-001](../../fachkatalog/regeln/audit-und-assurance/backup-drill-integrity-001-verifizierte-laufkopie.md)

### H17

**Wissenseditor löscht Markdown-Tabellen ohne Hinweis.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Enthält ein Wissensartikel eine Markdown-Tabelle, fehlt sie in der Inline-Ansicht. Nach dem ersten
getippten Zeichen oder einem Wechsel zu „Markdown“ ist sie auch aus dem Artikeltext verschwunden,
Speichern überschreibt den Artikel ohne Hinweis und ohne ältere Fassung. Ursache: Die Artikelanzeige
kann Tabellen, die Editor-Erweiterungen nicht; onUpdate und switchMode übernehmen getMarkdown()
ungeprüft. Aufgabenlisten verlieren ebenso ihren Haken-Zustand.

**Nachweis.**

Eigener jsdom-Test mit echtem ArticleEditor/Tiptap. Text „Vorher. | Frist | Dauer | ... Danach.“:
renderMarkdown zeigt &lt;table>, die Inline-Ansicht nur &lt;p>Vorher.&lt;/p>&lt;p>Danach.&lt;/p>.
Verstecktes Feld body ohne Eingabe unverändert; nach einem getippten Zeichen
„Vorher.\\n\\nDanach.!“, so auch im abgesendeten FormData, kein Alert. Bloßer Klick auf „Markdown“:
body = „Vorher.\\n\\nDanach.“. Aufgabenliste „- \[ \] offen/- \[x\] erledigt“ → „- \\n offen\\n- \\n
erledigt“, zweiter Durchlauf „- \\n\\n## offen\\n\\n erledigt“. updateArticleAction überschreibt
body direkt; das Modell KbArticle hat keine Versionen, das Audit enthält nur Titel und Status.
Tabellen sind im Kopfkommentar von lib/markdown.ts ausdrücklich als unterstützt genannt.

**Behebung.** Tabellen- und Aufgabenlisten-Erweiterung in knowledgeEditorExtensions aufnehmen (bis
dahin bei verlustbehaftetem Rundlauf nur die Quelltextansicht anbieten) und einen Rundlauftest über
alle Blockarten aus lib/markdown.ts ergänzen.

**Stellen.**
[rich-markdown-editor.tsx:362](<../../../apps/web/src/app/staff/(protected)/knowledge/rich-markdown-editor.tsx>) ·
[rich-markdown-editor.tsx:391](<../../../apps/web/src/app/staff/(protected)/knowledge/rich-markdown-editor.tsx>) ·
[knowledge-editor-extensions.ts:41](<../../../apps/web/src/app/staff/(protected)/knowledge/knowledge-editor-extensions.ts>) ·
[markdown.ts:143](../../../apps/web/src/lib/markdown.ts) ·
[knowledge/actions.ts:251](<../../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>)

## Mittel

### M1

**Dashboard „Letzte Aktivitäten“ zeigt Vorgänge und Kontaktnamen vertraulicher Mandanten allen
Mitarbeitenden.**

Sicherheit. Nachgestellt.

Das Dashboard-Widget „Letzte Aktivitäten“ (Standard-Layout) zeigt allen Mitarbeitenden die letzten
25 Audit-Einträge der Kanzlei samt vollem Namen der handelnden Kontakte. Damit werden auch
Kontaktname, Vorgangsart und Zeitpunkt vertraulicher Mandanten für Unbeteiligte sichtbar, weil die
Abfrage weder Rolle noch Mandantenzugriff prüft.

**Nachweis.**

Vertraulicher Mandant, Audit-Ereignis seines Kontakts, Widget als EMPLOYEE ohne Zuordnung gerendert.
Ausgabe: „Z2 Zugriff false“ und „Z2 Widget |Letzte Aktivitäten|gwg.invite.submitted|Mandant ·
Kontakt Vertraulich-Probe · GwG-Prüfung|21.12.26, 22:59|“. RLS auf audit_log prüft nur tenant_id.
Das Widget ignoriert das vorhandene clientAccess aus RenderCtx. FEATURES.md Z. 1686-1690 nimmt nur
„reine Zähler-KPIs ohne Namen“ vom Filter aus. DEFAULT_LAYOUT enthält recent_activity. Die
Audit-Seite verlangt requireStaffPage({ admin: true }). Eine dokumentierte Ausnahme wurde nicht
gefunden.

**Behebung.** Widget auf ADMIN/PARTNER beschränken oder Kontakt-Ereignisse über den Zugriffsfilter
begrenzen; Test: EMPLOYEE ohne Zuordnung sieht kein Ereignis und keinen Namen eines vertraulichen
Mandanten.

**Zu entscheiden.** Ob Mitarbeitende ohne Admin-Rolle das Widget gar nicht oder gefiltert sehen
sollen.

**Stellen.**
[list-widgets.tsx:24](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>) ·
[list-widgets.tsx:60](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>) ·
[widgets.ts:272](../../../apps/web/src/server/dashboard/widgets.ts) ·
[ACCESS-CLIENT-MODE-001](../../fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md)

### M2

**Vertrauliche Analyse: Titel und Dokumenttitel im Aktenregal sind auf der Detailseite für
Unbeteiligte sichtbar.**

Sicherheit. Nachgestellt.

Bei einer als vertraulich markierten Analyse kürzt die Detailseite den Sachverhalt, zeigt
Unbeteiligten mit Mandantenzugriff aber den echten Titel und die Dokumenttitel des Aktenregals; der
Link dorthin steht in der Zeitleiste. Auch das wörtliche Zitat einer delegierten Markierung ist über
die Wiedervorlagen des Mandanten lesbar, und die allgemeine Dokumentenliste führt die
Aktenregal-Dokumente mit Titel.

**Nachweis.**

Als EMPLOYEE ohne Zuweisung (Modus OPEN, normaler Mandant, Analyse vertraulich): Zeitleiste
„Subsumtion analysiert (vertraulich)“ mit Link auf die Detailseite. Diese liefert „Z3 Titel
Selbstanzeige Probe initial {„text“:"",„verdeckt“:true,„canWrite“:false} regal Selbstanzeige Probe
\[„Recherche Selbstanzeige.md“\]“; „Z3 Liste enthaelt Titel false“. Zusätzlich nach echter
delegateAction eines Admins an sich selbst: GET reminders als EMPLOYEE → 200 mit „Fundstelle:
Zeichen 0–14 („GEHEIMES ZITAT“)“. loadClientDocumentsPage gibt derselben Person ebenfalls „Recherche
Selbstanzeige.md“ aus. Gegenseite: Der Kommentar in subsumtion/page.tsx nennt den Titel „selbst
Inhalt“, timeline.md verlangt neutrale Titel. Fixture: Dokument direkt angelegt, Verfügbarkeit der
Risk-Engine gemockt.

**Behebung.** Detailseite bei verdeckt und ohne Zuweisung mit notFound() beenden, für Zugewiesene
Titel neutralisieren und Aktenregal ausblenden, in Delegationsnotizen vertraulicher Analysen kein
Zitat speichern; Seitentest mit unbeteiligter und zugewiesener Person.

**Zu entscheiden.** Ob Dokumente vertraulicher Analysen in der allgemeinen Dokumentenliste des
Mandanten erscheinen dürfen und was Zugewiesene vom Titel sehen.

**Stellen.**
[\[analysisId\]/page.tsx:244](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx>) ·
[\[analysisId\]/page.tsx:178](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx>) ·
[\[analysisId\]/page.tsx:75](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx>) ·
[managed-docs.ts:78](../../../apps/web/src/server/documents/managed-docs.ts) ·
[delegate-notes.ts:25](../../../apps/web/src/server/risk/delegate-notes.ts) ·
[reminders/route.ts:49](../../../apps/web/src/app/api/staff/clients/[id]/reminders/route.ts) ·
[_data.ts:456](<../../../apps/web/src/app/staff/(protected)/clients/[id]/_data.ts>) ·
[RISK-ARCHIVE-SNAPSHOT-001](../../fachkatalog/regeln/subsumtion-und-tcms/risk-archive-snapshot-001-archivstand.md)

### M3

**Entschlüsseltes SMTP-Passwort wird an den Browser ausgeliefert.**

Sicherheit. Nachgestellt.

Beim Öffnen der E-Mail-Einstellungen liefert der Server das entschlüsselte SMTP-Passwort als Prop an
die Client-Komponente; es steht damit im Klartext in der Seitenantwort, obwohl das Formular nur
wissen muss, ob ein Passwort hinterlegt ist. Betroffen sind nur Aufrufe durch ADMIN und PARTNER.

**Nachweis.**

saveSmtpAction mit Passwort „gb-Klartext-77“, dann MailSettingsPage() aufgerufen: props.initial
enthält „password“:„gb-Klartext-77“, in tenant_setting steht nur passwordEncrypted „v3:…“.
Zusätzlich ein Client-Element mit einem gleich aufgebauten initial-Objekt mit dem RSC-Serializer aus
Next (react-server-dom-webpack) ausgegeben:
„0:\[„$“,„$L2“,null,{„initial“:{…„password“:„gb-Klartext-77“…}}\]“, Props gehen also im Klartext an
den Browser. Im echten Browser nicht mitgeschnitten. smtp-form.tsx:39 braucht nur die Länge. Der
Kopf von smtp-settings.ts verlangt „in der UI-Schicht maskieren“, n8n/page.tsx:21 schließt
entschlüsselte Secrets ausdrücklich aus. Zugriff nur ADMIN/PARTNER.

**Behebung.** Wie bei n8n ein Browser-DTO ohne password, aber mit hasPassword übergeben und per Test
festhalten, dass die Seite kein Klartextpasswort in den Props trägt.

**Stellen.**
[mail/page.tsx:32](<../../../apps/web/src/app/staff/(protected)/admin/settings/mail/page.tsx>) ·
[smtp-form.tsx:39](<../../../apps/web/src/app/staff/(protected)/admin/settings/smtp-form.tsx>) ·
[smtp-settings.ts:91](../../../packages/mail/src/smtp-settings.ts) ·
[integrations/page.tsx:277](<../../../apps/web/src/app/staff/(protected)/admin/settings/integrations/page.tsx>)

### M4

**BWA-Planungen trotz abgeschaltetem Portal-Feature änderbar und löschbar.**

Sicherheit. Nachgestellt.

Mandanten können BWA-Planungen auch bei abgeschalteter Portalfunktion öffnen, ändern und löschen,
einschließlich der von der Kanzlei angelegten. Nur das Anlegen prüft den Schalter, und keine Aktion
prüft, wer den Plan erstellt hat.

**Nachweis.**

bwaView und bwaPlanning abgeschaltet: Anlegen wird mit „Diese Funktion ist im Mandantenportal nicht
aktiviert.“ abgelehnt. Die Detailseite eines Kanzleiplans rendert trotzdem samt Formular, das Ändern
liefert ok:true (Name und Status geändert, createdByType STAFF, updatedByType CLIENT_CONTACT), das
Löschen ebenfalls ok:true, der Plan ist weg. Der Mandant braucht dazu die Plan-ID, etwa aus einem
früheren Link. Bei eingeschaltetem bwaView führt die Übersicht dorthin.

**Behebung.** Den Funktionsschalter auch in Ändern, Löschen und Detailseite prüfen und Kanzleipläne
für Mandanten schreibschützen, mit Tests für abgeschaltete Funktion und Plan mit createdByType
STAFF.

**Zu entscheiden.** Dürfen Mandanten Kanzleipläne bei eingeschalteter Funktion ändern oder löschen?
Die Anwenderdoku sagt nur, dass eine Mandantenplanung keine Kanzleiplanung überschreibt.

**Stellen.**
[plan/actions.ts:56](<../../../apps/web/src/app/portal/(protected)/bwa/plan/actions.ts>) ·
[plan/actions.ts:86](<../../../apps/web/src/app/portal/(protected)/bwa/plan/actions.ts>) ·
[\[id\]/page.tsx:17](<../../../apps/web/src/app/portal/(protected)/bwa/plan/[id]/page.tsx>)

### M5

**nginx-Vorlage verliert unter /api/ alle festgenagelten Proxy-Header (Host,
X-Forwarded-For/-Host/-Proto).**

Sicherheit. Nachgestellt.

In der nginx-Vorlage verliert der Block „location /api/“ alle Proxy-Header, weil ein eigenes
proxy_set_header die geerbten ersetzt. Die App sieht für die meisten API-Aufrufe keine echte
Client-IP und übernimmt vom Aufrufer mitgeschickte Adressen. Nach Codelesung lassen sich so
IP-Limits umgehen, und mit TRUST_PROXY_REQUIRED=true bricht der Client-IP-Test Deploy und Update ab.

**Nachweis.**

nginx 1.27 mit der Vorlage (Upstream, Zertifikatspfad und Stapling angepasst) und Echo-Backend:
/staff/dashboard, /api/health und /api/n8n kommen richtig an. /api/health/client-ip,
/api/staff/documents/download und /api/auth/staff/session kommen mit Host „taxtronik_app“ und ohne
X-Forwarded-For, -Host, -Proto und X-Real-IP an; vom Client mitgeschickte Werte (203.0.113.99,
angreifer.example) werden durchgereicht. Nur gelesen: Mit TRUST_PROXY_REQUIRED=true nutzt
getClientIp diese frei wählbare Adresse; ohne Header kommt die Docker-Adresse an, und
smoke_client_ip bricht deploy (deploy.sh:289) und update (update.sh:376) ab. Legitime POSTs werden
nicht blockiert, CSRF wird nicht geöffnet (assertSameOrigin vergleicht zuerst mit den konfigurierten
URLs).

**Behebung.** Den vollständigen Header-Satz in „location /api/“ wiederholen oder per include
einbinden; Test der Vorlage mit nginx und Echo-Backend für jeden Location-Block.

**Stellen.** [taxtronik.conf.example:177](../../../infra/nginx/taxtronik.conf.example) ·
[deploy.sh:289](../../../scripts/ops/deploy.sh) · [update.sh:376](../../../scripts/ops/update.sh)

### M6

**Pin-Guard für CI-Actions sieht die Form `- uses:` nicht und meldet trotzdem OK.**

Sicherheit. Nachgestellt.

Der Guard für gepinnte CI-Actions übersieht die Schreibweise „- uses:“ und damit 55 der 77
Einbindungen, meldet aber, alle seien gepinnt. Eine neue Action mit Tag oder Branch käme so
unbemerkt in CI und Release. Aktuell sind alle Actions gepinnt.

**Nachweis.**

Kopie von Guard und Workflows: „uses:“ steht 55-mal in der Listenform „- uses:“ und 22-mal in
eigener Zeile. Mit „- uses: actions/checkout@v4“ in ci.yml und „- uses: fremd/action@main“ in
release.yml meldet der Guard „OK: alle CI-Actions sind per Commit-SHA gepinnt“, rc=0. Gegenprobe in
eigener Zeile (actions/cache@main): FEHLER, rc=1. Das Muster verlangt nur Leerraum vor „uses:“.
Derzeit ist keine Action ungepinnt.

**Behebung.** Muster um den optionalen Listenstrich erweitern und einen Guard-Test mit beiden
Schreibweisen ergänzen.

**Stellen.** [check-ci-actions-pinned.sh:22](../../../scripts/check-ci-actions-pinned.sh) ·
[ci.yml:118](../../../.forgejo/workflows/ci.yml)

### M7

**Anonymisierung vor dem Rechercheversand lässt gängige Schreibweisen bekannter Personendaten
durch.**

Sicherheit. Nachgestellt. Teilweise bestätigt.

Vor dem Rechercheversand ersetzt die Anonymisierung nur exakte Schreibweisen: Genitiv, Nachname
allein, gängige Steuernummernformate, die IdNr, Beträge ohne Tausenderpunkt und Telefonnummern
bleiben im Klartext, „12500,50 €“ wird nur halb ersetzt. Die Regel dokumentiert die Grenzen
allgemein und verlangt eine manuelle Vorschau, sagt aber die Ersetzung bekannter Stammdaten zu.

**Nachweis.**

Eigene Aufrufe des Anonymisierers. Ersetzt: exakter Name, 12/345/67890, 1.500,00 €, 01.04.2026,
gruppierte IBAN. Nicht ersetzt: Genitiv, Nachname allein, „Nachname, Vorname“, NFD-Schreibweise,
123/4567/8901, 13-stellige Steuernummer, IdNr, 1500 €, 250000 EUR, EUR 1.500,00, 1,5 Mio. €,
Telefonnummern, ISO-Datum, klein geschriebene IBAN; „12500,50 €“ wird zu „12500,\[BETRAG_1\]“.
Entkräftet: Umbrüche im Namen löst reflowProse im Weg über Volltext und Auszug auf. Die Regel nennt
das Verfahren ausdrücklich unvollständig und verlangt eine manuelle Vorschau.

**Behebung.** Namensbestandteile und Beugungen bekannter Personen sowie die fehlenden Nummern-,
Betrags- und Datumsformate ergänzen, Text vorher Unicode-normalisieren; Tabellentest mit den
genannten Schreibweisen.

**Stellen.** [anonymize.ts:88](../../../apps/web/src/server/risk/anonymize.ts) ·
[research.ts:168](../../../apps/web/src/server/risk/research.ts) ·
[RISK-EXTERNAL-ANONYMIZATION-001](../../fachkatalog/regeln/subsumtion-und-tcms/risk-external-anonymization-001-rechercheversand.md)

### M8

**Mandanten-Anonymisierung lässt Rechercheaufträge, Klartext-Mapping, Ergebnisse und Analysetitel
stehen.**

Sicherheit. Nachgestellt.

Die Mandanten-Anonymisierung leert bei Risikoanalysen nur Sachverhalt und Markierungszitate.
Analysetitel, Rechercheaufträge samt Klartext-Zuordnung der Platzhalter und Rechercheergebnisse
behalten den Namen. Die Regel nennt Risikoanalysen als Umfang und führt die Vollständigkeit der
Feldliste als offene Frage.

**Nachweis.**

anonymizeClientSideTablesInTx auf einen Testmandanten: sourceText und matchedText sind leer,
unverändert bleiben risk_analysis.title „Selbstanzeige Anna Muster G“, der Rechercheauftrag mit
Titel, Prompt und mapping {„\[MANDANT\]“:„Anna Muster G“} sowie der Ergebnistext. Im Code von
server/dsgvo und der Retention-Action gibt es keinen Zugriff auf die Recherchetabellen.

**Behebung.** Titel, Rechercheauftrag (title, prompt, anonymized_payload, mapping) und Ergebnisse in
die Redaktion aufnehmen und app.guard_risk_analysis_archive für das Leeren des Titels archivierter
Analysen erweitern; DB-Test, der nach dem Lauf keinen Klarnamen mehr findet.

**Zu entscheiden.** Fachlich festlegen, ob Rechercheaufträge und -ergebnisse geleert oder gelöscht
werden; die Regel lässt die Vollständigkeit der Feldliste offen.

**Stellen.**
[anonymize-client-data.ts:175](../../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
[anonymize-client-data.ts:182](../../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
[DSGVO-MANDATE-ANONYMIZATION-001](../../fachkatalog/regeln/datenschutz/dsgvo-mandate-anonymization-001-mandatsende.md)

### M9

**Veraltetes Stammdaten-Formular hebt die Vertraulich-Markierung eines Mandanten still auf.**

Sicherheit. Nachgestellt.

Speichert ein Admin die Verwaltungsfelder eines Mandanten aus einem veralteten Formular, hebt er
eine inzwischen gesetzte Vertraulich-Markierung ohne Hinweis wieder auf und überschreibt die
Akten-Notiz. Nicht zugeordnete Mitarbeiter haben danach wieder Zugriff. saveAdminFieldsAction
schreibt immer alle Felder und vergleicht nicht mit dem geladenen Stand; die Modul-Einstellungen
verhalten sich genauso.

**Nachweis.**

Eigener Vitest-Fall mit echter saveAdminFieldsAction und canAccessClient gegen eigene DB (gemockt:
Anmeldung, next/cache, n8n, Mailanstoß). Ausgangslage: vertraulich=false, nicht zugeordneter
Mitarbeiter hat Zugriff. Admin 2 setzt vertraulich und ergänzt die Notiz: {ok:true}, Zugriff false.
Admin 1 speichert mit altem Formularstand: {ok:true}, Zugriff true, Zeile {vertraulich:false,
internalNotes:„alt“, priority:„A“}. Code:
`vertraulich: isAdmin ? (parsed.data.vertraulich ?? false) : before.vertraulich` (Z. 80), danach
unbedingtes Update (Z. 83). Das steuerliche Formular daneben verlangt expectedRevision
(tax-actions.ts:11). Die Nebenstelle ist ebenfalls ausgeführt: saveModulesAction mit altem
Formularstand schaltete das vom anderen Admin gerade aktivierte Modul risk wieder ab (true, danach
false, beide Male ok).

**Behebung.** Revision wie in tax-actions.ts mitsenden, unter Zeilensperre vergleichen und bei
Abweichung ablehnen; Regressionstest mit zwei Admins, bei dem das alte Formular abgewiesen wird und
vertraulich gesetzt bleibt.

**Stellen.**
[edit/actions.ts:83](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[edit/actions.ts:80](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[modules-actions.ts:72](<../../../apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts>) ·
[ACCESS-CLIENT-MODE-001](../../fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md)

### M10

**Bescheid mit nur angegebenem Postaufgabetag erhält keinerlei Kontrolltermin.**

Fristen, Bescheide und Kalender. Nachgestellt.

Ein Postbescheid mit nur angegebenem Aufgabetag, der Vorgabe im Formular, erhält weder
Einspruchsfrist noch internen Prüftermin und erscheint deshalb weder im Kontrollbuch noch in den
Erinnerungen. Mit weniger Angaben („nur Bescheiddatum“) entsteht dagegen ein interner Risikotermin.
Der Punkt ist schon in der Nachprüfung vom 20.11.2026 als offen vermerkt.

**Nachweis.**

Echte Action: Post mit angegebenem, nicht belegtem Aufgabetag (CLAIMED, Vorgabe im Formular) ergibt
MANUAL_REVIEW ohne Einspruchsfrist und ohne internen Termin. „Nur Bescheiddatum“ ergibt RISK_ONLY
mit internem Termin 30.12.2026, belegter Aufgabetag CALCULATED 30.12.2026. Die Kontrollbuchquelle
verlangt internalRiskDeadline, reminders-daily verlangt CALCULATED. Mildernd: Dashboard „Ungeprüfte
Bescheide“ und Bescheidliste zeigen den Fall.

**Behebung.** Für MANUAL_REVIEW einen als ungeprüft gekennzeichneten internen Prüftermin setzen oder
diese Bescheide ohne Datum ins Kontrollbuch aufnehmen; Test mit der Formularvorgabe bis zur
Kontrollbuchzeile.

**Zu entscheiden.** Ob bei nicht belegtem Aufgabetag ein Risikotermin ausgegeben werden darf; der
Regeltext bindet ihn bisher an die ausdrückliche Grundlage „nur Bescheiddatum“.

**Stellen.** [legal-assessments.ts:451](../../../packages/tax/src/legal-assessments.ts) ·
[interne-prueftermine.ts:34](../../../apps/web/src/server/fristen/quellen/interne-prueftermine.ts) ·
[reminders-daily.ts:733](../../../apps/worker/src/jobs/reminders-daily.ts) ·
[2026-11-20-cvp-nachpruefung.md:149](../../../docs/reviews/2026-11-20-cvp-nachpruefung.md) ·
[TAX-NOTICE-APPEAL-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-notice-appeal-001-einspruchsfrist-regelfall.md) ·
[TAX-CONTROL-STATUS-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md)

### M11

**Gruppenseite nennt eine einzige Fälligkeit für Mandanten mit verschiedenen Fristen.**

Fristen, Bescheide und Kalender. Nachgestellt.

Die Gruppenseite nennt im Kopf die Fälligkeit des ersten Eintrags für alle Mandanten, obwohl
Dauerfristverlängerung oder Beratung zu verschiedenen Fälligkeiten derselben Periode führen. Die
Zeilen zeigen kein eigenes Datum, eine abweichende Frist ist also nicht erkennbar.

**Nachweis.**

Seite mit zwei Mandanten derselben Gruppe gerendert, Fälligkeiten 10.02.2027 und 10.03.2027
(Dauerfrist). Ausgabe: „Periode 2027-01 · fällig am 10.2.2027 · 2 Mandanten“; die Zeilen zeigen nur
Name, Status und Versandtag. Der 10.03. steht nirgends auf der Seite.

**Behebung.** Fälligkeit je Zeile anzeigen und im Kopf bei mehreren Daten den Zeitraum nennen;
Rendertest mit zwei Mandanten mit und ohne Dauerfrist.

**Stellen.**
[group/page.tsx:164](<../../../apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx>) ·
[TAX-CONTROL-STATUS-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md)

### M12

**Mandatsende stoppt Steuertermine, automatische Anforderungen und n8n-Erinnerungen nicht.**

Fristen, Bescheide und Kalender. Nachgestellt. Teilweise bestätigt.

Nach dem Mandatsende erzeugt der Tageslauf weiter Steuertermine und automatische Anforderungen, weil
er nur allowActive prüft. Die Überfälligkeitsliste für n8n prüft weder Mandatsende noch Sperre und
liefert beide Fälle für Erinnerungen aus. Der direkte Mailversand ist geschützt, und die Regel
beschreibt die fehlende zentrale Sperre als bekannte Grenze.

**Nachweis.**

Materialisierung am 21.12.2026 für einen Mandanten mit mandateEndedAt 30.11.2026: drei neue
Steuertermine und eine offene automatische Anforderung, genau wie beim laufenden Mandat.
getOverdueRequestsForTenant liefert am 12.01.2027 den beendeten und auch einen gesperrten Mandanten
(allowActive=false). Entkräftet: Der SMTP-Weg filtert beide Felder (dispatch.ts:481), die
n8n-Vorlage ist im Auslieferungsstand inaktiv, und CLIENT-MANDATE-LIFECYCLE-001 benennt die fehlende
zentrale Sperrwirkung ausdrücklich.

**Behebung.** mandateEndedAt in materialize.ts und dazu allowActive und anonymizedAt in
getOverdueRequestsForTenant filtern; DB-Test mit laufendem, beendetem und gesperrtem Mandanten.

**Zu entscheiden.** Ob nach dem Mandatsende noch Termine für Zeiträume vor dem Ende entstehen sollen
und was mit bereits offenen Anforderungen geschieht.

**Stellen.** [materialize.ts:464](../../../packages/tax/src/materialize.ts) ·
[materialize.ts:247](../../../packages/tax/src/materialize.ts) ·
[operations.ts:23](../../../apps/web/src/server/n8n/operations.ts) ·
[dispatch.ts:481](../../../packages/mail/src/dispatch.ts) ·
[CLIENT-MANDATE-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/client-mandate-lifecycle-001-mandatsende.md) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md)

### M13

**Mandatsübergabe lässt laufende Klagefristen weg; auch die Tageserinnerung kennt nur
Einspruchsfristen.**

Fristen, Bescheide und Kalender. Nachgestellt.

Die Mandatsübergabe lässt Bescheide weg, deren Einspruch zurückgewiesen wurde, obwohl gerade dann
die Klagefrist läuft; sie fehlen auf der Seite und im PDF-Protokoll. Bei
Teil-Einspruchsentscheidungen erscheint nur die alte Einspruchsfrist. Das Fristenkontrollbuch zeigt
beide Fristen im selben Datenbestand als offen; eine Tageserinnerung zur Klagefrist gibt es nicht.

**Nachweis.**

Eigene DB-Kopie, zwei Bescheide mit Klagefrist 11.01.2027, eine Transaktion. offboardingSourceTx
liefert nur EST 2023 (TEILEINSPRUCHSENTSCHEIDUNG) mit appealDeadline 2026-07-06; EST 2024
(ZURUECKGEWIESEN) fehlt. loadKontrollbuch zeigt beide als offene KLAGEFRIST.
notice-transition.ts:505 setzt appealResolvedAt bei ZURUECKGEWIESEN, offboarding.ts:86 filtert genau
darauf; pdf.ts:157 gibt nur appealDeadline aus. In apps/worker/src kommt klageDeadline nicht vor.
CLIENT-OFFBOARDING-001 nennt „Bescheid-/Einspruchskontrollen“ ohne Aussage zur Klagefrist. Dämpfend:
Modul mandateOffboarding ist standardmäßig aus (tenant-modules.ts:69), das Formular verlangt einen
Vermerk und die Bestätigung geprüfter Fristen.

**Behebung.** Die offenen Bescheidfristen der Übergabe aus den Quellen des Kontrollbuchs beziehen
und klageDeadline in Snapshot, Seite und PDF aufnehmen, Regeltext CLIENT-OFFBOARDING-001 und einen
DB-Test für ZURUECKGEWIESEN und TEILEINSPRUCHSENTSCHEIDUNG im selben Commit ergänzen.

**Zu entscheiden.** Soll die Klagefrist neben der Anzeige im Kontrollbuch auch eine Tageserinnerung
erhalten? Das muss fachlich festgelegt und im Katalog dokumentiert werden.

**Stellen.** [offboarding.ts:85](../../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
[notice-transition.ts:499](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-transition.ts>) ·
[pdf.ts:154](../../../apps/web/src/server/mandate-expansion/pdf.ts) ·
[klagefristen.ts:59](../../../apps/web/src/server/fristen/quellen/klagefristen.ts) ·
[CLIENT-OFFBOARDING-001](../../fachkatalog/regeln/mandat-und-zugriff/client-offboarding-001-gepruefte-uebergabe.md) ·
[TAX-CONTROL-STATUS-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md)

### M14

**Veralteter Termindialog setzt einen verschobenen Termin still zurück und mailt dem Mandanten die
alte Zeit.**

Fristen, Bescheide und Kalender. Nachgestellt.

Hat jemand den Kalender noch mit dem alten Stand offen und ergänzt im Termindialog nur eine Notiz,
wird eine inzwischen von anderer Seite vorgenommene Verschiebung ohne Hinweis zurückgesetzt. Mit dem
vorbelegten Häkchen geht dem Mandanten eine Mail „Terminänderung“ mit der alten Zeit zu. Ursache:
updateAppointmentTx schreibt alle Formularfelder ohne Vergleich mit dem angezeigten Stand.

**Nachweis.**

Eigene Datenbank, echte updateAppointmentAction: Termin 10:00, B speichert 14:00 →
{ok:true,clientMails:1}; danach A mit dem alten Formularstand 10:00 und nur neuer Notiz →
{ok:true,clientMails:1}, startsAt wieder 09:00Z (10:00 Berlin), zweiter mail_outbox-Eintrag purpose
„appointment-changed“, QUEUED, startsAt „20.01.2027, 10:00“. WHERE prüft nur status&lt;>CANCELLED
(actions.ts:398). Der Kalender fehlt in LIVE_REFRESH_ROUTES, das Häkchen ist bei vorhandenem
Empfänger vorbelegt (edit-appointment-dialog.tsx:111). Tests decken nur die zwischenzeitliche Absage
ab. MAIL-OUTBOX-001 verwirft nur Mails, die vom gespeicherten Stand abweichen; der ist hier bereits
falsch. Verwandt mit N58, aber anderer Einstieg mit Außenwirkung. Den veralteten Dialogstand habe
ich als Formulardaten nachgebildet, nicht mit zwei Browsern.

**Behebung.** updatedAt des angezeigten Termins als verstecktes Feld mitsenden, in die
WHERE-Bedingung aufnehmen und bei Abweichung mit „Der Termin wurde inzwischen geändert“ ablehnen;
Test mit zwei nacheinander gespeicherten Ständen.

**Stellen.**
[calendar/actions.ts:397](<../../../apps/web/src/app/staff/(protected)/calendar/actions.ts>) ·
[calendar/actions.ts:325](<../../../apps/web/src/app/staff/(protected)/calendar/actions.ts>) ·
[edit-appointment-dialog.tsx:111](<../../../apps/web/src/app/staff/(protected)/calendar/edit-appointment-dialog.tsx>) ·
[edit-appointment-dialog.tsx:246](<../../../apps/web/src/app/staff/(protected)/calendar/edit-appointment-dialog.tsx>) ·
[MAIL-OUTBOX-001](../../fachkatalog/regeln/mandat-und-zugriff/mail-outbox-001-mandantenmail-zustellung.md)

### M15

**Rechnungsliste ist nach zufälliger UUID sortiert; neue Rechnungen stehen verstreut auf den
Seiten.**

Rechnungen, BWA und Lohn. Nachgestellt.

Die Rechnungsliste sortiert und blättert nach der zufälligen UUID. Die Reihenfolge ist damit
beliebig, und ab mehr als 50 Rechnungen kann eine eben erstellte auf irgendeiner Folgeseite stehen
(im Versuch lagen nur 20 der 50 neuesten auf Seite 1). Ein ungültiger cursor-Wert in der URL führt
zu einem Serverfehler.

**Nachweis.**

120 Rechnungen mit aufsteigendem Datum, echte Seite gerendert: „Z6 Seite 1 50 \[P-072, P-110, P-056,
P-070, P-012, ...\] davon neueste 50 20“. „?cursor=abc“ wirft „invalid input syntax for type uuid:
„abc““ aus der Seite. invoice.id stammt aus gen_random_uuid(). Die übrigen orderBy-id-desc-Stellen
in apps/web lesen auditLog mit fortlaufender BigInt-ID und sind unkritisch. Kein Test und kein
Kommentar begründet die Sortierung.

**Behebung.** Nach issueDate desc, id desc sortieren, einen passenden zusammengesetzten Cursor (oder
skip/take) verwenden und ihn validieren; Seitentest gegen PostgreSQL für Reihenfolge, Blättern und
ungültigen Cursor.

**Stellen.** [invoices/page.tsx:46](<../../../apps/web/src/app/staff/(protected)/invoices/page.tsx>) ·
[invoices/page.tsx:35](<../../../apps/web/src/app/staff/(protected)/invoices/page.tsx>)

### M16

**Korrekturbeleg heißt in der PDF „Rechnung“ und fordert zur Zahlung auf.**

Rechnungen, BWA und Lohn. Nachgestellt.

Der Korrekturbeleg heißt in der PDF „Rechnung &lt;Nr>“ und fordert trotz negativem Betrag mit IBAN
und Verwendungszweck zur Zahlung auf. War das Original bezahlt, steht zusätzlich der interne
Bearbeitungsvermerk der Kanzlei auf dem Beleg. generateZugferdPdf unterscheidet Typ 384 nicht, und
cancelInvoice schreibt den Vermerk in das gedruckte Feld notes.

**Nachweis.**

Korrekturbeleg über toXRechnungInvoice (Typ 384) erzeugt. PDF: 'Rechnung 2026-0044 Storno zu
2026-0042: Beratung … Brutto -119,00 € Hinweise Original war bereits BEZAHLT —
Rückzahlung/Zahlungsrückabwicklung gesondert veranlassen (kein automatischer Zahlungsfluss). Zahlung
bitte auf folgendes Konto: Commerzbank IBAN: …'. „Korrekturrechnung“ und „Stornorechnung“ fehlen.
INV-STORNO-REFERENCE-001 dokumentiert nur das verbleibende „Fällig am“. Mildernd: Der Betreff nennt
Storno und Originalnummer, die Beträge sind negativ.

**Behebung.** Bei Typ 384 Titel und PDF-Metadatentitel als Korrekturbeleg mit Originalnummer
ausgeben, Fälligkeit und Zahlungsblock weglassen, den Rückzahlungsvermerk intern führen;
PDF-Texttest für einen Storno nach Zahlung.

**Stellen.** [zugferd.ts:727](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:633](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:784](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:594](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[invoices/actions.ts:703](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[INV-STORNO-REFERENCE-001](../../fachkatalog/regeln/rechnungen/inv-storno-reference-001-korrekturbeleg.md)

### M17

**Nach Abbruch eines Korrekturbeleg-Entwurfs lässt sich die Originalrechnung nie mehr stornieren.**

Rechnungen, BWA und Lohn. Nachgestellt.

Wird der Entwurf eines Korrekturbelegs abgebrochen, lässt sich die Originalrechnung in der Anwendung
nicht mehr stornieren: Jeder weitere Versuch endet mit „Der vorhandene Korrekturbeleg wurde
abgebrochen“, das Original bleibt aktiv. cancelInvoice findet den abgebrochenen Beleg weiterhin, und
der Unique-Index verhindert einen zweiten.

**Nachweis.**

cancelInvoiceAction und markSentAction gegen eigene DB, Archivergebnis gemockt: 1) Storno bei
unvollständiger Anschrift: „Korrekturbeleg nicht versendet; Original bleibt aktiv …“, Entwurf DRAFT. 2)
Entwurf abbrechen: ok, CANCELLED. 3) Original erneut stornieren bei funktionierendem Archiv: „Der
vorhandene Korrekturbeleg wurde abgebrochen. Bitte fachlich prüfen.“, Original bleibt SENT. 4)
Abgebrochenen Beleg senden: „Statuswechsel CANCELLED → SENT ist nicht zulässig.“ Der Index
invoice_storno_of_unique hat keine Statusbedingung. Der Abbruch des Entwurfs ist in der Regel
ausdrücklich erlaubt, die Sackgasse danach nicht beschrieben.

**Behebung.** Entweder den Abbruch von Korrekturbeleg-Entwürfen sperren (erneutes Versenden genügt)
oder abgebrochene Belege in Suche und Unique-Index ausnehmen; DB-Test Storno, Abbruch, erneuter
Storno.

**Zu entscheiden.** Soll ein Korrekturbeleg-Entwurf abbrechbar bleiben (dann zweiter Beleg je
Original möglich) oder nur erneut versendet werden können?

**Stellen.**
[invoices/actions.ts:671](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:667](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[\[id\]/page.tsx:41](<../../../apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx>) ·
[migration.sql:11](../../../packages/db/prisma/migrations/20260801003300_invoice_storno_unique/migration.sql) ·
[INV-STORNO-REFERENCE-001](../../fachkatalog/regeln/rechnungen/inv-storno-reference-001-korrekturbeleg.md)

### M18

**Addison-CSV in Latin-1 verliert „Vorläufiges Ergebnis“ ohne Warnung.**

Rechnungen, BWA und Lohn. Nachgestellt.

Eine Addison-Kompakt-CSV in Latin-1 wird als erfolgreich importiert, aber ohne „Vorläufiges
Ergebnis“; Ergebnis- und Margenkennzahl bleiben leer, eine Warnung fehlt. Der Browser liest die
Datei immer als UTF-8, und die Spaltenerkennung kennt den dadurch zerstörten Umlaut nicht. Auch
nicht lesbare Beträge (z. B. „300,00-“) entfallen ohne Warnung.

**Nachweis.**

parseAddisonBwaCompactCsv ausgeführt. UTF-8: Positionen 1990, 2995, 3030, 3150, 3250, result 200.
Dieselbe Datei als Latin-1-Bytes, wie file.text() als UTF-8 dekodiert: 3250 fehlt, result,
resultBeforeTax und resultMargin null, warnings \[\]. Betrag „300,00-“: Position 3030 fehlt,
warnings \[\]. Der Kommentar in Z. 274 rechnet mit Latin-1; tolerant ist nur „summeerl“. Nicht
belegt ist, dass Addison nachgestellte Minuszeichen tatsächlich exportiert.

**Behebung.** Datei als Bytes lesen, streng als UTF-8 und sonst als Windows-1252 dekodieren, für
fehlende Standardspalten und nicht leere, unlesbare Beträge warnen (leere Zellen weiterhin ohne
Warnung); Parser-Test mit Latin-1-Bytes.

**Stellen.** [addison-parser.ts:252](../../../apps/web/src/server/bwa/addison-parser.ts) ·
[addison-parser.ts:35](../../../apps/web/src/server/bwa/addison-parser.ts) ·
[addison-parser.ts:274](../../../apps/web/src/server/bwa/addison-parser.ts) ·
[import-form.tsx:49](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/import-form.tsx>) ·
[BWA-IMPORT-MAPPING-001](../../fachkatalog/regeln/bwa-und-planung/bwa-import-mapping-001-strukturimport.md)

### M19

**Mail zur Fremdrechnung: Rechnungsadresse ignoriert, Betrag unformatiert, n8n-Ereignis je
Empfänger.**

Rechnungen, BWA und Lohn. Nachgestellt. Teilweise bestätigt.

Beim Hochladen einer Fremdrechnung steht der Betrag unformatiert in der Mandantenmail („über 1234.5
€“). Hat der Mandant keinen Kontakt mit aktiver Benachrichtigung, geht auch bei hinterlegter
Rechnungsadresse keine Mail hinaus, die Rechnung gilt trotzdem ohne Hinweis als versendet. Das
n8n-Ereignis invoice.due hängt an jeder einzelnen Mail und wird im Versandmodus BOTH je Empfänger
ausgelöst; der In-App-Weg macht alle drei Punkte anders.

**Nachweis.**

Beide Wege gegen eigene DB (Speicherung gemockt, Versandaufträge echt), Mandant mit Rechnungsadresse
und zwei Kontakten, 1.234,50 €. IN_APP: 3 Aufträge inkl. rechnung@example.test, „1.234,50 €“, ein
Ereignis invoice.due. EXTERNAL: 2 Aufträge nur an Kontakte, „über 1234.5 €“, jeder Auftrag mit
eigenem n8nEvent invoice.due. Ohne Kontakt mit Opt-in, aber mit Rechnungsadresse: ok:true, 0
Aufträge. Entkräftet: Der Empfängerkreis „aktive Kontakte mit Opt-in“ ist dokumentiert
(fakturierung.md:75, anwenderdoku/rechnungen.md:125). Die Ereignisse werden laut dispatch.ts nur im
Versandmodus BOTH ausgelöst, die Vorgabe ist APP (gelesen). Das ISO-Datum steht nicht im
Standardtext und ist gestrichen.

**Behebung.** Empfänger, Mailvariablen und Ereignis beider Wege aus einer gemeinsamen Funktion
bilden (Betrag mit fmtEUR, Ereignis einmal je Rechnung) und bei null Empfängern warnen; Action-Test
mit Rechnungsadresse, zwei Kontakten und ohne Kontakt.

**Zu entscheiden.** Soll die Rechnungsadresse des Mandanten auch im Extern-Modus angeschrieben
werden? Die Dokumentation nennt bisher nur Kontakte mit Opt-in.

**Stellen.**
[invoices/actions.ts:1048](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:1052](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:883](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:371](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[dispatch.ts:281](../../../packages/mail/src/dispatch.ts)

### M20

**Eigene Mailvorlage je Rechnungstyp lässt sich nicht auswählen.**

Rechnungen, BWA und Lohn. Nachgestellt.

Eine selbst angelegte Mailvorlage lässt sich keinem Rechnungstyp zuordnen: Die Auswahl zeigt nur
Vorlagen mit Slug, die Vorlagenverwaltung vergibt aber keinen. Auch das im Hinweis genannte
allgemeine Rechnungs-Template gibt es nicht, verschickt wird immer der eingebaute Text.

**Nachweis.**

saveEmailTemplateAction gegen eigene DB: Vorlage „Honorarrechnung“ angelegt (ok:true), gespeichert
mit slug null, active true. Danach die Seite Rechnungstypen ausgeführt: emailTemplates = \[\]. Der
Filter „!!t.slug“ schließt sie aus, das Speicherschema kennt kein Feld slug. Slugs entstehen nur in
fünf Migrationen; keine enthält eine Rechnungsvorlage, „invoice-sent“ wird nirgends angelegt. Seite
und Anwenderdoku (rechnungen.md:122) sagen die eigene Vorlage je Rechnungstyp zu.

**Behebung.** Rechnungstyp über die Vorlagen-ID verknüpfen (oder beim Anlegen einen Slug vergeben)
und nur Rechnungsvorlagen anbieten; Test: angelegte Vorlage erscheint in der Auswahl und wird beim
Upload verwendet.

**Stellen.**
[invoice-categories/page.tsx:50](<../../../apps/web/src/app/staff/(protected)/admin/invoice-categories/page.tsx>) ·
[email-templates/actions.ts:56](<../../../apps/web/src/app/staff/(protected)/admin/email-templates/actions.ts>) ·
[editor.tsx:187](<../../../apps/web/src/app/staff/(protected)/admin/invoice-categories/editor.tsx>) ·
[invoices/actions.ts:1040](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>)

### M21

**Ergebnis der ELSTER-Kontoabfrage wird gespeichert, aber nirgends angezeigt.**

Rechnungen, BWA und Lohn. Nachgestellt.

Nach einer erfolgreichen ELSTER-Kontoabfrage meldet das Formular „Ergebnis siehe Historie unten“,
die Historie zeigt aber nur Metadaten und den Status OK. Das gespeicherte Ergebnis ist nirgends in
der Anwendung einsehbar.

**Nachweis.**

Erfolgreiche Abfrage mit result „ERGEBNIS-MARKE 1.234,56“ in eigener DB angelegt und die Seite
gerendert: Zeile sichtbar, Status OK sichtbar, Ergebnis nicht enthalten, Nutzdatenticket nicht
enthalten. elsterKontoabfrage wird im Produktivcode nur in elster/actions.ts:218 (create) und
elster/page.tsx:53 (findMany) verwendet. Eine Abfrage über die ELSTER-Bridge habe ich nicht
ausgeführt. eric-integration.md führt das Einhängen in das Fristenmodul und den Abschlusstest der
Stufe 2 als offen, nicht aber die fehlende Anzeige.

**Behebung.** Ergebnis je Historienzeile aufklappbar anzeigen oder bis dahin den Erfolgstext
berichtigen; Rendertest mit gespeichertem Ergebnis.

**Stellen.**
[elster/page.tsx:146](<../../../apps/web/src/app/staff/(protected)/clients/[id]/elster/page.tsx>) ·
[kontoabfrage-form.tsx:245](<../../../apps/web/src/app/staff/(protected)/clients/[id]/elster/kontoabfrage-form.tsx>) ·
[elster/actions.ts:218](<../../../apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts>)

### M22

**Auswertungen: Umsatz des laufenden Jahres zählt Rechnungen vom 31.12. des Vorjahres mit.**

Rechnungen, BWA und Lohn. Nachgestellt.

„Umsatz lfd. Jahr“ und die Rangliste der umsatzstärksten Mandanten zählen Rechnungen vom 31.12. des
Vorjahres mit. Ursache: Der Jahresbeginn entsteht in Berliner Serverzeit, liegt damit in UTC noch am
31.12. und wird gegen eine reine Datumsspalte verglichen. Außerdem gehen Rechnungsentwürfe in den
Umsatz ein.

**Nachweis.**

loadReports gegen eigene DB-Kopie (Trigger auf invoice dort deaktiviert, um Testrechnungen
anzulegen): 10.000 vom 31.12.2025 (SENT), 1.000 und 500 (DRAFT) aus 2026. Serverzeit Berlin
(Jahresbeginn 2025-12-31T23:00Z): netto 11500, 3 Rechnungen, Rangliste 11500. TZ=UTC: 1500, 2
Rechnungen, Rangliste 1500. Damit ist auch das Raw-SQL der Rangliste betroffen. Dockerfile.web:131
setzt TZ=Europe/Berlin. Die 500 aus dem Entwurf zählen in beiden Läufen mit, weil nur CANCELLED
ausgeschlossen ist.

**Behebung.** Den Jahresbeginn als UTC-Mitternacht des Berliner Kalenderjahres bilden und einen Test
mit Rechnung vom 31.12. unter TZ=Europe/Berlin ergänzen.

**Zu entscheiden.** Sollen Rechnungsentwürfe (DRAFT) zum ausgewiesenen Umsatz zählen?

**Stellen.** [data.ts:115](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
[data.ts:69](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
[data.ts:89](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>)

### M23

**Personalfragebogen (Kanzlei): Seite fällt für alle aus, solange der neueste Vorgang zu einem
beendeten oder gesperrten Mandat gehört.**

Rechnungen, BWA und Lohn. Nachgestellt.

Gehört der zuletzt angelegte Personalfragebogen zu einem beendeten oder gesperrten Mandat, bricht
die Kanzleiseite „/staff/payroll“ beim normalen Aufruf mit „Mandat nicht aktiv.“ ab, auch für alle
übrigen Vorgänge. Erreichbar bleibt sie nur über eine Adresse mit der id eines laufenden Mandats.
Ursache: Die Seite wählt automatisch die neueste Zeile, der Detail-Loader wirft bei inaktivem
Mandat, und niemand fängt den Fehler ab.

**Nachweis.**

Eigener Vitest-Lauf gegen PostgreSQL mit der echten Seite und dem echten Loader. Neuester Vorgang
bei laufendem Mandat: gerendert. Nach mandate_ended_at=now() für diesen Mandanten: „/staff/payroll“
ohne id wirft „ActionError: Mandat nicht aktiv.“, ebenso der Klick auf den beendeten Vorgang; mit id
eines laufenden Mandats wird gerendert. Mit allow_active=false dasselbe Ergebnis. Der Menüpunkt
verlinkt ohne id (navigation-registry.ts:360). PAYROLL-INTAKE-001 sieht vor, dass das Mandatsende
den Gastzugang sperrt, nicht dass die Übersicht ausfällt.

**Behebung.** Den Fachfehler beim Laden des Details abfangen und als Hinweis neben der weiter
nutzbaren Liste zeigen (oder nur Vorgänge laufender Mandate automatisch vorwählen); Seitentest mit
neuestem Vorgang an beendetem Mandat.

**Zu entscheiden.** Sollen Vorgänge beendeter Mandate in der Kanzlei lesbar bleiben oder aus der
Liste verschwinden?

**Stellen.** [payroll/page.tsx:63](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[payroll/service.ts:53](../../../apps/web/src/server/payroll/service.ts) ·
[navigation-registry.ts:360](../../../apps/web/src/lib/navigation-registry.ts) ·
[PAYROLL-INTAKE-001](../../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md)

### M24

**BWA-Dashboard wählt bei kumulierten Auswertungen die ältere Periode als aktuelle; Liquidität und
Warnungen sind falsch.**

Rechnungen, BWA und Lohn. Nachgestellt.

Liegen mehrere kumulierte Auswertungen desselben Jahres vor (etwa Januar bis Juni und Januar bis
September), kann das BWA-Dashboard die ältere als aktuelle Periode verwenden. In der Nachstellung
zeigte es 70.000 € Cashflow ohne Warnung statt -45.000 € mit Warnung; das Ergebnis wechselte mit der
Importreihenfolge. Ursache: Sortiert wird nach Periodenart und Beginn, nicht nach dem Ende der
Periode.

**Nachweis.**

Zwei kumulierte Addison-Auswertungen (01.26-06.26 und 01.26-09.26) mit dem echten Parser eingelesen,
in eigene PostgreSQL-Datenbank geschrieben, echte Portalseite gerendert. Juni zuerst importiert:
Basis 2026-01-2026-06, Cashflow 70.000 €, 11.667 € je Monat, keine Warnung, während die Hochrechnung
derselben Seite 2026-01-2026-09 (9/12 Monate) verwendet. September zuerst importiert: Basis
2026-01-2026-09, Cashflow -45.000 €, Warnung „Negativer operativer Cashflow“. Beide Perioden sind
Typ YEAR mit gleichem fromDate, der Abfrage fehlt ein Zweitkriterium. BWA-PROJECTION-001 begründet
die ältere Wahl nicht.

**Behebung.** In allen fünf Abfragen toDate absteigend als weiteres Sortierkriterium ergänzen (oder
latest im Dashboard nach toDate bestimmen); Test mit zwei kumulierten Perioden in beiden
Importreihenfolgen.

**Stellen.** [bwa-dashboard.tsx:86](../../../apps/web/src/components/bwa/bwa-dashboard.tsx) ·
[bwa/page.tsx:33](<../../../apps/web/src/app/portal/(protected)/bwa/page.tsx>) ·
[bwa/page.tsx:27](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/page.tsx>) ·
[plans/page.tsx:30](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx>) ·
[new/page.tsx:28](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/new/page.tsx>) ·
[new/page.tsx:30](<../../../apps/web/src/app/portal/(protected)/bwa/plan/new/page.tsx>) ·
[BWA-PROJECTION-001](../../fachkatalog/regeln/bwa-und-planung/bwa-projection-001-szenariorechnung.md)

### M25

**BWA-Planungsassistent übernimmt Quartals-, Monats- und Teiljahreswerte unverändert als
Jahresplan.**

Rechnungen, BWA und Lohn. Nachgestellt. Teilweise bestätigt.

Wählt man im Planungsassistenten ein Quartal, einen Monat oder ein Teiljahr als Basis, übernimmt er
die Beträge unverändert als Jahreswerte. Ein Quartalsumsatz von 250.000 € wird so zum Jahresplan mit
250.000 €, voreingestellt als FINAL. Ein Hinweis fehlt; Teiljahre sind in der Auswahl sogar als
„year“ bezeichnet.

**Nachweis.**

Echten PlanWizard in jsdom bedient, Perioden mit dem echten Addison-Parser erzeugt. Für 2026-Q3,
2026-01-2026-09 und 2026-09 ist canApply=true; mit Basis und ohne weitere Änderung wurde jeweils
{year:2027, status:„FINAL“, REVENUE:250000, PERSONNEL:100000, MATERIAL:50000, …} gesendet, also die
Teilperiode 1:1. Schritt 2 nennt die Werte „Jahreswerte pro Position.“, ein Hinweis auf Monate oder
Hochrechnung fehlt. Nicht haltbar ist, dass die Periode gar nicht erkennbar sei: Die Auswahl zeigt
„2026-Q3 (quarter)“ bzw. „2026-09 (month)“, der Hinweis Erlöse und Ergebnis. Nur neun Monate
erscheinen irreführend als „2026-01-2026-09 (year)“. Die Werte bleiben vor dem Anlegen änderbar; die
Anwenderdoku sagt zu Teilperioden als Basis nichts.

**Behebung.** Als Basis nur volle Jahre anbieten oder Teilperioden sichtbar auf zwölf Monate
hochrechnen; Wizard-Test mit Quartal, Monat und Januar bis September.

**Zu entscheiden.** Teilperioden als Planbasis ausschließen oder linear auf zwölf Monate
hochrechnen?

**Stellen.** [plan-wizard.tsx:88](../../../apps/web/src/components/bwa/plan-wizard.tsx) ·
[plan-wizard.tsx:203](../../../apps/web/src/components/bwa/plan-wizard.tsx) ·
[plan-wizard.tsx:318](../../../apps/web/src/components/bwa/plan-wizard.tsx) ·
[addison-parser.ts](../../../apps/web/src/server/bwa/addison-parser.ts)

### M26

**Direkter Storno benachrichtigt den Mandanten nicht, Versand desselben Korrekturbelegs als Entwurf
schon.**

Rechnungen, BWA und Lohn. Nachgestellt.

Beim direkten Storno wird der Korrekturbeleg als versendet gebucht, der Mandant bekommt aber keine
E-Mail. Wird derselbe Beleg erst als Entwurf angelegt und dann versendet, gehen Mails hinaus,
allerdings mit dem Text für eine neue Rechnung samt Fälligkeit und negativem Betrag. Nur der
Versandweg stellt Mails in die Warteschlange.

**Nachweis.**

Echte markSentAction und cancelInvoiceAction gegen eigene DB, nur Archivierung, Anmeldung, n8n und
Mailanstoß gemockt; Mandant mit Rechnungsadresse und zwei Kontakten mit Benachrichtigung.
Rechnungsversand: 3 Mails in mail_outbox. Direkter Storno: Original CANCELLED, Korrekturbeleg SENT,
0 Mails. Zweite Rechnung, Archivierung im ersten Anlauf gescheitert, Korrekturentwurf danach per
Versand-Knopf: ebenfalls CANCELLED/SENT, aber 3 Mails. Deren Text: Betreff `Neue Rechnung`, dazu
`eine neue Rechnung` über -119,00 € mit Fälligkeit. enqueueInvoiceSentMailsTx hat nur den Aufrufer
in Z. 508, der Stornopfad (Z. 772) ruft es nicht. Regel, Anwenderdoku und Entwicklerdoku begründen
den Unterschied nicht. Das n8n-Ereignis invoice.storno lösen beide Wege aus; eine Kanzlei kann den
Hinweis also selbst automatisieren.

**Behebung.** Mails für beide Wege an derselben Stelle nach finalizeInvoiceSendTx einstellen und für
Korrekturbelege eine eigene Vorlage verwenden; Regressionstest, der Anzahl und Text der Mails auf
beiden Wegen vergleicht.

**Zu entscheiden.** Soll der Mandant bei einem Storno per E-Mail benachrichtigt werden, und mit
welchem Text?

**Stellen.**
[invoices/actions.ts:772](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:508](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[invoices/actions.ts:351](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[INV-STORNO-REFERENCE-001](../../fachkatalog/regeln/rechnungen/inv-storno-reference-001-korrekturbeleg.md)

### M27

**DSGVO-Kontaktpaket enthält keine Mandantenpost und keine persönlichen Rückmeldungen des
Kontakts.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Das DSGVO-Auskunftspaket für einen Mandantenkontakt enthält weder seine Portal-Nachrichten (Betreff,
Text) noch seine Antworten auf Bescheid- und Feedback-Abfragen (client_interaction), obwohl beide
Tabellen den Kontakt direkt referenzieren und DSGVO-CONTACT-EXPORT-001 solche Klassen verlangt. Die
Prüfhinweise im Paket nennen die Lücke nicht. Betroffen sind Kanzleien, die Mandantenposteingang
oder diese Abfragen eingeschaltet haben.

**Nachweis.**

Eigener Lauf gegen eine eigene Datenbank: Thread und Nachricht im Kontext CLIENT_CONTACT angelegt,
dazu eine beantwortete client_interaction (per SQL-Fixture), Paket mit buildDsgvoContactExport im
SYSTEM-Kontext gebaut. Ausgabe: „D2 Betreff false Text false Antwort false Rueckmeldung false“,
„Nachrichten in DB 1 Interaktionen in DB 1“. Klassen im Paket: requestResponses,
documentsActedOnByContact, magicLinks, powersOfAttorney, appointmentRequests, formSubmissions,
consents, masterChangeRequests, phoneNotes. Gegenseite: Die Regel verlangt „direkter Tabellen- oder
Auditbezug besteht → Datenklasse in das Paket aufnehmen“. „Bekannte Abweichungen“ nennt
Freitextsuche, Altimporte und Drittsysteme, nicht diese Tabellen. dsgvo-konzept.md Z. 514 ff. führt
die Posteingangsdaten als neue Datenklasse, ohne sie vom Export auszunehmen. Widerspruch Doku/Code
gelesen: dsgvo-konzept.md Z. 297 sagt, Audit-Einträge würden nicht inline ausgegeben, der Code
schreibt auditTrail. Uploadanhänge und die übrigen Nebenstellen nur am Schema gelesen.

**Behebung.** Eigene Threads, Nachrichten, Anhangsmetadaten und client_interaction in den Export
aufnehmen, Regel und dsgvo-konzept.md (auch Z. 297) im selben Commit nachziehen und per Test jede
Spalte mit Bezug auf client_contact als „enthalten“ oder „begründet ausgenommen“ festschreiben.

**Zu entscheiden.** Welche Kontaktbezüge (Lesestände, Uploadentwürfe, TCMS-Portalmeldungen) in die
Auskunft gehören oder begründet ausgenommen werden.

**Stellen.** [dsgvo-contact-export.ts:311](../../../packages/db/src/dsgvo-contact-export.ts) ·
[dsgvo-contact-export.ts:92](../../../packages/db/src/dsgvo-contact-export.ts) ·
[dsgvo-konzept.md:297](../../../docs/compliance/dsgvo-konzept.md) ·
[dsgvo-konzept.md:514](../../../docs/compliance/dsgvo-konzept.md) ·
[schema.prisma:1978](../../../packages/db/prisma/schema.prisma) ·
[schema.prisma:4173](../../../packages/db/prisma/schema.prisma) ·
[DSGVO-CONTACT-EXPORT-001](../../fachkatalog/regeln/datenschutz/dsgvo-contact-export-001-kontaktpaket.md)

### M28

**GwG-Selbstauskunft: Anteil 1/3 wird als 1 % gespeichert.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

In der GwG-Selbstauskunft wird der Anteil „1/3“ als 1 % gespeichert, „12.500 EUR von 25.000 EUR“ als
12,5 %. Das Freitextfeld wird auf die erste Zahl verkürzt, der eingegebene Text geht dabei ohne
Hinweis verloren.

**Nachweis.**

toBeneficialOwnerSnapshot aufgerufen, alle Eingaben bestehen das Schema: „1/3“ und „1/2“ ergeben 1,
„2 von 3 Anteilen“ ergibt 2, „12.500 EUR von 25.000 EUR“ ergibt 12,5, jeweils mit notes null. „33,33
%“ und „50%“ stimmen; „Alleingesellschafter“ bleibt als Notiz erhalten. Der Originaltext wird nur
gespeichert, wenn keine Zahl erkannt wird.

**Behebung.** Nur eindeutige Prozentangaben als Zahl übernehmen, alles andere als Notiz speichern,
und die Fälle 1/3, 1/2, „2 von 3“ und Euro-Beträge als Unit-Test aufnehmen.

**Stellen.**
[owner-submission.ts:87](../../../apps/web/src/server/gwg-onboarding/owner-submission.ts) ·
[gwg-onboarding/service.ts:269](../../../apps/web/src/server/gwg-onboarding/service.ts) ·
[GWG-SELF-ONBOARDING-001](../../fachkatalog/regeln/gwg/gwg-self-onboarding-001-einreichung.md) ·
[GWG-BENEFICIAL-OWNERS-001](../../fachkatalog/regeln/gwg/gwg-beneficial-owners-001-wirtschaftlich-berechtigte.md)

### M29

**Neu erfasste Vertretung fehlt in representative_names: Freigabe scheitert, Namenskorrektur bricht
ab.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Wird eine Vertretung nach dem Speichern der Rechtsträgerdaten erfasst und nur sie ausgewiesen,
scheitert die Freigabe mit „Datenbankfehler.“, obwohl das Einreichen gelang. Der neue Name fehlt in
der zweiten Namensliste des Checks, gegen die die Datenbank prüft, und erneutes Speichern gleicht
sie nicht ab. Dieselbe Lücke lässt eine Namenskorrektur abbrechen, wenn die Rechtsträgerdaten noch
fehlen.

**Nachweis.**

Echte Services gegen PostgreSQL: Person A mit Rechtsträgerdaten gespeichert, danach Person B als
Vertretung erfasst. representative_names = \[A\], Vertretungen = \[A, B\]. Nur B ausgewiesen:
Einreichen ok, Freigabe 23514 „VERIFIED erfordert eine gueltige, explizit bestaetigte
1:1-Identitaetszuordnung.“, der Nutzer sieht „Datenbankfehler.“ Erneutes Speichern unveränderter
Rechtsträgerdaten ändert nichts, die Freigabe scheitert wieder. Gegenprobe mit ausgewiesener Person
A: VERIFIED. Umbenennen der zweiten Person vor dem ersten Speichern der Rechtsträgerdaten:
PrismaClientValidationError, representativeNames \[undefined, …\].

**Behebung.** Die Namensliste beim Erfassen und Umbenennen immer vollständig aus den Vertretungen
neu bilden und einen DB-Test von der Personenerfassung bis VERIFIED ergänzen.

**Stellen.** [persons.ts:88](../../../apps/web/src/server/gwg/persons.ts) ·
[persons.ts:296](../../../apps/web/src/server/gwg/persons.ts) ·
[legal-entity.ts:214](../../../apps/web/src/server/gwg/legal-entity.ts) ·
[app.gwg_check_has_confirmed_identity(uuid).sql:41](<../../../packages/db/prisma/sql/functions/app.gwg_check_has_confirmed_identity(uuid).sql>) ·
[GWG-REPRESENTATIVE-AUTHORITY-001](../../fachkatalog/regeln/gwg/gwg-representative-authority-001-vertretung.md) ·
[GWG-ACTIVATION-GATE-001](../../fachkatalog/regeln/gwg/gwg-activation-gate-001-operative-aktivierung.md)

### M30

**Doppelrolle mit Ausweis am wirtschaftlich Berechtigten: Anwendung meldet vollständig, DB lehnt die
Freigabe ab.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Bekommt eine bereits ausgewiesene wirtschaftlich berechtigte Person nachträglich die Vertreterrolle,
meldet die Anwendung den Check als vollständig, die Freigabe scheitert aber mit „Datenbankfehler.“
Anwendung und Fachregel erkennen den vorhandenen Ausweis an, die Datenbankprüfung verlangt ihn an
der Vertreterrolle. Abhilfe schafft nur, den Ausweis umzuhängen und neu zu bestätigen.

**Nachweis.**

Person nur als wirtschaftlich berechtigt erfasst, Ausweis bestätigt, dann über die Rechtsträgerdaten
die Vertreterrolle zugewiesen. Der Ausweis bleibt beim Berechtigten (owner:true, rep:false,
bestätigt). Einreichen ok, Freigabe 23514, Meldung „Datenbankfehler.“ Umweg geprüft: Ausweissatz auf
die Vertretung speichern und neu bestätigen, danach VERIFIED. Die Regeldatei erlaubt die
Wiederverwendung des Ausweises ausdrücklich, die DB-Funktion verlangt beneficial_owner_subject_id IS
NULL.

**Behebung.** Die DB-Funktion den Ausweis des verknüpften Berechtigten desselben Checks akzeptieren
lassen und einen DB-Test mit nachträglicher Rollenzuweisung bis VERIFIED ergänzen.

**Stellen.** [verification.ts:202](../../../apps/web/src/server/gwg/verification.ts) ·
[app.gwg_check_has_confirmed_identity(uuid).sql:37](<../../../packages/db/prisma/sql/functions/app.gwg_check_has_confirmed_identity(uuid).sql>) ·
[legal-entity.ts:100](../../../apps/web/src/server/gwg/legal-entity.ts) ·
[GWG-REPRESENTATIVE-AUTHORITY-001](../../fachkatalog/regeln/gwg/gwg-representative-authority-001-vertretung.md) ·
[GWG-BENEFICIAL-OWNERS-001](../../fachkatalog/regeln/gwg/gwg-beneficial-owners-001-wirtschaftlich-berechtigte.md)

### M31

**Personendaten und PEP-Angabe der Vertretung gehen bei Folgeprüfung und Mandanten-Einreichung
verloren.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Beim Start einer Folgeprüfung verliert eine reine Vertretung Geburtsdaten, Anschrift,
Staatsangehörigkeit und PEP-Angabe; nur der Name wird kopiert. Dass zuvor „PEP: ja“ erfasst war, ist
im neuen Stand nicht mehr zu sehen. Nach dem Code überschreibt auch die Einreichung über den
Einladungslink diese Kanzleiangaben.

**Nachweis.**

Check mit reiner Vertretung (PEP ja, Geburtsdaten, Anschrift) freigegeben und Folgeprüfung
gestartet: Die Vertretung hat danach nur noch den Namen, alle fünf übrigen Felder sind null; die
wirtschaftlich berechtigte Person ist vollständig übernommen. Laut GWG-REVERIFICATION-VALIDITY-001
werden Struktur- und Personendaten kopiert. Den zweiten Weg (Mandanten-Einreichung) habe ich nur
gelesen: submission-transaction.ts löscht die Vertretungen und legt sie ohne diese Felder neu an.
Die alte Prüfung bleibt erhalten, das Gate verlangt die Neuerfassung.

**Behebung.** Die fünf Felder beim Kopieren übernehmen und bei der Einreichung je Vertreter-ID
erhalten; snapshot-copy.test.ts und den Einreichungstest um diese Felder ergänzen.

**Stellen.** [reverification.ts:209](../../../apps/web/src/server/gwg/reverification.ts) ·
[submission-transaction.ts:288](../../../apps/web/src/server/gwg-onboarding/submission-transaction.ts) ·
[GWG-REVERIFICATION-VALIDITY-001](../../fachkatalog/regeln/gwg/gwg-reverification-validity-001-wiederholungspruefung.md) ·
[GWG-SELF-ONBOARDING-001](../../fachkatalog/regeln/gwg/gwg-self-onboarding-001-einreichung.md)

### M32

**GwG-Ablaufjob mahnt beendete Mandate und legt dort Ausweis-Anforderungen an.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Läuft nach dem Mandatsende eine GwG-Prüfung oder ein Ausweis ab, erhält die Kanzlei weiter
Ablaufwarnungen, und für den Mandanten wird automatisch ein neuer Ausweis angefordert. Beantworten
kann er das nicht, weil sein Portalzugang gesperrt ist. Der Job prüft nur den Aktivstatus, den das
Mandatsende nicht ändert.

**Nachweis.**

Job mit Mandatsende vor 60 Tagen und Ablauf in 20 Tagen ausgeführt: stage2 1, idDocReminders 1,
idDocRequests 1. Es entstanden die offene Anforderung „Neuer Personalausweis von Test-Vertretung
erforderlich“ sowie die Hinweise GWG_EXPIRY_30D und GWG_ID_EXPIRY_SOON; allowActive blieb true. Ohne
mandateEndedAt-Filter arbeiten auch n8n/operations.ts, das Dashboard-Widget und die
Steuertermin-Erzeugung (nur gelesen). CLIENT-MANDATE-LIFECYCLE-001 beschreibt das Fehlen zentraler
Sperren, verlangt aber keine neuen Anforderungen an beendete Mandate.

**Behebung.** In beiden Abfragen des Jobs beendete und anonymisierte Mandate von Hinweisen und
Anforderungen ausnehmen und einen DB-Test mit gesetztem Mandatsende ergänzen.

**Zu entscheiden.** Soll der Statuswechsel auf EXPIRED bei beendeten Mandaten ohne Hinweise
weiterlaufen?

**Stellen.** [gwg-expiry-check.ts:210](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[gwg-expiry-check.ts:281](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[operations.ts:65](../../../apps/web/src/server/n8n/operations.ts) ·
[list-widgets.tsx:162](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>) ·
[materialize.ts:247](../../../packages/tax/src/materialize.ts) ·
[CLIENT-MANDATE-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/client-mandate-lifecycle-001-mandatsende.md) ·
[GWG-REVERIFICATION-VALIDITY-001](../../fachkatalog/regeln/gwg/gwg-reverification-validity-001-wiederholungspruefung.md)

### M33

**Risikobewertung zeigt und speichert nach neuem Prüfzyklus oder fremder Änderung die alten
Antworten.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Wird auf der GwG-Seite ein neuer Prüfzyklus gestartet, zeigt das Risikoformular weiter alle
Antworten der alten Prüfung und speichert sie auf Klick in den neuen Zyklus, obwohl dort neu
bewertet werden soll. Hat inzwischen eine Kollegin die Bewertung geändert und frischt sich die Seite
auf, bleiben die alten Antworten stehen und überschreiben deren Stand ohne Konfliktmeldung. Ursache:
Der Formularzustand wird nur beim ersten Rendern gesetzt, bei fremder Änderung wird nur die Revision
nachgezogen.

**Nachweis.**

Eigener jsdom-Test mit der ganzen echten GwgPage (nur Datenzugriff und Actions ersetzt), Neurendern
mit neuen Daten. (a) VERIFIED-Prüfung mit sechsmal 0, danach neuer DRAFT mit riskAnswers null:
Anzeige weiter sechsmal „0“, Felder aktiv, „Score: 0“, Knopf „Bewertung speichern“ klickbar.
Gesendet werden alle alten Antworten mit checkId des neuen Zyklus und der gültigen Revision des
leeren Stands. Gegenprobe frisch gerendert: alle Felder leer. (b) Server auf sechsmal 3/HIGH
geändert: Anzeige weiter sechsmal „0“ und „Score: 0LOW“. Klick sendet die Nullen, expectedRevision
passt zum Kollegenstand, kein Hinweis im Formular. Kein key auf dem Weg page.tsx → GwgAssessment →
Stage → RiskAssessmentForm; saveRiskAnswersTx (check-cycle.ts:161) prüft nur die mitgesendete
Revision. StartCheckCycleForm holt den neuen Zyklus per router.refresh(), der Client-Zustand bleibt
also bestehen. Nicht gewollt: Die Seite selbst sagt „die Risikobewertung ist erneut durchzuführen“.
Der Kommentar zum Erhalt der Auswahl betrifft nur das eigene Reset-Signal mit sichtbarem Hinweis.
Mildernd: (b) braucht eine Auffrischung der offenen Seite nach der fremden Änderung, etwa durch
Zuordnen eines Ausweises.

**Behebung.** In gwg-page-assessment.tsx key={check.id} setzen und bei fremder neuer Revision
entweder die Serverantworten übernehmen oder die alte Revision behalten und einen Konflikthinweis
zeigen; Regressionstest mit Neurendern für beide Fälle.

**Stellen.**
[risk-assessment-form.tsx:42](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx>) ·
[risk-assessment-form.tsx:73](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx>) ·
[gwg-page-assessment.tsx:35](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-assessment.tsx>) ·
[check-cycle.ts:161](../../../apps/web/src/server/gwg/check-cycle.ts) ·
[GWG-RISK-REVIEW-001](../../fachkatalog/regeln/gwg/gwg-risk-review-001-risikobewertung-und-freigabe.md) ·
[GWG-REVERIFICATION-VALIDITY-001](../../fachkatalog/regeln/gwg/gwg-reverification-validity-001-wiederholungspruefung.md)

### M34

**Nach dem Widerruf behält der Einwilligungseditor die alten Häkchen, das nächste Speichern erteilt
sie neu.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Nach „Widerrufen“ auf der Datenschutzseite des Mandanten zeigt der Kopf den widerrufenen Stand, im
Editor darunter bleiben die alten Häkchen gesetzt. Wird danach dort etwas gespeichert, entsteht ein
neuer Nachweis, der die widerrufenen Einwilligungen wieder als erteilt führt. Ursache: Der Editor
übernimmt den Stand nur beim ersten Rendern, und die Action prüft nicht, auf welchem Nachweis die
Eingabe beruht.

**Nachweis.**

Eigener jsdom-Test mit echter ClientPrivacyPage, echtem ConsentEditor und echter ActionForm: zwei
Einwilligungen erteilt, „Widerrufen“ geklickt, Seite mit dem widerrufenen Stand neu gerendert.
Ausgabe: „Server 0 | Kopf Zuletzt widerrufen, 0 Datenschutz-Option(en) aktiv | Editor Haken 2 sendet
2 | isRevocation false“. Danach „Einwilligungsstand speichern“: gesendet werden phone true und
newsletter true, übertragene Felder sind nur clientId, consentsJson, signedByName, signedByContact,
note, also keine Vorversion. saveConsentAction (actions.ts:88-126) vergleicht nur auf einen Widerruf
und schreibt sonst privacy.consent.grant; es gibt keinen key am Editor (page.tsx:241). Mildernd: Vor
dem Speichern muss ein Name eingetragen werden, und die Haken sind sichtbar.

**Behebung.** ConsentEditor mit key={current?.id ?? „neu“} neu aufbauen und die Id des angezeigten
Nachweises mitsenden und beim Speichern vergleichen; Regressionstest Widerruf, Neurendern, Editor
leer.

**Stellen.** [consent-fields.tsx:108](../../../apps/web/src/components/consent-fields.tsx) ·
[privacy/page.tsx:241](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx>) ·
[privacy/actions.ts:88](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts>) ·
[DSGVO-CONSENT-SNAPSHOT-001](../../fachkatalog/regeln/datenschutz/dsgvo-consent-snapshot-001-einwilligungsnachweis.md)

### M35

**Verfahrensdokumentation verschweigt 18 von 31 schaltbaren Modulen.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Die erzeugte Verfahrensdokumentation nennt unter „Aktive Module“ höchstens 13 der 31 schaltbaren
Module. Eingeschaltete Module wie Lohnerfassung, Postfach, Sanktionsabgleich, Tax-CMS oder
Finanzbuchführung fehlen ohne Hinweis, das Dokument liest sich trotzdem als vollständige Liste.
Ursache ist eine unvollständige Bezeichnungstabelle, die der Compiler nicht beanstandet.

**Nachweis.**

Eigener Lauf von collectVerfahrensdokuData + buildVerfahrensdoku gegen eine Kopie der Demodatenbank
mit allen BOOLEAN_MODULE_KEYS auf true und invoiceMode IN_APP: „an: 31 von 31“, die Zeile „Aktive
Module:“ nennt genau 13 (BWA-Auswertungen bis E-Mail-Eingang). MODULE_LABEL ist
Partial&lt;Record&lt;...>>, activeModules läuft über diese Tabelle. Der Vorbehalt im Dokument
(„Nicht jede betriebliche Einstellung ... wird automatisch erhoben“) weist nicht auf eine gekürzte
Modulliste hin; die Regel führt aktive Module unter den benötigten Angaben, bei „Bekannte
Abweichungen“ steht die Lücke nicht. Der Rechnungs- und Vollmachtsmodus kommt im Dokument ebenfalls
nicht vor.

**Behebung.** MODULE_LABEL als vollständiges Record über BooleanTenantModuleKey führen und
Rechnungs- und Vollmachtsmodus mit ausgeben; Test, der alle BOOLEAN_MODULE_KEYS einschaltet und jede
Bezeichnung im Dokument erwartet.

**Stellen.** [verfahrensdoku.ts:131](../../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
[verfahrensdoku.ts:154](../../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
[tenant-modules.ts:3](../../../packages/db/src/tenant-modules.ts) ·
[GOBD-VERFAHRENSDOKU-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/gobd-verfahrensdoku-001-ist-dokument.md)

### M36

**GwG-Ablauf: Fehler zwischen Statuswechsel und Hinweis lässt die Meldung über die Mandantensperre
für immer entfallen.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Bricht der GwG-Ablaufjob nach dem Statuswechsel, aber vor dem Hinweis ab, ist der Mandant gesperrt
und die Meldung GWG_EXPIRED entfällt endgültig. Auch die Wiederholung holt sie nicht nach, weil der
Job nur noch Prüfungen mit Status VERIFIED sucht.

**Nachweis.**

Echter Job gegen eigene DB, kein Mock von notify; ein eigener TCP-Proxy trennte die Verbindung beim
ersten INSERT in notification. Lauf 1: `Connection terminated unexpectedly`, Mandant 1 steht auf
EXPIRED mit allowActive=false, kein Hinweis. Lauf 2 (Wiederholung): Hinweis GWG_EXPIRED nur für
Mandant 2. Lauf 3: stage3:0, Mandant 1 erhält nie einen Hinweis. Ursache: Der Statuswechsel (Z. 330)
wird vor dem Hinweis (Z. 431) eigenständig festgeschrieben, die Kandidatensuche (Z. 284) nimmt nur
status VERIFIED. Die Regel beschreibt dieselbe Lücke für den Sitzungswiderruf als behoben, für den
Hinweis nicht. Der Mandant bleibt in der Mandantenliste als inaktiv sichtbar; das Dashboard-Widget
filtert ebenfalls auf VERIFIED.

**Behebung.** Hinweis in derselben Transaktion wie den Statuswechsel schreiben oder abgelaufene
Prüfungen ohne Hinweis im nächsten Lauf nachholen; Regressionstest mit Fehler beim Hinweis und
anschließendem zweitem Lauf.

**Stellen.** [gwg-expiry-check.ts:431](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[gwg-expiry-check.ts:330](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[gwg-expiry-check.ts:284](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[GWG-REVERIFICATION-VALIDITY-001](../../fachkatalog/regeln/gwg/gwg-reverification-validity-001-wiederholungspruefung.md)

### M37

**Mandanten-Anonymisierung lässt Diskussionsbeiträge zu Wiedervorlagen im Klartext stehen.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Bei der Mandanten-Anonymisierung werden Betreff und Notiz einer Wiedervorlage geleert, die
Diskussionsbeiträge dazu bleiben im Klartext stehen. Die Oberfläche meldet die Anonymisierung als
erfolgreich. Die Beiträge liegen in einer eigenen Tabelle, die der Ablauf nicht behandelt.

**Nachweis.**

Echte confirmClientAnonymizationAction gegen eigene DB, natürliche Person mit Mandatsende 2010:
{ok:true}, Name `Anonymisiert`, anonymizedAt gesetzt; Wiedervorlage {subject:„Anonymisiert“,
notes:null}; Diskussionsbeitrag unverändert {body:„Anna Muster hat Scheidung eingereicht“}.
anonymize-client-data.ts:149 behandelt nur clientReminder, die Tabelle der Beiträge
(ClientReminderNote) nicht. Die Regel nennt Wiedervorlagen nicht unter den Ausnahmen, und Betreff
und Notiz werden bewusst geleert. Gleiche Fehlerart wie M8 und N3, aber andere Tabelle, also keine
Wiederholung. Der Weg ist nur für natürliche Personen zehn Jahre nach Mandatsende offen; ein
zurückliegendes Mandatsende nimmt das Formular an, der Fall ist daher heute erreichbar.

**Behebung.** Zusammen mit M8 und N3 beheben: Beiträge zu Wiedervorlagen des Mandanten im selben
Schritt löschen oder überschreiben; Regressionstest, der nach der Anonymisierung den Beitragstext
prüft.

**Stellen.**
[anonymize-client-data.ts:149](../../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
[schema.prisma:2380](../../../packages/db/prisma/schema.prisma) ·
[DSGVO-MANDATE-ANONYMIZATION-001](../../fachkatalog/regeln/datenschutz/dsgvo-mandate-anonymization-001-mandatsende.md)

### M38

**Formular-Betragsfeld lehnt gültige Beträge ab etwa 1 Mio. Euro ab.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Betragsfelder in Formularen lehnen einen Teil gültiger Beträge ab rund 1 Mio. Euro mit der Meldung
„höchstens zwei Nachkommastellen“ ab, in der Stichprobe etwa 12 bis 13 %. Die feste Toleranz von
1e-8 ist für Gleitkommazahlen dieser Größe zu klein.

**Nachweis.**

Validierung direkt aufgerufen: 1051531,61 und 1185229,86 werden mit „höchstens zwei Nachkommastellen
erlaubt“ abgelehnt; 600000,01, 999999,99 und 1500000,55 gehen durch. Stichproben: bis 600.000 Euro 0
%, 1 bis 10 Mio. 13,0 %, 10 bis 100 Mio. 11,9 % Fehlablehnungen. Ursache: Math.abs(value\*100 –
Math.round(value\*100)) > 1e-8.

**Behebung.** Nachkommastellen an der Dezimaldarstellung statt mit fester Toleranz prüfen und einen
Test mit 1051531,61 und 1185229,86 sowie einem Wert mit drei Nachkommastellen ergänzen.

**Stellen.** [validate-answers.ts:143](../../../apps/web/src/server/forms/validate-answers.ts)

### M39

**Terminanfrage ohne Empfänger, wenn kein Berufsträger oder Hauptbearbeiter eingetragen ist.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Hat ein Mandant weder Hauptbearbeiter noch Berufsträger oder ist die eingetragene Person inaktiv,
erfährt niemand aktiv von einer Terminanfrage. Der Mandant sieht trotzdem eine Erfolgsmeldung. Die
Anfrage ist nur im Kanzleikalender zu finden.

**Nachweis.**

Terminanfrage dreimal gestellt: mit Hauptbearbeiter 1 Hinweis; nur mit Zuständigkeit FACHLICH
ok:true und 0 Hinweise; mit inaktivem Hauptbearbeiter 1 Hinweis, der nur an die inaktive Person
geht. Einen Rückfall auf Admin/Partner wie in resolveClientWarningRecipientsTx gibt es nicht. Die
Anfrage bleibt im Kanzleikalender sichtbar.

**Behebung.** Empfänger über die gemeinsame Auflösung mit Aktivfilter und Rückfall auf Admin/Partner
bestimmen und je einen Test ohne Zuständigen und mit inaktivem Zuständigen ergänzen.

**Stellen.**
[appointments/actions.ts:189](<../../../apps/web/src/app/portal/(protected)/appointments/actions.ts>) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### M40

**Freitextantwort sperrt das noch nicht ausgefüllte Formular derselben Anforderung.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Stellt der Mandant zu einer Anforderung mit Formular eine Freitext-Rückfrage, kann er das noch leere
Formular nicht mehr ausfüllen. Die Antwort setzt die Anforderung auf „Beantwortet“, und das Formular
verlangt eine offene Anforderung. Erst die Kanzlei kann sie wieder öffnen.

**Nachweis.**

Anforderung mit verknüpftem Formular: Die Seite zeigt Formularkarte und Antwortfeld zugleich. Nach
einer Freitext-Rückfrage steht die Anforderung auf RESPONDED; Entwurf und Abgabe liefern beide
„Diese Anforderung ist abgeschlossen. Das Formular ist gesperrt.“, das Formular bleibt PENDING. Die
Seite fordert danach weiter „Bitte ausfüllen und absenden“ und meldet gleichzeitig „Diese
Anforderung ist abgeschlossen“. REQ-LIFECYCLE-001 beschreibt beide Teilregeln, nicht ihre
Kombination. Die Kanzlei kann wieder öffnen.

**Behebung.** Eine Freitextantwort darf die Anforderung nicht auf RESPONDED setzen, solange das
verknüpfte Formular nicht abgegeben ist; dazu ein Test Antwort, danach Entwurf und Abgabe.

**Zu entscheiden.** Soll die Anforderung bei offenem Formular in Bearbeitung bleiben, oder soll das
Formular auch bei RESPONDED beschreibbar sein?

**Stellen.**
[\[id\]/actions.ts:76](<../../../apps/web/src/app/portal/(protected)/requests/[id]/actions.ts>) ·
[\[id\]/page.tsx:203](<../../../apps/web/src/app/portal/(protected)/requests/[id]/page.tsx>) ·
[REQ-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/req-lifecycle-001-anforderungsstatus.md)

### M41

**PDF-Links auf der Portal-Steuerseite führen zu 404.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Gibt die Kanzlei eine Steuererklärung im Portal frei, führt der dort angezeigte PDF-Link zu einem 404.
Die Freigabe setzt nur das Kennzeichen der Erklärung, der Download verlangt eine eigene Freigabe des
Dokuments. Der Link zum Bescheid-PDF ist genauso gebaut.

**Nachweis.**

Erklärung mit Berechnungs-PDF über shareTaxFilingAction freigegeben (ok:true). Die Portalseite
enthält den Link /api/portal/documents/&lt;id>/download, der Abruf als derselbe Kontakt liefert 404
not_found. Die Route verlangt sharedWithClientAt, die Freigabe setzt nur sharedWithClient an der
Erklärung. Umweg: Dokument zusätzlich in der Akte freigeben. Den Bescheid-Link derselben Seite habe
ich nur gelesen.

**Behebung.** Beim Freigeben und Zurücknehmen das verknüpfte Dokument mitfreigeben oder den Link nur
bei freigegebenem Dokument zeigen, mit einem Test von der Freigabe bis zum Download.

**Zu entscheiden.** Soll die Freigabe der Erklärung das PDF automatisch mitfreigeben, oder bleibt
die Dokumentfreigabe ein eigener Schritt mit Hinweis im Formular?

**Stellen.** [steuer/page.tsx:107](<../../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
[steuer/page.tsx:194](<../../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
[download/route.ts:37](../../../apps/web/src/app/api/portal/documents/[id]/download/route.ts) ·
[filings/actions.ts:275](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts>) ·
[DOC-PORTAL-SHARING-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/doc-portal-sharing-001-mandantenfreigabe.md)

### M42

**Portal führt versendete Korrekturbelege als offene, fällige Rechnung.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Ein versendeter Korrekturbeleg steht im Mandantenportal als offene, fällige Rechnung mit negativem
Betrag. In der Kanzleiauswertung mindert er die offenen Forderungen, im Test von 1.190 auf 0 Euro.
Beide Abfragen schließen Belege mit Bezug auf eine Originalrechnung nicht aus.

**Nachweis.**

Endzustand nach INV-STORNO-REFERENCE-001 direkt in der DB hergestellt (Original CANCELLED,
Korrekturbeleg SENT über -1.190 Euro) neben einer offenen Rechnung über 1.190 Euro.
Portal-Startseite: „Offene Rechnungen 2“, darunter „Rechnung G-3 -1.190,00 € fällig 21.12.2026“.
Rechnungsliste: Korrekturbeleg „Offen“. Auswertung: SENT mit Summe 0 bei 2 Belegen, daraus speist
sich „Offene Beträge (versendet)“. due-status.ts und der Jahresumsatz schließen Korrekturbelege
dagegen aus.

**Behebung.** Startseitenzähler und Forderungssumme auf stornoOfId: null begrenzen, Korrekturbelege
in der Liste eigens kennzeichnen und Tests mit storniertem Original samt versendetem Korrekturbeleg
ergänzen.

**Stellen.**
[dashboard/page.tsx:65](<../../../apps/web/src/app/portal/(protected)/dashboard/page.tsx>) ·
[invoices/page.tsx:26](<../../../apps/web/src/app/portal/(protected)/invoices/page.tsx>) ·
[data.ts:60](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
[reports/page.tsx:52](<../../../apps/web/src/app/staff/(protected)/reports/page.tsx>) ·
[INV-DUE-OVERDUE-001](../../fachkatalog/regeln/rechnungen/inv-due-overdue-001-ueberfaelligkeitsstatus.md) ·
[INV-STORNO-REFERENCE-001](../../fachkatalog/regeln/rechnungen/inv-storno-reference-001-korrekturbeleg.md)

### M43

**Nach Profilwechsel in einem zweiten Tab landen Neuanlagen beim falschen Mandanten.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Wechselt ein Kontakt mit mehreren Mandaten in einem zweiten Tab das Profil, landet eine im ersten
Tab abgesendete Terminanfrage beim falschen Mandanten, ohne Hinweis. Die Aktion prüft nicht, für
welchen Mandanten die Seite geöffnet wurde. Upload, Nachrichten und BWA-Planung sind genauso gebaut.

**Nachweis.**

Terminseite für Mandant A gerendert (HTML ohne Mandantenkennung), Sitzung auf Mandant B gestellt,
Formular abgesendet: ok:true, die Anfrage liegt bei B. Einen Abgleich zwischen Tabs gibt es nicht.
Die Stammdatenänderung vergleicht dagegen den angezeigten Mandanten mit der Sitzung.
Dokument-Upload, Nachrichten und BWA-Planung nehmen ebenfalls nur die Sitzung (gelesen). Beide
Mandate gehören derselben Person.

**Behebung.** Den angezeigten Mandanten wie bei den Stammdaten im Formular mitsenden und bei
Abweichung ablehnen, mit je einem Test pro Schreibaktion bei gewechselter Sitzung.

**Stellen.**
[appointments/actions.ts:99](<../../../apps/web/src/app/portal/(protected)/appointments/actions.ts>) ·
[commit/route.ts:69](../../../apps/web/src/app/api/portal/documents/commit/route.ts) ·
[inbox/actions.ts:115](<../../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
[inbox/actions.ts:165](<../../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
[plan/actions.ts:23](<../../../apps/web/src/app/portal/(protected)/bwa/plan/actions.ts>)

### M44

**Mandanten-Assistenten: Prüfvermerk, Häkchen und Entscheidung des vorigen Vorgangs stehen im
nächsten; der wird mit fremdem Vermerk zurückgegeben.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Nach dem Prüfen eines Mandanten-Assistenten übernimmt das Prüfformular des nächsten Vorgangs Vermerk
und Bestätigungshäkchen des vorigen und steht auf „zurückgeben“. Ein Klick gibt den nächsten Vorgang
mit fremdem Vermerk zurück. Ursache: Das Prüfformular hat keinen key je Vorgang und wird nach Erfolg
nicht zurückgesetzt.

**Nachweis.**

Eigene Browserprobe mit der echten AssistancePage: Nach der Prüfung von A (REVIEWED) und Klick auf B
stand im Prüfformular von B die Entscheidung RETURNED, der Vermerk „Vermerk zu A: geprüft“, das
gesetzte Bestätigungshäkchen und „Gespeichert.“. Ein Klick sendete RETURNED mit A-Vermerk für B.
Gegenprobe mit der echten reviewAction auf eigener PostgreSQL-Datenbank: {ok:true}, danach
status=RETURNED, review_note=„Vermerk zu A: geprüft“. ClientAssistanceForm hat einen key (Zeile
247), die beiden ExpansionForm (280, 317) nicht. Gleiche Ursachenklasse wie M84/-9/-13, eigene
Stelle.

**Behebung.** Beiden ExpansionForm einen key aus Vorgangs-id und Revision geben und mit einem
Komponententest für den Wechsel von A nach B absichern.

**Stellen.**
[assistance-page.tsx:280](../../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
[assistance-page.tsx:317](../../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
`expansion-form.tsx` (seit der Behebung entfernt) ·
[client-assistance/service.ts:295](../../../apps/web/src/server/client-assistance/service.ts) ·
[CLIENT-ASSISTANCE-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/client-assistance-001-versionierte-mandantenangaben.md)

### M45

**Postfach-Aufräumjob bricht dauerhaft ab, wenn der Verlauf eines Antwort-Entwurfs erledigt wurde.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Erledigt die Kanzlei einen Verlauf, zu dem der Mandant noch einen Antwort-Entwurf mit Anlage offen
hat, lässt sich der Entwurf weder verwerfen noch ablaufen. Der Aufräumjob bricht dann bei jedem Lauf
ab, und auch die Entwürfe aller folgenden Kanzleien bleiben liegen. Der Trigger verlangt den offenen
Zielverlauf auch beim Beenden eines Entwurfs. Wirksam wird das erst, wenn H14 behoben ist.

**Nachweis.**

Eigener Worker-Test mit zwei Tenants, Triggern unverändert aktiv, echtem runPortalInboxCleanup und
now = +25 h (Batches per DB-Default angelegt). Tenant A hat einen Antwort-Entwurf zu einem danach
erledigten Verlauf und einen weiteren Entwurf, Tenant B einen Entwurf.

- Verwerfen durch den Kontakt: P0001 „Antwort-Batch benötigt einen offenen Zielthread“.
- Lauf 1 und Lauf 2 des Jobs: derselbe Fehler, danach alle drei Batches noch OPEN, auch der von
  Tenant B. Damit ist die Folge für andere Tenants nachgestellt, nicht nur gelesen.
- Gegenprobe: Verlauf wieder geöffnet, der Job setzt alle drei auf EXPIRED.

Einschränkung: Heute entsteht wegen H14 praktisch kein Batch. Der Fehler wird mit dessen Behebung
wirksam und gehört in dieselbe Änderung. Die fehlende Fehlertrennung je Kanzlei allein ist schon als
N11 gemeldet (nennt das Eingangskorb-Aufräumen); neu ist hier der Auslöser im Trigger.

**Behebung.** Den Zielverlauf im Trigger nur beim INSERT und beim Übergang nach CONSUMED prüfen und
im Job Fehler je Tenant abfangen; DB-Test mit erledigtem Zielverlauf für DISCARDED und EXPIRED und
einem zweiten Tenant.

**Stellen.**
[app.portal_inbox_guard().sql:132](<../../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
[portal-inbox-cleanup.ts:74](../../../apps/worker/src/jobs/portal-inbox-cleanup.ts) ·
[portal-inbox-cleanup.ts:247](../../../apps/worker/src/jobs/portal-inbox-cleanup.ts) ·
[portal-mutations.ts:376](../../../apps/web/src/server/inbox/portal-mutations.ts) ·
[DSGVO-OPERATIONAL-RETENTION-001](../../fachkatalog/regeln/datenschutz/dsgvo-operational-retention-001-technische-loeschfristen.md)

### M46

**Postfach-Verlauf ist blockiert, sobald die zugewiesene Person deaktiviert ist.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Verliert die zugewiesene Person ihr Konto oder das Postfachrecht, scheitern Antworten, Erledigen und
Wiederöffnen für alle anderen mit „Datenbankfehler.“. Offene Verläufe sind nach einer Neuzuweisung
oder Freigabe in den Teamkorb wieder nutzbar, worauf nichts hinweist; erledigte lassen sich gar
nicht mehr öffnen. Der Trigger prüft die Zuweisung bei jeder Änderung, auch wenn sie gleich bleibt.

**Nachweis.**

Mit den echten Funktionen aus staff-mutations.ts als Admin und der App-Rolle ausgeführt, für zwei
Fälle: Person deaktiviert und nur PORTAL_INBOX_MANAGE entzogen (im Erstbefund nur abgeleitet). Beide
verhalten sich gleich:

- antworten, erledigen, erledigten Verlauf wieder öffnen: je P0001 „Thread-Zuweisung vermittelt
  keinen Inbox-/Mandantenzugriff“.
- übernehmen: „Der Verlauf wurde bereits übernommen.“
- erledigten Verlauf neu zuweisen: „Nur offene Verläufe können zugewiesen werden.“
- offenen Verlauf in den Teamkorb legen: OK, danach klappt die Antwort.

In der Oberfläche erscheint für P0001 nur „Datenbankfehler.“ (to-action-error.ts). Nicht gewollt:
Die Regel beschreibt nur das Umrouten einer veralteten Zuweisung bei der nächsten
Mandantennachricht, und dieser Weg ist derzeit selbst unerreichbar (siehe neuer Befund).
setActiveAction fasst die Zuweisungen nicht an. Verwandt, aber nicht gleich: N35 (solche Verläufe
stehen in keinem Arbeitskorb).

**Behebung.** Im Trigger die Zuweisung nur beim INSERT und bei geänderter assigned_staff_id prüfen
oder veraltete Zuweisungen auch bei Kanzleiaktionen auf NULL setzen; DB-Test für Antworten,
Erledigen und Wiederöffnen nach Deaktivierung und Rechteentzug.

**Stellen.**
[app.portal_inbox_thread_guard_v2().sql:97](<../../../packages/db/prisma/sql/functions/app.portal_inbox_thread_guard_v2().sql>) ·
[staff-mutations.ts:189](../../../apps/web/src/server/inbox/staff-mutations.ts) ·
[staff-mutations.ts:230](../../../apps/web/src/server/inbox/staff-mutations.ts) ·
[staff-mutations.ts:271](../../../apps/web/src/server/inbox/staff-mutations.ts) ·
[users/actions.ts:1009](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
[PORTAL-INBOX-SUBMISSION-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md)

### M47

**Mitgelieferte n8n-Vorlagen 01 und 02 verschicken leere Mails mit unausgewerteten Platzhaltern im
Betreff.**

Workflows, Anforderungen und n8n. Nachgestellt.

Die mitgelieferten n8n-Vorlagen 01 (Erinnerung an offene Anforderungen) und 02 (ablaufende
GwG-Prüfungen) verschicken Mails mit unausgewertetem Platzhalter im Betreff und ohne Inhalt, während
n8n den Lauf als erfolgreich meldet. Betreff und Text fehlt das führende „=“, und ohne emailFormat
nutzt der Mail-Knoten HTML und ignoriert das Textfeld.

**Nachweis.**

Eigener Lauf im gepinnten Image n8n 3.7.4 (Digest 4081c664…, --network none, Stub-SMTP im Container)
mit den unveränderten Parametern der Mail-Knoten, vorgeschaltet Start- und Daten-Knoten. 01: Betreff
wörtlich „Erinnerung: {{ $json.title }}“, 02: „{{ $json.checks.length }} GwG-Prüfungen laufen in
&lt;30 Tagen ab“; beide text/html, Inhalt nur „This email was sent automatically with n8n“, Status
success. Gegenprobe mit führendem „=“ und emailFormat „text“: Betreff und Text vollständig richtig.
Nur diese vier Parameter aller Vorlagen enthalten „{{“ ohne „=“.

**Behebung.** In beiden Vorlagen subject und text mit „=“ beginnen, emailFormat „text“ setzen und
die Vorlagenversion erhöhen; Contract-Test, dass jeder Parameter mit „{{“ mit „=“ beginnt.

**Stellen.** [01-request-reminder.json:46](../../../infra/n8n/workflows/01-request-reminder.json) ·
[01-request-reminder.json:47](../../../infra/n8n/workflows/01-request-reminder.json) ·
[02-gwg-expiry-check.json:61](../../../infra/n8n/workflows/02-gwg-expiry-check.json) ·
[02-gwg-expiry-check.json:62](../../../infra/n8n/workflows/02-gwg-expiry-check.json) ·
[workflow-contract.test.ts:166](../../../apps/web/src/server/n8n/__tests__/workflow-contract.test.ts)

### M48

**Workflow-Schritte „Anforderung an Mandant“ und „Formular an Mandant“ benachrichtigen den Mandanten
nicht.**

Workflows, Anforderungen und n8n. Nachgestellt.

Stößt ein Mitarbeiter im Workflow „Anforderung an Mandant“ oder „Formular an Mandant“ an, entsteht
die Anforderung im Portal, der Mandant erhält aber keine Mail. Dieselbe Anforderung über die
Anforderungsseite erzeugt einen Mailauftrag. Die Workflow-Ausführung legt die Anforderung mit
eigenem Code ohne diesen Auftrag an.

**Nachweis.**

Eigener DB-Lauf für denselben Mandanten: executeWorkflowStep für CLIENT_FORM und CLIENT_REQUEST je
ok:true mit offener Anforderung, mail_outbox 0 → 0, SMTP 0; danach createQuickRequestAction:
mail_outbox 0 → 1. Die Anforderung aus CLIENT_FORM hat dueAt null. Das Ereignis request.opened hängt
laut Code am Mailauftrag (packages/mail/src/request-opened.ts, forms/actions.ts:269) und entfällt
damit ebenfalls. MAIL-OUTBOX-001 nennt Workflow-Schritte nicht als Ausnahme;
workflow-step-kinds.ts:83 sagt „wird ein Formular an den Mandanten geschickt“.

**Behebung.** In executeClientRequest und executeClientForm denselben Mailauftrag wie in
createRequestCore in derselben Transaktion einstellen; DB-Test auf je einen Eintrag in mail_outbox.

**Zu entscheiden.** Falls Workflow-Schritte bewusst ohne Mail bleiben sollen, muss das in Regel,
Oberfläche und Anwenderdoku stehen.

**Stellen.** [execute-step.ts:572](../../../apps/web/src/server/workflows/execute-step.ts) ·
[execute-step.ts:626](../../../apps/web/src/server/workflows/execute-step.ts) ·
[workflow-step-kinds.ts:83](../../../apps/web/src/lib/workflow-step-kinds.ts) ·
[MAIL-OUTBOX-001](../../fachkatalog/regeln/mandat-und-zugriff/mail-outbox-001-mandantenmail-zustellung.md)

### M49

**Nach dem Löschen einer E-Mail- oder Anforderungsvorlage gehen leere Mails und titellose
Anforderungen an Mandanten.**

Workflows, Anforderungen und n8n. Nachgestellt.

Wird eine E-Mail- oder Anforderungsvorlage gelöscht, die ein Workflow-Schritt verwendet, erhält der
Mandant beim Anstoßen eine Mail ohne Betreff und Text bzw. eine Anforderung ohne Titel, und der
E-Mail-Schritt gilt als erledigt. Die Ausführung fällt still auf leere Felder zurück, und das
Löschen prüft keine Verwendung. Deaktivierte Vorlagen verwendet der Workflow weiter.

**Nachweis.**

Eigener DB-Lauf: Schrittkonfiguration mit Vorlage ergibt laut parseStepConfig leere Inline-Felder.
Vorlagen über deleteEmailTemplateAction und deleteRequestTemplateAction gelöscht (beide ok:true).
Danach E-Mail-Schritt {ok:true, itemMarkedDone:true}, versandte Mail ohne Betreff-Kopfzeile mit
„&lt;body>&lt;p>&lt;/p>&lt;/body>“; Anforderungsschritt ok:true, gespeichert {title:`''`,
description:`''`}. Mit nur deaktivierten Vorlagen gehen Mail und Anforderung weiter mit dem
Vorlageninhalt hinaus. Korrektur: Der Doku-Satz „deaktiviert statt gelöscht“ meint
Workflow-Vorlagen, nicht Mail- oder Anforderungsvorlagen.

**Behebung.** Fehlende oder inaktive Vorlage wie bei CLIENT_FORM als Fehler abweisen und einen
leeren Betreff oder Titel nie versenden; Tests für gelöschte und deaktivierte Vorlage je Schrittart.

**Stellen.** [execute-step.ts:168](../../../apps/web/src/server/workflows/execute-step.ts) ·
[execute-step.ts:530](../../../apps/web/src/server/workflows/execute-step.ts) ·
[email-templates/actions.ts:89](<../../../apps/web/src/app/staff/(protected)/admin/email-templates/actions.ts>) ·
[request-templates/actions.ts:96](<../../../apps/web/src/app/staff/(protected)/admin/request-templates/actions.ts>) ·
[WORKFLOW-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/workflow-lifecycle-001-konsistenter-abschluss.md)

### M50

**Nicht ausgeführte E-Mail-, Formular- und n8n-Schritte lassen sich im Arbeitskorb als erledigt
abhaken.**

Workflows, Anforderungen und n8n. Nachgestellt. Teilweise bestätigt.

Im Arbeitskorb und in „Mein Tag“ lassen sich E-Mail- und n8n-Schritte abhaken, die nie angestoßen
wurden; der Workflow kann dadurch als abgeschlossen gelten, ohne dass etwas versandt wurde und ohne
Audit-Eintrag. Die Workflow-Ansicht sperrt genau das, die Server-Aktion prüft Schrittart und Anstoß
nicht. Die Fachregel lässt offen, ob das zulässig ist.

**Nachweis.**

Eigener DB-Lauf: loadWorkBasket liefert die nie angestoßenen Schritte CLIENT_EMAIL und N8N_TRIGGER;
toggleItemDoneAction(done:true) je ok:true, danach doneAt gesetzt, startedAt null, Workflow
COMPLETED, Mails 0, Audit-Einträge unverändert 16. work-basket-item.tsx zeigt den Haken für jeden
Workflow-Eintrag. Einschränkung: WORKFLOW-LIFECYCLE-001 erlaubt manuelle Erledigung allgemein und
führt „Welche Kontrollen müssen vor manueller Erledigung erfolgen?“ als offene Frage. Dagegen stehen
die Sperre in item-row.tsx und der Satz in workflows-formulare.md, ein n8n-Trigger gelte erst nach
Übergabe an eine zustellbare Route als abgeschlossen.

**Behebung.** Serverseitig das Erledigen nicht angestoßener Versandschritte ablehnen oder nur als
ausdrückliches, auditiertes „ohne Ausführung erledigen“ zulassen und den Haken im Arbeitskorb
entsprechend zeigen; Test je Schrittart.

**Zu entscheiden.** Dürfen E-Mail-, Anforderungs-, Formular- und n8n-Schritte ohne Ausführung als
erledigt gelten, und wenn ja, mit welchem Nachweis?

**Stellen.**
[workflows/actions.ts:241](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[work-basket-item.tsx:60](../../../apps/web/src/components/work-basket-item.tsx) ·
[personal.tsx:206](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/personal.tsx>) ·
[WORKFLOW-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/workflow-lifecycle-001-konsistenter-abschluss.md)

### M51

**Zurückgesetzter Nicht-Aufgaben-Schritt lässt sich in der Workflow-Ansicht nicht mehr
abschließen.**

Workflows, Anforderungen und n8n. Nachgestellt.

Setzt jemand in der Workflow-Ansicht einen erledigten E-Mail-, Anforderungs-, Formular- oder
n8n-Schritt zurück, lässt er sich dort weder abhaken noch erneut anstoßen, und der Workflow bleibt
offen. Das Zurücksetzen löscht nur die Erledigung, nicht den Anstoß, während die Ansicht beide
Schaltflächen danach sperrt oder ausblendet.

**Nachweis.**

Eigener DB-Lauf CLIENT_EMAIL: ausgeführt, zurückgesetzt → {doneAt:null, startedAt gesetzt, Workflow
ACTIVE}, erneutes Anstoßen „Schritt wurde bereits angestoßen.“ Mit einem um eine Stunde gealterten
startedAt meldet der Server Erfolg, insgesamt aber nur 1 Mail. Gerenderte Zeile in diesem Zustand
für CLIENT_EMAIL, CLIENT_REQUEST und N8N_TRIGGER: Haken disabled, kein „Anstoßen“; bei TASK ist der
Haken frei. Umweg: Haken im Arbeitskorb der zugewiesenen Person, bei Anforderungen auch erneutes
Schließen.

**Behebung.** Den Haken für bereits angestoßene Schritte freigeben, damit ein versehentliches
Zurücksetzen umkehrbar ist; Komponententest für „angestoßen, nicht erledigt“ je Schrittart.

**Stellen.**
[item-row.tsx:103](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[item-row.tsx:297](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[workflows/actions.ts:256](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[WORKFLOW-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/workflow-lifecycle-001-konsistenter-abschluss.md)

### M52

**n8n-Schritt bleibt nach erstem Anstoß ohne Route dauerhaft blockiert, auch wenn die Route danach
angelegt wird.**

Workflows, Anforderungen und n8n. Nachgestellt.

Wird ein n8n-Schritt angestoßen, bevor eine Route für sein Event besteht, bleibt er auch nach dem
Anlegen der Route blockiert und zeigt weiter die Aufforderung, die Route zu speichern. Der erste
Versuch liegt als „übersprungen“ unter einem festen Schlüssel, und jeder weitere Versuch liest nur
dieses Ergebnis zurück.

**Nachweis.**

Eigener DB-Lauf (Zustellmodus production): 1. Anstoß ohne Abonnement {ok:false, „… nicht abonniert;
Webhook-Route speichern und aktivieren“}; Route mit diesem Event über saveN8nEndpointTx aktiv
gespeichert; 2. Anstoß mit wortgleicher Meldung; neuer Schritt mit derselben Route {ok:true,
itemMarkedDone:true}. Outbox: SKIPPED für den ersten, PENDING für den neuen.
replayUnroutedN8nEventTx nimmt nur UNROUTED. ADR 0013 begründet SKIPPED mit nie abonnierten
Katalogevents, nicht mit einem ausdrücklich angestoßenen Schritt.

**Behebung.** Bei erneutem ausdrücklichem Anstoß ein SKIPPED-Ereignis ohne versandte Zustellung neu
planen; DB-Test „anstoßen, Route anlegen, erneut anstoßen“.

**Stellen.** [outbox-enqueue.ts:100](../../../packages/n8n-shared/src/outbox-enqueue.ts) ·
[outbox-enqueue.ts:147](../../../packages/n8n-shared/src/outbox-enqueue.ts) ·
[execute-step.ts:819](../../../apps/web/src/server/workflows/execute-step.ts) ·
[workflow-n8n-dispatch.ts:134](../../../apps/worker/src/jobs/workflow-n8n-dispatch.ts) ·
[WORKFLOW-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/workflow-lifecycle-001-konsistenter-abschluss.md)

### M53

**Heute fällige Workflow-Schritte gelten bereits als überfällig.**

Workflows, Anforderungen und n8n. Nachgestellt.

Workflow-Schritte und DSGVO-Anfragen erscheinen schon am Tag ihrer Fälligkeit als überfällig, auch
in der Kennzahl der Workflow-Übersicht; der Arbeitskorb führt denselben Schritt unter „Heute“. Die
Datumsspalte wird mit der aktuellen Uhrzeit statt mit dem Berliner Kalendertag verglichen.

**Nachweis.**

Eigene gerenderte Seiten am 21.12.2026: Übersicht „Überfällig|1“, Badge „überfällig“ bei „fällig
21.12.2026“; workBasketBucket für denselben Wert „today“. Schrittzeile: 20.12. rot, 21.12. rot,
22.12. nicht rot. DSGVO-Liste: Frist heute rot mit Warnzeichen. cockpit-blocks.tsx:258 nur gelesen
(gleicher Vergleich). docs/reviews/2026-11-21-berliner-kalendertag.md:67 legt fest, dass das heutige
Datum noch fristgerecht ist, behandelt aber diese Stellen nicht. Reine Anzeige, keine gespeicherten
Daten betroffen.

**Behebung.** Alle genannten Vergleiche auf dueDate &lt; berlinTodayUtcMidnight() umstellen; Tests
mit gestern, heute und morgen je Ansicht.

**Stellen.**
[workflows/page.tsx:103](<../../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
[workflows/page.tsx:216](<../../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
[item-row.tsx:143](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[cockpit-blocks.tsx:258](<../../../apps/web/src/app/staff/(protected)/clients/[id]/cockpit-blocks.tsx>) ·
[dsgvo/page.tsx:75](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/page.tsx>)

### M54

**Bearbeiten einer n8n-Route verwirft wartende Zustellungen endgültig und ohne Hinweis.**

Workflows, Anforderungen und n8n. Nachgestellt.

Ergänzt ein Admin an einer n8n-Route nur ein weiteres Event oder eine Test-URL, werden alle
wartenden Zustellungen dieser Route verworfen, obwohl Ziel und Abonnement unverändert sind. Sie
lassen sich danach weder erneut versuchen noch zuordnen, und die Oberfläche meldet nur
„Workflow-Route gespeichert.“ Jede Änderung an Events oder Test-URL gilt im Code als Zielwechsel.

**Nachweis.**

Eigener DB-Lauf: request.opened PENDING an Route W; dieselbe Route nur um client.created ergänzt →
Outbox und Zustellung SKIPPED, „n8n-Route oder Event-Zuordnung wurde geändert“. „Jetzt zuordnen“:
„nicht mehr offen …“, „Erneut versuchen“: „Nur fehlgeschlagene Zustellungen …“. Dasselbe beim bloßen
Ergänzen der Test-URL; eine FAILED-Zustellung blieb dabei wiederholbar. validation.test.ts prüft nur
ein entferntes Event und eine geänderte Produktions-URL. Erfolgstext laut endpoints.ts nur
„Workflow-Route gespeichert.“; die Zahl der Abbrüche steht nur im Audit.

**Behebung.** Nur Zustellungen abbrechen, deren Ziel sich ändert oder deren Event entfernt wurde,
und die Zahl der Abbrüche melden; Tests für „Event ergänzt“ und „Test-URL ergänzt“.

**Stellen.** [validation.ts:249](../../../apps/web/src/server/n8n-settings/validation.ts) ·
[endpoints.ts:76](../../../apps/web/src/server/n8n-settings/endpoints.ts)

### M55

**Mandatsübergabe ist ab 201 Dokumenten im Bestand nicht aufrufbar, obwohl die Grenze für die
Auswahl gedacht ist.**

Workflows, Anforderungen und n8n. Nachgestellt.

Hat ein Mandat mehr als 200 Dokumente im Bestand, bricht die Seite zur Mandatsübergabe mit einem
Fehler ab; Vorbereitung und Abschluss laufen in dieselbe Prüfung. Die Meldung verlangt, den Bestand
einzugrenzen, dafür gibt es aber keine Funktion. Ursache: Die Grenze wird beim Laden auf den ganzen
Bestand angewendet statt auf die ausgewählten Dokumente.

**Nachweis.**

Echte Übergabeseite gegen eigene PostgreSQL-Datenbank: Mit 200 Dokumenten gerendert, mit 201 wirft
sie „ActionError: Der Bestand ist für den interaktiven Übergabeumfang zu groß. Bitte zunächst
fachlich eingrenzen; es wird nichts gekürzt.“ Gezählt werden alle nicht gelöschten Dokumente ohne
Mandatsartefakt, vor dem Filter auf saubere Fassungen. Die Seite selbst beschreibt die 200 im
Zusammenhang mit der Auswahl (offboarding/page.tsx:123-124), die Moduldoku nennt „200 Dokumente,
insgesamt 100 MiB“. Der Abbruch statt Kürzung ist erkennbar gewollt, eine Möglichkeit zum Eingrenzen
gibt es aber nicht. Vorbereitung und Abschluss nutzen denselben Lader.

**Behebung.** Bestand seitenweise oder gefiltert laden und die 200er-Grenze auf die Auswahl
anwenden; DB-Test mit 201 Dokumenten im Bestand und kleiner Auswahl.

**Zu entscheiden.** Gilt die Grenze von 200 Dokumenten für den Bestand oder nur für die ausgewählten
Dokumente?

**Stellen.** [offboarding.ts:77](../../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
[offboarding.ts:112](../../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
[offboarding/page.tsx:31](<../../../apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/page.tsx>) ·
[offboarding/page.tsx:123](<../../../apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/page.tsx>) ·
[CLIENT-OFFBOARDING-001](../../fachkatalog/regeln/mandat-und-zugriff/client-offboarding-001-gepruefte-uebergabe.md)

### M56

**Gelöschter Leitfaden blockiert Workflow-Start, Vorlagenspeicherung und Anforderung aus Vorlage
dauerhaft mit „Datenbankfehler.“.**

Workflows, Anforderungen und n8n. Nachgestellt.

Löscht ein ADMIN/PARTNER einen Wissensartikel, der mit einem Vorlagenschritt oder einer
Anforderungsvorlage verknüpft ist, scheitern Workflow-Start, Speichern der Vorlage und Anforderungen
aus dieser Vorlage nur noch mit „Datenbankfehler.“. Auch schon laufende Schritte „Anforderung an
Mandant“ lassen sich nicht mehr anstoßen. Ursache: Das Löschen bereinigt wiki_article_ids nicht, der
Trigger check_wiki_context lehnt jede neue Zeile mit der alten ID ab, und die Leitfadenseite kann
die verschwundene ID nicht abwählen.

**Nachweis.**

Eigene Datenbank, echte Aktionen als ADMIN: Verknüpfen von Schritt und Anforderungsvorlage ok, Start
ok. Nach deleteArticleAction (Artikel weg): startInstanceAction, quickStartWorkflowAction,
saveTemplateAction und createRequestAction mit Vorlage liefern je
{ok:false,error:„Datenbankfehler.“}, Log P0001 „Knowledge article outside tenant“.
saveKnowledgeContextAction mit alter plus neuer ID: „Nur veröffentlichte Kanzleiartikel können
verknüpft werden.“ Leere Liste per API ginge, die Oberfläche kann die unsichtbare ID aber nicht
abwählen (editor.tsx:17 und 87). Zusätzlich: ein bereits gestarteter CLIENT_REQUEST-Schritt mit der
kopierten ID scheitert beim Anstoßen genauso und bleibt startedAt=null. Nach bloßem Entpublizieren
läuft der Start weiter, nur die Verknüpfung ist nicht mehr änderbar. KNOWLEDGE-CONTEXT-001 regelt
nur das Entpublizieren.

**Behebung.** Beim Löschen die ID in derselben Transaktion aus workflow_step, workflow_item,
request_template und request entfernen (oder das Löschen mit Nennung der Verwendungen ablehnen), auf
der Leitfadenseite nicht mehr verfügbare IDs abwählbar machen und einen DB-Test „Artikel löschen,
dann Vorlage starten“ ergänzen.

**Zu entscheiden.** Soll das Löschen verknüpfter Artikel blockiert werden oder die Verknüpfung
automatisch entfallen? KNOWLEDGE-CONTEXT-001 sagt dazu nichts und muss ergänzt werden.

**Stellen.**
[knowledge/actions.ts:293](<../../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
[app.check_wiki_context().sql:15](<../../../packages/db/prisma/sql/functions/app.check_wiki_context().sql>) ·
[workflows/actions.ts:112](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[workflows/actions.ts:178](<../../../apps/web/src/app/staff/(protected)/workflows/actions.ts>) ·
[requests/actions.ts:235](<../../../apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts>) ·
[execute-step.ts:582](../../../apps/web/src/server/workflows/execute-step.ts) ·
[editor.tsx:17](<../../../apps/web/src/app/staff/(protected)/knowledge/context/editor.tsx>) ·
[context/actions.ts:27](<../../../apps/web/src/app/staff/(protected)/knowledge/context/actions.ts>) ·
[KNOWLEDGE-CONTEXT-001](../../fachkatalog/regeln/mandat-und-zugriff/knowledge-context-001-interne-leitfaeden.md)

### M57

**Ticket mit deaktivierter zuständiger Person lässt sich nicht mehr umverteilen oder klonen.**

Workflows, Anforderungen und n8n. Nachgestellt.

Wird eine für ein Ticket zuständige Person deaktiviert, lässt sich das Ticket in der Oberfläche
nicht mehr umverteilen und nicht klonen: „Mindestens eine zuständige Person ist unbekannt oder
inaktiv.“ Ursache: Das Formular sendet die deaktivierte ID aus der Vorbelegung mit, zeigt sie aber
nicht zum Abwählen an; das Klonen übernimmt die Liste ungefiltert. Ausweg ist nur, das Konto
vorübergehend wieder zu aktivieren.

**Nachweis.**

Rendertest AssigneeForm mit assigneeIds=\[„inaktiv“\], staffOptions=\[aktiv\]: eine Checkbox („Anna
Muster“), gesendet {staffIds:\[„inaktiv“,„aktiv“\]}. Eigene Datenbank: setActiveAction(false) ok,
Zuweisung bleibt bestehen; setReminderAssigneesAction(\[inaktiv, ich\]) und cloneReminderAction
liefern „Mindestens eine zuständige Person ist unbekannt oder inaktiv.“;
setReminderAssigneesAction(\[ich\]) allein ist ok, der Server könnte also umverteilen. detail.ts:305
gibt auch deaktivierte Zuständige an das Formular. Abgrenzung: Umverteilen an eine andere Person
scheitert derzeit zusätzlich an H7 (RLS auf notification); dieser Fehler hier besteht unabhängig
davon und bleibt nach dessen Behebung.

**Behebung.** Startauswahl in AssigneeForm und LinkedTicketForm auf staffOptions begrenzen
(Deaktivierte als Hinweis nennen), in cloneReminderTx ohne ausdrückliche Auswahl inaktive Personen
auslassen und beides mit einem deaktivierten Zuständigen testen.

**Stellen.**
[ticket-forms.tsx:110](<../../../apps/web/src/app/staff/(protected)/reminders/[id]/ticket-forms.tsx>) ·
[ticket-forms.tsx:27](<../../../apps/web/src/app/staff/(protected)/reminders/[id]/ticket-forms.tsx>) ·
[reminders/service.ts:281](../../../apps/web/src/server/reminders/service.ts) ·
[reminders/service.ts:117](../../../apps/web/src/server/reminders/service.ts) ·
[reminders/service.ts:456](../../../apps/web/src/server/reminders/service.ts) ·
[reminder-detail-view.tsx:142](<../../../apps/web/src/app/staff/(protected)/reminders/[id]/reminder-detail-view.tsx>) ·
[reminders-overview.tsx:218](<../../../apps/web/src/app/staff/(protected)/reminders/reminders-overview.tsx>) ·
[REMINDER-TICKET-001](../../fachkatalog/regeln/mandat-und-zugriff/reminder-ticket-001-verweise-und-archiv.md)

### M58

**„Schritt hinzufügen“ mit Vorgabe „— ich (Standard) —“ legt einen Schritt ohne Bearbeiter an.**

Workflows, Anforderungen und n8n. Nachgestellt.

„Schritt hinzufügen“ mit der Vorgabe „— ich (Standard) —“ legt den Workflow-Schritt ohne Bearbeiter
an. Er fehlt dadurch bei allen im Arbeitskorb, in „Mein Tag“ und im Filter „Mir zugewiesen“, auch
wenn eine Fälligkeit gesetzt ist. Ursache: Das Formular sendet null, die Aktion setzt die
angemeldete Person nur bei fehlendem Feld ein.

**Nachweis.**

Rendertest AddStepForm: Auswahl „— ich (Standard) —“, gesendet assigneeStaffId:null. Echte
addItemToInstanceAction gegen eigene Datenbank: mit null gespeichert assigneeStaffId=null, ohne das
Feld die angemeldete Person. Folge ist größer als gemeldet: server/dashboard/my-day.ts:86 und der
Arbeitskorb (server/work/basket.ts) laden nur Schritte mit assigneeStaffId = ich. Kein Test hält
null als gewollt fest; der Kommentar actions.ts:553-556 nennt den aktuellen User als Standard.

**Behebung.** Im Formular `assigneeStaffId || undefined` senden und die Standardauswahl mit einem
Test absichern.

**Stellen.**
[add-step-form.tsx:88](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/add-step-form.tsx>) ·
[workflows/actions.ts:606](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[my-day.ts:86](../../../apps/web/src/server/dashboard/my-day.ts)

### M59

**PDF-Begleittexte für Vollmachten und Rechnungen haben keine Wirkung.**

Dokumente und E-Mail. Am Code nachgelesen.

Die unter Einstellungen, Module gespeicherten Begleittexte für Vollmachten und Rechnungen werden von
keinem Versandweg gelesen. Mandanten erhalten weiterhin die E-Mail-Vorlage des Rechnungstyps bzw.
„invoice-sent“ oder „poa-sign“. Betroffen sind die Standardmodi; ein Moduswechsel setzt die
gespeicherten Texte zudem auf leer.

**Nachweis.**

Eigene Suche nach pdfTemplate/pdfSubject/pdfBody (Groß-/Kleinschreibung egal) über apps, packages,
scripts, docs und infra sowie git grep außerhalb von apps/web/src: Treffer nur in modules.ts,
modules-actions.ts, modules-form.tsx und zwei Tests, kein Leser im Versand.
uploadExternalInvoiceAction nutzt „slug: checked.mailTemplateSlug ?? invoice-sent“
(invoices/actions.ts:1040), die Vollmacht „poa-sign“ (send-for-signature.ts:157), jeweils mit
eigenem Ersatztext. external-form.tsx:214 nennt selbst die Mail-Vorlage des Rechnungstyps als
Quelle. Kein Hinweis in docs, dass die Felder stillgelegt sind. PDF_TEMPLATE und EXTERNAL sind die
Standardmodi.

**Behebung.** Felder samt Schema entfernen und im Formular auf die E-Mail-Vorlagen verweisen (oder
die Texte im Versand verwenden), abgesichert durch einen Test des tatsächlich versendeten Texts.

**Zu entscheiden.** Sollen die Begleittexte entfallen (E-Mail-Vorlagen als einzige Quelle) oder im
Versand tatsächlich verwendet werden, und mit welchem Vorrang gegenüber der Vorlage des
Rechnungstyps?

**Stellen.**
[modules-actions.ts:122](<../../../apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts>) ·
[modules-form.tsx:230](<../../../apps/web/src/app/staff/(protected)/admin/settings/modules-form.tsx>) ·
[modules-form.tsx:295](<../../../apps/web/src/app/staff/(protected)/admin/settings/modules-form.tsx>) ·
[modules.ts:59](../../../apps/web/src/server/settings/modules.ts) ·
[invoices/actions.ts:1040](<../../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
[send-for-signature.ts:157](../../../apps/web/src/server/poa/send-for-signature.ts)

### M60

**Eine einzige fremde E-Mail mit NUL-Zeichen hält den Abruf des Postfachs dauerhaft an.**

Dokumente und E-Mail. Nachgestellt.

Eine eingehende Mail mit NUL-Zeichen im Text lässt sich nicht speichern (PostgreSQL 22021). Der
Abruf bleibt bei jedem Lauf an ihr hängen, alle späteren Mails des Postfachs werden nicht mehr
abgeholt, und die Fehlermeldung verweist irreführend auf TLS, Zugang und Virenscanner. Ursache:
persistParsedMessage schreibt den Mailtext ungefiltert, und dauerhafte Inhaltsfehler werden wie
vorübergehende Transportfehler behandelt.

**Nachweis.**

Eigener TLS-IMAP-Testserver mit echtem imapflow/mailparser, PostgreSQL und pollMailbox: Von drei
Mails enthält UID 2 ein NUL-Zeichen im Text. Nach drei Läufen steht last_uid=1, enabled=true,
lastError „Abruf fehlgeschlagen. TLS, Zugang, IMAP-Freigabe und Virenscanner prüfen.“, Nachricht 2
ist PENDING und leer, Nachricht 3 wurde nie angelegt. Datenbankfehler 22021 „invalid byte sequence
for encoding „UTF8“: 0x00“. Dasselbe bei UTF-16-Text mit falsch angegebenem Zeichensatz iso-8859-1.
Kontrolle ohne NUL läuft durch.

**Behebung.** NUL-Zeichen aus allen gespeicherten Textfeldern entfernen und dauerhafte Inhaltsfehler
einer Nachricht als BLOCKED ablegen und weiterlaufen; Regressionstest mit NUL-Mail zwischen zwei
normalen Mails.

**Stellen.** [imap.ts:245](../../../packages/mail/src/imap.ts) ·
[imap.ts:212](../../../packages/mail/src/imap.ts) ·
[imap.ts:265](../../../packages/mail/src/imap.ts) ·
[MAIL-INBOX-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/mail-inbox-001-bestaetigte-ablage.md)

### M61

**Fehlgeschlagener Portal-Mailhinweis: Kanzlei-Hinweis und Journal gehen verloren, „Erneut senden“
erscheint nie.**

Dokumente und E-Mail. Nachgestellt.

Lehnt der Mailserver die Hinweismail zu einer Portalnachricht ab, scheitert auch der interne
Fehlhinweis, weil der Datenbank-Trigger den Ressourcentyp portal_inbox_message nicht kennt. Die
Kanzlei erfährt nichts von der fehlenden Zustellung, und die Mail wird nicht zur Wiederholung
angeboten.

**Nachweis.**

Echte sendInboxClientActivityMail samt Dispatcher gegen PostgreSQL mit RLS, Versandattrappe
antwortet mit SMTP 554: Der erste Aufruf wirft 22023 „Unklassifizierter Notification-Ressourcentyp:
portal_inbox_message“. Der zweite liefert {delivered:false, attempted:0, accepted:0,
safeToRetry:false}. Im Journal steht nur client_activity_mail_claimed, es gibt 0 Hinweise
SYSTEM_MAIL_FAILED, und retryableInboxClientMailsTx liefert nichts. Die Trigger-Funktion
app.notification_derive_client_scope kennt den Typ nicht; der vorhandene Test ersetzt notify durch
eine Attrappe.

**Behebung.** Hinweis mit dem bekannten Typ portal_inbox_thread anlegen oder portal_inbox_message in
notification_derive_client_scope aufnehmen; DB-Test mit echtem Trigger und abgelehntem Versand.

**Stellen.** [client-notification.ts:226](../../../apps/web/src/server/inbox/client-notification.ts) ·
[client-notification.ts:201](../../../apps/web/src/server/inbox/client-notification.ts) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### M62

**Link in der Portal-Hinweismail ist im HTML-Teil kaputt und führt auf eine Fehlerseite.**

Dokumente und E-Mail. Nachgestellt.

Die Hinweismail an Mandanten zu neuen Portalnachrichten enthält einen kaputten Link: Der
Mailrenderer unterstützt keine Markdown-Links und nimmt die schließende Klammer in die Adresse auf.
Der Klick führt auf eine ungültige Kennung und damit auf einen Fehler statt zur Nachricht.

**Nachweis.**

Erzeugtes HTML: „\[Nachrichtenfach öffnen\](&lt;a
href="http://localhost:3000/portal/inbox/&lt;uuid>)" …>…)&lt;/a>“. Der Textteil enthält ebenfalls
die rohe Markdown-Schreibweise. getPortalInboxThreadTx wirft für die ID mit angehängter Klammer
„invalid input syntax for type uuid“; die Portalseite prüft die ID vorher nicht. Der Renderer kennt
nur nackte Adressen (/(https?:\\/\\/\[^\\s&lt;"''\]+)/g). Eine abweichende Vorlage in Migrationen
oder Datenbank gibt es nicht.

**Behebung.** Im Mailtext die nackte Adresse auf eigener Zeile verwenden oder Markdown-Links im
Renderer unterstützen; Test auf das exakte href im erzeugten HTML.

**Stellen.** [client-notification.ts:169](../../../apps/web/src/server/inbox/client-notification.ts) ·
[markdown.ts:73](../../../packages/mail/src/markdown.ts) ·
[\[id\]/page.tsx:37](<../../../apps/web/src/app/portal/(protected)/inbox/[id]/page.tsx>)

### M63

**Nicht erreichbarer Mailserver macht aus jedem Versandauftrag „unklar“ statt ihn zu wiederholen.**

Dokumente und E-Mail. Nachgestellt. Teilweise bestätigt.

Ist der Mailserver kurz nicht erreichbar (Verbindung abgelehnt), endet jede anstehende Mandantenmail
sofort als „Versandstatus unklar“ und wird nicht automatisch wiederholt, obwohl sie nachweislich
nicht übergeben wurde. Das ist als vorsichtige Einstufung dokumentiert, widerspricht aber der
Anwenderdokumentation und verlangt nach jeder Störung Handarbeit je Mail.

**Nachweis.**

processMailOutbox mit echtem Versand auf einen geschlossenen Port: Lauf 1 {processed:1,
retryPending:0, escalated:1}, Status UNKNOWN, attemptCount 1, kein nächster Versuch, nodemailer-Code
ESOCKET; Lauf 2 zwei Stunden später verarbeitet 0. Entkräftend: Das Verhalten ist bewusst gewählt
(Kommentar packages/mail/src/dispatch.ts:345-349; TAX-DEADLINE-AUTOREQUEST-001 erklärt übrige Fehler
vor dem SMTP-Kontakt ausdrücklich zu UNKNOWN). Es entsteht ein Hinweis „Versandstatus … unklar“, und
„Erneut senden“ ist möglich. Die Anwenderdoku (kalender-fristen-bescheide.md:114-117) begrenzt den
Fall dagegen auf Fehler nach Beginn der SMTP-Verbindung.

**Behebung.** Fehler beim Verbindungsaufbau (syscall connect, Namensauflösung) als nicht versendet
einstufen und regulär wiederholen; Test mit geschlossenem Port, Gegenprobe mit Abbruch nach DATA.

**Zu entscheiden.** Dürfen Fehler beim Verbindungsaufbau und bei der Namensauflösung als eindeutig
nicht versendet gelten und automatisch wiederholt werden? TAX-DEADLINE-AUTOREQUEST-001 legt derzeit
das Gegenteil fest.

**Stellen.** [dispatch.ts:350](../../../packages/mail/src/dispatch.ts) ·
[mail-outbox.ts:233](../../../apps/worker/src/jobs/mail-outbox.ts) ·
[MAIL-OUTBOX-001](../../fachkatalog/regeln/mandat-und-zugriff/mail-outbox-001-mandantenmail-zustellung.md)

### M64

**Einzeldownload von Office-, CSV-, ZIP- und TIFF-Dateien verliert die Dateiendung.**

Dokumente und E-Mail. Nachgestellt.

Beim Einzeldownload verlieren Word-, Excel-, CSV- und TIFF-Dateien ihre Dateiendung und lassen sich
nicht per Doppelklick öffnen. Der Upload kürzt die Endung aus dem Titel, und die Auslieferung leitet
sie aus dem bereits auf application/octet-stream herabgesetzten Typ ab statt aus dem gespeicherten.

**Nachweis.**

Echte Routen: Der Einzeldownload liefert xlsx, docx, csv und tiff als application/octet-stream mit
filename „Summenliste Q3“, „Brief“, „Liste“, „Scan“ ohne Endung. Der Sammeldownload derselben
Dokumente liefert „Summenliste Q3.xlsx“, „Brief.docx“, „Liste.csv“, „Scan.tiff“. PDF ist in beiden
Wegen richtig. Der Upload entfernt die Endung aus dem vorgeschlagenen Titel.

**Behebung.** filenameWithExtension mit dem gespeicherten document.mimeType statt mit dem
Auslieferungstyp aufrufen; Routentest je Dateityp auf Content-Disposition.

**Stellen.** [delivery.ts:189](../../../apps/web/src/server/documents/delivery.ts) ·
[document-upload-button.tsx:186](../../../apps/web/src/components/document-upload-button.tsx) ·
[browser-operations.ts:110](../../../apps/web/src/components/document-explorer/browser-operations.ts) ·
[workflow-upload-button.tsx:90](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/workflow-upload-button.tsx>)

### M65

**Neue Dokumentversion mit anderem Dateityp behält den Typ der ersten Version.**

Dokumente und E-Mail. Nachgestellt.

Wird als neue Version eine Datei anderen Typs hochgeladen (etwa das PDF zum Word-Entwurf), bleibt
der alte Dateityp am Dokument stehen. Downloads liefern danach ein PDF mit Endung .docx und falschem
Inhaltstyp, das sich nicht öffnen lässt. Ursache: Der beim Upload erkannte Typ wird nicht
übernommen.

**Nachweis.**

Echte Route: Zu einem DOCX wird ein PDF als Version 2 hochgeladen. Antwort 200, versionNo 2,
document.mimeType bleibt wordprocessingml. Der Sammeldownload liefert „Vertragsentwurf.docx“ mit
Inhaltstyp wordprocessingml, die Bytes beginnen mit „%PDF-1.7“. Das Formular schränkt den Dateityp
nicht ein, document_version hat keine Typspalte, und die Route aktualisiert am Dokument nur
retentionUntil.

**Behebung.** Den erkannten Typ je Version speichern und bei Auslieferung verwenden, mindestens
document.mimeType beim Anlegen der neuen Version aktualisieren; Routentest DOCX auf PDF.

**Zu entscheiden.** Typ je Version speichern (alte Fassungen bleiben richtig benannt) oder nur den
Typ des Dokuments fortschreiben beziehungsweise Typwechsel ablehnen?

**Stellen.**
[commit/route.ts:306](../../../apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts) ·
[new-version-form.tsx](<../../../apps/web/src/app/staff/(protected)/documents/[id]/new-version-form.tsx>) ·
[src/service.ts:886](../../../packages/storage/src/service.ts) ·
[DOC-VERSION-IMMUTABILITY-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/doc-version-immutability-001-geschuetzte-versionen.md)

### M66

**DATEV-Belegexport enthält Dokumente aus dem Papierkorb ohne Kennzeichnung.**

Dokumente und E-Mail. Nachgestellt.

Der DATEV-Belegexport enthält auch ausgeblendete (in den Papierkorb gelegte) Belege, ohne sie zu
kennzeichnen. Ein beim falschen Mandanten abgelegter und deshalb gelöschter Beleg geht so weiterhin
mit in das Paket. Der Export filtert als einziger dieser Wege nicht auf deletedAt.

**Nachweis.**

Echte Route: Ein mit Begründung „Falscher Mandant“ ausgeblendetes Dokument (deletedAt gesetzt) liegt
als reguläre Datei im ZIP und als Zeile in index.csv, das Manifest meldet „4 von 4“. Die Abfrage
enthält keinen deletedAt-Filter. Der Sammeldownload (documents/download/route.ts:99, 141) und die
Anzeige des Knopfs filtern dagegen. Handbuch, GoBD-Beschreibung und bekannte Grenzen nennen keine
gewollte Aufnahme.

**Behebung.** deletedAt: null in die Auswahl aufnehmen oder ausgeblendete Belege in index.csv und
Manifest ausdrücklich kennzeichnen; Routentest mit ausgeblendetem Beleg.

**Zu entscheiden.** Sollen ausgeblendete, aber aufbewahrungspflichtige Belege im Export fehlen oder
gekennzeichnet enthalten sein?

**Stellen.**
[datev-belege-export/route.ts:133](../../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts) ·
[download/route.ts:99](../../../apps/web/src/app/api/staff/documents/download/route.ts)

### M67

**P2002 wird innerhalb der abgebrochenen Transaktion behandelt: gleicher Artikeltitel und
RSS-Zurücksetzen schlagen immer fehl.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Ein zweiter Wissensartikel mit gleichem Titel lässt sich nie speichern („Datenbankfehler.“), und
„Standard wiederherstellen“ im RSS-Reader scheitert, sobald noch ein Standardfeed vorhanden ist. Der
Eindeutigkeitsfehler wird in derselben Transaktion abgefangen, die PostgreSQL dann schon abgebrochen
hat; die Wiederholung kann nicht gelingen.

**Nachweis.**

Eigener Lauf mit echten Actions: „Z5 1 REDIRECT /staff/knowledge/...“, „Z5 2 {ok:false,
Datenbankfehler.}“, „Z5 Anzahl 1“. RSS: „rss1 {ok:true}“, nach Löschen von BFH „rss2 {ok:false,
Datenbankfehler.} \[„BMF“\]“; Log: 25P02 „current transaction is aborted“. Übrige P2002-Stellen in
apps/web geprüft: privacy/actions.ts wirft sofort weiter, rss-feed-actions.ts:105,
invoices/actions.ts:726 und :1088 fangen außerhalb der Transaktion.

**Behebung.** Slug-Wiederholung um withTenantContext herum legen (oder Slug vorab bestimmen) und
Feeds mit createMany({ skipDuplicates: true }) anlegen; je ein Test gegen echtes PostgreSQL.

**Stellen.**
[knowledge/actions.ts:186](<../../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
[defaults.ts:51](../../../apps/web/src/server/rss/defaults.ts) ·
[rss-feed-actions.ts:161](<../../../apps/web/src/app/staff/(protected)/dashboard/rss-feed-actions.ts>)

### M68

**Entwürfe von Wissensartikeln sind nach dem Speichern nicht mehr auffindbar.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Ein ohne „Veröffentlicht“ gespeicherter oder nachträglich zurückgezogener Wissensartikel erscheint
in keiner Liste und keiner Suche mehr und ist nur über seine direkte Adresse erreichbar. Alle
Abfragen filtern fest auf veröffentlichte Artikel; eine Entwurfsansicht fehlt, obwohl die Liste
schon ein Kennzeichen „Entwurf“ vorsieht.

**Nachweis.**

Artikel „Mein Entwurf“ ohne Haken gespeichert (REDIRECT auf den Artikel), danach echte Listenseite:
„Z7 Liste vorher \[Frisch, Kassenfuehrung, Alt\]“, der Entwurf fehlt. Gelesen: Bereichssuche
(knowledge/actions.ts), globale Suche (api/staff/search/route.ts:164) und Wissenskontext filtern
ebenfalls auf published = TRUE; weitere Listen mit kbArticle gibt es nicht. Der Editor bietet den
Haken „Veröffentlicht (für alle Mitarbeiter sichtbar)“ ausdrücklich an, das Kennzeichen „Entwurf“ in
der Liste ist unerreichbar. Heraufgestuft, weil die angebotene Entwurfsfunktion im normalen Gebrauch
die Arbeit unauffindbar macht.

**Behebung.** Entwürfe in der Liste anzeigen (eigener Filter oder Abschnitt) und per Seitentest
prüfen, dass ein gespeicherter Entwurf auffindbar ist.

**Zu entscheiden.** Ob Entwürfe alle Mitarbeitenden, nur Verfasser oder auch Admins sehen.

**Stellen.**
[knowledge/page.tsx:37](<../../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>) ·
[knowledge/page.tsx:176](<../../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>) ·
[knowledge/actions.ts:364](<../../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
[search/route.ts:164](../../../apps/web/src/app/api/staff/search/route.ts) ·
[article-editor.tsx:239](<../../../apps/web/src/app/staff/(protected)/knowledge/article-editor.tsx>)

### M69

**Quantenlos-Ziehung scheitert nach dem Engine-Aufruf und blockiert alle weiteren Ziehungen.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Trifft eine Quantenlos-Ziehung einen Mandanten, scheitert sie nach dem Engine-Aufruf, weil los.ts
beim Anlegen der Wiedervorlage das nicht mehr vorhandene Feld assigneeStaffId übergibt. Der offene
Start blockiert danach jede weitere Ziehung; Freigeben und Fortsetzen scheitern ebenfalls. Der
Unit-Test schreibt das alte Feld gegen einen Mock fest.

**Nachweis.**

Ziehung mit Mandantentreffer gegen eigene DB: Lauf 1 'Unknown argument `assigneeStaffId`', Lauf 2
LosStateConflictError, releaseLosStart LosNachweisInkonsistentError, resumeLosStartProof wieder
derselbe Prisma-Fehler. Der Start bleibt offen, die Engine-Antwort ist gespeichert. los.test.ts:210
erwartet das alte Feld gegen einen Mock. Herabgestuft: reines Admin-Stichprobenwerkzeug im
standardmäßig ausgeschalteten Modul, kein Datenverlust, nach der Korrektur fortsetzbar.

**Behebung.** assignees: { create: { staffId } } wie in delegate.ts verwenden, los.test.ts anpassen
und einen DB-Test für Ziehung und Fortsetzung mit Mandantentreffer ergänzen.

**Stellen.** [los.ts:692](../../../apps/web/src/server/risk/los.ts) ·
[los.test.ts:210](../../../apps/web/src/server/risk/__tests__/los.test.ts) ·
[TCMS-SAMPLE-PROOF-001](../../fachkatalog/regeln/subsumtion-und-tcms/tcms-sample-proof-001-rahmenbindung.md)

### M70

**Bloßes Öffnen einer Subsumtion schreibt „risk.analysis.reformatted“ in die Audit-Kette.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Öffnet eine Person mit Schreibrecht eine nicht archivierte Subsumtion nur zum Lesen, speichert der
Browser nach einer Sekunde das unveränderte Dokument und die Audit-Kette erhält einen Eintrag
„risk.analysis.reformatted“ auf ihren Namen. Ursache: editor.setEditable(canEdit) löst ein
Update-Ereignis und damit das automatische Speichern aus, und der Schutz vor Leeränderungen
vergleicht JSON-Text, dessen Schlüsselreihenfolge PostgreSQL (JSONB) umstellt.

**Nachweis.**

Echtes SubsumtionDocument ohne Eingabe, 1,6 s gewartet: canEdit=true → 1 Speicheraufruf mit
unverändertem Dokument, canEdit=false → 0. Im echten SubsumtionWorkspace ebenfalls 1 Aufruf von
reformatAnalysisAction ohne Eingabe. Eigene Datenbank: gespeichertes JSONB liefert
{„text“:...,„type“:...}, der Editor {„type“:...,„text“:...}; reformatSourceDoc mit demselben
Dokument dreimal → 1, 2, 3 Einträge „risk.analysis.reformatted“ mit stets gleichem before-Hash
a29c87f7... und after-Hash c4d7c174.... Der Kommentar reformat.ts:62-63 verlangt ausdrücklich das
Gegenteil (keine No-Op-Einträge).

**Behebung.** editor.setEditable(canEdit, false) verwenden und in reformat.ts schlüsselsortierte
Darstellungen vergleichen und hashen; Tests: Öffnen ohne Eingabe speichert nicht, DB-Aufruf mit
unverändertem Dokument erzeugt keinen Eintrag.

**Stellen.**
[subsumtion-document.tsx:399](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx>) ·
[subsumtion-document.tsx:314](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx>) ·
[reformat.ts:34](../../../apps/web/src/server/risk/reformat.ts) ·
[reformat.ts:60](../../../apps/web/src/server/risk/reformat.ts) ·
[RISK-AI-SUGGESTION-001](../../fachkatalog/regeln/subsumtion-und-tcms/risk-ai-suggestion-001-vorschlagscharakter.md)

### M71

**Wissensartikel zeigen &amp;amp;, &amp;lt; und Backslashes aus dem Inline-Editor als Rohtext,
Zeilenumbrüche und Unterlisten gehen in der Anzeige verloren.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Wissensartikel aus der Inline-Ansicht zeigen nach dem Speichern Rohtext: aus „Müller & Partner“ wird
„Müller &amp;amp; Partner“, aus „a_b_c.pdf“ wird „a\\\_b\\\_c.pdf“. Harte Zeilenumbrüche,
Unterlisten und fett-kursiver Text werden falsch dargestellt, auch bei vorher korrekten Artikeln
nach der ersten Bearbeitung. Ursache: Der Editor maskiert Sonderzeichen und nutzt Markdown-Formen,
die der eigene Renderer nicht kennt.

**Nachweis.**

Eigene Eingaben im echten Editor, danach renderMarkdown: „Müller & Partner“ → gespeichert „Müller
&amp;amp; Partner“ → HTML „Müller &amp;amp;amp; Partner“; „&lt; 25000 & a_b_c.pdf \* 5“ →
„&amp;amp;lt; ... &amp;amp;amp; ... a\\\_b\\\_c.pdf \\\*“; harter Umbruch → „&lt;p>Zeile 1 Zeile
2&lt;/p>“; Unterliste → „&lt;ul>&lt;li>a&lt;/li>&lt;/ul>&lt;p> – b&lt;/p>“; fett+kursiv →
„\*&lt;strong>beides&lt;/strong>\*“; Zitat mit zwei Absätzen → sichtbares „&amp;gt;“ zwischen zwei
Zitatblöcken. Ein vorher korrekt angezeigter Artikel „Müller & Partner, Umsatz &lt; 25000“ kippt
schon durch den Wechsel der Ansicht. Ausgabe bleibt escapet. N110/N110 betreffen den Mail-Umsetzer,
nicht diese Anzeige.

**Behebung.** renderMarkdown um Backslash-Maskierung, die vom Editor erzeugten Entitäten
(dekodieren, dann wie bisher escapen), harte Umbrüche, verschachtelte Listen und kombinierte
Auszeichnung erweitern; Rundlauftest Editor → getMarkdown → renderMarkdown.

**Stellen.** [markdown.ts:93](../../../apps/web/src/lib/markdown.ts) ·
[markdown.ts:59](../../../apps/web/src/lib/markdown.ts) ·
[markdown.ts:150](../../../apps/web/src/lib/markdown.ts) ·
[markdown.ts:186](../../../apps/web/src/lib/markdown.ts) ·
[rich-markdown-editor.tsx:362](<../../../apps/web/src/app/staff/(protected)/knowledge/rich-markdown-editor.tsx>)

### M72

**Ungespeicherte Bewertung einer Markierung geht bei jeder Textauswahl im Dokument verloren.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Wer in der Subsumtion eine Markierung bewertet und vor dem Speichern in den Text klickt oder dort
etwas auswählt (etwa zum Kopieren in die Notiz), verliert Notiz, Maßnahme und Risikowerte ohne
Rückfrage. Ursache: Die Eingaben liegen nur im Zustand des Bewertungsfelds, das bei jeder Auswahl
außerhalb der Markierung abgebaut wird.

**Nachweis.**

Eigener Test mit echtem SubsumtionWorkspace, SubsumtionDocument und MarkingPanel: Cursor in
Markierung, Notiz „Ausführliche Begründung“ eingetragen; Textauswahl außerhalb → „Neue eigene
Markierung“, kein Dialog; zurück in der Markierung Notiz=`''` und 0 Aufrufe von updateMarkingAction.
Zweiter Durchlauf mit bloßem Klick außerhalb: Panel weg, Notiz danach ebenfalls leer. Im Panel gibt
es weder Zwischenspeicher noch Rückfrage; der Kommentar zum key in subsumtion-selection-panel.tsx
begründet nur die Zuweisung, nicht den Verlust.

**Behebung.** Entwurf je Markierungs-ID im Workspace halten und beim erneuten Öffnen einsetzen (oder
vor dem Wechsel nachfragen); Test: Notiz eintragen, Text auswählen, zurückkehren, Notiz noch da.

**Stellen.**
[subsumtion-workspace.tsx:245](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx>) ·
[marking-panel.tsx:79](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx>) ·
[subsumtion-document.tsx:355](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx>)

### M73

**Nachweis entfernt, aber Antwort verloren: Dokument bleibt dauerhaft gesperrt, keine Funktion gibt
es wieder frei.**

Tax-CMS. Nachgestellt.

Entfernt das Tax-CMS einen bestätigten Nachweis, geht aber die Antwort verloren (Zeitlimit), bleibt
das Dokument in der Kanzleikonsole gesperrt und lässt sich nicht mehr löschen. Ein zweites Entfernen
endet mit 404, und der Abgleich beim Öffnen der Durchführung betrachtet nur Verknüpfungen ohne
Nachweis-ID. Eine Freigabe über die Anwendung gibt es danach nicht.

**Nachweis.**

Eigener DB-Test (App-Rolle, RLS, echte Trigger, Dienst-Attrappe entfernt den Nachweis und wirft dann
ZEITLIMIT): 1. Entfernen TcmsNichtVerfuegbar, 2. Entfernen TcmsNichtGefunden (404), Verknüpfung
bleibt {tcmsEvidenceId gesetzt, releasedAt null}, Kandidaten für den Abgleich 0, Löschen des
Dokuments: „verknüpft, Löschen gesperrt“. Gegenprobe mit normaler Antwort: releasedAt gesetzt,
Löschen möglich. abgleich.ts filtert `tcmsEvidenceId: null`; kein anderer Pfad gibt eine bestätigte
Verknüpfung frei. Der dokumentierte Notfall-SQL in docs/operations/tcms-betrieb.md gilt nur für
tcms_subject=„EVENT“.

**Behebung.** Beim Entfernen 404 als bereits entfernt werten und freigeben sowie den Abgleich auf
bestätigte Verknüpfungen erweitern, deren Nachweis der Dienst als entfernt meldet;
DB-Regressionstest „entfernt, Antwort verloren“.

**Stellen.**
[nachweis-aktion.ts:181](../../../apps/web/src/server/tcms/durchfuehrung/nachweis-aktion.ts) ·
[abgleich.ts:96](../../../apps/web/src/server/tcms/durchfuehrung/abgleich.ts) ·
[\[did\]/actions.ts:269](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/actions.ts>) ·
[\[id\]/actions.ts:212](<../../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
[TCMS-NACHWEIS-001](../../fachkatalog/regeln/subsumtion-und-tcms/tcms-nachweis-001-dokumentbindung.md)

### M74

**Kontrollwerte: „1,234.56“ wird still als 1,23 gespeichert statt abgewiesen.**

Tax-CMS. Nachgestellt.

Ein Betrag im englischen Format wie „1,234.56“ wird in Durchführung und Portal-Kontrollaufgabe ohne
Feldfehler als 1,23 übernommen. parseDezimal entfernt bei vorhandenem Komma alle Punkte, ohne ihre
Stellung zu prüfen; der Betragsparser des Länder-Monitors weist denselben Text ab.

**Nachweis.**

Eigener Aufruf: parseDezimal(„1,234.56“)=1.23, („1,987.10“)=1.99, („12,345.00“)=12.35; der strenge
Zwilling betragAus liefert jeweils NaN. „1.234,56“ und „1234.56“ liest parseDezimal richtig,
„1,234,567.89“ ergibt „fehler“. Der Test bereich-d-helfer.test.ts:38 heißt „alles andere ein
Formatfehler“, enthält diesen Fall aber nicht. Die Bewertung der Toleranz im Dienst habe ich nicht
ausgeführt.

**Behebung.** Einen gemeinsamen strengen Parser verwenden, der Punkte nur als Dreiergruppen vor dem
Komma zulässt, und „1,234.56“, „12,345.00“ und „1.23,4“ als Formatfehler testen.

**Stellen.** [werte.ts:71](../../../apps/web/src/components/tcms/durchfuehrung/werte.ts) ·
[formular.ts:72](../../../apps/web/src/server/tcms/durchfuehrung/formular.ts) ·
[aufgabe.ts:47](../../../apps/web/src/server/tcms/portal/aufgabe.ts) ·
[feststellungen/actions.ts:243](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/actions.ts>) ·
[laender-formular.ts:33](../../../apps/web/src/server/tcms/bereich-b/laender-formular.ts)

### M75

**Teilerfolg mehrstufiger TCMS-Aktionen erscheint als vollständiger Fehlschlag, die Seite bleibt
veraltet.**

Tax-CMS. Nachgestellt.

Scheitert im Portal eine von mehreren Dateien, erscheint „Nicht hochgeladen.“, obwohl frühere
Dateien bereits im Tax-CMS angehängt sind; die Seite wird nicht aktualisiert. Ebenso beim
Übermitteln: Das Speichern gelingt, das Einreichen scheitert, und der empfohlene zweite Versuch
endet mit einem Konflikt gegen die eigene Speicherung. Die Aktionen brechen beim ersten Fehler ab
und melden den Teilerfolg nicht.

**Nachweis.**

Eigener Lauf der Portal-Aktionen mit Dienst-Attrappe. a) Drei Dateien, die zweite wird bei der
Ablage abgewiesen: Dienstaufrufe \[portalAufgabeLesen, portalAnlageAnhaengen\], danach ActionError
ohne Hinweis auf die erste, bereits angehängte Datei; die dritte wird nicht versucht. b) Einreichen
mit 503: Klick 1 „derzeit nicht erreichbar … erneut“, Klick 2 mit altem Merkmal „Wurde
zwischenzeitlich geändert – bitte neu laden.“ Gelesen: revalidiert wird nur nach Erfolg
(aktion.ts:203, 254), Titel „Nicht hochgeladen.“ in anlagen-upload.tsx:105. Abmilderung: Gleicher
Inhalt wird beim erneuten Hochladen per SHA-256 übersprungen.

**Behebung.** Teilerfolge als Ergebnis mit Warnung zurückgeben (angehängte und abgewiesene Dateien;
„gespeichert, nicht übermittelt“) und die Seite dabei revalidieren; Tests für beide Abläufe
ergänzen.

**Stellen.**
[\[id\]/actions.ts:179](<../../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
[\[id\]/actions.ts:108](<../../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
[aktion.ts:203](../../../apps/web/src/server/tcms/aktion.ts) ·
[aktion.ts:254](../../../apps/web/src/server/tcms/aktion.ts) ·
[\[did\]/actions.ts:128](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/actions.ts>)

### M76

**Triage: „Folge verwerfen“ legt nebenbei alle angekreuzten Folgen an.**

Tax-CMS. Nachgestellt.

Wer in der Ereignis-Triage einen Folgenvorschlag über den Dialog verwirft, sendet zugleich das
umgebende Formular ab: Die übrigen angehakten Vorschläge werden ohne eigenen Klick zum Anlegen
geschickt. Ist auch der verworfene Vorschlag angehakt, geht er ebenfalls mit. Ursache ist das
Submit-Ereignis des Portal-Dialogs, das im React-Baum bis zum Elternformular aufsteigt.

**Nachweis.**

Eigener jsdom-Test mit der echten Triage-Seite und drei Vorschlägen: Ein Klick auf „Verwerfen“ im
Dialog löste zwei Aktionen aus, VERWERFEN für f1 und ANLEGEN für die übrigen angehakten Vorschläge
samt verantwortlicher Person und Datum (f1 war nicht angehakt). Bleibt f1 angehakt, enthält ANLEGEN
auch f1. Laut Dienstcode (legeFolgenAn, nur gelesen) wird dann alles mit KONFLIKT abgewiesen, sofern
das Verwerfen zuerst verarbeitet wird. Ursache: Das Dialogformular liegt per createPortal unter
TcmsFormular, das Submit-Ereignis steigt im React-Baum auf, und onSubmit in formular.ts:74 prüft das
Ziel nicht. document-upload-button.tsx:112-115 enthält für dasselbe Muster bereits stopPropagation
samt Begründung. Nicht gegen den echten TCMS-Dienst ausgeführt.

**Behebung.** In useTcmsFormular Submit-Ereignisse mit event.target !== event.currentTarget
ignorieren (oder im Dialog stopPropagation wie in document-upload-button.tsx) und per Test
absichern, dass „Verwerfen“ genau eine Aktion auslöst.

**Stellen.** [formular.ts:74](../../../apps/web/src/components/tcms/formular.ts) ·
[triage.tsx:236](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/triage.tsx>) ·
[folgen.tsx:194](../../../apps/web/src/components/tcms/ereignisse/folgen.tsx) ·
[aktionen.tsx:237](../../../apps/web/src/components/tcms/ereignisse/aktionen.tsx) ·
[modal.tsx:36](../../../apps/web/src/components/ui/modal.tsx) ·
[TCMS-DIENST-001](../../fachkatalog/regeln/subsumtion-und-tcms/tcms-dienst-001-werkzeug.md)

### M77

**Kontrolle: „Zuständigkeiten ändern“ speichert Personen einer anderen Kontrolle oder macht die
letzte Änderung rückgängig.**

Tax-CMS. Nachgestellt.

Beim Wechsel zu einer anderen Kontrolle behält das Zuständigkeitsformular die Personen der
vorherigen; Speichern schreibt sie der neuen Kontrolle zu. Auch nach dem Speichern zeigt das
Formular wieder die alten Personen, sodass eine zweite Änderung die erste zurücknimmt. Ursache sind
unkontrollierte Auswahlfelder mit defaultValue ohne key.

**Nachweis.**

Eigener jsdom-Test mit echter Seite und echtem Re-Render. (a) Wechsel K-EC-01 → K-EC-10: Die
versteckten Felder kontrolleId und standId gehören zu K-EC-10, die Personenauswahl zeigt und sendet
weiter die Personen von K-EC-01. Frisch geladen zeigt K-EC-10 die richtigen Personen. (b)
Durchführende Person geändert und gespeichert: Nach dem Re-Render steht wieder die alte Person im
Formular. Wer danach nur die Vertretung ändert, sendet die alte Person mit; standId ist aktuell, der
Konfliktschutz greift also nicht. Ursache: &lt;select defaultValue> ohne key. Der Kommentar in Zeile
108 behauptet das Gegenteil. Mildernd: Die Liste über dem Formular zeigt die richtigen Personen.
Gleiches Muster wie M78 und M84, aber anderes Objekt.

**Behebung.** Das Formular mit einem key aus Kontroll-ID und standId versehen, den falschen
Kommentar berichtigen und einen Re-Render-Test für Kontrollwechsel und Folgeänderung ergänzen.

**Stellen.**
[zustaendigkeit.tsx:49](../../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx) ·
[zustaendigkeit.tsx:108](../../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx) ·
[detail.tsx:637](../../../apps/web/src/components/tcms/kontrollen/detail.tsx) ·
[kontrollen/page.tsx:256](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/page.tsx>)

### M78

**Rechtsform und Priorität springen nach erfolgreichem Speichern zurück; das nächste Speichern
schreibt den alten Wert.**

Formulare und Oberfläche. Nachgestellt, zusätzlich im Browser.

Nach erfolgreichem Speichern der GwG-Stammdaten zeigt das Auswahlfeld wieder die alte Rechtsform,
obwohl die neue gespeichert ist. Wer danach auf derselben Seite noch etwas ändert und speichert,
setzt die Rechtsform unbemerkt zurück und löst erneut die GwG-Prüfung aus. Ursache: React setzt das
Formular nach der Action zurück und übernimmt einen geänderten defaultValue bei select nicht; das
Feld Priorität ist gleich gebaut.

**Nachweis.**

Eigene Mini-Next-App (Next 16.4.6 im Dev-Modus, echte GwgFieldsForm samt revalidatePath und
router.refresh, Action als Attrappe mit Speicherstand, select nachgebaut wie edit/page.tsx:283-295).
Chromium und Firefox liefern beide: nach dem 1. Speichern Anzeige NATPERS bei gespeichertem JURPERS;
nach dem 2. Speichern (nur Straße geändert) gesendet {kind:NATPERS, street:„Neu 2“}. In jsdom
gleich. Weder key am Formular noch Versionsabgleich vorhanden; saveGwgFieldsAction
(actions.ts:150-176) schreibt kind ungeprüft und stößt requireGwgReverificationTx an. Die Priorität
(Zeile 110-115) hat dasselbe Muster, dort nur gelesen. Herabgestuft: Es braucht ein zweites
Speichern auf derselben Seite, das falsche Feld ist sichtbar, der Vorwert steht im Audit.

**Behebung.** Die Selects über den Serverwert keyen (key={client.kind}, key={client.priority ??
`''`}) und mit einem Test absichern, der speichert, neu rendert und das zweite FormData prüft.

**Stellen.**
[edit/page.tsx:284](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
[edit/page.tsx:111](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
[stammdaten-forms.tsx:257](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/stammdaten-forms.tsx>) ·
[edit/actions.ts:150](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[\[id\]/page.tsx:186](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx>)

### M79

**Rund 30 Formulare verlieren nach einer Fehlermeldung alle Eingaben; abgewählter Login-Link wird
beim zweiten Versuch doch gesendet.**

Formulare und Oberfläche. Nachgestellt. Teilweise bestätigt.

Meldet die Server-Action einen Fehler, leert React in den Formularen mit nativem action= alle
unkontrollierten Felder; der CHANGELOG sagt das Gegenteil zu. Beim Anlegen eines Ansprechpartners
springt dabei auch das abgewählte Häkchen „Login-Link per E-Mail senden“ zurück, sodass der zweite
Versuch eine ungewollte Einladung verschickt. Auslöser ist etwa eine Adresse ohne Top-Level-Domain,
die der Browser akzeptiert und der Server ablehnt.

**Nachweis.**

jsdom mit echten Komponenten: ClientContactsPanel nach Fehler Name=`''` und Häkchen=true, gesendet
\[\[„a@b“,null\],\[„a@b.test“,„1“\]\]; AdminFieldsForm nach Fehler: Notiz wieder „alt“, Häkchen
zurückgesetzt. Falsch ist der gemeldete Auslöser: Eine beim Mandanten bereits vorhandene E-Mail
ergibt keinen Fehler, inviteContactAction aktualisiert den Kontakt (contacts/actions.ts:45-67;
Unique nur je Mandant). Realistisch ist eine Adresse ohne Top-Level-Domain: Browser akzeptiert
„a@b“, zod lehnt sie ab (ausgeführt). Eigene Suche: 44 Dateien mit useActionState und nativem
&lt;form action> ohne onSubmit, einige davon ohne nennenswerte Eingaben. CHANGELOG.md:2269-2278 sagt
den Erhalt der Eingaben zu, action-form.tsx:11-16 beschreibt das Problem selbst.
AppointmentRequestForm und die übrigen Fundstellen habe ich für den Fehlerfall nicht einzeln
ausgeführt.

**Behebung.** Die nativen Formulare auf das gemeinsame ActionForm oder einen Submit-Hook ohne
automatischen Reset umstellen, dazu ein Strukturtest gegen &lt;form action> mit useActionState
außerhalb dieses Bausteins und ein Verhaltenstest für das Kontaktformular.

**Weiterer Fund zur selben Ursache.** Weitere Fundstellen zu bekannten Befunden: Wird der
Ansprechpartner im Mandanten-Onboarding erneut abgeschickt, werden Telefon und Rolle geleert, weil
der Schritt sie nicht vorbelegt. Die abgelehnte Rücknahme einer bereits abgeschickten GwG-Einladung
bleibt ohne Meldung. Mehrere GwG- und Datenschutzformulare verlieren nach einer Ablehnung ihre
Eingaben, und beim Speichern der Risikobewertung führt ein Verbindungsabbruch zur Fehlerseite.
[\[id\]/actions.ts:88](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts>) ·
[\[id\]/page.tsx:305](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/[id]/page.tsx>) ·
[invite-section.tsx:128](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx>) ·
[consent-editor.tsx:26](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/consent-editor.tsx>) ·
[risk-assessment-form.tsx:90](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx>) ·
[new-gwg-person-form.tsx:60](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/new-gwg-person-form.tsx>)

**Stellen.**
[client-contacts-panel.tsx:78](../../../apps/web/src/components/client-contacts-panel.tsx) ·
[client-contacts-panel.tsx:153](../../../apps/web/src/components/client-contacts-panel.tsx) ·
[stammdaten-forms.tsx:145](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/stammdaten-forms.tsx>) ·
[request-form.tsx:91](<../../../apps/web/src/app/portal/(protected)/appointments/request-form.tsx>) ·
`action-form.tsx:24` (seit der Behebung entfernt) ·
[action-form.tsx:11](../../../apps/web/src/components/action-form.tsx) ·
[CHANGELOG.md:2269](../../../CHANGELOG.md)

### M80

**PEP-Status springt nach einer Fehlermeldung auf „Keine PEP“ und wird beim zweiten Klick so
gespeichert.**

Formulare und Oberfläche. Nachgestellt.

Scheitert das Speichern der Personenangaben mit einem allgemeinen Fehler, springt der gewählte
PEP-Status von „PEP / enges Familienmitglied“ auf „Keine PEP“, während alle Textfelder stehen
bleiben. Ein erneuter Klick auf „Speichern“ überträgt dann isPep=false. Ursache ist der
Formular-Reset von React bei einem kontrollierten select.

**Nachweis.**

jsdom mit echter PersonGeneralForm, Ausgangswert isPep=null: PEP gewählt, Action liefert Fehler.
Anzeige vorher „true“, danach „false“, Name unverändert; gesendet \[\[„Anna
Muster-2“,„true“\],\[„Anna Muster-2“,„false“\]\]. Die leere Option ist disabled (Zeile 356), daher
wählt der Reset „Keine PEP“. Nur Erfolgs- und Konfliktantwort lösen einen Render aus (Zeile
121-134), ein allgemeiner Fehler nicht. Nicht zusätzlich im Browser ausgeführt. Die weiteren
Formulare sind nur gelesen; auch die Vorlagenauswahl und Priorität in new-request-form.tsx liegen in
einem nativen action-Formular.

**Behebung.** Das Absenden selbst in einer Transition auslösen (wie ActionForm), damit kein Reset
erfolgt; Regressionstest: Fehlerantwort, dann zweites Absenden mit unverändertem isPep.

**Stellen.**
[person-general-form.tsx:218](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx>) ·
[person-general-form.tsx:342](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx>) ·
[new-request-form.tsx:171](../../../apps/web/src/components/requests/new-request-form.tsx) ·
[new-request-form.tsx:303](../../../apps/web/src/components/requests/new-request-form.tsx) ·
[kontoabfrage-form.tsx:225](<../../../apps/web/src/app/staff/(protected)/clients/[id]/elster/kontoabfrage-form.tsx>) ·
[GWG-SCREENING-001](../../fachkatalog/regeln/gwg/gwg-screening-001-lokaler-abgleich.md) ·
[GWG-RISK-REVIEW-001](../../fachkatalog/regeln/gwg/gwg-risk-review-001-risikobewertung-und-freigabe.md)

### M81

**Abgeschaltete automatische Mandantenanforderung schaltet sich beim nächsten Speichern des
Terminplans wieder ein.**

Formulare und Oberfläche. Nachgestellt.

Wird die automatische Mandantenanforderung im Terminplan abgeschaltet und gespeichert, ist das
Häkchen danach wieder gesetzt, obwohl der Server „aus“ gespeichert hat. Das nächste Speichern auf
derselben Seite schaltet die Automatik damit wieder ein; umgekehrt wird eine gerade eingeschaltete
Automatik wieder abgeschaltet. Ursache: Der Formular-Reset stellt den DOM-Wert vom Seitenaufbau her,
der React-Zustand bleibt davon unberührt.

**Nachweis.**

Geprüfter Einwand: Die Action ruft revalidatePath auf, ein Neurendern der Zeile könnte die Anzeige
reparieren (in jsdom mit nachträglichem Rerender war das so). In der Mini-Next-App mit echter
TaxScheduleForm und revalidatePath passiert das nicht. Chromium und Firefox: Häkchen nach dem
Speichern sofort und 2,5 s später gesetzt, Feld „Tage“ gesperrt; gesendet beim 1. Mal null, beim 2.
Mal (nur Dauerfrist angehakt) „on“, Endstand auto=true. Umgekehrt ebenso (Chromium): war die
Automatik beim Laden aus und wird eingeschaltet, schaltet das nächste Speichern sie wieder ab.

**Behebung.** Das Formular ohne automatischen Reset absenden oder die Zeilen über den gespeicherten
Stand keyen; Regressionstest: umschalten, speichern, zweites FormData in beide Richtungen prüfen.

**Stellen.**
[tax-schedule-form.tsx:153](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx>) ·
[tax-schedule-form.tsx:193](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx>) ·
[tax-schedule-form.tsx:57](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx>) ·
[tax-schedule/actions.ts:74](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md)

### M82

**Fälligkeit eines Workflow-Schritts: Eintippen speichert ein falsches Datum.**

Formulare und Oberfläche. Nachgestellt.

Wer die Fälligkeit eines Workflow-Schritts eintippt statt sie im Kalender zu wählen, speichert ein
falsches Datum: Das Feld speichert und schließt beim ersten gültigen Zwischenstand. In Chromium mit
deutscher Oberfläche wurde aus dem 20.12.2026 beim Tippen von 24.01.2027 der 02.12.2026, bei leerem
Feld ein Datum im Jahr 2.

**Nachweis.**

Echte WorkflowItemRow in der Mini-Next-App, Eingabe „24012027“ per Tastatur. Chromium mit deutscher
Oberfläche: aus 2026-12-20 wird 2026-12-02, aus leer wird 0002-01-24. Chromium ohne deutsche
Einstellung: 2026-02-20 bzw. 0001-02-04; Firefox: 2026-02-20 bzw. 0120-02-04. Der genaue Falschwert
hängt also von der Browsersprache ab. saveDue schließt das Feld bei jedem onChange (Zeile 146-153, 184)
und ignoriert das Ergebnis; setItemDueDateAction prüft nur z.iso.date (actions.ts:289).

**Behebung.** Einen lokalen Entwurf halten und erst bei Enter oder Blur speichern (Escape bricht
ab), serverseitig Jahresgrenzen prüfen; Browsertest mit Tastatureingabe ergänzen.

**Stellen.**
[item-row.tsx:184](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[item-row.tsx:146](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[workflows/actions.ts:282](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>)

### M83

**Netzabbruch oder Serverfehler beim Speichern ersetzt die ganze Seite durch die Fehlergrenze,
Eingaben sind verloren.**

Formulare und Oberfläche. Nachgestellt.

Bricht beim Klick auf „Entwurf speichern“ im Portalformular die Verbindung ab oder antwortet der
Proxy mit 502, ersetzt die Fehlergrenze den ganzen Seiteninhalt und alle noch nicht gespeicherten
Antworten sind verloren. Ursache: Der abgelehnte Action-Aufruf in startTransition wird nicht
abgefangen; dasselbe Muster steht unter anderem in den Portal-Stammdaten, der Rechnungsanlage und
dem GwG-Onboarding.

**Nachweis.**

Echter PortalFormFiller in der Mini-Next-App mit eigener error.tsx, Chromium und Firefox: POST
abgebrochen bzw. mit 502 beantwortet, in beiden Fällen Fehlergrenze sichtbar und Eingabefeld weg.
jsdom mit abgelehnter Action: gleich. filler.tsx:78 und :104 ohne catch;
portal/(protected)/error.tsx zeigt „Seite konnte nicht geladen werden“. Als gleiches Muster gelesen:
portal stammdaten/form.tsx:55, invoices/new/form.tsx:93, gwg-onboarding/wizard.tsx:442. Die Zählung
„151 von 172“ habe ich nicht nachvollzogen und nicht übernommen.

**Behebung.** Einen gemeinsamen Aufruf-Helfer einführen, der Transportfehler in { ok: false, error }
übersetzt und Next-Redirects durchreicht, zuerst in den langen Formularen; Test mit abgelehnter
Action und erhaltener Eingabe.

**Stellen.** [filler.tsx:78](<../../../apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx>) ·
[filler.tsx:104](<../../../apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx>) ·
[error.tsx:8](<../../../apps/web/src/app/portal/(protected)/error.tsx>) ·
[stammdaten/form.tsx:55](<../../../apps/web/src/app/portal/(protected)/stammdaten/form.tsx>) ·
[new/form.tsx:93](<../../../apps/web/src/app/staff/(protected)/invoices/new/form.tsx>) ·
[wizard.tsx:442](../../../apps/web/src/app/gwg-onboarding/wizard.tsx)

### M84

**Steuererklärung bearbeiten: Formular behält den vorherigen Inhalt und überschreibt damit eine
andere Erklärung.**

Formulare und Oberfläche. Nachgestellt.

Klickt man bei offenem Formular „Erklärung erfassen“ auf den Bearbeiten-Stift einer vorhandenen
Steuererklärung, behält das Formular seinen bisherigen Inhalt, speichert aber auf die angeklickte
Erklärung. Aus KST 2023 wird so EST des Vorjahres, Sollbeträge und Notizen werden geleert. Ursache
ist ein fehlender key am Formular; im Editor der Anforderungsvorlagen steht beim Wechsel die falsche
Überschrift über den Daten der vorherigen Vorlage.

**Nachweis.**

jsdom mit echter FilingsSection: „Erklärung erfassen“ geöffnet, dann Stift bei KST 2023 (Soll 9000,
Notiz). Anzeige EST/2025, Steuerart gesperrt, Soll leer; gesendet {filingId:„B“, kind:„EST“,
period:„2025“, alle Beträge und Notizen null}. saveTaxFilingAction übernimmt kind, period und
Beträge ohne Abgleich (actions.ts:130-155), der Vorwert steht nur im Audit. RequestTemplateEditor:
Überschrift „Bearbeiten: Vorlage B“, Feld und gesendete ID gehören zu A.

**Behebung.** FilingForm und den Vorlagen-Form über die Datensatz-ID keyen und serverseitig beim
Update kind und period nicht aus der Eingabe übernehmen; Test: Neu öffnen, Eintrag wechseln,
gesendete Werte prüfen.

**Stellen.**
[filings-section.tsx:104](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>) ·
[filings-section.tsx:248](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>) ·
[filings/actions.ts:130](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts>) ·
[editor.tsx:142](<../../../apps/web/src/app/staff/(protected)/admin/request-templates/editor.tsx>)

### M85

**Filterlisten: „Reset“ und gespeicherte Ansichten lassen Auswahlfelder auf dem alten Filter
stehen.**

Formulare und Oberfläche. Nachgestellt.

Nach „Reset“ in der Mandantenliste ist die Liste ungefiltert, Auswahlfelder und das Häkchen „Nur
meine Mandanten“ zeigen aber weiter den alten Filter. Das nächste „Anwenden“ schickt ihn wieder mit
und liefert unerwartet zu wenige oder keine Treffer. Ursache: Bei reinem Wechsel der Suchparameter
bleibt das Formular montiert und übernimmt neue Vorgabewerte dort nicht; weitere Filterlisten sind
gleich gebaut.

**Nachweis.**

Mini-Next-App mit nachgebautem GET-Formular nach dem Muster der Mandantenliste, Aufruf
?q=x&status=active&mine=1, dann Reset über &lt;Link>, Chromium und Firefox: Serverstand {}, Suchfeld
leer, Auswahl weiter „active“; „Anwenden“ führt zu ?q=Muster&status=active&mine=1. Mit loading.tsx
gleich (Chromium). Abweichend von der Meldung bleibt auch das Häkchen (mine) stehen. Reset-Link und
select mit defaultValue ohne key gelesen in: Mandanten, Anforderungen, Audit, Portal
Dokumente/Rechnungen/Anforderungen sowie zusätzlich TCMS-Übersicht und TCMS-Audit. Posteingänge und
GwG-Liste haben keinen Reset-Link und sind hier nicht belegt.

**Behebung.** Die Filterformulare mit einem key aus den aktiven Suchparametern versehen (am besten
über eine gemeinsame Komponente) und einen Navigationstest für Reset und erneutes Anwenden ergänzen.

**Weiterer Fund zur selben Ursache.** Nach dem Zurücksetzen des Risikofilters oder dem Aufruf der
Feststellungen über den Bereichslink zeigen die Filterfelder noch die alten Werte, die Liste ist
aber ungefiltert. Ursache sind defaultValue und defaultChecked ohne key; gleiche Ursache wie M85.
[filter-formular.tsx:53](../../../apps/web/src/components/tcms/risiken/filter-formular.tsx) ·
[filter-formular.tsx:71](../../../apps/web/src/components/tcms/risiken/filter-formular.tsx) ·
[filter-formular.tsx:84](../../../apps/web/src/components/tcms/risiken/filter-formular.tsx) ·
[liste.tsx:123](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/liste.tsx>)

**Weiterer Fund zur selben Ursache.** Nach „Übernehmen“ zeigt die Zuweisungsauswahl der
Mandantenpost weiter „Teamkorb“. Wer danach „Zuweisen“ klickt, hebt die eigene Übernahme wieder auf.
Weitere Stelle derselben Ursache wie M85.

**Stellen.** [clients/page.tsx:158](<../../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
[clients/page.tsx:238](<../../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
[requests/page.tsx:157](<../../../apps/web/src/app/staff/(protected)/requests/page.tsx>) ·
[audit-filters.tsx:26](<../../../apps/web/src/app/staff/(protected)/admin/audit/audit-filters.tsx>) ·
[documents/page.tsx:105](<../../../apps/web/src/app/portal/(protected)/documents/page.tsx>) ·
[invoices/page.tsx:114](<../../../apps/web/src/app/portal/(protected)/invoices/page.tsx>) ·
[requests/page.tsx:124](<../../../apps/web/src/app/portal/(protected)/requests/page.tsx>) ·
[tcms/page.tsx:175](<../../../apps/web/src/app/staff/(protected)/tcms/page.tsx>) ·
[audit/page.tsx:188](<../../../apps/web/src/app/staff/(protected)/tcms/audit/page.tsx>)

### M86

**DSGVO-Antrag: vorausgewählter Haken bestätigt ein ausgetauschtes Ergebnis ungeprüft und verschiebt
das Prüfdatum bei jedem Speichern.**

Formulare und Oberfläche. Nachgestellt.

Im DSGVO-Antrag ist der Haken „Ergebnis geprüft“ nach der ersten Prüfung vorbelegt und gilt bei
jedem Speichern als neue Prüfung: Ein ausgetauschtes Ergebnisdokument gilt sofort als geprüft, und
schon eine ergänzte Notiz verschiebt Prüfdatum und prüfende Person. Danach wird der Abschluss mit
dem wahren, früheren Versandtag abgelehnt. Geleerte Notiz, geleertes Dokument und ein Versandtag im
offenen Status werden trotz Erfolgsmeldung nicht übernommen.

**Nachweis.**

Echte updateStatusAction gegen PostgreSQL (eigene Kopie), Ausgangslage: Ergebnisdokument E1, geprüft
am 10.12.2026 von Person B. a) Nur Dokument auf E2 geändert, Haken wie vorbelegt: ok:true,
Prüfvermerk 21.12.2026 von Person A. b) Nur Notiz ergänzt: Prüfdatum springt auf 21.12.2026/Person
A; Abschluss mit Versand vor sechs Tagen wird abgelehnt: „Der Antwortversand darf nicht vor der
dokumentierten Ergebnisprüfung liegen.“ Gegenprobe ohne Zwischenspeichern: COMPLETED mit Prüfdatum
10.12. c) Haken entfernt, Notiz und Dokument geleert, Versandtag eingetragen, „In Bearbeitung“:
ok:true, Dokument, Notiz und Prüfvermerk unverändert, Versanddatum leer. Code: page.tsx:231
defaultChecked={req.resultReviewedAt !== null}; actions.ts:187 und :197 mit „|| before.…“.

**Behebung.** Haken nicht vorbelegen, Prüfvermerk nur bei ausdrücklicher neuer Bestätigung setzen
und bei geändertem Dokument zurücksetzen, leere Werte übernehmen oder mit Meldung ablehnen; DB-Tests
für Dokumenttausch, reine Notizänderung und Leeren ergänzen.

**Stellen.**
[dsgvo/actions.ts:228](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts>) ·
[\[id\]/page.tsx:231](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx>) ·
[dsgvo/actions.ts:187](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts>) ·
[dsgvo/actions.ts:197](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts>) ·
[DSGVO-REQUEST-EVIDENCE-001](../../fachkatalog/regeln/datenschutz/dsgvo-request-evidence-001-abschlussnachweis.md)

### M87

**Formular-Editor nimmt Minimum und Maximum als Freitext an; mit „1.000“ oder „1,5“ ist das Formular
für Mandanten nicht ausfüllbar.**

Formulare und Oberfläche. Nachgestellt.

Der Formular-Editor speichert Minimum und Maximum ungeprüft als Freitext. Mit „1.000“, „1,5“ oder
einem deutschen Datum wird die Vorlage mit Erfolgsmeldung gespeichert und zugewiesen, beim Ausfüllen
werden aber gültige Werte abgelehnt (bei Maximum „1.000“ schon 500). Bereits zugewiesene Formulare
lassen sich nicht reparieren, weil ihr Schema eingefroren ist.

**Nachweis.**

Echte saveFormTemplateAction und createSubmissionAction gegen PostgreSQL, danach validateFormAnswers
mit dem gespeicherten Schema. Vorlage und Zuweisung jeweils ok:true. Maximum „1.000“, Antwort 500 →
„Maximum ist 1.000.“; Maximum „1,5“ bzw. „100 €“ → „… hat ein ungültiges Maximum“; Datumsfeld mit
Minimum „01.01.2024“ → „Datum im Format JJJJ-MM-TT erwartet.“; Entwurf speichern scheitert ebenso.
Auch Minimum 100 mit Maximum 10 wird angenommen. Gegenprobe Maximum „1000“ ist in Ordnung. Schema in
actions.ts:146-147 ist nur z.string().max(50), Editor nutzt type="text". Der Trigger
app.freeze_submission_schema sperrt das Schema bereits zugewiesener Formulare (gelesen).

**Behebung.** Grenzen beim Speichern der Vorlage je Feldtyp prüfen und normalisieren (deutsche Zahl,
ISO-Datum, Minimum höchstens Maximum) und einen Action-Test mit „1.000“, „1,5“, „100 €“,
„01.01.2024“ und vertauschten Grenzen ergänzen.

**Stellen.** [forms/actions.ts:146](<../../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
[forms/actions.ts:147](<../../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
[editor.tsx:329](<../../../apps/web/src/app/staff/(protected)/forms/[id]/editor.tsx>) ·
[editor.tsx:344](<../../../apps/web/src/app/staff/(protected)/forms/[id]/editor.tsx>) ·
[validate-answers.ts](../../../apps/web/src/server/forms/validate-answers.ts) ·
[FORM-SCHEMA-SNAPSHOT-001](../../fachkatalog/regeln/mandat-und-zugriff/form-schema-snapshot-001-eingefrorene-formulare.md)

### M88

**Terminplan: fehlende oder leere Tage werden als 1 Tag und 0 Tage Vorwarnung gespeichert statt 10
und 3.**

Formulare und Oberfläche. Nachgestellt.

Wird eine neue Steuerart mit ausgeschalteter automatischer Anforderung gespeichert oder bleiben die
Tagefelder leer, speichert der Terminplan 1 Tag Vorlauf und 0 Tage Vorwarnung statt der vorgesehenen
10 und 3. Beim späteren Einschalten der Automatik gelten diese Werte weiter, sodass die
Mandantenanforderung erst einen Tag vor dem Termin und ohne interne Vorwarnung hinausginge. Ursache
ist die Umwandlung leerer Werte in 0 vor der Prüfung auf den Rückfallwert.

**Nachweis.**

Echte saveScheduleConfigAction gegen PostgreSQL, alle Aufrufe ok:true. Neue Steuerart mit
ausgeschalteter Automatik: gespeichert {auto:false, reminder:1, lead:0}; danach Automatik mit den
vorbelegten Werten eingeschaltet: 1 und 0. Automatik an, Tagefelder leer: 1 und 0. Bestand mit 10/3
und Automatik aus bleibt richtig 10/3. Ursache: clampInt rechnet Number(null) und Number(`''`) zu 0,
das ist endlich, also greift der Rückfallwert nie. Der Kommentar in tax-schedule-form.tsx („die
Action fällt auf die Defaults zurück“) und die Schema-Defaults 10 und 3 belegen das beabsichtigte
Verhalten; der vorhandene Actions-Test prüft nur ausgefüllte Werte. Mildernd: Die Werte 1 und 0
stehen beim späteren Einschalten sichtbar im Formular.

**Behebung.** In clampInt null und leere Zeichenkette vor Number() auf den Rückfallwert führen und
einen Action-Test für fehlendes und leeres Feld je reminder und lead ergänzen; bereits gespeicherte
1/0-Werte sichten.

**Stellen.**
[tax-schedule/actions.ts:303](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[tax-schedule/actions.ts:75](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[tax-schedule/actions.ts:76](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md)

### M89

**Laufender Timer auf inzwischen gesperrtem Mandanten blockiert die Zeiterfassung dauerhaft.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Verliert eine Person den Mandantenzugriff (Vertraulich-Flag, Wechsel auf RESTRICTED, entfallene
Zuordnung), während ihr Timer auf diesem Mandanten läuft, kann sie ihn nicht mehr stoppen und auch
keinen neuen starten, selbst ohne Mandant. Die Seite blendet den laufenden Eintrag aus und bietet
nur „Neuer Timer“ an. Beheben lässt sich das nur, indem jemand den Zugriff wiederherstellt.

**Nachweis.**

Eigener Lauf: „Z4 start {ok:true}“, danach vertraulich=true: „Z4 stop {ok:false, Kein Zugriff auf
diesen Mandanten.}“, „Z4 neu ohne Mandant“ mit demselben Fehler, „Z4 Seite Formular Neuer Timer,
kein Stopp offen in DB 1“. Einen anderen Weg zum Beenden gibt es nicht: endedAt eines laufenden
Eintrags schreiben nur startTimerAction und stopTimerAction. Gegenseite: actions-access.test.ts
schreibt die Zugriffsprüfung vor dem Stoppen bewusst fest, begründet aber nicht den Fall des
nachträglich entzogenen Zugriffs.

**Behebung.** Beenden des eigenen laufenden Eintrags ohne Mandantenprüfung zulassen, ihn auf der
Seite neutral mit Stopp-Knopf zeigen und actions-access.test.ts um den Fall „Zugriff während des
Laufs entzogen“ anpassen.

**Zu entscheiden.** Bestätigen, dass Stoppen (nur endedAt) ohne Mandantenzugriff erlaubt ist; ein
bestehender Test verlangt bisher die Prüfung.

**Stellen.** [time/actions.ts:85](<../../../apps/web/src/app/staff/(protected)/time/actions.ts>) ·
[time/actions.ts:47](<../../../apps/web/src/app/staff/(protected)/time/actions.ts>) ·
[time/page.tsx:52](<../../../apps/web/src/app/staff/(protected)/time/page.tsx>) ·
[actions-access.test.ts:52](<../../../apps/web/src/app/staff/(protected)/time/__tests__/actions-access.test.ts>) ·
[ACCESS-CLIENT-MODE-001](../../fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md)

### M90

**TOTP-Prüfung hat keine Zeittoleranz, obwohl Kommentar und Wiederholsperre ±1 Fenster annehmen.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Die TOTP-Prüfung akzeptiert nur das laufende 30-Sekunden-Fenster. Ein kurz vor dem Wechsel
abgelesener Code oder eine um wenige Sekunden abweichende Telefonuhr führt zur Ablehnung; das
Anmeldeticket ist dann verbraucht und der Versuch zählt als Fehlversuch. verifySync wird ohne
epochTolerance aufgerufen, obwohl Kommentar und Wiederholsperre von ±1 Fenster ausgehen.

**Nachweis.**

Eigener Vitest-Lauf mit verifyTotpCode und gestellter Uhr (otplib 13.6.0): „Telefon 0 s, Server 29
s: true“, „Telefon 29 s, Server 30 s: false“, „Telefon 35 s, Server 29 s: false“, „Telefon 0 s,
Server 59 s: false“. Gegenprobe mit epochTolerance 30: diese Fälle true, 61 s Abstand weiter false.
totp.ts:49 ruft verifySync({ token: code, secret }) ohne Toleranz auf. totp-replay.ts:4-5 und :24
beschreiben dagegen „plus ±1 Toleranzfenster“ bzw. „90s deckt Window±1 ab“. In docs/ keine bewusste
Entscheidung für Nulltoleranz gefunden, totp.test.ts prüft keine Fenstergrenze. Gelesen: Das Ticket
wird vor der Codeprüfung per GETDEL verbraucht, recordSecondFactorFailure zählt den Fehlversuch.

**Behebung.** In verifyTotpCode epochTolerance: 30 übergeben und in totp.test.ts die Fenstergrenze
(29 s/30 s, beide Richtungen) sowie die Ablehnung bei zwei Schritten Abstand festhalten.

**Stellen.** [totp.ts:49](../../../apps/web/src/server/auth/totp.ts) ·
[totp-replay.ts:4](../../../apps/web/src/server/auth/totp-replay.ts) ·
[totp-replay.ts:24](../../../apps/web/src/server/auth/totp-replay.ts) ·
[staff-login.ts:349](../../../apps/web/src/server/auth/staff-login.ts) ·
[login/actions.ts:343](<../../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
[step-up.ts:310](../../../apps/web/src/server/auth/step-up.ts) ·
[users/actions.ts:714](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
[ACCESS-TENANT-RLS-001](../../fachkatalog/regeln/mandat-und-zugriff/access-tenant-rls-001-tenant-isolation.md)

### M91

**Abgelehnte Rollenänderung sieht in der Benutzerverwaltung wie gespeichert aus, abgelehnte
Deaktivierung bleibt stumm.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Lehnt der Server eine Rollenänderung ab, etwa beim Abwählen der einzigen Rolle, bleibt der Chip
abgewählt, „Speichern“ verschwindet und es erscheint keine Meldung; die Rolle besteht aber weiter.
Beim Deaktivieren und bei den Tätigkeitsbereichen wird eine Ablehnung ebenfalls verschwiegen.
Ursache ist das verworfene ActionResult; dasselbe Muster steht in rund 20 weiteren Client-Aufrufen.

**Nachweis.**

Eigener jsdom-Test der echten Komponenten mit Antwort {ok:false,error:„ABGELEHNT“}: „nach Ablehnung
PARTNER aktiv false | Speichern false | Text EMPLOYEEPARTNERADMIN“ (keine Meldung); Deaktivieren: 1
Aufruf, Text bleibt „Deaktivieren“; Tätigkeitsbereiche: Dialog schließt ohne Fehler; Vergleich
SetPermissionsForm: Fehler sichtbar true. Einschränkung: Die in einer Dublette genannte Variante
„ADMIN-Rolle entfernen“ ist über die Seite nicht erreichbar, weil page.tsx:347 die Chips bei
ADMIN-Zielkonten sperrt. Erreichbar ist vor allem das Abwählen der einzigen Rolle (Zod min(1),
actions.ts:1078). administration.md:94-95 verspricht, die Aktion schlage sichtbar fehl. Eine Suche
nach verworfenen await-Aufrufen von \*Action bestätigt die Nebenstellen (dort nur gelesen);
action-result-contract.test.ts prüft nur die Serverseite.

**Behebung.** Ergebnis wie in SetPermissionsForm auswerten (Fehler zeigen, dirty behalten),
Nebenstellen nachziehen und mit einem Komponententest sowie einem AST-Guard gegen verworfene
\*Action-Ergebnisse in Client-Dateien absichern.

**Stellen.**
[row-forms.tsx:254](<../../../apps/web/src/app/staff/(protected)/admin/users/row-forms.tsx>) ·
[row-forms.tsx:40](<../../../apps/web/src/app/staff/(protected)/admin/users/row-forms.tsx>) ·
[row-forms.tsx:816](<../../../apps/web/src/app/staff/(protected)/admin/users/row-forms.tsx>) ·
[row.tsx:28](<../../../apps/web/src/app/staff/(protected)/admin/skills/row.tsx>) ·
[row.tsx:42](<../../../apps/web/src/app/staff/(protected)/admin/skills/row.tsx>) ·
[item-row.tsx:151](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[item-row.tsx:287](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[invite-section.tsx:129](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx>) ·
[phone-notes-list.tsx:75](<../../../apps/web/src/app/staff/(protected)/clients/[id]/phone-notes-list.tsx>) ·
[reminders-block.tsx:153](<../../../apps/web/src/app/staff/(protected)/clients/[id]/reminders/reminders-block.tsx>) ·
[status-flow-card.tsx:73](<../../../apps/web/src/app/staff/(protected)/clients/[id]/status-flow-card.tsx>) ·
[phone-note-check.tsx:26](<../../../apps/web/src/app/staff/(protected)/dashboard/phone-note-check.tsx>)

### M92

**„Login-Link per E-Mail senden“ meldet Erfolg, obwohl kein Link versendet wurde.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Beim Anlegen eines Ansprechpartners mit „Login-Link per E-Mail senden“ schließt sich das Formular
wie bei Erfolg, auch wenn weder Mail noch Link entstanden sind: bei Mandanten ohne Freigabe und bei
einer weiteren Anforderung binnen 60 Sekunden. requestMagicLink antwortet zum Schutz der
öffentlichen Anmeldung immer mit ok, und die Kanzlei-Aktion prüft das nicht. Nur SMTP-Fehler lösen
wenigstens eine Glockenmeldung aus.

**Nachweis.**

Echte inviteContactAction gegen eigene Datenbankkopie und Redis: freigegebener Mandant {ok:true}, 1
Mail, 1 Link; erneut binnen 60 s {ok:true}, weiterhin 1 Mail und 1 Link; Mandant mit
allow_active=false {ok:true}, keine weitere Mail, kein Link; Versandfehler {ok:true} mit
Glockenmeldung SYSTEM_MAIL_FAILED. requestMagicLink gibt in jedem Zweig { ok: true } zurück
(magic-link.ts:232, 238, 251, 262, 286), actions.ts:91 wertet nichts aus. sendMagicLink fängt
Versandfehler selbst ab, der Kommentar zu awaitDelivery („erhalten dessen Fehler“) stimmt dafür also
nicht. client-contacts-panel.tsx schließt das Formular bei ok und setzt die Checkbox immer
(defaultChecked); der Onboarding-Assistent sperrt sie ohne Freigabe und nennt den Grund. Die
einheitliche Antwort ist nur für die öffentliche Anmeldung begründet.

**Behebung.** Für Kanzlei-Aufrufer ein unterscheidbares Ergebnis (versendet, nicht freigegeben,
gedrosselt, Versandfehler) liefern und anzeigen, die Checkbox an allowActive koppeln und je Zweig
einen Action-Test ergänzen.

**Stellen.**
[contacts/actions.ts:91](<../../../apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts>) ·
[magic-link.ts:197](../../../apps/web/src/server/auth/magic-link.ts) ·
[client-contacts-panel.tsx:147](../../../apps/web/src/components/client-contacts-panel.tsx) ·
[\[id\]/actions.ts:128](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts>) ·
[ACCESS-TENANT-RLS-001](../../fachkatalog/regeln/mandat-und-zugriff/access-tenant-rls-001-tenant-isolation.md)

### M93

**Eigene Mandantenfelder: ungültige oder veraltete Werte werden mit „Gespeichert“ gelöscht.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Ungültige Eingaben in eigenen Mandantenfeldern, etwa ein Link ohne https://, werden mit der Anzeige
„Gespeichert“ als leer abgelegt. Wurde der Wert einer Auswahloption geändert oder entfernt, löscht
das nächste Speichern eines beliebigen anderen Felds den bisherigen Auswahlwert ohne Hinweis.
Ursache: normalizeValue gibt bei unzulässigen Werten null statt eines Fehlers zurück, und das
Formular sendet immer alle Felder.

**Nachweis.**

Echte Actions gegen eigene Datenbank: Speichern mit Link „www.example.de“ und Auswahl „gross“ ergibt
{ok:true}, gespeichert \[\[gb_t,„a“\],\[gb_u,null\],\[gb_s,„gross“\]\]. Danach Optionswert von
„gross“ auf „gro“ geändert und nur gb_t geändert (das Formular sendet immer alle Werte): {ok:true},
gespeichert \[\[gb_t,„b“\],\[gb_u,null\],\[gb_s,null\]\]. normalizeValue gibt für unzulässige Werte
bewusst null zurück (Kommentar Q-7: nur typsicher speichern), eine Meldung an den Nutzer fehlt aber.
custom-fields-form.tsx ist kein form-Element, die Browserprüfung greift also nicht. Der alte Wert
steht im Audit (before).

**Behebung.** Nichtleere, unzulässige Werte mit Feldname ablehnen, nur geänderte Felder senden
(unveränderte Altwerte bleiben stehen) und beide Abläufe in einem Action-Test festhalten.

**Stellen.**
[custom-fields/actions.ts:230](<../../../apps/web/src/app/staff/(protected)/admin/custom-fields/actions.ts>) ·
[custom-fields/actions.ts:274](<../../../apps/web/src/app/staff/(protected)/admin/custom-fields/actions.ts>) ·
[custom-fields-form.tsx:55](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/custom-fields-form.tsx>)

### M94

**Optionen eines Auswahlfelds lassen sich nicht eintippen.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Im Editor für eigene Mandantenfelder lassen sich mehrere Auswahloptionen nicht eintippen:
Zeilenumbruch und Leerzeichen am Zeilenende verschwinden sofort, aus zwei Zeilen wird eine
verstümmelte Option. Ursache ist, dass das Textfeld bei jedem Tastendruck zerlegt und aus dem
Ergebnis neu aufgebaut wird; Einfügen aus der Zwischenablage funktioniert.

**Nachweis.**

Eigener jsdom-Test mit CustomFieldsEditor, Typ Auswahl, zeichenweise Eingabe von „klein=Klein
(&lt;10 MA)\\nmittel=Mittel“: Feldinhalt danach „klein=Klein(&lt;10MA)mittel=Mittel“; als Ganzes
eingefügt bleibt der Text richtig. editor.tsx:342-345 bindet value an die zerlegten Optionen und
ruft parseOptions (trim, filter(Boolean)) bei jeder Änderung auf. Der Formular-Editor zerlegt erst
beim Speichern (forms/\[id\]/editor.tsx:157).

**Behebung.** Rohtext im Zustand halten und erst beim Speichern zerlegen (parseOptions für beide
Editoren gemeinsam), mit jsdom-Test der zeichenweisen Eingabe.

**Stellen.**
[editor.tsx:345](<../../../apps/web/src/app/staff/(protected)/admin/custom-fields/editor.tsx>) ·
[editor.tsx:374](<../../../apps/web/src/app/staff/(protected)/admin/custom-fields/editor.tsx>) ·
[editor.tsx:70](<../../../apps/web/src/app/staff/(protected)/forms/[id]/editor.tsx>)

### M95

**Mandanten-Cockpit: entfernte Blöcke kommen nach dem Speichern wieder, ab dem dritten wird das
ganze Layout still auf Standard gesetzt.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Entfernt ein Administrator im Mandanten-Cockpit einen oder zwei Blöcke, stehen sie nach dem
Speichern wieder unten im Layout. Ab drei entfernten Blöcken wird das gesamte angepasste Layout
durch den Standard ersetzt, trotz Erfolgsmeldung. Ursache: normalize() hält jeden fehlenden Block
für ein veraltetes Layout und läuft auch beim Schreiben.

**Nachweis.**

Eigener DB-Test mit writeClientLayoutTx und readClientLayout (App-Rolle), „documents“ auf y=0, h=20
gesetzt: 11 gesendet, 12 gelesen (requests zurück); 10 gesendet, 12 gelesen (phone_notes, requests
zurück); 9 gesendet, 12 gelesen, documents y=57 h=12, Ergebnis identisch mit DEFAULT_CLIENT_LAYOUT.
Entfernen ist gewollt: client-layout-form.tsx hat remove() mit „Block entfernt.“ und eine Liste zum
Wiederhinzufügen. Der Kommentar in normalize() begründet Anhängen und Zurücksetzen nur mit alten
Layouts; settings-atomicity-db.test.ts speichert nur das vollständige Standardlayout. Formular und
Action nur gelesen.

**Behebung.** Bewusst entfernte Blöcke mitspeichern (z. B. hidden), nur wirklich unbekannte Blöcke
ergänzen und den Rücksetzfall auf Layouts ohne dieses Feld beschränken; dazu ein Schreib-Lese-Test
mit 11, 10 und 9 Blöcken.

**Stellen.** [client-layout.ts:63](../../../apps/web/src/server/settings/client-layout.ts) ·
[client-layout.ts:107](../../../apps/web/src/server/settings/client-layout.ts) ·
[client-layout-form.tsx:186](<../../../apps/web/src/app/staff/(protected)/admin/settings/client-layout-form.tsx>) ·
[modules-actions.ts:229](<../../../apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts>)

### M96

**Test an die n8n-Test-URL überschreibt den Prüfstatus der Produktionsroute und steuert damit den
Betriebsalarm.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Ein Test über die n8n-Test-URL überschreibt den Prüfstatus der Produktionsroute: Eine gestörte
Produktion gilt danach als verifiziert und fällt aus der Alarmzählung, eine intakte gilt nach einem
Fehlschlag der Test-URL als fehlerhaft. Bei n8n Cloud bleibt der falsche Stand bis zum nächsten
manuellen Test, sonst bis zum nächsten Lauf des 15-Minuten-Jobs. Ursache: testN8nEndpoint speichert
das Ergebnis unabhängig von useTestUrl.

**Nachweis.**

Eigener DB-Test mit dem echten testN8nEndpoint, HTTP ersetzt, Verbindung CLOUD, Route mit
taxtronik.ping, Alarm mit der Bedingung aus checkN8nEndToEnd gezählt: Produktion 404 →
verificationOk=false, alarm=1; danach Test-URL ok → verificationOk=true, healthOk=true, alarm=0;
Produktion ok → alarm=0; danach Test-URL 404 → verificationOk=false, alarm=1. Die Oberfläche bietet
„Test: taxtronik.ping“ an (route-editor-section.tsx:230-239), day-2-operations.md:732-736 verlangt
den Test über die Test-URL monatlich. Einschränkung: Bei BUNDLED und SELF_HOSTED prüft der
15-Minuten-Job die Produktions-URL neu; CLOUD überspringt er, health-alert nicht. Für Routen ohne
Ping-Abonnement ist die Prüfung über die Test-URL vorgesehen. Worker-Jobs nur gelesen.

**Behebung.** Bei useTestUrl auf Routen mit taxtronik.ping außerhalb des Testmodus verificationOk
und healthOk nicht schreiben, sondern das Ergebnis nur anzeigen; dazu ein DB-Test für beide
Richtungen.

**Zu entscheiden.** Soll ein Test über die Test-URL bei Routen ohne Ping-Abonnement weiter als
Prüfnachweis zählen oder als eigener Status erscheinen?

**Stellen.** [endpoints.ts:414](../../../apps/web/src/server/n8n-settings/endpoints.ts) ·
[endpoints.ts:427](../../../apps/web/src/server/n8n-settings/endpoints.ts) ·
[health-alert.ts:203](../../../apps/worker/src/jobs/health-alert.ts) ·
[n8n-connection-probe.ts:178](../../../apps/worker/src/jobs/n8n-connection-probe.ts) ·
[route-editor-section.tsx:235](<../../../apps/web/src/app/staff/(protected)/admin/settings/route-editor-section.tsx>)

### M97

**audit-rotate: Fehler bei einem Tenant beendet die Archivierung aller folgenden und unterdrückt den
Rückstandsalarm.**

Betrieb, Worker und Audit. Nachgestellt.

Scheitert audit-rotate bei einem Tenant, etwa an einer beschädigten Kette, werden alle folgenden
Tenants nicht archiviert und der Rückstandsalarm wird nicht geschrieben. Ursache ist die
Tenant-Schleife ohne Fehlerisolation, mit der Rückstandsmeldung erst nach der Schleife. Betroffen
sind nur Installationen mit mehreren Tenants.

**Nachweis.**

Eigener Vitest-Lauf gegen echte DB mit echten Evidence-Funktionen und S3 im Speicher: Mandanten
\[default, A mit defektem prev_hash, B intakt\] ergeben „AUDIT_ARCHIVE_CHAIN_INVALID: prev_hash
zeigt nicht auf vorigen this_hash“, keine Archive, recordMaintenanceBacklog 0 Aufrufe. Gegenprobe
nur B: totalArchived 3, ein Segment. Die Schleife hat kein try/catch, die Rückstandsmeldung steht
erst dahinter. Vorhandene Tests nutzen nur einen Mandanten. Gegenbeispiel im Repo:
reminders-daily.ts sammelt Fehler je Tenant und wirft am Ende. Nur gelesen: gleiche ungeschützte
Schleife in gwg-expiry-check.ts:258, poa-expiry-check.ts:119, tax-deadline-materialize.ts:57 und
tax-news-fetch.ts:159. Wirkt nur bei mehreren Tenants; der Job erscheint in der Übersicht als
fehlgeschlagen, ohne die übersprungenen Tenants zu nennen.

**Behebung.** Fehler je Tenant fangen und als unerledigt zählen, den Rückstand immer schreiben und
danach einen Sammelfehler werfen (Muster reminders-daily); Test mit zwei Tenants, von denen der
erste scheitert.

**Stellen.** [audit-rotate.ts:565](../../../apps/worker/src/jobs/audit-rotate.ts) ·
[audit-rotate.ts:599](../../../apps/worker/src/jobs/audit-rotate.ts) ·
[gwg-expiry-check.ts:258](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[poa-expiry-check.ts:119](../../../apps/worker/src/jobs/poa-expiry-check.ts) ·
[tax-deadline-materialize.ts:57](../../../apps/worker/src/jobs/tax-deadline-materialize.ts) ·
[AUDIT-ARCHIVE-001](../../fachkatalog/regeln/audit-und-assurance/audit-archive-001-segmentarchiv.md)

### M98

**Fehlgeschlagene Versiegelung endet als erfolgreicher Job; die konfigurierten Wiederholungen
greifen nie.**

Betrieb, Worker und Audit. Nachgestellt.

Fällt der Zeitstempeldienst beim Tagessiegel kurz aus, endet der Job trotzdem als erfolgreich, und
die vorgesehenen Wiederholungen laufen nicht. Ursache ist der catch je Tenant, der den Fehler nur in
das Ergebnis schreibt. Das Siegel entsteht erst beim nächsten Tageslauf; beim Restore-Test liegt
nach Codelesung dasselbe Muster vor.

**Nachweis.**

Eigener Lauf des Job-Handlers (Versuch 1 von 3): DNS-Fehler und TSA-Antwort HTTP 503 kehren beide
normal zurück, „{„sealed“:\[{...„sealed“:false,„reason“:„getaddrinfo EAI_AGAIN...“}\]}“ bzw. „TSA
HTTP 503“, Siegel in der DB: 0. BullMQ wertet das als Erfolg, DAILY_RETRY greift nie, entgegen dem
Kommentar in job-queues.ts. evidence-seal.test.ts:200 schreibt nur die Isolation zwischen Tenants
fest, nicht den Verzicht auf Wiederholungen. Der nächste Tageslauf holt offene Tage nach, die
rollierenden Anker laufen unabhängig. Nur gelesen: backup-drill.ts gibt bei einem Restore-Fehler
ok:false zurück, obwohl der Kommentar zu BACKUP_RETRY eine Wiederholung zusagt; der Hinweis
„Restore-Test fehlgeschlagen“ geht dabei hinaus.

**Behebung.** Fehler je Tenant sammeln und nach der Schleife werfen (sealDay ist idempotent), beim
Restore-Test ebenso für vorübergehende Fehler; Test, dass ein TSA-Fehler den Job scheitern lässt und
Tenant B trotzdem gesiegelt wird.

**Stellen.** [evidence-seal.ts:112](../../../apps/worker/src/jobs/evidence-seal.ts) ·
[job-queues.ts:131](../../../packages/config/src/job-queues.ts) ·
[evidence-seal.test.ts:200](../../../apps/worker/src/jobs/__tests__/evidence-seal.test.ts) ·
[backup-drill.ts:71](../../../apps/worker/src/jobs/backup-drill.ts)

### M99

**S3-Preflight hängt an PATH und Arbeitsverzeichnis; jeder Fehler startet SeaweedFS neu, die
geplante TCMS-Sicherung kann dauerhaft ausfallen.**

Betrieb, Worker und Audit. Nachgestellt.

Die eingerichtete nächtliche TCMS-Sicherung scheitert, wenn node nicht im kurzen PATH von cron
liegt, und erstellt dabei jede Nacht den SeaweedFS-Container neu. Ursache: Der S3-Vorabtest wertet
jeden Fehler, auch ein fehlendes node oder ein fremdes Arbeitsverzeichnis, als veraltete
S3-Zugangsdaten.

**Nachweis.**

Die erzeugte Cron-Zeile in node:24-trixie (node nur unter /usr/local/bin) mit PATH=/usr/bin:/bin:
zwei Läufe, je rc=1, „node: command not found“, danach „up -d --force-recreate seaweedfs“ und
„S3-Preflight auch nach SeaweedFS-Neuladen fehlgeschlagen“. Gegenprobe mit /usr/local/bin im PATH:
rc=0, kein Neuerstellen. Aufruf aus /root: ERR_MODULE_NOT_FOUND, ebenfalls Neuerstellen und Abbruch.
Nicht mit einem echten cron-Dienst geprüft; dessen kurzer Standard-PATH ist vorausgesetzt. Die
normale DB-Sicherung läuft im Worker und ist nicht betroffen; nur doctor meldet die fehlende
TCMS-Sicherung.

**Behebung.** PATH in der Cron-Zeile setzen, den Vorabtest aus dem Repo-Verzeichnis starten und
SeaweedFS nur bei echten Zugangs- oder Bucket-Fehlern neu laden; Test mit kurzem PATH und fremdem
Arbeitsverzeichnis.

**Stellen.** [backup.sh:770](../../../scripts/ops/backup.sh) ·
[backup.sh:813](../../../scripts/ops/backup.sh) · [backup.sh:285](../../../scripts/ops/backup.sh) ·
[provision.sh:171](../../../scripts/ops/provision.sh)

### M100

**Verwaltetes Traefik bricht Uploads nach 60 Sekunden ab.**

Betrieb, Worker und Audit. Nachgestellt.

Im verwalteten Traefik-Modus bricht jeder Upload nach 60 Sekunden mit HTTP 500 ab. Eine erlaubte
25-MB-Datei scheitert dadurch an Anschlüssen unter etwa 3,3 Mbit/s Upload. Ursache ist das
voreingestellte Lese-Limit von Traefik, das die Konfiguration nicht anpasst.

**Nachweis.**

Gepinntes Traefik mit Puffer-Middleware (27262976/1048576), 64 MB /tmp und 256 MB Speicher: 25 MB
ungedrosselt ergibt 200 in 0,18 s; mit 300 kB/s Abbruch nach 61,0 s mit HTTP 500 bei 18.739.200
Bytes, Traefik-Log „error when reading request body, err: i/o timeout“. respondingTimeouts oder
readTimeout kommen in infra/, scripts/ und docs/ nicht vor. Die 25-MB-Grenze der App ist damit erst
ab etwa 3,3 Mbit/s Upload erreichbar. Nur der verwaltete Traefik-Modus ist betroffen.

**Behebung.** readTimeout am EntryPoint websecure passend zur 25-MB-Grenze setzen und im
Compose-Test festschreiben.

**Zu entscheiden.** Welche langsamste Upload-Geschwindigkeit soll unterstützt werden? Daraus folgt
das Zeitlimit.

**Stellen.** [docker-compose.traefik.yml:29](../../../infra/compose/docker-compose.traefik.yml) ·
[traefik.sh:66](../../../scripts/ops/traefik.sh)

### M101

**Produktions-Restore stoppt den Betrieb und setzt die Sperre, bevor --confirm-overwrite und die
Datei geprüft sind; relative --file-Pfade gehen ins Leere.**

Betrieb, Worker und Audit. Nachgestellt.

Fehlt beim Produktions-Restore --confirm-overwrite oder stimmt der Dateipfad nicht, bemerkt das erst
der letzte Schritt; dann sind die Dienste gestoppt und ihr Neustart ist gesperrt. Relative Pfade
werden zudem unter apps/web statt im aktuellen Verzeichnis gesucht. Ursache ist die unvollständige
Vorabprüfung im Shell-Skript.

**Nachweis.**

Echtes cmd_restore im Container ohne --confirm-overwrite und mit nicht vorhandener Datei: app,
worker und n8n werden gestoppt, der Marker steht auf „pending“, .taxtronik.migration-pending ist
gelöscht, „up“ ist gesperrt. Echtes restore.ts: „--file renovate.json“ (liegt im Repo-Root) wird
unter apps/web gesucht, ENOENT; Produktionsziel ohne --confirm-overwrite endet mit „ZIEL-DB IST
NICHT LEER“, Daten unverändert. validate_restore_args prüft beides nicht, obwohl der Kommentar in
cmd_restore zusagt, dass fehlerhafte Argumente keinen Betriebszustand ändern. disaster-recovery.md
3.5 beschreibt die Sperre nach Fehlern als gewollt, aber keinen Rückweg. Derzeit von H8 überdeckt.

**Behebung.** In validate_restore_args für das Produktionsziel --confirm-overwrite verlangen und
--file prüfen und absolut machen, bevor Marker und Stopp erfolgen; Test, dass beide Fehler keinen
Zustand ändern.

**Stellen.** [restore.sh:165](../../../scripts/ops/restore.sh) ·
[restore.sh:29](../../../scripts/ops/restore.sh) ·
[migration.sh:521](../../../scripts/ops/migration.sh)

### M102

**IMAP-Abruf lädt bei jedem Lauf die Kopfdaten des gesamten Rückstands und verarbeitet davon zehn.**

Performance. Nachgestellt.

Bei einem Rückstand holt der Postfachabruf je Lauf die Kopfdaten aller offenen Mails, verarbeitet
aber nur zehn. Bei 4.000 Mails sind das rund 1,1 MB je Lauf und höchstens 120 Mails pro Stunde, der
Rückstand braucht also über 30 Stunden. Der Bereich n:\* ist nicht auf die Stapelgröße begrenzt.

**Nachweis.**

Eigener IMAP-Testserver mit 4.000 Mails: Jeder Lauf fordert „UID FETCH n:\* (UID ENVELOPE
RFC822.SIZE)“ an und überträgt 1.145.829, 1.143.102 und 1.140.312 Bytes, verarbeitet aber nur 10
Nachrichten (last_uid 10, 20, 30). Der Takt beträgt 5 Minuten
(packages/config/src/job-queues.ts:97-103), innerhalb eines Laufs gibt es keine Fortsetzung.

**Behebung.** Erst nur die UIDs suchen und Kopfdaten für den nächsten Stapel abrufen, bei vollem
Stapel im selben Lauf bis zu einem Zeitbudget weitermachen; Test, der bei 100 Mails Umfang und
Anzahl der Abrufe prüft.

**Stellen.** [imap.ts:185](../../../packages/mail/src/imap.ts) ·
[job-queues.ts:97](../../../packages/config/src/job-queues.ts) ·
[MAIL-INBOX-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/mail-inbox-001-bestaetigte-ablage.md)

### M103

**Prisma-\_count in Seitenlisten zählt bei jedem Aufruf die ganze Kindtabelle statt der 25 bis 50
Zeilen der Seite.**

Performance. Nachgestellt.

Mandanten-, Anforderungs- und Wiedervorlagenliste zählen bei jedem Aufruf die gesamte Kindtabelle
der Kanzlei, um 25 bis 50 Zähler anzuzeigen. Bei 570.000 Dokumenten dauert allein die Abfrage der
Mandantenliste 1,2 bis 1,6 s statt rund 30 ms. Ursache ist Prismas \_count, das als gruppierte
Unterabfrage ohne Einschränkung auf die Seite läuft.

**Nachweis.**

Eigene Massendaten (3.007 Mandanten, 570.019 Dokumente, 120.001 Anforderungen, 240.000 Antworten,
90.000 Wiedervorlagen), Prisma-Abfragen der Seiten nachgebildet, als taxtronik_app unter RLS,
Median, JIT an/aus. Mandantenliste mit \_count 1.605/1.237 ms, ohne \_count 6/5 ms, mit groupBy auf
die 50 IDs (Dokumente, Kontakte, GwG-Prüfungen, Anforderungen) 28/30 ms. Anforderungsliste 528/491
ms gegen 3 ms ohne \_count. Wiedervorlagen 622/162 ms gegen 8/5 ms. EXPLAIN der SQL-Form zeigt
GroupAggregate über alle Dokumente für 50 Zeilen. Die Portalliste und die weiteren Fundstellen habe
ich nicht gemessen.

**Behebung.** In paginierten Listen zuerst die Seite laden und die Zähler danach per groupBy nur für
die Seiten-IDs bilden, am besten über einen gemeinsamen Helfer; Test, der gleiche Zählwerte und die
Einschränkung auf die Seiten-IDs prüft.

**Stellen.** [clients/page.tsx:66](<../../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
[requests/page.tsx:67](<../../../apps/web/src/app/staff/(protected)/requests/page.tsx>) ·
[queries.ts:125](../../../apps/web/src/server/reminders/queries.ts) ·
[requests/page.tsx:96](<../../../apps/web/src/app/portal/(protected)/requests/page.tsx>)

### M104

**Benachrichtigungsglocke, Benachrichtigungsseite und Dashboard-Kachel prüfen RLS-Funktionen für den
ganzen Jahresbestand, um 8 bis 100 Zeilen zu zeigen.**

Performance. Nachgestellt.

Das Öffnen der Benachrichtigungsglocke dauert bei rund 6.000 aufbewahrten Hinweisen je Person 0,7
bis 0,9 s, obwohl nur acht Einträge angezeigt werden. Es fehlt ein Index in Zeitreihenfolge, deshalb
laufen die Zugriffsprüfungen der Datenbank für alle Hinweise des Aufbewahrungsjahres vor dem
Sortieren.

**Nachweis.**

9.001 Benachrichtigungen einer Person, davon 6.001 sichtbar, als taxtronik_app: Die Abfrage der
Glocke (8 Zeilen) braucht im Median 694 bis 863 ms, EXPLAIN zeigt 6.001 sortierte Zeilen und rund
25.000 Blöcke. Der Ungelesen-Zähler braucht 74 bis 128 ms. Abhilfe verglichen: Index (tenant_id,
created_at DESC) bei unveränderter Abfrage 12,5 ms; Index (tenant_id, staff_id, created_at DESC) mit
OR weiterhin 408 ms, mit getrennten Abfragen 4,3 + 0,4 ms. Die Seite /staff/notifications und die
Dashboard-Kachel habe ich nur gelesen.

**Behebung.** Index (tenant_id, created_at DESC) auf notification ergänzen, das genügt für die
Glocke ohne Codeänderung; für /staff/notifications ungelesene und gelesene Einträge getrennt laden;
Planprüfung oder DB-Test mit einigen tausend gelesenen Hinweisen.

**Stellen.** [recent/route.ts:18](../../../apps/web/src/app/api/staff/notifications/recent/route.ts) ·
[schema.prisma:1969](../../../packages/db/prisma/schema.prisma) ·
[notifications/page.tsx:25](<../../../apps/web/src/app/staff/(protected)/notifications/page.tsx>) ·
[personal.tsx:90](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/personal.tsx>) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### M105

**Zwei Wege der Mandantenanlage mit auseinandergelaufenen Prüfungen.**

Redundanz. Nachgestellt.

Über „Onboarding starten“, den hervorgehobenen Anlageweg, entsteht ein Doppel-Mandant ohne Warnung,
und eine deutsche PLZ mit falscher Stellenzahl wird gespeichert. Die Schnellanlage fängt beides ab:
Die Mandantenanlage ist zweimal programmiert, und diese Prüfungen wurden nur in einer Fassung
nachgerüstet.

**Nachweis.**

Beide Actions mit gleichen Eingaben gegen die eigene DB. Doppelter Mandant (Rechnungs-E-Mail; beim
Onboarding zusätzlich Name und PLZ gleich): Schnellanlage meldet „Möglicher Doppel-Mandant“,
Onboarding „REDIRECT /staff/clients/onboarding/...?step=contact“. PLZ „123“ mit DE: Schnellanlage
„PLZ (DE): genau 5 Ziffern.“, Onboarding REDIRECT. Vergebene DATEV-Nr. im Onboarding: „Eintrag
existiert bereits (Eindeutigkeits-Konflikt).“. clients/page.tsx zeigt Onboarding als btn-primary,
„Schnell anlegen“ als btn-secondary. Heraufgestuft, weil der hervorgehobene Weg im Normalfall
betroffen ist.

**Behebung.** Schema, Zuständigkeits- und Doppelprüfung, Anlage und Audit in einen gemeinsamen
Dienst ziehen, im Onboarding-Formular „Trotzdem anlegen“ ergänzen und create-client-actions.test.ts
auf beide Wege ausdehnen.

**Stellen.**
[new/actions.ts:71](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/new/actions.ts>) ·
[new/actions.ts:18](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/new/actions.ts>) ·
[new/actions.ts:42](<../../../apps/web/src/app/staff/(protected)/clients/new/actions.ts>) ·
[new/actions.ts:114](<../../../apps/web/src/app/staff/(protected)/clients/new/actions.ts>) ·
[clients/page.tsx:135](<../../../apps/web/src/app/staff/(protected)/clients/page.tsx>)
