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
