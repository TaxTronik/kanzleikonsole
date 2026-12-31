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
    bei aktivem Konto und eingeschaltetem Modul; ob eine Prüferfreigabe
    gilt, entscheidet fibu. Sieben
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
    Tätigkeiten und Berufsträger-Angaben. Stand E18 – Ein neues Prüferkonto
    legt die kanzleikonsole nur an, wenn die erteilende Person zusätzlich das
    Einzelrecht FIBU_AUDITOR_MANAGE („Prüferkonten“) hat; ADMIN und PARTNER
    haben es wie jedes Einzelrecht implizit, die Leitung weist es Mitgliedern
    in der Benutzerverwaltung zu. Das fibu-Recht „verwalten“ genügt nur noch
    für Freigaben an vorhandene, aktive Prüferkonten. Sperren, Entsperren und
    Zugang neu vergeben (neues erstes Passwort, zweiter Faktor zurückgesetzt)
    gibt es nur in der Prüferkonten-Verwaltung (/staff/prueferkonten, ohne
    das Recht „Seite nicht gefunden“, kein Menüpunkt) mit eigenen Prüfeinträgen; die
    Kontoaktionen der Benutzerverwaltung weisen Prüferkonten ab. Der Trigger
    staff_user_auditor_account_guard weist Anlegen, Ändern und Löschen eines
    Prüferkontos durch einen Staff-Akteur ohne das Recht ab, auch durch ein
    Prüferkonto; die eigene Anmeldung bleibt möglich.
    Stand 22. Dezember 2026 (K-N01, ungeprüfter Entwurf) – Die Portal-Sitzung
    gilt für alle Tabs. Aktionen und Datei-Routen von taxone im Portal nennen
    deshalb den Mandanten, den die Seite zeigt. Weicht er nach einem
    Profilwechsel in einem anderen Tab von der Sitzung ab oder fehlt er,
    entsteht keine Bestätigung und fibu wird nicht gerufen; die Person lädt
    die Seite neu. Der Wert dient nur dem Vergleich. Ist eine Seite schon für
    einen anderen Mandanten gerendert als das Portal-Layout darüber, erscheint
    statt ihrer Angaben ein Hinweis zum Neuladen. Angefangene Stände des
    Beleg-Editors gehen nicht auf einen anderen Mandanten über; ein veralteter
    Tab löscht sie nicht. Für einen Download der Prüferansicht fragt die
    kanzleikonsole fibu nach genau dem Beleg oder Export der Adresse, nicht
    nach der seitenweisen Liste (FP-A3-08). Belege, Kontoblatt und Exporte der
    Prüferansicht nennen Gesamtzahl und Seite und lassen sich durchblättern
    (FP-A9-08).
    Stand 23. Dezember 2026 (FP-A9-14, ungeprüfter Entwurf) – Eine Seite der
    Prüferansicht liest in fibu nur die Freigabe ihrer Adresse, nicht mehr die
    Liste aller Freigaben des Kontos. In der Prüfkette eines Mandanten steht
    ein Zugriff damit nur, wenn er diesen Mandanten betrifft. Die Bestätigung
    nennt die Freigabe, bevor deren Mandant bekannt ist; ob sie dem Konto
    gehört und gilt, entscheidet fibu. Danach prüft die kanzleikonsole, dass
    der Mandant zur Kanzlei gehört und nicht anonymisiert ist. Zu einem Konto
    ohne Buchung im Umfang zeigt sie weder Nummer noch Namen. Nennt fibu zu
    einem Beleg keinen Betrag, steht dort, dass er nicht erfasst ist, bei einer
    Zahlung für mehrere Belege als Sammelzahlung.
    Stand 26. Dezember 2026 (ungeprüfter Entwurf) – Woher der Betrag eines
    Belegs stammt oder warum er fehlt, nennt jetzt fibu; die Seite leitet es
    nicht mehr aus dem Steuerschlüssel ab.
    Stand 23. Dezember 2026 (Nachtrag zu K-N01, ungeprüfter Entwurf) – Scheitert
    der Abruf einer Datei, die das Portal oder die Prüferansicht im eigenen Tab
    öffnet, steht dort eine lesbare Seite mit demselben Text und Statuscode
    statt der JSON-Antwort. Wer eine Datei bekommt, ändert sich nicht.
    Stand 29. Dezember 2026 (ungeprüfter Entwurf) – fibu nimmt von einem
    Schlüssel nur die Akteursarten an, für die er eingetragen ist: Kanzlei,
    Prüfer und System von der Kanzlei, Mandantenkontakte vom Portal.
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
  - apps/web/src/server/fibu/erneute-anmeldung.ts
  - apps/web/src/server/fibu/stp-bindung.ts
  - apps/web/src/server/fibu/aktion.ts
  - apps/web/src/server/fibu/portal-aktion.ts
  - apps/web/src/server/fibu/seite.ts
  - apps/web/src/server/fibu/portal-seite.ts
  - apps/web/src/server/fibu/seitenabruf.ts
  - apps/web/src/server/fibu/route.ts
  - apps/web/src/server/fibu/portal-route.ts
  - apps/web/src/server/fibu/routenabruf.ts
  - apps/web/src/server/dienstanbindung/aktion.ts
  - apps/web/src/server/dienstanbindung/seite.ts
  - apps/web/src/server/dienstanbindung/route.ts
  - apps/web/src/server/fibu/fehlerseite.ts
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
  - apps/web/src/app/staff/pruefer/_lib/steuerangabe.ts
  - apps/web/src/app/staff/pruefer/_components/pruefer-frame.tsx
  - apps/web/src/app/staff/pruefer/_lib/datei.ts
  - apps/web/src/server/fibu/taxone/aktion.ts
  - apps/web/src/server/fibu/taxone/sichten.ts
  - apps/web/src/server/fibu/taxone/fragen.ts
  - apps/web/src/server/fibu/taxone/pfade.ts
  - 'apps/web/src/app/portal/(protected)/taxone/_aktionen/rahmen.ts'
  - 'apps/web/src/app/portal/(protected)/taxone/_components/ansicht.tsx'
  - 'apps/web/src/app/portal/(protected)/layout.tsx'
  - apps/web/src/lib/shown-client.ts
  - apps/web/src/components/shown-client.tsx
  - apps/web/src/components/portal-page.tsx
  - apps/web/src/components/browser-data.tsx
  - apps/web/src/lib/browser-data.ts
  - apps/web/src/server/actions/portal-action.ts
  - apps/web/src/server/fibu/prueferkonto-verwaltung.ts
  - 'apps/web/src/app/staff/(protected)/prueferkonten/page.tsx'
  - 'apps/web/src/app/staff/(protected)/prueferkonten/actions.ts'
  - 'apps/web/src/app/staff/(protected)/prueferkonten/konten.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/auditor-access.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/pruefung/page.tsx'
  - apps/web/src/lib/navigation-registry.ts
  - apps/web/src/server/audit/labels.ts
  - packages/db/prisma/migrations/20261218150000_fibu_auditor_manage_permission/migration.sql
  - packages/db/prisma/migrations/20261218150100_staff_auditor_account_guard/migration.sql
  - packages/db/prisma/sql/functions/app.staff_guard_auditor_account().sql
  - packages/db/prisma/sql/triggers/staff_user.staff_user_auditor_account_guard.sql
  - packages/db/prisma/migrations/20261229200300_personal_rechte_einstellungen/migration.sql
  - apps/web/src/server/fibu/pruefer-konsole.ts
  - apps/web/src/server/documents/delivery.ts
  - packages/db/prisma/migrations/20261228160500_prueferkonto_funktionen/migration.sql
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
  - apps/web/src/app/staff/pruefer/__tests__/dienstantworten.test.tsx
  - packages/fibu-client/src/__tests__/vertrag-pruefer.test.ts
  - packages/fibu-client/src/__tests__/vertrag-dienst.test.ts
  - apps/web/src/__tests__/fibu-pruefer-page-authz.test.ts
  - apps/web/src/__tests__/fibu-route-authz.test.ts
  - apps/web/src/__tests__/dienstrouten-einstieg.test.ts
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
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/profilwechsel.test.ts'
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/seiten.test.tsx'
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/ansicht.test.tsx'
  - 'apps/web/src/app/portal/(protected)/__tests__/shown-client-page.test.tsx'
  - apps/web/src/components/__tests__/browser-data.test.tsx
  - apps/web/src/app/api/portal/taxone/__tests__/dateien-routen.test.ts
  - apps/web/src/app/api/portal/taxone/__tests__/eingang-route.test.ts
  - apps/web/src/server/fibu/__tests__/aktion.test.ts
  - apps/web/src/server/fibu/__tests__/route.test.ts
  - apps/web/src/server/fibu/__tests__/fehlerseite.test.ts
  - apps/web/src/server/fibu/__tests__/seite.test.ts
  - apps/e2e/tests/25-fibu.spec.ts
  - apps/web/src/server/fibu/__tests__/prueferkonto-verwaltung.test.ts
  - apps/web/src/server/fibu/__tests__/prueferkonto-verwaltung-db.test.ts
  - 'apps/web/src/app/staff/(protected)/prueferkonten/__tests__/actions.test.ts'
  - 'apps/web/src/app/staff/(protected)/prueferkonten/__tests__/page.test.tsx'
  - 'apps/web/src/app/staff/(protected)/prueferkonten/__tests__/konten.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/vorbelegungen-formulare.test.tsx'
  - packages/db/src/__tests__/staff-auditor-account-guard.test.ts
  - apps/web/src/lib/__tests__/navigation-registry.test.ts
  - apps/web/src/app/__tests__/prisma-client-guard.test.ts
  - apps/e2e/tests/29-prueferkonten.spec.ts
  - apps/web/src/app/staff/pruefer/__tests__/ansicht-db.test.tsx
  - apps/web/src/app/staff/pruefer/__tests__/datei-db.test.ts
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

| Wenn                                                                 | Dann                                                             | Begründung                                               |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| Rollen oder Einzelrechte der Sitzung weichen von der Datenbank ab    | Keine Bestätigung (`SITZUNG_VERALTET`)                           | Rechte nur aus aktuellem Bestand                         |
| Kein Mandantenzugriff nach der Zugriffsregel                         | Kein `cli`, kein Aufruf mit Mandantenbezug                       | Bestätigung nie über den eigenen Zugriff hinaus          |
| Portalseite zeigt anderen Mandanten als die Sitzung oder keinen      | Keine Bestätigung, kein Aufruf (feste Absage, Route: HTTP 409)   | Die Portal-Sitzung gilt für alle Tabs                    |
| Seite für einen anderen Mandanten gerendert als das Portal-Layout    | Hinweis zum Neuladen statt Angaben und Formular                  | Angaben des einen nie unter dem Namen des anderen        |
| Kanzleiperson mit FIBU_BOOK, FIBU_POST oder FIBU_ADMIN               | `rechte` genau aus diesen Rechten (ADMIN und PARTNER: alle drei) | Abbildung laut Vertrag                                   |
| Prüferkonto inaktiv, falsche Kontoart oder Modul aus                 | Keine Bestätigung                                                | Prüferzugang nur unter allen Bedingungen                 |
| Mandant der Freigabe unbekannt oder anonymisiert                     | Keine Seite, kein Download (HTTP 404)                            | Prüferzugang nur unter allen Bedingungen                 |
| Freigabe für eine Adresse ohne Prüferkonto, ohne FIBU_AUDITOR_MANAGE | Abbruch vor fibu, kein Konto (E18)                               | Anmeldekonten legt nur die Leitung oder Beauftragte an   |
| Prüferkonto sperren, entsperren, Zugang neu ohne FIBU_AUDITOR_MANAGE | Abweisen (Aktion; Trigger als zweite Schranke)                   | Anmeldekonten verwaltet nur die Leitung oder Beauftragte |
| Kritische Aktion ohne frische, offene Bestätigung dieser Aktion      | Kein Aufruf (`STEP_UP_REQUIRED`)                                 | Erneute Anmeldung vor kritischen Aktionen                |
| Bestätigung älter als 270 Sekunden                                   | Nicht einlösen, Bestätigung bleibt offen                         | Puffer vor der Höchstgrenze des Vertrags (300 s)         |
| Aufruf scheitert nach dem Einlösen                                   | Transaktion rollt zurück, Bestätigung bleibt offen               | Einlösen nur zusammen mit der Akteursbestätigung         |
| Akteursart passt nicht zum Schlüssel des Prozesses                   | fibu weist ab, bevor es etwas ändert (`ZUGANG_NICHT_ZUGELASSEN`) | Portal bestätigt nur Mandantenkontakte                   |

## Ausnahmen und Grenzfälle

- Bei Kanzleipersonen sperrt ein anonymisierter Mandant `cli` nicht (wie beim Tax-CMS); ob das so
  bleiben soll, ist fachlich zu prüfen.
- Prüferkonten sind aktive Personenkonten in `staff_user`. Seit F6 schließt die Bedingung
  `NUR_PERSONAL` (`packages/db/src/staff-client-access.ts`) sie aus der gemeinsamen
  Zugriffsregel, aus Personenlisten, Zuständigkeitsauswahlen und Empfängermengen aus
  (`ACCESS-CLIENT-MODE-001`). Ausgenommen sind die Benutzerverwaltung (sie zeigt Prüferkonten
  gekennzeichnet; seit E18 nur mit Verweis auf die Prüferkonten-Verwaltung), die
  Prüferkonten-Verwaltung selbst, Anmeldung und Sitzung sowie die reine Namensauflösung schon
  gespeicherter IDs. Das Mengengerüst der Verfahrensdokumentation zählt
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
`aktion.ts`, `seite.ts` und `route.ts` sind die einzigen Einstiege der Kanzlei,
`portal-aktion.ts`, `portal-seite.ts` und `portal-route.ts` die des Portals. Letztere erreichen die
erneute Anmeldung (`erneute-anmeldung.ts`) nicht; `portal-importgrenze.test.ts` prüft das. Die Tabelle
`staff_step_up_grant` (RLS nur eigene Zeilen, einmaliges Einlösen per Trigger) hält die
Bestätigungen; die Kontoart ist per Trigger unveränderlich, Prüferkonten können weder Rollen noch
Einzelrechte erhalten.

### Oberflächen (Nachtrag 17. Dezember 2026, F6)

- **Einstiege.** Jede fibu-Seite beginnt mit genau einem Einstieg aus `seite.ts` oder `portal-seite.ts`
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
  dem Prüfeintrag `fibu.auditor.account_create`. Lehnt fibu ab, entsteht kein Konto und niemand
  erhält ein Passwort. Den Hash rechnet der Thread-Pool der Anmeldung schon vor der Freigabe: Ist er
  ausgelastet, bricht die Aktion ab, ohne dass eine Freigabe ohne Konto zurückbleibt (P14, 22. Dezember 2026).
- **Prüferansicht.** Das Staff-Layout leitet ein Prüferkonto mit gültiger Sitzung auf
  `/staff/pruefer`; `staffAuth()` weist es überall sonst ab, auch unter `/api/staff/**`. Jede Seite
  mit Freigabe liest zuerst genau diese (`prueferFreigabeLesen`); die Liste liest nur die Seite der
  Freigaben, denn fibu vermerkt ihren Abruf bei jedem Mandanten, für den das Konto eine Freigabe hat
  (FP-A9-14, `seite.test.ts`). Downloads
  (`pruefer/_lib/datei.ts`) prüfen zuerst die Freigabe, dann, ob fibu das Dokument für diese
  Freigabe nennt, ob es dem Mandanten der Freigabe gehört, offen an fibu gebunden ist und Fassung
  und SHA-256 passen. Gefragt wird fibu nach dem einen Beleg (`prueferBelegLesen`) oder Export
  (`prueferExportLesen`); die Listen liefern nur eine Seite, spätere Einträge ergäben sonst 404
  (FP-A3-08). Mandantenname, Belegtitel und Fassung liest die Prüferansicht seit dem 28. Dezember 2026 über drei Datenbankfunktionen (`server/fibu/pruefer-konsole.ts`). Sie antworten
  nur einem aktiven Prüferkonto: Namen für die angefragten, nicht anonymisierten Mandanten,
  Dokumente nur mit offener fibu-Bindung beim angefragten Mandanten. Ob eine Freigabe besteht, weiß
  die Datenbank nicht; das prüft weiter fibu vor jeder Abfrage. Die Adresse eines Archivs trägt deshalb die ID des Exports. Namen kommen aus der
  Konsole, nie aus fibu. Journal, Kontoblatt, Belege und Exporte zeigen je Seite, was fibu liefert
  (100, 2000, 500, 100), dazu Gesamtzahl und Seite, und behalten beim Blättern den Zeitraumfilter;
  Summe und Saldo des Kontoblatts gelten für alle Seiten (FP-A9-08). Ein Konto des Mandanten
  ohne Buchung im Umfang beantwortet fibu wie ein unbekanntes mit 404, weil Nummer und Name nicht zur
  Freigabe gehören; die Seite zeigt „Konto nicht im Umfang“. Trifft nur der Zeitraumfilter keine
  Buchung, liefert fibu ein leeres Kontoblatt; die Seite nennt dann Nummer und Namen und „Im gewählten
  Zeitraum keine Buchungen“ (26. Dezember 2026, `dienstantworten.test.tsx`; bis dahin kam auch zu einem
  Konto außerhalb des Umfangs ein leeres Blatt). Woher der Betrag einer Belegzuordnung stammt, nennt fibu
  (`amountStatus`, 26. Dezember 2026): mit der Buchung erfasst, Betrag der Zeile ohne Steuerangabe,
  Sammelzahlung für mehrere Belege oder nicht bestimmbar. Steuerschlüssel und Steuerregeln stehen in
  Worten daneben. Die Seitentests rendern Antworten, die der
  Vertragstest beim echten Dienst aufzeichnet und vergleicht (zuletzt am 26. Dezember 2026 gegen
  fibu 4dfb2b3).
- **Benutzerverwaltung.** Prüferkonten erscheinen gekennzeichnet, ohne Formulare für Rollen,
  Einzelrechte, Tätigkeiten und Berufsträger-Angaben; die Aktionen weisen solche Änderungen für
  Prüferkonten mit fester Meldung ab, bevor die Datenbank (Trigger) es täte.

### Angezeigter Mandant im Portal (Nachtrag 22. Dezember 2026, K-N01)

Eine Kontaktperson mit mehreren Mandanten wechselt das Profil für die ganze Sitzung. Ein anderer Tab
zeigt danach weiter den früheren Mandanten, seine Aufrufe liefen aber für den neuen.

- **Abgleich.** Jede Aktion unter `/portal/taxone` erhält als erstes Argument den angezeigten
  Mandanten, jede Route liegt unter `/api/portal/taxone/[mandantId]/`. `portalActionGuard` und
  `fibuPortalRoute` vergleichen ihn direkt nach der Sitzung mit deren Mandanten. Bei Abweichung oder
  ohne Wert endet der Aufruf mit der festen Absage „Das Mandantenprofil wurde inzwischen gewechselt“
  (Route: HTTP 409), bevor Daten gelesen, der Upload gepuffert oder fibu gerufen wird. Für wen
  geschrieben wird, bestimmt weiter nur die Sitzung. Öffnet der Browser eine Datei als Seite (PDF,
  Eingangsdatei, Tabelle, auch in der Prüferansicht), erscheint jede Absage als lesbare Seite mit
  demselben Text und Statuscode; andere Abrufe erhalten weiter JSON (23. Dezember 2026,
  `server/fibu/fehlerseite.ts`).
- **Herkunft des Werts.** `_components/ansicht.tsx` ergänzt ihn aus dem Kontext des Portal-Layouts
  (`ShownClientProvider`), also aus derselben Quelle wie der Name in der Seitenleiste. Bei einer
  Navigation nach dem Wechsel rendert Next nur die Seite neu, das Layout bleibt stehen; ein an die
  Seite gebundener Wert passte dann zur Sitzung, aber nicht zum angezeigten Namen.
- **Seite und Layout.** Der Abgleich mit der Sitzung allein genügt nicht: Wechselt die Person im
  anderen Tab wieder zurück, passen Layout und Sitzung zusammen, die Felder der Seite stammen aber
  vom anderen Mandanten und würden beim Speichern übernommen. Jede Seite und das taxone-Layout nennen
  deshalb wie alle Portalseiten das Profil, für das sie gerendert sind (`portalPage`,
  ACCESS-TENANT-RLS-001). Weicht Mandant oder Kontakt vom Portal-Layout ab, steht statt der Seite ein
  Hinweis zum Neuladen, auch bei reinen Listen und bei einem Beleg, den es für das neue Profil nicht
  gibt.
- **Angefangene Stände.** Der Beleg-Editor hält angefangene Eingaben im Browser je Belegart. Öffnet
  die Person das Portal für einen anderen Mandanten oder meldet sie sich ab, räumt das Portal-Layout
  sie weg; offene Editoren in anderen Tabs legen danach nichts mehr ab (`BrowserDataOwner`,
  `LogoutForm`). Ein veralteter Tab räumt nichts weg und liest nichts: Eine Seite, die nicht zu seinem
  Layout passt, zeigt die Ansicht nicht. Eine Seite aus dem Router-Cache (Zurück-Taste) passt zum
  Layout, ist aber älter als der Wechsel. `TaxoneAnsicht` fragt deshalb beim Öffnen, ob ein anderer
  Tab die Angaben übernommen oder geräumt hat (`takenOverByOtherTab`), und zeigt dann ebenfalls den
  Hinweis. Ein schon offener Editor behält seine Eingaben, legt sie aber auch nach einem Rückwechsel
  nicht mehr ab. Solange das andere Profil gilt, lehnt der Server das Speichern ab; `TaxoneEditor`
  rät deshalb, erst im anderen Tab zurückzuwechseln oder sich neu anzumelden und die Seite nicht neu
  zu laden, und nach dem Rückwechsel zum Speichern (Stand 23. Dezember 2026, ungeprüfter Entwurf).
  Die Absage selbst bleibt bis zum nächsten Speichern stehen; sie sagt deshalb, was beim Speichern
  galt. Ist die Anmeldung abgelaufen, leitet der Proxy eine Aktion zur Anmeldeseite um. Die Ansichten
  nennen dann die abgelaufene Anmeldung statt einer abgebrochenen Verbindung. Sie laden danach nicht
  neu (`signedOut`, 27. Dezember 2026): Das führte zur Anmeldeseite, und die Meldung mit dem Ausweg
  über einen anderen Tab wäre weg. Ebenso, wenn die Sitzung auf einem anderen Gerät beendet wurde:
  Dann antwortet das Gate selbst mit `NOT_SIGNED_IN`.
- **Kanzleiseite.** In der Mandantenakte kommt der Mandant aus der Adresse der Seite und ist an die
  Aktionen gebunden; ein Profil gibt es dort nicht.

### Prüferkonten nur mit eigenem Recht (Nachtrag 18. Dezember 2026, E18)

Entscheidung Rey vom 18.12.2026 zu K-R17 (Prüfbericht `docs/reviews/2026-12-17-fibu-abschluss.md`,
„Entscheidungen 18. Dezember 2026“): Prüferkonten legt nur die Leitung an, als Recht, das
Mitgliedern der Konsole zugewiesen wird. Umsetzung (Prüfbericht
`docs/reviews/2026-12-18-pruefer-konten-recht.md`):

- **Recht.** Einzelrecht `FIBU_AUDITOR_MANAGE` („Prüferkonten“, `lib/staff-permissions.ts`,
  Migration `20261218150000_fibu_auditor_manage_permission`). ADMIN und PARTNER haben es wie jedes
  Einzelrecht implizit (`hasStaffPermission`, `ACCESS-STAFF-PERMISSION-001`); die Leitung weist es
  in der Benutzerverwaltung zu (Prüfeintrag `staff.permissions.update`). Es geht nicht in die
  Akteursbestätigung an fibu (`rechte` bleibt aus FIBU_BOOK, FIBU_POST, FIBU_ADMIN).
- **Anlegen.** `_aktionen/prueferzugang.ts` prüft nach der Planung: Gibt es zur Adresse kein
  Prüferkonto, verlangt die Aktion zusätzlich `FIBU_AUDITOR_MANAGE` und bricht sonst vor fibu ab
  (die erneute Anmeldung bleibt offen). Eine Freigabe für ein vorhandenes, aktives Prüferkonto
  braucht weiter nur „verwalten“. Das Formular sagt ohne das Recht, dass nur vorhandene Konten
  gehen; mit dem Recht verweist es auf die Prüferkonten-Verwaltung.
- **Sperren, Entsperren, Zugang neu.** Nur in der Prüferkonten-Verwaltung
  (`/staff/prueferkonten`, `server/fibu/prueferkonto-verwaltung.ts`): Gate `requirePermission`,
  ohne das Recht „Seite nicht gefunden“ und kein Menüpunkt, ohne Modul-Gate (gesperrt werden muss auch bei
  ausgeschaltetem Modul). Sperren beendet die Sitzungen. Zugang neu vergeben erzeugt ein neues
  erstes Passwort (einmal angezeigt, nie gespeichert oder protokolliert), setzt den zweiten Faktor
  und den Sperrzähler zurück und beendet die Sitzungen; der Aktivstatus bleibt. Prüfeinträge
  `fibu.auditor.account_deactivate`, `…_activate`, `…_reset`. Die Liste zeigt alle Prüferkonten,
  auch gesperrte (bis zum 28. Dezember 2026 höchstens 500). Die Kontoaktionen der
  Benutzerverwaltung (Aktiv-Status, Passwort, 2FA, Hardware-Wiederherstellung) weisen Prüferkonten
  ab; die Seite zeigt Status und Verweis.
- **Datenbank.** Trigger `staff_user_auditor_account_guard` (Migration
  `20261218150100_staff_auditor_account_guard`): Anlegen, Ändern und Löschen eines Prüferkontos
  durch einen Staff-Akteur nur mit dem Recht (`app.expansion_staff_permission`, ADMIN und PARTNER
  implizit, aktiver Akteur im Tenant des Kontexts). Die eigene Zeile darf ein Konto ohne das Recht
  ändern (Anmeldung), aber nicht Status, Name, Adresse oder Tenant. Ohne Akteurskontext (Owner:
  Anmeldung, Sperrzähler, CLI, Seeds) und als Systemakteur gilt er nicht; jeder andere Akteur wird
  abgewiesen. Ungeprüfter Entwurf (29. Dezember 2026): Die Policies engen das weiter ein. Ein
  Prüferkonto sieht nur die eigene Zeile, der Systemprozess ändert kein Konto, und über die
  App-Rolle löscht niemand eines. Am eigenen Konto ändert es nur Kennwort, zweiten Faktor und
  Anzeige (`ACCESS-STAFF-PERMISSION-001`).
- **Übergang.** Die Migration vergibt das Recht niemandem. ADMIN und PARTNER verlieren nichts.
  Personen nur mit FIBU_ADMIN legen keine neuen Prüferkonten mehr an (Zweck von E18); die Leitung
  weist ihnen das Recht bei Bedarf zu.

Ungeprüfter Entwurf (28. Dezember 2026): Ein Akteur ohne Mandantenbezug entsteht nur mit
ausdrücklichem `mandantId: null`. Fehlt der Wert, etwa weil eine Server Action ihn nicht
erhalten hat, wird er wie ein fremder Mandant behandelt und abgewiesen.

### Schlüssel je Aufrufer (Nachtrag 29. Dezember 2026)

Ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen. Bis dahin durfte jeder Schlüssel der
Konsole jede Akteursart bestätigen. Jetzt trägt fibu zu jedem Schlüssel den Aufrufer und die
Akteursarten ein: `KANZLEI`, `PRUEFER` und `SYSTEM` für die Kanzlei, `MANDANT` allein für das Portal.
Wer nur den Schlüssel des Portals hat, kann sich damit nicht als Kanzleiperson, Prüfer oder Systemakteur
ausgeben (`vertrag-dienst.test.ts`, „Zugang je Aufrufer“).

## Bekannte Abweichungen und Grenzen

- Der Schlüssel des Portals ist nicht an einen Mandanten gebunden. Wer ihn hat, kann Kontakte jedes
  Mandanten bestätigen. Dagegen schützt nur, dass das Portal den Mandanten aus der Sitzung nimmt.
- Konflikt (gemeldet, nicht aufgelöst; Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`):
  Die Entscheidungstabelle sagt für „Aufruf scheitert nach dem Einlösen“, die Transaktion rolle
  zurück und die Bestätigung bleibe offen. `server/fibu/aktion.ts` löst die Bestätigung in der
  Transaktion vor dem Dienstaufruf ein; scheitert danach der Aufruf (Ausfall, Ablehnung), bleibt
  sie verbraucht und die Person bestätigt neu. Offen bleibt sie nur, wenn schon die Transaktion
  scheitert (etwa die Vorbereitung). Welche Fassung gilt, ist zu entscheiden.
- Scheitert das Anlegen des Prüferkontos nach der Annahme durch fibu (etwa dieselbe Adresse
  gleichzeitig vergeben), verweist die Freigabe auf eine Konto-ID ohne Konto; niemand kann sich
  damit anmelden, die Seite zeigt „Prüferkonto fehlt“, und die Kanzlei widerruft die Freigabe.
- Die Sichtgrenze der Prüferansicht folgt den Antworten von fibu, bis auf das leere Kontoblatt
  (oben). Den Satz „bei ausgeschaltetem Modul Kein Zugriff statt 404“ hat die Entscheidung E3
  überholt: Die Prüferseiten antworten dann mit 404 (`seite.test.ts`).
- Die Schlüssel der kritischen Aktionen kommen aus dem vendorten Vertrag; `FIBU_AUDITOR_GRANT`
  nennt dort zusätzlich `FIBU-AUDITOR-ACCESS-001` (Abweichung vom Quellstand, der Vertrag gilt).
- Auslegung von E18 (gemeldet, nicht bestätigt): „Nur die Leitung“ ist als ADMIN und PARTNER
  umgesetzt, die das Recht wie jedes Einzelrecht implizit haben (`ACCESS-STAFF-PERMISSION-001`:
  ADMIN/PARTNER sind nicht nach Einzelrechten beschränkbar). Sollte auch die Leitung das Recht
  ausdrücklich zugewiesen brauchen, widerspräche das dieser Regel; dann wären Regel, Rechtsprüfung
  in Anwendung und Datenbank und eine Übergangsvergabe an die bisherige Leitung anzupassen.
- Löschen gibt es für Prüferkonten (wie für Konten der Kanzlei) nicht, nur Sperren; der Trigger
  deckt ein späteres Löschen trotzdem ab. Name und Adresse eines Prüferkontos lassen sich nicht
  ändern. „Zugang neu vergeben“ verlangt wie der Passwort-Reset der Benutzerverwaltung keine
  erneute Anmeldung.

## Fachliche Prüffragen

- Abbildung der Einzelrechte auf `rechte` und `ltg`, die Bedingungen für Prüferkonten und die
  Behandlung anonymisierter Mandanten sind durch einen Berufsträger zu bestätigen.
- Genügt es, dass Prüferkonten nur aus Personenlisten, Auswahlen und Empfängermengen
  herausfallen, oder sind sie auch in Mengengerüsten (Verfahrensdokumentation) getrennt
  auszuweisen?
- E18: Ist die Leitung (ADMIN, PARTNER) ohne ausdrückliche Zuweisung berechtigt, Prüferkonten zu
  verwalten, und soll „Zugang neu vergeben“ eine erneute Anmeldung verlangen?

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
widerrufene Freigabe, Dokument außerhalb des Umfangs, andere Fassung). `ansicht-db.test.tsx` und
`datei-db.test.ts` führen Ansicht und Download mit der App-Rolle gegen PostgreSQL aus, auch mit
einer Probe, die Prüferkonten Mandanten, Dokumente und Bindungen in der Datenbank verbirgt; fibu ist
dort eine Attrappe. Weiter prüfen
`fibu-pruefer-page-authz.test.ts`, `fibu-route-authz.test.ts`, `fibu-pruefer-staff-api.test.ts`
und `protected-layouts.test.tsx` Einstiege, Umleitung und Abweisung unter `/api/staff`.
`step-up-dialog.test.tsx` prüft Dialog und genau eine Wiederholung, `account-actions.test.ts`
die Abweisung von Rollen und Rechten für Prüferkonten. `personenlisten-nur-personal.test.ts`
(Struktur-Guard) und `nur-personal-db.test.ts` (PostgreSQL) prüfen den Ausschluss aus
Personenlisten. Die taxone-Tests prüfen Sichten, Fragen und Aktionen beider Bereiche,
`25-fibu.spec.ts` den Ablauf im Browser gegen den echten Dienst.

Seit K-N01: `profilwechsel.test.ts` ruft jede exportierte Aktion unter `/portal/taxone` mit dem
echten Gate auf (anderer Mandant, kein Wert, leerer Wert, nur die Eingabe: feste Absage ohne
Transaktion, Schreiblimit und Dienstaufruf); die Liste entsteht aus dem Verzeichnis. `seiten.test.tsx`
prüft für alle Seiten des Verzeichnisses, dass jede Aktion den angezeigten Mandanten nennt und dass
eine für einen anderen Mandanten gerenderte Seite nur den Hinweis zeigt; `ansicht.test.tsx` dasselbe
mit der echten Oberfläche samt Adressen, Absage im Editor und angefangenen Ständen zweier Tabs.
`shown-client-page.test.tsx` verlangt `portalPage` auch für jede Seite und das Layout von taxone. Die
Routentests prüfen 409 ohne Abruf und ohne Ablage, `fibu-route-authz.test.ts` den Mandanten im Pfad
jeder Route.

Seit E18: `staff-auditor-account-guard.test.ts` (packages/db) prüft den Trigger gegen PostgreSQL
über die App-Rolle mit Gegenproben (ohne Recht auch mit FIBU_ADMIN, inaktiver Akteur, Akteur eines
anderen Tenants, Prüferkonto, Portal-Kontakt abgewiesen; Recht, ADMIN, PARTNER erlaubt; eigenes
Kennwort ja, eigener Status nein; Owner erlaubt, Systemakteur nicht; Löschen für niemanden).
`prueferkonto-verwaltung-db.test.ts` prüft dieselbe Grenze über die Funktionen der Anwendung
(Anlegen nach der Freigabe, Sperren, Zugang neu, Prüfeinträge), `prueferkonto-verwaltung.test.ts`
die Funktionen ohne Datenbank, `prueferkonten/__tests__` Gate, Seite (notFound() ohne Recht),
Eingaben und den offenen Ausgang nach einem Verbindungsabbruch, `aktionen-prueferzugang.test.ts` das Anlegen nur mit dem Recht und die Gegenproben,
`account-actions.test.ts` die Abweisung von Prüferkonten in den Kontoaktionen der
Benutzerverwaltung, `vorbelegungen-formulare.test.tsx` den Hinweis im Formular,
`navigation-registry.test.ts` den Menüpunkt und `29-prueferkonten.spec.ts` Zuweisung, Sperren und
Zugang neu im Browser.
