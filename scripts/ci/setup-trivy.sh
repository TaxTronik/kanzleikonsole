#!/usr/bin/env bash
# Derselbe gepinnte Scanner für Service- und Release-Images.
set -euo pipefail
TRIVY_IMAGE=aquasec/trivy:0.76.2@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb
TRIVY_BIN="$RUNNER_TEMP/trivy"
TRIVY_CONTAINER="$(docker create "$TRIVY_IMAGE")"
trap 'docker rm -fv "$TRIVY_CONTAINER" >/dev/null 2>&1 || true' EXIT
docker cp "$TRIVY_CONTAINER:/usr/local/bin/trivy" "$TRIVY_BIN"
chmod 0755 "$TRIVY_BIN"
docker rm -v "$TRIVY_CONTAINER" >/dev/null
trap - EXIT

if [ -n "${DOCKER_HOST:-}" ]; then
  TRIVY_DOCKER_HOST="$DOCKER_HOST"
else
  TRIVY_DOCKER_HOST="$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')"
fi
test -n "$TRIVY_DOCKER_HOST"
"$TRIVY_BIN" --version
{
  echo "TRIVY_BIN=$TRIVY_BIN"
  echo "TRIVY_DOCKER_HOST=$TRIVY_DOCKER_HOST"
} >> "$GITHUB_ENV"
