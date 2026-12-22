CREATE POLICY document_confidential_analysis_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (((analysis_id IS NULL) OR app.risk_analysis_documents_visible(tenant_id, analysis_id)))
  WITH CHECK (((analysis_id IS NULL) OR app.risk_analysis_documents_visible(tenant_id, analysis_id)));
