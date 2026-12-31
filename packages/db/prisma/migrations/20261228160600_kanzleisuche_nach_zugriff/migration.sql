-- Fachkatalog: ACCESS-SEARCH-SCOPE-001, ACCESS-CLIENT-MODE-001
--
-- Die Kandidatensuche umgeht die Zeilensicherheit, damit ILIKE die Trigram-Indizes
-- nutzt, und lieferte bisher Kennungen aus allen Mandanten der Kanzlei, auch in einem
-- Portalkontext. Gefiltert hat erst die zweite Stufe. Jetzt gilt der Mandantenzugriff
-- der handelnden Person schon hier; andere Akteurarten, gesperrte Personen und
-- Prüferkonten erhalten nichts. Auswertungen, Lohn- und Mandatsunterlagen filtert
-- weiter die zweite Stufe unter der Zeilensicherheit.
BEGIN;

CREATE OR REPLACE FUNCTION app.staff_search_candidates(p_kind text, p_term text, p_limit integer, p_offset integer)
 RETURNS TABLE(candidate_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_actor_id UUID := app.current_actor_id();
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset INTEGER := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 1000);
  v_pattern TEXT;
  v_scope TEXT;
  v_own UUID[];
  v_list UUID[] := '{}';
BEGIN
  IF v_tenant_id IS NULL OR p_term IS NULL
     OR app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN;
  END IF;

  -- Mandantenzugriff einmal je Aufruf: ALL = Leitung, ONLY = nur v_list
  -- (RESTRICTED), EXCEPT = alle außer v_list (vertrauliche ohne Zuständigkeit).
  SELECT CASE
           WHEN EXISTS (
             SELECT 1 FROM public.staff_role role
              WHERE role.staff_user_id = staff.id AND role.role IN ('ADMIN', 'PARTNER')
           ) THEN 'ALL'
           WHEN EXISTS (
             SELECT 1 FROM public.tenant_setting setting
              WHERE setting.tenant_id = v_tenant_id
                AND setting.key = 'access'
                AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
           ) THEN 'ONLY'
           ELSE 'EXCEPT'
         END
    INTO v_scope
    FROM public.staff_user staff
   WHERE staff.id = v_actor_id
     AND staff.tenant_id = v_tenant_id
     AND staff.active
     AND staff.account_kind = 'STAFF';
  IF v_scope IS NULL THEN
    RETURN;
  END IF;
  IF v_scope <> 'ALL' THEN
    v_own := ARRAY(
      SELECT responsibility.client_id
        FROM public.client_responsibility responsibility
       WHERE responsibility.tenant_id = v_tenant_id
         AND responsibility.staff_id = v_actor_id
         AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
    );
    v_list := CASE v_scope
      WHEN 'ONLY' THEN v_own
      ELSE ARRAY(
        SELECT c.id
          FROM public.client c
         WHERE c.tenant_id = v_tenant_id AND c.vertraulich AND c.id <> ALL (v_own)
      )
    END;
  END IF;

  -- Teilstringsuche wie Prisma `contains`: LIKE-Metazeichen wörtlich; ein
  -- leerer Begriff trifft wie dort alles.
  v_pattern := '%' || replace(replace(replace(p_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  CASE p_kind
    WHEN 'client' THEN
      RETURN QUERY
        SELECT c.id
          FROM public.client c
         WHERE c.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN c.id = ANY (v_list)
                 ELSE c.id <> ALL (v_list)
               END
           AND (c.name ILIKE v_pattern OR c.datev_no ILIKE v_pattern
             OR c.addison_no ILIKE v_pattern OR c.vat_id ILIKE v_pattern)
         ORDER BY c.name, c.id
         LIMIT v_limit OFFSET v_offset;
    WHEN 'request' THEN
      RETURN QUERY
        SELECT r.id
          FROM public.request r
         WHERE r.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN r.client_id = ANY (v_list)
                 ELSE r.client_id <> ALL (v_list)
               END
           AND (r.title ILIKE v_pattern OR r.description ILIKE v_pattern)
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT v_limit OFFSET v_offset;
    WHEN 'document' THEN
      RETURN QUERY
        SELECT d.id
          FROM public.document d
         WHERE d.tenant_id = v_tenant_id
           AND d.deleted_at IS NULL
           -- Kanzleidokumente ohne Mandant; vertrauliche sieht nur die Leitung.
           AND (NOT d.vertraulich OR v_scope = 'ALL')
           AND (d.client_id IS NULL OR CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN d.client_id = ANY (v_list)
                 ELSE d.client_id <> ALL (v_list)
               END)
           AND d.title ILIKE v_pattern
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT v_limit OFFSET v_offset;
    WHEN 'invoice' THEN
      RETURN QUERY
        SELECT i.id
          FROM public.invoice i
         WHERE i.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN i.client_id = ANY (v_list)
                 ELSE i.client_id <> ALL (v_list)
               END
           AND (i.number ILIKE v_pattern OR i.subject ILIKE v_pattern)
         ORDER BY i.issue_date DESC, i.id DESC
         LIMIT v_limit OFFSET v_offset;
    ELSE
      RETURN;
  END CASE;
END;
$function$;

REVOKE ALL ON FUNCTION app.staff_search_candidates(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_search_candidates(text, text, integer, integer) TO taxtronik_app;

COMMIT;
