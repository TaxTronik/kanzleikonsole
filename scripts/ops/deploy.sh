#!/usr/bin/env bash
# =============================================================================
# Aktivierung und ./taxtronik deploy — Teil der Operator-CLI (./taxtronik).
#
# Infra-/App-Start, Health-Smoke, Deploy-Readiness und die Kommandos deploy,
# config und bootstrap.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# app und worker brauchen Datenbank und Object-Store (taxtronik-daten) und ClamAV
# (taxtronik-intern-dienste), n8n seine Datenbank (taxtronik-intern-n8n). Aus dem
# aktuellen Stand erzeugte Container haengen dort von selbst. Zwei Faelle brauchen
# Hilfe:
# - Update von einem Stand mit anderen Netzen: Die Infrastruktur zieht mit
#   start_infra um, app, worker und n8n entstehen erst nach Build und Migration neu;
# - Rollback auf einen solchen Stand: Er stellt app, worker und n8n nur in seine
#   eigenen Netze, die Infrastruktur bleibt unveraendert.
attach_running_writers_to_networks() {
  local container netz networks
  while read -r container netz; do
    networks="$(docker inspect --format \
      '{{if .State.Running}}{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}{{end}}' \
      "$container" 2>/dev/null || true)"
    [[ -n "$networks" && " $networks" != *" $netz "* ]] || continue
    docker network inspect "$netz" >/dev/null 2>&1 || continue
    docker network connect "$netz" "$container" || \
      warn "$container konnte nicht mit $netz verbunden werden; Datenbank, Uploads oder Virenscan ruhen, bis der Container neu erstellt ist."
  done <<'NETZE'
taxtronik-app taxtronik-daten
taxtronik-app taxtronik-intern-dienste
taxtronik-worker taxtronik-daten
taxtronik-worker taxtronik-intern-dienste
taxtronik-n8n taxtronik-intern-n8n
NETZE
}

# Redis der Kanzlei und des Portals (ADR 0019). Ein Rollback-Ziel vor der Trennung kennt
# nur einen gemeinsamen.
redis_dienste() {
  printf 'redis\n'
  if grep -Eq '^  redis-portal:' "$BASE"; then printf 'redis-portal\n'; fi
}
# Ein laufender Redis bleibt bei start_infra, wie er ist: Neue Zugaenge oder ein
# neues Image uebernimmt er erst mit redis_erneuern, unmittelbar bevor app,
# portal und worker mit den passenden Passwoertern entstehen. Sonst waere die alte App
# waehrend Build und Migration ohne Redis.
start_infra() {
  local alle redis dienste halb
  info "Infra starten"
  # Bricht Compose beim Neuerzeugen ab, bleibt der neue Container als <ID>_<Name> liegen. Der
  # naechste Aufruf scheitert an ihm, der uebernaechste startet ihn unter diesem Namen.
  mapfile -t halb < <(docker ps -aq --filter status=created --filter 'name=^[0-9a-f]{12}_taxtronik-')
  (( ${#halb[@]} == 0 )) || docker rm "${halb[@]}" >/dev/null || return
  alle="$(compose --infra config --services)" || return
  mapfile -t redis < <(redis_dienste)
  mapfile -t dienste < <(printf '%s' "$alle" | grep -vxF -f <(redis_dienste))
  compose --infra up -d --no-recreate "${redis[@]}" || return
  compose --infra up -d "${dienste[@]}" || return
  attach_running_writers_to_networks
}
redis_erneuern() {
  local dienste
  mapfile -t dienste < <(redis_dienste)
  # Compose raeumt den Container eines unbekannten Dienstes nicht weg.
  [[ " ${dienste[*]} " == *" redis-portal "* ]] || docker rm -f taxtronik-redis-portal >/dev/null 2>&1 || true
  compose --infra up -d --no-deps --wait "${dienste[@]}"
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
lesedienst_vorgesehen() { grep -Eq '^  lesedienst:' "$APP"; }
# --no-deps startet den Task-Runner nicht mit; ohne ihn haengen Code-Nodes. Ein
# Rollback-Ziel vor n8n 3 kennt den Dienst nicht.
n8n_dienste() {
  printf 'n8n\n'
  if grep -Eq '^  n8n-runner:' "$APP"; then printf 'n8n-runner\n'; fi
}
# Fehlende Images holen, solange Kanzlei, Portal und Worker noch laufen: Ab redis_erneuern
# steht der Betrieb, und das n8n-Image laedt Minuten.
provide_fremd_images() {
  local dienste
  mapfile -t dienste < <(redis_dienste; n8n_dienste)
  compose pull --policy missing "${dienste[@]}"
}
# Das Portal laeuft nicht: vor seinem ersten Start, oder weil es jemand angehalten hat
# (docs/operations/day-2-operations.md, Das Portal ueberlastet die Datenbank). deploy, update
# und rollback starten es trotzdem; alles andere laesst es aus, backup-full ueber
# _TAXTRONIK_INTERNAL_PORTAL_BLEIBT_AUS.
portal_angehalten() {
  portal_vorgesehen && [[ -z "$(docker ps -q --filter 'name=^/taxtronik-portal$')" ]]
}
# Was start_apps neu erzeugt. Beide Webdienste in einem Lauf: Sie teilen Image und
# Datenbankstand. Ohne den Lesedienst blieben fremde Dateien ungelesen (docs/adr/0024).
anwendungsdienste() {
  if [[ -n "${_TAXTRONIK_INTERNAL_PORTAL_BLEIBT_AUS:-}" ]]; then printf 'app\n'; else webdienste; fi
  printf 'worker\n'
  n8n_dienste
  if lesedienst_vorgesehen; then printf 'lesedienst\n'; fi
  if [[ "$(deployment_method)" == "traefik" ]]; then printf 'traefik\n'; fi
}
start_apps()  {
  assert_writer_start_authorized
  local services
  mapfile -t services < <(anwendungsdienste)
  info "Starten/neu erzeugen: ${services[*]}"
  provide_fremd_images || return
  run_backup_dir_init
  portal_entfernen_wenn_unbekannt || return
  # Der Worker schliesst laufende Auftraege noch mit dem bisherigen Redis ab. Ohne
  # ihn hinge er bis zum Ende seiner Frist (stop_grace_period, drei Minuten).
  docker stop taxtronik-worker >/dev/null 2>&1 || true
  redis_erneuern || return
  compose up -d --force-recreate --no-deps "${services[@]}" || return
  attach_running_writers_to_networks
}

# Netze frueherer Staende, als `<Schluessel> <Name>`. Die Schluessel sind verbraucht:
# siehe den Kopf von infra/compose/docker-compose.yml.
ABGELOESTE_NETZE="default taxtronik
n8n taxtronik-n8n
dienste taxtronik-dienste"

# Nach der Aktivierung steht in einem abgeloesten Netz nur noch, was deploy und
# update nicht neu erstellen: meist ein eigener Reverse-Proxy (er erreicht app und
# n8n dort nicht mehr) oder eine aeltere eric-bridge. Leer wird es entfernt.
report_foreign_data_network_containers() {
  local foreign schluessel netz
  foreign="$(data_network_foreign_containers)" || true
  if [[ -n "$foreign" ]]; then
    warn "Nicht vorgesehen im Datennetz (taxtronik-daten) oder in einem abgeloesten Netz (taxtronik, taxtronik-n8n, taxtronik-dienste): $foreign. Abhilfe: $(data_network_hint "$foreign") (docs/operations/day-2-operations.md, Update auf getrennte Container-Netze)."
  fi
  while read -r schluessel netz; do
    # Ein fremdes Netz gleichen Namens und ein noch belegtes bleiben.
    [[ "$(docker network inspect --format '{{index .Labels "com.docker.compose.network"}} {{len .Containers}}' "$netz" 2>/dev/null || true)" != "$schluessel 0" ]] || \
      docker network rm "$netz" >/dev/null 2>&1 || true
  done <<<"$ABGELOESTE_NETZE"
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
  smoke_app || return
  if [[ -z "${_TAXTRONIK_INTERNAL_PORTAL_BLEIBT_AUS:-}" ]] && portal_vorgesehen; then smoke_portal || return; fi
  smoke_lesedienst
}
smoke_app() { smoke_webdienst app "$(app_port)"; }
smoke_portal() { smoke_webdienst portal "$(portal_port)"; }

# $1 Dienst, $2 Port auf dem Host. localhost statt 127.0.0.1 waere derselbe
# Dienst; der Kanzleiprozess lehnt nur den Host des Portals ab.
smoke_webdienst() {
  local url status
  url="http://127.0.0.1:$2/api/health"
  info "Health-Smoke: $url"
  for _ in {1..30}; do
    # KEIN curl -f: wir lesen den JSON-Status selbst. `degraded` bedeutet, dass
    # mindestens eine produktive Abhaengigkeit ausgefallen ist, und darf einen
    # Deploy/Update deshalb NICHT als erfolgreich markieren.
    # Mit Zeitlimit: Nimmt der Dienst die Verbindung nur an, hinge der Deploy hier.
    status="$(curl -sS --max-time 10 "$url" 2>/dev/null | node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{console.log(JSON.parse(s).status||'')}catch{process.exit(1)}})" 2>/dev/null || true)"
    if [[ "$status" == "ok" ]]; then echo "Health $1: ok"; return 0; fi
    sleep 2
  done
  compose ps
  compose logs "$1" --tail 80 || true
  warn "Health-Smoke fuer $1 fehlgeschlagen (nur status=ok gilt als bereit)."
  return 1
}

# /api/health meldet einen Ausfall des Lesediensts bewusst nicht (docs/adr/0024).
# Eine Aktivierung ohne ihn gilt trotzdem als gescheitert: Fremde Dateien blieben
# ungelesen. Ein Rollback-Ziel davor kennt den Dienst nicht.
smoke_lesedienst() {
  lesedienst_vorgesehen || return 0
  local status=""
  for _ in {1..30}; do
    status="$(docker inspect --format '{{.State.Health.Status}}' taxtronik-lesedienst 2>/dev/null || true)"
    if [[ "$status" == "healthy" ]]; then echo "Lesedienst: healthy"; return 0; fi
    sleep 2
  done
  compose logs lesedienst --tail 40 || true
  warn "Lesedienst nicht bereit (${status:-fehlt}); hochgeladene Dateien und Mails blieben ungelesen."
  return 1
}

# B-05 (b): Konfigurationspruefung im konfigurierten Worker-Image
# (dist/env-check.js) mit genau dem Schema, mit dem die Dienste starten: je
# Profil mit der ENV des Dienstes, der es verwendet (Override ENV_CHECK_COMPOSE);
# --no-deps startet weder Datenbank noch Migration. Gibt die Zeilen im
# doctor-Format aus; rc 0 = keine Fehler.
run_app_env_check() {
  local _TAXTRONIK_INTERNAL_COMPOSE_OVERRIDE="$ENV_CHECK_COMPOSE" status=0 paar
  for paar in app:web portal:portal worker:worker; do
    compose run --rm --no-deps -T "${paar%:*}" node dist/env-check.js --profile "${paar#*:}" </dev/null || status=$?
  done
  return "$status"
}

# Gate in deploy und update: nach provide_images (Ziel-Image liegt vor), vor
# Pflichtbackup und Migration. Das Schema des Ziel-Releases stoppt eine
# ungueltige Konfiguration, bevor ein Backup, eine Migration oder ein
# Containerwechsel stattfindet.
assert_app_env_schema() {
  info "Konfiguration mit dem Schema des Ziel-Images pruefen (Kanzlei, Portal, Worker; vor Backup und Migration)"
  run_app_env_check || \
    die "Konfiguration verletzt das Schema des Ziel-Images oder die Pruefung lief nicht (Zeilen oben); vor Backup und Migration abgebrochen, laufende Dienste unveraendert. .env korrigieren (./taxtronik doctor) und erneut ausfuehren."
}

# Vor der ersten Aktivierung des Portaldienstes, solange noch kein Container
# neu erzeugt ist: Ein belegter Port liesse erst den Wechsel scheitern, dann
# stuenden beide Webdienste.
portal_ersten_start_pruefen() {
  portal_angehalten || return 0
  if portal_port_belegt; then
    die "Port $(portal_port) ist belegt; dort soll das Mandantenportal lauschen. Den anderen Dienst verlegen oder PORTAL_BIND_PORT in .env setzen (der Reverse-Proxy muss dazu passen)."
  fi
  if [[ "$(deployment_method)" == "standard" && -n "$(_app_container_id)" ]]; then
    warn "Neu: Das Mandantenportal laeuft als eigener Dienst auf 127.0.0.1:$(portal_port). Der Reverse-Proxy muss PORTAL_PUBLIC_URL dorthin leiten, sonst ist das Portal nach dem Wechsel nicht erreichbar (docs/operations/subdomain-trennung.md, Umstieg von einem Webdienst)."
  fi
}
portal_port_belegt() { (exec 3<>"/dev/tcp/127.0.0.1/$(portal_port)") 2>/dev/null; }

# Adressen, die die App nie als Client-IP sehen darf: Gateways und eigene
# Adressen der Docker-Netze der Webdienste sowie bei verwaltetem Traefik die
# Adressen des Proxy-Containers. Ermittelt die App eine davon, liest sie die
# TCP-Gegenstelle (Proxy oder Docker-Bridge) statt des Clients aus
# X-Forwarded-For; alle Nutzer teilten sich dann eine Adresse.
client_ip_smoke_proxy_addresses() {
  local container containers=(taxtronik-app)
  if portal_vorgesehen; then containers+=(taxtronik-portal); fi
  if [[ "$(deployment_method)" == "traefik" ]]; then containers+=(taxtronik-traefik); fi
  for container in "${containers[@]}"; do
    docker inspect --format \
      '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{println .IPAddress}}{{println .IPv6Gateway}}{{println .GlobalIPv6Address}}{{end}}' \
      "$container" || return 1
  done
}

# Beide oeffentlichen Adressen, jede gegen ihren eigenen Dienst. Der Kanzleiprozess
# antwortet unter dem Host des Portals mit 404: So faellt ein eigener Reverse-Proxy
# auf, der die Portaladresse noch an app leitet.
smoke_client_ip() {
  local portal_url="${PORTAL_PUBLIC_URL:-}" hinweis
  hinweis="Der Reverse-Proxy muss PORTAL_PUBLIC_URL an 127.0.0.1:$(portal_port) leiten (docs/operations/subdomain-trennung.md)."
  if [[ "${TRUST_PROXY_REQUIRED:-}" != "true" ]]; then
    portal_vorgesehen || return 0
    curl -fsS --max-time 10 -o /dev/null "${portal_url%/}/api/live" 2>/dev/null || \
      warn "Das Mandantenportal ist unter $portal_url nicht erreichbar. $hinweis"
    return 0
  fi
  smoke_client_ip_unter "$NEXTAUTH_URL" || return 1
  portal_vorgesehen || return 0
  smoke_client_ip_unter "$portal_url" || { warn "$hinweis"; return 1; }
}

# B3: Mit TRUST_PROXY_REQUIRED=true muss die App hinter dem oeffentlichen Pfad
# eine echte Client-IP ermitteln (dieselbe Funktion wie Rate-Limits,
# Kontosperren und Audit-IPs, /api/health/client-ip). Ohne Adresse setzt der
# Proxy X-Forwarded-For nicht oder TRUST_PROXY_HOPS ist zu gross; die Adresse
# des Proxys/Docker-Netzes zeigt, dass nur die Gegenstelle ankommt.
smoke_client_ip_unter() {
  local url="${1%/}/api/health/client-ip" body="" ip="" addresses="" address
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
# Kunden auffaellt (z. B. der GwG-Upload). Laeuft im Werkzeug-Container. Mit
# Retry: frisches ClamAV laedt die Signaturen (EICAR) ggf. erst nach dem TCP-Up
# per freshclam.
deploy_readiness() {
  local gwg_status=0
  database_has_gwg_invariants_for_checkout || gwg_status=$?
  if (( gwg_status == 2 )); then
    warn "Deploy-Readiness fehlgeschlagen: GwG-Datenbankschutz konnte wegen eines SQL-/Verbindungsfehlers nicht geprueft werden (siehe oben)."
    return 1
  elif (( gwg_status != 0 )); then
    warn "Deploy-Readiness fehlgeschlagen: GwG-Datenbankschutz entspricht nicht dem Migrationsstand dieses Checkouts."
    return 1
  fi
  # Vor den Versuchen: Ein fehlendes Image ist keine ClamAV-Wartezeit.
  ( werkzeug_image >/dev/null ) || return 1

  info "Deploy-Readiness"
  local attempt
  for attempt in 1 2 3 4; do
    if werkzeug_verify_deploy; then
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

# Gemeinsame Deploy-Sequenz. Enthaelt die Erstinstall-Erkennung, sodass deploy
# eine frische Installation komplett abdeckt.
_deploy_core() {
  load_env
  prepare_source_version_for_checkout
  preflight_common; assert_production_env; require_release_version
  assert_no_database_restore_pending
  # Vor start_infra: Das erzeugt Redis und den Object Store neu, waehrend die
  # bisherige Kanzlei noch laeuft.
  portal_ersten_start_pruefen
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
  ensure_node_for_env
  # Produktion nur ueber den Release-Kanal: vor Host-Installation,
  # .env-Vorbereitung, Backup, Build und Migration.
  refuse_source_channel_in_production Deploy
  ensure_bootstrap_host_requirements
  dienstlauf_sperren
  prepare_env_interactive
  _deploy_core
  dienstlauf_freigeben
  info "Deploy fertig. Version: $(image_tag)"
  deploy_abschluss_zeigen
}

deploy_abschluss_zeigen() {
  local kanzlei="${NEXTAUTH_URL:-}" portal="${PORTAL_PUBLIC_URL:-}" n8n="${N8N_BIND:-127.0.0.1}"
  [[ "$n8n" != "0.0.0.0" ]] || n8n=127.0.0.1
  local proxy='' weg="n8n nimmt den ersten Aufrufer: Eigentuemer anlegen, bevor der Proxy die Domain freigibt."
  if [[ "$(deployment_method)" == traefik ]]; then
    weg="Die oeffentliche Adresse nimmt den ersten Eigentuemer nicht an."
  else
    proxy=$'\n'"                Eigener Reverse-Proxy: Kanzlei -> 127.0.0.1:$(app_port), Mandanten -> 127.0.0.1:$(portal_port)"
  fi
  cat <<EOF

=================================================================
  Deployment abgeschlossen. Version: $(image_tag)
=================================================================
  Kanzlei     : ${kanzlei%/}/staff/login
  Mandanten   : ${portal%/}/portal/login$proxy
  Admin-Zugang: siehe $ROOT/.admin-credentials.txt (falls neu angelegt)
                Nach erstem Login + TOTP-Setup die Datei sicher loeschen.
  n8n         : https://${N8N_HOST:-nicht-konfiguriert}/
                Eigentuemer beim ersten Mal ueber den Server anlegen:
                ssh -L 5678:$n8n:5678 <server>, dann http://localhost:5678/setup
                $weg
                API-Key danach in der Kanzlei unter Administration -> Einstellungen -> n8n eintragen.

  Naechste Schritte (docs/operations/initial-deploy.md, Nach der Installation):
    ./taxtronik doctor     # Konfiguration pruefen
    ./taxtronik logs app   # Logs der Kanzlei (Mandantenportal: portal)
    ./taxtronik update     # Updates einspielen
EOF
}

# Historischer Alias. Neue Installationen und bestehende Systeme verwenden
# denselben vollstaendigen Hauptweg `deploy`.
cmd_bootstrap() {
  warn "'./taxtronik bootstrap' ist nur noch ein Kompatibilitaetsalias. Bitte kuenftig './taxtronik deploy' verwenden."
  cmd_deploy "$@"
}
