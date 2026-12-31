CREATE POLICY workflow_item_comment_staff_system ON public.workflow_item_comment
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_item parent
  WHERE (parent.id = workflow_item_comment.item_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_item parent
  WHERE (parent.id = workflow_item_comment.item_id)))));
