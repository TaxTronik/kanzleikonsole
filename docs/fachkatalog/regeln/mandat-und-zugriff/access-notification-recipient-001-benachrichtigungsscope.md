---
id: ACCESS-NOTIFICATION-RECIPIENT-001
title: Mandantenbezogene Mitarbeiterbenachrichtigungen nach aktuellem Zugriff filtern
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Die Notification-Scope-Migration bindet bekannte Fachressourcen fail-closed
    an einen Mandanten und erzwingt bei Staff-Lesen/-Mutieren den aktuellen
    Empfänger- und Clientzugriff. Portal-Kontakte erzeugen klassifizierte
    Staff-Ereignisse über enge write-only DB-Pfade, ohne
    SELECT-Freigabe auf interne Hinweise. Hinweise von Person zu Person und das
    Schließen fremder Hinweise laufen ebenfalls über enge DB-Funktionen, die
    Zugriff von auslösender und empfangender Person prüfen und nichts
    zurückgeben. Reminder revalidieren Empfänger vor
    dem Insert; ein vollständiges Inventar aller Producer sowie Mail- und
    n8n-Austritte bleibt als Härtungsnachweis offen. Prüferkonten der
    fibu-Anbindung (Kontoart FIBU_AUDITOR) sind seit F6 nie Empfänger: Der
    gemeinsame Clientfilter, die Empfänger interner Wiedervorlagen, der
    persönliche Benachrichtigungsmodus und die Hinweise zu gescheiterten
    Login-Links schließen sie aus (NUR_PERSONAL). Seit E3 geht zu einer neuen
    Rückfrage der Mandantin in taxone eine E-Mail an die Betreuung, mit
    denselben Filtern bei der Auswahl und vor jedem Versand. Kann niemand
    aus der Betreuung antworten, geht sie auch an ADMIN/PARTNER.
sources:
  - kind: product_documentation
    citation: Fachkatalog-Inventur, Notification-Empfänger und Zugriffshärtung
    path: docs/fachkatalog/SCOPE.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Feature-Katalog, Empfängerfilter nach OPEN/RESTRICTED und Vertraulichkeit
    path: FEATURES.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 57 Abs. 1 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__57.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 203 StGB
    url: https://www.gesetze-im-internet.de/stgb/__203.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: Art. 5 Abs. 1 Buchst. c und f, Art. 25 und 32 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/server/risk/research.ts
  - packages/db/prisma/migrations/20261120120200_risk_research_notification_scope/migration.sql
  - packages/db/prisma/sql/functions/app.risk_research_notification_visible(uuid,text,uuid).sql
  - packages/db/prisma/sql/policies/notification.notification_risk_research_scope.sql
  - apps/worker/src/jobs/poa-expiry-check.ts
  - packages/db/src/staff-client-access.ts
  - packages/db/src/notification.ts
  - apps/web/src/server/notifications/service.ts
  - apps/web/src/server/notifications/latest.ts
  - apps/web/src/server/notifications/unread-summary.ts
  - apps/web/src/server/notifications/actions.ts
  - apps/web/src/server/notifications/mark-read.ts
  - apps/web/src/app/staff/(protected)/notifications/page.tsx
  - apps/worker/src/jobs/reminders-daily.ts
  - packages/db/prisma/migrations/20260823202000_notification_client_scope/migration.sql
  - packages/db/prisma/migrations/20260824030000_notification_client_contact_insert/migration.sql
  - packages/db/prisma/migrations/20260830234000_restore_portal_notification_write_only/migration.sql
  - packages/db/prisma/migrations/20260831270000_workflow_dependency_period/migration.sql
  - packages/db/prisma/migrations/20260901002000_portal_inbox_notifications/migration.sql
  - packages/db/prisma/migrations/20260901004000_portal_inbox_scope_forward/migration.sql
  - packages/db/prisma/migrations/20260901007000_portal_inbox_assignee_refresh/migration.sql
  - packages/db/prisma/migrations/20261222102000_notification_trigger_uuid_lookup/migration.sql
  - packages/db/prisma/migrations/20261222102001_staff_notification_write_path/migration.sql
  - packages/db/prisma/migrations/20261222102002_poa_signed_portal_notification/migration.sql
  - packages/db/prisma/migrations/20261222102003_notification_read_path/migration.sql
  - packages/db/prisma/migrations/20261222114001_form_submission_portal_notification/migration.sql
  - packages/db/prisma/migrations/20261222114003_poa_signed_recipient_fallback/migration.sql
  - packages/db/prisma/migrations/20261231220200_vollmacht_unterschrift_im_portal/migration.sql
  - packages/db/prisma/migrations/20261222127000_notification_read_per_person/migration.sql
  - packages/db/prisma/migrations/20261228120000_workflow_vorleistung_benennen/migration.sql
  - packages/db/prisma/migrations/20261228180000_pruefkonten_und_suchpfad/migration.sql
  - packages/db/prisma/migrations/20261228180200_policies_je_anweisung/migration.sql
  - apps/web/src/server/inbox/client-notification.ts
  - packages/mail/src/dispatch.ts
  - packages/mail/src/markdown.ts
  - apps/worker/src/notification-recipients.ts
  - packages/db/src/client-notification-recipients.ts
  - apps/web/src/server/notifications/client-recipients.ts
  - apps/web/src/server/requests/client-response.ts
  - apps/web/src/server/requests/response-hints.ts
  - apps/web/src/app/portal/(protected)/appointments/actions.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/stammdaten/actions.ts
  - apps/web/src/app/portal/(protected)/stammdaten/tax-actions.ts
  - apps/worker/src/portal-inbox-mail-claims.ts
  - apps/worker/src/notify.ts
  - apps/worker/src/jobs/invoice-overdue-check.ts
  - apps/worker/src/jobs/login-link.ts
  - apps/web/src/server/reminders/service.ts
  - apps/worker/src/jobs/taxone-rueckfrage.ts
  - packages/db/src/inbox-staff.ts
  - packages/mail/src/outbox-relevance.ts
  - packages/mail/src/outbox-hint.ts
  - packages/db/prisma/migrations/20261228160800_zugriff_weiterer_personen/migration.sql
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/sql/functions/app.client_event_recipients(uuid,uuid,public.client_responsibility_role[]).sql
  - packages/db/prisma/sql/functions/app.client_management_recipients(uuid).sql
  - packages/db/prisma/sql/functions/app.portal_inbox_recipients(uuid).sql
  - packages/db/prisma/sql/functions/app.interaction_notification_recipients(uuid).sql
  - apps/web/src/server/inbox/portal-mutations.ts
  - apps/web/src/app/portal/(protected)/interactions/actions.ts
  - packages/db/prisma/migrations/20261231210400_gwg_gast_einreichung/migration.sql
  - packages/db/prisma/sql/functions/app.gwg_guest_notify_submission(public.gwg_onboarding_invite,text).sql
  - packages/db/prisma/migrations/20261230234600_auskunft_nur_zugaengliches/migration.sql
  - apps/web/src/lib/notification-feed.ts
  - packages/db/prisma/migrations/20261231310000_gespeicherte_adressen/migration.sql
  - apps/worker/src/jobs/upload-abschluss.ts
  - packages/db/prisma/migrations/20261231380000_hinweis_abgewiesene_datei/migration.sql
  - apps/web/src/lib/domain-labels.ts
test_refs:
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/abhaengigkeit-gesperrt-db.test.tsx
  - apps/web/src/server/n8n/__tests__/research-result-db.test.ts
  - apps/web/src/server/n8n/__tests__/research-callback-idempotency.test.ts
  - apps/worker/src/jobs/__tests__/poa-expiry-check.test.ts
  - apps/worker/src/jobs/__tests__/poa-expiry-atomicity.test.ts
  - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
  - apps/worker/src/jobs/__tests__/reminders-daily-db.test.ts
  - packages/db/src/__tests__/staff-client-access-batch.test.ts
  - apps/worker/src/__tests__/notify.test.ts
  - packages/db/src/__tests__/notification-batch.test.ts
  - apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx
  - apps/e2e/tests/12-accessibility.spec.ts
  - packages/db/src/__tests__/notification-client-scope-migration.test.ts
  - packages/db/src/__tests__/notification-client-scope-rls.test.ts
  - packages/db/src/__tests__/interne-adresse.test.ts
  - packages/db/src/__tests__/notification-write-only-forward.test.ts
  - packages/db/src/__tests__/notification-staff-write-path.test.ts
  - packages/db/src/__tests__/pruefkonten-zugriff.test.ts
  - packages/db/src/__tests__/rls-resource-uuid-lookup.test.ts
  - apps/web/src/server/notifications/__tests__/staff-producers-db.test.ts
  - apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts
  - apps/web/src/server/requests/__tests__/form-hint-db.test.ts
  - apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts
  - apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts
  - apps/web/src/server/notifications/__tests__/broadcast-read-db.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts
  - apps/web/src/server/poa/__tests__/signing-link-db.test.ts
  - packages/db/src/__tests__/workflow-dependencies.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification-db.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts
  - packages/mail/src/__tests__/markdown-autolink.test.ts
  - apps/worker/src/jobs/__tests__/invoice-overdue-check.test.ts
  - apps/web/src/__tests__/personenlisten-nur-personal.test.ts
  - apps/web/src/server/db/__tests__/nur-personal-db.test.ts
  - apps/worker/src/jobs/__tests__/taxone-rueckfrage.test.ts
  - apps/worker/src/jobs/__tests__/taxone-rueckfrage-db.test.ts
  - apps/worker/src/jobs/__tests__/login-link-db.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/rueckfragen-db.test.ts
  - packages/mail/src/__tests__/outbox-relevance.test.ts
  - packages/mail/src/__tests__/outbox-hint-db.test.ts
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
  - apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
  - packages/db/src/__tests__/gwg-gasteinreichung.test.ts
  - packages/db/src/__tests__/angriff-personal-funktionen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-funktionen.test.ts
  - apps/web/src/lib/__tests__/notification-feed.test.ts
  - apps/web/src/__tests__/zugriffsfaelle/angriff-personal-db.test.ts
  - packages/db/src/__tests__/adressen-zufall.test.ts
  - packages/db/src/__tests__/auskunft-gegen-policy.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
feature_refs:
  - FEATURES.md
  - docs/development/module/zugriffsschutz.md
related_rules:
  - TAX-NOTICE-DECISION-001
  - CLIENT-FEEDBACK-001
  - ACCESS-CLIENT-MODE-001
  - ACCESS-TENANT-RLS-001
  - PORTAL-INBOX-SUBMISSION-001
  - POA-SIGNING-CONFIRMATION-001
tags:
  - notification
  - empfänger
  - vertraulichkeit
---

# ACCESS-NOTIFICATION-RECIPIENT-001 — Mandantenbezogene Mitarbeiterbenachrichtigungen nach aktuellem Zugriff filtern

## Kurzfassung

Eine alte Zuständigkeit darf nicht dauerhaft Zugang zu einem später
vertraulichen oder RESTRICTED-Mandanten vermitteln. Mandantenbezogene
Notifications werden daher an eine bekannte Fachressource und deren Mandanten
gebunden; Anzeige und Mutation verlangen den aktuellen Clientzugriff. Technisch
globale oder persönliche Systemmeldungen bleiben ein getrennter Scope.

## Wann gilt die Regel?

Die Regel gilt für Staff-Notifications mit klassifizierter Fachressource sowie
für Reminder, deren Empfänger aus Zuständigkeiten abgeleitet werden. Sie gilt
nicht als fachliche Zuständigkeitsregel für E-Mail, n8n oder andere
Kommunikationskanäle außerhalb des Notification-Modells.

## Benötigte Angaben

- Tenant und Notification
- Empfänger-ID oder bewusst kanzleiweiter Staff-Scope
- Ressourcentyp und Ressourcen-ID
- aus der Ressource abgeleiteter Mandant
- aktueller OPEN/RESTRICTED-/Vertraulichkeitsstand
- aktive Rolle oder Verantwortung des Empfängers

## Entscheidungslogik

| Wenn                                           | Dann                                                                      | Begründung                           |
| ---------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------ |
| bekannte mandantenbezogene Ressource           | `clientId` aus tenantgleicher Fachzeile ableiten                          | keine frei behauptete Zuordnung      |
| Ressourcentyp unbekannt oder Link halb gesetzt | Insert/Update verweigern                                                  | fail-closed Klassifikation           |
| gezielte Staff-Notification                    | nur dem aktuellen Empfänger zeigen                                        | persönliche Zustellung               |
| kanzleiweite mandantenbezogene Notification    | nur aktuell clientberechtigten Staff zeigen                               | Broadcast ohne Zugriffsaufweitung    |
| Empfänger verliert Zugriff                     | Lesen, Aktualisieren und Löschen sofort verweigern                        | aktueller statt historischer Scope   |
| neutraler technischer Typ                      | nur in der expliziten Neutral-Allowlist ohne Client zulassen              | getrennte Systemdomäne               |
| Person löst Hinweis für andere Person aus      | nur mit eigenem Mandantenzugriff und write-only über die DB-Funktion      | Zustellung ohne Leserecht            |
| Empfänger inaktiv oder ohne aktuellen Zugriff  | keinen Hinweis anlegen; die auslösende Aktion läuft weiter                | aktueller Scope, kein Abbruch        |
| Empfänger gehört nicht zur Kanzlei             | abweisen (anderer Tenant, Prüferkonto)                                    | kein Austritt aus der Kanzlei        |
| Vorgang ist erledigt                           | offene Hinweise aller Beteiligten schließen, ohne sie zu zeigen           | keine Scheinaufgaben bei Dritten     |
| Person liest einen kanzleiweiten Hinweis       | nur für sie gelesen, für die anderen bleibt er offen                      | niemand verbirgt ihn vor der Kanzlei |
| kanzleiweiter Hinweis wird erneut gemeldet     | für alle wieder offen                                                     | neuer Stand ist ungelesen            |
| Portal-Kontakt erzeugt Staff-Hinweis           | nur klassifiziert und write-only upserten; keinen SELECT-Zugriff eröffnen | interne Inhalte bleiben intern       |
| Kontakt unterschreibt die eigene Vollmacht     | Hinweis nur dazu, an die anlegende Person oder deren Ersatz               | eng gebundenes Portal-Ereignis       |
| Gewünschte oder anlegende Person fällt aus     | Zuständige, sonst ADMIN/PARTNER, sonst alle Berechtigten benachrichtigen  | kein Ereignis ohne Empfänger         |
| Portal-Inbox-Aktivität wird gemeldet           | Titel, Link, Ressource und Empfänger serverseitig ableiten                | keine Portal-Freitexte einschleusen  |
| Ein Kontakt löst einen Hinweis aus             | Empfänger bestimmt die Datenbank; er erfährt nur deren Kennungen          | kein Leserecht auf Personen, Rollen  |
| Worker weist eine Datei aus dem Portal ab      | dieselben Empfänger wie bei der Einreichung, ohne Dateinamen              | keine Portal-Freitexte einschleusen  |
| Reminder wird erzeugt                          | Fachzeile sperren und Status, Empfängeraktivität sowie Zugriff neu prüfen | Race- und Zuständigkeitskontrolle    |
| Kandidat ist ein Prüferkonto (F6)              | nie Empfänger, auch bei internen Wiedervorlagen ohne Mandant              | Prüfer sind keine Kanzleipersonen    |

## Ausnahmen und Grenzfälle

`staffId = null` bedeutet nicht öffentlich, sondern kanzleiweit innerhalb der
aktiven und bei Clientbezug berechtigten Staff-Nutzer. Die Datenbankpolicy
schützt Anzeige und Mutation, verhindert aber nicht automatisch, dass ein
anderer Versandkanal zuvor falsche Empfänger ermittelt. Neue
Notification-Ressourcentypen müssen ausdrücklich klassifiziert werden.

## Beispiele

### Normalfall

Ein Fristenhinweis verweist auf einen Steuerbescheid. Die Migration leitet den
Mandanten aus dem Bescheid ab. Nur der adressierte und weiterhin berechtigte
Mitarbeiter kann die Notification lesen.

### Grenzfall

Nach Kandidatenermittlung wird der Mandant vertraulich und die alte
Bearbeiterzuordnung entfernt. Die Insert-Transaktion revalidiert die
Fachressource und der gemeinsame Accessfilter verwirft den alten Empfänger;
eine schon vorhandene Notification wird durch RLS unsichtbar.

## Umsetzung in TaxTronik

Bei externen Rechercheantworten prüft die Zustellung zusätzlich die Sichtbarkeit
des Ergebnisses in der zugehörigen Analyse. Ist eine Analyse separat vertraulich,
sehen sie aktive ADMIN/PARTNER und die Hauptbearbeiter oder Berufsträger des
Mandats vollständig. Andere Mandatsberechtigte dürfen den Hinweis nur erhalten,
wenn ihnen die zugehörige, im Sachverhalt sichtbare Markierung zugewiesen ist.
Diese Prüfung gilt auch im OPEN-Mandat. Dieselbe PostgreSQL-Funktion schützt
vorhandene Hinweise beim Zählen, Auflisten und Markieren als gelesen. Nach einem
Zuständigkeitswechsel verschwindet daher ein zuvor berechtigt zugestellter Hinweis.
Ein eigenständiger Eingang ohne Auftrag, Markierung und Ablage erzeugt weiterhin
einen kanzleiweiten Hinweis. Ein persönlicher Hinweis braucht eine auflösbare Analyse.
Der App-Rollen-Test prüft diese Fälle sowie weiterhin sichtbare technische Hinweise.

Die Öffnen-Verknüpfung in der Benachrichtigungsübersicht ist dauerhaft
unterstrichen und damit unabhängig von Farbe erkennbar. Ziel, Lesebestätigung
und Empfängerprüfung bleiben unverändert. Die gerenderte Seitenregression und
der Accessibility-Test decken die Anzeige ab.
Ungelesene Zeilen verwenden eine zum aktiven Farbschema passende Fläche und
lesbare Metadaten; der Kopf mit der Sammelaktion bricht auf schmalen Bildschirmen
um. Ungelesen-Auswahl, Reihenfolge, Zähler und Actions bleiben unverändert.

Der Vollmachts-Ablaufworker sperrt den jeweiligen Datensatz und liest den
aktuellen Status vor einem Warn-/Ablaufhinweis erneut. Die Empfängerauswahl
verwendet denselben aktuellen Mandantenzugriffsfilter wie Reminder; nicht mehr
aktive oder berechtigte Verantwortliche fallen heraus. Bleibt niemand übrig,
werden aktive berechtigte ADMIN/PARTNER verwendet. Die Hinweise werden zusammen
mit dem Ablaufstatus und dessen Evidence committed. Fehlen alle Empfänger,
bleibt die Zustellung leer; der technische Ablauf wird trotzdem vollzogen
(`POA-LIFECYCLE-001`).

Der Überfälligkeitsworker (`invoice-overdue-check.ts`, `INV-DUE-OVERDUE-001`)
wählt über `resolveClientWarningRecipientsTx` im selben Tenant-Transaktionsclient
wie Statuswechsel und Audit den Ersteller, solange er aktiv und für den
Mandanten berechtigt ist, sonst die aktiven berechtigten ADMIN/PARTNER; ohne
Empfänger bleibt die Zustellung leer.

Die Migration ergänzt `client_id`, leitet sie über eine geschlossene Liste
bekannter Ressourcen ab, macht Scope und Ressourcenlink unveränderlich und
ersetzt die generische Notification-Policy durch getrennte SELECT/INSERT/
UPDATE/DELETE-Regeln. Der Reminder-Worker verarbeitet die Kandidaten eines
Tenants in Abschnitten von höchstens 200 Mandanten, interne Wiedervorlagen als
eigenen Abschnitt, jeden in einer eigenen kurzen Transaktion. Darin sperrt er
die aktuellen Fachzeilen, revalidiert Status und Empfänger, filtert die
Empfänger mit `filterStaffAccessClientsTx` und legt die verbleibenden Hinweise
danach über `notify()` mit Tages-Dedupe an. Diese Batch-Variante trifft je
Mandant/Mitarbeiter-Paar dieselbe Entscheidung wie `filterStaffAccessClientTx`
und braucht je Abschnitt eine Abfrage. Beide fragen seit dem 28. Dezember 2026
`app.staff_client_access_pairs`: Wer einen Hinweis erhält, hängt nicht davon ab, ob
die auslösende Person den Mandanten selbst sieht. Für
`CLIENT_CONTACT` erkennt der gemeinsame Persistenzhelfer den Akteurtyp und
delegiert an eine eng freigegebene SECURITY-DEFINER-Funktion. Diese sperrt den
aktiven Kontakt und validiert Tenant, Ressourcen-Mandant, Empfänger-Tenant sowie
die erlaubte Kind-/Ressourcen-Kombination. Sie sperrt den Idempotenzschlüssel
und erzeugt den Hinweis ohne Rückgabe einer Notification-Zeile. Bei einem
bereits vorhandenen ungelesenen Hinweis bleibt sie ohne Änderung, weil der
Schlüssel allein dessen Portal-Provenienz nicht belegt. Die allgemeine
INSERT-Policy ist für Portal-Kontakte geschlossen.

Für den sicheren Mandantenposteingang besteht ein zusätzlicher dedizierter
write-only Pfad `app.notify_portal_inbox_activity`. Er leitet Thread, Mandant,
Empfänger, festen Titel und Link in der Datenbank ab; Betreff, Nachrichtentext,
Dateiname und Ablehnungsgrund gelangen nicht in die Notification. Die
ressourcentypabhängige RLS verlangt beim Lesen weiterhin
`PORTAL_INBOX_MANAGE` und aktuellen Mandantenzugriff. Ein separater
Ableitungstrigger hält diese neue Ressourcenart aus der älteren geschlossenen
Ressourcenfunktion heraus.

Kanzleiantworten verwenden nach dem Nachrichten-Commit einen neutralen
E-Mail-Pfad. Er adressiert ausschließlich aktive, bestätigte Kontakte des
aktiven Mandanten mit eingeschalteten Benachrichtigungen. Templatevariablen
enthalten nur den serverseitigen Portallink; Betreff, Nachrichtentext und
Dateiname werden weder übergeben noch protokolliert. Totalfehler ohne mögliche
Providerannahme bleiben sichtbar und sicher wiederholbar, eine mögliche
Teilzustellung sperrt automatischen Neuversand. Der interne Hinweis
`SYSTEM_MAIL_FAILED` hängt am Verlauf (`portal_inbox_thread`), nicht an der
einzelnen Nachricht: Nur diesen Typ ordnet der Ableitungstrigger dem Mandanten
zu. Ein nicht klassifizierter Typ hatte zuvor Hinweis und Journaleintrag
gemeinsam zurückgerollt. Eine später zugestellte Hinweismail desselben Verlaufs
erledigt den Hinweis. Vor dem externen Versand wird
unter einem nachrichtenbezogenen Advisory-Lock ein dauerhafter Audit-Claim
committed. Parallele Replays sehen diesen Claim und versenden nicht erneut; ein
nach Providerannahme abgestürzter Prozess bleibt deshalb bewusst als manuell zu
klärender, nicht automatisch wiederholbarer Zustand stehen. Fehlt das Ergebnis
nach einer Stunde noch, schließt der Aufräumjob des Postfachs den Versand als
unklar ab. Den Hinweis `SYSTEM_MAIL_FAILED` legt er nur an, solange der Mandant
noch nicht reagiert hat; erneut versandt wird nichts.

Eine spätere Forward-Migration stellt nach der zusammengeführten historischen
Migrationsreihenfolge die Staff-/System-beschränkte `notification_insert`-Policy
wieder her. Die Reparatur vom 27. August installiert noch eine ältere Policy
mit direktem Portal-INSERT; sie darf den inzwischen geschlossenen write-only
Portalpfad nicht wieder öffnen. Die neue Migration ändert ausschließlich diese
INSERT-Policy. Historische Migrationsdateien, die validierende Portal-Funktion,
ihre Ereignisliste sowie SELECT-, UPDATE- und DELETE-Rechte bleiben unverändert.

Weist der Worker eine Datei aus dem Portal ab, meldet er `UPLOAD_REJECTED` (ungeprüfter Entwurf, 30. Dezember 2026). Zuerst geht der Hinweis an die Person, die den Vorgang führt: wer die
Anforderung gestellt oder den Lohnvorgang angelegt hat oder dem Verlauf der Mandantenpost
zugewiesen ist. Fällt sie aus oder ist die Anforderung automatisch entstanden, folgen die
Zuständigen, ADMIN/PARTNER und zuletzt alle Berechtigten. Diese Reihenfolge steht für App und
Worker in `packages/db/src/client-notification-recipients.ts`. Der Hinweis führt zu dem Vorgang
und nennt den Mandanten, aber keinen Dateinamen, denn den bestimmt der Mandant. Gehört die
Datei zu einer Nachricht auf eine Anforderung, hängt er an ihr, gehört sie zu einem Formular, an
diesem, wie der Hinweis auf die Antwort selbst. Er ist erledigt, sobald die Kanzlei die Anforderung
schließt oder wieder öffnet oder das Formular prüft. Mehrere abgewiesene Dateien desselben Formulars
ergeben einen Hinweis.

Der Erinnerungslauf richtet mandantenbezogene Wiedervorlagen und überfällige
Pendelordner an aktive, für den Mandanten berechtigte ADMIN- und
PARTNER-Konten, wenn kein Zugewiesener oder Ersteller mehr berechtigt ist.
Bleibt ein berechtigter Zuständiger, gibt es keinen Rückfall. Interne
Wiedervorlagen ohne Mandant werden in diesem Fall weiterhin verworfen.

Seit F6 der fibu-Anbindung sind Prüferkonten (`FIBU_AUDITOR`, `FIBU-AKTEUR-001`)
keine Empfänger: Der gemeinsame Clientfilter lässt sie nie zu
(`ACCESS-CLIENT-MODE-001`). Für interne Wiedervorlagen ohne Mandant, bei denen
kein Clientfilter greift, nehmen der Erinnerungslauf (`reminders-daily.ts`) und
der persönliche Benachrichtigungsmodus der Wiedervorlagen
(`server/reminders/service.ts`) die Bedingung `NUR_PERSONAL` selbst auf. Ebenso
wählt der Hinweis zu einem nicht zugestellten Login-Link
(`apps/worker/src/jobs/login-link.ts`) seine Empfänger nur unter Personen der Kanzlei.
Seit dem 28. Dezember 2026 verlangen auch die Datenbankfunktionen die Kontoart `STAFF`,
die Empfänger der Mandantenpost, der Rückmeldungen und wieder geöffneter Vorleistungen
bestimmen oder über das Lesen eines Hinweises entscheiden (Befund SP-01).

### Hinweise von Person zu Person (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf. Die Lese-Policy zeigt einer Person nur eigene und
kanzleiweite Hinweise. Der Persistenzhelfer las eine neue Zeile nach dem
Einfügen zurück; ein Hinweis an eine andere Person wurde deshalb abgewiesen und
rollte die auslösende Aktion zurück, etwa die Zuweisung einer Wiedervorlage oder
die Übergabe einer GwG-Prüfung. Offene Hinweise anderer Personen blieben nach
der Erledigung stehen, weil die Änderung sie nicht fand.

Für `STAFF` schreibt der Helfer jetzt über `app.upsert_staff_notification` und
schließt über `app.resolve_staff_notifications`. Beide verlangen eine aktive
auslösende Person mit aktuellem Zugriff auf den Mandanten der Fachressource. Die
empfangende Person muss zur Kanzlei gehören und darf kein Prüferkonto sein; ist
sie inaktiv oder ohne aktuellen Zugriff, entsteht kein Hinweis und die Aktion
läuft weiter. Bei Rechercheergebnissen zählt die Sichtbarkeit für die Person,
die den Hinweis erhält. Die Funktionen geben weder Kennung noch Inhalt zurück;
ob ein Hinweis entstanden ist, erfährt die auslösende Person nicht. Die
Lesebedingungen sind unverändert. Die INSERT-Policy lässt `STAFF` direkt nur noch
eigene und kanzleiweite Hinweise anlegen. Ein kanzleiweites Schließen über alle
Vorgänge bleibt dem Systemkontext vorbehalten.

Der besondere Zugriffsschutz für Lohndokumente und Mandatsartefakte gilt wie
bisher beim Lesen durch die empfangende Person.

### Lesewege (Nachtrag 22. Dezember 2026)

Glocke, Dashboard und Übersicht lesen eigene und kanzleiweite Hinweise getrennt
und führen sie zusammen. So endet das Lesen in der Reihenfolge der Indizes
`(tenant_id, staff_id, created_at)` und `(tenant_id, staff_id, read_at, created_at)`
nach den angezeigten Einträgen, unabhängig davon, wie viele Hinweise eine Person
hat. Die Policies für Lesen und Ändern prüfen Akteursart und Aktivstatus einmal je
Anweisung; Bedingungen und sichtbare Zeilen sind unverändert. Seit dem 28. Dezember
2026 gilt das auch für das Einzelrecht der Mandantenpost und den Umfang der Mandanten
(`ACCESS-CLIENT-MODE-001`). Je gelesener Zeile bleibt die Frage, ob der Vorgang zum
Mandanten des Hinweises gehört.

Der Zähler endet an der Anzeigegrenze: Die Glocke zeigt ab 100 offenen Hinweisen
„99+“, die Übersicht ab 1.000 „999+“. Der Zeitpunkt des jüngsten offenen Hinweises
bleibt genau, daran erkennt die Glocke neue. Die Übersicht zeigt offene zuerst,
danach die neuesten gelesenen, zusammen höchstens 100. Zuvor standen gelesene nach
dem Zeitpunkt des Lesens, die am längsten gelesenen vorn. „Alle als gelesen
markieren“ arbeitet in Portionen von 1.000 mit je eigener Transaktion und erfasst
nur, was beim Klick schon offen war.

Die Ableitungstrigger vergleichen die Ressourcenkennung als UUID und nutzen damit
den Primärschlüssel; eine ungültige Kennung gilt weiterhin als nicht gefunden.

### Lesestand kanzleiweiter Hinweise (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf, interne Produktentscheidung. Ein kanzleiweiter Hinweis hatte
einen einzigen Lesestand: „Alle gelesen“ oder das Öffnen durch eine Person verbarg
ihn vor allen anderen, auch die Meldung eines gescheiterten Versands. Jetzt hält
`notification_read` je Person fest, dass sie ihn gelesen hat; `read_at` am Hinweis
schließt ihn für alle, sobald der Vorgang erledigt ist. Eine Person sieht und
ergänzt nur den eigenen Lesestand, und nur zu Hinweisen, die sie lesen darf. Wird
derselbe Hinweis erneut gemeldet, entfernt ein Trigger die Lesestände. Ein weiteres
Ereignis aus dem Portal erzeugt einen neuen Hinweis, wenn den ersten schon jemand
gelesen hat. Vor der Umstellung gelesene kanzleiweite Hinweise bleiben geschlossen.

Die Meldung eines gescheiterten Versands (`SYSTEM_MAIL_FAILED` am Vorgang) schließt
sich für alle, sobald eine spätere Mail zum Vorgang angenommen oder verworfen ist
und kein Auftrag mehr gescheitert ist (`MAIL-OUTBOX-001`).

### Ereignisse aus dem Portal (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf. Terminanfragen, Stamm- und Steuerdatenanträge, der
GwG-Fragebogen, Antworten auf Anforderungen, abgegebene Formulare, Antworten per
E-Mail (n8n) und unterschriebene Vollmachten wählen ihre Empfänger gemeinsam
(`resolveClientEventRecipientsTx`):
zuerst die gewünschte oder anlegende Person, sofern sie aktiv und für den Mandanten
berechtigt ist, sonst die berechtigten Zuständigen, dann ADMIN/PARTNER und zuletzt
alle Berechtigten. Bei automatisch angelegten Anforderungen (Steuertermin,
GwG-Ausweis) entfällt die anlegende Person; dort gehen die Hinweise an die
Zuständigen. Seit dem 28. Dezember 2026 trifft `app.client_event_recipients` diese Auswahl
in der Datenbank, weil ein Kontakt weder Zuständigkeiten noch Personen, Rollen und Rechte
lesen soll (`ACCESS-TENANT-RLS-001`); die Reihenfolge ist unverändert. Ein Kontakt fragt nur
zum eigenen Mandanten. Neue Mandantenpost geht ebenso über `app.portal_inbox_recipients` an die
zugewiesene Person, sonst an die Hauptbearbeiter, jeweils mit dem Recht für Mandantenpost, sonst
an ADMIN/PARTNER. Zuvor blieb ein Ereignis ohne Empfänger, wenn der Mandant keine
Zuständigen hatte, und Hinweise gingen an ausgeschiedene Personen.

Ungeprüfter Entwurf (29. Dezember 2026): Zur Selbstauskunft wählt
`app.gwg_guest_notify_submission` die Empfänger, weil der Gast mit Einladungslink kein Kontakt
ist. Sie gehen an die berechtigten Zuständigen, sonst an ADMIN/PARTNER, sonst an alle
Berechtigten. Reihenfolge und Text sind unverändert; der Gast erfährt nicht, wer benachrichtigt
wurde.

Ein abgegebenes Formular hängt als Ressource `form_submission` am Mandanten und
steht mit `REQUEST_RESPONDED` in der Positivliste. Der Hinweis nennt nur den Titel
des Formulars oder der verknüpften Anforderung. Eine noch ungelesene Rückfrage zur
selben Anforderung verdrängt ihn nicht. Erledigt wird er mit der Prüfung, mit der
Rückgabe zur Ergänzung oder wenn die Kanzlei die Anforderung schließt oder wieder öffnet.

### Was ein Hinweis verrät und wohin er führt (Nachtrag 29. Dezember 2026)

Ungeprüfter Entwurf. `app.notification_resource_scope` und `app.upsert_staff_notification`
unterscheiden für die auslösende Person nicht mehr, ob es den Vorgang nicht gibt oder ob er zu
einem gesperrten Mandanten, einer Lohnunterlage oder einer Übergabeakte ohne Zugriff gehört.
Seit dem 30. Dezember 2026 gilt das auch für Dokumente vertraulicher Analysen, interne
Wiedervorlagen, Analysen ohne Mandant, Abwesenheiten, Urlaubsanträge und Nachrichtenverläufe: Die
Funktion fragt je Art, was die Policy der Tabelle fragt. Ein Kontakt kennt dort nur
Terminanfrage, Anforderung, Formular und Stammdatenänderung des eigenen Mandanten.

`app.risk_research_notification_visible` antwortet einer Person der Kanzlei nur zu ihr selbst
und nur, wenn sie den Mandanten der Analyse öffnen darf; ohne Mandant ist es die Leitung. Ein
Rechercheeingang ohne Auftrag, Markierung und Ablage bleibt ein Hinweis an die ganze Kanzlei.
Die Prüfung mit frei gewählter Person (`app.risk_research_result_visible_to_staff`) ist für die
Anwendung nicht ausführbar.

Ein Kontakt gibt nur Adressen der Kanzleioberfläche an (`/staff/…`), und die Anzeige lässt bei
jedem Hinweis eine andere Adresse weg (`server/notifications/latest.ts`). Seit dem 30. Dezember
2026 gilt dafür eine Regel in Datenbank (`app.interne_adresse`) und Anwendung
(`@taxtronik/db/interne-adresse`): Der Pfad enthält keine Rückstriche, Steuerzeichen, leeren
Segmente oder Punktsegmente, auch nicht einfach oder doppelt kodiert, weil der Browser sie erst
beim Öffnen auflöst. Sie gilt als Bedingung der Tabelle für jeden Hinweis, für Lesezeichen (dort
sind auch Quellen im Netz erlaubt), für den Kanzlei-Link eines Versandauftrags und für das
Rücksprungziel eines Anmeldelinks. Hinweise und Lesezeichen mit anderer Adresse haben bei der
Umstellung ihren Link verloren, der Text bleibt. Erledigen kann ein
Kontakt nur den Hinweis zu einer zurückgezogenen Terminanfrage seines Mandanten; die Zeit setzt die
Datenbank. Zu einer offenen oder entschiedenen Anfrage scheitert der Aufruf. Zurückziehen kann jeder
Kontakt des Mandanten, auch die Anfrage eines anderen; ob das so bleiben soll, ist von der Kanzlei
noch zu bestätigen. Bis dahin ließ sich über die
Datenbankfunktion jede Warnung zum eigenen Mandanten als gelesen markieren, auch zu Fristen,
Bescheiden, Vollmachten und Rechnungen.

Ob die E-Mail zu einer Kanzleiantwort im Nachrichtenfach schon versandt ist, steht im
Prüfprotokoll. Weil dort alle Mitarbeitenden Einträge anlegen dürfen, zählen für den Versand nur
Einträge des Systems, der antwortenden Person und derer, die den Mandanten öffnen dürfen
(`server/inbox/client-notification.ts`, `portal-inbox-mail-claims.ts`).

### E-Mail an die Betreuung zu einer Rückfrage (Nachtrag 18. Dezember 2026, E3)

Ungeprüfter Entwurf (Freigabe E3.1, Befund K-T01; `MAIL-OUTBOX-001`). Empfänger sind die Personen
mit einer Zuständigkeit (`ClientResponsibility`, alle Rollen) für den Mandanten, aktiv, nur
Personen der Kanzlei (`NUR_PERSONAL`) und gefiltert mit `filterStaffAccessClientTx` (aktueller
Zugriff). Bestimmt werden sie im Worker, nicht im Portal; der Inhalt ist neutral (Name
der Person und Link). Vor jedem Versand prüft die Aktualitätsprüfung Person, Kontoart, Adresse und
Zugriff erneut.

Stand 23. Dezember 2026 (O3, ungeprüfter Entwurf): Ohne das Recht für Mandantenpost lässt sich die
Frage nicht lesen und nicht beantworten. Hat es mindestens eine zuständige Person mit Adresse, geht
der Hinweis nur an die Zuständigen mit diesem Recht. Hat es keine, geht er an die Zuständigen und
zusätzlich an aktive ADMIN/PARTNER mit Zugriff; ohne Zuständige wie bisher nur an diese. Vorher
erfuhr die Leitung nichts, wenn die Zuständigen nicht antworten konnten. Das Recht prüft dieselbe
Funktion wie der Hinweis in der Glocke (`eligibleInboxStaffIdsTx`). Dort geht er an den
Hauptbearbeiter mit dem Recht, sonst an ADMIN/PARTNER; wer das Recht nicht hat, bekommt keinen, weil
sein Link in das Postfach führt (`taxone-rueckfrage.test.ts`,
`taxone-rueckfrage-db.test.ts`, `rueckfragen-db.test.ts`).

## Bekannte Abweichungen und Grenzen

Wiedergeöffnete Workflow-Vorleistungen erzeugen bei aktivem Abhängigkeitsmodul
einen Hinweis an den aktiven, aktuell zugänglichen Bearbeiter des Nachfolgers,
hilfsweise dessen Ersteller. Der nicht öffentlich ausführbare DB-Trigger prüft
Empfängerrechte erneut und bindet die Nachricht ausschließlich an den
Nachfolgermandanten. Der Text nennt Mandant, Vorgang, Schritt und Ansprechpartner
der Vorleistung, auch wenn die empfangende Person deren Mandanten nicht öffnen darf
(`WORKFLOW-DEPENDENCY-001`; Entscheidung der Kanzlei vom 28. Dezember 2026,
ungeprüfter Entwurf). Ist der Vorgang des Nachfolgers abgebrochen, bleibt der Hinweis
ohne Namen (Auslegung der Umsetzung, von der Kanzlei noch zu bestätigen). Die
Notification-RLS prüft beim Abruf nur den Zugriff auf den Nachfolger.

Persönliche Bescheidantworten und Feedback mit ein bis zwei Sternen verwenden
den bestehenden write-only Typ REQUEST_RESPONDED mit der gebundenen Anforderung.
Eine eng gebundene DB-Funktion liefert nur für den adressierten aktiven Kontakt
aktuell zugängliche interne Empfänger: Hauptbearbeiter, hilfsweise Ersteller,
danach Admin/Partner. Seit dem 28. Dezember 2026 schließt sie Prüferkonten wie die übrigen
Wege aus; zuvor konnte im Modus OPEN ein Prüferkonto mit eingetragener Zuständigkeit
Empfänger sein. Nachrichtentext und Bewertung stehen nicht im Hinweis.
Der neue Kanal ist in `docs/development/module/workflow-expansion.md` und der
Migration `20260831110000_workflow_expansion` beschrieben; die Datenbankabnahme
dieser Erweiterung bleibt gesondert nachzuweisen.

Der Status bleibt teilweise, weil noch kein vollständiges Inventar aller
heutigen Producer sowie Mail-/n8n-Austritte vorliegt. Die Migration und ihre
Replay-/DB-Regressionen sind technisch nachgewiesen. Die RLS-Schicht
klassifiziert nur die hinterlegte Fachressource; Freitexttitel und Body werden
nicht inhaltlich auf unnötige Geheimnisse geprüft. Der write-only Portal-Pfad
ist derzeit absichtlich auf `APPOINTMENT_REQUESTED`, `REQUEST_RESPONDED`,
`CLIENT_MASTER_CHANGE_REQUEST`, `GWG_ONBOARDING_SUBMITTED` und `POA_SIGNED` mit
ihren jeweils festen Ressourcentypen begrenzt (`REQUEST_RESPONDED`: Anforderung oder
abgegebenes Formular); ein neuer Portal-Producer braucht
eine bewusste Migration und einen DB-Nachweis. Seit dem 29. Dezember 2026 (ungeprüfter Entwurf)
schreibt den Hinweis `POA_SIGNED` der Abschluss der Unterschrift selbst
(`app.poa_signing_notify`), in derselben Reihenfolge der Empfänger. In der Positivliste steht der
Typ weiterhin: an die eigene unterschriebene Vollmacht und die Person gebunden, die sie angelegt hat. Nur wenn
diese inaktiv oder ohne Zugriff ist, nimmt die Datenbank eine andere berechtigte
Person oder den kanzleiweiten Hinweis an. Allein dieser Typ setzt keinen aktiven
Portalzugang voraus
(`POA-SIGNING-CONFIRMATION-001`).

`PORTAL_INBOX_ACTIVITY` erweitert diese allgemeine Liste nicht. Der Typ besitzt
einen eigenen, inhaltsneutralen DB-Einstieg und ein zusätzliches Permission-
Gate. Damit bleibt die ältere Positivliste unverändert geschlossen.

## Fachliche Prüffragen

- Welche Notifications dürfen tatsächlich kanzleiweit statt gezielt sein?
- Soll sichtbar sein, wer einen kanzleiweiten Hinweis gelesen hat oder sich um ihn
  kümmert?
- Sind alle mandantenbezogenen Ressourcentypen vollständig klassifiziert?
- Müssen E-Mail- und n8n-Pfade dieselbe aktuelle Revalidierung verwenden?
- Welche Freitextdaten sind in Titel und Body zulässig?
- Soll die auslösende Person erfahren, dass eine empfangende Person mangels Zugriff keinen Hinweis erhält?
- Darf ein Kontakt die offene Terminanfrage eines anderen Kontakts desselben Mandanten zurückziehen?
  Heute darf er es; der Hinweis an die Kanzlei gilt damit als erledigt.

## Technische Nachweise

Migrations- und DB-Tests belegen Ableitung, unbekannte Typen, Empfänger-RLS und
sofortigen Entzug nach Vertraulichkeitsänderung. Sie belegen außerdem, dass ein
Portal-Kontakt einen klassifizierten Staff-Hinweis idempotent erzeugen kann,
ohne ihn anschließend lesen oder einen bestehenden gleichartigen Hinweis
verändern zu können; ein direkter Raw-INSERT bleibt gesperrt. Negative DB-Tests
belegen die geschlossene Ereignisliste sowie Kontakt-, Ressourcen- und
Empfänger-Scope. Worker-Tests belegen Locks, Statusrevalidierung, aktive
Empfänger und den gemeinsamen Clientfilter. Ein PostgreSQL-Test vergleicht die
Batch-Variante paarweise mit der Einzelprüfung in beiden Zugriffsmodi und
belegt, dass sie Policy, Mitarbeiter, Mandanten und Zuständigkeiten je Aufruf
nur einmal liest. Ein weiterer schreibt über mehrere Abschnitte genau die
berechtigten Hinweise und beim zweiten Lauf desselben Tages keine weiteren.
Die Nachweise sind noch kein vollständiges Producer-/Kanal-Inventar.

Der zusätzliche Forward-Replaytest spielt die ältere INSERT-Policy in einer
stets zurückgerollten Datenbanktransaktion ein und reproduziert den unerwünschten
Raw-INSERT. Nach Einspielen der Forward-Policy muss derselbe Zugriff scheitern,
während der validierende Portal-Upsert idempotent funktioniert. Portal-Lesen,
-Ändern und -Löschen bleiben gesperrt; der vorhandene Staff-/Systempfad bleibt
erhalten. Strukturtests sichern außerdem die abschließende Migrationsreihenfolge
und die unveränderte Policy aus dem write-only Portalpfad. Diese Regression
deckt die konkrete Merge-Reihenfolge ab, nicht das gesamte Producer-Inventar.

`interne-adresse.test.ts` vergleicht die Regel für Adressen in Datenbank und Anwendung an über
1.700 Schreibweisen, löst jede angenommene wie ein Browser auf und versucht andere in Hinweis
und Lesezeichen.

`client-notification-db.test.ts` belegt gegen PostgreSQL mit den echten Triggern
den Hinweis und den Journaleintrag nach einer Ablehnung durch den Mailserver, das
Wiederholen und das Erledigen des Hinweises sowie die genaue Adresse des Links in
Text- und HTML-Teil.

`staff-producers-db.test.ts` führt gegen PostgreSQL mit der App-Rolle die echten
Actions für Abwesenheiten, Telefonnotizen, Wiedervorlagen, Termine und
Risikorecherche mit verschiedenen auslösenden und empfangenden Personen aus, auch
für vertrauliche Mandanten, und prüft, dass niemand fremde Hinweise lesen kann;
`portal-producers-db.test.ts` tut dasselbe für die Ereignisse aus dem Portal, auch
ohne Zuständige und mit ausgeschiedener Person, und nennt je Auslöser die benachrichtigte
Person; ein Prüferkonto steht dabei stets als erste zuständige Person bereit. Für
Mandantenpost tut das `portal-flow-db.test.ts`. Beide laufen, während die Tabellen der
Kanzlei für den Kontakt gesperrt sind. `inbound-mail-db.test.ts` prüft den Mailweg,
`regelgleichstand-db.test.ts` vergleicht die Auswahl in SQL über 144 Fälle mit der
TypeScript-Fassung der Worker,
`services-db.test.ts` für die GwG-Übergabe an eine zweite Person.
`notification-staff-write-path.test.ts` belegt die Grenzen der DB-Funktionen
(anderer Tenant, Prüferkonto, inaktive Person, fehlender Zugriff, vertrauliche
Analyse). `notification-read-cost-db.test.ts` misst an gut 7.000 Hinweisen die
gelesenen Zeilen der vier Lesewege, auch mit wenigen eigenen und mit 2.500 offenen
Hinweisen, sowie die Zugriffsprüfungen beim Schließen und das Markieren in
Portionen.

`reminders-daily.test.ts` belegt den Rückfall für eine Wiedervorlage und einen
Pendelordner eines deaktivierten Mitarbeiters und den Kontrollfall ohne
Rückfall.

Seit F6 prüft `reminders-daily.test.ts` die Bedingung `NUR_PERSONAL` bei
internen Wiedervorlagen; `nur-personal-db.test.ts` belegt gegen PostgreSQL,
dass die Sammelprüfung der Worker-Empfänger ein Prüferkonto wie die
Einzelprüfung ausschließt, und `personenlisten-nur-personal.test.ts` führt die
Empfänger-Einstiege im Struktur-Guard.

`outbox-hint-db.test.ts` prüft, dass die Datenbank jede Ressourcenart kennt, die der
Mailversand an eine Benachrichtigung schreibt.
