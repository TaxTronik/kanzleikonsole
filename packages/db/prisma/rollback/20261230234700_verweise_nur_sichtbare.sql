-- Rücknahme von 20261230234700_verweise_nur_sichtbare: Verweise auf verborgene Vorgänge sind
-- danach wieder möglich und verraten, ob es sie gibt.
-- Die neuen Funktionen bleiben: Mit ihnen gingen auch die Rechte verloren, die spätere
-- Migrationen darauf vergeben. Ohne Policy und Trigger ruft sie niemand auf.
BEGIN;

DROP TRIGGER _verweis_sichtbar ON public.absence;
DROP TRIGGER _verweis_sichtbar ON public.appointment;
DROP TRIGGER _verweis_sichtbar ON public.appointment_request;
DROP TRIGGER _verweis_sichtbar ON public.bwa_plan;
DROP TRIGGER _verweis_sichtbar ON public.client_assistance_case;
DROP TRIGGER _verweis_sichtbar ON public.client_assistance_output;
DROP TRIGGER _verweis_sichtbar ON public.client_assistance_revision;
DROP TRIGGER _verweis_sichtbar ON public.client_custom_field_value;
DROP TRIGGER _verweis_sichtbar ON public.client_handover;
DROP TRIGGER _verweis_sichtbar ON public.client_interaction;
DROP TRIGGER _verweis_sichtbar ON public.client_master_change_request;
DROP TRIGGER _verweis_sichtbar ON public.client_reminder;
DROP TRIGGER _verweis_sichtbar ON public.client_reminder_assignee;
DROP TRIGGER _verweis_sichtbar ON public.client_responsibility;
DROP TRIGGER _verweis_sichtbar ON public.document;
DROP TRIGGER _verweis_sichtbar ON public.document_folder;
DROP TRIGGER _verweis_sichtbar ON public.document_version;
DROP TRIGGER _verweis_sichtbar ON public.dsgvo_export;
DROP TRIGGER _verweis_sichtbar ON public.dsgvo_request;
DROP TRIGGER _verweis_sichtbar ON public.elster_kontoabfrage;
DROP TRIGGER _verweis_sichtbar ON public.elster_uebermittlung;
DROP TRIGGER _verweis_sichtbar ON public.elster_uebermittlung_ereignis;
DROP TRIGGER _verweis_sichtbar ON public.fibu_document_reference;
DROP TRIGGER _verweis_sichtbar ON public.form_submission;
DROP TRIGGER _verweis_sichtbar ON public.form_submission_revision_file;
DROP TRIGGER _verweis_sichtbar ON public.gwg_beneficial_owner;
DROP TRIGGER _verweis_sichtbar ON public.gwg_check;
DROP TRIGGER _verweis_sichtbar ON public.gwg_id_document;
DROP TRIGGER _verweis_sichtbar ON public.gwg_onboarding_invite;
DROP TRIGGER _verweis_sichtbar ON public.gwg_person_anchor;
DROP TRIGGER _verweis_sichtbar ON public.gwg_representative;
DROP TRIGGER _verweis_sichtbar ON public.gwg_structure_binding;
DROP TRIGGER _verweis_sichtbar ON public.inbound_attachment;
DROP TRIGGER _verweis_sichtbar ON public.invoice;
DROP TRIGGER _verweis_sichtbar ON public.invoice_category;
DROP TRIGGER _verweis_sichtbar ON public.invoice_position;
DROP TRIGGER _verweis_sichtbar ON public.kb_article;
DROP TRIGGER _verweis_sichtbar ON public.kb_attachment;
DROP TRIGGER _verweis_sichtbar ON public.kb_category;
DROP TRIGGER _verweis_sichtbar ON public.mandate_artifact;
DROP TRIGGER _verweis_sichtbar ON public.mandate_offboarding;
DROP TRIGGER _verweis_sichtbar ON public.mandate_offboarding_document;
DROP TRIGGER _verweis_sichtbar ON public.mandate_structure_version;
DROP TRIGGER _verweis_sichtbar ON public.n8n_callback_receipt;
DROP TRIGGER _verweis_sichtbar ON public.n8n_delivery;
DROP TRIGGER _verweis_sichtbar ON public.n8n_event_subscription;
DROP TRIGGER _verweis_sichtbar ON public.n8n_webhook_endpoint;
DROP TRIGGER _verweis_sichtbar ON public.payroll_employer_grant;
DROP TRIGGER _verweis_sichtbar ON public.payroll_export;
DROP TRIGGER _verweis_sichtbar ON public.phone_note;
DROP TRIGGER _verweis_sichtbar ON public.portal_inbox_attachment;
DROP TRIGGER _verweis_sichtbar ON public.portal_inbox_message;
DROP TRIGGER _verweis_sichtbar ON public.portal_inbox_read;
DROP TRIGGER _verweis_sichtbar ON public.portal_inbox_thread;
DROP TRIGGER _verweis_sichtbar ON public.portal_inbox_upload_batch;
DROP TRIGGER _verweis_sichtbar ON public.power_of_attorney;
DROP TRIGGER _verweis_sichtbar ON public.request;
DROP TRIGGER _verweis_sichtbar ON public.request_response;
DROP TRIGGER _verweis_sichtbar ON public.request_template;
DROP TRIGGER _verweis_sichtbar ON public.risk_analysis;
DROP TRIGGER _verweis_sichtbar ON public.risk_marking;
DROP TRIGGER _verweis_sichtbar ON public.risk_research_request;
DROP TRIGGER _verweis_sichtbar ON public.risk_research_result;
DROP TRIGGER _verweis_sichtbar ON public.rss_feed;
DROP TRIGGER _verweis_sichtbar ON public.sanctions_source_state;
DROP TRIGGER _verweis_sichtbar ON public.screening_review;
DROP TRIGGER _verweis_sichtbar ON public.screening_run;
DROP TRIGGER _verweis_sichtbar ON public.staff_skill_assignment;
DROP TRIGGER _verweis_sichtbar ON public.tax_deadline;
DROP TRIGGER _verweis_sichtbar ON public.tax_filing;
DROP TRIGGER _verweis_sichtbar ON public.tax_notice;
DROP TRIGGER _verweis_sichtbar ON public.tcms_document_reference;
DROP TRIGGER _verweis_sichtbar ON public.tcms_portal_report;
DROP TRIGGER _verweis_sichtbar ON public.time_entry;
DROP TRIGGER _verweis_sichtbar ON public.vacation_request;
DROP TRIGGER _verweis_sichtbar ON public.vdb_record;
DROP TRIGGER _verweis_sichtbar ON public.workflow_dependency;
DROP TRIGGER _verweis_sichtbar ON public.workflow_instance;
DROP TRIGGER _verweis_sichtbar ON public.workflow_instance_member;
DROP TRIGGER _verweis_sichtbar ON public.workflow_item;
DROP TRIGGER _verweis_sichtbar ON public.workflow_n8n_dispatch;
DROP TRIGGER _verweis_sichtbar ON public.workflow_step;
DROP TRIGGER _verweis_sichtbar ON public.workflow_template;
DROP TRIGGER _verweis_sichtbar ON public.year_end_campaign;
DROP TRIGGER _verweis_sichtbar ON public.year_end_campaign_entry;

ALTER TABLE public.mandate_offboarding_document
  ALTER CONSTRAINT mandate_offboarding_document_document_version_id_fkey NOT DEFERRABLE;
ALTER TABLE public.mandate_artifact_source
  ALTER CONSTRAINT mandate_artifact_source_document_version_id_fkey NOT DEFERRABLE;

COMMIT;
