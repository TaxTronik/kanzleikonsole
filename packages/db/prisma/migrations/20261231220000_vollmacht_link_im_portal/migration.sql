-- POA-SIGNING-CONFIRMATION-001, POA-SIGNING-SNAPSHOT-001, ACCESS-TENANT-RLS-001: Signaturlink
-- einer Vollmacht ohne Owner-Zugriff.
--
-- Die Unterschriftsseite las Vollmacht, Fassung und Kanzlei über die Owner-Rolle. Jetzt öffnet
-- der Hash des Linktokens genau eine Vollmacht: einmal die Anzeige, einmal der Abruf ihres
-- Dokuments. Beides gilt in jedem Kontext, denn der Schlüssel ist das Token selbst.
BEGIN;

-- Gemeinsame Prüfung aller Schritte: versendet, Link und Vollmacht nicht abgelaufen, Inhalt und
-- Dokument unverändert seit dem Versand. Gibt die ganze Zeile heraus; deshalb darf sie niemand
-- aufrufen.
CREATE FUNCTION app.poa_signing_current(p_token_hash text)
RETURNS SETOF public.power_of_attorney
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT vollmacht.*
    FROM public.power_of_attorney vollmacht
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND vollmacht.signing_token_hash = p_token_hash
     AND vollmacht.status = 'SENT'
     AND vollmacht.signing_token_expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     -- Der letzte Gültigkeitstag zählt noch mit, nach dem Kalender der Kanzlei.
     AND (vollmacht.valid_until IS NULL
          OR vollmacht.valid_until >= (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date)
     AND vollmacht.signing_content_sha256
         = sha256(convert_to(vollmacht.signing_content_snapshot, 'UTF8'))
     AND CASE
           WHEN vollmacht.document_id IS NULL
           THEN vollmacht.signing_document_version_id IS NULL
                AND vollmacht.signing_content_snapshot::jsonb -> 'document' = 'null'::jsonb
           ELSE EXISTS (
             SELECT 1
               FROM public.document_version fassung
              WHERE fassung.id = vollmacht.signing_document_version_id
                AND fassung.document_id = vollmacht.document_id
                AND vollmacht.signing_content_snapshot::jsonb -> 'document' = jsonb_build_object(
                      'documentId', fassung.document_id,
                      'versionId', fassung.id,
                      'sha256', encode(fassung.sha256, 'hex')))
         END
$function$;

-- Anzeige: nur der versendete Inhalt und der Name der Kanzlei.
CREATE FUNCTION app.poa_signing_open(p_token_hash text)
RETURNS TABLE(
  subject text,
  scope text,
  signer_name text,
  signer_email text,
  valid_from date,
  valid_until date,
  has_document boolean,
  tenant_name text,
  branding jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT inhalt.stand ->> 'subject',
         inhalt.stand ->> 'scope',
         inhalt.stand ->> 'signerName',
         inhalt.stand ->> 'signerEmail',
         vollmacht.valid_from,
         vollmacht.valid_until,
         vollmacht.document_id IS NOT NULL,
         kanzlei.name,
         -- Woraus der angezeigte Name entsteht, entscheidet packages/db/src/instanz-name.ts.
         (SELECT jsonb_build_object('displayName', einstellung.value -> 'displayName')
            FROM public.tenant_setting einstellung
           WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'branding')
    FROM app.poa_signing_current(p_token_hash) vollmacht
   CROSS JOIN LATERAL (SELECT vollmacht.signing_content_snapshot::jsonb AS stand) inhalt
    JOIN public.tenant kanzlei ON kanzlei.id = vollmacht.tenant_id
$function$;

-- Dokumentabruf: der Speicherort genau der versendeten, freigegebenen Fassung.
CREATE FUNCTION app.poa_signing_document(p_token_hash text)
RETURNS TABLE(
  poa_id uuid,
  title text,
  classification public.document_classification,
  document_mime_type text,
  version_mime_type text,
  storage_bucket text,
  storage_key text,
  storage_version_id text,
  sha256 bytea,
  size_bytes bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT vollmacht.id,
         dokument.title,
         dokument.classification,
         dokument.mime_type,
         fassung.mime_type,
         fassung.storage_bucket,
         fassung.storage_key,
         fassung.storage_version_id,
         fassung.sha256,
         fassung.size_bytes
    FROM app.poa_signing_current(p_token_hash) vollmacht
    JOIN public.document dokument
      ON dokument.id = vollmacht.document_id
     AND dokument.tenant_id = vollmacht.tenant_id
     AND dokument.deleted_at IS NULL
    JOIN public.document_version fassung
      ON fassung.id = vollmacht.signing_document_version_id
     AND fassung.document_id = dokument.id
     AND fassung.scan_status = 'CLEAN'
     AND fassung.scan_completed_at IS NOT NULL
$function$;

REVOKE ALL ON FUNCTION
  app.poa_signing_current(text),
  app.poa_signing_open(text),
  app.poa_signing_document(text)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.poa_signing_open(text),
  app.poa_signing_document(text)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
