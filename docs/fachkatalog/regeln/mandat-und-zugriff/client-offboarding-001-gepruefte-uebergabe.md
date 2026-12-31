---
id: CLIENT-OFFBOARDING-001
title: Mandatsübergabe vorbereiten und Mandatsende getrennt bestätigen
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
  - apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/offboarding-finish.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/page.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/offboarding/document-selection.tsx
  - apps/web/src/server/mandate-expansion/model.ts
  - apps/web/src/server/mandate-expansion/handover-scope.ts
  - apps/web/src/server/fristen/kontrollbuch.ts
  - apps/web/src/server/mandate-expansion/offboarding.ts
  - apps/web/src/server/mandate-expansion/artifacts.ts
  - apps/web/src/server/mandate-expansion/pdf.ts
  - apps/web/src/server/staff/names.ts
  - apps/web/src/server/documents/pdf-fonts.ts
  - packages/db/prisma/migrations/20260831120000_mandate_expansion/migration.sql
  - packages/db/prisma/migrations/20260831180000_mandate_artifacts/migration.sql
  - packages/db/prisma/migrations/20260831200000_mandate_history_integrity/migration.sql
  - packages/db/prisma/migrations/20261222129001_handover_check_per_statement/migration.sql
  - packages/db/prisma/migrations/20261228150200_bindungswaechter_verborgene_zeilen/migration.sql
test_refs:
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/mandatsorganisation-db.test.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx
  - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx
  - apps/web/src/server/mandate-expansion/__tests__/model.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/service.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/pdf.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/artifacts.test.ts
  - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
  - packages/db/src/__tests__/mandate-assistance-expansion.test.ts
  - packages/db/src/__tests__/mandate-handover-checks.test.ts
  - apps/web/src/server/mandate-expansion/__tests__/mandatsende-gleichzeitig-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
feature_refs:
  - docs/development/module/mandate-expansion.md
related_rules:
  - CLIENT-MANDATE-LIFECYCLE-001
  - TAX-CONTROL-STATUS-001
  - DOC-RETENTION-CLASS-001
  - GWG-RETENTION-DESTRUCTION-001
  - GWG-SELF-ONBOARDING-001
  - DSGVO-MANDATE-ANONYMIZATION-001
tags:
  - mandatsorganisation
  - arbeitsstand
  - menschliche-pruefung
---

# CLIENT-OFFBOARDING-001 — Mandatsübergabe vorbereiten und Mandatsende getrennt bestätigen

## Kurzfassung

ADMIN/PARTNER bereitet einen überprüfbaren Übergabeumfang vor und bestätigt das Mandatsende anschließend gesondert. Die Vorbereitung sammelt offene Steuertermine, offene Bescheidfristen und laufende Rechtsbehelfsverfahren, Anforderungen, aktive Portal-Kontakte und nicht vernichtete GwG-Prüfungen. Der Abschluss setzt das tatsächliche Mandatsende und sperrt Portalzugänge über den aktuellen Mandatsstatus.

## Wann gilt die Regel?

Die Regel gilt für das optionale Modul `mandateOffboarding`. Sie ergänzt die bisherige einfache Mandatsende-Aktion um Vorbereitung und Protokoll; sie entscheidet nicht automatisch über die rechtliche Herausgabepflicht einzelner Unterlagen.

## Benötigte Angaben

Bestehendes Mandat, tatsächliches Enddatum bis zum heutigen Datum, bestätigter Empfänger mit eindeutiger Kontakt-/Zustellangabe, ausdrücklich ausgewählte Dokumentfassungen mit zusätzlicher Freigabe sensibler Fassungen, Übergabevermerk zu offenen Vorgängen, Aufbewahrungsvermerk einschließlich ungeklärter Einzelfälle sowie getrennte Bedienbestätigungen.

## Entscheidungslogik

- Nur ADMIN/PARTNER mit Mandantenzugriff kann vorbereiten oder abschließen.
- Die Auswahl umfasst saubere, verfügbare Dokumentfassungen desselben Mandanten. Portalsichtbarkeit ist keine Herausgabefreigabe und kein Auswahlkriterium. Jede Auswahl speichert eigene Freigabe, handelnde Person, Zeitpunkt und bestätigten Empfänger. GwG-, interne, private und Personalunterlagen benötigen zusätzlich eine ausdrückliche sensible Freigabe pro Fassung; Personalunterlagen verlangen außerdem PAYROLL_MANAGE.
- Bescheide stehen im Prüfstand und im PDF-Protokoll, solange das Fristenkontrollbuch eine offene Frist führt (`TAX-CONTROL-STATUS-001`): Einspruchsfrist, Klagefrist, interner Prüftermin oder ungeklärte Fristlage, jeweils mit eigener Bezeichnung. Dazu kommen laufende Einspruchs- und Klageverfahren ohne offene Frist. Dieser Umfang ist ein ungeprüfter Entwurf vom Dezember 2026.
- Der Bestand des Mandats wird vollständig gelesen und gebunden; seine Größe begrenzt die Übergabe nicht. Begrenzt ist nur die Auswahl je Paket.
- Ein Hash bindet die bei der Vorbereitung gelesene Arbeitsgrundlage. Hat sie sich vor Abschluss geändert, ist eine erneute Vorbereitung erforderlich.
- Der Abschluss bestätigt zusätzlich den in der Oberfläche angezeigten Freigabehash aus Empfänger, ausgewählten Fassungen, Einzelbestätigungen und Vermerken. Ein alter Browserstand darf keinen zwischenzeitlich geänderten Übergabeumfang beenden.
- Eine ausdrückliche Archivierungsaktion legt ein getrenntes PDF-Prüfprotokoll und ZIP-Teile nach Schutzklasse und Größenlimit ab. ZIPs enthalten exakt ausgewählte Originalfassungen und ihr Inhalts-/Hash-/Freigabeverzeichnis. PDF und Manifest binden Freigabestand und Generatorversion; Uploadjournal und konkrete Dokumentfassung binden die erzeugten Bytes. Größe und Hash geladener Originale werden geprüft.
- Personalteile und ein entsprechendes Protokoll bleiben zusätzlich payroll-geschützt. GwG-Kopien und ein GwG-enthaltendes Protokoll verwenden die GwG-Klasse und den vorhandenen Vernichtungspfad. Quelldokumente und deren Aufbewahrungsfristen bleiben unverändert. Keine Ausgabe wird pauschal über das Portal geteilt.
- Download liefert nur archivierte saubere Fassungen und prüft weiterhin Quellenverfügbarkeit, Schutzklasse und Zugriff. Entfällt eine Quelle durch Vernichtung, wird die Ausgabe nicht neu aus historischen Angaben erzeugt. Fehlende Fremdschlüsselziele werden nur bei tatsächlicher Quellenvernichtung gelöst.
- Vor dem gesonderten Abschluss müssen Protokoll und alle Teile des aktuellen Freigabestands vollständig abgelegt sein. Eingebettete Unicode-Schriften verhindern stille Namensersetzungen; nicht unterstützte Zeichen sperren die PDF-Ausgabe ausdrücklich.
- Der gesonderte Abschluss setzt `mandateEndedAt` und protokolliert den Vorgang. Offene GwG-Einladungen widerruft er in derselben Transaktion (`GWG-SELF-ONBOARDING-001`). Offene Fristen und Anforderungen bleiben unverändert.
- Mit dem Mandatsende beendet die Datenbank in derselben Transaktion alle Portalsitzungen des Mandanten (`ACCESS-TENANT-RLS-001`). Eine Wiederaufnahme belebt sie nicht.
- Vorhandene GwG-/DSGVO-Queues verwenden ihren bestehenden Mandatsende-Anker. Dokumentbezogene GoBD-Fristen werden nicht auf den Endtag umgestellt.

## Ausnahmen und Grenzfälle

Ein Download beweist keine tatsächliche Herausgabe oder Kenntnisnahme des Nachfolgeberaters. Ungeklärte individuelle Aufbewahrungsgründe sind im Vermerk offenzuhalten; das Modul ist keine allgemeine Legal-Hold-Engine. Eine Wiederaufnahme stellt weder vernichtete Daten wieder her noch löscht sie bereits erzeugte Übergabenachweise.

## Beispiele

### Normalfall

ADMIN/PARTNER bestätigt einen Nachfolgeberater und gibt zwei interne Dokumentfassungen ausdrücklich einschließlich ihres Schutzbedarfs frei. Die Anwendung archiviert Protokoll und passenden ZIP-Teil. Nach Prüfung der gespeicherten Ausgaben bestätigt die Person das Mandatsende; die Originale bleiben unverändert.

### Grenzfall

Ein gemischter Umfang enthält Rechnungen, Personal- und GwG-Unterlagen. Ohne zusätzliche sensible Freigabe oder erforderliches Personalrecht scheitert die Aktion. Mit geprüfter Freigabe entstehen getrennte Teile unter ihren Schutzklassen. Ein nachträglich vernichtetes GwG-Original wird weder aus einem gespeicherten Intent rekonstruiert noch über allgemeine Dokumentwege ausgegeben.

## Umsetzung in TaxTronik

Beim Öffnen der Vorbereitung schlägt das Formular den aktuellen Kalendertag in Europe/Berlin als tatsächliches Mandatsende vor. Ein bereits vorbereiteter Endtag hat Vorrang. Formular und Server akzeptieren einen gültigen Kalendertag bis einschließlich heute in derselben Zeitzone. Das gewählte Enddatum wird weiterhin als Datenbanktyp DATE gespeichert. Den Zeitpunkt der Vorbereitung zeigt die Seite unter seinem Berliner Kalendertag an. Nach jedem Speichern der Vorbereitung ist ihre Bestätigung wieder leer; auch eine schon angekreuzte Bestätigung des Abschlusses entfällt, sobald sich der gespeicherte Prüfstand ändert. Nach „Zurück“ oder Neuladen sind beide Bestätigungen leer und die Felder zeigen den gespeicherten Stand; bis zur Behebung vom 30.12.2026 konnte der Browser frühere Eingaben wieder einsetzen.

Vorbereitung, Empfänger und einzelne Freigaben sind tenantgebunden gespeichert; Fassungen besitzen echte DocumentVersion-Fremdschlüssel. MandateArtifact und MandateArtifactSource binden Ausgaben und Quellen. Restriktive Dokument-RLS schützt auch generische Downloads; SQL-Trigger sichern Schutzklasse, interne Ablage und unveränderliche Nachweise. FK-getriebene Nullsetzung nach Vernichtung ist eng begrenzt. Freigaben und Ausgabequellen prüft die Datenbank beim Einfügen je Anweisung: Eine unzulässige Zeile weist die ganze Auswahl ab, und der Aufwand wächst nicht mit Auswahl mal Dokumentbestand. Ändern und Löschen prüft sie weiterhin je Zeile. Der Abschluss serialisiert am Mandanten und prüft den Ausgangsstand erneut. Grenzen der Auswahl: 200 Dokumentfassungen, zusammen 100 MiB, je Fassung und ZIP-Quellenumfang 24 MiB. Die Seite zeigt den Dokumentbestand in Seiten zu 50 Fassungen; Angaben und Auswahl bleiben beim Blättern erhalten und werden erst mit dem Speichern übernommen. Ändert sich die Akte zwischen zwei Seiten, verlangt die Oberfläche eine ausdrückliche Übernahme des neuen Stands. Eine vor der Umstellung im Dezember 2026 gespeicherte, noch nicht abgeschlossene Vorbereitung mit offenen Bescheiden muss wegen des erweiterten Prüfstands erneut vorbereitet werden; bereits begonnene Ablagen behalten ihren Inhalt. Prüfprotokoll und Seite nennen freigebende Person, Schutzklasse, Steuerart und Status mit Namen und Bezeichnung und geben Zeitpunkte in Kanzleizeit an. Eine neue Ablage hält Namen und Bezeichnungen in ihrem Manifest fest (Fassung 3); die Kennungen bleiben daneben erhalten. Ablagen der Fassungen 1 und 2 behalten ihren Wortlaut und ihre Bytes. Zuvor druckte das Protokoll die interne Kennung der freigebenden Person, technische Codes und Zeitpunkte in Weltzeit. Quellobjekte werden weder gelöscht noch verschoben. Aufbewahrungsprüfung und Beendigung bleiben verschiedene Entscheidungen.

Die Seite zeigt alle Übergabevorgänge des Mandanten mit ihren Ablagen, den neuesten
zuerst.

## Bekannte Abweichungen und Grenzen

Der Vollständigkeitsumfang ist begrenzt: andere Fachbestände sind nicht pauschal Teil des Pakets; Auswahl und tatsächliche Herausgabepflicht bleiben Einzelfallentscheidungen. Es gibt keinen automatischen Versand, keine Fristbeendigung, keine automatische Löschung und keine automatische Löschfreigabe. Die Rolle ADMIN/PARTNER beweist keine Berufsträgerqualifikation. Zusätzliche Protokoll-/Arbeitsmetadaten haben keine zugesagte automatische allgemeine Löschregel; ihre organisatorische Aufbewahrungsprüfung bleibt offen.

## Fachliche Prüffragen

Welche Unterlagen müssen im konkreten Fall herausgegeben werden? Wer überwacht offene Fristen nach der Übergabe? Welche zusätzlichen Aufbewahrungsgründe und Fristanker bestehen?

## Technische Nachweise

Der Seitentest prüft den letzten Moment vor Berliner Mitternacht, die Sommer-Mitternacht und den Jahreswechsel an den sichtbaren Datumsfeldern einschließlich ihrer Obergrenze. Ein eigener Fall öffnet einen vorhandenen Entwurf mit historischem Endtag. Ein weiterer speichert eine geänderte Vorbereitung und prüft, dass beide Bestätigungen danach leer sind. Der Modelltest prüft an denselben Tageswechseln die Annahme des aktuellen Datums, seine DATE-Kodierung und die Ablehnung des Folgetags.

`mandatsorganisation-db.test.tsx` prüft als Anwendungsrolle Seite, Prüfstand und PDF-Protokoll mit offener Klagefrist und ungeklärter Fristlage, eine Übergabe mit 231 Dokumentfassungen und 1.001 Anforderungen über alle Seiten bis zum Abschluss, die Ablehnung nach einem nachträglichen Dokument sowie die Obergrenze der Auswahl. `einladung-db.test.ts` schließt eine Übergabe mit offener GwG-Einladung ab und prüft Widerruf, ungültigen Link und verweigerte Neuausstellung. `erfolgsmeldung-db.test.tsx` belegt, dass ein nicht bestätigter Session-Widerruf nach dem Abschluss auf der Seite steht.

`pdf.test.ts` und `artifacts.test.ts` lesen den Text des Protokolls auf Namen, Bezeichnungen und Kanzleizeit und prüfen, dass Manifeste der Fassungen 1 und 2 ihren früheren Text behalten.

`mandate-handover-checks.test.ts` prüft die Datenbankregeln als Anwendungsrolle: jede Ablehnung einer Freigabe oder Quelle samt Meldung, das Ändern und Löschen einzelner Zeilen sowie den Leseaufwand für 200 Fassungen, wenn der Planer die Tabellengröße nicht kennt.

`mandatsende-gleichzeitig-db.test.ts` schließt eine Übergabe ab, während eine zweite Verbindung Dokument, Anforderung, Strukturversion, Formular, GwG-Einladung oder Verweis anlegt: Beide Seiten warten aufeinander und verklemmen sich nicht; eine vorher angelegte Anforderung verlangt eine neue Vorbereitung, eine vorher angelegte Einladung wird widerrufen.

Tests prüfen echte Kalenderdaten, Zukunftsausschluss, PDF-Paginierung sowie die Ausgangsstand-, Rollen- und Umfangsgrenzen. Der technische Hash ersetzt keine fachliche Entscheidung.
