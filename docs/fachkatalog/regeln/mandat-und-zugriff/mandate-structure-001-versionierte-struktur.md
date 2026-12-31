---
id: MANDATE-STRUCTURE-001
title: Explizite Mandanten- und Beteiligungsstrukturen getrennt von GwG-Entscheidungen versionieren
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
  - apps/web/src/server/mandate-expansion/service.ts
  - apps/web/src/server/mandate-expansion/gwg-structure.ts
  - apps/web/src/components/mandate-expansion/gwg-structure-panel.tsx
  - apps/web/src/components/mandate-expansion/gwg-structure-form.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/structure/gwg-actions.ts
  - apps/web/src/server/mandate-expansion/artifacts.ts
  - apps/web/src/server/mandate-expansion/pdf.ts
  - apps/web/src/server/documents/pdf-fonts.ts
  - packages/db/prisma/migrations/20260831120000_mandate_expansion/migration.sql
  - packages/db/prisma/migrations/20260831180000_mandate_artifacts/migration.sql
  - packages/db/prisma/migrations/20260831200000_mandate_history_integrity/migration.sql
  - packages/db/prisma/migrations/20260831260000_gwg_structure_binding/migration.sql
  - packages/db/prisma/migrations/20260831260100_structure_version_seal/migration.sql
  - packages/db/prisma/migrations/20261222111001_gwg_structure_binding_anonymized_link/migration.sql
  - packages/db/prisma/migrations/20261222137000_gwg_structure_binding_hidden_revision/migration.sql
  - apps/web/src/app/staff/(protected)/mandate-expansion/structure/page.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/structure/editor.tsx
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261230200000_mandatsstruktur_zugriff/migration.sql
test_refs:
  - apps/web/src/components/mandate-expansion/__tests__/gwg-structure-panel.test.tsx
  - apps/web/src/server/mandate-expansion/__tests__/service.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/artifacts.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/pdf.test.ts
  - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
  - packages/db/src/__tests__/mandate-assistance-expansion.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/mandatsstruktur-zugriff.test.ts
  - apps/web/src/__tests__/zugriffsfaelle/uebergreifend-mandatserweiterung-db.test.ts
feature_refs:
  - docs/development/module/mandate-expansion.md
related_rules:
  - GWG-BENEFICIAL-OWNERS-001
  - GWG-PERSON-LINKS-001
  - GWG-REPRESENTATIVE-AUTHORITY-001
  - ACCESS-CLIENT-MODE-001
tags:
  - mandatsorganisation
  - arbeitsstand
  - menschliche-pruefung
---

# MANDATE-STRUCTURE-001 — Explizite Mandanten- und Beteiligungsstrukturen getrennt von GwG-Entscheidungen versionieren

## Kurzfassung

Eine interne Arbeitsstruktur verbindet ausdrücklich gewählte Mandanten sowie manuell erfasste Personen und externe Organisationen. Kanten beschreiben direkte Kapitalanteile, Stimmrechte oder sonstige Kontrolle. Das Speichern erzeugt eine neue Version; frühere Versionen werden nicht ersetzt. Eine Struktur ist weder Identitätsprüfung noch automatische Feststellung wirtschaftlich Berechtigter oder steuerlicher Organschaft.

## Wann gilt die Regel?

Die Regel gilt für das separat aktivierbare Modul `mandateStructure`, seine Tabellen-/Grafikbearbeitung und PDF-Ausgabe. GwG-Prüfsnapshots und -Freigaben werden nicht verändert. Es gibt keine automatische Synchronisation mit Personenankern oder anderen Mandantenakten.

## Benötigte Angaben

Ausgangsmandant, ausdrückliche Mandantenreferenzen, manuelle Namen externer Knoten, direkte Beziehungsart, optionaler Prozentwert, Erläuterung und Ausgangsrevision.

## Entscheidungslogik

- Der Mitarbeiter benötigt Zugriff auf den Ausgangsmandanten und alle tatsächlich referenzierten Mandanten. Fehlt ein Zugriff, wird die vollständige Struktur nicht ausgegeben oder verändert; auch PDF und Tabellen verbergen keine Namen nur optisch. Die Meldung nennt den fehlenden Zugriff, aber weder Zahl noch Namen der gesperrten Mandanten.
- Ist ein verknüpfter Mandant anonymisiert, erscheint er als neutraler Knoten „Anonymisierter Mandant“ ohne Aktenbezug. Vermerke seiner Verbindungen sind ausgeblendet, wörtliche Nennungen seines früheren Namens in freien Texten der Struktur ersetzt. Die Zugriffsprüfung auf alle verknüpften Akten bleibt bestehen. Eine neue Version übernimmt den neutralen Knoten oder lässt ihn weg; erst aus ihr entstehen wieder PDF und GwG-Bindung. Bereits abgelegte PDF mit dem früheren Namen bleiben gesperrt, frühere GwG-Bindungen mit neutralem Knoten lesbar.
- Mandantenknoten erhalten den tatsächlichen Namen aus der zugänglichen Akte; Gleichnamigkeit erzeugt keine Personenidentität.
- Fremde Kantenenden, Selbstkanten, doppelte gleichartige Kanten, Prozentwerte außerhalb 0 bis 100 und doppelte Mandantenreferenzen werden zurückgewiesen.
- Eine veraltete Ausgangsrevision blockiert das Speichern. Eine neue Version enthält eigene Knoten und Kanten; der Hash bindet deren Inhalt und Layout.
- Knoten und Kanten dürfen nur atomar mit ihrer neuen Version entstehen. Spätere Ergänzungen in alte Versionen, Änderungen und Löschungen werden zurückgewiesen; jede Ausgabe und GwG-Übernahme prüft den gespeicherten Quellenhash erneut.
- PDF enthält Grafik, vollständige Tabelle, Version und Hash. Sichtbar gekürzte Grafiklabels tragen dieselbe Knotennummer wie die vollständige Tabelle. Eingebettete Unicode-Schriften unterstützen internationale Namen; nicht unterstützte Zeichen sperren die Ausgabe ausdrücklich. Es berechnet keine mittelbaren Quoten und erteilt keine fachliche Freigabe.
- Die ausdrückliche Archivierungsaktion bindet Strukturversion, Quellenhash, Generatorversion und Ausgabedatei über das Uploadjournal. Download liest die vorhandene geprüfte Dateifassung. Auch generische Dokumentwege verlangen weiterhin Zugriff auf alle referenzierten Mandanten; die Ausgabe bleibt intern.
- Eine konkrete unveränderliche Version kann mit eigenem Vermerk und Bestätigung als Arbeitsgrundlage an die neueste offene GwG-Prüfung gebunden werden. Eine laufende Einreichung wird über den vorhandenen Mutationsclaim auf DRAFT zurückgesetzt. Die zuletzt gebundene Version lässt sich mit demselben Vermerk nicht unmittelbar noch einmal binden; unterschiedliche Zeilenumbrüche zählen dabei nicht. Die Übernahme gilt nur für die Prüfung, die Bindungen und die Mandantenart, die die Seite zeigt. Weicht der gespeicherte Stand ab, weist der Server sie ab, und die Seite lädt ihn nach; der eingegebene Vermerk bleibt stehen, die Bestätigung ist neu zu setzen (GWG-REPRESENTATIVE-AUTHORITY-001). Frühere Bindungen bleiben als Verlauf bestehen; abgeschlossene Prüfungen werden nicht verändert. Personen, Eigentumsquoten und fachliche Entscheidungen werden nicht automatisch in GwG-Rollen übernommen.
- Die GwG-Seite zeigt die vollständige gebundene Tabelle und Übernahmehistorie nur bei Zugriff auf alle verbundenen Mandanten. Der bestehende kontrollierte GwG-Vernichtungsübergang löst diese Verknüpfung, ihren Hash und ihren Vermerk; die separat geführte allgemeine Mandatsstruktur wird dadurch nicht als GwG-Aufzeichnung gelöscht.

## Ausnahmen und Grenzfälle

Mehrere Beziehungstypen zwischen denselben Knoten sind erlaubt. Wechselseitige Kapitalbeteiligungen werden dokumentiert und nicht automatisch rechtlich ausgewertet. Personen und Organisationen ohne Mandantenreferenz sind manuelle Angaben innerhalb dieser Akte.

## Beispiele

### Normalfall

Die berechtigte Kanzleiperson prüft den zugänglichen Arbeitsstand und protokolliert die ausdrücklich gewählte fachliche Handlung. Der aktuelle Stand und seine Nachweise bleiben getrennt erkennbar.

### Grenzfall

Der Arbeitsstand hat sich zwischen Anzeige und Bestätigung geändert oder ein erforderlicher Zugriff entfällt. Die Aktion bricht ab; die Person lädt neu und prüft erneut. Es wird keine Freigabe unterstellt.

## Umsetzung in TaxTronik

Version, Knoten und Kanten haben echte Fremdschlüssel, Tenant-RLS, Unveränderlichkeitsschutz und ergänzende Scope-Trigger. Die Grafikkoordinaten sind auch über Tabellenfelder bedienbar. Maximal 30 Knoten und 90 Kanten pro Version begrenzen den interaktiven Umfang. Grafik und Tabelle des PDF nennen Knoten- und Beziehungsarten mit denselben Bezeichnungen wie die Bearbeitung und Quoten mit Dezimalkomma (Druckfassung 2). Eine mit Druckfassung 1 begonnene Ablage behält ihren früheren Text mit technischen Codes. MandateArtifact bindet abgelegte PDF-Fassung und Datenstand; eine verlorene Speicherantwort wird im selben Intent fortgesetzt.

Die Strukturseite nennt alle abgelegten PDF-Fassungen, der Verlauf der GwG-Übernahmen
alle Übernahmen, deren Strukturversion die Person einsehen darf. Ist die geltende Übernahme
nicht einsehbar, sagt die Seite das ohne Inhalt, auch nach dem Abschluss der Prüfung, aber nicht
nach ihrer Vernichtung; in einer offenen Prüfung löst eine neue Übernahme sie ab. Die laufende
Nummer der Übernahme zählt deshalb auch verborgene mit (`app.gwg_structure_binding_revision`).

Knoten zu gesperrten Mandanten liefert die Datenbank nicht mehr aus. Vor dem Lesen fragt die
Anwendung deshalb `app.mandate_structure_accessible`, ob die Person den Ausgangsmandanten und
alle verknüpften bearbeiten darf. Bis zum 29. Dezember 2026 prüfte sie stattdessen den Rest
gegen den Quellenhash und meldete eine Verfälschung, wo nur der Zugriff fehlte.

## Bekannte Abweichungen und Grenzen

Es gibt keinen Registerabgleich, keine Summen-/Kontroll-/Schwelleninterpretation, keine automatische Organschaft und keinen GwG-Dossierexport. Die Grafik kann bei frei gewählter überlappender Positionierung unübersichtlich sein; die vollständige Tabelle bleibt maßgeblich. Aufbewahrung und Bereinigung der zusätzlichen Arbeitssnapshots benötigen eine eigenständige fachliche Einordnung; vorhandene Anonymisierung wird nicht als automatische Löschung dieser Versionshistorie zugesagt. Der frühere Name eines anonymisierten Mandanten bleibt in gespeicherten Versionen erhalten und wird nur in der Ausgabe ersetzt; abgewandelte Schreibweisen in freien Texten erkennt die Anwendung nicht.

## Fachliche Prüffragen

Welche Quelle belegt jede Beziehung? Welcher Stand ist fachlich freigegeben und wann ist er erneut zu prüfen? Welche Aufbewahrung gilt für die Arbeitssnapshots?

## Technische Nachweise

Tests prüfen Strukturgrenzen, Hashstabilität, veraltete Revisionen, fehlenden Zugriff auf einen verbundenen Mandanten und mehrseitige PDF-Ausgabe. `mandatsorganisation-db.test.tsx` prüft gegen PostgreSQL Anzeige, neue Version, gesperrtes altes PDF und GwG-Verlauf nach der Anonymisierung eines verknüpften Mandanten sowie die Anzeige einer abgebrochenen Ablage als „Ablage noch unvollständig“. Der Test bindet außerdem von Seiten mit früherer Mandantenart, einer anderen als der neuesten Prüfung und veraltetem Bindungsstand und erwartet jeweils die Abweisung ohne Speichern. Er übernimmt eine Version auch neben einer für die Person verborgenen Übernahme; `gwg-structure-panel.test.tsx` prüft, was danach im Formular stehen bleibt. `mandatsstruktur-zugriff.test.ts` prüft die Auskunft der Datenbank für Leitung, zuständige Personen, Systemprozesse, Portal und andere Kanzleien. Sie beweisen keine materielle Richtigkeit einer Beteiligung.
