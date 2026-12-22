#!/usr/bin/env bash
# =============================================================================
# scripts/ci/apt.sh: apt-get in CI nur gegen Ubuntu-Archiv und PGDG, `update`
# mit drei Versuchen (CI-Lauf 3895: git-core-PPA des Runner-Images mit 503).
# apt-get ist eine Attrappe, die Argumente und die uebergebenen Quellen
# protokolliert. Aufruf: bash scripts/tests/ci-apt.test.sh
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SKRIPT="$ROOT/scripts/ci/apt.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TMP_DIR"' EXIT
TESTS=0

fail() {
  printf 'not ok - %s\n' "$*" >&2
  exit 1
}
pass() {
  TESTS=$((TESTS + 1))
  printf 'ok %s - %s\n' "$TESTS" "$*"
}

# Quellen wie im Runner-Image act-22.04 plus Faelle, die nicht durchrutschen duerfen.
etc_anlegen() {
  local etc="$1"
  mkdir -p "$etc/sources.list.d"
  cat >"$etc/sources.list" <<'EOF'
# Kommentar
deb http://archive.ubuntu.com/ubuntu/ jammy main restricted
deb-src http://archive.ubuntu.com/ubuntu/ jammy main
deb http://security.ubuntu.com/ubuntu/ jammy-security main
deb http://archive.ubuntu.com.evil.example/ubuntu/ jammy main
deb http://evilarchive.ubuntu.com/ubuntu/ jammy main
deb ftp://archive.ubuntu.com/ubuntu/ jammy universe
EOF
  printf 'deb https://ppa.launchpadcontent.net/git-core/ppa/ubuntu/ jammy main\n' \
    >"$etc/sources.list.d/git-core-ubuntu-ppa-jammy.list"
  printf 'deb [arch=amd64,armhf,arm64 signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/ubuntu/22.04/prod jammy main\n' \
    >"$etc/sources.list.d/microsoft-prod.list"
  printf 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] http://apt.postgresql.org/pub/repos/apt jammy-pgdg main\n' \
    >"$etc/sources.list.d/pgdg.list"
  cat >"$etc/sources.list.d/ubuntu.sources" <<'EOF'
Types: deb
URIs: http://de.archive.ubuntu.com/ubuntu/
Suites: noble noble-updates
Components: main

Types: deb
URIs: http://security.ubuntu.com/ubuntu/
Suites: noble-security
Components: main
EOF
  cat >"$etc/sources.list.d/gemischt.sources" <<'EOF'
Types: deb
URIs: http://archive.ubuntu.com/ubuntu/ https://packagecloud.io/github/git-lfs/ubuntu/
Suites: jammy
Components: main
EOF
}

# Attrappe: protokolliert Aufruf und Inhalt der uebergebenen Quellen;
# scheitert, solange FEHLER_BIS groesser als die Zahl der Aufrufe ist.
apt_attrappe() {
  cat >"$TMP_DIR/apt-get" <<EOF
#!/usr/bin/env bash
n=\$(cat "$TMP_DIR/aufrufe" 2>/dev/null || echo 0); n=\$((n + 1)); echo "\$n" >"$TMP_DIR/aufrufe"
{
  printf 'AUFRUF %s\n' "\$*"
  for a in "\$@"; do
    case \$a in
      Dir::Etc::sourcelist=*) cat "\${a#*=}" ;;
      Dir::Etc::sourceparts=*) for d in "\${a#*=}"/*; do [ -f "\$d" ] && { echo "TEIL \$(basename "\$d")"; cat "\$d"; }; done ;;
    esac
  done
} >>"$TMP_DIR/protokoll"
[ "\$n" -gt "\${FEHLER_BIS:-0}" ]
EOF
  chmod +x "$TMP_DIR/apt-get"
}

lauf() {
  rm -f "$TMP_DIR/protokoll" "$TMP_DIR/aufrufe"
  CI_APT_ETC="$TMP_DIR/etc" CI_APT_GET="$TMP_DIR/apt-get" CI_APT_PAUSE=0 bash "$SKRIPT" "$@" \
    >"$TMP_DIR/out" 2>&1
}

etc_anlegen "$TMP_DIR/etc"
apt_attrappe

# Regel: nur Ubuntu-Archiv und PGDG; jede andere Quelle wird uebergangen und gemeldet.
lauf update || fail "update failed: $(cat "$TMP_DIR/out")"
protokoll=$(cat "$TMP_DIR/protokoll")
for erwartet in 'deb http://archive.ubuntu.com/ubuntu/ jammy main restricted' \
  'deb-src http://archive.ubuntu.com/ubuntu/ jammy main' \
  'deb http://security.ubuntu.com/ubuntu/ jammy-security main' \
  'http://apt.postgresql.org/pub/repos/apt jammy-pgdg main' \
  'URIs: http://de.archive.ubuntu.com/ubuntu/' 'TEIL ubuntu.sources'; do
  [[ $protokoll == *"$erwartet"* ]] || fail "allowed source missing: $erwartet"
done
for verboten in launchpadcontent microsoft evil.example evilarchive packagecloud ftp:// 'TEIL gemischt.sources' '# Kommentar'; do
  [[ $protokoll != *"$verboten"* ]] || fail "foreign source passed: $verboten"
done
for host in ppa.launchpadcontent.net packages.microsoft.com archive.ubuntu.com.evil.example evilarchive.ubuntu.com packagecloud.io; do
  grep -q "Quelle uebergangen: $host" "$TMP_DIR/out" || fail "skipped source not reported: $host"
done
grep -q '^AUFRUF .*APT::Get::List-Cleanup=0 update$' "$TMP_DIR/protokoll" || fail "update without List-Cleanup=0"
pass "only the Ubuntu archive and PGDG reach apt-get; foreign sources are reported"

# Regel: update versucht es dreimal und meldet danach den Fehler.
FEHLER_BIS=2 lauf update || fail "update did not recover after two failures"
[[ $(cat "$TMP_DIR/aufrufe") == 3 ]] || fail "expected three update attempts"
if FEHLER_BIS=3 lauf update; then fail "update succeeded although every attempt failed"; fi
[[ $(cat "$TMP_DIR/aufrufe") == 3 ]] || fail "more or fewer than three attempts"
grep -q 'dreimal fehlgeschlagen' "$TMP_DIR/out" || fail "final failure not reported"
pass "update retries three times, then fails loudly"

# Regel: install reicht die Argumente unveraendert weiter, mit denselben Quellen, einmal.
lauf install -y --no-install-recommends shellcheck || fail "install failed"
grep -q '^AUFRUF .* install -y --no-install-recommends shellcheck$' "$TMP_DIR/protokoll" ||
  fail "install arguments not passed verbatim"
[[ $(cat "$TMP_DIR/aufrufe") == 1 ]] || fail "install was retried"
if grep -q 'launchpadcontent\|microsoft' "$TMP_DIR/protokoll"; then fail "install saw foreign sources"; fi
if FEHLER_BIS=1 lauf install -y paket; then fail "failed install reported success"; fi
pass "install passes its arguments verbatim against the same sources"

# Regel: ohne erlaubte Quelle kein apt-get-Aufruf; ohne Befehl Abbruch.
mkdir -p "$TMP_DIR/leer/sources.list.d"
printf 'deb https://ppa.launchpadcontent.net/x/ppa/ubuntu/ jammy main\n' >"$TMP_DIR/leer/sources.list"
rm -f "$TMP_DIR/aufrufe"
if CI_APT_ETC="$TMP_DIR/leer" CI_APT_GET="$TMP_DIR/apt-get" CI_APT_PAUSE=0 bash "$SKRIPT" update >"$TMP_DIR/out" 2>&1; then
  fail "update ran without any allowed source"
fi
grep -q 'keine erlaubte Paketquelle' "$TMP_DIR/out" || fail "missing source not reported"
[[ ! -e $TMP_DIR/aufrufe ]] || fail "apt-get called without an allowed source"
if lauf; then fail "no command accepted"; fi
[[ ! -e $TMP_DIR/aufrufe ]] || fail "apt-get called without a command"
pass "no allowed source or no command: abort before apt-get"

# Regel (FP-G1-N07): *.sources gelten so, wie apt sie liest. Ein fremder Server auf
# einer Fortsetzungszeile, hinter anders geschriebenem Feldnamen oder hinter einem
# anderen Leerraumzeichen verwirft die Datei; ebenso eine Zeile in unbekannter Form.
ARCHIV='http://archive.ubuntu.com/ubuntu/'
FREMD='https://fremd.example/ubuntu/'
REST='Types: deb\nSuites: noble\nComponents: main\n'
deb822_lauf() {
  local etc="$TMP_DIR/deb822-$1"
  mkdir -p "$etc/sources.list.d"
  printf '%b' "$2" >"$etc/sources.list.d/eine.sources"
  rm -f "$TMP_DIR/protokoll" "$TMP_DIR/aufrufe"
  CI_APT_ETC="$etc" CI_APT_GET="$TMP_DIR/apt-get" CI_APT_PAUSE=0 bash "$SKRIPT" update >"$TMP_DIR/out" 2>&1
}
deb822_verworfen() {
  local name="$1" meldung="$2" inhalt="$3"
  if deb822_lauf "$name" "$inhalt"; then fail "deb822 $name: update ran with the file"; fi
  grep -qF "Quelle uebergangen: $meldung (eine.sources)" "$TMP_DIR/out" ||
    fail "deb822 $name: not reported as '$meldung': $(cat "$TMP_DIR/out")"
  grep -q 'keine erlaubte Paketquelle' "$TMP_DIR/out" || fail "deb822 $name: file still counted as allowed"
  [[ ! -e $TMP_DIR/aufrufe ]] || fail "deb822 $name: apt-get called"
}
deb822_verworfen fortsetzung fremd.example "${REST}URIs: $ARCHIV\n $FREMD\n"
deb822_verworfen fortsetzung-tab fremd.example "${REST}URIs: $ARCHIV\n\t$FREMD\n"
deb822_verworfen fortsetzung-ohne-zeilenende fremd.example "${REST}URIs: $ARCHIV\n $FREMD"
deb822_verworfen fortsetzung-nach-kommentar fremd.example "${REST}URIs: $ARCHIV\n# Kommentar\n $FREMD\n"
deb822_verworfen fortsetzung-nach-leerraumzeile fremd.example "${REST}URIs: $ARCHIV\n \n $FREMD\n"
deb822_verworfen fortsetzung-cr fremd.example "${REST}URIs: $ARCHIV\r\n $FREMD\r\n"
deb822_verworfen fortsetzung-vt fremd.example "${REST}URIs: $ARCHIV\n\v$FREMD\n"
deb822_verworfen trenner-vt fremd.example "${REST}URIs: $ARCHIV\v$FREMD\n"
deb822_verworfen trenner-cr fremd.example "${REST}URIs: $ARCHIV\r$FREMD\n"
deb822_verworfen klein fremd.example "${REST}URIs: $ARCHIV\n\n${REST}uris: $FREMD\n"
deb822_verworfen gross fremd.example "${REST}URIs: $ARCHIV\n\n${REST}URIS: $FREMD\n"
deb822_verworfen leerraum-vor-doppelpunkt fremd.example "${REST}URIs: $ARCHIV\n\n${REST}URIs : $FREMD\n"
deb822_verworfen doppeltes-feld fremd.example "${REST}URIs: $ARCHIV\nURIs: $FREMD\n"
deb822_verworfen kein-feld 'unbekannte Form' "${REST}URIs: $ARCHIV\nirgendetwas\n"
deb822_verworfen fortsetzung-ohne-feld 'unbekannte Form' "${REST}URIs: $ARCHIV\n\n $ARCHIV\n"
pass "a foreign server in any spelling apt reads discards the deb822 file"

erlaubte_datei="# $FREMD nur im Kommentar\n${REST}uris:\n $ARCHIV\n# Kommentar\n http://security.ubuntu.com/ubuntu/\nSigned-By:\n -----BEGIN PGP PUBLIC KEY BLOCK-----\n .\n $FREMD im Schluessel\n -----END PGP PUBLIC KEY BLOCK-----\n"
deb822_lauf erlaubt "$erlaubte_datei" || fail "deb822 with allowed servers rejected: $(cat "$TMP_DIR/out")"
[[ $(cat "$TMP_DIR/protokoll") == *"TEIL eine.sources"$'\n'"$(printf '%b' "$erlaubte_datei")"* ]] ||
  fail "allowed deb822 file not passed unchanged"
if grep -q uebergangen "$TMP_DIR/out"; then fail "allowed deb822 file reported as skipped"; fi
pass "continuation lines and lower-case field names with allowed servers stay valid"

# Regel: die gefilterte Kopie verschwindet nach dem Lauf.
mkdir "$TMP_DIR/tmp"
TMPDIR="$TMP_DIR/tmp" lauf update || fail "update with own TMPDIR failed"
grep -q "Dir::Etc::sourceparts=$TMP_DIR/tmp/" "$TMP_DIR/protokoll" || fail "copy not created in TMPDIR"
[[ -z $(ls -A "$TMP_DIR/tmp") ]] || fail "filtered source copy left behind"
TMPDIR="$TMP_DIR/tmp" FEHLER_BIS=3 lauf update || true
[[ -z $(ls -A "$TMP_DIR/tmp") ]] || fail "filtered source copy left behind after a failure"
pass "the filtered copy of the sources is removed afterwards"

printf '\n%s ci-apt tests passed.\n' "$TESTS"
