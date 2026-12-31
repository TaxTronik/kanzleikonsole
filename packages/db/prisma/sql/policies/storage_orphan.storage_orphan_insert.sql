CREATE POLICY storage_orphan_insert ON public.storage_orphan
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) OR (( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND intent AND (source = 'payroll-upload-discarded'::text) AND (EXISTS ( SELECT 1
   FROM public.payroll_attachment upload
  WHERE ((upload.tenant_id = storage_orphan.tenant_id) AND (upload.storage_bucket = storage_orphan.storage_bucket) AND (upload.storage_key = storage_orphan.storage_key) AND (upload.status = 'PENDING'::text))))))));
