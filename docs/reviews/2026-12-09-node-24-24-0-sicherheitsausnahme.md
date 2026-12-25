# Node.js 24.24.0 als Sicherheitsausnahme am 9. Dezember 2026

Auftrag vom 9. Dezember: „Sicherheitsausnahme umsetzen“, also Node.js 24.24.0 vor Ablauf der
siebentägigen Mindestreife übernehmen. Die Entscheidung traf der Auftraggeber auf die offene Frage
aus dem [Umsetzungsbericht](2026-12-09-renovate-updates-umsetzung.md#offene-punkte) und der
[Bewertung](2026-12-09-renovate-dashboard-bewertung.md#sicherheitsrelevant). Vorbild für die
Pin-Stellen ist der Wechsel auf 24.22.3 (Commit `5ab00a41`).

## Übernommene Punkte

- [x] **Node 24.24.0 entscheiden** (offen aus beiden Berichten): Sicherheitsausnahme, umgesetzt
      für CI und Host-Laufzeit.
- [ ] **Basis-Image von Web und Worker** (in der Bewertung als Pin-Stelle genannt): nicht
      umsetzbar, weil das offizielle Image fehlt; siehe „Docker-Basis“.
- [x] **Node-Basis 24.23.0 aus PR 12** ist damit überholt; 24.23.0 enthält keine
      Sicherheitskorrekturen (`security: false` im Release-Index).

## Release und Ausnahme

- [x] **Sicherheitsrelease.** Der Release-Index von nodejs.org führt 24.24.0 mit
      `security: true`. Die Release Notes nennen 16 CVEs: vier High (CVE-2026-143941 HTTP/2
      FileHandle, CVE-2026-143942 TLS-Renegotiation setzt `authorized` nicht zurück,
      CVE-2026-143943 TLS-Serveridentität bei IPv6 in Klammern, CVE-2026-143948 Prompt beim
      Parsen öffentlicher PEM-Schlüssel), elf Medium vor allem in TLS und HTTP/2 und eine Low.
      [Release Notes](https://github.com/nodejs/node/releases/tag/v24.24.0)
- [x] **Veröffentlichung korrigiert.** Der Index nennt den 7. Dezember. `SHASUMS256.txt` liegt aber
      erst seit dem 9. Dezember, 08:16:37 UTC (`Last-Modified`), auf nodejs.org, das GitHub-Release
      seit 08:56 UTC. Die Mindestreife wäre am 16. Dezember erreicht, nicht am 14. wie in der
      Bewertung und im Umsetzungsbericht angegeben. Die Ausnahme überbrückt also sieben Tage.
- [x] **Begründung.** Die High-Lücken in TLS betreffen die Zertifikatsprüfung bei ausgehenden
      Verbindungen; solche Verbindungen bauen Web und Worker zu IMAP, SMTP, Microsoft Graph und
      Object Storage auf. Ob jede einzelne Lücke hier ausnutzbar ist, wurde nicht geprüft.
- [x] **Herkunft.** `SHASUMS256.txt.asc` trägt eine gültige Signatur von Antoine du Hamel
      (Schlüssel `5BE8A3F6C8A5C01D106C0AD820B1A390B168D356` aus `nodejs/release-keys`). Der
      signierte Inhalt stimmt mit `SHASUMS256.txt` überein: linux-x64 `e18f625c…`, linux-arm64
      `1d72b6c0…`. Das heruntergeladene x64-Archiv hat diese Prüfsumme.

## Umsetzung

- [x] **`.nvmrc`** steht auf 24.24.0. Alle Workflows lesen die Version über `setup-node`
      (`ci.yml`, `release.yml`, `security.yml`, `build-images.yml`).
- [x] **Host-Laufzeit.** `HOST_NODE_VERSION` in `scripts/ops-lib.sh` steht auf 24.24.0, mit den
      signaturgeprüften SHA-256-Werten für x64 und arm64. `ops-lib.test.sh` hält `.nvmrc` und
      `HOST_NODE_VERSION` gleich. Wie bisher installiert `install_one_click_node` nur, wenn kein
      Node 24.11 oder neuer vorhanden ist; bestehende Hosts behalten ihre Laufzeit, bis sie
      ausgetauscht wird.
- [x] **Fachkatalog.** Keine Regel nennt die Node-Version; `pnpm fachkatalog:diff` meldet keine
      Fachpfad-Änderung.

## Docker-Basis

- [ ] **Web und Worker bleiben auf Node 24.22.3** (`node:24-alpine3.23@3946fb78…`). Die
      Korrekturen wirken deshalb noch nicht in den produktiven Containern. Gründe:
  - Docker Hub hat am 9. Dezember noch kein Image mit 24.24.0. Der Veröffentlichungs-PR
    [docker-library/official-images#22981](https://github.com/docker-library/official-images/pull/22981)
    ist seit 09:18 UTC offen.
  - Docker-Node hat Alpine 3.23 am 4. Dezember aufgegeben
    ([nodejs/docker-node#2714](https://github.com/nodejs/docker-node/pull/2714)); `versions.json`
    führt für Node 24 nur noch `alpine3.24` und `alpine3.25`. `node:24-alpine3.23` steht deshalb
    auf 24.23.0 und bekommt kein 24.24.0 mehr.
- [ ] **Nachzuholen, sobald das Image erscheint:** `NODE_BASE_IMAGE` in beiden Dockerfiles auf
      `node:24-alpine3.24` mit Digest; dazu der Kommentar zur Alpine-3.23-Bindung in
      `Dockerfile.worker` und die Prüfung, dass `postgresql18-client` in der neuen Alpine-Linie
      vorhanden ist. Beide Images bauen, `node --version` im Image, Scanner-Lauf. Alpine 3.24 ist
      die ältere der beiden Linien; Alpine 3.25 erschien erst am 4. Dezember.

## Prüfungen

- [x] **Frischer Linux-Lauf mit Node 24.24.0** aus einem LF-Export mit den Pin-Änderungen (Baum
      `796477e2`; danach kamen nur Berichte und Changelog hinzu). Im Container `node:24.22.3-bookworm`
      lief das signaturgeprüfte x64-Archiv von nodejs.org vorne im `PATH`; das Skript brach ab,
      wenn `node --version` nicht `v24.24.0` und nicht `.nvmrc` entsprach. Ohne `node_modules` und
      mit leerem, eigenem pnpm-Store bestand `pnpm install --frozen-lockfile --prod=false` ohne
      `--ignore-scripts` (921 Pakete heruntergeladen, nur die freigegebenen Hooks gebaut). Danach
      bestanden mit dem `env`-Block aus `ci.yml`: Prisma-Generierung, `pnpm guard:supply-chain`,
      `pnpm lint` (257 Tests in 33 Specs erkannt, kein E2E-Lauf), `pnpm typecheck` (19 von 19),
      die Unit-Tests wie im CI-Job (16 von 16 Paketen; Web 6933 bestanden und 50 übersprungen wie
      bisher, Mail 182, Worker 602), beide Audit-Schwellen und der Vollbericht,
      `pnpm fachkatalog:check`, `pnpm format:check`, `pnpm docs:check`, die Suiten aus
      `pnpm test:ops` einschließlich `ops-lib.test.sh` (prüft `.nvmrc` gegen `HOST_NODE_VERSION`)
      und `next build` für `apps/web`.
- [x] **Auf dem Host** nach den Dokumentänderungen: Prettier für Berichte und Changelog,
      `pnpm docs:check`, `pnpm fachkatalog:check` und `pnpm fachkatalog:diff`.
- [ ] **Container mit Node 24.24.0** nicht geprüft; siehe „Docker-Basis“.

## Offene Punkte

- [ ] **Docker-Basis** wie oben. Bis dahin bleibt der Bereich „Node-Sicherheitsrelease“ offen.
- [ ] **Forgejo-Lauf** für diesen Stand.
- [ ] **n8n-Befunde** auf `main`: Entscheidung weiter offen, siehe
      [Umsetzungsbericht](2026-12-09-renovate-updates-umsetzung.md#nachtrag-vom-9-dezember-scanner-und-renovate-image-aus-pr-12).
      Nicht Teil dieses Auftrags.

## Nachtrag vom 18. Dezember 2026

Die Docker-Basis ist nachgezogen: Web und Worker laufen auf `node:24.24.0-alpine3.24` mit Digest.
Nachweise im [Bericht vom 18. Dezember](2026-12-18-node-24-24-0-images.md).

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
