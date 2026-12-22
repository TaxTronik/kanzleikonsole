-- Fachkatalog: ACCESS-SEARCH-SCOPE-001
--
-- Prozentzeichen, Unterstrich und Backslash in Suchbegriffen gelten wörtlich.
-- Die drei Kandidatenfunktionen der Dokumentenseite und des Posteingangs setzten
-- den Begriff bisher unverändert in ihr ILIKE-Muster ein: Die Suche nach „_“ traf
-- jeden Titel. Sie maskieren jetzt wie app.staff_search_candidates; die Anwendung
-- maskiert im selben Schritt ihre `contains`-Filter (packages/db/src/like-pattern.ts,
-- containsIgnoringCase) und übergibt der Funktion weiter den Begriff der Eingabe.
--
-- Signatur, Rechte und Trefferregel bleiben gleich. Das vorige Image übergibt
-- denselben Begriff und schränkt die Kandidaten zusätzlich mit seinem
-- unmaskierten Filter ein: Es zeigt bei „%“ und „_“ bereits die genaueren Treffer.
--
-- Rückbau: die Zeile `v_pattern := …` auf '%' || p_query || '%' zurücksetzen.
--
-- Kanonische Quellen: packages/db/prisma/sql/functions (gleichnamige Dateien).
BEGIN;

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

CREATE OR REPLACE FUNCTION app.portal_inbox_contact_search_candidates(p_query text, p_topic text, p_status text, p_attention text, p_limit integer)
 RETURNS TABLE(thread_id uuid, ueberlauf boolean)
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
  v_client_id UUID;
  v_client_name TEXT;
  v_pattern TEXT;
  v_treffer UUID[];
BEGIN
  IF v_tenant_id IS NULL
     OR p_query IS NULL
     OR app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' THEN
    RETURN;
  END IF;
  -- Mandant ausschließlich über den Kontakt aus dem Kontext, mit denselben
  -- Bedingungen wie app.portal_inbox_contact_access (Policy
  -- portal_inbox_thread_contact_select): aktiver Kontakt, aktives, nicht
  -- beendetes und nicht anonymisiertes Mandat, Nachrichtenfach eingeschaltet.
  SELECT contact.client_id, client.name
    INTO v_client_id, v_client_name
    FROM public.client_contact contact
    JOIN public.client client
      ON client.id = contact.client_id
     AND client.tenant_id = contact.tenant_id
    JOIN public.tenant_setting setting
      ON setting.tenant_id = contact.tenant_id
     AND setting.key = 'portal.features'
   WHERE contact.id = v_actor_id
     AND contact.tenant_id = v_tenant_id
     AND contact.active
     AND client.allow_active
     AND client.mandate_ended_at IS NULL
     AND client.anonymized_at IS NULL
     AND setting.value ->> 'clientInbox' = 'true';
  IF v_client_id IS NULL THEN
    RETURN;
  END IF;
  -- Teilstringsuche wie die Listenabfrage (containsIgnoringCase): LIKE-Metazeichen
  -- gelten wörtlich.
  v_pattern := '%' || replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  -- Suchfelder des Portals (inboxMetadataSearch(query, 'portal')): Betreff und
  -- der eigene Mandantenname, der dann alle Threads trifft. Keine internen
  -- Kanzleikennungen.
  SELECT array_agg(geordnet.id ORDER BY geordnet.last_message_at DESC, geordnet.id DESC)
    INTO v_treffer
    FROM (
      SELECT thread.id, thread.last_message_at
        FROM public.portal_inbox_thread thread
       WHERE thread.tenant_id = v_tenant_id
         AND thread.client_id = v_client_id
         AND (v_client_name ILIKE v_pattern OR thread.subject ILIKE v_pattern)
         AND (p_topic IS NULL OR thread.topic::text = p_topic)
         AND (p_status IS NULL OR thread.status::text = p_status)
         AND (p_attention IS NULL OR thread.attention::text = p_attention)
       ORDER BY thread.last_message_at DESC, thread.id DESC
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

CREATE OR REPLACE FUNCTION app.portal_inbox_staff_search_candidates_v2(p_query text, p_topic text, p_status text, p_attention text, p_scope text, p_limit integer)
 RETURNS TABLE(thread_id uuid, ueberlauf boolean)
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
  v_treffer UUID[];
BEGIN
  -- Teilbedingungen von app.portal_inbox_staff_access, die nicht vom Mandanten
  -- abhängen: Tenant des Kontexts, Kanzleiperson, Posteingangsrecht. Der
  -- Bearbeiter für „Meine Arbeit“ kommt wie der Tenant nur aus dem Kontext.
  IF v_tenant_id IS NULL
     OR p_query IS NULL
     OR p_scope IS NULL
     OR p_scope NOT IN ('mine', 'team', 'all')
     OR app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR NOT app.expansion_staff_permission(v_tenant_id, v_actor_id, 'PORTAL_INBOX_MANAGE') THEN
    RETURN;
  END IF;
  -- Teilstringsuche wie die Listenabfrage (containsIgnoringCase): LIKE-Metazeichen
  -- gelten wörtlich.
  v_pattern := '%' || replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  -- Alle Treffer derselben Felder und Filter wie die Staff-Liste
  -- (inboxMetadataSearch, Thema, Status, Zug, Arbeitsbereich), über den
  -- Betreff-Trigramindex beziehungsweise die Mandanten-Trigramindizes.
  WITH treffer AS MATERIALIZED (
    SELECT thread.id, thread.client_id, thread.last_message_at
      FROM public.portal_inbox_thread thread
     WHERE thread.tenant_id = v_tenant_id
       AND thread.subject ILIKE v_pattern
       AND (p_topic IS NULL OR thread.topic::text = p_topic)
       AND (p_status IS NULL OR thread.status::text = p_status)
       AND (p_attention IS NULL OR thread.attention::text = p_attention)
       AND (p_scope = 'all'
         OR (p_scope = 'mine' AND thread.assigned_staff_id = v_actor_id)
         OR (p_scope = 'team' AND thread.assigned_staff_id IS NULL))
    UNION
    SELECT thread.id, thread.client_id, thread.last_message_at
      FROM public.client client
      JOIN public.portal_inbox_thread thread
        ON thread.tenant_id = client.tenant_id
       AND thread.client_id = client.id
     WHERE client.tenant_id = v_tenant_id
       AND (client.name ILIKE v_pattern
         OR client.datev_no ILIKE v_pattern
         OR client.addison_no ILIKE v_pattern)
       AND (p_topic IS NULL OR thread.topic::text = p_topic)
       AND (p_status IS NULL OR thread.status::text = p_status)
       AND (p_attention IS NULL OR thread.attention::text = p_attention)
       AND (p_scope = 'all'
         OR (p_scope = 'mine' AND thread.assigned_staff_id = v_actor_id)
         OR (p_scope = 'team' AND thread.assigned_staff_id IS NULL))
  ),
  -- Eigene materialisierte Stufe: Sonst schiebt der Planer die
  -- Zugriffsfunktion unter das DISTINCT und ruft sie je Thread auf.
  kandidat AS MATERIALIZED (
    SELECT DISTINCT treffer.client_id FROM treffer
  ),
  -- Restliche Teilbedingung der Staff-Policy (Mandantenzugriff wie in
  -- app.portal_inbox_staff_access) und der Mandatsstatus der Liste, je Mandant
  -- der Treffer einmal ausgewertet statt je Thread.
  mandant AS MATERIALIZED (
    SELECT kandidat.client_id
      FROM kandidat
      JOIN public.client client
        ON client.tenant_id = v_tenant_id
       AND client.id = kandidat.client_id
     WHERE client.allow_active
       AND client.anonymized_at IS NULL
       AND client.mandate_ended_at IS NULL
       AND app.notification_staff_can_access_client(v_tenant_id, v_actor_id, kandidat.client_id)
  )
  SELECT array_agg(geordnet.id ORDER BY geordnet.last_message_at DESC, geordnet.id DESC)
    INTO v_treffer
    FROM (
      SELECT treffer.id, treffer.last_message_at
        FROM treffer
        JOIN mandant ON mandant.client_id = treffer.client_id
       ORDER BY treffer.last_message_at DESC, treffer.id DESC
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
