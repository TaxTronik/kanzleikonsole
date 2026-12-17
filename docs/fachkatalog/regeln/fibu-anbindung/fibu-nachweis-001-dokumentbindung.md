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
  - apps/worker/src/fibu/uebernahme/ablegen.ts
  - apps/worker/src/fibu/uebernahme/paket.ts
  - apps/worker/src/fibu/uebernahme/cli.ts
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
  - apps/worker/src/jobs/fibu-belege.ts
  - apps/worker/src/jobs/fibu-belege-einreichen.ts
  - 'apps/web/src/app/staff/(protected)/documents/actions.ts'
  - apps/web/src/server/documents/retag.ts
  - 'apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts'
  - apps/web/src/server/fibu/taxone/eingang.ts
  - apps/web/src/server/fibu/taxone/dateien.ts
  - apps/web/src/app/staff/pruefer/_lib/datei.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/belege/dokumente.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/belegtitel.ts'
test_refs:
  - packages/db/src/__tests__/fibu-document-reference.test.ts
  - apps/worker/src/jobs/__tests__/fibu-abholung-db.test.ts
  - apps/worker/src/fibu/uebernahme/__tests__/uebernahme-db.test.ts
  - apps/worker/src/__tests__/fibu-ablageklasse.test.ts
  - apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts
  - apps/worker/src/__tests__/module-gate-fibu.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - packages/db/src/__tests__/storage-intent-journal.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/worker/src/__tests__/fibu-abholung-grenze.test.ts
  - apps/web/src/server/fibu/__tests__/belege.test.ts
  - apps/worker/src/jobs/__tests__/fibu-belege-db.test.ts
  - apps/worker/src/jobs/__tests__/fibu-belege-einreichen.test.ts
  - packages/config/src/__tests__/job-queues.test.ts
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts'
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts'
  - 'apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts'
  - 'apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts'
  - apps/web/src/server/fibu/taxone/__tests__/eingang.test.ts
  - apps/web/src/app/api/portal/taxone/__tests__/eingang-route.test.ts
  - apps/web/src/app/api/portal/taxone/__tests__/dateien-routen.test.ts
  - apps/web/src/app/staff/pruefer/__tests__/datei.test.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/buchungen-belegtitel.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/seiten-dokumente-freigaben.test.tsx'
  - apps/e2e/tests/27-fibu-taxone.spec.ts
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

| Wenn                                                                   | Dann                                                                                     | Begründung                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Ablageklasse bekannt, Datei sauber, Prüfsumme und Größe stimmen        | Ablage wie ein Upload (GOBD, Frist der Klasse, Object-Lock), Bindung, Bestätigung        | Archiv der kanzleikonsole bleibt die eine Ablage für Dateien |
| Ablageklasse fehlt (Vertragsverletzung)                                | Abruf scheitert, nichts herunterladen, nichts bestätigen                                 | Der Vertrag macht die Klasse zur Pflicht                     |
| Ablageklasse unbekannt                                                 | Endgültig abweisen ohne Download, an fibu melden (`KLASSE_UNBEKANNT`)                    | Keine geratene Frist; keine Zuordnung über die Dateiendung   |
| Virenfund, Prüfsummen- oder Größenabweichung, Datei über 25 MiB        | Endgültig abweisen, an fibu melden (`SCHADSOFTWARE`, `HASH_ABWEICHUNG`, `ZU_GROSS`)      | Unsichere oder veränderte Dateien kommen nicht ins Archiv    |
| Meldung der Abweisung scheitert                                        | Abweisung bleibt, der nächste Lauf meldet erneut, solange fibu die Datei listet          | fibu erfährt jede endgültige Abweisung                       |
| Absturz zwischen Ablage und Bestätigung                                | Nächster Lauf bestätigt nur noch, kein zweites Dokument                                  | Idempotenz über die Abhol-ID                                 |
| fibu meldet den Vorgang als abgeschlossen oder unbekannt               | Bindung mit festem Grund freigeben, Dokument bleibt                                      | Keine stille Löschung archivierter Dateien                   |
| Löschen, neue Version, Umklassifizieren oder Mandantenwechsel gebunden | Datenbank weist für jede Rolle ab (`FIBU_DOCUMENT_LOCKED`)                               | Gebundene Dokumente sind Bestandteil der Buchführung in fibu |
| Dieselben Schritte in der Web-App (F6)                                 | Vorab feste Meldung je Dokument; Versions-Route 409 `locked_by_fibu`                     | Verständliche Ablehnung statt Datenbankfehler                |
| Beleg soll an fibu (F6)                                                | Prüfen (Version, Scan, SHA-256, Größe, Mandant), binden, dann als Systemakteur übergeben | Die Sperre gilt, bevor fibu auf das Dokument verweist        |
| fibu lehnt den Beleg endgültig ab (400, 403, 404, 409)                 | Bindung freigeben (`NICHT_ANGENOMMEN`), Prüfeintrag                                      | Kein Verweis, also keine Sperre                              |
| Ausfall bei der Übergabe                                               | Wiederholen; nach dem letzten Versuch bleibt die Bindung offen                           | Lieber gesperrt als ungesperrt referenziert                  |
| Datei der Mandantin im taxone-Eingang (F6)                             | Erst als Buchungsbeleg ablegen (GOBD, im Portal sichtbar), dann Übergabe beauftragen     | Archiv der Konsole bleibt die eine Ablage                    |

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

### Übernahme der Bestände aus fibu (F7, 17. Dezember 2026)

Für die Übernahme der GbR aus dem alten fibu und der taxone-Mandantin (fibu `@fibu/migration`,
Regel FIBU-MIGRATION-001 im fibu-Repository) legt eine Operator-Funktion des Workers
(`apps/worker/src/fibu/uebernahme`, Befehl `cli.ts`) die Dateien eines Übernahmepakets ab. fibu
schreibt das Paket (`liste.json`, `dateien/<sha256>`); der Operator trägt es zur Konsole, fibu
verbindet sich nie zur Konsole.

| Wenn                                                            | Dann                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vor dem ersten Schreiben                                        | Nur gültige UUIDs (sonst Abweisung der Liste, kein Umformen); alle IDs gegen den Bestand aller Tenants prüfen (Owner mit BYPASSRLS); nur gleiche ID mit gleichem SHA-256 beim selben Mandanten ist „schon da“, jeder andere Treffer bricht ohne Quittung ab |
| Eine Datei der Liste ist neu                                    | Derselbe Upload-Weg wie oben (Scan, Stufe GOBD, Frist der Klasse, nie kürzer als die Mindestfrist der Liste); Dokument und Version unter den IDs der Liste                                                                                                  |
| Ein Dokument hat mehrere Versionen                              | Versionen in der Reihenfolge der Liste; die Bindung (Bezug BELEG, Zweck der Liste) an die letzte Version, als von fibu angenommen                                                                                                                           |
| fibu hatte den Beleg entfernt                                   | Ablegen und ausblenden (Person und Grund), ohne Bindung                                                                                                                                                                                                     |
| Eingang der taxone-Mandantin                                    | Im Portal freigegeben wie ein eigener Upload, Zweck TAXONE_EINGANG                                                                                                                                                                                          |
| Virenfund, Scanfehler, zu groß, fehlende oder abweichende Datei | Nicht abgelegt; Grund mit Version, Dokument und SHA-256 in der Quittung (SCHADSOFTWARE, SCAN_FEHLER, ZU_GROSS, DATEI_FEHLT, HASH_ABWEICHUNG)                                                                                                                |
| Version besteht schon gleich (gleiche ID, gleicher SHA-256)     | Nichts wird angelegt; die Quittung nennt sie wieder                                                                                                                                                                                                         |
| Abbruch aus einem anderen Grund (Speicher, Datenbank)           | Teilquittung über das bis dahin Erledigte, dann Abbruch                                                                                                                                                                                                     |
| Paket in einem Git-Arbeitsbaum                                  | Verweigert                                                                                                                                                                                                                                                  |
| Paket aus einem Probelauf von fibu oder `--probelauf`           | Nur lesen, prüfen und scannen, nichts schreiben, keine Quittung                                                                                                                                                                                             |

Die Quittung (`quittung.json`) trägt fibu ein, nur bei vollständiger Übereinstimmung mit der
Liste; abgewiesene Einträge bleiben in fibu offen und kommen mit dem nächsten Paket wieder.
Prüfeintrag je Dokument: `fibu.uebernahme.ablegen` mit der ausführenden Person. Die Ablage löst
keine Benachrichtigung der Mandantin aus. Ein Lauf auf einer Kopie echter Daten nur mit
ausdrücklicher Freigabe.

Die Regeln oben setzen die Bedingungen 1 bis 5 und 7 der Koordination vom 17. Dezember 2026 und
ihre Entscheidung A um (Entscheidungen der Koordination, Reys Bestätigung steht aus): Die Belege
der GbR behalten die UUIDs des alten fibu, alle übrigen Dateien tragen UUIDv5 je Quelle und
Bestand. Der Prüfeintrag je Dokument nennt `quelle`, `idHerkunft` (`QUELLSYSTEM` oder `UUIDV5`)
und den Namensraum; ein Feld am Dokument selbst gibt es dafür nicht (Bericht F7 im
fibu-Repository).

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
  wird als Fehler protokolliert. Bestimmt fibu den Zweck am Inhalt anders, behält die Bindung den
  Zweck der Übergabe.
- **taxone-Eingang.** `server/fibu/taxone/eingang.ts` weist leere, zu große, zu viele und nicht
  lesbare Dateien vor jedem Scan ab (Grenzen des vendorten taxone-Kerns), legt jede übrige Datei
  über den Upload-Weg der Konsole als Dokument des Mandanten ab (Stufe GOBD, Klassifikation
  `GOBD_INVOICE`, im Portal sichtbar; wie im Quellstand `76ca3380`) und beauftragt danach die
  Übergabe (Zweck `TAXONE_EINGANG`). Die Route antwortet mit 202 „angekommen, Auswertung läuft“.
- **Sperren in der Web-App.** `server/fibu/sperre.ts` erkennt eine offene Bindung nach der Sperre
  der Dokumentzeile: Löschen (auch in der Auswahl, je Eintrag), Umklassifizieren in einen
  ausgeschlossenen Rahmen oder mit neuer Version und neue Versionen (Route: 409 `locked_by_fibu`,
  auch als Rückfall auf den Datenbankfehler) werden mit festen Texten abgewiesen. Ein Re-Store
  ohne neue Version (gleiche Bytes) bleibt wie in der Datenbank erlaubt. Einen Mandantenwechsel
  bietet die Web-App nicht an; dort greift allein die Datenbank.
- **Downloads.** Belegdateien im Portal kommen zuerst aus fibu; nach bestätigter Abholung liefert
  die Dokumentauslieferung der Konsole das gebundene Dokument (`server/fibu/taxone/dateien.ts`).
  Eingangsdateien liefert die Konsole nur, wenn ihr Dokument genau den SHA-256 hat, den fibu nennt.
  Die Prüferansicht und die Seiten der Kanzlei (Belegtitel, Belege, Exporte) zeigen und liefern
  Dokumente nur zu Referenzen, die die Konsole selbst gebunden hat (gleicher Tenant, Mandant,
  Dokument und Version, nicht gelöscht).
- **Nachrichten an das Portal-Postfach.** Die Abholung stellt sie weiter zurück
  (`NACHRICHT_NICHT_UNTERSTUETZT`) und prüft vorab Mandant und Thread; gehört der Thread nicht zum
  Mandanten der Nachricht, protokolliert sie das als Fehler und stellt nie zu.

## Bekannte Abweichungen und Grenzen

- Kennt fibu eine Ablageklasse, die der vendorte Vertrag der kanzleikonsole nicht kennt, scheitert
  der ganze Abruf (Schemaprüfung des Clients); Vertragsänderungen werden mit Dienst und Anbindung
  gemeinsam ausgerollt. Die Abweisung `KLASSE_UNBEKANNT` greift nur hinter dem Vertrag.
- Übernahme (F7): Dokument und Versionen legt die Operator-Funktion über den gemeinsamen Weg an
  (`createDocumentWithVersion` mit vorgegebenen IDs, Folgeversionen über `createDocumentVersion`,
  eine Quelle für die Felder in `packages/db/src/journaled-upload.ts`). Die Formate von Liste und
  Quittung kommen nur aus dem vendorten Vertrag (`@taxtronik/fibu-contract/uebernahme` aus
  fibu@8e6d075): `paket.ts` liest die Liste und schreibt die Quittung mit denselben zod-Schemas,
  mit denen fibu sie schreibt bzw. liest; eigene Formprüfungen der Konsole gibt es nicht mehr. Der
  Guard des Systemakteurs (`fibu-systemakteur-guard.test.ts`) lässt diesen Einstieg im Worker zu,
  weil er nur Schemas ohne Client und Endpunkte enthält; jeder andere Import des Vertrags bleibt auf
  die bekannten Stellen beschränkt. Nachrichten (taxone-Fragen) aus dem Paket legt die Konsole noch nicht im Postfach ab. Die
  Aktion `fibu.uebernahme.ablegen` trägt seit F6 die Bezeichnung „Dokument aus der Übernahme von
  fibu abgelegt“ (`apps/web/src/server/audit/labels.ts`, geprüft in
  `audit-label-coverage.test.ts`).
- Nachrichten von fibu an das Portal-Postfach haben keinen Zustellweg: Das Postfach kennt nur
  Kontakte und Kanzleipersonen als Autor, Threads beginnt nur ein Kontakt, und ein Systemakteur
  darf keine Nachricht schreiben. Die Zustellung braucht eine Entscheidung zum Postfach-Modell
  (Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`); fibu erzeugt derzeit keine solchen
  Nachrichten.
- Nur der taxone-Eingang im Portal stellt bisher Aufträge ein; der Zweck `FIBU_BELEG` ist im
  Auftrag vorgesehen, hat in der Web-App aber noch keinen Aufrufer. Scheitert das Einstellen des
  Auftrags, bleibt die Datei abgelegt und wird der Mandantin als nicht übergeben gemeldet; eine
  spätere Nachführung gibt es nicht.
- Bleibt eine Bindung nach dem letzten Versuch offen, ist das Dokument gesperrt, ohne dass fibu
  den Beleg kennt; die Klärung ist Handarbeit.
- Der Belegfluss Upload → Worker → fibu läuft im Job `e2e-paranoid` nicht, weil dort kein
  Worker der Konsole läuft; belegt ist er durch Worker-Tests und die Bedienprobe F6.

## Fachliche Prüffragen

- Fristen und Dokumentarten je Ablageklasse, insbesondere für Exporte, Prüfdossiers und
  Shop-Objekte, sind durch einen Berufsträger zu bestätigen.
- Übernahme (F7): Genügt es, dass die Bindung übernommener Belege als von fibu angenommen gilt,
  weil die Liste fibus eigene Aufstellung ist? Dürfen in fibu entfernte Belege ausgeblendet ohne
  Bindung abgelegt werden?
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
`uebernahme-db.test.ts` prüft die Ablage eines Übernahmepakets gegen PostgreSQL (Probelauf ohne
Schreiben, Dokumente und Versionen unter den IDs der Liste, Bindung an die letzte Version,
Ausblenden entfernter Belege, Eingang im Portal ohne Benachrichtigung, Herkunft der IDs im
Prüfeintrag, Virenfund, fehlende und abweichende Datei mit vollständigen Einträgen in der
Quittung, Wiederholung, Abbruch vor dem Schreiben bei anders belegten IDs auch in einem anderen
Tenant, Abweisung ungültiger UUIDs, Teilquittung nach einem Ausfall des Speichers, Paket aus einem
Probelauf, Paket in einem Git-Arbeitsbaum).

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
über die Bindung. `fibu-abholung-db.test.ts` prüft zusätzlich die Vorprüfung von Nachrichten
(Thread eines anderen Mandanten). `27-fibu-taxone.spec.ts` lädt im Browser einen Beleg hoch
(Annahme 202).
