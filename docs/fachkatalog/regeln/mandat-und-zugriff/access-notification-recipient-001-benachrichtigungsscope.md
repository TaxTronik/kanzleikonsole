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
    SELECT-Freigabe auf interne Hinweise. Reminder revalidieren Empfänger vor
    dem Insert; ein vollständiges Inventar aller Producer sowie Mail- und
    n8n-Austritte bleibt als Härtungsnachweis offen. Prüferkonten der
    fibu-Anbindung (Kontoart FIBU_AUDITOR) sind seit F6 nie Empfänger: Der
    gemeinsame Clientfilter, die Empfänger interner Wiedervorlagen, der
    persönliche Benachrichtigungsmodus und die Hinweise zu gescheiterten
    Login-Links schließen sie aus (NUR_PERSONAL). Seit E3 geht zu einer neuen
    Rückfrage der Mandantin in taxone eine E-Mail an die Betreuung, mit
    denselben Filtern bei der Auswahl und vor jedem Versand.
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
  - apps/web/src/app/staff/(protected)/notifications/page.tsx
  - apps/worker/src/jobs/reminders-daily.ts
  - packages/db/prisma/migrations/20260823202000_notification_client_scope/migration.sql
  - packages/db/prisma/migrations/20260824030000_notification_client_contact_insert/migration.sql
  - packages/db/prisma/migrations/20260830234000_restore_portal_notification_write_only/migration.sql
  - packages/db/prisma/migrations/20260831270000_workflow_dependency_period/migration.sql
  - packages/db/prisma/migrations/20260901002000_portal_inbox_notifications/migration.sql
  - packages/db/prisma/migrations/20260901004000_portal_inbox_scope_forward/migration.sql
  - packages/db/prisma/migrations/20260901007000_portal_inbox_assignee_refresh/migration.sql
  - apps/web/src/server/inbox/client-notification.ts
  - packages/mail/src/dispatch.ts
  - apps/worker/src/notification-recipients.ts
  - apps/worker/src/notify.ts
  - apps/worker/src/jobs/invoice-overdue-check.ts
  - apps/web/src/server/auth/magic-link.ts
  - apps/web/src/server/reminders/service.ts
  - apps/web/src/server/fibu/taxone/benachrichtigung.ts
  - packages/mail/src/outbox-relevance.ts
test_refs:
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
  - packages/db/src/__tests__/notification-write-only-forward.test.ts
  - packages/db/src/__tests__/workflow-dependencies.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification.test.ts
  - apps/worker/src/jobs/__tests__/invoice-overdue-check.test.ts
  - apps/web/src/__tests__/personenlisten-nur-personal.test.ts
  - apps/web/src/server/db/__tests__/nur-personal-db.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/benachrichtigung.test.ts
  - packages/mail/src/__tests__/outbox-relevance.test.ts
feature_refs:
  - FEATURES.md
  - docs/development/module/zugriffsschutz.md
related_rules:
  - TAX-NOTICE-DECISION-001
  - CLIENT-FEEDBACK-001
  - ACCESS-CLIENT-MODE-001
  - ACCESS-TENANT-RLS-001
  - PORTAL-INBOX-SUBMISSION-001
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

| Wenn                                           | Dann                                                                      | Begründung                          |
| ---------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------- |
| bekannte mandantenbezogene Ressource           | `clientId` aus tenantgleicher Fachzeile ableiten                          | keine frei behauptete Zuordnung     |
| Ressourcentyp unbekannt oder Link halb gesetzt | Insert/Update verweigern                                                  | fail-closed Klassifikation          |
| gezielte Staff-Notification                    | nur dem aktuellen Empfänger zeigen                                        | persönliche Zustellung              |
| kanzleiweite mandantenbezogene Notification    | nur aktuell clientberechtigten Staff zeigen                               | Broadcast ohne Zugriffsaufweitung   |
| Empfänger verliert Zugriff                     | Lesen, Aktualisieren und Löschen sofort verweigern                        | aktueller statt historischer Scope  |
| neutraler technischer Typ                      | nur in der expliziten Neutral-Allowlist ohne Client zulassen              | getrennte Systemdomäne              |
| Portal-Kontakt erzeugt Staff-Hinweis           | nur klassifiziert und write-only upserten; keinen SELECT-Zugriff eröffnen | interne Inhalte bleiben intern      |
| Portal-Inbox-Aktivität wird gemeldet           | Titel, Link, Ressource und Empfänger serverseitig ableiten                | keine Portal-Freitexte einschleusen |
| Reminder wird erzeugt                          | Fachzeile sperren und Status, Empfängeraktivität sowie Zugriff neu prüfen | Race- und Zuständigkeitskontrolle   |
| Kandidat ist ein Prüferkonto (F6)              | nie Empfänger, auch bei internen Wiedervorlagen ohne Mandant              | Prüfer sind keine Kanzleipersonen   |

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
Mandant/Mitarbeiter-Paar dieselbe Entscheidung wie `filterStaffAccessClientTx`,
liest Policy, Rollen, Vertraulichkeit und Zuständigkeiten aber einmal je
Abschnitt. Für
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
Teilzustellung sperrt automatischen Neuversand. Vor dem externen Versand wird
unter einem nachrichtenbezogenen Advisory-Lock ein dauerhafter Audit-Claim
committed. Parallele Replays sehen diesen Claim und versenden nicht erneut; ein
nach Providerannahme abgestürzter Prozess bleibt deshalb bewusst als manuell zu
klärender, nicht automatisch wiederholbarer Zustand stehen.

Eine spätere Forward-Migration stellt nach der zusammengeführten historischen
Migrationsreihenfolge die Staff-/System-beschränkte `notification_insert`-Policy
wieder her. Die Reparatur vom 27. August installiert noch eine ältere Policy
mit direktem Portal-INSERT; sie darf den inzwischen geschlossenen write-only
Portalpfad nicht wieder öffnen. Die neue Migration ändert ausschließlich diese
INSERT-Policy. Historische Migrationsdateien, die validierende Portal-Funktion,
ihre Ereignisliste sowie SELECT-, UPDATE- und DELETE-Rechte bleiben unverändert.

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
(`server/auth/magic-link.ts`) seine Empfänger nur unter Personen der Kanzlei.

### E-Mail an die Betreuung zu einer Rückfrage (Nachtrag 18. Dezember 2026, E3)

Ungeprüfter Entwurf (Freigabe E3.1, Befund K-T01; `MAIL-OUTBOX-001`). Empfänger sind die Personen
mit einer Zuständigkeit (`ClientResponsibility`, alle Rollen) für den Mandanten, aktiv, nur
Personen der Kanzlei (`NUR_PERSONAL`) und gefiltert mit `filterStaffAccessClientTx` (aktueller
Zugriff). Bleibt niemand übrig oder hat niemand eine Adresse, gehen sie an aktive ADMIN/PARTNER mit
Zugriff. Der Systemkontext liest dafür Personen und Zuständigkeiten, der Inhalt ist neutral (Name
der Person und Link). Vor jedem Versand prüft die Aktualitätsprüfung Person, Kontoart, Adresse und
Zugriff erneut. Grenze: Wer zuständig ist, aber kein Recht für Mandantenpost hat, erhält den Hinweis,
sieht den Text der Frage aber nicht (das Postfach verlangt das Recht, wie im Posteingang); ob die
Auswahl zusätzlich danach filtern soll, ist offen (Prüfbericht E3).

## Bekannte Abweichungen und Grenzen

Wiedergeöffnete Workflow-Vorleistungen erzeugen bei aktivem Abhängigkeitsmodul
einen generischen Hinweis an den aktiven, aktuell zugänglichen Bearbeiter des
Nachfolgers, hilfsweise dessen Ersteller. Der nicht öffentlich ausführbare
DB-Trigger prüft Empfängerrechte erneut und bindet die Nachricht ausschließlich
an den Nachfolgermandanten. Verdeckte Vorgängernamen und Kennungen werden nicht
in Titel oder Text aufgenommen. Die vorhandene Notification-RLS schützt den
späteren Abruf auch nach einem Rechteentzug.

Persönliche Bescheidantworten und Feedback mit ein bis zwei Sternen verwenden
den bestehenden write-only Typ REQUEST_RESPONDED mit der gebundenen Anforderung.
Eine eng gebundene DB-Funktion liefert nur für den adressierten aktiven Kontakt
aktuell zugängliche interne Empfänger: Hauptbearbeiter, hilfsweise Ersteller,
danach Admin/Partner. Nachrichtentext und Bewertung stehen nicht im Hinweis.
Der neue Kanal ist in `docs/development/module/workflow-expansion.md` und der
Migration `20260831110000_workflow_expansion` beschrieben; die Datenbankabnahme
dieser Erweiterung bleibt gesondert nachzuweisen.

Der Status bleibt teilweise, weil noch kein vollständiges Inventar aller
heutigen Producer sowie Mail-/n8n-Austritte vorliegt. Die Migration und ihre
Replay-/DB-Regressionen sind technisch nachgewiesen. Die RLS-Schicht
klassifiziert nur die hinterlegte Fachressource; Freitexttitel und Body werden
nicht inhaltlich auf unnötige Geheimnisse geprüft. Der write-only Portal-Pfad
ist derzeit absichtlich auf `APPOINTMENT_REQUESTED`, `REQUEST_RESPONDED`,
`CLIENT_MASTER_CHANGE_REQUEST` und `GWG_ONBOARDING_SUBMITTED` mit ihren jeweils
festen Ressourcentypen begrenzt; ein neuer Portal-Producer braucht eine
bewusste Migration und einen DB-Nachweis.

`PORTAL_INBOX_ACTIVITY` erweitert diese allgemeine Liste nicht. Der Typ besitzt
einen eigenen, inhaltsneutralen DB-Einstieg und ein zusätzliches Permission-
Gate. Damit bleibt die ältere Positivliste unverändert geschlossen.

## Fachliche Prüffragen

- Welche Notifications dürfen tatsächlich kanzleiweit statt gezielt sein?
- Sind alle mandantenbezogenen Ressourcentypen vollständig klassifiziert?
- Müssen E-Mail- und n8n-Pfade dieselbe aktuelle Revalidierung verwenden?
- Welche Freitextdaten sind in Titel und Body zulässig?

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

`reminders-daily.test.ts` belegt den Rückfall für eine Wiedervorlage und einen
Pendelordner eines deaktivierten Mitarbeiters und den Kontrollfall ohne
Rückfall.

Seit F6 prüft `reminders-daily.test.ts` die Bedingung `NUR_PERSONAL` bei
internen Wiedervorlagen; `nur-personal-db.test.ts` belegt gegen PostgreSQL,
dass die Sammelprüfung der Worker-Empfänger ein Prüferkonto wie die
Einzelprüfung ausschließt, und `personenlisten-nur-personal.test.ts` führt die
Empfänger-Einstiege im Struktur-Guard.
