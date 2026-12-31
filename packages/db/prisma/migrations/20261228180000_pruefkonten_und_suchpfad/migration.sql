-- ACCESS-CLIENT-MODE-001 / ACCESS-NOTIFICATION-RECIPIENT-001 / ACCESS-STAFF-PERMISSION-001.
--
-- Prüferkonten (account_kind = FIBU_AUDITOR) sind keine Mitarbeitenden der Kanzlei. Die
-- Anwendung schließt sie überall aus, fünf Funktionen der Datenbank taten es nicht: Im
-- offenen Modus gab ihnen der Mandantenzugriff alle nicht vertraulichen Mandanten frei.
-- Ein Weg dorthin bestand nicht (Prüferkonten haben eine eigene Anmeldung); die Prüfung
-- der Datenbank soll aber für sich allein halten.
--
-- Sechs Funktionen mit Rechten ihres Eigentümers nannten Tabellen ohne Schema und
-- pg_temp nicht im Suchpfad. PostgreSQL sucht dann zuerst unter den temporären
-- Tabellen: Eine eigene Tabelle "client" bestimmte ihr Ergebnis.
BEGIN;

CREATE OR REPLACE FUNCTION app.notification_staff_can_access_client(p_tenant_id uuid, p_staff_id uuid, p_client_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- Bedingungen in der Abfrage: Ohne Kontext hieße es sonst NULL statt FALSE.
  SELECT EXISTS (
    SELECT 1
      FROM public."staff_user" staff
      JOIN public."client" client
        ON client."id" = p_client_id
       AND client."tenant_id" = p_tenant_id
     WHERE staff."id" = p_staff_id
       AND staff."id" = app.current_actor_id()
       AND staff."tenant_id" = p_tenant_id
       AND staff."tenant_id" = app.current_tenant_id()
       AND staff."active" = TRUE
       AND staff."account_kind" = 'STAFF'::public."staff_account_kind"
       AND (
         EXISTS (
           SELECT 1
             FROM public."staff_role" staff_role
            WHERE staff_role."staff_user_id" = staff."id"
              AND staff_role."role" IN (
                'ADMIN'::public."staff_role_name",
                'PARTNER'::public."staff_role_name"
              )
         )
         OR (
           client."vertraulich" = FALSE
           AND NOT EXISTS (
             SELECT 1
               FROM public."tenant_setting" setting
              WHERE setting."tenant_id" = p_tenant_id
                AND setting."key" = 'access'
                AND setting."value" ->> 'clientAccessMode' = 'RESTRICTED'
           )
         )
         OR EXISTS (
           SELECT 1
             FROM public."client_responsibility" responsibility
            WHERE responsibility."tenant_id" = p_tenant_id
              AND responsibility."client_id" = p_client_id
              AND responsibility."staff_id" = p_staff_id
              AND responsibility."role" IN (
                'BERUFSTRAEGER'::public."client_responsibility_role",
                'HAUPTBEARBEITER'::public."client_responsibility_role"
              )
         )
       )
  )
$function$;

CREATE OR REPLACE FUNCTION app.notification_staff_actor_is_active(p_tenant_id uuid, p_staff_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- Bedingungen in der Abfrage: Ohne Kontext hieße es sonst NULL statt FALSE.
  SELECT EXISTS (
    SELECT 1
      FROM public."staff_user" staff
     WHERE staff."id" = p_staff_id
       AND staff."id" = app.current_actor_id()
       AND staff."tenant_id" = p_tenant_id
       AND staff."tenant_id" = app.current_tenant_id()
       AND staff."active" = TRUE
       AND staff."account_kind" = 'STAFF'::public."staff_account_kind"
  )
$function$;

CREATE OR REPLACE FUNCTION app.expansion_staff_permission(tid uuid, sid uuid, wanted text)
 RETURNS boolean
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT tid=app.current_tenant_id() AND sid=app.current_actor_id() AND app.current_actor_type()='STAFF'
 AND EXISTS(SELECT 1 FROM public.staff_user s WHERE s.id=sid AND s.tenant_id=tid AND s.active AND s.account_kind='STAFF' AND (
 EXISTS(SELECT 1 FROM public.staff_role r WHERE r.staff_user_id=sid AND r.role::text IN ('ADMIN','PARTNER'))
 OR EXISTS(SELECT 1 FROM public.staff_permission p WHERE p.staff_user_id=sid AND p.permission::text=wanted)))
$function$;

CREATE OR REPLACE FUNCTION app.portal_inbox_staff_recipient_access(p_tenant_id uuid, p_staff_id uuid, p_client_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.staff_user staff
      JOIN public.client client
        ON client.id = p_client_id
       AND client.tenant_id = p_tenant_id
      WHERE staff.id = p_staff_id
        AND staff.tenant_id = p_tenant_id
        AND staff.active
        AND staff.account_kind = 'STAFF'
        AND (
          EXISTS (
            SELECT 1 FROM public.staff_role role
            WHERE role.staff_user_id = staff.id
              AND role.role IN ('ADMIN', 'PARTNER')
          )
          OR EXISTS (
            SELECT 1 FROM public.staff_permission permission
            WHERE permission.staff_user_id = staff.id
              AND permission.permission = 'PORTAL_INBOX_MANAGE'
          )
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.staff_role role
            WHERE role.staff_user_id = staff.id
              AND role.role IN ('ADMIN', 'PARTNER')
          )
          OR (
            client.vertraulich = FALSE
            AND NOT EXISTS (
              SELECT 1 FROM public.tenant_setting setting
              WHERE setting.tenant_id = p_tenant_id
                AND setting.key = 'access'
                AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
            )
          )
          OR EXISTS (
            SELECT 1 FROM public.client_responsibility responsibility
            WHERE responsibility.tenant_id = p_tenant_id
              AND responsibility.client_id = p_client_id
              AND responsibility.staff_id = staff.id
              AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
          )
        )
    )
$function$;

CREATE OR REPLACE FUNCTION app.workflow_prerequisite_reopened()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE current_tenant UUID;
BEGIN
  IF OLD.done_at IS NULL OR NEW.done_at IS NOT NULL THEN RETURN NEW; END IF;
  SELECT tenant_id INTO current_tenant FROM public.workflow_instance WHERE id=NEW.instance_id;
  IF current_tenant IS DISTINCT FROM app.current_tenant_id()
    OR app.current_actor_type() NOT IN ('STAFF','SYSTEM')
    OR NOT EXISTS(SELECT 1 FROM public.tenant_setting WHERE tenant_id=current_tenant
      AND key='modules' AND value->>'workflowDependencies'='true') THEN RETURN NEW; END IF;
  INSERT INTO public.notification(tenant_id,client_id,staff_id,kind,title,body,href,resource_type,resource_id)
    SELECT DISTINCT ON (c.id, s.id) current_tenant, c.id, s.id, 'WORKFLOW_PREREQUISITE_REOPENED'::public.notification_kind,
      'Workflow-Vorleistung erneut offen',
      CASE WHEN wi.status='CANCELLED'
        THEN 'Eine ausdrücklich verknüpfte Vorleistung wurde wieder geöffnet.'
        ELSE 'Wieder geöffnet: '||(SELECT app.workflow_step_label(NEW.id))||'.'
      END||' Bitte die Bereitschaft der abhängigen Workflows erneut prüfen.',
      '/staff/mandate-expansion/dependencies', 'client', c.id::text
    FROM public.workflow_dependency d
    JOIN public.workflow_item target ON target.id=d.successor_item_id
    JOIN public.workflow_instance wi ON wi.id=target.instance_id AND wi.tenant_id=current_tenant
    JOIN public.client c ON c.id=wi.client_id AND c.tenant_id=current_tenant AND c.anonymized_at IS NULL
    JOIN public.staff_user s ON s.id=COALESCE(target.assignee_staff_id,wi.started_by_staff)
      AND s.tenant_id=current_tenant AND s.active AND s.account_kind='STAFF'
    WHERE d.tenant_id=current_tenant AND d.predecessor_item_id=NEW.id
      AND (
        EXISTS(SELECT 1 FROM public.staff_role r WHERE r.staff_user_id=s.id AND r.role IN ('ADMIN','PARTNER'))
        OR (NOT c.vertraulich AND NOT EXISTS(SELECT 1 FROM public.tenant_setting setting
          WHERE setting.tenant_id=current_tenant AND setting.key='access' AND setting.value->>'clientAccessMode'='RESTRICTED'))
        OR EXISTS(SELECT 1 FROM public.client_responsibility r WHERE r.tenant_id=current_tenant
          AND r.client_id=c.id AND r.staff_id=s.id AND r.role IN ('BERUFSTRAEGER','HAUPTBEARBEITER'))
      )
    ORDER BY c.id, s.id, wi.status='CANCELLED';
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_row_allowed(tid uuid, cid uuid, akind text, svid uuid, payroll boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.client c WHERE c.id=cid AND tid=app.current_tenant_id() AND c.tenant_id=tid AND c.anonymized_at IS NULL AND (
 app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF' AND app.notification_staff_can_access_client(tid,app.current_actor_id(),cid)
 AND (NOT payroll OR app.expansion_staff_permission(tid,app.current_actor_id(),'PAYROLL_MANAGE'))
 AND ((akind='OFFBOARDING' AND EXISTS(SELECT 1 FROM public.staff_user s JOIN public.staff_role r ON r.staff_user_id=s.id WHERE s.id=app.current_actor_id() AND s.tenant_id=tid AND s.active AND r.role IN('ADMIN','PARTNER')))
 OR (akind='STRUCTURE' AND NOT EXISTS(SELECT 1 FROM public.mandate_structure_node n LEFT JOIN public.client linked ON linked.id=n.linked_client_id WHERE n.version_id=svid AND n.linked_client_id IS NOT NULL AND (linked.anonymized_at IS NOT NULL OR NOT app.notification_staff_can_access_client(tid,app.current_actor_id(),n.linked_client_id))))))))
$function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_allowed(aid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.mandate_artifact a WHERE a.id=aid AND app.mandate_artifact_row_allowed(a.tenant_id,a.client_id,a.kind,a.structure_version_id,a.requires_payroll_access))
$function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_document_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT tid = app.current_tenant_id() AND (
   NOT EXISTS (
     SELECT 1 FROM public.mandate_artifact
      WHERE tenant_id = tid
        AND document_id = app.canonical_uuid_or_null(did)
   )
   OR EXISTS (
     SELECT 1 FROM public.mandate_artifact
      WHERE tenant_id = tid
        AND document_id = app.canonical_uuid_or_null(did)
        AND app.mandate_artifact_allowed(id)
        AND app.mandate_artifact_sources_valid(id)
   )
 )
$function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_sources_valid(aid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.mandate_artifact a WHERE a.id=aid AND a.tenant_id=app.current_tenant_id() AND
  (a.kind='STRUCTURE' OR (a.kind='OFFBOARDING' AND jsonb_typeof(a.manifest->'snapshot'->'documents')='array'
   AND jsonb_array_length(a.manifest->'snapshot'->'documents')=(SELECT count(*) FROM public.mandate_artifact_source s WHERE s.artifact_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(a.manifest->'snapshot'->'documents') expected WHERE NOT EXISTS(
    SELECT 1 FROM public.mandate_artifact_source s JOIN public.document_version v ON v.id=s.document_version_id JOIN public.document d ON d.id=v.document_id
    WHERE s.artifact_id=a.id AND v.id::text=expected->>'versionId' AND d.id::text=expected->>'documentId'
    AND d.tenant_id=a.tenant_id AND d.client_id=a.client_id AND encode(v.sha256,'hex')=s.source_hash AND s.source_hash=expected->>'sha256'
    AND d.classification::text=expected->>'classification' AND d.requires_payroll_access::text=expected->>'requiresPayrollAccess'
    AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL
   )))))
$function$;

CREATE OR REPLACE FUNCTION app.gwg_structure_binding_allowed(tid uuid, cid uuid, checkid uuid, svid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT tid=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.gwg_check g JOIN public.client c ON c.id=g.client_id WHERE g.id=checkid AND g.tenant_id=tid AND g.client_id=cid AND c.anonymized_at IS NULL AND
 (app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF' AND g.destroyed_at IS NULL
 AND app.notification_staff_can_access_client(tid,app.current_actor_id(),cid)
 AND EXISTS(SELECT 1 FROM public.mandate_structure_version v WHERE v.id=svid AND v.tenant_id=tid AND v.client_id=cid)
 AND NOT EXISTS(SELECT 1 FROM public.mandate_structure_node n WHERE n.version_id=svid AND n.linked_client_id IS NOT NULL AND NOT app.notification_staff_can_access_client(tid,app.current_actor_id(),n.linked_client_id)))))
$function$;

CREATE OR REPLACE FUNCTION app.purge_gwg_structure_bindings()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF OLD.destroyed_at IS NULL AND NEW.destroyed_at IS NOT NULL THEN
  UPDATE public.gwg_structure_binding SET structure_version_id=NULL,structure_hash=NULL,note=NULL,destroyed_at=NEW.destroyed_at WHERE gwg_check_id=NEW.id AND destroyed_at IS NULL;
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
