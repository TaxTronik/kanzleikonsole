#!/usr/bin/env sh
# =============================================================================
# Guard: CI service images must be pinned by digest.
#
# Floating tags in compliance CI make test evidence non-reproducible: the same
# commit can run against different database/cache images on different days.
#
# Geprueft werden `image:` und die Kurzform `container: <image>` in jeder
# Schreibweise (scripts/workflow-werte.awk). `container:` ohne Wert ist die
# Langform; ihr Image steht in der eigenen `image:`-Zeile.
# =============================================================================
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$ROOT"

WORKFLOWS="$(find .forgejo/workflows -type f \( -name '*.yml' -o -name '*.yaml' \) | sort)"
if [ -z "$WORKFLOWS" ]; then
  echo "FEHLER: keine CI-Workflows unter .forgejo/workflows gefunden." >&2
  exit 1
fi

# shellcheck disable=SC2086 # Wortzerlegung gewollt: zeilengetrennte Workflow-Liste aus find, Pfade ohne Leerzeichen
IMAGES="$(
  awk -v schluessel='image' -f scripts/workflow-werte.awk $WORKFLOWS
  awk -v schluessel='container' -f scripts/workflow-werte.awk $WORKFLOWS | grep -v ': {\{0,1\}$' || true
)"
if [ -z "$IMAGES" ]; then
  echo "FEHLER: kein CI-Service-Image gefunden; der Guard erkennt die Schreibweise nicht." >&2
  exit 1
fi

HITS="$(printf '%s\n' "$IMAGES" | grep -vE '@sha256:[0-9a-f]{64}$' || true)"
if [ -n "$HITS" ]; then
  echo "FEHLER: CI-Service-Images muessen per @sha256 gepinnt sein:" >&2
  echo "$HITS" >&2
  echo "" >&2
  echo "Fix: image: name:tag@sha256:<digest> verwenden." >&2
  exit 1
fi

echo "OK: alle $(printf '%s\n' "$IMAGES" | wc -l | tr -d ' ') CI-Service-Images sind per Digest gepinnt."
