CREATE POLICY vacation_request_update ON public.vacation_request
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) OR ( SELECT app.staff_has_permission('ABSENCE_DECIDE'::text) AS staff_has_permission)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND
CASE
    WHEN (staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) THEN (status = 'CANCELLED'::public.vacation_status)
    ELSE ( SELECT app.staff_has_permission('ABSENCE_DECIDE'::text) AS staff_has_permission)
END AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
