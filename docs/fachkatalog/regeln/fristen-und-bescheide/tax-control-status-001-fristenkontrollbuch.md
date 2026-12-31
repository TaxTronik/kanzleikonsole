---
id: TAX-CONTROL-STATUS-001
title: Offene und erledigte Fristen beweisorientiert aus dem Quellvorgang ableiten
domain: fristen-und-bescheide
rule_type: office_policy
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Kanzleileitung Fristenkontrolle (Berufsträger)
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Die zentrale Ableitung verlangt Zeit und handelnde Person, lässt zweifelhafte
    Quellstatus, interne Risikotermine ohne Rechtsfrist sowie verspätete
    Einlegungen (nach Berliner Kalendertag) offen und besitzt einen
    tenantweiten append-only Tagesabschluss mit konsistentem DB-Snapshot.
    Strukturierte Belegreferenzen, vollständige Dispositionsgründe,
    Teilverfahrenszweige und ein organisatorisch erzwungenes Vier-Augen-Prinzip
    fehlen.
sources:
  - kind: product_documentation
    citation: Benutzerhandbuch Fristenkontrollbuch
    path: docs/anwenderdoku/kalender-fristen-bescheide.md
    checked_at: '2026-08-23'
    primary: true
  - kind: product_documentation
    citation: Funktionskatalog Fristenkontrollbuch
    path: FEATURES.md
    checked_at: '2026-08-23'
    primary: false
  - kind: official_law
    citation: § 57 Abs. 1 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__57.html
    checked_at: '2026-08-23'
    primary: false
  - kind: case_law
    citation: BFH, Urteil vom 18.06.2015 – IV R 18/13
    url: https://www.bundesfinanzhof.de/de/entscheidung/entscheidungen-online/detail/STRE201550268/
    checked_at: '2026-08-23'
    primary: false
  - kind: official_law
    citation: § 365 Abs. 3 AO
    url: https://www.gesetze-im-internet.de/ao_1977/__365.html
    checked_at: '2026-08-23'
    primary: false
  - kind: official_law
    citation: § 367 Abs. 2 und 2a AO
    url: https://www.gesetze-im-internet.de/ao_1977/__367.html
    checked_at: '2026-08-23'
    primary: false
  - kind: official_law
    citation: § 47 Abs. 1 FGO
    url: https://www.gesetze-im-internet.de/fgo/__47.html
    checked_at: '2026-08-23'
    primary: false
  - kind: official_guidance
    citation: AEAO zu § 367, Teil-Einspruchsentscheidung, Ausgabe 2025
    url: https://ao.bundesfinanzministerium.de/ao/2025/Abgabenordnung/Siebenter-Teil/Zweiter-Abschnitt/Paragraf-367/inhalt.html
    checked_at: '2026-08-23'
    primary: false
  - kind: official_law
    citation: § 108 AO
    url: https://www.gesetze-im-internet.de/ao_1977/__108.html
    checked_at: '2026-10-07'
    primary: false
  - kind: official_law
    citation: § 188 BGB
    url: https://www.gesetze-im-internet.de/bgb/__188.html
    checked_at: '2026-10-07'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/binders/actions.ts
  - apps/web/src/server/binders/bearbeiten.ts
  - apps/web/src/server/reminders/bearbeiten.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/binders/binders-block.tsx
  - packages/db/prisma/schema.prisma
  - apps/web/src/server/fristen/eintrag.ts
  - apps/web/src/server/fristen/kontrollbuch.ts
  - apps/web/src/server/fristen/tagesabschluss.ts
  - apps/web/src/app/staff/(protected)/fristen/actions.ts
  - apps/web/src/app/staff/(protected)/fristen/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/status-select.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-transition.ts
  - apps/worker/src/jobs/reminders-daily.ts
  - packages/db/prisma/migrations/20260823200000_tax_notice_status_terms/migration.sql
  - packages/db/prisma/migrations/20260823201000_tax_professional_control_model/migration.sql
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-row-vm.ts
  - packages/db/prisma/migrations/20261006170000_tax_notice_legal_final_reason_whitespace/migration.sql
  - packages/db/prisma/sql/functions/app.legal_final_reason_sufficient(text).sql
  - apps/web/src/server/fristen/quellen/anforderungen.ts
  - apps/web/src/server/fristen/quellen/bescheid.ts
  - apps/web/src/server/fristen/quellen/einspruchsfristen.ts
  - apps/web/src/server/fristen/quellen/index.ts
  - apps/web/src/server/fristen/quellen/interne-prueftermine.ts
  - apps/web/src/server/fristen/quellen/klagefristen.ts
  - apps/web/src/server/fristen/quellen/steuertermine.ts
  - apps/web/src/server/fristen/quellen/typen.ts
  - apps/web/src/server/fristen/quellen/wiedervorlagen.ts
  - packages/db/prisma/migrations/20261007110000_tax_notice_berlin_filing_day/migration.sql
  - packages/db/prisma/sql/functions/app.tax_notice_require_progress_evidence().sql
  - packages/db/prisma/migrations/20261222110000_fristen_unerledigt_indexes/migration.sql
  - apps/web/src/server/fristen/quellen/ungeklaerte-fristlage.ts
  - packages/db/prisma/migrations/20261222111000_daily_review_unresolved_deadline/migration.sql
  - apps/web/src/server/tax-deadlines/umplanung.ts
  - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
  - apps/web/src/app/staff/(protected)/tax-deadlines/actions.ts
  - apps/web/src/server/requests/ueberfaellig.ts
  - apps/web/src/server/n8n/operations.ts
  - apps/web/src/app/staff/(protected)/reports/data.ts
test_refs:
  - apps/e2e/tests/client-operational-dates.spec.ts
  - apps/web/src/server/actions/__tests__/calendar-date-input.test.ts
  - apps/web/src/server/actions/__tests__/doppelter-aufruf-db.test.ts
  - apps/web/src/app/staff/(protected)/__tests__/form-field-errors.test.tsx
  - apps/e2e/tests/12-accessibility.spec.ts
  - packages/db/src/__tests__/tax-notice-evidence.test.ts
  - packages/db/src/__tests__/tax-notice-partial-relief-migration.test.ts
  - apps/web/src/server/fristen/__tests__/eintrag.test.ts
  - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
  - apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts
  - apps/web/src/server/fristen/__tests__/tagesabschluss.test.ts
  - apps/web/src/app/staff/(protected)/fristen/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts
  - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
  - packages/db/src/__tests__/deadline-daily-review.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row-vm.test.ts
  - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
  - apps/web/src/server/fristen/__tests__/anforderungen-berliner-tag.test.ts
  - apps/web/src/server/fristen/__tests__/anforderungen-berliner-tag-db.test.ts
  - apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions-db.test.ts
  - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/group-page.test.tsx
  - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/erledigen-db.test.ts
  - apps/web/src/server/requests/__tests__/ueberfaellig.test.ts
  - apps/web/src/server/n8n/__tests__/operations-db.test.ts
  - apps/web/src/app/staff/(protected)/reports/__tests__/ueberfaellige-anforderungen-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/bekanntgabewege-db.test.tsx
  - apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts
  - apps/web/src/__tests__/zugriffsfaelle/workflows-fristen-db.test.ts
  - apps/web/src/app/staff/(protected)/fristen/__tests__/tagesabschluss-ueberholt-db.test.ts
  - apps/web/src/server/fristen/__tests__/kontrollbuch-grosser-bestand-db.test.ts
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/kalender-fristen-bescheide.md
related_rules:
  - TAX-NOTICE-APPEAL-001
  - TAX-NOTICE-DATARETRIEVAL-001
  - TAX-DEADLINE-AUTOREQUEST-001
tags:
  - fristenkontrollbuch
  - erledigung
  - status
---

# TAX-CONTROL-STATUS-001 — Offene und erledigte Fristen beweisorientiert aus dem Quellvorgang ableiten

## Kurzfassung

Das Fristenkontrollbuch führt keinen frei editierbaren parallelen
„Erledigt“-Schalter, sondern leitet seine Sicht aus dem jeweiligen Fachvorgang
ab. Ein Statusname allein ist dafür nicht immer ausreichend: Eine relevante
Frist soll erst geschlossen werden, wenn Erledigungsgrund und erforderlicher
Nachweis im Quellvorgang dokumentiert sind.

Zu trennen sind der Kontrollzustand der konkreten Frist, der fachliche
Verfahrensstand und der Nachweis der fristwahrenden oder bewusst unterlassenen
Handlung. Offene überfällige Fristen bleiben ohne untere Datumsgrenze sichtbar.

## Wann gilt die Regel?

Die Regel gilt für Steuertermine, Bescheidprüffälle/Einspruchsfristen,
Klagefristen, Mandantenanforderungen und Wiedervorlagen in der zentralen Kontrollsicht. Sie
beschreibt eine noch ungeprüfte Kanzlei- und Produktregel für das
Fristenkontrollverfahren, nicht die materiell-rechtliche Wirksamkeit eines
Rechtsbehelfs.

Für gesetzliche Rechtsbehelfsfristen gelten erhöhte organisatorische
Anforderungen. Der BFH verlangt auch bei elektronischer Fristenkontrolle eine
abschließende tägliche Erledigungskontrolle.

## Benötigte Angaben

- Quellart, fachlicher Quellstatus und konkrete Fristart
- Rechtsgrundlage und Fälligkeitsdatum
- verantwortliche Person und Vertretung
- Mandantenzuordnung und Zugriffsberechtigung
- standardisierter Erledigungsgrund
- Erledigungszeitpunkt und handelnde Person
- Nachweis der fristwahrenden Handlung, soweit erforderlich
- bei bewusster Nichtvornahme: dokumentierte fachliche Entscheidung
- bei Folgefristen: auslösendes Dokument und geprüfter Bekanntgabetag

## Entscheidungslogik

### Zielzustände der Kontrollsicht

| Kontrollzustand         | Bedeutung                                                                |
| ----------------------- | ------------------------------------------------------------------------ |
| `OPEN`                  | Frist ist noch zu überwachen                                             |
| `CLOSED_FULFILLED`      | erforderliche Handlung wurde vorgenommen und nachgewiesen                |
| `CLOSED_DISPOSITION`    | bewusste Entscheidung, die Handlung nicht vorzunehmen                    |
| `CLOSED_NOT_APPLICABLE` | Frist ist nach dokumentierter Prüfung nicht einschlägig                  |
| `SUPERSEDED`            | Frist wurde nachvollziehbar durch eine verknüpfte Nachfolgefrist ersetzt |

Diese Zielzustände sollen aus dem Fachvorgang abgeleitet werden und sind nicht
als frei editierbarer Parallelstatus gemeint. Sie sind derzeit nicht als
vollständiges Datenmodell implementiert.

### Steuertermine

| Quelllage                                    | Kontrollfolge               |
| -------------------------------------------- | --------------------------- |
| Status ist nicht `DONE`                      | grundsätzlich offen         |
| `DONE` und erforderlicher Nachweis liegt vor | erfüllt                     |
| `SKIPPED` ohne Grund und Freigabe            | Status allein genügt nicht  |
| nach Prüfung nicht einschlägig               | nicht anwendbar             |
| wirksam durch neuen Termin ersetzt           | ersetzt, mit Nachfolgefrist |

`SKIPPED` fasst derzeit unterschiedliche Gründe zusammen. Nicht anwendbar,
abgebrochen und durch einen anderen Termin ersetzt sollten fachlich getrennt
werden.

### Einspruchsfrist und Verfahren

| Quelllage                                                  | Kontrollfolge                                                                    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `NEU` oder `GEPRUEFT` ohne Entscheidung                    | Einspruchsfrist offen                                                            |
| Einspruch ohne Versand- oder Eingangsbeleg                 | offen oder Warnzustand                                                           |
| Einreichung mit Zeit, Weg und Nachweis dokumentiert        | Einspruchsfrist erfüllt; Verfahren bleibt offen                                  |
| bewusste Entscheidung gegen Einspruch                      | nur mit dokumentierter fachlicher Disposition schließen                          |
| vollständige Abhilfe                                       | Verfahren kann fachlich geschlossen werden                                       |
| Teilabhilfebescheid                                        | Einspruchsverfahren bleibt grundsätzlich anhängig; keine automatische Klagefrist |
| Einspruchs- oder Teil-Einspruchsentscheidung               | gesonderte Klagefrist aus deren Bekanntgabe erzeugen                             |
| keine berechenbare Rechtsfrist, aber interner Risikotermin | als offenen internen Prüftermin führen; ausdrücklich keine Rechtsbehelfsfrist    |
| weder Rechtsfrist noch interner Risikotermin               | ohne Datum als offene ungeklärte Fristlage führen; kein Datum schätzen           |

Ein Änderungs- oder Teilabhilfebescheid wird nach § 365 Abs. 3 AO grundsätzlich
Gegenstand des laufenden Einspruchsverfahrens. Er ist nicht mit einer
Teil-Einspruchsentscheidung nach § 367 Abs. 2a AO gleichzusetzen.

### Klagefrist

| Quelllage                                                                   | Kontrollfolge                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------- |
| geprüfter Bekanntgabetag einer Einspruchs- oder Teil-Einspruchsentscheidung | Klagefrist separat öffnen                               |
| `TEILABHILFE` ohne Entscheidung über den Einspruch                          | keine automatische Klagefrist                           |
| Klage nur vorbereitet                                                       | Klagefrist bleibt offen                                 |
| Klage mit Zeit, Weg und Nachweis erhoben                                    | erfüllt                                                 |
| bewusste Entscheidung gegen Klage                                           | nur mit dokumentierter fachlicher Disposition schließen |

### Mandantenanforderungen und Wiedervorlagen

| Quelle        | Offen                              | Geschlossen                             |
| ------------- | ---------------------------------- | --------------------------------------- |
| Anforderung   | `OPEN`, `IN_PROGRESS`, `RESPONDED` | `CLOSED` oder `CANCELLED` mit Grund     |
| Wiedervorlage | kein dokumentierter Abschluss      | Datum, Person und Ergebnis dokumentiert |

`RESPONDED` schließt eine Anforderung nicht, solange die Kanzleiprüfung
aussteht.

## Ausnahmen und Grenzfälle

- Frist und fachliches Verfahren dürfen nicht in einem einzigen Booleschen
  Wert zusammenfallen.
- Ein Versandstatus ohne Übermittlungsnachweis ist keine sichere
  Fristerledigung.
- Eine Teil-Einspruchsentscheidung kann nur für den entschiedenen Teil eine
  Klagefrist auslösen.
- Vertretungs- und Zuständigkeitswechsel, neue Bekanntgabetage und
  Wiedereinsetzung benötigen eigene fachliche Ereignisse.
- Zugriffsfilter dürfen eine Frist nicht für die zuständige Kontrollperson
  unsichtbar machen.
- Eine Änderung des Terminplans darf eine offene Frist verschieben, aber nicht
  aus der Kontrolle nehmen. Ausgenommen ist die ausdrückliche Abwahl der
  Terminart (`TAX-DEADLINE-AUTOREQUEST-001`).

### Terminologie

Bei Verwaltungsakten ist regelmäßig von **Bestandskraft** beziehungsweise
Unanfechtbarkeit zu sprechen. **Rechtskraft** ist primär die Terminologie für
gerichtliche Entscheidungen. TaxTronik verwendet für Verwaltungsakte
`BESTANDSKRAEFTIG`. Der Status wird nicht allein aus Zeitablauf gesetzt, sondern
verlangt einen Ereignistag, eine nachvollziehbare Begründung von mindestens
zehn Zeichen und speichert die handelnde Person. Die Server-Action lässt den
Übergang nur für Admin oder Partner zu.

Die weiteren Gates hängen vom Ausgangsstatus ab: Aus `GEPRUEFT` muss die
Einspruchsfrist den Status `CALCULATED` haben, ohne offenen manuellen
Prüfbedarf vorliegen und am dokumentierten Ereignistag abgelaufen sein; ein
bereits dokumentierter Einspruch sperrt den Abschluss. Der Fristtag selbst ist
gesperrt; der Übergang ist technisch frühestens am Berliner Folgetag möglich. Aus
`ZURUECKGEWIESEN` gilt dasselbe für die dokumentierte Klagefrist. Für die
zugelassenen Übergänge aus `ABGEHOLFEN` und `KLAGE` bestehen diese besonderen
Einspruchs-/Klagefrist-Gates derzeit nicht.

### Tägliche Abschlusskontrolle als Kanzleiregel

Admin oder Partner können einmal pro Tenant und Kalendertag einen tenantweiten
Snapshot aller heute fälligen und bereits überfälligen offenen Fristen
dokumentieren. Sind offene Fristen vorhanden, ist eine Eskalationsnotiz Pflicht.
Der Snapshot enthält aus Datenschutzgründen nur Quelle, eine der technischen
Kontrollarten `CALCULATED_CONTROL_PROPOSAL`,
`REVIEW_PENDING_CONTROL_PROPOSAL`, `INTERNAL_RISK`, `UNRESOLVED_DEADLINE` oder
`OPERATIONAL_DUE_DATE`, Fälligkeit und pseudonyme UUID-Referenzen auf Vorgang,
Mandant und Verantwortlichen; Namen und
fachliche Klartexttitel sind sowohl im Anwendungscode als auch durch eine
Datenbank-Positivliste ausgeschlossen. Er ist im App-Datenbankzugriff
append-only und erzeugt zusätzlich das auditierte Ereignis
`fristen.daily_review.complete`.

Bescheide mit ungeklärter Fristlage gehören ohne Fälligkeit zu jedem
Abschluss. Sie zählen als offen, nicht als überfällig oder heute fällig, und
machen die Eskalationsnotiz ebenfalls zur Pflicht. Nur diese Kontrollart darf
im Snapshot (seit Version 2) ein leeres Datum tragen.

Alle Quellabfragen und der Insert laufen unter `REPEATABLE READ`. `snapshot_at`
wird von der Datenbank auf den Transaktionsbeginn gesetzt und bezeichnet den
konsistenten Lesestand; `reviewed_at` ist der spätere Insert-/Abschlusszeitpunkt.
Der fachliche Berlin-Kalendertag wird einmal aus der Datenbankuhr bestimmt und
durch alle Reads gereicht. Wechselt der Tag vor dem Insert, verwirft der
Datenbank-Trigger den Abschluss statt einen gemischten Stichtag zu speichern.

Ungeprüfter Entwurf (29. Dezember 2026): Der Abschluss gilt nur dann als bereits dokumentiert, wenn
für den Tag ein Abschluss besteht. Haben andere Vorgänge ihn dreimal überholt, meldet die Anwendung
das und verlangt einen neuen Versuch (`AUDIT-HASH-CHAIN-001`). Abschluss und CSV-Export lesen jedes
Fenster in Blöcken aus demselben Datenstand; eine Obergrenze für offene Fristen gibt es nicht.

Diese Funktion dokumentiert die Kontrollsicht zu diesem Datenstand. Sie
erzwingt weder einen bestimmten Arbeitsschluss-Zeitpunkt noch eine zweite
prüfende Person, versendet keine Eskalation und prüft keinen Beleg der
fristwahrenden Handlung. Unveränderbare Protokollierung und Vier-Augen-Prinzip
sind strengere, fachlich noch ungeprüfte Kanzlei- und Produktvorgaben; sie
folgen nicht unmittelbar als konkrete Technikanforderung aus der
BFH-Entscheidung.

## Beispiele

### Frist erfüllt, Verfahren offen

Der Einspruch wurde fristgerecht übermittelt und ein Eingangsbeleg hinterlegt.
Die Einspruchsfrist ist erfüllt. Das Einspruchsverfahren bleibt gleichwohl
anhängig.

### Teilabhilfe

Das Finanzamt erlässt einen Änderungsbescheid, der nur teilweise abhilft. Der
Bescheid wird Gegenstand des laufenden Einspruchsverfahrens. Allein aus
`TEILABHILFE` entsteht keine Klagefrist. Bekanntgabetag und dokumentierende
Person werden als eigener, paariger Ereignisnachweis gespeichert; der Tag darf
nicht vor der Einspruchseinlegung liegen. Spätere Abhilfe,
Einspruchsentscheidung, Klageeinreichung und Bestandskraft dürfen nicht vor
diesem Tag liegen; der Nachweis bleibt bei Folgestatus erhalten.

### Bewusster Verzicht

Ein Berufsträger entscheidet begründet, keinen Einspruch einzulegen.
`GEPRUEFT` allein genügt nicht; die Kontrollfrist wird erst durch eine
dokumentierte Disposition geschlossen.

## Umsetzung in TaxTronik

Beim Anlegen eines Pendelordners prüft die Webanwendung den optionalen
Rückgabetag, bevor er zur Fristenüberwachung gespeichert wird. Die frühere
Musterprüfung ließ den 31. April als 1. Mai erscheinen. Ein Action-Test
unterscheidet solche Eingaben von einem gültigen Schalttag.

Das geöffnete Pendelordnerformular bietet Rückgabetage ab dem aktuellen
Berliner Kalendertag an. Das Feld darf leer bleiben. Die Untergrenze gilt für
die Eingabe im Browser. Die Server-Action akzeptiert gültige historische Tage.
Lehnt sie eine Angabe ab, steht die Meldung am betroffenen Feld.
Ein Statuswechsel hält Ausgabe, Rückgabe oder Abschluss mit Zeit fest. Derselbe
Wechsel ein zweites Mal, etwa durch einen Doppelklick, ändert weder die Zeit noch
das Protokoll.
Die Mandantenakte kennzeichnet einen Ordner als überfällig, wenn er beim
Mandanten liegt (`WITH_CLIENT`) und sein erwarteter Rückgabetag vor dem
heutigen Berliner Kalendertag liegt.

Die Kontrollübersicht verwendet auf schmalen Bildschirmen kleinere Seitenabstände
und eine umbrechende Kopfzeile. Breite Fristentabellen sind innerhalb einer
benannten, per Tastatur erreichbaren Region horizontal scrollbar. Die
Kontrollzustände, Quellen, Filter und Aktionen bleiben unverändert. Der
Accessibility-Test prüft bei 320 CSS-Pixeln, dass der Hauptinhalt keinen
horizontalen Seitenüberlauf erzeugt.

`eintrag.ts` und `kontrollbuch.ts` leiten den Kontrollzustand aus dem
Quellvorgang ab; es gibt keinen frei editierbaren Erledigt-Schalter im
Kontrollbuch. Offene Einträge werden ohne untere Datumsgrenze geladen und nach
Dringlichkeit sortiert. Die Seite blättert offene Einträge (200 je Seite,
dringlichste zuerst) und mit „Mit Erledigten“ getrennt davon die erledigten
Einträge des Rückschau-Fensters (200 je Seite, jüngste Fälligkeit zuerst);
Gesamt- und Überfälligenzahlen stammen aus Zählabfragen mit denselben Filtern.
Einlegungen, deren Fristwahrung erst die Ableitung entscheidet (verspätete und
laut Vorabfrage fristgerechte), werden vollständig geladen und eingeordnet.
Alle Seiten zusammen ergeben dieselben Einträge in derselben Reihenfolge wie
die vollständige Sicht von CSV-Auszug und Tagesabschluss. Die aktuellen
Wahrheitstabellen lauten insbesondere:

- Steuertermine schließen nur mit `DONE`, Abschlusszeit und handelnder Person;
  `SKIPPED` bleibt offen.
- Die Einspruchsfrist schließt nur mit dokumentierter Einlegung oder mit
  `BESTANDSKRAEFTIG` samt Ereignistag, Person und Begründung; aus `GEPRUEFT`
  greifen zusätzlich Berechnungs-, Prüf-, Ablauf- und Kein-Einspruch-Gate.
  Liegt die dokumentierte Einlegung nach dem Fristende, bleibt die Frist mit
  einem Wiedereinsetzungs-/Dispositionshinweis `OPEN`; der tatsächliche Vorgang
  wird nicht fälschlich als fristgerecht verworfen oder geschlossen.
- Einlegungstag ist der Berliner Kalendertag (MEZ bzw. MESZ) des gespeicherten
  Zeitpunkts: Die Frist endet mit Ablauf ihres letzten Tages (§ 108 Abs. 1 AO
  i. V. m. § 188 BGB; Produktentscheidung vom 2026-10-07). Eine um 00:30 Uhr
  Berliner Zeit am Folgetag dokumentierte Einlegung ist verspätet, auch wenn ihr
  UTC-Zeitpunkt noch auf den Fristtag fällt. Die Maske speichert einen gewählten
  Tag als UTC-Mitternacht, also denselben Berliner Tag; abweichen können nur
  Altbestände mit einer Uhrzeit ab 23:00 Uhr UTC (Winterzeit) bzw. 22:00 Uhr UTC
  (Sommerzeit). Dieselbe Ableitung nutzen `filingWithinDeadline`, die
  Vorabfragen der Bescheidquellen (unabhängig von der Zeitzone der DB-Sitzung),
  die Bescheid-Statusübergänge sowie in der Datenbank der
  Statusübergangs-Trigger und die Constraints zu Bestandskraft und
  Ereignisreihenfolge.
- Ist die Rechtsfrist wegen ungeklärter Bekanntgabe-/Nachweislage leer, wird ein
  vorhandener `internalRiskDeadline` als eigener, fail-closed offener
  **interner Prüftermin** geführt. Anzeige, CSV und Tagesabschluss bezeichnen
  ihn ausdrücklich nicht als Rechtsbehelfsfrist. Eine später berechnete echte
  Einspruchsfrist verdrängt diesen Prüffall. Ein eigener strukturierter
  Abschlussgrund „nicht anwendbar“ ist hierfür noch nicht implementiert; bis
  dahin bleibt der Prüffall fail-closed offen.
- Fehlt auch ein interner Risikotermin (Ausgangstag nur behauptet, Bekanntgabe
  sonst ungeklärt, Altbestand ohne Berechnung), führt die Kontrollsicht den
  Bescheid ohne Datum als **Fristlage ungeklärt**. Seite, CSV und
  Tagesabschluss zeigen ihn unabhängig vom gewählten Zeitraum. Er bleibt offen,
  bis eine Einspruchsfrist oder ein interner Prüftermin gespeichert ist oder
  eine vollständige Bestandskraft-Disposition vorliegt. Eine Einlegung allein
  schließt ihn nicht, weil ohne Fristende ihre Rechtzeitigkeit nicht prüfbar
  ist. Frist und Prüftermin lassen sich in der Anwendung nicht nachtragen
  (siehe Grenzen). Diese Behandlung ist seit Dezember 2026 ein ungeprüfter
  Entwurf.
- Eine Klagefrist entsteht nur bei `TEILEINSPRUCHSENTSCHEIDUNG` oder
  `ZURUECKGEWIESEN`; `TEILABHILFE` allein erzeugt keine. Sie schließt nur mit
  dokumentierter Klageeinreichung oder Bestandskraft-Disposition. Aus
  `ZURUECKGEWIESEN` ist dafür der vollständige Ablauf der dokumentierten
  Klagefrist Pflicht; der Fristtag selbst genügt nicht. Eine nach Fristende
  dokumentierte Klage bleibt analog als offener Prüffall sichtbar. Wechselt ein
  Vorgang nach einer Teil-Einspruchsentscheidung auf `ABGEHOLFEN`, bleibt eine
  bereits persistierte Klagefrist fail-closed in der Kontrollsicht, bis
  Einreichung oder eine vollständige Abschlussdisposition nachgewiesen ist.
- `TEILABHILFE` verlangt den Bekanntgabetag des Teilabhilfebescheids und die
  dokumentierende Person als paarigen Nachweis. Die Datenbank prüft, dass das
  Ereignis nicht vor der Einspruchseinlegung und kein Folgeereignis davor
  liegt; ein Folgestatus behält den Nachweis. Altbestände ohne diese eindeutig bezeichneten Tatsachen werden
  nicht geschätzt. Sie behalten den historischen Status; beim nächsten
  Fortschritt muss ein Mitarbeiter den Bekanntgabetag ausdrücklich aus der
  Akte bestätigen und wird als dokumentierende Person gespeichert.
- Anforderungen schließen nur mit `CLOSED`, Abschlusszeit und Person;
  `RESPONDED` und `CANCELLED` bleiben offen.
- Wiedervorlagen schließen nur mit gespeichertem Abschlusszeitpunkt und
  handelnder Person.

Die Kontrollsicht gibt `OPEN`, `CLOSED_FULFILLED` oder
`CLOSED_DISPOSITION` aus. `tagesabschluss.ts` erzeugt den beschriebenen
tenantweiten Tages-Snapshot; stabiler `REPEATABLE READ`-Lesestand,
DB-Stichtag, pseudonymisierte Eintragsstruktur einschließlich der stabilen
Kontrollart, Zugriff, Eindeutigkeit je Tag und Auditierung werden server- beziehungsweise
datenbankseitig durchgesetzt.

Der tägliche Reminder-Worker erinnert an Einspruchs- und Klagefristen 14, 7
und 1 Tag vor Fristende und holt eine ausgefallene Stufe beim nächsten Lauf
einmal nach (`TAX-NOTICE-APPEAL-001`), an Bescheide mit ungeklärter Fristlage an
jedem Tag bis zur Klärung. Für die Klagefrist gilt das bei `TEILEINSPRUCHSENTSCHEIDUNG`,
`ZURUECKGEWIESEN` und `ABGEHOLFEN` ohne dokumentierte Klage. Empfänger und
erneute Prüfung vor dem Versand sind dieselben wie bei der Einspruchsfrist
(`TAX-NOTICE-APPEAL-001`). Die Erinnerung ist eine interne Produktentscheidung
und ein ungeprüfter Entwurf; sie trifft keine Aussage über den Lauf der Frist.

Der tägliche Reminder-Worker revalidiert bei Wiedervorlagen unmittelbar im
Notification-Insert-Tx den weiterhin offenen Quellvorgang, die unveränderte
Fälligkeit und die aktuelle Zuweisung. Für Pendelordner werden Status
`WITH_CLIENT`, Rückgabedatum, Mandat und Ersteller erneut gelesen.
Mandantenbezogene Empfänger müssen aktiv und nach der aktuellen
`OPEN`-/`RESTRICTED`-/Vertraulich-Policy berechtigt sein; bei internen
Wiedervorlagen wird zumindest die aktive Tenant-Zugehörigkeit geprüft.

Die Fälligkeit einer Anforderung ist ein Zeitpunkt mit Uhrzeit. Sie zählt zu
dem Berliner Kalendertag, in den dieser Zeitpunkt fällt: heute fällig ist sie
vom Tagesbeginn in Berlin bis zum Tagesbeginn des Folgetags, überfällig davor.
Fenster, Zähler, Einordnung, CSV-Auszug und Tagesabschluss-Snapshot verwenden
diesen Tag, ebenso die Abfrage überfälliger Anforderungen für n8n und die
Seite **Auswertungen**. Bis zum Code-Sweep vom 01.12.2026 verglich die Quelle den Zeitpunkt
mit der UTC-Mitternacht des Tages; eine am Abend fällige Anforderung fehlte
dadurch im Abschluss ihres Fälligkeitstags. Bereits geschriebene Abschlüsse
werden nicht nachträglich geändert. Die übrigen Quellen speichern Kalenderdaten
und sind unverändert.

Seite, Überfälligenzahl und Zahl für den Tagesabschluss stammen je Quelle aus
einer einzigen Zählung nach Fälligkeit. Offen ist dabei jede Zeile, der
Abschlusszeit oder Person fehlt. Zeilen mit beiden Angaben, aber noch offenem
Status, bleiben ebenfalls offen; eine Vorabfrage stellt fest, ob es sie gibt.
Teilindizes über die unerledigten Zeilen halten die Kosten vom Umfang der
erledigten Historie unabhängig.

Die Gruppenansicht eines Steuertermins nennt die Fälligkeit je Mandant, weil
Dauerfrist und Beratung sie verschieben. Weichen die Termine voneinander ab,
steht im Kopf der Zeitraum statt eines einzelnen Datums.

Ändert der Tageslauf oder eine Umplanung einen Steuertermin, während eine Person
ihn als erledigt markiert, wartet das Erledigen auf die laufende Änderung und
schließt danach den aktuellen Stand. Bis zum 22. Dezember 2026 blieb der Termin
in diesem Fall offen, obwohl die Aktion Erfolg meldete.

Enthält eine Auswahl mehrerer Termine einen, den die Person nicht (mehr) findet, wird die
ganze Auswahl abgelehnt und nichts geändert, beim Erledigen wie beim Stoppen der
automatischen Anforderung. Der Termin kann inzwischen entfallen sein oder zu einem
gesperrten Mandanten gehören. Bis zum 28. Dezember 2026 übersprang die Aktion einen
entfallenen Termin und meldete Erfolg (ungeprüfter Entwurf). Die Meldung lautet in beiden
Fällen gleich, auch bei einem einzelnen Termin: Ob er erledigt oder die Anforderung gestoppt
ist, erfährt nur, wer den Mandanten bearbeiten darf (ungeprüfter Entwurf, 29. Dezember 2026).

Wiedervorlagen und überfällige Pendelordner mit Mandantenbezug gehen an aktive,
für den Mandanten berechtigte ADMIN- und PARTNER-Konten, wenn kein Zugewiesener
oder Ersteller mehr berechtigt ist. Interne Wiedervorlagen ohne Mandant bleiben
davon ausgenommen (`ACCESS-NOTIFICATION-RECIPIENT-001`). Ein Fehler in einem
Kanzlei-Tenant hält den Erinnerungslauf der übrigen nicht auf; der Lauf gilt
danach als fehlgeschlagen.

## Bekannte Abweichungen und Grenzen

- Die Zielzustände `CLOSED_NOT_APPLICABLE` und `SUPERSEDED` sowie strukturierte
  Gründe für Nichtvornahme, Nichtanwendbarkeit, Ersatz und Stornierung sind
  nicht implementiert. Deshalb bleiben `SKIPPED` und `CANCELLED` bewusst offen,
  selbst wenn außerhalb des Kontrollmodells ein Freitextgrund existiert.
- Eine ungeklärte Fristlage lässt sich nicht durch nachgetragene Nachweise
  klären: Eine Aktion zum Ändern oder Neubewerten der Bekanntgabe fehlt
  (`TAX-NOTICE-APPEAL-001`), und Bestandskraft ist aus `GEPRUEFT` nur mit
  berechneter Frist möglich. In der Anwendung endet der Fall deshalb nur über
  ein dokumentiertes Einspruchsverfahren mit anschließender Bestandskraft.
  Ohne Einspruch bleiben Kontrollbucheintrag, Eskalationsnotiz im
  Tagesabschluss und tägliche Erinnerung bestehen. Das Erfassungsformular
  weist vor dem Speichern darauf hin.
- Zeit und Person sind ein stärkerer Quellnachweis als ein Status allein, aber
  noch keine Referenz auf Versandprotokoll, Eingangsbeleg oder anderes
  unveränderbares Beweisdokument.
- Die Rollenbeschränkung auf Admin oder Partner ist keine technische Prüfung
  einer Berufsträgerqualifikation. Insbesondere Admin kann organisatorisch
  anders besetzt sein; ein Vier-Augen-Schritt und ein unveränderbar
  verknüpfter Entscheidungsnachweis fehlen.
- Das Bescheidmodell ist linear. Bei einer Teil-Einspruchsentscheidung kann die
  Klagefrist für den entschiedenen Teil parallel zum fortdauernden Einspruch
  über den Rest laufen; Gegenstände, Umfänge und parallele Kontrollzweige sind
  nicht strukturiert abgebildet.
- Der Tagesabschluss ist ein einmaliger Snapshot. Er aktualisiert keine
  Quellvorgänge, beweist nicht die fristwahrende Handlung, führt keinen
  automatischen Abschluss zum Arbeitstagende aus und erzwingt weder
  Vertretungsprüfung noch Vier-Augen-Kontrolle oder Zustellbestätigung einer
  Eskalation.
- Verspätete Einlegungen bleiben zwar abgeleitet offen und tragen einen
  Wiedereinsetzungs-/Dispositionshinweis; ein eigener strukturierter
  Wiedereinsetzungsworkflow mit Entscheidung, Nachweis und Abschlussstatus ist
  noch nicht implementiert.
- Der append-only Snapshot vermeidet Namen und Fachtitel. Pseudonyme UUIDs und
  die freie Eskalationsnotiz bleiben dennoch datenschutzrelevante Daten; eine
  kanzleispezifisch freizugebende Aufbewahrungsfrist und die Vorgabe, keine
  unnötigen Personendaten in die Notiz zu schreiben, bleiben erforderlich.
- Der CSV-Export bleibt ein auditierter Kontrollauszug und ist weder täglicher
  Abschluss noch Erledigungsnachweis.

Der Implementierungsstatus ist deshalb **teilweise**.

## Fachliche Prüffragen

- Welche Fristarten verlangen zwingend einen Versand- oder Eingangsbeleg?
- Welche Dispositionen sollen ein Vier-Augen-Prinzip erhalten?
- Wie werden Teilgegenstände und parallele Einspruchs-/Klagezweige technisch
  getrennt?
- Welche strukturierten Gründe schließen `SKIPPED`, `CANCELLED`, nicht
  anwendbare oder ersetzte Fristen?
- Wie wird die tägliche Abschlusskontrolle vollständig und vertretungssicher
  organisiert?
- Kann jede geschlossene Frist aus Quellstatus, Grund und Nachweis
  reproduziert werden?

## Technische Nachweise

`bekanntgabewege-db.test.tsx` legt einen Bescheid mit nur behauptetem
Aufgabetag über das Formular an und findet ihn ohne Datum in Seite, CSV,
Vorschau und Snapshot; erst die vollständige Disposition beendet ihn.
`deadline-daily-review.test.ts` prüft Zählung, Notizpflicht und das nur dort
zulässige leere Datum in der Datenbank. `reminders-daily-app-role-db.test.ts`
prüft die Erinnerungen an Klagefrist und ungeklärte Fristlage als
Anwendungsrolle.

Der Chromium-Test in `client-operational-dates.spec.ts` öffnet das
Pendelordnerformular in einem US-Browser am 20. November 2026 um 00:30 Uhr
Berliner Zeit. Der 19. November wird beim Absenden abgewiesen, der 20. und
das leere Feld werden übergeben. Ein separater Anzeigetest prüft an diesem
Berliner Tag ausgegebene Ordner mit Rückgabe am 19., 20. und 21. November
oder ohne Datum sowie einen vorbereiteten und einen zurückerhaltenen Ordner
mit früherem Rückgabetag. Allein der ausgegebene Ordner vom 19. erhält die
Überfällig-Markierung. `doppelter-aufruf-db.test.ts` ruft jeden Statuswechsel eines
Pendelordners zweimal nacheinander und gleichzeitig auf.

Die referenzierten Tests prüfen die Quell-Wahrheitstabellen mit Zeit und Person,
den Berliner Kalendertag der Einlegung (Sommer und Winter, 22:30/23:30 Uhr und
00:00 Uhr UTC, beide Umstellungstage, Fristtag fristgerecht und Folgetag
verspätet) in `filingWithinDeadline`, in den Vorabfragen gegen PostgreSQL in fünf
Sitzungszeitzonen sowie in Trigger und Constraints (`DB_TESTS=1`),
Zeitfenster ohne untere Grenze, Zugriffsfilterung, getrennte Einspruchs- und
Klagefristen, `TEILABHILFE` mit eigenem paarigem Ereignisnachweis und ohne
Klagefrist, den Erhalt dieses Nachweises im Folgestatus, die fortbestehende
Kontrolle einer Klagefrist nach
`TEILEINSPRUCHSENTSCHEIDUNG -> ABGEHOLFEN`, interne Risikotermine ohne
Rechtsfristbehauptung sowie Sortierung. Der Worker-Test prüft den
Insert-Tx-Recheck offener Wiedervorlagen und Pendelordner, aktuelle
Zuweisungen, aktive interne Empfänger und den Mandantenzugriff. Die
Tagesabschluss-Tests prüfen tenantweite Vollständigkeit, Eskalationsnotiz,
Rollen-Gate, Eindeutigkeit, Auditierung, DB-gebundene Snapshot-/Abschlusszeit
und das Verbot von Klartextfeldern. Nicht belegt sind verknüpfte
Erledigungsdokumente, eine qualifikationsgebundene Berufsträgerfreigabe,
parallele Teilverfahren, automatischer Arbeitsschluss und Vier-Augen-Freigabe.

`anforderungen-berliner-tag.test.ts` prüft Fälligkeiten um die Berliner
Tagesgrenze im Winter und im Sommer für Abschluss, Vorschau, Seitenzähler und
Fenster sowie den Tag der Zeitumstellung. Die PostgreSQL-Regression
`anforderungen-berliner-tag-db.test.ts` prüft dieselben Grenzen unter vier
Sitzungszeitzonen. Den Rückfall der Wiedervorlagen und die Fehlerisolierung je
Tenant belegen `reminders-daily.test.ts` und `reminders-daily-db.test.ts`.

`kontrollbuch-zaehlung-db.test.ts` vergleicht gegen PostgreSQL Liste und Zählung
für alle Kombinationen aus Status, Abschlusszeit und Person und prüft, dass jede
Quelle genau einmal zählt und dabei den Teilindex liest. `actions-db.test.ts`
belegt, dass beim Umschalten des Terminplans keine offene Frist verschwindet.
`group-page.test.tsx` prüft die Fälligkeit je Mandant, `erledigen-db.test.ts` das
Erledigen während einer gleichzeitigen Änderung und die Ablehnung einer Auswahl mit
gesperrtem oder entfallenem Termin. `workflows-fristen-db.test.ts` prüft den Wortlaut
bei einzelnen Terminen. `ueberfaellig.test.ts`,
`operations-db.test.ts` und `ueberfaellige-anforderungen-db.test.ts` prüfen den
Berliner Kalendertag für n8n und Auswertung um 23:30 Uhr UTC und an den
Umstellungstagen.
