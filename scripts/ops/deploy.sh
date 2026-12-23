#!/usr/bin/env bash
# =============================================================================
# Aktivierung und ./taxtronik deploy — Teil der Operator-CLI (./taxtronik).
#
# Infra-/App-Start, Health-Smoke, Deploy-Readiness, Host-Werkzeuge
# (Prisma/tsx) und die Kommandos deploy, config und bootstrap.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# app und worker brauchen ClamAV im Netz taxtronik-dienste; ohne ClamAV lehnt die
# App jeden Upload ab, und /api/health meldet `degraded`. Aus dem aktuellen
# Stand erzeugte Container haengen dort von selbst. Zwei Faelle brauchen Hilfe:
# - erstes Update auf die getrennten Netze: ClamAV zieht mit start_infra um, app
#   und worker entstehen erst nach Build und Migration neu;
# - Rollback auf einen Stand davor: Er stellt app und worker nur in das Netz
#   taxtronik, die Infrastruktur bleibt unveraendert.
attach_running_writers_to_service_network() {
  local network="taxtronik-dienste" container networks
  docker network inspect "$network" >/dev/null 2>&1 || return 0
  for container in taxtronik-app taxtronik-worker; do
    networks="$(docker inspect --format \
      '{{if .State.Running}}{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}{{end}}' \
      "$container" 2>/dev/null || true)"
    [[ -n "$networks" && " $networks" != *" $network "* ]] || continue
    docker network connect "$network" "$container" || \
      warn "$container konnte nicht mit $network verbunden werden; Virenscan und Uploads ruhen, bis der Container neu erstellt ist."
  done
}

start_infra() {
  info "Infra starten"
  compose --infra up -d || return
  attach_running_writers_to_service_network
}
# Sicherung und Restore aus einer lokalen Datei brauchen nur die Datenbank. Compose
# endet mit Fehler, wenn der Object Store nicht gesund wird (seaweedfs-init wartet
# auf ihn). rc 1: PostgreSQL ist gestartet, die uebrige Infrastruktur nicht sicher.
start_infra_fuer_datenbank() {
  start_infra && return 0
  warn "Infrastruktur nicht vollstaendig gestartet (Meldung oben); weiter nur mit der Datenbank."
  compose --infra up -d --no-deps postgres || die "PostgreSQL konnte nicht gestartet werden."
  return 1
}
start_apps()  {
  assert_writer_start_authorized
  local services=(app worker n8n)
  # --no-deps startet den Task-Runner nicht mit; ohne ihn haengen Code-Nodes. Ein
  # Rollback-Ziel vor n8n 3 kennt den Dienst nicht.
  if grep -Eq '^  n8n-runner:' "$APP"; then services+=(n8n-runner); fi
  if [[ "$(deployment_method)" == "traefik" ]]; then
    services+=(traefik)
    info "App, Worker, n8n und verwaltetes Traefik starten/neu erzeugen"
  else
    info "App, Worker und n8n starten/neu erzeugen"
  fi
  run_backup_dir_init
  compose up -d --force-recreate --no-deps "${services[@]}" || return
  attach_running_writers_to_service_network
}

# Nach der Aktivierung haengt im Netz taxtronik nur noch, was deploy und update
# nicht neu erstellen: meist ein eigener Reverse-Proxy (er erreicht n8n dort nicht
# mehr, aber Object-Store und Redis) oder eine aeltere eric-bridge.
report_foreign_data_network_containers() {
  local foreign
  foreign="$(data_network_foreign_containers)" || return 0
  [[ -z "$foreign" ]] || \
    warn "Im Netz taxtronik erreichen Object-Store und Redis: $foreign. Abhilfe: $(data_network_hint "$foreign") (docs/operations/day-2-operations.md, Update auf getrennte Container-Netze)."
}

# Bash-`local` ist dynamisch sichtbar: start_apps und der darin aufgerufene
# Compose-Wrapper sehen diese Werte, ohne dass eine vom Operator setzbare
# Umgebungsvariable exportiert werden muss.
start_apps_for_activation() {
  local _TAXTRONIK_INTERNAL_WRITER_START_REASON="${1:-}"
  local _TAXTRONIK_INTERNAL_WRITER_START_TARGET="${2:-}"
  [[ -n "$_TAXTRONIK_INTERNAL_WRITER_START_REASON" && \
     -n "$_TAXTRONIK_INTERNAL_WRITER_START_TARGET" ]] || \
    die "Interne Writer-Aktivierung braucht Grund und Zielversion."
  start_apps
}

smoke_health() {
  local url status
  url="http://127.0.0.1:$(app_port)/api/health"
  info "Health-Smoke: $url"
  for _ in {1..30}; do
    # KEIN curl -f: wir lesen den JSON-Status selbst. `degraded` bedeutet, dass
    # mindestens eine produktive Abhaengigkeit ausgefallen ist, und darf einen
    # Deploy/Update deshalb NICHT als erfolgreich markieren.
    # Mit Zeitlimit: Nimmt der Dienst die Verbindung nur an, hinge der Deploy hier.
    status="$(curl -sS --max-time 10 "$url" 2>/dev/null | node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{console.log(JSON.parse(s).status||'')}catch{process.exit(1)}})" 2>/dev/null || true)"
    if [[ "$status" == "ok" ]]; then echo "Health: ok"; return 0; fi
    sleep 2
  done
  compose ps
  compose logs app --tail 80 || true
  warn "Health-Smoke fehlgeschlagen (nur status=ok gilt als bereit)."
  return 1
}

# B-05 (b): Konfigurationspruefung im konfigurierten Worker-Image
# (dist/env-check.js) mit genau dem Schema, mit dem web und worker starten.
# Web-Profil mit der ENV des app-Dienstes (Override ENV_CHECK_COMPOSE),
# Worker-Profil mit der des worker-Dienstes; --no-deps startet weder Datenbank
# noch Migration. Gibt die Zeilen im doctor-Format aus; rc 0 = keine Fehler.
run_app_env_check() {
  local _TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE="$ENV_CHECK_COMPOSE" status=0
  compose run --rm --no-deps -T app node dist/env-check.js --profile web </dev/null || status=$?
  compose run --rm --no-deps -T worker node dist/env-check.js --profile worker </dev/null || status=$?
  return "$status"
}

# Gate in deploy und update: nach provide_images (Ziel-Image liegt vor), vor
# Pflichtbackup und Migration. Das Schema des Ziel-Releases stoppt eine
# ungueltige Konfiguration, bevor ein Backup, eine Migration oder ein
# Containerwechsel stattfindet.
assert_app_env_schema() {
  info "Konfiguration mit dem Schema des Ziel-Images pruefen (web + worker, vor Backup und Migration)"
  run_app_env_check || \
    die "Konfiguration verletzt das Schema des Ziel-Images oder die Pruefung lief nicht (Zeilen oben); vor Backup und Migration abgebrochen, laufende Dienste unveraendert. .env korrigieren (./taxtronik doctor) und erneut ausfuehren."
}

# Adressen, die die App nie als Client-IP sehen darf: Gateways und eigene
# Adressen der Docker-Netze der App sowie bei verwaltetem Traefik die Adressen
# des Proxy-Containers. Ermittelt die App eine davon, liest sie die
# TCP-Gegenstelle (Proxy oder Docker-Bridge) statt des Clients aus
# X-Forwarded-For; alle Nutzer teilten sich dann eine Adresse.
client_ip_smoke_proxy_addresses() {
  local container containers=(taxtronik-app)
  [[ "$(deployment_method)" == "traefik" ]] && containers+=(taxtronik-traefik)
  for container in "${containers[@]}"; do
    docker inspect --format \
      '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{println .IPAddress}}{{println .IPv6Gateway}}{{println .GlobalIPv6Address}}{{end}}' \
      "$container" || return 1
  done
}

# B3: Mit TRUST_PROXY_REQUIRED=true muss die App hinter dem oeffentlichen Pfad
# eine echte Client-IP ermitteln (dieselbe Funktion wie Rate-Limits,
# Kontosperren und Audit-IPs, /api/health/client-ip). Ohne Adresse setzt der
# Proxy X-Forwarded-For nicht oder TRUST_PROXY_HOPS ist zu gross; die Adresse
# des Proxys/Docker-Netzes zeigt, dass nur die Gegenstelle ankommt.
smoke_client_ip() {
  [[ "${TRUST_PROXY_REQUIRED:-}" == "true" ]] || return 0
  local url="${NEXTAUTH_URL%/}/api/health/client-ip" body="" ip="" addresses="" address
  local errors="" attempt reached=0
  info "Client-IP-Smoke ueber den oeffentlichen Pfad: $url"
  errors="$(mktemp)" || { warn "Client-IP-Smoke: keine temporaere Fehlerdatei."; return 1; }
  for attempt in 1 2 3 4 5 6; do
    if body="$(curl -fsS --max-time 10 "$url" 2>"$errors")"; then reached=1; break; fi
    if (( attempt < 6 )); then sleep 5; fi
  done
  if (( reached == 0 )); then
    # Diagnose des letzten Versuchs; eine fehlende Ausgabe aendert das Ergebnis nicht.
    sed 's/^/    /' "$errors" >&2 || true
    rm -f -- "$errors"
    warn "Client-IP-Smoke fehlgeschlagen: $url ist ueber den oeffentlichen Pfad nicht erreichbar; die ermittelte Client-IP ist unbekannt."
    return 1
  fi
  rm -f -- "$errors"
  if ! ip="$(node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{const v=JSON.parse(s).clientIp;if(v!==null&&typeof v!=='string')process.exit(1);console.log(v??'')}catch{process.exit(1)}})" <<<"$body")"; then
    warn "Client-IP-Smoke fehlgeschlagen: ungueltige Antwort von $url."
    return 1
  fi
  if [[ -z "$ip" ]]; then
    warn "Client-IP-Smoke fehlgeschlagen: Die App ermittelt hinter dem Reverse-Proxy keine Client-IP (TRUST_PROXY_REQUIRED=true). Der Proxy muss X-Forwarded-For setzen, TRUST_PROXY_HOPS (${TRUST_PROXY_HOPS:-1}) darf nicht groesser sein als die Zahl anhaengender Proxys."
    return 1
  fi
  if ! addresses="$(client_ip_smoke_proxy_addresses)"; then
    warn "Client-IP-Smoke fehlgeschlagen: Netzadressen von App/Proxy nicht ermittelbar; ermittelte IP $ip kann nicht geprueft werden."
    return 1
  fi
  while IFS= read -r address; do
    if [[ -n "$address" && "$address" == "$ip" ]]; then
      warn "Client-IP-Smoke fehlgeschlagen: Die App ermittelt $ip, die Adresse des Proxys bzw. Docker-Netzes, statt der Client-IP. Proxy muss X-Forwarded-For mit der Client-Adresse setzen; TRUST_PROXY_HOPS (${TRUST_PROXY_HOPS:-1}) pruefen. Sonst teilen sich alle Nutzer Limits und Sperren."
      return 1
    fi
  done <<<"$addresses"
  info "Client-IP-Smoke: Die App ermittelt $ip (nicht Proxy/Docker-Netz)."
}

# Prod-Konfigurations-Gate NACH dem Deploy. smoke_health prueft nur die
# ERREICHBARKEIT (der /api/health-Endpoint aus dem Container); dieser Check geht
# tiefer und faengt prod-spezifische KONFIGURATIONS-Fehler (S3-Buckets fehlen /
# kein Object-Lock, ClamAV-StreamMaxLength < Upload-Cap, keine ClamAV-Signaturen,
# Storage-Schreib/Lese-Roundtrip kaputt) — genau die Klasse, die sonst erst beim
# Kunden auffaellt (z. B. der GwG-Upload). Laeuft als Host-Tool gegen die
# VEROEFFENTLICHTEN Ports (docker port), unabhaengig von den internen
# Container-Endpunkten. Mit Retry: frisches ClamAV laedt die Signaturen (EICAR)
# ggf. erst nach dem TCP-Up per freshclam.
deploy_readiness() {
  local s3_hp clam_hp s3_endpoint clam_host clam_port gwg_status=0
  database_has_gwg_invariants_for_checkout || gwg_status=$?
  if (( gwg_status == 2 )); then
    warn "Deploy-Readiness fehlgeschlagen: GwG-Datenbankschutz konnte wegen eines SQL-/Verbindungsfehlers nicht geprueft werden (siehe oben)."
    return 1
  elif (( gwg_status != 0 )); then
    warn "Deploy-Readiness fehlgeschlagen: GwG-Datenbankschutz entspricht nicht dem Migrationsstand dieses Checkouts."
    return 1
  fi
  s3_hp="$(docker port taxtronik-seaweedfs 8333 2>/dev/null | head -n1 || true)"
  clam_hp="$(docker port taxtronik-clamav 3310 2>/dev/null | head -n1 || true)"
  if [[ -z "$s3_hp" || -z "$clam_hp" ]]; then
    warn "Deploy-Readiness fehlgeschlagen: SeaweedFS/ClamAV-Hostports nicht ermittelbar."
    return 1
  fi
  s3_endpoint="http://${s3_hp/0.0.0.0/127.0.0.1}"
  clam_host="${clam_hp%%:*}"; clam_host="${clam_host/0.0.0.0/127.0.0.1}"
  clam_port="${clam_hp##*:}"

  # Nach einem Update/Rollback koennen die Host-node_modules noch zum alten
  # Checkout gehoeren. Vor dem Retry-Loop synchronisieren, damit ein pnpm-
  # Workspace-Fehler nicht viermal faelschlich als ClamAV-Wartezeit erscheint.
  ensure_host_tool_deps

  info "Deploy-Readiness: S3=$s3_endpoint ClamAV=$clam_host:$clam_port"
  local attempt
  for attempt in 1 2 3 4; do
    if ( cd "$ROOT" && \
         S3_ENDPOINT="$s3_endpoint" CLAMAV_HOST="$clam_host" CLAMAV_PORT="$clam_port" \
         pnpm --filter @taxtronik/storage verify:deploy ); then
      info "Deploy-Readiness OK."
      return 0
    fi
    if [[ $attempt -lt 4 ]]; then
      warn "Deploy-Readiness noch nicht bereit (Versuch $attempt/4) — 20 s warten (ClamAV-Signaturen?)."
      sleep 20
    fi
  done
  warn "Deploy-Readiness fehlgeschlagen — Prod-Konfiguration nicht bereit (S3-Buckets/Object-Lock/ClamAV/Roundtrip)."
  return 1
}

resolve_prisma_cli() {
  local candidate
  for candidate in \
    "$ROOT/node_modules/prisma/build/index.js" \
    "$ROOT/packages/db/node_modules/prisma/build/index.js"
  do
    [[ -f "$candidate" ]] && { printf '%s\n' "$candidate"; return 0; }
  done
  candidate="$(find "$ROOT/node_modules" "$ROOT/packages/db/node_modules" \
    -path '*/prisma/build/index.js' -not -path '*/cache/*' 2>/dev/null | head -n1 || true)"
  [[ -n "$candidate" && -f "$candidate" ]] && printf '%s\n' "$candidate"
  return 0
}

resolve_tsx_cli() {
  local candidate
  for candidate in \
    "$ROOT/node_modules/tsx/dist/cli.mjs" \
    "$ROOT/apps/web/node_modules/tsx/dist/cli.mjs" \
    "$ROOT/packages/db/node_modules/tsx/dist/cli.mjs"
  do
    [[ -f "$candidate" ]] && { printf '%s\n' "$candidate"; return 0; }
  done
  candidate="$(find "$ROOT/node_modules" "$ROOT/apps/web/node_modules" "$ROOT/packages/db/node_modules" \
    -path '*/tsx/dist/cli.mjs' -not -path '*/cache/*' 2>/dev/null | head -n1 || true)"
  [[ -n "$candidate" && -f "$candidate" ]] && printf '%s\n' "$candidate"
  return 0
}

host_tool_deps_ready() {
  [[ -n "$(resolve_prisma_cli)" && -n "$(resolve_tsx_cli)" ]]
}

host_tool_deps_current() {
  host_tool_deps_ready || return 1
  # `verifyDepsBeforeRun: error` schuetzt vor veralteten injected Workspace-
  # Snapshots. Ein Checkout-Wechsel kann package.json-Dateien aendern, obwohl
  # Prisma/tsx noch vorhanden sind; die reine Existenzpruefung reicht dann
  # nicht. Der harmlose pnpm-Probe-Run nutzt exakt denselben Guard wie die
  # anschliessenden Host-Kommandos, erzeugt aber keine Seiteneffekte.
  ( cd "$ROOT" && pnpm --filter @taxtronik/storage exec node -e 'process.exit(0)' ) \
    >/dev/null 2>&1
}

ensure_host_tool_deps() {
  host_tool_deps_current && return 0
  require_cmd pnpm
  info "Host-Tool-Abhaengigkeiten mit aktuellem Checkout synchronisieren (Prisma/tsx/Readiness)"
  # NODE_ENV=production laesst pnpm devDependencies sonst aus. Die Host-Tools
  # laufen zwar auf einem Prod-Server, brauchen aber Prisma CLI + tsx aus den
  # workspace-devDependencies. Der Install-Lauf aktualisiert zugleich pnpm's
  # injected Workspace-Snapshots nach einem git-Checkout-Wechsel. Runtime
  # bleibt trotzdem containerisiert.
  (cd "$ROOT" && pnpm install --frozen-lockfile --prod=false \
    --filter @taxtronik/web... --filter @taxtronik/web --filter @taxtronik/db)
  host_tool_deps_current || \
    die "Host-Tool-Abhaengigkeiten sind nach pnpm install nicht mit dem Checkout synchron. Bitte pnpm-Install-Log pruefen."
}

generate_prisma_client_for_host_tools() {
  require_cmd node
  ensure_host_tool_deps
  local prisma_cli
  prisma_cli="$(resolve_prisma_cli)"
  [[ -n "$prisma_cli" ]] || die "Prisma CLI fehlt nach Host-Tool-Install."
  info "Prisma Client generieren (Host-Tools)"
  (cd "$ROOT/packages/db" && node "$prisma_cli" generate)
}

# Gemeinsame Deploy-Sequenz. Enthaelt die Erstinstall-Erkennung, sodass deploy
# eine frische Installation komplett abdeckt.
_deploy_core() {
  load_env
  prepare_source_version_for_checkout
  preflight_common; assert_production_env; require_release_version
  assert_no_database_restore_pending
  ensure_host_tool_deps
  prepare_release_contract
  start_infra
  wait_postgres_healthy
  sync_postgres_roles_from_env
  provide_images
  assert_app_env_schema
  provide_traefik_for_deploy
  provide_signal_for_deploy deploy
  # TCMS s8 (H5): Code-Schluessel vor TCMS-Images und Migrationen pruefen.
  tcms_preflight_for_deploy
  provide_tcms_images
  provide_fibu_images
  backup_before_migrations
  run_migrations
  ensure_provisioned_interactive
  ensure_managed_n8n_connection
  start_tcms_for_deploy || die "Deploy abgebrochen: verwaltetes Tax-CMS ist nicht bereit."
  start_fibu_for_deploy || die "Deploy abgebrochen: verwaltetes fibu ist nicht bereit."
  start_signal_for_deploy || die "Deploy abgebrochen: verwaltetes Signal ist nicht bereit."
  start_apps_for_activation deploy "$(image_tag)"
  smoke_health || die "Deploy abgebrochen: Anwendung ist nicht vollstaendig healthy."
  smoke_public_frontend || die "Deploy abgebrochen: verwaltetes Traefik/TLS ist nicht oeffentlich bereit."
  smoke_client_ip || die "Deploy abgebrochen: Client-IP hinter dem Reverse-Proxy nicht verlaesslich ermittelt (siehe oben; TRUST_PROXY_REQUIRED/TRUST_PROXY_HOPS und X-Forwarded-For des Proxys pruefen)."
  deploy_readiness || die "Deploy abgebrochen: Produktivkonfiguration ist nicht bereit."
  finalize_release_contract
  report_foreign_data_network_containers
}

# ---------------------------------------------------------------------------
# Operator-Kommandos (aufgerufen vom Dispatcher ./taxtronik)
# ---------------------------------------------------------------------------
cmd_config() {
  if [[ -f "$ENVFILE" ]]; then
    info "Konfiguration ist bereits vorhanden: $ENVFILE"
    info "Validierung/Auffuellen: ./taxtronik doctor --fix"
    return 0
  fi
  [[ -t 0 ]] || die "Initialkonfiguration braucht ein interaktives Terminal."
  configure_initial_deployment_interactive
  info "Konfiguration gespeichert. Mit './taxtronik deploy' wird sie angewendet."
}

cmd_deploy() {
  configure_initial_deployment_interactive
  # Produktion nur ueber den Release-Kanal: vor Host-Installation,
  # .env-Vorbereitung, Backup, Build und Migration.
  refuse_source_channel_in_production Deploy
  ensure_bootstrap_host_requirements
  dienstlauf_sperren
  prepare_env_interactive
  _deploy_core
  dienstlauf_freigeben
  info "Deploy fertig. Version: $(image_tag)"
  cat <<EOF

=================================================================
  Deployment abgeschlossen. Version: $(image_tag)
=================================================================
  Staff-Login : (NEXTAUTH_URL aus .env)/staff/login
  n8n-Setup   : https://${N8N_HOST:-nicht-konfiguriert}/ (Owner anlegen, API-Key erzeugen)
                Danach den Key im ACP unter Einstellungen -> n8n eintragen.
  Admin-Zugang: siehe $ROOT/.admin-credentials.txt (falls neu angelegt)
                Nach erstem Login + TOTP-Setup die Datei sicher loeschen.

  Naechste Schritte:
    ./taxtronik doctor     # Konfiguration pruefen
    ./taxtronik logs app   # Logs ansehen
    ./taxtronik update     # Updates einspielen
EOF
}

# Historischer Alias. Neue Installationen und bestehende Systeme verwenden
# denselben vollstaendigen Hauptweg `deploy`.
cmd_bootstrap() {
  warn "'./taxtronik bootstrap' ist nur noch ein Kompatibilitaetsalias. Bitte kuenftig './taxtronik deploy' verwenden."
  cmd_deploy "$@"
}
