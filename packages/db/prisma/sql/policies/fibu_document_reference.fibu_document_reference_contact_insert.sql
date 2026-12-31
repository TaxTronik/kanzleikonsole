CREATE POLICY fibu_document_reference_contact_insert ON public.fibu_document_reference
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (created_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND (von_art = 'MANDANT'::text) AND (von_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (num_nonnulls(uebergabe_versucht_am, uebergabe_angefordert_am, fibu_geprueft_am, erledigt_am, erledigt_von) = 0)));
