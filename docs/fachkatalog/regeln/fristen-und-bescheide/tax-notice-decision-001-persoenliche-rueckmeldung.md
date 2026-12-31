---
id: TAX-NOTICE-DECISION-001
title: Bescheid-Rückmeldungen an Kontakt und Dokumentstand binden
domain: fristen-und-bescheide
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Der beschriebene Produktumfang ist implementiert. Die fachliche Freigabe
    und eine produktionsnahe Datenbank- und Bedienabnahme stehen noch aus.
sources:
  - kind: product_documentation
    citation: Workflow-Erweiterungen und Abnahmegrenzen
    path: docs/development/module/workflow-expansion.md
    checked_at: '2026-08-31'
    primary: true
code_refs:
  - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/interactions/actions.ts
  - apps/web/src/app/staff/(protected)/interactions/page.tsx
  - apps/web/src/server/requests/opened-mail.ts
  - apps/web/src/lib/fmt.ts
  - apps/web/src/app/portal/(protected)/interactions/actions.ts
  - apps/web/src/app/api/portal/interactions/[id]/document/route.ts
  - apps/web/src/server/documents/storage-binding.ts
  - packages/db/prisma/migrations/20260831110000_workflow_expansion/migration.sql
  - packages/db/prisma/migrations/20261222114002_inbound_mail_interaction_request/migration.sql
  - apps/web/src/server/n8n/operations.ts
  - apps/web/src/app/staff/(protected)/interactions/source-contact-fields.tsx
  - packages/db/prisma/sql/functions/app.portal_lock_notice(uuid).sql
test_refs:
  - apps/web/src/server/requests/__tests__/close-db.test.ts
  - apps/web/src/server/workflows/__tests__/interaction-policy.test.ts
  - apps/web/src/lib/__tests__/fmt.test.ts
  - packages/db/src/__tests__/workflow-expansion.test.ts
  - apps/web/src/server/n8n/__tests__/inbound-mail-db.test.ts
  - apps/web/src/app/staff/(protected)/interactions/__tests__/bescheid-rueckfrage-db.test.ts
  - apps/web/src/app/api/portal/interactions/[id]/document/__tests__/route.test.ts
  - apps/web/src/app/staff/(protected)/interactions/__tests__/kontaktauswahl-db.test.tsx
  - apps/web/src/app/staff/(protected)/interactions/__tests__/umfang-db.test.tsx
  - apps/web/src/app/portal/(protected)/__tests__/listen-umfang-db.test.tsx
  - apps/web/src/app/staff/(protected)/interactions/__tests__/source-contact-fields.test.tsx
  - apps/web/src/server/notifications/__tests__/portal-producers-db.test.ts
feature_refs:
  - docs/development/module/workflow-expansion.md
related_rules:
  - TAX-NOTICE-APPEAL-001
  - TAX-CONTROL-STATUS-001
  - DOC-PORTAL-SHARING-001
  - ACCESS-NOTIFICATION-RECIPIENT-001
  - REQ-LIFECYCLE-001
  - MAIL-OUTBOX-001
tags:
  - workflow
  - mandantenportal
  - ungeprueft
---

# TAX-NOTICE-DECISION-001 — Bescheid-Rückmeldungen an Kontakt und Dokumentstand binden

## Kurzfassung

Eine berechtigte Kanzleiperson erstellt zu einem GEPRUEFT-Bescheid mit berechnetem Fristvorschlag ohne offenen manuellen Prüfbedarf eine persönliche Rückfrage. Erforderlich sind eine Erklärung, ein aktiver Mandantenkontakt, eine bereits geteilte saubere Dokumentfassung und eine künftige Antwortfrist, die den gespeicherten Einspruchsfristtag nicht überschreitet.

## Wann gilt die Regel?

Für den beschriebenen neuen Vorgang innerhalb eines Tenants bei aktivierten Modulen und aktuellem Mandantenzugriff.

## Benötigte Angaben

Aktueller Akteur, gebundener Fachvorgang, geprüfte Auswahl und der in der Entscheidungslogik beschriebene Vorlagen- beziehungsweise Quellstand.

## Entscheidungslogik

Der unveränderliche Stand enthält Bescheidänderungszeit, Erklärung, Betrag, Fristvorschlag sowie Dokument- und Versions-ID mit SHA-256. Der Download liefert genau diese Fassung mit Hashprüfung, bei geschützten Dokumenten aus der gespeicherten Storage-Version. Ältere Bescheide der Schutzstufe Ohne haben keine, weil ihr Bucket erst seit dem 30. Dezember 2026 versioniert ist. Die normale Portalanforderung verweist auf die gesonderte Kontaktansicht; andere Kontakte desselben Mandats erhalten weder die persönliche Rückfrage noch ein Antwortrecht.

Mit der Rückfrage entsteht im selben Commit derselbe Versandauftrag wie bei jeder anderen Anforderung (`MAIL-OUTBOX-001`, Anlass `request-opened`), höchstens einer je Rückfrage. Die Mail geht wie dort an die bestätigten Kontakte des Mandanten. Sie nennt nur den neutralen Titel und Text der Anforderung mit dem Link ins Portal, weder Bescheid, Betrag und Frist noch die Erläuterung; wer antworten darf, steht im Text. Wird die Rückfrage vor dem Versand zurückgezogen, entfällt die Mail (interne Produktentscheidung, ungeprüfter Entwurf).

Der gewählte Kontakt kann einmal „Einspruch beauftragen“ oder „Keine Einwände“ sowie eine Nachricht übermitteln. Status, Frist, Kontakt, offener Request und aktueller Bescheid-/Dokumentstand werden bei Abgabe erneut geprüft. Geänderter Bescheid oder neuere Dokumentfassung erfordert Widerruf und eine neue Rückfrage. Bereits abgegebene Antworten bleiben unverändert; eine weitere Rückfrage erhält eine neue Revision.

Eine Antwort per E-Mail (n8n) lehnt TaxTronik ab, auch von der angeschriebenen Person: Der Absender einer E-Mail belegt sie nicht. Es entsteht kein Eintrag in der Anforderung.

Die Kanzlei erhält einen gezielten, inhaltsarmen Hinweis und kann die Antwort einmal als gesichtet markieren; Person und Zeitpunkt bleiben danach unverändert. Weder Antwort noch Sichtung setzen den Bescheidstatus, einen Einspruch, Bestandskraft oder eine gesetzliche Frist automatisch fort oder auf erledigt. „Keine Einwände“ wird nicht als Rechtsbehelfsverzicht interpretiert. Das Portal belegt auch keine Vertretungsmacht, Kenntnisnahme oder tatsächliche Rechtsbehelfseinlegung.

## Ausnahmen und Grenzfälle

Fehlender Zugriff, ungültiger oder veränderter Quellstand und geschlossene Vorgänge werden fail-closed behandelt. Die konkrete Legacy- und Korrekturbehandlung ist in der Entscheidungslogik abgegrenzt.

## Beispiele

Ein berechtigter Mitarbeiter bereitet den beschriebenen Vorgang vor und prüft seine Auswahl. Ein zweiter Kontakt erhält dadurch keine zusätzlichen Rechte; ein später geänderter Quellstand wird nicht still als ursprüngliche Grundlage dargestellt.

## Umsetzung in TaxTronik

Die Auswahl beginnt mit dem Mandanten; vorgeschlagen werden nur Mandanten mit
einem geprüften Bescheid. Danach stehen alle geprüften Bescheide dieses Mandanten und
seine aktiven Kontakte zur Wahl. Die Auswahl nennt Steuerart, Zeitraum und
Bescheiddatum, damit ein Änderungsbescheid vom ersten zu unterscheiden ist. Der Server
prüft dabei Mandantenzugriff und Modul und beim Absenden den Kontakt erneut.

Die Liste der Rückfragen ist vollständig und wird geblättert. In der Kanzlei stehen
Antworten, die noch niemand als gesichtet markiert hat, auf den ersten Seiten, im
Mandantenportal die noch offenen Rückfragen.

Die eingegebene Antwortzeit bezieht sich auf die Berliner Uhr. In der fehlenden
Frühjahrsstunde muss die Kanzlei eine gültige Zeit wählen. In der doppelten
Herbststunde gilt für die Eingabe das spätere Vorkommen. Die technische
Zeitumrechnung ist für beide Uhrenwechsel mit UTC-Vergleichswerten geprüft.

Während ein Kontakt antwortet, hält `app.portal_lock_notice` Bescheid und Dokument gegen eine
gleichzeitige Änderung (Nachtrag 28. Dezember 2026, ungeprüfter Entwurf). Er darf beide Zeilen
nicht ändern und kann sie unter RLS deshalb nicht selbst sperren. Der Abgleich mit dem gebundenen
Stand ist unverändert.

Personenbezogene Fachdaten gehören zum privaten Workflowbestand des bestehenden Löschkonzepts. Verbundene Requests sind gemäß DSGVO-OPERATIONAL-RETENTION-001 vom automatischen Request-Purge ausgenommen, bis der gesamte verbundene Fachvorgang in einem geprüften Löschprozess bewertet wird. Diese Regel begründet keine neue Aufbewahrungsdauer. Unveränderliche Evidenz enthält IDs und knappe Statusmerkmale, keine Nachrichtentexte. Vor einer produktiven Nutzung sind Datenbankmigration, negative Zugriffsprüfungen und organisatorische Zuständigkeiten abzunehmen.

## Bekannte Abweichungen und Grenzen

Es fehlt die produktionsnahe Abnahme der neuen Migration und ihrer RLS-Regeln mit getrennten Owner-/App-Verbindungen sowie die fachliche Freigabe. Die Funktion behauptet keine gesetzliche Aufbewahrungsdauer und keinen Beweis der Vertretungsmacht.

## Fachliche Prüffragen

Wer ist für die Auswahl und Sichtung verantwortlich? Welche fachlichen Vorlagen dürfen eingesetzt werden? Wie werden abgebrochene oder falsch adressierte Vorgänge organisatorisch korrigiert? Welche Einzelfallgründe beeinflussen die Löschung? Soll die Mail zur Rückfrage nur an den gewählten Kontakt statt an alle bestätigten Kontakte gehen?

## Technische Nachweise

Die referenzierten Unit- und Regressionstests prüfen den abgegrenzten technischen Umfang. Datenbanktests benötigen eine getrennte Owner- und App-Verbindung und sind ohne diese Umgebung als übersprungen auszuweisen. Eine Testdefinition ersetzt weder ihren erfolgreichen Datenbanklauf noch eine fachliche Freigabe.
