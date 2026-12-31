---
id: DOC-VERSION-IMMUTABILITY-001
title: Geschützte Dokumentversionen nur anfügen und Schutz nicht herabsetzen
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
  status: implemented
  summary: >-
    Neue Inhalte werden als neue Version mit eigenem Dateityp gespeichert. Eine
    Höherstufung sichert alle Versionen; eine bereits geschützte Version bleibt
    bestehen und erhält bei längerer Frist eine geschützte Nachfolgeversion.
    Herabstufung, GwG-Tierwechsel und Verkürzung einer gesetzten GoBD-Frist
    werden blockiert.
sources:
  - kind: product_documentation
    citation: Benutzerhandbuch Dokumente, Versionen und Schutzstufen
    path: docs/anwenderdoku/dokumente.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 146 Abs. 4 AO
    url: https://www.gesetze-im-internet.de/ao_1977/__146.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_guidance
    citation: GoBD in amtlicher AO-Handbuchfassung 2025, Unveränderbarkeit und Protokollierung
    url: https://stberh.bundesfinanzministerium.de/ao/2025/Anhaenge/BMF-Schreiben-und-gleichlautende-Laendererlasse/Anhang-33/inhalt.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - packages/storage/src/service.ts
  - apps/web/src/server/storage/document-preview.ts
  - apps/web/src/server/documents/delivery-readiness.ts
  - apps/web/src/server/documents/delivery.ts
  - apps/web/src/app/api/staff/documents/download/route.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/client-documents-block.tsx
  - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
  - apps/web/src/server/storage/retag-policy.ts
  - apps/web/src/app/staff/(protected)/documents/actions.ts
  - apps/web/src/server/forms/revision-download.ts
  - packages/db/prisma/migrations/20260831280000_form_submission_revisions/migration.sql
  - packages/db/prisma/migrations/20260831300000_form_revision_source_guard/migration.sql
  - packages/db/prisma/migrations/20260901008000_portal_inbox_reject_pending_acceptance/migration.sql
  - apps/web/src/server/inbox/accept-attachment.ts
  - apps/web/src/server/inbox/staff-mutations.ts
  - apps/worker/src/jobs/storage-orphan-cleanup.ts
  - apps/web/src/server/documents/retag.ts
  - apps/web/src/app/api/staff/admin/audit/export/route.ts
  - packages/storage/src/index.ts
  - apps/web/src/app/api/staff/invoices/[id]/zugferd/route.ts
  - apps/web/src/app/api/staff/invoices/[id]/xrechnung/route.ts
  - apps/web/src/server/invoicing/archive.ts
  - apps/web/src/server/inbox/attachment-delivery.ts
  - apps/web/src/app/api/staff/knowledge/attachments/[id]/route.ts
  - apps/web/src/app/poa/sign/document/route.ts
  - apps/web/src/app/staff/(protected)/mailbox/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
  - apps/web/src/components/document-dialogs.tsx
  - apps/web/src/lib/document-file-name.ts
  - apps/web/src/server/documents/journaled-upload.ts
  - apps/worker/src/jobs/document-version-mime-backfill.ts
  - packages/db/src/document-version-mime.ts
  - packages/db/src/journaled-upload.ts
  - packages/db/prisma/migrations/20261222121000_document_version_mime_type/migration.sql
  - packages/db/prisma/migrations/20261222121002_form_source_protected_copy/migration.sql
  - packages/db/prisma/migrations/20261222121003_gwg_evidence_protected_copy/migration.sql
  - packages/db/prisma/migrations/20261222129000_form_revision_unversioned_source/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130500_dokumentversion_verweise_festschreibung/migration.sql
  - packages/db/prisma/sql/functions/app.protect_immutable_document_version().sql
  - apps/web/src/server/documents/storage-binding.ts
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - packages/storage/src/__tests__/object-version.test.ts
  - apps/web/src/server/documents/__tests__/delivery.test.ts
  - apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
  - apps/web/src/server/documents/__tests__/delivery-lifecycle.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route.test.ts
  - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
  - apps/web/src/server/storage/__tests__/retag-policy.test.ts
  - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
  - packages/db/src/__tests__/workflow-expansion.test.ts
  - apps/web/src/server/forms/__tests__/revision-download.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/rejection.test.ts
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
  - apps/web/src/server/documents/__tests__/retag-db.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-audit.test.ts
  - apps/web/src/app/api/staff/admin/audit/export/__tests__/route.test.ts
  - packages/storage/src/__tests__/verified-read.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-integrity.test.ts
  - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/integrity.test.ts
  - apps/web/src/app/api/staff/invoices/[id]/zugferd/__tests__/route.test.ts
  - apps/web/src/app/api/staff/invoices/[id]/xrechnung/__tests__/route.test.ts
  - apps/web/src/server/invoicing/__tests__/archive.test.ts
  - apps/web/src/server/invoicing/__tests__/archive-lock-call-sites.test.ts
  - apps/web/src/server/inbox/__tests__/attachment-delivery-integrity.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment.test.ts
  - apps/web/src/app/api/staff/knowledge/attachments/[id]/__tests__/route.test.ts
  - apps/web/src/app/poa/sign/document/__tests__/route-snapshot.test.ts
  - apps/web/src/server/mailbox/__tests__/import.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/import-client-doc.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
  - apps/web/src/server/documents/__tests__/version-mime-db.test.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route-db.test.ts
  - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/fremde-anfrage-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/client-documents-block.test.tsx
  - apps/web/src/components/__tests__/retag-dialog.test.tsx
  - apps/worker/src/jobs/__tests__/document-version-mime-backfill-db.test.ts
  - apps/web/src/lib/__tests__/document-file-name.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/web/src/server/workflows/__tests__/year-end-db.test.ts
  - packages/db/src/__tests__/festschreibung-spalten.test.ts
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-dokumente.test.ts
feature_refs:
  - docs/anwenderdoku/dokumente.md
  - docs/development/module/dokumentenarchiv.md
related_rules:
  - DOC-OBJECT-LOCK-001
  - DOC-RETENTION-CLASS-001
  - FORM-SCHEMA-SNAPSHOT-001
tags:
  - versionierung
  - unveraenderlichkeit
  - retagging
---

# DOC-VERSION-IMMUTABILITY-001 — Geschützte Dokumentversionen nur anfügen und Schutz nicht herabsetzen

## Kurzfassung

TaxTronik überschreibt bei einem normalen Versionsupload keine bestehenden
Bytes, sondern legt eine weitere nummerierte Dokumentversion an. Eine bereits
geschützte Version wird auch beim Retagging nicht auf eine neue Speicheridentität
umgebogen; die höher geschützte Kopie wird angefügt. Eine Höherstufung sichert
alle Versionen des Dokuments, nicht nur die neueste. Schutzstufen und gesetzte
Retention dürfen nicht nachträglich abgesenkt werden.

## Wann gilt die Regel?

Die Regel gilt für neue Versionen und für die Umklassifizierung bestehender
Dokumente. Der besondere Append-Schutz beim Retagging gilt, wenn die neueste
Version bereits `immutable` ist. Jede ungeschützte Version zeigt nach der
Höherstufung auf ihre geschützte Kopie mit denselben Bytes; ihr altes Objekt
wird danach bestmöglich entfernt.

## Benötigte Angaben

- aktuelle Dokumentidentität und Identität jeder Version
- alte und neue Schutzstufe
- alte und neue Aufbewahrungsdauer
- Byteinhalt, Hash, erkannter Dateityp und konkrete Storage-Version der neuen Fassung
- unveränderter Mandanten-, Typ- und Zugriffsstand beim Commit
- Bindung an Vollmacht oder GwG-Prüfsnapshot

## Entscheidungslogik

| Wenn                                                              | Dann                                                                | Begründung                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| neue Fassung wird hochgeladen                                     | nächste Versionsnummer anfügen                                      | alte Fassung bleibt nachvollziehbar                                |
| Zielstufe ist niedriger                                           | Umklassifizierung blockieren                                        | gesetzter Schutz darf nicht entfernt werden                        |
| bestehender GwG-Nachweis soll Tier wechseln                       | blockieren und separates Dokument verlangen                         | eigener Vernichtungsworkflow muss erhalten bleiben                 |
| GoBD-Frist soll verkürzt werden                                   | blockieren                                                          | bestehender COMPLIANCE-Lock ist nicht rücknehmbar                  |
| Stufe wird erhöht                                                 | jede ungeschützte Version mit Lock neu speichern                    | der Schutz gilt für die ganze Versionsgeschichte                   |
| GoBD-Frist wird verlängert                                        | neueste Version mit neuem Lock anfügen, Lock der übrigen verlängern | geschützte Historie nicht umbiegen, keine Fassung früher freigeben |
| geschütztes Dokument trägt noch ungeschützte Versionen            | bei erneuter Wahl des Typs nachträglich sichern                     | Bestand aus früheren Höherstufungen                                |
| Paralleländerung an Dokument, Typ oder einer Version wird erkannt | Commit mit Konflikt abbrechen                                       | kein stale write                                                   |
| neue Fassung hat einen anderen Dateityp als die erste             | Typ an der Version speichern, Dokument unverändert lassen           | jede Fassung wird mit ihrem eigenen Typ ausgeliefert               |
| Dokument ist an versendete Vollmacht oder GwG-Nachweis gebunden   | neue Version blockieren                                             | gebundener Snapshot bleibt stabil                                  |

## Ausnahmen und Grenzfälle

Metadatenänderungen innerhalb derselben Schutzstufe können ohne neue Bytes
erfolgen, soweit Frist und Tier gleich bleiben und keine Version ungeschützt
ist. Die alte ungeschützte Storage-Kopie einer gesicherten Version bleibt nicht
als eigene historische Version erhalten; Versionsnummer, Bytes, Hash und
Erstellungsangaben ändern sich dabei nicht. Ein fehlgeschlagener DB-Commit nach
neuem Store-Objekt führt zur Orphan-Kompensation, nicht zum stillen Erfolg.

## Beispiele

### Normalfall

Zu einem GoBD-Dokument wird eine korrigierte Datei hochgeladen. Version 1
bleibt unverändert; Version 2 erhält eigene Bytes, Hash, Storage-Version und
Audit-Eintrag.

Ein allgemeines Dokument mit drei Versionen wird als Rechnung eingestuft. Alle
drei Versionen liegen danach mit Object-Lock im GoBD-Bucket; keine lässt sich
vor Fristablauf ändern oder löschen.

### Grenzfall

Ein bereits geschützter GwG-Beleg soll in GoBD umklassifiziert werden. Das
Produkt blockiert den Tierwechsel. Benötigt die Kanzlei dieselben Bytes auch
für einen anderen Aufbewahrungszweck, muss sie ein separates Dokument mit
eigener Klassifikation anlegen.

## Umsetzung in TaxTronik

Allgemeine Downloads, Vorschauen und Sammel-/DATEV-Exporte wählen zuerst die
neueste Version ohne Scanfilter in der Versionsauswahl. Nur wenn diese `CLEAN`
und mit `scanCompletedAt` finalisiert ist, dürfen ihre Bytes ausgeliefert
werden. Andernfalls bleibt das Dokument für diesen Abruf gesperrt; eine
ältere saubere Version wird nicht als vermeintlich aktueller Beleg eingesetzt.
Die Prüfung verändert weder historische Bytes noch Hashes oder Schutzfelder.

Ist eine konkrete `storageVersionId` gespeichert, geben Byte- und Streamleser
sie an den S3-GET weiter. Das gilt auch für Vorschau, Retag-Quellbytes,
Rechnungsarchive, DATEV-/Sammel-Exporte, Wissensanlagen, Inbox-Übernahmen und
GwG-Originale. Ein Fehler beim Abruf dieser Version erlaubt keinen zweiten
Abruf des aktuellen Schlüssels. Historische bereits finalisierte Datensätze
ohne Storage-Version-ID bleiben beim bisherigen Key-Abruf; das ist keine
nachträglich erfundene Versionsbindung. Wege mit gebundener Fassung
(Formular-Rückgabe, historischer Formular-Download, Bescheid-Rückmeldung)
verlangen die Storage-Version nur von geschützten Fassungen: Der Bucket `general`
ist erst seit dem 30. Dezember 2026 versioniert. Bei älteren Dateien stehen Schlüssel, Größe und
Hash für die Fassung (`server/documents/storage-binding.ts`). Akzeptierte Inbox-Anlagen und
Wissensanlagen prüfen ebenfalls den Abschlussstatus der tatsächlich
ausgewählten Dokumentversion.

Jeder Leser einer Dokumentversion oder Anlage mit gespeicherter Fassung prüft
zusätzlich Größe und SHA-256 der gebundenen Version über den gemeinsamen
Leseweg von `@taxtronik/storage` (`fetchVerifiedObjectBytes`,
`streamVerifiedObject`); einen ungeprüften Stream-Leser gibt es nicht mehr. Das
umfasst Download und Vorschau, Sammel- und DATEV-Export, ZUGFeRD- und
XRechnung-Abruf, das Nachziehen der XRechnung aus der archivierten Hybrid-PDF,
Retag-Quellbytes, Abruf und Übernahme von Posteingangsanlagen, die Archivierung
von Smart-Postfach-Anhängen, Wissensanlagen, die Textübernahme der Subsumtion,
das Unterzeichnungsdokument einer Vollmacht sowie Lohn-, Formular-, GwG- und
Mandantenassistenz-Quellen. Abweichende Bytes werden weder ausgeliefert noch
weiterverarbeitet: Gestreamte Abrufe brechen die Antwort ab, bei abweichender
angekündigter Länge schon vor dem ersten Byte; gepufferte Pfade lehnen mit
ihrer bisherigen Meldung ab; der DATEV-Export führt einen solchen Beleg wie ein
fehlendes Objekt in `index.csv` als FEHLT ohne Hash. Ohne gespeicherte
Erwartung lesen nur die Bereitschaftsprobe des Speichers und die
Engine-Rohergebnisse der Risikoanalyse.

Welche Dokumente eine Sammelausgabe verlassen haben, belegt genau ein
Abrufnachweis je Auslieferung; diese Nachweisform hat der Product Owner am
2026-10-07 bestätigt. Der ZIP-Sammeldownload schreibt `document.download.bulk`
mit Anzahl, allen ausgelieferten Dokument-IDs in Archivreihenfolge (ein zugleich
einzeln und per Ordner gewähltes Dokument einmal) und den gewählten Ordnern. Der
DATEV-Belegexport schreibt `client.belege.export` mit dem Mandanten als
Ressource, Anzahl, allen exportierten Dokument-IDs in Archivreihenfolge und dem
Zeitraum. Beide Nachweise entstehen erst nach Größen-, Eintrags- und
Slot-Prüfung und vor dem ersten ausgelieferten Byte; abgelehnte Exporte (413/429)
erzeugen keinen. Weder die Auswahl noch die ID-Liste wird gekürzt; feste
Obergrenzen lehnen zu große Ausgaben vorab ab. Ein DATEV-Beleg, dessen Objekt erst beim Streamen fehlt,
bleibt im Nachweis und erscheint in `index.csv` als FEHLT. Einzelabrufe
protokollieren `document.download` mit der Dokument-ID, Vorschauen
`document.preview` nur beim tatsächlichen Byteabruf. Der CSV-Export des
Prüfprotokolls weist Anzahl und IDs beider Sammelereignisse in der Spalte
„Details“ aus; DATEV-Exporte vor dieser Ergänzung tragen keine ID-Liste und
erscheinen dort nur mit ihrer Anzahl.

Ungeprüfter Entwurf (22. Dezember 2026) für diesen und die beiden folgenden
Absätze: Der DATEV-Belegexport nimmt keine Belege aus dem Papierkorb auf.
`manifest.txt` nennt Anzahl und Titel dieser Belege und der Belege ohne
bestandene Virenprüfung, der Abrufnachweis nur ihre Anzahl. Der Zeitraum gilt
nach Kalendertagen in Europe/Berlin; `index.csv` führt Beträge mit zwei
Nachkommastellen.

Ungeprüfter Entwurf (29. Dezember 2026): Belege, die die exportierende Person nicht sehen darf
(Lohnunterlagen, vertrauliche Subsumtionen, Übergabeakten), nennt `manifest.txt` nur mit ihrer
Anzahl. Auch der Abrufnachweis führt diese Anzahl (`omittedHidden`). Titel und Grund bleiben
verborgen. Ob schon die Anzahl zu viel sagt, ist fachlich zu bestätigen.

Ungeprüfter Entwurf (30. Dezember 2026): Ein DATEV-Belegexport umfasst höchstens 40.000 Belege,
deren Titel und Dateiangaben zusammen höchstens 24 MiB belegen. Gezählt wird jeder GoBD-Beleg im
Zeitraum, den die Person sehen darf, auch im Papierkorb und ohne bestandene Virenprüfung, weil
`manifest.txt` ihn nennt. Verborgene Belege zählen nicht mit, und die Ablehnung erwähnt sie nicht. Die
Datenbank prüft beides, bevor der Export die Angaben lädt. Darüber lehnt er mit 413 ab und verweist
auf einen kürzeren Zeitraum; er kürzt nie. Den Zeitraum bietet die Dokumentenliste des Mandanten an.
Die Grenzen sind technisch (Speicher der Kanzlei, 2 GB) und folgen aus keiner Norm.

Ungeprüfter Entwurf (31. Dezember 2026): FEHLT heißt in `index.csv` des DATEV-Belegexports nur, dass
der Object Store geantwortet hat und der Beleg nicht da oder beschädigt ist: Das Objekt gibt es nicht,
Größe oder SHA-256 weichen ab, oder der Speicher meldet zweimal nacheinander einen inneren Fehler oder
bricht die begonnene Übertragung zweimal ab (verlorenes Volume). Jede andere Störung, auch 403 und 503, sagt nichts über den Beleg.
Der Export liest dann alle fünf Sekunden erneut und beginnt nach insgesamt zwei Minuten keinen weiteren
Versuch. Danach bricht er das Archiv sichtbar ab; ein vollständiges Archiv, das vorhandene Belege als FEHLT führt, entsteht nicht.
Den ersten Beleg liest er vor Antwort und Nachweis: Ist der Speicher schon zu Beginn gestört, lehnt er mit
503 ab, und es gibt keinen Nachweis. Bricht ein begonnener Export ab, bleibt `client.belege.export`
bestehen, weil Belege das Haus schon verlassen haben können, und `client.belege.export.aborted` hält
Ausgang und Anzahl der ausgegebenen Belege fest. Die Zeitgrenzen sind technisch und folgen aus keiner Norm.

Jede Version trägt den beim Upload aus ihren Bytes erkannten Dateityp
(`document_version.mime_type`). Download, Vorschau, Sammel- und DATEV-Export,
Portal, Archiv und die Übernahme in andere Bereiche verwenden den Typ der
ausgelieferten Fassung; `document.mime_type` bleibt der Typ der ersten Fassung
und dient Versionen ohne eigenen Wert als Rückfall. Der Worker-Job
`document-version-mime-backfill` trägt ihn für Bestandsversionen von Dokumenten
mit mehreren Fassungen aus den geprüften Bytes einmalig nach. Die Datenbank
erlaubt an einer geschützten Version nur diesen Übergang von leer auf einen Wert,
auch bei zugeordneten GwG-Nachweisen; ein gesetzter Typ ist unveränderlich.

Eine Höherstufung kopiert alle ungeschützten Versionen in einem Vorgang:
`runJournaledUploads` liest und prüft erst alle Fassungen, journalisiert sie und
schreibt danach; ein Commit stellt alle Versionen um oder keine. Verlängert ein
Typwechsel die GoBD-Frist, kommt die neueste Fassung mit neuem Lock als weitere
Version hinzu, und der Lock der übrigen geschützten Fassungen steigt vor dem
Commit auf dasselbe Ende. Lässt sich ein Lock nicht verlängern oder fehlt einer
geschützten Fassung die Storage-Version, bricht der Vorgang ab. Scheitert erst
der Commit, bleiben bereits verlängerte Locks bestehen; verkürzt wird nie. Der
Auditeintrag nennt die gesicherten Versionsnummern.

Auch an einem bereits zugeordneten GwG-Nachweis lässt die Datenbank den Übergang
einer ungeschützten Version auf die geschützte Kopie derselben Bytes zu. Nummer,
Hash und Größe bleiben gleich, jede andere Änderung ist dort gesperrt. Während
einer Vernichtung ist auch dieser Übergang gesperrt.

Die New-Version-Route sperrt Referenzen erneut, bestimmt die nächste Nummer in
der Commit-Transaktion und fügt die Version an. `retag-policy.ts` entscheidet
über Metadatenänderung, Re-Store oder Blockade. Die Retag-Action stabilisiert
Dokument und Zieltyp per Lock und vergleicht vor dem Commit jede Version mit dem
gelesenen Stand; bei einem bereits unveränderlichen Ausgang erzeugt sie eine
neue Version statt eines Updates.

Eine an FormSubmissionRevisionFile gebundene frühere Einreichung behält ihre
Versionsidentität auch dann, wenn der allgemeine Beleg ursprünglich mutable war.
Ein enger Datenbanktrigger sperrt Updates von Identität, Inhaltshash, Größe und
ursprünglichen Erstellungsangaben; der Fremdschlüssel verhindert das Löschen der
gebundenen Version. Den Speicherort darf nur der Übergang von ungeschützt auf
geschützt mit gleichem Hash, gleicher Größe und konkreter Storage-Version ändern,
damit die Höherstufung auch diese Fassung sichert. Jede andere Umstellung auf
neue Bytes scheitert, und der neue Storage-Commit wird kompensiert.
Scanstatusänderungen bleiben möglich, damit eine spätere Quarantäne auch den
historischen Download sperrt. Neue Korrekturbytes können als weitere Version
hinzukommen. Daraus entsteht keine neue gesetzliche Aufbewahrungsfrist.

Eine besondere Löschfreigabe gilt ausschließlich für die noch nicht
finalisierte Resume-Reservierung einer Inbox-Annahme: genau eine Version,
`PENDING`, ohne Storage-Version, ungeteilt, mandantengleich und mit demselben
Hash wie die weiterhin `PENDING_REVIEW`-gebundene Anlage. Nur die enge
SECURITY-DEFINER-Funktion darf diese Version nach atomarem Orphan-Journal
entfernen und die Anlage ablehnen. CLEAN-, Mehrversions-, Scope- oder
Hashabweichungen öffnen diese Ausnahme nicht. Ein Journal ohne konkrete
Storage-Version muss sie vor physischer Löschung eindeutig recovern und binden.

Ungeprüfter Entwurf (29. Dezember 2026): Ein Kontakt legt in der Datenbank nur die erste Fassung
eines eigenen Uploads an, weitere nur am Beleg eines offenen Formulars. Ändern kann er eine
eigene Fassung nur, solange ihre Prüfung aussteht, und dort nur Prüfstand und
Storage-Version. Bis dahin hätte er mit eigenen Datenbankbefehlen den Prüfstand oder den
Speicherort eines abgegebenen Belegs ersetzen können.

## Bekannte Abweichungen und Grenzen

Beim Quellcode-Abgleich vom 1. Oktober 2026 wurde eine Abweichung festgestellt:
Die zentrale Auslieferung ignorierte vorhandene S3-Version-IDs und konnte
dadurch eine neuere Storage-Fassung unter demselben Key lesen. Der
versionsgebundene Abruf korrigiert diesen Pfad; Altbestände ohne Version-ID
erhalten dadurch keine zusätzliche Speicheridentität.

Keine bekannte technische Abweichung innerhalb des Scopes geschützter
Versionen und Schutz-Herabstufungen. Frühere Höherstufungen sicherten nur die
neueste Version; ältere Versionen solcher Dokumente liegen weiter ungeschützt,
bis der Typ des Dokuments erneut gewählt wird („Versionen sichern“). Ein
automatischer Nachtrag erfolgt nicht. Ist eine ungeschützte Altfassung im
Object Store nicht mehr lesbar oder weicht sie von ihrem Hash ab, wird das
Dokument insgesamt nicht höhergestuft. Außerdem belegt Versionierung weder die
richtige fachliche Klassifikation noch die Ordnungsmäßigkeit sämtlicher vor- und
nachgelagerter Prozesse.

Der Dateityp einer Fassung stammt aus der Erkennung beim Upload. Formate, die
sich in den Bytes nicht unterscheiden (etwa OpenDocument als ZIP), behalten den
allgemeineren Typ; ihre Dateiendung steht dann im Titel. Weicht sie bei einer
neuen Fassung ab, ändert die Route die Endung im Titel und nennt den vorigen Titel
im Auditeintrag.

## Fachliche Prüffragen

- Ist die Sicherung aller Versionen bei jeder Höherstufung fachlich zutreffend (Festlegung vom 22. Dezember 2026, ungeprüft)?
- Welche Metadatenänderungen sind ohne neue Version fachlich zulässig?
- Sind alle fachlichen Snapshot-Bindungen vollständig als Versionssperre erfasst?
- Wie werden Korrekturen nach Fehlklassifikation dokumentiert?

## Technische Nachweise

`object-version.test.ts` simuliert unterschiedliche Bytes für aktuellen Key
und gebundene Version und prüft beide realen Storage-Leser sowie Abbruch ohne
Fallback bei fehlender Version. Die Delivery-Regression weist die Weitergabe
aus dem DB-Ladepfad an Download und Preview nach. Inbox-Tests belegen
Versionsweitergabe und die Sperre eines später infizierten Archivdokuments.

Download- und Preview-Routentests prüfen Staff-/Portal-Abrufe einschließlich
des tatsächlichen Preview-Streams. Die Lesetests der übrigen Pfade lassen die
Größen- und SHA-256-Prüfung überwiegend echt laufen (S3 am Storage-Client
gemockt) und belegen identische Bytes bei passender Fassung sowie Abbruch oder
Ablehnung bei abweichenden Bytes gleicher Länge und abweichender angekündigter
Länge; Retag-, Rechnungsarchiv- und Postfachtests belegen die Bindung an Größe
und SHA-256 und die Ablehnung über die Fehlerklasse. Sammel-/DATEV-Tests entpacken echte ZIPs und
belegen, dass eine gesperrte neueste Version auch bei vorhandenem älterem
sauberem Stand weder im Archiv noch in Abrufnachweisen erscheint. Sie prüfen
außerdem genau ein Ereignis je Sammelausgabe mit allen Dokument-IDs in
Archivreihenfolge (2.000 Dokumente ohne Kürzung, DATEV einschließlich eines erst
beim Streamen fehlenden Belegs) und beim DATEV-Export die Unterscheidung zwischen fehlendem Beleg und
gestörtem Speicher samt Abbruch und Ablehnung; `fremde-anfrage-db.test.ts` belegt, dass die hängende
Anfrage einer anderen Person keinen Beleg als FEHLT erscheinen lässt; der Audit-Exporttest prüft die Spalte
„Details“ für beide Ereignisse und für DATEV-Altereignisse ohne ID-Liste.

Retag-Race-Tests belegen den Abbruch bei Versionsdrift und das Anfügen statt
Update einer geschützten Version. `retag-db.test.ts` belegt gegen PostgreSQL die
Sicherung aller Versionen, die Verlängerung bestehender Locks, den Abbruch ohne
Teilstand und das Nachholen früherer Höherstufungen; `workflow-expansion.test.ts`
die Grenze des Formulartriggers. `version-mime-db.test.ts` prüft Upload, neue
Fassung, Download, Vorschau und Datenbankschutz des Dateityps je Version,
`document-version-mime-backfill-db.test.ts` den Nachtrag, der
DATEV-Datenbanktest Papierkorb, Berliner Tagesgrenzen, Beträge und die Obergrenzen für Anzahl und
Umfang. Policy-Tests
prüfen Höherstufung,
Herabstufung, GwG-Tierwechsel und Fristverkürzung. Der PoA-/GwG-Routentest
belegt ausgewählte Snapshot-Sperren; er ist kein Vollständigkeitsnachweis aller
fachlichen Bindungen. Der Inbox-Integrationstest belegt zusätzlich, dass nur
die unvollständige Resume-Reservierung atomar abgebrochen wird und parallele
Annahme, abweichender Hash, fremder Scope oder eine zweite Version fail-closed
bleiben.

`festschreibung-spalten.test.ts` versucht im jeweiligen Zustand jede Spalte zu ändern und
vergleicht das Ergebnis mit der Liste der zulässigen Änderungen. Die Probe ergänzt jede
Tabelle um eine Spalte, die keine Schutzfunktion kennt; auch sie muss fest sein.
`festschreibung-regeln.test.ts` prüft den gemeinsamen Vergleich und jede Spalte, die eine
Triggerfunktion nennt, gegen die Tabelle.
