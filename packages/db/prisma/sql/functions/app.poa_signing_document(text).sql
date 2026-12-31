CREATE OR REPLACE FUNCTION app.poa_signing_document(p_token_hash text)
 RETURNS TABLE(poa_id uuid, title text, classification public.document_classification, document_mime_type text, version_mime_type text, storage_bucket text, storage_key text, storage_version_id text, sha256 bytea, size_bytes bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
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
