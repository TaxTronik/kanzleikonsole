# Renovate-Dashboard am 9. Dezember 2026: Was ist übernehmbar?

Auftrag: die von Renovate vorgeschlagenen Updates (Dependency Dashboard, Forgejo-Issue 3) darauf
prüfen, welche sich übernehmen lassen. Nur Bewertung, keine Übernahme. Stand: `main` auf
`e64d33fe`, Dashboard vom 9. Dezember, 04:50 Uhr, CI-Läufe der PR-Köpfe vom 8./9. Dezember.
[Bericht `@types/mailparser` und `minimatch`](2026-12-09-mailparser-typen-und-minimatch-11-0-10.md) · [n8n 3.4.5](2026-12-07-n8n-3-4-5.md) · [Folgebericht mit PR-Tabelle](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#renovate-prs)

Maßstab sind die Abhängigkeitsregeln aus `AGENTS.md` und `pnpm-workspace.yaml`: sieben Tage
Mindestreife, `trustPolicy: no-downgrade` (kein Wegfall eines Herkunftsnachweises),
`strictDepBuilds`, Gleichlauf der Node-/pnpm-Pins. Alter, Herkunft und Installationsskripte aus
der npm-Registry, Node-Releases aus `nodejs.org/dist/index.json`, n8n-Releases von GitHub.

## Übernommene Punkte

- [x] **PR 18** (`minimatch`) ist mit `e64d33fe` übernommen; Renovate schließt ihn beim
      nächsten Lauf. Nicht geprüft.
- [ ] **PR 11, 12 und 19** waren in den früheren Berichten nicht übernehmbar
      ([Folgebericht](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#renovate-prs),
      [n8n 3.4.5](2026-12-07-n8n-3-4-5.md#offene-punkte)); neu bewertet unten.
- [ ] **Forgejo-Lauf** für `e64d33fe` lief bei Abschluss dieser Bewertung noch.

## Neuer Befund auf `main`: Image-Job rot

- [x] **Ursache.** Der geplante Security-Lauf 1458 (9. Dezember, 04:17) meldet
      `n8nio/n8n:3.4.5` mit `CRITICAL mit Fix=2 blockierend=2`. Am 7. Dezember (Push) und am 8. Dezember (Lauf 1445) war der Job noch grün; die Befunde sind also neu in der
      Trivy-Datenbank. Alle übrigen Images ohne sperrenden Befund. Deshalb ist der Image-Job
      auch in jedem offenen PR rot, unabhängig von dessen Inhalt.
- [ ] **Betroffene Pakete** stehen nur im Artefakt des Laufs; nicht eingesehen.
- [ ] **Abhilfe.** PR 19 (n8n 3.6.0) hat dieselben zwei Befunde und ist eine Vorabversion.
      Stabil sind 3.5.4 (7. Dezember) und 3.5.5 (9. Dezember); ob sie die Befunde beheben,
      ist nicht geprüft. Eigener Auftrag nach dem Ablauf der bisherigen n8n-Berichte.

## Offene PRs

| PR  | Inhalt                                                                                                                                               | CI ohne Image-Job                                                                                       | Bewertung                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13  | `@playwright/test` 1.65.2, nur Lockfile                                                                                                              | grün                                                                                                    | **übernehmbar**                                                                                                                                                                                                                                                                                           |
| 15  | `@types/node` 24.19.4 (Override), `@types/react`, ESLint u. a., Lockfile                                                                             | Unit-Tests rot: ein Test in `tcms/__tests__/formular.test.tsx` (Doppelklick-Sperre, 125-ms-Zeitfenster) | **übernehmbar nach Wiederholung**: zeitkritischer Test, kein erkennbarer Bezug zu den Typ- und Lint-Paketen; lokal wiederholen                                                                                                                                                                            |
| 20  | npm minor/patch: Tiptap 3.35.1, Nodemailer 10.6.2, undici 8.14.0, Vite 8.4.0, sharp 0.35.6, mailparser 3.15.1, MSAL 7.2.4, Override-Anhebungen u. a. | grün (Installation mit Trust-Policy und `strictDepBuilds` bestanden)                                    | **übernehmbar mit Nacharbeit**: Konflikt mit `e64d33fe` (Mail-Manifest, Lockfile); Override-Kommentare nennen Versionen und Gründe (postcss, Tiptap/ProseMirror, sharp, source-map-js-Ausnahme) und müssen nachgezogen werden; `sharp`-Hook erneut prüfen; mailparser 3.15 erneut auf eigene Typen prüfen |
| 12  | Container-Digests: Node-Basis (24.22.3 → 24.23.0), PostgreSQL, Alpine 3.24 → 3.25, SeaweedFS 4.57, AWS-CLI, Renovate 44.264.1                        | Format/Guards rot (Diff-Gate)                                                                           | **mit Nacharbeit**: Fachkatalog-Zuordnung; neuer `postgres:18-alpine`-Digest braucht die gosu-Prüfung; Node-Basis ist durch 24.24.0 überholt (siehe unten)                                                                                                                                                |
| 11  | Digest-Pins für Signal-Image und `dockerfile:1.7`                                                                                                    | Ops-Skripte rot                                                                                         | **nicht ohne Nacharbeit**, wie am 2. Dezember: `ops-lib`-Test und Betriebsdoku erwarten das Signal-Image ohne Digest                                                                                                                                                                                      |
| 19  | n8n 3.6.0                                                                                                                                            | Migrationen, E2E rot                                                                                    | **nicht übernehmbar**: Vorabversion, dieselben zwei CRITICAL wie 3.4.5                                                                                                                                                                                                                                    |

## Wartet auf Freigabe

### Sicherheitsrelevant

- [ ] **Node.js.** Renovate schlägt 24.23.0 vor (30. November). Am 7. Dezember erschien
      **24.24.0 als Sicherheitsrelease** mit vier High-CVEs (u. a. CVE-2026-143942 TLS-Renegotiation,
      CVE-2026-143948 Public-PEM-Parsing, CVE-2026-143941 HTTP/2) und weiteren mittleren in TLS und
      HTTP/2. Die Web- und Worker-Images laufen mit Node 24.22.3. Zu entscheiden: 24.24.0 sofort
      als Sicherheitsausnahme oder ab dem 14. Dezember nach sieben Tagen. Das Tag
      `node:24-alpine3.23` zeigte am 9. Dezember noch auf 24.23.0 (zuletzt aktualisiert am 1. Dezember); ob 24.24.0 für Alpine 3.23 erscheint oder die Basis auf eine neuere Alpine-Linie
      wechseln muss, ist offen. Zu ändern sind `.nvmrc`, `HOST_NODE_VERSION` samt SHA-256,
      beide Dockerfiles und die CI-Images.

### Mit eigenem Auftrag übernehmbar

| Update                                                                                                               | Zielstand (≥ 7 Tage)  | Herkunft       | Umfang im Repository                                | Einschätzung                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------- | --------------------- | -------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| pnpm 12.26.0                                                                                                         | 12.26.0 (2. Dezember) | ja, wie bisher | `packageManager`, `HOST_PNPM_VERSION`, Guard, Tests | geringes Risiko, Pin-Synchronisierung nach den Abhängigkeitsregeln                                                            |
| jsdom 31                                                                                                             | 31.0.1 (13. November) | ja             | nur Testumgebung in `apps/web`                      | geringes Risiko; Node `^24.15.0` erfüllt                                                                                      |
| imapflow 2                                                                                                           | 2.12.2 (20. November) | ja             | 1 Datei (`packages/mail/src/imap.ts`)               | kleine Oberfläche, aber ESM-only und neue API: IMAP-Abruf testen                                                              |
| dotenv 18                                                                                                            | 18.0.10 (9. November) | nein, wie 17   | 2 Dateien                                           | geringes Risiko                                                                                                               |
| Renovate 45 (Docker)                                                                                                 | –                     | –              | `renovate.yml`                                      | betrifft nur den Bot; Konfigurationsmigration prüfen                                                                          |
| unpdf 2                                                                                                              | 2.2.3 (26. November)  | ja             | 5 Dateien                                           | mittel; `latest` ist bereits 3.0.0                                                                                            |
| Vitest 5                                                                                                             | 5.1.2 (25. November)  | ja             | 16 Manifeste, gesamte Testbasis                     | mittel; Vite 8 wird unterstützt; nur gemeinsam mit allen Paketen                                                              |
| `@peculiar/x509` 3, `asn1js` 4, `pkijs` 4                                                                            | 3.1.0, 4.1.0, 4.0.1   | ja             | bis zu 15 Dateien in Crypto und Evidence            | nur gemeinsam; ESM-only; Signatur- und Zeitstempelnachweise betroffen, sorgfältig testen                                      |
| `@simplewebauthn/browser` und `server` 14                                                                            | 14.0.0 bzw. 14.1.0    | ja             | bis zu 19 Dateien                                   | Anmeldung mit Passkeys, sicherheitskritisch; eigene Bedienprobe nötig                                                         |
| bullmq 6 und ioredis 6                                                                                               | 6.7.10 bzw. 6.1.1     | ja             | bis zu 19 Dateien, Override `ioredis`               | Kern der Warteschlangen; bullmq 6 hängt nicht mehr von ioredis ab, Verbindungsmodell prüfen                                   |
| pdfkit 0.21 (0.x-Gruppe)                                                                                             | 0.21.0 (20. November) | nein, wie 0.18 | 5 Dateien                                           | erzeugte PDFs vergleichen                                                                                                     |
| Actions-Majors (`checkout` 7, `setup-node` 7, `cache` 6, `upload-artifact` 7, `pnpm/action-setup` 6, Docker-Actions) | –                     | –              | Workflows                                           | erst Forgejo-Kompatibilität prüfen; `upload-artifact` braucht laut Renovate-Konfiguration eine Prüfung des Artefaktprotokolls |

### Derzeit nicht übernehmbar

- [x] **Prisma 7.10.1.** `prisma` 7.10.x ist ohne Herkunftsnachweis veröffentlicht;
      `trustPolicy: no-downgrade` lehnt das ab (Regel in `renovate.json`). 8.0 gibt es nur als RC.
- [x] **TypeScript 7.** typescript-eslint 8.74.0 verlangt `typescript >=4.8.4 <6.1.0`.
- [x] **cross-spawn 8, uuid 14, js-yaml 5.** Sie stehen nur als Overrides, die transitive Bezüge
      (Prisma, ESLint u. a.) auf einen gepatchten Stand der bisherigen Major-Linie heben. Eine neue
      Major-Linie würde diese Verwender brechen; cross-spawn 8 ist zudem ESM-only. Vorschlag: wie
      `brace-expansion`, `nanoid`, `effect` und `fast-uri` in die Renovate-Regel ohne
      Major-Vorschläge aufnehmen.
- [x] **`@xmldom/xmldom` 0.9** (0.x-Gruppe). Ebenfalls nur Override für transitive Verwender der
      0.8-API.
- [x] **xmlbuilder2 5.** Erst am 8. Dezember erschienen; frühestens ab dem 15. Dezember.
- [x] **Node 26.** Wechsel der LTS-Linie, bewusst nicht vorgesehen (Override `@types/node` und
      `engines` an Node 24 gebunden). Node 24 ist weiter im Support.
- [x] **PostgreSQL 19 und Redis 8.** Major-Updates der Datendienste mit Upgrade-Pfad für
      Bestandsinstallationen (Dump/Restore bzw. Datenformat und Lizenz) — eigene Vorhaben, nicht
      über Renovate.

## Offene Punkte

- [ ] **n8n-Befunde auf `main`** (2 CRITICAL in 3.4.5): Pakete aus dem Artefakt bestimmen und 3.5.5
      prüfen.
- [ ] **Node 24.24.0**: Entscheidung über Sicherheitsausnahme oder Warten bis 14. Dezember.
- [ ] **Übernahme** von PR 13, 15 und 20 nach den Abhängigkeitsregeln.
- [ ] **Renovate-Regel** gegen Major-Vorschläge für die Overrides `cross-spawn`, `uuid`, `js-yaml`
      und `@xmldom/xmldom`.

Fachliche Logik wurde nicht geändert.

Nachtrag vom 9. Dezember: PR 13, 15 und 20, jsdom 31, dotenv 18, imapflow 2, pnpm 12.26.0 und
die Renovate-Regel für die Override-Pakete sind umgesetzt.
[Bericht zur Umsetzung](2026-12-09-renovate-updates-umsetzung.md)

Nachtrag vom 9. Dezember: Node 24.24.0 ist als Sicherheitsausnahme für CI und Host übernommen;
die Docker-Basis wartet auf das offizielle Image, das nur noch für Alpine 3.24 und 3.25 erscheint.
Veröffentlicht wurde 24.24.0 am 9. Dezember, nicht am 7.; die Reife wäre am 16. Dezember erreicht.
[Bericht zu Node 24.24.0](2026-12-09-node-24-24-0-sicherheitsausnahme.md)

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).

**Nachtrag vom 23. Dezember 2026:** `bullmq` 6 ist mit 6.7.15 übernommen, das Verbindungsmodell
geprüft. `ioredis` 6 bleibt offen. [Bericht zu BullMQ 6](2026-12-23-bullmq-6.md)
