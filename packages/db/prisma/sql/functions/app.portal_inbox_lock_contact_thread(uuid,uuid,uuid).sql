CREATE OR REPLACE FUNCTION app.portal_inbox_lock_contact_thread(p_tenant_id uuid, p_client_id uuid, p_thread_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF app.portal_inbox_contact_access(p_tenant_id, p_client_id) IS NOT TRUE THEN
    RETURN FALSE;
  END IF;
  PERFORM 1
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = p_tenant_id
     AND thread.client_id = p_client_id
   FOR UPDATE;
  RETURN FOUND;
END;
$function$;
