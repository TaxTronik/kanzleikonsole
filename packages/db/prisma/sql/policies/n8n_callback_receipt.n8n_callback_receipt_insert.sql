CREATE POLICY n8n_callback_receipt_insert ON public.n8n_callback_receipt
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
