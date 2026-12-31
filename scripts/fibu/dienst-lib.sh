#!/usr/bin/env bash
# =============================================================================
# Gemeinsame Bausteine: ein fibu-Dienst aus genau einem Commit für Prüfläufe
# der Konsole (Vertragstest scripts/fibu/vertragstest.sh, F5; E2E
# scripts/fibu/e2e-dienst.sh, F6). Wird mit `source` geladen; der Aufrufer
# setzt `set -euo pipefail` und `umask 077`.
#
# Ablauf wie image/laufprobe.sh im fibu-Repository: Images aus `git archive`
# des Commits (entpackt, damit .dockerignore gilt), PostgreSQL mit dem Image
# aus dem Dockerfile dieses Commits, Migrationsläufer, API, optional Worker.
# Geheimnisse sind Wegwerfwerte dieses Laufs, liegen nur als Dateien in einem
# Volume (über einen Hilfscontainer mit `docker cp`) und gehen nie in eine
# Kommandozeile. Alle Container, das Volume und das Netz tragen das Präfix des
# Aufrufers und werden mit `fibu_aufraeumen` entfernt.
# =============================================================================

# Unter Git Bash (Windows): keine MSYS-Pfadumwandlung der Docker-Argumente;
# Pfade des Hosts für node, docker cp und vitest über cygpath.
export MSYS_NO_PATHCONV=1
fibu_nativ() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

FIBU_HAERTUNG=(--read-only --cap-drop ALL --security-opt no-new-privileges)

# Commit des vendorten Vertrags (packages/fibu-contract/VENDOR.json).
fibu_vendor_commit() {
  local wurzel=$1
  node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).quelle.commit)' \
    "$(fibu_nativ "$wurzel/packages/fibu-contract/VENDOR.json")"
}

# Prüft Commit und Präfix; setzt FIBU_PG_IMAGE aus dem Dockerfile des Commits.
# Entfernt dann Reste desselben Präfixes: Bricht jemand einen CI-Lauf ab, läuft
# dessen Aufräumschritt nicht, und Netz und Port blieben belegt.
fibu_vorbereiten() {
  local fibu=$1 commit=$2 praefix=$3
  [[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "fibu-dienst: Commit muss vollständig sein" >&2; return 64; }
  [[ $praefix =~ ^[a-z0-9][a-z0-9-]{0,40}$ ]] || { echo "fibu-dienst: Präfix ungültig" >&2; return 64; }
  git -C "$fibu" cat-file -e "$commit^{commit}" 2>/dev/null ||
    { echo "fibu-dienst: Commit $commit fehlt im fibu-Checkout" >&2; return 64; }
  FIBU_PG_IMAGE="$(git -C "$fibu" show "$commit:Dockerfile" | sed -n 's/^ARG POSTGRES_IMAGE=//p')"
  [[ $FIBU_PG_IMAGE == postgres:18-alpine@sha256:* ]] ||
    { echo "fibu-dienst: POSTGRES_IMAGE nicht im Dockerfile von fibu" >&2; return 1; }
  fibu_aufraeumen "$praefix" "$commit"
}

# Name des Images eines Ziels (api, migrate, worker) für Präfix und Commit.
fibu_image() { printf '%s-%s:%s' "$1" "$2" "${3:0:12}"; }

# Baut die genannten Ziele aus `git archive` des Commits nach $tmp/fibu.
fibu_bauen() {
  local fibu=$1 commit=$2 tmp=$3 praefix=$4 ziel
  shift 4
  mkdir -p "$tmp/fibu"
  git -C "$fibu" -c core.autocrlf=false archive "$commit" | tar -x -C "$tmp/fibu"
  for ziel in "$@"; do
    docker build -q --target "$ziel" --build-arg FIBU_VERSION=0.0.0-pruefung \
      -t "$(fibu_image "$praefix" "$ziel" "$commit")" "$(fibu_nativ "$tmp/fibu")" >/dev/null ||
      { echo "fibu-dienst: Build $ziel gescheitert" >&2; return 1; }
  done
}

# Wegwerfwerte: $tmp/geheim/* (für die Images, lesbar für deren Benutzer) und
# je Aufrufer des Dienstes $tmp/<verzeichnis>/{token,schluessel.pem,schluessel.b64}
# (für die Konsole, nur Eigentümer): `konsole` für den Aufrufer `kanzlei`
# (KANZLEI, PRUEFER, SYSTEM; kid wie übergeben) und `portal` für den Aufrufer
# `portal` (nur MANDANT; kid mit `-portal`). schluessel.b64 ist das Format der
# Konsole-Konfiguration (FIBU_ACTOR_PRIVATE_KEY[_FILE]: base64 des PKCS8-DER),
# schluessel.pem das des Vertragstests.
fibu_geheimnisse() {
  local tmp=$1 db_host=$2 kid=$3
  mkdir -p "$tmp/geheim" "$tmp/konsole" "$tmp/portal"
  node --input-type=module - "$(fibu_nativ "$tmp")" "$db_host" "$kid" <<'JS'
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [tmp, host, kid] = process.argv.slice(2);
const pw = () => randomBytes(24).toString('hex');
const [su, owner, app] = [pw(), pw(), pw()];
const zugaenge = [
  { verzeichnis: 'konsole', aufrufer: 'kanzlei', kid, arten: 'KANZLEI+PRUEFER+SYSTEM' },
  { verzeichnis: 'portal', aufrufer: 'portal', kid: `${kid}-portal`, arten: 'MANDANT' },
].map((zugang) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { ...zugang, token: randomBytes(32).toString('base64url'), privateKey, spki };
});
const geheim = {
  pg_superuser_passwort: su,
  superuser_url: `postgresql://fibu:${su}@${host}:5432/fibu?sslmode=disable`,
  owner_url: `postgresql://fibu_owner:${owner}@${host}:5432/fibu?sslmode=disable`,
  owner_passwort: owner,
  app_passwort: app,
  datenbank_url: `postgresql://fibu_app:${app}@${host}:5432/fibu?sslmode=disable`,
  dienst_tokens: zugaenge.map((z) => `${z.aufrufer}:${z.token}`).join('\n'),
  akteur_schluessel: zugaenge.map((z) => `${z.aufrufer}:${z.kid}:${z.arten}=${z.spki}`).join('\n'),
};
// Lesbar für die Benutzer der Images (70, 10002, 10003); nur Wegwerfwerte.
for (const [name, wert] of Object.entries(geheim)) {
  writeFileSync(join(tmp, 'geheim', name), `${wert}\n`, { mode: 0o644 });
}
for (const { verzeichnis, token, privateKey } of zugaenge) {
  const pkcs8 = (format) => privateKey.export({ format, type: 'pkcs8' });
  const dateien = {
    token: `${token}\n`,
    'schluessel.pem': pkcs8('pem'),
    'schluessel.b64': `${pkcs8('der').toString('base64')}\n`,
  };
  for (const [name, wert] of Object.entries(dateien)) {
    writeFileSync(join(tmp, verzeichnis, name), wert, { mode: 0o600 });
  }
}
JS
  # umask 077 gilt auch für node (0o644 wird 0600): Rechte ausdrücklich setzen.
  chmod 0755 "$tmp/geheim"
  chmod 0644 "$tmp/geheim"/*
}

# Netz, Volume mit den Geheimnissen, PostgreSQL und Migrationsläufer.
fibu_db_und_migration() {
  local praefix=$1 commit=$2 tmp=$3
  docker network create "$praefix-netz" >/dev/null
  docker volume create "$praefix-geheim" >/dev/null
  docker create --name "$praefix-fuell" -v "$praefix-geheim:/geheim" "$FIBU_PG_IMAGE" true >/dev/null
  docker cp "$(fibu_nativ "$tmp/geheim")/." "$praefix-fuell:/geheim" >/dev/null
  docker rm "$praefix-fuell" >/dev/null
  docker run -d --name "$praefix-db" --network "$praefix-netz" -v "$praefix-geheim:/run/secrets:ro" \
    -e POSTGRES_USER=fibu -e POSTGRES_DB=fibu \
    -e POSTGRES_PASSWORD_FILE=/run/secrets/pg_superuser_passwort "$FIBU_PG_IMAGE" >/dev/null
  local _
  for _ in $(seq 1 60); do
    docker exec "$praefix-db" pg_isready -U fibu -d fibu -h 127.0.0.1 >/dev/null 2>&1 && break
    sleep 1
  done
  docker exec "$praefix-db" pg_isready -U fibu -d fibu -h 127.0.0.1 >/dev/null ||
    { echo "fibu-dienst: PostgreSQL nicht bereit" >&2; return 1; }
  docker run --name "$praefix-migrate" --network "$praefix-netz" "${FIBU_HAERTUNG[@]}" \
    --tmpfs /tmp --tmpfs /var/lib/postgresql -v "$praefix-geheim:/run/secrets:ro" \
    -e FIBU_DB_SUPERUSER_URL_DATEI=/run/secrets/superuser_url \
    -e FIBU_DB_OWNER_URL_DATEI=/run/secrets/owner_url \
    -e FIBU_DB_OWNER_PASSWORD_DATEI=/run/secrets/owner_passwort \
    -e FIBU_DB_APP_PASSWORD_DATEI=/run/secrets/app_passwort \
    "$(fibu_image "$praefix" migrate "$commit")" >"$tmp/migrate.log" 2>&1 ||
    { cat "$tmp/migrate.log" >&2; echo "fibu-dienst: migrate gescheitert" >&2; return 1; }
}

# API, veröffentlicht nur auf der genannten Adresse (z. B. 127.0.0.1:3300); wartet auf „healthy“.
# Im eigenen Netz zusätzlich unter dem Namen des verwalteten Dienstes
# `fibu-api` erreichbar (für Prüfstacks, deren Konsole diesem Netz beitritt).
fibu_api_starten() {
  local praefix=$1 commit=$2 bindung=$3 status='' _
  docker run -d --name "$praefix-api" --network "$praefix-netz" --network-alias fibu-api \
    "${FIBU_HAERTUNG[@]}" --tmpfs /tmp -v "$praefix-geheim:/run/secrets:ro" -p "$bindung:3300" \
    -e FIBU_SERVICE_TOKENS_DATEI=/run/secrets/dienst_tokens \
    -e FIBU_ACTOR_PUBLIC_KEYS_DATEI=/run/secrets/akteur_schluessel \
    -e DATABASE_URL_DATEI=/run/secrets/datenbank_url \
    "$(fibu_image "$praefix" api "$commit")" >/dev/null
  for _ in $(seq 1 90); do
    status="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$praefix-api")"
    [[ $status == 'running healthy' || $status == exited* ]] && break
    sleep 1
  done
  [[ $status == 'running healthy' ]] ||
    { docker logs "$praefix-api" >&2 || true; echo "fibu-dienst: api nicht gesund ($status)" >&2; return 1; }
}

# Worker ohne Siegel und Zeitstempeldienst: Abgaben, Exporte und Prüfungen
# laufen, Siegelaufträge brechen sichtbar ab (KONFIGURATION_FEHLT). Nur für
# Prüfläufe; im Betrieb startet ihn docker-compose.fibu.yml mit allem.
fibu_worker_starten() {
  local praefix=$1 commit=$2
  docker run -d --name "$praefix-worker" --network "$praefix-netz" "${FIBU_HAERTUNG[@]}" --tmpfs /tmp \
    -v "$praefix-geheim:/run/secrets:ro" \
    -e DATABASE_URL_DATEI=/run/secrets/datenbank_url \
    -e FIBU_WORKER_INTERVALL_MS=1000 \
    "$(fibu_image "$praefix" worker "$commit")" >/dev/null
  sleep 3
  [[ "$(docker inspect -f '{{.State.Status}}' "$praefix-worker")" == running ]] ||
    { docker logs "$praefix-worker" >&2 || true; echo "fibu-dienst: worker läuft nicht" >&2; return 1; }
}

# Entfernt Container, Volume, Netz und Images des Präfixes (Fehler werden ignoriert).
fibu_aufraeumen() {
  local praefix=$1 commit=$2 ziel
  docker rm -f "$praefix-api" "$praefix-worker" "$praefix-db" "$praefix-fuell" "$praefix-migrate" \
    >/dev/null 2>&1 || true
  docker volume rm "$praefix-geheim" >/dev/null 2>&1 || true
  docker network rm "$praefix-netz" >/dev/null 2>&1 || true
  for ziel in api migrate worker; do
    docker image rm "$(fibu_image "$praefix" "$ziel" "$commit")" >/dev/null 2>&1 || true
  done
}
