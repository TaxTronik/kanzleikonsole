---
id: INV-LIFECYCLE-FREEZE-001
title: Rechnungsinhalt nach Verlassen des Entwurfs festschreiben
domain: rechnungen
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Rechnungswesen
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: Geschäftliche Felder und Positionen sind nach dem Entwurfsstatus durch Datenbankregeln unveränderlich; Korrekturen laufen über Storno.
sources:
  - kind: product_documentation
    citation: Technische Modulbeschreibung Fakturierung, Festschreibung
    path: docs/development/module/fakturierung.md
    checked_at: '2026-08-23'
    primary: true
  - kind: product_documentation
    citation: Benutzerhandbuch Rechnungen, Grundprinzipien
    path: docs/anwenderdoku/rechnungen.md
    checked_at: '2026-08-23'
    primary: false
code_refs:
  - packages/db/prisma/migrations/20260801001000_iter85_invoice_gob/migration.sql
  - packages/db/prisma/migrations/20261001001000_invoice_position_consistency/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130100_rechnung_festschreibung/migration.sql
  - apps/web/src/app/staff/(protected)/invoices/actions.ts
  - apps/web/src/server/invoicing/number.ts
  - apps/web/src/server/invoicing/storno.ts
  - apps/web/src/server/invoicing/payment-claim.ts
  - apps/web/src/server/invoicing/archive.ts
  - apps/web/src/app/staff/(protected)/admin/invoice-categories/actions.ts
  - packages/db/prisma/migrations/20261228150300_vorgangswaechter_verborgene_zeilen/migration.sql
test_refs:
  - packages/db/src/__tests__/invoice-festschreibung.test.ts
  - apps/web/src/server/invoicing/__tests__/number.test.ts
  - apps/web/src/server/invoicing/__tests__/storno.test.ts
  - apps/web/src/server/invoicing/__tests__/archive.test.ts
  - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
  - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
  - scripts/tests/db-suites-ci.test.mjs
  - apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx
  - packages/db/src/__tests__/migrationsabbrueche.test.ts
  - packages/db/src/__tests__/festschreibung-spalten.test.ts
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/rechnungen.md
  - docs/development/module/fakturierung.md
related_rules:
  - INV-ARCHIVE-EINVOICE-001
  - INV-PORTAL-SHARING-001
tags:
  - festschreibung
  - rechnung
  - storno
---

# INV-LIFECYCLE-FREEZE-001 — Rechnungsinhalt nach Verlassen des Entwurfs festschreiben

## Kurzfassung

Solange eine In-App-Rechnung Entwurf ist, dürfen ihre Geschäftsdaten technisch
geändert werden. Sobald sie den Entwurfsstatus verlässt, sind Nummer, Beträge,
Daten, Steuerangaben und Positionen unveränderlich. Eine fachliche Korrektur
erfolgt über den vorgesehenen Storno- und Neuausstellungsprozess, nicht durch
Überschreiben des Originalbelegs.

## Wann gilt die Regel?

Die Regel gilt für in TaxTronik geführte Rechnungen mit den Status `DRAFT`,
`SENT`, `PAID`, `OVERDUE` und `CANCELLED`. Sie beschreibt die technische
Festschreibung des Beleginhalts. Ob ein konkreter Korrekturbeleg steuerlich
ausreicht, bleibt eine fachliche Einzelfallfrage.

## Benötigte Angaben

- aktueller Rechnungsstatus
- gewünschte Statusänderung
- vollständiger Rechnungsinhalt einschließlich Positionen und Steuerangaben
- bei Korrektur Bezug zum Ursprungsbeleg
- Berechtigung für Verwaltung, Versand oder Storno

## Entscheidungslogik

| Ausgangslage                             | Zulässige Wirkung                                                    |
| ---------------------------------------- | -------------------------------------------------------------------- |
| Rechnung ist `DRAFT`                     | Geschäftsfelder und Positionen sind auf Datenbankebene noch änderbar |
| `DRAFT` soll versendet werden            | Archiv muss zuerst erfolgreich entstehen; danach Wechsel zu `SENT`   |
| Rechnung hat `DRAFT` verlassen           | Geschäftsfelder und Positionen weder ändern, ergänzen noch löschen   |
| Archivverweis fehlt nach dem Versand     | Einmal nachtragen; danach weder austauschen noch leeren              |
| Rechnung soll fachlich korrigiert werden | Storno-/Korrekturprozess und gegebenenfalls Neuausstellung verwenden |
| Rechnung ist `CANCELLED`                 | Endstatus; kein weiterer Statuswechsel                               |

## Ausnahmen und Grenzfälle

Nach dem Versand ändern sich nur noch der Status innerhalb der erlaubten Matrix
und das Zahlungsdatum. Fehlt der Verweis auf das archivierte PDF oder die
XRechnung, trägt das Archiv ihn einmal nach. Jedes andere Feld ist fest, auch
der Versandzeitpunkt. Ein nie versendeter Entwurf kann storniert werden, ohne einen bereits kommunizierten
Beleg zu behaupten. Extern erzeugte Rechnungen folgen bei der Erfassung einem
anderen Ablauf, behalten aber ihre hochgeladenen Originalbytes.

Eine bestehende Position behält ihre ID und ihre Rechnungszuordnung auch im
Entwurf. Entwurfspositionen können innerhalb derselben Rechnung bearbeitet,
ergänzt oder gelöscht werden. Ein Umhängen darf die Festschreibung des
Ursprungsbelegs nicht umgehen.

Die Zahlungsmarkierung beansprucht atomar einen noch offenen Status `SENT`
oder `OVERDUE`. Bei parallelen Aufrufen schreibt nur der Gewinner den
Zahlungszeitpunkt und den Zahlungsaudit; ein verlorener Claim wird als
Zustandskonflikt angezeigt. Eine bereits erfolgte Zahlung wird nicht erneut
datiert.

## Beispiele

### Normalfall

Eine Rechnung wird vollständig geprüft und versendet. Danach versucht ein
Administrator, den Betrag zu ändern. Die Datenbank weist die Änderung auch für
privilegierte Verbindungen zurück; die Korrektur muss über Storno erfolgen.

### Grenzfall

Eine bereits bezahlte Rechnung enthält einen fachlichen Fehler. Der Status
„bezahlt“ erlaubt keine Änderung des Originals. TaxTronik erzeugt den
Korrekturbeleg im Stornoprozess; eine tatsächliche Rückzahlung wird außerhalb
dieser Regel abgewickelt.

## Umsetzung in TaxTronik

Anwendungscode prüft die Statusmatrix und Berechtigungen. Datenbank-Trigger
sperren nach Verlassen von `DRAFT` jede Änderung, die sie nicht ausdrücklich
zulassen, sowie alle Positionen und das Löschen des Belegs, unabhängig vom
Anwendungspfad. Eine Spalte, die eine spätere Migration ergänzt, ist damit von
selbst fest. Der Storno-Helfer bildet
Korrekturpositionen mit Belegbezug.

Der Positionstrigger sperrt vor jeder Änderung die zugehörige Rechnung bis
zum Transaktionsende und liest deren Status erneut. Damit werden auch direkte
SQL- und verschachtelte Prisma-Schreibvorgänge mit der Festschreibung
serialisiert. Die forward-only Ergänzung verändert keine historischen
Positionen. `payment-claim.ts` verwendet einen bedingten Update; Claim,
Benachrichtigungsabschluss und Audit der Action liegen in derselben Transaktion.

Beim Versand eines Korrekturbelegs sperrt die Action die Originalrechnung vor
dem ersten Versand-Audit und hält die Sperre bis zum Commit. Damit gilt wie
bei der Zahlungsmarkierung die Reihenfolge Rechnungszeile vor Auditkette.
Eine zuvor beanspruchte Zahlung kann vollständig committen, bevor der Storno
den dann aktuellen Status auswertet; gewinnt der Storno zuerst, verliert der
spätere Zahlungsclaim ohne Zahlungsaudit. Die Sperre verhindert einen Zyklus
zwischen Originalzeile und tenantweiter Audit-Sperre.

Dokument, Version und Verweis eines Archivbelegs entstehen in einer Transaktion.
Verweist eine ausgestellte Rechnung trotzdem auf ein Dokument ohne Version,
bricht der Abruf mit einer Meldung ab. Bis zum 28.12.2026 erzeugte
`archive.ts` dann einen neuen Beleg und tauschte den Verweis aus. Die Migration
`20261228130100` bricht ab, solange es solche Verweise gibt; die Meldung nennt die Spalte, das
Betriebshandbuch („Abgebrochene Migration“) Suche und Abhilfe.

Der Rechnungstyp gehört zu den festgeschriebenen Feldern. Ein Rechnungstyp, den
eine versendete, bezahlte oder stornierte Rechnung trägt, lässt sich deshalb
nicht löschen; die Verwaltung nennt die Zahl der Rechnungen und verweist auf das
Deaktivieren. Entwürfe verlieren den Typ beim Löschen.

## Bekannte Abweichungen und Grenzen

Bis zum 28. Dezember 2026 ließen sich nach dem Versand in der Datenbank noch `id`,
`document_id`, `xrechnung_document_id` und `sent_at` ändern (Befund SP-02). Das
Zahlungsdatum (`paid_at`) bleibt in jedem Status änderbar. Dass der Versandzeitpunkt fest
ist und fehlende Verweise einmal nachgetragen werden dürfen, hat die Kanzlei noch zu
bestätigen. Die aktuelle Oberfläche bietet auch bei Entwürfen keine
freie nachträgliche Bearbeitung oder Löschung an, obwohl die Datenbank dies bis
zum Statuswechsel grundsätzlich zulässt. Die fachliche Ausgestaltung einzelner
Storno- und Rückzahlungsfälle ist noch nicht berufsträgerlich freigegeben.

## Fachliche Prüffragen

- Zu welchem fachlichen Zeitpunkt soll die Festschreibung erfolgen: Ausgabe,
  Versandmarkierung oder ein anderer nachweisbarer Moment?
- Soll das Zahlungsdatum einer bezahlten oder stornierten Rechnung ebenfalls fest
  sein?
- Welche Korrekturarten benötigen neben Storno und Neuausstellung eigene
  Belegtypen?
- Reicht der Umgang mit bezahlten Rechnungen und externen Rückzahlungen aus?
- Soll ein Entwurf vor Vergabe beziehungsweise Verbrauch einer Nummer löschbar
  sein, oder ist die bestehende Nachvollziehbarkeit gewollt?

## Technische Nachweise

Die Migration enthält die zulässigen Änderungen und die Statusmatrix als
Datenbank-Backstop. Der DB-Test greift Beträge, Daten, Versandzeitpunkt,
Belegverweise, Positionen, Löschen und privilegierte Verbindungen an; Anwendungs-Tests decken Matrix und
Korrekturpositionen ab.
Weitere PostgreSQL-Regressionen prüfen Umhängeversuche, beide Reihenfolgen
konkurrierender Positionsänderung und Versand sowie INSERT, UPDATE und DELETE
mit der App-Rolle. `pg_blocking_pids` belegt das tatsächliche Warten.
Parallele Zahlungsclaims, ein zuvor gewonnener Storno, Tenantbindung und
Transaktionsrollback sind ebenfalls mit echten Datenbankverbindungen geprüft.
Der Action-Test prüft, dass bei einem verlorenen Zahlungsclaim weder Audit
noch Benachrichtigungsabschluss doppelt ausgeführt wird.

Die zusätzliche PostgreSQL-Regression führt die echten Zahlungs- und
Versand-Actions mit App-Rolle und echten Evidence-Schreibvorgängen in beiden
konkurrierenden Reihenfolgen aus. `pg_blocking_pids` weist das tatsächliche
Warten nach; Endstatus, Zahlungsdatum, Rückzahlungskennzeichen und Auditkette
werden anschließend geprüft. Authentifizierung, Archivrenderer und ausgehende
Benachrichtigungen sind isoliert. Der Test läuft im DB-CI-Job verpflichtend mit
`DB_TESTS=1`; der Web-Unit-Lauf
schließt die Datei aus und löst keine Datenbankzugriffe aus, und mit `CI=true`
scheitert sie ohne Opt-in.

Stand E-Rechnung – 16.12.2026: Die Umstellung der E-Rechnung auf den
Generator aus taxone ändert weder Statusmatrix noch Trigger
noch die Reihenfolge Archiv vor `SENT`. Schlägt die Erzeugung einschließlich
PDF/A-Kennzeichnung fehl, bleibt die Rechnung Entwurf wie bisher. Erneut
gelaufen sind die Unit-Tests von Rechnungs-Actions, Nummern, Storno und
Archiv sowie `invoice-festschreibung.test.ts` und
`invoice-concurrency-db.test.ts` gegen eine frisch migrierte Wegwerf-Datenbank
(`docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md`).

`festschreibung-spalten.test.ts` versucht im jeweiligen Zustand jede Spalte zu ändern und
vergleicht das Ergebnis mit der Liste der zulässigen Änderungen. Die Probe ergänzt jede
Tabelle um eine Spalte, die keine Schutzfunktion kennt; auch sie muss fest sein.
`festschreibung-regeln.test.ts` prüft den gemeinsamen Vergleich und jede Spalte, die eine
Triggerfunktion nennt, gegen die Tabelle.
