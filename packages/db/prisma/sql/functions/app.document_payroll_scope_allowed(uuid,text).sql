CREATE OR REPLACE FUNCTION app.document_payroll_scope_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(tid = app.current_tenant_id() AND (
    app.current_actor_type() = 'SYSTEM'
    OR app.staff_document_visible(app.canonical_uuid_or_null(did))
  ), FALSE)
$function$;
