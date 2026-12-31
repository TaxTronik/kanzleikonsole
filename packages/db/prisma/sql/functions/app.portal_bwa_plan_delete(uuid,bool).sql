CREATE OR REPLACE FUNCTION app.portal_bwa_plan_delete(p_plan_id uuid, p_only_lines boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1
     FROM public.bwa_plan plan
    WHERE plan.id = p_plan_id
      AND plan.tenant_id = app.current_tenant_id()
      AND plan.client_id = app.contact_open_client_id()
      AND plan.created_by_type = 'CLIENT_CONTACT'
      FOR UPDATE;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF p_only_lines THEN
    DELETE FROM public.bwa_plan_line zeile WHERE zeile.plan_id = p_plan_id;
  ELSE
    DELETE FROM public.bwa_plan plan WHERE plan.id = p_plan_id;
  END IF;
  RETURN TRUE;
END;
$function$;
