CREATE OR REPLACE FUNCTION app.poa_signing_current(p_token_hash text)
 RETURNS SETOF public.power_of_attorney
 LANGUAGE sql
 STABLE SECURITY DEFINER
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
