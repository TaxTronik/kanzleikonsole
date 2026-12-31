-- Rücknahme von Migration 20261229100300_mandantengrenze_vorgaenge: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- request
DROP POLICY request_staff_system ON public.request;
DROP POLICY request_contact_select ON public.request;
DROP POLICY request_contact_update ON public.request;
CREATE POLICY request_isolation ON public.request
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- request_response
DROP POLICY request_response_staff_system ON public.request_response;
DROP POLICY request_response_contact_select ON public.request_response;
DROP POLICY request_response_contact_insert ON public.request_response;
CREATE POLICY request_response_isolation ON public.request_response
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM request r
  WHERE ((r.id = request_response.request_id) AND (r.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM request r
  WHERE ((r.id = request_response.request_id) AND (r.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- form_submission
DROP POLICY form_submission_staff_system ON public.form_submission;
DROP POLICY form_submission_contact_select ON public.form_submission;
DROP POLICY form_submission_contact_update ON public.form_submission;
CREATE POLICY form_submission_isolation ON public.form_submission
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- form_submission_revision
DROP POLICY form_submission_revision_staff_system_select ON public.form_submission_revision;
DROP POLICY form_submission_revision_contact_select ON public.form_submission_revision;
CREATE POLICY form_revision_read ON public.form_submission_revision
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN (EXISTS ( SELECT 1
       FROM form_submission s
      WHERE ((s.id = form_submission_revision.submission_id) AND (s.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
            CASE ( SELECT app.client_scope() AS client_scope)
                WHEN 'ALL'::text THEN true
                WHEN 'EXCEPT'::text THEN (s.client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
                WHEN 'ONLY'::text THEN (s.client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
                ELSE false
            END)))
    WHEN 'CLIENT_CONTACT'::text THEN (EXISTS ( SELECT 1
       FROM form_submission s
      WHERE ((s.id = form_submission_revision.submission_id) AND (s.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (s.client_id = ( SELECT app.contact_client_id() AS contact_client_id)))))
    ELSE false
END));
CREATE POLICY form_revision_system_read ON public.form_submission_revision
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text)));

-- appointment
DROP POLICY appointment_staff_system ON public.appointment;
DROP POLICY appointment_contact_select ON public.appointment;
CREATE POLICY appointment_contact_select ON public.appointment
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id)) AND (kind = 'CLIENT_MEETING'::appointment_kind)));
CREATE POLICY appointment_isolation ON public.appointment
  AS PERMISSIVE
  FOR ALL
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)));

-- appointment_request
DROP POLICY appointment_request_staff_system ON public.appointment_request;
DROP POLICY appointment_request_contact_select ON public.appointment_request;
DROP POLICY appointment_request_contact_insert ON public.appointment_request;
DROP POLICY appointment_request_contact_update ON public.appointment_request;
CREATE POLICY appointment_request_contact_cancel ON public.appointment_request
  AS PERMISSIVE
  FOR UPDATE
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id)) AND (status = 'PENDING'::appointment_request_status)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id)) AND (status = 'CANCELLED'::appointment_request_status) AND (accepted_slot IS NULL) AND (accepted_appointment_id IS NULL) AND (rejection_reason IS NULL) AND (decided_by_staff IS NULL)));
CREATE POLICY appointment_request_contact_insert ON public.appointment_request
  AS PERMISSIVE
  FOR INSERT
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id)) AND (created_by_contact = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'PENDING'::appointment_request_status) AND (accepted_slot IS NULL) AND (accepted_appointment_id IS NULL) AND (rejection_reason IS NULL) AND (decided_by_staff IS NULL)));
CREATE POLICY appointment_request_contact_select ON public.appointment_request
  AS PERMISSIVE
  FOR SELECT
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id))));
CREATE POLICY appointment_request_isolation ON public.appointment_request
  AS PERMISSIVE
  FOR ALL
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)));

-- client_reminder
DROP POLICY client_reminder_staff_system ON public.client_reminder;
CREATE POLICY client_reminder_tenant ON public.client_reminder
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_reminder_assignee
DROP POLICY client_reminder_assignee_staff_system ON public.client_reminder_assignee;
CREATE POLICY client_reminder_assignee_isolation ON public.client_reminder_assignee
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM client_reminder r
  WHERE ((r.id = client_reminder_assignee.reminder_id) AND (r.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM client_reminder r
  WHERE ((r.id = client_reminder_assignee.reminder_id) AND (r.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- client_reminder_note
DROP POLICY client_reminder_note_staff_system ON public.client_reminder_note;
CREATE POLICY client_reminder_note_tenant ON public.client_reminder_note
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- client_reminder_reference
DROP POLICY client_reminder_reference_staff_system ON public.client_reminder_reference;
CREATE POLICY client_reminder_reference_tenant_isolation ON public.client_reminder_reference
  AS PERMISSIVE
  FOR ALL
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text]))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text]))));

-- phone_note
DROP POLICY phone_note_staff_system ON public.phone_note;
CREATE POLICY phone_note_isolation ON public.phone_note
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- time_entry
DROP POLICY time_entry_staff_system ON public.time_entry;
DROP POLICY time_entry_own_select ON public.time_entry;
CREATE POLICY time_entry_isolation ON public.time_entry
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- workflow_instance
DROP POLICY workflow_instance_staff_system ON public.workflow_instance;
CREATE POLICY workflow_instance_isolation ON public.workflow_instance
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- workflow_instance_member
DROP POLICY workflow_instance_member_staff_system ON public.workflow_instance_member;
CREATE POLICY wf_instance_member_tenant ON public.workflow_instance_member
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM workflow_instance wfi
  WHERE ((wfi.id = workflow_instance_member.instance_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM workflow_instance wfi
  WHERE ((wfi.id = workflow_instance_member.instance_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- workflow_item
DROP POLICY workflow_item_staff_system ON public.workflow_item;
CREATE POLICY workflow_item_isolation ON public.workflow_item
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM workflow_instance i
  WHERE ((i.id = workflow_item.instance_id) AND (i.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM workflow_instance i
  WHERE ((i.id = workflow_item.instance_id) AND (i.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- workflow_item_comment
DROP POLICY workflow_item_comment_staff_system ON public.workflow_item_comment;
CREATE POLICY wf_item_comment_tenant ON public.workflow_item_comment
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM (workflow_item wi
     JOIN workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_item_comment.item_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (workflow_item wi
     JOIN workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_item_comment.item_id) AND (wfi.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- workflow_dependency
DROP POLICY workflow_dependency_staff_system_select ON public.workflow_dependency;
DROP POLICY workflow_dependency_staff_system_insert ON public.workflow_dependency;
DROP POLICY workflow_dependency_staff_system_update ON public.workflow_dependency;
DROP POLICY workflow_dependency_staff_system_delete ON public.workflow_dependency;
CREATE POLICY workflow_dependency_isolation ON public.workflow_dependency
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

COMMIT;
