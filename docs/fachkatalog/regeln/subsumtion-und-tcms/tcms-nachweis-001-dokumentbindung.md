---
id: TCMS-NACHWEIS-001
title: Nachweise des Tax-CMS nur aus gespeicherten Dokumenten des Mandanten, referenzierte Dokumente nicht still löschen
domain: subsumtion-und-tcms
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger TCMS und Qualitätssicherung
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Nachweise einer Kontrolldurchführung verweisen auf Dokumente der
    kanzleikonsole. Der Verweis an das Tax-CMS entsteht nur aus der
    gespeicherten, gescannten neuesten Version eines Dokuments genau dieses
    Mandanten; ausgeliefert wird nur über die Dokumentauslieferung der
    kanzleikonsole bei gleichem SHA-256 und gleicher Größe. Solange ein
    Nachweis verweist, sind Löschen und neue Versionen des Dokuments
    gesperrt; das gilt auch für Anlagen, die Kontakte im Mandantenportal zu
    einer Kontrollaufgabe hochladen, und für Anlagen einer Ereignismeldung
    im Portal (gebunden in der Transaktion der Ablage, frei erst nach
    eindeutiger Ablehnung der Meldung oder nach dem Verwerfen des
    Ereignisses). Ein gebundenes Dokument lässt sich nicht in eine GwG-,
    Personal- oder private Unterlage umklassifizieren und wird nicht von der
    GwG-Pflichtvernichtung erfasst (Ablage, Aktion und Datenbank für jede
    Rolle). Ein GwG-Beleg, der als Nachweis gebunden ist oder war (nur
    Altbestand), gilt nach einer Produktentscheidung zugleich als
    steuerliche Unterlage: Seine Aufbewahrung steigt auf die GoBD-Frist der
    Steuerunterlage, die GwG-Vernichtung ist erst nach Ablauf beider Fristen
    fällig, auch nach der Freigabe. Offen gebliebene Verknüpfungen nach
    unklarem Ausgang klärt die kanzleikonsole beim Öffnen der Durchführung
    über „Nachweise je Dokument“ des Tax-CMS: bestätigen, wenn der Dienst den
    Nachweis führt, freigeben, wenn nicht – nur nach eindeutiger Antwort.
    Ebenso wird ein Dokument frei, dessen Nachweis im Tax-CMS entfernt oder
    dessen Ereignis dort verworfen ist, wenn die Antwort darauf verloren ging.
    Eine Ereignismeldung mit offenem Ausgang wiederholt dieselbe Person mit
    demselben Idempotenzschlüssel und dem verschlüsselt gespeicherten Inhalt
    innerhalb von 23 Stunden (TCMS s10); danach bleiben die Anlagen gebunden
    und erscheinen der Kanzlei als ungeklärte Anlage – nie automatisch frei.
    Admins und Partner mit Zugriff auf den Mandanten ordnen sie einem
    Ereignis zu oder geben sie mit Pflichtbegründung frei, wenn das Tax-CMS
    bestätigt, dass kein Ereignis die Dokument-ID führt (TCMS s11).
sources:
  - kind: product_documentation
    citation: Leitfaden Tax-CMS-Oberflächen, Abschnitt 11 (Route Handler für Datei-Abrufe)
    path: docs/development/tcms-oberflaechen.md
    checked_at: '2026-10-19'
    primary: true
  - kind: product_documentation
    citation: Anwenderdokumentation Tax-CMS, Durchführungen und Nachweise
    path: docs/anwenderdoku/tax-cms.md
    checked_at: '2026-10-19'
    primary: false
  - kind: product_documentation
    citation: Technische Modulbeschreibung Dokumentenarchiv
    path: docs/development/module/dokumentenarchiv.md
    checked_at: '2026-10-19'
    primary: false
code_refs:
  - packages/db/prisma/migrations/20261120120000_berlin_retention_year/migration.sql
  - packages/db/prisma/sql/functions/app.tcms_gwg_evidence_tax_retention_until(timestamp).sql
  - packages/db/prisma/sql/functions/app.raise_tcms_gwg_evidence_retention(uuid).sql
  - apps/web/src/server/tcms/durchfuehrung/verweis.ts
  - apps/web/src/server/tcms/durchfuehrung/sperre.ts
  - apps/web/src/server/tcms/durchfuehrung/nachweis-aktion.ts
  - apps/web/src/server/tcms/durchfuehrung/nachweis-binden.ts
  - apps/web/src/server/tcms/durchfuehrung/nachweis-download.ts
  - apps/web/src/server/tcms/durchfuehrung/abgleich.ts
  - apps/web/src/server/tcms/abruf/auslieferung.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/page.tsx
  - apps/web/src/app/api/staff/clients/[id]/tcms/nachweise/[nachweisId]/route.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/actions.ts
  - apps/web/src/app/staff/(protected)/documents/actions.ts
  - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
  - apps/web/src/server/tcms/portal/anlagen.ts
  - apps/web/src/server/tcms/portal/anlagen-anhaengen.ts
  - apps/web/src/server/tcms/portal/meldung.ts
  - apps/web/src/server/tcms/portal/meldevorgang.ts
  - apps/web/src/components/tcms/portal/meldung-formular.tsx
  - apps/web/src/components/tcms/portal/offene-meldungen.tsx
  - apps/web/src/components/tcms/portal/meldebereich.tsx
  - apps/web/src/app/portal/(protected)/tcms/ereignis/page.tsx
  - apps/web/src/components/tcms/ereignisse/ungeklaerte-anlagen.tsx
  - apps/web/src/components/tcms/ereignisse/anlage-texte.ts
  - apps/web/src/server/tcms/hochgeladen.ts
  - apps/web/src/app/staff/(protected)/tcms/arbeitskorb/ansicht.tsx
  - apps/web/src/server/audit/labels.ts
  - apps/web/src/server/audit/query.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/page.tsx
  - apps/web/src/app/staff/(protected)/tcms/arbeitskorb/page.tsx
  - apps/worker/src/jobs/tcms-nachrichten.ts
  - packages/crypto/src/secret-slots.ts
  - apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/tcms/ereignis/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/actions.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20261019180000_tcms_document_reference/migration.sql
  - packages/db/prisma/migrations/20261019190000_tcms_document_reference_event/migration.sql
  - apps/web/src/server/documents/retag.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/actions.ts
  - packages/db/prisma/migrations/20261020100000_tcms_document_reference_gwg_destruction/migration.sql
  - packages/db/prisma/migrations/20261020100100_tcms_document_version_lock/migration.sql
  - packages/db/prisma/migrations/20261020200000_tcms_document_reference_release_reason/migration.sql
  - packages/db/prisma/migrations/20261020200100_tcms_document_reference_client_scope/migration.sql
  - packages/db/prisma/migrations/20261020200200_tcms_portal_report/migration.sql
  - packages/db/prisma/migrations/20261021100000_tcms_portal_report_lease_token/migration.sql
  - packages/db/prisma/migrations/20261021100100_tcms_portal_report_payload_guard/migration.sql
  - packages/db/prisma/migrations/20261231200400_meldungsinhalt_nur_im_portal/migration.sql
  - packages/crypto/src/box-v3.ts
  - apps/web/src/server/tcms/portal/meldungsinhalt.ts
  - packages/db/prisma/migrations/20261021150000_tcms_gwg_evidence_tax_retention/migration.sql
  - packages/db/prisma/migrations/20261021171000_tcms_gwg_evidence_retention_lock/migration.sql
  - packages/db/src/restore-security.ts
  - packages/db/prisma/migrations/20261021171200_gwg_object_lock_extension/migration.sql
  - packages/db/prisma/migrations/20261228130500_dokumentversion_verweise_festschreibung/migration.sql
  - packages/storage/src/object-lock-extension.ts
  - apps/worker/src/jobs/gwg-object-lock-extend.ts
  - packages/db/src/database-error.ts
  - apps/web/src/components/tcms/durchfuehrung/nachweis-liste.tsx
  - apps/web/src/components/tcms/portal/anlagen.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/ansicht.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/triage.tsx
  - apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/page.tsx
  - packages/db/prisma/migrations/20261228150200_bindungswaechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228170200_portal_schutztrigger/migration.sql
  - packages/db/prisma/sql/functions/app.portal_lock_document(uuid).sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - apps/web/src/server/tcms/__tests__/nachweis-verweis-db.test.ts
  - apps/web/src/server/tcms/__tests__/nachweis-freigabe-db.test.ts
  - apps/web/src/server/tcms/__tests__/abruf.test.ts
  - apps/web/src/server/tcms/__tests__/abruf-speicherfehler.test.ts
  - apps/web/src/components/tcms/portal/__tests__/anlagen-upload.test.tsx
  - apps/web/src/server/tcms/__tests__/bereich-c-live.test.tsx
  - apps/web/src/server/tcms/durchfuehrung/__tests__/nachweis-aktion.test.ts
  - apps/web/src/server/tcms/durchfuehrung/__tests__/nachweis-download.test.ts
  - apps/web/src/server/tcms/durchfuehrung/__tests__/abgleich.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
  - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
  - apps/web/src/server/tcms/__tests__/portal-anlagen.test.ts
  - apps/web/src/server/tcms/__tests__/portal-meldung.test.ts
  - apps/web/src/server/tcms/__tests__/meldevorgang-db.test.ts
  - apps/web/src/server/tcms/__tests__/meldevorgang-wettlauf-db.test.ts
  - apps/web/src/server/tcms/__tests__/redteam-meldevorgang-db.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-live.test.tsx
  - apps/web/src/components/tcms/__tests__/meldung-schluessel.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/ereignisse-seite.test.tsx
  - apps/web/src/app/staff/(protected)/tcms/arbeitskorb/__tests__/seite.test.tsx
  - apps/worker/src/jobs/__tests__/tcms-nachrichten-db.test.ts
  - apps/web/src/app/portal/(protected)/tcms/__tests__/portal-aktionen.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/ereignisse-aktionen.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-db.test.ts
  - apps/web/src/server/tcms/__tests__/nachweis-bindung-db.test.ts
  - apps/web/src/server/tcms/__tests__/redteam-dokumente-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
  - packages/db/src/__tests__/tcms-document-reference-guards.test.ts
  - packages/db/src/__tests__/tcms-db-regeln.test.ts
  - packages/db/src/__tests__/gwg-retention-count.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
  - apps/web/src/components/tcms/durchfuehrung/__tests__/nachweis-liste.test.tsx
  - apps/web/src/app/portal/(protected)/tcms/__tests__/portal-seiten.test.tsx
  - apps/web/src/server/tcms/__tests__/redteam-boeser-dienst-db.test.tsx
  - apps/web/src/server/tcms/__tests__/redteam-anlage-freigeben-db.test.ts
  - apps/web/src/server/tcms/__tests__/hochgeladen-db.test.ts
  - packages/db/src/__tests__/tcms-gwg-aufbewahrung.test.ts
  - packages/db/src/__tests__/redteam-gwg-retention-rt3d-db.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - apps/web/src/server/backup/__tests__/restore-security.test.ts
  - packages/storage/src/__tests__/object-lock-extension.test.ts
  - apps/worker/src/jobs/__tests__/gwg-object-lock-extend-db.test.ts
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-anlegen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-spalten.test.ts
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/tax-cms.md
related_rules:
  - TCMS-AKTEUR-001
  - TCMS-DIENST-001
  - DOC-UPLOAD-JOURNAL-001
  - DOC-VERSION-IMMUTABILITY-001
  - DOC-RETENTION-CLASS-001
  - ACCESS-CLIENT-MODE-001
  - GWG-RETENTION-DESTRUCTION-001
tags:
  - tcms
  - nachweis
  - dokumente
  - loeschsperre
---

# TCMS-NACHWEIS-001 — Nachweise des Tax-CMS nur aus gespeicherten Dokumenten des Mandanten, referenzierte Dokumente nicht still löschen

## Kurzfassung

Das Tax-CMS speichert zu einem Nachweis einer Kontrolldurchführung nur einen
Verweis (Dokument-ID, Dateiname, MIME-Typ, Größe, SHA-256); die Datei liegt
in der Dokumentablage der kanzleikonsole. Die kanzleikonsole bildet diesen
Verweis ausschließlich aus der gespeicherten, sauber gescannten neuesten
Version eines Dokuments genau dieses Mandanten, nie aus Formularangaben. Sie
liefert die Datei nur mit ihren eigenen Rechten aus und nur, wenn der SHA-256
der auszuliefernden Version dem Verweis entspricht. Solange ein Nachweis auf
ein Dokument verweist, lässt sich das Dokument nicht löschen und keine neue
Version hochladen. Dasselbe gilt seit TCMS s7 für Anlagen einer
Ereignismeldung aus dem Portal: Auch sie sind im Tax-CMS nur Verweise
(Dokument-ID, SHA-256) und binden das Dokument, bis die Meldung eindeutig
abgelehnt oder das Ereignis verworfen ist.

## Wann gilt die Regel?

Für das Hochladen, Auswählen, Entfernen und Herunterladen von Nachweisen
einer Kontrolldurchführung im Modul „Tax-CMS“ durch Kanzleipersonen, für
Anlagen, die Kontakte im Mandantenportal zu einer Kontrollaufgabe (Nachweise
derselben Durchführung) hochladen oder entfernen, für Anlagen, die Kontakte
im Mandantenportal einer Ereignismeldung beifügen, für das Verwerfen eines
gemeldeten Ereignisses sowie für das Löschen, Versionieren, Umklassifizieren
und die GwG-Pflichtvernichtung von Dokumenten, auf die ein solcher Nachweis
oder eine solche Anlage verweist.
Nicht erfasst ist die fachliche Frage, welche Unterlagen eine Kontrolle
oder ein Ereignis belegen.

## Benötigte Angaben

- Mandant der Durchführung (geprüft über den Akteur, TCMS-AKTEUR-001)
- Dokument dieses Mandanten mit neuester Version im Status `CLEAN` und
  Abschluss des Scans
- SHA-256, Größe und MIME-Typ der gespeicherten Version
- Verweis des Tax-CMS (Dokument-ID, SHA-256) beim Herunterladen
- offene Verknüpfungen (Tabelle `tcms_document_reference`, Bezug
  Durchführung oder Ereignis)
- Antwort des Tax-CMS auf die Meldung (Ereignis-ID) bzw. auf das Bestätigen
  des Verwerfens (Ereignis-ID, Status)
- Idempotenzschlüssel der Meldung (je Formular) und ihr Meldevorgang
  (Tabelle `tcms_portal_report`: Kontakt, Sendezeitpunkt, verschlüsselter
  Inhalt bis zur Klärung)
- bei der manuellen Zuordnung: Anlage des Ereignisses laut Tax-CMS
  (`ereignisAnlageLesen`: Dokument-ID zum SHA-256)

## Entscheidungslogik

| Wenn                                                                                                                                                   | Dann                                                                                                                                                                                                                                                                                                                | Begründung                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| eine Datei als Nachweis hochgeladen wird                                                                                                               | Ablage über die Dokumentenpipeline (Journal, Virenscan, SHA-256) am Mandanten, Verweis aus der Version                                                                                                                                                                                                              | Datei und Prüfsumme gehören der kanzleikonsole                                                                                                               |
| ein Kontakt im Portal eine Anlage zu einer Kontrollaufgabe hochlädt                                                                                    | Ablage über die Portal-Dokumentenpipeline am Sitzungsmandanten, Verknüpfung in derselben Commit-Transaktion (Urheber: Kontakt), Verweis aus der Version                                                                                                                                                             | dieselbe Bindung wie bei Nachweisen der Kanzlei                                                                                                              |
| ein vorhandenes Dokument ausgewählt wird                                                                                                               | nur nicht gelöschte Dokumente dieses Mandanten mit sauberer neuester Version; keine GwG-, Personal-, Lohnunterlagen                                                                                                                                                                                                 | keine fremden, ungeprüften oder besonders geschützten Unterlagen                                                                                             |
| das Tax-CMS den Nachweis annimmt                                                                                                                       | offene Verknüpfung mit Nachweis-ID                                                                                                                                                                                                                                                                                  | Grundlage der Lösch- und Versionssperre                                                                                                                      |
| das Tax-CMS den Nachweis eindeutig ablehnt                                                                                                             | Verknüpfung freigeben („nicht angehängt“)                                                                                                                                                                                                                                                                           | kein Verweis, keine Sperre                                                                                                                                   |
| der Ausgang des Anhängens offen ist (Zeitlimit, Transport)                                                                                             | Verknüpfung bleibt offen                                                                                                                                                                                                                                                                                            | im Zweifel schützen statt still löschen lassen                                                                                                               |
| eine Kanzleiperson die Durchführung öffnet und eine Verknüpfung seit mindestens 5 Minuten offen ohne Nachweis-ID ist                                   | Abgleich über „Nachweise je Dokument“: aktiver, noch nicht gebundener Nachweis dieser Durchführung → bestätigen; nur entfernt → freigeben („entfernt“); keiner → freigeben („nicht angehängt“); Lesefehler → unverändert                                                                                            | der Dienst führt den Nachweis oder nicht; die Sperre folgt ihm, ohne Annahme                                                                                 |
| ein Kontakt im Portal einer Ereignismeldung Anlagen beifügt                                                                                            | Ablage über die Portal-Dokumentenpipeline am Sitzungsmandanten, Verknüpfung mit Bezug „Ereignis“ in derselben Commit-Transaktion (Urheber: Kontakt); scheitert eine weitere Datei, Freigabe der schon gebundenen („nicht angehängt“), keine Meldung                                                                 | die Meldung verweist nur auf Dokument-ID und SHA-256                                                                                                         |
| das Tax-CMS die Meldung annimmt                                                                                                                        | Ereignis-ID an allen Anlagen der Meldung (höchstens einmal), solange ihr Meldevorgang noch besteht (zuerst löschen, dann zuordnen)                                                                                                                                                                                  | Grundlage der Freigabe beim Verwerfen; Anlagen eines späteren Vorgangs desselben Schlüssels bleiben unberührt                                                |
| das Tax-CMS die Meldung beim ersten Versuch eindeutig ablehnt (4xx, offener Breaker)                                                                   | Anlagen freigeben („nicht angehängt“), Meldevorgang samt Inhalt löschen – nur, solange der Absender die Lease des Vorgangs noch besitzt (sonst kann eine Wiederholung das Ereignis angelegt haben: gebunden lassen); bei offenem Ausgang bleiben sie gebunden                                                       | kein Verweis, keine Sperre; im Zweifel schützen                                                                                                              |
| ein Kontakt eine Meldung absendet (TCMS s10)                                                                                                           | ein Idempotenzschlüssel je Formular; Meldevorgang vor der Ablage, Schlüssel an jeder Anlage; unmittelbar vor dem ersten Senden Sendezeitpunkt und Inhalt (nur verschlüsselt, an Tenant und Zeile gebunden)                                                                                                          | eine Wiederholung muss denselben Inhalt mit demselben Schlüssel tragen                                                                                       |
| der Ausgang der Meldung offen ist (Zeitlimit, Transport, 5xx, unlesbare Antwort)                                                                       | Wiederholung nur durch dieselbe Person mit demselben Schlüssel und dem gespeicherten Inhalt innerhalb von 23 Stunden ab dem ersten Senden (Formular erneut absenden, nächstes Öffnen der Meldeseite, „Jetzt erneut übermitteln“); nur die Annahme klärt, eine Ablehnung einer Wiederholung lässt den Vorgang offen  | der Dienst liefert innerhalb von 24 h dasselbe Ereignis; ein 4xx einer Wiederholung beweist nicht, dass die Meldung fehlt (Rechte vor Schlüssel)             |
| das Tax-CMS `409 IDEMPOTENZ_ABWEICHUNG` meldet                                                                                                         | fester Text; Meldevorgang samt Inhalt löschen, Anlagen bleiben gebunden (ungeklärte Anlage)                                                                                                                                                                                                                         | mit diesem Schlüssel existiert eine andere Meldung                                                                                                           |
| das Wiederholungsfenster abläuft, ohne dass die Meldung angenommen wurde                                                                               | Worker löscht den Meldevorgang samt Inhalt; Anlagen bleiben gebunden und erscheinen im Arbeitskorb und im Ereigniseingang als ungeklärte Anlage; nie automatisch frei                                                                                                                                               | das Ereignis kann existieren; nach 24 h legte eine Wiederholung ein zweites an                                                                               |
| ein Meldevorgang nie gesendet wurde (Abbruch vor dem Senden, Lease abgelaufen)                                                                         | bei der nächsten Klärung bzw. dem erneuten Absenden Vorgang löschen und Anlagen freigeben („nicht angehängt“) – nur, wenn das Löschen in derselben Transaktion mit „noch nicht gesendet“ in seiner Bedingung trifft; der Worker löscht ihn spätestens nach 24 h                                                     | ohne Sendezeitpunkt hat der Dienst die Meldung nie erhalten; entschieden wird am Zustand unter der Zeilensperre, nie an einem vorher gelesenen (RT3C-K-01)   |
| ein Absender seine Lease verloren hat (abgelaufen und von einer Klärung oder einem erneuten Absenden übernommen), bevor er den Sendezeitpunkt festhält | nicht senden; Sendezeitpunkt nur in eigener Lease (Lease-Token in der Bedingung); die eigenen, noch nie gesendeten Anlagen freigeben („nicht angehängt“); Hinweis „wird gerade übermittelt“                                                                                                                         | sonst sendet er, während die Klärung den Vorgang als nie gesendet auflöst (RT3C-K-01, zweites Fenster)                                                       |
| unter dem Schlüssel eines Formulars noch Anlagen eines früheren, gesendeten und ohne Annahme gelöschten Meldevorgangs gebunden sind                    | kein neuer Meldevorgang mit diesem Schlüssel („kann nicht mehr wiederholt werden“, neues Formular); Anlagen bleiben gebunden (ungeklärte Anlage)                                                                                                                                                                    | die Freigabe „nie gesendet“ eines neuen Vorgangs träfe sonst auch Anlagen einer gesendeten Meldung                                                           |
| ein Admin oder Partner eine ungeklärte Anlage einem Ereignis zuordnet                                                                                  | Ereignis-ID nur setzen, wenn das Tax-CMS für dieses Ereignis eine Anlage mit demselben SHA-256 und derselben Dokument-ID führt; sonst Feldfehler                                                                                                                                                                    | die Bindung folgt dem Dienst, nie einer Annahme                                                                                                              |
| ein Admin oder Partner mit Zugriff auf den Mandanten eine ungeklärte Anlage freigibt (Pflichtbegründung, Produktentscheidung Rey Koxha, 21.10.2026)    | nur, wenn kein Meldevorgang sie mehr klären kann (frühestens 23 h + 10 min nach dem ersten Senden, keine Lease, nicht „nie gesendet“) und das Tax-CMS zur Dokument-ID eine leere Liste mit genau dieser Dokument-ID liefert; dann `NOT_ATTACHED` und Audit `tcms.anlage.freigegeben` mit Begründung, sonst gesperrt | jeder Eintrag zählt als Verweis, auch an verworfenen Ereignissen; jeder Fehler und jede abweichende Antwort lässt die Anlage gesperrt (fail closed)          |
| das Verwerfen eines Ereignisses bestätigt wird und der Dienst dasselbe Ereignis als verworfen meldet                                                   | Anlagen dieses Ereignisses des gebundenen Mandanten freigeben („verworfen“); andere Antwort → Sperre bleibt                                                                                                                                                                                                         | die Meldung verweist nicht mehr auf die Dokumente                                                                                                            |
| jemand ein Dokument mit offener Verknüpfung löschen will                                                                                               | Löschen abweisen mit Hinweis auf den Nachweis (Ablage) bzw. Datenbankfehler (jeder andere Pfad)                                                                                                                                                                                                                     | ein Nachweis darf nicht still verschwinden                                                                                                                   |
| jemand eine neue Version eines solchen Dokuments hochladen will                                                                                        | abweisen (409); auf jedem anderen Pfad Datenbankfehler (Trigger, jede Rolle)                                                                                                                                                                                                                                        | der Verweis bindet genau diese Fassung                                                                                                                       |
| jemand ein solches Dokument in eine GwG-, Personal- oder private Unterlage umklassifizieren oder ihm Lohnbezug geben will                              | abweisen mit Hinweis (Ablage) bzw. Datenbankfehler (jeder andere Pfad); andere Umklassifizierung (z. B. Höherstufung nach GoBD) ohne neue Version zulässig                                                                                                                                                          | das Dokument bleibt im Rahmen, in dem es Nachweis sein darf                                                                                                  |
| jemand ein solches Dokument einem anderen Mandanten oder Tenant zuordnen oder seinen Mandanten entfernen will                                          | Datenbankfehler für jede Rolle (Trigger), auch beim Löschen des Mandanten (`ON DELETE SET NULL`); kein Anwendungspfad ändert den Mandanten                                                                                                                                                                          | der Verweis zeigt nur auf ein Dokument genau dieses Mandanten                                                                                                |
| die GwG-Pflichtvernichtung ein solches Dokument erfasst (Altbestand vor RT3B-K-01)                                                                     | abweisen vor der Vormerkung, im DB-Claim und vor jedem Object-Store-Löschen; keine Bytes löschen                                                                                                                                                                                                                    | ein Nachweis darf nicht still verschwinden; nach der Freigabe gilt die nächste Zeile                                                                         |
| ein GwG-Beleg als Nachweis gebunden ist oder war (Altbestand; neue Bindungen von GwG-Belegen bleiben ausgeschlossen)                                   | Aufbewahrungsende auf die GoBD-Frist der Steuerunterlage anheben (zehn Jahre ab dem Anlagejahr, 1. Januar des Folgejahres), nie herab; GwG-Vernichtung erst nach Ablauf beider Fristen, auch nach der Freigabe; freigegebene Verweise werden mit dem Beleg vernichtet                                               | Produktentscheidung (Rey Koxha, 21.10.2026): zugleich steuerliche Unterlage, es greift die nächsthöhere Klasse des Aufbewahrungsmodells (fachlich ungeprüft) |
| ein Dokument mit (auch freigegebenem) Verweis: Anlagedatum oder Tenant, beim GwG-Beleg Klasse oder Mandant ändern oder sein Aufbewahrungsende senken   | für jede Rolle abweisen (Datenbankfehler); Verweise nie löschen, nur freigeben; ein Mandatsende hebt das Ende eines solchen GwG-Belegs auf die GwG-Frist, eine Umklassifizierung zum GwG-Beleg auf die Steuerfrist                                                                                                  | sonst ließe sich die Steuerfrist durch Zurückdatieren oder Senken unterlaufen (RT3D-K-01)                                                                    |
| der Nachweis im Tax-CMS entfernt wird                                                                                                                  | Verknüpfung freigeben („entfernt“)                                                                                                                                                                                                                                                                                  | Sperre endet mit dem Verweis                                                                                                                                 |
| der Nachweis heruntergeladen wird und SHA-256 oder Größe der Version weichen vom Verweis ab                                                            | nicht ausliefern, Hinweis                                                                                                                                                                                                                                                                                           | nie eine andere Fassung als die verwiesene ausliefern                                                                                                        |

## Ausnahmen und Grenzfälle

Bleibt der Ausgang des Anhängens offen, bleibt das Dokument gesperrt, bis
die Verknüpfung geklärt ist. Geklärt wird beim Öffnen der Durchführung durch
eine Kanzleiperson (höchstens zehn Verknüpfungen je Aufruf, erst nach fünf
Minuten, damit ein noch laufendes Anhängen nicht freigegeben wird); eine
Durchführung, die niemand öffnet, behält die Sperre. Einen Hintergrundjob
gibt es nicht: Der Lesepfad ist Kanzleipersonen vorbehalten, und der
Zustell-Worker bestätigt nur den Systemakteur (TCMS-AKTEUR-001).
Entfernt das Tax-CMS einen bestätigten Nachweis und geht die Antwort verloren
(oder scheitert danach die Freigabe), bleibt die Verknüpfung mit Nachweis-ID
offen. Frei wird sie beim erneuten Entfernen, wenn der Dienst mit 404
antwortet und die gelesene Durchführung den Nachweis nicht mehr führt, sonst
beim nächsten Öffnen der Durchführung durch eine Kanzleiperson. Ein 404 ohne
offene Verknüpfung oder mit ausgeblendeten Nachweisen gibt nichts frei. Für
ein bereits verworfenes Ereignis gilt das beim Öffnen der Ereignisse des
Mandanten ebenso.
Für Anlagen einer Ereignismeldung ohne Ereignis-ID gibt es keinen
automatischen Abgleich:
Den Lesepfad „Ereignis-Anlagen je Dokument“ (TCMS s11) nutzt die
kanzleikonsole nur für die manuelle Freigabe (unten). Seit TCMS s10
klärt die kanzleikonsole eine offen gebliebene Meldung
über den Idempotenzschlüssel: Dieselbe Person wiederholt sie mit demselben
Schlüssel und Inhalt, das Tax-CMS liefert dann dasselbe Ereignis. Das gilt
nur 23 Stunden ab dem ersten Senden (24 Stunden des Tax-CMS abzüglich einer
Stunde für abweichende Uhren). Den Inhalt hält die kanzleikonsole dafür nur
verschlüsselt und nur bis zur Klärung; nach Ablauf löscht ihn der Worker.
Eine Anlage, deren Meldung danach (oder nach `IDEMPOTENZ_ABWEICHUNG`, oder
aus der Zeit vor TCMS s10 ohne Schlüssel) ohne Ereignis-ID ist, bleibt
gebunden und erscheint als ungeklärte Anlage im Arbeitskorb und im
Ereigniseingang des Mandanten. Admins und Partner ordnen sie einem Ereignis
zu, wenn das Tax-CMS die Anlage für dieses Ereignis bestätigt. Führt kein
Ereignis die Anlage, geben Admins und Partner mit Zugriff auf den Mandanten
sie mit Pflichtbegründung frei (Produktentscheidung Rey Koxha, 21.10.2026;
TCMS s11): Die kanzleikonsole fragt das Tax-CMS über
`ereignisAnlagenJeDokumentLesen` nach allen Ereignis-Anlagen des Mandanten
mit dieser Dokument-ID und gibt nur bei einer leeren Liste mit genau dieser
Dokument-ID frei; jeder Eintrag zählt als Verweis, auch an einem verworfenen
Ereignis. Vorher darf kein Meldevorgang die Anlage mehr klären können
(frühestens Wiederholungsfenster plus Lease des Absendens nach dem ersten
Senden, keine laufende Lease, nicht „nie gesendet“). Die SQL-Freigabe durch
den Betrieb (`docs/operations/tcms-betrieb.md`) bleibt nur als Notfallweg,
wenn das Tax-CMS nicht antworten kann. Freigegeben wird sonst nur nach dem
bestätigten Verwerfen, nicht nach dem Abschließen eines Ereignisses – die
Meldung verweist weiter. Eine Wiederholung nimmt Änderungen im Formular nicht
auf (gespeicherter Inhalt); eine neue Meldung braucht ein neues Formular, das
im Browser je Einhängen einen eigenen Schlüssel erzeugt. Bestätigt die Klärung
auf der Meldeseite die Meldung eines noch offenen Formulars, beginnt dieses
Formular mit einem neuen Schlüssel. Wird ein bereits angenommener Schlüssel
dennoch erneut gesendet, legt die kanzleikonsole nichts ab und meldet nichts,
sondern nennt die vorhandene Vorgangsnummer.
Verweise aus der Zeit vor dieser Regel (z. B. Demo-Daten mit
Ablagepfad statt Dokument-ID) liefert die kanzleikonsole nicht aus. Die
technische Aufbewahrungsklasse hochgeladener Nachweise ist „Allgemein“ (ohne
Object Lock); eine fachlich gebotene Höherstufung bleibt eine Entscheidung
nach DOC-RETENTION-CLASS-001 in der Dokumentablage.
Für einen GwG-Beleg, der als Nachweis gebunden ist oder war (Altbestand vor
RT3B-K-01), gilt die Produktentscheidung (Rey Koxha, 21.10.2026): Er ist
zugleich steuerliche Unterlage, und seine Aufbewahrung steigt auf die
nächsthöhere Klasse des vorhandenen Modells (Rang NONE < GWG < GOBD). Die
Klassifikation bleibt GWG_EVIDENCE – nur so erfasst ihn später die
GwG-Pflichtvernichtung –, und der GoBD-Weg der Ablage (Re-Store in den
GoBD-Bucket) ist für ihn gesperrt (GwG-Stufe bleibt, gebundene Fassung ohne
neue Version). Angehoben wird deshalb das Aufbewahrungsende mit der
Fristrechnung derselben Höherstufung: Klasse GOBD mit dem Intervall der
Steuerunterlage (GOBD_TAX, zehn Jahre), Anker Dokumentanlage, Stichtag

1. Januar des Jahres Anlage + 11 (00:00 UTC; Anlage 2019 → 1. Januar 2030).
   Die GwG-Vernichtung ist erst fällig, wenn beide Fristen abgelaufen sind – die
   GwG-Frist und diese –, auch nach der Freigabe der Bindung. Ein fehlendes
   Aufbewahrungsende bleibt leer (die Vernichtung bleibt dann fail closed
   gesperrt), ein späteres wird nie verkürzt.

## Beispiele

### Normalfall

Eine Mitarbeiterin lädt zur Kontrolle „Kreditorencheck § 13b“ eine
CSV-Liste hoch. Die kanzleikonsole scannt, speichert und hasht die Datei am
Mandanten und übergibt dem Tax-CMS nur Dokument-ID, Name, Typ, Größe und
SHA-256 der gespeicherten Version. Später versucht jemand, das Dokument in der
Ablage zu löschen; die Ablage weist mit Hinweis auf den Nachweis ab.

### Grenzfall

Ein Dokument wird nach dem Anhängen durch einen Fehler außerhalb der Ablage
verändert. Beim Herunterladen stimmt der SHA-256 der Version nicht mehr mit
dem Verweis überein; die Datei wird nicht ausgeliefert, die Seite zeigt eine
Abweichung.

## Umsetzung in TaxTronik

Bei gebundenen oder früher als Nachweis verwendeten GwG-Belegen bestimmt
die Datenbank das deutsche Kalenderjahr der Dokumentanlage und des
Mandatsendes unabhängig von der Sitzungszeitzone. Der Datenschritt hebt zu
kurze berechenbare Stichtage an. Unbekannte, vorgemerkte oder vernichtete
Stände behandelt die Fachmigration getrennt. Auch der Vernichtungsclaim
prüft die Steuerfrist. Die Reihenfolge zwischen Steuerzweck und Höchstfrist
nach § 8 Abs. 4 GwG ist fachlich offen.

Neu abgelegte Nachweise (Kanzlei und Kontrollaufgabe im Portal) und Anlagen
einer Ereignismeldung lösen dasselbe n8n-Ereignis aus wie jeder andere Upload
(`document.uploaded`, ein Ereignis je Dokument): bei der Kanzlei nach dem Commit
(`server/tcms/hochgeladen.ts`), beim Portal nach der Prüfung durch den Worker
(`DOC-UPLOAD-JOURNAL-001`); die Quelle ist `tcms-nachweis` bzw. `tcms-meldung`, ohne Titel,
Inhalt oder Angaben des Tax-CMS (Produktentscheidung Rey Koxha, 21.10.2026).
`server/tcms/durchfuehrung/verweis.ts` bildet Verweise aus der Datenbank,
legt die Verknüpfung unter geteilter Zeilensperre des Dokuments in einer
Tenant-Transaktion vor dem Dienstaufruf an (beim Hochladen in der
Commit-Transaktion des Dokuments) und gibt sie nach eindeutiger Ablehnung oder
Entfernung frei; `sperre.ts` enthält die Sperrprüfung für Ablage und
Versions-Route. `abgleich.ts` klärt offene Verknüpfungen ohne Nachweis-ID
(`offeneNachweiseAbgleichen`, aufgerufen von der Seite der Durchführung am
aktuellen Stand): je Dokument ein Aufruf von `nachweiseJeDokumentLesen` mit
dem Akteur der Seite, Entscheidung rein aus der geprüften Antwort
(`abgleichEntscheidung`), Bestätigen bzw. Freigeben in eigenen kurzen
Transaktionen; jeder Lesefehler lässt die Verknüpfung offen.
Bestätigen und Freigeben nach der Antwort des Dienstes führt der Systemkontext mit der
handelnden Person aus (Nachtrag 29. Dezember 2026): Der Vorgang hat mit Zugriff begonnen und ist
im Tax-CMS geschehen. Verlöre die Person währenddessen den Zugriff auf den Mandanten, träfe ihr
Schreibzugriff keine Zeile, und das Dokument bliebe gesperrt, bis jemand anders die Durchführung
öffnet. Der Prüfeintrag nennt weiter die Person. Die Tabelle
`tcms_document_reference` (Migration `20261019180000`) hält die Verknüpfung
mit RLS je Tenant; ein Trigger lässt nur die neueste saubere Version eines
Dokuments desselben Mandanten mit gleichem SHA-256 zu und macht Bezug und
Inhalt unveränderlich; nachtragbar sind nur Nachweis-ID, Ereignis-ID und
Freigabe, jede andere Spalte ist fest. Der Trigger
`document_tcms_reference_delete_guard` weist jedes Soft-Delete eines
Dokuments mit offener Verknüpfung ab; die Löschaktion der Ablage
(`documents/actions.ts`) prüft vorher selbst und nennt den Grund, die
Versions-Route (`new-version/commit`) sperrt neue Versionen; seit der
Härtung D3 (Migration `20261020100100`) weist der Trigger
`document_version_tcms_reference_guard` jede neue Version eines Dokuments mit
offener Verknüpfung für jede Rolle ab. Er sperrt zuerst die Dokumentzeile
(FOR NO KEY UPDATE), so dass sich eine neue Version und das Anlegen einer
Verknüpfung serialisieren; die Route bildet die Ablehnung der Datenbank wie
ihre eigene Prüfung ab (409 `locked_by_tcms_evidence`).
`nachweis-aktion.ts` legt hochgeladene Dateien über die Dokumentenpipeline
(`runJournaledUpload`, Klassifikation „Allgemein“) am Mandanten ab, schreibt
in derselben Commit-Transaktion Audit und Verknüpfung. Anlagen aus dem Portal sind dabei noch
ungeprüft (`DOC-UPLOAD-JOURNAL-001`, 30. Dezember 2026, ungeprüfter Entwurf); Kanzlei und Portal
zeigen sie bis zum Ergebnis als „Virenprüfung läuft“ und liefern sie nicht aus. Danach hängt
`nachweis-binden.ts` an, für Kanzlei und Portal, und gibt die Verknüpfung nur
bei eindeutiger Ablehnung frei (4xx, offener Breaker); Zeitlimit, Transport,
5xx und Protokollfehler lassen sie offen.
Die Einstufung `eindeutigAbgelehnt` (`server/tcms/zustand.ts`) gilt für die
Verknüpfung und für die Meldung an die Person gleich (TCMS-DIENST-001).
`nachweisEntfernenUndFreigeben` und `abgleich.ts` geben auch bestätigte
Verknüpfungen frei, deren Nachweis der Dienst nachweislich entfernt hat;
`verworfeneEreignisseFreigeben` tut dasselbe für die Anlagen verworfener
Ereignisse (Seite der Ereignisse, nur am aktuellen Stand).
Alle drei Abrufe (Nachweis, Ereignis-Anlage, Portal-Anlage) liefern über
`tcmsVerweisAusliefern` (`server/tcms/abruf/auslieferung.ts`) aus, nur über
`loadDocumentDelivery` und `documentDownloadResponse`: SHA-256 und Größe
werden vor dem Abrufnachweis und erneut an der geladenen Fassung verglichen;
beim Streamen prüft die Ablage den Objektinhalt (R-05). Ist der
Objektspeicher gestört, antwortet jeder Abruf mit 503 und festem Text.
Im Mandantenportal legt `portal/anlagen.ts` (`portalNachweisAblegen`) Anlagen
einer Kontrollaufgabe über die Portal-Dokumentenpipeline am Sitzungsmandanten
ab und verknüpft sie in derselben Commit-Transaktion mit der Durchführung
(`created_by` = Kontakt der Sitzung); die Aktionen der Kontrollaufgabe
(`portal/(protected)/tcms/aufgaben/[id]/actions.ts`) hängen über
`nachweisAnhaengenUndBinden` mit dem Portal-Endpunkt an und geben die
Verknüpfung nach dem Entfernen über `nachweisEntfernenUndFreigeben` frei.
Mehrere Dateien sind einzelne Vorgänge (`portal/anlagen-anhaengen.ts`):
Scheitert eine, bleiben die schon angehängten bestehen, und die Meldung nennt
je Datei, was hochgeladen, abgewiesen, unbestätigt oder nicht mehr versucht
ist.
Anlagen einer Ereignismeldung legt `portalAnlageAblegen` ebenso ab und bindet
sie über `meldungsAnlageVerknuepfenTx` (Bezug „Ereignis“, ohne Ereignis-ID) in
der Commit-Transaktion; `portal/meldung.ts` gibt die schon gebundenen
Anlagen frei, wenn eine weitere Datei scheitert, meldet danach, setzt nach
Annahme die Ereignis-ID (`meldevorgangAbschliessen` in
`portal/meldevorgang.ts`) und gibt nach eindeutiger Ablehnung frei. Die Bestätigung des Verwerfens
(`ereignisse/actions.ts`) gibt die Anlagen des Ereignisses frei, wenn die
Antwort dasselbe Ereignis mit Status „verworfen“ nennt
(`meldungsAnlagenNachVerwerfen`). Die Migration `20261019190000` ergänzt
`tcms_subject` (EXECUTION/EVENT) und `tcms_event_id`; ein CHECK verlangt
genau einen Bezug (Durchführung mit Durchführungs-ID und ohne Ereignis-ID,
Ereignis ohne Durchführung und ohne Nachweis-ID) und lässt „verworfen“ nur
für Ereignisse, „entfernt“ nur für Durchführungen zu; der Trigger hält den
Bezug unveränderlich und setzt die Ereignis-ID höchstens einmal. Löschsperre,
RLS und Rechte gelten für beide Bezüge unverändert.
Seit dem Angriffsdurchlauf 3b (RT3B-K-01) hält die Bindung das Dokument auch
in seinem Rahmen: Die Umklassifizierung der Ablage (`documents/retag.ts`)
prüft nach der Zeilensperre die Verknüpfung und weist den Wechsel nach
GWG_EVIDENCE, PERSONNEL oder STAFF_PRIVATE sowie einen Re-Store mit neuer
Version mit festem Grund ab, bevor der Speicher berührt wird; der Trigger
`document_tcms_reference_scope_guard` (Migration `20261020100000`) weist
denselben Wechsel, einen Lohnbezug sowie einen Onboarding- oder
Formularbezug für jede Rolle ab; seit Migration `20261020200100`
ebenso den Wechsel von `client_id` (auf einen anderen
Mandanten oder NULL, auch über `ON DELETE SET NULL` beim Löschen des
Mandanten) und `tenant_id` („Mandantenwechsel gesperrt“). Die GwG-Pflichtvernichtung
(`admin/gwg-retention/actions.ts`) prüft die Verknüpfung vor der Vormerkung
und vor jedem Object-Store-Löschen; der Claim
`app.assert_gwg_document_destruction_due` weist ein gebundenes Dokument unter
der Dokumentsperre ab, vor Klassifikation und Frist, und damit auch
`app.destroy_gwg_document_versions`. Alle diese Sperren meldet die Datenbank
mit SQLSTATE 23001 und dem Marker „als Nachweis im Tax-CMS verknüpft“
(`database-error.ts`: `TCMS_EVIDENCE_LOCKED`).
Ob ein Dokument als steuerliche Unterlage gilt, entscheidet `app.steuerliche_unterlage`
(Migration `20261228150200`) für das Tax-CMS und fibu an einer Stelle.
Die Steuerfrist eines GwG-Belegs mit Verweis (Migration
`20261021150000`) setzt die Datenbank um: `app.tcms_gwg_evidence_tax_retention_until`
liefert den Stichtag (wie `retentionUntilForYears(10, Anlage)` der
Höherstufung), `app.raise_tcms_gwg_evidence_retention` hebt
`document.retention_until` eines GwG-Belegs mit offenem oder freigegebenem
Verweis an (nie herab, nicht bei leerem Aufbewahrungsende, nicht bei
vorgemerkten oder vernichteten Belegen); die Migration hebt damit den
Altbestand an, der Trigger `tcms_document_reference_gwg_retention` jede künftige
Bindung (heute weist der Guard GwG-Belege ab). Der Claim
`app.assert_gwg_document_destruction_due` weist einen Beleg mit (auch
freigegebenem) Verweis vor diesem Stichtag ab, unabhängig vom
Aufbewahrungsende; die Aktion der GwG-Vernichtung nennt den Grund vorher mit
festem Text (`nachweisSteuerfristTx`, `tcmsNachweisSteuerfristText` in
`sperre.ts`). `app.destroy_gwg_document_versions` entfernt freigegebene Verweise
vor den Versionen (Fremdschlüssel `document_version_id` ohne Kaskade); bis
dahin scheiterte der DB-Abschluss einer Vernichtung nach der Freigabe, nachdem
die Bytes schon gelöscht waren.
Seit dem Angriffsdurchlauf 3d (RT3D-K-01, Migration
`20261021171000`) lassen sich diese Fristen ab der ersten Bindung von keiner
Rolle mehr senken; vorher waren `created_at` und `retention_until` bis zum
Vormerken unter der App-Rolle frei änderbar. Der Trigger
`document_tcms_retention_guard` hält `created_at` und `tenant_id` jedes
Dokuments mit (auch freigegebenem) Verweis fest – nach der Freigabe kann ein
Nachweis noch GwG-Beleg werden –, einen GwG-Beleg mit Verweis in seiner Klasse
und bei seinem Mandanten, und sein Aufbewahrungsende sinkt nie und wird nie
leer; ein fehlendes ersetzt nur ein Ende ab der Steuerfrist. Verweise werden
nie gelöscht, nur freigegeben (`tcms_document_reference_no_delete`, jede Rolle;
Ausnahmen: Tenant-Kaskade, freigegebene Verweise in der kontrollierten
Vernichtung). Bei beendetem Mandat hebt `app.raise_tcms_gwg_evidence_retention`
zusätzlich auf das Ende der GwG-Frist (Trigger
`client_tcms_gwg_evidence_retention` bei jedem neuen Mandatsende), und der
Trigger `document_tcms_gwg_evidence_retention` hebt an, wenn ein freigegebener
Nachweis zum GwG-Beleg wird. Alle Ablehnungen meldet die Datenbank mit SQLSTATE
23001; die Anwendung erreicht sie nicht (die Ablage verlässt die GwG-Stufe nie,
neue Versionen heben nur an). Der Worker-Job `gwg-object-lock-extend` zieht den
GOVERNANCE-Lock der Objektversionen eines solchen Belegs im GwG-Bucket nach dem
Commit bis zum Aufbewahrungsende nach (nur verlängern, Stand und Fehlschläge in
`gwg_object_lock_extension`, Alarm wie die Wartungsjobs); die GwG-Vernichtung
übersteuert diesen Lock nicht (GWG-RETENTION-DESTRUCTION-001).
Die idempotente Meldung (TCMS s10) setzt
`portal/meldevorgang.ts` um: `meldevorgangBeanspruchen` legt den Vorgang
(`tcms_portal_report`, Migration `20261020200200`) vor der Ablage an bzw.
erkennt die Wiederholung desselben Absendens (gleicher Kontakt und Schlüssel,
gesendet, im Fenster, Lease frei), `meldevorgangGesendet` speichert
unmittelbar vor dem ersten Senden Sendezeitpunkt und Inhalt (Verfahren der Secret-Box v3,
an Tenant und Zeile gebunden, mit einem Schlüssel aus dem Anmeldegeheimnis des Portals:
`portal/meldungsinhalt.ts`), `meldevorgangAbschliessen` setzt nach der Annahme die
Ereignis-ID an allen Anlagen des Schlüssels, gibt nur nach eindeutiger
Ablehnung des ersten Versuchs frei und löscht den Vorgang samt Inhalt mit
jeder Klärung. `offeneMeldungenKlaeren` wiederholt fällige Vorgänge der
angemeldeten Person (Portal-Seite beim Öffnen und „Jetzt erneut
übermitteln“, `portalMeldungenKlaerenAction`). Die Portal-Seite zeigt alle
Vorgänge, die sich noch klären lassen (`offeneMeldevorgaengeTx`); abgelaufene
zählen nicht mit und verdrängen keinen. Der Worker
(`meldevorgaengeBereinigen` in `tcms-nachrichten.ts`, echte Zeit, auch ohne
konfigurierten Dienst) löscht Vorgänge nach dem Fenster; Anlagen fasst er
nicht an. `ungeklaerteMeldungsAnlagenTx` liefert alle offenen Anlagen ohne
Ereignis-ID, die kein laufender Vorgang mehr klärt, für Arbeitskorb und
Ereigniseingang; `ungeklaerteAnlageZuordnenAction` setzt die Ereignis-ID nur
nach `ereignisAnlageLesen`, wenn dessen Antwort dieselbe Dokument-ID und
denselben SHA-256 trägt wie die Verknüpfung (wie die Datei-Route; nicht nur
ein Treffer unter dem angefragten Pfad). In der Datenbank hält
ein Guard den Vorgang (neu nur ungesendet und mit einem Kontakt dieses
Mandanten; Bezug, Schlüssel und Anlage unveränderlich; Sendezeitpunkt genau
einmal; der Inhalt ändert sich nur mit dem ersten Senden – Migration
`20261231200400`), CHECKs verlangen Inhalt genau dann, wenn gesendet, und nur im Format der Secret-Box (nie
Klartext); RLS, Paarprüfung und Rechte wie die Nachbartabellen, ohne
TRUNCATE, REFERENCES, TRIGGER und MAINTAIN für die App-Rolle
(Restore-Invariante). `tcms_document_reference.tcms_report_key` (nur EVENT,
CHECK) ist ab der Anlage unveränderlich.
Nebenläufigkeit (RT3C-K-01): Jeder Übergang des Meldevorgangs
entscheidet in der Bedingung seines schreibenden Statements (READ COMMITTED
prüft sie unter der Zeilensperre an der neuesten Fassung), nie an einem
vorher gelesenen Wert. Die Lease hat einen Besitzer (`lease_token`, Migration
`20261021100000`, CHECK: Lease genau dann mit Token): Jede Beanspruchung
setzt ein neues Token; `meldevorgangGesendet` markiert nur mit dem eigenen
Token und liefert sonst `false` (`meldungErfassen` sendet dann nicht und gibt
die eigenen Anlagen frei), und `meldevorgangAbschliessen` führt „offen“,
„ungeklärt“, „abgelehnt“ (erster Versuch, gesendet) und „nie gesendet“
(`sent_at IS NULL`) nur mit dem eigenen Token nach. Freigegeben wird erst nach
dem Treffer des bedingten Löschens in derselben Transaktion; die Annahme löscht
zuerst genau ihren Vorgang und setzt die Ereignis-ID nur bei Treffer. Die
Klärung (`faelligeBeanspruchen`) beansprucht einen als nie gesendet gelesenen
Vorgang nur mit `sent_at IS NULL` in der Bedingung und erhält den Inhalt eines
gesendeten aus demselben Update (`RETURNING`). Ein Schlüssel, unter dem noch
offene Anlagen eines gesendeten, ohne Annahme gelöschten Vorgangs liegen,
beginnt keinen neuen Vorgang (`neuBeginnenTx`); ein Schlüssel, dessen Anlagen
schon eine Ereignis-ID tragen, liefert dieses Ereignis (`angenommen`).
Verknüpft ein Kontakt im Portal ein Dokument, sperren `verweis.ts` und der Trigger
`guard_tcms_document_reference` es über `app.portal_lock_document` (Nachtrag 28. Dezember
2026, ungeprüfter Entwurf): Er darf die Zeile nicht ändern und kann sie unter RLS deshalb nicht
selbst sperren. Die Prüfungen laufen danach mit seinen eigenen Rechten; Löschen und neue
Fassungen warten wie bisher. Für die Kanzlei ändert sich nichts.
Den Dateinamen eines Nachweises bzw. einer Portal-Anlage zeigt die
kanzleikonsole aus der eigenen Ablage (Titel und Typ des gebundenen
Dokuments, `nachweisAblageStandTx`; im Portal nur freigegebene Dokumente des
Sitzungsmandanten), nicht aus der Antwort des Tax-CMS; ohne Dokument nur den
nach der Zeichenregel bereinigten Wert des Dienstes (RT3B-K-04).

Ungeprüfter Entwurf (29. Dezember 2026): Ein Kontakt legt Verknüpfungen in der Datenbank nur offen
und im eigenen Namen an und gibt sie nur im eigenen Namen frei. Freigeben kann er auch einen
Nachweis der Kanzlei zum eigenen Mandanten: Das Tax-CMS lässt ihn an seiner Kontrollaufgabe jeden
Nachweis vor der Einreichung entfernen (Endpunkt `portalAnlageEntfernen`). Ob es so weit ist, weiß
nur das Tax-CMS; mit eigenen Datenbankbefehlen ließe sich die Löschsperre deshalb auch ohne dessen
Antwort aufheben. Ob Kontakte Nachweise der Kanzlei entfernen dürfen, ist nicht entschieden
(Fachliche Prüffragen).

## Bekannte Abweichungen und Grenzen

Die fachliche Freigabe steht aus. Offen gebliebene Verknüpfungen nach
unklarem Ausgang werden nur beim Öffnen der Durchführung geklärt, nicht im
Hintergrund. Anlagen einer
Ereignismeldung, deren Meldung nicht innerhalb des Wiederholungsfensters
angenommen wurde, bleiben gebunden, bis sie manuell zugeordnet oder
freigegeben werden (siehe Ausnahmen); die Wiederholung setzt voraus,
dass dieselbe Person die Meldeseite innerhalb von 23 Stunden erneut öffnet.
Dauert die Ablage der Anlagen länger als die Lease von zehn Minuten und
übernimmt in dieser Zeit eine Klärung oder ein erneutes Absenden den
Vorgang, wird die Meldung nicht gesendet; die Person sieht „wird gerade
übermittelt“ und meldet nach dem Neuladen erneut.
Hart gelöschte
Dokumente verhindert der Fremdschlüssel; Pfade mit eigener Vernichtung
(GwG) sind von der Auswahl ausgeschlossen, und ein gebundenes Dokument kann
nicht in sie wechseln. Ein vor RT3B-K-01 zum GwG-Beleg umklassifiziertes,
noch gebundenes Dokument (Altbestand) bleibt gebunden; die
GwG-Pflichtvernichtung weist es ab, bis die Verknüpfung frei ist, und danach
bis zum Ablauf der Steuerfrist. Die GwG-Frist wird dabei
überschritten, auch über die absolute Zehnjahresgrenze hinaus; das trägt die
Produktentscheidung, nicht eine fachliche Prüfung. Die Steuerfrist hält die
Datenbank (Aufbewahrungsende, Claim) und seit RT3D-K-01 als zweite Linie der
bis zum Aufbewahrungsende verlängerte GOVERNANCE-Lock (Job
`gwg-object-lock-extend`), den auch die Vernichtungsaktion nicht übersteuert;
scheitert das Verlängern, hält bis zur Behebung allein die Datenbank (Alarm).
Das Verlängern ist nur gegen eine Speicherschicht-Attrappe getestet. Wird ein früherer Nachweis erst nach der Freigabe zum
GwG-Beleg umklassifiziert, steigt sein Aufbewahrungsende seit RT3D-K-01 wie bei
einer Bindung. Die Erkennung einer noch laufenden Geschäftsbeziehung
(Mandatsende leer, Mandant zugelassen, Erstprüfung abgeschlossen, verifizierte
Prüfung) bleibt an Angaben, die die Anwendung selbst ändert; sie hält die
GwG-Frist eines solchen Belegs nur bis zur Steuerfrist fest.

## Fachliche Prüffragen

- Reicht die Aufbewahrungsklasse „Allgemein“ für Nachweise eines
  Tax-Compliance-Systems, oder ist eine eigene Klasse mit Object Lock nötig?
- Dürfen Kontakte an ihrer Kontrollaufgabe auch Nachweise entfernen, die die Kanzlei
  angehängt hat? Heute bietet das Portal es bis zur Einreichung an, gleich wer den Nachweis
  angehängt hat. Enger wäre: nur eigene Anlagen; dafür müssten Portal, Tax-CMS und die Policy
  `tcms_document_reference_contact_update` den Urheber prüfen.
- Soll eine neue Fassung eines Nachweises künftig als neuer Nachweis statt
  als neue Version des Dokuments entstehen (heute gesperrt)?
- Genügt die Klärung beim Öffnen der Durchführung, oder braucht es einen
  Hintergrundabgleich (dafür wäre ein Lesepfad des Systemakteurs im Tax-CMS
  nötig)?
- Sollen Anlagen eines abgeschlossenen (nicht verworfenen) Ereignisses
  dauerhaft gesperrt bleiben, oder endet die Bindung mit einer Frist?
- Ungeklärte Anlagen ohne Ereignis: durch Produktentscheidung (Rey Koxha,
  21.10.2026) ersetzt – Admins und Partner mit Zugriff auf den Mandanten
  geben frei, wenn das Tax-CMS bestätigt, dass kein Ereignis die Anlage führt
  (Ausnahmen und Grenzfälle). Fachlich zu prüfen bleibt: Genügt die
  Bestätigung des Tax-CMS zusammen mit einer Begründung, oder braucht die
  Freigabe ein Vier-Augen-Prinzip?
- GwG-Beleg als Nachweis: durch Produktentscheidung (Rey Koxha, 21.10.2026)
  ersetzt – zugleich steuerliche Unterlage, Aufbewahrung bis zum Ablauf beider
  Fristen (Ausnahmen und Grenzfälle). Fachlich zu prüfen bleibt (ungeprüft):
  § 8 Abs. 4 Satz 1 GwG berücksichtigt längere gesetzliche Pflichten, Satz 2
  verlangt die Vernichtung nach spätestens zehn Jahren. Wie sind konkurrierende
  Zwecke und gegebenenfalls getrennte Ausfertigungen nach dieser Grenze zu
  behandeln? Ist das Intervall der Steuerunterlage (zehn Jahre) das richtige,
  oder genügt eine kürzere GoBD-Klasse des Modells (sechs oder acht Jahre),
  und ist die Dokumentanlage der richtige Anker?

## Technische Nachweise

`nachweis-verweis-db.test.ts` belegt gegen PostgreSQL (App-Rolle, RLS) die
Zulassung nur der neuesten sauberen Version desselben Mandanten, die
Unveränderlichkeit, die Lösch- und Versionssperre über die Ablage und den
Trigger sowie die Freigabe und das parallele Löschen und Verknüpfen.
`abgleich.test.ts` belegt den Abgleich offener Verknüpfungen (Entscheidung,
Mindestalter, Begrenzung, je Dokument ein Aufruf, unverändert bei
Lesefehlern), `nachweis-verweis-db.test.ts` dessen Abfrage unter RLS,
`seiten.test.tsx` der Durchführungen den Aufruf nur am aktuellen Stand.
`nachweis-freigabe-db.test.ts` belegt gegen PostgreSQL die Freigabe nach
verlorener Antwort: Entfernen mit Zeitlimit und danach 404 (Kanzlei und
Portal), Freigabe beim Öffnen der Durchführung bzw. der Ereignisse, und dass
ohne Bestätigung des Dienstes die Sperre bleibt. Dieselbe Datei entzieht der Person den
Mandanten, während der Dienst antwortet, und verlangt dasselbe Ergebnis. `abruf-speicherfehler.test.ts`
belegt für alle drei Abrufe 503 mit festem Text bei gestörtem Objektspeicher,
`anlagen-upload.test.tsx` und `portal-aktionen.test.ts` den Teilerfolg mehrerer
Dateien.
`nachweis-aktion.test.ts` und `nachweis-download.test.ts` belegen Upload-Weg,
Freigabe nur nach eindeutiger Ablehnung und den Abgleich vor jeder
Auslieferung; `bereich-c-live.test.tsx` (Opt-in gegen einen laufenden Dienst)
führt Auswahl, Sperre, Abruf bis zum Speicher und Freigabe beim Entfernen über
die echten Aktionen aus. Die Aktionen der Durchführung übernehmen IDs aus
Antworten des Dienstes nur nach Formatprüfung (`safeParse`).
`bulk-actions.test.ts` belegt die Löschsperre der Ablage mit Grund,
`route-poa-lock.test.ts` die Versionssperre der Route (auch zwischen Vor- und
Nachprüfung). `nachweis-aktion.test.ts` belegt Freigabe nur bei eindeutiger
Ablehnung, Ablage über die Pipeline und Verknüpfung in der Commit-Transaktion,
`nachweis-download.test.ts` die Auslieferung nur bei gleichem SHA-256 und
gleicher Größe, nur für Dokumente dieses Mandanten und ohne Abrufnachweis bei
Abweichung, `actions.test.ts` der Durchführung die Auswahl nur über die
gespeicherte Version. Für das Portal belegen `portal-anlagen.test.ts`
(Verknüpfung in der Commit-Transaktion, Kontakt als Urheber, kein Commit ohne
Verknüpfung), `portal-aktionen.test.ts` (Nachweis-ID nach Annahme, Freigabe
nach eindeutiger Ablehnung bzw. nach dem Entfernen, offener Ausgang hält die
Sperre) und `bereich-d-db.test.ts` (Verknüpfung im Kontext des Kontakts unter
RLS, Löschsperre bis zur Freigabe, nur Dokumente des Sitzungsmandanten).
Für Anlagen einer Ereignismeldung belegen `portal-anlagen.test.ts` die
Bindung in der Commit-Transaktion, `portal-meldung.test.ts` Freigabe der
schon gebundenen bei einer gescheiterten Datei, Ereignis-ID nach Annahme,
Freigabe nur nach eindeutiger Ablehnung und nach eindeutigem Verwerfen,
`portal-aktionen.test.ts` und `ereignisse-aktionen.test.ts` die Aufrufe
aus den Aktionen (gebundener Mandant), `nachweis-verweis-db.test.ts` den
CHECK „genau ein Bezug“, die einmalige Ereignis-ID, die Löschsperre für App-
und Owner-Rolle und die Freigabe nur dieses Ereignisses dieses Mandanten,
`bereich-d-db.test.ts` die Bindung im Kontext des Kontakts unter RLS. Die
Datenbanktests prüfen Meldungen der Datenbank ohne den Codeausschnitt, den
Prisma an Fehler hängt (er enthält sonst das erwartete Muster).
Für RT3B-K-01 belegen `nachweis-bindung-db.test.ts` (App- und Owner-Rolle,
Umklassifizierung der Ablage mit Grund ohne Speicherzugriff, Claim und
DB-Vernichtung, nebenläufiges Verknüpfen und Umklassifizieren),
`redteam-dokumente-db.test.ts` (Angriffe K-01a bis K-01c),
`retag-race.test.ts` (kein Re-Store mit neuer Version, keine Bytes gelesen),
für RT3B-K-04 `nachweis-liste.test.tsx`, `seiten.test.tsx` der
Durchführungen, `portal-seiten.test.tsx` und `redteam-boeser-dienst-db.test.tsx`
(Name aus der Ablage, sonst bereinigt, nie der Dienstwert) sowie
`nachweis-bindung-db.test.ts` (Namen nur aus Dokumenten des Mandanten, im
Portal nur freigegebene),
für die Härtung D3 `nachweis-bindung-db.test.ts` (neue Version für App- und
Owner-Rolle gesperrt, nach der Freigabe möglich, nebenläufig mit dem
Verknüpfen in beiden Reihenfolgen) und `route-poa-lock.test.ts` (Abbildung
der Datenbankablehnung als 409),
`actions-db.test.ts` und `actions.test.ts` der GwG-Vernichtung (Abweisung
ohne Vormerkung, Audit und Bytes; Prüfung vor jedem Object-Store-Löschen)
sowie `tcms-document-reference-guards.test.ts` (Altbestand, Superuser,
Einordnung über SQLSTATE und Marker).
Die Steuerfrist eines GwG-Belegs mit Verweis belegen
`tcms-document-reference-guards.test.ts` (Anheben bei offener und
freigegebener Bindung, nie herab, nicht bei leerem Aufbewahrungsende,
Vormerkung oder ohne Verweis; Datenschritt der Migration idempotent; Trigger
bei einer Bindung; Claim vor dem Stichtag auch ohne angehobenes
Aufbewahrungsende; DB-Vernichtung nach Ablauf beider Fristen samt
freigegebener Verweise), `tcms-gwg-aufbewahrung.test.ts` (RT3D-K-01: jede Regel
des Triggers `document_tcms_retention_guard` für App-Rolle, Owner-Rolle und
Superuser samt Gegenprobe ohne Verweis, Löschsperre der Verweise, Mandatsende,
Umklassifizierung zum GwG-Beleg, Datenschritt der Migration),
`redteam-gwg-retention-rt3d-db.test.ts` (der Angriff RT3D-K-01 scheitert am
Umschreiben, die Vernichtung bleibt gesperrt), `restore-security.test.ts`
(packages/db und apps/web: Restore-Invariante ohne `DELETE` und `TRUNCATE` der
App-Rolle auf den Verweisen, gleich im CI-Selbsttest), `actions-db.test.ts` der GwG-Vernichtung (Aktion nach
der Freigabe mit festem Text ohne Vormerkung, Audit und Bytes; vollständige
Vernichtung nach Ablauf beider Fristen; Stichtag der Datenbank gleich
`retentionUntilForYears(10, Anlage)`), `actions.test.ts` (Abweisung vor der
Vormerkung) und `gwg-retention-count.test.ts` (Queue und Zählung erst nach dem
Aufbewahrungsende). Jede dieser Bedingungen ist durch eine Mutation belegt.
`packages/db/src/__tests__/tcms-db-regeln.test.ts` belegt jede Schutzregel
der Tabelle einzeln (Trigger-Zweige, CHECK-Bedingungen ohne Trigger, RLS
USING und WITH CHECK, Rechte); jede ist durch eine Mutation in der
Datenbank belegt. Seit Migration `20261020200000` weist
`tcms_document_reference_release_check` auch eine Freigabe ohne Grund ab
(`release_reason IS NOT NULL` vor dem Vergleich: NULL erfüllt die Bedingung
nie, dreiwertige Logik); der Test prüft das für App-Rolle und Superuser,
und ein Inventar verlangt, dass jede CHECK-Bedingung der TCMS-Tabellen auf
dieselbe Falle geprüft ist. Den gesperrten Mandanten- und Tenantwechsel
belegen `nachweis-bindung-db.test.ts` (App- und Owner-Rolle, Nachweis und
Meldungsanlage, frei nach der Freigabe) und
`tcms-document-reference-guards.test.ts` (Superuser, nur `tenant_id` ohne
Paarprüfung, Löschen des Mandanten: zuerst der Trigger, ohne ihn der
Fremdschlüssel der Verknüpfung).
Die idempotente Portal-Meldung belegen
`meldevorgang-db.test.ts` gegen PostgreSQL mit einem zustandsbehafteten
Tax-CMS-Ersatz (Transportfehler nach erfolgreicher Anlage: das erneute
Absenden liefert dasselbe Ereignis, die Bindung ist abgeschlossen, keine
zweite Ablage; nach der Klärung liefert dasselbe Formular das vorhandene
Ereignis; Klärung beim nächsten Öffnen; Ablehnung einer Wiederholung
klärt nichts; Ablehnung des ersten Versuchs gibt frei;
`IDEMPOTENZ_ABWEICHUNG` lässt gebunden; nach Ablauf des Fensters keine
Wiederholung und nie frei; nie gesendete Vorgänge geben frei; nur die eigene
Person; Inhalt nur verschlüsselt und an seine Zeile gebunden),
`bereich-d-live.test.tsx` (Opt-in gegen den laufenden Dienst) dasselbe mit
dem echten Tax-CMS: Antwort der ersten Meldung verloren, das erneute
Absenden liefert dasselbe Ereignis (mit dem gespeicherten Inhalt, auch wenn
das Formular inzwischen geändert ist), anderer Inhalt mit demselben
Schlüssel ergibt den festen Text zu `IDEMPOTENZ_ABWEICHUNG`,
`portal-meldung.test.ts` den Ablauf je Ausgang, `portal-aktionen.test.ts`
den Schlüssel aus dem Formular und die Abbildung der Ausgänge,
`meldung-schluessel.test.tsx` den Schlüssel je Einhängen (auch nach der
Hydrierung, stabil über Revalidierungen, neu nach bestätigter Klärung),
`portal-seiten.test.tsx` die
offenen Meldungen und die einmalige automatische Klärung,
`ereignisse-aktionen.test.ts`, `ereignisse-seite.test.tsx` und
`seite.test.tsx` des Arbeitskorbs die ungeklärten Anlagen (Zuordnen nur für
Admins/Partner und nur nach Bestätigung durch das Tax-CMS mit derselben
Dokument-ID und demselben SHA-256 in der Antwort; Freigeben nur für
Admins/Partner mit Pflichtbegründung über die gebundene Aktion),
`tcms-nachrichten-db.test.ts` des Workers die Bereinigung nach echter Zeit
ohne Freigabe sowie `tcms-db-regeln.test.ts` Guard, CHECKs, Eindeutigkeit,
Paarprüfung, RLS und Rechte von `tcms_portal_report` und den Schlüssel an der
Verknüpfung; `restore-security.test.ts` die neue Restore-Invariante. Jede
dieser Schutzregeln ist durch eine Mutation belegt.
Die Nebenläufigkeit (RT3C-K-01) belegen
`redteam-meldevorgang-db.test.ts` (Angriff: Senden zwischen Lesen und
Beanspruchen der Klärung) und `meldevorgang-wettlauf-db.test.ts` mit
deterministischen Wettläufen, getaktet über gehaltene Zeilensperren: Die
Klärung beansprucht keinen inzwischen gesendeten Vorgang; nach fremder
Beanspruchung markiert der Absender nicht, sendet nicht und gibt seine
Anlagen frei, die Klärung gibt nur frei, weil wirklich nie gesendet (und in
der anderen Reihenfolge beansprucht sie nicht, die Meldung wird einmal
gesendet und zugeordnet); „nie gesendet“ gibt nicht frei, wenn die Zeile vor
dem bedingten Löschen gesendet wurde; das erneute Absenden ersetzt keinen
gerade markierten Vorgang; eine Ablehnung des ersten Versuchs nach Verlust der
Lease gibt nicht frei; Nachführungen mit verlorener Lease ändern nichts; eine
späte Annahme ordnet keine Anlagen eines späteren Vorgangs zu; ein Schlüssel
mit offenen Anlagen beginnt keinen neuen Vorgang. `tcms-db-regeln.test.ts`
belegt den CHECK der Lease und den unveränderlichen Inhalt (App-Rolle
abgewiesen, Re-Wrap über Superuser und Owner-Rolle nur in seiner Form). Jede
dieser Bedingungen ist durch eine Mutation belegt.
Die Freigabe ungeklärter Anlagen belegt
`redteam-anlage-freigeben-db.test.ts` gegen echtes PostgreSQL und einen
lokalen Dienst: Freigabe bei leerer Liste (Schreibweise der ID egal) mit
`NOT_ATTACHED`, handelnder Person und Audit samt Begründung, danach keine
Zuordnung mehr; jeder Eintrag der Liste (neu, erledigt, verworfen, entfernt)
sperrt; eine leere Liste zu einem anderen Dokument, Antworten außerhalb des
Vertrags und Fehler des Dienstes (404, 409, 500) sperren; eine Anlage eines
anderen Mandanten wird weder erfragt noch freigegeben; Mitarbeitende ohne
Admin-Rolle und Begründungen unter 20 Zeichen oder mit Steuerzeichen werden
vor jeder Anfrage abgewiesen; laufende, nie gesendete und gerade erst
abgelaufene Meldevorgänge sperren; eine Zuordnung zwischen der Prüfung des
Dienstes und der Freigabe gewinnt (kein Audit), unter gehaltenen
Zeilensperren und gleichzeitig gewinnt je Anlage genau eine Seite.
`ereignisse-aktionen.test.ts` belegt den Aufruf (nur Dokument-ID, Mandant
gebunden) und jede Abbildung. Jede dieser Bedingungen ist durch eine
Mutation belegt.
