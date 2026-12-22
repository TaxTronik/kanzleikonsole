#!/usr/bin/env sh
# =============================================================================
# Guard: CI actions must be pinned by immutable commit SHA.
#
# Action tags (v3/v4/main) can move. For compliance test evidence, every
# external `uses:` reference in the workflow must point at a 40-hex commit.
#
# Die Fundstellen liefert scripts/workflow-werte.awk in jeder Schreibweise
# (eigene Zeile, `- uses:`, Anführungszeichen, Flow-Form). Der Guard nennt ihre
# Zahl; scripts/tests/check-ci-pins.test.mjs vergleicht sie mit dem YAML-Parser.
# Ausgenommen bleiben lokale Reusable-Workflows (`uses: ./…`); die tragen
# systembedingt keinen Commit-SHA.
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
ACTIONS="$(awk -v schluessel='uses' -f scripts/workflow-werte.awk $WORKFLOWS | grep -v ': \./' || true)"
if [ -z "$ACTIONS" ]; then
  echo "FEHLER: keine CI-Action gefunden; der Guard erkennt die Schreibweise nicht." >&2
  exit 1
fi

HITS="$(printf '%s\n' "$ACTIONS" | grep -vE '@[0-9a-f]{40}$' || true)"
if [ -n "$HITS" ]; then
  echo "FEHLER: CI-Actions muessen per 40-stelligem Commit-SHA gepinnt sein:" >&2
  echo "$HITS" >&2
  echo "" >&2
  echo "Fix: uses: owner/action@<commit-sha> verwenden." >&2
  exit 1
fi

echo "OK: alle $(printf '%s\n' "$ACTIONS" | wc -l | tr -d ' ') CI-Actions sind per Commit-SHA gepinnt."
