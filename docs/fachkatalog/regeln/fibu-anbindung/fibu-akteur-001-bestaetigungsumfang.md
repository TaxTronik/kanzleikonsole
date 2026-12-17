---
id: FIBU-AKTEUR-001
title: Akteursbestätigungen an fibu höchstens im Umfang des eigenen Mandantenzugriffs und der eigenen Rechte ausstellen, kritische Aktionen nur nach erneuter Anmeldung
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Finanzbuchführung und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (ADR 0016) – Die kanzleikonsole bestätigt dem Dienst fibu je
    Aufruf Kanzlei, Person, Art des Akteurs, Namen, Mandant, Rechte und
    Leitungsrolle ausschließlich aus der geprüften Sitzung und dem aktuellen
    Datenbestand (Ed25519-signierte Bestätigung mit req-Bindung). Den
    Mandanten bestätigt sie nur nach der Mandantenzugriffsregel
    (canStaffAccessClientTx); Rollen und Einzelrechte der Sitzung müssen mit
    der Datenbank übereinstimmen. Die Rechte buchen, festschreiben und
    verwalten folgen aus FIBU_BOOK, FIBU_POST und FIBU_ADMIN (ADMIN und
    PARTNER erhalten alle drei). Prüferkonten (Kontoart FIBU_AUDITOR,
    unveränderlich, ohne Rollen und Rechte) erhalten eine Bestätigung nur
    bei aktivem Konto, eingeschaltetem Modul und nicht anonymisiertem
    Mandanten; ob eine Prüferfreigabe gilt, entscheidet fibu. Sieben
    kritische Aktionen aus dem Vertrag verlangen eine erneute Anmeldung: Die
    kanzleikonsole löst die Bestätigung (an Person, Sitzung und Aktion
    gebunden, höchstens fünf Minuten alt, genau einmal) in derselben
    Transaktion ein, in der die Akteursbestätigung entsteht, und schreibt sie
    als stp in diese eine Bestätigung. Stand F6 – Die Oberflächen der Kanzlei
    (Mandantenbereich, Arbeitsliste, taxone in der Mandantenakte), das Portal
    (taxone) und die Prüferansicht nutzen nur diese Einstiege; Bedienelemente
    folgen den Rechten der Bestätigung, maßgeblich bleibt fibu. Fehlt die
    erneute Anmeldung, öffnet der Bestätigungsdialog und wiederholt die Aktion
    genau einmal. Ein Prüferkonto legt die kanzleikonsole erst an, nachdem
    fibu die Freigabe angenommen hat (Kontoart FIBU_AUDITOR, ohne Rollen und
    Rechte, erstes Passwort genau einmal); gehört die Adresse einer Person der
    Kanzlei oder einem deaktivierten Prüferkonto, bricht die Aktion vor fibu
    ab. Prüferkonten mit gültiger Sitzung landen in der Prüferansicht;
    Downloads gibt es dort nur für Dokumente, die fibu für die Freigabe nennt,
    die dem Mandanten gehören, an fibu gebunden sind und deren Fassung und
    SHA-256 passen. Prüferkonten erscheinen in keiner Personenliste, Auswahl
    oder Empfängermenge (NUR_PERSONAL, ACCESS-CLIENT-MODE-001); die
    Benutzerverwaltung zeigt sie gekennzeichnet, ohne Rollen, Rechte,
    Tätigkeiten und Berufsträger-Angaben.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidung 3 (Anbindung)
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Entwicklerdokumentation fibu-Anbindung, Abschnitte Akteure und erneute Anmeldung
    path: docs/development/fibu-anbindung.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - apps/web/src/server/fibu/akteur.ts
  - apps/web/src/server/fibu/aktion.ts
  - apps/web/src/server/fibu/seite.ts
  - apps/web/src/server/fibu/route.ts
  - apps/web/src/server/auth/step-up.ts
  - apps/web/src/server/auth/step-up-grant.ts
  - apps/web/src/server/auth/step-up-actions.ts
  - apps/web/src/server/auth/staff.ts
  - apps/web/src/types/next-auth.d.ts
  - apps/web/src/server/auth/fibu-auditor-page.ts
  - apps/web/src/server/actions/staff-action.ts
  - apps/web/src/lib/step-up-catalog.ts
  - apps/web/src/lib/staff-permissions.ts
  - packages/db/src/staff-step-up.ts
  - packages/db/prisma/migrations/20261216180000_fibu_permissions/migration.sql
  - packages/db/prisma/migrations/20261216180100_staff_account_kind/migration.sql
  - packages/db/prisma/migrations/20261216180200_staff_step_up_grant/migration.sql
  - packages/db/prisma/sql/functions/app.staff_step_up_grant_consume_once().sql
  - packages/db/prisma/sql/functions/app.staff_account_kind_immutable().sql
  - packages/db/prisma/sql/functions/app.staff_reject_auditor_rights().sql
  - apps/web/src/server/fibu/prueferkonto.ts
  - apps/web/src/components/step-up-dialog.tsx
  - 'apps/web/src/app/staff/(protected)/layout.tsx'
  - 'apps/web/src/app/staff/(protected)/admin/users/actions.ts'
  - 'apps/web/src/app/staff/(protected)/admin/users/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/prueferzugang.ts'
  - apps/web/src/app/staff/pruefer/_lib/seite.ts
  - apps/web/src/app/staff/pruefer/_lib/datei.ts
  - apps/web/src/server/fibu/taxone/aktion.ts
  - apps/web/src/server/fibu/taxone/sichten.ts
  - apps/web/src/server/fibu/taxone/fragen.ts
  - apps/web/src/server/fibu/taxone/pfade.ts
test_refs:
  - apps/web/src/server/fibu/__tests__/akteur-db.test.ts
  - apps/web/src/server/fibu/__tests__/akteur.test.ts
  - apps/web/src/server/auth/__tests__/step-up.test.ts
  - apps/web/src/server/auth/__tests__/staff-account-kind.test.ts
  - apps/web/src/server/actions/__tests__/with-staff-step-up.test.ts
  - packages/db/src/__tests__/staff-step-up-grant.test.ts
  - packages/db/src/__tests__/staff-account-kind.test.ts
  - apps/web/src/server/fibu/__tests__/prueferkonto.test.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/aktionen-prueferzugang.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/buchungen-aktionen.test.ts'
  - 'apps/web/src/app/staff/(protected)/fibu/__tests__/arbeitsliste.test.tsx'
  - apps/web/src/app/staff/pruefer/__tests__/datei.test.ts
  - apps/web/src/app/staff/pruefer/__tests__/seiten.test.tsx
  - apps/web/src/__tests__/fibu-pruefer-page-authz.test.ts
  - apps/web/src/__tests__/fibu-route-authz.test.ts
  - apps/web/src/server/auth/__tests__/fibu-pruefer-staff-api.test.ts
  - apps/web/src/components/__tests__/step-up-dialog.test.tsx
  - apps/web/src/app/__tests__/protected-layouts.test.tsx
  - 'apps/web/src/app/staff/(protected)/admin/users/__tests__/account-actions.test.ts'
  - apps/web/src/__tests__/personenlisten-nur-personal.test.ts
  - apps/web/src/server/db/__tests__/nur-personal-db.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/aktion.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/sichten.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/fragen.test.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/__tests__/aktionen.test.ts'
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/aktionen.test.ts'
  - apps/e2e/tests/25-fibu.spec.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-AKTEUR-001
  - FIBU-DIENST-001
  - ACCESS-CLIENT-MODE-001
tags:
  - fibu
  - akteur
  - zugriff
  - erneute-anmeldung
  - pruefer
---

# FIBU-AKTEUR-001 — Akteursbestätigungen an fibu höchstens im Umfang des eigenen Mandantenzugriffs und der eigenen Rechte ausstellen, kritische Aktionen nur nach erneuter Anmeldung

## Kurzfassung

fibu vertraut für Person, Mandant und Rechte allein der Bestätigung der kanzleikonsole. Die
kanzleikonsole stellt sie deshalb nur aus der geprüften Sitzung und dem aktuellen Datenbestand
aus und nie weiter, als der eigene Mandantenzugriff und die eigenen Rechte reichen. Prüferkonten
erhalten eine Bestätigung nur, solange Konto, Modul und Mandant das zulassen. Kritische Aktionen
gehen nur mit einer frischen, einmal einlösbaren erneuten Anmeldung an fibu.

Die fachlichen Regeln zu Rechten, Vier-Augen-Prinzip, Prüferfreigaben und erneuter Anmeldung im
Dienst (`FIBU-POST-FOUREYES-001`, `FIBU-AUDITOR-ACCESS-001`, `FIBU-POST-STEPUP-001`,
`FIBU-PORTAL-001`) stehen im Katalog von fibu; diese Regel beschreibt nur die Seite der
kanzleikonsole.

## Wann gilt die Regel?

Für jeden Aufruf des Dienstes fibu aus Seiten, Aktionen und Routen der kanzleikonsole durch
Kanzleipersonen, Prüferkonten und Portal-Kontakte. Nicht für den Systemakteur des Workers
(`FIBU-NACHWEIS-001`).

## Benötigte Angaben

- geprüfte Sitzung mit Person, Kanzlei, Rollen, Einzelrechten und Kontoart
- aktueller Datenbestand: aktives Konto, Rollen und Einzelrechte, Mandantenzugriff, Anonymisierung
  des Mandanten, Modulschalter `fibu`
- bei kritischen Aktionen: offene Bestätigung der erneuten Anmeldung für genau diese Aktion

## Entscheidungslogik

| Wenn                                                                 | Dann                                                             | Begründung                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| Rollen oder Einzelrechte der Sitzung weichen von der Datenbank ab    | Keine Bestätigung (`SITZUNG_VERALTET`)                           | Rechte nur aus aktuellem Bestand                 |
| Kein Mandantenzugriff nach der Zugriffsregel                         | Kein `cli`, kein Aufruf mit Mandantenbezug                       | Bestätigung nie über den eigenen Zugriff hinaus  |
| Kanzleiperson mit FIBU_BOOK, FIBU_POST oder FIBU_ADMIN               | `rechte` genau aus diesen Rechten (ADMIN und PARTNER: alle drei) | Abbildung laut Vertrag                           |
| Prüferkonto inaktiv, falsche Kontoart, Modul aus oder Mandant anonym | Keine Bestätigung                                                | Prüferzugang nur unter allen Bedingungen         |
| Kritische Aktion ohne frische, offene Bestätigung dieser Aktion      | Kein Aufruf (`STEP_UP_REQUIRED`)                                 | Erneute Anmeldung vor kritischen Aktionen        |
| Bestätigung älter als 270 Sekunden                                   | Nicht einlösen, Bestätigung bleibt offen                         | Puffer vor der Höchstgrenze des Vertrags (300 s) |
| Aufruf scheitert nach dem Einlösen                                   | Transaktion rollt zurück, Bestätigung bleibt offen               | Einlösen nur zusammen mit der Akteursbestätigung |

## Ausnahmen und Grenzfälle

- Bei Kanzleipersonen sperrt ein anonymisierter Mandant `cli` nicht (wie beim Tax-CMS); ob das so
  bleiben soll, ist fachlich zu prüfen.
- Prüferkonten sind aktive Personenkonten in `staff_user`. Seit F6 schließt die Bedingung
  `NUR_PERSONAL` (`packages/db/src/staff-client-access.ts`) sie aus der gemeinsamen
  Zugriffsregel, aus Personenlisten, Zuständigkeitsauswahlen und Empfängermengen aus
  (`ACCESS-CLIENT-MODE-001`). Ausgenommen sind die Benutzerverwaltung (die Leitung sperrt dort
  auch Prüferkonten und setzt Zugangsdaten zurück), Anmeldung und Sitzung sowie die reine
  Namensauflösung schon gespeicherter IDs. Das Mengengerüst der Verfahrensdokumentation zählt
  Prüferkonten weiter als aktive Anmeldekonten; ob sie dort getrennt auszuweisen sind, ist offen.
- Die Bedingungen für Prüferkonten sind aus dem Vertrag und dem Quellstand `76ca3380` abgeleitet;
  der Abgleich mit dem Zugangskern von fibu (F3b) steht aus.

## Beispiele

### Normalfall

Eine Mitarbeiterin mit FIBU_POST und Zugriff auf den Mandanten schreibt einen Buchungsstapel fest.
Sie bestätigt die Aktion durch erneute Anmeldung; die kanzleikonsole löst die Bestätigung ein und
schickt eine Akteursbestätigung mit `rechte` „festschreiben“, `cli` und `stp`.

### Grenzfall

Dieselbe Mitarbeiterin verliert zwischen Anmeldung und Aufruf das Recht FIBU_POST. Die Rechte der
Sitzung weichen vom Bestand ab; es gibt keine Bestätigung und keinen Aufruf.

## Umsetzung in TaxTronik

`server/fibu/akteur.ts` baut die Bestätigung für Kanzleipersonen, Prüferkonten und Portal-Kontakte,
`aktion.ts`, `seite.ts` und `route.ts` sind die einzigen Einstiege. Die Tabelle
`staff_step_up_grant` (RLS nur eigene Zeilen, einmaliges Einlösen per Trigger) hält die
Bestätigungen; die Kontoart ist per Trigger unveränderlich, Prüferkonten können weder Rollen noch
Einzelrechte erhalten.

### Oberflächen (Nachtrag 17. Dezember 2026, F6)

- **Einstiege.** Jede fibu-Seite beginnt mit genau einem Einstieg aus `seite.ts`
  (`fibuMandantSeite`, `fibuKanzleiSeite`, `fibuPortalSeite`, `fibuPrueferSeite`), Aktionen laufen
  über `fibuKanzleiAktion` bzw. `fibuPortalAktion`, Dateien über die Routen-Helfer. Die
  Struktur-Guards prüfen das für Seiten, Aktionen und Routen. Die taxone-Bereiche (Portal und
  Mandantenakte) teilen die Bausteine in `server/fibu/taxone/` (Sichten je Endpunkt, Texte der
  Fragen aus dem Portal-Postfach der Konsole, Basis-Pfade); den Mandanten im Portal bestimmt nur
  die Sitzung, nie die Eingabe.
- **Erneute Anmeldung.** `components/step-up-dialog.tsx` öffnet bei `STEP_UP_REQUIRED` den Dialog
  und wiederholt die Aktion nach erfolgreicher Bestätigung genau einmal, ohne erneut zu fragen.
- **Prüferkonten anlegen.** `server/fibu/prueferkonto.ts` plant in der Transaktion der Aktion
  (vorhandenes aktives Prüferkonto oder neue ID), fibu erteilt die Freigabe für diese ID, erst
  danach entsteht ein neues Konto mit dem ersten Passwort (einmal angezeigt, nie gespeichert) und
  dem Prüfeintrag `fibu.auditor.account_create`. Lehnt fibu ab, entsteht weder Konto noch
  Passwort.
- **Prüferansicht.** Das Staff-Layout leitet ein Prüferkonto mit gültiger Sitzung auf
  `/staff/pruefer`; `staffAuth()` weist es überall sonst ab, auch unter `/api/staff/**`. Downloads
  (`pruefer/_lib/datei.ts`) prüfen zuerst die Freigabe, dann, ob fibu das Dokument für diese
  Freigabe nennt, ob es dem Mandanten der Freigabe gehört, offen an fibu gebunden ist und Fassung
  und SHA-256 passen. Namen kommen aus der Konsole, nie aus fibu.
- **Benutzerverwaltung.** Prüferkonten erscheinen gekennzeichnet, ohne Formulare für Rollen,
  Einzelrechte, Tätigkeiten und Berufsträger-Angaben; die Aktionen weisen solche Änderungen für
  Prüferkonten mit fester Meldung ab, bevor die Datenbank (Trigger) es täte.

## Bekannte Abweichungen und Grenzen

- Konflikt (gemeldet, nicht aufgelöst; Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`):
  Die Entscheidungstabelle sagt für „Aufruf scheitert nach dem Einlösen“, die Transaktion rolle
  zurück und die Bestätigung bleibe offen. `server/fibu/aktion.ts` löst die Bestätigung in der
  Transaktion vor dem Dienstaufruf ein; scheitert danach der Aufruf (Ausfall, Ablehnung), bleibt
  sie verbraucht und die Person bestätigt neu. Offen bleibt sie nur, wenn schon die Transaktion
  scheitert (etwa die Vorbereitung). Welche Fassung gilt, ist zu entscheiden.
- Scheitert das Anlegen des Prüferkontos nach der Annahme durch fibu (etwa dieselbe Adresse
  gleichzeitig vergeben), verweist die Freigabe auf eine Konto-ID ohne Konto; niemand kann sich
  damit anmelden, die Seite zeigt „Prüferkonto fehlt“, und die Kanzlei widerruft die Freigabe.
- Die Sichtgrenze der Prüferansicht folgt den Antworten von fibu; bei ausgeschaltetem Modul zeigen
  die Prüferseiten „Kein Zugriff“ statt 404 (Entscheidung offen, Prüfbericht F6).
- Die Schlüssel der kritischen Aktionen kommen aus dem vendorten Vertrag; `FIBU_AUDITOR_GRANT`
  nennt dort zusätzlich `FIBU-AUDITOR-ACCESS-001` (Abweichung vom Quellstand, der Vertrag gilt).

## Fachliche Prüffragen

- Abbildung der Einzelrechte auf `rechte` und `ltg`, die Bedingungen für Prüferkonten und die
  Behandlung anonymisierter Mandanten sind durch einen Berufsträger zu bestätigen.
- Genügt es, dass Prüferkonten nur aus Personenlisten, Auswahlen und Empfängermengen
  herausfallen, oder sind sie auch in Mengengerüsten (Verfahrensdokumentation) getrennt
  auszuweisen?

## Technische Nachweise

`akteur-db.test.ts` prüft gegen PostgreSQL die Bestätigungen aller Arten mit Gegenproben (fremder
Mandant und Tenant, deaktiviertes Konto, falsche Kontoart, Modul aus, anonymisierter Mandant,
veraltete Rollen und Rechte, Bestätigung fremder Sitzung, Person oder Aktion, abgelaufen,
verbraucht, wiederverwendet, zu alt, Rollback). `akteur.test.ts`, `step-up.test.ts` und
`with-staff-step-up.test.ts` prüfen Claims, Einlösen und Fehlerwege ohne Datenbank;
`staff-step-up-grant.test.ts` und `staff-account-kind.test.ts` (packages/db) die Trigger und RLS
der Bestätigungen und der Kontoart.

Seit F6: `prueferkonto.test.ts` prüft ohne Datenbank Planung, Anlegen ohne Rollen und
Einzelrechte, das erste Passwort (passend zum Hash, nie im Prüfeintrag) und das Lesen nur von
Prüferkonten des Tenants; `aktionen-prueferzugang.test.ts`
die Reihenfolge Planen → Freigabe in fibu → Konto, den Abbruch vor fibu bei Mitarbeiterkonto
oder deaktiviertem Prüferkonto und kein Konto bei Ablehnung. `seiten.test.tsx` und `datei.test.ts`
unter `pruefer/__tests__` prüfen Prüferseiten und Downloads mit Gegenproben (fremde oder
widerrufene Freigabe, Dokument außerhalb des Umfangs, andere Fassung),
`fibu-pruefer-page-authz.test.ts`, `fibu-route-authz.test.ts`, `fibu-pruefer-staff-api.test.ts`
und `protected-layouts.test.tsx` Einstiege, Umleitung und Abweisung unter `/api/staff`.
`step-up-dialog.test.tsx` prüft Dialog und genau eine Wiederholung, `account-actions.test.ts`
die Abweisung von Rollen und Rechten für Prüferkonten. `personenlisten-nur-personal.test.ts`
(Struktur-Guard) und `nur-personal-db.test.ts` (PostgreSQL) prüfen den Ausschluss aus
Personenlisten. Die taxone-Tests prüfen Sichten, Fragen und Aktionen beider Bereiche,
`25-fibu.spec.ts` den Ablauf im Browser gegen den echten Dienst.
