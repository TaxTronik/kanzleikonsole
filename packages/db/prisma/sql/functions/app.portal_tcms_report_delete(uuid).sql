CREATE OR REPLACE FUNCTION app.portal_tcms_report_delete(p_report_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  DELETE FROM public.tcms_portal_report vorgang
   WHERE vorgang.id = p_report_id
     AND vorgang.tenant_id = app.current_tenant_id()
     AND vorgang.client_id = app.contact_open_client_id()
     AND vorgang.contact_id = app.current_actor_id();
  RETURN FOUND;
END;
$function$;
