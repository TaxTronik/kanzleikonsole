---
id: PORTAL-INBOX-SUBMISSION-001
title: Mandantenpost technisch entgegennehmen und erst nach Kanzleientscheidung ablegen
domain: dokumente-und-aufbewahrung
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation und Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Der opt-in Mandantenposteingang trennt private Uploadentwürfe, technisch
    abgesendete Nachrichten, gescannte Staging-Anlagen und eine spätere
    Kanzleientscheidung. Vor ausdrücklicher Annahme entsteht kein Document;
    die Annahme klassifiziert und teilt das fertige Dokument mandantenweit.
    Die Nachrichtenretention ist organisatorisch zu dokumentieren; eine
    fachliche oder rechtliche Freigabe steht weiterhin aus.
sources:
  - kind: product_documentation
    citation: Sicherer Mandantenposteingang, Technik und offene Betriebsentscheidungen
    path: docs/development/module/portal-inbox.md
    checked_at: '2026-09-01'
    primary: true
code_refs:
  - apps/web/src/app/staff/(protected)/dashboard/page.tsx
  - apps/web/src/app/staff/(protected)/dashboard/actions.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets/my-work-basket.tsx
  - apps/web/src/server/dashboard/my-day.ts
  - apps/web/src/server/work/basket.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260901000000_portal_inbox_enums/migration.sql
  - packages/db/prisma/migrations/20260901001000_portal_inbox/migration.sql
  - packages/db/prisma/migrations/20260901002000_portal_inbox_notifications/migration.sql
  - packages/db/prisma/migrations/20260901003000_portal_inbox_receipts/migration.sql
  - packages/db/prisma/migrations/20260901004000_portal_inbox_scope_forward/migration.sql
  - packages/db/prisma/migrations/20260901006000_portal_inbox_resume_and_routing/migration.sql
  - packages/db/prisma/migrations/20260901007000_portal_inbox_assignee_refresh/migration.sql
  - packages/db/prisma/migrations/20260901008000_portal_inbox_reject_pending_acceptance/migration.sql
  - packages/db/prisma/migrations/20261222103000_portal_inbox_guard_draft_lifecycle/migration.sql
  - packages/db/prisma/migrations/20261222103001_portal_inbox_reply_lock_and_assignment/migration.sql
  - packages/db/prisma/migrations/20261222103003_portal_inbox_unversioned_staging/migration.sql
  - apps/web/src/server/settings/portal-features.ts
  - apps/web/src/server/inbox/access.ts
  - apps/web/src/server/inbox/portal-mutations.ts
  - apps/web/src/server/inbox/read-state.ts
  - apps/web/src/server/inbox/queries.ts
  - apps/web/src/server/inbox/search.ts
  - apps/web/src/server/inbox/staging-upload.ts
  - apps/web/src/server/inbox/accept-attachment.ts
  - apps/web/src/server/documents/resumable-upload.ts
  - packages/storage/src/service.ts
  - apps/web/src/server/inbox/attachment-delivery.ts
  - apps/web/src/server/inbox/client-notification.ts
  - apps/web/src/server/inbox/release-assignments.ts
  - apps/web/src/server/audit/labels.ts
  - apps/web/src/app/portal/(protected)/inbox/actions.ts
  - apps/web/src/app/portal/(protected)/inbox/mark-read.tsx
  - apps/web/src/app/portal/(protected)/inbox/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/inbox/actions.ts
  - apps/web/src/app/staff/(protected)/inbox/controls.tsx
  - apps/web/src/app/staff/(protected)/inbox/attachment-review.tsx
  - apps/web/src/app/staff/(protected)/inbox/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/admin/users/actions.ts
  - apps/web/src/app/portal/(protected)/inbox/composer.tsx
  - apps/worker/src/jobs/portal-inbox-cleanup.ts
  - apps/worker/src/jobs/storage-orphan-cleanup.ts
  - apps/web/src/server/inbox/staff-mutations.ts
  - apps/web/src/server/fibu/taxone/rueckfragen.ts
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/migrations/20261230233300_analysen_und_stapel_je_anweisung/migration.sql
  - packages/db/prisma/rollback/20261230233300_analysen_und_stapel_je_anweisung.sql
  - packages/db/prisma/sql/functions/app.portal_inbox_recipients(uuid).sql
  - apps/web/src/server/portal/staff.ts
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/page-work-basket.test.tsx
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/my-work-basket.test.tsx
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/actions.test.ts
  - apps/web/src/server/dashboard/__tests__/my-day.test.ts
  - apps/web/src/server/work/__tests__/basket.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - packages/db/src/__tests__/rls-cross-tenant.test.ts
  - apps/web/src/server/settings/__tests__/portal-features.test.ts
  - apps/web/src/app/__tests__/prisma-client-guard.test.ts
  - apps/web/src/server/inbox/__tests__/idempotency.test.ts
  - apps/web/src/server/inbox/__tests__/read-state.test.ts
  - apps/web/src/server/inbox/__tests__/constants.test.ts
  - apps/web/src/server/inbox/__tests__/staging-upload.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment.test.ts
  - apps/web/src/server/inbox/__tests__/rejection.test.ts
  - apps/web/src/server/inbox/__tests__/angriff-portal-fremde-datei-db.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
  - apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification.test.ts
  - apps/web/src/server/inbox/__tests__/queries.test.ts
  - apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts
  - apps/web/src/server/inbox/__tests__/staff-assignment-db.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification-db.test.ts
  - apps/web/src/app/staff/(protected)/inbox/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/inbox/__tests__/attachment-review.test.tsx
  - apps/web/src/app/staff/(protected)/inbox/__tests__/controls.test.tsx
  - apps/web/src/app/staff/(protected)/inbox/__tests__/thread-page.test.tsx
  - apps/web/src/app/portal/(protected)/inbox/__tests__/thread-page.test.tsx
  - apps/web/src/app/portal/(protected)/inbox/__tests__/actions.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts
  - apps/web/src/server/documents/__tests__/resumable-upload.test.ts
  - packages/storage/src/__tests__/object-version.test.ts
  - apps/e2e/tests/18-portal-inbox.spec.ts
  - apps/e2e/tests/inbox-composer-state.spec.ts
  - apps/e2e/tests/inbox-read-state.spec.ts
  - apps/web/src/server/fibu/taxone/__tests__/rueckfragen.test.ts
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
  - packages/db/src/__tests__/angriff-kontakt-dokumente.test.ts
feature_refs:
  - docs/development/module/portal-inbox.md
related_rules:
  - ACCESS-TENANT-RLS-001
  - ACCESS-STAFF-PERMISSION-001
  - ACCESS-NOTIFICATION-RECIPIENT-001
  - ACCESS-SEARCH-SCOPE-001
  - CLIENT-MANDATE-LIFECYCLE-001
  - DOC-PORTAL-SHARING-001
  - DOC-UPLOAD-JOURNAL-001
  - DSGVO-OPERATIONAL-RETENTION-001
  - AUDIT-HASH-CHAIN-001
tags:
  - portal
  - posteingang
  - staging
  - virenpruefung
  - mandantenkommunikation
---

# PORTAL-INBOX-SUBMISSION-001 — Mandantenpost technisch entgegennehmen und erst nach Kanzleientscheidung ablegen

## Kurzfassung

Eine abgesendete Portalnachricht ist ein technischer Eingang, keine fachliche
Annahme, Fristbestätigung, Vollständigkeitsbestätigung oder Erledigung einer
Anforderung. Anlagen bleiben bis zur ausdrücklichen Entscheidung einer
berechtigten Kanzleiperson in einem getrennten Staging-Bestand. Erst eine
Annahme darf ein zugeordnetes `Document` erzeugen. Diese ausdrückliche
Staff-Entscheidung klassifiziert das Dokument und gibt es nach vollständig
erfolgreicher Persistierung auf Mandantenebene frei; bis dahin bleibt es privat.

## Wann gilt die Regel?

Die Regel gilt nur, wenn `portal.features.clientInbox` ausdrücklich `true` ist.
Datei-Uploads verlangen zusätzlich, dass der allgemeine Portal-Dateiupload nicht
deaktiviert ist. Sie gilt für neue Threads, Antworten, Uploadentwürfe,
Staging-Anlagen, Kanzleientscheidungen, Lesestände und zugehörige interne
Benachrichtigungen.

## Benötigte Angaben

- aktueller Tenant, Mandant und aktiver Portal-Kontakt
- aktives, nicht anonymisiertes und nicht beendetes Mandat
- Betreff, Themenkategorie und unveränderlicher Nachrichtentext
- je Mutation eine UUID zur autor- und mandantengebundenen Idempotenz
- je Uploadbatch Zweck, Ersteller, Ablaufzeit und kanonischer Manifest-Hash
- je Anlage Originalname, MIME-Typ, Größe, SHA-256, Storage-Identität und Position
- Scannerstatus sowie getrennte Kanzleientscheidung
- bei Annahme das tatsächlich erzeugte, mandantengleiche Dokument

## Entscheidungslogik

| Wenn                                                      | Dann                                                                                                                                   | Produktgrenze                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Feature nicht ausdrücklich aktiv                          | Zugriff und Mutation verweigern                                                                                                        | opt-in und fail-closed                                           |
| Uploadbatch ist `OPEN`                                    | nur der Ersteller darf ihn sehen oder verändern                                                                                        | Entwurf ist kontaktprivat                                        |
| Anlage ist noch `PENDING` oder nicht vollständig gebunden | Nachricht nicht damit absenden                                                                                                         | ungeprüfte Bytes werden nicht eingereicht                        |
| alle Anlagen sind `CLEAN` und Manifest stimmt             | Batch atomar an genau eine Nachricht binden und `CONSUMED` setzen                                                                      | technische Integrität, keine fachliche Annahme                   |
| Thread ist abgesendet                                     | alle aktiven Kontakte desselben Mandanten dürfen ihn sehen                                                                             | mandantenweite Kommunikation                                     |
| Kanzleimitarbeiter greift zu                              | `PORTAL_INBOX_MANAGE` und aktueller Mandantenzugriff kumulativ verlangen                                                               | Einzelrecht erweitert keinen Mandantenzugriff                    |
| Anlage wird mit Titel und aktivem Dokumenttyp angenommen  | Schutzstufe, Storage und Retention serverseitig ableiten, `acceptedDocumentId` binden und das fertige Dokument mandantenweit freigeben | Staging und Archiv bleiben getrennt; keine Client-Klassifikation |
| Anlage wird abgelehnt                                     | nur neutralen Reason-Code und ungefährliche Metadaten im Portal zeigen; Download sperren                                               | keine Storage-/Scannerinterna offenlegen                         |
| Anlage ist blockiert                                      | Portal-Bytezugriff immer verweigern; Eintrag aus der sicheren Projektion ausblenden                                                    | Malware-/Prüfdetails bleiben intern                              |
| Thread oder Nachricht wird wiederholt angelegt            | Mutation-ID, Nutzdaten und pseudonyme Batchbindung müssen exakt dem ersten Submit entsprechen; sonst verweigern                        | Retry erzeugt weder zweiten Thread noch still verlorene Anlagen  |

## Ausnahmen und Grenzfälle

Die Annahme einer Anlage klassifiziert sie nicht automatisch nach
Aufbewahrungs-, Steuer-, GwG- oder GoBD-Regeln. Absenderangaben und Dateinamen
sind keine verifizierte Sachverhalts- oder Dokumenttypbestimmung. Das Produkt
verspricht keine synchrone Bearbeitung und leitet aus dem Eingang keine Frist ab.

Erledigt die Kanzlei einen Verlauf, während der Mandant noch eine Antwort
vorbereitet, lässt sich der Entwurf nicht mehr absenden. Verwerfen und Ablaufen
bleiben möglich.

Verliert die zugewiesene Person Konto, Recht oder Mandantenzugriff, bleibt der
Verlauf für alle anderen Berechtigten bearbeitbar; ein offener Verlauf gehört
dann in den Teamkorb. Ein erledigter Verlauf behält die damals zugewiesene
Person als Nachweis. Eine neue Zuweisung setzt immer aktuellen Zugriff voraus.

Eine unterbrochene Übernahme wird nur mit Titel und Dokumenttyp des ersten
Versuchs fortgesetzt oder durch Ablehnung beendet.

Ein abgelehnter Eintrag darf über die sichere Quittungsprojektion einen
kanonischen, neutralen Reason-Code zeigen. Freitextbegründungen, Hashes,
Storage-Keys, Bucketnamen, Scannerdiagnosen und blockierte Objekte gehören nicht
in diese Portalprojektion. `REJECTED` und `BLOCKED` sind niemals downloadbar.
Eine blockierte Datei erscheint nur mit Name, Größe und „Virenprüfung nicht bestanden“,
damit der Mandant weiß, dass sie die Kanzlei nicht erreicht hat.

## Beispiele

### Normalfall

Ein aktiver Kontakt lädt zwei Dateien hoch. Beide werden sauber gescannt, das
kanonische Manifest stimmt und die Nachricht wird einmalig abgesendet. Ein
zweiter aktiver Kontakt desselben Mandanten sieht den Thread. Eine
Kanzleiperson nimmt eine Anlage an und lehnt die andere mit einem neutralen Code
ab; nur die angenommene Anlage wird mit einem neu erzeugten Dokument verbunden.

### Grenzfall

Der Client wiederholt die Thread-Mutation nach einem Timeout mit derselben
Mutation-ID. Die autor-, tenant- und mandantengebundene Eindeutigkeit liefert
den bestehenden Vorgang statt einen zweiten Thread anzulegen. Eine Anlage mit
abweichendem Manifest oder offenem Scannerstatus kann nicht konsumiert werden.

## Umsetzung in TaxTronik

Das Dashboard-Widget „Mein Arbeitskorb“ verwendet dieselbe persönliche
Arbeitskorbabfrage wie die eigenständige Seite. Mandantenpost wird nur mit
aktivem `clientInbox`-Opt-in, `PORTAL_INBOX_MANAGE`, aktueller persönlicher
Zuständigkeit und bestehendem Mandantenzugriffsfilter geladen. Team-Eingänge
bleiben im Teamkorb. Beim Hinzufügen des Widgets liest
`readPortalFeaturesTx` die unveränderten Feature-Defaults und Werte innerhalb
der vorhandenen Tenant-Transaktion; der bisherige Reader bleibt ein Wrapper.
Diese Anzeige ändert weder die Eingangs- noch die Annahmeentscheidung.

Staff- und Portalantwortformulare binden das Formelement vor asynchronen
Aufrufen. Erst ein bestätigter Speichererfolg leert den Nachrichtentext und
im Portal zusätzlich den nativen Dateieingang und den Dateiauswahlzustand;
erst dann beginnt eine neue Mutation. Ein Fehler erhält den Entwurf,
die Mutation-ID und bereits gebundene Uploadmarker für den Retry und zeigt
eine allgemeine Fehlermeldung. Während des Sendens bleiben die Eingaben
gesperrt. Eine erfolgreich gespeicherte Antwort mit E-Mail-Warnung gilt als
Speichererfolg; die Warnung bleibt sichtbar. Serverzugriff, Idempotenzvertrag,
fachliche Annahme und Versandentscheidung ändern sich dadurch nicht.

Die Portal-Lesebestätigung übermittelt den tatsächlich angezeigten
Nachrichtenzeitstand. Eine zwischen Seitendarstellung und Bestätigung neu
eingegangene Antwort bleibt dadurch ungelesen. Der Server verlangt einen gültigen
Zeitwert und begrenzt ihn auf den aktuellen Nachrichtenstand des zugänglichen
Verlaufs. Ein bedingtes atomisches Upsert schreibt den kontaktgebundenen Lesestand
nur vorwärts; verspätete oder identische Bestätigungen sind ein No-op und
respektieren den bestehenden monotonen Datenbank-Guard. Zeigt ein Refresh neuere
Nachrichten desselben Verlaufs an, bestätigt der Effekt diesen neuen Stand.
Der Lesemarker ist keine fachliche Bearbeitungs- oder Fristbestätigung.

Die Quellenabfrage begrenzt zunächst jede aktive persönliche Quelle separat.
Der Arbeitskorb sortiert diese Kandidaten und die freigeschalteten Erweiterungen
gemeinsam nach den bestehenden Fälligkeitsgruppen und begrenzt erst danach die
Ergebnisliste. Viele ältere Telefonzettel verdrängen dadurch keine überfälligen
Aufgaben schon vor der Priorisierung. Die chronologische My-Day-Ansicht behält
ihr bisheriges gemeinsames Limit; Zuständigkeits-, Modul- und Zugriffsfilter
bleiben unverändert.

`PortalInboxUploadBatch` und `PortalInboxAttachment` bilden den Staging-Bestand.
Die Attachment-Zeile besitzt vor Beginn einer Annahme kein Dokument. Der
zweiphasige Übernahmepfad darf das erzeugte, noch ungeteilte PENDING-Dokument
als Resume-Reservierung binden; `decision` bleibt dabei `PENDING_REVIEW` und
wechselt erst nach sauberem Object-Commit und Version-Finalisierung auf
`ACCEPTED`. Trigger schützen Scope, Autoridentität, Statusübergänge, Limits,
Hash-/Storageidentität, Manifestbindung und Dokumentannahme auch gegenüber
privilegierten Anwendungspfaden. Fünf Inbox-Tabellen nutzen `ENABLE` und
`FORCE ROW LEVEL SECURITY` mit actor- und mandantengebundenen Policies.

Der Attachment-Lock bleibt beim Annahmepfad von der letzten Fachprüfung über
Object-Recovery beziehungsweise PUT bis zur CLEAN-/ACCEPTED-Finalisierung
bestehen. Eine parallele Ablehnung gewinnt dadurch vollständig vor dem
Object-Write oder sieht danach den terminalen Annahmestatus. Ist eine frühere
Annahme nach der PENDING-Reservierung unterbrochen, darf der enge DB-Abbruch nur
ein ungeteiltes Dokument desselben Tenant-/Mandanten-/Hash-Scope mit exakt einer
PENDING-Version ohne Storage-Version lösen. Er journalisiert die feste
Storage-Identität, entfernt Version und leeres Dokument und setzt die Anlage in
derselben Transaktion auf `REJECTED`. CLEAN-, Mehrversions-, Hash- oder
Scope-Abweichungen bleiben unverändert und führen zum vollständigen Rollback.

Portal-Thread-Inserts bestimmen den Assignee ausschließlich im DB-Guard: genau
ein aktuell berechtigter Hauptbearbeiter wird gesetzt, andernfalls `NULL` für
den Teamkorb. Verliert ein bestehender Assignee vor einer späteren
Mandantennachricht seinen Zugriff, wird nur dieser stale Wert auf den nun
eindeutigen Hauptbearbeiter oder den Teamkorb neu geroutet; die Zuweisung
vermittelt selbst keinen Zugriff.

Der Thread-Guard prüft den Zugriff von Assignee und Erledigendem nur beim
Anlegen und bei einer Änderung dieses Feldes. Antworten, Erledigen und
Wiederöffnen scheitern deshalb nicht mehr an einer früheren, inzwischen
unberechtigten Zuweisung; `reopenInboxThreadTx` löst sie dabei. Deaktivieren,
Rollen- und Rechteentzug in der Benutzerverwaltung geben offene Verläufe
unmittelbar nach dem gespeicherten Entzug über
`app.portal_inbox_release_stale_assignments` in den Teamkorb, in Abschnitten zu
50 und je Verlauf mit dem Audit-Eintrag `portal_inbox.thread_released`. Der
Entzug wartet so nicht auf laufende Antworten und scheitert nicht an ihnen. Der
Aufräumjob holt den Rest nach und wiederholt das alle sechs Stunden je Kanzlei
für Altbestand, Vertraulichkeit, geänderte Zuständigkeiten und Betriebswege; bis
dahin steht ein solcher Verlauf nur unter „Alle“. Das Zuweisungsfeld nennt eine
zugewiesene Person, die nicht mehr wählbar ist, mit dem Zusatz „ohne Zugriff“.

Portal-Kontakte haben auf Threads keine UPDATE-Policy. Unter RLS findet ein
`SELECT … FOR UPDATE` deshalb keine Zeile. Die Antwort sperrt den Verlauf über
`app.portal_inbox_lock_contact_thread`: Die Funktion prüft den aktuellen
Kontaktzugriff, sperrt genau eine Zeile des eigenen Mandanten und gibt nur
zurück, ob es sie gibt. So bleiben Antwort und gleichzeitiges Erledigen
serialisiert.

Die Kanzleiansicht zeigt zu einer unterbrochenen Übernahme Titel und Typ des
vorgemerkten Dokuments schreibgeschützt an; das Portal erhält sie nicht. Eine
Abweichung nennt beide Angaben. „Kann sicher fortgesetzt werden“ erscheint nur,
wenn ein vorgemerktes Dokument besteht und der Abbruch keinen eigenen
fachlichen Grund hat.

Ein Batch läuft als Produktdefault nach 24 Stunden ab, enthält höchstens zehn
Dateien, höchstens 25 MiB je Datei und höchstens 100 MiB insgesamt. Dieser
Draft-Ablauf ist keine Aufbewahrungsfrist für abgesendete Kommunikation. Den
Ablaufzeitpunkt setzt allein die Datenbank ab Transaktionsbeginn; eine mit der
Uhr der Anwendung berechnete Frist läge stets knapp über der geprüften Grenze.
Den offenen Zielverlauf eines Antwort-Entwurfs verlangt der Guard nur beim
Anlegen und beim Absenden.

Je Kontakt sind höchstens drei Entwürfe gleichzeitig offen. Ein neuer Entwurf
verwirft bei erreichtem Limit den ältesten ohne laufenden Upload, mit
Audit-Eintrag. Seine Dateien merkt der Aufräumjob nach 24 Stunden zum Löschen vor
(30. Dezember 2026, ungeprüfter Entwurf). Laden in allen drei
Entwürfen noch Dateien, nennt die Meldung die Grenze von 24 Stunden. Fehlt der
Entwurf einer noch offenen Seite, weil er ersetzt wurde oder abgelaufen ist,
überträgt erneutes Senden die Dateien in einem neuen Entwurf. Nimmt der
Server eine Datei nicht an, nennt das Dateifeld Datei und Grund ohne
Scannerdetails.

Der Bucket `general` ist erst seit dem 30. Dezember 2026 versioniert.
`storage_version_id` darf deshalb bei einer älteren sauberen Anlage fehlen; leer
darf sie nicht sein. Die Identität bilden Bucket,
eindeutiger Schlüssel, Größe und SHA-256, die jeder Leseweg prüft. Bis zur
Migration `20261222103003` verlangte die Datenbank eine Version und wies damit
jede saubere Anlage ab.

Nachtrag 30. Dezember 2026 (ungeprüfter Entwurf): Das Portal prüft Größe und Dateityp und legt eine
Anlage ungeprüft (`PENDING`) an; auf Viren prüft der Worker und trägt das Ergebnis ein
(`DOC-UPLOAD-JOURNAL-001`). Absenden ist schon vorher möglich. Bis dahin zeigen Kanzlei und Portal
„Virenprüfung läuft“; herunterladen und übernehmen lässt sich die Anlage erst danach. Eine
befallene oder unterwegs veränderte Anlage wird blockiert, auch wenn die Nachricht schon
abgesendet ist.

Die DB-Funktion `app.notify_portal_inbox_activity` ist ein enger, write-only
Pfad für interne Benachrichtigungen. Titel, Link und Ressourcenart werden in der
Datenbank abgeleitet; ein Portalakteur kann keine freien Notification-Inhalte
einschleusen. Die sichere Funktion
`app.portal_inbox_attachment_receipts` liefert für Portalquittungen nur
ungefährliche Metadaten und abgelehnte Reason-Codes. `getPortalInboxThreadTx`
zeigt damit jede Anlage der eigenen Nachricht: ungeprüfte und nicht bestandene mit dem
Prüfstand, abgelehnte mit dem Grund, jeweils ohne Download. Wird die Prüfung fertig,
während die Seite lädt, erscheint die Anlage als geprüft. Die Basistabelle bleibt für
ungeprüfte, abgelehnte und blockierte Dateien geschlossen.
Wer über eine neue Nachricht des Mandanten informiert wird, bestimmt
`app.portal_inbox_recipients` in der Datenbank (Nachtrag 28. Dezember 2026, ungeprüfter
Entwurf): die zugewiesene Person, sonst die Hauptbearbeiter, jeweils mit
`PORTAL_INBOX_MANAGE` oder als ADMIN/PARTNER und mit aktuellem Mandantenzugriff, sonst
ADMIN/PARTNER. Der Kontakt liest dafür weder Rechte noch Rollen; die Auswahl ist unverändert.
Namen von Kanzleipersonen im Verlauf löst `server/portal/staff.ts` auf, die Zuweisung zeigt
das Portal nicht.

Nachtrag 29. Dezember 2026 (ungeprüfter Entwurf): Zum mandantenweit sichtbaren Verlauf gehören
auch seine Anlagen. `loadPortalAttachment` liefert eine geprüfte Anlage deshalb jedem aktiven
Kontakt des Mandanten, nicht nur der einreichenden Person; ob die Sendung abgesendet ist, prüft
die Policy der Anlage. Bis dahin verband die Abfrage zusätzlich den Entwurf, den nur sein eigener
Kontakt lesen darf, und der angezeigte Link anderer Kontakte endete mit „nicht gefunden“. Eine
übernommene Anlage bietet das Portal nur an, solange das Dokument freigegeben und nicht gelöscht
ist (`DOC-PORTAL-SHARING-001`); sonst steht sie ohne Link als nicht herunterladbar im Verlauf.

### Rückfragen aus taxone (Nachtrag 18. Dezember 2026, E3)

Ungeprüfter Entwurf (Freigabe E3.1, Befund K-T01; `FIBU-DIENST-001`). Eine Frage der Mandantin im
taxone-Bereich des Portals wird ein Thread dieses Postfachs: `createPortalInboxThreadTx` legt ihn
mit der vorgegebenen ID an, die fibu für die Frage vergeben hat (Mutation-ID gleich dieser ID,
Betreff „Frage: …“, Thema Dokumente bei Belegbezug, sonst Allgemein), mit denselben Prüfungen und
derselben internen Benachrichtigung wie jeder neue Thread. Die Antwort der Kanzlei in der
Mandantenakte schreibt `replyInboxThreadTx` unter der Nachrichten-ID, die fibu vorher vermerkt hat;
das verlangt wie der Posteingang das Recht für Mandantenpost und einen offenen Thread. Eine
Rücknahme endet mit einem festen Vermerk der Mandantin im Thread. Ohne eingeschaltetes
Nachrichtenfach gibt es keine Fragen. Eine Antwort direkt im Posteingang setzt den Vermerk in fibu
nicht.

Nachtrag 23. Dezember 2026 (K-T01, ungeprüfter Entwurf): Auch „Ihre Kanzlei fragen“ zu einer Buchung
vom Kontoauszug legt einen solchen Thread an, Thema Allgemein, mit den Angaben der Buchung als
Nachricht der Mandantin. Entsteht kein Thread, bleibt in fibu keine Frage offen. Der Vermerk einer
Rücknahme und der Hinweis an die Kanzlei entstehen je Frage einmal, auch wenn zwei Tabs oder zwei
Personen dieselbe Frage zurücknehmen (`rueckfragen-db.test.ts`).

## Bekannte Abweichungen und Grenzen

Die Datenbankgrenzen und RLS-Fälle sind implementiert und getestet. Der
Anwendungspfad ergänzt serverseitige Actions, resumierbare Storage-Kompensation,
neutrale E-Mail-Hinweise, einen vor dem Provideraufruf dauerhaft committeden
Mail-Claim und transaktionale Idempotenz-Locks. Die pseudonyme Batchbindung wird
zusammen mit dem erfolgreichen Submit in der Auditkette festgehalten, sodass
eine wiederverwendete Mutation-ID mit abweichenden Anlagen fail-closed
scheitert. Offene Entwürfe werden nach 24 Stunden bereinigt: Ein nie
abgesendeter `CLEAN`/`PENDING_REVIEW`-Anhang eines `EXPIRED`- oder
`DISCARDED`-Batches wird über das Orphan-Journal vorgemerkt; ein `CONSUMED`-
Batch oder eine gesetzte Nachrichtenbindung ist vom Draft-Pfad ausgeschlossen.
Abgelehnte oder blockierte Bytes werden nach sieben Tagen über das
Orphan-Journal nachweisbar gelöscht. Der Cleanup arbeitet
je Tenant unter `SYSTEM`-Kontext und schließt jede bereits journalisierte
Storage-Identität vor der Batchbegrenzung aus. Scheitert ein Tenant oder eine
Anlage, laufen die übrigen weiter; der Lauf endet danach als fehlgeschlagen. Bei einem mindestens 24 Stunden
alten, terminalen Draft-Intent bestätigt der Recovery-Pfad zunächst das Fehlen
der Bytes; erst dann entfernt dieselbe Tenant-Transaktion den kontaktprivaten,
nie abgesendeten Intent und schreibt einen inhaltsfreien Auditnachweis. Beide
Werte sind technische Defaults und keine gesetzlichen Fristen. Für abgesendete
Nachrichten ist ein Kanzleiwert konfigurierbar und vor Aktivierung
organisatorisch zu dokumentieren; eine automatische Nachrichtenlöschung oder
ein allgemeines Legal-Hold-Modell ist bewusst noch nicht implementiert.

Ein Orphan-Journal ohne bekannte Storage-Version wird nicht mit einem bloßen
Delete-Marker als physisch gelöscht quittiert. Der gemeinsame Cleanup muss
zuerst genau eine Hash-/Größen-identische Objektversion recovern und deren ID
dauerhaft am Journal binden. Bei Dateien aus der Zeit, als `general` nicht versioniert
war, ist das die Null-Version des Object Stores mit der ID `null`. Fehlende oder mehrdeutige
Versionsnachweise bleiben als wiederholbarer Fehler offen und erzeugen keinen
Löschabschluss.

## Fachliche Prüffragen

- Wann gilt ein technischer Eingang organisatorisch als gesichtet und wie wird das überwacht?
- Welche neutralen Ablehnungs-Codes sind verständlich und ohne Sicherheitsleck zulässig?
- Wie lange bleiben abgesendete Nachrichten, Quittungen und abgelehnte Anlagen erforderlich?
- Welche Dokumentart, Schutzstufe und Portalfreigabe darf bei Annahme gewählt werden?
- Welche Ersatzkommunikation gilt bei gesperrter, zu großer oder nicht prüfbarer Datei?
- Welche Audit-Ereignisse sind für Einreichung, Annahme, Ablehnung und Download erforderlich?

## Technische Nachweise

Die Dashboard-Regressionen prüfen die persönlichen Arbeitskorbquellen, die
begrenzte Vorschau und die Übergabe der Mandantenzugriffsfilter. Sowohl beim
ersten Rendern als auch beim Hinzufügen wird Mandantenpost nur nach Feature-
und Berechtigungsprüfung zugeschaltet. Der Feature-Reader-Test belegt die
Wiederverwendung der bestehenden Transaktion bei unveränderten Defaults.

Die Loader-Regressionen belegen die Fälligkeitspriorisierung vor der gemeinsamen
Begrenzung bei 1, 20, 100 und 200 Einträgen mit überfüllter Telefonzettelquelle.
Sie erhalten zugleich die chronologische Begrenzung der My-Day-Ansicht und
prüfen die unveränderten Zuständigkeits-, Modul- und Mandantenzugriffsfilter.

Die Browserregression prüft verzögerte Staff- und Portalantworten, das Leeren
nach Erfolg auch auf unveränderter Threadroute, ausbleibenden erneuten Upload
der vorherigen Anlage und den unveränderten Retryzustand bei Server- oder
Netzwerkfehlern. Sie prüft den Grund einer abgewiesenen Datei, die erneute
Übertragung nach einem ersetzten oder abgelaufenen Entwurf, außerdem gesperrte Eingaben während des Sendens und
sichtbare E-Mail-Warnungen nach bestätigter Speicherung.

Die Lesestand-Regressionen prüfen den Zeitstand über den Action-Vertrag,
zwischenzeitlich neu eingegangene Antworten, die Begrenzung zukünftiger Angaben,
fehlende oder ungültige Werte sowie entzogene Identität und fremde Verläufe.
Echte PostgreSQL-Aufrufe belegen parallele, verspätete und identische Bestätigungen
ohne Rückschritt und den unveränderten Schutz fremder Kontakte. Der Browsertest
prüft Mount und Refresh desselben Verlaufs mit verzögerten Bestätigungen; ein
unveränderter Zeitstand löst keinen weiteren Effekt aus.

Der Datenbanktest belegt kontaktprivate Entwürfe, mandantenweite abgesendete
Threads, kumulativen Staff-Zugriff, sofortigen Rechteentzug, Cross-Tenant- und
Cross-Client-Sperren, unveränderliche Uploadidentität, Manifest- und
Idempotenz-Gates, abgelehnte Safe-Projection, blockierte Downloads sowie die
write-only Benachrichtigung. Zusätzlich prüfen sie den atomaren Abbruch einer
PENDING-Annahmereservierung, fail-closed Scope-/Hash-/Mehrversionsabweichungen
und die Serialisierung einer parallelen Annahme gegen Ablehnung. Diese
Nachweise bestätigen keine fachliche
Bearbeitung, gesetzliche Aufbewahrung oder Kanzleifreigabe.

Vier DB-Suiten führen die echten Actions und Dienste gegen PostgreSQL aus, die der Kanzlei als
`taxtronik_app`, die des Portals als `taxtronik_portal`: neues Anliegen und Antwort mit Anlagen, Warten auf eine laufende
Kanzleiaktion, Verwerfen nach dem Erledigen und Ersetzen verlassener Entwürfe im
Kontakt-Kontext, dazu der Abruf einer Anlage durch die einreichende Person, einen anderen Kontakt
desselben Mandanten und einen fremden (`portal-flow-db.test.ts`); Antworten, Erledigen, Wiederöffnen und Rückgabe in
den Teamkorb nach Konto-, Rollen- und Rechteentzug
(`staff-assignment-db.test.ts`); Übernahme je Schutzstufe und Fortsetzen einer
unterbrochenen Übernahme sowie Link und Abruf der übernommenen Anlage vor und nach dem Entzug der
Portalfreigabe (`accept-attachment-db.test.ts`); abgelehnter E-Mail-Hinweis samt Journal, Hinweis
und Wiederholung (`client-notification-db.test.ts`). Object Store und Mailserver
sind darin ersetzt, der Abschluss durch den Worker ist nachgestellt. `18-portal-inbox.spec.ts` sendet Anlagen über den echten Scanner
und Object Store. `portal-inbox-cleanup-db.test.ts` belegt den Ablauf von
Entwürfen zu erledigten Verläufen und die Trennung der Kanzleien im Fehlerfall.
