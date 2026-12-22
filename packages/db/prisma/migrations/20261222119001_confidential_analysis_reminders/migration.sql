-- RISK-CONFIDENTIAL-ANALYSIS-001 / RISK-ARCHIVE-SNAPSHOT-001.
--
-- Eine Delegation schrieb Begriff, Normanker und das wörtliche Zitat der Markierung in
-- die Wiedervorlage, eine Stichprobe den Titel der Analyse. Wiedervorlagen lesen alle mit
-- Mandantenzugriff; bei vertraulichen Subsumtionen gehört nichts davon hinein. Neue
-- Delegationen und Stichproben formuliert die Anwendung neutral.
--
-- Diese Funktion bereinigt die vorhandenen Wiedervorlagen einer Subsumtion: Aufträge
-- (auch erledigte und Folgestufen) und Stichproben. Sie ersetzt nur die von der Anwendung
-- erzeugten Angaben. Auftragstext und Verweis bleiben, von Hand geschriebene Betreffe
-- und Texte ebenso. Sie läuft beim Kennzeichnen in derselben Transaktion und gibt die
-- Zahl der geänderten Zeilen für den Auditnachweis zurück. RLS gilt für die aufrufende
-- Rolle.
--
-- Bestand: Einmalig für alle bereits vertraulichen Subsumtionen. Die entfernten Angaben
-- stehen weiterhin an der Markierung; Zugewiesene erreichen sie über den Verweis.
-- Rollender Betrieb: Eine noch laufende ältere Web-Version schreibt weiter die alte Form;
-- erneutes Aufheben und Setzen der Vertraulichkeit bereinigt solche Nachzügler.
BEGIN;

CREATE OR REPLACE FUNCTION app.neutralize_confidential_risk_reminders(p_tenant_id uuid, p_analysis_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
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
REVOKE ALL ON FUNCTION app.neutralize_confidential_risk_reminders(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.neutralize_confidential_risk_reminders(uuid, uuid)
  TO taxtronik_app, taxtronik_owner;

SELECT app.neutralize_confidential_risk_reminders(a.tenant_id, a.id)
  FROM public.risk_analysis a
 WHERE a.vertraulich;

COMMIT;
