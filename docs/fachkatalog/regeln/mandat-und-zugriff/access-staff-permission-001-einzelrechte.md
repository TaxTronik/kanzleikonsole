---
id: ACCESS-STAFF-PERMISSION-001
title: Aktionsrechte getrennt vom Mandantenzugriff prüfen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    ADMIN und PARTNER besitzen die definierten Einzelrechte implizit. Andere
    Mitarbeiter benötigen den ausdrücklichen Grant; das Aktionsrecht wird
    zusätzlich und unabhängig von einem etwaigen Mandantenzugriff geprüft.
    Seit E18 verlangt die Verwaltung von Prüferkonten das Einzelrecht
    FIBU_AUDITOR_MANAGE (FIBU-AKTEUR-001), in der Anwendung und per Trigger
    in der Datenbank. Rollen, Einzelrechte und Kontodaten schützt die Datenbank
    seit dem 29. Dezember 2026 nach denselben Regeln wie die Benutzerverwaltung.
sources:
  - kind: product_documentation
    citation: Fachkatalog-Inventur, Einzelrechte und getrennte Gates
    path: docs/fachkatalog/SCOPE.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Technische Modulbeschreibung Zugriffsschutz und Benutzerverwaltung
    path: docs/development/module/zugriffsschutz.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: Art. 32 Abs. 1 und 4 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/server/auth/rbac.ts
  - apps/web/src/server/actions/staff-action.ts
  - apps/web/src/lib/staff-permissions.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260901000000_portal_inbox_enums/migration.sql
  - packages/db/prisma/migrations/20260901006000_portal_inbox_resume_and_routing/migration.sql
  - packages/db/prisma/migrations/20260901007000_portal_inbox_assignee_refresh/migration.sql
  - apps/web/src/app/staff/(protected)/admin/users/actions.ts
  - apps/web/src/app/staff/(protected)/admin/users/page.tsx
  - apps/web/src/server/gwg/professional-review.ts
  - apps/web/src/server/actions/action-runner.ts
  - packages/db/prisma/migrations/20261218150000_fibu_auditor_manage_permission/migration.sql
  - 'apps/web/src/app/staff/(protected)/prueferkonten/actions.ts'
  - apps/web/src/server/clients/create.ts
  - apps/web/src/server/risk/prompt-templates.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-composer.tsx
  - packages/db/prisma/migrations/20261229200300_personal_rechte_einstellungen/migration.sql
  - packages/db/prisma/migrations/20261229200000_kanzleitabellen_policies/migration.sql
  - packages/db/prisma/sql/functions/app.staff_is_admin().sql
  - packages/db/prisma/sql/functions/app.staff_guard_account_columns().sql
test_refs:
  - packages/db/src/__tests__/personal-und-kanzlei-rls.test.ts
  - packages/db/src/__tests__/staff-auditor-account-guard.test.ts
  - apps/web/src/server/documents/__tests__/delivery.test.ts
  - apps/web/src/server/auth/__tests__/rbac.test.ts
  - apps/web/src/server/actions/__tests__/staff-action.test.ts
  - apps/web/src/server/actions/__tests__/staff-action-policy.property.test.ts
  - apps/web/src/app/staff/(protected)/admin/users/__tests__/account-actions.test.ts
  - apps/e2e/tests/12-accessibility.spec.ts
  - apps/web/src/server/gwg/__tests__/professional-review.test.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - apps/web/src/server/inbox/__tests__/staff-assignment-db.test.ts
  - apps/web/src/server/actions/__tests__/action-runner.test.ts
  - 'apps/web/src/app/staff/(protected)/prueferkonten/__tests__/actions.test.ts'
  - apps/web/src/lib/__tests__/staff-permissions.test.ts
  - apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts
  - apps/web/src/server/risk/__tests__/prompt-templates-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/prompt-vorlagen-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/operator-injection.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/eingabegrenzen.test.tsx
feature_refs:
  - FEATURES.md
  - docs/development/module/zugriffsschutz.md
related_rules:
  - ACCESS-CLIENT-MODE-001
  - ACCESS-TENANT-RLS-001
  - PORTAL-INBOX-SUBMISSION-001
tags:
  - rbac
  - einzelrechte
  - least-privilege
---

# ACCESS-STAFF-PERMISSION-001 — Aktionsrechte getrennt vom Mandantenzugriff prüfen

## Kurzfassung

Ein sichtbarer Mandant allein berechtigt nicht automatisch zu jeder Aktion.
TaxTronik prüft für die dafür eingerichteten Funktionen zusätzlich ein
Einzelrecht. ADMIN und PARTNER haben diese Rechte implizit; andere Mitarbeiter
benötigen einen expliziten Grant.

## Wann gilt die Regel?

Die Regel gilt nur für Actions, die über `staffActionGuard` oder `withStaff`
ein `requirePermission` verlangen. Der aktuelle Katalog umfasst
`CLIENT_CREATE`, `INVOICE_MANAGE`, `INVOICE_SEND`, `ABSENCE_DECIDE`,
`PAYROLL_MANAGE`, `INBOUND_MAIL_MANAGE`, `PORTAL_INBOX_MANAGE` und seit E18
`FIBU_AUDITOR_MANAGE` (Prüferkonten, `FIBU-AKTEUR-001`). Die fibu-Rechte
`FIBU_BOOK`, `FIBU_POST` und `FIBU_ADMIN` stehen in derselben Liste, wirken aber
über die Akteursbestätigung an fibu (`FIBU-AKTEUR-001`), nicht über
`requirePermission`. Andere Funktionen folgen Rollen-, Mandanten- oder
modulspezifischen Gates.

## Benötigte Angaben

- authentifizierte, aktive Staff-Session
- Rollen der Person
- aktuell geladene Grants
- für die Action verlangtes Einzelrecht
- gegebenenfalls zusätzlich Mandantenzugriff und Modulstatus

## Entscheidungslogik

| Wenn                                         | Dann                                          | Begründung                           |
| -------------------------------------------- | --------------------------------------------- | ------------------------------------ |
| keine Staff-Session                          | Action verweigern                             | Authentifizierung fehlt              |
| ADMIN oder PARTNER                           | definiertes Einzelrecht implizit erfüllen     | produktseitiges Rollenmodell         |
| sonstiger Mitarbeiter mit passendem Grant    | Permission-Gate passieren                     | ausdrücklich delegiertes Recht       |
| sonstiger Mitarbeiter ohne Grant             | Action verweigern                             | Least-Privilege im definierten Scope |
| Permission vorhanden, Mandantenzugriff fehlt | mandantengebundene Action trotzdem verweigern | getrennte, kumulative Gates          |
| Modul ist OFF                                | Action unabhängig vom Grant verweigern        | Betriebsmodus hat Vorrang            |

## Ausnahmen und Grenzfälle

Nicht jede Produktaktion besitzt ein Einzelrecht; das Modell ist keine
vollständige Berechtigungsmatrix. Ein Grant sagt nichts über fachliche
Qualifikation, interne Zeichnungsbefugnis oder Vier-Augen-Anforderungen aus.
ADMIN/PARTNER können nicht nach Einzelrechten eingeschränkt werden.

Die separat gepflegte Berufsträgerqualifikation (`isProfessional`) vergibt keine
ADMIN-/PARTNER-Rolle, kein Einzelrecht und keinen Zugang zum zentralen Audit-Log.
Die optionale DATEV-Beraternummer ist Text für die interne Zuordnung (führende
Nullen bleiben erhalten); sie ist kein Befugnisnachweis und wird nicht mit DATEV
synchronisiert. Doppelte Nummern sind zulässig.

## Beispiele

### Normalfall

Ein EMPLOYEE darf einen nicht vertraulichen Mandanten im OPEN-Modus sehen und
besitzt `INVOICE_MANAGE`. Die Rechnungsbearbeitung ist erlaubt; ein Versand
bleibt ohne `INVOICE_SEND` gesperrt.

### Grenzfall

Eine Person besitzt `CLIENT_CREATE`, hat aber keinen Zugriff auf einen bereits
vertraulichen Mandanten. Das Einzelrecht ersetzt das Objekt-Gate nicht.

## Umsetzung in TaxTronik

`staff-permissions.ts` ist die typisierte Liste der Einzelrechte (seit E18
elf; die frühere Angabe „sieben“ galt nur bis zu den drei fibu-Rechten aus F5).
`hasStaffPermission` implementiert den Rollen-Override und den Grant-Check.
`staffActionGuard` kombiniert Session, optionale Adminanforderung,
Einzelrecht und Modulstatus; mandantengebundene Actions müssen anschließend
zusätzlich das Client-Gate aufrufen.

ADMIN/PARTNER pflegen Qualifikation und Beraternummer in der Benutzerverwaltung;
die bestehende Einschränkung für PARTNER bei ADMIN-Zielkonten gilt weiter.
Ein Entzug widerruft Sitzungen, lässt bestehende Mandatszuordnungen und frühere
Freigaben erhalten und zeigt Mandate ohne verfügbaren qualifizierten Berufsträger.
Neue Berufsträgerzuordnungen verlangen einen aktiven qualifizierten Mitarbeiter
mit gültiger Staff-Rolle. Die GwG-Entscheidung liest diese Voraussetzungen samt
Mandatszuordnung erneut aus der Datenbank; eine alte Session genügt nicht.

Der aufklappbare Hinweis „Zuordnungen prüfen“ und seine Mandatslinks haben
mindestens 24 Pixel hohe Klickflächen. Dies ist eine Layoutkorrektur für die
Bedienbarkeit; Auswahl der betroffenen Mandate, Qualifikationsprüfung und
Freigabesperren bleiben unverändert. Der Accessibility-Test prüft die
Benutzerverwaltung einschließlich dieser Bedienelemente.

Bei der Migration wird die Qualifikation ausschließlich aus bereits ausdrücklich
als `BERUFSTRAEGER` gespeicherten Mandatszuordnungen übernommen, auch bei inaktiven
Konten, ohne diese zu aktivieren. Die Herkunft `legacy` bleibt sichtbar bis zur
manuellen Bestätigung. Dies ist keine berufliche Zulassungsprüfung.

Der sichere Mandantenposteingang verlangt `PORTAL_INBOX_MANAGE` zusätzlich zum
aktuellen Mandantenzugriff. Das Recht schützt Liste, Detail, Zuweisung,
Antworten, Entscheidungen und Downloads. Es wird Bestandsmitarbeitern nicht
automatisch erteilt; ADMIN/PARTNER erfüllen es im bestehenden Rollenmodell
implizit. Ein Entzug blendet auch vorhandene Inbox-Notifications sofort aus.
Verliert eine Person durch Deaktivieren, Rollen- oder Rechteentzug den Zugriff,
gehen ihre offenen Verläufe unmittelbar nach dem gespeicherten Entzug in den
Teamkorb (`PORTAL-INBOX-SUBMISSION-001`).

Prüferkonten (E18, Entscheidung vom 18.12.2026; `FIBU-AKTEUR-001`) verwaltet nur,
wer `FIBU_AUDITOR_MANAGE` hat: neue Prüferkonten beim Erteilen eines
Prüferzugangs, Sperren, Entsperren und „Zugang neu vergeben“ unter
`/staff/prueferkonten` (ohne das Recht „Seite nicht gefunden“ und kein Menüpunkt). Das Recht wird
Bestandsmitarbeitern nicht automatisch erteilt, auch nicht Personen mit
`FIBU_ADMIN`; ADMIN/PARTNER erfüllen es implizit. Die Datenbank prüft es
zusätzlich (Trigger `staff_user_auditor_account_guard` über
`app.expansion_staff_permission`, dieselbe Implizit-Regel).

Ungeprüfter Entwurf (Entscheidung der Kanzlei vom 28. Dezember 2026): Prompt-Vorlagen
der externen Recherche gelten kanzleiweit. Anlegen kann sie, wer eine Subsumtion
bearbeiten darf; nutzen auch, wem dort nur eine Markierung zugewiesen ist. Löschen
kann eine Vorlage nur, wer sie angelegt hat, sonst Admin oder Partner. Das
Schreibrecht am gerade geöffneten Mandanten spielt dafür keine Rolle, ein eigenes
Einzelrecht gibt es nicht. Die Entscheidung nannte nur „Admin“; dass Partner
eingeschlossen sind, folgt der sonst geltenden Gleichstellung beider Rollen und ist
von der Kanzlei noch zu bestätigen. Die Datenbank prüft Urheberschaft und Rolle beim
Löschen ebenfalls.

### Rollen, Rechte und Konten in der Datenbank (Nachtrag 29. Dezember 2026)

Ungeprüfter Entwurf. Bis dahin prüfte nur die Anwendung, wer Rollen, Einzelrechte und Konten
ändert. Die Datenbank hielt allein die Mindestzahl an ADMIN, die Kontoart und die Verwaltung
der Prüferkonten fest. Jetzt gilt dort:

| Vorgang                                                 | Erlaubt für                                                                             |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Rolle oder Einzelrecht erteilen, entziehen              | Leitung, nie am eigenen Konto; die Rolle ADMIN erteilt nur ein ADMIN                    |
| Konto anlegen                                           | Leitung; Prüferkonten auch mit `FIBU_AUDITOR_MANAGE`                                    |
| eigenes Konto                                           | Kennwort, zweiter Faktor, Anzeige, Dashboard und Hinweise; alles Übrige nur als Leitung |
| fremdes Konto ändern, sperren, entsperren               | Leitung; ein ADMIN-Konto nur ein ADMIN                                                  |
| Kennwort oder zweiten Faktor eines PARTNER zurücksetzen | ADMIN                                                                                   |
| Kennwort oder zweiten Faktor eines ADMIN zurücksetzen   | niemand über die Anwendung, nur die Administrations-CLI                                 |
| Konto löschen                                           | niemand                                                                                 |

Ein gesperrtes Konto ändert auch sich selbst nicht mehr. Welche Spalten eine Person am
eigenen Konto ändern darf, zählt `app.staff_guard_account_columns` einzeln auf; eine neue
Spalte ist dort zunächst gesperrt. Eine Policy sieht beim Ändern nur die neue Zeile,
deshalb prüft diesen Teil ein Trigger. Ohne handelnde Person (Anmeldung,
Administrations-CLI, Worker) greift er nicht; dort schreibt der Eigentümer.

Einstellungen der Kanzlei (`tenant_setting`) ändern die Leitung und der Systemprozess. Jede
Person schreibt daneben nur den Zeitpunkt ihres letzten Nachrichtenabrufs. Eine Einstellung
behält ihren Schlüssel; sonst ließe sich der Zugriffsmodus durch Umbenennen aufheben. Ein
Prüferkonto liest nur, welche Module laufen.

## Bekannte Abweichungen und Grenzen

Die Implementierung ist im definierten Modell konsistent. Neue
Rechte werden Bestandsmitarbeitern nicht automatisch zugewiesen. Die Tests
belegen die Guard-Logik, nicht die
fachliche Angemessenheit jeder Rechtezuordnung oder die Vollständigkeit aller
Call-Sites.

## Fachliche Prüffragen

- Welche Funktionen benötigen zusätzliche Einzelrechte oder Vier-Augen-Gates?
- Sollen ADMIN/PARTNER in bestimmten Bereichen ebenfalls explizit beschränkbar sein?
- Wer darf Grants vergeben und in welchem Turnus werden sie rezertifiziert?
- Ist die Kombination aus Rolle, Grant, Mandantenzugriff und Modulstatus verständlich dokumentiert?
- Darf ein PARTNER am eigenen Konto alles außer Rollen und Rechten ändern, auch die
  Berufsträgerqualifikation? So ist es umgesetzt; von der Kanzlei noch zu bestätigen.

## Technische Nachweise

Die Unit- und Property-Tests belegen die Wahrheitstabelle für Session,
Adminanforderung und Permission. RBAC-Tests belegen implizite Rechte und den
fail-closed-Fall ohne Session oder Grant. Sie prüfen keine vollständige
rollenfachliche Rezertifizierung.

`personal-und-kanzlei-rls.test.ts` führt die Vorgänge der Tabelle mit der App-Rolle direkt in
PostgreSQL aus und probiert jede Spalte des eigenen Kontos einzeln.
