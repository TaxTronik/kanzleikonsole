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
    gesperrt. Stand F6 – Die Übermittlung ist angebunden: Nach der erneuten
    Anmeldung FIBU_ELSTER_SUBMIT prüft die kanzleikonsole in einer
    Transaktion Drossel, Kenntnisnahme des Datenschutzhinweises,
    Steuerverbindung mit Steuernummer im ELSTER-Format und Datenlieferant;
    scheitert etwas davon, wird fibu nicht gerufen und die Bestätigung bleibt
    offen. fibu friert den Vorgang ein, die kanzleikonsole legt die
    Momentaufnahme an (ohne Protokoll keine Übermittlung, der Vorgang geht als
    FAILED an fibu), prüft über packages/elster und die eric-bridge lokal
    (VALIDATE) oder sendet mit Testmerker (TEST), protokolliert das Ergebnis
    und meldet es danach an fibu; bleibt die Rückmeldung aus, holt die Person
    sie von Hand nach. An fibu gehen nur Betriebsart, Status, Rückgabecode,
    Meldungen und Transferkennung, die Steuernummer in Meldungen geschwärzt;
    die PIN geht nur an die Bridge. Die Oberfläche bietet nur die lokale
    Prüfung an.
    Stand 22. Dezember 2026 (FP-S1-N05, ungeprüfter Entwurf) – Eine Fassung,
    nach deren Stichtag weitere Buchungen des Zeitraums festgeschrieben
    wurden, meldet fibu als überholt und nimmt weder Prüfvermerk noch
    ELSTER-Vorgang an. Die Oberfläche nennt diesen Grund und verweist auf
    eine neue Revision, statt von sperrenden Abweichungen zu sprechen.
    Stand 26. Dezember 2026 (ungeprüfter Entwurf) – Überholt ist eine Fassung
    auch, wenn die Gestattung der Ist-Versteuerung nach der Berechnung endete.
    Die Sondervorauszahlung bleibt übermittelbar, wenn sich das Vorjahr ändert.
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
  - apps/web/src/server/fibu/elster.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/abgaben.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/vat-advance-forms.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/vat-return-state.ts'
  - packages/elster/src/client.ts
  - packages/elster/src/schema.ts
test_refs:
  - packages/db/src/__tests__/elster-uebermittlung.test.ts
  - packages/db/src/__tests__/rls-cross-tenant.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - apps/web/src/server/fibu/__tests__/elster.test.ts
  - apps/web/src/server/fibu/__tests__/elster-db.test.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/abgaben-aktionen.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/vat-advance-forms.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/vat-return-state.test.ts'
  - packages/elster/src/__tests__/ustva.test.ts
  - apps/e2e/tests/26-fibu-ustva.spec.ts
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
  bleibt er in fibu zunächst offen. Scheitert die Momentaufnahme, meldet die kanzleikonsole den
  Vorgang selbst als FAILED; misslingt auch das, steht es im Log (K-N03). Laut Kopfkommentar von
  `server/fibu/elster.ts` schließt fibu Vorgänge ohne Ergebnis nach 15 Minuten als FAILED und lehnt
  danach jede Meldung ab (im Protokoll `ABGELEHNT`); das ist eine Regel des Dienstes und hier nicht
  geprüft.
- Die Anonymisierung eines Mandanten berührt die Momentaufnahme der Steuernummer nicht
  (Aufbewahrung des Übermittlungsnachweises); ob das so bleiben soll, ist fachlich zu prüfen.
- Verliert die Person den Zugriff auf den Mandanten, während die Übermittlung läuft, stehen Ergebnis
  mit Transferkennung und Rückmeldung trotzdem im Protokoll. Der Vorgang ist geschehen, der Nachweis
  darf nicht fehlen. Erfasst sind beide unter der handelnden Person. Lesen, erneut übermitteln oder
  nachholen kann sie danach nicht (Nachtrag 28. Dezember 2026, ungeprüfter Entwurf).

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
`legeElsterUebermittlungAn`, `protokolliereElsterErgebnis` und `protokolliereFibuRueckmeldung`
in `@taxtronik/db/elster-uebermittlung`. Der Aufrufer reicht den Prüfeintrag als Funktion herein;
Zeile und Prüfeintrag entstehen in derselben Transaktion.

### Übermittlung und Oberfläche (Nachtrag 17. Dezember 2026, F6)

Die Aktion `elsterUebermittelnAction` (`clients/[id]/fibu/_aktionen/abgaben.ts`) läuft über
`fibuKanzleiAktion` mit der erneuten Anmeldung `FIBU_ELSTER_SUBMIT`; ohne konfigurierte Bridge
wird die Bestätigung nicht eingelöst. `server/fibu/elster.ts` ordnet den Ablauf:

1. In der Transaktion der Aktion: Drossel, Kenntnisnahme des Datenschutzhinweises
   (`ELSTER-PRIVACY-NOTICE-001`), aktive Steuerverbindung mit Steuernummer im ELSTER-Format
   (primäre zuerst), Datenlieferant und Unternehmer aus den Daten der Konsole. Scheitert etwas,
   rollt die Transaktion zurück, die erneute Anmeldung bleibt unverbraucht, fibu wird nicht
   gerufen.
2. fibu eröffnet den Vorgang (`elsterVorgangEroeffnen`, nur die Betriebsart und `stp`) und friert
   Kennzahlen, Zeitraum und SHA-256 ein.
3. Die kanzleikonsole legt die Momentaufnahme mit Prüfeintrag an; scheitert das, meldet sie den
   Vorgang als FAILED an fibu und bricht ab.
4. Prüfung bzw. Testversand über `packages/elster` (`/v1/ustva` der eric-bridge) außerhalb jeder
   Transaktion; eine Echtübermittlung kennen weder Vertrag noch Client.
5. Ergebnis ins Protokoll, danach die Meldung an fibu (bei Ausfall einmal wiederholt) und deren
   Antwort ins Protokoll (`ANGENOMMEN`, bei `VORGANG_ABGESCHLOSSEN` `ABGELEHNT`). Bleibt sie aus,
   holt die Person sie über `elsterRueckmeldungNachholenAction` ohne erneute Anmeldung nach.
   Beide Vermerke schreibt die Anwendung im Systemkontext mit der handelnden Person als Akteur;
   die Momentaufnahme davor braucht deren Mandantenzugriff.

Die Seite der Voranmeldung zeigt das Protokoll vollständig, bis zum 28. Dezember 2026 nur die 50
neuesten Einträge.

Die Oberfläche (`steuern/_components/vat-advance-forms.tsx`) bietet die lokale Prüfung an, seit
F6 auch für einen Arbeitsstand (DRAFT), den fibu inzwischen annimmt; den Testversand bietet sie wie
der Quellstand nicht an (Portalzertifikat und PIN fehlen), die Aktion kennt ihn. Der Knopf für die
Übermittlung an das Finanzamt ist sichtbar, aber gesperrt.

Überholt fibu eine Fassung (`entriesSinceCutoff` größer null, FP-S1-N05, oder
`cashVatEndedSinceCutoff`), sperrt die Oberfläche
Prüfvermerk und lokale Prüfung mit diesem Grund und nennt den Ausweg, eine neue Revision; die Liste
der Voranmeldungen zeigt „überholt, bitte neu berechnen“. Bei der Sondervorauszahlung zählt
`entriesSinceCutoff` Buchungen des Vorjahres; fibu nimmt sie weiter an, die Oberfläche zeigt nur einen
Hinweis (26. Dezember 2026). Maßgeblich bleibt die Prüfung in fibu.

## Bekannte Abweichungen und Grenzen

- Den Testversand mit Testmerker kann die Oberfläche nicht auslösen; im Job `e2e-paranoid` läuft
  nur eine synthetische Bridge mit lokaler Prüfung (`apps/e2e/fixtures/elster-bridge-stub.mjs`,
  Testversand 501), es geht nichts an ELSTER.
- Gemeldete Abweichungen zwischen Vertrag und Bridge (Prüfbericht
  `docs/reviews/2026-12-17-fibu-oberflaeche.md`, nicht aufgelöst): Kennzahlen mit Präfix `Kz` im
  Vertrag gegen zweistellige Felder der Bridge (in der Konsole abgebildet), `transferTicket` gegen
  `nutzdatenTicket`; das Protokoll hält die einzelnen Meldungen der Schnittstelle nicht, eine
  nachgeholte Rückmeldung trägt keine. Eine Nachmeldung durch den Worker fehlt, weil fibu
  `elsterErgebnisMelden` nur Kanzleipersonen erlaubt.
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

Seit F6: `elster.test.ts` prüft ohne Datenbank Reihenfolge, Bridge außerhalb jeder Transaktion,
Momentaufnahme, Angaben an die Bridge, Testmerker und PIN nur an die Bridge, Schwärzen der
Steuernummer, Ausfall und Ablehnung bei der Rückmeldung und den Abbruch ohne Momentaufnahme;
`elster-db.test.ts` dieselben Wege gegen PostgreSQL unter RLS mit Prüfeinträgen, auch eine
inzwischen archivierte Steuerverbindung und einen während der Übermittlung entzogenen Zugriff. `abgaben-aktionen.test.ts` prüft die Aktion (erneute
Anmeldung, Abbruch vor fibu ohne Kenntnisnahme, gedrosselt oder ohne Steuernummer),
`vat-advance-forms.test.tsx` und `vat-return-state.test.ts` die Oberfläche mit den Sperrgründen,
auch für eine überholte Fassung, `ustva.test.ts` (packages/elster) den Client der Bridge. `26-fibu-ustva.spec.ts` prüft im Browser Kenntnisnahme und lokale Prüfung gegen die
synthetische Bridge und einen echten fibu-Dienst.
