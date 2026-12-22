---
id: BWA-PROJECTION-001
title: BWA-Hochrechnungen nur als bandbreitenbehaftete Szenarien ausweisen
domain: bwa-und-planung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger BWA und betriebswirtschaftliche Beratung
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Die lineare Run-rate verwendet die jüngste unterjährige Periode mit Beginn
    und Ende im aktuellen Berliner Kalenderjahr. Die Regression verwendet ausschließlich
    vollständige Jahresperioden vor dem Zieljahr; Ziel- und Zukunftsjahre
    werden durch Code und Regressionstest ausgeschlossen.
sources:
  - kind: product_documentation
    citation: Anwenderdokumentation BWA und Planung, Abschnitt Hochrechnung und Grenzen
    path: docs/anwenderdoku/bwa-planung.md
    checked_at: '2026-11-20'
    primary: true
code_refs:
  - apps/web/src/lib/bwa-plan.ts
  - apps/web/src/server/bwa/period.ts
  - apps/web/src/server/bwa/plans.ts
  - apps/web/src/components/bwa/plan-wizard.tsx
  - apps/web/src/components/bwa/plan-summary.tsx
  - apps/web/src/components/bwa/projection-snapshot.ts
  - apps/web/src/components/bwa/bwa-dashboard.tsx
  - apps/web/src/components/bwa/plan-comparison.tsx
  - apps/web/src/components/bwa/plan-vs-projection.tsx
  - apps/web/src/components/bwa/plan-editor.tsx
  - apps/web/src/components/bwa/plan-view.tsx
  - apps/web/src/app/portal/(protected)/bwa/page.tsx
  - apps/web/src/app/portal/(protected)/bwa/plan/new/page.tsx
  - apps/web/src/app/portal/(protected)/bwa/plan/[id]/page.tsx
  - apps/web/src/app/portal/(protected)/bwa/plan/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/bwa/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/new/page.tsx
  - apps/web/src/server/bwa/projection.ts
  - apps/web/src/server/bwa/plan-basis.ts
test_refs:
  - apps/web/src/components/bwa/__tests__/plan-totals.test.tsx
  - apps/web/src/server/bwa/__tests__/plans.test.ts
  - apps/web/src/app/portal/(protected)/bwa/plan/__tests__/actions.test.ts
  - apps/web/src/app/portal/(protected)/bwa/plan/__tests__/page.test.tsx
  - apps/web/src/components/bwa/__tests__/dashboard-projection.test.tsx
  - apps/web/src/components/bwa/__tests__/plan-page-basis.test.tsx
  - apps/web/src/components/bwa/__tests__/projection-snapshot.test.ts
  - apps/e2e/tests/21-bwa-basis-state.spec.ts
  - apps/e2e/tests/ui/betragsfelder.spec.ts
  - apps/web/src/server/bwa/__tests__/projection.test.ts
  - apps/web/src/server/bwa/__tests__/period.test.ts
  - apps/web/src/components/bwa/__tests__/plan-vs-projection.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx
  - apps/web/src/server/bwa/__tests__/kpis.test.ts
  - apps/web/src/server/bwa/__tests__/plan-basis.test.ts
  - apps/web/src/app/staff/(protected)/__tests__/veraltete-formulare-db.test.tsx
feature_refs:
  - docs/anwenderdoku/bwa-planung.md
related_rules:
  - BWA-IMPORT-MAPPING-001
  - BWA-TAX-ESTIMATE-001
tags:
  - bwa
  - hochrechnung
  - szenario
  - regression
  - bandbreite
---

# BWA-PROJECTION-001 — BWA-Hochrechnungen nur als bandbreitenbehaftete Szenarien ausweisen

## Kurzfassung

TaxTronik stellt zwei bewusst einfache Szenarien bereit: eine lineare
Jahres-Run-rate aus der jüngsten unterjährigen Periode und eine lineare
Regression aus mindestens zwei vollständigen Vorjahren. Beide zeigen einen
Schätzwert und eine heuristische Spanne. Die Werte sind keine Garantie für
Ergebnis, Steuer, Liquidität oder Saisonalität.

## Wann gilt die Regel?

Die lineare Hochrechnung gilt nur für die jüngste Periode mit weniger als
zwölf abgedeckten Monaten, deren erster und letzter Tag im Zieljahr liegen.
Das Dashboard verwendet das aktuelle Kalenderjahr in Europe/Berlin. Die Trendregression soll nur bei
mindestens zwei als `YEAR` erfassten Perioden gelten, die rechnerisch zwölf
Monate umfassen und vor dem Zieljahr liegen. Der aktuelle Code erzwingt die
zeitliche Lage vor dem Zieljahr ausdrücklich. Eingaben müssen zuvor nach
`BWA-IMPORT-MAPPING-001` fachlich geprüft worden sein.

Die Regel beschreibt ein Produkt-Rechenmodell. Sie ist keine fachliche
Prognosemethodik für saisonale Betriebe, Strukturbrüche, Gründungen,
Sanierungen, M&A, außergewöhnliche Geschäftsvorfälle oder
Liquiditätsplanung.

## Benötigte Angaben

- fachlich geprüfte BWA-Perioden und Positionen
- Beginn und Ende jeder Periode
- Zieljahr
- für die Run-rate eine aktuelle unterjährige Periode
- für die Regression mindestens zwei vollständige Vorjahre
- Kenntnis wesentlicher Saison-, Struktur- und Einmaleffekte

## Entscheidungslogik

| Wenn                                                            | Dann                                                                             | Begründung                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| im Zieljahr eine unterjährige Periode vorliegt                  | jüngsten Stand mit `12 / abgedeckte Monate` linear hochrechnen                   | dies ist die ausdrücklich implementierte Run-rate                 |
| die Datenabdeckung zunimmt                                      | heuristische Spanne nach der hinterlegten Formel verengen                        | die Restjahresunsicherheit soll sichtbar bleiben                  |
| mindestens zwei volle Jahresperioden vor dem Zieljahr vorliegen | je Kennzahl eine lineare Regression auf das Zieljahr rechnen                     | separates Trendszenario aus historischen Jahreswerten             |
| Regressionsresiduen klein sind                                  | mindestens fünf Prozent des Schätzwerts als Spanne ansetzen                      | die Anzeige soll nicht künstlich punktgenau werden                |
| ein Ergebnis vor Steuern verfügbar ist                          | dieses statt eines DATEV-Ergebnisses nach Steuern projizieren                    | Ertragsteuern sollen nicht doppelt abgezogen werden               |
| ein positives Vorsteuerergebnis projiziert wird                 | grobe Steuerbandbreite mit 30 Prozent Mitte und 25 bis 35 Prozent Rändern zeigen | reine Produktpauschale, keine Steuerberechnung                    |
| mehrere Zeiträume gespeichert sind                              | als aktuell gilt das jüngste Ende, bei gleichem Ende der längere Zeitraum        | kumulierte Stände eines Jahres haben denselben Beginn             |
| ein gleich langer Zeitraum genau ein Jahr früher endet          | mit ihm vergleichen, sonst keinen Vorjahresvergleich zeigen                      | verschieden lange Zeiträume sind nicht vergleichbar               |
| ein Zeitraum umfasst nicht zwölf Monate                         | nicht als Planbasis anbieten und serverseitig ablehnen                           | ein Teilergebnis ist kein Jahreswert; es wird nicht hochgerechnet |
| Planungen mehrerer Jahre vorliegen                              | im Vergleich mit der Hochrechnung die Planung für deren Jahr vorauswählen        | Abweichungen verschiedener Jahre sagen nichts aus                 |
| Datenbasis oder Kennzahl fehlt                                  | für diese Strategie oder Achse `null` liefern                                    | fehlende Werte werden nicht erfunden                              |

## Ausnahmen und Grenzfälle

Der Name `linearSeasonalProjection` ändert nichts daran, dass keine echte
Saisongewichtung stattfindet. Monate werden nur gezählt; Monatsverteilungen
früherer Jahre werden nicht verwendet. Die Regressionsspanne ist kein
statistisches Konfidenzintervall, sondern das Maximum aus 1,5-facher
Residuenstandardabweichung und fünf Prozent des Schätzwerts.

Die pauschale Steuerachse ist Teil der Szenarioanzeige und nicht identisch mit
der detaillierteren, ebenfalls nur teilweisen Steuerschätzung nach
`BWA-TAX-ESTIMATE-001`. Verlustnutzung, Vorauszahlungen, Steuersubjekt,
Rechtsform, kommunaler Hebesatz und persönliche Verhältnisse fehlen in dieser
Projektionspauschale vollständig.

## Beispiele

### Normalfall

Nach sechs Monaten beträgt das geprüfte Ergebnis vor Steuern 200.000 Euro.
Die lineare Mitte beträgt 400.000 Euro. TaxTronik zeigt zusätzlich die nach
Datenabdeckung berechnete Bandbreite und eine grobe Steuerbandbreite. Der
Berater ergänzt bekannte Saison- und Einmaleffekte außerhalb des Modells.

### Grenzfall

Zwei volle Vorjahre enthalten einen einmaligen Veräußerungsgewinn. Die
Regression kann technisch einen Trendwert liefern, erkennt den Einmaleffekt
aber nicht. Der Wert darf nicht ungeprüft als Erwartung oder Planvorgabe
verwendet werden.

## Umsetzung in TaxTronik

Hochrechnung, historische Übersicht und Planvergleich besitzen jeweils einen
benannten Tabellenbereich. Auf schmalen Bildschirmen lässt sich die Tabelle
auch mit der Tastatur horizontal bis zu den absoluten und prozentualen
Abweichungen des Plans verschieben.
Die Positionsnamen im Planvergleich bleiben beim Scrollen sichtbar.
Im Planeditor passen sich die Eingaben für Betrag und Notiz an die verfügbare
Breite an. Der Browsertest prüft bei 320 Pixeln, dass die letzte
Abweichungsspalte und die zugehörige Zeilenbeschriftung gemeinsam sichtbar sind.
Planbeträge und die prozentuale Anpassung werden in deutscher Schreibweise
eingegeben; „1.500“ ist 1.500 Euro. Ein leerer Planbetrag zählt 0, ein
unlesbarer verhindert das Speichern und wird mit dem Namen der Achse gemeldet.

Im Portal darf ein Mandant nur eigene Planungen anlegen, ändern und löschen.
Voraussetzung sind die Funktionen BWA-Ansicht und BWA-Planung; beide prüft
jede Aktion. Planungen, die die Kanzlei angelegt hat, zeigt das Portal ohne
Eingabefelder, und `updateBwaPlanTx` und `deleteBwaPlanTx` lehnen Änderungen
durch Mandanten ab. Bei abgeschalteter BWA-Planung ist auch die eigene Planung
nur lesbar. Die Kanzlei kann weiterhin beide Arten bearbeiten.

Kanzlei und Mandant können dieselbe Planung öffnen. Das Speichern ersetzt alle
Beträge und verlangt deshalb den Stand, den der Editor geladen oder zuletzt selbst
gespeichert hat; sonst lehnt `updateBwaPlanTx` mit der Bitte um Neuladen ab.

Früher genügte für die lineare Hochrechnung der Beginn im Zieljahr. Dadurch
konnte ein Import von November bis Februar die Zahlen des Folgejahrs in die
angezeigte Jahreserwartung einrechnen. Das Dashboard wechselte außerdem sein
Zieljahr erst um UTC-Mitternacht. Jetzt bestimmen beide Grenzen der
gespeicherten Kalenderperiode ihre Eignung und die Berliner Uhr das Zieljahr.
Bei einer neuen Planung schlagen Kanzlei und Portal das Folgejahr des Berliner
Kalendertags vor. Das Planjahr und der vorgeschlagene Name sind editierbar.

`period.ts` legt Reihenfolge und Vergleich der Zeiträume für alle Ansichten
fest. Früher sortierten Seiten und Übersicht nach dem Beginn. Kumulierte Stände
wie Januar–Juni und Januar–September beginnen am selben Tag; welcher als aktuell
galt, hing deshalb von der Datenbank ab. Übersicht, Hochrechnung und Startwerte
des Planvergleichs verwenden jetzt dieselbe Periode. Die Jahresübersicht führt
nur Zeiträume mit zwölf Monaten; andere Zeiträume, die kein Kalenderquartal und
kein Monat sind, stehen unter „Weitere Zeiträume“.

Der Planassistent bietet in Kanzlei und Portal nur volle Jahre als Basis an, auch
abweichende Wirtschaftsjahre mit zwölf Monaten. Er nennt die nicht angebotenen
Teilperioden und den Grund. `assertBwaBasePeriodForClientTx` lehnt eine
Teilperiode auch ab, wenn sie am Formular vorbei übergeben wird. Früher wurden
die Werte eines Quartals unverändert als Jahresplan vorbelegt.

Die Gegenüberstellung von Plan und Hochrechnung wählt zuerst die finale Planung
für das Hochrechnungsjahr, dann einen Entwurf für dieses Jahr und erst danach
eine Planung eines anderen Jahres. Weicht das Planjahr ab, steht der Hinweis auf
beide Jahre über der Tabelle, auch nach eigener Auswahl. Früher war die jüngste
finale Planung vorausgewählt, häufig die des Folgejahres.

`linearSeasonalProjection` wählt die jüngste unterjährige Periode des
Zieljahrs, zählt UTC-Kalendermonate und rechnet jede vorhandene Kennzahl linear
hoch. `trendRegressionProjection` verwendet vollständige Jahresperioden und
berechnet je Achse Steigung, Achsenabschnitt und Residuenstreuung. Beide Pfade
nutzen das Ergebnis vor Ertragsteuern und geben `estimate`, `low` und `high`
aus. Die Regression filtert vor der Mindestmengenprüfung auf
`Periodenjahr < Zieljahr`.

Für DATEV ist die Umsatzachse an 1020 und die Vorsteuerergebnisachse an 1345
gebunden. Gesamtleistung 1051 und Betriebsergebnis 1300 ersetzen diese Werte
nicht. Fehlt 1345, bleiben Ergebnis, Steuerpauschale und abgeleitetes Ergebnis
nach Steuern in beiden Strategien `null`. Die betriebliche Kostenachse nutzt
die vollständig bekannte Kostenbasis nach `BWA-IMPORT-MAPPING-001`.

Automatische Planvorbelegungen verlangen zusätzlich vollständig vorhandene
und auf die bestehenden Planachsen abbildbare Werte sowie eine centgenaue
Abstimmung zum Ergebnis vor Steuern. Fehlende oder nicht abbildbare Werte
werden nicht in Nullbeträge umgewandelt. Ein ungeklärter Unterschied zwischen
Umsatz, Kosten und Ergebnis wird nicht als sonstiger Ertrag dargestellt.
Manuelle Planung bleibt möglich; bereits gespeicherte Pläne werden nicht
nachträglich umgerechnet.

Dashboard und Planvergleich bewahren unbekannte Umsatz-, Kosten- und Ergebnisachsen als `null`. Die ausgewiesenen Hochrechnungssummen werden direkt weitergegeben; fehlende Einzelachsen erzeugen weder null Euro noch ein rekonstruiertes Vor- oder Nachsteuerergebnis. Sonstige Erträge beruhen nur auf bekannten quellspezifischen Positionen. Die Umsatzzeile vergleicht Plan-Umsatzerlöse ohne sonstige Erträge mit der BWA-Umsatzachse; die Ergebnisrechnung berücksichtigt die echten Ertragsachsen weiterhin. Renderer- und Browserregressionen prüfen fehlende Werte, echte Nullbeträge, DATEV/Addison sowie manuelle Planung.

## Bekannte Abweichungen und Grenzen

Die zeitliche Vorjahresauswahl ist umgesetzt. Unverändert bestehen keine echte
Saisonalität, keine Kausal- oder Treibermodelle, keine
Strukturbrucherkennung, keine Wahrscheinlichkeitskalibrierung, keine
Liquiditätsrechnung und keine belastbare Steuerprognose. Der vorhandene Test
belegt neben der linearen Vorsteuerbasis und dem Schutz vor doppeltem
Steuerabzug auch, dass Ziel- und Zukunftsjahre aus der Regression ausgeschlossen
werden.

## Fachliche Prüffragen

- Welche Betriebe dürfen ohne manuelle Saisonkorrektur linear hochgerechnet
  werden?
- Welche Mindestdatenqualität und welche Strukturbruchkontrollen sind nötig?
- Ist die heuristische Spanne für die freigegebenen Anwendungsfälle
  ausreichend konservativ?
- Soll die grobe Steuerpauschale aus der Projektion entfernt oder ausdrücklich
  von einer fachlich geprüften Steuerrechnung ersetzt werden?

## Technische Nachweise

`plans.test.ts` prüft Ändern und Löschen für beide Akteure und beide Herkünfte.
Die Portaltests unter `bwa/plan/__tests__` rufen die Aktionen mit
abgeschalteter Funktion, erreichtem Schreiblimit und einer Kanzleiplanung auf
und prüfen die schreibgeschützte Detailseite.

Der gemeinsame Planrechner hält Umsatzerlöse, Gesamterträge und Ergebnis
getrennt. Der Test `plan-totals.test.tsx` prüft diese Beträge beim Anlegen,
Bearbeiten, Vergleichen und in der Gegenüberstellung mit der Hochrechnung.
Die Planrechnung übernimmt die Speicherskala der einzelnen Positionen
(`BwaPlanLine.amount`, DECIMAL(14,2)). Bei positiven und negativen
Halbcentbeträgen rundet sie vom Nullpunkt weg. Alle Summen entstehen aus
ganzzahligen Cent. Vier Aufwendungen von 0,01, 0,18, 0,29 und 0,02 Euro
ergeben genau 0,50 Euro, die ganzzahlige Anzeige zeigt 1 Euro. Für die
gespiegelten Beträge zeigt sie −1 Euro. Eine Änderung der Additionsreihenfolge
hat damit keinen Einfluss auf die Rundung der Anzeige.

`period.test.ts` prüft Reihenfolge, Vorjahresvergleich, volle Jahre und die
Grundlage der Hochrechnung. `import-db.test.tsx` speichert kumulierte Stände in
PostgreSQL und öffnet Kanzlei- und Portalseiten: aktueller Stand, Jahresübersicht,
angebotene Planbasen und die Ablehnung einer Teilperiode.
`plan-vs-projection.test.tsx` prüft die Vorauswahl und den Hinweis auf
verschiedene Jahre.

`dashboard-projection.test.tsx` führt ADDISON-CSV durch den echten Parser
bis zur gerenderten gemeinsamen Kanzlei- und Portalansicht. Die Tests
belegen die Auswahl der passenden Halbjahresperiode bei einem überlappenden
jahresübergreifenden Import, die fehlende Run-rate ohne geeignete
Periode und den Wechsel der Jahresüberschrift genau um Berliner Mitternacht.
`plan-page-basis.test.tsx` öffnet beide Planungsseiten vor und ab Berliner
Mitternacht zum 1. Januar 2027. Planjahr und Name wechseln von 2027 auf 2028.

Der referenzierte Test belegt für synthetische DATEV-Werte, dass die
Vorsteuerposition projiziert, die Steuerpauschale nur einmal abgezogen und die
Trendbasis strikt auf Jahre vor dem Zieljahr begrenzt wird. Er bestätigt weder
Prognosegüte, Saisonalität, tatsächliche Steuerbelastung noch
Liquiditätswirkung eines realen Mandats.

Die KPI-Regression prüft außerdem getrennte DATEV-Umsatz-/Kostenachsen sowie
fehlende Vorsteuerpositionen in linearer und Trendprojektion. Die Planbasisfälle
prüfen vollständige Einzelachsen, nicht darstellbare Posten, fehlende Werte,
vorhandene Nullbeträge und die Cent-Abstimmung. Eine zulässige Vorbelegung
ersetzt weiterhin keine manuelle Plausibilitätskontrolle.
