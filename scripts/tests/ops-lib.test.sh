#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Ein Test ohne eigene Attrappe erreicht kein echtes docker.
export PATH="$REPO_ROOT/scripts/tests/docker-ersatz:$PATH"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# shellcheck source=../ops-lib.sh
source "$REPO_ROOT/scripts/ops-lib.sh"

# Ob auf diesem Rechner gerade etwas an Port 3001 lauscht (auf dem Runner ein anderer Job), ist
# fuer die Ablauftests ohne Belang. Die echte Pruefung testet
# test_portal_port_check_sees_a_real_listener ueber echte_portal_port_belegt.
eval "echte_$(declare -f portal_port_belegt)"
portal_port_belegt() { return 1; }
# Das Aufraeumen nach einem Abbruch laeuft in einer frischen bash: Die Attrappen
# der Tests stehen nur im Speicher.
notfall_funktionen() { declare -f; }
NODE_BIN="$(command -v node 2>/dev/null || command -v node.exe)"

# Quelltext der Operator-CLI fuer Inhaltspruefungen: ops-lib.sh und die von ihr
# gesourcten Domaenendateien unter scripts/ops/.
OPS_SOURCES="$TMP_DIR/ops-sources.sh"
cat "$REPO_ROOT/scripts/ops-lib.sh" "$REPO_ROOT"/scripts/ops/*.sh >"$OPS_SOURCES"

node_host() {
  local args=() arg
  for arg in "$@"; do
    if [[ "$NODE_BIN" == *.exe && "$arg" == /* ]]; then args+=("$(wslpath -w "$arg")")
    else args+=("$arg"); fi
  done
  "$NODE_BIN" "${args[@]}"
}

# shellcheck source=werkzeug-ersatz.sh
source "$REPO_ROOT/scripts/tests/werkzeug-ersatz.sh"

TESTS_RUN=0
TESTS_SKIPPED=0

test_fail() {
  printf 'not ok: %s\n' "$*" >&2
  exit 1
}

assert_contains() {
  local file="$1" needle="$2"
  grep -Fq -- "$needle" "$file" || {
    printf '%s\n' "--- $file ---" >&2
    sed -n '1,220p' "$file" >&2
    test_fail "expected output to contain: $needle"
  }
}

assert_not_exists_or_empty() {
  local file="$1"
  [[ ! -e "$file" || ! -s "$file" ]] || {
    printf '%s\n' "--- $file ---" >&2
    cat "$file" >&2
    test_fail "expected file to be absent or empty: $file"
  }
}

assert_not_contains() {
  local file="$1" needle="$2"
  if [[ -f "$file" ]] && grep -Fq -- "$needle" "$file"; then
    printf '%s\n' "--- $file ---" >&2
    cat "$file" >&2
    test_fail "expected output not to contain: $needle"
  fi
}

assert_key_equals() {
  local file="$1" key="$2" expected="$3" actual
  actual="$(grep -E "^${key}=" "$file" | head -n1 | cut -d= -f2- || true)"
  [[ "$actual" == "$expected" ]] || {
    printf '%s\n' "--- $file ---" >&2
    cat "$file" >&2
    test_fail "expected ${key}=${expected}, got ${actual}"
  }
}

assert_file_equals() {
  local file="$1" expected="$2" actual
  actual="$(cat "$file" 2>/dev/null || true)"
  [[ "$actual" == "$expected" ]] || {
    printf '%s\n' "--- $file ---" >&2
    [[ -f "$file" ]] && cat "$file" >&2
    test_fail "expected file content '${expected}', got '${actual}'"
  }
}

assert_before() {
  local file="$1" first="$2" second="$3" first_line second_line
  first_line="$(grep -nF "$first" "$file" | head -n1 | cut -d: -f1 || true)"
  second_line="$(grep -nF "$second" "$file" | head -n1 | cut -d: -f1 || true)"
  [[ -n "$first_line" && -n "$second_line" && "$first_line" -lt "$second_line" ]] || {
    printf '%s\n' "--- $file ---" >&2
    cat "$file" >&2
    test_fail "expected '$first' before '$second'"
  }
}

file_mode() {
  local file="$1"
  if stat -c '%a' "$file" >/dev/null 2>&1; then stat -c '%a' "$file"
  else stat -f '%Lp' "$file"
  fi
}

pass() {
  TESTS_RUN=$((TESTS_RUN + 1))
  printf 'ok %s - %s\n' "$TESTS_RUN" "$1"
}

# Nur fuer Tests, deren Werkzeug lokal fehlen darf; in CI erzwingt der Aufrufer
# das Werkzeug (siehe s04_signature_tools_available).
skip_test() {
  TESTS_SKIPPED=$((TESTS_SKIPPED + 1))
  printf 'skip - %s (%s)\n' "$1" "$2"
}

# Jeder Test laeuft in einer eigenen Subshell mit aktivem errexit: test_fail,
# ein fehlschlagender Befehl oder eine ungesetzte Variable beenden nur diesen
# Test, und der Lauf setzt mit dem naechsten fort. Die Subshell meldet ihre
# Zaehler ueber eine Datei zurueck; ein Test ohne pass/skip gilt als
# fehlgeschlagen. Am Ende stehen alle Fehlschlaege mit Anzahl, Exit 1.
TESTS_FAILED=0
FAILED_TESTS=()

run_test() {
  local name="$1" status=0 counters="$TMP_DIR/.run-test-counters" run skipped
  rm -f -- "$counters"
  set +e
  (
    set -e
    "$name"
    printf '%s %s\n' "$TESTS_RUN" "$TESTS_SKIPPED" >"$counters"
  )
  status=$?
  set -e
  if (( status == 0 )) && [[ -s "$counters" ]]; then
    read -r run skipped <"$counters"
    if (( run + skipped > TESTS_RUN + TESTS_SKIPPED )); then
      TESTS_RUN="$run"
      TESTS_SKIPPED="$skipped"
      return 0
    fi
    printf 'not ok - %s (ohne pass/skip beendet)\n' "$name" >&2
  else
    printf 'not ok - %s (Exit %s)\n' "$name" "$status" >&2
  fi
  TESTS_FAILED=$((TESTS_FAILED + 1))
  FAILED_TESTS+=("$name")
}

# ---------------------------------------------------------------------------
# GwG-Invarianten: Ersatz nur fuer `docker compose exec postgres psql`.
# Der echte Aufrufpfad (run_gwg_invariant_check) bleibt aktiv; der Stub prueft
# den exakten psql-Aufruf, verlangt auf stdin byte-genau eine versionierte Datei
# aus packages/db/invariants/gwg und antwortet wie psql -At: eine Zeile je
# Verletzung, keine Zeile = erfuellt. Antworten je Datei kommen aus
# GWG_ANSWER_034/043/044 (leer = erfuellt, EMPTY_ROW = Zeile ohne Namen,
# ERROR = SQL-Fehler mit psql-Exit 3). GWG_CALLS protokolliert die Dateien.
# Gegen eine echte Datenbank laufen dieselben Dateien in
# packages/db/src/__tests__/db-invariants.test.ts.
# ---------------------------------------------------------------------------
GWG_INVARIANT_DIR="$REPO_ROOT/packages/db/invariants/gwg"
GWG_INVARIANT_PSQL=(--infra exec -T -e 'PGOPTIONS=-c default_transaction_read_only=on' postgres
  psql -X -U taxtronik -d taxtronik -v ON_ERROR_STOP=1 -At -f -)

is_gwg_invariant_psql() {
  local index=0 arg
  [[ "$#" -eq "${#GWG_INVARIANT_PSQL[@]}" ]] || return 1
  for arg in "$@"; do
    [[ "$arg" == "${GWG_INVARIANT_PSQL[$index]}" ]] || return 1
    index=$((index + 1))
  done
}

gwg_invariant_from_stdin() {
  local sql file
  sql="$(cat; printf .)"
  for file in "$GWG_INVARIANT_DIR"/*.sql; do
    if [[ "$sql" == "$(cat "$file"; printf .)" ]]; then
      printf '%s\n' "${file##*/}"
      return 0
    fi
  done
  printf 'stdin ist keine versionierte GwG-Invariantendatei\n' >&2
  return 1
}

fake_gwg_invariant_psql() {
  local file answer
  if ! is_gwg_invariant_psql "$@"; then
    printf 'unerwarteter compose-Aufruf: %s\n' "$*" >&2
    return 1
  fi
  file="$(gwg_invariant_from_stdin)" || return 1
  printf '%s\n' "$file" >>"${GWG_CALLS:-/dev/null}"
  case "$file" in
    034-*) answer="${GWG_ANSWER_034:-}" ;;
    043-*) answer="${GWG_ANSWER_043:-}" ;;
    044-*) answer="${GWG_ANSWER_044:-}" ;;
    *) answer="" ;;
  esac
  case "$answer" in
    "") ;;
    EMPTY_ROW) printf '\n' ;;
    ERROR)
      printf 'psql:<stdin>:7: ERROR:  relation "information_schema.columns" does not exist\n' >&2
      return 3
      ;;
    *) printf '%s\n' "$answer" ;;
  esac
}

# Produktion laeuft nur im Release-Kanal (S-04, Entscheidung C); Source-Tests
# setzen den Kanal ausdruecklich.
write_prod_env() {
  local file="$1"
  cat >"$file" <<'EOF'
NODE_ENV=production
TAXTRONIK_DEPLOY_CHANNEL=release
TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik
TAXTRONIK_VERSION=1.2.3
AUTH_SECRET=auth-secret-with-at-least-thirty-two-chars
PORTAL_AUTH_SECRET=portal-auth-secret-with-thirty-two-chars
SECRET_BOX_KEY=secret-box-key-with-at-least-thirty-two-chars
N8N_HMAC_SECRET=n8n-hmac-secret-with-at-least-thirty-two-chars
N8N_ENCRYPTION_KEY=aaaaaaaaaaaaaaaaaaaaaaaa
N8N_RUNNERS_AUTH_TOKEN=n8n-runners-auth-token-with-32-chars-x
POSTGRES_PASSWORD=postgres-password-24chars
TAXTRONIK_APP_PASSWORD=app-password-24chars-long
TAXTRONIK_PORTAL_PASSWORD=portal-password-24chars
TAXTRONIK_OWNER_PASSWORD=owner-password-24chars-x
TAXTRONIK_DRILL_PASSWORD=drill-password-24chars-x
S3_ACCESS_KEY=prod-access-key
S3_SECRET_KEY=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
S3_SECRET_KEY_WEB=web-storage-secret-with-32-chars-x
S3_SECRET_KEY_PORTAL=portal-storage-secret-with-32-chars
S3_SECRET_KEY_WORKER=worker-storage-secret-with-32-chars
S3_SECRET_KEY_INIT=init-storage-secret-with-32-chars-x
REDIS_PASSWORD=redis-betrieb-password-with-32-chars
REDIS_PASSWORD_WEB=redis-web-password-with-32-chars-xx
REDIS_PASSWORD_PORTAL=redis-portal-password-with-32-chars
REDIS_PASSWORD_WORKER=redis-worker-password-with-32-chars
REDIS_PASSWORD_PORTAL_WORKER=redis-portal-worker-password-32-chars
N8N_DB_PASSWORD=n8n-db-password-24chars
DATABASE_URL=postgresql://taxtronik:owner@localhost:5432/taxtronik?schema=public
DATABASE_APP_URL=postgresql://taxtronik_app:app@localhost:5432/taxtronik?schema=public
NEXTAUTH_URL=https://kanzlei.example.de
PORTAL_PUBLIC_URL=https://mandanten.example.de
N8N_HOST=n8n.example.de
N8N_WEBHOOK_URL=https://n8n.example.de/
N8N_PROXY_HOPS=1
NEXTAUTH_TRUST_HOST=true
TRUST_PROXY_REQUIRED=true
SMTP_HOST=smtp.example.de
SMTP_PORT=587
SMTP_FROM=TaxTronik <noreply@example.de>
EOF
}

run_doctor_with_env() {
  local env_file="$1" output="$2"
  (
    unset AUTH_SECRET SECRET_BOX_KEY N8N_HMAC_SECRET N8N_ENCRYPTION_KEY N8N_RUNNERS_AUTH_TOKEN POSTGRES_PASSWORD
    unset TAXTRONIK_APP_PASSWORD S3_ACCESS_KEY S3_SECRET_KEY N8N_DB_PASSWORD
    unset S3_SECRET_KEY_WEB S3_SECRET_KEY_PORTAL S3_SECRET_KEY_WORKER S3_SECRET_KEY_INIT PORTAL_AUTH_SECRET
    unset REDIS_PASSWORD REDIS_PASSWORD_WEB REDIS_PASSWORD_PORTAL REDIS_PASSWORD_WORKER REDIS_PASSWORD_PORTAL_WORKER APP_BIND_PORT PORTAL_BIND_PORT
    unset TAXTRONIK_OWNER_PASSWORD TAXTRONIK_DRILL_PASSWORD TAXTRONIK_PORTAL_PASSWORD
    unset DATABASE_URL DATABASE_APP_URL NODE_ENV TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX TAXTRONIK_VERSION NEXTAUTH_URL
    unset NEXTAUTH_TRUST_HOST TRUST_PROXY_REQUIRED TRUST_PROXY_HOPS SIGNAL_DEPLOYMENT SIGNAL_DEPLOY_CHANNEL SIGNAL_IMAGE
    unset SIGNAL_GIT_URL SIGNAL_GIT_REF SIGNAL_GIT_DIR SIGNAL_BUILD_MEMORY_LIMIT SIGNAL_BUILD_MEMORY_RESERVE SIGNAL_BUILD_CPUS SIGNAL_LLM_DIR
    unset DEPLOYMENT_METHOD TRAEFIK_ACME_EMAIL N8N_HOST N8N_WEBHOOK_URL N8N_PROXY_HOPS
    unset RISK_LAYER_URL RISK_LAYER_TOKEN RISK_LAYER_OPERATOR_TOKEN RISK_LAYER_FESTWISSEN_DIR RISK_LAYER_EMB_DEVICE RISK_LAYER_LLM_BACKEND RISK_LAYER_LLM_TIMEOUT SMTP_HOST SMTP_PORT
    unset SMTP_FROM PORTAL_PUBLIC_URL STAFF_COOKIE_DOMAIN PORTAL_COOKIE_DOMAIN
    unset POSTGRES_MAX_CONNECTIONS APP_DB_POOL_MAX APP_DB_OWNER_POOL_MAX PORTAL_DB_POOL_MAX WORKER_DB_POOL_MAX
    unset WORKER_DB_OWNER_POOL_MAX DATABASE_CONNECTION_LIMIT
    unset TAXTRONIK_SOURCE_ALLOWED_SIGNERS TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE
    # Hermetisch: ein auf dem Testrechner vorhandenes /etc/taxtronik zaehlt nicht.
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS_DEFAULT="${OPS_SIGNERS_DEFAULT:-$TMP_DIR/absent-default-allowed-signers}"
    ENVFILE="$env_file"
    # Eigene Sperre fuer --fix, unabhaengig von anderen Laeufen in diesem Checkout.
    STATE="$env_file.state"
    # Unit-Test darf nicht vom zufällig vorhandenen lokalen Docker-Volume
    # beziehungsweise dessen echtem n8n-Key abhängen.
    _doctor_n8n_volume_key() { :; }
    # Ebenso nicht von lokal laufenden TaxTronik-Containern (S-01-Live-Abgleich).
    [[ "${DOCTOR_TEST_LIVE_DB:-0}" == "1" ]] || _doctor_db_roles_live() { :; }
    [[ "${DOCTOR_TEST_VERWEISE:-0}" == "1" ]] || _doctor_verweise() { :; }
    [[ "${DOCTOR_TEST_ABLAGE:-0}" == "1" ]] || _doctor_interne_ablage() { :; }
    # Keine Namensauflösung; die Adressen je Host gibt DOCTOR_TEST_ADRESSEN vor.
    mkdir -p "$TMP_DIR/getent"
    printf '#!/usr/bin/env bash\nsed -n "s/^$2 //p" <<<"$DOCTOR_TEST_ADRESSEN"\n' >"$TMP_DIR/getent/getent"
    chmod +x "$TMP_DIR/getent/getent"
    export PATH="$TMP_DIR/getent:$PATH" DOCTOR_TEST_ADRESSEN="${DOCTOR_TEST_ADRESSEN:-}"
    _doctor_datennetz() { :; }
    _doctor_lesedienst() { :; }
    _doctor_webdienste() { :; }
    [[ "${DOCTOR_TEST_N8N:-0}" == "1" ]] || _doctor_n8n_eigentuemer() { :; }
    # Und nicht von lokal vorhandenen Images (B-05-Schemazeilen, eigene Tests).
    [[ "${DOCTOR_TEST_SCHEMA:-0}" == "1" ]] || \
      _doctor_app_env_schema() { _dr_row "INFO" "SCHEMA" "im Test nicht geprueft"; }
    doctor "${@:3}"
  ) >"$output" 2>&1
}

test_doctor_accepts_prod_smtp() {
  local env_file="$TMP_DIR/prod.env" out="$TMP_DIR/doctor-ok.out"
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected a valid prod SMTP config"
  }
  assert_contains "$out" "OK       SMTP_HOST"
  assert_contains "$out" "Bereit zum Deploy"
  pass "doctor accepts real production SMTP"
}

test_doctor_names_each_secret_once() {
  local env_file="$TMP_DIR/einmal.env" out="$TMP_DIR/doctor-einmal.out" doppelt
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "doctor rejected a valid configuration"; }
  assert_contains "$out" "AUTH_SECRET"
  doppelt="$(awk '$2 ~ /(SECRET|PASSWORD|KEY|TOKEN)/ { print $2 }' "$out" | sort | uniq -d)"
  [[ -z "$doppelt" ]] || test_fail "doctor repeats: $doppelt"
  pass "doctor names each secret once"
}

# Bis n8n einen Eigentuemer hat, kann ihn jeder anlegen, der die Seite erreicht. Die Antworten
# stammen von n8n 3.7.4 (GET /rest/settings), gekuerzt.
test_doctor_warns_about_n8n_without_owner() {
  local env_file="$TMP_DIR/n8n-owner.env" out="$TMP_DIR/doctor-n8n-owner.out" aufrufe="$TMP_DIR/n8n-owner.curl"
  local warnungen
  local offen='{"data":{"settingsMode":"public","userManagement":{"authenticationMethod":"email","showSetupOnFirstLoad":true,"smtpSetup":false}}}'
  write_prod_env "$env_file"
  anzahl_warnungen() { sed -n 's/^  -> \([0-9]*\) Warnung(en).*/\1/p' "$out"; }
  n8n_doctor() { # $1 laeuft?, $2 Antwort (leer: keine), $3 weitere Umgebung
    : >"$aufrufe"
    (
      docker() { [[ "$*" == *taxtronik-n8n ]] && printf '%s\n' "$laeuft"; }
      curl() { printf '%s\n' "$*" >>"$aufrufe"; [[ -n "$n8n_sagt" ]] || return 7; printf '%s' "$n8n_sagt"; }
      laeuft="$1" n8n_sagt="$2"
      export N8N_BIND="${3:-}"
      DOCTOR_TEST_N8N=1 run_doctor_with_env "$env_file" "$out"
    ) || { cat "$out" >&2; test_fail "doctor failed on the n8n owner check"; }
  }
  n8n_doctor true "$offen"
  assert_contains "$out" "WARN     N8N_EIGENTUEMER"
  assert_contains "$out" "http://localhost:5678/setup"
  assert_contains "$out" "ssh -L 5678:127.0.0.1:5678 <server>"
  warnungen="$(anzahl_warnungen)"
  assert_contains "$aufrufe" "http://127.0.0.1:5678/rest/settings"

  n8n_doctor true "${offen/FirstLoad\":true/FirstLoad\":false}"
  assert_contains "$out" "OK       N8N_EIGENTUEMER"
  [[ "$(anzahl_warnungen)" == "$((warnungen - 1))" ]] || test_fail "the owner check still counts as a warning"

  # Keine oder eine fremde Antwort: weder Warnung noch Entwarnung.
  n8n_doctor true ""
  assert_contains "$out" "INFO     N8N_EIGENTUEMER"
  [[ "$(anzahl_warnungen)" == "$((warnungen - 1))" ]] || test_fail "the owner check still counts as a warning"
  n8n_doctor true "n8n is starting up. Please wait"
  assert_contains "$out" "INFO     N8N_EIGENTUEMER"

  n8n_doctor true "$offen" 192.0.2.10
  assert_contains "$aufrufe" "http://192.0.2.10:5678/rest/settings"
  assert_contains "$out" "ssh -L 5678:192.0.2.10:5678 <server>"
  n8n_doctor true "$offen" 0.0.0.0
  assert_contains "$aufrufe" "http://127.0.0.1:5678/rest/settings"

  n8n_doctor false "$offen"
  assert_not_contains "$out" "N8N_EIGENTUEMER"
  [[ ! -s "$aufrufe" ]] || test_fail "doctor asked n8n although it is not running"
  pass "doctor warns while n8n has no owner"
}

test_doctor_checks_db_pool_sum_against_max_connections() {
  local env_file="$TMP_DIR/db-pools.env" out="$TMP_DIR/doctor-db-pools.out"
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected the default pool sizes"
  }
  assert_contains "$out" "OK       DB_POOLS               57 von max_connections 100"

  printf 'APP_DB_POOL_MAX=80\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted pools above max_connections"
  fi
  assert_contains "$out" "FEHLT    DB_POOLS               117 > max_connections 100"

  write_prod_env "$env_file"
  printf 'POSTGRES_MAX_CONNECTIONS=60\nDATABASE_CONNECTION_LIMIT=20\nAPP_DB_OWNER_POOL_MAX=5\n' >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor blocked a pool sum below max_connections"
  }
  assert_contains "$out" "WARN     DB_POOLS               57 von max_connections 60 (>80 %"
  assert_contains "$out" "WARN     DATABASE_CONNECTION_LIMIT veraltet"
  assert_contains "$out" "WARN     APP_DB_OWNER_POOL_MAX  wirkungslos, entfernen"

  write_prod_env "$env_file"
  printf 'WORKER_DB_OWNER_POOL_MAX=zehn\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted a non-numeric pool size"
  fi
  assert_contains "$out" "FEHLT    WORKER_DB_OWNER_POOL_MAX positive ganze Zahl erwartet"
  pass "doctor checks the DB pool sum against max_connections"
}

test_doctor_rejects_mailhog() {
  local env_file="$TMP_DIR/mailhog.env" out="$TMP_DIR/doctor-mailhog.out"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" SMTP_HOST mailhog
  set_env_file_value "$env_file" SMTP_PORT 1025
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted Mailhog in production"
  fi
  assert_contains "$out" "Dev-Mailhog-Default (mailhog:1025)"
  pass "doctor rejects Mailhog in production"
}

test_doctor_rejects_loopback_mailhog_port() {
  local env_file="$TMP_DIR/loopback.env" out="$TMP_DIR/doctor-loopback.out"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" SMTP_HOST 127.0.0.1
  set_env_file_value "$env_file" SMTP_PORT 1025
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted loopback Mailhog port in production"
  fi
  assert_contains "$out" "Dev-Mailhog-Default (127.0.0.1:1025)"
  pass "doctor rejects loopback:1025 in production"
}

test_doctor_accepts_complete_traefik_contract() {
  local env_file="$TMP_DIR/traefik-doctor.env" out="$TMP_DIR/traefik-doctor.out"
  write_prod_env "$env_file"
  {
    printf 'DEPLOYMENT_METHOD=traefik\n'
    printf 'PORTAL_PUBLIC_URL=https://portal.example.de\n'
    printf 'STAFF_COOKIE_DOMAIN=kanzlei.example.de\n'
    printf 'PORTAL_COOKIE_DOMAIN=portal.example.de\n'
    printf 'TRAEFIK_ACME_EMAIL=admin@example.de\n'
    printf 'N8N_HOST=n8n.example.de\n'
    printf 'N8N_WEBHOOK_URL=https://n8n.example.de/\n'
    printf 'N8N_PROXY_HOPS=1\n'
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected a complete Traefik contract"
  }
  assert_contains "$out" "traefik (verwaltetes HTTPS)"
  assert_contains "$out" "OK       TRAEFIK_ACME_EMAIL"
  pass "doctor accepts complete managed Traefik contract"
}

# Traefik veroeffentlicht nur IPv4; ein AAAA-Record fuehrt Besucher ins Leere.
test_doctor_warns_about_aaaa_records_with_traefik() {
  local env_file="$TMP_DIR/traefik-doctor.env" out="$TMP_DIR/traefik-aaaa.out"
  local ipv4=$'kanzlei.example.de ::ffff:192.0.2.1 STREAM\nportal.example.de ::ffff:192.0.2.1 STREAM'
  DOCTOR_TEST_ADRESSEN="$ipv4" run_doctor_with_env "$env_file" "$out" ||
    test_fail "doctor rejected hosts that only have an A record"
  assert_not_contains "$out" "AAAA-Record"
  DOCTOR_TEST_ADRESSEN="$ipv4"$'\nportal.example.de 2001:db8::1 STREAM' \
    run_doctor_with_env "$env_file" "$out" || test_fail "doctor failed instead of warning about AAAA"
  assert_contains "$out" "WARN     PORTAL_PUBLIC_URL"
  assert_contains "$out" "portal.example.de hat einen AAAA-Record"
  assert_not_contains "$out" "kanzlei.example.de hat einen AAAA-Record"
  # Ein eigener Reverse-Proxy kann IPv6.
  write_prod_env "$env_file.eigen"
  DOCTOR_TEST_ADRESSEN='kanzlei.example.de 2001:db8::1 STREAM' \
    run_doctor_with_env "$env_file.eigen" "$out" || test_fail "doctor rejected an own proxy with IPv6"
  assert_not_contains "$out" "AAAA-Record"
  pass "doctor warns about AAAA records only for the managed Traefik"
}

test_doctor_rejects_unsafe_traefik_proxy_trust() {
  local env_file="$TMP_DIR/traefik-trust.env" out="$TMP_DIR/traefik-trust.out"
  write_prod_env "$env_file"
  {
    printf 'DEPLOYMENT_METHOD=traefik\n'
    printf 'PORTAL_PUBLIC_URL=https://portal.example.de\n'
    printf 'STAFF_COOKIE_DOMAIN=kanzlei.example.de\n'
    printf 'PORTAL_COOKIE_DOMAIN=portal.example.de\n'
    printf 'TRAEFIK_ACME_EMAIL=admin@example.de\n'
    printf 'N8N_HOST=n8n.example.de\n'
    printf 'N8N_WEBHOOK_URL=https://n8n.example.de/\n'
    printf 'N8N_PROXY_HOPS=1\n'
  } >>"$env_file"
  set_env_file_value "$env_file" TRUST_PROXY_REQUIRED false
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted Traefik without required proxy trust contract"
  fi
  assert_contains "$out" "Traefik-Pfad braucht exakt true"
  pass "doctor rejects Traefik without explicit proxy trust"
}

# S-03: Ohne Proxy-Vertrauen fehlt die Client-IP; das ist zulässig, aber
# Login-Limits greifen dann nur pro Konto/E-Mail.
test_doctor_warns_without_proxy_trust() {
  local env_file="$TMP_DIR/own-proxy-trust.env" out="$TMP_DIR/own-proxy-trust.out"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" TRUST_PROXY_REQUIRED false
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor hard-failed TRUST_PROXY_REQUIRED=false for an own reverse proxy"
  }
  assert_contains "$out" "WARN     TRUST_PROXY_REQUIRED"
  assert_contains "$out" "Login-Limits nur pro Konto/E-Mail"
  assert_not_contains "$out" "TRUST_PROXY_HOPS"
  pass "doctor warns without failing when proxy trust is disabled"
}

# B-05 (d): Regeln, die nur das App-Schema wiederholten, prueft doctor nicht
# mehr selbst (NEXTAUTH_TRUST_HOST exakt true, TRUST_PROXY_HOPS 1-9,
# Cookie-Domain-Regeln, Risk-Layer-Paar/-Laenge/-Verschiedenheit). Sie stehen
# als SCHEMA_*-Zeilen aus dem Ziel-Image in doctor und stoppen deploy/update
# vor Backup und Migration (Tests unten und in apps/worker env-check).
test_doctor_leaves_schema_only_rules_to_the_target_image() {
  local env_file="$TMP_DIR/schema-only.env" out="$TMP_DIR/schema-only.out"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" NEXTAUTH_TRUST_HOST false
  {
    printf 'TRUST_PROXY_HOPS=0\n'
    printf 'STAFF_COOKIE_DOMAIN=kanzlei.example.de\n'
    printf 'PORTAL_COOKIE_DOMAIN=kanzlei.example.de\n'
    printf 'RISK_LAYER_URL=http://risk-layer:8000\n'
    printf 'RISK_LAYER_OPERATOR_TOKEN=too-short\n'
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor still duplicated an app-schema rule"
  }
  assert_not_contains "$out" "NEXTAUTH_TRUST_HOST"
  assert_not_contains "$out" "TRUST_PROXY_HOPS"
  assert_not_contains "$out" "COOKIE_DOMAINS"
  assert_not_contains "$out" "RISK_LAYER_TOKEN"
  assert_not_contains "$out" "(< 32)"
  assert_contains "$out" "OK       SIGNAL                 verwaltet (http://risk-layer:8000)"
  assert_contains "$out" "INFO     SCHEMA"
  pass "doctor leaves rules that only repeat the app schema to the target-image check"
}

# B4: Die vier App-Secrets mit 32-Zeichen-Pflicht sind unter 32 Zeichen FEHLT
# (die App startet damit nicht); doctor --fix rotiert nichts. Host-Secrets
# bleiben bei SCHWACH.
test_doctor_requires_32_char_app_secrets_without_rotation() {
  local env_file="$TMP_DIR/short-secrets.env" out="$TMP_DIR/short-secrets.out" key
  write_prod_env "$env_file"
  set_env_file_value "$env_file" AUTH_SECRET short-auth-secret-value
  set_env_file_value "$env_file" SECRET_BOX_KEY short-box-key-value
  set_env_file_value "$env_file" S3_SECRET_KEY short-s3-secret-value
  set_env_file_value "$env_file" N8N_HMAC_SECRET short-hmac-secret-value
  set_env_file_value "$env_file" POSTGRES_PASSWORD short-postgres
  cp "$env_file" "$env_file.before"
  if run_doctor_with_env "$env_file" "$out" --fix; then
    test_fail "doctor accepted app secrets below 32 characters"
  fi
  for key in AUTH_SECRET SECRET_BOX_KEY S3_SECRET_KEY N8N_HMAC_SECRET; do
    assert_contains "$out" "FEHLT    $key"
    assert_key_equals "$env_file" "$key" "$(grep -E "^${key}=" "$env_file.before" | cut -d= -f2-)"
  done
  assert_contains "$out" "App startet so nicht; kontrolliert rotieren (docs/operations/secret-rotation.md), --fix rotiert nicht"
  assert_contains "$out" "SCHWACH  POSTGRES_PASSWORD      nur 14 Zeichen (< 24)"
  assert_key_equals "$env_file" POSTGRES_PASSWORD short-postgres

  # Fehlt SECRET_BOX_KEY, erzeugt --fix ihn nicht: Bestandswerte einer aelteren
  # Installation sind mit AUTH_SECRET verschluesselt.
  write_prod_env "$env_file"
  set_env_file_value "$env_file" SECRET_BOX_KEY ""
  if run_doctor_with_env "$env_file" "$out" --fix; then
    test_fail "doctor accepted a missing SECRET_BOX_KEY"
  fi
  assert_contains "$out" "FEHLT    SECRET_BOX_KEY         leer: App startet so nicht"
  assert_key_equals "$env_file" SECRET_BOX_KEY ""
  pass "doctor fails app secrets below 32 characters and never rotates them automatically"
}

# DOC-OBJECT-LOCK-001, BACKUP-DRILL-INTEGRITY-001: Eine bestehende Installation
# kennt nur S3_SECRET_KEY. doctor --fix (auch in deploy/update) ergaenzt die vier
# weiteren Schluessel, laesst den vorhandenen stehen und lehnt gleiche ab: Mit
# demselben Schluessel meldete sich der Webdienst als Betrieb oder Init an.
test_doctor_provides_separate_s3_secrets() {
  local env_file="$TMP_DIR/s3-secrets.env" out="$TMP_DIR/s3-secrets.out" key werte
  local weitere=(S3_SECRET_KEY_WEB S3_SECRET_KEY_PORTAL S3_SECRET_KEY_WORKER S3_SECRET_KEY_INIT)
  write_prod_env "$env_file"
  sed -i -E '/^S3_SECRET_KEY_(WEB|PORTAL|WORKER|INIT)=/d' "$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted missing S3 secrets of web, portal, worker and init"
  fi
  for key in "${weitere[@]}"; do assert_contains "$out" "FEHLT    $key"; done

  run_doctor_with_env "$env_file" "$out" --fix || { cat "$out" >&2; test_fail "doctor --fix did not provide the S3 secrets"; }
  assert_key_equals "$env_file" S3_SECRET_KEY bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
  werte="$(grep -E '^S3_SECRET_KEY(_WEB|_PORTAL|_WORKER|_INIT)?=' "$env_file" | cut -d= -f2-)"
  [[ "$(wc -l <<<"$werte")" == 5 && "$(sort -u <<<"$werte" | wc -l)" == 5 ]] || \
    test_fail "doctor --fix did not create five different S3 secrets"
  # Der Entrypoint von SeaweedFS nimmt nur diese Zeichen an.
  if grep -qvE '^[A-Za-z0-9._-]{32,}$' <<<"$werte"; then
    test_fail "doctor --fix created an S3 secret the SeaweedFS entrypoint rejects"
  fi
  cp "$env_file" "$env_file.before"
  run_doctor_with_env "$env_file" "$out" --fix || test_fail "second doctor --fix failed"
  for key in "${weitere[@]}"; do
    assert_key_equals "$env_file" "$key" "$(grep -E "^${key}=" "$env_file.before" | cut -d= -f2-)"
  done

  set_env_file_value "$env_file" S3_SECRET_KEY_WEB bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted the same S3 secret for web and host"
  fi
  assert_contains "$out" "jeder Zugang braucht einen eigenen Schluessel"
  pass "doctor provides separate S3 secrets for web, portal, worker and init and rejects shared ones"
}

# Eine Installation vor den Redis-Zugaengen kennt keines der fuenf Passwoerter.
test_doctor_provides_separate_redis_passwords() {
  local env_file="$TMP_DIR/redis-passwords.env" out="$TMP_DIR/redis-passwords.out" key werte
  write_prod_env "$env_file"
  for key in REDIS_PASSWORD REDIS_PASSWORD_WEB REDIS_PASSWORD_PORTAL REDIS_PASSWORD_WORKER REDIS_PASSWORD_PORTAL_WORKER; do
    set_env_file_value "$env_file" "$key" ""
  done
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted missing Redis passwords"; fi
  for key in REDIS_PASSWORD REDIS_PASSWORD_WEB REDIS_PASSWORD_PORTAL REDIS_PASSWORD_WORKER REDIS_PASSWORD_PORTAL_WORKER; do
    assert_contains "$out" "FEHLT    $key"
  done
  run_doctor_with_env "$env_file" "$out" --fix || { cat "$out" >&2; test_fail "doctor --fix did not provide the Redis passwords"; }
  werte="$(grep '^REDIS_PASSWORD' "$env_file" | cut -d= -f2-)"
  [[ "$(sort -u <<<"$werte" | grep -cE '^[A-Za-z0-9._-]{32,}$')" == 5 ]] || \
    test_fail "doctor --fix did not create five different URL-safe Redis passwords"

  set_env_file_value "$env_file" REDIS_PASSWORD_WEB "$(grep '^REDIS_PASSWORD=' "$env_file" | cut -d= -f2-)"
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted a shared Redis password"; fi
  assert_contains "$out" "REDIS_PASSWORD ist identisch mit REDIS_PASSWORD_WEB"
  # Ein @ verschoebe in REDIS_URL den Host.
  set_env_file_value "$env_file" REDIS_PASSWORD_WEB "abcdefghijklmnopqrstuvwxyz0123456789@fremd"
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted a Redis password that breaks the URL"; fi
  assert_contains "$out" "FEHLT    REDIS_PASSWORDS"
  pass "doctor provides separate Redis passwords and rejects shared or unsafe ones"
}

# B4: N8N_HMAC_SECRET nur bei Bedarf Pflicht (wie das App-Schema).
test_doctor_requires_n8n_hmac_secret_only_when_needed() {
  local env_file="$TMP_DIR/hmac-need.env" out="$TMP_DIR/hmac-need.out"
  write_prod_env "$env_file"
  sed -i -E '/^N8N_HMAC_SECRET=/d' "$env_file"
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "doctor required an unused N8N_HMAC_SECRET"; }
  assert_contains "$out" "OK       N8N_HMAC_SECRET        nicht benoetigt"

  printf 'N8N_LEGACY_CALLBACKS_ENABLED=true\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted legacy callbacks without N8N_HMAC_SECRET"
  fi
  assert_contains "$out" "FEHLT    N8N_HMAC_SECRET        leer -> './taxtronik doctor --fix'"

  set_env_file_value "$env_file" N8N_LEGACY_CALLBACKS_ENABLED false
  printf 'N8N_WEBHOOK_BASE_URL=https://n8n.example.de/webhook\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted a webhook base without N8N_HMAC_SECRET"
  fi
  assert_contains "$out" "FEHLT    N8N_HMAC_SECRET"

  (
    POSTGRES_PASSWORD=x TAXTRONIK_APP_PASSWORD=x AUTH_SECRET=x SECRET_BOX_KEY=x S3_ENDPOINT=x S3_ACCESS_KEY=x
    S3_SECRET_KEY=x N8N_ENCRYPTION_KEY=x N8N_DB_PASSWORD=x N8N_RUNNERS_AUTH_TOKEN=x
    unset N8N_HMAC_SECRET
    require_cmd() { :; }
    preflight_common
  ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "preflight still requires N8N_HMAC_SECRET"; }
  pass "doctor and preflight require N8N_HMAC_SECRET only for legacy callbacks or a webhook base"
}

# B4: HTTPS fuer NEXTAUTH_URL und PORTAL_PUBLIC_URL in Produktion.
test_doctor_requires_https_public_urls() {
  local env_file="$TMP_DIR/https-urls.env" out="$TMP_DIR/https-urls.out"
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "doctor rejected HTTPS URLs"; }
  assert_contains "$out" "OK       NEXTAUTH_URL           https://kanzlei.example.de"
  assert_contains "$out" "OK       PORTAL_PUBLIC_URL      https://mandanten.example.de"

  set_env_file_value "$env_file" NEXTAUTH_URL http://kanzlei.example.de
  set_env_file_value "$env_file" PORTAL_PUBLIC_URL http://mandanten.example.de
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted HTTP public URLs in production"
  fi
  assert_contains "$out" "FEHLT    NEXTAUTH_URL           =http://kanzlei.example.de: in Produktion ist HTTPS Pflicht"
  assert_contains "$out" "FEHLT    PORTAL_PUBLIC_URL      =http://mandanten.example.de: in Produktion ist HTTPS Pflicht"

  write_prod_env "$env_file"
  sed -i -E '/^NEXTAUTH_URL=/d' "$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted an empty NEXTAUTH_URL (Compose falls back to http://localhost:3000)"
  fi
  assert_contains "$out" "FEHLT    NEXTAUTH_URL           leer: Compose setzt http://localhost:3000"

  write_prod_env "$env_file"
  set_env_file_value "$env_file" NEXTAUTH_URL https://localhost:3000
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "HTTPS localhost was rejected"; }
  assert_contains "$out" "WARN     NEXTAUTH_URL           =https://localhost:3000 (oeffentliche URL setzen)"
  pass "doctor requires HTTPS for NEXTAUTH_URL and PORTAL_PUBLIC_URL in production"
}

# Zwei Webprozesse, zwei Domains (docs/adr/0027): doctor und die Startsperre des
# Compose-Wrappers lehnen denselben Host ab, auch mit anderem Port, anderer
# Schreibweise oder abschliessendem Punkt.
test_kanzlei_and_portal_need_different_hosts() {
  local env_file="$TMP_DIR/domains.env" out="$TMP_DIR/domains.out" calls="$TMP_DIR/domains.calls" url
  for url in "" https://kanzlei.example.de https://kanzlei.example.de:8443 https://KANZLEI.example.de./ kanzlei.example.de; do
    write_prod_env "$env_file"
    set_env_file_value "$env_file" PORTAL_PUBLIC_URL "$url"
    if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted PORTAL_PUBLIC_URL='$url'"; fi
    assert_contains "$out" "FEHLT    PORTAL_PUBLIC_URL"
    : >"$calls"
    if ( domains_compose up -d ) >"$out" 2>&1; then test_fail "compose started writers with PORTAL_PUBLIC_URL='$url'"; fi
    grep -Eq 'eigene Domain|keine vollstaendige URL' "$out" || { cat "$out" >&2; test_fail "missing reason for '$url'"; }
    assert_not_exists_or_empty "$calls"
    # Ansehen und Stoppen gehen weiter.
    ( domains_compose stop app portal ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose stop needs valid domains"; }
    assert_contains "$calls" "stop app portal"
  done
  write_prod_env "$env_file"
  : >"$calls"
  ( domains_compose up -d ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose rejected two different hosts"; }
  assert_contains "$calls" "up -d"
  # Ein Rollback-Ziel vor der Trennung bedient beide Adressen in einem Dienst.
  set_env_file_value "$env_file" PORTAL_PUBLIC_URL ""
  printf 'services:\n  app:\n    image: a\n' >"$TMP_DIR/domains-alt.yml"
  ( APP="$TMP_DIR/domains-alt.yml" domains_compose up -d ) >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "an older checkout needs a portal domain"; }
  pass "doctor and writer starts require different hosts for the office and the client portal"
}
domains_compose() {
  ENVFILE="$env_file"
  unset NEXTAUTH_URL PORTAL_PUBLIC_URL
  assert_writer_start_authorized() { :; }
  render_s3_config() { :; }
  ensure_compose_image_pinning() { :; }
  reconcile_n8n_encryption_key_from_volume() { :; }
  deployment_method() { printf 'standard'; }
  docker() { printf 'docker %s\n' "$*" >>"$calls"; }
  compose "$@"
}

# Ein gemeinsamer Sitzungsschluessel liesse den Portalprozess Kanzleisitzungen
# ausstellen. Eine bestehende Installation kennt PORTAL_AUTH_SECRET noch nicht.
test_doctor_provides_separate_portal_auth_secret() {
  local env_file="$TMP_DIR/portal-auth.env" out="$TMP_DIR/portal-auth.out" vorher
  write_prod_env "$env_file"
  sed -i '/^PORTAL_AUTH_SECRET=/d' "$env_file"
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted a missing PORTAL_AUTH_SECRET"; fi
  assert_contains "$out" "FEHLT    PORTAL_AUTH_SECRET"
  run_doctor_with_env "$env_file" "$out" --fix || { cat "$out" >&2; test_fail "doctor --fix did not provide PORTAL_AUTH_SECRET"; }
  assert_key_equals "$env_file" AUTH_SECRET auth-secret-with-at-least-thirty-two-chars
  vorher="$(grep '^PORTAL_AUTH_SECRET=' "$env_file")"
  [[ "$vorher" =~ ^PORTAL_AUTH_SECRET=[A-Za-z0-9_-]{32,}$ ]] || test_fail "doctor --fix created an unusable PORTAL_AUTH_SECRET"
  run_doctor_with_env "$env_file" "$out" --fix || test_fail "second doctor --fix failed"
  [[ "$(grep '^PORTAL_AUTH_SECRET=' "$env_file")" == "$vorher" ]] || test_fail "doctor --fix rotated PORTAL_AUTH_SECRET"

  set_env_file_value "$env_file" PORTAL_AUTH_SECRET auth-secret-with-at-least-thirty-two-chars
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted one session key for both web services"; fi
  assert_contains "$out" "AUTH_SECRET ist identisch mit PORTAL_AUTH_SECRET"
  set_env_file_value "$env_file" PORTAL_AUTH_SECRET secret-box-key-with-at-least-thirty-two-chars
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted the secret-box key as portal session key"; fi
  assert_contains "$out" "PORTAL_AUTH_SECRET ist identisch mit SECRET_BOX_KEY"
  pass "doctor provides a separate session key for the client portal and rejects shared ones"
}

test_doctor_requires_separate_ports_for_the_web_services() {
  local env_file="$TMP_DIR/ports.env" out="$TMP_DIR/ports.out"
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "doctor rejected the default ports"; }
  assert_contains "$out" "OK       PORTS                  Kanzlei 127.0.0.1:3000, Mandantenportal 127.0.0.1:3001"
  printf 'APP_BIND_PORT=3001\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then test_fail "doctor accepted one port for both web services"; fi
  assert_contains "$out" "FEHLT    PORTAL_BIND_PORT       =3001 wie APP_BIND_PORT"
  pass "doctor requires separate host ports for office and client portal"
}

# Eine gesetzte Cookie-Domain muss der Host der eigenen Adresse sein; leer bindet
# der Browser das Cookie ohnehin an ihn.
test_cookie_domains_match_their_own_host() {
  local env_file="$TMP_DIR/cookie-domains.env" out="$TMP_DIR/cookie-domains.out"
  local wert
  printf 'NEXTAUTH_URL=https://kanzlei.example.de\nSTAFF_COOKIE_DOMAIN=kanzlei.example.de\nPORTAL_COOKIE_DOMAIN=\nPORTAL_PUBLIC_URL=https://mandanten.example.de\n' \
    >"$env_file"
  ( ENVFILE="$env_file"; validate_cookie_domains_or_die ) >"$out" 2>&1 || {
    cat "$out" >&2
    test_fail "an empty cookie domain stopped the env preparation"
  }
  for wert in kanzlei.example.de example.de .example.de https://mandanten.example.de mandanten.example.de:443; do
    set_env_file_value "$env_file" PORTAL_COOKIE_DOMAIN "$wert"
    if ( ENVFILE="$env_file"; validate_cookie_domains_or_die ) >"$out" 2>&1; then
      test_fail "PORTAL_COOKIE_DOMAIN='$wert' was accepted"
    fi
    assert_contains "$out" "PORTAL_COOKIE_DOMAIN muss genau der Host aus PORTAL_PUBLIC_URL sein (mandanten.example.de)"
  done
  set_env_file_value "$env_file" PORTAL_COOKIE_DOMAIN mandanten.example.de
  ( ENVFILE="$env_file"; validate_cookie_domains_or_die ) >"$out" 2>&1 || test_fail "matching cookie domains were rejected"
  pass "a cookie domain must be the host of its own surface"
}

# Mit eigener Domain heisst das Cookie __Secure- statt __Host-: Traegt ein Update sie
# nach, sind alle abgemeldet und das Cookie ist schwaecher gebunden.
test_deploy_leaves_empty_cookie_domains_empty() {
  local env_file="$TMP_DIR/cookie-leer.env" vorher="$TMP_DIR/cookie-leer.vorher" out="$TMP_DIR/cookie-leer.out"
  printf 'NEXTAUTH_URL=https://kanzlei.example.de\nPORTAL_PUBLIC_URL=https://mandanten.example.de\nSTAFF_COOKIE_DOMAIN=\nPORTAL_COOKIE_DOMAIN=\n' \
    >"$env_file"
  cp "$env_file" "$vorher"
  # Nur mit Terminal fragt und ergaenzt die CLI.
  env -u NEXTAUTH_URL -u PORTAL_PUBLIC_URL -u STAFF_COOKIE_DOMAIN -u PORTAL_COOKIE_DOMAIN \
    script -qec "bash -c 'set -euo pipefail; source \"$REPO_ROOT/scripts/ops-lib.sh\"; ENVFILE=\"$env_file\"; [[ -t 0 ]]; configure_surface_domains_interactive; echo durchlaufen'" \
    /dev/null </dev/null >"$out" 2>&1 || { cat "$out" >&2; test_fail "domain preparation failed in a terminal"; }
  assert_contains "$out" "durchlaufen"
  cmp -s "$vorher" "$env_file" || { diff "$vorher" "$env_file" >&2; test_fail "empty cookie domains were filled in"; }
  pass "an update in a terminal keeps empty cookie domains and with them all staff sessions"
}

# B-05 (c): doctor zeigt die Befunde der Konfigurationspruefung, wenn das
# konfigurierte Worker-Image lokal vorliegt; sonst und im internen Gate von
# deploy/update eine INFO-Zeile.
test_doctor_shows_target_image_schema_rows() {
  local env_file="$TMP_DIR/schema-rows.env" out="$TMP_DIR/schema-rows.out" calls="$TMP_DIR/schema-rows.calls"
  write_prod_env "$env_file"
  schema_doctor() (
    docker() {
      printf 'docker %s\n' "$*" >>"$calls"
      [[ "$1 $2" == "image inspect" && "${SCHEMA_IMAGE:-present}" == present ]]
    }
    run_app_env_check() {
      printf 'run_app_env_check\n' >>"$calls"
      printf '%s' "${SCHEMA_OUTPUT:-}"
      return "${SCHEMA_STATUS:-0}"
    }
    DOCTOR_TEST_SCHEMA=1 run_doctor_with_env "$env_file" "$out"
  )

  : >"$calls"
  SCHEMA_STATUS=1 SCHEMA_OUTPUT="$(printf '%s\n' \
    '  FEHLT    SCHEMA_WEB             [config] NEXTAUTH_TRUST_HOST muss in Produktion explizit `true` sein.' \
    '  WARN     SCHEMA_WEB             [config] WARNUNG: STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN nicht gesetzt' \
    '  FEHLT    SCHEMA_PORTAL          [config] DATABASE_URL gehoert nicht in diesen Prozess' \
    '  OK       SCHEMA_WORKER          Schema und Pruefungen der App bestanden')" schema_doctor && \
    test_fail "doctor accepted a schema error of the target image"
  assert_contains "$calls" "docker image inspect registry.example/taxtronik/worker:1.2.3"
  assert_contains "$calls" "run_app_env_check"
  assert_contains "$out" "FEHLT    SCHEMA_WEB             [config] NEXTAUTH_TRUST_HOST muss in Produktion explizit"
  assert_contains "$out" "WARN     SCHEMA_WEB             [config] WARNUNG: STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN"
  assert_contains "$out" "FEHLT    SCHEMA_PORTAL          [config] DATABASE_URL gehoert nicht in diesen Prozess"
  assert_contains "$out" "OK       SCHEMA_WORKER          Schema und Pruefungen der App bestanden"
  assert_contains "$out" "2 Fehler"

  : >"$calls"
  SCHEMA_OUTPUT="$(printf '%s\n' \
    '  OK       SCHEMA_WEB             Schema und Pruefungen der App bestanden' \
    '  OK       SCHEMA_WORKER          Schema und Pruefungen der App bestanden')" schema_doctor || {
    cat "$out" >&2
    test_fail "doctor rejected a clean target-image schema check"
  }
  assert_contains "$out" "OK       SCHEMA_WEB"

  # Pruefung lief nicht (z. B. Compose-Interpolation): FEHLT statt still OK.
  : >"$calls"
  SCHEMA_STATUS=1 SCHEMA_OUTPUT='required variable NEXTAUTH_TRUST_HOST is missing a value' schema_doctor && \
    test_fail "doctor accepted a schema check that did not run"
  assert_contains "$out" "           required variable NEXTAUTH_TRUST_HOST is missing a value"
  assert_contains "$out" "FEHLT    SCHEMA                 Pruefung im Image registry.example/taxtronik/worker:1.2.3 nicht ausfuehrbar (Exit 1"

  : >"$calls"
  SCHEMA_IMAGE=absent schema_doctor || { cat "$out" >&2; test_fail "missing image blocked doctor"; }
  assert_contains "$out" "INFO     SCHEMA                 registry.example/taxtronik/worker:1.2.3 nicht lokal; deploy/update pruefen"
  assert_not_contains "$calls" "run_app_env_check"

  : >"$calls"
  _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1 schema_doctor || { cat "$out" >&2; test_fail "config-only doctor failed"; }
  assert_contains "$out" "INFO     SCHEMA                 deploy/update pruefen die App-Konfiguration im Ziel-Image"
  assert_not_exists_or_empty "$calls"
  pass "doctor shows the target image's schema rows when the configured worker image is local"
}

# B-05 (b): run_app_env_check startet die Konfigurationspruefung ueber den
# Compose-Wrapper im konfigurierten Worker-Image, das Web-Profil mit der ENV des
# app-Dienstes (Override), ohne Abhaengigkeiten.
test_app_env_check_runs_in_the_target_worker_image() {
  local calls="$TMP_DIR/env-check-compose.calls" out="$TMP_DIR/env-check-compose.out"
  local worker_image override_image
  : >"$calls"
  (
    deployment_method() { printf 'standard'; }
    render_s3_config() { :; }
    ensure_compose_image_pinning() { :; }
    docker() { printf '%s\n' "$*" >>"$calls"; return "${ENV_CHECK_EXIT:-0}"; }
    run_app_env_check
  ) >"$out" 2>&1 || test_fail "env check failed with passing containers"
  assert_contains "$calls" "compose -f $BASE -f $APP -f $ENV_CHECK_COMPOSE --env-file $ENVFILE run --rm --no-deps -T app node dist/env-check.js --profile web"
  assert_contains "$calls" "run --rm --no-deps -T portal node dist/env-check.js --profile portal"
  assert_contains "$calls" "run --rm --no-deps -T worker node dist/env-check.js --profile worker"

  local profil
  for profil in web portal worker; do if (
    deployment_method() { printf 'standard'; }
    render_s3_config() { :; }
    ensure_compose_image_pinning() { :; }
    docker() { [[ "$*" == *"--profile $profil"* ]] && return 1; return 0; }
    run_app_env_check
  ) >"$out" 2>&1; then
    test_fail "a failing $profil profile check was ignored"
  fi; done

  # Verwaltetes Traefik: Die Pruefung laedt weder das Traefik-File noch
  # schreibt sie dessen dynamische Route neu (doctor aendert kein Routing).
  : >"$calls"
  (
    deployment_method() { printf 'traefik'; }
    render_s3_config() { :; }
    ensure_compose_image_pinning() { :; }
    render_traefik_dynamic_config() { test_fail "env check re-rendered the live Traefik routes"; }
    docker() { printf '%s\n' "$*" >>"$calls"; }
    run_app_env_check
  ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "env check failed on the Traefik path"; }
  assert_not_contains "$calls" "$TRAEFIK"
  assert_contains "$calls" "-f $ENV_CHECK_COMPOSE"

  # Das Override muss genau das Worker-Image des Ziel-Releases verwenden.
  worker_image="$(sed -n '/^  worker:/,/^  [a-z]/s/^    image: //p' "$APP" | tr -d '\r' | head -n1)"
  override_image="$(sed -n 's/^    image: //p' "$ENV_CHECK_COMPOSE" | tr -d '\r' | sort -u)"
  [[ -n "$worker_image" && "$override_image" == "$worker_image" ]] || \
    test_fail "env-check override image '$override_image' differs from the worker image '$worker_image'"
  pass "the app env check runs all three profiles in the configured worker image without dependencies"
}

# B-05 (b): Reihenfolge im Deploy (gefaelschtes compose): nach provide_images,
# vor Pflichtbackup und Migration; ein Schemafehler stoppt davor.
test_deploy_checks_app_env_schema_before_backup_and_migration() {
  local steps="$TMP_DIR/env-check-deploy.steps" out="$TMP_DIR/env-check-deploy.out"
  run_core_deploy() (
    NODE_ENV=production TAXTRONIK_DEPLOY_CHANNEL=release
    load_env() { :; }
    preflight_common() { :; }
    assert_production_env() { :; }
    require_release_version() { :; }
    assert_no_database_restore_pending() { :; }
    prepare_release_contract() { :; }
    start_infra() { printf 'start-infra\n' >>"$steps"; }
    wait_postgres_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    provide_images() { printf 'provide-images\n' >>"$steps"; }
    compose() {
      printf 'compose %s\n' "$*" >>"$steps"
      [[ "$*" == *"--profile ${ENV_CHECK_FAIL:-none}"* ]] && return 1
      return 0
    }
    provide_traefik_for_deploy() { printf 'provide-traefik\n' >>"$steps"; }
    provide_signal_for_deploy() { printf 'provide-signal\n' >>"$steps"; }
    backup_before_migrations() { printf 'backup\n' >>"$steps"; }
    run_migrations() { printf 'migrate\n' >>"$steps"; }
    ensure_provisioned_interactive() { :; }
    ensure_managed_n8n_connection() { :; }
    start_signal_for_deploy() { :; }
    start_apps_for_activation() { printf 'start-apps\n' >>"$steps"; }
    smoke_health() { :; }
    smoke_public_frontend() { :; }
    smoke_client_ip() { :; }
    deploy_readiness() { :; }
    finalize_release_contract() { printf 'finalize\n' >>"$steps"; }
    _deploy_core
  )
  : >"$steps"
  run_core_deploy >"$out" 2>&1 || { cat "$out" >&2; test_fail "deploy failed with a valid schema check"; }
  assert_before "$steps" "provide-images" "compose run --rm --no-deps -T app node dist/env-check.js --profile web"
  assert_before "$steps" "compose run --rm --no-deps -T worker node dist/env-check.js --profile worker" "provide-signal"
  assert_before "$steps" "node dist/env-check.js --profile worker" "backup"
  assert_before "$steps" "backup" "migrate"

  : >"$steps"
  if ENV_CHECK_FAIL=worker run_core_deploy >"$out" 2>&1; then
    test_fail "deploy continued after a schema error of the target image"
  fi
  assert_contains "$out" "Konfiguration verletzt das Schema des Ziel-Images"
  assert_contains "$out" "vor Backup und Migration abgebrochen"
  assert_not_contains "$steps" "backup"
  assert_not_contains "$steps" "migrate"
  assert_not_contains "$steps" "start-apps"
  pass "deploy checks the app env schema in the target image after provide_images and before backup and migration"
}

# B-05-Nacharbeit: Ein Lesefehler der .env sieht nie wie "nicht gesetzt" aus.
# Frueher lieferte get_env dann still einen leeren Wert; ensure_secret erzeugte
# daraufhin ein neues Secret, und set_env haengte ein Duplikat an.
test_env_read_errors_never_look_like_missing_values() {
  local env_file="$TMP_DIR/env-read-error.env" out="$TMP_DIR/env-read-error.out" rc value
  printf 'AUTH_SECRET=existing-secret-value-with-32-chars-x\nN8N_DB_PASSWORD=\n' >"$env_file"
  cp "$env_file" "$env_file.before"
  # root liest auch eine Datei mit Modus 000; dort scheitert das Lesen eines Verzeichnisses.
  if [[ "$(id -u)" == 0 ]]; then rm "$env_file"; mkdir "$env_file"; else chmod 000 "$env_file"; fi
  # Beide Faelle gelten auch, wenn die Pruefung auf eine regulaere Datei schon vorbei ist.
  failing_reads() { ENVFILE="$env_file"; }

  if [[ "$(id -u)" != 0 ]]; then
    rc=0
    value="$(failing_reads; get_env AUTH_SECRET 2>"$out")" || rc=$?
    [[ "$rc" == "2" && -z "$value" ]] || test_fail "get_env masked a read error (rc=$rc, value='$value')"
    assert_contains "$out" "konnte nicht gelesen werden; Wert von AUTH_SECRET unbekannt"
  fi
  if ( failing_reads; ensure_secret N8N_DB_PASSWORD 24 ) >"$out" 2>&1; then
    test_fail "ensure_secret generated a secret although .env was unreadable"
  fi
  assert_contains "$out" "N8N_DB_PASSWORD: $env_file nicht lesbar oder nicht schreibbar; es wird kein neues Secret erzeugt."
  if ( failing_reads; set_env AUTH_SECRET replaced-value ) >"$out" 2>&1; then
    test_fail "set_env wrote although .env was unreadable"
  fi
  assert_contains "$out" "$env_file konnte nicht geschrieben werden; AUTH_SECRET bleibt unveraendert."
  if [[ -d "$env_file" ]]; then rmdir "$env_file"; cp "$env_file.before" "$env_file"; else chmod 0600 "$env_file"; fi
  cmp -s "$env_file" "$env_file.before" || test_fail "a read error changed .env"

  # Normalfall unveraendert: Wert, fehlender Schluessel (leer, rc 0), Anfuegen.
  [[ "$(ENVFILE="$env_file" get_env AUTH_SECRET)" == "existing-secret-value-with-32-chars-x" ]] || \
    test_fail "get_env no longer reads values"
  value="$(ENVFILE="$env_file" get_env MISSING_KEY)" || test_fail "a missing key failed get_env"
  [[ -z "$value" ]] || test_fail "a missing key returned a value"
  ( ENVFILE="$env_file"; ensure_secret N8N_DB_PASSWORD 24 ) >/dev/null || test_fail "ensure_secret failed on a readable .env"
  [[ "$(grep -c '^N8N_DB_PASSWORD=' "$env_file")" == "1" ]] || test_fail "ensure_secret duplicated a key"
  pass "a .env read error is reported and never regenerates or duplicates a secret"
}

# B-05-Nacharbeit: Ohne gueltigen HEAD bleibt TAXTRONIK_VERSION in .env
# unveraendert. Frueher schrieben doctor --fix und prepare_env_interactive den
# leeren Wert eines gescheiterten source_version_for_checkout.
test_source_version_is_never_written_empty() {
  local env_file="$TMP_DIR/source-version-empty.env" out="$TMP_DIR/source-version-empty.out"
  local no_git="$TMP_DIR/source-version-no-git"
  mkdir -p "$no_git"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" NODE_ENV development
  set_env_file_value "$env_file" TAXTRONIK_DEPLOY_CHANNEL source
  set_env_file_value "$env_file" TAXTRONIK_IMAGE_PREFIX taxtronik
  set_env_file_value "$env_file" TAXTRONIK_VERSION source-deadbeef1234

  if ( ROOT="$no_git"; export GIT_CEILING_DIRECTORIES="$TMP_DIR"; run_doctor_with_env "$env_file" "$out" --fix ); then
    test_fail "doctor --fix succeeded without a valid HEAD"
  fi
  assert_contains "$out" "Source-Kennung nicht bestimmbar; TAXTRONIK_VERSION in $env_file bleibt unveraendert."
  assert_key_equals "$env_file" TAXTRONIK_VERSION source-deadbeef1234

  if (
    ROOT="$no_git"
    ENVFILE="$env_file"
    export GIT_CEILING_DIRECTORIES="$TMP_DIR"
    unset TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX
    doctor() { test_fail "env preparation continued after a failed source version"; }
    prepare_env_interactive
  ) </dev/null >"$out" 2>&1; then
    test_fail "env preparation succeeded without a valid HEAD"
  fi
  assert_contains "$out" "Source-Kennung nicht bestimmbar"
  assert_key_equals "$env_file" TAXTRONIK_VERSION source-deadbeef1234
  pass "a failed source version never overwrites TAXTRONIK_VERSION with an empty value"
}

test_doctor_rejects_n8n_on_an_application_domain() {
  local env_file="$TMP_DIR/n8n-domain.env" out="$TMP_DIR/n8n-domain.out"
  write_prod_env "$env_file"
  set_env_file_value "$env_file" N8N_HOST kanzlei.example.de
  set_env_file_value "$env_file" N8N_WEBHOOK_URL https://kanzlei.example.de/
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted n8n on the Kanzlei application domain"
  fi
  assert_contains "$out" "eigene HTTPS-Domain"
  pass "doctor requires a dedicated public n8n domain"
}

# S-01: Owner-Verbindung von app/worker, Restore-Drill-Rolle und Portalrolle.
test_doctor_fix_provisions_db_role_secrets() {
  local env_file="$TMP_DIR/db-role-secrets.env" out="$TMP_DIR/db-role-secrets.out"
  local owner drill portal
  write_prod_env "$env_file"
  sed -i -E '/^TAXTRONIK_(OWNER|DRILL|PORTAL)_PASSWORD=/d' "$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted missing DB role secrets"
  fi
  assert_contains "$out" "FEHLT    TAXTRONIK_OWNER_PASSWORD leer -> './taxtronik doctor --fix'"
  assert_contains "$out" "FEHLT    TAXTRONIK_DRILL_PASSWORD leer -> './taxtronik doctor --fix'"
  assert_contains "$out" "FEHLT    TAXTRONIK_PORTAL_PASSWORD leer -> './taxtronik doctor --fix'"

  run_doctor_with_env "$env_file" "$out" --fix || {
    cat "$out" >&2
    test_fail "doctor --fix did not provision the DB role secrets"
  }
  owner="$(grep -E '^TAXTRONIK_OWNER_PASSWORD=' "$env_file" | cut -d= -f2-)"
  drill="$(grep -E '^TAXTRONIK_DRILL_PASSWORD=' "$env_file" | cut -d= -f2-)"
  portal="$(grep -E '^TAXTRONIK_PORTAL_PASSWORD=' "$env_file" | cut -d= -f2-)"
  [[ "$owner" =~ ^[A-Za-z0-9_-]{32}$ && "$drill" =~ ^[A-Za-z0-9_-]{32}$ && "$portal" =~ ^[A-Za-z0-9_-]{32}$ && \
     "$owner" != "$drill" && "$owner" != "$portal" && "$drill" != "$portal" ]] || \
    test_fail "doctor --fix did not generate distinct base64url DB role secrets"
  assert_contains "$out" "OK       DB_ROLE_SECRETS        Superuser, App, Portal, Owner und Drill getrennt"

  # Bestehende Werte bleiben unverändert (dieselbe Rolle hat sie bereits).
  run_doctor_with_env "$env_file" "$out" --fix || test_fail "repeated doctor --fix failed"
  assert_key_equals "$env_file" TAXTRONIK_OWNER_PASSWORD "$owner"
  assert_key_equals "$env_file" TAXTRONIK_DRILL_PASSWORD "$drill"
  assert_key_equals "$env_file" TAXTRONIK_PORTAL_PASSWORD "$portal"
  pass "doctor --fix provisions owner, drill and portal role secrets once"
}

# Externer n8n-Task-Runner: Bestandsinstallationen erhalten das gemeinsame
# Token beim naechsten deploy/update (prepare_env_interactive -> doctor --fix),
# bevor Compose den Pflichtwert interpoliert.
test_doctor_fix_provisions_n8n_runner_token() {
  local env_file="$TMP_DIR/n8n-runner-token.env" out="$TMP_DIR/n8n-runner-token.out"
  local token
  write_prod_env "$env_file"
  sed -i -E '/^N8N_RUNNERS_AUTH_TOKEN=/d' "$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted a missing N8N_RUNNERS_AUTH_TOKEN"
  fi
  assert_contains "$out" "FEHLT    N8N_RUNNERS_AUTH_TOKEN leer -> './taxtronik doctor --fix'"

  run_doctor_with_env "$env_file" "$out" --fix || {
    cat "$out" >&2
    test_fail "doctor --fix did not provision N8N_RUNNERS_AUTH_TOKEN"
  }
  token="$(grep -E '^N8N_RUNNERS_AUTH_TOKEN=' "$env_file" | cut -d= -f2-)"
  [[ "$token" =~ ^[A-Za-z0-9_-]{43}$ ]] || \
    test_fail "doctor --fix did not generate a base64url runner token from 32 bytes"
  assert_contains "$out" "OK       N8N_RUNNERS_AUTH_TOKEN 43 Zeichen"

  run_doctor_with_env "$env_file" "$out" --fix || test_fail "repeated doctor --fix failed"
  assert_key_equals "$env_file" N8N_RUNNERS_AUTH_TOKEN "$token"
  pass "doctor --fix provisions the n8n runner token once"
}

test_doctor_requires_distinct_db_role_secrets() {
  local env_file="$TMP_DIR/db-role-reuse.env" out="$TMP_DIR/db-role-reuse.out"
  local paar
  for paar in OWNER:postgres-password-24chars DRILL:app-password-24chars-long \
    PORTAL:app-password-24chars-long PORTAL:owner-password-24chars-x; do
    write_prod_env "$env_file"
    set_env_file_value "$env_file" "TAXTRONIK_${paar%%:*}_PASSWORD" "${paar#*:}"
    if run_doctor_with_env "$env_file" "$out"; then
      test_fail "doctor accepted a shared password for the ${paar%%:*} role"
    fi
    assert_contains "$out" "FEHLT    DB_ROLE_SECRETS        Die Passwoerter von Superuser, App, Portal, Owner und Drill"
  done
  pass "doctor rejects equal passwords of two database roles"
}

test_doctor_rejects_superuser_in_container_db_urls() {
  local env_file="$TMP_DIR/db-role-urls.env" out="$TMP_DIR/db-role-urls.out"
  local app_copy="$TMP_DIR/superuser-app.yml"
  write_prod_env "$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected the shipped compose role contract"
  }
  assert_contains "$out" "OK       DB_ROLE_APP            DATABASE_APP_URL als taxtronik_app"
  assert_contains "$out" "OK       DB_ROLE_APP            app ohne DATABASE_URL"
  assert_contains "$out" "OK       DB_ROLE_PORTAL         DATABASE_APP_URL als taxtronik_portal"
  assert_contains "$out" "OK       DB_ROLE_PORTAL         portal ohne DATABASE_URL"
  assert_contains "$out" "OK       DB_ROLE_WORKER         DATABASE_URL als taxtronik_owner"
  assert_contains "$out" "OK       DB_ROLE_WORKER         DATABASE_DRILL_URL als taxtronik_drill"
  # Migrationen behalten den Superuser.
  [[ "$(compose_service_db_user "$APP" migrate DATABASE_URL)" == "taxtronik" ]] || \
    test_fail "migrate must keep the superuser connection"

  sed -E 's|postgresql://taxtronik_owner:\$\{TAXTRONIK_OWNER_PASSWORD[^}]*\}|postgresql://taxtronik:${POSTGRES_PASSWORD}|' \
    "$APP" >"$app_copy"
  if (APP="$app_copy" run_doctor_with_env "$env_file" "$out"); then
    test_fail "doctor accepted the superuser in the worker DATABASE_URL"
  fi
  assert_contains "$out" "FEHLT    DB_ROLE_WORKER         DATABASE_URL nutzt 'taxtronik' statt taxtronik_owner"

  # Eine Owner-Verbindung in einem Webdienst umginge RLS, die Kanzleirolle im
  # Portal die Spaltenrechte.
  sed -E 's|^(  portal:)$|\1\n    environment:\n      DATABASE_URL: postgresql://taxtronik_owner:x@postgres:5432/taxtronik|; s|postgresql://taxtronik_portal:|postgresql://taxtronik_app:|' \
    "$APP" >"$app_copy"
  if (APP="$app_copy" run_doctor_with_env "$env_file" "$out"); then
    test_fail "doctor accepted an owner connection of the client portal"
  fi
  assert_contains "$out" "FEHLT    DB_ROLE_PORTAL         portal hat DATABASE_URL als 'taxtronik_owner' und koennte RLS umgehen"
  assert_contains "$out" "FEHLT    DB_ROLE_PORTAL         DATABASE_APP_URL nutzt 'taxtronik_app' statt taxtronik_portal"
  pass "doctor rejects foreign database roles in the compose URLs of app, portal and worker"
}

test_doctor_reports_live_db_role_state() {
  local env_file="$TMP_DIR/db-role-live.env" out="$TMP_DIR/db-role-live.out"
  write_prod_env "$env_file"
  live_docker() {
    case "$1 ${2:-} ${3:-}" in
      'inspect --format {{.State.Running}}') printf 'true\n' ;;
      'inspect --format {{range .Config.Env}}{{println .}}{{end}}')
        case "$4" in
          taxtronik-app) printf 'NODE_ENV=production\nDATABASE_APP_URL=postgresql://taxtronik_app:secret@postgres:5432/taxtronik\nDATABASE_URL=postgresql://taxtronik:secret@postgres:5432/taxtronik\n' ;;
          taxtronik-portal) printf 'DATABASE_APP_URL=postgresql://taxtronik_portal:secret@postgres:5432/taxtronik\n' ;;
          *) printf 'DATABASE_URL=postgresql://taxtronik_owner:secret@postgres:5432/taxtronik\nDATABASE_DRILL_URL=postgresql://taxtronik_drill:secret@postgres:5432/postgres\n' ;;
        esac
        ;;
      'exec -i taxtronik-postgres')
        cat >/dev/null
        # Drill-Rolle fehlt, Owner- und Portalrolle wie vorgesehen.
        printf 'taxtronik_owner t f f f f t f t\ntaxtronik_portal t f f f f f f t\n'
        ;;
      *) return 1 ;;
    esac
  }
  if (docker() { live_docker "$@"; }; DOCTOR_TEST_LIVE_DB=1 run_doctor_with_env "$env_file" "$out"); then
    test_fail "doctor accepted a missing drill role and a superuser app container"
  fi
  assert_contains "$out" "OK       DB_ROLE_LIVE_owner     taxtronik_owner wie vorgesehen (kein Superuser)"
  assert_contains "$out" "FEHLT    DB_ROLE_LIVE_drill     Rolle taxtronik_drill fehlt in Postgres"
  assert_contains "$out" "OK       DB_ROLE_LIVE_portal    taxtronik_portal wie vorgesehen (kein Superuser)"
  assert_contains "$out" "FEHLT    DB_ROLE_RUN_app        Container taxtronik-app hat DATABASE_URL als 'taxtronik' und koennte RLS umgehen"
  assert_contains "$out" "OK       DB_ROLE_RUN_portal     DATABASE_APP_URL als taxtronik_portal"
  assert_contains "$out" "OK       DB_ROLE_RUN_portal     Container taxtronik-portal ohne DATABASE_URL"
  assert_contains "$out" "OK       DB_ROLE_RUN_worker     DATABASE_URL als taxtronik_owner"
  assert_not_contains "$out" "secret"

  # Fehlkonfiguration (Superuser-Attribut) wird benannt.
  live_docker() {
    case "$1 ${2:-} ${3:-}" in
      'inspect --format {{.State.Running}}') [[ "$4" == taxtronik-postgres ]] && printf 'true\n' ;;
      'exec -i taxtronik-postgres')
        cat >/dev/null
        printf 'taxtronik_owner t t f f f t f t\ntaxtronik_drill t f t f f t f t\ntaxtronik_portal t f f f f t f t\n'
        ;;
      *) return 1 ;;
    esac
  }
  if (docker() { live_docker "$@"; }; DOCTOR_TEST_LIVE_DB=1 run_doctor_with_env "$env_file" "$out"); then
    test_fail "doctor accepted a superuser owner role"
  fi
  assert_contains "$out" "FEHLT    DB_ROLE_LIVE_owner     taxtronik_owner falsch konfiguriert (login/super/createdb/createrole/replication/bypassrls/member/grants=t/t/f/f/f/t/f/t, erwartet t/f/f/f/f/t/f/t)"
  assert_contains "$out" "OK       DB_ROLE_LIVE_drill     taxtronik_drill wie vorgesehen (kein Superuser)"
  assert_contains "$out" "FEHLT    DB_ROLE_LIVE_portal    taxtronik_portal falsch konfiguriert (login/super/createdb/createrole/replication/bypassrls/member/grants=t/f/f/f/f/t/f/t, erwartet t/f/f/f/f/f/f/t)"

  # Rolle synchronisiert, Migration aber noch nicht angewendet.
  live_docker() {
    case "$1 ${2:-} ${3:-}" in
      'inspect --format {{.State.Running}}') [[ "$4" == taxtronik-postgres ]] && printf 'true\n' ;;
      'exec -i taxtronik-postgres')
        cat >/dev/null
        printf 'taxtronik_owner t f f f f t f f\ntaxtronik_drill t f t f f t f t\ntaxtronik_portal t f f f f f f f\n'
        ;;
      *) return 1 ;;
    esac
  }
  if (docker() { live_docker "$@"; }; DOCTOR_TEST_LIVE_DB=1 run_doctor_with_env "$env_file" "$out"); then
    test_fail "doctor accepted an owner role without the migration grants"
  fi
  assert_contains "$out" "FEHLT    DB_ROLE_LIVE_owner     taxtronik_owner ohne die Grants der Migration 20261006160000_owner_role_least_privilege"
  assert_contains "$out" "FEHLT    DB_ROLE_LIVE_portal    taxtronik_portal ohne die Grants der Migration 20261231330000_portal_liest_ueber_sichten"

  # Das Konfigurations-Gate von deploy/update prüft keinen Live-Zustand: Rollen
  # synchronisiert der Ablauf erst danach, alte Container ersetzt die Aktivierung.
  (
    docker() { live_docker "$@"; }
    _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1
    DOCTOR_TEST_LIVE_DB=1 run_doctor_with_env "$env_file" "$out"
  ) || {
    cat "$out" >&2
    test_fail "config-only doctor gate evaluated the live DB role state"
  }
  assert_not_contains "$out" "DB_ROLE_LIVE_"
  pass "doctor reports live DB role and container state outside the deploy gate"
}

test_doctor_nennt_verweise_ohne_ziel() {
  local env_file="$TMP_DIR/verweise.env" out="$TMP_DIR/verweise.out"
  write_prod_env "$env_file"
  verweis_docker() {
    case "$1 ${2:-} ${3:-}" in
      'inspect --format {{.State.Running}}') [[ "$4" == taxtronik-postgres ]] && printf 'true\n' ;;
      'exec -i taxtronik-postgres')
        [[ "$(cat)" == *"NOT c.convalidated"* ]] || return 1
        printf 'document_version - 1\ndsgvo_export.contact_id client_contact 60\n'
        ;;
      *) return 1 ;;
    esac
  }
  (docker() { verweis_docker "$@"; }; DOCTOR_TEST_VERWEISE=1 run_doctor_with_env "$env_file" "$out") || {
    cat "$out" >&2
    test_fail "ein Verweis ohne Ziel sperrt doctor"
  }
  assert_contains "$out" "INFO     VERWEISE               dsgvo_export.contact_id: 60 Zeilen nennen einen fehlenden Eintrag in client_contact"
  assert_contains "$out" "WARN     SPEICHERORTE           document_version: 1 Zeilen mit unerwartetem Bucket oder Schluessel"

  # Ohne solche Verweise bleibt die Zeile weg; eine unlesbare Datenbank wird genannt.
  (docker() { [[ "$1" != inspect ]] || printf 'true\n'; }; DOCTOR_TEST_VERWEISE=1 run_doctor_with_env "$env_file" "$out")
  assert_not_contains "$out" "VERWEISE"
  assert_not_contains "$out" "SPEICHERORTE"
  (docker() { [[ "$1" == inspect ]] || return 1; printf 'true\n'; }; DOCTOR_TEST_VERWEISE=1 run_doctor_with_env "$env_file" "$out")
  assert_contains "$out" "WARN     VERWEISE               in Postgres nicht pruefbar"
  pass "doctor nennt Verweise ohne Ziel mit Spalte und Anzahl"
}

# DOC-OBJECT-LOCK-001
test_doctor_nennt_interne_dateien_in_general() {
  local env_file="$TMP_DIR/ablage.env" out="$TMP_DIR/ablage.out"
  write_prod_env "$env_file"
  ablage() (
    zahlen="$1"
    docker() {
      case "$1" in
        inspect) printf 'true\n' ;;
        exec) [[ "$(cat)" == *dsgvo_export* && -n "$zahlen" ]] && printf '%s\n' "$zahlen" ;;
      esac
    }
    DOCTOR_TEST_ABLAGE=1 run_doctor_with_env "$env_file" "$out"
  )
  ablage "3 1" || { cat "$out" >&2; test_fail "interne Dateien in general sperren doctor"; }
  assert_contains "$out" "WARN     INTERNE_ABLAGE         3 interne Dokumente und 1 DSGVO-Pakete liegen noch in general"
  ablage "0 1"
  assert_contains "$out" "WARN     INTERNE_ABLAGE         0 interne Dokumente und 1 DSGVO-Pakete liegen noch in general"
  ablage "0 0"
  assert_contains "$out" "OK       INTERNE_ABLAGE"
  ablage ""
  assert_contains "$out" "WARN     INTERNE_ABLAGE         in Postgres nicht pruefbar"
  pass "doctor nennt interne Dateien und DSGVO-Pakete, die noch in general liegen"
}

# DOC-OBJECT-LOCK-001: Ein Ziel ohne staff-private sucht interne Dateien in general.
test_rollback_legt_interne_dateien_zurueck() {
  local repo="$TMP_DIR/ablage-zurueck" calls="$TMP_DIR/ablage-zurueck.calls" out="$TMP_DIR/ablage-zurueck.out"
  local datei=infra/scripts/seaweedfs-s3.template.json ohne mit
  mkdir -p "$repo/infra/scripts"
  git init -q "$repo"
  stand() {
    printf '%s\n' "$1" >"$repo/$datei"
    git -C "$repo" add -A
    git -C "$repo" -c user.name=Probe -c user.email=probe@example.test commit -q -m "$1"
    git -C "$repo" rev-parse HEAD
  }
  ohne="$(stand '{"buckets":["general"]}')"
  mit="$(stand '{"buckets":["general","staff-private"]}')"
  zurueck() (
    ROOT="$repo"
    start_infra() { printf 'infra\n' >>"$calls"; return "${INFRA_RC:-0}"; }; wait_postgres_healthy() { :; }
    werkzeug() { printf 'werkzeug %s mit %s\n' "$*" "$_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE" >>"$calls"; return "${WERKZEUG_RC:-0}"; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; return "${COMPOSE_RC:-0}"; }
    # TREFFER: Zeilen mit staff-private in den Rechten des laufenden Object Stores; leer: er laeuft nicht.
    docker() {
      case "$*" in
        "exec taxtronik-seaweedfs grep -c staff-private /run/seaweedfs/s3.json") printf '%s' "${TREFFER-3}"; [[ "${TREFFER-3}" == [1-9]* ]] ;;
        "wait taxtronik-seaweedfs-init") printf 'buckets fertig\n' >>"$calls"; printf '%s\n' "${INIT_RC:-0}" ;;
        *) return 1 ;;
      esac
    }
    rollback_interne_ablage "$1" registry.example/worker:bisher
  ) >"$out" 2>&1

  : >"$calls"
  zurueck "$ohne" || { cat "$out" >&2; test_fail "rollback without staff-private failed"; }
  # Aeltere Staende loeschen ohne Angabe der Fassung (seaweedfs-rueckweg.test.mjs).
  assert_before "$calls" "infra" "buckets fertig"
  assert_before "$calls" "buckets fertig" "put-bucket-versioning --bucket general --versioning-configuration Status=Suspended"
  assert_before "$calls" "Status=Suspended" "interne-ablage-zurueck.js"
  assert_not_contains "$calls" "Status=Enabled"
  assert_contains "$calls" "mit registry.example/worker:bisher"
  : >"$calls"
  if WERKZEUG_RC=1 zurueck "$ohne"; then test_fail "rollback went on although internal files are missing"; fi
  assert_contains "$out" "noch nichts umgestellt"
  assert_before "$calls" "interne-ablage-zurueck.js" "Status=Enabled"
  : >"$calls"
  if COMPOSE_RC=1 zurueck "$ohne"; then test_fail "rollback went on with a versioned bucket"; fi
  assert_not_contains "$calls" "werkzeug"
  # Der Object Store stammt noch von vor dem Update.
  : >"$calls"
  TREFFER=0 zurueck "$ohne" || { cat "$out" >&2; test_fail "rollback failed at an object store the update never renewed"; }
  assert_not_exists_or_empty "$calls"
  # Er laeuft nicht: Das Update endete mitten im Neuaufbau.
  TREFFER='' zurueck "$ohne" || { cat "$out" >&2; test_fail "rollback failed after an update that stopped while renewing the infrastructure"; }
  assert_before "$calls" "infra" "Status=Suspended"
  : >"$calls"
  if INFRA_RC=1 zurueck "$ohne"; then test_fail "rollback went on without the infrastructure"; fi
  if INIT_RC=1 zurueck "$ohne"; then test_fail "rollback went on without the buckets"; fi
  assert_contains "$out" "noch nichts umgestellt"
  assert_not_contains "$calls" "Status="

  : >"$calls"
  zurueck "$mit" || test_fail "rollback to a release with staff-private failed"
  assert_not_exists_or_empty "$calls"
  if zurueck "$(printf 'f%.0s' {1..40})"; then test_fail "rollback ignored an unreadable target"; fi

  # Vor dem Wechsel des Checkouts, solange der bisherige Stand noch vollstaendig ist.
  assert_before "$ROOT/scripts/ops/rollback.sh" '  rollback_interne_ablage "$state_commit"' '  export _TAXTRONIK_ROLLBACK_CHECKOUT_CHANGED=wechselt'
  pass "rollback puts internal files back for a release without staff-private"
}

# DOC-OBJECT-LOCK-001: cmd_rollback bis zum Schluss. Die Abschlusspruefung laeuft mit dem Image des
# neuen Stands; `general` ist nur fuer ein Ziel ohne staff-private ausgesetzt, und nur dann nimmt sie
# das an. Scheitert der Rollback, laeuft der neue Stand weiter und bekommt seine Versionierung zurueck.
test_rollback_vor_die_trennung_besteht_die_abschlusspruefung() {
  local repo="$TMP_DIR/rueckweg" out="$TMP_DIR/rueckweg.out" log="$TMP_DIR/rueckweg.log" general="$TMP_DIR/rueckweg.general"
  local env_file="$TMP_DIR/rueckweg.env" state="$TMP_DIR/rueckweg.state" ohne mit neu
  local vorlage=infra/scripts/seaweedfs-s3.template.json werkzeug_datei=infra/compose/docker-compose.werkzeug.yml
  mkdir -p "$repo/infra/scripts" "$repo/infra/compose"
  git init -q "$repo"
  stand() {
    git -C "$repo" add -A
    git -C "$repo" -c user.name=Probe -c user.email=probe@example.test commit -q --allow-empty -m "$1"
    git -C "$repo" rev-parse HEAD
  }
  printf '{"buckets":["general"]}\n' >"$repo/$vorlage"; ohne="$(stand ohne)"
  printf '{"buckets":["general","staff-private"]}\n' >"$repo/$vorlage"
  cp "$REPO_ROOT/$werkzeug_datei" "$repo/$werkzeug_datei"; mit="$(stand mit)"; neu="$(stand neu)"
  # $1 Ziel, $2 was scheitert (leer: nichts).
  rueckweg() (
    export log general SCHEITERT="${2:-}"
    git -C "$repo" switch -q --detach "$neu"
    write_release_env "$env_file" 2.0.0 "@sha256:$(printf '3%.0s' {1..64})" "@sha256:$(printf '4%.0s' {1..64})" "$neu"
    write_release_state "$state"
    sed -i -e "s/^previous_commit=.*/previous_commit=$1/" -e "s/^current_commit=.*/current_commit=$neu/" "$state"
    printf Enabled >"$general"; : >"$log"
    ROOT="$repo" ENVFILE="$env_file" STATE="$state" WERKZEUG_COMPOSE="$repo/$werkzeug_datei"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/keine-freigabe" MIGRATION_PENDING="$TMP_DIR/keine-migration"
    require_cmd() { :; }; preflight_common() { :; }; assert_production_env() { :; }
    dienstlauf_sperren() { :; }; dienstlauf_freigeben() { :; }
    images_from_registry() { return 0; }; fetch_verified_release_tag() { :; }; pull_release_images_direct() { :; }
    start_infra() { :; }; wait_postgres_healthy() { :; }; database_has_gwg_invariants_for_checkout() { :; }; sleep() { :; }
    start_apps() { printf 'start %s\n' "$TAXTRONIK_VERSION" >>"$log"; }; stop_schreibdienste() { :; }
    smoke_health() { [[ "$SCHEITERT" != start ]]; }; smoke_public_frontend() { :; }; finalize_release_contract() { :; }
    tcms_prepare_rollback() { :; }; tcms_rollback_activate() { :; }; tcms_rollback_recover() { :; }
    fibu_prepare_rollback() { :; }; fibu_rollback_activate() { :; }; fibu_rollback_recover() { :; }
    docker() { case "$*" in "exec taxtronik-seaweedfs grep -c "*) printf '3\n' ;; "wait "*) printf '0\n' ;; esac; }
    compose() {
      local a="$*"
      [[ "$SCHEITERT" != aussetzen || "$a" != *Status=* ]] || return 1
      [[ "$a" != *Status=* ]] || printf '%s' "${a##*Status=}" >"$general"
    }
    werkzeug_image() { printf 'registry.example/worker:neu\n'; }
    werkzeug() {
      local a="$*" soll=Enabled
      printf 'werkzeug %s mit %s\n' "$a" "$_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE" >>"$log"
      # Ein Abbruch waehrend des Zuruecklegens beendet die CLI mit diesem Code.
      [[ "$SCHEITERT" != abbruch || "$a" != *interne-ablage-zurueck.js* ]] || exit 143
      [[ "$a" == *verify-deploy.js* ]] || return 0
      [[ "$a" != *' --general-ausgesetzt' ]] || soll=Suspended
      [[ "$(cat "$general")" == "$soll" ]]
    }
    set -e
    cmd_rollback 1.0.0
  ) >"$out" 2>&1

  rueckweg "$ohne" || { cat "$log" "$out" >&2; test_fail "a rollback before the split fails its own readiness check"; }
  assert_contains "$log" "verify-deploy.js --general-ausgesetzt mit registry.example/worker:neu"
  assert_file_equals "$general" Suspended
  rueckweg "$mit" || { cat "$log" "$out" >&2; test_fail "a rollback after the split failed"; }
  assert_not_contains "$log" "--general-ausgesetzt"
  assert_file_equals "$general" Enabled

  if rueckweg "$ohne" start; then test_fail "the rollback ignored unhealthy containers"; fi
  assert_contains "$log" "start 2.0.0"
  assert_file_equals "$general" Enabled
  if rueckweg "$ohne" abbruch; then test_fail "the interrupted rollback succeeded"; fi
  assert_not_contains "$log" "start"
  assert_file_equals "$general" Enabled
  if rueckweg "$ohne" aussetzen; then test_fail "the rollback went on with a versioned bucket"; fi
  assert_contains "$out" "noch nichts umgestellt"
  assert_not_contains "$out" "noch ausgesetzt"
  pass "a rollback before the split passes its readiness check; a failed one restores the versioning"
}

# ADR 0027, day-2-operations.md, disaster-recovery.md 9.3: Neben der laufenden Kanzlei angehalten,
# bleibt das Portal aus, auch nach einem abgebrochenen Full-Backup. Der Lauf gilt trotzdem als
# gelungen. War vorher alles aus (Rechnerausfall waehrend einer Sicherung), startet alles.
full_backup_mit_portalzustand() { # $1 laufende Dienste vorher, $2 rc des Datenbankdumps; gibt rc und laufende Webdienste aus
  local laufend="$TMP_DIR/laufend" dir="$TMP_DIR/portal-backup" rc=0
  rm -rf "$laufend" "$dir"; mkdir -p "$laufend"
  local d; for d in $1; do : >"$laufend/$d"; done
  (
    docker() {
      case "$*" in
        ps*taxtronik-portal*) [[ ! -e "$laufend/portal" ]] || echo abc123 ;;
        ps*taxtronik-app*) [[ ! -e "$laufend/app" ]] || echo abc123 ;;
      esac
    }
    compose() {
      local w
      case "$1" in
        stop) for w in "${@:2}"; do rm -f "$laufend/$w"; done ;;
        up) for w in "${@:2}"; do [[ "$w" == -* ]] || : >"$laufend/$w"; done ;;
      esac
    }
    load_env() { :; }; preflight_common() { :; }; assert_production_env() { :; }; require_cmd() { :; }
    dienstlauf_sperren() { :; }; dienstlauf_freigeben() { :; }; tcms_managed() { return 1; }; fibu_managed() { return 1; }
    start_infra() { :; }; wait_postgres_healthy() { :; }; wait_seaweedfs_healthy() { :; }; sync_postgres_roles_from_env() { :; }
    resolve_backup_host_dir() { printf '%s\n' "$dir"; }; prepare_backup_host_dir() { mkdir -p "$dir"; }
    cleanup_abandoned_full_backup_staging() { :; }; full_backup_capacity_preflight() { :; }
    eval "run_backup() { return $2; }"; run_backup_n8n() { :; }; run_backup_files() { :; }; run_cold_volume_snapshots() { :; }
    encrypt_full_backup_payload() { :; }; remove_full_backup_staging() { rm -rf -- "$1"; }; seal_full_backup() { :; }
    restart_backup_infra() { :; }; deployment_method() { printf 'standard\n'; }; assert_writer_start_authorized() { :; }
    provide_fremd_images() { :; }; run_backup_dir_init() { :; }; redis_erneuern() { :; }; attach_running_writers_to_networks() { :; }
    smoke_webdienst() { [[ -e "$laufend/$1" ]]; }; smoke_lesedienst() { :; }; offsite_backup_configured() { return 1; }
    full_backup_einrichtung_pruefen() { :; }
    export laufend dir
    set -e
    cmd_backup_full
  ) >"$TMP_DIR/portal-backup.out" 2>&1 || rc=$?
  printf 'rc %s:' "$rc"; for d in app portal; do [[ ! -e "$laufend/$d" ]] || printf ' %s' "$d"; done
}
test_full_backup_achtet_ein_angehaltenes_portal() {
  local ist fehler=0 vorher dump soll out="$TMP_DIR/portal-backup.out"
  while IFS='|' read -r vorher dump soll; do
    ist="$(full_backup_mit_portalzustand "$vorher" "$dump")"
    if [[ "$soll" == *portal* ]]; then assert_not_contains "$out" "bleibt aus"; else assert_contains "$out" "bleibt aus"; fi
    [[ "$ist" == "$soll" ]] || { printf 'vorher [%s], Dump rc %s: erwartet [%s], ist [%s]\n' "$vorher" "$dump" "$soll" "$ist" >&2; fehler=1; }
  done <<'FAELLE'
app portal worker n8n|0|rc 0: app portal
app portal worker n8n|1|rc 1: app portal
app worker n8n|0|rc 0: app
app worker n8n|1|rc 1: app
|0|rc 0: app portal
FAELLE
  (( fehler == 0 )) || test_fail "full backup does not respect a stopped portal"
  pass "full backup keeps a stopped portal stopped and still succeeds"
}

# Setup, Rotation und Abschalten eines Dienstes: Ein angehaltenes Portal bleibt aus.
test_service_restart_leaves_a_stopped_portal_stopped() {
  local calls="$TMP_DIR/restart-portal.calls" out="$TMP_DIR/restart-portal.out"
  neustart() (
    docker() { [[ "$*" != ps*taxtronik-portal* ]] || printf '%s' "${PORTAL_LAEUFT:-}"; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    smoke_app() { :; }; smoke_portal() { [[ -n "${PORTAL_LAEUFT:-}" ]]; }
    dienst_restart_writers tcms "$@"
  ) >"$out" 2>&1
  : >"$calls"
  PORTAL_LAEUFT=abc123 neustart || { cat "$out" >&2; test_fail "the restart of app, worker and portal failed"; }
  assert_contains "$calls" "portal"
  : >"$calls"
  neustart || { cat "$out" >&2; test_fail "a stopped portal made the restart fail"; }
  assert_contains "$calls" "app"
  assert_not_contains "$calls" "portal"
  assert_contains "$out" "bleibt aus"
  : >"$calls"
  neustart portal || { cat "$out" >&2; test_fail "a rotation for the stopped portal failed"; }
  assert_not_exists_or_empty "$calls"
  pass "restarting the consumers of a service leaves a stopped portal stopped"
}

# Endet das Update nach dem Wechsel des Checkouts, bevor der neue Stand SeaweedFS neu
# erzeugt (fehlende Portaladresse, ungueltiger Wert in .env), laeuft der bisherige Stand unveraendert.
# Der Object Store kennt weder das Netz noch den Schluessel des Einrichters; umgezogen ist nichts.
# Auch verify-deploy des neuen Stands erreicht ihn nicht.
test_rollback_vor_dem_neuaufbau_der_infrastruktur() {
  local repo="$TMP_DIR/frueh" out="$TMP_DIR/frueh.out" env_file="$TMP_DIR/frueh.env" state="$TMP_DIR/frueh.state" alt neu
  local vorlage=infra/scripts/seaweedfs-s3.template.json fehler=0
  mkdir -p "$repo/infra/scripts" "$repo/infra/compose"; git init -q "$repo"
  festhalten() {
    git -C "$repo" add -A
    git -C "$repo" -c user.name=Probe -c user.email=probe@example.test commit -q -m "$1"; git -C "$repo" rev-parse HEAD
  }
  printf '{"buckets":["general"]}\n' >"$repo/$vorlage"; alt="$(festhalten alt)"
  printf '{"buckets":["general","staff-private"]}\n' >"$repo/$vorlage"
  cp "$REPO_ROOT/infra/compose/docker-compose.werkzeug.yml" "$repo/infra/compose/"; neu="$(festhalten neu)"
  git -C "$repo" switch -q --detach "$neu"
  write_release_env "$env_file" 1.0.0 "@sha256:$(printf '3%.0s' {1..64})" "@sha256:$(printf '4%.0s' {1..64})" "$alt"
  write_release_state "$state"
  sed -i -e "s/^current=.*/current=1.0.0/" -e "s/^current_commit=.*/current_commit=$alt/" "$state"
  (
    ROOT="$repo" ENVFILE="$env_file" STATE="$state" WERKZEUG_COMPOSE="$repo/infra/compose/docker-compose.werkzeug.yml"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/keine-freigabe" MIGRATION_PENDING="$TMP_DIR/keine-migration"
    require_cmd() { :; }; preflight_common() { :; }; assert_production_env() { :; }
    dienstlauf_sperren() { :; }; dienstlauf_freigeben() { :; }
    images_from_registry() { return 0; }; fetch_verified_release_tag() { :; }; pull_release_images_direct() { :; }
    start_infra() { :; }; wait_postgres_healthy() { :; }; database_has_gwg_invariants_for_checkout() { :; }; sleep() { :; }
    start_apps() { :; }; stop_schreibdienste() { :; }
    smoke_health() { :; }; smoke_public_frontend() { :; }; finalize_release_contract() { :; }
    tcms_prepare_rollback() { :; }; tcms_rollback_activate() { :; }; tcms_rollback_recover() { :; }
    fibu_prepare_rollback() { :; }; fibu_rollback_activate() { :; }; fibu_rollback_recover() { :; }
    werkzeug_image() { printf 'registry.example/worker:neu\n'; }
    werkzeug() { printf 'network taxtronik-intern-dienste declared as external, but could not be found\n' >&2; return 1; }
    docker() { [[ "$*" != "exec taxtronik-seaweedfs grep -c "* ]] || { printf '0\n'; return 1; }; }
    # Wie an der echten Installation: seaweedfs-init des neuen Stands erreicht den alten Object Store nicht.
    compose() { [[ "$*" != *Status=* ]] || { printf 'Could not connect to the endpoint URL\n' >&2; return 254; }; }
    set -e
    cmd_rollback 1.0.0
  ) >"$out" 2>&1 || fehler=1
  assert_not_contains "$out" "noch ausgesetzt"
  (( fehler == 0 )) || { cat "$out" >&2; test_fail "after an update that stopped before the infrastructure was renewed, rollback cannot return to the running release"; }
  [[ "$(git -C "$repo" rev-parse HEAD)" == "$alt" ]] || test_fail "the rollback did not check out the running release"
  pass "rollback returns to the running release when the update stopped before renewing the infrastructure"
}

# run_cold_volume_snapshots haelt auch das verwaltete Traefik an: Der Befehl zum Nachholen muss
# dieselben Dienste nennen, die start_apps gestartet haette.
test_full_backup_hinweis_nennt_traefik() {
  local out="$TMP_DIR/hinweis-traefik.out"
  (
    tcms_managed() { return 1; }; fibu_managed() { return 1; }; restart_backup_infra() { :; }
    deployment_method() { printf 'traefik\n'; }; start_apps() { return 1; }
    export _TAXTRONIK_INTERNAL_PORTAL_BLEIBT_AUS=1
    restart_after_full_backup
  ) >"$out" 2>&1 && test_fail "a failed start went unnoticed"
  assert_contains "$out" "./taxtronik up -d app worker n8n n8n-runner lesedienst traefik"
  pass "the restart hint after a full backup names Traefik"
}

# Strg-C beendet nur den Compose-Client, Docker haelt SeaweedFS weiter an: `up` sieht den Container
# noch laufen, danach steht er, und die Kanzlei antwortet 503.
test_full_backup_wartet_das_anhalten_ab() {
  local zustand="$TMP_DIR/seaweedfs.zustand" out="$TMP_DIR/anhalten.out" rc=0
  printf 'haelt an' >"$zustand"
  (
    compose() {
      case "$*" in
        *"--infra stop"*) printf aus >"$zustand" ;;
        *"--infra up"*) if [[ "$(<"$zustand")" == "haelt an" ]]; then printf aus >"$zustand"; else printf an >"$zustand"; fi ;;
      esac
    }
    tcms_managed() { return 1; }; fibu_managed() { return 1; }; start_apps() { :; }
    smoke_health() { [[ "$(<"$zustand")" == an ]]; }
    _FULL_BACKUP_SERVICES_QUIESCED=1 _FULL_BACKUP_STAGING=""
    full_backup_exit_cleanup 130
  ) >"$out" 2>&1 || rc=$?
  [[ "$rc" == 130 && "$(<"$zustand")" == an ]] || { cat "$out" >&2; test_fail "SeaweedFS stays down after an interrupted full backup (rc $rc)"; }
  assert_not_contains "$out" "unvollstaendig"
  pass "an interrupted full backup waits for SeaweedFS to stop before starting it again"
}

test_sync_postgres_roles_provisions_restricted_roles() {
  local sql="$TMP_DIR/sync-roles.sql" args="$TMP_DIR/sync-roles.args" out="$TMP_DIR/sync-roles.out"
  (
    docker() { printf '%s\n' "$*" >"$args"; cat >"$sql"; }
    POSTGRES_PASSWORD=super-pw-value TAXTRONIK_APP_PASSWORD=app-pw-value
    TAXTRONIK_OWNER_PASSWORD="own'er-pw-value" TAXTRONIK_DRILL_PASSWORD=drill-pw-value
    TAXTRONIK_PORTAL_PASSWORD=portal-pw-value N8N_DB_PASSWORD=n8n-pw-value PORTAL_DB_POOL_MAX=7
    sync_postgres_roles_from_env
  ) >"$out" 2>&1 || {
    cat "$out" >&2
    test_fail "sync_postgres_roles_from_env failed"
  }
  assert_contains "$sql" "ALTER ROLE taxtronik WITH PASSWORD 'super-pw-value';"
  assert_contains "$sql" "ALTER ROLE taxtronik_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', 'app-pw-value')"
  assert_contains "$sql" "CREATE ROLE taxtronik_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', 'app-pw-value')"
  assert_contains "$sql" "ALTER ROLE taxtronik_owner WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD %L', 'own''er-pw-value')"
  assert_contains "$sql" "CREATE ROLE taxtronik_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD %L', 'own''er-pw-value')"
  assert_contains "$sql" "ALTER ROLE taxtronik_drill WITH LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD %L', 'drill-pw-value')"
  assert_contains "$sql" "CREATE ROLE taxtronik_drill LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD %L', 'drill-pw-value')"
  # Verbindungen: Pool (hier 7) und fuenf fuer den Wechsel des Containers.
  assert_contains "$sql" "ALTER ROLE taxtronik_portal WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 12 PASSWORD %L', 'portal-pw-value')"
  assert_contains "$sql" "CREATE ROLE taxtronik_portal LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 12 PASSWORD %L', 'portal-pw-value')"
  # Eigene Vorgaben der Dienstrollen und PUBLIC-Zugang zu fremden Datenbanken enden hier.
  assert_contains "$sql" "' RESET ALL';"
  assert_contains "$sql" "REVOKE ALL ON DATABASE postgres, template1 FROM PUBLIC;"
  # Die Sperre gegen gleichzeitige Aenderungen haelt nur innerhalb einer Transaktion.
  assert_before "$sql" "LOCK TABLE pg_authid, pg_db_role_setting" "ALTER ROLE taxtronik WITH PASSWORD"
  assert_file_equals "$args" "exec -i taxtronik-postgres psql -U taxtronik -d taxtronik -v ON_ERROR_STOP=1 --single-transaction"

  # Ohne neues Secret (Altinstallation ohne doctor --fix) bricht die
  # Synchronisierung ab, bevor docker aufgerufen wird.
  if (
    docker() { test_fail "sync must not reach docker without the role secrets"; }
    POSTGRES_PASSWORD=super-pw-value TAXTRONIK_APP_PASSWORD=app-pw-value
    unset TAXTRONIK_OWNER_PASSWORD TAXTRONIK_PORTAL_PASSWORD
    TAXTRONIK_DRILL_PASSWORD=drill-pw-value N8N_DB_PASSWORD=n8n-pw-value
    sync_postgres_roles_from_env
  ) >"$out" 2>&1; then
    test_fail "sync accepted missing role secrets"
  fi
  assert_contains "$out" "Pflichtwerte fehlen in .env: TAXTRONIK_PORTAL_PASSWORD TAXTRONIK_OWNER_PASSWORD"
  pass "role sync provisions portal, owner and drill roles with fixed attributes"
}

# docs/adr/0027: Eine laufende Anweisung ueberlebt ihren Client und haelt dessen Sperren.
# Das Skript im Container laeuft echt; pkill, pgrep, sleep und pg_isready sind nachgestellt.
# BLEIBEN: So oft findet pgrep noch einen Prozess, bis TERM gewirkt hat.
test_stopping_the_portal_ends_its_sessions() {
  local log="$TMP_DIR/portal-sessions.log" out="$TMP_DIR/portal-sessions.out" fall
  local term="pkill -TERM -f ^postgres: taxtronik_portal " kill="pkill -KILL -f ^postgres: taxtronik_portal "
  mit_portal() (
    PORTAL_LAEUFT="$1"
    shift
    eval "$(sed -n '/^compose_passthrough() {$/,/^}$/p' "$ROOT/taxtronik")"
    load_env() { :; }
    compose() { printf 'compose %s\n' "$*" >>"$log"; }
    docker() {
      case "$*" in
        'ps -q --filter name=^/taxtronik-portal$') [[ "$PORTAL_LAEUFT" == 0 ]] || echo abc123 ;;
        'ps -q --filter name=^/taxtronik-postgres$') [[ "${POSTGRES_LAEUFT:-1}" == 0 ]] || echo def456 ;;
        'exec -u postgres taxtronik-postgres sh -c '*)
          LOG="$log" BLEIBEN="${BLEIBEN:-0}" BEREIT="${BEREIT:-0}" POSTGRES_USER=taxtronik sh -c '
            pkill() { echo "pkill $*" >>"$LOG"; [ "$BLEIBEN" -gt 0 ]; }
            pgrep() { [ "$BLEIBEN" -gt 0 ] && BLEIBEN=$((BLEIBEN - 1)); }
            sleep() { :; }
            pg_isready() { echo "pg_isready $*" >>"$LOG"; return "$BEREIT"; }
            '"$7"
          ;;
      esac
    }
    "$@"
  )
  for fall in 'compose_passthrough stop portal' 'compose_passthrough --profile tcms kill portal' \
    'compose_passthrough down' stop_schreibdienste; do
    : >"$log"
    # shellcheck disable=SC2086 # Aufruf mit Argumenten
    mit_portal 0 $fall >"$out" || test_fail "$fall failed"
    assert_before "$log" "compose " "$term"
  done
  # Laeuft das Portal weiter, bleiben seine Sitzungen; andere Befehle fassen sie nicht an.
  for fall in '1 compose_passthrough stop worker' '0 compose_passthrough ps' '0 compose_passthrough up -d portal'; do
    : >"$log"
    # shellcheck disable=SC2086 # Aufruf mit Argumenten
    mit_portal $fall || test_fail "$fall failed"
    assert_not_contains "$log" "pkill"
  done
  # KILL startet alle Verbindungen neu: nur, wenn TERM nach 5 s noch nicht gewirkt hat.
  for fall in 0 1 4; do
    : >"$log"
    BLEIBEN="$fall" mit_portal 0 portal_sitzungen_beenden >"$out" || test_fail "$fall: ending sessions failed"
    assert_contains "$log" "$term"
    assert_not_contains "$log" "$kill"
    [[ ! -s "$out" ]] || test_fail "ending sessions warned without reason"
  done
  : >"$log"
  BLEIBEN=9 mit_portal 0 portal_sitzungen_beenden >"$out" || test_fail "ending a stuck session failed"
  assert_before "$log" "$term" "$kill"
  assert_before "$log" "$kill" "pg_isready -U taxtronik"
  [[ ! -s "$out" ]] || test_fail "ending a stuck session warned without reason"
  # Kommt PostgreSQL nicht wieder, sagt der Befehl das; ein Restore laeuft trotzdem weiter.
  BLEIBEN=9 BEREIT=1 mit_portal 0 stop_schreibdienste >"$out" || test_fail "a warning must not stop the caller"
  assert_contains "$out" "liessen sich nicht beenden"
  # Ohne PostgreSQL gibt es keine Sitzung, etwa nach `compose down`.
  : >"$log"
  POSTGRES_LAEUFT=0 mit_portal 0 compose_passthrough down >"$out" || test_fail "down without postgres failed"
  assert_not_contains "$log" "pkill"
  [[ ! -s "$out" ]] || test_fail "down without postgres warned"
  pass "stopping the portal ends its database sessions"
}

test_initial_setup_confirmation_and_atomic_plan_application() {
  local plan_root="$TMP_DIR/setup-plan" env_file="$TMP_DIR/setup-plan.env"
  mkdir -p "$plan_root"
  : >"$plan_root/.env.example"

  if confirm_initial_setup_plan "LEERE MASCHINE INSTALLIEREN" <<<"ja" >/dev/null; then
    test_fail "weak one-click confirmation was accepted"
  fi
  confirm_initial_setup_plan "LEERE MASCHINE INSTALLIEREN" \
    <<<"LEERE MASCHINE INSTALLIEREN" >/dev/null || test_fail "exact setup confirmation was rejected"
  [[ ! -e "$env_file" ]] || test_fail "confirmation unexpectedly wrote configuration"

  (
    ROOT="$plan_root"
    ENVFILE="$env_file"
    INSTALL_PENDING="$plan_root/install.pending"
    _SETUP_METHOD="traefik"
    _SETUP_DEPLOY_CHANNEL="release"
    _SETUP_IMAGE_PREFIX="registry.example/taxtronik"
    _SETUP_RELEASE_VERSION="1.2.3"
    _SETUP_STAFF_HOST="staff.example.de"
    _SETUP_PORTAL_HOST="portal.example.de"
    _SETUP_N8N_HOST="n8n.example.de"
    _SETUP_ACME_EMAIL="admin@example.de"
    _SETUP_SMTP_HOST="smtp.example.de"
    _SETUP_SMTP_PORT="587"
    _SETUP_SMTP_FROM="TaxTronik <noreply@example.de>"
    _SETUP_SMTP_USER="smtp-user"
    _SETUP_SMTP_PASSWORD='pa\ss&word|safe'
    _SETUP_SIGNAL_MODE="disabled"
    _SETUP_SIGNAL_CHANNEL=""
    _SETUP_SIGNAL_IMAGE=""
    _SETUP_SIGNAL_GIT_URL=""
    _SETUP_SIGNAL_GIT_REF=""
    _SETUP_SIGNAL_GIT_DIR=""
    _SETUP_SIGNAL_URL=""
    _SETUP_SIGNAL_TOKEN=""
    _SETUP_SIGNAL_OPERATOR_TOKEN=""
    _SETUP_TENANT_NAME="Testkanzlei"
    _SETUP_ADMIN_EMAIL="admin@example.de"
    apply_initial_setup_plan
  )
  assert_key_equals "$env_file" DEPLOYMENT_METHOD traefik
  assert_key_equals "$env_file" TAXTRONIK_DEPLOY_CHANNEL release
  assert_key_equals "$env_file" TAXTRONIK_IMAGE_PREFIX registry.example/taxtronik
  assert_key_equals "$env_file" TAXTRONIK_VERSION 1.2.3
  assert_key_equals "$env_file" UPDATE_MANIFEST_URL \
    https://git.hirschmann-koxha.de/TaxTronik/updates/raw/branch/main/manifest.json
  assert_key_equals "$env_file" UPDATE_PUBLIC_KEY \
    NE1YtBNNPFM545o1VqoBNTcKIPmZP0rmvLq22YyqKaU=
  assert_key_equals "$env_file" NEXTAUTH_URL https://staff.example.de
  assert_key_equals "$env_file" PORTAL_PUBLIC_URL https://portal.example.de
  assert_key_equals "$env_file" N8N_HOST n8n.example.de
  assert_key_equals "$env_file" N8N_WEBHOOK_URL https://n8n.example.de/
  assert_key_equals "$env_file" N8N_PROXY_HOPS 1
  assert_key_equals "$env_file" SIGNAL_DEPLOY_CHANNEL ""
  assert_key_equals "$env_file" TRUST_PROXY_REQUIRED true
  assert_key_equals "$env_file" SMTP_PASSWORD 'pa\ss&word|safe'
  assert_key_equals "$env_file" TENANT_NAME Testkanzlei
  assert_key_equals "$env_file" ADMIN_EMAIL admin@example.de
  [[ -f "$plan_root/install.pending" ]] || test_fail "confirmed one-click setup did not persist its resume marker"
  assert_key_equals "$plan_root/install.pending" method traefik
  [[ "$(file_mode "$env_file")" == "600" ]] || test_fail "planned .env mode is not 0600"
  pass "initial setup applies nothing before exact confirmation and preserves values safely"
}

# B3: Das Initialsetup fragt beim Standardweg, ob der Reverse-Proxy
# X-Forwarded-For setzt und wie viele Hops anhaengen; das verwaltete Traefik
# setzt true/1 ohne Frage. Ohne TTY oder mit bestehender .env fragt nichts.
test_setup_asks_for_client_ip_trust() {
  local out="$TMP_DIR/setup-proxy-trust.out" env_file="$TMP_DIR/setup-proxy-trust.env"
  local plan_root="$TMP_DIR/setup-proxy-trust-root"
  mkdir -p "$plan_root"
  : >"$plan_root/.env.example"
  setup_trust() (
    _SETUP_METHOD="$1"
    configure_setup_client_ip_trust >>"$out" 2>&1
    printf '%s/%s\n' "$_SETUP_TRUST_PROXY_REQUIRED" "$_SETUP_TRUST_PROXY_HOPS"
  )
  : >"$out"
  [[ "$(setup_trust standard <<<'')" == "false/1" ]] || test_fail "Enter did not keep the safe default"
  [[ "$(setup_trust standard <<<'n')" == "false/1" ]] || test_fail "'n' enabled proxy trust"
  [[ "$(setup_trust standard <<<$'j\n')" == "true/1" ]] || test_fail "'j' + Enter did not give one hop"
  [[ "$(setup_trust standard <<<$'ja\n2')" == "true/2" ]] || test_fail "two proxy hops were not taken"
  [[ "$(setup_trust standard <<<$'Y\n0\n12\n3')" == "true/3" ]] || test_fail "invalid hop counts were accepted"
  assert_contains "$out" "Bitte eine ganze Zahl von 1 bis 9 angeben."
  [[ "$(setup_trust traefik </dev/null)" == "true/1" ]] || test_fail "managed Traefik did not trust its own hop"
  if ( _SETUP_METHOD=standard; configure_setup_client_ip_trust <<<'j' ) >/dev/null 2>"$out"; then
    test_fail "setup continued without a hop answer"
  fi
  assert_contains "$out" "Initialsetup ohne Angabe der Proxy-Hops abgebrochen."

  apply_trust_plan() (
    ROOT="$plan_root"
    ENVFILE="$env_file"
    INSTALL_PENDING="$plan_root/install.pending"
    rm -f -- "$env_file"
    _SETUP_METHOD="$1" _SETUP_TRUST_PROXY_REQUIRED="$2" _SETUP_TRUST_PROXY_HOPS="$3"
    _SETUP_DEPLOY_CHANNEL="release" _SETUP_IMAGE_PREFIX="registry.example/taxtronik"
    _SETUP_RELEASE_VERSION="1.2.3" _SETUP_STAFF_HOST="staff.example.de"
    _SETUP_PORTAL_HOST="portal.example.de" _SETUP_N8N_HOST="n8n.example.de"
    _SETUP_ACME_EMAIL="admin@example.de" _SETUP_SMTP_HOST="smtp.example.de" _SETUP_SMTP_PORT="587"
    _SETUP_SMTP_FROM="noreply@example.de" _SETUP_SMTP_USER="" _SETUP_SMTP_PASSWORD=""
    _SETUP_SIGNAL_MODE="disabled" _SETUP_SIGNAL_CHANNEL="" _SETUP_SIGNAL_IMAGE=""
    _SETUP_SIGNAL_GIT_URL="" _SETUP_SIGNAL_GIT_REF="" _SETUP_SIGNAL_GIT_DIR=""
    _SETUP_SIGNAL_URL="" _SETUP_SIGNAL_TOKEN="" _SETUP_SIGNAL_OPERATOR_TOKEN=""
    _SETUP_TENANT_NAME="Testkanzlei" _SETUP_ADMIN_EMAIL="admin@example.de"
    apply_initial_setup_plan
  )
  apply_trust_plan standard true 2
  assert_key_equals "$env_file" TRUST_PROXY_REQUIRED true
  assert_key_equals "$env_file" TRUST_PROXY_HOPS 2
  apply_trust_plan standard false 1
  assert_key_equals "$env_file" TRUST_PROXY_REQUIRED false
  assert_key_equals "$env_file" TRUST_PROXY_HOPS 1
  apply_trust_plan traefik false 3
  assert_key_equals "$env_file" TRUST_PROXY_REQUIRED true
  assert_key_equals "$env_file" TRUST_PROXY_HOPS 1

  # Nicht interaktiv oder mit bestehender .env: keine Frage, keine Aenderung.
  printf 'TRUST_PROXY_REQUIRED=false\nTRUST_PROXY_HOPS=1\n' >"$env_file"
  (
    ENVFILE="$env_file"
    configure_setup_client_ip_trust() { test_fail "existing installation was asked again"; }
    configure_initial_deployment_interactive
  ) </dev/null >"$out" 2>&1 || test_fail "non-interactive setup failed"
  assert_file_equals "$env_file" $'TRUST_PROXY_REQUIRED=false\nTRUST_PROXY_HOPS=1'
  pass "setup asks for X-Forwarded-For trust and proxy hops on the standard path only"
}

# B3: Urteile des Client-IP-Smokes mit gefaelschten Antworten der Route und
# gefaelschten Docker-Netzadressen.
run_client_ip_smoke() (
  NEXTAUTH_URL="https://kanzlei.example.de/"
  PORTAL_PUBLIC_URL="https://mandanten.example.de"
  TRUST_PROXY_REQUIRED="${SMOKE_TRUST:-true}"
  TRUST_PROXY_HOPS=1
  DEPLOYMENT_METHOD="${SMOKE_METHOD:-standard}"
  sleep() { :; }
  curl() {
    printf 'curl %s\n' "$*" >>"$SMOKE_CALLS"
    if [[ "$SMOKE_BODY" == FAIL || ( "${SMOKE_PORTAL:-}" == FAIL && "$*" == *mandanten.example.de* ) ]]; then
      printf 'curl: (7) Failed to connect to kanzlei.example.de port 443\n' >&2
      return 7
    fi
    [[ "$*" == *"-o /dev/null"* ]] || printf '%s' "$SMOKE_BODY"
  }
  docker() {
    printf 'docker %s\n' "$*" >>"$SMOKE_CALLS"
    [[ "${SMOKE_DOCKER_FAIL:-0}" == "0" ]] || return 1
    case "${!#}" in
      taxtronik-app) printf '172.18.0.1\n172.18.0.4\nfd00:18::1\nfd00:18::4\n' ;;
      taxtronik-portal) printf '172.18.0.1\n172.18.0.5\n\n\n' ;;
      taxtronik-traefik) printf '172.18.0.1\n172.18.0.9\n\n\n' ;;
      *) return 1 ;;
    esac
  }
  smoke_client_ip
)

test_client_ip_smoke_verdicts() {
  local out="$TMP_DIR/client-ip-smoke.out" calls="$TMP_DIR/client-ip-smoke.calls"
  export SMOKE_CALLS="$calls"
  smoke() { : >"$calls"; SMOKE_BODY="$1" run_client_ip_smoke >"$out" 2>&1; }

  : >"$calls"
  SMOKE_TRUST=false SMOKE_BODY='{"clientIp":null}' run_client_ip_smoke >"$out" 2>&1 || \
    test_fail "smoke ran without TRUST_PROXY_REQUIRED=true"
  assert_file_equals "$calls" "curl -fsS --max-time 10 -o /dev/null https://mandanten.example.de/api/live"
  assert_not_exists_or_empty "$out"
  # Der eigene Reverse-Proxy leitet die Portaladresse noch an den Kanzleiprozess,
  # der dort mit 404 antwortet.
  SMOKE_TRUST=false SMOKE_PORTAL=FAIL SMOKE_BODY='{"clientIp":null}' run_client_ip_smoke >"$out" 2>&1 || \
    test_fail "an unreachable portal address blocked the default without proxy trust"
  assert_contains "$out" "Der Reverse-Proxy muss PORTAL_PUBLIC_URL an 127.0.0.1:3001 leiten"
  if SMOKE_PORTAL=FAIL smoke '{"clientIp":"203.0.113.9"}'; then test_fail "an unreachable portal address passed the smoke"; fi
  assert_contains "$out" "https://mandanten.example.de/api/health/client-ip ist ueber den oeffentlichen Pfad nicht erreichbar"
  assert_contains "$out" "Der Reverse-Proxy muss PORTAL_PUBLIC_URL an 127.0.0.1:3001 leiten"

  smoke '{"clientIp":"203.0.113.9"}' || { cat "$out" >&2; test_fail "a real client IP failed the smoke"; }
  assert_contains "$calls" "curl -fsS --max-time 10 https://kanzlei.example.de/api/health/client-ip"
  assert_contains "$calls" "curl -fsS --max-time 10 https://mandanten.example.de/api/health/client-ip"
  assert_contains "$out" "Die App ermittelt 203.0.113.9"

  if smoke '{"clientIp":null}'; then test_fail "an empty client IP passed the smoke"; fi
  assert_contains "$out" "keine Client-IP"

  if smoke '{"clientIp":"172.18.0.1"}'; then test_fail "the Docker gateway passed as client IP"; fi
  assert_contains "$out" "172.18.0.1, die Adresse des Proxys bzw. Docker-Netzes"
  if smoke '{"clientIp":"fd00:18::4"}'; then test_fail "the app's own IPv6 address passed as client IP"; fi
  if smoke '{"clientIp":"172.18.0.5"}'; then test_fail "the portal container's address passed as client IP"; fi

  # Die Adresse des verwalteten Traefik zaehlt nur auf dem Traefik-Pfad.
  smoke '{"clientIp":"172.18.0.9"}' || { cat "$out" >&2; test_fail "standard path rejected a foreign address"; }
  if SMOKE_METHOD=traefik smoke '{"clientIp":"172.18.0.9"}'; then
    test_fail "the managed Traefik address passed as client IP"
  fi
  assert_contains "$out" "Adresse des Proxys bzw. Docker-Netzes"

  if smoke FAIL; then test_fail "an unreachable public path passed the smoke"; fi
  assert_contains "$out" "nicht erreichbar"
  assert_contains "$out" "Failed to connect"
  [[ "$(grep -c '^curl ' "$calls")" == "6" ]] || test_fail "smoke did not retry the public path"

  if smoke 'kein JSON'; then test_fail "an invalid response passed the smoke"; fi
  assert_contains "$out" "ungueltige Antwort"
  if smoke '{"status":"ok"}'; then test_fail "a response without clientIp passed the smoke"; fi
  assert_contains "$out" "ungueltige Antwort"

  if SMOKE_DOCKER_FAIL=1 smoke '{"clientIp":"203.0.113.9"}'; then
    test_fail "smoke passed without the proxy/container addresses"
  fi
  assert_contains "$out" "Netzadressen von App/Proxy nicht ermittelbar"
  pass "client IP smoke fails for an empty, proxy or container address and for unverifiable answers"
}

test_deploy_provisions_managed_n8n_in_acp() {
  local out="$TMP_DIR/n8n-acp-provision.out"
  (
    ROOT="$TMP_DIR"
    N8N_HOST=n8n.example.de
    werkzeug() { printf 'werkzeug %s\n' "$*"; }
    ensure_managed_n8n_connection
  ) >"$out"
  assert_contains "$out" "werkzeug -e N8N_HOST -e N8N_WEBHOOK_URL -e TENANT_SLUG -- node dist/werkzeug/provision-n8n.js"

  : >"$out"
  (
    ROOT="$TMP_DIR"
    N8N_HOST=""
    werkzeug() { test_fail "n8n provisioning ran without n8n"; }
    ensure_managed_n8n_connection
  ) >"$out"
  [[ ! -s "$out" ]] || test_fail "disabled n8n provisioning produced unexpected output"
  pass "deploy provisions managed n8n ACP defaults only when n8n is configured"
}

test_one_click_blank_host_guard_rejects_existing_containers() {
  local out="$TMP_DIR/blank-host-guard.out"
  if (
    STATE="$TMP_DIR/no-state"
    MIGRATION_PENDING="$TMP_DIR/no-migration"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/no-restore"
    uname() { printf 'Linux\n'; }
    ss() { :; }
    getent() { :; }
    docker() { printf 'existing-container-id\n'; }
    assert_blank_host_for_traefik
  ) >"$out" 2>&1; then
    test_fail "one-click blank-host guard accepted existing Docker containers"
  fi
  assert_contains "$out" "komplett leere Maschine"
  pass "one-click path refuses non-empty Docker hosts"
}

test_one_click_blank_host_guard_rejects_unreachable_docker() {
  local out="$TMP_DIR/blank-host-docker.out"
  if (
    STATE="$TMP_DIR/no-state"
    MIGRATION_PENDING="$TMP_DIR/no-migration"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/no-restore"
    uname() { printf 'Linux\n'; }
    ss() { :; }
    getent() { :; }
    docker() { return 1; }
    assert_blank_host_for_traefik
  ) >"$out" 2>&1; then
    test_fail "one-click blank-host guard accepted an unreachable Docker daemon"
  fi
  assert_contains "$out" "Daemon nicht erreichbar"
  pass "one-click path fails closed when Docker emptiness cannot be proven"
}

test_one_click_blank_host_allows_missing_docker_for_deferred_install() {
  local docker_root="$TMP_DIR/empty-docker-root"
  mkdir -p "$docker_root"
  (
    STATE="$TMP_DIR/no-state"
    MIGRATION_PENDING="$TMP_DIR/no-migration"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/no-restore"
    TAXTRONIK_DOCKER_DATA_ROOT="$docker_root"
    uname() { printf 'Linux\n'; }
    docker_cli_available() { return 1; }
    ss() { :; }
    assert_blank_host_for_traefik
  ) || test_fail "blank one-click host without Docker was rejected before confirmed installation"
  pass "one-click defers missing Docker installation until after confirmation"
}

test_source_channel_derives_version_from_checkout_without_semver() {
  local expected actual
  expected="source-$(git -C "$REPO_ROOT" rev-parse --short=12 HEAD)"
  actual="$({
    ROOT="$REPO_ROOT"
    source_version_for_checkout
  })"
  [[ "$actual" == "$expected" ]] || test_fail "source version was not derived from HEAD"

  (
    ROOT="$REPO_ROOT"
    NODE_ENV=development
    TAXTRONIK_DEPLOY_CHANNEL=source
    TAXTRONIK_IMAGE_PREFIX=taxtronik
    prepare_source_version_for_checkout
    require_release_version
    [[ "$TAXTRONIK_VERSION" == "$expected" ]]
  ) || test_fail "source channel unexpectedly required a SemVer"
  pass "source channel uses an automatic commit identity instead of asking for SemVer"
}

# Ohne gueltigen HEAD-Commit bricht die Source-Kennung sofort ab. Frueher
# maskierte `export VAR="$(...)"` den Fehler: TAXTRONIK_VERSION wurde leer
# exportiert, und der Ablauf lief bis zum naechsten Gate weiter (SC2155).
test_source_version_without_head_stops_immediately() {
  local out="$TMP_DIR/source-version-no-head.out" checkout="$TMP_DIR/source-version-no-head" status=0
  mkdir -p "$checkout"
  GIT_CEILING_DIRECTORIES="$TMP_DIR" bash -c 'set -euo pipefail
    source "$1"
    ROOT="$2"
    NODE_ENV=development
    TAXTRONIK_DEPLOY_CHANNEL=source
    prepare_source_version_for_checkout
    printf "weitergelaufen: TAXTRONIK_VERSION=%s\n" "${TAXTRONIK_VERSION:-}"' \
    _ "$REPO_ROOT/scripts/ops-lib.sh" "$checkout" >"$out" 2>&1 || status=$?
  (( status != 0 )) || test_fail "source version without a valid HEAD was exported as an empty value"
  assert_contains "$out" "Source-Deployment braucht einen gueltigen Git-Checkout mit HEAD-Commit."
  assert_not_contains "$out" "weitergelaufen"
  pass "source version without a valid HEAD stops at once instead of exporting an empty version"
}

test_deployment_channel_is_explicit_with_legacy_prefix_fallback() {
  (
    TAXTRONIK_DEPLOY_CHANNEL=source
    TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik
    ! images_from_registry
  ) || test_fail "explicit source channel was overridden by the image prefix"
  (
    TAXTRONIK_DEPLOY_CHANNEL=release
    TAXTRONIK_IMAGE_PREFIX=taxtronik
    images_from_registry
  ) || test_fail "explicit release channel was overridden by the image prefix"
  pass "deployment channel is explicit instead of being hidden in an image-prefix heuristic"
}

# Ohne Terminal fragt deploy nichts ab. Der Hinweis auf den Kanalwechsel per update half dort nicht.
test_deploy_without_terminal_and_env_names_the_initial_setup() {
  local root="$TMP_DIR/ohne-env" out="$TMP_DIR/ohne-env.out"
  mkdir -p "$root"
  ohne_env() (
    unset NODE_ENV TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX TAXTRONIK_VERSION
    ENVFILE="$root/.env" STATE="$root/.taxtronik.state"
    ensure_node_for_env() { :; }
    ensure_bootstrap_host_requirements() { printf 'installiert\n'; }
    cmd_deploy
  ) </dev/null >"$out" 2>&1
  if ohne_env; then test_fail "deploy ran without .env and without a terminal"; fi
  assert_contains "$out" ".env fehlt"
  assert_contains "$out" "./taxtronik config"
  assert_contains "$out" "Terminal"
  assert_not_contains "$out" "./taxtronik update"
  assert_not_contains "$out" "installiert"
  # Eine verlorene .env ist keine Erstinstallation.
  : >"$root/.taxtronik.state"
  if ohne_env; then test_fail "deploy ran without the .env of an existing installation"; fi
  assert_contains "$out" "aus dem Backup wiederherstellen"
  assert_not_contains "$out" "./taxtronik config"
  [[ ! -e "$root/.env" ]] || test_fail "refused deploy left a .env"
  pass "deploy without terminal and .env names the initial setup"
}

test_cli_presents_deploy_as_primary_path() {
  local cli="$REPO_ROOT/taxtronik" source="$OPS_SOURCES" help="$TMP_DIR/cli-help.out"
  bash "$cli" >"$help"
  assert_before "$help" "./taxtronik deploy" "./taxtronik bootstrap"
  assert_contains "$help" "./taxtronik config"
  assert_contains "$source" "Aktueller Git-Stand"
  assert_not_contains "$source" "Freigegebene TaxTronik-Version"
  assert_not_contains "$source" "Basisdomain"
  assert_not_contains "$source" "Domain-Stamm"
  assert_not_contains "$source" "Oeffentliche Server-IP"
  assert_contains "$source" "Kanzlei-/Mitarbeiterportal (vollstaendige Domain"
  assert_contains "$source" "Mandantenportal (vollstaendige Domain"
  assert_contains "$source" "n8n-Administration (vollstaendige Domain"
  pass "CLI leads with deploy and limits the SemVer prompt to an explicit release choice"
}

test_bootstrap_installs_one_click_requirements_after_configuration() {
  local steps="$TMP_DIR/bootstrap-host-requirements.steps"
  : >"$steps"
  (
    deployment_method() { printf 'traefik'; }
    assert_blank_host_for_traefik() { printf 'blank-check\n' >>"$steps"; }
    install_one_click_host_requirements() { printf 'host-install\n' >>"$steps"; }
    ensure_bootstrap_host_requirements
  )
  assert_file_equals "$steps" $'blank-check\nhost-install'

  : >"$steps"
  (
    TAXTRONIK_DEPLOY_CHANNEL=release
    configure_initial_deployment_interactive() { printf 'configure\n' >>"$steps"; }
    ensure_bootstrap_host_requirements() { printf 'host-requirements\n' >>"$steps"; }
    prepare_env_interactive() { printf 'env\n' >>"$steps"; }
    _deploy_core() { printf 'deploy\n' >>"$steps"; }
    image_tag() { printf '1.2.3'; }
    cmd_deploy
  ) >/dev/null
  assert_before "$steps" "configure" "host-requirements"
  assert_before "$steps" "host-requirements" "env"
  assert_before "$steps" "env" "deploy"
  local alias_out="$TMP_DIR/bootstrap-alias.out"
  (
    cmd_deploy() { printf 'delegated\n'; }
    cmd_bootstrap
  ) >"$alias_out" 2>&1
  assert_contains "$alias_out" "Kompatibilitaetsalias"
  assert_contains "$alias_out" "delegated"
  pass "deploy is the complete primary path and bootstrap only delegates as a legacy alias"
}

test_existing_one_click_deploy_does_not_reapply_blank_host_gate() {
  local state_file="$TMP_DIR/existing-one-click.state"
  : >"$state_file"
  (
    STATE="$state_file"
    deployment_method() { printf 'traefik'; }
    require_cmd() { :; }
    node_version_supported() { return 0; }
    docker() { return 0; }
    assert_blank_host_for_traefik() { return 91; }
    install_one_click_host_requirements() { return 92; }
    ensure_bootstrap_host_requirements
  ) || test_fail "existing one-click deployment was treated as a blank-host installation"
  pass "existing one-click deployments reuse verified prerequisites without rerunning the blank-host installer"
}

test_interrupted_one_click_deploy_resumes_only_owned_containers() {
  local env_file="$TMP_DIR/interrupted-one-click.env" marker="$TMP_DIR/interrupted-one-click.pending"
  local steps="$TMP_DIR/interrupted-one-click.steps"
  printf 'DEPLOYMENT_METHOD=traefik\n' >"$env_file"
  : >"$steps"
  (
    ENVFILE="$env_file"
    INSTALL_PENDING="$marker"
    STATE="$TMP_DIR/no-completed-state"
    MIGRATION_PENDING="$TMP_DIR/no-migration-state"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/no-restore-state"
    deployment_method() { printf 'traefik'; }
    docker_cli_available() { return 0; }
    _compose_project_name() { printf 'compose'; }
    one_click_public_ports_in_use() { return 1; }
    docker() {
      if [[ "$1 ${2:-}" == "ps -aq" ]]; then
        printf 'postgres-id\nredis-id\n'
      elif [[ "$*" == *'{{.Name}}'* && "${!#}" == "postgres-id" ]]; then
        printf '/taxtronik-postgres\n'
      elif [[ "$*" == *'{{.Name}}'* && "${!#}" == "redis-id" ]]; then
        printf '/taxtronik-redis\n'
      elif [[ "$*" == *'com.docker.compose.project'* ]]; then
        printf 'compose\n'
      else
        return 1
      fi
    }
    assert_blank_host_for_traefik() { test_fail "resume path reran the blank-host guard"; }
    install_one_click_host_requirements() { printf 'host-ready\n' >>"$steps"; }
    ensure_bootstrap_host_requirements
    printf 'source_version=source-old\ntarget_version=source-new\n' >"$MIGRATION_PENDING"
    ensure_bootstrap_host_requirements
  )
  assert_file_equals "$steps" $'host-ready\nhost-ready'
  assert_key_equals "$marker" method traefik
  pass "interrupted one-click deploy resumes owned containers before and during migration recovery"
}

test_interrupted_one_click_deploy_still_rejects_foreign_containers() {
  local env_file="$TMP_DIR/interrupted-foreign.env" out="$TMP_DIR/interrupted-foreign.out"
  printf 'DEPLOYMENT_METHOD=traefik\n' >"$env_file"
  if (
    ENVFILE="$env_file"
    INSTALL_PENDING="$TMP_DIR/interrupted-foreign.pending"
    STATE="$TMP_DIR/interrupted-foreign.no-completed-state"
    MIGRATION_PENDING="$TMP_DIR/interrupted-foreign.no-migration-state"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/interrupted-foreign.no-restore-state"
    uname() { printf 'Linux\n'; }
    deployment_method() { printf 'traefik'; }
    docker_cli_available() { return 0; }
    one_click_public_ports_in_use() { return 1; }
    _compose_project_name() { printf 'compose'; }
    docker() {
      if [[ "$1 ${2:-}" == "ps -aq" ]]; then printf 'foreign-id\n'
      elif [[ "$*" == *'{{.Name}}'* ]]; then printf '/customer-container\n'
      else return 1
      fi
    }
    install_one_click_host_requirements() { test_fail "foreign-container path changed the host"; }
    ensure_bootstrap_host_requirements
  ) >"$out" 2>&1; then
    test_fail "interrupted one-click path accepted a foreign container"
  fi
  assert_contains "$out" "Docker enthaelt bereits Container"
  pass "interrupted one-click deploy keeps foreign containers fail-closed"
}

test_one_click_runtime_install_contract_is_pinned_and_official() {
  local source="$OPS_SOURCES"
  [[ "$HOST_NODE_VERSION" =~ ^24\.[0-9]+\.[0-9]+$ ]] || test_fail "managed Node version is not pinned to Node 24"
  # CI (node-version-file) und Host-Setup muessen dieselbe exakte Node-Version nutzen.
  [[ "$HOST_NODE_VERSION" == "$(tr -d '[:space:]' < "$REPO_ROOT/.nvmrc")" ]] || \
    test_fail "managed Node version drifted from .nvmrc"
  [[ "$HOST_NODE_LINUX_X64_SHA256" =~ ^[0-9a-f]{64}$ ]] || test_fail "Node x64 SHA-256 is not pinned"
  [[ "$HOST_NODE_LINUX_ARM64_SHA256" =~ ^[0-9a-f]{64}$ ]] || test_fail "Node arm64 SHA-256 is not pinned"
  assert_contains "$source" 'https://download.docker.com/linux/${os_id}/gpg'
  assert_contains "$source" 'https://nodejs.org/download/release/v${HOST_NODE_VERSION}/node-v${HOST_NODE_VERSION}-linux-${platform}.tar.xz'
  assert_not_contains "$source" 'curl | sh'
  # ADR 0018: Die Operator-CLI braucht auf dem Host nur node, keine npm-Pakete.
  if grep -nE '(^|[^[:alnum:]_])(pnpm|corepack|npx?|tsx|node_modules)([^[:alnum:]_:]|$)' "$REPO_ROOT"/scripts/ops-lib.sh \
    "$REPO_ROOT"/scripts/ops/*.sh "$REPO_ROOT/taxtronik" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#'; then
    test_fail "the operator CLI uses npm tooling on the host"
  fi
  pass "one-click installs only pinned Node and the official Docker repository; the operator CLI needs no npm tooling"
}

# S-04-Nacharbeit: Der 1-Klick-Installer (nur Debian/Ubuntu per apt) bringt
# ssh-keygen aus openssh-client mit und prueft es nach der Installation wie
# git und curl.
test_one_click_installs_openssh_client() {
  local bin="$TMP_DIR/one-click-base-bin" calls="$TMP_DIR/one-click-base.calls"
  local out="$TMP_DIR/one-click-base.out" cmd
  mkdir -p "$bin"
  for cmd in curl git tar xz sha256sum getent ss openssl flock; do
    printf '#!/bin/sh\nexit 0\n' >"$bin/$cmd"
    chmod +x "$bin/$cmd"
  done
  ln -sf "$(command -v date)" "$bin/date"
  base_packages() (
    PATH="$bin"
    apt-get() { printf 'apt-get %s\n' "$*" >>"$calls"; }
    install_one_click_base_packages
  )

  : >"$calls"
  base_packages >"$out" 2>&1 || { cat "$out" >&2; test_fail "base package installation failed"; }
  assert_contains "$out" "Fehlende Host-Basispakete installieren: ssh-keygen"
  assert_contains "$calls" "apt-get install -y ca-certificates curl git tar xz-utils coreutils libc-bin iproute2 openssl util-linux openssh-client"

  printf '#!/bin/sh\nexit 0\n' >"$bin/ssh-keygen"
  chmod +x "$bin/ssh-keygen"
  : >"$calls"
  base_packages >"$out" 2>&1 || { cat "$out" >&2; test_fail "complete host was not accepted"; }
  assert_not_exists_or_empty "$calls"

  : >"$calls"
  (
    require_root_for_one_click() { :; }
    install_one_click_base_packages() { :; }
    install_one_click_docker() { :; }
    install_one_click_node() { :; }
    require_cmd() { printf 'require %s\n' "$1" >>"$calls"; }
    install_one_click_host_requirements
  ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "one-click host requirements failed"; }
  assert_contains "$calls" "require ssh-keygen"
  pass "one-click installer installs openssh-client and verifies ssh-keygen"
}

test_one_click_replaces_incomplete_docker_only_after_blank_host_gate() {
  local steps="$TMP_DIR/docker-toolchain.steps"
  : >"$steps"
  (
    deployment_method() { printf 'traefik'; }
    assert_blank_host_for_traefik() { printf 'blank-check\n' >>"$steps"; }
    install_one_click_base_packages() { printf 'base-packages\n' >>"$steps"; }
    install_one_click_node() { printf 'node\n' >>"$steps"; }
    require_root_for_one_click() { :; }
    require_cmd() { :; }
    configure_official_docker_apt_repository() { printf 'docker-repository\n' >>"$steps"; }
    remove_conflicting_docker_packages_on_blank_host() { printf 'replace-incomplete-docker\n' >>"$steps"; }
    start_docker_daemon() { printf 'start-docker\n' >>"$steps"; }
    apt-get() { printf 'apt %s\n' "$*" >>"$steps"; }
    local ready_calls=0
    docker_one_click_toolchain_ready() {
      ready_calls=$((ready_calls + 1))
      (( ready_calls >= 2 ))
    }
    ensure_bootstrap_host_requirements
  )
  assert_before "$steps" "blank-check" "docker-repository"
  assert_before "$steps" "docker-repository" "replace-incomplete-docker"
  assert_before "$steps" "replace-incomplete-docker" "start-docker"
  assert_contains "$steps" "apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"
  pass "one-click replaces incomplete Docker only behind the blank-host confirmation gate"
}

# Node liest und schreibt die .env. Auf einem leeren Host fehlt es noch, wenn der
# Assistent seine Antworten speichert oder eine mitgebrachte .env gelesen wird.
test_first_install_gets_node_before_the_first_env_access() {
  local dir="$TMP_DIR/ohne-node" steps="$TMP_DIR/ohne-node.steps" out="$TMP_DIR/ohne-node.out" fall soll
  mkdir -p "$dir"
  cp "$REPO_ROOT/.env.example" "$dir/.env.example"
  # <Weg>|<mitgebrachte .env>|<Installations-State>|<Schritte>
  while IFS='|' read -r weg mitgebracht state soll; do
    fall="weg=$weg env=$mitgebracht state=$state"
    rm -f "$dir/.env" "$dir/state"; : >"$steps"
    [[ -z "$mitgebracht" ]] || printf 'DEPLOYMENT_METHOD=%s\n' "$mitgebracht" >"$dir/.env"
    [[ -z "$state" ]] || : >"$dir/state"
    (
      ROOT="$dir" ENVFILE="$dir/.env" STATE="$dir/state"
      node() { return 127; }
      require_root_for_one_click() { :; }
      one_click_partial_install_can_resume() { return 1; }
      assert_blank_host_for_traefik() { printf 'leer ' >>"$steps"; }
      install_one_click_base_packages() { printf 'pakete ' >>"$steps"; }
      install_one_click_node() { printf 'node ' >>"$steps"; unset -f node; }
      ensure_node_for_env "$weg"
      [[ -n "$mitgebracht" ]] || env_neu_anlegen
      get_env DEPLOYMENT_METHOD >>"$steps"
    ) >"$out" 2>&1 || printf 'abgelehnt\n' >>"$steps"
    [[ "$(<"$steps")" == "$soll" ]] || { cat "$out" >&2; test_fail "$fall: $(<"$steps")"; }
  done <<'EOF'
traefik|||leer pakete node standard
|traefik||leer pakete node traefik
|traefik|1|abgelehnt
|standard||abgelehnt
standard|||abgelehnt
EOF
  assert_contains "$out" "braucht Node.js >=24.11.0 <25"
  [[ ! -e "$dir/.env" ]] || test_fail "a refused setup leaves a .env behind"
  pass "a first install gets Node before the first .env access, other hosts are refused with the version"
}

test_traefik_dynamic_route_and_compose_contract_are_socketless() {
  local env_file="$TMP_DIR/traefik-render.env" dynamic="$TMP_DIR/traefik-dynamic.yml"
  {
    printf 'DEPLOYMENT_METHOD=traefik\n'
    printf 'NEXTAUTH_URL=https://staff.example.de\n'
    printf 'PORTAL_PUBLIC_URL=https://portal.example.de\n'
    printf 'N8N_HOST=n8n.example.de\n'
    printf 'TRAEFIK_ACME_EMAIL=admin@example.de\n'
  } >"$env_file"
  (
    ENVFILE="$env_file"
    TRAEFIK_DYNAMIC="$dynamic"
    unset DEPLOYMENT_METHOD NEXTAUTH_URL PORTAL_PUBLIC_URL N8N_HOST TRAEFIK_ACME_EMAIL
    render_traefik_dynamic_config
  )
  assert_contains "$dynamic" 'rule: "Host(`staff.example.de`)"'
  assert_contains "$dynamic" 'rule: "Host(`portal.example.de`)"'
  assert_contains "$dynamic" 'rule: "Host(`n8n.example.de`)"'
  assert_contains "$dynamic" 'maxRequestBodyBytes: 1048576'
  assert_contains "$dynamic" 'maxRequestBodyBytes: 27262976'
  assert_contains "$dynamic" 'middlewares: [taxtronik-anfragen, taxtronik-inhalt]'
  assert_contains "$dynamic" 'middlewares: [taxtronik-upload-absender, taxtronik-upload]'
  assert_contains "$dynamic" 'url: "http://app:3000"'
  assert_contains "$dynamic" 'url: "http://n8n:5678"'
  # Traefik liest die Datei als root ohne DAC_OVERRIDE.
  [[ "$(file_mode "$dynamic")" == "644" ]] || test_fail "Traefik cannot read its dynamic config"

  local bad_env="$TMP_DIR/traefik-shared-n8n.env" bad_out="$TMP_DIR/traefik-shared-n8n.out"
  cp "$env_file" "$bad_env"
  set_env_file_value "$bad_env" N8N_HOST portal.example.de
  if (
    ENVFILE="$bad_env"
    TRAEFIK_DYNAMIC="$TMP_DIR/traefik-shared-n8n.yml"
    unset DEPLOYMENT_METHOD NEXTAUTH_URL PORTAL_PUBLIC_URL N8N_HOST TRAEFIK_ACME_EMAIL
    render_traefik_dynamic_config
  ) >"$bad_out" 2>&1; then
    test_fail "Traefik accepted n8n on an application domain"
  fi
  assert_contains "$bad_out" "drei getrennte Domains"

  local overlay="$REPO_ROOT/infra/compose/docker-compose.traefik.yml"
  grep -Eq '^[[:space:]]*image:[[:space:]]+traefik:v3\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}[[:space:]]*$' "$overlay" ||
    test_fail "Traefik v3 requires a complete version and image digest"
  assert_contains "$overlay" "--providers.file.filename=/etc/traefik/dynamic.yml"
  assert_contains "$overlay" "--providers.file.watch=true"
  assert_contains "$overlay" "'0.0.0.0:80:80'"
  assert_contains "$overlay" "'0.0.0.0:443:443'"
  assert_contains "$overlay" "max-size: '10m'"
  assert_contains "$overlay" "max-file: '5'"
  # Groesse und Zeitlimits prueft scripts/tests/traefik-upload.test.mjs.
  assert_contains "$overlay" "/tmp:size=512m,mode=1777"
  assert_not_contains "$overlay" "docker.sock"
  assert_not_contains "$overlay" "providers.docker"
  pass "managed Traefik uses pinned socketless file-provider contract"
}

# Netztrennung: Beim ersten Update wechselt die Infrastruktur in eigene Netze, app,
# worker und n8n entstehen erst nach Build und Migration neu. Bis dahin muessen
# die laufenden Container Datenbank, Object-Store und Scanner erreichen.
test_start_infra_keeps_running_writers_connected() {
  local calls="$TMP_DIR/dienste-netz.calls"
  : >"$calls"
  (
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    docker() {
      printf 'docker %s\n' "$*" >>"$calls"
      [[ "$1" == inspect ]] || return 0
      case "$*" in
        *taxtronik-app) printf 'taxtronik ' ;;
        *taxtronik-worker) printf 'taxtronik taxtronik-dienste taxtronik-intern-dienste ' ;;
        *taxtronik-n8n) printf 'taxtronik ' ;;
      esac
    }
    start_infra
  ) >/dev/null
  assert_before "$calls" "compose --infra up -d" "docker network connect taxtronik-intern-dienste taxtronik-app"
  assert_contains "$calls" "docker network connect taxtronik-daten taxtronik-app"
  assert_contains "$calls" "docker network connect taxtronik-daten taxtronik-worker"
  assert_contains "$calls" "docker network connect taxtronik-intern-n8n taxtronik-n8n"
  assert_not_contains "$calls" "network connect taxtronik-intern-dienste taxtronik-worker"

  # Erstinstallation: noch kein Container, nichts zu verbinden.
  : >"$calls"
  (
    compose() { :; }
    docker() { printf 'docker %s\n' "$*" >>"$calls"; [[ "$1" != inspect ]]; }
    start_infra
  ) >/dev/null
  assert_not_contains "$calls" "network connect"

  # Ein Fehler beim Verbinden stoppt das Update nicht, wird aber gemeldet.
  local out="$TMP_DIR/dienste-netz.out"
  (
    compose() { :; }
    docker() { case "$1 $2" in "network inspect") : ;; inspect*) printf 'taxtronik ' ;; *) return 1 ;; esac; }
    start_infra
  ) >"$out" 2>&1 || test_fail "start_infra stopped on a failed network attach"
  assert_contains "$out" "Virenscan"
  pass "running writers keep reaching database, object store and ClamAV while the infrastructure moves to separate networks"
}

# Die alte App kennt die neuen Redis-Passwoerter nicht: Redis wechselt erst
# unmittelbar vor app und worker, auch beim Rollback in die Gegenrichtung.
test_redis_changes_only_together_with_the_writers() {
  local calls="$TMP_DIR/redis-wechsel.calls"
  : >"$calls"
  (
    compose() {
      printf 'compose %s\n' "$*" >>"$calls"
      if [[ "$*" == "--infra config --services" ]]; then printf 'postgres\nredis-portal\nredis\nseaweedfs\nclamav\n'; fi
    }
    docker() { return 1; }
    start_infra
  ) >/dev/null
  assert_file_equals "$calls" "compose --infra config --services
compose --infra up -d --no-recreate redis redis-portal
compose --infra up -d postgres seaweedfs clamav"
  pass "start_infra leaves a running Redis untouched until the writers are replaced"
}

# Strg+C, waehrend Compose einen Container neu erzeugt: Er bleibt als <ID>_<Name> liegen.
test_start_infra_raeumt_halb_erzeugte_container_weg() {
  local calls="$TMP_DIR/halb-erzeugt.calls"
  : >"$calls"
  (
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    docker() {
      case "$*" in
        "ps -aq --filter status=created --filter name=^[0-9a-f]{12}_taxtronik-") printf 'halb1\nhalb2\n' ;;
        rm*) printf 'docker %s\n' "$*" >>"$calls" ;;
        *) return 1 ;;
      esac
    }
    start_infra
  ) >/dev/null
  assert_before "$calls" "docker rm halb1 halb2" "compose --infra up -d"
  pass "start_infra removes containers left behind by an interrupted recreate"
}

test_doctor_reports_foreign_containers_in_the_data_network() {
  local out="$TMP_DIR/datennetz.out"
  datennetz() (
    _DOCTOR_WARNS=0
    docker() { if [[ "$*" == *'{{.Internal}}'* ]]; then printf '%s' "${INTERN:-true}"; else printf '%s' "$DATENNETZ_MITGLIEDER"; fi; }
    _doctor_datennetz
    printf 'warns=%s\n' "$_DOCTOR_WARNS"
  )
  DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-worker taxtronik-postgres taxtronik-redis taxtronik-seaweedfs " \
    datennetz >"$out"
  assert_contains "$out" "OK"
  assert_contains "$out" "warns=0"
  DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-n8n npm-proxy taxtronik-redis " datennetz >"$out"
  assert_contains "$out" "WARN"
  assert_contains "$out" "taxtronik-n8n npm-proxy"
  assert_contains "$out" "taxtronik-proxy"
  assert_contains "$out" "./taxtronik up -d"
  assert_contains "$out" "warns=1"
  # Dienste eines Profils erstellt `up -d` nicht neu; hier gilt nur dieser Weg.
  DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-eric-bridge " datennetz >"$out"
  assert_contains "$out" "./taxtronik compose --profile elster up -d eric-bridge"
  assert_not_contains "$out" "./taxtronik up -d"
  assert_not_contains "$out" "taxtronik-proxy"
  INTERN=false DATENNETZ_MITGLIEDER="taxtronik-app " datennetz >"$out"
  assert_contains "$out" "taxtronik-daten ist nicht internal"
  assert_contains "$out" "warns=6"
  # Das Portal hat eigene Netze; im Datennetz stuende es beim Redis der Kanzlei.
  DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-portal " datennetz >"$out"
  assert_contains "$out" "taxtronik-portal im Netz von Object-Store und Redis"
  # Kein laufender Stack bzw. internes Konfigurations-Gate: keine Zeile.
  DATENNETZ_MITGLIEDER="" datennetz >"$out"
  assert_not_contains "$out" "DATENNETZ"
  _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1 DATENNETZ_MITGLIEDER="npm-proxy " datennetz >"$out"
  assert_not_contains "$out" "DATENNETZ"
  pass "doctor names containers that share a network with object store and Redis"
}

# deploy und update rufen doctor nur als Konfigurations-Gate auf, also vor dem
# Containerwechsel und ohne Netzpruefung. Danach melden sie fremde Container.
test_deploy_and_update_report_foreign_containers_in_the_data_network() {
  local out="$TMP_DIR/datennetz-aktivierung.out" fn
  local -a steps=(load_env prepare_source_version_for_checkout preflight_common assert_production_env
    require_release_version assert_no_database_restore_pending prepare_release_contract
    start_infra wait_postgres_healthy sync_postgres_roles_from_env provide_images assert_app_env_schema
    provide_traefik_for_deploy provide_signal_for_deploy tcms_preflight_for_deploy provide_tcms_images
    provide_fibu_images backup_before_migrations run_migrations ensure_provisioned_interactive
    ensure_managed_n8n_connection start_tcms_for_deploy start_fibu_for_deploy start_signal_for_deploy
    start_apps_for_activation smoke_health smoke_public_frontend smoke_client_ip deploy_readiness
    prepare_env_interactive image_tag)
  activate_with() (
    local step
    for step in "${steps[@]}"; do eval "$step() { :; }"; done
    finalize_release_contract() { printf 'finalize\n'; }
    docker() {
      case "$*" in
        *'{{index .Labels'*' taxtronik') printf '%s %s' "$ALTES_NETZ" "$(wc -w <<<"$DATENNETZ_MITGLIEDER")" ;;
        *'{{index .Labels'*' taxtronik-n8n') printf 'n8n 0' ;;
        *'{{index .Labels'*' taxtronik-dienste') printf 'dienste 1' ;;
        'network rm '*) printf 'docker %s\n' "$*" >>"$entfernt" ;;
        *) printf '%s' "$DATENNETZ_MITGLIEDER" ;;
      esac
    }
    "$1" 2>&1
  )
  local ALTES_NETZ="" entfernt="$TMP_DIR/datennetz-entfernt.calls"
  for fn in _deploy_core continue_update_after_checkout; do
    DATENNETZ_MITGLIEDER="taxtronik-app npm-proxy taxtronik-redis " activate_with "$fn" >"$out" 2>&1 || \
      test_fail "$fn failed because of a foreign container"
    assert_before "$out" "finalize" "npm-proxy"
    assert_contains "$out" "taxtronik-proxy"
    DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-eric-bridge " activate_with "$fn" >"$out" 2>&1
    assert_contains "$out" "./taxtronik compose --profile elster up -d eric-bridge"
    DATENNETZ_MITGLIEDER="taxtronik-app taxtronik-redis " activate_with "$fn" >"$out" 2>&1
    assert_not_contains "$out" "taxtronik-proxy"
    rm -- "$entfernt"
    ALTES_NETZ=default DATENNETZ_MITGLIEDER="npm-proxy " activate_with "$fn" >"$out" 2>&1
    # Ein fremdes Netz gleichen Namens und ein noch belegtes bleiben, leere nicht.
    assert_file_equals "$entfernt" "docker network rm taxtronik-n8n"
    rm -- "$entfernt"
    ALTES_NETZ=default DATENNETZ_MITGLIEDER="" activate_with "$fn" >"$out" 2>&1
    assert_file_equals "$entfernt" "docker network rm taxtronik
docker network rm taxtronik-n8n"
    rm -- "$entfernt"
  done
  pass "deploy and update report foreign containers next to object store and Redis"
}

test_traefik_lifecycle_is_part_of_activation() {
  local calls="$TMP_DIR/traefik-lifecycle.calls"
  : >"$calls"
  (
    deployment_method() { printf 'traefik'; }
    assert_writer_start_authorized() { :; }
    run_backup_dir_init() { :; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    start_apps
    provide_traefik_for_deploy
  ) >/dev/null
  assert_contains "$calls" "compose up -d --force-recreate --no-deps app portal worker n8n n8n-runner lesedienst traefik"
  assert_contains "$calls" "compose pull traefik"
  pass "managed Traefik is pulled and activated with the application"
}

# `up --no-deps` startet abhaengige Dienste nicht mit. Ohne den Runner haengen
# Code-Nodes in n8n, nach einem Versionswechsel passt er nicht mehr zu n8n. Ohne
# den Lesedienst blieben fremde Dateien ungelesen.
test_start_apps_includes_the_n8n_runner_and_lesedienst_when_defined() {
  local calls="$TMP_DIR/n8n-runner-start.calls" old_app="$TMP_DIR/app-ohne-runner.yml"
  start_with_app_file() (
    APP="$1"; BASE="${2:-$BASE}"
    deployment_method() { printf 'standard'; }
    assert_writer_start_authorized() { :; }
    run_backup_dir_init() { :; }
    docker() { [[ "$1" != stop && "$1" != rm ]] || printf 'docker %s\n' "$*" >>"$calls"; return 1; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; return "${COMPOSE_RC:-0}"; }
    start_apps
  )
  : >"$calls"
  start_with_app_file "$APP" >/dev/null
  # Erst alle Images, dann der Worker, dann Redis: Ein Download waehrend des
  # Stillstands oder ein Worker, der ohne Redis auf seine Frist wartet, verlaengert
  # ihn um Minuten.
  assert_file_equals "$calls" "compose pull --policy missing redis redis-portal n8n n8n-runner
docker stop taxtronik-worker
compose --infra up -d --no-deps --wait redis redis-portal
compose up -d --force-recreate --no-deps app portal worker n8n n8n-runner lesedienst"

  # Rollback auf einen Stand vor beiden Diensten: Compose lehnte einen
  # unbekannten Dienst ab, und keine Anwendung startete.
  printf 'services:\n  app:\n    image: a\n  n8n:\n    image: n8nio/n8n:2.33.7\n' >"$old_app"
  : >"$calls"
  # Auch redis-portal kennt er nicht; der Container bliebe sonst mit dem alten Passwort stehen.
  start_with_app_file "$old_app" "$old_app" >/dev/null
  assert_file_equals "$calls" "compose pull --policy missing redis n8n
docker stop taxtronik-worker
docker rm -f taxtronik-redis-portal
compose --infra up -d --no-deps --wait redis
compose up -d --force-recreate --no-deps app worker n8n"

  # Ein gescheiterter Start bleibt ein Fehler, auch wenn `set -e` im Aufruf ruht.
  local rc=0
  COMPOSE_RC=7 start_with_app_file "$APP" >/dev/null || rc=$?
  [[ "$rc" == 7 ]] || test_fail "start_apps hid the compose failure (rc=$rc)"
  pass "application start includes the n8n task runner and the Lesedienst if the checkout defines them"
}

# Rueckweg ueber die Netztrennung: Der aeltere Stand stellt app, worker und n8n nur
# in das Netz taxtronik, die Infrastruktur bleibt in ihren Netzen. Ohne Verbindung
# fehlt die Datenbank, und jeder Rollback braeche ab.
test_start_apps_reconnects_writers_of_an_older_release() {
  local calls="$TMP_DIR/rollback-netz.calls"
  start_with_networks() (
    deployment_method() { printf 'standard'; }
    assert_writer_start_authorized() { :; }
    run_backup_dir_init() { :; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    docker() {
      printf 'docker %s\n' "$*" >>"$calls"
      case "$1 $2" in
        "network inspect") [[ "$DIENSTE_NETZ" == 1 ]] ;;
        "inspect --format") printf '%s ' "$APP_NETZE" ;;
      esac
    }
    start_apps
  )
  : >"$calls"
  DIENSTE_NETZ=1 APP_NETZE="taxtronik" start_with_networks >/dev/null
  assert_before "$calls" "compose up -d" "docker network connect taxtronik-intern-dienste taxtronik-app"
  assert_contains "$calls" "docker network connect taxtronik-intern-dienste taxtronik-worker"
  assert_contains "$calls" "docker network connect taxtronik-daten taxtronik-app"
  assert_contains "$calls" "docker network connect taxtronik-intern-n8n taxtronik-n8n"

  : >"$calls"
  DIENSTE_NETZ=1 APP_NETZE="taxtronik taxtronik-daten taxtronik-intern-dienste taxtronik-intern-n8n" start_with_networks >/dev/null
  assert_not_contains "$calls" "network connect"
  # Infrastruktur noch auf dem alten Stand: Das Netz gibt es nicht, ClamAV steht
  # im gemeinsamen Netz.
  : >"$calls"
  DIENSTE_NETZ=0 APP_NETZE="taxtronik" start_with_networks >/dev/null
  assert_not_contains "$calls" "network connect"
  pass "application containers of an older release reach database and ClamAV after a rollback"
}

test_full_backup_decrypt_requires_both_database_archives() {
  local root="$TMP_DIR/decrypt-required-dumps" payload sealed target sample main n8n volume
  payload="$root/payload"
  sealed="$root/sealed"
  mkdir -p "$payload/volumes" "$sealed"
  printf 'SYNTHETIC=true\n' >"$payload/.env"
  touch "$root/identity" "$root/public.pem"
  for volume in seaweedfs redis n8n; do
    tar -czf "$payload/volumes/$volume-data.tar.gz" -C "$payload" .env
  done
  # Diese Probe isoliert die Inhaltsprüfung nach Entschlüsselung. Der
  # produktive Pfad liest die Archivformaterkennung, führt den Dump nicht aus.
  # shellcheck disable=SC2317 # cmd_backup_decrypt ruft die Testdoubles auf.
  age() { cat -- "${!#}"; }
  # shellcheck disable=SC2317
  cmd_backup_verify() { :; }
  for sample in current minute documented no-main no-n8n empty-directory zero-bytes wrong-format stray-files; do
    target="$root/$sample"
    mkdir -p "$payload/database"
    main=taxtronik-20260510-030000-ffa012.sql.gz
    n8n='n8n-db-20260510T030000Z.dump'
    case "$sample" in
      minute) main=taxtronik-20260510-0300.sql.gz ;;
      documented) main=taxtronik-20260510-0300.dump ;;
    esac
    case "$sample" in
      no-main|empty-directory) ;;
      zero-bytes) : >"$payload/database/$main" ;;
      wrong-format) printf 'plaintext' >"$payload/database/$main" ;;
      stray-files) printf 'PGDMPfixture' >"$payload/database/taxtronik-readme.txt" ;;
      *) printf 'PGDMPfixture' >"$payload/database/$main" ;;
    esac
    case "$sample" in
      no-n8n|empty-directory) ;;
      *) printf 'PGDMPfixture' >"$payload/database/$n8n" ;;
    esac
    tar -cf "$sealed/full-backup.tar.age" -C "$payload" .
    if (cmd_backup_decrypt "$sealed" "$target" "$root/identity" "$root/public.pem") >"$root/log" 2>&1; then
      case "$sample" in
        current|minute|documented) cmp "$payload/database/$main" "$target/database/$main" ;;
        *) test_fail "accepted incomplete database backup: $sample" ;;
      esac
    else
      case "$sample" in current|minute|documented) test_fail "rejected valid archive names: $sample";; esac
      assert_contains "$root/log" "Dump"
    fi
    rm -f -- "$payload/database/$main" "$payload/database/$n8n" "$payload/database/taxtronik-readme.txt"
  done
  pass "decrypted full backups require both PostgreSQL dump files, including historic names"
}

test_full_backup_snapshots_managed_traefik_acme_volume() {
  local calls="$TMP_DIR/traefik-backup.calls"
  : >"$calls"
  (
    deployment_method() { printf 'traefik'; }
    container_named_volume() {
      case "$2" in
        /data) [[ "$1" == "taxtronik-seaweedfs" ]] && printf 'seaweed-volume' || printf 'redis-volume' ;;
        /home/node/.n8n) printf 'n8n-volume' ;;
        /letsencrypt) printf 'traefik-acme-volume' ;;
      esac
    }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    snapshot_named_volume() { printf 'snapshot %s %s\n' "$1" "$3" >>"$calls"; }
    restart_backup_infra() { printf 'restart infra\n' >>"$calls"; }
    run_cold_volume_snapshots "$TMP_DIR/traefik-backup"
  )
  assert_contains "$calls" "compose --infra stop seaweedfs redis"
  assert_contains "$calls" "compose stop traefik"
  assert_contains "$calls" "snapshot traefik-acme-volume traefik-acme.tar.gz"
  assert_contains "$calls" "restart infra"
  pass "full backup includes managed Traefik ACME state"
}

test_doctor_accepts_internal_risk_layer_without_fetch_allowlist() {
  local env_file="$TMP_DIR/risk.env" out="$TMP_DIR/doctor-risk.out"
  write_prod_env "$env_file"
  {
    printf 'SIGNAL_DEPLOYMENT=external\n'
    printf 'RISK_LAYER_URL=http://10.10.0.42:8000\n'
    printf 'RISK_LAYER_TOKEN=risk-layer-token-with-at-least-thirty-two-chars\n'
    printf 'RISK_LAYER_OPERATOR_TOKEN=operator-token-with-at-least-thirty-two-chars\n'
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || test_fail "doctor rejected trusted internal Risk-Layer URL"
  assert_contains "$out" "OK       RISK_LAYER             extern: http://10.10.0.42:8000"
  assert_not_contains "$out" "RISK_LAYER_OPERATOR_TOKEN"
  pass "doctor accepts internal Risk-Layer URL without INTERNAL_FETCH_HOSTS"
}

test_doctor_warns_for_missing_risk_layer_operator_token_without_failing() {
  local env_file="$TMP_DIR/risk-missing-operator.env" out="$TMP_DIR/doctor-risk-operator.out"
  local release_dir="$TMP_DIR/signal-release-read-only"
  mkdir -p "$release_dir/catalog" "$release_dir/corpus"
  : >"$release_dir/catalog/begriffe.yaml"
  : >"$release_dir/corpus/graph.sqlite"
  write_prod_env "$env_file"
  {
    printf 'RISK_LAYER_URL=http://risk-layer:8000\n'
    printf 'RISK_LAYER_TOKEN=risk-layer-token-with-at-least-thirty-two-chars\n'
    printf 'RISK_LAYER_FESTWISSEN_DIR=%s\n' "$release_dir"
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || test_fail "doctor hard-failed a legacy Risk-Layer config"
  assert_contains "$out" "RISK_LAYER_OPERATOR_TOKEN"
  assert_contains "$out" "Embedding-Steuerung bleibt read-only"
  pass "doctor warns for a missing Risk-Layer operator token without hard failure"
}

test_doctor_accepts_self_contained_managed_signal() {
  local env_file="$TMP_DIR/signal-managed.env" out="$TMP_DIR/doctor-signal-managed.out"
  write_prod_env "$env_file"
  {
    printf 'SIGNAL_DEPLOYMENT=managed\n'
    printf 'SIGNAL_DEPLOY_CHANNEL=image\n'
    printf 'SIGNAL_IMAGE=registry.example/taxtronik/signal:v1.2.3\n'
    printf 'RISK_LAYER_URL=http://risk-layer:8000\n'
    printf 'RISK_LAYER_TOKEN=risk-layer-token-with-at-least-thirty-two-chars\n'
    printf 'RISK_LAYER_OPERATOR_TOKEN=operator-token-with-at-least-thirty-two-chars\n'
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || test_fail "doctor rejected a self-contained managed Signal release"
  assert_contains "$out" "OK       SIGNAL_IMAGE"
  assert_not_contains "$out" "RISK_LAYER_FESTWISSEN_DIR"
  pass "doctor accepts managed Signal without a host release mount"
}

test_doctor_rejects_managed_signal_latest_image() {
  local env_file="$TMP_DIR/signal-latest.env" out="$TMP_DIR/doctor-signal-latest.out"
  write_prod_env "$env_file"
  {
    printf 'SIGNAL_DEPLOYMENT=managed\n'
    printf 'SIGNAL_DEPLOY_CHANNEL=image\n'
    printf 'SIGNAL_IMAGE=registry.example/taxtronik/signal:latest\n'
    printf 'RISK_LAYER_URL=http://risk-layer:8000\n'
    printf 'RISK_LAYER_TOKEN=risk-layer-token-with-at-least-thirty-two-chars\n'
    printf 'RISK_LAYER_OPERATOR_TOKEN=operator-token-with-at-least-thirty-two-chars\n'
  } >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted a mutable latest Signal image"
  fi
  assert_contains "$out" "SIGNAL_IMAGE"
  assert_contains "$out" "versionierten vX.Y.Z-Tag oder sha256-Digest"
  pass "doctor rejects mutable latest for managed Signal"
}

test_doctor_accepts_managed_signal_source_checkout() {
  local env_file="$TMP_DIR/risk-source.env" out="$TMP_DIR/doctor-risk-source.out"
  write_prod_env "$env_file"
  {
    printf 'SIGNAL_DEPLOYMENT=managed\n'
    printf 'SIGNAL_DEPLOY_CHANNEL=source\n'
    printf 'SIGNAL_IMAGE=\n'
    printf 'SIGNAL_GIT_URL=https://git.example/taxtronik/signal.git\n'
    printf 'SIGNAL_GIT_REF=main\n'
    printf 'SIGNAL_GIT_DIR=/opt/signal\n'
    printf 'RISK_LAYER_URL=http://risk-layer:8000\n'
    printf 'RISK_LAYER_TOKEN=risk-layer-token-with-at-least-thirty-two-chars\n'
    printf 'RISK_LAYER_OPERATOR_TOKEN=operator-token-with-at-least-thirty-two-chars\n'
  } >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected managed Signal source checkout"
  }
  assert_contains "$out" "OK       SIGNAL_SOURCE"
  assert_not_contains "$out" "FEHLT    SIGNAL_IMAGE"
  # Bestandswert main bleibt lauffaehig, wird aber als beweglich gemeldet.
  assert_contains "$out" "WARN     SIGNAL_GIT_REF         'main' ist beweglich"

  set_env_file_value "$env_file" SIGNAL_GIT_REF "$(printf 'a%.0s' {1..40})"
  run_doctor_with_env "$env_file" "$out" || {
    cat "$out" >&2
    test_fail "doctor rejected a Signal source checkout pinned to a commit"
  }
  assert_contains "$out" "OK       SIGNAL_GIT_REF         fester Commit aaaaaaaaaaaa"
  assert_not_contains "$out" "ist beweglich"

  set_env_file_value "$env_file" SIGNAL_GIT_REF refs/tags/v1.2.3
  run_doctor_with_env "$env_file" "$out" || test_fail "doctor rejected an explicit Signal tag ref"
  assert_contains "$out" "OK       SIGNAL_GIT_REF         refs/tags/v1.2.3 (Tag serverseitig schuetzen"

  set_env_file_value "$env_file" SIGNAL_GIT_REF ""
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted managed Signal source without an explicit Git ref"
  fi
  assert_contains "$out" "FEHLT    SIGNAL_GIT_REF         fehlt/ungueltig: vollstaendigen Commit-SHA"
  pass "doctor accepts managed Signal from a controlled Git checkout and flags moving refs"
}

test_signal_source_identifiers_are_shell_safe_and_secret_free() {
  valid_signal_git_url "https://git.example/taxtronik/signal.git" || test_fail "valid HTTPS Git URL rejected"
  valid_signal_git_url "git@git.example:taxtronik/signal.git" || test_fail "valid SSH Git URL rejected"
  if valid_signal_git_url "https://user:secret@git.example/signal.git" || \
     valid_signal_git_url "https://git.example/signal.git?token=secret"; then
    test_fail "Git URL with embedded credentials was accepted"
  fi
  valid_signal_git_ref "main" || test_fail "valid Signal branch rejected"
  valid_signal_git_ref "refs/tags/v1.2.3" || test_fail "valid Signal tag ref rejected"
  if valid_signal_git_ref "--upload-pack=evil" || valid_signal_git_ref "main@{1}" || valid_signal_git_ref "../main"; then
    test_fail "unsafe Signal Git ref was accepted"
  fi
  pass "Signal source identifiers reject credentials and unsafe refs"
}

test_doctor_rejects_signal_values_when_disabled() {
  local env_file="$TMP_DIR/risk-operator-only.env" out="$TMP_DIR/doctor-risk-operator-only.out"
  write_prod_env "$env_file"
  printf 'RISK_LAYER_OPERATOR_TOKEN=operator-token-with-at-least-thirty-two-chars\n' >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted an operator token without Risk-Layer base config"
  fi
  assert_contains "$out" "bei disabled muessen Signal-Werte leer sein"
  pass "doctor rejects Signal credentials while Signal is disabled"
}

test_configure_risk_layer_generates_operator_token() {
  local env_file="$TMP_DIR/risk-setup.env"
  : >"$env_file"
  (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT="managed"
    SIGNAL_DEPLOY_CHANNEL="image"
    SIGNAL_IMAGE="auto"
    SIGNAL_LLM_DIR="$TMP_DIR/managed-lifecycle-signal-llm"
    RISK_LAYER_URL=""
    RISK_LAYER_TOKEN="risk-layer-token-with-at-least-thirty-two-chars"
    RISK_LAYER_OPERATOR_TOKEN=""
    rand_b64() { printf 'generated-operator-token-with-at-least-32-chars'; }
    configure_risk_layer_interactive
  )
  assert_key_equals "$env_file" SIGNAL_DEPLOYMENT managed
  assert_key_equals "$env_file" SIGNAL_DEPLOY_CHANNEL image
  assert_key_equals "$env_file" SIGNAL_IMAGE auto
  assert_key_equals "$env_file" RISK_LAYER_URL "http://risk-layer:8000"
  assert_key_equals "$env_file" RISK_LAYER_OPERATOR_TOKEN "generated-operator-token-with-at-least-32-chars"
  assert_key_equals "$env_file" RISK_LAYER_LLM_BACKEND cpu
  assert_key_equals "$env_file" RISK_LAYER_LLM_TIMEOUT 900
  assert_key_equals "$env_file" RISK_LAYER_FESTWISSEN_DIR ""
  pass "managed Signal setup generates URL and separate secrets"
}

test_configure_external_risk_layer_stays_read_only_without_coordinated_token() {
  local env_file="$TMP_DIR/risk-external-setup.env"
  : >"$env_file"
  (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT="external"
    SIGNAL_DEPLOY_CHANNEL=""
    SIGNAL_IMAGE="auto"
    RISK_LAYER_URL="http://10.10.0.42:8000"
    RISK_LAYER_TOKEN="risk-layer-token-with-at-least-thirty-two-chars"
    RISK_LAYER_OPERATOR_TOKEN=""
    rand_b64() { test_fail "external Risk-Layer must not get a local-only operator secret"; }
    configure_risk_layer_interactive
  )
  assert_key_equals "$env_file" RISK_LAYER_OPERATOR_TOKEN ""
  assert_key_equals "$env_file" SIGNAL_DEPLOYMENT external
  assert_key_equals "$env_file" SIGNAL_IMAGE ""
  assert_key_equals "$env_file" SIGNAL_LLM_DIR ""
  assert_key_equals "$env_file" RISK_LAYER_LLM_BACKEND auto
  assert_key_equals "$env_file" RISK_LAYER_FESTWISSEN_DIR ""
  pass "external Risk-Layer remains read-only without a coordinated operator token"
}

test_managed_signal_requires_distinct_generated_tokens() {
  local env_file="$TMP_DIR/risk-colliding-generated-secrets.env"
  : >"$env_file"
  if (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT="managed"
    SIGNAL_DEPLOY_CHANNEL="image"
    SIGNAL_IMAGE="auto"
    SIGNAL_LLM_DIR="$TMP_DIR/managed-signal-llm"
    RISK_LAYER_URL=""
    RISK_LAYER_TOKEN="same-generated-secret-with-at-least-thirty-two-chars"
    RISK_LAYER_OPERATOR_TOKEN=""
    rand_b64() { printf 'same-generated-secret-with-at-least-thirty-two-chars'; }
    configure_risk_layer_interactive
  ) >/dev/null 2>&1; then
    test_fail "managed Signal accepted identical generated trust-boundary tokens"
  fi
  pass "managed Signal fails closed when separate secrets cannot be generated"
}

test_external_signal_lifecycle_never_touches_docker() {
  (
    SIGNAL_DEPLOYMENT="external"
    SIGNAL_DEPLOY_CHANNEL=""
    RISK_LAYER_URL="http://10.10.0.42:8000"
    compose() { test_fail "external Signal must never invoke compose: $*"; }
    docker() { test_fail "external Signal must never invoke docker: $*"; }
    provide_signal_for_deploy
    start_signal_for_deploy
  ) >/dev/null
  pass "external Signal is never installed, pulled or restarted by TaxTronik"
}

test_legacy_native_signal_is_inferred_as_external() {
  local mode
  mode="$({
    ENVFILE="$TMP_DIR/legacy-native-signal.no-env"
    SIGNAL_DEPLOYMENT=""
    RISK_LAYER_URL="http://10.10.0.42:8000"
    signal_deployment_mode
  })"
  [[ "$mode" == "external" ]] || test_fail "legacy native Signal was inferred as $mode"
  pass "an existing native Signal URL never grants TaxTronik lifecycle ownership"
}

test_managed_signal_lifecycle_uses_pinned_release() {
  local calls="$TMP_DIR/managed-signal-lifecycle.calls"
  : >"$calls"
  (
    SIGNAL_DEPLOYMENT="managed"
    SIGNAL_DEPLOY_CHANNEL="image"
    SIGNAL_IMAGE="auto"
    SIGNAL_LLM_DIR="$TMP_DIR/managed-lifecycle-signal-llm"
    RISK_LAYER_URL="http://risk-layer:8000"
    RISK_LAYER_TOKEN="risk-layer-token-with-at-least-thirty-two-chars"
    RISK_LAYER_OPERATOR_TOKEN="operator-token-with-at-least-thirty-two-chars"
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    docker() {
      printf 'docker %s\n' "$*" >>"$calls"
      [[ "${1:-}" == "inspect" ]] && printf '%s\n' "$SIGNAL_MANAGED_IMAGE_DEFAULT"
      return 0
    }
    provide_signal_for_deploy
    start_signal_for_deploy
  ) >/dev/null
  assert_contains "$calls" "compose --profile risk-layer pull risk-layer"
  assert_contains "$calls" "docker run --rm --entrypoint python $SIGNAL_MANAGED_IMAGE_DEFAULT"
  assert_contains "$calls" "qiskit"
  assert_contains "$calls" "qiskit_aer"
  assert_contains "$calls" "qiskit_ibm_runtime"
  assert_contains "$calls" "provision-signal-llm.py --output /managed-llm"
  assert_contains "$calls" "LD_LIBRARY_PATH=/usr/local/lib/python3.12/site-packages/torch/lib"
  assert_contains "$calls" "$TMP_DIR/managed-lifecycle-signal-llm:/managed-llm"
  assert_contains "$calls" "compose --profile risk-layer up -d --force-recreate --no-deps --wait --wait-timeout 300 risk-layer"
  pass "managed Signal validates quantum-capable self-contained releases before start"
}

test_signal_llm_validates_host_mount() {
  local base="$TMP_DIR/signal-llm-host" dir
  mkdir -p "$base/real"
  ln -s "$base/real" "$base/alias"
  : >"$base/file"
  validate_signal_llm_dir "$base/real/model/" || test_fail "valid operator path rejected"
  for dir in "$base/alias/model" "$ROOT/." "$ROOT/../$(basename "$ROOT")" "$base/file" /; do
    if validate_signal_llm_dir "$dir"; then test_fail "invalid Signal host directory accepted: $dir"; fi
  done
  pass "managed Signal validates the actual host mount including parent directories"
}

test_signal_healthcheck_recovers_artifacts_with_same_image() {
  local calls="$TMP_DIR/signal-health-rollback.calls"
  (
    SIGNAL_DEPLOYMENT="managed"
    SIGNAL_DEPLOY_CHANNEL="image"
    SIGNAL_IMAGE="$SIGNAL_MANAGED_IMAGE_DEFAULT"
    SIGNAL_LLM_DIR="$TMP_DIR/signal-health-rollback"
    local token
    token="$(printf '%064x:%064x' 1 2)"
    mkdir -p "$SIGNAL_LLM_DIR/.signal-llm.current"
    printf '%s\n' "$token" >"$SIGNAL_LLM_DIR/.signal-llm.current/.activation-pending"
    prepare_signal_managed_environment() { :; }
    run_signal_llm_installer() { printf 'installer %s\n' "$*" >>"$calls"; }
    docker() { printf '%s\n' "$SIGNAL_IMAGE"; }
    compose() {
      if [[ " $* " == *" up "* ]]; then
        printf 'start\n' >>"$calls"
        grep -q -- '--rollback' "$calls"
      fi
    }
    provision_signal_managed_llm "$SIGNAL_IMAGE"
    if start_signal_for_deploy; then test_fail "failed deployment returned success"; fi
    assert_contains "$calls" "--rollback $token"
    [[ "$(grep -c '^start$' "$calls")" == 2 ]] || test_fail "previous artifacts not restarted"
    # A successful healthcheck confirms the same durable receipt.
    compose() { return 0; }
    provision_signal_managed_llm "$SIGNAL_IMAGE"
    start_signal_for_deploy
    assert_contains "$calls" "--confirm $token"
  ) >/dev/null 2>&1 || return 1
  pass "managed Signal restores or confirms the matching artifacts after the compose healthcheck"
}

test_managed_signal_source_build_skips_registry_pull() {
  local env_file="$TMP_DIR/managed-signal-source.env" calls="$TMP_DIR/managed-signal-source.calls"
  : >"$env_file"; : >"$calls"
  (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT="managed"
    SIGNAL_DEPLOY_CHANNEL="source"
    SIGNAL_IMAGE=""
    SIGNAL_LLM_DIR="$TMP_DIR/managed-source-signal-llm"
    RISK_LAYER_URL="http://risk-layer:8000"
    build_signal_from_source() {
      printf 'source-build\n' >>"$calls"
      export SIGNAL_IMAGE="taxtronik/risk-layer-engine:source-1234567890ab"
    }
    verify_signal_managed_image() { printf 'verify %s %s\n' "$1" "$2" >>"$calls"; }
    compose() {
      [[ "$*" != *" pull "* && "$*" != *" pull" ]] || test_fail "source Signal invoked registry pull"
      printf 'compose %s\n' "$*" >>"$calls"
    }
    docker() {
      [[ "${1:-}" == "inspect" ]] && return 0
      printf 'docker %s\n' "$*" >>"$calls"
    }
    provide_signal_for_deploy
    start_signal_for_deploy
  ) >/dev/null
  assert_contains "$calls" "source-build"
  assert_contains "$calls" "verify taxtronik/risk-layer-engine:source-1234567890ab source"
  assert_contains "$calls" "compose --profile risk-layer up -d --force-recreate --no-deps --wait --wait-timeout 300 risk-layer"
  assert_key_equals "$env_file" SIGNAL_IMAGE taxtronik/risk-layer-engine:source-1234567890ab
  pass "managed Signal source channel builds locally and never pulls a registry image"
}

test_managed_signal_source_build_accepts_fresh_no_checkout_clone() {
  local origin="$TMP_DIR/signal-source-origin" checkout="$TMP_DIR/signal-source-checkout"
  local interrupted_checkout="$TMP_DIR/signal-source-interrupted-checkout"
  local build_root="$TMP_DIR/signal-source-build-root" out="$TMP_DIR/signal-source-dirty.out"
  mkdir -p "$origin/scripts" "$build_root"
  git -C "$origin" init -q -b main
  git -C "$origin" config user.name TaxTronik-Test
  git -C "$origin" config user.email test@taxtronik.invalid
  printf 'signal source\n' >"$origin/README.md"
  printf '#!/bin/sh\nexit 0\n' >"$origin/scripts/build-managed-image.sh"
  git -C "$origin" add README.md scripts/build-managed-image.sh
  git -C "$origin" commit -qm initial

  (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$checkout"
    SIGNAL_BUILD_MEMORY_LIMIT=3g
    SIGNAL_BUILD_MEMORY_RESERVE=1g
    SIGNAL_BUILD_CPUS=2
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    build_signal_from_source
    [[ "$SIGNAL_IMAGE" == taxtronik/risk-layer-engine:source-* ]] || \
      test_fail "fresh Signal source clone did not produce a commit-derived image"
  ) >/dev/null
  [[ -f "$checkout/README.md" ]] || test_fail "fresh Signal clone was not checked out"

  git clone -q --no-checkout "$origin" "$interrupted_checkout"
  (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$interrupted_checkout"
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    build_signal_from_source
  ) >/dev/null
  [[ -f "$interrupted_checkout/README.md" ]] || \
    test_fail "interrupted no-checkout Signal clone was not recovered"

  printf 'operator-owned file\n' >"$checkout/local-note.txt"
  if (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$checkout"
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    build_signal_from_source
  ) >"$out" 2>&1; then
    test_fail "managed Signal source build accepted an existing dirty checkout"
  fi
  assert_contains "$out" "Signal-Checkout enthaelt lokale Aenderungen"
  pass "managed Signal source build checks out fresh clones but preserves existing local work"
}

test_managed_signal_source_update_skips_unchanged_image_unless_requested() {
  local origin="$TMP_DIR/signal-cache-origin" checkout="$TMP_DIR/signal-cache-checkout"
  local build_root="$TMP_DIR/signal-cache-build-root" build_log="$TMP_DIR/signal-cache-build.log"
  local out="$TMP_DIR/signal-cache.out" origin_url sha target
  mkdir -p "$origin/scripts" "$build_root"
  git -C "$origin" init -q -b main
  git -C "$origin" config user.name TaxTronik-Test
  git -C "$origin" config user.email test@taxtronik.invalid
  printf 'signal source\n' >"$origin/README.md"
  cat >"$origin/scripts/build-managed-image.sh" <<EOF
#!/bin/sh
printf 'build %s\\n' "\$1" >>'$build_log'
EOF
  git -C "$origin" add README.md scripts/build-managed-image.sh
  git -C "$origin" commit -qm initial
  origin_url="$(git -C "$origin" rev-parse --show-toplevel)"
  sha="$(git -C "$origin" rev-parse HEAD)"
  target="taxtronik/risk-layer-engine:source-${sha:0:12}"

  if ! (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin_url"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$checkout"
    SIGNAL_IMAGE="$target"
    SIGNAL_FORCE_REBUILD=""
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    signal_rebuild_prompt_available() { return 1; }
    docker() { [[ "$1" == image && "$2" == inspect && "$3" == "$target" ]]; }
    build_signal_from_source update
  ) >"$out" 2>&1; then
    cat "$out" >&2
    test_fail "unchanged Signal source update failed"
  fi
  assert_not_exists_or_empty "$build_log"
  assert_contains "$out" "Signal-Quellstand unveraendert"
  assert_contains "$out" "Signal-Build uebersprungen"

  if ! (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin_url"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$checkout"
    SIGNAL_IMAGE="$target"
    SIGNAL_FORCE_REBUILD=1
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    docker() { [[ "$1" == image && "$2" == inspect && "$3" == "$target" ]]; }
    build_signal_from_source update
  ) >>"$out" 2>&1; then
    cat "$out" >&2
    test_fail "forced unchanged Signal rebuild failed"
  fi
  assert_contains "$build_log" "build $target"
  assert_contains "$out" "SIGNAL_FORCE_REBUILD ist aktiv"

  printf 'changed source\n' >>"$origin/README.md"
  git -C "$origin" add README.md
  git -C "$origin" commit -qm changed
  sha="$(git -C "$origin" rev-parse HEAD)"
  local changed_target="taxtronik/risk-layer-engine:source-${sha:0:12}"
  if ! (
    ROOT="$build_root"
    SIGNAL_GIT_URL="$origin_url"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$checkout"
    SIGNAL_IMAGE="$target"
    SIGNAL_FORCE_REBUILD=""
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    docker() { return 1; }
    build_signal_from_source update
  ) >>"$out" 2>&1; then
    cat "$out" >&2
    test_fail "changed Signal source update failed"
  fi
  assert_contains "$build_log" "build $changed_target"
  assert_contains "$out" "Neuer Signal-Quellstand erkannt"
  pass "unchanged managed Signal source updates reuse the image unless rebuild is requested"
}

test_managed_signal_source_update_honors_interactive_rebuild_choice() {
  (
    signal_rebuild_prompt_available() { return 0; }
    SIGNAL_FORCE_REBUILD="" signal_rebuild_unchanged_requested update "$(printf 'a%.0s' {1..40})"
  ) <<<"ja" >/dev/null || test_fail "interactive Signal rebuild confirmation was ignored"
  if (
    signal_rebuild_prompt_available() { return 0; }
    SIGNAL_FORCE_REBUILD="" signal_rebuild_unchanged_requested update "$(printf 'a%.0s' {1..40})"
  ) <<<"nein" >/dev/null; then
    test_fail "interactive Signal rebuild rejection was ignored"
  fi
  pass "unchanged Signal rebuild prompt honors the explicit operator choice"
}

test_signal_embedding_compose_contract_is_self_contained_and_offline() {
  local service="$TMP_DIR/risk-layer-compose-service.yml"
  sed -n '/^  risk-layer:/,/^  eric-bridge:/p' \
    "$REPO_ROOT/infra/compose/docker-compose.app.yml" >"$service"
  assert_contains "$service" "working_dir: /release"
  assert_contains "$service" 'image: ${SIGNAL_IMAGE:-git.hirschmann-koxha.de/taxtronik/risk-layer-engine:v0.1.0}'
  assert_not_contains "$service" "RISK_LAYER_FESTWISSEN_DIR"
  assert_contains "$service" "RISK_LAYER_EMBEDDING_MODEL: /release/models/bge-m3"
  assert_contains "$service" "RISK_LAYER_EMBEDDING_OFFLINE: '1'"
  assert_contains "$service" "RISK_LAYER_LLM_BACKEND: \${RISK_LAYER_LLM_BACKEND:-cpu}"
  assert_contains "$service" "RISK_LAYER_LLM_TIMEOUT: \${RISK_LAYER_LLM_TIMEOUT:-900}"
  assert_contains "$service" "LD_LIBRARY_PATH: /usr/local/lib/python3.12/site-packages/torch/lib"
  assert_contains "$service" "HF_HUB_OFFLINE: '1'"
  assert_contains "$service" "TRANSFORMERS_OFFLINE: '1'"
  assert_contains "$service" "- /release/catalog/begriffe.yaml"
  assert_contains "$service" "- /release/corpus/graph.sqlite"
  assert_contains "$service" "- risk_layer_definitionen:/app/definitionen"
  assert_contains "$service" "- risk_layer_embedding_state:/state/embedding"
  assert_contains "$service" "- risk_layer_embedding_cache:/cache"
  assert_contains "$service" "- /managed-llm/granite-4.1-8b-Q5_K_M.gguf"
  assert_contains "$service" "- /managed-llm/runtime/llama-server"
  assert_contains "$service" "- \${SIGNAL_LLM_DIR:-../../.taxtronik/signal-llm}:/managed-llm:ro"
  assert_contains "$service" "body.get('ok') is True"
  assert_not_contains "$service" "llm_ready="
  assert_not_contains "$service" "refresh_available') is True"
  assert_not_contains "$service" "/data/katalog"
  assert_not_contains "$service" "/data/corpus"
  pass "Signal Compose contract stays self-contained, persistent and offline"
}

# Fachkatalog: ACCESS-TENANT-RLS-001
test_hardware_aaguid_allowlist_is_forwarded_to_app() {
  local service="$TMP_DIR/app-compose-service.yml"
  sed -n '/^  app:/,/^  worker:/p' \
    "$REPO_ROOT/infra/compose/docker-compose.app.yml" >"$service"
  assert_contains "$service" \
    'WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST: ${WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST:-}'
  assert_contains "$service" \
    'WEBAUTHN_HARDWARE_POLICY_REVISION: ${WEBAUTHN_HARDWARE_POLICY_REVISION:-1}'
  pass "Hardware AAGUID allowlist is forwarded to the production app container"
}

# Fachkatalog: ACCESS-TENANT-RLS-001
# P-23: the fido-mds-refresh job fetches FIDO metadata only while the
# hardware access is enabled, so the worker needs the same allowlist.
test_hardware_aaguid_allowlist_is_forwarded_to_worker() {
  local service="$TMP_DIR/worker-compose-service.yml"
  sed -n '/^  worker:/,/^  migrate:/p' \
    "$REPO_ROOT/infra/compose/docker-compose.app.yml" >"$service"
  assert_contains "$service" \
    'WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST: ${WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST:-}'
  pass "Hardware AAGUID allowlist is forwarded to the production worker container"
}

test_trust_proxy_hops_is_forwarded_to_app() {
  local service="$TMP_DIR/app-compose-service-proxy-hops.yml"
  sed -n '/^  app:/,/^  worker:/p' \
    "$REPO_ROOT/infra/compose/docker-compose.app.yml" >"$service"
  assert_contains "$service" 'TRUST_PROXY_HOPS: ${TRUST_PROXY_HOPS:-1}'
  pass "TRUST_PROXY_HOPS is forwarded to the production app container"
}

test_windows_signal_dev_start_provisions_embedding_operator() {
  local script="$REPO_ROOT/scripts/win/Start-SignalDev.ps1"
  [[ -f "$script" ]] || test_fail "Windows Signal dev starter is missing"
  assert_contains "$script" "requirements-embedding-windows-cpu-py312-lock.txt"
  assert_contains "$script" "requirements-embedding-windows-amd-py312-lock.txt"
  assert_contains "$script" "torch.cuda.is_available()"
  assert_contains "$script" "[ValidateSet('auto', 'cpu', 'gpu')][string]\$LlmBackend = 'auto'"
  assert_contains "$script" "Set-EnvValue 'RISK_LAYER_LLM_BACKEND' \$LlmBackend"
  assert_contains "$script" "installierte_engine(backend='cpu') or download_engine(backend='cpu')"
  assert_contains "$script" "@('--llm-bin', \$llmBinary)"
  assert_contains "$script" "RISK_LAYER_OPERATOR_TOKEN"
  assert_contains "$script" "RISK_LAYER_EMBEDDING_DIR"
  assert_contains "$script" "RISK_LAYER_EMB_DEVICE"
  assert_contains "$script" "risk_layer.web"
  assert_contains "$script" "--llm-autostart"
  assert_not_contains "$script" 'Write-Host $operatorToken'
  assert_not_contains "$script" 'Write-Output $operatorToken'
  pass "Windows Signal dev starter provisions GPU/CPU embedding without leaking secrets"
}

set_env_file_value() {
  local file="$1" key="$2" value="$3"
  if grep -qE "^${key}=" "$file"; then
    sed -i -E "s|^${key}=.*$|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >>"$file"
  fi
}

fake_docker_path() {
  local bin_dir="$1" log_file="$2"
  mkdir -p "$bin_dir"
  cat >"$bin_dir/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
exit "${DOCKER_EXIT:-0}"
EOF
  chmod +x "$bin_dir/docker"
  : >"$log_file"
}

test_prune_build_cache_calls_docker_builder_prune() {
  local bin_dir="$TMP_DIR/bin-prune" log_file="$TMP_DIR/docker-prune.log" out="$TMP_DIR/prune.out"
  fake_docker_path "$bin_dir" "$log_file"
  PATH="$bin_dir:$PATH" DOCKER_LOG="$log_file" TAXTRONIK_BUILD_CACHE_PRUNE_UNTIL=336h \
    prune_build_cache >"$out" 2>&1
  assert_contains "$log_file" "builder prune --force --filter until=336h"
  pass "build cache prune calls docker builder prune with configured age"
}

test_prune_build_cache_can_be_disabled() {
  local bin_dir="$TMP_DIR/bin-prune-off" log_file="$TMP_DIR/docker-prune-off.log" out="$TMP_DIR/prune-off.out"
  fake_docker_path "$bin_dir" "$log_file"
  PATH="$bin_dir:$PATH" DOCKER_LOG="$log_file" TAXTRONIK_BUILD_CACHE_PRUNE=off \
    prune_build_cache >"$out" 2>&1
  assert_not_exists_or_empty "$log_file"
  assert_contains "$out" "TAXTRONIK_BUILD_CACHE_PRUNE=off"
  pass "build cache prune can be disabled"
}

test_prune_build_cache_failure_is_non_blocking() {
  local bin_dir="$TMP_DIR/bin-prune-fail" log_file="$TMP_DIR/docker-prune-fail.log" out="$TMP_DIR/prune-fail.out"
  fake_docker_path "$bin_dir" "$log_file"
  PATH="$bin_dir:$PATH" DOCKER_LOG="$log_file" DOCKER_EXIT=17 \
    prune_build_cache >"$out" 2>&1 || test_fail "prune_build_cache must not fail the deploy"
  assert_contains "$out" "konnte nicht bereinigt werden"
  pass "build cache prune failure is non-blocking"
}

fake_resource_docker_path() {
  local bin_dir="$1" log_file="$2"
  mkdir -p "$bin_dir"
  cat >"$bin_dir/docker" <<'EOF'
#!/usr/bin/env bash
if [[ "${1:-} ${2:-}" == "build --help" ]]; then
  if [[ "${DOCKER_RESOURCE_HELP:-yes}" == "yes" ]]; then
    printf '      --resource stringArray   Resource limits for build containers\n'
  else
    printf 'Usage: docker build [OPTIONS] PATH\n'
  fi
  exit 0
fi
printf '%s\n' "$*" >>"$DOCKER_LOG"
exit "${DOCKER_EXIT:-0}"
EOF
  chmod +x "$bin_dir/docker"
  : >"$log_file"
}

test_build_images_enforces_hard_memory_and_swap_limit() {
  local root="$TMP_DIR/build-resource-root" bin_dir="$TMP_DIR/bin-build-resource"
  local log_file="$TMP_DIR/docker-build-resource.log" out="$TMP_DIR/build-resource.out"
  mkdir -p "$root"
  fake_resource_docker_path "$bin_dir" "$log_file"

  (
    ROOT="$root"
    PATH="$bin_dir:$PATH"
    DOCKER_LOG="$log_file"
    TAXTRONIK_BUILD_MEMORY_LIMIT=2500m
    TAXTRONIK_BUILD_MEMORY_RESERVE=512m
    export PATH DOCKER_LOG TAXTRONIK_BUILD_MEMORY_LIMIT TAXTRONIK_BUILD_MEMORY_RESERVE
    image_tag() { printf 'test-version'; }
    host_available_memory_kib() { printf '8388608\n'; }
    prune_build_cache() { :; }
    build_images
  ) >"$out" 2>&1 || {
    cat "$out" >&2
    test_fail "resource-limited image build failed"
  }

  [[ "$(grep -Fc -- '--resource memory=2500m --resource memory-swap=2500m' "$log_file")" == "2" ]] || {
    cat "$log_file" >&2
    test_fail "expected hard memory and no-swap limit on both image builds"
  }
  assert_contains "$log_file" "Dockerfile.web"
  assert_contains "$log_file" "Dockerfile.worker"
  assert_contains "$out" "RAM-Schutz: Build maximal 2500m ohne Swap"
  pass "local image builds enforce cgroup memory and disable build swap"
}

test_build_images_refuses_insufficient_host_memory() {
  local root="$TMP_DIR/build-low-memory-root" bin_dir="$TMP_DIR/bin-build-low-memory"
  local log_file="$TMP_DIR/docker-build-low-memory.log" out="$TMP_DIR/build-low-memory.out"
  mkdir -p "$root"
  fake_resource_docker_path "$bin_dir" "$log_file"

  if (
    ROOT="$root"
    PATH="$bin_dir:$PATH"
    DOCKER_LOG="$log_file"
    export PATH DOCKER_LOG
    image_tag() { printf 'test-version'; }
    unset TAXTRONIK_BUILD_MEMORY_LIMIT TAXTRONIK_BUILD_MEMORY_RESERVE
    host_available_memory_kib() { printf '6291456\n'; }
    build_images
  ) >"$out" 2>&1; then
    test_fail "local build started without memory limit plus system reserve"
  fi

  assert_contains "$out" "Lokalbuild wegen RAM-Schutz abgebrochen"
  assert_contains "$out" "erforderlich 7168 MiB"
  assert_not_contains "$log_file" "Dockerfile.web"
  pass "local image build fails before work when host memory is insufficient"
}

test_build_images_refuses_unsafe_legacy_buildx() {
  local root="$TMP_DIR/build-old-buildx-root" bin_dir="$TMP_DIR/bin-build-old-buildx"
  local log_file="$TMP_DIR/docker-build-old-buildx.log" out="$TMP_DIR/build-old-buildx.out"
  mkdir -p "$root"
  fake_resource_docker_path "$bin_dir" "$log_file"

  if (
    ROOT="$root"
    PATH="$bin_dir:$PATH"
    DOCKER_LOG="$log_file"
    DOCKER_RESOURCE_HELP=no
    export PATH DOCKER_LOG DOCKER_RESOURCE_HELP
    image_tag() { printf 'test-version'; }
    host_available_memory_kib() { printf '8388608\n'; }
    build_images
  ) >"$out" 2>&1; then
    test_fail "local build used Buildx without hard resource limits"
  fi

  assert_contains "$out" "Sicherer Lokalbuild verweigert"
  assert_not_contains "$log_file" "Dockerfile.web"
  pass "local image build fails closed on Buildx without resource limits"
}

# Nur abgelehnte Zugangsdaten und ein fehlender Bucket sind mit einem neu
# geladenen SeaweedFS behebbar. Echter Preflight (packages/storage) mit AWS-SDK
# gegen einen lokalen S3-Stub, Aufruf aus einem fremden Verzeichnis (wie cron).
test_s3_preflight_reloads_seaweedfs_only_for_credentials_or_buckets() {
  local dir="$TMP_DIR/s3-preflight" case_name port pid expected
  mkdir -p "$dir/fremd"
  cat >"$dir/stub.mjs" <<'NODE'
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
const [portFile] = process.argv.slice(2);
const xml = (body) => `<?xml version="1.0" encoding="UTF-8"?>${body}`;
const server = createServer((request, response) => {
  const key = /Credential=([^/]+)\//.exec(request.headers.authorization ?? '')?.[1] ?? '';
  if (key === 'haengt') return; // nimmt an und antwortet nie
  response.setHeader('content-type', 'application/xml');
  if (key === 'InvalidAccessKeyId' || key === 'SignatureDoesNotMatch' || key === 'InternalError') {
    response.statusCode = key === 'InternalError' ? 500 : 403;
    response.end(xml(`<Error><Code>${key}</Code><Message>abgelehnt</Message></Error>`));
    return;
  }
  const name = key === 'ohne-bucket' ? 'documents' : 'backups';
  response.end(xml(`<ListAllMyBucketsResult><Buckets><Bucket><Name>${name}</Name></Bucket></Buckets></ListAllMyBucketsResult>`));
});
server.listen(0, '127.0.0.1', () => writeFileSync(portFile, String(server.address().port)));
NODE
  node "$dir/stub.mjs" "$dir/port" &
  pid=$!
  for _ in $(seq 1 100); do [[ -s "$dir/port" ]] && break; sleep 0.1; done
  port="$(cat "$dir/port")"

  for case_name in gueltig InvalidAccessKeyId SignatureDoesNotMatch ohne-bucket InternalError nicht-erreichbar haengt ohne-container; do
    case "$case_name" in
      gueltig) expected="fertig" ;;
      InvalidAccessKeyId|SignatureDoesNotMatch|ohne-bucket) expected="reload" ;;
      *) expected="" ;;
    esac
    : >"$dir/$case_name.steps"
    (
      cd "$dir/fremd"
      export AWS_MAX_ATTEMPTS=1 S3_ENDPOINT="http://127.0.0.1:$port" S3_REGION=us-east-1
      export S3_ACCESS_KEY="$case_name" S3_SECRET_KEY=test S3_BUCKET_BACKUPS=backups
      [[ "$case_name" != nicht-erreichbar ]] || export S3_ENDPOINT=http://127.0.0.1:1
      werkzeug() { werkzeug_aus_dem_checkout "$@"; }
      # Wie `docker compose run`, wenn der Container nicht startet.
      if [[ "$case_name" == ohne-container ]]; then werkzeug() { echo "Container startet nicht" >&2; return 125; }; fi
      reload_seaweedfs_credentials_from_env() { printf 'reload\n' >>"$dir/$case_name.steps"; exit 0; }
      ensure_s3_ready_for_backup
      printf 'fertig\n' >>"$dir/$case_name.steps"
    ) >"$dir/$case_name.out" 2>&1 || true
    [[ "$(cat "$dir/$case_name.steps")" == "$expected" ]] || {
      cat "$dir/$case_name.out" >&2
      kill "$pid"
      test_fail "S3 preflight '$case_name': expected '$expected', got '$(cat "$dir/$case_name.steps")'"
    }
  done
  kill "$pid"
  assert_contains "$dir/nicht-erreichbar.out" "ECONNREFUSED"
  assert_contains "$dir/nicht-erreichbar.out" "SeaweedFS bleibt unveraendert"
  assert_contains "$dir/haengt.out" "TimeoutError"
  assert_contains "$dir/haengt.out" "SeaweedFS bleibt unveraendert"
  assert_contains "$dir/ohne-container.out" "Container startet nicht"
  assert_contains "$dir/ohne-container.out" "SeaweedFS bleibt unveraendert"
  pass "S3 preflight reloads SeaweedFS only for rejected credentials or missing buckets"
}

# Attrappe fuer docker: Aufruf und Umgebung festhalten, `config --images` wie Compose.
werkzeug_docker_attrappe() {
  docker() {
    printf 'docker %s\n' "$*" >>"$calls"
    case "$*" in
      # Je Dienst eine Zeile; beide Werkzeugdienste nutzen dasselbe Image.
      *' config --images') printf 'worker:a\nworker:a\n' ;;
      *' config --images werkzeug') printf '%s\n' "${TAXTRONIK_WERKZEUG_IMAGE:-$TAXTRONIK_IMAGE_PREFIX/worker:$TAXTRONIK_VERSION${TAXTRONIK_WORKER_DIGEST_SUFFIX:-}}" ;;
      'image inspect '*) [[ "${IMAGE_FEHLT:-0}" != 1 ]] ;;
      *' run --rm '*) printf 'ziel=%s\n' "${RESTORE_TARGET_URL:-}" >>"$calls"; [[ ! -v WERKZEUG_TUT ]] || eval "$WERKZEUG_TUT" ;;
    esac
  }
}

# ADR 0018: Das Image kommt im Release-Kanal nur per signiertem Digest, sonst aus
# dem lokalen Build; ein festgehaltenes Image wird nie durch ein anderes ersetzt.
test_werkzeug_runs_only_the_pinned_worker_image() {
  local calls="$TMP_DIR/werkzeug-image.calls" out="$TMP_DIR/werkzeug-image.out" digest neu abgebrochen
  digest="@sha256:$(printf 'a%.0s' {1..64})"
  lauf() (
    : >"$calls"
    werkzeug_docker_attrappe
    TAXTRONIK_DEPLOY_CHANNEL=release TAXTRONIK_IMAGE_PREFIX=registry.beispiel.de/taxtronik TAXTRONIK_VERSION=1.2.3
    build_images() { printf 'build\n' >>"$calls"; }
    eval "$1"
    werkzeug -- node probe.js
  ) >"$out" 2>&1
  if lauf 'TAXTRONIK_WORKER_DIGEST_SUFFIX=""'; then test_fail "tool container started without a digest"; fi
  assert_contains "$out" "TAXTRONIK_WORKER_DIGEST_SUFFIX fehlt"
  assert_not_contains "$calls" "run --rm"

  lauf "TAXTRONIK_WORKER_DIGEST_SUFFIX=$digest" || { cat "$out" >&2; test_fail "pinned image refused"; }
  assert_not_contains "$calls" "docker pull"
  assert_contains "$calls" "-p taxtronik-werkzeug --project-directory $ROOT"
  assert_contains "$calls" "run --rm -T --no-deps werkzeug node probe.js"

  lauf "TAXTRONIK_WORKER_DIGEST_SUFFIX=$digest IMAGE_FEHLT=1" || test_fail "missing image was not pulled"
  assert_contains "$calls" "docker pull registry.beispiel.de/taxtronik/worker:1.2.3$digest"
  assert_not_contains "$calls" "build"

  # Nach einem abgebrochenen Update nennt die .env noch den bisherigen Stand.
  neu="sha256:$(printf 'b%.0s' {1..64})"
  abgebrochen="TAXTRONIK_WORKER_DIGEST_SUFFIX=$digest TAXTRONIK_RELEASE_COMMIT=$(printf '1%.0s' {1..40}) IMAGE_FEHLT=1"
  lauf "$abgebrochen; resolve_release_contract() { UPDATE_WORKER_DIGEST=$neu; }" || test_fail "image of the checked out release refused"
  assert_contains "$calls" "docker pull registry.beispiel.de/taxtronik/worker:1.2.3@$neu"
  lauf "$abgebrochen; resolve_release_contract() { die 'Registry nicht erreichbar'; }" || test_fail "installed image refused"
  assert_contains "$out" "laufen mit dem installierten Image"
  assert_contains "$calls" "docker pull registry.beispiel.de/taxtronik/worker:1.2.3$digest"

  # Ein alter State nennt keinen Commit. Dann entscheidet, ob der Checkout schon am Ziel steht.
  local ohne_commit="TAXTRONIK_WORKER_DIGEST_SUFFIX=$digest TAXTRONIK_RELEASE_COMMIT= STATE=$TMP_DIR/kein-state UPDATE_WORKER_DIGEST=$neu IMAGE_FEHLT=1"
  lauf "$ohne_commit UPDATE_COMMIT_SHA=$(git -C "$ROOT" rev-parse HEAD)" || test_fail "image of the target release refused"
  assert_contains "$calls" "docker pull registry.beispiel.de/taxtronik/worker:1.2.3@$neu"
  lauf "$ohne_commit UPDATE_COMMIT_SHA=$(printf '2%.0s' {1..40})" || test_fail "installed image refused before the checkout changed"
  assert_contains "$calls" "docker pull registry.beispiel.de/taxtronik/worker:1.2.3$digest"

  lauf "TAXTRONIK_DEPLOY_CHANNEL=source TAXTRONIK_IMAGE_PREFIX=taxtronik IMAGE_FEHLT=1" || test_fail "local image was not built"
  assert_contains "$calls" "build"
  assert_not_contains "$calls" "docker pull"

  if lauf "TAXTRONIK_DEPLOY_CHANNEL=source IMAGE_FEHLT=1 _TAXTRONIK_INTERNAL_WERKZEUG_IMAGE=taxtronik/worker:alt"; then
    test_fail "a missing recorded image was replaced"
  fi
  assert_contains "$out" "fehlt lokal: taxtronik/worker:alt"
  assert_not_contains "$calls" "build"
  pass "the tool container runs only the pinned or locally built worker image"
}

# P3-2: Argumente eines Containers stehen lesbar in docker inspect.
test_restore_keeps_the_target_password_out_of_arguments() {
  local calls="$TMP_DIR/restore-ziel.calls" out="$TMP_DIR/restore-ziel.out" dump="$TMP_DIR/ziel.dump" ziel erwartet dienst
  : >"$dump"
  restore_nach() (
    : >"$calls"
    werkzeug_docker_attrappe
    TAXTRONIK_DEPLOY_CHANNEL=source TAXTRONIK_IMAGE_PREFIX=taxtronik TAXTRONIK_VERSION=probe
    RESTORE_FILE="$dump" RESTORE_LIST_ONLY=0
    run_restore_cli --file "$dump" --target-url "$1" --yes
  ) >"$out" 2>&1
  while read -r ziel erwartet; do
    restore_nach "$ziel" || { cat "$out" >&2; test_fail "restore target refused: $ziel"; }
    assert_contains "$calls" "ziel=$erwartet"
    assert_contains "$calls" "restore --file $dump --target-url env:RESTORE_TARGET_URL --yes"
    assert_contains "$calls" "-v $dump:$dump:ro"
    # Den Weg nach aussen bekommt nur ein Lauf mit fremdem Ziel.
    case "$ziel" in *example.test*) dienst=werkzeug-ausgang ;; *) dienst=werkzeug ;; esac
    assert_contains "$calls" " $dienst node dist/werkzeug/sicherung.js restore"
    if grep '^docker ' "$calls" | grep -Fq 'geheim'; then test_fail "target password in the container arguments"; fi
  done <<'ZIELE'
postgresql://taxtronik:geheim@localhost:5432/pruefung?schema=public postgresql://taxtronik:geheim@postgres:5432/pruefung?schema=public
postgres://taxtronik:geheim@127.0.0.1/pruefung postgres://taxtronik:geheim@postgres:5432/pruefung
postgresql://taxtronik:geheim@[::1]:5432/pruefung postgresql://taxtronik:geheim@postgres:5432/pruefung
postgresql://taxtronik:geheim@db.example.test:6432/pruefung postgresql://taxtronik:geheim@db.example.test:6432/pruefung
ZIELE
  if restore_nach "postgresql://taxtronik:geheim@localhost:6432/pruefung"; then
    test_fail "restore accepted a loopback port the container cannot reach"
  fi
  assert_contains "$out" "erreicht localhost:6432 nicht"
  assert_not_contains "$out" "geheim"
  assert_not_contains "$calls" "run --rm"
  pass "restore reaches the stack database from the container and hides the target password"
}

# Der Container sieht nur ein leeres Verzeichnis, nicht den Checkout mit .env.
test_admin_credentials_leave_the_tool_container_through_an_empty_directory() {
  local root="$TMP_DIR/zugang" calls="$TMP_DIR/zugang.calls" out="$TMP_DIR/zugang.out"
  mkdir -p "$root"
  : >"$calls"
  reset_mit() (
    ROOT="$root" WERKZEUG_TUT="$1"
    load_env() { TAXTRONIK_DEPLOY_CHANNEL=source; TAXTRONIK_IMAGE_PREFIX=taxtronik; TAXTRONIK_VERSION=probe; }
    werkzeug_docker_attrappe
    cmd_reset_admin_password
  ) >"$out" 2>&1
  # shellcheck disable=SC2016 # Expansion erst in der Attrappe
  reset_mit '[[ "$*" =~ ADMIN_CREDENTIALS_PATH=([^ ]+) ]]; (umask 077; echo neu >"${BASH_REMATCH[1]}")' || \
    { cat "$out" >&2; test_fail "password reset failed"; }
  assert_file_equals "$root/.admin-credentials.txt" neu
  # Das Werkzeug nennt den Ort nach dem Verschieben, nicht seine Ablage.
  assert_contains "$calls" "ADMIN_CREDENTIALS_ANZEIGE=$root/.admin-credentials.txt"
  [[ "$(file_mode "$root/.admin-credentials.txt")" == 600 ]] || test_fail "credentials are readable for others"
  assert_not_contains "$calls" "-v $root:$root"
  : >"$calls"
  if reset_mit true; then test_fail "reset overwrote existing credentials"; fi
  assert_contains "$out" "Kein Passwort geaendert"
  assert_not_exists_or_empty "$calls"
  rm -- "$root/.admin-credentials.txt"
  if reset_mit false; then test_fail "failed reset reported success"; fi
  [[ ! -e "$root/.admin-credentials.txt" ]] || test_fail "failed reset left credentials"
  [[ -z "$(ls -A "$root/.taxtronik")" ]] || test_fail "failed reset left its directory"
  pass "admin credentials reach the checkout without exposing it to the container"
}

test_werkzeug_command_accepts_only_known_tools() {
  local calls="$TMP_DIR/werkzeug-kommando.calls" out="$TMP_DIR/werkzeug-kommando.out" json
  werkzeug_kommando() (
    : >"$calls"
    werkzeug_docker_attrappe
    dienstlauf_sperren() { printf 'gesperrt\n' >>"$calls"; }
    load_env() { TAXTRONIK_DEPLOY_CHANNEL=source; TAXTRONIK_IMAGE_PREFIX=taxtronik; TAXTRONIK_VERSION=probe; }
    preflight_common() { :; }; assert_production_env() { :; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    cmd_werkzeug "$@"
  ) >"$out" 2>&1
  for name in '' sicherung provision ../index; do
    if werkzeug_kommando "$name"; then test_fail "tool '$name' accepted"; fi
    assert_not_exists_or_empty "$calls"
  done
  werkzeug_kommando verify-chain || test_fail "verify-chain failed"
  assert_contains "$calls" "tsa-roots:/etc/taxtronik/tsa-roots:ro werkzeug node dist/werkzeug/verify-chain.js"
  assert_not_contains "$calls" "gesperrt"
  # Eine eingespielte Datenbank statt der des Betriebs, ohne Passwort in den Argumenten.
  werkzeug_kommando verify-chain --target-url postgresql://taxtronik:geheim@localhost/pruefung || test_fail "verify-chain refused a target"
  assert_contains "$calls" "-e DATABASE_URL werkzeug node dist/werkzeug/verify-chain.js"
  assert_contains "$calls" "ziel=postgresql://taxtronik:geheim@postgres:5432/pruefung"
  assert_not_contains <(grep '^docker ' "$calls") "geheim"
  json="$TMP_DIR/zugriff.json"
  WERKZEUG_TUT='printf "[]" >"$json"' werkzeug_kommando client-access --alt vorher --json "$json" || test_fail "client-access failed"
  assert_contains "$calls" "-v $json:$json werkzeug node dist/werkzeug/client-access.js --alt vorher --json $json"
  [[ "$(<"$json")" == '[]' && "$(file_mode "$json")" == 600 ]] || test_fail "client-access lost its report"
  if WERKZEUG_TUT=false werkzeug_kommando client-access --json "$json"; then test_fail "failed client-access reported success"; fi
  [[ ! -e "$json" ]] || test_fail "failed client-access left an empty report"
  werkzeug_kommando secret-box-rewrap --dry-run || test_fail "rewrap failed"
  assert_contains "$calls" "-e AUTH_SECRET -e SECRET_BOX_KEY -e SECRET_BOX_KEYRING werkzeug node dist/werkzeug/secret-box-rewrap.js --dry-run"
  assert_contains "$calls" "gesperrt"
  werkzeug_kommando interne-ablage-zurueck || test_fail "interne-ablage-zurueck failed"
  assert_contains "$calls" "werkzeug node dist/werkzeug/interne-ablage-zurueck.js"
  assert_before "$calls" "Status=Suspended" "interne-ablage-zurueck.js"
  assert_contains "$calls" "gesperrt"
  pass "./taxtronik werkzeug runs only the published tools"
}

# Die eingetragene Cron-Zeile mit der Umgebung von cron: kurzer PATH, fremdes
# Verzeichnis. docker ist eine Attrappe, die PATH und Projektverzeichnis festhaelt.
test_scheduled_backup_finds_host_tools_with_the_cron_environment() {
  local root="$TMP_DIR/cron-root" line
  mkdir -p "$root/scripts"
  cp "$REPO_ROOT/taxtronik" "$root/taxtronik"
  chmod 755 "$root/taxtronik"
  cat >"$root/scripts/ops-lib.sh" <<EOF
source "$REPO_ROOT/scripts/ops-lib.sh"
ROOT="$root"
cmd_tcms() { TAXTRONIK_DEPLOY_CHANNEL=source TAXTRONIK_VERSION=probe; cd /; s3_preflight; }
docker() { printf '%s\n%s\n' "\$PATH" "\$*" >"$root/docker.log"; }
EOF
  line="$(tcms_backup_cron_line "$root" "$root/zeitplan.log")"
  env -i HOME="$TMP_DIR" PATH=/usr/bin:/bin /bin/sh -c "cd / && ${line#"${DIENST[tcms.zeitplan]}" }" || {
    cat "$root/zeitplan.log" >&2
    test_fail "scheduled backup failed in the cron environment"
  }
  [[ ":$(sed -n 1p "$root/docker.log"):" == *:/usr/local/bin:* ]] || \
    test_fail "cron run does not search /usr/local/bin: $(sed -n 1p "$root/docker.log")"
  [[ "$(sed -n 2p "$root/docker.log")" == *"--project-directory $root "*" run --rm "*" node dist/werkzeug/s3-preflight.js" ]] || \
    test_fail "S3 preflight does not run for the checkout: $(sed -n 2p "$root/docker.log")"
  pass "scheduled backup finds the host tools with cron's short PATH"
}

# Compose kuerzt in der .env selbst Werte mit `$` und ` #`. Kurzbefehle muessen sie
# deshalb wie deploy woertlich laden (Prozesswerte haben bei Compose Vorrang).
test_compose_shortcuts_pass_env_values_like_deploy() {
  local root="$TMP_DIR/compose-env" password='Pa$Word7 #x' aufruf
  mkdir -p "$root/scripts"
  cp "$REPO_ROOT/taxtronik" "$root/taxtronik"
  printf 'SMTP_PASSWORD=%s\nTCMS_DEPLOYMENT=disabled\nFIBU_DEPLOYMENT=disabled\n' "$password" >"$root/.env"
  printf 'services:\n  app:\n    image: beispiel\n    environment:\n      SMTP_PASSWORD: ${SMTP_PASSWORD}\n' >"$root/basis.yml"
  printf 'services: {}\n' >"$root/app.yml"
  cat >"$root/scripts/ops-lib.sh" <<EOF
source "$REPO_ROOT/scripts/ops-lib.sh"
ROOT="$root" ENVFILE="$root/.env" BASE="$root/basis.yml" APP="$root/app.yml"
render_s3_config() { :; }
ensure_compose_image_pinning() { :; }
assert_writer_start_authorized() { :; }
reconcile_n8n_encryption_key_from_volume() { :; }
[[ "\${ECHTES_COMPOSE:-}" == 1 ]] || docker() { printf '%s' "\${SMTP_PASSWORD-ungesetzt}" >"$root/smtp"; }
EOF
  for aufruf in "up -d" "ps" "compose up -d" "--infra up -d"; do
    rm -f "$root/smtp"
    # shellcheck disable=SC2086 # Aufruf bewusst in Woerter zerlegt
    env -u SMTP_PASSWORD bash "$root/taxtronik" $aufruf >"$root/out" 2>&1 || {
      cat "$root/out" >&2
      test_fail "./taxtronik $aufruf failed"
    }
    [[ "$(cat "$root/smtp")" == "$password" ]] || \
      test_fail "./taxtronik $aufruf passes SMTP_PASSWORD as '$(cat "$root/smtp")'"
  done

  # Gegenprobe mit dem echten Compose-Modell: Kurzbefehl und deploy-Weg gleich.
  if docker compose version >/dev/null 2>&1; then
    ( export ECHTES_COMPOSE=1; env -u SMTP_PASSWORD bash "$root/taxtronik" compose config --format json ) >"$root/kurz.json"
    # shellcheck source=/dev/null
    ( ECHTES_COMPOSE=1; source "$root/scripts/ops-lib.sh"; load_env; compose config --format json ) >"$root/deploy.json"
    cmp -s "$root/kurz.json" "$root/deploy.json" || {
      diff "$root/kurz.json" "$root/deploy.json" >&2 || true
      test_fail "compose shortcut and deploy render different configurations"
    }
    # Compose maskiert `$` in der Ausgabe als `$$`.
    assert_contains "$root/kurz.json" '"SMTP_PASSWORD": "Pa$$Word7 #x"'
  fi
  pass "compose shortcuts pass .env values with \$ and # like deploy"
}

test_restore_source_detection_uses_s3_for_bucket_sources() {
  restore_needs_s3 --list || test_fail "restore --list should require S3"
  restore_needs_s3 --latest --target-url postgresql://example/db || test_fail "restore --latest should require S3"
  restore_needs_s3 --key pgdump/demo.dump || test_fail "restore --key should require S3"
  pass "restore source detection requires S3 for list/latest/key"
}

test_restore_source_detection_skips_s3_for_local_file() {
  if restore_needs_s3 --file "$TMP_DIR/demo.dump" --target-url postgresql://example/db; then
    test_fail "restore --file should not require S3"
  fi
  pass "restore source detection skips S3 for local files"
}

test_restore_validation_requires_explicit_target() {
  local out="$TMP_DIR/restore-missing-target.out"
  if (validate_restore_args --latest) >"$out" 2>&1; then
    test_fail "restore validation accepted a mutating call without explicit target"
  fi
  assert_contains "$out" "Genau ein Restore-Ziel ist Pflicht"
  pass "restore validation requires an explicit target"
}

test_restore_validation_rejects_unknown_and_conflicting_args() {
  local unknown="$TMP_DIR/restore-unknown.out" conflict="$TMP_DIR/restore-conflict.out"
  if (validate_restore_args --latest --target-url postgresql://example/db --unknown) >"$unknown" 2>&1; then
    test_fail "restore validation accepted an unknown option"
  fi
  assert_contains "$unknown" "Unbekannte Restore-Option"

  if (
    validate_restore_args --latest --key pgdump/demo.dump \
      --target-url postgresql://example/db
  ) >"$conflict" 2>&1; then
    test_fail "restore validation accepted conflicting sources"
  fi
  assert_contains "$conflict" "Genau eine Restore-Quelle ist Pflicht"
  pass "restore validation rejects unknown and conflicting arguments"
}

test_restore_list_does_not_change_service_state() {
  local sequence="$TMP_DIR/restore-list.sequence"
  : >"$sequence"
  (
    record_step() { printf '%s\n' "$*" >>"$sequence"; }
    load_env() { record_step load-env; }
    preflight_common() { record_step preflight; }
    assert_production_env() { record_step assert-production; }
    start_infra() { record_step start-infra; }
    compose() { record_step "compose $*"; }
    run_restore() { record_step "run-restore $*"; }
    cmd_restore --list
  ) >/dev/null 2>&1 || test_fail "read-only restore list failed"

  assert_contains "$sequence" "run-restore --list"
  assert_not_contains "$sequence" "start-infra"
  assert_not_contains "$sequence" "compose stop"
  pass "restore list remains read-only and does not start or stop services"
}

test_production_restore_requires_exact_confirmation_before_side_effects() {
  local sequence="$TMP_DIR/restore-prod-reject.sequence" out="$TMP_DIR/restore-prod-reject.out"
  : >"$sequence"
  if (
    load_env() { printf '%s\n' load-env >>"$sequence"; }
    start_infra() { printf '%s\n' start-infra >>"$sequence"; }
    compose() { printf '%s\n' "compose $*" >>"$sequence"; }
    run_restore() { printf '%s\n' run-restore >>"$sequence"; }
    cmd_restore --latest --production-target --confirm-production-restore yes \
      --release-version 1.0.0 --confirm-overwrite
  ) >"$out" 2>&1; then
    test_fail "production restore accepted a weak confirmation"
  fi

  assert_contains "$out" "$PRODUCTION_RESTORE_CONFIRMATION"
  assert_not_exists_or_empty "$sequence"
  pass "production restore rejects weak confirmation before side effects"
}

test_production_restore_stops_writers_and_leaves_them_stopped() {
  local sequence="$TMP_DIR/restore-prod.sequence"
  : >"$sequence"
  (
    record_step() { printf '%s\n' "$*" >>"$sequence"; }
    load_env() { record_step load-env; }
    preflight_common() { record_step preflight; }
    assert_production_env() { record_step assert-production; }
    start_infra() { record_step start-infra; }
    wait_postgres_healthy() { record_step wait-postgres; }
    wait_seaweedfs_healthy() { record_step wait-seaweedfs; }
    sync_postgres_roles_from_env() { record_step sync-roles; }
    compose() { record_step "compose $*"; }
    docker() {
      if [[ "${1:-}" == "inspect" ]]; then printf 'false\n'; return 0; fi
      record_step "docker $*"
    }
    run_restore() {
      record_step "run-restore quiesced=${TAXTRONIK_PRODUCTION_RESTORE_QUIESCED:-0} $*"
    }
    begin_database_restore_authorization() { record_step "begin-authorize $*"; }
    authorize_database_restore_release() { record_step "authorize-release $*"; }
    cmd_restore --latest --production-target \
      --confirm-production-restore "$PRODUCTION_RESTORE_CONFIRMATION" \
      --release-version 1.0.0 \
      --confirm-overwrite
  ) >/dev/null 2>&1 || test_fail "confirmed production restore failed"

  assert_before "$sequence" "begin-authorize 1.0.0" "compose stop app portal worker n8n"
  assert_before "$sequence" "compose stop app portal worker n8n" "run-restore quiesced=1"
  assert_contains "$sequence" "run-restore quiesced=1 --latest --production-target"
  assert_contains "$sequence" "authorize-release 1.0.0"
  assert_not_contains "$sequence" "start-apps"
  assert_not_contains "$sequence" "compose start"
  assert_not_contains "$sequence" "compose up"
  pass "production restore quiesces writers and never restarts them"
}

# Attrappen fuer cmd_restore: jeder Schritt mit Seitenwirkung landet in $1.
stub_restore_steps() {
  RESTORE_SEQUENCE="$1"
  record_step() { printf '%s\n' "$*" >>"$RESTORE_SEQUENCE"; }
  load_env() { :; }
  preflight_common() { :; }
  assert_production_env() { :; }
  start_infra() { record_step start-infra; }
  wait_postgres_healthy() { :; }
  wait_seaweedfs_healthy() { :; }
  sync_postgres_roles_from_env() { :; }
  compose() { record_step "compose $*"; }
  docker() {
    if [[ "${1:-}" == "inspect" ]]; then printf 'false\n'; return 0; fi
    record_step "docker $*"
  }
  run_restore() { record_step "run-restore $*"; }
}

test_production_restore_argument_errors_change_no_state() {
  local sequence="$TMP_DIR/restore-args.sequence" out="$TMP_DIR/restore-args.out"
  local marker="$TMP_DIR/restore-args.authorization" migration="$TMP_DIR/restore-args.migration"
  local dump="$TMP_DIR/restore-args.dump" empty="$TMP_DIR/restore-args-leer.dump" case_name expected
  local -a production=(--production-target --confirm-production-restore "$PRODUCTION_RESTORE_CONFIRMATION"
    --release-version 1.0.0)
  printf 'PGDMP\n' >"$dump"
  : >"$empty"
  printf 'vorgemerkt\n' >"$migration"

  for case_name in ohne-bestaetigung fehlende-datei leere-datei verzeichnis; do
    : >"$sequence"
    local -a args
    case "$case_name" in
      ohne-bestaetigung) args=(--file "$dump"); expected="erfordert --confirm-overwrite" ;;
      fehlende-datei) args=(--file "$TMP_DIR/gibt-es-nicht.dump" --confirm-overwrite); expected="keine lesbare, nicht leere Datei" ;;
      leere-datei) args=(--file "$empty" --confirm-overwrite); expected="keine lesbare, nicht leere Datei" ;;
      verzeichnis) args=(--file "$TMP_DIR" --confirm-overwrite); expected="keine lesbare, nicht leere Datei" ;;
    esac
    if (
      stub_restore_steps "$sequence"
      DB_RESTORE_AUTHORIZATION="$marker"
      MIGRATION_PENDING="$migration"
      cmd_restore "${args[@]}" "${production[@]}"
    ) >"$out" 2>&1; then
      test_fail "production restore accepted invalid arguments: $case_name"
    fi
    assert_contains "$out" "$expected"
    assert_not_exists_or_empty "$sequence"
    assert_not_exists_or_empty "$marker"
    assert_contains "$migration" "vorgemerkt"
  done
  pass "production restore argument errors change neither markers nor services"
}

test_restore_resolves_file_in_the_callers_directory() {
  local sequence="$TMP_DIR/restore-relative.sequence" dir="$TMP_DIR/restore relativ"
  mkdir -p "$dir/unter"
  printf 'PGDMP\n' >"$dir/unter/stand.dump"
  : >"$sequence"
  (
    stub_restore_steps "$sequence"
    cd "$dir"
    cmd_restore --file unter/stand.dump --target-url postgresql://example/db --confirm-overwrite
  ) >/dev/null 2>&1 || test_fail "restore with a relative file path failed"
  assert_contains "$sequence" \
    "run-restore --file $(cd "$dir" && pwd -P)/unter/stand.dump --target-url postgresql://example/db --confirm-overwrite"
  pass "restore resolves --file in the caller's directory"
}

test_production_restore_checks_the_source_before_stopping_writers() {
  local sequence="$TMP_DIR/restore-source.sequence" out="$TMP_DIR/restore-source.out"
  local marker="$TMP_DIR/restore-source.authorization" health checked
  local -a args=(--key pgdump/falsch.dump --production-target --confirm-production-restore
    "$PRODUCTION_RESTORE_CONFIRMATION" --release-version 1.0.0 --confirm-overwrite)

  : >"$sequence"
  if (
    stub_restore_steps "$sequence"
    DB_RESTORE_AUTHORIZATION="$marker"
    docker() { [[ "${1:-}" != "inspect" ]] || printf 'healthy\n'; }
    s3_preflight() { :; }
    run_restore_cli() { record_step "cli $*"; [[ "$*" != *--check-source* ]]; }
    cmd_restore "${args[@]}"
  ) >"$out" 2>&1; then
    test_fail "production restore accepted an unusable source"
  fi
  assert_contains "$out" "Betriebszustand unveraendert"
  assert_contains "$sequence" "cli --key pgdump/falsch.dump"
  assert_contains "$sequence" "--check-source"
  assert_not_contains "$sequence" "compose stop"
  assert_not_exists_or_empty "$marker"

  # Ohne laufende Datenbank oder Object Store (Totalausfall) bleibt der Restore
  # moeglich; die Quelle prueft dann erst restore.ts nach dem Start der Infra.
  for health in datenbank object-store; do
    checked="$TMP_DIR/restore-source-$health.sequence"
    : >"$checked"
    (
      stub_restore_steps "$checked"
      MIGRATION_PENDING="$TMP_DIR/restore-source.no-migration"
      DB_RESTORE_AUTHORIZATION="$TMP_DIR/restore-source-$health.authorization"
      docker() {
        [[ "${1:-}" == "inspect" ]] || return 0
        if [[ "$*" == *Health* && "$health" == object-store ]]; then printf 'healthy\n'; else printf 'false\n'; fi
      }
      s3_preflight() { return 1; }
      run_restore_cli() { record_step "cli $*"; }
      authorize_database_restore_release() { :; }
      cmd_restore "${args[@]}"
    ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "production restore blocked by an unavailable $health"; }
    assert_contains "$out" "Quelle vor dem Stopp nicht pruefbar"
    assert_not_contains "$checked" "cli "
    assert_before "$checked" "compose stop app portal worker n8n" "run-restore --key pgdump/falsch.dump"
  done
  pass "production restore checks a reachable source before stopping writers"
}

# compose lehnt jeden Aufruf ab, solange der Release-Vertrag nicht stimmt, etwa
# auf einem neuen Server ohne .taxtronik.state. Kaeme die Ablehnung erst beim
# Stopp, sperrte die Startsperre auch das deploy, das den Vertrag herstellt.
test_production_restore_checks_the_compose_contract_first() {
  local side="$TMP_DIR/restore-contract.side" out="$TMP_DIR/restore-contract.out"
  local marker="$TMP_DIR/restore-contract.authorization" migration="$TMP_DIR/restore-contract.migration"
  local env_file="$TMP_DIR/restore-contract.env"
  write_release_env "$env_file" 2.0.0 \
    "@sha256:$(printf '3%.0s' {1..64})" "@sha256:$(printf '4%.0s' {1..64})" "$(printf 'b%.0s' {1..40})"
  printf 'vorgemerkt\n' >"$migration"
  : >"$side"
  if (
    ENVFILE="$env_file"
    STATE="$TMP_DIR/restore-contract.no-state"
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$migration"
    preflight_common() { :; }
    assert_production_env() { :; }
    render_s3_config() { :; }
    docker() { [[ "${1:-}" == "inspect" ]] || printf 'docker %s\n' "$*" >>"$side"; }
    run_restore() { printf 'run-restore\n' >>"$side"; }
    cmd_restore --latest --production-target --confirm-overwrite \
      --confirm-production-restore "$PRODUCTION_RESTORE_CONFIRMATION" --release-version 1.0.0
  ) >"$out" 2>&1; then
    test_fail "production restore ran without a verified release state"
  fi
  assert_contains "$out" "Last-Good-Vertrag fehlt"
  assert_not_exists_or_empty "$side"
  assert_not_exists_or_empty "$marker"
  assert_contains "$migration" "vorgemerkt"
  pass "production restore checks the compose contract before it blocks writers"
}

# Die uebrigen Tests ersetzen run_restore. Hier laufen run_restore und
# restore.ts wirklich; nur Object Store und Container sind Attrappen.
test_run_restore_reaches_the_restore_cli() {
  local out="$TMP_DIR/restore-real.out"
  if (
    werkzeug() { werkzeug_aus_dem_checkout "$@"; }
    s3_preflight() { :; }
    # Synthetische Pflichtwerte der ENV-Pruefung; der Object Store ist nicht erreichbar.
    export S3_ENDPOINT=http://127.0.0.1:1 S3_ACCESS_KEY=test S3_SECRET_KEY=test S3_FORCE_PATH_STYLE=true
    export DATABASE_URL=postgresql://test:test@127.0.0.1:1/test AWS_MAX_ATTEMPTS=1
    export DATABASE_APP_URL="$DATABASE_URL" REDIS_URL=redis://127.0.0.1:1
    export AUTH_SECRET=auth-secret-with-at-least-thirty-two-chars NEXTAUTH_URL=http://localhost:3000
    export SMTP_HOST=127.0.0.1 SMTP_PORT=1 SMTP_FROM=test@example.test
    cd /
    validate_restore_args --list
    run_restore --list
  ) >"$out" 2>&1; then
    test_fail "restore --list succeeded against an unreachable object store"
  fi
  assert_not_contains "$out" "Unbekannte Restore-Option"
  assert_contains "$out" "ECONNREFUSED"
  pass "run_restore passes its arguments to the restore CLI"
}

test_failed_production_restore_also_leaves_writers_stopped() {
  local sequence="$TMP_DIR/restore-prod-fail.sequence" out="$TMP_DIR/restore-prod-fail.out"
  local marker="$TMP_DIR/restore-prod-fail.authorization" guard_out="$TMP_DIR/restore-prod-fail.guard.out"
  local migration="$TMP_DIR/restore-prod-fail.migration"
  printf 'source_version=1.0.0\nrequires_db_restore=true\n' >"$migration"
  : >"$sequence"
  if (
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$migration"
    record_step() { printf '%s\n' "$*" >>"$sequence"; }
    load_env() { :; }
    preflight_common() { :; }
    assert_production_env() { :; }
    start_infra() { :; }
    wait_postgres_healthy() { :; }
    wait_seaweedfs_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    compose() { record_step "compose $*"; }
    docker() {
      [[ "${1:-}" == "inspect" ]] && { printf 'false\n'; return 0; }
      return 0
    }
    run_restore() { record_step run-restore-failed; return 17; }
    authorize_database_restore_release() { test_fail "failed restore must not authorize a release"; }
    cmd_restore --latest --production-target \
      --confirm-production-restore "$PRODUCTION_RESTORE_CONFIRMATION" \
      --release-version 1.0.0 \
      --confirm-overwrite
  ) >"$out" 2>&1; then
    test_fail "failed production restore unexpectedly succeeded"
  fi

  assert_before "$sequence" "compose stop app portal worker n8n" "run-restore-failed"
  assert_not_contains "$sequence" "start-apps"
  assert_not_contains "$sequence" "compose start"
  assert_not_contains "$sequence" "compose up"
  assert_key_equals "$marker" target_version 1.0.0
  assert_key_equals "$marker" status pending
  if (
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$migration"
    assert_writer_start_authorized
  ) >"$guard_out" 2>&1; then
    test_fail "a failed production restore did not leave a persistent writer barrier"
  fi
  assert_contains "$guard_out" "nicht nachweislich erfolgreich abgeschlossen"
  # Die Datenbank ist unveraendert, der Vermerk ueber die Migration gilt weiter.
  assert_key_equals "$migration" requires_db_restore true

  (
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$migration"
    authorize_database_restore_release 1.0.0
  ) || test_fail "successful production restore was not authorized"
  assert_key_equals "$marker" status ready
  [[ ! -e "$migration" ]] || test_fail "successful production restore kept the obsolete migration marker"
  pass "failed production restore persists the writer barrier and the migration marker"
}

test_isolated_restore_does_not_stop_production_writers() {
  local sequence="$TMP_DIR/restore-isolated.sequence"
  : >"$sequence"
  (
    record_step() { printf '%s\n' "$*" >>"$sequence"; }
    load_env() { :; }
    preflight_common() { :; }
    assert_production_env() { :; }
    start_infra() { record_step start-infra; }
    wait_postgres_healthy() { :; }
    wait_seaweedfs_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    compose() { record_step "compose $*"; }
    run_restore() { record_step "run-restore $*"; }
    cmd_restore --latest --target-url postgresql://example/restore
  ) >/dev/null 2>&1 || test_fail "isolated restore failed"

  assert_contains "$sequence" "run-restore --latest --target-url postgresql://example/restore"
  assert_not_contains "$sequence" "compose stop"
  pass "isolated restore leaves production writers running"
}

test_smoke_health_rejects_degraded() {
  local out="$TMP_DIR/smoke-degraded.out"
  if (
    curl() { printf '{"status":"degraded"}\n'; }
    sleep() { :; }
    compose() { :; }
    smoke_health
  ) >"$out" 2>&1; then
    test_fail "smoke_health accepted degraded as a successful rollout"
  fi
  assert_contains "$out" "nur status=ok gilt als bereit"
  pass "health smoke rejects degraded dependencies"
}

# /api/health nennt den Lesedienst nicht (docs/adr/0024); die Aktivierung prueft ihn selbst.
test_smoke_health_requires_a_healthy_lesedienst() {
  local out="$TMP_DIR/smoke-lesedienst.out" old_app="$TMP_DIR/app-ohne-lesedienst.yml"
  smoke_with() (
    APP="$1"
    curl() { printf '{"status":"ok"}\n'; }
    sleep() { :; }
    compose() { printf 'compose %s\n' "$*"; }
    docker() { printf '%s' "$LESEDIENST_STATUS"; }
    smoke_health
  )
  LESEDIENST_STATUS=healthy smoke_with "$APP" >"$out" 2>&1 || test_fail "smoke_health rejected a healthy Lesedienst"
  if LESEDIENST_STATUS=unhealthy smoke_with "$APP" >"$out" 2>&1; then
    test_fail "smoke_health accepted an unhealthy Lesedienst"
  fi
  assert_contains "$out" "Lesedienst nicht bereit (unhealthy)"
  assert_contains "$out" "compose logs lesedienst"
  # Ein Rollback-Ziel vor dem Dienst haengt nicht an ihm.
  printf 'services:\n  app:\n    image: a\n' >"$old_app"
  LESEDIENST_STATUS="" smoke_with "$old_app" >"$out" 2>&1 || test_fail "smoke_health requires a Lesedienst the checkout does not define"
  pass "activation requires a healthy Lesedienst if the checkout defines it"
}

# Rotation, setup und disable eines Dienstes starten nur App und Worker neu. Ein
# ausgefallener Lesedienst hielte sonst das alte Token in der Liste.
test_service_restart_of_the_writers_ignores_the_lesedienst() {
  local out="$TMP_DIR/smoke-writers.out"
  writers_with() (
    sleep() { :; }
    compose() { :; }
    docker() { printf 'unhealthy'; }
    local app="$1"
    curl() { printf '{"status":"%s"}\n' "$app"; }
    dienst_restart_writers tcms
  )
  writers_with ok >"$out" 2>&1 || { cat "$out" >&2; test_fail "an unhealthy Lesedienst stopped the restart of app and worker"; }
  if writers_with degraded >"$out" 2>&1; then test_fail "the restart accepted a degraded app"; fi
  assert_contains "$out" "App nach dem Neustart nicht healthy"
  pass "restarting app and worker for a service depends on the app only"
}

test_doctor_checks_isolation_of_the_running_lesedienst() {
  local out="$TMP_DIR/doctor-lesedienst.out"
  lesedienst_zeile() (
    _DOCTOR_ERRS=0
    docker() {
      case "$*" in
        *State.Running*) printf '%s' "${APP_LAEUFT:-true}" ;;
        *State.Health*) printf '%s' "${ZUSTAND-healthy}" ;;
        *Internal*) printf '%s' "${INTERN:-true}" ;;
        *Networks*taxtronik-lesedienst) printf '%s ' ${EIGENE_NETZE:-taxtronik-lesedienst taxtronik-portal-lesedienst} ;;
        *Networks*taxtronik-worker) printf '%s ' ${WORKER_NETZE:-taxtronik-daten taxtronik-lesedienst} ;;
        *Networks*taxtronik-portal) printf '%s ' ${PORTAL_NETZE:-taxtronik-portal-daten taxtronik-portal-lesedienst} ;;
        *Networks*) printf 'taxtronik-daten taxtronik-lesedienst ' ;;
      esac
    }
    _doctor_lesedienst
    printf 'errs=%s\n' "$_DOCTOR_ERRS"
  )
  lesedienst_zeile >"$out"
  assert_contains "$out" "OK       LESEDIENST"
  assert_contains "$out" "errs=0"
  ZUSTAND="" lesedienst_zeile >"$out"
  assert_contains "$out" "FEHLT    LESEDIENST"
  assert_contains "$out" "ungelesen"
  INTERN=false lesedienst_zeile >"$out"
  assert_contains "$out" "nicht internal"
  assert_contains "$out" "errs=1"
  EIGENE_NETZE="taxtronik-daten taxtronik-lesedienst" lesedienst_zeile >"$out"
  assert_contains "$out" "haengt in taxtronik-daten taxtronik-lesedienst"
  assert_contains "$out" "errs=1"
  WORKER_NETZE="taxtronik-daten" lesedienst_zeile >"$out"
  assert_contains "$out" "taxtronik-worker erreicht ihn nicht"
  PORTAL_NETZE="taxtronik-lesedienst" lesedienst_zeile >"$out"
  assert_contains "$out" "taxtronik-portal erreicht ihn nicht"
  # Kein laufender Stack bzw. internes Konfigurations-Gate: keine Zeile.
  APP_LAEUFT=false lesedienst_zeile >"$out"
  assert_not_contains "$out" "LESEDIENST"
  _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1 ZUSTAND="" lesedienst_zeile >"$out"
  assert_not_contains "$out" "LESEDIENST"
  pass "doctor checks state and isolation of the running Lesedienst"
}

# Beide Webdienste sind Pflicht: Eine Kanzlei ohne Portal (oder umgekehrt) gilt
# nicht als aktiviert. Ein Rollback-Ziel vor der Trennung kennt nur app.
test_smoke_health_requires_both_web_services() {
  local out="$TMP_DIR/smoke-portal.out" old_app="$TMP_DIR/app-ohne-portal.yml"
  smoke_with() (
    APP="$1"
    PORTAL_BIND_PORT=3777
    curl() { if [[ "$*" == *:3777/* ]]; then printf '{"status":"%s"}\n' "$PORTAL_STATUS"; else printf '{"status":"ok"}\n'; fi; }
    sleep() { :; }
    compose() { printf 'compose %s\n' "$*"; }
    docker() { printf 'healthy'; }
    smoke_health
  )
  PORTAL_STATUS=ok smoke_with "$APP" >"$out" 2>&1 || { cat "$out" >&2; test_fail "smoke_health rejected two healthy web services"; }
  assert_contains "$out" "Health portal: ok"
  if PORTAL_STATUS=degraded smoke_with "$APP" >"$out" 2>&1; then test_fail "smoke_health accepted a degraded portal"; fi
  assert_contains "$out" "compose logs portal --tail 80"
  assert_contains "$out" "Health-Smoke fuer portal fehlgeschlagen"
  printf 'services:\n  app:\n    image: a\n' >"$old_app"
  PORTAL_STATUS="" smoke_with "$old_app" >"$out" 2>&1 || test_fail "smoke_health requires a portal the checkout does not define"
  pass "activation requires both web services if the checkout defines them"
}

# Rollback vor die Trennung: Compose liesse den Portalcontainer des neuen Stands
# laufen. Er faellt vor dem Start weg, auch beim Stoppen der Schreibdienste.
test_rollback_before_the_split_removes_the_portal_container() {
  local calls="$TMP_DIR/portal-rest.calls" old_app="$TMP_DIR/app-vor-trennung.yml" lauf
  printf 'services:\n  app:\n    image: a\n  n8n:\n    image: b\n' >"$old_app"
  mit_portalrest() (
    APP="$1"; shift
    deployment_method() { printf 'standard'; }
    assert_writer_start_authorized() { :; }
    run_backup_dir_init() { :; }
    attach_running_writers_to_networks() { :; }
    docker() {
      [[ "$1" != ps ]] || { printf 'abc123\n'; return 0; }
      printf 'docker %s\n' "$*" >>"$calls"
    }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    "$@"
  )
  for lauf in start_apps stop_schreibdienste; do
    : >"$calls"
    mit_portalrest "$old_app" "$lauf" >/dev/null || test_fail "$lauf failed on a checkout before the split"
    assert_contains "$calls" "docker rm -f taxtronik-portal"
    : >"$calls"
    mit_portalrest "$APP" "$lauf" >/dev/null || test_fail "$lauf failed on the current checkout"
    assert_not_contains "$calls" "docker rm"
  done
  : >"$calls"
  mit_portalrest "$old_app" start_apps >/dev/null
  assert_before "$calls" "docker rm -f taxtronik-portal" "compose up -d --force-recreate --no-deps app worker n8n"
  : >"$calls"
  mit_portalrest "$old_app" stop_schreibdienste >/dev/null
  assert_contains "$calls" "compose stop app worker n8n"
  pass "a rollback before the split removes the portal container"
}

# Update von einem Webdienst auf zwei: Vor Migration und Wechsel muss der Port
# frei sein, und der Betreiber erfaehrt, was sein Reverse-Proxy braucht.
test_first_portal_start_is_checked_before_the_switch() {
  local out="$TMP_DIR/portal-start.out"
  erster_start() (
    PORTAL_BIND_PORT=3777
    deployment_method() { printf '%s' "${METHODE:-standard}"; }
    portal_port_belegt() { [[ "${BELEGT:-0}" == 1 ]]; }
    docker() {
      case "$*" in
        *taxtronik-portal*) printf '%s' "${PORTAL_LAEUFT:-}" ;;
        *taxtronik-app*) printf '%s' "${APP_DA-abc}" ;;
      esac
    }
    portal_ersten_start_pruefen
  )
  erster_start >"$out" 2>&1 || test_fail "a free port stopped the first portal start"
  assert_contains "$out" "Der Reverse-Proxy muss PORTAL_PUBLIC_URL dorthin leiten"
  assert_contains "$out" "127.0.0.1:3777"
  if BELEGT=1 erster_start >"$out" 2>&1; then test_fail "an occupied port passed the check before the switch"; fi
  assert_contains "$out" "Port 3777 ist belegt"
  # Laeuft das Portal schon, belegt es den Port selbst.
  BELEGT=1 PORTAL_LAEUFT=abc erster_start >"$out" 2>&1 || test_fail "a running portal blocked its own update"
  assert_not_exists_or_empty "$out"
  # Verwaltetes Traefik und Erstinstallation brauchen keinen Hinweis.
  METHODE=traefik erster_start >"$out" 2>&1; assert_not_exists_or_empty "$out"
  APP_DA="" erster_start >"$out" 2>&1; assert_not_exists_or_empty "$out"
  pass "the first portal start is checked before migration and container switch"
}

test_portal_port_check_sees_a_real_listener() {
  local port
  "$NODE_BIN" -e "
    const s = require('node:net').createServer().listen(0, '127.0.0.1', () => {
      require('node:fs').writeFileSync(process.argv[1], String(s.address().port));
    });
    process.stdin.resume(); process.stdin.on('end', () => process.exit(0));
  " "$TMP_DIR/portal-port" < <(sleep 20) &
  local pid=$!
  for _ in {1..100}; do [[ -s "$TMP_DIR/portal-port" ]] && break; sleep 0.1; done
  port="$(<"$TMP_DIR/portal-port")"
  ( PORTAL_BIND_PORT="$port"; echte_portal_port_belegt ) || test_fail "an occupied port was reported as free"
  kill "$pid"; wait "$pid" 2>/dev/null || true
  if ( PORTAL_BIND_PORT="$port"; echte_portal_port_belegt ); then test_fail "a free port was reported as occupied"; fi
  pass "the port check recognizes a listener on the portal port"
}

test_doctor_reports_both_web_services() {
  local out="$TMP_DIR/doctor-webdienste.out"
  webdienste_zeilen() (
    _DOCTOR_ERRS=0
    docker() {
      case "$*" in
        *State.Running*) printf '%s' "${STACK_LAEUFT:-true}" ;;
        *State.Health*taxtronik-app) printf 'healthy' ;;
        *State.Health*taxtronik-portal) printf '%s' "${PORTAL_ZUSTAND-healthy}" ;;
        *.Image*taxtronik-app) printf 'sha256:a' ;;
        *.Image*taxtronik-portal) printf '%s' "${PORTAL_IMAGE:-sha256:a}" ;;
      esac
    }
    _doctor_webdienste
    printf 'errs=%s\n' "$_DOCTOR_ERRS"
  )
  webdienste_zeilen >"$out"
  assert_contains "$out" "OK       WEBDIENST_PORTAL       healthy"
  assert_contains "$out" "errs=0"
  PORTAL_ZUSTAND="" webdienste_zeilen >"$out"
  assert_contains "$out" "FEHLT    WEBDIENST_PORTAL       fehlt: ./taxtronik logs portal"
  assert_contains "$out" "errs=1"
  PORTAL_IMAGE=sha256:b webdienste_zeilen >"$out"
  assert_contains "$out" "verschiedenen Images"
  STACK_LAEUFT=false webdienste_zeilen >"$out"
  assert_not_contains "$out" "WEBDIENST"
  pass "doctor reports the state of both web services"
}

# Nimmt der Dienst Verbindungen nur an, beendet allein das Zeitlimit den Aufruf.
test_smoke_health_gives_up_on_a_silent_service() {
  local out="$TMP_DIR/smoke-silent.out" endless="$TMP_DIR/smoke-silent.endless"
  if (
    curl() {
      [[ " $* " == *" --max-time "[1-9]* ]] || : >"$endless"
      return 28
    }
    sleep() { :; }
    compose() { printf 'compose %s\n' "$*"; }
    smoke_health
  ) >"$out" 2>&1; then
    test_fail "smoke_health accepted a service that never answered"
  fi
  [[ ! -e "$endless" ]] || test_fail "smoke_health waits for an answer without a time limit"
  assert_contains "$out" "compose logs app --tail 80"
  assert_contains "$out" "nur status=ok gilt als bereit"
  pass "health smoke gives up on a service that never answers"
}

test_deploy_readiness_needs_the_tool_container() {
  local out="$TMP_DIR/readiness-werkzeug.out" calls="$TMP_DIR/readiness-werkzeug.calls"
  bereitschaft() (
    : >"$calls"
    database_has_gwg_invariants_for_checkout() { return 0; }
    sleep() { printf 'warten\n' >>"$calls"; }
    werkzeug_docker_attrappe
    TAXTRONIK_DEPLOY_CHANNEL=source TAXTRONIK_IMAGE_PREFIX=taxtronik TAXTRONIK_VERSION=probe
    eval "$1"
    deploy_readiness
  ) >"$out" 2>&1
  if bereitschaft 'IMAGE_FEHLT=1; build_images() { return 1; }; _TAXTRONIK_INTERNAL_WERKZEUG_IMAGE=worker:alt'; then
    test_fail "deploy readiness passed without the tool image"
  fi
  assert_not_contains "$calls" warten
  if bereitschaft 'WERKZEUG_TUT=false'; then test_fail "deploy readiness ignored a failed check"; fi
  [[ "$(grep -c warten "$calls")" == 3 ]] || test_fail "readiness did not retry for ClamAV"
  bereitschaft : || { cat "$out" >&2; test_fail "deploy readiness failed for a ready stack"; }
  assert_contains "$calls" "-e S3_SECRET_KEY_WEB -e S3_SECRET_KEY_PORTAL -e S3_SECRET_KEY_WORKER werkzeug node dist/werkzeug/verify-deploy.js"
  pass "deploy readiness runs in the tool container, retries for ClamAV and fails closed without its image"
}

test_deploy_readiness_rejects_gwg_schema_drift() {
  local out="$TMP_DIR/readiness-gwg-drift.out"
  if (
    GWG_ANSWER_043='gwg_043.policy:gwg_representative.gwg_representative_isolation'
    compose() { fake_gwg_invariant_psql "$@"; }
    docker() { test_fail "host ports must not be inspected after GwG schema drift"; }
    deploy_readiness
  ) >"$out" 2>&1; then
    test_fail "deploy_readiness accepted an incomplete GwG protection schema"
  fi
  assert_contains "$out" "gwg_043.policy:gwg_representative.gwg_representative_isolation"
  assert_contains "$out" "GwG-Datenbankschutz entspricht nicht dem Migrationsstand"
  pass "deploy readiness fails closed on GwG schema drift"
}

test_deploy_readiness_reports_gwg_sql_error_separately() {
  local out="$TMP_DIR/readiness-gwg-error.out"
  if (
    GWG_ANSWER_043=ERROR
    compose() { fake_gwg_invariant_psql "$@"; }
    docker() { test_fail "host ports must not be inspected without a verified GwG schema"; }
    deploy_readiness
  ) >"$out" 2>&1; then
    test_fail "deploy_readiness accepted an unverifiable GwG protection schema"
  fi
  assert_contains "$out" "GwG-Datenbankschutz konnte wegen eines SQL-/Verbindungsfehlers nicht geprueft werden"
  assert_not_contains "$out" "entspricht nicht dem Migrationsstand"
  assert_not_contains "$out" "GwG-Invariante verletzt"
  pass "deploy readiness reports GwG SQL errors separately from schema drift"
}

test_run_migrations_blocks_incomplete_gwg_schema_before_writer_start() {
  local out="$TMP_DIR/migrate-gwg-drift.out" steps="$TMP_DIR/migrate-gwg-drift.steps"
  if (
    GWG_ANSWER_034='gwg_034.trigger:gwg_check.gwg_check_no_hard_delete'
    begin_migration_transition() { printf 'pending\n' >>"$steps"; }
    stop_schreibdienste() { printf 'stop\n' >>"$steps"; }
    compose() {
      if [[ "$*" == "run --rm migrate" ]]; then
        printf 'migrate\n' >>"$steps"
      else
        printf 'gwg-integrity\n' >>"$steps"
        fake_gwg_invariant_psql "$@"
      fi
    }
    run_migrations
    printf 'writer-start\n' >>"$steps"
  ) >"$out" 2>&1; then
    test_fail "run_migrations accepted an incomplete GwG protection schema"
  fi

  assert_file_equals "$steps" $'pending\nstop\nmigrate\ngwg-integrity'
  assert_contains "$out" "gwg_034.trigger:gwg_check.gwg_check_no_hard_delete"
  assert_contains "$out" "GwG-Datenbankschutz ist unvollstaendig; neue Writer werden nicht aktiviert"
  assert_not_contains "$steps" "writer-start"
  pass "migration flow validates GwG guards before any writer can start"
}

# Ohne Halt verklemmten sich Migrationen und laufende Kanzlei (Deadlock).
test_run_migrations_stops_writers_only_for_pending_migrations() {
  local steps="$TMP_DIR/migrate-halt.steps" bedarf erwartet
  for bedarf in true unknown false; do
    : >"$steps"
    (
      MIGRATION_PENDING="$TMP_DIR/migrate-halt.pending"
      begin_migration_transition() { printf 'requires_db_restore=%s\n' "$bedarf" >"$MIGRATION_PENDING"; }
      stop_schreibdienste() { printf 'stop\n' >>"$steps"; }
      compose() { printf '%s\n' "$*" >>"$steps"; }
      database_has_gwg_invariants_for_checkout() { return 0; }
      run_migrations
    ) >/dev/null 2>&1 || test_fail "run_migrations failed for requires_db_restore=$bedarf"
    erwartet=$'stop\nrun --rm migrate'
    [[ "$bedarf" != "false" ]] || erwartet="run --rm migrate"
    assert_file_equals "$steps" "$erwartet"
  done
  : >"$steps"
  if (
    MIGRATION_PENDING="$TMP_DIR/migrate-halt.pending"
    begin_migration_transition() { printf 'requires_db_restore=true\n' >"$MIGRATION_PENDING"; }
    stop_schreibdienste() { return 1; }
    compose() { printf '%s\n' "$*" >>"$steps"; }
    run_migrations
  ) >/dev/null 2>&1; then
    test_fail "run_migrations continued although the writers could not be stopped"
  fi
  assert_file_equals "$steps" ""
  pass "writers stop before pending migrations and keep running without them"
}

test_run_migrations_reports_gwg_sql_error_before_writer_start() {
  local out="$TMP_DIR/migrate-gwg-error.out" steps="$TMP_DIR/migrate-gwg-error.steps"
  if (
    GWG_ANSWER_034=ERROR
    begin_migration_transition() { printf 'pending\n' >>"$steps"; }
    stop_schreibdienste() { printf 'stop\n' >>"$steps"; }
    compose() {
      if [[ "$*" == "run --rm migrate" ]]; then
        printf 'migrate\n' >>"$steps"
      else
        printf 'gwg-integrity\n' >>"$steps"
        fake_gwg_invariant_psql "$@"
      fi
    }
    run_migrations
    printf 'writer-start\n' >>"$steps"
  ) >"$out" 2>&1; then
    test_fail "run_migrations accepted an unverifiable GwG protection schema"
  fi

  assert_file_equals "$steps" $'pending\nstop\nmigrate\ngwg-integrity'
  assert_contains "$out" "SQL-/Verbindungsfehler (Exit 3), keine Aussage ueber den Schutz"
  assert_contains "$out" 'relation "information_schema.columns" does not exist'
  assert_contains "$out" "GwG-Datenbankschutz konnte wegen eines SQL-/Verbindungsfehlers nicht geprueft werden"
  assert_not_contains "$out" "GwG-Datenbankschutz ist unvollstaendig"
  assert_not_contains "$out" "GwG-Invariante verletzt"
  pass "migration flow reports an unverifiable GwG schema as SQL error and starts no writer"
}

# Nur ein eindeutiges `f` der Schema-Sonde gilt als Erstdeploy ohne
# Pflichtbackup. Eine gescheiterte oder unklare Sonde stoppt vor der Migration
# und zeigt den psql-Fehler, statt ihn als Erstdeploy zu verschlucken.
test_pre_migration_backup_requires_a_proven_first_deploy() {
  local out="$TMP_DIR/pre-migration-backup.out" steps="$TMP_DIR/pre-migration-backup.steps"
  : >"$steps"
  (
    compose() { printf 't\n'; }
    run_backup() { printf 'backup\n' >>"$steps"; }
    backup_before_migrations
    printf 'migrate\n' >>"$steps"
  ) >"$out" 2>&1 || test_fail "existing schema did not run the pre-migration backup"
  assert_file_equals "$steps" $'backup\nmigrate'

  : >"$steps"
  (
    compose() { printf 'f\n'; }
    run_backup() { printf 'backup\n' >>"$steps"; }
    backup_before_migrations
    printf 'migrate\n' >>"$steps"
  ) >"$out" 2>&1 || test_fail "proven first deploy was blocked"
  assert_file_equals "$steps" 'migrate'
  assert_contains "$out" "Erstdeploy erkannt"

  : >"$steps"
  if (
    compose() { printf 'psql: error: connection to server failed\n' >&2; return 2; }
    run_backup() { printf 'backup\n' >>"$steps"; }
    backup_before_migrations
    printf 'migrate\n' >>"$steps"
  ) >"$out" 2>&1; then
    test_fail "failed schema probe was treated as a first deploy"
  fi
  assert_file_equals "$steps" ''
  assert_contains "$out" "psql: error: connection to server failed"
  assert_contains "$out" "ohne Pflichtbackup wird nicht migriert"
  assert_not_contains "$out" "Erstdeploy erkannt"

  : >"$steps"
  if (
    compose() { :; }
    run_backup() { printf 'backup\n' >>"$steps"; }
    backup_before_migrations
    printf 'migrate\n' >>"$steps"
  ) >"$out" 2>&1; then
    test_fail "empty schema probe answer was treated as a first deploy"
  fi
  assert_file_equals "$steps" ''
  assert_contains "$out" "lieferte '' statt t oder f"
  pass "pre-migration backup is skipped only for a proven first deploy and a failed probe stops the migration"
}

test_backup_manifest_detects_tampering() {
  local root="$TMP_DIR/full-backup" keys="$TMP_DIR/manifest-keys" out="$TMP_DIR/manifest.out"
  mkdir -p "$root"
  printf 'dump-bytes' >"$root/full-backup.tar.age"
  node_host "$REPO_ROOT/scripts/backup/manifest.mjs" generate-key --out-dir "$keys" >/dev/null
  node_host "$REPO_ROOT/scripts/backup/manifest.mjs" create \
    --root "$root" --private-key "$keys/backup-manifest-private.pem" \
    --version 1.2.3 --commit 0123456789012345678901234567890123456789 >/dev/null
  node_host "$REPO_ROOT/scripts/backup/manifest.mjs" verify \
    --root "$root" --public-key "$keys/backup-manifest-public.pem" >"$out"
  assert_contains "$out" "Signatur und SHA-256-Inventar gueltig"
  printf 'tampered' >>"$root/full-backup.tar.age"
  if node_host "$REPO_ROOT/scripts/backup/manifest.mjs" verify \
    --root "$root" --public-key "$keys/backup-manifest-public.pem" >"$out" 2>&1; then
    test_fail "backup manifest accepted modified payload"
  fi
  assert_contains "$out" "VERAENDERT: full-backup.tar.age"
  pass "signed backup manifest detects payload tampering"
}

test_n8n_dump_publishes_only_a_complete_archive() {
  local dest="$TMP_DIR/n8n-dumps" mode out="$TMP_DIR/n8n-result"
  mkdir -p "$dest"
  for mode in interrupted empty unreadable valid; do
    if (
      docker() {
        case " $* " in
          *' pg_dump '*)
            [[ "$mode" == empty ]] || printf 'dump-%s' "$mode"
            [[ "$mode" != interrupted ]] ;;
          *' pg_restore --list '*) [[ "$(cat)" == dump-valid ]] ;;
          *) return 1 ;;
        esac
      }
      run_backup_n8n "$dest"
    ) >"$out" 2>&1; then
      [[ "$mode" == valid ]] || test_fail "n8n backup reported success for $mode"
    else
      [[ "$mode" != valid ]] || test_fail "valid n8n backup failed"
      [[ -z "$(ls -A "$dest")" ]] || test_fail "$mode left an incomplete n8n backup"
    fi
  done
  local dumps=("$dest"/n8n-db-*.dump)
  [[ "${#dumps[@]}" == 1 && -f "${dumps[0]}" ]] || test_fail "missing n8n dump"
  assert_file_equals "${dumps[0]}" dump-valid
  [[ "$(file_mode "${dumps[0]}")" == 600 ]] || test_fail "n8n dump is not private"
  pass "n8n backup publishes a private archive only after dump and archive check succeed"
}

test_object_export_propagates_bucket_failure() {
  local dest="$TMP_DIR/object-export" calls="$TMP_DIR/object-export-calls"
  if (
    require_cmd() { :; }
    prepare_backup_host_dir() { :; }
    resolve_backup_host_dir() { printf '%s\n' "$TMP_DIR"; }
    S3_ACCESS_KEY=test S3_SECRET_KEY=test BACKUP_OBJECT_BUCKETS='first second'
    docker() { printf '%s\n' "$*" >>"$calls"; return 1; }
    run_backup_files "$dest"
  ) >/dev/null 2>&1; then test_fail "failed object export reported success"; fi
  assert_contains "$calls" 's3://first'
  assert_not_contains "$calls" 's3://second'
  [[ ! -e "$dest/manifest.txt" ]] || test_fail "incomplete export has a manifest"
  pass "failed bucket transfer stops the full-backup export before the manifest"
}

# Ein halbes Manifest neben vollstaendigen Dateien saehe wie ein fertiger Export aus.
test_object_export_has_a_complete_manifest_or_none() {
  local dest out="$TMP_DIR/object-manifest.out" fall
  exportieren() (
    require_cmd() { :; }
    prepare_backup_host_dir() { :; }
    resolve_backup_host_dir() { printf '%s\n' "$TMP_DIR"; }
    docker() { :; }
    S3_ACCESS_KEY=test S3_SECRET_KEY=test BACKUP_OBJECT_BUCKETS='first second'
    # Laenger als 1 KiB: Bei dieser Grenze passt nur der Anfang des Manifests.
    BACKUP_OBJECT_ENDPOINT="http://$(printf 'x%.0s' {1..1100}):8333"
    case "$1" in
      voll) trap '' XFSZ; ulimit -f 1 ;;
    esac
    run_backup_files "$2"
  )
  for fall in voll ohne-fehler; do
    dest="$TMP_DIR/object-manifest-$fall"
    if exportieren "$fall" "$dest" 2>&1 | cat >"$out"; then
      [[ "$fall" == ohne-fehler ]] || test_fail "$fall: an incomplete manifest was reported as success"
    else
      [[ "$fall" != ohne-fehler ]] || { cat "$out" >&2; test_fail "complete export failed"; }
      [[ -z "$(find "$dest" -name 'manifest.txt*')" ]] || test_fail "$fall: a part of the manifest is left behind"
      assert_contains "$out" 'manifest.txt des Object-Store-Exports konnte nicht geschrieben werden'
    fi
  done
  assert_contains "$dest/manifest.txt" 'buckets=first,second'
  assert_contains "$dest/manifest.txt" 'created_utc=2'
  pass "an object export has a complete manifest or none"
}

# Der aws-cli-Container schrieb als root: Ohne root scheiterte das Loeschen des
# Klartext-Stagings, backup-full blieb unversiegelt und jeder weitere brach ab.
test_full_backup_staging_is_removable_without_root() {
  local ablage="$TMP_DIR/staging-fremd" calls="$TMP_DIR/staging-fremd.calls" out="$TMP_DIR/staging-fremd.out"
  local sicherung="$TMP_DIR/staging-fremd/full/20261226T010000Z" weg fall
  loeschen() (
    BACKUP_HOST_DIR="$ablage"
    # Ein Verzeichnis ohne Schreibrecht sperrt wie ein fremder Eigentuemer; root
    # haelt das nicht auf.
    if [[ "$(id -u)" == 0 ]]; then rm() { return 1; }; fi
    docker() {
      printf '%s\n' "$*" >>"$calls"
      [[ "$fall" == loeschbar && " $* " == *" -v $sicherung:/sicherung "* && "${*: -1}" == /sicherung/.staging ]] || return 1
      chmod -R u+w "$sicherung/.staging"
      command rm -rf -- "$sicherung/.staging"
    }
    case "$weg" in
      laufend) remove_full_backup_staging "$sicherung/.staging" ;;
      verwaist) cleanup_abandoned_full_backup_staging ;;
    esac
    printf 'Ablauf fortgesetzt\n'
  )
  for weg in laufend verwaist; do
    for fall in loeschbar gescheitert; do
      mkdir -p "$sicherung/.staging/object-store-byte-export/gobd"
      printf 'Klartext' >"$sicherung/.staging/object-store-byte-export/gobd/akte.pdf"
      chmod 0555 "$sicherung/.staging/object-store-byte-export/gobd"
      : >"$calls"
      # Eigene bash-Optionen: Wie im Lauf beendet ein Fehler den Ablauf.
      set +e; ( set -e; loeschen ) >"$out" 2>&1; set -e
      assert_contains "$calls" "run --rm --network none --read-only --user 0:0 --cap-drop ALL"
      if [[ "$fall" == loeschbar ]]; then
        [[ ! -e "$sicherung/.staging" ]] || { cat "$out" >&2; test_fail "$weg: plaintext staging left behind"; }
        [[ -d "$sicherung" ]] || test_fail "$weg: more than the staging was deleted"
        assert_contains "$out" "Ablauf fortgesetzt"
      else
        assert_not_contains "$out" "Ablauf fortgesetzt"
        assert_contains "$out" "als root entfernen: $sicherung/.staging"
        chmod -R u+w "$ablage"
      fi
    done
  done
  # Neue Exporte gehoeren dem Betreiber.
  : >"$calls"
  (
    require_cmd() { :; }
    docker() { printf '%s\n' "$*" >>"$calls"; }
    BACKUP_HOST_DIR="$ablage" S3_ACCESS_KEY=test S3_SECRET_KEY=test BACKUP_OBJECT_BUCKETS=gobd
    run_backup_files "$ablage/export"
  ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "the export failed"; }
  assert_contains "$calls" "--user $(id -u):$(id -g) "
  assert_contains "$calls" "-e HOME=/tmp "
  pass "plaintext staging is removable without root and new exports belong to the operator"
}

test_object_export_validates_bucket_paths_before_transfer() {
  local invalid calls="$TMP_DIR/invalid-bucket-calls" dest="$TMP_DIR/invalid-bucket-export"
  for invalid in '  ' '*' 'good ../bad' 'buckets.txt' 'manifest.txt'; do
    if (
      require_cmd() { :; }
      prepare_backup_host_dir() { :; }
      resolve_backup_host_dir() { echo "$TMP_DIR"; }
      docker() { echo called >>"$calls"; }
      BACKUP_OBJECT_BUCKETS="$invalid" S3_ACCESS_KEY=test S3_SECRET_KEY=test run_backup_files "$dest"
    ) >/dev/null 2>&1; then test_fail "invalid bucket list accepted"; fi
  done
  [[ ! -e "$calls" && ! -e "$dest" ]] || test_fail "invalid list already started the export"
  local actual
  actual="$(BACKUP_OBJECT_BUCKETS=$'first\tsecond\nthird' object_store_backup_buckets)"
  [[ "$actual" == $'first\nsecond\nthird' ]] || test_fail "custom bucket list misread"
  pass "object export checks literal bucket paths before creating any files"
}

test_tcms_backup_rejects_unavailable_volume_inventory() {
  if (
    tcms_deployment_mode() { echo managed; }
    docker() { return 1; }
    backup_tcms_with_upload "$TMP_DIR/tcms-unavailable"
  ) >"$TMP_DIR/tcms-inventory.log" 2>&1; then test_fail "unknown TCMS volume state treated as empty"; fi
  assert_contains "$TMP_DIR/tcms-inventory.log" 'TCMS-Datenvolumes konnten nicht abgefragt werden'
  pass "TCMS backup stops when Docker cannot report its volumes"
}

test_run_backup_uses_resolved_host_path() {
  local root="$TMP_DIR/run-backup-host-root"
  local captured="$TMP_DIR/run-backup-host-path"
  mkdir -p "$root/infra/compose"

  (
    ROOT="$root"
    BACKUP_HOST_DIR="../../operator-backups"
    BACKUP_LOCAL_DIR="/app/backups"
    ensure_s3_ready_for_backup() { :; }
    werkzeug() { [[ " $* " =~ \ -e\ BACKUP_LOCAL_DIR=([^\ ]+)\  ]] && printf '%s\n' "${BASH_REMATCH[1]}" >"$captured"; }
    run_backup
  ) >/dev/null

  assert_file_equals "$captured" "$root/operator-backups"
  pass "host backup maps the compose backup directory instead of using the container path"
}

# Regel BACKUP-DRILL-INTEGRITY-001: Der Worker bindet nur restore-drill ein. Darf
# backup-dir-init auf der Ablage nichts anlegen (NFS mit root_squash), entsteht das
# Verzeichnis durch den Operator; ein vorhandenes bleibt samt Inhalt. Docker hat dort
# ebenso wenig Rechte und braucht den Durchgang, auch nach spaeteren Sicherungen.
test_backup_dir_init_prepares_the_worker_drill_directory() {
  local root="$TMP_DIR/drill-ablage" out="$TMP_DIR/drill-ablage.out" lauf
  mkdir -p "$root/infra/compose"
  for lauf in erster zweiter; do
    (
      ROOT="$root" BACKUP_HOST_DIR="../../sicherung"
      docker() { :; }
      compose() { return 1; }
      run_backup_dir_init
    ) >"$out" 2>&1 || test_fail "$lauf Lauf: a failing backup-dir-init stopped the start"
    assert_contains "$out" "backup-dir-init konnte den Bind-Mount nicht korrigieren"
    [[ "$(file_mode "$root/sicherung/restore-drill")" == "700" ]] || test_fail "$lauf Lauf: restore-drill is not private"
    [[ "$lauf" == erster ]] || [[ -e "$root/sicherung/restore-drill/laufkopie" ]] || test_fail "restore-drill was replaced"
    : >"$root/sicherung/restore-drill/laufkopie"
    ( ROOT="$root" BACKUP_HOST_DIR="../../sicherung"; prepare_backup_host_dir ) >/dev/null 2>&1
    [[ "$(file_mode "$root/sicherung")" == "771" ]] || test_fail "$lauf Lauf: docker cannot reach restore-drill"
  done
  rm -rf -- "$root/sicherung"
  (
    ROOT="$root" BACKUP_HOST_DIR="../../sicherung"
    docker() { :; }
    compose() { :; }
    run_backup_dir_init
  ) >"$out" 2>&1 || test_fail "backup-dir-init failed"
  [[ "$(file_mode "$root/sicherung")" == "770" ]] || test_fail "the backup directory is open without need"
  pass "the drill directory of the worker exists before the worker starts"
}

test_run_backup_respects_explicit_staging_path() {
  local root="$TMP_DIR/run-backup-staging-root"
  local staging="$TMP_DIR/run-backup-staging"
  local captured="$TMP_DIR/run-backup-staging-path"
  mkdir -p "$root" "$staging"

  (
    ROOT="$root"
    BACKUP_LOCAL_DIR="/app/backups"
    ensure_s3_ready_for_backup() { :; }
    werkzeug() { [[ " $* " =~ \ -e\ BACKUP_LOCAL_DIR=([^\ ]+)\  ]] && printf '%s\n' "${BASH_REMATCH[1]}" >"$captured"; }
    run_backup "$staging"
  ) >/dev/null

  assert_file_equals "$captured" "$staging"
  pass "full backup can override the host backup target with its staging directory"
}

# Regel: Ein gestoerter Object Store verhindert keine lokale Sicherung. Der Lauf
# endet mit Fehler, und jede Datenbank wird fuer sich gesichert.
test_backup_keeps_local_dumps_when_the_object_store_is_down() {
  local root="$TMP_DIR/backup-ohne-s3" steps="$TMP_DIR/backup-ohne-s3.steps" out="$TMP_DIR/backup-ohne-s3.out" fall
  mkdir -p "$root/infra/compose"
  sicherung_ohne_s3() {
    : >"$steps"
    (
      ROOT="$root" BACKUP_HOST_DIR="../../dumps"
      load_env() { :; }; preflight_common() { :; }; assert_production_env() { :; }
      require_cmd() { :; }
      wait_postgres_healthy() { echo datenbank-bereit >>"$steps"; }
      wait_seaweedfs_healthy() { [[ "$fall" != ungesund ]] || die "SeaweedFS nicht healthy."; }
      sync_postgres_roles_from_env() { :; }; attach_running_writers_to_networks() { :; }
      compose() {
        printf 'compose %s\n' "$*" >>"$steps"
        [[ "$fall" != start-scheitert || "$*" != "--infra up -d" ]]
      }
      s3_preflight() { [[ "$fall" == gesund ]]; }
      # Wie runner.ts: erst die lokale Datei, danach der Upload.
      werkzeug() { echo dump >"$root/dumps/taxtronik.dump"; echo hauptdump >>"$steps"; [[ "$fall" == gesund ]]; }
      backup_tcms_with_upload() { echo tcms >>"$steps"; [[ "$fall" == gesund ]] || die "TCMS-Sicherung beendet."; }
      backup_fibu_with_upload() { echo fibu >>"$steps"; [[ "$fall" == gesund ]] || die "fibu-Sicherung beendet."; }
      cmd_backup
    ) >"$out" 2>&1
  }
  for fall in ungesund start-scheitert; do
    rm -rf "$root/dumps"
    if sicherung_ohne_s3; then test_fail "backup without object store reported success ($fall)"; fi
    [[ -s "$root/dumps/taxtronik.dump" ]] || { cat "$out" >&2; test_fail "no local dump without object store ($fall)"; }
    assert_before "$steps" hauptdump tcms
    assert_before "$steps" tcms fibu
    assert_contains "$out" "TaxTronik-Backup fehlgeschlagen. TCMS-Backup fehlgeschlagen. fibu-Backup fehlgeschlagen. Bereits geschriebene Dumps liegen lokal unter $root/dumps"
    assert_not_contains "$out" "Backup fertig"
  done
  # Compose bricht am Object Store ab: Die Datenbank startet dann einzeln.
  assert_before "$steps" "compose --infra up -d --no-deps postgres" datenbank-bereit
  fall=gesund
  sicherung_ohne_s3 || { cat "$out" >&2; test_fail "backup with a reachable object store failed"; }
  assert_contains "$out" "Backup fertig"
  assert_not_contains "$steps" "--no-deps postgres"
  pass "a failing object store neither prevents local dumps nor hides the failed backup"
}

# Regel: Der Restore aus einer lokalen Datei braucht den Object Store nicht.
test_restore_from_a_file_does_not_need_the_object_store() {
  local sequence="$TMP_DIR/restore-ohne-s3.sequence" out="$TMP_DIR/restore-ohne-s3.out" dump="$TMP_DIR/restore-ohne-s3.dump"
  printf 'PGDMP\n' >"$dump"
  restore_ohne_s3() {
    : >"$sequence"
    (
      stub_restore_steps "$sequence"
      start_infra() { record_step start-infra; return 1; }
      wait_postgres_healthy() { record_step datenbank-bereit; }
      cmd_restore "$@" --target-url postgresql://example/db --confirm-overwrite
    ) >"$out" 2>&1
  }
  restore_ohne_s3 --file "$dump" || { cat "$out" >&2; test_fail "restore from a file needs the object store"; }
  assert_before "$sequence" "compose --infra up -d --no-deps postgres" datenbank-bereit
  assert_before "$sequence" datenbank-bereit "run-restore --file"
  if restore_ohne_s3 --latest; then test_fail "restore from the bucket ignored the failed infrastructure"; fi
  assert_not_contains "$sequence" run-restore
  pass "restore from a local file works without the object store, restore from the bucket does not"
}

# Regel: Ein zurueckgespieltes Volume ohne Compose-Labels enthaelt TCMS-Daten.
test_tcms_backup_finds_a_volume_without_compose_labels() {
  local name
  volume_vorhanden() (
    COMPOSE_PROJECT_NAME="$1"
    docker() {
      case "$*" in
        *label=com.docker.compose.volume=tcms-db-data*) [[ -z "${MIT_LABEL:-}" ]] || printf 'irgendwo\n' ;;
        'volume ls -q') printf 'compose_tcms-db-data-alt\ncompose_tcms-db-data\n' ;;
        *) return 1 ;;
      esac
    }
    tcms_database_volume_exists
  )
  volume_vorhanden compose || test_fail "TCMS volume without labels treated as missing"
  MIT_LABEL=1 volume_vorhanden anderes || test_fail "labelled TCMS volume treated as missing"
  for name in anderes compose_tcms-db-data; do
    if volume_vorhanden "$name"; then test_fail "foreign volume counted as TCMS data ($name)"; fi
  done
  pass "TCMS backup recognises its volume by label or by exact name"
}

MOCK_SOURCE_COMMIT=cccccccccccccccccccccccccccccccccccccccc
MOCK_TARGET_COMMIT=dddddddddddddddddddddddddddddddddddddddd

# Gemeinsame Stubs fuer Update-Ablauftests: alles ausser Git, Remote-Auswahl und
# der S-04-Signaturentscheidung. Pfade und der Signer-Default zeigen in den
# Test-Root, damit kein Host-/etc/taxtronik das Ergebnis beeinflusst.
stub_update_runtime() {
  ROOT="${OPS_MOCK_ROOT:-$TMP_DIR/mock-update-root}"
  ENVFILE="$ROOT/.env"
  STATE="$ROOT/.state"
  MIGRATION_PENDING="$ROOT/.migration-pending"
  DB_RESTORE_AUTHORIZATION="$ROOT/.database-restored"
  UPDATE_HANDOFF="$ROOT/.update-handoff"
  TAXTRONIK_SOURCE_ALLOWED_SIGNERS_DEFAULT="${OPS_SIGNERS_DEFAULT:-$TMP_DIR/absent-default-allowed-signers}"
  mkdir -p "$ROOT"

  record_step() { printf '%s\n' "$*" >>"$OPS_SEQUENCE"; }
  require_cmd() { :; }
  # Bei verwaltetem fibu haelt der Lauf ab hier auch die fibu-Sperre.
  prepare_env_interactive() { record_step prepare-env; [[ -z "${OPS_GIT_HINTERGRUND:-}" ]] || fibu_sperren; }
  load_env() { record_step load-env; }
  prepare_source_version_for_checkout() { record_step prepare-source-version; }
  preflight_common() { record_step preflight; }
  assert_production_env() { record_step assert-production; }
  require_release_version() { record_step require-version; }
  assert_no_database_restore_pending() { :; }
  # Hermetisch: Ablaufbetrieb kommt ausschliesslich aus OPS_NODE_ENV.
  NODE_ENV="${OPS_NODE_ENV:-test}"
  if [[ "${OPS_RELEASE_CHANNEL:-0}" == "1" ]]; then
    TAXTRONIK_DEPLOY_CHANNEL=release
    images_from_registry() { return 0; }
    resolve_release_contract() {
      record_step resolve-release-contract
      UPDATE_COMMIT_SHA="$MOCK_TARGET_COMMIT"
    }
    fetch_verified_release_tag() { record_step "fetch-verified-release-tag $*"; }
  else
    TAXTRONIK_DEPLOY_CHANNEL=source
    images_from_registry() { return 1; }
  fi
  start_infra() { record_step start-infra; }
  wait_postgres_healthy() { record_step wait-postgres; }
  sync_postgres_roles_from_env() { record_step sync-roles; }
  werkzeug_image() { printf 'worker:installiert'; }
  run_backup() {
    [[ "$_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE" == worker:installiert ]] || \
      test_fail "mandatory backup does not use the installed worker image"
    record_step backup-old-checkout; return "${OPS_BACKUP_STATUS:-0}"
  }
  prepare_release_contract() { record_step prepare-release-contract; }
  provide_images() { record_step provide-images; }
  assert_app_env_schema() {
    record_step assert-app-env-schema
    [[ "${OPS_SCHEMA_STATUS:-0}" == "0" ]] || die "Konfiguration verletzt das Schema des Ziel-Images (Test)."
  }
  provide_traefik_for_deploy() { record_step provide-traefik; }
  provide_signal_for_deploy() { record_step provide-signal; }
  run_migrations() { record_step migrate; }
  start_signal_for_deploy() { record_step start-signal; }
  start_apps_for_activation() { record_step "start-apps $*"; }
  smoke_health() { record_step smoke-health; }
  smoke_public_frontend() { record_step smoke-public-frontend; }
  smoke_client_ip() { record_step smoke-client-ip; }
  deploy_readiness() { record_step deploy-readiness; }
  finalize_release_contract() { record_step finalize-release-contract; }
  reexec_updated_operator() { record_step reexec-updated-operator; }
  image_tag() { printf 'test-version'; }
}

# Wie `git gc --auto` nach fetch, merge und clone: ein Prozess, der git
# ueberlebt und dessen offene Dateien erbt. OPS_GIT_HINTERGRUND: PID-Liste.
git_im_hintergrund() {
  [[ -n "${OPS_GIT_HINTERGRUND:-}" && " $* " =~ \ (fetch|merge|clone)\  ]] || return 0
  sleep 60 >/dev/null 2>&1 &
  printf '%s %s\n' "$!" "${BASH_REMATCH[1]}" >>"$OPS_GIT_HINTERGRUND"
}

# Ablauf mit Git-Attrappe: OPS_CHECKOUT_CHANGES=1 liefert einen neuen
# Ziel-Commit, sonst steht origin/main auf dem installierten Commit. Die
# S-04-Entscheidung wird nur protokolliert; echte Signaturen pruefen die
# run_real_git_update-Tests.
run_mock_update() (
  stub_update_runtime
  git() {
    record_step "git $*"
    record_step "git-umask $(umask) $*"
    git_im_hintergrund "$@"
    if [[ "$*" == "-C $ROOT rev-parse HEAD" ]]; then
      if [[ -f "$ROOT/.mock-checkout-advanced" ]]; then printf '%s\n' "$MOCK_TARGET_COMMIT"
      else printf '%s\n' "$MOCK_SOURCE_COMMIT"; fi
      return 0
    fi
    if [[ "$*" == "-C $ROOT rev-parse --verify --quiet origin/main^{commit}" ]]; then
      if [[ "${OPS_CHECKOUT_CHANGES:-0}" == "1" ]]; then printf '%s\n' "$MOCK_TARGET_COMMIT"
      else printf '%s\n' "$MOCK_SOURCE_COMMIT"; fi
      return 0
    fi
    if [[ "$*" == "merge --ff-only "* && "${OPS_CHECKOUT_CHANGES:-0}" == "1" ]]; then
      : >"$ROOT/.mock-checkout-advanced"
    fi
    if [[ "$*" == "-C $ROOT merge-base --is-ancestor "* ]]; then return 0; fi
  }
  deployment_git_remote() { printf 'origin'; }
  assert_source_update_trust_ready() { record_step source-trust-ready; }
  authorize_source_update_target() { record_step "authorize-source-update $*"; }
  cmd_update
)

# Ablauf mit echtem Git und echter S-04-Pruefung gegen einen geklonten Checkout
# (OPS_MOCK_ROOT); nur Docker/DB/Build sind ersetzt.
run_real_git_update() (
  stub_update_runtime
  cmd_update
)

test_update_backs_up_old_checkout_before_fetch() {
  local sequence="$TMP_DIR/update-order.log" out="$TMP_DIR/update-order.out"
  local root="$TMP_DIR/mock-update-order-root"
  : >"$sequence"
  OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" run_mock_update >"$out" 2>&1 || test_fail "mock update failed"
  assert_before "$sequence" "source-trust-ready" "backup-old-checkout"
  assert_before "$sequence" "backup-old-checkout" "git fetch origin"
  assert_before "$sequence" "git fetch origin" "authorize-source-update $MOCK_SOURCE_COMMIT $MOCK_SOURCE_COMMIT"
  assert_before "$sequence" "authorize-source-update" "git merge --ff-only $MOCK_SOURCE_COMMIT"
  assert_before "$sequence" "backup-old-checkout" "git merge --ff-only $MOCK_SOURCE_COMMIT"
  assert_before "$sequence" "git merge --ff-only $MOCK_SOURCE_COMMIT" "provide-images"
  assert_contains "$sequence" "git-umask 0022 merge --ff-only $MOCK_SOURCE_COMMIT"
  assert_contains "$sequence" "git-umask 0077 fetch origin"
  assert_not_contains "$sequence" "merge --ff-only origin/main"
  # B-05: Schemapruefung im Ziel-Image nach provide_images, vor der Migration.
  assert_before "$sequence" "provide-images" "assert-app-env-schema"
  assert_before "$sequence" "assert-app-env-schema" "migrate"
  # B3: Client-IP-Smoke nach dem oeffentlichen Smoke, vor Readiness und
  # Finalisierung des Last-Good-Vertrags.
  assert_before "$sequence" "smoke-public-frontend" "smoke-client-ip"
  assert_before "$sequence" "smoke-client-ip" "deploy-readiness"
  assert_before "$sequence" "smoke-client-ip" "finalize-release-contract"
  pass "update completes mandatory old-checkout backup before fetch and merge"
}

# B-05 (b): Ein Schemafehler des Ziel-Images stoppt das Update vor jeder
# Migration und jedem Containerwechsel.
test_update_schema_error_stops_before_migration() {
  local sequence="$TMP_DIR/update-schema.log" out="$TMP_DIR/update-schema.out"
  local root="$TMP_DIR/mock-update-schema-root"
  : >"$sequence"
  if OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_SCHEMA_STATUS=1 run_mock_update >"$out" 2>&1; then
    test_fail "update continued after a schema error of the target image"
  fi
  assert_before "$sequence" "provide-images" "assert-app-env-schema"
  assert_not_contains "$sequence" "migrate"
  assert_not_contains "$sequence" "start-apps"
  assert_not_contains "$sequence" "finalize-release-contract"
  pass "a schema error of the target image stops the update before migration and activation"
}

# Gegenpruefung 14: Nach einem gescheiterten Update hielt das Aufraeumen des
# Repositorys die geerbte Sperre; der naechste Versuch wurde abgewiesen.
test_background_git_cleanup_never_keeps_the_run_lock() {
  local sequence="$TMP_DIR/git-hintergrund.log" out="$TMP_DIR/git-hintergrund.out" root="$TMP_DIR/git-hintergrund-root"
  local pids="$TMP_DIR/git-hintergrund.pids" fall erwartet pid befehl sperre FIBU_SECRETS_DIR="$root/fibu-geheim"
  mkdir -p "$root"; : >"$root/.state.lock"
  sperre_nach() {
    : >"$pids"; : >"$sequence"; rm -rf -- "$TMP_DIR/git-hintergrund-signal" "$FIBU_SECRETS_DIR"
    if OPS_GIT_HINTERGRUND="$pids" OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" "$1" >"$out" 2>&1; then
      cat "$out" >&2; test_fail "$1 did not fail"
    fi
    [[ "$(cut -d' ' -f2 "$pids" | xargs)" == "$2" ]] || { cat "$out" "$pids" >&2; test_fail "$1: unexpected git calls"; }
    while read -r pid befehl; do
      kill -0 "$pid" 2>/dev/null || test_fail "$1: background process of git $befehl already ended"
    done <"$pids"
    [[ -s "$FIBU_SECRETS_DIR/sperre" ]] || test_fail "$1: the run never took the fibu lock"
    for sperre in "$root/.state.lock" "$FIBU_SECRETS_DIR/sperre"; do
      flock -n "$sperre" true || test_fail "$1: background git cleanup still holds ${sperre##*/}"
    done
    while read -r pid befehl; do kill "$pid" 2>/dev/null || true; done <"$pids"
  }
  gescheitertes_update() { OPS_SCHEMA_STATUS=1 run_mock_update; }
  release_update() (
    eval "echtes_$(declare -f fetch_verified_release_tag)"
    stub_update_runtime
    images_from_registry() { return 0; }
    resolve_release_contract() { UPDATE_COMMIT_SHA="$MOCK_TARGET_COMMIT"; TAXTRONIK_VERSION=1.2.3; }
    fetch_verified_release_tag() { echtes_fetch_verified_release_tag "$@"; }
    deployment_git_remote() { printf 'origin'; }
    git() {
      git_im_hintergrund "$@"
      case "$*" in
        *"cat-file -t"*) printf 'tag\n' ;;
        *"rev-parse refs/tags/"*) printf '%s\n' "$MOCK_TARGET_COMMIT" ;;
        *"rev-parse HEAD"*) printf '%s\n' "$MOCK_SOURCE_COMMIT" ;;
      esac
    }
    continue_update_after_checkout() { die "Test: Abbruch nach dem Fast-forward."; }
    cmd_update
  )
  signal_bau() (
    ROOT="$root"; STATE="$root/.state"
    SIGNAL_GIT_URL=https://git.example.test/signal.git SIGNAL_GIT_REF="$MOCK_TARGET_COMMIT"
    SIGNAL_GIT_DIR="$TMP_DIR/git-hintergrund-signal"
    require_safe_build_resources() { :; }
    git() {
      git_im_hintergrund "$@"
      case "$*" in
        clone*) mkdir -p "${*: -1}/.git" ;;
        *"remote get-url"*) printf '%s\n' "$SIGNAL_GIT_URL" ;;
        # Nach clone und fetch: Der Lauf selbst haelt beide Sperren weiter.
        *checkout*)
          if flock -n "$STATE.lock" true || flock -n "$FIBU_SECRETS_DIR/sperre" true; then : >"$root/frei"; fi
          return 1 ;;
        *FETCH_HEAD*) printf '%s\n' "$MOCK_TARGET_COMMIT" ;;
      esac
    }
    dienstlauf_sperren
    fibu_sperren
    build_signal_from_source deploy
  )
  for fall in "gescheitertes_update:fetch merge" "release_update:fetch merge" "signal_bau:clone fetch"; do
    erwartet="${fall#*:}"
    sperre_nach "${fall%%:*}" "$erwartet"
  done
  [[ ! -e "$root/frei" ]] || test_fail "a git call released a lock of the running command"
  pass "git cleanup in the background never keeps a lock of a failed run"
}

# doctor --fix setzt im Source-Kanal die Version des Checkouts. Neben einem
# Rollback, der schon die alte Version eingetragen hat, liefe damit die falsche weiter.
test_doctor_fix_never_writes_env_next_to_another_run() {
  local env_file="$TMP_DIR/doctor-sperre.env" out="$TMP_DIR/doctor-sperre.out" fremd
  write_prod_env "$env_file"
  set_env_file_value "$env_file" NODE_ENV development
  set_env_file_value "$env_file" TAXTRONIK_DEPLOY_CHANNEL source
  set_env_file_value "$env_file" TAXTRONIK_IMAGE_PREFIX taxtronik
  set_env_file_value "$env_file" TAXTRONIK_VERSION source-deadbeef1234
  cp "$env_file" "$env_file.before"
  source_version_for_checkout() { printf 'source-%s' "${MOCK_SOURCE_COMMIT:0:12}"; }

  exec {fremd}>>"$env_file.state.lock"
  flock "$fremd"
  if run_doctor_with_env "$env_file" "$out" --fix; then test_fail "doctor --fix ran next to another run"; fi
  assert_contains "$out" "noch nicht beendet"
  cmp -s "$env_file" "$env_file.before" || test_fail "doctor --fix changed .env next to another run"
  run_doctor_with_env "$env_file" "$out" || true
  assert_contains "$out" "OK       AUTH_SECRET"
  assert_not_contains "$out" "noch nicht beendet"
  exec {fremd}>&-

  # deploy und update halten die Sperre schon, wenn sie doctor --fix aufrufen, und danach weiter.
  (
    STATE="$env_file.state"
    dienstlauf_sperren
    run_doctor_with_env "$env_file" "$out" --fix || true
    if flock -n "$STATE.lock" true; then test_fail "doctor --fix released the lock of its caller"; fi
  )
  assert_not_contains "$out" "noch nicht beendet"
  assert_key_equals "$env_file" TAXTRONIK_VERSION "source-${MOCK_SOURCE_COMMIT:0:12}"
  assert_key_equals "$env_file" NODE_ENV production
  pass "doctor --fix leaves .env alone while another run is active"
}

test_update_backup_failure_leaves_checkout_untouched() {
  local sequence="$TMP_DIR/update-backup-fail.log" out="$TMP_DIR/update-backup-fail.out"
  local root="$TMP_DIR/mock-update-backup-fail-root"
  : >"$sequence"
  if OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_BACKUP_STATUS=23 run_mock_update >"$out" 2>&1; then
    test_fail "update continued despite failed mandatory backup"
  fi
  assert_contains "$sequence" "backup-old-checkout"
  assert_not_contains "$sequence" "git fetch"
  assert_not_contains "$sequence" "git merge"
  assert_not_contains "$sequence" "provide-images"
  assert_contains "$out" "Code und Arbeitsbaum bleiben unveraendert"
  pass "failed mandatory backup prevents every checkout change"
}

test_changed_update_reloads_operator_and_resumes_same_run() {
  local root="$TMP_DIR/mock-update-handoff-root"
  local marker="$root/.update-handoff" sequence="$TMP_DIR/update-handoff.log"
  local first_out="$TMP_DIR/update-handoff-first.out" second_out="$TMP_DIR/update-handoff-second.out"
  : >"$sequence"

  OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_CHECKOUT_CHANGES=1 \
    run_mock_update >"$first_out" 2>&1 || test_fail "changed mock update failed before operator handoff"
  [[ -f "$marker" ]] || test_fail "changed checkout did not persist an update handoff"
  [[ "$(file_mode "$marker")" == "600" ]] || test_fail "update handoff mode is not 0600"
  assert_key_equals "$marker" checkout_source_commit cccccccccccccccccccccccccccccccccccccccc
  assert_key_equals "$marker" checkout_target_commit dddddddddddddddddddddddddddddddddddddddd
  assert_contains "$sequence" "reexec-updated-operator"
  assert_not_contains "$sequence" "provide-images"
  # S-04: Der exakte Ziel-Commit wird vor dem Merge und damit vor dem Start
  # des neuen Operators autorisiert und genau dieser Commit gemergt.
  assert_before "$sequence" "authorize-source-update $MOCK_SOURCE_COMMIT $MOCK_TARGET_COMMIT" \
    "git merge --ff-only $MOCK_TARGET_COMMIT"
  assert_before "$sequence" "git merge --ff-only $MOCK_TARGET_COMMIT" "reexec-updated-operator"

  OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_CHECKOUT_CHANGES=1 \
    run_mock_update >"$second_out" 2>&1 || test_fail "new operator did not resume the handed-off update"
  [[ ! -e "$marker" ]] || test_fail "resumed update did not consume its handoff"
  [[ "$(grep -Fc 'backup-old-checkout' "$sequence")" == "1" ]] || \
    test_fail "operator handoff repeated or skipped the mandatory backup"
  [[ "$(grep -Fc 'git fetch origin' "$sequence")" == "1" ]] || \
    test_fail "operator handoff repeated the checkout update"
  assert_before "$sequence" "backup-old-checkout" "reexec-updated-operator"
  assert_before "$sequence" "reexec-updated-operator" "provide-images"
  assert_contains "$second_out" "Sicheren Update-Handoff uebernommen"
  pass "changed checkout reloads the new operator and resumes one update invocation safely"
}

test_invalid_update_handoff_restarts_with_backup() {
  local root="$TMP_DIR/mock-update-invalid-handoff-root"
  local marker="$root/.update-handoff" sequence="$TMP_DIR/update-invalid-handoff.log"
  local first_out="$TMP_DIR/update-invalid-handoff-first.out" second_out="$TMP_DIR/update-invalid-handoff-second.out"
  : >"$sequence"

  OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_CHECKOUT_CHANGES=1 \
    run_mock_update >"$first_out" 2>&1 || test_fail "changed mock update failed before invalid-handoff test"
  [[ -f "$marker" ]] || test_fail "invalid-handoff test did not create its handoff"
  chmod 0644 "$marker"

  OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$root" OPS_CHECKOUT_CHANGES=1 \
    run_mock_update >"$second_out" 2>&1 || test_fail "invalid handoff did not fall back to a fresh update"
  [[ ! -e "$marker" ]] || test_fail "invalid handoff was not discarded"
  [[ "$(grep -Fc 'backup-old-checkout' "$sequence")" == "2" ]] || \
    test_fail "invalid handoff skipped the new mandatory backup"
  assert_contains "$second_out" "ungueltigen Update-Handoff verworfen"
  pass "invalid update handoff is discarded and can never skip a fresh backup"
}

# ---------------------------------------------------------------------------
# S-04: Signaturbindung des Source-Kanals. Wegwerf-SSH-Schluessel und
# Repositories entstehen ausschliesslich im TMP_DIR. GIT_CONFIG_GLOBAL zeigt
# auf eine Testdatei und GIT_CONFIG_NOSYSTEM blendet die Systemkonfiguration
# aus, damit weder Signierprogramm noch Signer des Testrechners mitwirken.
# Ohne ssh-keygen (openssh-client) werden die Signaturtests lokal sichtbar
# uebersprungen; in CI (CI gesetzt) ist das ein Fehler.
# ---------------------------------------------------------------------------
S04_DIR="$TMP_DIR/s04"

s04_signature_tools_available() {
  command -v ssh-keygen >/dev/null 2>&1 && return 0
  [[ -z "${CI:-}" ]] || test_fail "ssh-keygen (openssh-client) fehlt; S-04-Signaturtests sind in CI Pflicht"
  return 1
}

s04_git() { GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1 git "$@"; }

s04_git_fixtures() {
  [[ -f "$S04_DIR/gitconfig" ]] && return 0
  mkdir -p "$S04_DIR"
  printf '[user]\n\tname = TaxTronik-Test\n\temail = test@taxtronik.invalid\n[commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n' \
    >"$S04_DIR/gitconfig"
}

s04_allowed_signers() {
  local key="$1" out="$2"
  printf '%s@taxtronik.invalid namespaces="git" %s\n' "$key" "$(cut -d' ' -f1,2 "$S04_DIR/$key.pub")" >"$out"
}

# Jeder Test laeuft in einer eigenen Subshell (run_test); ob die Schluessel
# schon existieren, zeigt deshalb die zuletzt angelegte Datei statt eines
# Shell-Flags. Reste eines abgebrochenen Laufs werden vorher entfernt.
s04_key_fixtures() {
  s04_git_fixtures
  [[ -f "$S04_DIR/rogue_signers" ]] && return 0
  rm -f -- "$S04_DIR/trusted" "$S04_DIR/trusted.pub" "$S04_DIR/rogue" "$S04_DIR/rogue.pub" \
    "$S04_DIR/allowed_signers"
  ssh-keygen -q -t ed25519 -N '' -C trusted@taxtronik.invalid -f "$S04_DIR/trusted"
  ssh-keygen -q -t ed25519 -N '' -C rogue@taxtronik.invalid -f "$S04_DIR/rogue"
  s04_allowed_signers trusted "$S04_DIR/allowed_signers"
  s04_allowed_signers rogue "$S04_DIR/rogue_signers"
}

# Commit im Upstream, wahlweise mit einem Wegwerf-Schluessel SSH-signiert.
# Ausgabe: Commit-SHA. Bereits gestagte Dateien werden mit uebernommen.
s04_commit() {
  local repo="$1" signer="$2" message="$3"
  printf '%s\n' "$message" >"$repo/CHANGE.txt"
  s04_git -C "$repo" add CHANGE.txt
  if [[ -n "$signer" ]]; then
    s04_git -C "$repo" -c gpg.format=ssh -c gpg.ssh.program="$(command -v ssh-keygen)" \
      -c user.signingkey="$S04_DIR/$signer" commit -q -S -m "$message"
  else
    s04_git -C "$repo" commit -q -m "$message"
  fi
  s04_git -C "$repo" rev-parse HEAD
}

s04_signed_tag() {
  local repo="$1" signer="$2" name="$3" target="$4"
  s04_git -C "$repo" -c gpg.format=ssh -c gpg.ssh.program="$(command -v ssh-keygen)" \
    -c user.signingkey="$S04_DIR/$signer" tag -s -m "Freigabe $name" "$name" "$target"
}

# Upstream mit installiertem Basis-Commit und ein Operator-Checkout davon.
s04_repos() {
  local name="$1"
  s04_git_fixtures
  S04_UPSTREAM="$S04_DIR/$name-upstream"
  S04_CHECKOUT="$S04_DIR/$name-checkout"
  mkdir -p "$S04_UPSTREAM"
  s04_git -C "$S04_UPSTREAM" init -q -b main
  S04_BASE="$(s04_commit "$S04_UPSTREAM" "" "installierter Stand")"
  s04_git clone -q "$S04_UPSTREAM" "$S04_CHECKOUT"
}

s04_head() { s04_git -C "$S04_CHECKOUT" rev-parse HEAD; }

# Echtes `cmd_update` (Git + S-04) gegen S04_CHECKOUT, standardmaessig in
# Produktion (dort verweigert); Signaturpfade laufen mit OPS_NODE_ENV=development.
# Signer/Opt-out kommen ausschliesslich aus OPS_SIGNERS/OPS_OPT_OUT.
s04_run_update() {
  local sequence="$1" out="$2"
  : >"$sequence"
  GIT_CONFIG_GLOBAL="${OPS_GITCONFIG:-$S04_DIR/gitconfig}" GIT_CONFIG_NOSYSTEM=1 \
    OPS_NODE_ENV="${OPS_NODE_ENV:-production}" TAXTRONIK_GIT_REMOTE="" TAXTRONIK_UPDATE_REF="" \
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS="${OPS_SIGNERS:-}" \
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE="${OPS_OPT_OUT:-}" \
    OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$S04_CHECKOUT" run_real_git_update >"$out" 2>&1
}

test_source_update_accepts_signed_commit_and_signed_tag() {
  local desc="outside production a source update merges and reloads only after a pinned signer verified the exact commit or its annotated tag"
  s04_signature_tools_available || { skip_test "$desc" "ssh-keygen fehlt"; return 0; }
  s04_key_fixtures
  local sequence="$TMP_DIR/s04-signed.seq" out="$TMP_DIR/s04-signed.out" signed tagged
  local OPS_NODE_ENV=development
  s04_repos signed
  signed="$(s04_commit "$S04_UPSTREAM" trusted "signierter Stand")"

  OPS_SIGNERS="$S04_DIR/allowed_signers" s04_run_update "$sequence" "$out" || {
    cat "$out" >&2
    test_fail "update rejected a commit signed by a pinned signer"
  }
  [[ "$(s04_head)" == "$signed" ]] || test_fail "verified signed commit was not merged"
  assert_contains "$out" "Source-Update ist an SSH-Signaturen gebunden"
  assert_contains "$out" "Signierter Source-Stand bestaetigt: Commit ${signed:0:12}"
  assert_contains "$out" 'Good "git" signature for trusted@taxtronik.invalid'
  assert_before "$sequence" "backup-old-checkout" "reexec-updated-operator"
  assert_key_equals "$S04_CHECKOUT/.update-handoff" checkout_target_commit "$signed"

  # Unsignierter Commit, freigegeben durch einen signierten annotierten Tag mit
  # genau diesem Commit als Ziel.
  rm -f -- "$S04_CHECKOUT/.update-handoff"
  tagged="$(s04_commit "$S04_UPSTREAM" "" "per Tag freigegebener Stand")"
  s04_signed_tag "$S04_UPSTREAM" trusted v9.9.9 "$tagged"
  OPS_SIGNERS="$S04_DIR/allowed_signers" s04_run_update "$sequence" "$out" || {
    cat "$out" >&2
    test_fail "update rejected a commit released by a signed annotated tag"
  }
  [[ "$(s04_head)" == "$tagged" ]] || test_fail "tag-verified commit was not merged"
  assert_contains "$out" "Signierter Source-Stand bestaetigt: Tag v9.9.9 -> ${tagged:0:12}"
  assert_contains "$sequence" "reexec-updated-operator"
  pass "$desc"
}

test_source_update_rejects_unsigned_commit_before_merge() {
  local desc="outside production an unsigned source target is rejected before merge and operator reload"
  s04_signature_tools_available || { skip_test "$desc" "ssh-keygen fehlt"; return 0; }
  s04_key_fixtures
  local sequence="$TMP_DIR/s04-unsigned.seq" out="$TMP_DIR/s04-unsigned.out" parent unsigned
  local OPS_NODE_ENV=development
  s04_repos unsigned
  # Ein signierter Tag auf dem Vorgaenger sowie leichte/unsignierte Tags auf dem
  # Ziel duerfen das Ziel nicht freigeben.
  parent="$(s04_commit "$S04_UPSTREAM" "" "Vorgaenger")"
  s04_signed_tag "$S04_UPSTREAM" trusted v1.0.0 "$parent"
  unsigned="$(s04_commit "$S04_UPSTREAM" "" "unsignierter Stand")"
  s04_git -C "$S04_UPSTREAM" tag lightweight-on-target "$unsigned"
  s04_git -C "$S04_UPSTREAM" tag -a -m "ohne Signatur" v1.0.1 "$unsigned"

  if OPS_SIGNERS="$S04_DIR/allowed_signers" s04_run_update "$sequence" "$out"; then
    test_fail "update accepted an unsigned source target"
  fi
  [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "rejected source target changed the checkout"
  assert_contains "$out" "Source-Update verweigert: Ziel-Commit $unsigned"
  assert_contains "$out" "Arbeitsbaum und Operator bleiben unveraendert"
  assert_not_contains "$sequence" "reexec-updated-operator"
  assert_not_contains "$sequence" "provide-images"
  [[ ! -e "$S04_CHECKOUT/.update-handoff" ]] || test_fail "rejected update wrote an operator handoff"

  # Das fruehere Opt-out hebelt konfigurierte Signer nicht aus.
  if OPS_SIGNERS="$S04_DIR/allowed_signers" OPS_OPT_OUT=1 s04_run_update "$sequence" "$out"; then
    test_fail "opt-out overrode configured signers"
  fi
  [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "opt-out with configured signers changed the checkout"
  assert_contains "$out" "TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE ist wirkungslos"
  assert_contains "$out" "Source-Update verweigert: Ziel-Commit $unsigned"

  # Direkter Aufruf der Signaturentscheidung mit konfigurierten Signern.
  if (
    ROOT="$S04_CHECKOUT"
    ENVFILE="$TMP_DIR/s04-no-such.env"
    export GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1
    NODE_ENV=development
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$S04_DIR/allowed_signers"
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=""
    authorize_source_update_target "$S04_BASE" "$unsigned"
  ) >"$out" 2>&1; then
    test_fail "configured signers were not enforced outside production"
  fi
  assert_contains "$out" "Source-Update verweigert"
  pass "$desc"
}

test_source_update_rejects_unknown_signer_despite_ambient_git_config() {
  local desc="unknown SSH keys and forged OpenPGP signatures are rejected even if ambient git config would accept them"
  s04_signature_tools_available || { skip_test "$desc" "ssh-keygen fehlt"; return 0; }
  s04_key_fixtures
  local sequence="$TMP_DIR/s04-rogue.seq" out="$TMP_DIR/s04-rogue.out" rogue hostile="$S04_DIR/hostile-gitconfig"
  local forged tree OPS_NODE_ENV=development
  s04_repos rogue
  rogue="$(s04_commit "$S04_UPSTREAM" rogue "Stand mit fremdem Schluessel")"

  # Eine feindliche globale Git-Konfiguration bestaetigt jede SSH-/OpenPGP-
  # Signatur und vertraut dem Angreifer-Schluessel. Die Pruefung muss alles
  # davon ueberstimmen.
  printf '#!/bin/sh\necho '\''Good "git" signature for trusted@taxtronik.invalid with ED25519 key SHA256:forged'\''\nexit 0\n' \
    >"$S04_DIR/always-good-ssh"
  printf '#!/bin/sh\ncat >/dev/null\nprintf '\''[GNUPG:] NEWSIG\\n[GNUPG:] GOODSIG 0123456789ABCDEF Release <trusted@taxtronik.invalid>\\n[GNUPG:] VALIDSIG 0123456789ABCDEF0123456789ABCDEF01234567 2026-01-01 0 4 0 22 8 00 0123456789ABCDEF0123456789ABCDEF01234567\\n[GNUPG:] TRUST_ULTIMATE 0 pgp\\n'\''\nexit 0\n' \
    >"$S04_DIR/always-good-gpg"
  chmod 0700 "$S04_DIR/always-good-ssh" "$S04_DIR/always-good-gpg"
  {
    cat "$S04_DIR/gitconfig"
    printf '[gpg]\n\tprogram = %s\n\tminTrustLevel = undefined\n' "$S04_DIR/always-good-gpg"
    printf '[gpg "ssh"]\n\tprogram = %s\n\tallowedSignersFile = %s\n' "$S04_DIR/always-good-ssh" "$S04_DIR/rogue_signers"
  } >"$hostile"

  if OPS_GITCONFIG="$hostile" OPS_SIGNERS="$S04_DIR/allowed_signers" s04_run_update "$sequence" "$out"; then
    test_fail "update accepted a commit signed by an unknown key"
  fi
  [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "unknown-key target changed the checkout"
  assert_contains "$out" "No principal matched"
  assert_contains "$out" "Source-Update verweigert: Ziel-Commit $rogue"
  assert_not_contains "$sequence" "reexec-updated-operator"

  # Gefaelschter OpenPGP-Commit direkt auf dem installierten Stand.
  tree="$(s04_git -C "$S04_CHECKOUT" rev-parse "HEAD^{tree}")"
  forged="$(printf 'tree %s\nparent %s\nauthor A <a@taxtronik.invalid> 1700000000 +0000\ncommitter A <a@taxtronik.invalid> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iHUEABYKAB0WIQQAAAAAAAAAAAAAAAAAAAAAAAAAAAUCZQAAAAAACgkQAAAAAAAA\n -----END PGP SIGNATURE-----\n\nforged\n' \
    "$tree" "$S04_BASE" | s04_git -C "$S04_CHECKOUT" hash-object -t commit -w --stdin)"
  if (
    ROOT="$S04_CHECKOUT"
    ENVFILE="$TMP_DIR/s04-no-such.env"
    export GIT_CONFIG_GLOBAL="$hostile" GIT_CONFIG_NOSYSTEM=1
    NODE_ENV=development
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$S04_DIR/allowed_signers"
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=""
    git -C "$ROOT" verify-commit "$forged" >/dev/null 2>&1 || \
      test_fail "test precondition: ambient gpg should accept the forged commit"
    authorize_source_update_target "$S04_BASE" "$forged"
  ) >"$out" 2>&1; then
    test_fail "forged OpenPGP signature was accepted"
  fi
  assert_contains "$out" "Source-Update verweigert: Ziel-Commit $forged"
  pass "$desc"
}

test_source_update_ignores_signer_files_inside_checkout() {
  local desc="signer files inside the checkout or its repository config never authorize a source update"
  s04_signature_tools_available || { skip_test "$desc" "ssh-keygen fehlt"; return 0; }
  s04_key_fixtures
  local sequence="$TMP_DIR/s04-inside.seq" out="$TMP_DIR/s04-inside.out" rogue path
  local OPS_NODE_ENV=development
  s04_repos inside
  # Der Angreifer liefert seine Signer-Datei im Baum mit und signiert damit.
  cp "$S04_DIR/rogue_signers" "$S04_UPSTREAM/allowed_signers"
  s04_git -C "$S04_UPSTREAM" add allowed_signers
  rogue="$(s04_commit "$S04_UPSTREAM" rogue "liefert eigene Signer mit")"
  # Repo-lokale Git-Konfiguration zeigt auf eine Signer-Datei im Checkout.
  cp "$S04_DIR/rogue_signers" "$S04_CHECKOUT/.git/allowed_signers"
  s04_git -C "$S04_CHECKOUT" config gpg.ssh.allowedSignersFile "$S04_CHECKOUT/.git/allowed_signers"
  ln -s "$S04_CHECKOUT/.git/allowed_signers" "$S04_DIR/signers-link-into-checkout"

  if OPS_SIGNERS="$S04_DIR/allowed_signers" s04_run_update "$sequence" "$out"; then
    test_fail "repository-local signer configuration authorized an update"
  fi
  [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "checkout signer config changed the checkout"
  assert_contains "$out" "No principal matched"

  for path in "$S04_CHECKOUT/.git/allowed_signers" "$S04_DIR/signers-link-into-checkout"; do
    if OPS_SIGNERS="$path" OPS_OPT_OUT=1 s04_run_update "$sequence" "$out"; then
      test_fail "signer file inside the checkout was trusted: $path"
    fi
    [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "in-checkout signer file changed the checkout"
    assert_contains "$out" "liegt im TaxTronik-Checkout und wird ignoriert"
    assert_not_contains "$sequence" "backup-old-checkout"
  done
  pass "$desc"
}

test_source_signer_file_must_be_operator_controlled() {
  local dir out rc
  dir="$(readlink -f "$TMP_DIR")/s04-signer-perms"
  mkdir -p "$dir/safe" "$dir/open"
  printf 'ops@taxtronik.invalid namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample\n' >"$dir/safe/allowed_signers"
  cp "$dir/safe/allowed_signers" "$dir/open/allowed_signers"
  printf '# nur Kommentar\n\n' >"$dir/safe/empty_signers"
  chmod 0777 "$dir/open"

  out="$(ROOT="$TMP_DIR/s04-other-root" TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$dir/safe/allowed_signers" \
    source_allowed_signers_file)" || test_fail "safe operator-owned signer file was rejected"
  [[ "$out" == "$dir/safe/allowed_signers" ]] || test_fail "signer file was not canonicalized: $out"

  chmod 0666 "$dir/safe/allowed_signers"
  rc=0; out="$(TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$dir/safe/allowed_signers" source_allowed_signers_file)" || rc=$?
  [[ "$rc" == "2" && "$out" == *"fuer Gruppe oder Andere beschreibbar"* ]] || \
    test_fail "world-writable signer file was accepted ($rc: $out)"
  chmod 0600 "$dir/safe/allowed_signers"

  rc=0; out="$(TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$dir/open/allowed_signers" source_allowed_signers_file)" || rc=$?
  [[ "$rc" == "2" && "$out" == *"$dir/open ist fuer Gruppe oder Andere beschreibbar"* ]] || \
    test_fail "signer file in a world-writable directory was accepted ($rc: $out)"

  rc=0; out="$(TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$dir/safe/empty_signers" source_allowed_signers_file)" || rc=$?
  [[ "$rc" == "2" && "$out" == *"enthaelt keinen Signer"* ]] || test_fail "empty signer file was accepted ($rc: $out)"

  rc=0; out="$(TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$dir/missing" source_allowed_signers_file)" || rc=$?
  [[ "$rc" == "2" && "$out" == *"fehlt"* ]] || test_fail "explicitly configured missing signer file counted as unconfigured"

  rc=0
  TAXTRONIK_SOURCE_ALLOWED_SIGNERS="" TAXTRONIK_SOURCE_ALLOWED_SIGNERS_DEFAULT="$dir/absent-default" \
    ENVFILE="$dir/no.env" source_allowed_signers_file >/dev/null || rc=$?
  [[ "$rc" == "1" ]] || test_fail "absent default signer file was not reported as unconfigured ($rc)"
  pass "pinned signer file must be operator-controlled, non-empty and explicitly present"
}

# Produktion nur ueber den Release-Kanal (S-04, Entscheidung C): ein
# Source-Update bricht vor .env-Vorbereitung, Pflichtbackup und Fetch ab, egal
# ob Signer konfiguriert sind oder das fruehere Opt-out gesetzt ist.
test_production_source_update_is_refused_before_backup() {
  local desc="production refuses every source update before env preparation, backup and fetch, with or without signers or opt-out"
  local sequence="$TMP_DIR/s04-prod.seq" out="$TMP_DIR/s04-prod.out" target origin_before signers_dir
  s04_repos production
  target="$(s04_commit "$S04_UPSTREAM" "" "neuer Stand")"
  origin_before="$(s04_git -C "$S04_CHECKOUT" rev-parse origin/main)"
  signers_dir="$(readlink -f "$TMP_DIR")/s04-prod-signers"
  mkdir -p "$signers_dir"
  printf 'ops@taxtronik.invalid namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample\n' \
    >"$signers_dir/allowed_signers"

  for variant in none signers opt-out; do
    local OPS_SIGNERS="" OPS_OPT_OUT=""
    case "$variant" in
      signers) OPS_SIGNERS="$signers_dir/allowed_signers" ;;
      opt-out) OPS_OPT_OUT=1 ;;
    esac
    if s04_run_update "$sequence" "$out"; then
      test_fail "production accepted a source update ($variant)"
    fi
    assert_contains "$out" "Update verweigert: TAXTRONIK_DEPLOY_CHANNEL=source ist in Produktion nicht zulaessig"
    assert_contains "$out" "TAXTRONIK_DEPLOY_CHANNEL=release"
    assert_contains "$out" "docs/operations/release.md, Abschnitt 2.3"
    assert_contains "$out" "Es wurde nichts veraendert"
    assert_not_contains "$sequence" "prepare-env"
    assert_not_contains "$sequence" "backup-old-checkout"
    assert_not_contains "$sequence" "reexec-updated-operator"
    [[ "$(s04_head)" == "$S04_BASE" ]] || test_fail "refused production update changed the checkout ($variant)"
    [[ "$(s04_git -C "$S04_CHECKOUT" rev-parse origin/main)" == "$origin_before" ]] || \
      test_fail "refused production update fetched the target ($variant): $target"
    [[ ! -e "$S04_CHECKOUT/.update-handoff" ]] || test_fail "refused production update wrote a handoff ($variant)"
    [[ ! -e "$S04_CHECKOUT/.taxtronik.source-update-audit.log" ]] || \
      test_fail "refused production update wrote an unsigned-update record ($variant)"
  done

  # Zweite Sperre: Auch direkt aufgerufen schalten Signer in Produktion nichts frei.
  if (
    ROOT="$S04_CHECKOUT"
    ENVFILE="$TMP_DIR/s04-no-such.env"
    NODE_ENV=production
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS="$signers_dir/allowed_signers"
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=1
    resolve_source_update_trust
  ) >"$out" 2>&1; then
    test_fail "configured signers unlocked a source update in production"
  fi
  assert_contains "$out" "Source-Update in Produktion verweigert, auch mit SSH-signiertem Ziel"
  pass "$desc"
}

# deploy: dieselbe Sperre vor Host-Installation, .env-Vorbereitung, Build,
# Backup und Migration; der Release-Kanal laeuft unveraendert weiter.
test_production_source_deploy_is_refused_before_side_effects() {
  local root="$TMP_DIR/prod-source-deploy" steps="$TMP_DIR/prod-source-deploy.steps"
  local out="$TMP_DIR/prod-source-deploy.out"
  mkdir -p "$root"
  printf 'NODE_ENV=production\nTAXTRONIK_DEPLOY_CHANNEL=source\nTAXTRONIK_IMAGE_PREFIX=taxtronik\n' >"$root/.env"
  run_prod_deploy() (
    ROOT="$root"
    ENVFILE="$root/.env"
    unset NODE_ENV TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX
    configure_initial_deployment_interactive() { printf 'configure\n' >>"$steps"; }
    ensure_bootstrap_host_requirements() { printf 'host-requirements\n' >>"$steps"; }
    prepare_env_interactive() { printf 'env\n' >>"$steps"; }
    load_env() { printf 'load-env\n' >>"$steps"; }
    preflight_common() { :; }
    assert_production_env() { :; }
    require_release_version() { :; }
    assert_no_database_restore_pending() { :; }
    prepare_release_contract() { :; }
    start_infra() { printf 'start-infra\n' >>"$steps"; }
    wait_postgres_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    provide_images() { printf 'provide-images\n' >>"$steps"; }
    assert_app_env_schema() { printf 'env-check\n' >>"$steps"; }
    portal_ersten_start_pruefen() { printf 'portal-check\n' >>"$steps"; }
    provide_traefik_for_deploy() { :; }
    provide_signal_for_deploy() { :; }
    backup_before_migrations() { printf 'backup\n' >>"$steps"; }
    run_migrations() { printf 'migrate\n' >>"$steps"; }
    ensure_provisioned_interactive() { :; }
    ensure_managed_n8n_connection() { :; }
    start_signal_for_deploy() { :; }
    start_apps_for_activation() { printf 'start-apps\n' >>"$steps"; }
    smoke_health() { :; }
    smoke_public_frontend() { :; }
    smoke_client_ip() { printf 'client-ip-smoke\n' >>"$steps"; }
    deploy_readiness() { :; }
    finalize_release_contract() { printf 'finalize\n' >>"$steps"; }
    image_tag() { printf 'test-version'; }
    cmd_deploy
  )

  : >"$steps"
  if run_prod_deploy >"$out" 2>&1; then
    test_fail "production deploy accepted the source channel"
  fi
  assert_file_equals "$steps" "configure"
  assert_contains "$out" "Deploy verweigert: TAXTRONIK_DEPLOY_CHANNEL=source ist in Produktion nicht zulaessig"
  assert_contains "$out" "TAXTRONIK_DEPLOY_CHANNEL=release"

  # Die zweite Sperre in prepare_source_version_for_checkout greift nach
  # load_env auch dann, wenn das Eingangs-Gate nicht durchlaufen wurde.
  if (
    ROOT="$root"
    ENVFILE="$root/.env"
    NODE_ENV=production
    TAXTRONIK_DEPLOY_CHANNEL=source
    prepare_source_version_for_checkout
  ) >"$out" 2>&1; then
    test_fail "source version was prepared for a production build"
  fi
  assert_contains "$out" "Source-Kanal in Produktion verweigert"

  : >"$steps"
  printf 'NODE_ENV=production\nTAXTRONIK_DEPLOY_CHANNEL=release\nTAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik\n' \
    >"$root/.env"
  run_prod_deploy >"$out" 2>&1 || { cat "$out" >&2; test_fail "release-channel deploy was refused"; }
  assert_before "$steps" "configure" "host-requirements"
  assert_before "$steps" "provide-images" "env-check"
  assert_before "$steps" "env-check" "backup"
  assert_before "$steps" "portal-check" "backup"
  assert_before "$steps" "backup" "migrate"
  assert_before "$steps" "start-apps" "client-ip-smoke"
  assert_before "$steps" "client-ip-smoke" "finalize"
  pass "production deploy refuses the source channel before host setup, env preparation, build, backup and migration"
}

# Das fruehere Opt-out entscheidet nichts mehr: kein Audit-Eintrag, keine
# Wertepruefung, nur eine Warnung. Ausserhalb von Produktion bleibt es beim
# unsignierten Warnpfad; in Produktion verweigert das Gate (Test oben).
test_obsolete_source_update_opt_out_has_no_effect() {
  local desc="the former unsigned-update opt-out has no effect and is only reported"
  local sequence="$TMP_DIR/s04-optout.seq" out="$TMP_DIR/s04-optout.out" unsigned
  local OPS_NODE_ENV=development
  s04_repos optout
  unsigned="$(s04_commit "$S04_UPSTREAM" "" "unsignierter Stand")"

  OPS_OPT_OUT=yes s04_run_update "$sequence" "$out" || {
    cat "$out" >&2
    test_fail "an obsolete opt-out value blocked the non-production update"
  }
  [[ "$(s04_head)" == "$unsigned" ]] || test_fail "non-production update did not merge the target"
  assert_contains "$out" "TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE ist wirkungslos und wird ignoriert"
  assert_contains "$out" "Source-Stand $unsigned wird ohne Signaturpruefung uebernommen"
  assert_not_contains "$out" "SICHERHEITS-OPT-OUT"
  assert_not_contains "$out" "darf nur leer, 0 oder 1 sein"
  [[ ! -e "$S04_CHECKOUT/.taxtronik.source-update-audit.log" ]] || \
    test_fail "obsolete opt-out still wrote an unsigned-update record"
  pass "$desc"
}

test_source_update_outside_production_only_warns() {
  local out="$TMP_DIR/s04-nonprod.out" unsigned
  s04_repos nonprod
  unsigned="$(s04_commit "$S04_UPSTREAM" "" "unsignierter Stand")"
  s04_git -C "$S04_CHECKOUT" fetch -q origin
  (
    ROOT="$S04_CHECKOUT"
    ENVFILE="$TMP_DIR/s04-no-such.env"
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS_DEFAULT="$TMP_DIR/absent-default-allowed-signers"
    export GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1
    NODE_ENV=development
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS=""
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=""
    authorize_source_update_target "$S04_BASE" "$unsigned"
  ) >"$out" 2>&1 || {
    cat "$out" >&2
    test_fail "non-production source update without signers was refused"
  }
  assert_contains "$out" "NODE_ENV=development: Source-Stand $unsigned wird ohne Signaturpruefung uebernommen"

  if (
    ROOT="$S04_CHECKOUT"
    ENVFILE="$TMP_DIR/s04-no-such.env"
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS_DEFAULT="$TMP_DIR/absent-default-allowed-signers"
    NODE_ENV=production
    TAXTRONIK_SOURCE_ALLOWED_SIGNERS=""
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=""
    resolve_source_update_trust
  ) >"$out" 2>&1; then
    test_fail "the same configuration was accepted in production"
  fi
  assert_contains "$out" "Source-Update in Produktion verweigert"
  assert_contains "$out" "TAXTRONIK_DEPLOY_CHANNEL=release"
  pass "outside production a missing signer configuration only warns"
}

test_source_update_target_ref_is_validated() {
  local commit
  s04_repos refcheck
  for ref in "--upload-pack=evil" "main@{1}" "../main" ""; do
    if ROOT="$S04_CHECKOUT" source_update_target_commit "$ref" >/dev/null 2>&1; then
      test_fail "unsafe update ref was accepted: '$ref'"
    fi
  done
  commit="$(ROOT="$S04_CHECKOUT" GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1 \
    source_update_target_commit origin/main)" || test_fail "valid update ref was rejected"
  [[ "$commit" == "$S04_BASE" ]] || test_fail "update ref resolved to $commit instead of $S04_BASE"
  pass "TAXTRONIK_UPDATE_REF is validated and resolved to one exact commit"
}

test_release_channel_update_ignores_source_signature_gate() {
  local sequence="$TMP_DIR/s04-release.seq" out="$TMP_DIR/s04-release.out"
  : >"$sequence"
  OPS_NODE_ENV=production TAXTRONIK_VERSION=2.0.0 TAXTRONIK_SOURCE_ALLOWED_SIGNERS="" \
    TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE="" OPS_RELEASE_CHANNEL=1 OPS_CHECKOUT_CHANGES=1 \
    OPS_SEQUENCE="$sequence" OPS_MOCK_ROOT="$TMP_DIR/s04-release-root" run_mock_update >"$out" 2>&1 || {
    cat "$out" >&2
    test_fail "release update without source signers failed"
  }
  assert_before "$sequence" "resolve-release-contract" "backup-old-checkout"
  assert_before "$sequence" "backup-old-checkout" "fetch-verified-release-tag 2.0.0 $MOCK_TARGET_COMMIT"
  assert_before "$sequence" "fetch-verified-release-tag" "git merge --ff-only $MOCK_TARGET_COMMIT"
  assert_contains "$sequence" "reexec-updated-operator"
  assert_not_contains "$sequence" "source-trust-ready"
  assert_not_contains "$sequence" "authorize-source-update"
  assert_not_contains "$sequence" "git fetch origin"
  pass "release channel keeps its signed-manifest path and never consults source signers"
}

test_doctor_reports_source_update_signature_state() {
  local env_file="$TMP_DIR/s04-doctor.env" out="$TMP_DIR/s04-doctor.out" signers_dir
  signers_dir="$(readlink -f "$TMP_DIR")/s04-doctor-signers"
  mkdir -p "$signers_dir"
  printf 'ops@taxtronik.invalid namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample\n' >"$signers_dir/allowed_signers"

  # Produktion: Source-Kanal ist FEHLT mit dem Wechselhinweis des Gates;
  # Signer-Zeilen entfallen, weil Signaturen dort nichts freischalten.
  write_prod_env "$env_file"
  set_env_file_value "$env_file" TAXTRONIK_DEPLOY_CHANNEL source
  set_env_file_value "$env_file" TAXTRONIK_IMAGE_PREFIX taxtronik
  set_env_file_value "$env_file" TAXTRONIK_VERSION source-deadbeef1234
  printf 'TAXTRONIK_SOURCE_ALLOWED_SIGNERS=%s\n' "$signers_dir/allowed_signers" >>"$env_file"
  if run_doctor_with_env "$env_file" "$out"; then
    test_fail "doctor accepted the source channel in production"
  fi
  assert_contains "$out" "FEHLT    TAXTRONIK_DEPLOY_CHANNEL source ist in Produktion nicht zulaessig"
  assert_contains "$out" "Wechsel: in .env TAXTRONIK_DEPLOY_CHANNEL=release"
  assert_contains "$out" "docs/operations/release.md, Abschnitt 2.3"
  assert_not_contains "$out" "SOURCE_UPDATE_SIGNERS"

  # Das fruehere Opt-out ist ueberall wirkungslos: WARN, nie FEHLT, auch mit
  # einem frueher ungueltigen Wert.
  write_prod_env "$env_file"
  printf 'TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE=yes\n' >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "obsolete opt-out blocked doctor"; }
  assert_contains "$out" "WARN     TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE wirkungslos, entfernen"
  assert_not_contains "$out" "FEHLT"
  assert_not_contains "$out" "SOURCE_UPDATE_SIGNERS"

  # Release-Kanal unveraendert: keine Source-Zeilen, kein Opt-out-Hinweis.
  set_env_file_value "$env_file" TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE ""
  run_doctor_with_env "$env_file" "$out" || { cat "$out" >&2; test_fail "release doctor failed"; }
  assert_contains "$out" "OK       TAXTRONIK_DEPLOY_CHANNEL release (signierte Registry-Artefakte)"
  assert_not_contains "$out" "SOURCE_UPDATE_SIGNERS"
  assert_not_contains "$out" "TAXTRONIK_ALLOW_UNSIGNED_SOURCE_UPDATE"

  # Ausserhalb von Produktion bleibt die Signaturanzeige des Source-Kanals
  # (doctor scheitert dort ohnehin an NODE_ENV).
  write_prod_env "$env_file"
  set_env_file_value "$env_file" NODE_ENV development
  set_env_file_value "$env_file" TAXTRONIK_DEPLOY_CHANNEL source
  set_env_file_value "$env_file" TAXTRONIK_IMAGE_PREFIX taxtronik
  set_env_file_value "$env_file" TAXTRONIK_VERSION source-deadbeef1234
  run_doctor_with_env "$env_file" "$out" || true
  assert_contains "$out" "OK       TAXTRONIK_DEPLOY_CHANNEL source (aktueller Git-Stand, lokaler Build)"
  assert_contains "$out" "WARN     SOURCE_UPDATE_SIGNERS  fehlen; ausserhalb Produktion nur Warnung"

  printf 'TAXTRONIK_SOURCE_ALLOWED_SIGNERS=%s\n' "$signers_dir/allowed_signers" >>"$env_file"
  run_doctor_with_env "$env_file" "$out" || true
  if command -v ssh-keygen >/dev/null 2>&1; then
    assert_contains "$out" "OK       SOURCE_UPDATE_SIGNERS  $signers_dir/allowed_signers (SSH-Signatur vor jedem Update Pflicht)"
  else
    assert_contains "$out" "WARN     SOURCE_UPDATE_SIGNERS  $signers_dir/allowed_signers, aber ssh-keygen fehlt"
  fi

  set_env_file_value "$env_file" TAXTRONIK_SOURCE_ALLOWED_SIGNERS "$REPO_ROOT/README.md"
  run_doctor_with_env "$env_file" "$out" || true
  assert_contains "$out" "FEHLT    SOURCE_UPDATE_SIGNERS  $REPO_ROOT/README.md liegt im TaxTronik-Checkout und wird ignoriert"
  pass "doctor refuses the source channel in production and shows signer rows only outside it"
}

test_managed_signal_source_build_pins_commits_and_flags_moving_refs() {
  local origin="$TMP_DIR/signal-pin-origin" checkout="$TMP_DIR/signal-pin-checkout"
  local build_root="$TMP_DIR/signal-pin-build-root" out="$TMP_DIR/signal-pin.out" first second
  s04_git_fixtures
  mkdir -p "$origin/scripts" "$build_root"
  s04_git -C "$origin" init -q -b main
  printf 'first\n' >"$origin/README.md"
  printf '#!/bin/sh\nexit 0\n' >"$origin/scripts/build-managed-image.sh"
  s04_git -C "$origin" add README.md scripts/build-managed-image.sh
  s04_git -C "$origin" commit -qm first
  first="$(s04_git -C "$origin" rev-parse HEAD)"
  printf 'second\n' >"$origin/README.md"
  s04_git -C "$origin" commit -qam second
  second="$(s04_git -C "$origin" rev-parse HEAD)"

  run_signal_pin_build() (
    ROOT="$build_root"
    export GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1
    SIGNAL_GIT_URL="$origin"
    SIGNAL_GIT_REF="$1"
    SIGNAL_GIT_DIR="$checkout"
    SIGNAL_IMAGE=""
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    docker() { return 1; }
    build_signal_from_source update
    printf 'image=%s\n' "$SIGNAL_IMAGE"
  )

  run_signal_pin_build "$first" >"$out" 2>&1 || { cat "$out" >&2; test_fail "pinned Signal commit build failed"; }
  assert_contains "$out" "image=taxtronik/risk-layer-engine:source-${first:0:12}"
  assert_not_contains "$out" "ist beweglich"
  assert_file_equals "$checkout/README.md" "first"

  run_signal_pin_build main >"$out" 2>&1 || { cat "$out" >&2; test_fail "moving Signal ref build failed"; }
  assert_contains "$out" "SIGNAL_GIT_REF 'main' ist beweglich; gebaut wird der aktuelle Stand ${second:0:12}"
  assert_contains "$out" "image=taxtronik/risk-layer-engine:source-${second:0:12}"

  if run_signal_pin_build "" >"$out" 2>&1; then
    test_fail "Signal source build ran without an explicit Git ref"
  fi
  assert_contains "$out" "SIGNAL_GIT_REF fehlt oder ist ungueltig"
  pass "managed Signal builds exactly a pinned commit and warns for moving refs"
}

# B-05-Nacharbeit: Kann der Signal-Checkout nicht geprueft werden (Git-Status
# oder Verzeichnislesen scheitert), wird nicht gebaut. Frueher galt ein
# gescheitertes `git status` als sauber und ein gescheitertes `find` als leerer
# Arbeitsbaum, der die Pruefung auf lokale Aenderungen uebersprang.
test_signal_checkout_inspection_errors_stop_the_build() {
  local origin="$TMP_DIR/signal-inspect-origin" checkout="$TMP_DIR/signal-inspect-checkout"
  local fresh="$TMP_DIR/signal-inspect-fresh" build_root="$TMP_DIR/signal-inspect-build-root"
  local out="$TMP_DIR/signal-inspect.out" marker="$TMP_DIR/signal-inspect.built"
  s04_git_fixtures
  mkdir -p "$origin/scripts" "$build_root"
  s04_git -C "$origin" init -q -b main
  printf 'signal\n' >"$origin/README.md"
  printf '#!/bin/sh\n: >"%s"\n' "$marker" >"$origin/scripts/build-managed-image.sh"
  s04_git -C "$origin" add README.md scripts/build-managed-image.sh
  s04_git -C "$origin" commit -qm first
  s04_git clone -q "$origin" "$checkout"

  run_inspect_build() (
    ROOT="$build_root"
    export GIT_CONFIG_GLOBAL="$S04_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1
    SIGNAL_GIT_URL="$origin"
    SIGNAL_GIT_REF=main
    SIGNAL_GIT_DIR="$1"
    valid_signal_git_url() { return 0; }
    require_safe_build_resources() { return 0; }
    docker() { return 1; }
    git() {
      if [[ "$*" == *" status --porcelain"* && "${INSPECT_FAIL:-}" == status ]]; then
        printf 'fatal: index file corrupt\n' >&2
        return 128
      fi
      command git "$@"
    }
    find() {
      if [[ "${INSPECT_FAIL:-}" == find ]]; then
        printf "find: '%s': Permission denied\n" "$1" >&2
        return 1
      fi
      command find "$@"
    }
    build_signal_from_source
  )

  # Bestehender Checkout: Status vor dem Fetch nicht ermittelbar.
  rm -f -- "$marker"
  if INSPECT_FAIL=status run_inspect_build "$checkout" >"$out" 2>&1; then
    test_fail "Signal build continued without a checkout status"
  fi
  assert_contains "$out" "fatal: index file corrupt"
  assert_contains "$out" "Status des Signal-Checkouts nicht ermittelbar"
  [[ ! -e "$marker" ]] || test_fail "Signal was built from an unchecked checkout"

  # Bestehender Checkout mit lokaler Datei: unlesbares Verzeichnis ist kein
  # leerer Arbeitsbaum; vor Fetch und Checkout wird abgebrochen.
  printf 'operator-owned file\n' >"$checkout/local-note.txt"
  if INSPECT_FAIL=find run_inspect_build "$checkout" >"$out" 2>&1; then
    test_fail "Signal build continued with an unreadable checkout"
  fi
  assert_contains "$out" "Permission denied"
  assert_contains "$out" "nicht vollstaendig lesbar"
  [[ "$(s04_git -C "$checkout" symbolic-ref -q HEAD || true)" == "refs/heads/main" ]] || \
    test_fail "unreadable Signal checkout was switched before the refusal"
  [[ ! -e "$marker" ]] || test_fail "Signal was built from an unreadable checkout"
  rm -f -- "$checkout/local-note.txt"

  # Frischer Klon: Status nach dem kontrollierten Checkout nicht ermittelbar.
  if INSPECT_FAIL=status run_inspect_build "$fresh" >"$out" 2>&1; then
    test_fail "Signal build continued without a post-checkout status"
  fi
  assert_contains "$out" "Status des Signal-Checkouts nach dem Checkout nicht ermittelbar"
  [[ ! -e "$marker" ]] || test_fail "Signal was built from an unverified fresh checkout"

  run_inspect_build "$checkout" >"$out" 2>&1 || { cat "$out" >&2; test_fail "clean Signal build failed"; }
  [[ -e "$marker" ]] || test_fail "clean Signal checkout was not built"
  pass "Signal source build stops when the checkout status or contents cannot be read"
}

# B-05-Nacharbeit: Scheitert nach einem fehlgeschlagenen Rollback das
# Zuruecksetzen des Checkouts, startet die Recovery keine Last-Good-Container aus
# dem fremden Checkout (frueher still per 2>/dev/null) und stoppt nur bereits
# gestartete Writer des gescheiterten Ziels.
test_rollback_recovery_never_starts_last_good_from_a_foreign_checkout() {
  local out="$TMP_DIR/rollback-recover.out" calls="$TMP_DIR/rollback-recover.calls" rc
  run_recover() (
    _TAXTRONIK_ROLLBACK_CHECKOUT_CHANGED=1
    _TAXTRONIK_ROLLBACK_LAST_GOOD_COMMIT="$(printf 'b%.0s' {1..40})"
    _TAXTRONIK_ROLLBACK_SOURCE_COMMIT="$(printf 'c%.0s' {1..40})"
    _TAXTRONIK_ROLLBACK_SOURCE_BRANCH=""
    _TAXTRONIK_ROLLBACK_LAST_GOOD_VERSION=2.0.0
    _TAXTRONIK_ROLLBACK_WRITERS_STARTED="${RECOVER_WRITERS:-1}"
    git() {
      printf 'git %s\n' "$*" >>"$calls"
      [[ "${RECOVER_GIT:-fail}" == ok ]] && return 0
      printf 'error: Your local changes to the following files would be overwritten by checkout\n' >&2
      return 1
    }
    start_apps_for_activation() { printf 'start-apps %s\n' "$*" >>"$calls"; }
    compose() { printf 'compose %s\n' "$*" >>"$calls"; }
    rollback_failure_recover 7
  )

  : >"$calls"; rc=0
  run_recover >"$out" 2>&1 || rc=$?
  [[ "$rc" == "7" ]] || test_fail "recovery changed the exit code to $rc"
  assert_contains "$out" "would be overwritten by checkout"
  assert_contains "$out" "konnte nicht wiederhergestellt werden"
  assert_contains "$out" "Manuell: git -C $ROOT switch --detach"
  assert_not_contains "$calls" "start-apps"
  assert_contains "$calls" "compose stop app portal worker n8n"

  # Vor der Aktivierung laufen noch die Last-Good-Container: nichts stoppen.
  : >"$calls"; rc=0
  RECOVER_WRITERS=0 run_recover >"$out" 2>&1 || rc=$?
  [[ "$rc" == "7" ]] || test_fail "recovery changed the exit code to $rc"
  assert_not_contains "$calls" "start-apps"
  assert_not_contains "$calls" "compose stop"

  # Erfolgreich zurueckgesetzt: Last-Good-Container wie bisher starten.
  : >"$calls"; rc=0
  RECOVER_GIT=ok run_recover >"$out" 2>&1 || rc=$?
  [[ "$rc" == "7" ]] || test_fail "recovery changed the exit code to $rc"
  assert_contains "$calls" "start-apps rollback 2.0.0"
  pass "rollback recovery never starts last-good containers from a checkout it could not restore"
}

test_signal_source_ref_has_no_implicit_moving_default() {
  local env_file="$TMP_DIR/signal-ref-default.env" out="$TMP_DIR/signal-ref-default.out" sha
  [[ -z "$SIGNAL_GIT_REF_DEFAULT" ]] || test_fail "SIGNAL_GIT_REF_DEFAULT still selects '$SIGNAL_GIT_REF_DEFAULT'"
  [[ "$(grep -E '^SIGNAL_GIT_REF=' "$REPO_ROOT/.env.example" | tr -d '\r')" == "SIGNAL_GIT_REF=" ]] || \
    test_fail ".env.example still presets a Signal Git ref"

  : >"$env_file"
  if (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT=managed
    SIGNAL_DEPLOY_CHANNEL=source
    SIGNAL_GIT_URL=https://git.example/taxtronik/signal.git
    SIGNAL_GIT_REF=""
    SIGNAL_GIT_DIR=/opt/signal
    SIGNAL_LLM_DIR="$TMP_DIR/signal-ref-default-llm"
    configure_risk_layer_interactive
  ) </dev/null >"$out" 2>&1; then
    test_fail "managed Signal source setup silently chose a Git ref"
  fi
  assert_contains "$out" "SIGNAL_GIT_REF fehlt oder ist ungueltig"
  assert_not_contains "$env_file" "SIGNAL_GIT_REF=main"

  sha="$(printf 'b%.0s' {1..40})"
  (
    ENVFILE="$env_file"
    SIGNAL_DEPLOYMENT=managed
    SIGNAL_DEPLOY_CHANNEL=source
    SIGNAL_GIT_URL=https://git.example/taxtronik/signal.git
    SIGNAL_GIT_REF="$sha"
    SIGNAL_GIT_DIR=/opt/signal
    SIGNAL_LLM_DIR="$TMP_DIR/signal-ref-default-llm"
    configure_risk_layer_interactive
  ) </dev/null >"$out" 2>&1 || { cat "$out" >&2; test_fail "pinned Signal commit was rejected by setup"; }
  assert_key_equals "$env_file" SIGNAL_GIT_REF "$sha"
  pass "managed Signal source has no implicit moving default ref"
}

write_release_env() {
  local file="$1" version="$2" web_suffix="$3" worker_suffix="$4" commit="$5"
  cat >"$file" <<EOF
NODE_ENV=production
TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik
TAXTRONIK_VERSION=$version
TAXTRONIK_WEB_DIGEST_SUFFIX=$web_suffix
TAXTRONIK_WORKER_DIGEST_SUFFIX=$worker_suffix
TAXTRONIK_RELEASE_COMMIT=$commit
TAXTRONIK_RELEASE_MIGRATIONS_REQUIRED=false
EOF
}

write_release_state() {
  local file="$1"
  cat >"$file" <<EOF
previous=1.0.0
previous_web_digest_suffix=@sha256:$(printf '1%.0s' {1..64})
previous_worker_digest_suffix=@sha256:$(printf '2%.0s' {1..64})
previous_commit=$(printf 'a%.0s' {1..40})
current=2.0.0
current_web_digest_suffix=@sha256:$(printf '3%.0s' {1..64})
current_worker_digest_suffix=@sha256:$(printf '4%.0s' {1..64})
current_commit=$(printf 'b%.0s' {1..40})
current_rollback_requires_db_restore=false
EOF
}

test_release_contract_is_not_persisted_before_health() {
  local env_file="$TMP_DIR/release-stage.env" out="$TMP_DIR/release-stage.out"
  local old_web="@sha256:$(printf '7%.0s' {1..64})"
  local old_worker="@sha256:$(printf '8%.0s' {1..64})"
  local old_commit="$(printf 'c%.0s' {1..40})"
  write_release_env "$env_file" 2.0.0 "$old_web" "$old_worker" "$old_commit"

  if (
    ENVFILE="$env_file"
    TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik
    TAXTRONIK_VERSION=2.0.0
    load_env() { :; }
    preflight_common() { :; }
    assert_production_env() { :; }
    require_release_version() { :; }
    images_from_registry() { return 0; }
    resolve_release_contract() {
      UPDATE_VERSION=2.0.0
      UPDATE_COMMIT_SHA="$(printf 'd%.0s' {1..40})"
      UPDATE_MIGRATIONS_REQUIRED=true
      UPDATE_MIN_PREVIOUS_VERSION=""
      UPDATE_WEB_IMAGE=registry.example/taxtronik/web:2.0.0
      UPDATE_WEB_DIGEST="sha256:$(printf '5%.0s' {1..64})"
      UPDATE_WORKER_IMAGE=registry.example/taxtronik/worker:2.0.0
      UPDATE_WORKER_DIGEST="sha256:$(printf '6%.0s' {1..64})"
    }
    verify_release_checkout() { :; }
    start_infra() { :; }
    wait_postgres_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    provide_images() { :; }
    backup_before_migrations() { :; }
    run_migrations() { :; }
    ensure_provisioned_interactive() { :; }
    ensure_managed_n8n_connection() { :; }
    start_apps() { :; }
    smoke_health() { return 1; }
    deploy_readiness() { test_fail "readiness must not run after failed health"; }
    save_state() { test_fail "state must not be saved after failed health"; }
    _deploy_core
  ) >"$out" 2>&1; then
    test_fail "deploy unexpectedly succeeded despite failed health"
  fi

  assert_key_equals "$env_file" TAXTRONIK_WEB_DIGEST_SUFFIX "$old_web"
  assert_key_equals "$env_file" TAXTRONIK_WORKER_DIGEST_SUFFIX "$old_worker"
  assert_key_equals "$env_file" TAXTRONIK_RELEASE_COMMIT "$old_commit"
  assert_key_equals "$env_file" TAXTRONIK_RELEASE_MIGRATIONS_REQUIRED false
  pass "release contract is persisted only after successful health/readiness"
}

run_mock_registry_rollback() (
  local env_file="$1" state_file="$2" selected_file="$3" requested="${4:-}"
  ENVFILE="$env_file"
  STATE="$state_file"
  require_cmd() { :; }
  preflight_common() { :; }
  assert_production_env() { :; }
  images_from_registry() { return 0; }
  resolve_release_contract() { test_fail "state-backed rollback unexpectedly resolved the remote manifest"; }
  fetch_verified_release_tag() { :; }
  pull_release_images_direct() { :; }
  require_clean_release_checkout() { :; }
  start_apps() { printf '%s\n' "$TAXTRONIK_VERSION" >"$selected_file"; }
  smoke_health() { return 0; }
  deploy_readiness() { return 0; }
  save_state() { :; }
  git() { :; }
  cmd_rollback "$requested"
)

test_failed_update_recovers_state_current() {
  local env_file="$TMP_DIR/rollback-pending.env" state_file="$TMP_DIR/rollback-pending.state"
  local selected="$TMP_DIR/rollback-pending.selected"
  write_release_env "$env_file" 3.0.0 \
    "@sha256:$(printf '5%.0s' {1..64})" "@sha256:$(printf '6%.0s' {1..64})" \
    "$(printf 'd%.0s' {1..40})"
  write_release_state "$state_file"

  run_mock_registry_rollback "$env_file" "$state_file" "$selected" >/dev/null 2>&1 || \
    test_fail "failed-update recovery rollback failed"
  assert_file_equals "$selected" 2.0.0
  pass "failed update recovers the last-good state.current contract"
}

test_normal_rollback_uses_state_previous() {
  local env_file="$TMP_DIR/rollback-normal.env" state_file="$TMP_DIR/rollback-normal.state"
  local selected="$TMP_DIR/rollback-normal.selected"
  write_release_env "$env_file" 2.0.0 \
    "@sha256:$(printf '3%.0s' {1..64})" "@sha256:$(printf '4%.0s' {1..64})" \
    "$(printf 'b%.0s' {1..40})"
  write_release_state "$state_file"

  run_mock_registry_rollback "$env_file" "$state_file" "$selected" >/dev/null 2>&1 || \
    test_fail "normal rollback failed"
  assert_file_equals "$selected" 1.0.0
  pass "normal rollback selects state.previous"
}

test_rollback_blocks_migration_boundary_and_legacy_state() {
  local out_true="$TMP_DIR/rollback-migration-true.out"
  local out_unknown="$TMP_DIR/rollback-migration-unknown.out"
  if ( assert_rollback_database_compatible 1.0.0 2.0.0 1.0.0 true ) >"$out_true" 2>&1; then
    test_fail "rollback crossed a known migration boundary"
  fi
  assert_contains "$out_true" "DB-Schemas mit previous ist 'true'"

  if ( assert_rollback_database_compatible 1.0.0 2.0.0 1.0.0 unknown ) >"$out_unknown" 2>&1; then
    test_fail "rollback accepted a legacy/unknown compatibility state"
  fi
  assert_contains "$out_unknown" "DB-Schemas mit previous ist 'unknown'"
  pass "rollback blocks known and unknown migration boundaries"
}

test_pending_migration_blocks_failed_update_recovery() {
  local marker="$TMP_DIR/migration-pending-danger" out="$TMP_DIR/migration-pending-danger.out"
  cat >"$marker" <<EOF
source_version=2.0.0
source_commit=$(printf 'b%.0s' {1..40})
target_version=3.0.0
target_commit=$(printf 'd%.0s' {1..40})
requires_db_restore=true
EOF
  if (
    MIGRATION_PENDING="$marker"
    assert_rollback_database_compatible 2.0.0 2.0.0 1.0.0 false
  ) >"$out" 2>&1; then
    test_fail "failed-update recovery started old code after a pending migration"
  fi
  assert_contains "$out" "nicht finalisierter Migrationslauf"
  pass "pending migration blocks failed-update recovery"
}

test_pending_non_migration_allows_only_source_recovery() {
  local marker="$TMP_DIR/migration-pending-safe" out="$TMP_DIR/migration-pending-safe.out"
  cat >"$marker" <<EOF
source_version=2.0.0
source_commit=$(printf 'b%.0s' {1..40})
target_version=3.0.0
target_commit=$(printf 'd%.0s' {1..40})
requires_db_restore=false
EOF
  (
    MIGRATION_PENDING="$marker"
    assert_rollback_database_compatible 2.0.0 2.0.0 1.0.0 false
  ) || test_fail "safe pending activation did not allow its exact source recovery"
  if (
    MIGRATION_PENDING="$marker"
    assert_rollback_database_compatible 1.0.0 2.0.0 1.0.0 false
  ) >"$out" 2>&1; then
    test_fail "safe pending activation allowed an arbitrary older target"
  fi
  assert_contains "$out" "nur der vorgemerkte Quellstand '2.0.0'"
  pass "pending non-migration activation allows only exact source recovery"
}

test_state_persists_migration_rollback_requirement() {
  local state_file="$TMP_DIR/migration-state" marker="$TMP_DIR/migration-state.pending"
  write_release_state "$state_file"
  cat >"$marker" <<'EOF'
source_version=2.0.0
target_version=3.0.0
requires_db_restore=true
EOF
  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_WEB_DIGEST_SUFFIX="@sha256:$(printf '5%.0s' {1..64})"
    TAXTRONIK_WORKER_DIGEST_SUFFIX="@sha256:$(printf '6%.0s' {1..64})"
    TAXTRONIK_RELEASE_COMMIT="$(printf 'd%.0s' {1..40})"
    save_state
  )
  assert_key_equals "$state_file" current_rollback_requires_db_restore true
  pass "release state persists migration rollback requirement"
}

test_restored_rollback_blocks_unmigrated_reverse_path() {
  local state_file="$TMP_DIR/restored-reverse.state"
  local marker="$TMP_DIR/restored-reverse.authorization" out="$TMP_DIR/restored-reverse.out"
  write_release_state "$state_file"
  cat >"$marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF

  (
    STATE="$state_file"
    DB_RESTORE_AUTHORIZATION="$marker"
    TAXTRONIK_VERSION=1.0.0
    TAXTRONIK_WEB_DIGEST_SUFFIX="@sha256:$(printf '1%.0s' {1..64})"
    TAXTRONIK_WORKER_DIGEST_SUFFIX="@sha256:$(printf '2%.0s' {1..64})"
    TAXTRONIK_RELEASE_COMMIT="$(printf 'a%.0s' {1..40})"
    TAXTRONIK_ROLLBACK_REQUIRES_DB_RESTORE=false
    save_state
  )

  assert_key_equals "$state_file" current 1.0.0
  assert_key_equals "$state_file" previous 2.0.0
  assert_key_equals "$state_file" current_rollback_requires_db_restore unknown
  rm -f "$marker"
  if (
    STATE="$state_file"
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$TMP_DIR/restored-reverse.no-migration"
    assert_rollback_database_compatible 2.0.0 1.0.0 2.0.0 unknown
  ) >"$out" 2>&1; then
    test_fail "restored schema allowed reverse activation without migrations"
  fi
  assert_contains "$out" "DB-Schemas mit previous ist 'unknown'"
  pass "database restore blocks an unmigrated reverse rollback"
}

test_database_restore_authorizes_only_declared_release() {
  local marker="$TMP_DIR/database-restored" out="$TMP_DIR/database-restored.out"
  cat >"$marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF
  (
    DB_RESTORE_AUTHORIZATION="$marker"
    assert_rollback_database_compatible 1.0.0 2.0.0 1.5.0 true
  ) || test_fail "matching restored release was not authorized"
  if (
    DB_RESTORE_AUTHORIZATION="$marker"
    assert_rollback_database_compatible 1.5.0 2.0.0 1.5.0 true
  ) >"$out" 2>&1; then
    test_fail "restore authorization was reused for a different release"
  fi
  assert_contains "$out" "ausschliesslich fuer Release 1.0.0 autorisiert"
  pass "database restore authorizes only its declared release"
}

test_migration_transition_preserves_strongest_requirement() {
  local state_file="$TMP_DIR/transition-monotonic.state"
  local marker="$TMP_DIR/transition-monotonic.pending"
  local source_commit target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  target_commit="$(printf 'd%.0s' {1..40})"
  write_release_state "$state_file"

  cat >"$marker" <<EOF
source_version=2.0.0
source_commit=$source_commit
target_version=3.0.0
target_commit=$target_commit
requires_db_restore=true
EOF
  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-monotonic.no-restore"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    pending_database_migration_requirement() { printf 'false'; }
    begin_migration_transition
  ) >/dev/null
  assert_key_equals "$marker" requires_db_restore true

  sed -i 's/requires_db_restore=true/requires_db_restore=unknown/' "$marker"
  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-monotonic.no-restore"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    pending_database_migration_requirement() { printf 'false'; }
    begin_migration_transition
  ) >/dev/null
  assert_key_equals "$marker" requires_db_restore unknown

  sed -i 's/requires_db_restore=unknown/requires_db_restore=false/' "$marker"
  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-monotonic.no-restore"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    pending_database_migration_requirement() { printf 'true'; }
    begin_migration_transition
  ) >/dev/null
  assert_key_equals "$marker" requires_db_restore true
  pass "migration retry preserves or strengthens the original restore barrier"
}

test_migration_transition_never_replaces_another_contract() {
  local state_file="$TMP_DIR/transition-conflict.state"
  local marker="$TMP_DIR/transition-conflict.pending" before="$TMP_DIR/transition-conflict.before"
  local out="$TMP_DIR/transition-conflict.out" source_commit old_target_commit new_target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"
  write_release_state "$state_file"
  cat >"$marker" <<EOF
source_version=2.0.0
source_commit=$source_commit
target_version=2.5.0
target_commit=$old_target_commit
requires_db_restore=unknown
EOF
  cp "$marker" "$before"
  if (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-conflict.no-restore"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_RELEASE_COMMIT="$new_target_commit"
    pending_database_migration_requirement() { printf 'false'; }
    begin_migration_transition
  ) >"$out" 2>&1; then
    test_fail "a pending migration contract was replaced by another transition"
  fi
  cmp -s "$marker" "$before" || test_fail "conflicting transition modified the original marker"
  assert_contains "$out" "anderen Release-Uebergang"
  pass "migration retry refuses to replace a different pending contract"
}

test_verified_non_migration_retarget_requires_exact_forward_state() {
  local source_commit old_target_commit new_target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"

  (
    git() { [[ "$*" == *"merge-base --is-ancestor $old_target_commit $new_target_commit"* ]]; }
    database_is_fully_migrated_for_commit() { [[ "$1" == "$old_target_commit" ]]; }
    can_retarget_verified_non_migration_transition \
      source-bbbbbbbbbbbb "$source_commit" \
      source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" \
      source-dddddddddddd "$new_target_commit" false
  ) || test_fail "verified migrations-free descendant was rejected"

  (
    git() { return 0; }
    database_is_fully_migrated_for_commit() { return 0; }
    can_retarget_verified_non_migration_transition \
      source-bbbbbbbbbbbb "$source_commit" \
      source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" \
      source-dddddddddddd "$new_target_commit" unknown
  ) || test_fail "migration-free Git tree could not resolve an unknown historical probe"

  if (
    git() {
      [[ "$*" != *"diff --quiet $source_commit $old_target_commit"* ]]
    }
    database_is_fully_migrated_for_commit() { return 0; }
    can_retarget_verified_non_migration_transition \
      source-bbbbbbbbbbbb "$source_commit" \
      source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" \
      source-dddddddddddd "$new_target_commit" unknown
  ); then
    test_fail "unknown migration requirement with changed migration tree was retargeted"
  fi

  if (
    git() { return 0; }
    database_is_fully_migrated_for_commit() { return 1; }
    can_retarget_verified_non_migration_transition \
      source-bbbbbbbbbbbb "$source_commit" \
      source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" \
      source-dddddddddddd "$new_target_commit" false
  ); then
    test_fail "incompletely migrated old target was retargeted"
  fi

  if (
    git() { return 0; }
    database_is_fully_migrated_for_commit() { return 0; }
    can_retarget_verified_non_migration_transition \
      source-bbbbbbbbbbbb "$source_commit" \
      source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" \
      source-eeeeeeeeeeee "$new_target_commit" false
  ); then
    test_fail "source version not bound to its commit was retargeted"
  fi

  pass "migrations-free pending retarget requires exact Git, ancestry, version and database state"
}

test_migration_transition_retargets_verified_non_migration_descendant() {
  local state_file="$TMP_DIR/transition-non-migration.state"
  local marker="$TMP_DIR/transition-non-migration.pending"
  local out="$TMP_DIR/transition-non-migration.out"
  local source_commit old_target_commit new_target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"
  cat >"$state_file" <<EOF
current=source-bbbbbbbbbbbb
current_commit=$source_commit
current_rollback_requires_db_restore=false
EOF
  cat >"$marker" <<EOF
source_version=source-bbbbbbbbbbbb
source_commit=$source_commit
target_version=source-cccccccccccc
target_commit=$old_target_commit
requires_db_restore=false
EOF

  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-non-migration.no-restore"
    TAXTRONIK_VERSION=source-dddddddddddd
    TAXTRONIK_RELEASE_COMMIT="$new_target_commit"
    pending_database_migration_requirement() { printf 'true'; }
    can_retarget_verified_non_migration_transition() { return 0; }
    can_retarget_recoverable_gwg_034_transition() {
      test_fail "GwG special recovery was used for a migrations-free transition"
    }
    begin_migration_transition
  ) >"$out" 2>&1

  assert_key_equals "$marker" source_version source-bbbbbbbbbbbb
  assert_key_equals "$marker" source_commit "$source_commit"
  assert_key_equals "$marker" target_version source-dddddddddddd
  assert_key_equals "$marker" target_commit "$new_target_commit"
  assert_key_equals "$marker" requires_db_restore true
  assert_contains "$out" "migrationsfreien Fehlerzustand"
  pass "verified migrations-free activation failure advances to a descendant without weakening restore"
}

test_migration_transition_retargets_only_verified_gwg_034_recovery() {
  local state_file="$TMP_DIR/transition-gwg-034.state"
  local marker="$TMP_DIR/transition-gwg-034.pending"
  local out="$TMP_DIR/transition-gwg-034.out" source_commit old_target_commit new_target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"
  write_release_state "$state_file"
  cat >"$marker" <<EOF
source_version=2.0.0
source_commit=$source_commit
target_version=2.5.0
target_commit=$old_target_commit
requires_db_restore=true
EOF

  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-gwg-034.no-restore"
    TAXTRONIK_VERSION=3.0.0
    TAXTRONIK_RELEASE_COMMIT="$new_target_commit"
    pending_database_migration_requirement() { printf 'false'; }
    can_retarget_recoverable_gwg_034_transition() { return 0; }
    begin_migration_transition
  ) >"$out" 2>&1

  assert_key_equals "$marker" source_version 2.0.0
  assert_key_equals "$marker" source_commit "$source_commit"
  assert_key_equals "$marker" target_version 3.0.0
  assert_key_equals "$marker" target_commit "$new_target_commit"
  assert_key_equals "$marker" requires_db_restore true
  assert_contains "$out" "GwG-Migrationsuebergang 03400"
  pass "verified GwG 034 recovery can advance the pending target without weakening it"
}

test_migration_transition_retargets_manually_recovered_legacy_target_before_new_migration() {
  local state_file="$TMP_DIR/transition-gwg-034-manual.state"
  local marker="$TMP_DIR/transition-gwg-034-manual.pending"
  local out="$TMP_DIR/transition-gwg-034-manual.out" old_target_commit new_target_commit
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"
  cat >"$state_file" <<'EOF'
current=2026-06-16
current_commit=
current_rollback_requires_db_restore=true
EOF
  cat >"$marker" <<EOF
source_version=2026-06-16
source_commit=
target_version=2026-06-16
target_commit=$old_target_commit
requires_db_restore=true
EOF

  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-gwg-034-manual.no-restore"
    TAXTRONIK_VERSION=2026-06-16
    TAXTRONIK_RELEASE_COMMIT="$new_target_commit"
    # Der neue Vorwaerts-Commit bringt eine weitere Migration mit. Das muss den
    # relativ zum alten Marker-Ziel vollstaendig migrierten Stand nicht sperren.
    pending_database_migration_requirement() { printf 'true'; }
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 1; }
    database_is_fully_migrated_for_commit() { [[ "$1" == "$old_target_commit" ]]; }
    begin_migration_transition
  ) >"$out" 2>&1

  assert_key_equals "$marker" source_version 2026-06-16
  assert_key_equals "$marker" source_commit ""
  assert_key_equals "$marker" target_version 2026-06-16
  assert_key_equals "$marker" target_commit "$new_target_commit"
  assert_key_equals "$marker" requires_db_restore true
  assert_contains "$out" "GwG-Migrationsuebergang 03400"
  pass "manually recovered legacy target can advance to a successor migration without weakening restore"
}

test_migration_transition_captures_legacy_update_source_commit() {
  local state_file="$TMP_DIR/transition-legacy-source.state"
  local marker="$TMP_DIR/transition-legacy-source.pending"
  local source_commit target_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  target_commit="$(printf 'd%.0s' {1..40})"
  cat >"$state_file" <<'EOF'
current=2026-06-16
current_commit=
current_rollback_requires_db_restore=true
EOF

  (
    STATE="$state_file"
    MIGRATION_PENDING="$marker"
    DB_RESTORE_AUTHORIZATION="$TMP_DIR/transition-legacy-source.no-restore"
    TAXTRONIK_VERSION=2026-06-16
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    _TAXTRONIK_INTERNAL_UPDATE_SOURCE_COMMIT="$source_commit"
    pending_database_migration_requirement() { printf 'false'; }
    begin_migration_transition
  ) >/dev/null

  assert_key_equals "$marker" source_version 2026-06-16
  assert_key_equals "$marker" source_commit "$source_commit"
  assert_key_equals "$marker" target_commit "$target_commit"
  pass "first legacy update captures its pre-merge checkout as source commit"
}

test_manual_gwg_034_resolution_requires_schema_invariants() {
  local old_target_commit calls="$TMP_DIR/gwg-034-resolution.calls"
  old_target_commit="$(printf 'c%.0s' {1..40})"

  if (
    GWG_CALLS="$calls"
    # Simuliert `prisma migrate resolve --applied`, ohne die 034-DDL
    # tatsaechlich ausgefuehrt zu haben: Die versionierte Pruefung meldet die
    # fehlende Vernichtungsfunktion.
    GWG_ANSWER_034='gwg_034.function:app.destroy_gwg_check(uuid)'
    git() { printf '%s\n' 20260801003400_gwg_fail_closed_and_destruction; }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then
        printf 'no'
      elif [[ "$*" == *"SELECT migration_name"* ]]; then
        printf '%s\n' 20260801003400_gwg_fail_closed_and_destruction
      else
        fake_gwg_invariant_psql "$@"
      fi
    }
    database_is_fully_migrated_for_commit "$old_target_commit"
  ) >/dev/null 2>&1; then
    test_fail "finished GwG 034 journal without schema invariants was accepted"
  fi
  assert_file_equals "$calls" "034-fail-closed-and-destruction.sql"

  (
    git() { printf '%s\n' 20260801003300_pre_gwg_hardening; }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then
        printf 'no'
      elif [[ "$*" == *"SELECT migration_name"* ]]; then
        printf '%s\n' 20260801003300_pre_gwg_hardening
      else
        return 1
      fi
    }
    database_is_fully_migrated_for_commit "$old_target_commit"
  ) || test_fail "pre-GwG-034 target was incorrectly required to expose 034 invariants"

  pass "manual GwG 034 resolution requires the real schema while pre-034 targets remain valid"
}

test_gwg_identity_invariant_contract_covers_schema_and_guards() {
  local file="$GWG_INVARIANT_DIR/043-identity-subjects-and-document-sets.sql"
  local calls="$TMP_DIR/gwg-identity.calls" out="$TMP_DIR/gwg-identity.out" status=0

  # Inhalt der versionierten Datei; gegen die echte DB laeuft sie in
  # packages/db/src/__tests__/db-invariants.test.ts und im CI-Pruefer.
  assert_contains "$file" "identity_assignment_required"
  assert_contains "$file" "document_set_id"
  assert_contains "$file" "natural_client_subject_id"
  assert_contains "$file" "beneficial_owner_subject_id"
  assert_contains "$file" "representative_subject_id"
  assert_contains "$file" "identity_assignment_confirmed_at"
  assert_contains "$file" "identity_assignment_confirmed_by"
  assert_contains "$file" "public.gwg_representative"
  assert_contains "$file" "app.guard_gwg_id_document_subject_and_set()"
  assert_contains "$file" "app.enforce_gwg_document_set_consistency()"
  assert_contains "$file" "app.gwg_check_has_confirmed_identity(uuid)"
  assert_contains "$file" "app.enforce_gwg_identity_assignment_on_verification()"
  assert_contains "$file" "app.invalidate_gwg_beneficial_owner_identity_assignment()"
  assert_contains "$file" "gwg_id_document_subject_and_set_guard"
  assert_contains "$file" "gwg_document_set_consistency"
  assert_contains "$file" "00_gwg_check_identity_verification_guard"
  assert_contains "$file" "gwg_beneficial_owner_identity_assignment_invalidate"

  (
    GWG_CALLS="$calls"
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_identity_invariants
  ) || test_fail "complete GwG identity invariant probe was rejected"
  assert_file_equals "$calls" "043-identity-subjects-and-document-sets.sql"

  (
    GWG_ANSWER_043='gwg_043.forced_rls:gwg_representative'
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_identity_invariants
  ) >"$out" 2>&1 || status=$?
  [[ "$status" == 1 ]] || test_fail "GwG identity violation must return 1, got $status"
  assert_contains "$out" "GwG-Invariante verletzt (043-identity-subjects-and-document-sets.sql)"
  assert_contains "$out" "gwg_043.forced_rls:gwg_representative"

  pass "GwG identity invariant contract covers schema, functions and active guards"
}

test_gwg_044_invariant_requires_immutable_evidence_versions() {
  local file="$GWG_INVARIANT_DIR/044-legacy-guard-recovery.sql"
  local calls="$TMP_DIR/gwg-044.calls" out="$TMP_DIR/gwg-044.out" status=0

  assert_contains "$file" "app.block_version_during_gwg_destruction()"
  assert_contains "$file" "public.\"gwg_id_document\""
  assert_contains "$file" "app.gwg_destroy_document_id"
  assert_contains "$file" "authorized_delete"
  assert_contains "$file" "FOR UPDATE"
  assert_contains "$file" "document_version_block_gwg_destruction"

  (
    GWG_CALLS="$calls"
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_044_invariants
  ) || test_fail "complete GwG 044 invariant probe was rejected"
  assert_file_equals "$calls" "044-legacy-guard-recovery.sql"

  (
    GWG_ANSWER_044='gwg_044.function_body:app.block_version_during_gwg_destruction().document_row_lock'
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_044_invariants
  ) >"$out" 2>&1 || status=$?
  [[ "$status" == 1 ]] || test_fail "GwG 044 violation must return 1, got $status"
  assert_contains "$out" "gwg_044.function_body:app.block_version_during_gwg_destruction().document_row_lock"

  pass "GwG 044 invariant requires immutable assigned evidence versions"
}

test_manual_gwg_identity_resolution_requires_schema_invariants() {
  local target_commit calls="$TMP_DIR/gwg-identity-resolution.calls"
  target_commit="$(printf 'c%.0s' {1..40})"

  if (
    GWG_ANSWER_043='gwg_043.table:gwg_representative'
    git() {
      printf '%s\n' \
        20260801003400_gwg_fail_closed_and_destruction \
        20260801004300_gwg_identity_subjects_and_document_sets \
        20260801004400_legacy_gwg_guard_recovery
    }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then
        printf 'no\n'
      elif [[ "$*" == *"SELECT migration_name"* ]]; then
        printf '%s\n' \
          20260801003400_gwg_fail_closed_and_destruction \
          20260801004300_gwg_identity_subjects_and_document_sets \
          20260801004400_legacy_gwg_guard_recovery
      else
        fake_gwg_invariant_psql "$@"
      fi
    }
    database_is_fully_migrated_for_commit "$target_commit"
  ) >/dev/null 2>&1; then
    test_fail "finished GwG 043/044 journal without identity schema invariants was accepted"
  fi

  (
    GWG_CALLS="$calls"
    git() {
      printf '%s\n' \
        20260801003400_gwg_fail_closed_and_destruction \
        20260801004300_gwg_identity_subjects_and_document_sets \
        20260801004400_legacy_gwg_guard_recovery
    }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then
        printf 'no\n'
      elif [[ "$*" == *"SELECT migration_name"* ]]; then
        printf '%s\n' \
          20260801003400_gwg_fail_closed_and_destruction \
          20260801004300_gwg_identity_subjects_and_document_sets \
          20260801004400_legacy_gwg_guard_recovery
      else
        fake_gwg_invariant_psql "$@"
      fi
    }
    database_is_fully_migrated_for_commit "$target_commit"
  ) || test_fail "complete GwG 043/044 schema invariants were rejected"
  assert_file_equals "$calls" $'034-fail-closed-and-destruction.sql\n043-identity-subjects-and-document-sets.sql\n044-legacy-guard-recovery.sql'

  pass "manual GwG 043/044 resolution requires the real identity protection schema"
}

test_gwg_invariants_are_versioned_single_source() {
  local file name
  # Jede versionierte Datei ist im Deploy-Gate verdrahtet und umgekehrt; CI
  # prueft genau diese Dateien mit packages/db/scripts/check-db-invariants.mjs.
  for file in "$GWG_INVARIANT_DIR"/*.sql; do
    name="${file##*/}"
    grep -Fq "=\"$name\"" "$OPS_SOURCES" || \
      test_fail "versioned GwG invariant $name is not wired into ops-lib.sh"
  done
  for name in "$GWG_INVARIANTS_034" "$GWG_INVARIANTS_IDENTITY" "$GWG_INVARIANTS_044"; do
    [[ -f "$GWG_INVARIANT_DIR/$name" ]] || test_fail "ops-lib.sh references missing invariant $name"
  done
  # Kein zweiter, eingebetteter SQL-Stand der Invarianten im Operator.
  for name in gwg_check_no_hard_delete gwg_representative_isolation \
              gwg_document_set_consistency authorized_delete; do
    grep -Fq -- "$name" "$GWG_INVARIANT_DIR"/*.sql || \
      test_fail "versioned GwG invariants no longer check $name"
    assert_not_contains "$OPS_SOURCES" "$name"
  done
  pass "GwG invariants live only in versioned SQL files wired into the deploy gate"
}

test_gwg_invariant_sql_error_is_not_reported_as_violation() {
  local out="$TMP_DIR/gwg-sql-error.out" status=0

  (
    GWG_ANSWER_034=ERROR
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_invariants_for_checkout
  ) >"$out" 2>&1 || status=$?
  [[ "$status" == 2 ]] || test_fail "GwG SQL error must return 2, got $status"
  assert_contains "$out" "GwG-Invariantenpruefung 034-fail-closed-and-destruction.sql: SQL-/Verbindungsfehler (Exit 3)"
  assert_contains "$out" 'relation "information_schema.columns" does not exist'
  assert_not_contains "$out" "GwG-Invariante verletzt"

  status=0
  (
    compose() { printf 'service "postgres" is not running\n' >&2; return 1; }
    database_has_gwg_invariants_for_checkout
  ) >"$out" 2>&1 || status=$?
  [[ "$status" == 2 ]] || test_fail "unreachable postgres must return 2, got $status"
  assert_contains "$out" 'service "postgres" is not running'
  assert_not_contains "$out" "GwG-Invariante verletzt"

  status=0
  (
    GWG_ANSWER_034=EMPTY_ROW
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_invariants_for_checkout
  ) >"$out" 2>&1 || status=$?
  [[ "$status" == 1 ]] || test_fail "an unnamed violation row must never count as success, got $status"
  assert_contains "$out" "<Verletzung ohne Namen>"

  pass "GwG invariant SQL errors are reported as such and never count as success"
}

# v0.2.1 enthaelt die Dateien noch nicht. Ohne die Fassung des Ausgangsstands
# braeche jeder Rollback dorthin nach dem Start der Container ab.
test_rollback_checks_gwg_invariants_with_the_source_release() {
  local repo="$TMP_DIR/gwg-rollback" calls="$TMP_DIR/gwg-rollback.calls" out="$TMP_DIR/gwg-rollback.out" quelle
  mkdir -p "$repo/packages/db/invariants" "$repo/packages/db/prisma/migrations/20260801004400_legacy_gwg_guard_recovery"
  cp -r "$GWG_INVARIANT_DIR" "$repo/packages/db/invariants/gwg"
  git -C "$repo" init -q
  git -C "$repo" add packages/db/invariants
  git -C "$repo" -c user.name=Test -c user.email=test@example.test commit -qm neu
  quelle="$(git -C "$repo" rev-parse HEAD)"
  rm -r -- "$repo/packages/db/invariants"
  pruefe() (
    ROOT="$repo" GWG_CALLS="$calls" _TAXTRONIK_ROLLBACK_SOURCE_COMMIT="$1"
    : >"$calls"
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_invariants_for_checkout
  ) >"$out" 2>&1
  pruefe "$quelle" || { cat "$out" >&2; test_fail "rollback target without invariant files was refused"; }
  assert_file_equals "$calls" $'034-fail-closed-and-destruction.sql\n043-identity-subjects-and-document-sets.sql\n044-legacy-guard-recovery.sql'
  if GWG_ANSWER_044=verletzt pruefe "$quelle"; then test_fail "violation was ignored for a rollback target"; fi
  # Ausserhalb eines Rollbacks bleibt die fehlende Datei ein Fehler.
  if pruefe ""; then test_fail "missing invariant files were accepted"; fi
  assert_contains "$out" "Datei fehlt im Checkout"
  pass "rollback to a release without invariant files checks with the source release"
}

gwg_binding_root() {
  local root="$TMP_DIR/gwg-binding-$1" migration
  shift
  mkdir -p "$root/packages/db/prisma/migrations" "$root/packages/db/invariants"
  cp -R "$GWG_INVARIANT_DIR" "$root/packages/db/invariants/"
  for migration in "$@"; do mkdir -p "$root/packages/db/prisma/migrations/$migration"; done
  printf '%s' "$root"
}

assert_gwg_binding() {
  local name="$1" expected="$2" root calls="$TMP_DIR/gwg-binding-$1.calls"
  shift 2
  root="$(gwg_binding_root "$name" "$@")"
  (
    ROOT="$root"
    GWG_CALLS="$calls"
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_invariants_for_checkout
  ) || test_fail "GwG binding $name rejected a complete protection schema"
  assert_file_equals "$calls" "$expected"
}

test_gwg_invariants_keep_migration_presence_conditions() {
  local f034=034-fail-closed-and-destruction.sql
  local f043=043-identity-subjects-and-document-sets.sql
  local f044=044-legacy-guard-recovery.sql
  local m034=20260801003400_gwg_fail_closed_and_destruction
  local m043=20260801004300_gwg_identity_subjects_and_document_sets
  local m044=20260801004400_legacy_gwg_guard_recovery
  local root calls="$TMP_DIR/gwg-binding-stop.calls" status=0

  assert_gwg_binding pre-gwg ""
  assert_gwg_binding only-034 "$f034" "$m034"
  assert_gwg_binding only-043 "$f043" "$m043"
  assert_gwg_binding 034-043 "$f034"$'\n'"$f043" "$m034" "$m043"
  assert_gwg_binding recovery-044 "$f034"$'\n'"$f043"$'\n'"$f044" "$m044"

  # Die erste nicht erfuellte Pruefung beendet den Lauf und bestimmt den Status.
  root="$(gwg_binding_root stop "$m034" "$m043" "$m044")"
  (
    ROOT="$root"
    GWG_CALLS="$calls"
    GWG_ANSWER_034='gwg_034.trigger:gwg_check.gwg_check_no_hard_delete'
    compose() { fake_gwg_invariant_psql "$@"; }
    database_has_gwg_invariants_for_checkout
  ) >/dev/null 2>&1 || status=$?
  [[ "$status" == 1 ]] || test_fail "first violated GwG invariant must return 1, got $status"
  assert_file_equals "$calls" "$f034"

  pass "GwG invariant files keep the migration-presence binding of the checkout"
}

test_gwg_034_retarget_requires_exact_forward_state() {
  local source_commit old_target_commit new_target_commit other_source_commit
  source_commit="$(printf 'b%.0s' {1..40})"
  old_target_commit="$(printf 'c%.0s' {1..40})"
  new_target_commit="$(printf 'd%.0s' {1..40})"
  other_source_commit="$(printf 'e%.0s' {1..40})"

  (
    git() {
      [[ "$*" == *"ls-tree -d --name-only"* ]] || return 1
      printf '%s\n' \
        20260801003400_gwg_fail_closed_and_destruction \
        20260801004000_poa_created_at_db_clock
    }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then
        printf 'no'
      elif [[ "$*" == *"SELECT migration_name"* ]]; then
        printf '%s\n' \
          20260801003400_gwg_fail_closed_and_destruction \
          20260801004000_poa_created_at_db_clock
      else
        fake_gwg_invariant_psql "$@"
      fi
    }
    # Eine neue Migration im aktuellen Vorwaerts-Checkout darf die bestaetigte
    # Vollstaendigkeit des alten Marker-Ziels nicht entkraeften.
    pending_database_migration_requirement() { printf 'true'; }
    database_is_fully_migrated_for_commit "$old_target_commit"
  ) || test_fail "fully migrated marker target was rejected because its successor has a new migration"

  if (
    git() { printf '%s\n' 20260801003400_gwg_fail_closed_and_destruction; }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then printf 'yes';
      else printf '%s\n' 20260801003400_gwg_fail_closed_and_destruction; fi
    }
    database_is_fully_migrated_for_commit "$old_target_commit"
  ); then
    test_fail "open Prisma journal was accepted as fully migrated"
  fi

  if (
    git() {
      printf '%s\n' \
        20260801003400_gwg_fail_closed_and_destruction \
        20260801004000_poa_created_at_db_clock
    }
    compose() {
      if [[ "$*" == *"finished_at IS NULL"* ]]; then printf 'no';
      else printf '%s\n' 20260801003400_gwg_fail_closed_and_destruction; fi
    }
    database_is_fully_migrated_for_commit "$old_target_commit"
  ); then
    test_fail "marker target with a missing historical migration was accepted as fully migrated"
  fi

  (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2.0.0 "$source_commit" 2.5.0 "$old_target_commit" \
      2.0.0 "$source_commit" 3.0.0 "$new_target_commit"
  ) || test_fail "exact GwG 034 forward recovery was rejected"

  (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "$source_commit" 2026-06-16 "$old_target_commit" \
      2026-06-16 "$source_commit" 2026-06-16 "$new_target_commit"
  ) || test_fail "same non-SemVer release tag rejected a forward fix commit"

  (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      source-bbbbbbbbbbbb "$source_commit" source-cccccccccccc "$old_target_commit" \
      source-bbbbbbbbbbbb "$source_commit" source-dddddddddddd "$new_target_commit"
  ) || test_fail "automatic source commit identities blocked a forward recovery"

  (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "" 2026-06-16 "$old_target_commit" \
      2026-06-16 "" 2026-06-16 "$new_target_commit" true
  ) || test_fail "recoverable legacy transition without source commit was rejected"

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "" 2026-06-16 "$old_target_commit" \
      2026-06-16 "" 2026-06-16 "$new_target_commit" false
  ); then
    test_fail "legacy transition without source commit bypassed its restore requirement"
  fi

  (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 1; }
    database_is_fully_migrated_for_commit() { [[ "$1" == "$old_target_commit" ]]; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "" 2026-06-16 "$old_target_commit" \
      2026-06-16 "" 2026-06-16 "$new_target_commit" true
  ) || test_fail "fully migrated legacy recovery transition was rejected"

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 1; }
    database_is_fully_migrated_for_commit() { return 1; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "" 2026-06-16 "$old_target_commit" \
      2026-06-16 "" 2026-06-16 "$new_target_commit" true
  ); then
    test_fail "legacy transition advanced while database migrations were not current"
  fi

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2.0.0 "$source_commit" 2.5.0 "$old_target_commit" \
      2.0.0 "$other_source_commit" 3.0.0 "$new_target_commit"
  ); then
    test_fail "GwG 034 recovery accepted a different source commit"
  fi

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2.0.0 "$source_commit" 2.5.0 "$old_target_commit" \
      2.0.0 "$source_commit" 2.4.0 "$new_target_commit"
  ); then
    test_fail "GwG 034 recovery accepted a version downgrade"
  fi

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 0; }
    can_retarget_recoverable_gwg_034_transition \
      2026-06-16 "$source_commit" 2026-06-16 "$old_target_commit" \
      2026-06-16 "$source_commit" 2026-06-17 "$new_target_commit"
  ); then
    test_fail "GwG 034 recovery accepted an incomparable release-tag change"
  fi

  if (
    git() { return 0; }
    gwg_034_migration_is_fixed() { return 0; }
    database_has_recoverable_gwg_034_failure() { return 1; }
    can_retarget_recoverable_gwg_034_transition \
      2.0.0 "$source_commit" 2.5.0 "$old_target_commit" \
      2.0.0 "$source_commit" 3.0.0 "$new_target_commit"
  ); then
    test_fail "GwG 034 recovery accepted an unverified database state"
  fi

  gwg_034_migration_is_fixed || test_fail "migration 034 safety signature is incomplete"
  pass "GwG 034 pending retarget requires the exact forward and database state"
}

test_compose_writer_passthrough_is_blocked_by_recovery_markers() {
  local restore_marker="$TMP_DIR/compose-guard.restore" pending_marker="$TMP_DIR/compose-guard.pending"
  local missing_restore="$TMP_DIR/compose-guard.no-restore" missing_pending="$TMP_DIR/compose-guard.no-pending"
  local target_commit side out command kind
  target_commit="$(printf 'd%.0s' {1..40})"
  cat >"$restore_marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF
  cat >"$pending_marker" <<EOF
source_version=2.0.0
source_commit=$(printf 'b%.0s' {1..40})
target_version=3.0.0
target_commit=$target_commit
requires_db_restore=true
EOF

  for kind in restore pending; do
    for command in up restart; do
      side="$TMP_DIR/compose-guard-${kind}-${command}.side"
      out="$TMP_DIR/compose-guard-${kind}-${command}.out"
      if (
        if [[ "$kind" == "restore" ]]; then
          DB_RESTORE_AUTHORIZATION="$restore_marker"; MIGRATION_PENDING="$missing_pending"
        else
          DB_RESTORE_AUTHORIZATION="$missing_restore"; MIGRATION_PENDING="$pending_marker"
          TAXTRONIK_RELEASE_COMMIT="$target_commit"
        fi
        render_s3_config() { printf 'render\n' >>"$side"; }
        ensure_compose_image_pinning() { printf 'pinning\n' >>"$side"; }
        reconcile_n8n_encryption_key_from_volume() { printf 'reconcile\n' >>"$side"; }
        docker() { printf 'docker %s\n' "$*" >>"$side"; }
        compose "$command" -d
      ) >"$out" 2>&1; then
        test_fail "compose $command bypassed the $kind writer barrier"
      fi
      assert_not_exists_or_empty "$side"
      assert_contains "$out" "Writer-Start blockiert"
    done
  done
  pass "CLI compose up/restart cannot bypass restore or migration barriers"
}

test_internal_writer_activation_is_bound_to_exact_contract() {
  local pending_marker="$TMP_DIR/writer-activation.pending" restore_marker="$TMP_DIR/writer-activation.restore"
  local missing_restore="$TMP_DIR/writer-activation.no-restore" missing_pending="$TMP_DIR/writer-activation.no-pending"
  local source_commit target_commit side out
  source_commit="$(printf 'b%.0s' {1..40})"
  target_commit="$(printf 'd%.0s' {1..40})"
  cat >"$pending_marker" <<EOF
source_version=2.0.0
source_commit=$source_commit
target_version=3.0.0
target_commit=$target_commit
requires_db_restore=true
EOF
  side="$TMP_DIR/writer-activation.allowed.side"
  (
    MIGRATION_PENDING="$pending_marker"
    DB_RESTORE_AUTHORIZATION="$missing_restore"
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    run_backup_dir_init() { printf 'backup-dir-init\n' >>"$side"; }
    compose() { printf 'compose %s\n' "$*" >>"$side"; }
    start_apps_for_activation deploy 3.0.0
  ) >/dev/null
  assert_contains "$side" "backup-dir-init"
  assert_contains "$side" "compose up"

  side="$TMP_DIR/writer-activation-denied.side"
  out="$TMP_DIR/writer-activation-denied.out"
  if (
    MIGRATION_PENDING="$pending_marker"
    DB_RESTORE_AUTHORIZATION="$missing_restore"
    TAXTRONIK_RELEASE_COMMIT="$target_commit"
    run_backup_dir_init() { printf 'backup-dir-init\n' >>"$side"; }
    compose() { printf 'compose\n' >>"$side"; }
    start_apps_for_activation deploy 3.0.1
  ) >"$out" 2>&1; then
    test_fail "a mismatching deploy contract started writers"
  fi
  assert_not_exists_or_empty "$side"
  assert_contains "$out" "Nicht finalisierter Migrationsvertrag"

  cat >"$restore_marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF
  side="$TMP_DIR/writer-restore-allowed.side"
  (
    DB_RESTORE_AUTHORIZATION="$restore_marker"
    MIGRATION_PENDING="$missing_pending"
    run_backup_dir_init() { printf 'backup-dir-init\n' >>"$side"; }
    compose() { printf 'compose %s\n' "$*" >>"$side"; }
    start_apps_for_activation rollback 1.0.0
  ) >/dev/null
  assert_contains "$side" "compose up"

  side="$TMP_DIR/writer-restore-denied.side"
  if (
    DB_RESTORE_AUTHORIZATION="$restore_marker"
    MIGRATION_PENDING="$missing_pending"
    run_backup_dir_init() { printf 'backup-dir-init\n' >>"$side"; }
    compose() { printf 'compose\n' >>"$side"; }
    start_apps_for_activation deploy 1.0.0
  ) >"$out" 2>&1; then
    test_fail "a deploy activated a restored production database"
  fi
  assert_not_exists_or_empty "$side"
  assert_contains "$out" "nur mit './taxtronik rollback 1.0.0'"
  pass "internal writer activation is bound to the exact deploy or restored rollback contract"
}

test_full_backup_cannot_start_n8n_behind_restore_barrier() {
  local marker="$TMP_DIR/full-backup.restore" missing_pending="$TMP_DIR/full-backup.no-pending"
  local side="$TMP_DIR/full-backup-guard.side" out="$TMP_DIR/full-backup-guard.out"
  cat >"$marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF
  if (
    DB_RESTORE_AUTHORIZATION="$marker"
    MIGRATION_PENDING="$missing_pending"
    load_env() { :; }
    preflight_common() { :; }
    assert_production_env() { :; }
    full_backup_einrichtung_pruefen() { :; }
    start_infra() { :; }
    wait_postgres_healthy() { :; }
    wait_seaweedfs_healthy() { :; }
    sync_postgres_roles_from_env() { :; }
    render_s3_config() { printf 'render\n' >>"$side"; }
    ensure_compose_image_pinning() { printf 'pinning\n' >>"$side"; }
    reconcile_n8n_encryption_key_from_volume() { printf 'reconcile\n' >>"$side"; }
    docker() { printf 'docker %s\n' "$*" >>"$side"; }
    cmd_backup_full
  ) >"$out" 2>&1; then
    test_fail "backup-full started n8n behind a restore barrier"
  fi
  assert_not_exists_or_empty "$side"
  assert_contains "$out" "Writer-Start blockiert"
  pass "backup-full cannot start n8n behind a restore barrier"
}

# Erst nach Dumps und Snapshots fiel auf, dass der Empfaenger oder ein Manifest-Schluessel fehlt;
# bis dahin stand die Kanzlei (docs/reviews/2026-12-31-erstinstallation-traefik.md).
test_full_backup_ohne_schluessel_haelt_nichts_an() {
  local dir="$TMP_DIR/voll-einrichtung" out="$TMP_DIR/voll-einrichtung.out" fall soll empfaenger privat oeffentlich
  mkdir -p "$dir/bin" "$dir/ordner"
  for fall in "$dir" "$dir/fremd"; do node "$REPO_ROOT/scripts/backup/manifest.mjs" generate-key --out-dir "$fall" >/dev/null; done
  mv "$dir/backup-manifest-private.pem" "$dir/privat.pem"; mv "$dir/backup-manifest-public.pem" "$dir/oeffentlich.pem"
  printf '#!/bin/sh\n[ "$2" = age1gueltig ]\n' >"$dir/bin/age"; chmod +x "$dir/bin/age"
  while IFS='|' read -r fall empfaenger privat oeffentlich soll; do
    : >"$dir/schritte"
    if (
      load_env() { :; }; preflight_common() { :; }; assert_production_env() { :; }; dienstlauf_sperren() { :; }
      tcms_managed() { return 1; }; fibu_managed() { return 1; }
      start_infra() { printf 'start_infra\n' >>"$dir/schritte"; exit 0; }
      PATH="$dir/bin:$PATH"; BACKUP_AGE_RECIPIENT="$empfaenger"
      BACKUP_MANIFEST_PRIVATE_KEY_FILE="${privat:+$dir/$privat}"
      BACKUP_MANIFEST_PUBLIC_KEY_FILE="${oeffentlich:+$dir/$oeffentlich}"
      cmd_backup_full
    ) >"$out" 2>&1; then
      [[ -z "$soll" && "$(<"$dir/schritte")" == start_infra ]] || test_fail "$fall: full backup went on: $(<"$dir/schritte")"
    else
      [[ -n "$soll" ]] || { cat "$out" >&2; test_fail "$fall: a complete setup is refused"; }
      assert_not_exists_or_empty "$dir/schritte"
      assert_contains "$out" "$soll"
      assert_contains "$out" "es wurde nichts angehalten"
    fi
  done <<'EOF'
vollstaendig|age1gueltig|privat.pem|oeffentlich.pem|
ohne Empfaenger||privat.pem|oeffentlich.pem|fehlt: BACKUP_AGE_RECIPIENT
Tippfehler|age1falsch|privat.pem|oeffentlich.pem|ein gueltiger Empfaenger in BACKUP_AGE_RECIPIENT
ohne privaten Schluessel|age1gueltig||oeffentlich.pem|BACKUP_MANIFEST_PRIVATE_KEY_FILE (lesbare Datei)
Schluesseldatei fehlt|age1gueltig|privat.pem|weg.pem|BACKUP_MANIFEST_PUBLIC_KEY_FILE (lesbare Datei)
Ordner statt Datei|age1gueltig|ordner|oeffentlich.pem|BACKUP_MANIFEST_PRIVATE_KEY_FILE (lesbare Datei)
fremder oeffentlicher Schluessel|age1gueltig|privat.pem|fremd/backup-manifest-public.pem|ein zusammengehoerendes Ed25519-Paar
vertauscht|age1gueltig|oeffentlich.pem|privat.pem|ein zusammengehoerendes Ed25519-Paar
EOF
  pass "backup-full names a missing key setup before any service stops"
}

# Compose hielt die Anwendungen beim Aufruf mit einem Teil der Dateien fuer verwaist und riet,
# sie mit --remove-orphans zu entfernen.
test_teilaufrufe_melden_die_uebrigen_dienste_nicht_als_verwaist() {
  local calls="$TMP_DIR/verwaist.calls"
  (
    render_s3_config() { :; }; ensure_compose_image_pinning() { :; }; deployment_method() { printf 'traefik'; }
    tcms_deployment_mode() { printf 'disabled'; }; fibu_deployment_mode() { printf 'disabled'; }
    render_traefik_dynamic_config() { :; }
    docker() { printf '%s\n' "${COMPOSE_IGNORE_ORPHANS:-warnt}" >>"$calls"; }
    compose --infra ps
    ( _TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE="$TMP_DIR/x.yml"; compose ps )
    compose ps
  )
  [[ "$(paste -sd' ' "$calls")" == "true true warnt" ]] || test_fail "orphan warnings: $(paste -sd' ' "$calls")"
  pass "calls with a part of the compose files do not suggest removing the other services"
}

test_deploy_nennt_adressen_und_den_weg_zum_n8n_eigentuemer() {
  local out="$TMP_DIR/deploy-abschluss.out" betrieb adresse
  while read -r betrieb adresse; do
    (
      export N8N_BIND="$adresse"
      deployment_method() { printf '%s' "$betrieb"; }; image_tag() { printf '1.0.0'; }
      app_port() { printf '3000'; }; portal_port() { printf '3001'; }
      NEXTAUTH_URL=https://kanzlei.example.de/ PORTAL_PUBLIC_URL=https://portal.example.de N8N_HOST=n8n.example.de
      deploy_abschluss_zeigen
    ) >"$out"
    assert_contains "$out" "https://kanzlei.example.de/staff/login"
    assert_contains "$out" "https://portal.example.de/portal/login"
    assert_contains "$out" "ssh -L 5678:${adresse:-127.0.0.1}:5678 <server>, dann http://localhost:5678/setup"
    if [[ "$betrieb" == traefik ]]; then
      ! grep -q "Reverse-Proxy" "$out" || test_fail "managed Traefik names an own proxy"
    else
      assert_contains "$out" "Mandanten -> 127.0.0.1:3001"
    fi
  done <<<$'traefik\nstandard\nstandard 192.0.2.10'
  pass "deploy ends with the real addresses and the way to the n8n owner"
}

test_restore_rollback_requires_explicit_matching_version() {
  local marker="$TMP_DIR/rollback-explicit.restore" missing_pending="$TMP_DIR/rollback-explicit.no-pending"
  local env_file="$TMP_DIR/rollback-explicit.env" state_file="$TMP_DIR/rollback-explicit.state"
  local selected="$TMP_DIR/rollback-explicit.selected" out="$TMP_DIR/rollback-explicit.out"
  cat >"$marker" <<'EOF'
target_version=1.0.0
status=ready
created_at=2026-07-14T00:00:00Z
EOF
  write_release_env "$env_file" 2.0.0 \
    "@sha256:$(printf '3%.0s' {1..64})" "@sha256:$(printf '4%.0s' {1..64})" \
    "$(printf 'b%.0s' {1..40})"
  write_release_state "$state_file"

  if DB_RESTORE_AUTHORIZATION="$marker" MIGRATION_PENDING="$missing_pending" \
    run_mock_registry_rollback "$env_file" "$state_file" "$selected" >"$out" 2>&1; then
    test_fail "restore rollback inferred its target without an explicit version"
  fi
  assert_not_exists_or_empty "$selected"
  assert_contains "$out" "Zielversion Pflicht"

  if DB_RESTORE_AUTHORIZATION="$marker" MIGRATION_PENDING="$missing_pending" \
    run_mock_registry_rollback "$env_file" "$state_file" "$selected" 1.5.0 >"$out" 2>&1; then
    test_fail "restore rollback accepted a mismatching explicit version"
  fi
  assert_not_exists_or_empty "$selected"
  assert_contains "$out" "autorisiert ist ausschliesslich '1.0.0'"

  DB_RESTORE_AUTHORIZATION="$marker" MIGRATION_PENDING="$missing_pending" \
    run_mock_registry_rollback "$env_file" "$state_file" "$selected" 1.0.0 >/dev/null 2>&1 || \
    test_fail "matching explicit restore rollback failed"
  assert_file_equals "$selected" 1.0.0
  [[ ! -e "$marker" ]] || test_fail "successful restored rollback did not consume its authorization"
  pass "restored database requires an explicit exactly matching rollback version"
}

test_inherited_internal_authorization_is_sanitized() {
  local out="$TMP_DIR/internal-env-sanitized.out"
  _TAXTRONIK_INTERNAL_WRITER_START_REASON=deploy \
  _TAXTRONIK_INTERNAL_WRITER_START_TARGET=3.0.0 \
  _TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED=1 \
    bash -c 'source "$1"; printf "%s|%s|%s\n" "${_TAXTRONIK_INTERNAL_WRITER_START_REASON:-unset}" "${_TAXTRONIK_INTERNAL_WRITER_START_TARGET:-unset}" "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-unset}"' \
      _ "$REPO_ROOT/scripts/ops-lib.sh" >"$out"
  assert_file_equals "$out" "unset|unset|unset"
  pass "inherited internal authorization flags are sanitized"
}

test_identical_redeploy_preserves_previous_state() {
  local state_file="$TMP_DIR/redeploy.state"
  write_release_state "$state_file"
  (
    STATE="$state_file"
    TAXTRONIK_VERSION=2.0.0
    TAXTRONIK_WEB_DIGEST_SUFFIX="@sha256:$(printf '3%.0s' {1..64})"
    TAXTRONIK_WORKER_DIGEST_SUFFIX="@sha256:$(printf '4%.0s' {1..64})"
    TAXTRONIK_RELEASE_COMMIT="$(printf 'b%.0s' {1..40})"
    save_state
  )

  assert_key_equals "$state_file" previous 1.0.0
  assert_key_equals "$state_file" previous_web_digest_suffix \
    "@sha256:$(printf '1%.0s' {1..64})"
  assert_key_equals "$state_file" previous_worker_digest_suffix \
    "@sha256:$(printf '2%.0s' {1..64})"
  assert_key_equals "$state_file" previous_commit "$(printf 'a%.0s' {1..40})"
  pass "identical redeploy preserves the real previous release contract"
}

test_min_previous_without_state_fails_for_existing_installation() {
  local manifest="$TMP_DIR/min-previous-manifest.json" signature
  local out="$TMP_DIR/min-previous.out" missing_state="$TMP_DIR/no-release.state"
  signature="${manifest}.sig"
  printf '{}\n' >"$manifest"
  printf 'ed25519:test\n' >"$signature"

  if (
    STATE="$missing_state"
    ROOT="$REPO_ROOT"
    TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik
    TAXTRONIK_VERSION=2.0.0
    UPDATE_PUBLIC_KEY=test-public-key
    UPDATE_MANIFEST_FILE="$manifest"
    UPDATE_MANIFEST_SIGNATURE_FILE="$signature"
    images_from_registry() { return 0; }
    _n8n_container_id() { printf 'existing-container-id\n'; }
    _app_container_id() { printf 'existing-container-id\n'; }
    node() {
      cat <<EOF
UPDATE_VERSION=2.0.0
UPDATE_COMMIT_SHA=$(printf 'd%.0s' {1..40})
UPDATE_MIGRATIONS_REQUIRED=true
UPDATE_MIN_PREVIOUS_VERSION=1.5.0
UPDATE_WEB_IMAGE=registry.example/taxtronik/web:2.0.0
UPDATE_WEB_DIGEST=sha256:$(printf '5%.0s' {1..64})
UPDATE_WORKER_IMAGE=registry.example/taxtronik/worker:2.0.0
UPDATE_WORKER_DIGEST=sha256:$(printf '6%.0s' {1..64})
EOF
    }
    resolve_release_contract
  ) >"$out" 2>&1; then
    test_fail "minPreviousVersion was accepted for an existing installation without state"
  fi
  assert_contains "$out" "minPreviousVersion"
  assert_contains "$out" "fehlt bei bestehender Installation"
  pass "existing installation without state cannot bypass minPreviousVersion"
}

test_secret_files_are_mode_0600() {
  local env_file="$TMP_DIR/private.env"
  local generated="$TMP_DIR/s3.generated.json" umask_file="$TMP_DIR/umask-created"
  printf 'S3_ACCESS_KEY=test-access\nS3_SECRET_KEY=test-secret\n' >"$env_file"
  printf 'stale-secret\n' >"$generated"
  chmod 0644 "$env_file" "$generated"

  (
    ENVFILE="$env_file"
    S3_GENERATED="$generated"
    set_env AUTH_SECRET test-auth-secret
    render_s3_config
    : >"$umask_file"
  )

  [[ "$(file_mode "$env_file")" == "600" ]] || test_fail ".env mode is not 0600"
  [[ ! -e "$generated" ]] || test_fail "obsolete host-side S3 secret config was not removed"
  [[ "$(file_mode "$umask_file")" == "600" ]] || test_fail "operator umask does not create mode 0600"
  pass "operator secrets use mode 0600/umask 077 without host-side S3 copy"
}

# Externe Programme, die set_env frueher oder heute aufrufen kann, werden durch
# Spione ersetzt, die ihre Kommandozeile protokollieren und dann das echte
# Programm ausfuehren. Ein Wert in einer Kommandozeile ist fuer jeden lokalen
# Benutzer in der Prozessliste lesbar (TCMS Stufe 2).
install_argv_spies() {
  local dir="$1" log="$2" name real
  shift 2
  mkdir -p "$dir"
  for name in "$@"; do
    real="$(command -v "$name")" || continue
    printf '#!/usr/bin/env bash\nprintf "%%s %%s\\n" %q "$*" >>%q\nexec %q "$@"\n' \
      "$name" "$log" "$real" >"$dir/$name"
    chmod +x "$dir/$name"
  done
}

test_set_env_keeps_values_out_of_process_arguments() {
  local env_file="$TMP_DIR/argv-safe.env" spies="$TMP_DIR/argv-spies" log="$TMP_DIR/argv-spies.log"
  local secret="wegwerf-Geheimnis|mit&Sonderzeichen/und\\Backslash-0123456789"
  printf 'A=1\nTOKEN=alt\nB=2\n' >"$env_file"
  : >"$log"
  install_argv_spies "$spies" "$log" sed grep awk cat mv chmod mktemp tr head cut rm dd cmp stat flock node
  (
    PATH="$spies:$PATH"
    ENVFILE="$env_file"
    set_env TOKEN "$secret"
    set_env NEU "$secret"
  )
  assert_not_contains "$log" "wegwerf-Geheimnis"
  [[ "$(grep -c '' "$log")" -gt 0 ]] || test_fail "argv spies were not used; test would prove nothing"
  [[ "$(grep -E '^TOKEN=' "$env_file" | cut -d= -f2-)" == "$secret" ]] || test_fail "replaced value is not literal"
  [[ "$(grep -E '^NEU=' "$env_file" | cut -d= -f2-)" == "$secret" ]] || test_fail "appended value is not literal"
  assert_file_equals "$env_file" "$(printf 'A=1\nTOKEN=%s\nB=2\nNEU=%s' "$secret" "$secret")"
  [[ "$(file_mode "$env_file")" == "600" ]] || test_fail ".env mode is not 0600 after set_env"
  if ( ENVFILE="$env_file"; set_env BAD "$(printf 'a\nb')" ) >/dev/null 2>&1; then
    test_fail "set_env accepted a value with a line break"
  fi
  pass "set_env writes values literally without passing them to any external program"
}

# Echte Schreibfehler des Kernels ohne root: Keine Datei wird groesser als $1 KiB,
# der Rest scheitert (EFBIG), wie auf voller Platte auch erst nach einem Teil.
mit_dateigrenze() {
  local grenze="$1"
  shift
  ( trap '' XFSZ; ulimit -f "$grenze"; "$@" )
}

# node_stoeren <fs-Funktion> <Fehler|Signal> [<Pfad>]: Wert fuer NODE_OPTIONS. Die
# Funktion von node:fs scheitert mit dem Fehler oder erlebt davor das Signal;
# mit <Pfad> nur fuer diese Datei.
node_stoeren() {
  local modul="$TMP_DIR/stoeren-$1-$2.mjs"
  cat >"$modul" <<EOF
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const echt = fs.$1;
fs.$1 = (...args) => {
  if (!'${3:-}' || args[0] === '${3:-}') {
    fs.writeFileSync('$modul.getroffen', '');
    if ('$2'.startsWith('SIG')) process.kill(process.pid, '$2');
    else throw Object.assign(new Error('$2: gestoert'), { code: '$2' });
  }
  return echt(...args);
};
syncBuiltinESMExports();
EOF
  printf -- '--import=file://%s' "$modul"
}

# FIBU-DIENST-001, Nachpruefung FP-L1-N02: Auf voller Platte ersetzte set_env die
# .env durch eine leere oder abgeschnittene Datei und meldete Erfolg, weil eine
# Gruppe { ...; } >datei nur ihren letzten Befehl meldet. Alle Geheimnisse waren weg.
test_set_env_never_loses_values_to_a_write_error() {
  local env_file="$TMP_DIR/schreibfehler.env" out="$TMP_DIR/schreibfehler.out" grenze key i rc
  local wert=laengerer-wert-als-jeder-vorhandene
  {
    printf 'ERSTE=1\n'
    for i in {1..100}; do printf 'MUSTER_%s=wegwerf-%s-0123456789\n' "$i" "$i"; done
    printf 'FUELLER=\nLETZTE=ja\n'
  } >"$env_file"
  # 4094 Byte: Mit einem laengeren Wert scheitern bei 4 KiB erst die letzten Zeichen.
  i=$((4094 - $(wc -c <"$env_file")))
  (( i > 0 )) || test_fail "fixture is larger than 4 KiB"
  sed -i "s/^FUELLER=$/FUELLER=$(printf 'x%.0s' $(seq "$i"))/" "$env_file"
  chmod 0600 "$env_file"
  cp "$env_file" "$env_file.before"
  for grenze in 0 1 4; do
    for key in ERSTE MUSTER_50 LETZTE GANZ_NEU; do
      rc=0
      ( ENVFILE="$env_file"; mit_dateigrenze "$grenze" set_env "$key" "$wert" ) 2>&1 | cat >"$out" || rc=$?
      cmp -s "$env_file" "$env_file.before" || \
        test_fail "set_env $key damaged .env at a limit of $grenze KiB ($(wc -c <"$env_file") bytes left)"
      (( rc != 0 )) || test_fail "set_env $key reported success at a limit of $grenze KiB"
      assert_contains "$out" "$env_file konnte nicht geschrieben werden; $key bleibt unveraendert."
      ! compgen -G "$env_file.tmp.*" >/dev/null || test_fail "set_env left a partial copy of .env"
    done
  done
  # Kontingent und Netzlaufwerk melden den Fehler oft erst beim Wegschreiben.
  if ( ENVFILE="$env_file"; NODE_OPTIONS="$(node_stoeren fsyncSync EDQUOT)" set_env ERSTE "$wert" ) >"$out" 2>&1; then
    test_fail "set_env ignored a failed fsync"
  fi
  assert_contains "$out" "EDQUOT"
  cmp -s "$env_file" "$env_file.before" || test_fail "a failed fsync changed .env"
  # Ein unveraenderter Wert braucht keinen Platz; danach geht es normal weiter.
  ( ENVFILE="$env_file"; mit_dateigrenze 0 set_env LETZTE ja ) || test_fail "an unchanged value needs disk space"
  cmp -s "$env_file" "$env_file.before" || test_fail "an unchanged value changed .env"
  # Lesbare .env eines anderen Eigentuemers: chmod darauf scheitert, Ersetzen geht.
  chmod 0644 "$env_file"
  ( ENVFILE="$env_file"; NODE_OPTIONS="$(node_stoeren chmodSync EPERM "$env_file")" set_env LETZTE ja ) >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "an unchanged value fails when .env belongs to another user"; }
  cmp -s "$env_file" "$env_file.before" || test_fail "replacing the .env of another user changed it"
  [[ "$(file_mode "$env_file")" == 600 ]] || test_fail "the .env of another user stays readable"
  ( ENVFILE="$env_file"; set_env LETZTE "$wert" )
  assert_key_equals "$env_file" LETZTE "$wert"
  [[ "$(grep -c '' "$env_file")" == "$(grep -c '' "$env_file.before")" ]] || test_fail "set_env lost lines"
  pass "a write error leaves .env unchanged and fails"
}

# Eine als ANSI (Latin-1) gespeicherte .env: Endet eine Zeile auf einen Umlaut,
# verschluckte read in einer UTF-8-Locale den Umbruch. set_env verwarf so die
# letzte Zeile und haengte den Schluessel nach einer solchen Zeile doppelt an.
# Steht der einzige Umlaut in `\<Umlaut>\` (Windows-Pfad), schrieb bash 5.2
# Speicherreste statt aller folgenden Zeilen (FIBU-DIENST-001, FP-L1-N02).
test_set_env_keeps_every_line_of_a_latin1_env() {
  local env_file="$TMP_DIR/latin1.env" out="$TMP_DIR/latin1.out" loc rest
  for loc in C C.UTF-8 zz_ZZ.UTF-8; do
    for rest in 'ABSENDER=B\374\nNACH=%s\nLETZTE=Stra\337e S\374\n' 'PFAD=C:\\\334\\Ablage\nNACH=%s\nLETZTE=ja\n'; do
      # shellcheck disable=SC2059 # Formatstring mit Oktalwerten
      printf "ERSTE=1\n$rest" alt >"$env_file"
      # Fehlt die Locale auf dem Host (LC_ALL per SSH uebernommen), warnte bash je
      # Zeile der .env; Rueckfragen und Fehler gingen darin unter.
      ( export LC_ALL="$loc"; ENVFILE="$env_file"; { set_env NACH neu; set_env ERSTE 2; } >"$out" 2>&1 ) 2>/dev/null
      # shellcheck disable=SC2059 # wie oben
      cmp -s "$env_file" <(printf "ERSTE=2\n$rest" neu) || \
        { od -c "$env_file" >&2; test_fail "$loc: set_env loses or repeats lines of a Latin-1 .env"; }
      [[ ! -s "$out" ]] || { head -n 5 "$out" >&2; test_fail "$loc: set_env prints $(grep -c '' "$out") lines"; }
    done
  done
  pass "set_env keeps every line of a Latin-1 .env"
}

# Dasselbe beim Lesen: load_env haengte in einer UTF-8-Locale die folgende Zeile
# an den Wert mit dem Umlaut, deren Schluessel fehlte dann in der Umgebung. get_env
# lieferte fuer den Wert selbst nichts, weil grep ihn fuer binaer hielt;
# ensure_secret ersetzte ihn dann (FIBU-DIENST-001, FP-L1-N02).
test_latin1_env_is_read_completely() {
  local env_file="$TMP_DIR/latin1-lesen.env" out="$TMP_DIR/latin1-lesen.out" soll="$TMP_DIR/latin1-lesen.soll" loc
  printf '# Kanzlei S\374\nL_EINS=Stra\337\nL_ZWEI=2\nL_DREI=B\374\r\nL_VIER=4\r\nL_FUENF="\374"\nL_SECHS=  \374 x \374  \n' >"$env_file"
  printf 'L_SIEBEN=C:\\\334\\Ablage\r\nL_ACHT=8\nL_NEUN=letzte \337' >>"$env_file"
  printf '%s\n' $'Stra\337' 2 $'B\374' 4 $'\374' $'\374 x \374' $'C:\\\334\\Ablage' 8 $'letzte \337' >"$soll"
  for loc in C C.UTF-8 zz_ZZ.UTF-8; do
    ( export LC_ALL="$loc"; ENVFILE="$env_file"
      { load_env; printf '%s\n' "$L_EINS" "${L_ZWEI-fehlt}" "${L_DREI-fehlt}" "${L_VIER-fehlt}" "${L_FUENF-fehlt}" "${L_SECHS-fehlt}" "${L_SIEBEN-fehlt}" "${L_ACHT-fehlt}" "${L_NEUN-fehlt}"; } >"$out" 2>&1 ) 2>/dev/null || true
    cmp -s "$out" "$soll" || { od -c "$out" >&2; test_fail "$loc: load_env loses or changes values of a Latin-1 .env"; }
    ( export LC_ALL="$loc"; ENVFILE="$env_file"; { get_env L_EINS; get_env L_ZWEI; get_env L_SIEBEN; } >"$out" 2>&1 ) 2>/dev/null || true
    cmp -s "$out" <(printf 'Stra\337\n2\nC:\\\334\\Ablage\n') || { od -c "$out" >&2; test_fail "$loc: get_env loses or changes a Latin-1 value"; }
    cp "$env_file" "$env_file.vorher"
    ( export LC_ALL="$loc"; ENVFILE="$env_file"; ensure_secret L_EINS 32 ) >/dev/null 2>&1
    cmp -s "$env_file" "$env_file.vorher" || test_fail "$loc: ensure_secret replaces an existing Latin-1 secret"
  done
  # Ein Lesefehler darf nicht wie eine leere .env weiterlaufen.
  if ( ENVFILE="$env_file"; NODE_OPTIONS="$(node_stoeren readFileSync EIO "$env_file")" load_env ) >"$out" 2>&1; then test_fail "load_env ignores a read error"; fi
  assert_contains "$out" "$env_file konnte nicht gelesen werden."
  pass "load_env, get_env and ensure_secret read every value of a Latin-1 .env"
}

# Eine halb kopierte Vorlage gaelte beim naechsten Aufruf als vorhandene .env:
# Der Initialplan verweigerte sie dann, deploy arbeitete ohne die fehlenden Werte.
# Dieselbe Folge haette ein spaeterer Schreibfehler: Die Antworten des Assistenten
# entstanden Wert fuer Wert in der schon eingesetzten .env, und SECRET_BOX_KEY
# erst ganz am Ende. Beides holte kein weiterer Aufruf nach.
test_new_env_is_complete_or_absent() {
  local root="$TMP_DIR/neue-env" out="$TMP_DIR/neue-env.out" weg rc
  mkdir -p "$root"
  # Beispielantworten aus dem Assistenten; $1: SMTP-Passwort.
  plan_uebernehmen() {
    ROOT="$root" ENVFILE="$root/.env" INSTALL_PENDING="$root/install.pending"
    _SETUP_METHOD=traefik _SETUP_DEPLOY_CHANNEL=release _SETUP_IMAGE_PREFIX=registry.example/taxtronik
    _SETUP_RELEASE_VERSION=1.2.3 _SETUP_STAFF_HOST=staff.example.de _SETUP_PORTAL_HOST=portal.example.de
    _SETUP_N8N_HOST=n8n.example.de _SETUP_ACME_EMAIL=admin@example.de _SETUP_SMTP_HOST=smtp.example.de
    _SETUP_SMTP_PORT=587 _SETUP_SMTP_FROM=noreply@example.de _SETUP_SMTP_USER=smtp _SETUP_SMTP_PASSWORD="$1"
    _SETUP_SIGNAL_MODE=disabled _SETUP_SIGNAL_CHANNEL="" _SETUP_SIGNAL_IMAGE="" _SETUP_SIGNAL_GIT_URL=""
    _SETUP_SIGNAL_GIT_REF="" _SETUP_SIGNAL_GIT_DIR="" _SETUP_SIGNAL_URL="" _SETUP_SIGNAL_TOKEN=""
    _SETUP_SIGNAL_OPERATOR_TOKEN="" _SETUP_TENANT_NAME=Testkanzlei _SETUP_ADMIN_EMAIL=admin@example.de
    apply_initial_setup_plan
  }
  for weg in prepare_env_interactive apply_initial_setup_plan; do
    cp "$REPO_ROOT/.env.example" "$root/.env.example"
    rm -f "$root/.env"
    rc=0
    ( ROOT="$root"; ENVFILE="$root/.env"; trap '' XFSZ; ulimit -f 4; set -e; "$weg" ) 2>&1 </dev/null | cat >"$out" || rc=$?
    [[ ! -e "$root/.env" ]] || test_fail "$weg leaves an incomplete .env behind ($(wc -c <"$root/.env") bytes)"
    (( rc != 0 )) || test_fail "$weg goes on without .env"
    assert_contains "$out" "$root/.env wurde nicht angelegt"
    ! compgen -G "$root/.env.tmp.*" >/dev/null || test_fail "$weg leaves a partial copy behind"
  done
  # Die Vorlage passt noch, die Antworten mit dem langen Passwort nicht mehr.
  printf '# Vorlage\nSECRET_BOX_KEY=\nSMTP_PASSWORD=\n' >"$root/.env.example"
  rc=0
  mit_dateigrenze 4 plan_uebernehmen "$(printf 'p%.0s' {1..5000})" 2>&1 | cat >"$out" || rc=$?
  (( rc != 0 )) || test_fail "the setup reports success although an answer was not written"
  assert_contains "$out" "konnte nicht geschrieben werden; der bisherige Inhalt bleibt unveraendert"
  assert_contains "$out" "$root/.env wurde nicht angelegt"
  [[ ! -e "$root/.env" ]] || test_fail "a failed setup leaves a .env that counts as configured"
  [[ ! -e "$root/install.pending" ]] || test_fail "a failed setup leaves its resume marker"
  ! compgen -G "$root/.env.tmp.*" >/dev/null || test_fail "a failed setup leaves a partial copy behind"
  # Gegenprobe: Mit Platz enthaelt die .env Vorlage, Antworten und Datenschluessel.
  ( plan_uebernehmen geheim ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "the setup cannot be repeated"; }
  assert_contains "$root/.env" "# Vorlage"
  assert_key_equals "$root/.env" SMTP_PASSWORD geheim
  assert_key_equals "$root/.env" ADMIN_EMAIL admin@example.de
  [[ "$(ENVFILE="$root/.env"; get_env SECRET_BOX_KEY)" =~ ^[A-Za-z0-9_-]{43}$ ]] || \
    test_fail "the new .env has no SECRET_BOX_KEY"
  [[ -f "$root/install.pending" ]] || test_fail "the setup leaves no resume marker"
  [[ "$(file_mode "$root/.env")" == 600 ]] || test_fail "the new .env is not 0600"
  # In einer vorhandenen .env entsteht er nie: Daten waeren danach unlesbar.
  printf 'TAXTRONIK_DEPLOY_CHANNEL=release\nSECRET_BOX_KEY=\n' >"$root/.env"
  (
    ROOT="$root" ENVFILE="$root/.env"
    unset TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX SECRET_BOX_KEY
    doctor() { :; }
    bake_db_urls_into_env() { exit 0; }
    prepare_env_interactive
  ) </dev/null >"$out" 2>&1 || { cat "$out" >&2; test_fail "an existing .env is rejected"; }
  assert_key_equals "$root/.env" SECRET_BOX_KEY ""
  pass "a new .env is complete or absent"
}

# Der Receipt nennt die VersionIds im Offsite-Bucket. Eine gescheiterte
# Wiederholung des Uploads leerte ihn, bevor docker ueberhaupt startete.
test_failed_offsite_upload_keeps_the_receipt() {
  local dest="$TMP_DIR/offsite/lauf-1" out="$TMP_DIR/offsite.out" receipt fall rc
  receipt="$dest.offsite-receipt.txt"
  mkdir -p "$dest"
  hochladen() {
    BACKUP_OFFSITE_ENDPOINT=https://offsite.example.test BACKUP_OFFSITE_BUCKET=sicherung
    BACKUP_OFFSITE_ACCESS_KEY=zugang BACKUP_OFFSITE_SECRET_KEY=geheim S3_ENDPOINT=http://seaweedfs:8333
    docker() {
      printf 'full-backup.tar.age\t10\t2027-03-23\t%s-1\tetag\n' "$1"
      [[ "$fall" != abgewiesen ]] || { printf 'AccessDenied\n' >&2; return 1; }
      printf 'manifest.json\t20\t2027-03-23\t%s-2\tetag\n' "$1"
      [[ "$fall" == unvollstaendig ]] || printf 'manifest.json.sig\t30\t2027-03-23\t%s-3\tetag\n' "$1"
    }
    upload_full_backup_offsite "$dest"
  }
  fall=erfolg
  ( hochladen ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "the upload failed"; }
  [[ "$(wc -l <"$receipt")" -eq 3 && "$(file_mode "$receipt")" == 600 ]] || test_fail "the receipt is incomplete or readable by others"
  printf 'frueherer Upload\n' >>"$receipt"
  cp "$receipt" "$receipt.before"
  for fall in abgewiesen unvollstaendig volle-platte; do
    rc=0
    if [[ "$fall" == volle-platte ]]; then
      mit_dateigrenze 0 hochladen 2>&1 | cat >"$out" || rc=$?
    else
      ( hochladen ) >"$out" 2>&1 || rc=$?
    fi
    (( rc != 0 )) || test_fail "$fall: the upload was reported as success"
    cmp -s "$receipt" "$receipt.before" || test_fail "$fall: the earlier receipt was lost"
    assert_contains "$out" "FEHLER: "
    ! compgen -G "$receipt.tmp.*" >/dev/null || test_fail "$fall: a partial receipt is left behind"
  done
  pass "a failed offsite upload keeps the receipt of an earlier one"
}

# Mit "/" am Ende (Tab-Vervollstaendigung) lag der Receipt im signierten
# Verzeichnis; jede weitere Pruefung des intakten Backups scheiterte.
test_offsite_upload_keeps_the_backup_verifiable() {
  local ablage="$TMP_DIR/offsite-pfad" keys="$TMP_DIR/offsite-pfad-keys" out="$TMP_DIR/offsite-pfad.out"
  local calls="$TMP_DIR/offsite-pfad.calls" pfad dest runde
  mkdir -p "$ablage"
  ablage="$(cd "$ablage" && pwd -P)"
  node_host "$REPO_ROOT/scripts/backup/manifest.mjs" generate-key --out-dir "$keys" >/dev/null
  offsite() (
    cd "$ablage"
    load_env() {
      BACKUP_MANIFEST_PUBLIC_KEY_FILE="$keys/backup-manifest-public.pem"
      BACKUP_OFFSITE_ENDPOINT=https://offsite.example.test BACKUP_OFFSITE_BUCKET=sicherung
      BACKUP_OFFSITE_ACCESS_KEY=zugang BACKUP_OFFSITE_SECRET_KEY=geheim S3_ENDPOINT=http://seaweedfs:8333
    }
    node() { node_host "$@"; }
    docker() {
      printf '%s\n' "$*" >>"$calls"
      printf 'full-backup.tar.age\t10\nmanifest.json\t20\nmanifest.json.sig\t30\n'
    }
    cmd_backup_offsite "$1"
  )
  for pfad in "$ablage/lauf-1/" lauf-2 lauf-3/; do
    dest="$ablage/$(basename "$pfad")"
    mkdir -p "$dest"
    printf 'dump-bytes' >"$dest/full-backup.tar.age"
    node_host "$REPO_ROOT/scripts/backup/manifest.mjs" create --root "$dest" \
      --private-key "$keys/backup-manifest-private.pem" --version 1.2.3 --commit "$MOCK_SOURCE_COMMIT" >/dev/null
    # Der zweite Lauf prueft das Backup erneut.
    for runde in 1 2; do
      : >"$calls"
      offsite "$pfad" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$pfad: upload $runde failed"; }
      assert_contains "$calls" "-v $dest:/backup:ro"
      [[ -s "$dest.offsite-receipt.txt" ]] || test_fail "$pfad: no receipt next to the backup"
    done
  done
  pass "an offsite upload keeps the signed backup verifiable for every spelling of its path"
}

# Dieselbe Ursache in den Zustands- und Markerdateien: Ein leerer Stand verliert
# den Rueckweg des Rollbacks, eine leere Traefik-Route das Portal.
# Ein Abbruch mitten im Schreiben liess eine Kopie der .env mit allen Geheimnissen
# liegen, die kein spaeterer Lauf entfernt.
test_interrupted_writes_leave_no_copy_of_secrets() {
  local dir="$TMP_DIR/schreibabbruch" signal weg rc
  mkdir -p "$dir"
  cat >"$dir/lauf.sh" <<'EOF'
set -euo pipefail
. "$1/scripts/ops-lib.sh"
dir="$2"; shift 2
ROOT="$dir" ENVFILE="$dir/.env"
antwort() { set_env SMTP_PASSWORD geheim; }
"$@"
: >"$dir/weiter"
EOF
  # Das Signal trifft den Prozess, der die .env schreibt, unmittelbar vor dem
  # Umbenennen: Der Entwurf mit allen Geheimnissen liegt da schon auf der Platte.
  for signal in HUP INT TERM; do
    for weg in "set_env SMTP_PASSWORD geheim" "env_neu_anlegen antwort"; do
      printf 'SMTP_PASSWORD=\nSECRET_BOX_KEY=\n' >"$dir/.env.example"
      rm -f "$dir/.env" "$dir/weiter" "$TMP_DIR"/stoeren-*
      [[ "$weg" != set_env* ]] || printf 'SMTP_PASSWORD=bisher\n' >"$dir/.env"
      rc=0
      # Unter nohup oder im Hintergrund erbte der Lauf ignorierte Signale.
      # shellcheck disable=SC2086 # Funktion und Argumente
      NODE_OPTIONS="$(node_stoeren renameSync "SIG$signal")" env --default-signal=HUP,INT,TERM \
        bash "$dir/lauf.sh" "$REPO_ROOT" "$dir" $weg >/dev/null 2>&1 || rc=$?
      compgen -G "$TMP_DIR/stoeren-*.getroffen" >/dev/null || test_fail "$weg: the $signal case never hit a write"
      (( rc != 0 )) || test_fail "$weg reports success after $signal"
      [[ ! -e "$dir/weiter" ]] || test_fail "$weg carries on after $signal"
      ! compgen -G "$dir/.env.tmp.*" >/dev/null || test_fail "$weg leaves a copy of the secrets after $signal"
      if [[ "$weg" == set_env* ]]; then
        # Ganz oder gar nicht: Das Schreiben laeuft zu Ende, danach wirkt das Signal.
        assert_file_equals "$dir/.env" "SMTP_PASSWORD=geheim"
      else
        [[ ! -e "$dir/.env" ]] || test_fail "$weg leaves a .env after $signal"
      fi
    done
  done
  # Strg-C trifft die ganze Gruppe. bash bricht den Aufrufer nur ab, wenn die
  # Subshell am Signal endet; mit exit liefe er hinter `||` mit altem Wert weiter.
  cat >"$dir/gruppe.sh" <<'EOF'
set -euo pipefail
. "$1/scripts/ops-lib.sh"
dir="$2"
datei_wegschreiben() { : >"$dir/getroffen"; kill -INT 0; sleep 1; }
datei_ersetzen "$dir/ziel" neu || :
: >"$dir/weiter"
EOF
  rm -f "$dir/getroffen" "$dir/weiter"; printf 'bisher' >"$dir/ziel"; rc=0
  setsid --wait env --default-signal=HUP,INT,TERM bash "$dir/gruppe.sh" "$REPO_ROOT" "$dir" >/dev/null 2>&1 || rc=$?
  [[ -e "$dir/getroffen" ]] || test_fail "Ctrl-C never hit a write"
  (( rc != 0 )) && [[ ! -e "$dir/weiter" ]] || test_fail "the caller carries on with the old value after Ctrl-C"
  [[ "$(cat "$dir/ziel")" == bisher ]] || test_fail "Ctrl-C while writing changes the target"
  pass "interrupted writes leave no copy of the secrets"
}

test_state_files_survive_write_errors() {
  local dir="$TMP_DIR/zustand-schreibfehler" out="$TMP_DIR/zustand-schreibfehler.out" datei rc modus
  local commit_a commit_b
  commit_a="$(printf 'a%.0s' {1..40})"; commit_b="$(printf 'b%.0s' {1..40})"
  mkdir -p "$dir"
  schreiben() {
    STATE="$dir/state" MIGRATION_PENDING="$dir/pending" DB_RESTORE_AUTHORIZATION="$dir/restored"
    UPDATE_HANDOFF="$dir/handoff" INSTALL_PENDING="$dir/install" TRAEFIK_DYNAMIC="$dir/traefik"
    TAXTRONIK_RELEASE_COMMIT="$commit_b" DEPLOYMENT_METHOD=traefik
    NEXTAUTH_URL=https://staff.example.de PORTAL_PUBLIC_URL=https://portal.example.de
    N8N_HOST=n8n.example.de TRAEFIK_ACME_EMAIL=admin@example.de
    image_tag() { printf '2.0.0'; }
    git() { :; }
    pending_database_migration_requirement() { printf 'true'; }
    operator_file_fingerprint() { printf 'absent'; }
    initial_install_pending_is_valid() { return 1; }
    case "$1" in
      state) save_state ;;
      pending) DB_RESTORE_AUTHORIZATION="$dir/keine"; begin_migration_transition ;;
      restored) write_database_restore_authorization 1.0.0 pending ;;
      handoff) write_update_handoff "$commit_a" "$commit_b" "$commit_a" ;;
      install) mark_initial_install_pending ;;
      traefik) render_traefik_dynamic_config ;;
    esac
  }
  for datei in state pending restored handoff install traefik; do
    printf 'bisher=1\n' >"$dir/$datei"
    [[ "$datei" != pending ]] || \
      printf 'source_version=\nsource_commit=\ntarget_version=2.0.0\ntarget_commit=%s\nrequires_db_restore=false\n' \
        "$commit_b" >"$dir/$datei"
    cp "$dir/$datei" "$dir/$datei.before"
    rc=0
    mit_dateigrenze 0 schreiben "$datei" 2>&1 | cat >"$out" || rc=$?
    cmp -s "$dir/$datei" "$dir/$datei.before" || test_fail "a write error emptied the $datei file"
    (( rc != 0 )) || test_fail "a write error of the $datei file was reported as success"
    assert_contains "$out" "FEHLER: "
    ! compgen -G "$dir/$datei.tmp.*" >/dev/null || test_fail "a partial $datei file is left behind"
    # Gegenprobe: Ohne Schreibfehler schreibt derselbe Aufruf wirklich.
    ( schreiben "$datei" ) >"$out" 2>&1 || test_fail "the $datei file could not be written"
    ! cmp -s "$dir/$datei" "$dir/$datei.before" || test_fail "the $datei case writes nothing"
    # Nur die Routen sind lesbar für alle: Traefik liest sie als anderer Benutzer.
    modus=600; [[ "$datei" != traefik ]] || modus=644
    [[ "$(file_mode "$dir/$datei")" == "$modus" ]] || test_fail "the $datei file is not 0$modus"
    rm -f "$dir/$datei"
  done
  # ps, logs und stop erzeugen die Routen neu und gehen auch auf voller Platte.
  ( schreiben traefik )
  mit_dateigrenze 0 schreiben traefik || test_fail "unchanged Traefik routes need disk space"
  pass "a write error leaves state, marker and route files unchanged"
}

test_ensure_secret_reports_known_dev_defaults() {
  local env_file="$TMP_DIR/weak-defaults.env" out="$TMP_DIR/weak-defaults.out"
  printf 'N8N_HMAC_SECRET=dev-only-hmac-secret-min-32-chars-long-xxx\nAUTH_SECRET=\n' >"$env_file"
  (
    ENVFILE="$env_file"
    ensure_secret N8N_HMAC_SECRET 32
    ensure_secret AUTH_SECRET 32
  ) >"$out" 2>&1
  assert_contains "$out" "N8N_HMAC_SECRET ist ein bekannter Dev-/CI-Default"
  assert_contains "$out" "AUTH_SECRET generiert."
  assert_key_equals "$env_file" N8N_HMAC_SECRET dev-only-hmac-secret-min-32-chars-long-xxx
  [[ "$(grep -E '^AUTH_SECRET=' "$env_file" | cut -d= -f2-)" =~ ^[A-Za-z0-9_-]{43}$ ]] || \
    test_fail "empty AUTH_SECRET was not generated"
  pass "ensure_secret fills empty secrets and reports known dev defaults without rotating them"
}

run_test test_doctor_accepts_prod_smtp
run_test test_doctor_names_each_secret_once
run_test test_doctor_warns_about_n8n_without_owner
run_test test_doctor_checks_db_pool_sum_against_max_connections
run_test test_doctor_fix_provisions_db_role_secrets
run_test test_doctor_fix_provisions_n8n_runner_token
run_test test_doctor_requires_distinct_db_role_secrets
run_test test_doctor_rejects_superuser_in_container_db_urls
run_test test_doctor_reports_live_db_role_state
run_test test_doctor_nennt_verweise_ohne_ziel
run_test test_doctor_nennt_interne_dateien_in_general
run_test test_rollback_legt_interne_dateien_zurueck
run_test test_rollback_vor_die_trennung_besteht_die_abschlusspruefung
run_test test_rollback_vor_dem_neuaufbau_der_infrastruktur
run_test test_full_backup_achtet_ein_angehaltenes_portal
run_test test_full_backup_hinweis_nennt_traefik
run_test test_full_backup_wartet_das_anhalten_ab
run_test test_service_restart_leaves_a_stopped_portal_stopped
run_test test_sync_postgres_roles_provisions_restricted_roles
run_test test_stopping_the_portal_ends_its_sessions
run_test test_doctor_rejects_mailhog
run_test test_doctor_rejects_loopback_mailhog_port
run_test test_doctor_leaves_schema_only_rules_to_the_target_image
run_test test_doctor_accepts_complete_traefik_contract
run_test test_doctor_warns_about_aaaa_records_with_traefik
run_test test_doctor_rejects_unsafe_traefik_proxy_trust
run_test test_doctor_warns_without_proxy_trust
run_test test_doctor_requires_32_char_app_secrets_without_rotation
run_test test_doctor_provides_separate_s3_secrets
run_test test_doctor_provides_separate_redis_passwords
run_test test_doctor_requires_n8n_hmac_secret_only_when_needed
run_test test_doctor_requires_https_public_urls
run_test test_kanzlei_and_portal_need_different_hosts
run_test test_doctor_provides_separate_portal_auth_secret
run_test test_doctor_requires_separate_ports_for_the_web_services
run_test test_cookie_domains_match_their_own_host
run_test test_deploy_leaves_empty_cookie_domains_empty
run_test test_doctor_rejects_n8n_on_an_application_domain
run_test test_env_read_errors_never_look_like_missing_values
run_test test_source_version_is_never_written_empty
run_test test_initial_setup_confirmation_and_atomic_plan_application
run_test test_setup_asks_for_client_ip_trust
run_test test_client_ip_smoke_verdicts
run_test test_deploy_provisions_managed_n8n_in_acp
run_test test_one_click_blank_host_guard_rejects_existing_containers
run_test test_one_click_blank_host_guard_rejects_unreachable_docker
run_test test_one_click_blank_host_allows_missing_docker_for_deferred_install
run_test test_source_channel_derives_version_from_checkout_without_semver
run_test test_source_version_without_head_stops_immediately
run_test test_deployment_channel_is_explicit_with_legacy_prefix_fallback
run_test test_deploy_without_terminal_and_env_names_the_initial_setup
run_test test_cli_presents_deploy_as_primary_path
run_test test_bootstrap_installs_one_click_requirements_after_configuration
run_test test_existing_one_click_deploy_does_not_reapply_blank_host_gate
run_test test_interrupted_one_click_deploy_resumes_only_owned_containers
run_test test_interrupted_one_click_deploy_still_rejects_foreign_containers
run_test test_one_click_runtime_install_contract_is_pinned_and_official
run_test test_one_click_replaces_incomplete_docker_only_after_blank_host_gate
run_test test_first_install_gets_node_before_the_first_env_access
run_test test_one_click_installs_openssh_client
run_test test_traefik_dynamic_route_and_compose_contract_are_socketless
run_test test_traefik_lifecycle_is_part_of_activation
run_test test_start_apps_includes_the_n8n_runner_and_lesedienst_when_defined
run_test test_start_apps_reconnects_writers_of_an_older_release
run_test test_start_infra_keeps_running_writers_connected
run_test test_start_infra_raeumt_halb_erzeugte_container_weg
run_test test_redis_changes_only_together_with_the_writers
run_test test_doctor_reports_foreign_containers_in_the_data_network
run_test test_deploy_and_update_report_foreign_containers_in_the_data_network
run_test test_full_backup_decrypt_requires_both_database_archives
run_test test_full_backup_snapshots_managed_traefik_acme_volume
run_test test_doctor_accepts_internal_risk_layer_without_fetch_allowlist
run_test test_doctor_shows_target_image_schema_rows
run_test test_doctor_warns_for_missing_risk_layer_operator_token_without_failing
run_test test_doctor_accepts_self_contained_managed_signal
run_test test_doctor_rejects_managed_signal_latest_image
run_test test_doctor_accepts_managed_signal_source_checkout
run_test test_signal_source_identifiers_are_shell_safe_and_secret_free
run_test test_app_env_check_runs_in_the_target_worker_image
run_test test_deploy_checks_app_env_schema_before_backup_and_migration
run_test test_doctor_rejects_signal_values_when_disabled
run_test test_configure_risk_layer_generates_operator_token
run_test test_configure_external_risk_layer_stays_read_only_without_coordinated_token
run_test test_managed_signal_requires_distinct_generated_tokens
run_test test_external_signal_lifecycle_never_touches_docker
run_test test_legacy_native_signal_is_inferred_as_external
run_test test_managed_signal_lifecycle_uses_pinned_release
run_test test_signal_llm_validates_host_mount
run_test test_signal_healthcheck_recovers_artifacts_with_same_image
run_test test_managed_signal_source_build_skips_registry_pull
run_test test_managed_signal_source_build_accepts_fresh_no_checkout_clone
run_test test_managed_signal_source_update_skips_unchanged_image_unless_requested
run_test test_managed_signal_source_update_honors_interactive_rebuild_choice
run_test test_managed_signal_source_build_pins_commits_and_flags_moving_refs
run_test test_signal_source_ref_has_no_implicit_moving_default
run_test test_signal_checkout_inspection_errors_stop_the_build
run_test test_rollback_recovery_never_starts_last_good_from_a_foreign_checkout
run_test test_signal_embedding_compose_contract_is_self_contained_and_offline
run_test test_hardware_aaguid_allowlist_is_forwarded_to_app
run_test test_hardware_aaguid_allowlist_is_forwarded_to_worker
run_test test_trust_proxy_hops_is_forwarded_to_app
run_test test_windows_signal_dev_start_provisions_embedding_operator
run_test test_prune_build_cache_calls_docker_builder_prune
run_test test_prune_build_cache_can_be_disabled
run_test test_prune_build_cache_failure_is_non_blocking
run_test test_build_images_enforces_hard_memory_and_swap_limit
run_test test_build_images_refuses_insufficient_host_memory
run_test test_build_images_refuses_unsafe_legacy_buildx
run_test test_s3_preflight_reloads_seaweedfs_only_for_credentials_or_buckets
run_test test_werkzeug_runs_only_the_pinned_worker_image
run_test test_restore_keeps_the_target_password_out_of_arguments
run_test test_admin_credentials_leave_the_tool_container_through_an_empty_directory
run_test test_werkzeug_command_accepts_only_known_tools
run_test test_scheduled_backup_finds_host_tools_with_the_cron_environment
run_test test_compose_shortcuts_pass_env_values_like_deploy
run_test test_restore_source_detection_uses_s3_for_bucket_sources
run_test test_restore_source_detection_skips_s3_for_local_file
run_test test_restore_validation_requires_explicit_target
run_test test_restore_validation_rejects_unknown_and_conflicting_args
run_test test_restore_list_does_not_change_service_state
run_test test_production_restore_requires_exact_confirmation_before_side_effects
run_test test_production_restore_stops_writers_and_leaves_them_stopped
run_test test_failed_production_restore_also_leaves_writers_stopped
run_test test_production_restore_argument_errors_change_no_state
run_test test_restore_resolves_file_in_the_callers_directory
run_test test_production_restore_checks_the_source_before_stopping_writers
run_test test_production_restore_checks_the_compose_contract_first
run_test test_run_restore_reaches_the_restore_cli
run_test test_isolated_restore_does_not_stop_production_writers
run_test test_smoke_health_rejects_degraded
run_test test_smoke_health_requires_a_healthy_lesedienst
run_test test_smoke_health_requires_both_web_services
run_test test_rollback_before_the_split_removes_the_portal_container
run_test test_first_portal_start_is_checked_before_the_switch
run_test test_portal_port_check_sees_a_real_listener
run_test test_doctor_reports_both_web_services
run_test test_service_restart_of_the_writers_ignores_the_lesedienst
run_test test_doctor_checks_isolation_of_the_running_lesedienst
run_test test_smoke_health_gives_up_on_a_silent_service
run_test test_deploy_readiness_needs_the_tool_container
run_test test_deploy_readiness_rejects_gwg_schema_drift
run_test test_deploy_readiness_reports_gwg_sql_error_separately
run_test test_run_migrations_blocks_incomplete_gwg_schema_before_writer_start
run_test test_run_migrations_reports_gwg_sql_error_before_writer_start
run_test test_run_migrations_stops_writers_only_for_pending_migrations
run_test test_pre_migration_backup_requires_a_proven_first_deploy
run_test test_backup_manifest_detects_tampering
run_test test_run_backup_uses_resolved_host_path
run_test test_backup_dir_init_prepares_the_worker_drill_directory
run_test test_n8n_dump_publishes_only_a_complete_archive
run_test test_object_export_propagates_bucket_failure
run_test test_object_export_has_a_complete_manifest_or_none
run_test test_full_backup_staging_is_removable_without_root
run_test test_object_export_validates_bucket_paths_before_transfer
run_test test_tcms_backup_rejects_unavailable_volume_inventory
run_test test_tcms_backup_finds_a_volume_without_compose_labels
run_test test_backup_keeps_local_dumps_when_the_object_store_is_down
run_test test_restore_from_a_file_does_not_need_the_object_store
run_test test_run_backup_respects_explicit_staging_path
run_test test_update_backs_up_old_checkout_before_fetch
run_test test_update_schema_error_stops_before_migration
run_test test_update_backup_failure_leaves_checkout_untouched
run_test test_background_git_cleanup_never_keeps_the_run_lock
run_test test_doctor_fix_never_writes_env_next_to_another_run
run_test test_changed_update_reloads_operator_and_resumes_same_run
run_test test_invalid_update_handoff_restarts_with_backup
run_test test_source_update_accepts_signed_commit_and_signed_tag
run_test test_source_update_rejects_unsigned_commit_before_merge
run_test test_source_update_rejects_unknown_signer_despite_ambient_git_config
run_test test_source_update_ignores_signer_files_inside_checkout
run_test test_source_signer_file_must_be_operator_controlled
run_test test_production_source_update_is_refused_before_backup
run_test test_production_source_deploy_is_refused_before_side_effects
run_test test_obsolete_source_update_opt_out_has_no_effect
run_test test_source_update_outside_production_only_warns
run_test test_source_update_target_ref_is_validated
run_test test_release_channel_update_ignores_source_signature_gate
run_test test_doctor_reports_source_update_signature_state
run_test test_release_contract_is_not_persisted_before_health
run_test test_failed_update_recovers_state_current
run_test test_normal_rollback_uses_state_previous
run_test test_rollback_blocks_migration_boundary_and_legacy_state
run_test test_pending_migration_blocks_failed_update_recovery
run_test test_pending_non_migration_allows_only_source_recovery
run_test test_state_persists_migration_rollback_requirement
run_test test_restored_rollback_blocks_unmigrated_reverse_path
run_test test_database_restore_authorizes_only_declared_release
run_test test_migration_transition_preserves_strongest_requirement
run_test test_migration_transition_never_replaces_another_contract
run_test test_verified_non_migration_retarget_requires_exact_forward_state
run_test test_migration_transition_retargets_verified_non_migration_descendant
run_test test_migration_transition_retargets_only_verified_gwg_034_recovery
run_test test_migration_transition_retargets_manually_recovered_legacy_target_before_new_migration
run_test test_migration_transition_captures_legacy_update_source_commit
run_test test_manual_gwg_034_resolution_requires_schema_invariants
run_test test_gwg_identity_invariant_contract_covers_schema_and_guards
run_test test_gwg_044_invariant_requires_immutable_evidence_versions
run_test test_manual_gwg_identity_resolution_requires_schema_invariants
run_test test_gwg_invariants_are_versioned_single_source
run_test test_gwg_invariant_sql_error_is_not_reported_as_violation
run_test test_rollback_checks_gwg_invariants_with_the_source_release
run_test test_gwg_invariants_keep_migration_presence_conditions
run_test test_gwg_034_retarget_requires_exact_forward_state
run_test test_compose_writer_passthrough_is_blocked_by_recovery_markers
run_test test_internal_writer_activation_is_bound_to_exact_contract
run_test test_full_backup_cannot_start_n8n_behind_restore_barrier
run_test test_full_backup_ohne_schluessel_haelt_nichts_an
run_test test_teilaufrufe_melden_die_uebrigen_dienste_nicht_als_verwaist
run_test test_deploy_nennt_adressen_und_den_weg_zum_n8n_eigentuemer
run_test test_restore_rollback_requires_explicit_matching_version
run_test test_inherited_internal_authorization_is_sanitized
run_test test_identical_redeploy_preserves_previous_state
run_test test_min_previous_without_state_fails_for_existing_installation
run_test test_secret_files_are_mode_0600
run_test test_set_env_keeps_values_out_of_process_arguments
run_test test_set_env_never_loses_values_to_a_write_error
run_test test_set_env_keeps_every_line_of_a_latin1_env
run_test test_latin1_env_is_read_completely
run_test test_new_env_is_complete_or_absent
run_test test_failed_offsite_upload_keeps_the_receipt
run_test test_offsite_upload_keeps_the_backup_verifiable
run_test test_interrupted_writes_leave_no_copy_of_secrets
run_test test_state_files_survive_write_errors
run_test test_ensure_secret_reports_known_dev_defaults

if (( TESTS_FAILED > 0 )); then
  printf '\n%s ops-lib tests failed, %s passed, %s skipped:\n' \
    "$TESTS_FAILED" "$TESTS_RUN" "$TESTS_SKIPPED" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
if (( TESTS_SKIPPED > 0 )); then
  printf '\n%s ops-lib tests passed, %s skipped (ssh-keygen/openssh-client fehlt; in CI Pflicht).\n' \
    "$TESTS_RUN" "$TESTS_SKIPPED"
else
  printf '\n%s ops-lib tests passed.\n' "$TESTS_RUN"
fi
