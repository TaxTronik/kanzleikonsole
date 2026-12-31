CREATE POLICY gwg_person_link_staff_system ON public.gwg_person_link
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_person_anchor source
  WHERE (source.id = gwg_person_link.from_anchor_id))) AND (EXISTS ( SELECT 1
   FROM public.gwg_person_anchor target
  WHERE (target.id = gwg_person_link.to_anchor_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_person_anchor source
  WHERE (source.id = gwg_person_link.from_anchor_id))) AND (EXISTS ( SELECT 1
   FROM public.gwg_person_anchor target
  WHERE (target.id = gwg_person_link.to_anchor_id)))));
