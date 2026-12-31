#!/usr/bin/env bash
# =============================================================================
# Tax-CMS (TCMS) — Teil der Operator-CLI (./taxtronik).
#
# Besitzvertrag managed/external/disabled nach dem Muster der Signal-Engine,
# aber ohne deren Luecken (TCMS Stufe 2, docs/operations/tcms-betrieb.md):
# eigene interne Netze statt eines flachen Netzes, Images nur per Digest aus
# dem signierten Release-Stand, Rotation mit Ueberlappung.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten und traegt ihre Angaben in DIENST (dienst.sh) ein.
# =============================================================================

TCMS_MANAGED_URL="http://tcms-api:3200"
TCMS_DB_CONTAINER="taxtronik-tcms-db"
TCMS_MIGRATE_CONTAINER="taxtronik-tcms-migrate"
TCMS_API_CONTAINER="taxtronik-tcms-api"
TCMS_BACKEND_NETWORK="taxtronik-tcms-backend"
TCMS_FRONTEND_NETWORK="taxtronik-tcms-frontend"
TCMS_PORTAL_NETWORK="taxtronik-tcms-portal"
# Formate wie im TCMS-Vertrag (packages/contract/src/signatur.ts, ADR §3):
# privater Schluessel = PKCS#8-DER (Ed25519, 48 Byte) als kanonisches base64,
# oeffentlicher = SPKI-DER (44 Byte) als kanonisches base64 mit Padding; das
# letzte Datenzeichen traegt nur 4 Bit (kanonisch: untere 2 Bit null).
TCMS_PKCS8_PATTERN='^MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{43}$'
TCMS_SPKI_PATTERN='^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$'
TCMS_KID_PATTERN='^[A-Za-z0-9._-]{1,64}$'
# Dienst-Token wie die Konfigurationspruefung des Dienstes (apps/api,
# konfiguration.ts): 32-512 Zeichen, base64-Alphabet, kein Platzhalterwort,
# mindestens 8 verschiedene Zeichen.
TCMS_TOKEN_PATTERN='^[A-Za-z0-9._~+/-]{32,512}=*$'
TCMS_PLACEHOLDER_PATTERN='(ersetzen|replace|change.?me|platzhalter|placeholder|beispiel|example|dummy|secret|geheim|passwor|xxxx)'
# Code-Schluessel der Bestaetigungscodes (TCMS s8, Hinweis H5): Liste nach
# denselben Regeln wie die Dienst-Tokens (konfiguration.ts, geheimnisListe),
# kein Eintrag gleich einem Dienst-Token. Erzeugt werden 32 Zufallsbyte als
# base64url ohne Padding (43 Zeichen); der Dienst verwendet den Eintrag als
# Zeichenkette, nie dekodiert.
TCMS_CODE_KEY_GENERATED_PATTERN='^[A-Za-z0-9_-]{43}$'

# Angaben fuer den gemeinsamen Teil (dienst.sh nennt ihre Bedeutung).
DIENST+=(
  [tcms.name]="TCMS" [tcms.titel]="Tax-CMS" [tcms.pins]="infra/compose/tcms-release.env"
  [tcms.rollen]="api migrate" [tcms.prueffolge]="api migrate" [tcms.digests]="zwei"
  [tcms.image_werte]="TCMS_VERSION TCMS_API_DIGEST_SUFFIX TCMS_MIGRATE_DIGEST_SUFFIX"
  [tcms.images]="tcms-api/tcms-migrate"
  [tcms.dienste]="tcms-api" [tcms.last_good]="tcms-api" [tcms.rueckfall]="tcms_restart_api_with"
  [tcms.neu_ungesund]="Neuer tcms-api wurde nicht healthy; vorherigen Containerstand wiederherstellen."
  [tcms.rueckfall_ungesund]="Auch der vorherige tcms-api konnte nicht wiederhergestellt werden."
  [tcms.startsperre]="tcms_assert_start_erlaubt"
  [tcms.container]="$TCMS_API_CONTAINER $TCMS_MIGRATE_CONTAINER $TCMS_DB_CONTAINER"
  [tcms.netze]="$TCMS_FRONTEND_NETWORK $TCMS_PORTAL_NETWORK $TCMS_BACKEND_NETWORK" [tcms.stoppzeit]=30
  [tcms.url_form]="https://..." [tcms.url_regel]="eine HTTPS-URL ohne Zugangsdaten"
  [tcms.rotation]="Rotation" [tcms.zeitplan]="30 1 * * *"
  [tcms.rotation_schreibfehler]="Rotationszustand konnte nicht geschrieben werden; der bisherige Stand bleibt."
  [tcms.aufbewahrung]="lokal %s Sicherungen in %s/, Bucket 90 Tage"
  [tcms.stempel]="Sicherungsstempel des Tax-CMS" [tcms.neubeginn]="den Sicherungsstempel"
  [tcms.ohne_daten]="leer"
  [tcms.abhilfe_managed]="aus der Sicherung der .env zuruecklegen; verloren: Schluesselwerte leeren, dann ./taxtronik tcms setup managed"
  [tcms.abhilfe_external]="aus der Sicherung der .env zuruecklegen oder neues Paar (beim externen Tax-CMS hinterlegen): ./taxtronik tcms setup external"
  [tcms.arten_kanzlei]="KANZLEI+SYSTEM" [tcms.arten_portal]="MANDANT" [tcms.ablage]=".env"
  [tcms.staende_ohne_aufrufer]="f21b4e28e3a7105d442020d5b7cbd0263ebfe130ec0fe9f93fc9798458b2e2fe"
  [tcms.netz_verboten]="haengt im TCMS-Backend-Netz und erreicht die TCMS-Datenbank"
)

# ---------------------------------------------------------------------------
# Besitzvertrag
# ---------------------------------------------------------------------------
# Einstiege fuer die uebrigen Dateien; die Regeln stehen in dienst.sh.
tcms_deployment_mode() { dienst_deployment_mode tcms; }
tcms_managed() { dienst_managed tcms; }
tcms_stage_release_pins() { dienst_stage_release_pins tcms "$1"; }
provide_tcms_images() { dienst_provide_images tcms; }
start_tcms_for_deploy() { dienst_start_for_deploy tcms; }
tcms_prepare_rollback() { dienst_prepare_rollback tcms "$@"; }
tcms_rollback_activate() { dienst_rollback_activate tcms; }
tcms_rollback_recover() { dienst_rollback_recover tcms; }

# Wert so, wie Compose ihn interpoliert: Eine gesetzte Prozessvariable (auch
# leer) gewinnt vor der .env. Der Image-Guard prueft damit genau den Wert, den
# Compose verwendet; ein leerer Prozesswert kann einen gueltigen .env-Digest
# nicht verdecken.
tcms_effective_env() {
  local key="$1"
  if [[ -v "$key" ]]; then printf '%s' "${!key}"
  else get_env "$key"; fi
}

# ---------------------------------------------------------------------------
# Formate (ohne Werte auszugeben)
# ---------------------------------------------------------------------------
tcms_valid_token() {
  local token="${1:-}" index distinct=""
  (( ${#token} >= 32 && ${#token} <= 512 )) || return 1
  [[ "$token" =~ $TCMS_TOKEN_PATTERN ]] || return 1
  [[ ! "${token,,}" =~ $TCMS_PLACEHOLDER_PATTERN ]] || return 1
  for (( index = 0; index < ${#token}; index++ )); do
    [[ "$distinct" == *"${token:index:1}"* ]] || distinct+="${token:index:1}"
    (( ${#distinct} >= 8 )) && return 0
  done
  return 1
}

# Komma-Liste ohne Leerzeichen, jeder Eintrag gueltig, keine Doppelten.
tcms_valid_token_list() {
  local list="${1:-}" entry seen=","
  [[ -n "$list" && "$list" != *,, && "$list" != ,* && "$list" != *, && "$list" != *[[:space:]]* ]] || return 1
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do
    tcms_valid_token "$entry" || return 1
    [[ "$seen" != *",$entry,"* ]] || return 1
    seen+="$entry,"
  done
}

tcms_token_list_contains() {
  local list="${1:-}" token="${2:-}"
  [[ -n "$token" && ",$list," == *",$token,"* ]]
}

tcms_valid_kid() { [[ "${1:-}" =~ $TCMS_KID_PATTERN ]]; }
tcms_valid_private_key() { [[ "${1:-}" =~ $TCMS_PKCS8_PATTERN ]]; }
tcms_valid_public_key() { [[ "${1:-}" =~ $TCMS_SPKI_PATTERN ]]; }

# kid=SPKI, kommagetrennt; kid und Schluesselmaterial jeweils eindeutig (Eintraege
# eines Aufrufers, dienst_eintraege).
tcms_valid_public_key_list() {
  local list="${1:-}" entry kid key kids="," keys=","
  [[ -n "$list" && "$list" != *,, && "$list" != ,* && "$list" != *, && "$list" != *[[:space:]]* ]] || return 1
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do
    [[ "$entry" == *=* ]] || return 1
    kid="${entry%%=*}"; key="${entry#*=}"
    tcms_valid_kid "$kid" && tcms_valid_public_key "$key" || return 1
    [[ "$kids" != *",$kid,"* && "$keys" != *",$key,"* ]] || return 1
    kids+="$kid,"; keys+="$key,"
  done
}

# Oeffentlicher Schluessel zu einem kid der Liste (leer, wenn nicht gelistet).
tcms_public_key_of_kid() {
  local list="${1:-}" wanted="${2:-}" entry
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do
    if [[ "${entry%%=*}" == "$wanted" ]]; then printf '%s' "${entry#*=}"; return 0; fi
  done
  return 0
}

tcms_kids_of_list() {
  local list="${1:-}" entry out=""
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do out+="${out:+, }${entry%%=*}"; done
  printf '%s' "$out"
}

# Leitet den oeffentlichen aus dem privaten Schluessel ab. Der private
# Schluessel geht nur ueber stdin an base64/openssl, nie in eine Kommandozeile.
tcms_public_key_for_private() {
  local private="${1:-}" public=""
  tcms_valid_private_key "$private" || return 1
  require_cmd openssl
  public="$(printf '%s' "$private" | base64 -d 2>/dev/null | \
    openssl pkey -inform DER -pubout -outform DER 2>/dev/null | base64 | tr -d '\n')" || return 1
  tcms_valid_public_key "$public" || return 1
  printf '%s' "$public"
}

# Nicht geheimer Kurzbezeichner eines Tokens fuer Zustand und Status.
tcms_token_id() {
  local digest
  digest="$(printf '%s' "${1:-}" | sha256sum | cut -c1-16)"
  printf 'tok:%s' "$digest"
}

# Kurzbezeichner eines Code-Schluessels fuer Zustand, Status und Meldungen
# (SHA-256-Praefix wie tcms_token_id). Er ist nicht die codeSchluesselId, die
# der Dienst neben einem Code speichert, und verraet den Schluessel nicht.
tcms_code_key_id() {
  local digest
  digest="$(printf '%s' "${1:-}" | sha256sum | cut -c1-16)"
  printf 'csk:%s' "$digest"
}

tcms_code_key_ids() {
  local list="${1:-}" entry out=""
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do out+="${out:+, }$(tcms_code_key_id "$entry")"; done
  printf '%s' "$out"
}

tcms_list_count() {
  local list="${1:-}"
  [[ -n "$list" ]] || { printf '0'; return 0; }
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  printf '%s' "${#entries[@]}"
}

# Name des Geheimnisses, dem ein Eintrag der Code-Schluessel-Liste gleicht
# (leer: keines). Der Dienst startet nicht, wenn ein Code-Schluessel einem
# Dienst-Token gleicht (wer ein Token kennt, koennte sonst gespeicherte
# Code-Hashes nachrechnen); die Passwoerter kommen hinzu, damit jedes
# Geheimnis genau einen Zweck hat. Ausgabe nur des Namens, nie des Werts.
tcms_code_key_collision() {
  local list="${1:-}" entry key aufrufer
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  for entry in "${entries[@]}"; do
    [[ -n "$entry" ]] || continue
    for aufrufer in "${DIENST_AUFRUFER[@]}"; do
      if tcms_token_list_contains "$(dienst_eintraege "${TCMS_SERVICE_TOKENS:-}" "$aufrufer")" "$entry"; then
        printf 'TCMS_SERVICE_TOKENS'
        return 0
      fi
    done
    for key in TCMS{,_PORTAL}_SERVICE_TOKEN{,_NEXT} TCMS_DB_SUPERUSER_PASSWORD \
      TCMS_DB_OWNER_PASSWORD TCMS_DB_APP_PASSWORD POSTGRES_PASSWORD; do
      [[ "$entry" != "${!key:-}" ]] || { printf '%s' "$key"; return 0; }
    done
  done
  return 0
}

# Grund, warum TCMS_CODE_SCHLUESSEL nicht so startet, wie der Dienst es
# verlangt (leer: gueltig). Nennt nie einen Wert.
tcms_code_key_problem() {
  local list="${1:-}" collision
  if [[ -z "$list" ]]; then
    printf 'fehlt'
  elif ! tcms_valid_token_list "$list"; then
    printf 'Format ungueltig (Komma-Liste ohne Leerzeichen, je Eintrag 32-512 Zeichen aus A-Z a-z 0-9 - . _ ~ + /, = nur am Ende, mind. 8 verschiedene Zeichen, kein Platzhalter, keine Doppelten)'
  else
    collision="$(tcms_code_key_collision "$list")"
    [[ -z "$collision" ]] || printf 'ein Eintrag gleicht %s; Code-Schluessel und Tokens muessen verschieden sein' "$collision"
  fi
  return 0
}

# ---------------------------------------------------------------------------
# Erzeugung neuer Geheimnisse
# ---------------------------------------------------------------------------
# Neues Dienst-Token, verschieden von allen uebergebenen Werten und von jedem
# Eintrag des Code-Schluessels (TCMS s8, H5: sonst startet der Dienst nicht).
tcms_generate_token() {
  local candidate existing ok
  for _ in 1 2 3 4 5; do
    candidate="$(rand_b64 32)"
    tcms_valid_token "$candidate" || continue
    ! tcms_token_list_contains "${TCMS_CODE_SCHLUESSEL:-}" "$candidate" || continue
    ok=1
    for existing in "$@"; do [[ "$candidate" != "$existing" ]] || ok=0; done
    (( ok == 1 )) && { printf '%s' "$candidate"; return 0; }
  done
  die "Neues TCMS-Dienst-Token konnte nicht sicher erzeugt werden (Zufallsquelle pruefen)."
}

# Neues Ed25519-Schluesselpaar im Format des TCMS-Vertrags; kid wie
# `pnpm akteur:schluessel` (kk-<Datum>-<Fingerabdruck des SPKI>). Setzt
# _TCMS_GEN_KID, _TCMS_GEN_PRIVATE, _TCMS_GEN_PUBLIC; gibt nichts aus. openssl
# erzeugt den Schluessel in eine Pipe; kein Wert steht in einer Kommandozeile
# oder Datei.
tcms_generate_keypair() {
  local avoid_list="${1:-}" private="" public="" fingerprint="" kid=""
  require_cmd openssl
  private="$(openssl genpkey -algorithm ed25519 -outform DER 2>/dev/null | base64 | tr -d '\n')" || \
    die "Ed25519-Schluessel konnte nicht erzeugt werden (openssl genpkey)."
  tcms_valid_private_key "$private" || die "openssl lieferte keinen PKCS#8-Ed25519-Schluessel."
  public="$(tcms_public_key_for_private "$private")" || \
    die "Oeffentlicher Schluessel konnte nicht abgeleitet werden."
  fingerprint="$(printf '%s' "$public" | base64 -d | openssl dgst -sha256 -binary | \
    base64 | tr '+/' '-_' | tr -d '=\n')" || die "Schluessel-Fingerabdruck nicht berechenbar."
  kid="kk-$(date -u +%Y-%m-%d)-${fingerprint:0:8}"
  tcms_valid_kid "$kid" || die "Erzeugter kid ist ungueltig."
  [[ -z "$(tcms_public_key_of_kid "$avoid_list" "$kid")" ]] || \
    die "Erzeugter kid $kid ist bereits vergeben; erneut versuchen."
  _TCMS_GEN_KID="$kid"
  _TCMS_GEN_PRIVATE="$private"
  _TCMS_GEN_PUBLIC="$public"
}

# Neuer Code-Schluessel: 32 Byte base64url, verschieden von den Eintraegen der
# uebergebenen Liste (bei der Rotation: dem alten Schluessel) und von jedem
# anderen TCMS-Geheimnis. openssl schreibt nur in die Pipe.
tcms_generate_code_key() {
  local avoid="${1:-}" candidate
  for _ in 1 2 3 4 5; do
    candidate="$(rand_b64 32)"
    if ! [[ "$candidate" =~ $TCMS_CODE_KEY_GENERATED_PATTERN ]] || ! tcms_valid_token "$candidate"; then
      continue
    fi
    ! tcms_token_list_contains "$avoid" "$candidate" || continue
    [[ -z "$(tcms_code_key_collision "$candidate")" ]] || continue
    printf '%s' "$candidate"
    return 0
  done
  die "Neuer TCMS-Code-Schluessel konnte nicht sicher erzeugt werden (Zufallsquelle pruefen)."
}

# set_env und Prozessumgebung gemeinsam: load_env hat die alten Werte
# exportiert, und Compose bevorzugt Prozesswerte vor der .env. Ohne Export
# starteten Container nach einer Aenderung mit dem alten Wert.
tcms_set() {
  set_env "$@"
  dienst_exportieren "$@"
}

# Wie tcms_set, ohne eine Zeile fuer einen Wert anzulegen, den es nicht gibt.
tcms_leeren() { [[ -z "$(get_env "$1")" && -z "${!1:-}" ]] || tcms_set "$1" ""; }

tcms_installed() { [[ -f "$STATE" ]]; }

# ---------------------------------------------------------------------------
# Konfiguration je Modus (ohne Rotation vorhandener Geheimnisse)
# ---------------------------------------------------------------------------
# load_env hat die Zugangswerte schon geladen.
tcms_zugang_laden() { :; }
tcms_ensure_db_passwords() { dienst_ensure_db_passwords tcms; }

TCMS_MANAGED_KEY_HINWEIS="Der Wert wird nicht ersetzt: aus der Sicherung der .env zuruecklegen. Ist er verloren, TCMS_ACTOR_PRIVATE_KEY, TCMS_ACTOR_KEY_ID und TCMS_ACTOR_PUBLIC_KEYS in .env leeren und ./taxtronik tcms setup managed ausfuehren (neues Paar)."

# Dienst-Token und Schluesselpaar der Kanzlei fuer managed: erzeugen, wenn sie
# fehlen; vorhandene muessen zueinander passen (keine stille Reparatur).
tcms_ensure_managed_credentials() {
  local private="${TCMS_ACTOR_PRIVATE_KEY:-}" kid="${TCMS_ACTOR_KEY_ID:-}" keys="${TCMS_ACTOR_PUBLIC_KEYS:-}" public
  dienst_ensure_token tcms
  if [[ -z "$private" ]]; then
    [[ -z "$keys" && -z "$kid" ]] || die "TCMS_ACTOR_PRIVATE_KEY fehlt, kid/oeffentliche Schluessel sind gesetzt. $TCMS_MANAGED_KEY_HINWEIS"
    dienst_keypair_anlegen tcms
    dienst_eintraege_setzen tcms key kanzlei "${_TCMS_GEN_KID}=${_TCMS_GEN_PUBLIC}"
    return 0
  fi
  tcms_valid_private_key "$private" || die "TCMS_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel. $TCMS_MANAGED_KEY_HINWEIS"
  tcms_valid_kid "$kid" || die "TCMS_ACTOR_KEY_ID fehlt oder ist ungueltig. $TCMS_MANAGED_KEY_HINWEIS"
  [[ -z "$keys" ]] || return 0
  public="$(tcms_public_key_for_private "$private")" || die "Oeffentlicher Schluessel konnte nicht abgeleitet werden (openssl pruefen)."
  dienst_eintraege_setzen tcms key kanzlei "${kid}=${public}"
}

# Code-Schluessel fuer managed (TCMS s8, Hinweis H5): einmalig erzeugen, wenn
# er fehlt. Ein vorhandener wird nie neu erzeugt, sonst liefen alle offenen
# Codes ab; ein ungueltiger bricht ab, ohne die .env zu aendern (keine stille
# Reparatur). Laeuft nach tcms_ensure_managed_credentials, damit die Tokens
# feststehen, gegen die geprueft wird. Ein Abbruch vor dem Schreiben hinterlaesst
# nichts; danach findet der naechste Lauf den Schluessel und erzeugt keinen
# zweiten (set_env schreibt atomar). _TCMS_CODE_KEY_CREATED=1 nach Erzeugung.
tcms_ensure_code_key() {
  local list="${TCMS_CODE_SCHLUESSEL:-}" key problem
  _TCMS_CODE_KEY_CREATED=0
  if [[ -z "$list" ]]; then
    key="$(tcms_generate_code_key "")"
    tcms_set TCMS_CODE_SCHLUESSEL "$key"
    _TCMS_CODE_KEY_CREATED=1
    info "TCMS-Code-Schluessel erzeugt ($(tcms_code_key_id "$key"))."
    return 0
  fi
  problem="$(tcms_code_key_problem "$list")"
  [[ -z "$problem" ]] || \
    die "TCMS_CODE_SCHLUESSEL: $problem. Der vorhandene Wert wird nicht ersetzt (offene Codes liefen sonst ab): korrigieren oder bewusst leeren und ./taxtronik tcms setup managed ausfuehren."
}

# Neuer Code-Schluessel fuer eine bestehende verwaltete Installation: beim
# ersten Rollout von TCMS s8 oder nach einem Verlust. Offene Codes laufen ab
# (beim ersten Rollout zusaetzlich durch die TCMS-Migration
# freigabe_code_schluessel); nachricht_abgerufen (H2) setzt einen CHECK, der
# bei Altbestand fail closed scheitert.
tcms_print_code_key_rollout_hint() {
  warn "Neuer TCMS_CODE_SCHLUESSEL fuer eine bestehende Installation: Alle bis dahin ausgestellten Bestaetigungscodes laufen ab (beim ersten Rollout von TCMS s8 ohnehin durch die Migration freigabe_code_schluessel); betroffene Personen fordern einen neuen Code an (hoechstens 5 je Stunde). Zu ruhiger Zeit ausrollen, Nutzer vorher informieren."
  warn "Beim ersten Rollout von TCMS s8: Die Migration nachricht_abgerufen (H2) setzt einen CHECK, der bei Altbestand (verworfene, aber zugestellt/unzustellbar gemeldete Nachrichten) fail closed scheitert; tcms-api bleibt dann auf dem bisherigen Stand. Siehe docs/operations/tcms-betrieb.md, Abschnitt 3."
}

# Alles, was managed an Geheimnissen braucht. Der Hinweis zum ersten Rollout
# erscheint nur, wenn eine bestehende verwaltete Installation (Token-Liste
# vorhanden) den Code-Schluessel gerade erst bekommt.
tcms_ensure_geheimnisse() {
  local existing_installation="${TCMS_SERVICE_TOKENS:+1}"
  tcms_ensure_db_passwords
  tcms_ensure_managed_credentials
  dienst_portal_sichern tcms
  dienst_listen_angleichen tcms
  # TCMS s8 (H5): deploy/update erzeugen einen fehlenden Code-Schluessel, bevor
  # irgendein Dienst angefasst wird; ein ungueltiger bricht hier ab.
  tcms_ensure_code_key
  if [[ "$_TCMS_CODE_KEY_CREATED" == "1" && -n "$existing_installation" ]]; then
    tcms_print_code_key_rollout_hint
  fi
}

tcms_set_images_from_state() { dienst_set_images_from_state tcms; }

# Lokaler Tag im Source-Kanal (ausserhalb Produktion): kein latest, kein Digest.
tcms_valid_local_tag() {
  [[ "${1:-}" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ && "${1:-}" != latest ]]
}

tcms_configure_managed() {
  dienst_images_festlegen tcms
  tcms_ensure_geheimnisse
  dienst_managed_eintragen tcms
}

tcms_valid_external_url() {
  local url="${1:-}"
  [[ "$url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$ ]] || return 1
  [[ "${url%/}" != "${TCMS_MANAGED_URL}" ]]
}

# Neues Paar nur aus ausdruecklicher Einrichtung (`tcms setup external`,
# Initialsetup); ein vollstaendiges bleibt.
tcms_external_keypair_anlegen() {
  local private bisher=""
  private="$(tcms_effective_env TCMS_ACTOR_PRIVATE_KEY)"
  if tcms_valid_private_key "$private"; then
    ! tcms_valid_kid "$(tcms_effective_env TCMS_ACTOR_KEY_ID)" || return 0
    bisher="$(tcms_public_key_for_private "$private" 2>/dev/null)" || bisher="(openssl fehlt)"
  fi
  dienst_keypair_anlegen tcms
  [[ -z "$bisher" ]] || \
    warn "Der bisherige private Schluessel wurde ersetzt (seine Kennung fehlte). Der oeffentliche Schluessel $bisher gilt nicht mehr; der Betreiber des externen Tax-CMS muss den neuen Eintrag hinterlegen."
}

tcms_assert_external_keypair() { dienst_assert_external_keypair tcms "Aus der Sicherung der .env"; }

# deploy/update (prepare_env_interactive).
configure_tcms_for_env() { dienst_configure_for_env tcms; }

# ---------------------------------------------------------------------------
# Stand der TCMS-Datenbank und offene Wiederherstellung (managed)
#
# TCMS_RESTORE_STATE (Merker) heisst: Es gibt keinen gueltigen TCMS-Stand. Nur
# `tcms restore` schreibt und entfernt ihn. Bis dahin verweigert alles, was
# tcms-api startet, die Datenbank migriert oder sie sichert; sonst naehme
# deploy die leere Datenbank fuer den ersten Start, und die Rotation
# verdraengte gute Sicherungen durch leere.
# ---------------------------------------------------------------------------
TCMS_RESTORE_HINWEIS="Wiederherstellen: ./taxtronik tcms restore --file <dump> --confirm-overwrite RESTORE_TCMS_DATABASE (docs/operations/tcms-betrieb.md, Abschnitt 7)."

# Der Aufrufer nennt den Grund; die Meldungen des Servers verwirren daneben nur.
tcms_db_bestand() { dienst_db_bestand tcms 2>/dev/null; }

# Weitere Belege frueherer Daten gibt es fuer das Tax-CMS nicht.
tcms_weiterer_beleg() { return 1; }

# rc 0: Datenbank mit TCMS-Schema, rc 1: erster Start. Alles andere bricht ab;
# $1 nennt die Folge.
tcms_db_mit_schema() {
  local bestand
  bestand="$(tcms_db_bestand)" || die "Datenbankserver tcms-db antwortet nicht auf Abfragen. $1"
  case "$bestand" in
    schema) return 0 ;;
    leer) dienst_assert_erster_start tcms "$1"; return 1 ;;
    fehlt) die "Datenbank tcms fehlt in tcms-db. $1 $TCMS_RESTORE_HINWEIS" ;;
    fremd) die "Datenbank tcms enthaelt Tabellen, aber keinen Migrationsstand des Tax-CMS. $1 $TCMS_RESTORE_HINWEIS" ;;
    # Auf voller Platte lehnt der Server auch eine gesunde Datenbank ab: Ein
    # aelterer Dump waere dann die falsche Antwort.
    *) die "Datenbank tcms ist nicht lesbar. $1 Zuerst Speicherplatz im Volume und Protokoll pruefen (docker logs --tail 50 $TCMS_DB_CONTAINER). Nur wenn sie beschaedigt ist: $TCMS_RESTORE_HINWEIS" ;;
  esac
}

# Offen, und nicht cmd_tcms_restore selbst, das tcms-migrate startet.
tcms_restore_gesperrt() { [[ "${_TAXTRONIK_INTERNAL_TCMS_RESTORE:-0}" != "1" ]] && dienst_restore_offen tcms; }

# Ein anderer Prozess stellt gerade wieder her: Was tcms-api jetzt schriebe,
# ginge beim Tausch der Datenbanken verloren.
tcms_restore_laeuft() {
  [[ "${_TAXTRONIK_INTERNAL_TCMS_RESTORE:-0}" != "1" && -e "$TCMS_RESTORE_LOCK" ]] || return 1
  command -v flock >/dev/null 2>&1 || return 1
  ! flock -n -s "$TCMS_RESTORE_LOCK" true
}

# Sperre fuer die Sicherung (sie darf neben einem laufenden Restore den noch
# aktiven Stand sichern). $1: Folge.
tcms_assert_kein_offener_restore() {
  ! tcms_restore_gesperrt || dienst_restore_offen_abbruch tcms "$1"
}

# Sperre fuer alles, was tcms-api oder tcms-migrate startet. $1: Folge.
tcms_assert_start_erlaubt() {
  ! tcms_restore_laeuft || die "Ein TCMS-Restore laeuft gerade. $1 Nach seinem Ende erneut ausfuehren."
  tcms_assert_kein_offener_restore "$1"
}

# ---------------------------------------------------------------------------
# Container-Lebenszyklus (managed)
# ---------------------------------------------------------------------------
# TCMS-Images ab s8 (Hinweis H5) starten ohne gueltigen Code-Schluessel nicht.
# Geprueft wird der Wert, den Compose interpoliert (eine gesetzte
# Prozessvariable vor der .env), bevor Images bezogen, die TCMS-Datenbank
# gesichert oder migriert oder der laufende tcms-api ersetzt wird. In
# deploy/update steht das vor den Migrationen der kanzleikonsole.
tcms_assert_code_key_ready() {
  local problem
  problem="$(tcms_code_key_problem "$(tcms_effective_env TCMS_CODE_SCHLUESSEL)")"
  [[ -z "$problem" ]] || \
    die "TCMS_CODE_SCHLUESSEL: $problem. Verwaltetes Tax-CMS wird nicht angefasst, der laufende Dienst bleibt unveraendert (./taxtronik tcms setup managed, ./taxtronik doctor)."
}

# deploy/update: dieselbe Pruefung vor den TCMS-Images und den Migrationen der
# kanzleikonsole (deploy: auch vor dem Backup davor), nur fuer ein
# verwaltetes Tax-CMS. Rollback prueft bewusst
# nicht vorab: Ein Ziel ohne Code-Schluessel-Pflicht braucht ihn nicht, und
# ein Ziel mit Pflicht scheitert fail closed an der Compose-Interpolation.
tcms_preflight_for_deploy() {
  tcms_managed || return 0
  tcms_assert_start_erlaubt "deploy/update verweigert."
  tcms_assert_code_key_ready
}

# Hinweis zum fehlenden Image im Source-Kanal.
tcms_bauhinweis() { printf 'Im TCMS-Checkout bauen (docs/operations/tcms-betrieb.md, Abschnitt 3).'; }

tcms_wait_db_healthy() {
  container_abwarten "$TCMS_DB_CONTAINER" || die "tcms-db nach 120 s nicht healthy."
}

# Migrationsschritt ausdruecklich und mit ausgewertetem Exit-Code; der
# beendete Container bleibt fuer doctor/status sichtbar. $1: Datenbank (tcms,
# bei `tcms restore` die noch nicht eingesetzte neue). Der Name wird immer
# exportiert: Compose laese einen gleichnamigen Eintrag sonst aus der .env.
# rc 1: _TCMS_MIGRATE_EXIT nennt den Exit-Code, leer = nicht gestartet.
tcms_migrate_lauf() {
  local -x _TAXTRONIK_INTERNAL_TCMS_MIGRATE_DB="$1"
  _TCMS_MIGRATE_EXIT=""
  info "TCMS-Migrationsschritt (Rollen-Bootstrap, Migrationen, Pruefung)"
  docker rm -f "$TCMS_MIGRATE_CONTAINER" >/dev/null 2>&1 || true
  compose --profile tcms up -d --no-deps tcms-migrate || return 1
  _TCMS_MIGRATE_EXIT="$(docker wait "$TCMS_MIGRATE_CONTAINER" 2>/dev/null || echo 1)"
  [[ "$_TCMS_MIGRATE_EXIT" != "0" ]] || return 0
  compose --profile tcms logs --no-color --tail 80 tcms-migrate >&2 || true
  return 1
}

run_tcms_migrate() {
  tcms_migrate_lauf tcms && return 0
  [[ -n "$_TCMS_MIGRATE_EXIT" ]] || die "tcms-migrate konnte nicht gestartet werden."
  die "tcms-migrate fehlgeschlagen (Exit $_TCMS_MIGRATE_EXIT); tcms-api bleibt auf dem bisherigen Stand. Fehlerbilder, u. a. der CHECK der Migration nachricht_abgerufen bei Altbestand: docs/operations/tcms-betrieb.md (Abschnitte 3 und 9)."
}

# Wiederanlauf nach einem Full-Backup: Die Konsole startet, tcms-api nicht.
tcms_bleibt_gestoppt() {
  tcms_restore_gesperrt || tcms_restore_laeuft || return 1
  warn "$1 bleibt gestoppt: Die Wiederherstellung der TCMS-Datenbank ist nicht abgeschlossen. $TCMS_RESTORE_HINWEIS"
}

tcms_restart_api() { dienst_restart_service tcms tcms-api; }
tcms_dienste_starten() { tcms_restart_api; }

tcms_restart_api_with() { dienst_mit_images tcms tcms_restart_api "$@"; }

# Sicherheitsnetz vor tcms-migrate (forward-only), wie backup_before_migrations:
# Ohne Backup laeuft nur ein nachweislich erster Start; jede unklare Antwort
# der Datenbank verhindert die Migration.
tcms_backup_before_migration() {
  if tcms_db_mit_schema "Ohne Backup wird nicht migriert."; then
    backup_tcms_with_upload || die "TCMS-Backup vor der Migration fehlgeschlagen; tcms-migrate laeuft nicht. Laesst sich die Datenbank selbst nicht lesen (Meldung oben): $TCMS_RESTORE_HINWEIS"
  else
    info "Erster TCMS-Start erkannt; Backup vor der Migration entfaellt."
  fi
}

# Datenbank -> Migration. $1: Folge, wenn der Start gesperrt ist.
tcms_migrieren() {
  tcms_assert_start_erlaubt "$1"
  tcms_assert_code_key_ready
  dienst_db_starten tcms
  tcms_backup_before_migration
  run_tcms_migrate
}

# Fehler vor dem Dienstwechsel lassen den laufenden tcms-api unveraendert.
start_tcms_services() {
  tcms_managed || return 0
  tcms_migrieren "tcms-api startet nicht."
  tcms_restart_api || die "tcms-api wurde nicht healthy (Diagnose oben, ohne Werte)."
}

tcms_remove_containers() { dienst_remove_containers tcms; }

# ---------------------------------------------------------------------------
# Rotation von Dienst-Token und Akteursschluessel (Ablauf: dienst.sh)
# ---------------------------------------------------------------------------
tcms_now() { date -u +%s; }
tcms_sleep() { sleep "$1"; }

tcms_wait_until() {
  local deadline="$1" now remaining last=-1
  while :; do
    now="$(tcms_now)"
    (( now >= deadline )) && return 0
    remaining=$(( deadline - now ))
    if (( last < 0 || last - remaining >= 30 )); then
      info "Ueberlappung: alter Wert bleibt noch ${remaining} s gueltig (Abbruch moeglich; erneuter Aufruf setzt die Wartezeit fort)."
      last="$remaining"
    fi
    tcms_sleep "$(( remaining < 5 ? remaining : 5 ))"
  done
}

# Wartet ohne die gemeinsame Sperre: Eine Sicherung oder ein deploy muss nicht
# fuenf Minuten stehen. Danach gilt nur noch, was in .env und Zustandsdatei
# steht. rc 1: Ein zweiter Aufruf hat die Rotation inzwischen abgeschlossen.
tcms_rotation_wait() {
  local deadline="$1" old="$_ROT_OLD" new="$_ROT_NEW"
  (( $(tcms_now) < deadline )) || return 0
  dienstlauf_freigeben
  tcms_wait_until "$deadline"
  dienstlauf_sperren 3600
  load_env
  [[ -e "$TCMS_ROTATION_STATE" ]] || return 1
  dienst_rotation_lesen tcms
  [[ "$_ROT_PHASE $_ROT_OLD $_ROT_NEW" == "switched $old $new" ]] || \
    die "Waehrend der Wartezeit hat eine andere Rotation begonnen; hier wurde nichts entfernt (./taxtronik tcms status)."
  tcms_managed || die "Das Tax-CMS wird inzwischen nicht mehr verwaltet; nichts entfernt."
  tcms_assert_start_erlaubt "Der alte Eintrag bleibt vorerst gueltig."
  dienst_rotation_assert_current tcms
}

cmd_tcms_rotate() {
  local kind="$1" _ROTIERT_FUER
  shift
  dienst_aufrufer_option "$@"
  dienstlauf_sperren
  load_env
  dienst_rotieren tcms "$kind" "rotate-$kind verweigert." "$_ROTIERT_FUER"
  dienstlauf_freigeben
}

# ---------------------------------------------------------------------------
# Rotation des Code-Schluessels (TCMS s8, Hinweis H5)
# ---------------------------------------------------------------------------
# TCMS_CODE_SCHLUESSEL=NEU,ALT: der erste Eintrag signiert neue Codes, alle
# pruefen. ALT darf erst weg, wenn kein mit ALT ausgestellter Code mehr gilt,
# also 7 Tage (CODE_GUELTIG_TAGE des Dienstes) nach dem Neustart mit NEU,ALT;
# davor entfernt, laufen offene Codes ab. Eigene Zustandsdatei, unabhaengig
# von rotate-token/rotate-key: Eine Token- oder Schluesselrotation (etwa nach
# einem Leck) soll nicht 7 Tage warten muessen. Die Datei (0600) haelt nur
# Kennungen (csk:…) und Zeitpunkte, nie einen Schluessel:
#   prepared  : NEU erzeugt, .env enthaelt NEU,ALT; Neustart noch offen
#   published : tcms-api laeuft mit NEU,ALT seit published_at_epoch
TCMS_CODE_KEY_ROTATION_MIN_WAIT=604800
# Bestaetigungswort fuer einen vorzeitigen Abschluss (--force).
TCMS_CODE_KEY_FORCE_WORD="OFFENE_CODES_LAUFEN_AB"

tcms_format_epoch() {
  date -u -d "@$1" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || \
    date -u -r "$1" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || printf '@%s' "$1"
}

tcms_format_duration() {
  local seconds="$1"
  printf '%s Tage %s Std %s Min' $(( seconds / 86400 )) $(( seconds % 86400 / 3600 )) $(( seconds % 3600 / 60 ))
}

# $1: Befehl fuer den Zustandsautomaten; rc 1 mit Grund in _ROT_PROBLEM (doctor
# und status melden ihn, statt abzubrechen).
tcms_code_key_rotation_state() {
  rotation_zustand "$1" "$TCMS_CODE_KEY_ROTATION_STATE" code-key "${@:2}"
}

tcms_read_code_key_rotation_state() {
  tcms_code_key_rotation_state lesen || \
    die "TCMS-Code-Schluessel-Rotationszustand $_ROT_PROBLEM: $TCMS_CODE_KEY_ROTATION_STATE; nicht raten, manuell pruefen."
}

tcms_code_key_rotation_schritt() {
  local rc=0
  tcms_code_key_rotation_state "$@" || rc=$?
  (( rc != 1 )) || die "Code-Schluessel-Rotation ist $_ROT_PROBLEM: $TCMS_CODE_KEY_ROTATION_STATE; nichts veraendert."
  (( rc == 0 )) || die "Rotationszustand des Code-Schluessels konnte nicht geschrieben werden; der bisherige Stand bleibt."
}

# Frühester Abschluss einer veroeffentlichten Rotation (Epoch).
tcms_code_key_rotation_due() {
  printf '%s' $(( _ROT_SEIT + TCMS_CODE_KEY_ROTATION_MIN_WAIT ))
}

# Neuen Schluessel erzeugen und vorn einfuegen. Der Zustand entsteht vor dem
# Schreiben der .env: Ein Abbruch dazwischen laesst die .env unveraendert,
# und der naechste Lauf beginnt neu, ohne dass ein Schluessel je verwendet
# wurde.
tcms_code_key_rotation_begin() {
  local old="$1" new
  new="$(tcms_generate_code_key "$old")"
  tcms_code_key_rotation_schritt beginnen "$(tcms_code_key_id "$old")" "$(tcms_code_key_id "$new")" "$(tcms_now)"
  tcms_set TCMS_CODE_SCHLUESSEL "$new,$old"
  info "Code-Schluessel-Rotation vorbereitet: $_ROT_OLD -> $_ROT_NEW"
}

# Phase prepared: tcms-api mit NEU,ALT starten; erst danach beginnt die Frist.
tcms_code_key_rotation_publish() {
  local list="${TCMS_CODE_SCHLUESSEL:-}" problem
  local -a entries
  IFS=',' read -r -a entries <<<"$list"
  if (( ${#entries[@]} == 1 )) && [[ "$(tcms_code_key_id "${entries[0]}")" == "$_ROT_OLD" ]]; then
    warn "Unterbrochene Vorbereitung ohne neuen Code-Schluessel gefunden; Rotation beginnt neu."
    tcms_code_key_rotation_begin "$list"
    list="$TCMS_CODE_SCHLUESSEL"
    IFS=',' read -r -a entries <<<"$list"
  fi
  if (( ${#entries[@]} != 2 )) || \
    ! [[ "$(tcms_code_key_id "${entries[0]}")" == "$_ROT_NEW" && \
         "$(tcms_code_key_id "${entries[1]}")" == "$_ROT_OLD" ]]; then
    die "TCMS_CODE_SCHLUESSEL passt nicht zum Rotationszustand ($_ROT_OLD -> $_ROT_NEW); nicht raten, manuell pruefen."
  fi
  problem="$(tcms_code_key_problem "$list")"
  [[ -z "$problem" ]] || die "TCMS_CODE_SCHLUESSEL: $problem; Rotation angehalten."
  tcms_restart_api || \
    die "tcms-api mit neuem und altem Code-Schluessel nicht healthy; Rotation bleibt in Phase prepared (erneut ./taxtronik tcms rotate-code-key)."
  tcms_code_key_rotation_schritt weiter published "$(tcms_now)"
  info "tcms-api signiert neue Codes mit $_ROT_NEW und prueft $_ROT_OLD weiter."
  info "Abschluss fruehestens $(tcms_format_epoch "$(tcms_code_key_rotation_due)") mit ./taxtronik tcms rotate-code-key --finish (Erinnerung setzen; doctor und status melden die Faelligkeit)."
}

tcms_code_key_rotation_start() {
  local list="${TCMS_CODE_SCHLUESSEL:-}" problem
  if [[ -e "$TCMS_CODE_KEY_ROTATION_STATE" ]]; then
    tcms_read_code_key_rotation_state
    [[ "$_ROT_PHASE" == "prepared" ]] || \
      die "Code-Schluessel-Rotation laeuft seit $(tcms_format_epoch "$_ROT_SEIT") ($_ROT_OLD -> $_ROT_NEW); Abschluss fruehestens $(tcms_format_epoch "$(tcms_code_key_rotation_due)") mit ./taxtronik tcms rotate-code-key --finish."
    info "Unterbrochener Start der Code-Schluessel-Rotation wird fortgesetzt."
  else
    problem="$(tcms_code_key_problem "$list")"
    [[ -z "$problem" ]] || die "TCMS_CODE_SCHLUESSEL: $problem; Rotation nicht moeglich (./taxtronik doctor)."
    [[ "$list" != *,* ]] || \
      die "TCMS_CODE_SCHLUESSEL enthaelt mehrere Eintraege ohne laufende Rotation; zuerst abschliessen (./taxtronik tcms status, docs/operations/tcms-betrieb.md Abschnitt 5)."
    tcms_code_key_rotation_begin "$list"
  fi
  tcms_code_key_rotation_publish
}

# Ohne Zustandsdatei (z. B. nach einer Wiederherstellung ohne sie) ist der
# Startzeitpunkt unbekannt: nur mit --force; der erste Eintrag signiert und
# bleibt, alle anderen gehen.
tcms_code_key_rotation_finish_without_state() {
  local force="$1" list="${TCMS_CODE_SCHLUESSEL:-}" problem first
  problem="$(tcms_code_key_problem "$list")"
  [[ -z "$problem" ]] || die "TCMS_CODE_SCHLUESSEL: $problem; nichts entfernt."
  [[ "$list" == *,* ]] || die "Keine Code-Schluessel-Rotation offen (TCMS_CODE_SCHLUESSEL hat einen Eintrag)."
  [[ "$force" == "1" ]] || \
    die "Zustand der Code-Schluessel-Rotation fehlt ($TCMS_CODE_KEY_ROTATION_STATE); der Startzeitpunkt ist unbekannt. Datei aus dem Full-Backup wiederherstellen oder, wenn der Start sicher 7 Tage zurueckliegt, mit --finish --force --confirm-expiry $TCMS_CODE_KEY_FORCE_WORD abschliessen."
  first="${list%%,*}"
  warn "Abschluss ohne Zustand (--force): offene Codes laufen ab, soweit sie nicht mit $(tcms_code_key_id "$first") ausgestellt wurden; nur dieser erste Eintrag bleibt."
  tcms_set TCMS_CODE_SCHLUESSEL "$first"
  tcms_restart_api || die "tcms-api nach dem Kuerzen von TCMS_CODE_SCHLUESSEL nicht healthy; erneut ausfuehren."
  info "Code-Schluessel-Liste auf $(tcms_code_key_id "$first") gekuerzt."
}

# Phase published: fruehestens 7 Tage nach dem Neustart ALT entfernen und
# tcms-api neu starten. Vorher nur mit --force (Bestaetigungswort geprueft
# vom Aufrufer). Wiederholbar: Ist ALT schon aus der .env entfernt, gilt die
# Entscheidung als getroffen und nur der Neustart wird nachgeholt.
tcms_code_key_rotation_finish() {
  local force="$1" list="${TCMS_CODE_SCHLUESSEL:-}" now due entry kept="" problem
  local -a entries
  if [[ ! -e "$TCMS_CODE_KEY_ROTATION_STATE" ]]; then
    tcms_code_key_rotation_finish_without_state "$force"
    return 0
  fi
  tcms_read_code_key_rotation_state
  [[ "$_ROT_PHASE" == "published" ]] || \
    die "Start der Code-Schluessel-Rotation ist nicht abgeschlossen (Phase prepared); zuerst ./taxtronik tcms rotate-code-key."
  IFS=',' read -r -a entries <<<"$list"
  [[ -n "$list" && "$(tcms_code_key_id "${entries[0]}")" == "$_ROT_NEW" ]] || \
    die "Erster Eintrag von TCMS_CODE_SCHLUESSEL ist nicht $_ROT_NEW; nichts entfernt, manuell pruefen."
  for entry in "${entries[@]}"; do
    [[ "$(tcms_code_key_id "$entry")" == "$_ROT_OLD" ]] || kept+="${kept:+,}$entry"
  done
  if [[ "$kept" != "$list" ]]; then
    now="$(tcms_now)"
    due="$(tcms_code_key_rotation_due)"
    if (( now < due )); then
      [[ "$force" == "1" ]] || \
        die "Code-Schluessel-Rotation: Abschluss fruehestens $(tcms_format_epoch "$due") (noch $(tcms_format_duration $(( due - now )))). Bis dahin gelten Codes, die mit $_ROT_OLD ausgestellt wurden; vorher entfernt, laufen offene Codes ab. Erzwingen nur mit --force --confirm-expiry $TCMS_CODE_KEY_FORCE_WORD."
      warn "Vorzeitiger Abschluss (--force): offene Codes laufen ab. Codes, die mit $_ROT_OLD ausgestellt wurden, gelten ab jetzt als abgelaufen; betroffene Personen fordern einen neuen Code an (hoechstens 5 je Stunde)."
    fi
    problem="$(tcms_code_key_problem "$kept")"
    [[ -z "$problem" ]] || die "TCMS_CODE_SCHLUESSEL waere ungueltig ($problem); nichts entfernt."
    tcms_set TCMS_CODE_SCHLUESSEL "$kept"
  fi
  tcms_restart_api || \
    die "tcms-api nach dem Entfernen des alten Code-Schluessels nicht healthy; erneut ./taxtronik tcms rotate-code-key --finish (Zustand bleibt)."
  tcms_code_key_rotation_schritt beenden
  info "Code-Schluessel-Rotation abgeschlossen: $_ROT_OLD entfernt, $_ROT_NEW aktiv."
}

cmd_tcms_rotate_code_key() {
  local action="start" force=0 confirm=""
  while (( $# > 0 )); do
    case "$1" in
      --start) action="start" ;;
      --finish) action="finish" ;;
      --force) force=1 ;;
      --confirm-expiry)
        (( $# >= 2 )) || die "--confirm-expiry braucht das Bestaetigungswort."
        confirm="$2"
        shift
        ;;
      # Unbekannte Argumente nie wiedergeben: Es koennte ein Schluessel sein.
      *) die "Unbekannte Option fuer rotate-code-key (./taxtronik tcms help)." ;;
    esac
    shift
  done
  # Vor jeder Seitenwirkung: --force nur zum Abschluss und nur mit Wort.
  if (( force == 1 )); then
    [[ "$action" == "finish" ]] || die "--force gilt nur zusammen mit --finish."
    [[ "$confirm" == "$TCMS_CODE_KEY_FORCE_WORD" ]] || \
      die "--force verlangt --confirm-expiry $TCMS_CODE_KEY_FORCE_WORD: Ein vorzeitiger Abschluss laesst offene Codes ablaufen."
  elif [[ -n "$confirm" ]]; then
    die "--confirm-expiry gilt nur zusammen mit --finish --force."
  fi
  dienstlauf_sperren
  load_env
  tcms_managed || \
    die "rotate-code-key gilt fuer TCMS_DEPLOYMENT=managed; ein externes Tax-CMS rotiert sein Betreiber."
  tcms_assert_start_erlaubt "rotate-code-key verweigert."
  case "$action" in
    start) tcms_code_key_rotation_start ;;
    finish) tcms_code_key_rotation_finish "$force" ;;
  esac
  dienstlauf_freigeben
}

# ---------------------------------------------------------------------------
# Kommandos
# ---------------------------------------------------------------------------

cmd_tcms_setup() {
  local requested="${1:-}" start=1 current mode _DIENST_SETUP_MODE=""
  [[ "${2:-}" == "--no-start" || "${1:-}" == "--no-start" ]] && start=0
  [[ "$requested" == "--no-start" ]] && requested="${2:-}"
  mode="$requested"
  # Vor der Sperre: Ein offenes Menue haelt sonst die naechtliche Sicherung auf.
  if [[ -z "$mode" ]]; then
    load_env
    current="$(tcms_deployment_mode)" || die "TCMS_DEPLOYMENT in .env ist ungueltig."
    dienst_setup_menu tcms "$current"
    mode="$_DIENST_SETUP_MODE"
  fi
  dienstlauf_sperren
  load_env
  dienst_assert_keine_rotation tcms "(./taxtronik tcms status)"
  current="$(tcms_deployment_mode)" || die "TCMS_DEPLOYMENT in .env ist ungueltig."
  dienst_setup tcms "$mode" "$current" "$start"
  dienstlauf_freigeben
}

cmd_tcms_disable() {
  dienstlauf_sperren
  load_env
  dienst_abschalten tcms TCMS_CODE_SCHLUESSEL
  # Mit dem Code-Schluessel ist auch seine laufende Rotation gegenstandslos.
  if [[ -e "$TCMS_CODE_KEY_ROTATION_STATE" ]]; then
    rm -f -- "$TCMS_CODE_KEY_ROTATION_STATE"
    info "Laufende Code-Schluessel-Rotation verworfen (Schluessel geleert)."
  fi
  dienst_stilllegen tcms
  dienstlauf_freigeben
  info "Tax-CMS deaktiviert. Das Volume tcms-db-data und TCMS_DB_* bleiben erhalten (Daten, Rollen); Loeschen nur bewusst von Hand."
}

cmd_tcms_status() {
  local mode
  load_env
  mode="$(tcms_deployment_mode)" || { echo "TCMS_DEPLOYMENT: ungueltig"; return 1; }
  printf 'Modus            : %s\n' "$mode"
  case "$mode" in
    disabled) ;;
    external) dienst_status_external tcms ;;
    managed)
      dienst_status_zugang tcms
      tcms_status_code_key
      dienst_status_container "$TCMS_DB_CONTAINER $TCMS_MIGRATE_CONTAINER $TCMS_API_CONTAINER" \
        "$TCMS_BACKEND_NETWORK $TCMS_FRONTEND_NETWORK $TCMS_PORTAL_NETWORK"
      dienst_status_vertrag tcms dienst_stand_verwaltet "$TCMS_API_CONTAINER"
      ;;
  esac
  dienst_rotation_status tcms
  tcms_status_code_key_rotation
  if dienst_restore_offen tcms; then
    printf 'Wiederherstellung: NICHT ABGESCHLOSSEN (begonnen %s, aus %s); kein gueltiger Stand, weiter mit ./taxtronik tcms restore\n' \
      "$(dienst_restore_merker_wert tcms begonnen)" "$(dienst_restore_merker_wert tcms quelle)"
  elif tcms_restore_laeuft; then
    printf 'Wiederherstellung: laeuft gerade\n'
  fi
}

# Code-Schluessel im Status: Anzahl, Kennungen (csk:…) und Formatpruefung,
# nie ein Wert.
tcms_status_code_key() {
  local list="${TCMS_CODE_SCHLUESSEL:-}" problem
  problem="$(tcms_code_key_problem "$list")"
  if [[ "$problem" == "fehlt" ]]; then
    printf 'Code-Schluessel  : fehlt (./taxtronik tcms setup managed)\n'
  elif [[ -n "$problem" ]]; then
    printf 'Code-Schluessel  : UNGUELTIG (%s)\n' "$problem"
  else
    printf 'Code-Schluessel  : %s Eintrag/Eintraege (%s), Format gueltig; signiert: %s\n' \
      "$(tcms_list_count "$list")" "$(tcms_code_key_ids "$list")" "$(tcms_code_key_id "${list%%,*}")"
  fi
}

tcms_status_code_key_rotation() {
  local due when
  [[ -e "$TCMS_CODE_KEY_ROTATION_STATE" ]] || return 0
  if ! tcms_code_key_rotation_state lesen; then
    printf 'Code-Rotation    : Zustand %s (%s)\n' "$_ROT_PROBLEM" "$TCMS_CODE_KEY_ROTATION_STATE"
    return 0
  fi
  if [[ "$_ROT_PHASE" == "prepared" ]]; then
    printf 'Code-Rotation    : Start unterbrochen (%s -> %s); fortsetzen mit ./taxtronik tcms rotate-code-key\n' \
      "$_ROT_OLD" "$_ROT_NEW"
    return 0
  fi
  due="$(tcms_code_key_rotation_due)"
  when="ab"
  (( $(tcms_now) < due )) || when="faellig seit"
  printf 'Code-Rotation    : seit %s (%s -> %s); Abschluss %s %s mit ./taxtronik tcms rotate-code-key --finish\n' \
    "$(tcms_format_epoch "$_ROT_SEIT")" "$_ROT_OLD" "$_ROT_NEW" "$when" "$(tcms_format_epoch "$due")"
}

cmd_tcms() {
  local sub="${1:-help}"
  shift || true
  case "$sub" in
    setup) cmd_tcms_setup "$@" ;;
    status) cmd_tcms_status ;;
    rotate-token) cmd_tcms_rotate token "$@" ;;
    rotate-key) cmd_tcms_rotate key "$@" ;;
    rotate-code-key) cmd_tcms_rotate_code_key "$@" ;;
    disable) cmd_tcms_disable ;;
    backup) cmd_tcms_backup "$@" ;;
    backup-schedule) dienst_cmd_backup_schedule tcms "$@" ;;
    restore) cmd_tcms_restore "$@" ;;
    help|-h|--help)
      cat <<'USAGE'
./taxtronik tcms setup [managed|external|disabled] [--no-start]
./taxtronik tcms status
./taxtronik tcms rotate-token     Dienst-Token mit Ueberlappung tauschen (managed)
./taxtronik tcms rotate-key       Akteursschluessel mit Ueberlappung tauschen (managed, >= 5 min)
                                  beide: --aufrufer kanzlei (Standard) oder --aufrufer portal
./taxtronik tcms rotate-code-key [--start]   Code-Schluessel: NEU,ALT setzen, tcms-api neu starten
./taxtronik tcms rotate-code-key --finish    ALT entfernen, fruehestens 7 Tage nach dem Start
./taxtronik tcms rotate-code-key --finish --force --confirm-expiry OFFENE_CODES_LAUFEN_AB
./taxtronik tcms disable          Tax-CMS abschalten (Volume bleibt)
./taxtronik tcms backup           TCMS-Datenbank sichern (backups/ + Backup-Bucket)
./taxtronik tcms backup --zeitplan  Taeglicher Lauf aus der crontab (backups/tcms-zeitplan/, Rotation)
./taxtronik tcms backup-schedule [status|install|remove]  Zeitplan der TCMS-Sicherung (Host-Cron)
./taxtronik tcms restore --file <dump> --confirm-overwrite RESTORE_TCMS_DATABASE
USAGE
      ;;
    *) die "Unbekanntes tcms-Kommando: $sub (./taxtronik tcms help)" ;;
  esac
}
