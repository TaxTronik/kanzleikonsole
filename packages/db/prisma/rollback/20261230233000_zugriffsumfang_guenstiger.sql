-- Rücknahme zu 20261230233000_zugriffsumfang_guenstiger: Funktionen und Indizes wie zuvor.
-- Wer welchen Mandanten sieht, ändert sich weder durch die Migration noch durch die Rücknahme.
-- app.current_tenant_id(), app.current_actor_id() und app.contact_open_client_id() bleiben: Die
-- früheren Fassungen glaubten dem Portal, für welchen Kontakt es arbeitet.
BEGIN;

DROP INDEX public.client_responsibility_scope_idx;
CREATE INDEX client_confidential_idx ON public.client (tenant_id) WHERE vertraulich;
DROP INDEX public.client_confidential_scope_idx;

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

CREATE OR REPLACE FUNCTION app.own_client_ids()
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := app.current_tenant_id();
  person uuid := app.current_actor_id();
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' OR NOT EXISTS (
    SELECT 1
      FROM public.staff_user staff
     WHERE staff.id = person
       AND staff.tenant_id = kanzlei
       AND staff.active
       AND staff.account_kind = 'STAFF'
  ) THEN
    RETURN '{}';
  END IF;
  -- Wer beide Rollen hat, steht doppelt in der Liste; für ANY und ALL ist das gleich.
  RETURN ARRAY(
    SELECT responsibility.client_id
      FROM public.client_responsibility responsibility
     WHERE responsibility.tenant_id = kanzlei
       AND responsibility.staff_id = person
       AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app.client_scope_list()
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  umfang text := app.client_scope();
  kanzlei uuid;
  person uuid;
BEGIN
  IF umfang = 'ONLY' THEN
    RETURN app.own_client_ids();
  END IF;
  IF umfang = 'EXCEPT' THEN
    kanzlei := app.current_tenant_id();
    person := app.current_actor_id();
    -- Wenige vertrauliche Mandanten, oft viele eigene: je vertraulichem nachsehen.
    RETURN ARRAY(
      SELECT client.id
        FROM public.client client
       WHERE client.tenant_id = kanzlei
         AND client.vertraulich
         AND NOT EXISTS (
           SELECT 1
             FROM public.client_responsibility responsibility
            WHERE responsibility.client_id = client.id
              AND responsibility.tenant_id = client.tenant_id
              AND responsibility.staff_id = person
              AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
         )
    );
  END IF;
  -- Nie NULL: Ein Vergleich mit einer leeren Liste hat ein Ergebnis, einer mit NULL nicht.
  RETURN '{}';
END;
$function$;

COMMIT;
