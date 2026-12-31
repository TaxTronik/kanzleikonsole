#!/usr/bin/env bash
# =============================================================================
# Angriffsdurchlauf fibu-Betrieb (ADR 0016, F5): scripts/ops/fibu.sh.
# Ausgefuehrte Angriffe, erwartetes Verhalten:
#   - FIBU_MATERIAL_* in der .env (untergeschobenes Material) erreicht weder
#     Compose noch die Laufzeitdateien; massgeblich sind nur die Dateien unter
#     .taxtronik/fibu-geheim/, doctor meldet die Werte als WARN.
#   - Symlinks (Ablage, Materialdatei, Laufzeitverzeichnis) und Fremdeintraege
#     werden nie gelesen oder gefolgt.
#   - Manipulierte Siegel-Ringe (Zusatzfelder, aktiver Schluessel fehlt, kurze
#     oder nicht-Base64-Schluessel, IDs mit Pfadzeichen) weist der Validator ab.
#   - Cron-Zeile und lokale Rotation der Sicherungen lassen sich nicht zu
#     Injektion oder Loeschen fremder Dateien nutzen.
#   - Ein manipulierter Rotationszustand (Rechte, Phase, Kennungen) wird nicht
#     geraten, sondern abgewiesen.
#   - URLs mit Zugangsdaten, Query, Pfad (Konsole) oder Steuerzeichen werden
#     abgewiesen.
#   - Datenbankpasswoerter in der Ablage, die eine Verbindungs-URL umlenken oder
#     aufbrechen koennten (@, :, /, ?, #, %, Leerraum, Zeilenumbruch,
#     Nicht-ASCII, zu kurz oder zu lang), erreichen nie eine URL oder
#     Laufzeitdatei: Compose, setup, restore brechen vor jeder Wirkung ab,
#     doctor meldet FEHLT, kein Wert erscheint in Ausgaben.
#   - Alte FIBU_COMPOSE_DB_*_URL in der .env, Fremdeintraege im
#     Laufzeitverzeichnis und liegen gebliebene Zwischenverzeichnisse erreichen
#     die Container nicht.
#
# Nutzt die Hilfen aus ops-fibu.test.sh (alles vor dessen run_test-Aufrufen).
#   bash scripts/tests/redteam-ops-fibu.test.sh
# =============================================================================
set -euo pipefail

RT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck disable=SC1090 # Hilfen der bestehenden Suite, ohne deren Testlauf
source <(sed -e '/^run_test test_/,$d' \
  -e "s|^REPO_ROOT=.*|REPO_ROOT=\"$RT_ROOT\"|" "$RT_ROOT/scripts/tests/ops-fibu.test.sh")

test_rt_env_material_cannot_replace_the_files() {
  local env_file="$TMP_DIR/rt-env.env" calls="$TMP_DIR/rt-env.calls" out="$TMP_DIR/rt-env.out" lz
  export SECRETS_DIR="$TMP_DIR/rt-env.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  printf 'FIBU_MATERIAL_BILLBEE_ZUGAENGE=untergeschoben\nFIBU_MATERIAL_SIEGEL_SCHLUESSELRING=untergeschoben\n' >>"$env_file"
  rm -f "${lz%/*}.stand"
  : >"$calls"
  fibu_isolated "$env_file" eval '
    load_env; S3_GENERATED="$TMP_DIR/rt-env.s3"
    docker() { printf "UMGEBUNG %s\n" "$(compgen -e | grep -c "^FIBU_MATERIAL_" || true)" >>"'"$calls"'"; }
    compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed"; }
  assert_contains "$calls" "UMGEBUNG 0"
  [[ ! -s "$lz/fibu-worker.billbee-zugaenge" ]] || test_fail "runtime billbee file was filled from .env"
  cmp -s "$lz/fibu-worker.siegel-schluesselring" "$SECRETS_DIR/siegel-schluesselring.json" || test_fail "runtime ring does not come from the store"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
  assert_contains "$out" "FIBU_MATERIAL_BILLBEE_ZUGAENGE"
  assert_contains "$out" "der Wert wird ignoriert"
  pass "material smuggled into .env never reaches compose or the runtime files; doctor flags it"
}

test_rt_symlinks_and_foreign_entries_are_never_followed() {
  local env_file="$TMP_DIR/rt-link.env" out="$TMP_DIR/rt-link.out" aussen="$TMP_DIR/rt-link-aussen" lz
  local bereit='load_env; fibu_geheimnisse_laden; fibu_laufzeit_bereitstellen managed'
  export SECRETS_DIR="$TMP_DIR/rt-link.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  mkdir -p "$aussen"
  # 1) Materialdatei als Symlink auf eine fremde Datei: gilt als fehlend (der
  #    Siegel-Ring ist Pflicht, also bricht die Bereitstellung ab).
  printf 'fremd\n' >"$aussen/fremd.pem"
  chmod 0644 "$aussen/fremd.pem"
  mv "$SECRETS_DIR/siegel-schluesselring.json" "$aussen/ring.json"
  ln -s "$aussen/fremd.pem" "$SECRETS_DIR/siegel-schluesselring.json"
  if fibu_isolated "$env_file" eval "$bereit" >"$out" 2>&1; then
    test_fail "symlinked material was used"
  fi
  rm -f "$SECRETS_DIR/siegel-schluesselring.json"
  mv "$aussen/ring.json" "$SECRETS_DIR/siegel-schluesselring.json"
  # 2) Unterverzeichnis im Geheimnisverzeichnis.
  mkdir "$SECRETS_DIR/unter"
  if fibu_isolated "$env_file" eval "$bereit" >"$out" 2>&1; then
    test_fail "directory inside the secrets dir accepted"
  fi
  rmdir "$SECRETS_DIR/unter"
  # 3) Laufzeitverzeichnis als Symlink auf ein fremdes Verzeichnis.
  mkdir -p "$aussen/laufzeit"; printf 'fremd\n' >"$aussen/laufzeit/behalten"
  rm -rf "$lz"; ln -s "$aussen/laufzeit" "$lz"; rm -f "${lz%/*}.stand"
  if fibu_isolated "$env_file" eval "$bereit" >"$out" 2>&1; then
    test_fail "symlinked runtime dir accepted"
  fi
  assert_contains "$out" "darf kein Symlink sein"
  [[ -f "$aussen/laufzeit/behalten" && "$(find "$aussen/laufzeit" -mindepth 1 | wc -l)" == "1" ]] || \
    test_fail "the target of a symlinked runtime dir was written"
  rm -f "$lz"
  # 4) Das Geheimnisverzeichnis selbst als Symlink.
  mv "$SECRETS_DIR" "$aussen/echt"
  ln -s "$aussen/echt" "$SECRETS_DIR"
  if fibu_isolated "$env_file" eval "$bereit" >"$out" 2>&1; then
    test_fail "symlinked secrets dir accepted"
  fi
  assert_contains "$out" "darf kein Symlink sein"
  [[ "$(file_mode "$aussen/fremd.pem")" == "644" ]] || test_fail "a file outside the secrets dir was touched"
  pass "symlinks and foreign entries in the store and the runtime dir are refused, never followed"
}

test_rt_crafted_seal_rings_are_rejected() {
  local ring="$TMP_DIR/rt-ring.json" key32 key16 probe
  key32="$(head -c 32 /dev/urandom | base64 | tr -d '\n')"
  key16="$(head -c 16 /dev/urandom | base64 | tr -d '\n')"
  for probe in \
    '{"aktiv":"a","schluessel":{"a":"'"$key32"'"},"extra":1}' \
    '{"aktiv":"b","schluessel":{"a":"'"$key32"'"}}' \
    '{"aktiv":"a","schluessel":{"a":"'"$key16"'"}}' \
    '{"aktiv":"a","schluessel":{"a":"kein base64!"}}' \
    '{"aktiv":"../a","schluessel":{"../a":"'"$key32"'"}}' \
    '{"aktiv":"a b","schluessel":{"a b":"'"$key32"'"}}' \
    '["a"]' \
    '{"aktiv":"a","schluessel":[]}' \
    'kein json'; do
    printf '%s' "$probe" >"$ring"
    [[ -n "$(fibu_material_problem siegel-schluesselring "$ring")" ]] || \
      test_fail "crafted ring accepted: ${probe:0:40}"
  done
  printf '{"aktiv":"a","schluessel":{"a":"%s","alt":"%s"}}' "$key32" "$key32" >"$ring"
  [[ -z "$(fibu_material_problem siegel-schluesselring "$ring")" ]] || test_fail "valid ring rejected"
  pass "crafted seal key rings (extra fields, short keys, path-like ids, wrong types) are rejected"
}

test_rt_cron_line_and_rotation_cannot_be_abused() {
  local log="$TMP_DIR/rt-cron/zeitplan.log" dir="$TMP_DIR/rt-rotate" aussen="$TMP_DIR/rt-rotate-aussen" root i name
  for root in "/srv/it's-mine" "/srv/pct%d" $'/srv/a\nb' '/srv/back\slash' ''; do
    if fibu_backup_cron_line "$root" "$log" >/dev/null 2>&1; then test_fail "cron line accepted: $(printf %q "$root")"; fi
  done
  [[ "$(fibu_backup_cron_line '/srv/my app/$HOME' "$log")" == *"cd '/srv/my app/\$HOME' && ./taxtronik fibu backup --zeitplan"* ]] || \
    test_fail "cron line not single-quoted"
  mkdir -p "$dir" "$aussen"
  for i in 1 2 3 4; do
    name="$(printf 'fibu-db-202001%02d-0000%02d-a%02d.dump' "$i" "$i" "$i")"
    # Mit Inhalt: Leere Reste eines Abbruchs zaehlen nicht als Dump (FP-L1-N10).
    printf 'PGDMPwegwerf' >"$dir/$name"; printf 'pruefsumme' >"$dir/$name.sha256"
  done
  : >"$dir/fibu-db-boese.dump"; : >"$dir/behalten.txt"
  printf 'opfer\n' >"$aussen/opfer.dump"
  ln -s "$aussen/opfer.dump" "$dir/fibu-db-20190101-000000-lnk.dump"
  fibu_backup_rotate "$dir" 2 >/dev/null 2>&1 || test_fail "rotate failed"
  [[ -f "$dir/fibu-db-boese.dump" && -f "$dir/behalten.txt" && -f "$aussen/opfer.dump" ]] || \
    test_fail "rotation removed foreign files or followed a symlink"
  [[ -f "$dir/fibu-db-20200104-000004-a04.dump" && -f "$dir/fibu-db-20200103-000003-a03.dump" ]] || \
    test_fail "rotation removed the newest dumps"
  [[ ! -e "$dir/fibu-db-20200101-000001-a01.dump" && ! -e "$dir/fibu-db-20200101-000001-a01.dump.sha256" ]] || \
    test_fail "oldest pair not rotated"
  for i in 0 366 abc '1;rm' ' 5'; do
    if FIBU_BACKUP_KEEP="$i" fibu_backup_keep >/dev/null 2>&1; then test_fail "keep accepted: $i"; fi
  done
  pass "cron line and local rotation cannot be turned into injection or foreign deletions"
}

test_rt_tampered_rotation_state_is_refused() {
  local state="$TMP_DIR/rt-state" out="$TMP_DIR/rt-state.out" variante
  for variante in rechte phase kennung doppelt aufrufer; do
    {
      printf 'format=1\nkind=token\nphase=%s\n' "$([[ "$variante" == phase ]] && printf 'fertig' || printf 'published')"
      printf 'old_id=%s\n' "$([[ "$variante" == kennung ]] && printf 'tok:$(id)' || printf 'tok:%s' "$(printf '1%.0s' {1..16})")"
      printf 'new_id=tok:%s\ncreated_at_epoch=1700000000\nswitched_at_epoch=\n' "$(printf '2%.0s' {1..16})"
      [[ "$variante" != doppelt ]] || printf 'phase=switched\n'
      [[ "$variante" != aufrufer ]] || printf 'caller=portal$(id)\n'
    } >"$state"
    if [[ "$variante" == rechte ]]; then chmod 0644 "$state"; else chmod 0600 "$state"; fi
    if ( FIBU_ROTATION_STATE="$state"; dienst_rotation_lesen fibu ) >"$out" 2>&1; then
      test_fail "tampered rotation state accepted: $variante"
    fi
  done
  pass "a tampered rotation state (mode, phase, ids, duplicates, caller) is refused instead of guessed"
}

test_rt_urls_with_credentials_query_or_control_chars_are_rejected() {
  local url
  # Eine TSA-Adresse fuer fibu gibt es seit E13 nicht mehr (fibu_valid_tsa_url entfiel).
  for url in 'https://fibu.example.test/pfad' 'https://fibu.example.test?x' 'https://a@fibu.example.test' \
    'http://fibu.example.test' 'https://fibu-api:3300/../' $'https://fibu.example.test\r'; do
    if fibu_valid_external_url "$url"; then test_fail "external URL accepted: $(printf %q "$url")"; fi
  done
  fibu_valid_external_url 'https://fibu.example.test:8443' || test_fail "valid external URL rejected"
  pass "external URLs with credentials, queries, paths or control characters are rejected"
}

test_rt_malformed_db_passwords_never_reach_a_url() {
  local env_file="$TMP_DIR/rt-dbpw.env" calls="$TMP_DIR/rt-dbpw.calls" out="$TMP_DIR/rt-dbpw.out"
  local dump="$TMP_DIR/rt-dbpw-dumps/fibu-db-20260101-000000-abc.dump" sicherung="$TMP_DIR/rt-dbpw.sicherung"
  local basis wert key datei i lz
  local -a boese
  export SECRETS_DIR="$TMP_DIR/rt-dbpw.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  basis="$(printf 'A%.0s' {1..32})"
  boese=(
    "${basis}@boese.example:5432/fibu#"
    "${basis}:x"
    "${basis}/../postgres"
    "${basis}?sslmode=disable"
    "${basis}%40boese.example"
    "${basis} leer"
    "${basis}"$'\n'"zweite"
    "${basis}"$'\t'"x"
    "${basis}ä"
    "kurz-0123456789"
    "$(printf 'B%.0s' {1..257})"
  )
  mkdir -p "$(dirname "$dump")"; printf 'PGDMPx' >"$dump"
  ( cd "$(dirname "$dump")" && sha256sum -- "$(basename "$dump")" >"$(basename "$dump").sha256" )
  # Wert nur ueber die Umgebung an node, nie als Argument.
  ablegen() { BOESE="$1" "$NODE_BIN" -e 'require("node:fs").writeFileSync(process.argv[1], process.env.BOESE, { mode: 0o600 })' "$2"; }
  i=0
  for wert in "${boese[@]}"; do
    i=$((i + 1))
    for key in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD; do
      datei="$SECRETS_DIR/$(fibu_geheimnis_datei "$key")"
      cp -p "$datei" "$sicherung"
      ablegen "$wert" "$datei"
      : >"$calls"
      if fibu_isolated "$env_file" eval '
          load_env; S3_GENERATED="$TMP_DIR/rt-dbpw.s3"
          docker() { printf "%s\n" "$*" >>"'"$calls"'"; }
          compose --profile fibu up -d --no-deps fibu-migrate' >"$out" 2>&1; then
        test_fail "compose accepted malformed $key (Probe $i)"
      fi
      if [[ "$wert" == *$'\n'* ]]; then
        # Ein Zeilenumbruch kann aus der Datei nicht als ein Wert gelesen
        # werden; massgeblich ist, dass nichts startet.
        assert_contains "$out" "$key"
      else
        assert_contains "$out" "$key hat kein gueltiges Format"
      fi
      [[ ! -s "$calls" ]] || test_fail "docker was called with malformed $key (Probe $i)"
      assert_no_secret "$out" "$wert" "boeses Passwort $i"
      if [[ -d "$lz" ]] && grep -rqF -- "$basis" "$lz" 2>/dev/null; then
        test_fail "malformed $key reached a runtime file (Probe $i)"
      fi
      cp -p "$sicherung" "$datei"
    done
  done
  # restore, setup und doctor mit einem boesen Wert in der Ablage.
  datei="$SECRETS_DIR/$(fibu_geheimnis_datei FIBU_DB_APP_PASSWORD)"
  cp -p "$datei" "$sicherung"
  for wert in "${boese[@]}"; do
    [[ "$wert" != *$'\n'* ]] || continue
    ablegen "$wert" "$datei"
    : >"$calls"
    if fibu_run "$env_file" '
        docker() { printf "docker %s\n" "$*" >>"'"$calls"'"; }
        compose() { printf "compose %s\n" "$*" >>"'"$calls"'"; }
        cmd_fibu_restore --file "$1" --confirm-overwrite RESTORE_FIBU_DATABASE' "$dump" >"$out" 2>&1; then
      test_fail "restore accepted a malformed database password"
    fi
    assert_contains "$out" "FIBU_DB_APP_PASSWORD hat kein gueltiges Format"
    [[ ! -s "$calls" ]] || { cat "$calls" >&2; test_fail "restore touched docker before rejecting the password"; }
    assert_no_secret "$out" "$wert" "boeses Passwort (restore)"
    if fibu_isolated "$env_file" eval 'load_env; docker() { return 1; }; fibu_configure_managed "" "" ""' >"$out" 2>&1; then
      test_fail "setup kept a malformed database password"
    fi
    assert_contains "$out" "FIBU_DB_APP_PASSWORD hat kein gueltiges Format"
    assert_no_secret "$out" "$wert" "boeses Passwort (setup)"
    cmp -s "$datei" <(printf '%s' "$wert") || test_fail "setup replaced a malformed password silently"
    doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
    assert_contains "$out" "FIBU_DB_APP_PASSWORD"
    assert_contains "$out" "kein gueltiges Format"
    assert_no_secret "$out" "$wert" "boeses Passwort (doctor)"
  done
  cp -p "$sicherung" "$datei"
  pass "malformed fibu database passwords never reach a URL; compose, restore, setup stop and doctor reports"
}

# Angriff: alte Verbindungsvariablen (FIBU_COMPOSE_DB_*_URL) oder ein
# Wert in der .env sollen fibu auf einen fremden Host lenken; ein liegen
# gebliebenes Zwischenverzeichnis oder Fremdeintraege im Laufzeitverzeichnis
# sollen in die Container gelangen.
test_rt_env_and_leftovers_cannot_redirect_the_services() {
  local env_file="$TMP_DIR/rt-dburl.env" calls="$TMP_DIR/rt-dburl.calls" out="$TMP_DIR/rt-dburl.out" lz
  export SECRETS_DIR="$TMP_DIR/rt-dburl.geheim"
  lz="$SECRETS_DIR.betrieb/fibu-laufzeit"
  managed_env "$env_file"
  printf 'FIBU_COMPOSE_DB_APP_URL=postgresql://fibu_app:x@boese.example:5432/fibu\nFIBU_COMPOSE_DB_SUPERUSER_URL=postgresql://fibu:x@boese.example:5432/fibu\n' >>"$env_file"
  mkdir -p "${lz%/*}/.fibu-laufzeit.bereit.alt1"; printf 'alt' >"${lz%/*}/.fibu-laufzeit.bereit.alt1/x"
  : >"$lz/fremd" 2>/dev/null || true
  rm -f "${lz%/*}.stand"
  : >"$calls"
  fibu_isolated "$env_file" eval '
    load_env; S3_GENERATED="$TMP_DIR/rt-dburl.s3"
    docker() { printf "UMGEBUNG %s\n" "$(compgen -e | grep -c "^FIBU_COMPOSE_" || true)" >>"'"$calls"'"; }
    compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed"; }
  assert_contains "$calls" "UMGEBUNG 0"
  cmp -s "$lz/fibu-api.db-url" <(printf 'postgresql://fibu_app:%s@fibu-db:5432/fibu' "$(geheim_value FIBU_DB_APP_PASSWORD)") || \
    test_fail "the api connection does not come from the store"
  if grep -rqF -- 'boese.example' "$lz"; then test_fail "a foreign host reached a runtime file"; fi
  [[ ! -e "$lz/fremd" ]] || test_fail "a foreign entry survived the provisioning"
  [[ ! -e "${lz%/*}/.fibu-laufzeit.bereit.alt1" ]] || test_fail "a stale staging dir survived"
  pass "obsolete connection variables, foreign entries and stale staging dirs never reach the containers"
}

run_test test_rt_env_material_cannot_replace_the_files
run_test test_rt_symlinks_and_foreign_entries_are_never_followed
run_test test_rt_crafted_seal_rings_are_rejected
run_test test_rt_cron_line_and_rotation_cannot_be_abused
run_test test_rt_tampered_rotation_state_is_refused
run_test test_rt_urls_with_credentials_query_or_control_chars_are_rejected
run_test test_rt_malformed_db_passwords_never_reach_a_url
run_test test_rt_env_and_leftovers_cannot_redirect_the_services

if (( TESTS_FAILED > 0 )); then
  printf '\n%s red-team ops-fibu tests failed, %s passed:\n' "$TESTS_FAILED" "$TESTS_RUN" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
printf '\n%s red-team ops-fibu tests passed.\n' "$TESTS_RUN"
