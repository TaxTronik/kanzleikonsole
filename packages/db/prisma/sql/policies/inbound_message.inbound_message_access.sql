CREATE POLICY inbound_message_access ON public.inbound_message
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM public.inbound_mailbox b
  WHERE (b.id = inbound_message.mailbox_id))) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE (( SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE'::text) AS staff_has_permission) AND app.inbound_message_staff_visible(( SELECT app.current_tenant_id() AS current_tenant_id), ( SELECT app.current_actor_id() AS current_actor_id), id))
END))
  WITH CHECK (((EXISTS ( SELECT 1
   FROM public.inbound_mailbox b
  WHERE (b.id = inbound_message.mailbox_id))) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE false
END));
