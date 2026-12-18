# Prüferkonten nur mit eigenem Recht (E18, K-R17), am 18. Dezember 2026

Auftrag der Koordination nach Reys Entscheidung vom 18.12.2026 zu K-R17
([Abschlussbericht F8](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026)):
„Prüferkonten legt nur die Leitung an. Rey will das als Rolle, die Mitgliedern der Konsole
zugewiesen wird.“ Anlegen, Ändern, Sperren und Löschen von Prüferkonten darf nur, wer eine eigene,
zuweisbare Berechtigung hat; die Leitung weist sie zu. Begrenzter Auftrag: nur diese Umsetzung.
Keine Regel ist freigegeben, kein `approved`, `reviewer`, `reviewed_at` oder
`reviewed_content_hash`; das neue Verhalten steht als ungeprüfter Entwurf in den Regeln
`FIBU-AKTEUR-001` und `ACCESS-STAFF-PERMISSION-001`. Demodaten nur mit Platzhalternamen.

- **Geprüfter Stand:** Konsole `main` `aaa4a5e6`, Branch `claude/awesome-galileo-774757`.
- **Gelesen:** `AGENTS.md`; im Abschlussbericht K-R17 (Offen: Rey), K-07, K-11, K-19, K-20,
  K-27, K-T07 und „Entscheidungen 18. Dezember 2026“; die Regeln `FIBU-AKTEUR-001`,
  `ACCESS-STAFF-PERMISSION-001` und `ACCESS-CLIENT-MODE-001` vollständig; die Übergabe des
  Prüferzugangs (Notizordner der Sitzungen).

## Übernommene Punkte

| Punkt                   | Inhalt                                                                                                                         | Herkunft                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| K-R17 (E18)             | `FIBU_ADMIN` legt Prüferkonten an; Entscheidung: nur die Leitung, als zuweisbare Rolle                                         | [Abschluss, Offen: Rey](2026-12-17-fibu-abschluss.md#offen-rey), [Entscheidungen](2026-12-17-fibu-abschluss.md#entscheidungen-18-dezember-2026) |
| K-20 (Regression)       | Prüferkonto: Anlage und erstes Passwort in der Konsole; Regressionstests erneut ausführen                                      | [Abschluss, erledigt](2026-12-17-fibu-abschluss.md#erledigt-durch-spätere-wellen), F6                                                           |
| K-07 (Regression)       | Prüferkonten in keiner Personenliste (`NUR_PERSONAL`); Regressionstests erneut ausführen                                       | ebenda                                                                                                                                          |
| K-T07 (nur abgeglichen) | Prüferzugang, Rest: Erklärungs-Snapshots, Passwortwechsel durch den Prüfer, Rate-Limit, Kontoereignisse, keine eigene E2E-Spec | [Abschluss, Offen: Technik](2026-12-17-fibu-abschluss.md#offen-technik)                                                                         |

## Ist-Stand vor der Änderung (Befund)

- **Rollen und Rechte.** Rollen sind das Enum `staff_role` (`ADMIN`, `PARTNER`, `EMPLOYEE`),
  Tabelle `staff_role`; Einzelrechte das Enum `staff_permission_name`, Tabelle
  `staff_permission`, Liste in `apps/web/src/lib/staff-permissions.ts`. ADMIN und PARTNER haben
  jedes Einzelrecht implizit (`hasStaffPermission`, `app.expansion_staff_permission`).
- **„Leitung“** ist im System ADMIN oder PARTNER (`isStaffAdmin`, in der Akteursbestätigung
  `ltg`). Rollen und Einzelrechte vergibt nur sie (`requireAdmin` in der Benutzerverwaltung).
- **Anlegen.** Ein Prüferkonto entstand nur über `prueferfreigabeErteilenAction` (Mandant,
  Finanzbuchführung, Prüfung), wenn die Akteursbestätigung das fibu-Recht „verwalten“ trug, also
  mit `FIBU_ADMIN` – auch für Mitarbeiter ohne Leitungsrolle. **Ursache von K-R17:** Die Aktion
  prüfte nur das fibu-Recht für die Freigabe, nicht ein eigenes Recht für das Anmeldekonto.
- **Sperren und Zurücksetzen.** Nur in der Benutzerverwaltung (`setActiveAction`,
  `resetPasswordAction`, `resetTotpAction`, Hardware-Wiederherstellung), alle `requireAdmin`.
  Rollen, Rechte, Berufsträger-Angaben und Tätigkeiten weist `NUR_PERSONAL` für Prüferkonten ab.
- **Ändern von Name oder Adresse, Löschen:** Gibt es für kein Konto (auch nicht für Personen der
  Kanzlei); Konten werden gesperrt.
- **Datenbank.** `staff_user` hat nur die Tenant-Policy; die App-Rolle darf `INSERT`, `UPDATE`
  und `DELETE`. Für Prüferkonten gab es nur die Schranken gegen Rollen und Rechte und die
  unveränderliche Kontoart.

**Weitere Einstiegspunkte gesucht** (`AGENTS.md`, Punkt 2), alle Schreibwege auf `staff_user`:
Freigabe-Aktion (Anlegen), Kontoaktionen der Benutzerverwaltung (Aktiv-Status, Passwort, 2FA,
Hardware), Rollen/Rechte/Profil/Tätigkeiten (schon `NUR_PERSONAL`), Profilseite und
Darstellungsoptionen (nur eigene Zeile; Prüferkonten haben keine Staff-Sitzung), Anmeldung, TOTP-
Einrichtung und Sperrzähler (Owner ohne Akteur oder eigene Zeile), Break-glass-CLI und
`reset-admin-password` (Systemakteur bzw. Owner, nur ADMIN-Konten), Seeds (Owner). Keine
API-Route unter `/api/staff` und kein Worker-Job schreibt `staff_user`.

## Umsetzung

- **Recht** `FIBU_AUDITOR_MANAGE` („Prüferkonten anlegen, sperren und Zugang neu vergeben“,
  Kurzform „Prüferkonten“), Migration `20261218150000_fibu_auditor_manage_permission` (nur der
  Enum-Wert, eigene Migration wie bei den fibu-Rechten). Name nach dem Schema der Einzelrechte
  (`…_MANAGE`, Präfix `FIBU_` wie die Kontoart `FIBU_AUDITOR`). Die Chip-Leiste der
  Benutzerverwaltung zeigt es automatisch; Vergabe auditiert als `staff.permissions.update`.
- **Anlegen** (`_aktionen/prueferzugang.ts`): Nach der Planung verlangt ein **neues** Konto
  zusätzlich das Recht, sonst Abbruch vor fibu (`FORBIDDEN`, die erneute Anmeldung bleibt offen).
  Eine Freigabe für ein vorhandenes, aktives Prüferkonto braucht weiter nur „verwalten“. Das
  Formular sagt ohne das Recht, dass nur vorhandene Konten gehen, und verweist mit dem Recht auf
  die Verwaltung.
- **Prüferkonten-Verwaltung** `/staff/prueferkonten` (`server/fibu/prueferkonto-verwaltung.ts`,
  Seite, Aktionen, Client-Komponente): Liste der Prüferkonten des Tenants; Sperren (mit
  Nachfrage, beendet Sitzungen), Entsperren, Zugang neu vergeben (neues erstes Passwort einmal
  angezeigt, zweiter Faktor und Sperrzähler zurückgesetzt, Sitzungen beendet). Gate
  `requirePermission: 'FIBU_AUDITOR_MANAGE'`; die Seite ruft ohne das Recht `notFound()`, die
  Navigation zeigt den Eintrag nur mit dem Recht und konfiguriertem fibu (Gruppe
  „Kanzleiorganisation“, nicht „Administration“, die nur die Leitung sieht). Bewusst nicht unter
  `/staff/admin` (dort erzwingt `staff-page-authz.test.ts` den Admin-Guard) und ohne Modul-Gate:
  Gesperrt werden muss auch bei ausgeschaltetem Modul.
- **Benutzerverwaltung:** Prüferkonten mit Status und Verweis statt Kontoformularen; die
  Kontoaktionen weisen Prüferkonten ab (`CONFLICT`, fester Text), bevor sie schreiben, Sitzungen
  beenden oder bcrypt rechnen. Damit gibt es für jede Änderung eines Prüferkontos genau einen Weg
  mit genau einem Recht.
- **Datenbank:** Trigger `staff_user_auditor_account_guard` (Migration
  `20261218150100_staff_auditor_account_guard`, Funktion `app.staff_guard_auditor_account`,
  `SECURITY DEFINER`, Regelname in `DETAIL`): Anlegen, Ändern und Löschen eines Prüferkontos durch
  einen Staff-Akteur nur mit dem Recht (`app.expansion_staff_permission`: aktiver Akteur im
  Tenant des Kontexts, ADMIN/PARTNER implizit). Die eigene Zeile darf ohne Recht geändert werden
  (Anmeldung), nicht aber Status, Name, Adresse oder Tenant. Ohne Akteurskontext (Owner:
  Anmeldung, Sperrzähler, CLI, Seeds) und als Systemakteur gilt er nicht (Muster
  `staff_role_recovery_floor`); jeder andere Akteur, etwa ein Portal-Kontakt, wird abgewiesen.
  Kanonische Quellen unter `packages/db/prisma/sql/` per `db:sql:dump`.
- **Audit:** `fibu.auditor.account_deactivate`, `fibu.auditor.account_activate`,
  `fibu.auditor.account_reset` (Labels in `server/audit/labels.ts`), ohne Passwort; das Anlegen
  bleibt `fibu.auditor.account_create`.
- **Übergang bestehender Instanzen:** Die Migration vergibt das Recht niemandem. ADMIN und
  PARTNER verlieren nichts (implizit). Personen nur mit `FIBU_ADMIN` legen keine neuen
  Prüferkonten mehr an – das ist der Zweck von E18; Freigaben an vorhandene Prüferkonten erteilen
  sie weiter. Das steht im `CHANGELOG.md` unter „Geändert“ als Update-Hinweis, in der
  Anwenderdoku (Administration) und im Formular selbst. Vorhandene Prüferkonten bleiben
  unverändert.
- **Fachkatalog:** `FIBU-AKTEUR-001` (Zusammenfassung, Entscheidungstabelle, Abschnitt
  „Prüferkonten nur mit eigenem Recht“, Grenzen, Prüffragen, Nachweise, Verweise) und
  `ACCESS-STAFF-PERMISSION-001` (Katalog der Rechte, Umsetzung, Verweise); beide bleiben
  `unreviewed`. Keine neue Regel.

## Konflikte und Auslegungen (gemeldet, nicht still aufgelöst)

1. **„Nur die Leitung“ als implizites Recht.** Umgesetzt ist: ADMIN und PARTNER haben
   `FIBU_AUDITOR_MANAGE` wie jedes Einzelrecht implizit und weisen es Mitgliedern zu. Die andere
   Lesart – auch die Leitung braucht die ausdrückliche Zuweisung – widerspräche
   `ACCESS-STAFF-PERMISSION-001` („ADMIN/PARTNER können nicht nach Einzelrechten eingeschränkt
   werden“), der Benutzerverwaltung (Leitung ohne Rechte-Chips, eigene Rechte nicht änderbar) und
   der Akteursbestätigung. Sie bräuchte eine Übergangsvergabe an die bisherige Leitung.
   **Bestätigung durch Rey offen.**
2. **`FIBU_ADMIN`-Mitarbeiter verlieren das Anlegen** (gewollt nach E18). Die Migration vergibt
   ihnen das neue Recht bewusst nicht; sonst bliebe K-R17 bestehen. Gemeldet für den Fall, dass
   eine Instanz Prüferkonten bisher so angelegt hat.
3. **`ACCESS-STAFF-PERMISSION-001` nannte „sieben Rechte“**, seit F5 sind es zehn, jetzt elf.
   Der Text nennt jetzt die tatsächliche Zahl und die Wirkung der fibu-Rechte über die
   Akteursbestätigung. Die Anwenderdoku (Administration) spricht weiter von „drei Schaltern“ der
   Einzelrechte; dieser ältere Absatz ist nicht Teil des Auftrags und bleibt, der neue Absatz zu
   Prüferkonten steht daneben.
4. **„404“ ohne Recht.** Unter `staff/(protected)` liegt ein `loading.tsx`; `notFound()` einer
   Seite liefert dort die Seite „Seite nicht gefunden“ mit HTTP 200 (offener Punkt aus E3,
   `seiten-statuscodes.test.ts`). Spec und Regeln sagen deshalb „Seite nicht gefunden“, nicht 404.
5. **Löschen, Name und Adresse.** Der Auftrag nennt Löschen und Ändern; beides gibt es für
   Prüferkonten (wie für Konten der Kanzlei) nicht. Nicht neu gebaut; der Trigger deckt `DELETE`
   und jede Änderung trotzdem ab. „Ändern“ ist hier Sperren, Entsperren und Zugang neu vergeben.
6. **Keine erneute Anmeldung für „Zugang neu vergeben“** – wie beim Passwort-Reset der
   Benutzerverwaltung. Als Prüffrage in `FIBU-AKTEUR-001` aufgenommen.

## Checkliste

- [x] **K-R17 (E18) Prüferkonten nur mit eigenem, zuweisbarem Recht.** Nachweise (Stand dieses
      Branches, Läufe unten): Unit `aktionen-prueferzugang.test.ts` (FIBU_ADMIN allein bricht vor
      fibu ab; ADMIN, PARTNER und das Recht legen an; vorhandenes Konto ohne das Recht; das Recht
      ersetzt „verwalten“ nicht), `prueferkonten/__tests__/actions.test.ts` (echtes Gate: ohne
      Recht auch mit allen fibu-Rechten abgewiesen, ohne Sitzung bzw. als Prüferkonto nie, mit
      Recht und als Leitung erlaubt), `page.test.tsx` (`notFound()` ohne Recht vor jedem Lesen,
      Datum in Kanzleizeit mit Uhr 31.12.2026 23:30 UTC), `account-actions.test.ts` (Kontoaktionen
      weisen Prüferkonten ab, Gegenprobe Konto der Kanzlei), `navigation-registry.test.ts`;
      DB `staff-auditor-account-guard.test.ts` (9 Fälle, Gegenprobe mit abgeschaltetem Trigger:
      6 rot) und `prueferkonto-verwaltung-db.test.ts` (5 Fälle über die Anwendung). E2E
      `29-prueferkonten.spec.ts`: Ergebnis unter „Prüfläufe“. **Offen bleibt die Bestätigung der
      Auslegung 1 durch Rey**; bis dahin gilt der Bereich nicht als fachlich abgeschlossen.
- [x] **K-20 Regression.** `prueferkonto.test.ts` und `aktionen-prueferzugang.test.ts` erneut
      gelaufen (grün); das Anlegen mit dem Recht prüft zusätzlich
      `prueferkonto-verwaltung-db.test.ts` gegen PostgreSQL (Konto ohne Rollen und Rechte,
      Prüfeintrag).
- [x] **K-07 Regression.** `personenlisten-nur-personal.test.ts` und `nur-personal-db.test.ts`
      erneut gelaufen (grün); die neue Liste der Verwaltung liest ausdrücklich nur Prüferkonten.
- [ ] **K-T07 Prüferzugang, Rest** – nicht Teil dieses Auftrags und unverändert offen
      (Erklärungs-Snapshots, Passwortwechsel durch den Prüfer, Rate-Limit und Kontoereignisse des
      Prüferkontos). Die neue Spec `29-prueferkonten` prüft die Verwaltung der Konten, nicht die
      Prüferansicht.

## Prüfläufe

Lokal (Windows, Worktree; eigener PostgreSQL-18-Container `e18-pg` auf `127.0.0.1:55433`, eigene
Redis-Instanz; der Dev-Stack blieb unberührt):

| Prüfung                                                             | Ergebnis                                             |
| ------------------------------------------------------------------- | ---------------------------------------------------- |
| `pnpm db:migrate:deploy` (frische DB)                               | alle Migrationen, Ledger „OK (303 …)“                |
| `pnpm db:sql:check`                                                 | „OK: 670 kanonische SQL-Quellen …“                   |
| packages/db `staff-auditor-account-guard.test.ts`                   | 9/9; Gegenprobe ohne Trigger 6 rot, danach wieder an |
| packages/db `staff-account-kind.test.ts`                            | 6/6                                                  |
| web DB `prueferkonto-verwaltung-db`, `akteur-db`, `nur-personal-db` | 31/31 (`DB_TESTS=1`, `CI=true`, Owner-Rolle wie CI)  |
| web Unit, volle Suite (CI-Umgebung, Dev-Stack-Ports umgeleitet)     | 7731 bestanden, 1 rot (PrismaClient-Guard), behoben  |
| web Unit, geänderte und neue Dateien nach dem Fix                   | alle grün                                            |
| `tsc` web (8 GB Heap)                                               | nach Anpassung der Formular-Tests ohne Fehler        |
| ESLint über alle geänderten TS-Dateien, `--max-warnings=0`          | Exit 0                                               |
| `pnpm fachkatalog:check`                                            | „Fachkatalog gültig und aktuell: 94 Regeln.“         |

Container, lokaler E2E-Lauf und CI: siehe [Nachtrag](#nachtrag-container-und-e2e-18-dezember-2026).

## Nachtrag: Container und E2E (18. Dezember 2026)

Geprüfter Stand: Commit `182ca90a` auf `aaa4a5e6`.

**Linux-Container** `node:24.24.0-bookworm` auf dem LF-Export (`git archive`), frische
Installation mit `bash scripts/ci/setup.sh install` und `setup.sh prisma`:

| Prüfung                              | Ergebnis                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                  | „All matched files use Prettier code style!“                                                                          |
| `pnpm docs:check`                    | „Dokumentationslinks gültig.“                                                                                         |
| `pnpm fachkatalog:check`             | „Fachkatalog gültig und aktuell: 94 Regeln.“                                                                          |
| `pnpm verify:migration-line-endings` | „OK: alle SQL-Migrationen verwenden LF.“                                                                              |
| `pnpm lint`                          | Exit 0; Discovery „265 Tests in 39 Specs“ (vorher 264 in 38), ESLint 0 Fehler, 2 Warnungen in nicht berührten Dateien |

**Diff-Gate** (Windows, Verlauf des Branches): mit `FACHKATALOG_PR_BASE=aaa4a5e6`, mit
`FACHKATALOG_PUSH_BASE=aaa4a5e6` und mit beiden: „Fachkatalog-Diff-Gate erfüllt: 20
Fachpfad-Änderungen konkret zugeordnet.“

**DB-Gates** gegen den Prüfcontainer: `pnpm verify:rls` (158 Tabellen), `pnpm verify:fk-indexes`
(379 Fremdschlüssel) und `verify:invariants` grün. `pnpm verify:schema-drift` nicht lokal gelaufen:
Prisma verlangt für das Zurücksetzen der Shadow-Datenbank die Zustimmung einer Person; die CI
prüft es im Job „Migrations, RLS, Drift“. Typecheck von `@taxtronik/web`, `@taxtronik/db` und
`@taxtronik/e2e` ohne Fehler.

**E2E `29-prueferkonten.spec.ts` lokal:** Produktions-Build der Web-App (Standalone-Server,
`NODE_ENV=production`) gegen eine eigene Datenbank `taxtronik_e2e` im Container `e18-pg`
(Migrationen, Dev-Seed, Admin entsperrt wie im CI-Schritt) und eine eigene Redis-Instanz;
`FIBU_DEPLOYMENT=managed` mit Wegwerf-Token und -Schlüssel, ohne laufenden fibu-Dienst (die Spec
ruft fibu nicht). Chromium aus dem Playwright-Paket. Ergebnis „1 passed (9.5s)“, Wiederholung
gegen dieselbe Datenbank „1 passed (7.9s)“; danach hat die Erfasserin das Recht nicht mehr, je
Lauf entstehen ein `staff.permissions.update`, ein `fibu.auditor.account_deactivate` und ein
`fibu.auditor.account_reset`. Nicht lokal gelaufen: die übrige E2E-Suite, S3, ClamAV und
MailHog; das prüft `e2e-paranoid` im Pull-Request.

**Bedienprobe** (Screenshots im Notizordner der Sitzungen, nicht im Repository): Liste unter
`/staff/prueferkonten` mit gesperrten Fixture-Konten, Prüferzeile der Benutzerverwaltung mit
Verweis statt Kontoformularen, Chip „Prüferkonten“ bei einer Mitarbeiterin.

## Nachtrag: erste CI von #40 (18. Dezember 2026)

[kanzleikonsole#40](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/40) auf
`6eac53cf` (AGit, Thema `e18-prueferkonten`):

- `build-images` Lauf 2283 (Nummer 1746): Web und Worker grün.
- `ci.yml` Lauf 2284 (Nummer 1747): 13 von 15 Jobs grün, darunter „Migrations, RLS, Drift“
  (mit `verify:schema-drift`, `db:sql:check` und der packages/db-Suite), Typecheck, Lint,
  Unit, Upgrade-Pfad, UI in Chromium und Firefox und fibu-Vertrag.
  - E2E Paranoid: 260 bestanden, 1 rot, 4 nicht gelaufen (die Folgetests derselben seriellen
    Gruppe). `29-prueferkonten.spec.ts` bestanden (6,3 s). Rot war
    `06-actions.spec.ts:548` („Add a phone note on client detail“): Das Formular schloss nach dem
    Anlegen, die Notiz war nach dem Neuladen aber nicht innerhalb von 10 s sichtbar. Dieselbe
    Stelle war in Lauf 2244 aus demselben Grund rot und wurde dort als Ausreißer unter Last
    bewertet; dieser Branch ändert weder Telefonnotizen noch die Mandantenakte, und das
    Server-Protokoll des Jobs enthält keine Meldung des neuen Triggers. Auf PR #39 (Lauf 2280)
    war die Stelle grün.
  - Backup→Restore Roundtrip: Infrastrukturfehler vor dem ersten Schritt, der Dienst-Container
    Postgres meldete nach rund 5 s „container health check … is not healthy“.
- `security.yml` Lauf 2285 (Nummer 1748): rot nur durch `n8nio/n8n:3.4.5` (`blockierend=2`, wie
  auf `main`); Dependency Audit und Secret Scan grün.
- Einen Rerun kann diese Sitzung ohne Anmeldung nicht auslösen; der Commit mit diesem Absatz
  startet die CI neu.

## Nachtrag: zweite CI, rote Jobs und Rebase auf `ea57b9d7` (18. Dezember 2026)

**Zweite CI von #40 auf `cfc02ee4`:** `build-images` Lauf 2290 (Nummer 1752) grün. `ci.yml` Lauf
2291 (Nummer 1753): 13 von 15 Jobs grün, rot wieder E2E Paranoid und Backup→Restore.
`security.yml` Lauf 2292 (Nummer 1754): rot nur durch `n8nio/n8n:3.4.5` (`blockierend=2`).

**Was davon zu #40 gehört (Auftrag der Koordination):** nichts.

- **Backup→Restore Roundtrip:** In beiden Läufen von #40 meldete der Dienst-Container Postgres
  (Port 15434) nach rund 5 s „container health check … is not healthy“, vor dem Checkout. Der
  Job-Inhalt lief damit auf #40 nie. Lokal nachgestellt auf `cfc02ee4` (Container `postgres:18`
  mit demselben Digest auf Port 15434, Node 24.24.0, Umgebung des Workflows): Migrationen, Seed,
  `scripts/ci/restore-roundtrip.sh` (Kollision der Zieldatenbank abgewiesen, korrekte Quellspitze
  bestätigt, abweichende abgewiesen) und der Drill ohne Superuser (2528 von 2530 TOC-Einträgen,
  `tenant`, `audit_log`, `client`, `staff_user` mit gleicher Zeilenzahl) bestanden. Funktion und
  Trigger dieses Pull-Requests stehen im Dump und werden wiederhergestellt.
- **E2E Paranoid:** Der Code von `6eac53cf` und `cfc02ee4` ist gleich (geändert nur dieser
  Bericht). In Lauf 1747 war `06-actions.spec.ts:548` rot und `07-compliance.spec.ts:1640` grün,
  in Lauf 1753 umgekehrt; `29-prueferkonten.spec.ts` war in beiden grün. `06-actions:548`
  scheiterte am selben Tag auch auf `main` (Lauf 1756, `afebc418`) und in #34 und #35.
  `07-compliance:1640`: Der Portal-Login wartet den Versand der Magic-Link-Mail absichtlich
  nicht ab (gleiche Antwortzeit für alle Adressen, `requestMagicLink` ohne `awaitDelivery`); der
  Test fragt MailHog einmal nach fest 2 s. Unter Last kommt die Mail später. Lokal nicht
  nachstellbar: Im Produktionsbuild erlaubt `isPlaintextMailhog` Klartext-SMTP nur auf Port
  1025, den der Dev-Stack belegt.

**Rebase auf `main` `ea57b9d7`** (E21 Teil 1 und 2, n8n 3.7.4): Konflikt nur im `CHANGELOG.md`
unter „Geändert“ und „Sicherheit“, beide Seiten erhalten; Fachkatalog-Indizes neu erzeugt (95
Regeln). Die neue Regel `TENANT-DISPLAY-NAME-001` betrifft die Texte dieses Pull-Requests nicht:
Sie nennen die Instanz nicht. Die jüngste Migration von `main`
(`20261218120000_instanzname_mail_vorlagen`) liegt vor den beiden dieses Pull-Requests.

Prüfläufe auf dem rebasten Stand (Windows, eigener PostgreSQL-Container): `db:migrate:deploy`
(Ledger 304), `db:sql:check` (670 Quellen), packages/db `staff-auditor-account-guard` 9/9 und
`staff-account-kind` 6/6, Web-DB-Suiten `prueferkonto-verwaltung-db`, `akteur-db`,
`nur-personal-db` 31/31, Diff-Gate mit PR- und Push-Basis `ea57b9d7` „20
Fachpfad-Änderungen konkret zugeordnet“, `pnpm fachkatalog:check` mit 95 Regeln. Typecheck `@taxtronik/web` ohne Fehler. Volle Web-Unit-Suite: 7764 bestanden, 1 rot
(`bulk-download-stream.test.ts`, „Client-Disconnect“); einzeln fünfmal wiederholt 3 grün, 2 rot. Der
Test ist unter Windows bekannt instabil, dieser Pull-Request ändert unter `app/api/staff` und
`server/documents` nichts, und der Unit-Job der CI war in beiden Läufen von #40 grün. Den
Linux-Container nennt die CI-Meldung an die Koordination.

## Offen nach diesem Lauf

- Bestätigung der Auslegung 1 (Leitung implizit) durch Rey.
- K-T07 (Rest des Prüferzugangs), K-B01 (fachliche Freigabe der Regeln) unverändert.
- „Zugang neu vergeben“ ohne erneute Anmeldung (Prüffrage in `FIBU-AKTEUR-001`).
- Statuscode 200 statt 404 für `notFound()` unter `staff/(protected)` (offener Punkt aus E3).
