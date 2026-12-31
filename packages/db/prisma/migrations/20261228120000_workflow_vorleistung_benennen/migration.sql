-- WORKFLOW-DEPENDENCY-001 / ACCESS-NOTIFICATION-RECIPIENT-001.
--
-- Wer auf eine Vorleistung wartet, die er nicht öffnen darf, erfuhr bisher nicht,
-- welche das ist und wen er fragen kann. Nach Entscheidung der Kanzlei nennen die
-- Meldung bei einem Kreis, die Bereitschaftsanzeige und der Hinweis zu einer wieder
-- geöffneten Vorleistung jetzt Mandant, Vorgang, Schritt und Ansprechpartner. Alle
-- drei verwenden denselben Text aus app.workflow_step_label. Zugriff auf die Akte
-- entsteht dadurch nicht. Ist der abhängige Vorgang abgebrochen, wartet niemand mehr:
-- Dann bleibt der Hinweis ohne Namen. Vorhandene Hinweise bleiben, wie sie sind.
BEGIN;

CREATE OR REPLACE FUNCTION app.workflow_step_label(p_item_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT concat_ws(' · ', client.name, instance.name, item.title)
         || COALESCE(' (Ansprechpartner: ' || kontakt.namen || ')', '')
    FROM public.workflow_item item
    JOIN public.workflow_instance instance ON instance.id = item.instance_id
    JOIN public.client client ON client.id = instance.client_id
   CROSS JOIN LATERAL (
     -- Wer den Schritt bearbeitet, dann die Zuständigen des Mandanten; nur wer aktiv
     -- ist und die Akte öffnen darf. Bleibt niemand, ADMIN und PARTNER.
     SELECT string_agg(staff.full_name, ', ' ORDER BY person.rang, person.seit, staff.id) AS namen
       FROM (
         SELECT kandidat.staff_id, min(kandidat.rang) AS rang, min(kandidat.seit) AS seit,
                min(min(kandidat.rang)) OVER () AS erster_rang
           FROM (
             SELECT item.assignee_staff_id AS staff_id, 0 AS rang, NULL::timestamp AS seit
             UNION ALL
             SELECT responsibility.staff_id, 1, responsibility.created_at
               FROM public.client_responsibility responsibility
              WHERE responsibility.tenant_id = instance.tenant_id
                AND responsibility.client_id = client.id
             UNION ALL
             -- role.staff_user_id statt leitung.id: So prüft PostgreSQL den Zugriff erst nach der Rolle.
             SELECT role.staff_user_id, 2, NULL
               FROM public.staff_user leitung
               JOIN public.staff_role role ON role.staff_user_id = leitung.id
              WHERE leitung.tenant_id = instance.tenant_id
                AND role.role IN ('ADMIN', 'PARTNER')
           ) kandidat
          WHERE app.notification_recipient_has_access(
                  instance.tenant_id, kandidat.staff_id, client.id)
          GROUP BY kandidat.staff_id
       ) person
       JOIN public.staff_user staff ON staff.id = person.staff_id
      WHERE person.rang < 2 OR person.erster_rang = 2
   ) kontakt
   WHERE item.id = p_item_id
     AND instance.tenant_id = app.current_tenant_id()
     AND app.current_actor_type() IN ('STAFF', 'SYSTEM')
$function$;
REVOKE ALL ON FUNCTION app.workflow_step_label(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workflow_step_label(uuid) TO taxtronik_app, taxtronik_owner;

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
      AND s.tenant_id=current_tenant AND s.active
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

COMMIT;
