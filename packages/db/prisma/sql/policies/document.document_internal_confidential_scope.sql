CREATE POLICY document_internal_confidential_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (((NOT vertraulich) OR app.confidential_document_access(tenant_id)))
  WITH CHECK (((NOT vertraulich) OR app.confidential_document_access(tenant_id)));
