CREATE POLICY portal_session_closed ON public.portal_session
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (false)
  WITH CHECK (false);
