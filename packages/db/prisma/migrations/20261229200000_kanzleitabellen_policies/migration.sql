-- ACCESS-TENANT-RLS-001: Tabellen der ganzen Kanzlei.
--
-- Bisher verlangten diese Policies nur die Kanzlei. Kontakte, Prüferkonten und gesperrte
-- Konten lasen und schrieben damit Vorlagen, Wissensartikel und Einstellungslisten, und
-- wer angemeldet war, konnte per SQL ändern, was die Anwendung nur der Leitung erlaubt.
--
-- app.client_scope() genügt als Antwort auf beide Fragen und läuft einmal je Anweisung:
--   IS NOT NULL   aktives Personal der Kanzlei oder ihr Systemprozess
--   = 'ALL'       Leitung (ADMIN, PARTNER) oder Systemprozess
-- Wo nur die Leitung schreibt, kommt die Art des Akteurs hinzu.
--
-- UPDATE: USING lässt alle zu, die lesen dürfen, WITH CHECK nur, wer ändern darf.
-- SELECT … FOR SHARE prüft USING; mit der engen Bedingung dort verlöre es die Sperre
-- ohne Fehler. Eine unerlaubte Änderung scheitert so mit 42501, statt nichts zu treffen.
--
-- Rücknahme: packages/db/prisma/rollback/20261229200000_personal_und_kanzlei.sql.
BEGIN;

-- Vorlagen, Kategorien, Fähigkeiten und Dienstleister pflegt die Leitung (requireAdmin).
DROP POLICY client_custom_field_def_isolation ON public.client_custom_field_def;
CREATE POLICY client_custom_field_def_select ON public.client_custom_field_def FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY client_custom_field_def_insert ON public.client_custom_field_def FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY client_custom_field_def_update ON public.client_custom_field_def FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY client_custom_field_def_delete ON public.client_custom_field_def FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY document_type_isolation ON public.document_type;
CREATE POLICY document_type_select ON public.document_type FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY document_type_insert ON public.document_type FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY document_type_update ON public.document_type FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY document_type_delete ON public.document_type FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY email_template_tenant_isolation ON public.email_template;
CREATE POLICY email_template_select ON public.email_template FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY email_template_insert ON public.email_template FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY email_template_update ON public.email_template FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY email_template_delete ON public.email_template FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY form_field_isolation ON public.form_field;
CREATE POLICY form_field_select ON public.form_field FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.form_template eltern
      WHERE eltern.id = form_field.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY form_field_insert ON public.form_field FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.form_template eltern
      WHERE eltern.id = form_field.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY form_field_update ON public.form_field FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.form_template eltern
      WHERE eltern.id = form_field.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.form_template eltern
      WHERE eltern.id = form_field.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY form_field_delete ON public.form_field FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.form_template eltern
      WHERE eltern.id = form_field.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));

DROP POLICY form_template_isolation ON public.form_template;
CREATE POLICY form_template_select ON public.form_template FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY form_template_insert ON public.form_template FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY form_template_update ON public.form_template FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY form_template_delete ON public.form_template FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY invoice_category_isolation ON public.invoice_category;
CREATE POLICY invoice_category_select ON public.invoice_category FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY invoice_category_insert ON public.invoice_category FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY invoice_category_update ON public.invoice_category FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY invoice_category_delete ON public.invoice_category FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY kb_category_isolation ON public.kb_category;
CREATE POLICY kb_category_select ON public.kb_category FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_category_insert ON public.kb_category FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_category_update ON public.kb_category FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_category_delete ON public.kb_category FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY request_template_isolation ON public.request_template;
CREATE POLICY request_template_select ON public.request_template FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY request_template_insert ON public.request_template FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY request_template_update ON public.request_template FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY request_template_delete ON public.request_template FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY service_provider_isolation ON public.service_provider;
CREATE POLICY service_provider_select ON public.service_provider FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY service_provider_insert ON public.service_provider FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY service_provider_update ON public.service_provider FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY service_provider_delete ON public.service_provider FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY staff_skill_isolation ON public.staff_skill;
CREATE POLICY staff_skill_select ON public.staff_skill FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY staff_skill_insert ON public.staff_skill FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY staff_skill_update ON public.staff_skill FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY staff_skill_delete ON public.staff_skill FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY staff_skill_assignment_isolation ON public.staff_skill_assignment;
CREATE POLICY staff_skill_assignment_select ON public.staff_skill_assignment FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user eltern
      WHERE eltern.id = staff_skill_assignment.staff_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_skill_assignment_insert ON public.staff_skill_assignment FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.staff_user eltern
      WHERE eltern.id = staff_skill_assignment.staff_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_skill_assignment_update ON public.staff_skill_assignment FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user eltern
      WHERE eltern.id = staff_skill_assignment.staff_id AND eltern.tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.staff_user eltern
      WHERE eltern.id = staff_skill_assignment.staff_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_skill_assignment_delete ON public.staff_skill_assignment FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.staff_user eltern
      WHERE eltern.id = staff_skill_assignment.staff_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));

DROP POLICY workflow_step_isolation ON public.workflow_step;
CREATE POLICY workflow_step_select ON public.workflow_step FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.workflow_template eltern
      WHERE eltern.id = workflow_step.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY workflow_step_insert ON public.workflow_step FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.workflow_template eltern
      WHERE eltern.id = workflow_step.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY workflow_step_update ON public.workflow_step FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.workflow_template eltern
      WHERE eltern.id = workflow_step.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.workflow_template eltern
      WHERE eltern.id = workflow_step.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY workflow_step_delete ON public.workflow_step FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.workflow_template eltern
      WHERE eltern.id = workflow_step.template_id AND eltern.tenant_id = (SELECT app.current_tenant_id())));

DROP POLICY workflow_template_isolation ON public.workflow_template;
CREATE POLICY workflow_template_select ON public.workflow_template FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY workflow_template_insert ON public.workflow_template FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY workflow_template_update ON public.workflow_template FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY workflow_template_delete ON public.workflow_template FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Wissensartikel und ihre Anlagen bearbeiten alle, löschen nur die Leitung.
DROP POLICY kb_article_isolation ON public.kb_article;
CREATE POLICY kb_article_select ON public.kb_article FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_article_insert ON public.kb_article FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_article_update ON public.kb_article FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_article_delete ON public.kb_article FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY kb_attachment_isolation ON public.kb_attachment;
CREATE POLICY kb_attachment_select ON public.kb_attachment FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_attachment_insert ON public.kb_attachment FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_attachment_update ON public.kb_attachment FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY kb_attachment_delete ON public.kb_attachment FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Promptvorlagen legen alle an, löschen die Person selbst oder die Leitung.
DROP POLICY risk_prompt_template_isolation ON public.risk_prompt_template;
CREATE POLICY risk_prompt_template_select ON public.risk_prompt_template FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY risk_prompt_template_insert ON public.risk_prompt_template FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND created_by_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY risk_prompt_template_update ON public.risk_prompt_template FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY risk_prompt_template_delete ON public.risk_prompt_template FOR DELETE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (created_by_id = (SELECT app.current_actor_id())
      OR ((SELECT app.client_scope()) = 'ALL' AND (SELECT app.current_actor_type()) = 'STAFF'))
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Kampagnen zum Jahresende: Systemprozesse haben hier weiterhin nichts zu tun.
DROP POLICY campaign_staff ON public.year_end_campaign;
CREATE POLICY year_end_campaign_select ON public.year_end_campaign FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY year_end_campaign_insert ON public.year_end_campaign FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY year_end_campaign_update ON public.year_end_campaign FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY year_end_campaign_delete ON public.year_end_campaign FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Den Stand des Nummernkreises schreibt nur app.invoice_number_allocate().
DROP POLICY invoice_number_seq_isolation ON public.invoice_number_seq;
CREATE POLICY invoice_number_seq_select ON public.invoice_number_seq FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Ziehungen entstehen im Trigger des Protokolls, mit den Rechten der handelnden Person.
ALTER POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Eine Zeile hier löscht später eine Datei. Vormerken darf sie nur, wer einen Upload der
-- Lohnunterlagen verwirft, und der Systemprozess.
DROP POLICY storage_orphan_tenant ON public.storage_orphan;
CREATE POLICY storage_orphan_select ON public.storage_orphan FOR SELECT
  USING (((SELECT app.current_actor_type()) = 'SYSTEM'
      OR (SELECT app.staff_has_permission('PAYROLL_MANAGE')))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY storage_orphan_insert ON public.storage_orphan FOR INSERT
  WITH CHECK (((SELECT app.current_actor_type()) = 'SYSTEM'
      OR (SELECT app.staff_has_permission('PAYROLL_MANAGE')))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY storage_orphan_update ON public.storage_orphan FOR UPDATE
  USING ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Der Nachrichtenbestand gehört allen Kanzleien und hatte bisher keine Policy. Lesen darf
-- jedes Personal; anlegen, was aus einem eigenen aktiven Feed stammt. Ändern und löschen
-- kann nur der Worker als Eigentümer.
ALTER TABLE public.tax_news_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_news_item FORCE ROW LEVEL SECURITY;
CREATE POLICY tax_news_item_select ON public.tax_news_item FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL);
CREATE POLICY tax_news_item_insert ON public.tax_news_item FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND source IN (SELECT feed.url FROM public.rss_feed feed
      WHERE feed.staff_id = (SELECT app.current_actor_id()) AND feed.active));

COMMIT;
