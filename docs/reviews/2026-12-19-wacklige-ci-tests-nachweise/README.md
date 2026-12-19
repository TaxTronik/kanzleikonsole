# Nachweise: wacklige CI-Tests (19. Dezember 2026)

Gehört zum [Prüfbericht](../2026-12-19-wacklige-ci-tests.md). Die Dateien sind Werkzeuge der
lokalen Reproduktion, keine Tests der Suite (Endung `.txt`, damit weder Vitest noch Playwright
sie aufnehmen). Für einen erneuten Lauf die Endung entfernen und die Datei an den genannten Ort
legen; danach wieder entfernen.

| Datei                                                                                      | Zweck                                                                                                                                                   | Ort beim Lauf                             |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| [formular-act-reproduktion.test.tsx.txt](formular-act-reproduktion.test.tsx.txt)           | Fall 2: alte (`fireEvent`) und neue (`requestSubmit`) Fassung, je `REPRO_N` Läufe, Renderlast `REPRO_LAST_MS`                                           | `apps/web/src/components/tcms/__tests__/` |
| [zaehler-stillstand-reproduktion.test.ts.txt](zaehler-stillstand-reproduktion.test.ts.txt) | Fall 4: Fremdsitzung hält die Zählerzeile `REPRO_HOLD_MS`; alte (`Promise.all`, 5 s) und neue Logik (`allSettled`, 15 s); zählt Nachzügler              | `packages/db/src/__tests__/`              |
| [request-signal-gc.mjs.txt](request-signal-gc.mjs.txt)                                     | Fall 5: Signal einer eingesammelten `Request` folgt dem Elternsignal nicht (`node --expose-gc`)                                                         | beliebig                                  |
| [verzoegerungs-proxys.mjs.txt](verzoegerungs-proxys.mjs.txt)                               | Fälle 1 und 3: HTTP 3001 → 3000 (Server-Aktionen verzögert, abgebrochene nicht weitergereicht), SMTP 1025 → MailHog 1026 (Verbindung verzögert)         | Runner des Prüfstacks                     |
| [pruefstack-compose.yml.txt](pruefstack-compose.yml.txt)                                   | Prüfstack `flaky-e2e`: Runner `node:24.24.0-bookworm`, Dienste mit den Digests aus `ci.yml` im Netz-Namensraum des Runners, ohne Host-Ports und Volumes | eigenes Verzeichnis                       |
| [lauf.sh.txt](lauf.sh.txt)                                                                 | Lauf einer Spec in alter (`/old`) oder neuer Fassung mit Verzögerung und `--repeat-each`                                                                | Runner, `/tools/run.sh`                   |

Zugangsdaten stehen nicht in diesen Dateien. Die Umgebung des Runners besteht aus dem
Workflow-weiten `env`-Block von `.forgejo/workflows/ci.yml` und dem `env`-Block des Jobs
`e2e-paranoid`, ohne fibu, ELSTER-Stub und Identity-Fixture. Der Server startet wie im Schritt
„Start web app (Standalone-Server, NODE_ENV=production)“. Die Buckets legt
`infra/scripts/init-storage.sh` über das gepinnte `amazon/aws-cli` an. MailHog lauscht auf 1026,
der SMTP-Proxy auf 1025, weil der Produktionsbuild Klartext-SMTP nur zu `localhost:1025` zulässt.
