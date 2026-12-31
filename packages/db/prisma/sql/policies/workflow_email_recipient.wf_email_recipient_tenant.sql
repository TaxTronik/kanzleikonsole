CREATE POLICY wf_email_recipient_tenant ON public.workflow_email_recipient
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_email_recipient.item_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_email_recipient.item_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
