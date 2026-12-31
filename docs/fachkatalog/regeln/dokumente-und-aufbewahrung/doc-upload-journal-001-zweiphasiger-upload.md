---
id: DOC-UPLOAD-JOURNAL-001
title: Geschützte Uploads über eine auffindbare Speicherabsicht wiederaufnehmen
domain: dokumente-und-aufbewahrung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Dokumentation und Archiv
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Der zweiphasige Helper und der GwG-Onboarding-Pfad journalisieren einen
    festen PENDING-Intent vor dem Object-Write und können ihn wiederaufnehmen.
    Die direkten Upload-Pfade sowie Risiko-Archiv und Engine-Rohergebnisse der
    Risikoanalyse journalisieren vor dem PUT eine Speicherabsicht, die ihre
    Commit-Transaktion abschließt; eine offen gebliebene Absicht löst der
    Cleanup-Worker auf, statt sie wiederaufzunehmen. Dateien aus dem
    Mandantenportal legt es ungeprüft im Eingang ab; der Worker prüft sie
    und bringt sie an ihren Speicherort (ungeprüfter Entwurf,
    30. Dezember 2026).
sources:
  - kind: product_documentation
    citation: Technische Modulbeschreibung Dokumentenarchiv, Upload- und Kompensationsgrenzen
    path: docs/development/module/dokumentenarchiv.md
    checked_at: '2026-08-24'
    primary: true
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
  - apps/web/src/server/documents/delivery-readiness.ts
  - apps/web/src/server/documents/delivery.ts
  - apps/web/src/app/api/staff/documents/download/route.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts
  - apps/worker/src/jobs/storage-orphan-cleanup.ts
  - apps/worker/src/run-budget.ts
  - apps/web/src/server/documents/resumable-upload.ts
  - apps/web/src/server/documents/upload-helpers.ts
  - packages/storage/src/service.ts
  - apps/web/src/server/documents/storage-compensation.ts
  - apps/web/src/server/documents/journaled-upload.ts
  - apps/web/src/server/documents/storage-intent.ts
  - packages/db/prisma/migrations/20261006130000_storage_orphan_absent_resolution/migration.sql
  - packages/db/prisma/migrations/20261006130100_storage_upload_intent/migration.sql
  - apps/web/src/app/gwg-onboarding/actions.ts
  - packages/db/prisma/migrations/20261222112001_gwg_failed_upload_discard/migration.sql
  - packages/db/prisma/sql/functions/app.protect_immutable_document_version().sql
  - apps/web/src/server/inbox/staging-upload.ts
  - apps/web/src/server/inbox/accept-attachment.ts
  - apps/web/src/app/staff/(protected)/inbox/actions.ts
  - apps/web/src/app/staff/(protected)/inbox/attachment-review.tsx
  - apps/worker/src/jobs/portal-inbox-cleanup.ts
  - packages/db/prisma/migrations/20260901001000_portal_inbox/migration.sql
  - packages/db/prisma/migrations/20260901006000_portal_inbox_resume_and_routing/migration.sql
  - packages/db/prisma/migrations/20260901008000_portal_inbox_reject_pending_acceptance/migration.sql
  - apps/web/src/server/risk/archive.ts
  - apps/web/src/server/risk/raw-store.ts
  - apps/web/src/server/risk/persistence.ts
  - packages/db/prisma/migrations/20261007150000_storage_intent_risk_references/migration.sql
  - packages/db/src/storage-intent.ts
  - packages/db/src/journaled-upload.ts
  - apps/web/src/server/gwg-onboarding/guest-files.ts
  - packages/db/prisma/migrations/20261231210300_gwg_gast_dateien/migration.sql
  - packages/db/prisma/migrations/20261230234800_protokoll_ziehungen_speicherjournal/migration.sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
  - apps/web/src/server/documents/portal-upload.ts
  - apps/worker/src/jobs/upload-abschluss.ts
  - packages/storage/src/eingang.ts
  - packages/storage/src/clamav-ping.ts
  - packages/db/prisma/migrations/20261231340000_uploads_prueft_der_worker/migration.sql
  - packages/db/prisma/sql/functions/app.kontakt_speicherort_frei(text,text).sql
  - packages/db/prisma/sql/functions/app.gwg_guest_upload(text,text,text,text,text,text,bytea,int8,int4).sql
  - packages/db/prisma/sql/policies/document_version.document_version_contact_insert.sql
  - packages/db/src/document-version-ready.ts
  - apps/web/src/components/scan-state.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx
test_refs:
  - apps/web/src/server/documents/__tests__/portal-upload.test.ts
  - apps/web/src/server/documents/__tests__/upload-abschluss.ts
  - apps/web/src/server/documents/__tests__/memory-object-store.ts
  - packages/storage/src/__tests__/eingang.test.ts
  - packages/storage/src/__tests__/clamav-ping.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
  - apps/web/src/server/inbox/__tests__/angriff-portal-fremde-datei-db.test.ts
  - apps/worker/src/jobs/__tests__/angriff-portal-speicher-db.test.ts
  - packages/db/src/__tests__/angriff-portal-spalten.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
  - apps/web/src/server/documents/__tests__/delivery-lifecycle.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route.test.ts
  - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
  - apps/web/src/server/invoicing/__tests__/archive.test.ts
  - apps/web/src/server/documents/__tests__/resumable-upload.test.ts
  - apps/web/src/server/documents/__tests__/upload-helpers.test.ts
  - packages/storage/src/__tests__/object-version.test.ts
  - apps/web/src/server/documents/__tests__/storage-compensation.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/staging-upload.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts
  - apps/web/src/app/staff/(protected)/inbox/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/inbox/__tests__/attachment-review.test.tsx
  - apps/web/src/server/inbox/__tests__/rejection.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts
  - apps/worker/src/__tests__/run-budget.test.ts
  - apps/web/src/server/documents/__tests__/journaled-upload.test.ts
  - apps/web/src/server/documents/__tests__/storage-intent.test.ts
  - apps/web/src/server/documents/__tests__/journal-eigene-transaktion-db.test.ts
  - packages/db/src/__tests__/storage-upload-intent.test.ts
  - apps/web/src/server/risk/__tests__/archive.test.ts
  - apps/web/src/server/risk/__tests__/persistence.test.ts
  - packages/db/src/__tests__/storage-intent-journal.test.ts
  - apps/web/src/server/portal/__tests__/portal-uploads-db.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
  - packages/db/src/__tests__/gwg-gast-dateien.test.ts
  - packages/db/src/__tests__/angriff-personal-protokoll.test.ts
  - packages/db/src/__tests__/angriff-kontakt-dokumente.test.ts
  - apps/worker/src/jobs/__tests__/angriff-kontakt-speicher-db.test.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/antwort-dokument-db.test.tsx
  - apps/web/src/app/staff/(protected)/requests/[id]/__tests__/internal-comment-theme.test.ts
  - apps/e2e/tests/34-abgewiesene-datei.spec.ts
feature_refs:
  - docs/development/module/dokumentenarchiv.md
related_rules:
  - DOC-OBJECT-LOCK-001
  - DOC-VERSION-IMMUTABILITY-001
  - PORTAL-INBOX-SUBMISSION-001
  - RISK-ARCHIVE-SNAPSHOT-001
tags:
  - upload
  - journal
  - recovery
---

# DOC-UPLOAD-JOURNAL-001 — Geschützte Uploads über eine auffindbare Speicherabsicht wiederaufnehmen

## Kurzfassung

Der zweiphasige Uploadpfad persistiert vor dem Object-Store-Write eine
`PENDING`-Dokumentversion mit festem Bucket, Schlüssel, Hash, Größe und
Retention. Nach einem mehrdeutigen Commit kann genau dieser Intent gesucht und
auf `CLEAN` finalisiert werden. Diese wiederaufnehmbare Vorab-Journalisierung
ist nicht auf allen geschützten Uploadwegen eingesetzt; die direkten
Upload-Pfade sowie Risiko-Archiv und Engine-Rohergebnisse journalisieren vor
dem Write eine Speicherabsicht, die erst ihre Commit-Transaktion abschließt.

## Wann gilt die Regel?

Die Regel gilt unmittelbar für Aufrufer von
`persistResumableDocumentUpload` und für den entsprechend aufgebauten
GwG-Onboarding-Upload. Direkte Staff-Dokumentuploads, neue Versionen,
Archivierungs- und weitere interne Commitpfade können andere
Kompensationsmechanismen verwenden und sind nicht vollständig von der
Vorab-Intent-Garantie erfasst.

## Benötigte Angaben

- tenantgebundener Mutationskontext
- bereits geprüfte Bytes und vorbereitete Speicherabsicht
- feste Dokument- und Versions-ID
- Bucket, Schlüssel, Hash, Größe, Schutz und Retention
- fachlicher Guard und optionaler Pending-/Complete-Audit
- bei Wiederaufnahme die stabile Dokument-ID

## Entscheidungslogik

| Wenn                                                            | Dann                                                                           | Begründung                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| neuer zweiphasiger Upload beginnt                               | Bytes prüfen und `PENDING`-Intent in einer Transaktion speichern               | Objekt ist vor dem Write auffindbar             |
| Journaltransaktion scheitert                                    | kein Objekt schreiben                                                          | keine unsichtbaren geschützten Bytes erzeugen   |
| Store-Commit gelingt                                            | genau die passende PENDING-Version per CAS auf `CLEAN` setzen                  | Intent und Objektidentität bleiben gebunden     |
| Commit- oder Finalize-Antwort ist mehrdeutig                    | PENDING-ID zurückgeben und später wiederaufnehmen                              | wiederholbarer Recovery-Pfad                    |
| GwG-Upload scheitert, und es ist sicher keine Datei gespeichert | leeren PENDING-Dokumentsatz über die eng gebundene Datenbankfunktion entfernen | kein Dokument ohne Datei zurücklassen           |
| GwG-Upload scheitert, und die Datei kann gespeichert sein       | PENDING-Dokumentsatz behalten                                                  | später Write bleibt auffindbar                  |
| genau eine identische Store-Version existiert                   | diese Version übernehmen, keinen zweiten PUT senden                            | Idempotenz                                      |
| mehrere oder abweichende Versionen existieren                   | fail-closed abbrechen                                                          | mehrdeutiger Beweisstand                        |
| direkter Commit scheitert erst nach Store-Erfolg                | `StorageOrphan` nachgelagert journalisieren, sonst strukturiert loggen         | begrenzte Kompensation außerhalb des Vorabpfads |

## Ausnahmen und Grenzfälle

Eine PENDING-Zeile kann absichtlich länger bestehen, wenn Store oder
Datenbank ausfallen; sie ist ein Untersuchungs- und Wiederaufnahmepunkt, kein
fertiges Dokument. Bei direktem Commit steht die Speicherabsicht bereits vor
dem Write im Journal; ein Prozessabbruch oder gescheiterter Commit hinterlässt
eine offene Absicht, die der Cleanup-Worker nach der Sicherheitsfrist auflöst.
Nur wenn eine Absicht beim Freigeben nicht mehr offen ist, greift die
nachgelagerte Orphan-Kompensation; schlägt auch sie fehl, verbleibt nur ein
strukturiertes Betriebslog. Nicht jeder intern erzeugte geschützte Blob
verwendet das Dokumentjournal.

## Beispiele

### Normalfall

Eine Vollmacht wird vorbereitet und als PENDING journalisiert. Danach wird
exakt der feste Key geschrieben und dieselbe Version auf CLEAN finalisiert;
Pending- und Complete-Nachweis liegen in getrennten Transaktionen.

### Grenzfall

Der Store hat geschrieben, aber die Antwort geht verloren. Beim nächsten
Versuch findet TaxTronik genau eine Version mit dem erwarteten Hash und
finalisiert sie. Existieren zwei Versionen, erfolgt kein automatischer
Gewinnerentscheid.

## Umsetzung in TaxTronik

Bei der Ablage einer Steuererklärung wird das optionale Abgabedatum auf
einen tatsächlich existierenden Kalendertag geprüft. Die bisherige
Musterprüfung konnte etwa den 29. Februar 2026 als 1. März speichern. Der
Action-Test prüft die Ablehnung vor Datenbankzugriff und PDF-Journal.

Allgemeiner Download und Vorschau für Staff und Portal sowie Sammeldownload
und DATEV-Belegexport verlangen an der neuesten Dokumentversion `CLEAN` und
einen vorhandenen `scanCompletedAt`. Die Prüfung liegt vor Abrufnachweis und
Object-Store-Zugriff. Ein älterer sauberer Stand ersetzt eine nicht
finalisierte oder gesperrte neueste Version nicht. Einzelabrufe liefern 404;
Sammelausgaben enthalten und zählen nur auslieferbare Dokumente. Ein reiner
Sammeldownload ohne auslieferbare Auswahl liefert 404. Sammeldownload
(`document.download.bulk`) und DATEV-Belegexport (`client.belege.export`)
schreiben je Auslieferung genau einen Abrufnachweis mit Anzahl und
vollständiger Liste der ausgelieferten Dokument-IDs in Archivreihenfolge, erst
nach Größen-, Eintrags- und Slot-Prüfung; fehlt beim DATEV-Export ein Objekt
erst während der Übertragung, bleibt seine ID im Nachweis und `index.csv`
kennzeichnet es als FEHLT. Ein abgebrochener DATEV-Export erhält zusätzlich
`client.belege.export.aborted` (DOC-VERSION-IMMUTABILITY-001).

Dieselbe Bedingung (`isDocumentVersionReady` in `@taxtronik/db/document-version-ready`) gilt für
den Bescheid einer Rückfrage im Portal, für Dateien früherer Formularstände und für den Anhang
eines Versandauftrags (MAIL-OUTBOX-001).

Diese Kontrolle schließt insbesondere die Lücke zwischen erfolgreichem
Object-Write und noch fehlender Finalisierung. Sie ersetzt keinen Virenscan:
Der Upload prüft fremde Bytes weiterhin vor dem Store-Write. Intern erzeugte,
bereits finalisierte Ausgaben erfüllen dieselben Statusfelder. Ein unbekannter
Altbestand ohne Abschlusszeitpunkt bleibt gesperrt; es erfolgt weder ein
pauschaler Backfill noch ein fingierter Scan-Nachweis.

Der gemeinsame Orphan-Worker zieht je Lauf Batch um Batch zu je 100
Kandidaten, bis kein fälliger Kandidat mehr übrig ist oder das Zeitbudget von
zehn Minuten verbraucht ist; fährt der Worker herunter, endet der Lauf vor dem
nächsten Schritt. Die Auswahl priorisiert die geringste Zahl bisheriger
Bereinigungsversuche, danach Alter und ID. Ein in diesem Lauf gescheiterter
Kandidat kommt erst im nächsten Lauf erneut an die Reihe. So blockiert ein
voller Batch dauerhaft fehlender oder mehrdeutiger Speicheridentitäten keine
späteren bereinigungsfähigen Objekte. Die Schutz-, Referenz- und
Versionsprüfungen bleiben Voraussetzung jeder physischen Löschung. Ab dem
fünften gescheiterten Versuch erscheint zusätzlich ein Betriebswarnhinweis zur
manuellen Klärung. Den danach weiterhin fälligen, unaufgelösten Rückstand
meldet der Lauf im Job-Ergebnis; die Jobübersicht der Administration zeigt ihn
als „Rückstand“. Der Regressionstest belegt in einem Lauf mit 100 dauerhaft
fehlerhaften Objekten und einem jüngeren löschbaren Objekt, dass das löschbare
Objekt im zweiten Batch gelöscht wird und jeder gescheiterte Kandidat höchstens
einen Versuch je Lauf erhält. Weitere Tests belegen den Nachlauf über mehrere
Batches und das Ende am Zeitbudget mit gemeldetem Rückstand.

`upload-helpers.ts` erzeugt und finalisiert die unveränderliche PENDING-Zeile.
`resumable-upload.ts` orchestriert Prepare, Journal, Commit, Recovery und CAS-
Finalize unter Tenant- und Fachguards. Individuelle Aufbewahrungsjahre gibt der
Helper nur für `GOBD` weiter; die feste Frist eines GwG-Dokumenttyps folgt allein
aus der Schutzstufe (`DOC-OBJECT-LOCK-001`). Der GwG-Onboarding-Pfad nutzt denselben
PENDING-Grundmechanismus.

Die direkten Upload-Pfade der Kanzlei (Upload, neue Version,
Wissensanhang, Umklassifizierung mit erneuter Ablage, Fremdrechnung,
Steuererklärungs-PDF, Rechercheablage) laufen über
`journaled-upload.ts`. Eine gemeinsame Vorprüfung je Upload-Art läuft vor Scan,
Journal und Write; vorhersehbare Ablehnungen erzeugen so weder Journal noch
Objekt. Nach Größenprüfung, Virenscan hochgeladener Bytes und Hashbildung
journalisiert `storage-intent.ts` die Speicherabsicht mit festem Bucket,
Schlüssel, SHA-256, Größe, Schutz und Retention im Storage-Orphan-Journal
(`intent`); erst danach folgt der bedingte PUT. Das Journal schreibt die App-Rolle im
SYSTEM-Kontext der Kanzlei (`ACCESS-TENANT-RLS-001`) in einer eigenen Transaktion und
nie innerhalb einer offenen Fachtransaktion: Es überlebt deren Abbruch und wartet nicht
auf eine zweite Verbindung desselben Pools.

### Dateien aus dem Mandantenportal

Ungeprüfter Entwurf (30. Dezember 2026). Betroffen sind Upload im Portal, Mandantenpost,
Formulardateien, Lohnanlagen, Belege für fibu und Tax-CMS, Ausgaben der Assistenten und die
GwG-Selbstauskunft.

1. Das Portal prüft Größe und Dateityp sofort. Die Virenprüfung gehört dem Worker: ClamAV kennt
   keine Anmeldung, und mit direktem Zugang könnte ein übernommenes Portal es so belegen, dass
   Uploads der Kanzlei scheitern. Das Portal legt die Datei im Bucket `eingang` ab und trägt in
   einer Transaktion die Zeile ein: Zielort, Größe, SHA-256, Stand `PENDING`. Ein anderes Ergebnis, eine Fassung im Speicher
   oder eine Aufbewahrungsfrist nimmt die Datenbank von ihm nicht an. Den Zielort prüft sie
   (`app.kontakt_speicherort_frei`): Bereich der eigenen Kanzlei, vorgesehener Bucket, von keiner
   Zeile benutzt.
2. Der Worker (`upload-abschluss`) vergleicht Größe und SHA-256, prüft auf Viren, legt die
   Datei mit ihrer Aufbewahrungsfrist am Zielort ab und trägt Ergebnis, Fassung und Frist in einer
   Transaktion ein. Sie sperrt Dokument oder Entwurf vor der Datei und schreibt das Protokoll
   zuletzt, in derselben Reihenfolge wie Absenden, Verwerfen und Antworten; sonst hielten sich beide
   Vorgänge gegenseitig fest, und einer bräche ab. Danach meldet er den Upload weiter (n8n, fibu).
3. Bis dahin gilt die Datei überall als ungeprüft: kein Abruf, kein Versand, keine Übergabe, keine
   Übernahme. Kanzlei und Portal zeigen „Virenprüfung läuft“. Absenden darf der Mandant
   Mandantenpost, Formular und Antworten auf Anforderungen schon vorher; der Lohnbogen und die
   GwG-Selbstauskunft verlangen das Ergebnis.
4. Die Zeile ist zugleich Auftrag und Speicherabsicht. Das Portal stößt den Lauf an, der
   Minutentakt holt ihn nach. Scheitert eine Datei an einem Fehler, versucht es derselbe Lauf
   gleich noch einmal, danach mit wachsendem Abstand von einer Minute bis zu einer Stunde. Bricht
   der Lauf nach dem Ablegen ab, findet der nächste die Datei unter demselben Schlüssel. Fehlt sie
   eine Stunde nach dem Eintrag im Eingang, weicht sie ab oder ist sie befallen, wird die Zeile
   abgewiesen und die Datei gelöscht. Was ohne Zeile im Eingang liegt, räumt derselbe Lauf nach
   einer Stunde.
5. Eine Abweisung meldet der Worker der Kanzlei in derselben Transaktion
   (`UPLOAD_REJECTED`, `ACCESS-NOTIFICATION-RECIPIENT-001`), denn der Mandant hat die Datei womöglich
   schon abgesendet. Kanzlei und Portal zeigen den Stand dort, wo die Datei steht, auch an der
   Antwort auf eine Anforderung. Ob der Mandant sie noch einmal schicken soll, entscheidet die
   Kanzlei; die Anforderung bleibt beantwortet, und das Portal sagt dem Mandanten bis dahin, dass die
   Datei abgewiesen ist (`REQ-LIFECYCLE-001`). Einen nicht abgesendeten Entwurf der Mandantenpost
   und ein nicht abgegebenes Formular (`PENDING`, `DRAFT`) meldet er nicht: Der Mandant sieht den
   Stand dort und kann so nicht absenden. Gibt er im selben Augenblick ab, wartet einer auf den
   anderen, und einer von beiden erfährt es. Ist die Datei schon vor der Antwort abgewiesen, nimmt das
   Portal die Antwort nicht an.

Verworfene Dateien (Formular, Selbstauskunft, Entwürfe der Mandantenpost) merkt die Datenbank
oder der Worker im Speicherjournal zum Löschen vor.

Die Commit-Transaktion der Kanzlei-Uploads wiederholt die
Vorprüfung und schließt die Absicht über `app.settle_storage_intent` atomar
ab. Die Funktion verlangt eine Dokumentversion desselben Tenants mit genau
dieser Speicheridentität oder einen Rohergebnis- bzw. Archivverweis einer
Risikoanalyse desselben Tenants auf Bucket und Schlüssel sowie eine offene,
unbeanspruchte Absicht; ihre
Zeilensperre hält einen parallelen Worker-Claim bis zum Commit auf, und eine
bereits vom Worker beanspruchte Absicht lässt den Fachcommit scheitern. Das
E-Rechnungsarchiv journalisiert PDF und XML gemeinsam vor dem ersten PUT. Eine
Höherstufung journalisiert alle Versionen des Dokuments vor dem ersten PUT
(`runJournaledUploads`) und schließt sie mit einem Commit ab; scheitert ein
Schritt, werden alle bereits geschriebenen Absichten freigegeben.
Scheitert der Commit, bleibt die Absicht mit gebundener Objektversion offen;
`storage-compensation.ts` journalisiert nur noch nachgelagert, wenn die
Absicht nicht mehr offen ist. Der Cleanup-Worker löst offene Absichten nach
der Sicherheitsfrist von 30 Minuten, unter Object Lock erst nach dem
Retention-Ende, auf: referenziert (`REFERENCED`), unreferenziert
versionsgenau gelöscht oder nie geschrieben (`ABSENT`, nur für Absichten ohne
gebundene Objektversion).

Ablauf, Journal, Abschluss, Freigabe und Kompensation liegen als gemeinsame
Quelle für Web-App und Worker in `@taxtronik/db`
(`packages/db/src/journaled-upload.ts`, `packages/db/src/storage-intent.ts`),
ebenso das Anlegen von Dokument und erster Version aus dem Storage-Commit.
`journaled-upload.ts`, `storage-intent.ts`, `storage-compensation.ts` und
`upload-helpers.ts` der Web-App binden sie an Tenant-Transaktion,
SYSTEM-Kontext der Kanzlei, Logger und den bedingten PUT aus `@taxtronik/storage`. Der
Worker-Job `fibu-abholung` (`FIBU-NACHWEIS-001`) nutzt denselben Ablauf ohne
eigene Vorprüfungs-Transaktion, weil er vor dem Download prüft, und schreibt
in Logfelder statt der Fehlermeldung nur die Fehlerklasse; die Journalspalte
`failure` erhält in beiden Fällen die Meldung.

Risiko-Archiv (Subsumtions-Snapshot, `risk/archive.ts`) und Engine-Rohergebnis
der Risikoanalyse (`risk/raw-store.ts`) folgen demselben Ablauf im GoBD-Bucket:
Die gzip-Bytes werden als App-eigene Ausgabe ohne Virenscan mit Schutzstufe
GoBD vorbereitet, die Speicherabsicht wird journalisiert und erst danach unter
einem je Versuch neuen, tenantgebundenen Schlüssel (`tenants/<Tenant>/gobd/…`)
bedingt geschrieben. Die Archivtransaktion setzt Archivzeitpunkt und
Archivverweis und schließt die Absicht ab; das Rohergebnis schließt die
Transaktion ab, die die Analyse mit ihrem Verweis anlegt (`risk/persistence.ts`).
Diese Verweise tragen keine Objektversion; als Bezug gelten Bucket und
Schlüssel. Der Cleanup-Worker wertet sie bei der Referenzprüfung wie
Dokumentversionen aus: ein Verweis desselben Tenants schließt die Absicht als
`REFERENCED`, ein tenantfremder Verweis ist ein Integritätsvorfall ohne
Löschung. Scheitert die Fachtransaktion, etwa weil sich der Subsumtionsstand
während des Schreibens geändert hat, bleibt die Absicht mit gebundener
Objektversion offen und wird nach dem Retention-Ende versionsgenau gelöscht.

Der Mandantenposteingang persistiert für jede Anlage zuerst eine PENDING-
Staging-Identität mit unveränderlichem Bucket, Key, Hash, Größe, MIME-Typ,
Originalname und Position. Das Ergebnis der Virenprüfung trägt der Worker ein;
Submit bindet das kanonische Mehrdatei-Manifest atomar an die Nachricht. Dieser Pfad erzeugt vor einer Staff-Annahme bewusst noch kein
`Document`.

Beginnt Staff die ausdrückliche Annahme, wird das neu erzeugte PENDING-
Dokument als Resume-Reservierung an die Anlage gebunden. Der letzte
Attachment-Guard und Object-Commit laufen für diesen widerrufbaren Fachzustand
unter demselben Row-Lock wie die CLEAN-/ACCEPTED-Finalisierung. Eine danach
gewählte Ablehnung darf nur die nachweislich unvollständige Ein-Version-
Reservierung desselben Tenant-/Mandanten-/Hash-Scope lösen. Die feste finale
Storage-Identität wird vor dem Entfernen von Version und leerem Dokument
atomar als `StorageOrphan` journalisiert.

Die Reservierung hält Titel und Dokumenttyp des ersten Versuchs fest. Die
Kanzleiansicht zeigt beide nach dem Neuladen schreibgeschützt an und setzt genau
damit fort. Eine abweichende Angabe wird mit Titel und Typ der Reservierung
abgewiesen, eine nicht mehr fortsetzbare Reservierung mit dem Hinweis auf die
Ablehnung. Scheitert schon die Vorbereitung vor dem Journaleintrag, verspricht
die Meldung keine Fortsetzung.

Ungeprüfter Entwurf (29. Dezember 2026): Vor dem Löschen fragt der Worker jede Tabelle, die eine
Datei nennt, auch Lohnanlagen, Anhänge des Posteingangs, Auskunftspakete und Archive des
Prüfprotokolls. Bis dahin zählten nur Dokumentversionen und Risikoanalysen; die Vormerkung einer
anderen Datei hätte sie gelöscht. Eine Vormerkung des Posteingangs für seine eigene
Zwischenablage gilt weiter, auch wenn die Zeile noch steht.

Ungeprüfter Entwurf (30. Dezember 2026): Jede Tabelle mit Speicherort nimmt nur die vier
Dokument-Buckets und einen Schlüssel der eigenen Kanzlei ohne `..` und doppelte Schrägstriche an.
SeaweedFS fasst doppelte Schrägstriche zusammen; ein so geschriebener Ort hätte beim Vergleich
nicht als Verweis auf die Datei gezählt. Die Bereinigung löscht zusätzlich nichts unter einem nicht
normalisierten Schlüssel, sondern meldet einen Integritätsvorfall.

## Bekannte Abweichungen und Grenzen

Die Umsetzung ist teilweise: Die im Scope zunächst allgemein formulierte
Vorab-Journalisierung als wiederaufnehmbare PENDING-Dokumentversion gilt nicht
für alle geschützten Uploadpfade. Die direkten Upload-Pfade journalisieren
stattdessen eine Speicherabsicht vor dem Write; ein abgebrochener Upload wird
dort nicht wiederaufgenommen, sondern vom Cleanup-Worker aufgelöst. Ein
unverknüpftes Objekt aus Risiko-Archiv oder Engine-Rohergebnis bleibt unter
Object Lock bis zum Retention-Ende bestehen und wird erst danach gelöscht.
Risiko-Objekte, die vor der Journalisierung dieser Pfade ohne Speicherabsicht
geschrieben wurden, erfasst der Worker nicht; eine Bestandsinventur dieser
Altobjekte erfolgt nicht. Bestehende Analysen behalten ihre bisherigen
Schlüssel.

Abgelaufene oder verworfene Inbox-Drafts werden durch einen eigenen Worker
erfasst. Er löscht Bytes nicht unjournalisiert, sondern übergibt die feste
Storage-Identität idempotent an den gemeinsamen Orphan-Kompensationspfad.
Das gilt auch für bereits `CLEAN` finalisierte, aber nie abgesendete
`PENDING_REVIEW`-Anlagen eines mindestens 24 Stunden alten `EXPIRED`- oder
`DISCARDED`-Batches. `message_id IS NULL` und der terminale Batchstatus bilden
dabei gemeinsam die Abgrenzung zu abgesendeten Eingängen.
Ein dauerhafter Orphan-Eintrag schließt dieselbe Identität unabhängig von
seinem späteren Bereinigungsstatus aus weiteren Cleanup-Batches aus. Findet die
eindeutige Storage-Recovery bei einem mindestens 24 Stunden alten, terminalen
PENDING-Draft keine Bytes, entfernt der Worker ausschließlich den nie
abgesendeten Intent und koppelt dies atomar an einen inhaltsfreien Auditnachweis.
Offene, bereits abgesendete `PENDING_REVIEW`-Eingänge werden davon bewusst
nicht erfasst.

Fehlt einem Orphan-Journal aus einem unterbrochenen Commit noch die konkrete
Storage-Version, löscht der gemeinsame Worker nicht über einen bloßen
Delete-Marker. Er recoveriert zuerst genau eine Hash-/Größen-identische
Objektversion, bindet deren ID dauerhaft am Journal und löscht anschließend
versionsgenau. Für Dateien aus der Zeit, als `general` nicht versioniert war,
bindet er die Null-Version des Object Stores (ID `null`); geschützte Objekte ohne Version bleiben ein
Fehler. Abwesenheit, Mehrdeutigkeit oder ein Bindungskonflikt bleiben als
wiederholbarer Fehler offen. Eine vor dem Write journalisierte Absicht, unter
deren Schlüssel nach der Sicherheitsfrist weder eine Version noch ein
Delete-Marker existiert, wurde dagegen nie geschrieben und wird als `ABSENT`
abgeschlossen.

## Fachliche Prüffragen

- Müssen sämtliche geschützten Uploadwege zwingend auf den Vorab-Intent migriert werden?
- Wie lange dürfen PENDING-Intents bestehen und wer bearbeitet Konflikte?
- Welche Betriebsnachweise sind bei `LOG_ONLY` erforderlich?
- Wie werden nicht dokumentgebundene geschützte Blobs inventarisiert?

## Technische Nachweise

Die Auslieferungsregressionen prüfen echte HTTP-Handler und entpackte
ZIP-Inhalte mit `PENDING`, `INFECTED`, `ERROR` und fehlendem Abschlusszeitpunkt
einschließlich einer älteren sauberen Version. Sie belegen, dass gesperrte
Versionen weder gelesen noch als Abruf auditiert werden. Der Lifecycle-Test
verbindet die echten Upload-/Finalize-Helper mit dem allgemeinen Ladepfad;
Archivtests prüfen die Abschlussfelder erzeugter PDF-/XML-Ausgaben. Abgeschlossene
historische Ausgaben benötigen für dieses Gate keine nachträglich ergänzte
Storage-Version-ID. Diese Tests ersetzen keine Bestandsinventur der Kanzlei.

Die resumierbaren Tests belegen Reihenfolge, Tenantgrenze, Recovery,
Idempotenz und CAS-Finalisierung. Helper-Tests prüfen die persistierte
Speicheridentität. Kompensationstests belegen Orphan-Upsert und den sichtbaren
`LOG_ONLY`-Fall. Inbox-DB- und Worker-Tests belegen den atomaren Abbruch der
PENDING-Reservierung, Scope-/Hash-/Mehrversions-Rollback und die
versionsgenaue Recovery vor physischer Löschung. `accept-attachment-db.test.ts`
belegt den Abbruch nach dem Journaleintrag, die Abweisung geänderter Angaben und
die Fortsetzung mit demselben Dokument. Die Tests zeigen zugleich
nicht, dass jeder Aufrufer den
zweiphasigen Helper verwendet.

`upload-abschluss-db.test.ts` führt den Worker gegen PostgreSQL aus: sauber, befallen, abweichend,
fehlend, Abbruch nach dem Ablegen, zwei Läufe zugleich, Frist, Weitermeldung und den Hinweis bei
Abweisung je Eingang. `antwort-dokument-db.test.tsx` prüft den Stand an der Antwort im Portal,
`internal-comment-theme.test.ts` in der Kanzlei. `portal-upload.test.ts`
belegt die Reihenfolge im Portal, `portal-uploads-db.test.ts` und `einladung-db.test.ts` die Wege mit
der Anmeldung `taxtronik_portal`. `gwg-gast-dateien.test.ts` und `angriff-kontakt-dokumente.test.ts`
versuchen fremde, belegte und falsch geformte Speicherorte. `angriff-portal-spalten.test.ts` trägt
selbst ein Prüfergebnis ein, `angriff-portal-fremde-datei-db.test.ts` und
`angriff-portal-speicher-db.test.ts` nennen den Speicherort einer internen Datei.

Die Journal-Tests der direkten Upload-Pfade belegen die Reihenfolge
Vorprüfung, Journal, PUT und Abschluss in der Commit-Transaktion, eine
auflösbare offene Absicht nach einem Abbruch zwischen PUT und Commit, das
Ausbleiben jedes Writes bei gescheiterter Vorprüfung, infizierten Bytes oder
gescheitertem Journal und die Kompensation nur als Rückfallebene.
`journal-eigene-transaktion-db.test.ts` belegt mit der App-Rolle, dass die Absicht vor
dem PUT auf einer anderen Verbindung sichtbar ist und den Abbruch der Fachtransaktion
überlebt, für ein Konto ohne Leitung wie für die Leitung.
Die Tests des gemeinsamen Bausteins in `packages/db`
(`storage-intent-journal.test.ts`, `journaled-upload-core.test.ts`) prüfen
dieselben Fälle ohne Datenbank, dazu den Ablauf ohne Vorprüfung, den
Fehlervermerk bei gescheitertem Vermerk, `LOG_ONLY` und die Log-Regel mit
Fehlerklasse statt Meldung.
PostgreSQL-Tests belegen den Abschluss ausschließlich über die eng gebundene
Definer-Funktion, die offene Absicht nach zurückgerollter Fachtransaktion,
`ABSENT` nur ohne gebundene Objektversion und einen bis zum Fachcommit
wartenden Worker-Claim. Der Worker-Datenbanktest belegt versionsgenaue
Löschung, `ABSENT`, `REFERENCED` und das Warten auf das Retention-Ende.

Die Risiko-Tests (`archive.test.ts`, `persistence.test.ts`) belegen für
Archiv-Snapshot und Rohergebnis die Reihenfolge Journal, PUT, Verweis und
Abschluss, das Ausbleiben jedes Writes bei gescheitertem Journal, die offen
bleibende Absicht bei gescheiterter Fachtransaktion und eine auflösbare Absicht
nach einem Abbruch zwischen PUT und Commit. PostgreSQL-Tests belegen den
Abschluss über Rohergebnis- und Archivverweis desselben Tenants und die
Ablehnung eines tenantfremden Verweises; Worker-Tests belegen `REFERENCED`
statt Löschung für beide Verweisarten, auch nach verlorener Commit-Antwort.

### Ergänzung: Mandanten-Assistenten

Die revisionsgebundenen Ausgaben nach `CLIENT-ASSISTANCE-001` nutzen denselben
zweiphasigen Helper. Die Ausgabe reserviert eine feste Revision/Format/Generator-
Identität und bindet ihre PENDING-Dokumentversion in der Journaltransaktion.
Feste PDF-/DOCX-Zeitstempel erlauben identische Wiederaufnahmebytes. Die übrigen
oben beschriebenen Grenzen anderer Uploadwege bleiben unverändert. Nachweise:
`apps/web/src/server/client-assistance/__tests__/outputs.test.ts` und
`apps/web/src/server/client-assistance/__tests__/snapshot.test.ts`.
