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
# domaenenlokale Konstanten und traegt ihre Angaben in DIENST (dienst.sh) ein.
# =============================================================================

# Port 3300 des Images fibu-api (Dockerfile: PORT=3300, EXPOSE 3300).
FIBU_MANAGED_URL="http://fibu-api:3300"
FIBU_DB_CONTAINER="taxtronik-fibu-db"
FIBU_MIGRATE_CONTAINER="taxtronik-fibu-migrate"
FIBU_API_CONTAINER="taxtronik-fibu-api"
FIBU_WORKER_CONTAINER="taxtronik-fibu-worker"
FIBU_BACKEND_NETWORK="taxtronik-fibu-backend"
FIBU_FRONTEND_NETWORK="taxtronik-fibu-frontend"
FIBU_PORTAL_NETWORK="taxtronik-fibu-portal"
FIBU_EGRESS_NETWORK="taxtronik-fibu-egress"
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
# ohne Zeilenumbruch). FIBU_ACTOR_KEY_ID(_NEXT) und FIBU_PORTAL_ACTOR_KEY_ID(_NEXT)
# sind nicht geheim und bleiben in der .env (Compose reicht sie als Wert weiter).
FIBU_GEHEIMNISSE=(FIBU_DB_SUPERUSER_PASSWORD FIBU_DB_OWNER_PASSWORD FIBU_DB_APP_PASSWORD
  FIBU_SERVICE_TOKEN FIBU_SERVICE_TOKENS FIBU_SERVICE_TOKEN_NEXT
  FIBU_ACTOR_PRIVATE_KEY FIBU_ACTOR_PRIVATE_KEY_NEXT FIBU_ACTOR_PUBLIC_KEYS
  FIBU_PORTAL_SERVICE_TOKEN FIBU_PORTAL_SERVICE_TOKEN_NEXT
  FIBU_PORTAL_ACTOR_PRIVATE_KEY FIBU_PORTAL_ACTOR_PRIVATE_KEY_NEXT)
# Siegel ohne RFC-3161-Zeitstempel: Die Konsole stempelt sie alle 15 Minuten
# (Worker-Job fibu-zeitstempel, TSA aus den Einstellungen, E13); aelter als
# 36 h heisst, dass die Konsole seit mehr als einem Tag nicht stempeln kann.
FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN=36

# Ausweg bei widerspruechlichen Zugangswerten: disable leert sie alle.
FIBU_ZUGANG_NEU="oder Zugangswerte neu anlegen (./taxtronik fibu disable, dann ./taxtronik fibu setup managed; Daten und Siegel-Ring bleiben)"
FIBU_OHNE_API="ohne API ist ein verwaltetes fibu nicht betreibbar"
FIBU_OHNE_API_PIN="(fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus)"

# Angaben fuer den gemeinsamen Teil (dienst.sh nennt ihre Bedeutung).
DIENST+=(
  [fibu.name]="fibu" [fibu.titel]="fibu" [fibu.pins]="infra/compose/fibu-release.env"
  [fibu.rollen]="api worker migrate" [fibu.prueffolge]="worker migrate api" [fibu.digests]="drei"
  [fibu.image_werte]="FIBU_VERSION FIBU_API_DIGEST_SUFFIX FIBU_WORKER_DIGEST_SUFFIX FIBU_MIGRATE_DIGEST_SUFFIX"
  [fibu.images]="fibu-api/-worker/-migrate"
  [fibu.pin_ohne_api]="FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert $FIBU_OHNE_API_PIN; bis dahin alle vier Werte leer lassen."
  [fibu.guard_ohne_api]="FIBU_API_DIGEST_SUFFIX fehlt. Ohne fibu-api-Digest ist kein fibu-Release verankert $FIBU_OHNE_API_PIN; $FIBU_OHNE_API (./taxtronik fibu disable)."
  [fibu.bezug_ohne_api]="fibu-api ohne Digest verweigert: Ohne fibu-api-Digest ist kein fibu-Release verankert $FIBU_OHNE_API_PIN; $FIBU_OHNE_API."
  [fibu.dienste]="fibu-api/fibu-worker" [fibu.last_good]="fibu" [fibu.rueckfall]="fibu_restart_services_with"
  [fibu.neu_ungesund]="Neue fibu-Dienste wurden nicht healthy; vorherigen Containerstand wiederherstellen."
  [fibu.rueckfall_ungesund]="Auch die vorherigen fibu-Dienste konnten nicht wiederhergestellt werden."
  [fibu.startsperre]="fibu_assert_kein_offener_restore"
  [fibu.container]="$FIBU_WORKER_CONTAINER $FIBU_API_CONTAINER $FIBU_MIGRATE_CONTAINER $FIBU_DB_CONTAINER"
  [fibu.netze]="$FIBU_FRONTEND_NETWORK $FIBU_PORTAL_NETWORK $FIBU_BACKEND_NETWORK $FIBU_EGRESS_NETWORK" [fibu.stoppzeit]=60
  [fibu.url_form]="https://host[:port]" [fibu.url_regel]="https://host[:port] ohne Pfad und ohne Zugangsdaten"
  [fibu.zugang_neu]=" $FIBU_ZUGANG_NEU" [fibu.schluessel_fuer]=" fuer fibu"
  [fibu.rotation]="fibu-Rotation" [fibu.zeitplan]="45 1 * * *"
  [fibu.rotation_schreibfehler]="fibu-Rotationszustand konnte nicht geschrieben werden; der bisherige bleibt. Denselben Befehl wiederholen."
  [fibu.aufbewahrung]="%s lokal (backups/%s/), Bucket 90 Tage"
  [fibu.stempel]="fibu-Sicherungsstempel" [fibu.neubeginn]="Sicherungsstempel, Full-Backup-Beleg"
  [fibu.ohne_daten]="leer|fremd"
  [fibu.abhilfe_managed]="./taxtronik fibu setup" [fibu.abhilfe_external]="./taxtronik fibu setup"
  [fibu.arten_kanzlei]="KANZLEI+PRUEFER+SYSTEM" [fibu.arten_portal]="MANDANT" [fibu.ablage]=".taxtronik/fibu-geheim"
  [fibu.staende_ohne_aufrufer]="273de9ddbc9435393693ab0cf5493cd28ff6daae90ec3cbf7379d0b8d71830b5"
  [fibu.verschieden_von]="tcms" [fibu.ausgangsnetz]="$FIBU_EGRESS_NETWORK"
  [fibu.netz_verboten]="haengt im fibu-Backend- oder Ausgangsnetz"
)

# ---------------------------------------------------------------------------
# Besitzvertrag
# ---------------------------------------------------------------------------
# Einstiege fuer die uebrigen Dateien; die Regeln stehen in dienst.sh.
fibu_deployment_mode() { dienst_deployment_mode fibu; }
fibu_managed() { dienst_managed fibu; }
provide_fibu_images() { dienst_provide_images fibu; }
start_fibu_for_deploy() { dienst_start_for_deploy fibu; }
fibu_prepare_rollback() { dienst_prepare_rollback fibu "$@"; }
fibu_rollback_activate() { dienst_rollback_activate fibu; }
fibu_rollback_recover() { dienst_rollback_recover fibu; }

# Ohne verwaltetes fibu bleiben die Pins ungelesen: Aeltere Releases kennen die
# Datei nicht.
fibu_stage_release_pins() {
  if [[ "$(fibu_deployment_mode)" =~ ^(external|disabled)$ ]]; then
    declare -gA _PIN=()
    dienst_pins_uebernehmen fibu dienst_exportieren
  else
    dienst_stage_release_pins fibu "$1"
  fi
}

# Nicht geheime Werte: set_env und Prozessumgebung gemeinsam (wie tcms_set;
# Compose bevorzugt Prozesswerte vor der .env). Geheimnisse (FIBU_GEHEIMNISSE):
# nur die Datei der Ablage und eine nicht exportierte Shell-Variable; leer
# heisst Datei entfernen.
fibu_set() {
  local -a offen=()
  while (( $# > 0 )); do
    if fibu_ist_geheimnis "$1"; then
      fibu_geheimnis_schreiben "$1" "$2"
      printf -v "$1" '%s' "$2"
      # shellcheck disable=SC2163 # Name in $1; -n nimmt nur das Export-Attribut
      export -n "$1"
    else
      offen+=("$1" "$2")
      export "$1=$2"
    fi
    shift 2
  done
  (( ${#offen[@]} == 0 )) || set_env "${offen[@]}"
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
    FIBU_PORTAL_SERVICE_TOKEN) printf 'portal-dienst-token' ;;
    FIBU_PORTAL_SERVICE_TOKEN_NEXT) printf 'portal-dienst-token-neu' ;;
    FIBU_PORTAL_ACTOR_PRIVATE_KEY) printf 'portal-akteur-privat' ;;
    FIBU_PORTAL_ACTOR_PRIVATE_KEY_NEXT) printf 'portal-akteur-privat-neu' ;;
    *) return 1 ;;
  esac
}

fibu_ist_geheimnis() { fibu_geheimnis_datei "${1:-}" >/dev/null; }

fibu_geheimnis_pfad() { printf '%s/%s' "$FIBU_SECRETS_DIR" "$(fibu_geheimnis_datei "$1")"; }

# Wie fibu_set, ohne eine Zeile oder Datei fuer einen Wert anzufassen, den es
# nicht gibt.
fibu_leeren() {
  [[ -n "$(get_env "$1")" || -n "${!1:-}" ]] || \
    { fibu_ist_geheimnis "$1" && [[ -e "$(fibu_geheimnis_pfad "$1")" ]]; } || return 0
  fibu_set "$1" ""
}

# Entfernt den Altstand KEY= aus der .env, wenn es ihn gibt.
fibu_env_zeile_entfernen() {
  [[ -f "$ENVFILE" ]] || return 0
  env_einlesen || die "$ENVFILE konnte nicht gelesen werden; $1 ist dort nicht entfernt."
  [[ ! -v _ENV_WERTE["$1"] ]] || env_entfernen "$1"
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

# Zugangswerte vollstaendig in der Ablage und in der Shell.
fibu_zugang_laden() {
  fibu_geheimnisse_laden
  fibu_altstand_uebernehmen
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
# docker-compose.fibu-anbindung.yml; external braucht nur die der Konsole:
# konsole.* fuer app und worker, portal.* fuer das Mandantenportal.
fibu_laufzeit_eintraege() {
  local mode="$1" name
  printf 'konsole.dienst-token %s geheimnis:FIBU_SERVICE_TOKEN\n' "$FIBU_UID_KONSOLE"
  printf 'konsole.akteur-schluessel %s geheimnis:FIBU_ACTOR_PRIVATE_KEY\n' "$FIBU_UID_KONSOLE"
  printf 'portal.dienst-token %s geheimnis:FIBU_PORTAL_SERVICE_TOKEN\n' "$FIBU_UID_KONSOLE"
  printf 'portal.akteur-schluessel %s geheimnis:FIBU_PORTAL_ACTOR_PRIVATE_KEY\n' "$FIBU_UID_KONSOLE"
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
  local mode="$1" name art
  tcms_valid_token "${FIBU_SERVICE_TOKEN:-}" || \
    die "FIBU_SERVICE_TOKEN fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup $mode."
  tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}" || \
    die "FIBU_ACTOR_PRIVATE_KEY fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup $mode."
  # Der Zugang des Portals entsteht erst mit doctor --fix, deploy oder update;
  # ohne ihn startet nur das Portal nicht (leere Datei).
  [[ -z "${FIBU_PORTAL_SERVICE_TOKEN:-}" ]] || tcms_valid_token "$FIBU_PORTAL_SERVICE_TOKEN" || \
    die "FIBU_PORTAL_SERVICE_TOKEN ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik doctor."
  [[ -z "${FIBU_PORTAL_ACTOR_PRIVATE_KEY:-}" ]] || tcms_valid_private_key "$FIBU_PORTAL_ACTOR_PRIVATE_KEY" || \
    die "FIBU_PORTAL_ACTOR_PRIVATE_KEY ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik doctor."
  [[ "$mode" == "managed" ]] || return 0
  fibu_assert_db_passwords
  for art in token key; do
    name="$(dienst_listenname fibu "$art")"
    [[ "$(dienst_liste_form fibu "$art" "${!name:-}")" =~ ^(neu|alt)$ ]] || \
      die "$name fehlt oder ist ungueltig ($FIBU_SECRETS_DIR) - ./taxtronik fibu setup managed."
  done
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
# external: nur die Konsole). Eine Stand-Datei (Fingerabdruck aus Namen,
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

# Kennung dieses Aufrufs der CLI, gleich in allen seinen Subshells.
_FIBU_LAUF="$$-${EPOCHREALTIME//[!0-9]/}"

# Setzt FIBU_LESEDIENST_STAND (an/aus) fuer Compose und meldet den Stand einmal je Lauf.
# Jeder Compose-Aufruf laeuft in einer Subshell; was schon gemeldet ist, steht deshalb in
# einer Datei neben der Ablage. Laesst sie sich nicht schreiben, kommt die Meldung mehrfach.
fibu_lesedienst_setzen() {
  local stand gemeldet="$FIBU_SECRETS_DIR.lesedienst-gemeldet"
  stand="$(fibu_lesedienst_stand)"
  if [[ "$stand" == "an" ]]; then
    export FIBU_LESEDIENST_STAND=an
  else
    export FIBU_LESEDIENST_STAND=aus
  fi
  [[ "$(cat -- "$gemeldet" 2>/dev/null || true)" != "$_FIBU_LAUF $stand" ]] || return 0
  { printf '%s\n' "$_FIBU_LAUF $stand" >"$gemeldet"; } 2>/dev/null || true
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
# Ein vorhandener Wert ausserhalb des URL-sicheren Musters bricht ab, bevor
# Compose laeuft (keine stille Rotation).
fibu_ensure_db_passwords() {
  local key
  for key in "${FIBU_DB_PASSWORT_SCHLUESSEL[@]}"; do
    [[ -z "${!key:-}" ]] || fibu_valid_db_password "${!key}" || \
      die "$key hat kein gueltiges Format (32-256 Zeichen aus A-Z a-z 0-9 - _); es wird nicht ersetzt. Neuen Wert setzen: docs/operations/secret-rotation.md, Abschnitt fibu."
  done
  dienst_ensure_db_passwords fibu
}

# Dienst-Token und Schluesselpaar der Kanzlei fuer managed: erzeugen, wenn sie
# fehlen; vorhandene muessen zueinander passen (keine stille Reparatur). Der
# Zugang des Portals kommt danach in dieselben Listen.
fibu_ensure_managed_credentials() {
  local private="${FIBU_ACTOR_PRIVATE_KEY:-}" kid="${FIBU_ACTOR_KEY_ID:-}" keys="${FIBU_ACTOR_PUBLIC_KEYS:-}" public
  dienst_ensure_token fibu
  if [[ -z "$private" ]]; then
    [[ -z "$keys" && -z "$kid" ]] || die "FIBU_ACTOR_PRIVATE_KEY fehlt, kid/oeffentliche Schluessel sind gesetzt: Konfiguration klaeren (./taxtronik doctor) $FIBU_ZUGANG_NEU."
  elif [[ -z "$keys" && -z "$kid" ]]; then
    # Abbruch zwischen den beiden Schreibschritten unten: Der oeffentliche
    # Schluessel ist noch nirgends hinterlegt, das Paar entsteht neu.
    warn "Unvollstaendig angelegter Akteursschluessel fuer fibu wird ersetzt."
    private=""
  fi
  if [[ -z "$private" ]]; then
    dienst_keypair_anlegen fibu
    dienst_eintraege_setzen fibu key kanzlei "${_TCMS_GEN_KID}=${_TCMS_GEN_PUBLIC}"
  elif [[ -z "$keys" ]]; then
    tcms_valid_kid "$kid" || die "FIBU_ACTOR_KEY_ID ist ungueltig: korrigieren $FIBU_ZUGANG_NEU."
    public="$(tcms_public_key_for_private "$private")" || die "FIBU_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel: korrigieren $FIBU_ZUGANG_NEU."
    dienst_eintraege_setzen fibu key kanzlei "${kid}=${public}"
  fi
  dienst_portal_sichern fibu
  dienst_listen_angleichen fibu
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

fibu_ensure_geheimnisse() {
  fibu_ensure_db_passwords
  fibu_ensure_managed_credentials
  fibu_ensure_siegel_ring
}

fibu_set_images_from_state() { dienst_set_images_from_state fibu; }

# Den Zeitstempel der Tagessiegel holt die Konsole mit der TSA aus ihren
# Einstellungen (E13, Worker-Job fibu-zeitstempel); fibu-worker braucht weder
# Adresse noch Vertrauensanker eines Zeitstempeldienstes.
fibu_configure_managed() {
  # Zuerst der Ring (bricht bei vorhandener Datenbank ohne Ring ab, bevor
  # etwas anderes geschrieben ist).
  fibu_zugang_laden
  fibu_ensure_siegel_ring
  dienst_images_festlegen fibu
  fibu_ensure_db_passwords
  fibu_ensure_managed_credentials
  dienst_managed_eintragen fibu
}

fibu_external_keypair_anlegen() {
  if tcms_valid_private_key "${FIBU_ACTOR_PRIVATE_KEY:-}"; then
    ! tcms_valid_kid "${FIBU_ACTOR_KEY_ID:-}" || return 0
    warn "FIBU_ACTOR_KEY_ID fehlt oder ist ungueltig; das Schluesselpaar wird ersetzt. Ein beim externen fibu schon hinterlegter oeffentlicher Schluessel gilt nicht mehr."
  fi
  dienst_keypair_anlegen fibu
}

fibu_assert_external_keypair() { dienst_assert_external_keypair fibu "Ablage $FIBU_SECRETS_DIR aus der Sicherung"; }

# deploy/update (prepare_env_interactive).
configure_fibu_for_env() { dienst_configure_for_env fibu; }

# ---------------------------------------------------------------------------
# Container-Lebenszyklus (managed)
# ---------------------------------------------------------------------------
# Hinweis zum fehlenden Image im Source-Kanal. Alle drei baut das
# fibu-Dockerfile.
fibu_bauhinweis() {
  printf 'Im fibu-Checkout bauen: docker build --target %s --build-arg FIBU_VERSION=%s -t %s . (docs/operations/fibu-betrieb.md, Abschnitt 3).' \
    "$1" "$FIBU_VERSION" "$2"
}

# Ein nach einem Absturz wieder anlaufender Server gilt dem Healthcheck noch
# einige Sekunden als gesund, nimmt aber keine Verbindung an: selbst abfragen.
fibu_db_antwortet() { _FIBU_DB_MELDUNG="$(fibu_db_query 'SELECT 1' postgres 2>&1 >/dev/null)"; }

fibu_wait_db_healthy() {
  _FIBU_DB_MELDUNG=""
  container_abwarten "$FIBU_DB_CONTAINER" fibu_db_antwortet || \
    die "fibu-db nach 120 s nicht bereit (Healthcheck: ${_CONTAINER_ZUSTAND:-fehlt}). $_FIBU_DB_MELDUNG"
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

fibu_restart_api() { dienst_restart_service fibu fibu-api; }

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
    dienst_diagnose fibu fibu-worker
    return 1
  fi
}

# Scheitert fibu-api, bleibt der laufende fibu-worker unangetastet, statt auf
# eine Version zu wechseln, die gerade scheitert (anders im Rueckfall).
fibu_dienste_starten() { fibu_restart_api && fibu_restart_worker; }

# Rueckfall: immer beide. Scheiterte nur fibu-api, arbeitete sonst der neue
# fibu-worker weiter, wegen dem der Rueckfall vielleicht noetig wurde. Je eine
# Subshell, weil der Compose-Wrapper mit `die` enden kann.
fibu_beide_neu_starten() {
  local fehler=""
  ( fibu_restart_api ) || fehler="fibu-api"
  ( fibu_restart_worker ) || fehler+="${fehler:+ und }fibu-worker"
  [[ -z "$fehler" ]] || { warn "Mit fibu ${FIBU_VERSION:-(ohne Version)} nicht gestartet: $fehler (Diagnose oben, ohne Werte)."; return 1; }
}

fibu_restart_services_with() { dienst_mit_images fibu fibu_beide_neu_starten "$@"; }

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
  dienst_db_starten fibu
}

# Datenbank -> Migration. Den offenen Restore weist fibu_backup_before_migration
# ab.
fibu_migrieren() {
  fibu_db_starten
  fibu_backup_before_migration
  run_fibu_migrate
}

# Fehler vor dem Dienstwechsel lassen die laufenden fibu-Dienste unveraendert.
start_fibu_services() {
  fibu_managed || return 0
  fibu_migrieren
  fibu_restart_api || die "fibu-api wurde nicht healthy (Diagnose oben, ohne Werte)."
  fibu_restart_worker || die "fibu-worker wurde nicht healthy (Diagnose oben, ohne Werte)."
}

# Auch das Material unter FIBU_SECRETS_DIR bleibt immer erhalten.
fibu_remove_containers() {
  ( fibu_compose_reste_aufraeumen ) || true
  dienst_remove_containers fibu
}

# ---------------------------------------------------------------------------
# Rotation von Dienst-Token und Akteursschluessel (Ablauf: dienst.sh)
# ---------------------------------------------------------------------------
# fibu_sperren gilt bis zum Prozessende, auch waehrend der Wartezeit.
fibu_rotation_wait() { tcms_wait_until "$1"; }

cmd_fibu_rotate() {
  local kind="$1" _ROTIERT_FUER
  shift
  dienst_aufrufer_option "$@"
  fibu_load_env
  dienst_rotieren fibu "$kind" "Rotation verweigert." "$_ROTIERT_FUER"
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
  if dienst_container_laeuft "$FIBU_WORKER_CONTAINER"; then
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
  if fibu_managed && dienst_container_laeuft "$FIBU_WORKER_CONTAINER"; then
    fibu_restart_worker || die "fibu-worker mit dem neuen Material nicht healthy (Diagnose oben)."
  fi
}

# ---------------------------------------------------------------------------
# Lage der Datenbank (live, nur lesend als Superuser im Container: RLS gilt
# fuer Superuser nicht)
# ---------------------------------------------------------------------------
# $2: Datenbank (Standard fibu).
fibu_db_query() { dienst_db_query fibu "$@"; }

# t: Migrationen sind gelaufen, f: kein Schema. rc != 0: Datenbank fehlt oder
# nimmt keine Verbindung an.
fibu_schema_vorhanden() {
  fibu_db_query "SELECT to_regclass('public._prisma_migrations') IS NOT NULL"
}

FIBU_KEIN_ZUGRIFF="Der Server antwortet, die Datenbank fibu aber nicht (voller Datentraeger, Verbindungsgrenze, gesperrt). Das belegt keinen Schaden: zuerst die Ursache beheben (docs/operations/fibu-betrieb.md, Abschnitt 11)."

fibu_db_bestand() { dienst_db_bestand fibu; }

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
    unlesbar) die "$1 $FIBU_KEIN_ZUGRIFF" ;;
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
run_backup_fibu() { dienst_run_backup fibu "$1"; }

# Reste hart abgebrochener Laeufe belegen Platz; ein laufender haelt die Sperre.
fibu_dump_reste_loeschen() {
  [[ ! -d "$1" ]] || find "$1/" -mindepth 1 -maxdepth 1 -type d -name '.fibu-db-????????' -exec rm -r -- {} +
}

fibu_publish_dump() {
  fibu_dump_reste_loeschen "$1" || return 1
  dienst_publish_dump fibu "$1" "$2"
}

upload_fibu_backup() { dienst_upload_backup fibu "$1"; }

# Beleg fuer einen Host mit nur Full-Backups: Er hat weder Stempel noch lesbaren
# Dump, die Buecher stecken im verschluesselten Archiv. Kein Stempel, denn der
# behauptet eine frische Sicherung. Ein Dump entsteht nur aus einer Datenbank mit
# Schema (fibu_prepare_db_for_backup). $1: Nutzlast, $2: Full-Backup.
fibu_full_backup_belegen() {
  compgen -G "$1/database/fibu-db-*.dump" >/dev/null || return 0
  datei_ersetzen "$FIBU_SECRETS_DIR/full-backup-beleg" "$2"$'\n' || \
    warn "Beleg fuer den fibu-Dump im Full-Backup nicht festgehalten ($FIBU_SECRETS_DIR/full-backup-beleg)."
}

fibu_weiterer_beleg() {
  local datei="$FIBU_SECRETS_DIR/full-backup-beleg"
  [[ -e "$datei" || -L "$datei" ]] || return 1
  printf 'fibu-Dump im Full-Backup %s, Beleg %s' "$(head -n1 -- "$datei" 2>/dev/null || true)" "$datei"
}

# Auch ein Volume unter anderem Namen belegt fruehere Daten (weitere Belege:
# dienst_sicherungsbeleg).
fibu_assert_erster_start() {
  fibu_database_volume_exists || true
  [[ -z "$_FIBU_DATEN_UNKLAR" ]] || die "Die fibu-Datenbank ist leer oder fehlt. $_FIBU_DATEN_UNKLAR"
  dienst_assert_erster_start fibu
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
  dienst_backup_stamp_write fibu "$_FIBU_BACKUP_FILE" || warn "Zeitpunkt der fibu-Sicherung nicht festgehalten ($FIBU_BACKUP_STAMP)."
  return "$rc"
}

# Zeitplan wie beim Tax-CMS: Der Worker der Konsole erreicht
# die fibu-Datenbank absichtlich nicht; die CLI plant den taeglichen Lauf als
# Host-Cron (01:45 Host-Zeit, nach Haupt- und TCMS-Dump). Abschalten nur
# ausdruecklich: FIBU_BACKUP_SCHEDULE=off.

fibu_backup_keep() { dienst_backup_keep fibu; }
fibu_backup_cron_line() { dienst_backup_cron_line fibu "$@"; }
fibu_backup_schedule_install() { dienst_backup_schedule_install fibu; }
fibu_ensure_backup_schedule() { dienst_ensure_backup_schedule fibu; }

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
    dest="$(resolve_backup_host_dir)/fibu-zeitplan"
    if ! { mkdir -p "$dest" && chmod 0700 "$dest"; }; then
      die "Verzeichnis des Zeitplans nicht anlegbar: $dest"
    fi
  fi
  _FIBU_BACKUP_FILE=""
  backup_fibu_with_upload "$dest" "$keep" || die "fibu-Backup fehlgeschlagen (Ursache oben)."
  info "fibu-Backup fertig: ${_FIBU_BACKUP_FILE:-kein Dump (Grund oben)}"
  info "Hinweis: Der Dump enthaelt keine Schluessel. Siegel sind nur mit dem Schluesselring pruefbar; er liegt in $FIBU_SECRETS_DIR und gehoert ins Full-Backup (./taxtronik backup-full) bzw. in den Tresor."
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

fibu_restore_offen() { dienst_restore_offen fibu; }

# Aufruf: <phase> <begonnen> <dump> <sicherung des bisherigen Stands>
fibu_restore_merker_schreiben() {
  dienst_restore_merker_schreiben fibu "phase=$1" "begonnen=$2" "quelle=$3" "vorab=$4" || return 1
  # Ab jetzt findet `docker start` keine Verbindung mehr vor. In einer Subshell:
  # Die Umleitung gaelte bei einem Abbruch auch fuer die Hinweise im Trap.
  ( fibu_laufzeit_bereitstellen managed >/dev/null ) || exit 1
}

# Einstieg fuer alles, was fibu in Betrieb nimmt, umstellt oder sichert: allein
# (fibu_sperren) und ohne offenen Merker. $1: Folge.
fibu_assert_kein_offener_restore() {
  fibu_sperren
  ! fibu_restore_offen || dienst_restore_offen_abbruch fibu "$1"
}

# Weitere Optionen von `fibu restore`; rc 1: unbekannt.
fibu_restore_option() {
  case "$1" in
    --confirm-siegel-unpruefbar)
      [[ $# -ge 2 && "$2" == "$FIBU_NEUER_RING_WORT" ]] || \
        die "--confirm-siegel-unpruefbar verlangt $FIBU_NEUER_RING_WORT und gilt nur, wenn der Ring des Sicherungszeitpunkts endgueltig verloren ist."
      FIBU_RESTORE_SIEGEL_UNPRUEFBAR=1 ;;
    --confirm-ohne-sicherung)
      [[ $# -ge 2 && "$2" == "$FIBU_RESTORE_OHNE_SICHERUNG_WORT" ]] || \
        die "--confirm-ohne-sicherung verlangt $FIBU_RESTORE_OHNE_SICHERUNG_WORT und gilt nur, wenn die fibu-Datenbank so beschaedigt ist, dass pg_dump sie nicht sichern kann."
      FIBU_RESTORE_OHNE_SICHERUNG=1 ;;
    *) return 1 ;;
  esac
}

# Das Programm im Container ueberlebt die abgebrochene docker-CLI: Erst endet
# seine Sitzung, sonst legte es die Datenbank nach dem Loeschen noch an.
fibu_restore_neue_loeschen() {
  printf "SELECT pg_terminate_backend(pid, 10000) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query LIKE '%%%s%%';\nDROP DATABASE IF EXISTS %s WITH (FORCE);\n" \
    "$FIBU_RESTORE_DB" "$FIBU_RESTORE_DB" | dienst_db_psql fibu >/dev/null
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
  if [[ "$FIBU_RESTORE_PHASE" == "einspielen" && "$FIBU_RESTORE_BESTAND" =~ ^(schema|unlesbar)$ ]] && (( FIBU_RESTORE_OFFEN == 0 )); then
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
      ! dienst_container_laeuft "$container" || laufend+=("$container")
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

fibu_restore_einspielen() {
  dienst_restore_db_anlegen fibu || die "Neue Datenbank $FIBU_RESTORE_DB konnte nicht angelegt werden."
  dienst_restore_dump_laden fibu "$1" || die "pg_restore fehlgeschlagen."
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
  FIBU_RESTORE_SIEGEL_UNPRUEFBAR=0; FIBU_RESTORE_OHNE_SICHERUNG=0
  FIBU_RESTORE_PHASE=vorbereiten; FIBU_RESTORE_SIGNAL=""; FIBU_RESTORE_BESTAND=""; FIBU_RESTORE_OFFEN=0; FIBU_RESTORE_ALT=""
  dienst_validate_restore_args fibu "$@"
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
  dienst_restore_release_bereitstellen fibu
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
  # Inhalt vor dem Merker pruefen: Ein leerer oder fremder Dump sperrt nichts.
  inhalt="$(docker exec -i "$FIBU_DB_CONTAINER" pg_restore --list <"$file")" || \
    die "Kein lesbares pg_dump-Archiv: $file."
  for tabelle in _prisma_migrations fibu_journal_entry; do
    tcms_dump_nennt_tabelle "$inhalt" "public $tabelle" || \
      die "Der Dump enthaelt keine fibu-Datenbank (Tabelle $tabelle fehlt): $file."
  done
  FIBU_RESTORE_BESTAND="$(fibu_db_bestand)" || die "Datenbankserver fibu-db nicht abfragbar."

  zeit="$(date -u +'%Y%m%dt%H%M%S')"
  begonnen="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  if fibu_restore_offen; then
    # Wiederholung: Der Merker nennt weiter den Stand vor dem ersten Versuch.
    FIBU_RESTORE_OFFEN=1
    begonnen="$(dienst_restore_merker_wert fibu begonnen)"
    vorab="$(dienst_restore_merker_wert fibu vorab)"
  elif [[ "$FIBU_RESTORE_BESTAND" != "schema" && "$FIBU_RESTORE_BESTAND" != "unlesbar" ]]; then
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

  dienst_sync_roles_from_env fibu || die "fibu-Rollen konnten nicht angeglichen werden."
  FIBU_RESTORE_PHASE=einspielen
  fibu_restore_einspielen "$file"
  fibu_restore_pruefen
  fibu_restore_merker_schreiben pruefen "$begonnen" "$file" "$vorab" || die "Merker $FIBU_RESTORE_STATE nicht schreibbar."
  # Ein Start von Hand (docker start, ./taxtronik compose) kennt die Sperre nicht.
  # Erst hinter dem Merker pruefen: Danach startet keiner mehr mit Verbindung.
  for container in "$FIBU_WORKER_CONTAINER" "$FIBU_API_CONTAINER"; do
    dienst_container_laeuft "$container" || continue
    fibu_restore_dienste_stoppen
    die "$container wurde waehrend des Restores gestartet. Kein Tausch, damit keine Buchung seit der Sicherung verlorengeht."
  done
  FIBU_RESTORE_PHASE=tauschen
  dienst_restore_tauschen fibu "$FIBU_RESTORE_ALT" || die "Datenbanken konnten nicht getauscht werden."
  FIBU_RESTORE_PHASE=eingesetzt

  info "Datenbank eingesetzt; bis zum Abschluss der Pruefung bleibt fibu gesperrt (Merker $FIBU_RESTORE_STATE${vorab:+, Stand vor der Wiederherstellung: $vorab})."
  run_fibu_migrate
  fibu_siegel_lage || die "Siegel der wiederhergestellten Datenbank nicht abfragbar."
  # Ab hier gilt der neue Stand. Erst danach startet fibu-api (Kopf oben).
  rm -f -- "$FIBU_RESTORE_STATE" || die "Merker $FIBU_RESTORE_STATE nicht entfernbar."
  fibu_restart_api || die "fibu-api ist nicht healthy (Diagnose oben, ohne Werte); fibu-worker bleibt gestoppt."
  dienst_restore_alte_loeschen fibu || warn "Bisherige Datenbank fibu_vor_restore_* nicht geloescht (doctor nennt sie)."
  fibu_restart_worker || die "fibu-worker ist nicht healthy (Diagnose oben)."
  trap - EXIT HUP INT TERM
  info "fibu-Restore fertig: Datenbank aus $file, Rollen aus .env, Migrationsschritt erfolgreich, Schluessel-IDs der Siegel (${_FIBU_SIEGEL_IDS_DB:-noch keine Siegel}; nicht im Ring: ${_FIBU_SIEGEL_FEHLENDE_IDS:-keine})."
  info "Pruefkette jetzt fachlich pruefen (docs/operations/fibu-betrieb.md, Abschnitt 7)."
}

# ---------------------------------------------------------------------------
# doctor (aufgerufen von scripts/ops/doctor.sh)
# ---------------------------------------------------------------------------

_doctor_fibu_db_passwort() {
  if [[ -n "${!1:-}" ]] && ! fibu_valid_db_password "${!1}"; then
    # Der Compose-Wrapper baut daraus keine Verbindung (fail closed).
    _doctor_zeile FEHLT "$1" "kein gueltiges Format (32-256 Zeichen aus A-Z a-z 0-9 - _); fibu startet so nicht"
  else
    _dr_secret "$1" 24
  fi
}

# Material: Vorhandensein, Format und Zusammenhang, nie ein Inhalt.
_doctor_fibu_material() {
  local name problem ids key
  for key in $(compgen -e); do
    [[ "$key" == FIBU_MATERIAL_* && -n "$(get_env "$key")" ]] || continue
    _doctor_zeile "WARN" "$key" "steht in .env; Material gehoert nach $FIBU_SECRETS_DIR (./taxtronik fibu material), der Wert wird ignoriert"
  done
  if [[ -L "$FIBU_SECRETS_DIR" || ( -e "$FIBU_SECRETS_DIR" && ! -d "$FIBU_SECRETS_DIR" ) ]]; then
    _doctor_zeile "FEHLT" "FIBU_GEHEIM" "$FIBU_SECRETS_DIR ist kein Verzeichnis (Symlink?)"
    return 0
  fi
  if [[ -d "$FIBU_SECRETS_DIR" && "$(fibu_file_mode "$FIBU_SECRETS_DIR")" != "700" ]]; then
    _doctor_zeile "WARN" "FIBU_GEHEIM" "$FIBU_SECRETS_DIR ist nicht 0700 (die CLI haertet beim naechsten Aufruf)"
  fi
  for name in "${FIBU_MATERIALIEN[@]}"; do
    if ! fibu_material_vorhanden "$name"; then
      if fibu_material_pflicht "$name"; then
        _doctor_zeile "FEHLT" "$(fibu_material_zeile "$name")" "fehlt -> ./taxtronik fibu setup managed bzw. ./taxtronik fibu material $name <datei>"
      fi
      continue
    fi
    problem="$(fibu_material_problem "$name" "$(fibu_material_pfad "$name")")"
    if [[ -n "$problem" ]]; then
      _doctor_zeile "FEHLT" "$(fibu_material_zeile "$name")" "$problem"
    elif [[ "$name" == "siegel-schluesselring" ]]; then
      ids="$(fibu_siegel_ring_ids)"
      _doctor_zeile "OK" "FIBU_SIEGEL_RING" "aktiv $(head -n1 <<<"$ids"); $(tr ',' '\n' <<<"$(sed -n 2p <<<"$ids")" | grep -c .) Schluessel"
    else
      _doctor_zeile "OK" "$(fibu_material_zeile "$name")" "vorhanden ($(fibu_material_kennung "$name"))"
    fi
  done
  if [[ -n "${FIBU_SHOP_FEED_URL:-}" ]]; then
    if ! fibu_valid_shop_url "$FIBU_SHOP_FEED_URL"; then
      _doctor_zeile "FEHLT" "FIBU_SHOP_FEED_URL" "nur https://host[:port] ohne Pfad"
    fi
    for name in shop-client-cert shop-client-key shop-hmac-keys; do
      fibu_material_vorhanden "$name" || \
        _doctor_zeile "FEHLT" "$(fibu_material_zeile "$name")" "FIBU_SHOP_FEED_URL gesetzt, Material fehlt -> ./taxtronik fibu material $name <datei>"
    done
  else
    for name in shop-client-cert shop-client-key shop-server-ca shop-hmac-keys; do
      fibu_material_vorhanden "$name" || continue
      _doctor_zeile "WARN" "$(fibu_material_zeile "$name")" "hinterlegt, aber FIBU_SHOP_FEED_URL fehlt; der Worker plant keinen Shop-Abruf"
      break
    done
  fi
}

# KI-Lesedienst: wirksamer Stand und Grund, nie ein Wert der Zugangsdatei.
_doctor_fibu_lesedienst() {
  local stand
  stand="$(fibu_lesedienst_stand)"
  if [[ "$stand" == "an" ]]; then
    _doctor_zeile "OK" "FIBU_LESEDIENST" "an (AWS Bedrock, Region ${FIBU_BEDROCK_REGION:-eu-central-1}, Modell $FIBU_BEDROCK_MODELL)"
  elif [[ "${FIBU_LESEDIENST:-}" == "an" ]]; then
    _doctor_zeile "FEHLT" "FIBU_LESEDIENST" "an verlangt, bleibt aber aus: ${stand#aus }"
  elif fibu_material_vorhanden bedrock-zugang || [[ -n "${FIBU_BEDROCK_MODELL:-}" ]]; then
    _doctor_zeile "WARN" "FIBU_LESEDIENST" "aus: ${stand#aus }"
  else
    _doctor_zeile "OK" "FIBU_LESEDIENST" "aus (nicht eingerichtet)"
  fi
}

# Datenbank fibu: vorhanden, zugaenglich, mit Schema? Der Healthcheck von fibu-db
# (pg_isready) sieht davon nichts. rc 1: Die Lage der Siegel ist nicht pruefbar.
_doctor_fibu_datenbank() {
  local bestand reste rat="$FIBU_RESTORE_HINWEIS" erst="vor dem ersten Start: ./taxtronik deploy, sonst: $FIBU_RESTORE_HINWEIS"
  bestand="$(fibu_db_bestand 2>/dev/null)" || bestand=""
  reste="$(fibu_db_query "SELECT coalesce(string_agg(datname, ' ' ORDER BY datname), '') FROM pg_database WHERE datname ~ '^fibu_(restore_neu|vor_restore_|ungesichert_)'" postgres 2>/dev/null || true)"
  [[ -z "$reste" ]] || \
    _doctor_zeile "WARN" "FIBU_DATENBANK_REST" "aus einer Wiederherstellung uebrig: $reste (pruefen und loeschen, docs/operations/fibu-betrieb.md, Abschnitt 7)"
  # Liegen Daten unter anderem Namen, sind weder deploy noch Restore richtig;
  # dieselbe Auskunft wie fibu_assert_erster_start.
  if [[ "$bestand" == fehlt || "$bestand" == leer || "$bestand" == fremd ]]; then
    fibu_database_volume_exists || true
    [[ -z "$_FIBU_DATEN_UNKLAR" ]] || { rat="$_FIBU_DATEN_UNKLAR"; erst="$rat"; }
  fi
  case "$bestand" in
    schema) _doctor_zeile "OK" "FIBU_DATENBANK" "vorhanden, mit Schema"; return 0 ;;
    fehlt) _doctor_zeile "FEHLT" "FIBU_DATENBANK" "Datenbank fibu fehlt. $rat" ;;
    leer) _doctor_zeile "FEHLT" "FIBU_DATENBANK" "Datenbank fibu ist ohne Tabellen; $erst" ;;
    fremd) _doctor_zeile "FEHLT" "FIBU_DATENBANK" "Datenbank fibu ist ohne fibu-Schema. $rat" ;;
    unlesbar) _doctor_zeile "FEHLT" "FIBU_DATENBANK" "$FIBU_KEIN_ZUGRIFF Meldung: $(fibu_schema_vorhanden 2>&1 >/dev/null | tail -n1)" ;;
    *) _doctor_zeile "WARN" "FIBU_DATENBANK" "Datenbankserver nicht abfragbar" ;;
  esac
  return 1
}

# Laeuft fibu-db nicht, ist offen, ob das eigene Volume leer ist: Daten unter
# anderem Projektnamen sind neben ihm nur ein Hinweis, ohne es ein Fehler.
_doctor_fibu_volume() {
  local status=WARN rc=0
  fibu_database_volume_exists || rc=$?
  (( rc < 2 )) || status=FEHLT
  [[ -z "$_FIBU_DATEN_UNKLAR" ]] || _doctor_zeile "$status" "FIBU_VOLUME" "$_FIBU_DATEN_UNKLAR"
}

_doctor_fibu_live() {
  local status networks rc=0
  if _doctor_nur_konfiguration; then return 0; fi
  command -v docker >/dev/null 2>&1 || return 0
  if ! _doctor_dienst_container fibu; then
    _doctor_fibu_volume
    return 0
  fi
  # fibu-worker: Laufzustand und Neustarts der restart-Policy, dazu das
  # Lebenszeichen (Healthcheck von Compose, E3).
  status="$(fibu_worker_zustand)"
  if [[ "$status" =~ ^running\ 0$ ]]; then
    _doctor_zeile "OK" "FIBU_worker" "laeuft (ohne Neustart)"
  elif [[ "$status" =~ ^running\ ([0-9]+)$ ]]; then
    _doctor_zeile "WARN" "FIBU_worker" "laeuft, aber ${BASH_REMATCH[1]} Neustarts seit dem Erzeugen; worker_start_fehler im Log pruefen (./taxtronik compose --profile fibu logs fibu-worker)"
  else
    _doctor_zeile "FEHLT" "FIBU_worker" "${status:-fehlt} (Startfehler enden mit Exit 1; Log: worker_start_fehler)"
  fi
  # Lebenszeichen nur fuer einen laufenden Worker; ohne Container gilt die
  # Zeile FIBU_worker oben.
  if [[ "$status" =~ ^running\  ]]; then
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}ohne{{end}}' "$FIBU_WORKER_CONTAINER" 2>/dev/null || true)"
    case "$status" in
      healthy) _doctor_zeile "OK" "FIBU_worker_leben" "Lebenszeichen aktuell" ;;
      starting) _doctor_zeile "WARN" "FIBU_worker_leben" "Healthcheck startet noch" ;;
      unhealthy) _doctor_zeile "FEHLT" "FIBU_worker_leben" "kein Lebenszeichen seit ueber 120 s; Log: worker_lebenszeichen_fehler (./taxtronik compose --profile fibu logs fibu-worker)" ;;
      ohne) _doctor_zeile "WARN" "FIBU_worker_leben" "Container ohne Healthcheck des Lebenszeichens; neu erzeugen: ./taxtronik compose --profile fibu up -d --force-recreate fibu-worker" ;;
      *) ;;
    esac
  fi
  networks="$(dienst_container_netze "$FIBU_API_CONTAINER")"
  [[ -z "$networks" || " $networks" != *" $FIBU_EGRESS_NETWORK "* ]] || \
    _doctor_zeile "FEHLT" "FIBU_NETZ_API" "fibu-api haengt im Ausgangsnetz"
  networks="$(dienst_container_netze "$FIBU_WORKER_CONTAINER")"
  [[ -z "$networks" || " $networks" != *" $FIBU_FRONTEND_NETWORK "* ]] || \
    _doctor_zeile "FEHLT" "FIBU_NETZ_WORKER" "fibu-worker haengt im Frontend-Netz der Konsole"
  if ! dienst_container_laeuft "$FIBU_DB_CONTAINER"; then
    _doctor_fibu_volume
    return 0
  fi
  _doctor_fibu_datenbank || return 0
  fibu_siegel_lage || rc=$?
  if (( rc == 2 )); then
    _doctor_zeile "FEHLT" "FIBU_SIEGEL" "Siegeltabellen fehlen in der Datenbank fibu (Migration unvollstaendig? ./taxtronik compose --profile fibu logs fibu-migrate)"
  elif (( rc != 0 )); then
    _doctor_zeile "WARN" "FIBU_SIEGEL" "Lage der Siegel nicht abfragbar"
  elif [[ -n "$_FIBU_SIEGEL_FEHLENDE_IDS" ]]; then
    _doctor_zeile "FEHLT" "FIBU_SIEGEL" "Schluessel-IDs $_FIBU_SIEGEL_FEHLENDE_IDS der Siegel fehlen im Ring; diese Siegel sind nicht pruefbar (Ring aus der Sicherung zuruecklegen)"
  elif (( _FIBU_SIEGEL_OHNE_STEMPEL > 0 )); then
    _doctor_zeile "WARN" "FIBU_ZEITSTEMPEL" "$_FIBU_SIEGEL_OHNE_STEMPEL Siegel ohne RFC-3161-Zeitstempel seit mehr als ${FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN} h (Job fibu-zeitstempel und TSA der Konsole pruefen, Abschnitt 10)"
  else
    _doctor_zeile "OK" "FIBU_SIEGEL" "Schluessel-IDs der Siegel im Ring; keine offenen Zeitstempel ueber ${FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN} h"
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
      _doctor_zeile "WARN" "$key" "steht als Wert in .env (Altstand); Zeile entfernen oder ./taxtronik fibu setup uebernimmt ihn"
    else
      _doctor_zeile "FEHLT" "$key" "steht als Wert in .env (Altstand) -> ./taxtronik fibu setup $mode uebernimmt ihn nach $FIBU_SECRETS_DIR"
    fi
  done
}

# Laufzeitdateien: Verzeichnis 0700 root; je Datei vorhanden, Eigentuemer =
# UID/GID des Dienstes, Modus 0400, Inhalt wie aus der Ablage (Vergleich ueber
# SHA-256, nie ein Wert in der Ausgabe); ueberzaehlige Eintraege WARN.
_doctor_fibu_laufzeit() {
  local mode="$1" zeilen kopf datei uid quelle ist soll n=0 fehler=0 name
  if _doctor_nur_konfiguration; then return 0; fi
  if ! fibu_laufzeit_direkt; then command -v docker >/dev/null 2>&1 || return 0; fi
  if [[ ! -d "$(dirname -- "$FIBU_LAUFZEIT_DIR")" ]]; then
    _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$FIBU_LAUFZEIT_DIR fehlt -> ./taxtronik fibu setup $mode (stellt die Dateien bereit)"
    return 0
  fi
  if ! zeilen="$( (fibu_laufzeit_ausfuehren "$FIBU_LAUFZEIT_LESE_SKRIPT" lesen) </dev/null 2>/dev/null)"; then
    _doctor_zeile "WARN" "FIBU_LAUFZEIT" "nicht pruefbar (Hilfscontainer bzw. Rechte)"
    return 0
  fi
  kopf="$(head -n1 <<<"$zeilen")"
  case "$kopf" in
    FEHLT|KEIN_VERZEICHNIS)
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$FIBU_LAUFZEIT_DIR fehlt oder ist kein Verzeichnis -> ./taxtronik fibu setup $mode"
      return 0 ;;
    "VERZEICHNIS 0 0 700") ;;
    *) _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "Verzeichnis muss root gehoeren und 0700 sein (ist ${kopf#VERZEICHNIS })"; fehler=1 ;;
  esac
  while read -r datei uid quelle; do
    n=$((n + 1))
    ist="$(awk -v d="$datei" '$1 == "DATEI" && $2 == d { $1 = ""; $2 = ""; sub(/^  /, ""); print; exit }' <<<"$zeilen")"
    soll="$(fibu_laufzeit_inhalt "$quelle" | sha256sum | cut -c1-64)"
    if [[ -z "$ist" ]]; then
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$datei fehlt (Docker legte beim Start ein Verzeichnis an) -> ./taxtronik fibu setup $mode"
    elif [[ "$ist" == "link" || "$ist" == "kein-file" ]]; then
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$datei ist keine regulaere Datei ($ist)"
    elif [[ "${ist% *}" != "$uid $uid 400" ]]; then
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$datei: Eigentuemer/Modus ${ist% *} statt $uid $uid 400 -> ./taxtronik fibu setup $mode"
    elif [[ "${ist##* }" != "$soll" && "$quelle" == url:* ]] && fibu_restore_offen; then
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$datei enthaelt trotz unvollstaendiger Wiederherstellung die Datenbankverbindung; fibu nicht von Hand starten. $FIBU_RESTORE_HINWEIS"
    elif [[ "${ist##* }" != "$soll" ]]; then
      _doctor_zeile "FEHLT" "FIBU_LAUFZEIT" "$datei ist veraltet (weicht von $FIBU_SECRETS_DIR ab) -> ./taxtronik fibu setup $mode stellt die Dateien neu bereit"
    else
      continue
    fi
    fehler=1
  done < <(fibu_laufzeit_eintraege "$mode")
  while read -r name; do
    [[ -n "$name" ]] || continue
    fibu_laufzeit_eintraege "$mode" | awk -v d="$name" '$1 == d { f = 1 } END { exit !f }' && continue
    _doctor_zeile "WARN" "FIBU_LAUFZEIT" "unerwarteter Eintrag $name in $FIBU_LAUFZEIT_DIR"
  done < <(awk '$1 == "DATEI" { print $2 }' <<<"$zeilen")
  (( fehler )) || _doctor_zeile "OK" "FIBU_LAUFZEIT" "$n Dateien, root 0700, je Datei UID des Dienstes und 0400, aktuell"
}

_doctor_fibu_vorab() {
  local status=WARN
  fibu_geheimnisse_laden nur-lesen
  _doctor_fibu_env_altstand "$1"
  if fibu_restore_offen; then
    [[ "$1" != "managed" ]] || status=FEHLT
    _doctor_zeile "$status" "FIBU_RESTORE" \
      "Wiederherstellung nicht abgeschlossen (begonnen $(dienst_restore_merker_wert fibu begonnen)); Start, deploy, update und Sicherung sind gesperrt. $FIBU_RESTORE_HINWEIS"
  fi
  [[ "$1" != "external" ]] || _doctor_fibu_laufzeit external
}

_doctor_fibu_managed() {
  _doctor_fibu_material
  _doctor_fibu_lesedienst
  # Den ersten Last-Good-Stand schreibt deploy zusammen mit den Image-Werten.
  _doctor_dienst_images fibu "$([[ -f "$STATE" ]] || printf 1)"
  _doctor_fibu_laufzeit managed
  _doctor_fibu_live
}

_doctor_fibu() { _doctor_dienst fibu; }

# ---------------------------------------------------------------------------
# Kommandos
# ---------------------------------------------------------------------------
cmd_fibu_setup() {
  local mode="" start=1 current _DIENST_SETUP_MODE=""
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
  dienst_assert_keine_rotation fibu "(./taxtronik fibu status)"
  current="$(fibu_deployment_mode)" || die "FIBU_DEPLOYMENT in .env ist ungueltig."
  if [[ -z "$mode" ]]; then
    dienst_setup_menu fibu "$current"
    mode="$_DIENST_SETUP_MODE"
  fi
  if [[ "$current" == "managed" || "$mode" == "managed" ]]; then fibu_sperren; fi
  # setup stellt die Laufzeitdateien beim naechsten Compose-Aufruf neu bereit
  # (auch wenn die Ablage unveraendert ist, etwa nach Aenderungen von Hand).
  rm -f -- "$FIBU_LAUFZEIT_STAND"
  dienst_setup fibu "$mode" "$current" "$start"
}

# Erwartet geladene .env (Dispatcher bzw. cmd_fibu_setup).
cmd_fibu_disable() {
  if fibu_managed; then fibu_sperren; fi
  dienst_abschalten fibu
  dienst_stilllegen fibu
  # Laufzeitdateien sind abgeleitet; die Ablage bleibt.
  fibu_laufzeit_entfernen || warn "fibu-Laufzeitdateien konnten nicht entfernt werden ($FIBU_LAUFZEIT_DIR)."
  info "fibu deaktiviert. Volume fibu-db-data, Datenbankpasswoerter und Material in $FIBU_SECRETS_DIR (Siegel-Schluesselring!) bleiben erhalten; Loeschen nur bewusst von Hand."
}

cmd_fibu_status() {
  local mode ids
  fibu_load_env
  mode="$(fibu_deployment_mode)" || { echo "FIBU_DEPLOYMENT: ungueltig"; return 1; }
  printf 'Modus            : %s\n' "$mode"
  case "$mode" in
    disabled) ;;
    external) dienst_status_external fibu ;;
    managed)
      dienst_status_zugang fibu
      printf 'Zeitstempel      : %s\n' 'Konsole (Job fibu-zeitstempel, TSA aus den Einstellungen)'
      printf 'Lesedienst       : %s\n' "$(fibu_lesedienst_stand)"
      if ids="$(fibu_siegel_ring_ids)"; then
        printf 'Siegel-Ring      : aktiv %s; IDs %s\n' "$(head -n1 <<<"$ids")" "$(sed -n 2p <<<"$ids")"
      else
        printf 'Siegel-Ring      : FEHLT oder ungueltig\n'
      fi
      dienst_status_container "$FIBU_DB_CONTAINER $FIBU_MIGRATE_CONTAINER $FIBU_API_CONTAINER $FIBU_WORKER_CONTAINER" \
        "$FIBU_BACKEND_NETWORK $FIBU_FRONTEND_NETWORK $FIBU_PORTAL_NETWORK $FIBU_EGRESS_NETWORK"
      dienst_status_vertrag fibu dienst_stand_verwaltet "$FIBU_API_CONTAINER"
      if dienst_container_laeuft "$FIBU_DB_CONTAINER" && fibu_siegel_lage; then
        printf 'Siegel           : Schluessel-IDs %s; nicht im Ring: %s; ohne Zeitstempel > %s h: %s\n' \
          "${_FIBU_SIEGEL_IDS_DB:-<keine>}" "${_FIBU_SIEGEL_FEHLENDE_IDS:-keine}" \
          "$FIBU_SIEGEL_OHNE_ZEITSTEMPEL_GRENZE_STUNDEN" "$_FIBU_SIEGEL_OHNE_STEMPEL"
      fi
      ;;
  esac
  if fibu_restore_offen; then
    printf 'Wiederherstellung: NICHT ABGESCHLOSSEN (Phase %s, begonnen %s, Dump %s, vorheriger Stand %s); ./taxtronik fibu restore wiederholen\n' \
      "$(dienst_restore_merker_wert fibu phase)" "$(dienst_restore_merker_wert fibu begonnen)" "$(dienst_restore_merker_wert fibu quelle)" "$(dienst_restore_merker_wert fibu vorab)"
  fi
  dienst_rotation_status fibu
}

cmd_fibu() {
  local sub="${1:-help}"
  shift || true
  case "$sub" in
    setup) cmd_fibu_setup "$@" ;;
    status) cmd_fibu_status ;;
    rotate-token) cmd_fibu_rotate token "$@" ;;
    rotate-key) cmd_fibu_rotate key "$@" ;;
    rotate-siegel) cmd_fibu_rotate_siegel "$@" ;;
    material) cmd_fibu_material "$@" ;;
    disable) fibu_load_env; cmd_fibu_disable ;;
    backup) cmd_fibu_backup "$@" ;;
    backup-schedule) dienst_cmd_backup_schedule fibu "$@" ;;
    restore) cmd_fibu_restore "$@" ;;
    help|-h|--help)
      cat <<'USAGE'
./taxtronik fibu setup [managed|external|disabled] [--no-start]
./taxtronik fibu status
./taxtronik fibu rotate-token     Dienst-Token mit Ueberlappung tauschen (managed)
./taxtronik fibu rotate-key       Akteursschluessel mit Ueberlappung tauschen (managed, >= 5 min)
                                  beide: --aufrufer kanzlei (Standard) oder --aufrufer portal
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
