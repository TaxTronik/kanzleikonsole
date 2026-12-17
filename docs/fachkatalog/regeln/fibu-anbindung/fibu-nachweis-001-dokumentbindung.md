---
id: FIBU-NACHWEIS-001
title: Dateien aus fibu nur als geprüftes Dokument des Mandanten ablegen, an fibu gebundene Dokumente nicht still löschen
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Finanzbuchführung und Dokumentenorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (Anbindung des Dienstes fibu, ADR 0016) – Dateien, die in fibu
    entstehen (Ausgangsrechnungen, Stornobelege, Angebote, E-Rechnungen,
    Exporte, Prüfdossiers, Shop-Objekte), holt der Worker der kanzleikonsole
    mit dem Systemakteur des Tenants ab. Er legt jede Datei wie einen Upload
    ab (Virenscan, SHA-256, Speicherstufe GOBD mit fester Frist je
    Ablageklasse, Object-Lock, Speicherjournal), bindet Dokument, Version und
    SHA-256 an die Abholung und bestätigt erst danach gegenüber fibu.
    Unbekannte Ablageklassen, Virenfunde, abweichende Prüfsummen und Dateien
    über 25 MiB (Grenze des Vertrags, gleich der Upload-Grenze) werden nicht
    abgelegt, sondern endgültig abgewiesen und mit festem Grund an fibu
    gemeldet; eine Datei ohne Ablageklasse verletzt den Vertrag und wird nicht
    verarbeitet. Gebundene Dokumente lassen sich
    für keine Rolle löschen, neu versionieren, in einen ausgeschlossenen
    Rahmen umklassifizieren oder einem anderen Mandanten zuordnen; eine
    Bindung wird nie gelöscht, nur mit Person und festem Grund freigegeben.
    Belege, die die kanzleikonsole an fibu schickt, und die Oberfläche folgen
    mit F6.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidung 4 (Dateien)
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Entwicklerdokumentation fibu-Anbindung (Vertrag, Client, Abholung)
    path: docs/development/fibu-anbindung.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - packages/db/prisma/migrations/20261216190000_fibu_document_reference/migration.sql
  - packages/db/prisma/migrations/20261216190100_fibu_systemakteur_abholung/migration.sql
  - packages/db/prisma/sql/functions/app.guard_fibu_document_reference().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document_scope().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document_version().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_abholung().sql
  - packages/db/src/database-error.ts
  - apps/worker/src/fibu/ablage.ts
  - apps/worker/src/fibu/ablageklasse.ts
  - apps/worker/src/fibu/dienst.ts
  - apps/worker/src/fibu/systemakteur.ts
  - apps/worker/src/jobs/fibu-abholung.ts
  - apps/worker/src/jobs/fibu-abholung-holen.ts
  - apps/worker/src/module-gate.ts
  - packages/config/src/job-queues.ts
  - packages/db/prisma/schema.prisma
  - apps/web/src/server/audit/labels.ts
  - packages/db/src/restore-security.ts
  - scripts/restore-selftest.sh
  - packages/db/src/storage-intent.ts
  - packages/db/src/journaled-upload.ts
test_refs:
  - packages/db/src/__tests__/fibu-document-reference.test.ts
  - apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts
  - apps/worker/src/__tests__/fibu-ablageklasse.test.ts
  - apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts
  - apps/worker/src/__tests__/module-gate-fibu.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - packages/db/src/__tests__/storage-intent-journal.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/worker/src/__tests__/fibu-abholung-grenze.test.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-NACHWEIS-001
  - DOC-RETENTION-CLASS-001
  - FIBU-AKTEUR-001
tags:
  - fibu
  - abholung
  - dokumentbindung
  - gobd
---

# FIBU-NACHWEIS-001 — Dateien aus fibu nur als geprüftes Dokument des Mandanten ablegen, an fibu gebundene Dokumente nicht still löschen

## Kurzfassung

Dateien, die der Dienst fibu erzeugt, landen nur über den Worker der kanzleikonsole im
Dokumentenarchiv des Mandanten. Sie durchlaufen dieselben Prüfungen wie ein Upload und werden
mit einer festen Frist je Ablageklasse unveränderlich gespeichert. Erst nach der Ablage bestätigt
die kanzleikonsole die Abholung mit Dokument, Version und SHA-256. Ein Dokument, das an fibu
gebunden ist, lässt sich nicht still löschen, ersetzen oder einem anderen Mandanten zuordnen.

## Wann gilt die Regel?

Für jede Datei, die fibu zur Abholung bereitstellt, und für jedes Dokument der kanzleikonsole,
das an einen Gegenstand in fibu gebunden ist (Abholung, später Beleg). Sie gilt nur bei
eingeschaltetem Modul `fibu` und `FIBU_DEPLOYMENT` ungleich `disabled`. Nachrichten an das
Portal-Postfach haben keine Datei und keine Ablageklasse; sie folgen mit F6 und werden bis dahin
zurückgestellt.

## Benötigte Angaben

- Abhol-ID, Mandant, Quelle und Bezug in fibu
- Ablageklasse der Datei (fester Wertebereich aus dem Vertrag)
- Dateikopf mit Größe und SHA-256, Datei selbst
- Systemakteur des Tenants

## Entscheidungslogik

| Wenn                                                                   | Dann                                                                                | Begründung                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Ablageklasse bekannt, Datei sauber, Prüfsumme und Größe stimmen        | Ablage wie ein Upload (GOBD, Frist der Klasse, Object-Lock), Bindung, Bestätigung   | Archiv der kanzleikonsole bleibt die eine Ablage für Dateien |
| Ablageklasse fehlt (Vertragsverletzung)                                | Abruf scheitert, nichts herunterladen, nichts bestätigen                            | Der Vertrag macht die Klasse zur Pflicht                     |
| Ablageklasse unbekannt                                                 | Endgültig abweisen ohne Download, an fibu melden (`KLASSE_UNBEKANNT`)               | Keine geratene Frist; keine Zuordnung über die Dateiendung   |
| Virenfund, Prüfsummen- oder Größenabweichung, Datei über 25 MiB        | Endgültig abweisen, an fibu melden (`SCHADSOFTWARE`, `HASH_ABWEICHUNG`, `ZU_GROSS`) | Unsichere oder veränderte Dateien kommen nicht ins Archiv    |
| Meldung der Abweisung scheitert                                        | Abweisung bleibt, der nächste Lauf meldet erneut, solange fibu die Datei listet     | fibu erfährt jede endgültige Abweisung                       |
| Absturz zwischen Ablage und Bestätigung                                | Nächster Lauf bestätigt nur noch, kein zweites Dokument                             | Idempotenz über die Abhol-ID                                 |
| fibu meldet den Vorgang als abgeschlossen oder unbekannt               | Bindung mit festem Grund freigeben, Dokument bleibt                                 | Keine stille Löschung archivierter Dateien                   |
| Löschen, neue Version, Umklassifizieren oder Mandantenwechsel gebunden | Datenbank weist für jede Rolle ab (`FIBU_DOCUMENT_LOCKED`)                          | Gebundene Dokumente sind Bestandteil der Buchführung in fibu |

## Ausnahmen und Grenzfälle

Die Zuordnung der Ablageklassen zu Dokumentart und Frist stammt aus dem Quellstand des Moduls
(`feat/fibu-modul`, `76ca3380`) und ist fachlich nicht geprüft. Exporte und Shop-Objekte hatten
dort keine Dokumentzeile; ihre Einordnung folgt der Steuerunterlage mit derselben Frist. Ob eine
XML zur Rechnung oder zum Stornobeleg gehört, folgt aus dem gemeinsamen Bezug mit dem PDF
desselben Belegs. Die Grenze von 25 MiB steht als `MAX_ABHOLUNG_BYTES` im Vertrag (eine Quelle mit
fibu) und ist gleich `MAX_UPLOAD_BYTES` der kanzleikonsole (clamd `StreamMaxLength 25M`); fibu
erzeugt keine größere Abholung.

## Beispiele

### Normalfall

fibu stellt die Ausgangsrechnung eines Mandanten mit Ablageklasse `RECHNUNG_AUSGANG` bereit. Der
Worker scannt sie, speichert sie als Rechnung mit acht Jahren Frist, bindet das Dokument an die
Abholung und bestätigt mit dem SHA-256. Ein Löschversuch im Archiv wird abgewiesen.

### Grenzfall

Der Virenscanner meldet einen Fund in einer abgeholten Datei. Der Worker legt sie nicht ab,
vermerkt die Abweisung und meldet sie mit `SCHADSOFTWARE` an fibu. Scheitert die Meldung, bleibt
die Abweisung stehen, und der nächste Lauf meldet erneut, ohne die Datei noch einmal zu holen.

## Umsetzung in TaxTronik

Der Worker-Job `fibu-abholung` läuft minütlich je Tenant mit eingeschaltetem Modul. Er nutzt den
Transport-Client und signiert jede Anfrage als Systemakteur. Die Ablageklassen kommen aus dem
vendorten Vertrag (`ABHOLUNG_KLASSEN`); die Zuordnungstabelle ist per Typ an genau diese Liste
gebunden. Die Bestätigung trägt Dokument, Version, SHA-256 und Ablageklasse, eine Abweisung einen
der festen Gründe des Vertrags. Die Datenbank schützt Bindungen und gebundene Dokumente mit
eigenen Triggern, unabhängig von der Anwendung.

Die Ablage nutzt den Upload-Weg der Web-App aus derselben Quelle (`@taxtronik/db`, Module
`journaled-upload` und `storage-intent`, siehe `DOC-UPLOAD-JOURNAL-001`): Vorbereitung mit Scan,
Hash und Frist, Speicherabsicht vor dem PUT, bedingter PUT, eine Commit-Transaktion mit Dokument,
Version, Bindung, Abholstand und Prüfeintrag, zuletzt der Abschluss der Absicht. Scheitert der
Commit oder hat ein paralleler Lauf gewonnen, bleibt die Absicht mit gebundener Objektversion offen
und der Worker meldet das als Betriebswarnung; ist sie beim Freigeben nicht mehr offen,
journalisiert die gemeinsame Kompensation das Objekt nachgelagert für den Cleanup-Worker. Die
Fehlermeldung steht nur im Journal (`failure`), im Log nur die Fehlerklasse, weil Meldungen von
Triggern Mandanten-IDs tragen können.

## Bekannte Abweichungen und Grenzen

- Kennt fibu eine Ablageklasse, die der vendorte Vertrag der kanzleikonsole nicht kennt, scheitert
  der ganze Abruf (Schemaprüfung des Clients); Vertragsänderungen werden mit Dienst und Anbindung
  gemeinsam ausgerollt. Die Abweisung `KLASSE_UNBEKANNT` greift nur hinter dem Vertrag.
- Die Web-Oberfläche prüft Löschen, Umklassifizieren und neue Versionen noch nicht vorab; es
  greift nur die Datenbank (F6).

## Fachliche Prüffragen

- Fristen und Dokumentarten je Ablageklasse, insbesondere für Exporte, Prüfdossiers und
  Shop-Objekte, sind durch einen Berufsträger zu bestätigen.

## Technische Nachweise

`fibu-document-reference.test.ts` prüft gegen PostgreSQL Anlegen, Unveränderlichkeit, Freigabe
und die Sperren am gebundenen Dokument für jede Rolle. `fibu-abholung-db.test.ts` prüft den Job
gegen einen nachgebildeten fibu-Dienst mit dem echten Client (Ablage, Bestätigung als
Systemakteur, Idempotenz nach Absturz, Virenfund, Prüfsummenabweichung, abgeschlossener Vorgang,
gescheiterter Commit mit offener Absicht und gebundener Version, Kompensation bei nicht mehr offener
Absicht, Meldung nur im Journal und nicht im Log). Den gemeinsamen Upload-Weg prüfen ohne Datenbank
`storage-intent-journal.test.ts` und `journaled-upload-core.test.ts` in `packages/db`.
`fibu-ablageklasse.test.ts` prüft die Zuordnungstabelle und das Abweisen unbekannter Klassen,
`fibu-systemakteur-guard.test.ts` und `module-gate-fibu.test.ts` Systemakteur und Gate.
