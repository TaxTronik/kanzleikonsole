-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- Dokumente, Fassungen, Ordner, Verweise von fibu und Tax-CMS, Anlagen aus dem E-Mail-Eingang.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100200_mandantengrenze_dokumente.sql.
BEGIN;

-- document
-- Ohne Mandant: Kanzleidokument für alle Mitarbeitenden (ACCESS-INTERNAL-DOCUMENT-001). Die RESTRICTIVE-
-- Policies für Lohn, vertrauliche Analysen, interne vertrauliche Dokumente und Dossiers gelten daneben
-- weiter. Kontakte sehen Freigegebenes, eigene Formularanlagen und eigene Ausgaben des Assistenten.
DROP POLICY document_isolation ON public.document;
CREATE POLICY document_staff_system ON public.document
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) IS NOT NULL
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) IS NOT NULL
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = document.client_id)
    END
  );
CREATE POLICY document_contact_select ON public.document
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (shared_with_client_at IS NOT NULL OR form_submission_id IS NOT NULL OR origin = 'PORTAL_ASSISTANCE')
  );
CREATE POLICY document_contact_insert ON public.document
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (shared_with_client_at IS NOT NULL OR form_submission_id IS NOT NULL OR origin = 'PORTAL_ASSISTANCE')
  );
CREATE POLICY document_contact_update ON public.document
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (form_submission_id IS NOT NULL OR origin = 'PORTAL_ASSISTANCE')
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (form_submission_id IS NOT NULL OR origin = 'PORTAL_ASSISTANCE')
  );

-- document_version
-- Kontakte legen nur eigene Fassungen an; geprüft und abgeschlossen werden sie im Worker.
DROP POLICY document_version_isolation ON public.document_version;
CREATE POLICY document_version_staff_system ON public.document_version
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.document parent WHERE parent.id = document_version.document_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.document parent WHERE parent.id = document_version.document_id)
  );
CREATE POLICY document_version_contact_select ON public.document_version
  FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.document parent WHERE parent.id = document_version.document_id)
  );
CREATE POLICY document_version_contact_insert ON public.document_version
  FOR INSERT
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.document parent WHERE parent.id = document_version.document_id)
    AND created_by_id = (SELECT app.current_actor_id())
  );

-- document_folder
-- Ohne Mandant: interner Bereich der Kanzlei.
DROP POLICY document_folder_isolation ON public.document_folder;
CREATE POLICY document_folder_staff_system ON public.document_folder
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) IS NOT NULL
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) IS NOT NULL
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = document_folder.client_id)
    END
  );

-- fibu_document_reference
DROP POLICY fibu_document_reference_isolation ON public.fibu_document_reference;
CREATE POLICY fibu_document_reference_staff_system ON public.fibu_document_reference
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = fibu_document_reference.client_id)
  );
CREATE POLICY fibu_document_reference_contact_select ON public.fibu_document_reference
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY fibu_document_reference_contact_insert ON public.fibu_document_reference
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
  );

-- tcms_document_reference
DROP POLICY tcms_document_reference_isolation ON public.tcms_document_reference;
CREATE POLICY tcms_document_reference_staff_system ON public.tcms_document_reference
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tcms_document_reference.client_id)
  );
CREATE POLICY tcms_document_reference_contact_select ON public.tcms_document_reference
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY tcms_document_reference_contact_insert ON public.tcms_document_reference
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
  );
CREATE POLICY tcms_document_reference_contact_update ON public.tcms_document_reference
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- tcms_portal_report
-- Meldungen anderer Ansprechpartner sind lesbar, weil ihre offenen Anlagen gesperrt bleiben müssen.
DROP POLICY tcms_portal_report_isolation ON public.tcms_portal_report;
CREATE POLICY tcms_portal_report_staff_system ON public.tcms_portal_report
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tcms_portal_report.client_id)
  );
CREATE POLICY tcms_portal_report_contact_select ON public.tcms_portal_report
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY tcms_portal_report_contact_insert ON public.tcms_portal_report
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  );
CREATE POLICY tcms_portal_report_contact_update ON public.tcms_portal_report
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  );

-- inbound_attachment
-- Wer eine Anlage zuordnet, braucht Zugriff auf den Mandanten.
DROP POLICY inbound_attachment_access ON public.inbound_attachment;
CREATE POLICY inbound_attachment_access ON public.inbound_attachment
  FOR ALL
  USING (
    EXISTS (SELECT 1 FROM public.inbound_message message WHERE message.id = inbound_attachment.message_id)
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.inbound_message message WHERE message.id = inbound_attachment.message_id)
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) IS NOT NULL
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = inbound_attachment.client_id)
    END
  );

-- portal_inbox_attachment
-- Der offene Stapel gehört dem Kontakt; der Mandant muss trotzdem der eigene sein.
DROP POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment;
DROP POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment;
CREATE POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  FOR INSERT
  WITH CHECK (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    AND client_id = (SELECT app.contact_inbox_client_id())
  );
CREATE POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment
  FOR UPDATE
  USING (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
  )
  WITH CHECK (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    AND client_id = (SELECT app.contact_inbox_client_id())
  );

COMMIT;
