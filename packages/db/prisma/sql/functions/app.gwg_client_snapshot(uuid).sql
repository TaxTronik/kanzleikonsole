CREATE OR REPLACE FUNCTION app.gwg_client_snapshot(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
           'id', mandant.id,
           'tenantId', mandant.tenant_id,
           'kind', mandant.kind,
           'name', mandant.name,
           'street', mandant.street,
           'postalCode', mandant.postal_code,
           'city', mandant.city,
           'countryIso', mandant.country_iso)
    FROM public.client mandant
   WHERE mandant.id = p_client_id
$function$;
