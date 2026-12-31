-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- Mandant, Ansprechpartner, Zuständigkeiten, Stammdaten, Vollmacht, Mandatsstruktur und Übergabe.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100100_mandantengrenze_akte.sql.
BEGIN;

-- client
-- Liest die Vertraulichkeit aus der Zeile: Eine Abfrage von client in der eigenen Policy endet in
-- einer Rekursion, und eine eben angelegte Zeile stünde noch in keiner Liste. Kontakte lesen nur.
DROP POLICY client_isolation ON public.client;
CREATE POLICY client_staff_system ON public.client
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN NOT vertraulich OR id = ANY ((SELECT app.own_client_ids())::uuid[])
      WHEN 'ONLY' THEN id = ANY ((SELECT app.own_client_ids())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN NOT vertraulich OR id = ANY ((SELECT app.own_client_ids())::uuid[])
      WHEN 'ONLY' THEN id = ANY ((SELECT app.own_client_ids())::uuid[])
      ELSE false
    END
  );
CREATE POLICY client_contact_select ON public.client
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND id = (SELECT app.contact_open_client_id())
  );

-- client_contact
-- Kontakte ändern nur die eigene Zeile; welche Spalten, prüft app.guard_client_contact_self_update.
DROP POLICY client_contact_isolation ON public.client_contact;
CREATE POLICY client_contact_staff_system ON public.client_contact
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_contact.client_id)
  );
CREATE POLICY client_contact_contact_select ON public.client_contact
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY client_contact_contact_update ON public.client_contact
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND id = (SELECT app.current_actor_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND id = (SELECT app.current_actor_id())
  );

-- client_responsibility
-- Zuständigkeiten vergibt nur die Leitung. Das weite USING beim Ändern erlaubt Zuständigen die Sperre
-- FOR SHARE vor der GwG-Entscheidung; eine Änderung scheitert an WITH CHECK.
DROP POLICY client_responsibility_isolation ON public.client_responsibility;
CREATE POLICY client_responsibility_staff_system_select ON public.client_responsibility
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  );
CREATE POLICY client_responsibility_admin_insert ON public.client_responsibility
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  );
CREATE POLICY client_responsibility_admin_update ON public.client_responsibility
  FOR UPDATE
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
    AND (SELECT app.client_scope()) = 'ALL'
  );
CREATE POLICY client_responsibility_admin_delete ON public.client_responsibility
  FOR DELETE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  );

-- client_consent
DROP POLICY client_consent_isolation ON public.client_consent;
CREATE POLICY client_consent_staff_system ON public.client_consent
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_consent.client_id)
  );
CREATE POLICY client_consent_contact_select ON public.client_consent
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY client_consent_contact_insert ON public.client_consent
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND signed_by_contact = (SELECT app.current_actor_id())
  );

-- client_custom_field_value
DROP POLICY client_custom_field_value_isolation ON public.client_custom_field_value;
CREATE POLICY client_custom_field_value_staff_system ON public.client_custom_field_value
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_custom_field_value.client_id)
  );

-- client_handover
DROP POLICY client_handover_isolation ON public.client_handover;
CREATE POLICY client_handover_staff_system ON public.client_handover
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_handover.client_id)
  );
CREATE POLICY client_handover_contact_select ON public.client_handover
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- pending_binder
DROP POLICY pending_binder_tenant ON public.pending_binder;
CREATE POLICY pending_binder_staff_system ON public.pending_binder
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = pending_binder.client_id)
  );

-- client_master_change_request
DROP POLICY client_master_change_request_isolation ON public.client_master_change_request;
CREATE POLICY client_master_change_request_staff_system ON public.client_master_change_request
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_master_change_request.client_id)
  );
CREATE POLICY client_master_change_request_contact_select ON public.client_master_change_request
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY client_master_change_request_contact_insert ON public.client_master_change_request
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
    AND status = 'PENDING'
  );

-- client_tax_registration
-- Kontakte nur bei laufendem Mandat, wie im übrigen Portal.
DROP POLICY client_tax_registration_select ON public.client_tax_registration;
CREATE POLICY client_tax_registration_staff_system_select ON public.client_tax_registration
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  );
CREATE POLICY client_tax_registration_contact_select ON public.client_tax_registration
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- client_interaction
-- Die Antwort bleibt beim Mandanten des Kontakts.
DROP POLICY interaction_contact_read ON public.client_interaction;
DROP POLICY interaction_contact_reply ON public.client_interaction;
CREATE POLICY client_interaction_contact_select ON public.client_interaction
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  );
CREATE POLICY client_interaction_contact_update ON public.client_interaction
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

-- client_assistance_case
-- Kontakte löschen nichts.
DROP POLICY assistance_case_access ON public.client_assistance_case;
CREATE POLICY client_assistance_case_staff ON public.client_assistance_case
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.current_actor_type())
      WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.current_actor_type())
      WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_assistance_case.client_id)
  );
CREATE POLICY client_assistance_case_contact_select ON public.client_assistance_case
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY client_assistance_case_contact_insert ON public.client_assistance_case
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY client_assistance_case_contact_update ON public.client_assistance_case
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- client_assistance_output
DROP POLICY assistance_output_scope ON public.client_assistance_output;
CREATE POLICY client_assistance_output_staff ON public.client_assistance_output
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'STAFF'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  );
CREATE POLICY client_assistance_output_contact_select ON public.client_assistance_output
  FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  );
CREATE POLICY client_assistance_output_contact_insert ON public.client_assistance_output
  FOR INSERT
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  );
CREATE POLICY client_assistance_output_contact_update ON public.client_assistance_output
  FOR UPDATE
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision WHERE revision.id = client_assistance_output.revision_id)
  );

-- power_of_attorney
-- Der Signaturlink gilt auch nach dem Ende des Portalzugangs: Es zählt der ausgewählte Unterzeichner,
-- nicht der laufende Zugang. Entwürfe bleiben bei der Kanzlei.
DROP POLICY power_of_attorney_isolation ON public.power_of_attorney;
CREATE POLICY power_of_attorney_staff_system ON public.power_of_attorney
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = power_of_attorney.client_id)
  );
CREATE POLICY power_of_attorney_contact_select ON public.power_of_attorney
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND signer_contact_id = (SELECT app.current_actor_id())
    AND status <> 'DRAFT'
  );
CREATE POLICY power_of_attorney_contact_update ON public.power_of_attorney
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND signer_contact_id = (SELECT app.current_actor_id())
    AND status = 'SENT'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND signer_contact_id = (SELECT app.current_actor_id())
    AND status IN ('SENT', 'SIGNED')
  );

-- vdb_record
DROP POLICY vdb_record_isolation ON public.vdb_record;
CREATE POLICY vdb_record_staff_system ON public.vdb_record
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = vdb_record.client_id)
  );

-- mandate_offboarding
DROP POLICY mandate_offboarding_isolation ON public.mandate_offboarding;
CREATE POLICY mandate_offboarding_staff_system ON public.mandate_offboarding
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = mandate_offboarding.client_id)
  );

-- mandate_offboarding_document
DROP POLICY mandate_offboarding_document_isolation ON public.mandate_offboarding_document;
CREATE POLICY mandate_offboarding_document_staff_system ON public.mandate_offboarding_document
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_offboarding parent WHERE parent.id = mandate_offboarding_document.offboarding_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_offboarding parent WHERE parent.id = mandate_offboarding_document.offboarding_id)
  );

-- mandate_structure_version
DROP POLICY mandate_structure_version_isolation ON public.mandate_structure_version;
CREATE POLICY mandate_structure_version_staff_system ON public.mandate_structure_version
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = mandate_structure_version.client_id)
  );

-- mandate_structure_node
-- Ein Knoten nennt einen zweiten Mandanten beim Namen. Er ist nur sichtbar, wenn die Person auch
-- diesen öffnen darf; Verbindungen folgen beiden Knoten.
DROP POLICY mandate_structure_node_isolation ON public.mandate_structure_node;
CREATE POLICY mandate_structure_node_staff_system ON public.mandate_structure_node
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_structure_version version WHERE version.id = mandate_structure_node.version_id)
    AND (linked_client_id IS NULL OR EXISTS (SELECT 1 FROM public.client linked WHERE linked.id = mandate_structure_node.linked_client_id))
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_structure_version version WHERE version.id = mandate_structure_node.version_id)
    AND (linked_client_id IS NULL OR EXISTS (SELECT 1 FROM public.client linked WHERE linked.id = mandate_structure_node.linked_client_id))
  );

-- mandate_structure_edge
DROP POLICY mandate_structure_edge_isolation ON public.mandate_structure_edge;
CREATE POLICY mandate_structure_edge_staff_system ON public.mandate_structure_edge
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_structure_node source WHERE source.id = mandate_structure_edge.from_node_id AND source.version_id = mandate_structure_edge.version_id)
    AND EXISTS (SELECT 1 FROM public.mandate_structure_node target WHERE target.id = mandate_structure_edge.to_node_id AND target.version_id = mandate_structure_edge.version_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.mandate_structure_node source WHERE source.id = mandate_structure_edge.from_node_id AND source.version_id = mandate_structure_edge.version_id)
    AND EXISTS (SELECT 1 FROM public.mandate_structure_node target WHERE target.id = mandate_structure_edge.to_node_id AND target.version_id = mandate_structure_edge.version_id)
  );

-- mandate_artifact
-- Auch die geänderte Zeile muss der Person offenstehen, sonst ließe sie sich an einen anderen Mandanten hängen.
DROP POLICY mandate_artifact_update ON public.mandate_artifact;
CREATE POLICY mandate_artifact_update ON public.mandate_artifact
  FOR UPDATE
  USING (
    app.mandate_artifact_row_allowed(
      tenant_id, client_id, kind, structure_version_id, requires_payroll_access
    )
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND app.mandate_artifact_row_allowed(
      tenant_id, client_id, kind, structure_version_id, requires_payroll_access
    )
  );

-- magic_link
-- Anmeldelinks gehören zur Anmeldung, nicht zur Akte: nur Leitung und Systemprozesse.
DROP POLICY magic_link_isolation ON public.magic_link;
CREATE POLICY magic_link_admin_system ON public.magic_link
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  );

-- dsgvo_export
-- Auskunftspakete erstellt und lädt nur die Leitung.
DROP POLICY dsgvo_export_isolation ON public.dsgvo_export;
CREATE POLICY dsgvo_export_admin_system ON public.dsgvo_export
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  );

COMMIT;
