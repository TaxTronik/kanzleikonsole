# Behebung der Befunde vom 21. Dezember 2026

Stand: 23. Dezember 2026, auf Basis von `743580e6`. Je Befund aus dem
[Bericht](../2026-12-21-vollpruefung.md) stehen hier Ursache, Änderung, ausgeführte Tests und
verbliebene Reste. Jede Behebung hat eine zweite, unabhängige Prüfung durchlaufen; wo sie mehr als
eine Bestätigung ergab, steht es unter „Gegenprüfung“. „Vorher“ meint den Stand vor der jeweiligen
Behebung, meist durch Ausbauen der Behebung in einer Kopie nachgestellt; „nicht gemessen“ heißt,
dass dieser Lauf fehlt. `%s` und `%i` stehen in Testnamen für den eingesetzten Fall. Festlegungen zu
offenen Fragen sind vorläufig und von niemandem fachlich freigegeben.

## Befunde des Berichts

### H1

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Portalseite und Kalenderabo filterten Termine nur nach Mandant, Status und Zeit, nicht
nach Art; die Portalseite gab zusätzlich das interne Notizfeld aus.

**Änderung:** Eine gemeinsame Bedingung (lib/appointment-visibility.ts) lässt für Mandanten nur
Termine zu, die weder intern noch privat sind. Die Portalseite lädt und zeigt das Notizfeld nicht
mehr, das Kalenderabo auch nicht. Das Kanzleiformular nennt, was der Mandant sieht.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/appointments/__tests__/page.test.tsx` und
  `apps/web/src/app/api/portal/ical/[token]/__tests__/route.test.ts`: jede Terminart und Notiz auf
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
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: bleibt nach der Rückgabe
  der Kanzlei vorbehalten; das Portal bietet ihn nicht mehr an. Vorher rot: gleiche
  Meldung; nachher grün.
- `apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx`: bietet den
  Arbeitnehmerlink nur vor der ersten Speicherung der Person an. Vorher Gegenprobe ohne
  Bedingung rot: expected <button> to be null; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Arbeitgeberportal bietet nach der ersten Speicherung keinen Link mehr an, auch nicht nach der
  Rückgabe. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (payroll-flow-db, payroll-part-guards); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

**Festlegung:** Ab gespeicherten Angaben oder Anlagen nur noch die Kanzlei, zusätzlich
Datenbankschutz und Audit.

**Rest:** Links, die vor dem Update schon eingelöst wurden, gelten bis zum Ende ihrer Sitzung weiter
(höchstens acht Stunden). Offene Links zu Vorgängen mit gespeicherten Angaben widerruft die
Migration.

### H3

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Alle Dienste hingen im Netz default. Master, Filer und Volume-Server von SeaweedFS
kennen dort keine Anmeldung und umgehen S3-Zugangsdaten und Object-Lock; Master und Filer waren auch
am Host gebunden. Der SSRF-Schutz von n8n war aus.

**Änderung:** n8n, ClamAV, risk-layer, eric-bridge und Reverse-Proxy stehen in eigenen Netzen
(taxtronik-n8n, taxtronik-dienste, taxtronik-proxy); im Datennetz bleiben nur eigene Dienste.
SeaweedFS bindet alles außer dem S3-Gateway an 127.0.0.1 im Container und setzt flüchtige
JWT-Schlüssel für Volume-Server und Filer. Host-Ports 9333 und 8888 entfallen, Redis hat nur noch im
Dev-Stack einen Host-Port. N8N_SSRF_PROTECTION_ENABLED ist an; frei sind app, STAFF_COOKIE_DOMAIN
und SMTP_HOST, weitere Ziele über N8N_SSRF_ALLOWED_*. deploy/update hängt laufende Schreiber vorab
an das neue ClamAV-Netz, doctor meldet fremde Container im Datennetz. ADR 0005, Architektur,
Threat-Model, GoBD-Text, DR- und Day-2-Doku berichtigt.

**Gegenprüfung:** Trennung hält. Nachgebessert: start_apps verbindet app und worker nach einem
Rollback auf einen Stand vor der Trennung mit taxtronik-dienste; Kommentar zum S3-Gateway nennt auch
Port 18333; Update-Anleitung beschreibt Rollback und eric-bridge richtig.

**Nachweis:**

- Eigener Stapel mit echtem n8n, SeaweedFS, Postgres, Redis: n8n-Workflow liest und löscht über den
  Filer eine COMPLIANCE-gesperrte Fassung. Vorher alte Compose-Dateien: 200 und 204, Fassung danach
  weg; nachher neue Compose-Dateien: beides blockiert, Altobjekt lesbar, S3-Löschen AccessDenied.
- Eigener Stapel: alte app/worker mit --no-deps auf neuer Infrastruktur, echte Funktion aus
  deploy.sh. Vorher clamav EAI_AGAIN; nachher clamav erreichbar, zweiter Aufruf ohne Fehler.
- `scripts/tests/ops-lib.test.sh`: application containers of an older release reach ClamAV
  after a rollback. Vorher rot; nachher grün.
- `scripts/tests/netztrennung-compose.test.mjs`: ganze Datei, Linux mit CI=true. Vorher rot: 10 von
  11 gegen den alten Stand; nachher grün.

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

- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: zeigt und sendet
  nach dem Wechsel nur Angaben des gewählten Vorgangs. Vorher rot: expected ['Nur für Person
  A','MINIJOB'] to deeply equal ['Empfang','MINIJOB']; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: nimmt im Gastzugang keine
  Angaben für einen anderen Vorgang an. Vorher rot: expected { ok: true } to match object {
  ok: false }; nachher grün.
- `apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx`: übernimmt nach einem
  Vorgangswechsel keine Angaben des vorherigen. Vorher Gegenprobe ohne key rot: expected ['Nur
  in Vorgang A','STATUTORY'] to deeply equal ['Max','STATUTORY']; nachher grün.
- `apps/web/src/server/payroll/__tests__/capability.test.ts`: nimmt nur Formulare des Vorgangs
  an, zu dem die Sitzung gehört. Vorher neu, zusammen mit der Verlagerung der Prüfung in den
  Guard; der rote Nachweis ist der Fall in payroll-flow-db; nachher grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Angaben für Person A eingetragen, zu Person B gewechselt und gespeichert: A unverändert, B nur mit
  eigenen Angaben. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (page-switch, capability); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

**Festlegung:** Formulare hängen an der Person, der Server prüft den gesehenen Vorgang und Stand.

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
  speichert den Datenabruf beim Absenden des Formulars ohne Zugangsnachweis. Vorher rot: 7
  Fälle ohne Korrektur; nachher grün.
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
- `packages/db/src/__tests__/restore-security-altstand.test.ts`: nimmt jeden späteren Stand an,
  auch ohne die Tabellen folgender Migrationen. Vorher rot: 42P01 für alle Stände von S-01 bis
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
- `packages/db/src/__tests__/restore-target.test.ts`: Restore: dieselbe Datenbank erkennen.
  Vorher Funktion fehlte; nachher grün.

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

**Änderung:** Ein Textfeld (Betragsfeld, BetragsfeldZahl) und ein strenger Parser (lib/betrag.ts)
ersetzen die Zahlenfelder an allen genannten Stellen. Die Server-Actions lesen den eingegebenen Text
mit derselben Regel (betrag-schema.ts). Mehrdeutiges wird am Feld und auf dem Server mit Feldnamen
und Format abgewiesen.

**Gegenprüfung:** Behebung am Browser und auf dem Server bestätigt. Nachgebessert: Ein leerer
Stundensatz wird abgewiesen statt mit 120 Euro zu rechnen. Eigene Mandantenfelder senden nur
berührte Zahlen, damit ältere Werte mit mehr Nachkommastellen beim Speichern nicht gerundet werden.
Einreichung, Historie und Cockpit zeigen Zahlen mit Dezimalkomma und allen erlaubten
Nachkommastellen. Der Gebührenrechner nennt den Rahmen als „16,5–41“.

**Nachweis:**

- `apps/e2e/tests/ui/betragsfelder.spec.ts`: neun Formulare getippt, dazu
  invoice-form-layout.spec.ts; chromium-utc und firefox-berlin. Vorher Gegenprobe in eigener Kopie:
  Betragsfeld wieder type=number, filler 7, invoices beträge 10, plan-totals 11 Fälle rot; nachher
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
Erwartung auf den neuen Wortlaut geändert. Durchlauf in einer eigenen Datenbank mit den echten
Actions: Kalkulation speichern, übernehmen, versenden, bezahlen, stornieren, kopieren; PDF-Text und
XML beider Belege gelesen. Kein Vermerk, keine Kennung, keine interne Begründung; Leistungszeitraum
in beiden.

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

**Rest:** Ist die anlegende Person ausgeschieden oder ohne Zugriff, geht der Hinweis an einen
Ersatzempfänger (Migration `20261222114003_poa_signed_recipient_fallback`). Den Kreis der Empfänger
führt POA-LIFECYCLE-001 als Prüffrage.

### H14

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Anwendung setzte expiresAt mit ihrer eigenen Uhr auf plus 24 Stunden; der Trigger
erlaubt höchstens 24 Stunden ab Transaktionsbeginn, der immer etwas früher liegt. Zweite Ursache:
CHECK und Trigger verlangten storage_version_id, die der nicht versionierte Bucket general nie
liefert.

**Änderung:** createPortalInboxUploadBatchTx gibt keine Frist mehr vor, die Datenbank setzt sie über
ihren Spaltendefault ab Transaktionsbeginn. INBOX_BATCH_TTL_MS und inboxBatchExpiresAt entfallen;
der Fall in constants.test.ts, der die anwendungsseitige Frist festschrieb, ist entfernt, weil genau
diese Frist der Fehler war.

**Gegenprüfung:** Erstbehebung (Frist setzt die Datenbank) bestätigt. Danach scheiterte im Browser
weiter jede saubere Anlage mit 23514: Die Datenbank verlangte eine Objektversion, der ausgelieferte
Bucket general ist nicht versioniert. Migration 20261222103003 macht die Version bei Staging-Anlagen
optional (nie leer), der Speicher-Recovery und die Orphan-Bereinigung kommen mit der Null-Version
zurecht. Verlassene Entwürfe sperren den Versand nicht mehr, Ablehnungsgründe stehen am Dateifeld,
eine Seite mit verlorenem Entwurf lädt neu hoch.

**Nachweis:**

- `apps/e2e/tests/18-portal-inbox.spec.ts`: Anlagen kommen mit neuem Anliegen und Antwort an
  und lassen sich übernehmen. Vorher Bedienprobe rot: 23514 portal_inbox_attachment_scan_check;
  nachher grün im Browser gegen eigene Datenbank, SeaweedFS und ClamAV.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts` und accept-attachment-db.test.ts: alle
  Fälle mit Speicher ohne Objektversion. Vorher 6 rot (23514); nachher grün; portal-flow-db
  zusätzlich 30 Läufe hintereinander grün.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts`: ersetzt bei drei offenen
  Entwürfen den ältesten verlassenen. Vorher rot; nachher grün.
- `apps/e2e/tests/inbox-composer-state.spec.ts`: Datei und Grund (3 Fälle), erneute Übertragung nach
  verlorenem Entwurf (2 Fälle). Vorher rot; nachher 10/10 grün.
- `apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts`: (8) Null-Version im nicht
  versionierten Bucket. Vorher rot; nachher 8/8 grün.
- `packages/storage/src/__tests__/object-version.test.ts`: 3 Fälle zur Null-Version. Vorher rot;
  nachher 113/113 grün.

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

**Änderung:** Neue eng begrenzte SECURITY-DEFINER-Funktion app.portal_inbox_lock_contact_thread:
prüft den aktuellen Kontaktzugriff, sperrt genau eine Zeile des eigenen Mandanten und gibt nur
wahr/falsch zurück. Keine UPDATE-Policy für Kontakte. Die Signatur von addPortalInboxMessageTx ist
unverändert.

**Gegenprüfung:** Antwort im bestehenden Verlauf im Browser gesendet und in der Kanzlei gelesen.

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
- `apps/web/src/server/audit-access/__tests__/full-verify.test.ts`: meldet den Fehler auch
  einem Aufruf, der erst danach weiterprüft. Vorher rot: promise resolved "undefined" instead
  of rejecting; nachher grün.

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
  im Quelltext an der Schreibmarke ein, auch bei gespeicherten Windows-Zeilenenden. Vorher
  rot: Einfügung an falscher Stelle, Text abgeschnitten; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-document.test.ts`: macht aus
  einem Listentext mit Strich und der Unterliste darunter keine Tabelle. Vorher rot:
  <ul><li><table>…; nachher grün.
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

**Festlegung:** Das Widget bleibt für alle und zeigt nur zugängliche Ereignisse.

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
  Bereinigung. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 4 von 6 Fällen
  rot; ohne Policy in eigener DB 2 Fälle rot; nachher grün.
- `packages/db/src/__tests__/risk-confidential-documents.test.ts`: verbirgt sie vor allen übrigen
  Kanzleipersonen; lässt sie Unbeteiligte weder ändern noch anlegen. Vorher Policy in eigener DB
  entfernt: zusammen mit der Titelsuche 4 von 10 Fällen rot; nachher grün.
- `packages/db/src/__tests__/document-title-search-candidates.test.ts`: Titelsuche und Policyliste
  mit der neuen Policy. Vorher Policy in eigener DB entfernt: zusammen mit
  risk-confidential-documents 4 von 10 Fällen rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx`:
  ohne Aktenregal kein Reiter, alter Link führt zur Subsumtion. Vorher neu ergänzt, kein eigener
  Rot-Lauf festgehalten; nachher grün.
- `apps/web/src/server/risk/__tests__/delegate-notes.test.ts`: vertrauliche Analyse ohne Begriff,
  Normanker und Zitat. Vorher neu ergänzt, kein eigener Rot-Lauf festgehalten; nachher grün.

Regeln: RISK-CONFIDENTIAL-ANALYSIS-001 (neu, ungeprüfter Entwurf), `RISK-ARCHIVE-SNAPSHOT-001`,
`ACCESS-TENANT-RLS-001`.

**Festlegung:** Die allgemeine Dokumentenliste blendet die Dokumente aus, statt sie neutral zu
benennen, weil auch Inhalt und Download geschützt sein müssen. Zwei Tests schrieben das alte
Verhalten fest und wurden angepasst: timeline-vertraulich (echter Titel für Zugewiesene) und die
Policyliste in document-title-search-candidates.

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
  Seite nur den Zustand des Passworts mit, nie den Wert. Vorher rot: Seitendaten
  enthielten das Klartextpasswort; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/page-signal-embedding.test.tsx`:
  zeigt von AUTH_SECRET nur, dass es gesetzt ist. Vorher rot: „Synt…9Z“ statt „gesetzt“
  (gegen die alte Seite); nachher grün.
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
- `bwa/plan/__tests__/page.test.tsx`, `bwa/plan/__tests__/actions.test.ts`,
  `server/bwa/__tests__/plans.test.ts`: Texte nennen die Instanz statt „Kanzlei“. Vorher rot: 5 Fälle;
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
- `scripts/tests/nginx-template.test.mjs`: Cache-Control der App kommt genau einmal an.
  Vorher rot: doppelt; nachher grün.
- `scripts/tests/nginx-template.test.mjs`: echter nginx mit Vorlage der Basis (Gegenprobe). Vorher 3
  von 10 rot, darunter location /api/; nachher 10 von 10 grün.

**Rest:** Bestehende Installationen mit kopierter Vorlage muss der Betreiber selbst anpassen.

### M6

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Muster verlangte uses: am Zeilenanfang und übersah die Listenform; eine leere
Trefferliste galt als Erfolg.

**Änderung:** Gemeinsame Extraktion in scripts/workflow-werte.awk für beide Pin-Guards; sie nennen
die Anzahl und brechen ohne Workflow oder Fund ab.

**Nachweis:**

- Kopie der Workflows mit `- uses: actions/checkout@v4` und `- uses: fremd/action@main`:
  check-ci-actions-pinned.sh. Vorher alter Guard: OK, rc=0; nachher neuer Guard: nennt beide Zeilen,
  rc=1.
- `scripts/tests/check-ci-pins.test.mjs`: alle Schreibweisen, Abgleich mit dem YAML-Parser. Vorher
  rot: 19 von 19 damaligen Fällen; "- uses: fremd/action@v4" ergab OK mit rc=0; der Fall "eigene
  Zeile" war nur wegen der neuen Anzahlmeldung rot; nachher grün; 75 Actions, 7 Images.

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
  (Tabellentest). Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 105 von 128
  Fällen rot. Mit der ersten Behebung waren 43 Fälle rot; 6 später ergänzte Fälle (Bezeichnung vor
  Telefon und IdNr, kleine IBAN) ebenfalls zuerst rot. Jetzt 136 Fälle; nachher grün.
- `apps/web/src/server/risk/__tests__/research-stammdaten-db.test.ts`: ersetzt frühere Kontakte,
  Vertretung, Berechtigte, Unterzeichnende und Steuernummern. Vorher Gegenprobe in eigener
  Kopie mit dem Stand vor der Behebung: „Frau Altmann schied aus…“ stand im Klartext in der
  Vorschau; nachher grün.
- `apps/web/src/server/risk/__tests__/research-vertraulich.test.ts`: Ausschnitt endet an der
  Wortgrenze, nicht im Namen oder in der Nummer. Vorher rot vor der Nachbesserung (1 von 5 Fällen);
  nachher grün.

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
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest.
  Vorher rot: Name nach bestätigter Anonymisierung noch in risk_analysis, risk_marking,
  risk_research_request, risk_research_result; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  lässt Datensätze, Nachweisfelder und die Bedeutung einer Einwilligung stehen. Vorher rot:
  title erwartet null, erhalten der alte Titel; nachher grün.
- `packages/db/src/__tests__/risk-archive-consistency.test.ts`: lässt nach Fristablauf nur das
  Leeren von Titel und Markierungsfreitext zu. Vorher nach der Behebung ergänzt; belegt die
  Grenzen der DB-Ausnahme; nachher grün.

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
  führt den Bescheid mit nur angegebenem Aufgabetag als ungeklärte Fristlage. Vorher rot:
  Quelle entfernt 3 Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  beendet die ungeklärte Fristlage erst mit vollständiger Disposition. Vorher rot: Quelle
  entfernt 3 Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx`:
  nennt vor dem Speichern die Folge eines nur angegebenen Datums. Vorher rot: Hinweis
  fehlte; nachher grün.
- `packages/db/src/__tests__/deadline-daily-review.test.ts`: zählt ungeklärte Fristlagen als
  offen und verlangt dafür die Notiz (dazu vier Fälle zu Version, Datum und Quelle).
  Vorher rot: Quelle entfernt 3 Fälle, Worker 1 Fall, alte Datenbankfunktion 6 Fälle; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: erinnert täglich an
  einen offenen Bescheid ohne Fristdatum. Vorher rot: Quelle entfernt 3 Fälle, Worker 1 Fall,
  alte Datenbankfunktion 6 Fälle; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Postbescheid mit Vorgabe
  „nur angegeben“ erfasst: im Kontrollbuch unter „Ohne Fristdatum“, im CSV und im Tagesabschluss
  (Snapshot 2, ohne Notiz nicht abschließbar). Vorher nicht erneut im Browser am alten Stand
  gelaufen; nachher grün.

Regeln: `TAX-CONTROL-STATUS-001`, `TAX-NOTICE-APPEAL-001`.

**Festlegung:** Kein neuer Risikotermin, offener Eintrag ohne Fristdatum in Kontrollbuch und
Tageserinnerung.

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
  breite Liste scrollen. Vorher rot: 1 failed, 3 passed (Seite mit overflow-hidden); nachher
  grün: 4 passed.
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
  nennt auf Seite, im Prüfstand und im Protokoll jede offene Bescheidfrist. Vorher rot:
  Übergabe 1 Fall, Worker 1 Fall; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: erinnert 14, 7 und 1
  Tag vor der Klagefrist, bis die Klage nachgewiesen ist. Vorher rot: Übergabe 1 Fall,
  Worker 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Bescheid über die
  Statusauswahl bis „zurückgewiesen“ geführt: Übergabeseite und Kontrollbuch nennen die Klagefrist
  15.01.2027. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`, `TAX-CONTROL-STATUS-001`, `TAX-NOTICE-APPEAL-001`.

**Festlegung:** Gleiche interne Tageserinnerung wie bei der Einspruchsfrist, im Katalog als
ungeprüfter Entwurf, keine neue Rechtsaussage.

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
- `apps/web/src/server/bwa/__tests__/addison-parser.test.ts`: nennt fehlende Standardspalten
  (drei Fälle). Vorher rot: expected [] to deeply equal [ Array(1) ]; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: Kompakt-CSV
  in Windows-1252 von den Bytes bis in die Übersicht. Vorher kein Test für den ganzen Weg;
  nachher grün.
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
- `apps/web/src/app/staff/(protected)/clients/[id]/elster/__tests__/page-db.test.tsx`: erreicht
  auch ältere Ergebnisse als die 25 neuesten. Vorher rot: „Abruf-Historie (26)“ fehlte;
  nachher grün.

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

**Festlegung:** Entwürfe und abgebrochene Rechnungen zählen nicht.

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

**Festlegung:** Vorgänge bleiben in der Liste, der Fachfehler steht als Hinweis daneben.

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
- `apps/web/src/server/bwa/__tests__/period.test.ts`: Reihenfolge und Vergleich von
  BWA-Perioden (sieben Fälle). Vorher rot: expected [ '2025-12.2025-12', … ] to deeply equal [
  '2026-01.2026-09', … ]; nachher grün.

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
  Teilperiode auch in der Action ab. Vorher rot: Planung wurde angelegt (NEXT_REDIRECT);
  nachher grün.

Regeln: `BWA-PROJECTION-001`, `BWA-IMPORT-MAPPING-001`.

**Festlegung:** Nur volle Jahre, keine Hochrechnung. Abweichende Wirtschaftsjahre mit zwölf Monaten
gelten als volles Jahr.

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
  Fassungen und übrige eigene Vorgänge ohne Beiträge anderer Kontakte. Vorher rot (auch
  ohne die neuen Leseregeln rot); nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: hält zu jeder Spalte mit
  Kontaktbezug fest, ob sie enthalten oder ausgenommen ist. Vorher rot; Gegenprobe mit
  zusätzlicher Spalte client_reminder.zz_contact_id rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: meldet jede registrierte Paketstelle
  tatsächlich im Paket. Vorher rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: öffnet dem SYSTEM-Kontext nur das
  Lesen im eigenen Tenant. Vorher rot; Gegenprobe mit alter Insert-Policy rot; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: liefert die bisherigen Klassen im
  SYSTEM-Kontext byte-gleich zur früheren Server-Action. Vorher grün (Bestandsschutz,
  Vergleich auf die bisherigen Klassen begrenzt); nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: enthält Mandantenpost, Bekanntgaben,
  Fassungen und übrige eigene Vorgänge ohne Beiträge anderer Kontakte. Vorher rot: fremder
  Bearbeitungsstand im Paket; nachher grün.
- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: nennt ausgenommene Daten mit Grund
  und verlangt die Prüfung der Auditdaten. Vorher rot: Ausnahmen fehlten; nachher grün.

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
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: speichert einen Bruch als
  Angabe und belegt Anteil und Anschrift der nächsten Einladung unverändert vor. Vorher
  rot: ownershipPct nicht null; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: zeigt der
  Kanzlei eine Anteilsangabe im Wortlaut, wenn sie keine Prozentangabe ist. Vorher rot:
  Wortlaut fehlt in der Anzeige; nachher grün.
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
  Rechtsträgerdaten erfasste und allein ausgewiesene Vertretung frei. Vorher rot im Lauf mit
  15 von 29 Fehlschlägen: Freigabe durch die Datenbank abgelehnt; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: hält die Liste bei einer
  Namenskorrektur vor den Rechtsträgerdaten lückenlos. Vorher rot im selben Lauf: Korrektur
  brach ab; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: repariert eine abweichende
  Liste beim erneuten Speichern unveränderter Angaben. Vorher rot: ['Anna Muster'] statt
  ['Anna Muster','Max Muster']; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: der Datenabgleich der
  Migration ändert nur offene Prüfungen ohne offene Einladung. Vorher neuer Fall zur
  Migration; nachher grün.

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

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: behält beim Absenden, was
  die Kanzlei je Vertretung erfasst hat. Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entwertet den Link, wenn
  die Kanzlei eine Angabe der Vertretung ändert. Vorher rot gegen den alten Stand; nachher
  grün.
- `apps/web/src/server/gwg/__tests__/snapshot-copy.test.ts`: kopiert nur die
  Identifizierungsgrundlage mit neuen Owner- und Dokumentset-IDs (jetzt mit den fünf Angaben der
  Vertretung). Vorher rot gegen den alten Stand; nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: bildet die Liste einer
  Folgeprüfung aus den Vertretungen des Vorgängers (prüft auch die fünf Angaben bis PEP). Vorher rot
  gegen den alten Stand; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/invite-draft-revision.test.ts`: geänderte Angaben
  einer Vertretung invalidieren die Einladung (fünf Felder); eine vor der Erweiterung ausgestellte
  Einladung bleibt gebunden. Vorher rot: sechs Fälle; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: übernimmt sie nicht für
  eine andere Person unter derselben Vertretung. Vorher rot: Angaben der bisherigen Person
  blieben stehen; nachher grün.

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

**Änderung:** Der Job setzt abgelaufene Prüfungen beendeter und anonymisierter Mandate weiter auf
EXPIRED, erzeugt dort aber keine Warnungen, Hinweise oder Ausweisanforderungen und schließt offene
Vorwarnungen. Kachel „GwG läuft bald aus“ und n8n-Abfrage ablaufender Prüfungen führen diese Mandate
nicht mehr.

**Gegenprüfung:** Job, Dashboard-Kachel und n8n-Abfrage gegen PostgreSQL mit beendeten und
anonymisierten Mandaten geprüft; hält ohne Änderung.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts`: ganze Datei (2). Vorher rot in
  der Gegenprobe (Quelle auf HEAD): stage1 2 statt 0; nachher grün.
- `apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts`: listet
  nur laufende Mandate, mit und ohne Zugriffsfilter. Vorher rot in der Gegenprobe (Quelle auf
  HEAD): beendetes Mandat in der Kachel; nachher grün.
- `apps/web/src/server/n8n/__tests__/operations-db.test.ts`: ganze Datei (6). Vorher rot in der
  Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `CLIENT-MANDATE-LIFECYCLE-001`, `GWG-REVERIFICATION-VALIDITY-001`.

**Festlegung:** Statuswechsel auf EXPIRED läuft weiter; Hinweise und Anforderungen entfallen bei
beendeten und anonymisierten Mandaten.

**Rest:** Die Steuertermin-Erzeugung ist bei M12 behandelt.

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
  übernimmt ohne eigene Eingabe Antworten und Revision gemeinsam. Vorher rot: '0' statt '3';
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  meldet bei eigener Eingabe einen Konflikt und speichert nicht über den fremden Stand.
  Vorher rot gegen den alten Stand; nachher grün.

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

- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-editor.test.tsx`:
  zeigt nach dem Widerruf im Editor keine widerrufene Einwilligung mehr. Vorher rot:
  expected true to be false; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: erteilt
  widerrufene Einwilligungen nicht über ein überholtes Formular neu. Vorher rot: erhalten {
  ok: true }; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: lässt
  von zwei gleichzeitigen Speicherungen auf demselben Stand nur eine zu. Vorher rot: zwei
  statt einer erfolgreichen Speicherung; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: übergeht
  beim Speichern keinen Widerruf, der gerade geschrieben wird. Vorher Code war richtig; ohne
  Sperre beim Speichern rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: widerruft
  auch eine Einwilligung, die gerade erst geschrieben wird. Vorher Code war richtig; ohne
  Sperre beim Widerruf rot; nachher grün.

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

**Änderung:** Statuswechsel, Deaktivierung, Audit, Schließen der Vorwarnungen und der Hinweis
GWG_EXPIRED stehen in einer Transaktion. Nur der Redis-Widerruf der Portalsitzungen folgt nach dem
Commit; er hat über den Marker bereits einen Nachholweg.

**Gegenprüfung:** Mit einem TCP-Proxy zwischen Worker und PostgreSQL die Verbindung genau beim
Speichern des Hinweises getrennt: Status, Sperre und Hinweis werden zusammen zurückgerollt, der
zweite Lauf holt alles nach.

**Nachweis:**

- eigene Probe (nicht im Repo): TCP-Proxy: Verbindung reißt beim INSERT des Hinweises. Vorher rot
  mit altem Code: nach dem zweiten Lauf 1 statt 2 Hinweise; nachher grün.
- `apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts`, gwg-expiry-check.test.ts,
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
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest.
  Vorher rot: Name nach bestätigter Anonymisierung noch in client_reminder_note.body; nachher grün.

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
- portal-producers-db.test.ts und `requests/[id]/__tests__/page.test.tsx`: Modul Formulare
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
  verlinkt die Berechnung erst nach der eigenen Dokumentfreigabe und weist die Kanzlei
  darauf hin. Vorher rot: Link 2 Fälle, Bescheid-Link 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  zeigt Berechnung und Bescheid nur, wenn die Route das Dokument ausliefert. Vorher rot:
  Link 2 Fälle, Bescheid-Link 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Erklärung freigegeben:
  Hinweis erscheint, Portal ohne Link; nach Dokumentfreigabe ein Link. Die Auslieferung selbst prüft
  freigabe-db.test.ts, im Prüfstack fehlte der Dateispeicher. Vorher nicht erneut im Browser am
  alten Stand gelaufen; nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`.

**Festlegung:** Keine automatische Mitfreigabe, Link nur bei freigegebenem Dokument, Hinweis beim
Freigeben.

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
- `apps/web/src/app/portal/(protected)/__tests__/shown-client-forms.test.tsx`,
  `appointments/__tests__/request-form.test.tsx`, `requests/[id]/__tests__/response-form.test.tsx`,
  `components/tcms/__tests__/meldung-schluessel.test.tsx`: Formulare senden den angezeigten Mandanten.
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
Eintrag „Knopf ‚Einreichen‘ speichert nur einen Entwurf“. AssistancePage ist in Teilkomponenten
zerlegt (Komplexität unter 20).

**Nachweis:**

- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: verwirft
  Prüfentscheidung und Reimport beim Wechsel zu einem anderen Vorgang. Vorher rot: expected
  'RETURNED' to be 'REVIEWED'; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx`: verwirft
  sie auch, wenn inzwischen eine neue Fassung vorliegt. Vorher rot vor der Änderung; nachher
  grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Prüfvermerk und Entscheidung verfallen beim Wechsel des Vorgangs. Vorher Gegenprobe mit altem Code
  und altem Schema in eigener Kopie: rot (assistance-page-switch); nachher grün.

Regeln: `CLIENT-ASSISTANCE-001`.

### M45

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** app.portal_inbox_guard verlangte den offenen Zielverlauf bei jeder Änderung eines
Antwort-Entwurfs, auch beim Verwerfen und Ablaufen; der Aufräumjob brach daran für alle folgenden
Kanzleien ab.

**Änderung:** Der Trigger prüft den Zielverlauf nur noch beim Anlegen und beim Absenden. Der
Aufräumjob trennt Fehler je Kanzlei (TenantRun), arbeitet die übrigen ab und endet danach als
fehlgeschlagen. Verwerfen ist für bereits verworfene oder abgelaufene Entwürfe wiederholbar.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts`: Antwort-Entwürfe zu erledigten
  Verläufen; Fehler einer Kanzlei hält die folgende nicht auf. Vorher Altstand 3 von 5 rot; nachher
  6/6 grün.
- `apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts`: verwirft einen Antwort-Entwurf
  auch nach dem Erledigen. Vorher Altstand rot; nachher grün.

Regeln: `DSGVO-OPERATIONAL-RETENTION-001`, `PORTAL-INBOX-SUBMISSION-001`.

**Festlegung:** Prüfung bei INSERT und beim Übergang nach CONSUMED.

### M46

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** app.portal_inbox_thread_guard_v2 prüfte die Zuweisung bei jeder Änderung, auch wenn sie
gleich blieb; nach Kontosperre oder Rechteentzug scheiterten Antworten, Erledigen und Wiederöffnen
für alle.

**Änderung:** Der Trigger prüft Zuweisung und Erledigende nur beim Anlegen und bei Änderung des
Feldes; neue Zuordnungen bleiben streng. Wiederöffnen löst eine Zuweisung ohne Zugriff und hält das
im Audit fest.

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
  solange Workflows sie verwenden, und nennt die Verwendung. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 5 Fälle; nachher grün.
- `apps/web/src/server/forms/__tests__/formular-zuweisung-db.test.ts`: Vorlage ohne Felder: kein
  Einstieg weist sie zu. Vorher rot vor der Nachbesserung: Zuweisung wurde angenommen; nachher
  grün.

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
  verbucht einen offenen n8n-Handoff, damit der Worker ihn nicht nachholt. Vorher rot in
  der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  hält ein schon übergebenes Ereignis nicht für eine laufende Ausführung. Vorher rot vor
  der Nachbesserung: „wird gerade ausgeführt“; nachher grün.
- `apps/web/src/components/work/__tests__/my-day-toggle.test.tsx`: bietet für einen nicht
  ausgeführten Schritt keinen Haken an. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 1 Fall; nachher grün.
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
  protokolliert Abhaken und Zurücksetzen einer Aufgabe je einmal. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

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
  angelegt, erneut angestoßen: genau eine Zustellung. Vorher rot: Schritt blieb blockiert
  (ohne replanUnsent 4 rot, 2 grün); nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: inaktive Route: nach dem
  Einschalten lässt sich der Schritt erneut anstoßen. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ausgeschaltete Integration:
  der übersprungene Versuch zählt nach dem Einschalten nicht mit. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: zwei gleichzeitige Anstöße
  nach Anlage der Route ergeben eine Zustellung. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: plant ein schon versuchtes,
  quittiertes Ereignis nicht noch einmal. Vorher grün (Absicherung); nachher grün.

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
  Versuch abgebrochen: Zuordnen nimmt dieselbe Zustellung wieder auf. Vorher rot (Lauf vor
  der Behebung: 18 failed, 2 passed); nachher grün.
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
  begrenzt nur die Auswahl auf 200 Fassungen und sagt das. Vorher rot: Bestandsgrenze 2
  Fälle, Auswahlgrenze 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Mandat mit 230 zusätzlichen
  Dokumenten: 5 Seiten, je eine Fassung auf Seite 1 und 5 gewählt, Eingaben blieben stehen, beide
  gespeichert. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`.

**Festlegung:** 200 gilt nur für die Auswahl, Bestand seitenweise.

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
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: verklemmt
  sich nicht mit einem Schritt, der gerade angestoßen wird. Vorher rot: 40P01 deadlock
  detected; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: speichert
  eine Vorlage mit Leitfäden auch bei abgeschaltetem Modul. Vorher rot: ok false; nachher
  grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts`: lässt
  angehängte Dateien als kanzleiinterne Dokumente stehen. Vorher Beleg für den Dialogtext, von
  Anfang an grün; nachher grün.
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

### M58

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular sendete für die Standardauswahl null, die Action setzt die angemeldete
Person nur bei fehlendem Feld ein.

**Änderung:** Das Formular lässt das Feld bei der Standardauswahl weg.

**Gegenprüfung:** Das Formular lässt das Feld bei der Standardauswahl weg. Ergänzt ist ein Test an
der echten Server-Action für ohne Auswahl, Auswahl und ausdrücklich niemand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/add-step-form.test.tsx`:
  lässt bei „ich (Standard)“ den Server die anlegende Person eintragen. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  trägt an einem neuen Schritt ohne Auswahl die anlegende Person ein. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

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

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: importiert eine Mail mit NUL-Zeichen in
  jedem Feld zwischen zwei normalen Mails. Vorher rot: Cursor blieb vor der NUL-Mail stehen;
  nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: importiert UTF-16-Text, der als
  iso-8859-1 angegeben ist. Vorher rot: Nachricht nicht importiert; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: sperrt nur die Nachricht, deren Daten
  PostgreSQL dauerhaft ablehnt. Vorher rot: Cursor blieb stehen; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: hält bei einem Scannerausfall weiter an
  der Nachricht an. Vorher grün (Gegenprobe); nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: meldet den Abbruch am Postfach, beendet
  nicht den Prozess und setzt danach fort. Vorher rot: Uncaught Exception read ECONNRESET;
  nachher grün.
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

**Änderung:** Hinweis und dessen Erledigung hängen am Verlauf (portal_inbox_thread,
Verlaufskennung). Der Journaleintrag client_activity_mail_failed bleibt erhalten, „Erneut senden“
wird angeboten, eine spätere Zustellung erledigt den Hinweis.

**Gegenprüfung:** Ablehnung 554, Hinweis und „Erneut senden“ im Browser bestätigt. Ergänzt: Bricht
der Versand ohne Ergebnis ab, erfuhr die Kanzlei nie davon; der Aufräumjob schließt solche
Vormerkungen nach einer Stunde als unklar ab, mit Hinweis und ohne Neuversand.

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

**Änderung:** Die Adresse steht allein auf einer Zeile. Der Autolinker lässt abschließende
Satzzeichen und unpaarige Klammern außerhalb der Adresse. Portal- und Kanzleiseite des Verlaufs
melden eine ungültige Kennung als nicht gefunden.

**Gegenprüfung:** Link in der echten Mail endet genau auf der Verlaufskennung, alte fehlerhafte
Adresse liefert 404. Ergänzt: Der Autolinker nahm typografische Anführungszeichen, Guillemets und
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
  Abbruch hinter DATA nie erneut (UNKNOWN). Vorher grün (Gegenprobe); nachher grün.
- `apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts`: 3 neue Fälle zum
  Verbindungsaufbau. Vorher rot gegen die alte Dateifassung: UNKNOWN; nachher grün.
- `apps/web/src/server/inbox/__tests__/client-notification.test.ts`: bietet nach einer Ausnahme
  vor dem SMTP-Kontakt den Neuversand an. Vorher rot: safeToRetry false; nachher grün.
- `packages/mail/src/__tests__/smtp-abbruchstufen.test.ts`: ein nicht vertrauenswürdiges Zertifikat
  verhindert jede Übergabe (465 und 587). Vorher rot: unklar; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-verbindungsaufbau-db.test.ts`: gesamte Datei mit
  Versandcode vom Basisstand (Containerkopie). Vorher 3 von 4 rot; nachher grün.
- `apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts`: gesamte Datei mit
  tax-deadline-notification.ts vom Basisstand (Containerkopie). Vorher 6 von 23 rot; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `TAX-DEADLINE-AUTOREQUEST-001`.

**Festlegung:** Grenze: Nur wenn nachweislich keine Verbindung zustande kam, wird wiederholt; im
Zweifel „unklar“. Zertifikatsablehnung gilt als Beweis der Nichtzustellung: Sie erfolgt, bevor
Anmeldung und Nachricht gesendet sind.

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

**Änderung:** Die Endung richtet sich nach dem gespeicherten Typ der ausgelieferten Fassung
(downloadNameMime, attachmentDisposition). Lange Titel werden vor der Endung gekürzt. Die
Uploadformulare entfernen eine Endung nur noch, wenn der Typ sie eindeutig wiederherstellt
(titleKeepingFileType).

**Gegenprüfung:** Neue Funktion titleForNewVersion: Die Versionsroute passt die Endung im Titel an
die neue Datei an und protokolliert title und previousTitle. Die Titelgrenze von 500 Zeichen gilt in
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

**Änderung:** Neue Spalte document_version.mime_type mit dem beim Upload erkannten Typ jeder
Fassung; NULL fällt auf document.mime_type zurück. Alle Leser und Schreiber nutzen
documentVersionMime. Ein Trigger lässt nur den Übergang leer auf Wert durch den Systemnachtrag zu.
Der tägliche Job document-version-mime-backfill trägt den Typ bei Dokumenten mit mehreren Fassungen
aus den hashgeprüften Bytes nach.

**Gegenprüfung:** Vorschau und Auge verwenden deliveredPreviewKind; die Titelendung zählt nur bei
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

**Festlegung:** Ohne Papierkorb, Manifest mit Anzahl und Titel.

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
  in eigener Kopie mit dem Stand vor der Behebung: 4 von 4 Fällen rot (PrismaClientValidationError);
  nachher grün.
- `apps/web/src/server/risk/__tests__/los.test.ts`: erwartete Wiedervorlage. Vorher schrieb das alte
  Feld gegen einen Mock fest, Erwartung berichtigt; nachher grün.

Regeln: `TCMS-SAMPLE-PROOF-001`, `RISK-CONFIDENTIAL-ANALYSIS-001`.

### M70

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** editor.setEditable löste ein Update-Ereignis und damit das automatische Speichern aus.
Der Schutz vor Leeränderungen verglich JSON-Text, dessen Schlüsselreihenfolge JSONB umstellt.

**Änderung:** setEditable löst kein Update mehr aus. reformat.ts vergleicht und hasht eine
schlüsselsortierte Darstellung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx`:
  speichert beim bloßen Öffnen nichts. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der
  Behebung: 1 Speicheraufruf statt 0; nachher grün.
- `apps/web/src/server/risk/__tests__/reformat-db.test.ts`: schreibt für ein unverändertes
  Dokument keinen Audit-Eintrag. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der
  Behebung: Audit-Eintrag entstand; nachher grün.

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
  Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 8 von 9 Fällen rot; nachher
  grün.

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
  dieser Durchführung und als entfernt geführt. Vorher nicht einzeln rot gelaufen; ergänzt den
  roten DB-Test darüber; nachher grün.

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

**Rest:** In `durchfuehrungen/__tests__/actions.test.ts` ist der alte Fall „andere Fehler gehen an die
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
  Verwerfen einer Folge löst genau diese eine Aktion aus. Vorher rot: folgenAnlegen 1-mal
  aufgerufen statt 0-mal; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/components/ui/__tests__/modal-pending.test.tsx`: ein Formular im Dialog sendet
  das Formular dahinter nicht mit ab. Vorher rot: umgebendes Formular mit abgesendet; nachher
  grün (in dieser Prüfung erneut gelaufen, Altstand rot).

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
  zeigt nach dem Speichern die neue Rechtsform und sendet sie erneut. Vorher rot:
  expected 'NATPERS' to be 'JURPERS'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand
  rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-speichern.test.tsx`:
  zeigt die gespeicherte Priorität und übernimmt eine fremde Änderung. Vorher rot:
  Priorität '' statt 'A'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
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
  Titel und Auswahl nach einer Ablehnung. Vorher rot: expected [ 'Jahresgespräch', …(1) ] to
  deeply equal [ 'Neuer Titel', …(1) ]; nachher grün (in dieser Prüfung erneut gelaufen, Altstand
  rot).
- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-speichern.test.tsx`:
  behält Aktennotiz und Kontrollkästchen nach einer Ablehnung. Vorher rot: Eingaben
  zurückgesetzt; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/server/onboarding/__tests__/completion-action.test.ts`: lässt Telefon und Rolle
  stehen, wenn das Formular den Kontakt nicht vorbelegt hat. Vorher rot: Objekt enthielt
  phone, obwohl das Feld leer war; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`:
  Ansprechpartner-Schritt erneut geöffnet. Vorher rot: Telefon und Rolle leer statt vorbelegt;
  nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/__tests__/formulare-zweiter-versuch.test.tsx`: 25 Formulare
  ohne bisherigen eigenen Fall: alle Felder ausfüllen, ablehnen, Verbindungsabbruch, gleiche Werte
  beim zweiten Versuch. Vorher rot gegen den Altstand: alle 25 Fälle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: behält
  Ausweistyp, Person, Angaben und Dateien nach einer Ablehnung. Vorher rot gegen den
  Altstand: PERSONALAUSWEIS, owner:1 und leere Nummer; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx`:
  verlangt nach dem Speichern für jeden Prüfstand eine neue Bestätigung. Vorher rot: beide
  Bestätigungen blieben angekreuzt; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-SCREENING-001`, `DSGVO-CONSENT-SNAPSHOT-001`,
`CLIENT-OFFBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Leert die Kanzlei im Onboarding ein vorbelegtes Feld ausdrücklich, wird es geleert.

**Rest:** fibu- und taxone-Seiten gehören zur Prüfung des fibu-Moduls und sind ausgenommen.

### M80

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Formular-Reset setzt ein kontrolliertes select auf die erste freie Option, der
React-Zustand bleibt stehen.

**Änderung:** person-general-form und die übrigen genannten Formulare mit kontrollierten
Auswahlfeldern senden über die Hülle ohne automatischen Reset. Nach Erfolg im Reset-Modus rendert
die Hülle erneut, damit Anzeige und Zustand übereinstimmen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  PEP-Status bleibt nach einem allgemeinen Fehler gewählt und geht erneut mit. Vorher
  rot: expected 'false' to be 'true'; nachher grün (in dieser Prüfung erneut gelaufen, Altstand
  rot).
- `apps/web/src/components/__tests__/form-input-retention.test.tsx`: Anfrage anlegen: Priorität
  und Vorlage bleiben und gehen unverändert erneut mit. Vorher rot: Auswahl
  zurückgesprungen; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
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
- `apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx`: Übermittlung ohne Antwort
  des Servers. Vorher rot: Meldung nicht gefunden; nachher grün (in dieser Prüfung erneut
  gelaufen, Altstand rot).
- `apps/web/src/app/portal/(protected)/forms/[id]/__tests__/filler.test.tsx`: zeigt einen
  Verbindungsabbruch als Meldung und behält die Antworten. Vorher rot: TypeError: Failed to
  fetch; nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
- `apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx`: gilt ohne
  Antwort des Servers nicht als bestätigt; Ablehnung nennt den Grund. Vorher rot: 2 Fälle; nachher
  grün.
- `apps/web/src/__tests__/verbindungsabbruch.test.tsx`: Sachverhalt der Subsumtion. Vorher rot
  gegen den Altstand; nachher grün.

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
  ändert Steuerart und Zeitraum einer gespeicherten Erklärung nicht. Vorher rot: Schlüssel 2
  Fälle, Aktion 1 Fall, Vorlagen 2 Fälle; nachher grün.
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
  Filterfelder folgen den Suchparametern. Vorher rot: alter Filter bleibt stehen (Gegenprobe
  ohne key); nachher grün.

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
  ausgetauschtes Ergebnisdokument als ungeprüft. Vorher rot: resultReviewedAt blieb gesetzt;
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: lässt Prüfdatum
  und prüfende Person bei einer reinen Notizänderung stehen. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: setzt den
  Prüfvermerk nur bei ausdrücklicher neuer Bestätigung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: überschreibt mit
  einem überholten Formular nichts. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx`: übernimmt geleerte
  Felder und Versandangaben im offenen Status; lehnt eine Prüfbestätigung ohne Ergebnis ab. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx`: verwirft
  einen gesetzten Prüfhaken, sobald ein anderes Ergebnis vorliegt. Vorher rot: Haken blieb
  gesetzt; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx`: sendet
  nach dem Neuladen nur dann den neuen Stand, wenn es keine fremde Eingabe
  überschreibt. Vorher rot: expected 08:02:00 to be 08:01:00; nachher grün.

Regeln: `DSGVO-REQUEST-EVIDENCE-001`.

### M87

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Formular-Editor speicherte Minimum und Maximum als freien Text ohne Prüfung.
Unlesbare Grenzen fielen erst beim Mandanten auf. Vorlagen aus der Zeit vor der Prüfung trugen
solche Grenzen weiter und ließen sich noch zuweisen; danach war der Stand eingefroren.

**Änderung:** Beim Speichern der Vorlage prüft und normalisiert pruefeGrenzen Minimum und Maximum je
Feldtyp (Zahl, Betrag, Datum) und weist Unlesbares oder Minimum über Maximum mit dem Feldnamen ab.
Der Editor zeigt Betragsfeld oder Datumsfeld. Eingefrorene Grenzen liest derselbe Baustein, ältere
mit Dezimalpunkt weiterhin.

**Gegenprüfung:** Speichern der Vorlage prüft die Grenzen (bestätigt). Nachgebessert: Direkte
Zuweisung, Anforderung mit Formular, beide Workflow-Schritte sowie Anlage und Verteilung einer
Kampagne lehnen eine Vorlage mit unlesbaren oder vertauschten Grenzen ab und nennen das Feld.
Gespeicherte Grenzen ab einer Billion werden wieder gelesen.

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
- `apps/web/src/__tests__/action-form-contract.test.ts`: jeder Aufruf fängt eine Ablehnung auf
  und wertet das Ergebnis aus. Vorher rot: 41 verworfene oder ungesicherte Aufrufe gemeldet;
  nachher grün (in dieser Prüfung erneut gelaufen, Altstand rot).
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
- `packages/db/src/__tests__/n8n-bestand-migration.test.ts`: verwirft Prüfergebnisse, die von
  der Test-URL stammen können. Vorher neu mit der Migration; nachher grün.

**Festlegung:** Ein Test über die Test-URL ändert den Prüfstatus der Produktionsroute nie.

### M97

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Tenant-Schleife hatte keinen Fehlerabfang, und der Rückstand wurde erst nach ihr
gemeldet.

**Änderung:** Neuer gemeinsamer Weg TenantRun: Fehler je Kanzlei bzw. Eintrag protokollieren und
sammeln, übrige bearbeiten, am Ende scheitern. audit-rotate archiviert die übrigen Tenants, misst
den Rückstand auch der gescheiterten und zählt ihn einmal je Lauf (nach dem letzten Versuch).

**Gegenprüfung:** Ergänzt ist der bisher fehlende Regressionstest gegen PostgreSQL mit echter Kette:
Die erste Kanzlei hat einen gebrochenen Vorgängerhash, die zweite wird trotzdem archiviert, der
Rückstand nach dem letzten Versuch gemeldet.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/audit-rotate-isolation-db.test.ts`: archiviert die folgende
  Kanzlei und meldet den Rückstand nach dem letzten Versuch. Vorher rot in der Gegenprobe
  (Quelle auf HEAD): AUDIT_ARCHIVE_CHAIN_INVALID: prev_hash zeigt nicht auf vorigen this_hash;
  nachher grün.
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

**Änderung:** evidence-seal, audit-verify-check, backup-drill und tax-news-fetch bearbeiten alles
und scheitern danach. Prüflauf und Restore-Drill speichern je Versuch Ergebnis (und Audit), der
Hinweis an die Kanzlei folgt erst nach dem letzten Versuch. Echte Befunde (Kettenbruch, fehlender
Tenant, kein Backup) werden sofort gemeldet und nicht wiederholt.

**Gegenprüfung:** Wiederholung mit echter BullMQ-Queue nachgestellt: Kanzlei A scheitert an der TSA,
B wird gesiegelt, der Job endet nach drei Versuchen als failed. Nachgebessert: Der Restore-Drill
meldet einen Befund sofort, auch wenn im selben Lauf eine andere Kanzlei abbricht, und
Abbruchhinweise (Drill und Audit-Prüflauf) haben einen eigenen Schlüssel, damit sie keinen
ungelesenen Befund überschreiben.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts`: meldet einen Kettenbruch
  sofort, auch wenn die Prüfung eines anderen Tenants abbricht. Vorher rot: Hinweis fehlte;
  nachher grün.
- `apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts`: meldet die abgebrochene
  Prüfung eines Tenants nach dem letzten Versuch. Vorher rot: Hinweis unter dem Schlüssel des
  Befunds; nachher grün.
- `apps/worker/src/jobs/__tests__/audit-verify-check-failure-db.test.ts`: ersetzt einen
  ungelesenen Kettenbefund nicht durch einen späteren Abbruch. Vorher rot: Befund
  überschrieben; nachher grün.
- eigene Probe (nicht im Repo): evidence-seal über BullMQ und Redis: A scheitert, B gesiegelt,
  failed nach 3 Versuchen; isFinalAttempt [false, false, true]. Vorher rot mit altem
  evidence-seal.ts: Job galt als erfolgreich; nachher grün.
- `apps/worker/src/jobs/__tests__/evidence-seal.test.ts`, tax-news-fetch.test.ts: ganze Dateien (10,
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
  'gültig': expected 'fertig', got 'reload'; nachher grün.
- `scripts/tests/ops-lib.test.sh`:
  test_scheduled_backup_finds_host_tools_with_the_cron_environment. Vorher rot: cron run does not
  search /usr/local/bin: /usr/bin:/bin; nachher grün.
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

**Änderung:** readTimeout 300 s am EntryPoint websecure (Festlegung). Uploadgrenzen in
initial-deploy.md beschrieben.

**Nachweis:**

- Isolierter Traefik v3.7.19 mit echter gerenderter Konfiguration: Upload 25 MB mit 320 kB/s. Vorher
  alt: Abbruch nach 60,1 s (499); nachher neu: 200 nach 86,4 s.
- `scripts/tests/traefik-upload.test.mjs`: Lesezeitlimit. Vorher rot (Datei gesamt 5 von 5);
  nachher grün.

**Festlegung:** 300 s.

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
- `scripts/tests/ops-lib.test.sh`: test_production_restore_checks_the_compose_contract_first.
  Vorher rot; nachher grün.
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

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: arbeitet 100 Mails in einem Lauf ab
  und lädt jeden Kopfdatensatz einmal. Vorher rot: lastUid 10 statt 100; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: holt ohne neue Nachrichten keine
  Kopfdaten. Vorher rot: Abfrage bis Infinity; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: beendet den Lauf bei erschöpftem
  Zeitbudget nach einem Stapel und setzt fort. Vorher rot: 25 statt 10 Kopfdatensätze
  geladen; nachher grün.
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
- `apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts`: vergleicht
  Name und E-Mail-Adresse wörtlich. Vorher rot; nachher grün.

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
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest.
  Vorher rot: Name nach bestätigter Anonymisierung noch in form_submission (review_notes) und
  form_submission_revision; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  verweigert das Ersetzen ohne Anonymisierungsvermerk und ohne berechtigte Rolle. Vorher
  rot: function app.anonymize_client_form_revisions(uuid) does not exist; nachher grün.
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

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: widerruft offene Einladungen
  und verweigert neue, bis das Mandat wieder läuft. Vorher rot gegen den alten Stand;
  nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entwertet eine noch offene
  Einladung aus der Zeit vor dieser Regel beim Öffnen. Vorher rot gegen den alten Stand;
  nachher grün.
- `apps/web/src/server/mandate-expansion/__tests__/service.test.ts`: sets the reviewed actual
  date and returns contacts for additional revocation. Vorher rot: kein Widerruf; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: sperrt
  neue Einladungen nach dem Mandatsende mit Grund. Vorher rot: Grund fehlt; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: widerruft offene Einladungen
  auch mit dem Abschluss der Mandatsübergabe. Vorher rot mit altem offboarding.ts; nachher
  grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `CLIENT-MANDATE-LIFECYCLE-001`, `CLIENT-OFFBOARDING-001`.

**Festlegung:** Maßgeblich ist ein gesetztes Mandatsende. Eine Wiederaufnahme belebt widerrufene
Einladungen nicht. allowActive ändert sich bei einer Freigabe nach dem Mandatsende nicht.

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

**Änderung:** Alle Worker-Jobs mit solchen Schleifen (fibu ausgenommen) nutzen TenantRun: je Kanzlei
und, wo sinnvoll, je Datensatz. materializeTaxDeadlines meldet Einzelfehler über eine neue
Abhängigkeit; im Web (eine gemeinsame Transaktion) bricht es weiter ab. Wiederholungen bearbeiten
nur Offenes (Statusprüfung beim Schreiben, Hinweis in derselben Transaktion, Dedupe).

**Gegenprüfung:** Alle Schleifen gelesen und die Regressionstests gegen den alten Stand rot gesehen.
Nur der Kommentar in tenant-run.ts behauptete einen Alarm, den es für fehlgeschlagene Jobs nicht
gibt; berichtigt.

**Nachweis:**

- `apps/worker/src/__tests__/tenant-run.test.ts`: ganze Datei (5). Vorher neu mit dem Baustein;
  nachher grün.
- `apps/worker/src/jobs/__tests__/tax-deadline-materialize.test.ts`, poa-expiry-check(-db).test.ts,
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
  Mitternacht. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 4 von 6 Fällen rot
  (die übrigen zwei hatten andere Pakete umgestellt); nachher grün.
- `apps/web/src/server/risk/__tests__/delegate.test.ts`: rechnet die Standardfälligkeit in
  Berliner Kalendertagen. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: ein
  Tag zu früh; nachher grün.
- `apps/web/src/server/risk/__tests__/los-db.test.ts`: grenzt beide Rahmen nach Berliner
  Kalendertagen ab. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung:
  LosRahmenLeerError; nachher grün.
- `apps/web/src/lib/gwg/__tests__/identity-ocr.test.ts`: zählt den heutigen Tag nach Berliner
  Kalender. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 1 von 17 Fällen rot;
  nachher grün.
- `apps/web/src/components/mandate-expansion/__tests__/gwg-structure-panel.test.tsx`: nennt die
  Prüfung mit dem Berliner Kalendertag ihrer Anlage. Vorher Gegenprobe in eigener Kopie mit
  dem Stand vor der Behebung: rot; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/export-download.test.ts`: benennt die Datei wie der
  frühere Browser-Download. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung:
  Vortag im Dateinamen; nachher grün.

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

**Rest:** Durchlauf in einer eigenen Datenbank mit den echten Actions: Kalkulation speichern,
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

**Festlegung:** Die Vorauswahl folgt dem Jahr der Hochrechnung.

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

- `apps/web/src/server/payroll/__tests__/pdf.test.ts`: druckt deutsche Bezeichnungen und
  Berliner Zeit statt interner Codes und UTC. Vorher rot: interne Codes und UTC-Zeitpunkt im
  PDF-Text; nachher grün.
- `apps/web/src/server/client-assistance/__tests__/snapshot.test.ts`: druckt Bearbeitungsstand
  und Tage in deutscher Schreibweise und Berliner Zeit. Vorher rot vor der Änderung; nachher
  grün.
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

- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: der Kanzlei halten nur
  deren Prüfung auf und lassen sich danach abschließen. Vorher rot: Fachmeldung und
  Abschluss nach der Einreichung fehlten (Datenbankteil schon migriert); nachher grün.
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
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: der Beteiligten nennen den
  Grund und lassen sich von der Kanzlei verwerfen. Vorher rot vor der Nachbesserung; nachher
  grün.
- `packages/db/src/__tests__/payroll-part-guards.test.ts`: verwirft nur die Kanzlei, und nur
  begonnene Anlagen ohne Prüfexport. Vorher rot vor der Nachbesserung; nachher grün.
- `apps/web/src/server/payroll/__tests__/storage.test.ts`: rät nach einem Speicherfehler zum
  erneuten Versuch und behält dessen Ursache; Ablehnungsgründe in der Meldung. Vorher rot vor der
  Nachbesserung; nachher grün.
- `apps/web/src/server/payroll/__tests__/action-result.test.ts`: loggt die technische Ursache
  eines abgebrochenen Uploads, nicht die fachliche. Vorher rot vor der Nachbesserung; nachher
  grün.
- Bedienprobe Chromium gegen eigenen Stack (Next, PostgreSQL, SeaweedFS, ClamAV, Redis, MailHog):
  Speicher während des Uploads gestoppt: Meldung, Verwerfen durch die Kanzlei, neuer Upload und
  Abgabe. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot (payroll-flow-db);
  nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `DOC-UPLOAD-JOURNAL-001`.

**Festlegung:** Offene Kanzleianlagen halten nur den Abschluss der Kanzleiprüfung auf. Das Verwerfen
kam hinzu, weil sonst ein nicht mehr auffindbarer Dateistand die Prüfung dauerhaft blockierte.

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
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: speichert einen Bruch als
  Angabe und belegt Anteil und Anschrift der nächsten Einladung unverändert vor. Vorher
  rot gegen den alten Stand; nachher grün.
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
  weist vor der Freigabe hin, wenn der PEP-Faktor 0 ist, und sperrt nicht. Vorher rot:
  Hinweis fehlt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  weist schon bei der Auswahl hin und verschwindet mit einer PEP-Bewertung. Vorher rot:
  Hinweis fehlt; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Hinweis, keine Änderung der Risikostufe.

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

- `packages/db/src/__tests__/dsgvo-contact-export.test.ts`: nennt ausgenommene Daten mit Grund
  und verlangt die Prüfung der Auditdaten. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  schreibt beim Anonymisieren eines Kontakts keine Klardaten in das Audit-Ereignis. Vorher
  von Anfang an grün (Verhalten stimmte, Beschreibung nicht); Gegenprobe mit Name und E-Mail im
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
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/tsa-form.test.tsx` und
  `apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts`: Vorbelegung bei Umgebungsvorgabe;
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
- `apps/web/src/components/gwg/__tests__/identity-suggestion-choices.test.tsx`: übernimmt nach
  einer Handeingabe nur noch angebotene Felder. Vorher rot gegen den alten Stand; nachher
  grün.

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
  trotz leer gelassener Empfänger- und Spezialdienstleisterzeile. Vorher rot:
  „Einwilligungsdaten konnten nicht gelesen werden.“; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts`: verwirft
  eine ausgefüllte Zeile ohne Namen nicht stillschweigend. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-editor.test.tsx`:
  verlangt in einer ausgefüllten Zeile einen Empfänger, in einer leeren nicht. Vorher
  rot; nachher grün.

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
  wenn die Benachrichtigung in der Datenbank scheitert. Vorher rot: { ok: false, error }
  statt { ok: true }; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### N29

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Fehlerbehandlung löschte das Paketobjekt, ohne zu prüfen, ob die
Abschlusstransaktion trotz Fehlermeldung gespeichert war.

**Änderung:** fail() setzt zuerst bedingt FAILED. Trifft das keine Zeile und steht der Auftrag mit
genau diesem Paket auf DONE, bleibt das Paket, überholte Pakete werden abgeräumt, das Ergebnis ist
DONE. Gelöscht wird nur nach gespeichertem FAILED; ist der Stand nicht feststellbar, bleibt das
Objekt liegen und wird protokolliert.

**Gegenprüfung:** Mit einem TCP-Proxy die Antwort auf das letzte COMMIT unterdrückt: Das Paket
bleibt erhalten, das Ergebnis ist DONE.

**Nachweis:**

- eigene Probe (nicht im Repo): TCP-Proxy: Antwort auf das letzte COMMIT geht verloren. Vorher rot
  mit altem Code: FAILED, Paketobjekt gelöscht, Zeile auf DONE; nachher grün.
- `apps/worker/src/jobs/__tests__/dsgvo-export-db.test.ts`, dsgvo-export.test.ts: ganze Dateien (4,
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
- `apps/web/src/server/poa/__tests__/poa-resend-db.test.ts`: bindet beim ersten Versand die
  neueste Fassung. Vorher Schutzfall, vorher und nachher grün; nachher grün.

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
  Finalisierung Datei und leeren Dokumentsatz. Vorher rot: Dokument ohne Datei blieb stehen;
  nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: entfernt den leeren
  Dokumentsatz, wenn der Speicher den Upload ablehnt. Vorher rot gegen den alten Stand;
  nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts`: räumt nach einem
  gescheiterten PUT nur eindeutig leere Dokumentsätze weg. Vorher rot: zwei Fälle; nachher
  grün.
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
  Word-Dateien gezielt statt unter den neuesten Dokumenten. Vorher rot: Abfrage ohne
  DOCX-Filter; nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: zeigt alle Revisionen und
  Prüfversuche eines Vorgangs. Vorher rot: expected … to contain 'Revision 0: ' (nur die letzten
  20 geladen); nachher grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: führt seitenweise zu jedem
  Vorgang. Vorher Absicherung des neuen Blätterns, vorher nicht rot; nachher grün.
- `apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx`: findet auch
  Belege jenseits der 200 neuesten über den Titel. Vorher Gegenprobe mit altem Code und
  altem Schema in eigener Kopie: rot; nachher grün.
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

**Änderung:** Benutzerverwaltung gibt offene Verläufe ohne verbleibenden Zugriff in derselben
Transaktion in den Teamkorb, je Verlauf mit Audit-Eintrag portal_inbox.thread_released. Der
Aufräumjob holt das alle sechs Stunden je Kanzlei nach (Altbestand, Vertraulichkeit, geänderte
Zuständigkeit, Betriebswege).

**Gegenprüfung:** Die Freigabe lief in der Transaktion des Entzugs und konnte sich mit einer
laufenden Antwort gegenseitig blockieren (40P01). Sie läuft jetzt nach dem gespeicherten Entzug in
Abschnitten zu 50; den Rest holt der Aufräumjob. Das Zuweisungsfeld folgt dem gespeicherten Stand
und nennt Personen „ohne Zugriff“ statt „Teamkorb“.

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

**Änderung:** Die Kanzleiansicht zeigt eine begonnene Übernahme mit Titel und Typ schreibgeschützt
und „Übernahme fortsetzen“. Abweichende Angaben werden mit Nennung der begonnenen Zuordnung
abgewiesen, eine nicht mehr fortsetzbare mit Hinweis auf die Ablehnung; die Fortsetzung wird nur bei
vorgemerktem Dokument zugesagt.

**Gegenprüfung:** Abbruch nach dem Journaleintrag, Neuladen und „Übernahme fortsetzen“ im Browser
bestätigt. Dabei gefunden: Jede Übernahme mit dem eingebauten Typ „GwG Nachweis“ endete mit
„Unerwarteter Fehler“, weil dessen feste 5 Jahre an den Speicher gingen, der individuelle Jahre nur
für GoBD zulässt. Behoben im gemeinsamen Uploadbaustein.

**Nachweis:**

- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: übernimmt eine Anlage mit
  Dokumenttyp der Schutzstufe GWG. Vorher rot; nachher 6/6 grün.
- `apps/web/src/server/documents/__tests__/resumable-upload.test.ts`: gibt individuelle Jahre
  nur für GOBD weiter. Vorher rot; nachher 16/16 grün.
- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: nennt nach dem Neuladen
  die begonnene Zuordnung und setzt genau sie fort. Vorher Altstand 3/3 rot; nachher grün;
  zusätzlich Bedienprobe.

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
- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: prüft
  keine Antworten, die nach dem Öffnen der Seite neu eingereicht wurden. Vorher rot vor
  der Nachbesserung: ungesehene Antworten galten als geprüft; nachher grün.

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
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: rechnet die
  Antwortfrist in Berliner Kalendertagen, auch über die Zeitumstellung. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### N44

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** isCompleted hieß „nicht ACTIVE“; Vermerke nutzten toISOString und die Personen-ID.

**Änderung:** Eigene Abzeichen für Laufend, Pausiert, Abgeschlossen und Abgebrochen. Neue Vermerke
nennen Berliner Zeit und den Namen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts`:
  vermerkt Pause, Abbruch und Wiederherstellung mit Berliner Zeit und Namen. Vorher rot in
  der Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.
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

- `apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts`: nennt
  eine Kampagne ohne Einreichungen als Hindernis. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `FORM-SCHEMA-SNAPSHOT-001`.

### N46

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Antworttext des n8n-Ziels wurde ungefiltert in die Meldung übernommen; PostgreSQL
lehnt U+0000 ab, und die Schleife über die Routen fing nichts ab.

**Änderung:** webhookVerificationError entfernt NUL-Zeichen, ebenso die gespeicherte Fehlermeldung
der n8n-Zustellung. Die Verbindungsprüfung fängt je Route ab und scheitert am Ende nur, wenn eine
Prüfung abbrach, nicht wenn ein Ziel den Test nicht besteht.

**Gegenprüfung:** NUL-Antwort und zweite Route gegen PostgreSQL geprüft; hält ohne Änderung.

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

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: speichert eine reine HTML-Mail als
  lesbaren Text ohne Markup. Vorher rot: bodyText leer; nachher grün.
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

**Änderung:** from/to sind Kalendertage in Europe/Berlin, Beträge stehen mit zwei Nachkommastellen
und Komma (negativ ohne Apostroph), Hinweis nennt document.upload und document.version.add, ZIP-Name
nach Berliner Tag (auch beim Sammeldownload). Zeitraumprüfung in exportRange ausgelagert.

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

- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert ein IMAP-Postfach nach der
  ersten Ablehnung und nennt die Zugangsdaten. Vorher rot: 2 statt 1 Anmeldung; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert ein Microsoft-Postfach und
  verlangt die erneute Verbindung. Vorher rot: 2 statt 1 Anmeldung; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/zugangsdaten-db.test.ts`: alle 3 Fälle.
  Vorher rot: replaceMailboxSecret is not a function; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx`: bietet nur der
  Administration das Ersetzen der Zugangsdaten an, ohne sie anzuzeigen. Vorher rot:
  „Zugangsdaten ersetzen“ fehlte; nachher grün.
- `packages/mail/src/__tests__/imap-abruf-db.test.ts`: pausiert nicht wegen eines Kennworts,
  das während des Laufs ersetzt wurde. Vorher rot: enabled false; nachher grün.

Regeln: `MAIL-INBOX-001`, `AUDIT-HASH-CHAIN-001`.

**Festlegung:** Pause schon nach der ersten Ablehnung (nicht „nach wenigen Fehlversuchen“), weil
jede weitere Anmeldung die Kontosperre näher bringt.

**Rest:** Microsoft 365 nur an der Attrappe geprüft, keine Liveabnahme.

### N50

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Eskalation und Zustellung liefen ohne Absicherung je Auftrag; der Kanzlei-Hinweis
verlangt per Trigger einen bestehenden Vorgang und riss bei gelöschtem Bezug den ganzen Lauf ab.

**Änderung:** Eskalation und Zustellung sind je Auftrag abgesichert, der Lauf endet danach als
Fehler. Fehlt der Vorgang (Fremdschlüsselverletzung), wird der Endstatus gespeichert und der Hinweis
am Mandanten angelegt. Mehrere Stapel laufen nur weiter, solange es Fortschritt gibt.

**Gegenprüfung:** Die Absicherung je Auftrag hält. Ein Rest blieb: 25 nicht beanspruchbare Aufträge
standen bei jedem Takt wieder vorn, der Lauf endete nach diesem Stapel, und keine Mail ging mehr
hinaus. Gescheiterte Aufträge lässt der Lauf jetzt in den folgenden Stapeln aus; höchstens acht
Stapel je Lauf bleiben.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/mail-outbox-isolation-db.test.ts`: erreicht hinter einem
  ganzen Batch nicht beanspruchbarer Aufträge die gesunden. Vorher rot: processed 2 statt
  providerAccepted 1; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-deliver.test.ts`: bearbeitet nach einem Batch,
  der ganz gescheitert ist, die Aufträge dahinter. Vorher rot; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-deliver.test.ts`: endet auch dann nach acht
  Batches, wenn jeder Auftrag scheitert. Vorher rot; nachher grün.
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

**Änderung:** Eine Höherstufung legt alle ungeschützten Versionen in einem Vorgang geschützt ab
(runJournaledUploads: alle prüfen und journalisieren, dann schreiben, ein Commit). Bei längerer
GoBD-Frist kommt die neueste Fassung als weitere Version hinzu und der Lock der übrigen wird
verlängert. Erneute Wahl des Typs holt früher höhergestufte Dokumente nach („Versionen sichern“).
Dialog, Audit (securedVersions), Regeln und Handbuch angepasst.

**Gegenprüfung:** Migration 20261222121003: Der Trigger lässt an zugeordneten Nachweisen genau den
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

**Festlegung:** Bei einer Höherstufung werden alle Versionen gesichert. Der Lock wird vor dem Commit
verlängert; scheitert danach der Commit, bleibt die längere Sperre bestehen. Eine geschützte
Altversion ohne Storage-Version führt zur Ablehnung.

**Rest:** Früher höhergestufte Dokumente mit ungeschützten Altversionen sichert kein Job
automatisch; dafür den Typ erneut wählen, auch als Auswahl.

### N53

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der XLSX-Leser kannte das Datumssystem 1904 nicht und hielt _D und _M im deutschen
Buchhaltungsformat für Tag und Monat. Offen waren zwei Fälle: Ein Erweiterungselement x15:workbookPr
setzte das Datumssystem 1904 wieder zurück, und reine Uhrzeiten und Dauern erschienen als Datum im
Jahr 1899 oder 1904.

**Änderung:** date1904 aus xl/workbook.xml verschiebt Datumszellen um 1462 Tage. _X und *X zählen im
Zahlenformat als Leerraum bzw. Füllzeichen, nicht als Datumsangabe.

**Gegenprüfung:** Nur das echte workbookPr zählt für date1904. Zellen mit reinem Zeitformat liefert
der Leser als Text wie 08:00 oder 40:30.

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

**Änderung:** Der Dialog zeigt Textdateien als Textknoten in <pre> (UTF-8 oder Windows-1252). Auge
und Dialog verwenden dieselbe Funktion previewKind. Detailseite und Portalliste bieten das Auge nur
noch für darstellbare Dateien an; TIFF, HEIC und SVG erhalten keines mehr.

**Gegenprüfung:** Auswahl nach dem gespeicherten Typ; Text und Markdown zeigen höchstens 500.000
Zeichen und nennen die Kürzung.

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

**Änderung:** Alle Ordneraktionen nehmen als erste Anweisung eine Advisory-Sperre je Kanzlei;
Löschen sperrt den Ordner, der Upload hält das Ziel mit FOR KEY SHARE. Ein partieller Unique-Index
lässt je Person nur einen laufenden Zeiteintrag zu; der zweite Start meldet „Es läuft bereits ein
Timer. Bitte die Seite neu laden.“

**Gegenprüfung:** Migration 121001 zusätzlich mit vier laufenden Einträgen einer Person ausgeführt
(zurückgerollt): Jeder ältere endet mit dem Beginn des nächsten.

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
  Ergebnis einer zuständigen Person einmal an. Vorher Gegenprobe in eigener Kopie mit dem Stand vor
  der Behebung: 4 von 5 Fällen rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/__tests__/rechercheergebnis-angebot.test.tsx`:
  bietet das Einreichen nur an, wo der Server es zulässt. Vorher neu, kein eigener
  Rot-Lauf festgehalten; nachher grün.

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Ergebnisse zu einer archivierten Subsumtion werden mit einem Hinweis abgelehnt.
Einreichen darf, wer an der Markierung oder am Ticket zuständig ist oder Schreibrecht am Mandanten
hat.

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
  zeigt einen anonymisierten Mandanten als neutralen Knoten und bleibt bearbeitbar. Vorher
  rot: Dienst 1 Fall, Name im Vermerk 1 Fall, alte Datenbankregel 1 Fall; nachher grün.
- Bedienprobe im Browser (eigener Entwicklungsserver, eigene Datenbank): Verknüpften Mandanten
  anonymisiert: neutraler Knoten, alter Name nicht im Seiteninhalt, Speichern mit und ohne den
  Knoten gelingt. Vorher nicht erneut im Browser am alten Stand gelaufen; nachher grün.

Regeln: `MANDATE-STRUCTURE-001`.

**Festlegung:** Neutraler Knoten „Anonymisierter Mandant“.

**Rest:** `MS/__tests__/service.test.ts` schrieb das alte Verhalten fest („does not expose historical
labels…“); der Fall prüft jetzt den neutralen Knoten, weil die Festlegung das verlangt.

### N60

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nur die Erstanalyse übergab der Engine die Person; Neu analysieren und KI-Vertiefung
liefen ohne persönliche Kuratierung.

**Änderung:** Alle drei Läufe nennen die auslösende Person. Der Auftrag der KI-Vertiefung trägt
dafür deren ID, weiterhin keinen Sachverhalt.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/engine-nutzer.test.ts`: nennt der Engine bei allen drei
  Läufen die auslösende Person. Vorher Gegenprobe in eigener Kopie, nutzer in reanalyze.ts
  entfernt: rot; nachher grün.
- `apps/web/src/server/jobs/__tests__/risk-analyse-queue.test.ts`: Auftrag enthält die Person.
  Vorher keine eigene Gegenprobe; nachher grün.
- `apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts`: Engine-Aufruf mit Person. Vorher
  Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 1 von 14 Fällen rot; nachher grün.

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
  Word-Dokument als Text stehen, unverändert. Vorher Gegenprobe in eigener Kopie mit dem Stand
  vor der Behebung: 8 von 33 Fällen rot, darunter der Import einer echten Word-Datei; nachher grün.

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
  Herkunft und Vertraulichkeit. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der Behebung: 8
  von 14 Fällen rot; nur die Ablehnung alter Adressen entfernt: 1 Fall rot; nachher grün.
- `apps/web/src/lib/__tests__/route-download.test.ts`: sends a payload as a POST body
  instead of the URL. Vorher keine eigene Gegenprobe; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/export-panel.test.tsx`:
  überträgt 1000 von 1001 Markierungen außerhalb der Adresse. Vorher Gegenprobe in eigener
  Kopie mit dem Stand vor der Behebung: rot, wegen fehlender Farbfunktion schon vor dem Klick;
  nachher grün.

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`, `RISK-CONFIDENTIAL-ANALYSIS-001`.

### N63

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die gewählte Farbe wurde gespeichert, Text, Liste und Berichte färbten aber nur nach
Herkunft.

**Änderung:** Eine gemeinsame Funktion bestimmt die Farbe: streitig vor eigener Farbe vor
Herkunftsfarbe. Text, Liste, Exportauswahl, Word und PDF nutzen sie; die Legende erklärt es.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/marking-style.test.ts`:
  zeigt bei eigenen Markierungen die gewählte Farbe. Vorher Gegenprobe in eigener Kopie mit
  dem Stand vor der Behebung: 1 von 12 Fällen rot; nachher grün.
- `apps/web/src/server/risk/export/__tests__/report-model.test.ts`: übernimmt die Farbe der
  Markierung in Text und Tabelle. Vorher Gegenprobe in eigener Kopie mit dem Stand vor der
  Behebung: Herkunftsfarbe statt #a855f7; nachher grün.

Regeln: `RISK-ARCHIVE-SNAPSHOT-001`.

**Festlegung:** Die eigene Farbe übersteuert die Herkunftsfarbe; „streitig“ geht beiden vor. Die
Legende erklärt die Reihenfolge.

### N64

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formularübertragung macht aus jedem Zeilenumbruch zwei Zeichen, das Eingabefeld
zählt eines. Die Kanzlei kürzte danach still, das Portal wies ab. Dieselbe Ursache traf alle übrigen
mehrzeiligen Formulare der Konsole.

**Änderung:** Alle 14 TCMS-Aktionsdateien lesen ihr Formular über server/tcms/formulardaten.ts, das
Zeilenumbrüche einheitlich als LF zählt. Gekürzt wird nie mehr; zu lange Texte sind ein Feldfehler,
und der Dienst wird nicht gerufen.

**Gegenprüfung:** ParseFormData liefert Texte überall mit LF-Umbrüchen; für Formulare ohne
parseFormData gibt es formText und formEntries. Die eigene Hülle server/tcms/formulardaten.ts ist
entfallen. Gekürzt wird im Tax-CMS nie; zu lange Texte sind ein Feldfehler, und der Dienst wird
nicht zum Speichern gerufen. Terminwunsch, Service-Rückmeldung, Bescheid-Erläuterung,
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
- `apps/web/src/app/portal/(protected)/appointments/__tests__/actions-access.test.ts`: Notiz an
  der Höchstlänge mit Zeilenumbrüchen. Vorher rot: 1 Fall; nachher grün.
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
- `apps/web/src/server/tcms/__tests__/aktion.test.ts`: N65: gestörtes Lesen vor dem Schreiben
  ist „nicht erreichbar“, danach und beim Schreiben offen. Vorher rot: im selben Lauf;
  nachher grün.
- `apps/web/src/server/tcms/durchfuehrung/__tests__/nachweis-aktion.test.ts`: offener Ausgang: kein
  „nicht angehängt“. Vorher rot: 9 failed | 47 passed (mit portal-aktionen.test.ts); nachher grün.

Regeln: `TCMS-DIENST-001`, `TCMS-NACHWEIS-001`.

**Festlegung:** 5xx auf einen Schreibzugriff ist ein offener Ausgang; Leitfaden und Test
angeglichen.

### N66

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Jeder Start der Kettenprüfung begann beim ersten Eintrag; die erreichte Stelle ging
verloren.

**Änderung:** Nach dem Zeitbudget oder einer Störung setzt „Prüfung fortsetzen“ an der letzten vom
Dienst bestätigten Position fort und zählt die Einträge zusammen; „Von vorn prüfen“ beginnt neu.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/tcms/__tests__/audit.test.tsx`: Fortsetzung über das
  Zeitbudget hinaus (5 Fälle, auch Bruch hinter der ersten Grenze und unbrauchbarer
  Zustand). Vorher rot: 5 failed | 14 passed; nachher grün.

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

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx`:
  § 153 nach „Weitere Klärung“: Folgeentscheidung ohne Vorauswahl, Rückmeldung bleibt
  stehen. Vorher rot: 1 failed | 15 passed; nachher grün.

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
  nach einer Übergabe Zuständigkeit, Frist und Stand aus den Props. Vorher rot in der
  Gegenprobe (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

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

**Festlegung:** Kacheln und Listen zeigen den für die Person sichtbaren Bestand.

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
  Ausweistyp, Person, Angaben und Dateien nach einer Ablehnung. Vorher rot gegen den
  Altstand; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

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
- `apps/web/src/app/staff/(protected)/clients/__tests__/create-client-actions.test.ts`: lehnt
  einen Namen ab, den Bearbeitung und Portal nicht mehr annehmen. Vorher rot gegen den
  alten Stand; nachher grün.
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

**Festlegung:** 90 Tage, abgebrochene zählen nicht im Nenner.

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
  auch bei zwei gleichzeitigen Anlagen derselben E-Mail nach. Vorher grün (vor der Sperre
  nicht nachstellbar); nachher grün.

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
- `apps/web/src/__tests__/redirect-location.test.ts`: behält das Rücksprungziel beim
  Zurückleiten auf die Anmeldung. Vorher rot; nachher grün.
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

- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts`: erhält
  ein nicht entschlüsselbares Passwort beim Ändern anderer Felder. Vorher rot: Zustand
  fehlte, Passwort leer; nachher grün.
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

**Änderung:** Neuer Helfer isModeTenantModuleEnabled in packages/db. Bei „Aus“ laufen Statuswechsel
und Audit weiter, Hinweise entfallen.

**Gegenprüfung:** Beide Jobs halten. Weiterer Einstieg derselben Ursache: Wird eine schon versandte
Vollmacht bei ausgeschaltetem Modul unterschrieben, ging POA_SIGNED mit gesperrtem Link hinaus. Nach
der Festlegung entfällt auch dieser Hinweis; Status und Nachweis bleiben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts`: schreibt bei
  ausgeschaltetem Vollmachtsmodul mit Ansprechpartner / freier Unterzeichnerin nur Status und
  Nachweis. Vorher rot: Hinweis POA_SIGNED vorhanden; nachher grün.
- `apps/worker/src/jobs/__tests__/invoice-overdue-check-db.test.ts`, poa-expiry-check-db.test.ts:
  Modul aus. Vorher rot in der Gegenprobe (Quelle auf HEAD): notified 1; nachher grün.

Regeln: `INV-DUE-OVERDUE-001`, `POA-LIFECYCLE-001`.

**Festlegung:** Bei abgeschaltetem Modul laufen die Statuswechsel weiter, Hinweise entfallen.

**Rest:** Die Kanzlei erfährt von einer Unterschrift bei ausgeschaltetem Modul nur noch aus
Vollmachtenliste und Protokoll.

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
- `packages/db/src/__tests__/n8n-bestand-migration.test.ts`: übernimmt die letzte Erneuerung
  des Rückkanal-Tokens aus dem Protokoll. Vorher neu mit der Migration; nachher grün.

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
  Zustellungen ab und setzt die Verifikation zurück. Vorher grün (Verhalten unverändert, belegt den
  Text); nachher grün.

**Festlegung:** Nur Dokumentation geändert.

**Rest:** Reine Textänderung; geprüft durch Abgleich mit ADR 0013, dem Code und Prettier.

### N89

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Host-Prüfung lief vor der Lease-Logik; ihr Fehler landete im Abfang für
Datenbankfehler und wurde nur protokolliert.

**Änderung:** Eigener Fehlertyp TsaHostError. audit-anchor speichert ihn wie einen TSA-Fehler als
DELAYED mit Fehlertext und wachsender Wartezeit. Datenbankfehler beim Lesen der Einstellung starten
weiterhin keine Wartezeit.

**Gegenprüfung:** Im Produktionsmodus mit nicht auflösbarem Host gegen PostgreSQL geprüft: DELAYED
mit Fehlertext und Wartezeit; ein Datenbankfehler startet keine Wartezeit.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/audit-anchor-host-check-db.test.ts`: ganze Datei (2). Vorher rot
  in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`.

### N90

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Bei leerer Trefferliste kehrte der Job zurück, bevor er den Marker schrieb.

**Änderung:** Der Marker wird je Kanzlei geschrieben, sobald mindestens einer ihrer Feeds abgerufen
wurde, auch ohne neue Einträge. Der manuelle Abruf folgt derselben Regel.

**Gegenprüfung:** Mit echtem Parser, Job und PostgreSQL geprüft: Auch ein leerer, erreichbarer Feed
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

**Änderung:** Drei Variablen in Env-Schema (web- und worker-Profil, leer = Vorgabe), Compose,
.env.example und turbo.json aufgenommen; der Job liest das geprüfte Env.

**Gegenprüfung:** Die Archivseite der Administration nannte fest 90 Tage. Sie zeigt jetzt
AUDIT_ARCHIVE_MIN_AGE_DAYS; der app-Container erhält den Wert. Regeltext ergänzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/archive/__tests__/page-db.test.tsx`: nennt das
  eingestellte Mindestalter der Auslagerung (30 Tage, 1 Tag). Vorher rot; nachher grün.
- `scripts/tests/worker-env-compose.test.mjs`: Einstellungen der Audit-Archivierung: app erhält das
  Mindestalter. Vorher rot; nachher grün.
- `packages/config/src/__tests__/env-audit-archive.test.ts`: 9 Fälle. Vorher rot: 9 von 9; nachher
  grün.
- `apps/worker/src/jobs/__tests__/audit-rotate*.test.ts`: 37 Fälle. Vorher nicht gemessen; nachher
  grün.

Regeln: `AUDIT-ARCHIVE-001`.

**Festlegung:** Einstellbar. Grenzen: 1–3650 Tage, 1–50000 Einträge. HARD wird weiter mit Warnung
wie SOFT behandelt.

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

**Änderung:** sync-contract-redteam läuft in guard:tcms-contract, die Python-Tests (auf unittest
umgestellt, kein pytest nötig) in test:ops. Neuer Guard meldet nicht aufgerufene Testdateien unter
scripts/ und nicht geprüfte Shell-Skripte. shellcheck erfasst scripts/ci, scripts/release und
packages/db/scripts.

**Nachweis:**

- `scripts/tests/testaufrufe-ci.test.mjs`: zusätzliche Testdatei und zusätzliches Shell-Skript ohne
  Aufruf (Linux-Kopie). Vorher rot, nennt beide Dateien; nachher ohne sie grün.
- `scripts/tests/test_provision_signal_llm.py`: python:3.12-slim ohne Netz; Gegenprobe mit
  abgeschwächtem tar-Filter. Vorher Gegenprobe rot (13 Tests, 1 Fehler); nachher unverändert: 13
  Tests, OK.
- `scripts/tests/sync-contract-redteam.test.mjs`: über pnpm guard:tcms-contract. Vorher nicht
  gemessen; nachher grün, 21 Tests.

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
- `packages/evidence/src/__tests__/service-verifychain.test.ts`: vorhandenes Token gilt im
  lokalen Modus nie als bestätigt. Vorher mit der Umsetzung ergänzt, kein eigener roter Lauf
  notiert; nachher grün.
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

**Änderung:** Löschen gehört zum Ergebnis: Ablehnung ergibt fail mit Pfad des liegengebliebenen
Testobjekts; Lese- und Löschfehler werden beide genannt.

**Nachweis:**

- packages/storage/scripts/deploy-readiness.ts gegen eigenes SeaweedFS, vorgeschalteter Proxy lehnt
  DELETE mit AccessDenied ab: storage:roundtrip. Vorher alter Code: ok; nachher neuer Code: Fehler,
  nennt Ursache und Testobjekt; ohne Proxy ok.
- `packages/storage/src/__tests__/deploy-readiness.test.ts`: 5 Fälle. Vorher rot: 2 von 5, status ok
  trotz AccessDenied; nachher grün.

**Festlegung:** fail statt warn, weil der Dateikopf Schreiben, Lesen und Löschen zusagt.

### N97

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Feed-Parser ließ Codepunkt 0 und einzelne Surrogate durch; ein abgelehnter Eintrag
verwarf den ganzen gemischten Stapel, in der Kennung schon die Dublettensuche.

**Änderung:** Der Parser ersetzt &#0; und einzelne Surrogate durch das Ersatzzeichen, entfernt rohe
NUL-Zeichen und teilt beim Kürzen keine Surrogatpaare. Lehnt PostgreSQL einen Stapel wegen des
Inhalts ab, speichert storeTaxNewsItems die Einträge einzeln.

**Gegenprüfung:** Feed mit &#0; in Titel und Kennung über den echten Job in PostgreSQL gespeichert:
alle drei Einträge und Hinweise vorhanden, auch die der zweiten Kanzlei.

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

**Rest:** Die beiden fibu-Dateien hashen weiter im Haupt-Thread; sie gehören zur Prüfung des
fibu-Moduls.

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

**Änderung:** Eigener Router für Uploads mit inFlightReq 6 je Host, tmpfs 320 MB, mem_limit 512 MB.
Weitere gleichzeitige Uploads erhalten 429 statt 500.

**Gegenprüfung:** Traefik-Teil unverändert; die Meldung in den Formularen steht unter Zusatz 3.

**Nachweis:**

- Isolierter Traefik v3.7.19: 4 bis 9 gleichzeitige Uploads, HTTP/1.1 mit und ohne Content-Length,
  HTTP/2, gefälschte Kennung, andere Host-Schreibweisen. Vorher alt: bei 4 Uploads zwei Fehler (500,
  Verbindungsabbruch); nachher neu: 6 mit 200, jeder weitere abgewiesen, Portal zählt getrennt, kein
  Speicherabbruch.
- Isolierter Traefik v3.7.19: Download 400 MB über HTTP/1.1 und HTTP/2. Vorher alt: Abbruch nach 21
  Byte; nachher neu: vollständig.
- Chromium über HTTP/2: 9 Uploads per fetch. Vorher nicht gemessen; nachher 6 mit 200, 3 mit
  lesbarem Status 429, zweimal gleich.

**Festlegung:** Ablehnung mit 429 statt Warten: Traefik kann hier nicht einreihen.

**Rest:** Sechs langsame Anfragen, auch ohne Anmeldung, können die Uploads eines Hosts bis zu 300 s
belegen; vorher genügten dafür weniger. Eine Grenze je IP wie in der nginx-Vorlage würde Büros mit
gemeinsamer Adresse treffen und ist nicht gesetzt.

### N102

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der postgres-Aufruf setzte kein jit; die Kosten der RLS-Funktionen treiben kurze
Abfragen über die JIT-Schwelle.

**Änderung:** -c jit=off im postgres-Aufruf, in day-2-operations.md mit Prüfbefehl für
Bestandsinstallationen beschrieben.

**Nachweis:**

- Eigener Stapel, Postgres aus der Compose-Datei: SHOW jit. Vorher nicht gemessen; nachher off.
- `scripts/tests/netztrennung-compose.test.mjs`: jit=off. Vorher rot: Parameter fehlt; nachher
  grün.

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

- `apps/web/src/server/gwg/__tests__/control-list.test.ts`: loads only the listed fields of a
  check, never its risk answers or free text. Vorher rot gegen den alten Stand; nachher
  grün.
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

- `apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts`: reads the file only
  after the transaction with permission, source and audit has ended. Vorher rot gegen den
  alten Stand; nachher grün.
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

**Änderung:** Beide Zweige und die nur dort genutzten Variablen sind per Vorwärtsmigration und in
der kanonischen SQL-Quelle entfernt. Ein Strukturtest vergleicht die in der Funktion behandelten
Tabellen mit den Tabellen, an denen der Trigger hängt.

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

**Ursache:** Der Workflow-Versand hatte eine eigene Umwandlung neben renderSafeMarkdown.

**Änderung:** Der Schritt nutzt renderSafeMarkdown samt Maskierung der Variablen und
Klartextfassung, markdownToInlineHtml ist entfernt.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: speichert und sendet
  Fettdruck, Liste und Link wie der zentrale Versand. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 1 Fall; nachher grün.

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

**Änderung:** Die Ausnahme semver@6.3.1 ist aus pnpm-workspace.yaml und der Soll-Liste entfernt; der
Guard verlangt jetzt, dass jede Ausnahme im Lockfile vorkommt.

**Nachweis:**

- Linux-Kopie mit wieder eingetragener Ausnahme semver@6.3.1 in Workspace-Datei und Soll-Liste:
  check-pnpm-supply-chain.sh. Vorher rot: steht nicht im Lockfile; nachher ohne sie OK.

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

- `apps/web/src/app/api/health/detail/__tests__/route.test.ts`: Tax-CMS: ohne Dienst kein
  Eintrag; konfiguriert mit Status, gestört 503. Vorher rot: 3 failed | 35 passed (mit
  Integrationsseite); nachher grün.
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
- `apps/web/src/server/tcms/__tests__/abruf.test.ts`: Objektspeicher gestört: eigenes Ergebnis
  statt Ausnahme. Vorher nicht einzeln rot gelaufen; ergänzt den roten Routentest darüber; nachher
  grün.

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

- `apps/web/src/server/payroll/__tests__/action-surfaces.test.ts`: zählt jede Aktion genau
  einmal gegen das Schreiblimit. Vorher rot: der zweite Guard-Aufruf ließ die Speicherung
  scheitern (expected { ok: false } to match object { ok: true }); nachher grün.
- Ablaufprobe mit echtem Redis: 60 Speicherungen möglich, danach „Zu viele Aktionen.“: eine Zählung
  je Speicherung. Vorher Gegenprobe mit altem Code und altem Schema in eigener Kopie: rot
  (action-surfaces); nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

### N118

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der manuelle Abruf legte jeden Eintrag in eigener Transaktion an und verließ sich bei
bekannten auf den Unique-Fehler.

**Änderung:** Worker und manueller Abruf speichern über storeTaxNewsItems (bekannte Einträge vorab
filtern, Rest gebündelt mit skipDuplicates).

**Gegenprüfung:** Gebündeltes Speichern über storeTaxNewsItems in Worker und manuellem Abruf
geprüft; hält ohne Änderung.

**Nachweis:**

- `apps/web/src/server/tax-news/__tests__/fetcher-db.test.ts`, fetcher.test.ts: ganze Dateien (2, 4).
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
  erkennt dieselbe Markierung. Vorher kein Rot-Lauf: Redundanz ohne Verhaltensänderung; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts`:
  verbliebene Guards. Vorher angepasst, die Fälle prüften ungenutzte Guards; nachher grün.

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
- `apps/web/src/components/__tests__/payroll-action-form.test.tsx`: behält die Angaben und
  setzt einen angefangenen Upload fort. Vorher rot gegen den Altstand: Kennung des Uploads nach
  fehlender Antwort verloren; nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `TCMS-DIENST-001`.

**Festlegung:** reset ist die Vorgabe. keep nur für Formulare, deren Felder gespeicherte Werte
zeigen; einmalige Angaben und Bestätigungen gehören in reset.

### N122

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Zwei Reste blieben stehen: elsterConfig las die Umgebung beim Import, obwohl alle
Aufrufer getElsterConfig() nutzen; runWithRequestId wurde nur noch von Tests aufgerufen und hielt
einen eigenen Speicher neben dem von Next.

**Änderung:** Zuerst lockGwgOnboardingUploadTx und meldungsAnlagenZuordnen samt Tests und
Katalogverweisen entfernt, danach die übrigen ungenutzten Exporte. Eine Erreichbarkeitsanalyse ab
allen Einstiegen zählt 78 entfernte Deklarationen in 60 Dateien; übrig sind nur Testrücksetzer,
Guard- und Registerdaten, Schema-Begleittypen, das dokumentierte Skript migrate-invite-v2-audit.ts
und Code des fibu-Moduls. Schutzaussagen der gelöschten Tests stehen jetzt an den laufenden
Einstiegen.

**Gegenprüfung:** Beide samt Re-Export entfernt. Die Log-Tests laufen jetzt gegen den echten
Request-Speicher von Next. Erreichbarkeit und Exporte erneut bestimmt: übrig sind Testrücksetzer,
Guard- und Registerdaten, Begleittypen und Code des fibu-Moduls.

**Nachweis:**

- `packages/config/src/__tests__/env-profiles.test.ts`: ELSTER-Umgebung über getElsterConfig().
  Vorher grün; nachher grün.
- `apps/web/src/server/__tests__/log-context.test.ts` und log-request-error.test.ts: Request-ID aus
  dem Next-Speicher. Vorher grün mit eigenem Speicher; nachher grün.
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

**Änderung:** Je eine Fassung für Token-Hash (server/auth/token-hash.ts), Seitenparameter
(lib/list-page.ts), freien Rasterplatz (grid-layout-geometry.ts), Beschriftungen
(lib/domain-labels.ts, @taxtronik/gwg/id-document-labels), Anlagenauswahl der Mandantenpost, Bindung
der n8n-Zugangsdaten und die Normalisierung der GwG-Vergleichswerte
(server/gwg/snapshot-normalize.ts). safeStaffReturnTo war schon in lib/return-to.ts zusammengeführt.
Der Portalabruf von Anlagen prüft die Freigabe jetzt an derselben Stelle wie die übrigen
Bedingungen.

**Gegenprüfung:** Je eine Fassung: @taxtronik/db/uuid, lib/list-page.ts, hashToken,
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
  Redis. Vorher grün; nachher grün.

Regeln: `AUDIT-RFC3161-ANCHOR-001`, `GWG-RISK-REVIEW-001`, `GWG-SELF-ONBOARDING-001`,
`DOC-PORTAL-SHARING-001`.

### N124

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nach Umstellungen blieben ungenutzte Speicher- und Einstellungsfunktionen samt
Attrappen und Doku stehen.

**Änderung:** Entfernt: commitDocumentFromBytes, commitBytesWithTier, getBucketForClassification,
writePortalInboxRetention, writeSmtpConfig, deleteSmtpConfig, writeMailDispatch und weitere
ungenutzte Einzel-Schreibvarianten der Einstellungen mit Re-Exporten, Attrappen, Kommentaren und
Verweisen in ADR 0005 und FEATURES.md.

**Gegenprüfung:** Repoweite Suche nach allen genannten Namen ohne Treffer, keine weiteren
ungenutzten Exporte in den betroffenen Modulen.

**Nachweis:**

- packages/storage, packages/mail, apps/web/src/server/settings (Suiten): Typprüfung und betroffene
  Suiten. Vorher entfällt (toter Code); nachher grün: storage 113, mail 300, Einstellungen im
  Web-Lauf.

### N125

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Spalte, Lesezweig und Anzeige für einen Stundensatz je Zeiteintrag waren angelegt, eine
Eingabe gab es nie.

**Änderung:** Lesezweig, Tabellenspalte in der Anzeige und Zusage in FEATURES.md und Regel sind
entfernt; es gilt der Satz aus dem Formular. Die Datenbankspalte bleibt ungenutzt stehen. Stunden
und Satz stehen auf Rechnung und Seite in deutscher Schreibweise.

**Nachweis:**

- `apps/web/src/server/invoicing/__tests__/create-draft.test.ts`: ein Satz für alle Einträge,
  Einzel- und Sammelposition. Vorher rot: netAmount 194.21 statt 204 (eigener Satz 96,50 wurde
  verwendet); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/billing/__tests__/page-db.test.tsx`: Tabelle ohne
  Spalte Stundensatz. Vorher rot: fünfte Spalte „Stundensatz“ mit „Default“; nachher grün.
- `apps/web/src/server/invoicing/__tests__/time-billing.test.ts`: „120,00 €/Std.“ und „0,42 Std.“ in
  der Positionsbeschreibung. Vorher rot: 120.00 €/Std.; nachher grün.

Regeln: `INV-TIME-ENTRY-CLAIM-001`.

**Festlegung:** Die Zusage und die Anzeige entfallen. Die Spalte bleibt vorerst ungenutzt stehen,
damit das vorige Release mit der neuen Datenbank weiterläuft; sie kann in einem späteren Release
entfallen.

**Rest:** Die Spalte `time_entry.hourly_rate` entfällt erst in einem späteren Release.

## Zusätzliche Funde während der Behebung

### Z1: Deaktivieren eines Kontos nennt offene Zuständigkeiten nicht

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

### Z2: Deaktivierte Person fehlt in Telefonzetteln und Auswahllisten

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Auswahllisten enthalten nur aktive Personen; eine gespeicherte deaktivierte Person
fehlte darin und wurde durch leere oder falsche Vorbelegung ersetzt.

**Änderung:** Telefonzettel nennen die Person als „nicht mehr wählbar“, auf der Seite und in der
Akte. Die Übernahme als Wiedervorlage verlangt dann eine ausdrückliche Auswahl. Das Postfach hatte
die Behebung der Postfachbefunde bereits gelöst.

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

### Z3: Anmeldung verliert nach widerrufener Sitzung das Ziel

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
- Einmaliger Aufruf: alle 153 Kanzleiseiten mit widerrufener Sitzung aufgerufen, nicht als
  dauerhafter Test abgelegt. Vorher nicht gemessen; nachher 153 passed.
- `apps/web/src/__tests__/anmeldeziel-guard.test.ts`: wörtliche Umleitung zur Anmeldung ohne Ziel.
  Vorher Strukturtest fehlte; der Stand vor der Behebung enthielt 26 solche Dateien; nachher grün: 2
  passed.

Regeln: `ACCESS-TENANT-RLS-001`.

**Rest:** Nicht im Browser geprüft; belegt durch Aufrufe der echten Seiten- und Aktionsmodule.

### Z4: Entwicklungsserver protokolliert Kennwörter aus Server-Actions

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

### Z5: Abmelde-Route liest das Token ohne Widerrufsprüfung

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

### Z6: Anmeldung ohne Hashvergleich bei erschöpftem Kontingent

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

### Z7: Portal zeigt nach Profilwechsel in einem anderen Tab den falschen Mandanten

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Portal-Sitzung gilt für alle Tabs. Bei einem Klick auf einen Link behält Next das
Portal-Layout samt Mandantenname und ShownClientProvider und rendert nur die Seite, nach einem
Profilwechsel in einem anderen Tab also für den neuen Mandanten. Die Seite nannte ihren Mandanten
nicht; Formulare sendeten den des Layouts. Der Abgleich des Pakets kannte nur den Mandanten, nicht
den Kontakt, griff nicht bei notFound() und half nicht, wenn im alten Tab das schon aktive Profil
gewählt wurde.

**Änderung:** Neue Hülle portalPage (components/portal-page.tsx) nennt für jeden Rückgabezweig den
Mandanten der Sitzung, mit der die Seite gerendert ist. ShownClientPage
(components/shown-client.tsx) vergleicht ihn im Browser mit dem Layout: Bei Abweichung oder
fehlender Angabe steht statt der Seite „Mandantenprofil gewechselt“ mit „Seite neu laden“, sonst
senden Formulare den Mandanten der Seite. Alle 25 Portalseiten außerhalb von taxone nutzen die
Hülle. Der serverseitige Abgleich ist unverändert; SHOWN_CLIENT_FIELD, shownClientOf,
PROFILE_SWITCHED, ShownClientProvider, useShownClientId, ShownClientField und guard.shownClientId
behalten Namen, Aufruf und Text.

**Gegenprüfung:** Hülle und Abgleich des Pakets am echten Einstieg bestätigt. Nachgebessert: Layout
und Seite vergleichen Mandant und Kontakt; portalPage fängt notFound() der Seite ab und zeigt unter
fremdem Layout den Hinweis, bei passendem Layout weiter 404; switchPortalProfileAction lädt bei
schon aktivem Profil das Layout neu; Benachrichtigungen und Widerruf vergleichen zusätzlich den
Kontakt. Namen, Aufruf und Text der auch von den fibu-Seiten genutzten Bausteine sind unverändert,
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

**Rest:** Die Seiten unter portal/(protected)/taxone gehören zum fibu-Modul und haben diesen Schutz
noch nicht.

### Z8: Angefangene Belege bleiben nach dem Abmelden im Browser

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Beleg-Editor von taxone legt angefangene Eingaben bis zu 14 Tage in localStorage ab
und überlässt das Räumen der Host-Anwendung. Das Portal rief clearEditorStashes nirgends auf; beide
Abmeldeknöpfe sandten nur das Formular. Nach der Behebung blieb eine Lücke: Solange das nachgeladene
Paket zum Anhalten offener Editoren nicht da war oder nicht geladen werden konnte, legte der Editor
seinen Stand beim Verlassen der Seite nach dem Räumen erneut ab.

**Änderung:** LogoutForm (components/browser-data.tsx) räumt vor dem POST localStorage und
sessionStorage nach einer Positivliste (lib/browser-data.ts) und hält das Abmelden auch bei
gesperrtem Speicher nicht auf. Sie steht in der Portal-Seitenleiste, im Nutzermenü und in der
Kanzlei-Seitenleiste. BrowserDataOwner im Portal-Layout merkt sich den Kontakt und räumt, wenn ein
anderer Kontakt oder ein anderes Profil den Browser übernimmt (Ablauf, Widerruf); dieselbe Person
behält ihren Stand. Offene Editoren in anderen Tabs hält das storage-Ereignis über
clearEditorStashes an.

**Gegenprüfung:** LogoutForm räumt beim Absenden und beim Verlassen der Seite (pagehide,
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

### Z9: Datenbank gibt Portalkontakten alle Termine der Kanzlei frei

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
der Code (Seite und Route laden es nicht).

### Z10: Zeilensperren ohne passende UPDATE-Policy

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

### Z11: Browserabläufe zu Postfach und Portalantwort nicht belegt

Behoben, in der Gegenprüfung nachgebessert.

**Änderung:** Der Schritt zur Portalantwort lief unverändert im Browser grün. Ergänzt: Zuweisung
nach „Übernehmen“ und ein Test mit echten Anlagen. Der Barrierefreiheitsschritt war je nach Ladezeit
rot, weil der Zähler der Glocke nur 3,8:1 Kontrast hatte; behoben.

**Nachweis:**

- `apps/e2e/tests/18-portal-inbox.spec.ts`: beide Tests. Vorher ursprüngliche Fassung 1/1 grün;
  nachher 2/2 grün, im Endstand dreimal.

Regeln: `PORTAL-INBOX-SUBMISSION-001`.

**Rest:** Lokal mit Chromium 1259 statt des in CI verwendeten Builds 1255.

### Z12: Anwendung und Datenbank urteilen beim Identitätsnachweis verschieden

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
  Kanzleizeit, unabhängig von der Zeitzone der Sitzung. Vorher rot: Etc/GMT+12, Tag -1;
  nachher grün.
- `apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts`: misst eine bereits
  freigegebene Prüfung nicht nachträglich an den Satzregeln. Vorher rot im Zwischenstand der
  eigenen Funktion; nachher grün.

Regeln: `GWG-ACTIVATION-GATE-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Der Gleichstand gilt für Ausweis und Rechtsträgerangaben. Vollständigkeit von
Risiko, Personendaten, Registerbelegen und PEP-Abgleich prüft weiter nur die Anwendung; das steht
jetzt in den Regeln.

**Rest:** gwg-gate-db.test.ts und Migration 20261222103002 gelesen, nicht verdoppelt; Suite läuft
mit.

### Z13: Kein Register der Tabellen mit Personenbezug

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

- `apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts`: kennt für jede
  verbundene Tabelle eine Entscheidung. Vorher rot in der Gegenprobe mit neuer Tabelle
  zz_probe_tabelle; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts`: kennt für jede Spalte
  einer anonymisierten Tabelle eine Entscheidung. Vorher rot in der Gegenprobe mit neuer Spalte
  client_reminder.zz_freitext; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest.
  Vorher rot: Name nach bestätigter Anonymisierung noch in 16 Tabellen, u. a. client_consent,
  request, request_response, workflow_item, workflow_email_recipient; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  bietet ein früher anonymisiertes Mandat mit Resten zum Nachlauf an und schließt ihn
  ab. Vorher rot: Nachlauf nicht vorhanden; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  lässt Anforderungen mit eigener Löschfrist und feste Nachweise unverändert. Vorher nach
  der Behebung ergänzt; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/nachlauf-button.test.tsx`:
  führt den Nachlauf erst nach Bestätigung aus und zeigt eine Ablehnung. Vorher neu;
  nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest.
  Vorher rot: { form_submission: 1 } mit Namen im Formularnamen; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  erkennt einen Rest in jeder einzelnen Spalte des Nachlaufs. Vorher neu, Code war richtig;
  ohne einen Filtereintrag rot; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts`:
  ersetzt bei einem vertraulichen Mandat auch dann alles, wenn eine nicht zugeordnete
  Partnerin bestätigt. Vorher neu, von Anfang an grün; nachher grün.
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

### Z14: Lohnanlagen und Prüfexport scheitern an fehlender Objektversion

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

### Z15: Einmalige Bestätigung bleibt nach dem Speichern der Personalnummern stehen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Nummernformular behielt nach dem Speichern alle Eingaben, auch die einmalige
Bestätigung „Mit dem Zielbestand abgeglichen“.

**Änderung:** Die Bestätigung hängt an der Revision und ist nach jedem Speichern leer.
PayrollActionForm setzt einmalige Angaben jetzt standardmäßig zurück; nur Formulare mit
gespeicherten Werten behalten sie (afterSuccess="keep").

**Nachweis:**

- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: verlangt die
  Bestätigung der Nummern für jede Speicherung neu. Vorher rot: expected true to be false;
  nachher grün.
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

### Z16: Knopf ‚Einreichen‘ speichert nur einen Entwurf

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** formDataWithSubmitter las form.id. Ein Feld oder Knopf namens „id“ verdeckt diese
Eigenschaft im Browser; der Hilfswert hing dadurch an keinem Formular und Name und Wert des Knopfs
gingen verloren.

**Änderung:** Die Kennung wird mit getAttribute gelesen. Damit reicht „Einreichen“ in den
Mandanten-Assistenten wieder ein (vorher nur Entwurf) und „Stoppen“ sowie „Stopp aufheben“ einer
einzelnen Frist in der Fristengruppe übergeben wieder die Frist.

**Nachweis:**

- `apps/web/src/components/__tests__/action-form.test.tsx`: übergibt den gewählten Knopf auch
  neben einem Feld namens `id`. Vorher rot; nachher grün.
- `apps/e2e/tests/17-expansion.spec.ts`: an assistant case reaches the review only through
  the submit button. Vorher Bedienprobe vor der Behebung: Vorgang blieb Entwurf; der Test selbst
  entstand danach; nachher grün.
- Chromium-Probe der Funktion mit Knöpfen namens id: Sammelformular der Fristengruppe. Vorher rot:
  [["ids","9"]] ohne id; nachher grün: [["ids","9"],["id","f2"]].

Regeln: `CLIENT-ASSISTANCE-001`.

**Rest:** „Stoppen“ und „Stopp aufheben“ nicht auf der Seite selbst bedient, nur die Funktion im
Browser geprüft.

### Z17: Dateiauswahl in der Lohnerfassung ohne Beschriftung

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Dateiauswahl im Arbeitgeberportal, im Gastzugang und bei der Wiederaufnahme hatte
keine Beschriftung (axe: label).

**Änderung:** Beschriftung „Datei auswählen“ an allen drei Stellen.

**Nachweis:**

- `apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx`: beschriftet die
  Dateiauswahl für neue und begonnene Anlagen. Vorher rot in der Gegenprobe ohne Beschriftung;
  nachher grün.
- `apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx`: beschriftet die
  Dateiauswahl. Vorher rot in der Gegenprobe ohne Beschriftung; nachher grün.
- axe in der Bedienprobe: /portal/payroll und /payroll/employee. Vorher je Verstoß „label“; nachher
  ohne Befund.

### Z18: Termine an Tagesgrenzen und Umstellungstagen nicht belegt

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Tagesgrenzen, Umstellungstage und der Erhalt erledigter und von Hand geänderter Termine
waren nicht belegt.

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

### Z19: Vollmachten-Job mahnt nach dem Mandatsende

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Vollmachten-Job las das Mandatsende nicht und mahnte auch bei beendeten Mandaten.

**Änderung:** Bei beendetem Mandat oder anonymisiertem Mandanten entfallen Ablaufwarnung und
Ablaufhinweis. EXPIRED und Nachweis laufen weiter; nach einer Wiederaufnahme wird eine noch laufende
Vollmacht wieder angemahnt.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/poa-expiry-check-db.test.ts`: mahnt nach Mandatsende und
  Anonymisierung nicht, nach Wiederaufnahme schon. Vorher rot: 1 failed, 3 passed; nachher
  grün.
- Gegenprobe in eigener Kopie: Prüfung des Mandatsendes im Vollmachten-Job entfernt. Vorher 1 rot;
  nachher grün mit Korrektur.

Regeln: `POA-LIFECYCLE-001`, `CLIENT-MANDATE-LIFECYCLE-001`.

**Festlegung:** Wie M12 behandelt; in beiden Regeln als ungeprüfter Entwurf ergänzt.

**Rest:** Offene Fachfrage im Regeltext: Soll die Kanzlei nach dem Mandatsende über auslaufende
Vollmachten informiert werden, etwa um sie zu widerrufen oder zurückzugeben?

### Z20: Bescheiderfassung meldet nur „Datenbankfehler“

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

### Z21: StBVV-Positionen mit Dezimalpunkt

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

**Festlegung:** Dezimalkomma, Parität PDF/XML, Migration ohne Scheitern an Bestandsdaten.

**Rest:** Durchlauf in einer eigenen Datenbank mit den echten Actions: Kalkulation speichern,
übernehmen, versenden, bezahlen, stornieren, kopieren; PDF-Text und XML beider Belege gelesen.
Migration 109002 läuft nur einmal: Legt das vorige Image während der Umstellung noch einen Entwurf
an, bringt ihn die erneute Übernahme auf den neuen Wortlaut.

### Z22: BWA-Import liest nachgestelltes Minus nicht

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

### Z23: BWA-Import liest Windows-1252 falsch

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

### Z24: BWA-Import übergeht fehlende Spalten ohne Meldung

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

### Z25: BWA-Import scheitert an UTF-16-Dateien

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** PostgreSQL nimmt U+0000 in Text nicht an; UTF-16-Dateien endeten nach dem Parsen als
„Datenbankfehler.“.

**Änderung:** Formular und Action prüfen auf NUL-Zeichen und nennen Ursache und Abhilfe. Das
Formular sendet eine solche Datei nicht. Eine nicht mehr lesbare Datei erhält eine eigene Meldung.
Nachbesserung: eigene Meldungen für leere und zu große Dateien; Meldungen des Formulars sind für
Screenreader ausgezeichnet.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-form.test.tsx`: meldet
  eine UTF-16-Datei verständlich und sendet sie nicht. Vorher rot: Meldung fehlte, Action
  wurde aufgerufen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx`: meldet
  NUL-Zeichen verständlich und speichert nichts. Vorher rot: „Datenbankfehler.“; nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

**Festlegung:** UTF-16 wird abgelehnt, nicht umgewandelt; die Meldung nennt Ursache und Abhilfe.

**Rest:** Bedienprobe im Browser an der laufenden Anwendung (eigene Datenbank, Demodaten):
UTF-16-Datei mit Ursache und Abhilfe abgelehnt, nichts gespeichert. Gegenprobe: 2 Fälle rot.

### Z26: BWA-Import streicht Dezimalpunkte aus Beträgen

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

**Rest:** Nachgestelltes Minus und Windows-1252 im BWA-Import stehen bei den BWA-Befunden.

### Z27: Guard für Betragsfelder übersieht Schreibweisen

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

### Z28: Upload und Download zeigen interne Fehlercodes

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

### Z29: Dokumenttyp-Import übernimmt Jahre unabhängig von der Schutzstufe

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

### Z30: Rundlauf des Wissenseditors nicht belegt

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
  lange Lücken und breite Tabellen in vertretbarer Zeit. Vorher rot in eigener Kopie: 42 s
  für eine der sechs Eingaben, Frist 20 s; nachher grün.
- `apps/web/src/app/staff/(protected)/knowledge/__tests__/article-editor-roundtrip.test.tsx`: 13
  Fälle am echten Formular. Vorher rot in der Gegenprobe (Korrektur nur im Speicher zurückgenommen):
  12 von 13 mit HEAD; nachher grün.
- `apps/web/src/__tests__/html-sinks.test.ts`: nur eine geprüfte HTML-Einfügestelle. Vorher
  Bestandstest; nachher grün.

**Festlegung:** Bestandsartikel stammen aus Nachbildungen des früheren Editorformats und den
Markdown-Dateien des Repositorys; echte Artikel einer Kanzlei lagen nicht vor.

### Z31: Ungültige Zeichenreferenz bricht die Textübernahme ab

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** extract-text.ts rief String.fromCodePoint ungeprüft auf; eine ungültige Zeichenreferenz
brach die Übernahme ab. NUL-Zeichen kann PostgreSQL nicht speichern.

**Änderung:** Ungültige und nicht speicherbare Referenzen werden zum Ersatzzeichen U+FFFD
(gemeinsame Funktion aus dem RSS-Paket), rohe NUL-Zeichen werden entfernt.

**Nachweis:**

- `apps/web/src/server/risk/__tests__/extract-text.test.ts`: entfernt NUL-Zeichen, die PostgreSQL
  nicht speichern kann; ungültige Referenzen werden zu U+FFFD. Vorher Gegenprobe in eigener Kopie
  mit dem Stand vor der Behebung: 8 von 33 Fällen rot, darunter &#0;, &#9999999999;, &#x110000;,
  &#xD83D; und NUL; nachher grün.

Regeln: `RISK-AI-SUGGESTION-001`.

### Z32: Statusabfrage der KI-Markierung ohne Test und Regelbezug

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der Hook fängt Verbindungsfehler seit der Behebung der Formularfehler über callAction
ab, war aber keiner Regel zugeordnet und hatte keinen eigenen Test.

**Änderung:** Kein Codefehler gefunden: Die Statusabfrage verhält sich wie vorher. Der Hook steht
jetzt in code_refs von RISK-AI-SUGGESTION-001, mit einem Satz zum Verhalten bei abgebrochener
Abfrage und einem Test. Nachgebessert: Der Test unterbrach nur eine Abfrage; ein Hook, der den Lauf
beim Abbruch beendet, blieb damit unentdeckt, weil die nächste Abfrage ihn wieder aufnimmt. Er
unterbricht jetzt mehrere.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/llm-status.test.tsx`: hält
  einen Verbindungsabbruch weder für das Ende noch für ein Scheitern des Laufs. Vorher
  Gegenprobe mit einem Hook, der beim Abbruch beendet: alter Test grün, neuer Test rot; nachher
  grün.

Regeln: `RISK-AI-SUGGESTION-001`.

**Festlegung:** Regelbezug statt Ausnahme. Das Fragment aus formular.json nennt die Datei ebenfalls
und schadet nicht.

### Z33: Workflow-Versand gibt den Schritt bei unklarem Ausgang frei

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
  zweiter Versand ohne ausdrückliche Bestätigung. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 2 Fälle; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: nach einem Absturz:
  30 Minuten gesperrt, danach unklar statt erneut gesendet. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 3 Fälle; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: angenommen, Abschluss
  gescheitert: wird ohne zweite Mail erledigt. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): 1 Fall; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Unklarer Ausgang wie bei den übrigen Versandwegen: bewusste Freigabe.

### Z34: Workflow-Schritt nutzt eine deaktivierte Formularvorlage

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
  Einstieg weist sie zu. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 1 Fall; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`, `FORM-SCHEMA-SNAPSHOT-001`.

### Z35: Zustände der Workflow-Schritte nicht vollständig getestet

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Zustände und Übergänge je Schrittart waren nirgends vollständig aufgezeichnet und
nur zum Teil getestet.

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

### Z36: Testreste einer Suite stören die Worker-Suiten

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

### Z37: n8n-Antworten mit NUL-Zeichen brechen ab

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

### Z38: Übersprungenes n8n-Ereignis blockiert den erneuten Anstoß

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Dieselbe Ursache wie M52: SKIPPED und UNROUTED blieben unter dem Schlüssel des Schritts
stehen.

**Änderung:** Mit M52 behoben: SKIPPED und UNROUTED ohne begonnenen Versuch werden beim erneuten
Anstoß neu geplant. Gleichzeitige Anstöße ergeben eine Zustellung, ein versuchtes Ereignis wird
nicht erneut geplant.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: inaktive Route (UNROUTED) und
  ausgeschaltete Integration (SKIPPED), danach erneut angestoßen. Vorher rot; nachher grün.
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ein bloß wiederholter Emit
  ohne ausdrücklichen Anstoß plant nicht neu. Vorher grün (Absicherung); nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### Z39: n8n-Ereignis an Aufgabe und Upload-Schritt wird nie gesendet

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
- `apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts`: ohne Route bleibt die
  Aufgabe erledigt; erneutes Abhaken sendet nach. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx`: Hinweis
  am Haken. Vorher neu; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/add-step-form.test.tsx`:
  Zeitpunkt im Editor. Vorher neu; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Sollverhalten aus dem Editor abgeleitet, der das Feld für jede Schrittart anbietet;
als ungeprüfter Entwurf in der Regel festgehalten.

### Z40: Guard wertet ein Aktionsergebnis als Fehlertext

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** n8n-unlesbar-db.test.ts:137 reichte ein Aktionsergebnis direkt in einen Abgleich, den
der Guard db-fehlerabgleich als Vergleich eines Fehlertexts wertet.

**Änderung:** Das Ergebnis wird zuerst abgelegt und dann mit toMatchObject geprüft; keine Ausnahme
im Guard.

**Nachweis:**

- `apps/web/src/__tests__/db-fehlerabgleich.test.ts`: kein Treffer mehr in Dateien des Pakets mail.
  Vorher rot: n8n-unlesbar-db.test.ts:137; nachher behoben; Datei bleibt rot wegen zweier fremder
  Treffer.

### Z41: Störungen im SMTP-Dialog nicht belegt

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

### Z42: Zuständigkeit im Tax-CMS springt nach dem Speichern zurück

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** zustaendigkeit.tsx nutzte das Zurücksetzen nach Erfolg: Bis zum neuen Stand sprang die
Eingabe auf die alten Personen zurück.

**Änderung:** Das Formular nutzt useTcmsFormular(aktion, { zuruecksetzen: false }); der Schlüssel
aus Kontrolle und Stand-ID sitzt an den Personenfeldern.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/objektwechsel.test.tsx`:
  gespeichert, Seite noch nicht neu geladen: die Eingabe springt nicht zurück. Vorher
  rot: mit M77 (9 failed); nachher grün.

Regeln: `TCMS-DIENST-001`.

**Rest:** Gegen Fixtures und Attrappen getestet, kein laufender TCMS-Dienst.

### Z43: Stammdatenfelder ohne Längengrenze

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

### Z44: Terminanfragen in der Datenbank nur nach Kanzlei getrennt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** appointment_request hatte nur eine Tenant-Policy; den Mandanten filterte allein der
Code.

**Änderung:** Eigene Policies für Portalkontakte: Lesen für den eigenen Mandanten, Stellen im
eigenen Namen, offene Anfragen zurücknehmen. Kanzlei- und Systemkontext bleiben unverändert.

**Nachweis:**

- `packages/db/src/__tests__/appointment-request-contact-rls.test.ts`: Lesen, Stellen, Zurücknehmen
  für eigenen und anderen Mandanten als taxtronik_app. Vorher rot: 4 von 4; nachher grün.

Regeln: `ACCESS-TENANT-RLS-001`, `APPT-CLIENT-VISIBILITY-001`.

### Z45: Erfolgsmeldung verschwindet nach dem Speichern der Stammdaten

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
- `apps/web/src/components/__tests__/speichermeldung-db.test.tsx`: GwG-Rechtsträger: bleibt nach
  dem Speichern stehen. Vorher nicht als Fehler gemessen (fehlender DB-Fall ergänzt); nachher
  grün.

### Z46: Ungültige Kennung in der Adresse führt zur Fehlerseite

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

### Z47: Vorgabedaten kurz nach Mitternacht um einen Tag falsch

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
  Kalendertag im ZIP-Namen. Vorher grün: Code war bereits umgestellt; nachher grün.

Regeln: `GWG-CONTROL-EXPORT-001`, `YEAR-END-CAMPAIGN-001`.

### Z48: Personenliste lädt Nachweise aller Mandate

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Personenliste lud für jede Seite Ausweise, Dateien und Prüfernamen aller sichtbaren
Mandate.

**Änderung:** Die Seite liest für alle Mandate nur Personen und Verknüpfungen und lädt Ausweise nur
für die angezeigten Gruppen. Bei 3.000 Mandanten und 12.000 Ausweisdateien sinkt eine Seite von
1.131 auf 337 ms, mit Statusfilter auf 865 ms.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/control-list.test.ts`: lädt für eine Seite nur deren
  Ausweise, mit den Gruppennummern des Exports. Vorher rot: 120 statt 51, 50 und 19
  (Gegenprobe); nachher grün.
- `apps/web/src/server/gwg/__tests__/control-list-db.test.ts`: Seiten gleich Export gegen
  PostgreSQL; gesperrter Mandant verbindet nichts. Vorher neu; nachher grün.

Regeln: `GWG-CONTROL-EXPORT-001`.

**Festlegung:** Gruppierung bleibt in der Anwendung: Gruppennummern und Personenauswahl brauchen
alle sichtbaren Mandate, und der Kontrollstatus ist fachliche Logik, die nicht in SQL verdoppelt
wird.

**Rest:** Der Aufwand für das Personengerüst wächst weiter mit der Zahl der sichtbaren Mandate.

### Z49: Betragsfelder verlieren die Eingabe nach einem Fehler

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

### Z50: Neuer Aufrufer von parseFormData ungeprüft

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Neuer Aufrufer replaceMailboxSecret in staff/mailbox/actions.ts.

**Änderung:** Aufrufer geprüft: liest ID und Zugangsdaten richtig über parseFormData. Zahl auf 182
gesetzt, Kommentar mit MAIL-INBOX-001.

**Nachweis:**

- `apps/web/src/server/actions/__tests__/form-data-migration.test.ts`: misst den verbleibenden Rest
  und die gemeinsame Nutzung. Vorher rot: 182 statt 181; nachher grün.

Regeln: `MAIL-INBOX-001`.

### Z51: Laufzeit und rollender Betrieb der Hinweisfunktion nicht gemessen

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

### Z52: BWA-Import scheitert an nicht speicherbaren Zeichen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** decodeXmlEntities setzte Codepunkt 0 und einzelne Surrogate ungeprüft ein, rohe
NUL-Zeichen blieben im Text; PostgreSQL lehnt sie ab, und der BWA-Import scheiterte.

**Änderung:** Nicht speicherbare Codepunkte werden zum Ersatzzeichen, gültige Surrogatpaare bleiben,
rohe NUL-Zeichen entfallen vor dem Parsen.

**Nachweis:**

- `apps/web/src/lib/xlsx/__tests__/xml.test.ts`: nicht speicherbare Zeichen (8 Fälle). Vorher
  rot: 7 Fälle; nachher grün.
- `apps/web/src/server/bwa/__tests__/datev-parser.test.ts`: liefert Bezeichnungen ohne Zeichen,
  die PostgreSQL nicht speichert. Vorher rot in der Gegenprobe (Quelle auf HEAD); nachher grün.

Regeln: `BWA-IMPORT-MAPPING-001`.

### Z53: Vollprüfung der Audit-Kette übersieht Eingriffe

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

### Z54: Sicherung und Wiederherstellung nie im Zusammenhang ausgeführt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Sicherung, Wiederherstellung und Selbsttest waren noch nie in einem Zug ausgeführt
worden.

**Änderung:** Keine Codeänderung; Durchlauf in eigenen Prüfcontainern.

**Nachweis:**

- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Sicherung vom Stand 743580e6 (304 Migrationen) auf das
  Schema mit 313 Migrationen, Produktivpfad. Vorher nicht gemessen; nachher 35015 Zeilen Abbild
  (Schema, Eigentümer, Rechte, Standardrechte, Policies, Funktionen, Trigger, Sequenzen, Prüfsummen
  je Tabelle) gleich dem Basisstand; Abweichungen nur bei fünf gleichbedeutend umgeschriebenen
  CHECK-Texten und Einträgen des Sicherungslaufs selbst.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): danach alle neuen Migrationen, Vergleich mit einer
  durchmigrierten Datenbank. Vorher nicht gemessen; nachher 35373 Zeilen gleich, gleiche Ausnahmen.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Hashkette, RLS-Prüfung, Ledger, Fremdschlüssel-Indizes, neue
  Audit-Einträge nach dem Restore. Vorher nicht gemessen; nachher Kette intakt vor und nach neuen
  Einträgen, 158 Tabellen mit RLS, Sequenz läuft ohne Lücke weiter.
- Bedienprobe: ./taxtronik gegen eigenes PostgreSQL 18 und echtes SeaweedFS (docker-Aufrufe über
  einen Shim auf eigene Prüfcontainer): Totalverlust: neuer Cluster, leere Datenbank der
  Erstinstallation. Vorher nicht gemessen; nachher gleiches Abbild, Migrationen und Hashkette in
  Ordnung.
- scripts/ci/restore-roundtrip.sh (mit restore-selftest.sh): unverändert auf dem wiederhergestellten
  Stand. Vorher nicht gemessen; nachher Exit 0.
- `scripts/ci/restore-altstand.sh`: ältester unterstützter Dump, Absturz, Wiederanlauf. Vorher nicht
  gemessen; nachher Exit 0.

Regeln: `ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`, `BACKUP-DRILL-INTEGRITY-001`.

**Rest:** verify:schema-drift brach in der Prüfumgebung ab; Ursache nicht untersucht, stattdessen
Vergleich des vollständigen Schemas. Aktivierung über rollback <version> nur bis zu den Sperren
geprüft (keine signierten Images). Kommen weitere Migrationen hinzu, prüft sie restore-altstand.sh
in der CI.

### Z55: Tax-CMS-Restore löscht den Bestand vor der Prüfung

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

- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_failed_restore_keeps_the_previous_database. Vorher rot: abgeschnittener Dump: bisheriger
  Stand verloren (keine statt 6 Einträge, keine Migrationen); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_failed_migration_keeps_the_previous_database. Vorher rot: gescheiterter
  Migrationsschritt: bisheriger Stand verloren (2000 statt 6 Einträge); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_failed_restore_into_an_empty_database_blocks_everything. Vorher rot: nach gescheitertem
  Restore: deploy startete das Tax-CMS auf einem unfertigen Stand (0 Einträge); nachher grün.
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
  contain: Die bisherige TCMS-Datenbank ist unverändert; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_missing_database_does_not_prevent_the_restore. Vorher rot: Restore verweigert; expected
  output to contain: ./taxtronik tcms restore; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_open_sessions_do_not_break_the_restore.
  Vorher rot: Restore bei offenen Sitzungen: rc 1, keine Einträge; nachher grün.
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
- `scripts/tests/ops-tcms.test.sh`: test_start_tcms_runs_migration_before_api_and_falls_back.
  Vorher rot: tcms-migrate started without an explicit database name; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_tcms_restore_restores_roles_then_data_then_migrates (an den
  neuen Ablauf angepasst). Vorher rot: restore failed; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_tcms_restore_provides_release_and_images_first. Vorher
  rot: release preparation failed (Funktion fehlte); nachher grün.
- `scripts/tests/tcms-compose.test.mjs`: verwaltet: nur tcms-migrate folgt der Datenbank
  eines Restores. Vorher rot: AssertionError: tcms-migrate blieb auf /tcms; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: assert_wiederhergestellt (alle Fälle mit
  gelungenem Restore). Vorher rot: tcms-migrate gehört nicht zur eingesetzten Datenbank
  (MIGRATION in tcms_restore_neu); nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`:
  test_pg_full_server_disk_is_not_a_damaged_database. Vorher rot: Server-Platte voll: Merker trotz
  unversehrtem Stand; danach rot: deploy nennt den Speicherplatz nicht; nachher grün.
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

### Z56: Tax-CMS-Sicherung rotiert nach gescheitertem Upload nicht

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
- `scripts/tests/ops-tcms.test.sh`: test_unreachable_bucket_keeps_local_dumps_and_catches_up.
  Vorher rot: FEHLER: S3-Preflight fehlgeschlagen (kein lokaler Dump); nachher grün.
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

### Z57: Externer Tax-CMS: fehlende Schlüssel fallen zu spät auf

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
  output to contain: =MCowBQYDK2VwAyEA (öffentlicher Eintrag fehlte); nachher grün.

### Z58: Wiederanlauf nach dem Backup hängt an jedem einzelnen Dienst

Behoben, in der Gegenprüfung nachgebessert: siehe Z188, Z197.

**Ursache:** Der Wiederanlauf war eine Kette: Scheiterte tcms-api oder fibu-api, startete die
Konsole nicht. Darüber hinaus hob der Exit-Trap die Signalbehandlung auf: Ein zweites SIGHUP
(Kernel und Login-Shell), ein wiederholtes Strg-C oder SIGPIPE hinter `| tee` beendete den
Wiederanlauf.

**Änderung:** Redis und SeaweedFS bleiben Voraussetzung, danach startet jeder Dienst für sich in
einer Subshell (tcms-api, fibu-api, fibu-worker, Konsole, Health). Der Lauf endet mit Fehler und
nennt je offenem Dienst den Befehl zum Nachholen. cmd_backup_full lädt die versiegelte Sicherung
trotzdem offsite, und der Exit-Trap startet nicht alles ein zweites Mal. Im gescheiterten Rollback
laufen die Wiederherstellung von Tax-CMS und fibu ebenfalls unabhängig voneinander.

**Gegenprüfung:** Erste Fassung (jeder Dienst für sich) bestätigt. Nachgebessert:
shield_exit_cleanup in core.sh ignoriert HUP, INT und PIPE während der Wiederherstellung und leitet
Meldungen ohne Terminal um; genutzt in full_backup_exit_cleanup und rollback_failure_recover. Beide
Läufe haben jetzt auch einen HUP-Trap, damit erst der laufende Befehl endet.

**Nachweis:**

- `cmd_backup_full`: Probe mit echtem docker compose 5.7.1 und Stellvertreter-Containern, tcms-api
  ungesund: Lauf bis zum Ende und Abbruch beim Dump. Vorher rot auf dem Stand vor der Behebung: app,
  worker, n8n Exited; nachher grün: Konsole läuft, Exit 1, tcms-api mit Befehl genannt.
- `cmd_backup_full`: Pseudo-Terminal: Verbindung getrennt (auch mit `| tee`), Strg-C einmal und
  zweimal. Vorher rot: Konsole blieb nach Trennung in mehreren Läufen und nach zweitem Strg-C aus,
  dabei blieb Klartext-Staging liegen; nachher grün mit Signalen an die Shell. Ein zweites Strg-C im
  selben Terminal brach `docker compose` weiter ab, siehe Z197.
- `scripts/tests/ops-tcms.test.sh`:
  test_full_backup_restart_survives_repeated_signals_and_a_closed_terminal. Vorher rot: expected
  'anlauf-tcms' before 'start_apps'; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_failed_rollback_recovery_survives_repeated_signals. Vorher
  rot: HUP: recovery stopped after: apps; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_restart_after_full_backup_tries_every_service,
  test_full_backup_brings_the_console_back_without_a_healthy_extra_service,
  test_failed_rollback_recovers_each_extra_service_on_its_own. Vorher rot in den Gegenproben ohne
  Behebung (Kopie); nachher grün.

**Festlegung:** SIGTERM an die CLI beendet den Wiederanlauf nicht mehr (Z197).

### Z59: Voll-Backup prüft den Tax-CMS erst nach dem Stopp

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** cmd_backup_full prüfte Merker und TCMS-Datenbank erst nach dem Stoppen der Dienste.

**Änderung:** Bei verwaltetem Tax-CMS steht `tcms_assert_kein_offener_restore "Kein Full-Backup."`
direkt nach `require_cmd flock`. Zusätzlich prüft tcms_prepare_db_for_backup vor dem Anlegen des
Ziels und vor dem Stoppen, ob die Datenbank unerwartet leer, fehlend, fremd oder unlesbar ist (die
Funktion nimmt dafür die Folge der Meldung als Argument). Der Merker kommt nicht ins Archiv.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`:
  test_full_backup_refuses_an_unusable_tcms_state_before_stopping_anything (cmd_backup_full: Merker;
  Datenbank leer, fehlt, fremd, unlesbar; erster Start; abgeschaltet). Vorher zwei Gegenproben rot:
  full backup had effects before the refusal; compose stop trotz unbrauchbarer Datenbank; nachher
  grün.

### Z60: Voll-Backup enthält den Sicherungsstempel nicht

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** root_files kannte den Sicherungsstempel nicht. Zwei Lücken blieben nach der ersten
Fassung: ein Host ohne Stempel (Zeitplan aus, Bucket nie erreicht) und der Zustand einer
unterbrochenen Token- oder Schlüsselrotation.

**Änderung:** encrypt_full_backup_payload nimmt einen vorhandenen `.taxtronik.tcms-backup-stamp`
auf. full_backup_tcms_stempel_widerlegt lässt ihn nur weg, wenn die Datenbank leer ist und der
genannte Dump nachweislich keine Tabelle enthält; im Zweifel bleibt er im Archiv.

**Gegenprüfung:** Fehlt der Stempel am Host, entsteht er im Archiv aus dem enthaltenen TCMS-Dump.
`.taxtronik.tcms-rotation` kommt mit ins Archiv; ohne ihn lehnte rotate-token auf dem neuen Host ab.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_full_backup_carries_the_tcms_backup_stamp_to_a_new_host
  (neu: Fall nur-dump, bis zur Ablehnung des ersten Starts). Vorher rot: archive with a
  TCMS dump carries no stamp naming it; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_full_backup_keeps_env_and_the_state_of_running_rotations.
  Vorher rot: running token or actor key rotation missing in the full backup; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_full_backup_omits_the_tcms_stamp_of_a_proven_empty_dump.
  Vorher rot in der Gegenprobe ohne Prüfung des leeren Dumps; nachher grün.
- `rotate-token`: Probe: unterbrochene Token-Rotation, .env auf neuem Host, rotate-token mit und
  ohne Zustandsdatei. Vorher ohne Zustand: TCMS_SERVICE_TOKENS muss vor einer Rotation genau das
  aktuelle Token enthalten; nachher mit Zustand: Rotation abgeschlossen.

**Festlegung:** Am Quellhost entsteht kein Stempel; doctor meldet dort die fehlende Sicherung
weiter.

**Rest:** age ist im Test eine Attrappe, das Prüfabbild enthält kein age.

### Z61: Tax-CMS-Restore ohne bereitgestellte Images

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** tcms restore startete Container mit pull_policy never ohne vorheriges Bereitstellen der
Images.

**Änderung:** Der Code ist schon durch die Behebung der Tax-CMS-Betriebsbefunde erledigt
(tcms_restore_release_bereitstellen, vor jedem Stopp). Hier kamen der Test am Kommando
cmd_tcms_restore und die Beschreibung in Schritt 3.7 dazu; am Code war nichts mehr zu ändern.

**Nachweis:**

- `cmd_tcms_restore`: cmd_tcms_restore mit echtem docker pull aus eigener lokaler Registry
  (registry:2), mit und ohne .taxtronik.state; Registry nicht erreichbar. Vorher kein Vorher-Lauf;
  nachher grün: beide Images per Digest geholt; ohne Registry Abbruch vor jeder Änderung.
- `scripts/tests/ops-tcms.test.sh`:
  test_tcms_restore_on_a_new_host_pulls_images_or_stops_before_any_change. Vorher rot in der
  Gegenprobe ohne tcms_restore_release_bereitstellen; nachher grün.

**Rest:** Pull aus der produktiven Registry lief nicht.

### Z62: Checkliste zur Notfallwiederherstellung nennt nicht alle Dateien

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Liste wurde von Hand gepflegt. In der Checkliste stand
`docker compose up -d postgres …`, das im Checkout mangels Compose-Datei scheitert, und `pnpm dev`
als Start der Produktion.

**Änderung:** Abschnitt 4 nennt alle Dateien aus root_files dieses Stands und wohin sie gehören,
dazu die festen Volume-Namen (`compose_…` bzw. Wert von `COMPOSE_PROJECT_NAME`). Checkliste 8 und
Schritt 3.7 sind angepasst, 7.1 nennt den Tax-CMS-Restore. Der CI-Schritt schreibt dafür jetzt
`testbericht-restore-tcms.log` und archiviert es.

**Gegenprüfung:** Liste, Schritt 3.7 und Checkliste 8 um die Rotationsdatei ergänzt, Absatz zum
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

### Z63: Neustart des Tax-CMS ohne gesunde Datenbank

Behoben, in der Gegenprüfung nachgebessert: siehe Z183.

**Ursache:** compose restart beachtet depends_on nur mit restart: true. doctor nannte zu Exit 2
immer eine nicht erreichbare Datenbank; Exit 2 deckt aber jeden Fehler der Rollenvorbereitung ab.

**Änderung:** Der Schritt lief danach erst nach gesunder Datenbank. Dabei folgte er aber jedem
Neustart, auch nach einem Datenverlust; seit Z183 läuft er bei einem Neustart von Hand gar nicht
mehr. `doctor` verweist auf das Protokoll und auf `deploy`.

**Gegenprüfung:** Die Reihenfolge beim Neustart war damals bestätigt. Meldung und Ablauf sind mit
Z183 ersetzt.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`:
  test_doctor_names_the_next_step_for_the_tcms_migration_container. Vorher rot; nachher grün.

### Z64: n8n-Runner startet weder bei Installation noch bei Updates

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

### Z65: Alte Container bleiben unbemerkt im gemeinsamen Netz

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** deploy und update rufen doctor nur als Konfigurationsprüfung vor dem Containerwechsel
auf; DATENNETZ entfällt dort.

**Änderung:** deploy und update melden nach erfolgreicher Aktivierung, was noch im Netz taxtronik
hängt, als Warnung mit passender Abhilfe. doctor nutzt dieselbe Ermittlung. Für eric-bridge war der
Hinweis `up -d` falsch, weil der Dienst an einem Profil hängt.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: deploy and update report foreign containers next to
  object store and Redis. Vorher rot; nachher grün.
- `scripts/tests/ops-lib.test.sh`: doctor names containers that share a network with object store
  and Redis (eric-bridge). Vorher rot; nachher grün.

**Festlegung:** Warnung statt Abbruch: Der Betrieb läuft, und ein eigener Proxy lässt sich danach
umhängen.

**Rest:** eric-bridge wird weiterhin nicht automatisch neu erstellt; die Ausgabe nennt den Befehl.

### Z66: Uploads zeigen bei Proxy-Ablehnung einen Code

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

### Z67: Einspruchserinnerung entfällt nach einem Ausfall

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Tageslauf suchte Fristen, die genau in 14, 7 oder 1 Tagen enden.

**Änderung:** Eine Stufe ist fällig, sobald ihr Tag erreicht ist und sie noch nicht gemeldet wurde.
Nach einem Ausfall meldet der Lauf nur die engste erreichte Stufe, nach Fristablauf keine mehr. Gilt
für Einspruch und Klage.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: „ausgefallener Lauf“, vier
  Fälle gegen PostgreSQL als App-Rolle. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): 4 von 8 ohne Stufen, 4 von 8 ohne Wiedererkennung; nachher grün: 8 von 8.
- `apps/worker/src/jobs/__tests__/reminders-daily.test.ts`: ganze Datei. Vorher nicht gemessen;
  nachher grün: 22.

Regeln: `TAX-NOTICE-APPEAL-001`, `TAX-CONTROL-STATUS-001`.

### Z68: Anforderung aus einer Rückfrage ohne Mail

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

### Z69: „Gelesen“ nimmt kanzleiweite Hinweise allen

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
- `apps/worker/src/jobs/__tests__/mail-outbox-db.test.ts`: schließt den Kanzlei-Hinweis, sobald
  kein Auftrag zum Vorgang mehr gescheitert ist. Vorher rot in der Gegenprobe (Korrektur in
  eigener Kopie zurückgenommen): je 1 von 8, wenn er nie schließt oder trotz offenem Fehler
  schließt; nachher grün: 8 von 8.
- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: ganze Datei.
  Vorher nicht gemessen; nachher grün: 8.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`, `MAIL-OUTBOX-001`.

**Festlegung:** Die UPDATE-Policy für Personal bleibt (Expand/Contract): Die alte Web-Fassung setzt
während des Rollouts weiter read_at.

**Rest:** Endet ein erneuter Versand ohne Empfänger, bleibt der Hinweis offen; jede Person kann ihn
für sich lesen. Vor der Umstellung gesetzte read_at bleiben für alle gelesen. Die im ersten Ergebnis
genannten 140 ms je Zählung wurden nicht nachgemessen.

### Z70: Kontrollabgleich erreicht spätere Instanzen nie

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
  grün (unverändert); nachher grün: 2.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### Z71: DB-Suiten brechen unter Windows ohne Meldung ab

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
- `scripts/tests/db-suites-ci.test.mjs`: Warnung nur für Windows mit libuv 1.51. Vorher rot: Export
  fehlt; nachher grün: 8.

**Rest:** Der Absturz selbst liegt in der lokalen Node-Fassung. Bis 24.24.0 installiert ist, können
große DB-Läufe unter Windows weiter abbrechen. Zwei gleichzeitige Läufe derselben Suite auf einem
Server stören sich beim Anlegen der Rollen (tuple concurrently updated); die Konfiguration
serialisiert sie.

### Z72: XRechnung ohne Pflichtangaben erst beim Empfänger sichtbar

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Prüfprogramme weisen eine XRechnung ohne Rechnungs-E-Mail (BT-49) oder ohne USt-IdNr.
der Kanzlei (BR-CO-26) ab; vor dem Versand stand dazu nichts.

**Änderung:** Die Rechnungsdetailseite nennt fehlende Angaben am Entwurf mit dem Ort der Pflege. Der
Versand bleibt möglich.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx`: nennt am Entwurf
  Angaben, ohne die ein Prüfprogramm die E-Rechnung abweist. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): Hinweis fehlt; nachher grün: 16 von 16.

Regeln: `INV-ARCHIVE-EINVOICE-001`.

**Festlegung:** Hinweis statt Sperre, weil eine Sperre den Versand bestehender Mandate anhielte;
Prüffrage in der Regel.

**Rest:** Leitweg-ID fehlt weiter in den Stammdaten (Entscheidung). KoSIT lief dafür nicht; der
CI-Job XRechnung-Konformität prüft die Beispieldateien.

### Z73: Zufallstest überschreitet das Zeitlimit

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Reine Rechenlast mit dem allgemeinen Zeitlimit von 20 s; auf dem ausgelasteten Runner
26 s.

**Änderung:** Eigenes Zeitlimit von 90 s für den Fall mit 150 Zufallsbelegungen.

**Nachweis:**

- `apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts`: 150 Zufallsbelegungen mit
  --testTimeout=500. Vorher rot: Test timed out in 1500ms; nachher grün: 3 von 3, das eigene
  Zeitlimit greift.

### Z74: Hebesatz mit 400 % vorbelegt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Karte belegte den Hebesatz mit 400 % vor und nannte Beträge, obwohl
BWA-TAX-ESTIMATE-001 eine Eingabe verlangt.

**Änderung:** Keine Vorbelegung; ohne Hebesatz keine Beträge. Anwenderdoku, Regelnachweis und
Browserfall angepasst.

**Nachweis:**

- `apps/web/src/components/bwa/__tests__/tax-hebesatz.test.tsx`: nennt ohne eingegebenen
  Hebesatz keine Beträge. Vorher rot in der Gegenprobe (Korrektur in eigener Kopie
  zurückgenommen): expected '400' to be ''; nachher grün.
- `apps/e2e/tests/21-bwa-basis-state.spec.ts`: ganze Datei in Chromium. Vorher angepasst; nachher
  grün: 12 von 12.

Regeln: `BWA-TAX-ESTIMATE-001`.

**Festlegung:** Zugunsten der Regel; vorher widersprachen sich Regel und Oberfläche.

### Z75: Verbindungstest und Betriebsalarm nur mit Attrappen geprüft

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zielauswahl des Verbindungstests und Betriebsalarm waren nur mit Attrappen geprüft.

**Änderung:** Kein Fehler im Verhalten; ein Fall gegen PostgreSQL deckt Route, Testmodus,
Abonnement, Verbindung, Routing und n8n Cloud ab.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/n8n-connection-probe-db.test.ts`: wählt nur aktive Routen
  selbst betriebener Verbindungen, ebenso der Betriebsalarm. Vorher rot in der Gegenprobe
  (Korrektur in eigener Kopie zurückgenommen): 2 von 3 ohne Filter testMode; nachher grün: 3 von 3.

### Z76: Vendor-Guards unter Windows immer rot

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Vendor-Guard verglich Bytes; Windows-Checkouts haben CRLF. Dadurch war pnpm lint
unter Windows immer rot.

**Änderung:** Vergleich mit dem Inhalt, den Git führt (CRLF wie LF); jede andere Änderung meldet der
Guard weiter. Gilt für tcms-contract, tcms-domain und fibu-contract.

**Nachweis:**

- `scripts/tests/check-tcms-contract-vendor.test.mjs`: besteht auch mit CRLF im Checkout,
  meldet dann aber weiter jede Änderung. Vorher rot in der Gegenprobe (Korrektur in eigener
  Kopie zurückgenommen): 1 von 21; nachher grün: 21.
- `scripts/tests/check-fibu-contract-vendor.test.mjs`: ganze Datei. Vorher rot unter Windows: 4
  Fälle in beiden Dateien; nachher grün: 10.
- `scripts/tests/check-taxone-vendor.test.mjs`: ganze Datei. Vorher nicht gemessen; nachher grün: 8.

### Z77: Offene Punkte früherer Berichte unvollständig erfasst

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Fünf offene Punkte in Berichten ohne Kästchen fehlten; zwei weitere waren teilweise
lösbar.

**Änderung:** Alle 339 offenen Kästchen sind erfasst (per Skript abgeglichen), dazu offene Punkte
aus Berichten ohne Kästchen, davon fünf neu. Die Regressionstests der als behoben geführten Punkte
aus dem Codesweep liefen erneut. Der Image-Scan nennt bei HTTP 403 die Zählerstände der GitHub-API.
Stand: 147 erledigt oder überholt, 11 hier behoben, 204 offen.

**Nachweis:**

- `scripts/tests/service-image-security.test.mjs`: eine abgelehnte Herstellerabfrage nennt den
  Stand des Anfragelimits, eine gelungene liefert nur den Inhalt. Vorher rot in der
  Gegenprobe: nur „returned error: 403“; nachher grün: 17, auch unter Linux mit curl 7.88.

Regeln: `ASSURANCE-RELEASE-EVIDENCE-001`.

**Rest:** Die offenen Punkte brauchen Betrieb, einen Forgejo-Lauf, eine Entscheidung oder einen
Berufsträger oder gehören zur Prüfung des fibu-Moduls; je Punkt steht der Grund im
[Abgleich früherer Berichte](fruehere-berichte.md).

### Z78: Rückgabe von Dateien ohne Objektversion nicht möglich

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Rückgabe und Datenbanktrigger verlangten für jede Datei eine Objektversion; der Bucket
`general` (Schutzstufe Ohne) ist nicht versioniert und vergibt keine.

**Änderung:** `storageObjectBound` erkennt eine fehlende Objektversion bei ungeschützten Fassungen
an; Dokumentversion, Größe und SHA-256 binden die Datei weiter. Die Migration lockert
`app.guard_form_submission_revision()` genau dafür. Geschützte Fassungen brauchen ihre konkrete
Objektversion wie bisher.

**Gegenprüfung:** Keine Produktänderung nötig. Der bisher fehlende durchgehende Ablauf über die
echten Actions und Routen ist als DB-Test ergänzt.

**Nachweis:**

- `apps/web/src/server/workflows/__tests__/rueckgabe-mit-datei-db.test.ts`: hochladen, einreichen,
  zurückgeben, ersetzen, erneut einreichen, zweite Rückgabe, Abruf beider Fassungen in Kanzlei und
  Portal. Vorher rot mit der alten Triggerfunktion (eigene DB) und mit dem alten Codeprüfer (Kopie);
  nachher grün.
- `apps/web/src/server/workflows/__tests__/year-end-db.test.ts`: Rückgabe einer Einreichung mit
  Datei (ohne Objektversion). Vorher rot mit der alten Triggerfunktion; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts`: vernichtet
  auch eine ältere Fassung im nicht versionierten Bucket. Vorher rot in der Kopie; nachher
  grün.
- `apps/web/src/app/api/portal/interactions/[id]/document/__tests__/route.test.ts`: Objektversion
  null, ungeschützt: 200. Vorher rot in der Kopie; nachher grün.

Regeln: `YEAR-END-CAMPAIGN-001`, `TAX-NOTICE-DECISION-001`, `DOC-VERSION-IMMUTABILITY-001`,
`GWG-RETENTION-DESTRUCTION-001`.

### Z79: Formulare überschreiben zwischenzeitliche Änderungen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Formulare schickten den geladenen Stand nicht mit; wer zuletzt speicherte,
überschrieb zwischenzeitliche Änderungen anderer ohne Hinweis.

**Änderung:** Seite und Formular führen den Stand (`revision`), die Aktion sperrt die Zeile und
vergleicht (`assertFormRevision`). Weicht er ab oder fehlt er, bleibt der gespeicherte Stand; die
Eingabe steht mit einer Konfliktmeldung im Formular. Die Bewertung einer Markierung vergleicht
feldweise. Im Tax-CMS vergleicht die Konsole vor dem Aufruf mit dem frisch gelesenen Stand.

**Gegenprüfung:** Drei fehlende Formulare ergänzt: Tax-CMS-Würdigung, automatisches Speichern der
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
  Würdigungsangaben: sendet den angezeigten Stand, auch nach neu geladenen Werten. Vorher
  rot in der Kopie ohne key; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx`:
  wiederholt ein Speichern nach fremder Änderung nicht und bittet um Neuladen. Vorher rot
  in der Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/veraltete-formulare-db.test.tsx`: 18 Formulare,
  während die andere Person noch speichert (überlappende Transaktionen). Vorher rot in der Kopie: 16
  von 18 ohne Sperre, 17 von 18 ohne Vergleich; nachher grün.

Regeln: `BWA-PROJECTION-001`, `FORM-SCHEMA-SNAPSHOT-001`, `KNOWLEDGE-CONTEXT-001`,
`RISK-AI-SUGGESTION-001`, `TAX-DEADLINE-AUTOREQUEST-001`, `TCMS-DIENST-001`.

**Festlegung:** Gleicher Inhalt gilt bei Portal-Formular und Formatierung nicht als Konflikt, damit
eine Wiederholung nach verlorener Antwort durchgeht.

**Rest:** Tax-CMS: Bei Beschreibung, Kontaktrollen und Würdigung bleibt zwischen Lesen und Speichern
ein kurzes Zeitfenster, weil der Vertrag dort keinen gesehenen Stand kennt.

### Z80: Download bei gestörtem Objektspeicher mit Fehler 500

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Downloadwege fingen Fehler des Objektspeichers nicht ab; Next antwortete mit 500
ohne Hinweis, ob ein neuer Versuch hilft.

**Änderung:** `storage-failure.ts` ordnet Speicherfehler ein: Speicher nicht erreichbar oder Objekt
nicht lesbar ergibt 503 mit der Bitte, es später erneut zu versuchen; weicht die Datei von der
hinterlegten Fassung ab, 502 mit eigener Meldung. Die Ursache steht nur im Log. Die in dateien
genannten Einzeldownloads nutzen den Baustein.

**Gegenprüfung:** Vorschau antwortet wie der Download (503 bzw. 502 mit Meldung). DSGVO-Auskunft,
Textübernahme, Annahme von Anlagen, Postfach-Übernahme und Umklassifizierung melden die Störung
verständlich.

**Nachweis:**

- `apps/web/src/server/documents/__tests__/delivery.test.ts`: R-05: Download und Vorschau
  behalten Header und Fehlerantwort. Vorher rot: Vorschau 502 ohne Meldung; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/export-download.test.ts`: auditiert nichts, wenn der Speicher
  gestört ist. Vorher rot: technische Meldung; nachher grün.
- `apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts`: DSGVO-Auskunft: 503
  mit Meldung. Vorher neu, kein eigener Rotlauf der Route; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/import-client-doc.test.ts`:
  meldet einen gestörten Speicher verständlich. Vorher rot: „Unerwarteter Fehler“; nachher
  grün.
- `apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts`: verspricht keine
  Fortsetzung, wenn noch nichts begonnen wurde. Vorher rot: „Unerwarteter Fehler“; nachher
  grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/import-db.test.ts`: gestörter Speicher;
  unterbrochene Übernahme wird fortgesetzt. Vorher rot: zweimal „Unerwarteter Fehler“; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts`: bricht bei gestörtem
  Speicher vor Scan, Journal und Object-Write ab. Vorher rot in der Kopie; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

### Z81: Eingabefehler in Durchführungen ohne Feldnamen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Eingabeprüfung der Durchführung meldete „Unzulässige Zeichen“ oder einen unlesbaren
Betrag ohne Feld und ohne Zuordnung.

**Änderung:** Jede Meldung nennt das Feld („Kommentar zu Schritt 2: …“, „Bemerkung <Kennzahl>: …“).
In der Kanzlei führt sie als Sprungziel zum Feld, im Portal steht sie am Feld. Das Portal nennt das
Feld jetzt wie die Kanzlei „Kommentar“.

**Gegenprüfung:** Kanzlei- und Portal-Action nutzen dieselbe Feldlogik.

**Nachweis:**

- `apps/web/src/components/tcms/durchfuehrung/__tests__/feldmeldungen.test.tsx`: Kanzlei und Portal
  nennen und markieren das Feld. Vorher rot in der Kopie ohne Feldnamen (7 Fälle in 3 Dateien);
  nachher grün.

Regeln: `TCMS-DIENST-001`.

### Z82: Wissensanhänge zeigen den Typ der ersten Fassung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Seite und Bearbeitung lasen `kb_attachment.mime_type`, den Typ der ersten Fassung;
ausgeliefert wird die neueste.

**Änderung:** `article-attachments.ts` liest den Typ der neuesten Fassung (`documentVersionMime`);
Symbol und Bildeinfügung folgen ihm.

**Gegenprüfung:** Artikelseite und Editor am echten Einstieg geprüft.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx`: richtet Symbol
  und Einfügen eines Anhangs nach der neuesten Fassung. Vorher rot in der Kopie mit dem Typ
  des Dokuments; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

### Z83: Rückfall auf das vorige Image nutzt eine abgewählte Vorlage

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Geprüft wurde, ob das vorige Image (743580e6) gegen die Datenbank mit allen neuen
Migrationen läuft. Eine echte Unverträglichkeit: Die neue Zuordnung am Rechnungstyp ließ
`email_template_slug` stehen, das alte Image hätte nach einem Rückfall eine abgewählte Vorlage
verwendet.

**Änderung:** Bei geänderter Zuordnung leert die Aktion den alten Verweis. Alle übrigen roten Fälle
der alten Suiten sind gewollte Verhaltensänderungen und einzeln eingeordnet.

**Gegenprüfung:** Die acht roten Fälle sind bestätigt; jeder ist eine gelockerte Prüfung, eine
zusätzliche Policy oder die wörtliche Suche, der zweite Fall des Tagesabschlusses nur Folge des
ersten.

**Nachweis:**

- Suiten von 743580e6 (eigener Export, eigener Prisma-Client) gegen eine eigene, vollständig
  migrierte Datenbank: Web, Worker, Mail, Evidence und packages/db. Vorher gegen die alte Datenbank
  nicht selbst gefahren; nachher Web 1 rot, db 7 rot, Worker, Mail und Evidence grün; tickets-db
  gesondert in passend benannter DB grün.
- `apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx`: hält den alten
  Slug-Verweis nur, solange die Zuordnung unverändert ist. Vorher rot in der Kopie; nachher
  grün.

**Rest:** Rote Fälle des alten Stands, alle unschädlich: deadline-daily-review (2; 111000 erlaubt
Snapshot-Version 2), document-title-search-candidates (Policy-Abgleich; 119000), payroll-intake (1;
115001 verlangt die Prüfung nicht mehr verdeckt), wörtliche Suchbegriffe (125000: title-search-db,
document-title-search-candidates, portal-inbox-contact- und -staff-search-candidates). Folge eines
Rückfalls: gelesene kanzleiweite Hinweise erscheinen wieder als ungelesen (127000).

### Z84: Freigabe vieler Dokumente überschreitet die Abfragegrenze

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Weder die Transaktionsgrenze noch `lock_timeout`: Der ursprüngliche Lauf brach mit
57014 (Abfragegrenze 20 s) im einen INSERT der 200 Freigaben ab. Zwei Zeilentrigger prüften jede
Zeile einzeln gegen document und document_version unter RLS. Kennt der Planer die Tabellengröße
nicht, läuft jede Prüfung über den ganzen Bestand, teils quadratisch.

**Änderung:** Je ein Anweisungstrigger prüft alle Freigaben und alle Ausgabequellen gebündelt, liest
jede Tabelle einmal und ohne Verbund. Bedingungen, Reihenfolge und Meldungen bleiben; Ändern und
Löschen prüfen weiter je Zeile. Keine Zeitgrenze wurde angehoben. Das ANALYZE, mit dem ein früheres
Paket den Test beruhigt hatte, ist entfernt.

**Gegenprüfung:** Bedingungen, Reihenfolge und Meldungen der neuen Anweisungstrigger entsprechen den
alten; der Abschluss derselben Übergabe wartet weiterhin.

**Nachweis:**

- `packages/db/src/__tests__/mandate-handover-checks.test.ts`: liest den Dokumentbestand für
  200 Fassungen nicht je Fassung erneut. Vorher rot mit den alten Triggern in eigener DB:
  Abbruch nach 30 s; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  begrenzt nur die Auswahl auf 200 Fassungen und sagt das. Vorher kein eigener Rotlauf;
  nachher grün, dreimal neben den DB-Suiten des alten Stands, je rund 0,6 s.

Regeln: `CLIENT-OFFBOARDING-001`.

### Z85: Reste in Testdaten, Tests und Dokumentation

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** (a) anonymize.test.ts trug realistische Namen, der Guard war rot; eine neue, noch nicht
versionierte Testdatei wäre es in der CI ebenfalls gewesen. (b) listExtractableDocuments hatte
keinen Test zum Typ der neuesten Fassung. (d) Die Übersicht offener Zuständigkeiten las sich als
vollständig, obwohl das Tax-CMS fehlt.

**Änderung:** (a) Platzhalternamen in anonymize.test.ts, research-stammdaten-db.test.ts und zwei
Kommentaren. (b) Test ergänzt. (c) Baseline war bereits angepasst, nichts zu tun. (d) Der
Dienstvertrag kennt keine Abfrage je Person oder über alle Mandanten; Seite und Rückfrage beim
Deaktivieren sagen deshalb, dass Tax-CMS-Zuständigkeiten fehlen, und verlinken das Tax-CMS.

**Nachweis:**

- `scripts/check-demo-namen.mjs`: ganzer Stand samt neuer Dateien im Container. Vorher
  Regressionslauf; nachher grün.
- `apps/web/src/server/documents/__tests__/version-mime-db.test.ts`: bietet der Subsumtion
  Dokumente nach dem Typ der neuesten Fassung an. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/offene-vorgaenge-db.test.tsx`: sagt bei
  aktivem Tax-CMS, dass dessen Zuständigkeiten fehlen. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/users/__tests__/row-forms-ablehnung.test.tsx`: Rückfrage
  beim Deaktivieren nennt das Tax-CMS. Vorher rot in der Kopie; nachher grün.
- `apps/web/src/__tests__/server-action-style.test.ts`: Baseline. Vorher Regressionslauf; nachher
  grün.

Regeln: `RISK-EXTERNAL-ANONYMIZATION-001`, `DOC-VERSION-IMMUTABILITY-001`, `TCMS-DIENST-001`.

**Rest:** (d) Die Zuständigkeiten selbst erscheinen erst, wenn der Dienst eine Abfrage je Person
anbietet.

### Z86: Ungenutzte Abhängigkeiten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Drei Einträge ohne Import: @tiptap/markdown und xmlbuilder2 in apps/web/package.json,
@eslint/eslintrc in package.json. Selbst bestätigt.

**Änderung:** `@tiptap/markdown` und `xmlbuilder2` aus der Web-App sowie `@eslint/eslintrc` aus dem
Wurzelpaket entfernt; die Lockfile verliert dadurch 103 Zeilen und ändert keine Version.

**Gegenprüfung:** Die Kommentare in pnpm-workspace.yaml und renovate.json sind angeglichen.

**Nachweis:**

- `scripts/check-pnpm-supply-chain.sh`: Lieferkettenprüfung und frische Linux-Installation mit
  leerem Store. Vorher nicht anwendbar; nachher grün.

### Z87: Kalendertagprüfung nimmt Jahr 26 an

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die gemeinsame Kalendertagprüfung isCalendarDay war weiter als ihre Vorgänger: Ein
Formularfeld ohne Datumsgrenze nahm 0026-01-01 an.

**Änderung:** isCalendarDay in lib/fmt.ts ersetzt vier Kopien der Kalendertagprüfung; DSGVO- und
Bescheid-Aktionen nutzen z.iso.date(). control-list.ts nutzt berlinYmd, live-refresh-policy.ts den
Pfadvergleich aus notification-feed.ts, Vollmachts-PDF und die drei Lohn-Uploads readUploadFile,
immediateAnchorLikePatterns escapeLikePattern. packages/tax und Worker teilen formatBerlinDate.

**Gegenprüfung:** Jahre unter 1000 sind wieder ungültig. Lohn-Upload und Vollmachts-PDF mit dem
alten Stand verglichen: gleiche Grenzen und Meldungen.

**Nachweis:**

- `apps/web/src/server/forms/__tests__/validate-answers.test.ts`: 0026-01-01, 0000-01-01, 2026-02-30
  ohne Datumsgrenze. Vorher rot; nachher grün.
- `apps/web/src/lib/__tests__/fmt.test.ts`: unvollständig getippte Jahre. Vorher rot; nachher
  grün.
- `apps/web/src/server/payroll/__tests__/upload-form.test.ts` und poa-pdf-lesen.test.ts: ohne Datei,
  fremder Verweis, falscher Typ. Vorher Gegenproben rot; nachher grün.

Regeln: `YEAR-END-CAMPAIGN-001`, `FORM-SCHEMA-SNAPSHOT-001`, `PAYROLL-INTAKE-001`,
`POA-SIGNING-CONFIRMATION-001`.

### Z88: Ungenutzte Spalten und Enum-Werte

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Spalten und Enum-Wert aus frühen Entwürfen wurden nie angebunden.

**Änderung:** TaxDeadline.amountDue und TaxNotice.appealReason sind in schema.prisma als ungenutzt
gekennzeichnet. Bei ClientResponsibilityRole.VERTRETER steht, dass keine Oberfläche ihn vergibt,
vorhandene Einträge beim Zugriff aber zählen. Keine Migration, keine Entfernung.

**Gegenprüfung:** Mit eigenem Skript alle Felder und Enum-Werte gegen den Produktcode geprüft: genau
amountDue, appealReason und VERTRETER ohne Verwendung, dazu drei von der Datenbank gesetzte
Zeitstempel. Die Kommentare stimmen.

**Nachweis:**

- eigene Schemaanalyse: Felder und Enum-Werte ohne Verwendung. Vorher nicht anwendbar; nachher grün.
- `packages/db/src/__tests__/owner-role-privileges.test.ts`: Rollenrechte. Vorher grün; nachher
  grün.

**Festlegung:** Expand/Contract: nur kennzeichnen.

### Z89: ZIP-Exporte mit falscher Ortszeit

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** ZIP-Exporte schrieben die Ortszeit des Servers in die Einträge. Im Container (UTC)
fehlten ein bis zwei Stunden, am späten Abend stimmte das Datum nicht. Der Guard sah nur
Formatierer, keine getHours-Aufrufe, und prüfte nicht alle Pakete.

**Änderung:** Sanktionsprüfung, StBVV-Berechnungen, Postfachabruf, DSGVO-Export, Nachweiswahl der
GwG-Prüfung, VdB-Nachweisverlauf, Backup-Code-Datei und GwG-Ablaufwarnung nutzen die gemeinsamen
Berliner Formatierer. Wiedervorlagen nennen die Fälligkeit in deutscher Schreibweise.

**Gegenprüfung:** Einträge tragen Berliner Zeit; Zeitpunkte außerhalb 1980 bis 2099 werden auf
beiden Wegen begrenzt (buildZip brach dort ab). Der Guard prüft alle eigenen Pakete und
Stundenzugriffe in Serverzeit. Dateigrößen erscheinen in deutscher Schreibweise.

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

### Z90: Portal zeigt eine Steuererstattung als negative Nachzahlung in Rot

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Kanzlei erfasst zum Bescheid einen Betrag mit Vorzeichen (payAmount, negativ =
Erstattung). Die Portalseite las Erstattung aus refundAmount, das nirgends geschrieben wird, und
zeigte payAmount immer als Nachzahlung.

**Änderung:** Das Portal leitet Erstattung und Nachzahlung aus dem Vorzeichen von payAmount ab und
zeigt die Erstattung als positiven Betrag in Grün. refundAmount zählt nur noch als Rückfall für
Altdaten. Beträge von 0,00 und fehlende Angaben sind farblich neutral, auch bei der Erklärung und
beim Saldo. Dieselbe Farbregel gilt jetzt für den Saldo in der Erklärungsübersicht der Kanzlei, die
„—“ und 0,00 € grün zeigte (gemeinsame Funktion saldoFarbe).

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  fünf Fälle: Betrag -500,00, 500,00, 0,00, leer und Altwert 250 in refundAmount, je Betrag und
  Farbe auf der Portalseite gegen PostgreSQL. Vorher rot: 5 failed, 9 passed (Gegenprobe mit dem
  Stand vor dem Paket); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx`:
  Saldo der Erklärung: Farbe bei Erstattung, Nachzahlung, 0,00 und ohne Angabe. Vorher rot: 2
  failed, 19 passed; nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`, `TAX-NOTICE-APPEAL-001`.

### Z91: Meldung zu überfälligen Rechnungen nennt den Betrag mit Dezimalpunkt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Überfälligkeits-Job setzte den Decimal-Betrag mit toFixed in die Meldung ein; der
Test schrieb „119.00 €“ fest.

**Änderung:** Die Meldung nennt den Bruttobetrag über den de-DE-Währungsformatierer, etwa „1.234,50
€“. Die Testerwartung ist umgestellt.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/invoice-overdue-check.test.ts`: Text der Meldung mit
  Tausenderpunkt, Cent und vollem Euro. Vorher rot: 5 failed, 33 passed (Gegenprobe zusammen mit
  reminders-daily); nachher grün.

Regeln: `INV-DUE-OVERDUE-001`.

### Z92: Weitere Zahlen mit Dezimalpunkt in Ansichten und PDF

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Dieselbe Ursache in weiteren Ansichten: toFixed, String(Decimal) oder Rohwerte statt
der gemeinsamen Formatierer.

**Änderung:** Deutsche Schreibweise für GwG-Anteile (Formular, Kurzangabe, Einreichungsübersicht),
Auswertungen (Stunden, Tage mit Einzahl), B2B-Anteil im Tax-CMS-Profil, Kontrastwert im Branding
sowie Beträge und Zahlen in den PDF der Mandantenassistenz und der Lohnerfassung. Die GwG-Kurzangabe
rundete auf ganze Prozent, 24,9 und 25,1 sahen gleich aus; sie steht jetzt ungerundet. Die
Bruttovergütung im Personalfragebogen steht als Währungsbetrag „4.200,50 €“; nach der ersten
Umsetzung stand dort „4.200,5“, und der Test schrieb das fest.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: Kurzangabe
  bei 24,9, 25,1 und 33,33 Prozent. Vorher rot: 3 failed, erwartet „WB 24,9 %“; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: Anteil in der
  Rollenansicht nach dem Speichern. Vorher rot: 1 failed, „Anteil: 100 %“ nicht gefunden; nachher
  grün.
- `apps/web/src/components/__tests__/gwg-submission-summary.test.tsx`: Anteil in der
  Einreichungsübersicht. Vorher rot: 2 failed, erwartet „33,33 %“; nachher grün.
- `apps/web/src/app/staff/(protected)/reports/__tests__/billing-access.test.ts`: Stunden und Tage
  der Auswertung. Vorher rot: 4 failed, „1.5 h“ und „1.0 Tage“; nachher grün.
- `apps/web/src/components/tcms/programm/__tests__/programm.test.tsx`: B2B-Anteil. Vorher rot: 1
  failed, „37.5 %“; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/branding-a11y.test.tsx`:
  Kontrastangabe. Vorher rot: 1 failed, erwartet „5,17:1“; nachher grün.
- `apps/web/src/server/client-assistance/__tests__/snapshot.test.ts`: Beträge in der Ausgabe,
  Unlesbares bleibt im Wortlaut. Vorher rot: 3 failed, erwartet „1.234,50 €“; nachher grün.
- `apps/web/src/server/payroll/__tests__/pdf.test.ts`: Wochenstunden im PDF. Vorher rot: 1 failed,
  erwartet „Wochenstunden 38,5“; nachher grün.
- `apps/web/src/server/payroll/__tests__/pdf.test.ts`: Bruttovergütung als Betrag mit zwei
  Nachkommastellen. Vorher rot: 1 failed, 3 passed („4.200,5“ statt „4.200,50 €“); nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-REVERIFICATION-VALIDITY-001`, `CLIENT-ASSISTANCE-001`,
`PAYROLL-INTAKE-001`.

**Rest:** Außerhalb von Web, Worker, Mail und PDF geben zwei Betriebsbefehle Größen mit Dezimalpunkt
aus (restore.ts, evidence verify.ts); die Prozentangabe in packages/tcms-domain/src/profil-regeln.ts
ist vendort. Siehe Hinweise.

### Z93: Gebührenrechner sperrt wegen ausgeblendeter Angaben

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim Wechsel des Gebührentatbestands blieben Angaben der früheren Art im Zustand,
obwohl ihre Felder ausgeblendet waren: Anzahl, Ausgangswert, Auslagenbetrag, Anrechnungsziel.

**Änderung:** Der Wechsel auf Zeitgebühr oder manuellen Fremdbetrag setzt die Anzahl auf 1.
Ausgeblendete Werte der früheren Art werden nicht mehr gesendet, eine Anrechnung auf eine nicht mehr
vorhandene Beratungsposition entfällt. Der Rechenweg steht mit Dezimalkomma im Formular.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/stbvv/__tests__/calculator-form.test.tsx`: sechs neue Fälle:
  Wechsel auf Zeit- und Fremdbetrag, geleerter Ausgangswert, frühere Auslagenart, entfallene
  Beratung, Rechenweg. Vorher rot: 6 failed, 9 passed (eigene Gegenprobe, gleiches Ergebnis);
  nachher grün.

Regeln: `STBVV-CALCULATION-001`.

### Z94: Gebührenrechner rundet halbe Cent ab

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Rechnerisch halbe Cent liegen als Gleitkommazahl oft knapp unter der Hälfte. Math.round
rundete sie ab; ein absoluter Number.EPSILON wirkt ab Werten über 2 nicht.

**Änderung:** roundHalfUp hebt solche Werte mit relativer Korrektur über die Grenze und gilt für
Wertgebühr, Auslagen und round2. 605,00 × 4,1/20 ergibt 124,03, 10,75 km ergeben 4,52 Euro. Der
Gegenstandswert steht ohne Rechenrest im Nachweis. Gespeicherte Kalkulationen werden nicht neu
gerechnet.

**Nachweis:**

- `packages/tax/src/stbvv/calculator.test.ts`: halber Cent bei Wertgebühr und Fahrtkosten, Vergleich
  aller Wertgebühren mit exakter Ganzzahlrechnung, Gegenstandswert ohne Rechenrest. Vorher rot: 3
  failed, 12 passed (12402 statt 12403; eigene Gegenprobe, gleiches Ergebnis); nachher grün.

Regeln: `STBVV-CALCULATION-001`, `INV-VAT-TOTALS-001`.

**Festlegung:** Aufrunden ab dem halben Cent ist eine ungeprüfte Produktannahme. Die Regel nennt sie
so und führt sie als offene fachliche Prüffrage.

**Rest:** Fachliche Bestätigung der Rundungsregel durch einen Berufsträger steht aus.

### Z95: Steuererklärung überschreibt neuere Beträge

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** saveTaxFilingAction aktualisierte die Erklärung ohne Standvergleich und ohne
Zeilensperre; das Formular behielt den Anfangsstand.

**Änderung:** Das Formular sendet den angezeigten Stand mit. Der Server sperrt die Zeile, vergleicht
und lehnt einen veralteten Stand mit der üblichen Meldung ab, vor dem Ablegen des PDF und erneut
beim Speichern. Ein neuer Stand der Seite erreicht auch das Formular.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts`:
  drei Fälle gegen PostgreSQL als App-Rolle: älteres Formular mit und ohne PDF abgewiesen; von zwei
  gleichzeitigen Speicherungen wird genau eine angenommen; eine Freigabe dazwischen gilt nicht als
  Änderung (Schutzfall, schon vorher grün). Vorher rot: 2 failed, 12 passed (eigene Gegenprobe,
  gleiches Ergebnis); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx`:
  sendet immer den Stand, dessen Angaben das Formular zeigt. Vorher rot: 1 failed, 20
  passed in der Gegenprobe ohne Stand und Schlüssel (Betrag 100,00 statt 4000,00); nachher grün.

Regeln: `DOC-PORTAL-SHARING-001`, `DOC-UPLOAD-JOURNAL-001`.

### Z96: Übergabeprotokoll druckt Kennungen, Codes und UTC-Zeiten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Stand der Übergabe enthielt nur Kennungen und Codes; Protokoll und Struktur-PDF
druckten sie samt UTC-Zeitstempel.

**Änderung:** Neue Ablagen halten Namen der Freigebenden und Bezeichnungen fest (Manifest-Fassung
3); Protokoll und Seite nennen sie mit Berliner Zeit und deutschem Datum. Das Struktur-PDF nennt
Bezeichnungen und Dezimalkomma (Druckfassung 2). Ablagen der Fassungen 1 und 2 bleiben bytegleich.

**Nachweis:**

- `apps/web/src/server/mandate-expansion/__tests__/pdf.test.ts`: Namen, Bezeichnungen und Berliner
  Zeit im Protokoll; Text der Fassungen 1 und 2 unverändert. Vorher rot: 4 failed, 13 passed
  zusammen mit artifacts.test.ts; nachher grün.
- `apps/web/src/server/mandate-expansion/__tests__/artifacts.test.ts`: Manifest-Fassung 3 bei neuer
  Ablage, begonnene Ablage behält ihre Fassung. Vorher rot: siehe pdf.test.ts (version 2 statt 3);
  nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  Seite, Stand und Protokoll mit Personen, Bezeichnungen und Berliner Daten gegen PostgreSQL. Vorher
  rot: 3 failed, 4 passed (Gegenprobe mit dem Stand vor dem Paket; der rote Lauf fehlte bisher);
  nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx`:
  Struktur- und Übergabeansichten mit Bezeichnungen und deutschen Daten. Vorher rot: 3 failed, 4
  passed (Gegenprobe zusammen mit gwg-structure-panel); nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`, `MANDATE-STRUCTURE-001`.

### Z97: Interne Codes und ISO-Daten in Ansichten und Meldungen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Dieselbe Ursache in weiteren Ansichten: Status, Arten und Personen gingen als Code oder
UUID, Daten als ISO-Text oder UTC-Zeitstempel in Text und Meldungen. Tests schrieben das zum Teil
fest.

**Änderung:** Bezeichnungen und Namen statt Codes in Sanktionsabgleich, Gebührenkalkulation,
globaler Suche, Sicherungskarte der Administration, Bescheidzeile, GwG-Einladung beim Onboarding,
Bescheid-Erinnerung des Workers und in den Ablehnungen unzulässiger Statuswechsel bei Bescheid,
Rechnung und Betroffenenanfrage. Ausgeschiedene ohne Datensatz heißen „unbekannte Person“. Dazu
gekommen: Vollmachtsstatus in der VDB-Vorbereitung, Mandantenart und Hinweise der
DSGVO-Anonymisierung, Rechnungsmodus und Einzelrechte in Gebührenrechner und Übergabe,
Workflow-Auswertung, Rückfalltext der n8n-Übergabe. Datumsangaben stehen in deutscher Schreibweise
statt als ISO-Datum in den Hinweisen zu Urlaub, Abwesenheit, Bescheidfristen und Wiedervorlagen,
beim Vertragszeitraum in den Einwilligungsoptionen und beim Zeitraum einer Quantenlos-Ziehung. Die
Meldung zum Bruch der Audit-Kette und der TSA-Test nennen Kanzleizeit statt UTC. Erinnerungen mit
der früheren Datumsschreibweise erkennt der Worker weiter, sonst käme in derselben Stufe eine
zweite.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/screening/__tests__/page.test.tsx`: Name,
  „System“ und Ergebnis in Leseform. Vorher rot: 1 failed (neue Datei); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/stbvv/__tests__/page.test.tsx`: nennt die
  bearbeitende Person mit Namen. Vorher rot: 1 failed; nachher grün.
- `apps/web/src/app/api/staff/search/__tests__/route.test.ts`: Untertitel der Treffer mit
  Bezeichnungen. Vorher rot: 1 failed, 4 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/__tests__/admin-status-cards.test.tsx`: fehlgeschlagene
  Sicherung. Vorher rot: 1 failed; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row-vm.test.ts`:
  Benachrichtigung, Einwilligung, Voraussetzungen, Postantrag. Vorher rot: 1 failed; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts`:
  „Bestandskräftig“ → „Neu“ ist nicht zulässig. Vorher rot: 1 failed; nachher grün.
- `apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts`: unzulässige Wechsel mit
  Bezeichnungen. Vorher rot: 2 failed; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`:
  begonnene und abgelaufene Einladung. Vorher rot: 2 failed; nachher grün.
- `apps/web/src/server/dsgvo/__tests__/workflow.test.ts`: unzulässiger Wechsel mit Bezeichnungen.
  Vorher rot: 1 failed, 8 passed; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily.test.ts`: Erinnerung nennt „GewSt-Messbescheid“.
  Vorher rot: 1 failed, 21 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/page.test.tsx`: Mandantenart
  mit Bezeichnung (neue Datei). Vorher rot: Teil des Laufs mit 6 failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/poa-signer-actions.test.ts`:
  Ablehnung ohne Codes. Vorher rot: Teil des Laufs mit 6 failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/tax-data-actions.test.ts`:
  Ablehnung ohne Codes. Vorher rot: Teil des Laufs mit 6 failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/stbvv/__tests__/page.test.tsx`: Rechnungsmodus
  und Einzelrecht mit Bezeichnung. Vorher rot: Teil des Laufs mit 6 failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/stbvv/__tests__/actions.test.ts`: Ablehnung nennt „In-App“.
  Vorher rot: Teil des Laufs mit 6 failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx`:
  Vollmachtsstatus und Einzelrecht mit ihren Bezeichnungen. Vorher rot: Teil des Laufs mit 6
  failed, 76 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx`: Zeitraum und
  Werktage im Hinweis zu Urlaubsantrag und gemeldeter Abwesenheit, offenes Ende. Vorher rot: 11
  failed, 13 passed; nachher grün.
- `apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts`: Vertragszeitraum eines
  Dienstleisters mit beiden, einem und keinem Datum. Vorher rot: 3 failed, 12 passed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/quantenlos/__tests__/quantenlos-ziehungen.test.tsx`:
  Zeitraum einer Ziehung (neue Datei). Vorher rot: 1 failed; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/settings/__tests__/infra-actions-tsa.test.ts`: Zeitpunkt
  des TSA-Tests in Kanzleizeit. Vorher rot: 1 failed, 1 passed; nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily.test.ts`: Datum in Wiedervorlage und
  Bescheid-Erinnerung. Vorher rot: 1 failed (Lauf zusammen mit audit-verify-check: 2 failed, 39
  passed); nachher grün.
- `apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts`: Frist in deutscher
  Schreibweise; eine Erinnerung mit früherer Schreibweise verhindert eine zweite in derselben Stufe.
  Vorher rot: 1 failed, 8 passed; der zweite Fall ohne die Erkennung ebenfalls 1 failed, 8 passed;
  nachher grün.
- `apps/worker/src/jobs/__tests__/audit-verify-check.test.ts`: erster Bruch mit Audit-ID und
  Kanzleizeit, Zeitpunkt nach Mitternacht Berliner Zeit. Vorher rot: 1 failed; nachher grün.
- `apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts`: Rückfalltext bei
  gescheiterter n8n-Übergabe ohne Fehlertext. Vorher rot: 1 failed, 28 passed; nachher grün.

Regeln: `GWG-SCREENING-001`, `ACCESS-SEARCH-SCOPE-001`, `STBVV-CALCULATION-001`,
`TAX-NOTICE-APPEAL-001`, `DSGVO-REQUEST-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`,
`VDB-PREPARATION-001`, `DSGVO-MANDATE-ANONYMIZATION-001`, `POA-SIGNER-RETENTION-001`,
`CLIENT-OFFBOARDING-001`, `ABSENCE-CALENDAR-001`, `DSGVO-CONSENT-SNAPSHOT-001`,
`TCMS-SAMPLE-PROOF-001`, `AUDIT-VERIFY-ALERT-001`, `AUDIT-HASH-CHAIN-001`, `WORKFLOW-LIFECYCLE-001`.

**Rest:** Drei Dateien anderer Pakete sind offen, siehe sf6-zusatz-rest. CSV-Exporte (Mandantenart,
Rechnungsstatus, Anforderungsstatus) geben weiter Codes aus, siehe Hinweise.

### Z98: Interne Codes in Posteingang, Rückfragen und Einwilligungsstand

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Dieselbe Ursache wie sf6-zusatz an drei Dateien, die zum Paket schlusslisten gehören
und gerade von dessen Gegenprüfung bearbeitet werden.

**Änderung:** Nichts geändert, weil dieses Paket fremde Dateien nicht anfassen darf.

**Gegenprüfung:** Posteingang, Rückfragen zu Bescheiden und der Einwilligungsstand des Mandanten
nennen Status, Steuerart, Größen und Daten in Leseform. Der Titel einer Rückfrage wird beim Anlegen
gespeichert; bereits gespeicherte Rückfragen behalten ihren Titel, und keine Stelle vergleicht ihn.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx`: nennt Status und Größe
  mit Bezeichnung und Einheit. Vorher rot (Gegenprobe des Prüfers: 2 failed); nachher grün.
- `apps/web/src/app/staff/(protected)/interactions/__tests__/bescheid-rueckfrage-db.test.ts`: Titel
  der Rückfrage „Einkommensteuer 2025“. Vorher rot (Gegenprobe des Prüfers: 5 failed in den
  DB-Suiten); nachher grün.
- `apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts`: nennt im Einwilligungsstand
  den Vertragszeitraum mit deutschem Datum. Vorher rot (Gegenprobe des Prüfers); nachher grün.

Regeln: `TAX-NOTICE-DECISION-001`, `MAIL-INBOX-001`, `DSGVO-CONSENT-SNAPSHOT-001`.

### Z99: Strukturseite nennt eine offene Ablage mit internem Code

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Strukturseite gab den Status einer nicht abgeschlossenen PDF-Ablage unverändert
aus.

**Änderung:** Statt `RESERVED` oder `PENDING` steht „Ablage noch unvollständig“ wie bei der
Mandatsübergabe.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  nennt eine Ablage im Stand RESERVED unvollständig. Vorher rot: expected 'Version 1 ·
  mandate-artifact/1 · RESE…' to contain 'Ablage noch unvollständig'; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  nennt eine Ablage im Stand PENDING unvollständig. Vorher rot: expected 'Version 1 ·
  mandate-artifact/1 · PEND…' to contain 'Ablage noch unvollständig'; nachher grün.

Regeln: `MANDATE-STRUCTURE-001`.

### Z100: Nach einem Teilerfolg sendet die Wiederholung keine Anlagen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** `clearOneTimeInputs` leerte nach jedem ok-Ergebnis die Dateifelder. Bei einem
Teilerfolg (Warnung) blieben die Dateinamen in der Anzeige stehen, das Feld war aber leer; die
Wiederholung sendete keine Anlagen.

**Änderung:** `useActionForm`/`ActionForm` kennen `keepFiles`: Bei einem Teilerfolg behält das
Dateifeld seine Auswahl, Kennwörter werden weiter geleert. Die TCMS-Formulare setzen es bei einer
Warnung. Der Anlagen-Upload im Portal und das Meldeformular senden beim zweiten Versuch genau die
angezeigten Dateien. Beim Speichern eines Kontrollentwurfs (Portal und Kanzlei) entstehen nur noch
die Felder neu: Gewählte Dateien, ihr Hinweis und im Portal der Fokus auf dem Knopf bleiben stehen.
Die Attrappe für Dateifelder leert die Auswahl jetzt auch bei `form.reset()` wie der Browser.

**Nachweis:**

- `apps/web/src/components/tcms/portal/__tests__/anlagen-upload.test.tsx`: Teilerfolg: Hinweis,
  zweites Absenden sendet die angezeigten Dateien. Vorher rot: expected [] to deeply equal [
  'a.csv', 'b.csv' ]; nachher grün.
- `apps/web/src/components/tcms/__tests__/meldung-schluessel.test.tsx`: offener Ausgang: die
  Wiederholung sendet Schlüssel und angezeigte Anlagen erneut. Vorher rot: expected [] to
  deeply equal [ 'vertrag.pdf', 'umsatz.csv' ]; nachher grün.
- `apps/web/src/components/__tests__/action-form-behaviour.test.tsx`: leert nach Erfolg Dateien
  und Kennwörter, mit `keepFiles` nur die Kennwörter. Vorher rot: expected [] to deeply equal
  [ 'a.csv' ] (Gegenprobe ohne die Auswertung von `keepFiles`); nachher grün.
- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal-seiten.test.tsx`: Entwurf speichern
  lässt begonnene Anlagen samt Hinweis und den Fokus stehen. Vorher rot: expected <body> to
  be <button type="submit"> (Fokus und Dateifeld weg); nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx`:
  neuer Stand der Angaben: Felder folgen, das Nachweisformular behält Datei und Meldung.
  Vorher rot: Dateifeld wurde durch ein leeres ersetzt; nachher grün.

Regeln: `TCMS-NACHWEIS-001`, `TCMS-DIENST-001`.

### Z101: Einwilligungskatalog überschreibt eine fremde Änderung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Katalogeditor hielt die Optionen in useState, nahm `expectedRevision` aber direkt
aus den Props. Nach einem Neuaufbau der Seite sendete er alte Eingaben mit dem neuen Stand und
überschrieb eine fremde Änderung ohne Meldung.

**Änderung:** Der Editor sendet über `FormRevision` den Stand, aus dem seine Eingaben stammen. Die
Action gibt den gespeicherten Stand zurück, damit mehrere eigene Speicherungen nacheinander
gelingen. Eine ältere Ansicht wird abgewiesen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/privacy/__tests__/consent-options-db.test.tsx`:
  überschreibt nach einem Neuaufbau der Seite keine Änderung einer anderen Person. Vorher
  rot: kein Konflikt gemeldet, fremder Katalog überschrieben; nachher grün.
- `apps/web/src/app/staff/(protected)/admin/privacy/__tests__/consent-options-db.test.tsx`:
  speichert mehrmals nacheinander, auch bevor die Seite neu geladen ist. Vorher rot:
  expected { active: true }, received undefined; nachher grün.

Regeln: `DSGVO-CONSENT-SNAPSHOT-001`.

### Z102: Weitere Formulare senden alte Eingaben mit neuem Stand

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Dieselbe Ursache wie Z101: Weitere Formulare behielten offene Eingaben beim Neuaufbau
und sendeten dazu den neuen Stand aus den Props (Lohnvorgang in Kanzlei, Portal und
Arbeitnehmerlink, Jahreszuordnung der Abhängigkeiten, Ansprechpartner im Onboarding,
Tax-CMS-Profil). Übersehen war „Externe Prüfung dokumentieren“ (Sofortmeldung) im Lohnvorgang.

**Änderung:** `FormRevision` hebt den Stand nur noch, wenn die Felder ihn zeigen oder sich dieselben
Angaben nicht geändert haben (`savedInput`, `name`). Die genannten Formulare nutzen es; die
Lohn-Actions geben den gespeicherten Stand zurück. „Profil ändern“ friert den gelesenen Stand ein
und weist auf eine zwischenzeitliche Änderung hin. Der Nachweis zur Sofortmeldung nutzt dieselbe
Bindung: Hat inzwischen jemand anderes einen Nachweis festgehalten, wird die offene Eingabe
abgewiesen statt ihn zu ersetzen. Die Regel PAYROLL-INTAKE-001 beschreibt die mitgesendete Revision.

**Nachweis:**

- `apps/web/src/components/__tests__/form-revision.test.tsx`: folgt trotz offener Eingaben,
  wenn sich nur andere Teile des Datensatzes geändert haben. Vorher rot: expected [ '1',
  'eigene' ] to deeply equal [ '2', 'eigene' ]; nachher grün.
- `apps/web/src/components/__tests__/form-revision.test.tsx`: kennt nach dem eigenen Speichern
  die gespeicherten Angaben erst mit dem Refresh. Vorher rot: expected [ '2', 'weitere' ] to
  deeply equal [ '3', 'weitere' ]; nachher grün.
- `apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx`: überschreibt mit offenen
  Eingaben keine Angaben aus einem anderen Fenster. Vorher rot: expected { resumeId: '',
  …(22) } to match object { revision: '3', firstName: 'Anna M.' }; nachher grün.
- `apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx`: hebt den Stand
  bei offenen Eingaben nur ohne fremde Änderung derselben Angaben. Vorher rot: expected {
  resumeId: '', …(13) } to match object { revision: '1', …(1) }; nachher grün.
- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: überschreibt mit
  offenen Eingaben keine fremde Änderung derselben Angaben. Vorher rot: expected [ '3',
  'Buchhaltung' ] to deeply equal [ '2', 'Buchhaltung' ]; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/profil/__tests__/seite.test.tsx`: „Profil
  ändern“ behält beim Neuaufbau den Stand, auf dem die Eingaben beruhen. Vorher rot:
  expected { …(4) } to deeply equal { …(4) }; nachher grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/dependencies-year.test.tsx`:
  überschreibt mit einer offenen Eingabe kein inzwischen bestätigtes Jahr. Vorher rot:
  expected '2025' to be '2024'; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`: hebt
  den Stand der Vorbelegung bei offenen Eingaben nicht an. Vorher rot: expected { …(7) } to
  match object { …(3) }; nachher grün.
- `apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx`: ersetzt keinen
  Nachweis zur Sofortmeldung, den inzwischen jemand anderes festgehalten hat. Vorher rot:
  expected { resumeId: '', …(4) } to match object { revision: '2' } (gesendet wurde '3'); nachher
  grün.
- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: ersetzt einen Nachweis zur
  Sofortmeldung nicht aus einer älteren Ansicht. Vorher nicht einzeln rot gesehen; neu ist die
  zurückgegebene Revision, die Ablehnung einer alten Revision bestand schon; nachher grün.

Regeln: `PAYROLL-INTAKE-001`, `WORKFLOW-DEPENDENCY-001`, `TCMS-DIENST-001`.

**Festlegung:** Die Prüfentscheidung im Lohnvorgang („Kanzleiprüfung und Rückgabe“) sendet weiter
den angezeigten Stand: Sie gilt dem, was die Seite gerade zeigt, und würde sonst nach eigenen
Änderungen auf derselben Seite abgewiesen. `FormVersion` im DSGVO-Antrag bleibt eigenständig, weil
es den Stand am Zurücksetzen des Formulars erkennt.

### Z103: Meldung zur Mandatsübergabe verschwindet sofort

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Meldung stand im Formular, das die Seite mit dem gespeicherten Stand im `key` neu
aufbaut. Sie verschwand, bevor sie jemand lesen konnte; mit dem Absendeknopf fiel auch der
Tastaturfokus auf die Seite zurück.

**Änderung:** `ActionForm` mit `successMessage` zeigt seine Meldung über eine umgebende
`SavedMessageScope`, die Vorbereitung der Mandatsübergabe steht darin. Die gemeinsame Statuszeile
`SavedMessageLine` übernimmt den Fokus, wenn der Absendeknopf verschwunden ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx`:
  Mandatsübergabe: nach der ersten Vorbereitung. Vorher rot: expected null to be truthy
  (Meldung fehlt nach dem Neuaufbau); nachher grün.
- `apps/web/src/components/__tests__/saved-message.test.tsx`: Rechtsträger-Angaben und
  Mandantenhilfe: Fokus auf der Meldung. Vorher rot: expected <body> to be <div role="status">;
  nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`.

### Z104: Meldung zu VDB, GwG-Struktur und Tax-CMS verschwindet sofort

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Meldung stand im Formular, das die Seite mit dem gespeicherten Stand im `key` neu
aufbaut. Sie verschwand, bevor sie jemand lesen konnte; mit dem Absendeknopf fiel auch der
Tastaturfokus auf die Seite zurück.

**Änderung:** VDB-Nachweis, GwG-Strukturbindung und Einrichtungsassistent des Tax-CMS zeigen die
Meldung über `SavedMessageScope`; ein folgender Fehler oder ein anderer Schritt nimmt sie weg.
Struktureditor, Rechtsträger-Angaben, Steuerdaten und Mandantenhilfe nutzen dieselbe Statuszeile
samt Fokusübernahme.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx`: VDB:
  nach dem Protokollieren eines Nachweises. Vorher rot: expected null to be truthy; nachher
  grün.
- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx`:
  GwG-Prüfung: nach dem Binden einer Strukturversion. Vorher rot: expected null to be truthy;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/__tests__/seite.test.tsx`:
  bleibt nach dem Neuaufbau stehen, übernimmt den Fokus und weicht einem Fehler. Vorher
  rot: Unable to find an element with the text: Entwurf gespeichert.; nachher grün.

Regeln: `VDB-PREPARATION-001`, `MANDATE-STRUCTURE-001`, `GWG-BENEFICIAL-OWNERS-001`.

**Festlegung:** „Verbindung entfernen“ bei den Abhängigkeiten zeigt keine bleibende Meldung: Die
Zeile selbst verschwindet, die Änderung ist sichtbar.

### Z105: Kein Test gegen verschwindende Erfolgsmeldungen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Kein Test verhinderte neue Formulare, deren Erfolgsmeldung beim Neuaufbau verloren
geht.

**Änderung:** Neuer Strukturtest ohne Ausnahmenliste: Ein `ActionForm` mit `successMessage`, dessen
`key` oder der eines umgebenden Elements mehr als Kennungen enthält, muss in `SavedMessageScope`
stehen. Er meldet jetzt auch eine Hülle, die selbst mit dem Stand neu entsteht (eigener `key` oder
umgebendes Element), und behandelt Fassungskennungen wie `versionId` als Stand.

**Nachweis:**

- `apps/web/src/__tests__/erfolgsmeldung-stand.test.ts`: jede Erfolgsmeldung übersteht den
  Neuaufbau ihres Formulars. Vorher rot: gegen die Quellen des geprüften Stands vier Funde
  (Mandatsübergabe zweimal, VDB, GwG-Struktur); nachher grün.
- `apps/web/src/__tests__/erfolgsmeldung-stand.test.ts`: erkennt eine Hülle, die selbst mit
  dem Stand neu entsteht. Vorher rot: expected [ false ] to deeply equal [ true ]; nachher grün.
- `apps/web/src/__tests__/erfolgsmeldung-stand.test.ts`: erkennt den Stand am Formular und an
  umgebenden Elementen (Fall `versionId`). Vorher rot: expected [ false ] to deeply equal [ true
  ]; nachher grün.

**Festlegung:** Formularbausteine mit eigenem `useSavedMessage` erfasst der Strukturtest nicht; sie
sind durch die Tests ihrer Seiten belegt.

### Z106: „Plan gespeichert.“ der Signal-Suche verschwindet

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Gleiche Ursache wie Z103: Der Zeitplan der Signal-Suche baut sich mit dem neuen Plan neu
auf, „Plan gespeichert.“ verschwand.

**Änderung:** Die Bestätigung des Zeitplans bleibt nach dem Neuladen des Status stehen und weicht
beim nächsten Speichern.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/signal-embedding-card-structure.test.tsx`:
  zeigt die Bestätigung des Plans auch nach dem Neuladen des Status. Vorher rot: Unable
  to find an element with the text: Plan gespeichert.; nachher grün.

### Z107: Hinweis auf offene Portal-Sitzungen verschwindet beim Mandatsabschluss

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Abschluss des Mandats nimmt die Vorbereitung und damit das Formular von der Seite.
Auch die Meldung über nicht bestätigte Token-Widerrufe verschwand, obwohl CLIENT-OFFBOARDING-001 sie
ausdrücklich verlangt.

**Änderung:** Der Abschluss ist eine eigene Komponente, die ohne Vorbereitung eingehängt bleibt. Sie
zeigt danach „Mandat beendet, Portal gesperrt.“ oder „Das Mandat ist beendet.“ mit den unbestätigten
Widerrufen. Die Bestätigung gilt weiter nur für den gespeicherten Prüfstand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx`:
  Mandatsabschluss: nennt einen nicht bestätigten Token-Widerruf auch nach dem Neuaufbau.
  Vorher rot: Unable to find an accessible element with the role "alert"; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`.

**Festlegung:** Stichprobe der übrigen Sitzungswiderrufe (Ansprechpartner, berufliches Profil,
GwG-Ablehnung, DSGVO-Anonymisierung): Sie widerrufen vor der Änderung und brechen bei einem Fehler
ab, ein Teilerfolg entsteht dort nicht.

### Z108: Rollenbereich lässt sich nach anderer Änderung nicht speichern

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Rollenformular las Angaben und Revision nur einmal in useState. Nach dem Speichern
der allgemeinen Angaben sendeten „Rollendaten speichern“ und „Nicht mehr wirtschaftlich berechtigt“
die alte Revision.

**Änderung:** Der offene Rollenbereich übernimmt einen neuen Stand der Seite; ein schon eingegebener
Anteil bleibt stehen. Wurde der Anteil inzwischen anderswo geändert, behält die Eingabe ihre alte
Revision und wird abgewiesen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert den Anteil nach einer Änderung der allgemeinen Angaben. Vorher rot: expected {
  nationality: 'AT', pct: '50' } to deeply equal { nationality: 'AT', pct: '40' }; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  entfernt die Person nach einer Änderung der allgemeinen Angaben. Vorher rot: expected {
  nationality: 'AT', pct: '50' } to be null; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  überschreibt einen anderswo geänderten Anteil nicht mit der offenen Eingabe. Vorher rot:
  expected '50' to be '75' (neuer Anteil nicht übernommen; die Abweisung selbst bestand schon);
  nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`.

### Z109: „Gespeichert.“ neben einer noch nicht abgelegten Fassung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Formulare zum Ablegen der Struktur- und Übergabeausgaben blieben beim Wechsel der
Fassung bestehen. „Gespeichert.“ stand dann neben einer neuen Fassung, von der noch nichts abgelegt
war.

**Änderung:** Die Meldung gilt nur der abgelegten Fassung und verschwindet mit ihr. Der Strukturtest
kennt die Übergabe als begründete Ausnahme.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  nimmt die Meldung einer Ablage zurück, sobald eine neue Fassung vorliegt. Vorher rot,
  für jede der beiden Seiten einzeln; nachher grün.

Regeln: `CLIENT-OFFBOARDING-001`, `MANDATE-STRUCTURE-001`.

### Z110: Schaltfläche zum Löschen eines Sicherheitsschlüssels falsch benannt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Beim Löschen eines Sicherheitsschlüssels nannte die Schaltfläche im Screenreader nicht
den sichtbaren Text (WCAG 2.5.3). Eine Suche über alle Schaltflächen und Links mit eigenem Namen
fand keine weitere Stelle.

**Änderung:** Der Name beginnt mit dem sichtbaren Text, auch während des Löschens.

**Nachweis:**

- `apps/e2e/tests/12-accessibility.spec.ts`: Regel label-content-name-mismatch auf den geprüften
  Seiten; Sicherheitsschlüssel nur per Quelltextsuche. Vorher E-Mail-Vorlagen rot (Fehler aus der
  Behebung, vor Abschluss behoben); nachher grün (alle neun Fälle, 23. Dezember).

### Z111: Namensänderung einer Vertretung verwirft offene GwG-Eingaben

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Rollenbereich und Rechtsträger-Angaben trugen die Revision des ganzen Rechtsträgers im
`key`. Dazu gehören die Namen aller Vertretungen. Jede Namensänderung baute beide neu auf und
verwarf offene Eingaben ohne Hinweis. Nach dem Speichern der Rechtsträger-Angaben lud die Seite
nicht neu; die Rollenbereiche wiesen danach jedes Speichern als „zwischenzeitlich geändert“ ab.

**Änderung:** Beide Formulare übernehmen den neuen Stand der Seite und behalten offene Eingaben. Hat
jemand anderes die Rechtsträger-Angaben oder die Rollen der Person geändert, gelten dessen Werte.
Wird ein Speichern abgewiesen, lädt die Seite den aktuellen Stand nach, und die Meldung bleibt
stehen. „Gespeichert.“ verschwindet, sobald andere Werte gelten. Zwei frühere Fassungen dieser
Behebung hatten eigene Fehler; die Gegenprüfungen fanden sie.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  und speichert den offenen Anteil derselben Person. Vorher rot: expected undefined to be '40';
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  und speichert den offenen Anteil einer anderen Person. Vorher rot: expected undefined to be '40';
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  und speichert die offene Rollenwahl, ohne neuere Angaben zu überschreiben. Vorher rot:
  expected undefined to be true; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  und speichert offene Rechtsträger-Angaben. Vorher rot: expected 'HRB 1' to be 'HRB 7'; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  nach dem Entfernen der wirtschaftlichen Berechtigung die geltenden Rollen. Vorher rot mit
  der ersten Fassung: Bereich blieb mit alter Auswahl offen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  den vor dem Neuladen zurückgesetzten Stand (ohne weitere Änderung). Vorher rot mit der ersten
  Fassung: expected 'HRB 7' to be 'HRB 1'; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  überschreibt einen anderswo geänderten Anteil nicht mit der offenen Eingabe. Vorher rot
  mit der ersten Fassung: fremder Anteil nicht angezeigt; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`.

### Z112: GwG: Speichern ohne Änderung nimmt Einreichung und Risikobewertung zurück

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Formulare für Personen, Rollen und Rechtsträger meldeten dem Risikoformular bei
jedem Speichern eine Rücknahme der Bewertung, auch wenn der Server nichts geändert hatte. Das
Risikoformular erwartete danach den leeren Stand und ließ sich bis zum Neuladen nicht speichern.
Zusätzlich hielt der Server ältere Strukturtexte mit Windows-Zeilenumbruch (CRLF) für geändert, seit
Eingaben mit LF ankommen: Speichern ohne Änderung nahm eine laufende Einreichung zurück und löschte
die Risikobewertung. Dieser zweite Teil ist eine Folge der Zeilenumbruch-Behebung aus dieser
Änderungsreihe.

**Änderung:** Der Server nennt in der Antwort, ob er die Bewertung zurückgenommen hat; nur dann
zieht das Risikoformular nach, und nur, wenn eine gespeichert war. Der Vergleich gleicht die
Zeilenumbrüche älterer Texte an.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: löst
  mit unverändertem Speichern nichts aus, auch bei älterem Text mit CRLF. Vorher rot:
  Prüfung danach DRAFT statt IN_REVIEW; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  meldet keine Rücknahme, wenn noch keine Bewertung gespeichert war. Vorher rot: Hinweis
  erschien; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z113: GwG: Rollenwechsel und Prüfungsabschluss behandeln offene Eingaben falsch

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Ausweisbezug einer Person nennt ihre Rolle und diente zugleich als Schlüssel ihrer
Karte. Erhielt oder verlor sie die Vertretung, baute sich die ganze Karte neu auf. „Rollen
speichern“ schloss außerdem den Bereich samt eingegebenem Anteil. Nach dem Abschluss der Prüfung
zeigten offene Formulare weiter nie gespeicherte Eingaben. Nach dem Abbrechen sendeten die
allgemeinen Angaben die frühere Revision.

**Änderung:** Die Karte bleibt beim Rollenwechsel stehen. Ein eingegebener Anteil hält den
Rollenbereich offen, mit dem Hinweis, dass er noch nicht gespeichert ist. Abgeschlossene Prüfungen
zeigen nur Gespeichertes. Abbrechen übernimmt den geltenden Stand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  beim Rollenwechsel offene Angaben und den Anteil derselben Person. Vorher rot: Eingaben
  nach „Rollen speichern“ verschwunden; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  nach dem Abschluss der Prüfung nur Gespeichertes. Vorher rot: Feld zeigte HRB 7 statt HRB
  1; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  beginnt nach dem Abbrechen mit dem inzwischen geltenden Stand. Vorher rot: expected
  'revision-alt' to be 'revision-neu'; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-review-state.test.ts`:
  übernimmt die neue Kennung derselben Person. Vorher rot: Auswahl blieb leer; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-cards.test.ts`: behält den
  Schlüssel über jede Folge von Rollenwechseln. Vorher neu; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-PERSON-LINKS-001`.

### Z114: Ältere Texte mit CRLF gelten an drei Stellen als geändert

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Eingaben kommen seit der Zeilenumbruch-Behebung mit LF an, ältere Texte sind mit CRLF
gespeichert. Drei weitere Vergleiche hielten beides für verschieden: der Hash des
Datenschutzhinweises im Onboarding, die Sperre gegen eine doppelte Strukturbindung und die Erkennung
offener Eingaben in Formularen mit Revision.

**Änderung:** Alle drei gleichen die Umbrüche vor dem Vergleich an.

**Nachweis:**

- `packages/db/src/__tests__/privacy-notice.test.ts`: ergibt für ältere Angaben mit CRLF
  denselben Text wie nach erneutem Speichern. Vorher rot: Texte verschieden; nachher grün.
- `apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts`: rejects the same version
  and note again, even if the stored note has CRLF. Vorher rot: zweite Bindung angelegt;
  nachher grün.
- `apps/web/src/components/__tests__/form-revision.test.tsx`: hält einen älteren mehrzeiligen
  Text mit CRLF nicht für eine offene Eingabe. Vorher rot: expected [ '1', 'fremd' ] to
  deeply equal [ '2', 'fremd' ]; nachher grün.

Regeln: `DSGVO-CONSENT-SNAPSHOT-001`, `MANDATE-STRUCTURE-001`.

### Z115: GwG: Abgeschlossene Prüfung zeigt ungespeicherte Risikobewertung und Ausweisangaben

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Risikoformular und Ausweiskarte sperrten nach dem Abschluss nur die Felder. Angezeigt
wurden weiter die offenen Eingaben: bei gespeicherter Stufe HIGH etwa LOW samt eigenem Score, an der
Ausweiskarte eine nie gespeicherte Nummer. Die Neuerfassung behielt bedienbare Knöpfe. Bei den
übrigen GwG-Formularen war das schon behoben (Z113).

**Änderung:** Beide zeigen nach dem Abschluss allein den gespeicherten Stand, ohne Hinweise auf
offene Eingaben und ohne Knöpfe.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  zeigt nach dem Abschluss der Prüfung nur die gespeicherte Bewertung. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: zeigt nach
  dem Abschluss der Prüfung nur gespeicherte Ausweisangaben. Vorher rot; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z116: GwG: Formular bleibt nach einer fremden Rücknahme gesperrt oder meldet weiter Erfolg

Behoben, in der Gegenprüfung nachgebessert: siehe Z159.

**Ursache:** Risikoformular und Ausweiskarte erkannten einen neuen Seitenstand daran, dass seine
Revision noch nicht vorgekommen war. Nahm jemand eine Änderung zurück, galt wieder eine bekannte
Revision: Das Formular blieb im Konflikt gesperrt oder zeigte „Risikobewertung gespeichert.“ neben
dem alten Stand, und jedes Speichern wurde bis zum Neuladen abgewiesen.

**Änderung:** Maßgeblich ist jeder neue Stand der Seite, auch wenn er einem früheren gleicht; an der
Ausweiskarte nur einer, der nach der letzten eigenen Änderung geladen wurde (Z159). Jedes Speichern
und jede Abweisung lädt die Seite nach. Erfolgsmeldungen stehen nur, solange der eigene gespeicherte
Stand gilt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  löst den Konflikt mit einer zurückgesetzten fremden Bewertung (zwei Fälle). Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  zeigt die Rücknahme der eigenen Bewertung statt der Erfolgsmeldung. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx`:
  lädt nach einer Abweisung den fremden Stand nach und lässt ihn übernehmen. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-document-review-state.test.ts`:
  zeigt eine fremde Rücknahme, aber keinen vor dem eigenen Speichern geladenen Stand.
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: nimmt die
  Erfolgsmeldung zurück, sobald ein anderer Stand gilt. Vorher rot; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z117: GwG: Unverändertes Speichern nimmt Einreichung und Ausweisbestätigung zurück

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Risikobewertung und Ausweisangaben schrieben immer, auch bei gleichen Werten. Eine
laufende Einreichung fiel dadurch auf Entwurf zurück, ein geprüfter Ausweis verlor seine
Bestätigung. Bei Vertretungen zählte schon ein doppeltes Leerzeichen im gespeicherten Namen als
Änderung.

**Änderung:** Beide Dienste vergleichen vor dem Schreiben. Gleiche Werte prüfen nur, ob der Stand
noch gilt, und ändern nichts; die Ausweiskarte sagt das. Leerraum in Vertreternamen zählt nicht als
Änderung.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: unverändertes Speichern nimmt nichts
  zurück. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: wertet
  Leerzeichen in einem gespeicherten Namen nicht als Änderung. Vorher rot: 'Erika Beispiel'
  statt 'Erika Beispiel'; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-OCR-ASSIST-001`.

**Festlegung:** Unverändertes Speichern von Risikobewertung und Ausweisangaben lässt Einreichung und
Bestätigung bestehen. Die Regel verlangt die Rücknahme nur bei einer inhaltlichen Änderung; fachlich
bestätigt ist das nicht.

### Z118: GwG: Rollenwechsel trennt Ausweis, Auswahl und Vorschläge von der Person

Behoben, in der Gegenprüfung nachgebessert: siehe Z123, Z124, Z125.

**Ursache:** Erhält eine wirtschaftlich berechtigte Person die Vertretung, wechselt die Kennung,
unter der die Seite sie führt. Die Ausweiskarte hielt das für eine ungespeicherte Zuordnung und bot
bei unbestätigtem Ausweis „Als geprüft markieren“ an, das der Server immer abwies. Eine bewusst
gewählte andere Person sprang in Ausweisformular und Neuerfassung auf die bisherige zurück; der
Ausweis wäre der falschen Person zugeordnet worden. Vorschläge aus der Ausweishilfe verschwanden.

**Änderung:** Auswahl, offene Angaben und Vorschläge folgen der Person über die gespeicherte
Verknüpfung, nie über den Namen. Der Ausweis bleibt auf der bisherigen Kennung gespeichert und lässt
sich dort bestätigen. Ist die gewählte Person nicht mehr erfasst, bleibt die Auswahl leer.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: bestätigt den Ausweis einer
  nachträglichen Doppelrolle. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: meldet eine
  neue Rolle derselben Person nicht als ungespeicherte Zuordnung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: behält
  die gewählte Person samt Ausweishilfe, wenn ihre Rollen wechseln. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: hält
  übernommene Ausweisangaben bei der Person, wenn ihre Rollen wechseln. Vorher rot; nachher
  grün.
- `apps/web/src/server/gwg/__tests__/identity-subject.test.ts`: führt die Kennung einer Person
  nur über ihre gespeicherte Verknüpfung mit. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-review-state.test.ts`:
  sechs Fälle zu Rollenwechsel und entfernter Person. Vorher rot; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-OCR-ASSIST-001`.

### Z119: GwG: Abweisung im Rollenbereich unsichtbar, zweites Speichern abgewiesen

Behoben, in der Gegenprüfung nachgebessert: siehe Z126, Z127.

**Ursache:** Wies der Server das Speichern ab, weil jemand anderes die Rollen geändert hatte,
schloss sich der Bereich mit dem nachgeladenen Stand wie nach einem Erfolg; die Meldung erschien
erst beim nächsten Öffnen. Vor dem neuen Seitenstand kannte der Bereich die eben gespeicherten
Rollen nicht: Ein zweites Speichern scheiterte mit „bereits vorhanden“, und eine fremde Rücknahme
ließ Haken und „Rollen gespeichert.“ stehen.

**Änderung:** Die Begründung steht auch am geschlossenen Bereich, bis erneut gespeichert oder
bearbeitet wird. Der Bereich rechnet nach dem Speichern mit den gespeicherten Rollen und übernimmt
danach jeden Stand der Seite.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  eine Abweisung auch, wenn sich der Bereich mit dem neuen Stand schließt (drei Knöpfe). Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert die Rolle ein zweites Mal, bevor der neue Stand der Seite ankommt. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  eine nach dem Speichern getroffene Wahl, wenn der gespeicherte Stand ankommt. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: bietet
  eine eben gespeicherte Doppelrolle nicht noch einmal an. Vorher rot; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z120: GwG: Erstes Speichern der Angaben einer Vertretung wird immer abgewiesen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Seite bildete die Revision aus den Anzeigewerten, der Server aus den gespeicherten.
Eine fehlende Angabe war einmal leerer Text, einmal `null`. Bei jeder nur mit Namen erfassten
Vertretung, also jeder aus der Selbstauskunft, meldete das erste Speichern deshalb einen Konflikt.

**Änderung:** Auch die Seite bildet die Revision aus den gespeicherten Werten.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert die allgemeinen Angaben einer nur mit Namen erfassten Vertretung sofort.
  Vorher rot: Konfliktmeldung; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z121: GwG: Angaben natürlicher Mandanten erscheinen als „Nicht erfasst“

Behoben, in der Gegenprüfung nachgebessert: siehe Z129.

**Ursache:** Die Personenkarte suchte Angaben nur bei Vertretungen und zugeordneten wirtschaftlich
Berechtigten. Eine natürliche Person als Mandant ist beides nicht; ihre Selbstauskunft liegt vor,
wurde aber nicht gezeigt. „Bearbeiten“ öffnete ein Formular, dessen Speichern immer an
„Personenbezug fehlt“ scheiterte.

**Änderung:** Die Karte zeigt die Personen der Selbstauskunft zum Lesen, mit Anteil, PEP-Kennzeichen
und den aus dem Ausweis übernommenen Feldern. Eine Verknüpfung mit dem Mandanten stellt sie nicht
her.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: zeigt bei
  natürlichen Mandanten die erfassten Angaben statt einer nicht speicherbaren Maske.
  Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Die Selbstauskunft steht unverknüpft neben dem Mandantennamen. Ein Namensvergleich
findet nicht statt.

**Rest:** Ohne Selbstauskunft kann die Kanzlei Geburtsdatum, Geburtsort, Staatsangehörigkeit und
PEP-Status einer natürlichen Person nicht eintragen, und das Freigabegate verlangt sie nicht. Beides
steht unter [Widersprüche](widersprueche.md).

### Z122: GwG: Ausweis lässt sich gegen nie angezeigte Personenangaben bestätigen

Behoben, in der Gegenprüfung nachgebessert: siehe Z125, Z176, Z180.

**Ursache:** Die Revision eines Ausweissatzes enthält nur Ausweisfelder. Änderte jemand Namen oder
Geburtsdatum der Person, während „Als geprüft markieren“ auf einer anderen Seite offen stand, galt
der noch ungeprüfte Ausweis trotzdem als bestätigt. Der Server schrieb dabei den neuen Namen in den
Satz.

**Änderung:** Das Bestätigen sendet einen Hash der angezeigten Personenangaben mit. Weicht er ab,
weist der Server ab und die Seite lädt die aktuellen Angaben nach.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: bestätigt nicht gegen inzwischen
  geänderte Personenangaben. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  bestätigt ihn erst gegen die aktuellen Angaben der Person. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z123: GwG: Ausweis einer Doppelrolle nicht ersetzbar und nach Ende der Vertretung verloren

Behoben, in der Gegenprüfung nachgebessert: siehe Z133.

**Ursache:** Eine Doppelrolle hat zwei Kennungen. Ersetzen, Erfassen und „als aktuell festlegen“
suchten nur unter einer: Lag der Ausweis unter der anderen, hieß es „nicht mehr vorhanden“, oder
zwei aktive Sätze sperrten die Freigabe ohne Ausweg. Speichern verschob den Ausweis auf die
Vertretung; endete sie, hatte die weiter wirtschaftlich berechtigte Person keinen Ausweis mehr.

**Änderung:** Ersetzen und Festlegen berücksichtigen beide Kennungen derselben, ausdrücklich
verknüpften Person. Speichern behält eine Zuordnung, die diese Person schon bezeichnet. Das Ende der
wirtschaftlichen Berechtigung behandelt Z133.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: ein ausdrücklicher Ersatz löst ihn ab
  (zwei Wege). Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: das Festlegen eines Satzes löst
  auch den auf der anderen ID ab. Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: bleibt beim Speichern dort und nach
  dem Ende der Vertretung bestätigt. Vorher rot; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z124: GwG: Ausweis springt nach dem Entfernen einer Person auf die verbleibende

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** War nur noch eine Person erfasst, wählten Ausweiskarte und Neuerfassung sie von selbst
aus, auch wenn vorher eine andere gewählt oder gespeichert war. Ein Speichern hätte ihr den fremden
Ausweis zugeordnet. Kamen eine neue Person und ihr Ausweis gleichzeitig auf die offene Seite, kannte
die neue Karte die Person noch nicht und wählte die bisherige.

**Änderung:** Ist die gewählte Person nicht mehr erfasst, bleibt die Auswahl leer. Einem nicht
zugeordneten Ausweis schlägt die Seite nur den Mandanten selbst vor und nennt den gespeicherten
Namen. Neue Karten sehen den aktuellen Personenstand sofort.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  schlägt für den Ausweis einer entfernten Person keine andere vor. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  eine anderswo erfasste Person mit ihrem bestätigten Ausweis richtig an. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-review-state.test.ts`:
  springt auf keine andere Person, wenn die gewählte nicht mehr erfasst ist. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: behält
  die gewählte Person samt Ausweishilfe, wenn ihre Rollen wechseln. Vorher rot; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Die einzige erfasste Person wird bei nicht zugeordneten Ausweisen nur noch
vorausgewählt, wenn der Mandant selbst eine natürliche Person ist.

### Z125: GwG: Ausweiskarte zeigt nach Personen- und Rollenänderungen einen falschen Prüfstand

Behoben, in der Gegenprüfung nachgebessert: siehe Z155.

**Ursache:** Die Karte merkte sich eigene und fremde Stände an einzelnen Revisionen. Verlor eine
Person die Vertretung, stand an ihrem bestätigten Ausweis „Prüfung offen“. Nahm jemand die eigene
Bestätigung sofort zurück, blieb „bestätigt“ stehen. Nach einer eigenen Personenänderung ließ sich
ein anderswo neu zugeordneter Ausweis bis zum Neuladen nicht mehr speichern, und ein offenes
Formular konnte eine fremde Ausweisänderung ohne Hinweis überschreiben.

**Änderung:** Die Karte übernimmt jeden Seitenstand, der nach der letzten eigenen Änderung geladen
wurde (Z159). Nach eigenen Personen- und Dateiänderungen bleiben offene Angaben stehen; der Server
nennt dafür auch die Revision davor.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: erkennt die
  Bestätigung auch, wenn die Person ihre Vertretung verliert oder neu dazukommt. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-document-review-state.test.ts`:
  zeigt eine fremde Rücknahme, aber keinen vor dem eigenen Speichern geladenen Stand.
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: sendet nach
  einem fremden Stand nicht die Revision der eigenen Personenänderung. Vorher nicht
  gemessen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/own-identity-sets.test.ts`:
  verlangen nach einer Personenänderung die Bestätigung, bis die Angaben gespeichert
  sind. Vorher rot: Baustein fehlt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts`: behält offene
  Ausweisangaben über eine eigene Personenänderung hinweg. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z126: GwG: Abweisung ohne Nachladen oder ohne sichtbaren Grund

Behoben, in der Gegenprüfung nachgebessert: siehe Z134.

**Ursache:** Nur ein Teil der Abweisungen wegen fremder Änderungen trug den Code, auf den die Seite
nachlädt. Bei entfernter Person oder Rolle, abgelöstem Ausweis und abgeschlossener Prüfung
scheiterte jeder weitere Versuch gleich. Lud die Seite nach, verschwand mit der Karte auch die
Begründung.

**Änderung:** Alle diese Abweisungen gelten als Konflikt und laden den aktuellen Stand nach.
Verschwindet das Formular damit, steht der Grund mit dem Namen der Person über der Seite (Verhalten
im Einzelnen: Z134).

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Grund, wenn die Person inzwischen anderswo entfernt wurde (vier Knöpfe). Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: folgt
  der Person, wenn ihre Vertretung inzwischen anderswo endete. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: alle
  Fälle. Vorher rot: Baustein fehlt; nachher grün.
- `apps/web/src/server/gwg/__tests__/editable-check.test.ts`: abgeschlossene, fehlende und geänderte
  Prüfung. Vorher rot; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-RISK-REVIEW-001`.

### Z127: GwG: Meldungen passen nicht zum angezeigten Stand

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** In einer abgeschlossenen Prüfung blieben die Aufforderung „erneut speichern“ und der
Hinweis zum PEP-Faktor stehen, obwohl nichts mehr zu bearbeiten ist. „Gespeichert.“ stand auch neben
einem gerade geänderten, noch nicht gespeicherten Anteil.

**Änderung:** Beides erscheint nur, solange die Prüfung offen und der angezeigte Wert gespeichert
ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  fordert nach einer Abweisung und dem Abschluss der Prüfung nicht zum Speichern auf.
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert den Anteil nach einer Änderung der allgemeinen Angaben. Vorher rot; nachher
  grün.

Regeln: `GWG-RISK-REVIEW-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z128: GwG: Leerzeichen verhindern die Bestätigung eines neu erfassten Ausweises

Behoben, in der Gegenprüfung nachgebessert: siehe Z137.

**Ursache:** Die Neuerfassung speicherte Nummer und Behörde samt Leerzeichen am Rand, Speichern und
Bestätigen kürzten sie. Ein so erfasster Ausweis galt sofort als geändert. Auch ein doppeltes
Leerzeichen im Namen aus der Selbstauskunft nahm beim unveränderten Speichern die Einreichung
zurück.

**Änderung:** Auch die Neuerfassung kürzt. Der Vergleich mit gespeicherten Werten wertet solchen
Leerraum nicht als Änderung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: wertet
  Leerzeichen am Rand gespeicherter Angaben nicht als Änderung. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z129: GwG: Falsche Herkunft bei Angaben natürlicher Mandanten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nach einem Wechsel der Mandantenart nannte die Karte von der Kanzlei erfasste Personen
„Angaben aus der Selbstauskunft“. Bei mehreren Personen fasste sie die aus dem Ausweis übernommenen
Felder zusammen, ohne die Person zu nennen.

**Änderung:** Die Ansicht heißt „Erfasste Personenangaben“ und nennt die Selbstauskunft nur noch bei
einem Anteil im Wortlaut. Eine Einladung zu dieser Prüfung genügt nicht als Beleg, weil die Kanzlei
danach weitere Personen erfassen kann. Die übernommenen Felder stehen bei der jeweiligen Person.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: zeigt bei
  natürlichen Mandanten die erfassten Angaben statt einer nicht speicherbaren Maske.
  Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z130: Sicherung: Ohne Object Store entsteht auch kein lokaler Dump

Behoben, in der Gegenprüfung nachgebessert: siehe Z132, Z140.

**Ursache:** `./taxtronik backup` prüfte den Object Store vor dem Dump und brach bei jeder Störung
ab. Die Anleitung verspricht „zuerst lokal“. Tax-CMS und fibu wurden dann ebenfalls nicht gesichert.
Schon der Start der Infrastruktur endete mit Fehler, weil Compose auf einen gesunden Object Store
wartet.

**Änderung:** Jede Datenbank wird für sich gesichert, zuerst lokal. Startet die Infrastruktur nicht
vollständig, startet der Lauf PostgreSQL einzeln. Am Ende steht ein Fehler mit den gescheiterten
Teilen. Vor Update und Migration gilt ein gescheiterter Upload weiter als fehlendes Pflichtbackup.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: a failing object store neither prevents local dumps nor
  hides the failed backup. Vorher rot; nachher grün.

### Z131: Sicherung: Tax-CMS-Volume ohne Compose-Labels gilt als „noch keine Daten“

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Sicherung suchte das Volume nur über sein Compose-Label. Compose nutzt aber auch
ein von Hand angelegtes oder zurückgespieltes Volume ohne Labels. Der Lauf endete dann erfolgreich
ohne Dump, sofern kein früherer Beleg vorlag.

**Änderung:** Fehlt das Label, zählt der genaue Name des Volumes im Compose-Projekt.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: TCMS backup recognises its volume by label or by exact
  name. Vorher rot; nachher grün.

### Z132: Restore: Lokale Datei braucht einen gesunden Object Store

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Restore aus einer lokalen Datei soll laut Anleitung ohne Object Store laufen. Er
startete aber die ganze Infrastruktur und brach ab, wenn SeaweedFS nicht gesund wurde. App, Worker
und n8n waren dann schon gestoppt.

**Änderung:** Mit `--file` genügt PostgreSQL. Ein Restore aus dem Bucket bricht weiter ab, jetzt mit
einer klaren Meldung.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: restore from a local file works without the object
  store, restore from the bucket does not. Vorher rot; nachher grün.

### Z133: GwG: Rollenwechsel entwertet einen Ausweis, ohne es zu sagen

Behoben, in der Gegenprüfung nachgebessert: siehe Z153.

**Ursache:** Ein Datenbanktrigger nimmt einem auf der Vertretung bestätigten Ausweis die
Bestätigung, sobald die wirtschaftliche Berechtigung beginnt oder endet. Der Server meldete das
nicht: Beim Ergänzen gingen offene Ausweiseingaben beim Nachladen verloren, beim Entfernen stand im
Audit-Protokoll 0 statt der Zahl der entwerteten Dateien. Ein in dieser Prüfung geschriebener
Regelsatz behauptete sogar, der Ausweis bleibe bestätigt; belegt hatte ihn nur ein Test mit
nachgebildeter Datenbank.

**Änderung:** Beide Wege nehmen die Bestätigung ausdrücklich zurück, melden den Satz an die Seite
und zählen ihn im Protokoll. Offene Ausweiseingaben bleiben stehen. Regeltext und Test sind
berichtigt; am Trigger ändert sich nichts.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: entwertet mit dem Ende der
  Berechtigung auch den Ausweis auf der Vertreter-ID und meldet ihn. Vorher rot; nachher
  grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: meldet und protokolliert den
  Ausweis, den eine ergänzte Berechtigung entwertet. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  die offene Ausweisnummer, wenn die Person wirtschaftlich berechtigt wird. Vorher rot;
  nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z134: GwG: Hinweis über der Seite erscheint zu spät, zu kurz oder gar nicht

Behoben, in der Gegenprüfung nachgebessert: siehe Z141.

**Ursache:** Der mit Z126 eingeführte Hinweis merkte sich jede Abweisung, bis dasselbe Formular
erneut sendete oder verschwand. Eine längst erledigte stand deshalb nach dem Abschluss der Prüfung
wieder oben. Umgekehrt verschwand ein ungelesener Hinweis, sobald irgendein anderes Formular
gesendet wurde, von mehreren blieb nur einer, und in einer mit dem neuen Stand zugeklappten
Personenkarte war die Begründung unsichtbar.

**Änderung:** Eine Abweisung gilt als gesehen, wenn ihr Formular den nachgeladenen Stand sichtbar
überdauert. Verschwindet es oder ist sein Bereich zugeklappt, steht sie oben, auch mehrere zugleich.
Nur Schließen oder ein erneutes Senden desselben Formulars entfernt sie.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: hält
  sie für gesehen, wenn das Formular den nachgeladenen Stand überdauert. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: zeigt
  sie über der Seite, wenn der neue Stand den Bereich des Formulars zuklappt. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: zeigt
  die Meldungen mehrerer Formulare und nimmt nur die eigene zurück. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: zeigt
  nach dem Übernehmen und der Entscheidung keine alte Abweisung mehr. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  die Abweisung eines anderswo bestätigten Ausweises %s (Fall „über der Seite, wenn der
  Bereich zugeklappt ist“). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  eine mit der Rollenbearbeitung geschlossene Abweisung nicht noch einmal. Vorher rot;
  nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z135: GwG: Allgemeine Angaben von einer überholten Seite schreiben nur eine von zwei Rollen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Server prüfte nur die mitgesendeten Kennungen. Hatte eine Person inzwischen eine
zweite Rolle, änderte er nur einen der beiden Datensätze, ohne Hinweis. Die Eingabe verschwand beim
Nachladen, oder der Ausweis ließ sich nicht mehr bestätigen („Datenbankfehler“). Erneutes Speichern
galt als unverändert und behob das nicht.

**Änderung:** Gespeichert wird nur, wenn die Person genau die angezeigten Rollen hat; sonst weist
der Server ab und die Seite lädt nach. Schon auseinandergelaufene Angaben gleicht das nächste
Speichern an.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: speichert allgemeine Angaben nur für
  genau die gezeigten Rollen. Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: gleicht auseinandergelaufene Angaben
  einer Doppelrolle beim Speichern an. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert allgemeine Angaben erst, wenn die Seite die geltenden Rollen zeigt. Vorher
  nicht rot: die Seite sendete im Test schon den neuen Stand; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z136: GwG: Neuerfassung löst einen fremden Nachweis still ab

Behoben, in der Gegenprüfung nachgebessert: siehe Z142.

**Ursache:** Wer von einer älteren Seite einen Ausweis neu erfasste, ersetzte damit einen inzwischen
von jemand anderem erfassten und bestätigten, ohne Hinweis. Bei Registernachweisen löste ein Ersatz
jeden Nachweis desselben Typs ab, auch einen nie gezeigten. „Ausweis ersetzen“ bot außerdem andere
Personen an und meldete deren Wahl als fremde Änderung.

**Änderung:** Eine Neuerfassung löst nichts mehr ab: Gibt es schon einen aktiven Nachweis, weist der
Server ab und die Seite zeigt ihn. Ein Ersatz nennt die gezeigten Nachweise und gilt fest für die
Person des bisherigen Ausweises.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: eine Neuerfassung lässt ihn stehen,
  auch wenn ihre Seite ihn nicht zeigte. Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: GWG-IDENTIFICATION-EVIDENCE-001:
  ersetzt nur den gezeigten Rechtsträgernachweis. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-parsing.test.ts`: verlangt
  zum Ersetzen eines Rechtsträgernachweises die gezeigten Nachweise. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  ersetzt ihn nur für die Person, der er gehört. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z137: GwG: Kopierter Name verhindert die Bestätigung des Ausweises

Behoben, in der Gegenprüfung nachgebessert: siehe Z143.

**Ursache:** Ein aus Word oder PDF kopierter Name kann ein geschütztes Leerzeichen oder einen
zerlegten Umlaut enthalten. Die Anwendung vereinheitlichte ihn vor dem Bestätigen, der
Datenbankwächter verglich mit dem unveränderten gespeicherten Namen. Jeder Versuch endete mit
„Datenbankfehler“.

**Änderung:** Alle Wege speichern Personennamen vereinheitlicht. Der Wächter vergleicht beide Namen
in derselben Form, damit auch vorhandene Namen passen. Verschiedene Namen weist er weiter ab.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: bestätigt und behält den Ausweis
  bei kopiertem Namen (drei Fälle). Vorher rot vor der Migration: Datenbankfehler; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Personennamen werden beim Speichern vereinheitlicht: Unicode-Normalform NFKC,
einfache Leerzeichen, kein Leerraum am Rand. Vorhandene Namen bleiben unverändert, bis jemand sie
speichert.

### Z138: GwG: Abgewiesene Einladung lädt nicht nach und nennt den falschen Ausweg

Behoben, in der Gegenprüfung nachgebessert: siehe Z145.

**Ursache:** War die Prüfung inzwischen eingereicht oder das Mandat beendet, scheiterte jeder
weitere Klick auf „Einladung versenden“ gleich. Die Meldung riet zu einem neuen Prüfzyklus, obwohl
eine Prüfung zur Freigabe lag. Der Einladungsschritt der Mandatsanlage verlangte ein Neuladen von
Hand.

**Änderung:** Jede dieser Abweisungen sagt, dass nichts versendet wurde, nennt den tatsächlichen
Stand und lädt ihn nach, auf der GwG-Seite und in der Mandatsanlage. Eingaben bleiben stehen.

**Nachweis:**

- `apps/web/src/server/gwg-onboarding/__tests__/invite-binding.test.ts`: nennt eine inzwischen
  eingereichte Pruefung statt eines neuen Zyklus. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`: lädt
  nach der Abweisung den aktuellen Stand nach und behält Meldung und Eingaben. Vorher
  rot; nachher grün.
- `apps/web/src/server/onboarding/__tests__/completion-action.test.ts`: meldet einen Fachfehler
  beim Einladen ohne Redirect. Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### Z139: GwG-Regeln versprechen mehr, als der Server prüft

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zwei in dieser Prüfung ergänzte Sätze galten zu weit: Eine fremde Personenänderung
weist der Server nur beim Bestätigen ab, nicht beim Speichern eines unbestätigten Ausweises. Und nur
ein auf der Owner-ID gespeicherter Ausweis bleibt nach dem Ende der Vertretung zugeordnet.

**Änderung:** Beide Sätze sind eingeschränkt. Neuerfassung, Ersatz, Namensvergleich und
Rollenprüfung stehen jetzt in den Regeln.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-review-state.test.ts`:
  verliert eine auf der Vertretung gespeicherte Zuordnung mit dieser Rolle. Vorher grün:
  Verhalten unverändert; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`, `GWG-SELF-ONBOARDING-001`.

### Z140: Sicherung: Hängender Object Store hält das Backup für immer an

Behoben, in der Gegenprüfung nachgebessert: siehe Z147.

**Ursache:** Das AWS-SDK wartet ohne Angabe unbegrenzt. Nimmt der Object Store Verbindungen an,
antwortet aber nicht, blieb `./taxtronik backup` vor dem ersten Dump stehen, ohne Fehler. Auch
Sicherungslauf, Restore, Drill, Gesundheitsprüfung und die Prüfung der Nachweiskette hatten kein
Limit; nur die Dokumentzugriffe der Anwendung waren begrenzt.

**Änderung:** Jede S3-Verbindung bricht ab, wenn der Aufbau 5 Sekunden dauert oder 30 Sekunden
nichts übertragen wird, bei Sicherungen 120 Sekunden, bei der Vorprüfung 10. Laufende große
Übertragungen sind nicht betroffen.

**Nachweis:**

- `packages/storage/src/__tests__/s3-timeouts.test.ts`: gelten für jeden S3-Client, den
  Produktivcode erzeugt. Vorher rot; nachher grün.
- `packages/storage/src/__tests__/s3-timeouts.test.ts`: bricht ab, wenn der Object Store
  annimmt und nie antwortet. Vorher nicht anwendbar: prüft die neuen Limits; nachher grün.
- `scripts/tests/ops-lib.test.sh`: S3 preflight reloads SeaweedFS only for rejected
  credentials or missing buckets (Fall „haengt“). Vorher rot: Lauf endete nicht; nachher grün.

### Z141: GwG: Hinweis über der Seite kehrt nach dem Erledigen wieder oder fehlt ganz

Behoben, in der Gegenprüfung nachgebessert: siehe Z156.

**Ursache:** Die Meldung einer zugeklappten Karte landete versehentlich in einer Liste, die jeder
weitere Seitenstand erneut anzeigte. „Es wurde nichts gespeichert“ stand deshalb auch nach dem
Schließen und nach einem gelungenen Speichern wieder da. Bei „Als geprüft markieren“ und beim
Ergänzen eines vollen Ausweissatzes fehlte der Hinweis dagegen: Das gesendete Formular verschwand,
die Karte selbst blieb. Wer ein Formular während des Speicherns schloss, sah die Abweisung gar
nicht.

**Änderung:** Geschlossene und erledigte Meldungen bleiben weg. Maßgeblich ist die Karte statt des
gesendeten Formulars. Während des Speicherns lassen sich Personenformulare nicht schließen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx`: holt
  eine geschlossene oder erledigte Meldung mit einem weiteren Stand nicht zurück. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  sie auch nach „Als geprüft markieren“ und nach dem Schließen nicht wieder. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Grund, wenn der Satz inzwischen voll ist und das Formular verschwindet. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  lässt sich während des Speicherns nicht schließen (zwei Formulare). Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z142: GwG: Ergänzen, Lösen, Ersetzen und Festlegen übergehen fremde Änderungen am Ausweis

Behoben, in der Gegenprüfung nachgebessert: siehe Z155.

**Ursache:** Diese vier Aktionen sendeten nicht mit, welchen Stand die Seite zeigt. War der Ausweis
inzwischen einer anderen Person zugeordnet und bestätigt, landete die neue Seite bei ihr und nahm
ihr die Bestätigung. Ein Ersatz löste auch einen inzwischen bestätigten oder nie gezeigten Ausweis
ab.

**Änderung:** Alle vier senden den Stand jedes gezeigten Ausweissatzes. Weicht einer der betroffenen
ab, weist der Server ab und die Seite lädt nach. Direkt nach dem eigenen Speichern gehen sie ohne
Neuladen weiter. Auch ein inzwischen voller Satz lädt jetzt nach.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: Aktionen gelten nur für den
  gezeigten Ausweisstand (neun Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: löst
  keinen Ausweis, den inzwischen jemand bestätigt hat. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  ergänzt und entfernt Dateien gleich nach dem eigenen Speichern. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Ersetzen, Ergänzen, Lösen und Festlegen gelten nur für den Ausweisstand, den die
Seite zeigt.

### Z143: GwG: Alte Schreibweise eines Namens kostet beim Ändern anderer Angaben die Ausweisbestätigung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Seit Z137 werden Namen beim Speichern vereinheitlicht. Stand im Bestand ein doppeltes
oder geschütztes Leerzeichen, schrieb schon eine Änderung am PEP-Status den Namen um. Der
Datenbanktrigger hielt das für einen neuen Namen und nahm die Bestätigung zurück; das Protokoll
nannte 0 Ausweise. Bei einer Doppelrolle liefen die Namen beider Rollen auseinander.

**Änderung:** Ist der Name bis auf die Schreibweise gleich, bleibt die gespeicherte stehen. Alle
Wege nutzen denselben Personenvergleich.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: behält bei einer anderen Änderung
  die gespeicherten Schreibweisen und den Ausweis (vier Fälle, auch mit verschiedenen
  Schreibweisen je Rolle). Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/person-name.test.ts`: behält die gespeicherte Schreibweise,
  solange der Name derselbe ist. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

**Festlegung:** Eine andere Schreibweise desselben Namens (Leerraum, Unicode-Form) gilt nicht als
Namensänderung und wird nicht nebenbei bereinigt.

### Z144: GwG: Audit-Protokoll zählt entwertete Ausweise falsch

Behoben, in der Gegenprüfung nachgebessert: siehe Z163.

**Ursache:** Die Zahl der entwerteten Ausweisdateien enthielt auch nie bestätigte; die Rückmeldung
an die Seite nannte nur bestätigte. Bei einer Doppelrolle stand umgekehrt 0 im Protokoll, weil der
Datenbanktrigger die Bestätigung schon vor dem Zählen zurückgenommen hatte. Dasselbe galt, wenn das
Speichern der Rollen die Angaben einer unveränderten Doppelrolle anglich.

**Änderung:** Gezählt werden nur bestätigte Dateien, und zwar vor dem Schreiben der Person.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: protokolliert den Ausweis, den das
  Angleichen einer unveränderten Doppelrolle entwertet. Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: zählt einen nie bestätigten Ausweis
  nicht als entwertet. Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: löst mit dem Ende der Vertretung den
  bestätigten und den unbestätigten Ausweis. Vorher rot; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z145: Mandatsanlage: Abgewiesene Einladung sieht aus wie versendet

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** War die Prüfung inzwischen freigegeben, entfernte das mit Z138 eingeführte Nachladen
das Einladungsformular samt Begründung. Übrig blieb der grüne Kasten der früheren Einladung. Auf der
GwG-Seite lautete die Antwort auf eine ungültige E-Mail-Adresse nur „Validierungsfehler.“; in der
Mandatsanlage fehlte bei Eingabefehlern der Hinweis, dass nichts versendet wurde. Am Feld selbst
stand auf beiden Seiten nichts.

**Änderung:** Der Grund steht über dem Schritt, wenn das Formular verschwindet. Eingabefehler stehen
am Feld, und beide Formulare nennen, dass nichts versendet wurde.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`: nennt
  nach „Einladung senden“ den Grund auch, wenn die Prüfung freigegeben ist. Vorher rot; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-actions-access.test.ts`:
  nennt eine ungültige Angabe am Feld und dass nichts versendet wurde. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-forms.test.tsx`: nennt den
  Grund am Feld und dass nichts versendet wurde (beide Formulare, zwei Fälle). Vorher
  rot; nachher grün.
- `apps/web/src/server/onboarding/__tests__/completion-action.test.ts`: lädt nach, wenn die
  Einladung zum aktuellen Stand nicht mehr passt. Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### Z146: Mandatsanlage: „Selbst erfassen“ verwirft eine inzwischen erteilte Freigabe

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Schritt bietet „Selbst erfassen“ nur vor der Freigabe an, der Server prüfte das
nicht. Auf einer noch offenen älteren Seite begann der Klick eine neue Prüfung und setzte den
aktiven Mandanten auf inaktiv.

**Änderung:** Eine gültig freigegebene Prüfung löst der Server auf diesem Weg nicht ab. Er weist ab,
nennt den Grund und lädt nach. Eine neue Prüfung beginnt weiter über die GwG-Seite.

**Nachweis:**

- `apps/web/src/server/gwg-onboarding/__tests__/manual-capture.test.ts`: löst eine inzwischen
  freigegebene Prüfung nicht ab. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx`: nennt
  nach „Selbst erfassen“ den Grund auch, wenn die Prüfung freigegeben ist. Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-ACTIVATION-GATE-001`.

**Festlegung:** „Selbst erfassen“ in der Mandatsanlage löst eine gültige Freigabe nicht ab.

### Z147: Download großer Dokumente bricht ab, wenn der Empfänger pausiert

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Zeitlimit von 30 Sekunden zählt Stille auf der Verbindung zum Object Store. Nimmt
der Browser länger nichts ab, liest auch die Anwendung nicht weiter, und der Abbruch traf eine
gesunde Übertragung.

**Änderung:** Hat der Empfänger schon Daten abgenommen, darf er bis zu zehn Minuten pausieren.
Bleibt der Object Store selbst stehen, bricht der Download weiter nach 30 Sekunden ab. Dasselbe gilt
für Antworten, die nie jemand liest: Sie geben Verbindung und Speicher dann frei. Scheitert bei
Mailanhängen das Protokoll des Abrufs, wird die geöffnete Datei sofort geschlossen.

**Nachweis:**

- `packages/storage/src/__tests__/s3-timeouts.test.ts`: überdauert eine Pause des Empfängers.
  Vorher rot; nachher grün.
- `packages/storage/src/__tests__/s3-timeouts.test.ts`: gibt eine nie gelesene Antwort frei.
  Vorher rot; nachher grün.
- `packages/storage/src/__tests__/s3-timeouts.test.ts`: behält von einer nie gelesenen Antwort
  mit %i KB keinen Zeitgeber (sechs Fälle). Vorher rot bei 1 KB unmittelbar und 80 KB als
  Web-Stream, übrige Größen vorher grün; nachher grün.
- `apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts`: liefert ohne Protokoll
  nichts aus und schließt die geöffnete Datei. Vorher rot; nachher grün.
- `packages/storage/src/__tests__/verified-read.test.ts`: zählt eine Pause des Empfängers
  nicht als Stille des Object Store. Vorher rot; nachher grün.

### Z148: Deploy und Provisionierung warten unbegrenzt auf stumme Gegenstellen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Health-Smoke nach Deploy, Update und Rollback rief `curl` ohne Zeitlimit auf. Nahm
die Anwendung Verbindungen an, ohne zu antworten, endete er nie statt nach 30 Versuchen. Die
Provisionierung lud den Docker-Schlüssel und das Node-Archiv ebenso ohne Limit.

**Änderung:** Jeder Versuch endet nach 10 Sekunden. Die beiden Downloads brechen bei fehlender
Verbindung oder stehender Übertragung ab.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: health smoke gives up on a service that never answers.
  Vorher rot; nachher grün.

### Z149: Tax-CMS: Störung bei einem Mandanten sperrt den Dienst für alle

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Schutzschalter zählte Fehler aller Mandanten gemeinsam. Fünf Fehlschläge eines
einzelnen Mandanten pausierten das Tax-CMS für die ganze Installation.

**Änderung:** Es pausiert nur der betroffene Mandant. Eine gemeinsame Pause gibt es erst, wenn fünf
Mandanten nacheinander gar keine Antwort bekommen.

**Nachweis:**

- `packages/tcms-client/src/__tests__/client.test.ts`: pausiert nach ausbleibenden Antworten
  nur diesen Mandanten. Vorher rot; nachher grün.
- `packages/tcms-client/src/__tests__/client.test.ts`: ein beantworteter Fehler pausiert niemanden
  (mehrere Fälle). Vorher rot; nachher grün.
- `packages/tcms-client/src/__tests__/client.test.ts`: ein Ausfall bei fünf Mandanten in Folge
  pausiert alle. Vorher rot; nachher grün.
- `packages/http-utils/src/__tests__/mandanten-schutzschalter.test.ts`: alle Fälle. Vorher rot:
  Baustein fehlt; nachher grün.

Regeln: `TCMS-DIENST-001`.

**Festlegung:** Fünf Mandanten nacheinander ohne Antwort gelten als Ausfall des Dienstes; die Zahl
ist nicht aus Betriebsdaten abgeleitet.

### Z150: Anmeldung: Produktions-Build enthielt bcryptjs nicht mehr

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** In dieser Prüfung entstanden: Seit alle Kennwortprüfungen im Worker-Pool laufen, zeigt
kein Import mehr das Paket dem Build. Die Prüfung `verify-standalone-trace.mjs` brach den Build ab;
ohne sie wäre keine Anmeldung möglich gewesen.

**Änderung:** `next.config.mjs` nimmt das Paket ausdrücklich auf, wie schon die Parser der anderen
Worker-Threads.

**Nachweis:**

- `apps/web/src/server/auth/__tests__/password-hash-pool.test.ts`: P14: bcryptjs liegt im
  Standalone-Paket, obwohl kein Import es dem Tracing zeigt. Vorher rot; nachher grün.

### Z151: Tax-CMS-Nachrichten: Gescheiterte Sperrfreigabe bleibt unbemerkt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Scheiterte am Ende eines Laufs die Freigabe der Sperre, verschluckte der Worker den
Fehler. Der nächste Lauf wurde dann ohne erkennbaren Grund übersprungen, bis die Sperre ablief.

**Änderung:** Der Fehler steht im Protokoll. Das Ergebnis des Laufs bleibt, die Sperre läuft weiter
von selbst ab.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/tcms-nachrichten-db.test.ts`: protokolliert eine gescheiterte
  Freigabe der Sperre und behält das Ergebnis. Vorher rot; nachher grün.

### Z152: nginx bricht lange Formularaktionen vor der Anwendung ab

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Einzelne Aktionen warten selbst bis zu 60 Sekunden auf einen Dienst, etwa das Tax-CMS.
Die nginx-Vorlage hatte dasselbe Limit und brach zuerst ab; ob die Aktion gelang, blieb offen.

**Änderung:** Die Vorlage wartet 300 Sekunden.

**Nachweis:**

- `scripts/tests/nginx-template.test.mjs`: Seiten und Formularaktionen dürfen länger warten
  als die App auf ihre Dienste. Vorher rot; nachher grün.

### Z153: GwG: Person mit bestätigtem zweiseitigem Ausweis lässt sich nicht entfernen

Behoben, in der Gegenprüfung nachgebessert: siehe Z157, Z158.

**Ursache:** In dieser Prüfung entstanden: Mit Z133 wurde ein Ausweis in einem Schritt entbestätigt
und in einem zweiten von der Person gelöst. Der verzögerte Satzwächter der Datenbank prüfte damals
auch den Zwischenstand jeder Datei und lehnte Ausweise aus Vorder- und Rückseite ab. Die Tests
kannten nur Ausweise mit einer Datei.

**Änderung:** Zuordnung und Bestätigung entfallen in einem Schritt; gezählt wird vorher. Den Wächter
selbst berichtigt Z157.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: entfernt die Berechtigung bei
  Vorder- und Rückseite (vier Fälle). Vorher rot; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z154: GwG: Vernichtete Prüfung blockiert den Mandanten dauerhaft

Behoben, in der Gegenprüfung nachgebessert: siehe Z161, Z162.

**Ursache:** Eine vernichtete Prüfung behält ihren letzten Status. War das Entwurf, Einreichung oder
Freigabe, zählte sie weiter als offene oder gültige Prüfung, ließ sich aber nicht mehr ändern. Neue
Prüfung, GwG-relevante Stammdatenänderung und Selbstauskunft scheiterten an der Datenbank; die Seite
bot keinen neuen Zyklus an. Ablaufwarnungen, Dashboard, n8n, Sanktionslistenabgleich und Mails
werteten den alten Status ebenfalls.

**Änderung:** Vernichtete Prüfungen gelten an den genannten Stellen weder als offen noch als gültig;
Einladung und Anzeige behandeln Z161 und Z162. Ändern und Entscheiden weist der Server mit
Begründung ab. Die Seite bietet „Neue Prüfung beginnen“ an; übernommen wird nichts.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts`: 17 Fälle zu Neubeginn,
  Stammdaten, Selbstauskunft, Bearbeitung und Entscheidung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: renders a
  destroyed %s skeleton without persons, evidence or decision controls. Vorher rot; nachher
  grün.
- `packages/gwg/src/__tests__/check-lifecycle.test.ts`: weist eine vernichtete Prüfung ab,
  auch wenn sie noch als Entwurf geführt wird. Vorher rot; nachher grün.
- `apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts`: übergeht eine vernichtete
  Prüfung, die ihren Status behalten hat. Vorher rot; nachher grün.
- `apps/web/src/server/n8n/__tests__/operations-db.test.ts`: liefert keine vernichtete
  GwG-Prüfung. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts`: Fall
  Vernichtet Beispiel GmbH. Vorher rot; nachher grün.
- `packages/mail/src/__tests__/outbox-relevance.test.ts`: Fall Prüfung vernichtet. Vorher rot;
  nachher grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`, `GWG-REVERIFICATION-VALIDITY-001`,
`GWG-SELF-ONBOARDING-001`.

**Festlegung:** Nach einer vernichteten Prüfung lässt sich eine leere neue beginnen; die vernichtete
bleibt sichtbar. Die Regel sah das für nie abgeschlossene Prüfungen bisher ausdrücklich nicht vor.

**Rest:** Fachliche Bestätigung offen, siehe [Widersprüche](widersprueche.md).

### Z155: GwG: Eigene Änderung am Ausweis gilt danach als fremde

Behoben, in der Gegenprüfung nachgebessert: siehe Z159, Z167.

**Ursache:** Mit Z142 senden Dateiaktionen den gezeigten Ausweisstand mit. Die Seite merkte sich
dafür nur die letzte eigene Speicherung und verwarf sie nie. Kehrte ein Ausweis zu seinem früheren
Stand zurück, etwa weil eine geänderte Person die Bestätigung aufhob, wurden Ergänzen, Lösen und
Ersetzen bis zum vollen Neuladen immer abgewiesen. Lösen und Ergänzen meldeten ihren neuen Stand gar
nicht; eine zweite Aktion gleich danach scheiterte, und eine schon eingetippte Ausweisnummer ging
beim Nachladen verloren.

**Änderung:** Die Seite führt die eigenen Stände je Ausweis; welcher gilt, regelt Z159. Lösen und
Ergänzen melden ihren neuen Stand. Offene Angaben bleiben stehen. Bestätigen lässt sich der Ausweis
erst, wenn die Seite seine geltenden Dateien zeigt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  ergänzt ihn nach Bestätigung und Personenänderung (zwei Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: löst
  ihn, nachdem jemand die eigene Änderung zurückgestellt hat. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  ergänzt und löst Dateien nacheinander, ohne dass die Seite neu geladen ist. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: löst
  eine Datei auch, wenn ein Stand zwischen zwei eigenen Änderungen eintrifft. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  beim Ergänzen die offene Nummer und speichert sie auch vor dem Neuladen. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/own-identity-sets.test.ts`: alle
  Fälle. Vorher rot: Baustein fehlt; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z156: GwG: Geschlossene Abweisung kehrt im Formular zum Ergänzen zurück

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular blieb bei einem vollen Ausweissatz unsichtbar eingehängt und behielt seine
Abweisung. War nach dem Lösen einer Datei wieder Platz, stand dort erneut „Es wurde nichts
gespeichert“, obwohl zuletzt alles gelungen war.

**Änderung:** Das Formular besteht nur noch, solange Platz ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Grund, wenn der Satz inzwischen voll ist und das Formular verschwindet. Vorher
  rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z157: GwG: Prüfung mit zweiseitigem Ausweis einer wirtschaftlich berechtigten Person lässt sich nicht vernichten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der verzögerte Satzwächter der Datenbank verglich am Ende der Transaktion den
Zwischenstand jeder geänderten Datei mit dem Endstand der übrigen. Schreibt ein Ablauf dieselben
Ausweiszeilen zweimal, lehnte er Ausweise aus Vorder- und Rückseite ab, bestätigte wie unbestätigte.
Die Vernichtung löscht erst die Person und leert dann die Ausweisangaben: Fällige Aufzeichnungen
blieben über das Fristende hinaus gespeichert.

**Änderung:** Der Wächter liest den gespeicherten Endstand des ganzen Satzes. Uneinheitliche Sätze
lehnt er weiter ab.

**Nachweis:**

- `packages/db/src/__tests__/gwg-destruction.test.ts`: vernichtet eine Prüfung mit dem zweiseitigen
  Ausweis (je Rolle, bestätigt und unbestätigt). Vorher rot: 5 von 8 Fällen; eine reine Vertretung
  war nicht betroffen; nachher grün.
- `packages/db/src/__tests__/gwg-identity-assignment.test.ts`: haelt homonyme Vertreter getrennt
  und ein Vorder-/Rueckseiten-Set konsistent. Vorher rot; nachher grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z158: GwG: Zweite Selbstauskunft mit vorbelegten Ausweisdateien scheitert

Behoben, in der Gegenprüfung nachgebessert: siehe Z169, Z170.

**Ursache:** Gleiche Ursache wie Z157: Die Einreichung ersetzt die Personen und schreibt danach die
übernommenen Ausweisdateien. Bei Vorder- und Rückseite endete das Absenden immer mit „Unerwarteter
Fehler“, bis der Mandant neue Dateien hochlud. Der vorhandene Test lud beim zweiten Mal immer neue
hoch.

**Änderung:** Behoben mit dem Satzwächter aus Z157; der Ablauf der Einreichung ist unverändert.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nimmt die vorbelegten
  Dateien an (Rollen: %s). Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z159: GwG: Prüfknopf fehlt nach einer fremden Rücknahme oder erscheint zu früh

Behoben, in der Gegenprüfung nachgebessert: siehe Z165, Z166.

**Ursache:** In dieser Prüfung entstanden (Z155): Die Seite erkannte ihren Stand daran, ob seine
Revision in der Folge der eigenen Änderungen vorkam. Löste jemand die eben ergänzte Datei wieder,
galt der geltende Stand als überholt, und „Als geprüft markieren“ fehlte bis zum vollen Neuladen.
Umgekehrt verwarf eine Abweisung an einem Ausweis die Merkposten aller anderen; traf danach ein
überholter Stand ein, ließ sich eine nie gezeigte Datei bestätigen.

**Änderung:** Der Zeitpunkt entscheidet: Die Seite trägt den Beginn ihres Ladens, jede gespeicherte
Änderung ihr Ende. Eine danach geladene Seite gilt immer. Eine Abweisung betrifft nur den eigenen
Ausweis.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  bestätigt ihn, nachdem jemand die eben ergänzte Datei wieder gelöst hat. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  bestätigt ihn, nachdem jemand die nach dem Ergänzen gespeicherte Nummer zurückgestellt
  hat. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  bestätigt keine ungezeigte Datei, wenn ein anderer Ausweis abgewiesen wurde. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/own-identity-sets.test.ts`: sechs
  Fälle zur Reihenfolge von eigener Änderung und Seite. Vorher rot: Baustein neu gefasst; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z160: GwG: „Abbrechen“ während einer Dateiaktion lässt die Karte veralten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Nachladen hing am eingehängten Formular. Wer beim Ergänzen, Lösen oder Festlegen
vor der Antwort „Abbrechen“ wählte, sah danach weiter die alten Dateien, obwohl die Änderung
gespeichert war.

**Änderung:** Die Seite lädt nach jeder gespeicherten Dateiaktion neu, auch wenn das Formular schon
geschlossen ist.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: lädt
  nach dem Ergänzen neu. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: lädt
  nach dem Lösen neu. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: lädt
  nach dem Festlegen des aktuellen Ausweises neu. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx`: lädt
  die Seite auch neu, wenn das Formular vor der Antwort geschlossen wurde. Vorher rot;
  nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z161: Mandatsanlage bietet Einladungen an, die der Server immer abweist

Behoben, in der Gegenprüfung nachgebessert: siehe Z168.

**Ursache:** Seite und Server entschieden nach eigenen Bedingungen. Bei eingereichter, abgelehnter,
abgelaufener oder vernichteter Prüfung und nach dem Ende des Mandats zeigte die Mandatsanlage
„Einladung senden“, und jeder Versuch scheiterte. War eine eingereichte Prüfung vernichtet, war auch
die Begründung falsch.

**Änderung:** Beide fragen dieselbe Regel. Ohne mögliche Einladung nennt die Seite den Stand und
führt zum nächsten Schritt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  bietet sie genau dann an, wenn der Server sie annimmt (15 Ausgangslagen). Vorher rot: 11 von 14;
  die fünfzehnte kam mit Z175 dazu; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  nennt den Stand und den nächsten Schritt (vier Fälle). Vorher rot: 3 von 4; VERIFIED war
  nicht betroffen; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/invite-binding.test.ts`: vernichtete Prüfung.
  Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-RETENTION-DESTRUCTION-001`.

**Festlegung:** Nach einer vernichteten, abgelehnten oder abgelaufenen Prüfung beginnt die Kanzlei
zuerst eine neue Prüfung und lädt dann ein. Die Mandatsanlage legt sie nicht von selbst an.

### Z162: GwG-Karte und Mandatsanlage zeigen vernichtete Prüfungen als laufend oder gültig

Behoben, in der Gegenprüfung nachgebessert: siehe Z171.

**Ursache:** Eine vernichtete Prüfung behält ihren Status. Die GwG-Karte der Mandantenakte wertete
nur ihn und zeigte „Verifiziert“ mit Ablaufwarnung, „Entwurf“ oder „In Prüfung“. Die Mandatsanlage
zeigte die Platzhalter der vernichteten Einladung und „Einreichung prüfen“.

**Änderung:** Die Karte zeigt „Vernichtet“ mit Datum und ohne Warnung. Einladungen einer
vernichteten Prüfung erscheinen nirgends mehr. Den Prüfverlauf behandelt Z171.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/gwg-expiry-warning.test.tsx`: nennt
  eine vernichtete Prüfung weder offen noch gültig und warnt nicht (fünf Status). Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  vernichtete Prüfung: keine Platzhalter, nach Neubeginn Einladung (fünf Status). Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`: die
  GwG-Seite zeigt sie nach dem Neubeginn nicht und stellt trotzdem aus. Vorher rot;
  nachher grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`.

### Z163: GwG: Protokoll einer Stammdatenänderung zählt unbestätigte Ausweise als entwertet

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Zahl stammte aus der Rücknahme über alle aktiven Ausweisdateien, auch nie
bestätigte. Personen- und Rollenänderungen zählten nach Z144 schon richtig.

**Änderung:** Gezählt werden nur vorher bestätigte Dateien.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: zählt bei einer Stammdatenänderung den
  zweiseitigen Ausweis (bestätigt und unbestätigt). Vorher rot; nachher grün.
- `apps/web/src/server/gwg/__tests__/reverification.test.ts`: Zahl der entwerteten Ausweise. Vorher
  rot; nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`.

### Z164: Dokumentation und Stammdatenseite nennen falsche Folge einer Stammdatenänderung

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** `docs/compliance/gwg.md` und `docs/compliance/dsgvo-konzept.md` beschrieben eine
Rücksetzung auf „In Prüfung“. Die Stammdatenseite nannte vor und nach dem Speichern `IN_REVIEW`.
Regel und Anwendung lassen die Freigabe verfallen, setzen den Mandanten inaktiv und legen einen
Entwurf an.

**Änderung:** Dokumente, beide Texte der Stammdatenseite und drei gleichlautende Kommentare im Code
entsprechen jetzt der Regel.

**Nachweis:**

- `apps/web/src/server/gwg/__tests__/reverification.test.ts`: vorhandene Fälle zum Ablauf der
  Freigabe. Vorher nicht gemessen; nachher grün.

Regeln: `GWG-REVERIFICATION-VALIDITY-001`.

### Z165: GwG: Umgezogene Ausweiskarte zeigt alte Angaben und schreibt sie zurück

Behoben, in der Gegenprüfung nachgebessert: siehe Z177.

**Ursache:** In dieser Prüfung entstanden (Z159). Ordnete jemand einen Ausweis um und speicherte vor
dem Nachladen eine weitere Angabe, konnte ein überholter Seitenstand die Karte im neuen Abschnitt
neu aufbauen. Sie begann mit den alten Angaben, kannte aber schon die Revision der eigenen Änderung:
Die alten Angaben galten als offene Eingabe, und das nächste Speichern stellte sie ohne Hinweis
wieder her. Unabhängig davon gingen beim Umzug offene Eingaben verloren, etwa nach „Nicht mehr
wirtschaftlich berechtigt“.

**Änderung:** Der Eingabestand jedes Ausweises liegt im Zustand der Seite statt in der Karte und
zieht mit um. Ein Seitenstand, der vor der eigenen Änderung geladen wurde, ändert ihn nicht.
Ausweiskarten außerhalb dieses Zustands melden einen Programmfehler.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  die eigene Nummer, wenn er %s mit einem überholten Stand umzieht (zwei Fälle). Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  die offene Nummer, wenn die wirtschaftliche Berechtigung endet. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z166: GwG: Älterer Seitenstand verdeckt eben gespeicherte Personenangaben

Behoben, in der Gegenprüfung nachgebessert: siehe Z176.

**Ursache:** Traf während des Speicherns ein vorher geladener Stand ein, zeigten „Allgemeine
Angaben“ wieder den alten Wert. Der Ausweis ließ sich trotzdem bestätigen, und zwar gegen den neuen,
nicht gezeigten. Anteil, Rollen und Rechtsträger-Angaben übernahmen ältere Stände ebenso.

**Änderung:** Auch diese Formulare vergleichen den Zeitpunkt der eigenen Speicherung mit dem Beginn
des Ladens und übergehen ältere Stände.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  bestätigt gegen den gezeigten Geburtsort, wenn %s ein älterer Stand eintrifft (zwei
  Fälle). Vorher rot: nach dem Speichern; während des Speicherns im Test vorher grün; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  übernimmt nach dem eigenen Speichern nur danach geladene Stände der Seite. Vorher nicht
  gemessen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  Eingaben nach dem Speichern, wenn eine ältere Seite eintrifft. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: merkt sich
  als Ladezeitpunkt den Beginn, nicht das Ende der Abfragen. Vorher grün; rot, wenn der
  Zeitpunkt nach den Abfragen genommen wird; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z167: GwG: Speichern der Rechtsträger-Angaben lässt die nächste Ausweisaktion scheitern

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Weicht im Altbestand der Name der Vertretung vom Namen der verknüpften wirtschaftlich
berechtigten Person ab, gleicht das Speichern ihn an und ändert dabei auch deren Ausweis. Das
Formular meldete das der Seite nicht. Das nächste Speichern am Ausweis galt als fremde Änderung, die
offene Nummer ging verloren.

**Änderung:** Das Formular meldet die geänderten Ausweise wie die übrigen Personenformulare.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  speichert ihn, nachdem die Rechtsträger-Angaben den Namen der Vertretung angeglichen
  haben. Vorher rot; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z168: GwG: Neustart bei beendetem Mandat bietet eine Einladung an, die immer scheitert

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular „Änderung erfassen und Prüfung neu starten“ zeigte die Auswahl „Neue
Angaben und Nachweise direkt beim Mandanten anfordern“, sobald ein Ansprechpartner aktiv war. Bei
beendetem oder anonymisiertem Mandat verfiel die Freigabe, und erst danach kam die Absage der
Einladung.

**Änderung:** Die Auswahl erscheint nur bei laufendem Mandat, nach derselben Regel wie die übrigen
Einladungen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: %s: neuer
  Zyklus mit passender Einladungswahl. Vorher rot bei beendetem und anonymisiertem Mandat;
  nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### Z169: GwG-Selbstauskunft: Austausch einer einzelnen Ausweisseite scheitert immer

Behoben, in der Gegenprüfung nachgebessert: siehe Z172, Z173, Z174.

**Ursache:** Die neue Datei kam in den bisherigen Ausweissatz. Die ersetzte alte Datei blieb darin,
aber ohne Person, und die Datenbank lehnte den uneinheitlichen Satz zu Recht ab. Der Mandant sah
„Unerwarteter Fehler“. Ersetzte er beide Seiten, gelang das Absenden, der alte Ausweis blieb aber
als aktiver Nachweis ohne Zuordnung stehen.

**Änderung:** Sind nicht alle bisherigen Dateien wieder dabei, entsteht ein neuer Satz. Er löst den
bisherigen Ausweis derselben Person ab; offene Hinweise dazu enden. Der alte bleibt sichtbar. Nennt
das Formular an derselben Stelle eine andere Person, wird nichts abgelöst.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: %s ersetzt (%s): löst den
  bisherigen Ausweis dieser Person ab (neun Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: ordnet den alten Ausweis
  keiner anderen Person zu, die unter derselben ID genannt wird. Vorher grün: sichert die
  Grenze ab; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nimmt die vorbelegten
  Dateien an (Rollen: %s). Vorher grün: schon mit Z157 behoben; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/previous-identity.test.ts`: alle Fälle. Vorher rot:
  Baustein fehlt; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts`: eine Seite
  ersetzt. Vorher nicht gemessen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Reicht der Mandant andere Ausweisdateien ein, gilt der neue Ausweis und der
bisherige derselben Person als abgelöst. Bestätigen muss ihn weiter die Kanzlei. Fachlich bestätigt
ist das nicht.

### Z170: GwG-Einladung: Link ist ungültig, sobald die Kanzlei einen Ausweis ersetzt hat

Behoben, in der Gegenprüfung nachgebessert: siehe Z173, Z175.

**Ursache:** Der abgelöste Ausweis behält seine Person und zählte beim Öffnen des Links mit. Bei
zwei Ausweisen bricht der Aufbau des Formulars ab: Die Einladung ging heraus, der Mandant sah
„Einladung ungültig oder nicht mehr verfügbar.“ Weitere Einladungen halfen nicht.

**Änderung:** Formular, Dateiabruf und Einreichung berücksichtigen nur aktuelle Nachweise. Hat eine
Person mehrere aktuelle Ausweise oder ein Ausweis mehr als zwei Dateien, wird keine Einladung
ausgestellt, und die Seiten nennen den Grund.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: öffnet den Link, nachdem
  die Kanzlei einen Ausweis ersetzt hat (Rollen: %s). Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: stellt bei mehreren
  aktuellen Ausweisen einer Person keine Einladung aus. Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: belegt abgelöste
  Rechtsträgernachweise nicht vor und nimmt sie nicht an. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  nennt %s als Grund und führt zur GwG-Prüfung (zwei Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  GwG-Seite, %s: bietet sie genau dann an, wenn der Server sie annimmt (15 Ausgangslagen). Vorher
  grün: sichert Seite und Server gegen Auseinanderlaufen; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Bei mehreren aktuellen Ausweisen einer Person legt zuerst die Kanzlei einen fest.
Das Formular wählt nicht von selbst.

### Z171: GwG: Prüfverlauf zeigt vernichtete Prüfungen als gültig oder offen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Verlauf wertete wie die GwG-Karte (Z162) nur den Status. Eine vernichtete Prüfung
trug weiter „Verifiziert“ in Grün oder „Entwurf“, die jüngste dazu „aktuell“.

**Änderung:** Das Abzeichen heißt „Vernichtet“. Der frühere Status steht nur im Text.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx`: zeigt eine
  vernichtete Prüfung (%s) im Verlauf nicht als offen oder gültig (fünf Status). Vorher rot; nachher
  grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`.

### Z172: GwG-Selbstauskunft: Jede weitere Einreichung nimmt alten Ausweisen Person und Bestätigung

Behoben, in der Gegenprüfung nachgebessert: siehe Z179.

**Ursache:** Die Einreichung legt die Personen neu an. Die Datenbank leert dabei die Zuordnung aller
Ausweise der gelöschten Personen, auch der schon abgelösten. Neu zugeordnet wurden nur die
aktuellen. Ein alter Ausweis wanderte so unter „Alte, nicht zugeordnete Nachweise“ und ließ sich
dort nicht mehr zuordnen, auch wenn der Mandant nichts geändert hatte.

**Änderung:** Frühere Ausweise bleiben bei ihrer Person, solange sie unter derselben Kennung und
demselben Namen weiter erfasst ist. Die Bestätigung eines alten Ausweises bleibt, wenn die Person
unter derselben Kennung mit unveränderten Angaben weiter erfasst ist.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: lässt einem schon abgelösten
  Ausweis Person und Bestätigung. Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: %s ersetzt (%s): löst den
  bisherigen Ausweis dieser Person ab (neun Fälle). Vorher rot: alle neun, seit der Test eine
  dritte Einreichung anschließt; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: erledigt nur die Hinweise
  zum abgelösten Ausweis. Vorher grün: sichert die Zusage aus Z169 ab; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/previous-identity.test.ts`: nennt auch abgelöste
  Ausweise und den des natürlichen Mandanten. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

### Z173: GwG-Selbstauskunft: Ausweis eines natürlichen Mandanten wird weder vorbelegt noch abgelöst

Behoben, in der Gegenprüfung nachgebessert: siehe Z179, Z180.

**Ursache:** Bei einer natürlichen Person als Mandant ordnet die Kanzlei den Ausweis dem Mandanten
selbst zu; nur das genügt der Freigabe. Vorbelegung und Ablösung kannten nur wirtschaftlich
Berechtigte und Vertretungen. Der Mandant musste seinen Ausweis jedes Mal neu hochladen. Danach
galten zwei Ausweise als aktuell, und der Freigabe genügte der alte.

**Änderung:** Heißt genau eine erfasste Person wie der Mandant, ist sein Ausweis bei ihr vorbelegt.
Dieselben Dateien behalten die Zuordnung zum Mandanten, andere lösen den Ausweis ab. In jedem Fall
ist der aktuelle Ausweis neu zu bestätigen. Eine Namensänderung in der Selbstauskunft nimmt auch dem
abgelösten die Bestätigung.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: belegt den zugeordneten
  Ausweis vor und lässt die Zuordnung stehen. Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: löst ihn bei anderen
  Dateien ab (%s) (zwei Fälle). Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nimmt ihm die Bestätigung,
  wenn niemand wie der Mandant heißt. Vorher rot; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/invite-identity.test.ts`: findet nur beim
  natürlichen Mandanten die eine gleichnamige Person. Vorher rot; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts`: lässt die
  Zuordnung zum natürlichen Mandanten nur für denselben Satz stehen. Vorher rot; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

**Festlegung:** Der Name entscheidet hier nur über Vorbelegung und Ablösung. Den neuen Ausweis
ordnet die Kanzlei selbst dem Mandanten zu und bestätigt ihn. Heißt keine oder mehr als eine
erfasste Person wie der Mandant, bleibt sein Ausweis stehen und ist neu zu bestätigen. Fachlich
bestätigt ist das nicht; es steht unter [Widersprüche](widersprueche.md).

### Z174: GwG-Selbstauskunft: Unveränderte Einreichung löst eine von der Kanzlei ergänzte Datei ab

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Enthielt ein PDF beide Seiten und hatte die Kanzlei eine zweite Datei ergänzt, zeigte
das Formular nur das PDF. Die Einreichung verglich mit allen Dateien des Satzes, hielt die nicht
gezeigte für entfernt und legte einen neuen Satz an.

**Änderung:** Verglichen wird mit den Dateien, die das Formular gezeigt hat. Sind sie unverändert,
läuft der Satz mit allen Dateien weiter.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: behält eine Datei, die die
  Kanzlei neben einem beidseitigen PDF ergänzt hat. Vorher rot; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts`: führt den Satz
  bei unveränderter Einreichung mit allen Dateien weiter. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

### Z175: GwG-Einladung: Sperre nennt bei zu vielen Ausweisdateien einen Schritt, den es nicht gibt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Mehrere aktuelle Ausweise und ein Ausweis mit mehr als zwei Dateien (Altbestand)
teilten sich einen Hinweis: „als aktuell festlegen“. Bei einem einzigen Ausweis fehlt der Knopf
dafür, und der Server lehnt den Schritt ab.

**Änderung:** Beide Gründe haben einen eigenen Hinweis. Bei zu vielen Dateien lautet er, unter
„Bearbeiten“ die Zuordnung der überzähligen zu entfernen.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nennt bei zu vielen Dateien
  die überzählige und lädt nach dem Lösen wieder ein. Vorher rot; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: stellt bei mehreren
  aktuellen Ausweisen einer Person keine Einladung aus. Vorher rot: neuer Wortlaut; nachher
  grün.
- `apps/web/src/server/gwg-onboarding/__tests__/invite-identity.test.ts`: unterscheidet mehrere
  Ausweise von zu vielen Dateien. Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx`:
  nennt %s als Grund und führt zur GwG-Prüfung (zwei Fälle). Vorher rot; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### Z176: GwG: Offenes Personenformular verdeckt den Stand, gegen den der Ausweis bestätigt wird

Behoben, in der Gegenprüfung nachgebessert: siehe Z181.

**Ursache:** Lagen die „Allgemeinen Angaben“ offen, zeigte ein neuer Seitenstand sich dort nicht:
Bis zum nächsten Speichern standen die alten Werte im Formular. „Als geprüft markieren“ galt aber
schon den neuen. Ein von anderer Seite geändertes Geburtsdatum ließ sich so bestätigen, ohne je zu
sehen zu sein.

**Änderung:** Das offene Formular übernimmt jeden neuen Stand. Eigene Eingaben bleiben stehen;
verdecken sie einen geänderten Wert, nennt ihn der Hinweis über dem Formular.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  im offenen Personenformular die Angaben, gegen die er bestätigt wird. Vorher rot;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  zieht im offenen Formular jeden neuen Stand nach und behält eigene Eingaben. Vorher
  rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  meldet keine Änderung, wenn nur die Rollen oder die eigene Eingabe gespeichert sind.
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  nennt einen verdeckten PEP-Status und ein verdecktes Geburtsdatum lesbar. Vorher rot;
  nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z177: GwG: Grund eines abgewiesenen Speicherns verschwindet mit der umziehenden Ausweiskarte

Behoben, in der Gegenprüfung nachgebessert: siehe Z182, Z185.

**Ursache:** Wechselte ein Ausweis durch eine Rollenänderung den Abschnitt, während sein Speichern
lief, traf die Antwort die abgebaute Karte. Konflikte meldet die Seite selbst; ein gewöhnlicher
Fehler wie ein Ausstellungsdatum in der Zukunft stand nirgends.

**Änderung:** Der Grund liegt wie die Eingaben im Zustand der Seite und zieht mit um.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Grund der Abweisung auch, wenn er dabei den Abschnitt wechselt. Vorher rot; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z178: GwG-Vernichtung scheitert am Ausweis eines umbenannten Mandanten, nachdem die Dateien gelöscht sind

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Wächter der Datenbank verglich bei jeder Änderung an einem bestätigten Ausweis
dessen Namen mit dem heutigen des Mandanten, und ob dieser noch eine natürliche Person ist. Hatte
sich eines davon geändert, scheiterte der Abschluss der Vernichtung und jede Wiederholung. Die
Dateien waren dann schon gelöscht, Name und Ausweisnummer blieben gespeichert.

**Änderung:** Der Wächter prüft nur, was ein Vorgang zuordnet, umbenennt oder bestätigt. Eine
bestehende Bestätigung bleibt gültig; neu bestätigen lässt sich der Ausweis unter dem alten Namen
nicht. Hängen gebliebene Vorgänge lassen sich nach dem Update wiederholen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts`: vernichtet
  Beleg und Prüfung eines Mandanten, der %s (zwei Fälle). Vorher rot: Vernichtung meldet
  einen Fehler; nachher grün.
- `packages/db/src/__tests__/gwg-identity-assignment.test.ts`: laesst den bestaetigten Ausweis
  stehen, wenn der Mandant %s ist, bestaetigt ihn aber nicht neu (zwei Fälle). Vorher
  rot: 'owner_name passt nicht zum bestaetigten Identitaets-Subject.'; nachher grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`, `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z179: GwG-Selbstauskunft: Alte Ausweise verlieren die Bestätigung beim Rollenwechsel und behalten sie bei neuem Namen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Alte Ausweise wurden auf die Kennung geschrieben, die für den aktuellen gilt. Kam eine
Vertretung hinzu oder endete die Doppelrolle, wechselten sie die Kennung und verloren dabei ihre
Bestätigung. Schon abgelöste Ausweise eines natürlichen Mandanten übersprang der Dienst dagegen
ganz; sie blieben auch nach einer Umbenennung bestätigt.

**Änderung:** Ein alter Ausweis bleibt auf seiner Kennung, solange es sie nach der Einreichung für
dieselbe Person gibt. Ändert sich der Name des natürlichen Mandanten, verlieren alle seine Ausweise
die Bestätigung, auch bei einer Umbenennung durch die Kanzlei im offenen Entwurf.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: lässt alten Ausweisen auf der ID
  %s die Bestätigung, wenn eine Rolle %s (je Rolle hinzugekommen und entfallen). Vorher rot; nachher
  grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nimmt allen alten Ausweisen
  die Bestätigung, wenn der Name wechselt (%s) (zwei Fälle). Vorher rot; nachher grün.
- `apps/web/src/server/gwg-onboarding/__tests__/previous-identity.test.ts`: lässt ihn bei seiner
  ID, wenn beide Einträge getrennt weiterbestehen. Vorher rot: beide Ausweise beim ersten
  Eintrag; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-SELF-ONBOARDING-001`.

### Z180: GwG: Ausweis eines natürlichen Mandanten lässt sich gegen überholte Personenangaben bestätigen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Seite zeigt beim natürlichen Mandanten die Personen aus seiner Selbstauskunft. Der
mitgesendete Stand enthielt nur seinen Namen. Reichte er dieselben Dateien mit anderem Geburtsdatum
ein, nahm der Server die Bestätigung von der noch offenen alten Seite an.

**Änderung:** Der Stand umfasst alle gezeigten Personen mit Name, Geburtsdatum, Geburtsort, Wohnsitz
und Staatsangehörigkeit. Hat sich etwas davon geändert, weist der Server ab, und die Seite lädt
nach.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: bestätigt nur gegen die
  gezeigten Personenangaben. Vorher rot: Bestätigung angenommen; nachher grün.
- `apps/web/src/server/gwg/__tests__/identity-subject.test.ts`: nennt im Personenstand
  natuerlicher Mandanten die erfassten Personenangaben. Vorher rot: Stand enthält nur den
  Namen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z181: GwG: Hinweis im offenen Personenformular nennt überholte Werte oder verschweigt den gespeicherten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Hinweis verglich mit dem Stand beim Öffnen und trug einen alten Text weiter. Nach
einer Rücknahme fehlte der gespeicherte Wert, nach einer weiteren Änderung stand der vorige da. War
die eigene Eingabe zwischendurch auch von anderer Seite gespeichert, galt sie nicht mehr als eigene
und ging mit der nächsten fremden Änderung verloren.

**Änderung:** Das Formular merkt sich, welche Felder bearbeitet wurden, und bildet den Hinweis jedes
Mal neu aus dem gespeicherten Stand.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  im offenen Personenformular die Angaben, gegen die er bestätigt wird. Vorher rot:
  Hinweis auf den zurückgenommenen Wert fehlt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  nennt den gespeicherten Wert auch nach einer Rücknahme. Vorher nicht gemessen: neue
  Schnittstelle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  behält die eigene Eingabe, wenn derselbe Wert zwischendurch gespeichert war. Vorher
  nicht gemessen: neue Schnittstelle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  nennt keinen überholten Wert. Vorher nicht gemessen: neue Schnittstelle; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts`:
  meldet einen geschlossenen Hinweis erst mit der nächsten Änderung wieder. Vorher nicht
  gemessen: neue Schnittstelle; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z182: GwG: Grund eines abgewiesenen Speicherns am Ausweis steht zu lange oder bleibt verborgen

Behoben, in der Gegenprüfung nachgebessert: siehe Z184.

**Ursache:** Die Karte zeigte auch ihr letztes Aktionsergebnis, das bis zum nächsten Versuch
bestehen bleibt. Der Grund stand so neben Angaben, die inzwischen jemand anderes gespeichert hatte.
Zog die Karte beim Speichern zu „Nicht zugeordnete Nachweise“ um, war dieser Abschnitt zugeklappt
und der Grund nicht zu sehen.

**Änderung:** Der Grund erscheint nur, solange die eigenen Angaben gelten. Liegt die Karte mit einem
Grund in einem zugeklappten Abschnitt, öffnet sie ihn.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  den Grund einer Abweisung nicht neben einem fremden Stand. Vorher rot: Meldung steht
  weiter da; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Grund der Abweisung auch, wenn er dabei den Abschnitt wechselt. Vorher rot: Meldung
  im zugeklappten Abschnitt; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z183: Tax-CMS: Neustart von Hand legt nach einem Datenverlust ein leeres Schema an

Behoben, in der Gegenprüfung nachgebessert: siehe Z187.

**Ursache:** `tcms-api` hing in Compose vom Migrationsschritt ab, und der folgte seit einer früheren
Behebung jedem Neustart der Datenbank. War deren Volume verloren, legte schon
`compose --profile tcms restart` ein leeres Schema an, ohne die Prüfung auf einen ersten Start und
ohne Sicherung. Danach meldete `doctor` ein gesundes Tax-CMS, und die Rotation hätte mit der Zeit
die guten Dumps verdrängt.

**Änderung:** Der Schritt hat ein eigenes Profil, und kein Dienst hängt von ihm ab. Nur `deploy`,
`update`, `tcms setup` und `tcms restore` starten ihn. Von Hand lehnt die CLI ab und nennt diese
Befehle. `doctor` verweist nach jedem gescheiterten Lauf auf Protokoll und `deploy`.

**Nachweis:**

- `scripts/tests/tcms-compose.test.mjs`: verwaltet: kein Aufruf mit dem Profil tcms startet
  tcms-migrate mit. Vorher rot; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_only_the_cli_starts_the_tcms_migration. Vorher rot;
  nachher grün.
- `scripts/tests/ops-tcms.test.sh`:
  test_doctor_names_the_next_step_for_the_tcms_migration_container. Vorher rot; nachher grün.
- Echtes Compose 5.8.1 mit PostgreSQL 18, Datenbank-Volume gelöscht: `restart tcms-db`, `restart`,
  `up -d`, `start` und `up -d tcms-api` von Hand. Vorher rot: in allen fünf Fällen neues leeres
  Schema; nachher grün: Datenbank bleibt leer.
- `scripts/tests/ops-tcms.test.sh`: test_start_tcms_runs_migration_before_api_and_falls_back.
  Vorher grün: belegt, dass `deploy` eine leere Datenbank mit früheren Dumps ablehnt; nachher grün.

### Z184: GwG: Personenbereich klappt von selbst zu oder auf und verdeckt Eingaben und Meldungen

Behoben, in der Gegenprüfung nachgebessert: siehe Z189.

**Ursache:** Ob der Bereich einer Person offen war, bestimmte bei jedem Nachladen die Seite: Galt
der Ausweis als bestätigt, klappte sie ihn zu, auch wenn darin eine Eingabe offen war oder der Grund
einer Abweisung stand. Kam derselbe Grund ein zweites Mal, blieb ein inzwischen zugeklappter Bereich
zu. Umgekehrt sprang ein bewusst zugeklappter wieder auf, wenn der Grund mit einem fremden Stand
entfiel.

**Änderung:** Die Seite öffnet einen Bereich nur noch, wenn der Ausweis zu bestätigen ist; sie
klappt ihn nie zu. Jede neue Abweisung deckt ihren Bereich einmal auf, auch bei gleichem Wortlaut.
Entfällt der Grund, geschieht nichts.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: lässt
  einen offenen Bereich offen, wenn die Seite den Ausweis als bestätigt zeigt. Vorher
  rot: Bereich ist zu, Eingabe und Grund darin; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: deckt
  auch dieselbe Abweisung wieder auf, wenn der Bereich beim Speichern zu ist. Vorher
  rot: zweiter Grund bleibt verdeckt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: lässt
  einen zugeklappten Abschnitt zu, wenn der Grund mit einem fremden Stand entfällt. Vorher rot:
  Abschnitt springt auf; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  die Abweisung eines anderswo bestätigten Ausweises %s (Fall „im offenen Bereich“).
  Vorher rot: Bereich klappt zu, der Grund steht nur über der Seite; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`.

**Festlegung:** Nach dem Bestätigen bleibt der Bereich offen und ist erst beim nächsten Öffnen der
Seite zu.

### Z185: GwG: Eingaben in einem Ausweis gehen verloren, während ein anderer gespeichert wird

Behoben, in der Gegenprüfung nachgebessert: siehe Z190.

**Ursache:** In dieser Prüfung entstanden. Vor dem Senden löscht das Formular den alten
Abweisungsgrund. Das geschah innerhalb der laufenden Aktion; React wandte deshalb bis zur Antwort
des Servers bei jedem Zeichen den zuvor übernommenen Seitenstand erneut an. Hatte jemand anderes in
dieser Zeit den zweiten Ausweis geändert, nahmen dessen Felder nichts mehr an.

**Änderung:** Der alte Grund wird gelöscht, bevor die Aktion beginnt. Eingaben in anderen Ausweisen
bleiben stehen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: behält
  Eingaben in einem Ausweis, während ein anderer gespeichert wird. Vorher rot: Feld zeigt
  weiter den fremden Wert; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z186: GwG: Geprüfter Rechtsträger lässt sich nicht auf „natürliche Person“ umstellen

Behoben, in der Gegenprüfung nachgebessert: siehe Z191, Z192, Z193, Z194.

**Ursache:** Nach einer abgeschlossenen Prüfung legt die Stammdatenänderung eine neue an und
kopierte dabei auch die Vertretungen. Die Datenbank lässt sie bei natürlichen Personen nicht zu. Das
Speichern endete jedes Mal mit „Datenbankfehler.“, ohne Grund und ohne Ausweg.

**Änderung:** Eine neue Prüfung übernimmt Vertretungen nur bei Rechtsträgern. In der bisherigen
Prüfung bleiben sie erhalten; ihre Ausweise stehen in der neuen als nicht zugeordnete Nachweise.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx`: stellt
  nach einer Prüfung mit Status %s auf eine natürliche Person um (drei Fälle). Vorher
  rot: „Datenbankfehler.“; nachher grün.
- `apps/web/src/server/gwg/__tests__/services-db.test.ts`: beginnt nach dem Wechsel zur
  natürlichen Person die nächste Prüfung. Vorher rot: Datenbank lehnt die Kopie ab; nachher
  grün.
- `apps/web/src/server/gwg/__tests__/snapshot-copy.test.ts`: %s erhält %i Vertretungen (drei
  Fälle). Vorher rot: eine Vertretung bei der natürlichen Person; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-REVERIFICATION-VALIDITY-001`.

**Festlegung:** Beim Wechsel zur natürlichen Person kommen erfasste Vertretungen nicht in die neue
Prüfung.

### Z187: Compose-Aufruf von Hand umgeht die Startsperre des Tax-CMS

Behoben, in der Gegenprüfung nachgebessert: siehe Z196.

**Ursache:** Bei `run` hielt die CLI `-t` für eine Wartezeit und übersprang das nächste Wort, also
den Dienstnamen. `compose run -t tcms-migrate` startete so den gesperrten Schritt. Bei gebündelten
Optionen wie `up -dt 5` hielt sie die Zahl für einen Dienst; der Start des Tax-CMS trotz offenem
Restore fiel dann nicht auf. `COMPOSE_PROFILES` las sie anders als Compose: Leerzeichen verdeckten
ein Profil, und neben `--profile` zählte die Variable weiter.

**Änderung:** Die CLI liest dokumentierte Optionen mit Wert je Unterbefehl und Profile wie Compose.
Das gilt für alle Startsperren der Betriebs-CLI, auch für die der Konsole während einer Migration.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_only_the_cli_starts_the_tcms_migration. Vorher rot;
  nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_compose_writer_guard_sees_subcommand_after_global_options.
  Vorher rot bei `--profile tcms up -dt 5`; nachher grün.
- Echtes Compose 5.8.1: `run -t`, `run -it`, `run -dt`, `run -e WERT` und `up -dt 5` mit einem
  unbekannten Dienst; die Fehlermeldung nennt das Wort, das Compose als Dienst liest. Vorher nicht
  anwendbar; nachher grün: stimmt mit der Deutung der CLI überein.

### Z188: Sicherung und Rollback: Zweites Signal lässt Dienste gelegentlich angehalten

Behoben, in der Gegenprüfung nachgebessert: siehe Z197, Z198.

**Ursache:** Beim Abbruch beendete ein Signal das Skript nur; aufgeräumt wurde erst danach. Trifft
in diesem Moment ein zweites Signal ein, etwa bei einer getrennten SSH-Verbindung, lässt bash 5.2
das Aufräumen gelegentlich aus. App und Worker blieben dann aus.

**Änderung:** Das Signal startet das Aufräumen selbst. Das gilt für die Vollsicherung, den Rollback
und den Dump des Tax-CMS.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_signals_clean_up_without_the_exit_trap. Vorher rot;
  nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_failed_rollback_recovery_survives_repeated_signals. Vorher
  rot; nachher grün.
- Probe mit bash 5.2.15 unter Linux, je 1500 Abbrüche: Signal an die ganze Prozessgruppe. Vorher
  rot: 5-mal ohne Aufräumen; nachher 0-mal; eine größere Probe fand später noch 10 Ausfälle in 5000
  Läufen, behoben mit Z197.

### Z189: GwG: Personenbereich bleibt zu, obwohl der Ausweis wieder zu prüfen ist

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** In dieser Prüfung entstanden. Der Bereich merkte sich jedes Auf- und Zuklappen, auch
das der Ausweiskarte darin. In der Prüfansicht ist diese Karte beim Laden offen. Der dadurch
vorgemerkte Wert „zu“ machte ein späteres Öffnen durch die Seite sofort rückgängig. Der Berufsträger
sah nur die geänderte Marke in der Kopfzeile.

**Änderung:** Der Bereich wertet nur sein eigenes Auf- und Zuklappen aus. Die Ausweiskarte und ihr
Ersatzformular nutzen dieselbe Funktion.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/details-toggle.test.tsx`: öffnet
  sich, wenn ihr Ausweis wieder zu prüfen ist, auch mit offener Karte darin. Vorher
  rot, auch im StrictMode; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: öffnet
  den Bereich in der Prüfansicht, wenn jemand den Ausweis wieder ändert. Vorher rot:
  Bereich bleibt zu; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z190: GwG: Alter Abweisungsgrund steht noch neben „gespeichert“

Behoben, in der Gegenprüfung nachgebessert: siehe Z204.

**Ursache:** Der Grund einer Abweisung verschwand erst mit der nachgeladenen Seite. Gelang der
zweite Versuch, stand bis dahin „Es wurde nichts gespeichert“ neben der Erfolgsmeldung.

**Änderung:** Mit jedem neuen Versuch verschwindet der alte Grund sofort.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  ein gelungener zweiter Versuch den alten Grund nicht mehr: %s (Ausweis, Rollen, Anteil,
  Rechtsträger). Vorher rot in allen vier Formularen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z191: GwG-Selbstauskunft: Nach dem Wechsel zur natürlichen Person nicht absendbar

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Wechselte der Mandant während eines offenen Entwurfs zur natürlichen Person, übernahm
das Formular weiter die Vertretungen des Rechtsträgers. Es zeigte sie nicht an, meldete aber bei
jedem „Weiter“ „Keine Vertretung erwartet.“ Entfernen ließen sie sich nicht.

**Änderung:** Bei natürlichen Personen beginnt das Formular ohne Vertretungen, aus dem Prüfentwurf
wie aus einem gespeicherten Zwischenstand. Mit dem Absenden entfallen sie im Entwurf.

**Nachweis:**

- `apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx`: lässt sich ohne die früheren
  Vertretungen absenden (Prüfentwurf der Kanzlei, gespeicherter Zwischenstand). Vorher rot: bleibt
  in Schritt 2; nachher grün.
- `apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts`: nimmt die Selbstauskunft
  nach dem Wechsel vom Rechtsträger an. Vorher rot: Das Formular beginnt mit der Vertretung
  des Rechtsträgers; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-SELF-ONBOARDING-001`.

### Z192: GwG-Vernichtung: Prüfung mit Doppelrolle nach dem Wechsel zur natürlichen Person nicht löschbar

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Vernichtung löscht zuerst die wirtschaftlich Berechtigten und löst damit den
Verweis einer Vertretung auf sie. Der Datenbankwächter verlangte bei jeder Änderung an einer
Vertretung einen Rechtsträger und brach ab. Die fällige Löschung blieb bei jedem Versuch liegen,
ohne dass die Meldung den Grund nannte. Bei abgeschlossenen Prüfungen ist der Zustand erst
erreichbar, seit der Wechsel der Mandantenart gelingt (Z186).

**Änderung:** Der Wächter prüft die Mandantenart nur beim Erfassen und inhaltlichen Ändern einer
Vertretung. Das Lösen eines Verweises lässt er bei jeder Mandantenart zu.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts`: vernichtet
  eine Prüfung mit Doppelrolle und Status %s nach dem Wechsel zur natürlichen Person (VERIFIED,
  REJECTED, EXPIRED). Vorher rot: Integritätsprüfung fehlgeschlagen; nachher grün.
- `packages/db/src/__tests__/gwg-identity-assignment.test.ts`: erlaubt bei natuerlichen Personen
  nur das Loesen von Verweisen einer Vertretung. Vorher rot; nachher grün.

Regeln: `GWG-RETENTION-DESTRUCTION-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z193: GwG: PEP-Angabe einer fremden Person sperrt die Prüfung einer natürlichen Person

Behoben, in der Gegenprüfung nachgebessert: siehe Z203.

**Ursache:** Beim Wechsel zur natürlichen Person kommen die wirtschaftlich Berechtigten des
Rechtsträgers mit in die neue Prüfung. War einer davon als PEP erfasst, verlangte das Freigabegate
eine Bewertung als PEP mit Stufe HIGH, auch wenn sie auf den Mandanten nicht zutraf. Die Seite bot
keinen Weg, die Person zu entfernen. Der PEP-Hinweis nannte außerdem Vertretungen, die die Seite
nicht zeigt, und der Sanktionsabgleich verlangte für sie einen Nachweis.

**Änderung:** Die Kanzlei kann erfasste Personen einer natürlichen Person als Mandant aus der
offenen Prüfung entfernen; die Risikobewertung ist danach neu zu speichern. Das Freigabegate ist
unverändert. PEP-Hinweis und Sanktionsabgleich lassen frühere Vertretungen außer Betracht.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`:
  entfernt eine übernommene PEP-Person und lässt die Prüfung einreichen. Vorher rot: kein
  Knopf, Einreichung abgewiesen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`:
  entfernt auch eine Person mit früherer Doppelrolle; die Vertretung bleibt unverändert.
  Vorher rot; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: nennt
  im PEP-Hinweis keine Vertretung, die die Seite nicht zeigt. Vorher rot; nachher grün.
- `apps/web/src/server/screening/__tests__/gwg-gate.test.ts`: does not count leftover
  representatives of a natural person. Vorher rot; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-RISK-REVIEW-001`, `GWG-SCREENING-001`.

**Festlegung:** Die Kanzlei entscheidet, welche erfassten Personen nicht zu einem natürlichen
Mandanten gehören. Vertretungen aus der Zeit als Rechtsträger zählen bei ihm weder im PEP-Hinweis
noch im Sanktionsabgleich.

### Z194: GwG: Offene Seite meldet nach dem Wechsel der Mandantenart „Datenbankfehler.“

Behoben, in der Gegenprüfung nachgebessert: siehe Z200.

**Ursache:** Wechselte der Mandant zur natürlichen Person, während die Prüfseite woanders noch offen
war, scheiterte dort das Speichern von Personenangaben und Rollen an der Datenbank. Andere Formulare
nannten zwar einen Grund, luden den neuen Stand aber nicht nach. Jeder weitere Versuch scheiterte
ebenso.

**Änderung:** Der Server prüft die Mandantenart vor dem Schreiben, weist mit verständlicher Meldung
ab, und die Seite lädt den neuen Stand nach. Das gilt auch in der Gegenrichtung für das Entfernen
einer erfassten Person.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: lädt
  nach der Abweisung einmal neu: %s (acht Formulare). Vorher rot in allen acht Fällen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: lässt
  sich mit einer Entfernung von vor der Rückkehr zum Rechtsträger nicht überraschen.
  Vorher rot; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-BENEFICIAL-OWNERS-001`.

### Z195: GwG-Kontrollliste: Natürliche Person nach dem Wechsel nicht verknüpfbar

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Den Personenanker einer natürlichen Person legte nur eine neue Prüfung an. Wechselte
die Mandantenart im offenen Entwurf, fehlte er, und die Kontrollliste bot die Person nicht zur
Verknüpfung an.

**Änderung:** Der Anker entsteht auch beim Wechsel der Mandantenart. Die Migration ergänzt fehlende
Anker.

**Nachweis:**

- `packages/db/src/__tests__/gwg-person-links.test.ts`: gives a client that becomes a natural
  person its own anchor, but only with a check. Vorher rot: kein Anker; nachher grün.

Regeln: `GWG-PERSON-LINKS-001`.

### Z196: Compose-Aufruf von Hand umgeht die Startsperren über seltene Optionen und Befehle

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Compose kennt zwei nicht dokumentierte globale Optionen mit Wert, `--workdir` und
`--insecure-registry`. Die CLI hielt deren Wert für den Unterbefehl; keine Startsperre griff. Die
Sperre der Konsole während Migration oder Restore kannte außerdem nur `up`, `start` und `restart`:
`scale app=1` und `run worker` starteten die Schreibdienste trotzdem.

**Änderung:** Alle Sperren lesen die globalen Optionen aus derselben Liste. Als Start gilt jeder
Unterbefehl außer den bekannten, die nichts starten; ein unbekannter ist damit gesperrt.
`run migrate` und die Konfigurationsprüfung der CLI bleiben möglich.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_compose_writer_guard_sees_subcommand_after_global_options.
  Vorher rot: `--workdir /srv up -d app` startet; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_only_the_cli_starts_the_tcms_migration. Vorher rot:
  `--workdir /srv up -d tcms-migrate` startet; nachher grün.

**Festlegung:** Von Hand sind bei offener Migration oder offenem Restore auch `scale`, `watch`,
`unpause` und `run` für App, Worker und n8n gesperrt.

### Z197: Sicherung, Rollback und Tax-CMS-Restore: Zweites Strg-C bricht den Wiederanlauf ab

Behoben, in der Gegenprüfung nachgebessert: siehe Z205, Z212, Z213.

**Ursache:** Strg-C erreicht jedes Programm im Terminal. Die Shell ignorierte es während des
Aufräumens, `docker compose` aber nicht: Beim zweiten Strg-C brach der Start ab, und App, Worker und
n8n blieben aus. Die frühere Probe schickte das Signal nur an die Shell und bemerkte das nicht. Dazu
kam ein Fehler von bash 5.2: Trifft ein Signal eine laufende Funktion, scheiterte das Aufräumen in
10 von 5000 Läufen, auch bei nur einem Signal.

**Änderung:** Das Aufräumen läuft in einem frischen Prozess mit eigener Sitzung. Weder Strg-C noch
der Zustand der abgebrochenen Shell erreichen ihn. Ob das auf dem Host möglich ist, prüft der Lauf,
bevor er Dienste stoppt. Das gilt auch für den Restore des Tax-CMS.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_second_ctrl_c_does_not_reach_the_restart. Vorher rot:
  Wiederanlauf bricht vor dem Tax-CMS ab; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_cleanup_does_not_depend_on_the_interrupted_shell. Vorher
  rot: Exit 1, kein Wiederanlauf; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_only_the_run_itself_cleans_up. Vorher rot in der ersten
  Fassung: 3 von 1500 Läufen starteten die Konsole zweimal; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_cleanup_script_reproduces_the_shell. Vorher nicht
  anwendbar; nachher grün.
- `scripts/tests/tcms-restore-postgres.test.sh`: test_pg_second_signal_does_not_stop_the_cleanup.
  Vorher rot: neue Datenbank bleibt stehen; nachher grün.
- Probe mit bash 5.2.15 unter Linux, Abbruch zu zufälliger Zeit: ein oder zwei Signale an Lauf oder
  Prozessgruppe. Vorher rot: Konsole in 10 von 5000 Läufen aus; nachher grün: in 3900 Läufen 0-mal.
- Probe mit Docker Compose 5.7.1 und eigenen Containern: sieben Abläufe: Strg-C einmal; zweimal nach
  0,1, nach 2 und nach 5 Sekunden; SIGHUP zweimal nach 0,1 und nach 2 Sekunden; SIGTERM und dann
  Strg-C. Vorher rot: nach dem zweiten Strg-C nur Redis und SeaweedFS; nachher grün: alle vier
  Dienste laufen in allen sieben Fällen.

**Festlegung:** Das Beenden des ursprünglichen Prozesses beendet das Aufräumen nicht mehr.
Vollsicherung, Rollback und Tax-CMS-Restore verlangen `setsid` aus util-linux.

**Rest:** Trifft das Signal den regulären Wiederanlauf am Ende der Sicherung, startet dieser ein
zweites Mal. In seltenen Fällen ist der Exit-Code 2 statt 129, 130 oder 143; aufgeräumt wird auch
dann.

### Z198: Rollback: Signal beim Wechsel des Checkouts lässt den falschen Stand liegen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Dass der Checkout gewechselt hat, vermerkte der Rollback erst danach. Kam ein Signal
während des Wechsels, galt er als unverändert: Der Lauf endete ohne Meldung, der Checkout stand auf
dem Rollback-Ziel, Container und Konfiguration auf dem bisherigen Stand.

**Änderung:** Der Wechsel wird vorher angekündigt und von Strg-C nicht mehr unterbrochen. Nach einem
Signal stellt der Rollback Checkout und Container des bisherigen Stands wieder her. Scheitert der
Wechsel selbst, bleibt alles unangetastet.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_signal_during_the_checkout_switch_restores_last_good.
  Vorher rot: Checkout bleibt auf dem Rollback-Ziel; nachher grün.

### Z199: Web-Tests: Vier neue Testdateien fehlen in der Freigabeliste für eigene Datenbankverbindungen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** In dieser Prüfung entstanden. Der Guard gegen eigene Prisma-Verbindungen prüft auch
Tests. Vier neue Testdateien standen nicht in seiner Liste; der CI-Job `unit` wäre rot gewesen.

**Änderung:** Die vier Dateien sind mit Begründung eingetragen.

**Nachweis:**

- `apps/web/src/app/__tests__/prisma-client-guard.test.ts`: alle Fälle. Vorher rot: zwei Fälle;
  nachher grün.

### Z200: GwG: Seite von vor dem Wechsel der Mandantenart speichert, reicht ein und bestätigt weiter

Behoben, in der Gegenprüfung nachgebessert: siehe Z209.

**Ursache:** Die Mandantenart verglichen nur die Formulare für Personen, Rollen und
Rechtsträger-Angaben, und nur beim Wechsel von oder zu einer natürlichen Person. Die erste
Risikobewertung, Rechtsträgernachweise und die Einreichung nahm der Server auch von einer Seite an,
die noch den früheren Mandanten zeigte. Eine Bewertung für die GmbH galt danach für die natürliche
Person; ein Registerauszug verschwand auf der neu geladenen Seite.

**Änderung:** Jedes Formular, das die gezeigte Prüfung ändert, sendet die Mandantenart der Seite
mit. Der Server vergleicht sie an einer Stelle, bevor er etwas anderes prüft, weist bei Abweichung
ab, und die Seite lädt den neuen Stand nach. Ohne die Angabe nimmt er nichts an. Das gilt auch
zwischen juristischer Person und Personengesellschaft.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: weist
  eine Seite mit %s ab, wenn inzwischen %s gilt. Vorher rot in allen vier Richtungen;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`:
  speichert keine erste Risikobewertung. Vorher rot: gespeichert; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: löst
  keinen Rechtsträgernachweis. Vorher rot: gelöst; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: reicht
  nichts ein und nennt danach die Mängel zum neuen Stand. Vorher rot: Mängel des neuen
  Stands auf der alten Seite; nachher grün.
- `apps/web/src/server/gwg/__tests__/editable-check.test.ts`: weist eine Seite mit früherer
  Mandantenart zuerst ab. Vorher rot: andere Meldung; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/shown-check.test.tsx`: alle Fälle.
  Vorher nicht anwendbar; nachher grün.

Regeln: `GWG-REPRESENTATIVE-AUTHORITY-001`, `GWG-RISK-REVIEW-001`,
`GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Auch ein Wechsel zwischen juristischer Person und Personengesellschaft verlangt
einen neuen Blick auf die Seite, bevor gespeichert, eingereicht oder entschieden wird.

### Z201: GwG: „Als aktuell festlegen“ scheitert dauerhaft, wenn die Person des Ausweises entfernt ist

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Server suchte zuerst die Person des gewählten Ausweises und meldete ohne sie einen
Eingabefehler. Dass die Seite veraltet war, prüfte er erst danach. Sie lud deshalb nie nach, und
jeder Versuch scheiterte gleich.

**Änderung:** Der Vergleich mit dem gezeigten Stand steht an erster Stelle. Die Seite lädt nach der
Abweisung einmal neu und zeigt den Ausweis als nicht zugeordnet.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: lädt
  neu, wenn die Person eines doppelten Ausweises inzwischen entfernt ist. Vorher rot: kein
  Nachladen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`: legt
  keinen aktuellen Ausweis fest. Vorher rot: kein Nachladen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z202: GwG: Abgewiesene Einreichung nennt Mängel, die auf der Seite nicht zu sehen sind

Behoben, in der Gegenprüfung nachgebessert: siehe Z207, Z210.

**Ursache:** Fehlten beim Einreichen Angaben, meldete der Server die Mängel des gespeicherten
Stands. Hatte jemand anderes die Prüfung inzwischen geändert, blieb auf der Seite der alte Stand
stehen, und die genannten Mängel ließen sich dort nicht finden.

**Änderung:** Nach jeder abgewiesenen Einreichung lädt die Seite den aktuellen Stand. Die Mängel
bleiben sichtbar.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.tsx`: zeigt
  Fehler der Einreichung zum aktuellen Stand, ohne den Status zu wechseln. Vorher rot:
  kein Nachladen; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`.

### Z203: GwG: Nach dem Entfernen einer Person meldet das Bestätigen des Ausweises eine fremde Änderung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** In dieser Prüfung entstanden, mit Z193. Beim Bestätigen des Mandantenausweises
vergleicht der Server die gezeigten Personen. Nach dem eigenen Entfernen kannte die Seite bis zum
Nachladen noch die alte Liste.

**Änderung:** Die Seite führt die eigene Entfernung sofort nach. Der Ausweis lässt sich ohne Warten
bestätigen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx`:
  bestätigt den Ausweis des Mandanten gleich nach dem Entfernen. Vorher rot:
  Konfliktmeldung; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z204: GwG: Alter Abweisungsgrund bleibt neben dem Erfolg eines anderen Formulars stehen

Behoben, in der Gegenprüfung nachgebessert: siehe Z211.

**Ursache:** Der Rollenbereich und der Einladungsbereich enthalten je mehrere Formulare mit eigener
Meldung. Wies der Server das eine ab und gelang danach das andere, standen „Gespeichert.“ und „Es
wurde nichts gespeichert“ dauerhaft nebeneinander. Nach dem Zurückziehen einer Einladung bot die
Seite außerdem ihren ungültigen Link weiter zum Kopieren an.

**Änderung:** Beide Bereiche führen nur die letzte Abweisung. Jedes Senden darin löscht sie. Mit dem
Zurückziehen verschwindet der Link dieser Einladung.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: zeigt
  nach einem Erfolg im selben Bereich keinen Grund einer früheren Abweisung mehr. Vorher
  rot: beide Meldungen; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-forms.test.tsx`: zeigt
  beim Senden und Zurückziehen nur die letzte Abweisung und keinen ungültigen Link.
  Vorher rot; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`, `GWG-SELF-ONBOARDING-001`.

### Z205: Sicherung, Rollback und Tax-CMS-Restore: Zweites SIGTERM bricht den Wiederanlauf ab

Behoben, in der Gegenprüfung nachgebessert: siehe Z214.

**Ursache:** In dieser Prüfung entstanden, mit Z197. `setsid` zweigt nur ab, wenn der Aufrufer
Leiter seiner Prozessgruppe ist. Unter cron, `timeout` oder aus einem Skript blieb das Aufräumen
derselbe Prozess; ein zweites SIGTERM beendete es, die Dienste blieben aus und das Klartext-Staging
liegen. Hatte die CLI noch andere Kindprozesse, wartete `setsid` auf eines davon statt auf das
Aufräumen und meldete einen Fehler. War das temporäre Verzeichnis voll, blieb dort eine angefangene
Datei zurück.

**Änderung:** Das Aufräumen läuft immer als eigener Kindprozess, auf den die CLI gezielt wartet. Bis
er besteht, wirkt auch SIGTERM nicht. Die Hilfsdatei ist schon vor dem Schreiben gelöscht und nur
noch über den offenen Deskriptor lesbar.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_second_term_only_ends_the_waiting. Vorher rot:
  Wiederanlauf bricht vor dem Tax-CMS ab; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_unprepared_cleanup_stops_early_and_leaves_nothing_behind.
  Vorher rot: angefangene Datei bleibt liegen; nachher grün.
- Probe mit bash 5.2.15 unter Linux, Lauf aus einem Skript gestartet: zwei SIGTERM kurz
  nacheinander, Abstand zufällig. Vorher rot: in 155 von 300 Läufen kein Wiederanlauf; nachher grün:
  in 1200 Läufen 0-mal, Exit-Code immer 143.

**Festlegung:** Vollsicherung, Rollback und Tax-CMS-Restore verlangen außer `setsid` jetzt `env` aus
coreutils ab Version 8.31.

### Z206: Web-Tests: Wartezeit von einer Sekunde reicht unter Last nicht

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Tests mit Seite, Datenbank und PDF-Erzeugung warteten höchstens eine Sekunde auf die
Antwort. Lief der Rechner unter Last, scheiterte zum Beispiel „nimmt die Meldung einer Ablage
zurück, sobald eine neue Fassung vorliegt“, obwohl die Ablage danach gelang.

**Änderung:** Alle DOM-Tests warten bis zu zehn Sekunden. Die Grenze je Test beendet weiterhin einen
hängenden Test.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  nimmt die Meldung einer Ablage zurück, sobald eine neue Fassung vorliegt. Vorher rot in
  einem von vier Läufen; nachher grün, auch mit zwölf ausgelasteten Prozessorkernen.

### Z207: Seite lädt nach einem unbeantworteten Klick hart neu, Eingaben und Meldung sind weg

Behoben, in der Gegenprüfung nachgebessert: siehe Z219, Z220.

**Ursache:** Brach die Verbindung ab oder lief nach einem Update schon eine neue Fassung, meldete
das Formular „Keine Bestätigung vom Server.“ und lud die Seite trotzdem nach. Next.js lädt sie dann
vollständig neu: Alle ungespeicherten Eingaben und die Meldung selbst verschwinden. Bei „Zur
Freigabe einreichen“ entstand das in dieser Prüfung (Z202). Weitere Formulare und die
Dokumentenliste luden nach jeder Ablehnung nach, ohne eine fehlende Antwort davon zu unterscheiden.

**Änderung:** Nachgeladen wird nur, wenn der Server geantwortet hat. Alle Stellen nutzen dieselbe
Prüfung; ein Test durchsucht die Quelltexte nach Nachladen ohne sie.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.tsx`: meldet
  eine fehlende Antwort und lädt dabei nichts nach. Vorher rot: Nachladen ausgelöst; nachher grün.
- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: nur mit Antwort vom Server (je
  Formular). Vorher rot bei „Kontaktpaket anfordern“ und „Mail erneut senden“; nachher grün.
- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: lädt die Liste ohne Antwort auf
  den letzten Upload nicht nach. Vorher rot: Nachladen ausgelöst; nachher grün.
- `apps/web/src/__tests__/action-form-contract.test.ts`: kein Nachladen nach einem Aufruf ohne
  Antwort. Vorher rot: 16 Stellen gemeldet; nachher grün.

Regeln: `GWG-RISK-REVIEW-001`.

### Z208: Zeitgesteuertes Nachladen ersetzt die Seite, sobald der Server kurz nicht antwortet

Behoben, in der Gegenprüfung nachgebessert: siehe Z215, Z221.

**Ursache:** Gleiche Ursache wie Z207. Einige Seiten laden regelmäßig nach, ohne dass jemand
klickt, etwa Startseite, Arbeitskorb und die Nachrichten im Portal alle zwei Minuten. War der Server
in diesem Moment nicht erreichbar, etwa während eines Updates, lud der Browser die Seite vollständig
neu und zeigte eine Fehlerseite.

**Änderung:** Vor jedem Takt fragt die Seite, ob der Server antwortet. Antwortet er nicht, bleibt
sie stehen und versucht es im nächsten Takt.

**Nachweis:**

- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: lädt im Takt nur nach, solange
  der Server erreichbar ist. Vorher rot: keine Prüfung vor dem Nachladen; nachher grün.
- `apps/web/src/lib/__tests__/reachable-refresh.test.ts`: alle Fälle. Vorher nicht anwendbar;
  nachher grün.

**Rest:** Nach einem Update lädt der nächste Takt die Seite einmal vollständig neu, weil Next.js bei
neuer Programmfassung nicht anders nachladen kann. Solange jemand etwas eingibt, setzt der Takt aus
(Z221).

### Z209: GwG: Strukturversion lässt sich von einer Seite mit früherer Mandantenart übernehmen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Formular „Version für diese GwG-Prüfung binden“ steht auf der GwG-Seite, liegt aber
in einem anderen Modul. Die Umstellung aus Z200 erfasste es nicht: Die Struktur einer GmbH ließ sich
an die Prüfung der inzwischen natürlichen Person binden. War die Prüfung oder die Bindung veraltet,
wies der Server ab, die Seite lud aber nie nach, und jeder weitere Versuch scheiterte gleich.

**Änderung:** Auch dieses Formular sendet die gezeigte Mandantenart, und der Server vergleicht sie.
Nach einer Abweisung wegen eines neuen Stands lädt die Seite nach. Meldung und Vermerk bleiben
stehen, die Bestätigung ist neu zu setzen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  zeigt einen anonymisierten Mandanten als neutralen Knoten und bleibt bearbeitbar (darin die
  Übernahme von veralteten Seiten). Vorher rot: Abweisung ohne Nachladen; nachher grün.
- `apps/web/src/components/mandate-expansion/__tests__/gwg-structure-panel.test.tsx`: behält nach
  einer fremden Änderung Meldung und Vermerk, aber nicht die Bestätigung. Vorher rot;
  nachher grün.

Regeln: `MANDATE-STRUCTURE-001`, `GWG-REPRESENTATIVE-AUTHORITY-001`.

### Z210: GwG: Nachgeladener Stand ersetzt offene Eingaben ohne Hinweis

Behoben, in der Gegenprüfung nachgebessert: siehe Z216, Z217, Z218.

**Ursache:** Hatte jemand anderes denselben Ausweis oder die Rechtsträger-Angaben geändert, übernahm
die Seite beim Nachladen dessen Werte im ganzen Formular. Was dort selbst eingegeben, aber nicht
gespeichert war, verschwand kommentarlos. Mit Z202 geschah das auch nach einer abgewiesenen
Einreichung. Ebenso verschwand der Anteil einer Doppelrolle, die jemand anderes inzwischen angelegt
hatte.

**Änderung:** Es gelten weiter die Werte des gespeicherten Stands; eine Mischung beider Stände hätte
niemand geprüft. Der Bereich klappt aber auf und nennt jede ersetzte Eingabe mit Feld und Wert, bis
jemand speichert oder den Hinweis schließt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  offene Angaben und die gewählte Person, die ein fremder Stand ersetzt. Vorher rot: kein
  Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  offene Rechtsträger-Angaben, die ein fremder Stand ersetzt. Vorher rot: kein Hinweis;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den Anteil einer Doppelrolle, die jemand anderes mit einem anderen ergänzt hat. Vorher
  rot: kein Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  in einem zugeklappten Abschnitt die ersetzten Eingaben statt des überholten Grundes.
  Vorher rot: kein Hinweis; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`, `GWG-BENEFICIAL-OWNERS-001`.

**Festlegung:** Der fremde Stand gilt, die eigenen Eingaben stehen nur noch im Hinweis. Wer sie
behalten will, gibt sie erneut ein.

### Z211: GwG: Von anderen zurückgezogener Einladungslink bleibt zum Kopieren stehen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Link verschwand nur, wenn man die Einladung im selben Fenster selbst zurückzog
(Z204). Zog jemand anderes sie zurück oder beendete die Einreichung offene Einladungen, bot die
Seite den ungültigen Link auch nach dem Nachladen an, zusammen mit „Einladung erstellt.“

**Änderung:** Der Link steht nur, solange die Einladung in der geladenen Liste noch offen ist oder
dort noch nicht erscheint.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-forms.test.tsx`: blendet den
  Link aus, sobald die Einladung zurückgezogen, abgeschickt oder mit ihrer Prüfung vernichtet ist.
  Vorher rot: Link steht noch da; nachher grün.

Regeln: `GWG-SELF-ONBOARDING-001`.

### Z212: Betriebs-CLI: Neuer Rollback läuft neben dem Aufräumen des abgebrochenen

Behoben, in der Gegenprüfung nachgebessert: siehe Z231, Z232, Z233.

**Ursache:** Seit Z197 stellt ein abgebrochener Rollback den letzten guten Stand auch dann fertig
wieder her, wenn der Aufruf schon beendet ist. Eine Sperre fehlte. Ein sofort wiederholter Rollback
meldete Erfolg, danach startete die Wiederherstellung des ersten das Tax-CMS wieder in der alten
Version; `.env` und laufende Dienste passten nicht mehr zusammen. Dieselbe Lücke bestand vorher
schon zwischen `deploy`, `update`, `rollback`, den Sicherungen und den Restores: Ein `backup` konnte
Object Store und Redis starten, während `backup-full` deren Daten kalt sichert.

**Änderung:** Alle diese Befehle teilen sich eine Sperre, die auch das Aufräumen nach einem Abbruch
hält. `deploy`, `update`, `rollback`, `backup-full`, `restore` und `tcms restore` brechen ab, bevor
sie etwas ändern. `backup` und `backup-files` warten bis zu einer Stunde, damit eine geplante
Sicherung nicht ausfällt.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_a_new_rollback_waits_until_the_killed_one_has_recovered.
  Vorher rot: zweiter Rollback lief neben der Wiederherstellung; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_runs_that_touch_services_exclude_each_other. Vorher rot:
  keine Sperre; nachher grün.

**Festlegung:** Von `deploy`, `update`, `rollback`, den Sicherungen und den Restores läuft auf einem
Host immer nur einer. Einzelne Compose-Befehle wie `./taxtronik up` prüft die Sperre nicht.

### Z213: Tax-CMS-Restore räumt in seltenen Fällen nach einem Abbruch nicht auf

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** bash 5.2 kann den Befehl für ein Signal gelegentlich nicht lesen und endet dann mit
Exit-Code 2. Bei Vollsicherung und Rollback räumt in diesem Fall die Behandlung des Programmendes
auf. Der Tax-CMS-Restore hatte sie nicht: Die unfertige Datenbank und ein laufender
Migrationsschritt blieben stehen, `tcms-api` war gestoppt, und der Hinweis auf den nächsten Schritt
fehlte.

**Änderung:** Auch der Restore räumt bei jedem unerwarteten Ende auf und nennt den geltenden Stand.
Ein regulärer Abbruch meldet weiter nur seinen eigenen Grund.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_tcms_restore_cleans_up_after_an_unexpected_end. Vorher
  rot: kein Aufräumen, keine Meldung; nachher grün.
- Probe der Gegenprüfung mit bash 5.2.15 unter Linux, vereinfachtes Aufräumen: ein SIGTERM zu
  zufälliger Zeit in einer Schleife aus Befehlsersetzungen. Vorher rot: 53 von 4000 Läufen ohne
  Aufräumen; nachher grün: 0 von 4000.

### Z214: Betriebsdoku verspricht den Wiederanlauf auch nach einem zweiten Signal von systemd

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Changelogtext zu Z205 nannte systemd als Beispiel. systemd sendet Signale aber an
alle Prozesse einer Unit, auch an das Aufräumen. Ein zweites `systemctl stop` oder `kill` und der
Ablauf der Stoppfrist beenden es, und die Dienste bleiben aus. Ein einzelnes `systemctl stop` ist
unkritisch.

**Änderung:** Der Changelog nennt systemd nicht mehr. Die Betriebsdoku beschreibt die Grenze und rät
zu einer langen Stoppfrist (`TimeoutStopSec`).

**Nachweis:**

- Probe der Gegenprüfung mit systemd 252 in einem eigenen Container: Vollsicherung als Unit: ein
  `systemctl stop`; danach zwei Signale kurz nacheinander. Vorher Text sagte Wiederanlauf auch beim
  zweiten Signal zu; nachher Text entspricht der Probe: ein Stopp 40 von 40 richtig, zwei Signale 40
  von 40 ohne Wiederanlauf.

**Rest:** Unter systemd beendet ein zweites Signal das Aufräumen weiterhin. TaxTronik liefert selbst
keine Unit für diese Befehle aus.

### Z215: Zeitgesteuertes Nachladen fällt bei getrennten Domains ganz aus

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Entstanden mit Z208. Vor jedem Takt fragte die Seite `/api/health/client-ip` ab. Die
Betriebsdoku empfiehlt für Kanzlei und Portal getrennte Domains; deren Pfadlisten ließen diesen Pfad
nicht durch, der Proxy antwortete mit 404. Die Seite hielt den Server für nicht erreichbar, und
Startseite, Arbeitskorb oder Portal-Nachrichten aktualisierten sich nie.

**Änderung:** Jede Oberfläche fragt einen eigenen Pfad unter `/api/staff/` beziehungsweise
`/api/portal/` ab. Beide gibt jede bestehende Pfadliste schon frei. Ein Test hält die Pfade gegen
die dokumentierten Listen.

**Nachweis:**

- `apps/web/src/__tests__/subdomain-paths.test.ts`: lassen die Erreichbarkeitsprüfung vor dem
  Nachladen auf beiden Domains zu. Vorher rot: keine der beiden Listen gibt den Pfad frei;
  nachher grün.
- `apps/web/src/lib/__tests__/reachable-refresh.test.ts`: fragt die Seite den Pfad der eigenen
  Oberfläche ab (Kanzlei und Portal). Vorher nicht anwendbar; nachher grün.

### Z216: GwG: Offener Anteil verschwindet, wenn jemand die wirtschaftliche Berechtigung entfernt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Z210 nannte den Anteil nur, wenn die Berechtigung neu dazukam. Entfernte jemand
anderes sie bei einer Person, die als Vertretung bestehen blieb, schloss sich der Bereich ohne
Hinweis.

**Änderung:** Auch dann nennt der Bereich den eingegebenen Anteil. Wer die Berechtigung selbst
entfernt, bekommt keinen Hinweis.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den offenen Anteil, wenn jemand die wirtschaftliche Berechtigung entfernt. Vorher rot:
  kein Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  den offenen Anteil nicht nach eigenem Entfernen der Berechtigung. Vorher Gegenprobe, auch
  vorher grün; nachher grün.

Regeln: `GWG-BENEFICIAL-OWNERS-001`.

### Z217: GwG: Eingaben an einem inzwischen ersetzten Ausweis verschwinden ohne Hinweis

Behoben, in der Gegenprüfung nachgebessert: siehe Z225, Z226.

**Ursache:** Nach dem Ersetzen oder Lösen eines Ausweises zeigt die Seite dessen Karte nicht mehr.
Mit ihr entfiel der Hinweis aus Z210.

**Änderung:** Ein Hinweis über den Personen nennt den Ausweis und jede entfallene Eingabe mit Feld
und Wert, bis jemand ihn schließt. Zeigt ein aktueller Ausweis dieselben Angaben schon, erscheint
keiner.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  sie, nachdem jemand ihn ersetzt hat. Vorher rot: kein Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  sie auch, wenn mit ihm die Person verschwunden ist. Vorher rot: kein Hinweis; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  nichts, wenn der neue Ausweis dieselbe Eingabe schon zeigt oder nichts offen war.
  Vorher Gegenprobe, auch vorher grün; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

**Festlegung:** Der Hinweis erscheint auch, wenn man den Ausweis selbst ersetzt oder gelöst hat und
dort noch Eingaben offen waren.

### Z218: GwG: Gewählte Person fehlt im Hinweis, wenn sie zugleich entfernt wurde

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Entfernte jemand anderes die im Ausweis gewählte Person und änderte zugleich den
Ausweis, leerte die Seite zuerst die Auswahl. Der Hinweis aus Z210 fand danach keine Eingabe mehr.

**Änderung:** Die Seite merkt sich die Bezeichnung der Person, bevor sie die Auswahl leert.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  die gewählte Person auch, wenn sie mit der Änderung des Ausweises verschwindet. Vorher
  rot: kein Hinweis; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z219: Backup-Status, Glocke und angeklickte Benachrichtigung laden weiter ohne Serverantwort nach

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Drei Stellen aus Z207 und Z208 fehlten. Scheiterte die Abfrage des Backup-Status mehr
als zwei Stunden nach dem Start, meldete die Seite „Backup abgeschlossen.“ und lud nach. Die Glocke
lud Live-Seiten nach, wenn der Abruf ihrer Kurzliste scheiterte. Ein Klick auf eine
Benachrichtigung, deren Ziel schon offen ist, lud immer nach.

**Änderung:** Alle drei laden nur nach, wenn der Server antwortet. Ohne Antwort meldet das Backup
nach zwei Stunden „Status unbekannt“. Verlässt man die Seite, endet die Abfrage; bisher lief sie
weiter und konnte eine andere Seite nachladen.

**Nachweis:**

- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: meldet ohne Antwort des Servers
  keinen Abschluss und lädt nicht nach. Vorher rot: „Backup abgeschlossen.“; nachher grün.
- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: fragt nach dem Verlassen der Seite
  nicht weiter. Vorher rot: weitere Abfragen; nachher grün.
- `apps/web/src/components/__tests__/notifications-bell-wiring.test.tsx`: antwortet der Server
  nicht mehr, bleibt die Seite stehen. Vorher rot: Nachladen ohne Prüfung; nachher grün.
- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: ohne Antwort bleibt die Seite stehen
  (Benachrichtigung). Vorher rot: Nachladen ausgelöst; nachher grün.

### Z220: Quelltextprüfung übersieht übliche Schreibweisen des Nachladens ohne Antwort

Behoben, in der Gegenprüfung nachgebessert: siehe Z227.

**Ursache:** Der Test aus Z207 fand das Nachladen nur direkt nach dem Aufruf. In `else`, `finally`,
`.then()`, `useEffect` oder über eine Hilfsfunktion meldete er nichts. So blieb eine Stelle aus
Z219 unentdeckt.

**Änderung:** Die Prüfung verfolgt den Ablauf nach jedem Aufruf einschließlich dieser Formen.
Gegenbeispiele und zulässige Fälle sichern sie ab.

**Nachweis:**

- `apps/web/src/__tests__/action-form-contract.test.ts`: kein Nachladen nach einem Aufruf ohne
  Antwort. Vorher rot: Backup-Status und angeklickte Benachrichtigung gemeldet; nachher grün.

### Z221: Zeitgesteuertes Nachladen stört beim Tippen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Bericht sagte zu, dass jeder Takt aussetzt, solange jemand etwas eingibt. Das galt
nur für einen der vier. Beim Kontaktpaket (DSGVO), beim Signal-Embedding und beim Audit-Zeitstempel
lud die Seite auch dann nach. Nach einem Update wären Eingaben verloren gegangen.

**Änderung:** Alle vier Takte setzen aus, solange der Cursor in einem Eingabefeld steht, auch wenn
das Tippen erst während der Abfrage beginnt.

**Nachweis:**

- `apps/web/src/lib/__tests__/reachable-refresh.test.ts`: lässt den Takt aus, solange jemand
  tippt. Vorher rot: lädt nach; nachher grün.
- `apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx`: wartet, solange jemand tippt, und
  lädt danach einmal nach. Vorher rot: 29-mal nachgeladen; nachher grün.

### Z222: GwG: Übernahme einer Strukturversion scheitert dauerhaft neben einer verborgenen Übernahme

Behoben, in der Gegenprüfung nachgebessert: siehe Z228.

**Ursache:** Enthielt eine frühere Übernahme einen Mandanten, auf den die angemeldete Person keinen
Zugriff hat, verbarg die Datenbank sie vollständig. Seite und Server vergaben deshalb deren laufende
Nummer ein zweites Mal. Jeder Versuch endete mit „Eintrag existiert bereits“.

**Änderung:** Eine Datenbankfunktion liefert die höchste vergebene Nummer, ohne Inhalte
preiszugeben. Die Seite sagt, dass die geltende Übernahme nicht einsehbar ist und eine neue sie
ablöst.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx`:
  zählt auch Übernahmen, deren Struktur der angemeldeten Person verborgen ist. Vorher rot:
  Hinweis fehlt, Übernahme abgewiesen; nachher grün.

Regeln: `MANDATE-STRUCTURE-001`.

**Festlegung:** Wer eine frühere Übernahme nicht sehen darf, erfährt, dass es sie gibt, aber nicht
ihren Inhalt, und darf sie durch eine eigene ablösen.

### Z223: Personalfragebogen: Arbeitnehmerlink der Kanzlei führt auf die Kanzlei-Domain

Behoben, in der Gegenprüfung nachgebessert: siehe Z230.

**Ursache:** Der Link übernahm die Adresse, unter der er erstellt wurde. Bei getrennten Domains
zeigte ein Link der Kanzlei auf deren Domain. Ist sie auf das Kanzleinetz begrenzt, konnte die
beschäftigte Person ihn nicht öffnen.

**Änderung:** Der Server bildet den Link immer mit der Adresse des Mandantenportals.

**Nachweis:**

- `apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx`: stellt der Arbeitgeberkontakt
  nur aus, solange nichts gespeichert ist (darin der Ersatzlink der Kanzlei). Vorher rot: Link ohne
  Portaladresse; nachher grün.

Regeln: `PAYROLL-INTAKE-001`.

### Z224: Betriebsdoku: Pfadlisten für getrennte Domains sperren öffentliche Seiten

Behoben, in der Gegenprüfung nachgebessert: siehe Z229, Z230.

**Ursache:** Die Listen für den Reverse-Proxy sind älter als einige Seiten. Wer sie übernahm,
sperrte den Personalfragebogen, die öffentliche Prüfung des Audit-Protokolls, die Startadresse, das
Seitensymbol, die Selbstprüfung der Proxy-Einstellung und den Verbindungstest für n8n.

**Änderung:** Die Listen sind ergänzt. Ein Test vergleicht sie mit allen Seiten und Schnittstellen
der App; eine neue Seite ohne Eintrag fällt damit auf.

**Nachweis:**

- `apps/web/src/__tests__/subdomain-paths.test.ts`: reichen jede Seite und Route der App auf
  einer der beiden Domains durch. Vorher rot: sieben Pfade fehlen; nachher grün.
- `apps/web/src/__tests__/subdomain-paths.test.ts`: nennen öffentliche Seiten dort, wohin ihre
  Links zeigen. Vorher rot: Einträge fehlen; nachher grün.

**Rest:** Bestehende Installationen mit getrennten Domains müssen ihre Pfadlisten selbst ergänzen.
Mit einer gemeinsamen Domain ist nichts zu tun.

### Z225: GwG: Hinweis auf offene Ausweiseingaben gilt in der Folgeprüfung weiter

Behoben, in der Gegenprüfung nachgebessert: siehe Z237.

**Ursache:** Der Hinweis aus Z217 merkte sich nicht, zu welcher Prüfung die Eingaben gehörten.
Startete man eine Korrekturprüfung, erschienen Eingaben der abgeschlossenen Prüfung als Hinweis der
neuen, auch wenn dort nie ein Ausweis ersetzt worden war.

**Änderung:** Die Seite führt die Kennung der Prüfung mit. In einer anderen Prüfung verwirft sie
offene Ausweiseingaben und Hinweise.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  übernimmt offene Eingaben nicht in die Folgeprüfung. Vorher rot: Hinweis erscheint; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`:
  übernimmt schon genannte Eingaben nicht in die Folgeprüfung. Vorher rot: Hinweis bleibt; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z226: GwG: Hinweis auf offene Ausweiseingaben fehlt oder bleibt fälschlich stehen

Behoben, in der Gegenprüfung nachgebessert: siehe Z236.

**Ursache:** Der Hinweis aus Z217 entfiel, sobald irgendein aktueller Ausweis denselben Wert
zeigte. Haben zwei Personen dieselbe Ausstellungsbehörde, genügte der Ausweis der anderen. Umgekehrt
blieb ein Hinweis stehen, wenn die Eingaben inzwischen im neuen Ausweis gespeichert waren.

**Änderung:** Es zählt nur ein Ausweis derselben Person oder mit derselben Ausweisnummer. Jeder neue
Stand der Seite prüft auch die schon gezeigten Hinweise und entfernt erledigte.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  sie auch, wenn der Ausweis einer anderen Person denselben Wert zeigt. Vorher rot: kein
  Hinweis; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  sie nicht mehr, sobald der neue Ausweis sie zeigt. Vorher rot: Hinweis bleibt; nachher
  grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z227: Quelltextprüfung übersieht Nachladen über benannte Funktionen und `onDone`

Behoben, in der Gegenprüfung nachgebessert: siehe Z238.

**Ursache:** Die Prüfung aus Z220 erkannte nur das wörtliche `router.refresh()`. Eine
Zwischenfunktion wie `const laden = () => router.refresh()`, das aus dem Router entnommene `refresh`
und der Ergebnisrückruf `onDone` blieben unbemerkt. Eine betroffene Stelle gab es nicht.

**Änderung:** Die Prüfung ordnet solche Funktionen dem Nachladen zu. In der Ticketansicht heißt der
Rückruf, der nur nach einem Erfolg läuft, jetzt `onSaved`.

**Nachweis:**

- `apps/web/src/__tests__/action-form-contract.test.ts`: meldet Nachladen, das auch ohne
  Antwort liefe. Vorher rot: zwölf neue Gegenbeispiele nicht gemeldet; nachher grün.

### Z228: GwG: Hinweis auf eine nicht einsehbare Strukturübernahme fehlt nach dem Abschluss

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Den Hinweis aus Z222 zeigte die Seite nur bei offener Prüfung. Danach nannte sie eine
ältere Übernahme als letzte, ohne Hinweis auf die geltende.

**Änderung:** Der Hinweis steht auch nach dem Abschluss, dort ohne den Satz zur Ablösung. Bei einer
vernichteten Prüfung entfällt er.

**Nachweis:**

- `apps/web/src/components/mandate-expansion/__tests__/gwg-structure-panel.test.tsx`: nennt eine
  nicht einsehbare letzte Übernahme auch bei abgeschlossener Prüfung. Vorher rot: Hinweis
  fehlt; nachher grün.

Regeln: `MANDATE-STRUCTURE-001`.

### Z229: Betriebsdoku: Pfadlisten für getrennte Domains sperren die Ausweiserkennung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Prüfung aus Z224 kannte nur Seiten und Schnittstellen. Skripte und Sprachmodelle
der lokalen Ausweiserkennung liegen unter `/identity-assets/`, die Kontaktangaben für
Sicherheitsmeldungen unter `/.well-known/security.txt`. Beide fehlten in den Listen; hinter einem
solchen Proxy las die Kanzlei keinen Ausweis aus, die Selbstauskunft ebenso wenig.

**Änderung:** Beide Listen nennen die Pfade. Der Test vergleicht sie jetzt auch mit den
ausgelieferten Dateien.

**Nachweis:**

- `apps/web/src/__tests__/subdomain-paths.test.ts`: reichen gemeinsame Dateien samt
  Ausweiserkennung auf beiden Domains durch. Vorher rot: Pfade fehlen in beiden Listen; nachher
  grün.

**Rest:** Bestehende Installationen mit getrennten Domains müssen ihre Pfadlisten selbst ergänzen.

### Z230: Prüfer-Link führt auf die Kanzlei-Domain

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Link für externe Prüfende begann mit der Adresse der Kanzlei. Bei getrennten
Domains ist sie oft nur aus dem Kanzleinetz erreichbar; der Link ließ sich dann nicht öffnen.

**Änderung:** Der Link beginnt mit der Adresse des Mandantenportals. Schon ausgegebene Links gelten
auf der Kanzlei-Domain bis zu ihrem Ablauf nach 14 Tagen weiter.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/admin/audit/__tests__/page.test.tsx`: nennt im Prüfer-Link
  die Portaladresse. Vorher rot: Adresse der Kanzlei; nachher grün.
- `apps/web/src/__tests__/subdomain-paths.test.ts`: nennen öffentliche Seiten dort, wohin ihre
  Links zeigen. Vorher rot: Prüfseite fehlt im Portal; nachher grün.

**Festlegung:** Die öffentliche Prüfseite des Audit-Protokolls ist bei getrennten Domains über das
Portal erreichbar. Sie zeigt keine Mandantendaten und verlangt einen signierten, befristeten Link.

**Rest:** Bestehende Installationen mit getrennten Domains müssen `/audit-verify/*` in der
Portal-Liste ergänzen, sonst öffnen sich neue Prüfer-Links nicht.

### Z231: Betriebs-CLI: Tax-CMS-Einrichtung und -Rotation laufen neben Sicherung oder Update

Behoben, in der Gegenprüfung nachgebessert: siehe Z243.

**Ursache:** Die gemeinsame Sperre aus Z212 fehlte bei `tcms setup`, `tcms disable` und den drei
Rotationen. Sie starten Dienste und schreiben die `.env`; neben einer kalten Vollsicherung oder
einem Update konnten sie Dienste zu früh starten oder dessen Werte überschreiben. Außerdem lasen die
Befehle die `.env` schon vor der Sperre. Wer warten musste, arbeitete danach mit veralteten Werten.

**Änderung:** Auch diese Befehle nehmen die Sperre. `rotate-key` gibt sie nur während seiner
Wartezeit frei und prüft danach alles neu. Alle Befehle laden die `.env` erst, wenn sie die Sperre
haben.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_runs_that_touch_services_exclude_each_other. Vorher rot:
  `.env` vor der Sperre geladen, Tax-CMS-Befehle ohne Sperre; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_key_rotation_holds_the_run_lock_except_while_it_waits.
  Vorher rot: keine Sperre, alte Werte nach der Wartezeit; nachher grün.

**Festlegung:** `tcms setup`, `disable`, `rotate-token`, `rotate-key` und `rotate-code-key` laufen
nicht neben `deploy`, `update`, `rollback`, Sicherungen und Restores. Nur `tcms backup` ist
ausgenommen.

### Z232: Abgewiesener Tax-CMS-Restore lässt `tcms-api` gestoppt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** `tcms restore` nahm zuerst seine eigene Sperre und dann die gemeinsame aus Z212.
Während er wartete, hielten Vollsicherung und Update das für einen laufenden Restore und starteten
das Tax-CMS nicht wieder. Der Restore brach danach ab, und `tcms-api` blieb aus.

**Änderung:** Der Restore nimmt zuerst die gemeinsame Sperre. Wer abgewiesen wird, gilt nie als
laufend.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_a_waiting_tcms_restore_does_not_count_as_running. Vorher
  rot: `tcms-api` nicht gestartet; nachher grün.

### Z233: Betriebs-CLI: Aufräumarbeiten von Git halten die Sperre nach dem Lauf

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** `git fetch` und `git merge` starten gelegentlich ein Aufräumen im Hintergrund. Es erbte
die Sperre aus Z212 und hielt sie nach dem Ende des Befehls. Ein sofort wiederholtes `update`
meldete dann einen laufenden Betriebslauf, den es nicht gab.

**Änderung:** Alle Git-Aufrufe der CLI, die ein solches Aufräumen auslösen können, starten ohne die
Sperre.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_background_git_cleanup_never_keeps_the_run_lock. Vorher
  rot: Sperre bleibt gehalten; nachher grün.

### Z234: Volle Platte ersetzt `.env` und Zustandsdateien durch leere oder halbe Dateien

Behoben, in der Gegenprüfung nachgebessert: siehe Z239, Z240, Z241, Z242.

**Ursache:** Die CLI schrieb `.env`, Release-Stand, Migrations- und Restore-Merker,
Tax-CMS-Rotation, Traefik-Routen und Exportmanifest mit mehreren Ausgaben in eine Zwischendatei.
bash meldet davon nur den Fehler der letzten. Reichte der Platz nicht, trat trotzdem die
unvollständige Datei an die Stelle der alten; bei der `.env` gingen alle Geheimnisse verloren. Den
Hinweis gab die Sitzung am fibu-Modul.

**Änderung:** Ein gemeinsamer Weg schreibt, erzwingt das Speichern, vergleicht den Inhalt und
ersetzt erst dann. Sonst bleibt die alte Datei, und der Befehl endet mit einem Fehler. Umlaute in
einer als ANSI gespeicherten `.env` kosten beim Schreiben keine Zeile mehr. Auch Setup- und
Windows-Startskripte legen eine neue `.env` ganz oder gar nicht an.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_state_files_survive_write_errors. Vorher rot: Release-Stand
  leer; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_set_env_never_loses_values_to_a_write_error. Vorher rot:
  `.env` leer; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_set_env_keeps_every_line_of_a_latin1_env. Vorher rot:
  letzte Zeile verloren, Schlüssel doppelt; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_new_env_is_complete_or_absent. Vorher rot: halbe `.env`
  bleibt liegen; nachher grün.
- `scripts/tests/ops-lib.test.sh`: test_object_export_has_a_complete_manifest_or_none. Vorher rot:
  halbes Manifest bleibt liegen; nachher grün.
- `scripts/tests/ops-tcms.test.sh`: test_tcms_state_files_survive_write_errors. Vorher rot:
  Rotationszustand leer; nachher grün.
- `scripts/tests/env-tool.test.mjs`: Schreibfehler lassen die Datei unveraendert und keine
  Teilkopie der Geheimnisse zurueck. Vorher nicht anwendbar; nachher grün.
- `scripts/tests/env-tool.test.mjs`: create legt eine fehlende .env aus der Vorlage an und
  laesst eine vorhandene stehen. Vorher nicht anwendbar; nachher grün.

### Z235: Tax-CMS: Volles temporäres Verzeichnis lässt eine gute Sicherung leer aussehen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Ob eine Sicherung Tabellen enthält, prüfte die CLI mit `grep` auf einem langen Text.
bash legt ihn dafür im temporären Verzeichnis ab. War es voll, scheiterte die Prüfung, und die
Sicherung galt als leer. Nach einem Verlust der Datenbank hätte `deploy` dann ohne Rückfrage ein
leeres Tax-CMS angelegt.

**Änderung:** Die Prüfung läuft in der Shell und braucht keinen Speicherplatz. Der Restore nutzt
dieselbe.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_a_full_tmpdir_never_makes_a_tcms_dump_look_empty. Vorher
  rot: Sicherung mit Tabellen gilt als leer; nachher grün.

### Z236: GwG: Hinweis auf eine gewählte Person bleibt nach einem Rollenwechsel stehen

Behoben, in der Gegenprüfung nachgebessert: siehe Z244.

**Ursache:** Der Hinweis aus Z226 verglich die gewählte Person über den Text der Auswahl. Der nennt
auch Rollen und die Nummer des Eintrags. Wurde eine andere Person entfernt oder die gewählte
zugleich vertretungsberechtigt, wich der Text ab, und der Hinweis blieb stehen, obwohl der neue
Ausweis die Eingaben schon zeigte. Regel und Changelog verschwiegen außerdem, dass auch ein Ausweis
mit derselben Nummer genügt.

**Änderung:** Die Seite führt die Kennung der gewählten Person mit und zieht sie bei Rollenwechseln
nach. Der Text dient nur noch der Anzeige; bei einer entfernten Person bleibt er der einzige
Vergleich.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  nichts, wenn der neue Ausweis ihr gehört und eine andere Person entfernt. Vorher rot: Hinweis
  bleibt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  nichts, wenn der neue Ausweis ihr gehört und die gewählte zugleich Vertretung ist. Vorher rot:
  Hinweis bleibt; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  sie mit ihrem geltenden Eintrag, bis der neue Ausweis ihr gehört. Vorher rot: alte
  Nummer des Eintrags; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-document-review-state.test.ts`:
  erkennt eine genannte Person an ihrer Kennung, eine entfernte am Text. Vorher nicht
  anwendbar; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z237: GwG: Angaben aus der Ausweishilfe erscheinen bei natürlichen Personen in der Folgeprüfung

Behoben, in der Gegenprüfung nachgebessert: siehe Z245.

**Ursache:** Z225 verwarf beim Wechsel der Prüfung offene Ausweiseingaben, nicht aber die aus der
Ausweishilfe ausgewählten Personenangaben. Ein Mandant als natürliche Person hat in jeder Prüfung
dieselbe Kennung; seine Angaben standen deshalb auch in der neuen „nur zum Abgleich“. Gespeichert
wurden sie nicht.

**Änderung:** Wechselt die Prüfung, entfallen auch diese Angaben.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  zeigt Angaben aus der Ausweishilfe nur in der Prüfung, in der sie ausgewählt wurden.
  Vorher rot: Geburtsort bleibt stehen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z238: Quelltextprüfung übersieht ein von außen übernommenes `refresh`

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Prüfung aus Z227 kannte `refresh` nur, wenn es in derselben Datei aus dem Router
stammt. Kommt es aus einem anderen Hook oder als Eigenschaft einer Komponente, blieb ein Nachladen
ohne Antwort unbemerkt. Eine betroffene Stelle gab es nicht.

**Änderung:** Jedes herausgelöste `refresh` zählt als Nachladen. Dass anders benannte Rückrufe aus
fremden Dateien nicht erkannt werden, steht jetzt im Kopf der Prüfung.

**Nachweis:**

- `apps/web/src/__tests__/action-form-contract.test.ts`: meldet Nachladen, das auch ohne
  Antwort liefe. Vorher rot: drei neue Gegenbeispiele nicht gemeldet; nachher grün.

### Z239: Abgebrochene Ersteinrichtung gilt als fertig

Behoben, in der Gegenprüfung nachgebessert: siehe Z247.

**Ursache:** Der Assistent legte die `.env` aus der Vorlage an und trug die Antworten danach einzeln
ein. Scheiterte ein späterer Schreibvorgang, etwa auf voller Platte, blieb eine `.env` mit
Vorlagenwerten zurück. Der Assistent erscheint nur ohne `.env`, fragte also nie wieder. Auch
`SECRET_BOX_KEY` entsteht nur bei einer neuen `.env` und fehlte dann auf Dauer; die App
verschlüsselt in diesem Fall mit `AUTH_SECRET`. Die Setup-Skripte für Entwicklung und Windows hatten
dieselbe Lücke beim Schlüssel, die beiden Windows-Startskripte legten ihn nie an.

**Änderung:** Die Ersteinrichtung baut die `.env` mit allen Antworten und dem Schlüssel daneben auf
und setzt sie erst fertig ein. Scheitert etwas, gibt es keine `.env`, und der Assistent beginnt neu.
Die Skripte legen Datei und Schlüssel in einem Schritt an.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_new_env_is_complete_or_absent. Vorher rot: `.env` mit
  Vorlagenwerten bleibt; nachher grün.
- `scripts/tests/env-tool.test.mjs`: create setzt ein Secret mit der neuen Datei zusammen
  ein. Vorher rot: kein Schlüssel; nachher grün.
- `scripts/tests/env-tool.test.mjs`: Setup- und Startskripte legen die .env nur ueber
  create an. Vorher rot: ohne Schlüssel; nachher grün.

**Rest:** Eine `.env`, die nach einem früheren Abbruch Vorlagenwerte enthält, erkennt die CLI nicht.
Sie ist zu löschen, solange noch keine Daten bestehen.

### Z240: Gleichzeitig gestartete Setup-Skripte überschreiben die `.env`

Behoben, in der Gegenprüfung nachgebessert: siehe Z246.

**Ursache:** `env-tool.mjs create` prüfte, ob die `.env` fehlt, und setzte die neue danach mit
`rename` ein. Lief ein zweites Setup zugleich, ersetzte es die schon gefüllte `.env` durch die
Vorlage.

**Änderung:** Die neue Datei wird nur eingesetzt, wenn an der Stelle noch keine liegt. Das zweite
Setup verwendet dann die vorhandene.

**Nachweis:**

- `scripts/tests/env-tool.test.mjs`: create ersetzt keine .env, die ein gleichzeitiges Setup
  angelegt hat. Vorher rot: `.env` überschrieben; nachher grün.

**Rest:** Auf Dateisystemen ohne harte Links, etwa exFAT, bleibt ein sehr kurzes Zeitfenster.

### Z241: Gescheiterter Offsite-Upload leert den Beleg des vorigen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die CLI leitete die Ausgabe des Uploads direkt in den Receipt um. Die Umleitung leert
die Datei, bevor der Upload beginnt. Scheiterte eine Wiederholung, fehlten die Versionskennungen des
erfolgreichen Uploads, mit denen man die Sicherung im Offsite-Bucket findet.

**Änderung:** Die CLI fängt die Ausgabe auf, prüft sie und ersetzt den Receipt erst danach.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_failed_offsite_upload_keeps_the_receipt. Vorher rot:
  Receipt verloren; nachher grün.

### Z242: Täglicher Tax-CMS-Sicherungslauf schafft auf voller Platte keinen Platz

Behoben, in der Gegenprüfung nachgebessert: siehe Z248.

**Ursache:** Das Protokoll des Zeitplans liegt auf derselben Platte wie seine Sicherungen. War sie
ganz voll, scheiterte schon die erste Meldung, und der Lauf brach vor der Rotation ab. Damit blieb
die Platte voll, anders als die Betriebsdoku zusagt.

**Änderung:** Hinweise und Warnungen der CLI beenden einen Befehl nicht mehr, wenn sie sich nicht
schreiben lassen.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`:
  test_scheduled_tcms_backup_rotates_only_its_directory_and_stamps. Vorher rot: keine Rotation;
  nachher grün.

### Z243: Betriebsdoku: `tcms backup` liest angeblich nur die Datenbank

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Zu Z231 schrieb die Doku, der Befehl lese nur. Er startet aber `tcms-db`, wenn sie
nicht läuft, und lädt SeaweedFS neu, wenn es die Zugangsdaten ablehnt oder der Backup-Bucket fehlt.

**Änderung:** Die Doku nennt beides.

### Z244: GwG: Bereich mit einem Hinweis klappt nach jedem Nachladen wieder auf

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Hinweis auf ersetzte Eingaben klappt seine Bereiche auf, sobald er sich ändert.
Seit Z236 entstand er bei jedem Laden der Seite neu, wenn er eine gewählte Person nannte. Wer den
Bereich zugeklappt hatte, fand ihn nach jedem Speichern wieder offen.

**Änderung:** Nur eine neue Ersetzung klappt auf. Nachladen und Rollenwechsel ändern höchstens den
Text.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx`: nennt
  offene Angaben und die gewählte Person, die ein fremder Stand ersetzt. Vorher rot:
  Bereich nach dem Nachladen offen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z245: GwG: Formular für den ersten Ausweis reicht bei natürlichen Personen in die Folgeprüfung

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Ein Mandant als natürliche Person hat in jeder Prüfung dieselbe Karte. Begann jemand
anderes eine Folgeprüfung, während das Formular für seinen ersten Ausweis offen war, blieben
Ausweisnummer und Angaben aus der Ausweishilfe darin stehen. Die Regel sagt das Gegenteil.

**Änderung:** In einer anderen Prüfung beginnt das Formular leer.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx`:
  beginnt das Formular für den ersten Ausweis in der Folgeprüfung neu. Vorher rot:
  Formular mit alter Nummer bleibt offen; nachher grün.

Regeln: `GWG-IDENTIFICATION-EVIDENCE-001`.

### Z246: Setup-Skripte füllen eine `.env` ohne Vorlage, wenn dort ein Link ins Leere liegt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Seit Z240 gilt ein symbolischer Link ohne Ziel als vorhandene `.env`. Das Setup legte
dann keine an, meldete es aber und schrieb danach nur die erzeugten Werte in eine neue Datei.
Vorlagenwerte und `SECRET_BOX_KEY` fehlten.

**Änderung:** Als vorhanden gilt nur ein Pfad, dessen Ziel existiert. Ein Link ins Leere wird durch
die vollständige `.env` ersetzt, wie in der Betriebs-CLI.

**Nachweis:**

- `scripts/tests/env-tool.test.mjs`: create ersetzt eine .env, die nur ein Link ins Leere
  ist. Vorher rot: meldet `exists`; nachher grün.

### Z247: Abbruch beim Schreiben der `.env` lässt eine Kopie mit Geheimnissen liegen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Strg-C, SIGTERM oder ein geschlossenes Terminal beendete die CLI mitunter genau
zwischen Schreiben und Ersetzen. Die Zwischendatei blieb dann neben der `.env` liegen, lesbar nur
für den Betriebsbenutzer, und kein späterer Lauf entfernte sie.

**Änderung:** Geschrieben wird in einem eigenen Prozess. Er entfernt seine Zwischendatei auch nach
einem Abbruch und lässt sich dabei von keinem zweiten Signal unterbrechen: Ein geschlossenes
Terminal meldet sich meist doppelt.

**Nachweis:**

- `scripts/tests/ops-lib.test.sh`: test_interrupted_writes_leave_no_copy_of_secrets. Vorher rot:
  Kopie bleibt liegen, mit dem ersten Entwurf noch beim zweiten Signal; nachher grün.

**Rest:** SIGKILL und Stromausfall lassen sich so nicht abfangen; eine Datei `.env.tmp.*` ist dann
von Hand zu löschen. Trifft ein Signal genau das Anlegen, kann eine leere Datei bleiben.

### Z248: Tax-CMS: Volle Platte bricht die Einrichtung eines externen Tax-CMS nach dem Umstellen ab

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** `tcms setup external` gibt am Ende den öffentlichen Schlüssel aus. Diese Ausgabe nutzt
nicht die Funktionen aus Z242. Ließ sie sich nicht schreiben, endete der Befehl, nachdem die `.env`
schon umgestellt war, und startete App und Worker nicht neu.

**Änderung:** Auch diese Ausgabe beendet den Befehl nicht mehr.

**Nachweis:**

- `scripts/tests/ops-tcms.test.sh`: test_external_keys_change_only_with_an_explicit_setup. Vorher
  rot: Befehl endet mit Fehler; nachher grün.

### Z249: Neue Schwachstellen in `domutils` sperren den Security-Lauf

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Nach dem 21. Dezember erschienen sechs Meldungen zu `domutils` bis 4.0.2, zwei davon
hoch: Tief verschachteltes HTML kostet quadratische Zeit oder erschöpft den Stack. Das Paket kommt
über `mailparser` und `htmlparser2` in den Abruf eingehender Mails. Die betroffenen Funktionen ruft
dort niemand auf, der Dependency-Audit sperrt aber jeden Lauf und jedes Release.

**Änderung:** Ein Override hebt `domutils` auf 4.1.2. Eine korrigierte Fassung für die von
`htmlparser2` angefragte Linie 3 gibt es nicht. Die neuen Pakete haben keine Installations-Hooks,
einen Herkunftsnachweis und sind älter als sieben Tage.

**Nachweis:**

- `packages/mail/src/__tests__/nodemailer-compat.test.ts`: reads deeply nested HTML without
  exhausting the stack (GHSA-f3vc-4w2g-4762). Vorher rot:
  `RangeError: Maximum call stack size exceeded`; nachher grün.
- `packages/mail/src/__tests__/nodemailer-compat.test.ts`: converts a mail that only holds
  HTML into text with the pinned domutils. Vorher grün (sichert die Verträglichkeit); nachher
  grün.

**Rest:** Eine siebte Meldung (mittel) betraf `cron-parser` über `bullmq` 5. Sie ist seit dem 23. Dezember mit `bullmq` 6 behoben: [Bericht](../2026-12-23-bullmq-6.md).

### Z250: Posteingang zeigt nur die letzten 100 Nachrichten

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Seite las mit `take: 100` nur die neuesten Nachrichten, ohne Blättern und ohne Zahl
der offenen Anhänge.

**Änderung:** Der Posteingang blättert mit 50 Nachrichten je Seite und Gesamtzahl. Die Seite nennt,
wie viele Nachrichten einen noch nicht zugeordneten Anhang haben, und zeigt sie über `?anhang=offen`
allein.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page-db.test.tsx`: blättert bis zur
  ältesten Nachricht und nennt die Gesamtzahl. Vorher rot in meiner Gegenprobe mit den Seiten
  vor dem Paket: expected [ … ] to have a length of 50 but got 100; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page-db.test.tsx`: nennt Nachrichten mit
  offenem Anhang auf jeder Seite und zeigt sie auf Wunsch allein. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: der Verweis `?anhang=offen` fehlt; nachher grün.
- `apps/web/src/app/staff/(protected)/mailbox/__tests__/page-db.test.tsx`: meldet, wenn kein
  Anhang mehr auf eine Zuordnung wartet. Vorher rot in meiner Gegenprobe mit den Seiten vor
  dem Paket: expected [ 'Nachricht 101', … ] to deeply equal []; nachher grün.

Regeln: `MAIL-INBOX-001`.

### Z251: Rückmeldungen erreichen ältere Bescheide und Workflows nicht

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Bescheide, Workflows und Anfragen wurden mit je `take: 200` geladen; die Auswahl war
zudem nicht auf einen Mandanten eingegrenzt.

**Änderung:** Zuerst wird der Mandant über die Serversuche gewählt (neue Filter `reviewedNotice` und
`feedbackWorkflow`), danach lädt `loadInteractionSourcesAction` alle seine Bescheide oder Workflows
und Kontakte. Die Liste der Rückmeldungen blättert mit 50 je Seite, Antworten ohne Kanzleiprüfung
stehen zuerst. Die Auswahl nennt Steuerart, Zeitraum und Bescheiddatum im Klartext und beim Workflow
den Stand auf Deutsch; vorher stand dort „EST 2025“ und „(ACTIVE)“, ein Änderungsbescheid war vom
ersten nicht zu unterscheiden.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/interactions/__tests__/umfang-db.test.tsx`: zeigt eine alte
  Antwort ohne Kanzleiprüfung zuerst und blättert durch den Rest. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected … to contain 'Eine Antwort wartet auf die
  Kanzleipr…'; nachher grün.
- `apps/web/src/app/staff/(protected)/interactions/__tests__/umfang-db.test.tsx`: bietet zu workflow
  alle Vorgänge des gewählten Mandanten an. Vorher rot vor der Nachbesserung: expected 'Vorgang 201
  (ACTIVE)' to be 'Vorgang 201 (aktiv)'; danach auf „laufend“ festgelegt; nachher grün.
- `apps/web/src/app/staff/(protected)/interactions/__tests__/umfang-db.test.tsx`: bietet zu notice
  alle Vorgänge des gewählten Mandanten an. Vorher rot vor der Nachbesserung: expected 'EST Bescheid
  201' to be 'Einkommensteuer Bescheid 201 vom …'; nachher grün.
- `apps/web/src/app/staff/(protected)/interactions/__tests__/kontaktauswahl-db.test.tsx`: findet zu
  notice und workflow zugängliche Mandanten und lädt deren Vorgänge und aktive Kontakte. Vorher rot
  vor der Nachbesserung: expected { ok: true, choice: … } to deeply equal … (Bezeichnungen); nachher
  grün.

Regeln: `TAX-NOTICE-DECISION-001`, `CLIENT-FEEDBACK-001`.

### Z252: Gelöschter Ordner verliert verborgene Dokumente

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** `deleteFolderAction` hängte Dokumente mit einer Abfrage unter RLS um; für verborgene
griff danach der Fremdschlüssel `ON DELETE SET NULL`.

**Änderung:** Das Umhängen übernimmt der Trigger `document_folder_reparent_documents` (BEFORE
DELETE, SECURITY DEFINER, fester search_path), unabhängig von der Sichtbarkeit. Der Audit-Eintrag
nennt nur Ordner und Ziel, keine Anzahl. Dabei gefunden: Ein Ordner mit einem vernichteten GwG-Beleg
ließ sich gar nicht löschen; der Schutz erlaubt jetzt allein den Wechsel des Ordners.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/documents/__tests__/folder-hidden-documents-db.test.ts`: hängt
  ein verborgenes Dokument mit um und verrät es nicht: vertrauliche Subsumtion, Lohnunterlage,
  Mandatsübergabe, Mandatsübergabe mit ungültiger Quelle. Vorher rot in meiner Gegenprobe (alte
  Action, Trigger in der eigenen Datenbank abgeschaltet), alle vier: expected null to be '<uuid des
  Elternordners>'; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/__tests__/folder-hidden-documents-db.test.ts`:
  löscht auch einen Ordner mit einem vernichteten GwG-Beleg. Vorher vom ersten Durchgang rot
  belegt („Datenbankfehler.“); von mir nur grün gelaufen; nachher grün.
- `apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts`:
  gleichzeitiges Verschieben, Anlegen, Hochladen und Löschen. Vorher Regressionslauf, war vorher
  grün; nachher grün.
- `packages/db/src/__tests__/gwg-destruction.test.ts`: Vernichtungssuite samt Meldung „… ist bis auf
  Ablageordner und updated_at unveränderlich“. Vorher Regressionslauf nach der Migration, vorher
  nicht eigens rot gelaufen; nachher grün.

Regeln: `RISK-CONFIDENTIAL-ANALYSIS-001`, `GWG-RETENTION-DESTRUCTION-001`, `ACCESS-TENANT-RLS-001`.

**Festlegung:** Der Ablageordner gilt nicht als Teil des GwG-Vernichtungsnachweises. Das steht in
der Regel als ungeprüfter Entwurf und braucht die Durchsicht eines Berufsträgers.

### Z253: Portal kürzt vier Listen ohne Hinweis

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Vier Portalseiten lasen feste Mengen (`take` 20 bis 100), Offenes stand nicht vorn.

**Änderung:** Terminanfragen, hinterlegte Unterlagen, Rückmeldungen und Stammdaten-Änderungen
blättern im Mandantenportal, Offenes zuerst. Ein laufender Stammdaten-Antrag sperrt die Eingabe auch
dann, wenn 20 jüngere entschieden sind.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/__tests__/listen-umfang-db.test.tsx`: Termine: alte offene
  Anfrage zuerst, entschiedene über alle Seiten. Vorher rot in meiner Gegenprobe mit den
  Seiten vor dem Paket: expected [ 'Anliegen 031', … ] to deeply equal [ 'Anliegen 001', … ];
  nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/listen-umfang-db.test.tsx`: Hinterlegte
  Unterlagen: vollständige Zahlen, Abgeholtes geblättert. Vorher rot in meiner Gegenprobe mit
  den Seiten vor dem Paket: expected … to contain 'In Bearbeitung (101)'; nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/listen-umfang-db.test.tsx`: Rückmeldungen: offene
  Anfrage vor jüngeren beantworteten. Vorher rot in meiner Gegenprobe mit den Seiten vor dem
  Paket: expected … to contain 'Antwort verbindlich übermitteln'; nachher grün.
- `apps/web/src/app/portal/(protected)/__tests__/listen-umfang-db.test.tsx`: Stammdaten: laufender
  Antrag sperrt auch hinter 20 jüngeren, Verlauf geblättert. Vorher rot in meiner Gegenprobe
  mit den Seiten vor dem Paket: expected … to contain 'Änderung in Prüfung'; nachher grün.

Regeln: `APPT-CLIENT-VISIBILITY-001`, `TAX-MASTER-DATA-001`, `TAX-NOTICE-DECISION-001`,
`CLIENT-FEEDBACK-001`.

### Z254: Neun Übersichten der Kanzlei kürzen ohne Hinweis

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Neun Übersichten der Kanzlei lasen eine feste Menge und nannten sie nicht oder nannten
die geladene Zahl als Gesamtzahl.

**Änderung:** Abwesenheiten, DSGVO-Anfragen, Stammdaten-Änderungen, Einwilligungen, Sanktions- und
PEP-Prüfläufe, Gebührenkalkulationen, Telefonzettel, Vollmachten und Wissensdatenbank samt Suche
blättern mit Gesamtzahl. Offenes steht zuerst; Zähler kommen aus dem Bestand. Alle offenen
Urlaubsanträge stehen zur Entscheidung. Die Vertretungssicht nannte ab der neunten offenen
Anforderung nur „+ N weitere“; diese stehen jetzt aufklappbar darunter.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Abwesenheiten: alle
  offenen Anträge, exakte Vertretungszahl, eigene Listen geblättert. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected … to contain '32 Urlaubsanträge zur
  Entscheidung'; vor der Nachbesserung rot: expected [ 'Beleg 001', … ] to have a length of 201 but
  got 8; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: DSGVO-Anfragen: über
  alle Seiten. Vorher rot in meiner Gegenprobe mit den Seiten vor dem Paket: expected … to contain
  '1–50 von 201'; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Stammdaten-Änderungen:
  alter offener Antrag vor 50 jüngeren entschiedenen. Vorher rot in meiner Gegenprobe mit den
  Seiten vor dem Paket: expected 50 to be 150; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Einwilligungen:
  Historie vollständig, aktueller Stand auf jeder Seite. Vorher rot in meiner Gegenprobe mit
  den Seiten vor dem Paket: expected … to contain '1–25 von 26'; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Screening: jeder
  unveränderliche Prüflauf erreichbar. Vorher rot in meiner Gegenprobe mit den Seiten vor dem
  Paket: expected … to contain 'Unveränderliche Prüfläufe (51)'; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Gebührenkalkulationen:
  auch die älteste erreichbar und kopierbar. Vorher rot in meiner Gegenprobe mit den Seiten
  vor dem Paket: expected 50 to be 150; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Telefonzettel: Zahlen
  aus dem Bestand, ältere Zettel erreichbar. Vorher rot in meiner Gegenprobe mit den Seiten
  vor dem Paket: expected … to contain '120 offen'; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Vollmachten: Übersicht
  über alle Seiten, je Mandat vollständig. Vorher rot in meiner Gegenprobe mit den Seiten vor
  dem Paket: expected … to contain '1–50 von 201'; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Wissensdatenbank:
  Artikel und Suchtreffer mit Gesamtzahl. Vorher rot in meiner Gegenprobe mit den Seiten vor
  dem Paket: expected 50 to be 100; nachher grün.

Regeln: `ABSENCE-CALENDAR-001`, `DSGVO-REQUEST-DEADLINE-001`, `DSGVO-CONSENT-SNAPSHOT-001`,
`GWG-SCREENING-001`, `STBVV-CALCULATION-001`, `REMINDER-TICKET-001`, `POA-LIFECYCLE-001`,
`TAX-MASTER-DATA-001`, `KNOWLEDGE-CONTEXT-001`.

### Z255: Mandantenakte kürzt offene Vorgänge

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Mandantenakte lud Offenes und Erledigtes gemeinsam mit einer Grenze; Pendelordner,
Terminanfragen und GwG-Einladungen hatten eine Grenze ohne Hinweis.

**Änderung:** Offene Wiedervorlagen, Telefonzettel, Terminanfragen, Pendelordner und Anlieferungen
sind vollständig. Dazu kommen die 50 zuletzt erledigten Wiedervorlagen und 20 Telefonzettel mit
Hinweis und Verweis; Termine und Steuertermine verlinken weitere. Auf der GwG-Seite stehen alle
Einladungen und Prüfungen. Der Verweis zu weiteren Telefonzetteln führte in die Liste aller
Mandanten ohne Filter; jetzt zeigt die Telefonzettel-Seite über `?clientId=` nur die Zettel dieses
Mandanten, mit Zugriffsprüfung. Akte, Schnellerfassung und Ticket verlinken dorthin.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`:
  Pendelordner und Anlieferungen vollständig: Es gibt keine zweite Liste. Vorher rot in
  meiner Gegenprobe mit den Seiten vor dem Paket: expected [ … ] to have a length of 51 but got 50;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`: jede
  offene Wiedervorlage, auch beim Nachladen; Erledigtes als Auswahl. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected … to contain 'Wiedervorlagen (51)'; nachher
  grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`: jeder
  offene Telefonzettel; Erledigtes als Auswahl mit Verweis. Vorher rot vor der Nachbesserung:
  expected … to contain 'href="/staff/phone-notes?clientId=…'; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`: jede
  offene Terminanfrage; weitere Termine mit Verweis. Vorher rot in meiner Gegenprobe mit den
  Seiten vor dem Paket: expected [ … ] to have a length of 11 but got 10; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`: GwG:
  aktive Einladung auch hinter zehn jüngeren, Prüfverlauf vollständig. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected [ … ] to have a length of 11 but got 10; nachher
  grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Telefonzettel: Zahlen
  aus dem Bestand, ältere Zettel erreichbar (Filter nach Mandant, gesperrter Mandant 404). Vorher
  rot vor der Nachbesserung: expected … to contain 'Zweitmandat Beispiel'; nachher grün.

Regeln: `REMINDER-TICKET-001`, `GWG-SELF-ONBOARDING-001`, `APPT-CLIENT-VISIBILITY-001`,
`ACCESS-CLIENT-MODE-001`.

### Z256: Workflow-Archiv zeigt nur 20 Vorgänge

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Das Workflow-Archiv eines Mandanten zeigte nur die 20 jüngsten abgeschlossenen Vorgänge
und nannte 20 als Zahl.

**Änderung:** Das Archiv nennt die volle Zahl und blättert mit 20 je Seite, auch auf der
Aufgabenansicht einer Subsumtion. Es klappte beim Zurückblättern auf die erste Seite zu; die Adresse
`?archiv=1&page=…` hält es jetzt offen.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`: Workflows:
  Archiv mit voller Zahl, seitenweise (folgt „Weiter“ und „Zurück“). Vorher rot in meiner Gegenprobe
  mit den Seiten vor dem Paket: expected … to contain '26 abgeschlossene'; vor der Nachbesserung
  rot: expected … to match /<details[^>]* open/; nachher grün.

Regeln: `WORKFLOW-LIFECYCLE-001`.

### Z257: Ticketverlauf, Subsumtion und Dokumentauswahl sind begrenzt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Folgetickets, Subsumtionen samt Aufträgen und Ergebnissen sowie Dokumentauswahlen
hatten feste Grenzen von 20 bis 200 ohne Hinweis oder Suche.

**Änderung:** Die Grenzen in `server/risk/queries.ts`, im Ticketverlauf und in der Dokumentauswahl
des Tax-CMS-Nachweises sind entfallen; die Abfragen bleiben je Mandant oder Ticket begrenzt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`:
  Ticketverlauf: jedes Folgeticket. Vorher rot in meiner Gegenprobe mit den Seiten vor dem Paket:
  expected [ … ] to have a length of 21 but got 20; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`:
  Subsumtion: alle Analysen, Quelldokumente, Aufträge und Ergebnisse. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected [ … ] to have a length of 101 but got 100;
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx`:
  Dokumentauswahl für Subsumtion und Durchführungsnachweis: jedes wählbare Dokument. Vorher
  rot in meiner Gegenprobe mit den Seiten vor dem Paket: expected [ … ] to have a length of 201 but
  got 100; nachher grün.

Regeln: `REMINDER-TICKET-001`, `RISK-CONFIDENTIAL-ANALYSIS-001`, `TCMS-NACHWEIS-001`.

### Z258: Kalender und Dashboard kürzen ohne Hinweis

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Kalender und Dashboard kürzten ihre Listen ohne Hinweis; für Notizen, Lesezeichen und
ungeprüfte Bescheide gibt es keine andere Übersicht.

**Änderung:** Der Kalender zeigt jede Entscheidung und Terminmail des Zeitraums. GwG-Ablauf,
ungeprüfte Bescheide, Notizen und Lesezeichen sind im Dashboard vollständig. Die übrigen Listen
zeigen 20 Einträge und verlinken bei weiteren die vollständige Übersicht.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Kalender: jede
  Entscheidung und jede Terminmail der letzten Tage. Vorher rot in meiner Gegenprobe mit den
  Seiten vor dem Paket: expected [ … ] to have a length of 21 but got 20; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: persönliche Notizen
  und Lesezeichen vollständig: Nur das Widget zeigt sie. Vorher rot in meiner Gegenprobe mit
  den Seiten vor dem Paket: expected [ … ] to have a length of 51 but got 50; nachher grün.
- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: ungeprüfte Bescheide
  vollständig; Auswahlen nennen den Weg zum Rest. Vorher rot in meiner Gegenprobe mit den
  Seiten vor dem Paket: expected [ … ] to have a length of 21 but got 20; nachher grün.

Regeln: `APPT-CLIENT-VISIBILITY-001`, `ACCESS-CLIENT-MODE-001`.

### Z259: Struktur-, VDB- und Übergabeverlauf sind begrenzt

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Struktur-, VDB- und Übergabeseite sowie der GwG-Strukturverlauf lasen je 20 bis 100
Einträge ohne Hinweis.

**Änderung:** Alle abgelegten Strukturfassungen, Übergabevorgänge und Übernahmen in die GwG-Prüfung
sind sichtbar. Die VDB-Seite blättert durch die Vollmachten (20 je Seite), zeigt je Vollmacht den
ganzen Verlauf und bietet alle sauberen Fassungen als Nachweis an.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Mandatsorganisation:
  Vollmachten der VDB-Seite geblättert, alle Nachweise und Fassungen. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected … to contain '1–20 von 201'; nachher grün.

Regeln: `VDB-PREPARATION-001`, `MANDATE-STRUCTURE-001`, `CLIENT-OFFBOARDING-001`.

**Rest:** Die Auswahl der VDB-Nachweise enthält jede saubere Fassung und wird bei mehreren tausend
Dokumenten sehr lang; eine Suche wäre besser.

### Z260: Workflow-Abhängigkeiten berücksichtigen nur 1.000 Schritte

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** `loadDependenciesTx` lud nur die 1.000 neuesten Workflow-Schritte und Verbindungen
allein zwischen ihnen; ältere Verbindungen fehlten oder galten als nicht einsehbar.

**Änderung:** Alle Verbindungen, deren abhängigen Schritt die Person sieht, werden geladen und aus
sämtlichen Vorgängern bewertet. Die beiden Auswahlfelder bieten die 1.000 neuesten Schritte an und
sagen das; ältere findet eine Suche nach Mandant, Vorgang, Schritt oder Veranlagungsjahr. Auch der
Abschnitt „Veranlagungsjahre bestätigen“ sagt jetzt, dass er nur die Vorgänge der neuesten Schritte
aufführt und die Suche ältere zeigt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Abhängigkeiten:
  Bereitschaft vollständig, ältere Schritte über die Suche wählbar. Vorher rot in meiner
  Gegenprobe mit den Seiten vor dem Paket: expected … to contain 'Wartet auf Vorleistungen'; vor der
  Nachbesserung rot: expected … to contain 'Ältere erscheinen nach einer Suche'; nachher grün.

Regeln: `WORKFLOW-DEPENDENCY-001`, `ACCESS-CLIENT-MODE-001`.

### Z261: Quantenlos zeigt nur zehn Ziehungen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** `listLosZiehungen` lud nur die zehn neuesten Ziehungen. Treffer einer Audit-Ziehung und
„Nachweis prüfen“ gibt es nur auf dieser Seite; ab der elften Ziehung waren sie nicht mehr zu
erreichen.

**Änderung:** Die Quantenlos-Seite blättert durch alle Ziehungen, zehn je Seite mit Gesamtzahl.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx`: Quantenlos: jede
  Ziehung samt Nachschau und Nachweisprüfung erreichbar. Vorher rot: expected … to contain
  '1–10 von 11'; nachher grün.
- `apps/web/src/server/risk/__tests__/los.test.ts`: listLosZiehungen: Zählung und Bereich. Vorher
  bestehende Suite, an die geblätterte Rückgabe angepasst; nachher grün.

Regeln: `TCMS-SAMPLE-PROOF-001`.

### Z262: Tax-CMS-Audit bietet nur 2.000 Mandanten an

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Das Tax-CMS-Audit bot nur die ersten 2.000 Mandanten zur Auswahl an und kannte die
Namen der übrigen nicht, ohne Hinweis.

**Änderung:** Der Filter sucht den Mandanten jetzt auf dem Server. Namen werden nur für den Filter
und die gezeigten Einträge gelesen; ein nicht mehr vorhandener Mandant erscheint als „Unbekannter
Mandant“.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/tcms/__tests__/audit.test.tsx`: sucht im ganzen Bestand
  und liest nur die Namen der gezeigten Einträge. Vorher rot: expected 'SELECT' to be
  'INPUT'; nachher grün.
- `apps/web/src/app/staff/(protected)/tcms/__tests__/audit.test.tsx`: behält den gewählten
  Mandanten auch ohne Eintrag auf der Seite. Vorher rot: expected 'a1000000-…' to be
  'Kleinwerk Manufaktur GmbH'; nachher grün.
- `apps/web/src/components/__tests__/filter-form.test.tsx`: benutzen FilterForm und nennen jede
  Vorgabe. Vorher Regressionslauf; durch meine Änderung kurz rot, dann behoben; nachher grün.

Regeln: `TCMS-DIENST-001`.

### Z263: Portal nennt weitere Tax-CMS-Meldungen nicht

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Die Tax-CMS-Übersicht im Mandantenportal zeigte nur sechs Meldungen und sagte das
nicht. Auch die Seite „Ereignis melden“ ließ offen, dass der Dienst höchstens 20 liefert.

**Änderung:** Bei mehr als sechs Meldungen steht „Die 6 neuesten“ mit dem Verweis „Weitere
Meldungen“. Ab 20 Meldungen sagt „Ereignis melden“, dass ältere fehlen und die Kanzlei Auskunft
gibt; die Zahl neben der Überschrift entfällt dann. Eine Gesamtzahl nennt der Dienst nicht.

**Nachweis:**

- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal.test.tsx`: nennt eine Auswahl der
  Meldungen als solche, aber keine Gesamtzahl. Vorher rot: expected { zeilen: 6, hinweis:
  undefined, … } to deeply equal …; nachher grün.
- `apps/web/src/app/portal/(protected)/tcms/__tests__/portal-seiten.test.tsx`: sagt ab 20
  Meldungen, dass ältere hier fehlen. Vorher rot: expected false to be true; nachher grün.

Regeln: `TCMS-DIENST-001`.

**Rest:** Weiterblättern und Gesamtzahl müssen im Tax-CMS-Dienst entstehen.

### Z264: Tax-CMS eines Mandanten kürzt vier Listen

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Im Tax-CMS eines Mandanten waren vier Listen fest gekürzt: Durchführungen auf 200 mit
dem Rat, den Filter einzugrenzen, der dafür nicht reicht; die Quelle einer Feststellung auf 40 und
der Freigabeverlauf auf 8 ohne Hinweis; „N weitere“ im Cockpit ohne Verweis.

**Änderung:** Die Durchführungen blättern mit 50 je Seite, die Filter bleiben erhalten. Als Quelle
einer Feststellung ist jede passende Durchführung wählbar. Ältere Freigabeschritte lassen sich
aufklappen. „N weitere“ im Cockpit öffnet den neuen Filter „Fällig in 14 Tagen“ mit genau der
Auswahl der Karte, die Gegenzeichnungen führen zu ihrer Liste.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx`:
  blättert bis zur ältesten Durchführung und behält dabei die Filter. Vorher rot: expected
  [ … ] to have a length of 201 but got 200; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx`:
  Erfassen: jede Durchführung mit Handlungsbedarf ist als Quelle wählbar. Vorher rot:
  expected [ … ] to have a length of 42 but got 41; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/__tests__/seite.test.tsx`:
  Freigabeverlauf: ältere Schritte bleiben hinter „Ältere Schritte“ erreichbar. Vorher rot:
  expected … to contain '„Rückgabegrund 1“'; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/seiten.test.tsx`: Fällige
  Kontrollen: gekürzte Karte führt zu den Durchführungen. Vorher rot: Unable to find an
  accessible element with the role "link" and name "2 weitere"; nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/seiten.test.tsx`: Fällige
  Kontrollen: das Ziel zeigt jede abgeschnittene Zeile und dieselbe Zahl. Vorher rot:
  expected [ …(9) ] to deeply equal [ …(11) ] (mit dem Verweis auf die offenen Durchführungen);
  nachher grün.
- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx`:
  nennt am Filter der fälligen Durchführungen dessen Zeitraum. Vorher rot: expected 'Fällig
  (11)' to be 'Fällig in 14 Tagen (11)'; nachher grün.

Regeln: `TCMS-DIENST-001`.

### Z265: ZIP-Download lässt Dokumente still weg

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der ZIP-Sammeldownload schnitt die Auswahl still auf 500 Dokumente und 200 Ordner ab;
das Archiv war dann unvollständig, ohne dass es jemand erfuhr.

**Änderung:** Jede gewählte Datei und jeder gewählte Ordner kommt in das Archiv. Umfang und Größe
begrenzen weiterhin die vorhandenen Prüfungen, die mit einer Meldung ablehnen.

**Nachweis:**

- `apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts`: nimmt jeden
  gewählten Ordner auf, auch über 200. Vorher rot: expected [ … ] to have a length of 201 but
  got 200; nachher grün.

Regeln: `DOC-VERSION-IMMUTABILITY-001`.

### Z266: Cockpit nennt keine wartenden Gegenzeichnungen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Das Cockpit nahm die Zahl der wartenden Gegenzeichnungen aus der Zählung zum
Wirksamkeitszeitraum. Ohne laufenden Zeitraum oder bei früheren Fälligkeiten stand dort 0, obwohl
die Karte darunter solche Durchführungen zeigte.

**Änderung:** Das Cockpit zählt die Durchführungen, zu denen der Verweis führt.

**Nachweis:**

- `apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/seiten.test.tsx`: Fällige
  Kontrollen: das Ziel zeigt jede abgeschnittene Zeile und dieselbe Zahl. Vorher rot:
  expected '0 Durchführungen warten auf Gegenzeic…' to be '1 Durchführung wartet auf Gegenzeichn…';
  nachher grün.

Regeln: `TCMS-DIENST-001`.

### Z267: Nach einem Restore geht wartender Versand doppelt hinaus

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Der Restore spielte Warteschlangen (mail_outbox, tax_deadline, n8n_delivery,
n8n_outbox, workflow_n8n_dispatch) unverändert ein. Worker und Nachläufe hielten Aufträge, die kurz
nach der Sicherung hinausgegangen waren, für offen und versandten sie erneut.

**Änderung:** Der Restore hält wartenden Versand nach dem Einspielen an und meldet die Anzahl:
Mandanten-Mails und Mails zu automatischen Anforderungen stehen auf Versand unklar mit Hinweis an
die Kanzlei, n8n-Zustellungen auf fehlgeschlagen, n8n-Ereignisse ohne Zustellung auf nicht
zugeordnet. Erneut gesendet wird nur nach bewusster Freigabe. Ohne Sicht auf alle Kanzleien bricht
der Schritt ab.

**Nachweis:**

- `scripts/ci/restore-altstand.sh`: ganzer Restore eines alten Dumps im Linux-Container: wartender
  Versand steht danach still, die Quelldatenbank bleibt unverändert. Vorher rot (eigene Gegenprobe
  im Linux-Container ohne holdOutgoing): E-Mails: 1601 QUEUED, 1602 RETRY_PENDING, erwartet 1601
  UNKNOWN, 1602 UNKNOWN; nachher grün.
- `apps/web/src/server/backup/__tests__/restore-outgoing-db.test.ts`: sechs Fälle: Mails, Mitteilung
  des Tax-CMS, automatische Anforderung, n8n-Zustellungen und Ereignisse, RLS-Verbindung, Ausgabe.
  Vorher rot: 5 failed, 1 passed (expected { mails: +0 … } to deeply equal { mails: 2 … }); nachher
  grün.
- `apps/web/src/server/backup/__tests__/restore-integrity.test.ts`: hält wartenden Versand nach
  Einspielung und Rechteprüfung an und meldet ihn. Vorher rot: expected "vi.fn()" to be
  called once, but got 0 times; nachher grün.
- Eigene Bedienprobe außerhalb des Repositorys (`processMailOutbox`,
  `processTaxDeadlineNotifications`, `n8n-outbox-reconcile`, `runWorkflowN8nDispatch` gegen
  PostgreSQL): die echten Zustelljobs auf einem Stand mit wartendem Versand: nach dem Anhalten
  senden sie in zwei Läufen nichts. Vorher ohne Anhalten: 2 Mails, 1 Mail zur automatischen
  Anforderung, mindestens 3 n8n-Übergaben; nachher grün.

Regeln: `MAIL-OUTBOX-001`, `TAX-DEADLINE-AUTOREQUEST-001`, `WORKFLOW-LIFECYCLE-001`.

**Festlegung:** Anhalten statt verwerfen: Die Kanzlei entscheidet je Fall. Bereits begonnene
Versuche (SENDING) bleiben dem Worker, der sie nach 30 Minuten als unklar meldet.

**Rest:** Nicht abgedeckt: pg_restore von Hand; nach der Sicherung entstandene automatische
Anforderungen legt TaxTronik neu an und benachrichtigt erneut; das Tax-CMS übergibt Mitteilungen aus
seiner eigenen Sicherung erneut. n8n setzt wartende Ausführungen aus seinem eigenen Dump beim Start
fort. Alle vier Punkte stehen in disaster-recovery.md.

### Z268: Nachläufe erreichen ältere Aufträge nicht

Behoben, in der Gegenprüfung nachgebessert.

**Ursache:** Der n8n-Nachlauf las höchstens 500 Zustellungen und 500 Alt-Ereignisse ohne Reihenfolge
und sortierte erst danach die bereits wartenden aus. Standen 500 wartende vorn, erreichte er
verlorene nie. Die n8n-Übersicht zählte nicht zugeordnete Ereignisse aus derselben begrenzten Liste.
Dasselbe Muster bestand in zwei weiteren Nachläufen: Die Nachführung der Tax-CMS-Mitteilungen las je
Lauf die 50 ältesten offenen Zeilen, auch wenn sie dauerhaft nicht meldbar waren. Die Eskalation
hängender Mailversuche las in jedem Stapel dieselben 25, wenn ihr Statuswechsel scheiterte, und ein
voller Stapel löste keinen weiteren aus.

**Änderung:** Der Nachlauf liest alle offenen Zustellungen und Alt-Ereignisse (nur Kennungen),
älteste zuerst, und reiht jede verlorene wieder ein. Die Übersicht zählt nicht zugeordnete
Ereignisse vollständig in der Datenbank und zeigt die jüngsten 20. Die Nachführung der
Tax-CMS-Mitteilungen nimmt die am längsten nicht geprüften Zeilen zuerst und vermerkt jede gelesene
als geprüft; so kommen alle reihum dran. Hängende Mailversuche, deren Eskalation scheitert, lässt
der nächste Stapel desselben Laufs aus, und ein voller Stapel hängender Versuche zieht den nächsten
nach.

**Nachweis:**

- `apps/worker/src/jobs/__tests__/n8n-deliver-db.test.ts`: der Nachlauf erreicht jede verlorene
  Zustellung hinter mehr als 500 wartenden. Vorher rot: expected [ …(511) ] to deeply equal [
  …(1002) ]; eigene Gegenprobe mit take: 500 ebenfalls rot; nachher grün.
- `apps/web/src/server/n8n/__tests__/status-db.test.ts`: zählt nicht zugeordnete Ereignisse
  vollständig und zeigt die jüngsten 20. Vorher rot: expected 500 to be 540; eigene Gegenprobe
  (Zählung aus der begrenzten Liste): expected 20 to be 540; nachher grün.
- `apps/worker/src/jobs/__tests__/n8n-deliver.test.ts`: 42 Fälle, an die neue Abfrage angepasst.
  Vorher entfällt: Attrappen angepasst, den Fehler belegt die DB-Suite; nachher grün.
- `apps/web/src/server/n8n/__tests__/status.test.ts`: an groupBy angepasst. Vorher entfällt:
  Attrappen angepasst, den Fehler belegt die DB-Suite; nachher grün.
- `apps/worker/src/jobs/__tests__/tcms-nachrichten-db.test.ts`: erreicht hinter mehr als einem
  vollen Limit nicht meldbarer Zeilen jede jüngere Meldung. Vorher rot: zweiter Lauf meldet
  nichts, expected { gemeldet: 0 … } to match object { gemeldet: 1, fehler: 49 }; nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-isolation-db.test.ts`: eskaliert hinter einem
  ganzen Batch nicht eskalierbarer Versuche die übrigen. Vorher rot: expected [] to deeply
  equal [ …(2) ] (gescheiterte Eskalationen wurden nicht vermerkt); nachher grün.
- `apps/worker/src/jobs/__tests__/mail-outbox-deliver.test.ts`: eskaliert hinter einem vollen
  Batch hängender Versuche die übrigen im selben Lauf. Vorher rot: Lauf endete nach dem
  ersten Batch, expected … to match object { escalated: 28 }; nachher grün.

Regeln: `MAIL-OUTBOX-001`.

**Festlegung:** Keine Obergrenze im Nachlauf: Gelesen werden nur Kennungen offener Zeilen; jede
Grenze vor dem Abgleich mit der Queue brächte den Fehler zurück.

**Rest:** Der Abruf offener Mitteilungen beim Tax-CMS liefert immer die 50 ältesten. Sind alle
zurückgestellt (Empfänger nicht erreichbar), warten jüngere bis zu sieben Tage. Der Vertrag kennt
nur limit, kein Weiterblättern; das ist in tcms-betrieb.md und in der Regel beschrieben und nur im
Tax-CMS lösbar.

### Z269: Sichtung einer Rückmeldung überschreibt den Anforderungsstatus

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Die Sichtung einer Rückmeldung setzte die Anforderung ohne Blick auf ihren aktuellen
Stand auf geschlossen. Zurückgezogene oder bereits geschlossene Anforderungen verloren Status,
Person und Zeitpunkt. Der Sammelabschluss prüfte den Stand vor der Sperre und überschrieb einen
zeitgleichen Einzelabschluss.

**Änderung:** Sichtung und Sammelabschluss schließen über eine gemeinsame Funktion, die die
Anforderung sperrt und nur offene, laufende oder beantwortete schließt. Die Sichtung protokolliert
den Abschluss selbst und erledigt den Hinweis zur Antwort. Eine zweite Sichtung derselben Antwort
wird mit einer Meldung abgewiesen.

**Nachweis:**

- `apps/web/src/server/requests/__tests__/close-db.test.ts`: sechs Fälle, darunter zurückgezogene
  Anforderung, erste Sichtung bleibt, zeitgleiche Antwort und zeitgleicher Einzelabschluss. Vorher
  rot: 6 failed (u. a. expected { status: 'CLOSED' … } to deeply equal { status: 'CANCELLED' … });
  vier eigene Gegenproben einzeln rot: ohne gemeinsame Abschlussfunktion 3 Fälle, ohne Sperre der
  Rückmeldung 1, ohne Sperre der Anforderung 1 (affected: 2 statt 1), ohne Prüfung der ersten
  Sichtung 1; nachher grün.
- `apps/web/src/app/staff/(protected)/requests/__tests__/bulk-actions.test.ts`: Attrappe um die
  Sperrabfrage ergänzt. Vorher entfällt: Attrappe angepasst, den Fehler belegt die DB-Suite; nachher
  grün.

Regeln: `REQ-LIFECYCLE-001`, `CLIENT-FEEDBACK-001`, `TAX-NOTICE-DECISION-001`.

**Festlegung:** Die Sichtung löst wie bisher kein n8n-Ereignis request.closed aus.

### Z270: Migration sperrt den Eingangskorb zu lange

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Migration 20261222108000 prüfte jeden Bestandstext mit einem Ausdruck, der je Zeichen
einen Treffer bildet, und das nach dem ALTER TABLE. inbound_message war dabei bis zum COMMIT auch
für Leser gesperrt.

**Änderung:** Die Migration ermittelt gekürzte Texte vor dem ALTER TABLE und schließt kurze Texte
über die Bytelänge aus. Gekennzeichnet werden dieselben Zeilen. release.md, Abschnitt 4, nennt die
Regel für künftige Migrationen.

**Nachweis:**

- Messung außerhalb des Repositorys (eigene Datenbank, 200.000 Nachrichten, im Mittel 5.157 Zeichen,
  4.005 gekürzt): längste Wartezeit eines parallelen Lesers und Schreibers während der Migration.
  Vorher rot: 148,7 s Wartezeit bei 148,8 s Laufzeit; nachher 0,05 s Wartezeit bei 0,85 s Laufzeit;
  dieselben 4.005 Zeilen (Prüfsumme gleich).
- Vergleich beider Bedingungen (PostgreSQL): 14 Grenzfälle mit 19.999 bis 20.001 Einheiten,
  Umlauten, Euro-Zeichen, Emoji und leerem Text: gleiches Ergebnis. Vorher entfällt: Vergleich alter
  und neuer Bedingung; nachher grün.
- `packages/db/scripts/migrate-deploy.mjs`: alle neuen Migrationen auf basis_leer, Ledger und
  db:sql:check. Vorher entfällt: Ablaufprüfung; nachher grün (345 Migrationen).
- Messung außerhalb des Repositorys (alle 41 neuen Migrationen auf dem großen Bestand): Laufzeit und
  Sperren je Migration. Vorher 20261222108000 allein 148,8 s; nachher alle zusammen 7,4 s mit
  Startzeiten; längste 108000 mit 0,70 s, davon Sperre unter 0,1 s; danach 119001 0,35 s, 102003
  0,23 s, 110000 0,18 s.

Regeln: `MAIL-INBOX-001`.

**Festlegung:** Die Indizes in 102003 und 110000 bleiben ohne CONCURRENTLY: Sie sperren unter 0,3 s.

**Rest:** Der Prüfserver läuft mit fsync=off; auf langsamen Datenträgern dauern die Migrationen
länger. Ältere Worker kennzeichnen Nachrichten, die sie zwischen Migration und Neustart abrufen, wie
bisher nicht als gekürzt.

### Z271: `restore --list` verschweigt ältere Sicherungen

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** `restore --list` nannte die Zahl aller Sicherungen, gab aber nur die 50 neuesten aus.
Größen standen dort, beim Laden und in `verify:chain` mit Dezimalpunkt.

**Änderung:** Die Liste gibt jede Sicherung aus. Größen stehen in deutscher Schreibweise.

**Nachweis:**

- `apps/web/src/server/backup/__tests__/restore-integrity.test.ts`: nennt jedes Backup mit
  Größe in deutscher Schreibweise, neueste zuerst. Vorher rot: drei der 53 Sicherungen fehlen
  (Gegenprobe); nachher grün.
- `packages/evidence/src/__tests__/cli-verify-db.test.ts`: bestätigt lückenlos anschließende
  Segmente. Vorher rot: Größe mit Dezimalpunkt (Gegenprobe); nachher grün.

Regeln: `BACKUP-DRILL-INTEGRITY-001`, `AUDIT-ARCHIVE-001`.

### Z272: Vier Testsuiten aktualisieren die Statistik nicht

Behoben, Gegenprüfung ohne Mangel.

**Ursache:** Vier Testsuiten zu Leseaufwand und Suche riefen `ANALYZE` als `taxtronik_owner` auf.
Dieser Rolle fehlt das Recht; PostgreSQL warnt nur und überspringt die Tabelle. Das Ergebnis hing
davon ab, wann Autovacuum zuletzt lief. Im ganzen `db`-Job auf einer Datenbank fielen dadurch zwei
Fälle aus.

**Änderung:** Eine gemeinsame Hilfe führt `ANALYZE` über die Admin-Verbindung der Suiten aus und
bricht ohne Recht ab. Die Rolle der Anwendung bekommt kein zusätzliches Recht.

**Nachweis:**

- `apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts`: ganze Datei auf
  einer Datenbank mit vier schon analysierten Hinweisen. Vorher rot: 2 failed, 6 passed (gelesene
  Zeilen 7610 statt höchstens 20); nachher grün.

Regeln: `ACCESS-NOTIFICATION-RECIPIENT-001`.
