#!/usr/bin/env bash
# =============================================================================
# Zugaenge je Aufrufer (kanzlei, portal) und die Listen der API: dieselben Tests
# fuer Tax-CMS und fibu. ops-tcms.test.sh und ops-fibu.test.sh laden diese Datei
# mit `source`, setzen LISTEN_DIENST und stellen managed_env, env_value,
# run_rotation und <dienst>_isolated bereit.
#
# Ob eine Liste gilt, entscheiden die Funktionen des vendorten Vertrags
# (dienst-vertrag.mjs), nicht diese Datei. "Alt" sind Listen ohne Aufrufer, wie
# sie die Images vor FIBU-DIENST-001/TCMS-DIENST-001 mit Aufrufern lesen.
# =============================================================================

LISTEN_COMPOSE_MIT_PORTAL="$TMP_DIR/app-mit-portal.yml"
printf 'services:\n  app:\n  worker:\n  portal:\n' >"$LISTEN_COMPOSE_MIT_PORTAL"

# vertrag <env-datei> <liste|zugang> [aufrufer...]: Werte nur ueber die Umgebung.
vertrag() {
  local env_file="$1" p="${LISTEN_DIENST^^}"
  shift
  DV_TOKENS="$(env_value "$env_file" "${p}_SERVICE_TOKENS")" \
  DV_SCHLUESSEL="$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")" \
  DV_KANZLEI_TOKEN="$(env_value "$env_file" "${p}_SERVICE_TOKEN")" \
  DV_KANZLEI_KID="$(env_value "$env_file" "${p}_ACTOR_KEY_ID")" \
  DV_KANZLEI_PRIVAT="$(env_value "$env_file" "${p}_ACTOR_PRIVATE_KEY")" \
  DV_PORTAL_TOKEN="$(env_value "$env_file" "${p}_PORTAL_SERVICE_TOKEN")" \
  DV_PORTAL_KID="$(env_value "$env_file" "${p}_PORTAL_ACTOR_KEY_ID")" \
  DV_PORTAL_PRIVAT="$(env_value "$env_file" "${p}_PORTAL_ACTOR_PRIVATE_KEY")" \
  "$NODE_BIN" "$REPO_ROOT/scripts/tests/dienst-vertrag.mjs" "$LISTEN_DIENST" "$@"
}

# Beide Zugaenge gelten nach dem Vertrag, jeder nur fuer seine Arten.
assert_vertrag() {
  vertrag "$1" zugang kanzlei portal >/dev/null || test_fail "lists or credentials do not match the vendored contract"
}

# Erwartete Eintraege aus den Einzelwerten: fuer die Reihenfolge und dafuer, dass
# sonst nichts gelistet ist.
liste_neu() {
  local env_file="$1" art="$2" d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" aufrufer eigen out=""
  for aufrufer in kanzlei portal; do
    eigen="$p"; [[ "$aufrufer" == "kanzlei" ]] || eigen="${p}_PORTAL"
    if [[ "$art" == "token" ]]; then
      out+=",$aufrufer:$(env_value "$env_file" "${eigen}_SERVICE_TOKEN")"
    else
      out+=",$aufrufer:$(env_value "$env_file" "${eigen}_ACTOR_KEY_ID"):${DIENST[$d.arten_$aufrufer]}"
      out+="=$(tcms_public_key_for_private "$(env_value "$env_file" "${eigen}_ACTOR_PRIVATE_KEY")")"
    fi
  done
  printf '%s' "${out#,}"
}

liste_alt() {
  local env_file="$1" p="${LISTEN_DIENST^^}"
  if [[ "$2" == "token" ]]; then
    env_value "$env_file" "${p}_SERVICE_TOKEN"
  else
    printf '%s=%s' "$(env_value "$env_file" "${p}_ACTOR_KEY_ID")" \
      "$(tcms_public_key_for_private "$(env_value "$env_file" "${p}_ACTOR_PRIVATE_KEY")")"
  fi
}

# Beide Listen haben genau die Form neu oder alt.
assert_listen() {
  local env_file="$1" form="$2" p="${LISTEN_DIENST^^}"
  [[ "$(env_value "$env_file" "${p}_SERVICE_TOKENS")" == "$("liste_$form" "$env_file" token)" ]] || \
    test_fail "${p}_SERVICE_TOKENS does not have the expected entries ($form, line ${BASH_LINENO[0]})"
  [[ "$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")" == "$("liste_$form" "$env_file" key)" ]] || \
    test_fail "${p}_ACTOR_PUBLIC_KEYS does not have the expected entries ($form, line ${BASH_LINENO[0]})"
}

# Gelistete Schluessel der Kanzlei, kommagetrennt (waehrend einer Rotation zwei).
kanzlei_schluessel() {
  tr ',' '\n' <<<"$(env_value "$1" "${LISTEN_DIENST^^}_ACTOR_PUBLIC_KEYS")" | grep '^kanzlei:' | paste -sd, -
}

# Zugangswerte eines Aufrufers als Fingerabdruck.
zugang_id() {
  local env_file="$1" p="${LISTEN_DIENST^^}" key
  [[ "$2" == "kanzlei" ]] || p+="_PORTAL"
  for key in SERVICE_TOKEN ACTOR_PRIVATE_KEY ACTOR_KEY_ID; do env_value "$env_file" "${p}_$key"; done | sha256sum
}

# Anlage aus der Zeit vor den Aufrufern: beide Listen "alt", kein Zugang des Portals.
alte_anlage() {
  local env_file="$1" d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}"
  managed_env "$env_file"
  TOKENS_ALT="$(liste_alt "$env_file" token)" KEYS_ALT="$(liste_alt "$env_file" key)" "${d}_isolated" "$env_file" eval '
    load_env
    '"$d"'_zugang_laden
    for key in '"$p"'_PORTAL_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}; do '"$d"'_leeren "$key"; done
    '"$d"'_set '"$p"'_SERVICE_TOKENS "$TOKENS_ALT" '"$p"'_ACTOR_PUBLIC_KEYS "$KEYS_ALT"' >/dev/null
  sed -i "/^${p}_PORTAL_/d" "$env_file"
  assert_listen "$env_file" alt
}

# Wegwerf-Repository mit je einem Stand je Form; setzt STAND_ROOT und STAND_*.
stand_repo() {
  local d="$LISTEN_DIENST" paket
  STAND_ROOT="$(mktemp -d "$TMP_DIR/stand.XXXXXX")"
  paket="$STAND_ROOT/packages/$d-contract"
  mkdir -p "$paket" "$STAND_ROOT/infra/compose"
  # Jeder dieser Staende kennt den verwalteten Dienst (dienst_prepare_rollback).
  printf 'services: {}\n' >"$STAND_ROOT/infra/compose/docker-compose.$d.yml"
  git -C "$STAND_ROOT" init -q
  _stand_commit() {
    git -C "$STAND_ROOT" add -A
    git -C "$STAND_ROOT" -c user.name=test -c user.email=test@example.test commit -q --allow-empty -m "$1"
    git -C "$STAND_ROOT" rev-parse HEAD
  }
  STAND_UNBEKANNT="$(_stand_commit ohne-vertrag)"
  printf '{}\n' >"$paket/VENDOR.json"
  STAND_FRUEH="$(_stand_commit vor-vertragsstand)"
  printf '{\n  "stand": "%s"\n}\n' "${DIENST[$d.staende_ohne_aufrufer]%% *}" >"$paket/vertragsstand.json"
  STAND_ALT="$(_stand_commit ohne-aufrufer)"
  cp "$REPO_ROOT/packages/$d-contract/vertragsstand.json" "$paket/vertragsstand.json"
  STAND_NEU="$(_stand_commit mit-aufrufern)"
  export STAND_ROOT STAND_UNBEKANNT STAND_FRUEH STAND_ALT STAND_NEU
}

# Vorspann fuer die isolierte Umgebung: Staende aus dem Wegwerf-Repository, docker
# haelt fest, welche Listen die API beim Start bekommt (EMPFANGEN).
stand_stubs() {
  cat <<'STUBS'
S3_GENERATED="$TMP_DIR/listen.s3"
git() {
  if [[ "$1" == "-C" && "$2" == "$ROOT" ]]; then shift 2; command git -C "$STAND_ROOT" "$@"; else command git "$@"; fi
}
docker() {
  local laufzeit="${FIBU_LAUFZEIT_DIR:-}"
  [[ "$*" == *" up "*"$LISTEN_DIENST-api"* ]] || return 0
  if [[ "$LISTEN_DIENST" == "tcms" ]]; then
    "$NODE_BIN" -p 'process.env.TCMS_SERVICE_TOKENS + "\n" + process.env.TCMS_ACTOR_PUBLIC_KEYS' >"$EMPFANGEN"
  else
    { cat "$laufzeit/fibu-api.dienst-tokens"; printf '\n'; cat "$laufzeit/fibu-api.akteur-schluessel"; printf '\n'; } >"$EMPFANGEN"
  fi
}
smoke_app() { :; }
smoke_portal() { :; }
load_env
"${LISTEN_DIENST}_zugang_laden"
STUBS
}

# api_start <env-datei> <last-good> [ziel] [zusatz]: Neustart der API, mit $3 als
# Aktivierung dieses Commits.
api_start() {
  local env_file="$1" gut="$2" ziel="${3:-}" zusatz="${4:-}" vorspann=""
  export EMPFANGEN="$env_file.empfangen"
  rm -f "$EMPFANGEN"
  printf 'current=1.0.0\ncurrent_commit=%s\n' "$gut" >"$env_file.state"
  [[ -z "$ziel" ]] || vorspann="_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED=1; TAXTRONIK_RELEASE_COMMIT=$ziel"
  INSTALL_STATE="$env_file.state" "${LISTEN_DIENST}_isolated" "$env_file" eval \
    "$(stand_stubs)"$'\n'"$vorspann"$'\n'"$zusatz"$'\n'"${LISTEN_DIENST}_restart_api"
}

# Der Container bekam genau die gespeicherten Listen.
assert_empfangen() {
  local env_file="$1" p="${LISTEN_DIENST^^}"
  [[ -s "$env_file.empfangen" ]] || test_fail "the API was not started"
  cmp -s "$env_file.empfangen" <(printf '%s\n%s\n' "$(env_value "$env_file" "${p}_SERVICE_TOKENS")" "$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")") || \
    test_fail "the API received other lists than the stored ones"
}

# Eigene Anlage je Name: fibu haelt seine Geheimnisse neben der .env.
listen_env() {
  local d="$LISTEN_DIENST"
  LISTEN_ENV="$TMP_DIR/listen-$d-$1.env"
  export SECRETS_DIR="$TMP_DIR/listen-$d-$1.geheim"
  export ROTATION_STATE="$TMP_DIR/listen-$d-$1.rotation"
}

# FIBU-DIENST-001, TCMS-DIENST-001: Was die CLI schreibt, liest der Vertrag; was er
# abweist, weist auch die CLI ab, bevor eine API damit startet.
test_lists_satisfy_the_vendored_contract() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" fall liste art env_file tokens keys spki ausgabe form
  listen_env vertrag; env_file="$LISTEN_ENV"
  managed_env "$env_file"
  assert_listen "$env_file" neu
  assert_vertrag "$env_file"
  ausgabe="$(vertrag "$env_file" liste)" || test_fail "the contract rejects the generated lists"
  [[ "$(cut -d' ' -f1,3 <<<"$ausgabe")" == "kanzlei ${DIENST[$d.arten_kanzlei]}"$'\n'"portal MANDANT" ]] || \
    test_fail "unexpected callers or kinds: $ausgabe"
  tokens="$(env_value "$env_file" "${p}_SERVICE_TOKENS")"; keys="$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")"
  spki="${keys##*=M}"; spki="M$spki"
  # Gegenproben: <fall>|<token oder key>|<liste>
  while IFS='|' read -r fall art liste; do
    if [[ "$art" == "token" ]]; then
      ! DV_TOKENS="$liste" DV_SCHLUESSEL="$keys" "$NODE_BIN" "$REPO_ROOT/scripts/tests/dienst-vertrag.mjs" "$d" liste >/dev/null 2>&1 || \
        test_fail "$fall: the contract accepts this list"
    else
      ! DV_TOKENS="$tokens" DV_SCHLUESSEL="$liste" "$NODE_BIN" "$REPO_ROOT/scripts/tests/dienst-vertrag.mjs" "$d" liste >/dev/null 2>&1 || \
        test_fail "$fall: the contract accepts this list"
    fi
    form="$(dienst_liste_form "$d" "$art" "$liste")" || form=ungueltig
    [[ "$form" == "ungueltig" || "$fall $form" == "altes-format alt" ]] || test_fail "$fall: the CLI takes it for '$form'"
  done <<FAELLE
altes-format|token|$(liste_alt "$env_file" token)
altes-format|key|$(liste_alt "$env_file" key)
gemischt|token|$(liste_alt "$env_file" token),portal:$(env_value "$env_file" "${p}_PORTAL_SERVICE_TOKEN")
gemischt|key|$(liste_alt "$env_file" key),${keys#*,}
mandant-neben-kanzlei|key|${keys/:MANDANT=/:KANZLEI+MANDANT=}
mandant-in-der-kanzlei|key|${keys/KANZLEI+/KANZLEI+MANDANT+}
eine-seite-vertauscht|key|${keys/portal:/kanzlei:}
unbekannte-art|key|${keys/:MANDANT=/:MANDANTEN=}
kid-doppelt|key|$keys,${keys##*,}
schluessel-doppelt|key|$keys,portal:kk-2026-01-01-zweitens:MANDANT=$spki
ohne-kid|key|${keys/:MANDANT=/=}
grosser-name|token|${tokens/portal:/Portal:}
FAELLE
  # Vollstaendig vertauscht ist jede Liste fuer sich gueltig; erst der Zugang faellt auf.
  "${d}_isolated" "$env_file" eval '
    load_env; '"$d"'_zugang_laden
    '"$d"'_set '"$p"'_ACTOR_PUBLIC_KEYS "$(sed -E "s/kanzlei:/X:/; s/portal:/kanzlei:/; s/X:/portal:/" <<<"$'"$p"'_ACTOR_PUBLIC_KEYS")"' >/dev/null
  vertrag "$env_file" liste >/dev/null || test_fail "swapped callers: the counter-proof lost its meaning"
  ! vertrag "$env_file" zugang kanzlei >/dev/null 2>&1 || test_fail "swapped callers accepted for the office"
  ! vertrag "$env_file" zugang portal >/dev/null 2>&1 || test_fail "swapped callers accepted for the portal"
  ! dienst_liste_form "$d" key "$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")" >/dev/null || test_fail "the CLI accepts swapped callers"
  pass "$d: lists follow the vendored contract; old form, swapped callers and MANDANT beside other kinds are refused"
}

# Welche Form ein Image liest, sagt der Vertrag seines Commits.
test_list_form_follows_the_contract_of_the_commit() {
  local d="$LISTEN_DIENST" fall erwartet commit echt="$REPO_ROOT/packages/$LISTEN_DIENST-contract/vertragsstand.json" stand
  stand_repo
  for fall in UNBEKANNT:unbekannt FRUEH:alt ALT:alt NEU:neu; do
    commit="STAND_${fall%%:*}" erwartet="${fall#*:}"
    [[ "$(ROOT="$STAND_ROOT" dienst_form_des_commits "$d" "${!commit}")" == "$erwartet" ]] || test_fail "$fall not recognised"
  done
  [[ "$(ROOT="$STAND_ROOT" dienst_form_des_commits "$d" "")" == "unbekannt" ]] || test_fail "a missing commit was guessed"
  # Die Staende ohne Aufrufer sind fruehere Staende des vendorten Vertrags, nie der heutige.
  for stand in ${DIENST[$d.staende_ohne_aufrufer]}; do
    grep -Fq "\"$stand\"" <(sed -n '/"fruehere"/,$p' "$echt") || test_fail "$stand is not a former contract state"
    ! grep -Fq "\"stand\": \"$stand\"" "$echt" || test_fail "the current contract counts as one without callers"
  done
  pass "$d: the contract of the commit decides which list form its image reads"
}

# Bestand: Umgestellt wird erst, wenn die neuen Images starten, ohne Verlust und
# ohne neue Werte beim zweiten Mal; ein Rueckweg legt die alten Listen zurueck.
test_existing_lists_are_converted_with_the_images() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file kanzlei portal vorher
  listen_env umstellung; env_file="$LISTEN_ENV"
  stand_repo
  alte_anlage "$env_file"
  kanzlei="$(zugang_id "$env_file" kanzlei)"
  # Neue CLI vor alten Images: Einrichten legt den Zugang des Portals an, die Listen bleiben.
  "${d}_isolated" "$env_file" eval "load_env; configure_${d}_for_env" >/dev/null 2>&1 || test_fail "deploy/update rejected an old installation"
  assert_listen "$env_file" alt
  portal="$(zugang_id "$env_file" portal)"
  [[ -n "$(env_value "$env_file" "${p}_PORTAL_SERVICE_TOKEN")" ]] || test_fail "no portal credentials created"
  api_start "$env_file" "$STAND_ALT" >/dev/null 2>&1 || test_fail "restart with the old images failed"
  assert_listen "$env_file" alt; assert_empfangen "$env_file"
  # Aktivierung der neuen Images.
  api_start "$env_file" "$STAND_ALT" "$STAND_NEU" >"$env_file.out" 2>&1 || { cat "$env_file.out" >&2; test_fail "activation failed"; }
  assert_listen "$env_file" neu; assert_empfangen "$env_file"; assert_vertrag "$env_file"
  [[ "$(zugang_id "$env_file" kanzlei) $(zugang_id "$env_file" portal)" == "$kanzlei $portal" ]] || test_fail "the conversion changed credentials"
  vorher="$(cat "$env_file.empfangen")"
  api_start "$env_file" "$STAND_NEU" "$STAND_NEU" >"$env_file.out" 2>&1 || test_fail "second activation failed"
  [[ "$(cat "$env_file.empfangen")" == "$vorher" ]] || test_fail "a second run changed the lists"
  assert_not_contains "$env_file.out" "Listen"
  # Rollback: genau die alten Listen, der Zugang des Portals bleibt gespeichert.
  api_start "$env_file" "$STAND_NEU" "$STAND_FRUEH" >/dev/null 2>&1 || test_fail "rollback failed"
  assert_listen "$env_file" alt; assert_empfangen "$env_file"
  [[ "$(zugang_id "$env_file" kanzlei) $(zugang_id "$env_file" portal)" == "$kanzlei $portal" ]] || test_fail "the rollback changed credentials"
  # Wieder vorwaerts: derselbe Zugang des Portals.
  api_start "$env_file" "$STAND_FRUEH" "$STAND_NEU" >/dev/null 2>&1 || test_fail "second conversion failed"
  assert_listen "$env_file" neu
  [[ "$(zugang_id "$env_file" portal)" == "$portal" ]] || test_fail "the portal got new credentials"
  # Unlesbarer Stand: Die Form wird nicht geraten.
  api_start "$env_file" "$STAND_UNBEKANNT" >/dev/null 2>&1 || test_fail "restart with an unknown contract failed"
  assert_listen "$env_file" neu
  # Ungueltige Liste: kein Start, nichts geaendert.
  "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_set ${p}_SERVICE_TOKENS \"\$${p}_SERVICE_TOKENS,fremd:\$${p}_SERVICE_TOKEN\"" >/dev/null
  vorher="$(env_value "$env_file" "${p}_SERVICE_TOKENS" | sha256sum)"
  if api_start "$env_file" "$STAND_NEU" "$STAND_NEU" >"$env_file.out" 2>&1; then test_fail "the API started with an invalid list"; fi
  [[ ! -e "$env_file.empfangen" && "$(env_value "$env_file" "${p}_SERVICE_TOKENS" | sha256sum)" == "$vorher" ]] || test_fail "an invalid list was changed or used"
  assert_contains "$env_file.out" "${p}_SERVICE_TOKENS ist ungueltig"
  assert_no_secret "$env_file.out" "$(env_value "$env_file" "${p}_SERVICE_TOKEN")" "${p}_SERVICE_TOKEN"
  pass "$d: old lists are converted right before the new images start, once and without loss, and return with a rollback"
}

# Jeder Aufruf, der den Container der API erzeugt, stellt um, auch ein von Hand
# getippter (`./taxtronik compose`, wie ihn restore und backup-full nennen): Nach
# einem gescheiterten Update stehen die neuen Listen in der Ablage, .env und
# Last-Good-Stand nennen noch die alten Images.
test_manual_compose_start_converts_the_lists() {
  local d="$LISTEN_DIENST" env_file fall commit aufruf
  listen_env compose; env_file="$LISTEN_ENV"
  stand_repo; managed_env "$env_file"
  export EMPFANGEN="$env_file.empfangen"
  von_hand() {
    printf 'current=1.0.0\ncurrent_commit=%s\n' "$1" >"$env_file.state"
    rm -f "$EMPFANGEN"
    # Wie compose_passthrough: nur load_env, die Ablage von fibu liest compose selbst.
    INSTALL_STATE="$env_file.state" "${LISTEN_DIENST}_isolated" "$env_file" eval \
      "$(stand_stubs | sed '/_zugang_laden/d')"$'\n'"compose $2" >"$env_file.out" 2>&1 || { cat "$env_file.out" >&2; test_fail "compose $2 failed"; }
  }
  for fall in ALT:alt NEU:neu; do
    commit="STAND_${fall%%:*}"
    von_hand "${!commit}" "--profile $d up -d --no-deps $d-api"
    assert_listen "$env_file" "${fall#*:}"; assert_empfangen "$env_file"
  done
  von_hand "$STAND_ALT" "--profile $d up -d"
  assert_listen "$env_file" alt
  # Wer den Container nicht neu erzeugt, laesst die Listen stehen.
  for aufruf in "--profile $d restart $d-api" "--profile $d start $d-api" "--profile $d up -d $d-db" "up -d app worker" "ps" "--profile $d stop $d-api"; do
    von_hand "$STAND_NEU" "$aufruf"
    assert_listen "$env_file" alt
  done
  pass "$d: a manual compose start of the API writes the list form its image reads; other calls leave the lists alone"
}

# Scheitert etwas nach der Umstellung, kommen mit den bisherigen Images auch die
# bisherigen Listen zurueck: bei deploy/update vorwaerts, bei rollback rueckwaerts.
# Gefahren werden die Ablaeufe selbst; fibu haben sie dabei nicht vorab geladen.
test_failed_activation_returns_to_the_previous_lists() {
  local d="$LISTEN_DIENST" env_file out rc fall portal folge
  listen_env aktivierung; env_file="$LISTEN_ENV"; out="$env_file.out"
  stand_repo; alte_anlage "$env_file"
  "${d}_isolated" "$env_file" eval "load_env; configure_${d}_for_env" >/dev/null 2>&1
  portal="$(zugang_id "$env_file" portal)"
  export EMPFANGEN="$env_file.empfangen" FEHLER_EINMAL="$env_file.fehler" INSTALL_STATE="$env_file.state"
  # Formen der Listen je Start der API; der Start in SCHEITERT misslingt einmal.
  # shellcheck disable=SC2016 # wertet die isolierte Umgebung aus
  local ablauf="$(stand_stubs | sed '/_zugang_laden/d')"'
    einmal() { [[ "${SCHEITERT:-}" == "$1" && ! -e "$FEHLER_EINMAL" ]] || return 1; : >"$FEHLER_EINMAL"; }
    eval "stand_$(declare -f docker)"
    docker() {
      [[ "$1" != wait ]] || { printf "0\n"; return; }
      stand_docker "$@"
      [[ "$*" == *" up "*"$LISTEN_DIENST-api"* ]] || return 0
      if head -n1 "$EMPFANGEN" | grep -q :; then printf "neu " >>"$EMPFANGEN.folge"; else printf "alt " >>"$EMPFANGEN.folge"; fi
      ! einmal api
    }'
  : >"$EMPFANGEN.folge"; rm -f "$FEHLER_EINMAL"
  printf 'current=1.0.0\ncurrent_commit=%s\n' "$STAND_ALT" >"$INSTALL_STATE"
  rc=0
  SCHEITERT=api "${d}_isolated" "$env_file" eval "$ablauf
    ${d}_migrieren() { :; }
    _TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED=1; TAXTRONIK_RELEASE_COMMIT=$STAND_NEU
    start_${d}_for_deploy" >"$out" 2>&1 || rc=$?
  (( rc != 0 )) || test_fail "an unhealthy API did not stop the activation"
  [[ "$(cat "$EMPFANGEN.folge")" == "neu alt " ]] || { cat "$out" >&2; test_fail "activation: unexpected starts: $(cat "$EMPFANGEN.folge")"; }
  assert_listen "$env_file" alt; assert_empfangen "$env_file"
  api_start "$env_file" "$STAND_ALT" "$STAND_NEU" >/dev/null 2>&1 || test_fail "the repeated activation failed"
  assert_listen "$env_file" neu
  [[ "$(zugang_id "$env_file" portal)" == "$portal" ]] || test_fail "the failed activation changed the portal credentials"

  for fall in app:"alt neu ":neu :"alt ":alt; do
    folge="${fall#*:}"
    git -C "$STAND_ROOT" checkout -q --detach "$STAND_NEU"
    : >"$EMPFANGEN.folge"; rm -f "$FEHLER_EINMAL"
    printf '%s\n' current=2.0.0 "current_commit=$STAND_NEU" current_rollback_requires_db_restore=false \
      previous=1.0.0 "previous_commit=$STAND_ALT" >"$INSTALL_STATE"
    sed -i '/^TAXTRONIK_VERSION=/d' "$env_file"; printf 'TAXTRONIK_VERSION=2.0.0\n' >>"$env_file"
    set +e
    ( set -e; SCHEITERT="${fall%%:*}" "${d}_isolated" "$env_file" eval "ROOT=$STAND_ROOT; $ablauf"'
      MIGRATION_PENDING="$ROOT.pending"; DB_RESTORE_AUTHORIZATION="$ROOT.restored"; INSTALL_PENDING="$ROOT.install"
      require_cmd() { :; }; preflight_common() { :; }; assert_production_env() { :; }
      start_apps() { ! einmal app; }
      smoke_health() { :; }; smoke_public_frontend() { :; }; deploy_readiness() { :; }
      start_infra() { :; }; wait_postgres_healthy() { :; }
      cmd_rollback 1.0.0' ) >"$out" 2>&1
    rc=$?
    set -e
    [[ "$(cat "$EMPFANGEN.folge")" == "${folge%:*}" ]] || { cat "$out" >&2; test_fail "rollback (${fall%%:*}): unexpected starts: $(cat "$EMPFANGEN.folge")"; }
    if [[ "${fall%%:*}" == app ]]; then (( rc != 0 )) || test_fail "a failed rollback reported success"
    else (( rc == 0 )) || { cat "$out" >&2; test_fail "rollback failed"; }; fi
    assert_listen "$env_file" "${folge#*:}"; assert_empfangen "$env_file"
  done
  [[ "$(zugang_id "$env_file" portal)" == "$portal" ]] || test_fail "the rollback changed the portal credentials"
  unset INSTALL_STATE
  pass "$d: a failed deploy or rollback starts the previous images with the previous lists; a completed rollback keeps the old form"
}

# Abbruch nach jedem einzelnen Schreibvorgang: Der naechste Lauf beendet die
# Umstellung mit demselben Zugang der Kanzlei.
test_interrupted_conversion_is_completed_by_the_next_run() {
  local d="$LISTEN_DIENST" env_file kanzlei nach abgebrochen=0
  stand_repo
  for nach in 1 2 3 4 5; do
    listen_env "abbruch-$nach"; env_file="$LISTEN_ENV"
    alte_anlage "$env_file"
    kanzlei="$(zugang_id "$env_file" kanzlei)"
    export ZAEHLER="$env_file.zaehler" ABBRUCH_NACH="$nach"; printf '0' >"$ZAEHLER"
    if ! api_start "$env_file" "$STAND_ALT" "$STAND_NEU" '
      for schreiber in set_env fibu_geheimnis_schreiben; do eval "original_$(declare -f "$schreiber")"; done
      zaehlen() {
        printf "%s" "$(( $(cat "$ZAEHLER") + 1 ))" >"$ZAEHLER"
        (( $(cat "$ZAEHLER") < ABBRUCH_NACH )) || exit 130
      }
      set_env() { original_set_env "$@"; zaehlen; }
      fibu_geheimnis_schreiben() { original_fibu_geheimnis_schreiben "$@"; zaehlen; }' >/dev/null 2>&1; then abgebrochen=$(( abgebrochen + 1 )); fi
    api_start "$env_file" "$STAND_ALT" "$STAND_NEU" >"$env_file.out" 2>&1 || { cat "$env_file.out" >&2; test_fail "abort after write $nach: the next run failed"; }
    assert_listen "$env_file" neu; assert_empfangen "$env_file"; assert_vertrag "$env_file"
    [[ "$(zugang_id "$env_file" kanzlei)" == "$kanzlei" ]] || test_fail "abort after write $nach: office credentials changed"
  done
  (( abgebrochen >= 3 )) || test_fail "only $abgebrochen of the aborts took effect"
  pass "$d: a conversion interrupted after any write is completed by the next run"
}

# Eine offene Rotation der Kanzlei geht durch die Umstellung und zurueck; eine des
# Portals haelt ein Rollback vor die Aufrufer an.
test_open_rotation_survives_the_conversion() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file eintraege out
  listen_env rotation-umstellung; env_file="$LISTEN_ENV"; out="$env_file.out"
  export CALLS="$env_file.calls" CLOCK="$env_file.clock"
  stand_repo; alte_anlage "$env_file"; : >"$CALLS"; printf '1700000000' >"$CLOCK"
  local ohne_stand="dienst_form_des_stands() { printf unbekannt; }"
  # Abbruch in der Wartezeit: alter und neuer Schluessel sind gelistet.
  if ABORT_AFTER=1700000120 ROTATION_VORSPANN="$ohne_stand" run_rotation "$env_file" key >/dev/null 2>&1; then test_fail "interrupted wait reported success"; fi
  eintraege="$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")"
  [[ "$eintraege" == *,* && "$eintraege" != *:* ]] || test_fail "test setup: two old entries expected"
  # Compose verlangt den Zugang des Portals, sobald es den Dienst kennt: doctor --fix
  # legt ihn auch jetzt an und laesst die Listen der Rotation stehen.
  "${d}_isolated" "$env_file" eval "load_env; dienst_portal_nachziehen $d" >/dev/null 2>&1 || test_fail "doctor --fix failed during a rotation"
  [[ -n "$(env_value "$env_file" "${p}_PORTAL_ACTOR_KEY_ID")" ]] || test_fail "doctor --fix left the portal without credentials"
  [[ "$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")" == "$eintraege" ]] || test_fail "doctor --fix changed the lists of an open rotation"
  api_start "$env_file" "$STAND_ALT" "$STAND_NEU" >/dev/null 2>&1 || test_fail "conversion during a rotation failed"
  assert_vertrag "$env_file"
  [[ "$(vertrag "$env_file" liste | cut -d' ' -f1 | tr '\n' ' ')" == "kanzlei kanzlei portal " ]] || test_fail "the conversion lost an entry of the open rotation"
  api_start "$env_file" "$STAND_NEU" "$STAND_ALT" >/dev/null 2>&1 || test_fail "rollback during a rotation failed"
  [[ "$(env_value "$env_file" "${p}_ACTOR_PUBLIC_KEYS")" == "$eintraege" ]] || test_fail "the rollback did not restore both old entries"
  api_start "$env_file" "$STAND_ALT" "$STAND_NEU" >/dev/null 2>&1 || test_fail "second conversion failed"
  run_rotation "$env_file" key >"$out" 2>&1 || { cat "$out" >&2; test_fail "the rotation did not resume after the conversion"; }
  assert_listen "$env_file" neu; assert_vertrag "$env_file"
  # Rotation des Portals: nur vor dem Rollback zu Images ohne Aufrufer im Weg.
  if ABORT_AFTER=1700000520 run_rotation "$env_file" "key --aufrufer portal" >/dev/null 2>&1; then test_fail "interrupted portal wait reported success"; fi
  "${d}_isolated" "$env_file" eval "$(stand_stubs)"$'\n''dienst_assert_rotation_ruecknehmbar "$LISTEN_DIENST" "$STAND_NEU"' >"$out" 2>&1 || \
    { cat "$out" >&2; test_fail "an open portal rotation blocks a rollback to images that know the portal"; }
  if "${d}_isolated" "$env_file" eval "$(stand_stubs)"$'\n''dienst_assert_rotation_ruecknehmbar "$LISTEN_DIENST" "$STAND_ALT"' >"$out" 2>&1; then
    test_fail "a rollback would strand an open portal rotation"
  fi
  assert_contains "$out" "./taxtronik $d rotate-key --aufrufer portal"
  pass "$d: an open rotation of the office survives conversion and rollback; one of the portal blocks a rollback to old images"
}

# Rotation des Portals: Neustart nur von API und Portal, die Eintraege der Kanzlei
# bleiben; beide Aufrufer rotieren nie gleichzeitig.
test_portal_rotation_restarts_only_api_and_portal() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file out kind kanzlei portal
  listen_env rotation-portal; env_file="$LISTEN_ENV"; out="$env_file.out"
  export CALLS="$env_file.calls" CLOCK="$env_file.clock" ROTATION_VORSPANN='APP="$LISTEN_COMPOSE_MIT_PORTAL"'
  managed_env "$env_file"; printf '1700000000' >"$CLOCK"
  for kind in token key; do
    : >"$CALLS"
    kanzlei="$(zugang_id "$env_file" kanzlei)"; portal="$(zugang_id "$env_file" portal)"
    run_rotation "$env_file" "$kind --aufrufer portal" >"$out" 2>&1 || { cat "$out" >&2; test_fail "portal $kind rotation failed"; }
    [[ "$(cut -d' ' -f1 "$CALLS" | tr '\n' ' ')" == "API PORTAL API " ]] || { cat "$CALLS" >&2; test_fail "portal $kind rotation restarted other services"; }
    [[ "$(zugang_id "$env_file" kanzlei)" == "$kanzlei" ]] || test_fail "portal $kind rotation changed the office credentials"
    [[ "$(zugang_id "$env_file" portal)" != "$portal" ]] || test_fail "portal $kind rotation changed nothing"
    assert_listen "$env_file" neu; assert_vertrag "$env_file"
    [[ ! -e "$ROTATION_STATE" ]] || test_fail "rotation state left behind"
  done
  # Rotation der Kanzlei: app und worker, nie das Portal.
  : >"$CALLS"; portal="$(zugang_id "$env_file" portal)"
  run_rotation "$env_file" "token --aufrufer kanzlei" >"$out" 2>&1 || test_fail "office rotation failed"
  [[ "$(cut -d' ' -f1 "$CALLS" | tr '\n' ' ')" == "API WRITERS API " && "$(zugang_id "$env_file" portal)" == "$portal" ]] || test_fail "the office rotation touched the portal"
  assert_vertrag "$env_file"
  # Offene Rotation des Portals: die Kanzlei wartet, status nennt den Befehl.
  if FAIL_API_ONCE="$env_file.api-failed" run_rotation "$env_file" "token --aufrufer portal" >/dev/null 2>&1; then test_fail "rotation continued without a healthy API"; fi
  if run_rotation "$env_file" token >"$out" 2>&1; then test_fail "the office rotated during an open portal rotation"; fi
  assert_contains "$out" "(token, portal) ist nicht abgeschlossen; zuerst ./taxtronik $d rotate-token --aufrufer portal"
  "${d}_isolated" "$env_file" eval "load_env; dienst_rotation_status $d" >"$out" 2>&1 || test_fail "rotation status failed"
  assert_contains "$out" "token von portal in Phase prepared"
  run_rotation "$env_file" "token --aufrufer portal" >/dev/null 2>&1 || test_fail "the portal rotation did not resume"
  assert_listen "$env_file" neu
  # Unbekannter Aufrufer und Liste ohne Aufrufer: abgelehnt vor jeder Wirkung.
  : >"$CALLS"
  if run_rotation "$env_file" "token --aufrufer fremd" >"$out" 2>&1; then test_fail "unknown caller accepted"; fi
  assert_contains "$out" "Nur --aufrufer kanzlei oder --aufrufer portal"
  listen_env rotation-portal-alt; env_file="$LISTEN_ENV"
  alte_anlage "$env_file"
  "${d}_isolated" "$env_file" eval "load_env; configure_${d}_for_env" >/dev/null 2>&1
  if run_rotation "$env_file" "token --aufrufer portal" >"$out" 2>&1; then test_fail "portal rotation with a list without callers"; fi
  assert_contains "$out" "nennt noch keine Aufrufer"
  [[ ! -s "$CALLS" && ! -e "$ROTATION_STATE" ]] || test_fail "a refused rotation had side effects"
  pass "$d: each caller rotates alone, restarts only the API and its own services and never overlaps the other"
}

# Rotation "ohne Ausfall": Jede gestartete API nimmt den Zugang an, den die gerade
# laufenden Dienste beider Aufrufer tragen (TRAEGER, je Aufrufer Token- und
# Schluesseleintrag), auch nach einem Abbruch nach einem beliebigen Schritt und
# einem Neustart der API davor. Danach endet derselbe Befehl die Rotation.
rotation_traeger_stubs() {
  cat <<'STUBS'
traegt() {
  local -n _t="$1_SERVICE_TOKEN" _k="$1_ACTOR_KEY_ID" _p="$1_ACTOR_PRIVATE_KEY"
  printf '%s:%s\n%s:%s:%s=%s\n' "$2" "$_t" "$2" "$_k" "${DIENST[$LISTEN_DIENST.arten_$2]}" "$(tcms_public_key_for_private "$_p")" >"$TRAEGER.$2"
}
eval "stub_$(declare -f compose)"
for schritt in set_env fibu_geheimnis_schreiben rotation_zustand; do eval "original_$(declare -f "$schritt")"; done
zaehlen() {
  printf '%s' "$(( $(cat "$ZAEHLER") + 1 ))" >"$ZAEHLER"
  (( $(cat "$ZAEHLER") != ABBRUCH_NACH )) || exit 130
}
set_env() { original_set_env "$@"; zaehlen; }
fibu_geheimnis_schreiben() { original_fibu_geheimnis_schreiben "$@"; zaehlen; }
rotation_zustand() { original_rotation_zustand "$@" || return; [[ "$1" == "lesen" ]] || zaehlen; }
compose() {
  local p="${LISTEN_DIENST^^}" tokens="${LISTEN_DIENST^^}_SERVICE_TOKENS" keys="${LISTEN_DIENST^^}_ACTOR_PUBLIC_KEYS"
  stub_compose "$@" || return
  case "$*" in
    *"$LISTEN_DIENST-api") printf '%s\n%s\n' "${!tokens}" "${!keys}" >"$EMPFANGEN"; traeger_pruefen rotation ;;
    *"app worker") traegt "$p" kanzlei ;;
    *" portal") traegt "${p}_PORTAL" portal ;;
    *) return 0 ;;
  esac
  zaehlen
}
STUBS
}

traeger_pruefen() {
  local eintrag
  while IFS= read -r eintrag; do
    grep -Fxq -- "$eintrag" <(tr ',' '\n' <"$EMPFANGEN") || printf '%s: %s\n' "$1" "${eintrag%%:*}" >>"$TRAEGER.abgewiesen"
  done < <(cat "$TRAEGER.kanzlei" "$TRAEGER.portal")
}

test_key_rotation_interrupted_at_any_step_keeps_running_services() {
  local d="$LISTEN_DIENST" env_file vorlage nach fall
  local ROTATION_VORSPANN
  # shellcheck disable=SC2016 # wertet run_rotation aus
  ROTATION_VORSPANN='APP="$LISTEN_COMPOSE_MIT_PORTAL"'$'\n'"$(rotation_traeger_stubs)"
  stand_repo
  listen_env stoerung; vorlage="$LISTEN_ENV"
  export TRAEGER="$vorlage.traeger" ZAEHLER="$vorlage.zaehler" ABBRUCH_NACH=0
  managed_env "$vorlage"
  "${d}_isolated" "$vorlage" eval "$(rotation_stubs)"$'\n'"$(rotation_traeger_stubs)"$'\n'"load_env; ${d}_zugang_laden
    traegt ${d^^} kanzlei; traegt ${d^^}_PORTAL portal"
  for (( nach = 1; nach < 40; nach++ )); do
    fall="abort after step $nach"
    listen_env "stoerung-$nach"; env_file="$LISTEN_ENV"
    # Jeder Durchgang beginnt mit derselben Anlage.
    cp -p "$vorlage" "$env_file"
    [[ ! -d "${vorlage%.env}.geheim" ]] || cp -rp "${vorlage%.env}.geheim" "$SECRETS_DIR"
    cp "$vorlage.traeger.kanzlei" "$env_file.traeger.kanzlei"; cp "$vorlage.traeger.portal" "$env_file.traeger.portal"
    export CALLS="$env_file.calls" CLOCK="$env_file.clock" ZAEHLER="$env_file.zaehler" TRAEGER="$env_file.traeger" ABBRUCH_NACH="$nach"
    export EMPFANGEN="$env_file.empfangen"
    : >"$CALLS"; printf '1700000000' >"$CLOCK"; printf '0' >"$ZAEHLER"
    if run_rotation "$env_file" "key --aufrufer portal" >"$env_file.out" 2>&1; then break; fi
    # Dazwischen startet die API neu, wie nach einem Full-Backup.
    api_start "$env_file" "$STAND_NEU" >"$env_file.out" 2>&1 || { cat "$env_file.out" >&2; test_fail "$fall: the API did not restart"; }
    traeger_pruefen Neustart
    ABBRUCH_NACH=0 run_rotation "$env_file" "key --aufrufer portal" >"$env_file.out" 2>&1 || { cat "$env_file.out" >&2; test_fail "$fall: the rotation did not resume"; }
    [[ ! -e "$env_file.traeger.abgewiesen" ]] || { cat "$env_file.traeger.abgewiesen" >&2; test_fail "$fall: an API rejected running services"; }
    assert_listen "$env_file" neu; assert_vertrag "$env_file"
    [[ ! -e "$ROTATION_STATE" ]] || test_fail "$fall: rotation state left behind"
  done
  (( nach >= 8 && nach < 40 )) || test_fail "only $((nach - 1)) aborts took effect"
  pass "$d: a portal key rotation interrupted after any step and an API restart never lock out running services and can be completed"
}

# status und doctor: Aufrufer, Arten und Abhilfe, nie ein Wert; doctor --fix legt an,
# was dem Portal fehlt, und fasst sonst nichts an.
test_status_and_doctor_name_the_callers() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file out key kanzlei fall
  listen_env doctor; env_file="$LISTEN_ENV"; out="$env_file.out"
  local doctor="load_env; ${d}_zugang_laden; _DOCTOR_ERRS=0; _DOCTOR_WARNS=0; _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; _doctor_$d; printf 'ERRS=%s\\n' \"\$_DOCTOR_ERRS\""
  managed_env "$env_file"
  { "${d}_isolated" "$env_file" eval "docker() { return 1; }; cmd_${d}_status"
    "${d}_isolated" "$env_file" eval "$doctor"; } >"$out" 2>&1 || { cat "$out" >&2; test_fail "status or doctor failed"; }
  assert_contains "$out" "Aufrufer kanzlei : Arten ${DIENST[$d.arten_kanzlei]}; 1 Token, aktuelles gelistet"
  assert_contains "$out" "Aufrufer portal  : Arten MANDANT; 1 Token, aktuelles gelistet"
  assert_contains "$out" "ERRS=0"
  for key in "$p"{,_PORTAL}_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY}; do
    assert_no_secret "$out" "$(env_value "$env_file" "$key")" "$key"
  done
  # Fehlt dem Portal etwas, sagt doctor wie; --fix legt es an und listet es.
  for fall in SERVICE_TOKEN ACTOR_PRIVATE_KEY ACTOR_KEY_ID; do
    kanzlei="$(zugang_id "$env_file" kanzlei)"
    "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_leeren ${p}_PORTAL_$fall"
    "${d}_isolated" "$env_file" eval "$doctor" >"$out" 2>&1
    grep -Eq "FEHLT +${p}_PORTAL_$fall .*doctor --fix" "$out" || { cat "$out" >&2; test_fail "doctor does not name the missing ${p}_PORTAL_$fall"; }
    "${d}_isolated" "$env_file" eval "load_env; dienst_portal_nachziehen $d" >"$out" 2>&1 || { cat "$out" >&2; test_fail "doctor --fix failed"; }
    assert_contains "$out" "gilt erst nach einem Neustart von $d-api: ./taxtronik $d setup managed"
    assert_listen "$env_file" neu; assert_vertrag "$env_file"
    [[ "$(zugang_id "$env_file" kanzlei)" == "$kanzlei" ]] || test_fail "doctor --fix changed the office credentials"
  done
  # Nichts zu tun: keine Aenderung, kein Hinweis auf einen Neustart.
  "${d}_isolated" "$env_file" eval "load_env; dienst_portal_nachziehen $d" >"$out" 2>&1 || test_fail "doctor --fix failed without work"
  assert_not_contains "$out" "Neustart"
  # Ein ungueltiger Wert bleibt stehen.
  "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_set ${p}_PORTAL_SERVICE_TOKEN zu-kurz"
  if "${d}_isolated" "$env_file" eval "load_env; dienst_portal_nachziehen $d" >"$out" 2>&1; then test_fail "an invalid portal token was accepted"; fi
  assert_key_equals "$env_file" "${p}_PORTAL_SERVICE_TOKEN" zu-kurz
  # Gleiche Werte fuer beide Aufrufer.
  for fall in SERVICE_TOKEN ACTOR_PRIVATE_KEY; do
    listen_env "doctor-$fall"; env_file="$LISTEN_ENV"
    managed_env "$env_file"
    "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_set ${p}_PORTAL_$fall \"\$${p}_$fall\""
    "${d}_isolated" "$env_file" eval "$doctor" >"$out" 2>&1
    grep -Eq "FEHLT +${p}_PORTAL_$fall +gleicht ${p}_$fall" "$out" || { cat "$out" >&2; test_fail "doctor accepts one $fall for both callers"; }
  done
  # Bestand vor den neuen Images: nur ein Hinweis.
  listen_env doctor-alt; env_file="$LISTEN_ENV"
  alte_anlage "$env_file"
  "${d}_isolated" "$env_file" eval "load_env; dienst_portal_nachziehen $d" >/dev/null 2>&1 || test_fail "doctor --fix failed on an old installation"
  assert_listen "$env_file" alt
  "${d}_isolated" "$env_file" eval "$doctor" >"$out" 2>&1
  assert_contains "$out" "noch ohne Aufrufer; deploy/update stellen sie mit den neuen Images um"
  assert_contains "$out" "ERRS=0"
  pass "$d: status and doctor name callers and kinds without values; doctor --fix adds only what the portal lacks"
}

# rollback, dann `disable` des aelteren Stands: Er kennt den Zugang des Portals
# nicht. Das naechste deploy/update raeumt ihn weg, statt daran zu scheitern.
test_disabled_service_drops_portal_credentials_left_by_an_older_cli() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file out key
  listen_env disable-alt; env_file="$LISTEN_ENV"; out="$env_file.out"
  managed_env "$env_file"
  "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden
    ${d}_set ${p}_DEPLOYMENT disabled
    for key in ${p}_{URL,SERVICE_TOKEN,SERVICE_TOKENS,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID,ACTOR_PUBLIC_KEYS}; do ${d}_leeren \"\$key\"; done"
  "${d}_isolated" "$env_file" eval "load_env; configure_${d}_for_env" >"$out" 2>&1 || { cat "$out" >&2; test_fail "deploy/update rejected a disabled service"; }
  for key in SERVICE_TOKEN ACTOR_PRIVATE_KEY ACTOR_KEY_ID; do assert_key_equals "$env_file" "${p}_PORTAL_$key" ""; done
  "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; _DOCTOR_ERRS=0; _DOCTOR_WARNS=0; _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1; _doctor_$d; printf 'ERRS=%s\\n' \"\$_DOCTOR_ERRS\"" >"$out" 2>&1
  assert_contains "$out" "ERRS=0"
  pass "$d: deploy/update clear the portal credentials that an older CLI left behind when disabling"
}

# external: Der Betreiber bekommt die Eintraege beider Aufrufer, die der Vertrag
# liest; von einem Token erfaehrt die Ausgabe nur, wo es liegt.
test_external_operator_gets_the_entries_of_both_callers() {
  local d="$LISTEN_DIENST" p="${LISTEN_DIENST^^}" env_file out key schluessel tokens einstieg
  listen_env extern; env_file="$LISTEN_ENV"; out="$env_file.out"
  managed_env "$env_file"
  "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_set ${p}_DEPLOYMENT external ${p}_URL https://$d.example.test ${p}_SERVICE_TOKENS '' ${p}_ACTOR_PUBLIC_KEYS ''"
  # Bestand: Der Zugang des Portals fehlt noch.
  for key in SERVICE_TOKEN ACTOR_PRIVATE_KEY ACTOR_KEY_ID; do
    "${d}_isolated" "$env_file" eval "load_env; ${d}_zugang_laden; ${d}_leeren ${p}_PORTAL_$key"
  done
  for einstieg in "configure_${d}_for_env" "dienst_portal_nachziehen $d" "cmd_${d}_setup external --no-start"; do
    "${d}_isolated" "$env_file" eval "load_env; $einstieg" </dev/null >"$out" 2>&1 || { cat "$out" >&2; test_fail "$einstieg failed"; }
    schluessel="$(grep -E '^  (kanzlei|portal):.*=' "$out" | tr -d ' ' | paste -sd, -)"
    tokens="$(sed -n -E 's/^  (kanzlei|portal):<Wert von .*>$/\1/p' "$out" | paste -sd' ' -)"
    [[ "$tokens" == "kanzlei portal" ]] || { cat "$out" >&2; test_fail "$einstieg: token entries of both callers expected"; }
    # Was der Betreiber daraus eintraegt, prueft der Vertrag.
    DV_TOKENS="$(liste_neu "$env_file" token)" DV_SCHLUESSEL="$schluessel" \
      "$NODE_BIN" "$REPO_ROOT/scripts/tests/dienst-vertrag.mjs" "$d" liste >/dev/null || test_fail "$einstieg: the contract rejects the printed entries"
    [[ "$schluessel" == "$(liste_neu "$env_file" key)" ]] || test_fail "$einstieg: printed entries do not belong to the stored credentials"
    for key in "$p"{,_PORTAL}_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY}; do
      assert_no_secret "$out" "$(env_value "$env_file" "$key")" "$key"
    done
    assert_key_equals "$env_file" "${p}_SERVICE_TOKENS" ""
    assert_key_equals "$env_file" "${p}_ACTOR_PUBLIC_KEYS" ""
  done
  pass "$d: the operator of an external service gets the entries of both callers, tokens only by their location"
}

run_listen_tests() {
  run_test test_lists_satisfy_the_vendored_contract
  run_test test_list_form_follows_the_contract_of_the_commit
  run_test test_existing_lists_are_converted_with_the_images
  run_test test_manual_compose_start_converts_the_lists
  run_test test_failed_activation_returns_to_the_previous_lists
  run_test test_interrupted_conversion_is_completed_by_the_next_run
  run_test test_open_rotation_survives_the_conversion
  run_test test_portal_rotation_restarts_only_api_and_portal
  run_test test_key_rotation_interrupted_at_any_step_keeps_running_services
  run_test test_status_and_doctor_name_the_callers
  run_test test_disabled_service_drops_portal_credentials_left_by_an_older_cli
  run_test test_external_operator_gets_the_entries_of_both_callers
}
