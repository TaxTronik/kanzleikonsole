# taxtronik — E2E-Tests (Playwright)

End-to-End-Tests gegen die laufende App.

## Wichtig: NICHT Teil von `pnpm test`

E2E ist bewusst aus dem Standard-`pnpm test` ausgeklammert:

1. **Browser-Download** (~250 MB Chromium beim Erst-Lauf) ist zu schwer für jeden
   CI-Test-Lauf.
2. **Externe Voraussetzungen** — die Tests setzen den voll laufenden Stack
   (App + Postgres + Redis + SeaweedFS + ClamAV) und einen geseedeten Tenant
   voraus. Das ist kein Unit-Test-Setup.

Das `test`-Skript in `apps/e2e/package.json` prüft die Testhelfer ohne Dienste.
Die Browsersuite läuft via `pnpm e2e` (Root) oder
`pnpm --filter @taxtronik/e2e e2e`.

## Voraussetzungen

- Dev-Stack läuft auf <http://localhost:3000> (`pnpm dev` im Repo-Root). Er
  bedient Kanzlei und Portal in einem Prozess; für zwei Prozesse wie im Betrieb
  siehe unten
- Postgres geseedet (`pnpm db:seed`)
- Worker der Konsole läuft (`pnpm dev` startet ihn mit): Er versendet die
  Login-Links des Portals. Ohne ihn scheitert jede Portal-Anmeldung über MailHog.
- Synthetische lokale Ausweis-Fixture läuft via
  `node apps/web/scripts/identity-smoke-server.mjs` auf
  <http://127.0.0.1:4319>. Sie verwendet weder Kanzlei- noch Mandantendaten.

## Setup

SQL-Fixtures und Browser müssen auf denselben geseedeten Testbestand zeigen.
Die vier Specs mit direktem SQL verwenden den gemeinsamen PostgreSQL-Helfer.
Für die Datenbank gilt zuerst `E2E_POSTGRES_DB`, dann `PGDATABASE`, dann der
Datenbankname aus `DATABASE_URL` und zuletzt der Dev-Standard `taxtronik`.
Bei einem Widerspruch zwischen gewähltem Datenbanknamen und `DATABASE_URL`
bricht der Helfer vor dem ersten SQL-Aufruf ab. Für Host, Port, Benutzer und
Passwort gilt dieselbe Reihenfolge mit `E2E_POSTGRES_HOST/PORT/USER/PASSWORD`
und `PGHOST/PGPORT/PGUSER/PGPASSWORD`. Für separate Fixture-Zugangsdaten
können die Benutzerrollen vom App-Login abweichen. Beim Testen eines Klons
müssen App und Fixtures auch denselben PostgreSQL-Server erreichen.

Mit `E2E_POSTGRES_CONTAINER` läuft `psql` direkt im angegebenen Testcontainer.
Sonst verwendet der Helfer das lokale `psql`. Nur wenn das Clientprogramm beim
lokalen Standardport 5432 fehlt, übernimmt der Dev-Container `taxtronik-postgres`.
Ein SQL-Fehler wird unmittelbar an den Test weitergegeben.

Browser-Install passiert automatisch beim ersten `pnpm e2e`-Aufruf
(`playwright install chromium --with-deps`). Manuell:

```bash
pnpm --filter @taxtronik/e2e install:browsers
```

## Tests ausführen

```bash
# Vom Repo-Root:
pnpm e2e            # Headless, alle Specs
pnpm e2e:ui         # Interaktiv (Playwright-UI)

# Oder direkt im Workspace:
pnpm --filter @taxtronik/e2e e2e
pnpm --filter @taxtronik/e2e e2e:ui
pnpm --filter @taxtronik/e2e e2e:headed
```

## Formularprüfung in Chromium und Firefox

Der CI-Job `ui-browser` führt alle Specs unter `tests/ui/` in beiden
Browsern aus. Die vollständige E2E-Suite entdeckt denselben Ordner. In den
UI-Tests laufen die produktiven Bedienelemente mit synthetischen Daten. Der
Test liest Vorbelegungen vor dem Bearbeiten und kontrolliert die Werte beim
Absenden an die Serveraktion. Für Layoutprüfungen wird das Web-Stylesheet
aus dem aktuellen Checkout kompiliert.

```bash
pnpm --filter @taxtronik/e2e exec playwright install --with-deps chromium firefox
pnpm --filter @taxtronik/e2e exec playwright test --config=playwright.ui.config.ts
```

Chromium prüft den breiten Bildschirm in UTC, Firefox in Berliner Zeit.
Beide prüfen die schmale Ansicht bei 390 Pixeln in New Yorker Zeit.
Bei einem Fehler enthält der HTML-Bericht den Fall, das Profil und den Trace.

## Auth-Tests

Die Auth-Tests in `02-auth.spec.ts` laufen im CI mit `DEV_SKIP_TOTP=true` und
sind dort Pflichtbestandteil der Paranoid-Suite. Lokal ohne `DEV_SKIP_TOTP`
brauchen sie das **TOTP-Secret** des Admin-Users. Beim allerersten Login im UI
bekommst du dieses Secret unter dem QR-Code zu sehen — kopiere es und setze:

```powershell
$env:E2E_TOTP_SECRET = "JBSWY3DPEHPK3PXP"  # Beispiel
```

Wenn nicht gesetzt, muss lokal `DEV_SKIP_TOTP=true` aktiv sein.

## Konfiguration via ENV

| Variable                   | Default                                               |
| -------------------------- | ----------------------------------------------------- |
| `E2E_BASE_URL`             | `http://localhost:3000`                               |
| `E2E_PORTAL_BASE_URL`      | wie `E2E_BASE_URL`                                    |
| `E2E_ADMIN_EMAIL`          | `admin@taxtronik.local`                               |
| `E2E_ADMIN_PASSWORD`       | `dev-password-123`                                    |
| `E2E_TOTP_SECRET`          | (leer, wenn `DEV_SKIP_TOTP=true`; sonst erforderlich) |
| `E2E_IDENTITY_FIXTURE_URL` | `http://127.0.0.1:4319`                               |

## Kanzlei und Portal unter zwei Adressen

Im Betrieb und in CI laufen Kanzlei und Mandantenportal als zwei Prozesse
([ADR 0027](../../docs/adr/0027-portal-eigener-prozess.md)). Relative Pfade gehen
in den Specs an die Kanzlei (`baseURL`). Wege des Portals, auch `/gwg-onboarding`,
`/payroll/employee` und `/poa/sign`, ruft jede Spec über `portalUrl()` aus
`tests/helpers/adressen.ts` auf; ein relativer Pfad dorthin endet in CI mit 404.
Links aus Mails nennen die öffentliche Adresse mit `https`, die Helfer ersetzen
nur den Anfang.

Beide Hosts müssen verschieden sein, ein anderer Port genügt nicht: Browser
trennen Cookies nur nach dem Host. CI nutzt `http://localhost:3000` für die
Kanzlei und `http://127.0.0.1:3001` für das Portal. Welche Umgebung jeder Prozess
bekommt, steht im Job `e2e-paranoid` (`.forgejo/workflows/ci.yml`): Der
Portalprozess startet mit leerer Umgebung und nur seinen eigenen Zugängen.

## CI-Guard

Der Forgejo-Job `e2e-paranoid` führt `playwright test` ohne Dateiliste aus.
Neue Specs unter `apps/e2e/tests`, auch in Unterverzeichnissen, gehören damit
automatisch zum vollständigen Lauf. Der frühere Smoke-Job bleibt als separates
frühes Gate bestehen.

`pnpm guard:paranoid-e2e` prüft den tatsächlichen Workflow-Aufruf und gleicht
alle Testdateien mit der echten Playwright-Testerkennung ab. Einschränkende
Filter und `test.only`/`test.skip`/`test.fixme`-Marker sind nicht erlaubt,
ebenso `isVisible`/`isHidden` mit der Option `timeout` (Playwright ignoriert sie,
die Prüfung wartet nicht). Erwartete Elemente mit `expect(locator).toBeVisible()`
prüfen; echte Verzweigungen erst auf einen Seitenanker warten lassen oder
`becomesVisible()` aus `tests/helpers/visibility.ts` nutzen. Ebenfalls verboten
ist der Ladezustand `networkidle`: Playwright zählt verworfene Next-Prefetches
dauerhaft als offene Anfragen (CI-Lauf 1207). Navigationen nutzen stattdessen
`gotoReady()`/`reloadReady()` aus `tests/helpers/page-ready.ts` (Dokument
geladen, kein `aria-busy`-Platzhalter, Inhalt hydriert), optional mit dem
Element, an dem der Test weiterarbeitet; Abrufe nach der Hydration prüfen die
Specs per `waitForResponse` oder am Ergebnis im DOM. Der
Guard und seine Regressionstests laufen in CI unmittelbar nach der Installation
und lokal als Teil von `pnpm lint` im Repository-Root. Beide Aufrufe funktionieren
auch unter Windows ohne `sh`.

Der Discovery-Check benötigt installierte Workspace-Abhängigkeiten, aber keine
Browser, Datenbank oder laufende App. Er führt die Tests nicht aus und ersetzt
keinen echten E2E-Lauf.

In CI prüft die Suite das ausgelieferte Artefakt: Produktions-Build wie im
Web-Image und der Standalone-Server über den Einstieg des Images
(`apps/web/.next/standalone/apps/web/start.mjs`), einmal als Kanzlei und einmal
als Portal, mit `NODE_ENV=production`; PostgreSQL und Redis laufen mit den Images aus
`infra/compose/docker-compose.yml`. Playwright wiederholt keine Tests
(`retries: 0`, vom Guard geprüft), damit ein erst im Retry bestandener Test den
Lauf nicht grün meldet. Vor der Suite prüft
`scripts/ci/check-redirect-locations.mjs` an denselben Servern
(`HOSTNAME=0.0.0.0` wie im Image), dass Redirects aus Proxy und Route-Handlern
pfadrelativ bleiben und nie auf die Bind-Adresse zeigen.
`scripts/ci/check-prozesstrennung.mjs` prüft, dass jeder Prozess Seiten, Routen
und Server-Actions des anderen ablehnt.

## Reports

Nach einem Lauf:

```bash
pnpm --filter @taxtronik/e2e report
```

öffnet den HTML-Report im Browser.

## Barrierefreiheit

`tests/12-accessibility.spec.ts` prüft zentrale öffentliche und angemeldete
Oberflächen mit Axe gegen WCAG 2.0/2.1/2.2 Level A und AA. Zusätzlich werden
Skip-Link und mobile Navigation per Tastatur getestet. Der Axe-Bericht wird je
Seite als JSON an den Playwright-Testbericht angehängt.

`tests/13-accessible-display.spec.ts` ergänzt den persönlichen Anzeigemodus:
Tastaturaktivierung, Server-Rendering, geräteübergreifende Persistenz nach
Anmeldung, getrennte Mitarbeiter-/Portalpräferenzen, Logout sowie Light/Dark-
und 320px-Stichproben. Avatar-Zentrierung und das offene Konto-Menü werden
zusätzlich bei 320 × 240 Pixeln in Staff und Portal geprüft, einschließlich
Scrollen, Tab/Shift+Tab, Pfeiltasten, Escape und Axe. Die Suite stellt die
ursprünglichen Einstellungen der Dev-Seed-Profile anschließend wieder her.
`tests/14-dashboard-keyboard.spec.ts` prüft die alternativen Layout-Eingaben
von Dashboard und Portal-Layouteditor mit abgefangenen Speicherrequests;
`tests/15-search-notifications-a11y.spec.ts` prüft lange Such-/Benachrichtigungslisten,
Fokus und Toast-Lesezeiten mit lokalen GET-Fixtures. Der Profilmodus-Test
deckt zusätzlich individuelle Optionen, Rücksetzen und Fehler-Rollback ab.
`pnpm a11y:e2e` führt alle vier Suiten aus.

Diese automatisierten Prüfungen erkennen nur einen Teil möglicher Barrieren.
Sie ersetzen insbesondere keine manuelle Tastatur-, Screenreader-, Reflow- und
Kontrastprüfung.

Bei A11Y-Stichproben auf einem gemeinsam genutzten lokalen Dev-Stack kann
`E2E_PRESERVE_SHARED_SERVICES=true` gesetzt werden. Dann leeren die Login-Helfer
weder Redis (einschließlich Worker-/Signal-Warteschlangen) noch MailHog.
Authentisierung, Seitenprüfungen und Assertions werden nicht übersprungen;
Rate-Limits bleiben aktiv. Die Profiltests ändern weiterhin gezielt die
Seed-Profilpräferenzen und stellen sie anschließend wieder her. Für den
vollständigen CI-Lauf sind isolierte Services ohne diese Option vorgesehen.
Bei schnellen lokalen Nachläufen können die unveränderten Grenzen von einem
Magic-Link je Minute und fünf Anfragen je 15 Minuten greifen. Betroffene
Browserfälle erst nach Ablauf erneut starten; die Limits nicht für UI-Tests
abschalten. Der schonende Modus ist deshalb kein Ersatz für einen isolierten
CI-Lauf.

Lokal liest der Staff-Login zuerst explizite `E2E_ADMIN_*`-Variablen und sonst
die vom Dev-Seed erzeugte, gitignorierte
`packages/db/.admin-credentials.txt`. Das Passwort wird nicht in den
Testbericht geschrieben. In CI haben die gesetzten Umgebungsvariablen Vorrang.
