CREATE OR REPLACE FUNCTION app.fido_mds_entries(p_serial bigint, p_aaguids text[])
 RETURNS TABLE(blob_sha256 text, entry jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF cardinality(p_aaguids) > 128 THEN
    RAISE EXCEPTION 'Höchstens 128 Schlüsselmodelle je Abfrage.' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT stand.snapshot_sha256::text, eintrag.wert
      FROM public.fido_mds_trust_state stand
      LEFT JOIN LATERAL jsonb_array_elements(stand.snapshot_entries)
             WITH ORDINALITY AS eintrag(wert, stelle)
        ON lower(eintrag.wert ->> 'aaguid') = ANY (p_aaguids)
     WHERE stand.singleton AND stand.snapshot_serial = p_serial
     ORDER BY eintrag.stelle;
END;
$function$;
