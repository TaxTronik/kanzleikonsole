CREATE OR REPLACE FUNCTION app.fido_mds_state()
 RETURNS TABLE(blob_serial bigint, next_update text, verified_at timestamp with time zone, policy_revision bigint, policy_hash text, snapshot_sha256 text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT stand.blob_serial, to_char(stand.next_update, 'YYYY-MM-DD'), stand.verified_at,
         stand.policy_revision, stand.policy_hash::text,
         CASE WHEN stand.snapshot_serial = stand.blob_serial THEN stand.snapshot_sha256::text END
    FROM public.fido_mds_trust_state stand
   WHERE stand.singleton
$function$;
