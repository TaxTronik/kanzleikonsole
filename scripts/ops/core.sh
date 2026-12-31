#!/usr/bin/env bash
# =============================================================================
# Grundlagen — Teil der Operator-CLI (./taxtronik).
#
# Ausgabe (info/warn/die), require_cmd, Prod-Preflight (assert_production_env,
# preflight_common) und der interaktive prompt-Helper.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# ---------------------------------------------------------------------------
# Ausgabe-Helper
# ---------------------------------------------------------------------------
# `|| true`: Eine Meldung, die sich nicht schreiben laesst, beendet keinen Lauf.
# Der Zeitplan protokolliert auf dieselbe Platte wie seine Sicherungen; war sie
# voll, brach er vor der Rotation ab, die wieder Platz schafft.
info() { printf '\n[%s] %s\n' "$(date +'%Y-%m-%d %H:%M:%S')" "$*" || true; }
warn() { printf '[%s] !! %s\n' "$(date +'%Y-%m-%d %H:%M:%S')" "$*" || true; }
die()  { echo "FEHLER: $*" >&2; exit 1; }
require_cmd() { command -v "$1" >/dev/null 2>&1 || die "Command '$1' nicht gefunden."; }

# notfall_traps <Funktion> <Bedingung ...>: Bei jeder Bedingung (EXIT, HUP, INT,
# TERM) endet der Lauf, und "<Funktion> <Exit-Code> <Bedingung>" raeumt in einer
# frischen bash mit eigener Sitzung auf. Im laufenden Prozess ginge das nicht
# verlaesslich:
# - Strg-C erreicht die ganze Prozessgruppe des Terminals. docker, git und node
#   richten eigene Handler ein und brechen beim zweiten Strg-C ab, auch wenn die
#   Shell das Signal ignoriert.
# - Trifft ein Signal eine Funktion oder $(...), verliert bash 5.2 gelegentlich
#   den Funktionskontext: `local` scheitert, und set -u beendet das Aufraeumen.
# - Trifft ein zweites Signal auf ein `trap 'exit 129' HUP`, laesst bash 5.2 den
#   EXIT-Trap gelegentlich aus.
# Funktionen und Einstellungen stehen ab jetzt fest (notfall_skript): Ein
# Rollback wechselt danach den Checkout. Was sich noch aendert, liest das
# Aufraeumen nur aus exportierten Variablen.
# - Ein eben abgezweigter Kindprozess kennt die Traps noch fuer einen Moment. Nur
#   der Lauf selbst raeumt auf, sonst starteten die Dienste zweimal.
# `kill` auf die urspruengliche PID beendet nur das Warten auf das Aufraeumen: Es
# laeuft immer als Kindprozess. Mit exec bliebe es unter cron, timeout oder aus
# einem Skript derselbe Prozess, und sonst wartete setsid statt darauf auf ein
# beliebiges Kind der Shell. Bis das Kind besteht, wirkt auch SIGTERM nicht; env
# laesst es fuer das Aufraeumen selbst wieder zu.
notfall_traps() {
  local funktion="$1" datei fd bedingung code
  local -a frisch=(setsid --wait env --default-signal=TERM "$BASH")
  shift
  # Schon vor dem Schreiben entfernt und nur ueber den Dateideskriptor lesbar:
  # Auch auf vollem Datentraeger bleibt nichts liegen.
  # shellcheck disable=SC2015 # die gilt fuer jeden gescheiterten Schritt davor
  datei="$(mktemp)" && exec {fd}<>"$datei" && rm -f -- "$datei" && \
    notfall_skript "$funktion" >"/dev/fd/$fd" || \
    die "Aufraeumen fuer den Abbruchfall nicht vorbereitet (freier Speicherplatz in ${TMPDIR:-/tmp})."
  "${frisch[@]}" -n "/dev/fd/$fd" || \
    die "Aufraeumen fuer den Abbruchfall nicht ausfuehrbar (setsid aus util-linux, env aus coreutils ab 8.31, bash $BASH_VERSION)."
  for bedingung in "$@"; do
    case "$bedingung" in
      EXIT)
        # shellcheck disable=SC2016 # wertet erst der Trap aus
        code='"$_NOTFALL_CODE"'
        ;;
      HUP) code=129 ;;
      INT) code=130 ;;
      TERM) code=143 ;;
      *) die "Unbekannte Bedingung fuer das Aufraeumen: $bedingung" ;;
    esac
    # shellcheck disable=SC2064 # PID, Befehl und Exit-Code stehen jetzt fest.
    trap "_NOTFALL_CODE=\$?; [[ \$BASHPID == $BASHPID ]] || exit $code
      trap '' HUP INT TERM PIPE; trap - EXIT
      ${frisch[*]@Q} /dev/fd/$fd $code $bedingung </dev/null &
      trap - TERM; wait \$!; exit \$?" "$bedingung"
  done
}

# Quelltext aller Funktionen. Die Dateien haben beim Laden keine Seitenwirkung.
# Nicht `declare -f`: bash 5.2 gibt ein Here-Dokument in einer if-Bedingung so
# aus, dass es sich nicht mehr einlesen laesst.
notfall_funktionen() { cat -- "$ROOT"/scripts/ops/*.sh; }

# Alle Funktionen und nicht exportierten Variablen der Shell als Skript, das
# "$1 <Argumente>" aufruft. Exportierte Variablen erbt der neue Prozess; was
# bash selbst setzt, bleibt weg. Die gelesene .env (Geheimnisse) ist darin leer,
# das Aufraeumen liest sie bei Bedarf neu.
notfall_skript() {
  local _ENV_STAND=""
  local -A _ENV_WERTE=()
  local -a _notfall_namen
  mapfile -t _notfall_namen < <(
    LC_ALL=C comm -23 <(compgen -v | LC_ALL=C sort -u) <(compgen -e | LC_ALL=C sort -u) | \
      grep -vxE '_|_notfall_namen|BASH.*|COMP_.*|DIRSTACK|EPOCH.*|EUID|FUNCNAME|GROUPS|HISTCMD|LINENO|PIPESTATUS|PPID|S?RANDOM|SECONDS|SHELLOPTS|UID')
  notfall_funktionen || return 1
  # Namen ohne Wert (`local x`) meldet declare als fehlend.
  declare -p "${_notfall_namen[@]}" 2>/dev/null || true
  printf 'set -euo pipefail\n%s "$@"\n' "$1"
}

# Am Anfang eines Aufraeumens, das Dienste wieder startet: Ein geschlossenes
# Terminal sendet SIGHUP meist zweimal (Kernel und Login-Shell), Strg-C wird oft
# wiederholt, und hinter `| tee` folgt SIGPIPE; nichts davon beendet es, SIGTERM
# schon. Ohne Terminal gehen Meldungen nach /dev/null, damit kein Start an
# seiner Ausgabe scheitert.
shield_exit_cleanup() {
  trap '' HUP INT PIPE
  trap - EXIT TERM
  set +e
  printf '\n' 2>/dev/null || exec >/dev/null 2>&1
}

# deploy, update, rollback, restore, die Sicherungen und die tcms-Befehle
# restore, setup, disable und rotate-* starten, stoppen oder ersetzen dieselben
# Dienste; viele aendern auch die .env, deploy, update und rollback dazu
# Checkout und $STATE. doctor --fix aendert nur die .env, setzte neben einem
# Rollback aber wieder die Version des Checkouts. Deshalb laeuft nur einer davon,
# und jeder laedt die .env erst mit der Sperre: Ein Lauf davor kann sie geaendert haben.
# Dateideskriptor 6 bleibt bis zum Ende offen, auch im Aufraeumen nach einem
# Abbruch (notfall_traps) und im aktualisierten Operator, der ein Update
# fortsetzt (reexec_updated_operator): Beide erben die Sperre. Git startet im
# Hintergrund ein Aufraeumen des Repositorys, das einen gescheiterten Lauf
# ueberlebt; clone, fetch und merge laufen deshalb ueber git_ohne_sperren.
# $1: Wartezeit in Sekunden. Geplante Sicherungen warten laenger.
dienstlauf_sperren() {
  local datei="$STATE.lock" frist="${1:-3}"
  require_cmd flock
  if [[ ! /dev/fd/6 -ef "$datei" ]]; then
    exec 6>>"$datei" || die "Sperrdatei $datei nicht schreibbar; nichts veraendert."
  fi
  if flock -n 6; then return 0; fi
  (( frist < 60 )) || info "Ein anderer Betriebslauf ist noch aktiv; bis zu $((frist / 60)) Minuten auf sein Ende warten"
  flock -w "$frist" 6 || die "Ein anderer Betriebslauf (deploy, update, rollback, Sicherung, Restore, doctor --fix oder tcms setup/disable/rotate) ist noch nicht beendet, moeglicherweise sein Aufraeumen nach einem Abbruch. Das Ende abwarten, dann wiederholen; nichts veraendert."
}

# Nach Erfolg und waehrend der Wartezeit von rotate-key.
dienstlauf_freigeben() { flock -u 6; }

# git ohne die Sperren dieses Laufs: Dateideskriptor 6 und die fibu-Sperre
# (fibu_sperren). Deren Nummer vergibt bash, und nach reexec_updated_operator ist
# sie nur geerbt; deshalb wird der Deskriptor an seiner Datei erkannt. Die
# Subshell schliesst nur ihre Kopien, der Lauf behaelt beide Sperren.
git_ohne_sperren() (
  exec 6>&-
  for fd in /proc/self/fd/*; do
    [[ "$fd" -ef "$FIBU_SECRETS_DIR/sperre" ]] || continue
    fd="${fd##*/}"
    exec {fd}>&-
  done
  git "$@"
)

assert_production_env() {
  [[ "${NODE_ENV:-production}" == "production" ]] || \
    die "NODE_ENV muss fuer Operator-Skripte 'production' sein (aktuell: ${NODE_ENV:-unset}). Server nutzt ./taxtronik deploy, nicht scripts/setup.sh."
  [[ "${DATABASE_URL:-}" != "${DATABASE_APP_URL:-}" ]] || \
    die "DATABASE_URL und DATABASE_APP_URL duerfen nicht identisch sein (RLS-Backstop)."
}

preflight_common() {
  require_cmd docker
  require_cmd node
  require_cmd curl
  # N8N_HMAC_SECRET ist nur bei Legacy-Callbacks oder N8N_WEBHOOK_BASE_URL
  # Pflicht (B4); das prueft das App-Schema vor Backup und Migration.
  require_env \
    POSTGRES_PASSWORD TAXTRONIK_APP_PASSWORD AUTH_SECRET SECRET_BOX_KEY \
    S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY N8N_ENCRYPTION_KEY N8N_DB_PASSWORD \
    N8N_RUNNERS_AUTH_TOKEN
}

# prompt LABEL VAR [DEFAULT]: interaktiv erfragen, falls VAR noch ungesetzt und
# stdin ein TTY ist. Nicht-interaktive Aufrufe (CI) uebernehmen Env-Variablen.
prompt() {
  local label="$1" var="$2" def="${3:-}" input
  [[ -n "${!var:-}" ]] && return 0
  [[ -t 0 ]] || return 0
  read -rp "$label [$def]: " input || true
  printf -v "$var" '%s' "${input:-$def}"
}
