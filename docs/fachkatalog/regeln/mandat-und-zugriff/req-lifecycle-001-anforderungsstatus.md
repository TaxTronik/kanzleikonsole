---
id: REQ-LIFECYCLE-001
title: Mandantenkanal einer Anforderung kontrolliert schließen und wieder öffnen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiprozesse
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Portalantworten und Formularabgaben sind nur bei OPEN oder IN_PROGRESS
    möglich. Solange ein verknüpftes Formular nicht abgegeben ist, bleibt die
    Anforderung trotz Antwort offen. Mitarbeiter können offene, laufende oder beantwortete Vorgänge
    schließen und RESPONDED oder CLOSED auditierbar wieder auf OPEN setzen;
    CANCELLED bleibt terminal.
sources:
  - kind: product_documentation
    citation: Feature-Katalog, Anforderungen und Wiedereröffnung
    path: FEATURES.md
    checked_at: '2026-08-24'
    primary: true
code_refs:
  - apps/web/src/server/requests/list-filters.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets.tsx
  - apps/web/src/app/portal/(protected)/requests/page.tsx
  - apps/web/src/server/requests/client-response.ts
  - apps/web/src/server/requests/response-hints.ts
  - apps/web/src/server/requests/close.ts
  - apps/web/src/app/staff/(protected)/requests/bulk-actions.ts
  - apps/web/src/app/staff/(protected)/interactions/actions.ts
  - apps/web/src/server/n8n/operations.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
  - apps/web/src/app/portal/(protected)/dashboard/page.tsx
  - apps/web/src/server/portal/rejected-answer.ts
  - apps/worker/src/jobs/upload-abschluss.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - apps/web/src/components/requests/new-request-form.tsx
  - apps/web/src/components/datetime-picker.tsx
  - apps/web/src/lib/fmt.ts
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - apps/web/src/components/__tests__/berlin-form-defaults.test.tsx
  - apps/web/src/app/staff/(protected)/requests/__tests__/list-pagination.test.tsx
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/my-work-basket.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/page.test.tsx
  - apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts
  - apps/web/src/server/requests/__tests__/form-hint-db.test.ts
  - apps/web/src/server/requests/__tests__/close-db.test.ts
  - apps/web/src/app/staff/(protected)/requests/__tests__/bulk-actions.test.ts
  - apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts
  - packages/db/src/__tests__/angriff-kontakt-vorgaenge.test.ts
  - packages/db/src/__tests__/angriff-kontakt-spalten.test.ts
  - apps/web/src/app/portal/(protected)/forms/__tests__/formularsperre-db.test.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/antwort-dokument-db.test.tsx
  - apps/web/src/server/portal/__tests__/rejected-answer.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
  - apps/e2e/tests/34-abgewiesene-datei.spec.ts
feature_refs:
  - FEATURES.md
related_rules:
  - TAX-NOTICE-DECISION-001
  - CLIENT-FEEDBACK-001
  - REQ-INTERNAL-COMMENT-001
  - FORM-PRESUBMIT-UPLOAD-001
  - ACCESS-CLIENT-MODE-001
tags:
  - anforderung
  - lifecycle
  - wiedereröffnung
---

# REQ-LIFECYCLE-001 — Mandantenkanal einer Anforderung kontrolliert schließen und wieder öffnen

## Kurzfassung

Eine mandantensichtbare Antwort oder Formularabgabe ist nur möglich, solange
die Anforderung `OPEN` oder `IN_PROGRESS` ist. Eine erfolgreiche
Mandantenantwort führt zu `RESPONDED`, sofern kein verknüpftes Formular mehr
aussteht; Kanzleimitarbeiter können den Vorgang
schließen oder aus `RESPONDED`/`CLOSED` wieder öffnen. Interne Kommentare
folgen einer getrennten Regel.

## Wann gilt die Regel?

Die Regel gilt für einzelne Portalantworten, verknüpfte Formularabgaben sowie
staffseitiges Schließen und Wiederöffnen. Sie legt keine fachliche Frist fest
und entscheidet nicht, ob die erhaltene Antwort inhaltlich vollständig ist.

## Benötigte Angaben

- Anforderung, Tenant und Mandant
- aktueller Status
- Portal-Kontakt oder berechtigter Mitarbeiter
- gegebenenfalls verknüpfte Formular-Submission
- gegebenenfalls verknüpftes GwG-Identitätsdokument

## Entscheidungslogik

| Wenn                                                           | Dann                                                                       | Begründung                                    |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------- |
| Portalantwort bei OPEN/IN_PROGRESS                             | Antwort speichern und Status atomar auf RESPONDED setzen                   | Mandantenkanal ist offen                      |
| Antwort bei OPEN/IN_PROGRESS, Formular noch nicht abgegeben    | Antwort speichern, Kanzlei benachrichtigen, Status beibehalten             | die verlangten Angaben fehlen noch            |
| Formular ausstehend, Modul Formulare ausgeschaltet             | Antwort speichern und Status auf RESPONDED setzen                          | das Formular ist für Mandanten nicht nutzbar  |
| Antwort per E-Mail (n8n)                                       | wie die Portalantwort behandeln, auch mit ausstehendem Formular            | ein Vorgang, eine Regel                       |
| Formular wird bei OPEN/IN_PROGRESS abgegeben                   | Submission auf SUBMITTED und alle gebundenen Requests auf RESPONDED setzen | ein gemeinsamer Abschluss                     |
| Portalaktion bei RESPONDED/CLOSED/CANCELLED                    | Schreiben verweigern                                                       | Mandantenkanal ist geschlossen                |
| Mitarbeiter schließt OPEN/IN_PROGRESS/RESPONDED                | Status per exaktem CAS auf CLOSED setzen und auditieren                    | kontrollierter Abschluss                      |
| Abschluss trifft auf CLOSED/CANCELLED                          | Status, Zeitpunkt und Person unverändert lassen, nichts auditieren         | der frühere Abschluss gilt                    |
| Mitarbeiter öffnet RESPONDED oder CLOSED                       | Status per CAS auf OPEN setzen und Abschlussfelder leeren                  | dokumentierte Wiederaufnahme                  |
| Status CANCELLED                                               | nicht wieder öffnen                                                        | terminaler Produktstatus                      |
| aktiver GwG-Nachfolger zum selben Identitätsdokument existiert | Wiederöffnung verweigern                                                   | parallelen aktiven Nachweisvorgang verhindern |

## Ausnahmen und Grenzfälle

Eine staffseitige sichtbare Antwort ist ebenfalls nur aus OPEN/IN_PROGRESS
zulässig und hält den Status `IN_PROGRESS`. Ein bereits `SUBMITTED` oder
`REVIEWED` markiertes Formular wird durch Reopen nicht zurückgesetzt. Alte
Bestände ohne eindeutigen Formular-Rücklink werden fail-closed über alle
gefundenen verknüpften Requests geprüft.

Persönliche Bescheid- und Feedbackanfragen verwenden einen gesonderten,
kontaktgebundenen Antwortkanal. Der generische Portalpfad leitet dorthin weiter
und darf keine Antwortrechte anderer Kontakte eröffnen. Der Mailweg lehnt sie für
jeden Absender ab. Eine geschlossene
Anforderung sperrt auch diese persönliche Antwort; eine generische Wiederöffnung
setzt eine bereits abgegebene oder widerrufene Interaktion nicht zurück.
Sichtung und Widerruf wirken auch, wenn die Anforderung schon geschlossen oder
abgebrochen ist; deren Stand bleibt dann unverändert.
Sichtung beziehungsweise Widerruf schließen nur den Request, niemals eine
Rechtsfrist. Umsetzung und Nachweise: `docs/development/module/workflow-expansion.md`,
`packages/db/src/__tests__/workflow-expansion.test.ts`.

## Beispiele

### Normalfall

Der Mandant antwortet auf eine offene Anforderung. Status und Antwort werden
in derselben Transaktion gespeichert; der Vorgang steht anschließend auf
`RESPONDED`. Nach Prüfung schließt ein Mitarbeiter ihn auf `CLOSED`.

### Grenzfall

Eine geschlossene Anforderung ist mit einem noch nicht abgesendeten Formular
verbunden. Die Kanzlei öffnet die Anforderung wieder; das PENDING-/DRAFT-
Formular ist wieder bearbeitbar. Ein bereits abgesendetes Formular bleibt
unverändert. Löscht die Aufbewahrung die geschlossene Anforderung, bleibt das nicht
abgesendete Formular gesperrt.

## Umsetzung in TaxTronik

Portal und Mailweg nehmen Antworten über `acceptClientResponseTx` entgegen
(Nachtrag 22. Dezember 2026, ungeprüfter Entwurf). Die Funktion sperrt die
Anforderung und prüft, ob über eine der beiden Verknüpfungen noch ein Formular
`PENDING` oder `DRAFT` ist. Dann bleibt der Status, und das Portal erklärt, dass die
Anforderung bis zum Absenden des Formulars offen bleibt. Zuvor schloss eine
Rückfrage den Vorgang und sperrte das Formular. Das Ereignis `request.responded`
entsteht auf beiden Wegen erst mit dem Wechsel auf `RESPONDED`.

Ist das Modul Formulare ausgeschaltet, kann der Mandant das Formular nicht öffnen.
Die Portalseite zeigt es dann nicht an, und die Nachricht beantwortet die
Anforderung. Schließt die Kanzlei eine Anforderung, einzeln oder gesammelt, sind
die Hinweise zur Antwort, zum abgegebenen Formular und zu einer abgewiesenen Datei erledigt
(`ACCESS-NOTIFICATION-RECIPIENT-001`). Das gilt auch, wenn die Sichtung einer
Rückmeldung sie schließt oder das Abwählen einer Terminart sie abbricht. Ebenso beim
Wiederöffnen (ergänzt am 30. Dezember 2026, ungeprüfter Entwurf): Bliebe der Hinweis zur ersten
Antwort ungelesen stehen, meldete sich die nächste nicht. Der Hinweis auf eine nicht zugestellte
Mail bleibt dabei offen, denn zugestellt ist sie damit nicht.

Sammelabschluss und Sichtung schließen über `closeRequestsTx` und lesen den Status
erst unter der Zeilensperre (Nachtrag 22. Dezember 2026, ungeprüfter Entwurf).
Zuvor überschrieben beide einen gleichzeitigen oder früheren Abschluss, und die
Sichtung machte aus einer abgebrochenen Anforderung eine geschlossene.

Die Kennzahl „Offene Anforderungen“ umfasst die sichtbaren Anforderungen in
`OPEN` und `IN_PROGRESS`. Ihr Link öffnet die gemeinsame Statusauswahl „Offen
und in Bearbeitung“. Beim CSV-Export gilt dieselbe Auswahl.

Portal- und Staff-Actions verwenden Zeilensperren beziehungsweise
Compare-and-set-Updates, sodass paralleles Antworten, Schließen und Einreichen
nicht zu einem falschen Audit führt. Statuswechsel und Evidence-Einträge
liegen in Tenant-Transaktionen. Die GwG-Verknüpfung wird zusätzlich durch
einen partiellen Unique-Backstop geschützt.

Wählt die Kanzlei beim Anlegen einen Zieltermin, prüft die Action die Berliner
Ortszeit vor dem Schreiben. Ein unmöglicher Kalendertag oder eine fehlende
Stunde beim Wechsel auf Sommerzeit ergibt einen Feldfehler. In der doppelten
Herbststunde gilt für die Eingabe das spätere Vorkommen. Neuanlage,
Wiederholungsprüfung und Mandantenmail verwenden denselben Zeitpunkt.
Beim Anwenden einer Vorlage zählen die eingestellten Tage ab dem aktuellen
Berliner Kalendertag. Die Berliner Uhrzeit bleibt im Vorschlag erhalten. Fällt
sie in die fehlende Frühjahrsstunde, rückt der Vorschlag um eine Stunde vor.
Eine in Berlin gültige Uhrzeit bleibt auch dann im Feld bearbeitbar, wenn die
Zeitzone des Browsers diese Stunde überspringt.

Ungeprüfter Entwurf (30. Dezember 2026): Besteht eine Datei der Antwort oder des abgegebenen
Formulars danach die Virenprüfung nicht, bleibt die Anforderung `RESPONDED`. Die Kanzlei erhält
einen Hinweis, sieht den Stand an der Datei und öffnet die Anforderung wieder, wenn der Mandant sie
neu schicken soll (`DOC-UPLOAD-JOURNAL-001`). Bis dahin nennt das Portal die Anforderung nicht erledigt: Auf ihrer
Seite und in der Übersicht steht, dass die Datei abgewiesen und die Kanzlei informiert ist und dass
sie sich meldet, falls die Datei noch einmal gebraucht wird. Maßgeblich ist die letzte Nachricht,
dazu das Formular, solange nach seiner Abgabe keine Nachricht kam. Der Satz entfällt, sobald die
Kanzlei die Anforderung wieder öffnet oder schließt.

Ungeprüfter Entwurf (29. Dezember 2026): Ein Kontakt ändert an einer Anforderung in der Datenbank
nur den Status, und nur von `OPEN` oder `IN_PROGRESS` auf `RESPONDED`. Titel, Zieltermin,
Zuständigkeit und Abschluss bleiben der Kanzlei.

## Bekannte Abweichungen und Grenzen

Keine bekannte Abweichung im beschriebenen Statusworkflow. Der Workflow
bewertet weder fachliche Vollständigkeit noch Fristgerechtigkeit einer Antwort.

## Fachliche Prüffragen

- Welche Rollen dürfen Anforderungen schließen und wieder öffnen?
- Soll eine Wiederöffnung eine erneute Mandantenbenachrichtigung auslösen?
- Genügt dem Mandanten bei einer abgewiesenen Datei der Satz im Portal, oder soll er auch eine E-Mail erhalten?
- Wann muss statt Reopen eine neue Anforderung angelegt werden?
- Welche Nachweise sind für eine fachlich vollständige Antwort erforderlich?
- Soll eine Nachricht die Anforderung auch dann beantworten, wenn das Modul Formulare erst nach dem Versand ausgeschaltet wurde?

## Technische Nachweise

Die Dashboard- und Listentests prüfen den gemeinsamen Statusfilter für
Kennzahl, Zielliste und Exportlink.

Die Staff-Tests belegen erlaubte Ausgangsstatus, exakte CAS-Übergänge, Audit,
CANCELLED und den GwG-Konflikt. Formular-Tests belegen atomaren Submit,
Request-Bindung und fail-closed Verhalten bei parallelem Abschluss.
`portal-producers-db.test.ts` und `inbound-mail-db.test.ts` führen Portalantwort und
Mailantwort gegen PostgreSQL aus, mit und ohne ausstehendes Formular sowie bei
ausgeschaltetem Modul Formulare. `form-hint-db.test.ts` belegt gegen PostgreSQL die
erledigten Hinweise beim Schließen und Wiederöffnen und dass sich die nächste Antwort meldet;
`upload-abschluss-db.test.ts`, dass der Worker den Hinweis auf eine abgewiesene Datei an
Anforderung oder Formular hängt.
`antwort-dokument-db.test.tsx` belegt den Hinweis auf eine abgewiesene Datei auf der Seite der
Anforderung und in der Übersicht, auch beim Formular, nach dem Wiederöffnen, nach einer sauberen
zweiten Datei und nach dem Schließen; `rejected-answer.test.ts`, welche Datei zählt;
`34-abgewiesene-datei.spec.ts` beide Fälle im Browser.
Der Anlagetest prüft, dass die fehlende Frühjahrsstunde als Feldfehler vor
der Transaktion zurückkommt.
Der Vorlagentest prüft den sichtbaren und den übertragenen Zieltermin an der
Berliner Tagesgrenze, über die Zeitumstellung hinweg und in der Frühjahrslücke.
