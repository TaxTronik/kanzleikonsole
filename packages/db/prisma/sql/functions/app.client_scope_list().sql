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
