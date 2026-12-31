-- Rücknahme der Migrationen 20261229200000 bis 20261229200400: stellt Policies, Trigger
-- und Funktionen für Personal, Kanzlei, Einstellungen und Protokoll auf den Stand davor.
-- Daten bleiben unberührt. Danach prüft diese Regeln wieder allein die Anwendung.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

DROP TRIGGER staff_user_column_guard ON public.staff_user;
DROP TRIGGER tenant_setting_key_guard ON public.tenant_setting;

DROP POLICY absence_delete ON public.absence;
DROP POLICY absence_insert ON public.absence;
DROP POLICY absence_select ON public.absence;
DROP POLICY absence_update ON public.absence;
CREATE POLICY absence_isolation ON public.absence
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY audit_anchor_select ON public.audit_anchor;
CREATE POLICY audit_anchor_isolation ON public.audit_anchor
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY audit_archive_select ON public.audit_archive;
CREATE POLICY audit_archive_isolation ON public.audit_archive
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY audit_log_isolation ON public.audit_log;
CREATE POLICY audit_log_isolation ON public.audit_log
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY audit_seal_isolation ON public.audit_seal;
CREATE POLICY audit_seal_isolation ON public.audit_seal
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY audit_verify_checkpoint_select ON public.audit_verify_checkpoint;
CREATE POLICY audit_verify_checkpoint_isolation ON public.audit_verify_checkpoint
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY backup_record_select ON public.backup_record;
CREATE POLICY backup_record_isolation ON public.backup_record
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY client_custom_field_def_delete ON public.client_custom_field_def;
DROP POLICY client_custom_field_def_insert ON public.client_custom_field_def;
DROP POLICY client_custom_field_def_select ON public.client_custom_field_def;
DROP POLICY client_custom_field_def_update ON public.client_custom_field_def;
CREATE POLICY client_custom_field_def_isolation ON public.client_custom_field_def
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY document_type_delete ON public.document_type;
DROP POLICY document_type_insert ON public.document_type;
DROP POLICY document_type_select ON public.document_type;
DROP POLICY document_type_update ON public.document_type;
CREATE POLICY document_type_isolation ON public.document_type
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY dsgvo_request_insert ON public.dsgvo_request;
DROP POLICY dsgvo_request_select ON public.dsgvo_request;
DROP POLICY dsgvo_request_update ON public.dsgvo_request;
CREATE POLICY dsgvo_request_isolation ON public.dsgvo_request
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY email_template_delete ON public.email_template;
DROP POLICY email_template_insert ON public.email_template;
DROP POLICY email_template_select ON public.email_template;
DROP POLICY email_template_update ON public.email_template;
CREATE POLICY email_template_tenant_isolation ON public.email_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY form_field_delete ON public.form_field;
DROP POLICY form_field_insert ON public.form_field;
DROP POLICY form_field_select ON public.form_field;
DROP POLICY form_field_update ON public.form_field;
CREATE POLICY form_field_isolation ON public.form_field
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.form_template t
  WHERE ((t.id = form_field.template_id) AND (t.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.form_template t
  WHERE ((t.id = form_field.template_id) AND (t.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

DROP POLICY form_template_delete ON public.form_template;
DROP POLICY form_template_insert ON public.form_template;
DROP POLICY form_template_select ON public.form_template;
DROP POLICY form_template_update ON public.form_template;
CREATE POLICY form_template_isolation ON public.form_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY invoice_category_delete ON public.invoice_category;
DROP POLICY invoice_category_insert ON public.invoice_category;
DROP POLICY invoice_category_select ON public.invoice_category;
DROP POLICY invoice_category_update ON public.invoice_category;
CREATE POLICY invoice_category_isolation ON public.invoice_category
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY invoice_number_seq_select ON public.invoice_number_seq;
CREATE POLICY invoice_number_seq_isolation ON public.invoice_number_seq
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY kb_article_delete ON public.kb_article;
DROP POLICY kb_article_insert ON public.kb_article;
DROP POLICY kb_article_select ON public.kb_article;
DROP POLICY kb_article_update ON public.kb_article;
CREATE POLICY kb_article_isolation ON public.kb_article
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY kb_attachment_delete ON public.kb_attachment;
DROP POLICY kb_attachment_insert ON public.kb_attachment;
DROP POLICY kb_attachment_select ON public.kb_attachment;
DROP POLICY kb_attachment_update ON public.kb_attachment;
CREATE POLICY kb_attachment_isolation ON public.kb_attachment
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY kb_category_delete ON public.kb_category;
DROP POLICY kb_category_insert ON public.kb_category;
DROP POLICY kb_category_select ON public.kb_category;
DROP POLICY kb_category_update ON public.kb_category;
CREATE POLICY kb_category_isolation ON public.kb_category
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY n8n_callback_receipt_insert ON public.n8n_callback_receipt;
DROP POLICY n8n_callback_receipt_select ON public.n8n_callback_receipt;
DROP POLICY n8n_callback_receipt_update ON public.n8n_callback_receipt;
CREATE POLICY n8n_callback_receipt_isolation ON public.n8n_callback_receipt
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY n8n_connection_isolation ON public.n8n_connection;
CREATE POLICY n8n_connection_isolation ON public.n8n_connection
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY n8n_delivery_isolation ON public.n8n_delivery;
CREATE POLICY n8n_delivery_isolation ON public.n8n_delivery
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY n8n_event_subscription_isolation ON public.n8n_event_subscription;
CREATE POLICY n8n_event_subscription_isolation ON public.n8n_event_subscription
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY n8n_outbox_isolation ON public.n8n_outbox;
CREATE POLICY n8n_outbox_isolation ON public.n8n_outbox
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) OR (tenant_id IS NULL)));

DROP POLICY n8n_webhook_endpoint_isolation ON public.n8n_webhook_endpoint;
CREATE POLICY n8n_webhook_endpoint_isolation ON public.n8n_webhook_endpoint
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY request_template_delete ON public.request_template;
DROP POLICY request_template_insert ON public.request_template;
DROP POLICY request_template_select ON public.request_template;
DROP POLICY request_template_update ON public.request_template;
CREATE POLICY request_template_isolation ON public.request_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung;
CREATE POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY risk_prompt_template_delete ON public.risk_prompt_template;
DROP POLICY risk_prompt_template_insert ON public.risk_prompt_template;
DROP POLICY risk_prompt_template_select ON public.risk_prompt_template;
DROP POLICY risk_prompt_template_update ON public.risk_prompt_template;
CREATE POLICY risk_prompt_template_isolation ON public.risk_prompt_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY rss_feed_delete ON public.rss_feed;
DROP POLICY rss_feed_insert ON public.rss_feed;
DROP POLICY rss_feed_select ON public.rss_feed;
DROP POLICY rss_feed_update ON public.rss_feed;
CREATE POLICY rss_feed_isolation ON public.rss_feed
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY service_provider_delete ON public.service_provider;
DROP POLICY service_provider_insert ON public.service_provider;
DROP POLICY service_provider_select ON public.service_provider;
DROP POLICY service_provider_update ON public.service_provider;
CREATE POLICY service_provider_isolation ON public.service_provider
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY staff_bookmark_isolation ON public.staff_bookmark;
CREATE POLICY staff_bookmark_isolation ON public.staff_bookmark
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY staff_note_isolation ON public.staff_note;
CREATE POLICY staff_note_isolation ON public.staff_note
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY staff_permission_delete ON public.staff_permission;
DROP POLICY staff_permission_insert ON public.staff_permission;
DROP POLICY staff_permission_select ON public.staff_permission;
DROP POLICY staff_permission_update ON public.staff_permission;
CREATE POLICY staff_permission_isolation ON public.staff_permission
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_permission.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

DROP POLICY staff_role_delete ON public.staff_role;
DROP POLICY staff_role_insert ON public.staff_role;
DROP POLICY staff_role_select ON public.staff_role;
DROP POLICY staff_role_update ON public.staff_role;
CREATE POLICY staff_role_isolation ON public.staff_role
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_role.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_role.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

DROP POLICY staff_skill_delete ON public.staff_skill;
DROP POLICY staff_skill_insert ON public.staff_skill;
DROP POLICY staff_skill_select ON public.staff_skill;
DROP POLICY staff_skill_update ON public.staff_skill;
CREATE POLICY staff_skill_isolation ON public.staff_skill
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY staff_skill_assignment_delete ON public.staff_skill_assignment;
DROP POLICY staff_skill_assignment_insert ON public.staff_skill_assignment;
DROP POLICY staff_skill_assignment_select ON public.staff_skill_assignment;
DROP POLICY staff_skill_assignment_update ON public.staff_skill_assignment;
CREATE POLICY staff_skill_assignment_isolation ON public.staff_skill_assignment
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = staff_skill_assignment.staff_id) AND (s.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = staff_skill_assignment.staff_id) AND (s.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

DROP POLICY staff_user_insert ON public.staff_user;
DROP POLICY staff_user_select ON public.staff_user;
DROP POLICY staff_user_update ON public.staff_user;
CREATE POLICY staff_user_isolation ON public.staff_user
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY storage_orphan_insert ON public.storage_orphan;
DROP POLICY storage_orphan_select ON public.storage_orphan;
DROP POLICY storage_orphan_update ON public.storage_orphan;
CREATE POLICY storage_orphan_tenant ON public.storage_orphan
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));

DROP POLICY tax_news_item_insert ON public.tax_news_item;
DROP POLICY tax_news_item_select ON public.tax_news_item;

DROP POLICY tenant_setting_delete ON public.tenant_setting;
DROP POLICY tenant_setting_insert ON public.tenant_setting;
DROP POLICY tenant_setting_select ON public.tenant_setting;
DROP POLICY tenant_setting_update ON public.tenant_setting;
CREATE POLICY tenant_setting_isolation ON public.tenant_setting
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY vacation_request_insert ON public.vacation_request;
DROP POLICY vacation_request_select ON public.vacation_request;
DROP POLICY vacation_request_update ON public.vacation_request;
CREATE POLICY vacation_request_isolation ON public.vacation_request
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY workflow_step_delete ON public.workflow_step;
DROP POLICY workflow_step_insert ON public.workflow_step;
DROP POLICY workflow_step_select ON public.workflow_step;
DROP POLICY workflow_step_update ON public.workflow_step;
CREATE POLICY workflow_step_isolation ON public.workflow_step
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM public.workflow_template t
  WHERE ((t.id = workflow_step.template_id) AND (t.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workflow_template t
  WHERE ((t.id = workflow_step.template_id) AND (t.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

DROP POLICY workflow_template_delete ON public.workflow_template;
DROP POLICY workflow_template_insert ON public.workflow_template;
DROP POLICY workflow_template_select ON public.workflow_template;
DROP POLICY workflow_template_update ON public.workflow_template;
CREATE POLICY workflow_template_isolation ON public.workflow_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

DROP POLICY year_end_campaign_delete ON public.year_end_campaign;
DROP POLICY year_end_campaign_insert ON public.year_end_campaign;
DROP POLICY year_end_campaign_select ON public.year_end_campaign;
DROP POLICY year_end_campaign_update ON public.year_end_campaign;
CREATE POLICY campaign_staff ON public.year_end_campaign
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN ( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active)
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN ( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active)
    ELSE false
END));

ALTER TABLE public.tax_news_item NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.tax_news_item DISABLE ROW LEVEL SECURITY;

DROP FUNCTION app.staff_guard_account_columns();
DROP FUNCTION app.guard_tenant_setting_key();
DROP FUNCTION app.staff_is_admin();

COMMIT;
