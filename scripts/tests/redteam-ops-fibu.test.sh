#!/usr/bin/env bash
# =============================================================================
# Angriffsdurchlauf fibu-Betrieb (ADR 0016, F5): scripts/ops/fibu.sh.
# Ausgefuehrte Angriffe, erwartetes Verhalten:
#   - FIBU_MATERIAL_* in der .env (untergeschobenes Material) erreicht Compose
#     nicht; massgeblich sind nur die Dateien unter .taxtronik/fibu-geheim/,
#     doctor meldet die Werte als WARN.
#   - Symlinks (Verzeichnis, Materialdatei) und Fremdeintraege im
#     Geheimnisverzeichnis werden nie gelesen oder gefolgt.
#   - Manipulierte Siegel-Ringe (Zusatzfelder, aktiver Schluessel fehlt, kurze
#     oder nicht-Base64-Schluessel, IDs mit Pfadzeichen) weist der Validator ab.
#   - Cron-Zeile und lokale Rotation der Sicherungen lassen sich nicht zu
#     Injektion oder Loeschen fremder Dateien nutzen.
#   - Ein manipulierter Rotationszustand (Rechte, Phase, Kennungen) wird nicht
#     geraten, sondern abgewiesen.
#   - URLs mit Zugangsdaten, Query, Pfad (Konsole) oder Steuerzeichen werden
#     abgewiesen.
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
  local env_file="$TMP_DIR/rt-env.env" calls="$TMP_DIR/rt-env.calls" out="$TMP_DIR/rt-env.out" erwartet
  export SECRETS_DIR="$TMP_DIR/rt-env.geheim"
  managed_env "$env_file"
  printf 'FIBU_MATERIAL_TSA_CA=untergeschoben\nFIBU_MATERIAL_SIEGEL_SCHLUESSELRING=untergeschoben\n' >>"$env_file"
  erwartet="$(printf '%s' "$(<"$SECRETS_DIR/tsa-ca.pem")" | sha256sum | cut -c1-16)"
  : >"$calls"
  fibu_isolated "$env_file" eval '
    load_env; S3_GENERATED="$TMP_DIR/rt-env.s3"
    docker() { printf "CA %s\n" "$(printf "%s" "$FIBU_MATERIAL_TSA_CA" | sha256sum | cut -c1-16)" >>"'"$calls"'"; }
    compose ps' >"$out" 2>&1 || { cat "$out" >&2; test_fail "compose failed"; }
  assert_contains "$calls" "CA $erwartet"
  doctor_rows "$env_file" "$out" '_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1'
  assert_contains "$out" "FIBU_MATERIAL_TSA_CA"
  assert_contains "$out" "der Wert wird ignoriert"
  pass "material smuggled into .env never reaches compose; doctor flags it"
}

test_rt_symlinks_and_foreign_entries_are_never_followed() {
  local env_file="$TMP_DIR/rt-link.env" out="$TMP_DIR/rt-link.out" aussen="$TMP_DIR/rt-link-aussen"
  export SECRETS_DIR="$TMP_DIR/rt-link.geheim"
  managed_env "$env_file"
  mkdir -p "$aussen"
  # 1) Materialdatei als Symlink auf eine fremde Datei: gilt als fehlend.
  printf 'fremd\n' >"$aussen/fremd.pem"
  chmod 0644 "$aussen/fremd.pem"
  rm -f "$SECRETS_DIR/tsa-ca.pem"
  ln -s "$aussen/fremd.pem" "$SECRETS_DIR/tsa-ca.pem"
  if fibu_isolated "$env_file" fibu_export_compose_material >"$out" 2>&1; then
    test_fail "symlinked material was used"
  fi
  rm -f "$SECRETS_DIR/tsa-ca.pem"; cp "$TSA_CA_PEM" "$SECRETS_DIR/tsa-ca.pem"
  # 2) Unterverzeichnis im Geheimnisverzeichnis.
  mkdir "$SECRETS_DIR/unter"
  if fibu_isolated "$env_file" fibu_export_compose_material >"$out" 2>&1; then
    test_fail "directory inside the secrets dir accepted"
  fi
  rmdir "$SECRETS_DIR/unter"
  # 3) Das Geheimnisverzeichnis selbst als Symlink.
  mv "$SECRETS_DIR" "$aussen/echt"
  ln -s "$aussen/echt" "$SECRETS_DIR"
  if fibu_isolated "$env_file" fibu_export_compose_material >"$out" 2>&1; then
    test_fail "symlinked secrets dir accepted"
  fi
  assert_contains "$out" "darf kein Symlink sein"
  [[ "$(file_mode "$aussen/fremd.pem")" == "644" ]] || test_fail "a file outside the secrets dir was touched"
  pass "symlinks and foreign entries in the secrets dir are refused, never followed"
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
    : >"$dir/$name"; : >"$dir/$name.sha256"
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
  for variante in rechte phase kennung doppelt; do
    {
      printf 'format=1\nkind=token\nphase=%s\n' "$([[ "$variante" == phase ]] && printf 'fertig' || printf 'published')"
      printf 'old_id=%s\n' "$([[ "$variante" == kennung ]] && printf 'tok:$(id)' || printf 'tok:%s' "$(printf '1%.0s' {1..16})")"
      printf 'new_id=tok:%s\ncreated_at_epoch=1700000000\nswitched_at_epoch=\n' "$(printf '2%.0s' {1..16})"
      [[ "$variante" != doppelt ]] || printf 'phase=switched\n'
    } >"$state"
    if [[ "$variante" == rechte ]]; then chmod 0644 "$state"; else chmod 0600 "$state"; fi
    if ( FIBU_ROTATION_STATE="$state"; fibu_read_rotation_state ) >"$out" 2>&1; then
      test_fail "tampered rotation state accepted: $variante"
    fi
  done
  pass "a tampered rotation state (mode, phase, ids, duplicates) is refused instead of guessed"
}

test_rt_urls_with_credentials_query_or_control_chars_are_rejected() {
  local url
  for url in 'https://user:pw@tsa.example.test' 'https://tsa.example.test/?q=1' $'https://tsa.example.test\n' \
    'https://tsa.example.test/a b' 'http://tsa.example.test' 'https://tsa.example.test#x' 'ftp://tsa.example.test'; do
    if fibu_valid_tsa_url "$url"; then test_fail "TSA URL accepted: $(printf %q "$url")"; fi
  done
  fibu_valid_tsa_url 'https://tsa.example.test:8443/tsr' || test_fail "valid TSA URL rejected"
  for url in 'https://fibu.example.test/pfad' 'https://fibu.example.test?x' 'https://a@fibu.example.test' \
    'http://fibu.example.test' 'https://fibu-api:3300/../' $'https://fibu.example.test\r'; do
    if fibu_valid_external_url "$url"; then test_fail "external URL accepted: $(printf %q "$url")"; fi
  done
  fibu_valid_external_url 'https://fibu.example.test:8443' || test_fail "valid external URL rejected"
  pass "TSA and external URLs with credentials, queries, paths or control characters are rejected"
}

run_test test_rt_env_material_cannot_replace_the_files
run_test test_rt_symlinks_and_foreign_entries_are_never_followed
run_test test_rt_crafted_seal_rings_are_rejected
run_test test_rt_cron_line_and_rotation_cannot_be_abused
run_test test_rt_tampered_rotation_state_is_refused
run_test test_rt_urls_with_credentials_query_or_control_chars_are_rejected

if (( TESTS_FAILED > 0 )); then
  printf '\n%s red-team ops-fibu tests failed, %s passed:\n' "$TESTS_FAILED" "$TESTS_RUN" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
printf '\n%s red-team ops-fibu tests passed.\n' "$TESTS_RUN"
