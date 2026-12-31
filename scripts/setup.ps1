# =============================================================================
# taxtronik Setup — One-Command-Deploy für Windows.
#
# Voraussetzung: Docker Desktop installiert und gestartet.
#
#   .\scripts\setup.ps1            (vollständiges Setup)
#   .\scripts\setup.ps1 -Reset     (alles zurücksetzen, dann neu)
#   .\scripts\setup.ps1 -SkipSeed  (kein Demo-Seed)
# =============================================================================

[CmdletBinding()]
param(
  [switch]$Reset,
  [switch]$SkipSeed
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Write-Step($msg) {
  Write-Host ""
  Write-Host "==> $msg" -ForegroundColor Cyan
}
function Write-Done($msg) {
  Write-Host "    ok: $msg" -ForegroundColor Green
}
function Write-Warn($msg) {
  Write-Host "    !! $msg" -ForegroundColor Yellow
}

# -------------------------------------------------------------------- Vorprüfungen
Write-Step "Vorprüfungen"

$dockerOk = $false
try {
  $null = & docker info 2>&1
  if ($LASTEXITCODE -eq 0) { $dockerOk = $true }
} catch {}
if (-not $dockerOk) {
  Write-Host "Docker Desktop ist nicht erreichbar." -ForegroundColor Red
  Write-Host "Bitte Docker Desktop starten und dann dieses Skript erneut ausführen."
  exit 1
}
Write-Done "Docker läuft."

$pnpmOk = $false
try {
  $null = & pnpm --version 2>&1
  if ($LASTEXITCODE -eq 0) { $pnpmOk = $true }
} catch {}
if (-not $pnpmOk) {
  Write-Host "pnpm nicht gefunden. Bitte installieren:" -ForegroundColor Red
  Write-Host "  npm install -g pnpm"
  exit 1
}
Write-Done "pnpm verfügbar."

# -------------------------------------------------------------------- Reset
if ($Reset) {
  Write-Step "Reset — Stack stoppen + Volumes löschen"
  & docker compose --env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml down -v
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'Reset fehlgeschlagen. Die bestehende .env bleibt erhalten.' -ForegroundColor Red
    exit 1
  }
  if (Test-Path .env) { Remove-Item .env }
  Write-Done "Stack zurückgesetzt."
}

# -------------------------------------------------------------------- .env
Write-Step ".env vorbereiten"
# .env lesen/schreiben und Secrets erzeugen ueber die gemeinsame Hilfe
# scripts/ops/betrieb.mts (wie setup.sh): Werte werden woertlich geschrieben (keine
# Regex-Ersatzzeichen), nie per Kommandozeile uebergeben, UTF-8 ohne BOM.
# Secrets sind base64url (N-1: '/' oder '+' wuerden DATABASE_URL zerschneiden).
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js nicht gefunden. Bitte Node.js 24 installieren (siehe .nvmrc)." -ForegroundColor Red
  exit 1
}
$EnvTool = Join-Path $RepoRoot 'scripts\ops\betrieb.mts'
$EnvPath = Join-Path $RepoRoot '.env'
function Invoke-EnvTool {
  $output = & node $EnvTool env @args
  if ($LASTEXITCODE -ne 0) {
    Write-Host "betrieb.mts env $($args[0]) fehlgeschlagen (Exit $LASTEXITCODE)." -ForegroundColor Red
    exit 1
  }
  return [string]$output
}
if ((Invoke-EnvTool create $EnvPath (Join-Path $RepoRoot '.env.example') SECRET_BOX_KEY 32) -eq 'created') {
  Write-Done ".env aus .env.example angelegt."
}
function Set-EnvVar([string]$key, [string]$value) {
  $env:BETRIEB_WERT = $value
  try { $null = Invoke-EnvTool set $EnvPath $key } finally { Remove-Item Env:BETRIEB_WERT -ErrorAction SilentlyContinue }
}
function Get-EnvVar([string]$key) {
  return (Invoke-EnvTool get $EnvPath $key)
}
function Ensure-Secret([string]$key, [int]$bytes) {
  $result = Invoke-EnvTool ensure $EnvPath $key $bytes
  if ($result -eq 'generated') {
    Write-Done "$key generiert."
  } elseif ($result -eq 'weak') {
    Write-Warn "$key ist ein bekannter Dev-/CI-Default (Prod-Gate lehnt ihn ab); vor Produktivbetrieb neu erzeugen (docs/operations/secret-rotation.md)."
  }
}

# Auth / HMAC / Verschlüsselung
Ensure-Secret 'AUTH_SECRET'           32
if (-not (Get-EnvVar 'SECRET_BOX_KEY')) {
  Write-Warn 'SECRET_BOX_KEY fehlt in bestehender .env; ohne ihn startet die App nicht. Erstmals setzen nach docs/operations/secret-rotation.md.'
}
Ensure-Secret 'N8N_HMAC_SECRET'       32
Ensure-Secret 'N8N_ENCRYPTION_KEY'    24
Ensure-Secret 'N8N_RUNNERS_AUTH_TOKEN' 32

# Bestehende Installation: Passwort aus DATABASE_URL übernehmen, falls eines
# darin steht. Greift nur, wenn POSTGRES_PASSWORD leer ist.
function Extract-PwFromUrl([string]$url) {
  if ($url -match '^postgres(?:ql)?://[^:]+:([^@]+)@') { return $Matches[1] } else { return $null }
}
if (-not (Get-EnvVar 'POSTGRES_PASSWORD')) {
  $existing = Extract-PwFromUrl (Get-EnvVar 'DATABASE_URL')
  if ($existing -and $existing -ne '${POSTGRES_PASSWORD}') {
    Set-EnvVar 'POSTGRES_PASSWORD' $existing
    Write-Done "POSTGRES_PASSWORD aus bestehender DATABASE_URL übernommen."
  }
}
if (-not (Get-EnvVar 'TAXTRONIK_APP_PASSWORD')) {
  $existing = Extract-PwFromUrl (Get-EnvVar 'DATABASE_APP_URL')
  if ($existing -and $existing -ne '${TAXTRONIK_APP_PASSWORD}') {
    Set-EnvVar 'TAXTRONIK_APP_PASSWORD' $existing
    Write-Done "TAXTRONIK_APP_PASSWORD aus bestehender DATABASE_APP_URL übernommen."
  }
}

# Infrastruktur-Passwörter (nur generieren, wenn noch nicht aus URL übernommen)
Ensure-Secret 'POSTGRES_PASSWORD'        24
Ensure-Secret 'TAXTRONIK_APP_PASSWORD'   24
# Nur für einen einzeln gestarteten Portalprozess (docs/development/entwicklungsverfahren.md).
Ensure-Secret 'TAXTRONIK_PORTAL_PASSWORD' 24
Ensure-Secret 'S3_SECRET_KEY'            32
Ensure-Secret 'S3_SECRET_KEY_WEB'        32
Ensure-Secret 'S3_SECRET_KEY_PORTAL'     32
Ensure-Secret 'S3_SECRET_KEY_WORKER'     32
Ensure-Secret 'S3_SECRET_KEY_INIT'       32
Ensure-Secret 'N8N_DB_PASSWORD'          24

# DATABASE_URL / DATABASE_APP_URL mit den generierten Passwörtern befüllen.
# Wir behalten Host/Port aus dem aktuellen Wert (Dev: localhost, Compose: postgres)
# und ersetzen nur den Passwort-Anteil.
$pgPw  = Get-EnvVar 'POSTGRES_PASSWORD'
$appPw = Get-EnvVar 'TAXTRONIK_APP_PASSWORD'

# Erste Inbetriebnahme: ENV bekommt fertige URLs mit konkretem Passwort,
# damit die App (außerhalb von Docker) sich verbinden kann. In Docker werden
# die URLs in docker-compose.app.yml aus den ENV-Vars zusammengesetzt.
$dbUrl  = "postgresql://taxtronik:$pgPw@localhost:5432/taxtronik?schema=public"
$appUrl = "postgresql://taxtronik_app:$appPw@localhost:5432/taxtronik?schema=public"
Set-EnvVar 'DATABASE_URL' $dbUrl
Set-EnvVar 'DATABASE_APP_URL' $appUrl
Write-Done "DATABASE_URL und DATABASE_APP_URL gesetzt."

# SeaweedFS rendert die S3-Konfiguration beim Containerstart fluechtig nach
# /run. Historische Secret-Kopie aus dem Checkout entfernen.
$outPath = Join-Path $RepoRoot 'infra\scripts\seaweedfs-s3.generated.json'
if (Test-Path -LiteralPath $outPath) { Remove-Item -LiteralPath $outPath -Force }

# -------------------------------------------------------------------- Docker-Stack
Write-Step "Docker-Stack hochfahren (Postgres, Redis, SeaweedFS, ClamAV, Mailhog, n8n)"
& docker compose --env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml up -d
if ($LASTEXITCODE -ne 0) { Write-Host "Docker compose fehlgeschlagen." -ForegroundColor Red; exit 1 }
Write-Done "Container laufen."

Write-Step "Warten, bis Postgres healthy ist"
$deadline = (Get-Date).AddMinutes(2)
while ((Get-Date) -lt $deadline) {
  $status = & docker inspect --format '{{.State.Health.Status}}' taxtronik-postgres 2>$null
  if ($status -eq 'healthy') { Write-Done "Postgres healthy."; break }
  Start-Sleep -Seconds 2
}

# -------------------------------------------------------------------- pnpm install
Write-Step "Node-Abhängigkeiten installieren"
& pnpm install --silent --prod=false
if ($LASTEXITCODE -ne 0) { Write-Host "pnpm install fehlgeschlagen." -ForegroundColor Red; exit 1 }
Write-Done "Pakete installiert."

# -------------------------------------------------------------------- Prisma
Write-Step "Datenbank-Migrationen anwenden"
& pnpm db:migrate:deploy
if ($LASTEXITCODE -ne 0) { Write-Host "Migration fehlgeschlagen." -ForegroundColor Red; exit 1 }
Write-Done "Schema aktuell."

if (-not $SkipSeed) {
  # U-3: NODE_ENV=production → kein Dev-Seed. Der Seed selbst lehnt das auch
  # ab (exit 1), aber wir geben dem Operator vorher einen klaren Hinweis.
  $detectedEnv = (Get-EnvVar 'NODE_ENV')
  if ($detectedEnv -eq 'production') {
    Write-Warn 'Demo-Seed übersprungen: NODE_ENV=production in .env erkannt.'
    Write-Warn 'Für Production bitte einen dedizierten Provisionierungs-Pfad nutzen.'
  } else {
    Write-Step "Demo-Seed einspielen"
    & pnpm --filter '@taxtronik/db' run seed
    if ($LASTEXITCODE -eq 0) {
      Write-Done "Seed geladen."
    } else {
      Write-Warn "Seed übersprungen (Skript hat Fehler gemeldet)."
    }
  }
}

# Object-Store-Buckets werden vom `seaweedfs-init`-Container automatisch
# angelegt (siehe docker-compose.yml) — kein manueller Aufruf nötig.
Write-Step "Object-Store-Buckets (SeaweedFS)"
Start-Sleep -Seconds 3
$initStatus = & docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' taxtronik-seaweedfs-init 2>$null
Write-Done "Init-Container Status: $initStatus"

# -------------------------------------------------------------------- Fertig
Write-Host ""
Write-Host "===============================================================" -ForegroundColor Green
Write-Host "  Setup abgeschlossen." -ForegroundColor Green
Write-Host "===============================================================" -ForegroundColor Green
Write-Host ""
Write-Host "Nächste Schritte:" -ForegroundColor White
Write-Host "  1. Dev-Server starten:   pnpm --filter @taxtronik/web dev"
Write-Host "  2. Worker starten:       pnpm --filter @taxtronik/worker dev"
Write-Host "  3. Lesedienst starten:   pnpm --filter @taxtronik/lesedienst dev"
Write-Host "  4. Login: http://localhost:3000/staff/login"
Write-Host "     (Demo-Admin aus Seed: siehe README)"
Write-Host ""
Write-Host "Hilfsdienste:" -ForegroundColor White
Write-Host "  - SeaweedFS (S3):   http://localhost:8333"
Write-Host "  - Mailhog-UI:       http://localhost:8025"
Write-Host "  - n8n:              http://localhost:5678"
Write-Host ""
