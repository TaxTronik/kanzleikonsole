CREATE POLICY gwg_id_document_staff_system ON public.gwg_id_document
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_check parent
  WHERE (parent.id = gwg_id_document.gwg_check_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_check parent
  WHERE (parent.id = gwg_id_document.gwg_check_id)))));
