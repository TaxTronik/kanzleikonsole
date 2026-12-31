#!/usr/bin/env bash
# =============================================================================
# Deployment-Oberflaeche — Teil der Operator-CLI (./taxtronik).
#
# DEPLOYMENT_METHOD, Domain-/E-Mail-Validierung, dynamische Traefik-Routen,
# Traefik-Image fuer den Deploy und oeffentlicher HTTPS-Smoke.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# ---------------------------------------------------------------------------
# Deployment-Oberflaeche (vorhandener Proxy oder verwaltetes Traefik)
# ---------------------------------------------------------------------------
deployment_method() {
  local configured="${DEPLOYMENT_METHOD:-$(get_env DEPLOYMENT_METHOD)}"
  case "${configured:-standard}" in
    standard|traefik) printf '%s' "${configured:-standard}" ;;
    *) return 1 ;;
  esac
}

valid_public_fqdn() {
  local host="${1,,}"
  (( ${#host} <= 253 )) &&
    [[ "$host" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

valid_setup_email() {
  local value="${1:-}"
  [[ "$value" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]
}

# $1 Name, $2 Regel, $3 Dienst, $4 Prioritaet, $5 Middlewares (leer: Vorgabe).
_traefik_router() {
  printf '    taxtronik-%s:\n      rule: "%s"\n' "$1" "$2"
  [[ -z "${4:-}" ]] || printf '      priority: %s\n' "$4"
  printf '      entryPoints: [websecure]\n'
  [[ -z "${5:-}" ]] || printf '      middlewares: [%s]\n' "$5"
  printf '      service: taxtronik-%s\n      tls:\n        certResolver: letsencrypt\n' "$3"
}

# Router eines Anwendungs-Hosts ($1 Name, $2 Host, $3 Dienst): grosse Anfragen (ab 1.000.000
# Byte) oder solche ohne Laengenangabe, die Skripte der Oberflaeche, Downloads und Seiten.
# Traefik zaehlt je Router: Haengen Downloads am Object Store, laufen die Seiten weiter.
_traefik_app_routers() {
  _traefik_router "$1-upload" \
    "Host(\`$2\`) && (HeaderRegexp(\`Content-Length\`, \`^[0-9]{7,}\$\`) || (!HeaderRegexp(\`Content-Length\`, \`^[0-9]\`) && (Method(\`POST\`) || Method(\`PUT\`) || Method(\`PATCH\`))))" \
    "$3" 90 'taxtronik-upload-absender, taxtronik-upload'
  _traefik_router "$1-skripte" \
    "Host(\`$2\`) && PathPrefix(\`/_next/static/\`) && (Method(\`GET\`) || Method(\`HEAD\`))" "$3" 80
  _traefik_router "$1-api" "Host(\`$2\`) && PathPrefix(\`/api/\`)" "$3" 20 'taxtronik-anfragen, taxtronik-inhalt'
  _traefik_router "$1" "Host(\`$2\`)" "$3" 10 'taxtronik-anfragen, taxtronik-inhalt'
}

# $1 Name, $2 Art der Grenze je Absender, danach ihre Angaben.
_traefik_je_absender() {
  printf '    %s:\n      %s:\n' "$1" "$2"
  printf '        %s\n' "${@:3}"
  printf '        sourceCriterion:\n          ipStrategy:\n            ipv6Subnet: 64\n'
}

# $1 Name, $2 groesster Inhalt einer Anfrage.
_traefik_puffer() {
  printf '    %s:\n      buffering:\n        disableResponseBuffer: true\n' "$1"
  printf '        maxRequestBodyBytes: %s\n        memRequestBodyBytes: 1048576\n' "$2"
}

# $1 Dienst, $2 Adresse im Docker-Netz.
_traefik_service() {
  printf '    taxtronik-%s:\n      loadBalancer:\n        servers:\n          - url: "%s"\n' "$1" "$2"
}

render_traefik_dynamic_config() {
  [[ "$(deployment_method)" == "traefik" ]] || return 0
  local staff_url portal_url staff_host portal_host n8n_host acme_email routen portal_dienst=app
  staff_url="${NEXTAUTH_URL:-$(get_env NEXTAUTH_URL)}"
  portal_url="${PORTAL_PUBLIC_URL:-$(get_env PORTAL_PUBLIC_URL)}"
  acme_email="${TRAEFIK_ACME_EMAIL:-$(get_env TRAEFIK_ACME_EMAIL)}"
  staff_host="$(url_hostname "$staff_url")"
  portal_host="$(url_hostname "$portal_url")"
  n8n_host="${N8N_HOST:-$(get_env N8N_HOST)}"
  staff_host="${staff_host,,}"; portal_host="${portal_host,,}"
  n8n_host="${n8n_host,,}"

  valid_public_fqdn "$staff_host" || \
    die "Traefik braucht eine gueltige Kanzlei-/Mitarbeiterportal-Domain in NEXTAUTH_URL."
  valid_public_fqdn "$portal_host" || \
    die "Traefik braucht eine gueltige Mandantenportal-Domain in PORTAL_PUBLIC_URL."
  valid_public_fqdn "$n8n_host" || \
    die "Traefik braucht eine gueltige n8n-Domain in N8N_HOST."
  [[ "$staff_host" != "$portal_host" && "$staff_host" != "$n8n_host" && "$portal_host" != "$n8n_host" ]] || \
    die "Kanzleiportal, Mandantenportal und n8n brauchen drei getrennte Domains."
  valid_setup_email "$acme_email" || \
    die "TRAEFIK_ACME_EMAIL fehlt oder ist ungueltig."

  if portal_vorgesehen; then portal_dienst=portal; fi
  routen="$(
    printf 'http:\n'
    printf '  middlewares:\n'
    # Was der Webprozess bekommt, ist vollstaendig: `buffering` sammelt jede Anfrage, bevor es
    # sie weitergibt, kleine im Speicher und grosse in /tmp (tmpfs in
    # docker-compose.traefik.yml). Antworten laufen durch; ein Export waere groesser als /tmp.
    #
    # Gezaehlt wird je Absender (IPv6 je /64 wie apps/web/src/server/rate-limit/ip-key.ts) und
    # je Route. Eine Seite kostet den Webprozess rund 20 ms, und er bearbeitet eine nach der
    # anderen: So viele Anfragen ein Absender zugleich offen hat, so lange warten die uebrigen.
    # Die Skripte einer Seite laedt der Browser alle auf einmal; sie zaehlen deshalb nicht dazu.
    # Wer auflegt, hat nichts mehr offen, belegt den Webprozess aber mit neuen Verbindungen;
    # dagegen zaehlt `taxtronik-takt` die Anfragen je Sekunde. `taxtronik-takt` und
    # `taxtronik-absender` haengen fuer alle Routen am Entrypoint (docker-compose.traefik.yml).
    _traefik_je_absender taxtronik-takt rateLimit 'average: 200' 'burst: 1000'
    _traefik_je_absender taxtronik-absender inFlightReq 'amount: 100'
    _traefik_je_absender taxtronik-anfragen inFlightReq 'amount: 30'
    _traefik_puffer taxtronik-inhalt 1048576
    _traefik_puffer taxtronik-upload 27262976
    # Ein Platz gilt ab den Kopfzeilen als belegt, auch wenn der Inhalt nie kommt. Wie viele
    # Uploads aller Absender zugleich laufen, begrenzt nur der tmpfs: Eine gemeinsame Zahl
    # sperrte alle uebrigen aus, solange der Virenscanner oder Object Store nicht antwortet.
    _traefik_je_absender taxtronik-upload-absender inFlightReq 'amount: 2'
    # Bis n8n einen Eigentuemer hat, macht sich der erste Aufrufer dazu. Der Name der Domain
    # steht mit dem Zertifikat in oeffentlichen Verzeichnissen: anlegen nur ueber den Server.
    printf '    taxtronik-nur-server:\n      ipAllowList:\n        sourceRange: [127.0.0.1/32]\n'
    printf '  routers:\n'
    # Versendete Prueflinks der Audit-Kette nennen die Portal-Adresse; berechnet
    # werden sie aus dem Protokoll der ganzen Kanzlei, also im Kanzleiprozess. Formulare
    # hat die Seite nicht.
    [[ "$portal_dienst" == app ]] || \
      _traefik_router portal-prueflink \
        "Host(\`$portal_host\`) && PathPrefix(\`/audit-verify/\`) && (Method(\`GET\`) || Method(\`HEAD\`))" app 120 \
        'taxtronik-anfragen, taxtronik-inhalt'
    _traefik_app_routers staff "$staff_host" app
    _traefik_app_routers portal "$portal_host" "$portal_dienst"
    # n8n unterscheidet weder Gross- und Kleinschreibung noch einen Schraegstrich am Ende. Ohne
    # Angabe ist die Laenge der Regel ihr Vorrang: Eine lange Domain ueberstimmte die Sperre.
    _traefik_router n8n-eigentuemer \
      "Host(\`$n8n_host\`) && PathRegexp(\`(?i)^/+rest/+owner/+setup\`)" n8n 100 'taxtronik-nur-server'
    _traefik_router n8n "Host(\`$n8n_host\`)" n8n 10
    printf '  services:\n'
    _traefik_service app http://app:3000
    [[ "$portal_dienst" == app ]] || _traefik_service portal http://portal:3000
    _traefik_service n8n http://n8n:5678
    printf 'tls:\n'
    printf '  options:\n'
    printf '    default:\n'
    printf '      minVersion: VersionTLS12\n'
    # Kein HTTP/2 (docker-compose.traefik.yml). Ein Handschlag mit P-521 kostet den Server
    # siebenmal so viel wie mit den drei hier, die alle Browser koennen.
    printf '      alpnProtocols: [http/1.1]\n'
    printf '      curvePreferences: [X25519MLKEM768, X25519, CurveP256]\n'
  )"
  # Lesbar fuer alle: Traefik laeuft im Container als root ohne DAC_OVERRIDE und liest
  # die Datei eines anderen Benutzers sonst nicht. Geheimnisse stehen nicht darin.
  datei_ersetzen "$TRAEFIK_DYNAMIC" "$routen"$'\n' 0644 || \
    die "Traefik-Routen konnten nicht geschrieben werden; die bisherigen bleiben."
  export TRAEFIK_DYNAMIC_CONFIG_PATH="$TRAEFIK_DYNAMIC"
}

provide_traefik_for_deploy() {
  [[ "$(deployment_method)" == "traefik" ]] || return 0
  info "Digest-gepinntes Traefik-Image beziehen"
  compose pull traefik || die "Traefik-Image konnte nicht bezogen werden."
}

smoke_public_frontend() {
  [[ "$(deployment_method)" == "traefik" ]] || return 0
  local staff_url="${NEXTAUTH_URL%/}/api/health"
  local portal_url="${PORTAL_PUBLIC_URL%/}/api/health"
  local n8n_url="https://${N8N_HOST}/healthz"
  info "Oeffentlichen Traefik-/TLS-Einstieg pruefen"
  for _ in {1..36}; do
    if curl -fsS --max-time 10 -o /dev/null "$staff_url" 2>/dev/null && \
       curl -fsS --max-time 10 -o /dev/null "$portal_url" 2>/dev/null && \
       curl -fsS --max-time 10 -o /dev/null "$n8n_url" 2>/dev/null; then
      info "Kanzleiportal, Mandantenportal und n8n sind per HTTPS bereit."
      return 0
    fi
    sleep 5
  done
  compose logs traefik --tail 100 || true
  warn "Oeffentlicher HTTPS-Smoke fehlgeschlagen. DNS, Provider-Firewall sowie Ports 80/443 pruefen."
  return 1
}
