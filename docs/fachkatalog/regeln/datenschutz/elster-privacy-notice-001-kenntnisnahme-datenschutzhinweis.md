---
id: ELSTER-PRIVACY-NOTICE-001
title: Datenschutzhinweis der Finanzverwaltung vor der ersten ELSTER-Nutzung je Person bestätigen lassen
domain: datenschutz
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Vor jedem ELSTER-Vorgang (die Kontoabfrage und seit F6 der fibu-Anbindung
    die Prüfung oder Übermittlung der Umsatzsteuer-Voranmeldung,
    FIBU-ELSTER-USTVA-001) prüft die Konsole, ob
    die handelnde Person den hinterlegten Datenschutzhinweis in der aktuellen
    Fassung bestätigt hat; sonst gibt es keinen Vorgang und keinen Aufruf der
    Bridge. Die Bestätigung ist je Person und Fassung unveränderlich
    gespeichert und als Audit-Ereignis festgehalten. Den Wortlaut hinterlegt
    der Betrieb als Datei; ohne ihn bleiben die ELSTER-Funktionen gesperrt.
    Ob der hinterlegte Wortlaut der aktuell vorgegebene ist, prüft die
    Software nicht.
sources:
  - kind: product_documentation
    citation: ELSTER-Anbindung über ERiC – Lizenzpflichten und Produktanforderungen (Abschnitt 2)
    path: docs/development/eric-integration.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Betrieb, Abschnitt ELSTER (eric-bridge)
    path: docs/operations/day-2-operations.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - apps/web/src/server/elster/privacy-notice.ts
  - apps/web/src/server/elster/privacy-actions.ts
  - apps/web/src/components/elster-privacy-dialog.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/elster/privacy-acknowledgement.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/elster/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
  - apps/web/src/server/audit/labels.ts
  - packages/db/src/elster-privacy.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20261216170000_elster_privacy_acknowledgement/migration.sql
  - packages/db/prisma/sql/functions/app.elster_privacy_acknowledgement_guard().sql
  - packages/db/prisma/sql/policies/elster_privacy_acknowledgement.elster_privacy_acknowledgement_self.sql
  - packages/db/prisma/sql/triggers/elster_privacy_acknowledgement.elster_privacy_acknowledgement_guard.sql
  - packages/config/src/env-schema.ts
  - .forgejo/workflows/ci.yml
  - apps/web/src/server/fibu/elster.ts
test_refs:
  - apps/web/src/server/elster/__tests__/privacy-notice.test.ts
  - apps/web/src/server/elster/__tests__/privacy-notice-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/elster/__tests__/actions.test.ts
  - packages/db/src/__tests__/elster-privacy-acknowledgement.test.ts
  - apps/e2e/tests/24-elster-datenschutzhinweis.spec.ts
  - apps/web/src/server/fibu/__tests__/elster.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/abgaben-aktionen.test.ts
  - apps/e2e/tests/26-fibu-ustva.spec.ts
feature_refs:
  - docs/development/eric-integration.md
  - docs/operations/day-2-operations.md
related_rules:
  - TAX-MASTER-DATA-001
  - AUDIT-HASH-CHAIN-001
tags:
  - elster
  - datenschutz
  - kenntnisnahme
---

# ELSTER-PRIVACY-NOTICE-001 — Datenschutzhinweis der Finanzverwaltung vor der ersten ELSTER-Nutzung je Person bestätigen lassen

## Kurzfassung

Bevor eine Person ELSTER-Funktionen der Konsole nutzt, bekommt sie den
Datenschutzhinweis der Finanzverwaltung angezeigt und bestätigt die
Kenntnisnahme. Ohne Bestätigung der aktuell hinterlegten Fassung gibt es
keinen ELSTER-Vorgang. Die Bestätigung wird je Person und Fassung
unveränderlich gespeichert und im Prüfpfad festgehalten. Die Regel ist ein
ungeprüfter Entwurf.

## Wann gilt die Regel?

Sie gilt für jede Funktion, die über die eric-bridge mit ELSTER spricht. Am
16.12.2026 ist das die Kontoabfrage in der Mandantenakte („Steuerkonto
(ELSTER)“); seit dem 17.12.2026 (F6 der fibu-Anbindung) kommt die lokale
Prüfung bzw. der Testversand der Umsatzsteuer-Voranmeldung aus dem Bereich
Finanzbuchführung hinzu (`FIBU-ELSTER-USTVA-001`). Sie gilt je angemeldeter Person der Kanzlei, nicht je Kanzlei
oder Mandant. Ohne konfigurierte Bridge ist das Steuerkonto unsichtbar und die
Regel ohne Wirkung. Mandantenkontakte im Portal nutzen keine ELSTER-Funktionen.

## Benötigte Angaben

- Wortlaut des Datenschutzhinweises aus der ELSTER-Lizenzvereinbarung, vom
  Betrieb als UTF-8-Datei hinterlegt (`ELSTER_PRIVACY_NOTICE_FILE`)
- angemeldete Person und Kanzlei des Vorgangs
- SHA-256 der angezeigten Fassung

## Entscheidungslogik

| Wenn                                                         | Dann                                                                 | Begründung                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------- |
| Keine Hinweisdatei hinterlegt, leer, zu groß, unlesbar       | Alle ELSTER-Funktionen gesperrt, die Seite nennt den Grund           | Im Zweifel geschlossen                  |
| Person hat die aktuelle Fassung nicht bestätigt              | Kein Vorgang, kein Aufruf der Bridge; die Seite zeigt den Hinweis    | eric-integration.md, Abschnitt 2        |
| Person bestätigt die angezeigte Fassung                      | Eine Zeile je Person und Fassung, Zeitpunkt aus der Datenbank, Audit | Nachweis der Kenntnisnahme              |
| Bestätigung mit dem Hash einer inzwischen geänderten Fassung | Nichts wird bestätigt; Hinweis auf die neue Fassung                  | Bestätigt wird nur, was angezeigt wurde |
| Person bestätigt dieselbe Fassung erneut                     | Bestehende Zeile bleibt, kein zweites Audit-Ereignis                 | Einmalige Kenntnisnahme                 |
| Neue Fassung hinterlegt                                      | Jede Person bestätigt erneut                                         | Bindung an den Text                     |

## Ausnahmen und Grenzfälle

- Eine Bestätigung gilt nur für die Person, die sie abgegeben hat; andere
  Personen derselben Kanzlei sehen den Hinweis weiterhin.
- Eine gespeicherte Bestätigung lässt sich weder ändern noch löschen, auch
  nicht über die Owner-Verbindung (Trigger). Personen und Kanzleien mit
  Bestätigungen lassen sich deshalb nicht löschen.
- Ob der hinterlegte Wortlaut der aktuell vorgegebene Hinweis ist, prüft die
  Software nicht; das ist eine Aufgabe des Betriebs.

## Beispiele

### Normalfall

Die Kanzlei hat die Bridge eingerichtet und die Hinweisdatei hinterlegt. Anna
Muster öffnet das Steuerkonto eines Mandanten, liest den Hinweis, setzt das
Häkchen und bestätigt. Danach sieht sie das Abfrageformular; im Prüfpfad steht
„Datenschutzhinweis der Finanzverwaltung zur Kenntnis genommen (ELSTER)“. Leon
Mustermann sieht beim ersten Aufruf ebenfalls zuerst den Hinweis.

### Grenzfall

Der Betrieb tauscht die Hinweisdatei, während Anna Muster den Dialog offen hat.
Ihre Bestätigung trägt den Hash der alten Fassung und wird abgewiesen; nach dem
Neuladen sieht sie die neue Fassung und bestätigt diese.

## Umsetzung in TaxTronik

`server/elster/privacy-notice.ts` liest die Hinweisdatei bei jedem Aufruf
(Zeilenenden vereinheitlicht, Rand ohne Leerraum, Unicode-Normalform C,
höchstens 64 KiB) und bildet den SHA-256. `kontoabfrageAction` ruft in ihrer
ersten Transaktion `requireElsterPrivacyAcknowledgementTx` auf, vor jedem
Bridge-Aufruf. Die Seite zeigt ohne Bestätigung den Hinweis statt des
Formulars; der Dialog (`components/elster-privacy-dialog.tsx`) verlangt das
Häkchen und ruft `acknowledgeElsterPrivacyNoticeAction` auf. Die Tabelle
`elster_privacy_acknowledgement` (Migration `20261216170000`) hält Person,
Kanzlei, Fassung und den Zeitpunkt aus der Uhr der Datenbank; RLS lässt nur
eigene Zeilen der handelnden Person zu, die App-Rolle darf nur lesen und
anlegen, ein Trigger sperrt Änderungen und Löschen. Das Audit-Ereignis
`elster.privacy_notice.acknowledge` entsteht in derselben Transaktion, nur bei
einer neuen Bestätigung. Im Compose-Betrieb liegt die Datei read-only unter
`/etc/taxtronik/elster-notice` (`infra/compose/elster-notice/`).

Seit F6 ruft auch die Vorbereitung der Voranmeldung (`elsterVorbereitenTx` in
`server/fibu/elster.ts`) `requireElsterPrivacyAcknowledgementTx` in der
Transaktion der Aktion auf, nach der Drossel und vor
Steuerverbindung, Dienstaufruf und Bridge; ohne Kenntnisnahme rollt die
Transaktion zurück, die erneute Anmeldung bleibt unverbraucht und weder fibu
noch die Bridge werden gerufen.

## Bekannte Abweichungen und Grenzen

- Der Wortlaut des Datenschutzhinweises liegt nicht im Repository und ist
  hier nicht geprüft. Instanzen mit Bridge brauchen die Datei vor dem Update
  auf diesen Stand, sonst ist die Kontoabfrage gesperrt.
- Außer Kontoabfrage und Voranmeldung (seit F6) gibt es keine ELSTER-Vorgänge
  in der Konsole; jeder neue Vorgang muss die Sperre ebenso in seiner ersten
  Transaktion aufrufen.
- Der E2E-Lauf belegt die Oberfläche mit einer als Testfassung gekennzeichneten
  Datei (`apps/e2e/fixtures/elster-datenschutzhinweis-test.txt`), nicht mit dem
  amtlichen Wortlaut. Seit F6 läuft im Job `e2e-paranoid` unter der
  Bridge-Adresse eine synthetische Bridge (nur lokale Prüfung, kein ERiC,
  nichts geht an ELSTER); `24-elster-datenschutzhinweis.spec.ts` ruft sie
  nicht auf, `26-fibu-ustva.spec.ts` nur für die lokale Prüfung.

## Fachliche Prüffragen

- Ist der vom Betrieb hinterlegte Wortlaut der aktuell vorgegebene
  Datenschutzhinweis der Finanzverwaltung, und wie wird eine neue Fassung
  bekannt gemacht?
- Genügt eine einmalige Bestätigung je Person und Fassung, oder verlangt die
  Lizenzvereinbarung zusätzlich das Informationsschreiben als eigenen Schritt?
- Sollen Kenntnisnahmen ausgeschiedener Personen dauerhaft erhalten bleiben?

## Technische Nachweise

`privacy-notice.test.ts` prüft ohne Datenbank das Lesen und Normalisieren der
Datei, die Sperre ohne Hinweis oder Bestätigung und das Audit nur bei neuer
Bestätigung. `privacy-notice-db.test.ts` belegt gegen PostgreSQL unter RLS,
dass ohne Bestätigung kein Vorgang freigegeben wird, dass die Bestätigung nur
für die Person gilt, dass eine geänderte Fassung erneut bestätigt werden muss
und dass genau ein Audit-Ereignis in der Hash-Kette entsteht.
`elster-privacy-acknowledgement.test.ts` prüft die Tabelle: Zeitpunkt aus der
Datenbank, eine Zeile je Person und Fassung, RLS, Spaltenrechte,
Unveränderlichkeit und den SHA-256-CHECK. `elster/__tests__/actions.test.ts`
belegt für die Kontoabfrage, dass ohne Kenntnisnahme die Bridge nicht
angefragt wird. `24-elster-datenschutzhinweis.spec.ts` prüft im Browser den
Hinweis statt des Formulars, das gesperrte Bestätigen ohne Häkchen und danach
das Formular mit genau einer Kenntnisnahme und einem Audit-Ereignis.

Seit F6 belegen `server/fibu/__tests__/elster.test.ts` (Kenntnisnahme vor der
Steuerverbindung, Abbruch ohne Kenntnisnahme) und `abgaben-aktionen.test.ts`
(ohne Kenntnisnahme kein Aufruf an fibu) die Sperre für die Voranmeldung;
`26-fibu-ustva.spec.ts` prüft im Browser die Kenntnisnahme vor der lokalen
Prüfung.
