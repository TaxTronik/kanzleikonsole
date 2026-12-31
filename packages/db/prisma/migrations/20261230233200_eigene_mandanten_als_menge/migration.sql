-- ACCESS-CLIENT-MODE-001 / ACCESS-TENANT-RLS-001: eigene Mandanten als Menge statt als Liste.
--
-- Im Modus RESTRICTED vergleicht `client_id = ANY (Liste)` jede gelesene Zeile der Reihe nach
-- mit allen eigenen Mandanten. Bei 400 eigenen kosten 36.000 Fristen so 75 ms statt 10 ms.
-- `client_id IN (SELECT app.own_client_id_set())` schlägt in einer Hashtabelle nach, die
-- PostgreSQL einmal je Anweisung aufbaut.
--
-- Nur Tabellen, die Listen über viele Mandanten hinweg lesen: Der Aufbau kostet bei 400
-- eigenen rund 0,1 ms je Anweisung, bei Abfragen zu einem Mandanten lohnt er nicht. In den
-- anderen Umfängen läuft die Funktion nicht. Wer welche Zeile sieht, bleibt gleich; WITH CHECK
-- ändert sich nicht.
--
-- Rücknahme: packages/db/prisma/rollback/20261230233200_eigene_mandanten_als_menge.sql.
BEGIN;

CREATE OR REPLACE FUNCTION app.own_client_id_set()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid;
  person uuid;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN;
  END IF;
  kanzlei := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
  person := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
  RETURN QUERY
    SELECT responsibility.client_id
      FROM public.client_responsibility responsibility
     WHERE responsibility.tenant_id = kanzlei
       AND responsibility.staff_id = person
       AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
       AND (
         SELECT staff.active AND staff.account_kind = 'STAFF'
           FROM public.staff_user staff
          WHERE staff.id = person AND staff.tenant_id = kanzlei
       );
END;
$function$;
REVOKE ALL ON FUNCTION app.own_client_id_set() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.own_client_id_set() TO taxtronik_app, taxtronik_owner;

ALTER POLICY client_staff_system ON public.client
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN ((NOT vertraulich) OR (id = ANY ((SELECT app.own_client_ids())::uuid[])))
    WHEN 'ONLY'::text THEN (id IN (SELECT app.own_client_id_set()))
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
        WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
        ELSE false
    END
END));

ALTER POLICY tax_deadline_staff_system ON public.tax_deadline
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY tax_filing_staff_system ON public.tax_filing
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY tax_notice_staff_system ON public.tax_notice
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY invoice_staff_system ON public.invoice
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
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
        WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
        ELSE false
    END
END));

ALTER POLICY request_staff_system ON public.request
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY form_submission_staff_system ON public.form_submission
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY workflow_instance_staff_system ON public.workflow_instance
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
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
        WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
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
        WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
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
        WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
        ELSE false
    END
END));

ALTER POLICY appointment_request_staff_system ON public.appointment_request
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY portal_inbox_thread_staff_select ON public.portal_inbox_thread
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY portal_inbox_thread_staff_update ON public.portal_inbox_thread
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY portal_inbox_message_staff_select ON public.portal_inbox_message
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

COMMIT;
