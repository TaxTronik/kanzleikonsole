CREATE OR REPLACE FUNCTION app.gwg_guest_lock_lifecycle(p_invite public.gwg_onboarding_invite)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT pg_advisory_xact_lock(hashtextextended(
    'gwg-check-lifecycle:' || p_invite.tenant_id::text || ':' || p_invite.client_id::text, 0))
$function$;
