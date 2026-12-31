---
id: RISK-AI-SUGGESTION-001
title: Automatische Risiko- und Normmarkierungen nur als Vorschläge behandeln
domain: subsumtion-und-tcms
rule_type: office_policy
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Subsumtion und Steuerrecht
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Deterministische und optionale LLM-Markierungen werden mit Herkunft und
    Engine-Metadaten gespeichert und können getrennt kuratiert werden. Nur der
    initiale Analysepfad referenziert einen vollständigen Rohoutput; der
    Worker archiviert den LLM-Enrichment-Rohoutput nicht. Eine vollständige
    fachliche Prüfung wird ebenfalls nicht erzwungen.
sources:
  - kind: internal_policy
    citation: Dokumentierte Produktgrenzen, externe KI ist Hilfsmittel und keine Entscheidungsinstanz
    path: docs/assurance/known-limits.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Anwenderdokumentation Subsumtion, TCMS und Quantenlos, zweistufige Analyse
    path: docs/anwenderdoku/subsumtion-tcms-quantenlos.md
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/server/risk/run-analysis.ts
  - apps/web/src/server/risk/persistence.ts
  - apps/web/src/server/risk/markings.ts
  - apps/worker/src/jobs/risk-analyse-llm.ts
  - apps/web/src/server/risk/reanalyze.ts
  - apps/web/src/server/risk/reformat.ts
  - apps/web/src/server/risk/extract-text.ts
  - packages/lesedienst/src/dienst/auftraege/docx.ts
  - packages/risk-layer/src/marking-data.ts
  - packages/db/src/risk-analysis.ts
  - apps/web/src/server/jobs/risk-analyse-queue.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-form.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_ui.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/use-format-autosave.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/use-subsumtion-llm.ts
  - apps/web/src/server/documents/delivery-readiness.ts
  - apps/web/src/server/audit/labels.ts
test_refs:
  - apps/web/src/server/risk/__tests__/llm.test.ts
  - apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts
  - apps/web/src/server/jobs/__tests__/risk-analyse-queue.test.ts
  - apps/web/src/server/risk/__tests__/norms-core.test.ts
  - apps/web/src/server/risk/__tests__/reanalyze.test.ts
  - apps/web/src/server/risk/__tests__/engine-nutzer.test.ts
  - apps/web/src/server/risk/__tests__/reformat-db.test.ts
  - apps/web/src/server/risk/__tests__/extract-text.test.ts
  - apps/web/src/server/risk/__tests__/extract-text-limits.test.ts
  - packages/lesedienst/src/__tests__/dateien.test.ts
  - packages/risk-layer/src/__tests__/marking-data.test.ts
  - packages/db/src/__tests__/risk-archive-consistency.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/import-client-doc.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/llm-status.test.tsx
  - apps/web/src/server/documents/__tests__/delivery-readiness.test.ts
  - apps/web/src/server/risk/__tests__/markierung-verantwortlich-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/bewertungsentwurf.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/eingabegrenzen.test.tsx
feature_refs:
  - docs/anwenderdoku/subsumtion-tcms-quantenlos.md
  - docs/assurance/known-limits.md
related_rules:
  - RISK-CATALOG-FOUR-EYES-001
  - RISK-EXTERNAL-ANONYMIZATION-001
  - RISK-ARCHIVE-SNAPSHOT-001
tags:
  - subsumtion
  - ki
  - llm
  - vorschlag
  - normen
---

# RISK-AI-SUGGESTION-001 — Automatische Risiko- und Normmarkierungen nur als Vorschläge behandeln

## Kurzfassung

Deterministische Treffer, Embedding-Treffer und LLM-Markierungen sind Hinweise
für die fachliche Bearbeitung. Sie sind weder eine Subsumtion noch eine
Freigabe und dürfen nicht allein wegen ihrer technischen Herkunft als richtig
gelten. TaxTronik speichert die Herkunft; beim initialen Analysepfad wird auch
ein Engine-Rohoutput referenziert. Die spätere Worker-Anreicherung archiviert
ihren LLM-Rohoutput dagegen nicht. Materielle Richtigkeit oder Vollständigkeit
des extern gepflegten Risiko- und Normkatalogs werden nicht validiert.

## Wann gilt die Regel?

Die Regel gilt für jeden Lauf des Risk-Layers und für jede daraus gespeicherte
Markierung oder Normreferenz. Sie gilt auch dann, wenn ein deterministisches
Muster statt eines Sprachmodells getroffen hat. Manuell vom Berater ergänzte
oder verworfene Normen und Markierungen bleiben eigene fachliche Handlungen;
ihre Speicherung macht sie ebenfalls nicht automatisch richtig.

## Benötigte Angaben

- vollständiger und aktueller Sachverhalt; bei Übernahme aus einem
  Mandanten-Dokument dessen neueste, vom Virenscan freigegebene Fassung
- Version des Risiko-/Normkatalogs und der Engine
- Herkunft jeder Markierung
- Normanker und gegebenenfalls Normketten
- dokumentierte fachliche Prüfung, Begründung und Verantwortlicher
- Kenntnis fehlgeschlagener oder ausgebliebener LLM-Anreicherung

## Entscheidungslogik

| Wenn                                                        | Dann                                                                                                                       | Begründung                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Text aus einem Mandanten-Dokument übernommen werden soll    | nur aus der neuesten Fassung mit abgeschlossenem, sauberem Virenscan; sonst Meldung bzw. auditierte Abweisung ohne Parsing | keine ungeprüften oder abgewiesenen Inhalte als Sachverhalt              |
| ein Sachverhalt analysiert wird                             | zunächst deterministischen Engine-Lauf ausführen und Ergebnis mit Herkunft speichern                                       | schnelle maschinelle Vorstrukturierung                                   |
| optionale LLM-Schicht verfügbar ist                         | nur zusätzliche, noch nicht vorhandene Markierungen anhängen                                                               | vorhandene Markierungen sollen nicht unbemerkt dupliziert werden         |
| LLM-Modell, Binary oder Modul fehlt                         | Anreicherung abbrechen oder überspringen und Fehler sichtbar lassen                                                        | fehlende Analyse darf nicht als leerer fachlicher Befund erscheinen      |
| Engine-Hash vom lokal berechneten Sachverhalt-Hash abweicht | Abweichung protokollieren; lokalen Hash als maßgeblichen Auditanker verwenden                                              | Engine-Ausgabe wird nicht blind vertraut                                 |
| Engine eine Markierung oder Norm vorschlägt                 | Herkunft sichtbar halten und durch einen Berufsträger prüfen                                                               | maschineller Treffer ist keine fachliche Entscheidung                    |
| Berater eine Norm ergänzt, verwirft oder entfernt           | getrennte Kuratierung mit unverändert erhaltener Provenienz anwenden                                                       | menschliche Bearbeitung muss vom Engine-Vorschlag unterscheidbar bleiben |

## Ausnahmen und Grenzfälle

Ein fehlender Treffer bedeutet nicht, dass kein steuerliches oder rechtliches
Risiko besteht. Ein Treffer mit passendem Wortlaut belegt weder die
Anwendbarkeit einer Norm noch deren aktuelle Fassung. Deduplizierung in der
LLM-Schicht verwendet Start, Ende, Herkunft und Begriff; inhaltlich ähnliche
oder widersprüchliche Vorschläge können daher nebeneinander bestehen.

Beim initialen `saveAnalysis`-Pfad wird der vollständige rohe Engine-Output im
Object Store referenziert und die Markierungen werden in der Datenbank
gespeichert. Der reguläre Worker-Enrichment-Pfad speichert dagegen nur neue
Markierungen, `llmEnrichedAt` und begrenzte Audit-Metadaten; Rohoutput und
Katalogversion dieses LLM-Laufs werden nicht archiviert. Anwendungstests
verwenden außerdem keine fachlich kuratierte Benchmark und decken keine
systematische False-positive-/False-negative-Quote ab.

## Beispiele

### Normalfall

Die Engine markiert eine mögliche Schätzungsbefugnis und nennt einen
Normanker. Der Berufsträger prüft Sachverhalt, Tatbestandsvoraussetzungen,
Fassung und Gegenargumente und dokumentiert erst danach die eigene Bewertung.

### Grenzfall

Die LLM-Schicht ist nicht verfügbar. Der deterministische Lauf enthält keine
Markierung. TaxTronik darf dies weder als „kein Risiko“ noch als fachlich
abgeschlossene Prüfung darstellen; der Sachverhalt bleibt manuell zu prüfen.

## Umsetzung in TaxTronik

`run-analysis.ts` ruft den Risk-Layer mit oder ohne LLM auf.
`persistence.ts` berechnet den Sachverhalt-Hash selbst, speichert Analyse,
Markierungen, Katalog- und Engine-Version und verankert den Lauf im Audit. Der
Worker `risk-analyse-llm.ts` ergänzt nach Modul- und Verfügbarkeitsprüfung neue
LLM-/Embedding-Markierungen und protokolliert nur einen erfolgreichen
Enrichment-Lauf, ohne dessen vollständigen Rohoutput zu speichern.

Die Oberfläche fragt den Stand der Anreicherung regelmäßig ab
(`use-subsumtion-llm.ts`). Bricht eine Abfrage ab, gilt der Lauf weder als
beendet noch als gescheitert.

Erstanalyse, erneute Analyse und LLM-Anreicherung nennen der Engine die
auslösende Person, damit deren persönliche Kuratierung des Katalogs in allen
Läufen gleich wirkt. Alle drei Wege speichern Markierungen über dieselbe
Feldabbildung (`marking-data.ts`).

Der Warteschlangenauftrag der LLM-Anreicherung enthält nur Tenant, Analyse-ID,
den SHA-256-Hash des Sachverhalts und die ID der auslösenden Person, keinen
Sachverhaltstext. Der Worker lädt
den Text unter dem Analyse-Lock aus der Datenbank und verwendet ihn nur, solange
der Stand nicht archiviert ist und sein Hash dem Auftrag entspricht. Diese
Prüfung erfolgt vor dem Modellwarmlauf und erneut unmittelbar danach vor dem
Engine-Aufruf; ein inzwischen archivierter, redigierter oder geänderter
Sachverhalt wird nicht an die Engine gesendet. Aufträge der Vorversion mit
vollem Text liefern nur noch den Hash, die Engine erhält stets den
Datenbanktext; ein Auftrag ohne Hash und Text scheitert ohne Wiederholung.
Worker und Reanalyse prüfen nach dem externen Engine-Aufruf in der
Schreibtransaktion unter dem gemeinsamen Analyse-Lock erneut, dass der Stand
noch nicht archiviert und der Sachverhalt unverändert ist. Ein bereits
archivierter oder zwischenzeitlich redigierter Sachverhalt nimmt keine
verspäteten Markierungen auf; der Worker verwirft solche Ergebnisse ohne
Erfolgs-Audit. Langes Engine-I/O findet außerhalb der Datenbanktransaktion
statt.

Bewerten zwei Personen dieselbe Markierung, bleiben Eingaben in verschiedenen
Feldern beide erhalten: Geschrieben werden nur die Felder, die sich gegenüber dem
geladenen Stand geändert haben. Haben beide dasselbe Feld geändert, wird das zweite
Speichern mit dem Feldnamen abgewiesen.

Reine Formatänderungen am Sachverhalt werden gespeichert und auditiert, wenn sich
das formatierte Dokument inhaltlich vom gespeicherten unterscheidet. Das bloße
Öffnen einer Subsumtion ändert nichts. Hat inzwischen eine andere Person die
Formatierung geändert, bleibt deren Stand; das eigene Speichern wird mit dem
Hinweis abgewiesen, die Seite neu zu laden.

Die Übernahme eines Sachverhalts aus einem vorhandenen Mandanten-Dokument
liest nur die neueste, nicht gelöschte Fassung, deren Virenscan sauber
abgeschlossen ist (`documentVersionReadiness`, gleiche Bedingung wie
`isDocumentVersionReady` für Download und Vorschau). Die Bytes werden mit
gespeicherter Objektversion, Größe und SHA-256 gelesen (R-05). Läuft der Scan
noch, erhält der Berater nur eine Meldung; weder Bytes noch Audit entstehen.
Eine nicht freigegebene Fassung (infiziert, Scannerfehler oder anderer Status)
wird ohne Lesen und Parsen abgewiesen und als
`document.text_extract_denied` mit Grund und Scanstatus auditiert; ein
erfolgreicher Abruf bleibt `document.text_extract`. PDF und DOCX öffnet nur der
Lesedienst (`packages/lesedienst`); ist er ausgefallen oder die Datei nicht lesbar,
übernimmt TaxTronik nichts und nennt den Grund. Der übernommene Text ist
nur ein Editor-Vorschlag; analysiert wird der vom Berater bearbeitete Text.

## Bekannte Abweichungen und Grenzen

Die Umsetzung ist teilweise. Provenienz, getrennte LLM-Phase, Hashanker und
manuelle Normkuratierung sind vorhanden. Es fehlt ein fachlich freigegebenes
Evaluationsset für Engine und Katalog, eine im Anwendungscode erzwungene
vollständige Berufsträgerprüfung aller Vorschläge und ein Nachweis, dass
exportierte oder archivierte Bewertungen ausschließlich nach einer solchen
Prüfung verwendet werden. Zusätzlich fehlt für die Worker-Anreicherung ein
archivierter Rohoutput samt dort verwendeter Katalogversion. Die Aussage
„Vorschlag“ begrenzt die Verwendung, behebt aber keine fehlerhaften Inhalte.

## Fachliche Prüffragen

- Welche Mindestprüfung und welcher dokumentierte Status sind vor Export oder
  Mandantenkommunikation erforderlich?
- Wie werden Katalog- und Modellversionen fachlich evaluiert und freigegeben?
- Welche Testfälle messen Auslassungen, Fehlalarme und veraltete Normanker?
- Wie wird ein fehlgeschlagener LLM-Lauf für spätere Prüfer eindeutig sichtbar?

## Technische Nachweise

Die referenzierten Tests belegen LLM-Statusabbildung, den Modul-Gate des
Workers, einen Warteschlangenauftrag ohne Sachverhaltstext, die Zurückweisung
archivierter, redigierter oder nicht mehr zum Auftragshash passender
Sachverhalte vor dem Engine-Lauf und nach dem Modellwarmlauf, das Verwerfen
später veralteter Ergebnisse sowie reine Operationen zur Normkuratierung. Die
Tests der Textübernahme belegen Lesen nur der freigegebenen Fassung, die
Meldung bei laufendem Scan und die auditierte Abweisung ohne Lesen und Parsen.
`engine-nutzer.test.ts` und die Worker-Tests belegen die übermittelte Person,
`reformat-db.test.ts` die gespeicherte Formatänderung und die Abweisung auf
veraltetem Stand, `extract-text.test.ts` die
unveränderte Übernahme maskierter und ungültiger Zeichenreferenzen sowie die
Umlaute einer Textdatei in Windows-1252. Die
PostgreSQL-Nachweise der Archivregel prüfen die zugrunde liegenden Locks.
Sie belegen ausdrücklich
weder die fachliche Qualität der Engine noch die Vollständigkeit der Treffer,
den vollständigen Persistenzpfad, die Rohoutput-Archivierung des Enrichments
oder eine tatsächliche Berufsträgerfreigabe.
