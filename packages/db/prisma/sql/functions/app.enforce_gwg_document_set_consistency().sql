CREATE OR REPLACE FUNCTION app.enforce_gwg_document_set_consistency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Deferred Trigger müssen den finalen Zeilenzustand erneut lesen: NEW ist der Stand des
  -- auslösenden UPDATE, dieselbe Transaktion kann die Zeile danach noch geändert haben.
  IF (
    SELECT COUNT(*)
      FROM (
        SELECT DISTINCT
               entry."gwg_check_id",
               entry."type",
               entry."owner_name",
               entry."natural_client_subject_id",
               entry."beneficial_owner_subject_id",
               entry."representative_subject_id",
               entry."number",
               entry."issued_by",
               entry."issue_date",
               entry."expiry_date",
               entry."verified_at",
               entry."identity_assignment_confirmed_at",
               entry."identity_assignment_confirmed_by"
          FROM public."gwg_id_document" entry
          JOIN public."gwg_check" gc ON gc."id" = entry."gwg_check_id"
         WHERE entry."document_set_id" = NEW."document_set_id"
           AND gc."tenant_id" = COALESCE(app.current_tenant_id(), gc."tenant_id")
      ) AS variants
  ) > 1 THEN
    RAISE EXCEPTION 'Ein GwG-Dokumentset muss Check, Typ, Person und alle Ausweisdaten einheitlich abbilden.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$function$;
