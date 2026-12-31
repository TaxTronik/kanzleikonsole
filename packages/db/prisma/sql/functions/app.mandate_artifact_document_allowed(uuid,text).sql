CREATE OR REPLACE FUNCTION app.mandate_artifact_document_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(tid = app.current_tenant_id() AND CASE app.current_actor_type()
    WHEN 'SYSTEM' THEN NOT EXISTS (
      SELECT 1 FROM public.mandate_artifact artefakt
       WHERE artefakt.tenant_id = tid
         AND artefakt.document_id = app.canonical_uuid_or_null(did)
         AND NOT app.mandate_artifact_sources_valid(artefakt.id))
    ELSE app.staff_document_visible(app.canonical_uuid_or_null(did))
  END, FALSE)
$function$;
