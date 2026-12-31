CREATE POLICY poa_signing_code_closed ON public.poa_signing_code
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (false)
  WITH CHECK (false);
