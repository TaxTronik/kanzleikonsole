-- DSGVO-CONTACT-EXPORT-001 / ACCESS-TENANT-RLS-001.
--
-- Das Auskunftspaket eines Mandantenkontakts baut der Worker im SYSTEM-Kontext. Für
-- drei Tabellen mit Angaben des Kontakts gab es dort keine Leseregel; sie lieferten
-- im Worker null Zeilen, ohne dass ein Fehler auffiel:
--   * client_interaction (Bekanntgaben, Feedback und Antworten),
--   * client_assistance_case (Vorgänge der Ausfüllhilfen samt Fassungen),
--   * form_submission_revision (übernommene Formularfassungen).
-- Neu ist je eine Leseregel für SYSTEM im eigenen Tenant. Schreiben bleibt SYSTEM
-- verwehrt.
--
-- client_assistance_revision und client_assistance_output leiten ihren Zugriff aus
-- der Sichtbarkeit des Vorgangs ab. Damit die neue Leseregel dort keine Schreibrechte
-- eröffnet, verlangen beide Schreibregeln ausdrücklich STAFF oder CLIENT_CONTACT.
BEGIN;

CREATE POLICY interaction_system_read ON public.client_interaction
  FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.current_actor_type() = 'SYSTEM');

CREATE POLICY assistance_case_system_read ON public.client_assistance_case
  FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.current_actor_type() = 'SYSTEM');

CREATE POLICY form_revision_system_read ON public.form_submission_revision
  FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.current_actor_type() = 'SYSTEM');

ALTER POLICY assistance_revision_insert ON public.client_assistance_revision
  WITH CHECK (
    app.current_actor_type() IN ('STAFF', 'CLIENT_CONTACT')
    AND EXISTS (
      SELECT 1 FROM public.client_assistance_case c
       WHERE c.id = client_assistance_revision.case_id
    )
  );

ALTER POLICY assistance_output_scope ON public.client_assistance_output
  USING (
    app.current_actor_type() IN ('STAFF', 'CLIENT_CONTACT')
    AND EXISTS (
      SELECT 1 FROM public.client_assistance_revision r
       WHERE r.id = client_assistance_output.revision_id
    )
  )
  WITH CHECK (
    app.current_actor_type() IN ('STAFF', 'CLIENT_CONTACT')
    AND EXISTS (
      SELECT 1 FROM public.client_assistance_revision r
       WHERE r.id = client_assistance_output.revision_id
    )
  );

COMMIT;
