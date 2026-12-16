---
id: FIBU-AKTEUR-001
title: Akteursbestätigungen an fibu höchstens im Umfang des eigenen Mandantenzugriffs und der eigenen Rechte ausstellen, kritische Aktionen nur nach erneuter Anmeldung
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Finanzbuchführung und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (ADR 0016) – Die kanzleikonsole bestätigt dem Dienst fibu je
    Aufruf Kanzlei, Person, Art des Akteurs, Namen, Mandant, Rechte und
    Leitungsrolle ausschließlich aus der geprüften Sitzung und dem aktuellen
    Datenbestand (Ed25519-signierte Bestätigung mit req-Bindung). Den
    Mandanten bestätigt sie nur nach der Mandantenzugriffsregel
    (canStaffAccessClientTx); Rollen und Einzelrechte der Sitzung müssen mit
    der Datenbank übereinstimmen. Die Rechte buchen, festschreiben und
    verwalten folgen aus FIBU_BOOK, FIBU_POST und FIBU_ADMIN (ADMIN und
    PARTNER erhalten alle drei). Prüferkonten (Kontoart FIBU_AUDITOR,
    unveränderlich, ohne Rollen und Rechte) erhalten eine Bestätigung nur
    bei aktivem Konto, eingeschaltetem Modul und nicht anonymisiertem
    Mandanten; ob eine Prüferfreigabe gilt, entscheidet fibu. Sieben
    kritische Aktionen aus dem Vertrag verlangen eine erneute Anmeldung: Die
    kanzleikonsole löst die Bestätigung (an Person, Sitzung und Aktion
    gebunden, höchstens fünf Minuten alt, genau einmal) in derselben
    Transaktion ein, in der die Akteursbestätigung entsteht, und schreibt sie
    als stp in diese eine Bestätigung. Oberflächen, Bestätigungsdialog und
    das Anlegen von Prüferkonten folgen mit F6.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidung 3 (Anbindung)
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Entwicklerdokumentation fibu-Anbindung, Abschnitte Akteure und erneute Anmeldung
    path: docs/development/fibu-anbindung.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - apps/web/src/server/fibu/akteur.ts
  - apps/web/src/server/fibu/aktion.ts
  - apps/web/src/server/fibu/seite.ts
  - apps/web/src/server/fibu/route.ts
  - apps/web/src/server/auth/step-up.ts
  - apps/web/src/server/auth/step-up-grant.ts
  - apps/web/src/server/auth/step-up-actions.ts
  - apps/web/src/server/auth/staff.ts
  - apps/web/src/types/next-auth.d.ts
  - apps/web/src/server/auth/fibu-auditor-page.ts
  - apps/web/src/server/actions/staff-action.ts
  - apps/web/src/lib/step-up-catalog.ts
  - apps/web/src/lib/staff-permissions.ts
  - packages/db/src/staff-step-up.ts
  - packages/db/prisma/migrations/20261216180000_fibu_permissions/migration.sql
  - packages/db/prisma/migrations/20261216180100_staff_account_kind/migration.sql
  - packages/db/prisma/migrations/20261216180200_staff_step_up_grant/migration.sql
  - packages/db/prisma/sql/functions/app.staff_step_up_grant_consume_once().sql
  - packages/db/prisma/sql/functions/app.staff_account_kind_immutable().sql
  - packages/db/prisma/sql/functions/app.staff_reject_auditor_rights().sql
test_refs:
  - apps/web/src/server/fibu/__tests__/akteur-db.test.ts
  - apps/web/src/server/fibu/__tests__/akteur.test.ts
  - apps/web/src/server/auth/__tests__/step-up.test.ts
  - apps/web/src/server/auth/__tests__/staff-account-kind.test.ts
  - apps/web/src/server/actions/__tests__/with-staff-step-up.test.ts
  - packages/db/src/__tests__/staff-step-up-grant.test.ts
  - packages/db/src/__tests__/staff-account-kind.test.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-AKTEUR-001
  - FIBU-DIENST-001
tags:
  - fibu
  - akteur
  - zugriff
  - erneute-anmeldung
  - pruefer
---

# FIBU-AKTEUR-001 — Akteursbestätigungen an fibu höchstens im Umfang des eigenen Mandantenzugriffs und der eigenen Rechte ausstellen, kritische Aktionen nur nach erneuter Anmeldung

## Kurzfassung

fibu vertraut für Person, Mandant und Rechte allein der Bestätigung der kanzleikonsole. Die
kanzleikonsole stellt sie deshalb nur aus der geprüften Sitzung und dem aktuellen Datenbestand
aus und nie weiter, als der eigene Mandantenzugriff und die eigenen Rechte reichen. Prüferkonten
erhalten eine Bestätigung nur, solange Konto, Modul und Mandant das zulassen. Kritische Aktionen
gehen nur mit einer frischen, einmal einlösbaren erneuten Anmeldung an fibu.

Die fachlichen Regeln zu Rechten, Vier-Augen-Prinzip, Prüferfreigaben und erneuter Anmeldung im
Dienst (`FIBU-POST-FOUREYES-001`, `FIBU-AUDITOR-ACCESS-001`, `FIBU-POST-STEPUP-001`,
`FIBU-PORTAL-001`) stehen im Katalog von fibu; diese Regel beschreibt nur die Seite der
kanzleikonsole.

## Wann gilt die Regel?

Für jeden Aufruf des Dienstes fibu aus Seiten, Aktionen und Routen der kanzleikonsole durch
Kanzleipersonen, Prüferkonten und Portal-Kontakte. Nicht für den Systemakteur des Workers
(`FIBU-NACHWEIS-001`).

## Benötigte Angaben

- geprüfte Sitzung mit Person, Kanzlei, Rollen, Einzelrechten und Kontoart
- aktueller Datenbestand: aktives Konto, Rollen und Einzelrechte, Mandantenzugriff, Anonymisierung
  des Mandanten, Modulschalter `fibu`
- bei kritischen Aktionen: offene Bestätigung der erneuten Anmeldung für genau diese Aktion

## Entscheidungslogik

| Wenn                                                                 | Dann                                                             | Begründung                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| Rollen oder Einzelrechte der Sitzung weichen von der Datenbank ab    | Keine Bestätigung (`SITZUNG_VERALTET`)                           | Rechte nur aus aktuellem Bestand                 |
| Kein Mandantenzugriff nach der Zugriffsregel                         | Kein `cli`, kein Aufruf mit Mandantenbezug                       | Bestätigung nie über den eigenen Zugriff hinaus  |
| Kanzleiperson mit FIBU_BOOK, FIBU_POST oder FIBU_ADMIN               | `rechte` genau aus diesen Rechten (ADMIN und PARTNER: alle drei) | Abbildung laut Vertrag                           |
| Prüferkonto inaktiv, falsche Kontoart, Modul aus oder Mandant anonym | Keine Bestätigung                                                | Prüferzugang nur unter allen Bedingungen         |
| Kritische Aktion ohne frische, offene Bestätigung dieser Aktion      | Kein Aufruf (`STEP_UP_REQUIRED`)                                 | Erneute Anmeldung vor kritischen Aktionen        |
| Bestätigung älter als 270 Sekunden                                   | Nicht einlösen, Bestätigung bleibt offen                         | Puffer vor der Höchstgrenze des Vertrags (300 s) |
| Aufruf scheitert nach dem Einlösen                                   | Transaktion rollt zurück, Bestätigung bleibt offen               | Einlösen nur zusammen mit der Akteursbestätigung |

## Ausnahmen und Grenzfälle

- Bei Kanzleipersonen sperrt ein anonymisierter Mandant `cli` nicht (wie beim Tax-CMS); ob das so
  bleiben soll, ist fachlich zu prüfen.
- Prüferkonten sind aktive Personenkonten. Ob sie in Personenlisten, Zuständigkeitsauswahlen und
  Empfängerlisten erscheinen dürfen, ist vor F6 zu klären.
- Die Bedingungen für Prüferkonten sind aus dem Vertrag und dem Quellstand `76ca3380` abgeleitet;
  der Abgleich mit dem Zugangskern von fibu (F3b) steht aus.

## Beispiele

### Normalfall

Eine Mitarbeiterin mit FIBU_POST und Zugriff auf den Mandanten schreibt einen Buchungsstapel fest.
Sie bestätigt die Aktion durch erneute Anmeldung; die kanzleikonsole löst die Bestätigung ein und
schickt eine Akteursbestätigung mit `rechte` „festschreiben“, `cli` und `stp`.

### Grenzfall

Dieselbe Mitarbeiterin verliert zwischen Anmeldung und Aufruf das Recht FIBU_POST. Die Rechte der
Sitzung weichen vom Bestand ab; es gibt keine Bestätigung und keinen Aufruf.

## Umsetzung in TaxTronik

`server/fibu/akteur.ts` baut die Bestätigung für Kanzleipersonen, Prüferkonten und Portal-Kontakte,
`aktion.ts`, `seite.ts` und `route.ts` sind die einzigen Einstiege. Die Tabelle
`staff_step_up_grant` (RLS nur eigene Zeilen, einmaliges Einlösen per Trigger) hält die
Bestätigungen; die Kontoart ist per Trigger unveränderlich, Prüferkonten können weder Rollen noch
Einzelrechte erhalten.

## Bekannte Abweichungen und Grenzen

- Seiten, Navigation, Bestätigungsdialog, Umleitung von Prüferkonten und Anlegen von Prüferkonten
  folgen mit F6; bis dahin lassen sich keine Prüferkonten anlegen.
- Die Schlüssel der kritischen Aktionen kommen aus dem vendorten Vertrag; `FIBU_AUDITOR_GRANT`
  nennt dort zusätzlich `FIBU-AUDITOR-ACCESS-001` (Abweichung vom Quellstand, der Vertrag gilt).

## Fachliche Prüffragen

- Abbildung der Einzelrechte auf `rechte` und `ltg`, die Bedingungen für Prüferkonten und die
  Behandlung anonymisierter Mandanten sind durch einen Berufsträger zu bestätigen.

## Technische Nachweise

`akteur-db.test.ts` prüft gegen PostgreSQL die Bestätigungen aller Arten mit Gegenproben (fremder
Mandant und Tenant, deaktiviertes Konto, falsche Kontoart, Modul aus, anonymisierter Mandant,
veraltete Rollen und Rechte, Bestätigung fremder Sitzung, Person oder Aktion, abgelaufen,
verbraucht, wiederverwendet, zu alt, Rollback). `akteur.test.ts`, `step-up.test.ts` und
`with-staff-step-up.test.ts` prüfen Claims, Einlösen und Fehlerwege ohne Datenbank;
`staff-step-up-grant.test.ts` und `staff-account-kind.test.ts` (packages/db) die Trigger und RLS
der Bestätigungen und der Kontoart.
