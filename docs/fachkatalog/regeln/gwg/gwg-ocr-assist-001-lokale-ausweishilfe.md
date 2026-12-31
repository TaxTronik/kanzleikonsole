---
id: GWG-OCR-ASSIST-001
title: Lokale Ausweiserkennung liefert ausschließlich ungeprüfte Vorschläge
domain: gwg
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Geldwäscheprävention und Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Kanzlei und öffentlicher Wizard verwenden dieselbe lokale Ausweishilfe.
    Originale bleiben unverändert; Seitenansichten binden Quelle, Version,
    PDF-Seite, Ausschnitt und Drehung. OCR und Speichern bestätigen keine Identität.
    Nur für die Erkennung wird eine Kopie vergrößert, in Graustufen gewandelt und
    im Kontrast gestreckt. Der Parser kennt das Layout des aktuellen
    Personalausweises; die maschinenlesbare Zone wird tolerant gegen gelesene
    Füllzeichen ausgewertet, übernommen wird nur, was eine gültige Prüfziffer hat.
    Die Angaben beider Ausweisseiten werden gegen diese Zone abgeglichen.
    Mandanten sehen im öffentlichen Wizard verständliche Hinweise ohne
    Fachbegriffe, den Ausweisausschnitt neben den Vorschlägen und die
    übernommenen Felder grün markiert, bis sie sie selbst bearbeiten.
    Im Wizard lesen sie jede Ausweisseite mit einem Klick aus; Original,
    Ausweisseite, PDF-Seite, Drehung und Ausschnitt liegen eingeklappt unter
    „Ausschnitt anpassen“. Bei der Einreichung speichert der Server je Person,
    welche Felder aus der Ausweishilfe übernommen und danach nicht mehr
    geändert wurden (nur Feldnamen); die Kanzlei sieht das als Herkunftsangabe.
    In Großbuchstaben gelesene Namen, Orte und Behörden werden in üblicher
    Schreibweise vorgeschlagen, die Ausweisfassung bleibt daneben sichtbar.
    Eine bisherige Angabe, die sich nur in Groß-/Kleinschreibung oder in von
    der Erkennung verlorenen Umlauten unterscheidet, wird nicht zum Ersetzen
    angeboten.
sources:
  - kind: product_documentation
    citation: Umsetzung und Betriebsgrenzen der GwG-Erweiterung
    path: docs/development/gwg-erfassung-steuerdaten.md
    checked_at: '2026-08-31'
    primary: true
code_refs:
  - apps/web/src/components/gwg/identity-capture.tsx
  - apps/web/src/lib/gwg/identity-hints.ts
  - apps/web/src/lib/gwg/identity-suggestions.ts
  - apps/web/src/app/gwg-onboarding/person-steps.tsx
  - apps/web/src/lib/gwg/identity-image.ts
  - apps/web/src/lib/gwg/identity-ocr-worker.ts
  - apps/web/src/lib/gwg/identity-ocr.ts
  - apps/web/src/lib/gwg/identity-mrz.ts
  - apps/web/src/lib/gwg/identity-viewport.ts
  - apps/web/src/server/gwg/identity-source.ts
  - apps/web/src/app/gwg-onboarding/actions.ts
  - apps/web/src/app/api/staff/gwg/identity-source/route.ts
  - apps/web/scripts/prepare-identity-assets.mjs
  - packages/db/prisma/migrations/20260831103000_gwg_identity_viewports/migration.sql
  - packages/db/prisma/migrations/20261022190000_gwg_identity_assisted_fields/migration.sql
  - packages/db/prisma/schema.prisma
  - apps/web/src/server/gwg-onboarding/owner-submission.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-persons.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/natural-client-general.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-subjects-context.tsx
  - apps/web/src/server/gwg-onboarding/submission-transaction.ts
  - packages/db/prisma/sql/functions/app.gwg_guest_save_identity(public.gwg_onboarding_invite,uuid,public.gwg_id_document[],jsonb,uuid,jsonb).sql
test_refs:
  - apps/web/src/app/gwg-onboarding/__tests__/identity-manual-entry.test.tsx
  - apps/e2e/tests/16-identity-local.spec.ts
  - apps/web/src/server/gwg-onboarding/__tests__/owner-submission.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/add-id-doc-form.test.tsx
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts
  - apps/web/src/app/api/staff/gwg/identity-source/__tests__/route.test.ts
  - apps/web/src/server/gwg/__tests__/identity-source.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-ocr.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-mrz.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-hints.test.ts
  - apps/web/src/lib/gwg/__tests__/identity-suggestions.test.ts
  - apps/web/src/components/gwg/__tests__/identity-suggestion-choices.test.tsx
  - apps/web/src/app/gwg-onboarding/__tests__/identity-applied.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/submission-validation.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - packages/db/src/__tests__/gwg-gast-ausweise.test.ts
feature_refs:
  - docs/development/gwg-erfassung-steuerdaten.md
related_rules:
  - GWG-IDENTIFICATION-EVIDENCE-001
  - GWG-SELF-ONBOARDING-001
  - GWG-RISK-REVIEW-001
tags:
  - lokale-ocr
  - ungepruefte-vorschlaege
  - originalerhalt
---

# GWG-OCR-ASSIST-001 — Lokale Ausweiserkennung liefert ausschließlich ungeprüfte Vorschläge

## Kurzfassung

Die Ausweishilfe unterstützt das Abtippen deutscher Personalausweise. Sie ist
keine Echtheits-, Identitäts- oder Qualifikationsprüfung. Der Nutzer vergleicht
Vorschläge mit dem Original und entscheidet feldweise über die Übernahme.

## Wann gilt die Regel?

Beim Erfassen von Personalausweisen in der Kanzlei oder über eine gültige
öffentliche Einladung. Andere bisher unterstützte Nachweise bleiben manuell.

## Benötigte Angaben

Originaldatei als JPG, PNG oder PDF; konkrete Person; Version der sauberen
Dateiquelle; bei einem Ausschnitt Seitenzahl, normalisierte Koordinaten und
Drehung. Die Hilfe verarbeitet höchstens 25 MiB und 100 PDF-Seiten; der
öffentliche Upload behält seine engere bestehende Grenze.

## Entscheidungslogik

| Wenn                                                            | Dann                                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| OCR liefert Werte                                               | Als ungeprüfte, einzeln auswählbare Vorschläge zeigen                            |
| Bestehender Wert unterscheidet sich                             | Bestehenden Wert zeigen; nur ausgewählte Felder ersetzen                         |
| Angehaktes Feld wird vor der Übernahme gleichlautend eingetippt | Vorschlag und Auswahl entfallen; nur noch angebotene Felder übernehmen           |
| Unterschied nur Groß-/Kleinschreibung oder Umlaut im Bestand    | Nicht zum Ersetzen anbieten; als übereinstimmend nennen                          |
| Name, Ort oder Behörde in Großbuchstaben gelesen                | In üblicher Schreibweise vorschlagen; Ausweisfassung daneben zeigen              |
| Datum, Prüfziffer oder Feld ist widersprüchlich                 | Warnen; keine Bestätigung ableiten                                               |
| MRZ-Wert hat eine gültige Prüfziffer                            | Als Vorschlag nutzen; abweichende Sichtnummer ersetzen und warnen                |
| Verwechselbare Zeichen (T/7, Z/2, O/0, I/1, S/5, B/8)           | Nur korrigieren, wenn genau eine Lesart die Prüfziffern erfüllt                  |
| Andere Seite oder bisherige Angabe widerspricht der MRZ         | Warnen; keinen Wert ersetzen                                                     |
| Ausstellungsdatum mit zweistelliger Jahreszahl, Jahr eindeutig  | Jahr ergänzen, Ausweisfassung zeigen; nur ausdrücklich übernehmen                |
| Ausstellungsdatum mit zweistelliger Jahreszahl, nicht eindeutig | Kein Vorschlag; Hinweis, vom Original zu übernehmen                              |
| Mandant übernimmt Vorschläge im öffentlichen Wizard             | Felder markieren, bis er sie bearbeitet; keine Vorauswahl, keine Bestätigung     |
| Einreichung mit noch markierten Feldern                         | Feldnamen an der Person speichern; Kanzlei sieht „Aus dem Ausweis übernommen“    |
| Zwei Seiten stammen aus derselben Quelle                        | Nur bei verschiedenen Seiten oder Ausschnitten derselben Version akzeptieren     |
| Inhalt passt zur anderen Ausweisseite als gewählt               | Hervorgehoben hinweisen; im Wizard „Seiten tauschen“ anbieten, nichts ändern     |
| Quelle ist fremd, veraltet oder nicht sauber                    | Ansicht bzw. Speicherung abweisen; manuelle Neuerfassung bleibt möglich          |
| Daten werden übernommen oder gespeichert                        | Prüfbestätigung nicht setzen; eine bestehende Bestätigung bei Änderung entwerten |
| Mitarbeiter bestätigt den gespeicherten Stand ausdrücklich      | Identitätsprüfung nach den bestehenden Gates dokumentieren                       |

## Ausnahmen und Grenzfälle

Beim deutschen Personalausweis folgen der Prüfziffer der Dokumentnummer
15 Füllzeichen. Enthält dieser Bereich andere Zeichen als Füllzeichen oder
deren bekannte OCR-Lesarten, bleibt die Nummer aus der MRZ offen. Dasselbe
gilt bei einer lesbaren, widersprechenden Gesamtprüfziffer. Ist die
Gesamtprüfziffer unlesbar, genügt bei plausibler Feldgrenze die eigene
Prüfziffer der Nummer. Die Datumsfelder werden mit ihren eigenen Prüfziffern
ausgewertet.

Ein Jahrhundert wird nicht aus einer zweistelligen MRZ-Jahreszahl erraten.
Beim auf dem Ausweis zweistellig gedruckten Ausstellungsdatum (TT.MM.JJ) wird das
Jahr nur ergänzt, wenn genau eine Lesart nicht in der Zukunft liegt und höchstens
zehn Jahre zurückliegt (längste Gültigkeit eines Personalausweises); die
Ausweisfassung steht neben dem Vorschlag, der wie jeder Vorschlag nur ausdrücklich
übernommen wird. Ältere oder ungültige Daten bleiben ohne Vorschlag. Diese
Ergänzung ist eine Produktentscheidung vom 2026-10-22; ihre fachliche Prüfung
steht aus (siehe Prüffragen).
Transliterierte Namen müssen am Original geprüft werden. G und 6 ändern keine
Prüfziffer; diese Verwechslung wird daher nie korrigiert, die gelesene Fassung
bleibt. Eine Staatsangehörigkeit wird nur in Adjektivform (z. B. DEUTSCH) oder
aus dem MRZ-Code D übernommen. Umlaute, die die OCR verliert (KOLN statt KÖLN),
werden nicht ergänzt. Die übliche Schreibweise ist eine Regel, kein Wissen über
den Namen: Kleingeschrieben werden in Namen nur von, vom, zu, zum, zur (samt
folgendem der/den/dem), in Orten, Straßen und Behörden Bindewörter wie am, an der,
v. d.; Namensteile wie „Van“ oder „Le“ bleiben groß. Abweichende Schreibweisen
korrigiert der Nutzer im Formular. Die Staatsangehörigkeit DEUTSCH wird als
ISO-Code DE vorgeschlagen und als „Deutschland“ angezeigt; eine bisherige Angabe,
die D, DE, DEU, deutsch oder Deutschland enthält (auch neben weiteren
Staatsangehörigkeiten), gilt als übereinstimmend. Als gleich
gilt eine bisherige Angabe nur, wenn ihre Umlaute oder ihr ß im Vorschlag als
Grundbuchstabe, ae/oe/ue oder ss stehen; umgekehrt bleibt ein Vorschlag mit
Umlaut ein Ersatzangebot. Ob ein Ausschnitt nach der anderen Ausweisseite aussieht,
folgt nur aus seinem Inhalt (Zeichenreihen, Anschrift und Behörde hinten;
Geburtsangaben und „Gültig bis“ vorne); bei gemischtem oder leerem Ergebnis
entfällt der Hinweis. Widersprüche und eine vertauschte Seite erscheinen
hervorgehoben, übrige Hinweise ruhig als Liste. HEIC-Fotos liest die Hilfe nur,
wenn der Browser das Format dekodieren kann; sonst erscheint ein Hinweis und
die manuelle Erfassung bleibt. Im Wizard nehmen die Upload-Felder kein HEIC an,
damit iPhones JPG liefern. OCR kann Felder
auslassen oder falsch lesen. Ein Erkennungsfehler oder Abbruch verhindert die
manuelle Eingabe nicht. Unlesbare oder verschlüsselte PDFs müssen durch einen
lesbaren Nachweis ersetzt werden, falls eine verlässliche Ansicht benötigt wird.

## Beispiele

Eine PDF enthält beide Ausweisseiten auf getrennten Seiten. Der Nutzer wählt
für die Vorderseite PDF-Seite 1 und für die Rückseite PDF-Seite 2. Ein Original
wird gespeichert, beide Ansichten verweisen auf dieselbe Version. Ein erkannter
Name bleibt zunächst nur ein Vorschlag; ohne Auswahl bleibt die Eingabe erhalten.

Wird dieselbe Seite ohne anderen Ausschnitt als Rückseite gewählt, lehnt der
öffentliche Vertrag die doppelte Ansicht ab. Eine andere Drehung allein reicht
nicht als zweite Ausweisseite.

## Umsetzung in TaxTronik

Tesseract, Worker, WASM, Sprachmodelle und PDF-Runtime werden aus dem Lockfile
lokal bereitgestellt. Es gibt keinen OCR-Dienst, kein CDN und keine persistierte
OCR-Rohtextspalte. Die kurzlebigen Browser-Worker werden bei Abbruch beendet.
Nur Seitenverweise und ausdrücklich übernommene strukturierte Angaben werden
gespeichert. Höchstens zwei Originale gehören zu einem Satz; ein PDF-Original
wird trotz zweier Seitenverweise nur einmal zugeordnet. Originalzugriff,
Scanprüfung, Mandanten- und Tokenbindung werden serverseitig kontrolliert.

In der Kanzlei gehen übernommene Personenangaben als Vorschlag an die gewählte Person
und bleiben bei ihr, wenn sie eine Rolle erhält oder verliert. Bei einer natürlichen
Person als Mandant dienen sie nur dem Abgleich mit der Selbstauskunft. Eine
Prüfbestätigung entfällt nur, wenn sich gespeicherte Angaben tatsächlich ändern.

## Bekannte Abweichungen und Grenzen

Es wird keine Erkennungsquote zugesagt. OCR ist nicht für die rechtliche
Feststellung der Identität geeignet und ersetzt keine Prüfung am geeigneten
Original. Format- und MRZ-Prüfungen beweisen keine Echtheit. Vor produktiver
Nutzung sind Kanzleiablauf und Aufbewahrung fachlich zu beurteilen.

## Fachliche Prüffragen

- Welche organisatorischen Anforderungen gelten für die Sichtprüfung?
- Sind Hinweise und manuelle Korrekturen für die eingesetzten Scans ausreichend?
- Ist die Ergänzung des zweistellig gedruckten Ausstellungsjahres (nur eindeutig,
  höchstens zehn Jahre alt, ausdrückliche Übernahme) fachlich vertretbar?

## Technische Nachweise

`identity-manual-entry.test.tsx` hakt im echten Wizard einen ausgelesenen Namen an,
tippt ihn gleichlautend ein und übernimmt danach die übrige Auswahl.
`add-id-doc-form.test.tsx` übernimmt Angaben und wechselt danach die Rolle der Person.

Tests prüfen Kalenderdaten, fehlende und widersprüchliche Werte, begrenzte
Seitenverweise, eindeutige Zuordnung, eine PDF mit zwei Ansichten und die
fehlende automatische Bestätigung. Die Betriebsdokumentation benennt die
tatsächlich ausgeführten Prüfungen getrennt von noch offenen Abnahmen.
Mehrsprachige Namensüberschriften werden vollständig als Beschriftung erkannt;
eine folgende Beschriftung wird nicht als fehlender Namenswert übernommen.
Bei gültiger MRZ-Prüfziffer wird YYMMDD mit dem erkannten Sichtdatum verglichen:
eine Abweichung erzeugt eine Warnung und überschreibt weder Datum noch Jahrhundert.
Derselbe Abgleich läuft zwischen den Ausweisseiten: die MRZ der Rückseite gegen
übernommene oder eingegebene Angaben und gegen die Vorschläge der Vorderseite.
Testgrundlage sind echte Tesseract-Ausgaben des veröffentlichten Musterausweises
(nur Text, kein Bild) sowie gelesene Füllzeichen, Ziffernverwechslungen,
mehrdeutige Lesarten mit gleicher Prüfziffer und das zweispaltige Layout. Eine
synthetische Rückseite mit MRZ läuft als Browserfall durch den echten Worker.
Der Regressionstest verwendet die Linux-OCR-Ausgabe dieser Rückseite mit einer
zusätzlich erkannten Ziffer. Er prüft, dass ein Prüfzifferhinweis erscheint,
die Ausweisnummer offen bleibt und die separat gelesenen Angaben erhalten bleiben.
Mit dem Muster lieferte die Hilfe im Browser vorher ein falsches Ablaufdatum und
PLZ/Ort, danach Name und Ablaufdatum (Vorderseite) sowie Behörde, PLZ, Ort,
Ausweisnummer, Staatsangehörigkeit und Name (Rückseite) ohne Widerspruch. Eine
Erkennungsquote wird damit nicht zugesagt; reale Scans sind gesondert zu prüfen.
Hinweise tragen einen festen Code; Kanzlei und Mandant sehen zum selben Code
eine fachliche bzw. verständliche Fassung (Test: jeder Code hat eine eigene
Mandantenfassung ohne Begriffe wie MRZ oder Prüfziffer). Ein Komponententest des
Wizards prüft die Mandantenfassung, die Markierung übernommener Felder samt
zugeordnetem Hinweis und ihr Ende bei eigener Bearbeitung; eine weitere
Übernahme (zweite Ausweisseite) hebt frühere Markierungen nicht auf.
Tests der Schreibweise decken Namen mit und ohne Adelsprädikat, Orte mit
Bindewörtern, Straßen mit Hausnummernzusatz und unveränderte Nummern und Daten
ab; der Abgleich unterscheidet verlorene Umlaute von echten Abweichungen
(Michal ↔ MICHAEL bleibt ein Ersatzangebot). Ein Komponententest prüft, dass
Übereinstimmungen nur als Hinweis erscheinen, der Name der Auswahl „Feld: Wert“
bleibt und Ausweisfassung sowie bisherige Angabe als Beschreibung zugeordnet sind.
Im Mandantendurchlauf mit dem Muster blieben der Name aus der Einladung und die
vorbelegte Staatsangehörigkeit DE unverändert; der Schreibweisenhinweis zum Namen
aus der Rückseite entfällt dann, weil der Name nicht angeboten wird.
Tests prüfen die Ergänzung des Ausstellungsjahres (eindeutig, älter als zehn
Jahre, in der Zukunft, kein Kalenderdatum) und dass ohne eindeutiges Jahr nur der
Hinweis bleibt; beim Muster wird „02.05.24“ zu 2024-05-02 mit sichtbarer
Ausweisfassung.
Tests prüfen die Erkennung der Ausweisseite aus dem Inhalt (auch den Fall ohne
Aussage) und welche Hinweise hervorgehoben werden; ein Wizard-Test prüft das
Tauschen vertauschter Fotos samt Seitenverweisen. Im Mandantendurchlauf mit dem
Muster wurde eine absichtlich vertauscht hochgeladene Rückseite als solche erkannt
und nach „Seiten tauschen“ korrekt ausgelesen.
Die Herkunftsangabe enthält nur Feldnamen, keine Werte, und beschreibt den Stand
der Einreichung; spätere Änderungen in der Kanzlei heben sie nicht auf, sie ist
ausdrücklich kein Prüfnachweis. Bei einer Doppelrolle trägt nur der
wirtschaftlich Berechtigte die Angabe. Tests prüfen den Vertrag (nur bekannte
Feldnamen, ohne Doppelte), das Speichern bei der Einreichung, die Doppelrolle und
die Anzeige auf der GwG-Seite der Kanzlei.
Ein Browserfall prüft die Mandantenfassung mit dem echten Worker: Auslesen der
Seite per Klick, eingeklappter Zuschnitt, Datum als TT.MM.JJJJ und Übernahme
als ISO-Datum.
