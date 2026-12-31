---
id: CLIENT-ASSISTANCE-001
title: Mandantenangaben und externe Word-Fassungen getrennt dokumentieren
domain: dokumente-und-aufbewahrung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Belegprüfung und Verfahrensdokumentation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Angaben, Vorlagenstände, Prüfung und Ausgaben sind versioniert und technisch
    gebunden. Steuerliche Anerkennung, Vollständigkeit und gelebte Verfahren
    werden nicht automatisch entschieden.
sources:
  - kind: product_documentation
    citation: Modulbeschreibung Belegassistenten und mandantenbezogene Verfahrensdokumentation
    path: docs/development/module/client-assistance.md
    checked_at: '2026-08-31'
    primary: true
code_refs:
  - apps/web/src/server/client-assistance/service.ts
  - apps/web/src/server/client-assistance/review.ts
  - apps/web/src/server/client-assistance/definitions.ts
  - apps/web/src/server/client-assistance/snapshot.ts
  - apps/web/src/server/client-assistance/outputs.ts
  - packages/lesedienst/src/dienst/auftraege/pdf.ts
  - apps/web/src/server/client-assistance/download.ts
  - apps/web/src/server/client-assistance/report.ts
  - apps/web/src/components/client-assistance/assistance-page.tsx
  - apps/web/src/components/client-assistance/client-selection.tsx
  - apps/web/src/components/client-assistance-form.tsx
  - apps/web/src/server/documents/pdf-fonts.ts
  - packages/db/prisma/migrations/20260831140000_client_assistance/migration.sql
  - packages/db/prisma/migrations/20260831170000_assistance_outputs/migration.sql
  - packages/db/prisma/migrations/20261222113001_dsgvo_contact_export_system_read/migration.sql
  - packages/db/prisma/migrations/20261228170000_document_origin_portal_assistance/migration.sql
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
  - packages/db/prisma/migrations/20261231100250_trigger_ohne_geschlossene_tabellen/migration.sql
  - packages/db/prisma/migrations/20261231350000_gwg_vernichtung_loest_verweise/migration.sql
test_refs:
  - packages/db/src/__tests__/gwg-vernichtung-verweise.test.ts
  - apps/web/src/server/client-assistance/__tests__/snapshot.test.ts
  - apps/web/src/server/client-assistance/__tests__/service.test.ts
  - apps/web/src/server/client-assistance/__tests__/outputs.test.ts
  - packages/lesedienst/src/__tests__/dateien.test.ts
  - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
  - packages/db/src/__tests__/angriff-kontakt-dokumente.test.ts
  - packages/db/src/__tests__/mandate-assistance-expansion.test.ts
  - packages/db/src/__tests__/dsgvo-contact-export.test.ts
  - apps/web/src/components/client-assistance/__tests__/assistance-page-switch.test.tsx
  - apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx
  - apps/e2e/tests/17-expansion.spec.ts
  - apps/e2e/tests/33-zurueck.spec.ts
  - apps/web/src/server/client-assistance/__tests__/portal-ablage-db.test.ts
  - packages/db/src/__tests__/document-origin.test.ts
feature_refs:
  - docs/development/module/client-assistance.md
related_rules:
  - DOC-UPLOAD-JOURNAL-001
  - DOC-RETENTION-CLASS-001
  - DOC-PORTAL-SHARING-001
  - GOBD-VERFAHRENSDOKU-001
  - DSGVO-CONTACT-EXPORT-001
  - GWG-RETENTION-DESTRUCTION-001
tags:
  - eigenbeleg
  - bewirtung
  - verfahrensdokumentation
  - menschliche-pruefung
---

# CLIENT-ASSISTANCE-001 — Mandantenangaben und externe Word-Fassungen getrennt dokumentieren

## Kurzfassung

Assistenten dokumentieren Tatsachenangaben für Bewirtungsergänzungen, Eigenbelege und Mandantenverfahren. Einreichung, Kanzleiprüfung, Archivierung und externe Word-Bearbeitung bleiben getrennt. Keine technische Handlung stellt automatisch steuerliche Anerkennung, Vorsteuerabzug oder GoBD-Konformität fest.

## Wann gilt die Regel?

Für Staff und Portal in `expenseAssistance` und `clientProcedures`. Die Regel ersetzt weder inhaltliche Belegprüfung noch den getrennten installationsbezogenen IST-Baustein.

## Benötigte Angaben

Aktives Mandat, bestätigte Tatsachen, gespeicherte Felddefinition; bei Bewirtung eine fest gebundene geprüfte Originalfassung; bei Kanzleiprüfung ein Vermerk; bei Word-Reimport eine geprüfte DOCX desselben Mandanten. Jede Ausgabe benötigt konkrete Revision, Format und Freigabeentscheidung.

## Entscheidungslogik

- Entwürfe dürfen unvollständig bleiben. Einreichung benötigt Pflichtangaben der gespeicherten Vorlage und Bestätigung.
- Eingereichte/geprüfte Antworten werden nicht überschrieben. Korrekturen und Entscheidungen schreiben weitere Revisionen.
- Der Snapshot bindet Vorlage, Antworten, Original-/Word-Fassung, Vermerk, Bestätigung, Status und Zeit.
- Quellen müssen mandatsgebunden, sauber und verfügbar sein. GwG-, Personal-, private und Payroll-Dateien dürfen nicht in allgemeine Assistentenausgaben überführt werden.
- Word-Reimport verlangt erneute Prüfung und übernimmt keine alte Prüfentscheidung. Automatische Textgewinnung überschreibt keine Strukturantworten.
- Ausgabeerzeugung ist eine ausdrückliche Schreibaktion aus fester Revision über das Uploadjournal. Wiederholung verwendet denselben Intent. Ausgaben eines Kontakts schließt der Worker nach seiner Virenprüfung ab (`DOC-UPLOAD-JOURNAL-001`).
- Download liefert vorhandene Fassungen nach Zugriff, Quellenfreigabe, Größen-/Hashvergleich. Original, Ergänzung und Manifest bleiben unterscheidbar.
- PDF verwendet eingebettete geprüfte Unicode-Schriften. Nicht unterstützte Zeichen sperren die Ausgabe ausdrücklich; Namen werden nicht still ersetzt. DOCX bleibt eine eigenständige Dateiausgabe.

## Ausnahmen und Grenzfälle

Althistorie ohne vollständigen Snapshot gilt nicht nachträglich als vollständig belegt. Das PDF einer externen Word-Fassung ist nur das gekennzeichnete Prüfprotokoll; allgemeine Word-Konvertierung ist nicht implementiert. Entzogene Freigaben sperren Portalabrufe trotz früherer Erzeugung.

## Beispiele

### Normalfall

Ein Portal-Kontakt ergänzt Teilnehmer und Anlass zu einem freigegebenen Bewirtungsbeleg und bestätigt die Einreichung. Die Kanzlei prüft diese Revision und legt die Ergänzung ab. Der Originalbeleg bleibt unverändert.

### Grenzfall

Extern bearbeitetes Word wird als neue eingereichte Fassung mit Dateihash übernommen. Alte Prüfentscheidungen gelten nicht automatisch weiter; alte Formularantworten werden nicht als neuer Word-Inhalt dargestellt.

## Umsetzung in TaxTronik

`ClientAssistanceCase`, `ClientAssistanceRevision` und `ClientAssistanceOutput` verbinden aktuellen Zustand, append-only Historie und gespeicherte Ausgaben. Dokumentversions-Fremdschlüssel verhindern stille Neuzuordnung. RLS, Trigger und aktuelle Modul-/Mandatsguards ergänzen einander. Generator, Snapshot- und Quellenhash stehen im Manifest. Originalbeleg und Ergänzung fügt der Lesedienst zusammen (`packages/lesedienst`), ein eigener Dienst ohne Zugangsdaten. Ist der Originalbeleg nicht lesbar oder der Dienst nicht erreichbar, entsteht keine Ausgabe, und die Oberfläche nennt den Grund. Die technische 8-/10-Jahresklasse und der Anker am Revisionsjahr ersetzen keine individuelle Aufbewahrungsentscheidung. Für eine Ausgabe aus dem Portal setzt der Worker das Ende der Aufbewahrung nach ihrer Fassung, nicht nach dem Upload. Die Klasse folgt aus der Art des Vorgangs; die Datenbank bindet kein Dokument anderer Klasse (DOC-RETENTION-CLASS-001, 30. Dezember 2026, ungeprüfter Entwurf).

Der SYSTEM-Kontext darf Vorgänge des eigenen Tenants lesen, damit das
Auskunftspaket nach DSGVO-CONTACT-EXPORT-001 sie enthält. Fassungen und Ausgaben
schreiben weiterhin nur Kanzlei und Kontakt.

Beträge in Eigen- und Bewirtungsbelegen werden in deutscher Schreibweise gelesen
(„1.500,00“). Mehrdeutige Angaben wie „1,234.56“ werden mit dem Feldnamen
abgewiesen; gespeichert bleibt der eingegebene Text.

Vorgangsliste und Fassungen blättern. Ein per Link geöffneter Vorgang erscheint
unabhängig von seiner Seite in der Liste. Die Auswahl gebundener Belege und
Word-Dateien zeigt die 200 neuesten geprüften Dateifassungen des Mandats; ältere
findet die Suche nach dem Titel. Prüfvermerk, Entscheidung und
Bestätigung gehören zur angezeigten Fassung und verfallen beim Wechsel von
Vorgang oder Fassung. Nach „Zurück“ oder Neuladen gilt in Kanzlei und Portal der
gespeicherte Stand; ungespeicherte Eingaben sind dann verworfen. Bis zur Behebung
vom 30.12.2026 setzte Chromium frühere Eingaben in die neu geladene Seite ein: Ein
alter Entwurf überschrieb die neuere Fassung, und eine Prüfbestätigung stand an
einer Fassung, die niemand geprüft hatte.

Eine extern bearbeitete Word-Fassung wird am Dateityp genau dieser
Dokumentversion erkannt, nicht am Typ der ersten Fassung des Dokuments
(DOC-VERSION-IMMUTABILITY-001).

PDF und Word nennen Bezeichnungen statt interner Werte, Datumsangaben deutsch und
den Zeitpunkt der Fassung in Kanzleizeit (Generator `client-assistance/2`).
Früher abgelegte Ausgaben bleiben unverändert abrufbar. Eine unter dem früheren
Generator begonnene Ausgabe wird neu abgelegt, nicht fortgesetzt.

Eine Ausgabe, die ein Kontakt im Portal ablegt, trägt am Dokument den Vermerk
`origin = PORTAL_ASSISTANCE`, die der Kanzlei weiterhin `OTHER` (Nachtrag 28. Dezember 2026,
ungeprüfter Entwurf). Sie ist nicht für den Mandanten freigegeben und auch keinem Formular
zugeordnet; am Vermerk erkennt die Datenbank, dass der Kontakt Dokument und Fassung anlegen,
abschließen und nach einem Speicherfehler fortsetzen darf. Eine Freigabe ist er nicht. Bestehende
Ausgaben von Kontakten trägt die Migration nach.

Wird eine gebundene Datei später GwG-Beleg und nach Ablauf der Frist vernichtet
(GWG-RETENTION-DESTRUCTION-001), verlieren Vorgang und Fassungen nur den Verweis; Prüfsumme und
Snapshot bleiben. Eine abgelegte Ausgabe, deren Datei vernichtet ist, entfällt (Nachtrag 30. Dezember 2026, ungeprüfter Entwurf).

## Bekannte Abweichungen und Grenzen

Begrenzte Dokumentationshilfe: fehlende Nachweise, materielle Anerkennung, gelebte Kontrollen, vollständige Verfahren, individuelle Retention und Berufsträgerqualifikation werden nicht automatisch festgestellt. Keine allgemeine Lösch-/Legal-Hold-Engine, automatische Buchung oder Versand.

## Fachliche Prüffragen

Reichen Angaben und Originale im Einzelfall? Welche Kontrollen und Nachweise fehlen? Entspricht die dokumentierte Fassung dem gelebten Verfahren? Wer darf fachlich prüfen, freigeben und wie lange aufbewahren?

## Technische Nachweise

Tests mit `Fachkatalog: CLIENT-ASSISTANCE-001` prüfen gefrorene Vorlagen, vollständige Snapshots, Word-Revisionen, erneute Prüfung, Zugriff, identische PDF-/DOCX-Recoverybytes, konkrete Store-Versionen und Byteintegrität sowie eine gemeinsame PDF aus Originalbeleg und Ergänzung, die bei unlesbarem Beleg oder ausgefallenem Lesedienst nicht entsteht. `assistance-page-db.test.tsx` öffnet als App-Rolle den 101. Vorgang, blättert durch 101 Vorgänge und Fassungen und findet den 201. Beleg über den Titel. `17-expansion.spec.ts` speichert im Browser einen Entwurf und reicht ihn ein; erst danach erscheint die Prüfung. `33-zurueck.spec.ts` belegt im Browser, dass nach „Zurück“ weder ein alter Entwurf (Kanzlei und Portal) noch eine Prüfbestätigung an einer neueren Fassung steht. `portal-ablage-db.test.ts` legt als Kontakt eine Ausgabe ab, setzt sie nach einem Speicherfehler fort und bindet einen Originalbeleg nur, solange er freigegeben ist. Tests sind keine fachliche Freigabe.
