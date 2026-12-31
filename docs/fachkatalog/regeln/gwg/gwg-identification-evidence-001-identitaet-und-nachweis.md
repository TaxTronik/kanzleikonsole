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
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/natural-client-general.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/remove-disclosed-person-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/details-toggle.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/conflict-notice.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-review-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/record-draft.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-page-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/discarded-identity-input.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/discarded-input.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/discarded-input-notice.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-page-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-subjects-context.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/own-identity-sets.ts
  - apps/web/src/server/gwg/identity-source.ts
  - apps/web/src/components/gwg/identity-capture.tsx
  - apps/web/src/lib/gwg/identity-viewport.ts
  - apps/web/src/server/gwg/verification.ts
  - apps/web/src/server/gwg/evidence-documents.ts
  - apps/web/src/server/gwg/identity-subject.ts
  - apps/web/src/server/gwg/revisions.ts
  - apps/web/src/server/gwg-onboarding/invite-identity.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-id-doc-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/evidence-form-toggle.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/new-gwg-person-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-conflict.ts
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
  - packages/db/prisma/migrations/20261222133000_gwg_identity_name_normalized/migration.sql
  - packages/db/prisma/migrations/20261222134000_gwg_document_set_final_state/migration.sql
  - packages/db/prisma/migrations/20261222135000_gwg_identity_confirmation_unchanged/migration.sql
  - apps/web/src/server/gwg/identity-document-sets.ts
  - apps/web/src/server/gwg/identity-document-links.ts
  - apps/web/src/server/gwg/identity-document-confirmation.ts
  - apps/web/src/server/gwg/identity-document-validation.ts
  - apps/web/src/server/gwg/invalidated-identity-sets.ts
  - apps/web/src/server/gwg/persons.ts
  - apps/web/src/server/gwg/person-name.ts
  - apps/web/src/server/gwg/editable-check.ts
  - packages/gwg/src/check-lifecycle.ts
  - apps/web/src/server/gwg/identity-pdf-pages.ts
  - apps/worker/src/jobs/gwg-expiry-check.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - packages/gwg/src/id-document-labels.ts
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228150100_gwg_folgen_verborgene_zeilen/migration.sql
  - apps/web/src/server/gwg-onboarding/submission-transaction.ts
  - packages/db/prisma/migrations/20261231210200_gwg_gast_einladung/migration.sql
  - packages/db/prisma/migrations/20261231210400_gwg_gast_einreichung/migration.sql
  - packages/db/prisma/sql/functions/app.gwg_guest_save_identity(public.gwg_onboarding_invite,uuid,public.gwg_id_document[],jsonb,uuid,jsonb).sql
  - packages/db/prisma/sql/functions/app.gwg_guest_keep_previous(public.gwg_onboarding_invite,public.gwg_id_document[],jsonb,uuid,uuid[]).sql
  - packages/db/prisma/sql/functions/app.gwg_guest_previous_identities(public.gwg_id_document[],public.gwg_beneficial_owner[],public.gwg_representative[],jsonb,text).sql
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-document-review-state.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-review-state.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/zwei-bearbeiter-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/details-toggle.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/own-identity-sets.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/record-draft.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx
  - apps/web/src/server/gwg/__tests__/person-name.test.ts
  - apps/web/src/server/gwg/__tests__/identity-source.test.ts
  - apps/web/src/server/gwg/__tests__/identity-pdf-pages.test.ts
  - apps/web/src/app/api/staff/gwg/identity-source/__tests__/route.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-ocr.test.ts
  - apps/web/src/server/gwg/__tests__/verification.test.ts
  - apps/web/src/server/gwg/__tests__/identity-subject.test.ts
  - apps/web/src/server/gwg/__tests__/representatives.test.ts
  - apps/web/src/server/gwg/__tests__/reverification.test.ts
  - apps/web/src/server/gwg/__tests__/evidence-documents.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-identity.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/evidence-view-state.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/web/src/server/gwg/__tests__/stored-person-state.ts
  - packages/db/src/__tests__/gwg-identity-assignment.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/gwg-gast-ausweise.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/gast-gleichstand-db.test.ts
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

| Wenn                                                                                             | Dann                                                                                                          | Begründung                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Natürliche Person ohne eindeutig zugeordneten gültigen Ausweissatz                               | Freigabe blockieren                                                                                           | Identität ist im Produkt nicht hinreichend belegt    |
| Ausweissatz ist abgelaufen, unvollständig oder widersprüchlich                                   | Freigabe blockieren                                                                                           | Nachweisgrundlage ist nicht belastbar                |
| Datei gehört zu anderem Mandanten, ist gelöscht, in Vernichtung oder nicht `GWG_EVIDENCE`        | Nicht als Nachweis werten                                                                                     | Mandanten- und Zweckbindung                          |
| Neueste Datei ist nicht vollständig virengeprüft und `CLEAN`                                     | Nicht als verfügbaren Nachweis werten                                                                         | Unsicherer Upload wird nicht freigabetragend         |
| Rechtsträger mit Registereintrag ohne Register- oder Gründungsnachweis                           | Freigabe blockieren                                                                                           | Unterstützter Rechtsträgernachweis fehlt             |
| Rechtsträger ohne Registereintrag mit dokumentierter Registerlosigkeit und Gründungsnachweis     | Nachweis kann in die Prüfung eingehen                                                                         | Unterstützter Alternativfall                         |
| Mitarbeiter bestätigt Personenzuordnung und prüft den Inhalt                                     | `verifiedAt` und Zuordnungsnachweis können gesetzt werden                                                     | Menschliche Prüfung bleibt erforderlich              |
| Bearbeitbarer Snapshot enthält einen überholten Ausweis- oder Rechtsträgernachweis               | Bisherige Zuordnung als abgelöst markieren, neuen sauberen Beleg aktivieren und Alt-Nachweis einsehbar halten | Aktuelle Prüfgrundlage mit nachvollziehbarem Verlauf |
| Ein Ausweissatz enthält mehr als zwei Dateien                                                    | Anlage, Ergänzung und Freigabe blockieren                                                                     | Nur Vorder- und Rückseite gehören zum aktiven Satz   |
| Einer Person sind mehrere aktive Ausweissätze zugeordnet                                         | Freigabe blockieren; ein ausdrücklicher Ersatz löst alle bisherigen aktiven Sätze dieser Person ab            | Pro Person gibt es nur eine aktuelle Prüfgrundlage   |
| Neuerfassung, obwohl der Person oder dem Nachweistyp bereits ein aktiver Nachweis zugeordnet ist | Abweisen und aktuellen Stand zeigen; Ersatz nur ausdrücklich für den gezeigten Nachweis                       | Kein stilles Ablösen einer fremden Zuordnung         |
| Ein Aktenbeleg wurde irrtümlich der Prüfung zugeordnet                                           | Nur die aktive GwG-Zuordnung lösen; Dokument und Dateiversionen in der Mandantenakte erhalten                 | Korrektur ohne vorzeitige Aktenlöschung              |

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
- Von beiden Sätzen weicht die Umsetzung an einer Stelle ab: Ist der Mandant eine
  natürliche Person, entscheidet der Name darüber, bei welcher erfassten Person die
  Selbstauskunft seinen Ausweis zeigt und ablöst. Zuordnen und bestätigen kann ihn nur die
  Kanzlei. Diese Ausnahme ist fachlich nicht bestätigt; Einzelheiten stehen unter
  „Umsetzung in TaxTronik“.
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

Die Seitenzahl einer PDF-Ausweisquelle zählt der Lesedienst
(`packages/lesedienst`), ein getrennter Prozess. Fällt er aus, bleibt die Zahl an der
gespeicherten Version offen; der Ausschnitt wird erst angenommen, wenn die Seiten gezählt
sind. Eine nicht lesbare PDF weist die Erfassung weiter ab.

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
Integritätsregeln. Sie prüft einen Ausweissatz am Ende der Transaktion und liest dafür
seinen dann gespeicherten Stand. Bis zur Migration `20261222134000` verglich sie den
Zwischenstand nach der ersten geänderten Datei. Sie wies deshalb Abläufe ab, die einen Satz
aus Vorder- und Rückseite in einer Transaktion zweimal ändern, darunter die Vernichtung bei
wirtschaftlich Berechtigten und die erneute Selbstauskunft.

Die Personenansicht bildet einen weiterhin auf der Owner-ID gespeicherten
Ausweissatz bei einer ausdrücklich verknüpften Doppelrolle auf den sichtbaren
gemeinsamen Personen-Eintrag ab. Die persistierte Zuordnung wird dabei nicht
umgeschrieben; die Anzeige folgt ausschließlich der gespeicherten
`linkedBeneficialOwnerId`-Beziehung. Das Freigabegate verwendet für diese
gemeinsame Person die vollständigen allgemeinen Owner-Angaben und akzeptiert
denselben bestätigten Ausweissatz. Fehlende oder fremde Verknüpfungen werden
weiterhin nicht durch Namensgleichheit ersetzt. „Als geprüft markieren“ bestätigt
den Satz unter seiner gespeicherten Zuordnung. Auch Speichern lässt sie stehen, solange
sie die gewählte Person über diese Verknüpfung bezeichnet: Ein Ausweis auf der Owner-ID
bleibt ihr so erhalten, wenn ihre Vertretung endet. Ein während der Doppelrolle neu
erfasster Ausweis liegt auf der Vertreter-ID; nach dem Ende der Vertretung ist er neu
zuzuordnen und zu bestätigen. Ersetzen und das Festlegen als aktuell lösen die übrigen
aktiven Sätze unter beiden IDs der Person ab.

Reicht der Mandant in einer erneuten Selbstauskunft andere Ausweisdateien ein, auch nur eine
neue Seite, entsteht ein neuer Ausweissatz. Er löst den bisherigen Ausweis derselben Person
ab, der als alter Ausweis sichtbar bleibt; offene Hinweise zu dessen Dateien enden.
Maßgeblich ist die gespeicherte Person mit ihren verknüpften Rollen, sofern der Name gleich
geblieben ist. Nennt das Formular an ihrer Stelle eine andere Person, bleibt der alte Ausweis
aktiv und ohne Zuordnung; die Kanzlei entscheidet. Rechtsträgernachweise löst eine
Selbstauskunft nicht ab. Diese Produktannahme ist fachlich nicht bestätigt.

Reicht der Mandant die gezeigten Dateien unverändert ein, läuft der Satz weiter, auch mit
einer Datei, die das Formular nicht zeigt, etwa einer von der Kanzlei neben einem beidseitigen
PDF ergänzten. Alte Ausweise behalten bei einer weiteren Selbstauskunft ihre Person, solange
sie unter derselben Kennung und demselben Namen weiter erfasst ist; sonst stehen sie ohne
Zuordnung unter den alten Nachweisen. Kommt eine Rolle hinzu oder endet sie, bleiben sie auf
ihrer bisherigen Kennung, solange es diese gibt. Ihre Bestätigung behalten sie dort, wenn auch
die übrigen Angaben unverändert sind. Bis zur Behebung vom 23.12.2026 verloren sie beides, und
die Kanzlei konnte sie nicht wieder zuordnen.

Den Ausweis einer natürlichen Person als Mandant ordnet die Kanzlei dem Mandanten selbst zu.
Heißt genau eine zur Prüfung erfasste Person wie der Mandant, zeigt das Formular ihn bei
dieser Person. Dieselben Dateien bleiben dem Mandanten zugeordnet, andere lösen den Ausweis
ab. Den neuen ordnet die Kanzlei dem Mandanten zu; der Name allein genügt dafür nicht. Heißt
keine oder mehr als eine erfasste Person wie der Mandant, bleibt sein Ausweis aktiv. In jedem
Fall ist der aktuelle Ausweis nach einer Selbstauskunft neu zu bestätigen. Abgelöste Ausweise
des Mandanten behalten ihre Bestätigung, solange er gleich heißt; ändert die Selbstauskunft
oder die Kanzlei im offenen Entwurf seinen Namen, entfällt sie. Bis zur Behebung
vom 23.12.2026 zeigte das Formular ihn nicht, und nach einem Austausch genügte der Freigabe
weiter der alte. Auch diese Produktannahme ist fachlich nicht bestätigt.

Ungeprüfter Entwurf (29. Dezember 2026): Bei der Selbstauskunft entscheidet die Datenbank, welcher
Ausweissatz weiterläuft und welcher abgelöst wird (`app.gwg_guest_save_identity`,
`app.gwg_guest_keep_previous`), weil der Portalprozess den Bestand nicht lesen soll. Die Regeln
sind unverändert.

Eine Neuerfassung in der Kanzlei löst nichts ab. Hat jemand der Person inzwischen einen Ausweis oder dem
Nachweistyp einen Beleg zugeordnet, weist der Server sie ab, und die Seite lädt den
aktuellen Stand nach. Ein Ersatz gilt fest für die Person des bisherigen Ausweises und nur
für die Nachweise, die die Seite gezeigt hat.

Ersetzen, Ergänzen, Lösen und das Festlegen als aktuell gelten für jeden betroffenen
Ausweissatz nur in dem Stand, den die Seite zeigt. Hat jemand einen davon inzwischen
geändert, zugeordnet oder bestätigt, weist der Server ab, und die Seite lädt den aktuellen
Stand nach. Eigene Änderungen gelten sofort als gezeigt, auch bevor die Seite neu geladen
ist; offene Angaben bleiben dabei stehen. Nach dem Ergänzen oder Lösen einer Datei lässt
sich der Satz erst bestätigen, wenn die Seite seine geltenden Dateien zeigt.
Welcher Stand der jüngere ist, entscheidet der Zeitpunkt auf dem Server: Die Seite trägt
den Beginn ihres Ladens, jede gespeicherte Änderung ihr Ende. Eine Seite, deren Laden erst
danach begann, gilt so, wie sie ist, auch wenn jemand die eigene Änderung inzwischen
zurückgenommen hat. Eine vorher begonnene ändert weder die gezeigten Angaben noch die
Personen, gegen die sich ein Ausweis bestätigen lässt; das gilt auch für Personen-, Rollen-
und Rechtsträger-Angaben. Die Seite lädt auch dann nach, wenn das Formular vor der Antwort
des Servers geschlossen wurde. Nach „Zurück“ oder Neuladen gilt der gespeicherte Stand
(GWG-RISK-REVIEW-001).

Wechselt ein Ausweis durch eine eigene Änderung in einen anderen Abschnitt, etwa zu einer
anderen Person oder unter „Nicht zugeordnete Nachweise“, bleiben seine offenen Angaben
stehen. Auch der Grund eines abgewiesenen Speicherns bleibt an ihm sichtbar; ist der neue
Abschnitt zugeklappt, öffnet er sich. Danach lässt er sich wie gewohnt zuklappen. Der Grund
entfällt, sobald die Seite einen Stand zeigt, den jemand anderes gespeichert hat.

Beim Öffnen der Seite sind die Personen aufgeklappt, deren Ausweis noch zu bestätigen ist.
Wird er bestätigt, während die Seite offen ist, bleibt der Bereich offen; erst beim nächsten
Öffnen ist er zu. Bis zur Behebung vom 23.12.2026 klappte er zu, auch wenn darin gerade eine
Eingabe offen war oder eine Meldung stand.

Bestätigen lässt sich ein Ausweis nur gegen die Personenangaben, die die Seite zeigt.
Haben sich Name, Geburtsdatum, Geburtsort, Wohnsitz oder Staatsangehörigkeit inzwischen
geändert, weist der Server die Bestätigung ab. Die Angaben eines noch unbestätigten
Ausweises lassen sich dann weiter speichern; er übernimmt dabei den aktuellen Namen.
Sind die „Allgemeinen Angaben“ gerade zum Bearbeiten geöffnet, übernimmt das Formular
geänderte Werte. Wo eine eigene Eingabe steht, bleibt sie, und ein Hinweis nennt den jetzt
gespeicherten Wert, auch nach weiteren Änderungen oder einer Rücknahme. Bis zur Behebung vom 23.12.2026 zeigte das offene Formular die alten
Angaben, während sich der Ausweis schon gegen die neuen bestätigen ließ.

Erhält oder verliert eine Person eine Rolle, während die Seite offen ist, bleiben die
gewählte Person und offene Angaben stehen. Auch das folgt nur der gespeicherten
Verknüpfung. Ist die gewählte Person nicht mehr erfasst, bleibt die Auswahl leer, auch
wenn nur noch eine andere übrig ist. Einem nicht zugeordneten Ausweis schlägt die Seite
nur den Mandanten selbst vor; seine Kopfzeile nennt den gespeicherten Namen.

Speichern ohne Änderung lässt eine Prüfbestätigung und die laufende Einreichung
bestehen. Diese Produktannahme ist fachlich nicht bestätigt. Leerraum am Rand
gespeicherter Angaben gilt nicht als Änderung.

Namen speichert die Anwendung vereinheitlicht: Unicode-Normalform NFKC, einfache
Leerzeichen, kein Leerraum am Rand. Ein älterer Name in anderer Schreibweise bleibt stehen,
solange sich nur andere Angaben ändern. Die Ausweisbestätigung bleibt erhalten, wenn sich nur
PEP-Status oder Anteil ändern; neue Angaben zu Geburtsdatum, Geburtsort, Wohnsitz oder
Staatsangehörigkeit nehmen sie zurück. Beim Bestätigen vergleichen Anwendung und Datenbank den
Namen am Ausweis und den der Person in dieser Form ohne Beachtung der Großschreibung.
Verschiedene Namen bleiben verschieden. Die Datenbank vergleicht den Namen und bei einer
natürlichen Person als Mandant auch die Mandantenart nur, wenn ein Vorgang den Ausweis
zuordnet, umbenennt oder bestätigt (Migration `20261222135000`). Bis dahin tat sie es bei jeder
Änderung am Ausweis, auch bei der Vernichtung (GWG-RETENTION-DESTRUCTION-001).

Hat jemand den Ausweis, die Person oder ihre Rolle inzwischen geändert oder entfernt oder
die Prüfung abgeschlossen, weist der Server ab, und die Seite lädt den aktuellen Stand
nach. Verschwindet dabei das Formular oder ist sein Bereich zugeklappt, steht der Grund über
der Seite. Ersetzt der neue Stand eigene, noch nicht gespeicherte Angaben zu einem Ausweis, klappt
seine Karte auf und nennt sie mit Feld und Wert, bis jemand speichert oder den Hinweis schließt.
Ist der Ausweis selbst ersetzt oder gelöst, nennt ein Hinweis über den Personen die dort offenen
Eingaben, solange kein aktueller Ausweis derselben Person oder mit derselben Ausweisnummer sie
zeigt. Dieser Hinweis und in der Ausweishilfe ausgewählte Personenangaben gelten nur in der
Prüfung, in der sie entstanden sind. Eine abgeschlossene Prüfung zeigt nur gespeicherte Angaben.

Ist der Mandant eine natürliche Person, zeigt „Allgemeine Angaben“ die zur Prüfung
erfassten Personen zum Lesen, in der Regel aus seiner Selbstauskunft. Die Anzeige verknüpft
sie nicht mit dem Mandanten, auch nicht bei gleichem Namen. Nur für Vorbelegung und Ablösung
seines Ausweises in der Selbstauskunft zählt der Name, wie oben beschrieben. Sein Ausweis
lässt sich nur gegen den gezeigten Stand aller dieser Personen bestätigen. Bis zur Behebung
vom 22.12.2026 stand dort „Nicht erfasst“ und ein Formular, dessen Speichern immer scheiterte.

War der Mandant vorher ein Rechtsträger, stehen dort auch dessen wirtschaftlich Berechtigte.
Die Kanzlei kann jede dieser Personen mit „Person entfernen“ aus der aktuellen Prüfung nehmen,
solange die Prüfung offen ist; ihre Bewertung ist danach neu zu speichern. Frühere Prüfungen
bleiben unverändert. Das Freigabegate gleicht die PEP-Angabe jeder verbleibenden Person weiter
mit der Risikobewertung ab. Dass die Kanzlei allein entscheidet, wer nicht zum Mandanten
gehört, ist eine Produktannahme und fachlich nicht bestätigt.

Für Rechtsträger verlangt das Gate gespeicherte Rechtsträgerdaten und je nach
Registerstatus einen Registerauszug oder ein beweiskräftiges
Gründungsdokument. Die eigentliche fachliche Sichtprüfung und Bestätigung
erfolgt durch Mitarbeiter beziehungsweise den entscheidenden Berufsträger.

Die Staff-Oberfläche ersetzt Nachweise ausschließlich in einem bearbeitbaren
Prüfsnapshot. Beim Ersatz eines Ausweises werden alle bisherigen aktiven
Personalausweis- und Reisepass-Sätze derselben, über Fremdschlüssel bestimmten
Person abgelöst. Eine aus einem konkreten Satz gestartete Ersetzung bindet die
Anfrage zusätzlich an diesen noch aktiven Ausgangssatz. Bei
Rechtsträgernachweisen werden die gezeigten bisherigen Zuordnungen desselben Typs
abgelöst; weichen sie vom gespeicherten Stand ab, weist der Server den Ersatz ab. Jeder Register-Nachweistyp besitzt dafür einen eigenen, zunächst
geschlossenen Bereich „Nachweis hinzufügen“ beziehungsweise „Nachweis
ersetzen“. Das darin liegende Formular ist fest an den Typ des äußeren
Expandables gebunden; in „Handelsregisterauszug“ kann daher kein
Transparenzregisterauszug erfasst werden. Bereits vorhandene parallele aktive
Ausweissätze blockieren das Freigabegate und werden in der Personenübersicht
ausdrücklich angezeigt. Ein
Mitarbeiter muss einen der vorhandenen Sätze bewusst als aktuell festlegen;
erst dann werden die übrigen Sätze als alte Nachweise abgelöst. Ist die Person eines Satzes
inzwischen entfernt, weist der Server das ab, und die Seite lädt den aktuellen Stand nach.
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
- Geburtsdatum, Geburtsort, Staatsangehörigkeit und PEP-Status einer natürlichen Person
  als Mandant stehen nur in ihrer Selbstauskunft. Beim Weg „In der Kanzlei erfassen“
  gibt es dafür kein Eingabefeld. Ihre Anschrift steht in den GwG-relevanten
  Stammdaten; die GwG-Prüfung übernimmt sie nicht als Wohnsitz. Das Freigabegate
  verlangt für sie allein den bestätigten Ausweissatz. Der Abschnitt „Benötigte
  Angaben“ nennt die Personenangaben dennoch. Ob das Gate sie verlangen muss, ist offen.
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
- Müssen die Personenangaben einer natürlichen Person als Mandant vor der Freigabe
  vollständig erfasst sein, und wo trägt die Kanzlei sie ohne Selbstauskunft ein?
- Darf unverändertes Speichern von Ausweisangaben die Prüfbestätigung und die laufende
  Einreichung bestehen lassen?
- Darf eine erneute Selbstauskunft den bisherigen Ausweis ablösen, auch einen schon
  bestätigten?
- Darf bei einer natürlichen Person als Mandant der Name darüber entscheiden, welcher
  Ausweis abgelöst wird?
- Ist das erneute Bestätigen eines übernommenen Nachweises im jeweiligen Risiko
  ausreichend?
- Darf die Kanzlei erfasste Personen einer natürlichen Person als Mandant aus der offenen
  Prüfung entfernen, auch solche mit PEP-Angabe? Oder sind die wirtschaftlich Berechtigten
  des früheren Rechtsträgers beim Wechsel gar nicht erst zu übernehmen?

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

`own-identity-sets.test.ts` prüft, welcher Ausweisstand gilt, wenn eigene Änderung und
Seite sich überholen. `rollenbereich-db.test.tsx` führt dieselben Abläufe mit Seite,
Serveraktionen und PostgreSQL aus: eine eben ergänzte Datei, die jemand wieder gelöst hat,
eine zurückgestellte Nummer, ein anderswo abgewiesener Ausweis und „Abbrechen“ vor der
Antwort. `gwg-identity-assignment.test.ts` und `gwg-destruction.test.ts` prüfen den
Satzwächter mit Vorder- und Rückseite. Der erste belegt auch, dass ein bestätigter Ausweis
eine Umbenennung des Mandanten übersteht, danach aber nicht neu bestätigt werden kann.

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

`ui-state.test.ts`, `identity-review-state.test.ts` und `add-id-doc-form.test.tsx`
prüfen den offenen Zustand der Ausweiskarten: Rollenwechsel, fremde Änderung,
unverändertes Speichern und abgeschlossene Prüfung. `rollenbereich-db.test.tsx` führt
die ganze Seite gegen PostgreSQL aus: Bestätigen nach fremder Personenänderung, Ende der
Vertretung, entfernte Person, Leerraum am Rand, Ersatz nur für dieselbe Person und die
Abweisung nach fremder Bestätigung. `services-db.test.ts` bestätigt, ersetzt und legt gegen
PostgreSQL den Ausweis einer Doppelrolle unter beiden IDs fest, weist eine Neuerfassung
neben einem aktiven Nachweis, den Ersatz eines veralteten Rechtsträgernachweises und das
Speichern eines abgelösten Satzes ab und bestätigt Ausweise bei Namen mit geschütztem
Leerzeichen oder zerlegtem Umlaut. `identity-document-review-state.test.ts` und
`rollenbereich-db.test.tsx` belegen, dass die Karte ersetzte eigene Eingaben nennt und die Seite
auch die an einem inzwischen ersetzten Ausweis.
`page-render.test.tsx` prüft die angezeigten
Personenangaben einer natürlichen Person. `mandantenart-db.test.tsx` entfernt nach dem Wechsel
der Mandantenart eine übernommene PEP-Person und reicht die Prüfung ein. Der Ausweis des
Mandanten lässt sich nach dem Entfernen sofort bestätigen.
`details-toggle.test.tsx` und `rollenbereich-db.test.tsx` belegen, dass sich der Bereich einer
Person öffnet, sobald ihr Ausweis wieder zu prüfen ist. `einladung-db.test.ts` und
`gwg-gast-ausweise.test.ts` prüfen, welcher Ausweis nach einer erneuten Selbstauskunft je
Rolle und ausgetauschter Seite gilt, auch bei einer natürlichen Person als Mandant, was alten
Ausweisen dabei bleibt und welche Hinweise enden. `invite-identity.test.ts` prüft die Auswahl
der gezeigten Dateien und den Namensvergleich mit dem Mandanten.
`person-general-conflict.test.ts` belegt, dass ein offenes Personenformular neue Werte
übernimmt oder nennt, auch nach mehreren fremden Änderungen hinter derselben Eingabe.
`zwei-bearbeiter-db.test.tsx` lässt zwei Personen dieselbe Prüfung auf je einer eigenen Seite
gegen PostgreSQL bearbeiten, für allgemeine Angaben, Anteil, Rechtsträger-Angaben, Ausweis und
Risikobewertung: Das zweite Speichern überschreibt das erste nicht, die Seite zeigt danach
beide Werte, und von zwei gleichzeitigen Aufrufen gilt genau einer. `record-draft.test.ts`
prüft den gemeinsamen Zustand dieser Masken.

`gwg-expiry-check.test.ts` belegt, dass ein abgelöster Ausweis weder einen
Hinweis noch eine Anforderung auslöst. `gwg-expiry-check-db.test.ts` belegt gegen
PostgreSQL, dass Vorder- und Rückseite in zwei Dateien auch beim Ablauf als ein
Ausweis zählen (GWG-REVERIFICATION-VALIDITY-001).
