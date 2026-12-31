CREATE POLICY inbound_attachment_access ON public.inbound_attachment
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.inbound_message message
  WHERE (message.id = inbound_attachment.message_id))))
  WITH CHECK (((EXISTS ( SELECT 1
   FROM public.inbound_message message
  WHERE (message.id = inbound_attachment.message_id))) AND
CASE
    WHEN (client_id IS NULL) THEN (( SELECT app.client_scope() AS client_scope) IS NOT NULL)
    ELSE (
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM public.client existing
      WHERE (existing.id = inbound_attachment.client_id))))
END));
