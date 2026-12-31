# Technische Modulbeschreibung: Dokumentenarchiv

## Zweck

Revisionssichere Ablage aller Mandanten- und Kanzlei-Dokumente mit
Schutzstufen (GoBD/GwG/ohne), Versionierung, Virenscan vor Annahme und
kontrollierter Mandanten-Freigabe.

## Datenmodell

`Document` (Titel, Typ/Klassifikation, clientId optional, Freigabe
`sharedWithClientAt`, Soft-Delete-Felder) → `DocumentVersion` (bucket/key,
SHA-256, Größe, Dateityp `mime_type`, `immutable`, Scan-Status; unique je
documentId+versionNo) →
`DocumentFolder` (Baum; Löschen reparentiert, nie kaskadierend) →
`DocumentType` (Admin-gepflegt; Schutzstufe und bei GoBD die 6-/8-/10-
Jahresfrist bei Anlage fixiert, 7 Kern-Typen read-only).

## Programminterne Kontrollen

| Kontrolle          | Umsetzung                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Annahme-Pipeline   | zentral `packages/storage/src/service.ts`: ClamAV-Scan **synchron vor** jedem Upload der Kanzlei (INFECTED→422, Scanner-Fehler→502, fail-closed — nichts wird gespeichert), SHA-256, Magic-Byte-MIME-Vorrang, 25-MiB-Cap (`MAX_UPLOAD_BYTES`; Teilbereiche 10 MB)                                                                                                                                                                   |
| Unveränderlichkeit | Object-Lock je Stufe: GOBD→COMPLIANCE mit typabhängig 6/8/10 J. (§ 147 AO/§ 14b UStG), GWG→GOVERNANCE und fachlicher Lösch-Queue; DB-Trigger `document_version_immutable_protect` (auch Owner); Herabstufung/Fristverkürzung sowie GWG→GOBD blockiert; Höherstufung aus NONE legt alle Versionen im gelockten Bucket ab, eine GOBD-Fristverlängerung fügt die neueste Version mit neuem Lock an und verlängert den Lock der übrigen |
| Soft-Delete        | nur Sichtbarkeit (Papierkorb, wiederherstellbar), keine S3-Löschung; endgültige Vernichtung ausschließlich im GwG-Verfahren (Admin-Review-Queue, je Beleg bestätigt, Audit `gwg.evidence.destroy`)                                                                                                                                                                                                                                  |
| Freigabe           | serverseitig erzwungen: Portal-Liste/-Download/-Preview filtern `sharedWithClientAt != null` + Session-clientId; Staff-Freigabe nur für Mandanten-Dokumente, auditiert                                                                                                                                                                                                                                                              |
| Auslieferung       | app-proxied (Object-Store nie öffentlich, 127.0.0.1-Bind); Inline-Preview-Whitelist (pdf/Bilder/text-plain; html/svg/js nie inline), `nosniff` + CSP `sandbox` für text/plain, Dateinamen-Header sanitisiert, ZIP-Export mit Größen-/Parallel-Caps und Zip-Slip-Härtung                                                                                                                                                             |
| Zugriff            | Staff: Tenant-Filter + RESTRICTED-Zuständigkeit (Liste, Download, Preview, Detailseite); Portal: nur eigene, freigegebene Dokumente                                                                                                                                                                                                                                                                                                 |
| Protokollierung    | `document.upload/.download/.preview/.delete/.restore/.retag/.share/.unshare/.move_folder/.acknowledge`, `document.version.add`, Sammelausgaben `document.download.bulk` und `client.belege.export` mit Dokument-ID-Liste (siehe Abrufnachweise), Ordner-/Typ-Events, GwG-Vernichtungs-Events                                                                                                                                        |

Der Sammeldownload vergibt nach Bereinigung eindeutige ZIP-Namen. Auch bereits
vergebene Suffixnamen wie `beleg_1.pdf`, Groß-/Kleinschreibung und
Unicode-Normalisierung werden bei der Kollisionsprüfung berücksichtigt.
Benötigte Verzeichnisse und ihre Elternpfade werden vorab reserviert: Eine
Datei `Belege` erhält einen anderen Transportnamen, wenn zugleich
`Belege/2026/Original.pdf` enthalten ist. Regressionen prüfen diesen Fall
einschließlich tatsächlicher Dateisystemextraktion.
Dadurch bleiben sämtliche ausgewählten Inhalte beim üblichen Entpacken
erhalten. Archivierte Dokumentnamen, Originalbytes, Auswahl und Zugriffsprüfung
werden nicht verändert. Der Routentest `bulk-download-filenames.test.ts`
prüft die tatsächlichen ZIP-Einträge und deren entpackte Inhalte.

Mehrfachauswahl im Explorer (Verschieben, Freigeben/Entziehen, Löschen, Typ
ändern) läuft als eine Server Action mit ID-Liste (`server/documents/document-bulk.ts`,
Review-Finding P-18): je bis zu 200 Einträge eine Transaktion, die zuerst alle
betroffenen Zeilen sperrt und erst danach Audit-Events schreibt (dieselbe
Sperrreihenfolge wie die Einzelaktionen, kein Deadlock mit dem tenantweiten
Audit-Lock), Zugriffsprüfung (je Mandant einmal je Transaktion) und Audit-Event
je Dokument wie bei der Einzelaktion, eine Revalidierung ohne zusätzlichen
Router-Refresh. Fachliche
Ablehnungen betreffen nur ihren Eintrag; scheitert die Transaktion an der
Datenbank (z. B. Freigabesperre für Lohnarchive), wird je Eintrag einzeln
wiederholt und die Meldung „N erledigt, M abgelehnt“ bleibt genau.
Reine Metadaten-Umklassifizierungen laufen gemeinsam in einer Transaktion;
Höherstufungen mit Re-Store bleiben je Dokument journal-first
(DOC-UPLOAD-JOURNAL-001) und laufen in einem Zeitbudget je Aufruf, offene
Einträge reicht der Client nach. Anlegen, Umbenennen, Verschieben und Löschen
von Ordnern sowie das Verschieben von Dokumenten laufen je Kanzlei
nacheinander (`server/documents/folder-lock.ts`, Advisory Lock als erste
Anweisung der Transaktion); parallele Verschiebungen können dadurch weder einen
Zyklus bilden noch in einen gerade gelöschten Ordner zielen. Die Dokumente eines
gelöschten Ordners hängt der Trigger `document_folder_reparent_documents` um: Er
erfasst auch Dokumente, die der Zeilenschutz der löschenden Person verbirgt
(vertrauliche Subsumtion, Lohnunterlage, Mandatsartefakt), und meldet sie nicht.
Nachweise: `folder-hidden-documents-db.test.ts`, `folder-concurrency-db.test.ts`, `bulk-actions.test.ts`,
`bulk-actions-db.test.ts` (CI-db-Job), `document-bulk.test.ts` und
`apps/e2e/tests/19-document-explorer-state.spec.ts`.

## Abrufnachweise (Download, Vorschau, Sammel- und DATEV-Export)

DOC-VERSION-IMMUTABILITY-001 / DOC-UPLOAD-JOURNAL-001: Einzeldownload,
Vorschau, Sammeldownload und DATEV-Belegexport des Dokumentenarchivs erzeugen je
Auslieferung genau einen Abrufnachweis in der Audit-Hash-Chain. Diese
Nachweisform hat der Product Owner am 2026-10-07 bestätigt (Review-Finding A10,
Folgepunkt aus P-12).

| Ausgabe                | Ereignis                       | Ressource    | Nachher-Zustand                                                                                                                                                         |
| ---------------------- | ------------------------------ | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Einzeldownload         | `document.download`            | Dokument-ID  | —                                                                                                                                                                       |
| Vorschau               | `document.preview`             | Dokument-ID  | — (nur der Byte-Request `?stream=1`, nicht der Metadaten-Request)                                                                                                       |
| Sammeldownload als ZIP | `document.download.bulk`       | leer         | `documentCount`, `documentIds` (Archivreihenfolge, jedes Dokument einmal), `folderIds`                                                                                  |
| DATEV-Belegexport      | `client.belege.export`         | Mandanten-ID | `documents` (Anzahl), `documentIds` (Archivreihenfolge = laufende Nummer in `index.csv`), `omittedInTrash`, `omittedNotReady`, `omittedHidden` (Anzahlen), `from`, `to` |
| DATEV-Export, Abbruch  | `client.belege.export.aborted` | Mandanten-ID | `documents`, `delivered` (an den Stream gegebene Belege), `outcome` (`failed`, `cancelled`); zusätzlich zu `client.belege.export`                                       |

- Sammeldownload und DATEV-Export schreiben ihren Nachweis erst nach Größen-,
  Eintrags- und Slot-Prüfung und vor dem ersten ausgelieferten Byte; ein mit 413 oder
  429 abgelehnter Export erzeugt keinen. Eine einzelne lose Datei bleibt ein
  `document.download`.
- Die ID-Liste wird nicht gekürzt. Die Eintragsprüfung vor dem Nachweis begrenzt
  sie auf `ZIP_MAX_ENTRIES` (65.535), beim DATEV-Export auf 40.000 Belege, rund
  2,5 MB JSON; `packages/evidence` kennt keine Größengrenze für den Nachher-Zustand.
- Der DATEV-Export belegt seinen Slot vor dem Laden und prüft Anzahl
  (`MAX_BELEGE`) und Umfang der Angaben (`MAX_ANGABEN_BYTES`) in der Datenbank,
  im selben Stand, den er danach in Blöcken lädt. Belege, die die Person nicht
  sehen darf, zählt nur die Datenbank (`omittedHidden`). Die Werte sind mit vier
  gleichzeitigen Exporten bei 2 GB gemessen; wer mehr je Beleg lädt, misst neu
  ([Messwerte](../../reviews/2026-12-30-belegexport-und-anonymisierte-verbindungen.md)).
- Die Liste nennt die zur Auslieferung ausgewählten, zugriffsberechtigten und
  fertig geprüften Dokumente (neueste Version `CLEAN` mit `scanCompletedAt`).
  Fehlt beim DATEV-Export ein Objekt erst beim Streamen, bleibt die ID im
  Nachweis; `index.csv` markiert den Beleg als `FEHLT` und `manifest.txt` nennt
  die tatsächlich gelieferte Anzahl.
- `FEHLT` heißt, dass der Object Store geantwortet hat und der Beleg nicht da oder beschädigt ist.
  Antwortet er nicht, liest der DATEV-Export alle fünf Sekunden erneut, beginnt nach insgesamt zwei Minuten
  keinen weiteren Versuch und bricht das Archiv ab (spätestens nach dreieinhalb Minuten). Er liest über `getGeduldigerS3Client` (30 Sekunden Zeitlimit, keine
  gemeinsame Pause). Der erste Beleg ist vor Antwort und Nachweis gelesen; scheitert er, kommt eine 503
  ohne Nachweis ([Messwerte](../../reviews/2026-12-31-belegexport-bei-gestoertem-speicher.md)).
- Belege im Papierkorb und Belege, deren neueste Version die Virenprüfung nicht
  bestanden hat, exportiert der DATEV-Export nicht. `manifest.txt` nennt je
  Gruppe Anzahl und Titel. `from` und `to` sind Kalendertage in Europe/Berlin;
  Beträge stehen in `index.csv` mit zwei Nachkommastellen und Komma.
- Der CSV-Export des Prüfprotokolls (`/api/staff/admin/audit/export`) weist in
  der letzten Spalte „Details“ für beide Sammelereignisse Anzahl und alle IDs
  aus (`N Dokumente: <id> <id> …`). DATEV-Exporte vor dieser Ergänzung tragen
  keine ID-Liste und erscheinen als `N Dokumente (ohne ID-Liste)`.

Nachweise: `bulk-download-audit.test.ts` (2.000 Ordnerdokumente in einem
Ereignis, Doppelauswahl einmal, Einzeldatei), der DATEV-Export-Routentest
(Reihenfolge, fehlender Beleg, gestörter Speicher, 2.000 Belege ohne Kürzung, kein Nachweis bei
413/429) und der Audit-Exporttest (Spalte „Details“).

## Dateityp je Version

DOC-VERSION-IMMUTABILITY-001: `document_version.mime_type` hält den beim Upload
aus den Bytes erkannten Typ jeder Fassung. `document.mime_type` bleibt der Typ
der ersten Fassung und gilt, solange eine Version keinen eigenen Wert hat. Alle
Leser verwenden `documentVersionMime(document, version)` aus
`@taxtronik/db/document-version-mime`. Ein Trigger lässt nur den Übergang von
leer auf einen Wert zu. Der tägliche Worker-Job `document-version-mime-backfill`
(03:15 UTC) trägt den Typ für Versionen von Dokumenten mit mehreren Fassungen
nach: Er liest die Bytes mit Längen- und Hashprüfung und erkennt den Typ wie beim
Upload.

Die Endung des Download-Namens richtet sich nach diesem Typ, auch wenn die Datei
als `application/octet-stream` ausgeliefert wird (`server/storage/preview-mime.ts`,
`lib/document-file-name.ts`). Ergibt der Typ nicht die Endung der neuen Datei
(`.odt`, `.msg`, `.xlsm`) oder trägt der Titel noch die der vorigen Fassung, ändert
die Versions-Route die Endung im Titel (`titleForNewVersion`); `document.version.add`
nennt dann `title` und `previousTitle`.

Ob eine Vorschau angeboten wird, entscheidet dieselbe Funktion, die im Dialog die
Darstellung wählt (`deliveredPreviewKind` in `components/document-preview-kind.ts`).
Die Endung im Titel zählt dabei nur, wenn der Typ nichts Genaueres sagt.

## Upload-Wege (alle über die zentrale Pipeline)

Formulare senden über `sendUpload` aus `lib/upload-error.ts`. Nur diese Datei
übersetzt Codes der Upload-Routen in Meldungen; `upload-error.test.ts` prüft, dass
jeder Code einer Upload-Route eine Meldung hat.

DOC-UPLOAD-JOURNAL-001 / DOC-VERSION-IMMUTABILITY-001 /
DOC-PORTAL-SHARING-001: Einzel-Download und Vorschau für Staff und Portal,
Sammeldownload und DATEV-Belegexport prüfen die neueste Version vor Audit und
Storage über `delivery-readiness.ts`: `CLEAN` und vorhandenes
`scanCompletedAt`. PENDING-Intents, Fehler-/Quarantänestatus und unvollständige
Abschlussdaten bleiben gesperrt, ohne Rückfall auf eine ältere saubere Version.
Einzelabrufe und leere Sammeldownloads liefern 404; ZIP-Exporte nehmen nur
auslieferbare Dokumente in Auswahl und Zähler auf.

Der Virenscan fremder Uploadbytes bleibt vor dem Store-Write. Die neue
Auslieferungssperre verhindert insbesondere den Abruf eines zwar geschriebenen,
aber noch nicht finalisierten Upload-Intents. Reguläre Upload-/Finalize-Helper
und erzeugte Rechnungs-PDF-/XML-Archive setzen beide Abschlussfelder. Bereits
finalisierte historische Dokumente bleiben ohne zusätzliche Forderung nach
einer Storage-Version-ID lesbar. Unbekannte Altstände ohne Abschlussdaten
werden nicht pauschal freigeschaltet oder nachträglich als geprüft markiert.
Vorhandene Storage-Version-IDs werden dagegen verbindlich an S3-GET
weitergereicht: Ein späterer PUT auf denselben Key darf keinen Download,
Preview, Export, Vollmachts-Snapshot oder Retag-Quellinhalt austauschen.
Eine nicht mehr verfügbare gebundene Version führt zum Fehler ohne Key-Fallback.
Wissensanlagen und akzeptierte Inbox-Anlagen prüfen dieselbe aktuelle
Dokument-Scanfreigabe; der öffentliche Vollmachtsabruf prüft die gebundene Version.
Relevante Nachweise sind `delivery-lifecycle.test.ts`, die Staff-/Portal-
Routentests, `bulk-download-readiness.test.ts`, der DATEV-Export-Routentest und
der Rechnungsarchivtest; sie prüfen echte Handler und tatsächliche ZIP-Inhalte
mit synthetischem Storage/DB-Zugriff.
`packages/storage/src/__tests__/object-version.test.ts` unterscheidet die
Bytes des aktuellen Schlüssels von einer gebundenen S3-Version und prüft beide
Auslieferungsarten; die Route-/Delivery-Tests belegen die Weitergabe der ID.

Staff-Explorer (+ neue Version, mit Race-Schutz 409), Portal-Upload
(Feature-Flag, Rate-Limit, auto-geteilt), Formular-Anhänge (10 MB),
GwG-Onboarding (anonym per Token, GWG-Bucket), Rechnungs-PDFs
(EXTERNAL-Upload + ZUGFeRD-Archiv → GOBD), Steuererklärungs-PDFs (GOBD).

## Traceability

| Anforderung                                               | Implementierung                                                                              | Test                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Kein Inline-XSS über Dokumente                            | preview-mime Whitelist + CSP sandbox                                                         | `server/storage/__tests__/preview-mime.test.ts`                                                                            |
| ZIP-Export sicher + begrenzt                              | export/zip                                                                                   | `server/export/__tests__/zip.test.ts`                                                                                      |
| Ein Abrufnachweis je Sammelausgabe mit allen Dokument-IDs | `documents/download/route.ts`, `datev-belege-export/route.ts`, `admin/audit/export/route.ts` | `bulk-download-audit.test.ts`, `datev-belege-export/__tests__/route.test.ts`, `admin/audit/export/__tests__/route.test.ts` |
| GwG-Fristen + Lösch-Queue                                 | server/gwg/retention                                                                         | `server/gwg/__tests__/retention.test.ts`, Worker-Test gwg-expiry-check                                                     |
| DSGVO-Anonymisierung respektiert GwG-Belege               | dsgvo/client-retention                                                                       | `server/dsgvo/__tests__/client-retention.test.ts`                                                                          |
| Rechnungsarchiv unveränderlich + idempotent               | invoicing/archive                                                                            | `invoicing/__tests__/archive.test.ts`                                                                                      |
| Alle Versionen bei Höherstufung gesichert                 | `server/documents/retag.ts`                                                                  | `server/documents/__tests__/retag-db.test.ts`                                                                              |
| Dateityp je Version                                       | `document-version-mime.ts`, Trigger `document_version_mime_type_protect`                     | `server/documents/__tests__/version-mime-db.test.ts`                                                                       |
| Mandantentrennung                                         | RLS + Filter                                                                                 | `rls-cross-tenant.test.ts` (Document-Fall)                                                                                 |
| Scan-/Größen-Fehlerpfade end-to-end                       | upload-helpers + commit-Routen                                                               | Sicherheitsaudit 2026-06 (verifiziert); Unit-Lücke in packages/storage dokumentiert (Gap-Analyse)                          |

## Bekannte Grenzen

- Magic-Bytes überschreiben den Client-MIME, lehnen unbekannte Formate aber
  nicht ab (Preview-Whitelist mildert).
- Uploads aus dem Portal legt `server/documents/portal-upload.ts` ungeprüft im Bucket `eingang`
  ab. Der Worker-Job `upload-abschluss` prüft sie auf Viren und legt sie mit Frist am Zielort ab; bis
  dahin gelten sie als ungeprüft (DOC-UPLOAD-JOURNAL-001).
- K-06: Direkte Upload-Pfade der Kanzlei (Upload, neue Version,
  Wissensanhang, Umklassifizierung, Fremdrechnung, Erklärungs-PDF,
  Rechercheablage, Rechnungsarchiv) laufen über
  `server/documents/journaled-upload.ts`: gemeinsame Vorprüfung vor Scan und
  Write, Speicherabsicht (`storage_orphan.intent`) vor dem PUT, Nachprüfung und
  atomarer Abschluss (`app.settle_storage_intent`) in der Commit-Transaktion.
  Offene Absichten (Prozessabbruch, gescheiterter Commit, verlorenes Race)
  prüft der sechsstündliche `storage-orphan-cleanup` nach der Sicherheitsfrist
  bzw. dem Retention-Ende: referenziert, versionsgenau gelöscht oder — nie
  geschrieben — `ABSENT`. Schreibt ein Vorgang mehrere Dateien (Höherstufung
  aller Versionen), journalisiert `runJournaledUploads` alle vor dem ersten PUT
  und schließt sie mit einem Commit ab. `compensateStorageCommit` bleibt Rückfallebene; schlägt
  auch sie fehl, bleibt nur das strukturierte Log für einen manuellen Abgleich.
  Ablauf, Journal, Freigabe, Kompensation und `createDocumentWithVersion`
  liegen gemeinsam für Web und Worker in `@taxtronik/db`
  (`journaled-upload`, `storage-intent`); die Web-Module binden sie nur an
  Transaktion, SYSTEM-Kontext der Kanzlei, Logger und PUT. Die fibu-Abholung im Worker
  nutzt denselben Weg (Logfelder dort mit Fehlerklasse statt Meldung).
  Risiko-Archiv und Engine-Rohergebnisse der Risikoanalyse
  (`server/risk/archive.ts`, `server/risk/raw-store.ts`) journalisieren ebenso
  vor dem PUT; der Abschluss bindet sich an den Archiv- bzw. Rohergebnisverweis
  der Analyse desselben Tenants, den auch der Worker als Bezug prüft.
  IMAP-Anhänge schreiben weiterhin ohne Vorab-Journal. Kein Streaming-Multipart
  (RAM-Puffer bis Cap).
- GwG-Frühvernichtung vor Lock-Ablauf (GOVERNANCE-Bypass) nicht implementiert.

## Fortschritt trotz fehlerhafter Orphans

DOC-UPLOAD-JOURNAL-001 / DSGVO-OPERATIONAL-RETENTION-001: Der Orphan-Worker
sortiert nach bisheriger Versuchszahl, Erstellungszeit und ID. Ein Batch
dauerhaft fehlender/mehrdeutiger Objekte blockiert damit keine späteren
bereinigungsfähigen Objekte. Ab fünf Fehlern wird ein manueller
Untersuchungsbedarf geloggt. Referenzprüfung, Retention und eindeutige
Storage-Version bleiben unveränderte Löschvoraussetzungen.

## Jahreswechsel und bereits gespeicherte Schutzfristen

Neue GoBD- und GwG-Uploads bestimmen das deutsche Kalenderjahr in
Europe/Berlin. Die technische Freigabe bleibt am 1. Januar um 00:00 UTC.
Der Standardupload verwendet den Zeitpunkt der Vorbereitung, eine Höherstufung
die ursprüngliche Dokumentanlage und eine Ausgabe aus Mandantenangaben die
gebundene Revision. Der UTC-Jahresordner im Objektschlüssel dient der Ablage
und belegt keinen fachlichen Fristbeginn.

Für bereits gespeicherte Objekte kann der zwischen Berliner und
UTC-Jahreswechsel gewählte Anker zu einem ein Jahr zu kurzen technischen
Lock geführt haben. Eine Änderung am Datenbank-Datum verlängert den Lock
im Object Store nicht. Für die Bestandsprüfung:

1. Geschützte Objektversionen mit Bucket, Schlüssel und Versions-ID aus den
   Dokumentversionen, Archivverweisen und offenen Speicherabsichten inventarisieren.
   Auch ausgeblendete Dokumente und ältere Versionen einbeziehen.
2. Pro Version den damaligen Pfad, die damalige Klasse und den tatsächlichen
   Anker nachvollziehen. Besonders betroffen sind Zeitpunkte vom 31. Dezember
   ab 23:00 UTC bis unmittelbar vor dem 1. Januar 00:00 UTC in modernen Jahren.
   Der Uploadzeitpunkt ist bei Retag und Revisionsausgaben nur ein Suchhinweis.
   Zusätzlich andere Aufbewahrungszwecke, Holds und Sonderfristen klären.
3. Den tatsächlichen Modus und das Ablaufdatum mit `GetObjectRetention` für
   exakt diese Versions-ID auslesen. Einen fachlich bestätigten zu kurzen
   Lock im passenden bisherigen Modus auf den belegten späteren Stichtag
   verlängern und für dieselbe Version nachlesen. Bei fehlender Version,
   unbekanntem Anker oder unerwartetem Modus den Fall zur Klärung festhalten.
4. Bei TCMS-GwG-Belegen hebt Migration `20261120120000_berlin_retention_year`
   berechenbare Datenbankfristen an. Der Job `gwg-object-lock-extend` führt
   die Versionslocks nach; pro Version den erfolgreichen Lauf oder Fehler im
   Betriebsnachweis prüfen. Bereits angeforderte Vernichtungen durchlaufen den
   Fristclaim erneut. Für reguläre GoBD-Versionen ist die Prüfung gesondert
   durchzuführen.

Die Ablage blendet GoBD-Dokumente im Papierkorb aus. Der Orphan-Worker prüft
auch ausgeblendete Dokumentversionen auf dauerhafte Referenzen. Bei einem
Re-Store bleibt die bisherige geschützte Version erhalten. Der ausgelieferte
S3-Lifecycle gilt ausschließlich für den Backup-Bucket. Direkt am Speicher
konfigurierte Löschrechte, eigene Lifecycle-Regeln und Replikate sind daher
bei der Bestandsprüfung getrennt einzubeziehen.
