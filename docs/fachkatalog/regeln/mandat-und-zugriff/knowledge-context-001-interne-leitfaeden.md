---
id: KNOWLEDGE-CONTEXT-001
title: Interne Kanzleileitfäden kontextbezogen anzeigen
domain: mandat-und-zugriff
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
  - apps/web/src/lib/navigation-registry.ts
  - apps/web/src/server/knowledge/article-links.ts
  - apps/web/src/app/staff/(protected)/knowledge/actions.ts
  - apps/web/src/app/staff/(protected)/knowledge/[id]/delete-article-form.tsx
  - apps/web/src/app/staff/(protected)/knowledge/context/actions.ts
  - apps/web/src/app/staff/(protected)/knowledge/context/editor.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - apps/web/src/app/staff/(protected)/workflows/actions.ts
  - apps/web/src/components/knowledge-context.tsx
  - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
  - apps/web/src/server/workflows/execute-step.ts
  - packages/db/prisma/migrations/20260831110000_workflow_expansion/migration.sql
test_refs:
  - apps/web/src/lib/__tests__/navigation-registry.test.ts
  - apps/e2e/tests/knowledge-context-state.spec.ts
  - apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-db.test.ts
  - apps/web/src/app/staff/(protected)/knowledge/__tests__/article-links-ui.test.tsx
  - apps/web/src/server/workflows/__tests__/execute-step.test.ts
  - apps/web/src/app/staff/(protected)/__tests__/veraltete-formulare-db.test.tsx
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
feature_refs:
  - docs/development/module/workflow-expansion.md
related_rules:
  - ACCESS-CLIENT-MODE-001
  - REQ-INTERNAL-COMMENT-001
tags:
  - workflow
  - mandantenportal
  - ungeprueft
---

# KNOWLEDGE-CONTEXT-001 — Interne Kanzleileitfäden kontextbezogen anzeigen

## Kurzfassung

ADMIN/PARTNER verknüpft höchstens zehn veröffentlichte Wissensartikel mit einem Workflow-Schritt oder einer Anforderungsvorlage. Die neuen Funktionen verlangen knowledgeContext und knowledge; Workflowbezüge zusätzlich workflows. Alle Verweise müssen innerhalb desselben Tenants liegen.

## Wann gilt die Regel?

Für den beschriebenen neuen Vorgang innerhalb eines Tenants bei aktivierten Modulen und aktuellem Mandantenzugriff.

## Benötigte Angaben

Aktueller Akteur, gebundener Fachvorgang, geprüfte Auswahl und der in der Entscheidungslogik beschriebene Vorlagen- beziehungsweise Quellstand.

## Entscheidungslogik

Die Artikel-IDs werden beim Start in das WorkflowItem beziehungsweise bei der Anforderungsanlage in den Request übernommen. Spätere Vorlagenänderungen ändern die Auswahl laufender Vorgänge nicht. Die Artikeltexte bleiben hingegen bewusst aktuell: Nur weiterhin veröffentlichte Artikel werden bei einer ausdrücklichen Staff-Abfrage geladen, als bereinigtes Markdown gerendert und im Kontext geöffnet.

Portalansichten enthalten keine Leitfadeninhalte. Der Staff-Ladepfad prüft den aktuellen Mandantenzugriff. IDs können nach Entpublizieren bestehen bleiben; daraus entsteht kein Zugriff auf einen unveröffentlichten Text. Diese Funktion ist kein historisches Wiki-Versionierungsmodell und gibt keine fachliche Richtigkeit frei.

Ein verknüpfter Artikel lässt sich löschen. In derselben Transaktion entfallen seine Verknüpfungen in Workflow-Schritten, Anforderungsvorlagen, laufenden Workflow-Punkten und Anforderungen; der Löschdialog nennt die Verwendungen vorher, das Protokoll hält ihre Zahl fest. Ein gelöschter Artikel verhindert weder den Start eines Workflows noch das Speichern einer Vorlage oder die Anlage einer Anforderung: Bei jeder Übernahme zählen nur Artikel, die es im Tenant noch gibt.

## Ausnahmen und Grenzfälle

Fehlender Zugriff, ungültiger oder veränderter Quellstand und geschlossene Vorgänge werden fail-closed behandelt. Die konkrete Legacy- und Korrekturbehandlung ist in der Entscheidungslogik abgegrenzt.

## Beispiele

Ein berechtigter Mitarbeiter bereitet den beschriebenen Vorgang vor und prüft seine Auswahl. Ein zweiter Kontakt erhält dadurch keine zusätzlichen Rechte; ein später geänderter Quellstand wird nicht still als ursprüngliche Grundlage dargestellt.

## Umsetzung in TaxTronik

Löschen dürfen Artikel nur ADMIN und PARTNER. Neu verknüpfen lassen sich nur
veröffentlichte Artikel; bereits verknüpfte, inzwischen entpublizierte Artikel
bleiben beim Speichern erhalten und sind im Editor gekennzeichnet. Die
Übernahme sperrt die verknüpften Artikel bis zum Ende der Transaktion, sodass
eine gleichzeitige Löschung danach auch die neue Verknüpfung entfernt.
Ein Artikel, dessen Löschung bei der Übernahme schon läuft, gilt als gelöscht.

Der Vorlageneditor speichert vorhandene Verknüpfungen auch bei abgeschaltetem
Modul unverändert; nur neue verlangen knowledgeContext und knowledge.

Leitfadenverwaltung und Vorlageneditor speichern nur auf der Auswahl, die sie
geladen haben. Hat inzwischen eine andere Person sie geändert, wird das Speichern
mit der Bitte um Neuladen abgewiesen. Inzwischen gelöschte Artikel zählen nicht als
Änderung.

Seitenmenü und globale Suche bieten die Leitfadenverwaltung bei aktivierten
Modulen nur ADMIN und PARTNER an. Die Zielseite prüft dieselbe Rolle.

Der Editor zeigt die unveränderte Grenze von zehn Artikeln mit Auswahlzähler
und begrenzt weitere Markierungen, ohne das Abwählen zu sperren. Nicht
gespeicherte Auswahlen bleiben beim Wechsel zwischen Vorlagen innerhalb der
aktuellen Ansicht erhalten; erst ausdrückliches Speichern übermittelt die
aktuelle Vorlage. Bestätigte Auswahlen bleiben bei einem anschließenden
Zielwechsel sichtbar. Während der Speicherung sind Ziel und Auswahl gesperrt.
Bei einem technischen Fehler bleiben Entwurf und erneuter Speicherzugriff
erhalten. Diese Bedienkorrektur ändert weder Serverlimit noch Veröffentlichung,
Tenantzugriff oder die unveränderte Auswahl laufender Vorgänge.

Personenbezogene Fachdaten gehören zum privaten Workflowbestand des bestehenden Löschkonzepts. Diese Regel begründet keine neue Aufbewahrungsdauer. Unveränderliche Evidenz enthält IDs und knappe Statusmerkmale, keine Nachrichtentexte. Vor einer produktiven Nutzung sind Datenbankmigration, negative Zugriffsprüfungen und organisatorische Zuständigkeiten abzunehmen.

## Bekannte Abweichungen und Grenzen

Es fehlt die produktionsnahe Abnahme der neuen Migration und ihrer RLS-Regeln mit getrennten Owner-/App-Verbindungen sowie die fachliche Freigabe. Die Funktion behauptet keine gesetzliche Aufbewahrungsdauer und keinen Beweis der Vertretungsmacht.

## Fachliche Prüffragen

Wer ist für die Auswahl und Sichtung verantwortlich? Welche fachlichen Vorlagen dürfen eingesetzt werden? Wie werden abgebrochene oder falsch adressierte Vorgänge organisatorisch korrigiert? Welche Einzelfallgründe beeinflussen die Löschung?

## Technische Nachweise

Die Datenbanktests löschen verknüpfte Artikel über die echte Aktion und prüfen
danach Workflow-Start, Vorlagenspeicherung, Anforderungsanlage und das
Nebeneinander von Löschung und Übernahme. Sie speichern eine Vorlage mit
Verknüpfungen auch bei abgeschaltetem Modul. Der Bedientest prüft, dass der
Löschdialog die Verwendungen nennt.

Die Browserregression rendert den tatsächlichen Editor mit simulierter
Speicheraktion. Sie prüft die Auswahlgrenze, das Abwählen, Zielwechsel mit
ungespeichertem und gespeichertem Stand, den laufenden Submit und den Erhalt
des Entwurfs bei einem geworfenen Speicherfehler.

Die referenzierten Unit- und Regressionstests prüfen den abgegrenzten technischen Umfang. Datenbanktests benötigen eine getrennte Owner- und App-Verbindung und sind ohne diese Umgebung als übersprungen auszuweisen. Eine Testdefinition ersetzt weder ihren erfolgreichen Datenbanklauf noch eine fachliche Freigabe.

`regelgleichstand-db.test.ts` belegt, dass Anwendung und Datenbank dieselbe Höchstzahl
verknüpfter Leitfäden durchsetzen.
