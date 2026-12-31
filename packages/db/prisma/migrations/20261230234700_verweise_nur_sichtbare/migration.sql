-- ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001.
--
-- Fremdschlüssel prüfen ohne RLS. Wer eine eigene Zeile schreibt, konnte sie deshalb auf
-- einen Vorgang verweisen, den er nicht öffnen darf. Die Antwort verriet, ob es ihn gibt,
-- und bei eindeutigen Verweisen (Storno, Arbeitsschritt, Ausweis, Personenanker) war der
-- Platz danach für den gesperrten Mandanten belegt.
--
-- Der Trigger prüft jeden neuen oder geänderten Verweis mit den Rechten der handelnden
-- Person. Er läuft vor allen Fachtriggern (Name), damit verborgen und unbekannt dieselbe
-- Antwort geben: 23503 wie ein verletzter Fremdschlüssel. Den Verweis einer Kindtabelle auf
-- ihre Elternzeile und fast alle client_id prüft schon die Policy; der Trigger übernimmt sie
-- nur, wo ein Fachtrigger sonst zuerst antwortet.
BEGIN;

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

-- Argumente: abwechselnd Spalte und Zieltabelle.
CREATE OR REPLACE FUNCTION app.guard_sichtbare_verweise()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  neu jsonb;
  alt jsonb;
  verweis uuid;
BEGIN
  -- Funktionen mit Eigentümerrecht prüfen selbst; Systemprozesse sehen die ganze Kanzlei.
  IF app.current_actor_type() NOT IN ('STAFF', 'CLIENT_CONTACT')
     OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  neu := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN
    alt := to_jsonb(OLD);
  END IF;
  FOR i IN 0 .. TG_NARGS - 1 BY 2 LOOP
    verweis := neu ->> TG_ARGV[i];
    CONTINUE WHEN verweis IS NULL
      OR verweis = (alt ->> TG_ARGV[i])::uuid
      OR (TG_ARGV[i + 1] = TG_TABLE_NAME AND verweis = (neu ->> 'id')::uuid);
    IF NOT app.verweis_sichtbar(TG_ARGV[i + 1], verweis) THEN
      RAISE EXCEPTION 'Verweis %.% nicht vorhanden oder ohne Zugriff.', TG_TABLE_NAME, TG_ARGV[i]
        USING ERRCODE = 'foreign_key_violation', TABLE = TG_TABLE_NAME, COLUMN = TG_ARGV[i];
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app.verweis_sichtbar(text, uuid), app.guard_sichtbare_verweise() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.verweis_sichtbar(text, uuid) TO taxtronik_app, taxtronik_owner;

CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id
  ON public.absence FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by_staff, from_request_id, owner_staff_id
  ON public.appointment FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by_staff', 'staff_user', 'from_request_id', 'appointment_request', 'owner_staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF accepted_appointment_id, created_by_contact, decided_by_staff, preferred_staff_id
  ON public.appointment_request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('accepted_appointment_id', 'appointment', 'created_by_contact', 'client_contact', 'decided_by_staff', 'staff_user', 'preferred_staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF base_period_id
  ON public.bwa_plan FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('base_period_id', 'bwa_period');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF external_document_version_id, source_document_version_id
  ON public.client_assistance_case FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('external_document_version_id', 'document_version', 'source_document_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_version_id
  ON public.client_assistance_output FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF external_version_id, source_version_id
  ON public.client_assistance_revision FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('external_version_id', 'document_version', 'source_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF field_id
  ON public.client_custom_field_value FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('field_id', 'client_custom_field_def');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by_staff
  ON public.client_handover FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by_staff', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id, request_id
  ON public.client_interaction FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact', 'request_id', 'request');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id, decided_by
  ON public.client_master_change_request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact', 'decided_by', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF origin_risk_marking_id, phone_note_id, predecessor_id
  ON public.client_reminder FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('origin_risk_marking_id', 'risk_marking', 'phone_note_id', 'phone_note', 'predecessor_id', 'client_reminder');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id
  ON public.client_reminder_assignee FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id
  ON public.client_responsibility FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF analysis_id, document_type_id, folder_id, form_submission_id, gwg_onboarding_invite_id, reminder_id, workflow_item_id
  ON public.document FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('analysis_id', 'risk_analysis', 'document_type_id', 'document_type', 'folder_id', 'document_folder', 'form_submission_id', 'form_submission', 'gwg_onboarding_invite_id', 'gwg_onboarding_invite', 'reminder_id', 'client_reminder', 'workflow_item_id', 'workflow_item');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF parent_id
  ON public.document_folder FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('parent_id', 'document_folder');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id
  ON public.document_version FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id, request_id
  ON public.dsgvo_export FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact', 'request_id', 'dsgvo_request');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF result_document_id
  ON public.dsgvo_request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('result_document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF tax_registration_id
  ON public.elster_kontoabfrage FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('tax_registration_id', 'client_tax_registration');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF requested_by, tax_registration_id
  ON public.elster_uebermittlung FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('requested_by', 'staff_user', 'tax_registration_id', 'client_tax_registration');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF uebermittlung_id
  ON public.elster_uebermittlung_ereignis FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('uebermittlung_id', 'elster_uebermittlung');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id, document_version_id
  ON public.fibu_document_reference FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document', 'document_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF request_id, template_id, workflow_item_id
  ON public.form_submission FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('request_id', 'request', 'template_id', 'form_template', 'workflow_item_id', 'workflow_item');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_version_id
  ON public.form_submission_revision_file FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF person_anchor_id
  ON public.gwg_beneficial_owner FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('person_anchor_id', 'gwg_person_anchor');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF predecessor_check_id
  ON public.gwg_check FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('predecessor_check_id', 'gwg_check');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF beneficial_owner_subject_id, document_id, natural_client_subject_id, representative_subject_id
  ON public.gwg_id_document FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('beneficial_owner_subject_id', 'gwg_beneficial_owner', 'document_id', 'document', 'natural_client_subject_id', 'client', 'representative_subject_id', 'gwg_representative');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF gwg_check_id
  ON public.gwg_onboarding_invite FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('gwg_check_id', 'gwg_check');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF natural_client_id
  ON public.gwg_person_anchor FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('natural_client_id', 'client');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF linked_beneficial_owner_id, person_anchor_id
  ON public.gwg_representative FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('linked_beneficial_owner_id', 'gwg_beneficial_owner', 'person_anchor_id', 'gwg_person_anchor');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by, gwg_check_id, structure_version_id
  ON public.gwg_structure_binding FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user', 'gwg_check_id', 'gwg_check', 'structure_version_id', 'mandate_structure_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id, message_id
  ON public.inbound_attachment FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document', 'message_id', 'inbound_message');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF category_id, document_id, storno_of_id, xrechnung_document_id
  ON public.invoice FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('category_id', 'invoice_category', 'document_id', 'document', 'storno_of_id', 'invoice', 'xrechnung_document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF email_template_id
  ON public.invoice_category FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('email_template_id', 'email_template');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF invoice_id
  ON public.invoice_position FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('invoice_id', 'invoice');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF category_id
  ON public.kb_article FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('category_id', 'kb_category');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF article_id, document_id
  ON public.kb_attachment FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('article_id', 'kb_article', 'document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF parent_id
  ON public.kb_category FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('parent_id', 'kb_category');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by, document_id, document_version_id, offboarding_id, structure_version_id
  ON public.mandate_artifact FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user', 'document_id', 'document', 'document_version_id', 'document_version', 'offboarding_id', 'mandate_offboarding', 'structure_version_id', 'mandate_structure_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by
  ON public.mandate_offboarding FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF approved_by
  ON public.mandate_offboarding_document FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('approved_by', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by
  ON public.mandate_structure_version FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF connection_id
  ON public.n8n_callback_receipt FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('connection_id', 'n8n_connection');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF endpoint_id, outbox_id
  ON public.n8n_delivery FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('endpoint_id', 'n8n_webhook_endpoint', 'outbox_id', 'n8n_outbox');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF endpoint_id
  ON public.n8n_event_subscription FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('endpoint_id', 'n8n_webhook_endpoint');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF connection_id
  ON public.n8n_webhook_endpoint FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('connection_id', 'n8n_connection');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id
  ON public.payroll_employer_grant FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF attachment_id
  ON public.payroll_export FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('attachment_id', 'payroll_attachment');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF done_by_staff, forward_to_staff
  ON public.phone_note FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('done_by_staff', 'staff_user', 'forward_to_staff', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF accepted_document_id, batch_id, client_id, decided_by_staff_id, message_id
  ON public.portal_inbox_attachment FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('accepted_document_id', 'document', 'batch_id', 'portal_inbox_upload_batch', 'client_id', 'client', 'decided_by_staff_id', 'staff_user', 'message_id', 'portal_inbox_message');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF client_id, thread_id
  ON public.portal_inbox_message FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('client_id', 'client', 'thread_id', 'portal_inbox_thread');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF client_id, contact_id, thread_id
  ON public.portal_inbox_read FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('client_id', 'client', 'contact_id', 'client_contact', 'thread_id', 'portal_inbox_thread');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF assigned_staff_id, client_id, created_by_contact_id, resolved_by_staff_id
  ON public.portal_inbox_thread FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('assigned_staff_id', 'staff_user', 'client_id', 'client', 'created_by_contact_id', 'client_contact', 'resolved_by_staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF client_id, created_by_contact_id, target_thread_id
  ON public.portal_inbox_upload_batch FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('client_id', 'client', 'created_by_contact_id', 'client_contact', 'target_thread_id', 'portal_inbox_thread');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id, signer_contact_id
  ON public.power_of_attorney FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document', 'signer_contact_id', 'client_contact');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF form_submission_id, linked_gwg_id_document_id, tax_deadline_id, workflow_item_id
  ON public.request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('form_submission_id', 'form_submission', 'linked_gwg_id_document_id', 'gwg_id_document', 'tax_deadline_id', 'tax_deadline', 'workflow_item_id', 'workflow_item');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id
  ON public.request_response FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF form_template_id
  ON public.request_template FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('form_template_id', 'form_template');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id
  ON public.risk_analysis FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF analysis_id, reminder_id, verantwortlich_id
  ON public.risk_marking FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('analysis_id', 'risk_analysis', 'reminder_id', 'client_reminder', 'verantwortlich_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF marking_id
  ON public.risk_research_request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('marking_id', 'risk_marking');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF shelf_document_id
  ON public.risk_research_result FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('shelf_document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id
  ON public.rss_feed FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF snapshot_id
  ON public.sanctions_source_state FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('snapshot_id', 'sanctions_snapshot');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF run_id
  ON public.screening_review FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('run_id', 'screening_run');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF previous_run_id, snapshot_id
  ON public.screening_run FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('previous_run_id', 'screening_run', 'snapshot_id', 'sanctions_snapshot');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF skill_id
  ON public.staff_skill_assignment FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('skill_id', 'staff_skill');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF config_id, request_id
  ON public.tax_deadline FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('config_id', 'tax_schedule_config', 'request_id', 'request');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id
  ON public.tax_filing FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF deadline_id, document_id, filing_id
  ON public.tax_notice FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('deadline_id', 'tax_deadline', 'document_id', 'document', 'filing_id', 'tax_filing');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id, document_version_id
  ON public.tcms_document_reference FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document', 'document_version_id', 'document_version');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id
  ON public.tcms_portal_report FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF invoice_id, staff_id
  ON public.time_entry FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('invoice_id', 'invoice', 'staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id
  ON public.vacation_request FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by, evidence_version_id, poa_id
  ON public.vdb_record FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user', 'evidence_version_id', 'document_version', 'poa_id', 'power_of_attorney');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by
  ON public.workflow_dependency FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF analysis_id, feedback_contact_id, template_id
  ON public.workflow_instance FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('analysis_id', 'risk_analysis', 'feedback_contact_id', 'client_contact', 'template_id', 'workflow_template');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id
  ON public.workflow_instance_member FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF assignee_staff_id, skill_id
  ON public.workflow_item FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('assignee_staff_id', 'staff_user', 'skill_id', 'staff_skill');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF outbox_id
  ON public.workflow_n8n_dispatch FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('outbox_id', 'n8n_outbox');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF skill_id
  ON public.workflow_step FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('skill_id', 'staff_skill');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF default_skill_id
  ON public.workflow_template FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('default_skill_id', 'staff_skill');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF template_id
  ON public.year_end_campaign FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('template_id', 'form_template');
CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF campaign_id, request_id, submission_id
  ON public.year_end_campaign_entry FOR EACH ROW
  EXECUTE FUNCTION app.guard_sichtbare_verweise('campaign_id', 'year_end_campaign', 'request_id', 'request', 'submission_id', 'form_submission');

-- Freigaben und Quellen einer Übergabe entstehen zu Hunderten. Ihre Fassungen prüfen
-- check_offboarding_document_insert und check_mandate_artifact_source_insert je Anweisung,
-- mit den Rechten der Person. Der Fremdschlüssel antwortet erst danach, sonst verriete er,
-- ob es eine verborgene Fassung gibt.
ALTER TABLE public.mandate_offboarding_document
  ALTER CONSTRAINT mandate_offboarding_document_document_version_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.mandate_artifact_source
  ALTER CONSTRAINT mandate_artifact_source_document_version_id_fkey DEFERRABLE INITIALLY DEFERRED;

COMMIT;
