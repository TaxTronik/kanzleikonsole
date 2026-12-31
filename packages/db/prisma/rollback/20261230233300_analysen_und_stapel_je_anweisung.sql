-- Rücknahme zu 20261230233300_analysen_und_stapel_je_anweisung: beide Prüfungen wieder je Zeile.
-- Wer welche Zeile sieht oder schreiben darf, ändert sich weder durch die Migration noch durch
-- die Rücknahme.
-- Die neuen Funktionen bleiben: Mit ihnen gingen auch die Rechte verloren, die spätere
-- Migrationen darauf vergeben. Ohne Policy und Trigger ruft sie niemand auf.
BEGIN;

CREATE FUNCTION app.risk_analysis_documents_visible(p_tenant_id uuid, p_analysis_id uuid)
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
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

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
  v_confidential BOOLEAN;
  v_treffer UUID[];
BEGIN
  -- Nur aktive Kanzleipersonen des Tenants aus dem Kontext, kein Prüferkonto; Tenant und Akteur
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
          AND staff.account_kind = 'STAFF'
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
  -- Ebenso document_internal_confidential_scope.
  v_confidential := app.confidential_document_access(v_tenant_id);
  -- Teilstringsuche wie die Listenabfrage (containsIgnoringCase): LIKE-Metazeichen
  -- gelten wörtlich.
  v_pattern := '%' || replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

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
         -- document_internal_confidential_scope, document_confidential_analysis_scope
         -- und document_mandate_artifact_scope.
         AND (NOT doc.requires_payroll_access OR v_payroll)
         AND (NOT doc.vertraulich OR v_confidential)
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

ALTER POLICY document_confidential_analysis_scope ON public.document
  USING (analysis_id IS NULL OR app.risk_analysis_documents_visible(tenant_id, analysis_id))
  WITH CHECK (analysis_id IS NULL OR app.risk_analysis_documents_visible(tenant_id, analysis_id));


CREATE FUNCTION app.portal_inbox_consumed_batch(p_batch_id uuid, p_tenant_id uuid, p_client_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.portal_inbox_contact_access(p_tenant_id, p_client_id)
    AND EXISTS (
      SELECT 1 FROM public.portal_inbox_upload_batch batch
      WHERE batch.id = p_batch_id
        AND batch.tenant_id = p_tenant_id
        AND batch.client_id = p_client_id
        AND batch.status = 'CONSUMED'
    )
$function$;
REVOKE ALL ON FUNCTION app.portal_inbox_consumed_batch(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_inbox_consumed_batch(uuid, uuid, uuid)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

ALTER POLICY portal_inbox_attachment_contact_select ON public.portal_inbox_attachment
  USING (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    OR (
      tenant_id = (SELECT app.current_tenant_id())
      AND client_id = (SELECT app.contact_inbox_client_id())
      AND message_id IS NOT NULL
      AND scan_status = 'CLEAN'
      AND decision IN ('PENDING_REVIEW', 'ACCEPTED')
      AND app.portal_inbox_consumed_batch(batch_id, tenant_id, client_id)
    )
  );

COMMIT;
