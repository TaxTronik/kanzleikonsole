CREATE OR REPLACE FUNCTION app.contact_thread_last_message_at(p_thread_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT verlauf.last_message_at FROM public.portal_inbox_thread verlauf
   WHERE verlauf.id = p_thread_id
     AND verlauf.tenant_id = app.current_tenant_id()
     AND verlauf.client_id = app.contact_inbox_client_id()
$function$;
