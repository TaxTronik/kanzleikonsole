#!/bin/sh
# shellcheck disable=SC3043 # laeuft im amazon/aws-cli-Image (seaweedfs-init), dessen /bin/sh bash ist und local kennt
# =============================================================================
# taxtronik — Object-Store-Bucket-Initialisierung (SeaweedFS / S3-API)
#
# Legt folgende Buckets an (S3-Standard, kompatibel zu jeder S3-Engine):
#   - gobd            Object-Lock COMPLIANCE, Bucket-Standard 10 Jahre
#   - gwg             Object-Lock GOVERNANCE, Bucket-Standard 5 Jahre
#                     Den konkreten Stichtag setzt die Anwendung pro Version.
#                     Fristbeginn und weitere gesetzliche Aufbewahrungspflichten
#                     beschreibt GWG-RETENTION-DESTRUCTION-001 (§ 8 Abs. 4 GwG).
#   - general         Dateien ohne Schutzstufe
#   - staff-private   dieselben, nur für die Kanzlei: interne Unterlagen, Personal,
#                     DSGVO-Pakete. Das Portal erreicht diesen Bucket nicht.
#   - eingang         Uploads aus dem Portal bis zur Virenprüfung durch den Worker
#   - backups         DB-Dumps (90-Tage-Lifecycle; Audit-Archive liegen in gobd)
#
# general, staff-private und eingang sind versioniert: Ein Überschreiben legt eine
# neue Fassung an, die gebundene bleibt lesbar. Vorhandene Dateien eines bisher nicht
# versionierten Buckets behalten ihren Inhalt als Fassung `null`.
#
# Neue Schutz-Buckets erhalten Object Lock bereits bei der Anlage. Bei
# bestehenden Schutz-Buckets setzt das Skript die Standardkonfiguration erneut.
#
# Bewusst KEIN CORS und KEIN Browser-Ziel-Bucket (Security-Audit 2026-06,
# Befund 1): Uploads laufen durch die App mit synchronem ClamAV-Scan vor dem
# DB-Insert (packages/storage/src/service.ts); der Object-Store hängt nur am
# internen Docker-Netz und darf für Browser weder erreichbar noch beschreibbar sein.
# =============================================================================

set -e

ENDPOINT="${S3_ENDPOINT:-http://seaweedfs:8333}"
AWS="aws --endpoint-url $ENDPOINT --cli-connect-timeout 2 --cli-read-timeout 5"

# Bis SeaweedFS-S3-Gateway antwortet
echo "[init-storage] Warte auf S3-Endpoint $ENDPOINT…"
READY=0
for i in $(seq 1 60); do
  if $AWS s3api list-buckets >/dev/null 2>&1; then
    echo "[init-storage] Endpoint erreichbar."
    READY=1
    break
  fi
  echo "[init-storage] S3 noch nicht erreichbar (Versuch $i/60)."
  sleep 2
done
if [ "$READY" -ne 1 ]; then
  echo "[init-storage] FEHLER: S3-Endpoint $ENDPOINT nach 120s nicht erreichbar." >&2
  exit 1
fi

bucket_exists() {
  $AWS s3api head-bucket --bucket "$1" >/dev/null 2>&1
}

ensure_bucket_with_lock() {
  local name="$1"
  local years="$2"
  local mode="$3"
  if bucket_exists "$name"; then
    echo "[init-storage] Bucket '$name' existiert bereits."
  else
    echo "[init-storage] Erstelle Bucket '$name' mit Object-Lock…"
    $AWS s3api create-bucket --bucket "$name" --object-lock-enabled-for-bucket
  fi
  # Immer setzen, auch bei Bestands-Buckets: frühere Releases hatten für GwG
  # irrtümlich COMPLIANCE als Default. Die Korrektur wirkt auf neue Objekte;
  # bestehende Object-Locks bleiben durch S3 unverändert.
  echo "[init-storage] Setze Default-Retention '$name': ${mode}/${years} Jahre…"
  $AWS s3api put-object-lock-configuration --bucket "$name" \
    --object-lock-configuration "{\"ObjectLockEnabled\":\"Enabled\",\"Rule\":{\"DefaultRetention\":{\"Mode\":\"${mode}\",\"Years\":${years}}}}"
}

ensure_bucket() {
  local name="$1"
  if bucket_exists "$name"; then
    echo "[init-storage] Bucket '$name' existiert bereits."
    return
  fi
  echo "[init-storage] Erstelle Bucket '$name'…"
  $AWS s3api create-bucket --bucket "$name"
}

ensure_bucket_with_lock gobd 10 COMPLIANCE
ensure_bucket_with_lock gwg 5 GOVERNANCE

for b in general staff-private eingang backups; do
  ensure_bucket "$b"
done

# Ohne Versionierung zerstörte ein Überschreiben die Datei: Ein Fehler bricht ab.
for b in general staff-private eingang; do
  echo "[init-storage] Schalte Versionierung ein ($b)…"
  $AWS s3api put-bucket-versioning --bucket "$b" --versioning-configuration Status=Enabled
done

# Der Lifecycle ist wichtig, aber nicht GoBD-kritisch: warnen, nicht abbrechen.
echo "[init-storage] Konfiguriere Lifecycle (backups, 90 Tage)…"
$AWS s3api put-bucket-lifecycle-configuration --bucket backups \
  --lifecycle-configuration '{
    "Rules":[{
      "ID":"expire-backups-90d",
      "Status":"Enabled",
      "Filter":{"Prefix":""},
      "Expiration":{"Days":90}
    }]
  }' \
  || echo "[init-storage] WARNUNG: Lifecycle-Rule für backups fehlgeschlagen (SeaweedFS-Limit, nicht GoBD-kritisch)"

echo "[init-storage] Fertig."
