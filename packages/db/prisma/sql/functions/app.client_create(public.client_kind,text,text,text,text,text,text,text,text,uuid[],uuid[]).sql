CREATE OR REPLACE FUNCTION app.client_create(p_kind public.client_kind, p_name text, p_datev_no text, p_addison_no text, p_street text, p_postal_code text, p_city text, p_country_iso text, p_invoice_email text, p_berufstraeger uuid[], p_hauptbearbeiter uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_client_id UUID := gen_random_uuid();
  v_jetzt TIMESTAMP := timezone('UTC', now());
BEGIN
  IF app.expansion_staff_permission(v_tenant_id, app.current_actor_id(), 'CLIENT_CREATE') IS NOT TRUE THEN
    RAISE EXCEPTION 'CLIENT_CREATE_FORBIDDEN: Mandanten anlegen verlangt das Recht CLIENT_CREATE.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Dieselben Bedingungen wie in der Anwendung, die sie vorher verständlich meldet.
  IF COALESCE(cardinality(p_berufstraeger), 0) = 0
     OR EXISTS (
       SELECT 1
         FROM (
           SELECT unnest(p_berufstraeger) AS id, TRUE AS berufstraeger
           UNION ALL
           SELECT unnest(p_hauptbearbeiter), FALSE
         ) person
        WHERE NOT EXISTS (
          SELECT 1
            FROM public.staff_user staff
           WHERE staff.id = person.id
             AND staff.tenant_id = v_tenant_id
             AND staff.active
             AND staff.account_kind = 'STAFF'
             AND (staff.is_professional OR NOT person.berufstraeger)
             AND EXISTS (SELECT 1 FROM public.staff_role role WHERE role.staff_user_id = staff.id)
        )
     ) THEN
    RAISE EXCEPTION 'CLIENT_CREATE_ASSIGNEE: Zuständig sein können nur aktive Personen der Kanzlei mit Rolle, als Berufsträger nur entsprechend qualifizierte.'
      USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.client (id, tenant_id, kind, name, datev_no, addison_no, street, postal_code,
                             city, country_iso, invoice_email, allow_active, created_at, updated_at)
  VALUES (v_client_id, v_tenant_id, p_kind, p_name, p_datev_no, p_addison_no, p_street, p_postal_code,
          p_city, p_country_iso, p_invoice_email::public.citext, FALSE, v_jetzt, v_jetzt);
  INSERT INTO public.client_responsibility (tenant_id, client_id, staff_id, role, created_at)
  SELECT v_tenant_id, v_client_id, person.id, person.rolle::public.client_responsibility_role, v_jetzt
    FROM (
      SELECT unnest(p_berufstraeger) AS id, 'BERUFSTRAEGER' AS rolle
      UNION
      SELECT unnest(p_hauptbearbeiter), 'HAUPTBEARBEITER'
    ) person;
  RETURN v_client_id;
END;
$function$;
