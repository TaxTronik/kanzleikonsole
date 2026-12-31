-- Rücknahme von Migration 20261229100100_mandantengrenze_akte: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- client
DROP POLICY client_staff_system ON public.client;
DROP POLICY client_contact_select ON public.client;
CREATE POLICY client_isolation ON public.client
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_contact
DROP POLICY client_contact_staff_system ON public.client_contact;
DROP POLICY client_contact_contact_select ON public.client_contact;
DROP POLICY client_contact_contact_update ON public.client_contact;
CREATE POLICY client_contact_isolation ON public.client_contact
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_responsibility
DROP POLICY client_responsibility_staff_system_select ON public.client_responsibility;
DROP POLICY client_responsibility_admin_insert ON public.client_responsibility;
DROP POLICY client_responsibility_admin_update ON public.client_responsibility;
DROP POLICY client_responsibility_admin_delete ON public.client_responsibility;
CREATE POLICY client_responsibility_isolation ON public.client_responsibility
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_consent
DROP POLICY client_consent_staff_system ON public.client_consent;
DROP POLICY client_consent_contact_select ON public.client_consent;
DROP POLICY client_consent_contact_insert ON public.client_consent;
CREATE POLICY client_consent_isolation ON public.client_consent
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_custom_field_value
DROP POLICY client_custom_field_value_staff_system ON public.client_custom_field_value;
CREATE POLICY client_custom_field_value_isolation ON public.client_custom_field_value
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_handover
DROP POLICY client_handover_staff_system ON public.client_handover;
DROP POLICY client_handover_contact_select ON public.client_handover;
CREATE POLICY client_handover_isolation ON public.client_handover
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- pending_binder
DROP POLICY pending_binder_staff_system ON public.pending_binder;
CREATE POLICY pending_binder_tenant ON public.pending_binder
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_master_change_request
DROP POLICY client_master_change_request_staff_system ON public.client_master_change_request;
DROP POLICY client_master_change_request_contact_select ON public.client_master_change_request;
DROP POLICY client_master_change_request_contact_insert ON public.client_master_change_request;
CREATE POLICY client_master_change_request_isolation ON public.client_master_change_request
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_tax_registration
DROP POLICY client_tax_registration_staff_system_select ON public.client_tax_registration;
DROP POLICY client_tax_registration_contact_select ON public.client_tax_registration;
CREATE POLICY client_tax_registration_select ON public.client_tax_registration
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'CLIENT_CONTACT'::text THEN (client_id = ( SELECT app.contact_client_id() AS contact_client_id))
    ELSE
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END
END));

-- client_interaction
DROP POLICY client_interaction_contact_select ON public.client_interaction;
DROP POLICY client_interaction_contact_update ON public.client_interaction;
CREATE POLICY interaction_contact_read ON public.client_interaction
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id))));
CREATE POLICY interaction_contact_reply ON public.client_interaction
  AS PERMISSIVE
  FOR UPDATE
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id))));

-- client_assistance_case
DROP POLICY client_assistance_case_staff ON public.client_assistance_case;
DROP POLICY client_assistance_case_contact_select ON public.client_assistance_case;
DROP POLICY client_assistance_case_contact_insert ON public.client_assistance_case;
DROP POLICY client_assistance_case_contact_update ON public.client_assistance_case;
CREATE POLICY assistance_case_access ON public.client_assistance_case
  AS PERMISSIVE
  FOR ALL
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END
    WHEN 'CLIENT_CONTACT'::text THEN (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id))
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN (
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM client existing
      WHERE (existing.id = client_assistance_case.client_id))))
    WHEN 'CLIENT_CONTACT'::text THEN (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id))
    ELSE false
END));

-- client_assistance_output
DROP POLICY client_assistance_output_staff ON public.client_assistance_output;
DROP POLICY client_assistance_output_contact_select ON public.client_assistance_output;
DROP POLICY client_assistance_output_contact_insert ON public.client_assistance_output;
DROP POLICY client_assistance_output_contact_update ON public.client_assistance_output;
CREATE POLICY assistance_output_scope ON public.client_assistance_output
  AS PERMISSIVE
  FOR ALL
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))));

-- power_of_attorney
DROP POLICY power_of_attorney_staff_system ON public.power_of_attorney;
-- Seit 20261231220300_vollmacht_ohne_kontaktzugriff gibt es diese beiden nicht mehr.
DROP POLICY IF EXISTS power_of_attorney_contact_select ON public.power_of_attorney;
DROP POLICY IF EXISTS power_of_attorney_contact_update ON public.power_of_attorney;
CREATE POLICY power_of_attorney_isolation ON public.power_of_attorney
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- vdb_record
DROP POLICY vdb_record_staff_system ON public.vdb_record;
CREATE POLICY vdb_record_isolation ON public.vdb_record
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_offboarding
DROP POLICY mandate_offboarding_staff_system ON public.mandate_offboarding;
CREATE POLICY mandate_offboarding_isolation ON public.mandate_offboarding
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_offboarding_document
DROP POLICY mandate_offboarding_document_staff_system ON public.mandate_offboarding_document;
CREATE POLICY mandate_offboarding_document_isolation ON public.mandate_offboarding_document
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_structure_version
DROP POLICY mandate_structure_version_staff_system ON public.mandate_structure_version;
CREATE POLICY mandate_structure_version_isolation ON public.mandate_structure_version
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_structure_node
DROP POLICY mandate_structure_node_staff_system ON public.mandate_structure_node;
CREATE POLICY mandate_structure_node_isolation ON public.mandate_structure_node
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_structure_edge
DROP POLICY mandate_structure_edge_staff_system ON public.mandate_structure_edge;
CREATE POLICY mandate_structure_edge_isolation ON public.mandate_structure_edge
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- mandate_artifact
DROP POLICY mandate_artifact_update ON public.mandate_artifact;
CREATE POLICY mandate_artifact_update ON public.mandate_artifact
  AS PERMISSIVE
  FOR UPDATE
  USING (app.mandate_artifact_row_allowed(tenant_id, client_id, kind, structure_version_id, requires_payroll_access))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- magic_link
DROP POLICY magic_link_admin_system ON public.magic_link;
CREATE POLICY magic_link_isolation ON public.magic_link
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- dsgvo_export
DROP POLICY dsgvo_export_admin_system ON public.dsgvo_export;
CREATE POLICY dsgvo_export_isolation ON public.dsgvo_export
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

COMMIT;
