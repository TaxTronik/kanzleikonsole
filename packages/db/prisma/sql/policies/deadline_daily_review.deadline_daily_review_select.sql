CREATE POLICY deadline_daily_review_select ON public.deadline_daily_review
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) OR ((( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user staff
     JOIN public.staff_role sr ON ((sr.staff_user_id = staff.id)))
  WHERE ((staff.id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (staff.tenant_id = deadline_daily_review.tenant_id) AND (staff.active = true) AND (sr.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))));
