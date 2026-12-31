---
id: DSGVO-REQUEST-EVIDENCE-001
title: Abschluss und Ablehnung eines Betroffenenantrags technisch nachweisen
domain: datenschutz
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Terminale Vorgänge verlangen einen Versandnachweis und je nach Ergebnis
    ein geprüftes Ergebnisartefakt oder eine begründete Ablehnung; Datenbank-
    Invarianten frieren den technischen Abschlussstand ein.
sources:
  - kind: product_documentation
    citation: DSGVO-Lösch-, Aufbewahrungs- und Verarbeitungskonzept
    path: docs/compliance/dsgvo-konzept.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: Art. 12 Abs. 1 bis 5 sowie Art. 15 bis 20 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/server/dsgvo/workflow.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/form-version.tsx
  - packages/db/prisma/migrations/20260801003510_dsgvo_request_evidence/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130300_dsgvo_rueckfrage_festschreibung/migration.sql
  - apps/worker/src/jobs/dsgvo-export.ts
test_refs:
  - apps/e2e/tests/33-zurueck.spec.ts
  - apps/web/src/server/dsgvo/__tests__/workflow.test.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx
  - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-db.test.tsx
  - packages/db/src/__tests__/dsgvo-evidence.test.ts
  - apps/worker/src/jobs/__tests__/dsgvo-export.test.ts
  - packages/db/src/__tests__/festschreibung-spalten.test.ts
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
feature_refs:
  - docs/compliance/dsgvo-konzept.md
related_rules:
  - DSGVO-REQUEST-DEADLINE-001
  - DSGVO-CONTACT-EXPORT-001
tags:
  - betroffenenantrag
  - nachweis
  - abschluss
---

# DSGVO-REQUEST-EVIDENCE-001 — Abschluss und Ablehnung eines Betroffenenantrags technisch nachweisen

## Kurzfassung

TaxTronik lässt einen Betroffenenantrag nur mit einem strukturierten
technischen Nachweis auf `COMPLETED` oder `REJECTED` wechseln. Auskunft und
Datenübertragbarkeit benötigen ein Ergebnisartefakt, eine dokumentierte
personelle Prüfung und einen Versandnachweis; eine Ablehnung benötigt eine
Begründung und den bestätigten Hinweis auf Rechtsbehelfe. Das Produkt beurteilt
nicht, ob Inhalt und Rechtsauffassung fachlich richtig sind.

## Wann gilt die Regel?

Die Regel gilt beim terminalen Abschluss eines im DSGVO-Modul geführten
Vorgangs. Arbeitsstände `RECEIVED` und `IN_PROGRESS` bleiben änderbar.
`COMPLETED` und `REJECTED` sind im bezeichneten Datenmodell terminal und werden
als eingefrorener Beweisstand behandelt.

## Benötigte Angaben

- Antragstyp und dokumentierter Eingang
- aussagekräftige interne Abschlussnotiz
- bei Auskunft oder Portabilität: Ergebnisdatei oder SHA-256 des Exportpakets
- vorbereitende und prüfende Person samt Zeitpunkten
- Versanddatum und Versandweg
- bei Ablehnung: konkrete Begründung und Bestätigung des Beschwerde-/Rechtsbehelfshinweises

## Entscheidungslogik

| Wenn                                                  | Dann                                                                               | Begründung                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| Arbeitsvorgang bleibt offen                           | Status `RECEIVED` oder `IN_PROGRESS` zulassen                                      | noch kein Abschlussnachweis behauptet          |
| Auskunft/Portabilität soll abgeschlossen werden       | Ergebnis, personelle Prüfung und Versandnachweis verlangen                         | technischer Mindestnachweis für die Antwort    |
| anderer Antrag soll abgeschlossen werden              | Abschlussnotiz und Versandnachweis verlangen                                       | nachvollziehbarer terminaler Stand             |
| Antrag soll abgelehnt werden                          | ausreichend konkrete Begründung, Versandnachweis und bestätigten Hinweis verlangen | Ablehnung darf nicht beweislos terminal werden |
| Ergebnis wird ausgetauscht                            | bisherigen Prüfvermerk entfernen und neue Prüfung verlangen                        | Vermerk gilt nur für das geprüfte Ergebnis     |
| Vorgang wird ohne neue Bestätigung gespeichert        | Prüfzeitpunkt und prüfende Person unverändert lassen                               | Speichern ist keine Prüfung                    |
| Antrag in Bearbeitung soll zurück auf Eingegangen     | ablehnen                                                                           | Bearbeitung hat bereits begonnen               |
| terminaler Datensatz soll inhaltlich verändert werden | Änderung datenbankseitig blockieren                                                | Abschlussnachweis bleibt unverändert           |

## Ausnahmen und Grenzfälle

Der Bestätigungsschritt belegt nur, dass eine Person den im Produkt angezeigten
Stand geprüft hat. Er prüft weder Berufsqualifikation noch inhaltliche
Vollständigkeit, Identität, zulässige Schwärzungen, Empfänger oder die
materielle Rechtmäßigkeit einer Ablehnung. Eine notwendige Korrektur erfolgt
nicht durch Überschreiben des terminalen Beweisstands.

## Beispiele

### Normalfall

Ein Auskunftspaket wird erzeugt, gehasht, von einer zweiten Person geprüft und
am dokumentierten Tag per sicherem Weg übermittelt. Erst mit diesen Angaben
kann der Vorgang abgeschlossen werden.

### Grenzfall

Eine Ablehnung enthält nur „nicht möglich“. Die Mindestlänge und der
fehlende Versandnachweis blockieren den Abschluss. Auch eine längere Begründung
würde ihre fachliche Richtigkeit nicht automatisch beweisen.

## Umsetzung in TaxTronik

`workflow.ts` validiert die statusabhängigen Pflichtfelder. Die Admin-Actions
prüfen Ergebnisartefakte, speichern Versandangaben und führen den
Statuswechsel aus. Der Haken zur personellen Prüfung ist nie vorausgewählt; ein
bestehender Vermerk erscheint als Text mit Tag und Person. Nur ein neu gesetzter
Haken schreibt Zeitpunkt und Person. Das Formular sendet den angezeigten Stand
mit; hat sich der Antrag inzwischen geändert, etwa durch ein neues Paket des
Workers, lehnt die Aktion ab und verlangt das Neuladen. Lädt die Seite während
eines laufenden Auftrags selbst neu, verwirft ein neues Ergebnis einen schon
gesetzten Haken. Hat inzwischen eine andere Person Notiz, Ergebnisdokument,
Versandangaben oder Begründung geändert, gilt deren Stand erst als gelesen, wenn
das Formular keine eigenen Eingaben mehr enthält; bis dahin wird das Speichern
abgelehnt. Nach „Zurück“ oder Neuladen gilt der gespeicherte Stand, und der Haken ist
leer. Bis zur Behebung vom 30.12.2026 setzte Chromium frühere Eingaben wieder ein: Ein
alter Antwortweg überschrieb den neueren, und der Haken galt für ein Paket, das niemand
geprüft hatte. Das Kontaktpaket erzeugt seit Welle 15 der Worker
`dsgvo-export` und bindet seinen Hash wie zuvor die Admin-Action als
Ergebnis am noch offenen Antrag (DSGVO-CONTACT-EXPORT-001); an einem
inzwischen abgeschlossenen Antrag ändert er nichts. Check-Constraints sichern Feldpaare, Reihenfolge und
Hashlänge; ein Trigger blockiert jede Änderung an terminalen Nachweisen, lässt nur
dieselben Statuswechsel zu wie die Anwendung und prüft die Mandantenzugehörigkeit eines
Ergebnisdokuments. Löschen kann die App-Rolle Anträge nicht.

## Bekannte Abweichungen und Grenzen

Bis zum 28. Dezember 2026 war die Kennung (`id`) eines abgeschlossenen Antrags in der
Datenbank änderbar (Befund SP-02), und sie erlaubte den Schritt von `IN_PROGRESS` zurück zu
`RECEIVED`, den die Anwendung ablehnt. Nicht umfasst sind die materielle
Entscheidung über den Antrag, eine qualifikationsgebundene Freigabe, die
Authentizität eines externen Versandbelegs und ein eigener Korrekturworkflow
für bereits terminale Fälle.

## Fachliche Prüffragen

- Welche Rolle darf Ergebnis und Ablehnung fachlich freigeben?
- Welche Versandwege und Belege gelten kanzleiintern als ausreichend?
- Wie wird eine erforderliche Korrektur eines terminalen Vorgangs geführt?
- Reichen die statusabhängigen Pflichtfelder für alle Betroffenenrechte aus?

## Technische Nachweise

Workflow-Tests prüfen Pflichtfelder und Statusübergänge. Der
Datenbank-Integrationstest belegt Feldpaare, Ergebnisdokument-Tenantgrenze,
Unveränderlichkeit des terminalen Stands und die abgelehnte Rückkehr auf `RECEIVED`.
`regelgleichstand-db.test.ts` vergleicht die Statuswechsel von Anwendung und Datenbank. `status-db.test.tsx` belegt gegen
PostgreSQL mit der gerenderten Seite, dass ein ausgetauschtes Ergebnis den
Prüfvermerk verliert, wiederholtes Speichern ihn nicht verschiebt und ein
veralteter Stand abgewiesen wird. `status-speichern.test.tsx` belegt das
Verhalten des Formulars beim selbsttätigen Neuladen, `33-zurueck.spec.ts` im Browser das
nach „Zurück“. Diese Tests validieren keinen
Antwortinhalt und keine Rechtsauffassung.

`festschreibung-spalten.test.ts` versucht im jeweiligen Zustand jede Spalte zu ändern und
vergleicht das Ergebnis mit der Liste der zulässigen Änderungen. Die Probe ergänzt jede
Tabelle um eine Spalte, die keine Schutzfunktion kennt; auch sie muss fest sein.
`festschreibung-regeln.test.ts` prüft den gemeinsamen Vergleich und jede Spalte, die eine
Triggerfunktion nennt, gegen die Tabelle.
