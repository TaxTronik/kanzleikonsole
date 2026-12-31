---
id: INV-STORNO-REFERENCE-001
title: Ausgestellte In-App-Rechnungen durch referenzierten Korrekturbeleg stornieren
domain: rechnungen
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Umsatzsteuer und Rechnungswesen
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: Für ausgelieferte In-App-Rechnungen erzeugt TaxTronik einen nummerierten negativen Korrekturbeleg mit TypeCode 384 und Referenz auf das Original; bestehende ausgestellte Archivfassungen bleiben unverändert.
sources:
  - kind: official_guidance
    citation: E-Rechnung in der Bundesverwaltung, FAQ zu Gutschriften und Rechnungskorrekturen; BT-3 384 für Korrektur und Storno
    url: https://e-rechnung-bund.de/faq/wie-sind-gutschriften-und-rechnungskorrekturen-anzugeben/
    checked_at: '2026-09-06'
    primary: true
  - kind: official_law
    citation: § 17 UStG, Berichtigung bei Änderung der Bemessungsgrundlage und Rückgängigmachung
    url: https://www.gesetze-im-internet.de/ustg_1980/__17.html
    checked_at: '2026-08-24'
    primary: true
  - kind: technical_standard
    citation: KoSIT, Spezifikation XRechnung 3.0.2, vorausgehende Rechnungsreferenz und Rechnungsberichtigungen
    url: https://xeinkauf.de/app/uploads/2024/07/XRechnung-v3.0.2.pdf
    checked_at: '2026-08-24'
    primary: false
  - kind: product_documentation
    citation: Technische Modulbeschreibung Fakturierung, Korrekturbeleg und bekannte Grenzen
    path: docs/development/module/fakturierung.md
    checked_at: '2026-08-24'
    primary: true
code_refs:
  - apps/web/src/server/invoicing/storno.ts
  - apps/web/src/server/invoicing/xrechnung.ts
  - apps/web/src/server/invoicing/zugferd.ts
  - apps/web/src/server/invoicing/sent-mail.ts
  - apps/web/src/server/invoicing/mail-recipients.ts
  - packages/mail/src/rechnung-vorlagen.ts
  - packages/taxone-core/src/einvoice/cii.ts
  - apps/web/src/server/invoicing/sample-fixture.ts
  - apps/web/src/app/staff/(protected)/invoices/actions.ts
  - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/invoices/page.tsx
  - apps/web/src/app/api/staff/invoices/export/route.ts
  - apps/web/src/app/staff/(protected)/reports/data.ts
  - apps/web/src/app/portal/(protected)/dashboard/page.tsx
  - apps/web/src/app/portal/(protected)/invoices/page.tsx
  - packages/db/prisma/migrations/20261222109000_invoice_storno_active_unique/migration.sql
  - packages/db/prisma/migrations/20261222109002_invoice_draft_printed_texts/migration.sql
test_refs:
  - apps/web/src/server/invoicing/__tests__/storno.test.ts
  - apps/web/src/server/invoicing/__tests__/xrechnung.test.ts
  - apps/web/src/server/invoicing/__tests__/archive.test.ts
  - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
  - apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx
  - apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts
  - apps/web/src/server/invoicing/__tests__/zugferd-beleginhalt.test.ts
  - apps/web/src/server/invoicing/__tests__/rechnungsversand-db.test.tsx
  - apps/web/src/server/stbvv/__tests__/entwurf-bestand-db.test.ts
  - apps/web/src/app/portal/(protected)/__tests__/korrekturbeleg-db.test.tsx
  - apps/web/src/app/staff/(protected)/reports/__tests__/umsatz-und-antwortrate-db.test.tsx
  - apps/web/src/app/api/staff/invoices/export/__tests__/reihenfolge.test.ts
feature_refs:
  - docs/development/module/fakturierung.md
  - docs/anwenderdoku/rechnungen.md
  - docs/adr/0008-xrechnung-zugferd-en16931.md
related_rules:
  - INV-NUMBER-ALLOCATION-001
  - INV-LIFECYCLE-FREEZE-001
  - INV-ARCHIVE-EINVOICE-001
tags:
  - rechnung
  - storno
  - korrekturbeleg
  - xrechnung
---

# INV-STORNO-REFERENCE-001 — Ausgestellte In-App-Rechnungen durch referenzierten Korrekturbeleg stornieren

## Kurzfassung

Eine bereits ausgelieferte In-App-Rechnung wird nicht inhaltlich geändert.
TaxTronik erzeugt stattdessen einen neuen Korrekturbeleg mit eigener Nummer,
invertierten Positions- und Gesamtbeträgen, XRechnung-TypeCode `384` und
Referenz auf die ursprüngliche Rechnungsnummer. Erst wenn der Korrekturbeleg
archiviert und auf `SENT` festgeschrieben ist, wird das Original atomar auf
`CANCELLED` gesetzt.

## Wann gilt die Regel?

Die Regel gilt für versendete, überfällige oder bezahlte In-App-Rechnungen in
den Formaten XRechnung oder ZUGFeRD. Ein noch nicht ausgelieferter Entwurf kann
ohne Korrekturbeleg abgebrochen werden. Externe PDF-Rechnungen müssen im
führenden Fremdsystem korrigiert werden.

## Benötigte Angaben

- ursprüngliche Rechnung und unveränderte Positionen
- aktueller Status des Originals
- neue Korrekturbelegnummer und Korrekturdatum
- Referenz auf ID und Nummer des Originals
- ursprüngliche Steuermerkmale und Leistungszeitraum
- Archivierungs- und Versandstatus des Korrekturbelegs
- Information, ob das Original bereits bezahlt war

## Entscheidungslogik

| Ausgangslage                                   | Ergebnis                                                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Original ist noch nicht ausgelieferter Entwurf | Entwurf abbrechen; keinen ausgestellten Korrekturbeleg erzeugen                                                              |
| Original ist ausgelieferte In-App-Rechnung     | einen Korrekturbeleg-Entwurf mit neuer Nummer erzeugen oder den vorhandenen, nicht abgebrochenen verwenden                   |
| Korrekturbeleg-Entwurf wurde abgebrochen       | Original bleibt aktiv; ein erneuter Storno erzeugt einen neuen Korrekturbeleg mit neuer Nummer                               |
| reguläre positive Originalposition             | Menge negieren, Preis positiv lassen und Nettobetrag invertieren                                                             |
| negative Vollkorrektur wird als CII ausgegeben | TypeCode `384` mit Vorgängerreferenz verwenden; keine zusätzliche Gutschriftwirkung durch `381`                              |
| Altposition hat negativen Einzelpreis          | Preis positiv normalisieren und Mengenzeichen so wählen, dass der Zeilenbetrag exakt invertiert wird                         |
| Korrekturarchiv oder Festschreibung scheitert  | Original aktiv lassen; Korrekturentwurf erneut bearbeitbar lassen                                                            |
| Korrekturbeleg ist erfolgreich `SENT`          | Original in derselben Transaktion auf `CANCELLED` setzen                                                                     |
| Original war bezahlt                           | Rückzahlungsbedarf auf der Detailseite der Kanzlei nennen, nicht auf dem Beleg; keinen automatischen Zahlungsfluss ausführen |
| Korrekturbeleg wird als PDF ausgegeben         | als Korrekturbeleg mit Nummer der Originalrechnung bezeichnen; keine Fälligkeit, keine Zahlungsaufforderung                  |
| Korrekturbeleg ist versendet                   | keine offene Forderung: nicht in offenen Rechnungen des Portals und nicht in offenen Beträgen der Auswertung                 |
| Jahresumsatz der Auswertung                    | ausgestellte Rechnungen des laufenden Berliner Kalenderjahres ohne Entwürfe, stornierte Originale und Korrekturbelege        |
| Mandant wird informiert                        | direkter Storno und Versand eines Korrekturentwurfs gleich: ein eigener, neutraler Text ohne Betrag und Fälligkeit           |
| Original ist externe PDF                       | Korrektur in TaxTronik ablehnen und Fremdsystemprozess verlangen                                                             |

## Ausnahmen und Grenzfälle

Ein partieller Unique-Index erlaubt höchstens einen nicht abgebrochenen
Korrekturbeleg je Original. Abgebrochene Entwürfe zählen nicht; ihre Nummer
bleibt belegt.
Parallele Anlegeversuche verwenden den bereits gewonnenen Beleg. Nicht bezahlte
Zeiteinträge werden erst nach wirksamer Korrektur wieder freigegeben; bei einem
bezahlten Original bleiben sie verknüpft, weil die Rückzahlung ein getrennter
Vorgang ist.

## Beispiele

### Normalfall

Eine versendete Rechnung über 100 Euro netto und 19 Euro Steuer wird
vollständig storniert. Der Korrekturbeleg enthält eine Position mit negativer
Menge und positivem Preis, Summen von -100, -19 und -119 Euro, TypeCode 384 und
die Nummer des Originals als Vorgängerreferenz.

### Grenzfall

Die ZUGFeRD-Archivierung des Korrekturentwurfs schlägt fehl. TaxTronik setzt das
Original nicht auf `CANCELLED`; der Forderungsbestand bleibt erhalten, bis ein
Korrekturbeleg erfolgreich festgeschrieben wurde.

## Umsetzung in TaxTronik

`storno.ts` transformiert jede Originalposition mit positivem Einzelpreis und
invertiertem Zeilenbetrag. `actions.ts` serialisiert Archiv- und Statuspfade,
erzeugt den eindeutigen Korrekturentwurf und koppelt dessen erfolgreiche
Festschreibung an die Stornierung des Originals. `xrechnung.ts` bildet
Storno-Belege auf TypeCode 384 und die vorausgehende Rechnungsreferenz ab.
Dies entspricht der beschriebenen Vollkorrektur nach Kapitel 13.1 der
XRechnung 3.0.2 und der FAQ der Bundesverwaltung. Kaufmännische Gutschriften
mit TypeCode 381 sind ein anderer Belegfall und werden durch diesen
Stornoprozess nicht erzeugt.

Stand E-Rechnung – 16.12.2026: Die XML schreibt der Generator aus taxone
(vendorte Kopie). TypeCode 384, Bezug BG-3, negative Mengen und positive
Preise bleiben. Geändert: Wie der Stornobeleg in taxone (TX1-STO-001) trägt
die XML des Korrekturbelegs keine Zahlungsbedingung mit Fälligkeit (BT-20,
BT-9) und keinen Verwendungszweck (BT-83); BR-CO-25 verlangt sie nur bei
einem positiven Zahlbetrag. Die PDF nannte damals weiter „Fällig am“. Diese
Angleichung war im Prüfbericht als gemeldete Abweichung geführt.

Stand Vollprüfung – 22.12.2026: Neu erzeugte PDF-Fassungen heißen
„Korrekturbeleg … zur Rechnung …“ und tragen dieselben Angaben wie die XML:
keine Fälligkeit, keine Bankverbindung als Zahlungsaufforderung, kein
Verwendungszweck. Ohne erfassten Leistungszeitraum übernimmt der Korrekturbeleg
das Rechnungsdatum des Originals als Leistungsdatum; zuvor stand dort der Tag
des Stornos. Der Hinweis auf eine Rückzahlung steht nur noch auf der
Detailseite der Kanzlei, zuvor wurde er auf den Beleg gedruckt; er entfällt,
sobald der Korrekturbeleg als bezahlt markiert ist. Liste, Detailseite und
CSV-Export der Kanzlei nennen für Korrekturbelege keine Fälligkeit. Die Migration
`20261222109002_invoice_draft_printed_texts` bereinigt offene Entwürfe mit genau
dem früher erzeugten Text. Ausgestellte Belege bleiben unverändert.

Ungeprüfter Entwurf (29. Dezember 2026): Der CSV-Export ordnet Rechnungen und Korrekturbelege nach
Rechnungsdatum und Kennung. An der Zeilengrenze fehlen damit bei gleichem Bestand immer dieselben.

Versand eines Korrekturentwurfs und direkter Storno legen die Mail an den
Mandanten in derselben Funktion an (`sent-mail.ts`), an die Rechnungsadresse und
an alle aktiven Kontakte mit Benachrichtigung. Der direkte Storno informierte
zuvor niemanden, der Versand eines Korrekturentwurfs nannte Betrag und
Fälligkeit wie bei einer neuen Rechnung.

Die frühere Kombination aus TypeCode 381 und invertierten Beträgen war auch
in dieser Regel und den Tests hinterlegt. Sie widersprach der amtlichen
Einordnung des Korrekturfalls und konnte beim Empfänger eine zusätzliche
Vorzeichenumkehr auslösen. Die Änderung betrifft neu erzeugte Fassungen;
bereits ausgestellte Archive werden nicht umgeschrieben. Vorhandene
Korrekturbelege des Altstands sind fachlich am Einzelfall zu prüfen.

Ein versendeter Korrekturbeleg wird nicht erneut storniert. Die Action weist
den Aufruf ab, bevor eine Rechnungsnummer vergeben wird, und die Detailseite
bietet „Stornieren“ für ihn nicht an. Bis zum Code-Sweep vom 01.12.2026 entstand
dabei ein Beleg über den positiven Betrag mit Originalreferenz, den
Überfälligkeit und Umsatzauswertung als Korrekturbeleg behandelten. Der Entwurf
eines Korrekturbelegs bleibt abbrechbar. Ob ein Bestand bereits einen solchen
positiven Beleg enthält, ist per Datenabfrage zu prüfen; die Anwendung korrigiert
ihn nicht.

## Bekannte Abweichungen und Grenzen

Die Umsetzung deckt die vollständige technische Invertierung einer
ausgelieferten In-App-Rechnung ab, nicht Teilkorrekturen, Preisnachlässe,
Retouren, mehrstufige Berichtigungen oder die materielle Berechtigung einer
Berichtigung. Rückzahlungen und Zahlungsabgleich erfolgen nicht automatisch.
Der vollständige Server-Action-Orchestrierungsfluss ist nach der
Moduldokumentation noch nicht direkt als End-to-End-Funktionstest belegt.

## Fachliche Prüffragen

- Wann ist Vollstorno statt Teilkorrektur oder berichtigter Rechnung fachlich
  richtig?
- Welche umsatzsteuerlichen Zeitpunkte und Buchungsnachweise sind bei
  Berichtigung oder Rückgängigmachung erforderlich?
- Sind Altbelege mit TypeCode 381 und negativen Beträgen beim jeweiligen
  Empfänger als beabsichtigte Korrektur verarbeitet worden?
- Wie werden Rückzahlung, Forderungsausgleich und Zeiteinträge bei bereits
  bezahlten Rechnungen behandelt?
- Welche Korrekturbelege aus Fremdsystemen müssen in TaxTronik verknüpft werden?

## Technische Nachweise

Die Storno-Unit-Tests prüfen negative Menge, positiven Preis und die
Normalisierung negativer Altpreise. XRechnungstests prüfen TypeCode 384,
Originalreferenz, positive BT-146-Preise und negative Mengen und Beträge bis
zur CII-Ausgabe aus einer Originalposition. Die gemeinsame KoSIT-Fixture
verwendet denselben Korrekturtyp. Ein Archivtest belegt, dass bereits
ausgestellte Alt-Stornos ohne Neugenerierung ausgeliefert werden. DB-Tests der
Festschreibung decken den eindeutigen Korrekturbeleg und den terminalen Status
ab; die direkte Action-Orchestrierung bleibt als Grenze dokumentiert.

`rechnungsversand-db.test.tsx` führt Versand, Storno, Abbruch und erneuten
Storno mit den echten Actions und Belegen gegen PostgreSQL aus und vergleicht
Anzahl und Text der Mails beider Wege. `zugferd-beleginhalt.test.ts` liest den
Text der PDF eines Korrekturbelegs nach Zahlung aus und vergleicht ihn mit der
XML. `korrekturbeleg-db.test.tsx` prüft Portal-Startseite, Portal-Liste und
Auswertung mit storniertem Original und versendetem Korrekturbeleg.
`umsatz-und-antwortrate-db.test.tsx` prüft den Jahresumsatz mit Entwurf, Storno und
Korrekturbeleg und am Jahreswechsel zwischen Berliner und UTC-Tag. Zuvor zählten
Entwürfe als Umsatz, und die Jahresgrenze hing von der Zeitzone des Servers ab.

`invoice-actions.test.ts` weist den Storno eines Korrekturbelegs in den
Status SENT, OVERDUE und PAID ab und prüft, dass weder Nummer noch Beleg
entstehen. Der Seitentest der Rechnungsdetailseite prüft die Schaltfläche für
Korrekturbelege, deren Entwurf und Originalrechnungen.

Stand E-Rechnung – 16.12.2026: `xrechnung.test.ts` prüft, dass die XML des
Korrekturbelegs ohne Zahlungsbedingung und Verwendungszweck auskommt und die
Bankverbindung behält; der Storno des KoSIT-Beispielsatzes ist am
16.12.2026 lokal ohne Meldung angenommen (`docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md`).
