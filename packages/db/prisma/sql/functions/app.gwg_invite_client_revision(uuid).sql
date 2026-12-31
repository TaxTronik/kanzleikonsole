CREATE OR REPLACE FUNCTION app.gwg_invite_client_revision(p_client_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT encode(sha256(convert_to('client:v2:' || app.snapshot_json(stand), 'UTF8')), 'hex')
    FROM app.gwg_client_snapshot(p_client_id) stand
   WHERE stand IS NOT NULL
$function$;
