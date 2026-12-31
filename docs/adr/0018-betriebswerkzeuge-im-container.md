# ADR 0018 — Betriebswerkzeuge laufen in einem Einmal-Container

**Status**: Vorschlag, von der Produktverantwortung noch zu bestätigen
**Datum**: 2026-12-28

**Kontext**: Sicherung, Restore, Deploy-Prüfung, Erstanlage und Passwort-Reset liefen
bis `v0.2.1` als TypeScript auf dem Host. Der Server brauchte dafür pnpm, den ganzen
`node_modules`-Baum samt Entwicklungswerkzeugen und einen dort erzeugten
Prisma-Client, bei jedem Deployment neu. Damit liefen Installations-Hooks fremder
Pakete auf dem Produktivserver, mit den Rechten des Betreibers neben der `.env`.
Außerdem mussten Datenbank, Object-Store und ClamAV dafür Ports auf dem Host öffnen.

## Entscheidung

1. **Die Werkzeuge stecken im Worker-Image** (`dist/werkzeug/`, gebündelt wie der
   Worker). Es ist mit dem Release signiert und per Digest gebunden; der Prisma-Client
   ist beim Bau erzeugt.
2. **`infra/compose/docker-compose.werkzeug.yml` startet sie einzeln** und entfernt den
   Container danach: eigenes Compose-Projekt, ohne Linux-Capabilities, nur lesbares
   Dateisystem, Verbindung nur zu Datenbank, Object-Store und ClamAV. Verzeichnisse und
   Schlüssel für einzelne Aufgaben reicht der jeweilige Aufruf in
   `scripts/ops/werkzeug.sh` durch. Ins Internet kommt nur ein Restore, dessen Ziel
   außerhalb des Stacks liegt (`werkzeug-ausgang`).
3. **Node.js bleibt auf dem Host, ohne npm-Pakete.** Es prüft das signierte
   Update-Manifest und die `.env`, bevor das erste geprüfte Image da ist.
4. **Update und Rollback nutzen das Werkzeug des passenden Stands.** Die
   Pflichtsicherung vor dem Update läuft mit dem installierten Image. Ein Rollback auf
   einen Stand ohne Werkzeuge prüft mit der Fassung, von der er ausgeht.
5. Für den Betreiber: `./taxtronik werkzeug verify-chain | verify-deploy |
restore-selftest | secret-box-rewrap | interne-ablage-zurueck`. Backup, Restore und Passwort-Reset behalten
   ihre Kommandos.

## Konsequenzen

- Auf dem Server läuft kein Installations-Hook mehr. Postgres, SeaweedFS und ClamAV
  brauchen keinen Host-Port; das erlaubt die Netze ohne Internet aus
  [ADR 0019](0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md).
- Der Werkzeug-Container hat den Datenbank-Superuser wie `migrate`. Er lebt nur für
  einen Lauf und ist nicht erreichbar.
- Ohne Worker-Image läuft kein Werkzeug. `restore` auf einem neuen Server zieht es
  deshalb zuerst nach geprüftem Manifest.
- Nach einem Rollback auf `v0.2.1` brauchen dessen Befehle wieder pnpm auf dem Host.
- `localhost:5432` in `--target-url` (Restore, `verify-chain`) meint die Datenbank des Stacks; andere Ports auf
  `localhost` lehnt der Restore ab.

## Alternativen verworfen

- **Eigenes Werkzeug-Image**: ein drittes Image mit eigenem Digest im Manifest; der
  Inhalt ist weniger als 1 MB im Worker-Image.
- **Ausführung im laufenden Worker (`docker exec`)**: Der Worker hat bewusst weder den
  Superuser noch das Backup-Verzeichnis, und beim Restore steht er still.
- **Nur Produktionsabhängigkeiten auf dem Host**: spart Platz, lässt aber
  Installations-Hooks und Host-Ports bestehen.
