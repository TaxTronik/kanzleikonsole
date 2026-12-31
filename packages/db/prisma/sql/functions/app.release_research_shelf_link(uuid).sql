CREATE OR REPLACE FUNCTION app.release_research_shelf_link(p_document_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  released integer;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' OR app.client_scope() IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.document d
        WHERE d.id = p_document_id
          AND d.tenant_id = app.current_tenant_id()
          AND d.deleted_at IS NOT NULL
          AND d.deleted_by_staff = app.current_actor_id()
     ) THEN
    RAISE EXCEPTION 'release_research_shelf_link: nur nach dem Löschen des Dokuments'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.risk_research_result result
     SET shelf_document_id = NULL
   WHERE result.tenant_id = app.current_tenant_id()
     AND result.shelf_document_id = p_document_id;
  GET DIAGNOSTICS released = ROW_COUNT;
  RETURN released;
END;
$function$;
