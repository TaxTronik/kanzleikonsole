-- ACCESS-INTERNAL-DOCUMENT-001 / ACCESS-TENANT-RLS-001.
--
-- Dokumente ohne Mandant lasen und quittierten bisher alle Personen der Kanzlei;
-- ein Merkmal für vertrauliche gab es nicht. `vertraulich` begrenzt sie auf ADMIN
-- und PARTNER. Vorhandene Dokumente bleiben ohne Kennzeichen, für sie ändert sich
-- nichts, bis die Leitung sie kennzeichnet.
--
-- Die RESTRICTIVE-Policy gilt für jeden Zugriff der Anwendung: Liste, Suche, Abruf,
-- Kenntnisnahme und das Kennzeichnen selbst. document_version folgt über
-- document_version_isolation. Titelsuche und Hinweisprüfung laufen ohne RLS und
-- wiederholen die Bedingung. Bei einem Mandantendokument entscheidet der Zugriff auf
-- den Mandanten; dort ist das Kennzeichen ausgeschlossen. Ebenso am Anhang eines
-- Vorgangs: Dessen Beteiligte sähen den Vorgang, aber nicht mehr den Anhang.
BEGIN;

ALTER TABLE public.document ADD COLUMN vertraulich BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.document ADD CONSTRAINT document_vertraulich_only_internal
  CHECK (
    NOT vertraulich
    OR num_nonnulls(client_id, reminder_id, workflow_item_id, analysis_id) = 0
  );

CREATE OR REPLACE FUNCTION app.confidential_document_access(p_tenant_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id() AND (
    app.current_actor_type() = 'SYSTEM'
    OR (
      app.current_actor_type() = 'STAFF'
      AND EXISTS (
        SELECT 1
          FROM public.staff_user s
          JOIN public.staff_role r ON r.staff_user_id = s.id
         WHERE s.id = app.current_actor_id() AND s.tenant_id = p_tenant_id AND s.active
           AND r.role IN ('ADMIN', 'PARTNER')
      )
    )
  )
$function$;
REVOKE ALL ON FUNCTION app.confidential_document_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.confidential_document_access(uuid)
  TO taxtronik_app, taxtronik_owner;

DROP POLICY IF EXISTS document_internal_confidential_scope ON public.document;
CREATE POLICY document_internal_confidential_scope ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (NOT vertraulich OR app.confidential_document_access(tenant_id))
  WITH CHECK (NOT vertraulich OR app.confidential_document_access(tenant_id));

CREATE OR REPLACE FUNCTION app.document_payroll_scope_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT tid = app.current_tenant_id() AND (
   NOT EXISTS (
     SELECT 1 FROM public.document d
      WHERE d.id = app.canonical_uuid_or_null(did)
        AND d.tenant_id = tid
        AND d.requires_payroll_access
   )
   OR app.current_actor_type() = 'SYSTEM'
   OR (
     app.current_actor_type() = 'STAFF'
     AND app.expansion_staff_permission(tid, app.current_actor_id(), 'PAYROLL_MANAGE')
   )
 ) AND (
   -- Auch der Hinweis auf ein vertrauliches Kanzleidokument nennt dessen Titel.
   NOT EXISTS (
     SELECT 1 FROM public.document d
      WHERE d.id = app.canonical_uuid_or_null(did)
        AND d.tenant_id = tid
        AND d.vertraulich
   )
   OR app.confidential_document_access(tid)
 )
$function$;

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

COMMIT;
