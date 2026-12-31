#!/usr/bin/env bash
# =============================================================================
# .env lesen, schreiben und vervollstaendigen — Teil der Operator-CLI (./taxtronik).
#
# load_env/get_env/set_env/ensure_secret sowie die interaktive Vorbereitung
# fuer deploy/update (prepare_env_interactive, SMTP-, Cookie-Domain- und
# n8n-Domain-Abfragen).
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# ---------------------------------------------------------------------------
# .env laden / schreiben: Regeln und Schreiben stehen in betrieb.mts
# ---------------------------------------------------------------------------
# betrieb <bereich> <befehl> [<argument>...]; Geheimnisse nur auf stdin.
betrieb() {
  local rc=0
  BETRIEB_WURZEL="$ROOT" node --input-type=module-typescript -e "$BETRIEB_MTS" -- betrieb "$@" || rc=$?
  (( rc <= 2 || rc > 128 )) || \
    printf 'FEHLER: ./taxtronik braucht Node.js >=24.11.0 <25 (gefunden: %s).\n' "$(node --version 2>/dev/null || printf 'keines')" >&2
  return "$rc"
}

# Werte der .env, wie sie auf der Platte stehen, solange _ENV_STAND zur Datei passt.
declare -gA _ENV_WERTE=()
_ENV_STAND=""

# _env_aufruf <befehl> [<argument>...]: betrieb.mts auf $ENVFILE; das Ergebnis steht
# in _ENV_ERGEBNIS, und diese Shell kennt danach die Werte. rc 2: gescheitert,
# Ursache auf stderr. Geschrieben wird nacheinander, sonst stellte ein zweiter
# Aufruf den alten Stand wieder her. Die Sperre liegt auf dem Verzeichnis, weil
# jeder Aufruf die Datei ersetzt; sie endet mit dem Kindprozess, damit das
# Aufraeumen nach einem Abbruch (notfall_traps) sie nicht erbt.
_env_aufruf() {
  local i
  local -a zeilen
  mapfile -t zeilen < <(
    if [[ "$1" != lesen ]]; then
      { exec 5<"${ENVFILE%/*}" && flock -w 30 5; } || die "$ENVFILE ist durch einen anderen Aufruf gesperrt."
    fi
    betrieb env "$1" "$ENVFILE" "${@:2}" --werte
  )
  wait "$!" || return 2
  _ENV_ERGEBNIS="${zeilen[0]%% *}"
  _ENV_STAND="$ENVFILE ${zeilen[0]#* }"
  _ENV_WERTE=()
  for (( i = 1; i < ${#zeilen[@]}; i += 2 )); do _ENV_WERTE["${zeilen[i]}"]="${zeilen[i+1]}"; done
}

# Vor mehreren get_env in Folge: In $(...) gelesene Werte gehen dem Aufrufer verloren.
env_einlesen() {
  [[ "$_ENV_STAND" != "$ENVFILE $(TZ=UTC0 stat -Lc '%d:%i:%s:%y' -- "$ENVFILE" 2>/dev/null)" ]] || return 0
  _env_aufruf lesen
}

load_env() {
  local key
  [[ -f "$ENVFILE" ]] || die "$ENVFILE nicht gefunden. Prod: ./taxtronik deploy. Dev: ./scripts/setup.sh"
  chmod 0600 "$ENVFILE" || die "Dateirechte fuer $ENVFILE konnten nicht auf 0600 gesetzt werden."
  env_einlesen || die "$ENVFILE konnte nicht gelesen werden."
  for key in "${!_ENV_WERTE[@]}"; do export "$key=${_ENV_WERTE[$key]}"; done
}

require_env() {
  local missing=()
  for key in "$@"; do [[ -z "${!key:-}" ]] && missing+=("$key"); done
  (( ${#missing[@]} > 0 )) && die "Pflichtwerte fehlen in .env: ${missing[*]}"
  return 0   # explizit: (( 0 )) && ... gibt sonst Status 1 -> set -e bricht ab
}

# Wert aus .env lesen OHNE shell-Variablen (für Render/Checks vor load_env).
# Ein fehlender Schluessel ist leer (rc 0). Ein Lesefehler erscheint auf stderr
# und liefert rc 2, statt wie "nicht gesetzt" auszusehen (frueher maskiert).
get_env() {
  [[ -f "$ENVFILE" ]] || return 0
  env_einlesen || {
    printf 'FEHLER: %s konnte nicht gelesen werden; Wert von %s unbekannt.\n' "$ENVFILE" "$1" >&2
    return 2
  }
  printf '%s\n' "${_ENV_WERTE[$1]:-}"
}

# N-1: base64url statt Standard-Base64 — Werte landen u. a. in der Postgres-
# URL; ein '/' im Passwort würde den URL-Password-Teil terminieren.
rand_b64() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 "$bytes" | tr -d '=\n' | tr '+/' '-_'
  else
    head -c "$bytes" /dev/urandom | base64 | tr -d '=\n' | tr '+/' '-_'
  fi
}

# datei_ersetzen <ziel> <inhalt> [<modus>]: ganz oder gar nicht. rc 1: Das Ziel
# ist unveraendert, keine Teilkopie bleibt; der Aufrufer meldet den Fehler.
# Eine Gruppe { printf ...; printf ...; } >datei meldet nur ihren letzten Befehl,
# und set -e gilt darin nicht, sobald ein Aufrufer sie mit if, && oder || prueft:
# Auf voller Platte trat so eine leere Datei an die Stelle der .env. Kontingente
# und Netzlaufwerke melden einen Fehler oft erst beim Wegschreiben (fsync). Der
# Inhalt steht nie in einer Kommandozeile. Gleicher Inhalt wird nicht neu
# geschrieben: Jeder Compose-Aufruf erzeugt die Traefik-Routen, auch `stop` auf
# voller Platte.
datei_ersetzen() {
  local ziel="$1" inhalt="$2" modus="${3:-0600}"
  # Scheitert chmod (Datei eines anderen Eigentuemers), wird sie doch ersetzt.
  if [[ ! -L "$ziel" ]] && _datei_hat_inhalt "$ziel" "$inhalt" && chmod "$modus" -- "$ziel" 2>/dev/null; then
    return 0
  fi
  # Eigener Prozess, weil seine Traps die des Aufrufers nicht beruehren duerfen.
  (
    _datei_entwurf="$(mktemp "$ziel.tmp.XXXXXX")" || exit 1
    entwurf_loeschen_bei_ende _datei_entwurf
    { printf '%s' "$inhalt" >"$_datei_entwurf" && datei_wegschreiben "$_datei_entwurf" && \
      _datei_hat_inhalt "$_datei_entwurf" "$inhalt" && chmod "$modus" -- "$_datei_entwurf" && \
      mv -f -- "$_datei_entwurf" "$ziel"; } || exit 1
  )
}

# entwurf_loeschen_bei_ende <variable>: Die Subshell loescht die Datei, die
# <variable> nennt, auch nach Strg-C, SIGTERM oder geschlossenem Terminal; oft
# enthaelt sie Geheimnisse. Der EXIT-Trap allein reicht nicht: Ein geschlossenes
# Terminal sendet SIGHUP meist zweimal (Kernel und Login-Shell), und das zweite
# beendete das Aufraeumen. Danach endet die Subshell an demselben Signal, sonst
# liefe der Aufrufer nach Strg-C weiter.
entwurf_loeschen_bei_ende() {
  local signal loeschen="rm -f -- \"\$$1\""
  # shellcheck disable=SC2064 # Name der Variablen und Signal jetzt einsetzen, ihr Wert gilt beim Ende
  trap "$loeschen" EXIT
  for signal in HUP INT TERM; do
    # shellcheck disable=SC2064 # wie oben
    trap "trap '' HUP INT TERM; $loeschen; trap - EXIT $signal; kill -$signal \"\$BASHPID\"" "$signal"
  done
}

# fsync mit Schreibfehlern als rc; `sync <datei>` verweigert Git Bash unter Windows.
datei_wegschreiben() { dd if=/dev/null of="$1" conv=notrunc,fsync status=none; }

_datei_hat_inhalt() { cmp -s -- "$1" <(printf '%s' "$2" 2>/dev/null); }

# env_neu_anlegen [<funktion>]: Neue .env neben ihrem Platz aufbauen, <funktion>
# ergaenzt sie; erst fertig kommt sie an ihren Platz. Nach einem Fehler dazwischen
# gaelte sonst die blosse Vorlage beim naechsten Aufruf als Konfiguration, und die
# Antworten aus dem Initialsetup waeren verloren. SECRET_BOX_KEY entsteht nur hier:
# In einer vorhandenen .env machte ein neuer Wert die Daten unlesbar, die mit
# AUTH_SECRET verschluesselt sind; dort ist zuerst ein Re-Wrap noetig.
# shellcheck disable=SC2120 # Funktion optional: provision.sh uebergibt sie, ohne Assistent bleibt die Vorlage
env_neu_anlegen() {
  [[ -f "$ROOT/.env.example" ]] || die ".env.example fehlt."
  # Links von `||` gilt set -e nicht: Jeder Schritt beendet den Block selbst.
  # set_env und die Funktion schreiben in die Datei, die ENVFILE nennt. Endet eine
  # Funktion mit die, sieht der EXIT-Trap noch deren lokale Variablen: Der Name des
  # Entwurfs darf dort nicht vorkommen.
  (
    _env_entwurf="$ENVFILE.tmp.$BASHPID"
    entwurf_loeschen_bei_ende _env_entwurf
    rm -f -- "$_env_entwurf"
    ENVFILE="$_env_entwurf" _env_aufruf create "$ROOT/.env.example" SECRET_BOX_KEY 32 || \
      die ".env.example konnte nicht kopiert werden."
    (( $# == 0 )) || ENVFILE="$_env_entwurf" "$@"
    mv -f -- "$_env_entwurf" "$ENVFILE"
  ) || die "$ENVFILE wurde nicht angelegt (Meldung oben; freier Speicherplatz, Rechte). Nach der Korrektur denselben Befehl wiederholen."
}

# set_env KEY <wert> [KEY <wert>...]: alle Werte in einem Schreibvorgang, woertlich;
# ersetzt jede Zeile KEY=..., haengt sonst an. Kein Wert erreicht eine
# Kommandozeile: Dort waere er fuer jeden lokalen Benutzer in der Prozessliste
# lesbar (TCMS Stufe 2: Tokens und private Schluessel).
set_env() {
  local i key value
  for (( i = 1; i < $#; i += 2 )); do
    key="${!i}" value="${*:i+1:1}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "Ungueltiger .env-Schluessel: $key"
    # Hier geprueft, weil der Umbruch im Datenstrom an betrieb.mts das naechste Feld beginnt.
    [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || \
      die "$key: Wert darf keinen Zeilenumbruch enthalten; .env bleibt unveraendert."
  done
  (( $# == 2 )) || key="der bisherige Inhalt"
  _env_aufruf set < <(printf '%s\n' "$@") || \
    die "$ENVFILE konnte nicht geschrieben werden; $key bleibt unveraendert."
}

env_entfernen() {
  _env_aufruf unset "$1" || die "$1 konnte nicht aus $ENVFILE entfernt werden; die Datei ist unveraendert."
}

# Fuellt nur leere Secrets. Bekannte Dev-/CI-Defaults (dieselbe Liste wie das
# Prod-Gate in @taxtronik/config) werden gemeldet, aber nicht ersetzt: DB-/n8n-
# Zugaenge liegen auch in bestehenden Volumes und AUTH_SECRET kann Legacy-Secret-
# Box-Ciphertexte schuetzen.
ensure_secret() {
  # Ein Lesefehler darf nie als "leer" gelten: Sonst ersetzte ein neu
  # generiertes Secret einen vorhandenen Wert (DB-/n8n-Zugaenge, Box-Wurzel).
  _env_aufruf ensure "$1" "$2" || \
    die "$1: $ENVFILE nicht lesbar oder nicht schreibbar; es wird kein neues Secret erzeugt."
  case "$_ENV_ERGEBNIS" in
    generated) info "$1 generiert." ;;
    weak) warn "$1 ist ein bekannter Dev-/CI-Default, den die App in Produktion ablehnt; kontrolliert rotieren (docs/operations/secret-rotation.md)." ;;
  esac
}

configure_smtp_interactive() {
  local host_def port_def from_def input needs=0

  [[ -z "${SMTP_HOST:-}" || -z "${SMTP_PORT:-}" || -z "${SMTP_FROM:-}" ]] && needs=1
  smtp_points_to_dev_mailhog "${SMTP_HOST:-}" "${SMTP_PORT:-}" && needs=1
  (( needs == 1 )) || return 0

  if [[ ! -t 0 ]]; then
    warn "SMTP ist nicht produktionsbereit (Mailhog/localhost:1025 ist nur Dev) — bitte SMTP_HOST/SMTP_PORT/SMTP_FROM in .env setzen."
    return 0
  fi

  host_def="${SMTP_HOST:-smtp.example.de}"
  port_def="${SMTP_PORT:-587}"
  from_def="${SMTP_FROM:-noreply@example.de}"
  if smtp_points_to_dev_mailhog "$host_def" "$port_def"; then
    host_def="smtp.example.de"
    port_def="587"
  fi
  [[ "$from_def" == *"example.local"* ]] && from_def="noreply@example.de"

  read -rp "SMTP-Host (Prod-Relay; Mailhog nur Dev) [$host_def]: " input || true
  set_env SMTP_HOST "${input:-$host_def}"
  read -rp "SMTP-Port [$port_def]: " input || true
  set_env SMTP_PORT "${input:-$port_def}"
  read -rp "SMTP-Absender [$from_def]: " input || true
  set_env SMTP_FROM "${input:-$from_def}"
}

url_hostname() {
  local url="${1:-}" authority
  [[ "$url" == *://* ]] || return 0
  authority="${url#*://}"
  authority="${authority%%/*}"
  authority="${authority##*@}"
  if [[ "$authority" == \[*\]* ]]; then
    authority="${authority#\[}"; authority="${authority%%\]*}"
  else
    authority="${authority%%:*}"
  fi
  printf '%s' "$authority"
}

validate_cookie_domains_or_die() {
  local staff_dom portal_dom portal_url
  env_einlesen || die "$ENVFILE konnte nicht gelesen werden."
  staff_dom="$(get_env STAFF_COOKIE_DOMAIN)"
  portal_dom="$(get_env PORTAL_COOKIE_DOMAIN)"
  portal_url="$(get_env PORTAL_PUBLIC_URL)"

  [[ -z "$staff_dom" && -z "$portal_dom" ]] && return 0
  # B4: Einseitige Cookie-Domains sind wie im App-Schema nur eine Warnung (beide
  # Surfaces teilen sich dann den Hostnamen); die uebrigen Regeln entfallen dann.
  if [[ -z "$staff_dom" || -z "$portal_dom" ]]; then
    warn "STAFF_COOKIE_DOMAIN und PORTAL_COOKIE_DOMAIN sind nur einseitig gesetzt: keine Cookie-Trennung zwischen Kanzlei- und Mandantenportal. Beide setzen oder beide leeren."
    return 0
  fi
  [[ -n "$portal_url" ]] || \
    die "PORTAL_PUBLIC_URL muss gesetzt sein, wenn STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN gesetzt sind."
  [[ "$staff_dom" != "$portal_dom" ]] || \
    die "STAFF_COOKIE_DOMAIN und PORTAL_COOKIE_DOMAIN muessen unterschiedliche Subdomains sein."
  [[ "$staff_dom" != .* && "$portal_dom" != .* ]] || \
    die "STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN duerfen keine Parent-Domain mit fuehrendem Punkt sein."
  [[ "$staff_dom" != *"://"* && "$portal_dom" != *"://"* && "$staff_dom" != *"/"* && "$portal_dom" != *"/"* && "$staff_dom" != *":"* && "$portal_dom" != *":"* ]] || \
    die "STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN sind reine Hostnames, keine URLs, Pfade oder host:port-Werte."
}

configure_surface_domains_interactive() {
  load_env
  local input portal_url staff_dom portal_dom staff_host portal_host
  portal_url="${PORTAL_PUBLIC_URL:-}"

  if [[ -t 0 && -z "$portal_url" ]]; then
    read -rp "Oeffentliche Mandantenportal-URL (PORTAL_PUBLIC_URL, leer = Single-Host) []: " input || true
    if [[ -n "$input" ]]; then
      set_env PORTAL_PUBLIC_URL "$input"
      portal_url="$input"
    fi
  fi

  staff_dom="${STAFF_COOKIE_DOMAIN:-}"
  portal_dom="${PORTAL_COOKIE_DOMAIN:-}"
  if [[ -t 0 ]]; then
    staff_host="$(url_hostname "${NEXTAUTH_URL:-}")"
    portal_host="$(url_hostname "$portal_url")"
    if [[ -z "$portal_url" ]]; then
      staff_host=""
      portal_host=""
    fi

    if [[ -z "$staff_dom" ]]; then
      read -rp "Kanzlei-Cookie-Domain (STAFF_COOKIE_DOMAIN, nur Hostname) [$staff_host]: " input || true
      set_env STAFF_COOKIE_DOMAIN "${input:-$staff_host}"
    fi
    if [[ -z "$portal_dom" ]]; then
      read -rp "Mandanten-Cookie-Domain (PORTAL_COOKIE_DOMAIN, nur Hostname) [$portal_host]: " input || true
      set_env PORTAL_COOKIE_DOMAIN "${input:-$portal_host}"
    fi
  else
    if [[ -z "$staff_dom" || -z "$portal_dom" ]]; then
      warn "STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN nicht vollstaendig gesetzt (Single-Host oder manuell in .env setzen)."
    fi
  fi

  validate_cookie_domains_or_die
  if [[ -t 0 && -z "$(get_env STAFF_COOKIE_DOMAIN)" && -z "$(get_env PORTAL_COOKIE_DOMAIN)" ]]; then
    warn "Single-Host-Deploy gewaehlt: STAFF_COOKIE_DOMAIN/PORTAL_COOKIE_DOMAIN bleiben leer."
  fi
}

configure_n8n_domain_interactive() {
  load_env
  local host="${N8N_HOST:-}" input="" staff_host portal_host
  staff_host="$(url_hostname "${NEXTAUTH_URL:-}")"
  portal_host="$(url_hostname "${PORTAL_PUBLIC_URL:-}")"
  staff_host="${staff_host,,}"; portal_host="${portal_host,,}"

  if valid_public_fqdn "${host,,}" && [[ "${host,,}" != "$staff_host" && "${host,,}" != "$portal_host" ]]; then
    [[ "$host" == "${host,,}" ]] || set_env N8N_HOST "${host,,}"
    [[ "${N8N_WEBHOOK_URL:-}" == "https://${host,,}/" ]] || set_env N8N_WEBHOOK_URL "https://${host,,}/"
    [[ "${N8N_PROXY_HOPS:-}" =~ ^[1-9][0-9]*$ ]] || set_env N8N_PROXY_HOPS 1
    return 0
  fi
  if [[ ! -t 0 ]]; then
    warn "N8N_HOST fehlt/ist ungueltig; eigene n8n-Domain in .env setzen."
    return 0
  fi
  while :; do
    read -rp 'n8n-Administration (vollstaendige eigene Domain, z. B. n8n.taxtronik.de): ' input || true
    input="${input,,}"
    if valid_public_fqdn "$input" && [[ "$input" != "$staff_host" && "$input" != "$portal_host" ]]; then break; fi
    warn "n8n-Domain muss gueltig und von Kanzlei- und Mandantenportal verschieden sein."
  done
  set_env N8N_HOST "$input" N8N_WEBHOOK_URL "https://${input}/" N8N_PROXY_HOPS 1
}

# ---------------------------------------------------------------------------
# .env-Vorbereitung (deploy/update). Stellt sicher, dass der Server
# eine vollstaendige PROD-.env hat, OHNE dass der Operator vorher von Hand
# editieren muss: generiert fehlende Secrets, fragt interaktiv die oeffentliche
# URL ab und backt die generierten DB-Passwoerter in die DATABASE-URLs.
# ---------------------------------------------------------------------------

# Generierte DB-Passwoerter in DATABASE_URL / DATABASE_APP_URL einsetzen, aber
# NUR wenn die URL noch den Platzhalter enthaelt (sonst: eine vom Operator
# bewusst gesetzte URL, z. B. externe DB, wird bewahrt). Host-seitige Tools
# (provision, backup:run) lesen die URL direkt aus .env; Container-ENV wird von
# docker-compose.app.yml ohnehin ueberschrieben.
bake_db_urls_into_env() {
  local pg_pw app_pw cur_db cur_app
  env_einlesen || die "$ENVFILE konnte nicht gelesen werden."
  pg_pw="$(get_env POSTGRES_PASSWORD)"; app_pw="$(get_env TAXTRONIK_APP_PASSWORD)"
  cur_db="$(get_env DATABASE_URL)";     cur_app="$(get_env DATABASE_APP_URL)"
  [[ -n "$pg_pw"  && ( -z "$cur_db"  || "$cur_db"  == *'$'"{POSTGRES_PASSWORD}"* ) ]] && \
    set_env DATABASE_URL     "postgresql://taxtronik:${pg_pw}@localhost:5432/taxtronik?schema=public"
  [[ -n "$app_pw" && ( -z "$cur_app" || "$cur_app" == *'$'"{TAXTRONIK_APP_PASSWORD}"* ) ]] && \
    set_env DATABASE_APP_URL "postgresql://taxtronik_app:${app_pw}@localhost:5432/taxtronik?schema=public"
  return 0
}

# Interaktive .env-Vorbereitung fuer deploy/update.
prepare_env_interactive() {
  local deploy_channel=""
  # Das doctor-Gate prueft hier nur die Konfiguration. Den Live-Zustand der
  # DB-Rollen und Container (S-01) stellt der Ablauf erst danach her.
  local _TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY=1
  if [[ ! -f "$ENVFILE" ]]; then
    info ".env fehlt — aus Vorlage anlegen"
    # shellcheck disable=SC2119 # ohne Funktion: Vorlage samt SECRET_BOX_KEY
    env_neu_anlegen
  fi
  chmod 0600 "$ENVFILE" || die "Dateirechte fuer $ENVFILE konnten nicht auf 0600 gesetzt werden."
  deploy_channel="$(deployment_channel 2>/dev/null || true)"
  [[ "$deploy_channel" == "source" || "$deploy_channel" == "release" ]] || \
    die "TAXTRONIK_DEPLOY_CHANNEL muss source oder release sein."
  set_env TAXTRONIK_DEPLOY_CHANNEL "$deploy_channel"
  if [[ "$deploy_channel" == "source" ]]; then
    # Erst bestimmen, dann schreiben: Ohne gueltigen HEAD bleibt die .env
    # unveraendert, statt TAXTRONIK_VERSION leer zu ueberschreiben.
    local source_version=""
    source_version="$(source_version_for_checkout)" || \
      die "Source-Kennung nicht bestimmbar; TAXTRONIK_VERSION in $ENVFILE bleibt unveraendert."
    set_env TAXTRONIK_IMAGE_PREFIX taxtronik TAXTRONIK_VERSION "$source_version"
  fi
  # Prod-Default (NODE_ENV, TAXTRONIK_VERSION) + fehlende Secrets generieren.
  doctor --fix >/dev/null || true
  bake_db_urls_into_env

  # Nur veröffentlichte Releases brauchen eine manuell gewählte SemVer. Source
  # ist bereits oben automatisch an den exakten Git-Commit gebunden.
  if [[ "$deploy_channel" == "release" && -z "$(get_env TAXTRONIK_VERSION)" ]]; then
    if [[ -t 0 ]]; then
      local release_version=""
      while :; do
        read -rp "Veroeffentlichte Release-Version (SemVer X.Y.Z): " release_version || true
        [[ "$release_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && break
        warn "Bitte den exakten Tag eines veroeffentlichten Releases eingeben."
      done
      set_env TAXTRONIK_VERSION "$release_version"
    else
      warn "TAXTRONIK_VERSION fehlt (kein TTY) — explizit auf einen Release setzen."
    fi
  fi

  # Einzige Angabe, die wir nicht raten duerfen: die oeffentliche Staff-URL.
  # Nur nachfragen, falls leer/localhost UND stdin ein TTY ist (CI vorher setzen).
  load_env
  if [[ -z "${NEXTAUTH_URL:-}" || "$NEXTAUTH_URL" == *localhost* || "$NEXTAUTH_URL" == *127.0.0.1* ]]; then
    local def="${NEXTAUTH_URL:-https://$(hostname 2>/dev/null || echo localhost)}"
    if [[ -t 0 ]]; then
      local input=""
      read -rp "Oeffentliche Staff-URL (NEXTAUTH_URL) [$def]: " input || true
      set_env NEXTAUTH_URL "${input:-$def}"
    else
      warn "NEXTAUTH_URL ist leer/localhost (kein TTY) — bitte spaeter in .env setzen."
    fi
  fi

  configure_smtp_interactive

  # Risk-Layer-Engine (optional, §4): URL + Bearer-Token. Beide oder keines,
  # sonst wirft die ENV-Validierung beim Backup-Schritt. Token min 32 Zeichen.
  # prompt() fragt nur bei TTY und nur, wenn der Wert noch ungesetzt ist.
  configure_surface_domains_interactive

  configure_n8n_domain_interactive

  configure_risk_layer_interactive

  # Tax-CMS (TCMS Stufe 2): fehlender Modus wird disabled; managed erhaelt
  # fehlende Geheimnisse, nie eine stille Rotation vorhandener.
  configure_tcms_for_env

  # fibu (ADR 0016): wie Tax-CMS; managed erhaelt fehlende Geheimnisse und
  # einmalig den Siegel-Schluesselring, nie eine stille Rotation vorhandener.
  configure_fibu_for_env

  reconcile_n8n_encryption_key_from_volume

  # Schluss-Check (read-only). Bleiben blockierende Fehler, Klartext + Abbruch.
  if ! doctor >/dev/null; then
    doctor
    die ".env noch unvollstaendig — siehe doctor-Ausgabe oben (Tipp: ./taxtronik doctor --fix)."
  fi
  info ".env bereit (Prod)."
}
