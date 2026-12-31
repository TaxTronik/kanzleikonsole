CREATE OR REPLACE FUNCTION app.gwg_guest_clean_version(p_invite public.gwg_onboarding_invite, p_document_id uuid)
 RETURNS public.document_version
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT fassung
    FROM public.document dokument
    JOIN public.document_version fassung ON fassung.id = (
           SELECT version.id FROM public.document_version version
            WHERE version.document_id = dokument.id
            ORDER BY version.version_no DESC
            LIMIT 1)
   WHERE dokument.id = p_document_id
     AND dokument.tenant_id = p_invite.tenant_id
     AND dokument.client_id = p_invite.client_id
     AND dokument.classification = 'GWG_EVIDENCE'
     AND dokument.deleted_at IS NULL
     AND dokument.gwg_destruction_requested_at IS NULL
     AND dokument.gwg_destroyed_at IS NULL
     AND fassung.scan_status = 'CLEAN'
     AND fassung.scan_completed_at IS NOT NULL
     AND COALESCE(fassung.storage_version_id, '') <> ''
     AND fassung.size_bytes <= 26214400
$function$;
