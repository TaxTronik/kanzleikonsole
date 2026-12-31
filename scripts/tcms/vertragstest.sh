#!/usr/bin/env bash
# =============================================================================
# Vertragstest der Konsole gegen einen echten TCMS-Dienst.
#
#   bash scripts/tcms/vertragstest.sh <tcms-checkout> [<commit>]
#
# Baut tcms-api und tcms-migrate aus genau dem Commit, aus dem
# packages/tcms-contract vendort ist (VENDOR.json, `quelle.commit`; ein anderer
# Commit nur ausdrücklich als zweites Argument), startet PostgreSQL, den
# Migrationsläufer und die API, spielt die Demodaten ein und führt
# vertrag.contract.test.ts (packages/tcms-client) mit dem echten Client aus.
# Die Images enthalten keinen Seed; er läuft im Build-Stage `bau` desselben
# Dockerfiles, der tsx und die Abhängigkeiten mitbringt.
#
# Der Dienst kennt zwei Aufrufer mit je eigenem Token und Schlüssel: `kanzlei`
# (KANZLEI und SYSTEM) und `portal` (nur MANDANT). Die Suite prüft beide.
#
# Die TCMS-Images lesen ihre Werte aus Umgebungsvariablen. Die Wegwerfwerte
# dieses Laufs stehen in Dateien (--env-file), nie in einer Kommandozeile.
# Container, Netz und Images tragen das Präfix TCMS_VERTRAG_PRAEFIX (Standard
# tcms-vertrag-<pid>) und werden am Ende entfernt. Die API ist nur auf
# 127.0.0.1 erreichbar, Port TCMS_VERTRAG_PORT (Standard 23290).
# =============================================================================

set -euo pipefail
umask 077
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"

TCMS=${1:?Aufruf: vertragstest.sh <tcms-checkout> [<commit>]}
VENDOR_COMMIT="$(node -p 'require(process.argv[1]).quelle.commit' "$WURZEL/packages/tcms-contract/VENDOR.json")"
COMMIT=${2:-$VENDOR_COMMIT}
P=${TCMS_VERTRAG_PRAEFIX:-tcms-vertrag-$$}
PORT=${TCMS_VERTRAG_PORT:-23290}
HAERTUNG=(--read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp)

melde() { printf 'vertragstest: %s\n' "$*"; }
fehler() {
  printf 'vertragstest: FEHLER: %s\n' "$*" >&2
  exit 1
}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || fehler 'Port ungültig'
[[ $P =~ ^[a-z0-9][a-z0-9-]{0,40}$ ]] || fehler 'Präfix ungültig'
[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || fehler 'Commit muss vollständig sein'
git -C "$TCMS" cat-file -e "$COMMIT^{commit}" 2>/dev/null || fehler "Commit $COMMIT fehlt im TCMS-Checkout"
[[ $COMMIT == "$VENDOR_COMMIT" ]] ||
  echo "vertragstest: WARNUNG: Commit weicht vom vendorten Vertrag ab ($VENDOR_COMMIT)" >&2
PG_IMAGE="$(git -C "$TCMS" show "$COMMIT:Dockerfile" | sed -n 's/^ARG POSTGRES_IMAGE=//p')"
[[ $PG_IMAGE == postgres:18-alpine@sha256:* ]] || fehler 'POSTGRES_IMAGE nicht im Dockerfile von tcms'

image() { printf '%s-%s:%s' "$P" "$1" "${COMMIT:0:12}"; }
container_entfernen() {
  docker rm -f -v "$P-api" "$P-seed" "$P-migrate" "$P-db" >/dev/null 2>&1 || true
  docker network rm "$P-netz" >/dev/null 2>&1 || true
  docker image rm "$(image api)" "$(image migrate)" "$(image bau)" >/dev/null 2>&1 || true
}
# Bricht jemand einen CI-Lauf ab, läuft dessen Aufräumschritt nicht, und Netz
# und Port blieben belegt.
container_entfernen
TMP="$(mktemp -d)"
trap 'container_entfernen; rm -rf "$TMP"' EXIT

melde "baue tcms-api und tcms-migrate aus tcms@${COMMIT:0:12}"
mkdir "$TMP/tcms"
git -C "$TCMS" archive "$COMMIT" | tar -x -C "$TMP/tcms"
for ziel in api migrate bau; do
  docker build -q --target "$ziel" --build-arg TCMS_VERSION=0.0.0-pruefung \
    -t "$(image "$ziel")" "$TMP/tcms" >/dev/null || fehler "Build $ziel gescheitert"
done

node --input-type=module - "$TMP" "$P-db" "$PORT" <<'JS'
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [tmp, host, port] = process.argv.slice(2);
const zufall = () => randomBytes(32).toString('hex');
const [su, owner, app] = [zufall(), zufall(), zufall()];
const base64 = (key, type) => key.export({ format: 'der', type }).toString('base64');
const zugang = (aufrufer, kid, arten) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const token = zufall();
  return {
    kid,
    token,
    privat: base64(privateKey, 'pkcs8'),
    tokenEintrag: `${aufrufer}:${token}`,
    schluesselEintrag: `${aufrufer}:${kid}:${arten}=${base64(publicKey, 'spki')}`,
  };
};
const kanzlei = zugang('kanzlei', 'kk-vertrag', 'KANZLEI+SYSTEM');
const portal = zugang('portal', 'kk-vertrag-portal', 'MANDANT');
const url = (rolle, passwort) => `postgresql://${rolle}:${passwort}@${host}:5432/tcms`;
const dateien = {
  db: { POSTGRES_USER: 'tcms', POSTGRES_DB: 'tcms', POSTGRES_PASSWORD: su },
  migrate: {
    TCMS_DB_SUPERUSER_URL: url('tcms', su),
    TCMS_DB_OWNER_URL: url('tcms_owner', owner),
    TCMS_DB_OWNER_PASSWORD: owner,
    TCMS_DB_APP_PASSWORD: app,
  },
  // Stichtag der Demodaten, auf den sich der Vertragstest bezieht.
  seed: { DATABASE_OWNER_URL: url('tcms_owner', owner), TCMS_DEMO_TODAY: '2026-10-16' },
  api: {
    DATABASE_URL: url('tcms_app', app),
    TCMS_SERVICE_TOKENS: `${kanzlei.tokenEintrag},${portal.tokenEintrag}`,
    TCMS_ACTOR_PUBLIC_KEYS: `${kanzlei.schluesselEintrag},${portal.schluesselEintrag}`,
    TCMS_CODE_SCHLUESSEL: zufall(),
  },
  konsole: {
    TCMS_CONTRACT_TESTS: '1',
    TCMS_URL: `http://127.0.0.1:${port}`,
    TCMS_SERVICE_TOKEN: kanzlei.token,
    TCMS_ACTOR_KEY_ID: kanzlei.kid,
    TCMS_ACTOR_PRIVATE_KEY: kanzlei.privat,
    TCMS_VERTRAG_PORTAL_TOKEN: portal.token,
    TCMS_VERTRAG_PORTAL_KID: portal.kid,
    TCMS_VERTRAG_PORTAL_SCHLUESSEL: portal.privat,
  },
};
for (const [name, werte] of Object.entries(dateien)) {
  const zeilen = Object.entries(werte).map(([k, v]) => `${k}=${v}\n`);
  writeFileSync(join(tmp, `${name}.env`), zeilen.join(''), { mode: 0o600 });
}
JS

docker network create "$P-netz" >/dev/null
docker run -d --name "$P-db" --network "$P-netz" --env-file "$TMP/db.env" "$PG_IMAGE" >/dev/null
db_bereit() { docker exec "$P-db" pg_isready -U tcms -d tcms -h 127.0.0.1 >/dev/null 2>&1; }
for _ in $(seq 1 60); do
  db_bereit && break
  sleep 1
done
db_bereit || fehler 'PostgreSQL nicht bereit'

docker run --name "$P-migrate" --network "$P-netz" "${HAERTUNG[@]}" --tmpfs /var/lib/postgresql \
  --env-file "$TMP/migrate.env" "$(image migrate)" || fehler 'migrate gescheitert'

# Kein Bind-Mount: Der Runner spricht mit dem Docker-Daemon des Hosts.
docker create --name "$P-seed" --network "$P-netz" --env-file "$TMP/seed.env" -w /repo/packages/db \
  "$(image bau)" node --import tsx seeds/seed.ts >/dev/null
docker cp "$TMP/tcms/packages/db/seeds" "$P-seed:/repo/packages/db/" >/dev/null
docker start -a "$P-seed" || fehler 'Seed gescheitert'

docker run -d --name "$P-api" --network "$P-netz" "${HAERTUNG[@]}" -p "127.0.0.1:$PORT:3200" \
  --env-file "$TMP/api.env" "$(image api)" >/dev/null
for _ in $(seq 1 90); do
  status="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$P-api")"
  [[ $status == 'running healthy' || $status == exited* ]] && break
  sleep 1
done
api_log() { docker logs "$P-api" 2>&1 | tail -40 >&2 || true; }
[[ $status == 'running healthy' ]] || { api_log; fehler "api nicht gesund ($status)"; }
melde "tcms-api gesund auf 127.0.0.1:$PORT"

cd "$WURZEL"
set -a
# shellcheck source=/dev/null
source "$TMP/konsole.env"
set +a
pnpm --filter @taxtronik/tcms-client test:contract || { api_log; fehler 'Vertragstest rot'; }
melde "Vertragstest gegen tcms@${COMMIT:0:12} bestanden"
