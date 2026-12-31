-- ACCESS-CLIENT-MODE-001 / ACCESS-TENANT-RLS-001: die Liste zum Mandantenumfang schneller.
--
-- Seit der Mandantengrenze fragt fast jede Policy app.client_scope_list(), je Anweisung und
-- Tabelle einmal. Im Modus OPEN bestimmte die Funktion dafür zuerst alle eigenen Mandanten,
-- obwohl nur die vertraulichen zählen. Jetzt sieht sie je vertraulichem Mandanten nach.
-- Beide Funktionen lesen den Kontext einmal statt je Zeile und merken sich als PL/pgSQL den
-- Plan. Wer welchen Mandanten sieht, bleibt gleich.
--
-- Rücknahme: beide Fassungen aus 20261228180100_zugriffsumfang_je_anweisung einspielen; die
-- Policies ändern sich dabei nicht.
BEGIN;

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
