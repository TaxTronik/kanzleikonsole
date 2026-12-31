#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GITLEAKS="${1:-}"

[[ -n "$GITLEAKS" && -x "$GITLEAKS" ]] || {
  echo "Nutzung: $0 /pfad/zu/gitleaks" >&2
  exit 2
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
REPO="$TMP/repo"
mkdir -p "$REPO"
git -C "$REPO" init -q
git -C "$REPO" config user.email test@example.invalid
git -C "$REPO" config user.name "Gitleaks Config Test"

# Kalibrierter historischer False-Positive: ein leerer Secret-Platzhalter vor
# dem Bucket-Namen ist kein Secret und muss ohne Pfad-Komplettausnahme bestehen.
printf '%s\n' 'S3_SECRET_KEY=' 'S3_BUCKET_GOBD=gobd' > "$REPO/.env.example"
git -C "$REPO" add .env.example
git -C "$REPO" commit -qm "empty placeholder fixture"
"$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$REPO" \
  --report-format json --report-path "$TMP/empty.json" >/dev/null 2>&1
grep -qx '\[\]' "$TMP/empty.json"

# Gegenbeweis: derselbe Pfad mit einem nicht-leeren, rein synthetischen Wert
# muss weiterhin vom generic-api-key-Detektor blockiert werden.
printf '%s\n' \
  'S3_SECRET_KEY=Q7vN4mZ8pL2xR6cT9wK3dF5hJ1sB0yU4aE7qI6oP' \
  'S3_BUCKET_GOBD=gobd' > "$REPO/.env.example"
git -C "$REPO" add .env.example
git -C "$REPO" commit -qm "non-empty synthetic secret fixture"

set +e
"$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$REPO" \
  --report-format json --report-path "$TMP/non-empty.json" >/dev/null 2>&1
rc=$?
set -e
[[ $rc -eq 1 ]] || {
  echo "Nicht-leerer S3-Testwert wurde nicht mit dem erwarteten Leak-Exit 1 blockiert (Exit $rc)." >&2
  exit 1
}
grep -q '"RuleID": "generic-api-key"' "$TMP/non-empty.json"

# Die öffentliche Modellkennung sieht für die generische Entropie-Regel wie
# ein API-Key aus. Nur exakt dieser bekannte Wert in exakt der
# Provisionierungsdatei darf ausgenommen werden.
MODEL_REPO="$TMP/model-repo"
mkdir -p "$MODEL_REPO/scripts"
git -C "$MODEL_REPO" init -q
git -C "$MODEL_REPO" config user.email test@example.invalid
git -C "$MODEL_REPO" config user.name "Gitleaks Config Test"
printf '%s\n' 'MODEL_KEY = "granite-4.1-8b"' > \
  "$MODEL_REPO/scripts/provision-signal-llm.py"
git -C "$MODEL_REPO" add scripts/provision-signal-llm.py
git -C "$MODEL_REPO" commit -qm "public model identifier fixture"
"$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$MODEL_REPO" \
  --report-format json --report-path "$TMP/model-public.json" >/dev/null 2>&1
grep -qx '\[\]' "$TMP/model-public.json"

# Gegenbeweis: Die Ausnahme darf keinen anderen hochentropischen MODEL_KEY in
# derselben Datei maskieren.
printf '%s\n' 'MODEL_KEY = "Q7vN4mZ8pL2xR6cT9wK3dF5h"' > \
  "$MODEL_REPO/scripts/provision-signal-llm.py"
git -C "$MODEL_REPO" add scripts/provision-signal-llm.py
git -C "$MODEL_REPO" commit -qm "synthetic model key secret fixture"
set +e
"$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$MODEL_REPO" \
  --report-format json --report-path "$TMP/model-secret.json" >/dev/null 2>&1
model_rc=$?
set -e
[[ $model_rc -eq 1 ]] || {
  echo "Abweichender MODEL_KEY wurde nicht mit Leak-Exit 1 blockiert (Exit $model_rc)." >&2
  exit 1
}
grep -q '"RuleID": "generic-api-key"' "$TMP/model-secret.json"
grep -q '"File": "scripts/provision-signal-llm.py"' "$TMP/model-secret.json"

# Die EU-Quelle publiziert genau diese Download-URL inklusive Parameter.
# Die vollstaendige Quelle pruefen: Gitleaks behandelt Folgezeilen anders als
# die erste Fragmentzeile. Jeder Fall bekommt eine unabhaengige Git-Historie.
EU_SOURCE='packages/tax/src/screening/source.ts'
EU_LINE="$(sed -n '\|https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?|p' "$ROOT/$EU_SOURCE")"
[[ -n "$EU_LINE" ]] || { echo 'EU-Quellzeile fehlt.' >&2; exit 1; }
SYNTHETIC_VALUE="$(printf '%s' 'Q7vN4mZ8' 'pL2xR6cT' '9wK3dF5h' 'J1sB0yU4' 'aE7qI6oP')"

for scenario in public changed-token extra-secret other-path; do
  CASE_REPO="$TMP/eu-$scenario"
  TARGET="$EU_SOURCE"
  [[ "$scenario" != other-path ]] || TARGET='packages/tax/src/screening/other.ts'
  mkdir -p "$CASE_REPO/$(dirname "$TARGET")"
  git -C "$CASE_REPO" init -q
  git -C "$CASE_REPO" config user.email test@example.invalid
  git -C "$CASE_REPO" config user.name 'Gitleaks Config Test'
  cp "$ROOT/$EU_SOURCE" "$CASE_REPO/$TARGET"
  if [[ "$scenario" == changed-token ]]; then
    sed "s/token=[^']*/token=$SYNTHETIC_VALUE/" "$ROOT/$EU_SOURCE" > "$CASE_REPO/$TARGET"
  elif [[ "$scenario" == extra-secret ]]; then
    printf "const apiKey = '%s';\n" "$SYNTHETIC_VALUE" >> "$CASE_REPO/$TARGET"
  fi
  git -C "$CASE_REPO" add .
  git -C "$CASE_REPO" commit -qm "EU download $scenario fixture"
  set +e
  "$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$CASE_REPO" \
    --report-format json --report-path "$TMP/eu-$scenario.json" >/dev/null 2>&1
  case_rc=$?
  set -e
  if [[ "$scenario" == public ]]; then
    [[ $case_rc -eq 0 ]] || { echo 'Verifizierte oeffentliche EU-URL wurde blockiert.' >&2; exit 1; }
    grep -qx '\[\]' "$TMP/eu-$scenario.json"
  else
    [[ $case_rc -eq 1 ]] || { echo "EU-Gegenbeispiel $scenario wurde nicht blockiert (Exit $case_rc)." >&2; exit 1; }
    grep -q '"RuleID": "generic-api-key"' "$TMP/eu-$scenario.json"
    grep -Fq "\"File\": \"$TARGET\"" "$TMP/eu-$scenario.json"
  fi
done

# n8n-HMAC-Testwert und dedupeKey-Referenz: genau die bekannten Quellzeilen
# bestehen, ein anderer Wert in derselben Datei wird weiterhin blockiert.
N8N_TEST='packages/n8n-shared/src/__tests__/routing.test.ts'
for scenario in known other-value; do
  CASE_REPO="$TMP/n8n-$scenario"
  mkdir -p "$CASE_REPO/$(dirname "$N8N_TEST")" "$CASE_REPO/packages/mail/src"
  git -C "$CASE_REPO" init -q
  git -C "$CASE_REPO" config user.email test@example.invalid
  git -C "$CASE_REPO" config user.name 'Gitleaks Config Test'
  if [[ "$scenario" == known ]]; then
    # Quellzeilen erst zur Laufzeit zusammensetzen: Dieser Test liegt selbst im
    # History-Scan und darf die Fixture-Zeilen nicht woertlich enthalten.
    printf "    h.env.N8N_HMAC_%s = '%s';\n" SECRET "global-env-secret-with-at-least-32-chars" > "$CASE_REPO/$N8N_TEST"
    printf '    ? { tenantId: opts.tenantId, %s: opts.n8nDedupeKey }\n' dedupeKey > "$CASE_REPO/packages/mail/src/dispatch.ts"
  else
    printf "    h.env.N8N_HMAC_SECRET = '%s';\n" "$SYNTHETIC_VALUE" > "$CASE_REPO/$N8N_TEST"
  fi
  git -C "$CASE_REPO" add .
  git -C "$CASE_REPO" commit -qm "n8n $scenario fixture"
  set +e
  "$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$CASE_REPO" \
    --report-format json --report-path "$TMP/n8n-$scenario.json" >/dev/null 2>&1
  case_rc=$?
  set -e
  if [[ "$scenario" == known ]]; then
    [[ $case_rc -eq 0 ]] || { echo 'Bekannte n8n-/dedupeKey-Zeilen wurden blockiert.' >&2; exit 1; }
    grep -qx '\[\]' "$TMP/n8n-$scenario.json"
  else
    [[ $case_rc -eq 1 ]] || { echo "n8n-Gegenbeispiel wurde nicht blockiert (Exit $case_rc)." >&2; exit 1; }
    grep -q '"RuleID": "generic-api-key"' "$TMP/n8n-$scenario.json"
  fi
done

# Regelkennungen des Fachkatalogs und die AUTH_SECRET-Dummys: genau diese Zeilen
# bestehen; ein Wert hinter den Kennungen und ein anderes AUTH_SECRET nicht.
for scenario in known extra-value changelog-value other-secret other-content; do
  CASE_REPO="$TMP/kennung-$scenario"
  INHALT_TEST='apps/web/src/server/tcms/__tests__/meldungsinhalt.test.ts'
  mkdir -p "$CASE_REPO/$(dirname "$INHALT_TEST")" "$CASE_REPO/scripts/tests"
  git -C "$CASE_REPO" init -q
  git -C "$CASE_REPO" config user.email test@example.invalid
  git -C "$CASE_REPO" config user.name 'Gitleaks Config Test'
  kennungen="// Fachkatalog: %s-CLIENT-MODE-001, RISK-AI-SUGGESTION-001"
  changelog="(%s-CLIENT-MODE-001, FIBU-AKTEUR-001; [Bericht](bericht.md))"
  dummy="0123456789abcdef0123456789abcdef0123456789ab"
  inhalt="synthetic-other-secret-with-at-least-32-chars"
  if [[ "$scenario" == extra-value ]]; then kennungen+=", apiKey = '$SYNTHETIC_VALUE'"; fi
  if [[ "$scenario" == changelog-value ]]; then changelog="(%s-CLIENT-MODE-001, $SYNTHETIC_VALUE;)"; fi
  if [[ "$scenario" == other-secret ]]; then dummy="$SYNTHETIC_VALUE"; fi
  if [[ "$scenario" == other-content ]]; then inhalt="$SYNTHETIC_VALUE"; fi
  # shellcheck disable=SC2059 # Zeilen erst zur Laufzeit zusammensetzen (History-Scan)
  printf "$kennungen\n" ACCESS > "$CASE_REPO/apps/web/src/kennung.test.ts"
  # shellcheck disable=SC2059
  printf "  Bedingung weg $changelog.\n" ACCESS > "$CASE_REPO/CHANGELOG.md"
  printf "  env.AUTH_%s = '%s';\n" SECRET "$inhalt" > "$CASE_REPO/$INHALT_TEST"
  printf '    export AUTH_%s=%s NEXTAUTH_URL=http://localhost:3000\n' SECRET "$dummy" > \
    "$CASE_REPO/scripts/tests/ops-lib.test.sh"
  git -C "$CASE_REPO" add .
  git -C "$CASE_REPO" commit -qm "Kennungen $scenario"
  set +e
  "$GITLEAKS" git --config "$ROOT/.gitleaks.toml" --redact --no-banner "$CASE_REPO" \
    --report-format json --report-path "$TMP/kennung-$scenario.json" >/dev/null 2>&1
  case_rc=$?
  set -e
  if [[ "$scenario" == known ]]; then
    [[ $case_rc -eq 0 ]] || { echo 'Bekannte Kennungs-/Dummy-Zeilen wurden blockiert.' >&2; exit 1; }
    grep -qx '\[\]' "$TMP/kennung-$scenario.json"
  else
    [[ $case_rc -eq 1 ]] || { echo "Gegenbeispiel $scenario wurde nicht blockiert (Exit $case_rc)." >&2; exit 1; }
    grep -q '"RuleID": "generic-api-key"' "$TMP/kennung-$scenario.json"
  fi
done

echo "15 gitleaks allowlist regression tests passed."
