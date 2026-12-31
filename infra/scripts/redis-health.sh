#!/bin/sh
set -eu

# Healthcheck eines Redis: redis-health.sh <Zugang> <Variable mit dessen Passwort>
# Läuft ein Skript länger als fünf Sekunden, antwortet Redis allen mit BUSY. Dann beendet
# der Healthcheck das Skript; hat es schon geschrieben, geht das nur mit einem Neustart
# des Servers (die Wirkung des Skripts wird nicht gespeichert).
eval "REDISCLI_AUTH=\${$2}"
export REDISCLI_AUTH
frage() { timeout 2 redis-cli --user "$1" "$2" ${3:+"$3"} 2>&1 || true; }

case "$(frage "$1" ping)" in
  PONG) exit 0 ;;
  *BUSY*)
    case "$(frage "$1" script kill)" in
      *UNKILLABLE*) frage "$1" shutdown nosave ;;
    esac
    ;;
esac
exit 1
