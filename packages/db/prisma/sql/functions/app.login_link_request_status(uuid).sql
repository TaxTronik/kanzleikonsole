CREATE OR REPLACE FUNCTION app.login_link_request_status(p_request_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT auftrag.status::text
    FROM public.login_link_request auftrag
    JOIN public.client_contact kontakt
      ON kontakt.id = auftrag.contact_id AND kontakt.tenant_id = auftrag.tenant_id
   WHERE auftrag.id = p_request_id
     AND auftrag.tenant_id = app.current_tenant_id()
     AND app.current_actor_type() = 'STAFF'
     AND app.notification_recipient_has_access(
       auftrag.tenant_id, app.current_actor_id(), kontakt.client_id)
$function$;
