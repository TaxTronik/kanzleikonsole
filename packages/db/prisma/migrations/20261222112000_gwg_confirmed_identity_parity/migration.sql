-- GWG-ACTIVATION-GATE-001 / GWG-REPRESENTATIVE-AUTHORITY-001 / GWG-BENEFICIAL-OWNERS-001.
--
-- app.gwg_check_has_confirmed_identity beurteilt den Ausweis der auftretenden
-- Person jetzt wie die Anwendung (server/gwg/verification.ts). Bisher meldete
-- die Anwendung eine Prüfung als vollständig, und die Freigabe scheiterte erst
-- an der Datenbank; andere Stände nahm nur die Datenbank an.
--
-- 1. Maßgeblich sind die Zeilen in gwg_representative. Der Vergleich mit der
--    Namensliste gwg_check.representative_names entfällt.
-- 2. Der bestätigte Ausweis eines wirtschaftlich Berechtigten zählt, wenn eine
--    Vertretung derselben Prüfung ausdrücklich mit ihm verknüpft ist
--    (linked_beneficial_owner_id).
-- 3. Abgelöste Ausweissätze (superseded_at) zählen nicht.
-- 4. Der Ablauftag wird in Kanzleizeit (Europe/Berlin) verglichen, nicht in der
--    Zeitzone der Sitzung.
-- 5. Vor der Freigabe gelten zusätzlich: höchstens zwei Dateien je Satz und
--    höchstens ein aktiver Ausweissatz je Person. Bereits freigegebene
--    Prüfungen werden daran nicht nachträglich gemessen.
--
-- Der Datenabgleich bildet die Namensliste offener Prüfungen einmalig aus den
-- Vertretungen neu. Freigegebene, beendete und vernichtete Prüfungen bleiben
-- unverändert, ebenso Entwürfe mit offener Einladung: Deren Link ist an den
-- Stand der Prüfung gebunden, und die Einreichung bildet die Liste selbst neu.
--
-- Trigger, Rechte und Eigentümer bleiben.
BEGIN;

CREATE OR REPLACE FUNCTION app.gwg_check_has_confirmed_identity(p_check_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public."gwg_check" gc
      JOIN public."client" c ON c."id" = gc."client_id"
      JOIN public."gwg_id_document" gid ON gid."gwg_check_id" = gc."id"
     WHERE gc."id" = p_check_id
       AND gc."destroyed_at" IS NULL
       AND gid."superseded_at" IS NULL
       AND gid."type" IN ('PERSONALAUSWEIS', 'REISEPASS')
       AND gid."document_set_id" IS NOT NULL
       AND gid."identity_assignment_confirmed_at" IS NOT NULL
       AND gid."identity_assignment_confirmed_by" IS NOT NULL
       AND gid."verified_at" IS NOT NULL
       AND NULLIF(BTRIM(gid."number"), '') IS NOT NULL
       AND NULLIF(BTRIM(gid."issued_by"), '') IS NOT NULL
       AND gid."issue_date" IS NOT NULL
       AND gid."expiry_date" IS NOT NULL
       AND gid."expiry_date" >= (now() AT TIME ZONE 'Europe/Berlin')::date
       AND (
         (
           c."kind" = 'NATPERS'
           AND gid."natural_client_subject_id" = gc."client_id"
           AND gid."beneficial_owner_subject_id" IS NULL
           AND gid."representative_subject_id" IS NULL
         )
         OR (
           c."kind" IN ('JURPERS', 'PERSGES')
           AND gid."natural_client_subject_id" IS NULL
           AND EXISTS (
             SELECT 1
               FROM public."gwg_representative" rep
              WHERE rep."gwg_check_id" = gid."gwg_check_id"
                AND (
                  rep."id" = gid."representative_subject_id"
                  OR rep."linked_beneficial_owner_id" = gid."beneficial_owner_subject_id"
                )
           )
         )
       )
       AND NOT EXISTS (
         SELECT 1
           FROM public."gwg_id_document" member
           LEFT JOIN public."document" evidence
             ON evidence."id" = member."document_id"
          WHERE member."document_set_id" = gid."document_set_id"
            AND (
              member."gwg_check_id" IS DISTINCT FROM gid."gwg_check_id"
              OR member."type" IS DISTINCT FROM gid."type"
              OR member."owner_name" IS DISTINCT FROM gid."owner_name"
              OR member."natural_client_subject_id"
                   IS DISTINCT FROM gid."natural_client_subject_id"
              OR member."beneficial_owner_subject_id"
                   IS DISTINCT FROM gid."beneficial_owner_subject_id"
              OR member."representative_subject_id"
                   IS DISTINCT FROM gid."representative_subject_id"
              OR member."number" IS DISTINCT FROM gid."number"
              OR member."issued_by" IS DISTINCT FROM gid."issued_by"
              OR member."issue_date" IS DISTINCT FROM gid."issue_date"
              OR member."expiry_date" IS DISTINCT FROM gid."expiry_date"
              OR member."verified_at" IS DISTINCT FROM gid."verified_at"
              OR member."identity_assignment_confirmed_at"
                   IS DISTINCT FROM gid."identity_assignment_confirmed_at"
              OR member."identity_assignment_confirmed_by"
                   IS DISTINCT FROM gid."identity_assignment_confirmed_by"
              OR member."document_id" IS NULL
              OR member."identity_assignment_confirmed_at" IS NULL
              OR member."identity_assignment_confirmed_by" IS NULL
              OR member."verified_at" IS NULL
              OR NULLIF(BTRIM(member."number"), '') IS NULL
              OR NULLIF(BTRIM(member."issued_by"), '') IS NULL
              OR member."issue_date" IS NULL
              OR member."expiry_date" IS NULL
              OR member."expiry_date" < (now() AT TIME ZONE 'Europe/Berlin')::date
              OR evidence."id" IS NULL
              OR evidence."tenant_id" IS DISTINCT FROM gc."tenant_id"
              OR evidence."client_id" IS DISTINCT FROM gc."client_id"
              OR evidence."classification" IS DISTINCT FROM 'GWG_EVIDENCE'
              OR NOT EXISTS (
                SELECT 1
                  FROM public."document_version" current_version
                 WHERE current_version."document_id" = member."document_id"
                   AND current_version."scan_status" = 'CLEAN'
                   AND current_version."scan_completed_at" IS NOT NULL
                   AND NOT EXISTS (
                     SELECT 1
                       FROM public."document_version" newer_version
                      WHERE newer_version."document_id" = current_version."document_id"
                        AND newer_version."version_no" > current_version."version_no"
                   )
              )
              OR evidence."deleted_at" IS NOT NULL
              OR evidence."gwg_destruction_requested_at" IS NOT NULL
              OR evidence."gwg_destroyed_at" IS NOT NULL
            )
       )
       AND (
         gc."status" = 'VERIFIED'
         OR (
           (
             SELECT COUNT(*)
               FROM public."gwg_id_document" member
              WHERE member."document_set_id" = gid."document_set_id"
           ) <= 2
           AND NOT EXISTS (
             SELECT 1
               FROM public."gwg_id_document" active
               LEFT JOIN public."gwg_representative" linked
                 ON linked."gwg_check_id" = active."gwg_check_id"
                AND linked."linked_beneficial_owner_id" = active."beneficial_owner_subject_id"
              WHERE active."gwg_check_id" = gc."id"
                AND active."superseded_at" IS NULL
                AND active."type" IN ('PERSONALAUSWEIS', 'REISEPASS')
                AND num_nonnulls(
                      active."natural_client_subject_id",
                      active."beneficial_owner_subject_id",
                      active."representative_subject_id"
                    ) = 1
              GROUP BY COALESCE(
                         active."natural_client_subject_id",
                         active."representative_subject_id",
                         linked."id",
                         active."beneficial_owner_subject_id"
                       )
             HAVING COUNT(DISTINCT active."document_set_id") > 1
           )
         )
       )
  );
$function$;

UPDATE public."gwg_check" gc
   SET "representative_names" = rep."names",
       "updated_at" = CURRENT_TIMESTAMP
  FROM (
    SELECT "gwg_check_id",
           ARRAY_AGG("full_name" ORDER BY "position", "id") AS "names"
      FROM public."gwg_representative"
     GROUP BY "gwg_check_id"
  ) rep
 WHERE rep."gwg_check_id" = gc."id"
   AND gc."status" IN ('DRAFT', 'IN_REVIEW')
   AND gc."verified_at" IS NULL
   AND gc."destroyed_at" IS NULL
   AND gc."representative_names" IS DISTINCT FROM rep."names"
   AND NOT EXISTS (
     SELECT 1
       FROM public."gwg_onboarding_invite" invite
      WHERE invite."gwg_check_id" = gc."id"
        AND invite."status" IN ('PENDING', 'STARTED')
   );

COMMIT;
