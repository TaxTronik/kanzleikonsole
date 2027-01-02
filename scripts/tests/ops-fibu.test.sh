#!/usr/bin/env bash
# =============================================================================
# Tests der fibu-Betriebsteile der Operator-CLI (ADR 0016, F5):
# scripts/ops/fibu.sh und die fibu-Anteile von compose, deploy, rollback,
# backup, restore, doctor und ./taxtronik.
#
# Aufbau wie scripts/tests/ops-tcms.test.sh: jeder Test laeuft in einer eigenen
# Subshell; docker/compose/crontab sind Attrappen, die ihre Aufrufe
# protokollieren. Alle Geheimnisse sind Wegwerfwerte, Zertifikate entstehen zur
# Laufzeit. Sicherheitsregeln (Netztrennung per Compose-Datei, Digest- und
# Signaturpflicht, Geheimnisse nur als Dateien, Dateirechte, Ueberlappung,
# Siegel-Ring nie ersetzen, keine Werte in Ausgaben und Kommandozeilen) haben
# je einen Test, der ohne die Regel scheitert.
# =============================================================================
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
# test_portal_port_check_sees_a_real_listener in ops-lib.test.sh.
portal_port_belegt() { return 1; }
# Das Aufraeumen nach einem Abbruch laeuft in einer frischen bash: Die Attrappen
# der Tests stehen nur im Speicher.
notfall_funktionen() { declare -f; }

TESTS_RUN=0
TESTS_FAILED=0
FAILED_TESTS=()

test_fail() {
  printf 'not ok: %s\n' "$*" >&2
  exit 1
}

pass() {
  TESTS_RUN=$((TESTS_RUN + 1))
  printf 'ok %s - %s\n' "$TESTS_RUN" "$1"
}

assert_contains() {
  local file="$1" needle="$2"
  grep -Fq -- "$needle" "$file" || {
    printf '%s\n' "--- $file ---" >&2
    sed -n '1,200p' "$file" >&2
    test_fail "expected output to contain: $needle"
  }
}

assert_not_contains() {
  local file="$1" needle="$2"
  if [[ -f "$file" ]] && grep -Fq -- "$needle" "$file"; then
    printf '%s\n' "--- $file ---" >&2
    sed -n '1,200p' "$file" >&2
    test_fail "expected output not to contain: $needle"
  fi
}

redacted() {
  if [[ -z "${1:-}" ]]; then printf '<leer>'
  else printf 'sha256:%s' "$(printf '%s' "$1" | sha256sum | cut -c1-12)"; fi
}

# Wert nur ueber Prozesssubstitution an grep, nie als Argument; Fehler nennen
# nur eine Kennung.
assert_no_secret() {
  local file="$1" secret="$2" label="${3:-Geheimnis}"
  [[ -n "$secret" ]] || test_fail "assert_no_secret: leerer Wert ($label)"
  if [[ -f "$file" ]] && grep -Fq -f <(printf '%s\n' "$secret") -- "$file"; then
    test_fail "$label $(redacted "$secret") erscheint in $(basename "$file")"
  fi
}

assert_key_equals() {
  local file="$1" key="$2" expected="$3" actual
  actual="$(env_value "$file" "$key")"
  [[ "$actual" == "$expected" ]] && return 0
  if [[ "$key" =~ (PASSWORD|TOKEN|PRIVATE|SECRET) ]]; then
    test_fail "expected ${key}=$(redacted "$expected"), got $(redacted "$actual")"
  fi
  test_fail "expected ${key}=${expected}, got ${actual}"
}

# fibu-Geheimnisse (FIBU_GEHEIMNISSE) liegen in der Ablage des Tests
# (SECRETS_DIR), nie in der .env: env_value liest sie von dort; dass die .env
# sie nicht enthaelt, pruefen assert_env_ohne_geheimnisse und eigene Tests.
geheim_value() {
  local datei
  datei="${SECRETS_DIR:-$TMP_DIR/geheim-default}/$(fibu_geheimnis_datei "$1")"
  if [[ -f "$datei" ]]; then cat -- "$datei"; fi
}
env_value() {
  if fibu_ist_geheimnis "$2"; then geheim_value "$2"; return 0; fi
  grep -E "^${2}=" "$1" | head -n1 | cut -d= -f2- || true
}

assert_env_ohne_geheimnisse() {
  local file="$1" key
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    if grep -Eq "^${key}=.+" "$file"; then test_fail "$key steht als Wert in $(basename "$file")"; fi
  done
}

# Eigentuemer, Gruppe und Modus einer Laufzeitdatei ("uid gid modus"). Als
# root zaehlt stat; ohne root (CI-Runner) protokolliert eine chown-Attrappe
# die angeforderten Eigentuemer (fibu_isolated legt sie in den PATH).
laufzeit_besitz() {
  local file="$1" modus owner
  modus="$(file_mode "$file")"
  if [[ "$(id -u)" == "0" ]]; then
    printf '%s %s %s' "$(stat -c '%u' "$file")" "$(stat -c '%g' "$file")" "$modus"
  else
    # Das Schreibskript setzt Eigentuemer im Zwischenverzeichnis; massgeblich
    # ist der letzte Eintrag mit demselben Dateinamen.
    owner="$(awk -v n="/${file##*/}" 'substr($2, length($2) - length(n) + 1) == n { o = $1 } END { print o }' "$FAKE_CHOWN_LOG" 2>/dev/null)"
    printf '%s %s %s' "${owner%%:*}" "${owner#*:}" "$modus"
  fi
}

assert_before() {
  local file="$1" first="$2" second="$3" first_line second_line
  first_line="$(grep -nF -- "$first" "$file" | head -n1 | cut -d: -f1 || true)"
  second_line="$(grep -nF -- "$second" "$file" | head -n1 | cut -d: -f1 || true)"
  [[ -n "$first_line" && -n "$second_line" && "$first_line" -lt "$second_line" ]] || {
    printf '%s\n' "--- $file ---" >&2
    cat "$file" >&2
    test_fail "expected '$first' before '$second'"
  }
}

file_mode() {
  local file="$1"
  if stat -c '%a' "$file" >/dev/null 2>&1; then stat -c '%a' "$file"
  else stat -f '%Lp' "$file"; fi
}

# Spione fuer externe Programme: protokollieren die Kommandozeile und fuehren
# das echte Programm aus (wie ops-tcms.test.sh).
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

run_test() {
  local name="$1" status=0 counters="$TMP_DIR/.run-test-counters" run
  rm -f -- "$counters"
  set +e
  (
    set -e
    "$name"
    printf '%s\n' "$TESTS_RUN" >"$counters"
  )
  status=$?
  set -e
  if (( status == 0 )) && [[ -s "$counters" ]]; then
    read -r run <"$counters"
    if (( run > TESTS_RUN )); then TESTS_RUN="$run"; return 0; fi
    printf 'not ok - %s (ohne pass beendet)\n' "$name" >&2
  else
    printf 'not ok - %s (Exit %s)\n' "$name" "$status" >&2
  fi
  TESTS_FAILED=$((TESTS_FAILED + 1))
  FAILED_TESTS+=("$name")
}

NODE_BIN="$(command -v node)"
DIGEST_API="sha256:$(printf '1%.0s' {1..64})"
DIGEST_WORKER="sha256:$(printf '3%.0s' {1..64})"
DIGEST_MIGRATE="sha256:$(printf '2%.0s' {1..64})"

# Wegwerf-Zertifikate (zur Laufzeit, kein Schluesselmaterial im Repository).
FIXTURES="$TMP_DIR/fixtures"
mkdir -p "$FIXTURES"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
  -subj '/CN=Wegwerf-CA' -keyout "$FIXTURES/wegwerf-ca.key" -out "$FIXTURES/wegwerf-ca.pem" >/dev/null 2>&1
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
  -subj '/CN=Wegwerf-Shop-Client' -keyout "$FIXTURES/shop.key" -out "$FIXTURES/shop.crt" >/dev/null 2>&1
CA_PEM="$FIXTURES/wegwerf-ca.pem"

# Wegwerf-Git-Repository mit einer Pin-Datei; Ausgabe: Commit-SHA.
pin_repo() {
  local dir="$1" content="$2"
  mkdir -p "$dir/infra/compose"
  git -C "$dir" init -q
  printf '%s\n' "$content" >"$dir/infra/compose/fibu-release.env"
  git -C "$dir" add infra/compose/fibu-release.env
  git -C "$dir" -c user.name=test -c user.email=test@example.test commit -q -m pins
  git -C "$dir" rev-parse HEAD
}

pins_text() {
  printf 'FIBU_RELEASE_VERSION=%s\nFIBU_RELEASE_API_DIGEST=%s\nFIBU_RELEASE_WORKER_DIGEST=%s\nFIBU_RELEASE_MIGRATE_DIGEST=%s' \
    "$1" "$2" "$3" "$4"
}

# Basis-.env eines verwalteten fibu im Source-Kanal (lokaler Tag).
fibu_base_env() {
  local env_file="$1"
  {
    printf 'NODE_ENV=production\nTAXTRONIK_DEPLOY_CHANNEL=source\nTAXTRONIK_IMAGE_PREFIX=taxtronik\n'
    printf 'NEXTAUTH_URL=https://kanzlei.example.test\nPORTAL_PUBLIC_URL=https://mandanten.example.test\n'
    printf 'DEPLOYMENT_METHOD=standard\nS3_ACCESS_KEY=wegwerfak\nS3_SECRET_KEY=wegwerfsk\n'
    printf 'POSTGRES_PASSWORD=wegwerf-kk-superuser-0123456789\n'
    printf 'FIBU_VERSION=0.9.0-dev\n'
  } >"$env_file"
  chmod 0600 "$env_file"
}

# Attrappe der crontab des Benutzers (wie ops-tcms.test.sh).
fake_crontab_stubs() {
  cat <<'STUB'
tcms_crontab_available() { [[ -z "${KEIN_CRONTAB:-}" ]]; }
tcms_crontab() {
  local datei="${FAKE_CRONTAB:-$TMP_DIR/crontab.default}"
  case "${1:-}" in
    -l)
      [[ -f "$datei" ]] || { printf 'no crontab for test\n' >&2; return 1; }
      cat "$datei" ;;
    -r) rm -f -- "$datei" ;;
    -) cat >"$datei" ;;
    *) return 2 ;;
  esac
}
STUB
}

# Fuehrt einen Befehl mit isolierter fibu-Umgebung aus: keine geerbten
# Konfigurationswerte, eigene Pfade fuer Material, Zustand, Stempel und
# Sicherungen; die Konstanten aus scripts/ops/fibu.sh bleiben.
# Wegwerfwert des Bedrock-Zugangs, zur Laufzeit zusammengesetzt (kein
# Schluesselliteral fuer den Secret-Scan).
BEDROCK_GEHEIM="wegwerf$(printf 'Bedrock')Geheim0123"
FIBU_CONFIG_VARS=(FIBU_DEPLOYMENT FIBU_URL FIBU_SERVICE_TOKEN FIBU_SERVICE_TOKENS
  FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_KEY_ID FIBU_ACTOR_PUBLIC_KEYS FIBU_DB_SUPERUSER_PASSWORD
  FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD FIBU_VERSION FIBU_API_DIGEST_SUFFIX
  FIBU_WORKER_DIGEST_SUFFIX FIBU_MIGRATE_DIGEST_SUFFIX FIBU_SERVICE_TOKEN_NEXT
  FIBU_ACTOR_PRIVATE_KEY_NEXT FIBU_ACTOR_KEY_ID_NEXT FIBU_PORTAL_SERVICE_TOKEN FIBU_PORTAL_SERVICE_TOKEN_NEXT
  FIBU_PORTAL_ACTOR_PRIVATE_KEY FIBU_PORTAL_ACTOR_PRIVATE_KEY_NEXT FIBU_PORTAL_ACTOR_KEY_ID FIBU_PORTAL_ACTOR_KEY_ID_NEXT
  FIBU_SHOP_FEED_URL
  FIBU_BACKUP_SCHEDULE FIBU_BACKUP_KEEP FIBU_LESEDIENST FIBU_LESEDIENST_STAND FIBU_BEDROCK_MODELL
  FIBU_BEDROCK_REGION FIBU_BEDROCK_ROLLE_ARN FIBU_BEDROCK_ZEITLIMIT_MS TCMS_DEPLOYMENT TCMS_SERVICE_TOKEN
  TAXTRONIK_DEPLOY_CHANNEL TAXTRONIK_IMAGE_PREFIX)
# chown-Attrappe fuer Laeufe ohne root: protokolliert "<uid:gid> <pfad>".
FAKE_CHOWN_LOG="$TMP_DIR/fake-chown.log"
mkdir -p "$TMP_DIR/fake-chown"
printf '#!/usr/bin/env bash\nprintf "%%s %%s\\n" "$1" "$2" >>%q\n' "$FAKE_CHOWN_LOG" >"$TMP_DIR/fake-chown/chown"
chmod +x "$TMP_DIR/fake-chown/chown"

fibu_isolated() {
  local env_file="$1"
  shift
  (
    unset "${FIBU_CONFIG_VARS[@]}"
    while IFS= read -r name; do unset "$name"; done < <(compgen -e | grep -E '^FIBU_(MATERIAL|COMPOSE|MIT)_' || true)
    FIBU_ROTATION_STATE="${ROTATION_STATE:-$TMP_DIR/no-rotation}"
    FIBU_SECRETS_DIR="${SECRETS_DIR:-$TMP_DIR/geheim-default}"
    # Laufzeitdateien je Test neben der Ablage; standardmaessig direkt (wie
    # als root), HELFER=1 erzwingt den Hilfscontainer (docker-Attrappe).
    FIBU_LAUFZEIT_DIR="${LAUFZEIT_DIR:-$FIBU_SECRETS_DIR.betrieb/fibu-laufzeit}"
    # shellcheck disable=SC2034 # liest scripts/ops/fibu.sh
    FIBU_LAUFZEIT_STAND="${FIBU_LAUFZEIT_DIR%/*}.stand"
    fibu_laufzeit_direkt() { [[ "${HELFER:-0}" != "1" ]]; }
    if [[ "$(id -u)" != "0" ]]; then
      PATH="$TMP_DIR/fake-chown:$PATH"
    fi
    if [[ "$(id -u)" != "0" && "${LAUFZEIT_DOCTOR_ECHT:-0}" != "1" ]]; then
      # Ohne root sind die Eigentuemer nur protokolliert, nicht gesetzt: doctor
      # koennte sie nicht bestaetigen (eigene Tests pruefen das als root).
      _doctor_fibu_laufzeit() { _doctor_zeile "INFO" "FIBU_LAUFZEIT" "im Test ohne root nicht pruefbar"; }
    fi
    ENVFILE="$env_file"
    STATE="${INSTALL_STATE:-$TMP_DIR/no-install-state}"
    FIBU_BACKUP_STAMP="${BACKUP_STAMP:-$TMP_DIR/no-backup-stamp}"
    # shellcheck disable=SC2034 # liest scripts/ops/fibu.sh
    FIBU_RESTORE_STATE="${RESTORE_STATE:-$TMP_DIR/no-restore-state}"
    export BACKUP_HOST_DIR="${BACKUP_HOST_DIR:-$TMP_DIR/backups-host}"
    eval "$(fake_crontab_stubs)"
    # Standard: noch keine fibu-Daten; FIBU_VOLUME=da simuliert das Volume,
    # FIBU_VOLUME=echt fragt docker (Attrappe) wie im Betrieb.
    # fibu-worker ohne Healthcheck: Laufzustand standardmaessig stabil, ohne
    # Wartezeit; WORKER_ZUSTAND simuliert andere Zustaende.
    FIBU_WORKER_ANLAUF_SEKUNDEN=0
    fibu_worker_zustand() { printf '%s' "${WORKER_ZUSTAND-running 0}"; }
    if [[ "${FIBU_VOLUME:-}" != echt ]]; then
      fibu_datenorte() {
        case "${FIBU_VOLUME:-}" in da) printf 'compose_fibu-db-data\n' ;; kaputt) return 1 ;; esac
      }
    fi
    "$@"
  )
}

# Code mit eigenen Positionsparametern in der isolierten Umgebung.
_fibu_eval_with_args() {
  local _code="$1"
  shift
  eval "$_code"
}
fibu_run() {
  local env_file="$1" code="$2"
  shift 2
  fibu_isolated "$env_file" _fibu_eval_with_args "$code" "$@"
}

managed_env() {
  local env_file="$1"
  fibu_base_env "$env_file"
  fibu_isolated "$env_file" eval 'load_env; fibu_configure_managed' >/dev/null
  # Wie nach dem ersten Compose-Aufruf: Laufzeitdateien bereit.
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed' >/dev/null
}

# Ring wie siegel/schluesselring.ts des Workers; gibt "aktiv ids" aus.
ring_ids() { "$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$1" | tr '\n' ' '; }

# Ring-Inhalt eines Schluessels (Base64) fuer Leak-Pruefungen, ueber stdin.
ring_values() {
  "$NODE_BIN" -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{for(const v of Object.values(JSON.parse(t).schluessel))console.log(v)})' <"$1"
}

LISTEN_DIENST=fibu
# shellcheck source=dienst-listen.sh
source "$REPO_ROOT/scripts/tests/dienst-listen.sh"

# ---------------------------------------------------------------------------
# Besitzvertrag und Compose-Wrapper
# ---------------------------------------------------------------------------
test_mode_defaults_to_disabled_and_rejects_unknown_values() {
  local mode
  mode="$(ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=""; fibu_deployment_mode)"
  [[ "$mode" == "disabled" ]] || test_fail "empty FIBU_DEPLOYMENT resolved to '$mode'"
  for mode in managed external disabled; do
    [[ "$(FIBU_DEPLOYMENT="$mode" fibu_deployment_mode)" == "$mode" ]] || test_fail "$mode not accepted"
  done
  if FIBU_DEPLOYMENT=Managed fibu_deployment_mode >/dev/null; then
    test_fail "unknown FIBU_DEPLOYMENT value was accepted"
  fi
  pass "fibu mode: empty means disabled, unknown values fail"
}

# Regel: Dienste nur bei managed, Zugang der Konsole bei managed und external.
# Kein fibu-Geheimnis erreicht docker compose ueber die Umgebung; vor dem
# Aufruf stehen die Laufzeitdateien bereit (managed alle 20, external nur je
# zwei fuer Konsole und Portal, disabled keine).
test_compose_loads_fibu_files_by_mode_and_scopes_material() {
  local env_file="$TMP_DIR/compose-mode.env" calls="$TMP_DIR/compose-mode.calls" out="$TMP_DIR/compose-mode.out"
  local umgebung="$TMP_DIR/compose-mode.umgebung" mode key value lz
  export SECRETS_DIR="$TMP_DIR/compose-mode.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  for mode in managed external disabled; do
    : >"$calls"; : >"$umgebung"
    rm -rf "$lz" "${lz%/*}.stand"
    fibu_isolated "$env_file" eval '
      load_env
      FIBU_DEPLOYMENT='"$mode"'
      S3_GENERATED="$TMP_DIR/compose-mode.s3"
      docker() {
        printf "ARGS %s\n" "$*" >>"'"$calls"'"
        printf "MERKER [%s]\n" "${FIBU_MIT_BILLBEE_ZUGAENGE-ungesetzt}" >>"'"$calls"'"
        env >>"'"$umgebung"'"
      }
      compose ps
      printf "NACHHER [%s]\n" "${FIBU_MIT_BILLBEE_ZUGAENGE-ungesetzt}" >>"'"$calls"'"
    ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose ps failed for $mode"; }
    case "$mode" in
      managed)
        assert_contains "$calls" "-f $FIBU_ANBINDUNG_COMPOSE -f $FIBU_COMPOSE"
        assert_contains "$calls" "MERKER []"
        [[ "$(find "$lz" -mindepth 1 -maxdepth 1 -type f | wc -l)" == "20" ]] || test_fail "managed: expected 20 runtime files"
        ;;
      external)
        assert_contains "$calls" "-f $FIBU_ANBINDUNG_COMPOSE"
        assert_not_contains "$calls" "docker-compose.fibu.yml"
        assert_contains "$calls" "MERKER [ungesetzt]"
        [[ "$(cd "$lz" && find . -mindepth 1 | LC_ALL=C sort | tr '\n' ' ')" == "./konsole.akteur-schluessel ./konsole.dienst-token ./portal.akteur-schluessel ./portal.dienst-token " ]] || \
          test_fail "external: only the two files of each caller expected"
        ;;
      disabled)
        assert_not_contains "$calls" "docker-compose.fibu"
        [[ ! -e "$lz" ]] || test_fail "disabled created runtime files"
        ;;
    esac
    # Merker nur fuer den einen Aufruf; kein Geheimnis in der Umgebung von Compose.
    assert_contains "$calls" "NACHHER [ungesetzt]"
    if grep -Eq '^(FIBU_DB_[A-Z_]*PASSWORD|FIBU_SERVICE_TOKENS?|FIBU_SERVICE_TOKEN_NEXT|FIBU_ACTOR_PRIVATE_KEY(_NEXT)?|FIBU_PORTAL_(SERVICE_TOKEN|ACTOR_PRIVATE_KEY)(_NEXT)?|FIBU_ACTOR_PUBLIC_KEYS|FIBU_MATERIAL_[A-Z_]*|FIBU_COMPOSE_[A-Z_]*)=' "$umgebung"; then
      test_fail "a fibu secret variable reached the environment of docker compose ($mode)"
    fi
    for key in "${FIBU_GEHEIMNISSE[@]}"; do
      value="$(geheim_value "$key")"
      [[ -z "$value" ]] && continue
      assert_no_secret "$umgebung" "$value" "$key"
      assert_no_secret "$calls" "$value" "$key"
    done
    while IFS= read -r value; do
      assert_no_secret "$umgebung" "$value" "Siegel-Schluessel"
    done < <(ring_values "$SECRETS_DIR/siegel-schluesselring.json")
  done
  : >"$calls"
  if fibu_isolated "$env_file" eval '
      load_env; FIBU_DEPLOYMENT=an; S3_GENERATED="$TMP_DIR/compose-mode.s3"
      docker() { printf "%s\n" "$*" >>"'"$calls"'"; }
      compose ps' >"$out" 2>&1; then
    test_fail "compose accepted an invalid FIBU_DEPLOYMENT"
  fi
  assert_contains "$out" "FIBU_DEPLOYMENT muss managed, external oder disabled sein"
  [[ ! -s "$calls" ]] || test_fail "compose invoked docker despite an invalid fibu mode"
  pass "compose loads fibu files per mode, provides the runtime files first and passes no secret through the environment"
}

# Regel: Ohne Siegel-Ring startet Compose im verwalteten Modus nichts (wie ein
# fehlender :?-Pflichtwert). Einen TSA-Anker braucht fibu seit E13 nicht.
test_compose_refuses_managed_without_required_material() {
  local env_file="$TMP_DIR/compose-pflicht.env" calls="$TMP_DIR/compose-pflicht.calls" out="$TMP_DIR/compose-pflicht.out"
  export SECRETS_DIR="$TMP_DIR/compose-pflicht.geheim"
  managed_env "$env_file"
  rm -f "$SECRETS_DIR/siegel-schluesselring.json"
  : >"$calls"
  if fibu_isolated "$env_file" eval '
      load_env; S3_GENERATED="$TMP_DIR/compose-pflicht.s3"
      docker() { printf "%s\n" "$*" >>"'"$calls"'"; }
      compose up -d --no-deps fibu-worker' >"$out" 2>&1; then
    test_fail "compose started fibu without the seal key ring"
  fi
  assert_contains "$out" "fibu-Material siegel-schluesselring fehlt"
  [[ ! -s "$calls" ]] || test_fail "docker was called without required material"
  pass "compose refuses a managed fibu without seal key ring"
}

test_writer_guard_spares_only_fibu_services() {
  local args
  for args in "--profile fibu up -d --no-deps fibu-db" \
    "--profile fibu up -d --no-deps --force-recreate --wait --wait-timeout 180 fibu-api" \
    "--profile fibu up -d --no-deps fibu-migrate" "--profile fibu stop fibu-worker fibu-api"; do
    # shellcheck disable=SC2086 # Wortzerlegung gewollt: Argumentliste des Testfalls
    if compose_starts_writers $args; then test_fail "compose $args treated as writer start"; fi
  done
  for args in "--profile fibu up -d fibu-api app" "up -d" "--profile fibu up -d fibu-worker worker"; do
    # shellcheck disable=SC2086 # Wortzerlegung gewollt: Argumentliste des Testfalls
    compose_starts_writers $args || test_fail "compose $args was not treated as a writer start"
  done
  pass "writer guard spares fibu service starts and still blocks every writer"
}

# ---------------------------------------------------------------------------
# Release-Pins (Digest- und Signaturpflicht)
# ---------------------------------------------------------------------------
# Pins eines Commits: Version und je Rolle der Digest, eine Zeile je Wert.
pins_lesen() {
  local role
  ROOT="$1" dienst_pins_lesen fibu "$2" || return 1
  printf '%s\n' "${_PIN[version]}"
  for role in ${DIENST[fibu.rollen]}; do printf '%s\n' "${_PIN[$role]}"; done
}

test_release_pins_are_read_strictly_from_a_commit() {
  local repo="$TMP_DIR/pins-read" commit out bad
  commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  out="$(pins_lesen "$repo" "$commit")"
  [[ "$out" == "$(printf '1.4.0\n%s\n%s\n%s' "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")" ]] || test_fail "pins not read: $out"
  pins_text 9.9.9 "$DIGEST_MIGRATE" "$DIGEST_API" "$DIGEST_WORKER" >"$repo/infra/compose/fibu-release.env"
  out="$(pins_lesen "$repo" "$commit")"
  [[ "$(head -n1 <<<"$out")" == "1.4.0" ]] || test_fail "pins were read from the working tree"
  for bad in \
    "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "")" \
    "$(pins_text 1.4.0 "" "$DIGEST_WORKER" "$DIGEST_MIGRATE")" \
    "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_API" "$DIGEST_MIGRATE")" \
    "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_WORKER")" \
    "$(pins_text latest "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")" \
    "$(pins_text 1.4.0 "sha256:abc" "$DIGEST_WORKER" "$DIGEST_MIGRATE")" \
    "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")"$'\nFIBU_RELEASE_VERSION=1.4.1' \
    "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")"$'\nFIBU_EXTRA=1' \
    $'FIBU_RELEASE_VERSION=\nFIBU_RELEASE_API_DIGEST=\nFIBU_RELEASE_WORKER_DIGEST='; do
    rm -rf "$repo"; commit="$(pin_repo "$repo" "$bad")"
    if pins_lesen "$repo" "$commit" >/dev/null 2>&1; then
      test_fail "invalid pin file accepted: $bad"
    fi
  done
  # Worker und Migrationslaeufer ohne fibu-api verankern kein fibu-Release
  # (fail closed, Meldung nennt den Grund: fibu-Tag mit allen drei Images fehlt).
  rm -rf "$repo"; commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  if pins_lesen "$repo" "$commit" >"$TMP_DIR/pins-api.out" 2>&1; then test_fail "pins without fibu-api accepted"; fi
  assert_contains "$TMP_DIR/pins-api.out" "FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus)"
  rm -rf "$repo"; commit="$(pin_repo "$repo" "$(pins_text "" "" "" "")")"
  out="$(pins_lesen "$repo" "$commit")"
  [[ -z "${out//$'\n'/}" ]] || test_fail "empty pins not accepted"
  [[ "$(git -C "$REPO_ROOT" show HEAD:infra/compose/fibu-release.env 2>/dev/null || cat "$REPO_ROOT/infra/compose/fibu-release.env")" == *"FIBU_RELEASE_MIGRATE_DIGEST="* ]] || \
    test_fail "repository pin file lacks the migrate key"
  pass "fibu release pins are read strictly from the commit, never from the working tree"
}

registry_guard_env() {
  local env_file="$1" commit="$2" version="$3" api="$4" worker="$5" migrate="$6"
  {
    printf 'TAXTRONIK_DEPLOY_CHANNEL=release\nTAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik\n'
    printf 'TAXTRONIK_VERSION=2.0.0\n'
    printf 'TAXTRONIK_WEB_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'a%.0s' {1..64})"
    printf 'TAXTRONIK_WORKER_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'b%.0s' {1..64})"
    printf 'TAXTRONIK_RELEASE_COMMIT=%s\n' "$commit"
    printf 'FIBU_DEPLOYMENT=managed\nFIBU_VERSION=%s\n' "$version"
    printf 'FIBU_API_DIGEST_SUFFIX=%s\nFIBU_WORKER_DIGEST_SUFFIX=%s\nFIBU_MIGRATE_DIGEST_SUFFIX=%s\n' "$api" "$worker" "$migrate"
  } >"$env_file"
}

registry_guard_state() {
  local state="$1" commit="$2"
  {
    printf 'current=2.0.0\ncurrent_commit=%s\n' "$commit"
    printf 'current_web_digest_suffix=@sha256:%s\n' "$(printf 'a%.0s' {1..64})"
    printf 'current_worker_digest_suffix=@sha256:%s\n' "$(printf 'b%.0s' {1..64})"
  } >"$state"
}

run_registry_guard() {
  local repo="$1" env_file="$2" state="$3"
  shift 3
  (
    ROOT="$repo"; ENVFILE="$env_file"; STATE="$state"
    unset "${FIBU_CONFIG_VARS[@]}" TCMS_VERSION TAXTRONIK_VERSION TAXTRONIK_RELEASE_COMMIT
    unset TAXTRONIK_WEB_DIGEST_SUFFIX TAXTRONIK_WORKER_DIGEST_SUFFIX _TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED
    "$@"
    ensure_compose_image_pinning
  )
}

# Regel: Im Release-Kanal laufen verwaltete fibu-Images nur mit den Digests
# des signierten (verifizierten) Release-Commits.
test_registry_compose_requires_signed_fibu_pins() {
  local repo="$TMP_DIR/pins-guard" env_file="$TMP_DIR/pins-guard.env" state="$TMP_DIR/pins-guard.state"
  local out="$TMP_DIR/pins-guard.out" commit
  commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  registry_guard_state "$state" "$commit"
  registry_guard_env "$env_file" "$commit" 1.4.0 "@$DIGEST_API" "@$DIGEST_WORKER" "@$DIGEST_MIGRATE"
  run_registry_guard "$repo" "$env_file" "$state" true >"$out" 2>&1 || { cat "$out" >&2; test_fail "signed pins rejected"; }
  registry_guard_env "$env_file" "$commit" 1.4.0 "@$DIGEST_API" "@$DIGEST_MIGRATE" "@$DIGEST_WORKER"
  if run_registry_guard "$repo" "$env_file" "$state" true >"$out" 2>&1; then test_fail "swapped digests accepted"; fi
  assert_contains "$out" "fibu-Images in .env/Prozess weichen vom signierten Release-Stand ab"
  registry_guard_env "$env_file" "$commit" 1.4.0 "@$DIGEST_API" "@$DIGEST_WORKER" "@$DIGEST_MIGRATE"
  # Eine gesetzte, leere Prozessvariable gewinnt vor der .env (wie Compose).
  if run_registry_guard "$repo" "$env_file" "$state" export FIBU_WORKER_DIGEST_SUFFIX="" >"$out" 2>&1; then
    test_fail "empty process digest accepted"
  fi
  rm -rf "$repo"; commit="$(pin_repo "$repo" "$(pins_text "" "" "" "")")"
  registry_guard_state "$state" "$commit"
  registry_guard_env "$env_file" "$commit" 1.4.0 "@$DIGEST_API" "@$DIGEST_WORKER" "@$DIGEST_MIGRATE"
  if run_registry_guard "$repo" "$env_file" "$state" true >"$out" 2>&1; then test_fail "managed without pinned release accepted"; fi
  assert_contains "$out" "verankert kein fibu-Release"
  sed -i 's/^FIBU_DEPLOYMENT=managed$/FIBU_DEPLOYMENT=disabled/' "$env_file"
  run_registry_guard "$repo" "$env_file" "$state" true >"$out" 2>&1 || { cat "$out" >&2; test_fail "disabled fibu blocked by pins"; }
  pass "registry compose runs a managed fibu only with the digests of the signed release commit"
}

# Regel: Ohne verwaltetes fibu liest deploy keine Pins (kein Abbruch, keine
# Meldung); mit verwaltetem fibu ohne Pins bricht er vor jeder Wirkung ab.
test_stage_release_pins_fail_closed_only_when_managed() {
  local repo="$TMP_DIR/stage" commit out="$TMP_DIR/stage.out"
  commit="$(pin_repo "$repo" "$(pins_text "" "" "" "")")"
  (
    ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=disabled
    FIBU_VERSION=alt FIBU_API_DIGEST_SUFFIX=alt
    fibu_stage_release_pins "$(printf 'f%.0s' {1..40})"
    [[ -z "$FIBU_VERSION$FIBU_API_DIGEST_SUFFIX$FIBU_WORKER_DIGEST_SUFFIX$FIBU_MIGRATE_DIGEST_SUFFIX" ]] || exit 3
  ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "disabled fibu did not stage empty pins"; }
  [[ ! -s "$out" ]] || test_fail "disabled fibu printed something while staging"
  if ( ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=managed; fibu_stage_release_pins "$commit" ) >"$out" 2>&1; then
    test_fail "managed fibu staged a release without fibu pins"
  fi
  assert_contains "$out" "verankert kein fibu-Release"
  rm -rf "$repo"; commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  (
    ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=managed
    fibu_stage_release_pins "$commit"
    [[ "$FIBU_VERSION" == 1.4.0 && "$FIBU_API_DIGEST_SUFFIX" == "@$DIGEST_API" && \
       "$FIBU_WORKER_DIGEST_SUFFIX" == "@$DIGEST_WORKER" && "$FIBU_MIGRATE_DIGEST_SUFFIX" == "@$DIGEST_MIGRATE" ]]
  ) || test_fail "managed fibu did not stage the signed pins"
  pass "release pins are staged fail-closed for a managed fibu and ignored otherwise"
}

# ---------------------------------------------------------------------------
# Einrichtung, Material, Siegel-Ring
# ---------------------------------------------------------------------------
test_managed_setup_generates_contract_conform_secrets_once() {
  local env_file="$TMP_DIR/setup.env" before after ring_before key
  export SECRETS_DIR="$TMP_DIR/setup.geheim"
  managed_env "$env_file"
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD; do
    [[ "$(env_value "$env_file" "$key")" =~ ^[A-Za-z0-9_-]{43}$ ]] || test_fail "$key not generated"
    [[ "$(env_value "$env_file" "$key")" != "$(env_value "$env_file" POSTGRES_PASSWORD)" ]] || test_fail "$key equals POSTGRES_PASSWORD"
  done
  [[ "$(env_value "$env_file" FIBU_DB_SUPERUSER_PASSWORD)" != "$(env_value "$env_file" FIBU_DB_OWNER_PASSWORD)" && \
     "$(env_value "$env_file" FIBU_DB_OWNER_PASSWORD)" != "$(env_value "$env_file" FIBU_DB_APP_PASSWORD)" ]] || \
    test_fail "fibu database passwords are not distinct"
  assert_key_equals "$env_file" FIBU_DEPLOYMENT managed
  assert_key_equals "$env_file" FIBU_URL "http://fibu-api:3300"
  # E13: keine Angaben eines Zeitstempeldienstes fuer fibu.
  [[ -z "$(env_value "$env_file" FIBU_TSA_URL)" ]] || test_fail "setup wrote FIBU_TSA_URL"
  assert_listen "$env_file" neu
  tcms_valid_token "$(env_value "$env_file" FIBU_SERVICE_TOKEN)" || test_fail "service token format"
  assert_vertrag "$env_file"
  # Material: Verzeichnis 0700, Dateien 0600, Ring wie der Worker ihn liest.
  [[ "$(file_mode "$SECRETS_DIR")" == "700" ]] || test_fail "secrets dir is not 0700"
  [[ "$(file_mode "$SECRETS_DIR/siegel-schluesselring.json")" == "600" ]] || test_fail "ring is not 0600"
  [[ ! -e "$SECRETS_DIR/tsa-ca.pem" ]] || test_fail "setup stored a TSA trust anchor"
  [[ "$(ring_ids "$SECRETS_DIR/siegel-schluesselring.json")" =~ ^siegel-[0-9]{8}-[0-9a-f]{6}\ siegel-[0-9]{8}-[0-9a-f]{6}\ $ ]] || \
    test_fail "ring does not hold exactly one active key"
  "$NODE_BIN" -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{const r=JSON.parse(t);if(Buffer.from(r.schluessel[r.aktiv],"base64").length!==32)process.exit(1)})' \
    <"$SECRETS_DIR/siegel-schluesselring.json" || test_fail "ring key is not 32 random bytes"
  [[ "$(file_mode "$env_file")" == "600" ]] || test_fail ".env is not 0600 after setup"
  # Kein Geheimnis in der .env: alle in der Ablage (0600), auch kein Material.
  for key in FIBU_MATERIAL_SIEGEL_SCHLUESSELRING; do
    [[ -z "$(env_value "$env_file" "$key")" ]] || test_fail "$key written to .env"
  done
  assert_env_ohne_geheimnisse "$env_file"
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD FIBU_SERVICE_TOKEN \
    FIBU_SERVICE_TOKENS FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_PUBLIC_KEYS FIBU_PORTAL_SERVICE_TOKEN FIBU_PORTAL_ACTOR_PRIVATE_KEY; do
    [[ "$(file_mode "$SECRETS_DIR/$(fibu_geheimnis_datei "$key")")" == "600" ]] || test_fail "$key file is not 0600"
  done
  [[ -n "$(env_value "$env_file" FIBU_ACTOR_KEY_ID)" ]] || test_fail "kid missing in .env (not secret, needed by compose)"
  before="$(cat "$env_file"; cd "$SECRETS_DIR" && cat -- *)"; ring_before="$(cat "$SECRETS_DIR/siegel-schluesselring.json")"
  fibu_isolated "$env_file" eval 'load_env; fibu_configure_managed' >/dev/null
  after="$(cat "$env_file"; cd "$SECRETS_DIR" && cat -- *)"
  [[ "$before" == "$after" ]] || test_fail "a second setup rotated existing fibu secrets"
  [[ "$ring_before" == "$(cat "$SECRETS_DIR/siegel-schluesselring.json")" ]] || test_fail "a second setup replaced the ring"
  pass "managed setup creates contract-conform secrets and the seal ring once and keeps them"
}

# E13: Die Optionen des frueheren Zeitstempeldienstes von fibu entfallen; setup
# weist sie mit Hinweis ab, bevor es etwas aendert.
test_setup_rejects_former_tsa_options() {
  local env_file="$TMP_DIR/setup-tsa.env" before out="$TMP_DIR/setup-tsa.out" option
  export SECRETS_DIR="$TMP_DIR/setup-tsa.geheim"
  fibu_base_env "$env_file"
  before="$(cat "$env_file")"
  for option in --tsa-url --tsa-ca --tsa-kette; do
    if fibu_isolated "$env_file" eval 'cmd_fibu_setup managed '"$option"' wert' >"$out" 2>&1; then
      test_fail "setup accepted $option"
    fi
    assert_contains "$out" "$option entfaellt (E13)"
  done
  [[ "$before" == "$(cat "$env_file")" ]] || test_fail "rejected setup changed .env"
  [[ ! -e "$SECRETS_DIR/siegel-schluesselring.json" ]] || test_fail "rejected setup created a ring"
  pass "setup rejects the former TSA options of fibu before changing anything"
}

# FP-L1-N09: Abbruch zwischen dem privaten Schluessel und seiner Kennung. Das
# Paar ist noch nirgends hinterlegt; setup und deploy bilden es neu. Eine
# falsche Kennung und eine vorhandene oeffentliche Liste bleiben Fehler mit
# Ausweg in der Meldung.
test_interrupted_key_creation_is_completed_by_the_next_run() {
  local env_file="$TMP_DIR/schluessel.env" out="$TMP_DIR/schluessel.out" einstieg vorher
  for einstieg in fibu_configure_managed configure_fibu_for_env; do
    export SECRETS_DIR="$TMP_DIR/schluessel-$einstieg.geheim"
    managed_env "$env_file"
    fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_KEY_ID ""; fibu_set FIBU_ACTOR_PUBLIC_KEYS ""'
    vorher="$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)"
    [[ -n "$vorher" && -z "$(env_value "$env_file" FIBU_ACTOR_KEY_ID)" ]] || test_fail "test setup: half a key pair expected"
    fibu_isolated "$env_file" eval "load_env; $einstieg" >"$out" 2>&1 || \
      { cat "$out" >&2; test_fail "$einstieg refuses after an interrupted key creation"; }
    assert_vertrag "$env_file"
    assert_no_secret "$out" "$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)" "FIBU_ACTOR_PRIVATE_KEY"
  done
  # Widerspruechliche Reste werden nicht geraten.
  export SECRETS_DIR="$TMP_DIR/schluessel-falsch.geheim"
  managed_env "$env_file"
  fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_KEY_ID "un gueltig"; fibu_set FIBU_ACTOR_PUBLIC_KEYS ""'
  if fibu_isolated "$env_file" eval 'load_env; fibu_configure_managed' >"$out" 2>&1; then test_fail "invalid kid accepted"; fi
  assert_contains "$out" "./taxtronik fibu disable"
  export SECRETS_DIR="$TMP_DIR/schluessel-ohne-privat.geheim"
  managed_env "$env_file"
  fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_PRIVATE_KEY ""'
  if fibu_isolated "$env_file" eval 'load_env; fibu_configure_managed' >"$out" 2>&1; then test_fail "public keys without private key accepted"; fi
  assert_contains "$out" "./taxtronik fibu disable"
  pass "FP-L1-N09: setup and deploy complete a key pair whose creation was interrupted"
}

# FP-L1-N09: Bei external liegt der oeffentliche Schluessel beim Betreiber des
# externen fibu. deploy/update legen dort nie ein Paar an und ersetzen keines,
# egal welcher der beiden Werte fehlt; das tut nur das ausdrueckliche
# `fibu setup external`, mit Hinweis auf die neue Hinterlegung.
test_external_keys_change_only_with_an_explicit_setup() {
  local env_file="$TMP_DIR/extern-schluessel.env" out="$TMP_DIR/extern-schluessel.out" fall privat kid oeffentlich vorher
  for fall in ohne-kid falsche-kid ohne-privat ohne-beide; do
    export SECRETS_DIR="$TMP_DIR/extern-schluessel-$fall.geheim"
    managed_env "$env_file"
    fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_DEPLOYMENT external; fibu_set FIBU_URL https://fibu.example.test; fibu_set FIBU_SERVICE_TOKENS ""; fibu_set FIBU_ACTOR_PUBLIC_KEYS ""'
    # Vollstaendig: deploy aendert nichts.
    vorher="$(sha256sum "$env_file" "$SECRETS_DIR"/* )"
    fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: deploy with a complete pair failed"; }
    [[ "$vorher" == "$(sha256sum "$env_file" "$SECRETS_DIR"/* )" ]] || test_fail "$fall: deploy changed a complete configuration"
    privat="$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)"; kid="$(env_value "$env_file" FIBU_ACTOR_KEY_ID)"
    oeffentlich="$(tcms_public_key_for_private "$privat")"
    case "$fall" in
      ohne-kid) fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_KEY_ID ""' ;;
      falsche-kid) fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_KEY_ID "un gueltig"' ;;
      ohne-privat) fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_PRIVATE_KEY ""' ;;
      ohne-beide) fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_PRIVATE_KEY ""; fibu_set FIBU_ACTOR_KEY_ID ""' ;;
    esac
    vorher="$(sha256sum "$env_file" "$SECRETS_DIR"/* )"
    if fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1; then
      cat "$out" >&2; test_fail "$fall: deploy accepted an incomplete key pair of an external fibu"
    fi
    [[ "$vorher" == "$(sha256sum "$env_file" "$SECRETS_DIR"/* )" ]] || test_fail "$fall: deploy changed the key material before refusing"
    assert_contains "$out" "./taxtronik fibu setup external"
    assert_no_secret "$out" "$privat" "FIBU_ACTOR_PRIVATE_KEY"
    case "$fall" in
      *-kid)
        # Der oeffentliche Schluessel fuehrt den Betreiber zur hinterlegten Kennung.
        assert_contains "$out" "$oeffentlich"
        fibu_run "$env_file" 'load_env; fibu_set FIBU_ACTOR_KEY_ID "$1"' "$kid"
        fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: deploy with the restored kid failed"; }
        [[ "$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)" == "$privat" ]] || test_fail "$fall: registered private key lost" ;;
    esac
  done
  # Ausdrueckliches setup: neues Paar, mit Hinweis auf den bisherigen Schluessel.
  export SECRETS_DIR="$TMP_DIR/extern-schluessel-ohne-kid.geheim"
  fibu_isolated "$env_file" eval 'load_env; fibu_set FIBU_ACTOR_KEY_ID ""'
  privat="$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)"
  fibu_isolated "$env_file" eval 'load_env; cmd_fibu_setup external --no-start' >"$out" 2>&1 </dev/null || { cat "$out" >&2; test_fail "explicit external setup failed"; }
  [[ "$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)" != "$privat" ]] || test_fail "setup kept a key pair without kid"
  assert_contains "$out" "  kanzlei:$(env_value "$env_file" FIBU_ACTOR_KEY_ID):${DIENST[fibu.arten_kanzlei]}="
  assert_contains "$out" "gilt nicht mehr"
  # Volle Platte unter dem Protokoll: Die .env nennt schon das externe fibu, der
  # Lauf muss App und Worker noch neu starten. Im Hintergrund, damit set -e gilt.
  fibu_isolated "$env_file" cmd_fibu_setup external --no-start </dev/null >/dev/full 2>"$out" &
  wait "$!" || { cat "$out" >&2; test_fail "an unwritable message ends the external setup"; }
  pass "FP-L1-N09: deploy and update never replace or create the key pair of an external fibu, only an explicit setup does"
}

# Regel: Der Siegel-Ring wird nie ersetzt; fehlt er bei vorhandener
# Datenbank, kommt er aus der Sicherung, nicht neu.
test_seal_ring_is_never_replaced_or_silently_recreated() {
  local env_file="$TMP_DIR/ring.env" out="$TMP_DIR/ring.out" ring
  export SECRETS_DIR="$TMP_DIR/ring.geheim"
  managed_env "$env_file"
  ring="$SECRETS_DIR/siegel-schluesselring.json"
  printf '{"aktiv":"x","schluessel":{"x":"kurz"}}\n' >"$ring"
  if fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1; then
    test_fail "invalid ring accepted"
  fi
  assert_contains "$out" "Siegel-Schluesselring ist ungueltig"
  [[ "$(cat "$ring")" == '{"aktiv":"x","schluessel":{"x":"kurz"}}' ]] || test_fail "invalid ring was replaced"
  rm -f "$ring"
  if FIBU_VOLUME=da fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1; then
    test_fail "missing ring recreated although fibu data exists"
  fi
  assert_contains "$out" "Ring aus dem Full-Backup zuruecklegen"
  [[ ! -e "$ring" ]] || test_fail "a new ring was created next to existing data"
  if FIBU_VOLUME=kaputt fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1; then
    test_fail "unknown volume state treated as empty"
  fi
  [[ ! -e "$ring" ]] || test_fail "ring created despite unknown volume state"
  # Neuer Ring nur bewusst und nur, wenn er fehlt.
  if FIBU_VOLUME=da fibu_isolated "$env_file" eval 'load_env; docker() { return 1; }; cmd_fibu_rotate_siegel --neuer-ring' >"$out" 2>&1; then
    test_fail "--neuer-ring without confirmation accepted"
  fi
  FIBU_VOLUME=da fibu_isolated "$env_file" eval 'docker() { return 1; }; cmd_fibu_rotate_siegel --neuer-ring --confirm ALTE_SIEGEL_NICHT_PRUEFBAR' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "confirmed new ring failed"; }
  [[ -f "$ring" ]] || test_fail "confirmed new ring missing"
  if fibu_isolated "$env_file" eval 'docker() { return 1; }; cmd_fibu_rotate_siegel --neuer-ring --confirm ALTE_SIEGEL_NICHT_PRUEFBAR' >"$out" 2>&1; then
    test_fail "--neuer-ring replaced an existing ring"
  fi
  pass "the seal key ring is never replaced and never recreated next to existing data"
}

# Regel: rotate-siegel haengt an; jeder alte Schluessel bleibt mit seinem Wert.
test_rotate_siegel_appends_and_keeps_every_old_key() {
  local env_file="$TMP_DIR/siegel.env" ring calls="$TMP_DIR/siegel.calls" old_ids old_values new_ids
  export SECRETS_DIR="$TMP_DIR/siegel.geheim"
  managed_env "$env_file"
  ring="$SECRETS_DIR/siegel-schluesselring.json"
  old_ids="$(ring_ids "$ring")"; old_values="$(ring_values "$ring")"
  : >"$calls"
  fibu_isolated "$env_file" eval '
    compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
    docker() { [[ "$*" == *State.Running* ]] && printf true; return 0; }
    cmd_fibu_rotate_siegel' >/dev/null 2>&1 || test_fail "rotate-siegel failed"
  new_ids="$(ring_ids "$ring")"
  [[ "$new_ids" != "$old_ids" ]] || test_fail "active key did not change"
  [[ "$("$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$ring" | sed -n 2p | tr ',' '\n' | grep -c .)" == "2" ]] || \
    test_fail "ring does not hold old and new key"
  while IFS= read -r value; do
    grep -Fq -f <(printf '%s\n' "$value") "$ring" || test_fail "an old key value was lost"
  done <<<"$old_values"
  [[ "$(file_mode "$ring")" == "600" ]] || test_fail "rotated ring is not 0600"
  assert_contains "$calls" "up -d --no-deps --force-recreate fibu-worker"
  pass "rotate-siegel appends a new active key, keeps every old one and recreates fibu-worker"
}

test_material_is_validated_and_stored_privately() {
  local env_file="$TMP_DIR/material.env" out="$TMP_DIR/material.out" quelle="$TMP_DIR/material-quellen"
  export SECRETS_DIR="$TMP_DIR/material.geheim"
  managed_env "$env_file"
  mkdir -p "$quelle"
  printf '{"version":1,"mandanten":{"0b6f1c3a-1111-4222-8333-444455556666":{"apiKey":"wegwerf-api","username":"anna.muster","apiPassword":"wegwerfPw","abrufAb":"2026-01-01"}}}\n' >"$quelle/billbee.json"
  printf '{"version":1,"mandanten":{"keine-uuid":{}}}\n' >"$quelle/billbee-falsch.json"
  printf '# Kommentar\nshop-2026:%s\n' "$(printf 'ab%.0s' {1..32})" >"$quelle/hmac"
  printf 'shop-2026:abcd\n' >"$quelle/hmac-kurz"
  printf '[default]\naws_access_key_id = ATTRAPPEZUGANG000001\naws_secret_access_key = %s\n' "$BEDROCK_GEHEIM" >"$quelle/bedrock"
  printf 'aws_access_key_id = kurz\naws_secret_access_key = %s\n' "$BEDROCK_GEHEIM" >"$quelle/bedrock-falsch"
  head -c 70000 /dev/zero | tr '\0' 'a' >"$quelle/zu-gross.pem"
  ln -s "$CA_PEM" "$quelle/link.pem"
  local name datei
  for name in "billbee-zugaenge:$quelle/billbee-falsch.json" "shop-hmac-keys:$quelle/hmac-kurz" \
    "bedrock-zugang:$quelle/bedrock-falsch" "bedrock-zugang:$quelle/billbee.json" \
    "shop-server-ca:$quelle/zu-gross.pem" "shop-server-ca:$quelle/link.pem" "shop-client-key:$FIXTURES/shop.crt" \
    "shop-client-cert:$FIXTURES/shop.key" "../../etc/passwd:$CA_PEM" "siegel-schluesselring:$quelle/billbee.json" \
    "tsa-ca:$CA_PEM" "tsa-kette:$CA_PEM"; do
    datei="${name#*:}"; name="${name%%:*}"
    if fibu_run "$env_file" 'docker() { return 1; }; cmd_fibu_material "$1" "$2"' "$name" "$datei" >"$out" 2>&1; then
      test_fail "invalid material accepted: $name"
    fi
  done
  [[ "$(find "$SECRETS_DIR" -type f \( -name '*.json' -o -name '*.pem' -o -name '*.crt' -o -name '*.key' -o -name 'shop-hmac-keys' -o -name 'bedrock-zugang' \) | wc -l)" == "1" ]] || \
    test_fail "rejected material left files behind"
  for name in "billbee-zugaenge:$quelle/billbee.json" "shop-hmac-keys:$quelle/hmac" "bedrock-zugang:$quelle/bedrock" \
    "shop-client-cert:$FIXTURES/shop.crt" "shop-client-key:$FIXTURES/shop.key" "shop-server-ca:$CA_PEM"; do
    datei="${name#*:}"; name="${name%%:*}"
    fibu_run "$env_file" 'docker() { return 1; }; cmd_fibu_material "$1" "$2"' "$name" "$datei" >"$out" 2>&1 || \
      { cat "$out" >&2; test_fail "valid material rejected: $name"; }
    [[ "$(file_mode "$SECRETS_DIR/$(fibu_material_datei "$name")")" == "600" ]] || \
      test_fail "$name is not 0600"
  done
  assert_no_secret "$out" "wegwerfPw" "BillBee-Passwort"
  assert_no_secret "$out" "$BEDROCK_GEHEIM" "Bedrock-Schluessel"
  fibu_isolated "$env_file" eval 'cmd_fibu_material' >"$out" 2>&1
  assert_contains "$out" "billbee-zugaenge"
  assert_no_secret "$out" "wegwerfPw" "BillBee-Passwort"
  if fibu_isolated "$env_file" eval 'cmd_fibu_material siegel-schluesselring --entfernen' >"$out" 2>&1; then
    test_fail "required material removed"
  fi
  fibu_isolated "$env_file" eval 'docker() { return 1; }; cmd_fibu_material billbee-zugaenge --entfernen' >"$out" 2>&1 || test_fail "optional material not removable"
  [[ ! -e "$SECRETS_DIR/billbee-zugaenge.json" ]] || test_fail "billbee material still present"
  pass "material is validated per kind, stored 0600, never shown, and required parts stay"
}

# Regel (fibu FIBU-AI-READER-001): Der KI-Lesedienst ist nur mit Zugang und
# gueltigem Modell an (Region nur Geografie EU, keine globalen Profile);
# FIBU_LESEDIENST=aus schaltet ihn ab; der Wrapper gibt API und Worker denselben
# wirksamen Schalter; die Zugangsdatei erscheint in keiner Ausgabe.
test_lesedienst_is_on_only_with_complete_configuration() {
  local env_file="$TMP_DIR/lesedienst.env" out="$TMP_DIR/lesedienst.out" quelle="$TMP_DIR/lesedienst-zugang"
  local umgebung="$TMP_DIR/lesedienst.umgebung" lz stand
  export SECRETS_DIR="$TMP_DIR/lesedienst.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  lesedienst() { fibu_run "$env_file" 'load_env; eval "$1"; fibu_lesedienst_stand' "$1"; }
  stand="$(lesedienst ':')"
  [[ "$stand" == "aus Zugang fehlt"* ]] || test_fail "without material: $stand"
  printf '[default]\naws_access_key_id = ATTRAPPEZUGANG000001\naws_secret_access_key = %s\n' "$BEDROCK_GEHEIM" >"$quelle"
  fibu_run "$env_file" 'load_env; docker() { return 1; }; cmd_fibu_material bedrock-zugang "$1"' "$quelle" >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "valid bedrock material rejected"; }
  assert_no_secret "$out" "$BEDROCK_GEHEIM" "Bedrock-Schluessel"
  stand="$(lesedienst ':')"
  [[ "$stand" == "aus FIBU_BEDROCK_MODELL fehlt" ]] || test_fail "without model: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5')"
  [[ "$stand" == "an" ]] || test_fail "complete configuration: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5; FIBU_LESEDIENST=aus')"
  [[ "$stand" == "aus FIBU_LESEDIENST=aus" ]] || test_fail "switch off: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5; FIBU_LESEDIENST=ja')"
  [[ "$stand" == "aus FIBU_LESEDIENST ist weder an noch aus" ]] || test_fail "unknown switch: $stand"
  for wert in global.anthropic.claude-opus-5-5 claude-opus-5-5 us.anthropic.claude-opus-5-5; do
    stand="$(lesedienst "FIBU_BEDROCK_MODELL=$wert")"
    [[ "$stand" == "aus FIBU_BEDROCK_MODELL"* ]] || test_fail "model $wert: $stand"
  done
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=eu.anthropic.claude-opus-5-5; FIBU_BEDROCK_REGION=eu-west-1')"
  [[ "$stand" == "an" ]] || test_fail "eu profile in eu-west-1: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5; FIBU_BEDROCK_REGION=us-east-1')"
  [[ "$stand" == "aus FIBU_BEDROCK_REGION"* ]] || test_fail "non-EU region: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5; FIBU_BEDROCK_ROLLE_ARN=fibu-rolle')"
  [[ "$stand" == "aus FIBU_BEDROCK_ROLLE_ARN"* ]] || test_fail "invalid role: $stand"
  stand="$(lesedienst 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5; FIBU_BEDROCK_ZEITLIMIT_MS=100')"
  [[ "$stand" == "aus FIBU_BEDROCK_ZEITLIMIT_MS"* ]] || test_fail "invalid timeout: $stand"
  # Compose: derselbe wirksame Schalter fuer API und Worker, Zugang als Laufzeitdatei.
  printf 'FIBU_BEDROCK_MODELL=anthropic.claude-opus-5-5\n' >>"$env_file"
  : >"$umgebung"
  fibu_isolated "$env_file" eval '
    load_env
    S3_GENERATED="$TMP_DIR/lesedienst.s3"
    docker() { env >>"'"$umgebung"'"; }
    compose ps
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose ps failed"; }
  assert_contains "$out" "fibu-Lesedienst: an (AWS Bedrock, Region eu-central-1, Modell anthropic.claude-opus-5-5)"
  assert_contains "$umgebung" "FIBU_LESEDIENST_STAND=an"
  assert_contains "$umgebung" "FIBU_MIT_BEDROCK_ZUGANG=1"
  cmp -s "$lz/fibu-worker.bedrock-zugang" "$SECRETS_DIR/bedrock-zugang" || test_fail "runtime bedrock file differs"
  assert_no_secret "$out" "$BEDROCK_GEHEIM" "Bedrock-Schluessel"
  assert_no_secret "$umgebung" "$BEDROCK_GEHEIM" "Bedrock-Schluessel"
  # Abgeschaltet: Wrapper setzt aus und nennt den Grund.
  printf 'FIBU_LESEDIENST=aus\n' >>"$env_file"
  : >"$umgebung"
  fibu_isolated "$env_file" eval '
    load_env
    S3_GENERATED="$TMP_DIR/lesedienst.s3"
    docker() { env >>"'"$umgebung"'"; }
    compose ps
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose ps failed (aus)"; }
  assert_contains "$out" "fibu-Lesedienst: aus (FIBU_LESEDIENST=aus)"
  assert_contains "$umgebung" "FIBU_LESEDIENST_STAND=aus"
  # Ein deploy ruft Compose vielfach auf, jeweils in einer Subshell. Eine Meldung je Lauf reicht;
  # im naechsten Lauf oder mit geaendertem Stand kommt sie neu.
  fibu_isolated "$env_file" eval '
    _FIBU_LAUF=naechster-lauf
    load_env
    S3_GENERATED="$TMP_DIR/lesedienst.s3"
    docker() { :; }
    compose ps; compose ps; : "$(compose ps -q)"
    FIBU_LESEDIENST=an
    compose ps; compose ps
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "repeated compose calls failed"; }
  [[ "$(grep -c "fibu-Lesedienst: aus" "$out")" == 1 && "$(grep -c "fibu-Lesedienst: an" "$out")" == 1 ]] || \
    { cat "$out" >&2; test_fail "the state of the reading service is not reported once per run"; }
  # Der Merker liegt im Checkout und darf ihn nicht als geaendert erscheinen lassen.
  git -C "$REPO_ROOT" check-ignore -q --no-index .taxtronik/fibu-geheim.lesedienst-gemeldet || \
    test_fail "the marker of the reading service is not ignored by git"
  # doctor nennt den Stand, nie einen Wert der Datei.
  fibu_isolated "$env_file" eval 'load_env; _doctor_fibu_lesedienst' >"$out" 2>&1
  assert_contains "$out" "FIBU_LESEDIENST"
  assert_no_secret "$out" "$BEDROCK_GEHEIM" "Bedrock-Schluessel"
  pass "lesedienst is on only with complete configuration and never prints the access key"
}

# Regel: Je Laufzeitdatei Eigentuemer = UID/GID des lesenden Dienstes und
# Modus 0400, Verzeichnis 0700 root; Inhalt genau aus der Ablage (Verbindungen
# aus den Passwoertern); fehlendes optionales Material als leere Datei; nur
# erwartete Dateien; unveraenderte Ablage schreibt nichts neu.
test_runtime_files_have_reader_uid_mode_0400_and_exact_content() {
  local env_file="$TMP_DIR/laufzeit.env" out="$TMP_DIR/laufzeit.out" lz datei uid quelle inode
  export SECRETS_DIR="$TMP_DIR/laufzeit.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "runtime provisioning failed"; }
  [[ "$(file_mode "$lz")" == "700" ]] || test_fail "runtime dir is not 0700"
  if [[ "$(id -u)" == "0" ]]; then
    [[ "$(stat -c '%u %g' "$lz")" == "0 0" ]] || test_fail "runtime dir is not owned by root"
  fi
  while read -r datei uid quelle; do
    [[ -f "$lz/$datei" && ! -L "$lz/$datei" ]] || test_fail "$datei missing"
    [[ "$(laufzeit_besitz "$lz/$datei")" == "$uid $uid 400" ]] || \
      test_fail "$datei: $(laufzeit_besitz "$lz/$datei") instead of $uid $uid 400 ($quelle)"
  done < <(fibu_laufzeit_eintraege managed)
  [[ "$(find "$lz" -mindepth 1 | wc -l)" == "20" ]] || test_fail "unexpected entries in the runtime dir"
  # Werte ueber Prozesssubstitution vergleichen, nie als Argument.
  cmp -s "$lz/konsole.dienst-token" <(geheim_value FIBU_SERVICE_TOKEN) || test_fail "console token differs"
  cmp -s "$lz/konsole.akteur-schluessel" <(geheim_value FIBU_ACTOR_PRIVATE_KEY) || test_fail "console key differs"
  cmp -s "$lz/portal.dienst-token" <(geheim_value FIBU_PORTAL_SERVICE_TOKEN) || test_fail "portal token differs"
  cmp -s "$lz/portal.akteur-schluessel" <(geheim_value FIBU_PORTAL_ACTOR_PRIVATE_KEY) || test_fail "portal key differs"
  cmp -s "$lz/fibu-api.dienst-tokens" <(geheim_value FIBU_SERVICE_TOKENS) || test_fail "token list differs"
  cmp -s "$lz/fibu-api.akteur-schluessel" <(geheim_value FIBU_ACTOR_PUBLIC_KEYS) || test_fail "public keys differ"
  cmp -s "$lz/fibu-db.superuser-passwort" <(geheim_value FIBU_DB_SUPERUSER_PASSWORD) || test_fail "superuser password differs"
  cmp -s "$lz/fibu-migrate.owner-passwort" <(geheim_value FIBU_DB_OWNER_PASSWORD) || test_fail "owner password differs"
  cmp -s "$lz/fibu-migrate.app-passwort" <(geheim_value FIBU_DB_APP_PASSWORD) || test_fail "app password differs"
  # Die beiden Verbindungen von fibu-migrate: test_only_the_migration_step_gets_its_connection.
  cmp -s "$lz/fibu-api.db-url" <(printf 'postgresql://fibu_app:%s@fibu-db:5432/fibu' "$(geheim_value FIBU_DB_APP_PASSWORD)") || test_fail "api url"
  cmp -s "$lz/fibu-worker.db-url" "$lz/fibu-api.db-url" || test_fail "worker url"
  [[ ! -e "$lz/fibu-worker.tsa-ca" && ! -e "$lz/fibu-worker.tsa-kette" ]] || test_fail "TSA runtime files provided (E13)"
  cmp -s "$lz/fibu-worker.siegel-schluesselring" "$SECRETS_DIR/siegel-schluesselring.json" || test_fail "ring differs"
  [[ ! -s "$lz/fibu-worker.shop-server-ca" && ! -s "$lz/fibu-worker.billbee-zugaenge" ]] || test_fail "absent material is not empty"
  # Unveraenderte Ablage: kein neuer Lauf (Verzeichnis bleibt dasselbe).
  inode="$(stat -c '%i' "$lz")"
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed' >"$out" 2>&1
  [[ "$(stat -c '%i' "$lz")" == "$inode" ]] || test_fail "unchanged store rewrote the runtime files"
  # Neues Material: neue Dateien, Merker gesetzt, kein Zwischenverzeichnis bleibt.
  printf 'shop-2026:%s\n' "$(printf 'ab%.0s' {1..32})" >"$TMP_DIR/laufzeit-hmac"
  fibu_isolated "$env_file" eval 'load_env; docker() { return 1; }; cmd_fibu_material shop-hmac-keys "$TMP_DIR/laufzeit-hmac"' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "material not stored"; }
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed; fibu_mit_merker_setzen; printf "MERKER [%s]\n" "$FIBU_MIT_SHOP_HMAC_KEYS"' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "re-provisioning failed"; }
  assert_contains "$out" "MERKER [1]"
  cmp -s "$lz/fibu-worker.shop-hmac-keys" "$SECRETS_DIR/shop-hmac-keys" || test_fail "new material not provided"
  [[ -z "$(find "${lz%/*}" -maxdepth 1 -name '.fibu-laufzeit*')" ]] || test_fail "staging dir left behind"
  assert_env_ohne_geheimnisse "$env_file"
  # Lockere Rechte der Ablage zieht jedes Laden nach.
  chmod 0755 "$SECRETS_DIR"; chmod 0644 "$SECRETS_DIR/dienst-token"
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden' >"$out" 2>&1 || test_fail "loading the store failed"
  [[ "$(file_mode "$SECRETS_DIR")" == "700" && "$(file_mode "$SECRETS_DIR/dienst-token")" == "600" ]] || \
    test_fail "loose permissions of the store were not hardened"
  pass "runtime files: reader UID and 0400 each, root 0700 dir, exact content, absent material empty, rewritten only on change"
}

test_external_setup_needs_https_origin_and_prints_public_key_only() {
  local env_file="$TMP_DIR/external.env" out="$TMP_DIR/external.out" token
  export SECRETS_DIR="$TMP_DIR/external.geheim"
  fibu_base_env "$env_file"
  token="wegwerfExternToken0123456789ABCDEFGHIJ"
  printf 'FIBU_SERVICE_TOKEN=%s\n' "$token" >>"$env_file"
  for url in "http://fibu.example.test" "https://fibu.example.test/pfad" "https://user:pw@fibu.example.test" "http://fibu-api:3300"; do
    if fibu_run "$env_file" 'load_env; FIBU_URL="$1"; dienst_configure_external fibu' "$url" >"$out" 2>&1 </dev/null; then
      test_fail "external URL accepted: $url"
    fi
  done
  fibu_isolated "$env_file" eval 'load_env; FIBU_URL=https://fibu.example.test:8443; dienst_configure_external fibu' >"$out" 2>&1 </dev/null || \
    { cat "$out" >&2; test_fail "external setup failed"; }
  assert_key_equals "$env_file" FIBU_DEPLOYMENT external
  assert_key_equals "$env_file" FIBU_URL "https://fibu.example.test:8443"
  assert_key_equals "$env_file" FIBU_SERVICE_TOKENS ""
  assert_contains "$out" "  kanzlei:$(env_value "$env_file" FIBU_ACTOR_KEY_ID):${DIENST[fibu.arten_kanzlei]}=MCowBQYDK2VwAyEA"
  assert_no_secret "$out" "$token" "Token"
  assert_no_secret "$out" "$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)" "privater Schluessel"
  [[ ! -e "$SECRETS_DIR/siegel-schluesselring.json" ]] || test_fail "external mode created a seal ring"
  # Das Token aus der .env (wie es der Betreiber eintrug) liegt jetzt nur in der Ablage.
  [[ "$(geheim_value FIBU_SERVICE_TOKEN)" == "$token" ]] || test_fail "external token not stored in the store"
  assert_env_ohne_geheimnisse "$env_file"
  pass "external setup needs an https origin, keeps the token and prints only the public key"
}

# Regel: kein Geheimnis in Kommandozeilen (Prozessliste), Ausgaben oder Zustand.
test_setup_and_rotation_never_expose_secrets() {
  local env_file="$TMP_DIR/argv.env" spies="$TMP_DIR/argv-spies" log="$TMP_DIR/argv.log"
  local out="$TMP_DIR/argv.out" calls="$TMP_DIR/argv.calls" key value snapshot
  export SECRETS_DIR="$TMP_DIR/argv.geheim"
  fibu_base_env "$env_file"
  : >"$log"; : >"$calls"
  install_argv_spies "$spies" "$log" openssl node base64 tr sha256sum cut grep sed cat mv chmod mktemp head date rm cp stat wc
  ROTATION_STATE="$TMP_DIR/argv.rotation" INSTALL_STATE="$TMP_DIR/argv.state" \
  fibu_isolated "$env_file" eval '
    PATH="'"$spies"':$PATH"
    compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
    docker() { printf "docker %s\n" "$*" >>"'"$calls"'"; [[ "$*" == *State.Running* ]] && printf true; return 0; }
    smoke_app() { :; }
    smoke_portal() { :; }
    FAKE_NOW=1700000000
    tcms_now() { printf "%s" "$FAKE_NOW"; }
    tcms_sleep() { FAKE_NOW=$(( FAKE_NOW + $1 )); }
    load_env
    fibu_configure_managed
    cp -r "$FIBU_SECRETS_DIR" "$ENVFILE.geheim-nach-setup"
    cp "$FIBU_SECRETS_DIR/siegel-schluesselring.json" "$ENVFILE.ring-alt"
    cmd_fibu_rotate token
    cmd_fibu_rotate key
    cmd_fibu_rotate token --aufrufer portal
    cmd_fibu_rotate key --aufrufer portal
    cmd_fibu_rotate_siegel
    cmd_fibu_status
    _DOCTOR_ERRS=0; _DOCTOR_WARNS=0; _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; _doctor_fibu
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "setup/rotation failed"; }
  [[ -s "$log" ]] || test_fail "argv spies were not used"
  assert_contains "$log" "openssl genpkey -algorithm ed25519"
  assert_env_ohne_geheimnisse "$env_file"
  for snapshot in "$env_file.geheim-nach-setup" "$SECRETS_DIR"; do
    for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD \
      FIBU_SERVICE_TOKEN FIBU_ACTOR_PRIVATE_KEY FIBU_PORTAL_SERVICE_TOKEN FIBU_PORTAL_ACTOR_PRIVATE_KEY; do
      value="$(SECRETS_DIR="$snapshot" geheim_value "$key")"
      [[ -n "$value" ]] || test_fail "$key missing after setup"
      assert_no_secret "$log" "$value" "$key"
      assert_no_secret "$calls" "$value" "$key"
      assert_no_secret "$out" "$value" "$key"
    done
  done
  for snapshot in "$env_file.ring-alt" "$SECRETS_DIR/siegel-schluesselring.json"; do
    while IFS= read -r value; do
      assert_no_secret "$log" "$value" "Siegel-Schluessel"
      assert_no_secret "$out" "$value" "Siegel-Schluessel"
      assert_no_secret "$calls" "$value" "Siegel-Schluessel"
    done < <(ring_values "$snapshot")
  done
  pass "setup, rotations, status and doctor keep every fibu secret out of command lines and output"
}

# Compose-Attrappe fuer Rotationen: protokolliert je Neustart nur Kennungen.
rotation_stubs() {
  cat <<'STUBS'
compose() {
  local args="$*" ids="" entry
  local -a entries
  if [[ "$args" == *"fibu-api"* ]]; then
    IFS=',' read -r -a entries <<<"$FIBU_SERVICE_TOKENS"
    for entry in "${entries[@]}"; do ids+="${entry%%:*}:$(tcms_token_id "${entry#*:}") "; done
    printf 'API t=%s tokens=%s kids=%s\n' "$FAKE_NOW" "$ids" "$(tcms_kids_of_list "$FIBU_ACTOR_PUBLIC_KEYS")" >>"$CALLS"
    [[ -z "${FAIL_API_ONCE:-}" || -e "$FAIL_API_ONCE" ]] || { : >"$FAIL_API_ONCE"; return 1; }
  elif [[ "$args" == *"app worker"* ]]; then
    printf 'WRITERS t=%s token=%s kid=%s\n' "$FAKE_NOW" "$(tcms_token_id "$FIBU_SERVICE_TOKEN")" "$FIBU_ACTOR_KEY_ID" >>"$CALLS"
    [[ -z "${FAIL_WRITERS_ONCE:-}" || -e "$FAIL_WRITERS_ONCE" ]] || { : >"$FAIL_WRITERS_ONCE"; return 1; }
  elif [[ "$args" == *" portal" ]]; then
    printf 'PORTAL t=%s token=%s kid=%s\n' "$FAKE_NOW" "$(tcms_token_id "$FIBU_PORTAL_SERVICE_TOKEN")" "$FIBU_PORTAL_ACTOR_KEY_ID" >>"$CALLS"
  fi
  return 0
}
docker() { [[ "$*" != "ps "*taxtronik-portal* ]] || printf laeuft; }
smoke_app() { :; }
smoke_portal() { :; }
tcms_now() { printf '%s' "$FAKE_NOW"; }
tcms_sleep() {
  FAKE_NOW=$(( FAKE_NOW + $1 ))
  printf '%s' "$FAKE_NOW" >"$CLOCK"
  if [[ -n "${ABORT_AFTER:-}" ]] && (( FAKE_NOW >= ABORT_AFTER )); then exit 130; fi
}
STUBS
}

run_rotation() {
  local env_file="$1" kind="$2"
  fibu_isolated "$env_file" eval "$(rotation_stubs)"$'\n'"${ROTATION_VORSPANN:-}"'
    FAKE_NOW="$(cat "$CLOCK")"
    cmd_fibu_rotate '"$kind"
}

# Regel: Ueberlappung. fibu-api kennt alt+neu, bevor app/worker umstellen; der
# alte Eintrag verschwindet erst danach (Schluessel: >= 300 s spaeter).
test_token_rotation_overlaps_and_retires_the_old_token() {
  local env_file="$TMP_DIR/rot-token.env" old new old_id new_id portal_id
  export CALLS="$TMP_DIR/rot-token.calls" CLOCK="$TMP_DIR/rot-token.clock"
  export ROTATION_STATE="$TMP_DIR/rot-token.rotation" SECRETS_DIR="$TMP_DIR/rot-token.geheim"
  managed_env "$env_file"; : >"$CALLS"; printf '1700000000' >"$CLOCK"
  old="$(env_value "$env_file" FIBU_SERVICE_TOKEN)"
  run_rotation "$env_file" token >/dev/null 2>&1 || test_fail "token rotation failed"
  new="$(env_value "$env_file" FIBU_SERVICE_TOKEN)"
  if [[ "$new" == "$old" ]] || ! tcms_valid_token "$new"; then test_fail "token was not replaced by a valid token"; fi
  old_id="$(tcms_token_id "$old")"; new_id="$(tcms_token_id "$new")"
  portal_id="$(tcms_token_id "$(env_value "$env_file" FIBU_PORTAL_SERVICE_TOKEN)")"
  [[ "$(grep -c '' "$CALLS")" == "3" ]] || { cat "$CALLS" >&2; test_fail "expected api, writers, api"; }
  [[ "$(sed -n 1p "$CALLS")" == "API t=1700000000 tokens=kanzlei:$old_id kanzlei:$new_id portal:$portal_id  kids="* ]] || test_fail "api did not get old+new first"
  [[ "$(sed -n 2p "$CALLS")" == "WRITERS t=1700000000 token=$new_id "* ]] || test_fail "writers did not switch second"
  [[ "$(sed -n 3p "$CALLS")" == "API t=1700000000 tokens=kanzlei:$new_id portal:$portal_id  kids="* ]] || test_fail "old token not retired last"
  assert_listen "$env_file" neu
  assert_key_equals "$env_file" FIBU_SERVICE_TOKEN_NEXT ""
  [[ ! -e "$ROTATION_STATE" ]] || test_fail "rotation state left behind"
  pass "token rotation: fibu-api accepts old+new, writers switch, then the old token is removed"
}

test_key_rotation_waits_five_minutes_and_resumes() {
  local env_file="$TMP_DIR/rot-key.env" old_kid new_kid switched removed state_text value
  export CALLS="$TMP_DIR/rot-key.calls" CLOCK="$TMP_DIR/rot-key.clock"
  export ROTATION_STATE="$TMP_DIR/rot-key.rotation" SECRETS_DIR="$TMP_DIR/rot-key.geheim"
  managed_env "$env_file"; : >"$CALLS"; printf '1700000000' >"$CLOCK"
  old_kid="$(env_value "$env_file" FIBU_ACTOR_KEY_ID)"
  # Abbruch waehrend der Wartezeit (Strg-C nach 120 s): Zustand switched, 0600, ohne Geheimnisse.
  if ABORT_AFTER=1700000120 run_rotation "$env_file" key >/dev/null 2>&1; then
    test_fail "interrupted wait reported success"
  fi
  grep -q '^phase=switched$' "$ROTATION_STATE" || test_fail "state is not 'switched' after the interrupted wait"
  [[ "$(file_mode "$ROTATION_STATE")" == "600" ]] || test_fail "rotation state is not 0600"
  state_text="$(cat "$ROTATION_STATE")"
  for value in "$(env_value "$env_file" FIBU_ACTOR_PRIVATE_KEY)" "$(env_value "$env_file" FIBU_SERVICE_TOKEN)"; do
    [[ -n "$value" && "$state_text" != *"$value"* ]] || test_fail "rotation state contains a secret"
  done
  [[ "$(kanzlei_schluessel "$env_file")" == *,* ]] || test_fail "old key removed during the interrupted wait"
  new_kid="$(env_value "$env_file" FIBU_ACTOR_KEY_ID)"
  run_rotation "$env_file" key >/dev/null 2>&1 || test_fail "resumed rotation failed"
  [[ "$(env_value "$env_file" FIBU_ACTOR_KEY_ID)" == "$new_kid" && "$new_kid" != "$old_kid" ]] || test_fail "resume changed the new kid"
  [[ "$(sed -n 1p "$CALLS")" == "API "*"kids=kanzlei:$old_kid:KANZLEI+PRUEFER+SYSTEM, kanzlei:$new_kid:KANZLEI+PRUEFER+SYSTEM, portal:"*":MANDANT" ]] || { cat "$CALLS" >&2; test_fail "api did not get both keys first"; }
  [[ "$(sed -n 2p "$CALLS")" == "WRITERS "*"kid=$new_kid" ]] || test_fail "writers did not switch to the new key"
  [[ "$(tail -n1 "$CALLS")" == "API "*"kids=kanzlei:$new_kid:KANZLEI+PRUEFER+SYSTEM, portal:"*":MANDANT" ]] || test_fail "old key not removed last"
  switched="$(sed -n 2p "$CALLS" | sed -E 's/^WRITERS t=([0-9]+).*/\1/')"
  removed="$(tail -n1 "$CALLS" | sed -E 's/^API t=([0-9]+).*/\1/')"
  (( removed - switched >= 300 )) || test_fail "old key removed after $(( removed - switched )) s (< 300)"
  assert_vertrag "$env_file"
  assert_key_equals "$env_file" FIBU_ACTOR_PRIVATE_KEY_NEXT ""
  [[ ! -e "$ROTATION_STATE" ]] || test_fail "rotation state left behind"
  # Eine andere Rotation wartet, bis die laufende abgeschlossen ist.
  if FAIL_API_ONCE="$TMP_DIR/rot-key.api-failed" run_rotation "$env_file" token >/dev/null 2>&1; then
    test_fail "token rotation continued although fibu-api did not become healthy"
  fi
  if run_rotation "$env_file" key >"$TMP_DIR/rot-key.out" 2>&1; then
    test_fail "a key rotation started while a token rotation was unfinished"
  fi
  assert_contains "$TMP_DIR/rot-key.out" "Eine fibu-Rotation (token, kanzlei) ist nicht abgeschlossen"
  run_rotation "$env_file" token >/dev/null 2>&1 || test_fail "token rotation did not resume"
  pass "key rotation keeps the old public key >= 300 s after the switch and resumes after interruptions"
}

# ---------------------------------------------------------------------------
# Abschalten und doctor
# ---------------------------------------------------------------------------
test_disable_keeps_volume_ring_and_passwords_and_restarts_writers_first() {
  local env_file="$TMP_DIR/disable.env" calls="$TMP_DIR/disable.calls" key
  export SECRETS_DIR="$TMP_DIR/disable.geheim" INSTALL_STATE="$TMP_DIR/disable.state"
  managed_env "$env_file"
  : >"$INSTALL_STATE"
  printf '%s\n%s\n%s\n' "$(dienst_crontab_anfang fibu)" "45 1 * * * x" "$(dienst_crontab_ende fibu)" >"$TMP_DIR/disable.crontab"
  : >"$calls"
  FAKE_CRONTAB="$TMP_DIR/disable.crontab" fibu_isolated "$env_file" eval '
    compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
    docker() { printf "docker %s\n" "$*" >>"'"$calls"'"; [[ "$*" != "ps "*taxtronik-portal* ]] || printf laeuft; }
    smoke_app() { :; }
    smoke_portal() { :; }
    load_env; cmd_fibu_disable' >/dev/null 2>&1 || test_fail "disable failed"
  assert_key_equals "$env_file" FIBU_DEPLOYMENT disabled
  for key in FIBU_URL FIBU_SERVICE_TOKEN FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_KEY_ID FIBU_SERVICE_TOKENS FIBU_ACTOR_PUBLIC_KEYS; do
    assert_key_equals "$env_file" "$key" ""
  done
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD; do
    [[ -n "$(env_value "$env_file" "$key")" ]] || test_fail "$key was cleared"
  done
  [[ -s "$SECRETS_DIR/siegel-schluesselring.json" ]] || test_fail "disable removed the seal ring"
  assert_before "$calls" "compose up -d --no-deps --force-recreate --wait --wait-timeout 300 app worker" "docker stop --time 60 taxtronik-fibu-worker"
  assert_contains "$calls" "docker network rm taxtronik-fibu-egress"
  assert_not_contains "$calls" "volume rm"
  [[ ! -s "$TMP_DIR/disable.crontab" ]] || test_fail "fibu backup schedule not removed"
  pass "disable restarts the writers first and keeps volume, passwords and the seal ring"
}

# Nachpruefung FP-L1-N02: `fibu disable` auf voller Platte leerte die .env und
# meldete Erfolg. Echte Schreibfehler des Kernels (ulimit -f in KiB, EFBIG) fuer
# jede Datei, die fibu ersetzt: nichts passt bzw. nur der Anfang.
test_write_errors_never_replace_fibu_files() {
  local env_file="$TMP_DIR/schreibfehler.env" out="$TMP_DIR/schreibfehler.out" fall datei grenze code i rc
  export SECRETS_DIR="$TMP_DIR/schreibfehler.geheim" ROTATION_STATE="$TMP_DIR/schreibfehler.rotation"
  managed_env "$env_file"
  fibu_isolated "$env_file" eval 'fibu_siegel_ring_schreiben neu
    dienst_rotation_schritt fibu beginnen token a b 1700000000'
  cp "$SECRETS_DIR/siegel-schluesselring.json" "$TMP_DIR/schreibfehler.ring"
  fibu_isolated "$env_file" eval 'fibu_siegel_ring_schreiben rotieren'
  # Altstand in der .env, darunter mehr als 4 KiB: Der Umzug entfernt die Zeile.
  printf 'FIBU_SERVICE_TOKEN=altstand\n' >>"$env_file"
  for i in {1..150}; do printf 'MUSTER_%s=wegwerf-%s-0123456789\n' "$i" "$i"; done >>"$env_file"
  # <datei>|<KiB>|<befehl>
  while IFS='|' read -r datei grenze code; do
    fall="$code ($grenze KiB)"
    cp "$datei" "$datei.vorher"
    rc=0
    { fibu_isolated "$env_file" eval "trap '' XFSZ; ulimit -f $grenze; $code" 2>&1 || exit; } | cat >"$out" || rc=$?
    cmp -s "$datei" "$datei.vorher" || test_fail "a write error damaged $(basename "$datei"): $fall"
    (( rc != 0 )) || test_fail "a write error was reported as success: $fall"
    ! compgen -G "$datei.tmp.*" >/dev/null || test_fail "a partial $(basename "$datei") is left behind: $fall"
    rm -f "$datei.vorher"
  done <<EOF
$env_file|0|fibu_env_zeile_entfernen FIBU_SERVICE_TOKEN
$env_file|4|fibu_env_zeile_entfernen FIBU_SERVICE_TOKEN
$SECRETS_DIR/dienst-token|0|fibu_geheimnis_schreiben FIBU_SERVICE_TOKEN neuer-wert
$ROTATION_STATE|0|dienst_rotation_schritt fibu weiter dienst published 1700000000
$SECRETS_DIR/siegel-schluesselring.json|0|fibu_siegel_ring_schreiben rotieren
$SECRETS_DIR/siegel-schluesselring.json|0|fibu_material_speichern siegel-schluesselring $TMP_DIR/schreibfehler.ring
$env_file|0|compose() { :; }; docker() { :; }; smoke_app() { :; }; smoke_portal() { :; }; fibu_sperren() { :; }; cmd_fibu_disable
EOF
  pass "a write error never replaces .env, store, seal ring or rotation state of fibu"
}

# Nachpruefung FP-L1-N02: Wie bei set_env verlor eine als ANSI gespeicherte .env
# nach `\<Umlaut>\` alle folgenden Zeilen, wenn der Umzug eine Zeile entfernte.
test_moving_a_secret_keeps_every_line_of_a_latin1_env() {
  local env_file="$TMP_DIR/latin1.env" loc
  export SECRETS_DIR="$TMP_DIR/latin1.geheim"
  for loc in C C.UTF-8; do
    printf 'ERSTE=1\nFIBU_SERVICE_TOKEN=altstand\nPFAD=C:\\\334\\Ablage\nLETZTE=ja\n' >"$env_file"
    ( export LC_ALL="$loc"; fibu_isolated "$env_file" eval 'fibu_env_zeile_entfernen FIBU_SERVICE_TOKEN' )
    cmp -s "$env_file" <(printf 'ERSTE=1\nPFAD=C:\\\334\\Ablage\nLETZTE=ja\n') || \
      { od -c "$env_file" >&2; test_fail "$loc: moving a secret damages a Latin-1 .env"; }
  done
  pass "moving a secret out of .env keeps every line of a Latin-1 .env"
}

doctor_rows() {
  local env_file="$1" out="$2"
  shift 2
  fibu_isolated "$env_file" eval '
    load_env
    '"$*"'
    _DOCTOR_ERRS=0; _DOCTOR_WARNS=0
    _doctor_fibu
    printf "ERRS=%s WARNS=%s\n" "$_DOCTOR_ERRS" "$_DOCTOR_WARNS"
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "doctor failed"; }
}

test_doctor_checks_modes_material_and_never_prints_values() {
  local env_file="$TMP_DIR/doctor.env" out="$TMP_DIR/doctor.out" key
  export SECRETS_DIR="$TMP_DIR/doctor.geheim"
  managed_env "$env_file"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
  assert_contains "$out" "ERRS=0"
  assert_contains "$out" "FIBU_SIEGEL_RING"
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD FIBU_SERVICE_TOKEN FIBU_ACTOR_PRIVATE_KEY; do
    assert_no_secret "$out" "$(env_value "$env_file" "$key")" "$key"
  done
  # Fehlender Siegel-Ring ist blockierend; eine alte FIBU_TSA_URL hat seit E13
  # keine Bedeutung und erscheint in keiner Zeile.
  mv "$SECRETS_DIR/siegel-schluesselring.json" "$TMP_DIR/doctor-ring.json"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; FIBU_TSA_URL=http://tsa.example.test'
  assert_contains "$out" "FIBU_SIEGEL_SCHLUESSELRING"
  assert_not_contains "$out" "FIBU_TSA"
  [[ "$(grep -o 'ERRS=[0-9]*' "$out")" == "ERRS=1" ]] || { cat "$out" >&2; test_fail "expected one blocking finding"; }
  mv "$TMP_DIR/doctor-ring.json" "$SECRETS_DIR/siegel-schluesselring.json"
  # Gleiches Token wie das Tax-CMS ist blockierend.
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; fibu_geheimnisse_laden; TCMS_SERVICE_TOKEN="$FIBU_SERVICE_TOKEN"'
  assert_contains "$out" "gleicht TCMS_SERVICE_TOKEN"
  # Shop-URL ohne Material ist blockierend.
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; FIBU_SHOP_FEED_URL=https://shop.example.test'
  assert_contains "$out" "FIBU_SHOP_CLIENT_CERT"
  # disabled mit Zugangsresten.
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; FIBU_DEPLOYMENT=disabled'
  assert_contains "$out" "bei disabled muessen die fibu-Zugangswerte leer sein"
  # external ohne https.
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; FIBU_DEPLOYMENT=external; FIBU_URL=http://fibu.example.test'
  assert_contains "$out" "externes fibu braucht https://host[:port] ohne Pfad"
  pass "doctor checks mode, credentials and material per mode without printing any value"
}

# Attrappe fuer docker im laufenden Betrieb (Container, Netze, Siegel).
live_docker_stub() {
  cat <<'STUB'
docker() {
  local last="${!#}"
  case "$1" in
    inspect)
      case "$3" in
        *Health*)
          case "$last" in
            taxtronik-fibu-migrate) ;;
            taxtronik-fibu-worker) printf '%s' "${WORKER_HEALTH:-healthy}" ;;
            *) printf 'healthy' ;;
          esac ;;
        *ExitCode*) printf 'exited 0' ;;
        *Networks*)
          case "$last" in
            taxtronik-fibu-db) printf 'taxtronik-fibu-backend ' ;;
            taxtronik-fibu-api) printf 'taxtronik-fibu-backend taxtronik-fibu-frontend ' ;;
            taxtronik-fibu-worker) printf '%s' "${WORKER_NETZE:-taxtronik-fibu-backend taxtronik-fibu-egress }" ;;
            taxtronik-app|taxtronik-worker) printf '%s' "${APP_NETZE:-taxtronik taxtronik-fibu-frontend }" ;;
            taxtronik-portal) printf '%s' "${PORTAL_NETZE:-taxtronik-portal-daten taxtronik-fibu-portal }" ;;
          esac ;;
        *Running*) printf 'true' ;;
      esac ;;
    network)
      case "$last" in
        taxtronik-fibu-egress) printf 'false' ;;
        *) printf 'true' ;;
      esac ;;
    exec)
      case "$last" in
        *pg_database*string_agg*|*string_agg*pg_database*) printf '%s\n' "${DB_RESTE:-}" ;;
        *pg_database*) printf '%s\n' "${DB_VORHANDEN:-t}" ;;
        *_prisma_migrations*) printf '%s\n' "${DB_SCHEMA:-t}" ;;
        *pg_class*) printf 'f\n' ;;
        *to_regclass*) printf '%s\n' "${DB_SIEGELTABELLEN:-t}" ;;
        *string_agg*) printf '%s\n' "${SIEGEL_IDS:-}" ;;
        *count*) printf '%s\n' "${OHNE_STEMPEL:-0}" ;;
      esac ;;
  esac
  return 0
}
STUB
}

# Regel: Netztrennung und pruefbare Siegel auch im laufenden Betrieb.
test_doctor_live_checks_networks_and_seal_keys() {
  local env_file="$TMP_DIR/live.env" out="$TMP_DIR/live.out" aktiv
  export SECRETS_DIR="$TMP_DIR/live.geheim"
  managed_env "$env_file"
  aktiv="$("$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$SECRETS_DIR/siegel-schluesselring.json" | head -n1)"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); SIEGEL_IDS=$aktiv"
  assert_contains "$out" "FIBU_NETZ_app"
  # Das Portal erreicht fibu-api ueber sein eigenes Netz, nie ueber das der Kanzlei.
  assert_contains "$out" "OK       FIBU_NETZ_portal       nur Portal-Netz"
  assert_contains "$out" "laeuft (ohne Neustart)"
  assert_contains "$out" "Schluessel-IDs der Siegel im Ring"
  assert_not_contains "$out" "FEHLT"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); SIEGEL_IDS=siegel-alt,$aktiv; OHNE_STEMPEL=0"
  assert_contains "$out" "Schluessel-IDs siegel-alt der Siegel fehlen im Ring"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); SIEGEL_IDS=$aktiv; OHNE_STEMPEL=3"
  assert_contains "$out" "3 Siegel ohne RFC-3161-Zeitstempel"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); APP_NETZE='taxtronik taxtronik-fibu-backend '"
  assert_contains "$out" "haengt im fibu-Backend- oder Ausgangsnetz"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); PORTAL_NETZE='taxtronik-fibu-portal taxtronik-fibu-frontend '"
  assert_contains "$out" "FEHLT    FIBU_NETZ_portal       haengt im fibu-frontend der Kanzlei"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); PORTAL_NETZE='taxtronik-portal-daten '"
  assert_contains "$out" "WARN     FIBU_NETZ_portal       nicht im fibu-portal; Neustart noetig"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); WORKER_NETZE='taxtronik-fibu-backend taxtronik-fibu-egress taxtronik-fibu-frontend '"
  assert_contains "$out" "fibu-worker haengt im Frontend-Netz der Konsole"
  # Vertragsstand aus der Ausgabe des Healthchecks von fibu-api, auch in status.
  local mit_stand='
    eval "docker_live() $(declare -f docker | tail -n +2)"
    docker() {
      if [[ "$*" == *State.Health.Log*fibu-api ]]; then printf "vertragsstand=%s\n" "$STAND"; else docker_live "$@"; fi
    }' stand
  stand="$(sed -n 's/^ *"stand": *"\([0-9a-f]*\)".*/\1/p' "$ROOT/packages/fibu-contract/vertragsstand.json")"
  STAND="$stand" doctor_rows "$env_file" "$out" "$(live_docker_stub); $mit_stand; SIEGEL_IDS=$aktiv"
  grep -Eq "OK +FIBU_VERTRAG +gleicher Stand wie die Konsole \\(${stand:0:12}" "$out" || { cat "$out" >&2; test_fail "same contract state not reported"; }
  STAND="$(printf 'f%.0s' {1..64})" doctor_rows "$env_file" "$out" "$(live_docker_stub); $mit_stand; SIEGEL_IDS=$aktiv"
  grep -Eq 'WARN +FIBU_VERTRAG +Konsole ist aelter als fibu' "$out" || { cat "$out" >&2; test_fail "older console not reported"; }
  STAND="" doctor_rows "$env_file" "$out" "$(live_docker_stub); $mit_stand; SIEGEL_IDS=$aktiv"
  grep -Eq 'WARN +FIBU_VERTRAG +fibu ist aelter als die Konsole' "$out" || { cat "$out" >&2; test_fail "older fibu not reported"; }
  STAND="$stand" fibu_run "$env_file" "$(live_docker_stub); $mit_stand; SIEGEL_IDS=$aktiv; cmd_fibu_status" >"$out" 2>&1 || { cat "$out" >&2; test_fail "status failed"; }
  assert_contains "$out" "Vertragsstand    : gleicher Stand wie die Konsole"
  pass "doctor reports wrong network membership, unverifiable seals, missing timestamps and the older side of the contract"
}

# FP-L1-N02: Eine fehlende oder leere Datenbank und fehlende Siegeltabellen
# sind Fehler, nie "FIBU_SIEGEL OK"; Reste einer Wiederherstellung nennt doctor.
test_doctor_live_reports_missing_or_empty_database() {
  local env_file="$TMP_DIR/live-db.env" out="$TMP_DIR/live-db.out" lage
  export SECRETS_DIR="$TMP_DIR/live-db.geheim"
  managed_env "$env_file"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); DB_SCHEMA=f; DB_SIEGELTABELLEN=f"
  grep -Eq 'FEHLT +FIBU_DATENBANK .*ohne Tabellen' "$out" || { cat "$out" >&2; test_fail "empty fibu database is not reported as FEHLT"; }
  assert_not_contains "$out" "Schluessel-IDs der Siegel im Ring"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); DB_VORHANDEN=f"
  grep -Eq 'FEHLT +FIBU_DATENBANK .*fehlt' "$out" || { cat "$out" >&2; test_fail "missing fibu database is not reported as FEHLT"; }
  doctor_rows "$env_file" "$out" "$(live_docker_stub); DB_SIEGELTABELLEN=f"
  grep -Eq 'FEHLT +FIBU_SIEGEL .*Siegeltabellen' "$out" || { cat "$out" >&2; test_fail "missing seal tables are not reported as FEHLT"; }
  doctor_rows "$env_file" "$out" "$(live_docker_stub); DB_RESTE='fibu_ungesichert_20260101t000000'"
  grep -Eq 'WARN +FIBU_DATENBANK_REST .*fibu_ungesichert_20260101t000000' "$out" || { cat "$out" >&2; test_fail "leftover database is not reported"; }
  assert_contains "$out" "ERRS=0"
  # Daten unter anderem Projektnamen neben dem eigenen, leeren Volume: doctor riet
  # zu deploy oder Restore und nannte das Volume mit den Buechern nicht.
  for lage in DB_VORHANDEN=f DB_SCHEMA=f; do
    # shellcheck disable=SC2016 # Expansion erst in doctor_rows
    FIBU_VOLUME=echt doctor_rows "$env_file" "$out" "$(live_docker_stub); $lage; DB_SIEGELTABELLEN=f"'
      eval "docker_live() $(declare -f docker | tail -n +2)"
      docker() {
        [[ "$1 $2" != "volume ls" ]] || { printf "%s fibu-db-data\n" compose_fibu-db-data kanzlei_fibu-db-data; return 0; }
        docker_live "$@"
      }'
    grep -E 'FEHLT +FIBU_DATENBANK ' "$out" | grep -F "fibu-Daten liegen im Volume kanzlei_fibu-db-data, Compose verwendet aber compose_fibu-db-data" | \
      grep -Eqv 'taxtronik (deploy|fibu restore)' || { cat "$out" >&2; test_fail "$lage: doctor does not name the volume that holds the data"; }
  done
  pass "FP-L1-N02: doctor reports a missing or empty fibu database, data under another project name, missing seal tables and leftover databases"
}

# ---------------------------------------------------------------------------
# Lebenszyklus, deploy und rollback
# ---------------------------------------------------------------------------
# FP-L1-N02, FIBU-DIENST-001: Nach einem Datenverlust lehnt deploy die leere
# Datenbank ab. Danach begann `compose restart fibu-db` leere Buecher, weil
# fibu-migrate mitlief, und die Rotation verdraengte die guten Dumps. Die
# Verbindung von fibu-migrate gibt es deshalb nur im Migrationsschritt der CLI,
# der den ersten Start vorher klaert; jeder Start von Hand findet leere Dateien.
test_only_the_migration_step_gets_its_connection() {
  local env_file="$TMP_DIR/nur-migrate.env" out="$TMP_DIR/nur-migrate.out" gesehen="$TMP_DIR/nur-migrate.gesehen" fall stub
  local lz="$TMP_DIR/nur-migrate.geheim.betrieb/fibu-laufzeit"
  export SECRETS_DIR="$TMP_DIR/nur-migrate.geheim"
  managed_env "$env_file"
  # Beim Aufruf von docker compose festhalten, was ein Container jetzt einbaende.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/nur-migrate.s3"
    assert_writer_start_authorized() { :; }; reconcile_n8n_encryption_key_from_volume() { :; }
    docker() {
      case "$*" in "wait "*) printf 0 ;; esac
      [[ "$1" != compose ]] || cp -- "$LZ/fibu-migrate.superuser-url" "$LZ/fibu-migrate.owner-url" "$LZ/fibu-api.db-url" "$GESEHEN/"
    }
    load_env; eval "$1"'
  for fall in 'compose restart fibu-db' 'compose --profile fibu restart' 'compose --profile fibu up -d' 'COMPOSE_PROFILES="*" compose up -d' \
    'compose restart fibu-migrate' 'compose --profile fibu up -d --no-deps fibu-migrate' 'compose --profile fibu-migrate up -dt 5' \
    'compose run --rm fibu-migrate' 'compose run -t fibu-migrate' 'compose --profile fibu run --rm -it --user 0 fibu-migrate sh'; do
    # Wie nach einem Migrationsschritt, der die Dateien gefuellt zurueckliess.
    fibu_run "$env_file" 'load_env; fibu_geheimnisse_laden; _TAXTRONIK_INTERNAL_FIBU_MIGRATE=1 fibu_laufzeit_bereitstellen managed' >"$out" 2>&1
    rm -rf -- "$gesehen"; mkdir -- "$gesehen"
    LZ="$lz" GESEHEN="$gesehen" fibu_run "$env_file" "$stub" "$fall" >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed: $fall"; }
    [[ -s "$gesehen/fibu-api.db-url" ]] || test_fail "$fall: fibu-api lost its connection"
    [[ ! -s "$gesehen/fibu-migrate.superuser-url" && ! -s "$gesehen/fibu-migrate.owner-url" ]] || \
      test_fail "$fall: fibu-migrate gets its connection and would begin empty books after a data loss"
  done
  rm -rf -- "$gesehen"; mkdir -- "$gesehen"
  LZ="$lz" GESEHEN="$gesehen" fibu_run "$env_file" "$stub" run_fibu_migrate >"$out" 2>&1 || { cat "$out" >&2; test_fail "migration step failed"; }
  cmp -s "$gesehen/fibu-migrate.superuser-url" <(printf 'postgresql://fibu:%s@fibu-db:5432/fibu' "$(geheim_value FIBU_DB_SUPERUSER_PASSWORD)") || test_fail "superuser url"
  cmp -s "$gesehen/fibu-migrate.owner-url" <(printf 'postgresql://fibu_owner:%s@fibu-db:5432/fibu' "$(geheim_value FIBU_DB_OWNER_PASSWORD)") || test_fail "owner url"
  [[ ! -s "$lz/fibu-migrate.superuser-url" && ! -s "$lz/fibu-migrate.owner-url" ]] || test_fail "the connection of fibu-migrate stays behind after its start"
  pass "FP-L1-N02: only the migration step of the CLI hands fibu-migrate its connection, no compose call by hand starts empty books"
}

# fibu_run im Hintergrund in eigener Prozessgruppe: Das Signal trifft wie im
# Terminal alle Prozesse. Die aeussere Shell wartet das Aufraeumen ab.
fibu_run_gruppe() {
  set -m
  ( trap : HUP INT TERM; fibu_run "$@" ) &
  set +m
}

# Code fuer fibu_run: Dasselbe Signal ($FALL bis zum ersten "-") trifft noch
# einmal ein, genau vor dem $2-ten Befehl der Aufraeumfunktion $1. Von selbst
# geschieht das selten: Bei SIGHUP waehrend einer Befehlsersetzung sendet es deren
# bash ein zweites Mal an die Prozessgruppe, etwa 0,1 ms nach dem ersten. Der
# Befehl selbst wartet eine aufraeumende Subshell ab, damit der Test sie ansieht,
# wenn sie fertig ist.
zweites_signal() {
  printf 'trap : HUP INT TERM; BEFEHL=0; set -T; trap '\''if [[ "${FUNCNAME[0]:-}" == %s ]] && (( ++BEFEHL == %s )); then : >"$MARKE.zweites"; kill -s "${FALL%%%%-*}" "$BASHPID"; fi'\'' DEBUG\n' "$1" "${2:-1}"
}

# Code fuer fibu_run: legt $MARKE.wartet an, sobald der Aufruf eine Sperre besetzt
# findet und auf sie wartet (flock -w).
# shellcheck disable=SC2016 # Expansion erst in fibu_run
WARTEN_MELDEN='flock() { if [[ "$1" == -w ]] && ! command flock -n "$3"; then : >"$MARKE.wartet"; fi; command flock "$@"; }; '

# Kehrt zurueck, sobald Prozess $2 seine Meldung $1.wartet anlegt; Fehler, wenn er
# vorher endet. Eine feste Pause belegte beides nicht: Auf einem langsamen Rechner
# ist der Aufruf dann noch gar nicht bei der Sperre.
wartet_auf_sperre() {
  local frist=$((SECONDS + 60))
  until [[ -e "$1.wartet" ]]; do
    kill -0 "$2" 2>/dev/null || { [[ -e "$1.wartet" ]]; return; }
    (( SECONDS < frist )) || return 1
    sleep 0.05
  done
}

# FP-L1-N02, FIBU-DIENST-001: Scheiterte der Start von fibu-migrate (Image fehlt)
# oder brach ihn Strg-C ab, blieben die Verbindungsdateien bis zum naechsten
# Compose-Aufruf der CLI gefuellt; `docker start` von Hand haette sie gefunden.
# Auch waehrend des Leerens nach einem gelungenen Start bricht Strg-C ab. Kam das
# Signal zweimal kurz nacheinander, entfiel das Leeren ganz.
test_failed_migration_start_leaves_no_connection_behind() {
  local env_file="$TMP_DIR/fehlstart.env" out="$TMP_DIR/fehlstart.out" lz="$TMP_DIR/fehlstart.geheim.betrieb/fibu-laufzeit" marke="$TMP_DIR/fehlstart.gefuellt" fall rc doppelt
  export SECRETS_DIR="$TMP_DIR/fehlstart.geheim"
  managed_env "$env_file"
  for fall in image HUP INT TERM INT-beim-Leeren HUP-doppelt INT-doppelt TERM-doppelt; do
    rm -f -- "$marke" "$marke.leeren" "$marke.weiter" "$marke.zweites"
    doppelt=""
    [[ "$fall" != *-doppelt ]] || doppelt="$(zweites_signal fibu_migrate_verbindung_leeren)"
    # shellcheck disable=SC2016 # Expansion erst in fibu_run
    FALL="$fall" LZ="$lz" MARKE="$marke" fibu_run_gruppe "$env_file" '
      S3_GENERATED="$TMP_DIR/fehlstart.s3"
      docker() {
        case "$*" in
          "wait "*) : >"$MARKE.weiter"; printf 0 ;;
          *" up "*fibu-migrate)
            [[ -s "$LZ/fibu-migrate.superuser-url" && -s "$LZ/fibu-migrate.owner-url" ]] && : >"$MARKE"
            [[ "$FALL" != INT-beim-Leeren ]] || { : >"$MARKE.leeren"; return 0; }
            [[ "$FALL" != image ]] || { echo "No such image" >&2; return 1; }
            kill -s "${FALL%-doppelt}" 0; sleep 10 ;;
        esac
      }
      tar() { if [[ -e "$MARKE.leeren" ]]; then rm -f "$MARKE.leeren"; kill -s INT 0; fi; command tar "$@"; }
      load_env; '"$doppelt"'
      run_fibu_migrate' >"$out" 2>&1
    rc=0
    { wait "$!" || rc=$?; } 2>/dev/null # ohne "Hangup" der Test-Shell
    (( rc != 0 )) || { cat "$out" >&2; test_fail "$fall: the migration step reports success"; }
    [[ -e "$marke" && ! -e "$marke.leeren" ]] || { cat "$out" >&2; test_fail "Testaufbau $fall: fibu-migrate was started without its connection"; }
    # HUP und TERM beenden den Befehl sofort; geleert wird kurz danach.
    # Beim Austausch fehlt das Verzeichnis einen Moment lang; das zaehlt nicht als leer.
    for _ in $(seq 100); do
      [[ ! -f "$lz/fibu-migrate.superuser-url" || -s "$lz/fibu-migrate.superuser-url" || -s "$lz/fibu-migrate.owner-url" ]] || break
      sleep 0.1
    done
    [[ -z "$doppelt" || -e "$marke.zweites" ]] || test_fail "Testaufbau $fall: no second signal"
    [[ ! -e "$marke.weiter" ]] || test_fail "$fall: the CLI goes on after the interrupt"
    [[ ! -s "$lz/fibu-migrate.superuser-url" && ! -s "$lz/fibu-migrate.owner-url" ]] || \
      { cat "$out" >&2; test_fail "$fall: the connection of fibu-migrate stays behind after a failed start"; }
    [[ -s "$lz/fibu-api.db-url" && -f "$lz/fibu-migrate.superuser-url" ]] || test_fail "$fall: runtime files are incomplete"
  done
  pass "FP-L1-N02: a failed or interrupted start of fibu-migrate leaves no database connection behind"
}

test_deploy_start_order_and_fallback_to_previous_images() {
  local env_file="$TMP_DIR/deploy.env" calls="$TMP_DIR/deploy.calls" out="$TMP_DIR/deploy.out"
  export SECRETS_DIR="$TMP_DIR/deploy.geheim"
  managed_env "$env_file"
  : >"$calls"
  fibu_isolated "$env_file" eval '
    load_env
    compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
    docker() {
      printf "docker %s\n" "$*" >>"'"$calls"'"
      case "$*" in *Health*) printf healthy ;; *pg_database*) printf t ;; *to_regclass*|*pg_class*) printf f ;; "wait "*) printf 0 ;; esac
      return 0
    }
    start_fibu_for_deploy' >"$out" 2>&1 || { cat "$out" >&2; test_fail "deploy start failed"; }
  assert_before "$calls" "compose --profile fibu up -d --no-deps fibu-db" "compose --profile fibu up -d --no-deps fibu-migrate"
  assert_before "$calls" "fibu-migrate" "--wait-timeout 180 fibu-api"
  assert_before "$calls" "--wait-timeout 180 fibu-api" "--force-recreate fibu-worker"
  # Neuer fibu-api wird nicht gesund: Rueckfall auf die Images aus .env, Abbruch.
  : >"$calls"
  if fibu_isolated "$env_file" eval '
    load_env
    FIBU_VERSION=0.9.1-neu
    compose() {
      printf "compose %s version=%s\n" "$*" "$FIBU_VERSION" >>"'"$calls"'"
      [[ "$*" == *fibu-api* && "$FIBU_VERSION" == 0.9.1-neu ]] && return 1
      return 0
    }
    docker() { case "$*" in *Health*) printf healthy ;; *pg_database*) printf t ;; *to_regclass*|*pg_class*) printf f ;; "wait "*) printf 0 ;; esac; return 0; }
    start_fibu_for_deploy' >"$out" 2>&1; then
    test_fail "unhealthy fibu-api reported success"
  fi
  assert_contains "$calls" "fibu-api version=0.9.1-neu"
  assert_contains "$calls" "fibu-api version=0.9.0-dev"
  assert_contains "$calls" "fibu-worker version=0.9.0-dev"
  # Der laufende Worker wechselt nicht auf eine Version, deren fibu-api scheitert.
  assert_not_contains "$calls" "--force-recreate fibu-worker version=0.9.1-neu"
  pass "deploy starts db, migrate, api, worker in order and falls back to the last-good images"
}

# FP-G2-N02 (P12): Im Rueckfall lief fibu_restart_worker nur nach gelungenem
# fibu-api. Kommt auch das bisherige fibu-api nicht hoch, blieb der neue, gerade
# gescheiterte Worker stehen. Beide werden versucht, auch wenn der erste Start mit
# `die` endet; der Fehler nennt jeden, der fehlt.
test_fallback_tries_both_services_and_names_every_failure() {
  local env_file="$TMP_DIR/rueckfall.env" calls="$TMP_DIR/rueckfall.calls" out="$TMP_DIR/rueckfall.out" weg kaputt soll rc
  export SECRETS_DIR="$TMP_DIR/rueckfall.geheim" CALLS="$calls"
  managed_env "$env_file"
  # Dienste, die in der bisherigen Version scheitern | erwartete Meldung.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  for weg in 'load_env; FIBU_VERSION=0.9.1-neu; start_fibu_for_deploy' \
    'load_env; _TAXTRONIK_ROLLBACK_FIBU_CHANGED=1; _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_VERSION=0.9.0-dev; fibu_rollback_recover'; do
    for kaputt in 'fibu-api|fibu-api' 'fibu-worker|fibu-worker' 'fibu-api fibu-worker|fibu-api und fibu-worker' '|'; do
      soll="${kaputt#*|}"; kaputt="${kaputt%|*}"; rc=0
      : >"$calls"
      KAPUTT=" $kaputt " fibu_run "$env_file" '
        compose() {
          printf "compose %s version=%s\n" "$*" "$FIBU_VERSION" >>"$CALLS"
          [[ "$*" == *--force-recreate* ]] || return 0
          case "$FIBU_VERSION ${*: -1}" in
            "0.9.1-neu fibu-worker") return 1 ;;
            "0.9.0-dev "*) [[ "$KAPUTT" != *" ${*: -1} "* ]] || die "Start verweigert" ;;
          esac
        }
        docker() { case "$*" in *Health*) printf healthy ;; *pg_database*) printf t ;; *to_regclass*|*pg_class*) printf f ;; "wait "*) printf 0 ;; esac; return 0; }
        fibu_worker_stabil() { :; }
        eval "$1"' "$weg" >"$out" 2>&1 || rc=$?
      assert_contains "$calls" "fibu-api version=0.9.0-dev"
      grep -Fq -- "--force-recreate fibu-worker version=0.9.0-dev" "$calls" || \
        { cat "$out" "$calls" >&2; test_fail "the failed new fibu-worker keeps running because the previous fibu-api does not start"; }
      if [[ -n "$soll" ]]; then assert_contains "$out" "Mit fibu 0.9.0-dev nicht gestartet: $soll ("
      else assert_not_contains "$out" "nicht gestartet"; fi
      # deploy scheitert immer, der Rueckfall eines rollback endet mit Warnung.
      if [[ "$weg" == *deploy ]]; then [[ "$rc" == 1 ]] || test_fail "deploy reported success after a fallback (Exit $rc)"
      else [[ "$rc" == 0 ]] || { cat "$out" >&2; test_fail "the rollback recovery failed hard (Exit $rc)"; }; fi
    done
  done
  pass "FP-G2-N02: a fallback tries the previous fibu-api and fibu-worker and names every service that is missing"
}

test_rollback_requires_a_target_that_knows_fibu() {
  local repo="$TMP_DIR/rollback" commit out="$TMP_DIR/rollback.out"
  commit="$(pin_repo "$repo" "$(pins_text "" "" "" "")")"
  if ( ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=managed; fibu_prepare_rollback "$commit" "$commit" ) >"$out" 2>&1; then
    test_fail "rollback to a target without fibu accepted"
  fi
  assert_contains "$out" "kennt das verwaltete fibu nicht"
  ( ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=disabled; fibu_prepare_rollback "$commit" "$commit" ) >"$out" 2>&1 || \
    test_fail "rollback blocked although fibu is disabled"
  pass "rollback refuses targets without fibu while fibu is managed"
}

# ---------------------------------------------------------------------------
# Sicherung und Wiederherstellung
# ---------------------------------------------------------------------------
# Inhaltsverzeichnis wie von `pg_restore --list` (PostgreSQL 18).
fibu_dump_inhalt() {
  printf ';\n; Archive created at 2026-01-01 00:00:00 UTC\n;     dbname: fibu\n;\n'
  printf '217; 1259 16389 TABLE public _prisma_migrations fibu_owner\n'
  printf '231; 1259 16480 TABLE public fibu_journal_entry fibu_owner\n'
}

backup_docker_stub() {
  cat <<'STUB'
docker() {
  printf 'docker %s\n' "$*" >>"$CALLS"
  case "$*" in
    *"{{.State.Running}}"*fibu-db) printf 'true' ;;
    *"{{.State.Running}}"*) printf 'false' ;;
    *Health*) printf 'healthy' ;;
    "exec taxtronik-fibu-db pg_dump"*) printf 'PGDMPwegwerf' ;;
    "exec -i taxtronik-fibu-db pg_restore --list"*) cat >/dev/null; fibu_dump_inhalt ;;
    "exec -i taxtronik-fibu-db psql"*) cat >/dev/null ;;
    "exec -i taxtronik-fibu-db pg_restore"*) cat >/dev/null ;;
    *pg_database*) printf 't\n' ;;
    *_prisma_migrations*) printf 't' ;;
    *to_regclass*) printf 't\n' ;;
    *string_agg*) printf '%s\n' "${SIEGEL_IDS:-}" ;;
    *count*) printf '0\n' ;;
    "wait "*) printf '0' ;;
  esac
  return 0
}
STUB
}

test_backup_writes_checked_dump_with_checksum_and_uploads_both() {
  local env_file="$TMP_DIR/backup.env" out="$TMP_DIR/backup.out" dest="$TMP_DIR/backup-ziel"
  export SECRETS_DIR="$TMP_DIR/backup.geheim" CALLS="$TMP_DIR/backup.calls" BACKUP_STAMP="$TMP_DIR/backup.stamp"
  managed_env "$env_file"
  : >"$CALLS"
  FIBU_VOLUME=da fibu_isolated "$env_file" eval "load_env; $(backup_docker_stub); backup_fibu_with_upload \"$dest\"" >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "fibu backup failed"; }
  local dump
  dump="$(find "$dest" -maxdepth 1 -name 'fibu-db-*.dump' | head -n1)"
  [[ "$(basename "$dump")" =~ ^fibu-db-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{1,5}\.dump$ ]] || test_fail "dump name: $dump"
  [[ "$(file_mode "$dump")" == "600" ]] || test_fail "dump is not 0600"
  ( cd "$dest" && sha256sum --check --quiet -- "$(basename "$dump").sha256" ) || test_fail "checksum file wrong"
  assert_contains "$CALLS" "s3://backups/fibudump/"
  assert_contains "$CALLS" "--include $(basename "$dump") --include $(basename "$dump").sha256"
  assert_no_secret "$CALLS" "wegwerfsk" "S3-Secret"
  grep -q '^zeit=[0-9]\+$' "$BACKUP_STAMP" || test_fail "backup stamp not written"
  pass "fibu backup writes a checked 0600 dump with checksum and uploads both under fibudump/"
}

test_restore_validates_arguments_before_any_effect() {
  local out="$TMP_DIR/restore-args.out" dump="$TMP_DIR/restore-args/fibu-db-20260101-000000-abc.dump" calls="$TMP_DIR/restore-args.calls"
  mkdir -p "$(dirname "$dump")"; printf 'PGDMPx' >"$dump"
  : >"$calls"
  for args in "--file $dump" "--file $dump --confirm-overwrite ja" "--confirm-overwrite RESTORE_FIBU_DATABASE"; do
    # shellcheck disable=SC2086 # Wortzerlegung gewollt: Argumentliste des Testfalls
    if ( docker() { printf '%s\n' "$*" >>"$calls"; }; load_env() { printf 'load_env\n' >>"$calls"; }; cmd_fibu_restore $args ) >"$out" 2>&1; then
      test_fail "restore accepted: $args"
    fi
  done
  if ( docker() { printf '%s\n' "$*" >>"$calls"; }; load_env() { printf 'load_env\n' >>"$calls"; }
       cmd_fibu_restore --file "$dump" --confirm-overwrite RESTORE_FIBU_DATABASE ) >"$out" 2>&1; then
    test_fail "restore without checksum file accepted"
  fi
  assert_contains "$out" "Pruefsummen-Datei"
  printf '%s  %s\n' "$(printf 'x' | sha256sum | cut -d' ' -f1)" "$(basename "$dump")" >"$dump.sha256"
  if ( docker() { printf '%s\n' "$*" >>"$calls"; }; load_env() { printf 'load_env\n' >>"$calls"; }
       cmd_fibu_restore --file "$dump" --confirm-overwrite RESTORE_FIBU_DATABASE ) >"$out" 2>&1; then
    test_fail "restore with wrong checksum accepted"
  fi
  assert_contains "$out" "SHA-256 des Dumps stimmt nicht"
  [[ ! -s "$calls" ]] || test_fail "restore touched docker or .env before validating its arguments"
  pass "restore checks confirmation, dump and checksum before any effect"
}

# Regel: Ein Restore ersetzt den bisherigen Stand nur, wenn jede Schluessel-ID
# der Siegel im Ring steht (Pruefung vor dem Tausch, FP-L1-N02); erst danach
# laufen Migration und die zweite Abfrage der Siegel. fibu-api startet, wenn der
# Merker entfernt ist (FP-G2-N02), zuletzt fibu-worker. Den Ablauf gegen ein
# echtes PostgreSQL prueft fibu-restore-postgres.test.sh.
test_restore_order_and_seal_key_gate() {
  local env_file="$TMP_DIR/restore.env" out="$TMP_DIR/restore.out" dump="$TMP_DIR/restore-dumps/fibu-db-20260101-000000-abc.dump" aktiv
  export SECRETS_DIR="$TMP_DIR/restore.geheim" CALLS="$TMP_DIR/restore.calls" RESTORE_STATE="$TMP_DIR/restore.merker"
  managed_env "$env_file"
  mkdir -p "$(dirname "$dump")"; printf 'PGDMPx' >"$dump"
  ( cd "$(dirname "$dump")" && sha256sum -- "$(basename "$dump")" >"$(basename "$dump").sha256" )
  aktiv="$("$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$SECRETS_DIR/siegel-schluesselring.json" | head -n1)"
  : >"$CALLS"
  if SIEGEL_IDS="siegel-fremd" fibu_run "$env_file" "$(backup_docker_stub)"'
      compose() { printf "compose %s\n" "$*" >>"$CALLS"; }
      cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE' "$dump" >"$out" 2>&1; then
    test_fail "restore accepted seals the ring cannot verify"
  fi
  assert_contains "$out" "siegel-fremd sind mit dem vorhandenen Ring nicht pruefbar"
  # Gestoppt wird ein liegengebliebenes fibu-migrate, gestartet keines.
  assert_not_contains "$CALLS" "--no-deps fibu-migrate"
  if grep -Eq 'force-recreate .*fibu-(api|worker)' "$CALLS"; then test_fail "fibu restarted despite unknown seal keys"; fi
  : >"$CALLS"
  SIEGEL_IDS="$aktiv" fibu_run "$env_file" "$(backup_docker_stub)"'
      compose() {
        printf "compose %s (Merker %s)\n" "$*" "$([[ -e "$FIBU_RESTORE_STATE" ]] && printf offen || printf frei)" >>"$CALLS"
      }
      cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE' "$dump" >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "restore with matching ring failed"; }
  assert_contains "$CALLS" "--no-deps fibu-migrate (Merker offen)"
  assert_contains "$CALLS" "--wait-timeout 180 fibu-api (Merker frei)"
  assert_contains "$CALLS" "--force-recreate fibu-worker (Merker frei)"
  assert_before "$CALLS" "fibu-migrate (Merker offen)" "to_regclass('public.fibu_audit_seal_timestamp')"
  assert_before "$CALLS" "to_regclass('public.fibu_audit_seal_timestamp')" "wait-timeout 180 fibu-api"
  assert_before "$CALLS" "docker stop --time 60 taxtronik-fibu-worker" "docker stop --time 60 taxtronik-fibu-api"
  assert_before "$CALLS" "docker stop --time 60 taxtronik-fibu-api" "compose --profile fibu up -d --no-deps fibu-db"
  assert_before "$CALLS" "pg_restore --list" "pg_dump -U fibu"
  # Geschrieben wird ueber stdin (exec -i psql): nichts davon vor der Sicherung.
  assert_before "$CALLS" "pg_dump -U fibu" "docker exec -i taxtronik-fibu-db psql -X -q -U fibu -d postgres"
  # Eingespielt wird in eine neue Datenbank, nie in fibu selbst.
  assert_before "$CALLS" "pg_dump -U fibu" "pg_restore -U fibu -d fibu_restore_neu --exit-on-error --single-transaction"
  assert_not_contains "$CALLS" "pg_restore -U fibu -d fibu --"
  assert_before "$CALLS" "--single-transaction" "string_agg(DISTINCT key_id"
  assert_before "$CALLS" "string_agg(DISTINCT key_id" "--no-deps fibu-migrate"
  assert_before "$CALLS" "--no-deps fibu-migrate" "wait-timeout 180 fibu-api"
  assert_before "$CALLS" "wait-timeout 180 fibu-api" "force-recreate fibu-worker"
  for key in FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD FIBU_DB_SUPERUSER_PASSWORD; do
    assert_no_secret "$CALLS" "$(env_value "$env_file" "$key")" "$key"
  done
  # Ohne Ring: Abbruch vor jeder Wirkung.
  rm -f "$SECRETS_DIR/siegel-schluesselring.json"; : >"$CALLS"
  if fibu_run "$env_file" "$(backup_docker_stub)"'
      compose() { printf "compose %s\n" "$*" >>"$CALLS"; }
      cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE' "$dump" >"$out" 2>&1; then
    test_fail "restore without seal ring accepted"
  fi
  [[ ! -s "$CALLS" ]] || test_fail "restore without ring touched docker"
  pass "restore keeps its order and replaces the database only when the ring covers every seal key"
}

# Neuer Host im Release-Kanal: Checkout auf dem Release-Commit mit
# Pruefskript und Pins, signiertes Manifest als Datei, .env ohne Digests.
neuer_host_vorbereiten() {
  local repo="$1" env_file="$2" commit
  mkdir -p "$repo/scripts" "$repo/infra/compose"
  cp -r "$REPO_ROOT/scripts/release" "$repo/scripts/release"
  # Der Release-Commit kennt das verwaltete fibu (rollback prueft das).
  git -C "$repo" init -q
  cp "$REPO_ROOT/infra/compose/docker-compose.fibu.yml" "$repo/infra/compose/"
  git -C "$repo" add infra/compose/docker-compose.fibu.yml
  commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "$DIGEST_API" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  openssl genpkey -algorithm ed25519 -out "$repo.key" 2>/dev/null
  UPDATE_MANIFEST_PRIVATE_KEY="$(cat "$repo.key")" "$NODE_BIN" "$REPO_ROOT/scripts/release/build-update-manifest.mjs" \
    --version 2.0.0 --commit-sha "$commit" --migrations-required false --out-dir "$repo.manifest" \
    --web-image registry.example/taxtronik/web:2.0.0 --web-image-digest "sha256:$(printf 'a%.0s' {1..64})" \
    --worker-image registry.example/taxtronik/worker:2.0.0 --worker-image-digest "sha256:$(printf 'b%.0s' {1..64})" >/dev/null
  managed_env "$env_file"
  sed -i -e 's/^TAXTRONIK_DEPLOY_CHANNEL=.*/TAXTRONIK_DEPLOY_CHANNEL=release/' \
    -e 's|^TAXTRONIK_IMAGE_PREFIX=.*|TAXTRONIK_IMAGE_PREFIX=registry.example/taxtronik|' -e '/^FIBU_VERSION=/d' "$env_file"
  {
    printf 'TAXTRONIK_VERSION=2.0.0\nUPDATE_MANIFEST_FILE=%s\n' "$repo.manifest/manifest.json"
    printf 'UPDATE_PUBLIC_KEY=%s\n' "$(openssl pkey -in "$repo.key" -pubout -outform DER | tail -c 32 | base64 -w0)"
  } >>"$env_file"
  printf '%s' "$commit"
}

# fibu-db ohne Schema, bis der Restore getauscht hat; Images nur, wenn sie
# bezogen wurden (pull_policy never). $STAND und $IMAGES sind Dateien.
neuer_host_docker_stub() {
  cat <<'STUB'
S3_GENERATED="$TMP_DIR/neuer-host.s3"
prepare_backup_host_dir() { mkdir -p "$BACKUP_HOST_DIR"; }
upload_fibu_backup() { :; }
docker() {
  local sql alles="$*" dienst
  dienst="${alles##* }"
  printf 'docker %s\n' "$*" >>"$CALLS"
  case "$*" in
    "pull "*) printf '%s\n' "$2" >>"$IMAGES" ;;
    "image inspect --format"*) printf '1.4.0' ;;
    "image inspect "*) grep -Fxq -- "$3" "$IMAGES" ;;
    "compose "*" up "*fibu-migrate|"compose "*" up "*fibu-api|"compose "*" up "*fibu-worker)
      grep -Fq -- "/$dienst:" "$IMAGES" || { echo "Image fuer $dienst fehlt (pull_policy never)" >&2; return 1; }
      [[ "$dienst" != fibu-migrate ]] || printf schema >"$STAND" ;;
    *"{{.State.Running}}"*fibu-db) printf 'true' ;;
    *"{{.State.Running}}"*) printf 'false' ;;
    *Health*) printf 'healthy' ;;
    "exec taxtronik-fibu-db pg_dump"*) printf 'PGDMPwegwerf' ;;
    "exec -i taxtronik-fibu-db pg_restore --list"*) cat >/dev/null; fibu_dump_inhalt ;;
    "exec -i taxtronik-fibu-db psql"*)
      sql="$(cat)"
      [[ "$sql" != *'RENAME TO fibu;'* ]] || printf schema >"$STAND" ;;
    "exec -i taxtronik-fibu-db pg_restore"*) cat >/dev/null ;;
    *"-d fibu "*_prisma_migrations*) [[ "$(cat "$STAND")" == schema ]] && printf 't\n' || printf 'f\n' ;;
    *pg_class*) printf 'f\n' ;;
    *string_agg*) printf '%s\n' "${SIEGEL_IDS:-}" ;;
    *to_regclass*|*"EXISTS (SELECT 1 FROM pg_database"*"'fibu')"*) printf 't\n' ;;
    *count*) printf '0\n' ;;
    "wait "*) printf '0' ;;
  esac
}
STUB
}

# FP-L1-N02: Auf einem neuen Host haelt deploy vor der leeren Datenbank an und
# schreibt deshalb keinen Last-Good-Stand. `fibu restore` loest den signierten
# Release-Vertrag dann selbst auf und bezieht fehlende Images, bevor es etwas
# veraendert; danach laeuft deploy durch.
test_restore_on_a_new_host_resolves_the_signed_release() {
  local repo="$TMP_DIR/neuer-host" env_file="$TMP_DIR/neuer-host.env" out="$TMP_DIR/neuer-host.out" commit dump code fall aktiv
  local restore='ROOT="$HOST_REPO"; cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE'
  local deploy='ROOT="$HOST_REPO"; load_env; prepare_release_contract; provide_fibu_images; start_fibu_for_deploy'
  export SECRETS_DIR="$TMP_DIR/neuer-host.geheim" CALLS="$TMP_DIR/neuer-host.calls" RESTORE_STATE="$TMP_DIR/neuer-host.merker"
  export BACKUP_HOST_DIR="$TMP_DIR/neuer-host.backups" BACKUP_STAMP="$TMP_DIR/neuer-host.stamp" INSTALL_STATE="$TMP_DIR/neuer-host.state"
  export IMAGES="$TMP_DIR/neuer-host.images" STAND="$TMP_DIR/neuer-host.stand" HOST_REPO="$repo"
  commit="$(neuer_host_vorbereiten "$repo" "$env_file")"
  export FIBU_VOLUME=da
  aktiv="$("$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$SECRETS_DIR/siegel-schluesselring.json" | head -n1)"
  export SIEGEL_IDS="$aktiv"
  mkdir -p "$BACKUP_HOST_DIR"
  dump="$BACKUP_HOST_DIR/fibu-db-20260101-000000-abc.dump"
  printf 'PGDMPx' >"$dump"
  ( cd "$BACKUP_HOST_DIR" && sha256sum -- "$(basename "$dump")" >"$(basename "$dump").sha256" )
  for fall in nach-deploy ohne-deploy state-ohne-images; do
    : >"$CALLS"; : >"$IMAGES"; printf leer >"$STAND"
    rm -f -- "$INSTALL_STATE" "$BACKUP_STAMP"
    code="$(neuer_host_docker_stub)"
    case "$fall" in
      nach-deploy)
        if fibu_run "$env_file" "$code; $deploy" >"$out" 2>&1; then test_fail "$fall: deploy started empty books next to a dump"; fi
        assert_contains "$out" "kein erster Start" ;;
      state-ohne-images)
        # .taxtronik.state und .env aus dem Full-Backup, Images fehlen noch.
        registry_guard_state "$INSTALL_STATE" "$commit"
        {
          printf 'TAXTRONIK_WEB_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'a%.0s' {1..64})"
          printf 'TAXTRONIK_WORKER_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'b%.0s' {1..64})"
          printf 'TAXTRONIK_RELEASE_COMMIT=%s\nFIBU_VERSION=1.4.0\nFIBU_API_DIGEST_SUFFIX=@%s\n' "$commit" "$DIGEST_API"
          printf 'FIBU_WORKER_DIGEST_SUFFIX=@%s\nFIBU_MIGRATE_DIGEST_SUFFIX=@%s\n' "$DIGEST_WORKER" "$DIGEST_MIGRATE"
        } >>"$env_file" ;;
    esac
    : >"$CALLS"
    fibu_run "$env_file" "$code; $restore" "$dump" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: restore on a new host refused"; }
    [[ "$(cat "$STAND")" == schema && ! -e "$RESTORE_STATE" ]] || test_fail "$fall: restore incomplete"
    if [[ "$fall" != nach-deploy ]]; then
      assert_before "$CALLS" "docker pull registry.example/taxtronik/fibu-migrate:1.4.0@$DIGEST_MIGRATE" "docker stop"
      assert_before "$CALLS" "docker pull registry.example/taxtronik/fibu-api:1.4.0@$DIGEST_API" "docker stop"
    else
      assert_not_contains "$CALLS" "docker pull"
    fi
    fibu_run "$env_file" "$code; $deploy" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: deploy after the restore failed"; }
  done
  # Ohne gueltige Signatur: Abbruch vor jeder Wirkung, kein Merker.
  : >"$CALLS"; : >"$IMAGES"; printf leer >"$STAND"; rm -f -- "$INSTALL_STATE"
  printf ' ' >>"$repo.manifest/manifest.json"
  if fibu_run "$env_file" "$code; $restore" "$dump" >"$out" 2>&1; then test_fail "restore accepted a manifest with a broken signature"; fi
  assert_contains "$out" "Update-Manifest/Signatur/Release-Vertrag ungueltig"
  if grep -Eq 'docker (stop|pull|compose|exec)' "$CALLS"; then cat "$CALLS" >&2; test_fail "side effect before the release contract was verified"; fi
  [[ ! -e "$RESTORE_STATE" ]] || test_fail "refused restore left a marker"
  pass "FP-L1-N02: on a new host fibu restore resolves the signed release itself, provides missing images first, and deploy succeeds afterwards"
}

# Schritte des vollstaendigen DR aus einem Betriebsdokument, je Schritt eine
# Zeile (Umbrueche als Leerzeichen).
dr_schritte() {
  tr -d '\r' <"$1" | awk '
    /^\*\*Vollständiges DR\.\*\*/ { an = 1; next }
    an && /^[0-9]+\. / { if (text != "") print text; text = $0; next }
    an && text != "" && /^   / { sub(/^ +/, " "); text = text $0; next }
    an && text != "" && /^[^ ]/ { exit }
    END { if (text != "") print text }'
}

# FP-L1-N02/FP-G2-N02: Die Reihenfolge des vollstaendigen DR steht in zwei
# Betriebsdokumenten. Gefahren wird sie hier wie geschrieben, je Schritt der
# erste ./taxtronik-Befehl, mit den echten Ablaeufen von deploy, fibu restore
# und rollback; Attrappen sind docker, die uebrigen Dienste und 3.5. Am Ende
# muessen die taegliche Sicherung geplant, das verwaltete Signal gestartet und
# die im letzten Schritt genannten doctor-Zeilen gruen sein. Der rollback nach
# 3.5 leistet beides nicht.
test_dr_runbooks_end_with_schedule_and_signal_on_a_new_host() {
  local dokument basis repo env_file out commit dump code schritt befehl infra konsole genannt
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  local ablauf='
    ROOT="$HOST_REPO"; MIGRATION_PENDING="$ROOT.pending"; DB_RESTORE_AUTHORIZATION="$ROOT.restored"; INSTALL_PENDING="$ROOT.install"
    require_cmd() { :; }; preflight_common() { :; }; assert_production_env() { :; }
    start_infra() { printf "start_infra\n" >>"$CALLS"; }
    wait_postgres_healthy() { :; }; sync_postgres_roles_from_env() { :; }; provide_images() { :; }; assert_app_env_schema() { :; }
    provide_signal_for_deploy() { :; }; backup_before_migrations() { :; }; run_migrations() { :; }
    ensure_provisioned_interactive() { :; }; ensure_managed_n8n_connection() { :; }
    fetch_verified_release_tag() { :; }; pull_release_images_direct() { :; }
    start_apps() { printf "start_apps\n" >>"$CALLS"; }
    smoke_health() { :; }; smoke_public_frontend() { :; }; smoke_client_ip() { :; }; deploy_readiness() { :; }'
  for dokument in disaster-recovery fibu-betrieb; do
    basis="$TMP_DIR/dr-$dokument"; repo="$basis/checkout"; env_file="$basis.env"; out="$basis.out"
    mkdir -p "$basis"
    export SECRETS_DIR="$basis.geheim" CALLS="$basis.calls" RESTORE_STATE="$basis.merker" BACKUP_HOST_DIR="$basis.backups"
    export BACKUP_STAMP="$basis.stamp" INSTALL_STATE="$basis.state" IMAGES="$basis.images" STAND="$basis.stand" HOST_REPO="$repo"
    export FAKE_CRONTAB="$basis.crontab" SIEGEL_IDS=""
    unset FIBU_VOLUME
    commit="$(neuer_host_vorbereiten "$repo" "$env_file")"
    export FIBU_VOLUME=da
    : >"$CALLS"; : >"$IMAGES"; printf leer >"$STAND"
    # Stand nach dem Zuruecklegen aus dem Full-Backup.
    registry_guard_state "$INSTALL_STATE" "$commit"
    printf 'current_rollback_requires_db_restore=false\n' >>"$INSTALL_STATE"
    {
      printf 'SIGNAL_DEPLOYMENT=managed\nTAXTRONIK_WEB_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'a%.0s' {1..64})"
      printf 'TAXTRONIK_WORKER_DIGEST_SUFFIX=@sha256:%s\n' "$(printf 'b%.0s' {1..64})"
      printf 'TAXTRONIK_RELEASE_COMMIT=%s\nFIBU_VERSION=1.4.0\nFIBU_API_DIGEST_SUFFIX=@%s\n' "$commit" "$DIGEST_API"
      printf 'FIBU_WORKER_DIGEST_SUFFIX=@%s\nFIBU_MIGRATE_DIGEST_SUFFIX=@%s\n' "$DIGEST_WORKER" "$DIGEST_MIGRATE"
    } >>"$env_file"
    printf 'zeit=1767231900\ndatei=fibu-db-20260101-000000-abc.dump\n' >"$BACKUP_STAMP"
    mkdir -p "$BACKUP_HOST_DIR"
    dump="$BACKUP_HOST_DIR/fibu-db-20260101-000000-abc.dump"
    printf 'PGDMPx' >"$dump"
    ( cd "$BACKUP_HOST_DIR" && sha256sum -- "$(basename "$dump")" >"$(basename "$dump").sha256" )
    code="$(neuer_host_docker_stub)$ablauf"
    infra=0; konsole=0; genannt=""
    while IFS= read -r schritt; do
      # shellcheck disable=SC2016 # Backticks aus dem Dokument
      befehl="$(grep -o '`\./taxtronik [^`]*`' <<<"$schritt" | head -n1 | tr -d '`' || true)"
      genannt="$schritt"
      if [[ "$schritt" == *Volumes* && "$schritt" == *"Abschnitt 4"* ]]; then
        # Abschnitt 4 verlangt leere Volumes: vor jedem Start der Infrastruktur.
        ! grep -Fxq start_infra "$CALLS" || test_fail "$dokument: volumes are filled after the infrastructure started: $schritt"
        infra=1
      fi
      if [[ "$schritt" == *Konsole-Datenbank*3.5* ]]; then
        (( infra == 1 )) || test_fail "$dokument: no step fills the volumes before 3.5 starts the infrastructure"
        fibu_run "$env_file" "$code"'
          start_infra; begin_database_restore_authorization 2.0.0; authorize_database_restore_release 2.0.0' >"$out" 2>&1 || \
          { cat "$out" >&2; test_fail "$dokument: console restore stub failed"; }
        konsole=1
        continue
      fi
      case "$befehl" in
        "") ;;
        "./taxtronik deploy")
          (( infra == 1 )) || test_fail "$dokument: deploy starts the infrastructure before any step filled the volumes"
          if fibu_run "$env_file" "$code; _deploy_core" >"$out" 2>&1; then
            [[ "$(cat "$STAND")" == schema ]] || test_fail "$dokument: deploy started empty books"
          else
            [[ "$(cat "$STAND")" == leer && "$konsole" == 0 ]] || { cat "$out" >&2; test_fail "$dokument: deploy failed: $schritt"; }
            assert_contains "$out" "kein erster Start"
          fi ;;
        "./taxtronik fibu restore"*)
          fibu_run "$env_file" "$code"'; cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE' "$dump" >"$out" 2>&1 || \
            { cat "$out" >&2; test_fail "$dokument: fibu restore failed"; } ;;
        "./taxtronik rollback <version>")
          fibu_run "$env_file" "$code; cmd_rollback 2.0.0" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$dokument: rollback failed"; }
          # Darum geht es: Danach fehlen Zeitplan und Signal noch.
          [[ ! -e "$FAKE_CRONTAB" ]] || test_fail "rollback installs the schedule; the runbooks can drop the step after it"
          assert_not_contains "$CALLS" " risk-layer" ;;
        "./taxtronik doctor")
          fibu_run "$env_file" "$code"'; load_env; _doctor_dienst_backup fibu' >"$out" 2>&1 || test_fail "$dokument: doctor failed" ;;
        *) test_fail "$dokument: step with an unknown command: $befehl" ;;
      esac
    done < <(dr_schritte "$REPO_ROOT/docs/operations/$dokument.md")
    [[ "$befehl" == "./taxtronik doctor" ]] || test_fail "$dokument: the last step is not doctor"
    grep -Eq 'OK +FIBU_BACKUP_ZEITPLAN' "$out" || { cat "$out" >&2; test_fail "$dokument: no daily fibu backup after the last step"; }
    grep -Eq 'OK +FIBU_BACKUP ' "$out" || { cat "$out" >&2; test_fail "$dokument: no recent fibu backup after the last step"; }
    assert_contains "$FAKE_CRONTAB" "./taxtronik fibu backup --zeitplan"
    grep -Eq '^docker compose .* up .* risk-layer$' "$CALLS" || test_fail "$dokument: managed Signal was never started"
    for befehl in FIBU_BACKUP_ZEITPLAN FIBU_BACKUP; do
      [[ "$genannt" == *"\`$befehl\`"* ]] || test_fail "$dokument: the last step does not name $befehl"
    done
  done
  pass "FP-L1-N02/FP-G2-N02: following either DR runbook on a new host ends with the daily fibu backup planned and managed Signal running"
}

# FP-L1-N02: Mit zurueckgelegtem .taxtronik.state prueft deploy die Werkzeuge
# nur noch, bei DEPLOYMENT_METHOD=standard immer. Die Betriebsdokumente nennen
# deshalb jedes gepruefte Werkzeug im ersten Schritt.
test_dr_runbooks_name_every_tool_deploy_only_checks() {
  local bin="$TMP_DIR/werkzeuge" out="$TMP_DIR/werkzeuge.out" state="$TMP_DIR/werkzeuge.state" dokument werkzeug methode schritt
  local alle=(docker node git curl)
  : >"$state"
  werkzeuge_pruefen() (
    # shellcheck disable=SC2317 # Attrappen fuer ensure_bootstrap_host_requirements
    one_click_partial_install_can_resume() { return 1; }
    # shellcheck disable=SC2317
    assert_blank_host_for_traefik() { :; }
    # shellcheck disable=SC2317
    install_one_click_host_requirements() { printf 'installiert\n'; }
    DEPLOYMENT_METHOD="$1"; STATE="$2"; PATH="$bin"
    ensure_bootstrap_host_requirements
  )
  for werkzeug in "${alle[@]}"; do
    rm -rf "$bin"; mkdir -p "$bin"
    for schritt in "${alle[@]}"; do
      [[ "$schritt" == "$werkzeug" ]] || printf '#!%s\necho v24.24.0\n' "$BASH" >"$bin/$schritt"
    done
    "$(command -v chmod)" +x "$bin"/*
    for methode in "traefik $state" "standard $state" "standard $TMP_DIR/ohne-state"; do
      # shellcheck disable=SC2086 # Methode und Pfad als zwei Argumente
      if werkzeuge_pruefen $methode >"$out" 2>&1; then test_fail "$methode: deploy runs without $werkzeug"; fi
      assert_contains "$out" "Command '$werkzeug' nicht gefunden"
      assert_not_contains "$out" "installiert"
    done
    for dokument in disaster-recovery fibu-betrieb; do
      read -r schritt < <(dr_schritte "$REPO_ROOT/docs/operations/$dokument.md")
      grep -iqw -- "$werkzeug" <<<"$schritt" || test_fail "$dokument: the first step does not name $werkzeug: $schritt"
      grep -iqw -- cron <<<"$schritt" || test_fail "$dokument: the first step does not name cron: $schritt"
    done
  done
  werkzeuge_pruefen traefik "$TMP_DIR/ohne-state" >"$out" 2>&1 || test_fail "1-click host without state refused"
  assert_contains "$out" "installiert"
  pass "FP-L1-N02: the DR runbooks name every tool that deploy only checks once .taxtronik.state is back"
}

# FP-L1-N02: Der Merker eines unfertigen Restores sperrt jeden Einstieg, der
# fibu startet, migriert oder sichert, bevor er etwas veraendert. fibu-db, die
# Konsole selbst und ein abgeschaltetes fibu bleiben bedienbar.
test_open_restore_marker_blocks_every_entry_point() {
  local env_file="$TMP_DIR/merker.env" out="$TMP_DIR/merker.out" laufzeit="$TMP_DIR/merker.geheim.betrieb/fibu-laufzeit" fall datei stub
  export SECRETS_DIR="$TMP_DIR/merker.geheim" CALLS="$TMP_DIR/merker.calls" RESTORE_STATE="$TMP_DIR/merker.restore"
  managed_env "$env_file"
  printf 'format=1\nphase=pruefen\nbegonnen=2026-01-01T00:00:00Z\nquelle=/ablage/fibu-db-20260101-000000-abc.dump\nvorab=/ablage/fibu-pre-restore/fibu-db-20260102-000000-abc.dump\n' >"$RESTORE_STATE"
  chmod 0600 "$RESTORE_STATE"
  for fall in \
    'load_env; configure_fibu_for_env' \
    'load_env; start_fibu_for_deploy' \
    'load_env; start_fibu_services' \
    'load_env; backup_fibu_with_upload' \
    'cmd_fibu_backup --zeitplan' \
    'load_env; if fibu_managed && fibu_prepare_db_for_backup; then :; fi' \
    'load_env; fibu_prepare_rollback HEAD HEAD' \
    'cmd_fibu_rotate token'; do
    : >"$CALLS"
    if FIBU_VOLUME=da fibu_run "$env_file" "$(backup_docker_stub)"'
        S3_GENERATED="$TMP_DIR/merker.s3"
        prepare_backup_host_dir() { :; }; ensure_s3_ready_for_backup() { :; }
        eval "$1"' "$fall" >"$out" 2>&1; then
      cat "$CALLS" >&2; test_fail "open restore did not block: $fall"
    fi
    grep -Fq "fibu-Wiederherstellung nicht abgeschlossen" "$out" || { cat "$out" >&2; test_fail "no reason given: $fall"; }
    assert_contains "$out" "/ablage/fibu-pre-restore/fibu-db-20260102-000000-abc.dump"
    if grep -Eq 'pg_dump|fibu-migrate|fibu-api|fibu-worker|s3 cp' "$CALLS"; then
      cat "$CALLS" >&2; test_fail "side effect before the refusal: $fall"
    fi
  done
  # Compose von Hand: Konsole und fibu-db starten wie immer, die uebrigen
  # fibu-Dienste erhalten leere Verbindungsdateien und beenden sich damit
  # (fibu: packages/db/src/geheimnis.ts, image/migrate-start.sh).
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/merker.s3"
    assert_writer_start_authorized() { :; }; reconcile_n8n_encryption_key_from_volume() { :; }
    load_env; eval "$1"'
  for fall in 'compose --profile fibu up -d --no-deps fibu-api' 'compose --profile fibu start fibu-worker' \
    'COMPOSE_PROFILES=fibu compose up -d' 'compose up -d --no-deps app worker' 'compose restart fibu-db'; do
    rm -rf -- "$laufzeit"; : >"$CALLS"
    fibu_run "$env_file" "$(backup_docker_stub)$stub" "$fall" >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed: $fall"; }
    assert_contains "$out" "erhalten keine Datenbankverbindung und starten nicht"
    for datei in fibu-migrate.superuser-url fibu-migrate.owner-url fibu-api.db-url fibu-worker.db-url; do
      [[ -f "$laufzeit/$datei" && ! -s "$laufzeit/$datei" ]] || test_fail "$fall: $datei still carries the connection"
    done
    for datei in konsole.dienst-token fibu-db.superuser-passwort; do
      [[ -s "$laufzeit/$datei" ]] || test_fail "$fall: $datei is empty"
    done
  done
  # Nur der Restore selbst startet nach dem Tausch etwas mit Verbindung, und zwar
  # allein fibu-migrate (R3): fibu-api bekommt sie erst, wenn der Merker weg ist.
  LZ="$laufzeit" fibu_run "$env_file" "$(backup_docker_stub)"'
    eval "docker_basis() $(declare -f docker | tail -n +2)"
    docker() { [[ "$*" != *" up "*fibu-migrate ]] || cp -- "$LZ/fibu-migrate.owner-url" "$CALLS.eingebunden"; docker_basis "$@"; }'"$stub" run_fibu_migrate >"$out" 2>&1 || { cat "$out" >&2; test_fail "internal start failed"; }
  [[ "$(<"$CALLS.eingebunden")" == postgresql://fibu_owner:* ]] || test_fail "restore starts fibu-migrate without connection"
  [[ ! -s "$laufzeit/fibu-api.db-url" && ! -s "$laufzeit/fibu-worker.db-url" ]] || test_fail "fibu-api or fibu-worker gets the unverified database"
  mv -- "$RESTORE_STATE" "$RESTORE_STATE.weg"
  fibu_run "$env_file" "$(backup_docker_stub)$stub" 'compose --profile fibu up -d --no-deps fibu-api' >"$out" 2>&1 || { cat "$out" >&2; test_fail "internal start failed"; }
  [[ "$(<"$laufzeit/fibu-api.db-url")" == postgresql://fibu_app:* ]] || test_fail "restore starts fibu-api without connection"
  mv -- "$RESTORE_STATE.weg" "$RESTORE_STATE"
  # Wiederanlauf nach einem Full-Backup: fibu bleibt gestoppt, die Konsole startet.
  : >"$CALLS"
  fibu_run "$env_file" "$(backup_docker_stub)"'
    restart_backup_infra() { :; }; smoke_health() { :; }
    start_apps() { printf "start_apps\n" >>"$CALLS"; }
    load_env; restart_after_full_backup' >"$out" 2>&1 || { cat "$out" >&2; test_fail "open restore breaks the restart after a full backup"; }
  assert_contains "$CALLS" "start_apps"
  assert_not_contains "$CALLS" "fibu-api"
  assert_not_contains "$CALLS" "fibu-worker"
  assert_contains "$out" "fibu-api bleibt gestoppt"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
  grep -Eq 'FEHLT +FIBU_RESTORE' "$out" || { cat "$out" >&2; test_fail "doctor does not report the open restore"; }
  fibu_run "$env_file" "$(backup_docker_stub)"'; cmd_fibu_status' >"$out" 2>&1 || { cat "$out" >&2; test_fail "status failed"; }
  assert_contains "$out" "Wiederherstellung: NICHT ABGESCHLOSSEN"
  # Ausweg ohne fibu: disable; danach deployt die Konsole wieder. Zurueck geht
  # es ueber setup --no-start, dann restore.
  fibu_run "$env_file" "$(backup_docker_stub)"'
    images_from_registry() { return 0; }; fibu_set_images_from_state() { :; }; fibu_ensure_backup_schedule() { :; }
    cmd_fibu_setup managed --no-start' >"$out" 2>&1 || { cat "$out" >&2; test_fail "open restore blocks the way back to managed"; }
  fibu_run "$env_file" 'load_env; FIBU_DEPLOYMENT=disabled; configure_fibu_for_env' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "disabled fibu still blocks deploy"; }
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; FIBU_DEPLOYMENT=disabled'
  grep -Eq 'WARN +FIBU_RESTORE' "$out" || { cat "$out" >&2; test_fail "doctor hides the open restore of a disabled fibu"; }
  pass "FP-L1-N02: an unfinished restore blocks deploy, rotation, rollback and backups and withholds the database connection from every fibu service"
}

# FIBU-DIENST-001: Solange ein fibu-Vorgang laeuft (Restore, deploy, ...),
# verweigert jeder andere vor der ersten Wirkung; nur eine Sicherung wartet.
# Gleichzeitig mit einem Restore gebuchte Belege gingen sonst verloren.
test_only_one_fibu_operation_at_a_time() {
  local env_file="$TMP_DIR/sperre.env" out="$TMP_DIR/sperre.out" dump="$TMP_DIR/sperre-dumps/fibu-db-20260101-000000-abc.dump" fall halter code
  export SECRETS_DIR="$TMP_DIR/sperre.geheim" CALLS="$TMP_DIR/sperre.calls" BACKUP_HOST_DIR="$TMP_DIR/sperre.backups"
  managed_env "$env_file"
  mkdir -p "${dump%/*}" "$BACKUP_HOST_DIR"; printf 'PGDMPx' >"$dump"
  ( cd "${dump%/*}" && sha256sum -- "${dump##*/}" >"${dump##*/}.sha256" )
  code="$(backup_docker_stub)"'
    compose() { printf "compose %s\n" "$*" >>"$CALLS"; }
    prepare_backup_host_dir() { :; }; ensure_s3_ready_for_backup() { :; }; smoke_health() { :; }
    eval "$1"'
  ( exec 9>>"$SECRETS_DIR/sperre"; flock 9; printf 'PID 4711 seit 2026-01-01T00:00:00Z' >"$SECRETS_DIR/sperre"; exec sleep 120 ) &
  halter=$!
  until [[ -s "$SECRETS_DIR/sperre" ]]; do sleep 0.1; done
  for fall in \
    "cmd_fibu_restore --file '$dump' --confirm-overwrite RESTORE_FIBU_DATABASE" \
    'load_env; configure_fibu_for_env' \
    'load_env; if fibu_managed && fibu_prepare_db_for_backup; then :; fi' \
    'load_env; fibu_prepare_rollback HEAD HEAD' \
    'cmd_fibu_rotate token' 'cmd_fibu_rotate key' 'cmd_fibu_rotate_siegel' \
    'cmd_fibu_material bedrock-zugang --entfernen' \
    'cmd_fibu_setup managed' 'cmd_fibu_setup disabled' 'fibu_load_env; cmd_fibu_disable'; do
    : >"$CALLS"
    if FIBU_VOLUME=da fibu_run "$env_file" "$code" "$fall" >"$out" 2>&1; then cat "$out" >&2; test_fail "ran beside another fibu operation: $fall"; fi
    grep -Fq "Ein anderer fibu-Vorgang laeuft (PID 4711 seit 2026-01-01T00:00:00Z)" "$out" || { cat "$out" >&2; test_fail "no reason given: $fall"; }
    [[ ! -s "$CALLS" ]] || { cat "$CALLS" >&2; test_fail "side effect before the refusal: $fall"; }
  done
  assert_key_equals "$env_file" FIBU_DEPLOYMENT managed
  : >"$CALLS"
  FIBU_VOLUME=da fibu_run "$env_file" "$code" 'cmd_fibu_backup --zeitplan' >"$out" 2>&1 &
  fall=$!
  until grep -Fq "warte hoechstens 30 min" "$out"; do sleep 0.1; done
  assert_not_contains "$CALLS" "pg_dump"
  kill "$halter"; wait "$halter" 2>/dev/null || true
  wait "$fall" || { cat "$out" >&2; test_fail "scheduled backup did not run after the other operation"; }
  assert_contains "$CALLS" "s3 cp"
  # update ersetzt seinen Prozess (exec) und richtet fibu danach erneut ein.
  # shellcheck disable=SC2016 # Expansion erst in der neuen Shell
  fibu_run "$env_file" 'load_env; configure_fibu_for_env
    ABLAGE="$FIBU_SECRETS_DIR" exec bash -c "$1" _ "$REPO_ROOT/scripts/ops-lib.sh"' '
      set -e; source "$1"; FIBU_SECRETS_DIR="$ABLAGE"
      fibu_sperren; ! ( exec 9>>"$ABLAGE/sperre"; flock -n 9 ) && echo "weiter gesperrt"' >"$out" 2>&1 || { cat "$out" >&2; test_fail "exec lost the lock or blocks itself"; }
  assert_contains "$out" "weiter gesperrt"
  ( exec 9>>"$SECRETS_DIR/sperre"; flock -n 9 ) || test_fail "lock outlives its process"
  pass "while a fibu operation runs every other one refuses before any effect, backups wait and update keeps its lock across exec"
}

# FP-L1-N02 (R1), FIBU-DIENST-001: Vorhandene fibu-Daten galten als "noch keine
# Daten", wenn das Volume keine Kennzeichen von Compose trug (von Hand angelegt)
# oder COMPOSE_PROJECT_NAME nur in der Anmelde-Umgebung stand (cron kennt es
# nicht): Sicherungen entfielen still, deploy begann leere Buecher, und zum
# vorhandenen Bestand entstand ein neuer Siegel-Ring.
# VOLUMES: <name>:<projekt>:<kennzeichen> je Volume; CONTAINER=1: fibu-db
# existiert und laeuft, STEHT=1: ist aber gestoppt; DOCKER_WEG=1: keine Antwort;
# LEER=1: Datenbank ohne Tabelle, FEHLT=1: keine Datenbank fibu.
datenorte_docker_stub() {
  backup_docker_stub
  cat <<'STUB'
eval "docker_basis() $(declare -f docker | tail -n +2)"
docker() {
  local volume name projekt kennzeichen
  case "$*" in
    "ps -a"*|"volume ls"*)
      if [[ "${DOCKER_WEG:-}" == 1 ]]; then echo "Cannot connect to the Docker daemon" >&2; return 1; fi ;;
  esac
  case "$*" in
    "ps -a"*) [[ "${CONTAINER:-}" != 1 ]] || printf 'taxtronik-fibu-db\n' ;;
    *"{{.State.Running}}"*fibu-db) if [[ -e "$CALLS.gestartet" || "${CONTAINER:-}" == 1 && "${STEHT:-}" != 1 ]]; then printf true; else printf false; fi ;;
    "volume ls"*)
      for volume in ${VOLUMES:-}; do
        IFS=: read -r name projekt kennzeichen <<<"$volume"
        [[ "$*" != *compose.project=* || "$* " == *"compose.project=$projekt "* ]] || continue
        [[ "$*" != *label=com.docker.compose.volume=* || -n "$kennzeichen" ]] || continue
        if [[ "$*" == *--format* ]]; then printf '%s %s\n' "$name" "$kennzeichen"; else printf '%s\n' "$name"; fi
      done ;;
    *_prisma_migrations*|*pg_class*) if [[ "${LEER:-}" == 1 ]]; then printf f; else docker_basis "$@"; fi ;;
    *pg_database*) if [[ "${FEHLT:-}" == 1 ]]; then printf f; else docker_basis "$@"; fi ;;
    *) docker_basis "$@" ;;
  esac
}
compose() { printf 'compose %s\n' "$*" >>"$CALLS"; [[ "$*" != *" up "*fibu-db ]] || : >"$CALLS.gestartet"; }
prepare_backup_host_dir() { mkdir -p "$BACKUP_HOST_DIR"; }; ensure_s3_ready_for_backup() { :; }
eval "$1"
STUB
}
test_existing_fibu_data_never_counts_as_none() {
  local env_file="$TMP_DIR/daten.env" out="$TMP_DIR/daten.out" dump="$TMP_DIR/daten-dumps/fibu-db-20260101-000000-abc.dump" fall lage rc ring
  local fremd="kanzlei_fibu-db-data:kanzlei:fibu-db-data"
  export SECRETS_DIR="$TMP_DIR/daten.geheim" CALLS="$TMP_DIR/daten.calls" BACKUP_STAMP="$TMP_DIR/daten.stamp" \
    RESTORE_STATE="$TMP_DIR/daten.merker" BACKUP_HOST_DIR="$TMP_DIR/daten.backups"
  ring="$SECRETS_DIR/siegel-schluesselring.json"
  managed_env "$env_file"
  mkdir -p "${dump%/*}"; printf 'PGDMPx' >"$dump"
  ( cd "${dump%/*}" && sha256sum -- "${dump##*/}" >"${dump##*/}.sha256" )
  export FIBU_VOLUME=echt
  lauf() { : >"$CALLS"; rm -f -- "$CALLS.gestartet"; rc=0; fibu_run "$env_file" "$(datenorte_docker_stub)" "$1" >"$out" 2>&1 || rc=$?; }

  # Von Hand angelegt, Projektname wie Compose; nur der Container.
  for lage in "0 compose_fibu-db-data::" "1 "; do
    export CONTAINER="${lage%% *}" VOLUMES="${lage#* }"
    for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan' 'load_env; start_fibu_for_deploy'; do
      lauf "$fall"
      [[ "$rc" == 0 ]] || { cat "$out" >&2; test_fail "$lage: $fall failed"; }
      grep -Fq "pg_dump -U fibu" "$CALLS" || { cat "$out" >&2; test_fail "$lage: $fall silently skipped the backup of existing data"; }
    done
    mv -- "$ring" "$ring.weg"
    lauf 'load_env; configure_fibu_for_env'
    [[ "$rc" != 0 && ! -e "$ring" ]] || test_fail "$lage: a new seal ring appeared beside existing data"
    assert_contains "$out" "Die fibu-Datenbank existiert, der Siegel-Schluesselring fehlt"
    mv -- "$ring.weg" "$ring"
  done

  # fibu-db laeuft unter dem anderen Projektnamen: Die Sicherung erreicht den
  # Container trotzdem. deploy dagegen legte ein leeres Volume daneben an und
  # scheiterte am vergebenen Containernamen (so bei echtem Compose).
  export CONTAINER=1 VOLUMES="$fremd"
  for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan'; do
    lauf "$fall"
    [[ "$rc" == 0 ]] && grep -Fq "pg_dump -U fibu" "$CALLS" || { cat "$out" >&2; test_fail "$fall does not back up the running fibu-db of another project name"; }
  done

  # Nur unter einem anderen Projektnamen (ohne Container, laufend beim deploy,
  # gestoppt), oder Docker antwortet nicht: Fehler vor jeder Wirkung, auch im
  # Zeitplan.
  for lage in "0 0 0 $fremd" "1 0 0 $fremd" "1 1 0 $fremd" "0 0 1 "; do
    read -r CONTAINER STEHT DOCKER_WEG VOLUMES <<<"$lage"
    export CONTAINER STEHT DOCKER_WEG VOLUMES
    for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan' 'load_env; start_fibu_for_deploy' 'load_env; start_fibu_services' \
      "cmd_fibu_restore --file '$dump' --confirm-overwrite RESTORE_FIBU_DATABASE"; do
      [[ "$lage $fall" != "1 0 "*cmd_fibu_backup* ]] || continue # laeuft: oben
      lauf "$fall"
      [[ "$rc" != 0 ]] || { cat "$out" >&2; test_fail "$lage: $fall treats data elsewhere as no data"; }
      if grep -Eq '^compose|pg_dump' "$CALLS"; then cat "$CALLS" >&2; test_fail "$lage: $fall started on an empty volume"; fi
      if (( DOCKER_WEG == 1 )); then assert_contains "$out" "Docker nennt weder Container noch Volumes"
      else assert_contains "$out" "fibu-Daten liegen im Volume kanzlei_fibu-db-data, Compose verwendet aber compose_fibu-db-data"; fi
    done
    mv -- "$ring" "$ring.weg"
    for fall in 'load_env; configure_fibu_for_env' 'cmd_fibu_setup managed --no-start'; do
      lauf "$fall"
      [[ "$rc" != 0 && ! -e "$ring" ]] || { cat "$out" >&2; test_fail "$lage: $fall made a new seal ring"; }
    done
    mv -- "$ring.weg" "$ring"
  done
  # Neben dem eigenen, leeren Volume (z. B. von Hand gestartet): kein erster Start.
  export CONTAINER=0 STEHT=0 DOCKER_WEG=0 VOLUMES="compose_fibu-db-data:compose:fibu-db-data $fremd"
  mv -- "$BACKUP_STAMP" "$BACKUP_STAMP.weg"; mv -- "$BACKUP_HOST_DIR" "$BACKUP_HOST_DIR.weg"
  for fall in 'cmd_fibu_backup --zeitplan' 'load_env; start_fibu_for_deploy'; do
    LEER=1 lauf "$fall"
    [[ "$rc" != 0 ]] || { cat "$out" >&2; test_fail "$fall began empty books beside existing data"; }
    assert_contains "$out" "Die fibu-Datenbank ist leer oder fehlt. fibu-Daten liegen im Volume kanzlei_fibu-db-data"
    assert_not_contains "$CALLS" "fibu-migrate"
    # Fehlt im eigenen Volume die Datenbank ganz, riet die CLI zum Restore: Der
    # aeltere Dump haette die Buecher im anderen Volume ersetzt.
    FEHLT=1 lauf "$fall"
    [[ "$rc" != 0 ]] || { cat "$out" >&2; test_fail "$fall goes on without the database fibu"; }
    assert_contains "$out" "Die Datenbank fibu fehlt. fibu-Daten liegen im Volume kanzlei_fibu-db-data, Compose verwendet aber compose_fibu-db-data"
    assert_not_contains "$out" "taxtronik fibu restore"
    FEHLT=1 VOLUMES="${VOLUMES%% *}" lauf "$fall"
    [[ "$rc" != 0 ]] || { cat "$out" >&2; test_fail "$fall goes on without the database fibu"; }
    assert_contains "$out" "Die Datenbank fibu fehlt. Wiederherstellen: ./taxtronik fibu restore"
    assert_not_contains "$CALLS" "fibu-migrate"
  done
  rm -rf -- "$BACKUP_HOST_DIR"; mv -- "$BACKUP_STAMP.weg" "$BACKUP_STAMP"; mv -- "$BACKUP_HOST_DIR.weg" "$BACKUP_HOST_DIR"
  export VOLUMES="$fremd"
  # shellcheck disable=SC2016 # Expansion erst in doctor_rows
  doctor_rows "$env_file" "$out" "$(datenorte_docker_stub | sed '$d')"'
    eval "docker_orte() $(declare -f docker | tail -n +2)"
    docker() { [[ "$1" != inspect ]] || return 1; docker_orte "$@"; }'
  grep -E 'FEHLT +FIBU_VOLUME' "$out" | grep -Fq kanzlei_fibu-db-data || { cat "$out" >&2; test_fail "doctor hides data under another project name"; }
  # Ohne laufendes fibu-db (kein Container, gestoppt) ist offen, ob das eigene
  # Volume leer ist: Hinweis statt Fehler, aber nie Schweigen.
  rm -f -- "$CALLS.gestartet"
  for fall in weg gestoppt; do
    for lage in "compose_fibu-db-data:compose:fibu-db-data $fremd" "compose_fibu-db-data:compose:fibu-db-data"; do
      # shellcheck disable=SC2016 # Expansion erst in doctor_rows
      FALL="$fall" STEHT=1 VOLUMES="$lage" doctor_rows "$env_file" "$out" "$(datenorte_docker_stub | sed '$d')"'
        eval "docker_orte() $(declare -f docker | tail -n +2)"
        docker() { [[ "$1 $FALL" != "inspect weg" ]] || return 1; docker_orte "$@"; }'
      if [[ "$lage" == *kanzlei* ]]; then
        grep -E 'WARN +FIBU_VOLUME' "$out" | grep -Fq kanzlei_fibu-db-data || { cat "$out" >&2; test_fail "$fall: doctor hides data beside the own volume"; }
      else
        assert_not_contains "$out" "FIBU_VOLUME"
      fi
    done
  done
  # Mit dem Namen in der .env sind es die eigenen Daten.
  printf 'COMPOSE_PROJECT_NAME=kanzlei\n' >>"$env_file"
  lauf 'cmd_fibu_backup --zeitplan'
  [[ "$rc" == 0 ]] && grep -Fq "pg_dump -U fibu" "$CALLS" || { cat "$out" >&2; test_fail "COMPOSE_PROJECT_NAME from .env ignored"; }

  # Volume verschwunden, aber es gab Sicherungen: Verlust, nicht "noch keine Daten".
  export VOLUMES=""
  [[ -s "$BACKUP_STAMP" ]] || test_fail "Testaufbau: kein Stempel"
  lauf 'cmd_fibu_backup --zeitplan'
  [[ "$rc" != 0 ]] || test_fail "a lost volume counts as no data yet"
  assert_contains "$out" "es gab schon Daten"
  rm -rf -- "$BACKUP_STAMP" "$BACKUP_HOST_DIR"
  lauf 'cmd_fibu_backup --zeitplan'
  [[ "$rc" == 0 ]] || { cat "$out" >&2; test_fail "backup before the first start failed"; }
  assert_contains "$out" "Noch keine fibu-Daten vorhanden"
  pass "FP-L1-N02: a hand-made volume, a foreign project name, a lost volume or a silent docker never count as 'no fibu data yet'"
}

# FP-L1-N10: Scheitert der Upload, bleibt der lokale Dump liegen; die Rotation
# haelt trotzdem FIBU_BACKUP_KEEP ein, und der Lauf meldet den Fehler.
test_schedule_rotates_although_the_upload_fails() {
  local env_file="$TMP_DIR/rot-upload.env" out="$TMP_DIR/rot-upload.out" lauf ziel="$TMP_DIR/rot-upload.backups/fibu-zeitplan"
  export SECRETS_DIR="$TMP_DIR/rot-upload.geheim" CALLS="$TMP_DIR/rot-upload.calls" BACKUP_STAMP="$TMP_DIR/rot-upload.stamp"
  export BACKUP_HOST_DIR="$TMP_DIR/rot-upload.backups"
  managed_env "$env_file"
  printf 'FIBU_BACKUP_KEEP=2\n' >>"$env_file"
  mkdir -p "$ziel"
  for lauf in 1 2 3 4; do
    printf 'PGDMPalt' >"$ziel/fibu-db-2026010$lauf-014500-abc.dump"
    printf 'x\n' >"$ziel/fibu-db-2026010$lauf-014500-abc.dump.sha256"
  done
  : >"$CALLS"
  if FIBU_VOLUME=da fibu_run "$env_file" "$(backup_docker_stub)"'
      prepare_backup_host_dir() { :; }; ensure_s3_ready_for_backup() { :; }
      upload_fibu_backup() { return 1; }
      cmd_fibu_backup --zeitplan' >"$out" 2>&1; then
    test_fail "a failed upload was reported as success"
  fi
  assert_contains "$out" "der Upload in den Backup-Bucket ist fehlgeschlagen"
  [[ "$(find "$ziel" -name 'fibu-db-*.dump' | wc -l)" == "2" ]] || \
    { cat "$out" >&2; test_fail "local dumps not rotated: $(find "$ziel" -name 'fibu-db-*.dump' | wc -l) instead of 2"; }
  [[ "$(find "$ziel" -name 'fibu-db-*.dump.sha256' | wc -l)" == "2" ]] || test_fail "checksum files not rotated"
  [[ -f "$ziel/fibu-db-20260104-014500-abc.dump" ]] || test_fail "rotation removed a newer dump first"
  [[ ! -e "$BACKUP_STAMP" ]] || test_fail "a failed upload wrote the success stamp"
  pass "FP-L1-N10: the schedule keeps FIBU_BACKUP_KEEP local dumps even while the upload fails, and still reports the failure"
}

# FP-L1-N10: `fibu backup` und der Zeitplan prueften zuerst den Object Store
# und endeten ohne ihn, bevor ein Dump entstand. Der Dump entsteht zuerst; ohne
# Upload endet der Lauf mit Fehler und ohne Erfolgsstempel.
test_backup_dumps_locally_before_it_needs_the_object_store() {
  local env_file="$TMP_DIR/ohne-s3.env" out="$TMP_DIR/ohne-s3.out" fall ziel dump stub
  export SECRETS_DIR="$TMP_DIR/ohne-s3.geheim" CALLS="$TMP_DIR/ohne-s3.calls" BACKUP_STAMP="$TMP_DIR/ohne-s3.stamp"
  managed_env "$env_file"
  export FIBU_VOLUME=da
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    prepare_backup_host_dir() { mkdir -p "$BACKUP_HOST_DIR"; }
    ensure_s3_ready_for_backup() { [[ -n "${S3_WIEDER_DA:-}" ]] || die "S3-Preflight fehlgeschlagen (Attrappe)."; : >"$CALLS.s3"; }
    upload_fibu_backup() { printf "upload\n" >>"$CALLS"; [[ -e "$CALLS.s3" ]]; }
    eval "$1"'
  for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan'; do
    export BACKUP_HOST_DIR="$TMP_DIR/ohne-s3.backups${fall//[^a-z]/-}"
    ziel="$BACKUP_HOST_DIR"; [[ "$fall" != *zeitplan ]] || ziel+=/fibu-zeitplan
    : >"$CALLS"
    if fibu_run "$env_file" "$(backup_docker_stub)$stub" "$fall" >"$out" 2>&1; then test_fail "$fall: missing upload reported as success"; fi
    dump="$(find "$ziel" -maxdepth 1 -name 'fibu-db-*.dump' 2>/dev/null)"
    [[ -f "$dump" ]] || { cat "$out" >&2; test_fail "$fall: no local dump while the object store is unreachable"; }
    ( cd "$ziel" && sha256sum --check --quiet -- "${dump##*/}.sha256" ) || test_fail "$fall: checksum missing"
    assert_contains "$out" "fibu-Dump liegt lokal ($dump), der Upload in den Backup-Bucket ist fehlgeschlagen"
    [[ ! -e "$BACKUP_STAMP" ]] || test_fail "$fall: success stamp without upload"
  done
  # Veraltete Zugangsdaten des Object Stores: wie bisher neu laden, dann hochladen.
  export BACKUP_HOST_DIR="$TMP_DIR/ohne-s3.wieder-da"
  : >"$CALLS"
  S3_WIEDER_DA=1 fibu_run "$env_file" "$(backup_docker_stub)$stub" cmd_fibu_backup >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "no upload after the object store was repaired"; }
  [[ -s "$BACKUP_STAMP" ]] || test_fail "no stamp after a complete backup"
  pass "FP-L1-N10: an unreachable object store costs the upload, never the local dump, and the run still ends with an error"
}

# FP-L1-N10: Rotiert wurde nur nach einem gelungenen Dump. War die Ablage voll,
# blieb sie es, auch nach dem Senken von FIBU_BACKUP_KEEP. Es bleiben immer
# mindestens KEEP brauchbare Sicherungen, auch wenn der Dump scheitert.
test_schedule_makes_room_without_giving_up_good_backups() {
  local env_file="$TMP_DIR/rot-voll.env" out="$TMP_DIR/rot-voll.out" ziel="$TMP_DIR/rot-voll.backups/fibu-zeitplan" tag neu stub
  export SECRETS_DIR="$TMP_DIR/rot-voll.geheim" CALLS="$TMP_DIR/rot-voll.calls" BACKUP_STAMP="$TMP_DIR/rot-voll.stamp"
  export BACKUP_HOST_DIR="$TMP_DIR/rot-voll.backups"
  managed_env "$env_file"
  export FIBU_VOLUME=da
  printf 'FIBU_BACKUP_KEEP=2\n' >>"$env_file"
  # Platz fuer PLATZ Dumps, unfertige eingeschlossen.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    prepare_backup_host_dir() { :; }; ensure_s3_ready_for_backup() { :; }; upload_fibu_backup() { :; }
    eval "docker_basis() $(declare -f docker | tail -n +2)"
    docker() {
      if [[ "$*" == *" pg_dump "* ]] && (( $(find "$BACKUP_HOST_DIR/fibu-zeitplan" -name "*.dump" ! -empty | wc -l) >= PLATZ )); then
        printf PGD; echo "write /dev/stdout: no space left on device" >&2; return 1
      fi
      docker_basis "$@"
    }
    cmd_fibu_backup --zeitplan'
  ablage() {
    rm -rf -- "$ziel"; mkdir -p "$ziel"
    for tag in "$@"; do
      printf 'PGDMPalt' >"$ziel/fibu-db-$tag-014500-abc.dump"
      ( cd "$ziel" && sha256sum -- "fibu-db-$tag-014500-abc.dump" >"fibu-db-$tag-014500-abc.dump.sha256" )
    done
  }
  lauf() { PLATZ="$1" fibu_run "$env_file" "$(backup_docker_stub)$stub" >"$out" 2>&1; }
  bestand() { find "$ziel" -maxdepth 1 -name 'fibu-db-*.dump' -printf '%f\n' | LC_ALL=C sort | cut -c9-16 | tr '\n' ' '; }

  # Voll durch mehr als KEEP Dumps und den Rest eines hart abgebrochenen Laufs.
  ablage 20260101 20260102 20260103
  mkdir "$ziel/.fibu-db-abcdEFGH"; printf 'PGDMPhalb' >"$ziel/.fibu-db-abcdEFGH/fibu-db-20260104-014500-abc.dump"
  lauf 3 || { cat "$out" >&2; test_fail "a full store stays full although it holds more than FIBU_BACKUP_KEEP dumps"; }
  neu="$(date -u +%Y%m%d)"
  [[ "$(bestand)" == "20260103 $neu " ]] || test_fail "after making room: $(bestand)"
  [[ -z "$(find "$ziel" -name '.fibu-db-*')" ]] || test_fail "leftover of the aborted run still occupies the store"
  # Voll mit genau KEEP Dumps: Der Lauf scheitert, keiner davon faellt.
  ablage 20260101 20260102
  if lauf 2; then test_fail "a failed dump was reported as success"; fi
  [[ "$(bestand)" == "20260101 20260102 " ]] || test_fail "good backups given up for a failed one: $(bestand)"
  # Ein Dump ohne Pruefsumme laesst sich nicht einspielen und zaehlt nicht.
  ablage 20260101 20260102 20260103
  rm -- "$ziel/fibu-db-20260103-014500-abc.dump.sha256"
  if lauf 0; then test_fail "a failed dump was reported as success"; fi
  [[ "$(bestand)" == "20260101 20260102 20260103 " ]] || test_fail "a dump without checksum replaced a good one: $(bestand)"
  # Zurueckgestellte Uhr: Aeltere Sicherungen tragen eine Zeit aus der Zukunft.
  ablage 20990101 20990102 20260101
  lauf 9 || { cat "$out" >&2; test_fail "backup after the clock was set back failed"; }
  [[ "$(bestand)" == "20260101 $neu " ]] || test_fail "clock set back: $(bestand)"
  [[ -f "$ziel/$(sed -n 's/^datei=//p' "$BACKUP_STAMP")" ]] || test_fail "rotation deleted the dump of its own run"
  pass "FP-L1-N10: rotation makes room before the dump, keeps FIBU_BACKUP_KEEP usable backups and never the running dump's"
}

# FP-L1-N10 (R2): Liegen Ablage, Protokoll und PostgreSQL auf derselben vollen
# Platte, antwortet fibu-db erst wieder, wenn Platz frei ist. Rotiert wurde aber
# erst nach der Datenbankpruefung, und schon die erste Zeile ins volle Protokoll
# beendete den Lauf: Jede Nacht scheiterte erneut, die ueberzaehligen Dumps blieben.
test_schedule_makes_room_before_the_database_must_answer() {
  local env_file="$TMP_DIR/rot-pg.env" out="$TMP_DIR/rot-pg.out" ziel="$TMP_DIR/rot-pg.backups/fibu-zeitplan" stub protokoll tag
  export SECRETS_DIR="$TMP_DIR/rot-pg.geheim" CALLS="$TMP_DIR/rot-pg.calls" BACKUP_STAMP="$TMP_DIR/rot-pg.stamp"
  export BACKUP_HOST_DIR="$TMP_DIR/rot-pg.backups" RESTORE_STATE="$TMP_DIR/rot-pg.merker"
  managed_env "$env_file"
  export FIBU_VOLUME=da
  printf 'FIBU_BACKUP_KEEP=2\n' >>"$env_file"
  # Voll ist die Platte, solange mehr als PLATZ Dumps (auch unfertige) daliegen.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    upload_fibu_backup() { :; }
    fibu_wait_db_healthy() {
      (( $(find "$BACKUP_HOST_DIR/fibu-zeitplan" -name "*.dump" | wc -l) <= PLATZ )) || die "fibu-db nach 120 s nicht bereit."
    }
    cmd_fibu_backup --zeitplan'
  anlegen() {
    rm -rf -- "$ziel"; mkdir -p "$ziel/.fibu-db-abcdEFGH"
    printf 'PGDMPhalb' >"$ziel/.fibu-db-abcdEFGH/fibu-db-20260105-014500-abc.dump"
    for tag in 20260101 20260102 20260103 20260104; do
      printf 'PGDMPalt' >"$ziel/fibu-db-$tag-014500-abc.dump"; printf 'x\n' >"$ziel/fibu-db-$tag-014500-abc.dump.sha256"
    done
  }
  vorhanden() { find "$ziel" -name '*.dump' -printf '%f\n' | LC_ALL=C sort | cut -c9-16 | tr '\n' ' '; }
  # Bleibt das Protokoll dauerhaft voll, endet der Lauf mit Fehler, aber nach dem
  # Dump. Im Hintergrund: In einer Bedingung waere set -e unwirksam.
  for protokoll in "$out" /dev/full; do
    anlegen; : >"$CALLS"
    PLATZ=2 fibu_run "$env_file" "$(backup_docker_stub)$stub" >"$protokoll" 2>"$out.err" &
    wait "$!" || [[ "$protokoll" == /dev/full ]] || { cat "$out.err" >&2; test_fail "the store stays full because the database is asked first"; }
    [[ "$(vorhanden)" == "20260104 $(date -u +%Y%m%d) " ]] || { cat "$out.err" >&2; test_fail "log $protokoll: $(vorhanden)"; }
  done
  # Die Datenbank kommt trotzdem nicht zurueck: Fehler, die KEEP neuesten bleiben.
  anlegen
  if PLATZ=0 fibu_run "$env_file" "$(backup_docker_stub)$stub" >"$out" 2>&1; then test_fail "an unavailable database was reported as success"; fi
  [[ "$(vorhanden)" == "20260103 20260104 " ]] || test_fail "without database: $(vorhanden)"
  # Offener Merker: Jeder Dump kann der sein, den der Restore braucht.
  anlegen
  printf 'format=1\nphase=einspielen\n' >"$RESTORE_STATE"
  if PLATZ=9 fibu_run "$env_file" "$(backup_docker_stub)$stub" >"$out" 2>&1; then test_fail "backup behind an open restore"; fi
  [[ "$(vorhanden)" == "20260101 20260102 20260103 20260104 20260105 " ]] || test_fail "rotated behind an open restore: $(vorhanden)"
  pass "FP-L1-N10: the schedule makes room before it needs the database or its log, keeps FIBU_BACKUP_KEEP dumps and nothing falls behind an open restore"
}

# Fuehrt $2 mit seinen Argumenten in fibu_run aus, waehrend ein anderer Vorgang
# die fibu-Sperre haelt; sobald der Lauf wartet, aendert der sed-Ausdruck $1 die
# .env, und die Sperre wird frei. Umgebung: ENV_DATEI, OUT, SECRETS_DIR. Im
# Hintergrund aufrufen: In einer Bedingung waere set -e unwirksam.
sicherung_wartet() {
  local aenderung="$1" halter lauf
  shift
  rm -f -- "$OUT.gesperrt"; : >"$OUT"
  ( exec 9>>"$SECRETS_DIR/sperre"; flock 9; : >"$OUT.gesperrt"; exec sleep 120 ) &
  halter=$!
  until [[ -e "$OUT.gesperrt" ]]; do sleep 0.1; done
  fibu_run "$ENV_DATEI" "$@" >"$OUT" 2>&1 &
  lauf=$!
  until grep -Fq "warte hoechstens 30 min" "$OUT" || ! kill -0 "$lauf" 2>/dev/null; do sleep 0.1; done
  sed -i "$aenderung" "$ENV_DATEI"
  kill "$halter"; wait "$halter" 2>/dev/null || true
  wait "$lauf"
}

# Eine Sicherung liest die .env lange vor ihrem fibu-Teil: Sie wartet auf die
# Sperre oder sichert erst die Konsole. Wurde fibu inzwischen abgeschaltet,
# startet sie fibu-db nicht wieder.
test_backup_respects_a_disable_in_the_meantime() {
  local env_file="$TMP_DIR/abgeschaltet.env" out="$TMP_DIR/abgeschaltet.out" fall stub
  export SECRETS_DIR="$TMP_DIR/abgeschaltet.geheim" CALLS="$TMP_DIR/abgeschaltet.calls" BACKUP_HOST_DIR="$TMP_DIR/abgeschaltet.backups"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    compose() { printf "compose %s\n" "$*" >>"$CALLS"; }
    prepare_backup_host_dir() { :; }; ensure_s3_ready_for_backup() { :; }
    preflight_common() { :; }; assert_production_env() { :; }; start_infra() { :; }
    wait_postgres_healthy() { :; }; wait_seaweedfs_healthy() { :; }; sync_postgres_roles_from_env() { :; }
    backup_tcms_with_upload() { :; }
    run_backup() { sed -i "$ABSCHALTEN" "$ENVFILE"; }
    eval "$1"'
  export ABSCHALTEN='s/^FIBU_DEPLOYMENT=.*/FIBU_DEPLOYMENT=disabled/'
  for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan' 'cmd_backup'; do
    managed_env "$env_file"
    export FIBU_VOLUME=da
    : >"$CALLS"
    if [[ "$fall" == cmd_backup ]]; then
      fibu_run "$env_file" "$(backup_docker_stub)$stub" "$fall" >"$out" 2>&1 &
    else
      ENV_DATEI="$env_file" OUT="$out" sicherung_wartet "$ABSCHALTEN" "$(backup_docker_stub)$stub" "$fall" &
    fi
    wait "$!" || { cat "$out" >&2; test_fail "$fall: a disabled fibu makes the backup fail"; }
    if grep -Eq 'fibu-db|pg_dump|s3 cp' "$CALLS"; then cat "$CALLS" >&2; test_fail "$fall: touched fibu-db after fibu disable"; fi
    assert_contains "$out" "fibu ist inzwischen abgeschaltet"
  done
  pass "a backup that waited for the lock or for the main dump leaves a fibu disabled in the meantime alone"
}

# FP-L1-N10: Zahl und Ablage las die CLI vor dem Warten. Wer FIBU_BACKUP_KEEP
# waehrend eines deploy erhoehte oder entfernte (Standard 14), verlor im
# wartenden Lauf trotzdem gute Dumps; nach einem Wechsel der Ablage landete der
# Dump in der alten.
test_waiting_backup_uses_the_settings_of_the_time_it_runs() {
  local env_file="$TMP_DIR/wartet.env" out="$TMP_DIR/wartet.out" alt="$TMP_DIR/wartet.alt" neu="$TMP_DIR/wartet.neu" fall tag code
  export SECRETS_DIR="$TMP_DIR/wartet.geheim" CALLS="$TMP_DIR/wartet.calls" BACKUP_STAMP="$TMP_DIR/wartet.stamp"
  export ENV_DATEI="$env_file" OUT="$out"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  code="$(backup_docker_stub)"$'\n''eval "$1"'
  for fall in 's/^FIBU_BACKUP_KEEP=.*/FIBU_BACKUP_KEEP=10/' '/^FIBU_BACKUP_KEEP=/d'; do
    managed_env "$env_file"
    printf 'FIBU_BACKUP_KEEP=2\nBACKUP_HOST_DIR=%s\n' "$alt" >>"$env_file"
    rm -rf -- "$alt"; mkdir -p "$alt/fibu-zeitplan"
    for tag in 20260101 20260102 20260103 20260104; do
      printf 'PGDMPalt' >"$alt/fibu-zeitplan/fibu-db-$tag-014500-abc.dump"
      ( cd "$alt/fibu-zeitplan" && sha256sum -- "fibu-db-$tag-014500-abc.dump" >"fibu-db-$tag-014500-abc.dump.sha256" )
    done
    FIBU_VOLUME=da sicherung_wartet "$fall" "$code" 'cmd_fibu_backup --zeitplan' &
    wait "$!" || { cat "$out" >&2; test_fail "waiting backup failed ($fall)"; }
    [[ "$(find "$alt/fibu-zeitplan" -name 'fibu-db-*.dump' | wc -l)" == 5 ]] || \
      { cat "$out" >&2; test_fail "good backups removed by the number read before the wait ($fall)"; }
  done
  for fall in 'cmd_fibu_backup' 'cmd_fibu_backup --zeitplan'; do
    managed_env "$env_file"
    printf 'BACKUP_HOST_DIR=%s\n' "$alt" >>"$env_file"
    rm -rf -- "$alt" "$neu"
    FIBU_VOLUME=da sicherung_wartet "s|^BACKUP_HOST_DIR=.*|BACKUP_HOST_DIR=$neu|" "$code" "$fall" &
    wait "$!" || { cat "$out" >&2; test_fail "$fall: waiting backup failed"; }
    [[ "$(find "$neu" -name 'fibu-db-*.dump' 2>/dev/null | wc -l)" == 1 && ! -e "$alt" ]] || \
      { cat "$out" >&2; test_fail "$fall: dump written to the store configured before the wait"; }
  done
  pass "FP-L1-N10: a backup that waited uses FIBU_BACKUP_KEEP and BACKUP_HOST_DIR as they are when it runs"
}

# FP-G2-N02: Endet der Restore mit offenem Merker, verlieren die Dienste ihre
# Datenbankverbindung sofort, nicht erst beim naechsten Compose-Aufruf: `docker
# start` nimmt vorhandene Container ohne ihn. Nach kill -9 meldet doctor die
# noch gefuellten Dateien.
test_aborted_restore_withdraws_the_database_connection_at_once() {
  local env_file="$TMP_DIR/entzug.env" out="$TMP_DIR/entzug.out" dump="$TMP_DIR/entzug-dumps/fibu-db-20260101-000000-abc.dump"
  local lz="$TMP_DIR/entzug.geheim.betrieb/fibu-laufzeit" fall datei stub
  export SECRETS_DIR="$TMP_DIR/entzug.geheim" CALLS="$TMP_DIR/entzug.calls" RESTORE_STATE="$TMP_DIR/entzug.merker" BACKUP_HOST_DIR="$TMP_DIR/entzug.backups"
  managed_env "$env_file"
  mkdir -p "${dump%/*}"; printf 'PGDMPx' >"$dump"
  ( cd "${dump%/*}" && sha256sum -- "${dump##*/}" >"${dump##*/}.sha256" )
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/entzug.s3"
    eval "docker_basis() $(declare -f docker | tail -n +2)"
    docker() {
      case "$FALL $*" in
        # Waehrend der Migration startet jemand fibu-api von Hand.
        "migration wait "*) : >"$CALLS.api-laeuft"; printf 1; return 0 ;;
        *" stop "*fibu-api*) rm -f -- "$CALLS.api-laeuft" ;;
        *State.Running*fibu-api) [[ ! -e "$CALLS.api-laeuft" ]] || printf true; return 0 ;;
        "leer exec "*"-d fibu "*_prisma_migrations*|"leer exec "*pg_class*) printf f; return 0 ;;
        "leer exec -i "*"--single-transaction") cat >/dev/null; return 1 ;;
      esac
      docker_basis "$@"
    }
    cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE'
  for fall in migration leer; do
    rm -f -- "$RESTORE_STATE"; : >"$CALLS"
    if FALL="$fall" fibu_run "$env_file" "$(backup_docker_stub)$stub" "$dump" >"$out" 2>&1; then test_fail "$fall: restore succeeded"; fi
    [[ -e "$RESTORE_STATE" ]] || { cat "$out" >&2; test_fail "$fall: no open marker"; }
    for datei in fibu-migrate.superuser-url fibu-migrate.owner-url fibu-api.db-url fibu-worker.db-url; do
      [[ -f "$lz/$datei" && ! -s "$lz/$datei" ]] || { cat "$out" >&2; test_fail "$fall: $datei still carries the connection after the abort"; }
    done
    [[ -s "$lz/konsole.dienst-token" ]] || test_fail "$fall: the console lost its token"
    [[ ! -e "$CALLS.api-laeuft" ]] || { cat "$out" >&2; test_fail "$fall: fibu-api started by hand keeps the unverified database behind the open marker"; }
  done
  # Nach dem Tausch bekommt nur fibu-migrate die Verbindung; nach einem harten
  # Abbruch bleiben seine Dateien gefuellt.
  fibu_run "$env_file" 'load_env; fibu_geheimnisse_laden; _TAXTRONIK_INTERNAL_FIBU_MIGRATE=1 fibu_laufzeit_bereitstellen managed' >"$out" 2>&1
  [[ -s "$lz/fibu-migrate.superuser-url" && -s "$lz/fibu-migrate.owner-url" ]] || test_fail "Testaufbau: connection file is empty"
  [[ ! -s "$lz/fibu-api.db-url" && ! -s "$lz/fibu-worker.db-url" ]] || test_fail "the running restore hands the unverified database to fibu-api or fibu-worker"
  if [[ "$(id -u)" == "0" ]]; then
    doctor_rows "$env_file" "$out" "$(live_docker_stub)"
    grep -E 'FEHLT +FIBU_LAUFZEIT' "$out" | grep -F "fibu-migrate.superuser-url" | grep -Fq "./taxtronik fibu restore" || \
      { cat "$out" >&2; test_fail "doctor calls filled connection files up to date behind an open restore"; }
    fibu_run "$env_file" 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed' >"$out" 2>&1
    doctor_rows "$env_file" "$out" "$(live_docker_stub)"
    grep -Eq 'OK +FIBU_LAUFZEIT' "$out" || { cat "$out" >&2; test_fail "doctor rejects withdrawn connections"; }
  fi
  pass "FP-G2-N02: an aborted restore stops services and withdraws the database connection at once, only fibu-migrate ever gets it, and doctor reports files that still carry it"
}

# FP-L1-N02, FIBU-DIENST-001: Trifft ein Signal die Sicherung zweimal kurz
# nacheinander, bleibt trotzdem kein Dump im Klartext im Zwischenverzeichnis, und
# ein fertiger Dump behaelt seine Pruefsumme, an welcher Stelle des Aufraeumens das
# zweite auch kommt. Frueher entfiel oder endete das Aufraeumen damit.
test_repeated_signal_leaves_no_plain_dump_behind() {
  local env_file="$TMP_DIR/doppelsig.env" out="$TMP_DIR/doppelsig.out" dest="$TMP_DIR/doppelsig-ziel" fall stelle rc
  export SECRETS_DIR="$TMP_DIR/doppelsig.geheim" CALLS="$TMP_DIR/doppelsig.calls" MARKE="$TMP_DIR/doppelsig.marke"
  managed_env "$env_file"
  for fall in HUP INT TERM INT-fertig; do
    # 0: zwischen zwei Dateien, die ein Aufruf von rm loescht.
    for stelle in 0 1 2 3 4 5; do
      rm -rf -- "$dest"; mkdir -p "$dest"; rm -f -- "$MARKE.zweites"
      # shellcheck disable=SC2016 # Expansion erst in fibu_run
      FALL="$fall" STELLE="$stelle" fibu_run_gruppe "$env_file" "$(backup_docker_stub)"'
        eval "docker_basis() $(declare -f docker | tail -n +2)"
        docker() {
          docker_basis "$@"
          case "$FALL $*" in *-fertig*) ;; *" pg_dump "*) kill -s "$FALL" 0; sleep 10 ;; esac
        }
        rm() {
          local datei
          for datei in "$@"; do
            [[ "$datei" != -* ]] || continue
            command rm -f -- "$datei"
            [[ "$STELLE" != 0 || -e "$MARKE.zweites" ]] || { : >"$MARKE.zweites"; kill -s "${FALL%%-*}" "$BASHPID"; }
          done
        }
        load_env; '"$(zweites_signal dienst_dump_aufraeumen "$stelle")"'
        fibu_publish_dump "$1" fibu-db-20260101-000000-abc.dump; exit "$?"' "$dest" >"$out" 2>&1
      rc=0
      { wait "$!" || rc=$?; } 2>/dev/null # ohne "Hangup" der Test-Shell
      [[ -e "$MARKE.zweites" ]] || { cat "$out" >&2; test_fail "Testaufbau $fall/$stelle: no second signal"; }
      (( rc != 0 )) || test_fail "$fall/$stelle: an interrupted backup reports success"
      [[ -z "$(find "$dest" -mindepth 1 -maxdepth 1 -name '.fibu-db-*')" ]] || \
        { cat "$out" >&2; find "$dest" >&2; test_fail "$fall/$stelle: the plain dump of the interrupted backup stays behind"; }
      if [[ "$fall" == *-fertig ]]; then
        ( cd "$dest" && sha256sum --check --quiet -- fibu-db-20260101-000000-abc.dump.sha256 ) || test_fail "$fall/$stelle: the finished dump lost its checksum"
      else
        [[ -z "$(ls -A "$dest")" ]] || test_fail "$fall/$stelle: the interrupted backup leaves files behind"
      fi
    done
  done
  pass "FP-L1-N02: a repeated signal leaves neither a plain dump nor a dump without checksum behind"
}

# FP-L1-N02, FP-G2-N02, FIBU-DIENST-001: Dasselbe beim Restore. Ohne Aufraeumen
# blieben die eingespielte Datenbank, die Verbindungsdateien, ein von Hand
# gestarteter Dienst und der Mensch ohne Auskunft zurueck, welcher Stand gilt.
# Stellen: Befehlsersetzungen vor dem Einspielen, vor dem Tausch und danach, beim
# Anlegen des Merkers (dessen Zwischendatei blieb liegen), sowie das Bereitstellen
# dahinter (dessen Umleitung verschluckte die Hinweise).
test_repeated_signal_ends_the_restore_like_any_other_abort() {
  local env_file="$TMP_DIR/doppelrest.env" out="$TMP_DIR/doppelrest.out" dump="$TMP_DIR/doppelrest-dumps/fibu-db-20260101-000000-abc.dump"
  local lz="$TMP_DIR/doppelrest.geheim.betrieb/fibu-laufzeit" fall signal stelle stub rc soll datei
  export SECRETS_DIR="$TMP_DIR/doppelrest.geheim" CALLS="$TMP_DIR/doppelrest.calls" MARKE="$TMP_DIR/doppelrest.marke"
  export RESTORE_STATE="$TMP_DIR/doppelrest.merker" BACKUP_HOST_DIR="$TMP_DIR/doppelrest.backups"
  managed_env "$env_file"
  mkdir -p "${dump%/*}"; printf 'PGDMPx' >"$dump"
  ( cd "${dump%/*}" && sha256sum -- "${dump##*/}" >"${dump##*/}.sha256" )
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/doppelrest.s3"
    signal() { : >"$MARKE.erstes"; rm -f -- "$CALLS.sql"; : >"$CALLS.api-laeuft"; kill -s "${FALL%%-*}" 0; sleep 10; }
    eval "docker_basis() $(declare -f docker | tail -n +2)"
    docker() {
      case "${FALL#*-} $*" in
        "vorbereiten exec "*" pg_restore --list"*|"einspielen exec "*"-d fibu_restore_neu "*fibu_journal_entry*|"eingesetzt exec "*fibu_audit_seal_timestamp*)
          [[ -e "$MARKE.erstes" ]] || signal ;;
        "merker exec "*"-d fibu "*_prisma_migrations*|"merker exec "*"-d fibu "*pg_class*) printf f; return 0 ;;
        *" stop "*fibu-api*) rm -f -- "$CALLS.api-laeuft" ;;
        *State.Running*fibu-api) [[ ! -e "$CALLS.api-laeuft" ]] || printf true; return 0 ;;
        *" exec -i "*" psql "*) cat >>"$CALLS.sql"; return 0 ;;
      esac
      docker_basis "$@"
    }
    mktemp() { command mktemp "$@"; [[ "${FALL#*-} $*" != "zwischendatei "*merker.tmp.* || -e "$MARKE.erstes" ]] || signal; }
    tar() { [[ "${FALL#*-}" != merker || -e "$MARKE.erstes" || ! -e "$RESTORE_STATE" ]] || signal; command tar "$@"; }
    '"$(zweites_signal fibu_restore_beenden)"'
    cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE'
  for fall in HUP-vorbereiten HUP-einspielen HUP-zwischendatei HUP-merker HUP-eingesetzt INT-einspielen INT-eingesetzt TERM-merker TERM-eingesetzt; do
    signal="${fall%%-*}"; stelle="${fall#*-}"
    case "$signal" in HUP) soll=129 ;; INT) soll=130 ;; *) soll=143 ;; esac
    rm -f -- "$RESTORE_STATE" "$MARKE.erstes" "$MARKE.zweites" "$CALLS.api-laeuft" "$CALLS.sql"; : >"$CALLS"
    FALL="$fall" fibu_run_gruppe "$env_file" "$(backup_docker_stub)$stub" "$dump" >"$out" 2>&1
    rc=0
    { wait "$!" || rc=$?; } 2>/dev/null
    [[ -e "$MARKE.erstes" ]] || { cat "$out" >&2; test_fail "Testaufbau $fall: no signal"; }
    (( rc == soll )) || { cat "$out" >&2; test_fail "$fall: exit code $rc instead of $soll"; }
    grep -Fq "fibu-Restore abgebrochen (SIG$signal). " "$out" || { cat "$out" >&2; test_fail "$fall: the restore ends without saying which state is valid"; }
    [[ -e "$MARKE.zweites" ]] || test_fail "Testaufbau $fall: no second signal"
    [[ -z "$(find "$BACKUP_HOST_DIR" "$TMP_DIR" -maxdepth 2 \( -name '.fibu-db-*' -o -name 'doppelrest.merker.tmp.*' \) 2>/dev/null)" ]] || test_fail "$fall: temporary files stay behind"
    [[ ! "$stelle" =~ ^(einspielen|zwischendatei)$ ]] || grep -Fq "DROP DATABASE IF EXISTS fibu_restore_neu" "$CALLS.sql" || test_fail "$fall: the new database stays behind"
    case "$stelle" in
      merker|eingesetzt)
        [[ -e "$RESTORE_STATE" ]] || { cat "$out" >&2; test_fail "$fall: no open marker"; }
        for datei in fibu-migrate.superuser-url fibu-migrate.owner-url fibu-api.db-url fibu-worker.db-url; do
          [[ -f "$lz/$datei" && ! -s "$lz/$datei" ]] || { cat "$out" >&2; test_fail "$fall: $datei still carries the connection after the abort"; }
        done
        [[ ! -e "$CALLS.api-laeuft" ]] || test_fail "$fall: fibu-api started by hand keeps running behind the open marker"
        assert_contains "$out" "Von Hand gestartet: taxtronik-fibu-api."
        ;;
      *)
        [[ ! -e "$RESTORE_STATE" && -s "$lz/fibu-api.db-url" ]] || { cat "$out" >&2; test_fail "$fall: fibu stays locked although its database is unchanged"; }
        assert_contains "$out" "Die bisherige fibu-Datenbank ist unveraendert."
        ;;
    esac
  done
  pass "FP-L1-N02: a repeated signal ends the restore like any other abort, at every step"
}

# FP-L1-N02, FIBU-DIENST-001: Bricht ein Signal `compose up` beim Neuerzeugen ab,
# bleibt der neue Container als <12 Hex>_<Name> zurueck. Das naechste `up` nahm ihn
# statt des laufenden, startete ihn aber nicht und endete trotzdem mit rc 0; nach
# `start` und `restart` liefen beide, auch zwei fibu-db (Compose 5.7.1). Jeder
# startende Aufruf der CLI raeumt ihn vorher auf; auf einen laufenden wartet er.
test_leftover_of_an_interrupted_recreate_never_replaces_a_service() {
  local env_file="$TMP_DIR/rest.env" out="$TMP_DIR/rest.out" m="$TMP_DIR/rest-lauf" h=0123456789ab stub fall dienst vorher erster zweiter
  local fremd="$h"_taxtronik-app$'\n'0123456789_taxtronik-fibu-api$'\n'"$h"_taxtronik-fibu-api-alt
  export SECRETS_DIR="$TMP_DIR/rest.geheim" LISTE="$TMP_DIR/rest.liste" MARKE="$m"
  managed_env "$env_file"
  # Containernamen je Zeile in $LISTE; docker compose haelt fest, was es vorfindet.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/rest.s3"
    assert_writer_start_authorized() { :; }; reconcile_n8n_encryption_key_from_volume() { :; }
    halt() { : >"$MARKE.da"; local i; for i in $(seq 1200); do [[ ! -e "$MARKE.weiter" ]] || return 0; sleep 0.1; done; }
    docker() {
      case "$1" in
        ps) cat -- "$LISTE" ;;
        rename) ! grep -qxF -- "$3" "$LISTE" || return 1; sed -i "s/^$2\$/$3/" "$LISTE" ;;
        rm) sed -i "/^${!#}\$/d" "$LISTE" ;;
        # Mit HALT ersetzt es den Container erst, wenn der Test weiterschaltet.
        compose) cp -- "$LISTE" "$MARKE.gesehen"; [[ -z "${HALT:-}" ]] || { halt; echo taxtronik-fibu-worker >"$LISTE"; } ;;
      esac
    }
    load_env; eval "$1"'
  for fall in 'db compose up -d' 'migrate compose --profile fibu up -d --no-deps fibu-migrate' \
    'api compose --profile fibu up -d --force-recreate fibu-api fibu-worker' 'api fibu_restart_api' 'worker fibu_restart_worker' \
    'worker compose create' 'worker compose --profile fibu start fibu-worker' 'worker compose restart fibu-worker' 'worker compose scale fibu-worker=1'; do
    dienst="taxtronik-fibu-${fall%% *}"
    # Der bisherige Container ist noch da, dann gilt er; sonst der neue, mit dem
    # Namen, den Compose ihm noch geben wollte.
    for vorher in "$dienst"$'\n'"${h}_$dienst" "${h}_$dienst"; do
      printf '%s\n' "$fremd" "$vorher" >"$LISTE"
      fibu_run "$env_file" "$stub" "${fall#* }" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall failed"; }
      cmp -s "$m.gesehen" <(printf '%s\n' "$fremd" "$dienst") || \
        { cat "$m.gesehen" >&2; test_fail "$fall: compose finds the leftover of an interrupted recreate"; }
      assert_contains "$out" "Rest eines abgebrochenen Starts aufgeraeumt: Container ${h}_$dienst."
    done
  done
  # Wer nur ansieht oder stoppt, veraendert nichts.
  for fall in 'compose ps' 'compose --profile fibu logs fibu-api' 'compose --profile fibu stop fibu-api'; do
    fibu_run "$env_file" 'printf "%s\n" "$2" >"$LISTE"; '"$stub" "$fall" "${h}_taxtronik-fibu-api" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall failed"; }
    [[ "$(<"$m.gesehen")" == "${h}_taxtronik-fibu-api" ]] || test_fail "$fall changes containers"
  done
  # Im ersten Terminal erzeugt compose gerade fibu-worker neu: Der Aufruf im zweiten
  # laesst ihm den Zwischencontainer und wartet; endet der erste nicht, scheitert er.
  : >"$LISTE"
  HALT=1 fibu_run "$env_file" "$stub" 'compose --profile fibu up -d --force-recreate fibu-worker' >"$m.1" 2>&1 &
  erster=$!
  until [[ -e "$m.da" ]]; do kill -0 "$erster" 2>/dev/null || { cat "$m.1" >&2; test_fail "Testaufbau: erster Lauf endete vor der Haltestelle"; }; sleep 0.05; done
  printf '%s\n' taxtronik-fibu-worker "${h}_taxtronik-fibu-worker" | tee "$m.vorher" >"$LISTE"
  rm -f -- "$m.gesehen"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  if fibu_run "$env_file" 'UHR=0; tcms_now() { printf "%s" "$UHR"; }; tcms_sleep() { UHR=$((UHR + 30)); }; '"$stub" 'compose --profile fibu restart' >"$out" 2>&1; then
    : >"$m.weiter"; test_fail "compose restart starts the new container of a running compose up"
  fi
  assert_contains "$out" "sein Ende abwarten, dann wiederholen."
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  fibu_run "$env_file" 'tcms_sleep() { : >"$MARKE.wartet"; sleep "$1"; }; '"$stub" 'compose up -d app' >"$m.2" 2>&1 &
  zweiter=$!
  wartet_auf_sperre "$m" "$zweiter" && [[ ! -e "$m.gesehen" ]] && cmp -s "$LISTE" "$m.vorher" || \
    { : >"$m.weiter"; cat "$m.2" >&2; test_fail "a second terminal interferes with a running compose up"; }
  : >"$m.weiter"
  wait "$erster" || { cat "$m.1" >&2; test_fail "compose up failed"; }
  wait "$zweiter" || { cat "$m.2" >&2; test_fail "compose up in a second terminal failed"; }
  [[ "$(<"$m.gesehen")" == taxtronik-fibu-worker ]] || { cat "$m.gesehen" >&2; test_fail "the second terminal does not wait for the first"; }
  assert_not_contains "$m.2" "aufgeraeumt"
  # Auch fibu disable laesst keinen Rest zurueck.
  printf '%s\n' "${h}_taxtronik-fibu-db" >>"$LISTE"
  fibu_run "$env_file" "$stub" fibu_remove_containers >"$out" 2>&1 || { cat "$out" >&2; test_fail "removing the containers failed"; }
  [[ ! -s "$LISTE" ]] || { cat "$LISTE" >&2; test_fail "fibu disable leaves containers behind"; }
  pass "FP-L1-N02: the leftover of an interrupted compose up neither replaces nor doubles a fibu service"
}

# FP-G2-N02: Jeder Compose-Aufruf der CLI stellt die Laufzeitdateien bereit,
# auch `logs` oder `ps` aus einem zweiten Terminal. Frueher loeschte er dabei das
# Zwischenverzeichnis eines laufenden Restores oder deploy, und er leerte die
# Verbindung, bevor fibu-migrate sie einband: Der Restore endete nach dem Tausch
# mit gesperrtem fibu.
test_second_terminal_does_not_disturb_the_runtime_files() {
  local env_file="$TMP_DIR/zweites.env" m="$TMP_DIR/zweites-lauf" lz="$TMP_DIR/zweites.geheim.betrieb/fibu-laufzeit" erster zweiter alt neu stub fall
  export SECRETS_DIR="$TMP_DIR/zweites.geheim" RESTORE_STATE="$TMP_DIR/zweites.merker" MARKE="$m"
  managed_env "$env_file"
  # An der Haltestelle: melden und warten, bis der Test weiterschaltet.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  stub='
    S3_GENERATED="$TMP_DIR/zweites.s3"
    halt() { : >"$MARKE.da"; local i; for i in $(seq 1200); do [[ ! -e "$MARKE.weiter" ]] || return 0; sleep 0.1; done; }
    load_env; fibu_geheimnisse_laden
  '
  # Wartet, bis der erste Lauf haelt, und startet den zweiten.
  zweites_terminal() {
    until [[ -e "$m.da" ]]; do kill -0 "$erster" 2>/dev/null || { cat "$m.1" >&2; test_fail "Testaufbau: erster Lauf endete vor der Haltestelle"; }; sleep 0.05; done
    fibu_run "$env_file" "$WARTEN_MELDEN$stub$1" >"$m.2" 2>&1 &
    zweiter=$!
  }
  zweites_terminal_wartet() {
    wartet_auf_sperre "$m" "$zweiter" || { : >"$m.weiter"; cat "$m.2" >&2; test_fail "$1: the second call does not wait for the running one"; }
  }

  # Der erste Lauf ist mitten im Bereitstellen, danach aendert sich die Ablage.
  rm -f -- "$m".*; rm -f -- "${lz%/*}.stand"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  fibu_run "$env_file" "$stub"'
    eval "inhalt_basis() $(declare -f fibu_laufzeit_inhalt | tail -n +2)"
    fibu_laufzeit_inhalt() { [[ -e "$MARKE.da" ]] || halt; inhalt_basis "$@"; }
    fibu_laufzeit_bereitstellen managed' >"$m.1" 2>&1 &
  erster=$!
  zweites_terminal 'fibu_laufzeit_bereitstellen managed'
  zweites_terminal_wartet staging
  alt="$(<"$SECRETS_DIR/dienst-token")"; neu="wegwerf-neues-token-0123456789-abcdefghij"
  printf '%s' "$neu" >"$SECRETS_DIR/dienst-token"
  : >"$m.weiter"
  wait "$erster" || { cat "$m.1" >&2; test_fail "a second call of the CLI removed the staging dir of the running one"; }
  wait "$zweiter" || { cat "$m.2" >&2; test_fail "the second call failed"; }
  [[ "$(<"$lz/konsole.dienst-token")" == "$neu" ]] || test_fail "the call that waited wrote back a value read before the wait"
  [[ "$(find "$lz" -mindepth 1 -type f | wc -l)" == 20 ]] || test_fail "expected 20 runtime files"
  [[ -z "$(find "${lz%/*}" -maxdepth 1 -name '.fibu-laufzeit*')" ]] || test_fail "staging dir left behind"
  printf '%s' "$alt" >"$SECRETS_DIR/dienst-token"

  # deploy, und Restore nach dem Tausch: fibu-migrate bindet eine gefuellte
  # Verbindung ein; danach leert der zweite Aufruf sie.
  for fall in deploy restore; do
    rm -f -- "$m".*
    [[ "$fall" == deploy ]] || printf 'format=1\nphase=pruefen\nbegonnen=2026-01-01T00:00:00Z\nquelle=/ablage/x.dump\nvorab=\n' >"$RESTORE_STATE"
    # shellcheck disable=SC2016 # Expansion erst in fibu_run
    LZ="$lz" fibu_run "$env_file" "$stub"'
      docker() {
        case "$*" in
          "wait "*) printf 0 ;;
          *" up "*fibu-migrate*) halt; wc -c <"$LZ/fibu-migrate.superuser-url" >"$MARKE.eingebunden" ;;
        esac
      }
      run_fibu_migrate' >"$m.1" 2>&1 &
    erster=$!
    zweites_terminal 'docker() { :; }; compose ps'
    zweites_terminal_wartet "$fall"
    : >"$m.weiter"
    wait "$erster" || { cat "$m.1" >&2; test_fail "$fall: fibu-migrate not started"; }
    wait "$zweiter" || { cat "$m.2" >&2; test_fail "$fall: compose ps failed"; }
    (( $(<"$m.eingebunden") > 0 )) || test_fail "$fall: compose ps withdrew the connection before fibu-migrate mounted it"
    [[ ! -s "$lz/fibu-migrate.superuser-url" ]] || test_fail "$fall: compose ps left the connection of fibu-migrate behind"
  done
  [[ ! -s "$lz/fibu-api.db-url" ]] || test_fail "compose ps left a connection behind the open marker"
  rm -f -- "$RESTORE_STATE"

  # Ein offenes `logs -f` haelt niemanden auf.
  rm -f -- "$m".*
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  fibu_run "$env_file" "$stub"'docker() { halt; }; compose logs -f fibu-api' >"$m.1" 2>&1 &
  erster=$!
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  zweites_terminal 'rm -f -- "$FIBU_LAUFZEIT_STAND"; fibu_laufzeit_bereitstellen managed'
  if wartet_auf_sperre "$m" "$zweiter"; then : >"$m.weiter"; test_fail "an open compose logs -f blocks every other call"; fi
  wait "$zweiter" || { : >"$m.weiter"; cat "$m.2" >&2; test_fail "a call beside an open compose logs -f failed"; }
  kill -0 "$erster" 2>/dev/null || test_fail "Testaufbau: compose logs -f endete vor dem zweiten Aufruf"
  : >"$m.weiter"
  wait "$erster" || { cat "$m.1" >&2; test_fail "compose logs failed"; }
  pass "FP-G2-N02: a second terminal (logs, ps) neither breaks a running restore or deploy nor is blocked by an open logs -f"
}

# FIBU-DIENST-001, Nachpruefung FP-L1-N02: Auf voller Platte scheiterte jeder
# Compose-Aufruf an den Laufzeitdateien, auch `ps`, `logs` und `stop`. Echter
# Schreibfehler des Kernels wie in test_write_errors_never_replace_fibu_files.
test_full_disk_still_shows_and_stops_services() {
  local env_file="$TMP_DIR/voll-ps.env" out="$TMP_DIR/voll-ps.out" lz="$TMP_DIR/voll-ps.geheim.betrieb/fibu-laufzeit" fall rc vorher
  export SECRETS_DIR="$TMP_DIR/voll-ps.geheim"
  managed_env "$env_file"
  vorher="$(cd "$lz" && sha256sum -- *)"
  voll() {
    rc=0
    { fibu_run "$env_file" "$(sed -n '/^compose_passthrough() {$/,/^}$/p' "$REPO_ROOT/taxtronik")"'
        S3_GENERATED="$TMP_DIR/voll-ps.s3"
        assert_writer_start_authorized() { :; }; reconcile_n8n_encryption_key_from_volume() { :; }
        docker() { printf "docker %s\n" "$*"; }
        trap "" XFSZ; ulimit -f 0; '"$1" 2>&1 || exit; } | cat >"$out" || rc=$?
  }
  for fall in 'ps' 'logs --tail 1 fibu-api' 'top' 'images' 'port fibu-api 8080' 'stats --no-stream' 'stop' '--profile fibu stop fibu-worker fibu-api' 'kill fibu-api'; do
    voll "compose_passthrough $fall"
    [[ "$rc" == 0 ]] || { cat "$out" >&2; test_fail "full disk: $fall fails"; }
    grep -E '^docker compose ' "$out" | grep -Fq -- " $fall" || { cat "$out" >&2; test_fail "full disk: $fall does not reach docker"; }
    assert_contains "$out" "dieser Aufruf startet nichts und laeuft trotzdem"
  done
  # Alles, was startet, und ein Stopp vor einem Neustart (backup-full).
  for fall in 'compose_passthrough up -d' 'compose_passthrough restart fibu-api' 'compose_passthrough start' \
    'compose_passthrough --profile fibu run --rm fibu-migrate' 'stop_schreibdienste' 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed'; do
    voll "$fall"
    [[ "$rc" != 0 ]] || { cat "$out" >&2; test_fail "full disk: $fall goes on without runtime files"; }
    ! grep -Eq '^docker compose ' "$out" || { cat "$out" >&2; test_fail "full disk: $fall reaches docker"; }
    assert_contains "$out" "Compose wird nicht aufgerufen"
  done
  [[ "$(cd "$lz" && sha256sum -- *)" == "$vorher" ]] || test_fail "a write error changed the runtime files"
  [[ -z "$(find "${lz%/*}" -maxdepth 1 -name '.fibu-laufzeit*')" ]] || test_fail "staging dir left behind"
  pass "FIBU-DIENST-001: on a full disk ps, logs and stop still work, nothing starts without fresh runtime files"
}

# FP-G2-N02 (R4): `fibu disable` entfernte die Laufzeitdateien ohne deren Sperre.
# Ein vorher begonnenes `ps` legte sie danach wieder an, mit Datenbankpasswoertern
# und Tokens, obwohl fibu abgeschaltet ist: mitten im Bereitstellen oder, wenn es
# erst danach an die Reihe kam, mit dem Modus von vorher.
test_disable_leaves_no_runtime_files_beside_a_running_call() {
  local env_file="$TMP_DIR/dis-lauf.env" m="$TMP_DIR/dis-marke" lz="$TMP_DIR/dis-lauf.geheim.betrieb/fibu-laufzeit" fall erster zweiter halt
  export SECRETS_DIR="$TMP_DIR/dis-lauf.geheim" MARKE="$m"
  for fall in mitten wartend; do
    rm -rf -- "$SECRETS_DIR" "$m".*
    managed_env "$env_file"
    case "$fall" in mitten) halt=fibu_laufzeit_pruefen ;; wartend) halt=fibu_assert_env_ohne_geheimnisse ;; esac
    # shellcheck disable=SC2016 # Expansion erst in fibu_run
    HALTESTELLE="$halt" fibu_run "$env_file" '
      S3_GENERATED="$TMP_DIR/dis-lauf.s3"; docker() { :; }
      eval "halt_basis() $(declare -f "$HALTESTELLE" | tail -n +2)
        $HALTESTELLE() { : >\"\$MARKE.da\"; for _ in \$(seq 1200); do [[ ! -e \"\$MARKE.weiter\" ]] || break; sleep 0.1; done; halt_basis \"\$@\"; }"
      rm -f -- "$FIBU_LAUFZEIT_STAND"
      load_env; compose ps' >"$m.1" 2>&1 &
    erster=$!
    until [[ -e "$m.da" ]]; do kill -0 "$erster" 2>/dev/null || { cat "$m.1" >&2; test_fail "Testaufbau: $fall"; }; sleep 0.05; done
    fibu_run "$env_file" "$WARTEN_MELDEN"'docker() { return 1; }; load_env; cmd_fibu_disable' >"$m.2" 2>&1 &
    zweiter=$!
    # mitten: disable wartet auf den laufenden Aufruf. wartend: Der haelt noch keine
    # Sperre; er darf erst weiter, wenn disable fertig ist.
    if [[ "$fall" == mitten ]]; then
      wartet_auf_sperre "$m" "$zweiter" || { : >"$m.weiter"; cat "$m.2" >&2; test_fail "$fall: disable does not wait for the running call"; }
      : >"$m.weiter"
    fi
    wait "$zweiter" || { : >"$m.weiter"; cat "$m.2" >&2; test_fail "$fall: disable failed"; }
    : >"$m.weiter"
    wait "$erster" || [[ "$fall" == wartend ]] || { cat "$m.1" >&2; test_fail "$fall: ps failed"; }
    [[ -z "$(find "${lz%/*}" -mindepth 1 2>/dev/null)" ]] || \
      { find "${lz%/*}" >&2; test_fail "$fall: a call that began before fibu disable put the runtime files back"; }
    [[ "$fall" != wartend ]] || assert_contains "$m.1" "fibu wurde inzwischen abgeschaltet"
    assert_key_equals "$env_file" FIBU_DEPLOYMENT disabled
  done
  pass "FP-G2-N02: fibu disable leaves no runtime file with a secret behind, even beside a call that began before it"
}

test_backup_schedule_coexists_with_the_tcms_block() {
  local env_file="$TMP_DIR/cron.env" tab="$TMP_DIR/cron.tab" out="$TMP_DIR/cron.out"
  export SECRETS_DIR="$TMP_DIR/cron.geheim"
  managed_env "$env_file"
  printf 'MAILTO=""\n%s\n30 1 * * * tcms\n%s\n' "$(dienst_crontab_anfang tcms)" "$(dienst_crontab_ende tcms)" >"$tab"
  FAKE_CRONTAB="$tab" fibu_isolated "$env_file" eval 'load_env; fibu_backup_schedule_install' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "schedule install failed"; }
  assert_contains "$tab" "30 1 * * * tcms"
  assert_contains "$tab" "./taxtronik fibu backup --zeitplan"
  FAKE_CRONTAB="$tab" fibu_isolated "$env_file" eval 'load_env; dienst_backup_schedule_installed fibu' || test_fail "schedule not detected"
  FAKE_CRONTAB="$tab" fibu_isolated "$env_file" eval 'load_env; dienst_backup_schedule_remove fibu' >"$out" 2>&1 || test_fail "schedule remove failed"
  assert_contains "$tab" "30 1 * * * tcms"
  assert_contains "$tab" 'MAILTO=""'
  assert_not_contains "$tab" "fibu backup"
  pass "fibu backup schedule is installed and removed without touching the tcms block or other jobs"
}

# cmd_backup_full mit Attrappen fuer alles ausser Ablauf, Trap, Staging und den
# Pruefungen von fibu; $CALLS haelt die Reihenfolge fest.
voll_stub() {
  backup_docker_stub
  cat <<'STUB'
protokoll() { printf "%s\n" "$*" >>"$CALLS"; }
preflight_common() { :; }; assert_production_env() { :; }; require_cmd() { :; }; flock() { :; }
wait_postgres_healthy() { :; }; wait_seaweedfs_healthy() { :; }; sync_postgres_roles_from_env() { :; }
full_backup_capacity_preflight() { :; }; offsite_backup_configured() { return 1; }
full_backup_einrichtung_pruefen() { :; }
start_infra() { protokoll start_infra; }
compose() { protokoll "compose $*"; }
run_backup() { protokoll run_backup; }; run_backup_n8n() { :; }; run_backup_files() { :; }
run_cold_volume_snapshots() { :; }; encrypt_full_backup_payload() { :; }
seal_full_backup() { protokoll versiegelt; }
restart_backup_infra() { :; }; start_apps() { protokoll start_apps; }; smoke_health() { :; }
STUB
}

# FP-L1-N02: Bei offenem Restore endet backup-full vor dem ersten Schritt.
# Frueher hielt es Konsole und n8n an, sicherte deren Datenbanken und brach
# erst am fibu-Dump ab. Ohne fibu (disabled) sichert es trotz Merker weiter.
test_open_restore_marker_stops_the_full_backup_before_any_effect() {
  local dir="$TMP_DIR/voll-merker" env_file out="$TMP_DIR/voll-merker.out" fall
  env_file="$dir.env"
  mkdir -p "$dir"
  export SECRETS_DIR="$dir/geheim" CALLS="$dir/calls" RESTORE_STATE="$dir/restore-offen" BACKUP_HOST_DIR="$dir/ablage"
  managed_env "$env_file"
  export FIBU_VOLUME=da
  printf 'format=1\nphase=pruefen\nbegonnen=2026-01-01T00:00:00Z\nquelle=/ablage/x.dump\nvorab=\n' >"$RESTORE_STATE"
  : >"$CALLS"
  if fibu_run "$env_file" "$(voll_stub); cmd_backup_full" >"$out" 2>&1; then
    cat "$out" >&2; test_fail "full backup succeeded despite an open fibu restore"
  fi
  [[ ! -s "$CALLS" ]] || { cat "$CALLS" >&2; test_fail "full backup had effects before the refusal"; }
  [[ ! -e "$BACKUP_HOST_DIR/full" ]] || test_fail "refused full backup left a directory behind"
  assert_contains "$out" "fibu-Wiederherstellung nicht abgeschlossen"
  assert_contains "$out" "Kein Full-Backup"
  # Ausweg ohne fibu und der Normalfall ohne Merker laufen durch.
  for fall in disabled ohne-merker; do
    : >"$CALLS"
    if [[ "$fall" == disabled ]]; then
      sed -i.alt 's/^FIBU_DEPLOYMENT=.*/FIBU_DEPLOYMENT=disabled/' "$env_file"
    else
      mv -f -- "$env_file.alt" "$env_file"; rm -f -- "$RESTORE_STATE"
    fi
    fibu_run "$env_file" "$(voll_stub); cmd_backup_full" >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: full backup failed"; }
    assert_before "$CALLS" "versiegelt" "start_apps"
  done
  pass "FP-L1-N02: an open fibu restore stops backup-full before any effect, a disabled fibu does not"
}

# FP-L1-N02 (P13): backup-full pruefte die fibu-Datenbank erst nach dem Stoppen.
# Antwortet sie nicht, ist sie verloren oder liegt sie woanders, scheiterte der
# Lauf nach dem Ausfall von Konsole, n8n und fibu. Vor dem ersten Start von fibu
# laeuft er durch, ohne fibu-Dump.
test_full_backup_checks_the_fibu_database_before_stopping_anything() {
  local dir="$TMP_DIR/voll-vorab" out="$TMP_DIR/voll-vorab.out" fall volume stoerung meldung
  mkdir -p "$dir"
  export SECRETS_DIR="$dir/geheim" CALLS="$dir/calls" BACKUP_HOST_DIR="$dir/ablage" BACKUP_STAMP="$dir/stempel"
  managed_env "$dir/env"
  while IFS='|' read -r fall volume stoerung meldung; do
    : >"$CALLS"; rm -rf -- "$BACKUP_STAMP" "$BACKUP_HOST_DIR"
    [[ "$fall" != verloren ]] || printf 'zeit=1767231900\ndatei=fibu-db-20260101-014500-abc.dump\n' >"$BACKUP_STAMP"
    if FIBU_VOLUME="$volume" fibu_run "$dir/env" "$(voll_stub); $stoerung; cmd_backup_full" >"$out" 2>&1; then
      cat "$out" >&2; test_fail "$fall: full backup succeeded without a usable fibu database"
    fi
    grep -Fq -- "$meldung" "$out" || { cat "$out" >&2; test_fail "$fall: reason missing"; }
    assert_contains "$CALLS" "start_infra"
    if grep -Eq '^compose .*stop|run_backup|start_apps' "$CALLS"; then
      cat "$CALLS" >&2; test_fail "$fall: the console was stopped although the fibu database was already unusable"
    fi
    [[ ! -e "$BACKUP_HOST_DIR/full" ]] || test_fail "$fall: refused full backup left a directory behind"
  done <<'FAELLE'
antwortet-nicht|da|fibu_wait_db_healthy() { die "fibu-db nach 120 s nicht bereit"; }|fibu-db nach 120 s nicht bereit
verloren|weg|:|kein erster Start
unklar|kaputt|:|Kein fibu-Backup.
FAELLE
  # Nach `fibu setup managed --no-start` gibt es weder Container noch Volume,
  # nach einem Start von fibu-db von Hand eine Datenbank ohne Schema. Vorher
  # erzeugte der Wiederanlauf fibu-api und fibu-worker trotzdem und legte dabei ein
  # leeres Volume an; der Lauf endete mit Fehler.
  for fall in weg da; do
    rm -rf -- "$BACKUP_STAMP" "$BACKUP_HOST_DIR"; : >"$CALLS"
    FIBU_VOLUME="$fall" fibu_run "$dir/env" "$(voll_stub)"'
      eval "docker_basis() $(declare -f docker | tail -n +2)"
      docker() {
        case "$*" in
          "inspect taxtronik-fibu-api"|"inspect taxtronik-fibu-worker") return 1 ;;
          *_prisma_migrations*|*pg_class*) printf f ;;
          *) docker_basis "$@" ;;
        esac
      }
      cmd_backup_full' >"$out" 2>&1 || { cat "$out" >&2; test_fail "full backup before the first start of fibu failed ($fall)"; }
    assert_before "$CALLS" "compose stop app portal worker n8n" "versiegelt"
    assert_before "$CALLS" "versiegelt" "start_apps"
    assert_not_contains "$CALLS" "pg_dump"
    if grep -Eq '^compose .*up .*fibu-(api|worker)' "$CALLS"; then
      cat "$CALLS" >&2; test_fail "backup-full starts fibu services that have no database yet ($fall)"
    fi
    grep -Fq "fibu-worker bleibt gestoppt: Es gibt noch keine fibu-Datenbank mit Schema" "$out" || { cat "$out" >&2; test_fail "no reason given ($fall)"; }
  done
  # Fehlt nur der Container, die Buecher aber nicht, startet er wie bisher.
  : >"$CALLS"
  FIBU_VOLUME=da fibu_run "$dir/env" "$(voll_stub)"'
    eval "docker_basis() $(declare -f docker | tail -n +2)"
    docker() { [[ "$*" != "inspect taxtronik-fibu-"* ]] || return 1; docker_basis "$@"; }
    load_env; fibu_restart_api' >"$out" 2>&1 || { cat "$out" >&2; test_fail "fibu-api without a container did not start"; }
  assert_contains "$CALLS" "--wait-timeout 180 fibu-api"
  pass "FP-L1-N02: backup-full checks the fibu database before it stops anything and starts no fibu service before the first start"
}

test_full_backup_payload_includes_the_secrets_dir() {
  local root="$TMP_DIR/full" payload="$TMP_DIR/full-payload" dest="$TMP_DIR/full-dest" list="$TMP_DIR/full.list" datei
  mkdir -p "$root/.taxtronik/fibu-geheim" "$payload" "$dest"
  printf 'X=1\n' >"$root/.env"
  printf '{}' >"$root/.taxtronik/fibu-geheim/siegel-schluesselring.json"
  for datei in dienst-token portal-dienst-token portal-akteur-privat portal-dienst-token-neu; do
    printf 'wegwerf' >"$root/.taxtronik/fibu-geheim/$datei"
  done
  # Abgeleitete Laufzeitdateien (root 0700) gehoeren nicht ins Archiv.
  mkdir -p "$root/.taxtronik/fibu-laufzeit"; printf 'x' >"$root/.taxtronik/fibu-laufzeit/konsole.dienst-token"
  (
    ROOT="$root"; FIBU_SECRETS_DIR="$root/.taxtronik/fibu-geheim"; STATE="$root/none"
    TCMS_CODE_KEY_ROTATION_STATE="$root/none"; FIBU_ROTATION_STATE="$root/none"; FIBU_BACKUP_STAMP="$root/none"
    BACKUP_AGE_RECIPIENT=age1wegwerf
    require_cmd() { :; }
    # shellcheck disable=SC2317 # Attrappe fuer age
    age() { tar -tf - >"$list"; }
    encrypt_full_backup_payload "$payload" "$dest"
  ) >/dev/null 2>&1 || test_fail "full backup payload failed"
  assert_contains "$list" ".taxtronik/fibu-geheim/siegel-schluesselring.json"
  for datei in dienst-token portal-dienst-token portal-akteur-privat portal-dienst-token-neu; do
    grep -qx ".taxtronik/fibu-geheim/$datei" "$list" || test_fail "$datei missing in the full backup"
  done
  assert_contains "$list" ".env"
  assert_not_contains "$list" "fibu-laufzeit"
  pass "the encrypted full backup carries the fibu store (secrets of both callers, seal key ring), not the runtime files"
}

# FP-L1-N02: Der Sicherungsstempel belegt, dass es fibu-Buecher gab. Mit ihm
# haelt ein neuer Host die leere Datenbank auch dann nicht fuer den ersten
# Start, wenn noch kein Dump in der Ablage liegt. Geprueft ueber den ganzen Weg:
# verschluesseln, backup-decrypt, Stempel zuruecklegen. Lief auf dem Quellhost nie
# eine fibu-Sicherung (Zeitplan aus), belegt der Dump im Archiv dasselbe (P10).
test_full_backup_carries_the_backup_stamp_to_a_new_host() {
  local dir="$TMP_DIR/stempel-weg" out="$TMP_DIR/stempel-weg.out" stempel=.taxtronik.fibu-backup-stamp fall name ziel
  local dump=fibu-db-20260102-030000-ab12c.dump
  export SECRETS_DIR="$dir/geheim" CALLS="$dir/calls" BACKUP_HOST_DIR="$dir/ablage"
  mkdir -p "$dir/payload/database" "$dir/payload/volumes"
  managed_env "$dir/env"
  : >"$dir/identity"; : >"$dir/public.pem"
  for name in taxtronik-20260101-030000-ffa012.sql.gz n8n-db-20260101T030000Z.dump; do
    printf 'PGDMPwegwerf' >"$dir/payload/database/$name"
  done
  for name in seaweedfs redis n8n; do
    tar -czf "$dir/payload/volumes/$name-data.tar.gz" -C "$dir/payload" database
  done
  for fall in mit ohne nur-dump; do
    ziel="$dir/$fall-ziel"
    [[ "$fall" != nur-dump ]] || printf 'PGDMPwegwerf' >"$dir/payload/database/$dump"
    mkdir -p "$dir/$fall" "$dir/$fall-archiv"
    printf 'X=1\n' >"$dir/$fall/.env"
    if [[ "$fall" == mit ]]; then
      printf 'zeit=1767231900\ndatei=fibu-db-20260101-014500-abc.dump\n' >"$dir/$fall/$stempel"
      chmod 0600 "$dir/$fall/$stempel"
    fi
    (
      ROOT="$dir/$fall"; STATE="$ROOT/none"; TCMS_CODE_KEY_ROTATION_STATE="$ROOT/none"
      FIBU_SECRETS_DIR="$ROOT/none"; FIBU_ROTATION_STATE="$ROOT/none"; FIBU_BACKUP_STAMP="$ROOT/$stempel"
      BACKUP_AGE_RECIPIENT=age1wegwerf
      require_cmd() { :; }
      # age-Attrappe: reicht den Klartext durch.
      # shellcheck disable=SC2317
      age() {
        local ausgabe=""
        if [[ "$1" == --decrypt ]]; then cat -- "${!#}"; return; fi
        while (( $# > 0 )); do [[ "$1" != --output ]] || ausgabe="$2"; shift; done
        cat >"$ausgabe"
      }
      # shellcheck disable=SC2317
      cmd_backup_verify() { :; }
      encrypt_full_backup_payload "$dir/payload" "$dir/$fall-archiv"
      cmd_backup_decrypt "$dir/$fall-archiv" "$ziel" "$dir/identity" "$dir/public.pem"
    ) >"$out" 2>&1 || { cat "$out" >&2; test_fail "$fall: full backup round trip failed"; }
  done
  [[ ! -e "$dir/ohne-ziel/$stempel" ]] || test_fail "full backup invents a stamp"
  cmp -- "$dir/mit/$stempel" "$dir/mit-ziel/$stempel" || test_fail "backup stamp missing in the restored full backup"
  [[ ! -e "$dir/nur-dump/$stempel" ]] || test_fail "full backup wrote a stamp on the source host"
  # Neuer Host: leere Datenbank, Ablage noch ohne Dump.
  for fall in mit nur-dump; do
    [[ -f "$dir/$fall-ziel/$stempel" ]] || test_fail "$fall: archive with a fibu dump carries no stamp; a new host would start empty books"
    [[ "$(file_mode "$dir/$fall-ziel/$stempel")" == "600" ]] || test_fail "$fall: restored stamp is not 0600"
    if BACKUP_STAMP="$dir/$fall-ziel/$stempel" fibu_run "$dir/env" "$(backup_docker_stub)"'
        load_env; fibu_assert_erster_start' >"$out" 2>&1; then
      test_fail "$fall: restored host starts empty books despite the stamp"
    fi
    assert_contains "$out" "kein erster Start"
  done
  [[ "$(grep -c "^datei=$dump\$" "$dir/nur-dump-ziel/$stempel")" == "1" && "$(grep -c '^zeit=[0-9]*$' "$dir/nur-dump-ziel/$stempel")" == "1" ]] || \
    test_fail "the stamp does not name the dump of the archive"
  BACKUP_STAMP="$dir/ohne-ziel/$stempel" fibu_run "$dir/env" "$(backup_docker_stub)"'
    load_env; fibu_assert_erster_start' >"$out" 2>&1 || { cat "$out" >&2; test_fail "first start without any stamp refused"; }
  pass "FP-L1-N02: the full backup carries the fibu backup stamp, and a restored host refuses a first start without its dump"
}

# FP-L1-N02: Ein Host mit nur Full-Backups (kein Zeitplan, kein zweites deploy) hat
# weder Stempel noch lesbaren Dump. Nach einem Volumeverlust meldete der Zeitplan
# "Noch keine fibu-Daten", und deploy begann leere Buecher neben dem Archiv.
test_full_backup_alone_proves_earlier_books() {
  local dir="$TMP_DIR/nur-voll" out="$TMP_DIR/nur-voll.out" beleg sichern rc
  export SECRETS_DIR="$dir/geheim" CALLS="$dir/calls" BACKUP_HOST_DIR="$dir/ablage" BACKUP_STAMP="$dir/stempel"
  beleg="$SECRETS_DIR/full-backup-beleg"
  mkdir -p "$dir/payload/database" "$BACKUP_HOST_DIR/full/frueher" "$BACKUP_HOST_DIR/full/mit-fibu"
  managed_env "$dir/.env"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  sichern='set -e; load_env; ROOT="$1"; TCMS_CODE_KEY_ROTATION_STATE="$ROOT/none"; BACKUP_AGE_RECIPIENT=age1wegwerf
    require_cmd() { :; }
    age() { cat >"${!#}"; [[ "${AGE:-}" != kaputt ]]; }
    encrypt_full_backup_payload "$ROOT/payload" "$2"'
  verloren() { fibu_run "$dir/.env" "$(backup_docker_stub)"'; load_env; '"$1" >"$out" 2>&1; }
  # Full-Backup vor dem ersten Start von fibu: kein Dump, kein Beleg.
  fibu_run "$dir/.env" "$sichern" "$dir" "$BACKUP_HOST_DIR/full/frueher" >"$out" 2>&1 || { cat "$out" >&2; test_fail "full backup without fibu data failed"; }
  verloren fibu_assert_erster_start || { cat "$out" >&2; test_fail "a full backup without fibu data blocks the first start"; }
  printf 'PGDMPwegwerf' >"$dir/payload/database/fibu-db-20260102-030000-ab12c.dump"
  # Scheitert die Verschluesselung, gibt es kein solches Archiv.
  set +e
  AGE=kaputt fibu_run "$dir/.env" "$sichern" "$dir" "$BACKUP_HOST_DIR/full/kaputt" >"$out" 2>&1
  rc=$?
  set -e
  (( rc != 0 )) && [[ ! -e "$beleg" ]] || test_fail "a failed encryption leaves evidence of an archive"
  fibu_run "$dir/.env" "$sichern" "$dir" "$BACKUP_HOST_DIR/full/mit-fibu" >"$out" 2>&1 || { cat "$out" >&2; test_fail "full backup failed"; }
  [[ ! -e "$BACKUP_STAMP" ]] || test_fail "the full backup claims a fresh fibu backup on the source host"
  ! verloren fibu_assert_erster_start || test_fail "empty books begin although a full backup holds the fibu dump"
  assert_contains "$out" "kein erster Start"
  assert_contains "$out" "fibu-Dump im Full-Backup $BACKUP_HOST_DIR/full/mit-fibu, Beleg $beleg"
  # Volume weg: Auch der taegliche Lauf meldet den Verlust.
  ! verloren 'cmd_fibu_backup --zeitplan' || test_fail "the schedule reports success although the volume is gone"
  assert_not_contains "$out" "Noch keine fibu-Daten"
  assert_contains "$out" "$BACKUP_HOST_DIR/full/mit-fibu"
  # doctor warnt weiter, dass keine taegliche Sicherung lief.
  doctor_rows "$dir/.env" "$out" "$(live_docker_stub)"
  assert_contains "$out" "keine erfolgreiche fibu-Sicherung erfasst"
  # Bewusster Neubeginn: der in der Meldung genannte Beleg ist weggeraeumt.
  mv "$beleg" "$dir/beleg"
  verloren fibu_assert_erster_start || { cat "$out" >&2; test_fail "a deliberate new start is impossible"; }
  pass "FP-L1-N02: a full backup with a fibu dump proves earlier books on a host without any other backup"
}

# FP-L1-N02: Das Inhaltsverzeichnis eines echten fibu-Dumps ist groesser als
# 64 KiB; bash legt einen Here-String dieser Laenge in TMPDIR ab. War das voll,
# galt der gute Dump als leer: deploy begann leere Buecher, und der Restore
# nannte denselben Dump "keine fibu-Datenbank". Schreibfehler wie oben (EFBIG).
test_full_tmpdir_never_hides_a_good_dump() {
  local dir="$TMP_DIR/tmp-voll" out="$TMP_DIR/tmp-voll.out" dump gross rc
  dump="$dir/ablage/fibu-zeitplan/fibu-db-20260101-014500-abc.dump"
  export SECRETS_DIR="$dir/geheim" BACKUP_HOST_DIR="$dir/ablage" BACKUP_STAMP="$dir/stempel" CALLS="$dir/calls" RESTORE_STATE="$dir/merker"
  mkdir -p "${dump%/*}"
  managed_env "$dir/.env"
  printf 'PGDMPgut' >"$dump"
  ( cd "${dump%/*}" && sha256sum -- "${dump##*/}" >"${dump##*/}.sha256" )
  printf 'zeit=1767231900\ndatei=%s\n' "${dump##*/}" >"$BACKUP_STAMP"
  # $TABELLEN Zeilen des Verzeichnisses nennen Tabellen, 2000 weitere nicht.
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  gross="$(backup_docker_stub)"'
    eval "inhalt_basis() $(declare -f fibu_dump_inhalt | tail -n +2)"
    fibu_dump_inhalt() {
      if [[ "$TABELLEN" == ja ]]; then inhalt_basis; else inhalt_basis | sed "/ TABLE /d"; fi
      local i; for i in {1..2000}; do printf "%s; 2606 16480 CONSTRAINT public fibu_wegwerf_%s_pkey fibu_owner\n" "$i" "$i"; done
    }
    tmp_voll() { trap "" XFSZ; ulimit -f 0; }'
  lauf() { rc=0; { fibu_run "$dir/.env" "$gross; $1" "$dump" 2>&1 || exit; } | cat >"$out" || rc=$?; }
  export TABELLEN=ja
  lauf 'load_env; tmp_voll; fibu_assert_erster_start'
  (( rc != 0 )) || { cat "$out" >&2; test_fail "a full TMPDIR hides the good dump: empty books begin"; }
  assert_contains "$out" "es gab schon Daten ($dump): kein erster Start"
  # Der Restore kommt ueber die Pruefung hinaus; die Sicherung davor scheitert dann.
  lauf 'fibu_db_starten() { tmp_voll; }; cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE'
  (( rc != 0 )) || test_fail "Testaufbau: der Restore bemerkt die volle Platte nicht"
  assert_not_contains "$out" "enthaelt keine fibu-Datenbank"
  assert_contains "$out" "Der bisherige fibu-Stand liess sich nicht sichern"
  # Gegenprobe: Ohne Tabellen bleibt der Dump leer bzw. fremd, ob TMPDIR voll ist oder nicht.
  export TABELLEN=nein
  lauf 'load_env; tmp_voll; fibu_assert_erster_start'
  (( rc == 0 )) || { cat "$out" >&2; test_fail "a dump without tables blocks the first start"; }
  assert_contains "$out" "Sicherungen ohne Tabellen gelten nicht als fruehere fibu-Daten: $dump"
  lauf 'cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE'
  (( rc != 0 )) || test_fail "the restore accepts a dump without tables"
  assert_contains "$out" "enthaelt keine fibu-Datenbank (Tabelle _prisma_migrations fehlt)"
  pass "FP-L1-N02: a full TMPDIR never makes a good fibu dump count as empty or foreign"
}

# FP-L1-N02: Auf dem Quellhost ist ein Stempel, der einen Dump ohne jede Tabelle
# nennt, kein Beleg fuer fruehere Buecher; der Dump liegt daneben. Das
# Full-Backup enthaelt diesen Dump nicht, also darf es auch den Stempel nicht
# mitnehmen: Ein neuer Host verlangte sonst einen Restore, fuer den es keinen
# Dump gibt. In jedem Zweifel bleibt der Stempel im Archiv.
test_full_backup_omits_the_stamp_of_a_proven_empty_dump() {
  local dir="$TMP_DIR/leerer-stempel" out="$TMP_DIR/leerer-stempel.out" stempel=.taxtronik.fibu-backup-stamp fall schema list code
  mkdir -p "$dir/host" "$dir/payload"
  export SECRETS_DIR="$dir/geheim" BACKUP_HOST_DIR="$dir/ablage" BACKUP_STAMP="$dir/host/$stempel"
  managed_env "$dir/host/.env"
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  code='
    docker() {
      case "$*" in
        "exec -i taxtronik-fibu-db pg_restore --list"*)
          cat >/dev/null; printf ";\n; Archive created at 2026-01-01 00:00:00 UTC\n;     dbname: fibu\n;\n" ;;
        *_prisma_migrations*) [[ "$SCHEMA" != kaputt ]] && printf "%s\n" "$SCHEMA" ;;
        *"FROM pg_database"*) printf "t\n" ;;
        *"FROM pg_class"*) printf "f\n" ;;
      esac
    }
    load_env
    [[ "$FALL" != abgeschaltet ]] || FIBU_DEPLOYMENT=disabled'
  # shellcheck disable=SC2016 # Expansion erst in fibu_run
  local sichern='
    ROOT="$1"; TCMS_CODE_KEY_ROTATION_STATE="$ROOT/none"; BACKUP_AGE_RECIPIENT=age1wegwerf
    require_cmd() { :; }
    age() { tar -tf - >"$LISTE"; }
    encrypt_full_backup_payload "$2" "$3"'
  for fall in leer buecher unklar dump-fehlt abgeschaltet; do
    rm -rf "$BACKUP_HOST_DIR"; mkdir -p "$BACKUP_HOST_DIR/fibu-zeitplan" "$dir/$fall"
    printf 'zeit=1767231900\ndatei=fibu-db-20260101-014500-abc.dump\n' >"$BACKUP_STAMP"
    [[ "$fall" == dump-fehlt ]] || printf 'PGDMPleer' >"$BACKUP_HOST_DIR/fibu-zeitplan/fibu-db-20260101-014500-abc.dump"
    case "$fall" in buecher) schema=t ;; unklar) schema=kaputt ;; *) schema=f ;; esac
    list="$dir/$fall.liste"
    SCHEMA="$schema" FALL="$fall" LISTE="$list" fibu_run "$dir/host/.env" "$code; $sichern" "$dir/host" "$dir/payload" "$dir/$fall" >"$out" 2>&1 || \
      { cat "$out" >&2; test_fail "$fall: full backup payload failed"; }
    [[ -f "$BACKUP_STAMP" ]] || test_fail "$fall: the full backup removed the stamp of the source host"
    if [[ "$fall" == leer ]]; then
      SCHEMA=f FALL="$fall" fibu_run "$dir/host/.env" "$code; fibu_assert_erster_start" >"$out" 2>&1 || \
        { cat "$out" >&2; test_fail "source host refuses the first start"; }
      if grep -Fxq -- "$stempel" "$list"; then
        test_fail "full backup carries the stamp of an empty dump; a new host would demand a restore without any dump"
      fi
    else
      grep -Fxq -- "$stempel" "$list" || test_fail "$fall: full backup dropped the stamp although it may be evidence"
    fi
  done
  pass "FP-L1-N02: the full backup leaves out the stamp only when the database and the dump it names are proven empty"
}

# Regel: fibu-worker hat keinen Healthcheck (Image: HEALTHCHECK NONE). Er gilt
# erst als gestartet, wenn er die Anlaufzeit ohne Neustart laeuft; ein
# Startfehler (Exit 1, restart-Policy) faellt durch den RestartCount auf.
test_worker_restart_checks_the_run_state_instead_of_a_healthcheck() {
  local env_file="$TMP_DIR/anlauf.env" calls="$TMP_DIR/anlauf.calls" out="$TMP_DIR/anlauf.out" fall
  export SECRETS_DIR="$TMP_DIR/anlauf.geheim"
  managed_env "$env_file"
  for fall in stabil neustart beendet; do
    : >"$calls"
    if FALL="$fall" FIBU_VOLUME=da fibu_isolated "$env_file" eval '
      FIBU_WORKER_ANLAUF_SEKUNDEN=15
      FAKE_NOW=1700000000
      tcms_now() { printf "%s" "$FAKE_NOW"; }
      tcms_sleep() { FAKE_NOW=$(( FAKE_NOW + $1 )); }
      fibu_worker_zustand() {
        case "$FALL" in
          stabil) printf "running 0" ;;
          neustart) (( FAKE_NOW < 1700000005 )) && printf "running 0" || printf "running 1" ;;
          beendet) (( FAKE_NOW < 1700000003 )) && printf "running 0" || printf "exited 1" ;;
        esac
      }
      compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
      load_env
      fibu_restart_worker' >"$out" 2>&1; then
      [[ "$fall" == stabil ]] || test_fail "worker restart accepted although the worker $fall"
    else
      [[ "$fall" != stabil ]] || { cat "$out" >&2; test_fail "stable worker reported as failed"; }
      assert_contains "$calls" "compose --profile fibu logs --no-color --tail 80 fibu-worker"
    fi
    assert_contains "$calls" "compose --profile fibu up -d --no-deps --force-recreate fibu-worker"
    assert_not_contains "$calls" "--wait"
  done
  doctor_rows "$env_file" "$out" "$(live_docker_stub); WORKER_ZUSTAND='running 3'"
  assert_contains "$out" "3 Neustarts seit dem Erzeugen"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); WORKER_ZUSTAND='restarting 4'"
  assert_contains "$out" "restarting 4 (Startfehler enden mit Exit 1"
  # E3: Lebenszeichen aus dem Healthcheck von Compose.
  doctor_rows "$env_file" "$out" "$(live_docker_stub)"
  assert_contains "$out" "Lebenszeichen aktuell"
  doctor_rows "$env_file" "$out" "$(live_docker_stub); WORKER_HEALTH=unhealthy"
  assert_contains "$out" "kein Lebenszeichen seit ueber 120 s"
  pass "fibu-worker counts as started only after running its start-up time without a restart"
}

# Regel: Ohne fibu-Release mit fibu-api-Digest (noch kein fibu-Tag) ist ein
# verwaltetes fibu aus der Registry nie vollstaendig: Pins, Compose-Guard,
# Image-Bezug und Stagen brechen mit diesem Grund ab. Im Source-Kanal ist
# fibu-api baubar; die Meldung nennt den Build-Befehl.
test_managed_without_api_image_fails_closed_everywhere() {
  local repo="$TMP_DIR/ohne-api" env_file="$TMP_DIR/ohne-api.env" state="$TMP_DIR/ohne-api.state"
  local out="$TMP_DIR/ohne-api.out" commit
  # Release-Kanal: Pins ohne API.
  commit="$(pin_repo "$repo" "$(pins_text 1.4.0 "" "$DIGEST_WORKER" "$DIGEST_MIGRATE")")"
  if ( ROOT="$repo"; ENVFILE="$TMP_DIR/no-env"; FIBU_DEPLOYMENT=managed; fibu_stage_release_pins "$commit" ) >"$out" 2>&1; then
    test_fail "deploy staged a fibu release without fibu-api"
  fi
  assert_contains "$out" "FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert"
  registry_guard_state "$state" "$commit"
  registry_guard_env "$env_file" "$commit" 1.4.0 "" "@$DIGEST_WORKER" "@$DIGEST_MIGRATE"
  if run_registry_guard "$repo" "$env_file" "$state" true >"$out" 2>&1; then test_fail "compose guard accepted fibu without api"; fi
  assert_contains "$out" "FIBU_API_DIGEST_SUFFIX fehlt. Ohne fibu-api-Digest ist kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus)"
  : >"$TMP_DIR/ohne-api.docker"
  if ( ENVFILE="$env_file"; load_env; docker() { printf "%s\n" "$*" >>"$TMP_DIR/ohne-api.docker"; }; provide_fibu_images ) >"$out" 2>&1; then
    test_fail "release images provided without fibu-api"
  fi
  assert_contains "$out" "fibu-api ohne Digest verweigert: Ohne fibu-api-Digest ist kein fibu-Release verankert"
  [[ ! -s "$TMP_DIR/ohne-api.docker" ]] || test_fail "worker/migrate were pulled although fibu-api is missing"
  # Source-Kanal: lokale Images fuer worker und migrate, keins fuer api.
  export SECRETS_DIR="$TMP_DIR/ohne-api.geheim"
  managed_env "$TMP_DIR/ohne-api-source.env"
  if fibu_isolated "$TMP_DIR/ohne-api-source.env" eval '
      load_env
      docker() { [[ "$1 $2" == "image inspect" && "$3" != *fibu-api* ]]; }
      provide_fibu_images' >"$out" 2>&1; then
    test_fail "source images provided without fibu-api"
  fi
  assert_contains "$out" "Lokales Image taxtronik/fibu-api:0.9.0-dev fehlt. Im fibu-Checkout bauen: docker build --target api --build-arg FIBU_VERSION=0.9.0-dev -t taxtronik/fibu-api:0.9.0-dev ."
  assert_not_contains "$out" "F3b"
  # Mit allen drei lokalen Images besteht der Source-Kanal.
  fibu_isolated "$TMP_DIR/ohne-api-source.env" eval '
      load_env
      docker() { [[ "$1 $2" == "image inspect" ]]; }
      provide_fibu_images' >"$out" 2>&1 || { cat "$out" >&2; test_fail "local api, worker and migrate images rejected"; }
  pass "a managed fibu without a fibu-api digest fails closed; locally the api image is buildable"
}

# Regel: Altstand aus F5 (Geheimnisse in der .env). Compose laeuft so nicht
# (fail closed mit Hinweis), doctor meldet FEHLT; deploy/update bzw. setup
# uebernehmen die Werte unveraendert in die Ablage und entfernen die Zeilen;
# weicht ein Wert von der Ablage ab, wird nichts uebernommen.
test_legacy_env_secrets_are_moved_once_and_compose_fails_closed() {
  local env_file="$TMP_DIR/altstand.env" calls="$TMP_DIR/altstand.calls" out="$TMP_DIR/altstand.out"
  local key value vorher="$TMP_DIR/altstand.werte" anderes
  export SECRETS_DIR="$TMP_DIR/altstand.geheim"
  managed_env "$env_file"
  # Werte der Ablage zurueck in die .env legen (wie F5 sie schrieb).
  : >"$vorher"
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    value="$(geheim_value "$key")"
    [[ -n "$value" ]] || continue
    printf '%s=%s\n' "$key" "$value" >>"$env_file"
    printf '%s %s\n' "$key" "$(printf '%s' "$value" | sha256sum | cut -c1-16)" >>"$vorher"
    rm -f "$SECRETS_DIR/$(fibu_geheimnis_datei "$key")"
  done
  [[ "$(grep -c . "$vorher")" -ge 7 ]] || test_fail "legacy setup incomplete"
  : >"$calls"
  if fibu_isolated "$env_file" eval '
      load_env; S3_GENERATED="$TMP_DIR/altstand.s3"
      docker() { printf "%s\n" "$*" >>"'"$calls"'"; }
      compose ps' >"$out" 2>&1; then
    test_fail "compose ran with fibu secrets in .env"
  fi
  assert_contains "$out" "steht als Wert in"
  assert_contains "$out" "./taxtronik fibu setup managed uebernimmt ihn"
  [[ ! -s "$calls" ]] || test_fail "docker was called with fibu secrets in .env"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
  assert_contains "$out" "steht als Wert in .env (Altstand)"
  # deploy/update: Uebernahme.
  fibu_isolated "$env_file" eval 'load_env; configure_fibu_for_env' >"$out" 2>&1 || { cat "$out" >&2; test_fail "migration failed"; }
  assert_env_ohne_geheimnisse "$env_file"
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    if grep -q "^${key}=" "$env_file"; then test_fail "$key line left in .env"; fi
  done
  while read -r key value; do
    [[ "$(geheim_value "$key" | sha256sum | cut -c1-16)" == "$value" ]] || test_fail "$key not moved unchanged"
    [[ "$(file_mode "$SECRETS_DIR/$(fibu_geheimnis_datei "$key")")" == "600" ]] || test_fail "$key file is not 0600"
    assert_contains "$out" "$key aus .env nach"
  done <"$vorher"
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    value="$(geheim_value "$key")"
    [[ -z "$value" ]] || assert_no_secret "$out" "$value" "$key"
  done
  fibu_isolated "$env_file" eval '
      load_env; S3_GENERATED="$TMP_DIR/altstand.s3"
      docker() { :; }
      compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed after the migration"; }
  # Widerspruch: anderer Wert in der .env als in der Ablage -> nichts uebernehmen.
  anderes="$(tcms_generate_token "$(geheim_value FIBU_SERVICE_TOKEN)")"
  printf 'FIBU_SERVICE_TOKEN=%s\n' "$anderes" >>"$env_file"
  value="$(geheim_value FIBU_SERVICE_TOKEN)"
  if fibu_isolated "$env_file" eval 'load_env; fibu_configure_managed "" "" ""' >"$out" 2>&1; then
    test_fail "conflicting legacy value accepted"
  fi
  assert_contains "$out" "FIBU_SERVICE_TOKEN steht in"
  assert_contains "$out" "mit verschiedenen Werten; nichts uebernommen"
  [[ "$(geheim_value FIBU_SERVICE_TOKEN)" == "$value" ]] || test_fail "store changed despite the conflict"
  assert_no_secret "$out" "$anderes" "Token aus .env"
  pass "legacy fibu secrets in .env block compose, are reported, then moved unchanged into the store; conflicts stop"
}

# Regel: Fehlt ein Datenbankpasswort in der Ablage, laeuft docker compose im
# verwalteten Modus nicht (frueher der :?-Pflichtwert in der Compose-Datei).
test_compose_refuses_missing_db_passwords() {
  local env_file="$TMP_DIR/compose-dbpflicht.env" calls="$TMP_DIR/compose-dbpflicht.calls" out="$TMP_DIR/compose-dbpflicht.out"
  local key variante datei sicherung="$TMP_DIR/compose-dbpflicht.sicherung"
  export SECRETS_DIR="$TMP_DIR/compose-dbpflicht.geheim"
  managed_env "$env_file"
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD; do
    datei="$SECRETS_DIR/$(fibu_geheimnis_datei "$key")"
    cp -p "$datei" "$sicherung"
    for variante in fehlt leer; do
      if [[ "$variante" == fehlt ]]; then rm -f "$datei"; else : >"$datei"; fi
      : >"$calls"
      if fibu_isolated "$env_file" eval '
          load_env; S3_GENERATED="$TMP_DIR/compose-dbpflicht.s3"
          docker() { printf "%s\n" "$*" >>"'"$calls"'"; }
          compose --profile fibu up -d --no-deps fibu-migrate' >"$out" 2>&1; then
        test_fail "compose started fibu with $key $variante"
      fi
      assert_contains "$out" "$key fehlt - ./taxtronik fibu setup managed"
      [[ ! -s "$calls" ]] || test_fail "docker was called with $key $variante"
    done
    cp -p "$sicherung" "$datei"
  done
  # Andere Modi brauchen die Passwoerter nicht.
  for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD; do
    rm -f "$SECRETS_DIR/$(fibu_geheimnis_datei "$key")"
  done
  for variante in external disabled; do
    fibu_isolated "$env_file" eval '
        load_env; FIBU_DEPLOYMENT='"$variante"'; S3_GENERATED="$TMP_DIR/compose-dbpflicht.s3"
        docker() { :; }
        compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "$variante compose needed fibu database passwords"; }
  done
  pass "compose refuses a managed fibu while a database password is missing; other modes do not need them"
}

# Regel (Konsole-main ohne fibu): Ohne FIBU_DEPLOYMENT (Bestand) oder mit
# disabled laufen setup/deploy/update (prepare_env_interactive), Release-
# Vertrag, Compose-Guard, rollback, doctor, backup, Full-Backup und Restore
# wie vor der fibu-Anbindung: kein docker-/compose-/git-Aufruf fuer fibu,
# keine Pins, keine Geheimnisse, kein Ring, keine Meldung. Release-Commits mit
# leeren Pins oder ganz ohne fibu-release.env (Stand vor F5) stoeren nicht.
test_without_fibu_every_entry_point_stays_unchanged() {
  local repo="$TMP_DIR/ohne-fibu-repo" commit_alt commit_leer variante env_file before calls out
  local secrets="$TMP_DIR/ohne-fibu.geheim" list="$TMP_DIR/ohne-fibu.list"
  mkdir -p "$repo"; git -C "$repo" init -q
  printf 'x\n' >"$repo/README"; git -C "$repo" add README
  git -C "$repo" -c user.name=test -c user.email=test@example.test commit -q -m alt
  commit_alt="$(git -C "$repo" rev-parse HEAD)"
  # Leere Pins wie im ausgelieferten Stand (kein fibu-Tag; die Datei selbst
  # prueft verify-fibu-pins.test.sh, Fall 4).
  mkdir -p "$repo/infra/compose"
  pins_text "" "" "" "" >"$repo/infra/compose/fibu-release.env"
  git -C "$repo" add infra/compose/fibu-release.env
  git -C "$repo" -c user.name=test -c user.email=test@example.test commit -q -m pins
  commit_leer="$(git -C "$repo" rev-parse HEAD)"
  for variante in bestand disabled leer; do
    env_file="$TMP_DIR/ohne-fibu-$variante.env"; calls="$TMP_DIR/ohne-fibu-$variante.calls"; out="$TMP_DIR/ohne-fibu-$variante.out"
    {
      printf 'NODE_ENV=production\nTAXTRONIK_DEPLOY_CHANNEL=source\nTAXTRONIK_IMAGE_PREFIX=taxtronik\n'
      printf 'NEXTAUTH_URL=https://kanzlei.example.test\nPORTAL_PUBLIC_URL=https://mandanten.example.test\n'
      printf 'DEPLOYMENT_METHOD=standard\nS3_ACCESS_KEY=wegwerfak\nS3_SECRET_KEY=wegwerfsk\n'
      printf 'POSTGRES_PASSWORD=wegwerf-kk-superuser-0123456789\n'
      case "$variante" in
        disabled) printf 'FIBU_DEPLOYMENT=disabled\n' ;;
        leer) printf 'FIBU_DEPLOYMENT=\n' ;;
      esac
    } >"$env_file"
    chmod 0600 "$env_file"
    before="$(cat "$env_file")"
    : >"$calls"
    SECRETS_DIR="$secrets" CALLS="$calls" REPO="$repo" ALT="$commit_alt" LEER="$commit_leer" \
    fibu_isolated "$env_file" eval '
      docker() { printf "docker %s\n" "$*" >>"$CALLS"; return 0; }
      compose() { printf "compose %s\n" "$*" >>"$CALLS"; return 0; }
      git() { printf "git %s\n" "$*" >>"$CALLS"; command git "$@"; }
      load_env
      ROOT="$REPO"
      configure_fibu_for_env
      fibu_stage_release_pins "$ALT"
      fibu_stage_release_pins "$LEER"
      [[ -z "$FIBU_VERSION$FIBU_API_DIGEST_SUFFIX$FIBU_WORKER_DIGEST_SUFFIX$FIBU_MIGRATE_DIGEST_SUFFIX" ]] || exit 11
      dienst_ensure_image_pinning fibu "$ALT"
      dienst_ensure_image_pinning fibu "$LEER"
      provide_fibu_images
      start_fibu_for_deploy
      fibu_prepare_rollback "$ALT" "$LEER"
      fibu_rollback_activate
      fibu_rollback_recover
      backup_fibu_with_upload
      run_backup_fibu "$TMP_DIR/ohne-fibu-backups"
      [[ -z "${_FIBU_BACKUP_FILE:-}" ]] || exit 12
      fibu_ensure_backup_schedule
      ! fibu_managed || exit 13
      _DOCTOR_ERRS=0; _DOCTOR_WARNS=0
      _doctor_fibu >/dev/null
      printf "ERRS=%s WARNS=%s\n" "$_DOCTOR_ERRS" "$_DOCTOR_WARNS"
    ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "a fibu hook failed without fibu ($variante)"; }
    [[ ! -s "$calls" ]] || { cat "$calls" >&2; test_fail "fibu hooks called docker/compose/git without fibu ($variante)"; }
    [[ "$(cat "$out")" == "ERRS=0 WARNS=0" ]] || { cat "$out" >&2; test_fail "fibu hooks printed something without fibu ($variante)"; }
    [[ ! -e "$secrets" && ! -e "$secrets.betrieb" && ! -e "$TMP_DIR/no-rotation" ]] || \
      test_fail "fibu material, runtime files or state created without fibu ($variante)"
    # .env: nur der Modus wird festgeschrieben (wie beim Tax-CMS), sonst nichts.
    case "$variante" in
      disabled) [[ "$(cat "$env_file")" == "$before" ]] || test_fail ".env changed for disabled" ;;
      *)
        [[ "$(grep -c '^FIBU_' "$env_file")" == "1" ]] || { cat "$env_file" >&2; test_fail ".env got more than FIBU_DEPLOYMENT ($variante)"; }
        assert_key_equals "$env_file" FIBU_DEPLOYMENT disabled
        [[ "$(grep -v '^FIBU_DEPLOYMENT=' "$env_file")" == "$(grep -v '^FIBU_DEPLOYMENT=' <<<"$before")" ]] || \
          test_fail ".env changed beyond FIBU_DEPLOYMENT ($variante)"
        ;;
    esac
    # Compose: weder fibu-Dateien noch fibu-Werte im Aufruf; keine Passwoerter noetig.
    : >"$calls"
    SECRETS_DIR="$secrets" CALLS="$calls" fibu_isolated "$env_file" eval '
      load_env; S3_GENERATED="$TMP_DIR/ohne-fibu.s3"
      docker() {
        printf "ARGS %s\n" "$*" >>"$CALLS"
        printf "FIBU_UMGEBUNG %s\n" "$(compgen -e | grep -cE "^FIBU_(MATERIAL|COMPOSE|MIT)_" || true)" >>"$CALLS"
      }
      compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed without fibu ($variante)"; }
    assert_not_contains "$calls" "docker-compose.fibu"
    assert_contains "$calls" "FIBU_UMGEBUNG 0"
    [[ ! -e "$secrets.betrieb" ]] || test_fail "compose created fibu runtime files without fibu ($variante)"
  done
  # Full-Backup ohne fibu-Material: kein fibu-Pfad im verschluesselten Archiv.
  (
    root="$TMP_DIR/ohne-fibu-full"; mkdir -p "$root/payload" "$root/dest"
    printf 'X=1\n' >"$root/.env"
    ROOT="$root"; FIBU_SECRETS_DIR="$root/.taxtronik/fibu-geheim"; STATE="$root/none"
    TCMS_CODE_KEY_ROTATION_STATE="$root/none"; FIBU_ROTATION_STATE="$root/none"; FIBU_BACKUP_STAMP="$root/none"
    BACKUP_AGE_RECIPIENT=age1wegwerf
    require_cmd() { :; }
    # shellcheck disable=SC2317 # Attrappe fuer age
    age() { tar -tf - >"$list"; }
    encrypt_full_backup_payload "$root/payload" "$root/dest"
  ) >/dev/null 2>&1 || test_fail "full backup payload without fibu failed"
  assert_contains "$list" ".env"
  assert_not_contains "$list" "fibu"
  pass "without fibu, setup, release contract, compose, rollback, doctor, backup and full backup stay unchanged"
}

# Regel: doctor prueft die Laufzeitdateien (Verzeichnis root 0700, je Datei
# UID des Dienstes und 0400, Inhalt wie aus der Ablage) und meldet jede
# Abweichung ohne Wert; ein von Docker angelegtes Verzeichnis oder eine
# geloeschte Datei loest beim naechsten Compose-Aufruf die Neubereitstellung
# aus, fibu setup erzwingt sie.
test_doctor_reports_runtime_file_owner_mode_and_staleness() {
  local env_file="$TMP_DIR/dr-laufzeit.env" out="$TMP_DIR/dr-laufzeit.out" lz key value
  export SECRETS_DIR="$TMP_DIR/dr-laufzeit.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  fibu_isolated "$env_file" eval 'load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "provisioning failed"; }
  # Fehlende Datei bzw. Verzeichnis an ihrer Stelle (Docker-Artefakt): der
  # naechste Compose-Aufruf stellt neu bereit (Kennung des Verzeichnisses).
  rm -f "$lz/fibu-migrate.owner-url"; mkdir "$lz/fibu-migrate.owner-url"
  fibu_isolated "$env_file" eval '
    load_env; S3_GENERATED="$TMP_DIR/dr-laufzeit.s3"; docker() { :; }; compose ps' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "compose failed"; }
  [[ -f "$lz/fibu-migrate.owner-url" ]] || test_fail "a Docker-created directory was not replaced by the file"
  if [[ "$(id -u)" != "0" ]]; then
    pass "doctor checks runtime files (# SKIP Eigentuemer, Modus und Inhalt nur als root pruefbar)"
    return 0
  fi
  doctor_rows "$env_file" "$out" "$(live_docker_stub)"
  assert_contains "$out" "20 Dateien, root 0700, je Datei UID des Dienstes und 0400, aktuell"
  chmod 0644 "$lz/fibu-api.dienst-tokens"
  chown 0:0 "$lz/fibu-worker.db-url"
  chmod 0600 "$lz/konsole.dienst-token"; printf 'veraltet-%s' "$(printf 'a%.0s' {1..40})" >"$lz/konsole.dienst-token"; chmod 0400 "$lz/konsole.dienst-token"
  : >"$lz/fremd"
  doctor_rows "$env_file" "$out" "$(live_docker_stub)"
  # Zwei Teile: "<datei>: Eigentuemer/Modus ..." in einem Literal hielte gitleaks fuer einen Schluessel.
  assert_contains "$out" "fibu-api.dienst-tokens"
  assert_contains "$out" ": Eigentuemer/Modus 10003 10003 644 statt 10003 10003 400"
  assert_contains "$out" "fibu-worker.db-url: Eigentuemer/Modus 0 0 400 statt 10002 10002 400"
  assert_contains "$out" "konsole.dienst-token ist veraltet"
  assert_contains "$out" "unerwarteter Eintrag fremd"
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    value="$(geheim_value "$key")"
    [[ -z "$value" ]] || assert_no_secret "$out" "$value" "$key"
  done
  chmod 0755 "$lz"
  doctor_rows "$env_file" "$out" "$(live_docker_stub)"
  assert_contains "$out" "Verzeichnis muss root gehoeren und 0700 sein (ist 0 0 755)"
  # fibu setup erzwingt die Neubereitstellung; danach wieder OK.
  fibu_isolated "$env_file" eval '
    load_env; S3_GENERATED="$TMP_DIR/dr-laufzeit.s3"; docker() { :; }
    cmd_fibu_setup managed --no-start; compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "setup failed"; }
  doctor_rows "$env_file" "$out" "$(live_docker_stub)"
  assert_contains "$out" "20 Dateien, root 0700, je Datei UID des Dienstes und 0400, aktuell"
  pass "doctor reports wrong owner, mode, stale content and extra entries of the runtime files; setup repairs them"
}

# Regel (CLI ohne root): Die Laufzeitdateien schreibt und liest ein
# kurzlebiger Hilfscontainer mit dem digest-gepinnten PostgreSQL-Image der
# Konsole, ohne Netz, read-only, nur mit den noetigen Capabilities; Inhalte
# nur ueber stdin, kein Geheimnis in einer Kommandozeile.
test_runtime_files_via_helper_container_without_root() {
  local env_file="$TMP_DIR/helfer.env" calls="$TMP_DIR/helfer.calls" out="$TMP_DIR/helfer.out" lz image key value
  export SECRETS_DIR="$TMP_DIR/helfer.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  image="$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:[^[:space:]]*\)[[:space:]]*$/\1/p' "$BASE" | head -n1)"
  [[ "$image" =~ ^postgres:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || test_fail "no pinned postgres image in the base compose"
  rm -rf "$lz" "${lz%/*}.stand"
  : >"$calls"
  HELFER=1 LAUFZEIT_DOCTOR_ECHT=1 fibu_isolated "$env_file" eval '
    load_env; fibu_geheimnisse_laden
    # Attrappe: protokolliert die Kommandozeile und fuehrt das Skript lokal
    # auf dem eingebundenen Verzeichnis aus.
    docker() {
      local -a a=("$@"); local i src="" skript="" name=""
      printf "ARGV %s\n" "${a[*]//$'"'"'\n'"'"'/ }" >>"'"$calls"'"
      [[ "$1" == run ]] || return 0
      for ((i = 0; i < ${#a[@]}; i++)); do
        [[ "${a[i]}" == -v ]] && src="${a[i+1]%%:/basis*}"
        [[ "${a[i]}" == -c ]] && { skript="${a[i+1]}"; name="${a[i+4]}"; }
      done
      sh -c "$skript" fibu-laufzeit "$src" "$name"
    }
    fibu_laufzeit_bereitstellen managed
    _DOCTOR_ERRS=0; _DOCTOR_WARNS=0
    _doctor_fibu_laufzeit managed
    printf "ERRS=%s\n" "$_DOCTOR_ERRS"
  ' >"$out" 2>&1 || { cat "$out" >&2; test_fail "helper provisioning failed"; }
  assert_contains "$calls" "ARGV run --rm -i --network none --read-only --user 0:0 --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --security-opt no-new-privileges:true --entrypoint sh -v ${lz%/*}:/basis $image -c"
  assert_contains "$calls" "ARGV run --rm -i --network none --read-only --user 0:0 --cap-drop ALL --cap-add DAC_READ_SEARCH --security-opt no-new-privileges:true --entrypoint sh -v ${lz%/*}:/basis:ro $image -c"
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    value="$(geheim_value "$key")"
    [[ -z "$value" ]] || assert_no_secret "$calls" "$value" "$key"
  done
  while IFS= read -r value; do assert_no_secret "$calls" "$value" "Siegel-Schluessel"; done < <(ring_values "$SECRETS_DIR/siegel-schluesselring.json")
  assert_no_secret "$calls" "postgresql://" "Verbindung"
  [[ "$(laufzeit_besitz "$lz/fibu-api.db-url")" == "$FIBU_UID_API $FIBU_UID_API 400" ]] || test_fail "api url owner via helper"
  [[ "$(laufzeit_besitz "$lz/konsole.akteur-schluessel")" == "$FIBU_UID_KONSOLE $FIBU_UID_KONSOLE 400" ]] || test_fail "console key owner via helper"
  [[ "$(find "$lz" -mindepth 1 | wc -l)" == "20" ]] || test_fail "helper did not provide all runtime files"
  if [[ "$(id -u)" == "0" ]]; then assert_contains "$out" "ERRS=0"; fi
  pass "without root a pinned, offline, read-only helper container provides and reads the runtime files; no secret in argv"
}

# Regel: Laufzeitdateien und Compose-Dateien passen zusammen: jede Secret-Datei
# der Compose-Dateien stellt die CLI bereit (und keine weitere), mit der UID
# des lesenden Dienstes (user: in docker-compose.fibu.yml; app/worker laufen
# als USER node = 1000 der Konsole-Images); read_only bleibt an allen Diensten.
test_runtime_files_match_compose_users_and_secret_files() {
  local erwartet="$TMP_DIR/konsistenz.erwartet" ist="$TMP_DIR/konsistenz.ist" datei
  # Ein Stand ohne Portaldienst bindet dessen Dateien nirgends ein.
  fibu_laufzeit_eintraege managed | awk '{ print $1, $2 }' | \
    { if grep -q '^  portal:$' "$FIBU_ANBINDUNG_COMPOSE"; then cat; else grep -v '^portal\.'; fi; } | LC_ALL=C sort >"$erwartet"
  "$NODE_BIN" - "$FIBU_COMPOSE" "$FIBU_ANBINDUNG_COMPOSE" "$FIBU_UID_KONSOLE" >"$ist" <<'JS' || test_fail "compose files not readable"
const fs = require('node:fs');
const [fibu, anbindung, konsoleUid] = process.argv.slice(2);
const zeilen = new Set();
for (const datei of [fibu, anbindung]) {
  const text = fs.readFileSync(datei, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const dateiVon = {}, dienste = {};
  let abschnitt = '', dienst = '', inSecrets = false, secret = '';
  for (const z of text) {
    if (/^\S/.test(z)) { abschnitt = z.replace(/:.*/, ''); dienst = ''; secret = ''; continue; }
    if (abschnitt === 'services') {
      let m;
      if ((m = /^  ([a-z-]+):$/.exec(z))) { dienst = m[1]; dienste[dienst] = { user: null, secrets: [], readOnly: false }; inSecrets = false; continue; }
      if (!dienst) continue;
      if ((m = /^    user: '(\d+):(\d+)'$/.exec(z))) dienste[dienst].user = m[1] === m[2] ? m[1] : 'uid!=gid';
      if (/^    read_only: true$/.test(z)) dienste[dienst].readOnly = true;
      if (/^    secrets:$/.test(z)) { inSecrets = true; continue; }
      if (/^    \S/.test(z)) inSecrets = false;
      if (inSecrets && (m = /^      - (?:source: )?([a-z_]+)$/.exec(z))) dienste[dienst].secrets.push(m[1]);
    }
    if (abschnitt === 'secrets') {
      let m;
      if ((m = /^  ([a-z_]+):$/.exec(z))) secret = m[1];
      if (secret && (m = /^    (\S+): (.*)$/.exec(z))) {
        if (m[1] !== 'file') throw new Error(`${secret}: Quelle ${m[1]} statt file`);
        const pfad = /^\.\.\/\.\.\/\.taxtronik\/fibu-laufzeit\/([a-z0-9.-]+)$/.exec(m[2]);
        if (!pfad) throw new Error(`${secret}: Pfad ${m[2]}`);
        dateiVon[secret] = pfad[1];
      }
    }
  }
  for (const [name, d] of Object.entries(dienste)) {
    if (d.secrets.length === 0) continue;
    if (!d.readOnly && datei === fibu) throw new Error(`${name}: read_only fehlt`);
    const uid = d.user ?? konsoleUid;
    for (const s of d.secrets) {
      if (!dateiVon[s]) throw new Error(`${name}: Secret ${s} ohne Datei`);
      zeilen.add(`${dateiVon[s]} ${uid}`);
    }
  }
}
process.stdout.write([...zeilen].sort().join('\n') + '\n');
JS
  LC_ALL=C sort -o "$ist" "$ist"
  diff -u "$erwartet" "$ist" >&2 || test_fail "runtime files and compose secrets differ"
  for datei in "$REPO_ROOT/infra/docker/Dockerfile.web" "$REPO_ROOT/infra/docker/Dockerfile.worker"; do
    grep -qx 'USER node' "$datei" || test_fail "$(basename "$datei") no longer runs as USER node (uid $FIBU_UID_KONSOLE)"
    grep -Eq '^ARG NODE_BASE_IMAGE=node:[0-9.]+-alpine' "$datei" || test_fail "$(basename "$datei"): node alpine base (node = 1000) expected"
  done
  [[ "$(grep -c "user: '$FIBU_UID_POSTGRES:$FIBU_UID_POSTGRES'" "$FIBU_COMPOSE")" == "2" ]] || test_fail "fibu-db/fibu-migrate user"
  grep -q "user: '$FIBU_UID_API:$FIBU_UID_API'" "$FIBU_COMPOSE" || test_fail "fibu-api user"
  grep -q "user: '$FIBU_UID_WORKER:$FIBU_UID_WORKER'" "$FIBU_COMPOSE" || test_fail "fibu-worker user"
  pass "runtime files match the compose secret files and the UID of each reading service"
}

# ---------------------------------------------------------------------------
# Einstieg
# ---------------------------------------------------------------------------
test_cli_dispatches_fibu_commands() {
  local out="$TMP_DIR/cli.out"
  bash "$REPO_ROOT/taxtronik" help >"$out" 2>&1
  assert_contains "$out" "./taxtronik fibu setup"
  bash "$REPO_ROOT/taxtronik" fibu help >"$out" 2>&1 || test_fail "fibu help failed"
  assert_contains "$out" "./taxtronik fibu restore --file <dump> --confirm-overwrite RESTORE_FIBU_DATABASE"
  if bash "$REPO_ROOT/taxtronik" fibu unbekannt >"$out" 2>&1; then test_fail "unknown fibu command accepted"; fi
  assert_contains "$out" "Unbekanntes fibu-Kommando"
  # Unbekannte Argumente von setup werden nie wiedergegeben (koennten Geheimnisse sein).
  if ( cmd_fibu_setup managed geheimesArgument0123 ) >"$out" 2>&1; then test_fail "unknown setup argument accepted"; fi
  assert_not_contains "$out" "geheimesArgument0123"
  pass "./taxtronik dispatches fibu commands and never echoes unknown arguments"
}

run_test test_mode_defaults_to_disabled_and_rejects_unknown_values
run_test test_compose_loads_fibu_files_by_mode_and_scopes_material
run_test test_compose_refuses_managed_without_required_material
run_test test_writer_guard_spares_only_fibu_services
run_test test_release_pins_are_read_strictly_from_a_commit
run_test test_registry_compose_requires_signed_fibu_pins
run_test test_stage_release_pins_fail_closed_only_when_managed
run_test test_managed_setup_generates_contract_conform_secrets_once
run_test test_setup_rejects_former_tsa_options
run_test test_interrupted_key_creation_is_completed_by_the_next_run
run_test test_external_keys_change_only_with_an_explicit_setup
run_test test_seal_ring_is_never_replaced_or_silently_recreated
run_test test_rotate_siegel_appends_and_keeps_every_old_key
run_test test_material_is_validated_and_stored_privately
run_test test_lesedienst_is_on_only_with_complete_configuration
run_test test_runtime_files_have_reader_uid_mode_0400_and_exact_content
run_test test_only_the_migration_step_gets_its_connection
run_test test_failed_migration_start_leaves_no_connection_behind
run_test test_external_setup_needs_https_origin_and_prints_public_key_only
run_test test_setup_and_rotation_never_expose_secrets
run_test test_token_rotation_overlaps_and_retires_the_old_token
run_test test_key_rotation_waits_five_minutes_and_resumes
run_test test_disable_keeps_volume_ring_and_passwords_and_restarts_writers_first
run_test test_write_errors_never_replace_fibu_files
run_test test_moving_a_secret_keeps_every_line_of_a_latin1_env
run_test test_doctor_checks_modes_material_and_never_prints_values
run_test test_doctor_live_checks_networks_and_seal_keys
run_test test_doctor_live_reports_missing_or_empty_database
run_test test_deploy_start_order_and_fallback_to_previous_images
run_test test_fallback_tries_both_services_and_names_every_failure
run_test test_rollback_requires_a_target_that_knows_fibu
run_test test_backup_writes_checked_dump_with_checksum_and_uploads_both
run_test test_restore_validates_arguments_before_any_effect
run_test test_restore_order_and_seal_key_gate
run_test test_only_one_fibu_operation_at_a_time
run_test test_restore_on_a_new_host_resolves_the_signed_release
run_test test_dr_runbooks_end_with_schedule_and_signal_on_a_new_host
run_test test_dr_runbooks_name_every_tool_deploy_only_checks
run_test test_open_restore_marker_blocks_every_entry_point
run_test test_open_restore_marker_stops_the_full_backup_before_any_effect
run_test test_full_backup_checks_the_fibu_database_before_stopping_anything
run_test test_existing_fibu_data_never_counts_as_none
run_test test_schedule_rotates_although_the_upload_fails
run_test test_backup_dumps_locally_before_it_needs_the_object_store
run_test test_schedule_makes_room_without_giving_up_good_backups
run_test test_schedule_makes_room_before_the_database_must_answer
run_test test_backup_respects_a_disable_in_the_meantime
run_test test_waiting_backup_uses_the_settings_of_the_time_it_runs
run_test test_aborted_restore_withdraws_the_database_connection_at_once
run_test test_repeated_signal_leaves_no_plain_dump_behind
run_test test_repeated_signal_ends_the_restore_like_any_other_abort
run_test test_leftover_of_an_interrupted_recreate_never_replaces_a_service
run_test test_second_terminal_does_not_disturb_the_runtime_files
run_test test_disable_leaves_no_runtime_files_beside_a_running_call
run_test test_full_disk_still_shows_and_stops_services
run_test test_backup_schedule_coexists_with_the_tcms_block
run_test test_full_backup_payload_includes_the_secrets_dir
run_test test_full_backup_carries_the_backup_stamp_to_a_new_host
run_test test_full_backup_alone_proves_earlier_books
run_test test_full_tmpdir_never_hides_a_good_dump
run_test test_full_backup_omits_the_stamp_of_a_proven_empty_dump
run_test test_worker_restart_checks_the_run_state_instead_of_a_healthcheck
run_test test_managed_without_api_image_fails_closed_everywhere
run_test test_legacy_env_secrets_are_moved_once_and_compose_fails_closed
run_test test_compose_refuses_missing_db_passwords
run_test test_without_fibu_every_entry_point_stays_unchanged
run_test test_doctor_reports_runtime_file_owner_mode_and_staleness
run_test test_runtime_files_via_helper_container_without_root
run_test test_runtime_files_match_compose_users_and_secret_files
run_test test_cli_dispatches_fibu_commands
run_listen_tests

if (( TESTS_FAILED > 0 )); then
  printf '\n%s ops-fibu tests failed, %s passed:\n' "$TESTS_FAILED" "$TESTS_RUN" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
printf '\n%s ops-fibu tests passed.\n' "$TESTS_RUN"
