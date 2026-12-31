CREATE OR REPLACE FUNCTION app.workflow_dependency_cycle(p_predecessor_id uuid, p_successor_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  -- Breitensuche: v_erreicht[i] hängt unmittelbar von v_von[i] ab.
  v_erreicht UUID[] := ARRAY[p_successor_id];
  v_von UUID[] := ARRAY[NULL::uuid];
  v_rand UUID[] := ARRAY[p_successor_id];
  v_rand_von UUID[];
  v_schritt UUID;
  v_namen TEXT[] := '{}';
BEGIN
  IF app.workflow_step_accessible(p_predecessor_id) IS NOT TRUE
     OR app.workflow_step_accessible(p_successor_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'WORKFLOW_DEPENDENCY_FORBIDDEN: Die Kreissuche verlangt Zugriff auf beide Schritte.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  WHILE p_predecessor_id <> ALL (v_erreicht) LOOP
    SELECT array_agg(naechste.schritt ORDER BY naechste.rang, naechste.schritt),
           array_agg(naechste.von ORDER BY naechste.rang, naechste.schritt)
      INTO v_rand, v_rand_von
      FROM (
        SELECT DISTINCT ON (dependency.successor_item_id)
               dependency.successor_item_id AS schritt, dependency.predecessor_item_id AS von,
               array_position(v_rand, dependency.predecessor_item_id) AS rang
          FROM public.workflow_dependency dependency
         WHERE dependency.tenant_id = v_tenant_id
           AND dependency.predecessor_item_id = ANY (v_rand)
           AND dependency.successor_item_id <> ALL (v_erreicht)
         ORDER BY dependency.successor_item_id, rang
      ) naechste;
    IF v_rand IS NULL THEN
      RETURN NULL;
    END IF;
    v_erreicht := v_erreicht || v_rand;
    v_von := v_von || v_rand_von;
  END LOOP;
  v_schritt := v_von[array_position(v_erreicht, p_predecessor_id)];
  WHILE v_schritt <> p_successor_id LOOP
    v_namen := v_namen || app.workflow_step_label_text(v_schritt);
    v_schritt := v_von[array_position(v_erreicht, v_schritt)];
  END LOOP;
  RETURN v_namen;
END;
$function$;
