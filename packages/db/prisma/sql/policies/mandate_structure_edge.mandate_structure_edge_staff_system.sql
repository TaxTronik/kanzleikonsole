CREATE POLICY mandate_structure_edge_staff_system ON public.mandate_structure_edge
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_node source
  WHERE ((source.id = mandate_structure_edge.from_node_id) AND (source.version_id = mandate_structure_edge.version_id)))) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_node target
  WHERE ((target.id = mandate_structure_edge.to_node_id) AND (target.version_id = mandate_structure_edge.version_id))))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_node source
  WHERE ((source.id = mandate_structure_edge.from_node_id) AND (source.version_id = mandate_structure_edge.version_id)))) AND (EXISTS ( SELECT 1
   FROM public.mandate_structure_node target
  WHERE ((target.id = mandate_structure_edge.to_node_id) AND (target.version_id = mandate_structure_edge.version_id))))));
