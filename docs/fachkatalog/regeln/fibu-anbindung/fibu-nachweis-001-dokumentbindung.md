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
    Bindung wird nie gelöscht, nur mit Person und festem Grund freigegeben;
    einzige Ausnahme ist die GwG-Pflichtvernichtung ihres Dokuments.
    Stand F6 – Belege gehen über die Queue fibu-belege an fibu: Die Web-App
    reiht nur IDs, SHA-256, Zweck und Urheber ein; der Worker prüft Dokument,
    neueste Version, Scan, SHA-256, Größe und Mandanten, bindet das Dokument
    vor der Übergabe und reicht es als Systemakteur ein. Eine endgültige
    Ablehnung durch fibu gibt die Bindung frei, ein Ausfall wird wiederholt;
    nach dem letzten Versuch bleibt die Bindung offen. Dateien, die die
    Mandantin in den taxone-Eingang wirft, legt die Konsole zuerst als
    Buchungsbeleg des Mandanten ab (GOBD, acht Jahre, im Portal sichtbar) und
    beauftragt danach die Übergabe. Löschen, Umklassifizieren in einen
    ausgeschlossenen Rahmen und neue Versionen gebundener Dokumente weist die
    Web-App vorab mit festen Texten ab. Downloads aus Prüferansicht und Portal
    liefern Bytes der Konsole nur über die Bindung. Nachrichten an das
    Portal-Postfach bleiben zurückgestellt.
    Stand E3 (ungeprüfter Entwurf) – Jedes Dokument trägt seinen Eingangsweg
    (Upload der Kanzlei, Upload im Portal, Abholung aus fibu, sonst Sonstiges),
    beim Anlegen gesetzt und danach für jede Rolle unveränderlich. Die ID
    vergibt immer die Konsole; eine Übernahme fremder Bestände gibt es nicht.
    Stand 22. Dezember 2026 (ungeprüfter Entwurf) – Antwortet der Objektspeicher
    nicht, meldet die Ansicht einer Beleg- oder Eingangsdatei im Portal das wie
    der Download mit festem Text, statt mit einem Fehler abzubrechen.
    Stand 22. Dezember 2026 (FP-A5-02, FP-A9-02, ungeprüfter Entwurf) – Die
    Abholung meldet fibu zuerst, welche Mandanten ruhen, und liest danach die
    ganze Liste seitenweise. Zurückgestellte Einträge halten die Dateien
    anderer Mandanten nicht mehr auf. Was nach dem Lauf offen bleibt, steht als
    Rückstand im Admin-Bereich. Web-App, Worker und Datenbank schließen dieselben
    Klassifikationen von der Bindung aus (eine Liste, FP-A9-15); fibu erhält den
    Dateityp der übergebenen Version.
    Belege, die fibu nach einem langen Ausfall nie erhalten oder durch eine
    Wiederherstellung verloren hat, reicht der Worker von selbst nach
    (FP-A9-10); eine Ablehnung wiederholt er nicht endlos. Ein Upload im Portal
    bindet seinen Beleg schon mit der Ablage, und auch ein Beleg, dessen
    Übergabe an der Konsole scheitert, bekommt eine Bindung. Die Arbeitsliste
    der Finanzbuchführung nennt der Kanzlei Mandant, Beleg und Grund, bis der
    Beleg übergeben ist oder sie eine Ablehnung als erledigt vermerkt; dort
    kann sie die Übergabe erneut anfordern.
    Stand 23. Dezember 2026 (FP-A7-16, ungeprüfter Entwurf) – Fehlt für einen
    Kontoauszug das Bankkonto oder nennt er eine andere IBAN, zeigt die
    Arbeitsliste das als eigenen Grund mit dem Weg zu den Bankkonten; nach der
    Einrichtung nimmt fibu dieselbe Version auf Anforderung an. Die Mandantin
    sieht im Portal schon vor dem Hochladen, dass das Bankkonto fehlt, und
    danach, welche ihrer Dateien noch nicht übernommen sind. Die Kanzlei ändert
    Bezeichnung, IBAN und Standardkonto in der Mandantenakte; eine ungültige
    IBAN ist dort gekennzeichnet.
    Stand 23. Dezember 2026 (FP-A7-17, ungeprüfter Entwurf) – Weist fibu einen
    angenommenen Kontoauszug ab, weil es an der Datei liegt, oder gibt es einen
    Hinweis, hält die Bindung das fest; Mandantin und Kanzlei sehen es, bis die
    Kanzlei es als erledigt vermerkt. Ein angenommener Beleg geht noch einmal an
    fibu, wenn eine erneute Übergabe aussteht.
    Stand 23. Dezember 2026 (FP-A9-10, ungeprüfter Entwurf) – Der Worker
    vergleicht alle 15 Minuten jeden angenommenen Beleg mit dem Bestand von
    fibu (Version und Prüfsumme) statt nur den jüngsten. Fehlende übergibt er
    erneut, auch wenn sie mitten im Bestand fehlen. Führt fibu einen Beleg mit
    anderer Prüfsumme, überschreibt er nichts; der Beleg steht mit Grund in der
    Liste der Kanzlei.
    Stand 23. Dezember 2026 (Nachtrag zu FP-A7-16, ungeprüfter Entwurf) – Lädt
    die Mandantin einen Kontoauszug, den fibu schon übernommen hat, noch einmal
    hoch und passt das Bankkonto inzwischen nicht mehr, entsteht kein Eintrag
    „andere IBAN“. Voraussetzung ist, dass fibu den früheren Auszug noch führt.
    „Erneut übergeben“ stellt den Auftrag sofort in die Warteschlange, statt auf
    den nächsten Lauf zu warten. Läuft gerade eine Übergabe dieses Belegs und
    scheitert sie, bleibt die Anforderung bestehen, und der nächste Lauf sendet.
    Stand 23. Dezember 2026 (Nachtrag zu FP-A9-10, ungeprüfter Entwurf) – Laufen
    zwei Übergaben desselben Belegs zugleich und nimmt fibu nur eine an, zählt
    die Annahme: Das Dokument bleibt gebunden und gesperrt, auch wenn die andere
    die Bindung schon freigegeben hatte. Belege, deren Datei im Speicher der
    Konsole fehlt, und ein Ausfall dieses Speichers halten den Abgleich mit fibu
    nicht auf.
    Stand 23. Dezember 2026 (zweiter Nachtrag zu FP-A9-10, ungeprüfter Entwurf)
    – Dateien, die sich dauerhaft nicht lesen lassen, und Belege, an denen fibu
    immer scheitert, halten die übrigen nicht mehr auf: Zuerst geht hinaus, was
    am längsten nicht versucht wurde. Fehlt ein angenommener Beleg in fibu und
    scheitert die erneute Übergabe an einem Ausfall, steht er in den Listen der
    Kanzlei und der Mandantin.
    Stand 23. Dezember 2026 (zweiter Nachtrag zu FP-A7-16, ungeprüfter Entwurf)
    – Scheitert die Übergabe einer hochgeladenen Datei seit einem Tag, liest die
    Mandantin nicht mehr, die Auswertung folge von selbst. Ist die Datei im
    Speicher nicht lesbar, soll sie ihr Original aufbewahren; die Kanzlei
    erfährt, dass die Datei aus der Sicherung zu holen ist.
    Stand 26. Dezember 2026 (dritter Nachtrag zu FP-A9-10, ungeprüfter Entwurf)
    – Vermerkt die Kanzlei einen abgelehnten Beleg als erledigt, geht er auch
    dann nicht mehr an fibu, wenn noch ein Auftrag wartet oder ein Lauf des
    Nachreichens ihn schon eingelesen hat. Als Tag der Einreichung nennt die
    Arbeitsliste den Tag des Hochladens, nicht den der letzten Wiederholung.
    Stand 26. Dezember 2026 (Nachtrag zu A5, ungeprüfter Entwurf) – Auch die
    Prüferansicht zeigt Titel und Datei der Ausgangsrechnungen, die fibu selbst
    ausstellt. Voraussetzung bleibt eine offene Bindung beim Mandanten der
    Freigabe, die neueste Fassung und derselbe SHA-256.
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
  - packages/db/prisma/migrations/20261231350000_gwg_vernichtung_loest_verweise/migration.sql
  - packages/db/prisma/migrations/20261216190100_fibu_systemakteur_abholung/migration.sql
  - packages/db/prisma/migrations/20261218100000_document_origin/migration.sql
  - packages/db/prisma/migrations/20261222200000_fibu_beleg_uebergabe/migration.sql
  - packages/db/prisma/migrations/20261222201000_fibu_beleg_ablehnung/migration.sql
  - packages/db/prisma/migrations/20261222202000_fibu_beleg_ergebnis/migration.sql
  - packages/db/prisma/migrations/20261228130500_dokumentversion_verweise_festschreibung/migration.sql
  - packages/db/prisma/sql/functions/app.guard_document_origin().sql
  - packages/db/prisma/sql/triggers/document.document_origin_immutable.sql
  - apps/web/src/app/api/staff/documents/commit/route.ts
  - apps/web/src/app/api/portal/documents/commit/route.ts
  - apps/web/src/app/api/staff/knowledge/attachments/route.ts
  - 'apps/web/src/app/portal/(protected)/forms/[id]/actions.ts'
  - apps/web/src/server/inbox/accept-attachment.ts
  - apps/web/src/server/tcms/portal/anlagen.ts
  - packages/db/prisma/sql/functions/app.guard_fibu_document_reference().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document_scope().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_referenced_document_version().sql
  - packages/db/prisma/sql/functions/app.guard_fibu_abholung().sql
  - packages/db/src/database-error.ts
  - packages/db/src/fibu-bindung.ts
  - packages/db/src/document-version-mime.ts
  - apps/worker/src/fibu/ablage.ts
  - apps/worker/src/fibu/ablageklasse.ts
  - apps/worker/src/fibu/dienst.ts
  - apps/worker/src/fibu/systemakteur.ts
  - apps/worker/src/jobs/fibu-abholung.ts
  - apps/worker/src/jobs/fibu-abholung-holen.ts
  - apps/worker/src/jobs/fibu-stammdaten.ts
  - apps/worker/src/module-gate.ts
  - packages/config/src/job-queues.ts
  - packages/db/prisma/schema.prisma
  - apps/web/src/server/audit/labels.ts
  - packages/db/src/restore-security.ts
  - scripts/restore-selftest.sh
  - packages/db/src/storage-intent.ts
  - packages/db/src/journaled-upload.ts
  - apps/web/src/server/fibu/belege.ts
  - apps/web/src/server/fibu/sperre.ts
  - apps/web/src/server/fibu/uebergabe.ts
  - 'apps/web/src/app/staff/(protected)/fibu/_components/nicht-uebergebene-belege.tsx'
  - 'apps/web/src/app/staff/(protected)/fibu/_components/auszugshinweise.tsx'
  - 'apps/web/src/app/staff/(protected)/fibu/actions.ts'
  - 'apps/web/src/app/staff/(protected)/fibu/page.tsx'
  - apps/worker/src/jobs/fibu-belege.ts
  - apps/worker/src/jobs/fibu-belege-einreichen.ts
  - apps/worker/src/fibu/ausfall.ts
  - apps/worker/src/jobs/fibu-belege-nachreichen.ts
  - apps/worker/src/jobs/fibu-belege-nachreichen-lauf.ts
  - apps/worker/src/worker-registry.ts
  - 'apps/web/src/app/staff/(protected)/documents/actions.ts'
  - apps/web/src/server/documents/retag.ts
  - 'apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts'
  - apps/web/src/server/fibu/taxone/eingang.ts
  - apps/web/src/server/fibu/taxone/belegstand.ts
  - apps/web/src/server/fibu/taxone/auszugsergebnis.ts
  - apps/web/src/server/fibu/taxone/auszugskonto.ts
  - 'apps/web/src/app/api/portal/taxone/[mandantId]/eingang/route.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/_components/bankkonten.tsx'
  - apps/web/src/server/fibu/taxone/meldung.ts
  - apps/web/src/server/fibu/taxone/pfade.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/page.tsx'
  - 'apps/web/src/app/portal/(protected)/taxone/_components/eingangshinweise.tsx'
  - apps/web/src/server/fibu/taxone/dateien.ts
  - apps/web/src/app/staff/pruefer/_lib/datei.ts
  - apps/web/src/app/staff/pruefer/_lib/seite.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/belege/dokumente.ts'
  - apps/web/src/components/fibu/belegart.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/belegtitel.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/belegvorrat.ts'
  - packages/db/prisma/migrations/20261228150200_bindungswaechter_verborgene_zeilen/migration.sql
  - apps/web/src/server/fibu/pruefer-konsole.ts
  - packages/db/prisma/migrations/20261228160500_prueferkonto_funktionen/migration.sql
  - packages/db/prisma/migrations/20261228170000_document_origin_portal_assistance/migration.sql
  - packages/db/prisma/migrations/20261228170200_portal_schutztrigger/migration.sql
  - packages/db/prisma/sql/functions/app.portal_lock_document(uuid).sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - packages/db/src/__tests__/fibu-document-reference.test.ts
  - packages/db/src/__tests__/gwg-vernichtung-verweise.test.ts
  - packages/db/src/__tests__/document-origin.test.ts
  - apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts
  - apps/worker/src/jobs/__tests__/fibu-rueckstand.test.ts
  - apps/worker/src/__tests__/fibu-ablageklasse.test.ts
  - apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts
  - apps/worker/src/__tests__/module-gate-fibu.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - packages/db/src/__tests__/storage-intent-journal.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/worker/src/__tests__/fibu-abholung-grenze.test.ts
  - apps/web/src/server/fibu/__tests__/belege.test.ts
  - apps/web/src/server/fibu/__tests__/uebergabe-db.test.ts
  - 'apps/web/src/app/staff/(protected)/fibu/__tests__/actions.test.ts'
  - 'apps/web/src/app/staff/(protected)/fibu/__tests__/arbeitsliste.test.tsx'
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/seiten.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/__tests__/portal-settings.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/seiten-einstellungen.test.tsx'
  - apps/worker/src/jobs/__tests__/fibu-belege-db.test.ts
  - apps/worker/src/jobs/__tests__/fibu-belege-einreichen.test.ts
  - apps/worker/src/jobs/__tests__/fibu-belege-nachreichen.test.ts
  - apps/worker/src/__tests__/scheduler.test.ts
  - apps/worker/src/__tests__/worker-registry.test.ts
  - packages/config/src/__tests__/job-queues.test.ts
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts'
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts'
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts'
  - 'apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts'
  - apps/web/src/server/fibu/taxone/__tests__/eingang.test.ts
  - apps/web/src/app/api/portal/taxone/__tests__/eingang-route.test.ts
  - apps/web/src/app/api/portal/taxone/__tests__/dateien-routen.test.ts
  - apps/web/src/app/staff/pruefer/__tests__/datei.test.ts
  - apps/web/src/app/staff/pruefer/__tests__/datei-db.test.ts
  - apps/web/src/app/staff/pruefer/__tests__/seiten.test.tsx
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/buchungen-belegtitel.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/anlagen-belegvorrat.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/seiten-dokumente-freigaben.test.tsx'
  - apps/web/src/server/fibu/taxone/__tests__/rueckfragen-db.test.ts
  - apps/e2e/tests/27-fibu-taxone.spec.ts
  - apps/web/src/app/staff/pruefer/__tests__/ansicht-db.test.tsx
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-anlegen.test.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-NACHWEIS-001
  - DOC-RETENTION-CLASS-001
  - GWG-RETENTION-DESTRUCTION-001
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
das an einen Gegenstand in fibu gebunden ist (Abholung, seit F6 auch Beleg). Sie gilt nur bei
eingeschaltetem Modul `fibu` und `FIBU_DEPLOYMENT` ungleich `disabled`. Nachrichten an das
Portal-Postfach haben keine Datei und keine Ablageklasse; sie bleiben auch nach F6
zurückgestellt (siehe Bekannte Abweichungen).

## Benötigte Angaben

- Abhol-ID, Mandant, Quelle und Bezug in fibu
- Ablageklasse der Datei (fester Wertebereich aus dem Vertrag)
- Dateikopf mit Größe und SHA-256, Datei selbst
- Systemakteur des Tenants

## Entscheidungslogik

| Wenn                                                                   | Dann                                                                                       | Begründung                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Ablageklasse bekannt, Datei sauber, Prüfsumme und Größe stimmen        | Ablage wie ein Upload (GOBD, Frist der Klasse, Object-Lock), Bindung, Bestätigung          | Archiv der kanzleikonsole bleibt die eine Ablage für Dateien |
| Ablageklasse fehlt (Vertragsverletzung)                                | Abruf scheitert, nichts herunterladen, nichts bestätigen                                   | Der Vertrag macht die Klasse zur Pflicht                     |
| Ablageklasse unbekannt                                                 | Endgültig abweisen ohne Download, an fibu melden (`KLASSE_UNBEKANNT`)                      | Keine geratene Frist; keine Zuordnung über die Dateiendung   |
| Virenfund, Prüfsummen- oder Größenabweichung, Datei über 25 MiB        | Endgültig abweisen, an fibu melden (`SCHADSOFTWARE`, `HASH_ABWEICHUNG`, `ZU_GROSS`)        | Unsichere oder veränderte Dateien kommen nicht ins Archiv    |
| Meldung der Abweisung scheitert                                        | Abweisung bleibt, der nächste Lauf meldet erneut, solange fibu die Datei listet            | fibu erfährt jede endgültige Abweisung                       |
| Absturz zwischen Ablage und Bestätigung                                | Nächster Lauf bestätigt nur noch, kein zweites Dokument                                    | Idempotenz über die Abhol-ID                                 |
| fibu meldet den Vorgang als abgeschlossen oder unbekannt               | Bindung mit festem Grund freigeben, Dokument bleibt                                        | Keine stille Löschung archivierter Dateien                   |
| Mandant unbekannt oder nicht zugelassen                                | Zurückstellen, nicht bestätigen; die Einträge dahinter laufen weiter (FP-A5-02)            | Ein ruhender Mandant hält die übrigen nicht auf              |
| Löschen, neue Version, Umklassifizieren oder Mandantenwechsel gebunden | Datenbank weist für jede Rolle ab (`FIBU_DOCUMENT_LOCKED`)                                 | Gebundene Dokumente sind Bestandteil der Buchführung in fibu |
| Dieselben Schritte in der Web-App (F6)                                 | Vorab feste Meldung je Dokument; Versions-Route 409 `locked_by_fibu`                       | Verständliche Ablehnung statt Datenbankfehler                |
| Beleg soll an fibu (F6)                                                | Prüfen (Version, Scan, SHA-256, Größe, Mandant), binden, dann als Systemakteur übergeben   | Die Sperre gilt, bevor fibu auf das Dokument verweist        |
| fibu lehnt den Beleg endgültig ab (400, 403, 404, 409)                 | Bindung freigeben (`NICHT_ANGENOMMEN`), Prüfeintrag; täglich noch bis zu sechs Versuche    | Kein Verweis, also keine Sperre; die Ursache kann entfallen  |
| Kontoauszug ohne eingerichtetes oder mit abweichendem Bankkonto (409)  | Freigeben wie eine Ablehnung, eigener Grund; nach der Einrichtung erneut übergeben         | fibu hat nichts gespeichert und nimmt dieselbe Version an    |
| Dasselbe, aber fibu führt dieselbe Datei schon als Kontoauszug         | Freigeben und als erledigt vermerken; kein Eintrag für Kanzlei und Mandantin               | Die Buchungen sind da, es fehlt kein Beleg                   |
| fibu nimmt an, übernimmt den Kontoauszug aber nicht (`abgewiesen`)     | Ergebnis an der Bindung, sichtbar für Kanzlei und Mandantin; nötig ist eine neue Datei     | Es liegt an der Datei; erneutes Senden ändert nichts         |
| fibu gibt zu einer angenommenen Datei einen Hinweis                    | An der Bindung festhalten; bei Kontoauszügen auch der Kanzlei zeigen (FP-A7-17)            | Zum Beispiel ein Konto ohne lesbare IBAN                     |
| Übergabe scheitert an der Konsole (Mandant ruht, Titel, Datei)         | Trotzdem binden, Grund vermerken, fibu nicht fragen (FP-A9-10)                             | Sonst sähe niemand den Beleg                                 |
| Ein abgelehnter Beleg soll nicht mehr übergeben werden                 | Eine Person der Kanzlei vermerkt ihn als erledigt (Prüfeintrag)                            | Bis dahin bleibt er sichtbar                                 |
| Ausfall bei der Übergabe                                               | Wiederholen, nach der Queue durch `fibu-belege-nachreichen`; die Bindung bleibt offen      | Lieber gesperrt als ungesperrt referenziert                  |
| fibu hat einen angenommenen Beleg nicht mehr (Wiederherstellung)       | Erneut übergeben; die Bindung bleibt bestehen (FP-A9-10)                                   | Kein Beleg geht verloren                                     |
| Dasselbe, und die erneute Übergabe scheitert an einem Ausfall          | Weiter versuchen und der Kanzlei zeigen; andere Belege gehen vor (FP-A9-10)                | Es kann an der einzelnen Datei liegen                        |
| fibu führt einen angenommenen Beleg mit anderer Prüfsumme              | Nichts senden, der Kanzlei mit Grund `IDEMPOTENZ_ABWEICHUNG` zeigen (FP-A9-10)             | Nichts still überschreiben; die Ursache klärt eine Person    |
| fibu lehnt einen schon angenommenen Beleg bei erneuter Übergabe ab     | Bindung bleibt, höchstens sieben Versuche im Tagesabstand, dann Klärung                    | fibu hatte darauf verwiesen; keine endlose Wiederholung      |
| Datei der Mandantin im taxone-Eingang (F6)                             | Als Buchungsbeleg ablegen (GOBD, im Portal sichtbar) und binden, dann Übergabe beauftragen | Archiv der Konsole bleibt die eine Ablage                    |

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
eigenen Triggern, unabhängig von der Anwendung. An einer Bindung ändern sich nur der Stand der
Übergabe, die Annahme durch fibu und die Freigabe; jede andere Spalte ist fest.

Die Ablage nutzt den Upload-Weg der Web-App aus derselben Quelle (`@taxtronik/db`, Module
`journaled-upload` und `storage-intent`, siehe `DOC-UPLOAD-JOURNAL-001`): Vorbereitung mit Scan,
Hash und Frist, Speicherabsicht vor dem PUT, bedingter PUT, eine Commit-Transaktion mit Dokument,
Version, Bindung, Abholstand und Prüfeintrag, zuletzt der Abschluss der Absicht. Scheitert der
Commit oder hat ein paralleler Lauf gewonnen, bleibt die Absicht mit gebundener Objektversion offen
und der Worker meldet das als Betriebswarnung; ist sie beim Freigeben nicht mehr offen,
journalisiert die gemeinsame Kompensation das Objekt nachgelagert für den Cleanup-Worker. Die
Fehlermeldung steht nur im Journal (`failure`), im Log nur die Fehlerklasse, weil Meldungen von
Triggern Mandanten-IDs tragen können.

### Ganze Liste lesen, Zustand vorher melden (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf. Befund FP-A5-02 (zugleich FP-A9-02),
`docs/reviews/2026-12-21-fibu-anbindung-pruefung.md`: Der Job las je Lauf nur die 50 ältesten
Einträge. Zurückgestellte Dateien nicht zugelassener Mandanten blieben vorn stehen; ab 50 davon kam
keine Datei der übrigen Mandanten mehr an.

- **Zustand vor dem Abruf.** Vor dem ersten Abruf meldet der Lauf Mandanten, deren Zulassung sich
  geändert hat (`meldeZustaende` in `fibu-stammdaten.ts`, siehe `FIBU-DIENST-001`). Dateien ruhender
  und anonymisierter Mandanten stehen danach nicht mehr in der Liste; nach der Zulassung stehen sie
  wieder an ihrer Stelle. Scheitert die Meldung, holt der Lauf trotzdem ab.
- **Alle Seiten.** Der Lauf liest Seiten zu 50 Einträgen und setzt mit `nach` (ID des letzten
  Eintrags) fort, bis eine Seite nicht voll ist. Je Tenant endet er nach zwei Minuten; der nächste
  Lauf setzt dort fort, wo er aufgehört hat. Kennt fibu die Fortsetzung nicht (400 am Feld `nach`),
  beginnt er vorn.
- **Rückstand.** Das Job-Ergebnis nennt in `backlog` die Einträge, die fibu nach dem Lauf weiter
  führt: zurückgestellt, gescheitert, zur Klärung oder in dieser Zeit nicht erreicht.
  `/staff/admin/jobs` zeigt die Zahl. Eine zurückgestellte Abholung schreibt nur beim ersten Mal
  und bei neuem Grund eine Logzeile.

### Belege nachreichen (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf. Befund FP-A9-10, `docs/reviews/2026-12-21-fibu-anbindung-pruefung.md`: Die Queue
wiederholt eine Übergabe rund zwei Stunden. Danach blieb der Beleg gesperrt, ohne dass fibu ihn
kannte, und ein Beleg, den fibu bei einer Wiederherstellung verlor, kam nie wieder an. Der Job
`fibu-belege-nachreichen` läuft alle 15 Minuten und arbeitet nur auf den Bindungen (`BELEG`):
offenen und abgelehnten, die niemand erledigt hat. Er nutzt denselben Ablauf wie die Queue.

- **Stand der Übergabe.** Die Bindung hält den Urheber (unveränderlich), den festen Grund der
  letzten gescheiterten Übergabe, Zahl und Zeitpunkt der Versuche und die letzte Bestätigung durch
  fibu fest (Migration `20261222200000_fibu_beleg_uebergabe`), dazu den Vermerk „erledigt“ und
  eine angeforderte Übergabe (Migration `20261222201000_fibu_beleg_ablehnung`).
- **Kein Beleg ohne Bindung.** Ein Upload im Portal bindet seinen Beleg in derselben Transaktion
  wie die Ablage, noch vor dem Ergebnis der Virenprüfung; fällt danach die Queue aus, reicht der
  Job ihn nach. Scheitert die Übergabe an
  der Konsole (Mandant ruht, Urheber nicht mehr erkennbar, Titel nicht übertragbar, Datei nicht
  lesbar), bindet der Worker den Beleg trotzdem und vermerkt den Grund. Ausgenommen sind Dokumente,
  die die Datenbank nicht bindet, und anonymisierte Mandanten.
- **Nie angenommen.** Nach einem Ausfall geht der Beleg 70 Minuten nach dem letzten Versuch erneut
  hinaus, bis die Übergabe gelingt. Ein Hindernis in der Konsole (etwa eine fehlende Datei) prüft
  der Job täglich, ohne fibu zu fragen; ruhte der Mandant, geht der Beleg nach der Zulassung
  hinaus. Als fehlend gilt eine Datei auch, wenn der Speicher sie nicht kennt (404); vorher zählte
  das als Ausfall. Eine Ablehnung durch fibu wiederholt er täglich und höchstens siebenmal in Folge mit
  demselben Grund, damit ein Beleg ankommt, dessen Buchhaltung erst danach eingerichtet wird.
- **Dauerhaft gestörte Belege (23. Dezember 2026).** Ein Ausfall kann am einzelnen Beleg liegen: Die
  Datei lässt sich nicht lesen, oder fibu scheitert an ihm jedes Mal. Der Job übergibt deshalb zuerst,
  was am längsten nicht versucht wurde. Nie angenommene, in fibu fehlende und früher angenommene
  Belege sind je ein Schritt. Ein Schritt endet, wenn fibu nicht antwortet oder fibu, Speicher oder
  Datenbank dreimal in Folge ausfallen; der nächste läuft trotzdem. Bei vielen unlesbaren Dateien kommt
  ein lesbarer Beleg so nach einigen Läufen an die Reihe (bei 15 unlesbaren spätestens nach sechs, also
  anderthalb Stunden). Vorher begann jeder Lauf mit denselben Belegen, und ab 15 unlesbaren blieben alle
  späteren liegen.
- **Abgelehnt.** Eine fachliche Ablehnung gibt die Bindung frei: Das Dokument lässt sich löschen
  oder ersetzen. Der Grund bleibt an der freigegebenen Bindung, und der Beleg bleibt in der Liste,
  bis fibu ihn annimmt, das Dokument gelöscht ist oder eine Person ihn als erledigt vermerkt.
  Jede Wiederholung bindet neu, löst die frühere Bindung ab und zählt weiter.
- **In fibu verloren.** fibu meldet eine Wiederherstellung nicht. Jeder Lauf vergleicht deshalb alle
  angenommenen Belege mit fibu (`belegeAbgleichen`: je Mandant, Version und Prüfsumme, ohne Datei).
  Fehlende gehen erneut hinaus, höchstens 50 je Lauf; scheitert das, gelten Abstand und Grenze von
  oben. Weil fibu jeden Beleg einzeln nennt, fallen auch Lücken mitten im Bestand auf, etwa wenn die
  Sicherung während des Nachreichens entstand (23. Dezember 2026). Fällt fibu beim Abgleich aus, gilt
  als fehlend nur, was fibu bis dahin genannt hat. Mandanten, deren Abgleich ausfiel, vergleicht der
  nächste Lauf zuletzt.
- **Anderer Inhalt in fibu.** Nennt fibu zu einer Version eine andere Prüfsumme, sendet der Job
  nichts. Der Beleg steht mit Grund in „Nicht übergebene Belege“ und verschwindet dort, sobald beide
  Prüfsummen wieder übereinstimmen.
- **Früher angenommen.** Zu Belegen, die fibu vor der Migration `20261222202000_fibu_beleg_ergebnis`
  angenommen hat, kennt die Konsole Abweisung und Hinweis nicht. Sie gehen einmal erneut hinaus; fibu
  erkennt dieselbe Version, legt nichts doppelt an und wiederholt sein Ergebnis.
- **Sperre des Dokuments.** Sie gilt unverändert, solange die Bindung offen ist. Eine Ablehnung bei
  der erneuten Übergabe gibt sie nicht frei, weil fibu den Beleg schon angenommen hatte.
- **Zwei Übergaben zugleich (23. Dezember 2026).** Der Auftrag der Queue und dieser Job können denselben
  Beleg gleichzeitig senden, und fibu kann dazwischen anders entscheiden, etwa weil das Bankkonto
  eben eingerichtet wurde. Maßgeblich ist die Annahme. Kommt sie nach einer Ablehnung, die die
  Bindung schon freigegeben hat, legt der Worker eine neue an und hält die Annahme dort fest. Kommt
  eine Ablehnung erst nach der Annahme, bleibt die Bindung, und in der Liste erscheint nichts. Ist das
  Dokument inzwischen gelöscht oder ersetzt und lässt es sich nicht mehr binden, steht das als Fehler
  im Protokoll des Workers.
- **Gleiche Job-ID.** Die Queue nimmt denselben Beleg nicht zweimal an, solange der gescheiterte
  Auftrag besteht. Der Job übergibt deshalb selbst und entfernt den Auftrag danach. Aufträge, die
  ohne Bindung an einem Ausfall scheiterten, reiht er bis 14 Tage nach dem Hochladen neu ein.
- **Ruhende Mandanten.** Ihre Belege warten bis zur Zulassung, auch der Abgleich. Der nächste Lauf
  danach findet, was fibu in der Zwischenzeit verloren hat.
- **Sichtbar für die Kanzlei.** `/staff/fibu` nennt unter „Nicht übergebene Belege“ Mandant, Beleg,
  Tag der Einreichung, Grund und Versuche (`server/fibu/uebergabe.ts`), nur für die Mandanten, auf
  die die Person zugreifen darf, und auch dann, wenn fibu nicht antwortet. Ein kurzer Ausfall
  erscheint erst 15 Minuten nach der Einreichung, eine Ablehnung sofort. Ein angenommener Beleg, der
  in fibu fehlt, erscheint, sobald seine erneute Übergabe an einem Ausfall gescheitert ist
  (23. Dezember 2026); führt fibu ihn, zählt ein Ausfall nicht. `/staff/admin/jobs` zeigt dieselbe
  Auswahl als Zahl (Rückstand).
- **Auswege der Kanzlei.** „Erneut übergeben“ sendet den Beleg einmal, auch nach der Grenze der
  Versuche. Die Aktion vermerkt die Anforderung an der Bindung und stellt danach den Auftrag dieser
  Version neu in die Queue `fibu-belege` (ein fertiger, gescheiterter oder wartender mit derselben
  Job-ID wird ersetzt). Ein laufender bleibt; er hat vielleicht gesendet, bevor die Ursache behoben
  war. Ein gescheiterter Versuch verbraucht deshalb nur die Anforderung, die bei seinem Beginn vorlag;
  eine spätere bleibt stehen, und der nächste Lauf sendet nach höchstens 15 Minuten (23. Dezember
  2026). Dasselbe gilt, wenn der Auftrag nicht zustande kommt, etwa ohne Redis; die Aktion gelingt
  trotzdem. Treffen Auftrag und Lauf zusammen, prüft jeder vor dem Senden die Bindung, und fibu nimmt
  dieselbe Version nur einmal an. „Erledigt“ gibt es nur nach einer Ablehnung; eine offene Bindung
  bleibt gesperrt, weil fibu den Beleg haben könnte. Beides verlangt Zugriff auf den Mandanten und
  ein Recht der Finanzbuchführung und schreibt einen Prüfeintrag (`fibu.beleg.anfordern`,
  `fibu.beleg.erledigen`).
- **„Erledigt“ hält wartende Versuche auf (26. Dezember 2026).** Der Vermerk nimmt keinen Auftrag aus
  der Queue. Der Worker prüft deshalb zu Beginn und noch einmal beim Binden, ob die jüngste Bindung
  dieser Version eine erledigte Ablehnung ist; dann endet der Versuch ohne Anfrage, ohne neue Bindung
  und ohne Fehler (`ERLEDIGT`), auch bei gestörtem Speicher oder ruhendem Mandanten. Vorher sandte
  eine Wiederholung nach einem Speicherausfall oder ein laufendes Nachreichen den Beleg trotzdem.
  Lag der Beleg beim Vermerk schon bei fibu und nimmt fibu ihn an, zählt die Annahme: Sie steht an
  einer neuen Bindung, und das Dokument ist gesperrt.
- **Tag der Einreichung (26. Dezember 2026).** Beide Listen der Kanzlei nennen und ordnen nach dem Tag,
  an dem das Dokument abgelegt wurde, wie das Portal. Vorher stand dort nach einer Wiederholung der
  Tag der letzten Bindung.

### Kontoauszüge und Bankkonto (Nachtrag 23. Dezember 2026)

Ungeprüfter Entwurf. Befund FP-A7-16. fibu liest einen Kontoauszug in das eingerichtete Bankkonto
ein. Fehlt es, ist bei mehreren keines das Standardkonto (`BANKKONTO_FEHLT`) oder nennt der Auszug
eine andere IBAN (`BANKKONTO_ABWEICHEND`), speichert fibu nichts und nimmt dieselbe Version nach der
Einrichtung an.

- **Kanzlei.** Beide Gründe stehen in „Nicht übergebene Belege“ mit eigenem Text, Mandant und einem
  Link zu den Bankkonten des Mandanten. Es gelten die Regeln einer Ablehnung: Das Dokument ist frei,
  der Job wiederholt täglich und höchstens siebenmal, „Erneut übergeben“ sendet sofort.
- **Schon übernommen.** Lehnt fibu aus einem dieser Gründe ab, sucht der Worker denselben Inhalt
  (SHA-256) unter den angenommenen, nicht abgewiesenen Kontoauszügen desselben Mandanten und fragt
  fibu, ob es diesen Auszug noch führt (`belegeAbgleichen`). Wenn ja, fehlt nichts: Die Bindung wird
  frei und ist zugleich erledigt (Systemakteur, Prüfeintrag mit der übernommenen Version). Hat fibu den
  früheren Auszug nicht mehr, hat es ihn damals abgewiesen oder antwortet es nicht, bleibt der
  Eintrag stehen. Der Worker erfährt nicht, in welches Bankkonto der frühere Auszug eingelesen ist.
- **Mandantin.** Im Portal nennen „Start“ und „Belege“ die Dateien, die eine Kontaktperson dieses
  Mandanten hochgeladen hat und die fibu nicht übernommen hat (`server/fibu/taxone/belegstand.ts`,
  dieselbe Auswahl wie die Arbeitsliste). Feste Texte sagen, dass die Kanzlei das Bankkonto
  einrichten muss, den Grund prüft oder die Auswertung von selbst folgt. Dateien der Kanzlei und
  Dokumente ohne Freigabe im Portal erscheinen nicht.
- **Ausfall seit einem Tag (23. Dezember 2026).** „Folgt von selbst“ gilt nur für einen Ausfall, der
  noch keinen Tag dauert. Ist die Datei einen Tag alt und sind acht Versuche in Folge gescheitert,
  kann es an ihr liegen: Dann steht dort, dass die Kanzlei es klärt. Kann der Speicher die Datei nicht
  lesen, fehlt sie dort oder ist sie verändert, bittet der Text außerdem, das Original aufzubewahren
  und nur auf Bitte der Kanzlei erneut hochzuladen; bei einer fehlenden oder veränderten Datei steht
  das sofort. Die Arbeitsliste nennt der Kanzlei dazu, dass die Datei aus der Sicherung zu holen ist.
  Vorher hieß es bei einer nicht lesbaren Datei auf Dauer, die Auswertung folge von selbst.
- **Vor dem Hochladen.** Fehlt das Bankkonto oder ist es nicht eindeutig (`portalAuszugskontoLesen`),
  steht das auf „Start“ und „Belege“ und in der Antwort auf einen hochgeladenen Kontoauszug. Die
  Konsole nimmt die Datei trotzdem an. Lässt sich der Stand nicht lesen, entfällt nur der Hinweis.
- **Bankkonten der Kanzlei.** In der Mandantenakte (taxone) ändert das Recht „Verwalten“ Bezeichnung
  und IBAN und legt das Standardkonto fest; dabei gehen auch BIC und Bankname unverändert mit, weil
  fibu das ganze Konto ersetzt. Fehlt bei mehreren Konten das Standardkonto oder ist eine IBAN aus dem
  Bestand ungültig (`ibanValid: false`), steht das dort; auch die Einstellungen der Buchhaltung
  kennzeichnen sie. Prüfziffer und Länge prüft nur fibu, der Fehler steht am Feld.
- **Abweisung und Hinweis (FP-A7-17).** Mit 200 kann fibu einen Kontoauszug abweisen, weil es an der
  Datei liegt (zu groß, zu viele Buchungen, unlesbar, unbekannter Aufbau, mehrere Konten), oder einen
  Hinweis geben, etwa zu einem Konto ohne lesbare IBAN. Der Worker hält Zweck, Code und Hinweis an der
  Bindung fest (Migration `20261222202000_fibu_beleg_ergebnis`), nie im Log. Abweisungen erscheinen mit
  festen Texten je Code, Hinweise als bereinigter Text. `/staff/fibu` nennt beides zu Kontoauszügen
  unter „Hinweise zu Kontoauszügen“, bis eine Person sie als erledigt vermerkt (Prüfeintrag
  `fibu.auszug.erledigen`). Die Mandantin sieht Abweisung und Hinweis zu ihren eigenen Dateien 14 Tage
  nach der Annahme oder bis zu diesem Vermerk. Meldet fibu später ein anderes Ergebnis, gilt der
  Vermerk nicht mehr.
- **Erneute Übergabe nach der Annahme.** Hat fibu einen Beleg angenommen, sendet ein weiterer Auftrag
  ihn nicht noch einmal, außer eine Person hat die Übergabe angefordert oder fibu hat ihn bei der
  letzten erneuten Übergabe abgelehnt (etwa nach einer Wiederherstellung, in der das Bankkonto fehlt).
  Die Bindung bleibt dabei bestehen.

### Übernahme von Altbeständen entfällt (Nachtrag 18. Dezember 2026)

Die Operator-Funktion, mit der der Worker die Dateien eines Übernahmepakets von fibu ablegte (F7),
ist entfernt; Altbestände werden nicht übernommen. Die allgemeinen Teile des Upload-Wegs bleiben:
`createDocumentWithVersion` mit optional vorgegebenen IDs von Dokument und Version und
`createDocumentVersion` für Folgeversionen, beide mit derselben Quelle für die Felder der Version
(`packages/db/src/journaled-upload.ts`). Der Guard des Systemakteurs verbietet wieder jeden Import
des fibu-Vertrags außerhalb der bekannten Stellen des Workers, auch den Einstieg `/uebernahme`.

### GwG-Pflichtvernichtung (Nachtrag 30. Dezember 2026, ungeprüfter Entwurf)

Nach der Freigabe kann ein Dokument GwG-Beleg werden. Wird es nach Ablauf der Frist vernichtet
(GWG-RETENTION-DESTRUCTION-001), geht seine freigegebene Bindung mit und bei einer abgeholten
Datei auch die Zeile in `fibu_abholung`. Sonst hielten sie die Dokumentversion fest, deren Datei
schon gelöscht ist. Eine offene Bindung lässt die Umklassifizierung nicht zu und kann deshalb nie
betroffen sein.

Ein solcher Beleg gilt wie nach einem Verweis des Tax-CMS als steuerliche Unterlage
(`app.steuerliche_unterlage`, GWG-RETENTION-DESTRUCTION-001): Vernichtet wird erst, wenn auch die
Steuerfrist abgelaufen ist. Bis dahin steht er nicht in der Löschliste, sein Object-Lock wird
verlängert und nicht übersteuert, und das Anlagedatum eines gebundenen Dokuments ändert keine Rolle.
Ob das für fibu gelten soll und ob acht oder zehn Jahre, hat die Kanzlei noch zu entscheiden. Über
die Anwendung entsteht der Fall heute nicht: An fibu gebundene Dateien liegen in der Stufe GOBD, und
ein solches Dokument wird dort kein GwG-Beleg.

### Belege, Sperren in der Web-App und Downloads (Nachtrag 17. Dezember 2026, F6)

- **Belege an fibu.** `server/fibu/belege.ts` stellt je Version und Zweck einen Auftrag in die
  Queue `fibu-belege` (nur IDs, SHA-256 und feste Codes, kein Dateiname in Redis); ohne fibu
  passiert nichts. Der Worker-Job (`apps/worker/src/jobs/fibu-belege.ts`) prüft im SYSTEM-Kontext
  des Tenants: Dokument genau dieses Mandanten, nicht gelöscht, nicht in einem ausgeschlossenen
  Rahmen (GwG, Personal, private Mitarbeiterunterlagen), neueste Version, Scan sauber, SHA-256
  gleich dem Auftrag, höchstens 25 MiB, Urheber ein Kontakt dieses Mandanten bzw. eine Person
  dieses Tenants, Mandant zugelassen und nicht anonymisiert.
  Danach liest er die Bytes geprüft aus dem Speicher, bindet das Dokument (Prüfeintrag
  `fibu.beleg.einreichen`) und übergibt es als Systemakteur (`POST /v1/system/belege`). Eine
  endgültige Ablehnung gibt die Bindung frei (`NICHT_ANGENOMMEN`, Prüfeintrag
  `fibu.beleg.freigeben`); ein Protokollfehler lässt sie zur Klärung offen; Ausfälle wiederholt
  die Queue (acht Versuche mit wachsendem Abstand), nach dem letzten bleibt die Bindung offen und
  wird als Fehler protokolliert (weiter mit „Belege nachreichen“). Bestimmt fibu den Zweck am Inhalt anders, behält die Bindung den
  Zweck der Übergabe.
- **taxone-Eingang.** `server/fibu/taxone/eingang.ts` weist leere, zu große, zu viele und nicht
  lesbare Dateien vor jedem Scan ab (Grenzen des vendorten taxone-Kerns; zu einem erkannten
  Kontoauszug, den der Kern nicht übernimmt, mit dessen Grund, FP-A7-17; eine CSV-Datei, in der er
  keine Umsatzliste erkennt, als Liste mit unbekanntem Aufbau), legt jede übrige Datei
  über den Upload-Weg der Konsole als Dokument des Mandanten ab (Stufe GOBD, Klassifikation
  `GOBD_INVOICE`, im Portal sichtbar; wie im Quellstand `76ca3380`), bindet sie in derselben
  Transaktion an fibu (Zweck `TAXONE_EINGANG`). Die Route antwortet mit 202 „angekommen, Auswertung
  läuft“. Die Übergabe beauftragt der Worker, sobald er die Datei erneut geprüft hat
  (`DOC-UPLOAD-JOURNAL-001`, 30. Dezember 2026, ungeprüfter Entwurf); eine abgewiesene Datei
  übergibt er nicht. Die Mandantin liest dann, dass die Datei gesperrt ist und sie ein sauberes
  Exemplar hochladen soll.
- **Sperren in der Web-App.** `server/fibu/sperre.ts` erkennt eine offene Bindung nach der Sperre
  der Dokumentzeile: Löschen (auch in der Auswahl, je Eintrag), Umklassifizieren in einen
  ausgeschlossenen Rahmen oder mit neuer Version und neue Versionen (Route: 409 `locked_by_fibu`,
  auch als Rückfall auf den Datenbankfehler) werden mit festen Texten abgewiesen. Ein Re-Store
  ohne neue Version (gleiche Bytes) bleibt wie in der Datenbank erlaubt. Einen Mandantenwechsel
  bietet die Web-App nicht an; dort greift allein die Datenbank.
- **Downloads.** Belegdateien im Portal kommen zuerst aus fibu; nach bestätigter Abholung liefert
  die Dokumentauslieferung der Konsole das gebundene Dokument (`server/fibu/taxone/dateien.ts`).
  Eingangsdateien liefert die Konsole nur, wenn ihr Dokument genau den SHA-256 hat, den fibu nennt.
  Ist der Objektspeicher gestört, antworten Ansicht und Download mit 503 und festem Text, bei einer
  Abweichung von der gebundenen Fassung mit 502; die Ursache steht nur im Protokoll.
  Die Prüferansicht und die Seiten der Kanzlei (Belegtitel, Belege, Exporte) zeigen und liefern
  Dokumente nur zu Referenzen, die die Konsole selbst gebunden hat (gleicher Tenant, Mandant,
  Dokument und Version, nicht gelöscht). Für Ausgangsrechnungen nennt fibu eine eigene Dokument-ID und
  als Version die Abhol-ID; beide Ansichten lösen sie über die Bindung der Abholung auf
  (`dokumenteJeReferenz`, Prüferansicht seit dem 26. Dezember 2026). Für Prüfer muss die Bindung
  offen sein, schon für den Titel; das prüft seit dem 28. Dezember 2026 die Datenbank
  (`app.fibu_auditor_documents`, `FIBU-AKTEUR-001`). Lohnunterlagen liefert sie nie. Ob ein Beleg im Umfang der Freigabe liegt, fragt der Download weiter
  bei fibu mit dessen Dokument-ID; geliefert wird nur die gebundene, neueste Fassung mit dem SHA-256,
  den fibu nennt.
- **Nachrichten an das Portal-Postfach.** Die Abholung stellt sie weiter zurück
  (`NACHRICHT_NICHT_UNTERSTUETZT`) und prüft vorab Mandant und Thread; gehört der Thread nicht zum
  Mandanten der Nachricht, protokolliert sie das als Fehler und stellt nie zu.

### Eingangsweg am Dokument (Nachtrag 18. Dezember 2026, E3)

Ungeprüfter Entwurf (Prüfbericht `docs/reviews/2026-12-18-fibu-e3-befunde.md`, Befund K-T02 aus
`docs/reviews/2026-12-17-fibu-abschluss.md`, Freigabe E3.5). Migration
`20261218100000_document_origin` gibt jedem Dokument die Spalte `origin`: `STAFF_UPLOAD` (Upload der
Kanzlei: Dokumentablage, Anhänge des Wissens), `PORTAL_UPLOAD` (Upload im Portal, Formular-Upload,
taxone-Eingang, angenommene Anlage der Mandantenpost, Anlage im Tax-CMS-Portal), `FIBU_PICKUP`
(Abholung aus fibu), `PORTAL_ASSISTANCE` (seit 28. Dezember 2026: Ausgabe, die ein Kontakt im
Portal mit einem Belegassistenten ablegt, `CLIENT-ASSISTANCE-001`), sonst `OTHER` (erzeugte Dokumente wie Rechnungen und ältere Zeilen ohne
Vermerk). Die ID eines Dokuments vergibt in allen Wegen die Konsole; die Übernahme fremder Bestände
entfällt (Entscheidung Rey, 18.12.2026), deshalb gibt es weder einen Wert dafür noch eine Herkunft
der ID. Nach dem Anlegen weist der Trigger `document_origin_immutable` jede Änderung für jede
Rolle ab (`restrict_violation`, Regelname in DETAIL). Der Bestand wird nachgetragen, soweit er
sich belegen lässt: Abholungen über die Bindung (`ABHOLUNG`); alle übrigen älteren Dokumente
bleiben `OTHER`. Weitere Eingangswege aus dem Betrieb kommen als neuer Wert hinzu.

### Dokument eines Verweises im Portal (Nachtrag 28. Dezember 2026)

Ungeprüfter Entwurf. Legt ein Kontakt einen Verweis an, sperrt `guard_fibu_document_reference` das
Dokument über `app.portal_lock_document`, weil der Kontakt die Zeile nicht ändern und deshalb nicht
selbst sperren darf; ein gleichzeitiges Löschen wartet wie bisher. Die Prüfungen danach laufen
unverändert mit seinen eigenen Rechten. Für die Kanzlei ändert sich nichts.

Der Verweis eines Kontakts entsteht offen: Erledigt vermerkt ihn nur die Kanzlei oder der
Abgleich mit fibu (ungeprüfter Entwurf, 29. Dezember 2026).

## Bekannte Abweichungen und Grenzen

- Kennt fibu eine Ablageklasse, die der vendorte Vertrag der kanzleikonsole nicht kennt, scheitert
  der ganze Abruf (Schemaprüfung des Clients); Vertragsänderungen werden mit Dienst und Anbindung
  gemeinsam ausgerollt. Die Abweisung `KLASSE_UNBEKANNT` greift nur hinter dem Vertrag.
- Nachrichten von fibu an das Portal-Postfach haben keinen Zustellweg: Das Postfach kennt nur
  Kontakte und Kanzleipersonen als Autor, Threads beginnt nur ein Kontakt, und ein Systemakteur
  darf keine Nachricht schreiben. Die Zustellung braucht eine Entscheidung zum Postfach-Modell
  (Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`); fibu erzeugt derzeit keine solchen
  Nachrichten.
- Nur der taxone-Eingang im Portal stellt bisher Aufträge ein; der Zweck `FIBU_BELEG` ist im
  Auftrag vorgesehen, hat in der Web-App aber noch keinen Aufrufer.
- Eine Bindung, deren Übergabe an einer Ablehnung scheitert, ohne dass sie freigegeben wird
  (Protokollfehler, Ablehnung eines schon angenommenen Belegs), bleibt nach sieben Versuchen offen
  und das Dokument gesperrt. Die Kanzlei kann die Übergabe erneut anfordern; die Sperre selbst hebt
  die Oberfläche nicht auf.
- Ältere Bindungen, deren Ersteller weder Kontakt des Mandanten noch Person des Tenants ist, haben
  keinen Urheber und lassen sich nicht nachreichen (Grund `URHEBER_UNBEKANNT`).
- Der Belegfluss Upload → Worker → fibu läuft im Job `e2e-paranoid` nicht, weil dort kein
  Worker der Konsole läuft; belegt ist er durch Worker-Tests und die Bedienprobe F6.

## Fachliche Prüffragen

- Fristen und Dokumentarten je Ablageklasse, insbesondere für Exporte, Prüfdossiers und
  Shop-Objekte, sind durch einen Berufsträger zu bestätigen.
- Ist die Ablage jeder Datei aus dem taxone-Eingang (auch Fotos und Kontoauszüge) als
  Buchungsbeleg mit acht Jahren Frist richtig, auch wenn fibu sie nicht annimmt?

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

Seit dem 22. Dezember 2026 (FP-A9-10): `fibu-belege-db.test.ts` prüft gegen PostgreSQL und den
nachgebildeten Dienst das Nachreichen nach langem Ausfall, Ablehnungen (sichtbar, begrenzt
wiederholt, auf Anforderung gesendet, nach Behebung der Ursache angenommen), Hindernisse vor der
Bindung, die Wiederherstellung einer älteren Sicherung mit danach eingereichten Belegen, mit
Lücken mitten im Bestand, mit unterbrochenem Lauf und mit ruhendem Mandanten, eine abweichende
Prüfsumme, den Ausfall beim Abgleich, fehlende Dateien und den Ausfall des Speichers, dauerhaft
unlesbare Dateien und Belege oder Mandanten, an denen fibu immer scheitert, sowie zwei gleichzeitige
Übergaben, über die fibu verschieden entscheidet; `fibu-belege-nachreichen.test.ts` die Verdrahtung
und das Wiedereinreihen; `fibu-document-reference.test.ts` Urheber, Stand der Übergabe und Vermerke
an der Bindung; `uebergabe-db.test.ts` gegen PostgreSQL, welche Belege die Kanzlei sieht, die beiden
Auswege und die Bindung beim Upload als Mandantenkontakt; `actions.test.ts` Zugriff und Recht, den
sofortigen Auftrag nach „Erneut übergeben“ und die Aktion ohne Redis,
`arbeitsliste.test.tsx` die Anzeige und `eingang.test.ts` die Bindung mit der Ablage.

Seit dem 26. Dezember 2026 (FP-A9-10): `fibu-belege-db.test.ts` prüft „Erledigt“ vor einer Wiederholung
der Queue, während eines Laufs, zwischen Prüfung und Bindung und während des Sendens,
`uebergabe-db.test.ts` den Tag der Einreichung und die Reihenfolge nach einer Wiederholung.

Seit dem 23. Dezember 2026 (FP-A7-16): `fibu-belege-db.test.ts` prüft beide Gründe zum Bankkonto bis
zur Annahme derselben Version, den schon übernommenen Auszug (samt der Fälle, in denen der Eintrag
bleibt) und eine Anforderung während eines laufenden Versuchs, `uebergabe-db.test.ts` ihre Texte für die Kanzlei und, als
Mandantenkontakt, die Auswahl für die Mandantin, `arbeitsliste.test.tsx` den Weg zu den Bankkonten
und `seiten.test.tsx` die Hinweise auf beiden Portalseiten, auch zum fehlenden Bankkonto;
`eingang.test.ts` und `eingang-route.test.ts` dasselbe in der Antwort auf das Hochladen,
`portal-settings.test.tsx` und `seiten-einstellungen.test.tsx` die Bankkonten. Zu FP-A7-17 prüfen dieselben Tests
Abweisung und Hinweis von der Antwort des Dienstes bis zu beiden Anzeigen und dem Vermerk
„erledigt“, `fibu-document-reference.test.ts` die Regeln der Datenbank dazu und `eingang.test.ts` die
Abweisung mit Grund vor der Ablage.

Seit F6: `fibu-belege-db.test.ts` prüft den Job gegen PostgreSQL und einen nachgebildeten Dienst
(Übergabe als Systemakteur mit vorheriger Bindung, Idempotenz und gleichzeitige Aufträge, Ausfall
mit Wiederholung, letzter Versuch mit offener Bindung, endgültige Ablehnungen mit Freigabe,
abweichende Referenz, abweichender Zweck, lokale Prüfungen ohne Anfrage, neue Version zwischen
Prüfung und Bindung, Gate, keine Titel und IDs im Log); `fibu-belege-einreichen.test.ts` die
Abbildung auf die Wiederholung der Queue, `belege.test.ts` und `job-queues.test.ts` Auftrag und
Queue ohne Dateinamen. `bulk-actions-db.test.ts` prüft gegen PostgreSQL Lösch- und
Umklassifizierungssperre je Eintrag mit Gegenprobe nach Freigabe, `bulk-actions.test.ts`,
`retag-race.test.ts` und `route-poa-lock.test.ts` die Vorprüfungen, den erlaubten Re-Store ohne
neue Version und die 409 der Versions-Route (auch als Rückfall auf den Datenbankfehler).
`eingang.test.ts` und `eingang-route.test.ts` prüfen den taxone-Eingang (Grenzen vor dem Scan,
Ablage vor dem Auftrag, 202), `dateien-routen.test.ts`, `datei.test.ts` (Prüferansicht),
`buchungen-belegtitel.test.ts` und `seiten-dokumente-freigaben.test.tsx` Downloads und Titel nur
über die Bindung. Ausgangsrechnungen stellt fibu selbst aus und nennt für sie eine eigene
Dokument-ID; die Konsole findet Titel und Datei über die Abhol-ID, die fibu als Version nennt
(Nachtrag A5, 23. Dezember 2026). Für die Prüferansicht prüft das `datei-db.test.ts` gegen PostgreSQL mit
einem Prüferkonto, samt 404 für Belege außerhalb der Freigabe, eines fremden Mandanten oder Tenants,
nach gelöster Bindung und für eine überholte Fassung (26. Dezember 2026). Titel und Mandantenname prüft
`ansicht-db.test.tsx`. Den Ursprungsbeleg eines Anlageguts nennt fibu nur mit der
Dokument-ID; Titel und Link gibt es auch dann nur für ein Dokument, das für diesen Mandanten gebunden
und nicht gelöscht ist (`anlagen-belegvorrat.test.ts`, Nachtrag C2). `fibu-abholung-db.test.ts` prüft zusätzlich die Vorprüfung von Nachrichten
(Thread eines anderen Mandanten), `rueckfragen-db.test.ts` Fragen der Mandantin und Antworten der
Kanzlei gegen die Datenbank. `27-fibu-taxone.spec.ts` lädt im Browser einen Beleg hoch
(Annahme 202) und einen Kontoauszug, bevor das passende Bankkonto steht: Portal und Arbeitsliste
nennen den Grund, die Kanzlei berichtigt das Konto und übergibt erneut, fibu nimmt an (FP-A7-16).
