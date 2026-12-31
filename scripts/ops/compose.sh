#!/usr/bin/env bash
# =============================================================================
# docker-compose-Wrapper — Teil der Operator-CLI (./taxtronik).
#
# compose (ehemals ./dc) mit Image-Pin-Guard und S3-Config sowie der Abgleich
# des n8n-Verschluesselungsschluessels mit dem vorhandenen n8n-Volume.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# ---------------------------------------------------------------------------
# docker-compose-Wrapper (ehemals ./dc)
# ---------------------------------------------------------------------------
# SeaweedFS rendert seine S3-Config seit dem Runtime-Secret-Hardening erst im
# Container nach /run (Owner UID 1000, 0400). Host-seitig darf keine lesbare
# Secret-Kopie uebrig bleiben. Der historische Funktionsname bleibt, weil alle
# Compose-Pfade ihn zentral aufrufen.
render_s3_config() {
  local ak sk weitere
  ak="$(get_env S3_ACCESS_KEY)"; sk="$(get_env S3_SECRET_KEY)"
  [[ -n "$ak" && -n "$sk" ]] || die "S3_ACCESS_KEY/S3_SECRET_KEY nicht in .env."
  # Fehlt einer der drei weiteren Schluessel, meldet das Compose mit Namen.
  weitere="$(get_env S3_SECRET_KEY_WEB)$(get_env S3_SECRET_KEY_WORKER)$(get_env S3_SECRET_KEY_INIT)"
  [[ "$ak$sk$weitere" =~ ^[A-Za-z0-9._-]+$ ]] || \
    die "S3_ACCESS_KEY und S3_SECRET_KEY* duerfen nur A-Z, a-z, 0-9, Punkt, Unterstrich und Bindestrich enthalten."
  if [[ -d "$S3_GENERATED" ]]; then rmdir "$S3_GENERATED" 2>/dev/null || true; fi
  [[ ! -f "$S3_GENERATED" ]] || rm -f -- "$S3_GENERATED"
}

# compose [--infra] <docker-compose-subcommand> ...
#   --infra: nur Basis-Services (Postgres/Redis/SeaweedFS/ClamAV), ohne app/worker/n8n
ensure_compose_image_pinning() {
  local prefix version web_suffix worker_suffix commit
  prefix="${TAXTRONIK_IMAGE_PREFIX:-$(get_env TAXTRONIK_IMAGE_PREFIX)}"
  [[ -z "$prefix" ]] && prefix="taxtronik"
  images_from_registry || return 0
  [[ "$prefix" == */* ]] || die "Release-Kanal braucht einen Registry-Prefix mit Slash."
  version="${TAXTRONIK_VERSION:-$(get_env TAXTRONIK_VERSION)}"
  web_suffix="${TAXTRONIK_WEB_DIGEST_SUFFIX:-$(get_env TAXTRONIK_WEB_DIGEST_SUFFIX)}"
  worker_suffix="${TAXTRONIK_WORKER_DIGEST_SUFFIX:-$(get_env TAXTRONIK_WORKER_DIGEST_SUFFIX)}"
  commit="${TAXTRONIK_RELEASE_COMMIT:-$(get_env TAXTRONIK_RELEASE_COMMIT)}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
    die "Registry-Compose verweigert: TAXTRONIK_VERSION muss X.Y.Z sein."
  [[ "$web_suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
    die "Registry-Compose verweigert: TAXTRONIK_WEB_DIGEST_SUFFIX fehlt/ist ungueltig. Erst signierten Release-Vertrag via deploy/update aufloesen."
  [[ "$worker_suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
    die "Registry-Compose verweigert: TAXTRONIK_WORKER_DIGEST_SUFFIX fehlt/ist ungueltig. Erst signierten Release-Vertrag via deploy/update aufloesen."
  [[ "$commit" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || \
    die "Registry-Compose verweigert: TAXTRONIK_RELEASE_COMMIT fehlt/ist ungueltig."
  if [[ "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-0}" != "1" ]]; then
    [[ -f "$STATE" ]] || die "Registry-Compose verweigert: $STATE mit verifiziertem Last-Good-Vertrag fehlt. Erst deploy/update ausfuehren."
    [[ "$version" == "$(state_value current)" && \
       "$web_suffix" == "$(state_value current_web_digest_suffix)" && \
       "$worker_suffix" == "$(state_value current_worker_digest_suffix)" && \
       "$commit" == "$(state_value current_commit)" ]] || \
      die "Registry-Compose verweigert: .env/Prozessvertrag weicht vom verifizierten Last-Good-State ab. deploy/update/rollback verwenden."
  fi
  # TCMS Stufe 2: verwaltete TCMS-Images nur mit den Digests des signierten Stands.
  dienst_ensure_image_pinning tcms "$commit"
  # fibu (ADR 0016): verwaltete fibu-Images ebenso nur per signiertem Digest.
  dienst_ensure_image_pinning fibu "$commit"
}

# rc 0, wenn die globale Option (vor dem Unterkommando) ihren Wert als naechstes
# Argument erwartet. --workdir und --insecure-registry nennt die Hilfe von
# Compose nicht, sie wirken aber.
compose_global_option_takes_value() {
  case "$1" in
    --profile|-p|--project-name|-f|--file|--env-file|--project-directory|--workdir) return 0 ;;
    --ansi|--progress|--parallel|--insecure-registry) return 0 ;;
  esac
  return 1
}

# Compose-Unterkommando hinter globalen Optionen. `compose --profile x up app`
# muss denselben Writer-Guard ausloesen wie `compose up app`; frueher pruefte
# der Wrapper nur das erste Argument, sodass jede globale Option davor den
# Guard umging (TCMS Stufe 2). Globale Optionen mit Wert werden samt Wert
# uebersprungen; Ausgabe leer, wenn kein Unterkommando folgt.
compose_subcommand() {
  while (( $# > 0 )); do
    if compose_global_option_takes_value "$1"; then
      shift 2 || return 0
    elif [[ "$1" == -* ]]; then
      shift
    else
      printf '%s' "$1"
      return 0
    fi
  done
}

# rc 0, wenn das Unterkommando Container starten oder fortsetzen kann. Genannt
# sind die uebrigen: Ein unbekanntes (neue Compose-Version, Wert einer hier
# fehlenden globalen Option) gilt als Start und wird eher zu oft geprueft.
compose_subcommand_starts() {
  case "$1" in
    ""|attach|build|commit|config|convert|cp|create|down|events|exec|export|help|images|kill|logs|ls) return 1 ;;
    pause|port|ps|publish|pull|push|rm|stats|stop|top|version|volumes|wait) return 1 ;;
  esac
  return 0
}

# Dienste, die nie in die kanzleikonsole-Datenbank schreiben und die die
# Operator-CLI selbst zwischen Migration und Writer-Aktivierung startet, also
# waehrend der Migrationsmarker besteht: das Tax-CMS und fibu (je eigene
# Datenbank) und die Signal-Engine. Vorher umgingen diese Starts den Guard nur,
# weil `--profile` vorn stand.
COMPOSE_NON_WRITER_SERVICES=" tcms-db tcms-migrate tcms-api fibu-db fibu-migrate fibu-api fibu-worker risk-layer "

# rc 0, wenn die Option hinter dem Unterkommando ihren Wert als naechstes
# Argument erwartet. `-t` ist bei up und restart die Wartezeit, bei run ein
# Schalter; Kurzoptionen koennen gebuendelt sein (`-dt 5`).
compose_option_takes_value() {
  local subcommand="$1" option="$2"
  if [[ "$subcommand" == "run" ]]; then
    case "$option" in
      --cap-add|--cap-drop|--entrypoint|--env|--env-from-file|--label|--name|--publish|--pull|--user|--volume|--workdir) return 0 ;;
    esac
    [[ "$option" =~ ^-[diPqTt]*[elpuvw]$ ]]
    return
  fi
  case "$option" in
    --wait-timeout|--timeout|--scale|--pull|--exit-code-from|--attach|--no-attach) return 0 ;;
  esac
  [[ "$option" =~ ^-[dVwy]*t$ ]]
}

# Dienstliste eines Aufrufs, je Zeile einer. Unbekannte Optionen mit Wert
# koennen ihren Wert wie einen Dienst aussehen lassen.
compose_operands() {
  local subcommand="" arg
  while (( $# > 0 )); do
    arg="$1"; shift
    if [[ -z "$subcommand" ]]; then
      if compose_global_option_takes_value "$arg"; then
        shift || true
      elif [[ "$arg" != -* ]]; then
        subcommand="$arg"
      fi
      continue
    fi
    if compose_option_takes_value "$subcommand" "$arg"; then
      shift || true
    elif [[ "$arg" != -* ]]; then
      printf '%s\n' "$arg"
    fi
  done
}

# rc 0, wenn der Aufruf dieses Profil (oder alle) aktiviert. Wie bei Compose
# ersetzt --profile den Wert von COMPOSE_PROFILES, und Leerzeichen um dessen
# Namen zaehlen nicht.
compose_profile_active() {
  local wanted="$1" profiles=""; shift
  while (( $# > 0 )); do
    case "$1" in
      --profile) profiles+=",${2:-}"; shift 2 || break ;;
      --profile=*) profiles+=",${1#*=}"; shift ;;
      -*) if compose_global_option_takes_value "$1"; then shift 2 || break; else shift; fi ;;
      *) break ;;
    esac
  done
  [[ -n "$profiles" ]] || profiles=",${COMPOSE_PROFILES:-}"
  profiles="${profiles//[[:space:]]/},"
  [[ "$profiles" == *",$wanted,"* || "$profiles" == *",*,"* ]]
}

# rc 0, wenn der Aufruf Writer starten kann: ohne Dienstliste (alle Dienste)
# oder mit mindestens einem Dienst ausserhalb der Liste oben (`scale` mit
# =<Anzahl>). `run` startet einen einzelnen Dienst, dahinter folgt dessen
# Befehl; migrate und backup-dir-init gehoeren zum Ablauf der CLI, und die
# Konfigurationspruefung (run_app_env_check) schreibt nicht. Ein Optionswert,
# der wie ein Dienst aussieht, fuehrt nur zu mehr Pruefung, nie zu weniger.
compose_starts_writers() {
  local operands arg subcommand
  subcommand="$(compose_subcommand "$@")"
  compose_subcommand_starts "$subcommand" || return 1
  operands="$(compose_operands "$@")"
  if [[ "$subcommand" == "run" ]]; then
    [[ -z "${_TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE:-}" ]] && grep -qxE 'app|worker|n8n' <<<"$operands"
    return
  fi
  [[ -n "$operands" ]] || return 0
  while IFS= read -r arg; do
    [[ "$COMPOSE_NON_WRITER_SERVICES" == *" ${arg%%=*} "* ]] || return 0
  done <<<"$operands"
  return 1
}

# rc 0, wenn der Aufruf tcms-api oder tcms-migrate starten kann: beim Namen
# genannt (`scale` mit =<Anzahl>) oder ohne Dienstliste (bei `up` nur mit dem
# Profil tcms).
compose_starts_tcms() {
  local operands subcommand
  subcommand="$(compose_subcommand "$@")"
  compose_subcommand_starts "$subcommand" || return 1
  operands="$(compose_operands "$@")"
  if [[ -n "$operands" ]]; then
    grep -qxE 'tcms-(api|migrate)(=[0-9]+)?' <<<"$operands"
    return
  fi
  [[ "$subcommand" != "up" ]] || compose_profile_active tcms "$@"
}

# Den Migrationsschritt startet nur tcms_migrate_lauf (setzt den Datenbanknamen):
# Davor ist geklaert, ob eine leere Datenbank der erste Start oder ein Verlust
# ist, oder der Bestand ist gesichert. Gilt fuer den Namen und fuer sein Profil.
assert_tcms_migrate_nur_cli() {
  local operands
  [[ -z "${_TAXTRONIK_INTERNAL_TCMS_MIGRATE_DB:-}" ]] || return 0
  compose_subcommand_starts "$(compose_subcommand "$@")" || return 0
  operands="$(compose_operands "$@")"
  if grep -qxE 'tcms-migrate(=[0-9]+)?' <<<"$operands" || \
     { [[ -z "$operands" ]] && compose_profile_active tcms-migrate "$@"; }; then
    die "tcms-migrate startet nur ueber ./taxtronik deploy, tcms setup oder tcms restore. Sie pruefen vorher den Bestand und sichern ihn; von Hand begaenne eine verlorene Datenbank leer neu."
  fi
}

compose() {
  if [[ "${1:-}" == "--infra" ]]; then
    shift
    render_s3_config
    docker compose -f "$BASE" --env-file "$ENVFILE" "$@"
  else
    local compose_files=(-f "$BASE" -f "$APP") method subcommand tcms_mode fibu_mode
    subcommand="$(compose_subcommand "$@")"
    if compose_starts_writers "$@"; then assert_writer_start_authorized; fi
    render_s3_config
    ensure_compose_image_pinning
    method="$(deployment_method)" || die "DEPLOYMENT_METHOD muss standard oder traefik sein."
    # TCMS Stufe 2: Dienste, Netze und Pflichtwerte des Tax-CMS existieren fuer
    # Compose nur im verwalteten Modus (Begruendung im Kopf der Datei).
    tcms_mode="$(tcms_deployment_mode)" || \
      die "TCMS_DEPLOYMENT muss managed, external oder disabled sein (./taxtronik doctor)."
    if [[ "$tcms_mode" == "managed" ]]; then
      if compose_starts_tcms "$@"; then tcms_assert_start_erlaubt "tcms-api und tcms-migrate starten nicht."; fi
      assert_tcms_migrate_nur_cli "$@"
      [[ -f "$TCMS_COMPOSE" ]] || die "TCMS-Compose-Datei fehlt im Checkout: $TCMS_COMPOSE"
      compose_files+=(-f "$TCMS_COMPOSE")
    fi
    # fibu (ADR 0016): Zugang der Konsole (Secrets fuer app/worker) bei managed
    # und external, Dienste und Netze nur bei managed (wie beim Tax-CMS).
    fibu_mode="$(fibu_deployment_mode)" || \
      die "FIBU_DEPLOYMENT muss managed, external oder disabled sein (./taxtronik doctor)."
    if [[ "$fibu_mode" != "disabled" ]]; then
      [[ -f "$FIBU_ANBINDUNG_COMPOSE" ]] || die "fibu-Compose-Datei fehlt im Checkout: $FIBU_ANBINDUNG_COMPOSE"
      compose_files+=(-f "$FIBU_ANBINDUNG_COMPOSE")
    fi
    if [[ "$fibu_mode" == "managed" ]]; then
      [[ -f "$FIBU_COMPOSE" ]] || die "fibu-Compose-Datei fehlt im Checkout: $FIBU_COMPOSE"
      compose_files+=(-f "$FIBU_COMPOSE")
    fi
    if [[ -n "${_TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE:-}" ]]; then
      # Nur im dynamischen Scope von run_app_env_check gesetzt (interne
      # Variable, beim Laden bereinigt, nie aus .env gelesen). Die
      # Konfigurationspruefung startet nur app/worker als Einmal-Container:
      # Traefik-File und dynamische Route bleiben unberuehrt, damit doctor
      # das laufende Routing nie veraendert.
      compose_files+=(-f "$_TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE")
    elif [[ "$method" == "traefik" ]]; then
      render_traefik_dynamic_config
      compose_files+=(-f "$TRAEFIK")
    fi
    # Nur wenn n8n mitstarten kann (nicht fuer reine TCMS-/Signal-Starts).
    if [[ "$subcommand" == "up" ]] && compose_starts_writers "$@"; then
      reconcile_n8n_encryption_key_from_volume
    fi
    if [[ "$fibu_mode" != "disabled" ]]; then
      # fibu-Geheimnisse erreichen die Container nur als Compose-Secrets mit
      # Quelle `file` (Laufzeitdateien unter .taxtronik/fibu-laufzeit/, 0400
      # mit der UID des Dienstes, read_only bleibt). In einer Subshell: kein
      # Geheimnis in .env oder Prozessumgebung, Dateien bereit (sonst legte
      # Docker Verzeichnisse an ihrer Stelle an), Merker FIBU_MIT_*. Fehlt
      # etwas, laeuft docker compose nicht.
      ( fibu_compose_vorbereiten "$fibu_mode" && docker compose "${compose_files[@]}" --env-file "$ENVFILE" "$@" )
    else
      docker compose "${compose_files[@]}" --env-file "$ENVFILE" "$@"
    fi
  fi
}

# Wartet, bis der Healthcheck von $1 gesund meldet und der Befehl $2... (falls
# angegeben) gelingt. rc 1: nach 120 s nicht; _CONTAINER_ZUSTAND nennt die letzte
# Meldung des Healthchecks.
container_abwarten() {
  local container="$1" deadline=$(( $(date +%s) + 120 ))
  shift
  while :; do
    _CONTAINER_ZUSTAND="$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || true)"
    if [[ "$_CONTAINER_ZUSTAND" == "healthy" ]] && { (( $# == 0 )) || "$@"; }; then return 0; fi
    (( $(date +%s) < deadline )) || return 1
    sleep 2
  done
}

_n8n_container_id() {
  docker ps -aq --filter 'name=^/taxtronik-n8n$' 2>/dev/null | head -n1 || true
}

_app_container_id() {
  docker ps -aq --filter 'name=^/taxtronik-app$' 2>/dev/null | head -n1 || true
}

_n8n_home_volume() {
  local cid="$1"
  [[ -n "$cid" ]] || return 0
  docker inspect -f '{{range .Mounts}}{{if eq .Destination "/home/node/.n8n"}}{{.Name}}{{end}}{{end}}' "$cid" 2>/dev/null || true
}

_compose_project_name() {
  printf '%s' "${COMPOSE_PROJECT_NAME:-$(basename "$(dirname "$BASE")")}"
}

_n8n_data_volume() {
  local cid="${1:-}" project volume candidate
  [[ -z "$cid" ]] && cid="$(_n8n_container_id)"

  volume="$(_n8n_home_volume "$cid")"
  if [[ -n "$volume" ]]; then
    printf '%s\n' "$volume"
    return 0
  fi

  project="$(_compose_project_name)"
  volume="$(docker volume ls -q \
    --filter "label=com.docker.compose.project=$project" \
    --filter 'label=com.docker.compose.volume=n8n_data' 2>/dev/null | head -n1 || true)"
  if [[ -n "$volume" ]]; then
    printf '%s\n' "$volume"
    return 0
  fi

  candidate="${project}_n8n_data"
  if docker volume inspect "$candidate" >/dev/null 2>&1; then
    printf '%s\n' "$candidate"
  fi
}

_extract_n8n_encryption_key_from_file() {
  local file="$1"
  [[ -r "$file" ]] || return 0
  sed -n 's/.*"encryptionKey"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$file" | head -n1 || true
}

_n8n_config_encryption_key() {
  local cid="$1" volume="$2" image running mountpoint
  if [[ -n "$cid" ]]; then
    running="$(docker inspect -f '{{.State.Running}}' "$cid" 2>/dev/null || true)"
  fi
  if [[ -n "${cid:-}" && "$running" == "true" ]]; then
    docker exec "$cid" node -p \
      "const fs=require('fs'); const p='/home/node/.n8n/config'; fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p,'utf8')).encryptionKey || '') : ''" \
      2>/dev/null || true
    return 0
  fi

  [[ -n "$volume" ]] || return 0
  mountpoint="$(docker volume inspect -f '{{.Mountpoint}}' "$volume" 2>/dev/null || true)"
  if [[ -n "$mountpoint" && -f "$mountpoint/config" ]]; then
    _extract_n8n_encryption_key_from_file "$mountpoint/config"
    return 0
  fi

  if [[ -n "${cid:-}" ]]; then
    image="$(docker inspect -f '{{.Config.Image}}' "$cid" 2>/dev/null || true)"
  fi
  # Fallback und Zweitversuch nur mit dem digest-gepinnten Alpine-Helfer.
  image="${image:-${TAXTRONIK_ALPINE_BACKUP_IMAGE:-$ALPINE_BACKUP_IMAGE_DEFAULT}}"
  docker run --rm --entrypoint node -v "$volume:/data:ro" "$image" -p \
    "const fs=require('fs'); const p='/data/config'; fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p,'utf8')).encryptionKey || '') : ''" \
    2>/dev/null || \
  docker run --rm -v "$volume:/data:ro" "${TAXTRONIK_ALPINE_BACKUP_IMAGE:-$ALPINE_BACKUP_IMAGE_DEFAULT}" sh -c \
    "test -f /data/config && sed -n 's/.*\"encryptionKey\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p' /data/config | head -n1" \
    2>/dev/null || true
}

reconcile_n8n_encryption_key_from_volume() {
  command -v docker >/dev/null 2>&1 || return 0
  [[ -f "$ENVFILE" ]] || return 0

  local cid volume volume_key env_key
  cid="$(_n8n_container_id)"
  volume="$(_n8n_data_volume "$cid")"
  [[ -n "$volume" ]] || return 0

  volume_key="$(_n8n_config_encryption_key "$cid" "$volume" | tr -d '\r\n')"
  [[ -n "$volume_key" ]] || return 0

  env_key="$(get_env N8N_ENCRYPTION_KEY)"
  if [[ -z "$env_key" ]]; then
    info "N8N_ENCRYPTION_KEY aus vorhandenem n8n-Volume uebernommen (${volume})."
    set_env N8N_ENCRYPTION_KEY "$volume_key"
    export N8N_ENCRYPTION_KEY="$volume_key"
  elif [[ "$env_key" != "$volume_key" ]]; then
    warn "N8N_ENCRYPTION_KEY in .env passt nicht zum vorhandenen n8n-Volume (${volume}); .env wird auf den Volume-Key korrigiert."
    set_env N8N_ENCRYPTION_KEY "$volume_key"
    export N8N_ENCRYPTION_KEY="$volume_key"
  fi
}
