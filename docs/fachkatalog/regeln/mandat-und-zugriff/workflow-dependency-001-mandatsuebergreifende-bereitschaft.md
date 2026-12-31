---
id: WORKFLOW-DEPENDENCY-001
title: Mandatsübergreifende Workflow-Bereitschaft aus ausdrücklich verbundenen Vorgängern anzeigen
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
    Die abgegrenzte Produktfunktion ist implementiert; eine fachliche Freigabe
    und weitergehende materielle oder externe Vollständigkeitszusagen fehlen.
sources:
  - kind: product_documentation
    citation: Modulbeschreibung Mandatsorganisation und Erweiterungsgrenzen
    path: docs/development/module/mandate-expansion.md
    checked_at: '2026-08-31'
    primary: true
code_refs:
  - packages/db/prisma/migrations/20260906170251_workflow_lifecycle/migration.sql
  - apps/web/src/server/mandate-expansion/service.ts
  - apps/web/src/server/mandate-expansion/dependencies.ts
  - apps/web/src/server/mandate-expansion/model.ts
  - apps/web/src/app/staff/(protected)/mandate-expansion/dependencies/page.tsx
  - packages/db/prisma/migrations/20260831120000_mandate_expansion/migration.sql
  - packages/db/prisma/migrations/20260831270000_workflow_dependency_period/migration.sql
  - packages/db/prisma/migrations/20261228120000_workflow_vorleistung_benennen/migration.sql
  - packages/db/prisma/migrations/20261228150300_vorgangswaechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228160300_workflow_abhaengigkeiten_funktionen/migration.sql
  - packages/db/prisma/migrations/20261231630000_anonymisierter_mandant_ohne_angaben/migration.sql
test_refs:
  - packages/db/src/__tests__/workflow-lifecycle.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/model.test.ts
  - packages/db/src/__tests__/workflow-dependencies.test.ts
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/dependencies-year.test.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/abhaengigkeit-gesperrt-db.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx
  - apps/web/src/server/auth/__tests__/client-access-filter-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/service.test.ts
feature_refs:
  - docs/development/module/mandate-expansion.md
related_rules:
  - WORKFLOW-LIFECYCLE-001
  - ACCESS-CLIENT-MODE-001
  - REQ-LIFECYCLE-001
tags:
  - mandatsorganisation
  - arbeitsstand
  - menschliche-pruefung
---

# WORKFLOW-DEPENDENCY-001 — Mandatsübergreifende Workflow-Bereitschaft aus ausdrücklich verbundenen Vorgängern anzeigen

## Kurzfassung

Die Kanzlei kann Schritte verschiedener Mandanten ausdrücklich miteinander verbinden. Die Arbeitsübersicht zeigt einen abhängigen Schritt als bereit, wenn sämtliche dokumentierten Vorgänger erledigt und deren Vorgänge weder pausiert noch abgebrochen sind. Es werden keine Steuerfristen, Workflows oder Mandantenantworten automatisch abgeschlossen.

## Wann gilt die Regel?

Die Regel gilt im optionalen Modul `workflowDependencies`. Sie ist eine organisatorische Bereitschaftsanzeige und keine gesetzliche Frist- oder Bearbeitungssperre in sämtlichen Fachmodulen.

## Benötigte Angaben

Vorgänger- und Nachfolgerschritt mit bestehender Workflow- und Mandantenreferenz, ausdrücklich bestätigtes Veranlagungsjahr beider Vorgänge, Tenant und berechtigter Mitarbeiter.

## Entscheidungslogik

- Anlage und Entfernung prüfen Zugriff auf beide Mandanten.
- Verbindungen verlangen dasselbe ausdrücklich bestätigte Veranlagungsjahr. Bestehende Vorgänge bleiben ohne Bestätigung unzugeordnet; Namen und Erstellungsdatum begründen keinen historischen Jahresbezug. Vor einer Änderung des Jahres müssen vorhandene Verbindungen ausdrücklich entfernt werden. Führt eine zu einem Schritt eines gesperrten Mandanten, sagt die Meldung das ohne Namen und verweist an Partner oder Admin, die sie sehen und entfernen können.
- Ist der Mandant eines der beiden Schritte anonymisiert, zeigt die Übersicht die Verbindung ohne Angabe zu diesem Mandanten allen, die beide Akten öffnen dürfen, und lässt sie entfernen. Neu verbinden lässt sich sein Schritt nicht. Ist er Vorgänger, bleibt die Bereitschaft nicht feststellbar, bis die Verbindung entfernt ist.
- Bereitschaftsanzeige, Meldung bei einem Kreis und Nachricht nennen einen Schritt eines anonymisierten Mandanten nur „Anonymisierter Mandant“, ohne Vorgang, Schritt und Ansprechpartner. Das gilt für die Leitung ebenso wie für Personen ohne Zugriff auf diesen Mandanten. Hängt sein Schritt von einem zugänglichen ab, erfahren Personen ohne Zugriff davon nichts.
- Selbstverknüpfungen, gleichmandatige Verbindungen und direkte oder mittelbare Zyklen werden abgewiesen.
- Bei einem Zyklus nennt die Meldung jeden Schritt, der auf dem kürzesten Weg zwischen den beiden gewählten liegt: Mandant, Vorgang, Schritt und Ansprechpartner. Das gilt auch für Schritte gesperrter Mandanten.
- Ansprechpartner sind die bearbeitende Person des Schritts und die Zuständigen des Mandanten, soweit sie aktiv sind und die Akte öffnen dürfen, sonst Admin und Partner.
- Alle dokumentierten Vorgänger müssen erledigt sein. Ein wieder geöffneter, pausierter oder abgebrochener Vorgänger hebt die Bereitschaftsanzeige beim erneuten Laden auf.
- Nicht zugängliche Vorgänger werden nicht aus der Bewertung weggelassen: der Nachfolger erhält keine positive Bereitschaftszusage. Die Bereitschaftsanzeige nennt sie mit Mandant, Vorgang, Schritt und Ansprechpartner als „nicht einsehbar“. Ob sie erledigt, pausiert oder abgebrochen sind, sagt sie nicht.
- Ein hinzugefügter oder entfernter Zusammenhang wird auditiert; der fachliche Status beider Workflow-Schritte bleibt unverändert. Besteht eine gewählte Verbindung schon, ändert sich nichts, und es entsteht kein Protokolleintrag. Besteht eine zu entfernende nicht mehr, sagt die Meldung das.
- Ein Schritt eines gesperrten Mandanten gilt bei Anlage und Entfernung als nicht gefunden.
- Eine Wiederöffnung eines erledigten Vorgängerschritts erzeugt bei aktivem Modul eine interne Nachricht an den aktuell zugänglichen, aktiven Bearbeiter des Nachfolgers, hilfsweise dessen Workflow-Ersteller. Die Nachricht nennt Mandant, Vorgang, Schritt und Ansprechpartner des Vorgängers, auch bei einem gesperrten Mandanten. Entfällt der Mandantenzugriff, wird kein neuer Hinweis erzeugt; alte Hinweise werden durch die vorhandene Empfänger-RLS unsichtbar.

## Ausnahmen und Grenzfälle

Der Zugriff auf einen Nachfolgeschritt beinhaltet keinen Zugriff auf dessen Vorgänger. Die Anzeige ist der aktuelle Stand beim Seitenabruf, kein dauerhaft gespeicherter Freigabesnapshot. Ein Schritt ohne Abhängigkeiten erhält durch dieses Modul keine zusätzliche Bereitschaftszusage.

Meldung bei einem Kreis, Bereitschaftsanzeige und Nachricht nennen einen Schritt auch Personen ohne Zugriff auf dessen Mandanten (Entscheidungen der Kanzlei vom 28. Dezember 2026, ungeprüfter Entwurf): Wer auf ihn wartet oder an ihm scheitert, soll wissen, wo es hakt, und die Ansprechpartner fragen können. Einen Zugriff auf die Akte gibt das nicht. Voraussetzung ist der Zugriff auf den Schritt, der davon abhängt:

- Meldung bei einem Kreis: Zugriff auf beide gewählten Schritte; fehlt er bei einem, erscheint nur die allgemeine Ablehnung. Genannt werden allein die Schritte dazwischen.
- Bereitschaftsanzeige und Nachricht: Zugriff auf den Nachfolger. Genannt wird allein dessen unmittelbarer Vorgänger, nicht, wovon dieser selbst abhängt.

Die Entscheidungen sagen nichts zu abgebrochenen Nachfolgern. Auslegung der Umsetzung, von der Kanzlei noch zu bestätigen: Ist der Vorgang des Nachfolgers abgebrochen, wartet niemand mehr; dann steht in der Anzeige nur „Vorleistung“, und die Nachricht nennt keinen Namen. Ist der Nachfolger erledigt oder pausiert, bleibt der Name stehen, weil eine Wiederöffnung ihn betreffen kann.

## Beispiele

### Normalfall

Die berechtigte Kanzleiperson prüft den zugänglichen Arbeitsstand und protokolliert die ausdrücklich gewählte fachliche Handlung. Der aktuelle Stand und seine Nachweise bleiben getrennt erkennbar.

### Grenzfall

Der Arbeitsstand hat sich zwischen Anzeige und Bestätigung geändert oder ein erforderlicher Zugriff entfällt. Die Aktion bricht ab; die Person lädt neu und prüft erneut. Es wird keine Freigabe unterstellt.

## Umsetzung in TaxTronik

WORKFLOW-LIFECYCLE-001 vereinheitlicht die technische Schritterledigung. Parallele letzte Schritte und automatische Abschlüsse stimmen den Elternstatus atomar ab. Pausierte oder abgebrochene Vorgänger behalten ihre organisatorische Entscheidung auch bei einer verspäteten Quellantwort; die Bereitschaft wird dadurch nicht unbeabsichtigt positiv. Eine spätere ausdrückliche Wiederaufnahme bewertet den aktuellen Erledigungsstand erneut.

Eine normalisierte Kante referenziert beide bestehenden WorkflowItem-Datensätze. Tenant-RLS, Scope- und Perioden-Trigger sowie ein serialisierter Zykluscheck schützen die Beziehungen. Jahresbestätigungen werden mit erwartetem Altstand auditiert. Die Übersicht verlinkt auf die vorhandenen Workflow-Akten. Ein nicht öffentlich aufrufbarer DB-Trigger erkennt ausschließlich den Übergang von erledigt zu offen und erstellt einen an den Nachfolgermandanten gebundenen Hinweis. Modulaktivierung und Empfängerzugriff werden vor dem Insert erneut geprüft. Die Bezeichnung eines Schritts mit Ansprechpartnern bildet an allen drei Stellen derselbe Baustein in der Datenbank; er lässt bei einem anonymisierten Mandanten alles andere weg.

Kreissuche, Bereitschaft und Bezeichnungen hängen seit dem 28. Dezember 2026 nicht mehr davon ab, welche Schritte die handelnde Person lesen kann. `app.workflow_dependency_list` liefert Verbindungen, deren abhängiger Schritt zugänglich ist, samt Stand der Vorleistung. `app.workflow_dependency_cycle` sucht über alle Verbindungen der Kanzlei und nennt die Schritte dazwischen nur, wenn beide gewählten zugänglich sind. `app.workflow_step_label` antwortet Personen der Kanzlei nur für zugängliche Schritte und deren unmittelbare Vorleistungen, für Kontakte im Portal nie. `app.workflow_instance_linked` sagt nur, ob ein zugänglicher Vorgang verbunden ist; davon hängt ab, ob sein Jahr geändert werden darf.

Die Übersicht zeigt alle Verbindungen, deren abhängigen Schritt die Person sieht, und
bewertet die Bereitschaft aus sämtlichen Vorgängern. Je Auswahlfeld bietet sie die
1.000 neuesten Schritte an und sagt das, wenn es mehr gibt; ältere erreicht die Suche
nach Mandant, Vorgang, Schritt oder Veranlagungsjahr. Die Suche ändert die angezeigten
Verbindungen und ihre Bewertung nicht.

## Bekannte Abweichungen und Grenzen

Die bestehenden Bearbeitungsactions bleiben unverändert; die Abhängigkeit ist keine harte Ausführungssperre. Es gibt keine automatische fachliche Aussage, ob etwa eine Feststellung für eine Einkommensteuererklärung genügt. Ändert sich die zugrunde liegende fachliche Abhängigkeit, muss die Kanzlei sie ausdrücklich korrigieren.

Alle drei Stellen nennen auch einen als vertraulich gekennzeichneten Mandanten, also auch in Konflikt- und Geheimhaltungsfällen. Wer eine Verbindung zu einem vertraulichen Mandanten anlegt, macht dessen Namen damit allen sichtbar, die den Nachfolger öffnen dürfen.

Die Nachricht hält den Text vom Zeitpunkt der Wiederöffnung fest; spätere Umbenennungen oder Wechsel der Zuständigkeit ändern ihn nicht. Hinweise löscht der Betrieb ein Jahr nach ihrer Erstellung (DSGVO-OPERATIONAL-RETENTION-001). Die Anonymisierung eines Mandanten ändert sie nicht; sie kommt frühestens zehn Jahre nach Mandatsende in Betracht. Nachrichten von vor der Änderung bleiben ohne Bezeichnung.

## Fachliche Prüffragen

Welcher Vorgängerschritt dokumentiert tatsächlich die erforderliche Vorleistung? Muss ein konkreter Prozess über die Anzeige hinaus organisatorisch gesperrt werden? Gibt es vertrauliche Mandate, deren Name auch in Meldung, Bereitschaftsanzeige und Nachricht nicht erscheinen darf? Soll auch die Meldung beim Ändern des Jahres den gesperrten Mandanten mit Ansprechpartner nennen?

## Technische Nachweise

Tests prüfen Zyklen, mehrere Vorgänger, pausierte/abgebrochene Vorgänge und fehlenden Zugriff auf einen Endpunkt. Echte PostgreSQL-Tests belegen fehlende beziehungsweise unterschiedliche Jahre, gesperrte nachträgliche Jahresänderungen, Wiederöffnungsnachrichten, Modulpausen und aktuellen Empfängerzugriff. Für beide Richtungen ist belegt, dass die Leitung eine Verbindung zu einem anonymisierten Mandanten ohne dessen Namen und Schritt sieht, sie entfernt und das Jahr danach änderbar ist. Für Leitung und Personen ohne Zugriff ist belegt, dass Anzeige, Meldung bei einem Kreis und Nachricht zu ihm weder Vorgang noch Schritt noch Ansprechpartner nennen. Der Test der Meldung bei einem Kreis läuft über Seite und Action gegen PostgreSQL: verborgener Schritt samt Ansprechpartnern, Ersatz durch Admin und Partner, Reihenfolge mehrerer Schritte, keine Nennung unbeteiligter Vorgänge, ausgeschiedener oder nicht berechtigter Personen und nur die allgemeine Ablehnung, wenn ein gewählter Schritt gesperrt ist. Dieselbe Datei läuft auch mit einer Probe, die Schritte und Verbindungen gesperrter Mandanten in der Datenbank verbirgt. Sie prüft die Bereitschaftsanzeige (gesperrter Vorgänger ohne Stand und ohne dessen eigene Vorgänger), die Nachricht (Wortlaut, nur für die adressierte Person) und den abgebrochenen Nachfolger. Sie vergleicht Auswahl und Reihenfolge der Ansprechpartner aus der Datenbankfunktion mit der Empfängerauswahl der übrigen Hinweise und belegt, dass eine andere Kanzlei nichts erhält. Die Tests belegen keine steuerrechtliche Abhängigkeit.
