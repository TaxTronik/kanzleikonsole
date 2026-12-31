CREATE POLICY gwg_structure_binding_create ON public.gwg_structure_binding
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((created_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND app.gwg_structure_binding_allowed(tenant_id, client_id, gwg_check_id, structure_version_id) AND (NOT (EXISTS ( SELECT 1
   FROM (public.mandate_structure_node node
     JOIN public.client linked ON ((linked.id = node.linked_client_id)))
  WHERE ((node.version_id = gwg_structure_binding.structure_version_id) AND (linked.anonymized_at IS NOT NULL)))))));
