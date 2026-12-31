#!/usr/bin/env bash
# Wartet im CI-Job e2e-paranoid, bis ein Webdienst antwortet; sonst Protokoll und Exit 1.
#
#   bash scripts/ci/webdienst-bereit.sh <basis-url> <name>   (Dateien <name>.pid, <name>.log)
#
# 503 zählt: Einzelne Dienste fehlen dem Job. Die Kanzlei antwortet nur unter ihrem
# eigenen Host, unter dem des Portals mit 404.
set -euo pipefail
url="${1:?Basis-URL fehlt}/api/health" name="${2:?Name fehlt}"
for _ in {1..60}; do
  status="$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)"
  if [ "$status" = 200 ] || [ "$status" = 503 ]; then exit 0; fi
  if ! kill -0 "$(cat "$name.pid")" 2>/dev/null; then break; fi
  sleep 2
done
cat "$name.log"
exit 1
