-- GWG-RETENTION-DESTRUCTION-001, GWG-REPRESENTATIVE-AUTHORITY-001, GWG-PERSON-LINKS-001
-- Wechselt ein Mandant von einem Rechtsträger zur natürlichen Person, bleiben die Vertretungen
-- seiner bisherigen Prüfung stehen. Der Wächter verlangte bei jeder Änderung an einer Vertretung
-- einen Rechtsträger, auch wenn die Datenbank nur einen Verweis löste. Die Vernichtung löscht
-- zuerst die wirtschaftlich Berechtigten und löst damit die Verknüpfung einer Doppelrolle; sie
-- scheiterte deshalb für jede solche Prüfung. Aus demselben Grund ließ sich ein übernommener
-- wirtschaftlich Berechtigter mit Doppelrolle nicht entfernen.
-- Das Erfassen und das inhaltliche Ändern einer Vertretung verlangen weiterhin einen Rechtsträger.
--
-- Den Personenanker einer natürlichen Person legte nur eine neue Prüfung an. Wechselte die
-- Mandantenart während eines offenen Entwurfs, fehlte er, und die Kontrollliste bot die Person
-- nicht zur Verknüpfung an. Er entsteht jetzt auch beim Wechsel; fehlende Anker werden ergänzt.
--
-- Aufwand beim Deploy: zwei Funktionen, ein Trigger auf client (kurze Sperre) und ein Einfügen
-- für natürliche Personen mit Prüfung ohne Anker.
BEGIN;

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

  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  IF EXISTS (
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
  ) AND NOT authorized_check_destruction THEN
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
    IF new_check_kind NOT IN ('JURPERS', 'PERSGES') THEN
      RAISE EXCEPTION 'Vertreter-Subjects sind nur fuer juristische Personen und Personengesellschaften zulaessig.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.ensure_gwg_natural_person_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  target_client UUID;
BEGIN
  IF TG_TABLE_NAME = 'client' THEN
    target_client := NEW.id;
  ELSE
    target_client := NEW.client_id;
  END IF;
  INSERT INTO public.gwg_person_anchor (tenant_id, client_id, natural_client_id)
  SELECT c.tenant_id, c.id, c.id
    FROM public.client c
   WHERE c.id = target_client
     AND c.kind = 'NATPERS'
     AND c.anonymized_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.gwg_check g WHERE g.client_id = c.id AND g.destroyed_at IS NULL
     )
  ON CONFLICT (natural_client_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER client_natural_person_anchor
AFTER UPDATE OF kind ON public.client
FOR EACH ROW WHEN (NEW.kind = 'NATPERS' AND OLD.kind IS DISTINCT FROM NEW.kind)
EXECUTE FUNCTION app.ensure_gwg_natural_person_anchor();

INSERT INTO public.gwg_person_anchor (tenant_id, client_id, natural_client_id)
SELECT c.tenant_id, c.id, c.id
  FROM public.client c
 WHERE c.kind = 'NATPERS'
   AND c.anonymized_at IS NULL
   AND EXISTS (
     SELECT 1 FROM public.gwg_check g WHERE g.client_id = c.id AND g.destroyed_at IS NULL
   )
ON CONFLICT (natural_client_id) DO NOTHING;

COMMIT;
