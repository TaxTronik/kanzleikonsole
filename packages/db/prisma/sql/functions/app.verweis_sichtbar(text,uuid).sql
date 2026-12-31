CREATE OR REPLACE FUNCTION app.verweis_sichtbar(p_ziel text, p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF p_ziel = 'staff_user' THEN
    -- Ein Kontakt liest staff_user nicht, nennt aber etwa die Wunschperson eines Termins.
    IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
      RETURN EXISTS (SELECT 1 FROM app.portal_staff_names(ARRAY[p_id]));
    END IF;
    RETURN EXISTS (SELECT 1 FROM public.staff_user WHERE id = p_id);
  ELSIF p_ziel = 'appointment' THEN
    RETURN EXISTS (SELECT 1 FROM public.appointment WHERE id = p_id);
  ELSIF p_ziel = 'appointment_request' THEN
    RETURN EXISTS (SELECT 1 FROM public.appointment_request WHERE id = p_id);
  ELSIF p_ziel = 'bwa_period' THEN
    RETURN EXISTS (SELECT 1 FROM public.bwa_period WHERE id = p_id);
  ELSIF p_ziel = 'client' THEN
    RETURN EXISTS (SELECT 1 FROM public.client WHERE id = p_id);
  ELSIF p_ziel = 'client_contact' THEN
    RETURN EXISTS (SELECT 1 FROM public.client_contact WHERE id = p_id);
  ELSIF p_ziel = 'client_custom_field_def' THEN
    RETURN EXISTS (SELECT 1 FROM public.client_custom_field_def WHERE id = p_id);
  ELSIF p_ziel = 'client_reminder' THEN
    RETURN EXISTS (SELECT 1 FROM public.client_reminder WHERE id = p_id);
  ELSIF p_ziel = 'client_tax_registration' THEN
    RETURN EXISTS (SELECT 1 FROM public.client_tax_registration WHERE id = p_id);
  ELSIF p_ziel = 'document' THEN
    RETURN EXISTS (SELECT 1 FROM public.document WHERE id = p_id);
  ELSIF p_ziel = 'document_folder' THEN
    RETURN EXISTS (SELECT 1 FROM public.document_folder WHERE id = p_id);
  ELSIF p_ziel = 'document_type' THEN
    RETURN EXISTS (SELECT 1 FROM public.document_type WHERE id = p_id);
  ELSIF p_ziel = 'document_version' THEN
    RETURN EXISTS (SELECT 1 FROM public.document_version WHERE id = p_id);
  ELSIF p_ziel = 'dsgvo_request' THEN
    RETURN EXISTS (SELECT 1 FROM public.dsgvo_request WHERE id = p_id);
  ELSIF p_ziel = 'elster_uebermittlung' THEN
    RETURN EXISTS (SELECT 1 FROM public.elster_uebermittlung WHERE id = p_id);
  ELSIF p_ziel = 'email_template' THEN
    RETURN EXISTS (SELECT 1 FROM public.email_template WHERE id = p_id);
  ELSIF p_ziel = 'form_submission' THEN
    RETURN EXISTS (SELECT 1 FROM public.form_submission WHERE id = p_id);
  ELSIF p_ziel = 'form_template' THEN
    RETURN EXISTS (SELECT 1 FROM public.form_template WHERE id = p_id);
  ELSIF p_ziel = 'gwg_beneficial_owner' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_beneficial_owner WHERE id = p_id);
  ELSIF p_ziel = 'gwg_check' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_check WHERE id = p_id);
  ELSIF p_ziel = 'gwg_id_document' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_id_document WHERE id = p_id);
  ELSIF p_ziel = 'gwg_onboarding_invite' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_onboarding_invite WHERE id = p_id);
  ELSIF p_ziel = 'gwg_person_anchor' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_person_anchor WHERE id = p_id);
  ELSIF p_ziel = 'gwg_representative' THEN
    RETURN EXISTS (SELECT 1 FROM public.gwg_representative WHERE id = p_id);
  ELSIF p_ziel = 'inbound_message' THEN
    RETURN EXISTS (SELECT 1 FROM public.inbound_message WHERE id = p_id);
  ELSIF p_ziel = 'invoice' THEN
    RETURN EXISTS (SELECT 1 FROM public.invoice WHERE id = p_id);
  ELSIF p_ziel = 'invoice_category' THEN
    RETURN EXISTS (SELECT 1 FROM public.invoice_category WHERE id = p_id);
  ELSIF p_ziel = 'kb_article' THEN
    RETURN EXISTS (SELECT 1 FROM public.kb_article WHERE id = p_id);
  ELSIF p_ziel = 'kb_category' THEN
    RETURN EXISTS (SELECT 1 FROM public.kb_category WHERE id = p_id);
  ELSIF p_ziel = 'mandate_offboarding' THEN
    RETURN EXISTS (SELECT 1 FROM public.mandate_offboarding WHERE id = p_id);
  ELSIF p_ziel = 'mandate_structure_version' THEN
    RETURN EXISTS (SELECT 1 FROM public.mandate_structure_version WHERE id = p_id);
  ELSIF p_ziel = 'n8n_connection' THEN
    RETURN EXISTS (SELECT 1 FROM public.n8n_connection WHERE id = p_id);
  ELSIF p_ziel = 'n8n_outbox' THEN
    RETURN EXISTS (SELECT 1 FROM public.n8n_outbox WHERE id = p_id);
  ELSIF p_ziel = 'n8n_webhook_endpoint' THEN
    RETURN EXISTS (SELECT 1 FROM public.n8n_webhook_endpoint WHERE id = p_id);
  ELSIF p_ziel = 'payroll_attachment' THEN
    RETURN EXISTS (SELECT 1 FROM public.payroll_attachment WHERE id = p_id);
  ELSIF p_ziel = 'phone_note' THEN
    RETURN EXISTS (SELECT 1 FROM public.phone_note WHERE id = p_id);
  ELSIF p_ziel = 'portal_inbox_message' THEN
    RETURN EXISTS (SELECT 1 FROM public.portal_inbox_message WHERE id = p_id);
  ELSIF p_ziel = 'portal_inbox_thread' THEN
    RETURN EXISTS (SELECT 1 FROM public.portal_inbox_thread WHERE id = p_id);
  ELSIF p_ziel = 'portal_inbox_upload_batch' THEN
    RETURN EXISTS (SELECT 1 FROM public.portal_inbox_upload_batch WHERE id = p_id);
  ELSIF p_ziel = 'power_of_attorney' THEN
    RETURN EXISTS (SELECT 1 FROM public.power_of_attorney WHERE id = p_id);
  ELSIF p_ziel = 'request' THEN
    RETURN EXISTS (SELECT 1 FROM public.request WHERE id = p_id);
  ELSIF p_ziel = 'risk_analysis' THEN
    RETURN EXISTS (SELECT 1 FROM public.risk_analysis WHERE id = p_id);
  ELSIF p_ziel = 'risk_marking' THEN
    RETURN EXISTS (SELECT 1 FROM public.risk_marking WHERE id = p_id);
  ELSIF p_ziel = 'sanctions_snapshot' THEN
    RETURN EXISTS (SELECT 1 FROM public.sanctions_snapshot WHERE id = p_id);
  ELSIF p_ziel = 'screening_run' THEN
    RETURN EXISTS (SELECT 1 FROM public.screening_run WHERE id = p_id);
  ELSIF p_ziel = 'staff_skill' THEN
    RETURN EXISTS (SELECT 1 FROM public.staff_skill WHERE id = p_id);
  ELSIF p_ziel = 'tax_deadline' THEN
    RETURN EXISTS (SELECT 1 FROM public.tax_deadline WHERE id = p_id);
  ELSIF p_ziel = 'tax_filing' THEN
    RETURN EXISTS (SELECT 1 FROM public.tax_filing WHERE id = p_id);
  ELSIF p_ziel = 'tax_schedule_config' THEN
    RETURN EXISTS (SELECT 1 FROM public.tax_schedule_config WHERE id = p_id);
  ELSIF p_ziel = 'workflow_item' THEN
    RETURN EXISTS (SELECT 1 FROM public.workflow_item WHERE id = p_id);
  ELSIF p_ziel = 'workflow_template' THEN
    RETURN EXISTS (SELECT 1 FROM public.workflow_template WHERE id = p_id);
  ELSIF p_ziel = 'year_end_campaign' THEN
    RETURN EXISTS (SELECT 1 FROM public.year_end_campaign WHERE id = p_id);
  END IF;
  RAISE EXCEPTION 'Verweisziel % ist nicht hinterlegt.', p_ziel;
END;
$function$;
