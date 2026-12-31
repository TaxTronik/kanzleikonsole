CREATE OR REPLACE FUNCTION app.lock_research_shelf_links(p_document_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' OR app.client_scope() IS NULL THEN
    RAISE EXCEPTION 'lock_research_shelf_links: nur für Personal der Kanzlei'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1
     FROM public.risk_research_result result
    WHERE result.tenant_id = app.current_tenant_id()
      AND result.shelf_document_id = ANY (p_document_ids)
    ORDER BY result.id
      FOR UPDATE;
END;
$function$;
