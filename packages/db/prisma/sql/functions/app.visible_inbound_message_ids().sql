CREATE OR REPLACE FUNCTION app.visible_inbound_message_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := app.current_tenant_id();
  umfang text := app.client_scope();
  liste uuid[];
BEGIN
  IF umfang IS NULL OR NOT app.staff_has_permission('INBOUND_MAIL_MANAGE') THEN
    RETURN;
  END IF;
  liste := app.client_scope_list();
  RETURN QUERY
    SELECT message.id
      FROM public.inbound_message message
      JOIN public.inbound_mailbox mailbox ON mailbox.id = message.mailbox_id
     WHERE mailbox.tenant_id = kanzlei
       AND NOT EXISTS (
         SELECT 1
           FROM public.inbound_attachment attachment
          WHERE attachment.message_id = message.id
            AND attachment.client_id IS NOT NULL
            -- Auch ein Mandant, den es nicht mehr oder nur in einer anderen Kanzlei gibt, verbirgt.
            AND attachment.client_id NOT IN (
              SELECT client.id
                FROM public.client client
               WHERE client.tenant_id = kanzlei
                 AND CASE umfang
                   WHEN 'ALL' THEN TRUE
                   WHEN 'EXCEPT' THEN client.id <> ALL (liste)
                   WHEN 'ONLY' THEN client.id = ANY (liste)
                   ELSE FALSE
                 END
            )
       );
END;
$function$;
