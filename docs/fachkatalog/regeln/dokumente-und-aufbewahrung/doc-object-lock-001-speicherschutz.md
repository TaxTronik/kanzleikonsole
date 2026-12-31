---
id: DOC-OBJECT-LOCK-001
title: Geschützte Dokumentbytes mit passendem Object Lock speichern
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
    GOBD-Uploads erhalten COMPLIANCE-, GwG-Uploads GOVERNANCE-Lock; Bucket,
    Tenant-Präfix, Hash, Größe, Retention und Objektversion werden gegen die
    vorbereitete Absicht geprüft. Die Funktion ist ein technischer Schutz und
    keine GoBD-Konformitäts- oder Löschbescheinigung.
sources:
  - kind: product_documentation
    citation: Technische Modulbeschreibung Dokumentenarchiv
    path: docs/development/module/dokumentenarchiv.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 146 Abs. 4 AO
    url: https://www.gesetze-im-internet.de/ao_1977/__146.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_guidance
    citation: GoBD in amtlicher AO-Handbuchfassung 2025, insbesondere Rn. 58 bis 60 und 107 bis 113
    url: https://stberh.bundesfinanzministerium.de/ao/2025/Anhaenge/BMF-Schreiben-und-gleichlautende-Laendererlasse/Anhang-33/inhalt.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - scripts/release/smoke-release-images.sh
  - scripts/release/check-release-gates.mjs
  - packages/storage/scripts/s3-zugaenge.ts
  - packages/config/src/retention-calendar.ts
  - packages/storage/src/service.ts
  - packages/storage/src/object-lock-policy.ts
  - apps/web/src/server/documents/upload-helpers.ts
  - packages/db/src/journaled-upload.ts
  - packages/storage/src/object-lock-extension.ts
  - apps/web/src/server/documents/retag.ts
  - packages/storage/src/client.ts
  - packages/storage/src/errors.ts
  - packages/storage/src/deploy-readiness.ts
  - packages/storage/src/tiers.ts
  - apps/worker/src/jobs/upload-abschluss.ts
  - apps/worker/src/jobs/interne-ablage-umzug.ts
  - apps/worker/src/interne-ablage-zurueck.ts
  - apps/worker/src/scheduler.ts
  - scripts/ops/rollback.sh
  - packages/db/prisma/migrations/20261231340000_uploads_prueft_der_worker/migration.sql
  - scripts/ops/werkzeug.sh
test_refs:
  - packages/storage/src/__tests__/angriff-portal-buckets.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
  - apps/worker/src/jobs/__tests__/interne-ablage-umzug-db.test.ts
  - apps/worker/src/__tests__/scheduler.test.ts
  - apps/worker/src/__tests__/queue-bestand.redis.test.ts
  - scripts/release/tests/check-release-gates.test.mjs
  - scripts/tests/s3-zugaenge-compose.test.mjs
  - apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts
  - packages/storage/src/__tests__/retention.test.ts
  - packages/storage/src/__tests__/object-lock-policy.test.ts
  - packages/storage/src/__tests__/object-version.test.ts
  - packages/storage/src/__tests__/s3-xml-compat.test.ts
  - apps/web/src/server/documents/__tests__/upload-helpers.test.ts
  - packages/db/src/__tests__/journaled-upload-core.test.ts
  - apps/web/src/server/documents/__tests__/retag-db.test.ts
  - packages/storage/src/__tests__/deploy-readiness.test.ts
  - packages/storage/src/__tests__/lazy-config.test.ts
  - packages/storage/src/__tests__/portal-buckets.test.ts
  - packages/storage/src/__tests__/tiers.test.ts
  - scripts/tests/seaweedfs-rueckweg.test.mjs
feature_refs:
  - docs/development/module/dokumentenarchiv.md
  - docs/compliance/gobd.md
related_rules:
  - DOC-RETENTION-CLASS-001
  - DOC-UPLOAD-JOURNAL-001
  - DOC-VERSION-IMMUTABILITY-001
tags:
  - object-lock
  - speicher
  - unveraenderlichkeit
---

# DOC-OBJECT-LOCK-001 — Geschützte Dokumentbytes mit passendem Object Lock speichern

## Kurzfassung

TaxTronik schreibt GOBD-geschützte Bytes im S3-Object-Lock-Modus
`COMPLIANCE` und GwG-Bytes im Modus `GOVERNANCE`. Vorbereitete Uploads binden
Tenant, Bucket, Schlüssel, Hash, Größe und Retention; ein geschützter Commit
gilt nur mit nachweisbarer Objektversions-ID als erfolgreich. Das belegt einen
technischen Lösch-/Überschreibschutz, nicht die Ordnungsmäßigkeit des gesamten
Verfahrens.

## Wann gilt die Regel?

Die Regel gilt für Uploads mit Schutzstufe `GOBD` oder `GWG` in den dafür
konfigurierten versionierten Buckets. `NONE` erhält keinen Object Lock. Der
tatsächliche Schutz setzt voraus, dass der eingesetzte Object Store die
konfigurierte Versionierung und Lock-Semantik korrekt durchsetzt.

## Benötigte Angaben

- Tenant und Schutzstufe
- Ziel-Bucket und tenantgebundener Objektschlüssel
- SHA-256 und Bytegröße der geprüften Datei
- Retain-Until-Stichtag
- erwarteter Lock-Modus
- nach dem Commit nachweisbare Objektversions-ID
- betriebsseitig verifizierte Bucket-Konfiguration

## Entscheidungslogik

| Wenn                                                     | Dann                                                                          | Begründung                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Schutzstufe ist `GOBD`                                   | `COMPLIANCE` bis Retain-Until setzen                                          | Produktpolicy für nicht aufhebbaren technischen Schutz        |
| Schutzstufe ist `GWG`                                    | `GOVERNANCE` bis Retain-Until setzen                                          | kontrollierte spätere Pflichtvernichtung soll möglich bleiben |
| Schutzstufe ist `NONE`                                   | ohne Object Lock speichern                                                    | ungeschützte Produktklasse                                    |
| Bucket oder Tenant-Präfix weicht von der Vorbereitung ab | Commit fail-closed ablehnen                                                   | keine umgebogene Speicherabsicht                              |
| Bytes oder Größe weichen ab                              | vor dem Write ablehnen                                                        | Hashbindung der geprüften Absicht                             |
| geschützter Commit liefert keine ermittelbare Version-ID | Commit als Fehler behandeln                                                   | konkrete Objektversion muss nachweisbar sein                  |
| verlorene PUT-Antwort ist möglich                        | festen Schlüssel inventarisieren und exakt eine identische Version übernehmen | kein blindes zweites Schreiben                                |

## Ausnahmen und Grenzfälle

Ein korrekt gesetzter Lock schützt falsche Klassifikation oder falschen
Fristanker ebenfalls und kann dadurch eine unzulässige Überaufbewahrung
festschreiben. `GOVERNANCE` hängt für eine vorzeitige kontrollierte Löschung an
besonderen Berechtigungen; sie haben nur die Zugänge der Kanzlei, des Workers und des
Betriebs. Emulatoren und S3-kompatible Produkte können von
der erwarteten Semantik abweichen; die Deployment-Prüfung muss den konkreten
Speicher testen. Backups und Replikate besitzen eigene Schutzanforderungen.

## Beispiele

### Normalfall

Ein GoBD-Rechnungsupload wird mit festem Tenant-Key, SHA-256 und
Achtjahresstichtag vorbereitet. Der Store bestätigt eine konkrete Version im
COMPLIANCE-Modus; genau diese Identität wird in der Dokumentversion gespeichert.

### Grenzfall

Die PUT-Antwort geht verloren. TaxTronik listet den festen Intent-Key. Nur wenn
genau eine Version mit identischen Bytes existiert, wird sie übernommen;
mehrere Versionen oder ein Delete Marker führen zum harten Fehler.

## Umsetzung in TaxTronik

Bei neuen GoBD- und GwG-Objekten bestimmt das deutsche Kalenderjahr des
Ankers den technischen Stichtag. Bestehende COMPLIANCE-Locks und ihre
Versionskennungen bleiben im Object Store gespeichert. Ein damals nach
UTC-Jahr berechneter Lock kann im Zeitraum zwischen Berliner und
UTC-Jahreswechsel um ein Jahr zu kurz sein. Die Korrektur neuer Uploads
verlängert bestehende S3-Versionen nicht. Die Anwendung entfernt gebundene
GoBD-Objektversionen weder beim Ausblenden noch bei Höherstufung. Der
Orphan-Worker kontrolliert den dauerhaften Bezug vor dem physischen Löschen.
Die konkrete Bestandsprüfung ist im Dokumentenarchiv-Modul beschrieben.

Ungeprüfter Entwurf (22. Dezember 2026): Eine Höherstufung legt jede
ungeschützte Version des Dokuments mit Lock neu ab. Bei einer längeren
GoBD-Frist verlängert sie zusätzlich den Lock der bestehenden geschützten
Versionen (`extendObjectLockRetention`: exakte Version, nur verlängern, danach
nachlesen); ohne bestätigte Verlängerung bleibt die Umklassifizierung aus.

`service.ts` bereitet den Commit vor, prüft Bytes und Speicherziel erneut,
setzt den stufenabhängigen Lock und löst die konkrete Version-ID auf.
`object-lock-policy.ts` bewertet die tatsächlich gemeldete Bucket-
Grundkonfiguration gegen Modus und Laufzeit. `createDocumentWithVersion`
(`packages/db/src/journaled-upload.ts`, gemeinsam für die Uploads der Web-App
über `upload-helpers.ts` und die fibu-Abholung im Worker) persistiert
Retention und Objektidentität ohne abweichende Neuberechnung. Optional
vorgegebene IDs von Dokument und Version und Folgeversionen
(`createDocumentVersion`) nutzen dieselben Felder der Version; die Frist
bleibt die des Dokuments.

Ungeprüfter Entwurf (28. und 29. Dezember 2026): Kanzlei, Mandantenportal, Worker, Bucket-Einrichtung und
Betrieb haben getrennte S3-Zugänge. Nur die Einrichtung darf Buckets und ihre
Sperrvorgaben ändern. Kein dauerhaft laufender Dienst kann damit den Schutz neuer
Dokumente abschalten.

Ungeprüfter Entwurf (30. Dezember 2026):

- Das Portal liest einzelne Dateien in `gobd`, `gwg` und `general`, deren Schlüssel es kennt, und
  schreibt nur in den Bucket `eingang`. Es listet nichts auf, löscht nichts und setzt oder hebt
  keine Sperre. Bis dahin konnte ein übernommener Portalprozess fremde Dateien auf Jahrzehnte
  sperren, denn eine Sperre unter `COMPLIANCE` hebt niemand auf.
- Alles, was das Portal im Eingang ablegen kann, findet und entfernt der Worker auch: Schlüssel mit
  Steuerzeichen räumt er unter ihrem genauen Namen, und wofür der Objektspeicher keine Liste
  führt, weist der Eingang ab.
- Den Lock eines Uploads aus dem Portal setzt der Worker, wenn er die geprüfte Datei an ihren Ort
  legt (`DOC-UPLOAD-JOURNAL-001`).
- Interne Dokumente der Kanzlei (`STAFF_PRIVATE`, `PERSONNEL`) und Auskunftspakete liegen in
  `staff-private`, das dem Portal verschlossen ist. Vorhandene Dateien zieht der Worker um; SHA-256
  und Größe werden dabei geprüft. Eine gleichzeitige Umklassifizierung wartet auf ihn oder er auf
  sie. Eine fehlende oder veränderte Datei hält die übrigen nicht auf; `./taxtronik doctor` zählt,
  was noch in `general` steht. Nach einer Rücksicherung auf einen Stand vor dem Umzug bleiben die
  Dateien erreichbar: Der Worker stellt den Eintrag auf die Datei in `staff-private` um, und der
  Wechsel auf eine Version ohne diesen Bucket legt sie vorher geprüft nach `general` zurück.
- Was eine ältere Version nach dem Rückweg löscht, ist auch gelöscht: Die Kopien in
  `staff-private` sind zum Löschen vorgemerkt, und die Versionierung von `general` ist ausgesetzt,
  denn diese Versionen löschen ohne Angabe der Fassung (ungeprüfter Entwurf, 30. Dezember 2026).
  Die Bereitschaftsprüfung verlangt das Aussetzen nur am Ende dieses Rückwegs und nur in `general`;
  sonst ist ein Bucket ohne laufende Versionierung ein Fehler. Scheitert der Rückweg, wird sie
  wieder eingeschaltet, ebenso beim nächsten Update. Endete das Update, bevor es den Objektspeicher
  neu erzeugte, ist nichts umgezogen: Der Rückweg lässt ihn, wie er ist.
- Auch `general`, `staff-private` und `eingang` sind versioniert: Ein Überschreiben legt eine neue
  Fassung an und zerstört nichts. Gelesen wird die in der Datenbank gebundene Fassung.

## Bekannte Abweichungen und Grenzen

Keine bekannte technische Abweichung innerhalb der beschriebenen
Commit-Invarianten. Die Aussage gilt nur, wenn der konkrete Object Store die
S3-Semantik tatsächlich durchsetzt und dies im Betrieb verifiziert wurde.
Nicht belegt sind fachlich richtige Klassifikation, richtiger Fristbeginn,
vollständige GoBD-Konformität, Schutz von Offsite-Kopien und eine erfolgreiche
GwG-Frühvernichtung mit Governance-Bypass.

## Fachliche Prüffragen

- Welche reale Storage-Konfiguration und welche Drill-Nachweise sind Freigabevoraussetzung?
- Ist die Trennung COMPLIANCE/GOVERNANCE für alle Dokumentarten geeignet?
- Wie werden Fehlklassifikation und zu lange irreversible Locks behandelt?
- Welche Schutz- und Löschregeln gelten für Replikate und Backups?

## Technische Nachweise

Der Release-Smoke führt die reguläre Bucket-Initialisierung vor dem Start
von Web und Worker aus. Ein Regressionstest prüft diese Reihenfolge.
Ein eigenes Readiness-Gate prüft die tatsächlichen Bucket-Schutzmodi und die Versionierung.
`ops-lib.test.sh` fährt den Rollback auf Versionen mit und ohne `staff-private`, auch gescheitert
und abgebrochen.

`s3-zugaenge.ts` versucht am laufenden SeaweedFS die dort aufgeführten Vorgänge mit
jedem der fünf Zugänge, darunter das Ändern der Sperrvorgabe, das Verkürzen einer Frist,
das Löschen einer gesperrten Version, Auflisten, Überschreiben, Sammellöschung und Multipart
sowie Policy und Ablaufregel an jedem Bucket (CI-Job `deploy-readiness`).
`s3-zugaenge-compose.test.mjs` prüft, dass jeder Dienst nur seinen Zugang erhält.

Object-Lock-Policy-Tests prüfen Modus und Defaultlaufzeit. Storage-Tests
belegen vorbereitete Hash-/Bucket-/Tenant-Invarianten, Version-ID-Auflösung,
Recovery nach verlorener Antwort und fail-closed Mehrfachversionen. Die Tests
laufen gegen Mocks und ersetzen keinen Abnahmetest des produktiven Speichers.

Der S3-Vertragstest schickt typische XML-Antworten durch den echten AWS-Client und
ersetzt nur die Netzwerkschicht: Versionslisten mit Entitäten im Schlüssel,
Object-Lock-Frist und Bucket-Konfiguration, Abschluss eines Multipart-Uploads und
die abgewiesene Löschung einer gesperrten Fassung. Im Dependency-Audit
vom 17.11.2026 liefen diese Fälle mit dem damals erzwungenen fast-xml-parser.
Am 21.11.2026 bestanden alle sechs Fälle mit dem SDK-eigenen XML-Parser aus
`@aws-sdk/xml-builder` 3.972.43. Die Abnahme des produktiven Speichers
erfolgt weiterhin im Deployment.
