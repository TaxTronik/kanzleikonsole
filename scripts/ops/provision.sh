#!/usr/bin/env bash
# =============================================================================
# Host-Provisionierung und Erstinstallation — Teil der Operator-CLI (./taxtronik).
#
# 1-Klick-Installation (Basispakete, Docker, Node), Leerhost-Gate,
# Install-Pending-Marker, Initialsetup (./taxtronik config) sowie Tenant-/
# Admin- und n8n-Provisionierung.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

node_version_supported() {
  command -v node >/dev/null 2>&1 || return 1
  local version major minor patch
  version="$(node --version 2>/dev/null)"; version="${version#v}"
  IFS=. read -r major minor patch <<<"$version"
  [[ "$major" == "24" && "$minor" =~ ^[0-9]+$ && "$patch" =~ ^[0-9]+$ ]] || return 1
  (( 10#$minor > 11 || (10#$minor == 11 && 10#$patch >= 0) ))
}

docker_cli_available() { command -v docker >/dev/null 2>&1; }

require_root_for_one_click() {
  [[ "$(id -u)" == "0" ]] || \
    die "Der bestaetigte 1-Klick-Pfad muss als root laufen, um Host-Pakete sicher zu installieren."
}

# ssh-keygen (openssh-client) prueft die SSH-Signaturen von Source-Updates
# ausserhalb von Produktion (S-04); Produktion aktualisiert nur den
# Release-Kanal. Der 1-Klick-Pfad unterstuetzt nur Debian/Ubuntu (apt); dort
# heisst das Paket auf beiden openssh-client.
install_one_click_base_packages() {
  local missing=() cmd
  for cmd in curl git tar xz sha256sum getent ss openssl flock ssh-keygen; do
    command -v "$cmd" >/dev/null 2>&1 || missing+=("$cmd")
  done
  (( ${#missing[@]} > 0 )) || return 0
  command -v apt-get >/dev/null 2>&1 || \
    die "1-Klick kann fehlende Basispakete nur auf Debian/Ubuntu per apt installieren (fehlt: ${missing[*]})."
  info "Fehlende Host-Basispakete installieren: ${missing[*]}"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y \
    ca-certificates curl git tar xz-utils coreutils libc-bin iproute2 openssl util-linux \
    openssh-client
}

configure_official_docker_apt_repository() {
  [[ -r /etc/os-release ]] || die "1-Klick kann das Betriebssystem nicht erkennen."
  local os_id="" codename="" arch="" key_tmp="" sources=""
  # shellcheck disable=SC1091
  . /etc/os-release
  os_id="${ID:-}"; codename="${VERSION_CODENAME:-${UBUNTU_CODENAME:-}}"
  [[ "$os_id" == "ubuntu" || "$os_id" == "debian" ]] || \
    die "Automatische Docker-Installation ist nur fuer Debian/Ubuntu freigegeben (erkannt: ${os_id:-unbekannt})."
  [[ "$codename" =~ ^[a-z0-9._-]+$ ]] || die "Ungueltiger Debian/Ubuntu-Codename: $codename"
  arch="$(dpkg --print-architecture)"
  [[ "$arch" =~ ^[a-z0-9]+$ ]] || die "Ungueltige dpkg-Architektur: $arch"

  install -d -m 0755 /etc/apt/keyrings
  key_tmp="$(mktemp /etc/apt/keyrings/docker.asc.tmp.XXXXXX)"
  curl --proto '=https' --tlsv1.2 --retry 3 --fail --silent --show-error \
    --connect-timeout 10 --max-time 60 \
    "https://download.docker.com/linux/${os_id}/gpg" --output "$key_tmp" || {
      rm -f -- "$key_tmp"
      die "Offizieller Docker-Repository-Key konnte nicht geladen werden."
    }
  chmod 0644 "$key_tmp"
  mv -f -- "$key_tmp" /etc/apt/keyrings/docker.asc

  sources="$(
    printf 'Types: deb\n'
    printf 'URIs: https://download.docker.com/linux/%s\n' "$os_id"
    printf 'Suites: %s\n' "$codename"
    printf 'Components: stable\n'
    printf 'Architectures: %s\n' "$arch"
    printf 'Signed-By: /etc/apt/keyrings/docker.asc\n'
  )"
  datei_ersetzen /etc/apt/sources.list.d/docker.sources "$sources"$'\n' 0644 || \
    die "Docker-Paketquelle konnte nicht geschrieben werden."
}

start_docker_daemon() {
  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable --now docker
  elif command -v service >/dev/null 2>&1; then
    service docker start
  else
    die "Docker wurde installiert, aber weder systemctl noch service ist verfuegbar."
  fi
}

docker_one_click_toolchain_ready() {
  docker_cli_available && \
    docker info >/dev/null 2>&1 && \
    docker compose version >/dev/null 2>&1 && \
    docker buildx version >/dev/null 2>&1 && \
    docker buildx build --help 2>/dev/null | grep -Fq -- '--resource'
}

remove_conflicting_docker_packages_on_blank_host() {
  local installed=() package status
  for package in docker.io docker-compose docker-compose-v2 docker-doc podman-docker containerd runc; do
    status="$(dpkg-query -W -f='${db:Status-Abbrev}' "$package" 2>/dev/null || true)"
    [[ "$status" == "ii " ]] && installed+=("$package")
  done
  (( ${#installed[@]} == 0 )) || {
    info "Unvollstaendige Distribution-Docker-Pakete auf leerem Host ersetzen: ${installed[*]}"
    DEBIAN_FRONTEND=noninteractive apt-get remove -y "${installed[@]}"
  }
}

install_one_click_docker() {
  docker_one_click_toolchain_ready && return 0
  info "Docker Engine + Buildx + Compose aus dem offiziellen Docker-Repository installieren"
  configure_official_docker_apt_repository
  apt-get update
  remove_conflicting_docker_packages_on_blank_host
  DEBIAN_FRONTEND=noninteractive apt-get install -y \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  start_docker_daemon
  docker_one_click_toolchain_ready || \
    die "Docker ist installiert, aber Daemon, Compose v2, Buildx oder sicherer --resource-Buildvertrag fehlt."
}

managed_node_install_path() { printf '/opt/taxtronik/runtime/node-v%s' "$HOST_NODE_VERSION"; }

install_one_click_node() {
  if node_version_supported; then return 0; fi
  local arch="" platform="" checksum="" archive="" staging="" destination=""
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64)
      platform="x64"; checksum="$HOST_NODE_LINUX_X64_SHA256" ;;
    aarch64|arm64)
      platform="arm64"; checksum="$HOST_NODE_LINUX_ARM64_SHA256" ;;
    *) die "Node-$HOST_NODE_VERSION-Autoinstall unterstuetzt diese Architektur nicht: $arch" ;;
  esac
  archive="$(mktemp "/tmp/node-v${HOST_NODE_VERSION}.XXXXXX.tar.xz")"
  staging="$(mktemp -d "/tmp/node-v${HOST_NODE_VERSION}.XXXXXX")"
  destination="$(managed_node_install_path)"
  info "Offizielles Node.js v$HOST_NODE_VERSION fuer linux-$platform laden und SHA-256 pruefen"
  if ! curl --proto '=https' --tlsv1.2 --retry 3 --fail --silent --show-error \
      --connect-timeout 10 --speed-limit 1024 --speed-time 30 \
      "https://nodejs.org/download/release/v${HOST_NODE_VERSION}/node-v${HOST_NODE_VERSION}-linux-${platform}.tar.xz" \
      --output "$archive"; then
    rm -f -- "$archive"; rmdir "$staging" 2>/dev/null || true
    die "Node.js-Archiv konnte nicht geladen werden."
  fi
  if ! printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status; then
    rm -f -- "$archive"; rmdir "$staging" 2>/dev/null || true
    die "SHA-256-Pruefung des Node.js-Archivs ist fehlgeschlagen."
  fi
  tar -xJf "$archive" --strip-components=1 -C "$staging" || {
    rm -f -- "$archive"
    die "Node.js-Archiv konnte nicht entpackt werden."
  }
  rm -f -- "$archive"
  "$staging/bin/node" --version | grep -Fxq "v$HOST_NODE_VERSION" || \
    die "Entpackte Node.js-Laufzeit hat nicht die erwartete Version."
  install -d -m 0755 /opt/taxtronik/runtime /usr/local/bin
  if [[ -e "$destination" ]]; then
    [[ -x "$destination/bin/node" && "$("$destination/bin/node" --version)" == "v$HOST_NODE_VERSION" ]] || \
      die "Vorhandenes verwaltetes Node-Ziel ist ungueltig: $destination"
    rm -rf -- "$staging"
  else
    mv -- "$staging" "$destination"
  fi
  # Nur node: Die Operator-CLI prueft damit Manifeste und .env, ohne npm-Pakete.
  local link="/usr/local/bin/node"
  [[ ! -e "$link" || -L "$link" ]] || \
    die "$link ist eine fremd verwaltete Datei; automatische Ueberschreibung wird verweigert."
  ln -sfn -- "$destination/bin/node" "$link"
  export PATH="/usr/local/bin:$PATH"
  hash -r
  node_version_supported || die "Node.js v$HOST_NODE_VERSION ist nach Installation nicht aktiv."
}

install_one_click_host_requirements() {
  require_root_for_one_click
  install_one_click_base_packages
  install_one_click_docker
  install_one_click_node
  require_cmd git; require_cmd curl; require_cmd ssh-keygen
}

one_click_public_ports_in_use() {
  if command -v ss >/dev/null 2>&1; then
    ss -H -ltn 'sport = :80' 2>/dev/null | grep -q . || \
      ss -H -ltn 'sport = :443' 2>/dev/null | grep -q .
  else
    awk '$4 == "0A" && ($2 ~ /:0050$/ || $2 ~ /:01BB$/) { found=1 } END { exit !found }' \
      /proc/net/tcp /proc/net/tcp6 2>/dev/null
  fi
}

one_click_traefik_owns_public_ports() {
  [[ "$(docker inspect --format '{{.State.Running}}' taxtronik-traefik 2>/dev/null || true)" == "true" ]] || return 1
  docker port taxtronik-traefik 80/tcp 2>/dev/null | grep -Eq '(^|:)80$' && \
    docker port taxtronik-traefik 443/tcp 2>/dev/null | grep -Eq '(^|:)443$'
}

one_click_has_only_owned_containers() {
  local containers="$1" expected_project id name project
  [[ -n "$containers" ]] || return 1
  expected_project="$(_compose_project_name)"
  while IFS= read -r id; do
    [[ -n "$id" ]] || continue
    name="$(docker inspect --format '{{.Name}}' "$id" 2>/dev/null || true)"
    name="${name#/}"
    case "$name" in
      taxtronik-postgres|taxtronik-redis|taxtronik-redis-portal|taxtronik-seaweedfs|taxtronik-seaweedfs-init|taxtronik-clamav|\
      taxtronik-app|taxtronik-portal|taxtronik-backup-dir-init|taxtronik-worker|taxtronik-lesedienst|taxtronik-migrate|taxtronik-n8n|taxtronik-n8n-runner|\
      taxtronik-risk-layer|taxtronik-eric-bridge|taxtronik-traefik) ;;
      *) return 1 ;;
    esac
    project="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$id" 2>/dev/null || true)"
    [[ "$project" == "$expected_project" ]] || return 1
  done <<<"$containers"
}

initial_install_pending_is_valid() {
  [[ -f "$INSTALL_PENDING" ]] && grep -Fxq 'method=traefik' "$INSTALL_PENDING" 2>/dev/null
}

one_click_partial_install_can_resume() {
  [[ -f "$ENVFILE" && ! -e "$STATE" ]] || return 1
  # Neue Installationen tragen ab der ausdruecklichen Leerhost-Bestaetigung
  # einen Marker. Damit duerfen auch spaetere, von den eigentlichen
  # Recovery-Gates geschuetzte Deploy-Phasen fortgesetzt werden. Fuer einen
  # Legacy-Abbruch ohne Marker bleibt der Nachweis absichtlich enger.
  if ! initial_install_pending_is_valid; then
    [[ ! -e "$MIGRATION_PENDING" && ! -e "$DB_RESTORE_AUTHORIZATION" ]] || return 1
  fi
  docker_cli_available || return 1
  local containers
  containers="$(docker ps -aq 2>/dev/null)" || return 1
  one_click_has_only_owned_containers "$containers" || return 1
  if one_click_public_ports_in_use; then
    one_click_traefik_owns_public_ports || return 1
  fi
}

mark_initial_install_pending() {
  [[ "$(deployment_method)" == "traefik" ]] || return 0
  initial_install_pending_is_valid && return 0
  local inhalt
  inhalt="$(
    printf 'method=traefik\n'
    printf 'created_at=%s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  )"
  datei_ersetzen "$INSTALL_PENDING" "$inhalt"$'\n' || die "Installationsmarker konnte nicht geschrieben werden."
}

ensure_bootstrap_host_requirements() {
  local method
  method="$(deployment_method)" || die "DEPLOYMENT_METHOD muss standard oder traefik sein."
  if [[ "$method" == "traefik" ]]; then
    if [[ -f "$STATE" ]]; then
      require_cmd docker; require_cmd node; require_cmd git; require_cmd curl
      node_version_supported || die "Bestehender 1-Klick-Host braucht Node.js >=24.11.0 <25."
      docker info >/dev/null 2>&1 || die "Docker-Daemon ist nicht erreichbar."
      docker compose version >/dev/null 2>&1 || die "Docker Compose v2 fehlt."
      return 0
    fi
    if one_click_partial_install_can_resume; then
      info "Unterbrochenes eigenes 1-Klick-Deployment erkannt - vorhandene TaxTronik-Container werden sicher weiterverwendet."
      mark_initial_install_pending
      install_one_click_host_requirements
      return 0
    fi
    assert_blank_host_for_traefik
    install_one_click_host_requirements
  else
    require_cmd docker; require_cmd node; require_cmd git; require_cmd curl
    node_version_supported || \
      die "Standard-Setup braucht Node.js >=24.11.0 <25; Host-Pakete bleiben in diesem Modus Betreiberaufgabe."
    docker info >/dev/null 2>&1 || die "Docker-Daemon ist nicht erreichbar."
    docker compose version >/dev/null 2>&1 || die "Docker Compose v2 fehlt."
  fi
}

valid_http_url() {
  local value="${1:-}"
  [[ "$value" =~ ^https?://[^[:space:]/]+(:[0-9]+)?(/[^[:space:]]*)?$ ]]
}

assert_blank_host_for_traefik() {
  [[ "$(uname -s 2>/dev/null || true)" == "Linux" ]] || \
    die "Der 1-Klick-Traefik-Pfad ist nur fuer einen frischen Linux-Host freigegeben."
  [[ ! -e "$STATE" && ! -e "$MIGRATION_PENDING" && ! -e "$DB_RESTORE_AUTHORIZATION" ]] || \
    die "1-Klick verweigert: Auf diesem Checkout existiert bereits Installations-/Recovery-State. Standardmethode verwenden."
  local containers="" docker_data_root="${TAXTRONIK_DOCKER_DATA_ROOT:-/var/lib/docker}"
  if docker_cli_available; then
    if ! containers="$(docker ps -aq 2>/dev/null)"; then
      die "1-Klick verweigert: Docker ist installiert, aber der Daemon nicht erreichbar; Maschinenleerheit kann nicht sicher geprueft werden."
    fi
    [[ -z "$containers" ]] || \
      die "1-Klick verweigert: Docker enthaelt bereits Container. Dieser Pfad ist nur fuer eine komplett leere Maschine; Standardmethode verwenden."
  elif [[ -d "$docker_data_root" && -n "$(find "$docker_data_root" -mindepth 1 -print -quit 2>/dev/null)" ]]; then
    die "1-Klick verweigert: $docker_data_root enthaelt bereits Docker-Daten, obwohl die Docker-CLI fehlt."
  fi
  if one_click_public_ports_in_use; then
    die "1-Klick verweigert: Port 80 oder 443 ist bereits belegt. Standardmethode mit vorhandenem Reverse-Proxy verwenden."
  fi
}

confirm_initial_setup_plan() {
  local phrase="$1" input=""
  read -rp "Zum Anwenden exakt '$phrase' eingeben: " input || true
  [[ "$input" == "$phrase" ]]
}

# Node liest und schreibt die .env (betrieb.mts) und muss deshalb vor allem
# anderen da sein. $1: Deployment-Weg des Assistenten. Ohne ihn steht der Weg in
# der .env, die ohne Node noch nicht lesbar ist; dort zaehlt nur diese eine Zeile.
ensure_node_for_env() {
  local weg="${1:-}"
  if node_version_supported; then return 0; fi
  if [[ -z "$weg" ]] && grep -Eqs '^DEPLOYMENT_METHOD="?traefik"?[[:space:]]*$' "$ENVFILE"; then weg=traefik; fi
  [[ "$weg" == "traefik" && ! -f "$STATE" ]] || \
    die "./taxtronik braucht Node.js >=24.11.0 <25; Host-Pakete bleiben ausserhalb der 1-Klick-Erstinstallation Betreiberaufgabe."
  require_root_for_one_click
  one_click_partial_install_can_resume || assert_blank_host_for_traefik
  install_one_click_base_packages
  install_one_click_node
}

apply_initial_setup_plan() {
  [[ ! -e "$ENVFILE" ]] || die "Initialplan darf eine vorhandene .env nicht ueberschreiben."
  ensure_node_for_env "${_SETUP_METHOD:-}"
  env_neu_anlegen write_initial_setup_plan
  mark_initial_install_pending

  export TENANT_NAME="$_SETUP_TENANT_NAME"
  export ADMIN_EMAIL="$_SETUP_ADMIN_EMAIL"
}

# Laeuft in der Subshell von env_neu_anlegen; ENVFILE ist deren Zwischendatei.
write_initial_setup_plan() {
  local -a werte
  werte=(
    DEPLOYMENT_METHOD "$_SETUP_METHOD"
    TAXTRONIK_DEPLOY_CHANNEL "$_SETUP_DEPLOY_CHANNEL"
    TAXTRONIK_IMAGE_PREFIX "$_SETUP_IMAGE_PREFIX"
    TAXTRONIK_VERSION "$_SETUP_RELEASE_VERSION"
  )
  if [[ "$_SETUP_DEPLOY_CHANNEL" == "release" ]]; then
    werte+=(
      UPDATE_MANIFEST_URL "$TAXTRONIK_UPDATE_MANIFEST_URL_DEFAULT"
      UPDATE_PUBLIC_KEY "$TAXTRONIK_UPDATE_PUBLIC_KEY_DEFAULT"
    )
  fi
  werte+=(
    NEXTAUTH_URL "https://${_SETUP_STAFF_HOST}"
    PORTAL_PUBLIC_URL "https://${_SETUP_PORTAL_HOST}"
    N8N_HOST "$_SETUP_N8N_HOST"
    N8N_WEBHOOK_URL "https://${_SETUP_N8N_HOST}/"
    N8N_PROXY_HOPS 1
    STAFF_COOKIE_DOMAIN "$_SETUP_STAFF_HOST"
    PORTAL_COOKIE_DOMAIN "$_SETUP_PORTAL_HOST"
    NEXTAUTH_TRUST_HOST true
  )
  if [[ "$_SETUP_METHOD" == "traefik" ]]; then
    # Das verwaltete Traefik setzt X-Forwarded-For selbst (ein Hop).
    werte+=(
      TRUST_PROXY_REQUIRED true
      TRUST_PROXY_HOPS 1
      TRAEFIK_ACME_EMAIL "$_SETUP_ACME_EMAIL"
    )
  else
    # Antwort aus configure_setup_client_ip_trust; ohne Zusage bleibt der
    # sichere Default ohne Client-IP.
    werte+=(
      TRUST_PROXY_REQUIRED "${_SETUP_TRUST_PROXY_REQUIRED:-false}"
      TRUST_PROXY_HOPS "${_SETUP_TRUST_PROXY_HOPS:-1}"
      TRAEFIK_ACME_EMAIL ""
    )
  fi
  werte+=(
    SMTP_HOST "$_SETUP_SMTP_HOST"
    SMTP_PORT "$_SETUP_SMTP_PORT"
    SMTP_FROM "$_SETUP_SMTP_FROM"
    SMTP_USER "$_SETUP_SMTP_USER"
    SMTP_PASSWORD "$_SETUP_SMTP_PASSWORD"
    SIGNAL_DEPLOYMENT "$_SETUP_SIGNAL_MODE"
    SIGNAL_DEPLOY_CHANNEL "$_SETUP_SIGNAL_CHANNEL"
    SIGNAL_IMAGE "$_SETUP_SIGNAL_IMAGE"
    SIGNAL_GIT_URL "$_SETUP_SIGNAL_GIT_URL"
    SIGNAL_GIT_REF "$_SETUP_SIGNAL_GIT_REF"
    SIGNAL_GIT_DIR "$_SETUP_SIGNAL_GIT_DIR"
    RISK_LAYER_URL "$_SETUP_SIGNAL_URL"
    RISK_LAYER_TOKEN "$_SETUP_SIGNAL_TOKEN"
    RISK_LAYER_OPERATOR_TOKEN "$_SETUP_SIGNAL_OPERATOR_TOKEN"
  )
  if [[ "$_SETUP_SIGNAL_MODE" == "managed" ]]; then
    werte+=(
      SIGNAL_LLM_DIR "$ROOT/.taxtronik/signal-llm"
      RISK_LAYER_LLM_BACKEND cpu
      RISK_LAYER_LLM_TIMEOUT "$SIGNAL_MANAGED_LLM_TIMEOUT_DEFAULT"
    )
  else
    werte+=(
      SIGNAL_LLM_DIR ""
      RISK_LAYER_LLM_BACKEND auto
      RISK_LAYER_LLM_TIMEOUT ""
    )
  fi
  werte+=(
    TENANT_NAME "$_SETUP_TENANT_NAME"
    ADMIN_EMAIL "$_SETUP_ADMIN_EMAIL"
    # Ohne Antwort (aeltere Aufrufer) bleibt das Tax-CMS deaktiviert.
    TCMS_DEPLOYMENT "${_SETUP_TCMS_MODE:-disabled}"
  )
  set_env "${werte[@]}"
  if [[ "${_SETUP_TCMS_MODE:-disabled}" == "external" ]]; then
    set_env TCMS_URL "$_SETUP_TCMS_URL" TCMS_SERVICE_TOKEN "$_SETUP_TCMS_TOKEN"
    # Ausdrueckliche Einrichtung wie `tcms setup external`; deploy selbst legt
    # nie ein Paar an. Zuletzt, damit der oeffentliche Teil erst erscheint, wenn
    # alles andere geschrieben ist.
    tcms_external_keypair_anlegen
    dienst_portal_sichern tcms
    dienst_print_eintraege tcms
  fi
}

# Tax-CMS im Initialsetup (TCMS Stufe 2), Frage analog Signal. Standard ist
# deaktiviert: Ein verwaltetes Tax-CMS braucht im Release-Kanal ein im
# signierten Stand verankertes TCMS-Release. Hier werden nur Modus sowie fuer
# extern URL und Dienst-Token erfragt. Geheimnisse fuer managed erzeugt danach
# prepare_env_interactive (configure_tcms_for_env), das eigene Schluesselpaar
# fuer extern apply_initial_setup_plan.
configure_setup_tcms() {
  local choice=""
  printf '\nTax-CMS einrichten?\n'
  printf '  1) Deaktiviert lassen (Standard; spaeter ./taxtronik tcms setup)\n'
  printf '  2) Mit TaxTronik verwalten (eigene Datenbank, interne Netze)\n'
  printf '  3) Externes Tax-CMS anbinden (HTTPS)\n'
  read -rp 'Auswahl [1]: ' choice || true
  case "${choice:-1}" in
    1|disabled) _SETUP_TCMS_MODE="disabled" ;;
    2|managed)
      _SETUP_TCMS_MODE="managed"
      [[ "$_SETUP_DEPLOY_CHANNEL" != "release" ]] || \
        printf 'Hinweis: Der gewaehlte Release muss ein TCMS-Release verankern, sonst bricht deploy vor jeder Migration ab.\n'
      ;;
    3|external)
      _SETUP_TCMS_MODE="external"
      while :; do
        read -rp 'URL des externen Tax-CMS (https://...): ' _SETUP_TCMS_URL || true
        tcms_valid_external_url "$_SETUP_TCMS_URL" && break
        warn "TCMS-URL muss HTTPS ohne Zugangsdaten sein."
      done
      read -rsp 'Dienst-Token des externen Tax-CMS (wird nicht angezeigt): ' _SETUP_TCMS_TOKEN || true
      printf '\n'
      tcms_valid_token "$_SETUP_TCMS_TOKEN" || die "Dienst-Token fehlt oder ist ungueltig (32-512 Zeichen, kein Platzhalter)."
      _SETUP_TCMS_URL="${_SETUP_TCMS_URL%/}"
      ;;
    *) die "Ungueltige Tax-CMS-Auswahl: $choice" ;;
  esac
}

# B3: Vertrauen in X-Forwarded-For im Initialsetup festlegen. Verwaltetes
# Traefik setzt den Header selbst (true, ein Hop). Beim Standardweg entscheidet
# der Betreiber: Nur wenn JEDER Request ueber den eigenen Reverse-Proxy kommt
# und dieser X-Forwarded-For setzt, darf die App die Client-IP daraus lesen.
# deploy/update pruefen die Zusage danach ueber den oeffentlichen Pfad
# (smoke_client_ip). Liest die Antworten von stdin; den TTY-Zwang hat der
# Aufrufer (configure_initial_deployment_interactive).
configure_setup_client_ip_trust() {
  local answer="" hops=""
  _SETUP_TRUST_PROXY_REQUIRED="false"
  _SETUP_TRUST_PROXY_HOPS="1"
  if [[ "$_SETUP_METHOD" == "traefik" ]]; then
    _SETUP_TRUST_PROXY_REQUIRED="true"
    return 0
  fi
  printf '\nClient-IP fuer Login-Limits, Kontosperren und Audit-Eintraege:\n'
  printf 'Erreicht JEDER Request die App nur ueber Ihren Reverse-Proxy, und setzt dieser\n'
  printf 'X-Forwarded-For (ueberschreibt oder haengt seine Gegenstelle an, wie das\n'
  printf 'nginx-Beispiel in infra/nginx)? Ohne diese Zusage sieht die App keine Client-IP.\n'
  read -rp 'Reverse-Proxy setzt X-Forwarded-For? [j/N]: ' answer || true
  case "${answer,,}" in
    j|ja|y|yes) ;;
    *) return 0 ;;
  esac
  while :; do
    read -rp 'Proxy-Hops vor der App, die X-Forwarded-For setzen (1 = nur Ihr Proxy, 2 = z. B. CDN + Proxy) [1]: ' hops || \
      die "Initialsetup ohne Angabe der Proxy-Hops abgebrochen."
    hops="${hops:-1}"
    [[ "$hops" =~ ^[1-9]$ ]] && break
    warn "Bitte eine ganze Zahl von 1 bis 9 angeben."
  done
  _SETUP_TRUST_PROXY_REQUIRED="true"
  _SETUP_TRUST_PROXY_HOPS="$hops"
}

configure_initial_deployment_interactive() {
  [[ ! -f "$ENVFILE" && -t 0 ]] || return 0
  [[ ! -e "$STATE" ]] || \
    die ".env fehlt, aber Installations-State ist vorhanden. Nicht als Erstinstallation ueberschreiben; .env aus dem Backup wiederherstellen."

  local choice="" input="" phrase=""
  _SETUP_METHOD="standard"
  _SETUP_TRUST_PROXY_REQUIRED="false"
  _SETUP_TRUST_PROXY_HOPS="1"
  _SETUP_DEPLOY_CHANNEL="source"
  _SETUP_IMAGE_PREFIX="taxtronik"
  _SETUP_RELEASE_VERSION=""
  _SETUP_STAFF_HOST=""
  _SETUP_PORTAL_HOST=""
  _SETUP_N8N_HOST=""
  _SETUP_ACME_EMAIL=""
  _SETUP_SMTP_HOST=""
  _SETUP_SMTP_PORT="587"
  _SETUP_SMTP_FROM=""
  _SETUP_SMTP_USER=""
  _SETUP_SMTP_PASSWORD=""
  _SETUP_SIGNAL_MODE="managed"
  _SETUP_SIGNAL_CHANNEL="source"
  _SETUP_SIGNAL_IMAGE=""
  _SETUP_SIGNAL_GIT_URL="$SIGNAL_GIT_URL_DEFAULT"
  _SETUP_SIGNAL_GIT_REF="$SIGNAL_GIT_REF_DEFAULT"
  _SETUP_SIGNAL_GIT_DIR="$(dirname "$ROOT")/signal"
  _SETUP_SIGNAL_URL=""
  _SETUP_SIGNAL_TOKEN=""
  _SETUP_SIGNAL_OPERATOR_TOKEN=""
  _SETUP_TCMS_MODE="disabled"
  _SETUP_TCMS_URL=""
  _SETUP_TCMS_TOKEN=""
  _SETUP_TENANT_NAME="Kanzlei"
  _SETUP_ADMIN_EMAIL=""

  printf '\nInitialsetup: Wie soll TaxTronik veroeffentlicht werden?\n'
  printf '  1) Standard (empfohlen fuer bestehende/verwaltete Server)\n'
  printf '     App nur auf 127.0.0.1; vorhandenen nginx/Caddy/Traefik selbst anbinden.\n'
  printf '  2) 1-Klick mit verwaltetem Traefik + Let\x27s Encrypt\n'
  printf '     NUR fuer eine komplett leere Linux-/Docker-Maschine.\n'
  read -rp 'Auswahl [1]: ' choice || true
  case "${choice:-1}" in
    1|standard)
      _SETUP_METHOD="standard"
      # Vor allen weiteren Fragen: Ohne Node liesse sich keine Antwort speichern.
      ensure_node_for_env standard
      ;;
    2|traefik)
      _SETUP_METHOD="traefik"
      printf '\nACHTUNG: Der 1-Klick-Pfad beansprucht exklusiv Ports 80/443 und startet\n'
      printf 'einen eigenen Traefik. Er ist NICHT fuer Maschinen mit vorhandenen\n'
      printf 'Containern, Webservern, Reverse-Proxys oder TaxTronik-Daten gedacht.\n'
      printf 'Host-/Provider-Firewall und DNS bleiben Verantwortung des Betreibers.\n\n'
      assert_blank_host_for_traefik
      ;;
    *) die "Ungueltige Deployment-Auswahl: $choice" ;;
  esac
  configure_setup_client_ip_trust

  # Produktion nur ueber den Release-Kanal (S-04, Entscheidung C): deploy und
  # update verweigern dort den Source-Kanal, also wird er gar nicht angeboten.
  if operator_is_production; then
    printf '\nTaxTronik-Stand: Produktion wird nur aus einem veroeffentlichten Release\n'
    printf 'installiert (signiertes Update-Manifest, CI-gepruefte Registry-Images).\n'
    choice="release"
  else
    printf '\nWelcher TaxTronik-Stand soll installiert werden?\n'
    printf '  1) Aktueller Git-Stand (empfohlen fuer Entwicklung/Vorabstaende)\n'
    printf '     Baut den ausgecheckten Commit lokal; keine Versionsangabe noetig.\n'
    printf '  2) Veroeffentlichtes Release\n'
    printf '     Zieht signierte Registry-Images; nur waehlen, wenn ein Release vorliegt.\n'
    read -rp 'Auswahl [1]: ' choice || true
  fi
  case "${choice:-1}" in
    1|source)
      _SETUP_DEPLOY_CHANNEL="source"
      _SETUP_IMAGE_PREFIX="taxtronik"
      _SETUP_RELEASE_VERSION="$(source_version_for_checkout)"
      ;;
    2|release)
      _SETUP_DEPLOY_CHANNEL="release"
      _SETUP_IMAGE_PREFIX="$TAXTRONIK_RELEASE_IMAGE_PREFIX_DEFAULT"
      while :; do
        read -rp 'Veroeffentlichte Release-Version (SemVer X.Y.Z): ' input || true
        _SETUP_RELEASE_VERSION="$input"
        [[ "$_SETUP_RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && break
        warn "Bitte den exakten Tag eines veroeffentlichten Releases eingeben, z. B. 0.2.1."
      done
      ;;
    *) die "Ungueltige Bezugsweg-Auswahl: $choice" ;;
  esac

  while :; do
    read -rp 'Kanzlei-/Mitarbeiterportal (vollstaendige Domain, z. B. kanzlei.taxtronik.de): ' _SETUP_STAFF_HOST || true
    _SETUP_STAFF_HOST="${_SETUP_STAFF_HOST,,}"
    valid_public_fqdn "$_SETUP_STAFF_HOST" && break
    warn "Domain des Kanzlei-/Mitarbeiterportals ist ungueltig."
  done
  while :; do
    read -rp 'Mandantenportal (vollstaendige Domain, z. B. mandanten.taxtronik.de): ' _SETUP_PORTAL_HOST || true
    _SETUP_PORTAL_HOST="${_SETUP_PORTAL_HOST,,}"
    if valid_public_fqdn "$_SETUP_PORTAL_HOST" && [[ "$_SETUP_PORTAL_HOST" != "$_SETUP_STAFF_HOST" ]]; then break; fi
    warn "Mandantenportal-Domain muss gueltig und vom Kanzleiportal verschieden sein."
  done
  while :; do
    read -rp 'n8n-Administration (vollstaendige Domain, z. B. n8n.taxtronik.de): ' _SETUP_N8N_HOST || true
    _SETUP_N8N_HOST="${_SETUP_N8N_HOST,,}"
    if valid_public_fqdn "$_SETUP_N8N_HOST" && \
       [[ "$_SETUP_N8N_HOST" != "$_SETUP_STAFF_HOST" && "$_SETUP_N8N_HOST" != "$_SETUP_PORTAL_HOST" ]]; then break; fi
    warn "n8n-Domain muss gueltig und von beiden Portalen verschieden sein."
  done

  while :; do
    read -rp 'Admin-E-Mail: ' _SETUP_ADMIN_EMAIL || true
    valid_setup_email "$_SETUP_ADMIN_EMAIL" && break
    warn "Admin-E-Mail ist ungueltig."
  done
  read -rp 'Kanzlei-Name [Kanzlei]: ' input || true
  _SETUP_TENANT_NAME="${input:-Kanzlei}"
  [[ -n "${_SETUP_TENANT_NAME//[[:space:]]/}" ]] || die "Kanzlei-Name darf nicht leer sein."

  if [[ "$_SETUP_METHOD" == "traefik" ]]; then
    while :; do
      read -rp "Let's-Encrypt-E-Mail [${_SETUP_ADMIN_EMAIL}]: " input || true
      _SETUP_ACME_EMAIL="${input:-$_SETUP_ADMIN_EMAIL}"
      valid_setup_email "$_SETUP_ACME_EMAIL" && break
      warn "ACME-E-Mail ist ungueltig."
    done
  fi

  while :; do
    read -rp 'SMTP-Host (z. B. smtp.example.de): ' _SETUP_SMTP_HOST || true
    [[ -n "${_SETUP_SMTP_HOST//[[:space:]]/}" ]] && break
    warn "SMTP-Host darf nicht leer sein."
  done
  read -rp 'SMTP-Port [587]: ' input || true
  _SETUP_SMTP_PORT="${input:-587}"
  # shellcheck disable=SC2015 # gewollt: die, sobald eine der beiden Pruefungen scheitert
  [[ "$_SETUP_SMTP_PORT" =~ ^[0-9]+$ ]] && (( 10#$_SETUP_SMTP_PORT >= 1 && 10#$_SETUP_SMTP_PORT <= 65535 )) || \
    die "SMTP-Port muss zwischen 1 und 65535 liegen."
  while :; do
    read -rp 'SMTP-Absender (z. B. TaxTronik <noreply@example.de>): ' _SETUP_SMTP_FROM || true
    [[ -n "${_SETUP_SMTP_FROM//[[:space:]]/}" ]] && break
    warn "SMTP-Absender darf nicht leer sein."
  done
  read -rp 'SMTP-Benutzer (optional): ' _SETUP_SMTP_USER || true
  if [[ -n "$_SETUP_SMTP_USER" ]]; then
    read -rsp 'SMTP-Passwort: ' _SETUP_SMTP_PASSWORD || true
    printf '\n'
    [[ -n "$_SETUP_SMTP_PASSWORD" ]] || die "SMTP-Passwort fehlt trotz gesetztem Benutzer."
  fi

  printf '\nSignal einrichten?\n'
  printf '  1) Mit TaxTronik verwalten - Docker (empfohlen)\n'
  printf '  2) Extern/nativ vorhandenes Signal anbinden\n'
  printf '  3) Signal deaktivieren\n'
  read -rp 'Auswahl [1]: ' choice || true
  case "${choice:-1}" in
    1|managed)
      _SETUP_SIGNAL_MODE="managed"
      printf '\nWie soll das von TaxTronik verwaltete Signal bereitgestellt werden?\n'
      printf '  1) Festen Signal-Git-Stand lokal bauen (derzeit empfohlen)\n'
      printf '     Klont Signal auf den gewaehlten Commit und baut ein CPU-Image ohne automatischen Indexaufbau.\n'
      printf '     Enthalten: Signal-Kern, Embeddings, Quantenextras und lokale LLM-Vertiefung.\n'
      printf '     CPU-Hinweis: Das gepinnte 8B-Modell (~6,25 GB) ist ein deutlicher Performance-Bottleneck.\n'
      printf '  2) Veroeffentlichtes Container-Image aus einer Registry\n'
      printf '     Nur waehlen, wenn das versionierte Image tatsaechlich veroeffentlicht ist.\n'
      read -rp 'Auswahl [1]: ' choice || true
      case "${choice:-1}" in
        1|source)
          _SETUP_SIGNAL_CHANNEL="source"
          read -rp "Signal-Git-Repository [$_SETUP_SIGNAL_GIT_URL]: " input || true
          _SETUP_SIGNAL_GIT_URL="${input:-$_SETUP_SIGNAL_GIT_URL}"
          valid_signal_git_url "$_SETUP_SIGNAL_GIT_URL" || die "Signal-Git-URL ist ungueltig oder enthaelt Zugangsdaten."
          # Kein impliziter beweglicher Branch: Der Ref muss ausdruecklich
          # gewaehlt werden (Commit-SHA empfohlen, siehe SIGNAL_GIT_REF_DEFAULT).
          while :; do
            read -rp "Signal-Git-Ref (vollstaendiger Commit-SHA empfohlen, alternativ refs/tags/<Tag>)${_SETUP_SIGNAL_GIT_REF:+ [$_SETUP_SIGNAL_GIT_REF]}: " input || \
              die "Initialsetup ohne Signal-Git-Ref abgebrochen."
            input="${input:-$_SETUP_SIGNAL_GIT_REF}"
            if valid_signal_git_ref "$input"; then _SETUP_SIGNAL_GIT_REF="$input"; break; fi
            warn "Signal-Git-Ref fehlt oder ist ungueltig; bitte einen vollstaendigen Commit-SHA oder refs/tags/<Tag> angeben."
          done
          [[ "$(signal_git_ref_kind "$_SETUP_SIGNAL_GIT_REF")" != "moving" ]] || \
            warn "'$_SETUP_SIGNAL_GIT_REF' ist beweglich: Jedes Update baut dann den jeweils neuesten Signal-Stand. Commit-SHA empfohlen."
          read -rp "Lokaler Signal-Checkout [$_SETUP_SIGNAL_GIT_DIR]: " input || true
          _SETUP_SIGNAL_GIT_DIR="${input:-$_SETUP_SIGNAL_GIT_DIR}"
          [[ "$_SETUP_SIGNAL_GIT_DIR" == /* && "$_SETUP_SIGNAL_GIT_DIR" != "/" && \
             "$_SETUP_SIGNAL_GIT_DIR" != "$ROOT" && "$_SETUP_SIGNAL_GIT_DIR" != "$ROOT/"* ]] || \
            die "Signal-Checkout braucht einen absoluten eigenen Pfad ausserhalb des TaxTronik-Repos."
          _SETUP_SIGNAL_IMAGE=""
          ;;
        2|image)
          _SETUP_SIGNAL_CHANNEL="image"
          read -rp "Versioniertes Signal-Image [$SIGNAL_MANAGED_IMAGE_DEFAULT]: " input || true
          _SETUP_SIGNAL_IMAGE="${input:-$SIGNAL_MANAGED_IMAGE_DEFAULT}"
          validate_signal_managed_image "$_SETUP_SIGNAL_IMAGE" || \
            die "Signal-Image braucht einen versionierten vX.Y.Z-Tag oder sha256-Digest; latest ist unzulaessig."
          _SETUP_SIGNAL_GIT_URL=""
          _SETUP_SIGNAL_GIT_REF=""
          _SETUP_SIGNAL_GIT_DIR=""
          ;;
        *) die "Ungueltige Signal-Bezugsweg-Auswahl: $choice" ;;
      esac
      ;;
    2|external)
      _SETUP_SIGNAL_MODE="external"
      _SETUP_SIGNAL_CHANNEL=""
      _SETUP_SIGNAL_IMAGE=""
      _SETUP_SIGNAL_GIT_URL=""
      _SETUP_SIGNAL_GIT_REF=""
      _SETUP_SIGNAL_GIT_DIR=""
      while :; do
        read -rp 'Signal-URL (aus TaxTronik-Containern erreichbar): ' _SETUP_SIGNAL_URL || true
        valid_http_url "$_SETUP_SIGNAL_URL" && break
        warn "Signal-URL ist ungueltig."
      done
      read -rsp 'Signal Bearer-Token (mindestens 32 Zeichen): ' _SETUP_SIGNAL_TOKEN || true; printf '\n'
      (( ${#_SETUP_SIGNAL_TOKEN} >= 32 )) || die "Signal Bearer-Token ist zu kurz."
      read -rsp 'Signal Operator-Token (optional, Enter = read-only): ' _SETUP_SIGNAL_OPERATOR_TOKEN || true; printf '\n'
      [[ -z "$_SETUP_SIGNAL_OPERATOR_TOKEN" || ${#_SETUP_SIGNAL_OPERATOR_TOKEN} -ge 32 ]] || \
        die "Signal Operator-Token ist zu kurz."
      [[ -z "$_SETUP_SIGNAL_OPERATOR_TOKEN" || "$_SETUP_SIGNAL_OPERATOR_TOKEN" != "$_SETUP_SIGNAL_TOKEN" ]] || \
        die "Signal Operator- und Bearer-Token muessen verschieden sein."
      ;;
    3|disabled)
      _SETUP_SIGNAL_MODE="disabled"
      _SETUP_SIGNAL_CHANNEL=""
      _SETUP_SIGNAL_IMAGE=""
      _SETUP_SIGNAL_GIT_URL=""
      _SETUP_SIGNAL_GIT_REF=""
      _SETUP_SIGNAL_GIT_DIR=""
      ;;
    *) die "Ungueltige Signal-Auswahl: $choice" ;;
  esac

  configure_setup_tcms

  printf '\n================ Setup-Zusammenfassung ================\n'
  printf 'Deployment : %s\n' "$([[ "$_SETUP_METHOD" == "traefik" ]] && printf '1-Klick Traefik (leerer Host)' || printf 'Standard / vorhandener Reverse-Proxy')"
  if [[ "$_SETUP_TRUST_PROXY_REQUIRED" == "true" ]]; then
    printf 'Client-IP  : aus X-Forwarded-For, %s Proxy-Hop(s); deploy/update pruefen die ermittelte IP\n' \
      "$_SETUP_TRUST_PROXY_HOPS"
  else
    printf 'Client-IP  : nicht ausgewertet (Login-Limits nur pro Konto/E-Mail, keine Kontosperre)\n'
  fi
  if [[ "$_SETUP_DEPLOY_CHANNEL" == "source" ]]; then
    printf 'Quelle     : Git-Stand %s (lokaler Build)\n' "${_SETUP_RELEASE_VERSION#source-}"
  else
    printf 'Quelle     : Veroeffentlichtes Release v%s (Registry)\n' "$_SETUP_RELEASE_VERSION"
  fi
  printf 'Kanzlei-Web: https://%s\n' "$_SETUP_STAFF_HOST"
  printf 'Mandanten  : https://%s\n' "$_SETUP_PORTAL_HOST"
  printf 'n8n        : https://%s\n' "$_SETUP_N8N_HOST"
  [[ "$_SETUP_METHOD" == "traefik" ]] && printf 'TLS        : Let\x27s Encrypt fuer alle drei Domains\n'
  printf 'SMTP       : %s:%s, Zugang %s\n' "$_SETUP_SMTP_HOST" "$_SETUP_SMTP_PORT" "$([[ -n "$_SETUP_SMTP_USER" ]] && printf 'gesetzt' || printf 'ohne Login')"
  if [[ "$_SETUP_SIGNAL_MODE" == "managed" && "$_SETUP_SIGNAL_CHANNEL" == "source" ]]; then
    printf 'Signal     : verwaltet, Git %s @ %s -> %s\n' \
      "$_SETUP_SIGNAL_GIT_URL" "$_SETUP_SIGNAL_GIT_REF" "$_SETUP_SIGNAL_GIT_DIR"
    printf '             Kein automatischer Embedding-Indexaufbau\n'
    printf 'LLM        : %s, CPU-only (funktionsfaehig; deutlicher Performance-Bottleneck)\n' \
      "$SIGNAL_MANAGED_LLM_MODEL"
  elif [[ "$_SETUP_SIGNAL_MODE" == "managed" ]]; then
    printf 'Signal     : verwaltet, Registry-Image %s\n' "$_SETUP_SIGNAL_IMAGE"
    printf 'LLM        : %s, CPU-only (funktionsfaehig; deutlicher Performance-Bottleneck)\n' \
      "$SIGNAL_MANAGED_LLM_MODEL"
  else
    printf 'Signal     : %s\n' "$_SETUP_SIGNAL_MODE"
  fi
  case "$_SETUP_TCMS_MODE" in
    managed) printf 'Tax-CMS    : verwaltet (eigene Datenbank, interne Netze, Geheimnisse werden erzeugt)\n' ;;
    external) printf 'Tax-CMS    : extern %s (eigener Schluessel wird erzeugt)\n' "$_SETUP_TCMS_URL" ;;
    *) printf 'Tax-CMS    : deaktiviert\n' ;;
  esac
  printf 'Kanzleiname: %s\n' "$_SETUP_TENANT_NAME"
  printf 'Admin      : %s\n' "$_SETUP_ADMIN_EMAIL"
  if [[ "$_SETUP_METHOD" == "standard" ]]; then
    printf 'Hinweis     : TLS/Proxy-Konfiguration bleibt unveraendert beim Betreiber.\n'
    phrase="KONFIGURATION UEBERNEHMEN"
  else
    printf 'WARNUNG     : Nur fuer komplett leere Maschine; Ports 80/443 werden exklusiv.\n'
    printf 'Host-Setup  : Fehlende Basispakete, Docker/Compose und Node %s werden installiert.\n' \
      "$HOST_NODE_VERSION"
    phrase="LEERE MASCHINE INSTALLIEREN"
  fi
  printf '=========================================================\n'
  confirm_initial_setup_plan "$phrase" || die "Initialsetup ohne Aenderungen abgebrochen."
  apply_initial_setup_plan
  info "Bestaetigte Initialkonfiguration wurde nach .env uebernommen."
}

# Erstinstall-Erkennung: falls die DB noch KEINE Mitarbeiter enthaelt, Tenant +
# Admin anlegen (provision.ts). Auf einer bestehenden Installation ein No-op.
ensure_provisioned_interactive() {
  local count
  count="$(compose --infra exec -T postgres psql -U taxtronik -d taxtronik -tAc \
    'SELECT count(*) FROM staff_user' 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "$count" =~ ^[0-9]+$ && "$count" -gt 0 ]]; then
    return 0
  fi
  info "Keine Mitarbeiter in der DB — Erstinstall: Tenant + Admin anlegen."
  prompt "Kanzlei-Name (TENANT_NAME)" TENANT_NAME "Kanzlei"
  prompt "Admin-E-Mail (ADMIN_EMAIL)" ADMIN_EMAIL "admin@$(hostname 2>/dev/null || echo localhost)"
  if [[ -z "${TENANT_NAME:-}" || -z "${ADMIN_EMAIL:-}" ]]; then
    warn "Provisionierung uebersprungen (TENANT_NAME/ADMIN_EMAIL leer). Spaeter: TENANT_NAME=.. ADMIN_EMAIL=.. ./taxtronik deploy"
    return 0
  fi
  ( export TENANT_NAME ADMIN_EMAIL
    werkzeug_mit_zugangsdatei node dist/werkzeug/provision.js ) \
    || warn "Provisionierung fehlgeschlagen — siehe Ausgabe."
}

# Das integrierte Setup darf nicht nur den n8n-Container und seine öffentliche
# Domain starten: Es muss die verwaltete Instanz auch tenantgebunden im ACP
# hinterlegen. Der DB-Schritt ist create-only und lässt jede bestehende bzw.
# migrierte Betreiber-Konfiguration unangetastet.
ensure_managed_n8n_connection() {
  [[ -n "${N8N_HOST:-}" ]] || return 0
  werkzeug -e N8N_HOST -e N8N_WEBHOOK_URL -e TENANT_SLUG -- node dist/werkzeug/provision-n8n.js \
    || die "Verwaltete n8n-Verbindung konnte nicht im ACP provisioniert werden."
}

cmd_reset_admin_password() {
  load_env
  # Eine vorhandene Datei gehoert zu einem anderen Zugang; nie ueberschreiben.
  [[ ! -e "$ROOT/.admin-credentials.txt" ]] || \
    die "$ROOT/.admin-credentials.txt besteht noch; erst sichern und entfernen. Kein Passwort geaendert."
  ( export ADMIN_EMAIL TENANT_SLUG
    werkzeug_mit_zugangsdatei node dist/werkzeug/reset-admin-password.js ) || die "Admin-Passwort nicht neu gesetzt (Meldung oben)."
  info "Admin-Passwort neu gesetzt."
}
