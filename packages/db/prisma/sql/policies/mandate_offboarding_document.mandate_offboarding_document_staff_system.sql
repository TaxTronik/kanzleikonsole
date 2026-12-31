CREATE POLICY mandate_offboarding_document_staff_system ON public.mandate_offboarding_document
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_offboarding parent
  WHERE (parent.id = mandate_offboarding_document.offboarding_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_offboarding parent
  WHERE (parent.id = mandate_offboarding_document.offboarding_id)))));
