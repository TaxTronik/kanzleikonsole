#!/usr/bin/env bash
# =============================================================================
# Vertragstest der Konsole gegen einen echten fibu-Dienst (fibu-Anbindung F5).
#
#   bash scripts/fibu/vertragstest.sh <fibu-checkout> [<commit>]
#
# Baut fibu-api und fibu-migrate aus genau dem Commit, aus dem
# packages/fibu-contract vendort ist (VENDOR.json, `quelle.commit`; ein anderer
# Commit nur ausdrücklich als zweites Argument), aus `git archive` des
# Checkouts, entpackt in ein eigenes Verzeichnis (der Arbeitsbaum dort bleibt
# unberührt; ein Tar über stdin würde .dockerignore nicht anwenden, und die
# Prüfungen im Image brächen ab). Startet PostgreSQL (Image
# aus dem Dockerfile dieses Commits), den Migrationsläufer und die API mit
# Geheimnissen nur als Dateien, veröffentlicht die API nur auf 127.0.0.1 und
# führt packages/fibu-client/src/__tests__/vertrag-dienst.test.ts mit dem
# echten Client aus. Alle Werte sind Wegwerfwerte dieses Laufs; sie gehen nie
# in eine Kommandozeile. Container, Volume und Netz tragen das Präfix
# FIBU_VERTRAG_PRAEFIX (Standard fibu-vertrag-<pid>) und werden am Ende
# entfernt; Port FIBU_VERTRAG_PORT (Standard 33390).
#
# Gleiches Vorgehen wie image/laufprobe.sh im fibu-Repository (Geheimnisse in
# einem Volume über einen Hilfscontainer mit `docker cp`), hier mit
# veröffentlichtem Port und dem Test der Konsole.
# =============================================================================

set -euo pipefail
umask 077
# Unter Git Bash (Windows): keine MSYS-Pfadumwandlung der Docker-Argumente;
# Pfade des Hosts für node, docker cp und vitest über cygpath.
export MSYS_NO_PATHCONV=1
nativ() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

FIBU=${1:?Aufruf: vertragstest.sh <fibu-checkout> [<commit>]}
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
VENDOR_COMMIT="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).quelle.commit)' "$(nativ "$WURZEL/packages/fibu-contract/VENDOR.json")")"
COMMIT=${2:-$VENDOR_COMMIT}
P=${FIBU_VERTRAG_PRAEFIX:-fibu-vertrag-$$}
PORT=${FIBU_VERTRAG_PORT:-33390}
[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || { echo "vertragstest: Commit muss vollständig sein" >&2; exit 64; }
[[ $P =~ ^[a-z0-9][a-z0-9-]{0,40}$ ]] || { echo "vertragstest: Präfix ungültig" >&2; exit 64; }
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || { echo "vertragstest: Port ungültig" >&2; exit 64; }
git -C "$FIBU" cat-file -e "$COMMIT^{commit}" 2>/dev/null ||
  { echo "vertragstest: Commit $COMMIT fehlt im fibu-Checkout" >&2; exit 64; }
[[ $COMMIT == "$VENDOR_COMMIT" ]] ||
  echo "vertragstest: WARNUNG: Commit weicht vom vendorten Vertrag ab ($VENDOR_COMMIT)" >&2

PG_IMAGE="$(git -C "$FIBU" show "$COMMIT:Dockerfile" | sed -n 's/^ARG POSTGRES_IMAGE=//p')"
[[ $PG_IMAGE == postgres:18-alpine@sha256:* ]] ||
  { echo "vertragstest: POSTGRES_IMAGE nicht im Dockerfile von fibu" >&2; exit 1; }
API_IMAGE="$P-api:${COMMIT:0:12}"
MIGRATE_IMAGE="$P-migrate:${COMMIT:0:12}"

TMP="$(mktemp -d)"
aufraeumen() {
  docker rm -f "$P-api" "$P-db" "$P-fuell" "$P-migrate" >/dev/null 2>&1 || true
  docker volume rm "$P-geheim" >/dev/null 2>&1 || true
  docker network rm "$P-netz" >/dev/null 2>&1 || true
  docker image rm "$API_IMAGE" "$MIGRATE_IMAGE" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap aufraeumen EXIT
melde() { printf 'vertragstest: %s\n' "$*"; }
fehler() {
  printf 'vertragstest: FEHLER: %s\n' "$*" >&2
  exit 1
}

melde "baue fibu-api und fibu-migrate aus fibu@${COMMIT:0:12}"
mkdir -p "$TMP/fibu"
git -C "$FIBU" -c core.autocrlf=false archive "$COMMIT" | tar -x -C "$TMP/fibu"
for ziel in api migrate; do
  bild="$API_IMAGE"
  [[ $ziel == migrate ]] && bild="$MIGRATE_IMAGE"
  docker build -q --target "$ziel" --build-arg FIBU_VERSION=0.0.0-vertrag -t "$bild" \
    "$(nativ "$TMP/fibu")" >/dev/null || fehler "Build $ziel gescheitert"
done

# --- Wegwerfwerte dieses Laufs ------------------------------------------------
mkdir -p "$TMP/geheim" "$TMP/test"
node --input-type=module - "$(nativ "$TMP")" "$P-db" <<'JS'
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [tmp, host] = process.argv.slice(2);
const pw = () => randomBytes(24).toString('hex');
const [su, owner, app] = [pw(), pw(), pw()];
const token = randomBytes(32).toString('base64url');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const geheim = {
  pg_superuser_passwort: su,
  superuser_url: `postgresql://fibu:${su}@${host}:5432/fibu?sslmode=disable`,
  owner_url: `postgresql://fibu_owner:${owner}@${host}:5432/fibu?sslmode=disable`,
  owner_passwort: owner,
  app_passwort: app,
  datenbank_url: `postgresql://fibu_app:${app}@${host}:5432/fibu?sslmode=disable`,
  dienst_tokens: token,
  akteur_schluessel: `konsole-vertrag=${spki}`,
};
// Lesbar für die Benutzer der Images (70, 10003); nur Wegwerfwerte.
for (const [name, wert] of Object.entries(geheim)) {
  writeFileSync(join(tmp, 'geheim', name), `${wert}\n`, { mode: 0o644 });
}
writeFileSync(join(tmp, 'test', 'token'), `${token}\n`, { mode: 0o600 });
writeFileSync(join(tmp, 'test', 'schluessel.pem'), privateKey.export({ format: 'pem', type: 'pkcs8' }), {
  mode: 0o600,
});
JS
# umask 077 gilt auch für node (0o644 wird 0600): Rechte ausdrücklich setzen.
chmod 0755 "$TMP/geheim"
chmod 0644 "$TMP/geheim"/*

docker network create "$P-netz" >/dev/null
docker volume create "$P-geheim" >/dev/null
docker create --name "$P-fuell" -v "$P-geheim:/geheim" "$PG_IMAGE" true >/dev/null
docker cp "$(nativ "$TMP/geheim")/." "$P-fuell:/geheim" >/dev/null
docker rm "$P-fuell" >/dev/null
GEHEIM=(-v "$P-geheim:/run/secrets:ro")
HAERTUNG=(--read-only --cap-drop ALL --security-opt no-new-privileges)

docker run -d --name "$P-db" --network "$P-netz" "${GEHEIM[@]}" \
  -e POSTGRES_USER=fibu -e POSTGRES_DB=fibu \
  -e POSTGRES_PASSWORD_FILE=/run/secrets/pg_superuser_passwort "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$P-db" pg_isready -U fibu -d fibu -h 127.0.0.1 >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$P-db" pg_isready -U fibu -d fibu -h 127.0.0.1 >/dev/null || fehler 'PostgreSQL nicht bereit'

docker run --name "$P-migrate" --network "$P-netz" "${HAERTUNG[@]}" \
  --tmpfs /tmp --tmpfs /var/lib/postgresql "${GEHEIM[@]}" \
  -e FIBU_DB_SUPERUSER_URL_DATEI=/run/secrets/superuser_url \
  -e FIBU_DB_OWNER_URL_DATEI=/run/secrets/owner_url \
  -e FIBU_DB_OWNER_PASSWORD_DATEI=/run/secrets/owner_passwort \
  -e FIBU_DB_APP_PASSWORD_DATEI=/run/secrets/app_passwort \
  "$MIGRATE_IMAGE" >"$TMP/migrate.log" 2>&1 || { cat "$TMP/migrate.log" >&2; fehler 'migrate gescheitert'; }
melde "migrate: $(tail -1 "$TMP/migrate.log")"

docker run -d --name "$P-api" --network "$P-netz" "${HAERTUNG[@]}" --tmpfs /tmp "${GEHEIM[@]}" \
  -p "127.0.0.1:$PORT:3300" \
  -e FIBU_SERVICE_TOKENS_DATEI=/run/secrets/dienst_tokens \
  -e FIBU_ACTOR_PUBLIC_KEYS_DATEI=/run/secrets/akteur_schluessel \
  -e DATABASE_URL_DATEI=/run/secrets/datenbank_url \
  "$API_IMAGE" >/dev/null
status=''
for _ in $(seq 1 90); do
  status="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$P-api")"
  [[ $status == 'running healthy' || $status == exited* ]] && break
  sleep 1
done
[[ $status == 'running healthy' ]] || { docker logs "$P-api" >&2 || true; fehler "api nicht gesund ($status)"; }
melde "fibu-api gesund auf 127.0.0.1:$PORT"

cd "$WURZEL"
FIBU_VERTRAG_URL="http://127.0.0.1:$PORT" \
  FIBU_VERTRAG_TOKEN_DATEI="$(nativ "$TMP/test/token")" \
  FIBU_VERTRAG_SCHLUESSEL_DATEI="$(nativ "$TMP/test/schluessel.pem")" \
  FIBU_VERTRAG_KID=konsole-vertrag \
  pnpm --filter @taxtronik/fibu-client exec vitest run src/__tests__/vertrag-dienst.test.ts ||
  { docker logs "$P-api" 2>&1 | tail -40 >&2 || true; fehler 'Vertragstest rot'; }
melde "Vertragstest gegen fibu@${COMMIT:0:12} bestanden"
