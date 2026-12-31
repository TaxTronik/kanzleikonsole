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
#   arten_<aufrufer>  Akteursarten, fuer die dessen Schluessel signieren darf
#   staende_ohne_aufrufer  Vertragsstaende (vertragsstand.json), deren Images
#                     noch Listen ohne Aufrufer lesen; abgeschlossen
#   ablage            wo die Zugangswerte liegen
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
  local d="$1" key bisherige_form _DIENST_STAND_COMMIT=""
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
  bisherige_form="$(dienst_form_des_commits "$d" "$(state_value current_commit)")"
  # Im Source-Kanal kann der Tag gleich bleiben und nur die Form der Listen wechseln.
  if [[ -n "${bisher[0]}" ]] && \
     [[ "${bisher[*]}" != "${neu[*]}" || "$bisherige_form" != "$(dienst_form_des_stands "$d")" ]]; then
    _DIENST_STAND_COMMIT="$(state_value current_commit)"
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
  dienst_assert_rotation_ruecknehmbar "$d" "$target_commit"
  declare -gA _PIN=()
  if images_from_registry; then dienst_pins_lesen "$d" "$current_commit" || true
  else _PIN[version]="${!version:-}"; fi
  export "${gut}_VERSION=${_PIN[version]:-}"
  for role in ${DIENST[$d.rollen]}; do export "${gut}_${role^^}=${_PIN[$role]:+@${_PIN[$role]}}"; done
  if images_from_registry; then "${d}_stage_release_pins" "$target_commit"; fi
}

# Eine offene Rotation der Kanzlei geht mit zurueck: Zustand und Eintraege kennt
# auch ein Ziel ohne Aufrufer. Die des Portals koennte dort niemand fortsetzen.
dienst_assert_rotation_ruecknehmbar() {
  local datei="${1^^}_ROTATION_STATE"
  [[ -e "${!datei}" && "$(dienst_form_des_commits "$1" "$2")" == "alt" ]] || return 0
  dienst_rotation_lesen "$1"
  [[ "$_ROT_AUFRUFER" == "kanzlei" ]] || \
    die "Rollback verweigert: Eine ${DIENST[$1.rotation]} des Portalzugangs ist nicht abgeschlossen, und das Ziel kennt diesen Zugang nicht; zuerst $(dienst_rotation_befehl "$1")."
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
# Aufrufer und Listen der API
# ---------------------------------------------------------------------------
# Jeder Aufrufer hat einen eigenen Zugang aus Token, Schluesselpaar und kid:
#   kanzlei  app und worker, <P>_SERVICE_TOKEN, <P>_ACTOR_PRIVATE_KEY, <P>_ACTOR_KEY_ID
#   portal   das Mandantenportal, dieselben Namen mit <P>_PORTAL_
# Die Listen der API ordnen sie zu, kommagetrennt:
#   <P>_SERVICE_TOKENS     <aufrufer>:<token>
#   <P>_ACTOR_PUBLIC_KEYS  <aufrufer>:<kid>:<ART>[+<ART>...]=<SPKI>
# Images aus der Zeit davor lesen nur `<token>` und `<kid>=<SPKI>` (Form "alt"),
# neuere nur die Form "neu". Welche gilt, sagt der Vertrag im Commit des Stands,
# dessen Images starten; compose() stellt vor jedem Aufruf, der den Container der
# API erzeugt, mit dienst_listen_angleichen um, vorwaerts wie zurueck.
DIENST_AUFRUFER=(kanzlei portal)

dienst_praefix() {
  if [[ "$2" == "kanzlei" ]]; then printf '%s' "${1^^}"; else printf '%s_%s' "${1^^}" "${2^^}"; fi
}

dienst_listenname() {
  if [[ "$2" == "token" ]]; then printf '%s_SERVICE_TOKENS' "${1^^}"; else printf '%s_ACTOR_PUBLIC_KEYS' "${1^^}"; fi
}

# Eintraege eines Aufrufers aus einer Liste gleich welcher Form, in der Form
# "alt" (Token bzw. kid=SPKI). Was keinen Aufrufer nennt, gehoert der Kanzlei.
dienst_eintraege() {
  local aufrufer="$2" entry out=""
  local -a entries
  IFS=',' read -r -a entries <<<"$1"
  for entry in "${entries[@]}"; do
    [[ "$entry" == *:* ]] || entry="kanzlei:$entry"
    [[ "${entry%%:*}" == "$aufrufer" ]] || continue
    entry="${entry#*:}"
    [[ "$entry" != *:* ]] || entry="${entry%%:*}=${entry#*=}"
    out+="${out:+,}$entry"
  done
  printf '%s' "$out"
}

# <dienst> <token|key> <eintraege der Kanzlei> <eintraege des Portals>: Liste in der Form "neu".
dienst_liste() {
  local d="$1" art="$2" aufrufer entry out=""
  local -a entries
  shift 2
  for aufrufer in "${DIENST_AUFRUFER[@]}"; do
    IFS=',' read -r -a entries <<<"$1"
    shift
    for entry in "${entries[@]}"; do
      [[ "$art" == "token" ]] || entry="${entry%%=*}:${DIENST[$d.arten_$aufrufer]}=${entry#*=}"
      out+="${out:+,}$aufrufer:$entry"
    done
  done
  printf '%s' "$out"
}

# Form einer Liste: neu, alt oder leer. rc 1: ungueltig, auch gemischt, mit
# fremdem Aufrufer oder anderen Arten als denen des Aufrufers.
dienst_liste_form() {
  local d="$1" art="$2" liste="$3" pruefen=tcms_valid_token_list kanzlei portal
  [[ "$art" == "token" ]] || pruefen=tcms_valid_public_key_list
  [[ -n "$liste" ]] || { printf 'leer'; return 0; }
  if [[ "$liste" != *:* ]]; then
    "$pruefen" "$liste" || return 1
    printf 'alt'
    return 0
  fi
  kanzlei="$(dienst_eintraege "$liste" kanzlei)"
  portal="$(dienst_eintraege "$liste" portal)"
  "$pruefen" "$kanzlei${kanzlei:+${portal:+,}}$portal" || return 1
  [[ "$(tr ',' '\n' <<<"$liste" | sort)" == "$(dienst_liste "$d" "$art" "$kanzlei" "$portal" | tr ',' '\n' | sort)" ]] || return 1
  printf 'neu'
}

# Form, die das Image eines Commits liest: neu, alt oder unbekannt (Commit oder
# Vertrag nicht lesbar). Vor vertragsstand.json gab es keine Aufrufer.
dienst_form_des_commits() {
  local d="$1" commit="$2" pfad="packages/$1-contract" datei stand form=unbekannt
  # Ohne Last-Good-Stand laese git den Index.
  [[ -n "$commit" ]] || { printf '%s' "$form"; return 0; }
  if datei="$(git -C "$ROOT" show "$commit:$pfad/vertragsstand.json" 2>/dev/null)"; then
    stand="$(sed -n 's/^ *"stand": *"\([0-9a-f]\{64\}\)".*/\1/p' <<<"$datei")"
    if [[ " ${DIENST[$d.staende_ohne_aufrufer]} " == *" $stand "* ]]; then form=alt
    elif [[ -n "$stand" ]]; then form=neu; fi
  elif git -C "$ROOT" cat-file -e "$commit:$pfad/VENDOR.json" 2>/dev/null; then
    form=alt
  fi
  printf '%s' "$form"
}

# Dasselbe fuer die Images, die jetzt starten: waehrend einer Aktivierung die des
# Ziels, sonst die des Last-Good-Stands. _DIENST_STAND_COMMIT setzt der Rueckfall.
dienst_form_des_stands() {
  local commit="${_DIENST_STAND_COMMIT:-}"
  if [[ -z "$commit" && "${_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED:-0}" == "1" ]]; then
    commit="${TAXTRONIK_RELEASE_COMMIT:-HEAD}"
  elif [[ -z "$commit" ]]; then
    commit="$(state_value current_commit)"
  fi
  dienst_form_des_commits "$1" "${commit:-HEAD}"
}

# <dienst> <token|key> <aufrufer> <eintraege>: Liste, in der dieser Aufrufer genau
# diese Eintraege hat. Ihre Form bleibt, eine leere bekommt die des Stands.
dienst_liste_mit() {
  local d="$1" art="$2" aufrufer="$3" name form kanzlei portal
  name="$(dienst_listenname "$d" "$art")"
  form="$(dienst_liste_form "$d" "$art" "${!name:-}")" || die "$name ist ungueltig; nichts veraendert (./taxtronik doctor)."
  [[ "$form" != "leer" ]] || form="$(dienst_form_des_stands "$d")"
  kanzlei="$(dienst_eintraege "${!name:-}" kanzlei)"
  portal="$(dienst_eintraege "${!name:-}" portal)"
  if [[ "$aufrufer" == "kanzlei" ]]; then kanzlei="$4"; else portal="$4"; fi
  if [[ "$form" != "alt" ]]; then dienst_liste "$d" "$art" "$kanzlei" "$portal"
  elif [[ "$aufrufer" == "kanzlei" ]]; then printf '%s' "$kanzlei"
  else die "$name nennt noch keine Aufrufer; zuerst ./taxtronik update bzw. deploy abschliessen."; fi
}

dienst_eintraege_setzen() {
  local name neu
  neu="$(dienst_liste_mit "$@")" || exit 1
  name="$(dienst_listenname "$1" "$2")"
  [[ "$neu" == "${!name:-}" ]] || "${1}_set" "$name" "$neu"
}

# Beide Listen vor dem Start der API, wiederholbar und ohne Verlust: $2 ist die
# Form, die ihr Image liest; sonst behaelt jede Liste ihre. Die Form "alt" nennt
# nur die Kanzlei; der Zugang des Portals bleibt gespeichert und kommt mit der
# Form "neu" wieder in die Listen.
dienst_listen_angleichen() {
  local d="$1" ziel="${2:-unbekannt}" art name form neu portal=""
  local -a werte=()
  for art in token key; do
    name="$(dienst_listenname "$d" "$art")"
    form="$(dienst_liste_form "$d" "$art" "${!name:-}")" || \
      die "$name ist ungueltig; ${DIENST[$d.name]} startet so nicht, nichts veraendert (./taxtronik doctor)."
    [[ "$form" != "leer" ]] || continue
    [[ "$ziel" == "unbekannt" ]] || form="$ziel"
    neu="$(dienst_eintraege "${!name}" kanzlei)"
    if [[ "$form" == "neu" ]]; then
      [[ -n "$portal" ]] || dienst_portal_sichern "$d"
      portal="$(dienst_portal_eintraege "$d" "$art")" || exit 1
      neu="$(dienst_liste "$d" "$art" "$neu" "$portal")"
    fi
    [[ "$neu" == "${!name}" ]] || werte+=("$name" "$neu")
  done
  (( ${#werte[@]} > 0 )) || return 0
  "${d}_set" "${werte[@]}"
  if [[ "$ziel" == "alt" ]]; then info "${DIENST[$d.name]}-Listen ohne Aufrufer geschrieben, wie sie die Images dieses Stands lesen."
  else info "${DIENST[$d.name]}-Listen nennen je Eintrag den Aufrufer: ${DIENST_AUFRUFER[*]}."; fi
}

# Eintraege des Portals: genau sein aktueller Zugang, waehrend einer Rotation
# die schon gelisteten. Beim Schluessel entscheidet dann die kid: Brach die
# Rotation zwischen privatem Schluessel und kid ab, passen beide nicht zusammen,
# gelistet sind aber der alte und der neue; rotate-key vervollstaendigt das Paar.
dienst_portal_eintraege() {
  local d="$1" art="$2" name gelistet aktuell datei="${1^^}_ROTATION_STATE" public
  local token="${1^^}_PORTAL_SERVICE_TOKEN" privat="${1^^}_PORTAL_ACTOR_PRIVATE_KEY" kid="${1^^}_PORTAL_ACTOR_KEY_ID"
  name="$(dienst_listenname "$d" "$art")"
  gelistet="$(dienst_eintraege "${!name:-}" portal)"
  if [[ "$art" == "token" ]]; then
    aktuell="${!token}"
    [[ ! -e "${!datei}" ]] || ! tcms_token_list_contains "$gelistet" "$aktuell" || aktuell="$gelistet"
  elif [[ -e "${!datei}" && -n "$(tcms_public_key_of_kid "$gelistet" "${!kid}")" ]]; then
    aktuell="$gelistet"
  else
    public="$(tcms_public_key_for_private "${!privat}")" || die "$privat: oeffentlicher Teil nicht ableitbar (openssl pruefen)."
    aktuell="${!kid}=$public"
  fi
  printf '%s' "$aktuell"
}

# Zugang des Portals anlegen, soweit er fehlt. Anders als der der Kanzlei gilt er
# erst, wenn die Listen ihn nennen: Ein neuer ersetzt dort den alten. Ein
# ungueltiger Wert bleibt stehen, bis jemand ihn klaert.
dienst_portal_sichern() {
  local d="$1" p="${1^^}_PORTAL" token privat kid ablage="${DIENST[$1.ablage]}"
  token="$(tcms_effective_env "${p}_SERVICE_TOKEN")"
  privat="$(tcms_effective_env "${p}_ACTOR_PRIVATE_KEY")"
  kid="$(tcms_effective_env "${p}_ACTOR_KEY_ID")"
  if [[ -z "$token" ]]; then
    token="$(dienst_token_erzeugen)"
    "${d}_set" "${p}_SERVICE_TOKEN" "$token"
    info "${DIENST[$d.name]}-Dienst-Token fuer das Mandantenportal erzeugt."
  elif ! tcms_valid_token "$token"; then
    die "${p}_SERVICE_TOKEN hat kein gueltiges Format und wird nicht ersetzt: aus der Sicherung zuruecklegen oder leeren ($ablage), dann ./taxtronik doctor --fix."
  fi
  if [[ -n "$privat" ]] && ! tcms_valid_private_key "$privat"; then
    die "${p}_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel und wird nicht ersetzt: aus der Sicherung zuruecklegen oder leeren ($ablage), dann ./taxtronik doctor --fix."
  fi
  if [[ -z "$privat" ]] || ! tcms_valid_kid "$kid"; then
    [[ -z "$privat" ]] || warn "${p}_ACTOR_KEY_ID fehlt oder ist ungueltig; das Schluesselpaar des Mandantenportals wird ersetzt."
    dienst_keypair_anlegen "$d" portal
  fi
}

# doctor --fix: nur, was dem Portal fehlt. Die Listen einer offenen Rotation gehoeren
# ihrem eigenen Prozess; sie nehmen den Zugang beim naechsten Neustart der API auf.
dienst_portal_nachziehen() {
  local d="$1" mode datei="${1^^}_ROTATION_STATE" vorher
  local tokenliste="${1^^}_SERVICE_TOKENS" schluesselliste="${1^^}_ACTOR_PUBLIC_KEYS"
  mode="$("${d}_deployment_mode" 2>/dev/null)" || return 0
  [[ "$mode" != "disabled" ]] || return 0
  "${d}_zugang_laden"
  dienst_portal_sichern "$d"
  if [[ "$mode" == "external" ]]; then dienst_print_eintraege "$d"
  elif [[ ! -e "${!datei}" ]]; then
    vorher="${!tokenliste:-} ${!schluesselliste:-}"
    dienst_listen_angleichen "$d"
    [[ "$vorher" == "${!tokenliste:-} ${!schluesselliste:-}" ]] || \
      info "Der Zugang des Mandantenportals gilt erst nach einem Neustart von $d-api: ./taxtronik $d setup managed (deploy und update starten sie selbst neu)."
  fi
}

# Dienste der Konsole, die den Zugang dieser Aufrufer tragen. Ein Stand ohne
# Portaldienst hat fuer dessen Zugang keinen.
dienst_konsolendienste() {
  local aufrufer
  for aufrufer in "$@"; do
    if [[ "$aufrufer" == "kanzlei" ]]; then printf 'app\nworker\n'
    elif portal_vorgesehen; then printf 'portal\n'; fi
  done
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
  local d="$1" p="${1^^}" token liste
  local -n _wert="${1^^}_SERVICE_TOKEN" _liste="${1^^}_SERVICE_TOKENS"
  if [[ -z "${_wert:-}" ]]; then
    [[ -z "${_liste:-}" ]] || die "${p}_SERVICE_TOKEN fehlt, ${p}_SERVICE_TOKENS ist gesetzt: Konfiguration klaeren (./taxtronik doctor)${DIENST[$d.zugang_neu]:-}."
    token="$(dienst_token_erzeugen)"
    liste="$(dienst_liste_mit "$d" token kanzlei "$token")" || exit 1
    "${d}_set" "${p}_SERVICE_TOKEN" "$token" "${p}_SERVICE_TOKENS" "$liste"
    info "${DIENST[$d.name]}-Dienst-Token erzeugt."
  elif [[ -z "${_liste:-}" ]]; then
    tcms_valid_token "$_wert" || die "${p}_SERVICE_TOKEN hat kein gueltiges Format; ./taxtronik $d rotate-token nach Korrektur."
    dienst_eintraege_setzen "$d" token kanzlei "$_wert"
  fi
}

# Verschieden von den laufenden Tokens aller Aufrufer beider Dienste.
dienst_token_erzeugen() {
  local key
  local -a vergeben=()
  for key in {TCMS,FIBU}{,_PORTAL}_SERVICE_TOKEN{,_NEXT}; do vergeben+=("${!key:-}"); done
  tcms_generate_token "${vergeben[@]}"
}

# Neues Akteurspaar, $2: Aufrufer (kanzlei); _TCMS_GEN_PUBLIC nennt danach den
# oeffentlichen Teil.
dienst_keypair_anlegen() {
  local d="$1" p fuer="${DIENST[$1.schluessel_fuer]:-}"
  p="$(dienst_praefix "$d" "${2:-kanzlei}")"
  [[ "${2:-kanzlei}" == "kanzlei" ]] || fuer+=" (Mandantenportal)"
  tcms_generate_keypair ""
  "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_TCMS_GEN_PRIVATE" "${p}_ACTOR_KEY_ID" "$_TCMS_GEN_KID"
  unset _TCMS_GEN_PRIVATE
  info "Ed25519-Akteursschluessel$fuer erzeugt (kid $_TCMS_GEN_KID)."
}

# Was der Betreiber eines externen Dienstes hinterlegen muss, damit beide Aufrufer
# hineinkommen. Oeffentliche Schluessel sind ausgebbar, von einem Token nur, wo
# er liegt.
dienst_print_eintraege() {
  local d="$1" p="${1^^}" aufrufer eigen public tokens="" schluessel="" ablage="${DIENST[$1.ablage]}"
  for aufrufer in "${DIENST_AUFRUFER[@]}"; do
    eigen="$(dienst_praefix "$d" "$aufrufer")"
    public="$(tcms_public_key_for_private "$(tcms_effective_env "${eigen}_ACTOR_PRIVATE_KEY")")" || return 0
    schluessel+="  $aufrufer:$(tcms_effective_env "${eigen}_ACTOR_KEY_ID"):${DIENST[$d.arten_$aufrufer]}=$public"$'\n'
    tokens+="  $aufrufer:<Wert von ${eigen}_SERVICE_TOKEN aus $ablage>"$'\n'
  done
  # Wie info: Nicht schreibbar (volle Platte) bricht die schon wirksame Einrichtung nicht ab.
  printf '\nEintraege fuer das externe %s, je Aufrufer einer.\n%s_ACTOR_PUBLIC_KEYS (oeffentlich):\n%s' \
    "${DIENST[$d.titel]}" "$p" "$schluessel" || true
  printf '%s_SERVICE_TOKENS (geheim, nur auf einem geschuetzten Weg uebergeben):\n%s\n' "$p" "$tokens" || true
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
    die "$kid fehlt oder ist ungueltig; bei ${p}_DEPLOYMENT=external wird der vorhandene Schluessel nicht ersetzt. Die Kennung steht beim externen $titel in ${p}_ACTOR_PUBLIC_KEYS im Eintrag mit dem oeffentlichen Schluessel ${public:-(openssl fehlt)}; als $kid in $ENVFILE eintragen. Ist er dort nicht hinterlegt: ./taxtronik $d setup external (neues Paar)."
  fi
}

dienst_configure_external() {
  local d="$1" p="${1^^}" titel="${DIENST[$1.titel]}" url token portal intern="${1^^}_MANAGED_URL"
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
  portal="$(tcms_effective_env "${p}_PORTAL_SERVICE_TOKEN")"
  if [[ -z "$portal" && -t 0 ]]; then
    read -rsp "Eigenes Dienst-Token des Mandantenportals (leer: hier erzeugen; wird nicht angezeigt): " portal || true
    printf '\n'
  fi
  [[ -z "$portal" ]] || tcms_valid_token "$portal" || die "Dienst-Token des Mandantenportals hat kein gueltiges Format (32-512 Zeichen, kein Platzhalter)."
  [[ "$portal" != "$token" ]] || die "Kanzlei und Mandantenportal brauchen verschiedene Dienst-Tokens."
  "${d}_external_keypair_anlegen"
  # Dienstseitige Listen (TOKENS, PUBLIC_KEYS) gehoeren dem externen Betreiber.
  "${d}_set" "${p}_URL" "${url%/}" "${p}_SERVICE_TOKEN" "$token" "${p}_PORTAL_SERVICE_TOKEN" "$portal" \
    "${p}_SERVICE_TOKENS" "" "${p}_ACTOR_PUBLIC_KEYS" "" "${p}_DEPLOYMENT" external
  dienst_portal_sichern "$d"
  dienst_print_eintraege "$d"
}

# Nicht-interaktiver Teil von deploy/update (prepare_env_interactive). Ein
# fehlender Modus wird als disabled persistiert, damit ein normales Update nie
# nachfragt; einschalten nur bewusst per ./taxtronik <dienst> setup oder im
# Initialsetup.
dienst_configure_for_env() {
  local d="$1" key="${1^^}_DEPLOYMENT" url="${1^^}_URL" intern="${1^^}_MANAGED_URL" mode rest
  mode="$("${d}_deployment_mode")" || die "$key muss managed, external oder disabled sein."
  [[ "$mode" == "disabled" ]] || "${d}_zugang_laden"
  case "$mode" in
    disabled)
      [[ -n "$(get_env "$key")" ]] || set_env "$key" disabled
      # Nach einem rollback kennt `disable` des aelteren Stands den Zugang des
      # Portals nicht und laesst ihn stehen.
      for rest in "${d^^}"_PORTAL_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}{,_NEXT}; do "${d}_leeren" "$rest"; done
      ;;
    managed)
      # deploy/update enden hier, bevor sie etwas veraendern.
      "${DIENST[$d.startsperre]}" "deploy/update verweigert."
      "${d}_ensure_geheimnisse"
      [[ "${!url:-}" == "${!intern}" ]] || "${d}_set" "$url" "${!intern}"
      ;;
    external)
      "${d}_assert_external_keypair"
      # Bis der Betreiber den Zugang des Portals hinterlegt, weist sein Dienst nur
      # das Portal ab; die Kanzlei arbeitet weiter.
      dienst_portal_sichern "$d"
      dienst_print_eintraege "$d"
      ;;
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

# Dienste der Konsole mit der aktuellen Umgebung neu erzeugen (Netze,
# Zugangswerte). $2...: nur die dieser Aufrufer.
dienst_restart_writers() {
  local d="$1"
  local -a dienste
  shift
  (( $# > 0 )) || set -- "${DIENST_AUFRUFER[@]}"
  mapfile -t dienste < <(dienst_konsolendienste "$@")
  if (( ${#dienste[@]} == 0 )); then
    info "Dieser Stand startet keinen Dienst mit dem Zugang $*; kein Neustart noetig."
    return 0
  fi
  if [[ " ${dienste[*]} " == *" portal "* ]] && portal_angehalten; then
    info "Das Mandantenportal laeuft nicht und bleibt aus; es uebernimmt die neue Konfiguration beim naechsten Start (./taxtronik up -d portal)."
    mapfile -t dienste < <(printf '%s\n' "${dienste[@]}" | grep -vx portal)
    (( ${#dienste[@]} > 0 )) || return 0
  fi
  info "Mit neuer ${DIENST[$d.name]}-Konfiguration neu starten: ${dienste[*]}"
  compose up -d --no-deps --force-recreate --wait --wait-timeout 300 "${dienste[@]}" || \
    die "Nicht neu gestartet: ${dienste[*]}."
  [[ " ${dienste[*]} " != *" app "* ]] || smoke_app || die "App nach dem Neustart nicht healthy."
  [[ " ${dienste[*]} " != *" portal "* ]] || smoke_portal || die "Mandantenportal nach dem Neustart nicht healthy."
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
# Eine Rotation gehoert einem Aufrufer (_ROT_AUFRUFER) und startet neben der API
# nur dessen Dienste neu; die Eintraege des anderen bleiben unberuehrt.
#
# Akteursbestaetigungen leben <= 120 s; der alte oeffentliche Schluessel bleibt
# >= 5 Minuten nach dem Neustart der Aufrufer gelistet. Tokens: keine Wartezeit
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
    read -r _ROT_KIND _ROT_PHASE _ROT_OLD _ROT_NEW _ _ROT_AUFRUFER _ROT_SEIT <<<"$ausgabe"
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

# Befehl, der die offene Rotation fortsetzt.
dienst_rotation_befehl() {
  printf './taxtronik %s rotate-%s' "$1" "$_ROT_KIND"
  [[ "$_ROT_AUFRUFER" == "kanzlei" ]] || printf ' --aufrufer %s' "$_ROT_AUFRUFER"
}

dienst_rotation_next_id() {
  local p token private kid
  p="$(dienst_praefix "$1" "$_ROT_AUFRUFER")"
  token="${p}_SERVICE_TOKEN_NEXT" private="${p}_ACTOR_PRIVATE_KEY_NEXT" kid="${p}_ACTOR_KEY_ID_NEXT"
  if [[ "$_ROT_KIND" == "token" ]]; then
    [[ -n "${!token:-}" ]] && tcms_token_id "${!token}"
  else
    [[ -n "${!private:-}" ]] && printf '%s' "${!kid:-}"
  fi
  return 0
}

dienst_rotation_current_id() {
  local p token kid
  p="$(dienst_praefix "$1" "$_ROT_AUFRUFER")"
  token="${p}_SERVICE_TOKEN" kid="${p}_ACTOR_KEY_ID"
  if [[ "$_ROT_KIND" == "token" ]]; then tcms_token_id "${!token:-}"
  else printf '%s' "${!kid:-}"; fi
}

dienst_rotation_clear_next() {
  local p
  p="$(dienst_praefix "$1" "$_ROT_AUFRUFER")"
  if [[ "$_ROT_KIND" == "token" ]]; then
    "${1}_leeren" "${p}_SERVICE_TOKEN_NEXT"
  else
    "${1}_leeren" "${p}_ACTOR_PRIVATE_KEY_NEXT"
    "${1}_leeren" "${p}_ACTOR_KEY_ID_NEXT"
  fi
}

# Aktuelle Konfiguration des Aufrufers ($3) muss konsistent sein, bevor rotiert wird.
dienst_assert_rotation_baseline() {
  local d="$1" art="$2" aufrufer="$3" p name form eintraege public
  p="$(dienst_praefix "$d" "$aufrufer")"
  name="$(dienst_listenname "$d" "$art")"
  local -n _token="${p}_SERVICE_TOKEN" _privat="${p}_ACTOR_PRIVATE_KEY" _kid="${p}_ACTOR_KEY_ID"
  form="$(dienst_liste_form "$d" "$art" "${!name:-}")" || die "$name ist ungueltig."
  [[ "$aufrufer" == "kanzlei" || "$form" == "neu" ]] || \
    die "$name nennt noch keine Aufrufer; zuerst ./taxtronik update bzw. deploy abschliessen."
  eintraege="$(dienst_eintraege "${!name:-}" "$aufrufer")"
  if [[ "$art" == "token" ]]; then
    tcms_valid_token "${_token:-}" || die "${p}_SERVICE_TOKEN hat kein gueltiges Format."
    [[ "$eintraege" == "$_token" ]] || \
      die "$name muss vor einer Rotation fuer $aufrufer genau das aktuelle Token enthalten (./taxtronik $d status)."
  else
    public="$(tcms_public_key_for_private "${_privat:-}")" || \
      die "${p}_ACTOR_PRIVATE_KEY ist kein PKCS#8-Ed25519-Schluessel."
    [[ "$eintraege" == "${_kid:-}=${public}" ]] || \
      die "$name muss vor einer Rotation fuer $aufrufer genau den aktuellen Schluessel enthalten (./taxtronik $d status)."
  fi
}

dienst_rotation_begin() {
  local d="$1" kind="$2" aufrufer="$3" p name token
  p="$(dienst_praefix "$d" "$aufrufer")"
  name="${d^^}_ACTOR_PUBLIC_KEYS"
  local -n _token="${p}_SERVICE_TOKEN" _kid="${p}_ACTOR_KEY_ID"
  dienst_assert_rotation_baseline "$d" "$kind" "$aufrufer"
  if [[ "$kind" == "token" ]]; then
    token="$(dienst_token_erzeugen)"
    dienst_rotation_schritt "$d" beginnen token "$(tcms_token_id "$_token")" "$(tcms_token_id "$token")" "$(tcms_now)" "$aufrufer"
    "${d}_set" "${p}_SERVICE_TOKEN_NEXT" "$token"
  else
    tcms_generate_keypair "$(dienst_eintraege "${!name}" kanzlei),$(dienst_eintraege "${!name}" portal)"
    dienst_rotation_schritt "$d" beginnen key "$_kid" "$_TCMS_GEN_KID" "$(tcms_now)" "$aufrufer"
    "${d}_set" "${p}_ACTOR_KEY_ID_NEXT" "$_TCMS_GEN_KID" "${p}_ACTOR_PRIVATE_KEY_NEXT" "$_TCMS_GEN_PRIVATE"
    unset _TCMS_GEN_PRIVATE
  fi
  info "${DIENST[$d.rotation]} vorbereitet ($aufrufer): ${_ROT_OLD} -> ${_ROT_NEW}"
}

# Phase prepared: neuen Eintrag veroeffentlichen und die API neu starten.
dienst_rotation_publish() {
  local d="$1" p name eintraege next_id public
  p="$(dienst_praefix "$d" "$_ROT_AUFRUFER")"
  name="$(dienst_listenname "$d" "$_ROT_KIND")"
  local -n _token="${p}_SERVICE_TOKEN_NEXT" _privat="${p}_ACTOR_PRIVATE_KEY_NEXT"
  next_id="$(dienst_rotation_next_id "$d")"
  if [[ "$next_id" != "$_ROT_NEW" ]]; then
    # Abbruch vor dem Schreiben des neuen Werts: nichts wurde veroeffentlicht.
    warn "Unterbrochene Vorbereitung ohne neuen Wert gefunden; Rotation beginnt neu."
    dienst_rotation_clear_next "$d"
    dienst_rotation_begin "$d" "$_ROT_KIND" "$_ROT_AUFRUFER"
    next_id="$_ROT_NEW"
  fi
  eintraege="$(dienst_eintraege "${!name:-}" "$_ROT_AUFRUFER")"
  if [[ "$_ROT_KIND" == "token" ]]; then
    tcms_token_list_contains "$eintraege" "$_token" || eintraege+="${eintraege:+,}$_token"
    tcms_valid_token_list "$eintraege" || die "$name waere ungueltig; Rotation angehalten."
  else
    public="$(tcms_public_key_for_private "$_privat")" || \
      die "Neuer privater Schluessel ist ungueltig; Rotation angehalten."
    [[ -n "$(tcms_public_key_of_kid "$eintraege" "$next_id")" ]] || eintraege+="${eintraege:+,}${next_id}=${public}"
    [[ "$(tcms_public_key_of_kid "$eintraege" "$next_id")" == "$public" ]] || \
      die "kid $next_id ist mit einem anderen Schluessel gelistet; Rotation angehalten."
    tcms_valid_public_key_list "$eintraege" || die "$name waere ungueltig; Rotation angehalten."
  fi
  dienst_eintraege_setzen "$d" "$_ROT_KIND" "$_ROT_AUFRUFER" "$eintraege"
  "${d}_restart_api" || die "$d-api mit alt+neu nicht healthy; Rotation bleibt in Phase prepared (erneut ausfuehren)."
  dienst_rotation_schritt "$d" weiter dienst published "$(tcms_now)"
  info "$d-api akzeptiert alten und neuen Wert."
}

# Phase published: die Dienste des Aufrufers umstellen (idempotent), Zeitpunkt
# festhalten.
dienst_rotation_switch() {
  local d="$1" p
  p="$(dienst_praefix "$d" "$_ROT_AUFRUFER")"
  local -n _token="${p}_SERVICE_TOKEN_NEXT" _privat="${p}_ACTOR_PRIVATE_KEY_NEXT" _kid="${p}_ACTOR_KEY_ID_NEXT"
  if [[ "$(dienst_rotation_current_id "$d")" != "$_ROT_NEW" ]]; then
    [[ "$(dienst_rotation_next_id "$d")" == "$_ROT_NEW" ]] || \
      die "Neuer Wert fehlt (${DIENST[$d.ablage]}), $_ROT_AUFRUFER ist nicht umgestellt; Rotation nicht fortsetzbar (manuell pruefen)."
    if [[ "$_ROT_KIND" == "token" ]]; then
      "${d}_set" "${p}_SERVICE_TOKEN" "$_token"
    else
      "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_privat" "${p}_ACTOR_KEY_ID" "$_kid"
    fi
  elif [[ "$_ROT_KIND" == "key" && -n "${_privat:-}" ]]; then
    # Abbruch zwischen den beiden Schreibvorgaengen: Paar vervollstaendigen.
    "${d}_set" "${p}_ACTOR_PRIVATE_KEY" "$_privat"
  fi
  dienst_restart_writers "$d" "$_ROT_AUFRUFER"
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
  local d="$1" p name entry id kept=""
  local -a entries
  dienst_rotation_clear_next "$d"
  dienst_rotation_assert_current "$d"
  if ! "${d}_rotation_wait" $(( _ROT_SEIT + DIENST_ROTATION_MIN_WAIT[$_ROT_KIND] )); then
    info "${DIENST[$d.rotation]} ist bereits abgeschlossen: ${_ROT_NEW} aktiv."
    return 0
  fi
  p="$(dienst_praefix "$d" "$_ROT_AUFRUFER")"
  name="$(dienst_listenname "$d" "$_ROT_KIND")"
  local -n _token="${p}_SERVICE_TOKEN" _kid="${p}_ACTOR_KEY_ID"
  IFS=',' read -r -a entries <<<"$(dienst_eintraege "${!name:-}" "$_ROT_AUFRUFER")"
  for entry in "${entries[@]}"; do
    if [[ "$_ROT_KIND" == "token" ]]; then id="$(tcms_token_id "$entry")"; else id="${entry%%=*}"; fi
    [[ "$id" == "$_ROT_OLD" ]] || kept+="${kept:+,}$entry"
  done
  if [[ "$_ROT_KIND" == "token" ]]; then
    tcms_token_list_contains "$kept" "$_token" || die "Aktuelles Token fehlt in der Liste; nichts entfernt."
  else
    [[ -n "$(tcms_public_key_of_kid "$kept" "$_kid")" ]] || die "Aktueller Schluessel fehlt in der Liste; nichts entfernt."
  fi
  dienst_eintraege_setzen "$d" "$_ROT_KIND" "$_ROT_AUFRUFER" "$kept"
  "${d}_restart_api" || die "$d-api nach dem Entfernen nicht healthy; erneut ausfuehren (Zustand bleibt)."
  dienst_rotation_schritt "$d" beenden dienst
  info "${DIENST[$d.rotation]} abgeschlossen ($_ROT_AUFRUFER): ${_ROT_OLD} entfernt, ${_ROT_NEW} aktiv."
}

# [--aufrufer <name>] nach _ROTIERT_FUER, ohne Angabe die Kanzlei. Unbekannte
# Argumente nie wiedergeben: Es koennte ein Token sein.
dienst_aufrufer_option() {
  _ROTIERT_FUER=kanzlei
  (( $# > 0 )) || return 0
  [[ $# == 2 && "$1" == "--aufrufer" && -n "$2" && " ${DIENST_AUFRUFER[*]} " == *" $2 "* ]] || \
    die "Nur --aufrufer kanzlei oder --aufrufer portal erlaubt."
  _ROTIERT_FUER="$2"
}

# Erwartet geladene Werte und die Sperre des Dienstes. $2: token oder key,
# $3: Folge, wenn eine Wiederherstellung offen ist, $4: Aufrufer.
dienst_rotieren() {
  local d="$1" kind="$2" aufrufer="$4" datei="${1^^}_ROTATION_STATE" rotation="${DIENST[$1.rotation]}"
  "${d}_managed" || \
    die "rotate-$kind gilt fuer ${d^^}_DEPLOYMENT=managed. Externes ${DIENST[$d.titel]}: docs/operations/secret-rotation.md (Abschnitt ${DIENST[$d.titel]})."
  "${DIENST[$d.startsperre]}" "$3"
  if [[ -e "${!datei}" ]]; then
    dienst_rotation_lesen "$d"
    [[ "$_ROT_KIND $_ROT_AUFRUFER" == "$kind $aufrufer" ]] || \
      die "Eine $rotation ($_ROT_KIND, $_ROT_AUFRUFER) ist nicht abgeschlossen; zuerst $(dienst_rotation_befehl "$d") erneut ausfuehren."
    info "Unterbrochene $rotation wird fortgesetzt (Phase $_ROT_PHASE)."
  else
    dienst_rotation_begin "$d" "$kind" "$aufrufer"
  fi
  [[ "$_ROT_PHASE" != "prepared" ]] || dienst_rotation_publish "$d"
  [[ "$_ROT_PHASE" != "published" ]] || dienst_rotation_switch "$d"
  dienst_rotation_retire "$d"
}

dienst_rotation_status() {
  local datei="${1^^}_ROTATION_STATE"
  [[ -e "${!datei}" ]] || return 0
  dienst_rotation_lesen "$1"
  printf 'Rotation         : %s von %s in Phase %s (%s -> %s); fortsetzen mit %s\n' \
    "$_ROT_KIND" "$_ROT_AUFRUFER" "$_ROT_PHASE" "$_ROT_OLD" "$_ROT_NEW" "$(dienst_rotation_befehl "$1")"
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
        # Die Tokens kennt der externe Betreiber; der eigene Dienst bekommt
        # neue statt fremder, mehrfach verwendeter Geheimnisse.
        "${d}_set" "${d^^}_SERVICE_TOKEN" "" "${d^^}_PORTAL_SERVICE_TOKEN" "" "${d^^}_URL" ""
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
  for key in "${d^^}"_{URL,SERVICE_TOKENS,ACTOR_PUBLIC_KEYS} \
    "${d^^}"{,_PORTAL}_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}{,_NEXT} "$@"; do
    "${d}_leeren" "$key"
  done
}

# Erst die Konsole ohne den Dienst neu starten, dann ihn und seinen Zeitplan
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
  local url="${1^^}_URL" token="${1^^}_SERVICE_TOKEN" aufrufer kid
  printf 'URL              : %s\n' "${!url:-<fehlt>}"
  for aufrufer in "${DIENST_AUFRUFER[@]}"; do
    kid="$(dienst_praefix "$1" "$aufrufer")_ACTOR_KEY_ID"
    printf 'Aufrufer %-8s: Arten %s; kid %s\n' "$aufrufer" "${DIENST[$1.arten_$aufrufer]}" "${!kid:-<fehlt>}"
  done
  dienst_status_vertrag "$1" dienst_stand_extern "${!url:-}" "${!token:-}"
}

dienst_status_zugang() {
  local d="$1" aufrufer p tokens schluessel token kid
  local -n _tokens="${1^^}_SERVICE_TOKENS" _oeffentlich="${1^^}_ACTOR_PUBLIC_KEYS"
  local -n _version="${1^^}_VERSION" _api="${1^^}_API_DIGEST_SUFFIX"
  printf 'Images           : %s:%s%s\n' "${DIENST[$d.images]}" "${_version:-<fehlt>}" \
    "$([[ -n "${_api:-}" ]] && printf ' (per Digest)' || printf ' (lokal)')"
  for aufrufer in "${DIENST_AUFRUFER[@]}"; do
    p="$(dienst_praefix "$d" "$aufrufer")"
    token="${p}_SERVICE_TOKEN" kid="${p}_ACTOR_KEY_ID"
    tokens="$(dienst_eintraege "${_tokens:-}" "$aufrufer")"
    schluessel="$(dienst_eintraege "${_oeffentlich:-}" "$aufrufer")"
    printf 'Aufrufer %-8s: Arten %s; %s Token, aktuelles %s; kid %s, aktiv %s\n' "$aufrufer" \
      "${DIENST[$d.arten_$aufrufer]}" "$(tcms_list_count "$tokens")" \
      "$(tcms_token_list_contains "$tokens" "${!token:-}" && printf 'gelistet' || printf 'NICHT gelistet')" \
      "$(tcms_kids_of_list "$schluessel")" "${!kid:-<fehlt>}"
  done
  [[ "$(dienst_liste_form "$d" token "${_tokens:-}")" != "alt" ]] || \
    printf 'Listen           : noch ohne Aufrufer; deploy/update stellen sie mit den neuen Images um\n'
}

# $1: Container, $2: Netze.
dienst_status_container() {
  local container cstate network networks
  for container in $1; do
    cstate="$(docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>/dev/null || printf 'fehlt')"
    printf '%-17s: %s\n' "${container#taxtronik-}" "$cstate"
  done
  for container in $(dienst_konsolendienste "${DIENST_AUFRUFER[@]}"); do
    container="taxtronik-$container"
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
      for key in "$p"_URL "$p"{,_PORTAL}_{SERVICE_TOKEN,ACTOR_PRIVATE_KEY,ACTOR_KEY_ID}; do
        [[ -n "${!key:-}" ]] || continue
        _doctor_zeile FEHLT "$key" "bei disabled muessen die ${DIENST[$d.name]}-Zugangswerte leer sein (./taxtronik $d disable)"
        return 0
      done
      ;;
    external)
      if "${d}_valid_external_url" "${_url:-}"; then _doctor_zeile OK "${p}_URL" "extern: $_url"
      else _doctor_zeile FEHLT "${p}_URL" "externes $titel braucht ${DIENST[$d.url_regel]} (nicht $_intern)"; fi
      if _doctor_dienst_token "$d" kanzlei; then _doctor_zeile OK "${p}_SERVICE_TOKEN" "${#_token} Zeichen"; fi
      _doctor_dienst_schluessel "$d" kanzlei "${DIENST[$d.abhilfe_external]}"
      if _doctor_dienst_token "$d" portal; then _doctor_zeile OK "${p}_PORTAL_SERVICE_TOKEN" "gueltig, Arten ${DIENST[$d.arten_portal]}"; fi
      _doctor_dienst_schluessel "$d" portal "./taxtronik doctor --fix"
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

# Name eines anderen Zugangswerts derselben Endung ($2), dem $1 gleicht (leer:
# keiner). $3: Dienste, deren Werte doctor schon kennt.
_doctor_dienst_doppelt() {
  local key="$1" endung="$2" dienst anderer
  for dienst in $3; do
    for anderer in "${dienst^^}"{,_PORTAL}"_$endung"; do
      [[ "$anderer" == "$key" || "${!key}" != "${!anderer:-}" ]] || { printf '%s' "$anderer"; return 0; }
    done
  done
}

# rc 1: Token des Aufrufers ($2) fehlt, ist ungueltig oder gleicht einem anderen.
_doctor_dienst_token() {
  local d="$1" key abhilfe="./taxtronik $1 setup" fremd
  key="$(dienst_praefix "$d" "$2")_SERVICE_TOKEN"
  [[ "$2" == "kanzlei" ]] || abhilfe="./taxtronik doctor --fix"
  if ! tcms_valid_token "${!key:-}"; then
    _doctor_zeile FEHLT "$key" "fehlt/ungueltig (32-512 Zeichen, kein Platzhalter) -> $abhilfe"
    return 1
  fi
  fremd="$(_doctor_dienst_doppelt "$key" SERVICE_TOKEN "$d ${DIENST[$d.verschieden_von]:-}")"
  [[ -n "$fremd" ]] || return 0
  _doctor_zeile FEHLT "$key" "gleicht $fremd; jeder Aufrufer braucht je Dienst ein eigenes Token"
  return 1
}

# $2: Aufrufer, $3: Abhilfe; deploy/update ersetzen das Paar der Kanzlei nie.
_doctor_dienst_schluessel() {
  local d="$1" p key kid fremd
  p="$(dienst_praefix "$d" "$2")"
  key="${p}_ACTOR_PRIVATE_KEY" kid="${p}_ACTOR_KEY_ID"
  if ! tcms_valid_private_key "${!key:-}"; then
    _doctor_zeile FEHLT "$key" "kein PKCS#8-Ed25519-Schluessel (base64); $3"
    return 0
  elif ! tcms_valid_kid "${!kid:-}"; then
    _doctor_zeile FEHLT "$kid" "fehlt/ungueltig (1-64 Zeichen A-Z a-z 0-9 . _ -); $3"
    return 0
  fi
  fremd="$(_doctor_dienst_doppelt "$key" ACTOR_PRIVATE_KEY "$d ${DIENST[$d.verschieden_von]:-}")"
  if [[ -n "$fremd" ]]; then
    _doctor_zeile FEHLT "$key" "gleicht $fremd; jeder Aufrufer braucht je Dienst ein eigenes Schluesselpaar"
  else
    _doctor_zeile OK "${p}_ACTOR_KEY" "Ed25519, kid ${!kid}, Arten ${DIENST[$d.arten_$2]}"
  fi
}

# managed: Passwoerter, Zugaenge und die Listen der API.
_doctor_dienst_zugang() {
  local d="$1" p="${1^^}" art name form aufrufer
  _doctor_dienst_db_passwoerter "$d"
  for art in token key; do
    name="$(dienst_listenname "$d" "$art")"
    if ! form="$(dienst_liste_form "$d" "$art" "${!name:-}")"; then
      _doctor_zeile FEHLT "$name" "Liste ungueltig (Format, Aufrufer, Arten, Doppelte)"
    elif [[ "$form" == "leer" ]]; then
      _doctor_zeile FEHLT "$name" "fehlt -> ./taxtronik $d setup managed"
      form=""
    elif [[ "$form" == "alt" ]]; then
      _doctor_zeile WARN "$name" "noch ohne Aufrufer; deploy/update stellen sie mit den neuen Images um"
    fi
    for aufrufer in "${DIENST_AUFRUFER[@]}"; do "_doctor_dienst_gelistet_$art" "$d" "$aufrufer" "$form"; done
  done
}

# Der Zugang des Portals kommt erst mit dem naechsten Neustart der API in die
# Listen; bis dahin laeuft die Kanzlei ohne Einschraenkung.
_doctor_dienst_nicht_gelistet() {
  local d="$1" aufrufer="$2" name="$3" was="$4"
  if [[ "$aufrufer" == "kanzlei" ]]; then
    _doctor_zeile FEHLT "$name" "$was von app/worker ist nicht gelistet; $d-api wiese es ab"
  else
    _doctor_zeile WARN "$name" "$was des Mandantenportals ist noch nicht gelistet -> ./taxtronik $d setup managed (oder deploy/update)"
  fi
}

# $2: Aufrufer, $3: Form der Liste (leer: ungueltig, schon gemeldet).
_doctor_dienst_gelistet_token() {
  local d="$1" aufrufer="$2" form="$3" p name="${1^^}_SERVICE_TOKENS" rotation="${1^^}_ROTATION_STATE" eintraege
  p="$(dienst_praefix "$d" "$aufrufer")"
  local -n _token="${p}_SERVICE_TOKEN"
  _doctor_dienst_token "$d" "$aufrufer" || return 0
  [[ -n "$form" && "$form $aufrufer" != "alt portal" ]] || return 0
  eintraege="$(dienst_eintraege "${!name}" "$aufrufer")"
  if ! tcms_token_list_contains "$eintraege" "$_token"; then
    _doctor_dienst_nicht_gelistet "$d" "$aufrufer" "$name" "aktuelles Token"
  elif [[ "$eintraege" != "$_token" && ! -e "${!rotation}" ]]; then
    _doctor_zeile WARN "$name" "enthaelt weitere Tokens von $aufrufer ohne laufende Rotation (docs/operations/secret-rotation.md)"
  else
    _doctor_zeile OK "${p}_SERVICE_TOKEN" "gueltig und gelistet ($aufrufer)"
  fi
}

_doctor_dienst_gelistet_key() {
  local d="$1" aufrufer="$2" form="$3" p name="${1^^}_ACTOR_PUBLIC_KEYS" rotation="${1^^}_ROTATION_STATE"
  local eintraege listed public abhilfe="${DIENST[$1.abhilfe_managed]}"
  p="$(dienst_praefix "$d" "$aufrufer")"
  local -n _privat="${p}_ACTOR_PRIVATE_KEY" _kid="${p}_ACTOR_KEY_ID"
  [[ "$aufrufer" == "kanzlei" ]] || abhilfe="./taxtronik doctor --fix"
  _doctor_dienst_schluessel "$d" "$aufrufer" "$abhilfe"
  [[ -n "$form" && "$form $aufrufer" != "alt portal" ]] || return 0
  eintraege="$(dienst_eintraege "${!name}" "$aufrufer")"
  listed="$(tcms_public_key_of_kid "$eintraege" "${_kid:-}")"
  if [[ -z "$listed" ]]; then
    _doctor_dienst_nicht_gelistet "$d" "$aufrufer" "$name" "kid ${_kid:-?}"
  elif ! command -v openssl >/dev/null 2>&1; then
    _doctor_zeile WARN "$name" "openssl fehlt; Zuordnung privat/oeffentlich nicht pruefbar"
  elif ! public="$(tcms_public_key_for_private "${_privat:-}")" || [[ "$public" != "$listed" ]]; then
    _doctor_zeile FEHLT "$name" "gelisteter Schluessel zu kid $_kid passt nicht zum privaten Schluessel"
  elif [[ "$eintraege" != *,* || -e "${!rotation}" ]]; then
    _doctor_zeile OK "$name" "$aufrufer: kid $(tcms_kids_of_list "$eintraege"), Arten ${DIENST[$d.arten_$aufrufer]}; passt zum privaten Schluessel"
  else
    _doctor_zeile WARN "$name" "weitere Schluessel von $aufrufer ohne laufende Rotation (kid $(tcms_kids_of_list "$eintraege"))"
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
  local d="$1" p="${1^^}" ausgang="${DIENST[$1.ausgangsnetz]:-}" netz soll intern netze container eigenes name
  local -n _db="${1^^}_DB_CONTAINER" _backend="${1^^}_BACKEND_NETWORK" _frontend="${1^^}_FRONTEND_NETWORK" \
    _portal="${1^^}_PORTAL_NETWORK"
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
  for container in app portal worker; do
    netze="$(dienst_container_netze "taxtronik-$container")"
    [[ -n "$netze" ]] || continue
    if [[ " $netze" == *" $_backend "* ]] || [[ -n "$ausgang" && " $netze" == *" $ausgang "* ]]; then
      _doctor_zeile FEHLT "${p}_NETZ_$container" "${DIENST[$d.netz_verboten]}"
      continue
    fi
    # Das Portal hat zum Dienst ein eigenes Netz, Kanzlei und Worker teilen das andere.
    eigenes="$_frontend" name="Frontend"
    if [[ "$container" == portal ]]; then
      eigenes="$_portal" name="Portal"
      if [[ " $netze" == *" $_frontend "* ]]; then
        _doctor_zeile FEHLT "${p}_NETZ_$container" "haengt im $d-frontend der Kanzlei"
        continue
      fi
    fi
    if [[ " $netze" != *" $eigenes "* ]]; then
      _doctor_zeile WARN "${p}_NETZ_$container" "nicht im ${eigenes#taxtronik-}; Neustart noetig (./taxtronik $d setup managed)"
    else
      _doctor_zeile OK "${p}_NETZ_$container" "nur $name-Netz"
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
