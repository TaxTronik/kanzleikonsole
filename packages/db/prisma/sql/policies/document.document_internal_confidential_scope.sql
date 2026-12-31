CREATE POLICY document_internal_confidential_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (((NOT vertraulich) OR ( SELECT app.confidential_document_access(app.current_tenant_id()) AS confidential_document_access)))
  WITH CHECK (((NOT vertraulich) OR ( SELECT app.confidential_document_access(app.current_tenant_id()) AS confidential_document_access)));
