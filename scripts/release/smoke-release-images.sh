#!/usr/bin/env bash
# Startet exakt die lokal geladenen Release-Images als vollständigen Stack.
# Kein Registry-Push darf vor diesem Gate stattfinden.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE="$ROOT/infra/compose/docker-compose.yml"
APP="$ROOT/infra/compose/docker-compose.app.yml"
CI="$ROOT/infra/compose/docker-compose.ci.yml"
WERKZEUG="$ROOT/infra/compose/docker-compose.werkzeug.yml"

usage() {
  cat <<'EOF'
Usage: smoke-release-images.sh --web-image REF --worker-image REF --expected-revision SHA

Optionale ENV:
  TAXTRONIK_SMOKE_TIMEOUT   Compose-Wartezeit in Sekunden (Default: 480)
  TAXTRONIK_SMOKE_APP_PORT  lokaler Port der Kanzlei (Default: 3000)
  TAXTRONIK_SMOKE_PORTAL_PORT  lokaler Port des Mandantenportals (Default: 3001)
EOF
}

WEB_IMAGE=""
WORKER_IMAGE=""
EXPECTED_REVISION=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --web-image) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; WEB_IMAGE="$2"; shift 2 ;;
    --worker-image) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; WORKER_IMAGE="$2"; shift 2 ;;
    --expected-revision) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; EXPECTED_REVISION="$2"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unbekanntes Argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ -n "$WEB_IMAGE" && -n "$WORKER_IMAGE" && -n "$EXPECTED_REVISION" ]] || {
  usage >&2
  exit 2
}

# Vor jedem Containerstart und vor dem Cleanup prüfen. Ein nicht erreichbarer
# Daemon darf ebenfalls nicht als leere Umgebung gelten.
existing_containers="$(docker ps -a --format '{{.Names}}')"
if grep -E '^taxtronik-' <<<"$existing_containers" >&2; then
  echo "Bestehende taxtronik-Container gefunden; Smoke verweigert destruktives Aufräumen." >&2
  exit 1
fi

for ref in "$WEB_IMAGE" "$WORKER_IMAGE"; do
  docker image inspect "$ref" >/dev/null 2>&1 || {
    echo "Release-Image ist nicht lokal geladen: $ref" >&2
    exit 1
  }
done

docker run --rm --entrypoint sh "$WORKER_IMAGE" -eu -c '
  test "$(id -u)" = "1000"
  test -r /app/packages/db/scripts/migrate-deploy.sh
  test -r /app/packages/db/scripts/migrate-deploy.mjs
  test -r /app/packages/db/scripts/check-migration-line-endings.mjs
  test -r /app/packages/db/scripts/inspect-migration-recovery.mjs
  test -r /app/packages/db/scripts/open-migration.mjs
  test -r /app/packages/db/scripts/verify-migration-ledger.mjs
  test -r /app/packages/db/prisma/migrations/20260801003400_gwg_fail_closed_and_destruction/migration.sql
  test ! -w /app/packages/db/scripts/migrate-deploy.sh
  test ! -w /app/packages/db/scripts/migrate-deploy.mjs
  test ! -w /app/packages/db/scripts/check-migration-line-endings.mjs
  test ! -w /app/packages/db/scripts/inspect-migration-recovery.mjs
  test ! -w /app/packages/db/scripts/open-migration.mjs
  test ! -w /app/packages/db/scripts/verify-migration-ledger.mjs
  test ! -w /app/packages/db/prisma/migrations/20260801003400_gwg_fail_closed_and_destruction/migration.sql
' || {
  echo "Worker-Image hat fuer USER node unsichere Migrationsdateirechte." >&2
  exit 1
}

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/taxtronik-release-smoke.XXXXXX")"
ENV_FILE="$TMP_DIR/smoke.env"
OVERRIDE="$TMP_DIR/smoke.override.yml"

export TAXTRONIK_SMOKE_WEB_IMAGE="$WEB_IMAGE"
export TAXTRONIK_SMOKE_WORKER_IMAGE="$WORKER_IMAGE"
run_nonce="${TMP_DIR##*.}"
SMOKE_IMAGE_SUFFIX="${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-0}-${run_nonce,,}"
export TAXTRONIK_SMOKE_POSTGRES_IMAGE="taxtronik-postgres-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_REDIS_IMAGE="taxtronik-redis-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_REDIS_PORTAL_IMAGE="taxtronik-redis-portal-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_SEAWEEDFS_IMAGE="taxtronik-seaweedfs-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_AWSCLI_IMAGE="taxtronik-awscli-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_CLAMAV_IMAGE="taxtronik-clamav-release-smoke:$SMOKE_IMAGE_SUFFIX"
export TAXTRONIK_SMOKE_N8N_IMAGE="taxtronik-n8n-release-smoke:$SMOKE_IMAGE_SUFFIX"
SMOKE_TIMEOUT="${TAXTRONIK_SMOKE_TIMEOUT:-480}"
SMOKE_APP_PORT="${TAXTRONIK_SMOKE_APP_PORT:-3000}"
SMOKE_PORTAL_PORT="${TAXTRONIK_SMOKE_PORTAL_PORT:-3001}"
SMOKE_S3_WEB=smoke-s3-web-secret-with-more-than-thirty-two-characters
SMOKE_S3_PORTAL=smoke-s3-portal-secret-with-more-than-thirty-two-characters
SMOKE_S3_WORKER=smoke-s3-worker-secret-with-more-than-thirty-two-characters
cat >"$ENV_FILE" <<EOF
NODE_ENV=production
TAXTRONIK_VERSION=0.0.0-smoke
POSTGRES_PASSWORD=smoke-owner-password-32-characters-long
TAXTRONIK_APP_PASSWORD=smoke-app-password-32-characters-long
TAXTRONIK_PORTAL_PASSWORD=smoke-portal-password-32-characters-x
TAXTRONIK_OWNER_PASSWORD=smoke-container-owner-password-32-chars
TAXTRONIK_DRILL_PASSWORD=smoke-drill-password-32-characters-long
N8N_DB_PASSWORD=smoke-n8n-db-password-32-characters
DATABASE_URL=postgresql://taxtronik:smoke-owner-password-32-characters-long@localhost:5432/taxtronik?schema=public
DATABASE_APP_URL=postgresql://taxtronik_app:smoke-app-password-32-characters-long@localhost:5432/taxtronik?schema=public
REDIS_URL=redis://localhost:6380
REDIS_PASSWORD=smoke-redis-password-32-characters-long
REDIS_PASSWORD_WEB=smoke-redis-web-password-32-characters-long
REDIS_PASSWORD_PORTAL=smoke-redis-portal-password-32-characters-long
REDIS_PASSWORD_WORKER=smoke-redis-worker-password-32-characters-long
REDIS_PASSWORD_PORTAL_WORKER=smoke-redis-portal-worker-password-32-chars
AUTH_SECRET=smoke-auth-secret-with-more-than-thirty-two-characters
PORTAL_AUTH_SECRET=smoke-portal-auth-secret-with-more-than-thirty-two-characters
SECRET_BOX_KEY=smoke-secret-box-key-with-more-than-thirty-two-characters
NEXTAUTH_URL=https://staff.release-smoke.invalid
NEXTAUTH_TRUST_HOST=true
TRUST_PROXY_REQUIRED=false
PORTAL_PUBLIC_URL=https://portal.release-smoke.invalid
STAFF_COOKIE_DOMAIN=staff.release-smoke.invalid
PORTAL_COOKIE_DOMAIN=portal.release-smoke.invalid
S3_ACCESS_KEY=release-smoke-access
S3_SECRET_KEY=smoke-s3-secret-with-more-than-thirty-two-characters
S3_SECRET_KEY_WEB=$SMOKE_S3_WEB
S3_SECRET_KEY_PORTAL=$SMOKE_S3_PORTAL
S3_SECRET_KEY_WORKER=$SMOKE_S3_WORKER
S3_SECRET_KEY_INIT=smoke-s3-init-secret-with-more-than-thirty-two-characters
N8N_HMAC_SECRET=smoke-n8n-hmac-with-more-than-thirty-two-characters
N8N_ENCRYPTION_KEY=smoke-n8n-encryption-key-32-chars
N8N_RUNNERS_AUTH_TOKEN=smoke-n8n-runners-auth-token-32-characters
SMTP_HOST=smtp.release-smoke.invalid
SMTP_PORT=587
SMTP_FROM=release-smoke@example.invalid
APP_BIND=127.0.0.1
APP_BIND_PORT=$SMOKE_APP_PORT
PORTAL_BIND_PORT=$SMOKE_PORTAL_PORT
N8N_BIND=127.0.0.1
EOF

cat >"$OVERRIDE" <<'EOF'
services:
  app:
    image: ${TAXTRONIK_SMOKE_WEB_IMAGE:?web smoke image missing}
    volumes: !override []
  portal:
    image: ${TAXTRONIK_SMOKE_WEB_IMAGE:?web smoke image missing}
  worker:
    image: ${TAXTRONIK_SMOKE_WORKER_IMAGE:?worker smoke image missing}
  lesedienst:
    image: ${TAXTRONIK_SMOKE_WORKER_IMAGE:?worker smoke image missing}
  migrate:
    image: ${TAXTRONIK_SMOKE_WORKER_IMAGE:?worker smoke image missing}
  backup-dir-init:
    image: ${TAXTRONIK_SMOKE_WORKER_IMAGE:?worker smoke image missing}
    volumes: !override
      - smoke_backups:/app/backups
  seaweedfs:
    image: ${TAXTRONIK_SMOKE_SEAWEEDFS_IMAGE:?SeaweedFS smoke image missing}
  seaweedfs-init:
    image: ${TAXTRONIK_SMOKE_AWSCLI_IMAGE:?AWS CLI smoke image missing}
  clamav:
    image: ${TAXTRONIK_SMOKE_CLAMAV_IMAGE:?ClamAV smoke image missing}
  n8n:
    volumes: !override
      - n8n_data:/home/node/.n8n

volumes:
  smoke_backups:
EOF

# Ein eigener Projektname verhindert, dass `down -v --remove-orphans` auf
# wiederverwendeten Runnern Ressourcen eines fremden Compose-Projekts trifft.
SMOKE_PROJECT_NAME="taxtronik-release-smoke-$SMOKE_IMAGE_SUFFIX"
# Die CI-Datei folgt der App-Datei, damit ihr gebautes n8n-Image (inklusive
# Workflows) das digest-gepinnte Basisimage ersetzt; der letzte Smoke-Override
# setzt ausschließlich die beiden zu prüfenden Release-Images und Volumes.
COMPOSE=(docker compose --project-name "$SMOKE_PROJECT_NAME" --env-file "$ENV_FILE" -f "$BASE" -f "$APP" -f "$CI" -f "$OVERRIDE")

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ $status -ne 0 ]]; then
    echo "--- Release-Image-Smoke fehlgeschlagen: Containerstatus ---" >&2
    "${COMPOSE[@]}" ps >&2 || true
    echo "--- Release-Image-Smoke: letzte Logs ---" >&2
    "${COMPOSE[@]}" logs --no-color --tail 160 app portal worker lesedienst migrate n8n postgres redis redis-portal seaweedfs clamav >&2 || true
  fi
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  docker image rm \
    "$TAXTRONIK_SMOKE_POSTGRES_IMAGE" \
    "$TAXTRONIK_SMOKE_REDIS_IMAGE" "$TAXTRONIK_SMOKE_REDIS_PORTAL_IMAGE" \
    "$TAXTRONIK_SMOKE_SEAWEEDFS_IMAGE" \
    "$TAXTRONIK_SMOKE_AWSCLI_IMAGE" \
    "$TAXTRONIK_SMOKE_CLAMAV_IMAGE" \
    "$TAXTRONIK_SMOKE_N8N_IMAGE" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
  exit "$status"
}
trap cleanup EXIT INT TERM

"${COMPOSE[@]}" config --quiet

# Gepinnte Infrastruktur darf einmalig geladen werden. Die CI-Override-Images
# backen sämtliche Workspace-Init-/Config-/Workflow-Dateien per gestreamtem
# Build-Context ein, weil der Forgejo-Daemon keine Bind-Mount-Pfade des
# Job-Containers sehen kann.
# Danach läuft `up` mit --pull never, sodass Web/Worker garantiert die eben
# gebauten lokalen Images und nicht gleichnamige Registry-Artefakte verwenden.
"${COMPOSE[@]}" pull n8n-runner
"${COMPOSE[@]}" build postgres redis redis-portal seaweedfs seaweedfs-init clamav n8n
"${COMPOSE[@]}" up --pull never -d --wait --wait-timeout "$SMOKE_TIMEOUT" seaweedfs
"${COMPOSE[@]}" run --rm --no-deps seaweedfs-init
"${COMPOSE[@]}" up --pull never -d --wait --wait-timeout "$SMOKE_TIMEOUT" app portal worker lesedienst n8n

kanzlei_url="http://127.0.0.1:${SMOKE_APP_PORT}"
portal_url="http://127.0.0.1:${SMOKE_PORTAL_PORT}"
for url in "$kanzlei_url" "$portal_url"; do
  payload="$(curl --fail --silent --show-error --max-time 10 "$url/api/health")"
  printf '%s' "$payload" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' || {
    echo "Readiness von $url meldet nicht status=ok: $payload" >&2
    exit 1
  }
done

docker logs taxtronik-worker 2>&1 | grep -q 'worker: ready' || {
  echo "Worker-Ready-Marker fehlt." >&2
  exit 1
}

# Aus dem Web-Container heraus: Netz, Adresse und Dienst passen zusammen, und die
# Umgebung des Lesediensts enthaelt keine Zugaenge.
docker exec taxtronik-app node -e '
  fetch(new URL("/bereit", process.env.LESEDIENST_URL)).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))
' || {
  echo "Der Web-Container erreicht den Lesedienst nicht." >&2
  exit 1
}
if docker exec taxtronik-lesedienst env | grep -Eq '^[A-Z0-9_]*(DATABASE|SECRET|PASSWORD|TOKEN|KEY|REDIS|S3_)'; then
  echo "Der Lesedienst traegt Zugaenge in seiner Umgebung." >&2
  exit 1
fi
# Die Webdienste verbinden nur ueber ihre Rolle mit RLS. Das Portal traegt ausserdem
# keinen Zugang und kein Geheimnis der Kanzlei (docs/adr/0027). Gemeldet werden nur
# Namen, nie Werte.
fremd='^(DATABASE_URL|DATABASE_DRILL_URL|POSTGRES_PASSWORD|TAXTRONIK_[A-Z]+_PASSWORD)='
fremd_portal="$fremd|^(SECRET_BOX|SMTP|N8N|RISK_LAYER|ELSTER|TSA|LICENSE|UPDATE|BACKUP|WEBAUTHN|STAFF)_"
for eintrag in "taxtronik-app $fremd" "taxtronik-portal $fremd_portal"; do
  umgebung="$(docker exec "${eintrag%% *}" env)"
  if grep -E "${eintrag#* }" <<<"$umgebung" | cut -d= -f1 >&2; then
    echo "${eintrag%% *} traegt fremde Zugaenge in seiner Umgebung." >&2
    exit 1
  fi
done
[[ "$(docker exec taxtronik-app printenv AUTH_SECRET)" != "$(docker exec taxtronik-portal printenv AUTH_SECRET)" ]] || {
  echo "Kanzlei und Mandantenportal teilen sich den Sitzungsschluessel." >&2
  exit 1
}

# Seiten, Routen und Server-Actions des anderen Prozesses gibt es im Image nicht.
docker cp taxtronik-app:/app/apps/web "$TMP_DIR/web" >/dev/null
node "$ROOT/scripts/ci/check-prozesstrennung.mjs" "$kanzlei_url" "$portal_url" "$TMP_DIR/web"
node "$ROOT/scripts/ci/check-redirect-locations.mjs" "$kanzlei_url" "$portal_url"

# Die Betriebswerkzeuge laufen im selben Image als Einmal-Container (ADR 0018),
# hier an den Netzen dieses Stacks: Bereitschaft, Sicherung samt Restore, Kette.
werkzeug() {
  S3_SECRET_KEY_WEB="$SMOKE_S3_WEB" S3_SECRET_KEY_PORTAL="$SMOKE_S3_PORTAL" S3_SECRET_KEY_WORKER="$SMOKE_S3_WORKER" \
    TAXTRONIK_WERKZEUG_IMAGE="$WORKER_IMAGE" docker compose --project-name "$SMOKE_PROJECT_NAME-werkzeug" \
    --env-file "$ENV_FILE" -f "$WERKZEUG" run --rm -T --no-deps \
    -e S3_SECRET_KEY_WEB -e S3_SECRET_KEY_PORTAL -e S3_SECRET_KEY_WORKER werkzeug "$@" </dev/null || {
    echo "Werkzeug-Container fehlgeschlagen: $*" >&2
    exit 1
  }
}
werkzeug node dist/werkzeug/verify-deploy.js
werkzeug sh /app/scripts/restore-selftest.sh

expected_web_id="$(docker image inspect --format '{{.Id}}' "$WEB_IMAGE")"
expected_worker_id="$(docker image inspect --format '{{.Id}}' "$WORKER_IMAGE")"
actual_worker_id="$(docker inspect --format '{{.Image}}' taxtronik-worker)"
for container in taxtronik-app taxtronik-portal; do
  actual_web_id="$(docker inspect --format '{{.Image}}' "$container")"
  [[ "$actual_web_id" == "$expected_web_id" ]] || {
    echo "$container nutzt falsches Image: $actual_web_id != $expected_web_id" >&2
    exit 1
  }
done
[[ "$actual_worker_id" == "$expected_worker_id" ]] || {
  echo "Worker-Container nutzt falsches Image: $actual_worker_id != $expected_worker_id" >&2
  exit 1
}

for container in taxtronik-app taxtronik-portal taxtronik-worker; do
  revision="$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")"
  [[ "$revision" == "$EXPECTED_REVISION" ]] || {
    echo "$container trägt falsches Revision-Label: $revision != $EXPECTED_REVISION" >&2
    exit 1
  }
done

echo "OK: Release-Images als vollständiger Stack healthy (Revision $EXPECTED_REVISION)."
