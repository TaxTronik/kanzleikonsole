-- GWG-ACTIVATION-GATE-001.
--
-- Endet die letzte gültige GwG-Prüfung, nahm der Trigger dem Mandanten die Zulassung mit einem
-- einfachen UPDATE. Das verträgt sich mit der Sperre einer Neuanlage: Ein gleichzeitig begonnenes
-- Dokument, eine Rechnung oder Anforderung ging noch durch. Der Trigger sperrt den Mandanten jetzt
-- wie Anonymisierung und Mandatsende mit FOR UPDATE, aber nur, wenn er ihn wirklich deaktiviert.
-- Der zweite, gleichlautende Block für einen gewechselten Mandanten geht darin auf; die Bedingungen
-- sind unverändert.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.gwg_deactivate_client_without_valid_check().sql

CREATE OR REPLACE FUNCTION app.gwg_deactivate_client_without_valid_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  affected_client UUID;
BEGIN
  -- Eine Neuanlage hält den Mandanten mit FOR KEY SHARE, und ein UPDATE von allow_active liefe
  -- daneben. FOR UPDATE wartet auf sie; eine spätere wartet auf diesen Vorgang und prüft dann.
  FOR affected_client IN
    SELECT c."id"
      FROM public."client" c
     WHERE (c."tenant_id", c."id") IN
           ((OLD.tenant_id, OLD.client_id), (NEW.tenant_id, NEW.client_id))
       AND c."allow_active" = TRUE
       AND NOT EXISTS (
         SELECT 1
           FROM public."gwg_check" gc
          WHERE gc."client_id" = c."id"
            AND gc."tenant_id" = c."tenant_id"
            AND gc."status" = 'VERIFIED'
            AND gc."destroyed_at" IS NULL
            AND (gc."valid_until" IS NULL OR gc."valid_until" > NOW())
            AND (
              c."kind" = 'NATPERS'
              OR (
                c."kind" IN ('JURPERS', 'PERSGES')
                AND NULLIF(BTRIM(gc."legal_form"), '') IS NOT NULL
                AND COALESCE(cardinality(gc."representative_names"), 0) > 0
                AND NULLIF(BTRIM(gc."ownership_structure_notes"), '') IS NOT NULL
                AND (
                  gc."no_register_entry" = TRUE
                  OR (
                    NULLIF(BTRIM(gc."register_number"), '') IS NOT NULL
                    AND NULLIF(BTRIM(gc."register_authority"), '') IS NOT NULL
                  )
                )
              )
            )
       )
     ORDER BY c."id"
       FOR UPDATE
  LOOP
    UPDATE public."client"
       SET "allow_active" = FALSE,
           "updated_at" = CURRENT_TIMESTAMP
     WHERE "id" = affected_client;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$function$;
