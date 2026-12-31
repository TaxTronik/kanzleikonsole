CREATE OR REPLACE FUNCTION app.gwg_guest_cancel_stale(p_invite_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'CANCELLED',
         cancelled_at = clock_timestamp() AT TIME ZONE 'UTC',
         cancelled_by_staff = NULL,
         token_hash = '',
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE einladung.id = p_invite_id
     AND einladung.status IN ('PENDING', 'STARTED')
$function$;
