CREATE OR REPLACE FUNCTION app.lock_referenced_client(p_tenant_id uuid, p_client_id uuid, p_table text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Der Fremdschlüssel sperrt den Mandanten erst nach den BEFORE-Triggern. Eine Prüfung
  -- von allow_active oder anonymized_at im Trigger braucht die Sperre vorher, sonst
  -- ändert sich der Stand bis zum Commit unbemerkt. FOR KEY SHARE wartet auf FOR UPDATE
  -- (Anonymisierung, Mandatsende) und lässt gewöhnliche Änderungen am Mandanten zu.
  IF row_security_active('public.client') THEN
    PERFORM app.lock_own_client(p_tenant_id, p_client_id);
  ELSE
    PERFORM 1
       FROM public.client c
      WHERE c.tenant_id = p_tenant_id AND c.id = p_client_id
        FOR KEY SHARE;
  END IF;

  -- Mit den Rechten des Aufrufers: Ein gesperrter und ein fremder Mandant sehen aus
  -- wie einer, den es nicht gibt.
  PERFORM 1 FROM public.client c WHERE c.tenant_id = p_tenant_id AND c.id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mandant der referenzierten client_id ist im aktuellen DB-Scope nicht vorhanden (%).', p_table
      USING ERRCODE = 'foreign_key_violation';
  END IF;
END;
$function$;
