CREATE POLICY n8n_callback_receipt_update ON public.n8n_callback_receipt
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
