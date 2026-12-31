#!/usr/bin/env bash
# =============================================================================
# Verwaltete Dienste (Tax-CMS, fibu) — Teil der Operator-CLI (./taxtronik).
#
# Gemeinsamer Betrieb: Release-Pins, Zugangswerte, Rotation, Datenbankstand,
# Sicherung, Zeitplan, Wiederherstellung und doctor. Das erste Argument jeder
# dienst_*-Funktion ist der Dienst (tcms oder fibu). Hier steht keine Abfrage
# auf einen bestimmten Dienst; worin sie sich unterscheiden, sagen tcms.sh und
# fibu.sh:
# - Angaben in DIENST[<dienst>.<name>] (Texte, Rollen, Reihenfolgen),
# - Konstanten und Umgebungswerte mit dem Praefix TCMS_ bzw. FIBU_,
# - Funktionen wie <dienst>_restart_api, die hier ueber ihren Namen laufen.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# Angaben je Dienst, gesetzt am Anfang von tcms.sh und fibu.sh:
#   name, titel       TCMS und Tax-CMS bzw. fibu, fuer Meldungen
#   pins              Pins im Release-Commit, Pfad fuer `git show <commit>:<pfad>`
#   rollen            Images in der Reihenfolge von Anzeige und Vergleich
#   prueffolge        dieselben in der Reihenfolge von Pruefung und Bezug
#   digests           Zahlwort zu den Rollen
#   image_werte       .env-Schluessel der Images, Version zuerst
#   dienste           was nach der Migration startet
#   rueckfall         Funktion, die sie mit anderen image_werte startet
#   container, netze  was `disable` entfernt, in dieser Reihenfolge
#   stoppzeit         Sekunden bis zum harten Ende eines Containers
#   startsperre       Funktion, die bei offener Wiederherstellung abbricht;
#                     ihr Argument nennt die Folge
#   ohne_daten        Datenbankstaende (dienst_db_bestand), mit denen ein
#                     Sicherungsstempel widerlegt sein kann
#   zeitplan          Zeitangabe der crontab fuer die taegliche Sicherung
#   ausgangsnetz      das eine Netz, das nicht internal ist (falls vorhanden)
#   verschieden_von   Dienst, dessen Token und Schluessel hier nicht gelten
#                     duerfen (falls doctor sie dann schon kennt)
#   *_ohne_api        nur, wenn ein fehlender API-Digest eine eigene Meldung hat
# Alle uebrigen sind Bausteine von Meldungen.
declare -gA DIENST=()

# ---------------------------------------------------------------------------
# Besitzvertrag
# ---------------------------------------------------------------------------
# Leer heisst disabled: Bestandsinstallationen ohne den Dienst bleiben
# unveraendert. Jeder andere Wert ist ein Konfigurationsfehler (rc 1), nie
# still disabled.
dienst_deployment_mode() {
  local key="${1^^}_DEPLOYMENT"
  local configured="${!key:-$(get_env "$key")}"
  case "$configured" in
    managed|external|disabled) printf '%s' "$configured" ;;
    "") printf 'disabled' ;;
    *) return 1 ;;
  esac
}

dienst_managed() { [[ "$("${1}_deployment_mode" 2>/dev/null)" == "managed" ]]; }

dienst_container_laeuft() {
  [[ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || true)" == "true" ]]
}

# ---------------------------------------------------------------------------
# Release-Pins der Images
# ---------------------------------------------------------------------------
# Liest die Pins aus genau einem Commit, nie aus dem Arbeitsbaum, nach _PIN:
# version und je Rolle der Digest. Alle leer: Der Stand verankert keinen Release
# des Dienstes. rc 1 (und leeres _PIN) bei fehlender Datei oder Formatfehler.
dienst_pins_lesen() {
  local d="$1" commit="$2" p="${1^^}_RELEASE" pfad="${DIENST[$1.pins]}" content line key role
  local -A wert=()
  local -a keys=("${1^^}_RELEASE_VERSION")
  declare -gA _PIN=()
  for role in ${DIENST[$d.rollen]}; do keys+=("${p}_${role^^}_DIGEST"); done
  [[ "$commit" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || {
    printf 'FEHLER: %s-Pins brauchen einen vollstaendigen Commit-SHA.\n' "${DIENST[$d.name]}" >&2
    return 1
  }
  content="$(git -C "$ROOT" show "${commit}:${pfad}" 2>/dev/null)" || {
    printf 'FEHLER: %s fehlt im Commit %s.\n' "$pfad" "${commit:0:12}" >&2
    return 1
  }
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ ! "$line" =~ ^([A-Z_]+)=(.*)$ || " ${keys[*]} " != *" ${BASH_REMATCH[1]} "* ]]; then
      printf 'FEHLER: %s enthaelt eine unbekannte Zeile.\n' "$pfad" >&2
      return 1
    fi
    key="${BASH_REMATCH[1]}"
    if [[ -n "${wert[$key]+x}" ]]; then
      printf 'FEHLER: %s nennt %s mehrfach.\n' "$pfad" "$key" >&2
      return 1
    fi
    wert[$key]="${BASH_REMATCH[2]}"
  done <<<"$content"
  for key in "${keys[@]}"; do
    [[ -n "${wert[$key]+x}" ]] || { printf 'FEHLER: %s nennt %s nicht.\n' "$pfad" "$key" >&2; return 1; }
  done
  dienst_pins_pruefen "$d" wert || return 1
  _PIN[version]="${wert[${p}_VERSION]}"
  for role in ${DIENST[$d.rollen]}; do _PIN[$role]="${wert[${p}_${role^^}_DIGEST]}"; done
}

# $2: Name der Tabelle mit den gelesenen Werten.
dienst_pins_pruefen() {
  local d="$1" p="${1^^}_RELEASE" pfad="${DIENST[$1.pins]}" role digest gesehen=" " gueltig=1
  local -n _werte="$2"
  local -a leer=()
  for role in "${!_werte[@]}"; do [[ -n "${_werte[$role]}" ]] || leer+=("$role"); done
  (( ${#leer[@]} < ${#_werte[@]} )) || return 0
  if [[ -z "${_werte[${p}_API_DIGEST]}" && -n "${DIENST[$d.pin_ohne_api]:-}" ]]; then
    printf 'FEHLER: %s: %s\n' "$pfad" "${DIENST[$d.pin_ohne_api]}" >&2
    return 1
  fi
  [[ "${_werte[${p}_VERSION]}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || gueltig=0
  for role in ${DIENST[$d.rollen]}; do
    digest="${_werte[${p}_${role^^}_DIGEST]}"
    [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$gesehen" != *" $digest "* ]] || gueltig=0
    gesehen+="$digest "
  done
  (( gueltig == 0 )) || return 0
  printf 'FEHLER: %s: Version X.Y.Z und %s verschiedene sha256-Digests erwartet (oder alle leer).\n' \
    "$pfad" "${DIENST[$d.digests]}" >&2
  return 1
}

# Uebertraegt _PIN in die Image-Werte des Dienstes: "$2 <NAME> <WERT>" je Wert.
dienst_pins_uebernehmen() {
  local p="${1^^}" role
  local -a werte=("${1^^}_VERSION" "${_PIN[version]:-}")
  for role in ${DIENST[$1.rollen]}; do
    werte+=("${p}_${role^^}_DIGEST_SUFFIX" "${_PIN[$role]:+@${_PIN[$role]}}")
  done
  "$2" "${werte[@]}"
}

dienst_exportieren() { while (( $# > 0 )); do export "$1=$2"; shift 2; done; }

dienst_image() {
  local prefix="${TAXTRONIK_IMAGE_PREFIX:-taxtronik}" version="${1^^}_VERSION"
  printf '%s/%s-%s:%s%s' "${prefix%/}" "$1" "$2" "${!version:-}" "$(tcms_effective_env "${1^^}_${2^^}_DIGEST_SUFFIX")"
}

# Teil des Compose-Guards (ensure_compose_image_pinning, Release-Kanal): Ein
# verwalteter Dienst laeuft nur mit Digests aus dem signierten Release-Stand.
# Ausserhalb von deploy/update/rollback sind das die Pins des verifizierten
# Last-Good-Commits aus STATE; waehrend einer Aktivierung die aus dem signiert
# verifizierten Ziel-Commit gestagten Prozesswerte (dienst_stage_release_pins).
dienst_ensure_image_pinning() {
  local d="$1" commit="$2" p="${1^^}" name="${DIENST[$1.name]}" nein="Registry-Compose verweigert:" mode version role key suffix abweichung=""
  mode="$("${d}_deployment_mode")" || die "$nein ${p}_DEPLOYMENT muss managed, external oder disabled sein."
  [[ "$mode" == "managed" ]] || return 0
  version="$(tcms_effective_env "${p}_VERSION")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
    die "$nein ${p}_VERSION muss die $name-Version X.Y.Z aus dem signierten Release-Stand sein."
  for role in ${DIENST[$d.prueffolge]}; do
    key="${p}_${role^^}_DIGEST_SUFFIX"
    suffix="$(tcms_effective_env "$key")"
    [[ -n "$suffix" || -z "${DIENST[$d.guard_ohne_$role]:-}" ]] || die "$nein ${DIENST[$d.guard_ohne_$role]}"
    [[ "$suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || \
      die "$nein $key fehlt/ist ungueltig. Erst signierten Release-Vertrag via deploy/update aufloesen."
  done
  [[ "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-0}" == "1" ]] && return 0
  dienst_pins_lesen "$d" "$commit" || die "$nein $name-Pins des verifizierten Release-Commits sind nicht lesbar."
  [[ -n "${_PIN[version]}" ]] || \
    die "$nein Der verifizierte Release-Stand verankert kein $name-Release; ${p}_DEPLOYMENT=managed ist so nicht betreibbar (./taxtronik $d disable oder Update auf einen Release mit $name)."
  [[ "$version" == "${_PIN[version]}" ]] || abweichung=1
  for role in ${DIENST[$d.rollen]}; do
    [[ "$(tcms_effective_env "${p}_${role^^}_DIGEST_SUFFIX")" == "@${_PIN[$role]}" ]] || abweichung=1
  done
  [[ -z "$abweichung" ]] || \
    die "$nein $name-Images in .env/Prozess weichen vom signierten Release-Stand ab. deploy/update/rollback verwenden."
}

# Images bereitstellen: Release-Kanal zieht per Digest (Docker prueft den
# Inhalt gegen den Digest) und prueft das Versionslabel; Source-Kanal
# verlangt lokal gebaute Tags.
dienst_provide_images() {
  local d="$1" p="${1^^}" name="${DIENST[$1.name]}" role suffix ref label
  local version="${1^^}_VERSION"
  "${d}_managed" || return 0
  [[ -n "${!version:-}" ]] || die "$version fehlt; managed ist ohne $name-Image nicht betreibbar."
  # Vor jedem Registry-Zugriff: ohne API-Digest kein Teilbezug.
  if images_from_registry && [[ -n "${DIENST[$d.bezug_ohne_api]:-}" && -z "$(tcms_effective_env "${p}_API_DIGEST_SUFFIX")" ]]; then
    die "${DIENST[$d.bezug_ohne_api]}"
  fi
  for role in ${DIENST[$d.prueffolge]}; do
    suffix="$(tcms_effective_env "${p}_${role^^}_DIGEST_SUFFIX")"
    ref="$(dienst_image "$d" "$role")"
    if images_from_registry; then
      [[ "$suffix" =~ ^@sha256:[0-9a-f]{64}$ ]] || die "$d-$role ohne Digest aus dem signierten Release-Stand verweigert."
      info "$name-Image per Digest beziehen: $ref"
      docker pull "$ref" >/dev/null || die "$d-$role konnte nicht bezogen werden (Registry-Zugang pruefen)."
      label="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$ref" 2>/dev/null || true)"
      [[ "$label" == "${!version}" ]] || \
        die "$d-$role-Label version=$label stimmt nicht mit der signierten $name-Version ${!version} ueberein."
    else
      [[ -z "$suffix" ]] || die "Source-Kanal: $name-Digest-Suffixe muessen leer sein (lokale Images)."
      docker image inspect "$ref" >/dev/null 2>&1 || die "Lokales Image $ref fehlt. $("${d}_bauhinweis" "$role" "$ref")"
    fi
  done
}

# ---------------------------------------------------------------------------
# Release-Vertrag: deploy, update, rollback
# ---------------------------------------------------------------------------
# Exportiert die Pins eines signiert verifizierten Commits fuer den laufenden
# Prozess, wie stage_release_contract die Web-/Worker-Digests. .env und STATE
# aendern sich erst mit dem Last-Good-Vertrag (commit_release_contract). Nur der
# verwaltete Modus braucht die Pins: Fehlen sie, bricht der Ablauf vor jedem
# Backup, jeder Migration und jedem Containerwechsel ab.
dienst_stage_release_pins() {
  local d="$1" commit="$2" p="${1^^}" name="${DIENST[$1.name]}" mode
  mode="$("${d}_deployment_mode")" || die "${p}_DEPLOYMENT muss managed, external oder disabled sein."
  if ! dienst_pins_lesen "$d" "$commit" && [[ "$mode" == "managed" ]]; then
    die "$name-Pins im signierten Release-Commit ${commit:0:12} sind nicht lesbar; verwaltetes ${DIENST[$d.titel]} verweigert."
  fi
  [[ -n "${_PIN[version]:-}" || "$mode" != "managed" ]] || \
    die "Der signierte Release-Stand ${commit:0:12} verankert kein $name-Release; ${p}_DEPLOYMENT=managed ist damit nicht betreibbar (./taxtronik $d disable oder anderen Release waehlen). Es wurde nichts veraendert."
  dienst_pins_uebernehmen "$d" dienst_exportieren
}

# deploy/update: Datenbank -> Migration -> Dienste mit den gestagten Images.
# Wird ein neuer Dienst nicht gesund, startet der Last-Good-Stand aus .env
# wieder; der Ablauf bricht dann ab, STATE bleibt Last-Good.
dienst_start_for_deploy() {
  local d="$1" key
  local -a bisher=() neu=()
  "${d}_managed" || return 0
  for key in ${DIENST[$d.image_werte]}; do bisher+=("$(get_env "$key")"); done
  "${d}_migrieren" "deploy/update verweigert."
  if "${d}_dienste_starten"; then
    "${d}_ensure_backup_schedule"
    return 0
  fi
  warn "${DIENST[$d.neu_ungesund]}"
  for key in ${DIENST[$d.image_werte]}; do neu+=("${!key:-}"); done
  if [[ -n "${bisher[0]}" && "${bisher[*]}" != "${neu[*]}" ]]; then
    "${DIENST[$d.rueckfall]}" "${bisher[@]}" || warn "${DIENST[$d.rueckfall_ungesund]}"
  fi
  return 1
}

# Rollback: Das Ziel muss den verwalteten Dienst kennen; im Release-Kanal gelten
# die Pins seines signiert verifizierten Commits. Merkt den Last-Good-Stand fuer
# die Wiederherstellung (rollback_failure_recover).
dienst_prepare_rollback() {
  local d="$1" target_commit="$2" current_commit="$3" p="${1^^}" role
  local version="${1^^}_VERSION" gut="_TAXTRONIK_ROLLBACK_LAST_GOOD_${1^^}"
  export "_TAXTRONIK_ROLLBACK_${p}_CHANGED=0"
  "${d}_managed" || return 0
  "${DIENST[$d.startsperre]}" "Rollback verweigert."
  git -C "$ROOT" cat-file -e "${target_commit}:infra/compose/docker-compose.$d.yml" 2>/dev/null || \
    die "Rollback-Ziel ${target_commit:0:12} kennt das verwaltete ${DIENST[$d.titel]} nicht; zuerst ./taxtronik $d disable (Daten bleiben im Volume $d-db-data)."
  declare -gA _PIN=()
  if images_from_registry; then dienst_pins_lesen "$d" "$current_commit" || true
  else _PIN[version]="${!version:-}"; fi
  export "${gut}_VERSION=${_PIN[version]:-}"
  for role in ${DIENST[$d.rollen]}; do export "${gut}_${role^^}=${_PIN[$role]:+@${_PIN[$role]}}"; done
  if images_from_registry; then "${d}_stage_release_pins" "$target_commit"; fi
}

# Rollback-Aktivierung mit den Ziel-Images, ohne Migrationsschritt (Rollback
# migriert nie). Vor app/worker, damit ein Fehler vor der Writer-Aktivierung
# abbricht.
dienst_rollback_activate() {
  "${1}_managed" || return 0
  export "_TAXTRONIK_ROLLBACK_${1^^}_CHANGED=1"
  "${1}_dienste_starten" || \
    die "Rollback abgebrochen: ${DIENST[$1.dienste]} mit den Images des Ziel-Releases nicht healthy."
}

dienst_rollback_recover() {
  local d="$1" geaendert="_TAXTRONIK_ROLLBACK_${1^^}_CHANGED" role name="_TAXTRONIK_ROLLBACK_LAST_GOOD_${1^^}_VERSION"
  local -a gut
  [[ "${!geaendert:-0}" == "1" && -n "${!name:-}" ]] || return 0
  gut=("${!name}")
  for role in ${DIENST[$d.rollen]}; do
    name="_TAXTRONIK_ROLLBACK_LAST_GOOD_${d^^}_${role^^}"
    gut+=("${!name:-}")
  done
  "${DIENST[$d.rueckfall]}" "${gut[@]}" || \
    warn "Last-Good-${DIENST[$d.last_good]} konnte nicht wiederhergestellt werden; ./taxtronik $d status pruefen."
}

# Aufruf: <dienst> <befehl> <image_werte...>. Rueckfall auf Last-Good: Die Werte
# gelten nur fuer diesen Befehl (lokal, fuer Compose exportiert).
dienst_mit_images() {
  local d="$1" befehl="$2" key
  shift 2
  for key in ${DIENST[$d.image_werte]}; do
    local -x "$key=${1:-}"
    shift || true
  done
  "$befehl"
}

# ---------------------------------------------------------------------------
# Konfiguration je Modus (ohne Rotation vorhandener Geheimnisse)
# ---------------------------------------------------------------------------
# Image-Werte im Release-Kanal: Pins des verifizierten Last-Good-Commits
# (STATE). Vor der Erstinstallation setzt deploy sie aus dem signierten Stand.
dienst_set_images_from_state() {
  local d="$1" name="${DIENST[$1.name]}"
  images_from_registry || return 0
  tcms_installed || return 0
  dienst_pins_lesen "$d" "$(state_value current_commit)" || die "$name-Pins des installierten Release-Stands sind nicht lesbar."
  [[ -n "${_PIN[version]}" ]] || \
    die "Der installierte Release verankert kein $name-Release; managed ist erst nach einem Update auf einen Release mit $name moeglich."
  dienst_pins_uebernehmen "$d" "${d}_set"
}

dienst_images_festlegen() {
  local d="$1" version="${1^^}_VERSION"
  if images_from_registry; then
    "${d}_set_images_from_state"
    return 0
  fi
  prompt "Lokaler ${DIENST[$d.name]}-Image-Tag (taxtronik/$d-api:<tag>, Source-Kanal)" "$version" ""
  tcms_valid_local_tag "${!version:-}" || \
    die "$version muss im Source-Kanal einen lokal gebauten Tag nennen (nicht latest)."
  declare -gA _PIN=([version]="${!version}")
  dienst_pins_uebernehmen "$d" "${d}_set"
}

dienst_managed_eintragen() {
  local p="${1^^}" url="${1^^}_MANAGED_URL"
  "${1}_set" "${p}_URL" "${!url}" "${p}_DEPLOYMENT" managed
}

# Fehlende DB-Passwoerter erzeugen. Vorhandene bleiben: Das Superuser-Passwort
# gilt ab dem ersten Start des Volumes, die Rollenpasswoerter gleicht der
# Migrationsschritt an (Rotation: docs/operations/secret-rotation.md). Jedes
# Passwort hat genau einen Zweck.
dienst_ensure_db_passwords() {
  local d="$1" key value name
  for key in "${1^^}"_DB_{SUPERUSER,OWNER,APP}_PASSWORD; do
    [[ -z "${!key:-}" ]] || continue
    value="$(rand_b64 32)"
    for name in POSTGRES_PASSWORD {TCMS,FIBU}_DB_{SUPERUSER,OWNER,APP}_PASSWORD; do
      [[ "$value" != "${!name:-}" ]] || value=""
    done
    fibu_valid_db_password "$value" || die "Getrenntes Passwort fuer $key konnte nicht sicher erzeugt werden."
    "${d}_set" "$key" "$value"
    info "$key erzeugt."
  done
}

# Dienst-Token fuer managed: erzeugen, wenn es fehlt; ein vorhandenes muss zur
# Liste passen (keine stille Reparatur).
dienst_ensure_token() {
  local d="$1" p="${1^^}" token
  local -n _wert="${1^^}_SERVICE_TOKEN" _liste="${1^^}_SERVICE_TOKENS"
  if [[ -z "${_wert:-}" ]]; then
    [[ -z "${_liste:-}" ]] || die "${p}_SERVICE_TOKEN fehlt, ${p}_SERVICE_TOKENS ist gesetzt: Konfiguration klaeren (./taxtronik doctor)${DIENST[$d.zugang_neu]:-}."
    token="$(dienst_token_erzeugen)"
    "${d}_set" "${p}_SERVICE_TOKEN" "$token" "${p}_SERVICE_TOKENS" "$token"
    info "${DIENST[$d.name]}-Dienst-Token erzeugt."
  elif [[ -z "${_liste:-}" ]]; then
    tcms_valid_token "$_wert" || die "${p}_SERVICE_TOKEN hat kein gueltiges Format; ./taxtronik $d rotate-token nach Korrektur."
    "${d}_set" "${p}_SERVICE_TOKENS" "$_wert"
  fi
}

# Verschieden von den laufenden Tokens beider Dienste.
dienst_token_erzeugen() { tcms_generate_token "${TCMS_SERVICE_TOKEN:-}" "${FIBU_SERVICE_TOKEN:-}"; }

# Neues Akteurspaar; _TCMS_GEN_PUBLIC nennt danach den oeffentlichen Teil.
dienst_keypair_anlegen() {
  local d="$1" p="${1^^}"
  tcms_generate_keypair ""
  "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_TCMS_GEN_PRIVATE" "${p}_ACTOR_KEY_ID" "$_TCMS_GEN_KID"
  unset _TCMS_GEN_PRIVATE
  info "Ed25519-Akteursschluessel${DIENST[$d.schluessel_fuer]:-} erzeugt (kid $_TCMS_GEN_KID)."
}

# Eigener oeffentlicher Schluessel fuer die Betreiber eines externen Dienstes.
# Oeffentlich und damit ausgebbar; der private Schluessel bleibt hier.
dienst_print_public_key_entry() {
  local p="${1^^}" public
  public="$(tcms_public_key_for_private "$(tcms_effective_env "${p}_ACTOR_PRIVATE_KEY")")" || return 0
  # Wie info: Nicht schreibbar (volle Platte) bricht die schon wirksame Einrichtung nicht ab.
  printf '\nOeffentlicher Akteursschluessel fuer das externe %s (an %s_ACTOR_PUBLIC_KEYS anhaengen):\n' "${DIENST[$1.titel]}" "$p" || true
  printf '  %s=%s\n\n' "$(tcms_effective_env "${p}_ACTOR_KEY_ID")" "$public" || true
}

# external: Der oeffentliche Schluessel liegt beim Betreiber des externen
# Dienstes. Ein stillschweigend neues Paar wuerde dort abgewiesen; deploy/update
# brechen deshalb ab und nennen, was fehlt.
# $2: woher der bisherige Schluessel zurueckkommt.
dienst_assert_external_keypair() {
  local d="$1" p="${1^^}" titel="${DIENST[$1.titel]}" public
  local private="${1^^}_ACTOR_PRIVATE_KEY" kid="${1^^}_ACTOR_KEY_ID"
  tcms_valid_private_key "${!private:-}" || \
    die "$private fehlt oder ist ungueltig; bei ${p}_DEPLOYMENT=external wird er nicht ersetzt. $2 zuruecklegen oder ein neues Paar anlegen und beim externen $titel hinterlegen: ./taxtronik $d setup external."
  if ! tcms_valid_kid "${!kid:-}"; then
    public="$(tcms_public_key_for_private "${!private}" 2>/dev/null)" || public=""
    die "$kid fehlt oder ist ungueltig; bei ${p}_DEPLOYMENT=external wird der vorhandene Schluessel nicht ersetzt. Die Kennung steht beim externen $titel in ${p}_ACTOR_PUBLIC_KEYS vor dem oeffentlichen Schluessel ${public:-(openssl fehlt)}; als $kid in $ENVFILE eintragen. Ist er dort nicht hinterlegt: ./taxtronik $d setup external (neues Paar)."
  fi
}

dienst_configure_external() {
  local d="$1" p="${1^^}" titel="${DIENST[$1.titel]}" url token intern="${1^^}_MANAGED_URL"
  "${d}_zugang_laden"
  url="${1^^}_URL"; url="${!url:-}"
  token="${1^^}_SERVICE_TOKEN"; token="${!token:-}"
  [[ "${url%/}" != "${!intern}" ]] || url=""
  if [[ -z "$url" && -t 0 ]]; then
    read -rp "URL des externen $titel (${DIENST[$d.url_form]}, aus den TaxTronik-Containern erreichbar): " url || true
  fi
  "${d}_valid_external_url" "$url" || die "Externe ${p}_URL muss ${DIENST[$d.url_regel]} sein."
  if ! tcms_valid_token "$token" && [[ -t 0 ]]; then
    read -rsp "Dienst-Token des externen $titel (wird nicht angezeigt): " token || true
    printf '\n'
  fi
  tcms_valid_token "$token" || die "Dienst-Token fehlt oder hat kein gueltiges Format (32-512 Zeichen, kein Platzhalter)."
  "${d}_external_keypair_anlegen"
  # Dienstseitige Listen (TOKENS, PUBLIC_KEYS) gehoeren dem externen Betreiber.
  "${d}_set" "${p}_URL" "${url%/}" "${p}_SERVICE_TOKEN" "$token" \
    "${p}_SERVICE_TOKENS" "" "${p}_ACTOR_PUBLIC_KEYS" "" "${p}_DEPLOYMENT" external
  dienst_print_public_key_entry "$d"
}

# Nicht-interaktiver Teil von deploy/update (prepare_env_interactive). Ein
# fehlender Modus wird als disabled persistiert, damit ein normales Update nie
# nachfragt; einschalten nur bewusst per ./taxtronik <dienst> setup oder im
# Initialsetup.
dienst_configure_for_env() {
  local d="$1" key="${1^^}_DEPLOYMENT" url="${1^^}_URL" intern="${1^^}_MANAGED_URL" mode
  mode="$("${d}_deployment_mode")" || die "$key muss managed, external oder disabled sein."
  [[ "$mode" == "disabled" ]] || "${d}_zugang_laden"
  case "$mode" in
    disabled) [[ -n "$(get_env "$key")" ]] || set_env "$key" disabled ;;
    managed)
      # deploy/update enden hier, bevor sie etwas veraendern.
      "${DIENST[$d.startsperre]}" "deploy/update verweigert."
      "${d}_ensure_geheimnisse"
      [[ "${!url:-}" == "${!intern}" ]] || "${d}_set" "$url" "${!intern}"
      ;;
    external) "${d}_assert_external_keypair" ;;
  esac
}

# ---------------------------------------------------------------------------
# Container-Lebenszyklus (managed)
# ---------------------------------------------------------------------------
dienst_db_starten() {
  info "${DIENST[$1.name]}-Datenbank starten"
  compose --profile "$1" up -d --no-deps "$1-db" || die "$1-db konnte nicht gestartet werden."
  "${1}_wait_db_healthy"
}

# Bleibt der Dienst gestoppt (offene Wiederherstellung), ist das kein Fehler:
# Der Wiederanlauf nach einem Full-Backup startet danach noch die Konsole.
dienst_restart_service() {
  local d="$1" service="$2" timeout="${3:-180}"
  if "${d}_bleibt_gestoppt" "$service"; then return 0; fi
  info "$service neu starten und Healthcheck abwarten"
  compose --profile "$d" up -d --no-deps --force-recreate --wait --wait-timeout "$timeout" "$service" || {
    dienst_diagnose "$d" "$service"
    return 1
  }
}

dienst_diagnose() {
  compose --profile "$1" ps "$2" >&2 || true
  compose --profile "$1" logs --no-color --tail 80 "$2" >&2 || true
}

# App und Worker mit der aktuellen Umgebung neu erzeugen (Netze, Zugangswerte).
dienst_restart_writers() {
  info "App und Worker mit neuer ${DIENST[$1.name]}-Konfiguration neu starten"
  compose up -d --no-deps --force-recreate --wait --wait-timeout 300 app worker || \
    die "App/Worker konnten nicht neu gestartet werden."
  smoke_app || die "App nach dem Neustart nicht healthy."
}

# Aktiviert einen verwalteten Dienst auf einer laufenden Installation.
dienst_activate() {
  dienst_provide_images "$1"
  "start_${1}_services"
  dienst_restart_writers "$1"
}

# Entfernt Container und Netze. Das Volume <dienst>-db-data bleibt immer
# erhalten (Daten, Rollen und Superuser-Passwort).
dienst_remove_containers() {
  local container network
  for container in ${DIENST[$1.container]}; do
    docker inspect "$container" >/dev/null 2>&1 || continue
    info "Container $container stoppen und entfernen"
    docker stop --time "${DIENST[$1.stoppzeit]}" "$container" >/dev/null || warn "$container liess sich nicht stoppen."
    docker rm "$container" >/dev/null || warn "$container liess sich nicht entfernen."
  done
  for network in ${DIENST[$1.netze]}; do
    docker network inspect "$network" >/dev/null 2>&1 || continue
    docker network rm "$network" >/dev/null || warn "Netz $network ist noch belegt; nach dem Neustart von app/worker erneut '$1 disable' ausfuehren."
  done
}

# ---------------------------------------------------------------------------
# Stand der Datenbank (live, nur lesend, als Superuser im Container)
# ---------------------------------------------------------------------------
# $3: Datenbank (Standard: die des Dienstes).
dienst_db_query() {
  local container="${1^^}_DB_CONTAINER"
  docker exec "${!container}" psql -X -q -U "$1" -d "${3:-$1}" -v ON_ERROR_STOP=1 -tA -c "$2"
}

# SQL von stdin in der Datenbank postgres.
dienst_db_psql() {
  local container="${1^^}_DB_CONTAINER"
  docker exec -i "${!container}" psql -X -q -U "$1" -d postgres -v ON_ERROR_STOP=1
}

# Zustand der Datenbank: fehlt, unlesbar (Server antwortet, sie nicht), schema,
# leer (keine Tabelle) oder fremd (Tabellen ohne Migrationsstand). rc 1: Server
# nicht abfragbar. Meldungen des Servers gehen nach stderr. pg_isready im
# Healthcheck meldet auch eine fehlende Datenbank als gesund.
dienst_db_bestand() {
  local d="$1"
  case "$(dienst_db_query "$d" "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$d')" postgres || true)" in
    t) ;;
    f) printf 'fehlt'; return 0 ;;
    *) return 1 ;;
  esac
  case "$(dienst_db_query "$d" "SELECT to_regclass('public._prisma_migrations') IS NOT NULL" || true)" in
    t) printf 'schema'; return 0 ;;
    f) ;;
    *) printf 'unlesbar'; return 0 ;;
  esac
  case "$(dienst_db_query "$d" "SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%')" || true)" in
    t) printf 'fremd' ;;
    f) printf 'leer' ;;
    *) printf 'unlesbar' ;;
  esac
}

# Rollen der Datenbank vor pg_restore aus .env bzw. Ablage anlegen oder
# angleichen, Attribute wie im Rollen-Bootstrap der Dienste: <dienst>_owner ohne
# BYPASSRLS, <dienst>_app zusaetzlich NOINHERIT und nie Mitglied von
# <dienst>_owner. Passwoerter nur als SQL-Literal im stdin von psql. Rechte und
# Pruefung stellt danach der Migrationsschritt her.
dienst_sync_roles_from_env() {
  local d="$1" owner="${1^^}_DB_OWNER_PASSWORD" app="${1^^}_DB_APP_PASSWORD" owner_pw app_pw
  require_env "$owner" "$app"
  owner_pw="$(sql_literal "${!owner}")"
  app_pw="$(sql_literal "${!app}")"
  info "${DIENST[$d.name]}-Rollen ${d}_owner/${d}_app aus .env angleichen"
  {
    _sync_login_role_sql "${d}_owner" \
      "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS" "$owner_pw"
    _sync_login_role_sql "${d}_app" \
      "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT" "$app_pw"
    printf "DO \$\$ BEGIN IF pg_catalog.pg_has_role('%s_app', '%s_owner', 'MEMBER') THEN REVOKE %s_owner FROM %s_app; END IF; END \$\$;\n" "$d" "$d" "$d" "$d"
  } | dienst_db_psql "$d"
}

# ---------------------------------------------------------------------------
# Rotation mit Ueberlappung und Wiederaufnahme
# ---------------------------------------------------------------------------
# Zustaende, Uebergaenge und Zustandsdatei (ohne Geheimnisse, 0600): betrieb.mts.
# Neue Geheimnisse liegen bis zur Umstellung als *_NEXT in der .env bzw. Ablage
# (0600), nie in dieser Datei. Hier stehen die Schritte zwischen den Zustaenden.
#
# Akteursbestaetigungen leben <= 120 s; der alte oeffentliche Schluessel bleibt
# >= 5 Minuten nach dem Neustart von app/worker gelistet. Tokens: keine Wartezeit
# (alte Prozesse existieren nach dem Neustart nicht mehr).
declare -gA DIENST_ROTATION_MIN_WAIT=([key]=300 [token]=0)

# rotation_zustand <befehl> <datei> <argument>...: Zustand nach _ROT_*;
# _ROT_SEIT ist der Beginn der Wartezeit, bis dahin leer. rc 1: abgelehnt, Grund
# in _ROT_PROBLEM; rc 2: nicht lesbar oder nicht geschrieben, Ursache auf stderr.
rotation_zustand() {
  local ausgabe rc=0
  _ROT_PROBLEM=""
  ausgabe="$(betrieb rotation "$@")" || rc=$?
  if (( rc == 0 )); then
    read -r _ROT_KIND _ROT_PHASE _ROT_OLD _ROT_NEW _ _ROT_SEIT <<<"$ausgabe"
  else
    _ROT_PROBLEM="${ausgabe:-nicht lesbar}"
  fi
  return "$rc"
}

dienst_rotation_lesen() {
  local datei="${1^^}_ROTATION_STATE"
  rotation_zustand lesen "${!datei}" dienst || \
    die "${DIENST[$1.name]}-Rotationszustand $_ROT_PROBLEM: ${!datei}; nicht raten, manuell pruefen."
}

# dienst_rotation_schritt <dienst> <befehl> <argument>...
dienst_rotation_schritt() {
  local d="$1" befehl="$2" datei="${1^^}_ROTATION_STATE" rc=0
  shift 2
  rotation_zustand "$befehl" "${!datei}" "$@" || rc=$?
  (( rc != 1 )) || die "${DIENST[$d.rotation]} ist $_ROT_PROBLEM: ${!datei}; nichts veraendert."
  (( rc == 0 )) || die "${DIENST[$d.rotation_schreibfehler]}"
}

dienst_rotation_next_id() {
  local token="${1^^}_SERVICE_TOKEN_NEXT" private="${1^^}_ACTOR_PRIVATE_KEY_NEXT" kid="${1^^}_ACTOR_KEY_ID_NEXT"
  if [[ "$_ROT_KIND" == "token" ]]; then
    [[ -n "${!token:-}" ]] && tcms_token_id "${!token}"
  else
    [[ -n "${!private:-}" ]] && printf '%s' "${!kid:-}"
  fi
  return 0
}

dienst_rotation_current_id() {
  local token="${1^^}_SERVICE_TOKEN" kid="${1^^}_ACTOR_KEY_ID"
  if [[ "$_ROT_KIND" == "token" ]]; then tcms_token_id "${!token:-}"
  else printf '%s' "${!kid:-}"; fi
}

dienst_rotation_clear_next() {
  if [[ "$_ROT_KIND" == "token" ]]; then
    "${1}_leeren" "${1^^}_SERVICE_TOKEN_NEXT"
  else
    "${1}_leeren" "${1^^}_ACTOR_PRIVATE_KEY_NEXT"
    "${1}_leeren" "${1^^}_ACTOR_KEY_ID_NEXT"
  fi
}

# Aktuelle Konfiguration muss konsistent sein, bevor rotiert wird.
dienst_assert_rotation_baseline() {
  local d="$1" p="${1^^}" public
  local -n _token="${1^^}_SERVICE_TOKEN" _tokens="${1^^}_SERVICE_TOKENS" _privat="${1^^}_ACTOR_PRIVATE_KEY"
  local -n _kid="${1^^}_ACTOR_KEY_ID" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  if [[ "$2" == "token" ]]; then
    tcms_valid_token "${_token:-}" || die "${p}_SERVICE_TOKEN hat kein gueltiges Format."
    tcms_valid_token_list "${_tokens:-}" || die "${p}_SERVICE_TOKENS ist ungueltig."
    [[ "$_tokens" == "$_token" ]] || \
      die "${p}_SERVICE_TOKENS muss vor einer Rotation genau das aktuelle Token enthalten (./taxtronik $d status)."
  else
    tcms_valid_public_key_list "${_oeffentlich:-}" || die "${p}_ACTOR_PUBLIC_KEYS ist ungueltig."
    public="$(tcms_public_key_for_private "${_privat:-}")" || \
      die "${p}_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel."
    [[ "$_oeffentlich" == "${_kid:-}=${public}" ]] || \
      die "${p}_ACTOR_PUBLIC_KEYS muss vor einer Rotation genau den aktuellen Schluessel enthalten (./taxtronik $d status)."
  fi
}

dienst_rotation_begin() {
  local d="$1" kind="$2" p="${1^^}" token
  local -n _token="${1^^}_SERVICE_TOKEN" _kid="${1^^}_ACTOR_KEY_ID" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  dienst_assert_rotation_baseline "$d" "$kind"
  if [[ "$kind" == "token" ]]; then
    token="$(dienst_token_erzeugen)"
    dienst_rotation_schritt "$d" beginnen token "$(tcms_token_id "$_token")" "$(tcms_token_id "$token")" "$(tcms_now)"
    "${d}_set" "${p}_SERVICE_TOKEN_NEXT" "$token"
  else
    tcms_generate_keypair "$_oeffentlich"
    dienst_rotation_schritt "$d" beginnen key "$_kid" "$_TCMS_GEN_KID" "$(tcms_now)"
    "${d}_set" "${p}_ACTOR_KEY_ID_NEXT" "$_TCMS_GEN_KID" "${p}_ACTOR_PRIVATE_KEY_NEXT" "$_TCMS_GEN_PRIVATE"
    unset _TCMS_GEN_PRIVATE
  fi
  info "${DIENST[$d.rotation]} vorbereitet: ${_ROT_OLD} -> ${_ROT_NEW}"
}

# Phase prepared: neuen Eintrag veroeffentlichen und die API neu starten.
dienst_rotation_publish() {
  local d="$1" p="${1^^}" next_id public
  local -n _token="${1^^}_SERVICE_TOKEN_NEXT" _tokens="${1^^}_SERVICE_TOKENS"
  local -n _privat="${1^^}_ACTOR_PRIVATE_KEY_NEXT" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  next_id="$(dienst_rotation_next_id "$d")"
  if [[ "$next_id" != "$_ROT_NEW" ]]; then
    # Abbruch vor dem Schreiben des neuen Werts: nichts wurde veroeffentlicht.
    warn "Unterbrochene Vorbereitung ohne neuen Wert gefunden; Rotation beginnt neu."
    dienst_rotation_clear_next "$d"
    dienst_rotation_begin "$d" "$_ROT_KIND"
    next_id="$_ROT_NEW"
  fi
  if [[ "$_ROT_KIND" == "token" ]]; then
    tcms_token_list_contains "${_tokens:-}" "$_token" || \
      "${d}_set" "${p}_SERVICE_TOKENS" "${_tokens:+$_tokens,}$_token"
    tcms_valid_token_list "$_tokens" || die "${p}_SERVICE_TOKENS waere ungueltig; Rotation angehalten."
  else
    public="$(tcms_public_key_for_private "$_privat")" || \
      die "Neuer privater Schluessel ist ungueltig; Rotation angehalten."
    [[ -n "$(tcms_public_key_of_kid "${_oeffentlich:-}" "$next_id")" ]] || \
      "${d}_set" "${p}_ACTOR_PUBLIC_KEYS" "${_oeffentlich:+$_oeffentlich,}${next_id}=${public}"
    [[ "$(tcms_public_key_of_kid "$_oeffentlich" "$next_id")" == "$public" ]] || \
      die "kid $next_id ist mit einem anderen Schluessel gelistet; Rotation angehalten."
    tcms_valid_public_key_list "$_oeffentlich" || die "${p}_ACTOR_PUBLIC_KEYS waere ungueltig; Rotation angehalten."
  fi
  "${d}_restart_api" || die "$d-api mit alt+neu nicht healthy; Rotation bleibt in Phase prepared (erneut ausfuehren)."
  dienst_rotation_schritt "$d" weiter dienst published "$(tcms_now)"
  info "$d-api akzeptiert alten und neuen Wert."
}

# Phase published: app/worker umstellen (idempotent), Zeitpunkt festhalten.
dienst_rotation_switch() {
  local d="$1" p="${1^^}"
  local -n _token="${1^^}_SERVICE_TOKEN_NEXT" _privat="${1^^}_ACTOR_PRIVATE_KEY_NEXT" _kid="${1^^}_ACTOR_KEY_ID_NEXT"
  if [[ "$(dienst_rotation_current_id "$d")" != "$_ROT_NEW" ]]; then
    [[ "$(dienst_rotation_next_id "$d")" == "$_ROT_NEW" ]] || \
      die "Neuer Wert fehlt in .env, app/worker sind nicht umgestellt; Rotation nicht fortsetzbar (manuell pruefen)."
    if [[ "$_ROT_KIND" == "token" ]]; then
      "${d}_set" "${p}_SERVICE_TOKEN" "$_token"
    else
      "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_privat" "${p}_ACTOR_KEY_ID" "$_kid"
    fi
  elif [[ "$_ROT_KIND" == "key" && -n "${_privat:-}" ]]; then
    # Abbruch zwischen den beiden Schreibvorgaengen: Paar vervollstaendigen.
    "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_privat"
  fi
  dienst_restart_writers "$d"
  dienst_rotation_schritt "$d" weiter dienst switched "$(tcms_now)"
  dienst_rotation_clear_next "$d"
}

dienst_rotation_assert_current() {
  local current_id
  current_id="$(dienst_rotation_current_id "$1")"
  [[ "$current_id" == "$_ROT_NEW" && "$_ROT_OLD" != "$current_id" ]] || \
    die "Aktueller Wert ist nicht der neue ($current_id); alter Eintrag wird nicht entfernt."
}

# Phase switched: nach der Wartezeit alten Eintrag entfernen, API neu.
# <dienst>_rotation_wait rc 1: Ein zweiter Aufruf hat sie abgeschlossen.
dienst_rotation_retire() {
  local d="$1" p="${1^^}"
  local liste entry kept="" kid="${1^^}_ACTOR_KEY_ID" token="${1^^}_SERVICE_TOKEN"
  local -a entries
  dienst_rotation_clear_next "$d"
  dienst_rotation_assert_current "$d"
  if ! "${d}_rotation_wait" $(( _ROT_SEIT + DIENST_ROTATION_MIN_WAIT[$_ROT_KIND] )); then
    info "${DIENST[$d.rotation]} ist bereits abgeschlossen: ${_ROT_NEW} aktiv."
    return 0
  fi
  if [[ "$_ROT_KIND" == "token" ]]; then
    liste="${p}_SERVICE_TOKENS"
    IFS=',' read -r -a entries <<<"${!liste:-}"
    for entry in "${entries[@]}"; do
      [[ "$(tcms_token_id "$entry")" == "$_ROT_OLD" ]] || kept+="${kept:+,}$entry"
    done
    tcms_token_list_contains "$kept" "${!token}" || die "Aktuelles Token fehlt in der Liste; nichts entfernt."
  else
    liste="${p}_ACTOR_PUBLIC_KEYS"
    IFS=',' read -r -a entries <<<"${!liste:-}"
    for entry in "${entries[@]}"; do
      [[ "${entry%%=*}" == "$_ROT_OLD" ]] || kept+="${kept:+,}$entry"
    done
    [[ -n "$(tcms_public_key_of_kid "$kept" "${!kid}")" ]] || die "Aktueller Schluessel fehlt in der Liste; nichts entfernt."
  fi
  [[ "$kept" == "${!liste:-}" ]] || "${d}_set" "$liste" "$kept"
  "${d}_restart_api" || die "$d-api nach dem Entfernen nicht healthy; erneut ausfuehren (Zustand bleibt)."
  dienst_rotation_schritt "$d" beenden dienst
  info "${DIENST[$d.rotation]} abgeschlossen: ${_ROT_OLD} entfernt, ${_ROT_NEW} aktiv."
}

# Erwartet geladene Werte und die Sperre des Dienstes. $2: token oder key,
# $3: Folge, wenn eine Wiederherstellung offen ist.
dienst_rotieren() {
  local d="$1" kind="$2" datei="${1^^}_ROTATION_STATE" rotation="${DIENST[$1.rotation]}"
  "${d}_managed" || \
    die "rotate-$kind gilt fuer ${d^^}_DEPLOYMENT=managed. Externes ${DIENST[$d.titel]}: docs/operations/secret-rotation.md (Abschnitt ${DIENST[$d.titel]})."
  "${DIENST[$d.startsperre]}" "$3"
  if [[ -e "${!datei}" ]]; then
    dienst_rotation_lesen "$d"
    [[ "$_ROT_KIND" == "$kind" ]] || \
      die "Eine $rotation ($_ROT_KIND) ist nicht abgeschlossen; zuerst ./taxtronik $d rotate-$_ROT_KIND erneut ausfuehren."
    info "Unterbrochene $rotation wird fortgesetzt (Phase $_ROT_PHASE)."
  else
    dienst_rotation_begin "$d" "$kind"
  fi
  [[ "$_ROT_PHASE" != "prepared" ]] || dienst_rotation_publish "$d"
  [[ "$_ROT_PHASE" != "published" ]] || dienst_rotation_switch "$d"
  dienst_rotation_retire "$d"
}

dienst_rotation_status() {
  local datei="${1^^}_ROTATION_STATE"
  [[ -e "${!datei}" ]] || return 0
  dienst_rotation_lesen "$1"
  printf 'Rotation         : %s in Phase %s (%s -> %s); fortsetzen mit ./taxtronik %s rotate-%s\n' \
    "$_ROT_KIND" "$_ROT_PHASE" "$_ROT_OLD" "$_ROT_NEW" "$1" "$_ROT_KIND"
}

# ---------------------------------------------------------------------------
# Sicherung
# ---------------------------------------------------------------------------
# Dump der Datenbank mit pg_dump im Container (Custom-Format mit Eigentuemern
# und Rechten, damit ein Restore sie wiederherstellt; lokaler Socket, kein
# Passwort). Datei 0600 plus SHA-256 daneben, vorher mit pg_restore --list
# gelesen. Setzt _TCMS_BACKUP_FILE bzw. _FIBU_BACKUP_FILE.
dienst_run_backup() {
  local d="$1" dest="$2" name="${DIENST[$1.name]}" datei="_${1^^}_BACKUP_FILE" container="${1^^}_DB_CONTAINER" stamp suffix dump
  printf -v "$datei" ''
  "${d}_managed" || return 0
  dienst_container_laeuft "${!container}" || {
    warn "$d-db laeuft nicht; $name-Backup nicht moeglich."
    return 1
  }
  mkdir -p -- "$dest" || { warn "Backup-Verzeichnis nicht anlegbar: $dest"; return 1; }
  stamp="$(date -u +'%Y%m%d-%H%M%S')" || return 1
  suffix="$(rand_b64 4 | tr -dc 'a-zA-Z0-9' | cut -c1-5)" || return 1
  [[ "$suffix" =~ ^[a-zA-Z0-9]{1,5}$ ]] || return 1
  dump="$d-db-$stamp-$suffix.dump"
  info "$name-Datenbank sichern -> $dest/$dump"
  "${d}_publish_dump" "$dest" "$dump" || return 1
  printf -v "$datei" '%s' "$dest/$dump"
}

dienst_publish_dump() (
  local d="$1" dest="$2" name="$3" container="${1^^}_DB_CONTAINER" stage
  umask 077
  stage="$(mktemp -d -- "$dest/.$d-db-XXXXXXXX")" || return 1
  # Jedes Signal raeumt selbst auf (siehe FIBU_RESTORE_PHASE), auch eines waehrend
  # des Aufraeumens: Dann beginnt es von vorn. Deshalb faellt die Pruefsumme vor
  # dem Dump weg; umgekehrt gaelte die im Ziel als verwaist.
  # shellcheck disable=SC2317 # Die Traps rufen die Aufraeumfunktion auf.
  dienst_dump_aufraeumen() {
    # Nur die eigene Beidatei entfernen, falls der abschliessende Link scheitert.
    if [[ "$stage/$name.sha256" -ef "$dest/$name.sha256" && ! "$stage/$name" -ef "$dest/$name" ]]; then
      rm -f -- "$dest/$name.sha256"
    fi
    rm -f -- "$stage/$name.sha256" "$stage/$name"
    [[ ! -d "$stage" ]] || rmdir -- "$stage"
  }
  trap dienst_dump_aufraeumen EXIT
  trap 'dienst_dump_aufraeumen; exit 1' HUP INT TERM
  if ! docker exec "${!container}" pg_dump -U "$d" -d "$d" --format=custom --compress=6 >"$stage/$name"; then
    warn "pg_dump der ${DIENST[$d.name]}-Datenbank fehlgeschlagen (Meldung oben); Datenbank und Ablage $dest pruefen."
    return 1
  fi
  if [[ ! -s "$stage/$name" ]] || ! docker exec -i "${!container}" pg_restore --list <"$stage/$name" >/dev/null; then
    warn "${DIENST[$d.name]}-Dump ist kein lesbares pg_dump-Archiv."
    return 1
  fi
  ( cd -- "$stage" && sha256sum -- "$name" >"$name.sha256" ) || return 1
  [[ ! -e "$dest/$name" && ! -L "$dest/$name" ]] || return 1
  # Erst der Dumpname macht die Sicherung fuer Restore und Rotation sichtbar.
  # Beide Links sind exklusiv, auch bei einer Namenskollision paralleler Laeufe.
  ln -T -- "$stage/$name.sha256" "$dest/$name.sha256" &&
    ln -T -- "$stage/$name" "$dest/$name"
)

# Wie der Hauptdump in den Backup-Bucket (gleiche 90-Tage-Lifecycle-Regel),
# Schluessel <dienst>dump/JJJJ/MM/TT/<datei>. S3-Zugang nur als Prozess-Env, im
# Container per Name durchgereicht (P3-2). Die Pruefsummen-Beidatei geht mit:
# Ein Restore aus dem Bucket verlangt sie.
dienst_upload_backup() {
  local d="$1" file="$2" name day ziel
  [[ -f "$file" && -f "$file.sha256" ]] || return 1
  name="$(basename "$file")"
  day="$(date -u +'%Y/%m/%d')"
  ziel="s3://${S3_BUCKET_BACKUPS:-backups}/${d}dump/$day"
  info "${DIENST[$d.name]}-Dump in den Backup-Bucket laden: $ziel/$name"
  AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
  AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
  AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
  docker run --rm \
    --network taxtronik-daten \
    -e AWS_ACCESS_KEY_ID \
    -e AWS_SECRET_ACCESS_KEY \
    -e AWS_DEFAULT_REGION \
    -v "$(dirname "$file"):/backup:ro" \
    "${TAXTRONIK_AWS_CLI_IMAGE:-$AWS_CLI_IMAGE_DEFAULT}" \
    --endpoint-url "${BACKUP_OBJECT_ENDPOINT:-http://seaweedfs:8333}" \
    s3 cp /backup/ "$ziel/" --recursive \
    --exclude '*' --include "$name" --include "$name.sha256" --only-show-errors
}

# rc 0: Das Inhaltsverzeichnis $1 (pg_restore --list) nennt eine Tabelle, mit $2
# ("<Schema> <Name>") genau diese. Geprueft wird in der Shell: Fuer `grep <<<`
# legt bash laengere Texte in TMPDIR ab; war das voll, galt ein guter Dump als leer.
tcms_dump_nennt_tabelle() {
  local muster='[0-9]+; [0-9]+ [0-9]+ TABLE '
  [[ $'\n'"$1" =~ $'\n'$muster"${2:+$2 }" ]]
}

# rc 0: Der Dump ist lesbar und enthaelt keine einzige Tabelle. Frueher
# sicherte der Zeitplan auch die leere Datenbank vor dem ersten Start.
dienst_dump_ist_leer() {
  local container="${1^^}_DB_CONTAINER" inhalt
  inhalt="$(docker exec -i "${!container}" pg_restore --list <"$2" 2>/dev/null)" || return 1
  [[ "$inhalt" == *"; Archive created at "* ]] && ! tcms_dump_nennt_tabelle "$inhalt"
}

# Beleg, dass es schon Daten gab: ein Dump in den Ablagen der CLI, der
# Sicherungsstempel oder <dienst>_weiterer_beleg. Nachweislich leere Dumps
# zaehlen nicht, ebenso wenig der Stempel, der einen solchen nennt. Gibt den
# ersten Fund aus; rc 1: keiner, rc 2: Ablage nicht lesbar (nie als "keiner"
# werten).
dienst_sicherungsbeleg() {
  local d="$1" name="${DIENST[$1.name]}" ablage dir datei stempel="" leere=""
  local -n _stempel="${1^^}_BACKUP_STAMP" _vorab="${1^^}_PRE_RESTORE_DIR"
  if [[ -e "$_stempel" || -L "$_stempel" ]]; then
    stempel="$(sed -n 's/^datei=//p' "$_stempel" 2>/dev/null | head -n1 || true)"
    stempel="${stempel:-unbekannt}"
  fi
  ablage="$(resolve_backup_host_dir)" || return 2
  for dir in "$ablage" "$ablage/$1-zeitplan" "$ablage/$_vorab"; do
    [[ -e "$dir" ]] || continue
    [[ -d "$dir" && -r "$dir" && -x "$dir" ]] || return 2
    for datei in "$dir/$d"-db-*.dump; do
      [[ -e "$datei" ]] || continue
      if ! dienst_dump_ist_leer "$d" "$datei"; then
        printf '%s' "$datei"
        return 0
      fi
      leere+="${leere:+, }$datei"
      [[ "${datei##*/}" != "$stempel" ]] || stempel=""
    done
  done
  if [[ -n "$stempel" ]]; then
    printf '%s' "$_stempel"
    return 0
  fi
  ! "${d}_weiterer_beleg" || return 0
  [[ -z "$leere" ]] || warn "Sicherungen ohne Tabellen gelten nicht als fruehere $name-Daten: $leere" >&2
  return 1
}

# Eine Datenbank ohne Daten ist nur ohne jeden Beleg frueherer Daten der erste
# Start; sonst gehoeren sie aus der Sicherung zurueck, statt neu begonnen zu
# werden. $2: Folge.
dienst_assert_erster_start() {
  local d="$1" name="${DIENST[$1.name]}" folge="${2:+ $2}" hinweis="${1^^}_RESTORE_HINWEIS" beleg rc=0
  beleg="$(dienst_sicherungsbeleg "$d")" || rc=$?
  case "$rc" in
    1) return 0 ;;
    0) die "Die $name-Datenbank ist leer oder fehlt, aber es gab schon Daten ($beleg): kein erster Start.$folge ${!hinweis} Nur fuer einen bewussten Neubeginn ${DIENST[$d.neubeginn]} und die $name-Dumps aus der Sicherungsablage wegraeumen (Abschnitt 7, Erster Start)." ;;
    *) die "Sicherungsablage nicht lesbar; ob dies der erste $name-Start ist, laesst sich nicht feststellen.$folge" ;;
  esac
}

# Zeitpunkt (UTC-Epoche) und Datei der letzten erfolgreichen Sicherung (lokal
# und Bucket), atomar und 0600; keine Geheimnisse.
dienst_backup_stamp_write() {
  local stempel="${1^^}_BACKUP_STAMP" inhalt
  printf -v inhalt 'zeit=%s\ndatei=%s\n' "$(tcms_now)" "$(basename "$2")"
  datei_ersetzen "${!stempel}" "$inhalt"
}

# Epoche der letzten Sicherung; rc 1 ohne bzw. mit ungueltigem Stempel.
dienst_backup_stamp_time() {
  local stempel="${1^^}_BACKUP_STAMP" zeit
  [[ -f "${!stempel}" ]] || return 1
  zeit="$(sed -n 's/^zeit=\([0-9]\{1,12\}\)$/\1/p' "${!stempel}" | head -n1)"
  [[ -n "$zeit" ]] || return 1
  printf '%s\n' "$zeit"
}

# rc 0: Der Sicherungsstempel nennt einen Dump ohne jede Tabelle, und die
# Datenbank ist noch ohne Daten. Auf diesem Host liegt der Dump daneben, im
# Full-Backup nicht: Ein neuer Host verlangte sonst einen Restore, fuer den es
# keinen Dump gibt. Im Zweifel rc 1, der Stempel bleibt im Archiv.
dienst_stempel_widerlegt() {
  local rc=0
  "${1}_managed" || return 1
  [[ "$(dienst_db_bestand "$1" 2>/dev/null || true)" =~ ^(${DIENST[$1.ohne_daten]})$ ]] || return 1
  dienst_sicherungsbeleg "$1" >/dev/null || rc=$?
  (( rc == 1 ))
}

# Host ohne Stempel (Zeitplan aus, Bucket nie erreicht): Der Dump in der Nutzlast
# $2 eines Full-Backups belegt dasselbe. Der Stempel entsteht nur im Archiv; am
# Host meldet doctor die fehlende Sicherung weiter.
dienst_stempel_aus_dump() {
  local dump
  local "${1^^}_BACKUP_STAMP=$2/.taxtronik.$1-backup-stamp"
  for dump in "$2/database/$1"-db-*.dump; do
    [[ -f "$dump" ]] || continue
    dienst_backup_stamp_write "$1" "$dump" || \
      die "${DIENST[$1.stempel]} konnte nicht in das Full-Backup geschrieben werden."
    return 0
  done
}

# ---------------------------------------------------------------------------
# Zeitplan der Sicherung als Host-Cron
#
# Die kanzleikonsole sichert ihre Datenbank taeglich automatisch (Worker-Job
# backup-run, 01:00 UTC, Staleness-Alarm nach 26 h im health-alert). Der Worker
# erreicht die Datenbanken der Dienste wegen der Netztrennung absichtlich nicht;
# ihren taeglichen Lauf (`./taxtronik <dienst> backup --zeitplan`, nach dem
# Hauptdump) plant deshalb die Operator-CLI: automatisch bei `setup managed`,
# deploy und update, entfernt bei `disable`. Abschalten nur ausdruecklich:
# <DIENST>_BACKUP_SCHEDULE=off (eigene Planung, doctor prueft dann nur das
# Alter).
#
# Aufbewahrung wie beim Hauptdump: im Backup-Bucket 90 Tage (Lifecycle
# expire-backups-90d, alle Praefixe); lokal haelt der Zeitplan in
# backups/<dienst>-zeitplan/ die neuesten <DIENST>_BACKUP_KEEP Sicherungen
# (Standard 14) und loescht aeltere Paare (Dump + .sha256) – auch wenn Dump oder
# Upload scheitern (sonst liefe oder bliebe die Platte voll), und nur in diesem
# Verzeichnis. Manuelle, Update- und Vor-Migrations-Dumps unter backups/ bleiben
# unberuehrt.
# ---------------------------------------------------------------------------
# Zugriff auf die crontab des ausfuehrenden Benutzers nur ueber diese beiden
# Funktionen (Tests ersetzen sie; nie die echte crontab im Test).
tcms_crontab_available() { command -v crontab >/dev/null 2>&1; }
tcms_crontab() { crontab "$@"; }

# <DIENST>_BACKUP_SCHEDULE: leer/auto (Zeitplan der CLI) oder off.
dienst_backup_schedule_mode() {
  local wert="${1^^}_BACKUP_SCHEDULE"
  case "${!wert:-auto}" in
    auto) printf 'auto\n' ;;
    off) printf 'off\n' ;;
    *) return 1 ;;
  esac
}

# <DIENST>_BACKUP_KEEP: 1-365 lokale Sicherungen des Zeitplans.
dienst_backup_keep() {
  local wert="${1^^}_BACKUP_KEEP" keep
  keep="${!wert:-14}"
  [[ "$keep" =~ ^[1-9][0-9]{0,2}$ ]] && (( keep <= 365 )) || return 1
  printf '%s\n' "$keep"
}

# Cron-Zeile: cd in den Checkout, Lauf mit --zeitplan, Ausgabe des letzten
# Laufs (ohne Werte) ins Protokoll des Zeitplans. cron behandelt % als
# Zeilenende und die Zeile laeuft unter /bin/sh: Pfade mit ', %, Zeilenumbruch
# oder Backslash werden abgewiesen statt falsch maskiert.
dienst_backup_cron_line() {
  local checkout="$2" log="$3" pfad
  for pfad in "$checkout" "$log"; do
    case "$pfad" in
      *"'"*|*%*|*$'\n'*|*\\*|"") return 1 ;;
    esac
  done
  printf "%s cd '%s' && ./taxtronik %s backup --zeitplan >'%s' 2>&1\n" "${DIENST[$1.zeitplan]}" "$checkout" "$1" "$log"
}

# crontab liefert auch bei Lesefehlern Status 1. Nur die ausdrueckliche
# Meldung fuer eine fehlende Benutzertabelle erlaubt eine Erstinstallation.
tcms_crontab_read() (
  local errors table status
  errors="$(mktemp)" || return 1
  trap 'rm -f -- "$errors"' EXIT
  if table="$(LC_ALL=C tcms_crontab -l 2>"$errors")"; then
    printf '%s\n' "$table"
    return 0
  else
    status=$?
  fi
  if [[ "$status" == 1 && -z "$table" && "$(<"$errors")" =~ ^no\ crontab\ for\ [^[:space:]]+$ ]]; then
    return 0
  fi
  warn "Bestehende crontab konnte nicht gelesen werden." >&2
  return 1
)

# Grenzen des verwalteten Blocks in der crontab.
dienst_crontab_anfang() { printf '# >>> taxtronik %s-backup (verwaltet von ./taxtronik, nicht von Hand aendern) >>>' "$1"; }
dienst_crontab_ende() { printf '# <<< taxtronik %s-backup <<<' "$1"; }

# Prueft beide Markierungen, bevor ein Aufrufer die fremden Jobs zurueckschreibt.
# $2: inside oder outside waehlt die Zeilen im bzw. ausserhalb des Blocks.
dienst_crontab_part() {
  awk -v part="$2" -v b="$(dienst_crontab_anfang "$1")" -v e="$(dienst_crontab_ende "$1")" '
    $0 == b { if (seen) exit 1; seen = inside = 1; next }
    $0 == e { if (!inside) exit 1; inside = 0; next }
    (part == "inside") == (inside == 1) { print }
    END { if (inside) exit 1 }
  ' || { warn "Unvollstaendige oder mehrfache ${DIENST[$1.name]}-Markierung in der crontab." >&2; return 1; }
}

dienst_backup_schedule_log() {
  printf '%s/%s/zeitplan.log\n' "$(resolve_backup_host_dir)" "$1-zeitplan"
}

# Verwalteter Block in der crontab: 0 = eingetragen (Zeile wie erwartet),
# 1 = fehlt bzw. abweichend, 2 = kein crontab-Programm, 3 = nicht lesbar/zuordenbar.
dienst_backup_schedule_installed() {
  local line block table
  tcms_crontab_available || return 2
  line="$("${1}_backup_cron_line" "$ROOT" "$(dienst_backup_schedule_log "$1")")" || return 1
  table="$(tcms_crontab_read)" || return 3
  block="$(dienst_crontab_part "$1" inside <<<"$table")" || return 3
  [[ "$block" == "$line" ]]
}

# Fuer den geplanten Lauf gilt die letzte PATH-Zeile der crontab vor seinem Block,
# sonst /usr/bin:/bin; ./taxtronik stellt /usr/local/bin davor. Liegt Node nur im
# PATH der Anmeldung (nvm), liest er die .env nicht und sichert nichts.
dienst_cron_findet_node() {
  local table pfad
  table="$(tcms_crontab_read 2>/dev/null)" || return 0
  pfad="$(sed -n "/^# >>> taxtronik $1-backup /q; s/^[[:space:]]*PATH[[:space:]]*=[[:space:]]*//p" <<<"$table" | tail -n1 | tr -d "\"'")"
  (PATH="/usr/local/bin:${pfad:-/usr/bin:/bin}"; node_version_supported)
}

dienst_cron_node_hinweis() {
  printf 'cron findet kein Node.js >=24.11.0 <25, der geplante Lauf scheitert -> als root: ln -s %s /usr/local/bin/node' \
    "$(command -v node 2>/dev/null || printf '<Pfad zu node>')"
}

# Traegt den Zeitplan ein bzw. aktualisiert ihn (idempotent). Nur managed.
dienst_backup_schedule_install() {
  local d="$1" name="${DIENST[$1.name]}" zeit="${DIENST[$1.zeitplan]}" line log rest table block
  "${d}_managed" || { warn "$name-Zeitplan nur bei ${d^^}_DEPLOYMENT=managed."; return 1; }
  tcms_crontab_available || { warn "crontab fehlt; $name-Sicherung nicht geplant (cron installieren oder eigene Planung, ${d^^}_BACKUP_SCHEDULE=off)."; return 1; }
  log="$(dienst_backup_schedule_log "$d")" || return 1
  line="$("${d}_backup_cron_line" "$ROOT" "$log")" || { warn "Pfad des Checkouts bzw. der Sicherungen ist fuer cron ungeeignet (', %, Zeilenumbruch); $name-Sicherung bitte selbst planen."; return 1; }
  mkdir -p "$(dirname "$log")" || return 1
  chmod 0700 "$(dirname "$log")" 2>/dev/null || true
  table="$(tcms_crontab_read)" || return 1
  block="$(dienst_crontab_part "$d" inside <<<"$table")" || return 1
  dienst_cron_findet_node "$d" || warn "$name-Sicherung: $(dienst_cron_node_hinweis)"
  if [[ "$block" == "$line" ]]; then
    info "$name-Sicherung ist geplant (taeglich, $zeit Host-Zeit)."
    return 0
  fi
  rest="$(dienst_crontab_part "$d" outside <<<"$table")" || return 1
  { [[ -z "$rest" ]] || printf '%s\n' "$rest"
    printf '%s\n%s\n%s\n' "$(dienst_crontab_anfang "$d")" "$line" "$(dienst_crontab_ende "$d")"
  } | tcms_crontab - || { warn "crontab konnte nicht geschrieben werden; $name-Sicherung nicht geplant."; return 1; }
  info "$name-Sicherung geplant: taeglich ($zeit Host-Zeit), Protokoll des letzten Laufs in $log."
}

# Entfernt nur den verwalteten Block; andere Eintraege bleiben.
dienst_backup_schedule_remove() {
  local rest table
  tcms_crontab_available || return 0
  table="$(tcms_crontab_read)" || return 1
  rest="$(dienst_crontab_part "$1" outside <<<"$table")" || return 1
  grep -Fqx -- "$(dienst_crontab_anfang "$1")" <<<"$table" || return 0
  if [[ -z "$rest" ]]; then
    tcms_crontab -r 2>/dev/null || printf '' | tcms_crontab -
  else
    printf '%s\n' "$rest" | tcms_crontab -
  fi || { warn "${DIENST[$1.name]}-Zeitplan konnte nicht entfernt werden (crontab)."; return 1; }
  info "${DIENST[$1.name]}-Zeitplan entfernt."
}

# deploy/update/setup managed: Zeitplan sicherstellen, ohne den Lauf
# abzubrechen (fehlt cron, meldet doctor den fehlenden Zeitplan).
dienst_ensure_backup_schedule() {
  local d="$1" mode
  "${d}_managed" || return 0
  mode="$(dienst_backup_schedule_mode "$d")" || { warn "${d^^}_BACKUP_SCHEDULE ist ungueltig (auto|off); Zeitplan unveraendert."; return 0; }
  if [[ "$mode" == "off" ]]; then
    info "${DIENST[$d.name]}-Zeitplan abgeschaltet (${d^^}_BACKUP_SCHEDULE=off); Sicherung bitte selbst planen (./taxtronik $d backup)."
    return 0
  fi
  "${d}_backup_schedule_install" || true
}

# ./taxtronik <dienst> backup-schedule [status|install|remove]
dienst_cmd_backup_schedule() {
  local d="$1" name="${DIENST[$1.name]}" rc=0 zeit
  load_env
  case "${2:-status}" in
    install)
      "${d}_managed" || die "Zeitplan gilt fuer ${d^^}_DEPLOYMENT=managed."
      "${d}_backup_schedule_install" || die "$name-Zeitplan nicht eingetragen (Hinweis oben)."
      ;;
    remove) dienst_backup_schedule_remove "$d" || die "$name-Zeitplan nicht entfernt." ;;
    status)
      printf 'Modus            : %s\n' "$("${d}_deployment_mode" 2>/dev/null || printf 'ungueltig')"
      printf 'Planung          : %s\n' "$(dienst_backup_schedule_mode "$d" 2>/dev/null || printf 'ungueltig (%s_BACKUP_SCHEDULE)' "${d^^}")"
      dienst_backup_schedule_installed "$d" || rc=$?
      case "$rc" in
        0) printf 'Zeitplan         : eingetragen (%s Host-Zeit)\n' "${DIENST[$d.zeitplan]}" ;;
        2) printf 'Zeitplan         : crontab fehlt\n' ;;
        3) printf 'Zeitplan         : crontab nicht lesbar oder %s-Markierung unklar\n' "$name" ;;
        *) printf 'Zeitplan         : fehlt (./taxtronik %s backup-schedule install)\n' "$d" ;;
      esac
      # shellcheck disable=SC2059 # Text des Dienstes mit zwei Platzhaltern
      printf "Aufbewahrung     : ${DIENST[$d.aufbewahrung]}\n" \
        "$(dienst_backup_keep "$d" 2>/dev/null || printf 'ungueltig')" "$d-zeitplan"
      if zeit="$(dienst_backup_stamp_time "$d")"; then
        printf 'Letzte Sicherung : %s\n' "$(tcms_format_epoch "$zeit")"
      else
        printf 'Letzte Sicherung : keine erfasst\n'
      fi
      ;;
    *) die "Nutzung: ./taxtronik $d backup-schedule [status|install|remove]" ;;
  esac
}

# ---------------------------------------------------------------------------
# Wiederherstellung
# ---------------------------------------------------------------------------
# Vor jeder Seitenwirkung (auch vor load_env): Optionen, Bestaetigung, Datei,
# Pruefsumme. <dump>.sha256 ist Pflicht (Backup und Bucket fuehren sie mit):
# Ein Dump ohne passende Pruefsumme wird nie eingespielt.
dienst_validate_restore_args() {
  local d="$1" name="${DIENST[$1.name]}" file="" confirm="" seen_confirm=0 nutzung wort="RESTORE_${1^^}_DATABASE"
  nutzung="Nutzung: ./taxtronik $d restore --file <dump> --confirm-overwrite $wort"
  shift
  while (( $# > 0 )); do
    case "$1" in
      --file)
        [[ $# -ge 2 && -n "$2" && "$2" != --* && -z "$file" ]] || die "--file erwartet genau einen Pfad."
        file="$2" ;;
      --confirm-overwrite)
        [[ $# -ge 2 && "$seen_confirm" == "0" ]] || die "--confirm-overwrite erwartet genau einen Wert."
        confirm="$2"; seen_confirm=1 ;;
      *) "${d}_restore_option" "$@" || die "Unbekannte Option: $1 ($nutzung)" ;;
    esac
    shift 2
  done
  [[ -n "$file" ]] || die "$nutzung"
  [[ "$confirm" == "$wort" ]] || \
    die "Der $name-Restore ersetzt die $name-Datenbank. Bestaetigung exakt: --confirm-overwrite $wort"
  [[ -f "$file" && -r "$file" && ! -L "$file" ]] || die "Dump ist keine lesbare regulaere Datei: $file"
  [[ -f "$file.sha256" && ! -L "$file.sha256" ]] || \
    die "Pruefsummen-Datei $file.sha256 fehlt; Restore verweigert (sie liegt neben jedem Backup und im Bucket)."
  ( cd "$(dirname "$file")" && sha256sum --check --quiet -- "$(basename "$file").sha256" ) >/dev/null 2>&1 || \
    die "SHA-256 des Dumps stimmt nicht mit $file.sha256 ueberein; Restore verweigert."
  [[ "$(cut -d' ' -f3- "$file.sha256")" == "$(basename "$file")" && "$(wc -l <"$file.sha256")" -eq 1 ]] || \
    die "Pruefsummen-Datei $file.sha256 muss genau den Dump nennen; Restore verweigert."
  printf -v "${d^^}_RESTORE_FILE" '%s' "$file"
}

# Der Merker <DIENST>_RESTORE_STATE heisst: Es gibt keinen gueltigen Stand. Nur
# `restore` schreibt und entfernt ihn.
dienst_restore_offen() {
  local merker="${1^^}_RESTORE_STATE"
  [[ -e "${!merker}" || -L "${!merker}" ]]
}

dienst_restore_merker_wert() {
  local merker="${1^^}_RESTORE_STATE"
  if [[ -f "${!merker}" && ! -L "${!merker}" ]]; then
    sed -n "s/^$2=//p" "${!merker}" 2>/dev/null | head -n1 || true
  fi
}

# $2...: Zeilen des Merkers.
dienst_restore_merker_schreiben() {
  local merker="${1^^}_RESTORE_STATE" inhalt
  shift
  printf -v inhalt '%s\n' format=1 "$@"
  datei_ersetzen "${!merker}" "$inhalt" || return 1
  # Der Merker muss einen Stromausfall vor der Datenbank ueberstehen.
  sync -- "${!merker}" "$(dirname "${!merker}")" 2>/dev/null || true
}

# $2: Folge.
dienst_restore_offen_abbruch() {
  local merker="${1^^}_RESTORE_STATE" hinweis="${1^^}_RESTORE_HINWEIS" vorab
  vorab="$(dienst_restore_merker_wert "$1" vorab)"
  die "${DIENST[$1.name]}-Wiederherstellung nicht abgeschlossen (Merker ${!merker}, begonnen $(dienst_restore_merker_wert "$1" begonnen)). $2 ${!hinweis}${vorab:+ Stand vor der Wiederherstellung: $vorab.}"
}

# Vor jeder Wirkung. Auf einem neuen Host haelt deploy vor der leeren
# Datenbank an und schreibt deshalb noch kein $STATE: Dann loest der Restore
# den signierten Release-Vertrag wie deploy fuer diesen Aufruf auf. Fehlende
# Images fielen sonst erst mitten im Restore auf (pull_policy never); sind
# alle da, geht es ohne Registry.
dienst_restore_release_bereitstellen() {
  local role
  if images_from_registry && [[ ! -f "$STATE" ]]; then prepare_release_contract; fi
  ensure_compose_image_pinning
  for role in ${DIENST[$1.prueffolge]}; do
    docker image inspect "$(dienst_image "$1" "$role")" >/dev/null 2>&1 && continue
    "provide_${1}_images"
    return 0
  done
}

# Neue Datenbank <DIENST>_RESTORE_DB. template0: Sitzungen auf template1
# verhindern das Anlegen nicht.
dienst_restore_db_anlegen() {
  local ziel="${1^^}_RESTORE_DB"
  printf 'DROP DATABASE IF EXISTS %s WITH (FORCE);\nCREATE DATABASE %s OWNER %s TEMPLATE template0;\n' \
    "${!ziel}" "${!ziel}" "$1" | dienst_db_psql "$1"
}

dienst_restore_dump_laden() {
  local ziel="${1^^}_RESTORE_DB" container="${1^^}_DB_CONTAINER"
  docker exec -i "${!container}" pg_restore -U "$1" -d "${!ziel}" --exit-on-error --single-transaction <"$2"
}

# Beide Umbenennungen in einer Transaktion: Die Datenbank des Dienstes ist
# danach entweder die alte oder die neue. $2: neuer Name der bisherigen, leer =
# es gab keine.
dienst_restore_tauschen() {
  local d="$1" ziel="${1^^}_RESTORE_DB"
  {
    printf "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('%s', '%s') AND pid <> pg_backend_pid();\n" "$d" "${!ziel}"
    printf 'BEGIN;\n'
    [[ -z "$2" ]] || printf 'ALTER DATABASE %s RENAME TO %s;\n' "$d" "$2"
    printf 'ALTER DATABASE %s RENAME TO %s;\nCOMMIT;\n' "${!ziel}" "$d"
  } | dienst_db_psql "$d" >/dev/null
}

# Erst nach dem Abschluss; der bisherige Stand liegt als gepruefter Dump vor.
# <dienst>_ungesichert_* bleibt fuer den Betreiber.
dienst_restore_alte_loeschen() {
  printf "SELECT format('DROP DATABASE IF EXISTS %%I WITH (FORCE)', datname) FROM pg_database WHERE datname ~ '^%s_vor_restore_[0-9t]+\$' \\\\gexec\n" "$1" | \
    dienst_db_psql "$1"
}

# ---------------------------------------------------------------------------
# Kommandos
# ---------------------------------------------------------------------------
# Menue ohne Angabe eines Modus, $2: bisheriger; Ergebnis in _DIENST_SETUP_MODE.
dienst_setup_menu() {
  local titel="${DIENST[$1.titel]}" choice=""
  [[ -t 0 ]] || die "Nutzung: ./taxtronik $1 setup managed|external|disabled [--no-start]"
  printf '\n%s einrichten (aktuell: %s)\n' "$titel" "$2"
  printf '  1) Mit TaxTronik verwalten (eigene Datenbank, interne Netze)\n'
  printf '  2) Externes %s anbinden (HTTPS)\n' "$titel"
  printf '  3) Deaktivieren\n'
  read -rp 'Auswahl: ' choice || true
  case "$choice" in
    1|managed) _DIENST_SETUP_MODE=managed ;;
    2|external) _DIENST_SETUP_MODE=external ;;
    3|disabled) _DIENST_SETUP_MODE=disabled ;;
    *) die "Ungueltige Auswahl." ;;
  esac
}

# $2: Modus, $3: bisheriger Modus, $4: 1 = gleich starten.
dienst_setup() {
  local d="$1" mode="$2" current="$3" start="$4" titel="${DIENST[$1.titel]}"
  case "$mode" in
    managed)
      if [[ "$current" == "external" ]]; then
        # Das Token stammt vom externen Betreiber; der eigene Dienst bekommt
        # ein neues statt eines fremden, mehrfach verwendeten Geheimnisses.
        "${d}_set" "${d^^}_SERVICE_TOKEN" "" "${d^^}_URL" ""
      fi
      "${d}_configure_managed"
      if (( start == 1 )) && tcms_installed; then
        dienst_activate "$d"
        info "$titel verwaltet und aktiv."
      else
        info "$titel ist konfiguriert (managed); Start mit ./taxtronik deploy."
      fi
      "${d}_ensure_backup_schedule"
      ;;
    external)
      [[ "$current" != "managed" ]] || die "Vom verwalteten Modus zuerst ./taxtronik $d disable ausfuehren (Daten bleiben im Volume $d-db-data)."
      dienst_configure_external "$d"
      if (( start == 1 )) && tcms_installed; then dienst_restart_writers "$d"; fi
      info "Externes $titel angebunden."
      ;;
    disabled) "cmd_${d}_disable" ;;
    *) die "Nutzung: ./taxtronik $d setup managed|external|disabled [--no-start]" ;;
  esac
}

dienst_assert_keine_rotation() {
  local datei="${1^^}_ROTATION_STATE"
  [[ ! -e "${!datei}" ]] || die "Eine ${DIENST[$1.name]}-Rotation ist nicht abgeschlossen; zuerst fortsetzen $2."
}

# Zugangswerte leeren. $2...: weitere Schluessel des Dienstes.
dienst_abschalten() {
  local d="$1" key
  shift
  dienst_assert_keine_rotation "$d" "oder den Zustand pruefen"
  "${d}_set" "${d^^}_DEPLOYMENT" disabled
  for key in "${d^^}"_{URL,SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID,SERVICE_TOKENS,ACTOR_PUBLIC_KEYS} \
    "${d^^}"_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}_NEXT "$@"; do
    "${d}_leeren" "$key"
  done
}

# Erst app/worker ohne den Dienst neu starten, dann ihn und seinen Zeitplan
# entfernen (vorhandene Dumps bleiben).
dienst_stilllegen() {
  if tcms_installed; then dienst_restart_writers "$1"; fi
  "${1}_remove_containers"
  dienst_backup_schedule_remove "$1" || true
}

# ---------------------------------------------------------------------------
# Vertragsstand: Inhaltshash des Vertrags, den Dienst und
# Konsole je aus ihren Dateien bestimmen. Weicht er ab, muss eine Seite
# nachziehen; welche, sagt vertragsstand.json der Konsole (heutiger und fruehere
# Staende).
# ---------------------------------------------------------------------------
dienst_vertragsdatei() { printf '%s/packages/%s-contract/vertragsstand.json' "$ROOT" "$1"; }

# Antwort von /v1/health eines externen Dienstes. Token nur ueber stdin an curl
# (Konfiguration -K -), nie als Argument. rc 1 auch, wenn unter der URL etwas
# anderes antwortet, etwa eine Anmeldeseite.
dienst_health_extern() {
  local antwort
  antwort="$(printf 'url = "%s/v1/health"\nheader = "Authorization: Bearer %s"\n' "${1%/}" "$2" | \
    curl --silent --fail --proto '=https' --tlsv1.2 --connect-timeout 5 --max-time 10 \
      --max-filesize 65536 --config - 2>/dev/null)" || return 1
  [[ "$antwort" == *'"datenbank"'* ]] && printf '%s' "$antwort"
}

dienst_stand_aus_antwort() { sed -n 's/.*"vertragsstand": *"\([0-9a-f]\{64\}\)".*/\1/p' <<<"$1" | head -n1; }

# Der Healthcheck des Images gibt den Stand aus; Docker bewahrt die letzten Ausgaben auf.
dienst_stand_im_container() {
  docker inspect --format '{{range .State.Health.Log}}{{println .Output}}{{end}}' "$1" 2>/dev/null | \
    sed -n 's/^vertragsstand=\([0-9a-f]\{64\}\)$/\1/p' | tail -n1
}

# dienst_vertrag <tcms|fibu> <Stand des Dienstes, leer = Dienst nennt keinen>: "<OK|WARN> <Satz>".
dienst_vertrag() {
  local dienst="$1" ist="$2" name="${DIENST[$1.titel]}" datei soll kurz="${2:0:12}"
  datei="$(dienst_vertragsdatei "$dienst")"
  soll="$(sed -n 's/^ *"stand": *"\([0-9a-f]\{64\}\)".*/\1/p' "$datei" 2>/dev/null || true)"
  if [[ -z "$soll" ]]; then
    printf 'WARN Vertragsstand der Konsole nicht lesbar (%s)' "$datei"
  elif [[ "$ist" == "$soll" ]]; then
    printf 'OK gleicher Stand wie die Konsole (%s)' "${soll:0:12}"
  elif [[ -z "$ist" ]] || grep -qF "\"$ist\"" "$datei"; then
    printf 'WARN %s ist aelter als die Konsole (Dienst %s, Konsole %s); %s aktualisieren' \
      "$name" "${kurz:-ohne Angabe}" "${soll:0:12}" "$name"
  else
    printf 'WARN Konsole ist aelter als %s (Dienst %s, Konsole %s); Konsole aktualisieren' \
      "$name" "$kurz" "${soll:0:12}"
  fi
}

# Zeile "Vertragsstand" fuer status; <Abfrage> liefert den Stand des Dienstes, sonst rc != 0.
dienst_status_vertrag() {
  local dienst="$1" ist satz
  shift
  if ist="$("$@")"; then satz="$(dienst_vertrag "$dienst" "$ist")"; satz="${satz#* }"
  else satz="nicht abfragbar; den Grund nennt ./taxtronik doctor"; fi
  printf 'Vertragsstand    : %s\n' "$satz"
}

dienst_stand_extern() {
  local antwort
  [[ -n "$1" && -n "$2" ]] && antwort="$(dienst_health_extern "$1" "$2")" || return 1
  dienst_stand_aus_antwort "$antwort"
}

dienst_stand_verwaltet() {
  [[ "$(docker inspect --format '{{.State.Health.Status}}' "$1" 2>/dev/null || true)" == "healthy" ]] || return 1
  dienst_stand_im_container "$1"
}

dienst_container_netze() {
  docker inspect --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}' "$1" 2>/dev/null || true
}

dienst_status_external() {
  local url="${1^^}_URL" kid="${1^^}_ACTOR_KEY_ID" token="${1^^}_SERVICE_TOKEN"
  printf 'URL              : %s\n' "${!url:-<fehlt>}"
  printf 'Akteurs-kid      : %s\n' "${!kid:-<fehlt>}"
  dienst_status_vertrag "$1" dienst_stand_extern "${!url:-}" "${!token:-}"
}

dienst_status_zugang() {
  local -n _token="${1^^}_SERVICE_TOKEN" _tokens="${1^^}_SERVICE_TOKENS" _kid="${1^^}_ACTOR_KEY_ID" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  local -n _version="${1^^}_VERSION" _api="${1^^}_API_DIGEST_SUFFIX"
  printf 'Images           : %s:%s%s\n' "${DIENST[$1.images]}" "${_version:-<fehlt>}" \
    "$([[ -n "${_api:-}" ]] && printf ' (per Digest)' || printf ' (lokal)')"
  printf 'Dienst-Tokens    : %s Eintrag/Eintraege, aktuelles Token %s\n' "$(tcms_list_count "${_tokens:-}")" \
    "$(tcms_token_list_contains "${_tokens:-}" "${_token:-}" && printf 'gelistet' || printf 'NICHT gelistet')"
  printf 'Schluessel (kid) : %s; aktiv: %s\n' "$(tcms_kids_of_list "${_oeffentlich:-}")" "${_kid:-<fehlt>}"
}

# $1: Container, $2: Netze.
dienst_status_container() {
  local container cstate network networks
  for container in $1; do
    cstate="$(docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>/dev/null || printf 'fehlt')"
    printf '%-17s: %s\n' "${container#taxtronik-}" "$cstate"
  done
  for container in taxtronik-app taxtronik-worker; do
    networks="$(dienst_container_netze "$container")"
    printf '%-17s: Netze %s\n' "${container#taxtronik-}" "${networks:-<laeuft nicht>}"
  done
  for network in $2; do
    printf '%-17s: internal=%s\n' "${network#taxtronik-}" "$(docker network inspect --format '{{.Internal}}' "$network" 2>/dev/null || printf 'fehlt')"
  done
}

# ---------------------------------------------------------------------------
# doctor: Besitzvertrag, Formate und Zusammenhang von Token und Schluessel (ohne
# Werte auszugeben); managed zusaetzlich Images, Container, Netze und Sicherung,
# external die Erreichbarkeit. Was nur ein Dienst kennt, melden
# _doctor_<dienst>_vorab und _doctor_<dienst>_managed.
# ---------------------------------------------------------------------------
_doctor_zeile() {
  _dr_row "$1" "$2" "$3"
  case "$1" in
    FEHLT) _DOCTOR_ERRS=$((_DOCTOR_ERRS+1)) ;;
    WARN) _DOCTOR_WARNS=$((_DOCTOR_WARNS+1)) ;;
  esac
}

# Konfigurations-Gate von deploy/update: ohne Blick auf laufende Container.
_doctor_nur_konfiguration() { [[ "${_TAXTRONIK_INTERNAL_DOCTOR_CONFIG_ONLY:-0}" == "1" ]]; }

_doctor_dienst() {
  local d="$1" p="${1^^}" titel="${DIENST[$1.titel]}" mode key rotation="${1^^}_ROTATION_STATE"
  local -n _url="${1^^}_URL" _intern="${1^^}_MANAGED_URL" _token="${1^^}_SERVICE_TOKEN"
  if ! mode="$("${d}_deployment_mode" 2>/dev/null)"; then
    _doctor_zeile FEHLT "${p}_DEPLOYMENT" "nur managed, external oder disabled erlaubt"
    return 0
  fi
  _doctor_zeile OK "${p}_DEPLOYMENT" "$mode"
  [[ ! -e "${!rotation}" ]] || _doctor_zeile WARN "${p}_ROTATION" "nicht abgeschlossen (./taxtronik $d status)"
  "_doctor_${d}_vorab" "$mode"
  case "$mode" in
    disabled)
      for key in "$p"_{URL,SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}; do
        [[ -n "${!key:-}" ]] || continue
        _doctor_zeile FEHLT "$key" "bei disabled muessen die ${DIENST[$d.name]}-Zugangswerte leer sein (./taxtronik $d disable)"
        return 0
      done
      ;;
    external)
      if "${d}_valid_external_url" "${_url:-}"; then _doctor_zeile OK "${p}_URL" "extern: $_url"
      else _doctor_zeile FEHLT "${p}_URL" "externes $titel braucht ${DIENST[$d.url_regel]} (nicht $_intern)"; fi
      if _doctor_dienst_token "$d"; then _doctor_zeile OK "${p}_SERVICE_TOKEN" "${#_token} Zeichen"; fi
      _doctor_dienst_schluessel "$d" "${DIENST[$d.abhilfe_external]}"
      _doctor_dienst_erreichbar "$d"
      ;;
    managed)
      if [[ "${_url:-}" == "$_intern" ]]; then _doctor_zeile OK "${p}_URL" "verwaltet ($_intern)"
      else _doctor_zeile FEHLT "${p}_URL" "verwaltetes $titel muss $_intern verwenden"; fi
      _doctor_dienst_zugang "$d"
      "_doctor_${d}_managed"
      _doctor_dienst_backup "$d"
      ;;
  esac
}

# rc 1: Token fehlt, ist ungueltig oder gleicht dem eines anderen Dienstes.
_doctor_dienst_token() {
  local d="$1" key="${1^^}_SERVICE_TOKEN" fremd="${DIENST[$1.verschieden_von]:-}"
  fremd="${fremd^^}_SERVICE_TOKEN"
  if ! tcms_valid_token "${!key:-}"; then
    _doctor_zeile FEHLT "$key" "fehlt/ungueltig (32-512 Zeichen, kein Platzhalter) -> ./taxtronik $d setup"
  elif [[ "${!key}" == "${!fremd:-}" ]]; then
    _doctor_zeile FEHLT "$key" "gleicht $fremd; jeder Dienst braucht ein eigenes Token"
  else
    return 0
  fi
  return 1
}

# $2: Abhilfe; deploy/update ersetzen das Paar nie.
_doctor_dienst_schluessel() {
  local key="${1^^}_ACTOR_PRIVATE_KEY" kid="${1^^}_ACTOR_KEY_ID" fremd="${DIENST[$1.verschieden_von]:-}"
  fremd="${fremd^^}_ACTOR_PRIVATE_KEY"
  if ! tcms_valid_private_key "${!key:-}"; then
    _doctor_zeile FEHLT "$key" "kein PKCS#8-Ed25519-Schluessel (base64); $2"
  elif ! tcms_valid_kid "${!kid:-}"; then
    _doctor_zeile FEHLT "$kid" "fehlt/ungueltig (1-64 Zeichen A-Z a-z 0-9 . _ -); $2"
  elif [[ "${!key}" == "${!fremd:-}" ]]; then
    _doctor_zeile FEHLT "$key" "gleicht $fremd; jeder Dienst braucht ein eigenes Schluesselpaar"
  else
    _doctor_zeile OK "${1^^}_ACTOR_KEY" "Ed25519, kid ${!kid}"
  fi
}

# managed: Passwoerter, Token und Schluessel samt den Listen der API.
_doctor_dienst_zugang() {
  local d="$1" p="${1^^}" rotation="${1^^}_ROTATION_STATE" public listed
  local -n _token="${1^^}_SERVICE_TOKEN" _tokens="${1^^}_SERVICE_TOKENS"
  local -n _privat="${1^^}_ACTOR_PRIVATE_KEY" _kid="${1^^}_ACTOR_KEY_ID" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  _doctor_dienst_db_passwoerter "$d"
  if ! _doctor_dienst_token "$d"; then :
  elif ! tcms_valid_token_list "${_tokens:-}"; then
    _doctor_zeile FEHLT "${p}_SERVICE_TOKENS" "Liste ungueltig (Format, Doppelte)"
  elif ! tcms_token_list_contains "$_tokens" "$_token"; then
    _doctor_zeile FEHLT "${p}_SERVICE_TOKENS" "aktuelles Token von app/worker ist nicht gelistet; $d-api wiese es ab"
  elif [[ "$_tokens" != "$_token" && ! -e "${!rotation}" ]]; then
    _doctor_zeile WARN "${p}_SERVICE_TOKENS" "enthaelt weitere Tokens ohne laufende Rotation; ./taxtronik $d rotate-token raeumt auf"
  else
    _doctor_zeile OK "${p}_SERVICE_TOKEN" "gueltig und gelistet"
  fi
  _doctor_dienst_schluessel "$d" "${DIENST[$d.abhilfe_managed]}"
  if ! tcms_valid_public_key_list "${_oeffentlich:-}"; then
    _doctor_zeile FEHLT "${p}_ACTOR_PUBLIC_KEYS" "Liste ungueltig (kid=SPKI-base64, Ed25519, eindeutig)"
    return 0
  fi
  listed="$(tcms_public_key_of_kid "$_oeffentlich" "${_kid:-}")"
  if [[ -z "$listed" ]]; then
    _doctor_zeile FEHLT "${p}_ACTOR_PUBLIC_KEYS" "kid ${_kid:-?} von app/worker ist nicht gelistet"
  elif ! command -v openssl >/dev/null 2>&1; then
    _doctor_zeile WARN "${p}_ACTOR_PUBLIC_KEYS" "openssl fehlt; Zuordnung privat/oeffentlich nicht pruefbar"
  elif ! public="$(tcms_public_key_for_private "${_privat:-}")" || [[ "$public" != "$listed" ]]; then
    _doctor_zeile FEHLT "${p}_ACTOR_PUBLIC_KEYS" "gelisteter Schluessel zu kid $_kid passt nicht zum privaten Schluessel"
  elif [[ "$_oeffentlich" != *,* || -e "${!rotation}" ]]; then
    _doctor_zeile OK "${p}_ACTOR_PUBLIC_KEYS" "kid $(tcms_kids_of_list "$_oeffentlich"); passt zum privaten Schluessel"
  else
    _doctor_zeile WARN "${p}_ACTOR_PUBLIC_KEYS" "weitere Schluessel ohne laufende Rotation (kid $(tcms_kids_of_list "$_oeffentlich"))"
  fi
}

_doctor_dienst_db_passwoerter() {
  local key other
  for key in "${1^^}"_DB_{SUPERUSER,OWNER,APP}_PASSWORD; do "_doctor_${1}_db_passwort" "$key"; done
  for key in "${1^^}"_DB_{SUPERUSER,OWNER,APP}_PASSWORD; do
    [[ -n "${!key:-}" ]] || continue
    for other in {TCMS,FIBU}_DB_{SUPERUSER,OWNER,APP}_PASSWORD POSTGRES_PASSWORD \
      TAXTRONIK_{APP,OWNER,DRILL}_PASSWORD N8N_DB_PASSWORD; do
      [[ "$other" != "$key" && "${!key}" == "${!other:-}" ]] || continue
      _doctor_zeile FEHLT "${1^^}_DB_SECRETS" "$key ist identisch mit $other; jede Rolle braucht ein eigenes Passwort"
      return 0
    done
  done
}

# $2: 1, solange deploy/update die Werte noch setzen.
_doctor_dienst_images() {
  local d="$1" p="${1^^}" role fehlt="" digests=""
  local -n _version="${1^^}_VERSION"
  for role in ${DIENST[$d.rollen]}; do
    role="${p}_${role^^}_DIGEST_SUFFIX"
    [[ "$(tcms_effective_env "$role")" =~ ^@sha256:[0-9a-f]{64}$ ]] || fehlt+="${fehlt:+, }$role"
    digests+="${!role:-}"
  done
  [[ "${_version:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fehlt="${p}_VERSION${fehlt:+, $fehlt}"
  if images_from_registry; then
    if [[ -z "$fehlt" ]]; then
      _doctor_zeile OK "${p}_IMAGES" "Version $_version per Digest (Abgleich mit dem signierten Stand im Compose-Guard)"
    elif [[ "$2" == "1" ]]; then
      _doctor_zeile INFO "${p}_IMAGES" "deploy/update setzen sie aus dem signierten Release-Stand"
    else
      _doctor_zeile FEHLT "${p}_IMAGES" "$fehlt fehlt; ./taxtronik deploy bzw. update ausfuehren"
    fi
  elif tcms_valid_local_tag "${_version:-}" && [[ -z "$digests" ]]; then
    _doctor_zeile OK "${p}_IMAGES" "lokaler Tag $_version (Source-Kanal)"
  else
    _doctor_zeile FEHLT "${p}_IMAGES" "Source-Kanal braucht einen lokalen Tag in ${p}_VERSION und leere Digest-Suffixe"
  fi
}

_doctor_container_zustand() {
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || true
}

# $1: Zeile, $2: Container.
_doctor_gesund() {
  local zustand
  zustand="$(_doctor_container_zustand "$2")"
  if [[ "$zustand" == "healthy" ]]; then _doctor_zeile OK "$1" "healthy"
  else _doctor_zeile FEHLT "$1" "${zustand:-fehlt}"; fi
}

# Datenbank, Migrationsschritt, API und Netze; rc 1: Es gibt keine Container.
_doctor_dienst_container() {
  local d="$1" p="${1^^}" db="${1^^}_DB_CONTAINER" migrate="${1^^}_MIGRATE_CONTAINER" api="${1^^}_API_CONTAINER" lauf
  if [[ -z "$(_doctor_container_zustand "${!db}")" ]]; then
    _doctor_zeile WARN "${p}_CONTAINER" "nicht gestartet (./taxtronik $d setup managed bzw. deploy)"
    return 1
  fi
  _doctor_gesund "${p}_DB" "${!db}"
  lauf="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "${!migrate}" 2>/dev/null || true)"
  case "$lauf" in
    "exited 0") _doctor_zeile OK "${p}_MIGRATE" "erfolgreich beendet" ;;
    "") _doctor_zeile WARN "${p}_MIGRATE" "kein Lauf sichtbar" ;;
    "running "*) _doctor_zeile WARN "${p}_MIGRATE" "laeuft noch; doctor danach wiederholen" ;;
    *) _doctor_zeile FEHLT "${p}_MIGRATE" "nicht erfolgreich ($lauf); Ursache: ./taxtronik compose --profile $d logs $d-migrate, danach ./taxtronik deploy" ;;
  esac
  _doctor_gesund "${p}_API" "${!api}"
  if [[ "$(_doctor_container_zustand "${!api}")" == "healthy" ]]; then
    _doctor_dienst_vertrag "$d" "$(dienst_stand_im_container "${!api}")"
  fi
  _doctor_dienst_netze "$d"
}

_doctor_dienst_netze() {
  local d="$1" p="${1^^}" ausgang="${DIENST[$1.ausgangsnetz]:-}" netz soll intern netze container
  local -n _db="${1^^}_DB_CONTAINER" _backend="${1^^}_BACKEND_NETWORK" _frontend="${1^^}_FRONTEND_NETWORK"
  for netz in ${DIENST[$d.netze]}; do
    soll=true
    [[ "$netz" != "$ausgang" ]] || soll=false
    intern="$(docker network inspect --format '{{.Internal}}' "$netz" 2>/dev/null || true)"
    if [[ "$intern" == "$soll" ]]; then _doctor_zeile OK "${p}_NETZ" "$netz internal=$intern"
    else _doctor_zeile FEHLT "${p}_NETZ" "$netz internal=${intern:-fehlt} (erwartet $soll)"; fi
  done
  netze="$(dienst_container_netze "$_db")"
  [[ "$netze" == "$_backend " ]] || \
    _doctor_zeile FEHLT "${p}_NETZ_DB" "$d-db haengt nicht ausschliesslich im Backend-Netz (${netze:-?})"
  for container in app worker; do
    netze="$(dienst_container_netze "taxtronik-$container")"
    [[ -n "$netze" ]] || continue
    if [[ " $netze" == *" $_backend "* ]] || [[ -n "$ausgang" && " $netze" == *" $ausgang "* ]]; then
      _doctor_zeile FEHLT "${p}_NETZ_$container" "${DIENST[$d.netz_verboten]}"
    elif [[ " $netze" != *" $_frontend "* ]]; then
      _doctor_zeile WARN "${p}_NETZ_$container" "nicht im $d-frontend; Neustart noetig (./taxtronik $d setup managed)"
    else
      _doctor_zeile OK "${p}_NETZ_$container" "nur Frontend-Netz"
    fi
  done
}

# Zeitplan eingetragen (bzw. bewusst abgeschaltet) und letzte erfolgreiche
# Sicherung nicht aelter als 26 h, dieselbe Grenze wie der Staleness-Alarm der
# Hauptdatenbank (BACKUP_MAX_AGE_MS im health-alert). Nur Zeitpunkte.
DIENST_BACKUP_MAX_AGE_SECONDS=$((26 * 60 * 60))
_doctor_dienst_backup() {
  local d="$1" p="${1^^}" name="${DIENST[$1.name]}" mode rc=0 zeit
  if _doctor_nur_konfiguration; then return 0; fi
  if ! mode="$(dienst_backup_schedule_mode "$d")"; then
    _doctor_zeile WARN "${p}_BACKUP_SCHEDULE" "ungueltig (auto oder off)"
  elif [[ "$mode" == "off" ]]; then
    _doctor_zeile INFO "${p}_BACKUP_ZEITPLAN" "abgeschaltet (${p}_BACKUP_SCHEDULE=off); eigene Planung von ./taxtronik $d backup noetig"
  else
    dienst_backup_schedule_installed "$d" || rc=$?
    case "$rc" in
      0) _doctor_zeile OK "${p}_BACKUP_ZEITPLAN" "taeglich (${DIENST[$d.zeitplan]} Host-Zeit)" ;;
      2) _doctor_zeile WARN "${p}_BACKUP_ZEITPLAN" "crontab fehlt; keine taegliche $name-Sicherung (cron installieren, dann ./taxtronik $d backup-schedule install)" ;;
      3) _doctor_zeile WARN "${p}_BACKUP_ZEITPLAN" "crontab nicht lesbar oder $name-Markierung unklar; Eintraege pruefen" ;;
      *) _doctor_zeile WARN "${p}_BACKUP_ZEITPLAN" "fehlt oder veraltet -> ./taxtronik $d backup-schedule install" ;;
    esac
    [[ "$rc" != 0 ]] || dienst_cron_findet_node "$d" || _doctor_zeile WARN "${p}_BACKUP_NODE" "$(dienst_cron_node_hinweis)"
  fi
  dienst_backup_keep "$d" >/dev/null || _doctor_zeile WARN "${p}_BACKUP_KEEP" "ungueltig (1-365)"
  if ! zeit="$(dienst_backup_stamp_time "$d")"; then
    _doctor_zeile WARN "${p}_BACKUP" "keine erfolgreiche $name-Sicherung erfasst -> ./taxtronik $d backup"
  elif (( $(tcms_now) - zeit > DIENST_BACKUP_MAX_AGE_SECONDS )); then
    _doctor_zeile WARN "${p}_BACKUP" "letzte Sicherung $(tcms_format_epoch "$zeit"), aelter als 26 h -> ./taxtronik $d backup, Zeitplan pruefen"
  else
    _doctor_zeile OK "${p}_BACKUP" "letzte Sicherung $(tcms_format_epoch "$zeit")"
  fi
}

# <DIENST>_VERTRAG: gleicher Vertragsstand, sonst welche Seite aelter ist.
_doctor_dienst_vertrag() {
  local ergebnis
  ergebnis="$(dienst_vertrag "$1" "$2")"
  _doctor_zeile "${ergebnis%% *}" "${1^^}_VERTRAG" "${ergebnis#* }"
}

_doctor_dienst_erreichbar() {
  local url="${1^^}_URL" token="${1^^}_SERVICE_TOKEN" antwort
  if _doctor_nur_konfiguration; then return 0; fi
  command -v curl >/dev/null 2>&1 || return 0
  "${1}_valid_external_url" "${!url:-}" && tcms_valid_token "${!token:-}" || return 0
  if antwort="$(dienst_health_extern "${!url}" "${!token}")"; then
    _doctor_zeile OK "${1^^}_HEALTH" "/v1/health mit Token erreichbar"
    _doctor_dienst_vertrag "$1" "$(dienst_stand_aus_antwort "$antwort")"
  else
    _doctor_zeile FEHLT "${1^^}_HEALTH" "/v1/health mit Token nicht erreichbar (URL, TLS, Token pruefen)"
  fi
}
