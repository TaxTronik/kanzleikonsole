#!/usr/bin/env bash
# =============================================================================
# fibu (Finanzbuchfuehrung) — Teil der Operator-CLI (./taxtronik).
#
# Betrieb des headless Dienstes fibu (Repo TaxTronik/fibu, ADR 0016) nach dem
# Muster des Tax-CMS (scripts/ops/tcms.sh): Besitzvertrag managed/external/
# disabled, eigene interne Netze, Images nur per Digest aus dem signierten
# Release-Stand, Rotation von Dienst-Token und Akteursschluessel mit
# Ueberlappung, Sicherung und Wiederherstellung der fibu-Datenbank.
#
# Abweichungen vom Tax-CMS (docs/operations/fibu-betrieb.md):
# - Kein fibu-Geheimnis steht in der .env oder in der Prozessumgebung von
#   Compose. Ablage (Quelle der Wahrheit) ist FIBU_SECRETS_DIR
#   (.taxtronik/fibu-geheim/, 0700, Dateien 0600, Eigentuemer = Operator):
#   Datenbankpasswoerter, Dienst-Token(s), Akteursschluessel (privat und die
#   oeffentliche Liste), Rotationswerte (*_NEXT) und das Material
#   (Siegel-Schluesselring, BillBee-Zugaenge, Shop-Material, Zugang zu AWS
#   Bedrock). Einen Zeitstempeldienst fuer fibu gibt es nicht (E13): Die
#   Konsole stempelt die Tagessiegel mit der TSA aus ihren Einstellungen.
#   Innerhalb der CLI stehen die Werte nur als nicht exportierte
#   Shell-Variablen gleichen Namens (fibu_geheimnisse_laden).
# - Die Container lesen Laufzeitdateien unter FIBU_LAUFZEIT_DIR
#   (.taxtronik/fibu-laufzeit/, 0700 root, je Datei 0400 mit UID/GID des
#   lesenden Dienstes), eingebunden als Compose-Secrets mit Quelle `file` (das
#   geht mit read_only: true). Der Compose-Wrapper stellt sie vor jedem Aufruf
#   aus der Ablage bereit (fibu_laufzeit_bereitstellen): als root direkt,
#   sonst ueber einen kurzlebigen Hilfscontainer mit dem digest-gepinnten
#   PostgreSQL-Image der Konsole (fibu_hilfs_image), Inhalte nur ueber stdin.
#   Die Datenbankverbindungen baut er dabei aus den geprueften Passwoertern.
# - fibu-worker braucht Ausgang (RFC-3161-Dienst, BillBee, Shop): eigenes Netz
#   fibu-egress, in dem sonst niemand haengt.
# - Tagessiegel: Der Schluesselring entsteht genau einmal und verliert nie
#   einen Schluessel (rotate-siegel haengt an); doctor/status/restore pruefen,
#   dass jede Schluessel-ID der Siegel im Ring steht.
# - restore spielt in eine neue Datenbank ein und tauscht sie erst nach der
#   Pruefung gegen fibu. Ohne gueltigen Stand sperrt ein Merker
#   (FIBU_RESTORE_STATE) deploy, Rotation und Sicherung und entzieht den
#   fibu-Diensten ihre Datenbankverbindung. Signale beenden den Restore an
#   jeder Stelle.
# - Restore, deploy/update, rollback, setup, disable, Rotation und Sicherung
#   schliessen einander aus (fibu_sperren).
#
# Die Formatpruefungen fuer Dienst-Tokens und Ed25519-Schluessel sind die des
# Tax-CMS (gleiche Vertragsbasis, vendort aus tcms: akteur-jws, Tokenregeln
# wie apps/api/src/konfiguration.ts); fibu.sh ruft die tcms_*-Helfer direkt.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# Repository-relativer Pfad fuer `git show <commit>:<pfad>`.
FIBU_RELEASE_PINS_PATH="infra/compose/fibu-release.env"
# Port 3300 des Images fibu-api (Dockerfile: PORT=3300, EXPOSE 3300).
FIBU_MANAGED_URL="http://fibu-api:3300"
FIBU_DB_CONTAINER="taxtronik-fibu-db"
FIBU_MIGRATE_CONTAINER="taxtronik-fibu-migrate"
FIBU_API_CONTAINER="taxtronik-fibu-api"
FIBU_WORKER_CONTAINER="taxtronik-fibu-worker"
FIBU_BACKEND_NETWORK="taxtronik-fibu-backend"
FIBU_FRONTEND_NETWORK="taxtronik-fibu-frontend"
FIBU_EGRESS_NETWORK="taxtronik-fibu-egress"
# Rotation mit Ueberlappung wie beim Tax-CMS: Akteursbestaetigungen leben
# <= 120 s; der alte oeffentliche Schluessel bleibt >= 5 Minuten nach dem
# Neustart von app/worker gelistet. Tokens: keine Wartezeit (alte Prozesse
# existieren nach dem Neustart nicht mehr).
FIBU_KEY_ROTATION_MIN_WAIT=300
FIBU_TOKEN_ROTATION_MIN_WAIT=0
# Material unter FIBU_SECRETS_DIR (Name -> Datei, siehe fibu_material_datei).
FIBU_MATERIALIEN=(siegel-schluesselring billbee-zugaenge
  shop-client-cert shop-client-key shop-server-ca shop-hmac-keys bedrock-zugang)
# KI-Lesedienst ueber AWS Bedrock (fibu FIBU-AI-READER-001): Regionen der
# Geografie EU, wie REGIONEN in apps/worker/src/lesedienst/konfiguration.ts.
FIBU_BEDROCK_REGIONEN=(eu-central-1 eu-central-2 eu-north-1 eu-south-1 eu-south-2
  eu-west-1 eu-west-2 eu-west-3)
# Hoechstgroesse einer Materialdatei (wie die BillBee-Zugangsdatei des Workers).
FIBU_MAX_MATERIAL_BYTES=65536
# Bestaetigungswort fuer einen neuen Siegel-Ring ohne den bisherigen.
FIBU_NEUER_RING_WORT="ALTE_SIEGEL_NICHT_PRUEFBAR"
# Lesende Nutzer der Laufzeitdateien (UID = GID): Images fibu-db und
# fibu-migrate (postgres, 70), fibu-worker (10002), fibu-api (10003) laut
# fibu-Dockerfile bzw. `user:` in docker-compose.fibu.yml; app und worker der
# Konsole `USER node` (1000) aus infra/docker/Dockerfile.web und
# Dockerfile.worker (node:24-alpine). scripts/tests/ops-fibu.test.sh gleicht
# die Werte mit den Dateien ab.
FIBU_UID_POSTGRES=70
FIBU_UID_WORKER=10002
FIBU_UID_API=10003
FIBU_UID_KONSOLE=1000
# Geheimnisse der Ablage: Variable -> Datei unter FIBU_SECRETS_DIR (einzeilig,
# ohne Zeilenumbruch). FIBU_ACTOR_KEY_ID(_NEXT) ist nicht geheim und bleibt in
# der .env (Compose reicht ihn als Wert an app/worker).
FIBU_GEHEIMNISSE=(FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD
  FIBU_SERVICE_TOKEN FIBU_SERVICE_TOKENS FIBU_SERVICE_TOKEN_NEXT
  FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_PRIVATE_KEY_NEXT FIBU_ACTOR_PUBLIC_KEYS)
# Siegel ohne RFC-3161-Zeitstempel: Die Konsole stempelt sie alle 15 Minuten
# (Worker-Job fibu-zeitstempel, TSA aus den Einstellungen, E13); aelter als
# 36 h heisst, dass die Konsole seit mehr als einem Tag nicht stempeln kann.
FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN=36

# ---------------------------------------------------------------------------
# Besitzvertrag
# ---------------------------------------------------------------------------
# Leer heisst disabled: Bestandsinstallationen ohne fibu bleiben unveraendert.
# Jeder andere Wert ist ein Konfigurationsfehler (rc 1), nie still disabled.
fibu_deployment_mode() {
  local configured="${FIBU_DEPLOYMENT:-$(get_env FIBU_DEPLOYMENT)}"
  case "$configured" in
    managed|external|disabled) printf '%s' "$configured" ;;
    "") printf 'disabled' ;;
    *) return 1 ;;
  esac
}

fibu_managed() { [[ "$(fibu_deployment_mode 2>/dev/null)" == "managed" ]]; }

# Nicht geheime Werte: set_env und Prozessumgebung gemeinsam (wie tcms_set;
# Compose bevorzugt Prozesswerte vor der .env). Geheimnisse (FIBU_GEHEIMNISSE):
# nur die Datei der Ablage und eine nicht exportierte Shell-Variable; leer
# heisst Datei entfernen.
fibu_set() {
  if fibu_ist_geheimnis "$1"; then
    fibu_geheimnis_schreiben "$1" "$2"
    printf -v "$1" '%s' "$2"
    # shellcheck disable=SC2163 # Name in $1; -n nimmt nur das Export-Attribut
    export -n "$1"
    return 0
  fi
  set_env "$1" "$2"
  export "$1=$2"
}

# ---------------------------------------------------------------------------
# Release-Pins der fibu-Images (infra/compose/fibu-release.env)
# ---------------------------------------------------------------------------
# Liest die Pins aus genau einem Commit, nie aus dem Arbeitsbaum. Ausgabe: vier
# Zeilen Version, API-, Worker-, Migrate-Digest (alle leer = der Stand
# verankert kein fibu-Release). rc 1 bei fehlender Datei oder Formatfehler.
fibu_read_release_pins() {
  local commit="$1" content line key value seen=" " version="" api="" worker="" migrate=""
  [[ "$commit" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || {
    printf 'FEHLER: fibu-Pins brauchen einen vollstaendigen Commit-SHA.\n' >&2
    return 1
  }
  content="$(git -C "$ROOT" show "${commit}:${FIBU_RELEASE_PINS_PATH}" 2>/dev/null)" || {
    printf 'FEHLER: %s fehlt im Commit %s.\n' "$FIBU_RELEASE_PINS_PATH" "${commit:0:12}" >&2
    return 1
  }
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ ! "$line" =~ ^(FIBU_RELEASE_VERSION|FIBU_RELEASE_API_DIGEST|FIBU_RELEASE_WORKER_DIGEST|FIBU_RELEASE_MIGRATE_DIGEST)=(.*)$ ]]; then
      printf 'FEHLER: %s enthaelt eine unbekannte Zeile.\n' "$FIBU_RELEASE_PINS_PATH" >&2
      return 1
    fi
    key="${BASH_REMATCH[1]}"; value="${BASH_REMATCH[2]}"
    if [[ "$seen" == *" $key "* ]]; then
      printf 'FEHLER: %s nennt %s mehrfach.\n' "$FIBU_RELEASE_PINS_PATH" "$key" >&2
      return 1
    fi
    seen+="$key "
    case "$key" in
      FIBU_RELEASE_VERSION) version="$value" ;;
      FIBU_RELEASE_API_DIGEST) api="$value" ;;
      FIBU_RELEASE_WORKER_DIGEST) worker="$value" ;;
      FIBU_RELEASE_MIGRATE_DIGEST) migrate="$value" ;;
    esac
  done <<<"$content"
  for key in FIBU_RELEASE_VERSION FIBU_RELEASE_API_DIGEST FIBU_RELEASE_WORKER_DIGEST FIBU_RELEASE_MIGRATE_DIGEST; do
    [[ "$seen" == *" $key "* ]] || {
      printf 'FEHLER: %s nennt %s nicht.\n' "$FIBU_RELEASE_PINS_PATH" "$key" >&2
      return 1
    }
  done
  if [[ -n "$version$api$worker$migrate" ]]; then
    # Worker und Migrationslaeufer allein sind kein betreibbares fibu (die
    # Konsole spricht nur die API an): ohne API-Pin fail closed.
    if [[ -z "$api" ]]; then
      printf 'FEHLER: %s: FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus); bis dahin alle vier Werte leer lassen.\n' \
        "$FIBU_RELEASE_PINS_PATH" >&2
      return 1
    fi
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && \
       "$api" =~ ^sha256:[0-9a-f]{64}$ && "$worker" =~ ^sha256:[0-9a-f]{64}$ && \
       "$migrate" =~ ^sha256:[0-9a-f]{64}$ && \
       "$api" != "$worker" && "$api" != "$migrate" && "$worker" != "$migrate" ]] || {
      printf 'FEHLER: %s: Version X.Y.Z und drei verschiedene sha256-Digests erwartet (oder alle leer).\n' \
        "$FIBU_RELEASE_PINS_PATH" >&2
      return 1
    }
  fi
  printf '%s\n%s\n%s\n%s\n' "$version" "$api" "$worker" "$migrate"
}

# Zerlegt die Ausgabe von fibu_read_release_pins in _FIBU_PIN_VERSION,
# _FIBU_PIN_API, _FIBU_PIN_WORKER und _FIBU_PIN_MIGRATE (leere Pins: die
# Befehlsersetzung entfernt Leerzeilen, ein nacktes read liefe auf EOF).
fibu_split_pins() {
  local version="" api="" worker="" migrate=""
  { read -r version || true; read -r api || true; read -r worker || true; read -r migrate || true; } <<<"${1:-}"
  _FIBU_PIN_VERSION="$version"
  _FIBU_PIN_API="$api"
  _FIBU_PIN_WORKER="$worker"
  _FIBU_PIN_MIGRATE="$migrate"
}

# Digest einer Rolle aus den zuletzt zerlegten Pins.
fibu_pin_digest() {
  case "$1" in
    api) printf '%s' "${_FIBU_PIN_API:-}" ;;
    worker) printf '%s' "${_FIBU_PIN_WORKER:-}" ;;
    migrate) printf '%s' "${_FIBU_PIN_MIGRATE:-}" ;;
    *) return 1 ;;
  esac
}

# Variablenname des Digest-Suffixes einer Rolle (FIBU_API_DIGEST_SUFFIX ...).
fibu_suffix_var() {
  case "$1" in
    api) printf 'FIBU_API_DIGEST_SUFFIX' ;;
    worker) printf 'FIBU_WORKER_DIGEST_SUFFIX' ;;
    migrate) printf 'FIBU_MIGRATE_DIGEST_SUFFIX' ;;
    *) return 1 ;;
  esac
}

# Teil des Compose-Guards (ensure_compose_image_pinning, Release-Kanal): Ein
# verwaltetes fibu laeuft nur mit Digests aus dem signierten Release-Stand
# (ausserhalb von deploy/update/rollback die des Last-Good-Commits).
ensure_fibu_image_pinning() {
  local commit="$1" mode version role suffix pins
  mode="$(fibu_deployment_mode)" || \
    die "Registry-Compose verweigert: FIBU_DEPLOYMENT muss managed, external oder disabled sein."
  [[ "$mode" == "managed" ]] || return 0
  version="$(tcms_effective_env FIBU_VERSION)"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
    die "Registry-Compose verweigert: FIBU_VERSION muss die fibu-Version X.Y.Z aus dem signierten Release-Stand sein."
  for role in worker migrate api; do
    suffix="$(tcms_effective_env "$(fibu_suffix_var "$role")")"
    if [[ "$role" == "api" && -z "$suffix" ]]; then
      die "Registry-Compose verweigert: FIBU_API_DIGEST_SUFFIX fehlt. Ohne fibu-api-Digest ist kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus); ohne API ist ein verwaltetes fibu nicht betreibbar (./taxtronik fibu disable)."
    fi
    [[ "$suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
      die "Registry-Compose verweigert: $(fibu_suffix_var "$role") fehlt/ist ungueltig. Erst signierten Release-Vertrag via deploy/update aufloesen."
  done
  [[ "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-0}" == "1" ]] && return 0
  pins="$(fibu_read_release_pins "$commit")" || \
    die "Registry-Compose verweigert: fibu-Pins des verifizierten Release-Commits sind nicht lesbar."
  fibu_split_pins "$pins"
  [[ -n "$_FIBU_PIN_VERSION" ]] || \
    die "Registry-Compose verweigert: Der verifizierte Release-Stand verankert kein fibu-Release; FIBU_DEPLOYMENT=managed ist so nicht betreibbar (./taxtronik fibu disable oder Update auf einen Release mit fibu)."
  [[ "$version" == "$_FIBU_PIN_VERSION" ]] || \
    die "Registry-Compose verweigert: fibu-Images in .env/Prozess weichen vom signierten Release-Stand ab. deploy/update/rollback verwenden."
  for role in api worker migrate; do
    [[ "$(tcms_effective_env "$(fibu_suffix_var "$role")")" == "@$(fibu_pin_digest "$role")" ]] || \
      die "Registry-Compose verweigert: fibu-Images in .env/Prozess weichen vom signierten Release-Stand ab. deploy/update/rollback verwenden."
  done
}

# ---------------------------------------------------------------------------
# Formate (ohne Werte auszugeben)
# ---------------------------------------------------------------------------
# Konsole -> fibu: nur Schema, Host und Port (die Konsole signiert `/v1/...`
# exakt wie gesendet; ein Pfadpraefix liesse Signatur und Pfad auseinanderlaufen).
fibu_valid_external_url() {
  local url="${1:-}"
  [[ "$url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]] || return 1
  [[ "${url%/}" != "$FIBU_MANAGED_URL" ]]
}

fibu_valid_shop_url() {
  [[ "${1:-}" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]]
}

# ---------------------------------------------------------------------------
# Material unter FIBU_SECRETS_DIR
# ---------------------------------------------------------------------------
fibu_material_datei() {
  case "${1:-}" in
    siegel-schluesselring) printf 'siegel-schluesselring.json' ;;
    billbee-zugaenge) printf 'billbee-zugaenge.json' ;;
    shop-client-cert) printf 'shop-client.crt' ;;
    shop-client-key) printf 'shop-client.key' ;;
    shop-server-ca) printf 'shop-server-ca.pem' ;;
    shop-hmac-keys) printf 'shop-hmac-keys' ;;
    bedrock-zugang) printf 'bedrock-zugang' ;;
    *) return 1 ;;
  esac
}

# Zeilenname fuer doctor (FIBU_SIEGEL_SCHLUESSELRING ...); nur Name, nie Inhalt.
fibu_material_zeile() {
  local name="${1//-/_}"
  printf 'FIBU_%s' "${name^^}"
}

# Ohne Ring siegelt der Worker nicht: Pflicht im verwalteten Modus. Den
# Zeitstempel der Siegel liefert die Konsole (E13); fibu braucht dafuer nichts.
fibu_material_pflicht() { [[ "${1:-}" == "siegel-schluesselring" ]]; }

fibu_material_pfad() {
  local datei
  datei="$(fibu_material_datei "$1")" || die "Unbekanntes fibu-Material: $1"
  printf '%s/%s' "$FIBU_SECRETS_DIR" "$datei"
}

fibu_material_vorhanden() {
  local pfad
  pfad="$(fibu_material_pfad "$1")"
  [[ -f "$pfad" && ! -L "$pfad" && -s "$pfad" ]]
}

fibu_file_owner() { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1"; }
fibu_file_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }

# Verzeichnis anlegen bzw. haerten: kein Symlink, Eigentuemer = Operator,
# Verzeichnis 0700, jede Datei darin 0600.
fibu_secrets_dir_ensure() {
  local dir="$FIBU_SECRETS_DIR" parent file
  parent="$(dirname -- "$dir")"
  [[ ! -L "$parent" && ! -L "$dir" ]] || die "fibu-Geheimnisverzeichnis darf kein Symlink sein: $dir"
  mkdir -p -- "$dir" || die "fibu-Geheimnisverzeichnis nicht anlegbar: $dir"
  [[ -d "$dir" ]] || die "fibu-Geheimnisverzeichnis ist kein Verzeichnis: $dir"
  [[ "$(fibu_file_owner "$dir")" == "$(id -u)" ]] || \
    die "fibu-Geheimnisverzeichnis muss dem Operator gehoeren: $dir"
  chmod 0700 -- "$dir" || die "fibu-Geheimnisverzeichnis nicht auf 0700 haertbar: $dir"
  for file in "$dir"/*; do
    [[ -e "$file" || -L "$file" ]] || continue
    [[ -f "$file" && ! -L "$file" ]] || die "fibu-Geheimnisverzeichnis enthaelt etwas anderes als Dateien: ${file##*/}"
    chmod 0600 -- "$file" || die "fibu-Material nicht auf 0600 haertbar: ${file##*/}"
  done
}

# Hat dieser Prozess $1 offen, auch vom Elternprozess geerbt? Sperren haengen am
# offenen Deskriptor.
fibu_deskriptor_offen() {
  local fd
  for fd in /proc/self/fd/*; do
    [[ ! "$fd" -ef "$1" ]] || return 0
  done
  return 1
}

# Nur ein Vorgang zugleich startet, sichert, veraendert oder ersetzt fibu:
# Buchungen einer waehrend des Restores gestarteten fibu-api gingen beim Tausch
# verloren, und zwei Restores teilten sich FIBU_RESTORE_DB. Die Sperre haengt am
# offenen Deskriptor: Sie gilt bis zum Prozessende, ueber das exec von update
# hinweg und nach einem harten Abbruch, bis das letzte Kind (docker exec ...
# pg_restore) endet. $1: Wartezeit in Sekunden (Standard: keine). Wer warten
# darf, hat die .env lange vorher gelesen und liest sie mit der Sperre neu.
fibu_sperren() {
  local warten="${1:-0}" datei="$FIBU_SECRETS_DIR/sperre" fd besetzt
  if fibu_deskriptor_offen "$datei"; then return 0; fi
  require_cmd flock
  fibu_secrets_dir_ensure
  exec {fd}>>"$datei" || die "fibu-Sperre $datei nicht beschreibbar."
  chmod 0600 -- "$datei"
  if ! flock -n "$fd"; then
    besetzt="Ein anderer fibu-Vorgang laeuft ($(head -c 100 "$datei"))"
    (( warten > 0 )) || die "$besetzt; sein Ende abwarten, dann wiederholen."
    info "$besetzt; warte hoechstens $((warten / 60)) min."
    flock -w "$warten" "$fd" || die "$besetzt nach $((warten / 60)) min immer noch."
  fi
  printf 'PID %s seit %s' "$$" "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" >"$datei"
  (( warten == 0 )) || load_env
}

# Node-Skripte: Material kommt nur ueber stdin, Ausgaben nennen nur Namen,
# Kennungen und Anzahlen. Schluesselring wie siegel/schluesselring.ts des
# Workers (aktiv + schluessel, IDs [A-Za-z0-9._-]{1,64}, Base64 >= 32 Byte).
# shellcheck disable=SC2016 # JavaScript, keine Shell-Expansion gewollt
FIBU_NODE_RING='
const c = require("node:crypto");
const ID = /^[A-Za-z0-9._-]{1,64}$/, B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const modus = process.argv[1];
const fehler = (m) => { process.stderr.write(m + "\n"); process.exit(1); };
function pruefe(text) {
  let r;
  try { r = JSON.parse(text); } catch { fehler("kein gueltiges JSON"); }
  if (typeof r !== "object" || r === null || Array.isArray(r)) fehler("Objekt mit aktiv und schluessel erwartet");
  if (Object.keys(r).some((k) => k !== "aktiv" && k !== "schluessel")) fehler("unbekannte Felder");
  if (typeof r.aktiv !== "string" || !ID.test(r.aktiv)) fehler("aktiv fehlt oder ist keine gueltige Schluessel-ID");
  const s = r.schluessel;
  if (typeof s !== "object" || s === null || Array.isArray(s)) fehler("schluessel fehlt");
  for (const [id, w] of Object.entries(s)) {
    if (!ID.test(id)) fehler("ungueltige Schluessel-ID");
    if (typeof w !== "string" || !B64.test(w)) fehler("Schluessel " + id + " ist kein Base64");
    if (Buffer.from(w, "base64").length < 32) fehler("Schluessel " + id + " hat weniger als 32 Byte");
  }
  if (!Object.hasOwn(s, r.aktiv)) fehler("der aktive Schluessel fehlt im Ring");
  return r;
}
function neueId(vorhanden) {
  const tag = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  for (let i = 0; i < 5; i++) {
    const id = "siegel-" + tag + "-" + c.randomBytes(3).toString("hex");
    if (!Object.hasOwn(vorhanden, id)) return id;
  }
  fehler("keine freie Schluessel-ID");
}
const ausgabe = (r) => process.stdout.write(JSON.stringify(r, null, 2) + "\n");
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  if (modus === "neu") {
    const id = neueId({});
    ausgabe({ aktiv: id, schluessel: { [id]: c.randomBytes(32).toString("base64") } });
    return;
  }
  const r = pruefe(text);
  if (modus === "pruefen") {
    process.stdout.write(r.aktiv + "\n" + Object.keys(r.schluessel).sort().join(",") + "\n");
    return;
  }
  if (modus === "rotieren") {
    const id = neueId(r.schluessel);
    r.schluessel[id] = c.randomBytes(32).toString("base64");
    ausgabe({ aktiv: id, schluessel: r.schluessel });
    return;
  }
  fehler("unbekannter Modus");
});
'

# BillBee-Zugaenge wie billbee/zugaenge.ts (Version 1, je Mandant streng).
# shellcheck disable=SC2016 # JavaScript, keine Shell-Expansion gewollt
FIBU_NODE_BILLBEE='
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG = /^(\d{4})-(\d{2})-(\d{2})$/;
const fehler = (m) => { process.stderr.write(m + "\n"); process.exit(1); };
const tag = (w) => { const m = TAG.exec(w); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.toISOString().slice(0, 10) === w; };
const feld = (w, dp) => typeof w === "string" && w.length >= 1 && w.length <= 500 && w.trim() === w && !/[\r\n]/.test(w) && (dp || !w.includes(":"));
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  let r;
  try { r = JSON.parse(text); } catch { fehler("kein gueltiges JSON"); }
  if (typeof r !== "object" || r === null || Array.isArray(r)) fehler("Objekt erwartet");
  if (Object.keys(r).some((k) => k !== "version" && k !== "mandanten") || r.version !== 1) fehler("version 1 und mandanten erwartet");
  const m = r.mandanten;
  if (typeof m !== "object" || m === null || Array.isArray(m)) fehler("mandanten fehlt");
  for (const [id, e] of Object.entries(m)) {
    if (!UUID.test(id)) fehler("Mandant ist keine UUID");
    if (typeof e !== "object" || e === null || Array.isArray(e)) fehler("Eintrag ist kein Objekt");
    if (Object.keys(e).some((k) => !["apiKey", "username", "apiPassword", "abrufAb"].includes(k))) fehler("unbekanntes Feld");
    if (!feld(e.apiKey, true) || !feld(e.username, false) || !feld(e.apiPassword, false)) fehler("Feld fehlt oder ist ungueltig");
    if (typeof e.abrufAb !== "string" || !tag(e.abrufAb)) fehler("abrufAb ist kein Kalendertag");
  }
  process.stdout.write(Object.keys(m).length + "\n");
});
'

# HMAC-Schluessel des Shop-Feeds wie parseHmacKeyFile (kid:hex, >= 32 Byte,
# IDs und Schluessel eindeutig).
# shellcheck disable=SC2016 # JavaScript, keine Shell-Expansion gewollt
FIBU_NODE_HMAC='
const fehler = (m) => { process.stderr.write(m + "\n"); process.exit(1); };
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  const ids = new Set(), geheim = new Set();
  for (const roh of text.split(/\r?\n/)) {
    const z = roh.trim();
    if (z === "" || z.startsWith("#")) continue;
    const m = /^([A-Za-z0-9_-]{1,32}):([0-9a-fA-F]+)$/.exec(z);
    if (!m || m[2].length % 2 !== 0) fehler("Zeilen im Format kid:hex erwartet");
    if (m[2].length < 64) fehler("Schluessel " + m[1] + " ist kuerzer als 32 Byte");
    if (ids.has(m[1])) fehler("Schluessel-ID " + m[1] + " doppelt");
    const k = m[2].toLowerCase();
    if (geheim.has(k)) fehler("Schluessel muessen verschieden sein");
    ids.add(m[1]); geheim.add(k);
  }
  if (ids.size === 0) fehler("keine Schluessel");
  process.stdout.write(ids.size + "\n");
});
'

# Zugangsschluessel fuer AWS Bedrock wie pruefeZugang in
# apps/worker/src/lesedienst/konfiguration.ts (fibu): Format der
# Credentials-Datei der AWS-CLI, nur aws_access_key_id, aws_secret_access_key
# und optional aws_session_token. Meldungen nennen nie einen Wert.
# shellcheck disable=SC2016 # JavaScript, keine Shell-Expansion gewollt
FIBU_NODE_BEDROCK='
const fehler = (m) => { process.stderr.write(m + "\n"); process.exit(1); };
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  const werte = new Map();
  for (const roh of text.split(/\r?\n/)) {
    const z = roh.trim();
    if (z === "" || z.startsWith("#") || z.startsWith(";") || /^\[[^\]]+\]$/.test(z)) continue;
    const m = /^([a-z_]+)\s*=\s*(\S+)$/.exec(z);
    if (!m) fehler("Zeilen im Format schluessel = wert erwartet");
    if (!["aws_access_key_id", "aws_secret_access_key", "aws_session_token"].includes(m[1])) fehler("unbekannter Schluessel");
    if (werte.has(m[1])) fehler(m[1] + " doppelt");
    werte.set(m[1], m[2]);
  }
  const id = werte.get("aws_access_key_id"), geheim = werte.get("aws_secret_access_key");
  if (!id || !/^[A-Z0-9]{16,128}$/.test(id)) fehler("aws_access_key_id fehlt oder ist ungueltig");
  if (!geheim || geheim.length < 16 || geheim.length > 512) fehler("aws_secret_access_key fehlt oder ist ungueltig");
  const token = werte.get("aws_session_token");
  if (token !== undefined && token.length > 4096) fehler("aws_session_token ist zu lang");
  process.stdout.write((token === undefined ? "schluessel" : "schluessel+sitzung") + "\n");
});
'

fibu_node() {
  require_cmd node
  node -e "$@"
}

# Grund, warum eine Datei als Material <name> nicht taugt (leer: tauglich).
# Nennt nie einen Inhalt.
fibu_material_problem() {
  local name="$1" file="$2" size
  fibu_material_datei "$name" >/dev/null || { printf 'unbekanntes Material'; return 0; }
  if [[ ! -f "$file" || -L "$file" || ! -r "$file" ]]; then
    printf 'keine lesbare regulaere Datei'
    return 0
  fi
  size="$(wc -c <"$file" | tr -d '[:space:]')"
  if [[ ! "$size" =~ ^[0-9]+$ ]] || (( size == 0 || size > FIBU_MAX_MATERIAL_BYTES )); then
    printf 'leer oder groesser als %s Byte' "$FIBU_MAX_MATERIAL_BYTES"
    return 0
  fi
  if [[ "$(tr -d '\000' <"$file" | wc -c | tr -d '[:space:]')" != "$size" ]]; then
    printf 'enthaelt NUL-Bytes'
    return 0
  fi
  # Ohne Pruefwerkzeug ist das Format unbekannt: als Problem melden statt den
  # Aufrufer (doctor) abbrechen zu lassen.
  case "$name" in
    siegel-schluesselring|billbee-zugaenge|shop-hmac-keys|bedrock-zugang)
      command -v node >/dev/null 2>&1 || { printf 'node fehlt; Format nicht pruefbar'; return 0; } ;;
    *) command -v openssl >/dev/null 2>&1 || { printf 'openssl fehlt; Format nicht pruefbar'; return 0; } ;;
  esac
  case "$name" in
    siegel-schluesselring)
      fibu_node "$FIBU_NODE_RING" pruefen <"$file" >/dev/null 2>&1 || \
        printf 'kein gueltiger Schluesselring (aktiv, schluessel; Base64 >= 32 Byte)'
      ;;
    billbee-zugaenge)
      fibu_node "$FIBU_NODE_BILLBEE" <"$file" >/dev/null 2>&1 || \
        printf 'keine gueltige BillBee-Zugangsdatei (Version 1, Mandanten-UUID, apiKey, username, apiPassword, abrufAb)'
      ;;
    shop-hmac-keys)
      fibu_node "$FIBU_NODE_HMAC" <"$file" >/dev/null 2>&1 || \
        printf 'keine gueltige HMAC-Schluesseldatei (Zeilen kid:hex, >= 32 Byte, eindeutig)'
      ;;
    bedrock-zugang)
      fibu_node "$FIBU_NODE_BEDROCK" <"$file" >/dev/null 2>&1 || \
        printf 'keine gueltige Zugangsdatei fuer AWS Bedrock (aws_access_key_id, aws_secret_access_key, optional aws_session_token)'
      ;;
    shop-client-key)
      require_cmd openssl
      # -passin pass: verhindert eine Passwortabfrage; der Worker liest nur
      # unverschluesselte Schluessel.
      openssl pkey -noout -passin pass: -in "$file" >/dev/null 2>&1 || \
        printf 'kein unverschluesselter privater Schluessel (PEM)'
      ;;
    *)
      require_cmd openssl
      if ! grep -q -- '-----BEGIN CERTIFICATE-----' "$file" || \
         ! openssl x509 -noout -in "$file" >/dev/null 2>&1; then
        printf 'kein X.509-Zertifikat (PEM)'
      fi
      ;;
  esac
  return 0
}

# Datei atomar als Material ablegen (0600); Quelle und Ziel nur als Pfade.
fibu_material_speichern() {
  local name="$1" quelle="$2" ziel tmp problem
  problem="$(fibu_material_problem "$name" "$quelle")"
  [[ -z "$problem" ]] || die "fibu-Material $name: $problem; nichts gespeichert."
  fibu_secrets_dir_ensure
  ziel="$(fibu_material_pfad "$name")"
  [[ ! -L "$ziel" ]] || die "fibu-Material $name ist ein Symlink; nichts gespeichert."
  tmp="$(mktemp "$ziel.tmp.XXXXXX")" || die "Temporaere Datei fuer fibu-Material $name nicht anlegbar."
  if ! cat -- "$quelle" >"$tmp" || ! datei_wegschreiben "$tmp" || ! cmp -s -- "$quelle" "$tmp" || \
     ! chmod 0600 -- "$tmp" || ! mv -f -- "$tmp" "$ziel"; then
    rm -f -- "$tmp"
    die "fibu-Material $name konnte nicht gespeichert werden."
  fi
  info "fibu-Material $name gespeichert ($(fibu_material_kennung "$name"))."
}

# Nicht geheimer Kurzbezeichner einer Materialdatei (SHA-256-Praefix).
fibu_material_kennung() {
  local pfad digest
  pfad="$(fibu_material_pfad "$1")"
  digest="$(sha256sum <"$pfad" | cut -c1-16)"
  printf 'sha256:%s' "$digest"
}

# Aktive ID und alle IDs des Rings (Zeile 1 aktiv, Zeile 2 Komma-Liste).
fibu_siegel_ring_ids() {
  fibu_material_vorhanden siegel-schluesselring || return 1
  fibu_node "$FIBU_NODE_RING" pruefen <"$(fibu_material_pfad siegel-schluesselring)" 2>/dev/null
}

# Schreibt einen neuen Ring (Modus neu|rotieren) atomar. Der Schluessel
# entsteht in node (randomBytes) und geht nur ueber stdout in die Datei.
fibu_siegel_ring_schreiben() {
  local modus="$1" ziel tmp quelle=/dev/null
  fibu_secrets_dir_ensure
  ziel="$(fibu_material_pfad siegel-schluesselring)"
  [[ "$modus" == "neu" ]] || quelle="$ziel"
  tmp="$(mktemp "$ziel.tmp.XXXXXX")" || die "Temporaere Datei fuer den Siegel-Schluesselring nicht anlegbar."
  if ! fibu_node "$FIBU_NODE_RING" "$modus" <"$quelle" >"$tmp" || ! chmod 0600 -- "$tmp" || \
     ! datei_wegschreiben "$tmp" || ! fibu_node "$FIBU_NODE_RING" pruefen <"$tmp" >/dev/null || ! mv -f -- "$tmp" "$ziel"; then
    rm -f -- "$tmp"
    die "Siegel-Schluesselring konnte nicht geschrieben werden; der bisherige Stand bleibt."
  fi
}

# ---------------------------------------------------------------------------
# Ablage der Geheimnisse (FIBU_SECRETS_DIR) und Altstand aus der .env
# ---------------------------------------------------------------------------
fibu_geheimnis_datei() {
  case "${1:-}" in
    FIBU_DB_SUPERUSER_PASSWORD) printf 'db-superuser-passwort' ;;
    FIBU_DB_OWNER_PASSWORD) printf 'db-owner-passwort' ;;
    FIBU_DB_APP_PASSWORD) printf 'db-app-passwort' ;;
    FIBU_SERVICE_TOKEN) printf 'dienst-token' ;;
    FIBU_SERVICE_TOKENS) printf 'dienst-tokens' ;;
    FIBU_SERVICE_TOKEN_NEXT) printf 'dienst-token-neu' ;;
    FIBU_ACTOR_PRIVATE_KEY) printf 'akteur-privat' ;;
    FIBU_ACTOR_PRIVATE_KEY_NEXT) printf 'akteur-privat-neu' ;;
    FIBU_ACTOR_PUBLIC_KEYS) printf 'akteur-oeffentlich' ;;
    *) return 1 ;;
  esac
}

fibu_ist_geheimnis() { fibu_geheimnis_datei "${1:-}" >/dev/null; }

fibu_geheimnis_pfad() { printf '%s/%s' "$FIBU_SECRETS_DIR" "$(fibu_geheimnis_datei "$1")"; }

# Entfernt die Zeile KEY= aus der .env (datei_ersetzen). Werte laufen nur durch
# awk (Datei als Eingabe), nie durch eine Kommandozeile. LC_ALL=C in einer
# Subshell: siehe set_env.
fibu_env_zeile_entfernen() {
  local key="$1" inhalt
  [[ -f "$ENVFILE" ]] && grep -q -- "^${key}=" "$ENVFILE" || return 0
  # Der Punkt bewahrt abschliessende Zeilenumbrueche vor der Befehlsersetzung.
  if ! ( LC_ALL=C
         inhalt="$(awk -v k="${key}=" 'index($0, k) != 1' "$ENVFILE" && printf '.')" && \
         datei_ersetzen "$ENVFILE" "${inhalt%.}" ); then
    die "$key konnte nicht aus $ENVFILE entfernt werden; die Datei ist unveraendert."
  fi
}

# Schreibt ein Geheimnis atomar (0600) bzw. entfernt die Datei bei leerem Wert;
# eine Zeile desselben Namens in der .env (Altstand) faellt dabei weg. Der Wert
# geht nur ueber printf (Builtin in datei_ersetzen) in die Datei.
fibu_geheimnis_schreiben() {
  local key="$1" value="$2" ziel
  [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || die "$key: Wert darf keinen Zeilenumbruch enthalten."
  fibu_secrets_dir_ensure
  ziel="$(fibu_geheimnis_pfad "$key")"
  [[ ! -L "$ziel" ]] || die "$key: Datei in $FIBU_SECRETS_DIR ist ein Symlink; nichts geschrieben."
  if [[ -z "$value" ]]; then
    rm -f -- "$ziel" || die "$key konnte nicht entfernt werden."
  else
    datei_ersetzen "$ziel" "$value" || die "$key konnte nicht gespeichert werden; der bisherige Wert bleibt."
  fi
  fibu_env_zeile_entfernen "$key"
}

# Liest die Ablage in nicht exportierte Shell-Variablen gleichen Namens. Ein
# Wert aus der .env (Altstand F5) bleibt fuer die Uebernahme stehen, wird aber
# nie exportiert; liegt eine Datei vor, gilt sie. Legt nichts an, solange es
# die Ablage nicht gibt (Betrieb ohne fibu bleibt unberuehrt).
# `nur-lesen` (doctor): ohne Haerten, ein Symlink-Verzeichnis wird nie gelesen.
fibu_geheimnisse_laden() {
  local key pfad lesbar=1
  if [[ "${1:-}" != "nur-lesen" ]] && [[ -e "$FIBU_SECRETS_DIR" || -L "$FIBU_SECRETS_DIR" ]]; then
    fibu_secrets_dir_ensure
  fi
  [[ -d "$FIBU_SECRETS_DIR" && ! -L "$FIBU_SECRETS_DIR" ]] || lesbar=0
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    pfad="$(fibu_geheimnis_pfad "$key")"
    if (( lesbar )) && [[ -f "$pfad" && ! -L "$pfad" ]]; then
      printf -v "$key" '%s' "$(<"$pfad")"
    fi
    # shellcheck disable=SC2163 # Name in $key; -n nimmt nur das Export-Attribut
    export -n "$key" 2>/dev/null || true
  done
}

# load_env und die Ablage (Kommandos ./taxtronik fibu ...).
fibu_load_env() {
  load_env
  fibu_geheimnisse_laden
}

# Altstand (F5): fibu-Geheimnisse aus der .env in die Ablage uebernehmen und die
# Zeile entfernen; leere Zeilen fallen ebenfalls weg. Die Werte hat die CLI
# selbst erzeugt bzw. abgefragt; sie von Hand umzukopieren waere
# fehleranfaelliger als die Uebernahme. Weicht ein .env-Wert von einer
# vorhandenen Datei ab, bricht der Lauf ab (nicht raten).
fibu_altstand_uebernehmen() {
  local key alt pfad
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    alt="$(get_env "$key")" || die "$ENVFILE ist nicht lesbar; nichts uebernommen."
    if [[ -z "$alt" ]]; then
      fibu_env_zeile_entfernen "$key"
      continue
    fi
    pfad="$(fibu_geheimnis_pfad "$key")"
    if [[ -f "$pfad" && ! -L "$pfad" ]]; then
      [[ "$(<"$pfad")" == "$alt" ]] || \
        die "$key steht in $ENVFILE und in $FIBU_SECRETS_DIR mit verschiedenen Werten; nichts uebernommen. Gueltigen Wert pruefen und die Zeile $key aus .env entfernen."
      fibu_env_zeile_entfernen "$key"
    else
      fibu_geheimnis_schreiben "$key" "$alt"
    fi
    printf -v "$key" '%s' "$(<"$pfad")"
    # shellcheck disable=SC2163 # Name in $key; -n nimmt nur das Export-Attribut
    export -n "$key"
    info "$key aus .env nach $FIBU_SECRETS_DIR uebernommen (Zeile in .env entfernt)."
  done
}

# Compose liest die .env als Umgebung: Dort darf kein fibu-Geheimnis stehen.
fibu_assert_env_ohne_geheimnisse() {
  local key
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    [[ -z "$(get_env "$key")" ]] || \
      die "$key steht als Wert in $ENVFILE (Altstand); ./taxtronik fibu setup $(fibu_deployment_mode 2>/dev/null || printf managed) uebernimmt ihn nach $FIBU_SECRETS_DIR und entfernt die Zeile."
  done
}

# ---------------------------------------------------------------------------
# Datenbankpasswoerter
# ---------------------------------------------------------------------------
# Die drei Passwoerter gehen unkodiert in Verbindungs-URLs (Benutzerinfo). Nur
# base64url-Zeichen (so erzeugt rand_b64) mit 32-256 Zeichen: kein @, :, /, ?,
# #, %, Leerraum oder Steuerzeichen kann Host, Datenbank oder Parameter der
# URL veraendern. Zeichen ausgeschrieben statt als Bereich: Bereiche wie A-Z
# haengen in Bash-Regexen von der Locale ab und koennten Umlaute zulassen. Die
# Laenge prueft Bash getrennt: {32,256} ueberschreitet RE_DUP_MAX (255) der
# BSD- und MSYS-Regex und waere dort ein ungueltiger Ausdruck.
FIBU_DB_PASSWORT_MUSTER='^[ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-]+$'
FIBU_DB_PASSWORT_SCHLUESSEL=(FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD)

fibu_valid_db_password() {
  local wert="${1:-}"
  (( ${#wert} >= 32 && ${#wert} <= 256 )) && [[ "$wert" =~ $FIBU_DB_PASSWORT_MUSTER ]]
}

# Prueft die Werte der Ablage vor jeder Wirkung. Meldungen nennen nur den
# Namen, nie den Wert.
fibu_assert_db_passwords() {
  local key value
  for key in "${FIBU_DB_PASSWORT_SCHLUESSEL[@]}"; do
    value="${!key:-}"
    [[ -n "$value" ]] || \
      die "$key fehlt - ./taxtronik fibu setup managed erzeugt fehlende fibu-Datenbankpasswoerter."
    fibu_valid_db_password "$value" || \
      die "$key hat kein gueltiges Format (32-256 Zeichen aus A-Z a-z 0-9 - _); fibu wird so nicht gestartet. Neuen Wert setzen: docs/operations/secret-rotation.md, Abschnitt fibu."
  done
}

# ---------------------------------------------------------------------------
# Laufzeitdateien (FIBU_LAUFZEIT_DIR) fuer die Compose-Secrets
# ---------------------------------------------------------------------------
# Eine Zeile je Datei: <datei> <uid> <quelle> (UID = GID). Quelle:
# geheimnis:<VARIABLE>, url:<superuser|owner|app> oder material:<name>. Die
# Dateinamen stehen genauso in docker-compose.fibu.yml bzw.
# docker-compose.fibu-anbindung.yml; external braucht nur app/worker.
fibu_laufzeit_eintraege() {
  local mode="$1" name
  printf 'konsole.dienst-token %s geheimnis:FIBU_SERVICE_TOKEN\n' "$FIBU_UID_KONSOLE"
  printf 'konsole.akteur-schluessel %s geheimnis:FIBU_ACTOR_PRIVATE_KEY\n' "$FIBU_UID_KONSOLE"
  [[ "$mode" == "managed" ]] || return 0
  printf 'fibu-db.superuser-passwort %s geheimnis:FIBU_DB_SUPERUSER_PASSWORD\n' "$FIBU_UID_POSTGRES"
  printf 'fibu-migrate.superuser-url %s url:superuser\n' "$FIBU_UID_POSTGRES"
  printf 'fibu-migrate.owner-url %s url:owner\n' "$FIBU_UID_POSTGRES"
  printf 'fibu-migrate.owner-passwort %s geheimnis:FIBU_DB_OWNER_PASSWORD\n' "$FIBU_UID_POSTGRES"
  printf 'fibu-migrate.app-passwort %s geheimnis:FIBU_DB_APP_PASSWORD\n' "$FIBU_UID_POSTGRES"
  printf 'fibu-api.db-url %s url:app\n' "$FIBU_UID_API"
  printf 'fibu-api.dienst-tokens %s geheimnis:FIBU_SERVICE_TOKENS\n' "$FIBU_UID_API"
  printf 'fibu-api.akteur-schluessel %s geheimnis:FIBU_ACTOR_PUBLIC_KEYS\n' "$FIBU_UID_API"
  printf 'fibu-worker.db-url %s url:app\n' "$FIBU_UID_WORKER"
  for name in "${FIBU_MATERIALIEN[@]}"; do
    printf 'fibu-worker.%s %s material:%s\n' "$name" "$FIBU_UID_WORKER" "$name"
  done
}

# Inhalt einer Laufzeitdatei auf stdout (printf ist ein Builtin, Material liest
# cat aus der Datei; kein Wert in einer Kommandozeile). Fehlendes optionales
# Material ergibt eine leere Datei, ebenso eine Verbindung, die gerade niemand
# haben darf. Der Dienst beendet sich dann beim Start ("..._DATEI: Datei ist
# leer"), auch nach `compose up` oder `docker start` von Hand:
# - fibu-migrate, ausser in run_fibu_migrate. Nur davor ist geklaert, ob eine
#   leere Datenbank der erste Start oder ein Verlust ist (FP-L1-N02).
# - fibu-api und fibu-worker hinter einem offenen Restore-Merker.
fibu_laufzeit_inhalt() {
  local quelle="$1" key name
  case "$quelle" in
    url:superuser|url:owner) [[ "${_TAXTRONIK_INTERNAL_FIBU_MIGRATE:-0}" == "1" ]] || return 0 ;;
    url:app) ! fibu_restore_offen || return 0 ;;
  esac
  case "$quelle" in
    geheimnis:*) key="${quelle#geheimnis:}"; printf '%s' "${!key:-}" ;;
    url:superuser) printf 'postgresql://fibu:%s@fibu-db:5432/fibu' "${FIBU_DB_SUPERUSER_PASSWORD:-}" ;;
    url:owner) printf 'postgresql://fibu_owner:%s@fibu-db:5432/fibu' "${FIBU_DB_OWNER_PASSWORD:-}" ;;
    url:app) printf 'postgresql://fibu_app:%s@fibu-db:5432/fibu' "${FIBU_DB_APP_PASSWORD:-}" ;;
    material:*)
      name="${quelle#material:}"
      if fibu_material_vorhanden "$name"; then cat -- "$(fibu_material_pfad "$name")"; fi
      ;;
    *) return 1 ;;
  esac
}

# Vor jeder Wirkung: Ohne diese Werte startete ein Dienst mit leerer oder
# falscher Datei. Meldungen nennen nur Namen.
fibu_laufzeit_pruefen() {
  local mode="$1" name
  tcms_valid_token "${FIBU_SERVICE_TOKEN:-}" || \
    die "FIBU_SERVICE_TOKEN fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup $mode."
  tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}" || \
    die "FIBU_ACTOR_PRIVATE_KEY fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup $mode."
  [[ "$mode" == "managed" ]] || return 0
  fibu_assert_db_passwords
  tcms_valid_token_list "${FIBU_SERVICE_TOKENS:-}" || \
    die "FIBU_SERVICE_TOKENS fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup managed."
  tcms_valid_public_key_list "${FIBU_ACTOR_PUBLIC_KEYS:-}" || \
    die "FIBU_ACTOR_PUBLIC_KEYS fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup managed."
  for name in "${FIBU_MATERIALIEN[@]}"; do
    fibu_material_pflicht "$name" || continue
    fibu_material_vorhanden "$name" || \
      die "fibu-Material $name fehlt ($(fibu_material_pfad "$name")) - ./taxtronik fibu setup managed bzw. ./taxtronik fibu material $name <datei>."
  done
}

# Als root direkt, sonst ueber den Hilfscontainer. Tests ersetzen die Funktion.
fibu_laufzeit_direkt() { [[ "$(id -u)" == "0" ]]; }

# Hilfsimage: das digest-gepinnte PostgreSQL-Image der Konsole (Dienst postgres
# in docker-compose.yml, eine Quelle fuer den Pin). Es liegt auf jedem Host
# bereit und bringt tar, chown, chmod, stat und sha256sum mit; kein weiteres
# Image.
fibu_hilfs_image() {
  local image
  image="$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:[^[:space:]]*\)[[:space:]]*$/\1/p' "$BASE" | head -n1)"
  [[ "$image" =~ ^postgres:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || \
    die "Digest-gepinntes PostgreSQL-Image in $BASE nicht gefunden; fibu-Laufzeitdateien nicht bereitstellbar."
  printf '%s' "$image"
}

# Schreibskript (sh, als root): stdin ist ein tar mit den Dateien und einer
# .manifest (<datei> <uid>). Legt das neue Verzeichnis neben dem alten an,
# setzt Eigentuemer und 0400, Verzeichnis 0700 root, und tauscht es aus.
# shellcheck disable=SC2016 # sh-Skript, Expansion erst beim Ausfuehren
FIBU_LAUFZEIT_SKRIPT='
set -eu
basis="$1"; name="$2"
ziel="$basis/$name"; neu="$basis/.$name.neu"; alt="$basis/.$name.alt"
umask 077
rm -rf "$neu" "$alt"
mkdir "$neu"
tar -xf - -C "$neu"
[ -f "$neu/.manifest" ] || exit 65
while read -r datei uid; do
  case "$datei" in ""|.*|*/*) exit 65 ;; esac
  case "$uid" in ""|*[!0-9]*) exit 65 ;; esac
  if [ -L "$neu/$datei" ] || [ ! -f "$neu/$datei" ]; then exit 65; fi
  chown "$uid:$uid" "$neu/$datei"
  chmod 0400 "$neu/$datei"
done <"$neu/.manifest"
rm -f "$neu/.manifest"
chown 0:0 "$neu"
chmod 0700 "$neu"
if [ -e "$ziel" ] || [ -L "$ziel" ]; then mv "$ziel" "$alt"; fi
mv "$neu" "$ziel"
rm -rf "$alt"
'

# Leseskript (sh, als root): Eigentuemer, Modus und SHA-256 je Datei, nie ein
# Inhalt. Zeilen: VERZEICHNIS <uid> <gid> <modus> | DATEI <name> <uid> <gid>
# <modus> <sha256> | DATEI <name> link|kein-file | FEHLT | KEIN_VERZEICHNIS.
# shellcheck disable=SC2016 # sh-Skript, Expansion erst beim Ausfuehren
FIBU_LAUFZEIT_LESE_SKRIPT='
set -eu
d="$1/$2"
if [ ! -e "$d" ] && [ ! -L "$d" ]; then echo FEHLT; exit 0; fi
if [ -L "$d" ] || [ ! -d "$d" ]; then echo KEIN_VERZEICHNIS; exit 0; fi
printf "VERZEICHNIS %s\n" "$(stat -c "%u %g %a" "$d")"
for f in "$d"/* "$d"/.[!.]*; do
  if [ ! -e "$f" ] && [ ! -L "$f" ]; then continue; fi
  n="${f##*/}"
  if [ -L "$f" ]; then printf "DATEI %s link\n" "$n"
  elif [ ! -f "$f" ]; then printf "DATEI %s kein-file\n" "$n"
  else printf "DATEI %s %s %s\n" "$n" "$(stat -c "%u %g %a" "$f")" "$(sha256sum <"$f" | cut -c1-64)"
  fi
done
'

# Fuehrt ein Skript als root ueber dem Elternverzeichnis der Laufzeitdateien
# aus (stdin geht durch): direkt, wenn die CLI als root laeuft, sonst in einem
# kurzlebigen Hilfscontainer ohne Netz, mit schreibgeschuetztem Root-FS und nur
# den noetigen Capabilities (schreiben: CHOWN, DAC_OVERRIDE, FOWNER; lesen:
# DAC_READ_SEARCH und Mount nur lesend). Das Skript steht in der
# Kommandozeile, ein Geheimnis nie.
fibu_laufzeit_ausfuehren() {
  local skript="$1" art="$2" basis name mount
  local -a caps
  basis="$(dirname -- "$FIBU_LAUFZEIT_DIR")"
  name="$(basename -- "$FIBU_LAUFZEIT_DIR")"
  [[ -d "$basis" && ! -L "$basis" ]] || die "Verzeichnis der fibu-Laufzeitdateien fehlt oder ist ein Symlink: $basis"
  if fibu_laufzeit_direkt; then
    sh -c "$skript" fibu-laufzeit "$basis" "$name"
    return
  fi
  if [[ "$art" == "lesen" ]]; then
    caps=(--cap-add DAC_READ_SEARCH); mount="$basis:/basis:ro"
  else
    caps=(--cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER); mount="$basis:/basis"
  fi
  docker run --rm -i --network none --read-only --user 0:0 --cap-drop ALL "${caps[@]}" \
    --security-opt no-new-privileges:true --entrypoint sh -v "$mount" "$(fibu_hilfs_image)" \
    -c "$skript" fibu-laufzeit /basis "$name"
}

# Kennung des Laufzeitverzeichnisses (Inode und Aenderungszeit, ohne root
# lesbar): Jedes Anlegen, Loeschen oder Umbenennen darin aendert sie, etwa ein
# Verzeichnis, das Docker fuer eine fehlende Secret-Datei anlegte.
fibu_laufzeit_kennung() {
  [[ -d "$FIBU_LAUFZEIT_DIR" ]] || return 0
  stat -c '%i %y' -- "$FIBU_LAUFZEIT_DIR" 2>/dev/null || stat -f '%i %Fm' -- "$FIBU_LAUFZEIT_DIR"
}

# Die Laufzeitdateien fasst immer nur ein Aufruf an: Der Wrapper stellt sie vor
# jedem Compose-Befehl bereit, auch vor `logs` oder `ps` in einem zweiten Terminal
# neben Restore und deploy. Gesperrt ist ihr Elternverzeichnis selbst. Nur in einer
# Subshell aufrufen: Die Sperre endet mit ihr, `compose logs -f` haelt sie nicht.
fibu_laufzeit_sperren() {
  local basis sperre
  basis="$(dirname -- "$FIBU_LAUFZEIT_DIR")"
  if fibu_deskriptor_offen "$basis"; then return 0; fi
  [[ ! -L "$basis" && ! -L "$FIBU_LAUFZEIT_DIR" ]] || die "fibu-Laufzeitverzeichnis darf kein Symlink sein: $FIBU_LAUFZEIT_DIR"
  require_cmd flock
  mkdir -p -- "$basis" || die "Verzeichnis nicht anlegbar: $basis"
  exec {sperre}<"$basis" || die "Verzeichnis nicht lesbar: $basis"
  flock -w 120 "$sperre" || \
    die "Ein anderer Aufruf der CLI stellt seit 2 min fibu-Laufzeitdateien bereit; sein Ende abwarten, dann wiederholen."
}

# Erst mit der Sperre lesen: Wer gewartet hat, truege sonst Werte von vor einer
# Rotation oder von vor dem Merker ein. $2: siehe fibu_laufzeit_gescheitert.
fibu_laufzeit_bereitstellen() {
  (
    fibu_laufzeit_sperren
    # Der Aufruf kennt noch den Modus von vor dem Warten.
    [[ "$(get_env FIBU_DEPLOYMENT)" != "disabled" ]] || die "fibu wurde inzwischen abgeschaltet; Befehl wiederholen."
    fibu_geheimnisse_laden
    fibu_laufzeit_erneuern "$1" "${2:-}"
  ) || exit 1
}

# Volle Platte: Nur ein Aufruf, der die Dateien nicht braucht ($1 = entbehrlich,
# fibu_compose_vorbereiten), laeuft mit Warnung weiter. $2: Meldung.
fibu_laufzeit_gescheitert() {
  [[ "$1" == entbehrlich ]] || die "$2; Compose wird nicht aufgerufen."
  warn "$2; dieser Aufruf startet nichts und laeuft trotzdem." >&2
}

# Stellt die Laufzeitdateien fuer den Modus bereit (managed: alle Dienste,
# external: nur app/worker). Eine Stand-Datei (Fingerabdruck aus Namen,
# Eigentuemern und SHA-256 der Inhalte plus Kennung des Verzeichnisses, 0600)
# erspart unveraenderte Laeufe; doctor prueft Eigentuemer, Modus und Inhalt
# jeder Datei, ./taxtronik fibu setup erzwingt die Neubereitstellung. Inhalte entstehen in einem
# Zwischenverzeichnis des Operators (0700/0600) und gehen nur per tar ueber
# stdin an das Schreibskript. Nur mit fibu_laufzeit_sperren: Was dann noch als
# Zwischenverzeichnis daliegt, stammt von einem hart abgebrochenen Aufruf.
fibu_laufzeit_erneuern() {
  local mode="$1" bedarf="$2" basis stage stand alt
  fibu_laufzeit_pruefen "$mode"
  basis="$(dirname -- "$FIBU_LAUFZEIT_DIR")"
  rm -rf -- "$basis"/.fibu-laufzeit.bereit.*
  if ! stage="$(mktemp -d "$basis/.fibu-laufzeit.bereit.XXXXXX")"; then
    fibu_laufzeit_gescheitert "$bedarf" "Zwischenverzeichnis fuer fibu-Laufzeitdateien nicht anlegbar"
    return 0
  fi
  if ! (
    umask 077
    while read -r datei uid quelle; do
      fibu_laufzeit_inhalt "$quelle" >"$stage/$datei" || exit 1
      printf '%s %s\n' "$datei" "$uid" >>"$stage/.manifest" || exit 1
    done < <(fibu_laufzeit_eintraege "$mode")
  ); then
    rm -rf -- "$stage"
    fibu_laufzeit_gescheitert "$bedarf" "fibu-Laufzeitdateien konnten nicht vorbereitet werden"
    return 0
  fi
  stand="$(cd -- "$stage" && LC_ALL=C sha256sum -- .manifest ./* | sha256sum | cut -c1-64)"
  alt="$(cat -- "$FIBU_LAUFZEIT_STAND" 2>/dev/null || true)"
  if [[ -n "$stand" && -d "$FIBU_LAUFZEIT_DIR" && "$stand $(fibu_laufzeit_kennung)" == "$alt" ]]; then
    rm -rf -- "$stage"
    return 0
  fi
  rm -f -- "$FIBU_LAUFZEIT_STAND"
  if ! tar -C "$stage" -cf - . | fibu_laufzeit_ausfuehren "$FIBU_LAUFZEIT_SKRIPT" schreiben; then
    rm -rf -- "$stage"
    fibu_laufzeit_gescheitert "$bedarf" "fibu-Laufzeitdateien konnten nicht bereitgestellt werden ($FIBU_LAUFZEIT_DIR)"
    return 0
  fi
  rm -rf -- "$stage"
  if ! { printf '%s %s\n' "$stand" "$(fibu_laufzeit_kennung)" >"$FIBU_LAUFZEIT_STAND.tmp" && \
         chmod 0600 -- "$FIBU_LAUFZEIT_STAND.tmp" && \
         mv -f -- "$FIBU_LAUFZEIT_STAND.tmp" "$FIBU_LAUFZEIT_STAND"; }; then
    rm -f -- "$FIBU_LAUFZEIT_STAND.tmp"
    warn "Stand der fibu-Laufzeitdateien nicht festgehalten; der naechste Aufruf stellt sie erneut bereit."
  fi
  info "fibu-Laufzeitdateien bereitgestellt ($FIBU_LAUFZEIT_DIR, $(fibu_laufzeit_eintraege "$mode" | grep -c .) Dateien)."
}

# Entfernt die Laufzeitdateien (fibu disable); die Ablage bleibt. Mit der Sperre:
# Ein vorher begonnener Aufruf (`ps` im zweiten Terminal) legte sie sonst danach
# wieder an, samt Passwoertern und Tokens. In der .env steht dann schon `disabled`.
fibu_laufzeit_entfernen() (
  fibu_laufzeit_sperren
  rm -rf -- "$FIBU_LAUFZEIT_STAND" "$(dirname -- "$FIBU_LAUFZEIT_DIR")"/.fibu-laufzeit.bereit.*
  [[ -e "$FIBU_LAUFZEIT_DIR" || -L "$FIBU_LAUFZEIT_DIR" ]] || exit 0
  # shellcheck disable=SC2016 # sh-Skript, Expansion erst beim Ausfuehren
  fibu_laufzeit_ausfuehren 'set -eu; rm -rf "$1/$2" "$1/.$2.neu" "$1/.$2.alt"' schreiben </dev/null
)

# Merker fuer optionales Material des Workers (nicht geheim): Pfad nur, wenn
# die Datei in der Ablage liegt (docker-compose.fibu.yml, FIBU_MIT_*).
fibu_mit_merker_setzen() {
  local name var
  for name in "${FIBU_MATERIALIEN[@]}"; do
    fibu_material_pflicht "$name" && continue
    var="${name//-/_}"; var="FIBU_MIT_${var^^}"
    if fibu_material_vorhanden "$name"; then export "$var=1"; else export "$var="; fi
  done
}

# ---------------------------------------------------------------------------
# KI-Lesedienst ueber AWS Bedrock (fibu FIBU-AI-READER-001)
# ---------------------------------------------------------------------------
# Wirksamer Schalter fuer fibu-api und fibu-worker (FIBU_LESEDIENST im
# Container). An ist er nur mit vollstaendiger, gueltiger Konfiguration:
# Material bedrock-zugang, FIBU_BEDROCK_MODELL, Region der Geografie EU (leer:
# eu-central-1) und, falls gesetzt, eine gueltige Rolle. FIBU_LESEDIENST=aus in
# der .env schaltet ihn je Instanz ab. Ausgabe: "an" oder "aus <Grund>"; nennt
# nie einen Wert der Zugangsdatei.
fibu_lesedienst_stand() {
  local schalter="${FIBU_LESEDIENST:-}" region="${FIBU_BEDROCK_REGION:-eu-central-1}" r ok=0 problem
  case "$schalter" in
    ""|an) ;;
    aus) printf 'aus FIBU_LESEDIENST=aus'; return 0 ;;
    *) printf 'aus FIBU_LESEDIENST ist weder an noch aus'; return 0 ;;
  esac
  fibu_material_vorhanden bedrock-zugang || { printf 'aus Zugang fehlt (./taxtronik fibu material bedrock-zugang <datei>)'; return 0; }
  [[ -n "${FIBU_BEDROCK_MODELL:-}" ]] || { printf 'aus FIBU_BEDROCK_MODELL fehlt'; return 0; }
  [[ "$FIBU_BEDROCK_MODELL" =~ ^(eu\.)?anthropic\.claude-[a-z0-9]+(-[a-z0-9]+){0,8}$ ]] || \
    { printf 'aus FIBU_BEDROCK_MODELL ist keine Modell-ID von Claude in Amazon Bedrock (anthropic.claude-…)'; return 0; }
  for r in "${FIBU_BEDROCK_REGIONEN[@]}"; do [[ "$r" == "$region" ]] && ok=1; done
  (( ok )) || { printf 'aus FIBU_BEDROCK_REGION ist keine Region der Geografie EU'; return 0; }
  if [[ -n "${FIBU_BEDROCK_ROLLE_ARN:-}" && ! "$FIBU_BEDROCK_ROLLE_ARN" =~ ^arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@/_-]{1,512}$ ]]; then
    printf 'aus FIBU_BEDROCK_ROLLE_ARN ist ungueltig'; return 0
  fi
  if [[ -n "${FIBU_BEDROCK_ZEITLIMIT_MS:-}" ]] && { [[ ! "$FIBU_BEDROCK_ZEITLIMIT_MS" =~ ^[0-9]{4,5}$ ]] || \
    (( 10#$FIBU_BEDROCK_ZEITLIMIT_MS < 5000 || 10#$FIBU_BEDROCK_ZEITLIMIT_MS > 90000 )); }; then
    printf 'aus FIBU_BEDROCK_ZEITLIMIT_MS erlaubt 5000 bis 90000'; return 0
  fi
  problem="$(fibu_material_problem bedrock-zugang "$(fibu_material_pfad bedrock-zugang)")"
  [[ -z "$problem" ]] || { printf 'aus Zugang ungueltig: %s' "$problem"; return 0; }
  printf 'an'
}

# Setzt FIBU_LESEDIENST_STAND (an/aus) fuer Compose und meldet den Stand einmal.
fibu_lesedienst_setzen() {
  local stand
  stand="$(fibu_lesedienst_stand)"
  if [[ "$stand" == "an" ]]; then
    export FIBU_LESEDIENST_STAND=an
  else
    export FIBU_LESEDIENST_STAND=aus
  fi
  [[ -z "${_FIBU_LESEDIENST_GEMELDET:-}" ]] || return 0
  _FIBU_LESEDIENST_GEMELDET=1
  if [[ "$stand" == "an" ]]; then
    info "fibu-Lesedienst: an (AWS Bedrock, Region ${FIBU_BEDROCK_REGION:-eu-central-1}, Modell $FIBU_BEDROCK_MODELL)."
  elif [[ "${FIBU_LESEDIENST:-}" == "an" ]]; then
    warn "fibu-Lesedienst: FIBU_LESEDIENST=an, bleibt aber aus: ${stand#aus }."
  else
    info "fibu-Lesedienst: aus (${stand#aus })."
  fi
}

# Endet `compose up` vorzeitig (Strg-C, abgerissene Verbindung), waehrend es einen
# Container ersetzt, bleibt der neue ungestartet als <12 Hex>_<Name> zurueck. Das
# naechste `up` naehme ihn statt des laufenden, startete ihn nicht und meldete
# Erfolg; nach `start` und `restart` liefen beide, bei fibu-db zwei Server auf
# denselben Daten.
fibu_compose_reste() {
  docker ps -a --format '{{.Names}}' | grep -E '^[0-9a-f]{12}_taxtronik-fibu-(db|migrate|api|worker)$'
}

# Vor jedem Start: Der Rest bekommt den Namen, den Compose ihm geben wollte, oder
# faellt weg, wenn es den Container noch gibt (die Daten liegen im Volume). Gehoert
# er einem noch laufenden Aufruf, wartet dieser hier. Nur in einer Subshell aufrufen:
# Sie haelt die Sperre, bis docker compose endet.
fibu_compose_reste_aufraeumen() {
  local sperre rest frist
  exec {sperre}<"$FIBU_SECRETS_DIR" || return 0
  frist=$(( $(tcms_now) + 120 ))
  while fibu_compose_reste >/dev/null; do
    if ! flock -n "$sperre"; then
      (( $(tcms_now) < frist )) || \
        die "Ein anderer Compose-Aufruf erzeugt seit 2 min einen fibu-Container neu; sein Ende abwarten, dann wiederholen."
      tcms_sleep 1
      continue
    fi
    while IFS= read -r rest; do
      if docker rename "$rest" "${rest#*_}" 2>/dev/null || \
        { docker stop --time 60 "$rest" && docker rm "$rest"; } >/dev/null; then
        info "Rest eines abgebrochenen Starts aufgeraeumt: Container $rest."
      else
        die "Rest eines abgebrochenen Starts von Hand entfernen, dann wiederholen: docker rm -f $rest"
      fi
    done < <(fibu_compose_reste)
    break
  done
  flock -s "$sperre"
}

# Vor jedem docker-compose-Aufruf mit fibu-Dateien (managed und external; in
# der Subshell des Wrappers): kein Geheimnis in .env oder Prozessumgebung,
# Laufzeitdateien bereit (sonst legte Docker Verzeichnisse an ihrer Stelle an),
# Merker fuer optionales Material, kein Rest eines abgebrochenen Starts.
fibu_compose_vorbereiten() {
  local mode="$1" key bedarf=""
  fibu_assert_env_ohne_geheimnisse
  fibu_geheimnisse_laden
  while IFS= read -r key; do unset "$key"; done < <(compgen -e | grep -E '^FIBU_(MATERIAL|COMPOSE|MIT)_' || true)
  if [[ "$mode" == "managed" && "${_TAXTRONIK_INTERNAL_FIBU_MIGRATE:-0}" != "1" ]] && fibu_restore_offen; then
    warn "fibu-Wiederherstellung nicht abgeschlossen: fibu-migrate, fibu-api und fibu-worker erhalten keine Datenbankverbindung und starten nicht. $FIBU_RESTORE_HINWEIS" >&2
  fi
  # Was nur ansieht oder stoppt, muss auch auf voller Platte gehen; es liest die
  # Dateien nicht (`subcommand` setzt compose). Nicht so ein Stopp in einem
  # Ablauf der CLI: backup-full koennte die Dienste danach nicht starten.
  if [[ "${FUNCNAME[2]:-}" == compose_passthrough && "${subcommand:-}" =~ ^(ps|logs|top|images|port|stats|stop|kill)$ ]]; then bedarf=entbehrlich; fi
  fibu_laufzeit_bereitstellen "$mode" "$bedarf"
  [[ "$mode" == "managed" ]] || return 0
  fibu_lesedienst_setzen
  fibu_mit_merker_setzen
  if [[ "${subcommand:-}" =~ ^(up|create|start|restart|scale)$ ]]; then fibu_compose_reste_aufraeumen; fi
}

# ---------------------------------------------------------------------------
# Konfiguration je Modus (ohne Rotation vorhandener Geheimnisse)
# ---------------------------------------------------------------------------
# Fehlende DB-Passwoerter erzeugen; vorhandene bleiben (das Superuser-Passwort
# gilt ab dem ersten Start des Volumes, die Rollenpasswoerter gleicht
# fibu-migrate an). Jedes Passwort hat genau einen Zweck. Ein vorhandener
# Wert ausserhalb des URL-sicheren Musters bricht ab, bevor Compose laeuft
# (keine stille Rotation).
fibu_ensure_db_passwords() {
  local key value others
  for key in "${FIBU_DB_PASSWORT_SCHLUESSEL[@]}"; do
    value="${!key:-}"
    if [[ -n "$value" ]]; then
      fibu_valid_db_password "$value" || \
        die "$key hat kein gueltiges Format (32-256 Zeichen aus A-Z a-z 0-9 - _); es wird nicht ersetzt. Neuen Wert setzen: docs/operations/secret-rotation.md, Abschnitt fibu."
      continue
    fi
    others="${FIBU_DB_SUPERUSER_PASSWORD:-}|${FIBU_DB_OWNER_PASSWORD:-}|${FIBU_DB_APP_PASSWORD:-}|${POSTGRES_PASSWORD:-}|${TCMS_DB_SUPERUSER_PASSWORD:-}|${TCMS_DB_OWNER_PASSWORD:-}|${TCMS_DB_APP_PASSWORD:-}"
    value="$(rand_b64 32)"
    if ! fibu_valid_db_password "$value" || [[ "|$others|" == *"|$value|"* ]]; then
      die "Getrenntes Passwort fuer $key konnte nicht sicher erzeugt werden."
    fi
    fibu_set "$key" "$value"
    info "$key erzeugt."
  done
}

# Ausweg bei widerspruechlichen Zugangswerten: disable leert sie alle.
FIBU_ZUGANG_NEU="oder Zugangswerte neu anlegen (./taxtronik fibu disable, dann ./taxtronik fibu setup managed; Daten und Siegel-Ring bleiben)"

# Dienst-Token und Schluesselpaar fuer managed: erzeugen, wenn sie fehlen;
# vorhandene muessen zueinander passen (keine stille Reparatur).
fibu_ensure_managed_credentials() {
  local token="${FIBU_SERVICE_TOKEN:-}" tokens="${FIBU_SERVICE_TOKENS:-}"
  local private="${FIBU_ACTOR_PRIVATE_KEY:-}" kid="${FIBU_ACTOR_KEY_ID:-}" keys="${FIBU_ACTOR_PUBLIC_KEYS:-}"
  local public=""
  if [[ -z "$token" ]]; then
    [[ -z "$tokens" ]] || die "FIBU_SERVICE_TOKEN fehlt, FIBU_SERVICE_TOKENS ist gesetzt: Konfiguration klaeren (./taxtronik doctor) $FIBU_ZUGANG_NEU."
    token="$(tcms_generate_token "${TCMS_SERVICE_TOKEN:-}")"
    fibu_set FIBU_SERVICE_TOKEN "$token"
    fibu_set FIBU_SERVICE_TOKENS "$token"
    info "fibu-Dienst-Token erzeugt."
  elif [[ -z "$tokens" ]]; then
    tcms_valid_token "$token" || die "FIBU_SERVICE_TOKEN hat kein gueltiges Format; ./taxtronik fibu rotate-token nach Korrektur."
    fibu_set FIBU_SERVICE_TOKENS "$token"
  fi
  if [[ -z "$private" ]]; then
    [[ -z "$keys" && -z "$kid" ]] || die "FIBU_ACTOR_PRIVATE_KEY fehlt, kid/oeffentliche Schluessel sind gesetzt: Konfiguration klaeren (./taxtronik doctor) $FIBU_ZUGANG_NEU."
  elif [[ -z "$keys" && -z "$kid" ]]; then
    # Abbruch zwischen den beiden Schreibschritten unten: Der oeffentliche
    # Schluessel ist noch nirgends hinterlegt, das Paar entsteht neu.
    warn "Unvollstaendig angelegter Akteursschluessel fuer fibu wird ersetzt."
    private=""
  fi
  if [[ -z "$private" ]]; then
    tcms_generate_keypair ""
    fibu_set FIBU_ACTOR_PRIVATE_KEY "$_TCMS_GEN_PRIVATE"
    fibu_set FIBU_ACTOR_KEY_ID "$_TCMS_GEN_KID"
    fibu_set FIBU_ACTOR_PUBLIC_KEYS "${_TCMS_GEN_KID}=${_TCMS_GEN_PUBLIC}"
    info "Ed25519-Akteursschluessel fuer fibu erzeugt (kid ${_TCMS_GEN_KID})."
  elif [[ -z "$keys" ]]; then
    tcms_valid_kid "$kid" || die "FIBU_ACTOR_KEY_ID ist ungueltig: korrigieren $FIBU_ZUGANG_NEU."
    public="$(tcms_public_key_for_private "$private")" || die "FIBU_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel: korrigieren $FIBU_ZUGANG_NEU."
    fibu_set FIBU_ACTOR_PUBLIC_KEYS "${kid}=${public}"
  fi
  unset _TCMS_GEN_PRIVATE
}

# Wo fibu-Daten liegen koennen, je Zeile ein Name: der Container fibu-db und die
# Volumes fibu-db-data. Der Name zaehlt, nicht nur das Kennzeichen von Compose:
# Ein von Hand angelegtes Volume (Umzug, Rueckspielen) traegt keines.
fibu_datenorte() {
  docker ps -a --filter "name=^/$FIBU_DB_CONTAINER\$" --format '{{.Names}}' &&
    docker volume ls --format '{{.Name}} {{.Label "com.docker.compose.volume"}}' |
    awk '$1 ~ /(^|[_-])fibu-db-data$/ || $2 == "fibu-db-data" { print $1 }'
}

# Gibt es schon fibu-Daten? rc 0: ja (das Volume, das Compose verwendet, oder nur
# der Container), rc 1: nachweislich keine. Nie als "keine Daten" werten: rc 2,
# Docker gibt keine Auskunft, und rc 3, es gibt sie nur unter anderem Namen; Compose
# legte dann ein leeres Volume daneben an und scheiterte am Namen eines vorhandenen
# Containers. _FIBU_DATEN_UNKLAR: Grund, auch bei rc 0, wenn es daneben ein Volume
# unter anderem Namen gibt.
fibu_database_volume_exists() {
  local orte eigen fremd
  _FIBU_DATEN_UNKLAR="Docker nennt weder Container noch Volumes (Ursache oben)."
  orte="$(fibu_datenorte)" || return 2
  _FIBU_DATEN_UNKLAR=""
  eigen="$(_compose_project_name)_fibu-db-data"
  fremd="$(grep -Fvx -e "$FIBU_DB_CONTAINER" -e "$eigen" <<<"$orte" || true)"
  if [[ -n "$fremd" ]]; then
    _FIBU_DATEN_UNKLAR="fibu-Daten liegen im Volume ${fremd//$'\n'/, }, Compose verwendet aber $eigen (COMPOSE_PROJECT_NAME; docs/operations/fibu-betrieb.md, Abschnitt 7)."
  fi
  if grep -Fqx -e "$eigen" <<<"$orte"; then return 0; fi
  [[ -z "$fremd" ]] || return 3
  [[ -n "$orte" ]]
}

# Siegel-Schluesselring genau einmal erzeugen. Ein vorhandener wird nie
# ersetzt (aeltere Siegel waeren sonst nicht mehr pruefbar); fehlt er bei
# vorhandener fibu-Datenbank, gehoert er aus der Sicherung zurueck.
fibu_ensure_siegel_ring() {
  local rc=0 ids
  if [[ -e "$(fibu_material_pfad siegel-schluesselring)" ]]; then
    fibu_secrets_dir_ensure
    fibu_siegel_ring_ids >/dev/null || \
      die "Siegel-Schluesselring ist ungueltig ($(fibu_material_pfad siegel-schluesselring)); er wird nicht ersetzt. Aus der Sicherung zuruecklegen (docs/operations/fibu-betrieb.md, Abschnitt 7)."
    return 0
  fi
  fibu_database_volume_exists || rc=$?
  case "$rc" in
    0) die "Die fibu-Datenbank existiert, der Siegel-Schluesselring fehlt ($(fibu_material_pfad siegel-schluesselring)). Ring aus dem Full-Backup zuruecklegen; ein neuer Ring nur bewusst: ./taxtronik fibu rotate-siegel --neuer-ring --confirm $FIBU_NEUER_RING_WORT (aeltere Siegel bleiben dann unpruefbar)." ;;
    1) ;;
    *) die "$_FIBU_DATEN_UNKLAR Ohne Klarheit wird kein Siegel-Schluesselring erzeugt." ;;
  esac
  fibu_siegel_ring_schreiben neu
  ids="$(fibu_siegel_ring_ids)" || die "Neuer Siegel-Schluesselring ist ungueltig."
  info "Siegel-Schluesselring erzeugt (aktiv: $(head -n1 <<<"$ids"))."
}

# Image-Werte im Release-Kanal: Pins des verifizierten Last-Good-Commits.
fibu_set_images_from_state() {
  local commit pins role
  images_from_registry || return 0
  [[ -f "$STATE" ]] || return 0
  commit="$(state_value current_commit)"
  pins="$(fibu_read_release_pins "$commit")" || die "fibu-Pins des installierten Release-Stands sind nicht lesbar."
  fibu_split_pins "$pins"
  [[ -n "$_FIBU_PIN_VERSION" ]] || \
    die "Der installierte Release verankert kein fibu-Release; managed ist erst nach einem Update auf einen Release mit fibu moeglich."
  fibu_set FIBU_VERSION "$_FIBU_PIN_VERSION"
  for role in api worker migrate; do
    fibu_set "$(fibu_suffix_var "$role")" "@$(fibu_pin_digest "$role")"
  done
}

# Den Zeitstempel der Tagessiegel holt die Konsole mit der TSA aus ihren
# Einstellungen (E13, Worker-Job fibu-zeitstempel); fibu-worker braucht weder
# Adresse noch Vertrauensanker eines Zeitstempeldienstes.
fibu_configure_managed() {
  # Zuerst der Ring (bricht bei vorhandener Datenbank ohne Ring ab, bevor
  # etwas anderes geschrieben ist).
  fibu_geheimnisse_laden
  fibu_altstand_uebernehmen
  fibu_ensure_siegel_ring
  if images_from_registry; then
    fibu_set_images_from_state
  else
    prompt "Lokaler fibu-Image-Tag (taxtronik/fibu-api:<tag>, Source-Kanal)" FIBU_VERSION ""
    tcms_valid_local_tag "${FIBU_VERSION:-}" || \
      die "FIBU_VERSION muss im Source-Kanal einen lokal gebauten Tag nennen (nicht latest)."
    fibu_set FIBU_VERSION "$FIBU_VERSION"
    fibu_set FIBU_API_DIGEST_SUFFIX ""
    fibu_set FIBU_WORKER_DIGEST_SUFFIX ""
    fibu_set FIBU_MIGRATE_DIGEST_SUFFIX ""
  fi
  fibu_ensure_db_passwords
  fibu_ensure_managed_credentials
  fibu_set FIBU_URL "$FIBU_MANAGED_URL"
  fibu_set FIBU_DEPLOYMENT managed
}

# Eigener oeffentlicher Schluessel fuer die Betreiber eines externen fibu.
fibu_print_public_key_entry() {
  local public
  public="$(tcms_public_key_for_private "${FIBU_ACTOR_PRIVATE_KEY:-}")" || return 0
  # Wie info: Nicht schreibbar (volle Platte) bricht die schon wirksame Einrichtung nicht ab.
  printf '\nOeffentlicher Akteursschluessel fuer das externe fibu (an FIBU_ACTOR_PUBLIC_KEYS anhaengen):\n' || true
  printf '  %s=%s\n\n' "${FIBU_ACTOR_KEY_ID:-}" "$public" || true
}

fibu_configure_external() {
  fibu_geheimnisse_laden
  fibu_altstand_uebernehmen
  local url="${FIBU_URL:-}" token="${FIBU_SERVICE_TOKEN:-}"
  [[ "${url%/}" != "$FIBU_MANAGED_URL" ]] || url=""
  if [[ -z "$url" && -t 0 ]]; then
    read -rp 'URL des externen fibu (https://host[:port], aus den TaxTronik-Containern erreichbar): ' url || true
  fi
  fibu_valid_external_url "$url" || die "Externe FIBU_URL muss https://host[:port] ohne Pfad und ohne Zugangsdaten sein."
  if ! tcms_valid_token "$token" && [[ -t 0 ]]; then
    read -rsp 'Dienst-Token des externen fibu (wird nicht angezeigt): ' token || true
    printf '\n'
  fi
  tcms_valid_token "$token" || die "Dienst-Token fehlt oder hat kein gueltiges Format (32-512 Zeichen, kein Platzhalter)."
  if ! tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}" || ! tcms_valid_kid "${FIBU_ACTOR_KEY_ID:-}"; then
    if tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}"; then
      warn "FIBU_ACTOR_KEY_ID fehlt oder ist ungueltig; das Schluesselpaar wird ersetzt. Ein beim externen fibu schon hinterlegter oeffentlicher Schluessel gilt nicht mehr."
    fi
    tcms_generate_keypair ""
    fibu_set FIBU_ACTOR_PRIVATE_KEY "$_TCMS_GEN_PRIVATE"
    fibu_set FIBU_ACTOR_KEY_ID "$_TCMS_GEN_KID"
    unset _TCMS_GEN_PRIVATE
    info "Ed25519-Akteursschluessel fuer fibu erzeugt (kid $FIBU_ACTOR_KEY_ID)."
  fi
  fibu_set FIBU_URL "${url%/}"
  fibu_set FIBU_SERVICE_TOKEN "$token"
  # Dienstseitige Listen gehoeren dem externen Betreiber.
  fibu_set FIBU_SERVICE_TOKENS ""
  fibu_set FIBU_ACTOR_PUBLIC_KEYS ""
  fibu_set FIBU_DEPLOYMENT external
  fibu_print_public_key_entry
}

# external: Der oeffentliche Schluessel liegt beim Betreiber des externen fibu.
# Ein stillschweigend neues Paar wuerde dort abgewiesen; deploy/update brechen
# deshalb ab und nennen, was fehlt.
fibu_assert_external_keypair() {
  local public
  if ! tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}"; then
    die "FIBU_ACTOR_PRIVATE_KEY fehlt oder ist ungueltig; bei FIBU_DEPLOYMENT=external wird er nicht ersetzt. Ablage $FIBU_SECRETS_DIR aus der Sicherung zuruecklegen oder ein neues Paar anlegen und beim externen fibu hinterlegen: ./taxtronik fibu setup external."
  fi
  if ! tcms_valid_kid "${FIBU_ACTOR_KEY_ID:-}"; then
    public="$(tcms_public_key_for_private "$FIBU_ACTOR_PRIVATE_KEY" 2>/dev/null)" || public=""
    die "FIBU_ACTOR_KEY_ID fehlt oder ist ungueltig; bei FIBU_DEPLOYMENT=external wird der vorhandene Schluessel nicht ersetzt. Die Kennung steht beim externen fibu in FIBU_ACTOR_PUBLIC_KEYS vor dem oeffentlichen Schluessel ${public:-(openssl fehlt)}; als FIBU_ACTOR_KEY_ID in $ENVFILE eintragen. Ist er dort nicht hinterlegt: ./taxtronik fibu setup external (neues Paar)."
  fi
}

# Nicht-interaktiver Teil von deploy/update (prepare_env_interactive). Ein
# fehlender Modus wird als disabled persistiert; einschalten nur bewusst per
# ./taxtronik fibu setup. Den Siegel-Ring prueft doctor (FEHLT).
# managed/external: Altstand aus der .env in die Ablage uebernehmen, bevor
# irgendein Compose-Aufruf die .env liest.
configure_fibu_for_env() {
  local mode
  mode="$(fibu_deployment_mode)" || die "FIBU_DEPLOYMENT muss managed, external oder disabled sein."
  if [[ "$mode" != "disabled" ]]; then
    fibu_geheimnisse_laden
    fibu_altstand_uebernehmen
  fi
  case "$mode" in
    disabled) [[ -n "$(get_env FIBU_DEPLOYMENT)" ]] || set_env FIBU_DEPLOYMENT disabled ;;
    managed)
      # deploy/update enden hier, bevor sie etwas veraendern.
      fibu_assert_kein_offener_restore "deploy/update verweigert."
      fibu_ensure_db_passwords
      fibu_ensure_managed_credentials
      fibu_ensure_siegel_ring
      [[ "${FIBU_URL:-}" == "$FIBU_MANAGED_URL" ]] || fibu_set FIBU_URL "$FIBU_MANAGED_URL"
      ;;
    external) fibu_assert_external_keypair ;;
  esac
}

# ---------------------------------------------------------------------------
# Container-Lebenszyklus (managed)
# ---------------------------------------------------------------------------
# Release-Kanal zieht per Digest und prueft das Versionslabel; Source-Kanal
# verlangt lokal gebaute Tags.
provide_fibu_images() {
  local prefix="${TAXTRONIK_IMAGE_PREFIX:-taxtronik}" role suffix ref label
  fibu_managed || return 0
  [[ -n "${FIBU_VERSION:-}" ]] || die "FIBU_VERSION fehlt; managed ist ohne fibu-Image nicht betreibbar."
  # Vor jedem Registry-Zugriff: ohne API-Digest kein Teilbezug.
  if images_from_registry && [[ -z "$(tcms_effective_env FIBU_API_DIGEST_SUFFIX)" ]]; then
    die "fibu-api ohne Digest verweigert: Ohne fibu-api-Digest ist kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus); ohne API ist ein verwaltetes fibu nicht betreibbar."
  fi
  for role in worker migrate api; do
    suffix="$(tcms_effective_env "$(fibu_suffix_var "$role")")"
    ref="${prefix%/}/fibu-$role:${FIBU_VERSION}${suffix}"
    if images_from_registry; then
      [[ "$suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || die "fibu-$role ohne Digest aus dem signierten Release-Stand verweigert."
      info "fibu-Image per Digest beziehen: $ref"
      docker pull "$ref" >/dev/null || die "fibu-$role konnte nicht bezogen werden (Registry-Zugang pruefen)."
      label="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$ref" 2>/dev/null || true)"
      [[ "$label" == "$FIBU_VERSION" ]] || \
        die "fibu-$role-Label version=$label stimmt nicht mit der signierten fibu-Version $FIBU_VERSION ueberein."
    else
      [[ -z "$suffix" ]] || die "Source-Kanal: fibu-Digest-Suffixe muessen leer sein (lokale Images)."
      # Alle drei Images (api, worker, migrate) baut das fibu-Dockerfile.
      docker image inspect "$ref" >/dev/null 2>&1 || \
        die "Lokales Image $ref fehlt. Im fibu-Checkout bauen: docker build --target $role --build-arg FIBU_VERSION=$FIBU_VERSION -t $ref . (docs/operations/fibu-betrieb.md, Abschnitt 3)."
    fi
  done
}

# Ein nach einem Absturz wieder anlaufender Server gilt dem Healthcheck noch
# einige Sekunden als gesund, nimmt aber keine Verbindung an: selbst abfragen.
fibu_wait_db_healthy() {
  local deadline status meldung=""
  deadline=$(( $(date +%s) + 120 ))
  while :; do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)"
    if [[ "$status" == "healthy" ]] && meldung="$(fibu_db_query 'SELECT 1' postgres 2>&1 >/dev/null)"; then return 0; fi
    [[ $(date +%s) -lt $deadline ]] || die "fibu-db nach 120 s nicht bereit (Healthcheck: ${status:-fehlt}). $meldung"
    sleep 2
  done
}

# EXIT- und Signal-Trap in run_fibu_migrate (Signale siehe FIBU_RESTORE_PHASE).
# Strg-C und ein geschlossenes Terminal unterbrechen das Leeren nicht. Nach einem
# Signal laeuft es noch im Aufruf von compose; dessen Merker gilt dann weiter.
fibu_migrate_verbindung_leeren() {
  trap '' HUP INT PIPE
  trap - TERM EXIT
  ( _TAXTRONIK_INTERNAL_FIBU_MIGRATE=0 fibu_laufzeit_bereitstellen managed >/dev/null ) || \
    warn "Verbindungsdateien von fibu-migrate moeglicherweise nicht geleert; der naechste gelungene Compose-Aufruf der CLI holt es nach (./taxtronik doctor: FIBU_LAUFZEIT)."
}

# Migrationsschritt ausdruecklich und mit ausgewertetem Exit-Code; der
# beendete Container bleibt fuer doctor/status sichtbar.
run_fibu_migrate() {
  local code
  info "fibu-Migrationsschritt (Rollen-Bootstrap, Migrationen, Pruefung)"
  docker rm -f "$FIBU_MIGRATE_CONTAINER" >/dev/null 2>&1 || true
  # Nur dieser Aufruf fuellt die Verbindungsdateien (fibu_laufzeit_inhalt), jeder
  # andere leert sie: Sperre, bis der Container sie eingebunden hat. Danach liest
  # er sie auch noch, wenn sie auf dem Host schon wieder leer sind. Leer sind sie
  # auch nach einem Fehlstart (Image fehlt) oder Signal.
  (
    fibu_laufzeit_sperren
    trap fibu_migrate_verbindung_leeren EXIT
    trap 'fibu_migrate_verbindung_leeren; exit 1' HUP INT TERM
    _TAXTRONIK_INTERNAL_FIBU_MIGRATE=1 compose --profile fibu up -d --no-deps fibu-migrate || exit 1
    # Hier bricht Strg-C noch ab, im EXIT-Trap nicht mehr: deploy liefe weiter.
    if ( fibu_laufzeit_bereitstellen managed >/dev/null 2>&1 ); then trap - EXIT; fi
  ) || die "fibu-migrate konnte nicht gestartet werden."
  code="$(docker wait "$FIBU_MIGRATE_CONTAINER" 2>/dev/null || echo 1)"
  if [[ "$code" != "0" ]]; then
    compose --profile fibu logs --no-color --tail 80 fibu-migrate >&2 || true
    # Nach dem Tausch eines Restores gibt es keinen bisherigen Stand.
    fibu_restore_offen || warn "fibu-api und fibu-worker bleiben auf dem bisherigen Stand (docs/operations/fibu-betrieb.md, Abschnitt 9)."
    die "fibu-migrate fehlgeschlagen (Exit $code)."
  fi
}

# Bei offenem Restore bleiben die Dienste mit Hinweis gestoppt, ohne Fehler:
# Der Wiederanlauf nach einem Full-Backup startet danach noch die Konsole.
# Ebenso ein Dienst, den es noch nicht gibt, solange die Datenbank nachweislich
# fehlt oder kein Schema hat (setup --no-start): Er wuerde nie gesund.
fibu_bleibt_gestoppt() {
  local rc=0
  if fibu_restore_offen; then
    warn "$1 bleibt gestoppt: fibu-Wiederherstellung nicht abgeschlossen. $FIBU_RESTORE_HINWEIS"
    return 0
  fi
  ! docker inspect "taxtronik-$1" >/dev/null 2>&1 || return 1
  fibu_database_volume_exists || rc=$?
  (( rc == 1 )) || [[ "$rc" == 0 && "$(fibu_schema_vorhanden 2>/dev/null || true)" == "f" ]] || return 1
  warn "$1 bleibt gestoppt: Es gibt noch keine fibu-Datenbank mit Schema. Erster Start: ./taxtronik deploy"
}

fibu_restart_service() {
  local service="$1" timeout="${2:-180}"
  if fibu_bleibt_gestoppt "$service"; then return 0; fi
  info "$service neu starten und Healthcheck abwarten"
  compose --profile fibu up -d --no-deps --force-recreate --wait --wait-timeout "$timeout" "$service" || {
    compose --profile fibu ps "$service" >&2 || true
    compose --profile fibu logs --no-color --tail 80 "$service" >&2 || true
    return 1
  }
}

fibu_restart_api() { fibu_restart_service fibu-api 180; }

# fibu-worker hat keinen Port; das Image hat HEALTHCHECK NONE. Startfehler
# (Konfiguration, Laufzeitrolle) enden mit Exit 1, danach startet die
# restart-Policy neu. Gestartet heisst deshalb: Der Container laeuft
# FIBU_WORKER_ANLAUF_SEKUNDEN lang ohne Neustart (RestartCount unveraendert).
# Seit E3 prueft Compose zusaetzlich das Lebenszeichen (Alter der Datei
# FIBU_WORKER_LEBENSZEICHEN_PFAD, hoechstens 120 s); doctor zeigt es als
# FIBU_worker_leben.
FIBU_WORKER_ANLAUF_SEKUNDEN=15

fibu_worker_zustand() {
  docker inspect --format '{{.State.Status}} {{.RestartCount}}' "$FIBU_WORKER_CONTAINER" 2>/dev/null || true
}

fibu_worker_stabil() {
  local zustand erster frist
  zustand="$(fibu_worker_zustand)"
  [[ "$zustand" =~ ^running\ ([0-9]+)$ ]] || return 1
  erster="${BASH_REMATCH[1]}"
  frist=$(( $(tcms_now) + FIBU_WORKER_ANLAUF_SEKUNDEN ))
  while (( $(tcms_now) < frist )); do
    tcms_sleep 1
    [[ "$(fibu_worker_zustand)" == "running $erster" ]] || return 1
  done
}

fibu_restart_worker() {
  if fibu_bleibt_gestoppt fibu-worker; then return 0; fi
  info "fibu-worker neu erzeugen; Laufzustand ${FIBU_WORKER_ANLAUF_SEKUNDEN} s pruefen (kein Port)"
  if ! compose --profile fibu up -d --no-deps --force-recreate fibu-worker || ! fibu_worker_stabil; then
    compose --profile fibu ps fibu-worker >&2 || true
    compose --profile fibu logs --no-color --tail 80 fibu-worker >&2 || true
    return 1
  fi
}

# fibu-api und fibu-worker mit anderen Images (Rueckfall auf Last-Good); die
# Werte gelten nur fuer diesen Aufruf.
fibu_restart_services_with() {
  local FIBU_VERSION="$1" FIBU_API_DIGEST_SUFFIX="$2" FIBU_WORKER_DIGEST_SUFFIX="$3" FIBU_MIGRATE_DIGEST_SUFFIX="$4"
  export FIBU_VERSION FIBU_API_DIGEST_SUFFIX FIBU_WORKER_DIGEST_SUFFIX FIBU_MIGRATE_DIGEST_SUFFIX
  # Rueckfall: immer beide. Scheiterte nur fibu-api, arbeitete sonst der neue
  # fibu-worker weiter, wegen dem der Rueckfall vielleicht noetig wurde. Je eine
  # Subshell, weil der Compose-Wrapper mit `die` enden kann.
  local fehler=""
  ( fibu_restart_api ) || fehler="fibu-api"
  ( fibu_restart_worker ) || fehler+="${fehler:+ und }fibu-worker"
  [[ -z "$fehler" ]] || { warn "Mit fibu ${FIBU_VERSION:-(ohne Version)} nicht gestartet: $fehler (Diagnose oben, ohne Werte)."; return 1; }
}

# App und Worker der Konsole mit der aktuellen Umgebung neu erzeugen.
fibu_restart_writers() {
  info "App und Worker mit neuer fibu-Konfiguration neu starten"
  compose up -d --no-deps --force-recreate --wait --wait-timeout 300 app worker || \
    die "App/Worker konnten nicht neu gestartet werden."
  smoke_health || die "App nach dem Neustart nicht healthy."
}

# Sicherheitsnetz vor fibu-migrate (forward-only): Eine Datenbank nachweislich
# ohne Schema ist nur dann der erste Start, wenn es nie eine Sicherung gab; jede
# andere Lage verhindert die Migration ohne Backup.
fibu_backup_before_migration() {
  fibu_assert_kein_offener_restore "fibu-migrate laeuft nicht."
  if fibu_schema_pruefen "fibu-migrate laeuft nicht."; then
    backup_fibu_with_upload || die "fibu-Backup vor der Migration fehlgeschlagen; fibu-migrate laeuft nicht."
  else
    fibu_assert_erster_start
    info "Erster fibu-Start erkannt; Backup vor der Migration entfaellt."
  fi
}

# Compose legt ein fehlendes Volume leer an: nur, wenn klar ist, dass die Daten
# nicht woanders liegen.
fibu_db_starten() {
  local rc=0
  fibu_database_volume_exists || rc=$?
  (( rc < 2 )) || die "fibu-db nicht gestartet. $_FIBU_DATEN_UNKLAR"
  info "fibu-Datenbank starten"
  compose --profile fibu up -d --no-deps fibu-db || die "fibu-db konnte nicht gestartet werden."
  fibu_wait_db_healthy
}

# Datenbank -> Migration -> Dienst -> Worker. Fehler vor dem Dienstwechsel
# lassen die laufenden fibu-Dienste unveraendert.
start_fibu_services() {
  fibu_managed || return 0
  fibu_db_starten
  fibu_backup_before_migration
  run_fibu_migrate
  fibu_restart_api || die "fibu-api wurde nicht healthy (Diagnose oben, ohne Werte)."
  fibu_restart_worker || die "fibu-worker wurde nicht healthy (Diagnose oben, ohne Werte)."
}

# Aktiviert ein verwaltetes fibu auf einer laufenden Installation.
fibu_activate() {
  provide_fibu_images
  start_fibu_services
  fibu_restart_writers
}

# Entfernt verwaltete fibu-Container und -Netze. Das Volume fibu-db-data und
# das Material unter FIBU_SECRETS_DIR bleiben immer erhalten.
fibu_remove_containers() {
  local container network
  ( fibu_compose_reste_aufraeumen ) || true
  for container in "$FIBU_WORKER_CONTAINER" "$FIBU_API_CONTAINER" "$FIBU_MIGRATE_CONTAINER" "$FIBU_DB_CONTAINER"; do
    docker inspect "$container" >/dev/null 2>&1 || continue
    info "Container $container stoppen und entfernen"
    docker stop --time 60 "$container" >/dev/null || warn "$container liess sich nicht stoppen."
    docker rm "$container" >/dev/null || warn "$container liess sich nicht entfernen."
  done
  for network in "$FIBU_FRONTEND_NETWORK" "$FIBU_BACKEND_NETWORK" "$FIBU_EGRESS_NETWORK"; do
    docker network inspect "$network" >/dev/null 2>&1 || continue
    docker network rm "$network" >/dev/null || warn "Netz $network ist noch belegt; nach dem Neustart von app/worker erneut 'fibu disable' ausfuehren."
  done
}

# ---------------------------------------------------------------------------
# Release-Vertrag: deploy, update, rollback
# ---------------------------------------------------------------------------
# Exportiert die fibu-Pins eines signiert verifizierten Commits fuer den
# laufenden Prozess. Nur der verwaltete Modus braucht sie: Fehlen sie, bricht
# der Ablauf vor jedem Backup, jeder Migration und jedem Containerwechsel ab.
fibu_stage_release_pins() {
  local commit="$1" mode pins="" role
  mode="$(fibu_deployment_mode)" || die "FIBU_DEPLOYMENT muss managed, external oder disabled sein."
  if [[ "$mode" != "managed" ]]; then
    export FIBU_VERSION="" FIBU_API_DIGEST_SUFFIX="" FIBU_WORKER_DIGEST_SUFFIX="" FIBU_MIGRATE_DIGEST_SUFFIX=""
    return 0
  fi
  pins="$(fibu_read_release_pins "$commit")" || \
    die "fibu-Pins im signierten Release-Commit ${commit:0:12} sind nicht lesbar; verwaltetes fibu verweigert."
  fibu_split_pins "$pins"
  [[ -n "$_FIBU_PIN_VERSION" ]] || \
    die "Der signierte Release-Stand ${commit:0:12} verankert kein fibu-Release; FIBU_DEPLOYMENT=managed ist damit nicht betreibbar (./taxtronik fibu disable oder anderen Release waehlen). Es wurde nichts veraendert."
  export FIBU_VERSION="$_FIBU_PIN_VERSION"
  for role in api worker migrate; do
    export "$(fibu_suffix_var "$role")=@$(fibu_pin_digest "$role")"
  done
}

# deploy/update: Datenbank -> Migration -> Dienst -> Worker mit den gestagten
# Images. Wird ein neuer Dienst nicht gesund, starten die Last-Good-Images aus
# .env wieder (wie beim Tax-CMS); der Ablauf bricht dann ab.
start_fibu_for_deploy() {
  fibu_managed || return 0
  local previous_version previous_api previous_worker previous_migrate
  previous_version="$(get_env FIBU_VERSION)"
  previous_api="$(get_env FIBU_API_DIGEST_SUFFIX)"
  previous_worker="$(get_env FIBU_WORKER_DIGEST_SUFFIX)"
  previous_migrate="$(get_env FIBU_MIGRATE_DIGEST_SUFFIX)"
  fibu_db_starten
  fibu_backup_before_migration
  run_fibu_migrate
  # Anders als im Rueckfall: Scheitert fibu-api, bleibt der laufende fibu-worker
  # unangetastet, statt auf eine Version zu wechseln, die gerade scheitert.
  if fibu_restart_api && fibu_restart_worker; then
    fibu_ensure_backup_schedule
    return 0
  fi
  warn "Neue fibu-Dienste wurden nicht healthy; vorherigen Containerstand wiederherstellen."
  if [[ -n "$previous_version" && \
        "$previous_version$previous_api$previous_worker$previous_migrate" != "${FIBU_VERSION:-}${FIBU_API_DIGEST_SUFFIX:-}${FIBU_WORKER_DIGEST_SUFFIX:-}${FIBU_MIGRATE_DIGEST_SUFFIX:-}" ]]; then
    fibu_restart_services_with "$previous_version" "$previous_api" "$previous_worker" "$previous_migrate" || \
      warn "Auch die vorherigen fibu-Dienste konnten nicht wiederhergestellt werden."
  fi
  return 1
}

# Rollback: Das Ziel muss das verwaltete fibu kennen; im Release-Kanal gelten
# die Pins seines signiert verifizierten Commits.
fibu_prepare_rollback() {
  local target_commit="$1" current_commit="$2" pins="" role
  export _TAXTRONIK_ROLLBACK_FIBU_CHANGED=0
  fibu_managed || return 0
  fibu_assert_kein_offener_restore "Rollback verweigert."
  git -C "$ROOT" cat-file -e "${target_commit}:infra/compose/docker-compose.fibu.yml" 2>/dev/null || \
    die "Rollback-Ziel ${target_commit:0:12} kennt das verwaltete fibu nicht; zuerst ./taxtronik fibu disable (Daten bleiben im Volume fibu-db-data)."
  if images_from_registry; then
    pins="$(fibu_read_release_pins "$current_commit")" || pins=""
    fibu_split_pins "$pins"
    export _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_VERSION="$_FIBU_PIN_VERSION"
    export _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_API="${_FIBU_PIN_API:+@$_FIBU_PIN_API}"
    export _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_WORKER="${_FIBU_PIN_WORKER:+@$_FIBU_PIN_WORKER}"
    export _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_MIGRATE="${_FIBU_PIN_MIGRATE:+@$_FIBU_PIN_MIGRATE}"
    fibu_stage_release_pins "$target_commit"
  else
    export _TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_VERSION="${FIBU_VERSION:-}"
    for role in API WORKER MIGRATE; do export "_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_$role="; done
  fi
}

# Rollback-Aktivierung ohne Migrationsschritt (Rollback migriert nie), vor
# app/worker, damit ein Fehler vor der Writer-Aktivierung abbricht.
fibu_rollback_activate() {
  fibu_managed || return 0
  export _TAXTRONIK_ROLLBACK_FIBU_CHANGED=1
  if ! { fibu_restart_api && fibu_restart_worker; }; then
    die "Rollback abgebrochen: fibu-api/fibu-worker mit den Images des Ziel-Releases nicht healthy."
  fi
}

fibu_rollback_recover() {
  [[ "${_TAXTRONIK_ROLLBACK_FIBU_CHANGED:-0}" == "1" ]] || return 0
  [[ -n "${_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_VERSION:-}" ]] || return 0
  fibu_restart_services_with "$_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_VERSION" \
    "${_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_API:-}" "${_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_WORKER:-}" \
    "${_TAXTRONIK_ROLLBACK_LAST_GOOD_FIBU_MIGRATE:-}" || \
    warn "Last-Good-fibu konnte nicht wiederhergestellt werden; ./taxtronik fibu status pruefen."
}

# ---------------------------------------------------------------------------
# Rotation mit Ueberlappung und Wiederaufnahme (Muster tcms.sh)
# ---------------------------------------------------------------------------
# Zustandsdatei ohne Geheimnisse (0600): Art, Phase, kid bzw. Token-Kennung
# von alt und neu, Zeitpunkte. Neue Geheimnisse liegen bis zur Umstellung als
# *_NEXT in der .env (0600), nie in dieser Datei.
#   prepared  : NEXT erzeugt
#   published : fibu-api akzeptiert alt und neu
#   switched  : app/worker nutzen neu; alt wird nach der Wartezeit entfernt
_fibu_rotation_value() {
  grep -E "^${1}=" "$FIBU_ROTATION_STATE" | head -n1 | cut -d= -f2- || true
}

fibu_read_rotation_state() {
  local key
  [[ -f "$FIBU_ROTATION_STATE" && ! -L "$FIBU_ROTATION_STATE" ]] || \
    die "fibu-Rotationszustand ist keine regulaere Datei: $FIBU_ROTATION_STATE"
  [[ "$(fibu_file_mode "$FIBU_ROTATION_STATE")" == "600" && \
     "$(fibu_file_owner "$FIBU_ROTATION_STATE")" == "$(id -u)" ]] || \
    die "fibu-Rotationszustand muss dem Operator gehoeren und Modus 0600 haben: $FIBU_ROTATION_STATE"
  for key in format kind phase old_id new_id created_at_epoch switched_at_epoch; do
    [[ "$(grep -c "^${key}=" "$FIBU_ROTATION_STATE")" == "1" ]] || \
      die "fibu-Rotationszustand ist beschaedigt ($key); nicht raten, manuell pruefen."
  done
  _FIBU_ROT_KIND="$(_fibu_rotation_value kind)"
  _FIBU_ROT_PHASE="$(_fibu_rotation_value phase)"
  _FIBU_ROT_OLD="$(_fibu_rotation_value old_id)"
  _FIBU_ROT_NEW="$(_fibu_rotation_value new_id)"
  _FIBU_ROT_CREATED="$(_fibu_rotation_value created_at_epoch)"
  _FIBU_ROT_SWITCHED="$(_fibu_rotation_value switched_at_epoch)"
  [[ "$(_fibu_rotation_value format)" == "1" && \
     ( "$_FIBU_ROT_KIND" == "token" || "$_FIBU_ROT_KIND" == "key" ) && \
     "$_FIBU_ROT_PHASE" =~ ^(prepared|published|switched)$ && \
     "$_FIBU_ROT_OLD" =~ ^(tok:[0-9a-f]{16}|[A-Za-z0-9._-]{1,64})$ && \
     "$_FIBU_ROT_NEW" =~ ^(tok:[0-9a-f]{16}|[A-Za-z0-9._-]{1,64})$ && \
     "$_FIBU_ROT_OLD" != "$_FIBU_ROT_NEW" && \
     "$_FIBU_ROT_CREATED" =~ ^[0-9]{10}$ && \
     ( -z "$_FIBU_ROT_SWITCHED" || "$_FIBU_ROT_SWITCHED" =~ ^[0-9]{10}$ ) ]] || \
    die "fibu-Rotationszustand ist ungueltig; nicht raten, manuell pruefen."
  if [[ "$_FIBU_ROT_PHASE" == "switched" ]]; then
    [[ -n "$_FIBU_ROT_SWITCHED" ]] || die "fibu-Rotationszustand: Umstellungszeitpunkt fehlt."
  fi
}

fibu_write_rotation_state() {
  local inhalt
  inhalt="$(
    printf 'format=1\n'
    printf 'kind=%s\n' "$_FIBU_ROT_KIND"
    printf 'phase=%s\n' "$_FIBU_ROT_PHASE"
    printf 'old_id=%s\n' "$_FIBU_ROT_OLD"
    printf 'new_id=%s\n' "$_FIBU_ROT_NEW"
    printf 'created_at_epoch=%s\n' "$_FIBU_ROT_CREATED"
    printf 'switched_at_epoch=%s\n' "$_FIBU_ROT_SWITCHED"
  )"
  datei_ersetzen "$FIBU_ROTATION_STATE" "$inhalt"$'\n' || \
    die "fibu-Rotationszustand konnte nicht geschrieben werden; der bisherige bleibt. Denselben Befehl wiederholen."
}

fibu_rotation_next_id() {
  if [[ "$_FIBU_ROT_KIND" == "token" ]]; then
    [[ -n "${FIBU_SERVICE_TOKEN_NEXT:-}" ]] && tcms_token_id "$FIBU_SERVICE_TOKEN_NEXT"
  else
    [[ -n "${FIBU_ACTOR_PRIVATE_KEY_NEXT:-}" ]] && printf '%s' "${FIBU_ACTOR_KEY_ID_NEXT:-}"
  fi
  return 0
}

fibu_rotation_current_id() {
  if [[ "$_FIBU_ROT_KIND" == "token" ]]; then tcms_token_id "${FIBU_SERVICE_TOKEN:-}"
  else printf '%s' "${FIBU_ACTOR_KEY_ID:-}"; fi
}

fibu_rotation_clear_next() {
  if [[ "$_FIBU_ROT_KIND" == "token" ]]; then
    [[ -z "${FIBU_SERVICE_TOKEN_NEXT:-}" && ! -e "$(fibu_geheimnis_pfad FIBU_SERVICE_TOKEN_NEXT)" ]] || \
      fibu_set FIBU_SERVICE_TOKEN_NEXT ""
  else
    [[ -z "${FIBU_ACTOR_PRIVATE_KEY_NEXT:-}" && ! -e "$(fibu_geheimnis_pfad FIBU_ACTOR_PRIVATE_KEY_NEXT)" ]] || \
      fibu_set FIBU_ACTOR_PRIVATE_KEY_NEXT ""
    [[ -z "$(get_env FIBU_ACTOR_KEY_ID_NEXT)" ]] || fibu_set FIBU_ACTOR_KEY_ID_NEXT ""
  fi
}

fibu_assert_rotation_baseline() {
  local kind="$1" public
  if [[ "$kind" == "token" ]]; then
    tcms_valid_token "${FIBU_SERVICE_TOKEN:-}" || die "FIBU_SERVICE_TOKEN hat kein gueltiges Format."
    tcms_valid_token_list "${FIBU_SERVICE_TOKENS:-}" || die "FIBU_SERVICE_TOKENS ist ungueltig."
    [[ "${FIBU_SERVICE_TOKENS}" == "${FIBU_SERVICE_TOKEN}" ]] || \
      die "FIBU_SERVICE_TOKENS muss vor einer Rotation genau das aktuelle Token enthalten (./taxtronik fibu status)."
  else
    tcms_valid_public_key_list "${FIBU_ACTOR_PUBLIC_KEYS:-}" || die "FIBU_ACTOR_PUBLIC_KEYS ist ungueltig."
    public="$(tcms_public_key_for_private "${FIBU_ACTOR_PRIVATE_KEY:-}")" || \
      die "FIBU_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel."
    [[ "${FIBU_ACTOR_PUBLIC_KEYS}" == "${FIBU_ACTOR_KEY_ID:-}=${public}" ]] || \
      die "FIBU_ACTOR_PUBLIC_KEYS muss vor einer Rotation genau den aktuellen Schluessel enthalten (./taxtronik fibu status)."
  fi
}

fibu_rotation_begin() {
  local kind="$1" token
  fibu_assert_rotation_baseline "$kind"
  _FIBU_ROT_KIND="$kind"; _FIBU_ROT_PHASE="prepared"
  _FIBU_ROT_CREATED="$(tcms_now)"; _FIBU_ROT_SWITCHED=""
  if [[ "$kind" == "token" ]]; then
    token="$(tcms_generate_token "$FIBU_SERVICE_TOKEN" "${TCMS_SERVICE_TOKEN:-}")"
    _FIBU_ROT_OLD="$(tcms_token_id "$FIBU_SERVICE_TOKEN")"; _FIBU_ROT_NEW="$(tcms_token_id "$token")"
    fibu_write_rotation_state
    fibu_set FIBU_SERVICE_TOKEN_NEXT "$token"
  else
    tcms_generate_keypair "$FIBU_ACTOR_PUBLIC_KEYS"
    _FIBU_ROT_OLD="$FIBU_ACTOR_KEY_ID"; _FIBU_ROT_NEW="$_TCMS_GEN_KID"
    fibu_write_rotation_state
    fibu_set FIBU_ACTOR_KEY_ID_NEXT "$_TCMS_GEN_KID"
    fibu_set FIBU_ACTOR_PRIVATE_KEY_NEXT "$_TCMS_GEN_PRIVATE"
    unset _TCMS_GEN_PRIVATE
  fi
  info "fibu-Rotation vorbereitet: ${_FIBU_ROT_OLD} -> ${_FIBU_ROT_NEW}"
}

# Phase prepared: neuen Eintrag veroeffentlichen und fibu-api neu starten.
fibu_rotation_publish() {
  local next_id public
  next_id="$(fibu_rotation_next_id)"
  if [[ "$next_id" != "$_FIBU_ROT_NEW" ]]; then
    warn "Unterbrochene Vorbereitung ohne neuen Wert gefunden; Rotation beginnt neu."
    fibu_rotation_clear_next
    rm -f -- "$FIBU_ROTATION_STATE"
    fibu_rotation_begin "$_FIBU_ROT_KIND"
    next_id="$_FIBU_ROT_NEW"
  fi
  if [[ "$_FIBU_ROT_KIND" == "token" ]]; then
    tcms_token_list_contains "${FIBU_SERVICE_TOKENS:-}" "$FIBU_SERVICE_TOKEN_NEXT" || \
      fibu_set FIBU_SERVICE_TOKENS "${FIBU_SERVICE_TOKENS:+$FIBU_SERVICE_TOKENS,}$FIBU_SERVICE_TOKEN_NEXT"
    tcms_valid_token_list "$FIBU_SERVICE_TOKENS" || die "FIBU_SERVICE_TOKENS waere ungueltig; Rotation angehalten."
  else
    public="$(tcms_public_key_for_private "$FIBU_ACTOR_PRIVATE_KEY_NEXT")" || \
      die "Neuer privater Schluessel ist ungueltig; Rotation angehalten."
    [[ -n "$(tcms_public_key_of_kid "${FIBU_ACTOR_PUBLIC_KEYS:-}" "$next_id")" ]] || \
      fibu_set FIBU_ACTOR_PUBLIC_KEYS "${FIBU_ACTOR_PUBLIC_KEYS:+$FIBU_ACTOR_PUBLIC_KEYS,}${next_id}=${public}"
    [[ "$(tcms_public_key_of_kid "$FIBU_ACTOR_PUBLIC_KEYS" "$next_id")" == "$public" ]] || \
      die "kid $next_id ist mit einem anderen Schluessel gelistet; Rotation angehalten."
    tcms_valid_public_key_list "$FIBU_ACTOR_PUBLIC_KEYS" || die "FIBU_ACTOR_PUBLIC_KEYS waere ungueltig; Rotation angehalten."
  fi
  fibu_restart_api || die "fibu-api mit alt+neu nicht healthy; Rotation bleibt in Phase prepared (erneut ausfuehren)."
  _FIBU_ROT_PHASE="published"
  fibu_write_rotation_state
  info "fibu-api akzeptiert alten und neuen Wert."
}

# Phase published: app/worker umstellen (idempotent), Zeitpunkt festhalten.
fibu_rotation_switch() {
  if [[ "$(fibu_rotation_current_id)" != "$_FIBU_ROT_NEW" ]]; then
    [[ "$(fibu_rotation_next_id)" == "$_FIBU_ROT_NEW" ]] || \
      die "Neuer Wert fehlt in .env, app/worker sind nicht umgestellt; Rotation nicht fortsetzbar (manuell pruefen)."
    if [[ "$_FIBU_ROT_KIND" == "token" ]]; then
      fibu_set FIBU_SERVICE_TOKEN "$FIBU_SERVICE_TOKEN_NEXT"
    else
      fibu_set FIBU_ACTOR_PRIVATE_KEY "$FIBU_ACTOR_PRIVATE_KEY_NEXT"
      fibu_set FIBU_ACTOR_KEY_ID "$FIBU_ACTOR_KEY_ID_NEXT"
    fi
  elif [[ "$_FIBU_ROT_KIND" == "key" && -n "${FIBU_ACTOR_PRIVATE_KEY_NEXT:-}" ]]; then
    # Abbruch zwischen den beiden Schreibvorgaengen: Paar vervollstaendigen.
    fibu_set FIBU_ACTOR_PRIVATE_KEY "$FIBU_ACTOR_PRIVATE_KEY_NEXT"
  fi
  fibu_restart_writers
  _FIBU_ROT_PHASE="switched"
  _FIBU_ROT_SWITCHED="$(tcms_now)"
  fibu_write_rotation_state
  fibu_rotation_clear_next
}

# Phase switched: nach der Wartezeit alten Eintrag entfernen, fibu-api neu.
fibu_rotation_retire() {
  local min_wait list entry kept="" current_id
  local -a entries
  fibu_rotation_clear_next
  current_id="$(fibu_rotation_current_id)"
  [[ "$current_id" == "$_FIBU_ROT_NEW" && "$_FIBU_ROT_OLD" != "$current_id" ]] || \
    die "Aktueller Wert ist nicht der neue ($current_id); alter Eintrag wird nicht entfernt."
  if [[ "$_FIBU_ROT_KIND" == "key" ]]; then min_wait="$FIBU_KEY_ROTATION_MIN_WAIT"; else min_wait="$FIBU_TOKEN_ROTATION_MIN_WAIT"; fi
  tcms_wait_until $(( _FIBU_ROT_SWITCHED + min_wait ))
  if [[ "$_FIBU_ROT_KIND" == "token" ]]; then
    list="${FIBU_SERVICE_TOKENS:-}"
    IFS=',' read -r -a entries <<<"$list"
    for entry in "${entries[@]}"; do
      [[ "$(tcms_token_id "$entry")" == "$_FIBU_ROT_OLD" ]] || kept+="${kept:+,}$entry"
    done
    tcms_token_list_contains "$kept" "$FIBU_SERVICE_TOKEN" || die "Aktuelles Token fehlt in der Liste; nichts entfernt."
    [[ "$kept" == "$list" ]] || fibu_set FIBU_SERVICE_TOKENS "$kept"
  else
    list="${FIBU_ACTOR_PUBLIC_KEYS:-}"
    IFS=',' read -r -a entries <<<"$list"
    for entry in "${entries[@]}"; do
      [[ "${entry%%=*}" == "$_FIBU_ROT_OLD" ]] || kept+="${kept:+,}$entry"
    done
    [[ -n "$(tcms_public_key_of_kid "$kept" "$FIBU_ACTOR_KEY_ID")" ]] || die "Aktueller Schluessel fehlt in der Liste; nichts entfernt."
    [[ "$kept" == "$list" ]] || fibu_set FIBU_ACTOR_PUBLIC_KEYS "$kept"
  fi
  fibu_restart_api || die "fibu-api nach dem Entfernen nicht healthy; erneut ausfuehren (Zustand bleibt)."
  rm -f -- "$FIBU_ROTATION_STATE"
  info "fibu-Rotation abgeschlossen: ${_FIBU_ROT_OLD} entfernt, ${_FIBU_ROT_NEW} aktiv."
}

cmd_fibu_rotate() {
  local kind="$1"
  fibu_load_env
  [[ "$(fibu_deployment_mode)" == "managed" ]] || \
    die "rotate-$kind gilt fuer FIBU_DEPLOYMENT=managed. Externes fibu: docs/operations/secret-rotation.md (Abschnitt fibu)."
  fibu_assert_kein_offener_restore "Rotation verweigert."
  if [[ -e "$FIBU_ROTATION_STATE" ]]; then
    fibu_read_rotation_state
    [[ "$_FIBU_ROT_KIND" == "$kind" ]] || \
      die "Eine fibu-Rotation ($_FIBU_ROT_KIND) ist nicht abgeschlossen; zuerst ./taxtronik fibu rotate-$_FIBU_ROT_KIND erneut ausfuehren."
    info "Unterbrochene fibu-Rotation wird fortgesetzt (Phase $_FIBU_ROT_PHASE)."
  else
    fibu_rotation_begin "$kind"
  fi
  [[ "$_FIBU_ROT_PHASE" != "prepared" ]] || fibu_rotation_publish
  [[ "$_FIBU_ROT_PHASE" != "published" ]] || fibu_rotation_switch
  fibu_rotation_retire
}

# ---------------------------------------------------------------------------
# Siegel-Schluesselring (FIBU-AUDIT-TRAIL-001)
# ---------------------------------------------------------------------------
# Neuen Schluessel anhaengen und aktiv setzen; alte bleiben fuer immer im Ring
# (die Pruefung aelterer Siegel braucht sie). Danach fibu-worker neu erzeugen
# (Compose kopiert das Material beim Erzeugen in den Container). Mit
# --neuer-ring und Bestaetigungswort: neuer Ring ohne den bisherigen (nur nach
# einem Verlust; aeltere Siegel sind dann nicht mehr pruefbar).
cmd_fibu_rotate_siegel() {
  local neu=0 confirm="" vorher="" nachher
  while (( $# > 0 )); do
    case "$1" in
      --neuer-ring) neu=1 ;;
      --confirm)
        (( $# >= 2 )) || die "--confirm braucht das Bestaetigungswort."
        confirm="$2"; shift ;;
      *) die "Unbekannte Option fuer rotate-siegel (./taxtronik fibu help)." ;;
    esac
    shift
  done
  if (( neu == 1 )); then
    [[ "$confirm" == "$FIBU_NEUER_RING_WORT" ]] || \
      die "--neuer-ring verlangt --confirm $FIBU_NEUER_RING_WORT: Siegel mit Schluesseln, die nicht mehr im Ring stehen, sind danach nicht mehr pruefbar."
  elif [[ -n "$confirm" ]]; then
    die "--confirm gilt nur zusammen mit --neuer-ring."
  fi
  fibu_load_env
  [[ "$(fibu_deployment_mode)" == "managed" ]] || die "rotate-siegel gilt fuer FIBU_DEPLOYMENT=managed."
  fibu_sperren
  if (( neu == 1 )); then
    if fibu_material_vorhanden siegel-schluesselring; then
      die "Ein Siegel-Schluesselring ist vorhanden; --neuer-ring gilt nur, wenn er verloren ist. Normale Rotation: ./taxtronik fibu rotate-siegel."
    fi
    warn "Neuer Siegel-Schluesselring ohne den bisherigen: Siegel mit fehlenden Schluessel-IDs sind nicht mehr pruefbar (doctor meldet sie)."
    fibu_siegel_ring_schreiben neu
  else
    vorher="$(fibu_siegel_ring_ids)" || \
      die "Siegel-Schluesselring fehlt oder ist ungueltig; nichts rotiert (./taxtronik fibu status)."
    fibu_siegel_ring_schreiben rotieren
  fi
  nachher="$(fibu_siegel_ring_ids)" || die "Siegel-Schluesselring nach der Rotation ungueltig."
  if [[ -n "$vorher" ]]; then
    local id
    local -a alte
    IFS=',' read -r -a alte <<<"$(sed -n 2p <<<"$vorher")"
    for id in "${alte[@]}"; do
      [[ ",$(sed -n 2p <<<"$nachher")," == *",$id,"* ]] || die "Schluessel $id fehlt nach der Rotation im Ring; manuell pruefen."
    done
  fi
  info "Siegel-Schluesselring: aktiv $(head -n1 <<<"$nachher") (IDs: $(sed -n 2p <<<"$nachher"))."
  if [[ "$(docker inspect --format '{{.State.Running}}' "$FIBU_WORKER_CONTAINER" 2>/dev/null || true)" == "true" ]]; then
    fibu_restart_worker || \
      die "fibu-worker mit dem neuen Ring nicht healthy; der Ring ist gespeichert. Neustart: ./taxtronik compose --profile fibu up -d --force-recreate fibu-worker (rotate-siegel nicht wiederholen)."
  else
    info "fibu-worker laeuft nicht; der naechste Start verwendet den neuen Ring."
  fi
}

# ---------------------------------------------------------------------------
# Material verwalten: ./taxtronik fibu material [<name> <datei>|<name> --entfernen]
# ---------------------------------------------------------------------------
cmd_fibu_material() {
  local name="${1:-}" quelle="${2:-}" pfad
  fibu_load_env
  if [[ -z "$name" ]]; then
    printf 'fibu-Material (%s):\n' "$FIBU_SECRETS_DIR"
    for name in "${FIBU_MATERIALIEN[@]}"; do
      if fibu_material_vorhanden "$name"; then
        printf '  %-22s vorhanden (%s)\n' "$name" "$(fibu_material_kennung "$name")"
      elif fibu_material_pflicht "$name"; then
        printf '  %-22s FEHLT (Pflicht bei managed)\n' "$name"
      else
        printf '  %-22s -\n' "$name"
      fi
    done
    return 0
  fi
  fibu_material_datei "$name" >/dev/null || \
    die "Unbekanntes fibu-Material: $name (erlaubt: ${FIBU_MATERIALIEN[*]})."
  [[ -n "$quelle" && $# -eq 2 ]] || die "Nutzung: ./taxtronik fibu material <name> <datei>|--entfernen"
  if fibu_managed; then fibu_sperren; fi
  if [[ "$quelle" == "--entfernen" ]]; then
    fibu_material_pflicht "$name" && die "Pflichtmaterial $name wird nicht entfernt."
    pfad="$(fibu_material_pfad "$name")"
    [[ -e "$pfad" ]] || { info "fibu-Material $name ist nicht hinterlegt."; return 0; }
    rm -f -- "$pfad"
    info "fibu-Material $name entfernt; wirksam nach dem Neustart von fibu-worker."
  else
    if [[ "$name" == "siegel-schluesselring" ]] && fibu_material_vorhanden siegel-schluesselring; then
      die "Ein Siegel-Schluesselring ist vorhanden und wird nie ersetzt; neue Schluessel mit ./taxtronik fibu rotate-siegel."
    fi
    fibu_material_speichern "$name" "$quelle"
  fi
  if fibu_managed && [[ "$(docker inspect --format '{{.State.Running}}' "$FIBU_WORKER_CONTAINER" 2>/dev/null || true)" == "true" ]]; then
    fibu_restart_worker || die "fibu-worker mit dem neuen Material nicht healthy (Diagnose oben)."
  fi
}

# ---------------------------------------------------------------------------
# Lage der Datenbank (live, nur lesend als Superuser im Container: RLS gilt
# fuer Superuser nicht)
# ---------------------------------------------------------------------------
# $2: Datenbank (Standard fibu).
fibu_db_query() {
  docker exec "$FIBU_DB_CONTAINER" psql -X -q -U fibu -d "${2:-fibu}" -v ON_ERROR_STOP=1 -tA -c "$1"
}

# t: Migrationen sind gelaufen, f: kein Schema. rc != 0: Datenbank fehlt oder
# nimmt keine Verbindung an. pg_isready im Healthcheck meldet beides als gesund.
fibu_schema_vorhanden() {
  fibu_db_query "SELECT to_regclass('public._prisma_migrations') IS NOT NULL"
}

FIBU_KEIN_ZUGRIFF="Der Server antwortet, die Datenbank fibu aber nicht (voller Datentraeger, Verbindungsgrenze, gesperrt). Das belegt keinen Schaden: zuerst die Ursache beheben (docs/operations/fibu-betrieb.md, Abschnitt 11)."

# Zustand der Datenbank fibu: fehlt, schema, leer (keine Tabelle), fremd
# (Tabellen ohne Migrationsstand) oder kein-zugriff (FIBU_KEIN_ZUGRIFF; die
# Meldung des Servers geht nach stderr). rc 1: Server nicht abfragbar.
fibu_db_bestand() {
  case "$(fibu_db_query "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'fibu')" postgres || true)" in
    t) ;;
    f) printf 'fehlt'; return 0 ;;
    *) return 1 ;;
  esac
  case "$(fibu_schema_vorhanden || true)" in
    t) printf 'schema'; return 0 ;;
    f) ;;
    *) printf 'kein-zugriff'; return 0 ;;
  esac
  case "$(fibu_db_query "SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%')" || true)" in
    t) printf 'fremd' ;;
    f) printf 'leer' ;;
    *) printf 'kein-zugriff' ;;
  esac
}

# Vor Migration und Sicherung. rc 0: mit Schema, rc 1: nachweislich ohne; jede
# andere Lage bricht ab. $1: Folge.
fibu_schema_pruefen() {
  case "$(fibu_db_bestand || true)" in
    schema) return 0 ;;
    leer|fremd) return 1 ;;
    fehlt)
      # Der Restore ersetzte neuere Daten unter anderem Namen durch einen Dump.
      fibu_database_volume_exists || true
      die "$1 Die Datenbank fibu fehlt. ${_FIBU_DATEN_UNKLAR:-$FIBU_RESTORE_HINWEIS}"
      ;;
    kein-zugriff) die "$1 $FIBU_KEIN_ZUGRIFF" ;;
    *) die "$1 Datenbankserver fibu-db nicht abfragbar (Ursache oben)." ;;
  esac
}

# Setzt _FIBU_SIEGEL_IDS_DB (Komma-Liste) und _FIBU_SIEGEL_FEHLENDE_IDS (nicht
# im Ring). rc 1: Datenbank nicht abfragbar, rc 2: Siegeltabelle fehlt.
fibu_siegel_ids_lage() {
  local db="${1:-fibu}" ring_ids="" id
  local -a ids
  _FIBU_SIEGEL_IDS_DB=""; _FIBU_SIEGEL_FEHLENDE_IDS=""
  case "$(fibu_db_query "SELECT to_regclass('public.fibu_audit_seal') IS NOT NULL" "$db" 2>/dev/null || true)" in
    t) ;;
    f) return 2 ;;
    *) return 1 ;;
  esac
  _FIBU_SIEGEL_IDS_DB="$(fibu_db_query "SELECT coalesce(string_agg(DISTINCT key_id, ',' ORDER BY key_id), '') FROM fibu_audit_seal" "$db" 2>/dev/null)" || return 1
  [[ "$_FIBU_SIEGEL_IDS_DB" =~ ^[A-Za-z0-9._,-]*$ ]] || return 1
  ring_ids="$(fibu_siegel_ring_ids 2>/dev/null | sed -n 2p)" || ring_ids=""
  [[ -n "$_FIBU_SIEGEL_IDS_DB" ]] || return 0
  IFS=',' read -r -a ids <<<"$_FIBU_SIEGEL_IDS_DB"
  for id in "${ids[@]}"; do
    [[ ",$ring_ids," == *",$id,"* ]] || _FIBU_SIEGEL_FEHLENDE_IDS+="${_FIBU_SIEGEL_FEHLENDE_IDS:+,}$id"
  done
  return 0
}

# Schluessel-IDs und zusaetzlich _FIBU_SIEGEL_OHNE_STEMPEL; rc wie oben.
fibu_siegel_lage() {
  local rc=0
  _FIBU_SIEGEL_OHNE_STEMPEL=0
  fibu_siegel_ids_lage || rc=$?
  (( rc == 0 )) || return "$rc"
  case "$(fibu_db_query "SELECT to_regclass('public.fibu_audit_seal_timestamp') IS NOT NULL" 2>/dev/null || true)" in
    t) ;;
    f) return 2 ;;
    *) return 1 ;;
  esac
  _FIBU_SIEGEL_OHNE_STEMPEL="$(fibu_db_query "SELECT count(*) FROM fibu_audit_seal s WHERE s.created_at < now() - interval '${FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN} hours' AND NOT EXISTS (SELECT 1 FROM fibu_audit_seal_timestamp t WHERE t.tenant_id = s.tenant_id AND t.client_id = s.client_id AND t.seal_sequence = s.seal_sequence)" 2>/dev/null)" || return 1
  [[ "$_FIBU_SIEGEL_OHNE_STEMPEL" =~ ^[0-9]+$ ]]
}

# ---------------------------------------------------------------------------
# Sicherung der fibu-Datenbank (Muster backup.sh, TCMS-Teil)
# ---------------------------------------------------------------------------
# Custom-Dump mit Eigentuemern und Rechten im Container (lokaler Socket, kein
# Passwort); Datei 0600 plus SHA-256 daneben, vorher mit pg_restore --list
# gelesen. Setzt _FIBU_BACKUP_FILE.
run_backup_fibu() {
  local dest="$1" name stamp suffix
  _FIBU_BACKUP_FILE=""
  fibu_managed || return 0
  [[ "$(docker inspect --format '{{.State.Running}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)" == "true" ]] || {
    warn "fibu-db laeuft nicht; fibu-Backup nicht moeglich."
    return 1
  }
  mkdir -p -- "$dest" || { warn "Backup-Verzeichnis nicht anlegbar: $dest"; return 1; }
  stamp="$(date -u +'%Y%m%d-%H%M%S')" || return 1
  suffix="$(rand_b64 4 | tr -dc 'a-zA-Z0-9' | cut -c1-5)" || return 1
  [[ "$suffix" =~ ^[a-zA-Z0-9]{1,5}$ ]] || return 1
  name="fibu-db-$stamp-$suffix.dump"
  info "fibu-Datenbank sichern -> $dest/$name"
  fibu_publish_dump "$dest" "$name" || return 1
  _FIBU_BACKUP_FILE="$dest/$name"
}

# Reste hart abgebrochener Laeufe belegen Platz; ein laufender haelt die Sperre.
fibu_dump_reste_loeschen() {
  [[ ! -d "$1" ]] || find "$1/" -mindepth 1 -maxdepth 1 -type d -name '.fibu-db-????????' -exec rm -r -- {} +
}

fibu_publish_dump() (
  local dest="$1" name="$2" stage
  umask 077
  fibu_dump_reste_loeschen "$dest" || return 1
  stage="$(mktemp -d -- "$dest/.fibu-db-XXXXXXXX")" || return 1
  # Jedes Signal raeumt selbst auf (siehe FIBU_RESTORE_PHASE), auch eines waehrend
  # des Aufraeumens: Dann beginnt es von vorn. Deshalb faellt die Pruefsumme vor
  # dem Dump weg; umgekehrt gaelte die im Ziel als verwaist.
  # shellcheck disable=SC2317 # Die Traps rufen die Aufraeumfunktion auf.
  cleanup_fibu_dump() {
    if [[ "$stage/$name.sha256" -ef "$dest/$name.sha256" && ! "$stage/$name" -ef "$dest/$name" ]]; then
      rm -f -- "$dest/$name.sha256"
    fi
    rm -f -- "$stage/$name.sha256" "$stage/$name"
    [[ ! -d "$stage" ]] || rmdir -- "$stage"
  }
  trap cleanup_fibu_dump EXIT
  trap 'cleanup_fibu_dump; exit 1' HUP INT TERM
  if ! docker exec "$FIBU_DB_CONTAINER" pg_dump -U fibu -d fibu --format=custom --compress=6 >"$stage/$name"; then
    warn "pg_dump der fibu-Datenbank fehlgeschlagen."
    return 1
  fi
  if [[ ! -s "$stage/$name" ]] || ! docker exec -i "$FIBU_DB_CONTAINER" pg_restore --list <"$stage/$name" >/dev/null; then
    warn "fibu-Dump ist kein lesbares pg_dump-Archiv."
    return 1
  fi
  ( cd -- "$stage" && sha256sum -- "$name" >"$name.sha256" ) || return 1
  [[ ! -e "$dest/$name" && ! -L "$dest/$name" ]] || return 1
  ln -T -- "$stage/$name.sha256" "$dest/$name.sha256" &&
    ln -T -- "$stage/$name" "$dest/$name"
)

# Wie der Hauptdump in den Backup-Bucket (gleiche Lifecycle-Regel), Schluessel
# fibudump/JJJJ/MM/TT/<datei>, Pruefsummen-Beidatei immer mit.
upload_fibu_backup() {
  local file="$1" name day
  [[ -f "$file" && -f "$file.sha256" ]] || return 1
  name="$(basename "$file")"
  day="$(date -u +'%Y/%m/%d')"
  info "fibu-Dump in den Backup-Bucket laden: s3://${S3_BUCKET_BACKUPS:-backups}/fibudump/$day/$name"
  AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
  AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
  AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
  docker run --rm \
    --network taxtronik \
    -e AWS_ACCESS_KEY_ID \
    -e AWS_SECRET_ACCESS_KEY \
    -e AWS_DEFAULT_REGION \
    -v "$(dirname "$file"):/backup:ro" \
    "${TAXTRONIK_AWS_CLI_IMAGE:-$AWS_CLI_IMAGE_DEFAULT}" \
    --endpoint-url "${BACKUP_OBJECT_ENDPOINT:-http://seaweedfs:8333}" \
    s3 cp /backup/ "s3://${S3_BUCKET_BACKUPS:-backups}/fibudump/$day/" --recursive \
    --exclude '*' --include "$name" --include "$name.sha256" --only-show-errors
}

# rc 0: Der Dump ist lesbar und enthaelt keine einzige Tabelle. Frueher
# sicherte der Zeitplan auch die leere Datenbank vor dem ersten Start. Kein
# grep mit Here-String: Ab 64 KiB (so gross ist das Verzeichnis) legt bash ihn in
# TMPDIR ab; war das voll, galt ein guter Dump als leer.
fibu_dump_ist_leer() {
  local inhalt
  inhalt="$(docker exec -i "$FIBU_DB_CONTAINER" pg_restore --list <"$1" 2>/dev/null)" || return 1
  [[ "$inhalt" == *"; Archive created at "* && "$inhalt" != *" TABLE "* ]]
}

# Beleg fuer einen Host mit nur Full-Backups: Er hat weder Stempel noch lesbaren
# Dump, die Buecher stecken im verschluesselten Archiv. Kein Stempel, denn der
# behauptet eine frische Sicherung. Ein Dump entsteht nur aus einer Datenbank mit
# Schema (fibu_prepare_db_for_backup). $1: Nutzlast, $2: Full-Backup.
fibu_full_backup_belegen() {
  compgen -G "$1/database/fibu-db-*.dump" >/dev/null || return 0
  datei_ersetzen "$FIBU_SECRETS_DIR/full-backup-beleg" "$2"$'\n' || \
    warn "Beleg fuer den fibu-Dump im Full-Backup nicht festgehalten ($FIBU_SECRETS_DIR/full-backup-beleg)."
}

# Beleg, dass es schon fibu-Daten gab: ein Dump in den Ablagen der CLI, der
# Sicherungsstempel oder ein Full-Backup mit fibu-Dump. Nachweislich leere Dumps
# zaehlen nicht, ebenso wenig der Stempel, der einen solchen nennt. Gibt den
# ersten Fund aus; rc 1: keiner, rc 2: Ablage nicht lesbar (nie als "keiner"
# werten). fibu-db laeuft.
fibu_sicherungsbeleg() {
  local ablage dir datei stempel="" leere=""
  if [[ -e "$FIBU_BACKUP_STAMP" || -L "$FIBU_BACKUP_STAMP" ]]; then
    stempel="$(sed -n 's/^datei=//p' "$FIBU_BACKUP_STAMP" 2>/dev/null | head -n1 || true)"
    stempel="${stempel:-unbekannt}"
  fi
  ablage="$(resolve_backup_host_dir)" || return 2
  for dir in "$ablage" "$ablage/$FIBU_BACKUP_SCHEDULE_DIR" "$ablage/$FIBU_PRE_RESTORE_DIR"; do
    [[ -e "$dir" ]] || continue
    [[ -d "$dir" && -r "$dir" && -x "$dir" ]] || return 2
    for datei in "$dir"/fibu-db-*.dump; do
      [[ -e "$datei" ]] || continue
      if ! fibu_dump_ist_leer "$datei"; then
        printf '%s' "$datei"
        return 0
      fi
      leere+="${leere:+, }$datei"
      [[ "${datei##*/}" != "$stempel" ]] || stempel=""
    done
  done
  if [[ -n "$stempel" ]]; then
    printf '%s' "$FIBU_BACKUP_STAMP"
    return 0
  fi
  datei="$FIBU_SECRETS_DIR/full-backup-beleg"
  if [[ -e "$datei" || -L "$datei" ]]; then
    printf 'fibu-Dump im Full-Backup %s, Beleg %s' "$(head -n1 -- "$datei" 2>/dev/null || true)" "$datei"
    return 0
  fi
  [[ -z "$leere" ]] || warn "Sicherungen ohne Tabellen gelten nicht als fruehere fibu-Daten: $leere" >&2
  return 1
}

# Eine Datenbank ohne Schema ist nur ohne jeden Beleg frueherer Daten (Volume
# unter anderem Namen, Dump, Stempel, Full-Backup) der erste Start; sonst fehlen die Buecher
# und gehoeren aus der Sicherung zurueck, statt neu begonnen zu werden.
fibu_assert_erster_start() {
  local beleg rc=0
  fibu_database_volume_exists || true
  [[ -z "$_FIBU_DATEN_UNKLAR" ]] || die "Die fibu-Datenbank ist leer oder fehlt. $_FIBU_DATEN_UNKLAR"
  beleg="$(fibu_sicherungsbeleg)" || rc=$?
  case "$rc" in
    1) return 0 ;;
    0) die "Die fibu-Datenbank ist leer oder fehlt, aber es gab schon Daten ($beleg): kein erster Start. $FIBU_RESTORE_HINWEIS Nur fuer einen bewussten Neubeginn Sicherungsstempel, Full-Backup-Beleg und die fibu-Dumps aus der Sicherungsablage wegraeumen (Abschnitt 7, Erster Start)." ;;
    *) die "Sicherungsablage nicht lesbar; ob dies der erste fibu-Start ist, laesst sich nicht feststellen." ;;
  esac
}

# fibu-db fuer eine Sicherung bereitstellen (aendert keine Daten). rc 1: noch
# keine fibu-Daten (Volume fehlt oder Datenbank vor dem ersten Start).
fibu_prepare_db_for_backup() {
  local rc=0 laeuft
  fibu_assert_kein_offener_restore "Kein fibu-Backup."
  fibu_database_volume_exists || rc=$?
  laeuft="$(docker inspect --format '{{.State.Running}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)"
  case "$rc:$laeuft" in
    0:*) ;;
    1:*) fibu_assert_erster_start; return 1 ;;
    3:true) ;; # pg_dump erreicht den laufenden Container unter jedem Projektnamen
    *) die "Kein fibu-Backup. $_FIBU_DATEN_UNKLAR" ;;
  esac
  if [[ "$laeuft" != "true" ]]; then
    compose --profile fibu up -d --no-deps fibu-db || die "fibu-db konnte fuer das Backup nicht gestartet werden."
  fi
  fibu_wait_db_healthy
  # Ein leerer Stand ist nie eine Sicherung.
  fibu_schema_pruefen "Kein fibu-Backup." || { fibu_assert_erster_start; return 1; }
}

# Der naechtliche Lauf faellt nicht aus, weil gerade ein deploy laeuft. Was aus
# der .env stammt (Zahl, Ablage), gilt erst danach: fibu_sperren liest sie neu.
# rc 1: fibu wurde inzwischen abgeschaltet.
fibu_sperren_zum_sichern() {
  fibu_sperren 1800
  fibu_managed || { info "fibu ist inzwischen abgeschaltet oder extern; fibu-Backup entfaellt."; return 1; }
}

# $1: Ziel (Standard: Sicherungsablage), $2: Zahl der Dumps, die dort bleiben
# (Zeitplan; Standard: alle).
# shellcheck disable=SC2120 # beide optional: nur cmd_fibu_backup uebergibt sie
backup_fibu_with_upload() {
  local dest="${1:-}" keep="${2:-}" rc=0
  fibu_managed || return 0
  fibu_sperren_zum_sichern || return 0
  # Hinter dem Merker faellt kein Dump: Der Restore braucht vielleicht gerade ihn.
  fibu_assert_kein_offener_restore "Kein fibu-Backup."
  [[ -n "$dest" ]] || dest="$(resolve_backup_host_dir)" || return 1
  # Platz schaffen, bevor die Datenbank antworten muss: Auf einer gemeinsamen
  # vollen Platte tut sie das erst danach. Nachher weicht der aelteste dem neuen
  # Dump. Beides haengt nicht am Upload, sonst liefe die Ablage voll.
  fibu_dump_reste_loeschen "$dest" || rc=1
  [[ -z "$keep" ]] || fibu_backup_rotate "$dest" "$keep" || rc=1
  if ! fibu_prepare_db_for_backup; then
    info "Noch keine fibu-Daten vorhanden; fibu-Backup entfaellt."
    return "$rc"
  fi
  run_backup_fibu "$dest" || return 1
  [[ -z "$keep" ]] || fibu_backup_rotate "$dest" "$keep" "$_FIBU_BACKUP_FILE" || rc=1
  # Der Object Store wird erst jetzt gebraucht; seine Pruefung laedt veraltete
  # Zugangsdaten neu und endet sonst mit die.
  upload_fibu_backup "$_FIBU_BACKUP_FILE" || { ( ensure_s3_ready_for_backup ) && upload_fibu_backup "$_FIBU_BACKUP_FILE"; } || {
    warn "fibu-Dump liegt lokal ($_FIBU_BACKUP_FILE), der Upload in den Backup-Bucket ist fehlgeschlagen."
    return 1
  }
  fibu_backup_stamp_write "$_FIBU_BACKUP_FILE" || warn "Zeitpunkt der fibu-Sicherung nicht festgehalten ($FIBU_BACKUP_STAMP)."
  return "$rc"
}

# Zeitplan wie beim Tax-CMS (kk-tcms-s11): Der Worker der Konsole erreicht
# die fibu-Datenbank absichtlich nicht; die CLI plant den taeglichen Lauf als
# Host-Cron (01:45 Host-Zeit, nach Haupt- und TCMS-Dump). Abschalten nur
# ausdruecklich: FIBU_BACKUP_SCHEDULE=off.
FIBU_BACKUP_SCHEDULE_BEGIN="# >>> taxtronik fibu-backup (verwaltet von ./taxtronik, nicht von Hand aendern) >>>"
FIBU_BACKUP_SCHEDULE_END="# <<< taxtronik fibu-backup <<<"
FIBU_BACKUP_SCHEDULE_TIME="45 1 * * *"
FIBU_BACKUP_SCHEDULE_DIR="fibu-zeitplan"
FIBU_BACKUP_KEEP_DEFAULT=14
FIBU_BACKUP_MAX_AGE_SECONDS=$((26 * 60 * 60))

fibu_backup_schedule_mode() {
  case "${FIBU_BACKUP_SCHEDULE:-auto}" in
    ""|auto) printf 'auto\n' ;;
    off) printf 'off\n' ;;
    *) return 1 ;;
  esac
}

fibu_backup_keep() {
  local keep="${FIBU_BACKUP_KEEP:-$FIBU_BACKUP_KEEP_DEFAULT}"
  [[ "$keep" =~ ^[1-9][0-9]{0,2}$ ]] && (( keep <= 365 )) || return 1
  printf '%s\n' "$keep"
}

fibu_backup_cron_line() {
  local checkout="$1" log="$2" pfad
  for pfad in "$checkout" "$log"; do
    case "$pfad" in
      *"'"*|*%*|*$'\n'*|*\\*|"") return 1 ;;
    esac
  done
  printf "%s cd '%s' && ./taxtronik fibu backup --zeitplan >'%s' 2>&1\n" \
    "$FIBU_BACKUP_SCHEDULE_TIME" "$checkout" "$log"
}

fibu_crontab_part() {
  awk -v part="$1" -v b="$FIBU_BACKUP_SCHEDULE_BEGIN" -v e="$FIBU_BACKUP_SCHEDULE_END" '
    $0 == b { if (seen) exit 1; seen = inside = 1; next }
    $0 == e { if (!inside) exit 1; inside = 0; next }
    (part == "inside") == (inside == 1) { print }
    END { if (inside) exit 1 }
  ' || { warn "Unvollstaendige oder mehrfache fibu-Markierung in der crontab." >&2; return 1; }
}

fibu_backup_schedule_log() {
  printf '%s/%s/zeitplan.log\n' "$(resolve_backup_host_dir)" "$FIBU_BACKUP_SCHEDULE_DIR"
}

# 0 = eingetragen, 1 = fehlt/abweichend, 2 = kein crontab, 3 = nicht lesbar.
fibu_backup_schedule_installed() {
  local line block table
  tcms_crontab_available || return 2
  line="$(fibu_backup_cron_line "$ROOT" "$(fibu_backup_schedule_log)")" || return 1
  table="$(tcms_crontab_read)" || return 3
  block="$(fibu_crontab_part inside <<<"$table")" || return 3
  [[ "$block" == "$line" ]]
}

fibu_backup_schedule_install() {
  local line log rest table block
  fibu_managed || { warn "fibu-Zeitplan nur bei FIBU_DEPLOYMENT=managed."; return 1; }
  tcms_crontab_available || { warn "crontab fehlt; fibu-Sicherung nicht geplant (cron installieren oder eigene Planung, FIBU_BACKUP_SCHEDULE=off)."; return 1; }
  log="$(fibu_backup_schedule_log)" || return 1
  line="$(fibu_backup_cron_line "$ROOT" "$log")" || { warn "Pfad des Checkouts bzw. der Sicherungen ist fuer cron ungeeignet (', %, Zeilenumbruch); fibu-Sicherung bitte selbst planen."; return 1; }
  mkdir -p "$(dirname "$log")" || return 1
  chmod 0700 "$(dirname "$log")" 2>/dev/null || true
  table="$(tcms_crontab_read)" || return 1
  block="$(fibu_crontab_part inside <<<"$table")" || return 1
  if [[ "$block" == "$line" ]]; then
    info "fibu-Sicherung ist geplant (taeglich, $FIBU_BACKUP_SCHEDULE_TIME Host-Zeit)."
    return 0
  fi
  rest="$(fibu_crontab_part outside <<<"$table")" || return 1
  { [[ -z "$rest" ]] || printf '%s\n' "$rest"
    printf '%s\n%s\n%s\n' "$FIBU_BACKUP_SCHEDULE_BEGIN" "$line" "$FIBU_BACKUP_SCHEDULE_END"
  } | tcms_crontab - || { warn "crontab konnte nicht geschrieben werden; fibu-Sicherung nicht geplant."; return 1; }
  info "fibu-Sicherung geplant: taeglich ($FIBU_BACKUP_SCHEDULE_TIME Host-Zeit), Protokoll des letzten Laufs in $log."
}

fibu_backup_schedule_remove() {
  local rest table
  tcms_crontab_available || return 0
  table="$(tcms_crontab_read)" || return 1
  rest="$(fibu_crontab_part outside <<<"$table")" || return 1
  grep -Fqx -- "$FIBU_BACKUP_SCHEDULE_BEGIN" <<<"$table" || return 0
  if [[ -z "$rest" ]]; then
    tcms_crontab -r 2>/dev/null || printf '' | tcms_crontab -
  else
    printf '%s\n' "$rest" | tcms_crontab -
  fi || { warn "fibu-Zeitplan konnte nicht entfernt werden (crontab)."; return 1; }
  info "fibu-Zeitplan entfernt."
}

fibu_ensure_backup_schedule() {
  local mode
  fibu_managed || return 0
  mode="$(fibu_backup_schedule_mode)" || { warn "FIBU_BACKUP_SCHEDULE ist ungueltig (auto|off); Zeitplan unveraendert."; return 0; }
  if [[ "$mode" == "off" ]]; then
    info "fibu-Zeitplan abgeschaltet (FIBU_BACKUP_SCHEDULE=off); Sicherung bitte selbst planen (./taxtronik fibu backup)."
    return 0
  fi
  fibu_backup_schedule_install || true
}

fibu_backup_stamp_write() {
  local file="$1" tmp
  tmp="$FIBU_BACKUP_STAMP.tmp.$$"
  if printf 'zeit=%s\ndatei=%s\n' "$(tcms_now)" "$(basename "$file")" >"$tmp" &&
    chmod 0600 "$tmp" && mv -f -- "$tmp" "$FIBU_BACKUP_STAMP"; then
    return 0
  fi
  rm -f -- "$tmp"
  return 1
}

fibu_backup_stamp_time() {
  local zeit
  [[ -f "$FIBU_BACKUP_STAMP" ]] || return 1
  zeit="$(sed -n 's/^zeit=\([0-9]\{1,12\}\)$/\1/p' "$FIBU_BACKUP_STAMP" | head -n1)"
  [[ -n "$zeit" ]] || return 1
  printf '%s\n' "$zeit"
}

# Lokale Rotation des Zeitplans, nur streng benannte Dumps: Es bleiben die
# neuesten <keep> mit Pruefsumme (ohne sie verweigert der Restore den Dump). $3:
# Dump des laufenden Laufs, Standard: jetzt. Was spaeter datiert ist, stammt von
# einer damals vorgehenden Uhr und weicht zuerst, nie der laufende Dump.
fibu_backup_rotate() {
  local dir="$1" keep="$2" neuester="${3:-fibu-db-$(date -u +'%Y%m%d-%H%M%S')-zzzzz.dump}" file name count=0
  local -a namen=()
  [[ -d "$dir" ]] || return 0
  for file in "$dir"/fibu-db-*.dump; do
    [[ -f "$file" ]] || continue
    name="${file##*/}"
    [[ "$name" =~ ^fibu-db-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{1,5}\.dump$ ]] || continue
    namen+=("$name")
  done
  (( ${#namen[@]} > keep )) || return 0
  while read -r _ name; do
    if (( count < keep )); then
      [[ ! -s "$dir/$name" || ! -s "$dir/$name.sha256" ]] || count=$((count + 1))
      continue
    fi
    rm -f -- "$dir/$name" "$dir/$name.sha256" || return 1
    info "Alte fibu-Sicherung entfernt: $name"
  done < <(printf '%s\n' "${namen[@]}" | LC_ALL=C awk -v n="${neuester##*/}" '{ print ($0 <= n), $0 }' | LC_ALL=C sort -r)
}

cmd_fibu_backup() {
  local zeitplan=0 dest="" keep=""
  case "${1:-}" in
    "") ;;
    --zeitplan) zeitplan=1 ;;
    *) die "Nutzung: ./taxtronik fibu backup [--zeitplan]" ;;
  esac
  # In einer Subshell: Vor dem Warten gelesene Werte blieben sonst gueltig, wenn
  # ihre Zeile inzwischen aus der .env entfernt wurde.
  ( load_env; fibu_managed || die "fibu-Backup gilt fuer FIBU_DEPLOYMENT=managed." ) || exit 1
  # Auf einer vollen Platte scheitert auch das Protokoll des Zeitplans; der Lauf
  # soll trotzdem Platz schaffen und endet deshalb nicht an einer Ausgabe.
  (( zeitplan == 0 )) || info "Zeitplan-Lauf der fibu-Sicherung ($(date -u +'%Y-%m-%dT%H:%M:%SZ'))" || true
  fibu_sperren_zum_sichern || return 0
  prepare_backup_host_dir || true
  if (( zeitplan == 1 )); then
    keep="$(fibu_backup_keep)" || die "FIBU_BACKUP_KEEP muss eine Ganzzahl von 1 bis 365 sein."
    dest="$(resolve_backup_host_dir)/$FIBU_BACKUP_SCHEDULE_DIR"
    if ! { mkdir -p "$dest" && chmod 0700 "$dest"; }; then
      die "Verzeichnis des Zeitplans nicht anlegbar: $dest"
    fi
  fi
  _FIBU_BACKUP_FILE=""
  backup_fibu_with_upload "$dest" "$keep" || die "fibu-Backup fehlgeschlagen (Ursache oben)."
  info "fibu-Backup fertig: ${_FIBU_BACKUP_FILE:-kein Dump (Grund oben)}"
  info "Hinweis: Der Dump enthaelt keine Schluessel. Siegel sind nur mit dem Schluesselring pruefbar; er liegt in $FIBU_SECRETS_DIR und gehoert ins Full-Backup (./taxtronik backup-full) bzw. in den Tresor."
}

cmd_fibu_backup_schedule() {
  local rc=0 zeit
  load_env
  case "${1:-status}" in
    install)
      fibu_managed || die "Zeitplan gilt fuer FIBU_DEPLOYMENT=managed."
      fibu_backup_schedule_install || die "fibu-Zeitplan nicht eingetragen (Hinweis oben)."
      ;;
    remove) fibu_backup_schedule_remove || die "fibu-Zeitplan nicht entfernt." ;;
    status)
      printf 'Modus            : %s\n' "$(fibu_deployment_mode 2>/dev/null || printf 'ungueltig')"
      printf 'Planung          : %s\n' "$(fibu_backup_schedule_mode 2>/dev/null || printf 'ungueltig (FIBU_BACKUP_SCHEDULE)')"
      fibu_backup_schedule_installed || rc=$?
      case "$rc" in
        0) printf 'Zeitplan         : eingetragen (%s Host-Zeit)\n' "$FIBU_BACKUP_SCHEDULE_TIME" ;;
        2) printf 'Zeitplan         : crontab fehlt\n' ;;
        3) printf 'Zeitplan         : crontab nicht lesbar oder fibu-Markierung unklar\n' ;;
        *) printf 'Zeitplan         : fehlt (./taxtronik fibu backup-schedule install)\n' ;;
      esac
      printf 'Aufbewahrung     : %s lokal (backups/%s/), Bucket 90 Tage\n' \
        "$(fibu_backup_keep 2>/dev/null || printf 'ungueltig')" "$FIBU_BACKUP_SCHEDULE_DIR"
      if zeit="$(fibu_backup_stamp_time)"; then
        printf 'Letzte Sicherung : %s\n' "$(tcms_format_epoch "$zeit")"
      else
        printf 'Letzte Sicherung : keine erfasst\n'
      fi
      ;;
    *) die "Nutzung: ./taxtronik fibu backup-schedule [status|install|remove]" ;;
  esac
}

# ---------------------------------------------------------------------------
# Wiederherstellung der fibu-Datenbank
#   ./taxtronik fibu restore --file <dump> --confirm-overwrite RESTORE_FIBU_DATABASE
# Reihenfolge: Ring, Release-Vertrag und Images pruefen -> fibu-worker,
# fibu-api und fibu-migrate stoppen -> fibu-db gesund -> Archiv enthaelt fibu
# -> bisherigen Stand sichern -> Rollen aus .env -> in die neue Datenbank
# FIBU_RESTORE_DB einspielen (eine Transaktion) -> dort Schema und
# Schluessel-IDs der Siegel pruefen -> beide Datenbanken in einer Transaktion
# umbenennen -> fibu-migrate -> Siegel -> Merker entfernen -> fibu-api ->
# bisherige Datenbank loeschen -> fibu-worker.
#
# Bis zum Umbenennen bleibt die Datenbank fibu unberuehrt. Ist sie nicht (mehr)
# der letzte gueltige Stand, steht der Merker FIBU_RESTORE_STATE (Phase
# `einspielen`: vor dem Tausch gab es keinen gueltigen Stand; Phase `pruefen`:
# getauscht, Migration und Pruefung stehen aus). Nur ein gelungener Restore
# entfernt ihn, und zwar bevor fibu-api startet: Hinter einem offenen Merker
# wird nie gebucht, ein wiederholter Restore verwirft also keine Belege. Mit dem
# Merker verlieren fibu-api und fibu-worker ihre Datenbankverbindung.
#
# Jedes vorzeitige Ende, das bash noch bemerkt (die, set -e, SIGINT, SIGTERM,
# SIGHUP), raeumt auf, stoppt hinter dem Merker laufende Dienste und nennt den
# geltenden Stand (fibu_restore_beenden).
# ---------------------------------------------------------------------------
FIBU_RESTORE_CONFIRMATION="RESTORE_FIBU_DATABASE"
FIBU_RESTORE_OHNE_SICHERUNG_WORT="BISHERIGER_STAND_UNGESICHERT"
FIBU_RESTORE_HINWEIS="Wiederherstellen: ./taxtronik fibu restore (docs/operations/fibu-betrieb.md, Abschnitt 7)."
FIBU_RESTORE_DB="fibu_restore_neu"
FIBU_PRE_RESTORE_DIR="fibu-pre-restore"
# In der Ablage (0700): ausserhalb von Git und Build-Kontext wie der
# Ring; `fibu disable` laesst die Datei stehen. Keine Geheimnisse.
FIBU_RESTORE_STATE="$FIBU_SECRETS_DIR/restore-offen"
FIBU_RESTORE_FILE=""
FIBU_RESTORE_SIEGEL_UNPRUEFBAR=0
FIBU_RESTORE_OHNE_SICHERUNG=0

fibu_restore_offen() { [[ -e "$FIBU_RESTORE_STATE" || -L "$FIBU_RESTORE_STATE" ]]; }

fibu_restore_merker_wert() {
  if [[ -f "$FIBU_RESTORE_STATE" && ! -L "$FIBU_RESTORE_STATE" ]]; then
    sed -n "s/^$1=//p" "$FIBU_RESTORE_STATE" 2>/dev/null | head -n1 || true
  fi
}

# Aufruf: <phase> <begonnen> <dump> <sicherung des bisherigen Stands>
fibu_restore_merker_schreiben() {
  local tmp
  tmp="$(mktemp "$FIBU_RESTORE_STATE.tmp.XXXXXX")" || return 1
  if printf 'format=1\nphase=%s\nbegonnen=%s\nquelle=%s\nvorab=%s\n' "$1" "$2" "$3" "$4" >"$tmp" &&
    chmod 0600 "$tmp" && mv -f -- "$tmp" "$FIBU_RESTORE_STATE"; then
    # Der Merker muss einen Stromausfall vor der Datenbank ueberstehen.
    sync -- "$FIBU_RESTORE_STATE" "$(dirname "$FIBU_RESTORE_STATE")" 2>/dev/null || true
    # Ab jetzt findet `docker start` keine Verbindung mehr vor. In einer Subshell:
    # Die Umleitung gaelte bei einem Abbruch auch fuer die Hinweise im Trap.
    ( fibu_laufzeit_bereitstellen managed >/dev/null ) || exit 1
    return 0
  fi
  rm -f -- "$tmp"
  return 1
}

# Einstieg fuer alles, was fibu in Betrieb nimmt, umstellt oder sichert: allein
# (fibu_sperren) und ohne offenen Merker. $1: Folge.
fibu_assert_kein_offener_restore() {
  local vorab
  fibu_sperren
  fibu_restore_offen || return 0
  vorab="$(fibu_restore_merker_wert vorab)"
  die "fibu-Wiederherstellung nicht abgeschlossen (Merker $FIBU_RESTORE_STATE, begonnen $(fibu_restore_merker_wert begonnen)). $1 $FIBU_RESTORE_HINWEIS${vorab:+ Stand vor der Wiederherstellung: $vorab.}"
}

# Vor jeder Seitenwirkung: Optionen, Bestaetigung, Datei, Pruefsumme.
validate_fibu_restore_args() {
  local file="" confirm="" seen_confirm=0
  FIBU_RESTORE_SIEGEL_UNPRUEFBAR=0
  FIBU_RESTORE_OHNE_SICHERUNG=0
  while (( $# > 0 )); do
    case "$1" in
      --confirm-siegel-unpruefbar)
        [[ $# -ge 2 && "$2" == "$FIBU_NEUER_RING_WORT" ]] || \
          die "--confirm-siegel-unpruefbar verlangt $FIBU_NEUER_RING_WORT und gilt nur, wenn der Ring des Sicherungszeitpunkts endgueltig verloren ist."
        FIBU_RESTORE_SIEGEL_UNPRUEFBAR=1; shift 2 ;;
      --confirm-ohne-sicherung)
        [[ $# -ge 2 && "$2" == "$FIBU_RESTORE_OHNE_SICHERUNG_WORT" ]] || \
          die "--confirm-ohne-sicherung verlangt $FIBU_RESTORE_OHNE_SICHERUNG_WORT und gilt nur, wenn die fibu-Datenbank so beschaedigt ist, dass pg_dump sie nicht sichern kann."
        FIBU_RESTORE_OHNE_SICHERUNG=1; shift 2 ;;
      --file)
        [[ $# -ge 2 && -n "$2" && "$2" != --* && -z "$file" ]] || die "--file erwartet genau einen Pfad."
        file="$2"; shift 2 ;;
      --confirm-overwrite)
        [[ $# -ge 2 && "$seen_confirm" == "0" ]] || die "--confirm-overwrite erwartet genau einen Wert."
        confirm="$2"; seen_confirm=1; shift 2 ;;
      *) die "Unbekannte Option: $1 (Nutzung: ./taxtronik fibu restore --file <dump> --confirm-overwrite $FIBU_RESTORE_CONFIRMATION)" ;;
    esac
  done
  [[ -n "$file" ]] || die "Nutzung: ./taxtronik fibu restore --file <dump> --confirm-overwrite $FIBU_RESTORE_CONFIRMATION"
  [[ "$confirm" == "$FIBU_RESTORE_CONFIRMATION" ]] || \
    die "Der fibu-Restore ersetzt die fibu-Datenbank. Bestaetigung exakt: --confirm-overwrite $FIBU_RESTORE_CONFIRMATION"
  [[ -f "$file" && -r "$file" && ! -L "$file" ]] || die "Dump ist keine lesbare regulaere Datei: $file"
  [[ -f "$file.sha256" && ! -L "$file.sha256" ]] || \
    die "Pruefsummen-Datei $file.sha256 fehlt; Restore verweigert (sie liegt neben jedem Backup und im Bucket)."
  ( cd "$(dirname "$file")" && sha256sum --check --quiet -- "$(basename "$file").sha256" ) >/dev/null 2>&1 || \
    die "SHA-256 des Dumps stimmt nicht mit $file.sha256 ueberein; Restore verweigert."
  [[ "$(cut -d' ' -f3- "$file.sha256")" == "$(basename "$file")" && "$(wc -l <"$file.sha256")" -eq 1 ]] || \
    die "Pruefsummen-Datei $file.sha256 muss genau den Dump nennen; Restore verweigert."
  FIBU_RESTORE_FILE="$file"
}

# Das Programm im Container ueberlebt die abgebrochene docker-CLI: Erst endet
# seine Sitzung, sonst legte es die Datenbank nach dem Loeschen noch an.
fibu_restore_neue_loeschen() {
  printf "SELECT pg_terminate_backend(pid, 10000) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query LIKE '%%%s%%';\nDROP DATABASE IF EXISTS %s WITH (FORCE);\n" \
    "$FIBU_RESTORE_DB" "$FIBU_RESTORE_DB" | \
    docker exec -i "$FIBU_DB_CONTAINER" psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 >/dev/null
}

# Stand von cmd_fibu_restore fuer das Aufraeumen; global, weil bash lokale
# Variablen bei einem Ende durch set -e vor dem EXIT-Trap verwirft. Phase:
# vorbereiten -> einspielen (FIBU_RESTORE_DB kann bestehen) -> tauschen (Ausgang
# offen) -> eingesetzt. ALT: neuer Name der bisherigen Datenbank, OFFEN: Der
# Merker stand schon vorher.
#
# Signal-Traps rufen das Aufraeumen selbst auf, statt es mit `exit` dem EXIT-Trap
# zu ueberlassen: Kommt dasselbe Signal noch einmal, bevor dessen erster Befehl
# laeuft, fuehrt bash dort wieder `exit` aus, und das Aufraeumen entfaellt ganz.
# Ein SIGHUP waehrend einer Befehlsersetzung kommt von selbst zweimal: Deren bash
# reicht es beim Beenden noch einmal an die Prozessgruppe weiter.
FIBU_RESTORE_PHASE=""
FIBU_RESTORE_SIGNAL=""
FIBU_RESTORE_BESTAND=""
FIBU_RESTORE_OFFEN=0
FIBU_RESTORE_ALT=""

# EXIT- und Signal-Trap: jedes Ende vor dem Abschluss (die, set -e, Signal).
# Raeumt auf und nennt den geltenden Stand. $1: Exit-Code.
fibu_restore_beenden() {
  # Ein geschlossenes Terminal sendet SIGHUP meist zweimal (Kernel und
  # Login-Shell), Strg-C wird oft wiederholt: Beides unterbricht das kurze
  # Aufraeumen nicht, SIGTERM schon (sicher: Der Merker faellt erst am Schluss).
  # Ohne Terminal scheitert jede Ausgabe, deshalb zuerst handeln, dann melden,
  # und kein Ende durch set -e.
  trap '' HUP INT PIPE
  trap - TERM EXIT
  set +e
  local rest=1 getauscht="" lage container
  local -a laufend=()
  case "$FIBU_RESTORE_PHASE" in einspielen|tauschen) fibu_restore_neue_loeschen; rest=$? ;; esac
  if [[ "$FIBU_RESTORE_PHASE" == "tauschen" ]]; then
    # Nach dem Loeschen oben laeuft keine Umbenennung mehr, und ohne
    # FIBU_RESTORE_DB gelingt keine. Jetzt zeigt der neue Name der bisherigen
    # Datenbank, ob getauscht wurde.
    (( rest != 0 )) || getauscht="$(fibu_db_query "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${FIBU_RESTORE_ALT:-fibu}')" postgres)"
    case "$getauscht" in
      f) FIBU_RESTORE_PHASE=einspielen ;;
      t) FIBU_RESTORE_PHASE=eingesetzt ;;
      *) FIBU_RESTORE_PHASE=unklar ;;
    esac
  fi
  # Ohne Tausch gilt ein vorhandener Stand weiter; einen Merker, der schon vorher
  # stand, laesst der Restore stehen.
  if [[ "$FIBU_RESTORE_PHASE" == "einspielen" && "$FIBU_RESTORE_BESTAND" =~ ^(schema|kein-zugriff)$ ]] && (( FIBU_RESTORE_OFFEN == 0 )); then
    rm -f -- "$FIBU_RESTORE_STATE"
  fi
  rm -f -- "$FIBU_RESTORE_STATE".tmp.*
  # Dateien nach dem Merker: Offen naehme `docker start` die vorhandenen Container
  # samt Verbindung; faellt er weg, bekommen die Dienste sie zurueck.
  ( fibu_laufzeit_bereitstellen managed >/dev/null ) || ! fibu_restore_offen || \
    warn "Die fibu-Dienste haben noch ihre Datenbankverbindung ($FIBU_LAUFZEIT_DIR); nicht von Hand starten."
  if fibu_restore_offen; then
    # Wer waehrend des Restores von Hand startete, hat seine Verbindung noch.
    for container in "$FIBU_WORKER_CONTAINER" "$FIBU_API_CONTAINER" "$FIBU_MIGRATE_CONTAINER"; do
      [[ "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null)" != "true" ]] || laufend+=("$container")
    done
    if (( ${#laufend[@]} > 0 )); then
      docker stop --time 60 "${laufend[@]}" >/dev/null || warn "Nicht gestoppt, sofort von Hand stoppen: docker stop ${laufend[*]}"
      [[ "${laufend[0]}" == "$FIBU_MIGRATE_CONTAINER" ]] || \
        warn "Von Hand gestartet: ${laufend[*]}. Was seit dem Tausch gebucht wurde, verwirft der naechste Restore; vorher notieren und danach neu erfassen."
    fi
  fi
  if [[ "$FIBU_RESTORE_PHASE" == "unklar" ]]; then
    lage="Ergebnis des Datenbanktauschs unklar; fibu bleibt gesperrt (Merker $FIBU_RESTORE_STATE). $FIBU_RESTORE_HINWEIS"
  elif [[ "$FIBU_RESTORE_PHASE" == "eingesetzt" ]] && fibu_restore_offen; then
    lage="Die neue Datenbank ist eingesetzt, aber nicht geprueft; fibu bleibt gesperrt (Merker $FIBU_RESTORE_STATE). $FIBU_RESTORE_HINWEIS"
  elif [[ "$FIBU_RESTORE_PHASE" == "eingesetzt" ]]; then
    lage="Die fibu-Datenbank ist wiederhergestellt und geprueft; ein weiterer Restore ist nicht noetig. Dienste starten: ./taxtronik compose --profile fibu up -d --force-recreate fibu-api fibu-worker"
  elif fibu_restore_offen; then
    lage="Es gibt keinen gueltigen fibu-Stand: fibu bleibt gestoppt, deploy, update und Sicherung bleiben gesperrt (Merker $FIBU_RESTORE_STATE), bis ein Restore gelingt."
  else
    lage="Die bisherige fibu-Datenbank ist unveraendert. Restore wiederholen oder mit ihr weiterarbeiten: ./taxtronik compose --profile fibu up -d --no-deps fibu-api fibu-worker"
  fi
  if [[ "$FIBU_RESTORE_PHASE" == "einspielen" ]] && (( rest != 0 )); then lage+=" Die unvollstaendige Datenbank $FIBU_RESTORE_DB entfernt der naechste Restore."; fi
  ( die "${FIBU_RESTORE_SIGNAL:+fibu-Restore abgebrochen ($FIBU_RESTORE_SIGNAL). }$lage" )
  exit "$1"
}

# Vor jeder Wirkung. Auf einem neuen Host haelt deploy vor der leeren
# Datenbank an und schreibt deshalb noch kein $STATE: Dann loest der Restore
# den signierten Release-Vertrag wie deploy fuer diesen Aufruf auf. Fehlende
# Images fielen sonst erst nach dem Tausch auf (pull_policy never); sind alle
# da, geht es ohne Registry.
fibu_restore_release_bereitstellen() {
  local prefix="${TAXTRONIK_IMAGE_PREFIX:-taxtronik}" role
  if images_from_registry && [[ ! -f "$STATE" ]]; then prepare_release_contract; fi
  ensure_compose_image_pinning
  for role in worker migrate api; do
    docker image inspect "${prefix%/}/fibu-$role:${FIBU_VERSION:-}$(tcms_effective_env "$(fibu_suffix_var "$role")")" >/dev/null 2>&1 && continue
    provide_fibu_images
    return 0
  done
}

# Dump in FIBU_RESTORE_DB einspielen. template0: Sitzungen auf template1
# verhindern das Anlegen nicht.
fibu_restore_einspielen() {
  printf 'DROP DATABASE IF EXISTS %s WITH (FORCE);\nCREATE DATABASE %s OWNER fibu TEMPLATE template0;\n' \
    "$FIBU_RESTORE_DB" "$FIBU_RESTORE_DB" | \
    docker exec -i "$FIBU_DB_CONTAINER" psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 || \
    die "Neue Datenbank $FIBU_RESTORE_DB konnte nicht angelegt werden."
  docker exec -i "$FIBU_DB_CONTAINER" pg_restore -U fibu -d "$FIBU_RESTORE_DB" --exit-on-error --single-transaction <"$1" || \
    die "pg_restore fehlgeschlagen."
}

# Pruefung vor dem Tausch: fibu-Schema vorhanden, Siegel mit dem Ring pruefbar.
fibu_restore_pruefen() {
  local rc=0
  case "$(fibu_db_query "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AND to_regclass('public.fibu_journal_entry') IS NOT NULL" "$FIBU_RESTORE_DB" || true)" in
    t) ;;
    f) die "Der Dump enthaelt keine fibu-Datenbank." ;;
    *) die "Neue Datenbank $FIBU_RESTORE_DB nicht abfragbar (Ursache oben)." ;;
  esac
  fibu_siegel_ids_lage "$FIBU_RESTORE_DB" || rc=$?
  (( rc == 0 )) || die "Siegel des Dumps nicht abfragbar."
  [[ -n "$_FIBU_SIEGEL_FEHLENDE_IDS" ]] || return 0
  if (( FIBU_RESTORE_SIEGEL_UNPRUEFBAR == 1 )); then
    warn "Siegel mit den Schluessel-IDs $_FIBU_SIEGEL_FEHLENDE_IDS bleiben unpruefbar (bestaetigt mit --confirm-siegel-unpruefbar)."
    return 0
  fi
  die "Siegel mit den Schluessel-IDs $_FIBU_SIEGEL_FEHLENDE_IDS sind mit dem vorhandenen Ring nicht pruefbar. Ring desselben Sicherungszeitpunkts zuruecklegen; ist er endgueltig verloren: --confirm-siegel-unpruefbar $FIBU_NEUER_RING_WORT."
}

# Beide Umbenennungen in einer Transaktion: fibu ist danach entweder die alte
# oder die neue Datenbank. $1: neuer Name der bisherigen, leer = es gab keine.
fibu_restore_tauschen() {
  {
    printf "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('fibu', '%s') AND pid <> pg_backend_pid();\n" "$FIBU_RESTORE_DB"
    printf 'BEGIN;\n'
    [[ -z "$1" ]] || printf 'ALTER DATABASE fibu RENAME TO %s;\n' "$1"
    printf 'ALTER DATABASE %s RENAME TO fibu;\nCOMMIT;\n' "$FIBU_RESTORE_DB"
  } | docker exec -i "$FIBU_DB_CONTAINER" psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 >/dev/null
}

# Nach dem Abschluss: Der bisherige Stand liegt als gepruefter Dump vor.
# fibu_ungesichert_* bleibt fuer den Betreiber.
fibu_restore_alte_loeschen() {
  printf "SELECT format('DROP DATABASE IF EXISTS %%I WITH (FORCE)', datname) FROM pg_database WHERE datname ~ '^fibu_vor_restore_[0-9t]+\$' \\\\gexec\n" | \
    docker exec -i "$FIBU_DB_CONTAINER" psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1
}

# fibu-migrate laeuft nur noch, wenn ein frueherer Restore abbrach.
fibu_restore_dienste_stoppen() {
  local container
  for container in "$FIBU_WORKER_CONTAINER" "$FIBU_API_CONTAINER" "$FIBU_MIGRATE_CONTAINER"; do
    if docker inspect "$container" >/dev/null 2>&1; then
      docker stop --time 60 "$container" >/dev/null || die "$container konnte nicht gestoppt werden."
    fi
  done
}

cmd_fibu_restore() {
  local file container zeit begonnen vorab="" ablage inhalt tabelle
  FIBU_RESTORE_PHASE=vorbereiten; FIBU_RESTORE_SIGNAL=""; FIBU_RESTORE_BESTAND=""; FIBU_RESTORE_OFFEN=0; FIBU_RESTORE_ALT=""
  validate_fibu_restore_args "$@"
  file="$FIBU_RESTORE_FILE"
  fibu_load_env
  fibu_managed || die "fibu-Restore gilt fuer FIBU_DEPLOYMENT=managed."
  # Vor jeder Wirkung: Ohne gueltige Passwoerter startet der Wrapper weder
  # fibu-db noch fibu-migrate; der Restore haette sonst schon gestoppt.
  fibu_assert_db_passwords
  fibu_sperren
  fibu_siegel_ring_ids >/dev/null || \
    die "Siegel-Schluesselring fehlt oder ist ungueltig; zuerst den Ring desselben Sicherungszeitpunkts zuruecklegen (docs/operations/fibu-betrieb.md, Abschnitt 7). Nichts veraendert."
  ablage="$(resolve_backup_host_dir)" || die "Sicherungsablage nicht erreichbar; nichts veraendert."
  fibu_restore_release_bereitstellen
  warn "fibu-RESTORE: fibu-worker und fibu-api werden gestoppt und die fibu-Datenbank aus $file ersetzt."
  # Ohne Signal-Trap liefe der Restore nach Strg-C weiter: Die docker-CLI beendet
  # sich dabei mit gewoehnlichem Exit-Code, und bash haelt das Signal dann fuer
  # erledigt; pg_dump saehe nur wie gescheitert aus.
  trap 'fibu_restore_beenden "$?"' EXIT
  trap 'FIBU_RESTORE_SIGNAL=SIGHUP; fibu_restore_beenden 129' HUP
  trap 'FIBU_RESTORE_SIGNAL=SIGINT; fibu_restore_beenden 130' INT
  trap 'FIBU_RESTORE_SIGNAL=SIGTERM; fibu_restore_beenden 143' TERM
  fibu_restore_dienste_stoppen
  fibu_db_starten
  # Inhalt vor dem Merker pruefen: Ein leerer oder fremder Dump sperrt nichts
  # (ohne Here-String, siehe fibu_dump_ist_leer).
  inhalt="$(docker exec -i "$FIBU_DB_CONTAINER" pg_restore --list <"$file")" || \
    die "Kein lesbares pg_dump-Archiv: $file."
  for tabelle in _prisma_migrations fibu_journal_entry; do
    [[ "$inhalt" == *" TABLE public $tabelle "* ]] || \
      die "Der Dump enthaelt keine fibu-Datenbank (Tabelle $tabelle fehlt): $file."
  done
  FIBU_RESTORE_BESTAND="$(fibu_db_bestand)" || die "Datenbankserver fibu-db nicht abfragbar."

  zeit="$(date -u +'%Y%m%dt%H%M%S')"
  begonnen="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  if fibu_restore_offen; then
    # Wiederholung: Der Merker nennt weiter den Stand vor dem ersten Versuch.
    FIBU_RESTORE_OFFEN=1
    begonnen="$(fibu_restore_merker_wert begonnen)"
    vorab="$(fibu_restore_merker_wert vorab)"
  elif [[ "$FIBU_RESTORE_BESTAND" != "schema" && "$FIBU_RESTORE_BESTAND" != "kein-zugriff" ]]; then
    fibu_restore_merker_schreiben einspielen "$begonnen" "$file" "" || die "Merker $FIBU_RESTORE_STATE nicht schreibbar."
  fi
  case "$FIBU_RESTORE_BESTAND" in
    fehlt) info "Keine Datenbank fibu vorhanden; Sicherung des bisherigen Stands entfaellt." ;;
    leer)
      info "Datenbank fibu ist leer; Sicherung des bisherigen Stands entfaellt."
      FIBU_RESTORE_ALT="fibu_vor_restore_$zeit"
      ;;
    *)
      if run_backup_fibu "$ablage/$FIBU_PRE_RESTORE_DIR"; then
        info "Bisheriger fibu-Stand gesichert: $_FIBU_BACKUP_FILE"
        FIBU_RESTORE_ALT="fibu_vor_restore_$zeit"
        (( FIBU_RESTORE_OFFEN == 1 )) || vorab="$_FIBU_BACKUP_FILE"
      elif (( FIBU_RESTORE_OHNE_SICHERUNG == 1 )); then
        FIBU_RESTORE_ALT="fibu_ungesichert_$zeit"
        warn "Bisherige fibu-Datenbank laesst sich nicht sichern (bestaetigt mit --confirm-ohne-sicherung). Sie wird nicht geloescht, sondern bleibt als $FIBU_RESTORE_ALT in fibu-db."
        # Ein Schaden kann den Server beim Lesen abstuerzen lassen.
        fibu_wait_db_healthy
      else
        # Ob ein Schaden, ein Neustart des Servers, ein verweigerter Zugriff oder
        # die Ablage die Ursache ist, entscheidet der Mensch, nie die CLI.
        die "Der bisherige fibu-Stand liess sich nicht sichern (Ursache oben: Platz und Rechte in $ablage/$FIBU_PRE_RESTORE_DIR, Neustart oder voller Datentraeger von fibu-db, verweigerter Zugriff). Beheben und wiederholen; nur wenn pg_dump die Datenbank auch dann nicht lesen kann: --confirm-ohne-sicherung $FIBU_RESTORE_OHNE_SICHERUNG_WORT (sie bleibt unter anderem Namen in fibu-db)."
      fi
      ;;
  esac

  sync_fibu_roles_from_env || die "fibu-Rollen konnten nicht angeglichen werden."
  FIBU_RESTORE_PHASE=einspielen
  fibu_restore_einspielen "$file"
  fibu_restore_pruefen
  fibu_restore_merker_schreiben pruefen "$begonnen" "$file" "$vorab" || die "Merker $FIBU_RESTORE_STATE nicht schreibbar."
  # Ein Start von Hand (docker start, ./taxtronik compose) kennt die Sperre nicht.
  # Erst hinter dem Merker pruefen: Danach startet keiner mehr mit Verbindung.
  for container in "$FIBU_WORKER_CONTAINER" "$FIBU_API_CONTAINER"; do
    [[ "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)" == "true" ]] || continue
    fibu_restore_dienste_stoppen
    die "$container wurde waehrend des Restores gestartet. Kein Tausch, damit keine Buchung seit der Sicherung verlorengeht."
  done
  FIBU_RESTORE_PHASE=tauschen
  fibu_restore_tauschen "$FIBU_RESTORE_ALT" || die "Datenbanken konnten nicht getauscht werden."
  FIBU_RESTORE_PHASE=eingesetzt

  info "Datenbank eingesetzt; bis zum Abschluss der Pruefung bleibt fibu gesperrt (Merker $FIBU_RESTORE_STATE${vorab:+, Stand vor der Wiederherstellung: $vorab})."
  run_fibu_migrate
  fibu_siegel_lage || die "Siegel der wiederhergestellten Datenbank nicht abfragbar."
  # Ab hier gilt der neue Stand. Erst danach startet fibu-api (Kopf oben).
  rm -f -- "$FIBU_RESTORE_STATE" || die "Merker $FIBU_RESTORE_STATE nicht entfernbar."
  fibu_restart_api || die "fibu-api ist nicht healthy (Diagnose oben, ohne Werte); fibu-worker bleibt gestoppt."
  fibu_restore_alte_loeschen || warn "Bisherige Datenbank fibu_vor_restore_* nicht geloescht (doctor nennt sie)."
  fibu_restart_worker || die "fibu-worker ist nicht healthy (Diagnose oben)."
  trap - EXIT HUP INT TERM
  info "fibu-Restore fertig: Datenbank aus $file, Rollen aus .env, Migrationsschritt erfolgreich, Schluessel-IDs der Siegel (${_FIBU_SIEGEL_IDS_DB:-noch keine Siegel}; nicht im Ring: ${_FIBU_SIEGEL_FEHLENDE_IDS:-keine})."
  info "Pruefkette jetzt fachlich pruefen (docs/operations/fibu-betrieb.md, Abschnitt 7)."
}

# ---------------------------------------------------------------------------
# doctor (aufgerufen von scripts/ops/doctor.sh)
# ---------------------------------------------------------------------------
_doctor_fibu_row() {
  _dr_row "$1" "$2" "$3"
  [[ "$1" == "FEHLT" ]] && _DOCTOR_ERRS=$((_DOCTOR_ERRS+1))
  [[ "$1" == "WARN" ]] && _DOCTOR_WARNS=$((_DOCTOR_WARNS+1))
  return 0
}

_doctor_fibu_own_key() {
  if ! tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}"; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_PRIVATE_KEY" "kein PKCS#8-Ed25519-Schluessel (base64) -> ./taxtronik fibu setup"
  elif ! tcms_valid_kid "${FIBU_ACTOR_KEY_ID:-}"; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_KEY_ID" "fehlt/ungueltig (1-64 Zeichen A-Z a-z 0-9 . _ -)"
  elif [[ "${FIBU_ACTOR_PRIVATE_KEY}" == "${TCMS_ACTOR_PRIVATE_KEY:-}" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_PRIVATE_KEY" "gleicht TCMS_ACTOR_PRIVATE_KEY; jeder Dienst braucht ein eigenes Schluesselpaar"
  else
    _doctor_fibu_row "OK" "FIBU_ACTOR_KEY" "Ed25519, kid ${FIBU_ACTOR_KEY_ID}"
  fi
}

_doctor_fibu_token() {
  if ! tcms_valid_token "${FIBU_SERVICE_TOKEN:-}"; then
    _doctor_fibu_row "FEHLT" "FIBU_SERVICE_TOKEN" "fehlt/ungueltig (32-512 Zeichen, kein Platzhalter) -> ./taxtronik fibu setup"
    return 1
  elif [[ "$FIBU_SERVICE_TOKEN" == "${TCMS_SERVICE_TOKEN:-}" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_SERVICE_TOKEN" "gleicht TCMS_SERVICE_TOKEN; jeder Dienst braucht ein eigenes Token"
    return 1
  fi
  return 0
}

_doctor_fibu_managed_credentials() {
  local key other public listed
  for key in "${FIBU_DB_PASSWORT_SCHLUESSEL[@]}"; do
    if [[ -n "${!key:-}" ]] && ! fibu_valid_db_password "${!key}"; then
      # Der Compose-Wrapper baut daraus keine Verbindung (fail closed).
      _doctor_fibu_row "FEHLT" "$key" "kein gueltiges Format (32-256 Zeichen aus A-Z a-z 0-9 - _); fibu startet so nicht"
    else
      _dr_secret "$key" 24
    fi
  done
  for key in "${FIBU_DB_PASSWORT_SCHLUESSEL[@]}"; do
    [[ -n "${!key:-}" ]] || continue
    for other in FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD POSTGRES_PASSWORD \
      TAXTRONIK_APP_PASSWORD TAXTRONIK_OWNER_PASSWORD TCMS_DB_SUPERUSER_PASSWORD TCMS_DB_OWNER_PASSWORD TCMS_DB_APP_PASSWORD; do
      [[ "$other" != "$key" && -n "${!other:-}" && "${!other}" == "${!key}" ]] || continue
      _doctor_fibu_row "FEHLT" "FIBU_DB_SECRETS" "$key ist identisch mit $other; jede Rolle braucht ein eigenes Passwort"
    done
  done
  if _doctor_fibu_token; then
    if ! tcms_valid_token_list "${FIBU_SERVICE_TOKENS:-}"; then
      _doctor_fibu_row "FEHLT" "FIBU_SERVICE_TOKENS" "Liste ungueltig (Format, Doppelte)"
    elif ! tcms_token_list_contains "$FIBU_SERVICE_TOKENS" "$FIBU_SERVICE_TOKEN"; then
      _doctor_fibu_row "FEHLT" "FIBU_SERVICE_TOKENS" "aktuelles Token von app/worker ist nicht gelistet; fibu-api wiese es ab"
    elif [[ "$FIBU_SERVICE_TOKENS" != "$FIBU_SERVICE_TOKEN" && ! -e "$FIBU_ROTATION_STATE" ]]; then
      _doctor_fibu_row "WARN" "FIBU_SERVICE_TOKENS" "enthaelt weitere Tokens ohne laufende Rotation; ./taxtronik fibu rotate-token raeumt auf"
    else
      _doctor_fibu_row "OK" "FIBU_SERVICE_TOKEN" "gueltig und gelistet"
    fi
  fi
  _doctor_fibu_own_key
  if ! tcms_valid_public_key_list "${FIBU_ACTOR_PUBLIC_KEYS:-}"; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_PUBLIC_KEYS" "Liste ungueltig (kid=SPKI-base64, Ed25519, eindeutig)"
    return 0
  fi
  listed="$(tcms_public_key_of_kid "$FIBU_ACTOR_PUBLIC_KEYS" "${FIBU_ACTOR_KEY_ID:-}")"
  if [[ -z "$listed" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_PUBLIC_KEYS" "kid ${FIBU_ACTOR_KEY_ID:-?} von app/worker ist nicht gelistet"
  elif ! command -v openssl >/dev/null 2>&1; then
    _doctor_fibu_row "WARN" "FIBU_ACTOR_PUBLIC_KEYS" "openssl fehlt; Zuordnung privat/oeffentlich nicht pruefbar"
  elif ! public="$(tcms_public_key_for_private "${FIBU_ACTOR_PRIVATE_KEY:-}")" || [[ "$public" != "$listed" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_ACTOR_PUBLIC_KEYS" "gelisteter Schluessel zu kid ${FIBU_ACTOR_KEY_ID} passt nicht zum privaten Schluessel"
  elif [[ "$FIBU_ACTOR_PUBLIC_KEYS" != *,* || -e "$FIBU_ROTATION_STATE" ]]; then
    _doctor_fibu_row "OK" "FIBU_ACTOR_PUBLIC_KEYS" "kid $(tcms_kids_of_list "$FIBU_ACTOR_PUBLIC_KEYS"); passt zum privaten Schluessel"
  else
    _doctor_fibu_row "WARN" "FIBU_ACTOR_PUBLIC_KEYS" "weitere Schluessel ohne laufende Rotation (kid $(tcms_kids_of_list "$FIBU_ACTOR_PUBLIC_KEYS"))"
  fi
}

# Material: Vorhandensein, Format und Zusammenhang, nie ein Inhalt.
_doctor_fibu_material() {
  local name problem ids key
  for key in $(compgen -e); do
    [[ "$key" == FIBU_MATERIAL_* && -n "$(get_env "$key")" ]] || continue
    _doctor_fibu_row "WARN" "$key" "steht in .env; Material gehoert nach $FIBU_SECRETS_DIR (./taxtronik fibu material), der Wert wird ignoriert"
  done
  if [[ -L "$FIBU_SECRETS_DIR" || ( -e "$FIBU_SECRETS_DIR" && ! -d "$FIBU_SECRETS_DIR" ) ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_GEHEIM" "$FIBU_SECRETS_DIR ist kein Verzeichnis (Symlink?)"
    return 0
  fi
  if [[ -d "$FIBU_SECRETS_DIR" && "$(fibu_file_mode "$FIBU_SECRETS_DIR")" != "700" ]]; then
    _doctor_fibu_row "WARN" "FIBU_GEHEIM" "$FIBU_SECRETS_DIR ist nicht 0700 (die CLI haertet beim naechsten Aufruf)"
  fi
  for name in "${FIBU_MATERIALIEN[@]}"; do
    if ! fibu_material_vorhanden "$name"; then
      if fibu_material_pflicht "$name"; then
        _doctor_fibu_row "FEHLT" "$(fibu_material_zeile "$name")" "fehlt -> ./taxtronik fibu setup managed bzw. ./taxtronik fibu material $name <datei>"
      fi
      continue
    fi
    problem="$(fibu_material_problem "$name" "$(fibu_material_pfad "$name")")"
    if [[ -n "$problem" ]]; then
      _doctor_fibu_row "FEHLT" "$(fibu_material_zeile "$name")" "$problem"
    elif [[ "$name" == "siegel-schluesselring" ]]; then
      ids="$(fibu_siegel_ring_ids)"
      _doctor_fibu_row "OK" "FIBU_SIEGEL_RING" "aktiv $(head -n1 <<<"$ids"); $(tr ',' '\n' <<<"$(sed -n 2p <<<"$ids")" | grep -c .) Schluessel"
    else
      _doctor_fibu_row "OK" "$(fibu_material_zeile "$name")" "vorhanden ($(fibu_material_kennung "$name"))"
    fi
  done
  if [[ -n "${FIBU_SHOP_FEED_URL:-}" ]]; then
    if ! fibu_valid_shop_url "$FIBU_SHOP_FEED_URL"; then
      _doctor_fibu_row "FEHLT" "FIBU_SHOP_FEED_URL" "nur https://host[:port] ohne Pfad"
    fi
    for name in shop-client-cert shop-client-key shop-hmac-keys; do
      fibu_material_vorhanden "$name" || \
        _doctor_fibu_row "FEHLT" "$(fibu_material_zeile "$name")" "FIBU_SHOP_FEED_URL gesetzt, Material fehlt -> ./taxtronik fibu material $name <datei>"
    done
  else
    for name in shop-client-cert shop-client-key shop-server-ca shop-hmac-keys; do
      fibu_material_vorhanden "$name" || continue
      _doctor_fibu_row "WARN" "$(fibu_material_zeile "$name")" "hinterlegt, aber FIBU_SHOP_FEED_URL fehlt; der Worker plant keinen Shop-Abruf"
      break
    done
  fi
}

# KI-Lesedienst: wirksamer Stand und Grund, nie ein Wert der Zugangsdatei.
_doctor_fibu_lesedienst() {
  local stand
  stand="$(fibu_lesedienst_stand)"
  if [[ "$stand" == "an" ]]; then
    _doctor_fibu_row "OK" "FIBU_LESEDIENST" "an (AWS Bedrock, Region ${FIBU_BEDROCK_REGION:-eu-central-1}, Modell $FIBU_BEDROCK_MODELL)"
  elif [[ "${FIBU_LESEDIENST:-}" == "an" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_LESEDIENST" "an verlangt, bleibt aber aus: ${stand#aus }"
  elif fibu_material_vorhanden bedrock-zugang || [[ -n "${FIBU_BEDROCK_MODELL:-}" ]]; then
    _doctor_fibu_row "WARN" "FIBU_LESEDIENST" "aus: ${stand#aus }"
  else
    _doctor_fibu_row "OK" "FIBU_LESEDIENST" "aus (nicht eingerichtet)"
  fi
}

_doctor_fibu_images() {
  local role
  if images_from_registry; then
    if [[ "${FIBU_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      for role in api worker migrate; do
        [[ "$(tcms_effective_env "$(fibu_suffix_var "$role")")" =~ ^@sha256:[0-9a-f]{64}$ ]] || {
          _doctor_fibu_row "FEHLT" "FIBU_IMAGES" "$(fibu_suffix_var "$role") fehlt; ./taxtronik deploy bzw. update ausfuehren"
          return 0
        }
      done
      _doctor_fibu_row "OK" "FIBU_IMAGES" "Version ${FIBU_VERSION} per Digest (Abgleich mit dem signierten Stand im Compose-Guard)"
    elif [[ ! -f "$STATE" ]]; then
      _doctor_fibu_row "INFO" "FIBU_IMAGES" "deploy/update setzen sie aus dem signierten Release-Stand"
    else
      _doctor_fibu_row "FEHLT" "FIBU_IMAGES" "FIBU_VERSION/Digest-Suffixe fehlen; ./taxtronik deploy bzw. update ausfuehren"
    fi
  elif tcms_valid_local_tag "${FIBU_VERSION:-}" && \
       [[ -z "${FIBU_API_DIGEST_SUFFIX:-}${FIBU_WORKER_DIGEST_SUFFIX:-}${FIBU_MIGRATE_DIGEST_SUFFIX:-}" ]]; then
    _doctor_fibu_row "OK" "FIBU_IMAGES" "lokaler Tag ${FIBU_VERSION} (Source-Kanal)"
  else
    _doctor_fibu_row "FEHLT" "FIBU_IMAGES" "Source-Kanal braucht einen lokalen Tag in FIBU_VERSION und leere Digest-Suffixe"
  fi
}

fibu_container_networks() {
  docker inspect --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}' "$1" 2>/dev/null || true
}

# Datenbank fibu: vorhanden, zugaenglich, mit Schema? Der Healthcheck von fibu-db
# (pg_isready) sieht davon nichts. rc 1: Die Lage der Siegel ist nicht pruefbar.
_doctor_fibu_datenbank() {
  local bestand reste rat="$FIBU_RESTORE_HINWEIS" erst="vor dem ersten Start: ./taxtronik deploy, sonst: $FIBU_RESTORE_HINWEIS"
  bestand="$(fibu_db_bestand 2>/dev/null)" || bestand=""
  reste="$(fibu_db_query "SELECT coalesce(string_agg(datname, ' ' ORDER BY datname), '') FROM pg_database WHERE datname ~ '^fibu_(restore_neu|vor_restore_|ungesichert_)'" postgres 2>/dev/null || true)"
  [[ -z "$reste" ]] || \
    _doctor_fibu_row "WARN" "FIBU_DATENBANK_REST" "aus einer Wiederherstellung uebrig: $reste (pruefen und loeschen, docs/operations/fibu-betrieb.md, Abschnitt 7)"
  # Liegen Daten unter anderem Namen, sind weder deploy noch Restore richtig;
  # dieselbe Auskunft wie fibu_assert_erster_start.
  if [[ "$bestand" == fehlt || "$bestand" == leer || "$bestand" == fremd ]]; then
    fibu_database_volume_exists || true
    [[ -z "$_FIBU_DATEN_UNKLAR" ]] || { rat="$_FIBU_DATEN_UNKLAR"; erst="$rat"; }
  fi
  case "$bestand" in
    schema) _doctor_fibu_row "OK" "FIBU_DATENBANK" "vorhanden, mit Schema"; return 0 ;;
    fehlt) _doctor_fibu_row "FEHLT" "FIBU_DATENBANK" "Datenbank fibu fehlt. $rat" ;;
    leer) _doctor_fibu_row "FEHLT" "FIBU_DATENBANK" "Datenbank fibu ist ohne Tabellen; $erst" ;;
    fremd) _doctor_fibu_row "FEHLT" "FIBU_DATENBANK" "Datenbank fibu ist ohne fibu-Schema. $rat" ;;
    kein-zugriff) _doctor_fibu_row "FEHLT" "FIBU_DATENBANK" "$FIBU_KEIN_ZUGRIFF Meldung: $(fibu_schema_vorhanden 2>&1 >/dev/null | tail -n1)" ;;
    *) _doctor_fibu_row "WARN" "FIBU_DATENBANK" "Datenbankserver nicht abfragbar" ;;
  esac
  return 1
}

# Laeuft fibu-db nicht, ist offen, ob das eigene Volume leer ist: Daten unter
# anderem Projektnamen sind neben ihm nur ein Hinweis, ohne es ein Fehler.
_doctor_fibu_volume() {
  local status=WARN rc=0
  fibu_database_volume_exists || rc=$?
  (( rc < 2 )) || status=FEHLT
  [[ -z "$_FIBU_DATEN_UNKLAR" ]] || _doctor_fibu_row "$status" "FIBU_VOLUME" "$_FIBU_DATEN_UNKLAR"
}

_doctor_fibu_live() {
  local status code net networks container expect rc=0
  [[ "${_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY:-0}" == "1" ]] && return 0
  command -v docker >/dev/null 2>&1 || return 0
  status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)"
  if [[ -z "$status" ]]; then
    _doctor_fibu_row "WARN" "FIBU_CONTAINER" "nicht gestartet (./taxtronik fibu setup managed bzw. deploy)"
    _doctor_fibu_volume
    return 0
  fi
  if [[ "$status" == "healthy" ]]; then _doctor_fibu_row "OK" "FIBU_DB" "healthy"
  else _doctor_fibu_row "FEHLT" "FIBU_DB" "$status"; fi
  code="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "$FIBU_MIGRATE_CONTAINER" 2>/dev/null || true)"
  case "$code" in
    "exited 0") _doctor_fibu_row "OK" "FIBU_MIGRATE" "erfolgreich beendet" ;;
    "") _doctor_fibu_row "WARN" "FIBU_MIGRATE" "kein Lauf sichtbar" ;;
    "running "*) _doctor_fibu_row "WARN" "FIBU_MIGRATE" "laeuft noch; doctor danach wiederholen" ;;
    *) _doctor_fibu_row "FEHLT" "FIBU_MIGRATE" "nicht erfolgreich ($code); Logs: ./taxtronik compose --profile fibu logs fibu-migrate" ;;
  esac
  status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$FIBU_API_CONTAINER" 2>/dev/null || true)"
  if [[ "$status" == "healthy" ]]; then _doctor_fibu_row "OK" "FIBU_api" "healthy"
  else _doctor_fibu_row "FEHLT" "FIBU_api" "${status:-fehlt}"; fi
  # fibu-worker: Laufzustand und Neustarts der restart-Policy, dazu das
  # Lebenszeichen (Healthcheck von Compose, E3).
  status="$(fibu_worker_zustand)"
  if [[ "$status" =~ ^running\ 0$ ]]; then
    _doctor_fibu_row "OK" "FIBU_worker" "laeuft (ohne Neustart)"
  elif [[ "$status" =~ ^running\ ([0-9]+)$ ]]; then
    _doctor_fibu_row "WARN" "FIBU_worker" "laeuft, aber ${BASH_REMATCH[1]} Neustarts seit dem Erzeugen; worker_start_fehler im Log pruefen (./taxtronik compose --profile fibu logs fibu-worker)"
  else
    _doctor_fibu_row "FEHLT" "FIBU_worker" "${status:-fehlt} (Startfehler enden mit Exit 1; Log: worker_start_fehler)"
  fi
  # Lebenszeichen nur fuer einen laufenden Worker; ohne Container gilt die
  # Zeile FIBU_worker oben.
  if [[ "$status" =~ ^running\  ]]; then
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}ohne{{end}}' "$FIBU_WORKER_CONTAINER" 2>/dev/null || true)"
    case "$status" in
      healthy) _doctor_fibu_row "OK" "FIBU_worker_leben" "Lebenszeichen aktuell" ;;
      starting) _doctor_fibu_row "WARN" "FIBU_worker_leben" "Healthcheck startet noch" ;;
      unhealthy) _doctor_fibu_row "FEHLT" "FIBU_worker_leben" "kein Lebenszeichen seit ueber 120 s; Log: worker_lebenszeichen_fehler (./taxtronik compose --profile fibu logs fibu-worker)" ;;
      ohne) _doctor_fibu_row "WARN" "FIBU_worker_leben" "Container ohne Healthcheck des Lebenszeichens; neu erzeugen: ./taxtronik compose --profile fibu up -d --force-recreate fibu-worker" ;;
      *) ;;
    esac
  fi
  for net in "$FIBU_BACKEND_NETWORK" "$FIBU_FRONTEND_NETWORK" "$FIBU_EGRESS_NETWORK"; do
    expect="true"; [[ "$net" == "$FIBU_EGRESS_NETWORK" ]] && expect="false"
    status="$(docker network inspect --format '{{.Internal}}' "$net" 2>/dev/null || true)"
    if [[ "$status" == "$expect" ]]; then _doctor_fibu_row "OK" "FIBU_NETZ" "$net internal=$status"
    else _doctor_fibu_row "FEHLT" "FIBU_NETZ" "$net internal=${status:-fehlt} (erwartet $expect)"; fi
  done
  networks="$(fibu_container_networks "$FIBU_DB_CONTAINER")"
  [[ "$networks" == "$FIBU_BACKEND_NETWORK " ]] || \
    _doctor_fibu_row "FEHLT" "FIBU_NETZ_DB" "fibu-db haengt nicht ausschliesslich im Backend-Netz (${networks:-?})"
  networks="$(fibu_container_networks "$FIBU_API_CONTAINER")"
  [[ -z "$networks" || " $networks" != *" $FIBU_EGRESS_NETWORK "* ]] || \
    _doctor_fibu_row "FEHLT" "FIBU_NETZ_API" "fibu-api haengt im Ausgangsnetz"
  networks="$(fibu_container_networks "$FIBU_WORKER_CONTAINER")"
  [[ -z "$networks" || " $networks" != *" $FIBU_FRONTEND_NETWORK "* ]] || \
    _doctor_fibu_row "FEHLT" "FIBU_NETZ_WORKER" "fibu-worker haengt im Frontend-Netz der Konsole"
  for container in taxtronik-app taxtronik-worker; do
    networks="$(fibu_container_networks "$container")"
    [[ -n "$networks" ]] || continue
    if [[ " $networks" == *" $FIBU_BACKEND_NETWORK "* || " $networks" == *" $FIBU_EGRESS_NETWORK "* ]]; then
      _doctor_fibu_row "FEHLT" "FIBU_NETZ_${container#taxtronik-}" "haengt im fibu-Backend- oder Ausgangsnetz"
    elif [[ " $networks" != *" $FIBU_FRONTEND_NETWORK "* ]]; then
      _doctor_fibu_row "WARN" "FIBU_NETZ_${container#taxtronik-}" "nicht im fibu-frontend; Neustart noetig (./taxtronik fibu setup managed)"
    else
      _doctor_fibu_row "OK" "FIBU_NETZ_${container#taxtronik-}" "nur Frontend-Netz"
    fi
  done
  if [[ "$(docker inspect --format '{{.State.Running}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)" != "true" ]]; then
    _doctor_fibu_volume
    return 0
  fi
  _doctor_fibu_datenbank || return 0
  fibu_siegel_lage || rc=$?
  if (( rc == 2 )); then
    _doctor_fibu_row "FEHLT" "FIBU_SIEGEL" "Siegeltabellen fehlen in der Datenbank fibu (Migration unvollstaendig? ./taxtronik compose --profile fibu logs fibu-migrate)"
  elif (( rc != 0 )); then
    _doctor_fibu_row "WARN" "FIBU_SIEGEL" "Lage der Siegel nicht abfragbar"
  elif [[ -n "$_FIBU_SIEGEL_FEHLENDE_IDS" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_SIEGEL" "Schluessel-IDs $_FIBU_SIEGEL_FEHLENDE_IDS der Siegel fehlen im Ring; diese Siegel sind nicht pruefbar (Ring aus der Sicherung zuruecklegen)"
  elif (( _FIBU_SIEGEL_OHNE_STEMPEL > 0 )); then
    _doctor_fibu_row "WARN" "FIBU_ZEITSTEMPEL" "$_FIBU_SIEGEL_OHNE_STEMPEL Siegel ohne RFC-3161-Zeitstempel seit mehr als ${FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN} h (Job fibu-zeitstempel und TSA der Konsole pruefen, Abschnitt 10)"
  else
    _doctor_fibu_row "OK" "FIBU_SIEGEL" "Schluessel-IDs der Siegel im Ring; keine offenen Zeitstempel ueber ${FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN} h"
  fi
}

_doctor_fibu_backup() {
  local mode rc=0 zeit alter
  [[ "${_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY:-0}" == "1" ]] && return 0
  if ! mode="$(fibu_backup_schedule_mode)"; then
    _doctor_fibu_row "WARN" "FIBU_BACKUP_SCHEDULE" "ungueltig (auto oder off)"
  elif [[ "$mode" == "off" ]]; then
    _doctor_fibu_row "INFO" "FIBU_BACKUP_ZEITPLAN" "abgeschaltet (FIBU_BACKUP_SCHEDULE=off); eigene Planung von ./taxtronik fibu backup noetig"
  else
    fibu_backup_schedule_installed || rc=$?
    case "$rc" in
      0) _doctor_fibu_row "OK" "FIBU_BACKUP_ZEITPLAN" "taeglich ($FIBU_BACKUP_SCHEDULE_TIME Host-Zeit)" ;;
      2) _doctor_fibu_row "WARN" "FIBU_BACKUP_ZEITPLAN" "crontab fehlt; keine taegliche fibu-Sicherung" ;;
      3) _doctor_fibu_row "WARN" "FIBU_BACKUP_ZEITPLAN" "crontab nicht lesbar oder fibu-Markierung unklar" ;;
      *) _doctor_fibu_row "WARN" "FIBU_BACKUP_ZEITPLAN" "fehlt oder veraltet -> ./taxtronik fibu backup-schedule install" ;;
    esac
  fi
  fibu_backup_keep >/dev/null || _doctor_fibu_row "WARN" "FIBU_BACKUP_KEEP" "ungueltig (1-365)"
  if ! zeit="$(fibu_backup_stamp_time)"; then
    _doctor_fibu_row "WARN" "FIBU_BACKUP" "keine erfolgreiche fibu-Sicherung erfasst -> ./taxtronik fibu backup"
    return 0
  fi
  alter=$(( $(tcms_now) - zeit ))
  if (( alter > FIBU_BACKUP_MAX_AGE_SECONDS )); then
    _doctor_fibu_row "WARN" "FIBU_BACKUP" "letzte Sicherung $(tcms_format_epoch "$zeit"), aelter als 26 h -> ./taxtronik fibu backup, Zeitplan pruefen"
  else
    _doctor_fibu_row "OK" "FIBU_BACKUP" "letzte Sicherung $(tcms_format_epoch "$zeit")"
  fi
}

# Token nur ueber stdin an curl (Konfiguration -K -), nie als Argument.
_doctor_fibu_external_health() {
  [[ "${_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY:-0}" == "1" ]] && return 0
  command -v curl >/dev/null 2>&1 || return 0
  fibu_valid_external_url "${FIBU_URL:-}" && tcms_valid_token "${FIBU_SERVICE_TOKEN:-}" || return 0
  if printf 'url = "%s/v1/health"\nheader = "Authorization: Bearer %s"\n' "${FIBU_URL%/}" "$FIBU_SERVICE_TOKEN" | \
      curl --silent --fail --proto '=https' --tlsv1.2 --connect-timeout 5 --max-time 10 \
        --output /dev/null --config - 2>/dev/null; then
    _doctor_fibu_row "OK" "FIBU_HEALTH" "/v1/health mit Token erreichbar"
  else
    _doctor_fibu_row "FEHLT" "FIBU_HEALTH" "/v1/health mit Token nicht erreichbar (URL, TLS, Token pruefen)"
  fi
}

# Altstand: fibu-Geheimnisse als Wert in der .env (Compose liest sie als
# Umgebung). managed/external: FEHLT (der Wrapper ruft Compose so nicht auf);
# disabled: WARN.
_doctor_fibu_env_altstand() {
  local mode="$1" key
  for key in "${FIBU_GEHEIMNISSE[@]}"; do
    [[ -n "$(get_env "$key" 2>/dev/null)" ]] || continue
    if [[ "$mode" == "disabled" ]]; then
      _doctor_fibu_row "WARN" "$key" "steht als Wert in .env (Altstand); Zeile entfernen oder ./taxtronik fibu setup uebernimmt ihn"
    else
      _doctor_fibu_row "FEHLT" "$key" "steht als Wert in .env (Altstand) -> ./taxtronik fibu setup $mode uebernimmt ihn nach $FIBU_SECRETS_DIR"
    fi
  done
}

# Laufzeitdateien: Verzeichnis 0700 root; je Datei vorhanden, Eigentuemer =
# UID/GID des Dienstes, Modus 0400, Inhalt wie aus der Ablage (Vergleich ueber
# SHA-256, nie ein Wert in der Ausgabe); ueberzaehlige Eintraege WARN.
_doctor_fibu_laufzeit() {
  local mode="$1" zeilen kopf datei uid quelle ist soll n=0 fehler=0 name
  [[ "${_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY:-0}" == "1" ]] && return 0
  if ! fibu_laufzeit_direkt; then command -v docker >/dev/null 2>&1 || return 0; fi
  if [[ ! -d "$(dirname -- "$FIBU_LAUFZEIT_DIR")" ]]; then
    _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$FIBU_LAUFZEIT_DIR fehlt -> ./taxtronik fibu setup $mode (stellt die Dateien bereit)"
    return 0
  fi
  if ! zeilen="$( (fibu_laufzeit_ausfuehren "$FIBU_LAUFZEIT_LESE_SKRIPT" lesen) </dev/null 2>/dev/null)"; then
    _doctor_fibu_row "WARN" "FIBU_LAUFZEIT" "nicht pruefbar (Hilfscontainer bzw. Rechte)"
    return 0
  fi
  kopf="$(head -n1 <<<"$zeilen")"
  case "$kopf" in
    FEHLT|KEIN_VERZEICHNIS)
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$FIBU_LAUFZEIT_DIR fehlt oder ist kein Verzeichnis -> ./taxtronik fibu setup $mode"
      return 0 ;;
    "VERZEICHNIS 0 0 700") ;;
    *) _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "Verzeichnis muss root gehoeren und 0700 sein (ist ${kopf#VERZEICHNIS })"; fehler=1 ;;
  esac
  while read -r datei uid quelle; do
    n=$((n + 1))
    ist="$(awk -v d="$datei" '$1 == "DATEI" && $2 == d { $1 = ""; $2 = ""; sub(/^  /, ""); print; exit }' <<<"$zeilen")"
    soll="$(fibu_laufzeit_inhalt "$quelle" | sha256sum | cut -c1-64)"
    if [[ -z "$ist" ]]; then
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$datei fehlt (Docker legte beim Start ein Verzeichnis an) -> ./taxtronik fibu setup $mode"
    elif [[ "$ist" == "link" || "$ist" == "kein-file" ]]; then
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$datei ist keine regulaere Datei ($ist)"
    elif [[ "${ist% *}" != "$uid $uid 400" ]]; then
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$datei: Eigentuemer/Modus ${ist% *} statt $uid $uid 400 -> ./taxtronik fibu setup $mode"
    elif [[ "${ist##* }" != "$soll" && "$quelle" == url:* ]] && fibu_restore_offen; then
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$datei enthaelt trotz unvollstaendiger Wiederherstellung die Datenbankverbindung; fibu nicht von Hand starten. $FIBU_RESTORE_HINWEIS"
    elif [[ "${ist##* }" != "$soll" ]]; then
      _doctor_fibu_row "FEHLT" "FIBU_LAUFZEIT" "$datei ist veraltet (weicht von $FIBU_SECRETS_DIR ab) -> ./taxtronik fibu setup $mode stellt die Dateien neu bereit"
    else
      continue
    fi
    fehler=1
  done < <(fibu_laufzeit_eintraege "$mode")
  while read -r name; do
    [[ -n "$name" ]] || continue
    fibu_laufzeit_eintraege "$mode" | awk -v d="$name" '$1 == d { f = 1 } END { exit !f }' && continue
    _doctor_fibu_row "WARN" "FIBU_LAUFZEIT" "unerwarteter Eintrag $name in $FIBU_LAUFZEIT_DIR"
  done < <(awk '$1 == "DATEI" { print $2 }' <<<"$zeilen")
  (( fehler )) || _doctor_fibu_row "OK" "FIBU_LAUFZEIT" "$n Dateien, root 0700, je Datei UID des Dienstes und 0400, aktuell"
}

_doctor_fibu() {
  local mode key
  if ! mode="$(fibu_deployment_mode 2>/dev/null)"; then
    _doctor_fibu_row "FEHLT" "FIBU_DEPLOYMENT" "nur managed, external oder disabled erlaubt"
    return 0
  fi
  fibu_geheimnisse_laden nur-lesen
  _doctor_fibu_row "OK" "FIBU_DEPLOYMENT" "$mode"
  _doctor_fibu_env_altstand "$mode"
  if [[ -e "$FIBU_ROTATION_STATE" ]]; then
    _doctor_fibu_row "WARN" "FIBU_ROTATION" "nicht abgeschlossen (./taxtronik fibu status)"
  fi
  if fibu_restore_offen; then
    _doctor_fibu_row "$([[ "$mode" == "managed" ]] && printf 'FEHLT' || printf 'WARN')" "FIBU_RESTORE" \
      "Wiederherstellung nicht abgeschlossen (begonnen $(fibu_restore_merker_wert begonnen)); Start, deploy, update und Sicherung sind gesperrt. $FIBU_RESTORE_HINWEIS"
  fi
  case "$mode" in
    disabled)
      for key in FIBU_URL FIBU_SERVICE_TOKEN FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_KEY_ID; do
        [[ -z "${!key:-}" ]] || {
          _doctor_fibu_row "FEHLT" "$key" "bei disabled muessen die fibu-Zugangswerte leer sein (./taxtronik fibu disable)"
          return 0
        }
      done
      ;;
    external)
      if fibu_valid_external_url "${FIBU_URL:-}"; then
        _doctor_fibu_row "OK" "FIBU_URL" "extern: ${FIBU_URL}"
      else
        _doctor_fibu_row "FEHLT" "FIBU_URL" "externes fibu braucht https://host[:port] ohne Pfad (nicht ${FIBU_MANAGED_URL})"
      fi
      if _doctor_fibu_token; then
        _doctor_fibu_row "OK" "FIBU_SERVICE_TOKEN" "${#FIBU_SERVICE_TOKEN} Zeichen"
      fi
      _doctor_fibu_own_key
      _doctor_fibu_laufzeit external
      _doctor_fibu_external_health
      ;;
    managed)
      if [[ "${FIBU_URL:-}" == "$FIBU_MANAGED_URL" ]]; then
        _doctor_fibu_row "OK" "FIBU_URL" "verwaltet ($FIBU_MANAGED_URL)"
      else
        _doctor_fibu_row "FEHLT" "FIBU_URL" "verwaltetes fibu muss $FIBU_MANAGED_URL verwenden"
      fi
      _doctor_fibu_managed_credentials
      _doctor_fibu_material
      _doctor_fibu_lesedienst
      _doctor_fibu_images
      _doctor_fibu_laufzeit managed
      _doctor_fibu_live
      _doctor_fibu_backup
      ;;
  esac
}

# ---------------------------------------------------------------------------
# Kommandos
# ---------------------------------------------------------------------------
cmd_fibu_setup() {
  local mode="" start=1 current choice=""
  while (( $# > 0 )); do
    case "$1" in
      managed|external|disabled) [[ -z "$mode" ]] || die "Nur ein Modus erlaubt."; mode="$1" ;;
      --no-start) start=0 ;;
      --tsa-url|--tsa-ca|--tsa-kette)
        die "$1 entfaellt (E13): Die Konsole stempelt die Tagessiegel von fibu mit der TSA aus ihren Einstellungen (Administration, Einstellungen, Evidence)." ;;
      # Unbekannte Argumente nie wiedergeben: Es koennte ein Geheimnis sein.
      *) die "Unbekannte Option fuer fibu setup (./taxtronik fibu help)." ;;
    esac
    shift
  done
  fibu_load_env
  [[ ! -e "$FIBU_ROTATION_STATE" ]] || die "Eine fibu-Rotation ist nicht abgeschlossen; zuerst fortsetzen (./taxtronik fibu status)."
  current="$(fibu_deployment_mode)" || die "FIBU_DEPLOYMENT in .env ist ungueltig."
  if [[ -z "$mode" ]]; then
    [[ -t 0 ]] || die "Nutzung: ./taxtronik fibu setup managed|external|disabled [--no-start]"
    printf '\nfibu einrichten (aktuell: %s)\n' "$current"
    printf '  1) Mit TaxTronik verwalten (eigene Datenbank, interne Netze)\n'
    printf '  2) Externes fibu anbinden (HTTPS)\n'
    printf '  3) Deaktivieren\n'
    read -rp 'Auswahl: ' choice || true
    case "$choice" in
      1|managed) mode=managed ;;
      2|external) mode=external ;;
      3|disabled) mode=disabled ;;
      *) die "Ungueltige Auswahl." ;;
    esac
  fi
  if [[ "$current" == "managed" || "$mode" == "managed" ]]; then fibu_sperren; fi
  # setup stellt die Laufzeitdateien beim naechsten Compose-Aufruf neu bereit
  # (auch wenn die Ablage unveraendert ist, etwa nach Aenderungen von Hand).
  rm -f -- "$FIBU_LAUFZEIT_STAND"
  case "$mode" in
    managed)
      if [[ "$current" == "external" ]]; then
        # Das Token stammt vom externen Betreiber; der eigene Dienst bekommt
        # ein neues statt eines fremden Geheimnisses.
        fibu_set FIBU_SERVICE_TOKEN ""
        fibu_set FIBU_URL ""
      fi
      fibu_configure_managed
      if (( start == 1 )) && [[ -f "$STATE" ]]; then
        fibu_activate
        info "fibu verwaltet und aktiv."
      else
        info "fibu ist konfiguriert (managed); Start mit ./taxtronik deploy."
      fi
      fibu_ensure_backup_schedule
      ;;
    external)
      [[ "$current" != "managed" ]] || die "Vom verwalteten Modus zuerst ./taxtronik fibu disable ausfuehren (Daten bleiben im Volume fibu-db-data)."
      fibu_configure_external
      if (( start == 1 )) && [[ -f "$STATE" ]]; then fibu_restart_writers; fi
      info "Externes fibu angebunden."
      ;;
    disabled) cmd_fibu_disable ;;
    *) die "Nutzung: ./taxtronik fibu setup managed|external|disabled [--no-start]" ;;
  esac
}

# Erwartet geladene .env (Dispatcher bzw. cmd_fibu_setup).
cmd_fibu_disable() {
  local key
  if fibu_managed; then fibu_sperren; fi
  [[ ! -e "$FIBU_ROTATION_STATE" ]] || die "Eine fibu-Rotation ist nicht abgeschlossen; zuerst fortsetzen oder den Zustand pruefen."
  fibu_set FIBU_DEPLOYMENT disabled
  for key in FIBU_URL FIBU_SERVICE_TOKEN FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_KEY_ID \
    FIBU_SERVICE_TOKENS FIBU_ACTOR_PUBLIC_KEYS FIBU_SERVICE_TOKEN_NEXT \
    FIBU_ACTOR_PRIVATE_KEY_NEXT FIBU_ACTOR_KEY_ID_NEXT; do
    if fibu_ist_geheimnis "$key"; then
      [[ -z "$(get_env "$key")" && -z "${!key:-}" && ! -e "$(fibu_geheimnis_pfad "$key")" ]] || fibu_set "$key" ""
    else
      [[ -z "$(get_env "$key")" && -z "${!key:-}" ]] || fibu_set "$key" ""
    fi
  done
  # Erst app/worker ohne fibu neu starten, dann den Dienst entfernen.
  if [[ -f "$STATE" ]]; then fibu_restart_writers; fi
  fibu_remove_containers
  # Laufzeitdateien sind abgeleitet; die Ablage bleibt.
  fibu_laufzeit_entfernen || warn "fibu-Laufzeitdateien konnten nicht entfernt werden ($FIBU_LAUFZEIT_DIR)."
  fibu_backup_schedule_remove || true
  info "fibu deaktiviert. Volume fibu-db-data, Datenbankpasswoerter und Material in $FIBU_SECRETS_DIR (Siegel-Schluesselring!) bleiben erhalten; Loeschen nur bewusst von Hand."
}

cmd_fibu_status() {
  local mode container cstate network networks ids
  fibu_load_env
  mode="$(fibu_deployment_mode)" || { echo "FIBU_DEPLOYMENT: ungueltig"; return 1; }
  printf 'Modus            : %s\n' "$mode"
  case "$mode" in
    disabled) ;;
    external)
      printf 'URL              : %s\n' "${FIBU_URL:-<fehlt>}"
      printf 'Akteurs-kid      : %s\n' "${FIBU_ACTOR_KEY_ID:-<fehlt>}"
      ;;
    managed)
      printf 'Images           : fibu-api/-worker/-migrate:%s%s\n' "${FIBU_VERSION:-<fehlt>}" \
        "$([[ -n "${FIBU_API_DIGEST_SUFFIX:-}" ]] && printf ' (per Digest)' || printf ' (lokal)')"
      printf 'Dienst-Tokens    : %s Eintrag/Eintraege, aktuelles Token %s\n' \
        "$(tcms_list_count "${FIBU_SERVICE_TOKENS:-}")" \
        "$(tcms_token_list_contains "${FIBU_SERVICE_TOKENS:-}" "${FIBU_SERVICE_TOKEN:-}" && printf 'gelistet' || printf 'NICHT gelistet')"
      printf 'Schluessel (kid) : %s; aktiv: %s\n' "$(tcms_kids_of_list "${FIBU_ACTOR_PUBLIC_KEYS:-}")" "${FIBU_ACTOR_KEY_ID:-<fehlt>}"
      printf 'Zeitstempel      : %s\n' 'Konsole (Job fibu-zeitstempel, TSA aus den Einstellungen)'
      printf 'Lesedienst       : %s\n' "$(fibu_lesedienst_stand)"
      if ids="$(fibu_siegel_ring_ids)"; then
        printf 'Siegel-Ring      : aktiv %s; IDs %s\n' "$(head -n1 <<<"$ids")" "$(sed -n 2p <<<"$ids")"
      else
        printf 'Siegel-Ring      : FEHLT oder ungueltig\n'
      fi
      for container in "$FIBU_DB_CONTAINER" "$FIBU_MIGRATE_CONTAINER" "$FIBU_API_CONTAINER" "$FIBU_WORKER_CONTAINER"; do
        cstate="$(docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>/dev/null || printf 'fehlt')"
        printf '%-17s: %s\n' "${container#taxtronik-}" "$cstate"
      done
      for container in taxtronik-app taxtronik-worker; do
        networks="$(fibu_container_networks "$container")"
        printf '%-17s: Netze %s\n' "${container#taxtronik-}" "${networks:-<laeuft nicht>}"
      done
      for network in "$FIBU_BACKEND_NETWORK" "$FIBU_FRONTEND_NETWORK" "$FIBU_EGRESS_NETWORK"; do
        printf '%-17s: internal=%s\n' "${network#taxtronik-}" "$(docker network inspect --format '{{.Internal}}' "$network" 2>/dev/null || printf 'fehlt')"
      done
      if [[ "$(docker inspect --format '{{.State.Running}}' "$FIBU_DB_CONTAINER" 2>/dev/null || true)" == "true" ]] && fibu_siegel_lage; then
        printf 'Siegel           : Schluessel-IDs %s; nicht im Ring: %s; ohne Zeitstempel > %s h: %s\n' \
          "${_FIBU_SIEGEL_IDS_DB:-<keine>}" "${_FIBU_SIEGEL_FEHLENDE_IDS:-keine}" \
          "$FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN" "$_FIBU_SIEGEL_OHNE_STEMPEL"
      fi
      ;;
  esac
  if fibu_restore_offen; then
    printf 'Wiederherstellung: NICHT ABGESCHLOSSEN (Phase %s, begonnen %s, Dump %s, vorheriger Stand %s); ./taxtronik fibu restore wiederholen\n' \
      "$(fibu_restore_merker_wert phase)" "$(fibu_restore_merker_wert begonnen)" "$(fibu_restore_merker_wert quelle)" "$(fibu_restore_merker_wert vorab)"
  fi
  if [[ -e "$FIBU_ROTATION_STATE" ]]; then
    fibu_read_rotation_state
    printf 'Rotation         : %s in Phase %s (%s -> %s); fortsetzen mit ./taxtronik fibu rotate-%s\n' \
      "$_FIBU_ROT_KIND" "$_FIBU_ROT_PHASE" "$_FIBU_ROT_OLD" "$_FIBU_ROT_NEW" "$_FIBU_ROT_KIND"
  fi
}

cmd_fibu() {
  local sub="${1:-help}"
  shift || true
  case "$sub" in
    setup) cmd_fibu_setup "$@" ;;
    status) cmd_fibu_status ;;
    rotate-token) cmd_fibu_rotate token ;;
    rotate-key) cmd_fibu_rotate key ;;
    rotate-siegel) cmd_fibu_rotate_siegel "$@" ;;
    material) cmd_fibu_material "$@" ;;
    disable) fibu_load_env; cmd_fibu_disable ;;
    backup) cmd_fibu_backup "$@" ;;
    backup-schedule) cmd_fibu_backup_schedule "$@" ;;
    restore) cmd_fibu_restore "$@" ;;
    help|-h|--help)
      cat <<'USAGE'
./taxtronik fibu setup [managed|external|disabled] [--no-start]
./taxtronik fibu status
./taxtronik fibu rotate-token     Dienst-Token mit Ueberlappung tauschen (managed)
./taxtronik fibu rotate-key       Akteursschluessel mit Ueberlappung tauschen (managed, >= 5 min)
./taxtronik fibu rotate-siegel    Neuen Siegel-Schluessel anhaengen und aktiv setzen (alte bleiben)
./taxtronik fibu rotate-siegel --neuer-ring --confirm ALTE_SIEGEL_NICHT_PRUEFBAR
                                  Neuer Ring nur nach Verlust (aeltere Siegel unpruefbar)
./taxtronik fibu material [<name> <datei>|<name> --entfernen]
                                  Material: billbee-zugaenge, shop-client-cert, shop-client-key,
                                  shop-server-ca, shop-hmac-keys, bedrock-zugang (ohne Name: Liste)
./taxtronik fibu disable          fibu abschalten (Volume und Material bleiben)
./taxtronik fibu backup [--zeitplan]   fibu-Datenbank sichern (backups/ + Backup-Bucket)
./taxtronik fibu backup-schedule [status|install|remove]
./taxtronik fibu restore --file <dump> --confirm-overwrite RESTORE_FIBU_DATABASE
                                  [--confirm-siegel-unpruefbar ALTE_SIEGEL_NICHT_PRUEFBAR]
                                  (nur, wenn der Ring des Sicherungszeitpunkts verloren ist)
                                  [--confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT]
                                  (nur, wenn die bisherige Datenbank beschaedigt ist)
USAGE
      ;;
    *) die "Unbekanntes fibu-Kommando: $sub (./taxtronik fibu help)" ;;
  esac
}
