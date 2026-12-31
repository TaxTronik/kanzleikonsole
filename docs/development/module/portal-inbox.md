# Sicherer Mandantenposteingang

Stand: 2026-09-01\
Fachkatalog: `PORTAL-INBOX-SUBMISSION-001`, `ACCESS-SEARCH-SCOPE-001`\
Status: technischer Entwurf ohne fachliche oder rechtliche Freigabe

## Zweck und Produktgrenze

Das opt-in Modul stellt einen mandantenseitig initiierten Nachrichtenkanal mit
mehreren Dateien bereit. Eine abgesendete Nachricht ist ausschließlich ein
technisch protokollierter Eingang. Sie bestätigt weder Bearbeitung,
Vollständigkeit, Fristwahrung, Erledigung einer Anforderung noch die fachliche
Einordnung einer Anlage.

Staging-Anlagen sind bis zu einer ausdrücklichen Kanzleientscheidung keine
`Document`-Datensätze. Bei Annahme entsteht genau ein mandantengleiches,
klassifiziertes Dokument. Erst nach vollständiger, hash-erhaltender
Persistierung wird es als Bestandteil derselben ausdrücklichen Staff-
Entscheidung mandantenweit freigegeben; zusätzliche Schutzregeln des gewählten
Dokumenttyps bleiben wirksam.

Während der zweiphasigen Persistierung darf bereits ein ungeteiltes PENDING-
Dokument als Resume-Reservierung existieren. Das ist noch keine Annahme. Wird
dieser Lauf unterbrochen und Staff entscheidet sich stattdessen zur Ablehnung,
darf nur diese exakt hash- und scopegebundene Ein-Version-Reservierung über den
engen atomaren Abbruchpfad gelöst werden.

## Feature- und Autorisierungsgates

`portal.features.clientInbox` fehlt bei Bestands-Tenants und normalisiert dann
auf `false`. Jeder lesende und schreibende Portal-Inbox-Pfad muss das Flag in
seiner Tenant-Transaktion erneut prüfen. Dateiaktionen prüfen zusätzlich
`documentUpload`.

Portal:

- Der Kontakt muss aktiv sein und exakt zu Tenant und Mandant passen.
- Der Mandant muss aktiv, nicht anonymisiert und nicht beendet sein.
- `OPEN`-Uploadbatches sind nur für ihren Ersteller sichtbar.
- `CONSUMED`-Batches, Threads und Nachrichten sind für alle aktiven Kontakte
  desselben Mandanten sichtbar.
- Kontakte sehen niemals Daten eines anderen Mandanten oder Tenants.

Kanzlei:

- Jeder Zugriff verlangt `PORTAL_INBOX_MANAGE` oder den bestehenden
  ADMIN-/PARTNER-Override.
- Zusätzlich gilt der aktuelle OPEN-/RESTRICTED-/Vertraulich-Mandantenzugriff.
- Ein Grant, eine Zuweisung oder eine Notification erweitert diesen
  Mandantenzugriff nicht.
- Rechteentzug muss bestehende Inbox-Notifications und Datenzugriffe sofort
  ausblenden.

Alle fünf Inbox-Tabellen verwenden `ENABLE ROW LEVEL SECURITY` und `FORCE ROW
LEVEL SECURITY`. Clientgebundene Tabellen verweisen zusätzlich über Tenant und
Mandant zugleich auf `client`. SECURITY-DEFINER-Funktionen binden übergebene IDs an
den aktuellen Tenant und Akteur; sie sind kein frei abfragbares
Existenzorakel.

## Datenklassen

| Datenklasse              | Beispiele                                                       | Sichtbarkeit                                                  | Schutz-/Retention-Hinweis                                         |
| ------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- |
| Thread-Metadaten         | Betreff, Topic, Status, Attention, Zuständigkeit                | Mandant und berechtigter Staff                                | Betreff kann personenbezogen oder vertraulich sein                |
| Nachrichtentext          | freier Mandanten-/Kanzleitext                                   | Mandant und berechtigter Staff                                | kein globaler Inhaltsindex, keine Übernahme in Notification/Audit |
| privater Uploadentwurf   | Batch, Zweck, Ablauf, Manifest                                  | nur erstellender Kontakt und berechtigter Staff               | 24-Stunden-Produktdefault nur für `OPEN`                          |
| Staging-Anlagenidentität | Originalname, MIME, Größe, Hash, Bucket/Key/Version             | vollständig nur Kanzlei/System; Portal nur sichere Projektion | vor Annahme kein Archivdokument                                   |
| Scan-/Entscheidungsdaten | PENDING/CLEAN/BLOCKED, PENDING_REVIEW/ACCEPTED/REJECTED/BLOCKED | Kanzlei/System; Portal nur neutraler REJECTED-Code            | keine Scannerdiagnosen im Portal                                  |
| Lesestand                | Thread, Kontakt, Zeitpunkt                                      | kontaktbezogen                                                | vermittelt keinen Threadzugriff                                   |
| interne Notification     | Empfänger, feste Aktivitätsmeldung, Thread-ID                   | berechtigter Staff                                            | kein Betreff, Dateiname, Nachrichtentext oder Reason-Code         |
| Auditnachweis            | Aktion, pseudonyme Ressourcen-IDs, Zustandsmerkmale             | bestehender Audit-Scope                                       | keine Datei-/Mandanten-/Nachrichten-/Suchfreitexte                |

Vor dem Produktivpilot müssen diese Klassen im Verzeichnis der
Verarbeitungstätigkeiten, im Löschkonzept, in Berechtigungsrezertifizierung und
in der Vorfallorganisation der Kanzlei aufgenommen werden. Diese Dokumentation
setzt keine Rechtsgrundlage und keine gesetzliche Frist fest.

## Datenmodell und Lebenszyklus

### Thread und Nachrichten

`PortalInboxThread` trägt Tenant, Mandant, Betreff, `PortalInboxTopic`, Status,
Attention und Zuständigkeit. Topics sind `GENERAL`, `DOCUMENTS`, `BILLING`,
`APPOINTMENT` und `OTHER`; der Default ist `GENERAL`.

`PortalInboxMessage` ist nach dem Insert unveränderlich. Zwei
Eindeutigkeitsgrenzen schützen Retries:

- `(threadId, clientMutationId)`
- `(tenantId, clientId, authorType, authorId, clientMutationId)`

Die zweite Grenze verhindert insbesondere, dass ein wiederholtes
`createPortalInboxThreadTx` mit derselben autorbezogenen Mutation-ID einen zweiten
Thread erzeugt.

Eine Antwort des Mandanten sperrt den Verlauf über
`app.portal_inbox_lock_contact_thread(tenant, client, thread)`. Kontakte haben
auf Threads keine UPDATE-Policy, und unter RLS liefert `FOR UPDATE` nur Zeilen,
die auch eine UPDATE-Policy zulässt. Neue Portalwege, die einen Verlauf sperren
müssen, verwenden diese Funktion.

### Zuweisung

Eine Zuweisung setzt aktuellen Zugriff voraus; geprüft wird sie beim Setzen,
nicht bei jeder späteren Änderung des Verlaufs. Verliert die zugewiesene Person
den Zugriff, gehört ein offener Verlauf in den Teamkorb:

- unmittelbar nach dem Deaktivieren sowie nach dem Rollen- und Rechteentzug in
  der Benutzerverwaltung (`server/inbox/release-assignments.ts`), in eigenen
  Transaktionen zu je 50 Verläufen, damit der Entzug nicht auf laufende
  Antworten wartet,
- beim Wiederöffnen eines erledigten Verlaufs,
- spätestens nach sechs Stunden durch `portal-inbox-cleanup` für alle übrigen
  Fälle (Altbestand, Vertraulichkeit, geänderte Zuständigkeit, Betriebswege).

Alle drei schreiben einen Audit-Eintrag; die Rückgabe heißt
`portal_inbox.thread_released`, beim Wiederöffnen steht sie in
`portal_inbox.thread_reopened`. Erledigte Verläufe behalten die Person.

### Uploadbatch und Staging-Anlage

`PortalInboxUploadBatch` beginnt als `OPEN` und wird atomar `CONSUMED`,
`DISCARDED` oder `EXPIRED`. Ein Batch enthält höchstens zehn Anlagen, höchstens
25 MiB pro Anlage und höchstens 100 MiB insgesamt. Der Default-Ablauf liegt 24
Stunden nach Erstellung; ihn setzt der Spaltendefault der Datenbank, nicht die
Anwendung. Ein Antwort-Entwurf braucht nur beim Anlegen und Absenden einen
offenen Zielverlauf, damit er nach dem Erledigen verworfen werden und ablaufen
kann. Je Kontakt sind höchstens drei Entwürfe offen; ein neuer verwirft dann den
ältesten ohne laufenden Upload, weil die Seite ihren Entwurf nach dem Neuladen
nicht mehr kennt. Eine noch offene Seite, deren Entwurf ersetzt wurde oder
abgelaufen ist, überträgt ihre Dateien beim nächsten Senden neu.

`PortalInboxAttachment` speichert vor der Kanzleientscheidung eine eigene
Staging-Identität:

- Tenant, Mandant, Batch und optional gebundene Nachricht
- Originalname und MIME-Typ
- Bucket, Storage-Key und Storage-Version (leer bei Anlagen aus der Zeit, als `general` nicht
  versioniert war; Identität sind dort Schlüssel, Größe und SHA-256)
- SHA-256 als 32 Bytes und Größe als `BigInt`
- 0-basierte Position
- Scannerstatus und getrennte Entscheidung; das Portal legt die Anlage `PENDING` an, das Ergebnis
  trägt der Worker-Job `upload-abschluss` ein
- während einer resumierbaren Annahme optional das noch ungeteilte
  PENDING-`acceptedDocumentId`; Entscheider und Zeitpunkt erst bei terminaler
  Annahme oder Ablehnung
- bei Ablehnung ausschließlich einen neutralen, kanonischen Reason-Code

Storage-Key, Hash, Größe, MIME-Typ, Originalname und Position dürfen nach
Finalisierung nicht umgebunden werden. Scanner- und Entscheidungsübergänge sind
getrennt. Eine Staff-Annahme verlangt eine saubere Anlage, Titel und aktiven
Dokumenttyp. Schutzstufe, Bucket und Retention werden serverseitig daraus
abgeleitet. Das mandantengleiche Dokument muss die Hash-/Versionsidentität
wahren und wird erst nach erfolgreicher Finalisierung mandantenweit freigegeben.
Der letzte Attachment-Row-Lock umfasst Object-Recovery beziehungsweise PUT und
die CLEAN-/ACCEPTED-Finalisierung. Damit kann eine parallele Ablehnung nur
vollständig vor dem Object-Write gewinnen oder nachher den bereits terminalen
Annahmestatus sehen. Beim sicheren Abbruch werden finale Storage-Identität,
Entfernung der PENDING-Version und des leeren Dokuments sowie `REJECTED` in
einer Transaktion gebunden; Scope-, Hash-, CLEAN- oder Mehrversionsabweichungen
rollen vollständig zurück.

Nach einer unterbrochenen Annahme zeigt die Kanzleiansicht Titel und Typ des
ersten Versuchs schreibgeschützt mit „Übernahme fortsetzen“; andere Angaben weist
der Server mit Nennung der begonnenen Zuordnung ab.

### Kanonisches Manifest

Die Manifestbindung verhindert ein Vertauschen oder Austauschen von Dateien
zwischen Scan und Submit. Anlagen werden nach ihrer 0-basierten `position`
sortiert. Pro Anlage wird folgende UTF-8-Zeile gebildet:

```text
position:sha256Hex:sizeBytes:base64Utf8(mimeType):base64Utf8(originalName)
```

Die Zeilen werden ohne abschließenden Zusatz mit `\n` verbunden. SHA-256 über
diese kanonische UTF-8-Darstellung ergibt die 32 Bytes in `manifestSha256`.
Der Originalname bleibt im DB-Manifest, wird aber nicht in Logs, Audit oder
Notifications wiederholt.

## Portalsicht auf Anlagen

Die Basistabelle ist kein Portal-Downloadverzeichnis. Download ist nur für eine
zum eigenen abgesendeten Thread gehörende, `CLEAN` gescannte Anlage erlaubt,
deren Entscheidung weder `REJECTED` noch `BLOCKED` ist.

`app.portal_inbox_attachment_receipts(tenant, thread)` stellt eine engere
Projektion bereit:

- Attachment- und Message-ID
- Originalname, MIME-Typ und Größe
- Entscheidung
- neutraler `rejection_reason`
- Entscheidungszeitpunkt
- abgeleitetes `download_allowed`
- Stand der Virenprüfung

Die Projektion gibt keine Bucket-, Key-, Versions- oder Hashfelder und keinen
Virennamen zurück. Ungeprüfte, `REJECTED` und `BLOCKED` tragen
`download_allowed = false`; Tenant, Thread und aktiven Kontakt bindet sie erneut.
Die Seite liest zuerst die Basistabelle und dann die Projektion und ergänzt jede
Anlage, die dort fehlte. Sonst verschwände eine Datei, deren Prüfung zwischen
beiden Abfragen fertig wird. Unbekannte Entscheidungen verwirft das Portal-DTO.

## Suche

Version 0.3 sucht in der Inbox ausschließlich Metadaten. Im Portal sind dies
Betreff und der bereits sichtbare Mandantenname; interne DATEV-/Addison-
Kennungen sind ausdrücklich ausgeschlossen. Die Staff-Suche darf diese
Kanzleikennungen innerhalb ihres unveränderten Mandantenzugriffs zusätzlich
verwenden. Topic, Status, Attention und Zuständigkeit dienen als Filter. Der
einzige Inbox-Trigramindex liegt auf dem Thread-Betreff.
Es gibt keinen Trigram-/GIN- oder sonstigen globalen Inhaltsindex auf
`PortalInboxMessage.body`, Anlagenbytes, OCR-Ausgaben oder Scannerdiagnosen.

Unter RLS darf PostgreSQL `ILIKE` nicht als Indexbedingung nutzen (nicht
LEAKPROOF) und liest den ganzen Bestand der Kanzlei. Bis Dezember 2026 liefen dabei
auch die Policy-Funktionen je Zeile (rund 0,5 ms), seither einmal je Abfrage. Die
tenantweite Staff-Suche wählt deshalb zuerst Kandidaten über den
Betreff-Trigramindex und die Mandantenfelder aus
(`app.portal_inbox_staff_search_candidates_v2`, SECURITY DEFINER, Tenant und
Bearbeiter für „Meine Arbeit“ nur aus dem Kontext, dasselbe Muster wie
`containsIgnoringCase`: Suchbegriffe gelten wörtlich). Die Funktion wendet dieselben Listenfilter an (Thema, Status, Zug,
Arbeitsbereich, aktives Mandat), liefert nur Threads, die die Staff-Policy
sichtbar macht, und davon die 500 jüngsten (letzte Aktivität, dann ID); gibt
es mehr, meldet sie einen Überlauf. Danach lädt die Liste genau diese IDs in
einer Abfrage unter RLS mit allen Filtern (`server/inbox/search.ts`,
`server/inbox/queries.ts`); die Zählung ist damit auf 500 begrenzt. Geblättert
wird per Keyset (`cursor=<Millisekunden>_<Thread-ID>`, „Ältere“ und „Erste
Seite“) statt über Seitenzahlen. Bei Überlauf zeigt die Liste „Mehr als 500
Treffer – Suche verfeinern“ und am Ende der 500 Treffer denselben Hinweis statt
„Ende“; ältere Treffer fehlen also nie stillschweigend. Messung (Welle 15,
100.000 Threads, 30.000 Treffer): vorher 114 s für Zählung und Seite, jetzt
0,3–0,9 s je Seite. Die Liste ohne Suchbegriff zählt und blättert unverändert
über Seitenzahlen unter RLS.

Die Portalsuche läuft ebenso zweistufig: Unter RLS durchlief vorher jede
Thread-Zeile des Mandanten die Kontakt-Policy, bevor `ILIKE` filtern durfte
(30.000 Threads eines Mandanten: rund 2 s je Suche).
`app.portal_inbox_contact_search_candidates` (SECURITY DEFINER) bindet Tenant
und Kontakt an den Kontext und leitet den Mandanten ausschließlich aus dem
Kontakt ab, mit denselben Bedingungen wie die Kontakt-Policy (aktiver Kontakt,
aktives Mandat, Nachrichtenfach an). Sie sucht nur Betreff und eigenen
Mandantennamen mit Thema-, Status- und Zug-Filter und liefert die 500 jüngsten
Treffer. Die Liste prüft genau diese IDs unter RLS mit dem unveränderten Filter
und blättert wie bisher über Seitenzahlen (25 je Seite), jetzt innerhalb dieser
Treffer; bei mehr als 500 zeigt das Portal denselben Hinweis. Ein Portalnutzer
erhält damit nie Threads anderer Mandanten oder Tenants. Der Betreff-
Trigramindex bleibt: Staff- und Portalsuche nutzen ihn für seltene Begriffe.

Treffer-, Zähler- und Detailabfragen müssen dieselben RLS-, Feature-, Kontakt-,
Permission- und Mandantenzugriffsgates verwenden. Ein Deep-Link prüft die
Autorisierung erneut. Suchbegriffe gehören nicht in Audit, Notification oder
gewöhnliche Applikationslogs.

## Benachrichtigungen

Portalakteure dürfen keine generische Notification mit frei gesetztem Titel,
Body oder Link schreiben. Der write-only DB-Pfad
`app.notify_portal_inbox_activity(tenant, thread, staff)` leitet Scope und
Inhalt serverseitig ab:

- Kind `PORTAL_INBOX_ACTIVITY`
- Titel `Neue Mandantenpost`
- kein Body
- Link `/staff/inbox/{threadId}`
- Ressource `portal_inbox_thread`

Empfänger benötigen zum Erstell- und Lesezeitpunkt das Inbox-Recht sowie den
aktuellen Mandantenzugriff. Diese interne Notification ist keine
Eingangsbestätigung an den Mandanten.

Eine Kanzleiantwort erzeugt nach dem Nachrichten-Commit einen neutralen
E-Mail-Hinweis an alle aktiven, bestätigten und benachrichtigungsbereiten
Kontakte des Mandanten. Vor dem externen Versand wird unter einem
nachrichtenbezogenen Advisory-Lock ein dauerhafter Audit-Claim geschrieben.
Parallele Replays versenden dadurch nicht doppelt. Totalfehler ohne möglichen
Provider-Side-Effect sind sichtbar wiederholbar; Claim, Teilzustellung oder ein
unklarer Provider-Throw bleiben konservativ manuell zu klären. Der Staff-Verlauf
zeigt an einer Kanzleiantwort „Erneut senden", solange ihr jüngster
Journaleintrag ein solcher sicher wiederholbarer Fehlschlag ist; die Action
prüft denselben Journalstand unter dem Lock erneut (Review-Entscheidung C1).
Der interne Hinweis `SYSTEM_MAIL_FAILED` hängt am Verlauf. Der Mailtext nennt die
Adresse allein auf einer Zeile: Der Mailrenderer verlinkt nur nackte Adressen und
kennt keine Markdown-Links.

## Audit-Gates

Fachliche Schreibpfade sollen Ereignisse für mindestens Batch-Erstellung und
-Verwerfen, Thread-/Nachrichtenerstellung, Annahme, Ablehnung,
Status-/Zuständigkeitsänderungen und erfolgreich geöffnete Downloadstreams
erzeugen. Das Downloadereignis heißt deshalb
`portal_inbox.attachment_download_stream_opened` und behauptet nicht, dass ein
Client den gesamten Response-Body empfangen hat. Die
Auditdaten dürfen nur pseudonyme IDs, kanonische Statusmerkmale und technische
Zähler enthalten. Ungeeignet sind insbesondere Nachrichtentext, Betreff,
Originaldateiname, Mandantenname, Suchbegriff, Scannerdiagnose oder ein freier
Ablehnungstext.

DB-Trigger schützen Invarianten, beweisen aber nicht, dass jeder fachliche
Call-Site sein Auditereignis geschrieben hat. Action-/Service-Tests müssen
deshalb Write und Audit gemeinsam prüfen; ein Auditfehler darf nicht als
erfolgreiche Fachaktion ausgegeben werden.

## Retention und Bereinigung

Der 24-Stunden-Ablauf ist ein Produktdefault für offene, noch nicht abgesendete
Uploadentwürfe. Er ist keine gesetzliche Aufbewahrungsfrist. Der Inbox-Worker
behandelt abgelaufene Draft-Zeilen und nicht mehr referenzierte Bytes
fehlertolerant und ohne Cross-Tenant-Wirkung; ein Fehler in einer Kanzlei hält
die übrigen nicht auf, der Lauf endet danach als fehlgeschlagen. Sämtliche tenantgebundenen Reads
und Writes laufen dabei in einem `SYSTEM`-Tenant-Kontext. Er setzt den Status
und übergibt Object-Store-Bereinigungen idempotent an das gemeinsame Orphan-
Journal. Bereits journalisierte Identitäten werden unabhängig vom späteren
Orphan-Bereinigungsstatus vor dem Cleanup-Limit ausgeschlossen und können den
Arbeitsbatch nicht aushungern. Der Draft-Pfad journalisiert nach 24 Stunden auch
bereits `CLEAN` finalisierte `PENDING_REVIEW`-Anlagen, jedoch nur bei
`message_id IS NULL` und einem `EXPIRED`- oder `DISCARDED`-Batch. Damit bleiben
`CONSUMED`-Batches und abgesendete, ungeprüfte Eingänge vollständig außerhalb
der automatischen Bereinigung. Findet die eindeutige Storage-Recovery bei einem
mindestens 24 Stunden alten, terminalen PENDING-Draft keine Bytes, entfernt
dieselbe Tenant-Transaktion ausschließlich die nie abgesendete Intent-Zeile und
schreibt einen inhaltsfreien Auditnachweis. DB- und Object-Store-Ergebnis
behalten damit einen nachprüfbaren Kompensationspfad.

Abgelehnte oder blockierte Staging-Bytes verbleiben als technischer Default
sieben Tage in Quarantäne und werden danach idempotent über das Storage-Orphan-
Journal zur Löschung vorgemerkt. Dieser Wert ist keine gesetzliche Frist.
Fehlt einem Journal aus einem unterbrochenen Commit noch die konkrete
Objektversion, muss der gemeinsame Orphan-Worker zuerst genau eine Hash- und
Größen-identische Version recovern und deren ID am Journal binden; bei Dateien aus der
Zeit, als `general` nicht versioniert war, ist das die Null-Version (ID `null`). Erst danach
darf er versionsgenau löschen und `DELETED` protokollieren; fehlende oder
mehrdeutige Nachweise bleiben als Fehler offen.
Für abgesendete Nachrichten ist ein Kanzleiwert konfigurierbar; seine
organisatorische Dokumentation ist Aktivierungsvoraussetzung, eine automatische
Nachrichtenlöschung ist im aktuellen Entwicklungsstand bewusst nicht aktiv. Eine angenommene
Anlage folgt nach ihrer Klassifikation ausschließlich den bestehenden
Dokument- und Object-Lock-Regeln.

Mandatsende oder Anonymisierung sperren neue Inbox-Nutzung sofort. Die
anschließende Behandlung bereits abgesendeter Inhalte darf nicht pauschal aus
dem Portalzugriffsgate abgeleitet werden; sie gehört in das geprüfte
Lösch-/Übergabeverfahren.

## Technische Nachweise und offene Gates

Nachgewiesen:

- Prisma-Validierung und Client-Generierung
- Migrationen mit getrennten Enum- und Nutzungsschritten
- ENABLE/FORCE RLS, Policies und Fremdschlüssel über Tenant und Mandant
- private Drafts, mandantenweite abgesendete Threads und aktiver Kontakt
- Staff-Permission plus Mandantenzugriff und sofortiger Rechteentzug
- Hash-/Manifest-/Idempotenz-/Status-/Dokumentannahme-Gates
- Safe-Projection für `REJECTED`, fail-closed Download und verborgenes `BLOCKED`
- write-only interne Notification ohne Portal-Freitexte
- HTTP-/Action-/DTO-Verträge für Portal und Staff
- Scanner-/Commit-Wiederaufnahme und Orphan-Kompensation
- atomarer Abbruch einer unvollständigen Annahmereservierung einschließlich
  Scope-/Hash-/Mehrversions- und Commit-vs-Reject-Nachweis
- tenantgebundener Ablaufworker für Drafts und Staging-Quarantäne ohne
  Orphan-Starvation sowie mit atomarem Nachweis fehlender PENDING-Intents
- neutrale E-Mail-Zustellung mit sichtbarem, kontrolliertem Retry
- Parallelitäts- und Retry-Fälle über Datenbank- und Servicegrenze
- skip-freier Portal-/Staff-Inbox-E2E mit 320-Pixel- und Axe-Prüfung
- Senden und Antworten mit Anlagen, Verwerfen, Ablauf, Zuweisungsverlust,
  Fortsetzen einer Annahme und abgelehnter E-Mail-Hinweis gegen PostgreSQL als
  `taxtronik_app` (Object Store und Mailserver ersetzt)
- Senden, Antworten und Übernehmen mit Anlagen im Browser gegen ClamAV,
  SeaweedFS und PostgreSQL (`18-portal-inbox.spec.ts`)

Vor Produktivfreigabe offen oder separat nachzuweisen:

- reale ClamAV-, SMTP- und Object-Store-Abnahme in der Zielumgebung
- manuelle Accessibility-Abnahme
- fachlich beschlossene Retention, Reason-Code-Liste und Betriebsorganisation

`pnpm fachkatalog:check` und `pnpm fachkatalog:diff` validieren ausschließlich
Katalogstruktur und Nachweisdrift. Sie sind keine professionelle Freigabe.
