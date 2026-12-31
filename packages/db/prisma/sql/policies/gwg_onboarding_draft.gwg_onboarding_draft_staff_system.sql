CREATE POLICY gwg_onboarding_draft_staff_system ON public.gwg_onboarding_draft
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_onboarding_invite parent
  WHERE (parent.id = gwg_onboarding_draft.invite_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_onboarding_invite parent
  WHERE (parent.id = gwg_onboarding_draft.invite_id)))));
