#!/usr/bin/env bash
# Tests fuer scripts/release/verify-fibu-pins.sh (ADR 0016, F5). docker ist
# eine Attrappe: protokolliert die Aufrufe, antwortet mit FAKE_LABEL und
# scheitert beim Pull, wenn FAKE_PULL_FAIL gesetzt ist (bzw. nur fuer das
# Image, dessen Name FAKE_PULL_FAIL enthaelt).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERIFY="$SCRIPT_DIR/verify-fibu-pins.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

fail() {
  printf 'not ok - %s\n' "$*" >&2
  exit 1
}

API="sha256:$(printf '1%.0s' {1..64})"
WORKER="sha256:$(printf '3%.0s' {1..64})"
MIGRATE="sha256:$(printf '2%.0s' {1..64})"
mkdir -p "$TMP_DIR/bin" "$TMP_DIR/repo/infra/compose"
cat >"$TMP_DIR/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$DOCKER_CALLS"
case "$1" in
  pull)
    [[ -z "${FAKE_PULL_FAIL:-}" ]] && exit 0
    [[ "$FAKE_PULL_FAIL" == "1" || "$2" == *"$FAKE_PULL_FAIL"* ]] && exit 1
    exit 0
    ;;
  image) printf '%s\n' "${FAKE_LABEL:-}" ;;
esac
DOCKER
chmod +x "$TMP_DIR/bin/docker"
export DOCKER_CALLS="$TMP_DIR/docker.calls"
git -C "$TMP_DIR/repo" init -q
git -C "$TMP_DIR/repo" config user.name release-gate-test
git -C "$TMP_DIR/repo" config user.email release-gate@example.invalid

commit_pins() {
  printf 'FIBU_RELEASE_VERSION=%s\nFIBU_RELEASE_API_DIGEST=%s\nFIBU_RELEASE_WORKER_DIGEST=%s\nFIBU_RELEASE_MIGRATE_DIGEST=%s\n' \
    "$1" "$2" "$3" "$4" >"$TMP_DIR/repo/infra/compose/fibu-release.env"
  git -C "$TMP_DIR/repo" add infra/compose/fibu-release.env
  git -C "$TMP_DIR/repo" commit -qm pins --allow-empty
  git -C "$TMP_DIR/repo" rev-parse HEAD
}

run_verify() {
  PATH="$TMP_DIR/bin:$PATH" bash "$VERIFY" --prefix registry.example/taxtronik --repo "$TMP_DIR/repo" "$@"
}

# 1) Leere Pins: Gate besteht ohne Registry-Zugriff.
: >"$DOCKER_CALLS"
commit_pins "" "" "" "" >/dev/null
run_verify >"$TMP_DIR/out" 2>&1 || { cat "$TMP_DIR/out" >&2; fail "empty pins failed"; }
[[ ! -s "$DOCKER_CALLS" ]] || fail "empty pins contacted the registry"
printf 'ok 1 - no fibu release pinned: gate passes without registry access\n'

# 2) Pins: Pull genau per Digest fuer alle drei Images, Label passt.
: >"$DOCKER_CALLS"
commit_pins 1.2.3 "$API" "$WORKER" "$MIGRATE" >/dev/null
FAKE_LABEL=1.2.3 run_verify >"$TMP_DIR/out" 2>&1 || { cat "$TMP_DIR/out" >&2; fail "valid pins failed"; }
grep -Fqx "pull registry.example/taxtronik/fibu-api:1.2.3@$API" "$DOCKER_CALLS" || fail "api not pulled by digest"
grep -Fqx "pull registry.example/taxtronik/fibu-worker:1.2.3@$WORKER" "$DOCKER_CALLS" || fail "worker not pulled by digest"
grep -Fqx "pull registry.example/taxtronik/fibu-migrate:1.2.3@$MIGRATE" "$DOCKER_CALLS" || fail "migrate not pulled by digest"
[[ "$(grep -c '^pull ' "$DOCKER_CALLS")" == "3" ]] || fail "expected exactly three pulls"
printf 'ok 2 - pinned images are pulled by digest and their version label is checked\n'

# 3) Falsches Label, fehlendes Image (je Rolle), ungueltige Pins, alter Commit.
if FAKE_LABEL=1.2.4 run_verify >"$TMP_DIR/out" 2>&1; then fail "wrong version label accepted"; fi
grep -Fq "traegt version=1.2.4" "$TMP_DIR/out" || fail "label error not reported"
for role in api worker migrate; do
  if FAKE_LABEL=1.2.3 FAKE_PULL_FAIL="fibu-$role:" run_verify >"$TMP_DIR/out" 2>&1; then
    fail "missing fibu-$role image accepted"
  fi
  grep -Fq "fibu-$role ist unter" "$TMP_DIR/out" || fail "missing fibu-$role not reported"
done
old="$(git -C "$TMP_DIR/repo" rev-parse HEAD)"
commit_pins 1.2.3 "$API" "$API" "$MIGRATE" >/dev/null
if FAKE_LABEL=1.2.3 run_verify >"$TMP_DIR/out" 2>&1; then fail "identical digests accepted"; fi
commit_pins 1.2.3 "$API" "" "$MIGRATE" >/dev/null
if FAKE_LABEL=1.2.3 run_verify >"$TMP_DIR/out" 2>&1; then fail "partial pins accepted"; fi
# Worker und Migrationslaeufer ohne fibu-api-Pin sind kein Release (fail closed).
: >"$DOCKER_CALLS"
commit_pins 1.2.3 "" "$WORKER" "$MIGRATE" >/dev/null
if FAKE_LABEL=1.2.3 run_verify >"$TMP_DIR/out" 2>&1; then fail "pins without fibu-api accepted"; fi
grep -Fq "FIBU_RELEASE_API_DIGEST fehlt. Ohne fibu-api-Pin wird kein fibu-Release verankert (fibu-Tag mit fibu-api, fibu-worker und fibu-migrate steht aus)" "$TMP_DIR/out" || \
  fail "missing api pin not explained"
if grep -Fq "F3b" "$TMP_DIR/out"; then fail "message still refers to F3b"; fi
[[ ! -s "$DOCKER_CALLS" ]] || fail "pins without fibu-api contacted the registry"
FAKE_LABEL=1.2.3 run_verify --commit "$old" >"$TMP_DIR/out" 2>&1 || fail "explicit commit not used"
if run_verify --prefix 'Registry/Unsinn' >"$TMP_DIR/out" 2>&1; then fail "invalid prefix accepted"; fi
printf 'ok 3 - wrong labels, missing images, invalid pins and prefixes stop the gate\n'

# 4) Konsole-Release ohne fibu-Tag: Die ausgelieferte infra/compose/fibu-release.env
# dieses Stands besteht das Gate (wie in release.yml, HEAD des Tag-Commits) ohne
# Registry-Zugriff und ohne Docker, auch wenn docker gar nicht vorhanden ist.
# Sind die Pins angehoben, deckt Fall 2 den Release mit fibu ab.
SHIPPED="$SCRIPT_DIR/../../infra/compose/fibu-release.env"
[[ -f "$SHIPPED" ]] || fail "shipped fibu-release.env missing"
if grep -Eq '^FIBU_RELEASE_[A-Z_]+=.+$' "$SHIPPED"; then
  printf 'ok 4 - # SKIP shipped fibu-release.env pins a fibu release (case 2 applies)\n'
  printf '\n4 verify-fibu-pins tests passed.\n'
  exit 0
fi
cp "$SHIPPED" "$TMP_DIR/repo/infra/compose/fibu-release.env"
git -C "$TMP_DIR/repo" add infra/compose/fibu-release.env
git -C "$TMP_DIR/repo" commit -qm shipped --allow-empty
mkdir -p "$TMP_DIR/ohne-docker"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >>"$DOCKER_CALLS"\nexit 127\n' >"$TMP_DIR/ohne-docker/docker"
chmod +x "$TMP_DIR/ohne-docker/docker"
: >"$DOCKER_CALLS"
PATH="$TMP_DIR/ohne-docker:$PATH" bash "$VERIFY" --prefix registry.example/taxtronik --repo "$TMP_DIR/repo" \
  >"$TMP_DIR/out" 2>&1 || { cat "$TMP_DIR/out" >&2; fail "the shipped empty pins stop a console release"; }
grep -Fq "Kein fibu-Release verankert" "$TMP_DIR/out" || fail "empty shipped pins not reported"
[[ ! -s "$DOCKER_CALLS" ]] || fail "the shipped empty pins contacted docker"
printf 'ok 4 - the shipped fibu-release.env (no fibu tag yet) lets a console release pass without registry access\n'
printf '\n4 verify-fibu-pins tests passed.\n'
