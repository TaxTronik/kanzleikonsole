# Behebung der Befunde vom 21. Dezember 2026

Stand: 22. Dezember 2026, auf Basis von `743580e6`. Je Befund aus dem
[Bericht](../2026-12-21-vollpruefung.md) stehen hier Ursache, Änderung, ausgeführte Tests und
verbliebene Reste. Jede Behebung hat eine zweite, unabhängige Prüfung mit Gegenproben (Behebung
ausgebaut, Test rot) durchlaufen; was sie nachgebessert hat, ist eingearbeitet. „Vorher“ meint den
Stand vor der jeweiligen Behebung. Festlegungen zu offenen Fragen sind vorläufig und von niemandem
fachlich freigegeben.

## Befunde des Berichts

### H1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Portalseite und Kalenderabo filterten Termine nur nach Mandant, Status und Zeit, nicht
nach Art; die Portalseite gab zusätzlich das interne Notizfeld aus.

**Änderung:** Eine gemeinsame Bedingung (lib/appointment-visibility.ts) lässt für Mandanten nur
Termine zu, die weder intern noch privat sind. Die Portalseite lädt und zeigt das Notizfeld nicht
mehr, das Kalenderabo auch nicht. Das Kanzleiformular nennt, was der Mandant sieht.

**Nachweis:**

- apps/web/src/app/portal/(protected)/appointments/**tests**/page.test.tsx und
  apps/web/src/app/api/portal/ical/[token]/**tests**/route.test.ts: jede Terminart und Notiz auf
  Seite und im Kalenderabo. Vorher rot: 11 Fälle, u. a. „not to contain 'Honorarrückstand'“; nachher
  grün: 101 im selben Lauf.
- `apps/web/src/app/portal/(protected)/appointments/__tests__/page-db.test.ts`: Portalseite gegen
  PostgreSQL als App-Rolle, je Terminart. Vorher neu mit der Behebung; der Seitenfehler war im
  Unit-Lauf rot; nachher grün.
- `apps/web/src/app/api/portal/ical/[token]/__tests__/route-db.test.ts`: Kalenderabo gegen
  PostgreSQL. Vorher rot: 1 Fall; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): Terminseite
  und Kalenderabo je Terminart mit Notiz. Vorher Gegenprobe ohne Artfilter und mit Notizspalte:
  Seite 1 und 1, Kalenderabo 1 Fall rot; nachher Nur der Mandantentermin erscheint; interne und
  private Termine und Notizen fehlen auch in HTML, RSC-Daten und iCal.

Regeln: `APPT-CLIENT-VISIBILITY-001`.

**Festlegung:** Nur Termine, die weder „Intern“ noch „Privat“ sind; Notizfeld nie; kein neues Feld.

### H2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** issueEmployeeInvite prüfte im Portal nur, ob die arbeitnehmende Person schon
eingereicht hatte, nicht ob Angaben oder Anlagen gespeichert sind; der neue Link führt auf denselben
Datensatz.

**Änderung:** Ab der ersten gespeicherten Angabe oder begonnenen Anlage stellt nur die Kanzlei
Ersatzlinks aus, auch nach einer Rückgabe. Die Sperre liegt im Trigger payroll_employee_invite_guard
(auch gegen das Wiederöffnen verbrauchter oder widerrufener Links) und zusätzlich im Service; das
Portal zeigt statt des Knopfs einen Hinweis. Jede Ausstellung schreibt payroll.invite_issued ins
Audit. Offene, nicht eingelöste Links zu Vorgängen mit gespeicherten Angaben widerruft die Migration
einmalig, weil ihr Aussteller nicht gespeichert war.

**Nachweis:**

- `packages/db/src/__tests__/payroll-part-guards.test.ts`: sperrt den Arbeitgeberkontakt nach einem
  Zwischenstand; die Kanzlei stellt weiter aus / bleibt nach der Rückgabe durch die Kanzlei gesperrt
  / sperrt schon bei einer persönlichen Anlage ohne gespeicherte Angaben / öffnet verbrauchte und
  widerrufene Links nicht wieder und löscht keine Nachweise. Vorher rot: erwartet: Ablehnung durch
  die Datenbank: expected false to be true; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: stellt der Arbeitgeberkontakt
  nur aus, solange nichts gespeichert ist. Vorher rot: expected „Der Vorgang konnte nicht
  gespeichert …“ to contain „stellt jetzt nur noch“ (Trigger schon aktiv, Fachmeldung und Audit
  fehlten); nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: bleibt nach der Rückgabe der
  Kanzlei vorbehalten; das Portal bietet ihn nicht mehr an. Vorher rot: gleiche Meldung; nachher
  grün.
- `apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx`: bietet den
  Arbeitnehmerlink nur vor der ersten Speicherung der Person an. Vorher Gegenprobe ohne Bedingung
  rot: expected <button> to be null; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Arbeitgeberportal bietet nach der ersten Speicherung keinen Link mehr an, auch nicht nach der
  Rückgabe. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (payroll-flow-db, payroll-part-guards); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

**Festlegung:** Wie festgelegt: ab gespeicherten Angaben oder Anlagen nur noch die Kanzlei,
zusätzlich Datenbankschutz und Audit.

**Rest:** Links, die vor dem Update schon eingelöst wurden, gelten bis zum Ende ihrer Sitzung weiter
(höchstens acht Stunden). Offene Links zu Vorgängen mit gespeicherten Angaben widerruft die
Migration.

### H3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Alle Dienste hingen im Netz default. Master, Filer und Volume-Server von SeaweedFS
kennen dort keine Anmeldung und umgehen S3-Zugangsdaten und Object-Lock; Master und Filer waren auch
am Host gebunden. Der SSRF-Schutz von n8n war aus.

**Änderung:** Trennung hält. Nachgebessert: start_apps verbindet app und worker nach einem Rollback
auf einen Stand vor der Trennung mit taxtronik-dienste; Kommentar zum S3-Gateway nennt auch Port
18333; Update-Anleitung beschreibt Rollback und eric-bridge richtig.

**Nachweis:**

- Eigener Stapel mit echtem n8n, SeaweedFS, Postgres, Redis: n8n-Workflow liest und löscht über den
  Filer eine COMPLIANCE-gesperrte Fassung. Vorher alte Compose-Dateien: 200 und 204, Fassung danach
  weg; nachher neue Compose-Dateien: beides blockiert, Altobjekt lesbar, S3-Löschen AccessDenied.
- Eigener Stapel: alte app/worker mit --no-deps auf neuer Infrastruktur, echte Funktion aus
  deploy.sh. Vorher clamav EAI_AGAIN; nachher clamav erreichbar, zweiter Aufruf ohne Fehler.
- `scripts/tests/ops-lib.test.sh`: application containers of an older release reach ClamAV after a
  rollback. Vorher rot; nachher grün.
- `scripts/tests/netztrennung-compose.test.mjs`: ganze Datei, Linux mit CI=true. Vorher ; nachher
  grün.

**Festlegung:** Das Datennetz bleibt default (Docker-Name taxtronik), ausgezogen sind die
Fremddienste: backup.sh, fibu.sh und die DR-Anleitung hängen Hilfscontainer mit --network taxtronik
an. Der Master kennt keine JWT-Prüfung, deshalb ist die Loopback-Bindung die eigentliche Sperre und
JWT nur die zweite. SMTP_HOST ist freigegeben, weil auch Mail-Knoten durch den SSRF-Schutz laufen
und Mail-Workflows mit Mailserver im LAN sonst nach dem Update ausfielen.

**Rest:** Postgres bleibt für n8n erreichbar, weil n8n dort seine eigene Datenbank hat. Root und
Docker-Zugriff auf dem Host umgehen Object-Lock weiterhin; das steht jetzt so in ADR und GoBD-Doku.

### H4

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** PayrollDetailView hing ohne key an der Seite; unkontrollierte Felder und der erzeugte
Link überstanden den Wechsel des Suchparameters.

**Änderung:** Die Detailansicht hängt an der Vorgangs-ID, Auswahlfelder zusätzlich am gespeicherten
Wert. Der Gastzugang sendet die Vorgangs-ID mit; guardPayrollEmployee lehnt Formulare eines anderen
Vorgangs ab. Den gesehenen Stand prüft der Server weiter über die Revision.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: zeigt und sendet nach
  dem Wechsel nur Angaben des gewählten Vorgangs. Vorher rot: expected ['Nur für Person
  A','MINIJOB'] to deeply equal ['Empfang','MINIJOB']; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: nimmt im Gastzugang keine
  Angaben für einen anderen Vorgang an. Vorher rot: expected { ok: true } to match object { ok:
  false }; nachher grün.
- `apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx`: übernimmt nach einem
  Vorgangswechsel keine Angaben des vorherigen. Vorher Gegenprobe ohne key rot: expected ['Nur in
  Vorgang A','STATUTORY'] to deeply equal ['Max','STATUTORY']; nachher grün.
- `apps/web/src/server/payroll/__tests__/capability.test.ts`: nimmt nur Formulare des Vorgangs an,
  zu dem die Sitzung gehört. Vorher neu, zusammen mit der Verlagerung der Prüfung in den Guard; der
  rote Nachweis ist der Fall in payroll-flow-db; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Angaben für Person A eingetragen, zu Person B gewechselt und gespeichert: A unverändert, B nur mit
  eigenen Angaben. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (page-switch, capability); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

**Festlegung:** Zusatzvorgabe umgesetzt: Formulare hängen an der Person, der Server prüft den
gesehenen Vorgang und Stand.

### H5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim Umschalten von Dauerfrist oder „Beraten“ löschte das Speichern alle offenen
Termine; die Materialisierung legt Termine mit schon vergangener Frist nicht wieder an.

**Änderung:** Offene Termine werden auf die neue Frist umdatiert statt gelöscht (neu: umplanung.ts).
Liegt die neue Frist in der Vergangenheit, bleibt der Termin als überfällig stehen; Perioden, die
ohne die Umstellung erst später entstanden wären, werden überfällig nachgetragen, sofern die
Terminart damals schon geführt wurde. Anforderung, Stopp und Kennung bleiben, die Rücknahme der
Umstellung stellt die alten Fristen her, der Audit-Eintrag nennt je Periode alte und neue Frist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions-db.test.ts`: 14
  Fälle gegen PostgreSQL als App-Rolle: Dauerfrist und Beraten in beide Richtungen, Rücknahme,
  laufende Anforderung, erledigt/übersprungen/versäumt/gestoppt, Nachtrag, Abwahl. Vorher rot: 9
  failed, 5 passed; nachher grün (inzwischen 15 Fälle mit Umstellungstag im Oktober).
- Probe der Prüfung (nicht im Repo, echte Actions, App-Rolle, gestellte Uhr): tägliche Läufe bis
  12.03.2027 und Dauerfrist aus; „Beraten“ aus am 22.12.2026 für alle vier Erklärungen und
  Rücknahme; Quartal; vier parallele gegensätzliche Speicherungen. Vorher Ausgangsfassung in eigener
  Kopie: 10 von 15 Fällen der actions-db.test.ts rot; nachher grün: kein Termin verschwindet,
  verstrichene Fristen stehen als überfällig.
- Bedienprobe im Chromium gegen den Entwicklungsserver im Container: „Beraten“ abschalten, Meldung
  und Kontrollbuch. Vorher nicht im Browser nachgestellt; nachher Meldung „1 Termin umdatiert, davon
  1 jetzt überfällig“, Termin 31.07.2026 im Kontrollbuch unter „Überfällig“.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`, `TAX-CONTROL-STATUS-001`, `TAX-DEADLINE-ANNUAL-001`.

**Festlegung:** Stopps überdauern Umplanung und Abwahl. Eine verschobene Frist löst keine neue Mail
aus. Eine versäumte Frist bleibt auch bei nachträglicher Dauerfrist überfällig. Perioden vor
Bestehen der Konfiguration entstehen weiterhin nicht nachträglich.

**Rest:** Termine, die vor dieser Änderung bereits gelöscht wurden, stellt nichts automatisch wieder
her. Sie lassen sich über die Audit-Einträge tax_schedule.update finden.

### H6

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Sperre beim Datenabruf prüfte auf !== undefined; das Auswahlfeld „nicht anwendbar“
sendet aber immer einen leeren Text und galt deshalb als Zugangseinwendung.

**Änderung:** Beim Datenabruf zählt nur noch ein wirklich gewählter Nachweisstatus als
Zugangseinwendung. Der Bescheid wird gespeichert und die Frist wie in der Regel berechnet.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  speichert den Datenabruf beim Absenden des Formulars ohne Zugangsnachweis. Vorher rot: 7 Fälle
  ohne Korrektur; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  speichert Datenabruf nach Altrecht / 2026 mit und mit unbekannter Einwilligung / ab 2027 mit
  erfüllten und unbekannten Voraussetzungen. Vorher rot: 7 Fälle ohne Korrektur; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Bescheid mit Datenabruf und
  Zugangsnachweis „nicht anwendbar“ im echten Formular gespeichert: Fristberechnung CALCULATED,
  Einspruchsfrist 30.12.2026. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `TAX-NOTICE-DATARETRIEVAL-001`, `TAX-NOTICE-APPEAL-001`.

### H7

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Prisma liest eine neue Zeile mit INSERT ... RETURNING zurück; notification_select zeigt
einer Person aber nur eigene und kanzleiweite Hinweise, daher 42501 und Rollback der ganzen Aktion.
Das Schließen per updateMany fand fremde Hinweise aus demselben Grund nicht.

**Änderung:** Für STAFF schreibt upsertNotificationTx über app.upsert_staff_notification und
schließt resolveNotificationsTx über app.resolve_staff_notifications (SECURITY DEFINER, fester
search_path, kein Rückgabewert mit Kennung oder Inhalt). Beide prüfen Aktivität und Mandantenzugriff
der auslösenden Person; Empfänger müssen Personen derselben Kanzlei sein. Leserechte bleiben
unverändert; notification_insert erlaubt STAFF direkt nur noch eigene und kanzleiweite Zeilen.
Prüfung: Ausgangslage mit altem Code und altem Schema nachgestellt: 18 von 18 echten Actions brechen
mit 42501 ab, jetzt alle grün. app.resolve_staff_notifications las auch ohne Ziel-Links alle offenen
Hinweise der Kanzlei und prüfte je nach Statistik den Zugriff auf jeden davon; Kandidaten werden
jetzt zuerst festgelegt (MATERIALIZED), der Link-Zweig entfällt ohne Links.

**Nachweis:**

- `packages/db/src/__tests__/notification-staff-write-path.test.ts`: 18 Fälle als taxtronik_app:
  Hinweis an andere Person, OPEN/RESTRICTED/vertraulich, inaktiv, anderer Tenant, Prüferkonto,
  widersprüchliche Ressource, vertrauliche Analyse, Gleichzeitigkeit, Schließen aller Beteiligten.
  Vorher rot: 42501 new row violates row-level security policy for table "notification"; Schließen 2
  statt 5 (15 rot, 3 grün); nachher grün.
- `apps/web/src/server/notifications/__tests__/staff-producers-db.test.ts`: 18 Fälle mit den echten
  Actions: Abwesenheiten, Telefonnotizen, Wiedervorlagen, Termine, Risikorecherche; sechs Personen,
  auch vertrauliche Mandanten und RESTRICTED; niemand liest fremde Hinweise. Vorher rot: 42501 new
  row violates row-level security policy for table "notification" (18 rot, gegen den alten Stand von
  notification.ts und Datenbank); nachher grün.
- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: 8 Fälle: Terminanfrage,
  Anforderungsantwort, Stammdaten und Steuerdaten, Rückmeldung, je offener und vertraulicher
  Mandant. Vorher nicht gegen den alten Stand gelaufen (Absicherung des unveränderten Portalwegs);
  nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: GwG-Übergabe an zwei Berufsträger: beide
  erhalten den Hinweis, die einreichende Person liest nur den eigenen, die Freigabe schließt beide.
  Vorher Erweiterung nicht gegen den alten Stand gelaufen; nachher grün.
- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: 8 Fälle an gut
  7.000 Hinweisen: vier Lesewege, wenige eigene, 2.500 offene, Schließen eines Vorgangs, „Alle als
  gelesen“ in Portionen. Vorher rot: 531 bis 6.606 gelesene Zeilen statt höchstens 250, Zähler 2.500
  statt 100; später eingetroffener Hinweis mitmarkiert; nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`, `ACCESS-CLIENT-MODE-001`, `ACCESS-TENANT-RLS-001`.

**Festlegung:** Empfänger ohne aktuellen Zugriff oder mit deaktiviertem Konto: kein Hinweis, die
Aktion läuft weiter, die auslösende Person erfährt es nicht. Tenantfremde Personen und Prüferkonten
werden abgewiesen. Kanzleiweites Schließen ohne Vorgang (tenantWide) und die Sammelwege bleiben
Systemjobs vorbehalten.

**Rest:** Eine Trennung von notification_risk_research_scope nach USING und WITH CHECK war nicht
nötig, weil STAFF an andere nur über die Funktion schreibt, die die Sicht der empfangenden Person
prüft.

### H8

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** pnpm 12 reicht ein `--` vor den Argumenten wörtlich weiter; der strikte Parser von
restore.ts weist es ab, und der Test der Betriebs-CLI ersetzte run_restore durch eine Attrappe.

**Änderung:** run_restore ruft restore.ts über run_restore_cli ohne `--` auf. Ein Test fährt das
echte run_restore bis in den Parser, der neue CI-Fall bis pg_restore.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_run_restore_reaches_the_restore_cli. Vorher rot: Unbekannte
  Restore-Option: --; nachher grün.
- `scripts/ci/restore-altstand.sh`: Schritt 1 (echtes run_restore). Vorher rot: Unbekannte
  Restore-Option: --; nachher grün.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): restore --list. Vorher Unbekannte Restore-Option: -- (Exit
  1); nachher Liste gelesen (Exit 0).
- `scripts/tests/ops-lib.test.sh`: test_run_restore_reaches_the_restore_cli mit alter restore.sh
  (Gegenprobe). Vorher rot; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### H9

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** `pg_restore --clean` entfernt nur Objekte aus dem Dump; abhängige Objekte späterer
Migrationen blockieren das Einspielen, und die Abnahme verlangte Tabellen, die ein älterer Dump
nicht kennt.

**Änderung:** Eine gefüllte Zieldatenbank wird ersetzt: neue Datenbank neben der alten, Dump
einspielen, Sicherheitsabnahme dort, Namenstausch in einer Transaktion; der bisherige Stand bleibt
als gesperrte Datenbank erhalten. Abbruch oder Fehler lassen die bisherige Datenbank unverändert,
der nächste Lauf entfernt Reste. Die Abnahme akzeptiert jeden Stand ab S-01, wenn Tabellen und
Migrationsledger zusammenpassen. Nachbesserung: Eine gefüllte Produktivdatenbank (Datenbank aus
DATABASE_URL) lehnt --target-url ab; nur --production-target stoppt die Dienste und sperrt den
Start. Eine leere Datenbank auf einem neuen Server bleibt mit --target-url zulässig.

**Nachweis:**

- `scripts/ci/restore-altstand.sh`: Schritte 1 bis 7: Dump vom Stand 20261007160200 auf aktuelles
  Schema, SIGKILL mitten in pg_restore, Wiederanlauf, Daten, App-Rechte, erhaltener Stand, spätere
  Migrationen, beschädigter Dump. Vorher rot: pg_restore exit 1 … cannot drop index … because other
  objects depend on it (gleicher Dump am alten Code nachgestellt); nachher grün.
- `scripts/ci/restore-altstand.sh`: Schritt 8: Datenbank einer Erstinstallation. Vorher rot:
  Rollen-/Grant-/REVOKE-Invarianten verletzt; nachher grün.
- `scripts/ci/restore-altstand.sh`: Schritt 8: Ziel nur mit Schema app oder Funktion. Vorher rot:
  Ziel mit Resten ohne --confirm-overwrite angenommen: CREATE SCHEMA app; nachher grün.
- `packages/db/src/__tests__/restore-security-altstand.test.ts`: nimmt jeden späteren Stand an, auch
  ohne die Tabellen folgender Migrationen. Vorher rot: 42P01 für alle Stände von S-01 bis
  20261216190100; nachher grün.
- `packages/db/src/__tests__/restore-target.test.ts`: 8 Fälle zu Austausch, Fehler, Resten, offenen
  Sitzungen, Rechten. Vorher nicht rot gesehen: mit dem neuen Modul geschrieben; das alte Verhalten
  belegt die Zeile oben; nachher grün.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Dump der Basis 743580e6 auf eine Datenbank mit allen neuen
  Migrationen. Vorher DROP TYPE scheitert an abhängiger Funktion (Exit 1); nachher Restore
  abgenommen, Stand der Basis wiederhergestellt.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): --target-url auf die gefüllte Produktivdatenbank bei
  laufenden Diensten. Vorher Datenbank wurde unter App und Worker ausgetauscht, ohne Startsperre;
  nachher abgewiesen, nichts verändert.
- `apps/web/src/server/backup/__tests__/restore-integrity.test.ts`: gefüllt: nur --production-target
  ersetzt sie; leer: läuft. Vorher rot; nachher grün.
- `packages/db/src/__tests__/restore-target.test.ts`: Restore: dieselbe Datenbank erkennen. Vorher
  Funktion fehlte; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Austausch statt DROP/CREATE: Der bisherige Stand bleibt bis zum ausdrücklichen
Löschen erhalten. Bis dahin liegen beide Datenbanken im Postgres-Volume (Platz und Löschung stehen
in disaster-recovery.md).

**Rest:** Dumps von vor S-01 (20261006160000) weist die Abnahme weiter ab, mit Anleitung: altes
Release, dann Update. Eine Prüfung des freien Speicherplatzes gibt es nicht, nur den Hinweis in der
Anleitung.

### H10

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Beträge standen in type="number"-Feldern. Der Browser liest den Punkt dort als
Dezimaltrenner und liefert „2.500,00“ als 500, 2,5 oder leer; der Server nahm die fertige Zahl
ungeprüft an.

**Änderung:** Behebung am Browser und auf dem Server bestätigt. Nachgebessert: Ein leerer
Stundensatz wird abgewiesen statt mit 120 Euro zu rechnen. Eigene Mandantenfelder senden nur
berührte Zahlen, damit ältere Werte mit mehr Nachkommastellen beim Speichern nicht gerundet werden.
Einreichung, Historie und Cockpit zeigen Zahlen mit Dezimalkomma und allen erlaubten
Nachkommastellen. Der Gebührenrechner nennt den Rahmen als „16,5–41“.

**Nachweis:**

- `apps/e2e/tests/ui/betragsfelder.spec.ts`: neun Formulare getippt, dazu
  invoice-form-layout.spec.ts; chromium-utc und firefox-berlin. Vorher Gegenprobe in eigener Kopie:
  Betragsfeld wieder type=number, filler 7, invoices betraege 10, plan-totals 11 Fälle rot; nachher
  grün: 40 von 40, nach den Nachbesserungen.
- `apps/web/src/app/staff/(protected)/clients/[id]/billing/__tests__/actions.test.ts`: leer,
  Leerzeichen und null ergeben „Stundensatz: Pflichtfeld.“ (INV-VAT-TOTALS-001). Vorher rot: 3
  Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/custom-fields-form.test.tsx`:
  sendet nur berührte Zahlen, erneut nach Zurücksetzen und nach einer Abweisung. Vorher rot: 4
  Fälle; nachher grün.
- `apps/web/src/components/__tests__/form-revision-history.test.tsx`: Zahl und Betrag in der
  Historie. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/forms/submissions/[id]/__tests__/page-access.test.tsx`: Zahl
  und Betrag in der Einreichung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-custom-values.test.tsx`: sechs
  Nachkommastellen im Cockpit. Vorher rot: 1 Fall (Rücknahme in eigener Kopie); nachher grün.
- `apps/web/src/app/staff/(protected)/stbvv/__tests__/calculator-form.test.tsx`: Rahmen mit
  Dezimalkomma (STBVV-CALCULATION-001). Vorher rot: 1 Fall; nachher grün.

Regeln: `INV-VAT-TOTALS-001`, `STBVV-CALCULATION-001`, `BWA-PROJECTION-001`,
`FORM-SCHEMA-SNAPSHOT-001`.

**Festlegung:** Ein neuer Einzelpreis ist leer (Platzhalter 0,00) statt 0, damit keine Position zu 0
Euro versehentlich entsteht. „1.500“ ist überall 1500; „1500.50“ bleibt lesbar, „1,234.56“ und
„1,234“ werden abgewiesen. Fehlt der Stundensatz im Aufruf ganz, gilt weiter 120 Euro; ein leeres
Feld ist ein Fehler.

**Rest:** Bescheiderfassung, Planungsassistent, Wesentlichkeitsgrenze, Durchführung und
Kontrollaufgabe im Portal sind im Komponententest belegt, nicht im Browser. Chromium lief in der
lokal vorhandenen Version, nicht in der von Playwright verlangten.

### H11

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** createFeeInvoice schrieb den Bearbeitungsvermerk samt Kalkulations-ID in notes. Dieses
Feld wird auf PDF und XML gedruckt und ist nach der Anlage nicht mehr bearbeitbar.

**Änderung:** notes bleibt bei der Übernahme leer; den Prüfvermerk zeigt nur die Detailseite des
Entwurfs. Das Übernahmeformular fragt den Leistungszeitraum ab. Auslagen tragen die deutsche
Bezeichnung statt Code und interner Begründung. Offene Bestandsentwürfe mit genau dem früher
erzeugten Text bereinigt Migration 109002.

**Nachweis:**

- `apps/web/src/server/stbvv/__tests__/entwurf-beleg.test.ts`: PDF-Text und XML ohne Prüfvermerk,
  Kennung und interne Begründung; Leistungszeitraum in Rechnung, PDF und XML. Vorher rot: 4 von 4
  Fällen, der Vermerk stand in PDF und ram:IncludedNote; nachher grün.
- `apps/web/src/server/stbvv/__tests__/entwurf-bestand-db.test.ts`: offene Entwürfe bereinigt, SENT
  und CANCELLED unverändert. Vorher rot: Gegenprobe ohne Migration 4 von 6 Fällen; nachher grün.
- `apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx`: Detailseite zeigt den
  Prüfvermerk für den Entwurf. Vorher rot: 4 Fälle zur Anzeige von Vermerken; nachher grün.
- `apps/web/src/server/stbvv/__tests__/entwurf-beleg.test.ts`: Gegenprobe in eigener Kopie mit
  zurückgenommener Behebung: Vermerk in notes, Leistungszeitraum. Vorher rot: je 1 Fall; nachher
  grün.

Regeln: `STBVV-CALCULATION-001`.

**Rest:** create-draft.test.ts schrieb den alten Vermerk als Bestandsabbild ohne Begründung fest;
Erwartung auf den neuen Wortlaut geändert. Durchlauf an p_rechnung-pruefung mit den echten Actions:
Kalkulation speichern, übernehmen, versenden, bezahlen, stornieren, kopieren; PDF-Text und XML
beider Belege gelesen. Kein Vermerk, keine Kennung, keine interne Begründung; Leistungszeitraum in
beiden.

### H12

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Summenblock der PDF druckte nur den Steuersatz; Befreiungsgrund, reverseCharge und
USt-IdNr. des Empfängers gingen nur an die XML.

**Änderung:** Der Grund kommt für PDF und XML aus derselben Funktion (vatGroupReason) und steht
unter den Summen der 0-%-Gruppe. Die USt-IdNr. des Empfängers steht bei den Rechnungsangaben. Die
Beispielrechnungen haben neutrale Betreffe, damit sie einen fehlenden Hinweis nicht verdecken.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: Reverse Charge und
  Befreiungsgrund mit neutralem Betreff, PDF-Text gegen XML; ohne 0-%-Umsatz kein Grund. Vorher rot:
  12 von 14 Fällen der Datei auf dem alten Stand; nachher grün.
- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: Gegenprobe in eigener Kopie
  mit zurückgenommener Behebung: Grund und USt-IdNr. des Empfängers. Vorher rot: 2 Fälle und 1 Fall;
  nachher grün.

Regeln: `INV-VAT-TOTALS-001`, `INV-ARCHIVE-EINVOICE-001`.

**Rest:** KoSIT-Validator 1.6.2 (XRechnung-Konfiguration 2026-01-31) und veraPDF 1.30.4 sind jetzt
gelaufen, siehe gelaufen.

### H13

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Mit signerContactId läuft signPoaAction als CLIENT_CONTACT; POA_SIGNED fehlte in der
Positivliste von app.upsert_client_contact_notification, die Ablehnung rollte die Unterschrift
zurück.

**Änderung:** Positivliste um POA_SIGNED/power_of_attorney ergänzt, gebunden an die eigene
unterschriebene Vollmacht (signer_contact_id) und die Person, die sie angelegt hat. Ein nach dem
Versand deaktivierter Portalzugang verhindert die Unterschrift nicht mehr. Prüfung: Signatur mit
Ansprechpartner über die echten Actions gegen PostgreSQL bis SIGNED ausgeführt; auf dem alten Schema
scheitern dieselben Fälle.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: Vollmacht mit
  Ansprechpartner (Markdown und PDF) bis SIGNED; vertraulicher Mandant; ohne Ansprechpartner;
  deaktivierter Zugang; ausgeschiedene anlegende Person; Widerruf; Hinweis nur zur eigenen
  Vollmacht. Vorher rot: 42501 Nicht freigegebene Portal-Notification
  (POA_SIGNED:power_of_attorney); 42501 Aktiver Portal-Kontakt nicht gefunden (7 von damals 8 Fällen
  rot; die Fälle vertraulicher Mandant und ausgeschiedene Person kamen nach der Behebung dazu);
  nachher grün.

Regeln: `POA-SIGNING-CONFIRMATION-001`, `POA-LIFECYCLE-001`, `ACCESS-NOTIFICATION-RECIPIENT-001`.

**Festlegung:** Deaktivierter Ansprechpartner darf eine bereits versandte Vollmacht weiter
unterschreiben (Link, Code und Versandfassung gelten; Widerruf ist der eigene Schritt). Als
ungeprüfter Entwurf und Prüffrage in der Regel vermerkt.

**Rest:** POA_SIGNED geht nur an die anlegende Person. Ist sie ausgeschieden oder ohne Zugriff,
sieht niemand den Hinweis; als Prüffrage in POA-LIFECYCLE-001 vermerkt.

### H14

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Anwendung setzte expiresAt mit ihrer eigenen Uhr auf plus 24 Stunden; der Trigger
erlaubt höchstens 24 Stunden ab Transaktionsbeginn, der immer etwas früher liegt. Zweite Ursache:
CHECK und Trigger verlangten storage_version_id, die der nicht versionierte Bucket general nie
liefert.

**Änderung:** Erstbehebung (Frist setzt die Datenbank) bestätigt. Danach scheiterte im Browser
weiter jede saubere Anlage mit 23514: Die Datenbank verlangte eine Objektversion, der ausgelieferte
Bucket general ist nicht versioniert. Migration 20261222103003 macht die Version bei Staging-Anlagen
optional (nie leer), der Speicher-Recovery und die Orphan-Bereinigung kommen mit der Null-Version
zurecht. Verlassene Entwürfe sperren den Versand nicht mehr, Ablehnungsgründe stehen am Dateifeld,
eine Seite mit verlorenem Entwurf lädt neu hoch.

**Nachweis:**

- `apps/e2e/tests/18-portal-inbox.spec.ts`: Anlagen kommen mit neuem Anliegen und Antwort an und
  lassen sich übernehmen. Vorher Bedienprobe rot: 23514 portal_inbox_attachment_scan_check; nachher
  grün im Browser gegen eigene Datenbank, SeaweedFS und ClamAV.
- apps/web/src/server/inbox/**tests**/portal-flow-db.test.ts und accept-attachment-db.test.ts: alle
  Fälle mit Speicher ohne Objektversion. Vorher 6 rot (23514); nachher grün; portal-flow-db
  zusätzlich 30 Läufe hintereinander grün.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts`: ersetzt bei drei offenen Entwürfen
  den ältesten verlassenen. Vorher rot; nachher grün.
- `apps/e2e/tests/inbox-composer-state.spec.ts`: Datei und Grund (3 Fälle), erneute Übertragung nach
  verlorenem Entwurf (2 Fälle). Vorher rot; nachher 10/10 grün.
- `apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts`: (8) Null-Version im nicht
  versionierten Bucket. Vorher rot; nachher 8/8 grün.
- `packages/storage/src/__tests__/object-version.test.ts`: 3 Fälle zur Null-Version. Vorher rot;
  nachher 113/113 im Paket grün.

Regeln: `PORTAL-INBOX-SUBMISSION-001`, `DSGVO-OPERATIONAL-RETENTION-001`.

**Festlegung:** Version optional statt Versionierung des Buckets: Löschungen ohne Version
(Formulare, Umklassifizierung, DSGVO-Export) ließen dort sonst Bytes hinter Delete-Markern zurück.

**Rest:** Die erneute Übertragung nach verlorenem Entwurf ist mit echtem Formular und ersetztem
Server sowie über den Fehlercode der echten Action belegt, nicht in einem durchgehenden Lauf.

### H15

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** addPortalInboxMessageTx sperrte den Verlauf mit SELECT … FOR UPDATE. Unter RLS liefert
das nur Zeilen, die auch eine UPDATE-Policy zulässt; Portal-Kontakte haben keine, also fand jede
Antwort „keinen Verlauf“.

**Änderung:** Keine Nachbesserung am Kern. Antwort im bestehenden Verlauf im Browser gesendet und in
der Kanzlei gelesen.

**Nachweis:**

- `apps/e2e/tests/18-portal-inbox.spec.ts`: Portalantwort im bestehenden Verlauf. Vorher Altstand:
  „Verlauf nicht gefunden.“ (DB-Suite); nachher grün im Browser.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts`: antwortet im bestehenden Verlauf,
  wartet auf laufende Kanzleiaktion. Vorher Altstand rot; nachher grün.

Regeln: `PORTAL-INBOX-SUBMISSION-001`, `ACCESS-TENANT-RLS-001`.

**Festlegung:** Sperrfunktion statt UPDATE-Policy, damit Kontakte keine Thread-Zeilen ändern dürfen.

### H16

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Prüfseite und Restore-Drill rechneten Kette, Siegel und alle RFC-3161-Anker in einer
einzigen Transaktion mit festem Zeitlimit nach; die Zahl der Anker wächst laufend.

**Änderung:** Neue Vollprüfung in Abschnitten (verifyChainInSegments/verifyChainStepwise) ab Genesis
mit je einer kurzen Transaktion, ohne gespeicherten Prüfstand; Ergebnis feldgleich zu verifyChain,
zusätzlich Befund bei verschwundener Kettenspitze. Prüfseite zeigt Zwischenstände und nennt erst am
Ende ein Ergebnis; gleichzeitige Aufrufe teilen den laufenden Durchgang. Drill nutzt dieselbe
Prüfung. Gegenprüfung: Produktionsbuild mit 2.500 echten Zeitankern im Browser geöffnet: Der
Fortschritt läuft durch, nach rund 30 s erscheint das Ergebnis (früheres Limit 15 s); alle
Inline-Skripte tragen die passende Nonce. Zwei gleichzeitige Aufrufe teilen den Durchgang, ein
Neuladen setzt am laufenden Durchgang an, eine geänderte Zeile erscheint als „Abweichung
festgestellt“. Der Restore-Drill lief mit echter Sicherung (pg_dump, pg_restore, Drill-Rolle) über
13.000 echte Zeitanker 248 s bei 120 s Limit je Transaktion durch; eine manipulierte Zeile und ein
ungültiger Anker in zwei weiteren Kanzleien wurden je Kanzlei gemeldet, die Wegwerf-Datenbank war
danach entfernt. Nachgebessert: Brach ein Abschnitt ab, bekam ein zweiter wartender Aufruf keinen
Fehler und zeigte endlos „Prüfung läuft“; der Fehler gilt jetzt für alle Wartenden. Ein
irreführender Kommentar zum Verbindungsabbruch ist berichtigt.

**Nachweis:**

- `apps/web/src/app/audit-verify/[token]/__tests__/page-db.test.tsx`: 160 Anker à 100 ms;
  Gegenproben untergeschobener Anker und falscher Zeilenhash. Vorher rot: The timeout for this
  transaction was 15000 ms, however 16943 ms passed; nachher grün.
- `apps/worker/src/jobs/__tests__/backup-drill-verify-db.test.ts`: 160 Anker à 25 ms bei 3 s Limit;
  Gegenprobe fremdes Token. Vorher rot: The timeout for this transaction was 3000 ms, however 4808
  ms passed; nachher grün.
- `packages/evidence/src/__tests__/verify-checkpoint-db.test.ts`: Abschnittsprüfung gleich
  verifyChain, auch bei manipulierten Daten. Vorher neu mit der Umsetzung, kein eigener roter Lauf;
  nachher grün.
- `apps/web/src/server/audit-access/__tests__/full-verify.test.ts`: geteilter Durchgang, keine
  Wiederverwendung, Neubeginn nach Fehler. Vorher neu mit der Umsetzung, kein eigener roter Lauf;
  nachher grün.
- `apps/web/src/server/audit-access/__tests__/full-verify.test.ts`: meldet den Fehler auch einem
  Aufruf, der erst danach weiterprüft. Vorher rot: promise resolved "undefined" instead of
  rejecting; nachher grün.

Regeln: `AUDIT-VERIFY-ALERT-001`, `BACKUP-DRILL-INTEGRITY-001`, `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Prüfumfang ist der beim Start festgehaltene Stand; später geschriebene Einträge
gehören nicht zum Lauf. Nach dem Schließen der Seite läuft ein begonnener Durchgang zu Ende, weil
Next weiterrendert; je Kanzlei läuft höchstens einer.

### H17

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Editor las Markdown über marked in ein Schema ohne Tabellen und Aufgaben; was dort
keinen Knoten hatte, fehlte beim nächsten Schreiben. Anzeige und Editor hatten zudem zwei
verschiedene Parser.

**Änderung:** Anzeige und Editor lesen denselben Markdown-Baum. Der Editor kennt jetzt Tabellen mit
Ausrichtung und Aufgabenlisten samt Werkzeugleiste und schreibt Markdown mit einem eigenen
Übersetzer. Beim Öffnen und beim Ansichtswechsel prüft keepsArticle den Rundlauf; ginge etwas
verloren, bleibt nur die Quelltextansicht mit Hinweis. Klicken und Ansichtswechsel ohne Änderung
schreiben nichts. Nachgebessert: Ein Listentext mit Strich und Unterliste wird nicht mehr als
Tabelle gelesen; im Quelltext trifft das Einfügen auch bei gespeicherten Windows-Zeilenenden die
Schreibmarke; der Platzhalter zeigt Zeilenumbrüche statt „\n“.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-editor-roundtrip.test.tsx`: 13
  Fälle am echten Formular (jsdom, Tiptap): Tippen, Klicken, Ansichtswechsel, Tabellen, Aufgaben,
  Einfügen. Vorher rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen): 12 von 13 mit
  Editor und Anzeige aus HEAD; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-editor-roundtrip.test.tsx`: fügt
  im Quelltext an der Schreibmarke ein, auch bei gespeicherten Windows-Zeilenenden. Vorher rot:
  Einfügung an falscher Stelle, Text abgeschnitten; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-document.test.ts`: macht aus einem
  Listentext mit Strich und der Unterliste darunter keine Tabelle. Vorher rot: <ul><li><table>…;
  nachher grün.
- `apps/e2e/tests/knowledge-article-editor.spec.ts`: 3 Fälle im Chromium (Tastatur, Tabelle,
  Aufgaben). Vorher nicht gegen den Altstand gelaufen; nachher grün.

**Festlegung:** Gemeinsamer Parser statt einer weiteren Editor-Erweiterung: keine neue Abhängigkeit,
und die Verlustprüfung vergleicht genau das, was die Anzeige zeigt.

**Rest:** Bereits verlorene Tabellen und Haken stellt nichts wieder her.

### M1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Widget las das Audit-Log der ganzen Kanzlei und löste Kontaktnamen auf, ohne Rolle
oder Mandantenzugriff zu prüfen.

**Änderung:** server/audit/client-scope.ts leitet den Mandanten je Ereignis ab (Kontakt als Akteur,
Ressource, clientId im protokollierten Stand). Ohne Leitungsrolle erscheinen nur Ereignisse
zugänglicher Mandanten und solche ohne Mandantenbezug; nicht zuordenbare entfallen. Namen werden
erst danach aufgelöst.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/dashboard/__tests__/recent-activity-db.test.ts`: Ereignisse
  und Kontaktname eines gesperrten Mandanten fehlen für Mitarbeitende, die Leitung sieht sie. Vorher
  rot: Ereignis und Name sichtbar; nachher grün.
- `apps/web/src/__tests__/audit-client-scope-coverage.test.ts`: jede protokollierte Ressourcenart
  ist zugeordnet. Vorher rot: nicht zugeordnete Arten; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`.

**Festlegung:** Das Widget bleibt für alle und zeigt nur zugängliche Ereignisse (Festlegung im
Paket).

### M2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Detailseite kürzte bei Vertraulichkeit nur Sachverhalt, Markierungen und
Ergebnisse, nicht Titel und Aktenregal. Delegationsnotizen speicherten Begriff, Normanker und Zitat,
und keine Dokument-Policy kannte die Vertraulichkeit der Analyse.

**Änderung:** Unbeteiligte erhalten auf der Detailseite notFound(). Zugewiesene sehen ihre
Textstelle unter „Vertrauliche Subsumtion“, ohne Aktenregal. Eine einschränkende RLS-Policy auf
document verbirgt Aktenregal-Dokumente vertraulicher Analysen vor allen außer Admin, Partner und den
am Mandanten Zuständigen, damit auch in Dokumentenliste, Titelsuche und Download. Wiedervorlagen
vertraulicher Analysen nennen weder Begriff noch Fundstelle; beim Kennzeichnen und einmalig per
Migration wird der Bestand bereinigt. Die Zeitleiste verlinkt für Unbeteiligte nicht mehr.
Nachgebessert: Wer nur an der Wiedervorlage zuständig ist (Umverteilung am Ticket), sieht die
zugehörige Textstelle ebenfalls; vorher endete der Verweis aus der eigenen Aufgabe bei „nicht
gefunden“. Rechercheaufträge nach außen gibt weiterhin nur die Zuweisung an der Markierung frei.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx`:
  Unbeteiligte, Zugewiesene, nur an der Wiedervorlage Zuständige, volle Stufe, Delegation,
  Bereinigung. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 4 von 6 Fällen rot; ohne
  Policy in eigener DB 2 Fälle rot; nachher grün (eigener Lauf).
- `packages/db/src/__tests__/risk-confidential-documents.test.ts`: verbirgt sie vor allen übrigen
  Kanzleipersonen; lässt sie Unbeteiligte weder ändern noch anlegen. Vorher Policy in eigener DB
  entfernt: zusammen mit der Titelsuche 4 von 10 Fällen rot; nachher grün (eigener Lauf).
- `packages/db/src/__tests__/document-title-search-candidates.test.ts`: Titelsuche und Policyliste
  mit der neuen Policy. Vorher Policy in eigener DB entfernt: zusammen mit
  risk-confidential-documents 4 von 10 Fällen rot; nachher grün (eigener Lauf).
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx`:
  ohne Aktenregal kein Reiter, alter Link führt zur Subsumtion. Vorher neu ergänzt, kein eigener
  Rot-Lauf festgehalten; nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/delegate-notes.test.ts`: vertrauliche Analyse ohne Begriff,
  Normanker und Zitat. Vorher neu ergänzt, kein eigener Rot-Lauf festgehalten; nachher grün (eigener
  Lauf).

Regeln: RISK-CONFIDENTIAL-ANALYSIS-001 (neu, ungeprüfter Entwurf), `RISK-ARCHIVE-SNAPSHOT-001`,
`ACCESS-TENANT-RLS-001`.

**Festlegung:** Laut Festlegung. Die allgemeine Dokumentenliste blendet die Dokumente aus, statt sie
neutral zu benennen, weil auch Inhalt und Download geschützt sein müssen. Zwei Tests schrieben das
alte Verhalten fest und wurden angepasst: timeline-vertraulich (echter Titel für Zugewiesene) und
die Policyliste in document-title-search-candidates.

**Rest:** Das Ausgangsdokument, aus dem der Sachverhalt übernommen wurde, bleibt in der
Mandantenakte sichtbar. Die Benachrichtigung an die zugewiesene Person nennt den Begriff ihrer
Markierung. Selbst eingegebene Zusätze werden nicht geprüft; das Formular weist auf den Leserkreis
hin. Hebt jemand die Vertraulichkeit auf, werden bereinigte Wiedervorlagen nicht wiederhergestellt.
Verweise in Wiedervorlagen bleiben stehen und führen Unbeteiligte zu „nicht gefunden“.

### M3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Einstellungsseite reichte das Ergebnis von readSmtpConfig samt entschlüsseltem
Passwort als Prop an eine Client Component.

**Änderung:** readSmtpFormConfig liefert für das Formular alle Felder ohne Passwort und nur dessen
Zustand (NONE, STORED, UNREADABLE). Die Integrationsseite zeigte von AUTH_SECRET Anfang und Ende;
sie nennt jetzt nur „gesetzt“.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: gibt der
  Seite nur den Zustand des Passworts mit, nie den Wert. Vorher rot: Seitendaten enthielten das
  Klartextpasswort; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/page-signal-embedding.test.tsx`:
  zeigt von AUTH_SECRET nur, dass es gesetzt ist. Vorher rot: „Synt…9Z“ statt „gesetzt“ (gegen die
  alte Seite); nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: gibt der
  Seite nur den Zustand des Passworts mit, nie den Wert; mit Code vom Basisstand (Containerkopie).
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/page-signal-embedding.test.tsx`:
  zeigt von AUTH_SECRET nur, dass es gesetzt ist; mit Seite vom Basisstand (Containerkopie). Vorher
  rot; nachher grün.

Regeln: `AUDIT-HASH-CHAIN-001`, `ACCESS-TENANT-RLS-001`.

**Rest:** Bereits ausgelieferte Seitenantworten sind nicht zurückholbar; ob betroffene
SMTP-Passwörter gewechselt werden, entscheidet der Betrieb.

### M4

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Nur das Anlegen prüfte den Funktionsschalter; keine Aktion prüfte, wer den Plan
angelegt hat.

**Änderung:** Anlegen, Ändern, Löschen und beide Planseiten prüfen die Schalter für Auswertungen und
Planung und das Schreiblimit. Pläne der Kanzlei weist der Server beim Ändern und Löschen ab; die
Seite zeigt sie als reine Ansicht. Nachgebessert: Zwei neue Portaltexte nannten „Kanzlei“ statt des
Namens der Instanz (E21).

**Nachweis:**

- `apps/web/src/app/portal/(protected)/bwa/plan/__tests__/actions.test.ts`: Schalter, Schreiblimit
  und Kanzleiplan je Aktion. Vorher rot: 8 Fälle, „expected { ok: true } to match object { ok:
  false, …“; nachher grün.
- `apps/web/src/app/portal/(protected)/bwa/plan/__tests__/page.test.tsx`: Seiten bei abgeschalteter
  Funktion, Kanzleiplan ohne Formular. Vorher rot: 4 Fälle; nachher grün.
- `apps/web/src/server/bwa/__tests__/plans.test.ts`: Kanzleiplan im Dienst schreibgeschützt. Vorher
  rot: 2 Fälle; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): Kanzleiplan
  öffnen, speichern und löschen; beide Schalter aus. Vorher rot in der Gegenprobe (Behebung in
  eigener Kopie zurückgenommen): Schalter 6, Kanzleiplan 6 Fälle; nachher Kanzleiplan nur zur
  Ansicht; Speichern und Löschen abgewiesen; Seiten leiten bei ausgeschalteter Auswertung um.
- bwa/plan/**tests**/page.test.tsx, bwa/plan/**tests**/actions.test.ts,
  server/bwa/**tests**/plans.test.ts: Texte nennen die Instanz statt „Kanzlei“. Vorher rot: 5 Fälle;
  nachher grün: 29.

Regeln: `BWA-PROJECTION-001`.

**Festlegung:** Kanzleipläne sind für Mandanten immer schreibgeschützt.

### M5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** nginx erbt proxy_set_header der server-Ebene nur, wenn ein location-Block selbst keinen
setzt; /api/ setzte Upgrade und Connection.

**Änderung:** Die beiden Zeilen in /api/ sind entfernt, ein Kommentar erklärt die Regel. Der Block
/_next/static/ (Cache-Control doppelt, wirkungsloses proxy_cache_valid) ist gestrichen. README und
Tagesbetrieb nennen Betreibern mit kopierter Vorlage die nötige Änderung.

**Nachweis:**

- `scripts/tests/nginx-template.test.mjs`: location /api/ mit echtem nginx und Echo-Backend. Vorher
  rot: Host taxtronik_app, 203.0.113.99 und angreifer.example durchgereicht; nachher grün.
- `scripts/tests/nginx-template.test.mjs`: Cache-Control der App kommt genau einmal an. Vorher rot:
  doppelt; nachher grün.
- `scripts/tests/nginx-template.test.mjs`: echter nginx mit Vorlage der Basis (Gegenprobe). Vorher 3
  von 10 rot, darunter location /api/; nachher 10 von 10 grün.

**Rest:** Bestehende Installationen mit kopierter Vorlage muss der Betreiber selbst anpassen.

### M6

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Muster verlangte uses: am Zeilenanfang und übersah die Listenform; eine leere
Trefferliste galt als Erfolg.

**Änderung:** Keine weitere Änderung.

**Nachweis:**

- Kopie der Workflows mit `- uses: actions/checkout@v4` und `- uses: fremd/action@main`:
  check-ci-actions-pinned.sh. Vorher alter Guard: OK, rc=0; nachher neuer Guard: nennt beide Zeilen,
  rc=1.
- `scripts/tests/check-ci-pins.test.mjs`: alle Schreibweisen, Abgleich mit dem YAML-Parser. Vorher ;
  nachher grün; 75 Actions, 7 Images.

**Festlegung:** Der Guard läuft samt Gegenproben als pnpm guard:selbsttest im Quality-Job.

### M7

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Anonymisierer verglich bekannte Namen nur zeichengenau, kannte wenige
Zahlenformate, und research.ts übergab nur Mandant und aktive Kontakte. Die erste Behebung deckte
weitere übliche Schreibweisen nicht ab.

**Änderung:** Der Text wird vor dem Abgleich vereinheitlicht (NFC, Leerraum, unsichtbare Zeichen).
Bekannte Personen werden auch gebeugt, als „Nachname, Vorname“ und mit einzelnen Namensteilen
ersetzt. Ergänzt sind Steuernummern in allen gängigen Schreibweisen, IdNr, Telefonnummern,
ISO-Datum, Beträge ohne Tausenderpunkt oder mit vorangestellter Währung und klein geschriebene IBAN.
research.ts übergibt zusätzlich frühere Kontakte, Steuerverbindungen, GwG-Vertretung und
Berechtigte, Unterzeichnende von Vollmachten und Rechnungs-E-Mail. Nachgebessert: getrennte Wörter
am Zeilenende, Doppelnamen, ä/ae und ß/ss, zweibuchstabige Namen nach Anrede, Rechtsformen,
Straßenkurzformen, Registernummern (auch aus der GwG-Prüfung), IBAN und Telefon mit Bindestrichen,
weitere Steuernummern-, Betrags- und Datumsformen, Telefon- und Identifikationsnummern mit
vorangestellter Bezeichnung. Platzhalterwerte wie „-“ oder „unbekannt“ erzeugen kein Muster mehr.
Textausschnitte enden nicht mehr mitten in Namen oder Nummern. Die Muster laufen ohne quadratische
Laufzeit.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/anonymize.test.ts`: gängige Schreibweisen bekannter Daten
  (Tabellentest). Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 105 von 128 Fällen
  rot. Mit der ersten Behebung waren 43 Fälle rot; 6 später ergänzte Fälle (Bezeichnung vor Telefon
  und IdNr, kleine IBAN) ebenfalls zuerst rot. Jetzt 136 Fälle; nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/research-stammdaten-db.test.ts`: ersetzt frühere Kontakte,
  Vertretung, Berechtigte, Unterzeichnende und Steuernummern. Vorher Gegenprobe in eigener Kopie mit
  Stand vor dem Paket: „Frau Altmann schied aus…“ stand im Klartext in der Vorschau; nachher grün
  (eigener Lauf).
- `apps/web/src/server/risk/__tests__/research-vertraulich.test.ts`: Ausschnitt endet an der
  Wortgrenze, nicht im Namen oder in der Nummer. Vorher rot vor der Nachbesserung (1 von 5 Fällen);
  nachher grün (eigener Lauf).

Regeln: `RISK-EXTERNAL-ANONYMIZATION-001`.

**Festlegung:** Teilen mehrere bekannte Personen einen Namensteil, steht dafür ein eigener
Platzhalter [NAME_n], damit die Rückübersetzung nichts Falsches behauptet.

**Rest:** Das Verfahren bleibt unvollständig, die Prüfung der Vorschau ist weiterhin Pflicht. Namen
ohne Stammdatensatz erkennt es nicht. Im Klartext bleiben bewusst Zahlen ohne Bezeichnung, die auch
Belegnummern oder Mengen sein können (z. B. 12.345.678.901, 9876543, 20260401), und Monat mit Jahr
(April 2026). Die Regel nennt die Grenzen der Mustererkennung allgemein.

### M8

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Feldliste der Anonymisierung enthielt die Recherchetabellen und den Analysetitel
nicht; der Archivschutz der Datenbank hätte das Leeren des Titels zudem abgelehnt.

**Änderung:** Titel, Prompt, Payload und Ersetzungstabelle der Rechercheaufträge sowie Titel und
Text der Ergebnisse werden geleert oder durch „Anonymisiert“ ersetzt, ebenso Analysetitel,
Kontrollhinweis, Bezeichnung und der frei vergebene Begriff eigener Markierungen. Die DB-Ausnahme
erlaubt nach Fristablauf genau dieses Zielbild; Datensätze, Katalogbegriffe und Archivverweise
bleiben. Neue Zähler im Audit.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest. Vorher rot:
  Name nach bestätigter Anonymisierung noch in risk_analysis, risk_marking, risk_research_request,
  risk_research_result; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  lässt Datensätze, Nachweisfelder und die Bedeutung einer Einwilligung stehen. Vorher rot: title
  erwartet null, erhalten der alte Titel; nachher grün.
- `packages/db/src/__tests__/risk-archive-consistency.test.ts`: lässt nach Fristablauf nur das
  Leeren von Titel und Markierungsfreitext zu. Vorher nach der Behebung ergänzt; belegt die Grenzen
  der DB-Ausnahme; nachher grün.

Regeln: `DSGVO-MANDATE-ANONYMIZATION-001`, `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Felder leeren bzw. neutralisieren, Datensätze bleiben erhalten.

### M9

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Sammelformulare schreiben alle Felder zugleich und verglichen nicht mit dem Stand, aus
dem sie vorbelegt wurden; eine nicht gesetzte Checkbox galt als Ausschalten.

**Änderung:** Die Formulare senden den geladenen Stand mit, die Action vergleicht ihn unter
Zeilensperre und lehnt bei Abweichung ab. Gilt für Verwaltungsdaten, GwG-Stammdaten und
Zuständigkeiten des Mandanten sowie für Modul- und Portal-Schalter. Nachgebessert: Auch das
Bearbeiten eines Ansprechpartners und das Cockpit-Layout ersetzen alle Werte zugleich und
vergleichen jetzt den geladenen Stand unter Sperre.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx`:
  veraltetes und gleichzeitig abgesendetes Formular lässt Vertraulichkeit, Notiz und Zuständigkeiten
  stehen. Vorher rot: 5 von 5; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/schalter-veraltet-db.test.tsx`:
  veraltete Modul- und Portal-Formulare. Vorher rot: 3 von 3 (Prüfung im Code entfernt); nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: länger
  offene Zeile stellt die frühere E-Mail nicht wieder her. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`:
  Assistent fragt nach, wenn die vorbelegten Angaben inzwischen geändert wurden. Vorher rot; nachher
  grün.
- `apps/web/src/components/__tests__/client-contacts-panel.test.tsx`: Bearbeiten sendet den Stand
  der Vorbelegung mit. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/schalter-veraltet-db.test.tsx`:
  ersetzt ein inzwischen geändertes Cockpit-Layout nicht. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/client-layout-form.test.tsx`: sendet
  mit jeder Änderung den zuletzt gespeicherten Stand. Vorher rot; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`, `ACCESS-TENANT-RLS-001`.

### M10

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Ohne Einspruchsfrist und ohne internen Risikotermin gab es für einen Bescheid keine
Quelle im Kontrollbuch und keine Erinnerung.

**Änderung:** Neue Quelle „Fristlage ungeklärt“ ohne Datum: im Kontrollbuch als Gruppe „Ohne
Fristdatum“ ganz oben und unabhängig vom Zeitraum, im CSV, im Tagesabschluss (Snapshot-Version 2,
Eskalationsnotiz Pflicht) und als tägliche Erinnerung. Es wird kein Datum geschätzt. Bei der Prüfung
ergänzt: Das Formular nennt vor dem Speichern die Folge eines nur angegebenen Datums; Regel und
Anwenderdoku beschreiben, wie der Eintrag tatsächlich endet (dokumentiertes Einspruchsverfahren und
Bestandskraft).

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  führt den Bescheid mit nur angegebenem Aufgabetag als ungeklärte Fristlage. Vorher rot: Quelle
  entfernt 3 Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  beendet die ungeklärte Fristlage erst mit vollständiger Disposition. Vorher rot: Quelle entfernt 3
  Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  nennt vor dem Speichern die Folge eines nur angegebenen Datums. Vorher rot: Hinweis fehlte;
  nachher grün.
- `packages/db/src/__tests__/deadline-daily-review.test.ts`: zählt ungeklärte Fristlagen als offen
  und verlangt dafür die Notiz (dazu vier Fälle zu Version, Datum und Quelle). Vorher rot: Quelle
  entfernt 3 Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: erinnert täglich an einen
  offenen Bescheid ohne Fristdatum. Vorher rot: Quelle entfernt 3 Fälle, Worker 1 Fall, alte
  Datenbankfunktion 6 Fälle; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Postbescheid mit Vorgabe
  „nur angegeben“ erfasst: im Kontrollbuch unter „Ohne Fristdatum“, im CSV und im Tagesabschluss
  (Snapshot 2, ohne Notiz nicht abschließbar). Vorher nicht erneut im Browser am alten Stand
  gelaufen; nachher grün.

Regeln: `TAX-CONTROL-STATUS-001`, `TAX-NOTICE-APPEAL-001`.

**Festlegung:** Umgesetzt: kein neuer Risikotermin, offener Eintrag ohne Fristdatum in Kontrollbuch
und Tageserinnerung.

**Rest:** Offene Entscheidung: Nachweise eines gespeicherten Bescheids lassen sich in der Anwendung
nicht nachtragen. Wird der Aufgabetag später belegt, bleibt der Eintrag offen, bis
Einspruchsverfahren und Bestandskraft dokumentiert sind. TAX-NOTICE-APPEAL-001 sperrt die
Neubewertung ausdrücklich; eine Funktion dafür braucht eine fachliche Entscheidung und wurde nicht
eigenmächtig gebaut. Ob eine Einlegung allein den Eintrag schließen soll, ist ebenfalls offen.

### M11

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Gruppenseite nahm die Fälligkeit des ersten Termins für alle Mandanten; mit
Dauerfrist oder Beratung weichen die Termine ab.

**Änderung:** Jede Zeile nennt die eigene Fälligkeit. Der Kopf nennt ein gemeinsames Datum oder den
Zeitraum der verschiedenen Fälligkeiten. Nachgebessert: Die neue Spalte machte die Tabelle breiter
als schmale Fenster; Status und „Stoppen“ waren abgeschnitten. Die Liste lässt sich jetzt seitlich
verschieben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/group-page.test.tsx`: eigene
  Fälligkeit je Mandant, Zeitraum im Kopf, erledigte Zeilen, leere Gruppe. Vorher rot: 2 failed, 1
  passed; nachher grün.
- `apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/group-page.test.tsx`: lässt eine zu
  breite Liste scrollen. Vorher rot: 1 failed, 3 passed (Seite mit overflow-hidden); nachher grün: 4
  passed.
- Bedienprobe im Chromium gegen den Entwicklungsserver im Container: Fensterbreiten 390, 768, 1024
  und 1280 px. Vorher 390 und 768 px: Status und „Stoppen“ abgeschnitten und nicht erreichbar;
  nachher Liste scrollt; ab 1024 px passt sie ganz.

Regeln: `TAX-CONTROL-STATUS-001`.

### M12

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Materialisierung, Auto-Anforderung und deren Mail prüften nur die Freischaltung, die
n8n-Abfragen gar nichts.

**Änderung:** Neue Termine, Vorwarnungen, Anforderungen und Mails gibt es nur noch für
freigeschaltete Mandanten mit laufendem Mandat. Die n8n-Abfragen liefern für beendete, gesperrte und
anonymisierte Mandanten weder überfällige Anforderungen noch Kontakte. Bestehende Termine bleiben
und werden regulär überfällig; die Terminplanseite weist auf das beendete Mandat hin.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/tax-deadline-materialize-db.test.ts`: laufendes, beendetes,
  gesperrtes und anonymisiertes Mandat; Mandatsende zwischen Anlage und Versand. Vorher rot in der
  Gegenprobe ohne Mandatsfilter: 3 failed, 4 passed; nachher grün.
- `apps/web/src/server/n8n/__tests__/operations-db.test.ts`: beendetes, gesperrtes und
  anonymisiertes Mandat neben laufendem. Vorher rot: 4 failed, 6 passed (drei Fälle M12, einer N6);
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/page.test.tsx`: Hinweis
  bei beendetem Mandat. Vorher rot: 1 failed, 2 passed; nachher grün.
- Probe der Prüfung (nicht im Repo, echte Actions, App-Rolle, gestellte Uhr): Mandatsende über die
  Action, Tageslauf 21.12.2026, n8n-Route im Januar, Kontrollbuch, Umschalten am beendeten Mandat.
  Vorher Ausgangsstand: beendetes Mandat 3→4 Termine und 1→2 Anforderungen, n8n nennt den beendeten
  Mandanten; nachher grün: 3→3 und 1→1, n8n nennt ihn nie, Bestand bleibt im Kontrollbuch.
- Gegenproben in eigener Kopie: Filter im Kern, im Versand, in n8n und auf der Seite je einzeln
  entfernt. Vorher rot: 2, 3, 3 und 1 Fälle; nachher grün mit Korrektur.

Regeln: `CLIENT-MANDATE-LIFECYCLE-001`, `TAX-DEADLINE-AUTOREQUEST-001`.

**Festlegung:** Nach dem Mandatsende entstehen keine neuen Termine, Anforderungen und Erinnerungen.
Bestehende Einträge werden nicht gelöscht. Eine vorgemerkte Mail wartet und geht nach einer
Wiederaufnahme hinaus.

**Rest:** Fachfrage im Regeltext: Sollen Zeiträume vor dem Mandatsende, deren Frist erst danach
abläuft, noch einen Termin erhalten?

### M13

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Übergabe und Tageserinnerung fragten eigene, engere Bedingungen ab, die nur die
Einspruchsfrist kannten, statt der Regeln des Kontrollbuchs.

**Änderung:** Die Übergabe liest offene Bescheidfristen jetzt über das Kontrollbuch
(Einspruchsfrist, Klagefrist, interner Prüftermin, ungeklärte Fristlage) und nimmt laufende
Einspruchs- und Klageverfahren auf; Seite, Prüfstand, Protokoll und Manifest nennen sie. Der Worker
erinnert 14, 7 und 1 Tag vor der Klagefrist, solange keine Klage nachgewiesen ist. Prüfstände
erhalten Manifest-Fassung 2; begonnene Ablagen der Fassung 1 behalten ihren Inhalt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  nennt auf Seite, im Prüfstand und im Protokoll jede offene Bescheidfrist. Vorher rot: Übergabe 1
  Fall, Worker 1 Fall; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: erinnert 14, 7 und 1 Tag vor
  der Klagefrist, bis die Klage nachgewiesen ist. Vorher rot: Übergabe 1 Fall, Worker 1 Fall;
  nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Bescheid über die
  Statusauswahl bis „zurückgewiesen“ geführt: Übergabeseite und Kontrollbuch nennen die Klagefrist
  15.01.2027. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`, `TAX-CONTROL-STATUS-001`, `TAX-NOTICE-APPEAL-001`.

**Festlegung:** Umgesetzt: gleiche interne Tageserinnerung wie bei der Einspruchsfrist, im Katalog
als ungeprüfter Entwurf, keine neue Rechtsaussage.

**Rest:** Vor dem Update gespeicherte, nicht abgeschlossene Vorbereitungen mit offenen Bescheiden
müssen neu vorbereitet werden.

### M14

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** updateAppointmentTx schrieb alle Formularfelder ohne Vergleich mit dem angezeigten
Termin.

**Änderung:** Der Dialog sendet updatedAt mit; die Action sperrt den Termin, vergleicht und lehnt
Speichern und Absagen bei Abweichung ab. Es entstehen dann weder Änderung noch Mailauftrag.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/calendar/__tests__/veralteter-dialog-db.test.tsx`:
  Verschiebung durch eine zweite Person bleibt bestehen, keine Mail mit alter Zeit. Vorher rot: 2
  von 2; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `APPT-CLIENT-VISIBILITY-001`.

### M15

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Liste sortierte und blätterte nach der zufälligen UUID; der Cursor aus der URL
wurde nicht geprüft.

**Änderung:** Sortierung nach Rechnungsdatum und ID absteigend. Der Cursor enthält beide Werte und
wird geprüft; ein ungültiger Wert zeigt die erste Seite.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx`: 120 Rechnungen: neueste
  zuerst, Blättern ohne Lücke und Dopplung, ungültige Cursor. Vorher rot: Gegenprobe mit der alten
  Seite 6 von 6 Fällen; nachher grün.
- `apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: alte Sortierung, alter Cursor. Vorher rot: 6 und 5 Fälle;
  nachher grün.

### M16

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** generateZugferdPdf unterschied Typ 384 nicht, und der Storno schrieb den
Rückzahlungsvermerk in das gedruckte Feld notes.

**Änderung:** Die PDF heißt „Korrekturbeleg X zur Rechnung Y“, auch im Dokumenttitel, und enthält
weder Fälligkeit noch Bankverbindung oder Verwendungszweck. Der Rückzahlungsvermerk steht nur noch
auf der Detailseite. Ohne Leistungszeitraum gilt das Rechnungsdatum des Originals statt des
Stornotags. Offene Korrekturentwürfe bereinigt Migration 109002. Nachprüfung: Der
Rückzahlungshinweis blieb stehen, nachdem der Korrekturbeleg als bezahlt markiert war; er entfällt
jetzt auf Beleg und Original. Liste, Detailseite und CSV-Export der Kanzlei nennen für
Korrekturbelege keine Fälligkeit mehr.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: Korrekturbeleg: Titel mit
  Originalnummer, keine Fälligkeit, keine Zahlungsaufforderung. Vorher rot: „Rechnung …“ und
  „Zahlung bitte auf folgendes Konto“ im PDF-Text; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Storno nach Zahlung: kein
  Rückzahlungsvermerk gedruckt, Leistung des Originals. Vorher rot: 11 von 13 Fällen der Datei auf
  dem alten Stand; nachher grün.
- `apps/web/src/server/stbvv/__tests__/entwurf-bestand-db.test.ts`: offene Korrekturbelege
  bereinigt. Vorher rot: Gegenprobe ohne Migration; nachher grün.
- `apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx`: Hinweis endet mit der
  Zahlung; keine Fälligkeit beim Korrekturbeleg. Vorher rot: 2 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx`: Liste: Korrekturbeleg
  ohne, Original mit Fälligkeit. Vorher rot: 1 Fall (Gegenprobe in eigener Kopie); nachher grün.
- `apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts`: CSV: Korrekturbeleg
  ohne Fälligkeit. Vorher rot: „31.07.2026“ statt leer; nachher grün.

Regeln: `INV-STORNO-REFERENCE-001`.

### M17

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Suche und Unique-Index zählten abgebrochene Korrekturbelege weiter mit.

**Änderung:** Suche, P2002-Rückfall und Detailseite berücksichtigen nur nicht abgebrochene Belege.
Migration 109000 schränkt den Unique-Index entsprechend ein; die neue Bedingung ist schwächer als
die alte, Bestandsdaten können sie nicht verletzen.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Storno, Abbruch, erneuter
  Storno mit den echten Actions; zweiter nicht abgebrochener Beleg wird abgewiesen. Vorher rot: der
  erneute Storno lieferte ok: false statt ok: true; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Suche mit abgebrochenen Belegen. Vorher rot: 1 Fall; nachher
  grün.

Regeln: `INV-STORNO-REFERENCE-001`.

**Festlegung:** Der Entwurf bleibt abbrechbar. Höchstens ein nicht abgebrochener Korrekturbeleg je
Original.

**Rest:** Index und Bedingung zusätzlich in der Datenbank geprüft.

### M18

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Browser las die Datei mit file.text() immer als UTF-8; der zerstörte Umlaut passte
auf keine Spalte, und eine fehlende Spalte erzeugte keine Warnung.

**Änderung:** lib/csv-text.ts liest die Bytes streng als UTF-8 und sonst als Windows-1252. Die
Kompaktform nennt nicht erkannte Standardspalten in einer Warnung. Unlesbare Beträge meldet bereits
import-betrag.ts, leere Zellen bleiben ohne Warnung. Nachbesserung: Die Dekodierung liegt in
lib/text-dekodieren.ts und gilt nun auch für Textdateien in der Subsumtion und die Text- und
Markdown-Vorschau; der RSS-Abruf beachtet den angegebenen Zeichensatz. Anwenderdoku und Regel nennen
den Weg für früher unvollständig importierte Zeiträume. Meldungen des Importformulars tragen
role=alert und role=status. Leere und zu große Dateien nennen den Grund statt „Validierungsfehler.“.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-form.test.tsx`:
  Windows-1252: übergibt den Text mit Umlauten, alle fünf Werte kommen an. Vorher rot: Action
  erhielt „Vorl�ufiges Ergebnis“; nachher grün.
- `apps/web/src/server/bwa/__tests__/addison-parser.test.ts`: nennt fehlende Standardspalten (drei
  Fälle). Vorher rot: expected [] to deeply equal [ Array(1) ]; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: Kompakt-CSV in
  Windows-1252 von den Bytes bis in die Übersicht. Vorher kein Test für den ganzen Weg; nachher
  grün.
- `apps/web/src/server/risk/__tests__/extract-text.test.ts`: Textdatei in Windows-1252 mit Umlauten.
  Vorher rot: Ersatzzeichen statt Umlaut; nachher grün.
- `apps/web/src/components/__tests__/document-preview-markdown.test.tsx`: Markdown-Vorschau in
  Windows-1252. Vorher rot: Text nicht gefunden; nachher grün.
- `packages/rss/src/__tests__/fetch-policy.test.ts`: Feed in ISO-8859-1 laut XML-Deklaration und
  laut HTTP-Kopf. Vorher rot: 2 Fälle, Ersatzzeichen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-form.test.tsx`: role=status
  und role=alert; leere und zu große Datei. Vorher rot: 5 und 2 Fälle; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`, `RISK-AI-SUGGESTION-001`.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten):
Kompakt-CSV in Windows-1252 hochgeladen, alle fünf Werte gespeichert, Übersicht 69.004 €, 39,3 %,
16,1 %. Gegenprobe ohne die Behebung: 1 Fall rot.

### M19

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Extern-Weg baute Empfänger, Mailvariablen und Ereignis getrennt vom In-App-Weg auf.

**Änderung:** sent-mail.ts und mail-recipients.ts bilden Empfänger (Rechnungsadresse und Kontakte
ohne Dubletten), formatierte Angaben und genau ein Ereignis für alle Wege. Fehlt jede Adresse, warnt
die Detailseite. Nachprüfung: Die Mail ohne Anhang hatte drei Leerzeilen, weil der leere Anhangsatz
einen eigenen Absatz bildete; er steht jetzt am Ende des Satzes. Veralteter Kommentar an
finalizeInvoiceSendTx berichtigt.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Rechnungsadresse plus zwei
  Kontakte, 1.234,50 €, ein Ereignis; nur Rechnungsadresse; niemand erreichbar. Vorher rot: 3 Fälle;
  Mailtext wich vom In-App-Weg ab, nur Rechnungsadresse ergab 0 Mails, der Hinweis auf der
  Detailseite fehlte; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Text der In-App-Mail ohne
  überzählige Leerzeilen. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Rechnungsadresse. Vorher rot: 2 Fälle; nachher grün.

Regeln: `MAIL-OUTBOX-001`.

**Festlegung:** Die Rechnungsadresse gilt auch im Extern-Modus. Ein Ereignis je Rechnung.

### M20

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Auswahl zeigte nur Vorlagen mit Slug; selbst angelegte Vorlagen haben keinen, und
„invoice-sent“ gab es nirgends.

**Änderung:** Rechnungstypen verweisen über die Vorlagen-ID (Migration 109001 übernimmt Zuordnungen
über den Slug). Wählbar sind Vorlagen der Kategorie „Rechnung“. Die Vorlagenverwaltung zeigt die
mitgelieferten Texte für Rechnung, Korrekturbeleg und Vollmacht mit „Text anpassen“ und erklärt die
Platzhalter. Nachprüfung: War die zugeordnete Vorlage deaktiviert, zeigte die Auswahl
„Standardvorlage“, obwohl die Zuordnung weiter bestand und die Liste sie nannte; sie steht jetzt als
„Deaktivierte Vorlage“ in der Auswahl.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: eigene Vorlage anlegen, am
  Rechnungstyp wählen, Upload versendet sie; fremde und fachfremde Vorlagen abgewiesen; angepasster
  Standardtext gilt für beide Wege. Vorher rot: 3 Fälle; die eigene Vorlage fehlte in der Auswahl,
  fachfremde wurden angenommen, der angepasste Standardtext wurde nicht verwendet; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/invoice-categories/__tests__/editor.test.tsx`: Editor
  ordnet eine selbst angelegte Vorlage zu. Vorher neuer Oberflächenfall ohne eigenen Rot-Lauf;
  Rot-Nachweis im DB-Test darüber; nachher grün.
- `packages/mail/src/__tests__/dispatch-db.test.ts`: Vorlage über die ID, Rückfall auf die
  System-Vorlage. Vorher neue Fälle: templateId gab es vorher nicht; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/invoice-categories/__tests__/editor.test.tsx`:
  deaktivierte Vorlage bleibt sichtbar und zugeordnet. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Vorlage des Rechnungstyps. Vorher rot: je 1 Fall; nachher
  grün.

Regeln: `MAIL-OUTBOX-001`.

**Rest:** Die Spalte email_template_slug bleibt für den Rückweg auf das vorige Image stehen und wird
nicht mehr gelesen.

### M21

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Action speicherte result und Nutzdatenticket, die Historientabelle gab nur
Metadaten aus; der Fehlertext stand nur im title-Attribut.

**Änderung:** Unter jeder Historienzeile steht ein aufklappbarer Bereich mit der gespeicherten
Antwort, dem Nutzdatenticket oder dem Fehlertext. Antworten in XML werden je Element eingerückt,
aber nicht ausgewertet; ohne Antwort steht das ausdrücklich da. Der Erfolgstext des Formulars trifft
damit zu. Nachbesserung: Die Seite lud nur die 25 neuesten Abfragen und zählte höchstens 25; jetzt
Gesamtzahl und Seitennavigation. Der Ergebnisbereich hat keinen eigenen Bildlauf mehr, der ohne Maus
nicht überall erreichbar war. Der Erfolgstext nennt die Reihenfolge.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/elster/__tests__/page-db.test.tsx`: Ergebnis mit
  Nutzdatenticket, leere Antwort, Fehlertext (drei Fälle, Abfrage über die echte Action mit
  ersetzter Bridge, PostgreSQL). Vorher rot: expected [] to have a length of 1, kein aufklappbarer
  Bereich; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/elster/__tests__/page-db.test.tsx`: erreicht auch
  ältere Ergebnisse als die 25 neuesten. Vorher rot: „Abruf-Historie (26)“ fehlte; nachher grün.

Regeln: `TAX-MASTER-DATA-001`, `ELSTER-PRIVACY-NOTICE-001`.

**Festlegung:** Gespeicherte Ergebnisse sind wie die Historie ohne erneute Kenntnisnahme sichtbar;
ELSTER-PRIVACY-NOTICE-001 betrifft nur neue Vorgänge.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): 26
gespeicherte Abfragen, Antwort aufgeklappt, älteste Abfrage auf Seite 2. Gegenprobe ohne Anzeige: 3
Fälle rot. Mit einer echten Bridge-Antwort wurde nicht geprüft.

### M22

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Jahresbeginn entstand in Serverzeit und wurde gegen eine reine Datumsspalte
verglichen; Entwürfe waren nicht ausgeschlossen.

**Änderung:** Der Jahresbeginn ist die UTC-Mitternacht des Berliner Kalenderjahres. Umsatz und
Rangliste lassen Entwürfe, stornierte Rechnungen und Korrekturbelege aus; die Oberfläche nennt das.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/reports/__tests__/umsatz-und-antwortrate-db.test.tsx`:
  Rechnung vom 31.12., Entwurf, Storno und Korrekturbeleg; Jahreswechsel mit gestellter Uhr. Vorher
  rot: Vorjahr und Entwurf mitgezählt; nachher grün.

Regeln: `INV-STORNO-REFERENCE-001`.

**Festlegung:** Entwürfe und abgebrochene Rechnungen zählen nicht (Festlegung im Paket).

### M23

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Seite öffnete ohne Auswahl den neuesten Vorgang; dessen Ablehnung „Mandat nicht
aktiv.“ blieb unbehandelt und ersetzte die ganze Seite.

**Änderung:** Die Seite fängt nur fachliche Ablehnungen (ActionError) beim Öffnen des Details ab und
zeigt sie als Hinweis neben der Liste. Liste und Neuanlage bleiben nutzbar, technische Fehler laufen
weiter in die Fehlerseite.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: bleibt mit neuestem Vorgang an
  ein beendetes / gesperrtes Mandat nutzbar (2 Fälle). Vorher rot: ActionError: Mandat nicht aktiv.
  (Seite brach ab); nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Übersicht mit neuestem Vorgang an beendetem Mandat bleibt nutzbar, Hinweis neben der Liste. Vorher
  Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot (payroll-flow-db); nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `CLIENT-MANDATE-LIFECYCLE-001`.

**Festlegung:** Wie festgelegt: Vorgänge bleiben in der Liste, der Fachfehler steht als Hinweis
daneben.

### M24

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Seiten und Dashboard sortierten nach Periodenart und Beginn; kumulierte Stände beginnen
am selben Tag, das Ende blieb unberücksichtigt.

**Änderung:** period.ts legt Reihenfolge und Vergleich fest: jüngstes Ende, bei Gleichstand der
längere Zeitraum; Vorperiode ist nur der gleich lange Zeitraum des Vorjahres. Alle fünf Abfragen
nutzen BWA_PERIOD_ORDER. Die Jahresübersicht führt nur volle Jahre, Teiljahre stehen unter „Weitere
Zeiträume“. Nachbesserung: Marge, Quoten und Abweichungen stehen in deutscher Schreibweise.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: zwei
  kumulierte Stände desselben Jahres, beide Importreihenfolgen, Portal, Kanzlei und Importseite.
  Vorher rot: Seite zeigte „Basis: 2026-01-2026-06“ statt 2026-01-2026-09; nachher grün.
- `apps/web/src/components/bwa/__tests__/dashboard-projection.test.tsx`: nimmt den jüngsten
  kumulierten Stand; Vergleich nur mit gleich langem Vorjahreszeitraum. Vorher rot: expected … to
  contain 'Basis: 2026-01-2026-09'; nachher grün.
- `apps/web/src/server/bwa/__tests__/period.test.ts`: Reihenfolge und Vergleich von BWA-Perioden
  (sieben Fälle). Vorher rot: expected [ '2025-12.2025-12', … ] to deeply equal [ '2026-01.2026-09',
  … ]; nachher grün.

Regeln: `BWA-PROJECTION-001`.

**Festlegung:** Fehlt der gleich lange Zeitraum des Vorjahres, zeigt das Dashboard keine Entwicklung
statt eines Vergleichs verschieden langer Zeiträume.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): Juni und
September 2026 importiert, Kanzlei und Portal zeigen „Basis: 2026-01-2026-09“, Teiljahre unter
„Weitere Zeiträume“. Drei Gegenproben je rot. Von Hand gerechnet und im Test festgehalten: 60.000 +
10.000 = 70.000 € bis Juni; -60.000 + 15.000 = -45.000 € bis September, je Monat -5.000 €.

### M25

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beide Anlageseiten boten jede Periodenart als Basis an, und der Assistent übernahm die
Beträge ohne Blick auf die Länge.

**Änderung:** bwaPlanBases bietet nur Zeiträume mit zwölf Monaten an und gibt die übrigen als Liste
zurück; der Assistent nennt sie mit Begründung. Der Server lehnt eine Teilperiode auch bei direktem
Aufruf der Action ab.

**Nachweis:**

- `apps/web/src/components/bwa/__tests__/plan-page-basis.test.tsx`: bietet volle Jahre an und nennt
  die übrigen Zeiträume (Quartal, Monat, Januar bis September), Portal und Kanzlei. Vorher rot:
  expected null to be 'Als Basis dienen nur volle Jahre. …'; nachher grün.
- `apps/web/src/server/bwa/__tests__/plans.test.ts`: nimmt 2026-Q3, 2026-09 und 2026-01-2026-09 nur
  als volles Jahr zur Planbasis. Vorher rot: promise resolved "undefined" instead of rejecting;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: lehnt eine
  Teilperiode auch in der Action ab. Vorher rot: Planung wurde angelegt (NEXT_REDIRECT); nachher
  grün.

Regeln: `BWA-PROJECTION-001`, `BWA-IMPORT-MAPPING-001`.

**Festlegung:** Festlegung umgesetzt: nur volle Jahre, keine Hochrechnung. Abweichende
Wirtschaftsjahre mit zwölf Monaten gelten als volles Jahr.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): Assistent
in Kanzlei und Portal bietet nur 2025 und 2023 an und nennt die übrigen Zeiträume mit Grund.
Gegenproben für Auswahl und Action rot. Gespeicherte Planungen mit Teilperiode als Basis bleiben
unverändert.

### M26

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nur der Versandweg stellte Mails ein, und zwar mit dem Text für neue Rechnungen; der
direkte Storno rief ihn nicht auf.

**Änderung:** Beide Wege stellen die Mails in finalizeInvoiceSendTx ein. Korrekturbelege haben einen
eigenen neutralen Text (invoice-storno) ohne Betrag und Fälligkeit.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Anzahl und Text der Mails
  auf beiden Stornowegen gleich. Vorher rot: direkter Storno 0 statt 3 Mails; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Mails beim direkten Storno. Vorher rot: 0 statt 3 Mails;
  nachher grün.

Regeln: `INV-STORNO-REFERENCE-001`, `MAIL-OUTBOX-001`.

**Festlegung:** Gleiche Benachrichtigung auf beiden Wegen mit eigenem neutralem Text.

**Rest:** Im Durchlauf gelesen: drei Mails mit eigenem Text, ohne Betrag und Fälligkeit.

### M27

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Klassenliste des Pakets wurde bei neuen Tabellen mit Kontaktbezug nicht erweitert,
und nichts prüfte das. Für client_interaction, client_assistance_case und form_submission_revision
fehlte dem Worker außerdem eine Leseregel: Er hätte ohne Fehler null Zeilen gelesen.

**Änderung:** Neu im Paket: Mandantenpost (eigene Gespräche und Nachrichten, Anhangsmetadaten,
Kanzleiantworten in selbst begonnenen Gesprächen), Bekanntgaben und Feedback, Formularfassungen,
Ausfüllhilfen, weitere Datenschutzanfragen, Übergabehinweise, BWA-Planungen, Workflow-E-Mails,
Darstellungseinstellungen. coverage.notIncluded nennt elf Ausnahmen mit Grund, darunter Lesestände,
Uploadentwürfe und TCMS-Meldungen. Drei reine Leseregeln für SYSTEM. CONTACT_DATA_REGISTER ordnet 52
Spalten zu. Nachbesserung: Das Paket nennt jetzt auch die ausgelassenen Beiträge anderer Personen
(Mandantenpost, Ausfüllhilfen) und nicht abgesendete Formularentwürfe. Die Antworten des aktuellen
Bearbeitungsstands einer Ausfüllhilfe sind entfernt, weil sie von einem anderen Kontakt oder der
Kanzlei stammen können; eigene Fassungen bleiben enthalten.

**Nachweis:**

- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: enthält Mandantenpost, Bekanntgaben,
  Fassungen und übrige eigene Vorgänge ohne Beiträge anderer Kontakte. Vorher rot (auch ohne die
  neuen Leseregeln rot); nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: hält zu jeder Spalte mit Kontaktbezug
  fest, ob sie enthalten oder ausgenommen ist. Vorher rot; Gegenprobe mit zusätzlicher Spalte
  client_reminder.zz_contact_id rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: meldet jede registrierte Paketstelle
  tatsächlich im Paket. Vorher rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: öffnet dem SYSTEM-Kontext nur das Lesen
  im eigenen Tenant. Vorher rot; Gegenprobe mit alter Insert-Policy rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: liefert die bisherigen Klassen im
  SYSTEM-Kontext byte-gleich zur früheren Server-Action. Vorher gruen (Bestandsschutz, Vergleich auf
  die bisherigen Klassen begrenzt); nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: enthält Mandantenpost, Bekanntgaben,
  Fassungen und übrige eigene Vorgänge ohne Beiträge anderer Kontakte. Vorher rot: fremder
  Bearbeitungsstand im Paket; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: nennt ausgenommene Daten mit Grund und
  verlangt die Prüfung der Auditdaten. Vorher rot: Ausnahmen fehlten; nachher grün.

Regeln: `DSGVO-CONTACT-EXPORT-001`, `CLIENT-ASSISTANCE-001`.

**Festlegung:** Threads, Nachrichten, Anhangsmetadaten und client_interaction aufgenommen;
Lesestände, Uploadentwürfe und TCMS-Portalmeldungen als begründete Ausnahme.

**Rest:** Beiträge anderer Personen stehen bewusst nicht im Paket, werden dort aber genannt. Eine
Person mit Kontakten bei mehreren Mandanten braucht je Kontakt einen Antrag.

### M28

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Aus dem Freitext „Anteil“ wurde per Regex die erste Zahl als Prozentwert gelesen. Der
Wortlaut blieb nur erhalten, wenn keine Zahl gefunden wurde.

**Änderung:** ownership-share.ts erkennt nur eine Zahl von 0 bis 100 mit höchstens zwei
Nachkommastellen als Prozentwert. Jede andere Angabe steht im Wortlaut in den Notizen der Person.
Die Kanzlei sieht sie als „Anteil laut Selbstauskunft“, und die nächste Einladung füllt das Feld
damit unverändert vor.

**Nachweis:**

- `apps/web/src/server/gwg-onboarding/__tests__/owner-submission.test.ts`: übernimmt „1/3“, „1/2“,
  „2 von 3“, „12.500 EUR von 25.000 EUR“ und „12.500 €“ wörtlich statt als Prozentwert. Vorher rot:
  alle fünf Fälle ergaben einen Prozentwert; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: speichert einen Bruch als Angabe
  und belegt Anteil und Anschrift der nächsten Einladung unverändert vor. Vorher rot: ownershipPct
  nicht null; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: zeigt der
  Kanzlei eine Anteilsangabe im Wortlaut, wenn sie keine Prozentangabe ist. Vorher rot: Wortlaut
  fehlt in der Anzeige; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/ownership-share.test.ts`: Prozentangaben, Brüche,
  Beträge, erneute Vorbelegung, Notizen der Kanzlei. Vorher neues Modul; roter Vorher-Stand siehe
  owner-submission; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-BENEFICIAL-OWNERS-001`.

**Festlegung:** Keine Umrechnung von Brüchen: Der Prozentwert bleibt leer, und die Kanzlei trägt ihn
ein.

**Rest:** Früher falsch gespeicherte Werte (aus „1/3“ wurde 1 %) sind am Datensatz nicht erkennbar
und werden nicht korrigiert.

### M29

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Vertreternamen standen doppelt: als Zeilen und als Liste am Check. Die Erfassung
ergänzte die Liste nicht, und die Datenbank prüfte gegen sie.

**Änderung:** Jede Änderung an einer Vertretung bildet die Liste vollständig aus den Zeilen neu
(Erfassung, Korrektur, Entfernen, Rechtsträgerdaten, Folgeprüfung, Einreichung). Die
Datenbankfunktion vergleicht nicht mehr mit der Liste. Die Migration gleicht nur offene Prüfungen
ohne offene Einladung ab.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: gibt eine nach den
  Rechtsträgerdaten erfasste und allein ausgewiesene Vertretung frei. Vorher rot im Lauf mit 15 von
  29 Fehlschlägen: Freigabe durch die Datenbank abgelehnt; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: hält die Liste bei einer
  Namenskorrektur vor den Rechtsträgerdaten lückenlos. Vorher rot im selben Lauf: Korrektur brach
  ab; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: repariert eine abweichende
  Liste beim erneuten Speichern unveränderter Angaben. Vorher rot: ['Anna Muster'] statt ['Anna
  Muster','Max Muster']; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: der Datenabgleich der
  Migration ändert nur offene Prüfungen ohne offene Einladung. Vorher neuer Fall zur Migration;
  nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-ACTIVATION-GATE-001`.

**Festlegung:** Die Liste bleibt als reine Anzeige bestehen. Offene Entwürfe mit Einladung gleicht
erst die Einreichung ab, weil ihr Link an den Stand gebunden ist.

### M30

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Anwendung erkannte bei verknüpfter Doppelrolle den Ausweis am wirtschaftlich
Berechtigten an, die Datenbankfunktion nur einen Ausweis an der Vertreterrolle.

**Änderung:** Die Datenbankfunktion nimmt den bestätigten Ausweis eines Berechtigten derselben
Prüfung an, wenn eine Vertretung ausdrücklich mit ihm verknüpft ist.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: gibt eine nachträglich
  zugewiesene Vertreterrolle mit dem Ausweis am Berechtigten frei. Vorher rot:
  PrismaClientKnownRequestError bei der Freigabe; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: Rechtsträger: Ausweis am
  Berechtigten mit Vertreterverknüpfung (annehmen). Vorher rot: Datenbank lehnte ab; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-BENEFICIAL-OWNERS-001`, `GWG-ACTIVATION-GATE-001`.

### M31

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Folgeprüfung und Einreichung legten Vertretungen nur mit Name, Position, Anker und
Verknüpfung neu an.

**Änderung:** Geburtsdatum, Geburtsort, Wohnsitz, Staatsangehörigkeit und PEP-Angabe werden in die
Folgeprüfung übernommen und bei der Einreichung je Vertreter-ID behalten. Die fünf Angaben gehören
jetzt zum Review-Hash (v3) und zur Bindung der Einladung (check:v3); offene v2-Einladungen bleiben
gültig. Bei der Einreichung gilt das nur, solange der Name gleich bleibt (Schreibweise und Leerraum
zählen nicht); sonst sind die Angaben leer und die Kanzlei erfasst sie neu.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: behält beim Absenden, was die
  Kanzlei je Vertretung erfasst hat. Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entwertet den Link, wenn die
  Kanzlei eine Angabe der Vertretung ändert. Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/server/gwg/__tests__/snapshot-copy.test.ts`: kopiert nur die
  Identifizierungsgrundlage mit neuen Owner- und Dokumentset-IDs (jetzt mit den fünf Angaben der
  Vertretung). Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: bildet die Liste einer
  Folgeprüfung aus den Vertretungen des Vorgängers (prüft auch die fünf Angaben bis PEP). Vorher rot
  gegen den alten Stand; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/invite-draft-revision.test.ts`: geänderte Angaben
  einer Vertretung invalidieren die Einladung (fünf Felder); eine vor der Erweiterung ausgestellte
  Einladung bleibt gebunden. Vorher rot: sechs Fälle; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: übernimmt sie nicht für eine
  andere Person unter derselben Vertretung. Vorher rot: Angaben der bisherigen Person blieben
  stehen; nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`, `GWG-SELF-ONBOARDING-001`,
`GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Hashversion erhöht, damit die Freigabe an die sichtbaren Angaben der Vertretung
gebunden ist.

**Rest:** Bereits verlorene Angaben früherer Folgeprüfungen werden nicht nachgetragen. Ein
Sanktionsabgleich, der an eine laufende Prüfung gebunden ist, muss nach dem Update wiederholt
werden.

### M32

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Job, Dashboard-Kachel und n8n-Abfrage prüften nur Prüfstatus bzw. Aktivstatus; das
Mandatsende setzt nur mandateEndedAt.

**Änderung:** Job, Dashboard-Kachel und n8n-Abfrage gegen PostgreSQL mit beendeten und
anonymisierten Mandaten geprüft; hält ohne Änderung.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts`: ganze Datei (2). Vorher rot in
  der Gegenprobe (Quelle auf HEAD): stage1 2 statt 0; nachher grün.
- `apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts`: listet
  nur laufende Mandate, mit und ohne Zugriffsfilter. Vorher rot in der Gegenprobe (Quelle auf HEAD):
  beendetes Mandat in der Kachel; nachher grün.
- `apps/web/src/server/n8n/__tests__/operations-db.test.ts`: ganze Datei (6). Vorher rot in der
  Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `CLIENT-MANDATE-LIFECYCLE-001`, `GWG-REVERIFICATION-VALIDITY-001`.

**Festlegung:** Statuswechsel auf EXPIRED läuft weiter; Hinweise und Anforderungen entfallen bei
beendeten und anonymisierten Mandaten.

**Rest:** Die Steuertermin-Erzeugung gehört zum Paket termine (M12), siehe Zusatz 2.

### M33

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Risikoformular übernahm die Antworten nur beim ersten Rendern und hatte keinen
Schlüssel je Prüfung; bei fremder Änderung zog es nur die Revision nach.

**Änderung:** Das Formular gilt je Prüfung. Einen fremden Stand übernimmt es mit Antworten und
Revision, solange nichts Eigenes gewählt ist. Sonst sperrt es das Speichern, meldet den Konflikt und
bietet „Gespeicherten Stand übernehmen“ an.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  beginnt ohne die Antworten des vorigen Zyklus. Vorher rot: '0' statt ''; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  übernimmt ohne eigene Eingabe Antworten und Revision gemeinsam. Vorher rot: '0' statt '3'; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  meldet bei eigener Eingabe einen Konflikt und speichert nicht über den fremden Stand. Vorher rot
  gegen den alten Stand; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-REVERIFICATION-VALIDITY-001`.

**Rest:** Bedienprobe im Browser nicht gelaufen; geprüft im gerenderten Formular (jsdom).

### M34

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Editor übernahm den Stand nur beim ersten Rendern, und die Aktion prüfte nicht, auf
welchem Nachweis die Eingabe beruht.

**Änderung:** Die Auswahl baut sich mit jedem neuen Nachweis neu auf. Das Formular sendet die Id des
angezeigten Nachweises mit; die Aktion sperrt die Einwilligungen des Mandanten und weist einen
überholten Stand ab. Dieselbe Sperre gilt für Widerruf, Portal und Onboarding. Nachbesserung: Die
Sperre selbst war nicht belegt: Ohne sie blieben alle vier Fälle grün. Zwei neue Fälle halten die
Sperre in einer zweiten Verbindung und prüfen Speichern und Widerruf.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-editor.test.tsx`: zeigt
  nach dem Widerruf im Editor keine widerrufene Einwilligung mehr. Vorher rot: expected true to be
  false; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: erteilt
  widerrufene Einwilligungen nicht über ein überholtes Formular neu. Vorher rot: erhalten { ok: true
  }; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: lässt von
  zwei gleichzeitigen Speicherungen auf demselben Stand nur eine zu. Vorher rot: zwei statt einer
  erfolgreichen Speicherung; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: übergeht
  beim Speichern keinen Widerruf, der gerade geschrieben wird. Vorher Code war richtig; ohne Sperre
  beim Speichern rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: widerruft
  auch eine Einwilligung, die gerade erst geschrieben wird. Vorher Code war richtig; ohne Sperre
  beim Widerruf rot; nachher grün.

Regeln: `DSGVO-CONSENT-SNAPSHOT-001`.

### M35

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Bezeichnungen waren ein Partial-Record mit 13 Einträgen; Module ohne Eintrag fielen
still weg.

**Änderung:** Vollständiger Record über alle 31 Modulschalter, ein neues Modul ohne Bezeichnung
kompiliert nicht. Rechnungs- und Vollmachtsmodus sowie Betriebsart von Tax-CMS und fibu stehen
einzeln im Dokument; ein nicht eingerichteter Dienst zählt nicht als aktiv. Gegenprüfung: Echte
Route mit allen eingeschalteten Modulen aufgerufen: 29 Module im Text, Tax-CMS und fibu einzeln als
„nicht eingerichtet“. Mit den alten 13 Bezeichnungen werden 2 Tests rot. Ohne Änderung.

**Nachweis:**

- `apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts`: alle Module eingeschaltet.
  Vorher rot: expected … to have a length of 29 but got 13; nachher grün.
- `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: jeder Schlüssel aus
  BOOLEAN_MODULE_KEYS; Dienst nicht eingerichtet. Vorher mit der Umsetzung ergänzt; nachher grün.

Regeln: `GOBD-VERFAHRENSDOKU-001`.

### M36

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Statuswechsel und Deaktivierung wurden vor dem Hinweis eigenständig gespeichert; die
Kandidatensuche findet danach nur noch VERIFIED.

**Änderung:** Mit einem TCP-Proxy zwischen Worker und PostgreSQL die Verbindung genau beim Speichern
des Hinweises getrennt: Status, Sperre und Hinweis werden zusammen zurückgerollt, der zweite Lauf
holt alles nach.

**Nachweis:**

- eigene Probe (nicht im Repo): TCP-Proxy: Verbindung reißt beim INSERT des Hinweises. Vorher rot
  mit altem Code: nach dem zweiten Lauf 1 statt 2 Hinweise; nachher grün.
- apps/worker/src/jobs/**tests**/gwg-expiry-mandate-end-db.test.ts, gwg-expiry-check.test.ts,
  gwg-expiry-check-db.test.ts: ganze Dateien (2, 32, 2). Vorher rot in der Gegenprobe (Quelle auf
  HEAD); nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`.

### M37

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Diskussionsbeiträge liegen in client_reminder_note; die Anonymisierung behandelte
nur client_reminder.

**Änderung:** Der Text aller Beiträge zu Wiedervorlagen des Mandanten wird im selben Schritt durch
„Anonymisiert“ ersetzt; Zeitpunkt und Verfasser bleiben. Zähler im Audit.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest. Vorher rot:
  Name nach bestätigter Anonymisierung noch in client_reminder_note.body; nachher grün.

Regeln: `DSGVO-MANDATE-ANONYMIZATION-001`.

### M38

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** validate-answers.ts verglich value*100 mit seiner Rundung bei fester Toleranz 1e-8; ab
etwa einer Million ist der Gleitkommafehler größer.

**Änderung:** Die Prüfung vergleicht den Wert mit seiner eigenen Darstellung auf Cent
(hoechstensNachkommastellen). Damit gelten alle Beträge mit höchstens zwei Nachkommastellen,
unabhängig von der Größe. Mindest- und Höchstwert erscheinen in deutscher Schreibweise.

**Nachweis:**

- `apps/web/src/server/forms/__tests__/validate-answers.test.ts`: große Beträge, drei
  Nachkommastellen weiter abgewiesen. Vorher Gegenprobe: alter Parser mit Toleranz 1e-8, 7 Fälle
  rot; die alte Prüfung lehnt 1051531.61 und 1185229.86 ab; nachher grün: 29 von 29.

Regeln: `FORM-SCHEMA-SNAPSHOT-001`.

### M39

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Jeder Einstieg bestimmte seine Empfänger selbst, ohne Prüfung auf aktive, berechtigte
Personen und ohne Rückfall; die Formularabgabe meldete nichts.

**Änderung:** Eine gemeinsame Auflösung wählt die gewünschte oder anlegende Person, sonst die
Zuständigen, dann ADMIN/PARTNER und zuletzt alle Berechtigten. Terminanfrage, Stamm- und
Steuerdaten, GwG-Fragebogen, Portalantwort und Mailantwort nutzen sie. Ein abgegebenes Formular
erzeugt jetzt einen Hinweis; Prüfung und Rückgabe schließen ihn. Nachgebessert: Der Hinweis zum
Formular hängt auch bei verknüpfter Anforderung an form_submission, damit eine ungelesene Rückfrage
ihn nicht verdrängt; Prüfung, Rückgabe und das Schließen der Anforderung erledigen ihn.
Unterschriebene Vollmachten nutzen dieselbe Empfängerauswahl, die Datenbank lässt den Ersatz nur zu,
wenn die anlegende Person ausfällt.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: Terminanfrage ohne
  Zuständige, mit nur fachlicher Zuständigkeit, mit inaktiver Person und ohne jede Leitung; je
  offener und vertraulicher Mandant (App-Rolle). Vorher rot: „expected [] to deeply equal [ 'admin:
  APPOINTMENT_REQUESTED' ]“; zusammen mit M40/N5 20 von 30 Fällen rot; nachher grün.
- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: Antwort auf Anforderung
  einer ausgeschiedenen Person und auf automatische Anforderungen. Vorher rot: „expected [ 'alle:
  REQUEST_RESPONDED' ] to deeply equal [ 'betreuung: REQUEST_RESPONDED' ]“; nachher grün.
- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: Formularabgabe erzeugt
  einen Hinweis. Vorher rot: kein Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: schließt
  den Hinweis auf das eingegangene Formular. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/workflows/__tests__/year-end-return.test.ts`: Rückgabe zur Ergänzung schließt
  den Hinweis. Vorher rot: Auflösung nicht aufgerufen; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank):
  Terminanfrage mit nur fachlicher Zuständigkeit, inaktivem Hauptbearbeiter und ohne Zuständige.
  Vorher rot in der Gegenprobe (Behebung in eigener Kopie zurückgenommen): 12 Fälle; nachher Die
  Leitung erhält den Hinweis.
- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: Formularabgabe trotz
  noch ungelesener Rückfrage; eigene Ressource form_submission. Vorher rot: 6 Fälle; nachher grün: 28.
- `apps/web/src/server/requests/__tests__/form-hint-db.test.ts`: Schließen der Anforderung, einzeln
  und gesammelt, erledigt beide Hinweise. Vorher rot: 2 Fälle; nachher grün: 2.
- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: Unterschrift bei
  ausgeschiedener anlegender Person, mit und ohne Ansprechpartner; danach ohne Leitung; Ersatz ohne
  Mandantenzugriff abgewiesen. Vorher rot: 2 Fälle, der Hinweis ging an die ausgeschiedene Person;
  nachher grün: 13.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`, `REQ-LIFECYCLE-001`, `POA-LIFECYCLE-001`,
`POA-SIGNING-CONFIRMATION-001`.

**Festlegung:** Der Vollmachtshinweis folgt der vorhandenen Reihenfolge der Portal-Ereignisse; als
Prüffrage in POA-LIFECYCLE-001 vermerkt (ungeprüfter Entwurf).

### M40

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Jede Antwort setzte die Anforderung auf RESPONDED, das Formular verlangt aber eine
offene Anforderung.

**Änderung:** acceptClientResponseTx sperrt die Anforderung und lässt den Status stehen, solange ein
verknüpftes Formular nicht abgegeben ist; die Antwort wird gespeichert und gemeldet. Die Portalseite
erklärt, dass die Anforderung bis zum Absenden des Formulars offen bleibt. request.responded
entsteht erst mit dem Statuswechsel. Nachgebessert: Bei ausgeschaltetem Modul Formulare war eine
Anforderung mit Formular nicht mehr zu beantworten; jetzt entfällt die Formularkarte und die
Nachricht beantwortet sie.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts`: Rückfrage, danach
  Entwurf und Abgabe des Formulars. Vorher rot: „expected 'RESPONDED' to be 'OPEN'“; nachher grün.
- `apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts`: Mailantwort bei offenem Formular
  lässt die Anforderung offen. Vorher rot: „expected { status: 'RESPONDED', …} to deeply equal {
  status: 'OPEN', …}“; nachher grün.
- `apps/web/src/app/portal/(protected)/requests/[id]/__tests__/page.test.tsx`: Hinweis auf das
  ausstehende Formular. Vorher rot: „expected false to be true“; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): Rückfrage,
  Entwurf, Abgabe des Formulars; danach mit ausgeschaltetem Modul Formulare. Vorher rot in der
  Gegenprobe (Behebung in eigener Kopie zurückgenommen): 2 und 1 Fall; nachher Rückfrage lässt die
  Anforderung OPEN, die Abgabe setzt RESPONDED und SUBMITTED; bei ausgeschaltetem Modul keine
  Formularkarte, die Antwort setzt RESPONDED.
- portal-producers-db.test.ts und requests/[id]/**tests**/page.test.tsx: Modul Formulare
  ausgeschaltet. Vorher rot: Anforderung blieb OPEN, Karte verlinkte auf eine gesperrte Seite;
  nachher grün.

Regeln: `REQ-LIFECYCLE-001`.

**Festlegung:** Die Anforderung bleibt offen, solange das verknüpfte Formular nicht abgegeben ist.
Ist das Formular mangels Modul nicht nutzbar, genügt die Nachricht (Prüffrage in REQ-LIFECYCLE-001).

### M41

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Portal-Steuerseite verlinkte jedes verknüpfte PDF, die Download-Route liefert aber
nur freigegebene, geprüfte Dokumente aus.

**Änderung:** Der Link erscheint nur, wenn die Route das Dokument ausliefern würde (gemeinsame
Prüfung portalAbruf). Beim Freigeben der Erklärung nennt die Konsole den Grund, wenn das PDF im
Portal nicht abrufbar ist; die Erklärungsliste zeigt den Zustand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  verlinkt die Berechnung erst nach der eigenen Dokumentfreigabe und weist die Kanzlei darauf hin.
  Vorher rot: Link 2 Fälle, Bescheid-Link 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  zeigt Berechnung und Bescheid nur, wenn die Route das Dokument ausliefert. Vorher rot: Link 2
  Fälle, Bescheid-Link 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Erklärung freigegeben:
  Hinweis erscheint, Portal ohne Link; nach Dokumentfreigabe ein Link. Die Auslieferung selbst prüft
  freigabe-db.test.ts, im Prüfstack fehlte der Dateispeicher. Vorher nicht erneut im Browser am
  alten Stand gelaufen; nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`.

**Festlegung:** Umgesetzt: keine automatische Mitfreigabe, Link nur bei freigegebenem Dokument,
Hinweis beim Freigeben.

### M42

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Startseite, Portal-Liste und Auswertung schlossen Belege mit Bezug auf ein Original
nicht aus.

**Änderung:** Startseite und Auswertung zählen nur Rechnungen ohne stornoOfId; die Überfälligkeit
der Startseite kommt aus due-status.ts. Die Liste zeigt „Korrekturbeleg“ ohne Fälligkeit und führt
ihn nicht unter „Offen“. Die Zahlungsdauer der Auswertung lässt Korrekturbelege ebenfalls aus.
Nachprüfung: Auch die Liste und die Detailseite der Kanzlei sowie der CSV-Export führten für
Korrekturbelege eine Fälligkeit (Behebung und Tests bei M16).

**Nachweis:**

- `apps/web/src/app/portal/(protected)/__tests__/korrekturbeleg-db.test.tsx`: storniertes Original
  mit versendetem Korrekturbeleg neben offener Rechnung, Startseite, Liste, Filter und Auswertung.
  Vorher rot: Zähler 3 statt 2, Badge „Offen“, Auswertung [3, -595] statt [2, 595]; nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/korrekturbeleg-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Startseite, Liste, Auswertung. Vorher rot: je 1 Fall; nachher
  grün.

Regeln: `INV-STORNO-REFERENCE-001`, `INV-DUE-OVERDUE-001`, `INV-PORTAL-SHARING-001`.

### M43

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Formulare für Neuanlagen nannten den angezeigten Mandanten nicht, die Aktionen nahmen
den der Sitzung, und die gilt für alle Tabs.

**Änderung:** Das Portal-Layout stellt den angezeigten Mandanten bereit, die Formulare senden ihn
mit, und portalAction vergleicht ihn mit der Sitzung. Weicht er ab oder fehlt er, wird nichts
gespeichert und das Portal bittet um Neuladen. Der Wert bestimmt nie, für wen geschrieben wird. Die
Upload-Route prüft vor dem Speichern (409).

**Nachweis:**

- `apps/web/src/app/portal/(protected)/__tests__/profile-switch.test.ts`: sieben Aktionen mit
  gewechselter Sitzung, ohne Angabe und mit passendem Mandanten; jede neue Portalaktion verlangt
  eine Entscheidung. Vorher rot: 16 von 22 Fällen, „expected { ok: false, …(1) } to match object {
  ok: false, …(1) }“ (Aktion lief bis zur Transaktion statt vorher abzulehnen); nachher grün.
- `apps/web/src/app/api/portal/documents/__tests__/commit-journal.test.ts`: Upload einer Seite mit
  anderem oder ohne Mandanten. Vorher rot in der Gegenprobe ohne Abgleich: „expected 200 to be 409“;
  nachher grün.
- apps/web/src/app/portal/(protected)/**tests**/shown-client-forms.test.tsx,
  appointments/**tests**/request-form.test.tsx, requests/[id]/**tests**/response-form.test.tsx,
  components/tcms/**tests**/meldung-schluessel.test.tsx: Formulare senden den angezeigten Mandanten.
  Vorher rot in der Gegenprobe ohne Wert: 6 Fälle, „expected '' to be 'mandant-a'“; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): zwei Tabs,
  Profilwechsel im zweiten; Terminanfrage und Nachricht im ersten. Vorher rot in der Gegenprobe
  (Behebung in eigener Kopie zurückgenommen): Abgleich 14, Upload-Route 2 Fälle; nachher Beide
  abgewiesen mit Bitte um Neuladen, nichts gespeichert, Eingabe erhalten.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Im Browser mit zwei Tabs geprüft: Terminanfrage und Nachricht. Upload, Planung, Widerruf
und Ereignismeldung nur per Test und Gegenprobe. Die Tax-CMS-Live-Suiten (bereich-d-live,
redteam-aktionen-live) liefen nicht, sie brauchen den Dienst.

### M44

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Prüf- und Reimport-Formular der Assistenten hatten keinen key; Vermerk, Häkchen und
Entscheidung überstanden den Wechsel von Vorgang und Fassung.

**Änderung:** Beide Formulare hängen an der Vorgangs-ID, ihre Felder an der Fassung. Die
Erfolgsmeldung bleibt dadurch stehen, eine Eingabe aber nie an einer anderen Fassung. Bei der
Prüfung fiel auf, dass „Einreichen“ in den Assistenten nur einen Entwurf speicherte: siehe eigener
Eintrag „lohn-pruefung-1“. AssistancePage ist in Teilkomponenten zerlegt (Komplexität unter 20).

**Nachweis:**

- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: verwirft
  Prüfentscheidung und Reimport beim Wechsel zu einem anderen Vorgang. Vorher rot: expected
  'RETURNED' to be 'REVIEWED'; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: verwirft
  sie auch, wenn inzwischen eine neue Fassung vorliegt. Vorher rot vor der Änderung; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Prüfvermerk und Entscheidung verfallen beim Wechsel des Vorgangs. Vorher Gegenprobe mit altem Code
  und altem Schema in eigener Kopie: rot (assistance-page-switch); nachher grün.

Regeln: `CLIENT-ASSISTANCE-001`.

### M45

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** app.portal_inbox_guard verlangte den offenen Zielverlauf bei jeder Änderung eines
Antwort-Entwurfs, auch beim Verwerfen und Ablaufen; der Aufräumjob brach daran für alle folgenden
Kanzleien ab.

**Änderung:** Keine Nachbesserung am Kern.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts`: Antwort-Entwürfe zu erledigten
  Verläufen; Fehler einer Kanzlei hält die folgende nicht auf. Vorher Altstand 3 von 5 rot; nachher
  6/6 grün.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts`: verwirft einen Antwort-Entwurf auch
  nach dem Erledigen. Vorher Altstand rot; nachher grün.

Regeln: `DSGVO-OPERATIONAL-RETENTION-001`, `PORTAL-INBOX-SUBMISSION-001`.

**Festlegung:** Wie im Paket vorgeschlagen: Prüfung bei INSERT und beim Übergang nach CONSUMED.

### M46

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** app.portal_inbox_thread_guard_v2 prüfte die Zuweisung bei jeder Änderung, auch wenn sie
gleich blieb; nach Kontosperre oder Rechteentzug scheiterten Antworten, Erledigen und Wiederöffnen
für alle.

**Änderung:** Keine Nachbesserung am Kern.

**Nachweis:**

- `apps/web/src/server/inbox/__tests__/staff-assignment-db.test.ts`: Konto deaktiviert bzw. Recht
  entzogen: andere antworten, erledigen und öffnen. Vorher Altstand rot (P0001); nachher 10/10 grün.

Regeln: `PORTAL-INBOX-SUBMISSION-001`.

**Festlegung:** Erledigte Verläufe behalten die damals zugewiesene Person als Nachweis.

**Rest:** Geprüft über die Serverfunktionen als App-Rolle gegen PostgreSQL, nicht im Browser.

### M47

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Betreff und Text der Mail-Knoten begannen ohne „=“ und wurden nicht ausgewertet; ohne
emailFormat nutzte der Knoten HTML und ignorierte den Text.

**Änderung:** Vorlagen 01 und 02: Betreff und Text beginnen mit „=“, emailFormat „text“, kein
n8n-Zusatz. Beide Vorlagen stehen auf Version 2, damit importierte Exemplare als veraltet
erscheinen. Der Contract-Test prüft alle Vorlagen auf Parameter mit „{{“ ohne „=“.

**Nachweis:**

- `apps/web/src/server/n8n/__tests__/workflow-contract.test.ts`: jeder Parameter mit {{ beginnt mit
  =; Mail-Knoten von 01 und 02 senden Text. Vorher rot (mit bundled-workflows zusammen 6 failed, 25
  passed); nachher grün.

**Rest:** Zusätzlich Probelauf der echten Mail-Knoten in n8n 3.7.4 (Container ohne Netz, Stub-SMTP):
Betreff und Text vollständig ausgewertet, text/plain.

### M48

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Anforderungs- und Formularschritt legten die Anforderung mit eigenem Code ohne
Mailauftrag an.

**Änderung:** Beide Schritte stellen den Auftrag request-opened über den gemeinsamen Weg in
derselben Transaktion ein; das Ereignis request.opened hängt daran. Schrittbeschreibungen, Regel und
Doku nennen die Mail.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: CLIENT_REQUEST und
  CLIENT_FORM: genau ein Versandauftrag im Commit der Anforderung. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 2 Fälle; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Dieselbe Mail wie die normale Anforderung, in derselben Transaktion.

**Rest:** Der Formularschritt kennt keine Fristangabe; dueAt bleibt dort leer, eine Mandantenfrist
wurde nicht erfunden.

### M49

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Eine fehlende Vorlage fiel still auf leere Inline-Felder zurück, das Löschen prüfte
keine Verwendung, und der Aktivstand wurde ignoriert.

**Änderung:** Fehlende oder deaktivierte Vorlagen und leere Inhalte weist das Anstoßen vor jeder
Wirkung ab. Verwendete E-Mail-, Anforderungs- und Formularvorlagen lassen sich nur deaktivieren, die
Meldung nennt die Verwendung. Der Vorlageneditor zeigt eine nicht verfügbare Vorlage an, statt
Inline-Felder vorzutäuschen. Nachbesserung: Zusätzlich lässt sich eine Vorlage ohne Felder an keinem
Einstieg mehr zuweisen. Fehlen Betreff, Text oder Titel in einem Schritt ohne Vorlage, nennt die
Meldung den gangbaren Weg (ohne Ausführung erledigen und neu anlegen) statt auf eine Vorlage zu
verweisen.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: deaktivierte Vorlagen
  vor dem Versand bzw. Anstoßen abgewiesen. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 4 Fälle; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: leerer Betreff, leerer
  Text, nur leere Variablen, Vorlage ohne Text. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 4 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: lehnt ab,
  solange Workflows sie verwenden, und nennt die Verwendung. Vorher rot in der Gegenprobe (Korrektur
  in eigener Kopie zurückgenommen): 5 Fälle; nachher grün.
- `apps/web/src/server/forms/__tests__/formular-zuweisung-db.test.ts`: Vorlage ohne Felder: kein
  Einstieg weist sie zu. Vorher rot vor der Nachbesserung: Zuweisung wurde angenommen; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`, `FORM-SCHEMA-SNAPSHOT-001`.

**Rest:** Schritte abgebrochener Workflows sperren das Löschen nicht; nach dem Wiederherstellen
greift die Prüfung beim Anstoßen.

### M50

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** toggleItemDoneAction prüfte weder Schrittart noch Ausführung, Arbeitskorb und Mein Tag
boten den Haken für jeden Schritt an.

**Änderung:** Abhaken verlangt serverseitig eine Aufgabe oder einen ausgeführten Schritt. „Ohne
Ausführung erledigen“ schließt mit Begründung, Kommentar und Audit ab und verbucht einen offenen
n8n-Handoff. Arbeitskorb und Mein Tag zeigen den Haken nur, wenn er zulässig ist. Nachbesserung:
„Ohne Ausführung erledigen“ hält ein bereits übergebenes n8n-Ereignis nicht mehr für eine laufende
Ausführung. Bei laufender oder unklarer Ausführung sagt der gesperrte Haken jetzt, wann er wieder
möglich ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  nicht angestoßen lässt sich nicht abhaken (je externer Schrittart), laufend und unklar mit eigenem
  Grund. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 6 Fälle; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  verbucht einen offenen n8n-Handoff, damit der Worker ihn nicht nachholt. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  hält ein schon übergebenes Ereignis nicht für eine laufende Ausführung. Vorher rot vor der
  Nachbesserung: „wird gerade ausgeführt“; nachher grün.
- `apps/web/src/components/work/__tests__/my-day-toggle.test.tsx`: bietet für einen nicht
  ausgeführten Schritt keinen Haken an. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`:
  Hinweistext bei laufender Ausführung. Vorher rot vor der Nachbesserung; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Normales Erledigen wird serverseitig abgelehnt; zulässig ist „ohne Ausführung
erledigen“ mit Begründung und Audit-Eintrag.

**Rest:** Fachfrage zu Kontrollen vor manueller Erledigung bleibt in der Regel offen.

### M51

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zurücksetzen löschte nur die Erledigung; die Ansicht sperrte danach Haken und Anstoßen.

**Änderung:** Ein ausgeführter, zurückgesetzter Schritt lässt sich wieder abhaken, ohne die Wirkung
zu wiederholen. Abhaken und Zurücksetzen stehen im Audit-Log. War ein n8n-Schritt ohne Ausführung
erledigt, lässt er sich nach dem Zurücksetzen anstoßen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`:
  angestoßen, nicht erledigt lässt sich abhaken (je externer Schrittart). Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 5 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  protokolliert Abhaken und Zurücksetzen einer Aufgabe je einmal. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### M52

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der erste Anstoß legte das Ereignis als SKIPPED unter dem festen Dedupe-Schlüssel des
Schritts ab; jeder weitere las nur diesen Stand zurück.

**Änderung:** Ein ausdrücklich erneuter Anstoß (replanUnsent) öffnet unter Zeilensperre ein
Ereignis, für das nie ein Versuch begann, und plant es mit den heutigen Routen neu. Hat eine
Zustellung einen Versuch hinter sich, bleibt der Schlüssel einmalig. Vormerken, Übergeben und
Verbuchen liegen gemeinsam in n8n-dispatch.ts. Ein verbuchter und wieder geöffneter Handoff gehört
der Person, die erneut anstößt; ein noch offener bleibt der ersten zugeordnet.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ohne Route angestoßen, Route
  angelegt, erneut angestoßen: genau eine Zustellung. Vorher rot: Schritt blieb blockiert (ohne
  replanUnsent 4 rot, 2 grün); nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: inaktive Route: nach dem
  Einschalten lässt sich der Schritt erneut anstoßen. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ausgeschaltete Integration: der
  übersprungene Versuch zählt nach dem Einschalten nicht mit. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: zwei gleichzeitige Anstöße nach
  Anlage der Route ergeben eine Zustellung. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: plant ein schon versuchtes,
  quittiertes Ereignis nicht noch einmal. Vorher gruen (Absicherung); nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Regel um Zeitpunkt, Einmaligkeit und erneuten Anstoß ergänzt, weiterhin ungeprüfter
Entwurf.

### M53

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Eine DATE-Spalte wurde mit der aktuellen Uhrzeit statt mit dem Berliner Kalendertag
verglichen.

**Änderung:** Alle genannten Ansichten nutzen isOverdueDay bzw. berlinTodayUtcMidnight; überfällig
ist erst der Tag danach. Nachbesserung: Dieselbe Ursache beim Ausweisablauf in der GwG-Ansicht und
in der Zusammenfassung der Selbstauskunft behoben: Ein Ausweis gilt am Ablauftag noch.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/workflows/__tests__/page-db.test.tsx`: zeigt um 23:30 UTC und
  mittags nur gestern Fälliges als überfällig. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): Kennzahl 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: heute
  fällig um 12:00: nicht überfällig. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/liste-frist.test.tsx`: heute um 12:00
  nicht überfällig. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1
  Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/workflows-cockpit-block.test.tsx`:
  heute um 12:00 nicht überfällig. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/components/__tests__/gwg-submission-summary.test.tsx`: Ausweis am Ablauftag um 12:00
  nicht abgelaufen. Vorher rot vor der Nachbesserung: Kennzeichen „abgelaufen“; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`, `DSGVO-REQUEST-DEADLINE-001`, `GWG-REVERIFICATION-VALIDITY-001`.

### M54

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Jede Änderung an Events oder Test-URL galt als Zielwechsel und brach alle wartenden
Zustellungen ab; abgebrochene Ereignisse endeten als SKIPPED ohne Rückweg.

**Änderung:** n8nRouteStillTargets entscheidet je Zustellung, ob die Route das Event noch an
dasselbe Ziel liefert; nur andere werden abgebrochen. Bleibt für ein Ereignis kein Ziel, steht es
unter UNROUTED und lässt sich über „Jetzt zuordnen“ nachholen. Die Meldung nennt beide Zahlen. Der
Worker verbucht eine beim Versand entdeckte Routenänderung genauso.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: Event
  ergänzt, Test-URL ergänzt: die Zustellung bleibt geplant. Vorher rot: expected { status: 'SKIPPED'
  } to match object { status: 'PENDING' }; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: neues Ziel,
  Event entfernt, Route gelöscht, neues Signatur-Secret: abgebrochen, gemeldet und zuordenbar.
  Vorher rot: expected 'SKIPPED' to be 'UNROUTED'; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: nach einem
  Versuch abgebrochen: Zuordnen nimmt dieselbe Zustellung wieder auf. Vorher rot (Lauf vor der
  Behebung: 18 failed, 2 passed); nachher grün.
- `apps/worker/src/jobs/__tests__/n8n-deliver-db.test.ts`: Route geändert, deaktiviert oder
  gelöscht: nicht gesendet, aber zuordenbar. Vorher rot (3 failed, 2 passed); nachher grün.
- `packages/n8n-shared/src/__tests__/routing.test.ts`: n8nRouteStillTargets, 9 Fälle. Vorher neu
  nach der Behebung, kein Rotlauf; nachher grün.
- `packages/n8n-shared/src/__tests__/deliveries.test.ts`: markN8nOutboxUnroutedTx, 5 Fälle. Vorher
  neu nach der Behebung, kein Rotlauf; nachher grün.

**Festlegung:** Bewusstes Abschalten oder Zurücksetzen der Integration beendet wartende Ereignisse
weiter als SKIPPED; alle übrigen Abbrüche führen zu UNROUTED.

### M55

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Obergrenze von 200 Dokumenten (und Grenzen für Termine und Anforderungen) galt für
den gelesenen Bestand statt für die Auswahl.

**Änderung:** Der Bestand wird in Stapeln vollständig gelesen und im Quellenhash gebunden; die Seite
zeigt je 50 Fassungen, die Auswahl bleibt beim Blättern erhalten. Die Grenze von 200 gilt nur für
ausgewählte Fassungen und wird mit eigener Meldung durchgesetzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  lädt einen Bestand über 200 Dokumente seitenweise und schließt die Übergabe ab (231 Fassungen, 5
  Seiten, 1001 Anforderungen). Vorher rot: Bestandsgrenze 2 Fälle, Auswahlgrenze 1 Fall; nachher
  grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  begrenzt nur die Auswahl auf 200 Fassungen und sagt das. Vorher rot: Bestandsgrenze 2 Fälle,
  Auswahlgrenze 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Mandat mit 230 zusätzlichen
  Dokumenten: 5 Seiten, je eine Fassung auf Seite 1 und 5 gewählt, Eingaben blieben stehen, beide
  gespeichert. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`.

**Festlegung:** Umgesetzt: 200 gilt nur für die Auswahl, Bestand seitenweise.

### M56

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Verknüpfte Leitfäden stehen als ID-Liste ohne Fremdschlüssel. Das Löschen ließ sie
stehen, und app.check_wiki_context() wies danach jede Zeile mit der fehlenden ID zurück.
Gegenprüfung: Die Übernahme wartete auf eine laufende Löschung und konnte sich mit ihr verklemmen;
der Vorlageneditor verlangte die Module auch für unveränderte Verknüpfungen; der Löschdialog
behauptete, die Anhänge würden mitgelöscht.

**Änderung:** Das Löschen entfernt die Verknüpfungen in derselben Transaktion und protokolliert ihre
Zahl (removedLinks). Der Dialog nennt vorher die Verwendungen. Workflow-Start, Vorlagenspeicherung,
Anforderungsanlage und Anforderungsschritt übernehmen nur noch vorhandene Artikel; FOR KEY SHARE
verhindert, dass eine gleichzeitige Löschung eine neue verwaiste Verknüpfung hinterlässt.
Nachgebessert: Ein Artikel, dessen Löschung schon läuft, zählt als gelöscht (SKIP LOCKED).
Vorhandene Verknüpfungen überstehen das Speichern der Vorlage auch bei abgeschaltetem Modul. Der
Dialog sagt bei vorhandenen Anhängen, wo die Dateien bleiben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: 18 Fälle als
  App-Rolle über die echten Actions: Löschen, Start, Schnellstart, Vorlage, Anforderung, laufender
  Schritt, Altbestand, Nebenläufigkeit. Vorher rot in der Gegenprobe (Korrektur nur im Speicher
  zurückgenommen): 4 Fälle ohne Bereinigung, 8 ohne Filter bei der Übernahme, 2 ohne Zeilensperre;
  nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: verklemmt sich
  nicht mit einem Schritt, der gerade angestoßen wird. Vorher rot: 40P01 deadlock detected; nachher
  grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: speichert eine
  Vorlage mit Leitfäden auch bei abgeschaltetem Modul. Vorher rot: ok false; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: lässt
  angehängte Dateien als kanzleiinterne Dokumente stehen. Vorher Beleg für den Dialogtext, von
  Anfang an gruen; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-ui.test.tsx`: 5 Fälle:
  Verwendungen, Anhangshinweis, Abbrechen, Ladefehler, abwählen. Vorher rot: 3 von 5 nach geänderter
  Erwartung zum Dialogtext; nachher grün.
- `apps/e2e/tests/knowledge-context-state.spec.ts`: 3 Fälle im Chromium. Vorher Bestandstest;
  nachher grün.

Regeln: `KNOWLEDGE-CONTEXT-001`, `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Bereinigung in der Action statt per Trigger. Der Löschknopf erscheint nur für ADMIN
und PARTNER, wie die Action es verlangt. Neue Verknüpfungen verlangen die Module weiterhin.

**Rest:** Bricht eine gleichzeitig laufende Löschung nach der Übernahme noch ab, fehlt die
Verknüpfung am neuen Vorgang. Der Fall setzt einen Fehler in der Löschung voraus.

### M57

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formulare sendeten eine unsichtbar vorbelegte deaktivierte Person mit, das Klonen
übernahm die Liste ungefiltert.

**Änderung:** Vorbelegt werden nur wählbare Personen, die übrigen nennt ein Hinweis. Klonen ohne
Auswahl übernimmt nur aktive Personen mit Mandantenzugriff, sonst die anlegende Person.
Nachbesserung: Dieselbe Ursache an der Zuständigkeit eines Workflow-Schritts: Eine deaktivierte
Person erschien dort als „niemand“. Die Auswahl zeigt jetzt „Nicht mehr wählbare Person“.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/reminders/[id]/__tests__/ticket-forms.test.tsx`: sendet nur
  wählbare Personen und nennt die andere. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 3 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/__tests__/deaktivierte-zustaendige-db.test.ts`:
  Klonen ohne die deaktivierte Person, Rückfall auf die anlegende Person. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 3 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: zeigt
  eine nicht mehr wählbare zuständige Person an. Vorher rot vor der Nachbesserung: „— niemand —“;
  nachher grün.

Regeln: `REMINDER-TICKET-001`.

**Rest:** Der Vorschlag, beim Deaktivieren eines Kontos auf offene Tickets hinzuweisen, ist nicht
umgesetzt.

### M58

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular sendete für die Standardauswahl null, die Action setzt die angemeldete
Person nur bei fehlendem Feld ein.

**Änderung:** Das Formular lässt das Feld bei der Standardauswahl weg. Ergänzt ist ein Test an der
echten Server-Action für ohne Auswahl, Auswahl und ausdrücklich niemand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/add-step-form.test.tsx`:
  lässt bei „ich (Standard)“ den Server die anlegende Person eintragen. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  trägt an einem neuen Schritt ohne Auswahl die anlegende Person ein. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### M59

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** poaPdfTemplate und invoicePdfTemplate wurden gespeichert, aber von keinem Versandweg
gelesen.

**Änderung:** Felder, Schema und Speicherung sind entfernt. Das Formular verweist auf die
E-Mail-Vorlagen; der Text der Signaturmail ist dort über die System-Vorlage poa-sign anpassbar.
Nachprüfung: Im Editor stand für die Signaturmail zusätzlich der allgemeine Hinweis mit
Platzhaltern, die dort nicht gelten, und tenant.name fehlte in der Liste. Es erscheint nur noch die
passende Liste.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/modules-form.test.tsx`: Formular
  verweist auf die E-Mail-Vorlagen. Vorher rot: Begleittextfelder noch im Formular; nachher grün.
- `apps/web/src/server/poa/__tests__/signatur-mail-db.test.ts`: Signaturmail nimmt den Standardtext
  und danach die eigene Fassung der Kanzlei. Vorher rot: poa-sign fehlte in der Vorlagenverwaltung;
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/settings-form-parsing.test.ts`:
  Eingabe ohne Begleittextfelder. Vorher rot: poaPdfTemplate und invoicePdfTemplate im Ergebnis;
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/email-templates/__tests__/editor.test.tsx`: nur die
  Platzhalter der Vorlage, tenant.name enthalten. Vorher rot: 1 Fall; nachher grün.

Regeln: `MAIL-OUTBOX-001`.

**Festlegung:** Die Felder entfallen. Einzige Quelle sind die E-Mail-Vorlagen.

**Rest:** Früher gespeicherte, nie wirksame Begleittexte werden nicht mehr gelesen und nicht
übernommen. settings-form-parsing und navigation-registry erwarteten die entfernten Schlüssel und
sind angepasst.

### M60

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Betreff, Adressen, Text und Anhangsname gingen ungefiltert an PostgreSQL (NUL wird mit
22021 abgelehnt), und pollMailbox behandelte jeden Inhaltsfehler wie einen vorübergehenden
Transportfehler; der Cursor blieb vor der Nachricht stehen.

**Änderung:** Alle fünf Felder laufen über einen gemeinsamen Bereinigungshelfer (inbound-text.ts).
Dauerhafte Inhaltsfehler (beschädigtes MIME, von PostgreSQL abgelehnte Daten, nachträglich
abweichende Anhangsbytes) sperren nur die eine Nachricht als BLOCKED, der Cursor läuft weiter.
Scanner-, Speicher- und Datenbankausfälle halten weiter an. Nachprüfung: Ein nach dem Verbinden
getrennter Server beendete den ganzen Worker, weil der ImapFlow-Verbindung ein error-Listener
fehlte; ergänzt. Eine Nachricht, die der Server nicht oder leer ausliefert, hielt das Postfach
dauerhaft an; sie wird nach 24 Stunden allein gesperrt.

**Nachweis:**

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: importiert eine Mail mit NUL-Zeichen in jedem
  Feld zwischen zwei normalen Mails. Vorher rot: Cursor blieb vor der NUL-Mail stehen; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: importiert UTF-16-Text, der als iso-8859-1
  angegeben ist. Vorher rot: Nachricht nicht importiert; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: sperrt nur die Nachricht, deren Daten
  PostgreSQL dauerhaft ablehnt. Vorher rot: Cursor blieb stehen; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: hält bei einem Scannerausfall weiter an der
  Nachricht an. Vorher gruen (Gegenprobe); nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: meldet den Abbruch am Postfach, beendet nicht
  den Prozess und setzt danach fort. Vorher rot: Uncaught Exception read ECONNRESET; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: sperrt nach 24 Stunden nur diese Nachricht
  (Inhalt verweigert / leer geliefert). Vorher rot: lastUid blieb 1; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: gesamte Datei mit imap.ts vom Basisstand
  (Containerkopie). Vorher 15 von 20 rot; nachher grün.

Regeln: `MAIL-INBOX-001`.

**Festlegung:** 24 Stunden Wartezeit vor der Sperre einer nicht ausgelieferten Nachricht
(ungeprüfter Entwurf in MAIL-INBOX-001).

**Rest:** Verweigert ein Server dauerhaft schon die Kopfdaten eines ganzen Stapels, bleibt der
Cursor stehen und das Postfach zeigt den Fehler; einer einzelnen Nachricht ist das nicht zuzuordnen.

### M61

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Fehlerzweig hängte den Hinweis an den Typ portal_inbox_message; der
Ableitungstrigger kennt nur portal_inbox_thread und rollte Hinweis und Journaleintrag gemeinsam
zurück.

**Änderung:** Ablehnung 554, Hinweis und „Erneut senden“ im Browser bestätigt. Ergänzt: Bricht der
Versand ohne Ergebnis ab, erfuhr die Kanzlei nie davon; der Aufräumjob schließt solche Vormerkungen
nach einer Stunde als unklar ab, mit Hinweis und ohne Neuversand.

**Nachweis:**

- `apps/web/src/server/inbox/__tests__/client-notification-db.test.ts`: hält eine abgelehnte
  Zustellung als Hinweis und Journaleintrag. Vorher Altstand rot (22023); nachher 3/3 grün.
- `apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts`: schließt abgebrochene
  Hinweismails als unklar ab. Vorher nicht eigens rot gelaufen, der Schritt fehlte; nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.

**Festlegung:** Bekannter Ressourcentyp statt neuem Typ im Trigger.

**Rest:** Vormerkungen, die älter als 90 Tage sind, bleiben unberührt.

### M62

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Mailtext nutzte die Markdown-Schreibweise für Links, die der Renderer nicht kennt;
der Autolinker nahm die schließende Klammer in die Adresse auf, und die Portalseite prüfte die
Kennung nicht.

**Änderung:** Link in der echten Mail endet genau auf der Verlaufskennung, alte fehlerhafte Adresse
liefert 404. Ergänzt: Der Autolinker nahm typografische Anführungszeichen, Guillemets und
Auslassungspunkte in die Adresse auf.

**Nachweis:**

- `packages/mail/src/__tests__/markdown-autolink.test.ts`: 19 Fälle, davon 3 neue zu Schlusszeichen.
  Vorher Altstand 13 rot; neue Fälle vor der Ergänzung 3 rot; nachher 19/19, Paket 288/288 grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.

**Festlegung:** Nackte Adresse wie in den übrigen Mails, keine Markdown-Links im Renderer.

### M63

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** failedTemplateMailResult wertete jeden Fehler ohne SMTP-Antwortcode als unklar, auch
wenn nie eine Verbindung bestand; Ausnahmen beim Vorbereiten der Mail waren nicht gekennzeichnet.

**Änderung:** Fehler beim Verbindungsaufbau (Name nicht auflösbar, abgelehnt, Frist beim Verbinden)
und Ausnahmen vor dem SMTP-Dialog gelten als nicht versendet: Outbox und automatische
Steuertermin-Anforderung wiederholen regulär, der Portalhinweis darf erneut gesendet werden. Alles
ab bestehender Verbindung bleibt unklar und wird nie automatisch neu gesendet, auch ein Abbruch in
der TLS-Aushandlung. Nachprüfung: Ein vom eigenen Mailserver-Client abgelehntes Zertifikat galt als
„unklar“ und blieb liegen; es zählt jetzt als „keine Verbindung“ und wird wiederholt, auf Port 465
und mit STARTTLS. Regel- und Eskalationstexte angepasst.

**Nachweis:**

- `packages/mail/src/__tests__/smtp-verbindungsaufbau.test.ts`: 12 Fälle: geschlossener Port, DNS,
  mehrere Adressen, Fristen, Vorlage, Kontakte, n8n. Vorher rot: 10 von 12 (uncertainFailure true);
  nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-verbindungsaufbau-db.test.ts`: wiederholt nach
  abgelehnter Verbindung und stellt danach genau einmal zu; DNS; Ausnahme vor dem Versand. Vorher
  rot: UNKNOWN statt RETRY_PENDING; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-verbindungsaufbau-db.test.ts`: sendet nach einem
  Abbruch hinter DATA nie erneut (UNKNOWN). Vorher gruen (Gegenprobe); nachher grün.
- `apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts`: 3 neue Fälle zum
  Verbindungsaufbau. Vorher rot gegen die alte Dateifassung: UNKNOWN; nachher grün.
- `apps/web/src/server/inbox/__tests__/client-notification.test.ts`: bietet nach einer Ausnahme vor
  dem SMTP-Kontakt den Neuversand an. Vorher rot: safeToRetry false; nachher grün.
- `packages/mail/src/__tests__/smtp-abbruchstufen.test.ts`: ein nicht vertrauenswürdiges Zertifikat
  verhindert jede Übergabe (465 und 587). Vorher rot: unklar; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-verbindungsaufbau-db.test.ts`: gesamte Datei mit
  Versandcode vom Basisstand (Containerkopie). Vorher 3 von 4 rot; nachher grün.
- `apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts`: gesamte Datei mit
  tax-deadline-notification.ts vom Basisstand (Containerkopie). Vorher 6 von 23 rot; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `TAX-DEADLINE-AUTOREQUEST-001`.

**Festlegung:** FESTLEGUNG umgesetzt. Grenze: Nur wenn nachweislich keine Verbindung zustande kam,
wird wiederholt; im Zweifel „unklar“. Zertifikatsablehnung gilt als Beweis der Nichtzustellung: Sie
erfolgt, bevor Anmeldung und Nachricht gesendet sind.

**Rest:** Steuertermin-Anforderung im Modus BOTH: Ist das n8n-Ereignis schon ausgelöst, bleibt es
bei PARTIAL_FAILURE ohne Neuversand (bestehende Regel). Scheitert nach einem SMTP-Fehler zusätzlich
das n8n-Ereignis, bleibt es UNKNOWN. Ein Abbruch in der TLS-Aushandlung auf Port 465 bleibt
„unklar“, weil er sich von einem Abbruch im Dialog nicht unterscheiden lässt.

### M64

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Download-Name bekam seine Endung vom Transporttyp. Für alles außerhalb der
Inline-Whitelist ist das application/octet-stream, zu dem keine Endung gehört; das Uploadformular
hatte die Endung vorher aus dem Titel entfernt. Nach der ersten Behebung blieb eine Lücke: Bei einer
neuen Fassung behielt der Titel die Endung der vorigen, und Formate, die der Typ nicht hergibt
(.odt, .msg, .xlsm), bekamen eine falsche oder keine Endung.

**Änderung:** Neue Funktion titleForNewVersion: Die Versionsroute passt die Endung im Titel an die
neue Datei an und protokolliert title und previousTitle. Die Titelgrenze von 500 Zeichen gilt in
Eingabefeld, beiden Uploadrouten und beim Anhängen der Endung.

**Nachweis:**

- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: Office, CSV, ZIP, TIFF, MSG
  über die echten Einzel-, Portal-, Sammel- und DATEV-Routen. Vorher rot: 15 von 24 Fällen mit
  delivery.ts aus HEAD; nachher grün.
- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: neue Fassung .odt, .msg,
  .xlsm/.xlsx, .xls: Name im Download. Vorher rot: 5 Fälle vor der Nachbesserung, z. B. Entwurf.zip
  statt Entwurf.odt; nachher grün.
- `apps/web/src/lib/__tests__/document-file-name.test.ts`: Endung im Titel, Kürzung vor der Endung.
  Vorher rot für die ergänzten Fälle; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

**Rest:** Altbestand: Wurde die Endung bei einem unbekannten oder als ZIP erkannten Typ (z. B. .odt)
schon beim Upload entfernt, ist sie nicht rekonstruierbar; der Titel lässt sich von Hand ergänzen.

### M65

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Dateityp stand nur am Dokument und stammte aus der ersten Fassung. Eine PDF als
Fassung 2 eines Word-Dokuments ging als Word-Datei hinaus. Offen waren zwei Leser: Die Vorschau
wählte die Darstellung nach der Endung im alten Titel, und Vollmachten gingen auch mit einer
Bildfassung als PDF hinaus.

**Änderung:** Vorschau und Auge verwenden deliveredPreviewKind; die Titelendung zählt nur bei
untypisierten Dateien. effectiveDocumentMime nimmt PDF bei Vollmachten nur noch an, wenn kein
genauer Typ gespeichert ist.

**Nachweis:**

- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: Word-Entwurf, danach PDF:
  Download, Portal, Sammeldownload, Vorschau, DATEV-Export. Vorher rot: 10 von 24 Fällen mit der
  Versionsroute aus HEAD; nachher grün.
- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: Vollmacht mit neuer Bildfassung
  geht als Bild hinaus. Vorher rot: application/pdf statt image/jpeg; nachher grün.
- `apps/web/src/server/storage/__tests__/preview-mime.test.ts`: Vollmacht mit bekanntem anderem Typ;
  Auge nur für darstellbare Dateien. Vorher rot: 5 von 20 Fällen mit preview-mime.ts aus HEAD;
  nachher grün.
- `apps/web/src/components/__tests__/document-preview-text.test.tsx`: PDF-Fassung hinter einem Titel
  auf .md erscheint als PDF. Vorher rot vor der Nachbesserung; nachher grün.
- `apps/worker/src/jobs/__tests__/document-version-mime-backfill-db.test.ts`: Nachtrag aus geprüften
  Bytes, GwG-Belege, Papierkorb, Speicherausfall, Zeitbudget. Vorher neuer Job, kein Rotlauf
  möglich; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

**Festlegung:** document.mime_type bleibt der Typ der ersten Fassung. Kein Nachtrag bei Dokumenten
mit nur einer Fassung, dort ist der Rückfall richtig.

**Rest:** OpenDocument bleibt als ZIP erkannt; die Endung im Titel stimmt.

### M66

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Abfrage des DATEV-Belegexports filterte deletedAt nicht; Belege im Papierkorb
gingen mit hinaus.

**Änderung:** Unverändert übernommen: kein Papierkorb im Export, Manifest mit Anzahl und Titel,
eigener Abschnitt für Belege ohne bestandene Virenprüfung.

**Nachweis:**

- `apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route-db.test.ts`:
  entpacktes ZIP der echten Route gegen PostgreSQL. Vorher rot: 4 von 4 Fällen mit route.ts aus
  HEAD; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

**Festlegung:** Festlegung umgesetzt: ohne Papierkorb, Manifest mit Anzahl und Titel.

### M67

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der P2002 wurde innerhalb der Transaktion abgefangen; PostgreSQL verwirft danach jeden
weiteren Befehl (25P02).

**Änderung:** Der Artikel wird je Slug-Versuch in einer eigenen Transaktion angelegt, die Schleife
liegt außerhalb. Die RSS-Standardfeeds werden mit skipDuplicates ergänzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: legt mehrere
  Artikel mit demselben Titel an; ordnet Anhänge auch beim zweiten Artikel zu. Vorher rot in der
  Gegenprobe (Korrektur nur im Speicher zurückgenommen): 25P02 beim zweiten Artikel; nachher grün.
- `apps/web/src/app/staff/(protected)/dashboard/__tests__/rss-feed-defaults-db.test.ts`: ergänzt
  neben BFH bzw. BMF nur, was fehlt; beliebig oft wiederholbar. Vorher rot in der Gegenprobe
  (Korrektur nur im Speicher zurückgenommen): 3 von 3 (25P02); nachher grün.

**Festlegung:** Kein Savepoint nötig, weil in der Transaktion vor dem Anlegen nichts geschrieben
wird.

### M68

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Übersicht, Wissenssuche und Kanzleisuche filterten auf published; die Detailseite
öffnet Entwürfe dagegen für alle Kanzleikonten mit aktivem Modul.

**Änderung:** Die Übersicht verlinkt „Entwürfe“ (?drafts=1) mit Anzahl. Wissenssuche und
Kanzleisuche finden Entwürfe und kennzeichnen sie.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: führt ADMIN und
  EMPLOYEE über Liste, Wissenssuche und Kanzleisuche zum Entwurf; zählt Entwürfe getrennt. Vorher
  rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen): 2 Fälle; nachher grün.

Regeln: `ACCESS-SEARCH-SCOPE-001`.

**Festlegung:** Detailseite geprüft: keine Einschränkung auf die anlegende Person, also sehen alle
Kanzleikonten mit aktivem Modul die Entwürfe.

**Rest:** Die Liste zeigt wie bisher höchstens 50 Artikel; ältere Entwürfe findet die Suche.

### M69

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** los.ts übergab beim Anlegen der Wiedervorlage assigneeStaffId. Das Feld gibt es seit
der Migration auf client_reminder_assignee nicht mehr; der Unit-Test schrieb es gegen einen Mock
fest.

**Änderung:** Zuständige werden über assignees angelegt. Blockierte Aufträge lassen sich danach
fortsetzen. Der Titel vertraulicher Analysen steht nicht mehr in der Aufgabe.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/los-db.test.ts`: legt die Review-Aufgabe zum Berliner
  Kalendertag an und gibt den Auftrag frei; setzt einen blockierten Auftrag fort. Vorher Gegenprobe
  in eigener Kopie mit Stand vor dem Paket: 4 von 4 Fällen rot (PrismaClientValidationError);
  nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/los.test.ts`: erwartete Wiedervorlage. Vorher schrieb das alte
  Feld gegen einen Mock fest, Erwartung berichtigt; nachher grün (eigener Lauf).

Regeln: `TCMS-SAMPLE-PROOF-001`, `RISK-CONFIDENTIAL-ANALYSIS-001`.

### M70

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** editor.setEditable löste ein Update-Ereignis und damit das automatische Speichern aus.
Der Schutz vor Leeränderungen verglich JSON-Text, dessen Schlüsselreihenfolge JSONB umstellt.

**Änderung:** setEditable löst kein Update mehr aus. reformat.ts vergleicht und hasht eine
schlüsselsortierte Darstellung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx`:
  speichert beim bloßen Öffnen nichts. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 1
  Speicheraufruf statt 0; nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/reformat-db.test.ts`: schreibt für ein unverändertes Dokument
  keinen Audit-Eintrag. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: Audit-Eintrag
  entstand; nachher grün (eigener Lauf).

Regeln: `RISK-AI-SUGGESTION-001`.

**Rest:** Bereits geschriebene Einträge bleiben in der Audit-Kette.

### M71

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Anzeige arbeitete mit Ersetzungen auf bereits maskiertem Text und kannte weder
Entitäten noch Backslash-Maskierung, harte Umbrüche, Verschachtelung oder kombinierte Auszeichnung.
Gegenprüfung: Der neue Parser hatte Ausdrücke mit quadratischer Laufzeit und füllte jede
Tabellenzeile auf die breiteste auf.

**Änderung:** renderMarkdown erzeugt HTML aus dem gemeinsamen Baum. Entitäten, Maskierung, harte
Umbrüche, Unterlisten, fett+kursiv, mehrteilige Zitate, Aufgaben, Listenstart und
Tabellenausrichtung stimmen. Suchausschnitte lösen Entitäten ebenfalls auf. HTML bleibt Text,
Adressen und Farben laufen über die bisherigen Freigaben. Nachgebessert: Lange Lücken, Rauten, leere
Links und geschachtelte Bilder laufen in linearer Zeit; das Auffüllen kurzer Tabellenzeilen ist
begrenzt. Vergleiche und Zuschläge wie „>25 %“, „- > 25.000 €“ und „+ 5 %“ behalten ihr Zeichen wie
in der früheren Anzeige.

**Nachweis:**

- `apps/web/src/lib/__tests__/markdown-context.test.ts`: 18 Laufzeiteingaben bis 100 000 Zeichen im
  eigenen Prozess mit Frist 20 s. Vorher rot: Frist überschritten; die breite Tabelle beendete den
  Prozess mit Speicherüberlauf; nachher grün.
- `apps/web/src/lib/__tests__/markdown-dialekt.test.ts`: 47 Fälle: Sonderzeichen, Listen, Zitate,
  Auszeichnung, Tabellen, sichere Ausgabe. Vorher rot in der Gegenprobe (Korrektur nur im Speicher
  zurückgenommen): 29 von 47 mit der Anzeige aus HEAD; nachher grün.
- `apps/web/src/lib/__tests__/markdown-dialekt.test.ts`: lässt Vergleichs- und Pluszeichen vor
  Beträgen stehen. Vorher rot: 7 von 7; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/search-snippet.test.ts`: Entitäten werden
  aufgelöst, HTML bleibt Text. Vorher vom ersten Bearbeiter angepasst; nachher grün.

**Festlegung:** Abweichungen von CommonMark (kein Setext, kein eingerückter Code, nicht eingerückte
Folgezeile beendet den Listenpunkt) entsprechen der bisherigen Anzeige und stehen im Kopf von
markdown-blocks.ts.

**Rest:** Eine Nummernliste, die ohne Leerzeile auf Text folgt und nicht mit 1 beginnt, ist jetzt
Fließtext mit ihren Nummern; vorher war sie eine Liste ab 1.

### M72

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Bewertung und neue Markierung hielten ihre Eingaben nur im eigenen Zustand; jede
Auswahl außerhalb der Markierung baute das Feld ab.

**Änderung:** Der Arbeitsbereich hält Entwürfe je Markierung und für neue Markierungen. Sie
erscheinen beim Zurückkehren wieder, lassen sich verwerfen und weichen nach dem Speichern dem
Serverstand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/bewertungsentwurf.test.tsx`:
  bleibt nach einer Textauswahl und nach einem Klick außerhalb erhalten und wird mit gespeichert.
  Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 8 von 9 Fällen rot; nachher grün
  (eigener Lauf).

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Entwurf statt Rückfrage, weil das Kopieren aus dem Sachverhalt zum Arbeitsablauf
gehört. Entwürfe leben bis zum Verlassen der Seite.

### M73

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Freigegeben wurde nur nach erfolgreicher Antwort auf das Entfernen; der spätere
Abgleich betrachtete nur Verknüpfungen ohne Nachweis-ID.

**Änderung:** Ein 404 auf das erneute Entfernen gibt die eigene Verknüpfung frei, wenn die gelesene
Durchführung den Nachweis nicht mehr führt. Das Öffnen der Durchführung klärt zusätzlich bestätigte
Verknüpfungen, deren Nachweis der Dienst als entfernt führt. Für bereits verworfene Ereignisse
geschieht dasselbe beim Öffnen der Ereignisse. Ohne Bestätigung des Dienstes bleibt die Sperre.

**Nachweis:**

- `apps/web/src/server/tcms/__tests__/nachweis-freigabe-db.test.ts`: 7 Fälle gegen PostgreSQL als
  App-Rolle: zweites Entfernen (Kanzlei, Portal), Öffnen der Durchführung, verworfenes Ereignis;
  ohne Bestätigung bleibt gesperrt. Vorher rot: 6 failed | 1 passed (Verknüpfung blieb offen,
  Löschen gesperrt); nachher grün.
- `apps/web/src/server/tcms/durchfuehrung/__tests__/abgleich.test.ts`: nur genau dieser Nachweis
  dieser Durchführung und als entfernt geführt. Vorher nicht einzeln rot gelaufen; ergänzt den roten
  DB-Test darüber; nachher grün.

Regeln: `TCMS-NACHWEIS-001`.

**Rest:** Bei mehr als zehn Verknüpfungen je Durchführung werden die übrigen beim nächsten Öffnen
geklärt (Test vorhanden).

### M74

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** parseDezimal strich Punkte, sobald ein Komma vorkam, und las „1,234.56“ als 1,23456.
Daneben gab es in laender-formular.ts einen zweiten, strengeren Parser. Dieselbe Ursache steckte in
den Parsern der BWA-Importe (siehe Z1).

**Änderung:** parseDezimal, alsEingabe, MAX_BETRAG (werte.ts) und betragAus (laender-formular.ts)
sind entfernt. Durchführung, Kontrollaufgabe im Portal, Feststellung und Ländererfassung lesen mit
leseZahl oder betragOptional. „1,234.56“, „12,345.00“ und „1.23,4“ sind Formatfehler am Feld.
Nachgebessert ist der gleiche Fehler im BWA-Import.

**Nachweis:**

- `apps/web/src/lib/__tests__/betrag.test.ts`: gemeinsamer Parser. Vorher Gegenprobe mit altem
  Parser: 24 Fälle rot; alter Stand direkt ausgeführt: „1,234.56“ ergibt 1,23; nachher grün.
- `apps/web/src/server/tcms/__tests__/bereich-d-helfer.test.ts`: Kontrollaufgabe im Portal. Vorher
  Gegenprobe: 2 Fälle rot; nachher grün.
- `apps/web/src/server/bwa/__tests__/import-betrag.test.ts`: mehrdeutige Beträge im Import. Vorher
  Gegenprobe: 7 Fälle rot; nachher grün.

Regeln: `TCMS-DIENST-001`, `BWA-IMPORT-MAPPING-001`.

**Rest:** Die Live-Tests gegen den TCMS-Dienst sind nicht gelaufen (kein Dienst).

### M75

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Mehrstufige Aktionen warfen beim ersten Fehler, und der Bereich wurde nur nach vollem
Erfolg neu geladen.

**Änderung:** Der Aktionshelfer lädt den Bereich auch dann neu, wenn der Dienst vor dem Fehler schon
einen Schreibzugriff angenommen hat. Im Portal ist jede Datei ein eigener Vorgang; die Meldung nennt
je Datei hochgeladen, abgewiesen, unbestätigt oder nicht mehr versucht. Fehler nach dem Speichern
heißen „Entwurf gespeichert, aber noch nicht …“ bzw. bei offenem Ausgang „… steht noch nicht fest“.

**Nachweis:**

- `apps/web/src/server/tcms/__tests__/aktion.test.ts`: M75: Fehler nach einem angenommenen
  Schreibzugriff → Bereich bzw. Portal neu laden. Vorher rot: 4 failed | 23 passed (mit
  zustand.test.ts); nachher grün.
- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal-aktionen.test.ts`: mehrere Dateien,
  eine scheitert (4 Fälle); Übermitteln nach dem Speichern abgelehnt oder offen. Vorher rot: 9
  failed | 47 passed (mit nachweis-aktion.test.ts); nachher grün.
- `apps/web/src/components/tcms/portal/__tests__/anlagen-upload.test.tsx`: Teilerfolg: Hinweis,
  Auswahl bleibt; Überschrift behauptet nicht, dass nichts angekommen ist. Vorher rot: 2 failed | 1
  passed; nachher grün.

Regeln: `TCMS-DIENST-001`, `TCMS-NACHWEIS-001`.

**Rest:** In durchfuehrungen/**tests**/actions.test.ts ist der alte Fall „andere Fehler gehen an die
Fehlerabbildung“ ersetzt: Er schrieb die Meldung ohne den gespeicherten Entwurf fest.

### M76

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Submit-Ereignis des Dialogs steigt über createPortal im React-Baum zum umgebenden
Formular auf.

**Änderung:** Die Hülle verarbeitet nur Ereignisse des eigenen Formulars. Modal reicht
Submit-Ereignisse zusätzlich nicht an umgebende Formulare weiter, und der Schutz für ungespeicherte
Einstellungen ignoriert Submits aus Portalen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/__tests__/triage-verwerfen.test.tsx`:
  Verwerfen einer Folge löst genau diese eine Aktion aus. Vorher rot: folgenAnlegen 1-mal aufgerufen
  statt 0-mal; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/components/ui/__tests__/modal-pending.test.tsx`: ein Formular im Dialog sendet das
  Formular dahinter nicht mit ab. Vorher rot: umgebendes Formular mit abgesendet; nachher grün (in
  dieser Prüfung erneut gelaufen, Altstand rot).

Regeln: `TCMS-DIENST-001`.

**Rest:** Im echten Chromium mit Attrappen für die Actions nachgestellt (Altstand: folgeVerwerfen
und folgenAnlegen, jetzt nur folgeVerwerfen). Nicht gegen den laufenden TCMS-Dienst ausgeführt.

### M77

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Auswahlfelder der Zuständigkeiten behielten nach dem Wechsel der Kontrolle oder
nach dem Speichern ihren alten Zustand.

**Änderung:** Die Personenfelder tragen einen Schlüssel aus Kontrolle und Stand, das Detail einen je
Kontrolle. Nach dem Wechsel und nach jedem neuen Stand gelten dessen Werte, auch in den gesendeten
Daten.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/objektwechsel.test.tsx`: Wechsel
  zu einer anderen Kontrolle; zweite Änderung nach dem Speichern sendet die Personen des neuen
  Stands. Vorher rot: 9 failed (ganze Datei, mit N69); nachher grün.

Regeln: `TCMS-DIENST-001`.

### M78

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** React setzt das Formular nach der Action zurück und übernimmt einen geänderten
defaultValue bei select nicht.

**Änderung:** Rechtsform, Priorität und Status der Datenschutzanfrage tragen den Serverwert als key;
die Formulare behalten nach Erfolg den gespeicherten Stand. Die Hülle übernimmt bei
afterSuccess="keep" auch vom Server bereinigte Werte. Nachgebessert: Die Datenschutzanfrage nutzt
reset, weil Versandtag, Antwortweg und Begründung erst beim Abschluss gespeichert werden und mit
keep gespeichert aussahen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-speichern.test.tsx`:
  zeigt nach dem Speichern die neue Rechtsform und sendet sie erneut. Vorher rot: expected 'NATPERS'
  to be 'JURPERS'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-speichern.test.tsx`:
  zeigt die gespeicherte Priorität und übernimmt eine fremde Änderung. Vorher rot: Priorität ''
  statt 'A'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx`: zeigt nach
  dem Speichern den neuen Status und sendet ihn erneut (echte Seite). Vorher rot mit keep:
  Antwortweg blieb stehen; rot ohne key und gegen den Altstand: RECEIVED statt IN_PROGRESS; nachher
  grün.

Regeln: `DSGVO-CONTACT-EXPORT-001`, `DSGVO-REQUEST-EVIDENCE-001`.

### M79

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** React ruft bei <form action={fn}> auch nach einer Ablehnung form.reset() auf. Der
Onboarding-Schritt belegte Telefon und Rolle nicht vor und überschrieb sie mit leeren Werten.

**Änderung:** Alle Formulare mit Server-Action außerhalb der fibu- und taxone-Seiten laufen über die
Hülle. Der Onboarding-Schritt belegt Telefon und Rolle vor; leere Felder überschreiben einen anderen
vorhandenen Kontakt nicht mehr. Der AST-Guard meldet neue Formulare ohne Hülle. Nachgebessert: In
der Mandatsübergabe blieb mit keep die Prüfbestätigung nach dem Speichern angekreuzt. Sie ist wieder
leer; die Bestätigung des Abschlusses hängt am gespeicherten Prüfstand.

**Nachweis:**

- `apps/web/src/components/__tests__/form-input-retention.test.tsx`: Ansprechpartner anlegen: Name,
  Telefon und abgewählter Login-Link bleiben; Terminanfrage im Portal. Vorher rot: 3 Fälle
  fehlgeschlagen, Eingaben nach Ablehnung leer; nachher grün (in dieser Prüfung erneut gelaufen,
  Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx`:
  Datenschutzangaben, Einwilligungsstand, neue GwG-Person, GwG-Ablehnung, Abwesenheit,
  Urlaubsantrag, Verifizieren, Einstellungen (8 Fälle). Vorher rot: expected [ 'Alt', '' ] to deeply
  equal [ 'Kanzlei Muster, Hauptstr. 1', …(1) ]; nachher grün (in dieser Prüfung erneut gelaufen,
  Altstand rot).
- `apps/web/src/app/staff/(protected)/calendar/__tests__/appointment-edit-save.test.tsx`: behält
  Titel und Auswahl nach einer Ablehnung. Vorher rot: expected [ 'Jahresgespräch', …(1) ] to deeply
  equal [ 'Neuer Titel', …(1) ]; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-speichern.test.tsx`:
  behält Aktennotiz und Kontrollkästchen nach einer Ablehnung. Vorher rot: Eingaben zurückgesetzt;
  nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/server/onboarding/__tests__/completion-action.test.ts`: lässt Telefon und Rolle
  stehen, wenn das Formular den Kontakt nicht vorbelegt hat. Vorher rot: Objekt enthielt phone,
  obwohl das Feld leer war; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`:
  Ansprechpartner-Schritt erneut geöffnet. Vorher rot: Telefon und Rolle leer statt vorbelegt;
  nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/formulare-zweiter-versuch.test.tsx`: 25 Formulare
  ohne bisherigen eigenen Fall: alle Felder ausfüllen, ablehnen, Verbindungsabbruch, gleiche Werte
  beim zweiten Versuch. Vorher rot gegen den Altstand: alle 25 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: behält
  Ausweistyp, Person, Angaben und Dateien nach einer Ablehnung. Vorher rot gegen den Altstand:
  PERSONALAUSWEIS, owner:1 und leere Nummer; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx`: verlangt
  nach dem Speichern für jeden Prüfstand eine neue Bestätigung. Vorher rot: beide Bestätigungen
  blieben angekreuzt; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-SCREENING-001`, `DSGVO-CONSENT-SNAPSHOT-001`,
`CLIENT-OFFBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Leert die Kanzlei im Onboarding ein vorbelegtes Feld ausdrücklich, wird es geleert.

**Rest:** fibu- und taxone-Seiten laut Auftrag ausgenommen.

### M80

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Formular-Reset setzt ein kontrolliertes select auf die erste freie Option, der
React-Zustand bleibt stehen.

**Änderung:** person-general-form und die übrigen genannten Formulare mit kontrollierten
Auswahlfeldern senden über die Hülle ohne automatischen Reset. Nach Erfolg im Reset-Modus rendert
die Hülle erneut, damit Anzeige und Zustand übereinstimmen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  PEP-Status bleibt nach einem allgemeinen Fehler gewählt und geht erneut mit. Vorher rot: expected
  'false' to be 'true'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/components/__tests__/form-input-retention.test.tsx`: Anfrage anlegen: Priorität und
  Vorlage bleiben und gehen unverändert erneut mit. Vorher rot: Auswahl zurückgesprungen; nachher
  grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx`: neue GwG-Person;
  Abwesenheit. Vorher rot: PEP 'false' statt 'true'; [ 'SICKNESS', '', '' ]; nachher grün (in dieser
  Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/formulare-zweiter-versuch.test.tsx`: Kontoabfrage,
  Rechtsträger ohne Registereintrag, Vollmacht. Vorher rot gegen den Altstand; nachher grün.

Regeln: `GWG-SCREENING-001`, `GWG-RISK-REVIEW-001`.

### M81

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der automatische Formular-Reset nach dem Speichern stellte das Häkchen auf den Stand
des Seitenaufbaus zurück, der React-Zustand blieb; das nächste Speichern sendete den alten Wert.

**Änderung:** Das Formular nutzt useActionForm mit afterSuccess „keep“ und wird nicht mehr
zurückgesetzt. Der Test speichert zweimal nacheinander und prüft das zweite FormData in beide
Richtungen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/tax-schedule-form.test.tsx`:
  Automatik aus- bzw. einschalten, speichern, Dauerfrist ändern, erneut speichern. Vorher rot: gegen
  die Formularfassung aus HEAD 5 failed, 1 passed; nachher grün.
- Bedienprobe im Chromium gegen den Entwicklungsserver im Container: Automatik aus, speichern, nur
  Dauerfrist ändern, speichern, neu laden. Vorher Formularfassung aus HEAD in eigener Kopie: 5 rot;
  nachher auto_request bleibt aus, Tage bleiben 14/5.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`.

### M82

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Das Datumsfeld speicherte und schloss beim ersten gültigen Zwischenstand, der Server
prüfte keine Jahresgrenzen.

**Änderung:** Die Eingabe bleibt ein Entwurf bis Enter oder Verlassen, Escape verwirft, Ablehnungen
werden angezeigt. Server und Felder nehmen nur Tage von 2000 bis 2099 an. Nachbesserung: Nach Enter
und Escape liegt der Fokus wieder auf der Fälligkeit statt am Seitenanfang; derselbe Tastendruck
öffnet das Feld nicht erneut.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: speichert
  erst mit Enter oder Verlassen, Escape verwirft. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 4 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  nimmt 0002, 0120, 1999 und 2100 nicht als Fälligkeit an. Vorher rot in der Gegenprobe (Korrektur
  in eigener Kopie zurückgenommen): 4 Fälle; nachher grün.
- `apps/e2e/tests/ui/workflow-due-date.spec.ts`: 24.01.2027 per Tastatur, Fokus nach Enter,
  Verlassen und Escape. Vorher rot vor der Nachbesserung: 6 Fälle, Feld ging durch denselben Enter
  wieder auf; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### M83

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Abgelehnte Action-Aufrufe in startTransition gelangen an die Fehlergrenze.

**Änderung:** lib/call-action.ts übersetzt fehlende Antworten in ein Fehlerergebnis und reicht
redirect und notFound durch. Rund 180 Aufrufe in Client-Komponenten sowie die Hülle nutzen es. Die
Meldung behauptet kein Scheitern, weil die Aktion trotz fehlender Antwort gelaufen sein kann.
Nachgebessert: Die Empfangsbestätigung eines Dokuments wertete die Fehlermeldung von callAction als
wahr und zeigte einen Verbindungsabbruch als bestätigt.

**Nachweis:**

- `apps/web/src/__tests__/verbindungsabbruch.test.tsx`: zehn Formulare, darunter Rechnung,
  Portal-Stammdaten, Bescheidstatus, Risikobewertung und BWA-Planung. Vorher rot: Unable to find an
  element with the text: Keine Bestätigung vom Server…; nachher grün (in dieser Prüfung erneut
  gelaufen, Altstand rot).
- `apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx`: Übermittlung ohne Antwort des
  Servers. Vorher rot: Meldung nicht gefunden; nachher grün (in dieser Prüfung erneut gelaufen,
  Altstand rot).
- `apps/web/src/app/portal/(protected)/forms/[id]/__tests__/filler.test.tsx`: zeigt einen
  Verbindungsabbruch als Meldung und behält die Antworten. Vorher rot: TypeError: Failed to fetch;
  nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx`: gilt ohne
  Antwort des Servers nicht als bestätigt; Ablehnung nennt den Grund. Vorher rot: 2 Fälle; nachher
  grün.
- `apps/web/src/__tests__/verbindungsabbruch.test.tsx`: Sachverhalt der Subsumtion. Vorher rot gegen
  den Altstand; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `INV-VAT-TOTALS-001`, `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Nach einem Update meldet der Aufruf, dass die Seite neu geladen werden muss.

**Rest:** Mit abgelehnter Action in jsdom und in Chromium geprüft, nicht mit einem echten 502 eines
Proxys.

### M84

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular behielt beim Wechsel des Datensatzes seine Eingaben, weil React dieselbe
Instanz weiterverwendete; gespeichert wurde aber unter der ID des neuen Datensatzes.

**Änderung:** Formular mit Schlüssel je Erklärung, sodass es für jeden Datensatz neu entsteht.
Zusätzlich behält die Aktion beim Bearbeiten Steuerart und Zeitraum des gespeicherten Datensatzes.
Dieselbe Ursache im Editor der Anforderungsvorlagen ist mit behoben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx`:
  zeigt und sendet nach „Erklärung erfassen“ bzw. einer anderen Erklärung die angeklickte Erklärung.
  Vorher rot: Schlüssel 2 Fälle, Aktion 1 Fall, Vorlagen 2 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  ändert Steuerart und Zeitraum einer gespeicherten Erklärung nicht. Vorher rot: Schlüssel 2 Fälle,
  Aktion 1 Fall, Vorlagen 2 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/request-templates/__tests__/editor.test.tsx`: lädt nach
  einer neuen bzw. anderen Vorlage die angeklickte Vorlage und sendet ihre ID. Vorher rot: Schlüssel
  2 Fälle, Aktion 1 Fall, Vorlagen 2 Fälle; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): „Erklärung erfassen“
  geöffnet, dann Stift bei KSt 2023: Werte der KSt 2023 angezeigt und unverändert gespeichert;
  ebenso Wechsel zwischen zwei Anforderungsvorlagen. Vorher nicht erneut im Browser am alten Stand
  gelaufen; nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`.

### M85

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** GET-Formulare bleiben bei einem Wechsel der Suchparameter montiert; Auswahlfelder und
Häkchen übernehmen neue Vorgabewerte dann nicht.

**Änderung:** Gemeinsames FilterForm mit key aus den aktiven Filterwerten; alle Filterformulare
außerhalb von fibu und Prüferzugang nutzen es. Das Zuweisungsformular der Mandantenpost folgt dem
gespeicherten Stand.

**Nachweis:**

- `apps/web/src/components/__tests__/filter-form.test.tsx`: Auswahl und Häkchen folgen neuen
  Filterwerten. Vorher rot: Gegenprobe ohne key, mit den Seitentests zusammen 7 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/__tests__/filter-reset.test.tsx`: Zurücksetzen leert
  Auswahl und Häkchen. Vorher rot: alter Filter bleibt stehen; nachher grün.
- `apps/web/src/app/staff/(protected)/inbox/__tests__/controls.test.tsx`: Zuweisung nach
  „Übernehmen“. Vorher rot: Feld bleibt leer statt der übernehmenden Person (Gegenprobe ohne key);
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx`:
  Filterfelder folgen den Suchparametern. Vorher rot: alter Filter bleibt stehen (Gegenprobe ohne
  key); nachher grün.

**Rest:** Geprüft per Re-Render in jsdom, nicht mit echter Navigation im Browser.

### M86

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Haken zur personellen Prüfung war aus dem gespeicherten Vermerk vorbelegt; jedes
Speichern galt damit als neue Prüfung, auch nach Austausch des Ergebnisses.

**Änderung:** Der Haken ist nie vorausgewählt, der bestehende Vermerk steht mit Tag und Person als
Text daneben. Nur ein neu gesetzter Haken schreibt Zeitpunkt und Person; ein anderes
Ergebnisdokument entfernt den Vermerk. Das Formular sendet den angezeigten Stand mit, ein überholter
wird abgewiesen. Geleerte Felder werden übernommen. Nachbesserung: Während eines laufenden Auftrags
lädt die Seite alle fünf Sekunden neu. (a) Ein schon gesetzter Haken galt danach dem neu erzeugten
Paket; er wird jetzt mit dem Ergebnis verworfen. (b) Das Neuladen übernahm den neuen Vergleichswert,
während das Formular noch alte Eingaben enthielt; das Speichern überschrieb dann die Notiz einer
anderen Person. Der Vergleichswert bleibt jetzt stehen, solange eigene Eingaben offen sind.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: wertet ein
  ausgetauschtes Ergebnisdokument als ungeprüft. Vorher rot: resultReviewedAt blieb gesetzt; nachher
  grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: lässt Prüfdatum und
  prüfende Person bei einer reinen Notizänderung stehen. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: setzt den
  Prüfvermerk nur bei ausdrücklicher neuer Bestätigung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: überschreibt mit
  einem überholten Formular nichts. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: übernimmt geleerte
  Felder und Versandangaben im offenen Status; lehnt eine Prüfbestätigung ohne Ergebnis ab. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx`: verwirft
  einen gesetzten Prüfhaken, sobald ein anderes Ergebnis vorliegt. Vorher rot: Haken blieb gesetzt;
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx`: sendet nach
  dem Neuladen nur dann den neuen Stand, wenn es keine fremde Eingabe überschreibt. Vorher rot:
  expected 08:02:00 to be 08:01:00; nachher grün.

Regeln: `DSGVO-REQUEST-EVIDENCE-001`.

### M87

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Formular-Editor speicherte Minimum und Maximum als freien Text ohne Prüfung.
Unlesbare Grenzen fielen erst beim Mandanten auf. Vorlagen aus der Zeit vor der Prüfung trugen
solche Grenzen weiter und ließen sich noch zuweisen; danach war der Stand eingefroren.

**Änderung:** Speichern der Vorlage prüft die Grenzen (bestätigt). Nachgebessert: Direkte Zuweisung,
Anforderung mit Formular, beide Workflow-Schritte sowie Anlage und Verteilung einer Kampagne lehnen
eine Vorlage mit unlesbaren oder vertauschten Grenzen ab und nennen das Feld. Gespeicherte Grenzen
ab einer Billion werden wieder gelesen.

**Nachweis:**

- `apps/web/src/server/forms/__tests__/formular-zuweisung-db.test.ts`: alle Zuweisungswege gegen
  PostgreSQL mit App-Rolle, mit „1.000“, „1,5“, „100 €“, „01.01.2024“. Vorher rot: 3 Fälle; jede der
  sechs Prüfungen einzeln ausgeschaltet: je 3 Fälle rot; nachher grün: 8 von 8.
- `apps/web/src/server/forms/__tests__/zahlen-und-grenzen.test.ts`: Lesen, Mängel und Meldung.
  Vorher rot: 10 Fälle; nachher grün: 23 von 23.
- `apps/web/src/app/staff/(protected)/forms/__tests__/save-template-action.test.ts`: Prüfung beim
  Speichern. Vorher Gegenprobe ohne Prüfung: 9 Fälle rot; nachher grün: 16 von 16.
- `apps/web/src/server/workflows/__tests__/year-end-db.test.ts`: Verteilung bleibt bei beschädigtem
  Snapshot lauffähig. Vorher mit strengem Lesen zwischenzeitlich 1 Fall rot; nachher grün: 6 von 6.

Regeln: `FORM-SCHEMA-SNAPSHOT-001`, `YEAR-END-CAMPAIGN-001`.

**Festlegung:** Schon zugewiesene Formulare und eingefrorene Stände werden nicht umgeschrieben. Eine
Kampagne mit unlesbaren Grenzen ist nach der Korrektur der Vorlage neu anzulegen.

### M88

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** clampInt wandelte fehlende Felder (null, leer) über Number() in 0 um und klemmte sie
auf 1 bzw. 0 statt die Vorgabe zu nehmen.

**Änderung:** Fehlende, leere oder unlesbare Angaben ergeben die Datenbankvorgaben 10 und 3. Bei
abgeschalteter Automatik behält der Server die gespeicherten Tage.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions.test.ts`: neue
  Terminart ohne Automatik, fehlende, leere und unlesbare Angaben. Vorher rot: 6 failed, 7 passed;
  nachher grün.
- Bedienprobe im Chromium gegen den Entwicklungsserver im Container: neue Terminart ohne Automatik
  speichern. Vorher Ausgangsfassung in eigener Kopie: 7 rot; nachher gespeichert werden 10 und 3
  Tage.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`.

**Rest:** Bereits gespeicherte 1/0 sind von einer bewussten Wahl nicht zu unterscheiden und bleiben.
Sichten: SELECT client_id, kind, auto_request, reminder_days_before, staff_lead_days FROM
tax_schedule_config WHERE active AND reminder_days_before = 1 AND staff_lead_days = 0;

### M89

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Beenden und Neustart eines Timers verlangten auch für den eigenen laufenden Eintrag
Zugriff auf dessen Mandanten.

**Änderung:** Der eigene laufende Eintrag lässt sich ohne Mandantenzugriff beenden, auch durch den
Start eines neuen Timers; geschrieben wird nur endedAt. Die Seite zeigt ihn neutral mit Stopp-Knopf.
Der bisherige Zugriffstest hielt die Blockade fest und wurde nach der Festlegung umgestellt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/time/__tests__/laufender-timer-db.test.tsx`: 6 Fälle gegen
  PostgreSQL als taxtronik_app: Anzeige neutral, Beenden, Neustart, gesperrter Mandant, Löschen,
  fremder Eintrag. Vorher rot: 3 failed | 3 passed; nachher grün: 6 passed.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte time/actions.ts. Vorher rot: 7
  failed; nachher grün: 11 passed.
- `apps/web/src/app/staff/(protected)/time/__tests__/laufender-timer-db.test.tsx`: Wechsel in den
  eingeschränkten Zugriffsmodus und Wegfall der eigenen Zuständigkeit bei laufendem Timer. Vorher
  Testlücke: Fälle fehlten; nachher grün: 11 passed.

Regeln: `ACCESS-CLIENT-MODE-001`.

**Festlegung:** Eigener laufender Eintrag darf ohne Mandantenzugriff beendet werden (nur endedAt),
Anzeige neutral.

### M90

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die TOTP-Prüfung lief ohne Zeittoleranz, obwohl Kommentar und Wiederholsperre von einem
Fenster davor und danach ausgingen.

**Änderung:** Die Prüfung nimmt jetzt 30 Sekunden Toleranz an (epochTolerance). Die Wiederholsperre
deckt die gesamte Gültigkeit eines Codes ab, ihre Kommentare stimmen mit dem Verhalten überein.

**Nachweis:**

- `apps/web/src/server/auth/__tests__/totp.test.ts`: Codes am Rand des Fensters davor und danach
  gültig, zwei Fenster entfernt ungültig. Vorher rot: 9 failed | 41 passed (beide Dateien); nachher
  grün.
- `apps/web/src/server/auth/__tests__/staff-login-ticket.test.ts`: Angriff: derselbe Code nach 1, 45
  und 89 Sekunden erneut verwendet. Vorher rot: siehe oben; nachher grün: Wiederholung abgelehnt.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte totp.ts. Vorher rot: 9 failed;
  nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: Sperrdauer 60 statt 90 Sekunden (Angriff:
  Code am Fensterrand erneut verwendet). Vorher rot: 1 failed; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Der Bestätigungscode der TOTP-Einrichtung wird nicht gesperrt und gilt im unmittelbar
folgenden Anmeldeschritt noch einmal. In ACCESS-TENANT-RLS-001 jetzt festgehalten.

### M91

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Client-Aufrufe verwarfen das ActionResult und setzten den Erfolgszustand immer.

**Änderung:** Rollen, Deaktivieren, Tätigkeitsbereiche und alle Nebenstellen werten das Ergebnis
aus: Die Ablehnung steht an der Stelle, die Auswahl bleibt offen oder springt auf den gespeicherten
Stand. Der AST-Guard meldet verworfene Ergebnisse, seine Ausnahmeliste dafür ist leer.
Nachgebessert: Der Benachrichtigungsschalter der Wiedervorlagen sprang ohne Meldung zurück. Der
Strukturtest meldet jetzt auch callAction-Ergebnisse, die ungelesen bleiben oder nur als
Wahrheitswert dienen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/users/__tests__/row-forms-ablehnung.test.tsx`: Rollen,
  Deaktivieren und Tätigkeitsbereiche nach Ablehnung. Vorher rot: 3 Fälle, keine Meldung (role
  "alert") gefunden; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx`: 30 Fälle zu den
  Nebenstellen. Vorher rot: 29 von 30 Fällen ohne Meldung; nachher grün (in dieser Prüfung erneut
  gelaufen, Altstand rot).
- `apps/web/src/__tests__/action-form-contract.test.ts`: jeder Aufruf fängt eine Ablehnung auf und
  wertet das Ergebnis aus. Vorher rot: 41 verworfene oder ungesicherte Aufrufe gemeldet; nachher
  grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx`: Benachrichtigungen zu
  Wiedervorlagen umschalten (Ablehnung und fehlende Antwort). Vorher rot: keine Meldung; nachher
  grün.
- `apps/web/src/__tests__/action-form-contract.test.ts`: kein Ergebnis von callAction bleibt
  ungelesen. Vorher rot: acknowledge-button.tsx:51 und notification-open-link.tsx:52 gemeldet;
  nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

**Festlegung:** administration.md:94-95 (Aktion schlägt sichtbar fehl) trifft jetzt zu und bleibt
unverändert.

**Rest:** Ein Fall in abgelehnte-aktionen war schon im Altstand grün.

### M92

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** requestMagicLink antwortet zum Schutz der Portal-Anmeldung immer gleich, und die
Kanzlei-Actions werteten den Ausgang nicht aus.

**Änderung:** Kanzlei-Aufrufe nutzen sendMagicLinkToContact und zeigen den Ausgang an: versendet,
nicht zugelassen, zu häufig angefordert, fehlgeschlagen. Die Checkbox hängt an der Freigabe des
Mandanten. Die öffentliche Anmeldung antwortet weiter einheitlich. Nachgebessert: Entzieht jemand
die Freigabe, während der Assistent offen ist, nennt der nächste Schritt jetzt, dass kein Link
versendet wurde. Vorher entfiel der angeforderte Versand ohne Hinweis.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: je
  Ausgang ein Fall in Akte und Onboarding. Vorher rot: 14 von 14 (mit N79); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: nennt
  im Assistenten eine seit dem Öffnen entzogene Freigabe. Vorher rot; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### M93

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** normalizeValue machte aus jedem unzulässigen Wert null, und das Formular sendete immer
alle Felder.

**Änderung:** Unzulässige Eingaben werden mit Feldname abgelehnt. Unveränderte Altwerte bleiben
stehen, auch wenn die Auswahloption geändert oder entfernt wurde; das Formular zeigt sie als nicht
mehr verfügbar. Deckt den Zusatz zu normalizeValue mit ab. Nachgebessert: Jedes Feld wird gegen den
geladenen Wert geprüft: Eine zwischenzeitliche Änderung am selben Feld führt zu einem Hinweis mit
Feldname statt zum Überschreiben. Ein nie beantwortetes, unberührtes Häkchen wird nicht mehr als
„Nein“ gespeichert. Optionen mit eigener Bezeichnung erscheinen in Formular und Akte mit dieser
Bezeichnung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/custom-fields-db.test.tsx`: Link
  ohne https, unlesbares Datum, entfernte Option, unveränderter Altwert. Vorher rot: 8 von 8;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/custom-fields-db.test.tsx`: vier
  Fälle: inzwischen geändertes Feld, inzwischen gesetztes Häkchen, gleichzeitige Änderung desselben
  Feldes, Bezeichnung in der Akte. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-custom-values.test.tsx`: Akte
  zeigt die Bezeichnung der Auswahl. Vorher nicht einzeln gemessen; nachher grün.

**Festlegung:** Keine Warnung beim Entfernen einer Option: Der Wert bleibt beim Mandanten erhalten.

### M94

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Editor für eigene Felder wandelte den Optionstext bei jedem Tastendruck in eine
Liste und zurück; Zeilenumbruch und Leerzeichen gingen dabei verloren.

**Änderung:** Der Zustand hält den eingegebenen Text; umgewandelt wird beim Speichern. parseOptions
und optionsToText liegen in lib/auswahl-optionen.ts und gelten auch für den Formular-Editor.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/custom-fields/__tests__/editor.test.tsx`: Optionen
  zeilenweise tippen und speichern. Vorher Gegenprobe mit dem Editor aus HEAD: 2 Fälle rot; nachher
  grün.

### M95

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** normalize() hielt jeden fehlenden Block für ein veraltetes Layout und lief auch beim
Schreiben.

**Änderung:** Bewusst entfernte Blöcke werden mitgespeichert; beim Lesen kommen nur wirklich
unbekannte Blöcke hinzu. Der Rücksetzfall gilt nur noch für Layouts ohne diese Angabe.

**Nachweis:**

- `apps/web/src/server/settings/__tests__/client-layout-db.test.ts`: Schreiben und Lesen mit 11, 10
  und 9 Blöcken, Altlayout, neuer Block. Vorher rot: 6 von 8; nachher grün.

### M96

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** testN8nEndpoint schrieb verificationOk und healthOk, ohne zu beachten, dass die
Test-URL geprüft wurde.

**Änderung:** Ein Test über die Test-URL speichert nichts und zeigt nur sein Ergebnis. Routen ohne
taxtronik.ping haben keinen Prüfstatus; Einrichtungsfortschritt und Anzeige folgen dem. Eine
Migration verwirft Prüfergebnisse, die von einer Test-URL stammen können.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: Prüfstatus
  der Produktionsroute: gestörte und intakte Produktion bleiben nach einem Test der Test-URL
  unverändert (samt Alarmbedingung). Vorher rot (Lauf vor der Behebung: 18 failed, 2 passed);
  nachher grün.
- `packages/db/src/__tests__/n8n-bestand-migration.test.ts`: verwirft Prüfergebnisse, die von der
  Test-URL stammen können. Vorher neu mit der Migration; nachher grün.

**Festlegung:** Wie festgelegt: Ein Test über die Test-URL ändert den Prüfstatus der
Produktionsroute nie.

### M97

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Tenant-Schleife hatte keinen Fehlerabfang, und der Rückstand wurde erst nach ihr
gemeldet.

**Änderung:** Behebung hält. Ergänzt ist der bisher fehlende Regressionstest gegen PostgreSQL mit
echter Kette: Die erste Kanzlei hat einen gebrochenen Vorgängerhash, die zweite wird trotzdem
archiviert, der Rückstand nach dem letzten Versuch gemeldet.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/audit-rotate-isolation-db.test.ts`: archiviert die folgende
  Kanzlei und meldet den Rückstand nach dem letzten Versuch. Vorher rot in der Gegenprobe (Quelle
  auf HEAD): AUDIT_ARCHIVE_CHAIN_INVALID: prev_hash zeigt nicht auf vorigen this_hash; nachher grün.
- `apps/worker/src/jobs/__tests__/audit-rotate.test.ts`: ganze Datei (36). Vorher rot in der
  Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `AUDIT-ARCHIVE-001`.

**Rest:** Object Store und Redis liegen im Test im Speicher. Scheitert ein Lauf endgültig, zeigt die
Jobübersicht als Rückstand weiter das letzte erfolgreiche Ergebnis; Hinweis und Mail nutzen die
aktuellen Zahlen.

### M98

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Fehler wurden je Tenant abgefangen und nur ins Ergebnis geschrieben; BullMQ sah einen
erfolgreichen Job, die konfigurierten Wiederholungen griffen nie.

**Änderung:** Wiederholung mit echter BullMQ-Queue nachgestellt: Kanzlei A scheitert an der TSA, B
wird gesiegelt, der Job endet nach drei Versuchen als failed. Nachgebessert: Der Restore-Drill
meldet einen Befund sofort, auch wenn im selben Lauf eine andere Kanzlei abbricht, und
Abbruchhinweise (Drill und Audit-Prüflauf) haben einen eigenen Schlüssel, damit sie keinen
ungelesenen Befund überschreiben.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts`: meldet einen Kettenbruch sofort,
  auch wenn die Prüfung eines anderen Tenants abbricht. Vorher rot: Hinweis fehlte; nachher grün.
- `apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts`: meldet die abgebrochene Prüfung
  eines Tenants nach dem letzten Versuch. Vorher rot: Hinweis unter dem Schlüssel des Befunds;
  nachher grün.
- `apps/worker/src/jobs/__tests__/audit-verify-check-failure-db.test.ts`: ersetzt einen ungelesenen
  Kettenbefund nicht durch einen späteren Abbruch. Vorher rot: Befund überschrieben; nachher grün.
- eigene Probe (nicht im Repo): evidence-seal über BullMQ und Redis: A scheitert, B gesiegelt,
  failed nach 3 Versuchen; isFinalAttempt [false, false, true]. Vorher rot mit altem
  evidence-seal.ts: Job galt als erfolgreich; nachher grün.
- apps/worker/src/jobs/**tests**/evidence-seal.test.ts, tax-news-fetch.test.ts: ganze Dateien (10,
  7). Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`, `AUDIT-VERIFY-ALERT-001`, `BACKUP-DRILL-INTEGRITY-001`.

**Rest:** In der Queue-Probe scheiterte die TSA an der Adressprüfung (direkte IP), nicht an einer
503-Antwort. Kein Lauf mit echter externer TSA und echtem pg_restore.

### M99

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der S3-Vorabtest löste das AWS-SDK ab dem aktuellen Verzeichnis auf, brauchte node im
PATH und wertete jeden Fehler als veraltete Zugangsdaten.

**Änderung:** Der Vorabtest läuft aus dem Repo-Verzeichnis und verlangt node. SeaweedFS wird nur bei
InvalidAccessKeyId, SignatureDoesNotMatch, AccessDenied oder NoSuchBucket neu geladen; sonst bricht
der Lauf ab und lässt SeaweedFS unverändert. taxtronik ergänzt /usr/local/bin im PATH, damit laufen
auch schon eingerichtete Cron-Zeilen.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`:
  test_s3_preflight_reloads_seaweedfs_only_for_credentials_or_buckets. Vorher rot: S3 preflight
  'gueltig': expected 'fertig', got 'reload'; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_scheduled_backup_finds_host_tools_with_the_cron_environment.
  Vorher rot: cron run does not search /usr/local/bin: /usr/bin:/bin; nachher grün.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): gültige Zugangsdaten, PATH=/usr/bin:/bin, Aufruf aus /.
  Vorher Command node nicht gefunden; nachher Sicherung lokal und im Bucket.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): SeaweedFS mit altem Schlüssel. Vorher nicht einzeln
  gefahren; nachher SignatureDoesNotMatch, SeaweedFS neu geladen, Sicherung gelungen.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Object Store nicht erreichbar. Vorher nicht einzeln
  gefahren; nachher ECONNREFUSED, Abbruch, SeaweedFS unverändert.
- `scripts/tests/ops-lib.test.sh`: beide Preflight-Fälle mit alter backup.sh und altem taxtronik
  (Gegenprobe). Vorher rot; nachher grün.

**Rest:** Nicht mit einem laufenden cron-Dienst geprüft, nur mit dessen Umgebung (env -i, kurzer
PATH, /bin/sh).

### M100

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Für den EntryPoint websecure war kein readTimeout gesetzt; Traefik v3 bricht das Lesen
einer Anfrage nach 60 Sekunden ab.

**Änderung:** Keine weitere Änderung.

**Nachweis:**

- Isolierter Traefik v3.7.19 mit echter gerenderter Konfiguration: Upload 25 MB mit 320 kB/s. Vorher
  alt: Abbruch nach 60,1 s (499); nachher neu: 200 nach 86,4 s.
- `scripts/tests/traefik-upload.test.mjs`: Lesezeitlimit. Vorher ; nachher grün.

**Festlegung:** 300 s laut Festlegung.

### M101

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** validate_restore_args prüfte weder --confirm-overwrite noch die Datei; pnpm wechselt
nach apps/web, ein relativer Pfad lief dort ins Leere.

**Änderung:** Beides wird vor Marker und Dienststopp geprüft, der Pfad wird absolut. Zusätzlich lädt
und prüft der Produktionsrestore den Dump vollständig, solange der Betrieb läuft; eine unbrauchbare
Quelle ändert keinen Betriebszustand. Der Rückweg nach einem gescheiterten Restore steht in
disaster-recovery.md 3.5. Nachbesserung: Release-Vertrag und Compose-Konfiguration werden vor der
Startsperre geprüft (compose config). Der Vermerk über eine abgebrochene Migration entfällt erst mit
dem erfolgreichen Restore.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_production_restore_argument_errors_change_no_state. Vorher
  rot: production restore accepted invalid arguments: ohne-bestaetigung; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_restore_resolves_file_in_the_callers_directory. Vorher rot:
  relativer Pfad unverändert weitergereicht; nachher grün.
- `scripts/tests/ops-lib.test.sh`:
  test_production_restore_checks_the_source_before_stopping_writers. Vorher rot: production restore
  accepted an unusable source; nachher grün.
- `apps/web/src/server/backup/__tests__/restore.test.ts`: requires --confirm-overwrite for the
  production target. Vorher nicht rot gesehen: nach der Parser-Änderung ergänzt; nachher grün.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Produktionsrestore ohne .taxtronik.state. Vorher Startsperre
  gesetzt, Migrationsvermerk gelöscht, danach deploy gesperrt; nachher Abbruch ohne Marker und
  Stopp, deploy frei.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): pg_restore scheitert nach dem Stopp. Vorher
  Migrationsvermerk gelöscht; nachher Vermerk bleibt, Startsperre pending, Wiederholung gelingt.
- `scripts/tests/ops-lib.test.sh`: test_production_restore_checks_the_compose_contract_first. Vorher
  rot; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_failed_production_restore_also_leaves_writers_stopped.
  Vorher rot; nachher grün.
- `scripts/tests/ops-lib.test.sh`: die drei Fälle zu Argumenten, Pfad und Quelle mit alter
  restore.sh (Gegenprobe). Vorher rot; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Sind Datenbank oder Object Store beim Aufruf nicht erreichbar, folgt die Quellprüfung erst
nach dem Stopp (mit Hinweis).

### M102

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Abruf forderte Kopfdaten für lastUid+1:* an und brach nur die eigene Schleife nach
zehn Treffern ab; der nächste Stapel kam erst im nächsten Fünf-Minuten-Lauf.

**Änderung:** Zuerst nur UID SEARCH, Kopfzeilen und Inhalte dann je Stapel zu zehn. Ein Lauf
arbeitet Stapel ab, bis der Rückstand weg oder das Zeitbudget (4 Minuten, unter allen fälligen
Postfächern aufgeteilt) verbraucht ist. Der Fehler eines Postfachs beendet den Lauf der übrigen
nicht mehr. Nachprüfung: Derselbe fehlende error-Listener betraf auch den Rückstandslauf: Verstummte
der Server mitten im Stapel, endete nach 30 Sekunden der Worker-Prozess. Behoben, der Lauf endet mit
Hinweis am Postfach und setzt danach fort.

**Nachweis:**

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: arbeitet 100 Mails in einem Lauf ab und lädt
  jeden Kopfdatensatz einmal. Vorher rot: lastUid 10 statt 100; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: holt ohne neue Nachrichten keine Kopfdaten.
  Vorher rot: Abfrage bis Infinity; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: beendet den Lauf bei erschöpftem Zeitbudget
  nach einem Stapel und setzt fort. Vorher rot: 25 statt 10 Kopfdatensätze geladen; nachher grün.
- `apps/worker/src/jobs/__tests__/mailbox-poll.test.ts`: alle 4 Fälle (Budgetaufteilung, überzogenes
  Budget, Fehler eines Postfachs, einzelne Kanzlei). Vorher rot: 4 von 4 mit der alten expansion.ts;
  nachher grün.

Regeln: `MAIL-INBOX-001`.

**Rest:** Gemessen an der Attrappe mit 4.000 Mails (45 Sekunden Budget: 687, 1.317 und 1.857 Mails
nach drei Läufen, eine UID-Suche je Lauf, keine doppelten Zeilen), nicht an einem echten Postfach.

### M103

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Prisma übersetzt _count in findMany in eine Gruppierung der ganzen Kindtabelle.

**Änderung:** countsBy zählt per groupBy nur für die IDs der geladenen Seite. Alle Listen und die
beiden CSV-Exporte sind umgestellt, ein Guard sperrt _count in findMany. Messung mit Massendaten
(Median): Mandantenliste 860 auf 37 bis 48 ms, Anforderungsliste 136 auf 35 bis 54 ms,
Wiedervorlagen 893 auf 83 bis 129 ms.

**Nachweis:**

- `apps/web/src/server/db/__tests__/listenzaehler-db.test.tsx`: Zähler ohne Papierkorb, ehemalige
  Kontakte und gesperrte Folgetickets. Vorher kein Rotlauf: sichert gleiche Zählwerte bei der
  Umstellung; nachher grün.
- `apps/web/src/__tests__/list-count-guard.test.ts`: erkennt _count in findMany; keine Fundstelle
  übrig. Vorher rot: 19 Stellen im Ausgangsstand 743580e6; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`.

**Rest:** Die Dokumenttypenseite braucht im Massenbestand weiter rund 200 ms, weil sie alle
Dokumente zählt.

### M104

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Kein Index in Zeitreihenfolge, und der Planer schätzte die Policy-Bedingungen auf
weniger Treffer als angezeigte Zeilen; er las und prüfte deshalb den ganzen Bestand.

**Änderung:** Index (tenant_id, staff_id, created_at DESC). notification_select und
notification_update unterscheiden die Akteursart mit CASE und prüfen Akteursart und Aktivstatus als
(SELECT ...) einmal je Anweisung, Bedingungen gleich. /staff/notifications lädt offene und gelesene
Hinweise getrennt in einem Lesestand. Prüfung: Eigene und kanzleiweite Hinweise werden getrennt über
den neuen Index (tenant_id, staff_id, created_at) gelesen, der Zähler endet an der Anzeigegrenze,
„Alle als gelesen“ läuft in Portionen. Sichtbare Zeilen der umgeformten Policies für 46
Kombinationen aus Akteur, Kanzlei und Zugriffsmodus unverändert.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: 4 Fälle mit 4.000
  gelesenen, 500 fremden und 3 offenen Hinweisen: gelesene Tabellenzeilen für Glocke,
  Dashboard-Kachel, Zähler und Übersicht. Vorher rot: Glocke, Kachel und Übersicht lesen 4.006,
  4.003 und 4.006 Zeilen (Zähler war schon grün); auch mit dem Index allein rot; nachher grün.
- `apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx`: offene zuerst,
  gelesene füllen auf 100 auf, getrennte Abfragen, ein Lesestand. Vorher rot: 2 von 7 nach der
  Codeänderung, Erwartungen an die zwei Abfragen angepasst; nachher grün.
- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: 8 Fälle an gut
  7.000 Hinweisen: vier Lesewege, wenige eigene, 2.500 offene, Schließen eines Vorgangs, „Alle als
  gelesen“ in Portionen. Vorher rot: 531 bis 6.606 gelesene Zeilen statt höchstens 250, Zähler 2.500
  statt 100; später eingetroffener Hinweis mitmarkiert; nachher grün.
- `apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx`: getrennte
  Empfängerkreise, genaue Zahl bis 999, danach 999+. Vorher Attrappe und neuer Fall, nicht gegen den
  alten Stand gelaufen; nachher grün.
- `apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts`: Portionen, Stand
  beim Klick, nichts offen. Vorher neue Fälle, nicht gegen den alten Stand gelaufen; nachher grün.
- `apps/web/src/app/api/staff/notifications/recent/__tests__/route.test.ts`: Attrappe an die
  getrennten Abfragen angepasst, Zählgrenze. Vorher nicht gegen den alten Stand gelaufen; nachher
  grün.
- `apps/web/src/app/api/staff/notifications/count/__tests__/route.test.ts`: Attrappe an die
  getrennten Abfragen angepasst, Zählgrenze. Vorher nicht gegen den alten Stand gelaufen; nachher
  grün.
- `apps/web/src/server/settings/__tests__/layout-settings.test.ts`: Attrappe an die getrennten
  Abfragen angepasst, Zählgrenze. Vorher nicht gegen den alten Stand gelaufen; nachher grün.
- `apps/web/src/components/__tests__/notifications-bell.test.tsx`: Zählgrenze in Name, Plakette und
  Liste; kein Zuwachs nach dem Lesen an der Grenze. Vorher neue Fälle, nicht gegen den alten Stand
  gelaufen; nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.

**Festlegung:** Gelesene Hinweise stehen in der Übersicht nach Entstehung, neueste zuerst. Die
Glocke zeigt wie bisher ab 100 „99+“, jetzt auch im Namen und in der Liste; die Übersicht nennt die
genaue Zahl bis 999, danach „999+“. Der Zeitpunkt des jüngsten offenen Hinweises bleibt genau.

**Rest:** Messwerte im Eintrag „Zusatz“.

### M105

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Mandantenanlage war zweimal programmiert; Doppelwarnung und PLZ-Prüfung gab es nur
in der Schnellanlage.

**Änderung:** Schema, Zuständigkeits- und Doppelprüfung, Anlage und Audit liegen im gemeinsamen
Dienst server/clients/create.ts. Beide Actions sind dünne Hüllen, das Onboarding hat „Trotzdem
anlegen“ und dieselben Eingabegrenzen. databaseErrorInfo nennt den Indexnamen auch unter RLS, damit
die doppelte Mandantennummer am Feld erscheint. Nachgebessert: Die Dublettensuche vergleicht Name
und E-Mail zeichengenau; „%“, „_“ und „\“ wirkten als Platzhalter der Datenbank. Eine vergebene
DATEV- oder Addison-Nummer erscheint bei Anlage und Bearbeitung am Feld. Derselbe Fehler im
Kontaktexport und bei den GwG-Personenordnern ist mit behoben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts`: je sieben Fälle
  für Schnellanlage und Onboarding. Vorher rot: 12 von 14 (mit N1); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/__tests__/create-client-actions.test.ts`:
  Doppelprüfung auf beiden Wegen. Vorher erweitert; nachher grün.
- `packages/db/src/__tests__/database-error-classification.test.ts`: Indexname unter RLS. Vorher rot
  (Erkennung entfernt); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts`: vergleicht
  wörtlich; vergebene Nummer am Feld (beide Wege). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx`: vergebene
  Nummer beim Bearbeiten am Feld. Vorher rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: ordnet Telefonnotizen und
  Übergabehinweise zeichengenau zu. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts`:
  GwG-Personenordner zeichengenau. Vorher rot; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`, `ACCESS-STAFF-PERMISSION-001`, `DSGVO-CONTACT-EXPORT-001`.

### N1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Doppelwarnung nannte den Namen des Treffers ohne Zugriffsprüfung.

**Änderung:** Die Suche bleibt kanzleiweit. Der Name erscheint nur bei eigenem Zugriff, sonst eine
neutrale Warnung mit Verweis an die Kanzleileitung. Nachgebessert: Mit „P%“ in Name oder E-Mail
ließen sich Name und Adresse eines vertraulichen Mandanten schrittweise erraten; der zeichengenaue
Vergleich (M105) schließt das.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts`: vertraulicher
  Treffer ohne Namen, eigener Treffer mit Namen, auf beiden Wegen. Vorher rot: 12 von 14 (mit M105);
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts`: vergleicht Name
  und E-Mail-Adresse wörtlich. Vorher rot; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`.

**Festlegung:** Die neutrale Warnung lässt erkennen, dass ein Treffer besteht. Ein unbemerkter
Doppel-Mandant wäre der größere Schaden.

### N2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** keepPassword übernahm das gespeicherte Passwort ohne Vergleich von Server und
Benutzername.

**Änderung:** Speichern und Testversand lehnen „beibehalten“ ab, wenn Server oder Benutzername vom
gespeicherten Zugang abweichen (Groß-/Kleinschreibung und Leerzeichen beim Server zählen nicht, Port
und Verschlüsselung dürfen wechseln). Im Formular schaltet ein anderer Zugang, auch über die
Schnellwahl, das Beibehalten ab und verlangt das neue Passwort.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: gibt das
  Passwort nicht an ein neues Ziel: anderer Server / anderer Benutzername. Vorher rot: {ok:true}
  statt Ablehnung; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-form.test.tsx`: verlangt nach
  der Schnellwahl eines anderen Anbieters ein neues Passwort; bei anderem Benutzernamen. Vorher rot:
  alle 5 Fälle scheiterten am alten Formular, weil es das Passwort selbst erwartete; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: gibt das
  Passwort nicht an ein neues Ziel: anderer Server / anderer Benutzername; mit Code vom Basisstand
  (Containerkopie). Vorher rot; nachher grün.

Regeln: `AUDIT-HASH-CHAIN-001`.

**Rest:** Ein anderer Port auf demselben Server behält das Passwort weiter (gleicher Betreiber,
bewusst so).

### N3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die unveränderlichen Fassungen waren nicht in der Feldliste; Trigger und fehlende
Rechte sperrten jede Änderung durch die App-Rolle.

**Änderung:** Neue Funktion app.anonymize_client_form_revisions(uuid) ersetzt nur answers durch
{"anonymized":true}. Sie prüft Tenant, aktive Admin-/Partner-Rolle, natürliche Person,
Anonymisierungsvermerk und Fristablauf selbst; der Trigger lässt nur dieses Zielbild zu.
review_notes wird geleert. Die übrigen Tabellen sind im Register und im Konzept 4.3 einzeln
entschieden.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest. Vorher rot:
  Name nach bestätigter Anonymisierung noch in form_submission (review_notes) und
  form_submission_revision; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  verweigert das Ersetzen ohne Anonymisierungsvermerk und ohne berechtigte Rolle. Vorher rot:
  function app.anonymize_client_form_revisions(uuid) does not exist; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  lässt auch dem Tabelleneigentümer nur das exakte Zielbild. Vorher rot; nachher grün.

Regeln: `DSGVO-MANDATE-ANONYMIZATION-001`, `FORM-SCHEMA-SNAPSHOT-001`.

**Festlegung:** Revisionen nach Fristablauf über eine eng begrenzte DB-Funktion anonymisieren.

### N4

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Weder die Stammdatenaktion noch der Offboarding-Abschluss widerriefen offene
Einladungen, und kein Einladungspfad prüfte das Mandatsende.

**Änderung:** Beide Wege widerrufen offene Einladungen in derselben Transaktion mit dem Grund
„Mandat beendet“. Ausstellen, Laden, Zwischenspeichern, Upload und Einreichen verlangen ein
laufendes, nicht anonymisiertes Mandat. Die GwG-Seite nennt den Grund am gesperrten Knopf.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: widerruft offene Einladungen und
  verweigert neue, bis das Mandat wieder läuft. Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entwertet eine noch offene
  Einladung aus der Zeit vor dieser Regel beim Öffnen. Vorher rot gegen den alten Stand; nachher
  grün.
- `apps/web/src/server/mandate-expansion/__tests__/service.test.ts`: sets the reviewed actual date
  and returns contacts for additional revocation. Vorher rot: kein Widerruf; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: sperrt neue
  Einladungen nach dem Mandatsende mit Grund. Vorher rot: Grund fehlt; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: widerruft offene Einladungen
  auch mit dem Abschluss der Mandatsübergabe. Vorher rot mit altem offboarding.ts; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `CLIENT-MANDATE-LIFECYCLE-001`, `CLIENT-OFFBOARDING-001`.

**Festlegung:** Festlegung umgesetzt. Maßgeblich ist ein gesetztes Mandatsende. Eine Wiederaufnahme
belebt widerrufene Einladungen nicht. allowActive ändert sich bei einer Freigabe nach dem
Mandatsende nicht.

### N5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Mailweg prüfte nicht, ob die Anforderung persönlich an einen Kontakt gerichtet ist,
und löste request.responded nicht aus.

**Änderung:** Persönliche Anfragen weist der Mailweg für jeden Absender mit 422
personal_request_portal_only ab. request.responded entsteht nach dem Commit, nicht bei
Wiederholungen. app.interaction_request antwortet dafür auch dem Systemkontext der eigenen Kanzlei.

**Nachweis:**

- `apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts`: fremder und eingeladener Kontakt per
  Mail, Antwort im Portal danach möglich (App-Rolle). Vorher rot: „expected { status: 200,
  duplicate: false } to deeply equal { status: 422, … }“; nachher grün.
- `apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts`: request.responded wie im Portal.
  Vorher rot: „expected [] to deeply equal [ [ 'request.responded', …] ]“; nachher grün.
- POST /api/n8n/request-inbound mit gültiger Signatur (eigener Server und Datenbank): fremder und
  eingeladener Kontakt, normale Anforderung, unbekannter Absender. Vorher rot in der Gegenprobe
  (Behebung in eigener Kopie zurückgenommen): Kontaktbindung 1, Ereignis 1 und 1 Fall; nachher 422
  personal_request_portal_only und OPEN; normal 200, RESPONDED und request.responded in n8n_outbox;
  unbekannt 422.

Regeln: `CLIENT-FEEDBACK-001`, `TAX-NOTICE-DECISION-001`, `REQ-LIFECYCLE-001`.

**Festlegung:** Auch die eingeladene Person wird per Mail abgewiesen: Der Absender einer E-Mail
belegt sie nicht. Bescheid-Rückfragen laufen über dieselbe Prüfung.

### N6

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Fälligkeit automatischer Anforderungen ist UTC-Mitternacht; die Abfragen verglichen
sie mit der aktuellen Uhrzeit.

**Änderung:** Überfällig ist eine Anforderung ab dem Berliner Kalendertag nach ihrer Fälligkeit
(ueberfaelligVor, tageUeberfaellig). Bestandswerte bleiben unverändert gültig.

**Nachweis:**

- `apps/web/src/server/n8n/__tests__/operations-db.test.ts`: Fälligkeitstag 09:00 leer, Folgetag mit
  1 Tag. Vorher rot (einer der vier Fehler aus dem Lauf zu M12); nachher grün.
- `apps/web/src/app/staff/(protected)/reports/__tests__/ueberfaellige-anforderungen-db.test.ts`:
  Tagesgrenze um 23:30 UTC und Umstellungstag. Vorher rot: 2 failed, 2 passed; nachher grün.
- `apps/web/src/server/requests/__tests__/ueberfaellig.test.ts`: 13 Fälle Winter, Sommer, beide
  Umstellungstage. Vorher neu (Datei gab es nicht); nachher grün.
- Probe der Prüfung (nicht im Repo, echte Actions, App-Rolle, gestellte Uhr): n8n-Route am
  11.01.2027 um 08:00, 22:59 und 23:30 UTC und am 12.01.2027. Vorher Ausgangsstand: am
  Fälligkeitstag mit 0 Tagen gemeldet; nachher am Fälligkeitstag leer, ab 23:30 UTC (Folgetag in
  Berlin) mit 1 Tag.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`, `TAX-CONTROL-STATUS-001`.

### N7

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Werktage wurden in Ortszeit gezählt; bei der Herbstumstellung fiel der letzte
Urlaubstag weg.

**Änderung:** Gezählt wird auf den UTC-Kalendertagen der gespeicherten Daten. Feiertage zählen
unverändert mit.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Anträge über
  Herbst- und Frühjahrsumstellung bei TZ=Europe/Berlin. Vorher rot: expected 9 to be 10; nachher
  grün: 22 passed (Datei).
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte absences/actions.ts (mit N8). Vorher
  rot: 7 failed; nachher grün.

Regeln: `ABSENCE-CALENDAR-001`.

**Festlegung:** Feiertage zählen weiter als Werktage; nur der Umstellungsfehler ist behoben.

**Rest:** Bereits gespeicherte Werktagszahlen werden nicht nachgerechnet: Die Container laufen in
UTC, dort trat der Fehler nicht auf; der Wert dient nur der Anzeige.

### N8

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim Beenden wurde der UTC-Tag statt des Berliner Kalendertags gespeichert.

**Änderung:** Das Ende ist der Berliner Kalendertag und liegt nie vor dem Beginn.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Beenden mit
  gestellter Uhr um 00:30 und 01:59 Uhr Berlin, Winter und Sommer; Meldung für morgen sofort
  beendet. Vorher rot: expected 2026-12-20 to deeply equal 2026-12-21; nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte absences/actions.ts (mit N7). Vorher
  rot: 7 failed; nachher grün.

Regeln: `ABSENCE-CALENDAR-001`.

### N9

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Vertretungssicht und Teammeldungen fragten nicht nach dem Kontostatus; offene Meldungen
deaktivierter Personen enden nie.

**Änderung:** Beide Abfragen der Vertretungssicht und die offenen Teammeldungen nehmen nur aktive
Konten. In den letzten 30 Tagen beendete Meldungen bleiben sichtbar. „Entschieden von“ nennt auch
deaktivierte Personen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Person mit
  Urlaub und offener Meldung wird deaktiviert. Vorher rot: Vertretungssicht zeigt 2 Einträge statt
  []; nachher grün.
- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Name der
  entscheidenden Person nach deren Deaktivierung. Vorher rot: 1 failed | 21 passed, „entschieden von
  Person leitung“ fehlt; nachher grün: 22 passed.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte coverage.ts. Vorher rot: 1 failed;
  nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte absences/page.tsx (mit N77). Vorher
  rot: 3 failed; nachher grün.

Regeln: `ABSENCE-CALENDAR-001`, `ACCESS-CLIENT-MODE-001`.

### N10

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Beschreibung der Wiedervorlage verwendete den Zeitpunkt der Übernahme.

**Änderung:** Die Beschreibung nennt den Berliner Kalendertag, an dem die Telefonnotiz erfasst
wurde.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/phone-notes/__tests__/telefonzettel-db.test.tsx`: Notiz vom
  14.12. (auch 23:30 UTC, also 15.12. Berlin) später übernommen. Vorher rot: 6 failed | 1 passed
  (ganze Datei, mit N39 und Zusatz b); nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte phone-notes/actions.ts. Vorher rot:
  2 failed; nachher grün.

Regeln: `REMINDER-TICKET-001`.

### N11

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Schleifen über Kanzleien und Datensätze fingen Fehler nicht je Durchgang ab; der erste
Fehler beendete den Lauf für alle folgenden.

**Änderung:** Alle Schleifen gelesen und die Regressionstests gegen den alten Stand rot gesehen. Nur
der Kommentar in tenant-run.ts behauptete einen Alarm, den es für fehlgeschlagene Jobs nicht gibt;
berichtigt.

**Nachweis:**

- `apps/worker/src/__tests__/tenant-run.test.ts`: ganze Datei (5). Vorher neu mit dem Baustein;
  nachher grün.
- apps/worker/src/jobs/**tests**/tax-deadline-materialize.test.ts, poa-expiry-check(-db).test.ts,
  invoice-overdue-check(-db).test.ts, pdf-page-count-backfill.test.ts,
  mail-outbox-retention.test.ts, update-check.test.ts, workflow-n8n-dispatch.test.ts,
  workflow-feedback.test.ts, workflow-auto-resume.test.ts, tcms-nachrichten-zustellen.test.ts,
  gwg-object-lock-extend.test.ts, storage-orphan-cleanup.test.ts, sanctions-refresh.test.ts,
  portal-inbox-cleanup(-db).test.ts, mailbox-poll.test.ts: Isolation je Kanzlei bzw. Datensatz.
  Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.
- `packages/tax/src/__tests__/materialize.test.ts`: ganze Datei (30). Vorher rot in der Gegenprobe
  (Quelle auf HEAD); nachher grün.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`, `POA-LIFECYCLE-001`, `GWG-REVERIFICATION-VALIDITY-001`,
`INV-DUE-OVERDUE-001`, `WORKFLOW-LIFECYCLE-001`.

### N12

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** dueDate ist eine DATE-Spalte; gespeichert wurde ein Zeitpunkt, den Prisma als UTC-Tag
schreibt. Exportnamen und Tagesgrenzen nutzten toISOString().

**Änderung:** Fälligkeiten rechnen mit dem Berliner Kalendertag, Dateinamen und die Rahmen der
Quantenlos-Ziehung ebenso.

**Nachweis:**

- `apps/web/src/app/api/staff/__tests__/export-dateinamen.test.ts`: sechs Exporte kurz nach Berliner
  Mitternacht. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 4 von 6 Fällen rot (die
  übrigen zwei hatten andere Pakete umgestellt); nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/delegate.test.ts`: rechnet die Standardfälligkeit in Berliner
  Kalendertagen. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: ein Tag zu früh;
  nachher grün (eigener Lauf).
- `apps/web/src/server/risk/__tests__/los-db.test.ts`: grenzt beide Rahmen nach Berliner
  Kalendertagen ab. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: LosRahmenLeerError;
  nachher grün (eigener Lauf).
- `apps/web/src/lib/gwg/__tests__/identity-ocr.test.ts`: zählt den heutigen Tag nach Berliner
  Kalender. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 1 von 17 Fällen rot; nachher
  grün (eigener Lauf).
- `apps/web/src/components/mandate-expansion/__tests__/gwg-structure-panel.test.tsx`: nennt die
  Prüfung mit dem Berliner Kalendertag ihrer Anlage. Vorher Gegenprobe in eigener Kopie mit Stand
  vor dem Paket: rot; nachher grün (eigener Lauf).
- `apps/web/src/server/dsgvo/__tests__/export-download.test.ts`: benennt die Datei wie der frühere
  Browser-Download. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: Vortag im
  Dateinamen; nachher grün (eigener Lauf).

Regeln: `TCMS-SAMPLE-PROOF-001`, `GWG-BENEFICIAL-OWNERS-001`.

**Festlegung:** export-download.test.ts schrieb den UTC-Tag fest und wurde auf den Berliner Tag
berichtigt.

### N13

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Betreff wurde ohne Umbruch gezeichnet, und vor „Netto“ und „Brutto“ fehlte die
Platzprüfung.

**Änderung:** Betreff und Empfänger werden an der Spaltenbreite umgebrochen. Der Platz für Summen,
Begründung und Zahlungsblock wird gemeinsam reserviert.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: 10 bis 45 Positionen gegen
  die Inhaltsgrenze, lange Betreffe und Mandantennamen. Vorher rot: Summenzeile in der Fußzeile,
  Betreff über dem rechten Rand; nachher grün.
- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: Gegenprobe in eigener Kopie
  mit zurückgenommener Behebung: Platzprüfung. Vorher rot: 1 Fall; nachher grün.

Regeln: `INV-ARCHIVE-EINVOICE-001`.

**Rest:** Beleg mit langem Betreff und vielen Positionen als Bild angesehen.

### N14

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Mandantenseite zeigte nach der Übernahme nur einen Link ohne Status und bot keinen
Weg zur Neuausstellung.

**Änderung:** Am Link steht der Rechnungsstatus. „Als neue Kalkulation kopieren“ belegt das Formular
mit den gespeicherten Eingaben vor; gespeichert wird erst nach neuer Bestätigung. Nicht mehr
vorhandene Gebührentatbestände werden genannt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/stbvv/__tests__/page.test.tsx`: Status je
  Rechnung, Kopie mit Recht zum Speichern, gleiche Eingaben, unbekannter Tatbestand, ungültige
  Kennung. Vorher rot: 7 von 9 Fällen; nachher grün.

Regeln: `STBVV-CALCULATION-001`.

**Festlegung:** Status am Link und „Als neue Kalkulation kopieren“.

**Rest:** Durchlauf an p_rechnung-pruefung mit den echten Actions: Kalkulation speichern,
übernehmen, versenden, bezahlen, stornieren, kopieren; PDF-Text und XML beider Belege gelesen. Die
Mandantenseite zeigt „2026-0001 Storniert“ und öffnet die Kopie mit vorbelegtem Formular.

### N15

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Vorauswahl nahm die erste finale Planung der nach Jahr absteigenden Liste, ohne das
Jahr der Hochrechnung.

**Änderung:** Zuerst wird die finale Planung für das Hochrechnungsjahr gewählt, dann ein Entwurf
dieses Jahres, dann der bisherige Standard. Weichen die Jahre ab, steht über der Tabelle ein Hinweis
mit beiden Jahren.

**Nachweis:**

- `apps/web/src/components/bwa/__tests__/plan-vs-projection.test.tsx`: Vorauswahl und Hinweis (vier
  Fälle). Vorher rot: expected '2027-FINAL' to be '2026-FINAL'; nachher grün.

Regeln: `BWA-PROJECTION-001`.

**Festlegung:** Festlegung umgesetzt: Die Vorauswahl folgt dem Jahr der Hochrechnung.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): finale
Planungen 2026 und 2027 angelegt, 2026 ist vorausgewählt; bei Wahl von 2027 steht der Hinweis mit
beiden Jahren. Gegenprobe: 2 Fälle rot. Von Hand gerechnet: 700.000 × 12 / 9 = 933.333,33 €.

### N16

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** PDF-Kopf, Antworten, Status und Protokolle gaben gespeicherte Werte und toISOString()
unverändert aus.

**Änderung:** Personalfragebogen und Vorgangsnachweise (PDF und Word) sowie die Seiten nennen
Bezeichnungen, deutsche Datumsangaben und Berliner Uhrzeit. Unbekannte Werte erscheinen unverändert.
Der Generator der Assistenten ist auf client-assistance/2 angehoben; abgelegte Ausgaben bleiben
abrufbar.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/pdf.test.ts`: druckt deutsche Bezeichnungen und Berliner
  Zeit statt interner Codes und UTC. Vorher rot: interne Codes und UTC-Zeitpunkt im PDF-Text;
  nachher grün.
- `apps/web/src/server/client-assistance/__tests__/snapshot.test.ts`: druckt Bearbeitungsstand und
  Tage in deutscher Schreibweise und Berliner Zeit. Vorher rot vor der Änderung; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: zeigt
  Bearbeitungsstand und Berliner Tag in Leseform. Vorher rot: expected … to contain 'V1 ·
  Eingereicht · 22.12.2026 · Portal'; nachher grün.
- Ablaufprobe gegen SeaweedFS und ClamAV: Text des abgelegten PDF mit pdftotext gelesen:
  Bezeichnungen und Datumsangaben deutsch. Vorher Gegenprobe mit altem Code und altem Schema in
  eigener Kopie: rot (pdf, snapshot); nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `CLIENT-ASSISTANCE-001`.

**Festlegung:** Generatorversion angehoben, weil sich die erzeugten Bytes ändern.

**Rest:** Vor dem Update begonnene, nicht abgeschlossene Ausgaben lassen sich nicht fortsetzen,
sondern werden neu erstellt; die Assistentenseite sagt das, beim Lohnexport steht es in der
Modulbeschreibung.

### N17

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Fremdschlüssel will den Typ an der Rechnung leeren, die Festschreibung verbietet
das; die Oberfläche versprach das Gegenteil.

**Änderung:** Vor dem Löschen zählt die Action festgeschriebene Rechnungen und verweist auf das
Deaktivieren. Der Dialog nennt die Bedingung, die Ablehnung ist auch ohne offenes Formular sichtbar.
Die Festschreibung bleibt unverändert. Nachprüfung: Die Ablehnung blieb nach „Abbrechen“ und beim
Öffnen eines anderen Eintrags stehen, in beiden Editoren. Öffnen und Schließen leeren sie jetzt.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Typ an SENT und CANCELLED
  abgewiesen mit Zahl und Ausweg; Typ nur an Entwürfen löschbar. Vorher rot: 2 Fälle (SENT,
  CANCELLED), Meldung ohne Grund und Ausweg; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/invoice-categories/__tests__/editor.test.tsx`: Dialog
  nennt die Bedingung, danach steht der Grund der Ablehnung. Vorher rot: der Grund der Ablehnung war
  nicht sichtbar; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/invoice-categories/__tests__/editor.test.tsx`: Meldung
  verschwindet beim Öffnen und Abbrechen. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/email-templates/__tests__/editor.test.tsx`: Meldung
  verschwindet beim Öffnen und Abbrechen. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: Gegenprobe in eigener
  Kopie mit zurückgenommener Behebung: Zählung festgeschriebener Rechnungen. Vorher rot: 2 Fälle;
  nachher grün.

Regeln: `INV-LIFECYCLE-FREEZE-001`.

**Rest:** Der Fremdschlüssel bleibt SET NULL, weil Entwürfe ihren Typ beim Löschen weiter verlieren
dürfen. Wird genau zwischen Zählung und Löschen versendet, greift weiter der Datenbankschutz mit
allgemeiner Meldung.

### N18

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Vorprüfung und Trigger payroll_guard_pending_sources zählten bei der Abgabe auch offene
Kanzleiuploads, die Arbeitgeber und Arbeitnehmende nicht sehen.

**Änderung:** Offene Kanzleiuploads halten nur noch den Wechsel auf REVIEWED auf; eigene offene
Uploads der Beteiligten weiterhin deren Abgabe. Die Kanzlei kann einen begonnenen Upload auch im
eingereichten Vorgang abschließen oder verwerfen; verworfene Objekte gehen an die
Speicherbereinigung (storage_orphan), mit Audit payroll.upload_discarded. Neue Anlagen bleiben nach
der Einreichung gesperrt. Nachgebessert: Die Kanzlei verwirft jetzt auch begonnene Uploads der
Beteiligten; diese erfahren beim Einreichen den Grund. Die Meldung eines abgebrochenen Uploads nennt
den fachlichen Grund, technische Ursachen stehen im Log. Der erneute Versuch nach dem Verwerfen
führt zu einem neuen Upload.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: der Kanzlei halten nur deren
  Prüfung auf und lassen sich danach abschließen. Vorher rot: Fachmeldung und Abschluss nach der
  Einreichung fehlten (Datenbankteil schon migriert); nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: verwirft die Kanzlei mit
  Nachweis und Vormerkung zur Speicherbereinigung. Vorher rot: expected … to contain 'Upload
  verwerfen'; nachher grün.
- `packages/db/src/__tests__/payroll-part-guards.test.ts`: halten die Abgabe des Arbeitgebers nicht
  auf, erst die Kanzleiprüfung / halten die Abgabe der arbeitnehmenden Person nicht auf / halten
  offene Arbeitgeberanlagen die Abgabe weiterhin auf / lassen sich verwerfen, abgeschlossene und
  fremde Anlagen nicht. Vorher rot: erwartet: Ablehnung durch die Datenbank: expected false to be
  true; nachher grün.
- `packages/db/src/__tests__/payroll-intake.test.ts`: holds the staff review, not the submission,
  for a hidden staff source …. Vorher rot nach der Migration, weil der Fall das alte Verhalten
  festschrieb; angepasst; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: der Beteiligten nennen den Grund
  und lassen sich von der Kanzlei verwerfen. Vorher rot vor der Nachbesserung; nachher grün.
- `packages/db/src/__tests__/payroll-part-guards.test.ts`: verwirft nur die Kanzlei, und nur
  begonnene Anlagen ohne Prüfexport. Vorher rot vor der Nachbesserung; nachher grün.
- `apps/web/src/server/payroll/__tests__/storage.test.ts`: rät nach einem Speicherfehler zum
  erneuten Versuch und behält dessen Ursache; Ablehnungsgründe in der Meldung. Vorher rot vor der
  Nachbesserung; nachher grün.
- `apps/web/src/server/payroll/__tests__/action-result.test.ts`: loggt die technische Ursache eines
  abgebrochenen Uploads, nicht die fachliche. Vorher rot vor der Nachbesserung; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Speicher während des Uploads gestoppt: Meldung, Verwerfen durch die Kanzlei, neuer Upload und
  Abgabe. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot (payroll-flow-db);
  nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `DOC-UPLOAD-JOURNAL-001`.

**Festlegung:** Wie festgelegt: offene Kanzleianlagen halten nur den Abschluss der Kanzleiprüfung
auf. Das Verwerfen kam hinzu, weil sonst ein nicht mehr auffindbarer Dateistand die Prüfung
dauerhaft blockierte.

### N19

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Ein leeres Land wurde als „DE“ vorbelegt und der Ländercode ohne Angleichung der
Schreibweise verglichen; unverändertes Speichern galt als Länderwechsel.

**Änderung:** Leeres Land bleibt leer. Ländercodes werden vor dem Vergleich vereinheitlicht,
Leerraum und Schreibweise zählen nicht als Änderung. Das gilt für Kanzleiformular, Portal-Antrag,
Freigabe und GwG-Selbstauskunft. Die PLZ-Regel ist gemeinsam und prüft nur geänderte Angaben.
Nachgebessert: Die GwG-Selbstauskunft prüft die deutsche Postleitzahl jetzt wie alle anderen Wege,
im Wizard und auf dem Server. Ein Name nur aus Leerzeichen gilt in Portal, Freigabe und
Selbstauskunft als fehlend.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/laendercode-db.test.tsx`:
  unverändertes Speichern ohne Land, „de“/„DE“ über Kanzlei und Portal ohne neue Prüfung. Vorher
  rot: 10 von 11 (mit N37); nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts`: Einreichung mit ungültiger
  deutscher Postleitzahl. Vorher rot; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/wizard-person-issues.test.ts`: Stammdatenschritt
  nennt die Postleitzahl. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/laendercode-db.test.tsx`: leerer
  Name in Portal-Antrag und Freigabe. Vorher rot; nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`, `GWG-SELF-ONBOARDING-001`.

### N20

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Anschrift wurde an festen Kommapositionen zerlegt; ein Komma in der Straße verschob
alle Teile.

**Änderung:** residence.ts hält Zusammensetzen und Zerlegen zusammen und liest von hinten: Land,
Postleitzahl und Ort, Rest als Straße. Postleitzahlen mit Leerzeichen oder Länderpräfix bleiben
zusammen.

**Nachweis:**

- `apps/web/src/server/gwg-onboarding/__tests__/residence.test.ts`: ergibt für neun Anschriften
  dieselben Felder, darunter „Musterweg 1, Hinterhaus“ und „Musterweg 1, 2. Stock“. Vorher rot:
  dieselben Fälle gegen die alte Funktion, 6 von 9 falsch, z. B. Land „10115 Berlin“; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: speichert einen Bruch als Angabe
  und belegt Anteil und Anschrift der nächsten Einladung unverändert vor. Vorher rot gegen den alten
  Stand; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/residence.test.ts`: „D 10115 Berlin“, „D02 AF30
  Dublin“, „VLT 1117 Valletta“, „SW1A 1AA London“, „110 00 Praha 1“, „B 7 Nord, Ulm“. Vorher rot:
  Irland, Malta und „D 10115“; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

**Rest:** Eine frei erfasste Anschrift ohne Postleitzahl bleibt mehrdeutig; der letzte Teil gilt
dann als Ort.

### N21

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Gate vergleicht die PEP-Angabe nur bei wirtschaftlich Berechtigten; bei
Vertretungen war sie Pflicht, aber ohne Wirkung.

**Änderung:** Ist eine Vertretung als PEP angegeben und der PEP-Faktor 0, steht vor der Entscheidung
ein deutlicher Hinweis mit Namen und schon im Risikoformular bei der Auswahl. Score, Stufe und Gate
sind unverändert.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  weist vor der Freigabe hin, wenn der PEP-Faktor 0 ist, und sperrt nicht. Vorher rot: Hinweis
  fehlt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  weist schon bei der Auswahl hin und verschwindet mit einer PEP-Bewertung. Vorher rot: Hinweis
  fehlt; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Festlegung umgesetzt: Hinweis, keine Änderung der Risikostufe.

**Rest:** Offene Prüffrage im Katalog für den Berufsträger: Muss die PEP-Angabe einer Vertretung
einen positiven PEP-Faktor und damit HIGH erzwingen, oder genügt der Hinweis?

### N22

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Konzept 4.1 und 4.3 beschrieben Paket und Kontaktanonymisierung anders als der Code;
die Prüfliste nannte den Audit-Ausschnitt nicht.

**Änderung:** manualReviewRequired verlangt jetzt, im auditTrail IP-Adressen, User-Agent,
Akteur-IDs, Einträge von Mitarbeitenden und before/after zu prüfen, dazu ein Hinweis auf Drittdaten.
Das Konzept beschreibt den enthaltenen Audit-Ausschnitt und stellt klar, dass die Person nach der
Kontaktanonymisierung in Vollmachten, Einwilligungen, Einladungen und Übergaben weiter erkennbar
ist. Nachbesserung: Konzept 4.3 und Kommentare behaupteten, das Ereignis dsgvo.anonymize.contact
halte Name und E-Mail fest; der Code schreibt nur die Kontakt-ID. Text berichtigt, unbenutzte Option
personalDataInAudit samt Zweig entfernt.

**Nachweis:**

- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: nennt ausgenommene Daten mit Grund und
  verlangt die Prüfung der Auditdaten. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  schreibt beim Anonymisieren eines Kontakts keine Klardaten in das Audit-Ereignis. Vorher von
  Anfang an gruen (Verhalten stimmte, Beschreibung nicht); Gegenprobe mit Name und E-Mail im
  Ereignis rot; nachher grün.

Regeln: `DSGVO-CONTACT-EXPORT-001`.

**Festlegung:** Audit-Einträge bleiben im Paket und werden in manualReviewRequired genannt; Konzept
angeglichen.

### N23

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Verfahrensdokumentation und TSA-Einstellungsseite lasen die Einstellung mit
GlobalSign-Vorbelegung; eine gesetzte TIMESTAMP_AUTHORITY_URL kam nie zum Zug.

**Änderung:** readTsaSettings liefert die Formularvorbelegung und getrennt die tatsächlich genutzte
Stelle aus selectTsa. Das Dokument nennt Stelle und Herkunft, ohne Zugangsdaten in der Adresse; ist
die Einstellung nicht lesbar, steht dort „nicht ermittelbar“ statt Self-Timestamp. Gegenprüfung:
Echte Route der Verfahrensdokumentation mit gesetzter Umgebungsadresse aufgerufen; sie nennt diese
Stelle ohne Zugangsdaten. Nachgebessert: Das TSA-Formular wählte GlobalSign vor, obwohl die Vorgabe
der Umgebung gilt; Speichern ohne Änderung hätte die Stelle gewechselt. Die Integrationsseite zeigte
die Adresse samt Benutzer, Passwort und Parametern, das Dokument Parameter. Die Meldung „nicht
zulässig“ sagt jetzt, was zu tun ist.

**Nachweis:**

- `apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts`: Umgebung ohne Einstellung,
  Einstellung vor Umgebung, Vorgabe. Vorher rot: Dokument nennt **GlobalSign** statt der Adresse der
  Umgebung; nachher grün.
- `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: nicht lesbare Einstellung.
  Vorher mit der Umsetzung ergänzt; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/tsa-form.test.tsx`: Hinweis auf die
  genutzte Stelle. Vorher nach der Umsetzung geschrieben, kein roter Lauf; nachher grün.
- apps/web/src/app/staff/(protected)/admin/settings/**tests**/tsa-form.test.tsx und
  apps/web/src/server/compliance/**tests**/verfahrensdoku.test.ts: Vorbelegung bei Umgebungsvorgabe;
  Adresse ohne Benutzer, Passwort und Parameter. Vorher rot: 6 failed; nachher grün.

Regeln: `GOBD-VERFAHRENSDOKU-001`, `AUDIT-RFC3161-ANCHOR-001`.

**Festlegung:** Die Option heißt jetzt „Keine eigene Auswahl“; Verhalten beim Speichern unverändert.

### N24

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Das Dokument lud nur den jüngsten Lauf und nannte ihn unabhängig vom Status „Letzte
Sicherung“.

**Änderung:** Letzter Lauf und letzte erfolgreiche Sicherung werden getrennt gelesen. Fehlgeschlagen
und länger als sechs Stunden ohne Abschluss erscheinen als Warnung mit „Maßnahme erforderlich!“, ein
laufender Lauf als offen. Gegenprüfung: Echte Route mit einem erfolgreichen und einem späteren
fehlgeschlagenen Lauf aufgerufen, beide Zeilen stimmen. Nachgebessert: Blieb die Sicherung ganz aus
(kein FAILED-Eintrag), fehlte jede Warnung. Ab 26 Stunden warnt das Dokument jetzt; dieselbe Grenze
nutzt der Alarm des Workers. Die erste Behebung importierte zudem pg-tools in den Webpfad: Der Build
meldete zweimal, dass er deshalb das ganze Projekt nachverfolgt. Die Grenzwerte liegen nun in einer
importfreien Datei.

**Nachweis:**

- `apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts`: SUCCESS am Vortag, FAILED
  danach. Vorher rot: „Letzte Sicherung: 20.12.2026, 02:00:00 (FAILED)“ ohne Warnung; nachher grün.
- `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: fehlgeschlagen, laufend, ohne
  Abschluss, nie erfolgreich. Vorher mit der Umsetzung ergänzt; nachher grün.
- `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: letzte erfolgreiche Sicherung
  älter als 26 Stunden. Vorher rot: Warnung fehlt; nachher grün.
- `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: Modul lädt pg-tools nicht
  (Attrappe wirft beim Laden). Vorher Build vorher: 2 Warnungen „whole project“; nachher grün; Build
  ohne diese Warnung.

Regeln: `GOBD-VERFAHRENSDOKU-001`.

**Festlegung:** Fehlertext der Sicherung bleibt aus dem Dokument heraus.

### N25

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Ein angehaktes Feld blieb ausgewählt, obwohl es nach gleichlautender Handeingabe nicht
mehr angeboten wurde; sein Wert war dann undefined.

**Änderung:** Übernommen werden nur Felder, die noch angeboten sind.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/identity-manual-entry.test.tsx`: GWG-OCR-ASSIST-001
  übernimmt die übrigen Vorschläge nach einer Handeingabe. Vorher rot: TypeError Cannot read
  properties of undefined (reading 'trim'); nachher grün.
- `apps/web/src/components/gwg/__tests__/identity-suggestion-choices.test.tsx`: übernimmt nach einer
  Handeingabe nur noch angebotene Felder. Vorher rot gegen den alten Stand; nachher grün.

Regeln: `GWG-OCR-ASSIST-001`.

### N26

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Schema verlangte je Zeile mindestens ein Zeichen und lief vor dem Filter für leere
Zeilen.

**Änderung:** Ganz leere Zeilen werden vor der Prüfung verworfen. Fehlt in einer ausgefüllten Zeile
der Empfänger oder Dienstleister, nennt die Meldung das; das Feld ist in diesem Fall auch im Browser
Pflicht.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: speichert
  trotz leer gelassener Empfänger- und Spezialdienstleisterzeile. Vorher rot: „Einwilligungsdaten
  konnten nicht gelesen werden.“; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: verwirft
  eine ausgefüllte Zeile ohne Namen nicht stillschweigend. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-editor.test.tsx`:
  verlangt in einer ausgefüllten Zeile einen Empfänger, in einer leeren nicht. Vorher rot; nachher
  grün.

Regeln: `DSGVO-CONSENT-SNAPSHOT-001`.

### N27

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Spalte „Eingegangen“ zeigte createdAt statt receivedAt.

**Änderung:** Die Liste zeigt den dokumentierten Eingangstag, von dem auch die Frist läuft.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/liste-eingang.test.tsx`: zeigt unter
  „Eingegangen“ den Eingangstag einer nacherfassten Anfrage. Vorher rot; nachher grün.

Regeln: `DSGVO-REQUEST-DEADLINE-001`.

### N28

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Fehler des internen Hinweises wurde in der laufenden Transaktion gefangen, die
PostgreSQL bereits abgebrochen hatte.

**Änderung:** Der Hinweis läuft unter einem Savepoint (server/db/savepoint.ts). Sein Fehler wird
protokolliert, die Einreichung bleibt bestehen.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: schließt die Einreichung ab,
  wenn die Benachrichtigung in der Datenbank scheitert. Vorher rot: { ok: false, error } statt { ok:
  true }; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### N29

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Fehlerbehandlung löschte das Paketobjekt, ohne zu prüfen, ob die
Abschlusstransaktion trotz Fehlermeldung gespeichert war.

**Änderung:** Mit einem TCP-Proxy die Antwort auf das letzte COMMIT unterdrückt: Das Paket bleibt
erhalten, das Ergebnis ist DONE.

**Nachweis:**

- eigene Probe (nicht im Repo): TCP-Proxy: Antwort auf das letzte COMMIT geht verloren. Vorher rot
  mit altem Code: FAILED, Paketobjekt gelöscht, Zeile auf DONE; nachher grün.
- apps/worker/src/jobs/**tests**/dsgvo-export-db.test.ts, dsgvo-export.test.ts: ganze Dateien (4,
  8). Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `DSGVO-CONTACT-EXPORT-001`.

**Rest:** Fällt die Datenbank auch beim Schreiben von FAILED aus, bleibt das Objekt liegen; in der
Regel als bekannte Grenze dokumentiert.

### N30

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** claimPoaForSignatureTx nahm auch beim erneuten Versand die neueste Dokumentversion; der
Snapshot des ersten Versands ist aber unveränderlich.

**Änderung:** Liegt ein Snapshot vor, lädt der erneute Versand die daran gebundene Fassung
(signingDocumentVersionId). Der erste Versand und Altbestand ohne Snapshot nehmen weiter die
neueste.

**Nachweis:**

- `apps/web/src/server/poa/__tests__/poa-resend-db.test.ts`: bindet nach einer Umklassierung weiter
  die versandte Fassung (zugestellt / Zustellung fehlgeschlagen). Vorher rot; Gegenprobe mit altem
  Code und altem Schema in eigener Kopie: rot; nachher grün.
- `apps/web/src/server/poa/__tests__/poa-resend-db.test.ts`: bindet beim ersten Versand die neueste
  Fassung. Vorher Schutzfall, vorher und nachher grün; nachher grün.

Regeln: `POA-SIGNING-SNAPSHOT-001`, `POA-LIFECYCLE-001`, `DOC-VERSION-IMMUTABILITY-001`.

**Festlegung:** Variante aus dem Bericht: gebundene Version statt Sperre der Umklassierung.

### N31

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Version gilt schon im Zustand PENDING als unveränderlich; der Schutz lehnte das
Löschen des leeren Dokumentsatzes ab.

**Änderung:** Neue Datenbankfunktion app.discard_failed_gwg_onboarding_upload entfernt nur den
leeren PENDING-Satz des eigenen Uploads (Systemkontext, eigene Einladung, genau eine Version ohne
Speicherversion, keine Verknüpfung). Der Schutz erkennt nur diesen Weg an. Die Anwendung ruft sie
nur auf, wenn feststeht, dass keine Datei gespeichert ist.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entfernt nach gescheiterter
  Finalisierung Datei und leeren Dokumentsatz. Vorher rot: Dokument ohne Datei blieb stehen; nachher
  grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entfernt den leeren
  Dokumentsatz, wenn der Speicher den Upload ablehnt. Vorher rot gegen den alten Stand; nachher
  grün.
- `apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts`: räumt nach einem gescheiterten
  PUT nur eindeutig leere Dokumentsätze weg. Vorher rot: zwei Fälle; nachher grün.
- `packages/db/src/__tests__/gwg-onboarding-document-discard.test.ts`: Grenzen der Funktion: Rolle,
  fremde Einladung, abgeschlossene und verknüpfte Versionen. Vorher neue Funktion; nachher grün.

Regeln: `DOC-UPLOAD-JOURNAL-001`, `DOC-VERSION-IMMUTABILITY-001`, `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Nach Zeitüberschreitung, Verbindungsabbruch oder unklarem Commit bleibt der Satz
bewusst stehen, weil die Datei noch ankommen kann.

**Rest:** Leere Dokumentsätze aus früheren Fehlschlägen räumt die Migration nicht auf. Geprüft mit
Speicherattrappe, nicht mit echtem Object Store.

### N32

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Saldo nahm die Erstattung, sobald sie nicht leer war; eine eingetragene 0 verdeckte
die Nachzahlung.

**Änderung:** Gemeinsame Berechnung erwarteterSaldo (Erstattung minus Nachzahlung) für Portalseite
und Erklärungsliste.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  zeigt bei Erstattung 0 und Nachzahlung 500 den Saldo -500,00. Vorher rot: Liste 1 Fall, Portal 1
  Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx`:
  Erstattung 0, Nachzahlung 500 ergibt -500,00. Vorher rot: Liste 1 Fall, Portal 1 Fall; nachher
  grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Erstattung 0, Nachzahlung
  500: Kanzleiliste und Portal zeigen -500,00 Euro. Vorher nicht erneut im Browser am alten Stand
  gelaufen; nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`.

### N33

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** requestSigningOtpAction verwarf das Ergebnis von sendTemplateMail.

**Änderung:** Gescheiterter Versand liefert einen Fehlertext und die Seite bleibt bei der
Anforderung. Bei unklarem Ausgang bietet sie die Codeeingabe an, ohne den Versand zu behaupten.
Prüfung: Zwölf sicher gescheiterte Versuche machten den Link zuvor bis zum Ablauf unbrauchbar. Ein
sicher nicht versendeter Code gilt nicht mehr und wird der Obergrenze je Link zurückgebucht; das
Kurzzeitlimit (3 in 15 Minuten) zählt jeden Versuch. Mit echtem Redis geprüft.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: gescheiterter
  Codeversand mit neuem Versuch; ungewisser Versand. Vorher rot: Action liefert {ok:true}; nachher
  grün.
- `apps/web/src/app/poa/sign/__tests__/sign-flow.test.tsx`: gescheitert, ungewiss, bestätigt. Vorher
  rot: 1 von 3 mit der alten Komponente (keine Codeeingabe bei ungewissem Versand); nachher grün.
- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: zwölf gescheiterte
  Versuche, danach Unterschrift; nicht versendeter Code gilt nicht; ungewisser Versand zählt. Vorher
  rot: „OTP-Limit für diesen Link erreicht“; nachher grün.
- `apps/web/src/server/rate-limit/__tests__/reset-rate-limit.test.ts`: Zurückbuchen und
  Redis-Fehler; zusätzlich Lauf gegen echtes Redis. Vorher neue Funktion, nicht gegen den alten
  Stand gelaufen; nachher grün.

Regeln: `POA-SIGNING-CONFIRMATION-001`.

**Festlegung:** Ungewisser Versand: Code bleibt gültig und zählt gegen die zehn Ausgaben. Sicherer
Fehlschlag: Code gilt nicht und zählt nicht.

### N34

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Assistentenseite lud die neuesten 100 Vorgänge und suchte den per Link gewählten
nur darin; auch Fassungen waren still begrenzt.

**Änderung:** Der gewählte Vorgang wird gezielt über Mandat, Art und ID geladen. Vorgänge (50 je
Seite) und Fassungen (20 je Seite) blättern. Die Word-Auswahl filtert vor der Begrenzung auf DOCX.
Nachgebessert: Ältere Belege und Word-Dateien jenseits der 200 neuesten findet eine Titelsuche;
begonnene Angaben bleiben dabei stehen. Der Blättertest der Lohnübersicht legt jetzt mehr als 200
Vorgänge an, vorher erkannte er die alte Grenze nicht.

**Nachweis:**

- `apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx`: öffnet den 101.
  Vorgang per Link (staff und portal). Vorher Gegenprobe mit altem Ladeweg rot:
  NEXT_HTTP_ERROR_FALLBACK;404; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx`: blättert durch
  alle Vorgänge und alle Fassungen (je 101). Vorher Gegenprobe mit altem Ladeweg rot; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx`: öffnet weder
  fremde noch andersartige Vorgänge. Vorher Schutzfall, vorher und nachher grün; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: sucht
  Word-Dateien gezielt statt unter den neuesten Dokumenten. Vorher rot: Abfrage ohne DOCX-Filter;
  nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: zeigt alle Revisionen und
  Prüfversuche eines Vorgangs. Vorher rot: expected … to contain 'Revision 0: ' (nur die letzten 20
  geladen); nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: führt seitenweise zu jedem
  Vorgang. Vorher Absicherung des neuen Blätterns, vorher nicht rot; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx`: findet auch
  Belege jenseits der 200 neuesten über den Titel. Vorher Gegenprobe mit altem Code und altem Schema
  in eigener Kopie: rot; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: führt seitenweise zu jedem
  Vorgang (201 Vorgänge). Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot;
  mit 101 Vorgängen war der Test auch mit altem Code grün; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog): 201. Beleg über die Titelsuche gebunden; bis zur letzten Seite der Vorgangsliste geblättert.
  Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot (assistance-page-db);
  nachher grün.

Regeln: `CLIENT-ASSISTANCE-001`, `PAYROLL-INTAKE-001`.

### N35

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Beim Deaktivieren und beim Rollen- oder Rechteentzug blieb die Zuweisung offener
Verläufe stehen; „Meine“ und „Team“ zeigen solche Verläufe nicht.

**Änderung:** Die Freigabe lief in der Transaktion des Entzugs und konnte sich mit einer laufenden
Antwort gegenseitig blockieren (40P01). Sie läuft jetzt nach dem gespeicherten Entzug in Abschnitten
zu 50; den Rest holt der Aufräumjob. Das Zuweisungsfeld folgt dem gespeicherten Stand und nennt
Personen „ohne Zugriff“ statt „Teamkorb“.

**Nachweis:**

- `apps/web/src/server/inbox/__tests__/staff-assignment-db.test.ts`: Entzug während laufender
  Antwort; Freigabe in Abschnitten. Vorher eigene Probe vorher 40P01; nachher 10/10 grün, Probe ohne
  Verklemmung.
- `apps/web/src/app/staff/(protected)/inbox/__tests__/controls.test.tsx`: nennt zugewiesene Person
  ohne Zugriff. Vorher rot; nachher 3/3 grün.

Regeln: `PORTAL-INBOX-SUBMISSION-001`, `ACCESS-STAFF-PERMISSION-001`.

**Festlegung:** Zuweisung lösen (zweite Variante des Pakets) statt Teamkorb-Abfrage erweitern; keine
Datenmigration ohne Audit.

### N36

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Fortsetzung verlangt Titel und Typ des ersten Versuchs, das Formular zeigte nach
dem Neuladen aber wieder den Dateinamen, und jede Ablehnung wurde als „kann sicher fortgesetzt
werden“ gemeldet.

**Änderung:** Abbruch nach dem Journaleintrag, Neuladen und „Übernahme fortsetzen“ im Browser
bestätigt. Dabei gefunden: Jede Übernahme mit dem eingebauten Typ „GwG Nachweis“ endete mit
„Unerwarteter Fehler“, weil dessen feste 5 Jahre an den Speicher gingen, der individuelle Jahre nur
für GoBD zulässt. Behoben im gemeinsamen Uploadbaustein.

**Nachweis:**

- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: übernimmt eine Anlage mit
  Dokumenttyp der Schutzstufe GWG. Vorher rot; nachher 6/6 grün.
- `apps/web/src/server/documents/__tests__/resumable-upload.test.ts`: gibt individuelle Jahre nur
  für GOBD weiter. Vorher rot; nachher 16/16 grün.
- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: nennt nach dem Neuladen die
  begonnene Zuordnung und setzt genau sie fort. Vorher Altstand 3/3 rot; nachher grün; zusätzlich
  Bedienprobe.

Regeln: `DOC-UPLOAD-JOURNAL-001`, `PORTAL-INBOX-SUBMISSION-001`, `DOC-OBJECT-LOCK-001`.

**Festlegung:** Felder vorbelegen und sperren.

### N37

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Kein gemeinsames Schema für den Ländercode; „at“ gelangte unverändert in Stammdaten und
E-Rechnung.

**Änderung:** Ein gemeinsames Eingabeschema schreibt groß und prüft gegen die Länderliste, in
Kanzlei, Portal, Freigabe, GwG-Selbstauskunft, Anlage und Kanzleidaten. Die E-Rechnung
vereinheitlicht das Käuferland zusätzlich bei der Ausgabe.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/laendercode-db.test.tsx`: „at“ vom
  Antrag bis zum gespeicherten „AT“, Käuferland der E-Rechnung. Vorher rot: 10 von 11 (mit N19);
  nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`, `INV-ARCHIVE-EINVOICE-001`.

**Festlegung:** Bestand nicht gesammelt umgeschrieben: Prüf- und Einladungsnachweise binden den
gespeicherten Wert. Ausgabe und nächstes Speichern vereinheitlichen.

**Rest:** Alte Portal-Anträge mit unbekanntem Code lassen sich nur ablehnen.

### N38

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Text versprach eine Nachricht, die es nicht gibt.

**Änderung:** Die Erfolgsmeldung verweist auf den Verlauf der Seite.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/stammdaten/__tests__/form.test.tsx`: Text nach dem Absenden.
  Vorher rot: alter Text; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): Bestätigung
  nach Stammdatenantrag. Vorher rot in der Gegenprobe (Behebung in eigener Kopie zurückgenommen): 1
  Fall; nachher Text verweist auf den Verlauf.

**Festlegung:** Nur der Text: Das Ergebnis steht nach der Prüfung im Verlauf.

### N39

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Aufsteigende Sortierung nach readAt stellt in PostgreSQL ungelesene Zettel (NULL) ans
Ende, die Mengengrenze schnitt sie ab.

**Änderung:** Ungelesene Zettel stehen vorn (nulls first), auf der Seite und im Dashboard-Widget.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/phone-notes/__tests__/telefonzettel-db.test.tsx`: ein
  ungelesener neben mehr als 100 (Seite) und mehr als 20 (Widget) gelesenen Zetteln; Erledigtes
  bleibt hinten. Vorher rot: ungelesener Zettel fehlt (im selben Lauf wie N10); nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte page.tsx und list-widgets.tsx.
  Vorher rot: 6 failed; nachher grün.
- `apps/web/src/app/staff/(protected)/phone-notes/__tests__/telefonzettel-db.test.tsx`: frisch
  Erledigtes bei mehr als 100, 20 und 50 Einträgen auf Seite, in der Akte und in der Nachlade-Route.
  Vorher rot: 3 failed | 8 passed; nachher grün: 11 passed.

Regeln: `REMINDER-TICKET-001`.

### N40

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** reviewSubmissionAction aktualisierte ohne Bedingung auf den Ausgangsstatus und ohne
Audit.

**Änderung:** Geprüft wird nur aus SUBMITTED, sonst erscheint ein Hinweis zum Neuladen. Jede Prüfung
schreibt form.submission.review. Nachbesserung: Geprüft wird nur der Stand, den die Seite zeigt. Hat
der Mandant inzwischen neu eingereicht, lehnt die Action ab und verlangt ein erneutes Laden.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: lässt ein
  Formular im Stand PENDING, DRAFT, REVIEWED unverändert. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 3 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: prüft keine
  Antworten, die nach dem Öffnen der Seite neu eingereicht wurden. Vorher rot vor der Nachbesserung:
  ungesehene Antworten galten als geprüft; nachher grün.

Regeln: `FORM-SCHEMA-SNAPSHOT-001`.

### N41

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beide Aktionen warteten unbegrenzt auf Queue.add; der Reconcile benutzte die Kennung,
unter der noch der beendete Job lag.

**Änderung:** „Erneut versuchen“ und „Jetzt zuordnen“ begrenzen den Queue-Aufruf und melden den
Ausfall; die Zustellung bleibt wiederholbar. Der Reconcile erkennt beendete Jobs unter der
ursprünglichen Kennung und plant mit einer Recovery-Kennung je Fünf-Minuten-Fenster, auch für
Legacy-Jobs.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: „Erneut
  versuchen“ antwortet und lässt die Zustellung wiederholbar; „Jetzt zuordnen“ antwortet nach einer
  Wartezeit. Vorher rot (Lauf vor der Behebung: 18 failed, 2 passed); nachher grün.
- `apps/worker/src/jobs/__tests__/n8n-deliver.test.ts`: umgeht einen als failed/completed
  aufbewahrten Job; umgeht auch einen gescheiterten Legacy-Job. Vorher rot (7 failed, 35 passed);
  nachher grün.

### N42

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Kennzahlen kamen aus der auf 200 Zeilen begrenzten Liste.

**Änderung:** Eigene Zählabfragen mit derselben Sichtbarkeit, die Liste blättert mit 50 je Seite;
Zahlen und Seite stammen aus einem Datenstand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/workflows/__tests__/page-db.test.tsx`: zählt alle sichtbaren
  Vorgänge und blättert durch die Liste (205 Vorgänge). Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 3 Fälle; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### N43

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Start plus Tage mal 24 Stunden landete als UTC-Tag in einer DATE-Spalte.

**Änderung:** Schrittfristen rechnen ab dem Berliner Kalendertag, auch bei „Schritt hinzufügen“. Die
Antwortfrist einer Anforderung behält über die Zeitumstellung die Berliner Uhrzeit.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  rechnet Vorlagenfristen ab dem Berliner Starttag. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: rechnet die Antwortfrist
  in Berliner Kalendertagen, auch über die Zeitumstellung. Vorher rot in der Gegenprobe (Korrektur
  in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### N44

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** isCompleted hieß „nicht ACTIVE“; Vermerke nutzten toISOString und die Personen-ID.

**Änderung:** Eigene Abzeichen für Laufend, Pausiert, Abgeschlossen und Abgebrochen. Neue Vermerke
nennen Berliner Zeit und den Namen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  vermerkt Pause, Abbruch und Wiederherstellung mit Berliner Zeit und Namen. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/instanz-status.test.tsx`:
  Abzeichen je Status. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 2
  Fälle; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

**Rest:** Bereits gespeicherte Vermerke bleiben unverändert.

### N45

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Vorprüfung zählte nur Einreichungen, der Fremdschlüssel der Kampagne lehnte dann
mit irreführendem Text ab.

**Änderung:** Kampagnen werden mitgezählt, die Meldung rät zum Deaktivieren.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: nennt eine
  Kampagne ohne Einreichungen als Hindernis. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `FORM-SCHEMA-SNAPSHOT-001`.

### N46

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Antworttext des n8n-Ziels wurde ungefiltert in die Meldung übernommen; PostgreSQL
lehnt U+0000 ab, und die Schleife über die Routen fing nichts ab.

**Änderung:** NUL-Antwort und zweite Route gegen PostgreSQL geprüft; hält ohne Änderung.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/n8n-connection-probe-db.test.ts`: ganze Datei (2). Vorher rot in
  der Gegenprobe (Quelle auf HEAD); nachher grün.
- `apps/worker/src/jobs/__tests__/n8n-deliver.test.ts`: NUL in der gespeicherten Fehlermeldung.
  Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.
- `packages/n8n-shared/src/__tests__/probe.test.ts`: ganze Datei (3). Vorher rot in der Gegenprobe
  (Quelle auf HEAD); nachher grün.

### N47

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** mailparser lief mit skipHtmlToText, und der Text wurde bei 20.000 Zeichen geschnitten,
ohne das zu speichern.

**Änderung:** Fehlt ein Textteil, wird das HTML (höchstens 1 MiB) in Klartext umgewandelt. Die neue
Spalte body_truncated hält Kürzung oder nicht umwandelbares HTML fest; die Postfachseite nennt das
und verweist auf das Mailprogramm, leere Texte erscheinen nicht mehr als leerer Kasten.
Bestandszeilen an der alten Grenze kennzeichnet die Migration.

**Nachweis:**

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: speichert eine reine HTML-Mail als lesbaren
  Text ohne Markup. Vorher rot: bodyText leer; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: kennzeichnet einen gekürzten Text und
  zerreißt dabei kein Zeichen. Vorher rot: bodyTruncated undefined; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx`: kennzeichnet einen gekürzten
  Text; nicht umgewandeltes HTML; Eingang ohne gespeicherten Text. Vorher rot: Hinweistexte fehlten;
  nachher grün.

Regeln: `MAIL-INBOX-001`.

**Festlegung:** HTML wird umgewandelt; nur nicht umwandelbares HTML bekommt den Hinweis auf das
Mailprogramm.

**Rest:** Migration an einer Kopie von basis_leer mit sechs Testzeilen geprüft (vier gekennzeichnet,
wie erwartet), nicht an echten Bestandsdaten. Anzeige im Komponententest geprüft, nicht im Browser.

### N48

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Zeitraum lief in UTC-Tagen, Beträge kamen als Rohwert der Datenbank, manifest.txt
nannte falsche Audit-Aktionen, der ZIP-Name trug den UTC-Tag.

**Änderung:** Unverändert übernommen.

**Nachweis:**

- `apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route-db.test.ts`:
  gestellte Uhr und Belege um Mitternacht, Storno mit negativem Betrag, Dateiname, Audit-Aktionen.
  Vorher rot: siehe M66; -1234,5 mit Apostroph statt -1234,50; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

**Rest:** Eine XRechnung-XML ohne eigene Rechnungszuordnung steht weiter ohne Belegnummer und Betrag
in index.csv; das war nicht Teil des Befunds.

### N49

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** mailboxErrorState wertete nur den Meldungstext aus; imapflow legt die Ablehnung in
authenticationFailed und serverResponseCode ab.

**Änderung:** Eine abgelehnte Anmeldung pausiert das Postfach nach genau einem Versuch, für IMAP mit
eigener Meldung, für Microsoft mit „Microsoft-Verbindung erneuern“. Vorübergehende Codes
(UNAVAILABLE, INUSE, LIMIT, SERVERBUG) pausieren nicht. Damit das Postfach danach nutzbar bleibt,
können ADMIN/PARTNER die Zugangsdaten ersetzen; Profil und Empfangsnachweise bleiben. Nachprüfung:
Ersetzte jemand das Kennwort während eines laufenden Abrufs mit dem alten, pausierte dieser Lauf das
Postfach danach wieder. Die Pause gilt jetzt nur für die Zugangsdaten, mit denen die Anmeldung
scheiterte.

**Nachweis:**

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert ein IMAP-Postfach nach der ersten
  Ablehnung und nennt die Zugangsdaten. Vorher rot: 2 statt 1 Anmeldung; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert ein Microsoft-Postfach und verlangt
  die erneute Verbindung. Vorher rot: 2 statt 1 Anmeldung; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/zugangsdaten-db.test.ts`: alle 3 Fälle.
  Vorher rot: replaceMailboxSecret is not a function; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx`: bietet nur der
  Administration das Ersetzen der Zugangsdaten an, ohne sie anzuzeigen. Vorher rot: „Zugangsdaten
  ersetzen“ fehlte; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert nicht wegen eines Kennworts, das
  während des Laufs ersetzt wurde. Vorher rot: enabled false; nachher grün.

Regeln: `MAIL-INBOX-001`, `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Pause schon nach der ersten Ablehnung (nicht „nach wenigen Fehlversuchen“), weil
jede weitere Anmeldung die Kontosperre näher bringt.

**Rest:** Microsoft 365 nur an der Attrappe geprüft, keine Liveabnahme.

### N50

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Eskalation und Zustellung liefen ohne Absicherung je Auftrag; der Kanzlei-Hinweis
verlangt per Trigger einen bestehenden Vorgang und riss bei gelöschtem Bezug den ganzen Lauf ab.

**Änderung:** Die Absicherung je Auftrag hält. Ein Rest blieb: 25 nicht beanspruchbare Aufträge
standen bei jedem Takt wieder vorn, der Lauf endete nach diesem Stapel, und keine Mail ging mehr
hinaus. Gescheiterte Aufträge lässt der Lauf jetzt in den folgenden Stapeln aus; höchstens acht
Stapel je Lauf bleiben.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/mail-outbox-isolation-db.test.ts`: erreicht hinter einem ganzen
  Batch nicht beanspruchbarer Aufträge die gesunden. Vorher rot: processed 2 statt providerAccepted
  1; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-deliver.test.ts`: bearbeitet nach einem Batch, der
  ganz gescheitert ist, die Aufträge dahinter. Vorher rot; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-deliver.test.ts`: endet auch dann nach acht Batches,
  wenn jeder Auftrag scheitert. Vorher rot; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-isolation-db.test.ts`: die vier vorhandenen Fälle.
  Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `MAIL-OUTBOX-001`.

**Rest:** Der bisherige Fall „wiederholt einen Batch ohne jeden Fortschritt nicht“ schrieb das
Stehenbleiben fest und ist ersetzt.

### N51

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Dateiname wurde samt Endung auf 100 Zeichen gekürzt; der Zähler bei gleichen Namen
stand hinter der Endung.

**Änderung:** Gekürzt wird nur der Name vor der Endung, der Zähler steht vor der Endung.

**Nachweis:**

- `apps/web/src/server/export/__tests__/zip.test.ts`: lange Titel behalten die Endung
  (application/pdf, xlsx); zählt gleiche Namen vor der Endung hoch. Vorher rot: 4 Fälle; nachher
  grün.

**Rest:** Im Browser nicht heruntergeladen (kein Dateispeicher im Prüfstack); echte Route und
ZIP-Inhalt prüfen bulk-download-filenames.test.ts und zip.test.ts.

### N52

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Retag lud nur die neueste Version. Ältere Versionen blieben im ungeschützten
Bucket, bei Fristverlängerung behielten geschützte Altversionen die kürzere Sperre. Offen war das
Nachholen bei Nachweisen, die inzwischen einer GwG-Prüfung zugeordnet sind: Der Trigger
block_version_during_gwg_destruction wies es ab, die Oberfläche meldete „Datenbankfehler.“

**Änderung:** Migration 20261222121003: Der Trigger lässt an zugeordneten Nachweisen genau den
Übergang ungeschützt zu geschützter Kopie derselben Bytes zu. Jede andere Änderung und jede Änderung
während einer Vernichtung bleibt gesperrt.

**Nachweis:**

- `apps/web/src/server/documents/__tests__/retag-db.test.ts`: Höherstufung nach GoBD und GwG,
  Nachholen, Fristverlängerung, Abbruch ohne Teilstand (App-Rolle). Vorher rot: 11 von 20 Fällen mit
  retag.ts aus HEAD; nachher grün.
- `apps/web/src/server/documents/__tests__/retag-db.test.ts`: Nachholen bei zugeordnetem
  GwG-Nachweis. Vorher rot: {ok:false, error:"Datenbankfehler."} vor der Migration; nachher grün.
- `apps/web/src/server/documents/__tests__/retag-db.test.ts`: GWG-RETENTION-DESTRUCTION-001: nur die
  geschützte Kopie derselben Bytes, nicht während einer Vernichtung. Vorher Gegenfälle in derselben
  Prüfung; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`, `DOC-OBJECT-LOCK-001`, `DOC-RETENTION-CLASS-001`,
`GWG-RETENTION-DESTRUCTION-001`.

**Festlegung:** Festlegung umgesetzt: Bei einer Höherstufung werden alle Versionen gesichert. Der
Lock wird vor dem Commit verlängert; scheitert danach der Commit, bleibt die längere Sperre
bestehen. Eine geschützte Altversion ohne Storage-Version führt zur Ablehnung.

**Rest:** Früher höhergestufte Dokumente mit ungeschützten Altversionen sichert kein Job
automatisch; dafür den Typ erneut wählen, auch als Auswahl.

### N53

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der XLSX-Leser kannte das Datumssystem 1904 nicht und hielt _D und _M im deutschen
Buchhaltungsformat für Tag und Monat. Offen waren zwei Fälle: Ein Erweiterungselement x15:workbookPr
setzte das Datumssystem 1904 wieder zurück, und reine Uhrzeiten und Dauern erschienen als Datum im
Jahr 1899 oder 1904.

**Änderung:** Nur das echte workbookPr zählt für date1904. Zellen mit reinem Zeitformat liefert der
Leser als Text wie 08:00 oder 40:30.

**Nachweis:**

- `apps/web/src/lib/xlsx/__tests__/read-xlsx.test.ts`: date1904 in mehreren Schreibweisen,
  Buchhaltungsformate, x15:workbookPr, Uhrzeiten und Dauern. Vorher rot: 9 von 45 Fällen mit
  read-xlsx.ts aus HEAD; x15 und Zeiten auch vor der Nachbesserung rot; nachher grün.
- `apps/web/src/server/bwa/__tests__/datev-parser.test.ts`: BWA mit Buchhaltungsformat ergibt
  dasselbe wie ohne. Vorher rot laut erstem Paket; hier nur grün ausgeführt; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Früher mit fehlenden oder verschobenen Werten importierte BWA werden nicht umgerechnet;
sie sind neu zu importieren.

### N54

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** canPreviewInline und der Dialog entschieden getrennt; für text/plain gab es im Dialog
keinen Zweig. Offen waren die Auswahl nach alter Titelendung (siehe M65) und die ungekürzte
Darstellung sehr langer Texte.

**Änderung:** Auswahl nach dem gespeicherten Typ; Text und Markdown zeigen höchstens 500.000 Zeichen
und nennen die Kürzung.

**Nachweis:**

- `apps/web/src/components/__tests__/document-preview-text.test.tsx`: Text in UTF-8 und
  Windows-1252, Fehlerfall, Auge und Dialog gleich, Kürzung. Vorher rot: 8 von 29 Fällen mit
  document-preview.tsx aus HEAD; Kürzung und Titelendung auch vor der Nachbesserung rot; nachher
  grün.

Regeln: `DOC-PORTAL-SHARING-001`.

### N55

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Ordneraktionen prüften den Baum und schrieben danach ohne gemeinsame Sperre; für
laufende Timer fehlte eine Eindeutigkeit in der Datenbank.

**Änderung:** Unverändert übernommen. Migration 121001 zusätzlich mit vier laufenden Einträgen einer
Person ausgeführt (zurückgerollt): Jeder ältere endet mit dem Beginn des nächsten.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts`: parallele
  echte Actions: gegenseitiges Verschieben, gelöschtes Ziel, Upload in gelöschten Ordner. Vorher
  rot: 5 von 8 Fällen mit folder-actions.ts aus HEAD; nachher grün.
- `apps/web/src/app/staff/(protected)/time/__tests__/laufender-timer-db.test.tsx`: gleichzeitige
  Starts: genau ein laufender Eintrag, verständliche Meldung. Vorher rot: 3 von 11 Fällen ohne den
  Index, 7 von 11 ohne Index und mit time/actions.ts aus HEAD; nachher grün.

**Festlegung:** Sperre je Kanzlei statt je Mandant, weil das Prüfprotokoll Änderungen ohnehin je
Kanzlei nacheinander schreibt. Bestand mit mehreren laufenden Timern: Die Migration beendet jeden
älteren mit dem Beginn des nächsten.

### N56

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Aufrufzähler lief über update(); @updatedAt setzte dabei den Bearbeitungsstand neu.

**Änderung:** view_count wird per SQL erhöht, updated_at bleibt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: ändert beim Lesen
  nur den Zähler, nicht den Bearbeitungsstand (auch der Konfliktschutz aus N58 hängt daran). Vorher
  rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen): 2 Fälle; nachher grün.

### N57

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** submitResearchResultAction prüfte nur den Mandantenzugriff, weder Zuständigkeit noch
Erledigt-Stand noch Archivierung.

**Änderung:** Einreichen darf, wer an Markierung oder Wiedervorlage zuständig ist oder Schreibrecht
am Mandanten hat. Erledigte Aufträge und archivierte Analysen werden mit eigener Meldung abgelehnt.
Die Oberfläche bietet das Einreichen nur dort an, wo der Server es zulässt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/__tests__/rechercheergebnis-db.test.ts`:
  lehnt unbeteiligte Personen ab; lehnt Ergebnisse zu einer archivierten Subsumtion ab; nimmt das
  Ergebnis einer zuständigen Person einmal an. Vorher Gegenprobe in eigener Kopie mit Stand vor dem
  Paket: 4 von 5 Fällen rot; nachher grün (eigener Lauf).
- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/__tests__/rechercheergebnis-angebot.test.tsx`:
  bietet das Einreichen nur an, wo der Server es zulässt. Vorher neu, kein eigener Rot-Lauf
  festgehalten; nachher grün (eigener Lauf).

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Nach einer Umverteilung zählt auch die Zuständigkeit am Ticket, nicht nur die an der
Markierung.

**Rest:** Antworten externer Workflows, die nach der Archivierung eintreffen, bleiben wie bisher
eigenständige Folgeobjekte.

### N58

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Action schrieb ohne Vergleich mit dem beim Öffnen gelesenen Stand.

**Änderung:** Das Formular sendet expectedUpdatedAt; gespeichert wird nur auf diesem Stand, sonst
erscheint eine Meldung und die Eingaben bleiben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: zweite Speicherung
  vom selben Stand, zwei gleichzeitige Speicherungen, gelöschter Artikel, fehlender Stand. Vorher
  rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen): 2 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-editor-roundtrip.test.tsx`:
  Bearbeitungsstand bleibt beim geöffneten Text, auch wenn die Seite nachlädt. Vorher rot in der
  Gegenprobe (Korrektur nur im Speicher zurückgenommen): mit Editor aus HEAD; nachher grün.

**Festlegung:** Der Vergleich steht in der WHERE-Bedingung des Updates und hält damit auch
gleichzeitigen Speicherungen stand.

### N59

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Laden der Struktur verlangte für jeden verknüpften Mandanten einen nicht
anonymisierten Datensatz und brach sonst ganz ab.

**Änderung:** Anonymisierte Mandanten erscheinen als Knoten „Anonymisierter Mandant“; alter Name,
Kantenvermerke und Aktenbezug werden bei der Ausgabe ersetzt, der gespeicherte Hash wird vorher
geprüft. Die Struktur bleibt bearbeitbar. Neue PDF- und GwG-Nachweise verlangen eine neue Version,
frühere PDF mit Klarnamen bleiben gesperrt, frühere GwG-Bindungen lesbar. Fehlender Aktenzugriff
sperrt weiterhin.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  zeigt einen anonymisierten Mandanten als neutralen Knoten und bleibt bearbeitbar. Vorher rot:
  Dienst 1 Fall, Name im Vermerk 1 Fall, alte Datenbankregel 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Verknüpften Mandanten
  anonymisiert: neutraler Knoten, alter Name nicht im Seiteninhalt, Speichern mit und ohne den
  Knoten gelingt. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `MANDATE-STRUCTURE-001`.

**Festlegung:** Umgesetzt: neutraler Knoten „Anonymisierter Mandant“.

**Rest:** MS/**tests**/service.test.ts schrieb das alte Verhalten fest („does not expose historical
labels…“); der Fall prüft jetzt den neutralen Knoten, weil die Festlegung das verlangt.

### N60

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nur die Erstanalyse übergab der Engine die Person; Neu analysieren und KI-Vertiefung
liefen ohne persönliche Kuratierung.

**Änderung:** Alle drei Läufe nennen die auslösende Person. Der Auftrag der KI-Vertiefung trägt
dafür deren ID, weiterhin keinen Sachverhalt.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/engine-nutzer.test.ts`: nennt der Engine bei allen drei Läufen
  die auslösende Person. Vorher Gegenprobe in eigener Kopie, nutzer in reanalyze.ts entfernt: rot;
  nachher grün (eigener Lauf).
- `apps/web/src/server/jobs/__tests__/risk-analyse-queue.test.ts`: Auftrag enthält die Person.
  Vorher keine eigene Gegenprobe; nachher grün (eigener Lauf).
- `apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts`: Engine-Aufruf mit Person. Vorher
  Gegenprobe in eigener Kopie mit Stand vor dem Paket: 1 von 14 Fällen rot; nachher grün (eigener
  Lauf).

Regeln: `RISK-AI-SUGGESTION-001`.

**Festlegung:** staffId ist im Auftrag optional; Aufträge der Vorversion laufen weiter.

**Rest:** Die Wirkung der Kuratierung in der Engine selbst ist nicht ausgeführt; geprüft ist die
Übergabe der Person.

### N61

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Word-Import löste HTML-Entitäten in zwei Schritten auf, sodass als Text
geschriebene Referenzen ein zweites Mal ersetzt wurden.

**Änderung:** Der Import nutzt decodeEntities aus dem RSS-Paket, das jede Referenz genau einmal
auflöst.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/extract-text.test.ts`: übernimmt Zeichenreferenzen, die im
  Word-Dokument als Text stehen, unverändert. Vorher Gegenprobe in eigener Kopie mit Stand vor dem
  Paket: 8 von 33 Fällen rot, darunter der Import einer echten Word-Datei; nachher grün (eigener
  Lauf).

Regeln: `RISK-AI-SUGGESTION-001`.

### N62

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Auswahl der Markierungen stand als Liste in der Adresse des GET-Exports.

**Änderung:** Eine Teilauswahl geht als POST mit begrenztem Körper an dieselbe Route, eine volle
Auswahl fordert den ganzen Bericht ohne Liste an. Eine unlesbare Auswahl wird abgelehnt, statt still
alle Stellen zu exportieren. Herkunft und Vertraulichkeit werden auch beim POST geprüft.
Nachgebessert: Eine vor dem Update geöffnete Seite nennt ihre Auswahl noch in der Adresse und hätte
still den vollständigen Bericht erhalten; sie erhält jetzt 400 mit dem Hinweis, neu zu laden.

**Nachweis:**

- `apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/__tests__/route.test.ts`:
  exportiert mehr als 1000 gewählte Markierungen vollständig; begrenzt den Anfragekörper; prüft
  Herkunft und Vertraulichkeit. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket: 8 von 14
  Fällen rot; nur die Ablehnung alter Adressen entfernt: 1 Fall rot; nachher grün (eigener Lauf).
- `apps/web/src/lib/__tests__/route-download.test.ts`: sends a payload as a POST body instead of the
  URL. Vorher keine eigene Gegenprobe; nachher grün (eigener Lauf).
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/export-panel.test.tsx`:
  überträgt 1000 von 1001 Markierungen außerhalb der Adresse. Vorher Gegenprobe in eigener Kopie mit
  Stand vor dem Paket: rot, wegen fehlender Farbfunktion schon vor dem Klick; nachher grün (eigener
  Lauf).

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`, `RISK-CONFIDENTIAL-ANALYSIS-001`.

### N63

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die gewählte Farbe wurde gespeichert, Text, Liste und Berichte färbten aber nur nach
Herkunft.

**Änderung:** Eine gemeinsame Funktion bestimmt die Farbe: streitig vor eigener Farbe vor
Herkunftsfarbe. Text, Liste, Exportauswahl, Word und PDF nutzen sie; die Legende erklärt es.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/marking-style.test.ts`:
  zeigt bei eigenen Markierungen die gewählte Farbe. Vorher Gegenprobe in eigener Kopie mit Stand
  vor dem Paket: 1 von 12 Fällen rot; nachher grün (eigener Lauf).
- `apps/web/src/server/risk/export/__tests__/report-model.test.ts`: übernimmt die Farbe der
  Markierung in Text und Tabelle. Vorher Gegenprobe in eigener Kopie mit Stand vor dem Paket:
  Herkunftsfarbe statt #a855f7; nachher grün (eigener Lauf).

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Laut Festlegung.

### N64

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formularübertragung macht aus jedem Zeilenumbruch zwei Zeichen, das Eingabefeld
zählt eines. Die Kanzlei kürzte danach still, das Portal wies ab. Dieselbe Ursache traf alle übrigen
mehrzeiligen Formulare der Konsole.

**Änderung:** parseFormData liefert Texte überall mit LF-Umbrüchen; für Formulare ohne parseFormData
gibt es formText und formEntries. Die eigene Hülle server/tcms/formulardaten.ts ist entfallen.
Gekürzt wird im Tax-CMS nie; zu lange Texte sind ein Feldfehler, und der Dienst wird nicht zum
Speichern gerufen. Terminwunsch, Service-Rückmeldung, Bescheid-Erläuterung,
Jahresabschluss-Rückfrage, Beratungsaufnahme und Lohnaufnahme nehmen Texte an der Höchstlänge jetzt
an.

**Nachweis:**

- `apps/web/src/server/tcms/durchfuehrung/__tests__/formular.test.ts`: Kommentar an der Höchstlänge
  mit Umbrüchen vollständig; über der Höchstlänge Feldfehler; Gegenzeichnen. Vorher rot: 7 Fälle in
  4 Dateien, formulardaten.ts fehlte; nachher grün.
- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal-aktionen.test.ts`: Freitexte an der
  Höchstlänge mit Zeilenumbrüchen (Aufgabe, Zurückgeben, Ereignismeldung). Vorher rot: Text als zu
  lang abgewiesen; nachher grün.
- `apps/web/src/server/actions/__tests__/form-data.test.ts`: Zeilenumbrüche zählen wie im
  Eingabefeld, auch in wiederholten Feldern; Dateien unverändert. Vorher rot: 1 Fall (Text als zu
  lang abgewiesen); nachher grün.
- `apps/web/src/server/actions/__tests__/form-newlines.test.ts`: fünf Formulargruppen ohne
  parseFormData an der Höchstlänge. Vorher rot: 5 failed; nachher grün.
- `apps/web/src/app/portal/(protected)/appointments/__tests__/actions-access.test.ts`: Notiz an der
  Höchstlänge mit Zeilenumbrüchen. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/client-assistance/__tests__/form-data.test.ts`: Antwort mit 12.000 Zeichen
  und Umbruch. Vorher rot: 1 Fall; nachher grün.
- `apps/web/src/server/actions/__tests__/form-data-migration.test.ts`: kein Object.fromEntries auf
  ein Formular. Vorher rot in der Kopie mit den alten Lesern: 13 Stellen; nachher grün.

Regeln: `TCMS-DIENST-001`.

**Rest:** Bei unzulässigen Zeichen oder Überlänge in Schrittkommentar, Bemerkung oder
Ergebniskommentar steht die Meldung nur in der Zusammenfassung, ohne Feldnamen. Das war schon vorher
so.

### N65

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Meldung wertete 5xx als „nicht erreichbar“, die Verknüpfung denselben Fall als
offenen Ausgang.

**Änderung:** Eine gemeinsame Einstufung (eindeutigAbgelehnt in zustand.ts) gilt für Meldung und
Verknüpfung: Nur 4xx, offener Breaker und lokale Abweisung sind verlässlich, 5xx ist ein offener
Ausgang. Ein gestörtes Lesen vor dem ersten Schreibzugriff bleibt „nicht erreichbar“. Der
Upload-Text behauptet bei offenem Ausgang nicht mehr „nicht angehängt“.

**Nachweis:**

- `apps/web/src/server/tcms/__tests__/zustand.test.ts`: 5xx auf Schreibzugriff: Ausgang offen (alter
  Erwartungswert für 503 nach der Festlegung angepasst). Vorher rot: 4 failed | 23 passed (mit
  aktion.test.ts); nachher grün.
- `apps/web/src/server/tcms/__tests__/aktion.test.ts`: N65: gestörtes Lesen vor dem Schreiben ist
  „nicht erreichbar“, danach und beim Schreiben offen. Vorher rot: im selben Lauf; nachher grün.
- `apps/web/src/server/tcms/durchfuehrung/__tests__/nachweis-aktion.test.ts`: offener Ausgang: kein
  „nicht angehängt“. Vorher rot: 9 failed | 47 passed (mit portal-aktionen.test.ts); nachher grün.

Regeln: `TCMS-DIENST-001`, `TCMS-NACHWEIS-001`.

**Festlegung:** Festlegung umgesetzt: 5xx auf einen Schreibzugriff ist ein offener Ausgang;
Leitfaden und Test angeglichen.

### N66

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Jeder Start der Kettenprüfung begann beim ersten Eintrag; die erreichte Stelle ging
verloren.

**Änderung:** Nach dem Zeitbudget oder einer Störung setzt „Prüfung fortsetzen“ an der letzten vom
Dienst bestätigten Position fort und zählt die Einträge zusammen; „Von vorn prüfen“ beginnt neu.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/tcms/__tests__/audit.test.tsx`: Fortsetzung über das
  Zeitbudget hinaus (5 Fälle, auch Bruch hinter der ersten Grenze und unbrauchbarer Zustand). Vorher
  rot: 5 failed | 14 passed; nachher grün.

Regeln: `TCMS-DIENST-001`.

**Rest:** Die Zahl der bisher geprüften Einträge kommt mit dem Absenden vom Browser zurück und dient
nur der Anzeige; geprüft wird im Dienst. Mit echtem Dienst nicht gelaufen.

### N67

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nach der Klärung fehlte der Meldevorgang; dasselbe Formular begann mit seinem alten
Schlüssel eine neue Meldung samt zweiter Ablage.

**Änderung:** Trägt eine Anlage desselben Schlüssels bereits eine Ereignis-ID, wird nichts abgelegt
und nichts gemeldet; die Seite nennt die vorhandene Vorgangsnummer. Bestätigt die Klärung auf der
Seite die Meldung des offenen Formulars, beginnt es mit neuem Schlüssel.

**Nachweis:**

- `apps/web/src/server/tcms/__tests__/meldevorgang-db.test.ts`: offen, geklärt, erneut gesendet
  (Antwort verloren bzw. Störung): vorhandenes Ereignis, keine zweite Anlage, nichts ungeklärt.
  Vorher rot: 2 failed | 9 passed; nachher grün.
- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal-aktionen.test.ts`: schon angenommen:
  Hinweis mit der vorhandenen Vorgangsnummer, keine neue Meldung. Vorher rot: 2 failed | 39 passed;
  nachher grün.
- `apps/web/src/components/tcms/__tests__/meldung-schluessel.test.tsx`: Klärung bestätigt die
  Meldung des Formulars: leeres Formular mit neuem Schlüssel; eine andere Meldung lässt es stehen.
  Vorher rot: Modul meldebereich fehlte; nachher grün.

Regeln: `TCMS-NACHWEIS-001`.

**Rest:** Eine Meldung ganz ohne Anlagen hinterlässt nach der Klärung keine Spur in der Datenbank;
dort verhindert nur das neu beginnende Formular bzw. der Idempotenzschlüssel des Dienstes (24 h)
eine zweite Meldung. Fall S7 in meldevorgang-wettlauf-db.test.ts deshalb auf eine Meldung ohne
Anlagen umgestellt.

### N68

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular der §-153-Würdigung blieb nach dem Speichern eingehängt und behielt die
alte Entscheidung.

**Änderung:** Die Eingabe trägt einen Schlüssel aus dem Stand der Würdigung: Die Folgeentscheidung
beginnt ohne Vorauswahl, die Rückmeldung bleibt stehen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx`: §
  153 nach „Weitere Klärung“: Folgeentscheidung ohne Vorauswahl, Rückmeldung bleibt stehen. Vorher
  rot: 1 failed | 15 passed; nachher grün.

Regeln: `TCMS-DIENST-001`.

### N69

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Detailbereiche ohne Schlüssel je Objekt; das Formular der Sammelfreigabe verschwand mit
der letzten auswählbaren Zeile.

**Änderung:** Detailbereiche von Risiken, Kontrollen, Ereignissen und Ländern sind je Objekt eigene
Bereiche, die Meldung zu A steht nicht mehr unter B. Die Rückmeldung der Sammelfreigabe bleibt
stehen, auch wenn nichts mehr auswählbar ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/objektwechsel.test.tsx`: Meldung
  zu Risiko, Kontrolle, Ereignis, Land A nicht unter B; Sammelfreigabe: Rückmeldung bleibt (2
  Fälle). Vorher rot: 9 failed; nachher grün.

Regeln: `TCMS-DIENST-001`.

### N70

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Zeilen hatten keine eigene Identität, der Papierkorb verringerte nur die Anzahl;
die Bestätigung lag im geschlossenen Formular.

**Änderung:** Die Wünsche sind eine Liste mit festen IDs und werden nach ID entfernt, auch der
erste. Die Schaltfläche heißt „Wunsch N entfernen“. Die Bestätigung steht außerhalb des Formulars.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/appointments/__tests__/request-form.test.tsx`: mittleren und
  ersten Wunsch entfernen, FormData prüfen; Bestätigung sichtbar. Vorher rot: kein role="status";
  Gegenprobe mit altem Verhalten: slot1_starts „2026-07-03T10:00“ statt „2026-07-04T10:00“; nachher
  grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): mittleren
  Wunsch entfernen und senden. Vorher rot in der Gegenprobe (Behebung in eigener Kopie
  zurückgenommen): 2 und 1 Fall; nachher Datenbank enthält Wunsch 1 und 3, Bestätigung bleibt
  sichtbar.

Regeln: `APPT-BERLIN-WALLCLOCK-001`.

### N71

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Auswahl lag im Zustand der weiter montierten Leiste und wurde nicht mit den
angezeigten Zeilen abgeglichen.

**Änderung:** Ein Wechsel der Liste verwirft die Auswahl; Leiste und Häkchen beginnen gemeinsam neu.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/requests/__tests__/listenwechsel.test.tsx`: Auswahl nach
  Seiten- und Filterwechsel. Vorher rot: Einträge der vorigen Seite bleiben ausgewählt; nachher
  grün.
- `apps/web/src/app/staff/(protected)/requests/__tests__/listenwechsel.test.tsx`: Begründung bleibt,
  wenn keine schließbare Anforderung übrig ist. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/requests/__tests__/listenwechsel.test.tsx`: Tastaturfokus
  bleibt beim Blättern auf der Seitennavigation. Vorher rot; im Browser Fokus auf BODY; nachher
  grün.

### N72

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zuständigkeit, Erledigung und Anstoß wurden nur beim ersten Aufbau der Zeile aus den
Serverdaten übernommen.

**Änderung:** Die Zeile zeigt immer die Props und überlagert sie nur während eines eigenen
Speichervorgangs.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: zeigt
  nach einer Übergabe Zuständigkeit, Frist und Stand aus den Props. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### N73

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Dokument-ID eines gelungenen Uploads ging verloren, wenn der zweite Schritt
scheiterte.

**Änderung:** Portalantwort und Upload-Dialog merken sich die ID zur gewählten Datei, verwenden sie
beim nächsten Versuch und verwerfen sie bei Dateiwechsel.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx`: zwei
  Versuche, ein Upload; andere Datei lädt neu. Vorher rot: „expected "vi.fn()" to be called once,
  but got 2 times“; nachher grün.
- `apps/web/src/components/__tests__/document-upload-button.test.tsx`: Fehler nach dem Upload,
  erneuter Klick. Vorher rot: „expected 2 to be 1“; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank),
  Upload-Antwort im Browser nachgestellt: drei Versuche mit derselben Datei. Vorher rot in der
  Gegenprobe (Behebung in eigener Kopie zurückgenommen): Antwort 1, Dialog 1 Fall; nachher ein
  Upload, Antwort mit Dokument gespeichert.

**Rest:** Im Browser ohne echten Objektspeicher geprüft, die Upload-Antwort war nachgestellt. Der
Upload-Dialog der Kanzlei nur per Test.

### N74

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Kacheln zählten ohne den Zugriffsfilter der verlinkten Listen.

**Änderung:** Mandanten, Dokumente, Telefonzettel, Workflows und Änderungsanträge zählen mit
demselben Filter wie ihre Listen. FEATURES.md nannte Zähler noch ausdrücklich ungefiltert und ist
angepasst.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/dashboard/__tests__/kpi-widgets-db.test.ts`: Kachel gleich
  Liste bei vertraulichem Mandanten. Vorher rot: gesperrte Mandanten mitgezählt; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`.

**Festlegung:** Kacheln und Listen zeigen den für die Person sichtbaren Bestand (Festlegung im
Paket).

### N75

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Wie M80: Reset nativer Action-Formulare bei kontrollierten Auswahlfeldern und Kästchen.

**Änderung:** identity-document-review, start-check-cycle-form, add-id-doc-form und consent-editor
senden über die Hülle. Ausweistyp, Person, Einladung und Empfänger bleiben nach Ablehnung stehen und
gehen unverändert erneut mit.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  Ausweistyp und identifizierte Person bleiben nach einer Ablehnung. Vorher rot: [
  'PERSONALAUSWEIS', 'owner:1' ] statt [ 'REISEPASS', 'owner:2' ]; nachher grün (in dieser Prüfung
  erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  Einladung und Empfänger bleiben nach einer Ablehnung. Vorher rot: Einladung nach Ablehnung
  abgewählt; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx`:
  Einwilligungsstand. Vorher rot: Eingaben nach Ablehnung leer; nachher grün (in dieser Prüfung
  erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: behält
  Ausweistyp, Person, Angaben und Dateien nach einer Ablehnung. Vorher rot gegen den Altstand;
  nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

**Rest:** components/tcms/kontrollen/zustaendigkeit.tsx gehört laut Auftrag als M77 zum Paket tcms
und ist dort noch zu beheben.

### N76

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Höchstlängen standen nur im Server-Schema; Formulare begrenzten nicht, zeigten keinen
Feldfehler, und der Zwischenstand wiederholte abgelehnte Eingaben endlos.

**Änderung:** lib/text-limits.ts gibt die Grenzen für Formular und Server vor. Felder begrenzen die
Eingabe, Vorbelegungen werden gekürzt, Ablehnungen nennen Feld und Grund. Der Zwischenstand wartet
nach einer abgelehnten Eingabe auf die Korrektur, sagt das Ende der Einladung an und wiederholt nur
andere Fehler.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/eingabegrenzen.test.tsx`:
  kürzt die Vorbelegung einer Textstelle mit 201 Zeichen und speichert; zeigt eine Ablehnung am
  Feld; Grenzen in Markierung, Recherche und neuer Subsumtion. Vorher rot: 7 von 11; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/draft-sync.test.tsx`: nennt ein zu langes Feld und
  wartet auf die Korrektur; speichert nach dem Ende der Einladung nicht weiter; kein Fehler nach dem
  Zurücknehmen. Vorher rot: 3 von 12; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts`: nennt bei zu langen
  Angaben Person, Feld und Höchstlänge. Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/app/portal/(protected)/stammdaten/__tests__/eingabegrenzen.test.tsx`: begrenzt jedes
  Feld auf die Länge des Server-Schemas; nennt bei einer Ablehnung Feld und Grund. Vorher rot: beide
  Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/eingabegrenzen.test.tsx`: begrenzt Beschreibung und
  Einheit einer Rechnungsposition und die Notizen eines Bescheids. Vorher rot: maxLength -1; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/__tests__/create-client-actions.test.ts`: lehnt einen
  Namen ab, den Bearbeitung und Portal nicht mehr annehmen. Vorher rot gegen den alten Stand;
  nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/eingabegrenzen.test.tsx`: begrenzt den Namen bei der
  Mandantenanlage. Vorher rot mit alter Seite; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Firmenname im GwG-Onboarding 200 auf 255 Zeichen angehoben wie in den Stammdaten;
Mandantenanlage auf 255 begrenzt.

### N77

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Server nahm eine Begründung an, das Formular bot kein Feld dafür an.

**Änderung:** Beim Ablehnen gibt es das optionale Feld „Begründung“ mit höchstens 1000 Zeichen, am
Server und im Formular gleich begrenzt. Die Begründung steht in der Benachrichtigung und beim
eigenen Antrag.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Feld vorhanden,
  Begründung in Antrag, Benachrichtigung und Liste; leer erlaubt; mehr als 1000 Zeichen am Feld
  abgelehnt. Vorher rot: kein Feld note, Begründung nicht angezeigt; nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte absences/page.tsx (mit N9). Vorher
  rot: 3 failed; nachher grün.

Regeln: `ABSENCE-CALENDAR-001`.

**Festlegung:** Optionales Textfeld „Begründung“ beim Ablehnen.

### N78

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Quote nutzte die Statuszählung des Gesamtbestands; zwei Abfragen hatten keine
Verwendung.

**Änderung:** Eigene Zählung über 90 Tage ohne abgebrochene Anforderungen; ohne Anforderungen im
Zeitraum steht ein Strich. Die zwei ungenutzten Abfragen sind entfernt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/reports/__tests__/umsatz-und-antwortrate-db.test.tsx`: alte,
  neue und abgebrochene Anforderungen. Vorher rot: Gesamtbestand gezählt; nachher grün.

**Festlegung:** 90 Tage, abgebrochene zählen nicht im Nenner (Festlegung im Paket).

### N79

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die erneute Einladung überschrieb den vorhandenen Kontakt mit leeren Formularfeldern;
der Audit-Eintrag hatte keinen Vorher-Stand.

**Änderung:** Leere optionale Felder bleiben unverändert. Trifft die E-Mail einen vorhandenen oder
deaktivierten Ansprechpartner, fragt das Formular vor der Änderung zurück. Der Audit-Eintrag enthält
den Vorher-Stand; ein Login-Link lässt sich direkt aus der Zeile erneut senden. Nachgebessert: Zwei
gleichzeitige Anlagen derselben E-Mail laufen jetzt nacheinander; die zweite erhält die Rückfrage.
Beim Bearbeiten wird ein leerer Name abgelehnt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: Telefon
  und Rolle bleiben, Rückfrage, Vorher-Stand im Audit. Vorher rot: 14 von 14 (mit M92); nachher
  grün.
- `apps/web/src/components/__tests__/client-contacts-panel.test.tsx`: Rückfrage und Zeilenaktion.
  Vorher neu; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: nimmt
  beim Bearbeiten keinen leeren Namen an. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/contacts/__tests__/einladung-db.test.ts`: fragt
  auch bei zwei gleichzeitigen Anlagen derselben E-Mail nach. Vorher grün (vor der Sperre nicht
  nachstellbar); nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### N80

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Proxy übernahm in returnTo nur den Pfad; die ursprüngliche Query hing als eigene
Parameter an der Anmeldeseite.

**Änderung:** returnTo enthält Pfad und Query, ohne den Cache-Parameter der Client-Navigation. Im
Portal gilt die Grenze von 500 Zeichen; längere Ziele werden auf den Pfad gekürzt. Nachgebessert:
Das Ziel ging an zwei weiteren Stellen verloren: beim Absenden der Anmeldung, bevor das Skript
geladen ist, und bei widerrufener Sitzung mit noch vorhandenem Cookie. Der Proxy gibt Pfad und Query
als internen Header an die Layouts weiter. Die Prüfung des Ziels steht für die Kanzlei nur noch
einmal (safe-return-to.ts statt drei Kopien).

**Nachweis:**

- `apps/web/src/__tests__/proxy-session-cookie.test.ts`: Pfad und Query für Portal und Kanzlei,
  _rsc, Längengrenze. Vorher rot: 5 failed, 12 passed; nachher grün.
- `apps/web/src/__tests__/redirect-location.test.ts`: behält das Rücksprungziel beim Zurückleiten
  auf die Anmeldung. Vorher rot; nachher grün.
- `apps/web/src/__tests__/proxy-session-cookie.test.ts`: Rücksprungziel bei vorhandenem Cookie:
  Layout erhält Pfad und Query, Angabe des Clients wird verworfen. Vorher rot: 4 failed; nachher
  grün.
- `apps/web/src/app/__tests__/protected-layouts.test.tsx`: widerrufene Sitzung behält das Ziel samt
  Query (Kanzlei mit und ohne Cookie, Portal). Vorher rot: 3 failed; nachher grün.
- `apps/web/src/app/api/staff/force-logout/route.test.ts`: GET reicht nur Ziele der
  Kanzlei-Oberfläche weiter; Abmelden nimmt keines mit. Vorher rot: 1 failed (Weitergabe); die
  Abweisungen galten schon vorher; nachher grün.
- Bedienprobe im Chromium gegen den Entwicklungsserver im Container: Lesezeichen ohne Sitzung
  (Kanzlei, Portal); Abmelden an Gerät 2, Neuladen an Gerät 1. Vorher Ziel ging bei widerrufener
  Sitzung verloren (Unit-Tests rot); nachher Anmeldung mit vollem Ziel, in der Kanzlei danach die
  aufgerufene Seite; im Portal steht das Ziel im Formular.

**Rest:** Ist die Sitzung widerrufen und jemand klickt in einem noch offenen Tab auf einen Link,
führt die einzelne Seite ohne Ziel zur Anmeldung. Neuladen, Lesezeichen und Links aus Mails behalten
das Ziel.

### N81

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim „Beibehalten“ wurde das entschlüsselte Geheimnis gelesen und neu verschlüsselt;
ein nicht entschlüsselbares kam als leerer Wert an und überschrieb den Geheimtext.

**Änderung:** SMTP: „beibehalten“ schreibt den vorhandenen Geheimtext in derselben Transaktion
unverändert weiter; „nicht lesbar“ ist ein eigener Zustand mit Warnung, der Testversand nennt den
Grund. n8n: dasselbe für Signatur-Secret und API-Key, die Stufe „Verbinden“ bleibt mit Warnung
offen. Eine n8n-Alt-Konfiguration mit nicht lesbarem Geheimnis lässt sich erst nach Neueingabe
umstellen, statt es zu verlieren.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: erhält ein
  nicht entschlüsselbares Passwort beim Ändern anderer Felder. Vorher rot: Zustand fehlte, Passwort
  leer; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-unlesbar-db.test.ts`: alle 7
  Fälle (Seite, Speichern, Ersetzen, Entfernen, andere Instanz, API-Test, Alt-Konfiguration). Vorher
  rot: 7 von 7, u. a. apiKeyEncrypted und signingSecretEncrypted null; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-form-render.test.tsx`: benennt
  nicht lesbare Geheimnisse; klappt die Verbindung auf. Vorher rot gegen den alten
  Formularabschnitt; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-unlesbar-db.test.ts`: gesamte
  Datei mit n8n-Einstellungen vom Basisstand (Containerkopie). Vorher 7 von 7 rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: erhält ein
  nicht entschlüsselbares Passwort beim Ändern anderer Felder; mit Code vom Basisstand
  (Containerkopie). Vorher rot; nachher grün.

Regeln: `AUDIT-HASH-CHAIN-001`.

### N82

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Summen entstanden aus den höchstens 50 geladenen Tabellenzeilen, die offenen
Einträge aus der Differenz zweier IDs einer von allen Kanzleien genutzten Sequenz.

**Änderung:** Segmentzahl, Einträge und Größe kommen aus einer Aggregation über alle Segmente,
offene Einträge aus einer Zählung. Die Tabelle weist aus, dass sie nur die letzten 50 zeigt.
Gegenprüfung: Seite gegen PostgreSQL mit 53 Segmenten und fremden Einträgen dazwischen geprüft; mit
Summen aus der Tabelle wird der Test rot. Keine weitere ID-Differenz oder begrenzte Summe in der
Administration gefunden. Ohne Änderung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/archive/__tests__/page-db.test.tsx`: 53 Segmente,
  Einträge einer zweiten Kanzlei dazwischen, Rolle taxtronik_app. Vorher rot: ['50','350','8'] statt
  ['53','371','3']; ohne Archiv 1.976 statt 2; nachher grün.

Regeln: `AUDIT-ARCHIVE-001`.

### N83

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Prisma maskiert %, _ und den umgekehrten Schrägstrich in contains nicht; drei
Kandidatenfunktionen setzten den Begriff ebenso ein.

**Änderung:** containsIgnoringCase maskiert in allen Textfiltern, die Migration maskiert in den drei
Kandidatenfunktionen gleich. Ein Guard meldet neue unmaskierte Filter.

**Nachweis:**

- `apps/web/src/server/db/__tests__/suchbegriffe-db.test.tsx`: neun Einstiege mit %, _ und
  umgekehrtem Schrägstrich. Vorher rot: Platzhalter treffen fremde Titel; nachher grün.
- `apps/web/src/__tests__/suchbegriffe-guard.test.ts`: kein unmaskierter Textfilter. Vorher rot: 67
  Stellen im Ausgangsstand 743580e6; nachher grün.
- `packages/db/src/__tests__/like-pattern.test.ts`: Maskierung gegen PostgreSQL. Vorher neu; nachher
  grün.
- `apps/web/src/server/db/__tests__/suchbegriffe-db.test.tsx`: acht Seiten: doppelter Parameter und
  Nullbyte. Vorher rot (Gegenprobe: 10 von 17 Fällen); nachher grün.
- `apps/web/src/lib/__tests__/list-page.test.ts`: searchTerm. Vorher rot; nachher grün.
- `apps/web/src/server/audit/__tests__/query.test.ts`: Nullbyte in Aktion und Ressource wird
  abgewiesen. Vorher rot; nachher grün.
- `apps/web/src/__tests__/suchbegriffe-guard.test.ts`: Suchbegriff nur über searchTerm. Vorher rot:
  server/reminders/queries.ts; nachher grün.

Regeln: `ACCESS-SEARCH-SCOPE-001`.

### N84

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Beide Jobs lasen invoiceMode bzw. poaMode nicht; der Modulschalter des Workers kannte
nur boolesche Module.

**Änderung:** Beide Jobs halten. Weiterer Einstieg derselben Ursache: Wird eine schon versandte
Vollmacht bei ausgeschaltetem Modul unterschrieben, ging POA_SIGNED mit gesperrtem Link hinaus. Nach
der Festlegung entfällt auch dieser Hinweis; Status und Nachweis bleiben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: schreibt bei
  ausgeschaltetem Vollmachtsmodul mit Ansprechpartner / freier Unterzeichnerin nur Status und
  Nachweis. Vorher rot: Hinweis POA_SIGNED vorhanden; nachher grün.
- apps/worker/src/jobs/**tests**/invoice-overdue-check-db.test.ts, poa-expiry-check-db.test.ts:
  Modul aus. Vorher rot in der Gegenprobe (Quelle auf HEAD): notified 1; nachher grün.

Regeln: `INV-DUE-OVERDUE-001`, `POA-LIFECYCLE-001`.

**Festlegung:** Bei abgeschaltetem Modul laufen die Statuswechsel weiter, Hinweise entfallen.

**Rest:** Die Kanzlei erfährt von einer Unterschrift bei ausgeschaltetem Modul nur noch aus
Vollmachtenliste und Protokoll. Das folgt der Festlegung, ist dort aber nicht eigens genannt.

### N85

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der im Browser geladene Stand wurde nicht mitgeschickt; die Schalter sendeten den
ganzen Routeninhalt, und die Prüfung verglich nur Werte derselben Transaktion.

**Änderung:** Routen, n8n-Verbindung, Kanzlei-Stammdaten, Erscheinungsbild, Briefkopf, rechtliche
Links, SMTP-Zugang und Datenschutzangaben senden einen Inhalts-Hash des geladenen Stands; der Server
vergleicht ihn unter Sperre und weist veraltete Seiten mit Hinweis ab. Die Routenschalter ändern
über eine eigene Action nur ihr Feld.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: parallele
  Änderung einer Route: Editor, Event-Abos, Schalter, Verbindungstest. Vorher rot: expected { ok:
  true } to match object { ok: false }; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts`: Stand des
  Verbindungsformulars nach Freigabe durch eine Route (3 Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/stammdaten-veraltet-db.test.tsx`: je
  Formular: die alte Seite setzt eine fremde Änderung nicht zurück; von zwei gleichzeitigen ersten
  Speicherungen gelingt eine; SMTP und n8n nach Zurücksetzen. Vorher rot: 17 failed (17), expected {
  ok: true } to match object { ok: false }; nachher grün.
- `apps/web/src/components/__tests__/form-revision.test.tsx`: Formulare mit eigenem Zustand
  übernehmen den Stand nur nach eigenem Speichern. Vorher neu; nachher grün.

Regeln: `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Vergleich über einen Inhalts-Hash statt updatedAt, damit ein Verbindungstest offene
Editoren nicht ungültig macht. Geheimnisse gehen nur als „hinterlegt ja/nein“ ein. Nicht umgestellt:
Zugriffsmodus, Mailversand, Steuerregion und Zeitstempelstelle; dort setzt das Formular eine
einzelne, bewusst getroffene Wahl samt Zusatzfeld.

**Rest:** Angepasste Alt-Tests: Die Actions verlangen den geladenen Stand und geben revision zurück,
die Formulare haben die Pflichtangabe revision. Betroffen sind settings-atomicity-db,
smtp-passwort-db, settings-form-parsing, branding-a11y, smtp-form, n8n-connection-submit,
n8n-connection-state, n8n-form-state, n8n-form-hooks, n8n-form-render, n8n-form-payload,
n8n-endpoint-import-actions, n8n-delivery-actions, privacy/actions, abgelehnte-aktionen,
eingaben-nach-ablehnung, connection-signing-sync, n8n-settings-db, validation und
delivery-cancellation.

### N86

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Import erkannte das verwaltete Credential nur am Namen; die Rotation änderte das
Token in n8n nicht und vermerkte nichts.

**Änderung:** Die Rotation schreibt das neue Token in das verwaltete Credential und meldet das
Ergebnis. Gelingt das nicht, merkt callback_unsynced_since den Zeitpunkt; der Import warnt, solange
das Credential in n8n seitdem nicht geändert wurde. Selbst angelegte Credentials bleiben unberührt.
Hat eine gleichzeitige Rotation das Token schon ersetzt, gilt der Abgleich wieder als offen und die
Meldung verlangt eine weitere Rotation.

**Nachweis:**

- `apps/web/src/server/n8n-settings/__tests__/rueckkanal-db.test.ts`: Import, Rotation, Import: das
  angelegte Credential gilt weiter; warnt beim Import, solange das Credential das alte Token enthält
  (7 Fälle). Vorher rot (5 failed, 2 passed); nachher grün.
- `packages/db/src/__tests__/n8n-bestand-migration.test.ts`: übernimmt die letzte Erneuerung des
  Rückkanal-Tokens aus dem Protokoll. Vorher neu mit der Migration; nachher grün.

**Rest:** Listen, Anlegen und Ändern des Credentials samt gespeichertem Token zusätzlich in einem
n8n 3.7.4 ohne Netz ausgeführt.

### N87

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Reine Datumsspalten liefen durch die gemeinsame Formatierung für Zeitpunkte.

**Änderung:** Der Rechnungsexport gibt Rechnungsdatum und Fälligkeit als Datum ohne Uhrzeit aus; der
Dateiname nutzt den Berliner Kalendertag. Nachprüfung: Der Dateiname des Anforderungsexports nutzte
noch den UTC-Tag, ebenso „Erledigt am“ im Fristenkontrollbuch, während die Seite den Berliner Tag
zeigt. Beide nutzen jetzt den Berliner Kalendertag.

**Nachweis:**

- `apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts`: Sommer- und
  Winterdatum im Rechnungsexport, Fälligkeit im Anforderungsexport. Vorher rot: 4 von 4 Fällen,
  „10.07.26, 02:00:00“; nachher grün.
- `apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts`: Dateiname und
  „Erledigt am“ kurz nach Mitternacht. Vorher rot: 2 Fälle; nachher grün.
- `apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts`: Gegenprobe in
  eigener Kopie mit zurückgenommener Behebung: Datum mit Uhrzeit. Vorher rot: 3 Fälle; nachher grün.

### N88

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Nachtrag zu ADR 0013 vom 2. Dezember 2026 war nur in einem Teil der Dokumentation
nachgezogen.

**Änderung:** Betriebshandbuch und Fehlertabelle der Anwenderdoku beschreiben jetzt: Aktivstatus
beim Speichern gewählt, Test empfohlen, URL- und Eventänderungen verwerfen nur den Prüfnachweis,
neues Signatur-Secret deaktiviert alle Routen. Drei weitere Stellen mit dem alten Ablauf sind mit
angeglichen.

**Nachweis:**

- `apps/web/src/server/n8n-settings/__tests__/n8n-settings-db.test.ts`: legt eine aktivierte Route
  an und gibt die Verbindung für explizite Routen frei; bricht bei geändertem Ziel wartende
  Zustellungen ab und setzt die Verifikation zurück. Vorher gruen (Verhalten unverändert, belegt den
  Text); nachher grün.

**Festlegung:** Wie festgelegt nur Dokumentation geändert.

**Rest:** Reine Textänderung; geprüft durch Abgleich mit ADR 0013, dem Code und Prettier.

### N89

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Host-Prüfung lief vor der Lease-Logik; ihr Fehler landete im Abfang für
Datenbankfehler und wurde nur protokolliert.

**Änderung:** Im Produktionsmodus mit nicht auflösbarem Host gegen PostgreSQL geprüft: DELAYED mit
Fehlertext und Wartezeit; ein Datenbankfehler startet keine Wartezeit.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/audit-anchor-host-check-db.test.ts`: ganze Datei (2). Vorher rot
  in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`.

### N90

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Bei leerer Trefferliste kehrte der Job zurück, bevor er den Marker schrieb.

**Änderung:** Mit echtem Parser, Job und PostgreSQL geprüft: Auch ein leerer, erreichbarer Feed
setzt den Marker.

**Nachweis:**

- eigene Probe (nicht im Repo): tax-news-fetch mit drei Feeds: leerer Feed, Marker je Kanzlei.
  Vorher nur aktueller Stand aussagekräftig (alter Code bricht hier schon an N97 ab); nachher grün.
- `apps/worker/src/jobs/__tests__/tax-news-fetch.test.ts`: Marker ohne neue Einträge. Vorher rot in
  der Gegenprobe (Quelle auf HEAD); nachher grün.
- `apps/web/src/server/tax-news/__tests__/fetcher.test.ts`: ganze Datei (4). Vorher rot in der
  Gegenprobe (Quelle auf HEAD); nachher grün.

**Festlegung:** Der Marker wird gesetzt, wenn mindestens ein Feed erfolgreich abgerufen wurde.

### N91

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** audit-rotate las AUDIT_ARCHIVE_* aus process.env; der worker-Dienst reichte die
Variablen nicht durch.

**Änderung:** Die Archivseite der Administration nannte fest 90 Tage. Sie zeigt jetzt
AUDIT_ARCHIVE_MIN_AGE_DAYS; der app-Container erhält den Wert. Regeltext ergänzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/archive/__tests__/page-db.test.tsx`: nennt das
  eingestellte Mindestalter der Auslagerung (30 Tage, 1 Tag). Vorher rot; nachher grün.
- `scripts/tests/worker-env-compose.test.mjs`: Einstellungen der Audit-Archivierung: app erhält das
  Mindestalter. Vorher rot; nachher grün.
- `packages/config/src/__tests__/env-audit-archive.test.ts`: 9 Fälle. Vorher ; nachher grün.
- `apps/worker/src/jobs/__tests__/audit-rotate*.test.ts`: 37 Fälle. Vorher ; nachher grün.

Regeln: `AUDIT-ARCHIVE-001`.

**Festlegung:** Einstellbar laut Festlegung. Grenzen: 1–3650 Tage, 1–50000 Einträge. HARD wird
weiter mit Warnung wie SOFT behandelt.

### N92

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Kurzbefehle (up, down, restart, compose, --infra) luden die .env nicht; Compose
wertete sie selbst aus und kürzte `$…` und ` #…`.

**Änderung:** Alle Kurzbefehle laufen über compose_passthrough, das vorher load_env aufruft, wie
deploy.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_compose_shortcuts_pass_env_values_like_deploy. Vorher rot:
  ./taxtronik up -d passes SMTP_PASSWORD as 'ungesetzt'; nachher grün.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): SMTP_PASSWORD mit $ und # im echten Compose-Modell. Vorher
  Pa (gekürzt); nachher vollständig.
- `scripts/tests/ops-lib.test.sh`: test_compose_shortcuts_pass_env_values_like_deploy mit altem
  taxtronik (Gegenprobe). Vorher rot; nachher grün.

**Rest:** Compose gibt für `$Name` in der .env weiter eine folgenlose Warnung aus. Werte mit `${`
ohne Klammer oder führendem Anführungszeichen lehnt Compose mit Meldung ab, auch bei deploy.

### N93

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Testdateien und Shell-Skripte werden in package.json und ci.yml einzeln aufgezählt;
Lücken meldete niemand.

**Änderung:** Keine weitere Änderung.

**Nachweis:**

- `scripts/tests/testaufrufe-ci.test.mjs`: zusätzliche Testdatei und zusätzliches Shell-Skript ohne
  Aufruf (Linux-Kopie). Vorher rot, nennt beide Dateien; nachher ohne sie grün.
- `scripts/tests/test_provision_signal_llm.py`: python:3.12-slim ohne Netz; Gegenprobe mit
  abgeschwächtem tar-Filter. Vorher Gegenprobe rot (13 Tests, 1 Fehler); nachher unverändert: 13
  Tests, OK.
- `scripts/tests/sync-contract-redteam.test.mjs`: über pnpm guard:tcms-contract. Vorher ; nachher
  grün, 21 Tests.

**Festlegung:** unittest statt pytest, damit keine neue Abhängigkeit in die CI kommt.

**Rest:** pnpm test:signal-llm ist im Prüf-Image rot: Debian 12 bringt Python 3.11.2 ohne
tarfile-Filter. Welches Python der CI-Runner hat, ist hier nicht feststellbar; der Lauf dort steht
aus.

### N94

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** verify:chain wählte die TSA nur nach TIMESTAMP_AUTHORITY_URL; ohne sie bestätigte der
lokale Adapter jedes gespeicherte Token ungeprüft.

**Änderung:** selectTsa ist die einzige Auswahl (Kanzlei-Einstellung, TIMESTAMP_AUTHORITY_URL,
GlobalSign) für CLI, Worker und Web. Die CLI prüft je Kanzlei und nennt die Stelle mit Herkunft; der
lokale Adapter bestätigt nur noch Siegel ohne Token. Nebenbei behoben: eine gesetzte, aber leere
Variable brach die CLI mit Exit 2 ab. Gegenprüfung: Befund bestätigt; pnpm verify:chain selbst gegen
die eigene Datenbank ausgeführt. Der Test zu Siegeln ohne Token wurde durch die neue Tagesprüfung
unspezifisch und prüft jetzt eigene Tage je Siegel. Mit einem lokalen Adapter, der alles bestätigt,
werden drei Suiten rot.

**Nachweis:**

- `packages/evidence/src/__tests__/cli-verify-db.test.ts`: echter CLI-Prozess: fremdes Token fällt
  ohne und bei leerer Variable auf. Vorher rot: 5 failed; „TSA-Modus: local … Kette intakt“ trotz
  falschem Token; nachher grün.
- `packages/evidence/src/__tests__/service-verifychain.test.ts`: vorhandenes Token gilt im lokalen
  Modus nie als bestätigt. Vorher mit der Umsetzung ergänzt, kein eigener roter Lauf notiert;
  nachher grün.
- `apps/worker/src/__tests__/tsa-port.test.ts`: Prüfport ohne auflösbare TSA prüft Tokens trotzdem.
  Vorher mit der Umsetzung ergänzt, kein eigener roter Lauf notiert; nachher grün.
- `packages/evidence/src/__tests__/cli-verify-db.test.ts`: gemischte Siegel mit und ohne Token an
  verschiedenen Tagen. Vorher Gegenprobe (lokaler Adapter bestätigt alles): vor der Schärfung grün,
  danach rot; nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`.

**Festlegung:** Strenger als zuvor: Ist eine TSA ausdrücklich gewählt oder läuft Produktion, gilt
ein Siegel ohne Token in der CLI als Verstoß.

### N95

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die ESS-Bindung rechnete bei ESSCertIDv2 unabhängig vom genannten Hashverfahren mit
SHA-256.

**Änderung:** Das im Attribut genannte Verfahren wird verwendet (SHA-1, SHA-256, SHA-384, SHA-512);
unbekannte Verfahren werden mit Angabe der OID abgelehnt. Ein falsch als SHA-512 deklarierter
SHA-256-Hash wurde vorher angenommen und fällt jetzt auf. Gegenprüfung: Mit fest auf SHA-256
gestelltem Verfahren werden 7 Tests rot; Abgleich mit openssl 3.0.22 unter Linux grün. Ohne Änderung
am Verfahren.

**Nachweis:**

- `packages/evidence/src/__tests__/rfc3161-synthetic.test.ts`: SHA-384/512 gültig; falscher Hash,
  falsch deklariertes und unbekanntes Verfahren abgelehnt. Vorher rot: 7 failed (mit differential);
  „ESS certHash bindet nicht an den Signer-Cert“; nachher grün.
- `packages/evidence/src/__tests__/rfc3161-differential.test.ts`: Abgleich mit openssl. Vorher rot:
  siehe synthetic; nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`.

### N96

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Löschfehler wurde im finally verworfen, der Erfolgstext stand vorher fest.

**Änderung:** Keine weitere Änderung.

**Nachweis:**

- packages/storage/scripts/deploy-readiness.ts gegen eigenes SeaweedFS, vorgeschalteter Proxy lehnt
  DELETE mit AccessDenied ab: storage:roundtrip. Vorher alter Code: ok; nachher neuer Code: Fehler,
  nennt Ursache und Testobjekt; ohne Proxy ok.
- `packages/storage/src/__tests__/deploy-readiness.test.ts`: 5 Fälle. Vorher ; nachher grün.

**Festlegung:** fail statt warn, weil der Dateikopf Schreiben, Lesen und Löschen zusagt.

### N97

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Feed-Parser ließ Codepunkt 0 und einzelne Surrogate durch; ein abgelehnter Eintrag
verwarf den ganzen gemischten Stapel, in der Kennung schon die Dublettensuche.

**Änderung:** Feed mit &#0; in Titel und Kennung über den echten Job in PostgreSQL gespeichert: alle
drei Einträge und Hinweise vorhanden, auch die der zweiten Kanzlei.

**Nachweis:**

- eigene Probe (nicht im Repo): tax-news-fetch mit drei Feeds: &#0; in guid und Titel. Vorher rot
  mit altem Code: 22021 invalid byte sequence, 0 Einträge; nachher grün.
- `packages/rss/src/__tests__/parse-rss-nul.test.ts`: ganze Datei (7). Vorher rot in der Gegenprobe
  (Quelle auf HEAD); nachher grün.
- `packages/db/src/__tests__/tax-news.test.ts`: ganze Datei (3). Vorher nur aktueller Stand
  ausgeführt; nachher grün.

### N98

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beide Ableitungstrigger verglichen id::TEXT mit resource_id und umgingen damit den
Primärschlüssel.

**Änderung:** Beide Funktionen berechnen einmal app.canonical_uuid_or_null(NEW.resource_id) und
vergleichen als UUID. Ungültige Kennungen gelten weiter als nicht gefunden. Prüfung: 100 Hinweise
bei 60.000 Wiedervorlagen: vorher 3.004.950 gelesene Zeilen und 759 ms, nachher 100 Zeilen und 38
ms. Ungültige Kennung gilt weiter als nicht gefunden.

**Nachweis:**

- `packages/db/src/__tests__/rls-resource-uuid-lookup.test.ts`: beide Trigger in Migration und
  aktuellem Funktionsstand ohne Textvergleich, Ableitung des Mandanten und ungültige Kennungen
  unverändert. Vorher rot: 1 von 9; nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.

### N99

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Backup-Codes und einzelne Passwörter wurden im Haupt-Thread mit bcrypt gehasht.

**Änderung:** Alle Hashes und Vergleiche der Kanzleikonten laufen über den Hash-Pool, auch
TOTP-Einrichtung, Profil, Kontoanlage und Zurücksetzen. Ein Guard verbietet bcrypt außerhalb des
Pools.

**Nachweis:**

- `apps/web/src/__tests__/bcrypt-main-thread.test.ts`: kein bcrypt im Haupt-Thread. Vorher rot: 26
  failed | 116 passed (mit den umgestellten Anmelde- und Kontotests); nachher grün.
- `apps/web/src/server/auth/__tests__/password-hash-pool.test.ts`: hash und hashEach im Worker,
  Fehler als ActionError. Vorher rot: siehe oben; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Die beiden fibu-Dateien hashen weiter im Haupt-Thread, siehe Hinweis.

### N100

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Abfrage lud mit include alle Spalten aller Einreichungen.

**Änderung:** Die Seite wählt nur die angezeigten Spalten. Offene Formulare stehen vollständig da,
erledigte werden geblättert.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/forms/__tests__/page.test.tsx`: geladene Spalten, Begrenzung,
  Blättern. Vorher rot: 3 Fälle, „expected { requests: … } to be undefined“; nachher grün.
- Bedienprobe im Browser (Chromium, eigener Next-Entwicklungsserver, eigene Datenbank): 60 erledigte
  Formulare; Seiten 1, 2, 99 und „abc“. Vorher rot in der Gegenprobe (Behebung in eigener Kopie
  zurückgenommen): Spalten 1, Blättern 1 Fall; nachher 25 je Seite, ungültige Seiten ohne Fehler.

**Rest:** Keine Laufzeitmessung.

### N101

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Puffer /tmp war auf 64 MB begrenzt, gleichzeitige Uploads waren nicht begrenzt; volle
Platte ergab 500 für alle beteiligten Uploads.

**Änderung:** Traefik-Teil unverändert; die Meldung in den Formularen steht unter Zusatz 3.

**Nachweis:**

- Isolierter Traefik v3.7.19: 4 bis 9 gleichzeitige Uploads, HTTP/1.1 mit und ohne Content-Length,
  HTTP/2, gefälschte Kennung, andere Host-Schreibweisen. Vorher alt: bei 4 Uploads zwei Fehler (500,
  Verbindungsabbruch); nachher neu: 6 mit 200, jeder weitere abgewiesen, Portal zählt getrennt, kein
  Speicherabbruch.
- Isolierter Traefik v3.7.19: Download 400 MB über HTTP/1.1 und HTTP/2. Vorher alt: Abbruch nach 21
  Byte; nachher neu: vollständig.
- Chromium über HTTP/2: 9 Uploads per fetch. Vorher ; nachher 6 mit 200, 3 mit lesbarem Status 429,
  zweimal gleich.

**Festlegung:** Ablehnung mit 429 statt Warten: Traefik kann hier nicht einreihen.

**Rest:** Sechs langsame Anfragen, auch ohne Anmeldung, können die Uploads eines Hosts bis zu 300 s
belegen; vorher genügten dafür weniger. Eine Grenze je IP wie in der nginx-Vorlage würde Büros mit
gemeinsamer Adresse treffen und ist nicht gesetzt.

### N102

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der postgres-Aufruf setzte kein jit; die Kosten der RLS-Funktionen treiben kurze
Abfragen über die JIT-Schwelle.

**Änderung:** Keine weitere Änderung.

**Nachweis:**

- Eigener Stapel, Postgres aus der Compose-Datei: SHOW jit. Vorher ; nachher off.
- `scripts/tests/netztrennung-compose.test.mjs`: jit=off. Vorher ; nachher grün.

**Festlegung:** Serverweit statt je Rolle: gilt auch für Worker, Owner und Drill.

**Rest:** Laufzeiten mit 570.000 Dokumenten wurden nicht erneut gemessen.

### N103

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Je Quelle liefen drei Zählungen, und jede las die gesamte erledigte Historie, weil der
Status-Vergleich keinen Teilindex nutzen kann.

**Änderung:** Eine Zählung je Quelle nach Fälligkeit liefert Gesamt-, Überfälligen- und
Stichtagszahl. Der Filter kommt ohne Statusvergleich aus; Altbestand mit Abschlussangaben, aber
offenem Status, stellt eine Vorabfrage fest. Fünf Teilindizes enthalten nur unerledigte Zeilen.
Nachgebessert: Der Test zum Teilindex hing vom übrigen Inhalt der Datenbank ab und wurde bei wenigen
Zeilen rot. Er legt jetzt eine erledigte Historie an und aktualisiert die Statistik.

**Nachweis:**

- `apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts`: Altbestand mit offenem
  Status bleibt in Liste und Zahl. Vorher rot in der Gegenprobe ohne Vorabfrage: die Zeile fehlt;
  nachher grün.
- `apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts`: Zählung und Seite je Quelle nach
  neuem Vertrag. Vorher rot, danach angepasst; nachher grün.
- `apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts`: eine Zählung und die
  Seite lesen je Quelle den Teilindex der offenen Zeilen. Vorher rot in der Gegenprobe ohne
  Vorabweiche: 1 failed; die frühere Fassung war je nach Inhalt der Datenbank rot; nachher grün in
  kleiner (3 von 3), großer (3 von 3) und leerer Datenbank (2 von 2).
- Probe der Prüfung (nicht im Repo, echte Actions, App-Rolle, gestellte Uhr): 390.000 Zeilen, sechs
  Umfänge des Kontrollbuchs, alter gegen neuen Stand. Vorher 654 bis 908 ms (vier Umfänge gemessen);
  nachher 68 bis 204 ms bei inhaltlich gleichen Listen und Zahlen.

Regeln: `TAX-CONTROL-STATUS-001`.

**Rest:** Messung mit 390.000 Zeilen (19.000 offen), App-Rolle, lokale Datenbank: vorher 640 bis
1056 ms mit 33 bis 39 Abfragen, nachher 140 bis 369 ms mit 28 bis 31 Abfragen bei gleichen Zahlen.
Die übrige Zeit liegt im Lesen der offenen Zeilen.

### N104

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Liste lud über include ganze Prüfungen samt Risikoantworten, die sie nicht zeigt.

**Änderung:** Die Abfrage liest je Prüfung nur die angezeigten Felder.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/control-list.test.ts`: loads only the listed fields of a check,
  never its risk answers or free text. Vorher rot gegen den alten Stand; nachher grün.
- Vergleich auf PostgreSQL mit 3.000 Mandaten: alte und neue Abfrage liefern denselben Ergebnis-Hash
  über 6.000 Zeilen. Vorher Median 722 bis 774 ms; nachher Median 221 bis 314 ms.

Regeln: `GWG-CONTROL-EXPORT-001`.

**Rest:** Seitenweises Laden bleibt eine eigene Aufgabe: Personengruppen werden über alle sichtbaren
Mandate gebildet, deshalb liest die Liste weiter alle Mandate.

### N105

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Seite lud die Kontakte aller Mandanten zweimal als Auswahloptionen und schränkte
über ID-Listen ein.

**Änderung:** Kontakte lädt eine Server-Action erst nach Wahl des Bescheids oder Workflows, nur
aktive und nur mit geprüftem Mandantenzugriff. ID-Listen sind durch den Zugriffsfilter ersetzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/interactions/__tests__/kontaktauswahl-db.test.tsx`: nur
  Kontakte des gewählten Mandanten. Vorher rot: 3 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/interactions/__tests__/source-contact-fields.test.tsx`:
  Auswahl lädt nach und verwirft veraltete Antworten. Vorher neu; nachher grün.
- `apps/web/src/app/staff/(protected)/gwg/__tests__/person-link-form.test.tsx`: Personenauswahl erst
  nach dem Aufklappen. Vorher rot: 602 statt 2 Optionen; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/formulare-zweiter-versuch.test.tsx`: klappt Bereiche
  vor dem Ausfüllen auf. Vorher an das Aufklappen angepasst; nachher grün.

Regeln: `TAX-NOTICE-DECISION-001`, `CLIENT-FEEDBACK-001`.

### N106

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Ausweisdatei wurde innerhalb der Transaktion gelesen, die Einladung und
Lifecycle-Sperre hält.

**Änderung:** Die Transaktion prüft Einladung und Quelle und schreibt den Audit-Eintrag; die Bytes
liest der Server danach.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts`: reads the file only after the
  transaction with permission, source and audit has ended. Vorher rot gegen den alten Stand; nachher
  grün.
- `apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts`: hides raw bytes errors and
  audits only a source that was released; F-05 reports an unreadable object store as temporary.
  Vorher rot gegen den alten Stand; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Der Audit-Eintrag gilt der Freigabe der Quelle und bleibt auch, wenn das Lesen
danach scheitert, wie in der Staff-Route.

### N107

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Kachel zählte bei jedem Aufruf und alle zwei Minuten alle Dokumente der Kanzlei
unter RLS.

**Änderung:** Die Zahl wird je Kanzlei, Person und Sichtbarkeitsregel bis zu zehn Minuten
zwischengespeichert. Die Zählung löschreifer GwG-Belege beginnt bei den infrage kommenden Mandanten
(258 auf 83 ms, gleiche Treffer).

**Nachweis:**

- `apps/web/src/server/dashboard/__tests__/document-count.test.ts`: getrennt je Person und Regel,
  Ablauf nach zehn Minuten. Vorher neu; nachher grün.
- `packages/db/src/__tests__/gwg-retention-count.test.ts`: gleiche Treffer, begrenzte gelesene
  Zeilen. Vorher rot: 20005 gelesene Zeilen; nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`, `GWG-RETENTION-DESTRUCTION-001`.

**Festlegung:** Zwischenspeichern statt Entfernen aus dem Standardlayout; eine geänderte Zuordnung
kann in der Zahl bis zu zehn Minuten nachwirken.

### N108

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim Umhängen von Thread und Anhang auf die v2-Trigger (Migration 20260901006000)
blieben deren alte Zweige in app.portal_inbox_guard stehen.

**Änderung:** Keine Nachbesserung.

**Nachweis:**

- `packages/db/src/__tests__/portal-inbox-rls.test.ts`: prüft in portal_inbox_guard genau die
  Tabellen, an denen der Trigger hängt. Vorher Altstand 2 von 17 rot; nachher 17/17 grün.

Regeln: `PORTAL-INBOX-SUBMISSION-001`.

### N109

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Schutz gegen offene Weiterleitung war je Oberfläche kopiert, dazu blieben
ungenutzte Hilfsfunktionen stehen.

**Änderung:** Eine Funktion safeReturnTo(surface, raw) in lib/return-to.ts ersetzt alle Kopien.
Entfernt wurden die alten Dateien samt Test sowie requireClientIp, MissingClientIpError und
resolvePortalProfileSwitch.

**Nachweis:**

- `apps/web/src/lib/__tests__/return-to.test.ts`: 42 Fälle mit Angriffen: //host, Backslash,
  Steuerzeichen, kodierte und zusammengesetzte Pfade, fremde Oberfläche, API-Pfade. Vorher
  Aufräumpunkt: neue Datei zur neuen Funktion, kein Rotlauf; nachher grün: 42 passed.
- `apps/web/src/server/auth/__tests__/portal-profiles.test.ts`: Profilwechsel über
  resolvePortalProfileSwitchTx. Vorher Aufräumpunkt: kein Rotlauf; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### N110

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Workflow-Versand hatte einen eigenen Umsetzer neben renderSafeMarkdown.

**Änderung:** Der Schritt nutzt renderSafeMarkdown samt Maskierung der Variablen und
Klartextfassung, markdownToInlineHtml ist entfernt.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: speichert und sendet
  Fettdruck, Liste und Link wie der zentrale Versand. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `MAIL-OUTBOX-001`.

### N111

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Worker und Web führten je eine eigene Liste der Jobs mit Rückstandsmeldung;
gwg-object-lock-extend fehlte im Web.

**Änderung:** MAINTENANCE_BACKLOG_JOBS in packages/config ist die gemeinsame Liste; Worker-Typ und
Health-Kennzahl leiten sich daraus ab. Gegenprüfung: GET-Handler mit echter Redis-Warteschlange und
echter Datenbank aufgerufen (nur die Anmeldung ersetzt): vor dem Lauf „ok“, nach einem Alarm von
gwg-object-lock-extend „alarm“. Ohne den Eintrag in der gemeinsamen Liste werden 4 Tests rot. Ohne
Änderung.

**Nachweis:**

- `apps/web/src/server/jobs/__tests__/maintenance-backlog.test.ts`: Alarm jedes Jobs der gemeinsamen
  Liste. Vorher rot: expected 'ok' to be 'alarm' (gwg-object-lock-extend); nachher grün.

Regeln: `AUDIT-ARCHIVE-001`, `GWG-RETENTION-DESTRUCTION-001`.

### N112

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Override semver@6 hebt auf 6.3.2 an; die Ausnahme für 6.3.1 blieb in
Workspace-Datei und Soll-Liste stehen.

**Änderung:** Zeile ist entfernt; siehe Zusatz 4.

**Nachweis:**

- Linux-Kopie mit wieder eingetragener Ausnahme semver@6.3.1 in Workspace-Datei und Soll-Liste:
  check-pnpm-supply-chain.sh. Vorher rot: steht nicht im Lockfile; nachher ohne sie OK.

**Festlegung:** Die Zeile wurde entfernt und wieder eingesetzt: verifyDepsBeforeRun: error blockiert
nach der Änderung jeden pnpm-Aufruf im gemeinsamen Arbeitsbaum, bis pnpm install läuft, und das war
dem Paket untersagt.

### N113

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Drei Abfragen bestimmten die zuständige Berufsträgerin mit verschiedenen Bedingungen.

**Änderung:** server/tcms/kanzlei-personen.ts enthält die eine Abfrage für Zuständige (aktiv,
Berufsträgereigenschaft, Rolle) und die eine Personenauswahl; Einrichtung, Profil, Beschreibung,
Kontrollen, Maßnahmen, Triage und Portal nutzen sie. portal/ansprechpartner.ts ist entfallen.

**Nachweis:**

- `apps/web/src/server/tcms/programm/__tests__/zustaendigkeit-db.test.ts`: eine Zuständigkeit für
  Einrichtung, Triage und Portal; Berufsträger-Eigenschaft entzogen: alle Sichten wechseln. Vorher
  rot: 2 failed | 14 passed; nachher grün.

Regeln: `TCMS-AKTEUR-001`, `ACCESS-CLIENT-MODE-001`.

### N114

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** checkTcms war vorhanden, aber an keiner Stelle eingebunden.

**Änderung:** /api/health/detail führt services.tcms und zählt es zum Gesamtstatus; Einstellungen →
Integrationen zeigt die Zeile „Tax-CMS“, bei aktivem Modul ohne Dienst als „Nicht konfiguriert“.
/api/health bleibt bewusst unberührt.

**Nachweis:**

- `apps/web/src/app/api/health/detail/__tests__/route.test.ts`: Tax-CMS: ohne Dienst kein Eintrag;
  konfiguriert mit Status, gestört 503. Vorher rot: 3 failed | 35 passed (mit Integrationsseite);
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/page-signal-embedding.test.tsx`:
  Integrationsseite: Tax-CMS (3 Fälle). Vorher rot: im selben Lauf; nachher grün.

### N115

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nachweise der Kanzlei wurden neben der gemeinsamen Auslieferung eigenständig
ausgeliefert; nur dort war ein gestörter Speicher abgefangen.

**Änderung:** Alle drei Abrufe liefern über tcmsVerweisAusliefern. Ein gestörter Objektspeicher ist
ein eigenes Ergebnis und in jeder Route 503 storage_unavailable mit festem Text und Protokoll ohne
Rohtext. nachweis-download.ts bildet nur noch die festen Antworten ab, nachweisAbgleichTx ist
entfallen.

**Nachweis:**

- `apps/web/src/server/tcms/__tests__/abruf-speicherfehler.test.ts`: je Route (Nachweis,
  Ereignis-Anlage, Portal-Anlage): Speicher gestört → 503 mit fester Meldung; erreichbar → Bytes mit
  nosniff. Vorher rot: 6 failed (Ereignis und Portal: ECONNREFUSED ungefangen); nachher grün.
- `apps/web/src/server/tcms/__tests__/abruf.test.ts`: Objektspeicher gestört: eigenes Ergebnis statt
  Ausnahme. Vorher nicht einzeln rot gelaufen; ergänzt den roten Routentest darüber; nachher grün.

Regeln: `TCMS-NACHWEIS-001`.

**Rest:** Beim Nachweis der Kanzlei war das Ergebnis im roten Lauf 404, weil der alte Vorabgleich
eine Datenbank brauchte.

### N116

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beide Importaktionen enthielten denselben Transaktionsblock.

**Änderung:** speichereBwaPeriodenTx übernimmt Mandantenprüfung, Überspringen, Anlage und Audit für
beide Quellen. Eine doppelte Positionsnummer nennt jetzt Position und Periode. Ein Anteil ab 1.000 %
entfällt, statt den Import am Spaltenformat scheitern zu lassen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: gemeinsamer
  Speicherweg: Periode, Position, Audit, zweiter Import; doppelte Positionsnummer (je Addison und
  DATEV). Vorher rot: „Eintrag existiert bereits (Eindeutigkeits-Konflikt).“; nachher grün.
- `apps/web/src/server/bwa/__tests__/addison-parser.test.ts`: Anteil „999,995“ und „-1.250,00“ →
  null. Vorher rot: Anteil wurde übernommen; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Beide Actions gegen PostgreSQL ausgeführt: Anlage, Überspringen, doppelte Position. Import
und zweiter Import auch im Browser. Gegenprobe: 2 Fälle rot.

### N117

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** saveEmployerAction wiederholte Guard und Schreiblimit, die der gemeinsame Wrapper
payrollEmployerAction schon ausführt.

**Änderung:** Zweite Prüfung und ihre Importe entfernt.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/action-surfaces.test.ts`: zählt jede Aktion genau einmal
  gegen das Schreiblimit. Vorher rot: der zweite Guard-Aufruf ließ die Speicherung scheitern
  (expected { ok: false } to match object { ok: true }); nachher grün.
- Ablaufprobe mit echtem Redis: 60 Speicherungen möglich, danach „Zu viele Aktionen.“: eine Zählung
  je Speicherung. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (action-surfaces); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

### N118

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der manuelle Abruf legte jeden Eintrag in eigener Transaktion an und verließ sich bei
bekannten auf den Unique-Fehler.

**Änderung:** Gebündeltes Speichern über storeTaxNewsItems in Worker und manuellem Abruf geprüft;
hält ohne Änderung.

**Nachweis:**

- apps/web/src/server/tax-news/**tests**/fetcher-db.test.ts, fetcher.test.ts: ganze Dateien (2, 4).
  Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.
- `apps/worker/src/jobs/__tests__/tax-news-fetch-db.test.ts`: ganze Datei (2). Vorher nur aktueller
  Stand ausgeführt; nachher grün.

### N119

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Worker bildete Schlüssel und Feldabbildung der Markierungen nach; daneben gab es
ungenutzte Exporte, leere Importe und eine zweite hashToken-Funktion.

**Änderung:** Die Abbildung liegt in @taxtronik/risk-layer/marking-data und wird von Web und Worker
genutzt. Ungenutzte Exporte und leere Importe sind entfernt, hashToken kommt aus signing-token.ts.

**Nachweis:**

- `packages/risk-layer/src/__tests__/marking-data.test.ts`: übernimmt jedes Feld der Markierung;
  erkennt dieselbe Markierung. Vorher kein Rot-Lauf: Redundanz ohne Verhaltensänderung; nachher grün
  (eigener Lauf).
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts`:
  verbliebene Guards. Vorher angepasst, die Fälle prüften ungenutzte Guards; nachher grün (eigener
  Lauf).

Regeln: `RISK-AI-SUGGESTION-001`, `POA-SIGNING-CONFIRMATION-001`.

### N120

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Terminarten, Bescheidarten und ihre Bezeichnungen standen in mehreren Dateien; die
Zeitleiste benutzte abweichende Kurztexte.

**Änderung:** Terminarten samt Dauerfrist- und Beratungsliste stehen in @taxtronik/tax,
Bescheidarten in domain-labels.ts (NOTICE_KINDS). Formulare, Actions, Gruppenseite und Zeitleiste
nutzen sie. Die Kurzformen im Kalender und im Kontrollbuch bleiben gewollt; ihr Typ verlangt jetzt
jede Art. Dazu ungenutzten Import in materialize.ts entfernt.

**Nachweis:**

- `apps/web/src/server/timeline/__tests__/timeline-bezeichnungen.test.ts`: jede Bescheid- und
  Terminart mit der gemeinsamen Bezeichnung. Vorher rot: 21 von 22 failed; nachher grün.
- `apps/web/src/lib/__tests__/domain-labels.test.ts`: jede Bescheidart steht mit Bezeichnung in der
  gemeinsamen Liste. Vorher rot: NOTICE_KINDS fehlte; nachher grün.
- Gegenprobe in eigener Kopie: Bezeichnungen der Zeitleiste zurückgenommen. Vorher 21 rot; nachher
  grün mit Korrektur.

Regeln: `TAX-CONTROL-STATUS-001`.

### N121

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Vier getrennt entstandene Formularhüllen mit unterschiedlichem Verhalten bei Reset und
Verbindungsfehlern, zwei davon gleich benannt.

**Änderung:** components/action-form.tsx ist die einzige Hülle: useActionForm, ActionForm und
useServerActionState mit Optionen (afterSuccess, beforeSubmit, onSend, onSuccess, refreshOnSuccess).
ExpansionForm und mandate-expansion/ActionForm sind gelöscht und ihre Einbindungen umgestellt;
PayrollActionForm und useTcmsFormular sind dünne Adapter darauf. Der Strukturtest meldet
useActionState und native Action-Formulare außerhalb der Hülle. Nachgebessert: keep setzt das
Formular nicht mehr zurück, sondern zeigt neue Serverwerte nur in unveränderten Feldern. Die Hülle
braucht kein ref mehr und wirkt auch, wenn ein Formular nur onSubmit nutzt oder mehrere Formulare
sich die Props teilen.

**Nachweis:**

- `apps/web/src/__tests__/action-form-contract.test.ts`: useActionState steht nur in der gemeinsamen
  Formularhülle; native Formulare im Client laufen über die Hülle. Vorher rot: Formulare außerhalb
  der Hülle gemeldet; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/components/__tests__/action-form-behaviour.test.tsx`: Reset, Stehenbleiben,
  Doppelklick, Verbindungsfehler, redirect und Portal-Submit an der Hülle. Vorher neu: prüft den
  neuen Baustein, kein Lauf gegen den Altstand; nachher grün (in dieser Prüfung erneut gelaufen,
  Altstand rot).
- `apps/web/src/components/__tests__/action-form-behaviour.test.tsx`: vier neue Fälle: Neurendern
  vor neuen Serverdaten, spätere Serverstände, während der Übermittlung eingeblendete Felder, nur
  onSubmit. Vorher rot: 3 der 4 Fälle, Werte vom Seitenaufbau statt der gespeicherten; nachher grün.
- `apps/web/src/components/__tests__/payroll-action-form.test.tsx`: behält die Angaben und setzt
  einen angefangenen Upload fort. Vorher rot gegen den Altstand: Kennung des Uploads nach fehlender
  Antwort verloren; nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `TCMS-DIENST-001`.

**Festlegung:** reset ist die Vorgabe. keep nur für Formulare, deren Felder gespeicherte Werte
zeigen; einmalige Angaben und Bestätigungen gehören in reset.

### N122

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Zwei Reste blieben stehen: elsterConfig las die Umgebung beim Import, obwohl alle
Aufrufer getElsterConfig() nutzen; runWithRequestId wurde nur noch von Tests aufgerufen und hielt
einen eigenen Speicher neben dem von Next.

**Änderung:** Beide samt Re-Export entfernt. Die Log-Tests laufen jetzt gegen den echten
Request-Speicher von Next. Erreichbarkeit und Exporte erneut bestimmt: übrig sind Testrücksetzer,
Guard- und Registerdaten, Begleittypen und Code der fibu-Sitzung.

**Nachweis:**

- `packages/config/src/__tests__/env-profiles.test.ts`: ELSTER-Umgebung über getElsterConfig().
  Vorher gruen; nachher grün.
- apps/web/src/server/**tests**/log-context.test.ts und log-request-error.test.ts: Request-ID aus
  dem Next-Speicher. Vorher gruen mit eigenem Speicher; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: Absenden während des Uploads,
  PostgreSQL. Vorher Gegenprobe ohne erneute Prüfung: 1 rot; nachher grün.

**Festlegung:** Spalten und Enum-Wert bleiben (Expand/Contract), siehe Z3.

**Rest:** fibu-Code nur gemeldet.

### N123

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Neben den zusammengeführten Helfern standen weitere Kopien: Kennungsprüfung an 14
Stellen, Seitenzahl an 9, dazu Token-Hash, Mandantenzugriff, Dauer, UTC-Tag, Betragsvorschau,
relative Zeit, Dateigröße, Bundesländer, Schrittarten, TSA-Pflicht, Warteschlangenzustände und
Sicherungsgrenze.

**Änderung:** Je eine Fassung: @taxtronik/db/uuid, lib/list-page.ts, hashToken,
assertClientAccessTx, fmtMinutes, fmtRelative, fmtBytes, startOfUtcDay, vorschaubetrag, alsRegion,
WORKFLOW_STEP_KINDS, @taxtronik/evidence/tsa-policy, lib/job-states.ts, @taxtronik/db/backup-limits,
KontoSteuerartSchema, TCMS_FREIGABE_ART_LABEL, NORMSTUFE_BADGE, KartenKopf, isoZeitpunktText,
BEFUND_FELD. Der Tabellen-Guard prüft jetzt auch Worker und Pakete.

**Nachweis:**

- `apps/web/src/__tests__/beschriftungstabellen.test.ts`: Kopie zwischen Web, Worker und Paketen.
  Vorher neu; nachher grün.
- `apps/web/src/lib/__tests__/list-page.test.ts`: NaN, Bruch, Unendlich, Seitengröße 0. Vorher alte
  Fassung lieferte NaN und 1.5; nachher grün.
- `packages/evidence/src/__tests__/tsa-policy.test.ts`: externe TSA in Produktion oder auf Vorgabe.
  Vorher Gegenprobe: 2 rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/review-snapshot.test.ts`: Hash der Freigabe. Vorher Festwert
  mit der alten Normalisierung selbst nachgerechnet; Gegenproben rot; nachher grün.
- `apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts`: ohne Freigabe, gelöscht. Vorher
  Gegenproben: 1 und 2 rot; nachher grün.
- `apps/web/src/server/auth/__tests__/staff-login-ticket.redis.test.ts`: Anmeldeticket am echten
  Redis. Vorher gruen; nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`, `GWG-RISK-REVIEW-001`, `GWG-SELF-ONBOARDING-001`,
`DOC-PORTAL-SHARING-001`.

### N124

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nach Umstellungen blieben ungenutzte Speicher- und Einstellungsfunktionen samt
Attrappen und Doku stehen.

**Änderung:** Unverändert übernommen; repoweite Suche nach allen genannten Namen ohne Treffer, keine
weiteren ungenutzten Exporte in den betroffenen Modulen.

**Nachweis:**

- packages/storage, packages/mail, apps/web/src/server/settings (Suiten): Typprüfung und betroffene
  Suiten. Vorher entfällt (toter Code); nachher grün: storage 113, mail 300, Einstellungen im
  Web-Lauf.

### N125

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Spalte, Lesezweig und Anzeige für einen Stundensatz je Zeiteintrag waren angelegt, eine
Eingabe gab es nie.

**Änderung:** Zweig, Tabellenspalte, Prisma-Feld und Zusage in FEATURES.md und Regel sind entfernt;
es gilt der Satz aus dem Formular. Migration 20261222122000 entfernt die Spalte und bricht ab, falls
Werte gespeichert sind. Nachbesserung: Mit BEGIN/COMMIT zeigte prisma migrate deploy beim Abbruch
nur „current transaction is aborted“; die Migration ist jetzt eine einzige, für sich atomare
DO-Anweisung, Grund und Ausweg erscheinen beim Deploy. Der Hinweis nennt auch prisma migrate
resolve. Stunden und Satz stehen auf Rechnung und Seite in deutscher Schreibweise.

**Nachweis:**

- `packages/db/src/__tests__/time-entry-hourly-rate-migration.test.ts`: Spalte entfernt; Abbruch bei
  gespeichertem Satz ohne Datenverlust; leere Spalte entfällt, Eintrag bleibt. Vorher rot: expected
  1 to be +0 (Spalte vorhanden), Migration fehlte; nachher grün.
- `apps/web/src/server/invoicing/__tests__/create-draft.test.ts`: ein Satz für alle Einträge,
  Einzel- und Sammelposition. Vorher rot: netAmount 194.21 statt 204 (eigener Satz 96,50 wurde
  verwendet); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/billing/__tests__/page-db.test.tsx`: Tabelle ohne
  Spalte Stundensatz. Vorher rot: fünfte Spalte „Stundensatz“ mit „Default“; nachher grün.
- `packages/db/src/__tests__/time-entry-hourly-rate-migration.test.ts`: ist eine einzige Anweisung,
  damit der Grund des Abbruchs beim Deploy erscheint. Vorher rot: BEGIN am Anfang; nachher grün.
- `apps/web/src/server/invoicing/__tests__/time-billing.test.ts`: „120,00 €/Std.“ und „0,42 Std.“ in
  der Positionsbeschreibung. Vorher rot: 120.00 €/Std.; nachher grün.

Regeln: `INV-TIME-ENTRY-CLAIM-001`.

**Festlegung:** Die Zusage und die Anzeige entfallen. Die Spalte bleibt vorerst ungenutzt stehen,
damit das vorige Release mit der neuen Datenbank weiterläuft; sie kann in einem späteren Release
entfallen.

**Rest:** Die Spalte `time_entry.hourly_rate` entfällt erst in einem späteren Release.

## Zusätzliche Funde während der Behebung

### Anmeldung 1: Zusatz a

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Beim Deaktivieren wurde nicht geprüft, was der Person noch zugewiesen ist.

**Änderung:** Die Rückfrage nennt offene Wiedervorlagen, Workflow-Schritte, Telefonzettel, künftige
Termine und Mandatszuständigkeiten. Danach listet ein Hinweis über der Tabelle jeden Vorgang mit
Link und Ort der Umverteilung, bis alles umverteilt ist. Der Ablauf des Deaktivierens selbst ist
unverändert.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/users/__tests__/offene-vorgaenge-db.test.tsx`: 8 Fälle:
  vor und nach dem Deaktivieren, umverteilt, reaktiviert, abgeschaltete Module, beendete Mandate,
  Gesamtzahl, fremde Kanzlei. Vorher rot: 5 failed | 3 passed (ohne Hinweis); nachher grün: 8
  passed.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/row-forms-ablehnung.test.tsx`: Rückfrage
  nennt die offenen Vorgänge. Vorher neuer Fall, Rotlauf nur über die Gegenprobe oben; nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte admin/users/page.tsx. Vorher rot: 5
  failed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/offene-vorgaenge-db.test.tsx`: offene
  Markierungen in Subsumtionen erscheinen in der Übersicht, kontrollierte und archivierte nicht.
  Vorher rot: 2 failed | 6 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/ausgeschiedene-zustaendige-db.test.tsx`:
  Stammdaten nennen die deaktivierte zuständige Person. Vorher rot: 2 failed; nachher grün: 2
  passed.

Regeln: `REMINDER-TICKET-001`.

**Rest:** Zuständigkeiten im Tax-CMS liegen im Dienst und stehen nicht in der Übersicht; in
REMINDER-TICKET-001 benannt.

### Anmeldung 2: Zusatz b

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Auswahllisten enthalten nur aktive Personen; eine gespeicherte deaktivierte Person
fehlte darin und wurde durch leere oder falsche Vorbelegung ersetzt.

**Änderung:** Telefonzettel nennen die Person als „nicht mehr wählbar“, auf der Seite und in der
Akte. Die Übernahme als Wiedervorlage verlangt dann eine ausdrückliche Auswahl. Das Postfach hatte
das Paket postfach bereits gelöst.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/phone-notes-list-zustaendige.test.tsx`:
  deaktivierte Person sichtbar, Übernahme verlangt Auswahl. Vorher rot: 4 failed | 2 passed (mit der
  nächsten Datei); nachher grün.
- `apps/web/src/app/staff/(protected)/calendar/__tests__/request-decision-zustaendige.test.tsx`:
  nicht wählbare Wunschperson: eigene Person vorbelegt, Hinweis. Vorher rot: siehe oben; nachher
  grün.
- `apps/web/src/app/staff/(protected)/workflows/__tests__/page-db.test.tsx`: Name einer
  deaktivierten zuständigen Person. Vorher rot: 2 failed (alter Stand); nachher grün: 12 passed.
- `apps/web/src/app/staff/(protected)/phone-notes/__tests__/telefonzettel-db.test.tsx`: Seite und
  Cockpit nennen die Person nach dem Deaktivieren. Vorher rot: im selben Lauf wie N10; nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte phone-notes-list und
  request-decision. Vorher rot: 4 failed; nachher grün.
- `apps/web/src/server/risk/__tests__/markierung-verantwortlich-db.test.ts`: Bewertung speichern,
  wenn die verantwortliche Person deaktiviert ist; Zuweisung an Personen ohne Mandantenzugriff
  bleibt abgewiesen. Vorher rot: 1 failed; nachher grün: 4 passed.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/bewertungsentwurf.test.tsx`:
  Anzeige „Nicht mehr wählbare Person“ statt „—“. Vorher rot: 1 failed; nachher grün.

Regeln: `REMINDER-TICKET-001`, `WORKFLOW-LIFECYCLE-001`.

### Anmeldung 3: Zusatz c

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Seiten und Layouts leiteten ohne Ziel zur Anmeldung um; nur der Proxy kannte das Ziel,
prüft aber den Widerruf nicht.

**Änderung:** loginPath() hängt das geprüfte Ziel an jede Umleitung zur Anmeldung, in Kanzlei und
Portal, auch über den Magic Link. Alle Seiten mit eigenem redirect sind umgestellt.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/__tests__/login-return-to.test.ts`: jede Portalseite mit
  widerrufener Sitzung, dazu gefälschte Ziele. Vorher rot: 25 failed | 7 passed; nachher grün: 32
  passed.
- `apps/web/src/server/auth/__tests__/staff-page.test.ts`: Kanzleiseite mit widerrufener Sitzung
  behält das Ziel. Vorher rot: 1 failed mit dem alten staff-page.ts (expected a thrown error to be
  Error: redirect:/staff/login?returnTo=…); nachher grün.
- `apps/web/src/server/settings/__tests__/module-page.test.ts`: Modulseiten in Kanzlei und Portal
  ohne Sitzung behalten das Ziel. Vorher rot: 2 failed mit dem alten module-page.ts; nachher grün.
- `apps/web/src/lib/__tests__/return-to.test.ts`: Angriffe auf das Ziel. Vorher neue Datei zur neuen
  Funktion, kein Rotlauf; nachher grün: 42 passed.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte staff-page.ts und
  portal/documents/page.tsx. Vorher rot: 2 failed; nachher grün.
- (Prüfdatei außerhalb des Repositorys): alle 153 Kanzleiseiten mit
  widerrufener Sitzung aufgerufen (Test außerhalb des Repos). Vorher entfällt; nachher 153 passed.
- `apps/web/src/__tests__/anmeldeziel-guard.test.ts`: wörtliche Umleitung zur Anmeldung ohne Ziel.
  Vorher Strukturtest fehlte; der Stand vor dem Paket enthielt 26 solche Dateien; nachher grün: 2
  passed.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Nicht im Browser geprüft; belegt durch Aufrufe der echten Seiten- und Aktionsmodule.

### Anmeldung 4: Zusatz d

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** next dev protokolliert Server Actions samt Argumenten, darunter Kennwörter.

**Änderung:** In next.config.mjs steht logging.serverFunctions auf false.

**Nachweis:**

- `apps/web/src/__tests__/next-dev-aktionsprotokoll.test.ts`: Einstellung wirkt in der geladenen
  Next-Konfiguration. Vorher rot: 1 failed; nachher grün.
- `Bedienprobe`: eigene kleine Next-16.4.6-App mit next dev. Vorher ohne Einstellung steht das
  Probekennwort im Protokoll; nachher mit logging.serverFunctions false weder in der Ausgabe noch in
  .next/dev/logs.

**Rest:** next dev protokolliert weiter Anfrage-URLs, also auch Magic-Link-Token. Betrifft nur die
Entwicklung.

### Anmeldung 5: Zusatz e1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Abmelde-Route las das Token ohne Widerrufsprüfung.

**Änderung:** Im Arbeitsstand bereits behoben; der Angriff mit widerrufener Sitzung widerruft keine
weiteren Sitzungen. An der Route kam nur das gemeinsame Rücksprungziel hinzu.

**Nachweis:**

- `apps/web/src/app/api/staff/force-logout/route.test.ts`: Aufruf mit widerrufener Sitzung. Vorher
  nicht rot: war schon behoben; nachher grün.
- `apps/web/src/server/auth/__tests__/logout-revoked-session.test.ts`: Angriff mit widerrufener
  Sitzung. Vorher nicht rot: war schon behoben; nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: Widerrufsprüfung in staff.ts
  ausgeschaltet. Vorher rot: 2 failed, das widerrufene Token widerruft erneut; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### Anmeldung 6: Zusatz e2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Bei erschöpftem Kontingent antwortete die Anmeldung vor dem Hashvergleich, nur für
bestehende Konten.

**Änderung:** Auch dann läuft genau ein Vergleich, gegen den Ersatz-Hash. Das richtige Kennwort
hilft nicht, und es wird kein weiterer Fehlversuch gezählt. Der Test, der das alte Verhalten
festschrieb, ist umgestellt.

**Nachweis:**

- `apps/web/src/server/auth/__tests__/staff-login-enumeration.test.ts`: erschöpftes Kontingent,
  bestehendes und unbekanntes Konto: gleich viele Vergleiche. Vorher rot: 8 failed | 20 passed
  (beide Dateien); nachher grün.
- Gegenprobe mit alter Fassung außerhalb des Arbeitsbaums: alte staff-login.ts. Vorher rot: 8
  failed; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`.

### Profil 1: P1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Portal-Sitzung gilt für alle Tabs. Bei einem Klick auf einen Link behält Next das
Portal-Layout samt Mandantenname und ShownClientProvider und rendert nur die Seite, nach einem
Profilwechsel in einem anderen Tab also für den neuen Mandanten. Die Seite nannte ihren Mandanten
nicht; Formulare sendeten den des Layouts. Der Abgleich des Pakets kannte nur den Mandanten, nicht
den Kontakt, griff nicht bei notFound() und half nicht, wenn im alten Tab das schon aktive Profil
gewählt wurde.

**Änderung:** Hülle und Abgleich des Pakets am echten Einstieg bestätigt. Nachgebessert: Layout und
Seite vergleichen Mandant und Kontakt; portalPage fängt notFound() der Seite ab und zeigt unter
fremdem Layout den Hinweis, bei passendem Layout weiter 404; switchPortalProfileAction lädt bei
schon aktivem Profil das Layout neu; Benachrichtigungen und Widerruf vergleichen zusätzlich den
Kontakt. Namen, Aufruf und Text der von der fibu-Sitzung genutzten Bausteine sind unverändert,
contactId am ShownClientProvider ist optional.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/__tests__/shown-client-page.test.tsx`: andere Person
  desselben Mandanten; notFound() unter fremdem und passendem Layout; andere Fehler unverändert.
  Vorher rot; nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/profile-switch.test.ts`: Benachrichtigungen und
  Widerruf mit Kontakt einer anderen Person. Vorher rot; nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/shown-client-forms.test.tsx`: beide Formulare der
  Einstellungen senden den Kontakt. Vorher rot; nachher grün.
- `apps/web/src/app/portal/(protected)/profile-actions.test.ts`: Wahl des schon aktiven Profils lädt
  das Layout neu. Vorher rot; nachher grün.
- `apps/e2e/tests/30-portal-profilwechsel.spec.ts`: zwei Tabs: Link, Neuladen, Zurück, Speichern,
  danach Wahl des schon aktiven Profils. Vorher rot (Neuladen in eigener Kopie entfernt): Received
  "Beispiel Einrichtung GmbH"; nachher grün (next dev und Produktionsbuild).
- Bedienprobe (eigener Prüfstack, next dev und Produktionsbuild): Seite von Max offen, Anna (selber
  Mandant) meldet sich im anderen Tab an, Speichern im alten Tab. Vorher rot: Benachrichtigungen von
  Anna t → f; nachher grün: Hinweis, DB unverändert.
- Bedienprobe (eigener Prüfstack, next dev und Produktionsbuild): Klick auf die Planung von A,
  Sitzung schon bei B. Vorher rot: „Seite nicht gefunden“ unter dem Namen A; nachher grün: Hinweis;
  direkter Aufruf weiter HTTP 404.
- Bedienprobe (eigener Prüfstack, next dev und Produktionsbuild): 15 Seiten der Navigation, dazu
  Verlauf, neue Nachricht, Formular, Planung neu und vorhanden, Anforderung, vier Seiten des Tax-CMS
  unter fremdem Layout. Vorher Ursprungszustand laut Erstbericht rot; nachher grün: überall Hinweis,
  kein Formular, keine Angabe von B im DOM.

Regeln: `ACCESS-TENANT-RLS-001`.

**Festlegung:** (c) Zurück-Taste bestätigt: Der Router-Cache zeigt eine alte Seite nur unter ihrem
eigenen Namen, Speichern wird abgelehnt. Neuanlagen wie Nachricht oder Terminanfrage vergleichen
weiter nur den Mandanten; als Verfasser steht dort immer die angemeldete Person.

**Rest:** Die Seiten unter portal/(protected)/taxone gehören der fibu-Sitzung und sind in diesem
Zweig bis zum Zusammenführen ungeschützt.

### Profil 2: P2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Beleg-Editor von taxone legt angefangene Eingaben bis zu 14 Tage in localStorage ab
und überlässt das Räumen der Host-Anwendung. Das Portal rief clearEditorStashes nirgends auf; beide
Abmeldeknöpfe sandten nur das Formular. Nach der Behebung blieb eine Lücke: Solange das nachgeladene
Paket zum Anhalten offener Editoren nicht da war oder nicht geladen werden konnte, legte der Editor
seinen Stand beim Verlassen der Seite nach dem Räumen erneut ab.

**Änderung:** LogoutForm räumt beim Absenden und beim Verlassen der Seite (pagehide,
visibilitychange) noch einmal; ihre Zuhörer sind jünger als die des Editors und laufen danach.
Übrige Umsetzung bestätigt.

**Nachweis:**

- `apps/web/src/components/__tests__/browser-data.test.tsx`: Abmelden, solange das Paket des Editors
  noch lädt (echter DocumentEditor). Vorher rot: expected [ 'tx1-editor:/|invoice|neu' ] to deeply
  equal []; nachher grün.
- `apps/e2e/tests/30-portal-profilwechsel.spec.ts`: Abmelden mit einer Ablage beim Verlassen der
  Seite. Vorher rot (zweites Räumen in eigener Kopie entfernt): ein Schlüssel übrig; nachher grün
  (next dev und Produktionsbuild).
- Bedienprobe mit dem echten Beleg-Editor im Browser (Probeseite nur in eigener Kopie, next dev):
  Abmelden über Seitenleiste und Nutzermenü, sofort nach der Eingabe, im anderen Tab mit
  Weitertippen, Profilwechsel; Neuladen stellt den Stand wieder her. Vorher nicht gemessen; nachher
  grün: keine Eingabe übrig, Editor des neuen Profils leer.
- Bedienprobe (eigener Prüfstack): Ablauf der Sitzung: dieselbe Person behält ihren Stand, andere
  Person bekommt ihn nicht; Zurück nach dem Abmelden führt zur Anmeldung. Vorher Ursprungszustand
  laut Erstbericht rot; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`, `ACCESS-SEARCH-SCOPE-001`.

**Festlegung:** Positivliste statt Löschliste: Neue Schlüssel fallen ohne Zutun beim Abmelden weg.
@taxone/ui wird nur auf /portal/taxone nachgeladen (kein Unterpfad vorhanden); im Browser geprüft:
Dashboard lädt keinen Teil des Pakets mit dem Editor-Speicher. „Zuletzt“ und gespeicherte Ansichten
der Kanzlei bleiben gemäß ACCESS-SEARCH-SCOPE-001. Beim ersten Aufruf nach der Auslieferung fallen
vorhandene Stände einmalig weg, weil unbekannt ist, wem sie gehören.

### Portal 1: Z-H1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Terminmails und die Datenbank kannten die Trennung nach Terminart nicht: Die
Versandprüfung achtete nicht auf die Art, und Kontakte hatten über eine reine Tenant-Policy Lese-
und Schreibrechte auf alle Termine der Kanzlei.

**Änderung:** Eine Migration gibt Kontakten nur Lesezugriff auf eigene, weder interne noch private
Termine; Schreiben ist ihnen gesperrt. Die Aktualitätsprüfung vor jedem Mailversand verwirft
Aufträge zu internen oder privaten Terminen, auch beim erneuten Senden. Im Kanzleikalender lässt
sich zu solchen Terminen keine Mail an den Mandanten mehr auslösen.

**Nachweis:**

- `packages/db/src/__tests__/appointment-contact-rls.test.ts`: Kontakt liest nur sichtbare eigene
  Termine und ändert keinen (App-Rolle). Vorher rot: 4 Fälle, „expected { updated: 5, deleted: 5 }
  to deeply equal { updated: 0, deleted: 0 }“; nachher grün.
- `packages/mail/src/__tests__/outbox-relevance.test.ts`: interne und private Termine werden nicht
  versandt. Vorher rot: 4 Fälle, „expected { wanted: true } to deeply equal { wanted: false…“;
  nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-appointment-db.test.ts`: Versandauftrag gegen
  PostgreSQL. Vorher angepasst, Lauf grün; nachher grün.
- `packages/db/src/__tests__/appointment-contact-rls.test.ts`: alte Policy in eigener Datenbank
  wieder eingespielt. Vorher rot: 4 von 4 Fällen; nachher grün: 4 nach erneuter Migration.
- `packages/mail/src/__tests__/outbox-relevance.test.ts`: Mailprüfung ohne Artfilter. Vorher rot in
  der Gegenprobe (Behebung in eigener Kopie zurückgenommen): 3 Fälle; nachher grün: 86.

Regeln: `APPT-CLIENT-VISIBILITY-001`, `MAIL-OUTBOX-001`.

**Rest:** RLS blendet Zeilen aus, keine Spalten: Das Notizfeld sichtbarer Termine schützt weiter nur
der Code (Seite und Route laden es nicht). appointment_request hat weiter nur eine Tenant-Policy;
die Portalabfragen filtern dort nach Mandant.

### Postfach 1: Zusatz 1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Unter RLS liefert SELECT … FOR SHARE/UPDATE nur Zeilen, die auch eine UPDATE-Policy
zulässt.

**Änderung:** Alle Roh-SQL-Sperren geprüft. tax_notice FOR SHARE im Kontakt-Kontext findet und
sperrt die Zeile. Fehlerhaft war nur sanctions_source_state in gwg-gate.ts: Für zugeordnete
Berufsträger ohne Leitungsrolle wurde der EU-Quellenstand nicht festgehalten. Neu:
app.lock_sanctions_source_state.

**Nachweis:**

- `apps/web/src/server/screening/__tests__/gwg-gate-db.test.ts`: lässt eine Änderung der Quelle
  nicht an der Entscheidung vorbei (EMPLOYEE, ADMIN). Vorher rot; nachher 3/3 grün.

Regeln: `GWG-SCREENING-001`, `ACCESS-TENANT-RLS-001`.

**Festlegung:** Enge Sperrfunktion statt breiterer UPDATE-Policy.

### Postfach 2: Zusatz 2

Behoben, in der Gegenprüfung nachgebessert.

**Änderung:** Der Schritt zur Portalantwort lief unverändert im Browser grün. Ergänzt: Zuweisung
nach „Übernehmen“ und ein Test mit echten Anlagen. Der Barrierefreiheitsschritt war je nach Ladezeit
rot, weil der Zähler der Glocke nur 3,8:1 Kontrast hatte; behoben.

**Nachweis:**

- `apps/e2e/tests/18-portal-inbox.spec.ts`: beide Tests. Vorher ursprüngliche Fassung 1/1 grün;
  nachher 2/2 grün, im Endstand dreimal.

Regeln: `PORTAL-INBOX-SUBMISSION-001`.

**Rest:** Lokal mit Chromium 1259 statt des in CI verwendeten Builds 1255.

### Gwg 1: ZUSATZ-GLEICHSTAND

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Anwendung und Datenbank urteilten beim Identitätsnachweis unterschiedlich, in beide
Richtungen: Die Datenbank nahm auch abgelöste Sätze, drei Dateien je Satz und zwei aktive Sätze an
und rechnete den Ablauftag in der Zeitzone der Sitzung.

**Änderung:** app.gwg_check_has_confirmed_identity folgt den Regeln der Anwendung. Eine gemeinsame
Fallliste läuft gegen PostgreSQL durch Anwendungsgate und Datenbankfunktion. Freigegebene Prüfungen
bleiben unverändert und werden nicht nachträglich an den Satzregeln gemessen.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: gemeinsame Fallliste für
  Rechtsträger und natürliche Personen, u. a. abgelöster Satz, drei Dateien, zwei aktive Sätze,
  ungeprüfte jüngste Version. Vorher rot: 15 von 29 (gesamte Suite); nachher grün: 32 von 32.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: rechnet den Ablauftag in
  Kanzleizeit, unabhängig von der Zeitzone der Sitzung. Vorher rot: Etc/GMT+12, Tag -1; nachher
  grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: misst eine bereits
  freigegebene Prüfung nicht nachträglich an den Satzregeln. Vorher rot im Zwischenstand der eigenen
  Funktion; nachher grün.

Regeln: `GWG-ACTIVATION-GATE-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Der Gleichstand gilt für Ausweis und Rechtsträgerangaben. Vollständigkeit von
Risiko, Personendaten, Registerbelegen und PEP-Abgleich prüft weiter nur die Anwendung; das steht
jetzt in den Regeln.

**Rest:** gwg-gate-db.test.ts und Migration 20261222103002 (Paket postfach) gelesen, nicht
verdoppelt; Suite läuft mit.

### Dsgvo 1: Zusatz (alle Tabellen mit Personenbezug, Bestand)

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Niemand führte Buch darüber, welche Tabellen die Anonymisierung und das Paket
behandeln; neue Tabellen fielen still heraus.

**Änderung:** client-data-register.ts entscheidet 91 Tabellen: 22 ersetzt, 7 gelöscht, 62 mit Grund
ausgenommen (gesetzliche Bestände, GwG-Queue, Worker-Fristen, feste Nachweise ohne Löschfrist,
Technik), dazu sieben ohne Fremdschlüssel von Hand. Zusätzlich behoben: Einwilligungen,
Pendelordner, Übergaben, Workflows samt Versandzeilen, offene Anforderungen samt Antworten und
Kommentaren. BESTAND: Es gibt keine stille Migration. Früher anonymisierte Mandate mit Resten zeigt
/staff/admin/dsgvo-retention gesondert, die Admin-Kachel zählt sie mit. Eine Person mit Admin-Recht
bestätigt den Nachlauf je Mandat; er nutzt dieselbe Feldliste, ist wiederholbar, lässt anonymizedAt
stehen und schreibt client.anonymize.followup mit Zählern. Bis zur Bestätigung bleiben die Reste
lesbar. Nachbesserung: (1) form_submission.name blieb stehen, obwohl ein Workflow-Schritt
„Anforderung“ dort seinen freien Titel einträgt; wird jetzt ersetzt und im Nachlauf gefunden. (2)
Neue Spalten in Tabellen, die wegen ihres Inhalts ausgenommen sind (STAFF_DATA, TECHNICAL), blieben
unbemerkt; das Register führt sie jetzt je Spalte. (3) dsgvo_export verweist auf ein Paket mit allen
Angaben und ist jetzt als fester Nachweis geführt. (4) Register und Konzept behaupteten einen
Löschpfad für GoBD-Daten, den es nicht gibt; berichtigt. (5) Der Nachlauf ist je Spalte einzeln
belegt, ebenso ein vertrauliches Mandat durch eine nicht zugeordnete Partnerin. (6) Prüfliste,
Konzept und Regel nennen auch Angaben, die nach der Anonymisierung eintreffen; Ablehnungen meldet
die Oberfläche als alert.

**Nachweis:**

- `apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts`: kennt für jede verbundene
  Tabelle eine Entscheidung. Vorher rot in der Gegenprobe mit neuer Tabelle zz_probe_tabelle;
  nachher grün.
- `apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts`: kennt für jede Spalte einer
  anonymisierten Tabelle eine Entscheidung. Vorher rot in der Gegenprobe mit neuer Spalte
  client_reminder.zz_freitext; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest. Vorher rot:
  Name nach bestätigter Anonymisierung noch in 16 Tabellen, u. a. client_consent, request,
  request_response, workflow_item, workflow_email_recipient; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  bietet ein früher anonymisiertes Mandat mit Resten zum Nachlauf an und schließt ihn ab. Vorher
  rot: Nachlauf nicht vorhanden; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  lässt Anforderungen mit eigener Löschfrist und feste Nachweise unverändert. Vorher nach der
  Behebung ergänzt; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/nachlauf-button.test.tsx`:
  führt den Nachlauf erst nach Bestätigung aus und zeigt eine Ablehnung. Vorher neu; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest. Vorher rot: {
  form_submission: 1 } mit Namen im Formularnamen; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  erkennt einen Rest in jeder einzelnen Spalte des Nachlaufs. Vorher neu, Code war richtig; ohne
  einen Filtereintrag rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  ersetzt bei einem vertraulichen Mandat auch dann alles, wenn eine nicht zugeordnete Partnerin
  bestätigt. Vorher neu, von Anfang an gruen; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts`: kennt jede Spalte einer
  Tabelle, die wegen ihres Inhalts ausgenommen ist. Vorher rot; nachher grün.

Regeln: `DSGVO-MANDATE-ANONYMIZATION-001`, `DSGVO-CONTACT-EXPORT-001`,
`DSGVO-OPERATIONAL-RETENTION-001`.

**Festlegung:** Offene Anforderungen werden ersetzt, weil der Worker nur abgeschlossene löscht;
Anforderungen zu Bekanntgabe oder Jahreskampagne bleiben beim festen Nachweis.

**Rest:** Fachlich zu entscheiden: Löschung der festen Nachweise (Mandantenpost, Bekanntgaben,
Lohnerfassung, Ausfüllhilfen, Übergabe, Screening), der importierten E-Mails und der
Eskalationsnotiz. Alte Audit-Einträge können Namen enthalten und sind unveränderlich. Der
Registertest erkennt keine Freitextspalten in Tabellen ohne Fremdschlüsselbezug; diese stehen in
einer Handliste. Für Dokumente, Rechnungen, Steuer-, BWA- und Zeitdaten fehlt ein Löschlauf nach
Fristablauf. Das zuletzt erzeugte Auskunftspaket sowie Rohergebnis und Archivblob einer Subsumtion
werden nicht automatisch gelöscht.

### Lohn 1: Z-L1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** CHECK, Gastfunktion und Anwendung verlangten eine Objektversion, der Bucket general ist
nicht versioniert; keine Lohnanlage und kein Prüfexport ließ sich abschließen.

**Änderung:** Eine fehlende Objektversion ist nach dem Abschluss zulässig, eine leere Kennung oder
eine Version vor dem Abschluss nicht. Schlüssel, Größe und SHA-256 binden den Stand; vergibt der
Speicher eine Version, wird sie weiter gebunden und gelesen. Snapshots und Exporte tragen die
Version als optional.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: werden auf allen drei Wegen
  abgeschlossen, gelesen und exportiert (PDF und ZIP). Vorher rot: expected { ok: false, … } to
  match object { ok: true }; nachher grün.
- `packages/db/src/__tests__/payroll-part-guards.test.ts`: schließt Kanzlei- und Arbeitnehmeranlagen
  ohne Objektversion ab / nimmt weder leere Kennungen noch eine Version vor dem Abschluss an. Vorher
  rot vor der Migration (Suite 11 von 13 Fällen rot, einer davon zunächst auch wegen unvollständiger
  Testdaten); nachher grün.
- `apps/web/src/server/payroll/__tests__/storage.test.ts`: Kanzleiupload nach der Einreichung
  abschließen, auch ohne Objektversion. Vorher neu; nachher grün.
- Ablaufprobe gegen SeaweedFS und ClamAV: Uploads auf allen drei Wegen ohne Versionskennung
  abgeschlossen, Prüfung, PDF und ZIP mit allen Anlagen. Vorher Gegenprobe mit altem Code und altem
  Schema in eigener Kopie: rot (payroll-flow-db, payroll-part-guards); nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `DOC-UPLOAD-JOURNAL-001`.

**Festlegung:** Muster der Migration 20261222103003 übernommen.

### Lohn 2: Z-L2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Nummernformular behielt nach dem Speichern alle Eingaben, auch die einmalige
Bestätigung „Mit dem Zielbestand abgeglichen“.

**Änderung:** Die Bestätigung hängt an der Revision und ist nach jedem Speichern leer.
PayrollActionForm setzt einmalige Angaben jetzt standardmäßig zurück; nur Formulare mit
gespeicherten Werten behalten sie (afterSuccess="keep").

**Nachweis:**

- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: verlangt die
  Bestätigung der Nummern für jede Speicherung neu. Vorher rot: expected true to be false; nachher
  grün.
- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: leert einmalige
  Angaben nach dem Speichern und behält andere Entwürfe. Vorher rot: expected 'Protokoll vom
  21.12.2026' to be ''; nachher grün.
- `apps/web/src/components/__tests__/payroll-action-form.test.tsx`: behält die Angaben und setzt
  einen angefangenen Upload fort / zeigt gespeicherte Werte mit `keep` weiter an. Vorher alter Fall
  schrieb das Behalten als Standard fest; angepasst; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Bestätigung nach dem Speichern zurückgesetzt, Nummern bleiben stehen. Vorher Gegenprobe mit altem
  Code und altem Schema in eigener Kopie: rot (page-switch); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

### Lohn 3: lohn-pruefung-1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** formDataWithSubmitter las form.id. Ein Feld oder Knopf namens „id“ verdeckt diese
Eigenschaft im Browser; der Hilfswert hing dadurch an keinem Formular und Name und Wert des Knopfs
gingen verloren.

**Änderung:** Die Kennung wird mit getAttribute gelesen. Damit reicht „Einreichen“ in den
Mandanten-Assistenten wieder ein (vorher nur Entwurf) und „Stoppen“ sowie „Stopp aufheben“ einer
einzelnen Frist in der Fristengruppe übergeben wieder die Frist.

**Nachweis:**

- `apps/web/src/components/__tests__/action-form.test.tsx`: übergibt den gewählten Knopf auch neben
  einem Feld namens `id`. Vorher rot; nachher grün.
- `apps/e2e/tests/17-expansion.spec.ts`: an assistant case reaches the review only through the
  submit button. Vorher Bedienprobe vor der Behebung: Vorgang blieb Entwurf; der Test selbst
  entstand danach; nachher grün.
- Chromium-Probe der Funktion mit Knöpfen namens id: Sammelformular der Fristengruppe. Vorher rot:
  [["ids","9"]] ohne id; nachher grün: [["ids","9"],["id","f2"]].

Regeln: `CLIENT-ASSISTANCE-001`.

**Rest:** „Stoppen“ und „Stopp aufheben“ nicht auf der Seite selbst bedient, nur die Funktion im
Browser geprüft.

### Lohn 4: lohn-pruefung-2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Dateiauswahl im Arbeitgeberportal, im Gastzugang und bei der Wiederaufnahme hatte
keine Beschriftung (axe: label).

**Änderung:** Beschriftung „Datei auswählen“ an allen drei Stellen.

**Nachweis:**

- `apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx`: beschriftet die Dateiauswahl
  für neue und begonnene Anlagen. Vorher rot in der Gegenprobe ohne Beschriftung; nachher grün.
- `apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx`: beschriftet die
  Dateiauswahl. Vorher rot in der Gegenprobe ohne Beschriftung; nachher grün.
- axe in der Bedienprobe: /portal/payroll und /payroll/employee. Vorher je Verstoß „label“; nachher
  ohne Befund.

### Termine 1: Zusatz 1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Auftrag aus zusatz.json: Tagesgrenzen, Umstellungstage und der Erhalt erledigter und
von Hand geänderter Termine waren nicht belegt.

**Änderung:** Tests mit gestellter Uhr um 22:30 und 23:30 Uhr UTC sowie an beiden Umstellungstagen
für Umplanung, Anforderungen und Auswertung. Erledigte, übersprungene, versäumte und gestoppte
Termine bleiben bei Umplanung und Abwahl. Nachgebessert: „Erledigt“ während Tageslauf oder Umplanung
meldete Erfolg, der Termin blieb offen. Beide Aktionen sperren den Termin jetzt vor dem Lesen und
schließen den aktuellen Stand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions-db.test.ts`:
  Berliner Kalendertag, Umstellungstage März und Oktober 2027, Stopp und Abwahl. Vorher rot im Lauf
  zu H5 (9 failed); der Oktoberfall kam danach dazu; nachher grün.
- `apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/erledigen-db.test.ts`: Erledigen
  einzeln und gesammelt, während eine andere Transaktion den Termin ändert. Vorher rot: 2 failed;
  nachher grün: 2 passed.
- `apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts`: zwischenzeitlich
  geänderter Termin ergibt eine Meldung statt stillem Erfolg. Vorher alte Erwartung schrieb den
  Fehler fest; nachher grün.
- Probe der Prüfung (nicht im Repo, echte Actions, App-Rolle, gestellte Uhr): 24 Tage lang
  Tageslauf, Speichern, Erledigen gleichzeitig; Berliner Tagesgrenze 22:59 und 23:01 UTC. Vorher
  Erledigen meldete Erfolg, der Termin blieb offen; nachher grün: keine Blockade, kein Termin
  verschwindet, jede Anforderung nennt die Frist ihres Termins.

Regeln: `TAX-DEADLINE-AUTOREQUEST-001`, `TAX-CONTROL-STATUS-001`.

### Termine 2: Zusatz 2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Vollmachten-Job las das Mandatsende nicht und mahnte auch bei beendeten Mandaten.

**Änderung:** Bei beendetem Mandat oder anonymisiertem Mandanten entfallen Ablaufwarnung und
Ablaufhinweis. EXPIRED und Nachweis laufen weiter; nach einer Wiederaufnahme wird eine noch laufende
Vollmacht wieder angemahnt.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/poa-expiry-check-db.test.ts`: mahnt nach Mandatsende und
  Anonymisierung nicht, nach Wiederaufnahme schon. Vorher rot: 1 failed, 3 passed; nachher grün.
- Gegenprobe in eigener Kopie: Prüfung des Mandatsendes im Vollmachten-Job entfernt. Vorher 1 rot;
  nachher grün mit Korrektur.

Regeln: `POA-LIFECYCLE-001`, `CLIENT-MANDATE-LIFECYCLE-001`.

**Festlegung:** Nach der Festlegung zu M12 behandelt; in beiden Regeln als ungeprüfter Entwurf
ergänzt.

**Rest:** Offene Fachfrage im Regeltext: Soll die Kanzlei nach dem Mandatsende über auslaufende
Vollmachten informiert werden, etwa um sie zu widerrufen oder zurückzugeben?

### Bescheide 1: Z-B1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Einige Eingaben passierten die Aktion und scheiterten erst an Datenbankregeln
(„Datenbankfehler.“): nur Leerzeichen als Empfänger, Behörde oder Belehrungsnachweis, Bundesland zu
ausländischem Ort, behaupteter späterer Zugang mit Status „fachlich festgestellt“; ein
Vergleichstermin entstand auch ohne Kontrollwert.

**Änderung:** Fachmeldungen vor dem Speichern für alle fünf Fälle; der Vergleichstermin aus
behauptetem Zugang entsteht nur zusammen mit dem Kontrolltermin. Fristberechnung unverändert nach
Katalog. Die Übergabe ist mit 231 Fassungen über fünf Seiten getestet.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  weist nur Leerzeichen als Empfänger / Behörde / zur Belehrung und ein Bundesland zu einem
  ausländischen Ort mit einer Fachmeldung ab. Vorher rot: Leerzeichen 3 Fälle, Bundesland 1,
  behaupteter Zugang 1, Vergleichstermin 2; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  lehnt bei keiner Kombination der Datenabruf-Nachweise erst in der Datenbank ab. Vorher rot:
  Leerzeichen 3 Fälle, Bundesland 1, behaupteter Zugang 1, Vergleichstermin 2; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Behörde nur aus
  Leerzeichen: Fachmeldung im Formular, kein Bescheid angelegt. Vorher nicht erneut im Browser am
  alten Stand gelaufen; nachher grün.

Regeln: `TAX-NOTICE-APPEAL-001`, `TAX-NOTICE-DATARETRIEVAL-001`, `CLIENT-OFFBOARDING-001`.

### Rechnung 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Positionstexte der StBVV-Übernahme schrieben Beträge und Rechenweg mit Dezimalpunkt;
der Reparaturpfad vergleicht den Text wörtlich.

**Änderung:** Neue Entwürfe schreiben Zahlen mit Dezimalkomma und Zusammenrechnungen als „Position
n“. Die Migration 109002 und die erneute Übernahme bringen offene Entwürfe beider früheren Fassungen
(Pfeil und „ergibt“) auf den Wortlaut, den die Anwendung heute erzeugt. PDF und XML tragen dieselben
Angaben aus demselben Datensatz. Nachprüfung: Der Kommentar in service.ts nannte eine falsche
Migrationsnummer.

**Nachweis:**

- `apps/web/src/server/stbvv/__tests__/entwurf-beleg.test.ts`: Dezimalkomma in den Positionstexten.
  Vorher rot: „7.5/10“; nachher grün.
- `apps/web/src/server/stbvv/__tests__/entwurf-bestand-db.test.ts`: beide früheren Fassungen gegen
  den heute erzeugten Text, eigene Texte und ausgestellte Belege unverändert, zweiter Lauf ändert
  nichts. Vorher rot: Gegenprobe ohne Migration 4 von 6 Fällen; nachher grün.
- `apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts`: PDF-Text gegen XML aus
  demselben Datensatz. Vorher rot: siehe H12 und M16; nachher grün.

Regeln: `STBVV-CALCULATION-001`, `INV-ARCHIVE-EINVOICE-001`.

**Festlegung:** Zusatzauftrag: Dezimalkomma, Parität PDF/XML, Migration ohne Scheitern an
Bestandsdaten.

**Rest:** Durchlauf an p_rechnung-pruefung mit den echten Actions: Kalkulation speichern,
übernehmen, versenden, bezahlen, stornieren, kopieren; PDF-Text und XML beider Belege gelesen.
Migration 109002 läuft nur einmal: Legt das vorige Image während der Umstellung noch einen Entwurf
an, bringt ihn die erneute Übernahme auf den neuen Wortlaut.

### Bwa 1: Z1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** leseZahl kennt nur ein vorangestelltes Minus; „300,00-“ galt als unlesbar.

**Änderung:** import-betrag.ts liest ein Minus hinter dem Betrag (auch mit € oder EUR, „-“, „−“ und
„–“) als negatives Vorzeichen. Eingabefelder bleiben unverändert.

**Nachweis:**

- `apps/web/src/server/bwa/__tests__/import-betrag.test.ts`: acht Schreibweisen, z. B. „300,00-“ →
  -300 und „0,00-“ → 0. Vorher rot: expected 'fehler' to be -300; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: Addison und
  DATEV speichern „1.500,00-“ als -1.500,00. Vorher rot: ok:false, nichts importiert; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): „300,00-“
gespeichert als -300,00. Gegenprobe: 10 Unit- und 2 Datenbankfälle rot. Ob Addison nachgestellte
Minuszeichen tatsächlich exportiert, ist nicht belegt.

### Bwa 2: Z2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Siehe M18: feste UTF-8-Annahme im Formular.

**Änderung:** Dateien, die kein gültiges UTF-8 sind, werden als Windows-1252 gelesen; UTF-8 mit und
ohne BOM bleibt unverändert lesbar.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-form.test.tsx`: dieselbe
  Datei in UTF-8, UTF-8 mit BOM und Windows-1252. Vorher rot: Windows-1252-Fall rot, die beiden
  UTF-8-Fälle schon vorher grün; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): siehe
M18.

### Bwa 3: Z3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** compactColumnMapping überging unbekannte und fehlende Spalten ohne Meldung.

**Änderung:** Die fünf Standardspalten stehen in einer Liste; jede nicht erkannte wird in der
Importwarnung benannt, die übrigen Werte werden importiert.

**Nachweis:**

- `apps/web/src/server/bwa/__tests__/addison-parser.test.ts`: nennt fehlende Standardspalten:
  einzeln und mehrere. Vorher rot: expected [] to deeply equal [ Array(1) ]; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten): Warnung
nennt drei fehlende Spalten, die übrigen Werte sind gespeichert. Gegenprobe: 3 Fälle rot.

### Bwa 4: Z4

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** PostgreSQL nimmt U+0000 in Text nicht an; UTF-16-Dateien endeten nach dem Parsen als
„Datenbankfehler.“.

**Änderung:** Formular und Action prüfen auf NUL-Zeichen und nennen Ursache und Abhilfe. Das
Formular sendet eine solche Datei nicht. Eine nicht mehr lesbare Datei erhält eine eigene Meldung.
Nachbesserung: eigene Meldungen für leere und zu große Dateien; Meldungen des Formulars sind für
Screenreader ausgezeichnet.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-form.test.tsx`: meldet eine
  UTF-16-Datei verständlich und sendet sie nicht. Vorher rot: Meldung fehlte, Action wurde
  aufgerufen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: meldet
  NUL-Zeichen verständlich und speichert nichts. Vorher rot: „Datenbankfehler.“; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Festlegung:** UTF-16 wird abgelehnt, nicht umgewandelt; der Auftrag verlangt eine verständliche
Meldung.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten):
UTF-16-Datei mit Ursache und Abhilfe abgelehnt, nichts gespeichert. Gegenprobe: 2 Fälle rot.

### Betrag 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Bestandswerte: Der strenge Parser wird von keinem Import benutzt. Die BWA-Importe
(Addison-CSV, DATEV-XLSX) hatten eigene Parser, die alle Punkte strichen: Aus „1234.56“ wurde
123.456, aus „1,234.56“ wurde 1,23, ohne Warnung.

**Änderung:** Beide Parser lesen Textbeträge über import-betrag.ts. Ein eindeutiger Dezimalpunkt
bleibt einer; nicht sicher lesbare Beträge fehlen und stehen mit Anzahl, erstem Wert, Position und
Periode in der Warnung. Gespeicherte Zahlen und Grenzen mit Dezimalpunkt bleiben lesbar.

**Nachweis:**

- `apps/web/src/server/bwa/__tests__/import-betrag.test.ts`: Lang- und Kompaktform, Warnung, leere
  Zellen. Vorher neu; Gegenprobe mit altem Parser 7 Fälle rot; nachher grün: 23 von 23.
- `apps/web/src/server/bwa/__tests__/datev-parser.test.ts`: Textzellen in der XLSX. Vorher rot: 1
  Fall; nachher grün: 8 von 8.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Nachgestelltes Minus und Windows-1252 im BWA-Import gehören zum Paket bwa.

### Betrag 2: Z2

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** Keine Änderung nötig. Die n8n-Eingänge nehmen keine Beträge an. betragPflicht,
betragOptional und die Portal-Actions nehmen Zahlen und Text an; vor dem Update geöffnete Seiten
senden weiter gültige Werte.

**Nachweis:**

- `apps/web/src/server/forms/__tests__/validate-answers.test.ts`: Zahl und Text als Antwort. Vorher
  entfällt, Bestandsprüfung; nachher grün.

### Betrag 3: Z3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Guard erkannte nur step 0.01 oder any und eine einzige Schreibweise selbst gebauter
Parser. Neue Zahlenfelder ohne step und Varianten mit replaceAll, Regex, split/join, parseFloat oder
valueAsNumber blieben unbemerkt.

**Änderung:** Der Guard führt jedes type=number-Feld je Datei mit Anzahl und Zweck und erkennt die
genannten Parser-Varianten; Selbsttests belegen Treffer und zulässige Fälle. Die fibu-Seiten sind
ausgenommen.

**Nachweis:**

- `apps/web/src/__tests__/betragsfeld-guard.test.ts`: Bestand und Selbsttests der Muster. Vorher
  Gegenprobe mit type=number im Betragsfeld: rot; nachher grün: 12 von 12.

**Rest:** Eigene Zahlenfelder der fibu-Seiten prüft der Guard nicht.

### Dokumente 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Uploadformulare zeigten Codes wie TOO_LARGE, storage_error oder unauthorized
unverändert oder übersetzten sie jeweils selbst. Offen waren die Gegenstücke beim Herunterladen:
Rechnungsformate und Subsumtions-Export zeigten rate_limited, unauthorized oder not found.

**Änderung:** route-download.ts zeigt nie einen Code, sondern die Meldung der Route oder einen Text
zum Status. Der Rechnungsdownload verwendet dieselbe Funktion statt einer eigenen Kopie.

**Nachweis:**

- `apps/web/src/lib/__tests__/upload-error.test.ts`: jeder Code jeder Upload-Route hat eine Meldung.
  Vorher neuer Baustein; nachher grün.
- `apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx`: Ablehnung im
  echten Formular. Vorher rot: 2 von 2 mit HEAD-Stand; ebenso new-version-form 1,
  use-document-commit 1; nachher grün.
- `apps/web/src/lib/__tests__/route-download.test.ts`: Status 400, 401, 403, 404, 429 ohne Code.
  Vorher rot: 5 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/invoice-format-download.test.tsx`:
  Rechnungsdownload zeigt eine Meldung statt rate_limited. Vorher rot: 1 von 2 mit HEAD-Stand;
  nachher grün.

### Dokumente 2: Z2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Import übergab die Jahre des Typs unabhängig von der Stufe; nur der Uploadbaustein
fing das ab.

**Änderung:** Unverändert übernommen. Am Import selbst ausgeführt: GoBD mit Jahren des Typs, Stufe
Ohne ohne Frist, GwG-Typ abgewiesen ohne Schreiben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mailbox/__tests__/import-db.test.ts`: echter Import je
  Schutzstufe gegen PostgreSQL. Vorher auch mit HEAD-Stand grün: Verhalten war richtig, die Übergabe
  nur überflüssig; nachher grün.

Regeln: `DOC-RETENTION-CLASS-001`, `MAIL-INBOX-001`.

### Wissen 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Zusatz: Der Editor darf Inhalte nie still verlieren.

**Änderung:** Rundlauf Markdown, Editor, Markdown für alle Elemente der Anzeige, früher gespeicherte
Artikel und getippten Text geprüft; dabei gefundene Fehler behoben. Nicht verlustfrei darstellbare
Texte sperren die Inline-Ansicht. Nachgebessert: die unter H17 und M71 genannten Fälle; die
Verlustprüfung selbst brauchte bei 100 000 Zeichen bis zu 199 s und bleibt jetzt unter 1 s.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-document.test.ts`: 60 Fälle:
  Rundlauf je Element, Bestandsartikel, getippter Text, 1500 Zufallsdokumente. Vorher rot: Strich
  mit Unterliste; Vergleich und Zitat im Listenpunkt; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-document.test.ts`: prüft auch
  lange Lücken und breite Tabellen in vertretbarer Zeit. Vorher rot in eigener Kopie: 42 s für eine
  der sechs Eingaben, Frist 20 s; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-editor-roundtrip.test.tsx`: 13
  Fälle am echten Formular. Vorher rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen):
  12 von 13 mit HEAD; nachher grün.
- `apps/web/src/__tests__/html-sinks.test.ts`: nur eine geprüfte HTML-Einfügestelle. Vorher
  Bestandstest; nachher grün.

**Festlegung:** Bestandsartikel stammen aus Nachbildungen des früheren Editorformats und den
Markdown-Dateien des Repositorys; echte Artikel einer Kanzlei lagen nicht vor.

### Recherche 1: Zusatz: decodeEntities und NUL-Zeichen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** extract-text.ts rief String.fromCodePoint ungeprüft auf; eine ungültige Zeichenreferenz
brach die Übernahme ab. NUL-Zeichen kann PostgreSQL nicht speichern.

**Änderung:** Ungültige und nicht speicherbare Referenzen werden zum Ersatzzeichen U+FFFD
(gemeinsame Funktion aus dem RSS-Paket), rohe NUL-Zeichen werden entfernt.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/extract-text.test.ts`: entfernt NUL-Zeichen, die PostgreSQL
  nicht speichern kann; ungültige Referenzen werden zu U+FFFD. Vorher Gegenprobe in eigener Kopie
  mit Stand vor dem Paket: 8 von 33 Fällen rot, darunter &#0;, &#9999999999;, &#x110000;, &#xD83D;
  und NUL; nachher grün (eigener Lauf).

Regeln: `RISK-AI-SUGGESTION-001`.

### Recherche 2: Zusatz: use-subsumtion-llm.ts ohne Regel

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Hook fängt Verbindungsfehler seit dem Paket formular über callAction ab, war aber
keiner Regel zugeordnet und hatte keinen eigenen Test.

**Änderung:** Kein Codefehler gefunden: Die Statusabfrage verhält sich wie vorher. Der Hook steht
jetzt in code_refs von RISK-AI-SUGGESTION-001, mit einem Satz zum Verhalten bei abgebrochener
Abfrage und einem Test. Nachgebessert: Der Test unterbrach nur eine Abfrage; ein Hook, der den Lauf
beim Abbruch beendet, blieb damit unentdeckt, weil die nächste Abfrage ihn wieder aufnimmt. Er
unterbricht jetzt mehrere.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/llm-status.test.tsx`: hält
  einen Verbindungsabbruch weder für das Ende noch für ein Scheitern des Laufs. Vorher Gegenprobe
  mit einem Hook, der beim Abbruch beendet: alter Test grün, neuer Test rot; nachher grün (eigener
  Lauf).

Regeln: `RISK-AI-SUGGESTION-001`.

**Festlegung:** Regelbezug statt Ausnahme. Das Fragment aus formular.json nennt die Datei ebenfalls
und schadet nicht.

### Ablauf 1: Zusatz-a

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Jeder Versandfehler galt als gescheitert und gab den Schritt frei, auch bei unklarem
Ausgang.

**Änderung:** Stand je Empfänger: Eine eindeutige Ablehnung gibt frei, unklare Fehler und ein
Abbruch bleiben unklar. Erneuter Versand nur nach Rückfrage, auditiert als
workflow.item.email_resend. Die Einordnung teilt sich der Schritt mit dem zentralen Versand
(versandausgangUnklar). Ergänzt ist der bisher ungeprüfte Übergang „alle angenommen, Abschluss
gescheitert“. Ein verrutschter Kommentar in mail-delivery-status.ts steht wieder an seiner Stelle.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: offen → unklar: kein
  zweiter Versand ohne ausdrückliche Bestätigung. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 2 Fälle; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: nach einem Absturz: 30
  Minuten gesperrt, danach unklar statt erneut gesendet. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 3 Fälle; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: angenommen, Abschluss
  gescheitert: wird ohne zweite Mail erledigt. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Unklarer Ausgang wie bei den übrigen Versandwegen: bewusste Freigabe.

### Ablauf 2: Zusatz-b

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** executeClientRequest prüfte den Aktivstand der verknüpften Formularvorlage nicht.

**Änderung:** Eine fehlende oder deaktivierte Formularvorlage weist der Schritt vor jeder Wirkung
ab, er bleibt offen. Nachbesserung: Auch eine aktive Formularvorlage ohne Felder weist der Schritt
vor jeder Wirkung ab, ebenso Anforderung, Versand aus der Akte und Jahreswechsel-Kampagne.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: weist
  Anforderungsvorlage mit deaktiviertem Formular vor dem Anstoßen ab. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/server/forms/__tests__/formular-zuweisung-db.test.ts`: Vorlage ohne Felder: kein
  Einstieg weist sie zu. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1
  Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`, `FORM-SCHEMA-SNAPSHOT-001`.

### Ablauf 3: Zusatz-Zustände

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zusatzauftrag: Zustände und Übergänge je Schrittart aufzeichnen und alle testen,
Mandantenmails höchstens einmal.

**Änderung:** Die Tabelle je Schrittart steht in WORKFLOW-LIFECYCLE-001 und stimmt mit
workflow-step-state.ts, Server-Actions und Oberfläche überein. Der fehlende Übergang „angenommen,
Abschluss gescheitert“ hat jetzt einen Test.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: Zustandsübergänge je
  Schrittart (29 Fälle). Vorher Kernfälle in den Gegenproben rot gesehen, siehe einzelne Befunde;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  Abschluss, Zurücksetzen und Ausnahme je Schrittart (29 Fälle). Vorher wie zuvor; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`, `MAIL-OUTBOX-001`.

### Ablauf 4: Tests

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die gemeinsame Fixture der neuen DB-Suiten ließ offene n8n-Übergaben und Mailaufträge
in der Datenbank. In der CI laufen danach die Worker-Suiten auf derselben Datenbank und holten sie
mit ab.

**Änderung:** close() entfernt offene Übergaben, wartende n8n-Ereignisse und wartende Mails der
eigenen Testkanzlei.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/workflow-n8n-dispatch-db.test.ts`: lässt über 100 verworfene
  Handoffs einen echten Fehlerfall nicht verhungern (nach den Web-Suiten auf derselben Datenbank).
  Vorher rot: claimed 29 statt 21; nachher grün.

### N8n 1: Zusatz NUL-Zeichen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die n8n-Eingänge prüften nur Länge und Typ; PostgreSQL lehnt U+0000 im Text ab (22021).

**Änderung:** request-inbound und research-result (v1 und Legacy) bereinigen Texte mit derselben
Funktion wie der Mailabruf; ein danach leerer Pflichttext und Steuerzeichen in der Absenderadresse
ergeben 400. Fehlertexte der n8n-API werden vor dem Speichern ebenso bereinigt. Einzelne Hälften von
Surrogatpaaren entfallen ebenso; Text nur aus Leerraum gilt als leer.

**Nachweis:**

- `apps/web/src/server/n8n/__tests__/rueckruf-eingang-db.test.ts`: 6 Fälle für Mailantwort und
  Rechercheergebnis. Vorher rot (5 failed, 1 passed): 22021 invalid byte sequence for encoding UTF8:
  0x00; nachher grün.
- `apps/web/src/server/n8n/__tests__/legacy-callback-routes.test.ts`: Steuerzeichen in der
  Mailantwort und im Rechercheergebnis. Vorher neu, kein eigener Rotlauf; nachher grün.
- `apps/web/src/server/n8n/__tests__/client-credentials.test.ts`: meldet eine Fehlerantwort ohne
  Steuerzeichen, damit sie speicherbar bleibt. Vorher neu, kein eigener Rotlauf; nachher grün.

Regeln: `REQ-LIFECYCLE-001`, `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Bereinigen statt abweisen, damit eine echte Mandantenantwort nicht an einem
unsichtbaren Zeichen scheitert.

### N8n 2: Zusatz (a) Dedupe-Schlüssel

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Dieselbe Ursache wie M52: SKIPPED und UNROUTED blieben unter dem Schlüssel des Schritts
stehen.

**Änderung:** Mit M52 behoben: SKIPPED und UNROUTED ohne begonnenen Versuch werden beim erneuten
Anstoß neu geplant. Gleichzeitige Anstöße ergeben eine Zustellung, ein versuchtes Ereignis wird
nicht erneut geplant.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: inaktive Route (UNROUTED) und
  ausgeschaltete Integration (SKIPPED), danach erneut angestoßen. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ein bloß wiederholter Emit ohne
  ausdrücklichen Anstoß plant nicht neu. Vorher gruen (Absicherung); nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### N8n 3: Zusatz (b) Ereignis an Aufgaben

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Aufgabe und Dokument-Upload kennen kein Anstoßen; ihr n8nEvent wurde gespeichert, aber
nie gesendet.

**Änderung:** Das Ereignis geht mit dem Abhaken hinaus, je Schritt höchstens einmal, auch nach
Zurücksetzen. Der Abschluss hängt nicht von n8n ab; ohne Route sendet erneutes Abhaken nach.
Editoren und Schrittzeile nennen den Zeitpunkt.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: TASK und DOCUMENT_UPLOAD:
  Abhaken löst das Ereignis genau einmal aus, auch nach Zurücksetzen. Vorher rot (Suite mit 3
  failed, 9 passed); nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ohne Route bleibt die Aufgabe
  erledigt; erneutes Abhaken sendet nach. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: Hinweis
  am Haken. Vorher neu; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/add-step-form.test.tsx`:
  Zeitpunkt im Editor. Vorher neu; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Sollverhalten aus dem Editor abgeleitet, der das Feld für jede Schrittart anbietet;
als ungeprüfter Entwurf in der Regel festgehalten.

### N8n 4: Zusatz (c) ohne Ausführung erledigt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Kein Fehler; das Verhalten aus Runde 2 sollte erhalten bleiben.

**Änderung:** Beim Umbau zu M52 und M54 erhalten: „Ohne Ausführung erledigen“ verbucht den offenen
Handoff und sendet nichts, erneutes Anstoßen öffnet ihn wieder.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ohne Ausführung erledigt,
  zurückgesetzt, angestoßen: der Schritt sendet doch noch. Vorher gruen (Absicherung); nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### Mail 1: Zusatz 1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** n8n-unlesbar-db.test.ts:137 reichte ein Aktionsergebnis direkt in einen Abgleich, den
der Guard db-fehlerabgleich als Vergleich eines Fehlertexts wertet.

**Änderung:** Das Ergebnis wird zuerst abgelegt und dann mit toMatchObject geprüft; keine Ausnahme
im Guard.

**Nachweis:**

- `apps/web/src/__tests__/db-fehlerabgleich.test.ts`: kein Treffer mehr in Dateien des Pakets mail.
  Vorher rot: n8n-unlesbar-db.test.ts:137; nachher für dieses Paket behoben; Datei bleibt rot wegen
  zweier fremder Treffer.

**Rest:** Der Guard bleibt insgesamt rot, bis die zwei fremden Stellen behoben sind (siehe
hinweise_an_andere).

### Mail 2: Zusatz 2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Es gab keinen Test, der den SMTP-Dialog an jeder Stelle stört; die Grenze war nur für
den Verbindungsaufbau belegt.

**Änderung:** Neue SMTP-Attrappe mit elf Stellen (TLS bis Inhaltsende) und sechs Störungen
(schließen, hart trennen, verstummen, 451, 550, unverständlich) auf den Ports 465 und 587. Keine
vollständig übertragene Mail wird ohne ausdrückliche Ablehnung als nicht versendet eingestuft; jede
Ablehnung ist eindeutig, jeder Abbruch im Dialog unklar.

**Nachweis:**

- `packages/mail/src/__tests__/smtp-abbruchstufen.test.ts`: 23 Fälle, Windows 3 Läufe und Linux 6
  Läufe. Vorher Zertifikatsfälle rot; unter Linux zunächst 2 Fälle rot, weil die Attrappe vor dem
  Verbindungsaufbau des Clients trennte; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `TAX-DEADLINE-AUTOREQUEST-001`.

**Rest:** Trennt der Server unter Linux sofort bei der Annahme, meldet Node das als gescheiterten
Verbindungsaufbau; „nicht versendet“ ist dann richtig (40 von 40 Versuchen, kein Byte beim Server).

### Tcms 1: Zusatz zu M77

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** zustaendigkeit.tsx nutzte das Zurücksetzen nach Erfolg: Bis zum neuen Stand sprang die
Eingabe auf die alten Personen zurück.

**Änderung:** Das Formular nutzt useTcmsFormular(aktion, { zuruecksetzen: false }); der Schlüssel
aus Kontrolle und Stand-ID sitzt an den Personenfeldern.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/objektwechsel.test.tsx`:
  gespeichert, Seite noch nicht neu geladen: die Eingabe springt nicht zurück. Vorher rot: mit M77
  (9 failed); nachher grün.

Regeln: `TCMS-DIENST-001`.

**Rest:** Gegen Fixtures und Attrappen getestet, kein laufender TCMS-Dienst.

### Mandanten 1: Zusatz-a

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Stammdatenfelder der Kanzlei hatten keine Längengrenze im Feld.

**Änderung:** Die Felder und die Notiz nutzen CLIENT_TEXT_LIMITS als maxLength, die Schemas dieselbe
Konstante. Nachgebessert: Das Namensfeld beim Bearbeiten eines Ansprechpartners hatte keine
Längengrenze.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx`: Grenze an
  jedem Feld. Vorher rot: 2 (maxLength entfernt); nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/eingabegrenzen.test.tsx`: beide Anlageseiten. Vorher
  rot (maxLength entfernt); nachher grün.

### Mandanten 2: Zusatz-b

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** appointment_request hatte nur eine Tenant-Policy; den Mandanten filterte allein der
Code.

**Änderung:** Eigene Policies für Portalkontakte: Lesen für den eigenen Mandanten, Stellen im
eigenen Namen, offene Anfragen zurücknehmen. Kanzlei- und Systemkontext bleiben unverändert.

**Nachweis:**

- `packages/db/src/__tests__/appointment-request-contact-rls.test.ts`: Lesen, Stellen, Zurücknehmen
  für eigenen und anderen Mandanten als taxtronik_app. Vorher rot: 4 von 4; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`, `APPT-CLIENT-VISIBILITY-001`.

### Mandanten 3: Zusatz-c

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** refreshOnSuccess lädt die Seite neu, der Schlüssel wechselt mit der Revision und das
Formular verliert dabei die Meldung.

**Änderung:** SavedMessageScope hält die Meldung außerhalb des wechselnden Formulars. Nachgebessert:
Die Meldung bleibt jetzt auch beim ersten Speichern eines Mandantenhilfe-Vorgangs stehen, obwohl die
Seite auf den angelegten Vorgang wechselt. GwG-Rechtsträger und Mandantenhilfe haben einen eigenen
DB-Fall über die echten Seiten.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  Speichermeldung bleibt nach dem Neuladen. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx`:
  Speichermeldung der Steuerdaten. Vorher rot; nachher grün.
- `apps/web/src/components/__tests__/saved-message.test.tsx`: Meldung über den Schlüsselwechsel.
  Vorher rot: 2 von 3 (Baustein entfernt); nachher grün.
- `apps/web/src/components/__tests__/speichermeldung-db.test.tsx`: Mandantenhilfe: bleibt nach
  Neuanlage und Bearbeiten stehen, nicht beim Wechsel. Vorher rot; nachher grün.
- `apps/web/src/components/__tests__/speichermeldung-db.test.tsx`: GwG-Rechtsträger: bleibt nach dem
  Speichern stehen. Vorher nicht als Fehler gemessen (fehlender DB-Fall ergänzt); nachher grün.

### Listen 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Seiten reichten die Kennung aus der Adresse ungeprüft an uuid-Spalten weiter;
PostgreSQL brach ab und die Fehlerseite erschien.

**Änderung:** notFoundUnlessUuid prüft die Kennung vor der ersten Abfrage, auf Mandantenseiten nach
der Zugriffsprüfung. Audit-Nummern, zwei API-Routen und drei Filter in der Adresse sind ebenso
abgesichert.

**Nachweis:**

- `apps/web/src/__tests__/seiten-kennungen.test.ts`: jede Seite mit jeder Kennung einzeln ungültig,
  Audit-Nummern und Filter. Vorher rot: 18 Seiten, 1 Audit-Nummer, 3 Filter; nachher grün.
- `apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts`:
  ungültige Kennung ergibt 404. Vorher neu; nachher grün.
- `apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/__tests__/route.test.ts`:
  ungültige Kennung ergibt 404. Vorher neu; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page.test.tsx`: ungültige Kennung
  zeigt die Mandantenauswahl; gesperrt ergibt nicht gefunden, beendet eine Meldung. Vorher rot;
  nachher grün.

Regeln: `ACCESS-CLIENT-MODE-001`, `CLIENT-ASSISTANCE-001`.

**Festlegung:** Eine ungültige Mandantenkennung führt wie ein unbekannter Mandant zur
Mandantenliste.

### Listen 2: Z2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** toISOString().slice(0, 10) liefert den UTC-Tag; zwischen 0 und 1 oder 2 Uhr Berliner
Zeit ist das der Vortag.

**Änderung:** GwG-Kontrollliste (Freigabe, Ausweisprüfung), Jahresvorgabe der Jahresendkampagne und
Zeitraum der Steuererklärung nutzen den Berliner Kalendertag. Die Dateinamen der Exporte waren im
Arbeitsbaum bereits umgestellt; der Sammel-Download hat einen Test erhalten.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/control-list.test.ts`: Freigabe und Belegprüfung mit dem
  Berliner Kalendertag. Vorher rot: Vortag; nachher grün.
- `apps/web/src/app/staff/(protected)/year-end/__tests__/jahresvorgabe.test.tsx`: 31.12. 23:00 UTC.
  Vorher rot: 2026 statt 2027; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx`:
  Zeitraum am Jahreswechsel. Vorher rot: 2025 statt 2026; nachher grün.
- `apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts`: Berliner
  Kalendertag im ZIP-Namen. Vorher gruen: Code war bereits umgestellt; nachher grün.

Regeln: `GWG-CONTROL-EXPORT-001`, `YEAR-END-CAMPAIGN-001`.

### Listen 3: Z3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Personenliste lud für jede Seite Ausweise, Dateien und Prüfernamen aller sichtbaren
Mandate.

**Änderung:** Die Seite liest für alle Mandate nur Personen und Verknüpfungen und lädt Ausweise nur
für die angezeigten Gruppen. Bei 3.000 Mandanten und 12.000 Ausweisdateien sinkt eine Seite von
1.131 auf 337 ms, mit Statusfilter auf 865 ms.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/control-list.test.ts`: lädt für eine Seite nur deren Ausweise,
  mit den Gruppennummern des Exports. Vorher rot: 120 statt 51, 50 und 19 (Gegenprobe); nachher
  grün.
- `apps/web/src/server/gwg/__tests__/control-list-db.test.ts`: Seiten gleich Export gegen
  PostgreSQL; gesperrter Mandant verbindet nichts. Vorher neu; nachher grün.

Regeln: `GWG-CONTROL-EXPORT-001`.

**Festlegung:** Gruppierung bleibt in der Anwendung: Gruppennummern und Personenauswahl brauchen
alle sichtbaren Mandate, und der Kontrollstatus ist fachliche Logik, die nicht in SQL verdoppelt
wird.

**Rest:** Der Aufwand für das Personengerüst wächst weiter mit der Zahl der sichtbaren Mandate.

### Formular 1: Zusatz 1

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** Alle 18 Dateien mit Betragsfeld geprüft: Formulare mit FormData laufen über
useActionForm, ActionForm oder useTcmsFormular; Formulare, die ein Objekt übergeben (Rechnung neu
und PDF, Abrechnung, Formularvorlage, Portalformular, Planung, Erklärungen, Mandantenfelder), über
callAction mit ausgewertetem Ergebnis. payroll-fields und durchfuehrung/editor sind reine
Feldgruppen.

**Nachweis:**

- `apps/e2e/tests/ui/betragsfelder.spec.ts`: alle Betragsformulare in Chromium. Vorher grün; nachher
  grün.
- `apps/web/src/__tests__/action-form-contract.test.ts`: Formulare und Aufrufe außerhalb der Hülle.
  Vorher grün; nachher grün.

### Formular 2: Zusatz 2

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** Schon bereinigt: Zahlen liest normalizeNumber, normalizeValue liegt unter der Grenze
20 und steht nicht in der Komplexitäts-Baseline.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/custom-fields/actions.ts`: ESLint complexity 20. Vorher
  grün; nachher grün.

### Formular 3: Zusatz 3

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** Alle drei Dateien entsprechen Prettier.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts`:
  prettier --check, auch filings-section.test.tsx und validate-answers.test.ts. Vorher grün; nachher
  grün.

### Formular 4: Zusatz 4

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** zustaendigkeit.tsx nicht angefasst.

**Rest:** Behebung im Paket tcms (M77).

### Formular 5: Zusatz 5

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Neuer Aufrufer replaceMailboxSecret in staff/mailbox/actions.ts (Paket postfach).

**Änderung:** Aufrufer geprüft: liest ID und Zugangsdaten richtig über parseFormData. Zahl auf 182
gesetzt, Kommentar mit MAIL-INBOX-001.

**Nachweis:**

- `apps/web/src/server/actions/__tests__/form-data-migration.test.ts`: misst den verbleibenden Rest
  und die gemeinsame Nutzung. Vorher rot: 182 statt 181; nachher grün.

Regeln: `MAIL-INBOX-001`.

### Dbhinweis 1: Zusatz

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Messung und rollender Betrieb laut Prüfauftrag.

**Änderung:** 60.005 Hinweise, taxtronik_app, Rechner unter Last (acht parallele Prüfungen). Glocke
mit Zähler vorher je Person 29 bis 507 ms plus 70 bis 11.100 ms, nachher 62 bis 86 ms. Zähler bei
24.200 offenen Hinweisen 11,1 s vorher, 50 bis 58 ms nachher. Übersicht vorher bis 933 ms je
Teilabfrage, nachher höchstens 530 ms insgesamt. Schließen: 1 Vorgang 97 bis 103 ms vorher, 43 bis
69 ms nachher; 2.000 Vorgänge (3.740 Hinweise) 2,8 s vorher, 1,3 bis 1,7 s nachher; ungünstige
Statistik 2,3 s je Vorgang vorher, nachher nur Prüfung der Treffer. „Alle als gelesen“ mit 24.200
Hinweisen 26 s in einer Transaktion vorher (Abbruch bei 15 s), nachher 26 Portionen, längste 1,5 s,
gesamt 31 s.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: 8 Fälle an gut
  7.000 Hinweisen: vier Lesewege, wenige eigene, 2.500 offene, Schließen eines Vorgangs, „Alle als
  gelesen“ in Portionen. Vorher rot: 531 bis 6.606 gelesene Zeilen statt höchstens 250, Zähler 2.500
  statt 100; später eingetroffener Hinweis mitmarkiert; nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.

**Festlegung:** Rollender Betrieb: scripts/ops migriert vor dem Neustart von App und Worker; alter
Code läuft in diesem Fenster auf neuem Schema. Alle neun Wege des alten Codes verhalten sich dort
wie zuvor (an andere Personen weiterhin 42501, der ursprüngliche Fehler). Neuer Code ohne Migration
bricht Hinweise von Personen mit 42883 ab; das Deployment lässt diesen Zustand nicht zu, weil Writer
erst nach erfolgreicher Migration starten und ein Rückweg über Migrationen einen Datenbankrestore
verlangt.

### Worker 1: Zusatz 1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** decodeXmlEntities setzte Codepunkt 0 und einzelne Surrogate ungeprüft ein, rohe
NUL-Zeichen blieben im Text; PostgreSQL lehnt sie ab, und der BWA-Import scheiterte.

**Änderung:** Nicht speicherbare Codepunkte werden zum Ersatzzeichen, gültige Surrogatpaare bleiben,
rohe NUL-Zeichen entfallen vor dem Parsen.

**Nachweis:**

- `apps/web/src/lib/xlsx/__tests__/xml.test.ts`: nicht speicherbare Zeichen (8 Fälle). Vorher rot: 7
  Fälle; nachher grün.
- `apps/web/src/server/bwa/__tests__/datev-parser.test.ts`: liefert Bezeichnungen ohne Zeichen, die
  PostgreSQL nicht speichert. Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Rest:** Eine Addison-CSV mit rohen NUL-Zeichen (etwa UTF-16) scheitert weiter mit allgemeinem
Fehler; nicht Teil des Zusatzauftrags. Belegt bis zum Parser-Ergebnis, nicht über den Upload in der
Oberfläche.

### Worker 2: Zusatz 2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Steuertermin-Erzeugung bei Mandatsende gehört zu M12 im Paket termine.

**Änderung:** Nichts vorweggenommen: In packages/tax/src/materialize.ts ist nur die Fehlermeldung je
Termin aus N11 geändert.

**Nachweis:**

- `packages/tax/src/__tests__/materialize.test.ts`: ganze Datei (30). Vorher rot in der Gegenprobe
  (Quelle auf HEAD) für N11; nachher grün.

**Rest:** Offen bis Paket termine.

### Nachweis 1: Zusatz

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Vollprüfung nahm Kettenlogik und Zeitstempel einzeln an: Zeilen mit IDs unter 1
wurden übersprungen, der Tag eines Siegels und die Ausstellungszeit eines Tokens nicht mit dem
Eintrag verglichen, Archivdateien nur in sich und nicht gegen audit_log geprüft, gelöschte Siegel
nicht bemerkt.

**Änderung:** 33 Eingriffe gegen PostgreSQL mit echten RFC-3161-Token (Lücke, Reihenfolge, Inhalt,
fremde Kanzlei, Siegel, Anker, Ende, Einschub), jeweils mit CLI-Prüfung, Prüfseite und Tageslauf
gemessen; dazu gefälschte, vertauschte und fremde Archivdateien. IDs unter 1 sind ein Bruch, ein
Siegel muss zum Tag seines Eintrags gehören, Archivdateien werden mit audit_log verglichen, weniger
Siegel als beim letzten Prüflauf fallen auf, über 48 Stunden später ausgestellte Token erscheinen
als Hinweis. Ein vorausdatiertes Siegel hält die tägliche Versiegelung nicht mehr an.

**Nachweis:**

- `packages/evidence/src/__tests__/chain-tampering-db.test.ts`: Eingriffe an Kette, Siegeln und
  Ankern. Vorher rot: 9 von 32 Fällen; nachher grün: 33.
- `packages/evidence/src/__tests__/cli-verify-db.test.ts`: Archivfälschung, gelöschte Siegel,
  Hinweise. Vorher rot: 7 failed; nachher grün: 14.
- `apps/web/src/app/audit-verify/[token]/__tests__/page.test.tsx`: gelöschte Siegel und späte
  Zeitstempel auf der Prüfseite. Vorher rot: 3 failed; nachher grün: 13.
- `apps/worker/src/jobs/__tests__/evidence-seal-db.test.ts`: offene Tage neben einem Siegel mit
  künftigem Datum. Vorher rot: 1 failed; nachher grün: 3.

Regeln: `AUDIT-HASH-CHAIN-001`, `AUDIT-RFC3161-ANCHOR-001`, `AUDIT-ARCHIVE-001`,
`AUDIT-VERIFY-ALERT-001`.

**Festlegung:** Späte Token sind ein Hinweis und kein Bruch, weil auch ein TSA-Ausfall sie erzeugt.

**Rest:** Nicht jede Manipulation fällt jeder Prüfung auf: Ein gelöschtes Ende oder umgeschriebene
Einträge ohne externen Anker erkennt eine Prüfung ab Genesis allein nicht. Das melden erst Tageslauf
(Prüf-Checkpoint) sowie CLI und Prüfseite durch Abgleich mit dem letzten Prüfergebnis. Gibt es noch
keinen Prüflauf, oder werden Checkpoints und Prüfergebnis passend zurückgespielt oder mit dem
Worker-Geheimnis neu geschrieben, bleibt es unentdeckt. Steht in docs/assurance/known-limits.md.

### Sicherung 1: Zusatzauftrag

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Auftrag: Sicherung, Wiederherstellung und Selbsttest einmal ganz durchführen.

**Änderung:** Keine Codeänderung; Durchlauf in eigenen Prüfcontainern.

**Nachweis:**

- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Sicherung vom Stand 743580e6 (304 Migrationen) auf das
  Schema mit 313 Migrationen, Produktivpfad. Vorher ; nachher 35015 Zeilen Abbild (Schema,
  Eigentümer, Rechte, Standardrechte, Policies, Funktionen, Trigger, Sequenzen, Prüfsummen je
  Tabelle) gleich dem Basisstand; Abweichungen nur bei fünf gleichbedeutend umgeschriebenen
  CHECK-Texten und Einträgen des Sicherungslaufs selbst.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): danach alle neuen Migrationen, Vergleich mit einer
  durchmigrierten Datenbank. Vorher ; nachher 35373 Zeilen gleich, gleiche Ausnahmen.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Hashkette, RLS-Prüfung, Ledger, Fremdschlüssel-Indizes, neue
  Audit-Einträge nach dem Restore. Vorher ; nachher Kette intakt vor und nach neuen Einträgen, 158
  Tabellen mit RLS, Sequenz läuft ohne Lücke weiter.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Totalverlust: neuer Cluster, leere Datenbank der
  Erstinstallation. Vorher ; nachher gleiches Abbild, Migrationen und Hashkette in Ordnung.
- scripts/ci/restore-roundtrip.sh (mit restore-selftest.sh): unverändert auf dem wiederhergestellten
  Stand. Vorher ; nachher Exit 0.
- `scripts/ci/restore-altstand.sh`: ältester unterstützter Dump, Absturz, Wiederanlauf. Vorher ;
  nachher Exit 0.

Regeln: `ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`, `BACKUP-DRILL-INTEGRITY-001`.

**Rest:** verify:schema-drift brach in der Prüfumgebung ab; Ursache nicht untersucht, stattdessen
Vergleich des vollständigen Schemas. Aktivierung über rollback <version> nur bis zu den Sperren
geprüft (keine signierten Images). Kommen weitere Migrationen hinzu, prüft sie restore-altstand.sh
in der CI.

### Tcmsops 1: Z1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** cmd_tcms_restore löschte die Datenbank tcms vor pg_restore, Migrationsschritt und
Prüfung; ein Zwischenstand war nirgends vermerkt, und jede unklare Antwort der Sonde verlangte eine
Vorabsicherung, die an einer fehlenden Datenbank immer scheiterte.

**Änderung:** Der Dump wird in die neue Datenbank tcms_restore_neu eingespielt, dort migriert
(tcms-migrate mit Datenbankname je Lauf) und geprüft; danach werden beide Datenbanken in einer
Transaktion umbenannt, die bisherige fällt erst bei gesundem tcms-api weg. Gibt es keinen gültigen
Stand, sperrt der Merker .taxtronik.tcms-restore deploy, update, Rollback, Rotationen, Sicherung und
jeden Start von tcms-api/tcms-migrate; ein laufender Restore hält zusätzlich eine Sperrdatei. INT,
TERM und HUP beenden den Lauf an jeder Stelle mit Aufräumen und Exit 130/143/129; beschädigt gilt
die Datenbank nur, wenn pg_dump auch ohne Ablage scheitert und der Server antwortet, dann bleibt sie
als tcms_ungesichert_<Zeit> erhalten. Nachgebessert: Nach dem Tausch läuft der Migrationsschritt
noch einmal unter dem endgültigen Namen, damit der stehen bleibende Container tcms-migrate nicht auf
tcms_restore_neu zeigt. Als beschädigt gilt die Datenbank nur noch, wenn der Server davor und danach
auch schreiben kann (Schreibprobe mit einer temporären Tabelle); eine volle Server-Platte bricht den
Restore ohne Merker ab, und deploy, Sicherung und doctor verweisen zuerst auf den Speicherplatz.
Startet tcms-db nicht, nennt die Meldung den Weg zurück. Die Startsperre erfasst auch compose scale.

**Nachweis:**

- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_failed_restore_keeps_the_previous_database.
  Vorher rot: abgeschnittener Dump: bisheriger Stand verloren (keine statt 6 Eintraege, keine
  Migrationen); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_failed_migration_keeps_the_previous_database. Vorher rot: gescheiterter Migrationsschritt:
  bisheriger Stand verloren (2000 statt 6 Eintraege); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_failed_restore_into_an_empty_database_blocks_everything. Vorher rot: nach gescheitertem
  Restore: deploy startete das Tax-CMS auf einem unfertigen Stand (0 Eintraege); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_first_start_needs_the_absence_of_stamp_and_dumps. Vorher rot: leere Datenbank mit Beleg
  (stempel): deploy startete das Tax-CMS auf einem unfertigen Stand; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_deliberate_new_start_after_a_failed_restore. Vorher rot: Neubeginn ohne Entfernen des
  Merkers: deploy startete das Tax-CMS auf einem unfertigen Stand; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_damaged_database_does_not_prevent_the_restore. Vorher rot: Restore verweigert; expected
  output to contain: ./taxtronik tcms restore; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_unusable_backup_store_does_not_replace_a_healthy_database. Vorher rot: expected output to
  contain: Die bisherige TCMS-Datenbank ist unveraendert; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_missing_database_does_not_prevent_the_restore. Vorher rot: Restore verweigert; expected
  output to contain: ./taxtronik tcms restore; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_open_sessions_do_not_break_the_restore.
  Vorher rot: Restore bei offenen Sitzungen: rc 1, keine Eintraege; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_abort_at_every_step_is_safe_or_marked.
  Vorher rot: bestand, nach:CREATE DATABASE: Stand keine ohne Merker; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_signal_ends_the_restore_at_every_step.
  Vorher rot: INT, vor:docker stop: Exit 1 statt 130; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_hangup_after_the_api_start_keeps_new_entries. Vorher rot: expected output to contain:
  TCMS-Restore abgebrochen (SIGHUP); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_unhealthy_api_keeps_the_previous_database.
  Vorher rot: bisherige Datenbank nicht erhalten: tcms; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_unusable_dump_is_rejected_before_the_swap.
  Vorher rot: Dump ohne TCMS-Tabellen eingespielt; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_running_restore_excludes_restore_and_deploy. Vorher rot: zweiter Restore lief neben dem
  ersten; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_open_restore_blocks_every_tcms_start_and_backup. Vorher
  rot: open restore did not stop: configure_tcms_for_env; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_start_tcms_runs_migration_before_api_and_falls_back. Vorher
  rot: tcms-migrate started without an explicit database name; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_tcms_restore_restores_roles_then_data_then_migrates (an den
  neuen Ablauf angepasst). Vorher rot: restore failed; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_tcms_restore_provides_release_and_images_first. Vorher rot:
  release preparation failed (Funktion fehlte); nachher grün.
- `scripts/tests/tcms-compose.test.mjs`: verwaltet: nur tcms-migrate folgt der Datenbank eines
  Restores. Vorher rot: AssertionError: tcms-migrate blieb auf /tcms; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: assert_wiederhergestellt (alle Fälle mit gelungenem
  Restore). Vorher rot: tcms-migrate gehoert nicht zur eingesetzten Datenbank (MIGRATION in
  tcms_restore_neu); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_full_server_disk_is_not_a_damaged_database.
  Vorher rot: Server-Platte voll: Merker trotz unversehrtem Stand; danach rot: deploy nennt den
  Speicherplatz nicht; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_server_that_does_not_start_leaves_a_way_back. Vorher rot: expected output to contain:
  ./taxtronik compose --profile tcms up -d --no-deps tcms-api; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_open_restore_blocks_every_tcms_start_and_backup (um compose
  scale ergänzt). Vorher rot: open restore did not stop: compose --profile tcms scale tcms-api=1;
  nachher grün.

**Festlegung:** Der Merker steht nur, wenn es keinen gültigen Stand gibt; bei einem gesunden Bestand
bleibt der Betrieb nach einem Abbruch mit dem bisherigen Stand möglich. Die Sicherung darf neben
einem laufenden Restore den noch aktiven Stand sichern. Eigene Umsetzung statt gemeinsamer Hilfe mit
fibu, weil fibu.sh dafür hätte geändert werden müssen.

**Rest:** compose --profile tcms restart startet tcms-migrate zugleich mit tcms-db; der Schritt
endet dann mit Exit 2, tcms-api läuft gesund weiter, doctor meldet TCMS_MIGRATE bis zum nächsten
deploy. Das liegt an der Reihenfolge von docker compose restart und hängt nicht am Restore.

### Tcmsops 2: Z2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** cmd_tcms_backup brach bei gescheitertem Upload vor der Rotation ab und verlangte schon
vor dem Dump einen erreichbaren Bucket.

**Änderung:** Der lokale Dump entsteht vor jedem Zugriff auf den Bucket. Scheitert der Upload, prüft
der Lauf den Object Store, versucht es einmal erneut, rotiert und endet mit Fehler ohne Stempel.
Dumps, die noch nicht im Bucket sind, tragen die Beidatei <dump>.nur-lokal, werden vom nächsten
erfolgreichen Lauf nachgeladen und von doctor gezählt; der Dump des laufenden Laufs wird nie
rotiert. Nachgebessert: Rotiert wird auch nach gescheitertem Dump (volle Platte), damit der nächste
Lauf Platz hat; die neuesten TCMS_BACKUP_KEEP Dumps bleiben immer. Eine leere, fremde oder unlesbare
Datenbank endet weiter ohne Rotation.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`:
  test_scheduled_tcms_backup_rotates_only_its_directory_and_stamps. Vorher rot: no rotation after a
  failed upload: 6 dumps instead of 3; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_unreachable_bucket_keeps_local_dumps_and_catches_up. Vorher
  rot: FEHLER: S3-Preflight fehlgeschlagen (kein lokaler Dump); nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_rotation_never_removes_the_dump_of_this_run. Vorher rot:
  rotation removed the dump of the current run; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_scheduled_tcms_backup_rotates_only_its_directory_and_stamps
  (um gescheiterten Dump ergänzt). Vorher rot: erster failed dump: sechs statt drei Dumps; nachher
  grün.

**Festlegung:** run_backup behält den S3-Vorabtest vor dem Dump: ./taxtronik backup und das
Update-Pflichtbackup sollen laut scheitern, und der Worker sichert die Hauptdatenbank täglich
selbst. Der TCMS-Zeitplan ist dagegen die einzige tägliche Sicherung des Tax-CMS. Der angepasste
Zeitplantest hatte 'keine Rotation nach gescheitertem Upload' festgeschrieben. Die erste Fassung
rotierte ohne neuen Dump nicht. Auf einer durch Altbestand schon vollen Platte scheiterte dann jeder
weitere Lauf, obwohl die Aufbewahrung Platz freigeben könnte.

### Tcmsops 3: Z3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** configure_tcms_for_env erzeugte bei external ein neues Paar, sobald der private
Schlüssel fehlte oder ungültig war; eine fehlende Kennung fiel erst später mit ungenauer Meldung
auf.

**Änderung:** deploy und update brechen bei external ab, bevor sie etwas ändern, und nennen
fehlenden Wert und Weg. Ein neues Paar legen nur tcms setup external und das Initialsetup an;
ersetzt setup einen gültigen Schlüssel ohne Kennung, warnt es und nennt den öffentlichen Schlüssel,
der nicht mehr gilt. Im verwalteten Modus werden Schlüssel und Kennung auch bei gesetzter Liste
geprüft; doctor nennt je Modus den Weg.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_external_keys_change_only_with_an_explicit_setup. Vorher
  rot: falscher-privat: deploy changed the key material before refusing; ohne-kid: deploy accepted
  an incomplete key pair; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_managed_keys_are_never_replaced_silently. Vorher rot:
  ohne-kid: deploy accepted an unusable managed key pair; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_initial_setup_asks_for_the_tax_cms. Vorher rot: expected
  output to contain: =MCowBQYDK2VwAyEA (oeffentlicher Eintrag fehlte); nachher grün.

### Tcmsops2 1: V1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Wiederanlauf war eine Kette: Scheiterte tcms-api oder fibu-api, startete die
Konsole nicht. Darueber hinaus hob der Exit-Trap die Signalbehandlung auf: Ein zweites SIGHUP
(Kernel und Login-Shell), ein wiederholtes Strg-C oder SIGPIPE hinter `| tee` beendete den
Wiederanlauf.

**Änderung:** Erste Fassung (jeder Dienst fuer sich) bestaetigt. Nachgebessert: shield_exit_cleanup
in core.sh ignoriert HUP, INT und PIPE waehrend der Wiederherstellung und leitet Meldungen ohne
Terminal um; genutzt in full_backup_exit_cleanup und rollback_failure_recover. Beide Laeufe haben
jetzt auch einen HUP-Trap, damit erst der laufende Befehl endet.

**Nachweis:**

- `cmd_backup_full`: Probe mit echtem docker compose 5.7.1 und Stellvertreter-Containern, tcms-api
  ungesund: Lauf bis zum Ende und Abbruch beim Dump. Vorher rot auf dem Stand vor dem Paket: app,
  worker, n8n Exited; nachher grün: Konsole laeuft, Exit 1, tcms-api mit Befehl genannt.
- `cmd_backup_full`: Pseudo-Terminal: Verbindung getrennt (auch mit `| tee`), Strg-C einmal und
  zweimal. Vorher rot: Konsole blieb nach Trennung in mehreren Laeufen und nach zweitem Strg-C aus,
  dabei blieb Klartext-Staging liegen; nachher grün in allen Laeufen.
- `scripts/tests/ops-tcms.test.sh`:
  test_full_backup_restart_survives_repeated_signals_and_a_closed_terminal. Vorher rot: expected
  'anlauf-tcms' before 'start_apps'; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_failed_rollback_recovery_survives_repeated_signals. Vorher
  rot: HUP: recovery stopped after: apps; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_restart_after_full_backup_tries_every_service,
  test_full_backup_brings_the_console_back_without_a_healthy_extra_service,
  test_failed_rollback_recovers_each_extra_service_on_its_own. Vorher rot in den Gegenproben ohne
  Behebung (Kopie); nachher grün.

**Festlegung:** SIGTERM beendet den Wiederanlauf weiterhin.

### Tcmsops2 2: V2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** cmd_backup_full pruefte Merker und TCMS-Datenbank erst nach dem Stoppen der Dienste.

**Änderung:** Keine weitere Aenderung.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`:
  test_full_backup_refuses_an_unusable_tcms_state_before_stopping_anything (cmd_backup_full: Merker;
  Datenbank leer, fehlt, fremd, unlesbar; erster Start; abgeschaltet). Vorher zwei Gegenproben rot:
  full backup had effects before the refusal; compose stop trotz unbrauchbarer Datenbank; nachher
  grün.

### Tcmsops2 3: V3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** root_files kannte den Sicherungsstempel nicht. Zwei Luecken blieben nach der ersten
Fassung: ein Host ohne Stempel (Zeitplan aus, Bucket nie erreicht) und der Zustand einer
unterbrochenen Token- oder Schluesselrotation.

**Änderung:** Fehlt der Stempel am Host, entsteht er im Archiv aus dem enthaltenen TCMS-Dump.
`.taxtronik.tcms-rotation` kommt mit ins Archiv; ohne ihn lehnte rotate-token auf dem neuen Host ab.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_full_backup_carries_the_tcms_backup_stamp_to_a_new_host
  (neu: Fall nur-dump, bis zur Ablehnung des ersten Starts). Vorher rot: archive with a TCMS dump
  carries no stamp naming it; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_full_backup_keeps_env_and_the_state_of_running_rotations.
  Vorher rot: running token or actor key rotation missing in the full backup; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_full_backup_omits_the_tcms_stamp_of_a_proven_empty_dump.
  Vorher rot in der Gegenprobe ohne Pruefung des leeren Dumps; nachher grün.
- `rotate-token`: Probe: unterbrochene Token-Rotation, .env auf neuem Host, rotate-token mit und
  ohne Zustandsdatei. Vorher ohne Zustand: TCMS_SERVICE_TOKENS muss vor einer Rotation genau das
  aktuelle Token enthalten; nachher mit Zustand: Rotation abgeschlossen.

**Festlegung:** Am Quellhost entsteht kein Stempel; doctor meldet dort die fehlende Sicherung
weiter.

**Rest:** age ist im Test eine Attrappe, das Pruefabbild enthaelt kein age.

### Tcmsops2 4: V4

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** tcms restore startete Container mit pull_policy never ohne vorheriges Bereitstellen der
Images.

**Änderung:** Keine weitere Aenderung.

**Nachweis:**

- `cmd_tcms_restore`: cmd_tcms_restore mit echtem docker pull aus eigener lokaler Registry
  (registry:2), mit und ohne .taxtronik.state; Registry nicht erreichbar. Vorher kein Vorher-Lauf;
  nachher grün: beide Images per Digest geholt; ohne Registry Abbruch vor jeder Aenderung.
- `scripts/tests/ops-tcms.test.sh`:
  test_tcms_restore_on_a_new_host_pulls_images_or_stops_before_any_change. Vorher rot in der
  Gegenprobe ohne tcms_restore_release_bereitstellen; nachher grün.

**Rest:** Pull aus der produktiven Registry lief nicht.

### Tcmsops2 5: V5

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Liste wurde von Hand gepflegt. In der Checkliste stand
`docker compose up -d postgres …`, das im Checkout mangels Compose-Datei scheitert, und `pnpm dev`
als Start der Produktion.

**Änderung:** Liste, Schritt 3.7 und Checkliste 8 um die Rotationsdatei ergaenzt, Absatz zum
fehlenden Stempel angepasst. Checkliste nennt jetzt `./taxtronik --infra up -d --wait …` und
`./taxtronik deploy`. Ein Test vergleicht die Liste mit root_files.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_recovery_runbook_lists_every_root_file_of_the_full_backup.
  Vorher rot in der Gegenprobe, wenn .taxtronik.tcms-rotation, .taxtronik.state oder .env in der
  Liste fehlt; nachher grün.
- `docs/operations/disaster-recovery.md`: Gerenderte Basis-Compose-Datei: Projekt compose,
  compose_seaweed_data und compose_redis_data; die vier Infra-Dienste mit Healthcheck;
  `docker compose up` im Checkout-Wurzelverzeichnis. Vorher no configuration file provided; nachher
  Namen und Dienste stimmen.

**Rest:** Der CI-Job restore lief nicht.

### Tcmsops2 6: V6

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** compose restart beachtet depends_on nur mit restart: true. doctor nannte zu Exit 2
immer eine nicht erreichbare Datenbank; Exit 2 deckt aber jeden Fehler der Rollenvorbereitung ab.

**Änderung:** Reihenfolge bestaetigt. doctor sagt jetzt
`nichts migriert, meist war tcms-db nach einem Neustart noch nicht erreichbar` und verweist sonst
auf das Protokoll; Tabelle in tcms-betrieb.md angepasst.

**Nachweis:**

- `infra/compose/docker-compose.tcms.yml`: Echtes compose --profile tcms restart mit PostgreSQL 18,
  tcms-migrate und tcms-api. Vorher rot ohne restart: true: Exited (2), Connection refused; nachher
  grün: Exited (0), tcms-api gesund.
- `tcms-migrate`: tcms-migrate mit falschem Superuser-Passwort bei gesunder Datenbank. Vorher Exit
  2, die alte doctor-Meldung waere falsch gewesen; nachher neue Meldung passt.
- `scripts/tests/ops-tcms.test.sh`:
  test_doctor_names_the_next_step_for_the_tcms_migration_container. Vorher rot: neue Formulierung
  fehlte; nachher grün.
- `scripts/tests/tcms-compose.test.mjs`: restart: true entfernt. Vorher rot in der Gegenprobe;
  nachher grün.

**Rest:** Compose vor 2.17 nicht geprueft.

### Infra 1: Zusatz 1

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** start_apps nutzt --no-deps; damit wirkt depends_on von n8n nicht. n8n-runner startete
weder bei Erstinstallation noch bei Updates, Code-Knoten blieben hängen.

**Änderung:** start_apps nennt n8n-runner ausdrücklich, sofern die Compose-Datei des Stands ihn
kennt (ältere Rollback-Ziele kennen ihn nicht). Kommentar und Anleitung berichtigt.

**Nachweis:**

- Kleine Compose-Datei mit depends_on: up --force-recreate --no-deps n8n. Vorher nur n8n startet;
  nachher .
- `scripts/tests/ops-lib.test.sh`: application start includes the n8n task runner if the checkout
  defines it; managed Traefik is pulled and activated with the application. Vorher rot; nachher
  grün.

**Rest:** Kein vollständiger Installationslauf mit gebauten Images.

### Infra 2: Zusatz 2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** deploy und update rufen doctor nur als Konfigurationsprüfung vor dem Containerwechsel
auf; DATENNETZ entfällt dort.

**Änderung:** deploy und update melden nach erfolgreicher Aktivierung, was noch im Netz taxtronik
hängt, als Warnung mit passender Abhilfe. doctor nutzt dieselbe Ermittlung. Für eric-bridge war der
Hinweis `up -d` falsch, weil der Dienst an einem Profil hängt.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: deploy and update report foreign containers next to object store
  and Redis. Vorher rot; nachher grün.
- `scripts/tests/ops-lib.test.sh`: doctor names containers that share a network with object store
  and Redis (eric-bridge). Vorher rot; nachher grün.

**Festlegung:** Warnung statt Abbruch: Der Betrieb läuft, und ein eigener Proxy lässt sich danach
umhängen.

**Rest:** eric-bridge wird weiterhin nicht automatisch neu erstellt; die Ausgabe nennt den Befehl.

### Infra 3: Zusatz 3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formulare erwarteten bei jeder Ablehnung JSON der App. Der Proxy antwortet ohne
JSON; bei der Begrenzung der App erschien der Code rate_limited.

**Änderung:** Gemeinsamer Helfer uploadErrorMessage: bei 429 und bei 503 ohne JSON (nginx-Vorgabe)
bittet die Meldung um einen neuen Versuch, sonst gilt die Begründung der App. Genutzt von allen vier
Wegen über die Dokument-Routen.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx`: 429,
  Eingaben bleiben, zweiter Versuch geht durch. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/[id]/__tests__/new-version-form.test.tsx`: 429, 409
  mit Begründung, Erfolg. Vorher rot; nachher grün.
- `apps/web/src/components/__tests__/use-document-commit.test.ts`: 429. Vorher rot; nachher grün.
- `apps/web/src/components/document-explorer/__tests__/browser-view-parts.test.tsx`: Datei-Drop mit 429. Vorher rot; nachher grün.
- `apps/web/src/lib/__tests__/upload-error.test.ts`: 8 Fälle. Vorher neu; nachher grün.

Regeln: `TENANT-DISPLAY-NAME-001`, `DOC-UPLOAD-JOURNAL-001`, `DOC-VERSION-IMMUTABILITY-001`.

**Festlegung:** 504 zählt nicht dazu, weil der Upload dann schon gespeichert sein kann.

**Rest:** Uploads über Server-Actions erhalten den Status 429 von Next nicht; dort erscheint die
Meldung aus callAction oder die des jeweiligen Formulars.

### Infra 4: Zusatz 4

Behoben, Gegenprüfung ohne Mangel.

**Änderung:** Keine Änderung nötig: semver@6.3.1 steht weder in pnpm-workspace.yaml noch im
Lockfile.

**Nachweis:**

- Linux: pnpm guard:supply-chain: . Vorher ; nachher OK.
- Linux: pnpm guard:selbsttest: . Vorher ; nachher 29/29 grün.

### Nachlese 1: R1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Tageslauf suchte Fristen, die genau in 14, 7 oder 1 Tagen enden.

**Änderung:** Eine Stufe ist fällig, sobald ihr Tag erreicht ist und sie noch nicht gemeldet wurde.
Nach einem Ausfall meldet der Lauf nur die engste erreichte Stufe, nach Fristablauf keine mehr. Gilt
für Einspruch und Klage.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: „ausgefallener Lauf“, vier
  Fälle gegen PostgreSQL als App-Rolle. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 4 von 8 ohne Stufen, 4 von 8 ohne Wiedererkennung; nachher grün: 8 von 8.
- `apps/worker/src/jobs/__tests__/reminders-daily.test.ts`: ganze Datei. Vorher ; nachher grün: 22.

Regeln: `TAX-NOTICE-APPEAL-001`, `TAX-CONTROL-STATUS-001`.

### Nachlese 2: R2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Aktion legte die Anforderung an, ohne den gemeinsamen Mailweg aufzurufen.

**Änderung:** Neuer Baustein enqueueRequestOpenedMailTx für Workflow, Akte und Bescheid-Rückfrage.
Die Mail wird in derselben Transaktion eingereiht, höchstens eine je Rückfrage.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/interactions/__tests__/bescheid-rueckfrage-db.test.ts`:
  Bescheid-Rückfrage mit genau einer Mail; Wiederholung ohne zweite. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): expected [] to match object; nachher grün: 3 von 3.

Regeln: `TAX-NOTICE-DECISION-001`, `MAIL-OUTBOX-001`.

**Festlegung:** Ausweisanforderung ohne Mail: Der Text nennt Person, Dokumentart und Ablaufdatum.

### Nachlese 3: R3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** „Gelesen“ setzte read_at am gemeinsamen Hinweis und nahm ihn damit allen.

**Änderung:** Kanzleiweite Hinweise werden je Person als gelesen geführt (Tabelle notification_read
mit RLS). Neue Anlässe zeigen den Hinweis wieder allen. Die Versandwarnung schließt sich für alle
erst, wenn eine spätere Mail zum Vorgang angenommen oder verworfen ist und kein Auftrag mehr
gescheitert ist. Nachbesserung: falsche Aussage im Changelog-Text, überzählige Leerzeile in
mail-outbox.ts.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/broadcast-read-db.test.ts`: 6 Fälle als App-Rolle:
  eigene Markierung, andere Personen, neuer Anlass. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 3 von 6, wenn Lesen für alle schließt; nachher grün: 6 von 6.
- `apps/worker/src/jobs/__tests__/mail-outbox-db.test.ts`: schließt den Kanzlei-Hinweis, sobald kein
  Auftrag zum Vorgang mehr gescheitert ist. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): je 1 von 8, wenn er nie schließt oder trotz offenem Fehler schließt; nachher
  grün: 8 von 8.
- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: ganze Datei.
  Vorher ; nachher grün: 8.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`, `MAIL-OUTBOX-001`.

**Festlegung:** Die UPDATE-Policy für Personal bleibt (Expand/Contract): Die alte Web-Fassung setzt
während des Rollouts weiter read_at.

**Rest:** Endet ein erneuter Versand ohne Empfänger, bleibt der Hinweis offen; jede Person kann ihn
für sich lesen. Vor der Umstellung gesetzte read_at bleiben für alle gelesen. Die im ersten Ergebnis
genannten 140 ms je Zählung wurden nicht nachgemessen.

### Nachlese 4: R4

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Lauf nahm immer die 500 ältesten fälligen Instanzen; scheiterten sie dauerhaft, kam
keine andere an die Reihe.

**Änderung:** Alle fälligen Instanzen werden einmal gelesen; bei mehr als 500 entscheidet das Los
über die Reihenfolge. Instanzen mit abgeschaltetem Modul zählen nicht gegen die Grenze.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/workflow-auto-resume.test.ts`: 500 dauerhaft scheiternde
  Instanzen; Kanzlei mit abgeschaltetem Modul. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): je 1 von 10 bei fester Reihenfolge und bei mitgezähltem Modul; nachher
  grün: 10 von 10.
- `apps/worker/src/jobs/__tests__/workflow-auto-resume-db.test.ts`: 2 Fälle gegen PostgreSQL. Vorher
  ; nachher grün: 2.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### Nachlese 5: R5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Node 24.15.0 (libuv 1.51.0) bricht unter Windows beim Aufbau vieler TCP-Verbindungen in
uv_tcp_connect nativ ab (0xC0000409), ohne Meldung. Nachgewiesen mit zwei gleichen Aufrufstapeln und
reinem pg ohne Prisma: 9 von 24 Prozessen; Node mit libuv 1.52.1: 0 von 24. Kein Speicher-,
Kindprozess- oder Prisma-Fehler.

**Änderung:** Die Suite nutzt eine statt vieler Verbindungen und räumt eigene Reste älter als eine
Stunde auf. Alle DB-Konfigurationen warnen bei betroffener Node-Fassung unter Windows; das
Testkonzept nennt die Ursache.

**Nachweis:**

- `packages/db/src/__tests__/restore-security-altstand.test.ts`: ganze Datei, achtmal unter Windows
  mit Node 24.15.0, dreimal unter Linux mit Node 24.24.0. Vorher Ursache nachgestellt: reiner
  pg-Verbindungsaufbau mit Node 24.15.0 bricht in 9 von 48 Prozessen ab (je 1500 Verbindungen);
  nachher grün: 11 von 11, keine neue Restdatenbank.
- `scripts/tests/db-suites-ci.test.mjs`: Warnung nur für Windows mit libuv 1.51. Vorher ; nachher
  grün: 8.

**Rest:** Der Absturz selbst liegt in der lokalen Node-Fassung. Bis 24.24.0 installiert ist, können
große DB-Läufe unter Windows weiter abbrechen. Zwei gleichzeitige Läufe derselben Suite auf einem
Server stören sich beim Anlegen der Rollen (tuple concurrently updated); die Konfiguration
serialisiert sie.

### Nachlese 6: Z-e1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Logout-Route las das Token ohne Widerrufsprüfung.

**Änderung:** Im Paket anmeldung behoben und gegengeprüft (Zusatz e1); hier nichts geändert.

**Nachweis:**

- `apps/web/src/server/auth/__tests__/logout-revoked-session.test.ts`: widerrufene Sitzung widerruft
  nichts. Vorher im Paket anmeldung belegt; nachher grün: 13.
- `apps/web/src/app/api/staff/force-logout/route.test.ts`: ganze Datei. Vorher ; nachher grün.

### Nachlese 7: Z-e2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Ein erschöpftes Passwortkontingent antwortete ohne Hashvergleich.

**Änderung:** Im Paket anmeldung behoben und gegengeprüft (Zusatz e2); hier nichts geändert.

**Nachweis:**

- `apps/web/src/server/auth/__tests__`: ganze Suite samt staff-login-enumeration. Vorher im Paket
  anmeldung belegt; nachher grün: 651, 6 Redis-Fälle übersprungen.

### Nachlese 8: A1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Prüfprogramme weisen eine XRechnung ohne Rechnungs-E-Mail (BT-49) oder ohne USt-IdNr.
der Kanzlei (BR-CO-26) ab; vor dem Versand stand dazu nichts.

**Änderung:** Die Rechnungsdetailseite nennt fehlende Angaben am Entwurf mit dem Ort der Pflege. Der
Versand bleibt möglich.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx`: nennt am Entwurf
  Angaben, ohne die ein Prüfprogramm die E-Rechnung abweist. Vorher rot in der Gegenprobe (Korrektur
  in eigener Kopie zurückgenommen): Hinweis fehlt; nachher grün: 16 von 16.

Regeln: `INV-ARCHIVE-EINVOICE-001`.

**Festlegung:** Hinweis statt Sperre, weil eine Sperre den Versand bestehender Mandate anhielte;
Prüffrage in der Regel.

**Rest:** Leitweg-ID fehlt weiter in den Stammdaten (Entscheidung). KoSIT lief dafür nicht; der
CI-Job XRechnung-Konformität prüft die Beispieldateien.

### Nachlese 9: A2

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Reine Rechenlast mit dem allgemeinen Zeitlimit von 20 s; auf dem ausgelasteten Runner
26 s.

**Änderung:** Eigenes Zeitlimit von 90 s für den Fall mit 150 Zufallsbelegungen.

**Nachweis:**

- `apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts`: 150 Zufallsbelegungen mit
  --testTimeout=500. Vorher ; nachher grün: 3 von 3, das eigene Zeitlimit greift.

### Nachlese 10: A3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Karte belegte den Hebesatz mit 400 % vor und nannte Beträge, obwohl
BWA-TAX-ESTIMATE-001 eine Eingabe verlangt.

**Änderung:** Keine Vorbelegung; ohne Hebesatz keine Beträge. Anwenderdoku, Regelnachweis und
Browserfall angepasst.

**Nachweis:**

- `apps/web/src/components/bwa/__tests__/tax-hebesatz.test.tsx`: nennt ohne eingegebenen Hebesatz
  keine Beträge. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): expected
  '400' to be ''; nachher grün.
- `apps/e2e/tests/21-bwa-basis-state.spec.ts`: ganze Datei in Chromium. Vorher ; nachher grün: 12
  von 12.

Regeln: `BWA-TAX-ESTIMATE-001`.

**Festlegung:** Zugunsten der Regel; der Konflikt steht unter konflikte.

### Nachlese 11: A4

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zielauswahl des Verbindungstests und Betriebsalarm waren nur mit Attrappen geprüft.

**Änderung:** Kein Fehler im Verhalten; ein Fall gegen PostgreSQL deckt Route, Testmodus,
Abonnement, Verbindung, Routing und n8n Cloud ab.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/n8n-connection-probe-db.test.ts`: wählt nur aktive Routen selbst
  betriebener Verbindungen, ebenso der Betriebsalarm. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 2 von 3 ohne Filter testMode; nachher grün: 3 von 3.

### Nachlese 12: A5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Vendor-Guard verglich Bytes; Windows-Checkouts haben CRLF. Dadurch war pnpm lint
unter Windows immer rot.

**Änderung:** Vergleich mit dem Inhalt, den Git führt (CRLF wie LF); jede andere Änderung meldet der
Guard weiter. Gilt für tcms-contract, tcms-domain und fibu-contract.

**Nachweis:**

- `scripts/tests/check-tcms-contract-vendor.test.mjs`: besteht auch mit CRLF im Checkout, meldet
  dann aber weiter jede Änderung. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 1 von 21; nachher grün: 21.
- `scripts/tests/check-fibu-contract-vendor.test.mjs`: ganze Datei. Vorher ; nachher grün: 10.
- `scripts/tests/check-taxone-vendor.test.mjs`: ganze Datei. Vorher ; nachher grün: 8.

### Nachlese 13: BERICHTE

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Fünf offene Punkte in Berichten ohne Kästchen fehlten; zwei weitere waren teilweise
lösbar.

**Änderung:** Alle 339 offenen Kästchen sind erfasst (per Skript abgeglichen), dazu offene Punkte
aus Berichten ohne Kästchen, davon fünf neu. Die Regressionstests der als behoben geführten Punkte
aus dem Codesweep liefen erneut. Der Image-Scan nennt bei HTTP 403 die Zählerstände der GitHub-API.
Stand: 147 erledigt oder überholt, 11 hier behoben, 204 offen.

**Nachweis:**

- `scripts/tests/service-image-security.test.mjs`: eine abgelehnte Herstellerabfrage nennt den Stand
  des Anfragelimits, eine gelungene liefert nur den Inhalt. Vorher rot in der Gegenprobe: nur
  „returned error: 403“; nachher grün: 17, auch unter Linux mit curl 7.88.

Regeln: `ASSURANCE-RELEASE-EVIDENCE-001`.

**Rest:** Die offenen Punkte brauchen Betrieb, Forgejo-Lauf, Entscheidung, Berufsträger oder gehören
der fibu-Sitzung; je Punkt steht der Grund in fruehere_berichte. 32 feste Wartezeiten in
07-compliance.spec.ts bleiben, weil ihr Entfernen nur ein voller E2E-Lauf belegt.

### Nachlese2 1: S1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Rückgabe und Datenbanktrigger verlangten für jede Datei eine Objektversion; der Bucket
`general` (Schutzstufe Ohne) ist nicht versioniert und vergibt keine.

**Änderung:** Keine Produktänderung nötig. Der bisher fehlende durchgehende Ablauf über die echten
Actions und Routen ist als DB-Test ergänzt.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/rueckgabe-mit-datei-db.test.ts`: hochladen, einreichen,
  zurückgeben, ersetzen, erneut einreichen, zweite Rückgabe, Abruf beider Fassungen in Kanzlei und
  Portal. Vorher rot mit der alten Triggerfunktion (eigene DB) und mit dem alten Codeprüfer (Kopie);
  nachher grün.
- `apps/web/src/server/workflows/__tests__/year-end-db.test.ts`: Rückgabe einer Einreichung mit
  Datei (ohne Objektversion). Vorher rot mit der alten Triggerfunktion; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts`: vernichtet
  auch eine ältere Fassung im nicht versionierten Bucket. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/app/api/portal/interactions/[id]/document/__tests__/route.test.ts`: Objektversion
  null, ungeschützt: 200. Vorher rot in der Kopie; nachher grün.

Regeln: `YEAR-END-CAMPAIGN-001`, `TAX-NOTICE-DECISION-001`, `DOC-VERSION-IMMUTABILITY-001`,
`GWG-RETENTION-DESTRUCTION-001`.

### Nachlese2 2: S2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formulare schickten den geladenen Stand nicht mit; wer zuletzt speicherte,
überschrieb zwischenzeitliche Änderungen anderer ohne Hinweis.

**Änderung:** Drei fehlende Formulare ergänzt: Tax-CMS-Würdigung, automatisches Speichern der
Subsumtions-Formatierung und Portal-Formular zweier Kontakte. Der Sammeltest aller Kanzleiformulare
hält jetzt die Sperre der anderen Person offen und belegt so Vergleich und Sperre.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/reformat-db.test.ts`: fremde Formatierung bleibt, zwei
  gleichzeitige Formatierungen, eigener Stand läuft weiter. Vorher rot: 3 von 3; nachher grün.
- `apps/web/src/app/portal/(protected)/forms/__tests__/entwurf-veraltet-db.test.tsx`: Entwurf und
  Absenden überschreiben die Angaben des anderen Kontakts nicht. Vorher rot: 2 von 3; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/actions.test.ts`:
  überschreibt keine inzwischen geänderten Würdigungsangaben. Vorher rot in der Kopie ohne
  Vergleich; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx`:
  Würdigungsangaben: sendet den angezeigten Stand, auch nach neu geladenen Werten. Vorher rot in der
  Kopie ohne key; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx`:
  wiederholt ein Speichern nach fremder Änderung nicht und bittet um Neuladen. Vorher rot in der
  Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/veraltete-formulare-db.test.tsx`: 18 Formulare,
  während die andere Person noch speichert (überlappende Transaktionen). Vorher rot in der Kopie: 16
  von 18 ohne Sperre, 17 von 18 ohne Vergleich; nachher grün.

Regeln: `BWA-PROJECTION-001`, `FORM-SCHEMA-SNAPSHOT-001`, `KNOWLEDGE-CONTEXT-001`,
`RISK-AI-SUGGESTION-001`, `TAX-DEADLINE-AUTOREQUEST-001`, `TCMS-DIENST-001`.

**Festlegung:** Gleicher Inhalt gilt bei Portal-Formular und Formatierung nicht als Konflikt, damit
eine Wiederholung nach verlorener Antwort durchgeht.

**Rest:** Tax-CMS: Bei Beschreibung, Kontaktrollen und Würdigung bleibt zwischen Lesen und Speichern
ein kurzes Zeitfenster, weil der Vertrag dort keinen gesehenen Stand kennt.

### Nachlese2 3: S3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Downloadwege fingen Fehler des Objektspeichers nicht ab; Next antwortete mit 500
ohne Hinweis, ob ein neuer Versuch hilft.

**Änderung:** Vorschau antwortet wie der Download (503 bzw. 502 mit Meldung). DSGVO-Auskunft,
Textübernahme, Annahme von Anlagen, Postfach-Übernahme und Umklassifizierung melden die Störung
verständlich.

**Nachweis:**

- `apps/web/src/server/documents/__tests__/delivery.test.ts`: R-05: Download und Vorschau behalten
  Header und Fehlerantwort. Vorher rot: Vorschau 502 ohne Meldung; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/export-download.test.ts`: auditiert nichts, wenn der Speicher
  gestört ist. Vorher rot: technische Meldung; nachher grün.
- `apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts`: DSGVO-Auskunft: 503 mit
  Meldung. Vorher neu, kein eigener Rotlauf der Route; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/import-client-doc.test.ts`:
  meldet einen gestörten Speicher verständlich. Vorher rot: „Unerwarteter Fehler“; nachher grün.
- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: verspricht keine Fortsetzung,
  wenn noch nichts begonnen wurde. Vorher rot: „Unerwarteter Fehler“; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/import-db.test.ts`: gestörter Speicher;
  unterbrochene Übernahme wird fortgesetzt. Vorher rot: zweimal „Unerwarteter Fehler“; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts`: bricht bei gestörtem
  Speicher vor Scan, Journal und Object-Write ab. Vorher rot in der Kopie; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

### Nachlese2 4: S4

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Eingabeprüfung der Durchführung meldete „Unzulässige Zeichen“ oder einen unlesbaren
Betrag ohne Feld und ohne Zuordnung.

**Änderung:** Keine Änderung nötig; Kanzlei- und Portal-Action nutzen dieselbe Feldlogik.

**Nachweis:**

- `apps/web/src/components/tcms/durchfuehrung/__tests__/feldmeldungen.test.tsx`: Kanzlei und Portal
  nennen und markieren das Feld. Vorher rot in der Kopie ohne Feldnamen (7 Fälle in 3 Dateien);
  nachher grün.

Regeln: `TCMS-DIENST-001`.

### Nachlese2 5: S5

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Seite und Bearbeitung lasen `kb_attachment.mime_type`, den Typ der ersten Fassung;
ausgeliefert wird die neueste.

**Änderung:** Keine Änderung nötig; Artikelseite und Editor am echten Einstieg geprüft.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: richtet Symbol und
  Einfügen eines Anhangs nach der neuesten Fassung. Vorher rot in der Kopie mit dem Typ des
  Dokuments; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

### Nachlese2 6: S6

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Geprüft wurde, ob das vorige Image (743580e6) gegen die Datenbank mit allen neuen
Migrationen läuft. Eine echte Unverträglichkeit: Die neue Zuordnung am Rechnungstyp ließ
`email_template_slug` stehen, das alte Image hätte nach einem Rückfall eine abgewählte Vorlage
verwendet.

**Änderung:** Keine Änderung nötig. Die acht roten Fälle sind dieselben, die der Umsetzer nennt;
jeder ist eine gelockerte Prüfung, eine zusätzliche Policy oder die wörtliche Suche, der zweite Fall
des Tagesabschlusses nur Folge des ersten.

**Nachweis:**

- Suiten von 743580e6 (eigener Export, eigener Prisma-Client) gegen eine eigene, vollständig
  migrierte Datenbank: Web, Worker, Mail, Evidence und packages/db. Vorher gegen die alte Datenbank
  nicht selbst gefahren; nachher Web 1 rot, db 7 rot, Worker, Mail und Evidence grün; tickets-db
  gesondert in passend benannter DB grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: hält den alten
  Slug-Verweis nur, solange die Zuordnung unverändert ist. Vorher rot in der Kopie; nachher grün.

**Rest:** Rote Fälle des alten Stands, alle unschädlich: deadline-daily-review (2; 111000 erlaubt
Snapshot-Version 2), document-title-search-candidates (Policy-Abgleich; 119000), payroll-intake (1;
115001 verlangt die Prüfung nicht mehr verdeckt), wörtliche Suchbegriffe (125000: title-search-db,
document-title-search-candidates, portal-inbox-contact- und -staff-search-candidates). Folge eines
Rückfalls: gelesene kanzleiweite Hinweise erscheinen wieder als ungelesen (127000).

### Nachlese2 7: S7

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Weder die Transaktionsgrenze noch `lock_timeout`: Der ursprüngliche Lauf brach mit
57014 (Abfragegrenze 20 s) im einen INSERT der 200 Freigaben ab. Zwei Zeilentrigger prüften jede
Zeile einzeln gegen document und document_version unter RLS. Kennt der Planer die Tabellengröße
nicht, läuft jede Prüfung über den ganzen Bestand, teils quadratisch.

**Änderung:** Keine Änderung nötig. Bedingungen, Reihenfolge und Meldungen der neuen
Anweisungstrigger entsprechen den alten; der Abschluss derselben Übergabe wartet weiterhin.

**Nachweis:**

- `packages/db/src/__tests__/mandate-handover-checks.test.ts`: liest den Dokumentbestand für 200
  Fassungen nicht je Fassung erneut. Vorher rot mit den alten Triggern in eigener DB: Abbruch nach
  30 s; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  begrenzt nur die Auswahl auf 200 Fassungen und sagt das. Vorher kein eigener Rotlauf; nachher
  grün, dreimal neben den DB-Suiten des alten Stands, je rund 0,6 s.

Regeln: `CLIENT-OFFBOARDING-001`.

### Nachlese2 8: S8

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** (a) anonymize.test.ts trug realistische Namen, der Guard war rot; eine neue, noch nicht
versionierte Testdatei wäre es in der CI ebenfalls gewesen. (b) listExtractableDocuments hatte
keinen Test zum Typ der neuesten Fassung. (d) Die Übersicht offener Zuständigkeiten las sich als
vollständig, obwohl das Tax-CMS fehlt.

**Änderung:** Keine Änderung nötig.

**Nachweis:**

- `scripts/check-demo-namen.mjs`: ganzer Stand samt neuer Dateien im Container. Vorher
  Regressionslauf; nachher grün.
- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: bietet der Subsumtion Dokumente
  nach dem Typ der neuesten Fassung an. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/offene-vorgaenge-db.test.tsx`: sagt bei
  aktivem Tax-CMS, dass dessen Zuständigkeiten fehlen. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/row-forms-ablehnung.test.tsx`: Rückfrage
  beim Deaktivieren nennt das Tax-CMS. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/__tests__/server-action-style.test.ts`: Baseline. Vorher Regressionslauf; nachher
  grün.

Regeln: `RISK-EXTERNAL-ANONYMIZATION-001`, `DOC-VERSION-IMMUTABILITY-001`, `TCMS-DIENST-001`.

**Rest:** (d) Die Zuständigkeiten selbst erscheinen erst, wenn der Dienst eine Abfrage je Person
anbietet.

### Redundanz 1: redundanz-Z1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Drei Einträge ohne Import: @tiptap/markdown und xmlbuilder2 in apps/web/package.json,
@eslint/eslintrc in package.json. Selbst bestätigt.

**Änderung:** `@tiptap/markdown` und `xmlbuilder2` aus der Web-App sowie `@eslint/eslintrc` aus dem
Wurzelpaket entfernt; die Lockfile verliert dadurch 103 Zeilen und ändert keine Version.

**Nachweis:**

- `scripts/check-pnpm-supply-chain.sh`: Lieferkettenprüfung und frische Linux-Installation mit
  leerem Store. Vorher nicht anwendbar; nachher grün.

### Redundanz 2: redundanz-Z2

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die gemeinsame Kalendertagprüfung isCalendarDay war weiter als ihre Vorgänger: Ein
Formularfeld ohne Datumsgrenze nahm 0026-01-01 an.

**Änderung:** Jahre unter 1000 sind wieder ungültig. Lohn-Upload und Vollmachts-PDF mit dem alten
Stand verglichen: gleiche Grenzen und Meldungen.

**Nachweis:**

- `apps/web/src/server/forms/__tests__/validate-answers.test.ts`: 0026-01-01, 0000-01-01, 2026-02-30
  ohne Datumsgrenze. Vorher rot; nachher grün.
- `apps/web/src/lib/__tests__/fmt.test.ts`: unvollständig getippte Jahre. Vorher rot; nachher grün.
- apps/web/src/server/payroll/**tests**/upload-form.test.ts und poa-pdf-lesen.test.ts: ohne Datei,
  fremder Verweis, falscher Typ. Vorher Gegenproben rot; nachher grün.

Regeln: `YEAR-END-CAMPAIGN-001`, `FORM-SCHEMA-SNAPSHOT-001`, `PAYROLL-INTAKE-001`,
`POA-SIGNING-CONFIRMATION-001`.

### Redundanz 3: redundanz-Z3

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Spalten und Enum-Wert aus frühen Entwürfen wurden nie angebunden.

**Änderung:** Mit eigenem Skript alle Felder und Enum-Werte gegen den Produktcode geprüft: genau
amountDue, appealReason und VERTRETER ohne Verwendung, dazu drei von der Datenbank gesetzte
Zeitstempel. Die Kommentare stimmen.

**Nachweis:**

- eigene Schemaanalyse: Felder und Enum-Werte ohne Verwendung. Vorher nicht anwendbar; nachher grün.
- `packages/db/src/__tests__/owner-role-privileges.test.ts`: Rollenrechte. Vorher gruen; nachher
  grün.

**Festlegung:** Expand/Contract: nur kennzeichnen.

### Redundanz 4: redundanz-Z4

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** ZIP-Exporte schrieben die Ortszeit des Servers in die Einträge. Im Container (UTC)
fehlten ein bis zwei Stunden, am späten Abend stimmte das Datum nicht. Der Guard sah nur
Formatierer, keine getHours-Aufrufe, und prüfte nicht alle Pakete.

**Änderung:** Einträge tragen Berliner Zeit; Zeitpunkte außerhalb 1980 bis 2099 werden auf beiden
Wegen begrenzt (buildZip brach dort ab). Der Guard prüft alle eigenen Pakete und Stundenzugriffe in
Serverzeit. Dateigrößen erscheinen in deutscher Schreibweise.

**Nachweis:**

- `apps/web/src/server/export/__tests__/zip-stream.test.ts`: Server in UTC und New York, Tages- und
  Jahreswechsel, 1975, 2150; gepuffert und gestreamt. Vorher rot: 5 Fälle; nachher grün.
- `apps/web/src/__tests__/datumsausgabe-kanzleizeit.test.ts`: alle Pakete, getHours. Vorher
  erweitert; nachher grün.
- `packages/tax/src/__tests__/engine.test.ts`: formatBerlinDate um 22:30 UTC. Vorher Gegenprobe rot;
  nachher grün.
- `apps/web/src/server/reminders/__tests__/service.test.ts`: Fälligkeit bei Zuweisung und
  Folgestufe. Vorher Gegenproben rot; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.
