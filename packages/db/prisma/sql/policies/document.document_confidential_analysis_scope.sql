CREATE POLICY document_confidential_analysis_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (((analysis_id IS NULL) OR ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['SYSTEM'::text, 'CLIENT_CONTACT'::text])) OR (analysis_id IN ( SELECT app.visible_risk_analysis_ids() AS visible_risk_analysis_ids))))))
  WITH CHECK (((analysis_id IS NULL) OR ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['SYSTEM'::text, 'CLIENT_CONTACT'::text])) OR (analysis_id IN ( SELECT app.visible_risk_analysis_ids() AS visible_risk_analysis_ids))))));
