---
id: FORM-SCHEMA-SNAPSHOT-001
title: Neue Formularvorgänge an einen unveränderlichen Vorlagenstand binden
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
  - apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx
  - apps/web/src/server/forms/validate-answers.ts
  - apps/web/src/server/forms/zahlen-und-grenzen.ts
  - apps/web/src/lib/betrag.ts
  - apps/web/src/components/ui/betragsfeld.tsx
  - apps/web/src/app/staff/(protected)/forms/actions.ts
  - apps/web/src/app/staff/(protected)/forms/submissions/[id]/review-form.tsx
  - apps/web/src/app/staff/(protected)/forms/[id]/editor.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - apps/web/src/server/workflows/execute-step.ts
  - apps/web/src/server/forms/schema-snapshot.ts
  - apps/web/src/server/forms/answers-revision.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/page.tsx
  - apps/web/src/server/forms/revision-download.ts
  - apps/web/src/components/form-revision-history.tsx
  - apps/web/src/server/workflows/year-end-return.ts
  - apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx
  - packages/db/prisma/migrations/20260831110000_workflow_expansion/migration.sql
  - packages/db/prisma/migrations/20260831280000_form_submission_revisions/migration.sql
  - packages/db/prisma/migrations/20260831300000_form_revision_source_guard/migration.sql
  - packages/db/prisma/migrations/20261228150300_vorgangswaechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
test_refs:
  - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/filler.test.tsx
  - apps/web/src/app/portal/(protected)/forms/__tests__/entwurf-veraltet-db.test.tsx
  - apps/web/src/server/forms/__tests__/schema-snapshot.test.ts
  - apps/web/src/server/forms/__tests__/validate-answers.test.ts
  - apps/web/src/server/forms/__tests__/zahlen-und-grenzen.test.ts
  - apps/web/src/server/forms/__tests__/formular-zuweisung-db.test.ts
  - apps/web/src/components/__tests__/form-revision-history.test.tsx
  - apps/web/src/app/staff/(protected)/forms/__tests__/save-template-action.test.ts
  - apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts
  - apps/web/src/app/staff/(protected)/forms/[id]/__tests__/editor.test.tsx
  - apps/e2e/tests/ui/betragsfelder.spec.ts
  - apps/web/src/server/forms/__tests__/revision-download.test.ts
  - apps/web/src/server/workflows/__tests__/year-end-return.test.ts
  - packages/db/src/__tests__/workflow-expansion.test.ts
  - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/angriff-kontakt-vorgaenge.test.ts
  - packages/db/src/__tests__/angriff-kontakt-spalten.test.ts
feature_refs:
  - docs/development/module/workflow-expansion.md
related_rules:
  - FORM-PRESUBMIT-UPLOAD-001
  - REQ-LIFECYCLE-001
tags:
  - workflow
  - mandantenportal
  - ungeprueft
---

# FORM-SCHEMA-SNAPSHOT-001 — Neue Formularvorgänge an einen unveränderlichen Vorlagenstand binden

## Kurzfassung

Jede neu angelegte FormSubmission erhält in der Datenbank einen Snapshot aus Name, Beschreibung, Einleitung und sämtlichen Felddefinitionen einschließlich Pflichtfeldern, Optionen und Grenzen. Anzeige, Validierung und Dateifeldbindung verwenden denselben gespeicherten Stand. Schema und Vorlagen-ID können nach Anlage nicht geändert werden.

## Wann gilt die Regel?

Für den beschriebenen neuen Vorgang innerhalb eines Tenants bei aktivierten Modulen und aktuellem Mandantenzugriff.

## Benötigte Angaben

Aktueller Akteur, gebundener Fachvorgang, geprüfte Auswahl und der in der Entscheidungslogik beschriebene Vorlagen- beziehungsweise Quellstand.

## Entscheidungslogik

Bestehende Vorgänge mit NULL-Snapshot bleiben ausdrücklich Legacy: Die Oberfläche zeigt, dass kein historischer Vorlagenstand vorliegt, und verwendet in der Kanzleiansicht wie bisher die aktuelle Vorlage. Das Portal nutzt seit dem 28. Dezember 2026 nur den gespeicherten Stand, weil ein Kontakt die Vorlagen der Kanzlei nicht lesen soll (ACCESS-TENANT-RLS-001). Zu einem Vorgang ohne Stand zeigt es statt der Felder einen Hinweis und nimmt weder Entwurf noch Abgabe an (Auslegung der Umsetzung, von der Kanzlei noch zu bestätigen); zuvor ließ er sich dort mit der aktuellen Vorlage ausfüllen. Die Migration erfindet keinen damaligen Inhalt. Ein vorhandener, aber ungültiger Snapshot führt zum Fehler statt zum stillen Rückfall.

Kampagnen dürfen einen bei Kampagnenanlage eingefrorenen Stand an neue Einzelvorgänge binden. Änderungen an einer Vorlage wirken deshalb nur auf neu eingefrorene Stände. Neue Feldänderungen ersetzen keine bereits eingereichten Antworten. Ein Snapshot ist kein Nachweis einer fachlich richtigen Vorlage.

Vor einer Kampagnenrückfrage erhält der abgegebene Stand eine zusätzliche unveränderliche FormSubmissionRevision mit ursprünglichem Schema, Antworten und Abgabezeit. Dateien binden die aufgezeichnete Version zum Abgabezeitpunkt, nicht eine später hochgeladene Fassung. Fehlende historische Schemata oder nicht eindeutig vorhandene Quellen sperren diesen Rückgabepfad. Es erfolgt keine nachträgliche Behauptung unbekannter historischer Stände. Die Historie wird erst bei dieser kontrollierten Rückgabe gesichert; sie ist kein nachträglich erfundener lückenloser Verlauf sämtlicher früherer Änderungen. Einzige Ausnahme von der Unveränderlichkeit ist die bestätigte Mandatsanonymisierung nach Fristablauf (DSGVO-MANDATE-ANONYMIZATION-001): Sie ersetzt die Antworten der Fassung; Schema, Abgabezeit und Dateibezüge bleiben.

Mindest- und Höchstwerte einer Vorlage werden beim Speichern je Feldtyp geprüft
und einheitlich abgelegt: bei `NUMBER` und `MONEY` als Zahl, bei `DATE` als
Kalendertag. Eine unlesbare Grenze oder ein Minimum über dem Maximum wird mit
dem Namen des Feldes abgewiesen und erreicht keinen neuen Snapshot. Bereits
eingefrorene Stände bleiben unverändert; ihre Grenzen werden bei Anzeige und
Prüfung in deutscher Schreibweise gelesen, ältere Werte mit Dezimalpunkt
weiterhin als solche.

Vorlagen, die vor dieser Prüfung gespeichert wurden, können noch unlesbare oder
vertauschte Grenzen tragen. Ein solches Formular ließe sich nicht ausfüllen und
wäre nach der Zuweisung nicht mehr korrigierbar. Jeder Einstieg, der einen
Formularvorgang anlegt, lehnt es deshalb vorher ab und nennt Feld und Mangel:
die direkte Zuweisung, die Anforderung mit Formular, beide Workflow-Schritte
sowie Anlage und Verteilung einer Jahreswechsel-Kampagne. Ein abgelehnter
Workflow-Schritt bleibt offen. Eine Vorlage ohne Felder lässt sich auf keinem
dieser Wege zuweisen und keiner Kampagne zugrunde legen.

Zahlen und Geldbeträge gibt der Mandant in deutscher Schreibweise ein. Entwurf
und Abgabe übermitteln daraus dieselbe Zahl; „1.500“ ist eintausendfünfhundert.
Mehrdeutige Eingaben wie „1,234.56“ werden am Feld abgewiesen, nicht umgedeutet.
Geldbeträge haben höchstens zwei Nachkommastellen; die Prüfung vergleicht den
Wert mit seiner Darstellung auf Cent und gilt deshalb auch für große Beträge.

Entwurf und Abgabe ersetzen alle Antworten. Haben mehrere Kontakte des Mandanten
das Formular offen, gelten sie nur auf dem Stand, den die Seite geladen hat. Hat
ein anderer Kontakt inzwischen Angaben gespeichert, bleiben diese, und die Meldung
verlangt ein erneutes Laden. Dateien prüft TaxTronik gesondert je Feld.

Als geprüft lässt sich nur ein eingereichtes Formular markieren. Ein Entwurf,
ein zurückgegebenes oder ein bereits geprüftes Formular bleibt unverändert,
auch wenn eine veraltete Seite die Prüfung noch anbietet. Geprüft ist nur der
angezeigte Stand: Hat der Mandant inzwischen neue Antworten eingereicht, lehnt
TaxTronik die Prüfung ab und verlangt ein erneutes Laden. Jede Prüfung wird
auditiert. Eine Vorlage mit versendeten Formularen, Kampagnen, verknüpften
Anforderungsvorlagen oder offenen Workflow-Schritten lässt sich nicht löschen,
nur deaktivieren; die Meldung nennt die Verwendung.

## Ausnahmen und Grenzfälle

Fehlender Zugriff, ungültiger oder veränderter Quellstand und geschlossene Vorgänge werden fail-closed behandelt. Die konkrete Legacy- und Korrekturbehandlung ist in der Entscheidungslogik abgegrenzt.

## Beispiele

Ein berechtigter Mitarbeiter bereitet den beschriebenen Vorgang vor und prüft seine Auswahl. Ein zweiter Kontakt erhält dadurch keine zusätzlichen Rechte; ein später geänderter Quellstand wird nicht still als ursprüngliche Grundlage dargestellt.

## Umsetzung in TaxTronik

Die Portalansicht ordnet die Beschriftungen und Hilfetexte des Feldstands den
Eingaben zu. Zahlen- und Betragsfelder sind Textfelder mit dem gemeinsamen
Parser aus `lib/betrag.ts`; `zahlen-und-grenzen.ts` liest Vorgaben und Grenzen
für Editor, Portal und Server gleich, prüft sie vor der Zuweisung und schreibt
Zahlen in Einreichung und Historie mit Dezimalkomma.
Vor dem Bestätigungsdialog prüft die Portalansicht die Antworten mit derselben
Validierung wie die Abgabe auf dem Server. Der Komponententest prüft unter
anderem, dass der Dialog erst nach dem Setzen einer Pflichtbestätigung öffnet.

Personenbezogene Fachdaten gehören zum privaten Workflowbestand des bestehenden Löschkonzepts. Diese Regel begründet keine neue Aufbewahrungsdauer. Unveränderliche Evidenz enthält IDs und knappe Statusmerkmale, keine Nachrichtentexte. Vor einer produktiven Nutzung sind Datenbankmigration, negative Zugriffsprüfungen und organisatorische Zuständigkeiten abzunehmen.

Ungeprüfter Entwurf (29. Dezember 2026): Nach der Abgabe ändert ein Kontakt das Formular auch in
der Datenbank nicht mehr. Bis dahin hätte er mit eigenen Datenbankbefehlen Antworten eines
gesichteten Formulars ersetzen, Vermerke der Kanzlei setzen oder es wieder öffnen können.
Zurückgeben kann es nur die Kanzlei. Wer das Formular noch offen hat, während ein anderer Kontakt es
abgibt, erfährt beim Speichern von der Abgabe.

## Bekannte Abweichungen und Grenzen

Es fehlt die produktionsnahe Abnahme der neuen Migration und ihrer RLS-Regeln mit getrennten Owner-/App-Verbindungen sowie die fachliche Freigabe. Die Funktion behauptet keine gesetzliche Aufbewahrungsdauer und keinen Beweis der Vertretungsmacht.

## Fachliche Prüffragen

Wer ist für die Auswahl und Sichtung verantwortlich? Welche fachlichen Vorlagen dürfen eingesetzt werden? Wie werden abgebrochene oder falsch adressierte Vorgänge organisatorisch korrigiert? Welche Einzelfallgründe beeinflussen die Löschung? Soll ein Formular ohne gespeicherten Vorlagenstand im Portal gesperrt bleiben oder neu zugewiesen werden?

## Technische Nachweise

Die referenzierten Unit- und Regressionstests prüfen den abgegrenzten technischen Umfang. Datenbanktests benötigen eine getrennte Owner- und App-Verbindung und sind ohne diese Umgebung als übersprungen auszuweisen. `entwurf-veraltet-db.test.tsx` öffnet und speichert ein Formular im Portal, während die Vorlagen für den Kontakt gesperrt sind, und prüft Hinweis und Ablehnung ohne gespeicherten Stand. Eine Testdefinition ersetzt weder ihren erfolgreichen Datenbanklauf noch eine fachliche Freigabe.
