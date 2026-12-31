---
id: APPT-CLIENT-VISIBILITY-001
title: Mandanten nur Mandantentermine zeigen und mitteilen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Portalseite, Kalender-Abonnement und Mandanten-Mails lassen nur Termine der
    Art „Mandantentermin“ zu und lesen das Notizfeld nicht. Eine RLS-Policy
    begrenzt den Kontakt unabhängig von der Abfrage auf Mandantentermine des
    eigenen Mandanten und gibt ihm keine Schreibrechte auf Termine.
sources:
  - kind: product_documentation
    citation: Anwenderdokumentation Kalender, Abschnitt 1 „Kanzleikalender und Terminanfragen“
    path: docs/anwenderdoku/kalender-fristen-bescheide.md
    checked_at: '2026-12-22'
    primary: true
code_refs:
  - apps/web/src/lib/appointment-visibility.ts
  - apps/web/src/app/portal/(protected)/appointments/page.tsx
  - apps/web/src/app/portal/(protected)/appointments/request-view.ts
  - apps/web/src/app/api/portal/ical/[token]/route.ts
  - apps/web/src/app/staff/(protected)/calendar/actions.ts
  - apps/web/src/app/staff/(protected)/calendar/edit-appointment-dialog.tsx
  - packages/mail/src/outbox-relevance.ts
  - packages/db/prisma/migrations/20261222114000_appointment_contact_visibility/migration.sql
  - packages/db/prisma/migrations/20261222123000_appointment_request_contact_visibility/migration.sql
test_refs:
  - packages/db/src/__tests__/appointment-contact-rls.test.ts
  - apps/web/src/app/portal/(protected)/appointments/__tests__/page.test.tsx
  - apps/web/src/app/portal/(protected)/appointments/__tests__/page-db.test.ts
  - apps/web/src/app/portal/(protected)/appointments/__tests__/request-view.test.ts
  - apps/web/src/app/api/portal/ical/[token]/__tests__/route.test.ts
  - apps/web/src/app/api/portal/ical/[token]/__tests__/route-db.test.ts
  - apps/web/src/app/staff/(protected)/calendar/__tests__/appointment-actions.test.tsx
  - apps/web/src/app/staff/(protected)/calendar/__tests__/appointment-edit.test.tsx
  - packages/mail/src/__tests__/outbox-relevance.test.ts
  - apps/worker/src/jobs/__tests__/mail-outbox-appointment-db.test.ts
  - packages/db/src/__tests__/appointment-request-contact-rls.test.ts
  - apps/web/src/app/staff/(protected)/calendar/__tests__/veralteter-dialog-db.test.tsx
feature_refs:
  - docs/anwenderdoku/kalender-fristen-bescheide.md
related_rules:
  - ACCESS-TENANT-RLS-001
  - MAIL-OUTBOX-001
tags: [kalender, mandantenportal, verschwiegenheit, ical]
---

# APPT-CLIENT-VISIBILITY-001 — Mandanten nur Mandantentermine zeigen und mitteilen

## Kurzfassung

Ein Mandantenbezug ordnet einen Kanzleitermin nur zu, er gibt ihn nicht frei.
Mandanten sehen und erhalten ausschließlich Termine der Art „Mandantentermin“.
Interne und private Termine sowie die Notizen eines Termins bleiben in der Kanzlei.

## Wann gilt die Regel?

Für jeden Weg, auf dem ein Termin des Kanzleikalenders den Mandanten erreicht:
Mandantenportal, Kalender-Abonnement (iCal) und Mails zu Terminen. Sie gilt
nicht für Steuertermine und nicht für die Terminanfragen des Mandanten selbst.

## Benötigte Angaben

- Art des Termins (Mandantentermin, Intern, Privat)
- Mandantenbezug des Termins
- aktiver Portalkontakt dieses Mandanten

## Entscheidungslogik

| Wenn                                                      | Dann                                                                         | Begründung                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| Mandantentermin des eigenen Mandanten, nicht abgesagt     | Titel, Zeit, Ort und Bearbeiter im Portal, Titel, Zeit und Ort im Abonnement | Der Termin ist mit dem Mandanten vereinbart               |
| Termin „Intern“ oder „Privat“, auch mit Mandantenbezug    | Weder anzeigen noch ins Abonnement aufnehmen noch per Mail mitteilen         | Titel und Ort können Vertrauliches der Kanzlei enthalten  |
| Notizfeld eines Termins                                   | Nie laden, anzeigen oder versenden                                           | Notizen sind Arbeitsnotizen der Kanzlei                   |
| Mandantentermin wird vor dem Versand intern oder privat   | Bereits angelegte Mail verwerfen                                             | Der Stand beim Versand entscheidet                        |
| Angenommene Anfrage, deren Termin nicht mehr sichtbar ist | „Termin nicht mehr aktuell“ ohne Uhrzeit anzeigen                            | Der ursprüngliche Wunschtermin wäre eine falsche Auskunft |
| Neue Terminart ohne ausdrückliche Freigabe                | Als nicht sichtbar behandeln                                                 | Positivliste in Anwendung und Datenbank                   |

## Ausnahmen und Grenzfälle

Den Titel eines Mandantentermins liest der Mandant im Wortlaut. Vertrauliches
gehört deshalb in die Notizen oder in einen eigenen internen Termin. Wechselt
ein Mandantentermin auf „Intern“, verschwindet er ohne Mitteilung aus dem
Portal; einen bereits abonnierten Kalender aktualisiert erst dessen nächster Abruf.

Terminanfragen sieht ein Kontakt nur vom eigenen Mandanten, dort auch die anderer
Ansprechpartner. Er stellt neue Anfragen im eigenen Namen und nimmt offene zurück;
Annehmen und Ablehnen bleiben der Kanzlei vorbehalten. Die Policies auf
`appointment_request` ziehen diese Grenze in der Datenbank.

Der Bearbeiten-Dialog sendet den Stand mit, den er beim Öffnen zeigte. Wurde der
Termin inzwischen geändert oder abgesagt, lehnt der Server das Speichern ab. Sonst
machte ein offener Dialog einen internen Termin wieder zum Mandantentermin oder
teilte dem Mandanten eine überholte Zeit mit.

## Beispiele

### Normalfall

Die Kanzlei legt „Jahresgespräch“ als Mandantentermin an. Der Mandant sieht
Titel, Zeit und Ort im Portal und im abonnierten Kalender, die Notizen nicht.

### Grenzfall

Zum selben Mandanten steht eine interne Besprechung mit dem Titel
„Honorarrückstand“ im Kalender. Sie erscheint weder im Portal noch im
Abonnement, und der Dialog bietet keine Mail an den Mandanten an.

## Umsetzung in TaxTronik

Portal und iCal filtern auf Mandantentermine und lesen im Kontext des
Kontakts; die Policy `appointment_contact_select` zieht dieselbe Grenze in der
Datenbank. Der Bearbeiten-Dialog deaktiviert **Mandant per E-Mail informieren**
bei internen und privaten Terminen, der Server lehnt ein trotzdem gesendetes
Häkchen ab, und der Mail-Worker prüft die Terminart vor dem Versand erneut. Ein
Wechsel der Terminart steht im Audit-Eintrag der Änderung. Steuertermine bekommt das
Abonnement von `app.portal_calendar`: Bezeichnung, Zeitraum und Fälligkeit, keine
Vermerke der Kanzlei.

Das Abonnement enthält alle sichtbaren Termine und offenen Fristen ab 90 Tagen
vor dem Abruf. Bis zum 28. Dezember 2026 endete es ohne Hinweis nach je 500
Einträgen; weggefallen wären die spätesten.

## Bekannte Abweichungen und Grenzen

Eine Zeilen-Policy kann das Notizfeld nicht ausblenden. Dass es den Mandanten
nicht erreicht, sichern die Abfragen von Portal und iCal samt ihren Tests.
Kalenderdaten, die vor dieser Regel abgerufen wurden, lassen sich in fremden
Kalenderprogrammen nicht zurückholen.

## Fachliche Prüffragen

- Soll die Kanzlei einen Mandanten informieren, wenn ein Mandantentermin intern wird?

## Technische Nachweise

Die Datenbanktests lesen Termine jeder Art als Rolle der Anwendung im Kontext
eines aktiven, eines deaktivierten und eines fremden Kontakts. Seiten- und
iCal-Tests prüfen die Ausgabe je Terminart gegen PostgreSQL, die Mail-Tests
Anlage, Neuversand und Verwerfen. `appointment-request-contact-rls.test.ts`
prüft Lesen, Stellen und Zurücknehmen von Anfragen für den eigenen und einen
anderen Mandanten, `veralteter-dialog-db.test.tsx` das Speichern aus einem
veralteten Dialog.
