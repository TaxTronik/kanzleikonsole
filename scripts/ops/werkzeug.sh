#!/usr/bin/env bash
# =============================================================================
# Werkzeug-Container — Teil der Operator-CLI (./taxtronik, ADR 0018).
#
# Sicherung, Restore, Deploy-Pruefung, Erstanlage und Pruefwerkzeuge laufen als
# Einmal-Container aus dem Worker-Image (infra/compose/docker-compose.werkzeug.yml).
# Der Host braucht dafuer kein pnpm, kein node_modules und keinen Prisma-Client.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# Eigenes Compose-Projekt: Der Lauf sieht die Dienste des Betriebs nicht als
# Waisen und kann sie nicht anfassen. Die Compose-Datei kommt ueber einen
# Dateideskriptor, damit ein Rollback mit der Fassung von vor dem
# Checkout-Wechsel weiterarbeiten kann (werkzeug_stand_festhalten).
werkzeug_compose() {
  local datei="${_TAXTRONIK_INTERNAL_WERKZEUG_COMPOSE:-}"
  [[ -n "$datei" ]] || datei="$(<"$WERKZEUG_COMPOSE")" || return
  TAXTRONIK_WERKZEUG_IMAGE="${_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE:-}" \
    docker compose -p taxtronik-werkzeug --project-directory "$ROOT" \
    -f <(printf '%s\n' "$datei") --env-file "$ENVFILE" "$@"
}

# rc 0: Der Checkout ist der installierte Stand aus .env und State. Nennen beide keinen
# Commit (Erstinstallation, alter State), gilt er als installiert, ausser er steht schon auf
# dem Ziel des geladenen Release-Vertrags.
checkout_ist_installiert() {
  local installiert="${TAXTRONIK_RELEASE_COMMIT:-$(state_value current_commit)}" kopf
  kopf="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || true)"
  if [[ -z "$installiert" ]]; then [[ -z "${UPDATE_COMMIT_SHA:-}" || "$kopf" != "$UPDATE_COMMIT_SHA" ]]; return; fi
  [[ "$kopf" == "$installiert" ]]
}

# Nach einem abgebrochenen Update steht der Checkout auf dem neuen Stand, .env und
# State nennen noch das Image des bisherigen. Dem fehlen die Werkzeuge, die dieser
# Checkout aufruft. Dann gilt der Digest aus dem signierten Release-Vertrag.
werkzeug_digest_suffix() {
  local digest="${UPDATE_WORKER_DIGEST:-}"
  if [[ "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-0}" != "1" ]] && ! checkout_ist_installiert; then
    [[ -n "$digest" ]] || digest="$(resolve_release_contract >&2; printf '%s' "$UPDATE_WORKER_DIGEST")" || true
    [[ -z "$digest" ]] || { printf '@%s' "$digest"; return 0; }
    warn "Der Checkout ist nicht der installierte Stand, und der Release-Vertrag ist nicht erreichbar (Meldung oben). Die Betriebswerkzeuge laufen mit dem installierten Image." >&2
  fi
  printf '%s' "${TAXTRONIK_WORKER_DIGEST_SUFFIX:-}"
}

# Das Worker-Image fuer die Werkzeuge dieses Checkouts bereitstellen und seinen
# Namen ausgeben. Bewusst ohne Abgleich mit dem Last-Good-State (anders als
# ensure_compose_image_pinning): Auch nach einem abgebrochenen Update muss eine
# Sicherung moeglich sein. Meldungen gehen nach stderr.
werkzeug_image() {
  local image digest="${TAXTRONIK_WORKER_DIGEST_SUFFIX:-}"
  if images_from_registry && [[ -z "${_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE:-}" ]]; then
    digest="$(werkzeug_digest_suffix)"
    [[ "$digest" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
      die "Werkzeug-Container verweigert: TAXTRONIK_WORKER_DIGEST_SUFFIX fehlt oder ist ungueltig. Erst deploy oder update ausfuehren."
  elif [[ -z "${TAXTRONIK_VERSION:-}" ]]; then
    prepare_source_version_for_checkout
  fi
  image="$(TAXTRONIK_WORKER_DIGEST_SUFFIX="$digest" werkzeug_compose config --images werkzeug)" || die "Werkzeug-Container: Compose-Konfiguration ungueltig (Meldung oben)."
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    if images_from_registry; then
      info "Worker-Image fuer die Betriebswerkzeuge ziehen: $image" >&2
      docker pull "$image" >&2 || die "Worker-Image fuer die Betriebswerkzeuge nicht verfuegbar: $image"
    elif [[ -z "${_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE:-}" ]]; then
      info "Worker-Image fuer die Betriebswerkzeuge bauen: $image" >&2
      build_images >&2
    else
      die "Worker-Image fuer die Betriebswerkzeuge fehlt lokal: $image"
    fi
  fi
  printf '%s' "$image"
}

# werkzeug [Optionen fuer `docker compose run` …] -- <Befehl …>
# _TAXTRONIK_INTERNAL_WERKZEUG_DIENST=werkzeug-ausgang oeffnet den Weg nach aussen (run_restore_cli).
# Geheimnisse nur als `-e NAME` aus der Prozessumgebung: `-e NAME=wert` und
# Argumente des Befehls stehen lesbar in `docker inspect` (P3-2).
werkzeug() {
  local optionen=() image
  while [[ "$1" != "--" ]]; do optionen+=("$1"); shift; done
  shift
  image="$(werkzeug_image)" || return
  _TAXTRONIK_INTERNAL_WERKZEUG_IMAGE="$image" werkzeug_compose run --rm -T --no-deps "${optionen[@]}" "${_TAXTRONIK_INTERNAL_WERKZEUG_DIENST:-werkzeug}" "$@" </dev/null
}

# $1: Enabled oder Suspended. Nur seaweedfs-init darf das; init-storage.sh schaltet beim naechsten
# Start des neuen Stands wieder ein.
general_versionierung() {
  compose --infra run --rm -T --no-deps --entrypoint aws seaweedfs-init \
    --endpoint-url http://seaweedfs:8333 s3api put-bucket-versioning \
    --bucket general --versioning-configuration "Status=$1" </dev/null
}

# Weg zurueck auf einen Stand, der staff-private nicht kennt; "$@" legt dessen Dateien zurueck.
# Ein solcher Stand loescht in `general` ohne Angabe der Fassung. Solange der Bucket versioniert
# ist, verdeckt das jede Datei nur, und ihr Inhalt bliebe liegen.
interne_ablage_zurueck() {
  # Nichts ausgesetzt: Dann gibt es auch fuer rollback_failure_recover nichts einzuschalten.
  general_versionierung Suspended || { unset _TAXTRONIK_INTERNAL_GENERAL_AUSGESETZT; return 1; }
  werkzeug -- "$@" && return
  general_wieder_versionieren
  return 1
}
general_wieder_versionieren() {
  general_versionierung Enabled || \
    warn "Die Versionierung von general ist noch ausgesetzt. Einschalten: ./taxtronik --infra up -d --force-recreate seaweedfs-init"
}

# UID:GID des Containers fuer ein eingehaengtes Verzeichnis oder eine Datei. Ohne
# Linux-Capabilities gelten die Dateirechte auch fuer root: Dann laeuft der
# Container als Eigentuemer, sonst als der Operator mit der Gruppe des Ziels.
werkzeug_nutzer() {
  if [[ "$(id -u)" == "0" ]]; then
    stat -c '%u:%g' -- "$1"
  else
    printf '%s:%s\n' "$(id -u)" "$(stat -c '%g' -- "$1")"
  fi
}

# Legt ein Werkzeug Zugangsdaten an, schreibt es sie in ein eigenes, leeres
# Verzeichnis; erst danach kommt die Datei an ihren Platz. So sieht der Container
# nichts vom Checkout und seiner .env.
werkzeug_mit_zugangsdatei() {
  local ziel="$ROOT/.admin-credentials.txt" ablage rc=0
  mkdir -p -- "$ROOT/.taxtronik" || die "Verzeichnis nicht anlegbar: $ROOT/.taxtronik"
  ablage="$(mktemp -d "$ROOT/.taxtronik/zugang.XXXXXXXX")" || die "Ablage fuer die Zugangsdaten nicht anlegbar: $ROOT/.taxtronik"
  werkzeug --user "$(werkzeug_nutzer "$ablage")" -v "$ablage:$ablage" \
    -e ADMIN_CREDENTIALS_PATH="$ablage/zugang.txt" -e ADMIN_CREDENTIALS_ANZEIGE="$ziel" \
    -e TENANT_NAME -e TENANT_SLUG -e ADMIN_EMAIL -e ADMIN_PASSWORD -- "$@" || rc=$?
  if [[ -f "$ablage/zugang.txt" ]]; then
    mv -f -- "$ablage/zugang.txt" "$ziel" || die "Zugangsdaten liegen in $ablage/zugang.txt und liessen sich nicht nach $ziel verschieben."
    info "Zugangsdaten: $ziel (0600)"
  fi
  rmdir -- "$ablage" || warn "Bitte pruefen und entfernen: $ablage"
  return "$rc"
}

# Einhaengung der eigenen TSA-Wurzeln wie bei app und worker; relative Angaben
# gelten wie dort ab infra/compose.
werkzeug_tsa_wurzeln() {
  local dir="${TSA_TRUSTED_ROOTS_HOST_DIR:-./tsa-roots}"
  [[ "$dir" == /* ]] || dir="$ROOT/infra/compose/$dir"
  printf '%s:/etc/taxtronik/tsa-roots:ro' "$dir"
}

# Ein Verzeichnis fuer grosse Zwischendateien (Dumps): /tmp des Containers liegt
# im Arbeitsspeicher. Der Aufrufer raeumt es ab.
werkzeug_arbeitsverzeichnis() {
  mktemp -d "${TMPDIR:-/tmp}/taxtronik-werkzeug.XXXXXXXX" || die "Kein Arbeitsverzeichnis in ${TMPDIR:-/tmp} anlegbar."
}

# Prueft auch die S3-Rechte der Webdienste und des Workers, mit deren eigenen Schluesseln.
# Nach dem Rueckweg vor die Trennung ist general absichtlich ausgesetzt (rollback_interne_ablage).
werkzeug_verify_deploy() {
  werkzeug -e DEPLOY_READINESS_CLAMAV_MIB \
    -e S3_SECRET_KEY_WEB -e S3_SECRET_KEY_PORTAL -e S3_SECRET_KEY_WORKER -- \
    node dist/werkzeug/verify-deploy.js ${_TAXTRONIK_INTERNAL_GENERAL_AUSGESETZT:+--general-ausgesetzt}
}

werkzeug_restore_selftest() (
  arbeit="$(werkzeug_arbeitsverzeichnis)" || exit
  trap 'rm -rf -- "$arbeit"' EXIT
  werkzeug --user "$(werkzeug_nutzer "$arbeit")" -v "$arbeit:$arbeit" -e TMPDIR="$arbeit" \
    -v "$(werkzeug_tsa_wurzeln)" -- sh /app/scripts/restore-selftest.sh "$@"
)

# verify-chain [--target-url <Datenbank>]: ohne Angabe die Datenbank des Betriebs,
# sonst eine eben eingespielte.
werkzeug_verify_chain() (
  optionen=(-v "$(werkzeug_tsa_wurzeln)")
  if [[ "${1:-}" == "--target-url" ]]; then
    [[ -n "${2:-}" ]] || die "--target-url braucht die Adresse der Datenbank."
    restore_ziel_festlegen "$2"
    export DATABASE_URL="$RESTORE_TARGET_URL"
    optionen+=(-e DATABASE_URL)
    shift 2
  fi
  werkzeug "${optionen[@]}" -- node dist/werkzeug/verify-chain.js "$@"
)

# client-access [--json <Datei>] ...: Der Container sieht nur diese eine Datei.
werkzeug_client_access() (
  json="" optionen=() argumente=() rc=0
  while (( $# )); do
    if [[ "$1" == "--json" ]]; then
      [[ -n "${2:-}" ]] || die "--json braucht einen Dateinamen."
      json="$2"; [[ "$json" == /* ]] || json="$PWD/$json"
      argumente+=(--json "$json"); shift 2
    else
      argumente+=("$1"); shift
    fi
  done
  if [[ -n "$json" ]]; then
    (umask 077; : >"$json") || die "Nicht beschreibbar: $json"
    optionen+=(--user "$(werkzeug_nutzer "$json")" -v "$json:$json")
  fi
  werkzeug "${optionen[@]}" -- node dist/werkzeug/client-access.js "${argumente[@]}" || rc=$?
  [[ -z "$json" || -s "$json" ]] || rm -f -- "$json"
  return "$rc"
)

# ./taxtronik werkzeug <name> [Argumente]: Pruefungen und Wartung fuer den
# Betreiber. Alles andere (Backup, Restore, Passwort-Reset) hat eigene Kommandos.
cmd_werkzeug() {
  local name="${1:-}"
  shift || true
  case "$name" in
    verify-chain|verify-deploy|client-access|secret-box-rewrap|restore-selftest|interne-ablage-zurueck) ;;
    *) die "Nutzung: ./taxtronik werkzeug verify-chain [--target-url <url>]|verify-deploy|client-access [--alt <Datenbank>] [--json <Datei>]|secret-box-rewrap [--dry-run]|restore-selftest|interne-ablage-zurueck" ;;
  esac
  # Diese veraendern Daten oder legen eine Datenbank an.
  case "$name" in secret-box-rewrap|restore-selftest|interne-ablage-zurueck) dienstlauf_sperren ;; esac
  load_env; preflight_common; assert_production_env
  case "$name" in
    verify-chain) werkzeug_verify_chain "$@" ;;
    verify-deploy) werkzeug_verify_deploy ;;
    client-access) werkzeug_client_access "$@" ;;
    secret-box-rewrap)
      werkzeug -e AUTH_SECRET -e SECRET_BOX_KEY -e SECRET_BOX_KEYRING -- \
        node dist/werkzeug/secret-box-rewrap.js "$@"
      ;;
    restore-selftest) werkzeug_restore_selftest "$@" ;;
    interne-ablage-zurueck) interne_ablage_zurueck node dist/werkzeug/interne-ablage-zurueck.js ;;
  esac
}
