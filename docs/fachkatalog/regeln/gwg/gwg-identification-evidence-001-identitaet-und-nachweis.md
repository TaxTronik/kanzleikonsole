---
id: GWG-IDENTIFICATION-EVIDENCE-001
title: Identitätsangaben erheben und mit zugeordnetem Nachweis prüfen
domain: gwg
rule_type: statute
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Geldwäscheprävention
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    TaxTronik erfasst natürliche Personen und Rechtsträger strukturiert, bindet
    eingescannte Nachweise an eine konkrete Person und verlangt für die
    Freigabe verfügbare, virengeprüfte Belege. In einem bearbeitbaren Snapshot
    können Ausweissätze und Rechtsträgernachweise atomar durch neue Belege
    ersetzt werden. Abgelöste Zuordnungen bleiben als Alt-Nachweise sichtbar;
    irrtümliche Zuordnungen können gelöst werden, ohne Dokument oder
    Dateiversionen aus der Mandantenakte zu löschen. Ein Ausweissatz ist auf
    höchstens zwei Dateien begrenzt; je Person darf nur ein Ausweissatz aktiv
    sein.
    Unterstützt werden jedoch nur ausgewählte Nachweisarten; Echtheit, amtliche
    Registerdaten und alternative elektronische Identifizierungsverfahren
    werden nicht selbst verifiziert.
sources:
  - kind: official_law
    citation: § 10 Abs. 1 Nr. 1 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__10.html
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 11 Abs. 1, 3 und 4 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__11.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 12 Abs. 1 und 2 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__12.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 8 Abs. 1 bis 3 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__8.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-model.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-evidence.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-persons.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-identity-review-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-subjects-context.tsx
  - apps/web/src/server/gwg/identity-source.ts
  - apps/web/src/components/gwg/identity-capture.tsx
  - apps/web/src/lib/gwg/identity-viewport.ts
  - apps/web/src/server/gwg/verification.ts
  - apps/web/src/server/gwg/evidence-documents.ts
  - apps/web/src/server/gwg/identity-subject.ts
  - apps/web/src/server/gwg/revisions.ts
  - apps/web/src/server/gwg-onboarding/identity-persistence.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-id-doc-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/evidence-form-toggle.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/new-gwg-person-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-roles-panel.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/evidence-view-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/remove-evidence-link-button.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/select-current-identity-set-button.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
  - apps/web/src/server/gwg/representatives.ts
  - apps/web/src/server/gwg/reverification.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260801004300_gwg_identity_subjects_and_document_sets/migration.sql
  - packages/db/prisma/migrations/20260824213000_gwg_evidence_supersession/migration.sql
  - packages/db/prisma/migrations/20260826010000_gwg_representative_general_person_data/migration.sql
  - apps/web/src/server/gwg/identity-document-sets.ts
  - apps/web/src/server/gwg/identity-document-links.ts
  - apps/web/src/server/gwg/identity-document-confirmation.ts
  - apps/web/src/server/gwg/identity-document-validation.ts
  - apps/web/src/server/gwg/invalidated-identity-sets.ts
  - apps/web/src/server/gwg/persons.ts
  - apps/web/src/server/gwg/editable-check.ts
  - packages/gwg/src/check-lifecycle.ts
  - apps/web/src/server/gwg/identity-pdf-pages.ts
  - apps/worker/src/jobs/gwg-expiry-check.ts
  - packages/gwg/src/id-document-labels.ts
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-document-review-state.test.ts
  - apps/web/src/server/gwg/__tests__/identity-source.test.ts
  - apps/web/src/app/api/staff/gwg/identity-source/__tests__/route.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-ocr.test.ts
  - apps/web/src/server/gwg/__tests__/verification.test.ts
  - apps/web/src/server/gwg/__tests__/identity-subject.test.ts
  - apps/web/src/server/gwg/__tests__/representatives.test.ts
  - apps/web/src/server/gwg/__tests__/reverification.test.ts
  - apps/web/src/server/gwg/__tests__/evidence-documents.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/evidence-view-state.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
  - docs/anwenderdoku/dokumente.md
related_rules:
  - GWG-OCR-ASSIST-001
  - GWG-ACTIVATION-GATE-001
  - GWG-REPRESENTATIVE-AUTHORITY-001
  - GWG-BENEFICIAL-OWNERS-001
  - GWG-SELF-ONBOARDING-001
  - GWG-RETENTION-DESTRUCTION-001
tags:
  - identifizierung
  - identitaetsnachweis
  - ausweis
  - register
---

# GWG-IDENTIFICATION-EVIDENCE-001 — Identitätsangaben erheben und mit zugeordnetem Nachweis prüfen

## Kurzfassung

Vor der Produktfreigabe müssen die für den Mandantentyp vorgesehenen
Identitätsangaben gespeichert und mit einem konkreten Nachweis verbunden sein.
Bei natürlichen Personen akzeptiert das aktuelle Gate einen gültigen
Personalausweis oder Reisepass; bei Rechtsträgern werden Rechtsform,
Registerdaten beziehungsweise Registerlosigkeit und ein Register- oder
Gründungsnachweis verlangt.

Die Software prüft Struktur, Zuordnung, Gültigkeitsdatum, Verfügbarkeit und
Virenscanstatus. Sie stellt weder die Echtheit eines Dokuments noch die
inhaltliche Richtigkeit einer amtlichen Quelle selbst fest.

## Wann gilt die Regel?

Die Regel gilt bei der Erstidentifizierung, bei Zweifeln an früher erhobenen
Angaben und bei einem neuen Prüfzyklus, der eine erneute Identitätsbestätigung
verlangt. Sie beschreibt die in TaxTronik unterstützten Nachweiswege für
Mandanten, auftretende Vertreter und Rechtsträger.

Andere gesetzlich zugelassene Verfahren wie elektronischer Identitätsnachweis,
qualifizierte elektronische Signatur oder weitere durch Rechtsverordnung
bestimmte Dokumente sind nicht Teil des automatischen Freigabegates.

## Benötigte Angaben

- konkrete zu identifizierende Person und ihre Rolle
- bei natürlicher Person Name, Geburtsort, Geburtsdatum, Staatsangehörigkeit
  und Wohnanschrift
- bei Rechtsträger Firma/Bezeichnung, Rechtsform, Sitz, Registernummer und
  Register/Registergericht, soweit vorhanden
- Dokumenttyp, Dokumentnummer, ausstellende Behörde oder Staat,
  Ausstellungsdatum und Gültigkeitsdatum
- konkrete Datei oder Dateien des Nachweises
- eindeutige Zuordnung zum Mandanten, wirtschaftlich Berechtigten oder Vertreter
- Zeitpunkt und Mitarbeiter der Identitätszuordnungsbestätigung
- Scanstatus und Verfügbarkeit der neuesten Dokumentversion

## Entscheidungslogik

| Wenn                                                                                         | Dann                                                                                                          | Begründung                                           |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Natürliche Person ohne eindeutig zugeordneten gültigen Ausweissatz                           | Freigabe blockieren                                                                                           | Identität ist im Produkt nicht hinreichend belegt    |
| Ausweissatz ist abgelaufen, unvollständig oder widersprüchlich                               | Freigabe blockieren                                                                                           | Nachweisgrundlage ist nicht belastbar                |
| Datei gehört zu anderem Mandanten, ist gelöscht, in Vernichtung oder nicht `GWG_EVIDENCE`    | Nicht als Nachweis werten                                                                                     | Mandanten- und Zweckbindung                          |
| Neueste Datei ist nicht vollständig virengeprüft und `CLEAN`                                 | Nicht als verfügbaren Nachweis werten                                                                         | Unsicherer Upload wird nicht freigabetragend         |
| Rechtsträger mit Registereintrag ohne Register- oder Gründungsnachweis                       | Freigabe blockieren                                                                                           | Unterstützter Rechtsträgernachweis fehlt             |
| Rechtsträger ohne Registereintrag mit dokumentierter Registerlosigkeit und Gründungsnachweis | Nachweis kann in die Prüfung eingehen                                                                         | Unterstützter Alternativfall                         |
| Mitarbeiter bestätigt Personenzuordnung und prüft den Inhalt                                 | `verifiedAt` und Zuordnungsnachweis können gesetzt werden                                                     | Menschliche Prüfung bleibt erforderlich              |
| Bearbeitbarer Snapshot enthält einen überholten Ausweis- oder Rechtsträgernachweis           | Bisherige Zuordnung als abgelöst markieren, neuen sauberen Beleg aktivieren und Alt-Nachweis einsehbar halten | Aktuelle Prüfgrundlage mit nachvollziehbarem Verlauf |
| Ein Ausweissatz enthält mehr als zwei Dateien                                                | Anlage, Ergänzung und Freigabe blockieren                                                                     | Nur Vorder- und Rückseite gehören zum aktiven Satz   |
| Einer Person sind mehrere aktive Ausweissätze zugeordnet                                     | Freigabe blockieren; bei Neuerfassung alle bisherigen aktiven Sätze dieser Person ablösen                     | Pro Person gibt es nur eine aktuelle Prüfgrundlage   |
| Ein Aktenbeleg wurde irrtümlich der Prüfung zugeordnet                                       | Nur die aktive GwG-Zuordnung lösen; Dokument und Dateiversionen in der Mandantenakte erhalten                 | Korrektur ohne vorzeitige Aktenlöschung              |

## Ausnahmen und Grenzfälle

- § 11 Abs. 3 GwG erlaubt unter Voraussetzungen, von einer erneuten
  Identifizierung abzusehen. TaxTronik kopiert bei Re-Verifikation eine
  Arbeitsgrundlage, verlangt aber für den neuen Zyklus eine neue Bestätigung.
- Ein Ausweis ist am gespeicherten Ablaufdatum noch gültig; die Prüfung arbeitet
  mit Berliner Kalendertagen. Ab Mitternacht in Europe/Berlin am Folgetag
  zählt er auch dann nicht mehr als gültig, wenn UTC noch den Vortag zeigt.
- Vorder- und Rückseite müssen zu einem stabilen `documentSetId` gehören und
  dieselben Metadaten tragen. Ein aktiver Satz besteht aus höchstens zwei
  Dateien. Pro Person darf nur eine `documentSetId` aktiv sein; Personalausweis
  und Reisepass bilden deshalb keine parallelen aktiven Prüfgrundlagen.
  Mehrere unterschiedliche Dokumente dürfen nicht heuristisch anhand des
  Namens zusammengeführt werden.
- Ein identischer Name belegt keine identische Person. Rollen werden über
  Fremdschlüssel, nicht über Namensvergleich, verbunden.
- Bei ausländischen Dokumenten und nicht standardisierten Registern ist eine
  manuelle Eignungs- und Echtheitsprüfung nötig.

## Beispiele

### Normalfall

Eine natürliche Person lädt Vorder- und Rückseite ihres Personalausweises hoch.
Beide Dateien gehören demselben Ausweissatz, sind demselben Mandanten
zugeordnet, vollständig gescannt und am Prüftag gültig. Ein Mitarbeiter
bestätigt die Zuordnung; der Nachweis kann das Freigabegate passieren.

### Grenzfall

Ein Reisepass wurde als saubere Datei gespeichert, ist aber nur anhand eines
gleichlautenden Namens einem Vertreter zugeordnet. Ohne bestätigten
Vertreter-Fremdschlüssel wird er nicht als Identitätsnachweis akzeptiert.

## Umsetzung in TaxTronik

Die Staff-Seite lädt Daten getrennt von der reinen Nachweis-/Personenprojektion und den gerenderten Abschnitten. Die Projektion erhält Dokumentset-IDs, ausdrückliche Personen-Fremdschlüssel, die Trennung aktueller/ersetzter Nachweise, den bisherigen Verfügbarkeitsfilter und CAS-Revisionen aus unveränderten gespeicherten Ansichtsmetadaten.

Seit der Erweiterung vom 31. August 2026 setzen weder OCR-Übernahme noch
Speichern eine Prüfbestätigung. „Als geprüft markieren“ ist eine gesonderte
Mitarbeiteraktion für den bereits gespeicherten, revisionsgebundenen Stand.
Eine geänderte oder veraltete Originalversion verhindert die Bestätigung.
Der Ausschnitt verändert das Original nicht: gespeichert werden Version,
PDF-Seite, Koordinaten und Drehung. Ein Original kann beide Ausweisseiten
enthalten; die Höchstgrenze bezieht sich auf zwei Originaldateien. Die fachliche
Freigabe bleibt ein nachfolgender Schritt gemäß GWG-RISK-REVIEW-001.

Lehnt der Server eine Erfassung ab oder bleibt seine Antwort aus, zeigen die
Formulare weiter genau die gesendeten Angaben, auch Ausweistyp, zugeordnete
Person und Auswahlkästchen. Ein erneutes Senden ohne Korrektur überträgt
dieselben Werte.

`verification.ts` bildet das serverseitige Freigabegate. Personalausweis- und
Reisepassdateien werden nach `documentSetId` gruppiert, auf konsistente
Metadaten, genau eine Rollenreferenz, Bestätigung, Gültigkeit und einen sauberen
Dateinachweis geprüft. Für die Tagesgültigkeit wird der Prüfzeitpunkt einmalig
in den Berliner Kalendertag umgerechnet, wie bereits im Ausweis-Ablaufworker.
Auch die Personenübersicht, die Detailkarte und die serverseitige Bestätigung
der Personenzuordnung prüfen den gespeicherten Ablauftag gegen diesen
Berliner Kalendertag.
Bei einer ausdrücklich verknüpften Doppelrolle gilt der
bestätigte Ausweissatz der wirtschaftlich berechtigten Person zugleich als
Vertreternachweis; maßgeblich sind ausschließlich die stabilen Owner- und
Vertreter-IDs desselben Prüfsnapshots. Die Datenbank ergänzt Eindeutigkeits- und
Integritätsregeln.

Die Personenansicht bildet einen weiterhin auf der Owner-ID gespeicherten
Ausweissatz bei einer ausdrücklich verknüpften Doppelrolle auf den sichtbaren
gemeinsamen Personen-Eintrag ab. Die persistierte Zuordnung wird dabei nicht
umgeschrieben; die Anzeige folgt ausschließlich der gespeicherten
`linkedBeneficialOwnerId`-Beziehung. Das Freigabegate verwendet für diese
gemeinsame Person die vollständigen allgemeinen Owner-Angaben und akzeptiert
denselben bestätigten Ausweissatz. Fehlende oder fremde Verknüpfungen werden
weiterhin nicht durch Namensgleichheit ersetzt.

Für Rechtsträger verlangt das Gate gespeicherte Rechtsträgerdaten und je nach
Registerstatus einen Registerauszug oder ein beweiskräftiges
Gründungsdokument. Die eigentliche fachliche Sichtprüfung und Bestätigung
erfolgt durch Mitarbeiter beziehungsweise den entscheidenden Berufsträger.

Die Staff-Oberfläche ersetzt Nachweise ausschließlich in einem bearbeitbaren
Prüfsnapshot. Bei einem neuen Ausweis werden alle bisherigen aktiven
Personalausweis- und Reisepass-Sätze derselben, über Fremdschlüssel bestimmten
Person abgelöst. Eine aus einem konkreten Satz gestartete Ersetzung bindet die
Anfrage zusätzlich an diesen noch aktiven Ausgangssatz. Bei
Rechtsträgernachweisen werden die bisherigen Zuordnungen desselben Typs
abgelöst. Jeder Register-Nachweistyp besitzt dafür einen eigenen, zunächst
geschlossenen Bereich „Nachweis hinzufügen“ beziehungsweise „Nachweis
ersetzen“. Das darin liegende Formular ist fest an den Typ des äußeren
Expandables gebunden; in „Handelsregisterauszug“ kann daher kein
Transparenzregisterauszug erfasst werden. Bereits vorhandene parallele aktive
Ausweissätze blockieren das Freigabegate und werden in der Personenübersicht
ausdrücklich angezeigt. Ein
Mitarbeiter muss einen der vorhandenen Sätze bewusst als aktuell festlegen;
erst dann werden die übrigen Sätze als alte Nachweise abgelöst.
Abgelöste `GwgIdDocument`-Zeilen bleiben mit Zeitstempel erhalten,
werden im jeweiligen Expandable unter „Alte Nachweise“ angezeigt und vom
aktuellen Freigabegate sowie von der Kopie in einen neuen Prüfzyklus ignoriert.
Die neuen Dateien müssen verfügbare, vollständig gescannte
`GWG_EVIDENCE`-Belege desselben Mandanten sein.

Das X an einem aktiven Nachweis löscht ausschließlich dessen
`GwgIdDocument`-Zuordnung. Das zugehörige `Document`, seine unveränderlichen
Versionen und die Ablage beim Mandanten werden nicht gelöscht. Wird eine Seite
eines Ausweissatzes gelöst, werden verbleibende Seiten entbestätigt. Anlage,
Ergänzung und Gate begrenzen einen aktiven Ausweissatz serverseitig auf zwei
Dateien; die Oberfläche spiegelt dieselbe Grenze.

Die Personenübersicht unterscheidet einen vorhandenen, aber vollständig
abgelaufenen aktiven Ausweissatz ausdrücklich von einem fehlenden Nachweis.
Sie beginnt mit „Neue Person erfassen“ und zeigt anschließend jede erfasste
Person als eigenes Expandable. Darin steht „Allgemeine Angaben“ vor dem
Identitätsnachweis und erfasst die identitätsrelevanten Personendaten unabhängig
von ihrer Rolle. Änderungen an diesen Daten gelten für alle verknüpften Rollen
und entwerten die bisherige Identitätsbestätigung. Der Unterbereich
„Personalausweis“ startet im Lesemodus mit den gespeicherten Dokumentdaten. Erst
„Bearbeiten“ öffnet die Änderungs- und Upload-Funktionen; der gesonderte Button
„Ausweis ersetzen“
öffnet den Austausch eines vorhandenen Satzes direkt. Abgelöste Ausweise liegen
eingeklappt innerhalb desselben Unterbereichs „Personalausweis“ und nicht mehr
als gleichrangiges Element neben ihm. Ein fehlender Ausweis wird erst im
Bearbeitungsmodus neu erfasst. Der danebenliegende Unterbereich
„Rolle(n)“ folgt derselben Trennung zwischen Lese- und Bearbeitungsmodus.
Ein vollständiger, noch gültiger und eindeutig zugeordneter Ausweissatz kann
über „Als geprüft markieren“ direkt im Lesemodus bestätigt werden. Der Button
verwendet dieselbe serverseitige Datums-, Zuordnungs-, Datei-, Virenscan- und
Revisionsprüfung wie der Bearbeitungsmodus; nach Erfolg aktualisiert die
Oberfläche den gesamten Prüfstand ohne manuellen Seitenreload.
Für die Aktiv-/Alt-Anzeige gelten sowohl ein nicht gesetztes
`supersededAt`-Feld als auch `NULL` als aktiv; nur ein vorhandener Zeitstempel
kennzeichnet einen Alt-Nachweis. Dadurch bleibt die Einordnung auch während
eines Rolling Deployments mit einem noch alten Prozess fail-safe.

Der tägliche Ablauf-Job wertet abgelöste Nachweise nicht mehr aus. Bis zum
Code-Sweep vom 01.12.2026 erzeugte er für einen bereits ersetzten Ausweis weiter
Hinweise und nach jedem Schließen eine neue Portal-Anforderung. Früher angelegte
Anforderungen und Hinweise zu abgelösten Nachweisen löst die Anwendung nicht
automatisch auf.

## Bekannte Abweichungen und Grenzen

- Elektronischer Identitätsnachweis, qualifizierte elektronische Signatur,
  notifizierte eID-Systeme und weitere zulässige Dokumentwege werden nicht als
  strukturierter Verifikationsweg unterstützt.
- TaxTronik führt keine Ausweis-Echtheitsprüfung und keinen automatischen
  Abgleich mit amtlichen Registern durch.
- `CLEAN` bestätigt ausschließlich den technischen Virenscan, nicht die
  Identität oder Dokumentechtheit.
- Die Oberfläche erfasst nicht für jede zulässige Dokumentart alle besonderen
  Aufzeichnungspflichten aus § 8 Abs. 2 GwG.
- Eine Kopie kann gespeichert werden; ob der konkrete Nachweis im Einzelfall
  geeignet und ausreichend ist, bleibt eine manuelle Fachentscheidung.

Der Implementierungsstatus ist deshalb **teilweise**.

## Fachliche Prüffragen

- Genügen die unterstützten Dokumentarten für den tatsächlichen Mandantenkreis?
- Welche alternativen Identifizierungsverfahren sollen ergänzt werden?
- Wer darf die Identitätszuordnung bestätigen und welche Vier-Augen-Kontrolle
  ist erforderlich?
- Müssen ausländische Dokumente oder Registerquellen mit zusätzlichen
  Prüfschritten gekennzeichnet werden?
- Ist das erneute Bestätigen eines übernommenen Nachweises im jeweiligen Risiko
  ausreichend?

## Technische Nachweise

Der Formulartest ordnet zwei Rechtsträgerbelege nacheinander zu. Während der
ersten Speicherung bleibt die Auswahl gesperrt. Mit der sichtbaren Bestätigung
nimmt das Formular die Auswahl des zweiten Belegs beim ersten Klick an.

Die Verifikationsregression prüft für Sommer- und Winterzeit jeweils den letzten
gültigen Zeitpunkt vor Berliner Mitternacht und den ersten abgelaufenen
Zeitpunkt unmittelbar danach. Der Ausweis bleibt damit den vollständigen
Ablauftag gültig; eine Freigabe am Folgetag wird auch vor UTC-Mitternacht gesperrt.
Die gerenderte Staff-Seite bietet für einen bis zum 1. Juli 2026 gültigen
Ausweis um 23:59:59,999 Uhr Berliner Zeit noch „Als geprüft markieren“ an.
Ab Mitternacht des 2. Juli zeigen Übersicht und Detail „Ausweis abgelaufen“,
und die Aktion entfällt. Der Test der Serveraktion bestätigt einen Satz mit
dem Ablaufdatum 1. Januar 2035 unmittelbar vor Berliner Mitternacht und weist
die Bestätigung ab Mitternacht ohne Schreibzugriff auf den Ausweissatz zurück.

`page-render.test.tsx`: Der SSR-Nachweis prüft Personen-/Nachweisreihenfolge, verknüpfte Doppelrolle, historischen Ausweissatz und neun nicht verfügbare Dokumentzustände. Der ergänzende Modellnachweis vergleicht die Gruppenrevision mit den unveränderten gespeicherten Viewport-Daten.

Die Verifikations- und Evidence-Helfer belegen das fail-closed Gate für
Personenzuordnung, Dateiverfügbarkeit und Dokumentgruppen. Die Tests prüfen
fremde, gelöschte, falsch klassifizierte, noch nicht sauber gescannte,
abgelaufene und widersprüchliche Nachweise sowie stabile Vorder-/Rückseiten-
Gruppen. Der Gate-Test belegt außerdem die Wiederverwendung eines bestätigten
Owner-Ausweises bei ausdrücklich verknüpfter Doppelrolle, die Nutzung der
gemeinsamen Owner-Angaben bei einem unvollständigen älteren
Vertretersnapshot und die fortbestehende Ablehnung einer bloßen
Namensgleichheit. Er sichert außerdem, dass Ausweissätze auf Owner- und
Vertreter-ID derselben Doppelrolle gemeinsam unter der Ein-Satz-pro-Person-
Grenze ausgewertet werden. Der Identity-Subject-Test belegt die rein ID-basierte
Zuordnung eines auf der Owner-ID gespeicherten Ausweises zum sichtbaren
Doppelrollen-Eintrag. Action- und Strukturtests belegen zusätzlich die zentrale Erfassung
allgemeiner Personenangaben, ihre Synchronisation bei Doppelrollen, die
Entwertung einer Identitätsbestätigung nach identitätsrelevanten Änderungen und den atomaren Austausch
aller aktiven Ausweissätze einer Person mit sichtbarer Alt-Zuordnung, die
Ein-Satz-pro-Person- und Zwei-Dateien-Grenze, das ausschließliche Lösen einer
Fehlzuordnung bei Erhalt des Aktenobjekts sowie die Bedienoberfläche und deren
getrennte Lese- und Bearbeitungsmodi. Die View-State-Tests sichern zusätzlich
die Trennung von fehlend, abgelaufen, mehrfach und gültig sowie die
Aktiv-Einordnung eines noch nicht projizierten Supersession-Felds. Der
Strukturtest belegt außerdem die direkte Bestätigungsaktion im Lesemodus und
den anschließenden Server-Refresh; die Actiontests decken die dabei unverändert
verwendeten fachlichen Prüfbedingungen ab. Nicht
nachgewiesen werden Echtheit oder fachliche Eignung des Originaldokuments.

`gwg-expiry-check.test.ts` belegt, dass ein abgelöster Ausweis weder einen
Hinweis noch eine Anforderung auslöst.
