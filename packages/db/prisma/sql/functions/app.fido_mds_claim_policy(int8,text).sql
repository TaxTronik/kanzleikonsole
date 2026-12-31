CREATE OR REPLACE FUNCTION app.fido_mds_claim_policy(p_revision bigint, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Revision 0 steht für „noch von keiner Anwendung gebunden“. Nach oben gilt die größte
  -- Zahl, die die Konfiguration darstellen kann; eine höhere ließe sich nie ablösen.
  IF p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 9007199254740991 THEN
    RAISE EXCEPTION 'Die Revision der Schlüsselrichtlinie ist ungültig.'
      USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.fido_mds_trust_state AS stand (
    singleton, blob_serial, next_update, verified_at, policy_revision, policy_hash)
  VALUES (
    TRUE, 0, DATE '1970-01-01', TIMESTAMPTZ '1970-01-01 00:00:00+00', p_revision, p_hash)
  ON CONFLICT (singleton) DO UPDATE
    SET policy_revision = EXCLUDED.policy_revision, policy_hash = EXCLUDED.policy_hash
    WHERE stand.policy_revision < EXCLUDED.policy_revision
       OR (stand.policy_revision = EXCLUDED.policy_revision
           AND stand.policy_hash = EXCLUDED.policy_hash);
  RETURN FOUND;
END;
$function$;
