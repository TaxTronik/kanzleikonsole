#!/bin/sh
set -eu

# Rendert die Zugänge eines Redis aus /etc/redis/users.template.acl nach /run und
# übergibt an den Entrypoint des Images, der als root auf den Benutzer redis wechselt.
# Pflicht ist jedes Passwort, das die Vorlage nennt. In der fertigen Datei stehen nur
# SHA-256-Werte.
VORLAGE=/etc/redis/users.template.acl

mkdir -p /run/redis
umask 077
regeln="$(sed '/^#/d' "$VORLAGE")"
# Ohne diese Zeile (leere oder beschädigte Vorlage) ließe Redis jeden ohne Passwort zu.
printf '%s\n' "$regeln" | grep -q '^user default off' || { echo "$VORLAGE ist unvollständig - Checkout prüfen (git status)" >&2; exit 1; }
for name in $(printf '%s\n' "$regeln" | grep -o '__REDIS_PASSWORD[A-Z_]*__' | sed 's/^__//; s/__$//'); do
  eval "passwort=\${$name:-}"
  [ -n "$passwort" ] || { echo "$name fehlt - ./taxtronik doctor --fix" >&2; exit 1; }
  hash="$(printf '%s' "$passwort" | sha256sum | cut -d' ' -f1)"
  regeln="$(printf '%s\n' "$regeln" | sed "s|__${name}__|$hash|")"
  unset "$name"
done
unset passwort
printf '%s\n' "$regeln" > /run/redis/users.acl
chown redis:redis /run/redis /run/redis/users.acl

# Drei Viertel des Containerlimits, der Rest bleibt für das Umschreiben der AOF. Voll
# lehnt Redis Schreibzugriffe ab; verdrängte Schlüssel wären verlorene Aufträge und Limits.
grenze="$(cat /sys/fs/cgroup/memory.max 2>/dev/null || cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || echo max)"
case "$grenze" in
  '' | *[!0-9]* | ????????????????*) grenze=536870912 ;;
esac

exec docker-entrypoint.sh "$@" --aclfile /run/redis/users.acl \
  --maxmemory "$((grenze * 3 / 4))" --maxmemory-policy noeviction
