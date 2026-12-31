---
id: CLIENT-MANDATE-LIFECYCLE-001
title: Mandatsende auditieren und als nachgelagerten Workflow-Anker verwenden
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Mandats- und Aufbewahrungsorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    ADMIN/PARTNER können das aktuelle Mandatsende setzen oder zurücknehmen;
    beide Änderungen werden auditiert und steuern GwG-/DSGVO-Queues sowie
    einzelne Neuanlage-Gates. Portal-Sessions und Profilwechsel prüfen nun
    zusätzlich das wirksame Mandatsende. Offene GwG-Einladungen werden mit dem
    Mandatsende widerrufen. Ein einheitlicher Schreib- und
    Wiederaufnahme-Backstop für sämtliche Fachmodule bleibt außerhalb dieses Gates.
sources:
  - kind: product_documentation
    citation: DSGVO-Konzept, Mandatsende und nachgelagerte Anonymisierung
    path: docs/compliance/dsgvo-konzept.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 66 Abs. 1 bis 4 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__66.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: Art. 5 Abs. 1 Buchst. e sowie Art. 17 Abs. 1 und 3 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/page.tsx
  - packages/config/src/retention-calendar.ts
  - apps/web/src/app/api/portal/ical/[token]/route.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
  - apps/web/src/server/dsgvo/client-retention.ts
  - apps/web/src/server/auth/portal.ts
  - apps/web/src/server/auth/portal-profiles.ts
  - apps/web/src/app/staff/(protected)/poa/actions.ts
  - apps/web/src/server/inbox/access.ts
  - packages/db/prisma/migrations/20260901001000_portal_inbox/migration.sql
  - packages/db/prisma/migrations/20260723000000_iter73_client_mandate_ended_at/migration.sql
  - apps/web/src/server/poa/create-poa.ts
  - apps/web/src/server/mandate-expansion/offboarding.ts
  - apps/web/src/server/gwg-onboarding/invite-lifecycle.ts
  - apps/web/src/server/gwg/open-invites.ts
  - apps/web/src/server/gwg-onboarding/invite-binding.ts
  - apps/web/src/server/gwg/check-decisions.ts
  - apps/worker/src/jobs/gwg-expiry-check.ts
  - apps/worker/src/jobs/poa-expiry-check.ts
  - apps/worker/src/jobs/tax-deadline-notification.ts
  - packages/tax/src/materialize.ts
  - apps/web/src/server/tax-deadlines/umplanung.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/page.tsx
  - apps/web/src/server/n8n/operations.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/sql/functions/app.portal_profiles().sql
  - packages/db/prisma/migrations/20261231100050_portalsitzung/migration.sql
test_refs:
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx
  - apps/web/src/app/api/portal/ical/[token]/__tests__/route.test.ts
  - apps/web/src/server/auth/__tests__/session-renewal.test.ts
  - apps/web/src/server/auth/__tests__/portal-anmeldung-db.test.ts
  - apps/web/src/server/auth/__tests__/portal-profiles-db.test.ts
  - apps/web/src/server/dsgvo/__tests__/client-retention.test.ts
  - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts
  - apps/worker/src/jobs/__tests__/poa-expiry-check-db.test.ts
  - apps/worker/src/jobs/__tests__/tax-deadline-materialize-db.test.ts
  - packages/tax/src/__tests__/materialize.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/page.test.tsx
  - apps/web/src/server/n8n/__tests__/operations-db.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-binding.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/service.test.ts
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/dsgvo-konzept.md
related_rules:
  - CLIENT-OFFBOARDING-001
  - DSGVO-MANDATE-ANONYMIZATION-001
  - GWG-RETENTION-DESTRUCTION-001
  - POA-SIGNER-RETENTION-001
  - POA-LIFECYCLE-001
  - TAX-DEADLINE-AUTOREQUEST-001
  - PORTAL-INBOX-SUBMISSION-001
tags:
  - mandatsende
  - wiederaufnahme
  - retention
---

# CLIENT-MANDATE-LIFECYCLE-001 — Mandatsende auditieren und als nachgelagerten Workflow-Anker verwenden

## Kurzfassung

TaxTronik speichert ein Mandatsende am Mandanten, protokolliert Setzen und
Zurücknehmen und nutzt den Zeitpunkt als Anker für Aufbewahrungs- und
Anonymisierungsvorschläge. Nach dem Mandatsende entstehen keine neuen
Steuertermine, automatischen Anforderungen und Erinnerungen; bestehende Einträge
werden nicht gelöscht. Eine Wiederaufnahme setzt den Wert auf null. Das Feld ist
derzeit kein einheitlicher terminaler Status für alle Fachmodule.

## Wann gilt die Regel?

Die Regel gilt für die manuelle ADMIN/PARTNER-Aktion am Mandanten und für
Funktionen, die `mandateEndedAt` ausdrücklich auswerten. Ob ein Auftrag
tatsächlich beendet oder wiederaufgenommen wurde, entscheidet die Kanzlei;
TaxTronik leitet dies nicht aus Kommunikation oder Aktenaktivität ab.

## Benötigte Angaben

- Mandant und Tenant
- berechtigte ADMIN/PARTNER-Person
- tatsächliches Auftrags- beziehungsweise Mandatsende
- Entscheidung über Wiederaufnahme
- offene Akten, Verfahren, Beweise und Spezialfristen
- bereits gestartete Retention- oder Redaktionsprozesse

## Entscheidungslogik

| Wenn                                                 | Dann                                                                           | Begründung                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------- |
| Mandat wird erstmals beendet                         | aktuellen Serverzeitpunkt speichern und auditieren                             | Produktanker für Folgeprozesse         |
| Mandatsende ist bereits gesetzt und erneut bestätigt | ursprünglichen gespeicherten Zeitpunkt behalten                                | Fristanker nicht unbemerkt verschieben |
| Mandat wird wieder aufgenommen                       | `mandateEndedAt` auf null setzen und Reopen auditieren                         | Folgequeues stoppen                    |
| Mandatsende fehlt                                    | keine mandatsende-basierte Anonymisierung anbieten                             | notwendiger Fristanker fehlt           |
| neues PoA-Objekt an beendetem Mandat                 | Neuanlage verweigern                                                           | konkret implementiertes Folge-Gate     |
| Portal-Session oder Profilwechsel trifft Mandatsende | Zugriff unabhängig vom noch vorhandenen Cookie verweigern                      | zentrale aktuelle Datenprüfung         |
| Inbox-Zugriff trifft Mandatsende oder Anonymisierung | neue Portal- und Staff-Nutzung verweigern                                      | aktueller Mandatszustand               |
| GwG-Einladung trifft Mandatsende oder Anonymisierung | offene Einladungen widerrufen, neue verweigern, vorhandenen Link ablehnen      | kein Onboarding ohne laufendes Mandat  |
| GwG-Prüfung oder Ausweis läuft nach Mandatsende ab   | Prüfung auslaufen lassen, nicht mahnen oder anfordern                          | keine Wiederholungsprüfung ohne Mandat |
| Tageslauf der Steuertermine trifft Mandatsende       | keine neuen Termine, Vorwarnungen, Anforderungen und Mails; Bestehendes bleibt | keine neue Arbeit ohne Mandat          |
| n8n fragt überfällige Anforderungen ab               | Anforderungen beendeter Mandate nicht liefern                                  | keine Erinnerung ohne Mandat           |
| Vollmacht läuft nach Mandatsende ab                  | Status und Nachweis weiterführen, nicht mahnen                                 | Ablauf ohne neuen Handlungsbedarf      |
| anderer Fachpfad prüft das Feld nicht                | keine Sperrwirkung behaupten                                                   | weiterhin abgegrenzter Scope           |

## Ausnahmen und Grenzfälle

Die ältere Stammdatenaktion setzt den Zeitpunkt der Bedienhandlung. Der separate
Offboarding-Vorgang erfasst ein bestätigtes Enddatum und eigene Nachweise.
Das Mandatsende schließt nicht pauschal offene Anforderungen. Offene
Steuertermine bleiben im Kontrollbuch stehen und werden regulär überfällig.
Bestehende
Portal-Cookies verlieren durch die aktuelle Mandatsprüfung ihren Zugriff.
Eine Wiederaufnahme nach bereits
erfolgter Vernichtung oder Anonymisierung stellt Daten nicht wieder her.

## Beispiele

### Normalfall

Ein ADMIN beendet das Mandat am tatsächlichen Endtag. Das Audit erhält
`client.mandate.end`; spätere GwG- und DSGVO-Queues berechnen ihre
Produktstichtage aus dem gespeicherten Jahr.

### Grenzfall

Das Mandat endete vor Monaten, wird aber erst heute im System markiert. Die
Software speichert heute und verschiebt damit den Produktstichtag. Das muss
vor einer Retention-Entscheidung fachlich korrigiert oder anderweitig
dokumentiert werden; die Action bietet keine Rückdatierung.

## Umsetzung in TaxTronik

Für die Fristberechnung zählt das Kalenderjahr des gespeicherten Mandatsendes
in Europe/Berlin. Die Zeit der Bedienhandlung kann kurz vor UTC-Mitternacht
bereits zum neuen deutschen Jahr gehören. Der DATE-Wert aus dem Offboarding
bezeichnet nach Übernahme um 00:00 UTC denselben Berliner Kalendertag.
Die Übergabeseite zeigt auch ein über die Stammdatenaktion gesetztes Mandatsende
mit seinem Berliner Kalendertag an.

Bestehende, von Portal-Cookies unabhängige iCal-Abonnements prüft
`app.portal_calendar` in derselben Abfrage, die den Inhalt liefert. Ein beendetes Mandat erhält dieselbe
404-Antwort wie ein ungültiges Token; Termine, Orte und Fristen werden nicht
mehr geladen. Portalsitzungen beendet die Datenbank mit dem Mandatsende
(`client_portal_sessions`, ACCESS-TENANT-RLS-001). Tests decken beide Zugriffswege
mit weiterhin aktiven Kontakten und vorhandenen Tokens ab.

`setMandateEndAction` ist ADMIN/PARTNER-beschränkt, prüft Mandantenzugriff und
schreibt Änderung plus Audit in einer Tenant-Transaktion. Die Retention-Helfer
berechnen aus dem Jahresende Stichtage. Der PoA-Anlagepfad sperrt beendet oder
anonymisiert markierte Mandate vor und während der unveränderbaren Ablage.

Der GwG-Ablauf-Job übergeht beendete und anonymisierte Mandate bei Warnungen,
Hinweisen und Ausweisanforderungen, die Dashboard-Kachel „GwG läuft bald aus“
und die n8n-Abfrage ablaufender Prüfungen führen sie nicht; der Statuswechsel
nach `EXPIRED` läuft weiter (GWG-REVERIFICATION-VALIDITY-001).

Stammdatenaktion und Offboarding-Abschluss widerrufen offene GwG-Einladungen in
derselben Transaktion wie das Mandatsende und auditieren den Grund „Mandat
beendet“. Ausstellen, Laden, Zwischenspeichern, Hochladen und Einreichen verlangen
zusätzlich ein laufendes Mandat (GWG-SELF-ONBOARDING-001). Eine Wiederaufnahme
belebt widerrufene Einladungen nicht. Eine GwG-Freigabe bleibt nach dem Mandatsende
möglich und setzt `allowActive`, damit sie nach einer Wiederaufnahme weiter gilt; eine
Begrüßungsmail mit Portal-Link geht dann nicht hinaus.

Ungeprüfter Entwurf (22. Dezember 2026): Der Tageslauf der Steuertermine legt für
beendete und anonymisierte Mandate nichts Neues an; die Seite mit dem Terminplan
weist bei beendetem Mandat darauf hin. Eine vorher vorgemerkte Mail
wartet und geht erst nach einer Wiederaufnahme hinaus. Die n8n-Abfragen liefern
für solche Mandate weder überfällige Anforderungen noch Mailkontakte. Der
Vollmachten-Job setzt weiter `EXPIRED` samt Nachweis, erzeugt aber keine
Ablaufwarnung und keinen Ablaufhinweis. Nach einer Wiederaufnahme gelten die
üblichen Abläufe; versäumte Hinweise werden nicht nachgeholt.

Der Inbox-Zugriffshelfer und die DB-Policies verlangen ebenfalls einen aktiven,
nicht anonymisierten und nicht beendeten Mandanten. Das sperrt neue Nutzung,
legt aber keine Löschung bereits abgesendeter Kommunikation fest.

## Bekannte Abweichungen und Grenzen

Die Umsetzung ist teilweise. Das bestätigte fachliche Enddatum gehört zum
eigenen Offboarding-Prozess; die alte Stammdatenaktion bleibt unverändert.
Es fehlen ein einheitlicher Mandatsstatus, ein zentraler Backstop für alle nachgelagerten
Schreibpfade und eine definierte Wiederaufnahme nach bereits begonnenen
Retentionmaßnahmen. `ADMIN/PARTNER` beweist keine Berufsträgerqualifikation.

## Fachliche Prüffragen

- Muss das tatsächliche, gegebenenfalls historische Enddatum erfassbar sein?
- Welche Portal-, Lese- und Schreibpfade müssen bei Mandatsende gesperrt bleiben?
- Welche offenen Vorgänge werden geschlossen, übertragen oder nur schreibgeschützt?
- Sollen Zeiträume vor dem Mandatsende, deren Frist erst danach abläuft, noch
  einen Steuertermin erhalten?
- Soll die Kanzlei nach dem Mandatsende über auslaufende Vollmachten informiert
  werden?
- Wann ist eine Wiederaufnahme trotz Retention- oder Redaktionsschritten zulässig?

## Technische Nachweise

Der Seitentest öffnet einen beendeten Mandanten mit gespeichertem Zeitpunkt
am 30. Juni um 22:00 UTC und prüft das angezeigte Enddatum 1. Juli.

Die Retention-Tests belegen die Stichtagsberechnung mit und ohne Mandatsende.
PoA-Actiontests belegen ein konkretes Neuanlage-Gate und dessen
Parallelitätsschutz. Ein durchgängiger Test sämtlicher Module existiert nicht;
deshalb bleibt der Status teilweise.

Datenbanktests stellen laufende, beendete, gesperrte und anonymisierte Mandate
nebeneinander: `tax-deadline-materialize-db.test.ts` für Termine, Anforderungen
und vorgemerkte Mails, `operations-db.test.ts` für die n8n-Abfragen,
`poa-expiry-check-db.test.ts` für den Vollmachtsablauf, `einladung-db.test.ts` für
Widerruf und Sperre der GwG-Einladungen auf beiden Wegen zum Mandatsende.

Die Portaltests belegen zusätzlich die Ablehnung vorhandener Sitzungen sowie
die Einschränkung der Profil- und Magic-Link-Auswahl auf nicht beendete Mandate
(`portal-anmeldung-db.test.ts`).
`portal-profiles-db.test.ts` prüft gegen PostgreSQL, dass `app.portal_profiles` beendete
und gesperrte Mandate weder anbietet noch als Ziel eines Wechsels annimmt.
