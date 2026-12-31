CREATE OR REPLACE FUNCTION app.protect_verified_gwg_representative()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_check_id UUID;
  new_check_id UUID;
  new_check_kind public."client_kind";
  authorized_check_destruction BOOLEAN := FALSE;
  verborgen_festgeschrieben BOOLEAN;
  only_releases_references BOOLEAN := FALSE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_check_id := OLD."gwg_check_id";
    authorized_check_destruction := COALESCE((
      current_setting('app.gwg_destroy_check_id', TRUE) = old_check_id::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
      )
    ), FALSE);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_check_id := NEW."gwg_check_id";
  END IF;

  -- Verborgene Prüfungen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT pruefung.festgeschrieben INTO verborgen_festgeschrieben
    FROM app.gwg_check_sperre(old_check_id, new_check_id) pruefung;
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  IF (verborgen_festgeschrieben OR EXISTS (
    SELECT 1
      FROM public."gwg_check" gc
     WHERE gc."id" IN (old_check_id, new_check_id)
       AND EXISTS (
         SELECT 1 FROM public."tenant" t WHERE t."id" = gc."tenant_id"
       )
       AND (
         gc."verified_at" IS NOT NULL
         OR gc."status" = 'VERIFIED'
         OR gc."destroyed_at" IS NOT NULL
       )
  )) AND NOT authorized_check_destruction THEN
    RAISE EXCEPTION 'Einmal verifizierter GwG-Vertreter-Snapshot ist unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Ein geloeschter wirtschaftlich Berechtigter oder Personenanker setzt nur seinen
  -- Verweis zurueck. Das ordnet niemanden zu und gilt fuer jede Mandantenart.
  IF TG_OP = 'UPDATE' THEN
    only_releases_references :=
      (NEW."linked_beneficial_owner_id" IS NULL
        OR NEW."linked_beneficial_owner_id" = OLD."linked_beneficial_owner_id")
      AND (NEW."person_anchor_id" IS NULL OR NEW."person_anchor_id" = OLD."person_anchor_id")
      AND to_jsonb(NEW) - ARRAY['linked_beneficial_owner_id', 'person_anchor_id']
        = to_jsonb(OLD) - ARRAY['linked_beneficial_owner_id', 'person_anchor_id'];
  END IF;

  IF TG_OP <> 'DELETE' AND NOT COALESCE(only_releases_references, FALSE) THEN
    SELECT c."kind" INTO new_check_kind
      FROM public."gwg_check" gc
      JOIN public."client" c ON c."id" = gc."client_id"
     WHERE gc."id" = NEW."gwg_check_id";
    IF new_check_kind IS NULL THEN
      RAISE EXCEPTION 'GwG-Vertreter verweist auf keine gueltige Pruefung.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF new_check_kind NOT IN ('JURPERS', 'PERSGES') THEN
      RAISE EXCEPTION 'Vertreter-Subjects sind nur fuer juristische Personen und Personengesellschaften zulaessig.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;
