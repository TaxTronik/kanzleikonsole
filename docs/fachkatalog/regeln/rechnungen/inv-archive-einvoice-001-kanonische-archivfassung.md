---
id: INV-ARCHIVE-EINVOICE-001
title: E-Rechnungsformate aus einer kanonischen Archivfassung bereitstellen
domain: rechnungen
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Rechnungswesen
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: ZUGFeRD-PDF und separate XRechnung-XML werden gemeinsam archiviert und nach Ausstellung byte-stabil wiederverwendet.
sources:
  - kind: product_documentation
    citation: ADR 0008, XRechnung und ZUGFeRD
    path: docs/adr/0008-xrechnung-zugferd-en16931.md
    checked_at: '2026-08-23'
    primary: true
  - kind: product_documentation
    citation: Technische Modulbeschreibung Fakturierung, GoBD-Archiv
    path: docs/development/module/fakturierung.md
    checked_at: '2026-08-23'
    primary: false
code_refs:
  - apps/web/src/app/api/staff/invoices/[id]/zugferd/route.ts
  - apps/web/src/app/api/staff/invoices/[id]/xrechnung/route.ts
  - packages/storage/src/service.ts
  - apps/web/src/server/invoicing/archive.ts
  - apps/web/src/server/invoicing/archive-failure.ts
  - apps/web/src/server/invoicing/archive-lock.ts
  - apps/web/src/server/invoicing/draft-archive.ts
  - apps/web/src/server/invoicing/einvoice-gaps.ts
  - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
  - apps/web/src/server/invoicing/xrechnung.ts
  - apps/web/src/server/invoicing/zugferd.ts
  - apps/web/src/server/invoicing/sample-fixture.ts
  - apps/web/src/server/invoicing/cli/generate-sample.ts
  - packages/taxone-core/src/einvoice/cii.ts
  - packages/taxone-core/src/pdf/facturx.ts
  - .forgejo/workflows/ci.yml
test_refs:
  - packages/storage/src/__tests__/object-version.test.ts
  - apps/web/src/server/invoicing/__tests__/archive.test.ts
  - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
  - apps/web/src/server/invoicing/__tests__/archive-lock.test.ts
  - apps/web/src/server/invoicing/__tests__/archive-lock-call-sites.test.ts
  - apps/web/src/server/invoicing/__tests__/draft-archive.test.ts
  - apps/web/src/server/invoicing/__tests__/xrechnung.test.ts
  - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
  - apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts
  - packages/db/src/__tests__/invoice-xrechnung-document-link.test.ts
  - apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/laendercode-db.test.tsx
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/rechnungen.md
  - docs/adr/0008-xrechnung-zugferd-en16931.md
related_rules:
  - INV-LIFECYCLE-FREEZE-001
  - INV-PORTAL-SHARING-001
tags:
  - archiv
  - e-rechnung
  - xrechnung
  - zugferd
---

# INV-ARCHIVE-EINVOICE-001 — E-Rechnungsformate aus einer kanonischen Archivfassung bereitstellen

## Kurzfassung

Bei der Ausstellung einer In-App-E-Rechnung erzeugt TaxTronik die
menschenlesbare ZUGFeRD-PDF und die separate XRechnung-XML aus demselben
fachlichen Snapshot und archiviert beide eindeutig verknüpft. Spätere
Downloads liefern die gespeicherten Bytes und rendern den ausgestellten Beleg
nicht mit heutigen Stammdaten oder Branding-Einstellungen neu.

## Wann gilt die Regel?

Die Regel gilt für in TaxTronik erzeugte XRechnung-/ZUGFeRD-Rechnungen. Sie
beschreibt Konsistenz, Archivierung und Wiederverwendung der Artefakte, nicht
die vollständige Konformität mit jeder externen Format- oder Steuerrechtsnorm.
Extern hochgeladene PDFs werden unverändert als fremdes Original behandelt.

## Benötigte Angaben

- vollständiger fachlicher Rechnungs-Snapshot
- vollständige Verkäufer- und Käuferdaten für die Erzeugung; Ländercodes gehen in
  Großbuchstaben in die Rechnung, ein fehlendes Land des Käufers als „DE“
- gewähltes E-Rechnungsformat
- Brandingdaten für die erstmalige PDF-Erzeugung
- unveränderliche Dokument- und Versionsverknüpfungen

## Entscheidungslogik

| Ausgangslage                                       | Ergebnis                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| Entwurf wird nur zur Kontrolle heruntergeladen     | aktuelle Vorschau erzeugen, aber nicht als maßgebliche Archivfassung teilen |
| Rechnung wird ausgestellt                          | PDF und XML aus einem Snapshot erzeugen, speichern und eindeutig verknüpfen |
| Archivfassung ist vorhanden                        | exakt gespeicherte Bytes ausliefern, nicht neu rendern                      |
| ältere Hybrid-PDF hat noch keine separate XML      | eingebettete `factur-x.xml` extrahieren und kanonisch verknüpfen            |
| Erzeugung oder unveränderliche Ablage schlägt fehl | Ausstellung abbrechen; Rechnung bleibt Entwurf                              |
| Branding oder Stammdaten ändern sich später        | bestehende Archivfassung unverändert lassen                                 |

## Ausnahmen und Grenzfälle

Altbestände ohne Archiv können beim ersten zulässigen Abruf nachträglich
materialisiert werden. Existiert bereits eine Hybrid-PDF, ist deren eingebettete
XML maßgeblich; ein nur gleichnamiges Dokument reicht nicht als Verknüpfung.
Verweist eine ausgestellte Rechnung auf ein Dokument ohne Version, ist der
Bestand beschädigt: TaxTronik meldet das und erzeugt keinen Ersatz
(`INV-LIFECYCLE-FREEZE-001`).
Parallele Archivierungsversuche werden pro Rechnung serialisiert und verwaiste
Speicherobjekte nach Fehlern bestmöglich bereinigt.

## Beispiele

### Normalfall

Eine vollständige ZUGFeRD-Rechnung wird versendet. TaxTronik speichert PDF und
XML, verknüpft beide mit der Rechnung und gibt sie frei. Ein Download Monate
später liefert dieselben Bytes, auch wenn sich der Kanzleibriefkopf geändert
hat.

### Grenzfall

Bei einem Altbeleg existiert nur die archivierte Hybrid-PDF. TaxTronik liest
die darin eingebettete XML und legt sie als gesondert verknüpften
XRechnungsbeleg ab; heutige Verkäuferdaten werden dafür nicht erneut verwendet.

## Umsetzung in TaxTronik

`archive.ts` hält den gemeinsamen Archivierungsablauf und die expliziten
Dokumentzeiger. Ein transaktionaler Advisory Lock verhindert konkurrierende
Gewinner. Entwurfsarchive können gelöst und soft-gelöscht werden; nach
Ausstellung sind die geteilten Object-Lock-Versionen die maßgebliche Quelle.
Lange Positionsbeschreibungen werden bei neu erzeugten PDF-Fassungen anhand
der Schriftbreite innerhalb der Beschreibungsspalte und bei Bedarf über
mehrere Seiten umgebrochen. Rechen-/Quellenangaben dürfen dabei nicht
abgeschnitten werden oder die Betragsspalten überlagern. Der Umbruch misst jedes
Wort je Dokument einmal und zählt die Breiten zusammen; nur Wörter, die breiter
als die Spalte sind, misst er Zeichen für Zeichen. Die Zeilen sind dieselben wie
beim Messen ganzer Zeilen.

Stand E-Rechnung – 16.12.2026: Die XML schreibt der Generator aus taxone
(`packages/taxone-core/src/einvoice/cii.ts`, vendorte Kopie, taxone
TX1-ERE-002); der frühere eigene Generator der Konsole ist entfallen.
`xrechnung.ts` bildet die gespeicherte Rechnung darauf ab. Die PDF
zeichnet `zugferd.ts` weiter selbst; Einbettung der XML und PDF/A-3b-Kennung
(XMP, sRGB-Ausgabeprofil, Dokument-ID) kommen aus
`packages/taxone-core/src/pdf/facturx.ts` (TX1-ERE-003). Die PDF bettet wie
bisher genau die archivierte XRechnung-XML als `factur-x.xml` ein; der
Reparaturpfad für Altbestände liest sie unverändert mit `extractFacturXXml`.
Bereits archivierte Fassungen werden nicht neu erzeugt.

Stand Vollprüfung – 22.12.2026: PDF und XML tragen dieselben Angaben zu Beleg,
Leistungszeit, Empfänger, Steuergruppen und Zahlung. Ohne erfassten
Leistungszeitraum nennt die PDF das Leistungsdatum, das auch die XML trägt.
Betreff, Empfänger und Hinweise werden an der Spaltenbreite umgebrochen; der
Summenblock bleibt mit den Gründen steuerfreier Gruppen zusammen auf einer Seite.

Die gespeicherte S3-Version-ID bleibt beim Wiederverwenden und konkurrierenden
Verknüpfen einer Archivfassung bis zur PDF-/XML-Auslieferung erhalten. Auch
die Altbestands-XML-Extraktion liest die konkret gebundene PDF-Version.
Die früheren Key-only-Abrufe ignorierten diesen vorhandenen Identitätsanker;
eine neuere Objektversion konnte dadurch an die Stelle des Originals treten.

## Bekannte Abweichungen und Grenzen

Innerhalb des beschriebenen Konsistenz- und Byte-Stabilitäts-Scopes sind keine
technischen Abweichungen bekannt. Die ADR sagt ausdrücklich **keine strikt
validierte PDF/A-3-Eigenschaft** der ZUGFeRD-PDF zu. Dieser Eintrag behauptet
daher weder allgemeine EN-16931-Konformität noch die rechtliche Zulässigkeit
jeder erzeugbaren Rechnungskonstellation.

Stand E-Rechnung – 16.12.2026: Neu erzeugte ZUGFeRD-PDFs tragen die
Kennung PDF/A-3b. Ein Beispielsatz (fünf In-App-Rechnungen) ist mit
veraPDF 1.30.4 als konform geprüft, nicht jede
mögliche Ausgabe; veraPDF läuft nicht in der CI. Das widerspricht dem
Wortlaut von ADR 0008 und FEATURES.md („ohne Zusage“, „kein Anspruch“ auf
PDF/A-3) und ist im Prüfbericht als Konflikt gemeldet. Die XMP nennt die
Factur-X-Stufe EN 16931, die eingebettete XML trägt die XRechnung-Kennung;
ob ein ZUGFeRD-Prüfwerkzeug (Mustang) das annimmt, ist nicht geprüft.
Nachweise und Abweichungen der Ausgabe: `docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md`.

Ohne Rechnungs-E-Mail des Mandanten fehlt in der XRechnung die elektronische
Adresse des Empfängers (BT-49), ohne USt-IdNr. der Kanzlei die Kennung des
Verkäufers nach BR-CO-26. Prüfprogramme weisen die Datei dann ab. Die Detailseite
nennt beides am Entwurf; der Versand bleibt möglich.

## Fachliche Prüffragen

- Soll der Versand einer XRechnung ohne diese Angaben gesperrt werden?
- Welche externen Validatoren und Normstände müssen vor fachlicher Freigabe je
  Format verbindlich nachgewiesen werden?
- Genügt die dokumentierte Altbestands-Materialisierung für die
  Nachvollziehbarkeit?
- Welche Pflichtangaben oder Steuerfälle benötigen eigene Fachregeln?
- Ist die fehlende strikte PDF/A-3-Validierung für den vorgesehenen Einsatz
  akzeptabel oder ein Freigabehindernis?

## Technische Nachweise

Archiv-, Lock- und Dokumentlink-Tests prüfen Idempotenz, konkurrierende
Erzeugung, Vorschau-Isolation, explizite XML-Verknüpfung, Altbestands-Extraktion
und identische gespeicherte Bytes. Format-Tests prüfen die derzeit erzeugten
XML- und PDF-Strukturen.
Die Storage-Regression zu `DOC-VERSION-IMMUTABILITY-001` prüft verschiedene
Bytes für den aktuellen Key und die gebundene Version sowie das Ausbleiben
eines Fallbacks bei fehlender Version.
Der PDF-Test prüft auch lange, mehrseitige Positionsbeschreibungen durch
Textextraktion und die Koordinaten der tatsächlich gezeichneten Zeilen. Ein
weiterer Fall misst die umgebrochenen Zeilen in den eingebetteten Schriften nach:
Jede passt in die Spalte, und das nächste Wort hätte nicht mehr gepasst.
Der Test der Detailseite prüft den Hinweis auf fehlende Angaben je Format und
Status. `zugferd-beleginhalt.test.ts` prüft Betreffumbruch und Summenblock mit 10 bis 45
Positionen und vergleicht den ausgelesenen Text der PDF mit der XML.

Stand E-Rechnung – 16.12.2026: `zugferd.test.ts` prüft PDF/A-3b-Kennung,
Ausgabeprofil, gleichen Titel in Info-Wörterbuch und XMP und dass der Leser
des taxone-Kerns (`readEmbeddedXml`) dieselbe `factur-x.xml` findet wie
der Reparaturpfad. `cli/generate-sample.ts` erzeugt den Beispielsatz für den
CI-Job `e-rechnung` (KoSIT, je XRechnung und eingebettete XML); am
16.12.2026 lokal mit denselben gepinnten Dateien 10 von 10 angenommen.
