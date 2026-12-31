CREATE OR REPLACE FUNCTION app.portal_inbox_question_mail(p_thread_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id uuid := app.portal_eigener_mandant();
BEGIN
  PERFORM 1
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = app.current_tenant_id()
     AND thread.client_id = v_client_id
     AND thread.created_by_contact_id = app.current_actor_id()
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  INSERT INTO public.mail_outbox
         (tenant_id, client_id, kind, purpose, resource_type, resource_id, staff_href, payload)
  SELECT app.current_tenant_id(), v_client_id, 'CLIENT_STAFF', 'taxone-rueckfrage',
         'portal_inbox_thread', p_thread_id,
         '/staff/clients/' || v_client_id || '/taxone/fragen', '{}'::jsonb
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.mail_outbox vorhanden
      WHERE vorhanden.tenant_id = app.current_tenant_id()
        AND vorhanden.resource_type = 'portal_inbox_thread'
        AND vorhanden.resource_id = p_thread_id
        AND vorhanden.purpose = 'taxone-rueckfrage'
   );
END;
$function$;
