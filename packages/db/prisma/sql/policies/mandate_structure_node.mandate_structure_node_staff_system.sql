CREATE POLICY mandate_structure_node_staff_system ON public.mandate_structure_node
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_version version
  WHERE (version.id = mandate_structure_node.version_id))) AND ((linked_client_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.client linked
  WHERE (linked.id = mandate_structure_node.linked_client_id))))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_version version
  WHERE (version.id = mandate_structure_node.version_id))) AND ((linked_client_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.client linked
  WHERE (linked.id = mandate_structure_node.linked_client_id))))));
