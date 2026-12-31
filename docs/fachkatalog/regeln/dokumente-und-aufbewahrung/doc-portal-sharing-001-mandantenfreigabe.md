---
id: DOC-PORTAL-SHARING-001
title: Dokumente im Portal nur nach ausdrücklicher Mandantenfreigabe ausliefern
domain: dokumente-und-aufbewahrung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Mandatsorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Portal-Download und -Vorschau verlangen Session-Mandant, explizite
    Freigabe, nicht gelöschtes Dokument und eine saubere finalisierte neueste Version; unsichere
    Dateitypen werden nicht inline auf der App-Origin gerendert.
sources:
  - kind: product_documentation
    citation: Benutzerhandbuch Dokumente, Freigabe und Mandantenportal
    path: docs/anwenderdoku/dokumente.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Technische Modulbeschreibung Dokumentenarchiv, Zugriff und Auslieferung
    path: docs/development/module/dokumentenarchiv.md
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/server/documents/delivery-readiness.ts
  - apps/web/src/server/documents/delivery.ts
  - apps/web/src/app/portal/(protected)/steuer/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
  - packages/db/prisma/migrations/20260831190000_document_payroll_access/migration.sql
  - apps/web/src/app/api/portal/documents/[id]/download/route.ts
  - apps/web/src/app/api/portal/documents/[id]/preview-url/route.ts
  - apps/web/src/app/api/staff/documents/[id]/preview-url/route.ts
  - apps/web/src/app/staff/(protected)/documents/actions.ts
  - apps/web/src/server/storage/preview-mime.ts
  - apps/web/src/lib/datei-csp.ts
  - apps/web/src/components/document-preview.tsx
  - apps/web/src/components/document-preview-kind.ts
  - apps/web/src/app/portal/(protected)/documents/page.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
  - apps/web/src/server/inbox/accept-attachment.ts
  - apps/web/src/server/inbox/attachment-delivery.ts
  - apps/web/src/server/inbox/queries.ts
  - packages/db/prisma/migrations/20260901001000_portal_inbox/migration.sql
  - packages/db/prisma/migrations/20260901006000_portal_inbox_resume_and_routing/migration.sql
  - apps/web/src/server/tcms/abruf/auslieferung.ts
  - apps/web/src/server/tcms/portal/anlagen.ts
  - packages/db/prisma/sql/functions/app.portal_document_is_poa(uuid).sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - apps/web/src/server/documents/__tests__/delivery.test.ts
  - apps/web/src/server/documents/__tests__/delivery-readiness.test.ts
  - apps/web/src/server/actions/__tests__/doppelter-aufruf-db.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx
  - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
  - apps/web/src/server/storage/__tests__/preview-mime.test.ts
  - apps/web/src/__tests__/route-csp-erreicht-browser.test.ts
  - apps/web/src/__tests__/datei-routen-csp.test.ts
  - apps/e2e/tests/35-dateivorschau.spec.ts
  - apps/web/src/components/__tests__/document-preview-security.test.ts
  - apps/web/src/components/__tests__/document-preview-text.test.tsx
  - apps/web/src/app/portal/(protected)/__tests__/list-ux.test.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/antwort-dokument-db.test.tsx
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment.test.ts
  - apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts
  - apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts
  - apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-db.test.ts
  - apps/web/src/server/tcms/__tests__/abruf.test.ts
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
  - apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts
  - packages/db/src/__tests__/angriff-kontakt-dokumente.test.ts
  - packages/db/src/__tests__/angriff-kontakt-anlegen.test.ts
feature_refs:
  - docs/anwenderdoku/dokumente.md
related_rules:
  - ACCESS-STAFF-PERMISSION-001
  - DOC-VERSION-IMMUTABILITY-001
  - PORTAL-INBOX-SUBMISSION-001
tags:
  - portal
  - freigabe
  - dokumentzugriff
---

# DOC-PORTAL-SHARING-001 — Dokumente im Portal nur nach ausdrücklicher Mandantenfreigabe ausliefern

## Kurzfassung

Ein von Mitarbeitern geführtes Dokument ist im Mandantenportal nur sichtbar
und abrufbar, wenn es dem Session-Mandanten gehört, nicht soft-gelöscht ist
und ausdrücklich freigegeben wurde. Download und Vorschau erzwingen dieselben
Filter. Die technische Freigabe entscheidet nicht, ob eine Herausgabe
fachlich, berufsrechtlich oder datenschutzrechtlich zulässig ist.

## Wann gilt die Regel?

Die Regel gilt für Portal-Downloads und -Vorschauen sowie für das Setzen oder
Zurückziehen der Staff-Freigabe. Kanzleiinterne Dokumente ohne Mandantenbezug
können nicht freigegeben werden. Selbst durch einen Portal-Kontakt hochgeladene
Dateien können in anderen Uploadpfaden als bereits geteilt angelegt werden;
der Abruffilter bleibt gleich.

## Benötigte Angaben

- authentifizierte Portal-Session mit Tenant, Kontakt und Mandant
- Dokument-ID und Mandantenzuordnung
- nicht gesetztes Soft-Delete
- gesetzter Freigabezeitpunkt
- neueste Dokumentversion mit `scanStatus: CLEAN` und vorhandenem `scanCompletedAt`
- gespeicherter Typ dieser Version und effektiv ausgelieferter MIME-Typ

## Entscheidungslogik

| Wenn                                                                           | Dann                                                   | Begründung                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------- |
| keine Portal-Session besteht                                                   | mit 401 ablehnen                                       | Authentifizierung fehlt                                 |
| ID ungültig oder Filter trifft nicht                                           | 404 liefern                                            | keine Existenzinformation über fremde/private Dokumente |
| Mandant, Freigabe, Löschstatus und Abschlussstatus der neuesten Version passen | neueste Version laden und Abruf auditieren             | ausdrücklicher Zugriffsscope                            |
| Staff will kanzleiinternes Dokument freigeben                                  | Aktion blockieren                                      | kein Portal-Empfänger                                   |
| Staff setzt oder entzieht Freigabe                                             | Mandantenzugriff erneut prüfen und Ereignis auditieren | sensible Zustandsänderung                               |
| der gewünschte Stand schon besteht                                             | Erfolg melden, nichts ändern und nichts protokollieren | Zeit und Person der ersten Freigabe sind der Nachweis   |
| MIME ist nicht inline-sicher                                                   | `attachment` und `application/octet-stream` erzwingen  | kein aktiver Inhalt auf der App-Origin                  |
| Vorschau ist `text/plain`                                                      | zusätzlich CSP `sandbox` setzen                        | Defense in Depth gegen Sniffing                         |

## Ausnahmen und Grenzfälle

Die Filter schützen nur den technischen Portalzugriff. Sie prüfen nicht, ob
ein Dokument Daten anderer Personen enthält, ob der ausgewählte Kontakt zur
Kenntnisnahme berechtigt ist oder ob eine fachliche Schlusskontrolle erfolgt
ist. Die Freigabe wirkt auf Mandantenebene; eine feinere Freigabe für einzelne
Kontakte ist nicht Bestandteil dieser Regel.

## Beispiele

### Normalfall

Ein Mitarbeiter gibt einen nicht gelöschten Bescheid für den zugeordneten
Mandanten frei. Ein authentifizierter Kontakt dieses Mandanten kann die neueste
Version herunterladen; der Abruf wird protokolliert.

### Grenzfall

Ein Kontakt kennt die UUID eines privaten Dokuments desselben Tenants, das
aber einem anderen Mandanten gehört oder nicht freigegeben ist. Download und
Vorschau liefern 404 und lesen keine Bytes aus dem Object Store.

## Umsetzung in TaxTronik

Der gemeinsame Ladepfad verlangt an der neuesten Version `CLEAN` und einen
vorhandenen Abschlusszeitpunkt. `PENDING`, Fehler-/Quarantänestatus oder ein
fehlender Zeitpunkt führen vor Audit und Storage zu 404. Auch eine frühere
saubere Version öffnet diesen Abruf nicht. Das gilt für Preview-Metadaten und
den separat angefragten Byte-Stream; eine vorher erhaltene Preview-URL umgeht
die erneute Prüfung nicht.

Die Freigabe einer Steuererklärung oder eines Bescheids ist nicht die Freigabe
des verknüpften PDF. Die Portalseite **Steuer** verlinkt ein PDF nur, wenn sein
Abruf nach diesen Regeln gelingt. Beim Freigeben einer Erklärung nennt die
Kanzleiansicht den Grund, falls das PDF im Portal nicht abrufbar ist.
Das Speichern einer bestehenden Erklärung bezieht sich auf den angezeigten Stand.
Hat eine andere Person sie inzwischen geändert, lehnt der Server das Speichern ab;
zuvor setzte ein länger geöffnetes Formular neuere Beträge und die Notiz für den
Mandanten ohne Meldung zurück. Geprüfte Bescheide zeigt die Portalseite nach
dem Vorzeichen des erfassten Betrags als Nachzahlung oder Erstattung; zuvor stand
eine Erstattung dort als negative Nachzahlung.

Die Antwort auf eine Anforderung nimmt nur ein freigegebenes, nicht gelöschtes
Dokument des Mandanten an, und die Anforderungsseite nennt dessen Titel nur, solange
das so bleibt. Bis zum 28. Dezember 2026 prüfte beides nur den Mandanten: Wer die ID
eines internen Dokuments des eigenen Mandanten kannte, konnte dessen Titel lesen,
nicht aber den Inhalt.

Bei akzeptierten Inbox-Anlagen gilt dieselbe Abschlussprüfung für die neueste
Version des verknüpften Archivdokuments. Der frühere saubere Staging-Status
allein öffnet keinen Download einer inzwischen gesperrten Archivfassung.
Vorhandene S3-Version-IDs werden bei Staging- und Archivabrufen weitergegeben
(`DOC-VERSION-IMMUTABILITY-001`).

Nachtrag 29. Dezember 2026 (ungeprüfter Entwurf): Der Verlauf im Nachrichtenfach bietet eine
übernommene Anlage nur an, solange ihr Dokument freigegeben und nicht gelöscht ist. Zuvor blieb der
Link nach dem Entzug der Freigabe stehen und endete mit „nicht gefunden“.

Nachtrag 30. Dezember 2026 (ungeprüfter Entwurf): Dokument und Steuererklärung behalten Zeit und
Person einer Freigabe, bis jemand sie entzieht. Das gilt auch für schon freigegebene Dokumente in
einer Sammelfreigabe und für Uploads des Mandanten, bei denen keine freigebende Person steht. Zuvor
ersetzte jeder weitere Aufruf beides und schrieb einen zweiten Eintrag. So überschriebene Angaben
berichtigt die Anwendung nicht; die einzelnen Freigaben stehen im Prüfprotokoll.

Beide Portal-Routen filtern in der tenantgebundenen Transaktion auf
`clientId`, `deletedAt: null` und `sharedWithClientAt != null`. Die Staff-
Action erlaubt die Freigabe nur nach aktuellem Mandantenzugriff und auditiert
Freigabe sowie Entzug. `preview-mime.ts` normalisiert Typen, begrenzt Inline-
Rendering auf eine Positivliste und setzt sichere Disposition-/CSP-Header. Die CSP
kommt auf den Vorschauwegen allein vom Route Handler (`lib/datei-csp.ts`): Der Proxy setzt
seine dort nicht, weil Next eine vorhandene Kopfzeile nicht ersetzt. Jede Antwort dieser Wege
trägt eine CSP, ohne `sandbox` eine, die Skripte und Nachladen verbietet. Die
Vorschau zeigt Textdateien als reinen Text; für Dateien ohne Darstellung bietet
die Dokumentliste nur den Download an. Ob ein Dokument ohne gespeicherten Typ eine Vollmacht
und damit eine PDF ist, beantwortet im Portal `app.portal_document_is_poa`, weil ein Kontakt
nur Vollmachten liest, die er selbst unterzeichnet. Zu Dokumenten, die er nicht öffnen darf,
antwortet die Funktion wie zu unbekannten.

Neue personalbezogene Archivartefakte können zusätzlich requiresPayrollAccess
tragen. Dieses Merkmal ist nicht nachträglich herabsetzbar. Die allgemeine
Portalfreigabe ist dafür gesperrt; auch Dokumentversionen, Suche und direkte
Dokumentbenachrichtigungen unterliegen der zusätzlichen Datenbankpolicy.
Der allgemeine Download verlangt aktuelle PAYROLL_MANAGE-Rechte. Bestehende
Archive werden nicht rückwirkend umklassifiziert. Eigene Arbeitnehmer- und
Arbeitgeberausgaben verwenden ihre gesonderten Lohnzugänge.

Eine Inbox-Staging-Anlage ist vor der ausdrücklichen Annahme kein `Document`.
Bei Annahme prüft die Datenbank Tenant, Mandant, Hash, Scannerstatus und
Dokumentversion. Die Annahme selbst ist die ausdrückliche Staff-Entscheidung:
Sie verlangt Titel und aktiven Dokumenttyp, leitet Schutzstufe, Storage und
Retention ausschließlich daraus ab und gibt das vollständig persistierte
Dokument anschließend auf Mandantenebene frei. Vor Abschluss der Übernahme
bleibt es privat; abgelehnte oder blockierte Staging-Bytes sind kein
Portal-Dokument und bleiben nicht downloadbar. Zusätzliche Schutzregeln des
gewählten Dokumenttyps, insbesondere für Personalunterlagen, bleiben wirksam.

Anlagen, die Kontakte im Tax-CMS-Bereich des Portals hochladen (Kontrollaufgabe,
Ereignismeldung), legt `server/tcms/portal/anlagen.ts` wie jeden Portal-Upload
am Sitzungsmandanten ab und gibt sie für den Mandanten frei; das Tax-CMS
erhält nur einen Verweis. Abrufe zu solchen Verweisen liefert
`server/tcms/abruf/auslieferung.ts` ausschließlich über die
Dokumentauslieferung mit denselben Portalregeln (Sitzungsmandant,
freigegeben, nicht gelöscht, sauber) und nur bei gleichem SHA-256 und gleicher
Größe aus.

Ungeprüfter Entwurf (29. Dezember 2026): Ein Dokument, das ein Kontakt anlegt, ist in der
Datenbank ein Portal-Upload oder die Ausgabe eines Belegassistenten. Freigabevermerke des
Personals, Ordner, Arbeitsschritt, Analyse und Löschangaben bleiben leer. Danach ändert der
Kontakt nur den Dateinamen am Beleg eines offenen Formulars; die Freigabe setzt er nur für
Ausgaben eines Belegassistenten.

## Bekannte Abweichungen und Grenzen

Keine bekannte technische Abweichung innerhalb des beschriebenen
Mandanten-, Freigabe-, Lösch- und MIME-Filters. Nicht umgesetzt sind eine
kontaktindividuelle Dokumentfreigabe, eine inhaltliche Drittpersonenprüfung,
ein fachliches Freigabeformular und der Nachweis, dass der Empfänger das
Dokument tatsächlich zur Kenntnis genommen hat.

## Fachliche Prüffragen

- Genügt die Freigabe auf Mandantenebene oder werden Kontaktgruppen benötigt?
- Welche fachliche Kontrolle muss vor der Freigabe dokumentiert werden?
- Wie werden Dokumente mit Daten Dritter oder vertraulichen Teilinhalten behandelt?
- Welche Abruf- oder Kenntnisnahmenachweise sind organisatorisch erforderlich?

## Technische Nachweise

Der Portal-Routentest prüft den vollständigen Freigabe-, Mandanten- und
Soft-Delete-Filter für Download und Vorschau sowie 404 ohne Bytezugriff.
Er prüft außerdem unvollständige oder gesperrte neueste Versionen trotz
vorhandenem früherem sauberem Stand, jeweils ohne Audit und Storage-Zugriff.
MIME-Tests belegen Positivliste, Attachment-Fallback und CSP-Sandbox.
`route-csp-erreicht-browser.test.ts` überträgt die Antwort mit dem Schritt von Next über einen
HTTP-Server und liest die CSP beim Empfänger, `datei-routen-csp.test.ts` prüft alle Route Handler:
keiner ohne CSP, keiner mit einer eigenen, die der Proxy verdeckt. `35-dateivorschau.spec.ts`
zeigt Text, Bild, PDF und das Dokument zum Signaturlink im Browser. Die Tests
bewerten keine Dokumentinhalte und keine fachliche Freigabeentscheidung.
`freigabe-db.test.ts` vergleicht für Erklärung und Bescheid den Link der
Portalseite mit dem Ergebnis der echten Download-Route (nicht freigegeben,
freigegeben, gelöscht, Prüfung läuft).
`doppelter-aufruf-db.test.ts` gibt Dokument und Steuererklärung zweimal frei und entzieht zweimal,
nacheinander und gleichzeitig, und nimmt schon freigegebene Dokumente in eine Sammelfreigabe auf.
`antwort-dokument-db.test.tsx` prüft Annahme und Anzeige an einer Portalantwort.
`accept-attachment-db.test.ts` prüft Link und Abruf einer übernommenen Anlage vor und nach dem
Entzug der Freigabe, `portal-flow-db.test.ts` den Abruf durch andere Kontakte.
Die Inbox-Delivery-Regression belegt die Version-ID-Weitergabe und die erneute
Scanstatusprüfung akzeptierter Dokumente für Staff und Portal.
