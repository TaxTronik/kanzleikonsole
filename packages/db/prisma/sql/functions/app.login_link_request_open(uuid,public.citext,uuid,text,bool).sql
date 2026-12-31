CREATE OR REPLACE FUNCTION app.login_link_request_open(p_tenant_id uuid, p_email public.citext, p_contact_id uuid, p_return_to text, p_without_ip boolean)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  INSERT INTO public.login_link_request AS auftrag
         (tenant_id, email, contact_id, return_to, without_ip)
  VALUES (p_tenant_id, p_email, p_contact_id, p_return_to, p_without_ip)
  ON CONFLICT (tenant_id, email) DO UPDATE
     SET id = gen_random_uuid(),
         contact_id = EXCLUDED.contact_id,
         return_to = EXCLUDED.return_to,
         without_ip = EXCLUDED.without_ip,
         status = 'QUEUED',
         created_at = CURRENT_TIMESTAMP,
         started_at = NULL
   WHERE auftrag.created_at <= CURRENT_TIMESTAMP - interval '60 seconds'
     AND (auftrag.status <> 'SENDING'
          OR auftrag.started_at <= CURRENT_TIMESTAMP - interval '5 minutes')
  RETURNING id
$function$;
