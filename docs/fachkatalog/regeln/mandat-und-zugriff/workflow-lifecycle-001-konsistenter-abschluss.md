---
id: WORKFLOW-LIFECYCLE-001
title: Workflow-Abschluss aus erledigten Schritten atomar ableiten und explizite Pausen erhalten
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
    Technischer Abschluss und Wiederöffnung sind für manuelle, externe und
    datenbankseitige Schritterledigungen serialisiert. Schritte mit
    Außenwirkung lassen sich erst nach ihrer Ausführung oder ausdrücklich mit
    Begründung ohne Ausführung abschließen (ungeprüfter Entwurf vom
    22. Dezember 2026). Fachliche Freigabe und produktionsnahe organisatorische
    Abnahme stehen aus.
sources:
  - kind: product_documentation
    citation: Workflow-Erweiterungen und Abschlussgrenzen
    path: docs/development/module/workflow-expansion.md
    checked_at: '2026-09-06'
    primary: true
code_refs:
  - packages/db/src/workflow-lifecycle.ts
  - packages/db/src/workflow-feedback.ts
  - packages/db/prisma/migrations/20260906170251_workflow_lifecycle/migration.sql
  - apps/web/src/server/workflows/execute-step.ts
  - apps/web/src/server/workflows/n8n-dispatch.ts
  - apps/web/src/server/backup/restore-outgoing.ts
  - packages/n8n-shared/src/outbox-enqueue.ts
  - packages/n8n-shared/src/deliveries.ts
  - apps/web/src/server/workflows/auto-resume.ts
  - apps/web/src/server/workflows/template-usage.ts
  - apps/web/src/server/workflows/queries.ts
  - apps/web/src/lib/workflow-step-state.ts
  - apps/web/src/lib/workflow-dates.ts
  - apps/web/src/server/dashboard/my-day.ts
  - apps/web/src/components/work/my-day-toggle.tsx
  - apps/web/src/app/staff/(protected)/workflows/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/step-exceptions.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/add-step-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/[instanceId]/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/pause-restore-buttons.tsx
  - apps/web/src/app/staff/(protected)/interactions/actions.ts
  - apps/worker/src/jobs/workflow-feedback.ts
  - apps/worker/src/jobs/workflow-auto-resume.ts
  - packages/db/prisma/migrations/20261228150300_vorgangswaechter_verborgene_zeilen/migration.sql
test_refs:
  - apps/e2e/tests/client-operational-dates.spec.ts
  - apps/web/src/server/actions/__tests__/calendar-date-input.test.ts
  - apps/web/src/app/staff/(protected)/interactions/__tests__/feedback-configure.test.ts
  - packages/db/src/__tests__/workflow-lifecycle.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/actions-lifecycle.test.ts
  - apps/web/src/server/workflows/__tests__/execute-step.test.ts
  - apps/web/src/server/workflows/__tests__/auto-resume.test.ts
  - apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts
  - apps/web/src/server/workflows/__tests__/n8n-schritt-db.test.ts
  - apps/web/src/server/backup/__tests__/restore-outgoing-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/schritt-abschluss-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/item-row.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/add-step-form.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/instanz-status.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/workflows-cockpit-block.test.tsx
  - apps/web/src/app/staff/(protected)/workflows/__tests__/page-db.test.tsx
  - apps/web/src/app/staff/(protected)/workflows/templates/[id]/__tests__/nicht-verfuegbare-vorlage.test.tsx
  - apps/web/src/app/staff/(protected)/forms/__tests__/vorlagen-und-pruefung-db.test.ts
  - apps/web/src/lib/__tests__/workflow-step-state.test.ts
  - apps/web/src/server/dashboard/__tests__/my-day.test.ts
  - apps/web/src/components/work/__tests__/my-day-toggle.test.tsx
  - apps/e2e/tests/ui/workflow-due-date.spec.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
feature_refs:
  - FEATURES.md
  - docs/development/module/workflow-expansion.md
related_rules:
  - CLIENT-FEEDBACK-001
  - WORKFLOW-DEPENDENCY-001
  - REQ-LIFECYCLE-001
  - MAIL-OUTBOX-001
tags:
  - workflow
  - parallelitaet
  - ungeprueft
---

# WORKFLOW-LIFECYCLE-001 — Workflow-Abschluss aus erledigten Schritten atomar ableiten und explizite Pausen erhalten

## Kurzfassung

Ein aktiver Workflow mit mindestens einem Schritt wird genau dann technisch abgeschlossen, wenn sämtliche vorhandenen Schritte erledigt sind. Der Abschluss betrifft den Arbeitsvorgang und trifft keine Aussage zur materiellen Vollständigkeit, Rechtsfrist oder fachlichen Freigabe.

## Wann gilt die Regel?

Für bestehende Workflows, manuelle Erledigungen, E-Mail-/n8n-Handoffs sowie die bereits definierten automatischen Schritterledigungen bei Anforderungsabschluss und Formularabgabe. Datenbanktrigger gelten unabhängig vom aufrufenden Prozess.

## Benötigte Angaben

Aktueller Workflowstatus, sämtliche zugehörigen Schritte und deren Erledigungsstand; bei manuellen Änderungen aktueller Kanzleizugriff. Feedback benötigt zusätzlich die Voraussetzungen aus CLIENT-FEEDBACK-001.

## Entscheidungslogik

- Änderungen sperren den einzelnen Schritt und anschließend dessen Instanz. Der gemeinsame Instanzlock serialisiert parallele Änderungen verschiedener Schritte; der Abschluss berücksichtigt die danach sichtbaren übrigen Schritte.
- Ein aktiver nichtleerer Workflow ohne offenen Schritt erhält COMPLETED und einen technischen Abschlusszeitpunkt. Ein abgeschlossener Workflow mit wieder offenem Schritt wird ACTIVE und verliert den Abschlusszeitpunkt. Leere Workflows werden nicht automatisch abgeschlossen.
- Manuelle Erledigung, Wiederöffnung und das Starten einer automatisierten Aktion sind bei PAUSED oder CANCELLED gesperrt. Ein alter Browserstand kann den aktuellen Status nicht überschreiben. Fehlgeschlagene manuelle Änderungen werden in der Oberfläche angezeigt und der optimistische Haken zurückgenommen.
- Eine manuelle Aufgabe ist mit dem Abhaken ausgeführt. Alle anderen Schrittarten lassen sich erst abhaken, wenn ihre Wirkung eingetreten ist: beim Upload ein Dokument, bei Anforderung und Formular der erzeugte Vorgang, bei der E-Mail die Annahme für alle Empfänger, bei n8n die Übergabe. Die Server-Action weist alles andere ab; Workflow-Ansicht, Arbeitskorb und „Mein Tag“ bieten dafür keinen Haken an.
- „Ohne Ausführung erledigen“ schließt einen nicht ausgeführten oder unklaren Schritt mit einer Begründung ab. Begründung, Schrittart und Stand stehen im Audit, die Begründung zusätzlich als Kommentar am Schritt. Während einer laufenden Ausführung und nach einer erfolgten ist der Weg gesperrt.
- Jedes Abhaken und jedes Zurücksetzen wird auditiert. Ein Aufruf, der den bestehenden Stand nur wiederholt, schreibt nichts.
- Ein im Schritt hinterlegtes n8n-Event geht je Schritt höchstens einmal hinaus: bei Aufgabe und Dokument mit dem Abhaken, bei allen anderen Schrittarten mit dem Anstoßen. Für den n8n-Schritt ist die Übergabe die Ausführung; für die anderen Schrittarten hängt der Abschluss nicht davon ab. „Ohne Ausführung erledigen“ sendet nichts.
- Fand das n8n-Event keine zustellbare Route, gilt es nicht als versandt. Ein ausdrücklich erneutes Anstoßen oder Abhaken plant es mit den dann gültigen Routen neu; Abschluss und Protokoll nennen dann die Person, die erneut anstößt. Hat eine Zustellung schon einen Versuch hinter sich, kann n8n sie erhalten haben; sie wird auf diesem Weg nicht erneut geplant.
- Nach einer Wiederherstellung aus einer Sicherung geht ein n8n-Event, das damals noch wartete, nicht von selbst hinaus. Es gilt als nicht zugeordnet; ein ausdrücklich erneutes Anstoßen plant es genau einmal (Nachtrag 22. Dezember 2026, ungeprüfter Entwurf).
- Fehlt die im Schritt gewählte Vorlage oder ist sie deaktiviert, scheitert das Anstoßen vor jeder Wirkung mit einem Hinweis; Inline-Felder ersetzen sie nicht. Ohne Betreff oder Text geht keine E-Mail hinaus, ohne Titel entsteht keine Anforderung. Eine Vorlage, die Workflow-Vorlagen oder offene Schritte verwenden, lässt sich nur deaktivieren.
- Anforderungs- und Formularschritte benachrichtigen den Mandanten mit demselben Versandauftrag wie manuell angelegte Anforderungen (MAIL-OUTBOX-001).
- Bei einem E-Mail-Schritt mit unklarem Versandausgang wird die betroffene Adresse nicht automatisch erneut angeschrieben. Ein erneuter Versand verlangt eine ausdrückliche Entscheidung und wird auditiert. Eindeutig abgelehnte Adressen lassen sich ohne Rückfrage erneut anstoßen.
- Bereits angestoßene externe Handlungen und tatsächliche Anforderungs-/Formularantworten dürfen ihren Schritt nachträglich erledigen. Eine bestehende Pause oder ein Abbruch bleibt dabei erhalten. Erst ausdrückliches Fortsetzen beziehungsweise Wiederherstellen bewertet die inzwischen eingegangenen Erledigungen erneut.
- Zeitgesteuertes Fortsetzen verlangt beim Schreiben weiterhin PAUSED und einen erreichten Pausentermin. Eine parallele Verlängerung oder ein Abbruch wird weder überschrieben noch als erfolgreicher Resume auditiert. Die Evidence beim Fortsetzen oder Wiederherstellen enthält den tatsächlichen Endstatus nach der Schritterledigungsprüfung, also gegebenenfalls bereits COMPLETED.
- Ein neuer technischer Abschluss mit vorgemerktem Kontakt und aktiviertem Feedback schreibt atomar eine dauerhafte Verarbeitungsmarkierung. Web oder Worker verarbeiten Einladung, Prüfungen, Evidence und Abschlussmarkierung gemeinsam. Doppelte Läufe oder erneute Schritterledigung erzeugen keine zweite Einladung für denselben Meilenstein.
- Die Feedback-Kontaktauswahl sperrt ausschließlich die Instanz und liest deren Status danach erneut. Ein paralleler letzter Schritt kann deshalb weder eine Auswahl übersehen noch deren Einladung durch einen veralteten ACTIVE-Stand verhindern. Die Auswahl verändert keine Schritte und hält die Sperrreihenfolge der Schritterledigung ein.

### Stand und Abschluss je Schrittart

| Schrittart  | Ausgeführt, sobald                            | Abhaken danach                    | Selbsttätiger Abschluss       |
| ----------- | --------------------------------------------- | --------------------------------- | ----------------------------- |
| Aufgabe     | mit dem Abhaken                               | jederzeit                         | nein                          |
| Dokument    | mindestens ein nicht gelöschtes Dokument      | von Hand                          | nein                          |
| Anforderung | Anforderung und Versandauftrag gespeichert    | von Hand                          | mit Abschluss der Anforderung |
| Formular    | Formular, Anforderung und Auftrag gespeichert | von Hand                          | mit Abgabe des Formulars      |
| E-Mail      | alle Empfänger vom Mailserver angenommen      | nur nach einem Zurücksetzen nötig | mit der letzten Annahme       |
| n8n-Webhook | Ereignis an eine zustellbare Route übergeben  | nur nach einem Zurücksetzen nötig | mit der Übergabe              |

Nicht ausgeführt, laufend oder unklar heißt: kein Haken. Erlaubt sind dann nur
Anstoßen, erneuter Versand nach Rückfrage und „Ohne Ausführung erledigen“,
während einer laufenden Ausführung keiner davon.

## Ausnahmen und Grenzfälle

Ein bereits bestätigter externer Versand kann durch einen anschließend abgebrochenen Workflow nicht rückgängig gemacht werden. Sein Erledigungsnachweis bleibt erhalten, ohne den Abbruch umzudeuten. Bereits inkonsistente historische Instanzen werden durch die Migration nicht rückwirkend als abgeschlossen freigegeben; bei einer nachfolgenden ausdrücklichen Schrittänderung wird der aktuelle Stand neu bewertet. Historische Feedbackeinladungen werden nicht nachträglich versandt.

## Beispiele

Zwei Mitarbeiter erledigen gleichzeitig die letzten zwei Schritte. Nach beiden Transaktionen ist die Instanz abgeschlossen. Eine während eines pausierten Workflows eingereichte Portalantwort erledigt den zugehörigen Schritt; die Instanz bleibt pausiert, bis sie ausdrücklich fortgesetzt wird.

## Umsetzung in TaxTronik

Die manuelle Schrittanlage, eine Terminänderung und das Pausieren prüfen
eingetragene Tage vor der Statusänderung. Die frühere Musterprüfung ließ
ein unmögliches Datum wie den 31. April als 1. Mai speichern. Die
Action-Tests prüfen die Ablehnung und einen gültigen Schalttag.

Fälligkeiten gelten als Berliner Kalendertage. Überfällig ist ein Schritt erst
am Tag danach; das gilt gleich in der Mandantenakte, im Cockpit und in der
globalen Übersicht. Deren Kennzahlen zählen alle sichtbaren Vorgänge des
Filters, die Liste zeigt 50 je Seite. Beim Start wird die Fälligkeit eines
Schritts ab dem Berliner Kalendertag gerechnet, die Antwortfrist einer
Anforderung zur selben Berliner Uhrzeit. Die Eingabe in der Schrittzeile
speichert erst mit Enter oder beim Verlassen des Felds, Escape verwirft; Server
und Datumsfelder nehmen Tage von 2000 bis 2099 an. Notizen zu Pause, Abbruch und
Wiederherstellen nennen Berliner Zeit und den Namen der handelnden Person.

„Schritt hinzufügen“ trägt ohne Auswahl die anlegende Person ein. Nur ein
ausdrückliches `null` an der Action legt einen Schritt ohne Zuständige an.

Beim Öffnen des Pausendialogs ist der Wiederaufnahmetag leer. Die Datumauswahl
beginnt mit dem aktuellen Berliner Kalendertag. Beim Absenden prüft der
Browser die Untergrenze und gibt für eine unbefristete Pause einen leeren
Termin als `null` weiter. Die Server-Action prüft das Datumsformat und erlaubt
auch gültige historische Tage. Ein eingetragener Wiederaufnahmetag wird als
00:00 Uhr UTC gespeichert. Der Worker berücksichtigt ihn ab diesem Zeitpunkt
bei seinem Fünf-Minuten-Lauf, in Berlin also im Winter ab 01:00 Uhr und im
Sommer ab 02:00 Uhr.

Die Forward-Migration installiert gemeinsame Sperr- und Reconcile-Trigger. Der Webadapter verwendet dieselbe Sperrreihenfolge für das atomare Statusgate. Die gespeicherten Felder feedbackPendingAt und feedbackProcessedAt bilden eine begrenzte interne Dispatch-Queue; der minütliche Worker revalidiert Kontakt, Mandat, Modul und aktuellen Zugriff des Workflow-Erstellers. Technische Fehler bleiben mit verzögertem erneutem Versuch offen, ohne spätere Vorgänge dauerhaft zu blockieren.

Ein Workflow lässt sich nur mit einem Sachverhalt desselben Mandanten starten. Der
Fremdschlüssel prüft nur die Existenz, die Datenbank nur, ob die Person beide
Mandanten bearbeiten darf. Der Fortsetzungsjob zählt seine Obergrenze von 500
Instanzen nur für Instanzen, die er bearbeitet. Instanzen eines Tenants mit
abgeschaltetem Modul und in diesem Lauf fehlgeschlagene Instanzen belegen die
Auswahl nicht mehr.

Das n8n-Event wird mit der Schrittänderung vorgemerkt und nach dem Commit an die
Outbox übergeben. Scheitert die Übergabe technisch, holt der Worker sie nach
(`workflow-n8n-dispatch`). Bis zum 22. Dezember 2026 blieb ein ohne Route
angestoßener Schritt über seinen Dedupe-Schlüssel dauerhaft gesperrt, und ein an
Aufgabe oder Dokument hinterlegtes Event wurde nie gesendet.

Ungeprüfter Entwurf (28. Dezember 2026): Geänderte Fälligkeit und Zuständigkeit eines Schritts stehen
mit altem und neuem Wert im Audit (`workflow.item.due_date`, `workflow.item.assignee`). Der
Abbruch nennt dort den tatsächlichen vorherigen Status.

Ungeprüfter Entwurf (28. Dezember 2026): Abschluss einer Anforderung und Abgabe eines
Formulars erledigen den zugehörigen Schritt auch dann, wenn die handelnde Person den
Vorgang nicht sieht, und nur in Vorgängen desselben Mandanten.

Ungeprüfter Entwurf (29. Dezember 2026): Ob eine Person einen Schritt anstoßen darf,
entscheidet sich vor dem Versand oder der Übergabe an n8n. Den Ausgang verbucht danach der
Systemprozess, auch wenn der Zugriff auf den Mandanten währenddessen entfallen ist: Eine
angenommene Mail gilt als versendet, eine abgelehnte als abgelehnt, und ein nicht
übergebener n8n-Schritt ist wieder frei. Schritt und Protokoll nennen die Person, die
angestoßen hat. Dass der Schritt trotz entfallenen Zugriffs in ihrem Namen erledigt wird, ist
Auslegung der Umsetzung und von der Kanzlei noch zu bestätigen.

## Bekannte Abweichungen und Grenzen

Historische Instanzen mit bereits vollständig erledigten Schritten und weiterhin ACTIVE werden durch diese Migration nicht rückwirkend repariert. Ohne eine nachfolgende Schrittänderung oder ein ausdrückliches Fortsetzen bleibt deren bisheriger Status bestehen; eine Bestandsbereinigung und die organisatorische Prüfung dieser Altvorgänge stehen aus.

Keine fachliche Freigabe. Der technische Abschluss ersetzt keine Kanzleiprüfung, Fristenkontrolle oder rechtliche Wirksamkeitsprüfung. Ein physischer SMTP-/n8n-Handoff bleibt von der späteren lokalen Speicherung und einer zwischenzeitlichen organisatorischen Entscheidung zu unterscheiden.

## Fachliche Prüffragen

Welche Schritte bilden den beabsichtigten Arbeitsvorgang vollständig ab? Welche Kontrollen müssen vor manueller Erledigung erfolgen, und genügt für „Ohne Ausführung erledigen“ eine Begründung der handelnden Person? Welche Zuständigkeit überwacht Antworten während einer Pause und entscheidet über Fortsetzen oder Abbruch?

## Technische Nachweise

Der Chromium-Test in `client-operational-dates.spec.ts` öffnet den Dialog
mit der Browserzeitzone Los Angeles am 2. Juli 2026 um 00:30 Uhr Berliner Zeit.
Der 1. Juli bleibt beim Absenden im Formular. Der 2. Juli erreicht die
Action als `2026-07-02`, die unbefristete Pause als `null`.

Die referenzierten PostgreSQL-Tests mit getrenntem Owner-/App-Zugang prüfen parallele letzte Schritte, Abbruchgrenzen, Request- und Portal-Formulartrigger, Fortsetzen sowie Feedback-Idempotenz, Mindestabstand und Rollback bei Evidence-Fehlern. Unit-Tests prüfen manuelle Statusgates und Resume-CAS. Diese Nachweise sind keine fachliche Freigabe.

`schritt-abschluss-db.test.ts` prüft je Schrittart gegen PostgreSQL mit der
App-Rolle Abhaken, Zurücksetzen, Abschluss ohne Ausführung, Audit und
Datumsgrenzen; `schritt-ausfuehrung-db.test.ts` die Benachrichtigung des
Mandanten, fehlende und deaktivierte Vorlagen sowie unklare und abgelehnte
Empfänger; `n8n-schritt-db.test.ts` den Zeitpunkt und die Einmaligkeit des
n8n-Events sowie das erneute Anstoßen nach Anlage oder Aktivierung der Route.
`schritt-ausfuehrung-db.test.ts` entzieht der Person außerdem während des Versands und der
Übergabe den Zugriff. Vor der Änderung meldete die Anwendung dann eine abgelehnte Mail als
versendet, ließ den Empfänger unklar und sperrte einen nicht übergebenen n8n-Schritt für
eine halbe Stunde.
`workflow-due-date.spec.ts` tippt eine Fälligkeit in Chromium und Firefox über
die Tastatur ein.

`workflow-auto-resume.test.ts` belegt, dass abgeschaltete Module und dauerhaft
scheiternde Instanzen andere nicht aufhalten und die Obergrenze je Lauf bleibt:
Sind mehr als 500 Instanzen fällig, wählt jeder Lauf zufällig aus. Die
Bindung des Workflow-Starts an den Mandanten des Sachverhalts hat keinen eigenen
Test.
