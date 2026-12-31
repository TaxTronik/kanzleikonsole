-- Rücknahme zu 20261230233200_eigene_mandanten_als_menge: eigene Mandanten wieder als Liste.
-- Wer welche Zeile sieht, ändert sich weder durch die Migration noch durch die Rücknahme.
-- Die neuen Funktionen bleiben: Mit ihnen gingen auch die Rechte verloren, die spätere
-- Migrationen darauf vergeben. Ohne Policy und Trigger ruft sie niemand auf.
BEGIN;

ALTER POLICY client_staff_system ON public.client
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN ((NOT vertraulich) OR (id = ANY ((SELECT app.own_client_ids())::uuid[])))
    WHEN 'ONLY'::text THEN (id = ANY ((SELECT app.own_client_ids())::uuid[]))
    ELSE false
END));

ALTER POLICY document_staff_system ON public.document
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE
    WHEN (client_id IS NULL) THEN ((SELECT app.client_scope()) IS NOT NULL)
    ELSE
    CASE (SELECT app.client_scope())
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
        ELSE false
    END
END));

ALTER POLICY tax_deadline_staff_system ON public.tax_deadline
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY tax_filing_staff_system ON public.tax_filing
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY tax_notice_staff_system ON public.tax_notice
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY invoice_staff_system ON public.invoice
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY time_entry_staff_system ON public.time_entry
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE
    WHEN (client_id IS NULL) THEN (((SELECT app.client_scope()) = 'ALL'::text) OR (((SELECT app.client_scope()) IS NOT NULL) AND (staff_id = (SELECT app.current_actor_id()))))
    ELSE
    CASE (SELECT app.client_scope())
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
        ELSE false
    END
END));

ALTER POLICY request_staff_system ON public.request
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY form_submission_staff_system ON public.form_submission
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY workflow_instance_staff_system ON public.workflow_instance
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY client_reminder_staff_system ON public.client_reminder
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE
    WHEN (client_id IS NULL) THEN (((SELECT app.client_scope()) = 'ALL'::text) OR (((SELECT app.client_scope()) IS NOT NULL) AND ((created_by_staff = (SELECT app.current_actor_id())) OR (id = ANY ((SELECT app.own_internal_reminder_ids())::uuid[])))))
    ELSE
    CASE (SELECT app.client_scope())
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
        ELSE false
    END
END));

ALTER POLICY phone_note_staff_system ON public.phone_note
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE
    WHEN (client_id IS NULL) THEN ((SELECT app.client_scope()) IS NOT NULL)
    ELSE
    CASE (SELECT app.client_scope())
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
        ELSE false
    END
END));

ALTER POLICY appointment_staff_system ON public.appointment
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE
    WHEN (client_id IS NULL) THEN ((SELECT app.client_scope()) IS NOT NULL)
    ELSE
    CASE (SELECT app.client_scope())
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
        ELSE false
    END
END));

ALTER POLICY appointment_request_staff_system ON public.appointment_request
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY portal_inbox_thread_staff_select ON public.portal_inbox_thread
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY portal_inbox_thread_staff_update ON public.portal_inbox_thread
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY portal_inbox_message_staff_select ON public.portal_inbox_message
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

COMMIT;
