-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- GwG-Akte, Personenbezüge, Einladungen, Risikoanalyse und Recherche.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100500_mandantengrenze_gwg_risiko.sql.
BEGIN;

-- gwg_check
DROP POLICY gwg_check_isolation ON public.gwg_check;
CREATE POLICY gwg_check_staff_system ON public.gwg_check
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = gwg_check.client_id)
  );

-- gwg_beneficial_owner
DROP POLICY gwg_beneficial_owner_isolation ON public.gwg_beneficial_owner;
CREATE POLICY gwg_beneficial_owner_staff_system ON public.gwg_beneficial_owner
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_beneficial_owner.gwg_check_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_beneficial_owner.gwg_check_id)
  );

-- gwg_id_document
DROP POLICY gwg_id_document_isolation ON public.gwg_id_document;
CREATE POLICY gwg_id_document_staff_system ON public.gwg_id_document
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_id_document.gwg_check_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_id_document.gwg_check_id)
  );

-- gwg_representative
-- Behält ihren Namen: Die GwG-Invariante 043 prüft ihn bei jedem Deployment, auch dem älteren Stand.
DROP POLICY gwg_representative_isolation ON public.gwg_representative;
CREATE POLICY gwg_representative_isolation ON public.gwg_representative
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_representative.gwg_check_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_check parent WHERE parent.id = gwg_representative.gwg_check_id)
  );

-- gwg_onboarding_invite
DROP POLICY gwg_invite_isolation ON public.gwg_onboarding_invite;
CREATE POLICY gwg_onboarding_invite_staff_system ON public.gwg_onboarding_invite
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = gwg_onboarding_invite.client_id)
  );

-- gwg_onboarding_draft
DROP POLICY gwg_onboarding_draft_isolation ON public.gwg_onboarding_draft;
CREATE POLICY gwg_onboarding_draft_staff_system ON public.gwg_onboarding_draft
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_onboarding_invite parent WHERE parent.id = gwg_onboarding_draft.invite_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_onboarding_invite parent WHERE parent.id = gwg_onboarding_draft.invite_id)
  );

-- gwg_person_anchor
DROP POLICY gwg_person_anchor_isolation ON public.gwg_person_anchor;
CREATE POLICY gwg_person_anchor_staff_system ON public.gwg_person_anchor
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = gwg_person_anchor.client_id)
  );

-- gwg_person_link
-- Verbindet Personen zweier Mandanten; beide müssen offenstehen (GWG-PERSON-LINKS-001).
DROP POLICY gwg_person_link_isolation ON public.gwg_person_link;
CREATE POLICY gwg_person_link_staff_system ON public.gwg_person_link
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_person_anchor source WHERE source.id = gwg_person_link.from_anchor_id)
    AND EXISTS (SELECT 1 FROM public.gwg_person_anchor target WHERE target.id = gwg_person_link.to_anchor_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.gwg_person_anchor source WHERE source.id = gwg_person_link.from_anchor_id)
    AND EXISTS (SELECT 1 FROM public.gwg_person_anchor target WHERE target.id = gwg_person_link.to_anchor_id)
  );

-- risk_analysis
-- Ohne Mandant nur Altbestand oder Rest eines gelöschten Mandanten: Leitung und Systemprozesse.
DROP POLICY risk_analysis_isolation ON public.risk_analysis;
CREATE POLICY risk_analysis_staff_system ON public.risk_analysis
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE
      WHEN client_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
      ELSE CASE (SELECT app.client_scope())
        WHEN 'ALL' THEN true
        WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
        WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
        ELSE false
      END
        AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = risk_analysis.client_id)
    END
  );

-- risk_marking
DROP POLICY risk_marking_isolation ON public.risk_marking;
CREATE POLICY risk_marking_staff_system ON public.risk_marking
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.risk_analysis parent WHERE parent.id = risk_marking.analysis_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.risk_analysis parent WHERE parent.id = risk_marking.analysis_id)
  );

-- risk_research_request
DROP POLICY risk_research_request_isolation ON public.risk_research_request;
CREATE POLICY risk_research_request_staff_system ON public.risk_research_request
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.risk_analysis parent WHERE parent.id = risk_research_request.analysis_id)
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.risk_analysis parent WHERE parent.id = risk_research_request.analysis_id)
  );

-- risk_research_result
-- Ohne Auftrag und Markierung ist der Mandant unbekannt, auch nach dem Löschen der Markierung eines
-- vertraulichen Mandanten: nur Leitung und Systemprozesse.
DROP POLICY risk_research_result_isolation ON public.risk_research_result;
CREATE POLICY risk_research_result_staff_system ON public.risk_research_result
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND CASE
      WHEN research_request_id IS NULL AND marking_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
      ELSE (research_request_id IS NULL
          OR EXISTS (SELECT 1 FROM public.risk_research_request research WHERE research.id = risk_research_result.research_request_id))
        AND (marking_id IS NULL
          OR EXISTS (SELECT 1 FROM public.risk_marking marking WHERE marking.id = risk_research_result.marking_id))
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND CASE
      WHEN research_request_id IS NULL AND marking_id IS NULL THEN (SELECT app.client_scope()) = 'ALL'
      ELSE (research_request_id IS NULL
          OR EXISTS (SELECT 1 FROM public.risk_research_request research WHERE research.id = risk_research_result.research_request_id))
        AND (marking_id IS NULL
          OR EXISTS (SELECT 1 FROM public.risk_marking marking WHERE marking.id = risk_research_result.marking_id))
    END
  );

COMMIT;
