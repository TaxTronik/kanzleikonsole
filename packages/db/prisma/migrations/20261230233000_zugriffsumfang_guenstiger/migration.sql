-- ACCESS-CLIENT-MODE-001 / ACCESS-TENANT-RLS-001: der Mandantenumfang günstiger.
--
-- Fast jede Anweisung fragt app.client_scope() und app.client_scope_list(), je Tabelle einmal.
-- Bei kleinen Abfragen ist das der größte Teil ihrer Ausführung. Teuer waren die Aufrufe
-- untereinander (current_actor_type, current_actor_id, current_tenant_id je mehrfach) und das
-- Lesen der Zuständigkeiten aus der Tabelle. Jetzt liest jede Funktion Kanzlei und Person selbst,
-- und beide Listen stehen vollständig im Index. Wer welchen Mandanten sieht, bleibt gleich;
-- die Policies ändern sich nicht.
--
-- Die Akteurart kommt weiter aus app.current_actor_type(), je Funktion einmal: Nur dort wird aus
-- einer Anmeldung des Portals nie Personal oder System (20261231100100). Kanzlei und Person
-- außerhalb dieser Funktionen sowie app.contact_open_client_id() liefert 20261231100050.
--
-- Rücknahme: packages/db/prisma/rollback/20261230233000_zugriffsumfang_guenstiger.sql.
BEGIN;

CREATE INDEX client_responsibility_scope_idx
  ON public.client_responsibility (tenant_id, staff_id, client_id)
  WHERE role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER');
CREATE INDEX client_confidential_scope_idx ON public.client (tenant_id, id) WHERE vertraulich;
DROP INDEX public.client_confidential_idx;

CREATE OR REPLACE FUNCTION app.client_scope()
 RETURNS text
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
  person uuid;
  umfang text;
BEGIN
  -- ALL: alle Mandanten der Kanzlei. EXCEPT: alle außer app.client_scope_list().
  -- ONLY: nur diese. NULL: keiner.
  CASE app.current_actor_type()
    WHEN 'STAFF' THEN
      person := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
      SELECT CASE
        WHEN EXISTS (
          SELECT 1 FROM public.staff_role role
           WHERE role.staff_user_id = person AND role.role IN ('ADMIN', 'PARTNER')
        ) THEN 'ALL'
        WHEN EXISTS (
          SELECT 1 FROM public.tenant_setting setting
           WHERE setting.tenant_id = kanzlei
             AND setting.key = 'access'
             AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
        ) THEN 'ONLY'
        ELSE 'EXCEPT'
      END
        INTO umfang
        FROM public.staff_user staff
       WHERE staff.id = person
         AND staff.tenant_id = kanzlei
         AND staff.active
         AND staff.account_kind = 'STAFF';
      RETURN umfang;
    WHEN 'SYSTEM' THEN
      RETURN CASE WHEN kanzlei IS NOT NULL THEN 'ALL' END;
    ELSE
      RETURN NULL;
  END CASE;
END;
$function$;

CREATE OR REPLACE FUNCTION app.own_client_ids()
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
  person uuid;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN '{}';
  END IF;
  person := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
  -- Wer beide Rollen hat, steht doppelt in der Liste; für ANY und ALL ist das gleich.
  RETURN ARRAY(
    SELECT responsibility.client_id
      FROM public.client_responsibility responsibility
     WHERE responsibility.tenant_id = kanzlei
       AND responsibility.staff_id = person
       AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
       AND (
         SELECT staff.active AND staff.account_kind = 'STAFF'
           FROM public.staff_user staff
          WHERE staff.id = person AND staff.tenant_id = kanzlei
       )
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
  -- Nie NULL: Ein Vergleich mit einer leeren Liste hat ein Ergebnis, einer mit NULL nicht.
  IF umfang IS NULL OR umfang = 'ALL' THEN
    RETURN '{}';
  END IF;
  -- Mit diesem Umfang ist die Person geprüft: aktiv, Personal, diese Kanzlei.
  kanzlei := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
  person := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
  IF umfang = 'ONLY' THEN
    RETURN ARRAY(
      SELECT responsibility.client_id
        FROM public.client_responsibility responsibility
       WHERE responsibility.tenant_id = kanzlei
         AND responsibility.staff_id = person
         AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
    );
  END IF;
  -- Wenige vertrauliche Mandanten, oft viele eigene: je vertraulichem nachsehen. Als
  -- NOT EXISTS läse die Datenbank stattdessen alle eigenen.
  RETURN ARRAY(
    SELECT client.id
      FROM public.client client
     WHERE client.tenant_id = kanzlei
       AND client.vertraulich
       AND (
         SELECT TRUE
           FROM public.client_responsibility responsibility
          WHERE responsibility.tenant_id = kanzlei
            AND responsibility.staff_id = person
            AND responsibility.client_id = client.id
            AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
          LIMIT 1
       ) IS NULL
  );
END;
$function$;

COMMIT;
