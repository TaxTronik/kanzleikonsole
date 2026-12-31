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

# Das Worker-Image des Stands in der .env bereitstellen und seinen Namen
# ausgeben. Bewusst ohne Abgleich mit dem Last-Good-State (anders als
# ensure_compose_image_pinning): Nach einem abgebrochenen Update stehen .env und
# Checkout auf dem neuen Stand, und eine Sicherung muss trotzdem moeglich sein.
# Meldungen gehen nach stderr.
werkzeug_image() {
  local image
  if images_from_registry && [[ -z "${_TAXTRONIK_INTERNAL_WERKZEUG_IMAGE:-}" ]]; then
    [[ "${TAXTRONIK_WORKER_DIGEST_SUFFIX:-}" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
      die "Werkzeug-Container verweigert: TAXTRONIK_WORKER_DIGEST_SUFFIX fehlt oder ist ungueltig. Erst deploy oder update ausfuehren."
  elif [[ -z "${TAXTRONIK_VERSION:-}" ]]; then
    prepare_source_version_for_checkout
  fi
  image="$(werkzeug_compose config --images werkzeug)" || die "Werkzeug-Container: Compose-Konfiguration ungueltig (Meldung oben)."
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
  local optionen=()
  while [[ "$1" != "--" ]]; do optionen+=("$1"); shift; done
  shift
  werkzeug_image >/dev/null || return
  werkzeug_compose run --rm -T --no-deps "${optionen[@]}" "${_TAXTRONIK_INTERNAL_WERKZEUG_DIENST:-werkzeug}" "$@" </dev/null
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
    -e ADMIN_CREDENTIALS_PATH="$ablage/zugang.txt" \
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

# Prueft auch die S3-Rechte von App und Worker, mit deren eigenen Schluesseln.
werkzeug_verify_deploy() {
  werkzeug -e DEPLOY_READINESS_CLAMAV_MIB -e S3_SECRET_KEY_WEB -e S3_SECRET_KEY_WORKER -- \
    node dist/werkzeug/verify-deploy.js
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

# ./taxtronik werkzeug <name> [Argumente]: Pruefungen und Wartung fuer den
# Betreiber. Alles andere (Backup, Restore, Passwort-Reset) hat eigene Kommandos.
cmd_werkzeug() {
  local name="${1:-}"
  shift || true
  case "$name" in
    verify-chain|verify-deploy|secret-box-rewrap|restore-selftest) ;;
    *) die "Nutzung: ./taxtronik werkzeug verify-chain [--target-url <url>]|verify-deploy|secret-box-rewrap [--dry-run]|restore-selftest" ;;
  esac
  # Umschluesseln und Selbsttest veraendern Daten oder legen eine Datenbank an.
  case "$name" in secret-box-rewrap|restore-selftest) dienstlauf_sperren ;; esac
  load_env; preflight_common; assert_production_env
  case "$name" in
    verify-chain) werkzeug_verify_chain "$@" ;;
    verify-deploy) werkzeug_verify_deploy ;;
    secret-box-rewrap)
      werkzeug -e AUTH_SECRET -e SECRET_BOX_KEY -e SECRET_BOX_KEYRING -- \
        node dist/werkzeug/secret-box-rewrap.js "$@"
      ;;
    restore-selftest) werkzeug_restore_selftest "$@" ;;
  esac
}
