CREATE OR REPLACE FUNCTION app.neutralize_confidential_risk_reminders(p_tenant_id uuid, p_analysis_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_count INTEGER;
BEGIN
  WITH betroffen AS (
    SELECT r.id,
           regexp_replace(
             r.subject, '(Risiko-Recherche|Quantenlos-Review): .*$', '\1: Vertrauliche Subsumtion'
           ) AS subject,
           -- Erst der Block der Anwendung bis zur Analyse-Zeile (ein altes Zitat kann
           -- umbrechen), dann einzelne Zeilen aus nachträglich bearbeiteten Notizen.
           regexp_replace(
             regexp_replace(
               r.notes, '(^|\n)Begriff: .*?(?=Analyse: ' || p_analysis_id || ')', '\1'
             ),
             '^(Begriff|Normanker|Fundstelle): .*$\n?', '', 'gn'
           ) AS notes
      FROM public.client_reminder r
      JOIN public.risk_analysis a ON a.tenant_id = r.tenant_id AND a.client_id = r.client_id
     WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id
       AND a.vertraulich
       AND a.tenant_id = app.current_tenant_id()
       AND (app.current_actor_type() = 'SYSTEM'
            OR (app.current_actor_type() = 'STAFF'
                AND app.notification_staff_can_access_client(
                      a.tenant_id, app.current_actor_id(), a.client_id)))
       AND (
         strpos(r.notes, 'Analyse: ' || p_analysis_id) > 0
         OR strpos(r.notes, '/subsumtion/' || p_analysis_id) > 0
         OR EXISTS (
           SELECT 1 FROM public.risk_marking m
            WHERE m.tenant_id = a.tenant_id AND m.analysis_id = a.id
              AND (m.id = r.origin_risk_marking_id OR m.reminder_id = r.id)
         )
       )
  )
  UPDATE public.client_reminder r
     SET subject = b.subject, notes = b.notes, updated_at = CURRENT_TIMESTAMP
    FROM betroffen b
   WHERE r.id = b.id AND r.tenant_id = p_tenant_id
     AND (r.subject, r.notes) IS DISTINCT FROM (b.subject, b.notes);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
