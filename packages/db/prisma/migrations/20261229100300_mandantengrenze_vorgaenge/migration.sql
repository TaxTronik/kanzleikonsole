-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- Anforderungen, Formulare, Termine, Wiedervorlagen, Telefonnotizen, Zeiten und Workflows.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100300_mandantengrenze_vorgaenge.sql.
BEGIN;

-- request
DROP POLICY request_isolation ON public.request;
CREATE POLICY request_staff_system ON public.request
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = request.client_id)
  );
CREATE POLICY request_contact_select ON public.request
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY request_contact_update ON public.request
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- request_response
DROP POLICY request_response_isolation ON public.request_response;
CREATE POLICY request_response_staff_system ON public.request_response
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.request parent WHERE parent.id = request_response.request_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.request parent WHERE parent.id = request_response.request_id)
  );
CREATE POLICY request_response_contact_select ON public.request_response
  FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.request parent WHERE parent.id = request_response.request_id)
  );
CREATE POLICY request_response_contact_insert ON public.request_response
  FOR INSERT
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.request parent WHERE parent.id = request_response.request_id)
    AND author_type = 'CLIENT_CONTACT'
    AND author_id = (SELECT app.current_actor_id())
  );

-- form_submission
DROP POLICY form_submission_isolation ON public.form_submission;
CREATE POLICY form_submission_staff_system ON public.form_submission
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = form_submission.client_id)
  );
CREATE POLICY form_submission_contact_select ON public.form_submission
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY form_submission_contact_update ON public.form_submission
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- form_submission_revision
-- Lesen folgt dem Formular; Kontakte nur bei laufendem Mandat.
DROP POLICY form_revision_read ON public.form_submission_revision;
DROP POLICY form_revision_system_read ON public.form_submission_revision;
CREATE POLICY form_submission_revision_staff_system_select ON public.form_submission_revision
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.form_submission submission WHERE submission.id = form_submission_revision.submission_id)
  );
CREATE POLICY form_submission_revision_contact_select ON public.form_submission_revision
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.form_submission submission WHERE submission.id = form_submission_revision.submission_id)
  );

-- appointment
-- Ohne Mandant: interner Termin, für alle Mitarbeitenden.
DROP POLICY appointment_contact_select ON public.appointment;
DROP POLICY appointment_isolation ON public.appointment;
CREATE POLICY appointment_staff_system ON public.appointment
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
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = appointment.client_id)
    END
  );
CREATE POLICY appointment_contact_select ON public.appointment
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND kind = 'CLIENT_MEETING'
  );

-- appointment_request
-- Kontakte fragen an und ziehen eine offene Anfrage zurück; entscheiden kann nur die Kanzlei.
DROP POLICY appointment_request_contact_cancel ON public.appointment_request;
DROP POLICY appointment_request_contact_insert ON public.appointment_request;
DROP POLICY appointment_request_contact_select ON public.appointment_request;
DROP POLICY appointment_request_isolation ON public.appointment_request;
CREATE POLICY appointment_request_staff_system ON public.appointment_request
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = appointment_request.client_id)
  );
CREATE POLICY appointment_request_contact_select ON public.appointment_request
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY appointment_request_contact_insert ON public.appointment_request
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_contact = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND accepted_slot IS NULL
    AND accepted_appointment_id IS NULL
    AND rejection_reason IS NULL
    AND decided_by_staff IS NULL
  );
CREATE POLICY appointment_request_contact_update ON public.appointment_request
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status = 'PENDING'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status = 'CANCELLED'
    AND accepted_slot IS NULL
    AND accepted_appointment_id IS NULL
    AND rejection_reason IS NULL
    AND decided_by_staff IS NULL
  );

-- client_reminder
-- Ohne Mandant: interne Aufgabe, nur für Anlegende, Zugewiesene und Leitung (REMINDER-TICKET-001). Die
-- Zuweisungen liefert eine Funktion, weil deren Policy ihrerseits die Aufgabe liest.
DROP POLICY client_reminder_tenant ON public.client_reminder;
CREATE POLICY client_reminder_staff_system ON public.client_reminder
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
        OR ((SELECT app.client_scope()) IS NOT NULL
          AND (created_by_staff = (SELECT app.current_actor_id())
            OR id = ANY ((SELECT app.own_internal_reminder_ids())::uuid[])))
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
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
        OR ((SELECT app.client_scope()) IS NOT NULL
          AND (created_by_staff = (SELECT app.current_actor_id())
            OR id = ANY ((SELECT app.own_internal_reminder_ids())::uuid[])))
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_reminder.client_id)
    END
  );

-- client_reminder_assignee
DROP POLICY client_reminder_assignee_isolation ON public.client_reminder_assignee;
CREATE POLICY client_reminder_assignee_staff_system ON public.client_reminder_assignee
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder parent WHERE parent.id = client_reminder_assignee.reminder_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder parent WHERE parent.id = client_reminder_assignee.reminder_id)
  );

-- client_reminder_note
DROP POLICY client_reminder_note_tenant ON public.client_reminder_note;
CREATE POLICY client_reminder_note_staff_system ON public.client_reminder_note
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder parent WHERE parent.id = client_reminder_note.reminder_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder parent WHERE parent.id = client_reminder_note.reminder_id)
  );

-- client_reminder_reference
-- Verknüpft zwei Aufgaben; beide müssen der Person offenstehen.
DROP POLICY client_reminder_reference_tenant_isolation ON public.client_reminder_reference;
CREATE POLICY client_reminder_reference_staff_system ON public.client_reminder_reference
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder source WHERE source.id = client_reminder_reference.source_reminder_id)
    AND EXISTS (SELECT 1 FROM public.client_reminder target WHERE target.id = client_reminder_reference.target_reminder_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.client_reminder source WHERE source.id = client_reminder_reference.source_reminder_id)
    AND EXISTS (SELECT 1 FROM public.client_reminder target WHERE target.id = client_reminder_reference.target_reminder_id)
  );

-- phone_note
-- Ohne Mandant: Anruf ohne Zuordnung, für alle Mitarbeitenden.
DROP POLICY phone_note_isolation ON public.phone_note;
CREATE POLICY phone_note_staff_system ON public.phone_note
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
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = phone_note.client_id)
    END
  );

-- time_entry
-- Ohne Mandant: interne Zeit, nur für die Person selbst und die Leitung. Eigene Zeiten bleiben lesbar,
-- wenn der Zugriff auf den Mandanten entfällt; einen laufenden Eintrag beendet dann app.time_entry_stop_own().
DROP POLICY time_entry_isolation ON public.time_entry;
CREATE POLICY time_entry_staff_system ON public.time_entry
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
        OR ((SELECT app.client_scope()) IS NOT NULL AND staff_id = (SELECT app.current_actor_id()))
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
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
        OR ((SELECT app.client_scope()) IS NOT NULL AND staff_id = (SELECT app.current_actor_id()))
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = time_entry.client_id)
    END
  );
CREATE POLICY time_entry_own_select ON public.time_entry
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
  );

-- workflow_instance
DROP POLICY workflow_instance_isolation ON public.workflow_instance;
CREATE POLICY workflow_instance_staff_system ON public.workflow_instance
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
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = workflow_instance.client_id)
  );

-- workflow_instance_member
DROP POLICY wf_instance_member_tenant ON public.workflow_instance_member;
CREATE POLICY workflow_instance_member_staff_system ON public.workflow_instance_member
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_instance parent WHERE parent.id = workflow_instance_member.instance_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_instance parent WHERE parent.id = workflow_instance_member.instance_id)
  );

-- workflow_item
DROP POLICY workflow_item_isolation ON public.workflow_item;
CREATE POLICY workflow_item_staff_system ON public.workflow_item
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_instance parent WHERE parent.id = workflow_item.instance_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_instance parent WHERE parent.id = workflow_item.instance_id)
  );

-- workflow_item_comment
DROP POLICY wf_item_comment_tenant ON public.workflow_item_comment;
CREATE POLICY workflow_item_comment_staff_system ON public.workflow_item_comment
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item parent WHERE parent.id = workflow_item_comment.item_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item parent WHERE parent.id = workflow_item_comment.item_id)
  );

-- workflow_dependency
-- WORKFLOW-DEPENDENCY-001: Lesen darf, wer eine Seite sieht; ändern nur, wer beide sieht.
DROP POLICY workflow_dependency_isolation ON public.workflow_dependency;
CREATE POLICY workflow_dependency_staff_system_select ON public.workflow_dependency
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND (EXISTS (SELECT 1 FROM public.workflow_item predecessor WHERE predecessor.id = workflow_dependency.predecessor_item_id)
      OR EXISTS (SELECT 1 FROM public.workflow_item successor WHERE successor.id = workflow_dependency.successor_item_id))
  );
CREATE POLICY workflow_dependency_staff_system_insert ON public.workflow_dependency
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item predecessor WHERE predecessor.id = workflow_dependency.predecessor_item_id)
    AND EXISTS (SELECT 1 FROM public.workflow_item successor WHERE successor.id = workflow_dependency.successor_item_id)
  );
CREATE POLICY workflow_dependency_staff_system_update ON public.workflow_dependency
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item predecessor WHERE predecessor.id = workflow_dependency.predecessor_item_id)
    AND EXISTS (SELECT 1 FROM public.workflow_item successor WHERE successor.id = workflow_dependency.successor_item_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item predecessor WHERE predecessor.id = workflow_dependency.predecessor_item_id)
    AND EXISTS (SELECT 1 FROM public.workflow_item successor WHERE successor.id = workflow_dependency.successor_item_id)
  );
CREATE POLICY workflow_dependency_staff_system_delete ON public.workflow_dependency
  FOR DELETE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.workflow_item predecessor WHERE predecessor.id = workflow_dependency.predecessor_item_id)
    AND EXISTS (SELECT 1 FROM public.workflow_item successor WHERE successor.id = workflow_dependency.successor_item_id)
  );

COMMIT;
