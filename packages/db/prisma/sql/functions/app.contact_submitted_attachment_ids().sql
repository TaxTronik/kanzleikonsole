CREATE OR REPLACE FUNCTION app.contact_submitted_attachment_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT attachment.id
    FROM public.portal_inbox_upload_batch batch
    JOIN public.portal_inbox_attachment attachment ON attachment.batch_id = batch.id
   WHERE batch.tenant_id = (SELECT app.current_tenant_id())
     AND batch.client_id = (SELECT app.contact_inbox_client_id())
     AND batch.status = 'CONSUMED'
     AND attachment.tenant_id = batch.tenant_id
     AND attachment.client_id = batch.client_id
     AND attachment.message_id IS NOT NULL
     AND attachment.scan_status = 'CLEAN'
     AND attachment.decision IN ('PENDING_REVIEW', 'ACCEPTED')
$function$;
