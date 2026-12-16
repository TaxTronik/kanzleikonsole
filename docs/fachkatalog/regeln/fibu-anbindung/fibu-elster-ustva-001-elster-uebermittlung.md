---
id: FIBU-ELSTER-USTVA-001
title: Übermittlung der Voranmeldung aus fibu über die kanzleikonsole mit eigenem Übermittlungsprotokoll, ohne Steuernummer in fibu
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Umsatzsteuer
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (ADR 0016, Entscheidung 5) – fibu hält keine Steuernummer. Für
    jeden ELSTER-Vorgang zu einem Voranmeldungs-Snapshot in fibu hält die
    kanzleikonsole die Momentaufnahme in ihrem eigenen Übermittlungsprotokoll:
    Steuerverbindung, Steuernummer im 13-stelligen ELSTER-Format, Testmerker
    (genau bei TEST), Betriebsart, Vorgangs-ID von fibu (eindeutig je Tenant),
    Abgabe und Snapshot in fibu, Zeitraum, SHA-256 der Angaben, anfordernde
    Person und Zeitpunkt aus der Uhr der Datenbank. Die Datenbank prüft, dass
    die Steuerverbindung aktiv ist und genau diese Steuernummer trägt, und
    weist Ändern und Löschen für jede Rolle ab. Ergebnis (mit Transferkennung
    genau bei erfolgreicher Übermittlung) und Rückmeldung an fibu sind nur
    anfügbare Ereignisse, je höchstens einmal. Jedes Anlegen und jedes
    Ereignis schreibt einen Prüfeintrag in derselben Transaktion; Steuernummer
    und Testmerker stehen nie im Prüfeintrag. Die Echtübermittlung bleibt
    gesperrt. Übermittlung über die eric-bridge (packages/elster), erneute
    Anmeldung FIBU_ELSTER_SUBMIT und Oberfläche folgen mit F6.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidung 5 (ELSTER)
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: ELSTER-Anbindung über ERiC – Architektur, Lizenzpflichten, Umgangsregeln (Abschnitte 1 bis 4)
    path: docs/development/eric-integration.md
    checked_at: '2026-12-16'
    primary: false
  - kind: official_law
    citation: § 18 Abs. 1 Satz 1 und 2 UStG (Voranmeldung nach amtlich vorgeschriebenem Datensatz durch Datenfernübertragung, Härtefall auf Papier), übernommen aus dem Quellstand 76ca3380 (dort am 2026-12-16 gelesen)
    url: https://www.gesetze-im-internet.de/ustg_1980/__18.html
    checked_at: '2026-12-16'
    primary: false
  - kind: official_law
    citation: § 48 Abs. 1 UStDV (Antrag auf Dauerfristverlängerung und Anmeldung der Sondervorauszahlung elektronisch nach amtlich vorgeschriebenem Datensatz), übernommen aus dem Quellstand 76ca3380 (dort am 2026-12-16 gelesen)
    url: https://www.gesetze-im-internet.de/ustdv_1980/__48.html
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - packages/db/prisma/migrations/20261216190200_elster_uebermittlung/migration.sql
  - packages/db/prisma/sql/functions/app.guard_elster_uebermittlung().sql
  - packages/db/prisma/sql/functions/app.guard_elster_uebermittlung_ereignis().sql
  - packages/db/prisma/sql/policies/elster_uebermittlung.elster_uebermittlung_access.sql
  - packages/db/prisma/sql/policies/elster_uebermittlung_ereignis.elster_uebermittlung_ereignis_access.sql
  - packages/db/src/elster-uebermittlung.ts
  - packages/db/src/restore-security.ts
test_refs:
  - packages/db/src/__tests__/elster-uebermittlung.test.ts
  - packages/db/src/__tests__/rls-cross-tenant.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
  - docs/development/eric-integration.md
related_rules:
  - ELSTER-PRIVACY-NOTICE-001
  - FIBU-AKTEUR-001
tags:
  - elster
  - umsatzsteuer
  - voranmeldung
  - uebermittlungsprotokoll
  - fibu
---

# FIBU-ELSTER-USTVA-001 — Übermittlung der Voranmeldung aus fibu über die kanzleikonsole mit eigenem Übermittlungsprotokoll, ohne Steuernummer in fibu

## Kurzfassung

Die Voranmeldung entsteht als Snapshot im Dienst fibu; übermittelt wird sie über die ELSTER-Anbindung
der kanzleikonsole. fibu kennt dafür weder Steuernummer noch Testmerker. Die kanzleikonsole hält je
Vorgang eine unveränderliche Momentaufnahme mit Steuerverbindung, Steuernummer und Vorgangs-ID von
fibu und protokolliert Ergebnis und Rückmeldung an fibu nur anfügend. Eine echte Übermittlung an das
Finanzamt ist in diesem Stand ausgeschlossen.

Diese Regel stand bis zur Ausgliederung im Katalog des Moduls (`feat/fibu-modul`, `76ca3380`) und
kommt mit der Anbindung (F5) in den Katalog der kanzleikonsole, weil ELSTER-Anbindung und
Steuerverbindungen hier bleiben. Der Vertrag von fibu verweist mit der erneuten Anmeldung
`FIBU_ELSTER_SUBMIT` auf diese ID.

## Wann gilt die Regel?

Für ELSTER-Vorgänge zu Snapshots der Voranmeldung und der Sondervorauszahlung in fibu (Regel
`FIBU-USTVA-001` im Katalog von fibu). Nicht für die Kontoabfrage (`elster_kontoabfrage`) und
nicht für andere Datenarten.

## Benötigte Angaben

- aktive Steuerverbindung des Mandanten mit Steuernummer im 13-stelligen ELSTER-Format
- Vorgangs-ID, Abgabe und Snapshot aus fibu, Anmeldungsart und Zeitraum
- Betriebsart (lokale Prüfung oder Testversand) und bei TEST der Testmerker
- SHA-256 der übermittelten Angaben
- anfordernde Person mit Zugriff auf den Mandanten

## Entscheidungslogik

| Wenn                                                 | Dann                                                              | Begründung                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| fibu eröffnet einen Vorgang                          | Die kanzleikonsole schickt nur die Betriebsart                    | Keine Steuernummer im Dienst (ADR 0016)           |
| Steuerverbindung inaktiv oder Steuernummer weicht ab | Kein Protokolleintrag                                             | Momentaufnahme muss zur aktiven Verbindung passen |
| Betriebsart TEST                                     | Testmerker Pflicht; bei VALIDATE kein Testmerker                  | Testbetrieb ohne steuerliche Folge                |
| Betriebsart PRODUCTION                               | Abgewiesen (CHECK)                                                | Fachliche Freigabe der Echtübermittlung fehlt     |
| Ergebnis liegt vor                                   | Genau ein Ergebnisereignis; Transferkennung genau bei TRANSMITTED | Nachweis der Übermittlung                         |
| Ergebnis ist an fibu gemeldet                        | Genau ein Ereignis `FIBU_GEMELDET`, erst nach dem Ergebnis        | Abgleich zwischen Konsole und Dienst              |
| Ändern oder Löschen eines Protokolleintrags          | Für jede Rolle abgewiesen                                         | Unveränderliches Protokoll                        |

## Ausnahmen und Grenzfälle

- Wird ein Vorgang in fibu eröffnet, aber die Übermittlung in der kanzleikonsole abgebrochen,
  bleibt er in fibu offen; eine Frist oder ein Abschluss im Dienst folgt mit F3b.
- Die Anonymisierung eines Mandanten berührt die Momentaufnahme der Steuernummer nicht
  (Aufbewahrung des Übermittlungsnachweises); ob das so bleiben soll, ist fachlich zu prüfen.

## Beispiele

### Normalfall

Für den Snapshot März 2026 eröffnet fibu einen Vorgang zur lokalen Prüfung. Die kanzleikonsole legt
die Momentaufnahme mit aktiver Steuerverbindung an, prüft über die Bridge und protokolliert das
Ergebnis VALIDATED; danach meldet sie es an fibu und hält das als zweites Ereignis fest.

### Grenzfall

Zwischen Eröffnen und Protokollieren wird die Steuerverbindung deaktiviert. Die Datenbank weist den
Protokolleintrag ab; es gibt keinen Aufruf der Bridge.

## Umsetzung in TaxTronik

Tabellen `elster_uebermittlung` und `elster_uebermittlung_ereignis` (Migration
`20261216190200_elster_uebermittlung`) mit RLS je Tenant und Mandantenzugriff, Helfer
`legeElsterUebermittlungAn`, `protokolliereElsterErgebnis`, `protokolliereFibuRueckmeldung` und
`ladeElsterUebermittlung` in `@taxtronik/db/elster-uebermittlung`. Der Aufrufer reicht den
Prüfeintrag als Funktion herein; Zeile und Prüfeintrag entstehen in derselben Transaktion.

## Bekannte Abweichungen und Grenzen

- Übermittlung über die eric-bridge, erneute Anmeldung, Kenntnisnahme des Datenschutzhinweises
  (`ELSTER-PRIVACY-NOTICE-001`) und Oberfläche sind in diesem Stand nicht angebunden (F6).
- „Transferkennung genau bei TRANSMITTED“ beruht auf der Annahme, dass ELSTER bei erfolgreicher
  Übermittlung immer ein Transferticket liefert.
- Der Vertrag von fibu kennt nur VALIDATE und TEST; PRODUCTION steht wie in fibu im Wertebereich
  und ist per CHECK gesperrt.

## Fachliche Prüffragen

- Welche Bedingungen müssen vor einer Echtübermittlung erfüllt sein?
- Welche Nachweise der Übermittlung (Transferticket, Protokoll) sind GoBD-gerecht abzulegen, und
  wie lange bleibt die Momentaufnahme der Steuernummer nach einer Anonymisierung erhalten?

## Technische Nachweise

`elster-uebermittlung.test.ts` prüft gegen PostgreSQL Momentaufnahme, Prüfung der
Steuerverbindung, Testmerker je Betriebsart, Sperre von PRODUCTION, nur anfügbare Ereignisse je
höchstens einmal, Unveränderlichkeit und Prüfeinträge über den echten Audit-Weg.
`rls-cross-tenant.test.ts` prüft die Mandanten- und Kanzleigrenze der neuen Tabellen.
