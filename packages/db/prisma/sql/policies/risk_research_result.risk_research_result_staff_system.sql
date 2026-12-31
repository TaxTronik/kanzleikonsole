CREATE POLICY risk_research_result_staff_system ON public.risk_research_result
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND
CASE
    WHEN ((research_request_id IS NULL) AND (marking_id IS NULL)) THEN (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)
    ELSE (((research_request_id IS NULL) OR (EXISTS ( SELECT 1
       FROM public.risk_research_request research
      WHERE (research.id = risk_research_result.research_request_id)))) AND ((marking_id IS NULL) OR (EXISTS ( SELECT 1
       FROM public.risk_marking marking
      WHERE (marking.id = risk_research_result.marking_id)))))
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND
CASE
    WHEN ((research_request_id IS NULL) AND (marking_id IS NULL)) THEN (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)
    ELSE (((research_request_id IS NULL) OR (EXISTS ( SELECT 1
       FROM public.risk_research_request research
      WHERE (research.id = risk_research_result.research_request_id)))) AND ((marking_id IS NULL) OR (EXISTS ( SELECT 1
       FROM public.risk_marking marking
      WHERE (marking.id = risk_research_result.marking_id)))))
END));
