-- Rücknahme von Migration 20261229100500_mandantengrenze_gwg_risiko: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- gwg_check
DROP POLICY gwg_check_staff_system ON public.gwg_check;
CREATE POLICY gwg_check_isolation ON public.gwg_check
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- gwg_beneficial_owner
DROP POLICY gwg_beneficial_owner_staff_system ON public.gwg_beneficial_owner;
CREATE POLICY gwg_beneficial_owner_isolation ON public.gwg_beneficial_owner
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_beneficial_owner.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_beneficial_owner.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- gwg_id_document
DROP POLICY gwg_id_document_staff_system ON public.gwg_id_document;
CREATE POLICY gwg_id_document_isolation ON public.gwg_id_document
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_id_document.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_id_document.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- gwg_representative
DROP POLICY gwg_representative_isolation ON public.gwg_representative;
CREATE POLICY gwg_representative_isolation ON public.gwg_representative
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_representative.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM gwg_check gc
  WHERE ((gc.id = gwg_representative.gwg_check_id) AND (gc.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- gwg_onboarding_invite
DROP POLICY gwg_onboarding_invite_staff_system ON public.gwg_onboarding_invite;
CREATE POLICY gwg_invite_isolation ON public.gwg_onboarding_invite
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- gwg_onboarding_draft
DROP POLICY gwg_onboarding_draft_staff_system ON public.gwg_onboarding_draft;
CREATE POLICY gwg_onboarding_draft_isolation ON public.gwg_onboarding_draft
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- gwg_person_anchor
DROP POLICY gwg_person_anchor_staff_system ON public.gwg_person_anchor;
CREATE POLICY gwg_person_anchor_isolation ON public.gwg_person_anchor
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- gwg_person_link
DROP POLICY gwg_person_link_staff_system ON public.gwg_person_link;
CREATE POLICY gwg_person_link_isolation ON public.gwg_person_link
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- risk_analysis
DROP POLICY risk_analysis_staff_system ON public.risk_analysis;
CREATE POLICY risk_analysis_isolation ON public.risk_analysis
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- risk_marking
DROP POLICY risk_marking_staff_system ON public.risk_marking;
CREATE POLICY risk_marking_isolation ON public.risk_marking
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- risk_research_request
DROP POLICY risk_research_request_staff_system ON public.risk_research_request;
CREATE POLICY risk_research_request_isolation ON public.risk_research_request
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- risk_research_result
DROP POLICY risk_research_result_staff_system ON public.risk_research_result;
CREATE POLICY risk_research_result_isolation ON public.risk_research_result
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

COMMIT;
