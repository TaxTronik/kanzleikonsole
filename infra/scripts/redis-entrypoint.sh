#!/bin/sh
set -eu

# Rendert die Redis-Zugänge (redis-users.template.acl, ADR 0019) nach /run und
# übergibt an den Entrypoint des Images, der auf den Benutzer redis wechselt.
# In der Datei stehen nur die SHA-256-Werte der Passwörter.
: "${REDIS_PASSWORD:?REDIS_PASSWORD fehlt - ./taxtronik doctor --fix}"
: "${REDIS_PASSWORD_WEB:?REDIS_PASSWORD_WEB fehlt - ./taxtronik doctor --fix}"
: "${REDIS_PASSWORD_WORKER:?REDIS_PASSWORD_WORKER fehlt - ./taxtronik doctor --fix}"

hash() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }

mkdir -p /run/redis
umask 077
sed \
  -e '/^#/d' \
  -e "s|__REDIS_PASSWORD__|$(hash "$REDIS_PASSWORD")|" \
  -e "s|__REDIS_PASSWORD_WEB__|$(hash "$REDIS_PASSWORD_WEB")|" \
  -e "s|__REDIS_PASSWORD_WORKER__|$(hash "$REDIS_PASSWORD_WORKER")|" \
  /etc/redis/users.template.acl > /run/redis/users.acl
chown redis:redis /run/redis /run/redis/users.acl
unset REDIS_PASSWORD REDIS_PASSWORD_WEB REDIS_PASSWORD_WORKER

exec docker-entrypoint.sh "$@" --aclfile /run/redis/users.acl
