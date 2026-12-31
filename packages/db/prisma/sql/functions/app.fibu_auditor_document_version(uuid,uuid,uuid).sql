CREATE OR REPLACE FUNCTION app.fibu_auditor_document_version(p_client_id uuid, p_document_id uuid, p_version_id uuid)
 RETURNS TABLE(document_id uuid, title text, document_mime_type text, classification text, storage_bucket text, storage_key text, storage_version_id text, version_mime_type text, sha256 bytea, size_bytes bigint, scan_status text, scan_completed_at timestamp without time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT document.id, document.title::text, document.mime_type::text,
         document.classification::text, version.storage_bucket, version.storage_key,
         version.storage_version_id, version.mime_type, version.sha256, version.size_bytes,
         version.scan_status, version.scan_completed_at
    FROM app.fibu_auditor_documents(p_client_id, ARRAY[p_document_id], '{}') bound
    JOIN public.document document ON document.id = bound.document_id
    JOIN public.document_version version
      ON version.id = bound.document_version_id AND version.document_id = document.id
   WHERE version.id = p_version_id
     AND NOT EXISTS (
       SELECT 1 FROM public.document_version newer
        WHERE newer.document_id = document.id AND newer.version_no > version.version_no
     )
   LIMIT 1
$function$;
