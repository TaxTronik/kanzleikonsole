-- RISK-CONFIDENTIAL-ANALYSIS-001 / PORTAL-INBOX-SUBMISSION-001: zwei Zugriffsprüfungen einmal je Anweisung.
--
-- Dokumente vertraulicher Analysen und eingereichte Anlagen im Portal fragten ihre Funktion je
-- Zeile. Eine Liste über 8.000 Dokumente mit Analyse brauchte damit 330 bis 660 ms statt 35 bis
-- 50 ms. Jetzt bestimmen zwei Funktionen die sichtbaren Analysen und die eingereichten Anlagen
-- einmal. Wer welche Zeile sieht oder schreiben darf, bleibt gleich; nur ein Dokument, dessen
-- Analyse zu einem verborgenen, gelöschten oder keinem Mandanten gehört, bleibt wie die Analyse
-- verborgen.
--
-- Rücknahme: packages/db/prisma/rollback/20261230233300_analysen_und_stapel_je_anweisung.sql.
BEGIN;

-- Personal darf die Funktion auch selbst aufrufen. Sie nennt deshalb die sichtbaren Analysen und
-- nicht die verborgenen.
CREATE OR REPLACE FUNCTION app.visible_risk_analysis_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := app.current_tenant_id();
  umfang text := app.client_scope();
  liste uuid[];
BEGIN
  IF umfang IS NULL OR app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN;
  END IF;
  liste := app.client_scope_list();
  RETURN QUERY
    SELECT analysis.id
      FROM public.risk_analysis analysis
     WHERE analysis.tenant_id = kanzlei
       AND CASE umfang
         WHEN 'ALL' THEN TRUE
         -- Nur eigene Mandanten; an ihnen sind auch vertrauliche Analysen sichtbar.
         WHEN 'ONLY' THEN analysis.client_id = ANY (liste)
         -- Analysen ohne Mandant sieht nur die Leitung. Ohne IS NOT NULL hinge das an der Liste:
         -- NULL <> ALL ist bei leerer Liste wahr.
         WHEN 'EXCEPT' THEN analysis.client_id IS NOT NULL
           AND analysis.client_id <> ALL (liste)
           AND (
             NOT analysis.vertraulich
             OR analysis.client_id IN (SELECT app.own_client_id_set())
           )
         ELSE FALSE
       END;
END;
$function$;
REVOKE ALL ON FUNCTION app.visible_risk_analysis_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.visible_risk_analysis_ids() TO taxtronik_app, taxtronik_owner;

ALTER POLICY document_confidential_analysis_scope ON public.document
  USING (
    analysis_id IS NULL
    OR (
      tenant_id = (SELECT app.current_tenant_id())
      AND (
        (SELECT app.current_actor_type()) IN ('SYSTEM', 'CLIENT_CONTACT')
        OR analysis_id IN (SELECT app.visible_risk_analysis_ids())
      )
    )
  )
  WITH CHECK (
    analysis_id IS NULL
    OR (
      tenant_id = (SELECT app.current_tenant_id())
      AND (
        (SELECT app.current_actor_type()) IN ('SYSTEM', 'CLIENT_CONTACT')
        OR analysis_id IN (SELECT app.visible_risk_analysis_ids())
      )
    )
  );

-- Die Titelsuche wiederholt die Regeln der Policies und fragt deshalb dieselbe Funktion.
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
           OR doc.analysis_id IN (SELECT app.visible_risk_analysis_ids()))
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

DROP FUNCTION app.risk_analysis_documents_visible(uuid, uuid);

-- Eingereichte Anlagen des Mandanten, auch die anderer Kontakte: Deren Stapel zeigt die Policy
-- nicht. Die Funktion nennt deshalb die Anlagen und nicht die Stapel.
CREATE OR REPLACE FUNCTION app.contact_submitted_attachment_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT attachment.id
    FROM public.portal_inbox_upload_batch batch
    JOIN public.portal_inbox_attachment attachment ON attachment.batch_id = batch.id
   WHERE batch.tenant_id = (SELECT app.current_tenant_id())
     AND batch.client_id = (SELECT app.contact_inbox_client_id())
     AND batch.status = 'CONSUMED'
     AND attachment.tenant_id = batch.tenant_id
     AND attachment.client_id = batch.client_id
     AND attachment.message_id IS NOT NULL
     AND attachment.scan_status = 'CLEAN'
     AND attachment.decision IN ('PENDING_REVIEW', 'ACCEPTED')
$function$;
REVOKE ALL ON FUNCTION app.contact_submitted_attachment_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_submitted_attachment_ids() TO taxtronik_app, taxtronik_owner;

ALTER POLICY portal_inbox_attachment_contact_select ON public.portal_inbox_attachment
  USING (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    OR id IN (SELECT app.contact_submitted_attachment_ids())
  );

DROP FUNCTION app.portal_inbox_consumed_batch(uuid, uuid, uuid);

COMMIT;
