CREATE OR REPLACE FUNCTION app.client_duplicate_exists(p_name text, p_postal_code text, p_invoice_email text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
BEGIN
  IF app.expansion_staff_permission(v_tenant_id, app.current_actor_id(), 'CLIENT_CREATE') IS NOT TRUE THEN
    RAISE EXCEPTION 'CLIENT_CREATE_FORBIDDEN: Mandanten anlegen verlangt das Recht CLIENT_CREATE.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- lower() auf beiden Seiten vergleicht wörtlich; „%“ und „_“ sind keine Platzhalter.
  RETURN EXISTS (
    SELECT 1
      FROM public.client client
     WHERE client.tenant_id = v_tenant_id
       AND (
         (client.postal_code = p_postal_code AND lower(client.name) = lower(p_name))
         OR lower(client.invoice_email::text) = lower(p_invoice_email)
       )
  );
END;
$function$;
