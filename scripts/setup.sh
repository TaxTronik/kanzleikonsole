#!/usr/bin/env bash
# =============================================================================
# taxtronik Setup — One-Command-Deploy für Linux / macOS / Git-Bash.
#
# Voraussetzung: Docker installiert und gestartet, pnpm verfügbar.
#
#   ./scripts/setup.sh             (vollständiges Setup)
#   ./scripts/setup.sh --reset     (alles zurücksetzen, dann neu)
#   ./scripts/setup.sh --skip-seed (kein Demo-Seed)
# =============================================================================

set -euo pipefail

RESET=0
SKIP_SEED=0
for arg in "$@"; do
  case "$arg" in
    --reset) RESET=1 ;;
    --skip-seed) SKIP_SEED=1 ;;
    *) ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

cyan='\033[36m'; green='\033[32m'; yellow='\033[33m'; red='\033[31m'; reset='\033[0m'
step()  { printf "\n${cyan}==> %s${reset}\n" "$1"; }
done_() { printf "    ${green}ok: %s${reset}\n" "$1"; }
warn()  { printf "    ${yellow}!! %s${reset}\n" "$1"; }
fail()  { printf "${red}%s${reset}\n" "$1"; exit 1; }

# -------------------------------------------------------------------- Vorprüfungen
step "Vorprüfungen"
docker info >/dev/null 2>&1 || fail "Docker ist nicht erreichbar. Bitte Docker starten und erneut ausführen."
done_ "Docker läuft."
command -v pnpm >/dev/null 2>&1 || fail "pnpm fehlt. Bitte installieren: npm install -g pnpm"
done_ "pnpm verfügbar."
command -v node >/dev/null 2>&1 || fail "Node.js fehlt. Bitte Node.js 24 installieren (siehe .nvmrc)."

# -------------------------------------------------------------------- Reset
if [[ $RESET -eq 1 ]]; then
  step "Reset — Stack stoppen + Volumes löschen"
  docker compose --env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml down -v
  rm -f .env
  done_ "Stack zurückgesetzt."
fi

# -------------------------------------------------------------------- .env
step ".env vorbereiten"
if [[ ! -f .env ]]; then
  node scripts/ops/betrieb.mts env create .env .env.example SECRET_BOX_KEY 32 >/dev/null || fail ".env konnte nicht aus .env.example angelegt werden."
  done_ ".env aus .env.example angelegt."
fi

# .env lesen/schreiben und Secrets erzeugen ueber die gemeinsame Hilfe
# scripts/ops/betrieb.mts (auch setup.ps1 und scripts/win/*.ps1): Werte werden
# woertlich geschrieben (kein sed-Escaping), nie per Kommandozeile uebergeben,
# die .env behaelt Modus 0600. Secrets sind base64url (N-1: '/' oder '+' wuerden
# DATABASE_URL zerschneiden).
set_env() {
  BETRIEB_WERT="$2" node scripts/ops/betrieb.mts env set .env "$1" >/dev/null
}
get_env() {
  node scripts/ops/betrieb.mts env get .env "$1"
}
ensure_secret() {
  local key="$1" bytes="$2" result
  result="$(node scripts/ops/betrieb.mts env ensure .env "$key" "$bytes")"
  case "$result" in
    generated) done_ "$key generiert." ;;
    weak) warn "$key ist ein bekannter Dev-/CI-Default (Prod-Gate lehnt ihn ab); vor Produktivbetrieb neu erzeugen (docs/operations/secret-rotation.md)." ;;
  esac
}

# Auth / HMAC / Verschlüsselung
ensure_secret 'AUTH_SECRET'         32
if [[ -z "$(get_env SECRET_BOX_KEY)" ]]; then
  warn "SECRET_BOX_KEY fehlt in bestehender .env; ohne ihn startet die App nicht. Erstmals setzen nach docs/operations/secret-rotation.md."
fi
ensure_secret 'N8N_HMAC_SECRET'     32
ensure_secret 'N8N_ENCRYPTION_KEY'  24
ensure_secret 'N8N_RUNNERS_AUTH_TOKEN' 32

# Bestehende Installation: Passwort aus DATABASE_URL übernehmen, falls eines
# da steht. Das vermeidet "Connection refused", weil der Postgres-Container
# noch das alte Passwort hat. Greift nur, wenn POSTGRES_PASSWORD leer ist.
extract_pw_from_url() {
  echo "$1" | sed -nE 's|^postgres(ql)?://[^:]+:([^@]+)@.*$|\2|p'
}
if [[ -z "$(get_env POSTGRES_PASSWORD)" ]]; then
  existing_pw=$(extract_pw_from_url "$(get_env DATABASE_URL)")
  if [[ -n "$existing_pw" && "$existing_pw" != "\${POSTGRES_PASSWORD}" ]]; then
    set_env 'POSTGRES_PASSWORD' "$existing_pw"
    done_ "POSTGRES_PASSWORD aus bestehender DATABASE_URL übernommen."
  fi
fi
if [[ -z "$(get_env TAXTRONIK_APP_PASSWORD)" ]]; then
  existing_pw=$(extract_pw_from_url "$(get_env DATABASE_APP_URL)")
  if [[ -n "$existing_pw" && "$existing_pw" != "\${TAXTRONIK_APP_PASSWORD}" ]]; then
    set_env 'TAXTRONIK_APP_PASSWORD' "$existing_pw"
    done_ "TAXTRONIK_APP_PASSWORD aus bestehender DATABASE_APP_URL übernommen."
  fi
fi
# Alte Default-Werte aus dem Dev-Stack erkennen und konservieren
if [[ -z "$(get_env S3_SECRET_KEY)" ]] && \
   docker ps --format '{{.Names}}' 2>/dev/null | grep -q taxtronik-seaweedfs; then
  # Wenn SeaweedFS schon mit dem alten Default-Secret läuft, behalten wir es
  # — ansonsten würde der Container das neue nicht kennen.
  if [[ -f infra/scripts/seaweedfs-s3.template.json ]]; then
    : # nichts zu tun — Wert wird unten generiert wenn leer
  fi
fi

# Infrastruktur-Passwörter (nur generieren, wenn noch nicht aus URL übernommen)
ensure_secret 'POSTGRES_PASSWORD'        24
ensure_secret 'TAXTRONIK_APP_PASSWORD'   24
# Nur für einen einzeln gestarteten Portalprozess (docs/development/entwicklungsverfahren.md).
ensure_secret 'TAXTRONIK_PORTAL_PASSWORD' 24
ensure_secret 'S3_SECRET_KEY'            32
ensure_secret 'S3_SECRET_KEY_WEB'        32
ensure_secret 'S3_SECRET_KEY_PORTAL'     32
ensure_secret 'S3_SECRET_KEY_WORKER'     32
ensure_secret 'S3_SECRET_KEY_INIT'       32
ensure_secret 'N8N_DB_PASSWORD'          24

# DB-URLs mit den generierten Passwörtern befüllen (für lokale Dev-Verbindung)
PG_PW="$(get_env POSTGRES_PASSWORD)"
APP_PW="$(get_env TAXTRONIK_APP_PASSWORD)"
set_env 'DATABASE_URL'     "postgresql://taxtronik:${PG_PW}@localhost:5432/taxtronik?schema=public"
set_env 'DATABASE_APP_URL' "postgresql://taxtronik_app:${APP_PW}@localhost:5432/taxtronik?schema=public"
done_ "DATABASE_URL und DATABASE_APP_URL gesetzt."

# SeaweedFS rendert die S3-Konfiguration beim Containerstart fluechtig nach
# /run (UID 1000, 0400). Keine Secret-Kopie mehr im Checkout erzeugen.
rm -f infra/scripts/seaweedfs-s3.generated.json

# -------------------------------------------------------------------- Docker-Stack
step "Docker-Stack hochfahren"
docker compose --env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml up -d
done_ "Container laufen."

step "Warten, bis Postgres healthy ist"
deadline=$(( $(date +%s) + 120 ))
while [[ $(date +%s) -lt $deadline ]]; do
  status=$(docker inspect --format '{{.State.Health.Status}}' taxtronik-postgres 2>/dev/null || true)
  if [[ "$status" == "healthy" ]]; then done_ "Postgres healthy."; break; fi
  sleep 2
done

# -------------------------------------------------------------------- Node-Pakete
step "Node-Abhängigkeiten installieren"
pnpm install --silent --prod=false
done_ "Pakete installiert."

# -------------------------------------------------------------------- Prisma Client
step "Prisma Client generieren"
PRISMA_CLI="$(find "$REPO_ROOT/node_modules" "$REPO_ROOT/packages/db/node_modules" \
  -path "*/prisma/build/index.js" -not -path "*/cache/*" 2>/dev/null | head -n1 || true)"
[[ -n "$PRISMA_CLI" && -f "$PRISMA_CLI" ]] || fail "Prisma CLI nicht gefunden. pnpm install --prod=false pruefen."
( cd packages/db && node "$PRISMA_CLI" generate )
done_ "Prisma Client generiert."

# -------------------------------------------------------------------- Prisma
step "Datenbank-Migrationen anwenden"
pnpm db:migrate:deploy
done_ "Schema aktuell."

if [[ $SKIP_SEED -eq 0 ]]; then
  # U-3: Wenn NODE_ENV=production in der .env steht, ist der Dev-Seed-Aufruf
  # ein Fehler. Der Seed selbst lehnt das jetzt zwar ab (process.exit(1)),
  # aber wir wollen den Operator vorher klar warnen statt einer kryptischen
  # Failure-Meldung mitten im Setup.
  detected_env="$(get_env NODE_ENV)"
  if [[ "$detected_env" == "production" ]]; then
    warn "Demo-Seed übersprungen: NODE_ENV=production in .env erkannt."
    warn "Production-Provisionierung (Tenant + Admin, KEINE Demodaten):"
    warn "  TENANT_NAME=\"Kanzlei ...\" ADMIN_EMAIL=... ./taxtronik deploy"
  else
    step "Demo-Seed einspielen"
    pnpm --filter '@taxtronik/db' run seed || warn "Seed übersprungen (Skript hat Fehler gemeldet)."
  fi
fi

# Object-Store-Buckets werden vom `seaweedfs-init`-Container automatisch
# angelegt (siehe docker-compose.yml) — kein manueller Aufruf nötig.
step "Object-Store-Buckets (SeaweedFS)"
sleep 3
status=$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' taxtronik-seaweedfs-init 2>/dev/null || true)
done_ "Init-Container Status: $status"

# -------------------------------------------------------------------- Fertig
cat <<EOF

${green}=================================================================
  Setup abgeschlossen.
=================================================================${reset}

Nächste Schritte:
  1. Dev-Server starten:   pnpm --filter @taxtronik/web dev
  2. Worker starten:       pnpm --filter @taxtronik/worker dev
  3. Lesedienst starten:   pnpm --filter @taxtronik/lesedienst dev
  4. Login:                http://localhost:3000/staff/login
     (Demo-Admin aus Seed: siehe README)

Hilfsdienste:
  - SeaweedFS (S3):   http://localhost:8333
  - Mailhog-UI:       http://localhost:8025
  - n8n:              http://localhost:5678

EOF
