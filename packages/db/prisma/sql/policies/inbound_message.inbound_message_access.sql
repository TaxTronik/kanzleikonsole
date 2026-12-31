CREATE POLICY inbound_message_access ON public.inbound_message
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM public.inbound_mailbox mailbox
  WHERE (mailbox.id = inbound_message.mailbox_id))) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE (id IN ( SELECT app.visible_inbound_message_ids() AS visible_inbound_message_ids))
END))
  WITH CHECK (((EXISTS ( SELECT 1
   FROM public.inbound_mailbox b
  WHERE (b.id = inbound_message.mailbox_id))) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE false
END));
