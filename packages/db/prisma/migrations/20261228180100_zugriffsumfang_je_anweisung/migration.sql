-- ACCESS-CLIENT-MODE-001 / ACCESS-NOTIFICATION-RECIPIENT-001 / ACCESS-TENANT-RLS-001.
--
-- Bausteine, mit denen Policies den Zugriff einmal je Anweisung bestimmen statt je
-- Zeile: ohne Argumente, nur aus Kanzlei, Akteur und Akteurart. app.client_scope()
-- und app.client_scope_list() drücken dieselbe Regel aus wie
-- app.notification_staff_can_access_client; regelgleichstand-db.test.ts vergleicht beide.
-- Ohne Kontext, für unbekannte Akteurarten, gesperrte Personen und Prüferkonten ist der
-- Umfang NULL und damit leer.
BEGIN;

-- Die Liste nennt im offenen Modus die vertraulichen Mandanten: wenige unter vielen.
CREATE INDEX client_confidential_idx ON public.client (tenant_id) WHERE vertraulich;

-- Mandanten, für die die handelnde Person zuständig ist. VERTRETER zählt nicht.
CREATE OR REPLACE FUNCTION app.own_client_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT DISTINCT responsibility.client_id
      FROM public.staff_user staff
      JOIN public.client_responsibility responsibility
        ON responsibility.tenant_id = staff.tenant_id
       AND responsibility.staff_id = staff.id
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
       AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
  )
$function$;
REVOKE ALL ON FUNCTION app.own_client_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.own_client_ids() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.client_scope()
 RETURNS text
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- ALL: alle Mandanten der Kanzlei. EXCEPT: alle außer app.client_scope_list().
  -- ONLY: nur diese. NULL: keiner.
  SELECT CASE app.current_actor_type()
    WHEN 'SYSTEM' THEN
      CASE WHEN app.current_tenant_id() IS NOT NULL THEN 'ALL' END
    WHEN 'STAFF' THEN (
      SELECT CASE
        WHEN EXISTS (
          SELECT 1 FROM public.staff_role role
           WHERE role.staff_user_id = staff.id AND role.role IN ('ADMIN', 'PARTNER')
        ) THEN 'ALL'
        WHEN EXISTS (
          SELECT 1 FROM public.tenant_setting setting
           WHERE setting.tenant_id = staff.tenant_id
             AND setting.key = 'access'
             AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
        ) THEN 'ONLY'
        ELSE 'EXCEPT'
      END
        FROM public.staff_user staff
       WHERE staff.id = app.current_actor_id()
         AND staff.tenant_id = app.current_tenant_id()
         AND staff.active
         AND staff.account_kind = 'STAFF'
    )
  END
$function$;
REVOKE ALL ON FUNCTION app.client_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.client_scope() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.client_scope_list()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- Nie NULL: Ein Vergleich mit einer leeren Liste hat ein Ergebnis, einer mit NULL nicht.
  SELECT CASE app.client_scope()
    WHEN 'EXCEPT' THEN ARRAY(
      SELECT client.id
        FROM public.client client
       WHERE client.tenant_id = app.current_tenant_id()
         AND client.vertraulich
         AND client.id <> ALL ((SELECT app.own_client_ids())::uuid[])
    )
    WHEN 'ONLY' THEN app.own_client_ids()
    ELSE '{}'::uuid[]
  END
$function$;
REVOKE ALL ON FUNCTION app.client_scope_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.client_scope_list() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.staff_has_permission(p_permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT COALESCE(
    app.expansion_staff_permission(app.current_tenant_id(), app.current_actor_id(), p_permission),
    FALSE
  )
$function$;
REVOKE ALL ON FUNCTION app.staff_has_permission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_has_permission(text) TO taxtronik_app, taxtronik_owner;

-- Mandant des angemeldeten Ansprechpartners in drei Abstufungen: aktiver Zugang,
-- dazu laufendes Mandat, dazu eingeschaltete Mandantenpost.
CREATE OR REPLACE FUNCTION app.contact_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT contact.client_id
    FROM public.client_contact contact
   WHERE app.current_actor_type() = 'CLIENT_CONTACT'
     AND contact.id = app.current_actor_id()
     AND contact.tenant_id = app.current_tenant_id()
     AND contact.active
$function$;
REVOKE ALL ON FUNCTION app.contact_client_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_client_id() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.contact_open_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT client.id
    FROM public.client client
   WHERE client.id = (SELECT app.contact_client_id())
     AND client.tenant_id = app.current_tenant_id()
     AND client.allow_active
     AND client.mandate_ended_at IS NULL
     AND client.anonymized_at IS NULL
$function$;
REVOKE ALL ON FUNCTION app.contact_open_client_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_open_client_id() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.contact_inbox_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.contact_open_client_id()
   WHERE EXISTS (
     SELECT 1 FROM public.tenant_setting setting
      WHERE setting.tenant_id = app.current_tenant_id()
        AND setting.key = 'portal.features'
        AND setting.value ->> 'clientInbox' = 'true'
   )
$function$;
REVOKE ALL ON FUNCTION app.contact_inbox_client_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_inbox_client_id() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.contact_open_batch_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT batch.id
      FROM public.portal_inbox_upload_batch batch
     WHERE batch.tenant_id = app.current_tenant_id()
       AND batch.client_id = (SELECT app.contact_inbox_client_id())
       AND batch.created_by_contact_id = app.current_actor_id()
       AND batch.status = 'OPEN'
       AND batch.expires_at > CURRENT_TIMESTAMP
  )
$function$;
REVOKE ALL ON FUNCTION app.contact_open_batch_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_open_batch_ids() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.contact_payroll_intake_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT intake.id
      FROM public.payroll_employer_grant employer
      JOIN public.payroll_intake intake
        ON intake.id = employer.intake_id
       AND intake.tenant_id = employer.tenant_id
     WHERE employer.contact_id = app.current_actor_id()
       AND employer.tenant_id = app.current_tenant_id()
       AND employer.active
       AND intake.client_id = (SELECT app.contact_open_client_id())
       AND intake.revoked_at IS NULL
       AND intake.expires_at > CURRENT_TIMESTAMP
  )
$function$;
REVOKE ALL ON FUNCTION app.contact_payroll_intake_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_payroll_intake_ids() TO taxtronik_app, taxtronik_owner;

COMMIT;
