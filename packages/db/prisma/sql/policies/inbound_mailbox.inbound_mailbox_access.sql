CREATE POLICY inbound_mailbox_access ON public.inbound_mailbox
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ( SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE'::text) AS staff_has_permission)
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ( SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE'::text) AS staff_has_permission)
END));
