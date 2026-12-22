-- RISK-CONFIDENTIAL-ANALYSIS-001 / RISK-ARCHIVE-SNAPSHOT-001 / ACCESS-TENANT-RLS-001.
--
-- Dokumente im Aktenregal einer vertraulichen Subsumtion tragen den Fall schon im
-- Titel. Die Detailseite kürzte den Sachverhalt, die Dokumentenliste des Mandanten,
-- die Titelsuche und der direkte Abruf zeigten sie aber allen mit Mandantenzugriff.
--
-- Eine RESTRICTIVE-Policy begrenzt sie für Kanzleipersonen auf die volle Stufe:
-- ADMIN, PARTNER oder am Mandanten als HAUPTBEARBEITER oder BERUFSTRAEGER zugeordnet.
-- Das ist dieselbe Regel wie canWriteClientTx in der Anwendung. Nur an einer Markierung
-- Zugewiesene zählen nicht dazu. document_version folgt über document_version_isolation.
-- SYSTEM und Mandantenkontakte sind nicht betroffen; für Kontakte entscheidet weiterhin
-- die ausdrückliche Freigabe. Ohne Personenbezug (Akteurtyp fehlt) bleibt es gesperrt.
--
-- Die Titelsuche läuft ohne RLS und wiederholt deshalb die Bedingung.
BEGIN;

CREATE OR REPLACE FUNCTION app.risk_analysis_documents_visible(p_tenant_id uuid, p_analysis_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id() AND (
    app.current_actor_type() IN ('SYSTEM', 'CLIENT_CONTACT')
    OR NOT EXISTS (
      SELECT 1 FROM public.risk_analysis a
       WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id AND a.vertraulich
    )
    OR EXISTS (
      SELECT 1
        FROM public.risk_analysis a
        JOIN public.staff_user s
          ON s.id = app.current_actor_id() AND s.tenant_id = a.tenant_id AND s.active
       WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id
         AND (
           EXISTS (
             SELECT 1 FROM public.staff_role r
              WHERE r.staff_user_id = s.id AND r.role IN ('ADMIN', 'PARTNER')
           )
           OR EXISTS (
             SELECT 1 FROM public.client_responsibility c
              WHERE c.tenant_id = a.tenant_id AND c.client_id = a.client_id
                AND c.staff_id = s.id AND c.role IN ('HAUPTBEARBEITER', 'BERUFSTRAEGER')
           )
         )
    )
  )
$function$;
REVOKE ALL ON FUNCTION app.risk_analysis_documents_visible(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.risk_analysis_documents_visible(uuid, uuid)
  TO taxtronik_app, taxtronik_owner;

DROP POLICY IF EXISTS document_confidential_analysis_scope ON public.document;
CREATE POLICY document_confidential_analysis_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (analysis_id IS NULL OR app.risk_analysis_documents_visible(tenant_id, analysis_id))
  WITH CHECK (analysis_id IS NULL OR app.risk_analysis_documents_visible(tenant_id, analysis_id));

CREATE OR REPLACE FUNCTION app.document_title_search_candidates(p_client_id uuid, p_folder_id uuid, p_deleted boolean, p_query text, p_limit integer)
 RETURNS TABLE(document_id uuid, ueberlauf boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_actor_id UUID := app.current_actor_id();
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 1), 1), 1000);
  v_pattern TEXT;
  v_payroll BOOLEAN;
  v_treffer UUID[];
BEGIN
  -- Nur aktive Kanzleipersonen des Tenants aus dem Kontext; Tenant und Akteur
  -- kommen nie aus Parametern.
  IF v_tenant_id IS NULL
     OR p_query IS NULL
     OR p_deleted IS NULL
     OR app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR NOT EXISTS (
       SELECT 1
         FROM public.staff_user staff
        WHERE staff.id = v_actor_id
          AND staff.tenant_id = v_tenant_id
          AND staff.active
     ) THEN
    RETURN;
  END IF;
  -- Mandantenscope: dieselbe Zugriffsentscheidung wie canAccessClientTx
  -- (ADMIN/PARTNER, OPEN ohne Vertraulichkeit, sonst Zuständigkeit).
  IF p_client_id IS NOT NULL
     AND NOT app.notification_staff_can_access_client(v_tenant_id, v_actor_id, p_client_id) THEN
    RETURN;
  END IF;
  -- RESTRICTIVE-Policy document_payroll_restriction für Kanzleipersonen: einmal
  -- je Aufruf statt je Zeile.
  v_payroll := app.expansion_staff_permission(v_tenant_id, v_actor_id, 'PAYROLL_MANAGE');
  -- Dasselbe Muster wie Prisma `contains` mit `insensitive`: der Begriff steht
  -- unverändert darin, LIKE-Metazeichen wirken wie in der Listenabfrage.
  v_pattern := '%' || p_query || '%';

  SELECT array_agg(geordnet.id ORDER BY geordnet.created_at DESC, geordnet.id DESC)
    INTO v_treffer
    FROM (
      SELECT doc.id, doc.created_at
        FROM public.document doc
       WHERE doc.tenant_id = v_tenant_id
         AND ((p_client_id IS NULL AND doc.client_id IS NULL) OR doc.client_id = p_client_id)
         AND ((p_folder_id IS NULL AND doc.folder_id IS NULL) OR doc.folder_id = p_folder_id)
         AND ((p_deleted AND doc.deleted_at IS NOT NULL) OR (NOT p_deleted AND doc.deleted_at IS NULL))
         AND doc.title ILIKE v_pattern
         -- Teilbedingungen der RESTRICTIVE-Policies document_payroll_restriction,
         -- document_confidential_analysis_scope und document_mandate_artifact_scope.
         AND (NOT doc.requires_payroll_access OR v_payroll)
         AND (doc.analysis_id IS NULL
           OR app.risk_analysis_documents_visible(doc.tenant_id, doc.analysis_id))
         AND (NOT doc.has_mandate_artifact
           OR app.mandate_artifact_document_allowed(doc.tenant_id, doc.id::text))
       ORDER BY doc.created_at DESC, doc.id DESC
       LIMIT v_limit + 1
    ) AS geordnet;

  -- Die jüngsten v_limit Treffer in Listenreihenfolge; gibt es mehr, folgt
  -- eine Zeile ueberlauf = true ohne ID.
  RETURN QUERY
    SELECT kandidat.id, FALSE
      FROM unnest(v_treffer[1:v_limit]) WITH ORDINALITY AS kandidat(id, rang)
     ORDER BY kandidat.rang;
  IF COALESCE(cardinality(v_treffer), 0) > v_limit THEN
    RETURN QUERY SELECT NULL::UUID, TRUE;
  END IF;
END;
$function$;

COMMIT;
