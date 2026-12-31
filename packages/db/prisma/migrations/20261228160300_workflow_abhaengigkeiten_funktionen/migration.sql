-- WORKFLOW-DEPENDENCY-001 / ACCESS-CLIENT-MODE-001.
--
-- Eine Abhängigkeit verbindet immer Schritte verschiedener Mandanten. Kreissuche,
-- Bereitschaft und Bezeichnungen dürfen deshalb nicht davon abhängen, welche davon die
-- handelnde Person öffnen darf: Fehlte ihr eine Verbindung, bliebe ein Kreis unerkannt
-- oder gälte ein Schritt als bereit.
--
-- Zugleich nennt app.workflow_step_label nicht mehr jeden Schritt der Kanzlei, sondern
-- nur solche, die die Person selbst öffnen darf oder von denen ein ihr zugänglicher
-- Schritt unmittelbar abhängt. Schritte auf dem Weg eines Kreises nennt nur die
-- Kreissuche, die Zugriff auf beide gewählten Schritte verlangt.
BEGIN;

-- Bausteine der folgenden Funktionen, für die Anwendung nicht ausführbar.
CREATE FUNCTION app.workflow_step_label_text(p_item_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT concat_ws(' · ', client.name, instance.name, item.title)
         || COALESCE(' (Ansprechpartner: ' || kontakt.namen || ')', '')
    FROM public.workflow_item item
    JOIN public.workflow_instance instance ON instance.id = item.instance_id
    JOIN public.client client ON client.id = instance.client_id
   CROSS JOIN LATERAL (
     -- Wer den Schritt bearbeitet, dann die Zuständigen des Mandanten; nur wer aktiv
     -- ist und die Akte öffnen darf. Bleibt niemand, ADMIN und PARTNER.
     SELECT string_agg(staff.full_name, ', ' ORDER BY person.rang, person.seit, staff.id) AS namen
       FROM (
         SELECT kandidat.staff_id, min(kandidat.rang) AS rang, min(kandidat.seit) AS seit,
                min(min(kandidat.rang)) OVER () AS erster_rang
           FROM (
             SELECT item.assignee_staff_id AS staff_id, 0 AS rang, NULL::timestamp AS seit
             UNION ALL
             SELECT responsibility.staff_id, 1, responsibility.created_at
               FROM public.client_responsibility responsibility
              WHERE responsibility.tenant_id = instance.tenant_id
                AND responsibility.client_id = client.id
             UNION ALL
             -- role.staff_user_id statt leitung.id: So prüft PostgreSQL den Zugriff erst nach der Rolle.
             SELECT role.staff_user_id, 2, NULL
               FROM public.staff_user leitung
               JOIN public.staff_role role ON role.staff_user_id = leitung.id
              WHERE leitung.tenant_id = instance.tenant_id
                AND role.role IN ('ADMIN', 'PARTNER')
           ) kandidat
          WHERE app.notification_recipient_has_access(
                  instance.tenant_id, kandidat.staff_id, client.id)
          GROUP BY kandidat.staff_id
       ) person
       JOIN public.staff_user staff ON staff.id = person.staff_id
      WHERE person.rang < 2 OR person.erster_rang = 2
   ) kontakt
   WHERE item.id = p_item_id
     AND instance.tenant_id = app.current_tenant_id()
$function$;
REVOKE ALL ON FUNCTION app.workflow_step_label_text(uuid) FROM PUBLIC;

CREATE FUNCTION app.workflow_step_accessible(p_item_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.current_actor_type() = 'STAFF' AND EXISTS (
    SELECT 1
      FROM public.workflow_item item
      JOIN public.workflow_instance instance ON instance.id = item.instance_id
     WHERE item.id = p_item_id
       AND instance.tenant_id = app.current_tenant_id()
       AND app.notification_recipient_has_access(
             instance.tenant_id, app.current_actor_id(), instance.client_id)
  )
$function$;
REVOKE ALL ON FUNCTION app.workflow_step_accessible(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.workflow_step_label(p_item_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.workflow_step_label_text(p_item_id)
   WHERE app.current_actor_type() = 'SYSTEM'
      OR app.workflow_step_accessible(p_item_id)
      OR EXISTS (
        SELECT 1 FROM public.workflow_dependency dependency
         WHERE dependency.predecessor_item_id = p_item_id
           AND app.workflow_step_accessible(dependency.successor_item_id)
      )
$function$;

-- Verbindungen, deren abhängigen Schritt die Person öffnen darf, neueste zuerst.
CREATE FUNCTION app.workflow_dependency_list()
 RETURNS TABLE(dependency_id uuid, predecessor_item_id uuid, successor_item_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT dependency.id, dependency.predecessor_item_id, dependency.successor_item_id
    FROM public.workflow_dependency dependency
   WHERE dependency.tenant_id = app.current_tenant_id()
     AND app.workflow_step_accessible(dependency.successor_item_id)
   ORDER BY dependency.created_at DESC, dependency.id
$function$;
REVOKE ALL ON FUNCTION app.workflow_dependency_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workflow_dependency_list() TO taxtronik_app, taxtronik_owner;

-- Ob ein Vorgang Verbindungen hat, gleich zu wessen Mandanten; sein Jahr bleibt dann fest.
CREATE FUNCTION app.workflow_instance_linked(p_instance_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.workflow_item item
      JOIN public.workflow_dependency dependency
        ON item.id IN (dependency.predecessor_item_id, dependency.successor_item_id)
     WHERE item.instance_id = p_instance_id
       AND app.workflow_step_accessible(item.id)
  )
$function$;
REVOKE ALL ON FUNCTION app.workflow_instance_linked(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workflow_instance_linked(uuid) TO taxtronik_app, taxtronik_owner;

-- Hängt die gewählte Vorleistung schon vom abhängigen Schritt ab? NULL heißt nein, sonst
-- die Schritte auf dem kürzesten Weg dazwischen, beginnend bei der Vorleistung; leer,
-- wenn nichts dazwischenliegt.
CREATE FUNCTION app.workflow_dependency_cycle(p_predecessor_id uuid, p_successor_id uuid)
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
REVOKE ALL ON FUNCTION app.workflow_dependency_cycle(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workflow_dependency_cycle(uuid, uuid) TO taxtronik_app, taxtronik_owner;

COMMIT;
