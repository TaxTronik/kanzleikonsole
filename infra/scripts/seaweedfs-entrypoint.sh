#!/bin/sh
set -eu

# S3-Credentials nie als fuer Host-Benutzer lesbare Bind-Mount-Datei ablegen.
# Der Container startet als root, rendert die Config in sein fluechtiges /run
# und uebergibt danach an das originale SeaweedFS-Entrypoint, das auf UID 1000
# droppt. 0400 + Owner 1000 stellt sicher, dass genau dieser Prozess lesen kann.
#
# Fuenf Zugaenge mit eigenen Rechten (Vorlage; ADR 0005, Nachtrag 2026-12-28):
# web, portal, worker und init heissen "$S3_ACCESS_KEY-<name>", betrieb "$S3_ACCESS_KEY".
: "${S3_ACCESS_KEY:?S3_ACCESS_KEY fehlt}"
: "${S3_SECRET_KEY:?S3_SECRET_KEY fehlt}"
: "${S3_SECRET_KEY_WEB:?S3_SECRET_KEY_WEB fehlt}"
: "${S3_SECRET_KEY_PORTAL:?S3_SECRET_KEY_PORTAL fehlt}"
: "${S3_SECRET_KEY_WORKER:?S3_SECRET_KEY_WORKER fehlt}"
: "${S3_SECRET_KEY_INIT:?S3_SECRET_KEY_INIT fehlt}"

case "$S3_ACCESS_KEY$S3_SECRET_KEY$S3_SECRET_KEY_WEB$S3_SECRET_KEY_PORTAL$S3_SECRET_KEY_WORKER$S3_SECRET_KEY_INIT" in
  *[!A-Za-z0-9._-]*)
    echo "FATAL: S3-Credentials enthalten fuer die Runtime-Konfiguration unzulaessige Zeichen." >&2
    exit 1
    ;;
esac

# UID 1000 muss das Verzeichnis betreten koennen, auch ohne das tmpfs aus Compose.
mkdir -p /run/seaweedfs
chmod 0755 /run/seaweedfs
umask 077
sed \
  -e "s|__S3_ACCESS_KEY__|$S3_ACCESS_KEY|g" \
  -e "s|__S3_SECRET_KEY__|$S3_SECRET_KEY|g" \
  -e "s|__S3_SECRET_KEY_WEB__|$S3_SECRET_KEY_WEB|g" \
  -e "s|__S3_SECRET_KEY_PORTAL__|$S3_SECRET_KEY_PORTAL|g" \
  -e "s|__S3_SECRET_KEY_WORKER__|$S3_SECRET_KEY_WORKER|g" \
  -e "s|__S3_SECRET_KEY_INIT__|$S3_SECRET_KEY_INIT|g" \
  /etc/seaweedfs/s3.template.json > /run/seaweedfs/s3.json
chown 1000:1000 /run/seaweedfs/s3.json
chmod 0400 /run/seaweedfs/s3.json

# Zweite Sperre hinter der Loopback-Bindung (docker-compose.yml): Filer und
# Volume-Server verlangen signierte Anfragen. Alle Teile laufen in diesem einen
# Prozess, deshalb genügen Schlüssel, die nur bis zum nächsten Start gelten und
# nirgends gespeichert werden. Der Master kennt keine solche Prüfung.
zufallsschluessel() {
  head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n'
}
WEED_JWT_SIGNING_KEY="$(zufallsschluessel)"
WEED_JWT_FILER_SIGNING_KEY="$(zufallsschluessel)"
WEED_JWT_FILER_SIGNING_READ_KEY="$(zufallsschluessel)"
for schluessel in "$WEED_JWT_SIGNING_KEY" "$WEED_JWT_FILER_SIGNING_KEY" "$WEED_JWT_FILER_SIGNING_READ_KEY"; do
  if [ "${#schluessel}" -ne 64 ]; then
    echo "FATAL: SeaweedFS-Schluessel konnten nicht erzeugt werden." >&2
    exit 1
  fi
done
export WEED_JWT_SIGNING_KEY
export WEED_JWT_FILER_SIGNING_KEY
export WEED_JWT_FILER_SIGNING_READ_KEY

exec /entrypoint.sh "$@"
