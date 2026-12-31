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
