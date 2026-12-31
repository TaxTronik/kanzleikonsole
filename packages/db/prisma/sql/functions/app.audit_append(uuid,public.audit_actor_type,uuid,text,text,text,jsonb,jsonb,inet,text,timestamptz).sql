CREATE OR REPLACE FUNCTION app.audit_append(p_tenant_id uuid, p_actor_type public.audit_actor_type, p_actor_id uuid, p_action text, p_resource_type text, p_resource_id text, p_before jsonb DEFAULT NULL::jsonb, p_after jsonb DEFAULT NULL::jsonb, p_ip inet DEFAULT NULL::inet, p_user_agent text DEFAULT NULL::text, p_occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id bigint, occurred_at timestamp with time zone, prev_hash bytea, this_hash bytea)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_vorher bytea;
  v_zeit timestamptz;
BEGIN
  IF p_tenant_id IS NULL OR p_actor_type IS NULL OR p_action IS NULL OR p_resource_type IS NULL THEN
    RAISE EXCEPTION 'Prüfkette: Kanzlei, Akteurart, Ereignis oder Gegenstand fehlt'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Jede Prüfung liest jeden Eintrag, und zu entfernen ist keiner. Der größte echte trägt 50.000
  -- Kennungen einer Stichprobe (rund 2 MB), einer aus dem Portal wenige Kilobyte. Ereignis und
  -- Gegenstand liest der CSV-Export für 10.000 Einträge auf einmal.
  IF greatest(length(p_action), length(p_resource_type), length(p_resource_id)) > 500
     OR octet_length(concat(p_action, p_resource_type, p_resource_id, p_user_agent, p_before, p_after))
     > (CASE session_user WHEN 'taxtronik_portal' THEN 65536 ELSE 8388608 END) THEN
    RAISE EXCEPTION 'Prüfkette: Der Eintrag ist zu groß'
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  -- Aus dem Portal steht höchstens eine Transaktion vor der Kette, die übrigen warten hier. Wer
  -- in der Kanzlei wartet, kommt nach ihr dran, auch wenn viele Portaltransaktionen anstehen.
  IF session_user = 'taxtronik_portal' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('audit-chain-portal:' || p_tenant_id::text, 0));
  END IF;
  -- Reiht die Schreiber einer Kanzlei auf. Das Ende der Kette liest erst die nächste Anweisung,
  -- mit eigenem Snapshot.
  PERFORM pg_advisory_xact_lock(('x' || encode(substr(sha256(convert_to(
    'audit-chain:' || p_tenant_id::text, 'UTF8')), 1, 8), 'hex'))::bit(64)::bigint);
  SELECT ereignis.this_hash INTO v_vorher
    FROM public.audit_log ereignis
   WHERE ereignis.tenant_id = p_tenant_id
   ORDER BY ereignis.id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    v_vorher := sha256(convert_to('taxtronik-genesis:' || p_tenant_id::text, 'UTF8'));
  END IF;
  v_zeit := date_trunc('milliseconds', COALESCE(p_occurred_at, clock_timestamp()));

  RETURN QUERY
    INSERT INTO public.audit_log AS neu (
      tenant_id, occurred_at, actor_type, actor_id, action, resource_type, resource_id,
      "before", "after", ip, user_agent, prev_hash, this_hash
    ) VALUES (
      p_tenant_id, v_zeit, p_actor_type, p_actor_id, p_action, p_resource_type, p_resource_id,
      p_before, p_after, p_ip, left(p_user_agent, 500), v_vorher,
      sha256(v_vorher || convert_to(app.audit_canonical_json(jsonb_build_object(
        'tenantId', p_tenant_id,
        'occurredAt', app.snapshot_instant(v_zeit),
        'actorType', p_actor_type,
        'actorId', p_actor_id,
        'action', p_action,
        'resourceType', p_resource_type,
        'resourceId', p_resource_id,
        'before', p_before,
        'after', p_after)), 'UTF8'))
    )
    RETURNING neu.id, neu.occurred_at, neu.prev_hash, neu.this_hash;
END;
$function$;
