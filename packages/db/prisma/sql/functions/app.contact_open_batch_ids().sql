CREATE OR REPLACE FUNCTION app.contact_open_batch_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT batch.id
      FROM public.portal_inbox_upload_batch batch
     WHERE batch.tenant_id = app.current_tenant_id()
       AND batch.client_id = (SELECT app.contact_inbox_client_id())
       AND batch.created_by_contact_id = app.current_actor_id()
       AND batch.status = 'OPEN'
       AND batch.expires_at > CURRENT_TIMESTAMP
  )
$function$;
